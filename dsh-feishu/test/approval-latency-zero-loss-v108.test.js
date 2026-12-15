import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { TurboController, isConversationLogsWatched } from '../../dsh-turbo/index.js'
import { loadLiveTrajectorySummaries } from '../lib/antigravity/hub-rpc.js'
import { HubAgent } from '../lib/hub-agent.js'
import { HubCore } from '../../hub/hub-core.js'
import { buildApnsPayload } from '../../hub/apns-push.js'
import { createHubServer } from '../../hub/server.js'
import { applyStateDelta } from '../../hub/web/src/state/delta-merge.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'

function createFakeEventSourceFactory() {
  const instances = []
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.readyState = 0
      this.closed = false
      this.listeners = new Map()
      this.onopen = null
      this.onerror = null
      instances.push(this)
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }
    emitOpen() {
      this.readyState = 1
      if (typeof this.onopen === 'function') this.onopen({})
    }
    emitEvent(type, data) {
      const payload = typeof data === 'string' ? data : JSON.stringify(data)
      for (const fn of this.listeners.get(type) || []) fn({ data: payload })
    }
    close() {
      this.closed = true
      this.readyState = 2
    }
  }
  return { FakeEventSource, instances }
}

test('v1.0.8 Host Watcher: ranks by transcript.jsonl mtime (not frozen logs/ dir mtime), caps at 16, and honors priority convs', async () => {
  const brainDir = await mkdtemp(join(tmpdir(), 'pa-v108-turbo-'))
  const priorityIds = ['conv-priority-pinned']
  const turbo = new TurboController({
    hostId: 'test-air',
    brainDirs: [brainDir],
    getPriorityConvIds: () => priorityIds,
    fetchImpl: async () => ({ ok: false }),
  })
  try {
    const nowSec = Math.floor(Date.now() / 1000)

    // 1. Long-running main conversation created 30 days ago (frozen logsDir mtime),
    //    but its transcript.jsonl was JUST written 1 second ago (APFS real-world case!)
    const oldMainLogs = join(brainDir, 'conv-old-main', '.system_generated', 'logs')
    await mkdir(oldMainLogs, { recursive: true })
    const oldMainTr = join(oldMainLogs, 'transcript.jsonl')
    await writeFile(oldMainTr, '{"step_index":1}\n', 'utf8')
    await utimes(oldMainTr, nowSec - 1, nowSec - 1)
    await utimes(oldMainLogs, nowSec - 30 * 86400, nowSec - 30 * 86400)

    // 2. Priority active conversation with older transcript mtime (still guaranteed watched)
    const prioLogs = join(brainDir, 'conv-priority-pinned', '.system_generated', 'logs')
    await mkdir(prioLogs, { recursive: true })
    const prioTr = join(prioLogs, 'transcript.jsonl')
    await writeFile(prioTr, '{"step_index":1}\n', 'utf8')
    await utimes(prioTr, nowSec - 86400, nowSec - 86400)
    await utimes(prioLogs, nowSec - 86400, nowSec - 86400)

    // 3. 18 newer subagent/chat directories (would have evicted conv-old-main under old logsDir-mtime & cap-6 logic)
    for (let i = 0; i < 18; i += 1) {
      const subLogs = join(brainDir, `conv-sub-${i}`, '.system_generated', 'logs')
      await mkdir(subLogs, { recursive: true })
      const tr = join(subLogs, 'transcript.jsonl')
      await writeFile(tr, '{"step_index":0}\n', 'utf8')
      const ts = nowSec - 100 - i * 10
      await utimes(tr, ts, ts)
      await utimes(subLogs, nowSec - 5, nowSec - 5) // newer dir mtime, older file mtime
    }

    await turbo.refreshFileWatchers()
    const agyLogWatchers = [...turbo.watchers.keys()].filter(k => k.endsWith('/.system_generated/logs'))
    assert.equal(agyLogWatchers.length, 16, 'default agy-logs watcher cap must be 16')
    assert.equal(
      isConversationLogsWatched([brainDir], 'conv-old-main'),
      true,
      'long-running conversation with fresh transcript.jsonl must stay FSEvents-watched despite ancient logsDir mtime',
    )
    assert.equal(
      isConversationLogsWatched([brainDir], 'conv-priority-pinned'),
      true,
      'priority active conversation must never be evicted from FSEvents watching',
    )
    assert.equal(
      isConversationLogsWatched([brainDir], 'conv-sub-17'),
      false,
      'oldest conversations beyond top-16 must not leak FSWatchers',
    )
  } finally {
    turbo.stop()
    assert.equal(
      isConversationLogsWatched([brainDir], 'conv-old-main'),
      false,
      'stop() must decrement activeWatchedConvLogs cleanly',
    )
    await rm(brainDir, { recursive: true, force: true })
  }
})

