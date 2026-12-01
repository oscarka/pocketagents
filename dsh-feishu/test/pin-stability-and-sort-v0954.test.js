import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import {
  computeSessionSortPriority,
  computeSessionSortTime,
  sortNormalizedSessions,
} from '../../hub/web/src/utils/session-labels.js'
import {
  applyStateHysteresis,
  loadAntigravityIdeSessions,
} from '../lib/antigravity-ide.js'
import {
  buildCachedHubStateSnapshot,
  restoreCachedHubStateSnapshot,
  reconcileLocalPinnedMapFromState,
} from '../../hub/web/src/state/snapshot-cache.js'

test('v0.9.54 anti-jitter sort: concurrent running sessions stay rock-steady by lastUserInputAt instead of leapfrogging on updatedAt ticks', () => {
  const mkRunning = (id, lastUserInputAt, updatedAt, pinned = true) => ({
    id,
    pinned,
    status: 'running',
    hasUnreadConclusion: false,
    isUnreadInterrupted: false,
    lastUserInputAt,
    updatedAt,
  })

  // Initial order by user prompt time: C (3000) > B (2000) > A (1000)
  const tick1 = sortNormalizedSessions([
    mkRunning('A', 1000, 5000),
    mkRunning('B', 2000, 4500),
    mkRunning('C', 3000, 4000),
  ]).map(s => s.id)
  assert.deepStrictEqual(tick1, ['C', 'B', 'A'])

  // A emits tool steps pushing updatedAt way past B & C -> order MUST NOT flip!
  const tick2 = sortNormalizedSessions([
    mkRunning('A', 1000, 9999),
    mkRunning('B', 2000, 8888),
    mkRunning('C', 3000, 4000),
  ]).map(s => s.id)
  assert.deepStrictEqual(tick2, ['C', 'B', 'A'])

  // When A actually finishes with an unread conclusion, A floats cleanly above running pinned sessions
  const concludedA = {
    id: 'A',
    pinned: true,
    status: 'idle',
    hasUnreadConclusion: true,
    lastConclusionAt: 10500,
    lastUserInputAt: 1000,
    updatedAt: 10500,
  }
  const tick3 = sortNormalizedSessions([
    concludedA,
    mkRunning('B', 2000, 10800),
    mkRunning('C', 3000, 10700),
  ]).map(s => s.id)
  assert.deepStrictEqual(tick3, ['A', 'C', 'B'])

  // When B hits an approval popup, B floats cleanly to top of pinned
  const approvalB = {
    id: 'B',
    pinned: true,
    status: 'approval',
    approvalObj: { createdAt: 10900 },
    lastUserInputAt: 2000,
    updatedAt: 10900,
  }
  const tick4 = sortNormalizedSessions([
    concludedA,
    approvalB,
    mkRunning('C', 3000, 11000),
  ]).map(s => s.id)
  assert.deepStrictEqual(tick4, ['B', 'A', 'C'])
  assert.equal(computeSessionSortTime(approvalB), 10900)
  assert.ok(computeSessionSortPriority(approvalB) > computeSessionSortPriority(concludedA))
})

