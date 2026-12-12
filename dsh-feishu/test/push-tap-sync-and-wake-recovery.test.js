import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'

function createFakeEventTarget() {
  const listeners = new Map()
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    emit(type, evt = {}) {
      for (const fn of listeners.get(type) || []) fn(evt)
    },
  }
}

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

test('hidden -> visible foreground wake forces fresh fetch & SSE reconnect even when idleMs < 1500ms', async () => {
  let clock = 100_000
  let hubState = { ok: true, stateSeq: 10, hosts: [] }
  const fetchCalls = []
  const { FakeEventSource, instances } = createFakeEventSourceFactory()
  const docTarget = createFakeEventTarget()
  const winTarget = createFakeEventTarget()
  const doc = {
    visibilityState: 'visible',
    addEventListener: docTarget.addEventListener.bind(docTarget),
    getElementById: () => null,
    querySelectorAll: () => [],
  }
  const win = {
    addEventListener: winTarget.addEventListener.bind(winTarget),
    dispatchEvent: () => {},
  }

  const engine = createSyncEngine({
    getToken: () => 'tok-123',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return {
        json: async () => ({ ok: true, stateSeq: 11 + fetchCalls.length, hosts: [] }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: doc,
    windowRef: win,
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  engine.attachLifecycleListeners()
  await engine.fetchState({ silent: true })
  engine.connectSSE()
  assert.equal(instances.length, 1)
  instances[0].emitOpen()
  // Recent ping just 400ms before lock/unlock (simulating Walk Mode or recent bg wake)
  instances[0].emitEvent('ping', { ts: clock, stateSeq: hubState.stateSeq })

  const beforeFetchCount = fetchCalls.length
  doc.visibilityState = 'hidden'
  docTarget.emit('visibilitychange')
  clock += 400
  doc.visibilityState = 'visible'
  docTarget.emit('visibilitychange')

  // Allow microtasks to complete
  await new Promise(r => setTimeout(r, 10))
  assert.equal(instances[0].closed, true, 'must close potentially half-open iOS SSE socket on hidden -> visible wake')
  assert.equal(fetchCalls.length, beforeFetchCount + 1, 'must force one fresh state fetch on hidden -> visible wake')
  assert.equal(instances.length, 2, 'must open a fresh SSE connection after waking from hidden')
})

test('handlePushNotificationSync with forceReconnect always refreshes state and reconnects SSE even when idleMs < 1000ms', async () => {
  let clock = 200_000
  let hubState = { ok: true, stateSeq: 5, hosts: [] }
  const fetchCalls = []
  let afterFetchCalled = 0
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-push',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return {
        json: async () => ({ ok: true, stateSeq: 6 + fetchCalls.length, hosts: [] }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  await engine.fetchState({ silent: true })
  engine.connectSSE()
  instances[0].emitOpen()
  clock += 300
  const beforeFetches = fetchCalls.length

  engine.handlePushNotificationSync({
    forceReconnect: true,
    onAfterFetch: () => { afterFetchCalled += 1 },
  })
  await new Promise(r => setTimeout(r, 10))

  assert.equal(instances[0].closed, true, 'push tap must close old SSE socket before reconnect')
  assert.equal(fetchCalls.length, beforeFetches + 1, 'push tap must force fresh /api/state fetch')
  assert.equal(afterFetchCalled, 1, 'push tap must invoke onAfterFetch callback once fetch lands')
  assert.equal(instances.length, 2, 'push tap must re-establish SSE after fresh fetch')
})

test('watchdog detects silent zombie SSE after 18s (not 35s) and stays 0-traffic while 12s pings arrive', async () => {
  let clock = 300_000
  let hubState = { ok: true, stateSeq: 20, hosts: [] }
  const fetchCalls = []
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-wd',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return {
        json: async () => ({ ok: true, stateSeq: 20, hosts: [] }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  await engine.fetchState({ silent: true })
  engine.connectSSE()
  instances[0].emitOpen()
  const baselineFetches = fetchCalls.length

  // Healthy connection receiving 12s pings -> ZERO extra traffic on watchdog ticks
  clock += 12_000
  instances[0].emitEvent('ping', { ts: clock, stateSeq: 20 })
  engine.runWatchdogTick()
  clock += 12_000
  instances[0].emitEvent('ping', { ts: clock, stateSeq: 20 })
  engine.runWatchdogTick()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(fetchCalls.length, baselineFetches, 'healthy 12s ping stream must incur 0 watchdog fetches')
  assert.equal(instances.length, 1)

  // Silent drop: 19s with no ping (> 18s threshold) -> immediately recovers without waiting 35s
  clock += 19_000
  engine.runWatchdogTick()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(instances[0].closed, true, 'zombie SSE socket must be closed after 18s silence')
  assert.equal(fetchCalls.length, baselineFetches + 1, 'watchdog must fetch fresh state after 18s silence')
  assert.equal(instances.length, 2, 'watchdog must reconnect SSE after 18s silence')
})

test('ping with newer serverSeq triggers immediate resync without 4s lastStateFetchAt stall', async () => {
  let clock = 400_000
  let hubState = { ok: true, stateSeq: 30, hosts: [] }
  const fetchCalls = []
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-ping',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return {
        json: async () => ({ ok: true, stateSeq: fetchCalls.length === 1 ? 30 : 31, hosts: [] }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  await engine.fetchState({ silent: true })
  engine.connectSSE()
  instances[0].emitOpen()
  const baselineFetches = fetchCalls.length

  // Only 1.6s after last fetch (previously blocked by 4000ms guard!), server ping reports seq 31 != 30
  clock += 1600
  instances[0].emitEvent('ping', { ts: clock, stateSeq: 31 })
  await new Promise(r => setTimeout(r, 10))
  assert.equal(fetchCalls.length, baselineFetches + 1, 'ping stateSeq mismatch must resync immediately')
  assert.equal(hubState.stateSeq, 31)
})

test('openChat with fromApprovalJump pins to bottom even if stale session status is not approval yet', () => {
  const session = {
    id: 'agy-ide:sess-1',
    hostId: 'mac-air',
    title: '审批测试会话',
    status: 'running', // Stale pre-sync status!
    turnState: 'running',
    updatedAt: 1000,
    transcript: [],
  }
  const chatNav = createChatReadingAndNavController({
    isDemoMode: true,
    findSessionGlobal: id => (id === session.id ? { session, host: { hostId: 'mac-air' } } : null),
    getNormalizedSessions: () => [session],
    documentRef: {
      getElementById: () => null,
      body: { classList: { add: () => {}, remove: () => {} } },
    },
    windowRef: { innerWidth: 390 },
    storage: null,
  })

  // Seed a mid-chat reading bookmark that would normally stop openChat from pinning to bottom
  chatNav.readingBookmarks[session.id] = {
    mode: 'auto',
    scrollTop: 120,
    scrollHeight: 1200,
    clientHeight: 600,
    updatedAt: 900,
  }

  chatNav.openChat(session.id, { fromApprovalJump: true })
  assert.equal(chatNav.getChatPinnedToBottom(), true, 'approval push jump must pin chat to bottom despite stale status')
  assert.equal(chatNav.pendingRestoreScrollBySession.has(session.id), false, 'approval push jump must bypass saved mid-chat scroll bookmark')
})

test('controller native iOS push tap (__dshHandleNativePushTap) routes through unified force-sync & syncing indicator', async () => {
  const [ctrlSrc, rendererSrc] = await Promise.all([
    readFile(join(process.cwd(), 'hub/web/src/controller.js'), 'utf8'),
    readFile(join(process.cwd(), 'hub/web/src/chat/chat-stage-renderer.js'), 'utf8'),
  ])

  assert.match(ctrlSrc, /function handlePushTargetOpenAndSync\(/)
  assert.match(ctrlSrc, /__dshHandleNativePushTap:\s*\(payload = \{\}\) => \{\s*try \{\s*handlePushTargetOpenAndSync\(payload\);/)
  assert.match(ctrlSrc, /__dshOnAppForeground:\s*\(\) => \{/)
  assert.match(ctrlSrc, /syncEngine\.handlePushNotificationSync\(\{\s*forceReconnect:\s*true,\s*preferFull:\s*true,/)
  assert.match(rendererSrc, /isApprovalPushSyncingForSession/)
  assert.match(rendererSrc, /data-syncing-approval="1"/)
})

test('abortStale aborts a hanging pre-sleep /api/state fetch instead of waiting 30s, and push tap bypasses lite=1', async () => {
  let clock = 500_000
  let hubState = { ok: true, stateSeq: 1, hosts: [] }
  const calls = []
  let abortedFirst = false
  const { FakeEventSource } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-zombie',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: (url, init = {}) => {
      const idx = calls.length
      calls.push({ url, signal: init.signal })
      if (idx === 0) {
        // Simulate a frozen iOS keep-alive socket that hangs until aborted
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            abortedFirst = true
            reject(new Error('AbortError'))
          })
        })
      }
      return Promise.resolve({
        json: async () => ({ ok: true, stateSeq: 99, hosts: [] }),
      })
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })

  // Start initial fetch that hangs on a dead socket
  const hangingPromise = engine.fetchState({ silent: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/state?lite=1')

  // 7 seconds later (past 6s stale threshold, avoiding false aborts on healthy 2-5s cross-ocean links),
  // user taps a push notification -> must ABORT hanging fetch and fetch full /api/state directly!
  clock += 7000
  let afterCalled = false
  engine.handlePushNotificationSync({
    forceReconnect: true,
    preferFull: true,
    onAfterFetch: () => { afterCalled = true },
  })
  await new Promise(r => setTimeout(r, 20))
  await hangingPromise.catch(() => {})

  assert.equal(abortedFirst, true, 'must abort stalled pre-sleep fetch instead of piggybacking for 30s')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, '/api/state', 'push tap must bypass lite=1 and fetch full /api/state directly')
  assert.equal(hubState.stateSeq, 99)
  assert.equal(afterCalled, true)
})

test('openChat triggers freshness sync on manual tap (skips duplicate on fromPushSync) and reanchorLatestTurn resets viewport anchor', () => {
  const session = {
    id: 'agy-ide:sess-fresh',
    hostId: 'mac-air',
    title: '新结论会话',
    status: 'idle',
    turnState: 'conclusion',
    updatedAt: 2000,
    transcript: [],
  }
  let refreshCount = 0
  const chatNav = createChatReadingAndNavController({
    isDemoMode: true,
    findSessionGlobal: id => (id === session.id ? { session, host: { hostId: 'mac-air' } } : null),
    getNormalizedSessions: () => [session],
    maybeRefreshStateOnChatOpen: () => { refreshCount += 1 },
    documentRef: {
      getElementById: () => null,
      body: { classList: { add: () => {}, remove: () => {} } },
    },
    windowRef: { innerWidth: 390 },
    storage: null,
  })

  chatNav.openChat(session.id)
  assert.equal(refreshCount, 1, 'manual openChat triggers freshness check')

  chatNav.openChat(session.id, { fromPushSync: true })
  assert.equal(refreshCount, 1, 'push-sync openChat skips duplicate freshness check')

  chatNav.setChatPinnedToBottom(true)
  assert.equal(chatNav.isAnchorLatestReplyPending(session.id), false)
  chatNav.reanchorLatestTurn(session.id)
  assert.equal(chatNav.isAnchorLatestReplyPending(session.id), true)
  assert.equal(chatNav.getChatPinnedToBottom(), false)
})

test('optional local iOS shell WebShellView flushes pending push taps and invokes __dshOnAppForeground on didBecomeActive', async t => {
  const webShellPath = join(process.cwd(), 'ios-local-shell/PocketAgentsShell/WebShellView.swift')
  const pushBridgePath = join(process.cwd(), 'ios-local-shell/PocketAgentsShell/NativePushBridge.swift')
  if (!existsSync(webShellPath) || !existsSync(pushBridgePath)) {
    t.skip('ios-local-shell is gitignored and absent in clean CI checkouts')
    return
  }
  const [webShellSrc, pushBridgeSrc] = await Promise.all([
    readFile(webShellPath, 'utf8'),
    readFile(pushBridgePath, 'utf8'),
  ])
  assert.match(webShellSrc, /NativePushBridge\.shared\.flushPendingTapIfPossible\(\)/)
  assert.match(webShellSrc, /window\.__dshOnAppForeground/)
  assert.match(pushBridgeSrc, /retryRemaining:\s*Int\s*=\s*2/)
})
