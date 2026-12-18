import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { HubAgent } from '../lib/hub-agent.js'
import { loadTruncatedStepContents } from '../lib/antigravity/transcript-parser.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'

function makeUniqueText(len, tag) {
  let out = `[${tag}] `
  let i = 0
  while (out.length < len) {
    out += `chunk${i++}_${tag}_`
  }
  return out.slice(0, len)
}

function makeTask(id, { now, ageMs = 60_000, replyLen = 2800, status = 'idle', pinned = false, rev = 'r1', approval = null } = {}) {
  const ts = now - ageMs
  return {
    id,
    harness: 'antigravity-ide',
    title: `Session ${id}`,
    status,
    pinned,
    updatedAt: ts,
    lastActivity: ts,
    sessionRev: rev,
    lastOutput: makeUniqueText(300, `${id}-lo`),
    pendingApproval: approval,
    messageCount: 6,
    totalTranscriptCount: 6,
    transcript: [
      { role: 'user', text: `User q1 for ${id}`, time: ts - 5000 },
      { role: 'assistant', text: makeUniqueText(800, `${id}-a1`), time: ts - 4000 },
      { role: 'user', text: `User q2 for ${id}`, time: ts - 3000 },
      { role: 'assistant', text: makeUniqueText(replyLen, `${id}-a2`), time: ts - 1000 },
    ],
    changedFiles: [{ name: 'app.js', path: `/repo/${id}/app.js`, status: 'M' }],
    artifacts: [{ name: 'plan.md', path: `/brain/${id}/plan.md`, kind: 'artifact', title: 'Plan' }],
  }
}