test('v0.9.54 HubCore pin guard: transient low-confidence Antigravity RPC dropout never wipes active sessionPinState', () => {
  let now = 1_700_000_000_000
  const hub = new HubCore({ stateFile: '', now: () => now })
  const sid = 'agy-ide:11111111-2222-3333-4444-555555555555'

  // 1. High-confidence heartbeat establishes pinned = true
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      tasks: [{
        id: sid,
        harness: 'antigravity-ide',
        title: 'Pinned Session',
        pinned: true,
        hasLiveSummary: true,
        stateMeta: { source: 'ls-rpc', confidence: 'high' },
        status: 'running',
        updatedAt: now,
      }],
    },
  })
  assert.equal(hub.sessionPinState.get(sid)?.pinned, true)

  // 2. Transient Connect-RPC timeout reports pinned: false with hasLiveSummary: false & mtime-decay
  now += 4000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      tasks: [{
        id: sid,
        harness: 'antigravity-ide',
        title: 'Pinned Session',
        pinned: false,
        hasLiveSummary: false,
        stateMeta: { source: 'mtime-decay', confidence: 'low' },
        status: 'idle',
        updatedAt: now,
      }],
    },
  })
  assert.equal(hub.sessionPinState.get(sid)?.pinned, true, 'RPC dropout must NOT wipe pinned state')
  const storedTask = hub.hosts.get('mac-air').bridgeState.tasks.find(t => t.id === sid)
  assert.equal(storedTask.pinned, true, 'Stored task payload must stay pinned during RPC dropout')

  // 3. Authoritative live ls-rpc heartbeat unpinning DOES sync cleanly
  now += 4000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      tasks: [{
        id: sid,
        harness: 'antigravity-ide',
        title: 'Pinned Session',
        pinned: false,
        hasLiveSummary: true,
        stateMeta: { source: 'ls-rpc', confidence: 'high' },
        status: 'idle',
        updatedAt: now,
      }],
    },
  })
  assert.equal(hub.sessionPinState.get(sid)?.pinned, false, 'Authoritative ls-rpc unpin should take effect')
})