test('v1.0.8 Host Power & Network: slow-RTT periodic timer skips mid-flight tick (no double-heartbeat storm), while real events still retick', async () => {
  let resolveFirstFetch = null
  let firstHeartbeatEntered = null
  const firstHeartbeatStarted = new Promise(resolve => { firstHeartbeatEntered = resolve })
  let heartbeatCount = 0
  const fakeFetch = async (url, opts) => {
    const u = String(url || '')
    if (u.includes('/api/events')) {
      // Simulate an open SSE stream that stays open until aborted on stop()
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              read: () => new Promise(resolve => {
                opts?.signal?.addEventListener?.('abort', () => resolve({ done: true }), { once: true })
              }),
              cancel: async () => {},
            }
          },
        },
      }
    }
    if (!u.endsWith('/api/heartbeat')) {
      return { ok: false, status: 404, json: async () => ({}) }
    }
    heartbeatCount += 1
    if (heartbeatCount === 1) {
      firstHeartbeatEntered()
      await new Promise(resolve => { resolveFirstFetch = resolve })
    }
    return {
      ok: true,
      json: async () => ({ ok: true, activeHostId: 'mac-mini', commands: [] }),
    }
  }
  const agent = new HubAgent({
    config: {
      hostId: 'mac-mini',
      hostName: 'Mac mini',
      hubUrl: 'http://127.0.0.1:19999',
      hubToken: 'tok-test',
      hubPollMs: 40,
      enableAntigravityIde: false,
      enableExternalHarnesses: false,
      antigravityBrainDirs: [],
      claudeHome: '/nonexistent-claude-home',
      dshHome: '',
    },
    bridge: {
      getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }),
    },
    fetchImpl: fakeFetch,
    execImpl: async () => ({ stdout: '' }),
    logger: { info() {}, warn() {}, log() {} },
  })

  try {
    agent.start()
    // Simulate live Hub SSE (just like production Mac mini with TurboController connected)
    // so this test proves BOTH: (a) mid-flight periodic ticks never queue double-heartbeat storms,
    // and (b) 5s low-power idle backoff stays intact after completion.
    agent.turbo.sseConnected = true
    // Wait until the initial tick enters /api/heartbeat and routine 40ms timer has fired 2-3 times while polling=true
    await firstHeartbeatStarted
    await new Promise(r => setTimeout(r, 110))
    assert.equal(heartbeatCount, 1, 'only 1 heartbeat should be in-flight')
    assert.equal(agent.pendingRetick, false, 'routine periodic timer must NOT set pendingRetick while heartbeat is in-flight')

    // Finish first heartbeat -> must NOT immediately fire a redundant 2nd heartbeat (even across another 60ms interval)
    resolveFirstFetch()
    await new Promise(r => setTimeout(r, 60))
    assert.equal(heartbeatCount, 1, 'slow-RTT periodic tick completion must NOT trigger a double-heartbeat storm and must keep 5s idle backoff')

    // Now verify that an explicit event-driven trigger (e.g. FSEvents / approval) while polling=true DOES queue pendingRetick
    let resolveSlowEventFetch = null
    let enteredSlowFetch = null
    const slowFetchStarted = new Promise(resolve => { enteredSlowFetch = resolve })
    agent.fetch = async (url, opts) => {
      const u = String(url || '')
      if (!u.endsWith('/api/heartbeat')) return fakeFetch(url, opts)
      heartbeatCount += 1
      if (heartbeatCount === 2) {
        enteredSlowFetch()
        await new Promise(resolve => { resolveSlowEventFetch = resolve })
      }
      return { ok: true, json: async () => ({ ok: true, activeHostId: 'mac-mini', commands: [] }) }
    }
    const p1 = agent.tick()
    await slowFetchStarted
    assert.equal(agent.polling, true)
    const p2 = agent.tick() // event-driven call mid-flight
    assert.equal(agent.pendingRetick, true, 'explicit event-driven tick mid-flight MUST set pendingRetick')
    resolveSlowEventFetch()
    await Promise.all([p1, p2])
    await new Promise(r => setTimeout(r, 25))
    assert.equal(heartbeatCount, 3, 'event-driven mid-flight trigger must flush immediately once prior tick finishes')
  } finally {
    agent.stop()
  }
})

