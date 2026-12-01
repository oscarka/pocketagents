import test from 'node:test'
import assert from 'node:assert/strict'
import {
  capSessionsPreservingImportant,
  compactTaskPreservingMetadata,
  getTaskRecentTimestamp,
  isImportantSession,
  isLowConfidencePinDrop,
  pickTopRecentTaskIds,
} from '../../hub/shared/session-policy.js'
import { buildCachedHubStateSnapshot } from '../../hub/web/src/state/snapshot-cache.js'
import { HubCore } from '../../hub/hub-core.js'

test('Wave 1: capSessionsPreservingImportant rescues overflow pinned/running/approval items without evicting in-slice important items', () => {
  const items = [
    { id: 'idle-newest', status: 'idle', pinned: false, lastActivity: 1000 },
    { id: 'running-top', status: 'running', pinned: false, lastActivity: 900 },
    { id: 'idle-mid', status: 'idle', pinned: false, lastActivity: 800 },
    { id: 'approval-old', status: 'approval', pinned: false, lastActivity: 300 },
    { id: 'pinned-ancient', status: 'idle', pinned: true, lastActivity: 100 },
    { id: 'pinned-ancient', status: 'idle', pinned: true, lastActivity: 50 }, // duplicate ID
  ]

  const capped = capSessionsPreservingImportant(items, 3)
  assert.deepEqual(
    capped.map(x => x.id),
    ['running-top', 'approval-old', 'pinned-ancient'],
    'all 3 important sessions (running, approval, pinned) must survive cap=3 with dedupe',
  )

  const capped4 = capSessionsPreservingImportant(items, 4)
  assert.deepEqual(
    capped4.map(x => x.id),
    ['idle-newest', 'running-top', 'approval-old', 'pinned-ancient'],
  )

  // preserveOrder keeps original relative order (used by bridge.js)
  const ordered = capSessionsPreservingImportant(items.slice(0, 5), 3, { preserveOrder: true })
  assert.deepEqual(ordered.map(x => x.id), ['running-top', 'approval-old', 'pinned-ancient'])

  // Edge cases
  assert.deepEqual(capSessionsPreservingImportant([], 5), [])
  assert.deepEqual(capSessionsPreservingImportant(items, 0), [])
  assert.deepEqual(capSessionsPreservingImportant(null, 5), [])
  assert.equal(isImportantSession({ pendingApproval: { code: 'A1' } }), true)
})

test('Wave 1: compactTaskPreservingMetadata default-passthrough keeps future scalar fields across snapshot-cache AND HubCore wire compaction', () => {
  const now = 1_796_250_000_000
  const rawTask = {
    id: 'agy-ide:future-test',
    title: 'Future Metadata Session',
    status: 'idle',
    pinned: true,
    lastUserInputAt: now - 10_000,
    updatedAt: now - 5_000,
    futureCustomTag: 'vip-priority',
    voiceRoutingHint: 'en-fast',
    recentActivity: [{ huge: 'log' }],
    rawSteps: [{ step: 1 }],
    debugTrace: 'verbose-trace',
    transcript: [
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: 'world' },
    ],
  }

  // Direct helper check
  const direct = compactTaskPreservingMetadata(rawTask, { lastOutput: 'trimmed' })
  assert.equal(direct.futureCustomTag, 'vip-priority')
  assert.equal(direct.voiceRoutingHint, 'en-fast')
  assert.equal(direct.pinned, true)
  assert.equal(direct.lastUserInputAt, now - 10_000)
  assert.equal('recentActivity' in direct, false)
  assert.equal('rawSteps' in direct, false)
  assert.equal('debugTrace' in direct, false)

  // Snapshot cache round-trip check
  const snap = buildCachedHubStateSnapshot({
    activeHostId: 'mac-air',
    hosts: [{ hostId: 'mac-air', online: true, bridgeState: { tasks: [rawTask], approvals: [] } }],
  }, now)
  const snapTask = snap.hosts[0].bridgeState.tasks[0]
  assert.equal(snapTask.futureCustomTag, 'vip-priority', 'snapshot-cache must auto-preserve future scalar fields')
  assert.equal(snapTask.voiceRoutingHint, 'en-fast')
  assert.equal(snapTask.pinned, true)
  assert.equal(snapTask.lastUserInputAt, now - 10_000)
  assert.equal('rawSteps' in snapTask, false)

  // HubCore wire compaction check
  const hub = new HubCore({ now: () => now })
  const wire = hub.compactBridgeStateForWire({ tasks: [rawTask] }, now, { lite: false })
  const wireTask = wire.tasks[0]
  assert.equal(wireTask.futureCustomTag, 'vip-priority', 'HubCore wire compaction must auto-preserve future scalar fields')
  assert.equal(wireTask.voiceRoutingHint, 'en-fast')
  assert.equal(wireTask.pinned, true)
})

test('Wave 1: pickTopRecentTaskIds and isLowConfidencePinDrop enforce exact cross-tier policy', () => {
  const tasks = Array.from({ length: 12 }, (_, i) => ({
    id: `t-${i}`,
    updatedAt: i >= 6 ? 10_000 + i * 100 : 1_000 + i * 10,
  }))
  const top4 = pickTopRecentTaskIds(tasks, 4)
  assert.deepEqual([...top4].sort(), ['t-10', 't-11', 't-8', 't-9'])
  assert.equal(getTaskRecentTimestamp({ lastConclusionAt: 500, updatedAt: 300, lastActivity: 400 }), 500)

  // Low-confidence Antigravity RPC dropout -> protect pin
  assert.equal(
    isLowConfidencePinDrop(
      { harness: 'antigravity-ide', hasLiveSummary: false, stateMeta: { source: 'jsonl-tail' }, pinned: false },
      { pinned: true },
    ),
    true,
  )
  // High-confidence ls-rpc unpin -> allow unpin
  assert.equal(
    isLowConfidencePinDrop(
      { harness: 'antigravity-ide', hasLiveSummary: true, stateMeta: { source: 'ls-rpc' }, pinned: false },
      { pinned: true },
    ),
    false,
  )
  // Non-Antigravity harness -> never trigger Antigravity guard
  assert.equal(
    isLowConfidencePinDrop(
      { harness: 'codex', hasLiveSummary: false, pinned: false },
      { pinned: true },
    ),
    false,
  )
})