test('v0.9.54 Antigravity discovery & hysteresis: older pinned sessions are rescued from maxSessions truncation and survive RPC drop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-pin-rescue-'))
  try {
    const brainDir = join(root, 'brain')
    const annDir = join(root, 'annotations')
    await mkdir(brainDir, { recursive: true })
    await mkdir(annDir, { recursive: true })

    const makeConv = async (convId, title, ageSec, pinned) => {
      const logsDir = join(brainDir, convId, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const tsIso = new Date(Date.now() - ageSec * 1000).toISOString()
      const line1 = JSON.stringify({ type: 'USER_INPUT', created_at: tsIso, content: `Run task ${title}` })
      const line2 = JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: tsIso, status: 'DONE', content: `Finished ${title}` })
      const tPath = join(logsDir, 'transcript.jsonl')
      await writeFile(tPath, `${line1}\n${line2}\n`, 'utf8')
      const mtimeDate = new Date(Date.now() - ageSec * 1000)
      await utimes(tPath, mtimeDate, mtimeDate)
      if (pinned) {
        await writeFile(join(annDir, `${convId}.pbtxt`), `title: "${title}"\npinned: true\n`, 'utf8')
      }
    }

    const oldPinnedId = 'aaaaaaaa-0000-4000-8000-000000000001'
    await makeConv(oldPinnedId, 'Old Pinned Task', 7200, true)
    await makeConv('bbbbbbbb-0000-4000-8000-000000000002', 'Newer Idle 1', 300, false)
    await makeConv('cccccccc-0000-4000-8000-000000000003', 'Newer Idle 2', 200, false)
    await makeConv('dddddddd-0000-4000-8000-000000000004', 'Newer Idle 3', 100, false)

    const loaded = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      maxSessions: 2,
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: async () => { throw new Error('offline') },
    })
    assert.equal(loaded.length, 2)
    const ids = loaded.map(s => s.rawId)
    assert.ok(ids.includes(oldPinnedId), `Expected older pinned session to survive maxSessions=2, got: ${ids.join(', ')}`)
    const pinnedSess = loaded.find(s => s.rawId === oldPinnedId)
    assert.equal(pinnedSess.pinned, true)
    assert.ok(pinnedSess.lastUserInputAt > 0, 'Parsed Antigravity session should expose lastUserInputAt')

    // Hysteresis preserves pinned=true on low-confidence fallback within window
    const cache = new Map()
    const t0 = 1_700_000_000_000
    applyStateHysteresis({
      id: 'agy-ide:test-pin',
      status: 'running',
      turnState: 'running',
      pinned: true,
      hasLiveSummary: true,
      stateMeta: { source: 'ls-rpc', confidence: 'high' },
    }, cache, t0, 12_000)

    const dropped = applyStateHysteresis({
      id: 'agy-ide:test-pin',
      status: 'idle',
      turnState: 'idle',
      pinned: false,
      hasLiveSummary: false,
      stateMeta: { source: 'mtime-decay', confidence: 'low' },
    }, cache, t0 + 8000, 12_000)
    assert.equal(dropped.status, 'running')
    assert.equal(dropped.pinned, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.55 snapshot cache & localStorage pin reconciliation: 0ms reload never flashes stale dsh_pinned_v4 ghost pins or drops IDE pins', () => {
  const now = 1_796_109_600_000
  const liveState = {
    activeHostId: 'ccdemacbook-air',
    sessionPinState: {
      'agy-ide:google-run': { pinned: true, at: now - 1000, source: 'harness' },
      'agy-ide:storm': { pinned: true, at: now - 2000, source: 'harness' },
      'agy-ide:pocket': { pinned: true, at: now - 3000, source: 'client', converged: true },
      'agy-ide:ppt-project': { pinned: false, at: now - 5000, source: 'harness' },
    },
    sessionReadState: {
      'agy-ide:pocket': { unread: false, sig: 'conclusion:10:done', at: now - 100 },
    },
    hosts: [
      {
        hostId: 'ccdemacbook-air',
        hostName: 'cc的MacBook Air',
        online: true,
        lastSeen: now - 500,
        activelyConnected: true,
        bridgeState: {
          approvals: [{ code: 'AP-1', agentId: 'agy-ide:storm' }],
          tasks: [
            {
              id: 'agy-ide:google-run',
              title: 'Google Run',
              pinned: true,
              status: 'running',
              updatedAt: now - 200,
              lastUserInputAt: now - 60_000,
              transcript: [{ role: 'user', text: 'check', time: now - 60_000 }],
            },
            {
              id: 'agy-ide:storm',
              title: '暴风2026',
              pinned: true,
              status: 'running',
              updatedAt: now - 100,
              lastUserInputAt: now - 30_000,
              transcript: [{ role: 'user', text: 'render', time: now - 30_000 }],
            },
            {
              id: 'agy-ide:ppt-project',
              title: 'PPT Project',
              pinned: false,
              status: 'idle',
              updatedAt: now - 4 * 3600_000,
              transcript: [],
            },
          ],
        },
      },
    ],
  }

  // 1. Legacy localStorage `pinnedMap` had stale PPT Project=true and lacked IDE-pinned 暴风2026
  const legacyPinnedMap = {
    'agy-ide:google-run': true,
    'agy-ide:ppt-project': true,
  }
  const changed = reconcileLocalPinnedMapFromState(legacyPinnedMap, liveState)
  assert.equal(changed, true)
  assert.equal(Boolean(legacyPinnedMap['agy-ide:ppt-project']), false, 'Stale unpinned ghost PPT Project must be purged')
  assert.equal(legacyPinnedMap['agy-ide:storm'], true)
  assert.equal(legacyPinnedMap['agy-ide:pocket'], true)
  assert.equal(legacyPinnedMap['agy-ide:google-run'], true)

  // 2. Snapshot cache round-trip preserves sessionPinState, sessionReadState, task.pinned, task.lastUserInputAt, lastSeen & approvals
  const serialized = JSON.stringify(buildCachedHubStateSnapshot(liveState, now))
  const restored = restoreCachedHubStateSnapshot(JSON.parse(serialized), now + 1000)
  assert.ok(restored)
  assert.equal(restored.sessionPinState['agy-ide:storm']?.pinned, true)
  assert.equal(restored.sessionPinState['agy-ide:ppt-project']?.pinned, false)
  assert.equal(restored.sessionReadState['agy-ide:pocket']?.unread, false)
  assert.equal(restored.hosts[0].lastSeen, now - 500)
  assert.equal(restored.hosts[0].activelyConnected, true)
  assert.equal(restored.hosts[0].bridgeState.approvals.length, 1)
  const cachedStorm = restored.hosts[0].bridgeState.tasks.find(t => t.id === 'agy-ide:storm')
  const cachedPpt = restored.hosts[0].bridgeState.tasks.find(t => t.id === 'agy-ide:ppt-project')
  assert.equal(cachedStorm.pinned, true)
  assert.equal(cachedStorm.lastUserInputAt, now - 30_000)
  assert.equal(cachedPpt.pinned, false)
})