test('v1.0.8 Cloud Hub Fast-Path: approval emits <1.5KB approval_fast SSE BEFORE state_delta and enriches APNs push payload compactly', async () => {
  const pushedPayloads = []
  const hub = new HubCore({
    stateFile: null,
    apnsConfig: { configured: true, keyId: 'K', teamId: 'T', bundleId: 'vip.agentrun.pocketagents.shell' },
    apnsSender: async (_dev, payload) => {
      pushedPayloads.push(payload)
      return { ok: true }
    },
  })
  hub.apnsDevices.set('a'.repeat(64), {
    deviceToken: 'a'.repeat(64),
    bundleId: 'vip.agentrun.pocketagents.shell',
    environment: 'production',
    createdAt: Date.now(),
  })

  // Baseline heartbeat (running task, no approval)
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:conv-fast-1',
          title: '核心修复会话',
          harness: 'antigravity-ide',
          status: 'running',
          updatedAt: Date.now(),
          stateMeta: { source: 'ls-rpc', confidence: 'high', observedAt: Date.now() },
          transcript: [{ role: 'user', text: '帮我修一下审批延迟' }],
        },
      ],
      approvals: [],
    },
  })

  const token = 'test-v108-approval-fast-token-12345'
  const { server } = createHubServer({ hub, token, requireToken: true })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()

  const receivedEvents = []
  let sseReq = null
  try {
    const initState = hub.getFullState()
    const baseSeq = initState.stateSeq

    await new Promise((resolveOpen, rejectOpen) => {
      sseReq = http.get(
        `http://127.0.0.1:${port}/api/events?initial=0&delta=1&tp=1&resync=1&seq=${baseSeq}&token=${encodeURIComponent(token)}`,
        { headers: { accept: 'text/event-stream', 'user-agent': 'Mozilla/5.0 (iPhone)' } },
        res => {
          let buf = ''
          res.on('data', chunk => {
            buf += chunk.toString('utf8')
            const parts = buf.split('\n\n')
            buf = parts.pop() || ''
            for (const part of parts) {
              if (!part.trim()) continue
              const lines = part.split('\n')
              const evLine = lines.find(l => l.startsWith('event:'))
              const dataLine = lines.find(l => l.startsWith('data:'))
              if (!evLine || !dataLine) continue
              const name = evLine.slice(6).trim()
              const raw = dataLine.slice(5).trim()
              receivedEvents.push({ name, raw, json: JSON.parse(raw) })
              if (name === 'ping') resolveOpen()
            }
          })
          res.on('error', rejectOpen)
        },
      )
      sseReq.on('error', rejectOpen)
    })

    // Trigger new approval via heartbeat (with large assistant transcript to simulate realistic delta size)
    const approvalObj = {
      code: 'AGY-FAST01-42',
      agentId: 'agy-ide:conv-fast-1',
      harness: 'antigravity-ide',
      toolName: 'run_command (BypassSandbox)',
      promptTitle: 'Allow Deploy Script?',
      subtitle: 'Needs host execution',
      commandLine: 'gcloud compute ssh dsh-remotecontrol-hub --zone=us-east1-b',
      reason: 'Deploy Script: gcloud compute ssh',
      options: [
        { index: 1, label: 'Yes, allow this time' },
        { index: 2, label: 'Yes, and always allow in this conversation' },
        { index: 4, label: 'No (tell the agent what to do instead)' },
      ],
    }
    hub.handleHeartbeat({
      hostId: 'ccdemacbook-air',
      hostName: 'cc的MacBook Air',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:conv-fast-1',
            title: '核心修复会话',
            harness: 'antigravity-ide',
            status: 'approval',
            turnState: 'approval',
            updatedAt: Date.now() + 100,
            stateMeta: { source: 'ls-rpc', confidence: 'high', observedAt: Date.now() + 100 },
            pendingApproval: approvalObj,
            transcript: [
              { role: 'user', text: '帮我修一下审批延迟' },
              { role: 'assistant', text: '正在执行远程部署检查。'.repeat(400) },
            ],
          },
        ],
        approvals: [approvalObj],
      },
    })

    await new Promise(r => setTimeout(r, 80))

    const fastIdx = receivedEvents.findIndex(e => e.name === 'approval_fast')
    const deltaIdx = receivedEvents.findIndex(e => e.name === 'state_delta')
    assert.ok(fastIdx >= 0, 'must emit event: approval_fast on new approval')
    assert.ok(deltaIdx > fastIdx, 'approval_fast MUST arrive strictly BEFORE the heavier state_delta frame')
    assert.ok(receivedEvents[fastIdx].raw.length < 1500, `approval_fast must stay <1.5KB, got ${receivedEvents[fastIdx].raw.length}B`)
    assert.equal(receivedEvents[fastIdx].json.hosts[0].approvals[0].code, 'AGY-FAST01-42')

    // Subsequent state_delta must still apply cleanly against initState with zero seq drift
    const merged = applyStateDelta(initState, receivedEvents[deltaIdx].json)
    assert.equal(merged.ok, true, 'state_delta after approval_fast must remain 100% lossless')
    assert.equal(merged.state.hosts[0].bridgeState.approvals[0].code, 'AGY-FAST01-42')

    // Verify APNs push payload includes compact instant-card metadata while staying well below 4KB limit
    assert.equal(pushedPayloads.length, 1)
    const apnsWire = buildApnsPayload(pushedPayloads[0])
    const apnsJson = JSON.stringify(apnsWire)
    assert.ok(Buffer.byteLength(apnsJson, 'utf8') < 1600, `APNs payload must stay well below 4KB, got ${Buffer.byteLength(apnsJson, 'utf8')}B`)
    assert.equal(apnsWire.dsh.code, 'AGY-FAST01-42')
    assert.equal(apnsWire.dsh.harness, 'antigravity-ide')
    assert.equal(apnsWire.dsh.commandLine, 'gcloud compute ssh dsh-remotecontrol-hub --zone=us-east1-b')
    assert.equal(apnsWire.dsh.options.length, 3)
  } finally {
    sseReq?.destroy()
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
  }
})