test('Phase 2 Delta Heartbeat: Host negotiates deltaHeartbeat, skips compaction on idle ticks, sends 1-task delta on change, and self-heals on Hub restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-delta-'))
  let activeHub = null
  try {
    const stateFile = join(dir, 'hub-state.json')
    const dshHome = join(dir, 'dsh-home')
    await mkdir(dshHome, { recursive: true })
    let clock = 1_800_500_000_000
    const token = 'test-im-p2-delta-secret-123456'

    activeHub = new HubCore({ stateFile, now: () => clock, persistDebounceMs: 0 })
    let hubServer = createHubServer({ hub: activeHub, token, requireToken: true })

    // 30 tasks on the simulated host
    let liveTasks = Array.from({ length: 30 }, (_, i) =>
      makeTask(`agy-ide:t-${i}`, {
        now: clock,
        ageMs: i < 5 ? (i + 1) * 60_000 : (48 + i) * 3600_000,
        replyLen: i < 5 ? 3600 : 1200,
        rev: `rev-${i}-v1`,
      }),
    )
    let liveApprovals = []

    const postedBodies = []
    const recordingFetch = async (url, init = {}) => {
      if (String(url).includes('/api/heartbeat') && typeof init.body === 'string') {
        postedBodies.push(JSON.parse(init.body))
      }
      return hubServer.fetchAdapter(url, init)
    }

    const agent = new HubAgent({
      config: {
        hubUrl: 'http://hub.local',
        hubToken: token,
        hostId: 'mac-air-p2',
        hostName: 'MacBook Air P2',
        dshHome,
        enableAntigravityIde: false,
      },
      bridge: {
        getSnapshotState: () => ({
          agentVersion: '1.0.9',
          remoteActive: true,
          feishuConnected: false,
          workspaces: [{ name: 'repo', cwd: '/repo' }],
          tasks: liveTasks,
          approvals: liveApprovals,
          taskCount: liveTasks.length,
        }),
      },
      fetchImpl: recordingFetch,
      execImpl: async () => ({ stdout: '', stderr: '' }),
    })
    agent.refreshDshStats = async () => {}

    // 1. Initial tick sends full bridgeState and negotiates supportsDeltaHeartbeat=true
    await agent.tick()
    assert.equal(postedBodies.length, 1)
    assert.ok(postedBodies[0].bridgeState, 'initial heartbeat must send full bridgeState')
    assert.equal(postedBodies[0].deltaHeartbeat, undefined)
    assert.equal(agent.hubSupportsDeltaHeartbeat, true)
    const fullBytes = Buffer.byteLength(JSON.stringify(postedBodies[0]), 'utf8')
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 30)

    // 2. Unchanged 2nd tick takes zero-compaction fast liteHeartbeat path
    let compactCalls = 0
    const origBuild = agent.buildCompactedRedactedBridgeStateCached.bind(agent)
    agent.buildCompactedRedactedBridgeStateCached = (...args) => {
      compactCalls += 1
      return origBuild(...args)
    }
    clock += 2000
    await agent.tick()
    assert.equal(postedBodies.length, 2)
    assert.equal(postedBodies[1].liteHeartbeat, true)
    assert.equal(compactCalls, 0, 'unchanged idle tick must skip compaction & 19-regex redaction completely')

    // 3. Mutate ONLY 1 of 30 tasks + add 1 approval -> sends deltaHeartbeat with 1 upserted task (>85% smaller!)
    clock += 2000
    const updatedReply = makeUniqueText(4200, 'STREAMED-NEW-REPLY')
    liveTasks = liveTasks.map(t =>
      t.id === 'agy-ide:t-0'
        ? {
          ...t,
          status: 'approval',
          sessionRev: 'rev-0-v2',
          updatedAt: clock,
          lastActivity: clock,
          transcript: [...t.transcript, { role: 'user', text: '继续' }, { role: 'assistant', text: updatedReply }],
          messageCount: 8,
          totalTranscriptCount: 8,
        }
        : t,
    )
    liveApprovals = [{ code: 'AP-DELTA-1', agentId: 'agy-ide:t-0', promptTitle: 'Allow bash', reason: 'run tests' }]
    await agent.tick()
    assert.equal(postedBodies.length, 3)
    const deltaBody = postedBodies[2]
    assert.equal(deltaBody.deltaHeartbeat, true, 'single-task mutation must send deltaHeartbeat')
    assert.equal(deltaBody.bridgeState, undefined, 'deltaHeartbeat must omit full bridgeState')
    assert.equal(deltaBody.bridgeStateDelta.upsertedTasks.length, 1)
    assert.equal(deltaBody.bridgeStateDelta.upsertedTasks[0].id, 'agy-ide:t-0')
    assert.equal(deltaBody.bridgeStateDelta.removedTaskIds.length, 0)
    assert.equal(deltaBody.bridgeStateDelta.taskOrder.length, 30)
    const deltaBytes = Buffer.byteLength(JSON.stringify(deltaBody), 'utf8')
    assert.ok(deltaBytes < fullBytes * 0.25, `1-task delta (${deltaBytes}B) must be < 25% of full heartbeat (${fullBytes}B)`)

    // Verify Cloud Hub reconstructed all 30 tasks losslessly + persisted updated reply to PersistentTranscriptStore + updated approvals
    const hubHost = activeHub.hosts.get('mac-air-p2')
    assert.equal(hubHost.bridgeState.tasks.length, 30)
    assert.equal(hubHost.bridgeState.tasks[0].transcript.at(-1).text, updatedReply)
    assert.equal(hubHost.bridgeState.approvals.length, 1)
    assert.equal(hubHost.bridgeState.approvals[0].code, 'AP-DELTA-1')
    await activeHub.flushPersist()
    const persisted = await activeHub.transcriptStore.getAsync('mac-air-p2', 'agy-ide:t-0')
    assert.ok(persisted)
    assert.equal(persisted.transcript.at(-1).text, updatedReply)

    // 4. Per-task memoization: unchanged tasks keep identical object references in outboundTaskCache
    const cachedT5Before = agent.outboundTaskCache.get('agy-ide:t-5')?.task
    clock += 2000
    liveTasks = liveTasks.filter(t => t.id !== 'agy-ide:t-29')
    await agent.tick()
    assert.equal(postedBodies.length, 4)
    assert.equal(postedBodies[3].deltaHeartbeat, true)
    assert.deepEqual(postedBodies[3].bridgeStateDelta.removedTaskIds, ['agy-ide:t-29'])
    assert.equal(postedBodies[3].bridgeStateDelta.upsertedTasks.length, 0)
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 29)
    assert.strictEqual(agent.outboundTaskCache.get('agy-ide:t-5')?.task, cachedT5Before, 'unchanged task must reuse cached redacted object')

    // 5. Self-healing on Cloud Hub restart (baseSig mismatch -> needFullSync=true -> host auto-heals with full heartbeat)
    await activeHub.flushPersist()
    activeHub = new HubCore({ stateFile: '', now: () => clock })
    hubServer = createHubServer({ hub: activeHub, token, requireToken: true })
    clock += 2000
    liveTasks = liveTasks.map(t => (t.id === 'agy-ide:t-1' ? { ...t, sessionRev: 'rev-1-v2', updatedAt: clock } : t))
    await agent.tick()
    assert.equal(postedBodies[4].deltaHeartbeat, true, 'host attempts delta before knowing Hub restarted')
    assert.equal(agent.lastAckedBridgeStateSig, '', 'needFullSync from restarted Hub must reset anchor')
    assert.equal(agent.pendingRetick, true)
    // Next tick sends full snapshot and heals Hub completely
    await agent.tick()
    assert.ok(postedBodies[5].bridgeState, 'retick after needFullSync must send full bridgeState')
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 29)

    // 6. Backward compatibility: legacy Hub without supportsDeltaHeartbeat=true never receives deltaHeartbeat
    const legacyBodies = []
    const legacyAgent = new HubAgent({
      config: {
        hubUrl: 'http://legacy.local',
        hubToken: token,
        hostId: 'mac-legacy',
        hostName: 'Mac Legacy',
        dshHome,
        enableAntigravityIde: false,
      },
      bridge: {
        getSnapshotState: () => ({ tasks: liveTasks.slice(0, 6), approvals: [], workspaces: [], taskCount: 6 }),
      },
      fetchImpl: async (_url, init = {}) => {
        if (typeof init.body === 'string') legacyBodies.push(JSON.parse(init.body))
        return { ok: true, json: async () => ({ ok: true, commands: [] }) }
      },
      execImpl: async () => ({ stdout: '', stderr: '' }),
    })
    legacyAgent.refreshDshStats = async () => {}
    await legacyAgent.tick()
    liveTasks = liveTasks.map((t, i) => (i === 0 ? { ...t, sessionRev: 'rev-legacy-2' } : t))
    await legacyAgent.tick()
    assert.equal(legacyAgent.hubSupportsDeltaHeartbeat, false)
    assert.ok(legacyBodies[1].bridgeState, 'legacy Hub must receive standard full bridgeState instead of deltaHeartbeat')
    assert.equal(legacyBodies[1].deltaHeartbeat, undefined)
  } finally {
    if (activeHub) await activeHub.flushPersist().catch(() => {})
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('Phase 2 Host RAM Diet: loadTruncatedStepContents filters strictly to truncated step indices & cold >24h scans stay light until targeted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-ram-'))
  try {
    // 1. Selective step_index filtering in loadTruncatedStepContents
    const convLogsDir = join(dir, 'single-conv', '.system_generated', 'logs')
    await mkdir(convLogsDir, { recursive: true })
    const compactPath = join(convLogsDir, 'transcript.jsonl')
    const fullPath = join(convLogsDir, 'transcript_full.jsonl')
    const compactText = [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'hi' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'short ok' }),
      JSON.stringify({ step_index: 42, type: 'PLANNER_RESPONSE', content: 'cut...', truncated_fields: ['content'] }),
    ].join('\n') + '\n'
    const fullLines = []
    for (let s = 2; s <= 50; s += 2) {
      fullLines.push(JSON.stringify({ step_index: s, type: 'PLANNER_RESPONSE', content: makeUniqueText(500, `step-${s}`) }))
    }
    await writeFile(compactPath, compactText, 'utf8')
    await writeFile(fullPath, fullLines.join('\n') + '\n', 'utf8')

    const map = await loadTruncatedStepContents(compactPath, compactText)
    assert.ok(map)
    assert.equal(map.size, 1, 'must retain ONLY the 1 truncated step_index (42), ignoring 24 untruncated steps')
    assert.ok(map.get(42)?.content.startsWith('[step-42]'))
    assert.equal(map.has(2), false)
    assert.equal(map.has(40), false)

    // 2. Cold >24h non-top-10 directory scans skip transcript_full.jsonl & cap at 6 msgs,
    //    while targeted load_full_transcript bypasses the cold cache entry and returns full hydrated content!
    const brainDir = join(dir, 'brain')
    await mkdir(brainDir, { recursive: true })
    const now = 1_800_600_000_000
    const DAY = 86_400_000
    for (let i = 0; i < 14; i += 1) {
      const cid = `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`
      const ldir = join(brainDir, cid, '.system_generated', 'logs')
      await mkdir(ldir, { recursive: true })
      const steps = []
      const fullSteps = []
      for (let t = 0; t < 10; t += 1) {
        const ui = t * 2 + 1
        const ai = t * 2 + 2
        steps.push(JSON.stringify({ step_index: ui, type: 'USER_INPUT', content: `Turn ${t} user` }))
        steps.push(JSON.stringify({
          step_index: ai,
          type: 'PLANNER_RESPONSE',
          content: t === 9 ? 'stub-only...' : `Turn ${t} reply`,
          ...(t === 9 ? { truncated_fields: ['content'] } : {}),
        }))
        if (t === 9) {
          fullSteps.push(JSON.stringify({
            step_index: ai,
            type: 'PLANNER_RESPONSE',
            content: makeUniqueText(3200, `HYDRATED-FULL-${i}`),
          }))
        }
      }
      const cPath = join(ldir, 'transcript.jsonl')
      const fPath = join(ldir, 'transcript_full.jsonl')
      await writeFile(cPath, steps.join('\n') + '\n', 'utf8')
      await writeFile(fPath, fullSteps.join('\n') + '\n', 'utf8')
      // Make all 14 older than 48h, with i=0 newest and i=13 oldest
      const sec = Math.floor((now - (3 + i) * DAY) / 1000)
      await utimes(cPath, sec, sec)
    }

    const dirList = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      dshHome: dir,
      maxSessions: 20,
      maxMessages: 16,
      now,
      execImpl: async () => ({ stdout: '', stderr: '' }),
      fetchImpl: async () => ({ ok: false }),
    })
    assert.equal(dirList.length, 14)

    const newestCold = dirList.find(s => s.rawId.endsWith('000000000000'))
    const deepCold = dirList.find(s => s.rawId.endsWith('000000000013'))
    assert.ok(newestCold && deepCold)
    assert.equal(newestCold.transcript.at(-1).text.length, 3200, 'top-10 normal session still hydrates transcript_full.jsonl')
    assert.ok(deepCold.transcript.length <= 6, `cold #14 directory scan must cap transcript to <= 6 msgs (got ${deepCold.transcript.length})`)
    assert.equal(deepCold.wireTruncated, true, 'cold #14 directory scan must stamp wireTruncated=true')
    assert.equal(deepCold.transcript.at(-1).text, 'stub-only...', 'cold #14 directory scan skips 8MB transcript_full.jsonl')

    // Now simulate on-demand load_full_transcript targeting deepCold -> MUST bypass cold cache and return full 3200-char text!
    const targeted = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      dshHome: dir,
      maxSessions: 1,
      maxMessages: 20,
      targetConversationId: deepCold.id,
      now,
      execImpl: async () => ({ stdout: '', stderr: '' }),
      fetchImpl: async () => ({ ok: false }),
    })
    assert.equal(targeted.length, 1)
    assert.equal(targeted[0].transcript.at(-1).text.length, 3200, 'targeted load_full_transcript must hydrate full text')
    assert.ok(targeted[0].transcript.length > 6)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('Phase 2 Hub Wire & Disk Diet: stale >24h pinned chats slim on /api/state while keeping full disk transcript, and hub-state.json shrinks dramatically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-diet-'))
  try {
    const stateFile = join(dir, 'hub-state.json')
    const now = 1_800_700_000_000
    const HOUR = 3600_000
    const hub = new HubCore({ stateFile, now: () => now, persistDebounceMs: 0 })

    // 14 stale pinned chats (>72h old) + 1 fresh pinned chat (5h old) + 35 cold idle chats = 50 tasks
    const tasks = [
      makeTask('agy-ide:pin-fresh', { now, ageMs: 5 * HOUR, replyLen: 6000, pinned: true, rev: 'pf-1' }),
      ...Array.from({ length: 14 }, (_, i) =>
        makeTask(`agy-ide:pin-stale-${i}`, { now, ageMs: (72 + i) * HOUR, replyLen: 12_000, pinned: true, rev: `ps-${i}` }),
      ),
      ...Array.from({ length: 35 }, (_, i) =>
        makeTask(`agy-ide:cold-${i}`, { now, ageMs: (96 + i) * HOUR, replyLen: 4000, pinned: false, rev: `c-${i}` }),
      ),
    ]

    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: { tasks, approvals: [], workspaces: ['/repo'] },
    })
    await hub.flushPersist()

    // 1. Wire compaction: fresh pinned keeps full 6000-char reply & full earlier turns; stale >24h pinned keeps full latest reply
    //    (zero flash on new phones!) while trimming earlier assistant turns to 600 chars and capping changedFiles/artifacts
    const state = hub.getFullState({ lite: false })
    const wireTasks = state.hosts[0].bridgeState.tasks
    const freshPinWire = wireTasks.find(t => t.id === 'agy-ide:pin-fresh')
    const stalePinWire = wireTasks.find(t => t.id === 'agy-ide:pin-stale-5')
    assert.equal(freshPinWire.transcript.at(-1).text.length, 6000, 'fresh <24h pinned chat keeps full reply on wire')
    assert.equal(freshPinWire.transcript[1].text.length, 800, 'fresh <24h pinned chat keeps earlier assistant turn up to 1400 chars')
    assert.equal(freshPinWire.wireTruncated, false)
    assert.equal(stalePinWire.transcript.length, 4, 'stale >24h pinned chat trims history window to 4 msgs')
    assert.equal(stalePinWire.transcript.at(-1).text.length, 12_000, 'stale >24h pinned chat keeps latest reply untruncated')
    assert.equal(stalePinWire.transcript[1].text.length, 600, 'stale >24h pinned chat trims earlier assistant turn to 600 chars')
    assert.equal(stalePinWire.wireTruncated, false)
    assert.equal(stalePinWire.historyTextTruncated, true)

    // And full earlier history is still instantly available via getSessionFullTranscriptAsync!
    const fullStale = await hub.getSessionFullTranscriptAsync('mac-air', 'agy-ide:pin-stale-5', { compact: true })
    assert.equal(fullStale.transcript[1].text.length, 800)
    assert.equal(fullStale.transcript.at(-1).text.length, 12_000)
    assert.equal(fullStale.maybeTruncated, false)

    // 2. hub-state.json disk diet: 50 heavy chats persist to < 85 KB (cold idle chats trimmed to <= 2 msgs / 320 chars)
    const rawDisk = await readFile(stateFile, 'utf8')
    assert.ok(rawDisk.length < 85_000, `50-task hub-state.json must stay < 85 KB (got ${rawDisk.length} B)`)
    const parsedDisk = JSON.parse(rawDisk)
    const diskTasks = parsedDisk.hosts[0].bridgeState.tasks
    assert.equal(diskTasks[0].transcript.length, 4, 'top-4 disk tasks preserve 4-msg snapshot')
    assert.equal(diskTasks[20].transcript.length, 2, 'cold idle disk tasks slim to 2-msg preview')
    assert.ok(diskTasks[20].transcript.at(-1).text.length <= 320)
    assert.equal(diskTasks[20].wireTruncated, true)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})