test('v1.0.8 Mobile Sync Dedup & Fast Approval Overlay: coalesces iOS push-tap + foreground wake burst to 1 fetch and renders approvals at 0ms', async () => {
  let clock = 800_000
  let resolveFetch = null
  const fetchCalls = []
  const { FakeEventSource, instances } = createFakeEventSourceFactory()
  let fastUpdates = 0

  const store = createSessionStore({
    isDemoMode: true,
    now: () => clock,
    storage: null,
    sessionStoreRef: null,
    windowRef: { __dshSettlingApprovals: {} },
  })
  store.setHubState({
    ok: true,
    stateSeq: 100,
    hosts: [
      {
        hostId: 'mac-air',
        hostName: 'Air',
        online: true,
        activelyConnected: true,
        lastSeen: clock,
        bridgeState: {
          tasks: [
            {
              id: 'agy-ide:sess-main',
              title: '主力会话',
              status: 'running',
              turnState: 'running',
              updatedAt: clock,
              transcript: [{ role: 'user', text: '继续' }],
            },
          ],
          approvals: [],
        },
      },
    ],
  })

  const engine = createSyncEngine({
    getToken: () => 'tok-dedup',
    getHubState: () => store.getHubState(),
    setHubState: next => store.setHubState(next),
    onFastApprovalUpdate: payload => {
      if (store.applyFastApprovalSnapshot(payload)) fastUpdates += 1
    },
    apiFetch: async url => {
      fetchCalls.push(url)
      if (fetchCalls.length === 1) {
        await new Promise(resolve => { resolveFetch = resolve })
      }
      return {
        json: async () => ({
          ok: true,
          stateSeq: 101,
          hosts: store.getHubState().hosts,
        }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  // 1. Simulate iOS wake burst: push tap at t=0, __dshOnAppForeground at t+30ms, visibilitychange at t+60ms
  let afterTapCount = 0
  engine.handlePushNotificationSync({
    forceReconnect: true,
    preferFull: true,
    onAfterFetch: () => { afterTapCount += 1 },
  })
  clock += 30
  engine.resumeForegroundSync({ fromBackground: true, force: true })
  clock += 30
  engine.resumeForegroundSync({ fromBackground: false })

  resolveFetch()
  await new Promise(r => setTimeout(r, 25))

  assert.equal(fetchCalls.length, 1, 'push tap + foreground wake + visibilitychange burst MUST coalesce into 1 single /api/state fetch')
  assert.equal(fetchCalls[0], '/api/state', 'push tap must fetch full /api/state directly')
  assert.equal(afterTapCount, 1)
  assert.equal(instances.length, 1, 'must open only 1 fresh SSE connection after wake burst')

  // 2. Live SSE `approval_fast` renders approval immediately BEFORE state_delta arrives, and clears cleanly once stateSeq catches up
  instances[0].emitOpen()
  instances[0].emitEvent('approval_fast', {
    ok: true,
    stateSeq: 102,
    ts: clock,
    hosts: [
      {
        hostId: 'mac-air',
        approvals: [
          {
            code: 'AGY-FAST-99',
            agentId: 'agy-ide:sess-main',
            harness: 'antigravity-ide',
            promptTitle: 'Allow command?',
            commandLine: 'npm test',
          },
        ],
      },
    ],
  })
  assert.equal(fastUpdates, 1)
  assert.equal(store.getHubState().stateSeq, 101, 'approval_fast must NOT mutate canonical hubState.stateSeq')
  const fastSessions = store.getNormalizedSessions({ hostId: 'ALL_HOSTS' })
  assert.equal(fastSessions[0].status, 'approval')
  assert.equal(fastSessions[0].approvalObj?.code, 'AGY-FAST-99')

  // 3. Push-tap instant hint shows card at 0ms and disappears immediately when cleared after fetch (zero ghost approval!)
  store.setHubState({
    ...store.getHubState(),
    stateSeq: 102,
  })
  store.setPushApprovalHint({
    hostId: 'mac-air',
    agentId: 'agy-ide:sess-main',
    approval: {
      code: 'AGY-PUSH-77',
      promptTitle: 'Allow deploy?',
      commandLine: 'bash deploy.sh',
    },
  })
  assert.equal(store.getNormalizedSessions({ hostId: 'ALL_HOSTS' })[0].approvalObj?.code, 'AGY-PUSH-77')
  store.clearPushApprovalHint('agy-ide:sess-main')
  assert.equal(store.getNormalizedSessions({ hostId: 'ALL_HOSTS' })[0].approvalObj, null, 'cleared push hint must never linger as ghost approval')
})

test('v1.0.8 Chat Open Priority: defers non-urgent earlier-history hydration for approvals, while keeping cold & idle hydration immediate', async () => {
  const hydratedCalls = []
  let activeId = ''
  const makeSession = (id, overrides = {}) => ({
    id,
    hostId: 'mac-air',
    title: '测试会话',
    status: 'approval',
    turnState: 'approval',
    updatedAt: 5000,
    sessionRev: 'rev-1',
    approvalObj: { code: 'AGY-1' },
    _wireTruncated: false,
    _historyTextTruncated: true,
    transcript: [
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: '完整最新回复内容' },
    ],
    ...overrides,
  })
  const sessionsById = new Map([
    ['s-approval-intact', makeSession('s-approval-intact')],
    ['s-approval-cold', makeSession('s-approval-cold', { _wireTruncated: true })],
    ['s-idle-history', makeSession('s-idle-history', { status: 'idle', turnState: 'conclusion', approvalObj: null })],
  ])

  const nav = createChatReadingAndNavController({
    isDemoMode: true,
    getActiveSessionId: () => activeId,
    setActiveSession: sid => { activeId = sid },
    findSessionGlobal: id => (sessionsById.has(id) ? { session: sessionsById.get(id), host: { hostId: 'mac-air' } } : null),
    getNormalizedSessions: () => [...sessionsById.values()],
    hydrateColdSessionTranscript: (hostId, sid) => {
      hydratedCalls.push({ hostId, sid, at: Date.now() })
    },
    documentRef: {
      getElementById: () => null,
      body: { classList: { add() {}, remove() {} } },
    },
    windowRef: { innerWidth: 390 },
    storage: null,
  })

  // 1. Approval with intact latest reply: history-only hydration is deferred (does NOT compete at t=0ms)
  nav.openChat('s-approval-intact', { fromApprovalJump: true })
  assert.equal(hydratedCalls.length, 0, 'approval with intact latest reply must defer non-urgent earlier-history hydration')

  // 2. Cold approval whose latest reply IS truncated: STILL hydrates immediately at t=0ms
  nav.openChat('s-approval-cold', { fromApprovalJump: true })
  assert.equal(hydratedCalls.length, 1)
  assert.equal(hydratedCalls[0].sid, 's-approval-cold')

  // 3. Normal idle conclusion session: STILL hydrates immediately at t=0ms
  nav.openChat('s-idle-history')
  assert.equal(hydratedCalls.length, 2)
  assert.equal(hydratedCalls[1].sid, 's-idle-history')
})

test('v1.0.8 Host Watcher Subagent Filter (#3): excludes known subagents from the 16 watcher slots so main conversations stay watched', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'dsh-v108-subfilter-'))
  try {
    const brainDir = join(tmpDir, 'brain')
    const baseSec = Math.floor(Date.now() / 1000) - 300
    const subagentIds = new Set()

    // Create 12 main conversations (older) and 14 freshly-finished subagents (newer)
    for (let i = 0; i < 12; i++) {
      const convId = `main-conv-${String(i).padStart(2, '0')}`
      const logsDir = join(brainDir, convId, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const tf = join(logsDir, 'transcript.jsonl')
      await writeFile(tf, '{"step_index":0,"type":"USER_INPUT","content":"hi"}\n', 'utf8')
      await utimes(tf, baseSec + i, baseSec + i)
    }
    for (let i = 0; i < 14; i++) {
      const subId = `sub-img-${String(i).padStart(2, '0')}`
      subagentIds.add(subId)
      const logsDir = join(brainDir, subId, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const tf = join(logsDir, 'transcript.jsonl')
      await writeFile(tf, '{"step_index":0,"type":"SYSTEM_MESSAGE","content":"subagent"}\n', 'utf8')
      await utimes(tf, baseSec + 200 + i, baseSec + 200 + i)
    }

    const tc = new TurboController({
      brainDirs: [brainDir],
      isExcludedConvId: cid => subagentIds.has(cid),
    })
    try {
      await tc.refreshFileWatchers()
      for (let i = 0; i < 12; i++) {
        const convId = `main-conv-${String(i).padStart(2, '0')}`
        assert.equal(
          isConversationLogsWatched([brainDir], convId),
          true,
          `main conversation ${convId} must NOT be evicted by newer subagents`,
        )
      }
      for (const subId of subagentIds) {
        assert.equal(
          isConversationLogsWatched([brainDir], subId),
          false,
          `excluded subagent ${subId} must NOT consume a watcher slot`,
        )
      }
    } finally {
      tc.stop()
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('v1.0.8 Antigravity RPC Tail Window (#4): bounds GetCascadeTrajectorySteps to trailing 6 steps while preserving planModel and terminal liveError', async () => {
  const stepOffsetsRequested = new Map()
  const execImpl = async (bin) => {
    if (bin === 'ps') {
      return {
        stdout: '12345 /usr/local/bin/agy --hub --hub-port=43999 --csrf_token=tok-tail-test\n',
      }
    }
    return { stdout: '' }
  }
  const fetchImpl = async (url, init) => {
    const u = String(url || '')
    const body = init?.body ? JSON.parse(init.body) : {}
    if (u.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        json: async () => ({
          trajectorySummaries: {
            'conv-huge-turn': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 1156,
              lastUserInputStepIndex: 1000,
              lastModifiedTime: new Date().toISOString(),
            },
            'conv-short-turn': {
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 12,
              lastUserInputStepIndex: 9,
              lastModifiedTime: new Date().toISOString(),
            },
          },
        }),
      }
    }
    if (u.endsWith('/GetCascadeTrajectorySteps')) {
      stepOffsetsRequested.set(body.cascadeId, body.stepOffset)
      if (body.cascadeId === 'conv-huge-turn') {
        return {
          ok: true,
          json: async () => ({
            steps: [
              { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { generatorModel: 'MODEL_PLACEHOLDER_M535' }, plannerResponse: { response: '' } },
              { type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', status: 'CORTEX_STEP_STATUS_ERROR', error: { userErrorMessage: 'Model quota exhausted' } },
            ],
          }),
        }
      }
      return {
        ok: true,
        json: async () => ({
          steps: [
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userConfig: { plannerConfig: { planModel: 'Gemini 4 Pro' } } } },
            { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'Done.' } },
          ],
        }),
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  const summaries = await loadLiveTrajectorySummaries({
    minFreshAt: Date.now(),
    execImpl,
    fetchImpl,
    readFileImpl: async () => { throw new Error('ENOENT') },
    homeDir: '/tmp/nonexistent-home-v108',
  })

  assert.equal(stepOffsetsRequested.get('conv-huge-turn'), 1150, 'long 156-step turn must fetch only trailing 6 steps (1156 - 6 = 1150), NOT 1000')
  assert.equal(summaries.get('conv-huge-turn')?.planModel, 'MODEL_PLACEHOLDER_M535', 'must still extract generatorModel from tail step')
  assert.match(summaries.get('conv-huge-turn')?.liveError?.message || '', /Model quota exhausted/, 'must still surface terminal liveError from tail step')

  assert.equal(stepOffsetsRequested.get('conv-short-turn'), 9, 'short 3-step turn must keep lastUserInputStepIndex=9')
  assert.equal(summaries.get('conv-short-turn')?.planModel, 'Gemini 4 Pro', 'short turn must still extract userInput planModel')
})
