import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'
import { applyStateDelta } from '../../hub/web/src/state/delta-merge.js'
import { captureStateDigest, buildStateDelta } from '../../hub/delta-state.js'
import { HubCore } from '../../hub/hub-core.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'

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
  assert.match(pushBridgeSrc, /isFlushingTap/)
  assert.match(pushBridgeSrc, /pendingTapSeq/)
})

test('v1.2.29 OTA reload never fires while entering background (hidden), reloads safely on idle foreground resume, and never drops state when sessionStorage dedupes reload', async () => {
  let clock = 600_000
  let hubState = { ok: true, stateSeq: 1, build: { uiBuild: 'OLD111' }, hosts: [] }
  const replacedUrls = []
  let typingBusy = true
  const docTarget = createFakeEventTarget()
  const winTarget = createFakeEventTarget()
  const doc = {
    visibilityState: 'visible',
    addEventListener: docTarget.addEventListener.bind(docTarget),
    getElementById: () => null,
    querySelectorAll: () => [{ getAttribute: () => '/assets/index-OLD111.js' }],
  }
  const win = {
    location: {
      href: 'https://harness.agentrun.vip/',
      replace: u => { replacedUrls.push(u) },
    },
    addEventListener: winTarget.addEventListener.bind(winTarget),
    dispatchEvent: () => {},
  }
  const sessMap = new Map()
  const sessionStoreRef = {
    getItem: k => (sessMap.has(k) ? sessMap.get(k) : null),
    setItem: (k, v) => { sessMap.set(k, String(v)) },
  }
  const { FakeEventSource } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-ota',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    hasActiveUserInputInProgress: () => typingBusy,
    apiFetch: async () => ({ json: async () => ({ ok: true, stateSeq: 2, build: { uiBuild: 'NEW222' }, hosts: [] }) }),
    EventSourceImpl: FakeEventSource,
    documentRef: doc,
    windowRef: win,
    storage: null,
    sessionStoreRef,
    now: () => clock,
  })
  engine.attachLifecycleListeners()

  // 1. New build arrives while user has chat open -> deferred
  engine.applyHubState({ ok: true, stateSeq: 2, build: { uiBuild: 'NEW222' }, hosts: [] })
  assert.equal(replacedUrls.length, 0)
  assert.equal(engine.isPendingBackgroundUiReload(), true)
  assert.equal(hubState.stateSeq, 2)

  // 2. User closes chat and puts app into background -> MUST NOT reload while hidden!
  typingBusy = false
  doc.visibilityState = 'hidden'
  docTarget.emit('visibilitychange')
  assert.equal(replacedUrls.length, 0, 'must never trigger OTA page reload while entering background (iOS freezes WKWebView mid-boot)')
  assert.equal(engine.isPendingBackgroundUiReload(), true)

  // 3. User returns to idle foreground list -> now reloads cleanly with fresh network & SSE
  clock += 5000
  doc.visibilityState = 'visible'
  docTarget.emit('visibilitychange')
  assert.equal(replacedUrls.length, 1, 'must apply deferred OTA reload once visible and idle')
  assert.match(replacedUrls[0], /\?_r=/)
  assert.equal(engine.isPendingBackgroundUiReload(), false)

  // 4. If sessionStorage already recorded target build (reload blocked), applyHubState MUST NOT drop nextState!
  const engine2 = createSyncEngine({
    getToken: () => 'tok-ota2',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    hasActiveUserInputInProgress: () => false,
    EventSourceImpl: FakeEventSource,
    documentRef: doc,
    windowRef: win,
    storage: null,
    sessionStoreRef, // already contains dsh_reloaded_ui_build = 'NEW222'
    now: () => clock,
  })
  engine2.applyHubState({ ok: true, stateSeq: 99, build: { uiBuild: 'NEW222' }, hosts: [{ hostId: 'h1' }] })
  assert.equal(hubState.stateSeq, 99, 'must still apply fresh state when reloadWithFreshAppShell is deduped by sessionStorage')
  assert.equal(hubState.hosts.length, 1)
})

test('v1.2.29 page booted while hidden initializes wasHiddenSinceLastSync=true and forces fetch+SSE on first visible wake', async () => {
  let clock = 700_000
  let hubState = { ok: true, stateSeq: 10, hosts: [] }
  const fetchCalls = []
  const docTarget = createFakeEventTarget()
  const winTarget = createFakeEventTarget()
  const doc = {
    visibilityState: 'hidden', // booted in background!
    addEventListener: docTarget.addEventListener.bind(docTarget),
    getElementById: () => null,
    querySelectorAll: () => [],
  }
  const win = {
    addEventListener: winTarget.addEventListener.bind(winTarget),
    dispatchEvent: () => {},
  }
  const { FakeEventSource, instances } = createFakeEventSourceFactory()
  const engine = createSyncEngine({
    getToken: () => 'tok-bg-boot',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return { json: async () => ({ ok: true, stateSeq: 10 + fetchCalls.length, hosts: [] }) }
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
  const fetchesBeforeWake = fetchCalls.length

  // First visibilitychange -> visible (no prior hidden event ever fired after boot!)
  clock += 300
  doc.visibilityState = 'visible'
  docTarget.emit('visibilitychange')
  await new Promise(r => setTimeout(r, 15))

  assert.equal(fetchCalls.length, fetchesBeforeWake + 1, 'must force fresh fetch on first visible wake after background boot')
  assert.equal(instances.length, 1, 'must establish SSE connection on first visible wake')
})

test('v1.2.29 foreground wake aborts pre-sleep fetch immediately (<6s), retries cellular-thaw failures, and self-heals on SSE onopen', async () => {
  let clock = 800_000
  let hubState = { ok: true, stateSeq: 5, hosts: [] }
  const calls = []
  let abortedPreSleep = false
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
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-wake',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    retryDelaysMs: [5, 5],
    apiFetch: (url, init = {}) => {
      const idx = calls.length
      calls.push({ url, signal: init.signal })
      if (idx === 0) {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            abortedPreSleep = true
            reject(new Error('AbortError'))
          })
        })
      }
      // Attempts 1 & 2 fail immediately (simulating iOS cellular IPv6 thaw), attempt 3 succeeds!
      if (idx === 1 || idx === 2) {
        return Promise.reject(new Error('Load failed'))
      }
      return Promise.resolve({
        json: async () => ({ ok: true, stateSeq: 77, hosts: [] }),
      })
    },
    EventSourceImpl: FakeEventSource,
    documentRef: doc,
    windowRef: win,
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })
  engine.attachLifecycleListeners()

  // Start fetch right before entering background
  const preSleepPromise = engine.fetchState({ silent: true })
  clock += 500
  doc.visibilityState = 'hidden'
  docTarget.emit('visibilitychange')

  // Only 1.5s later (< 6s threshold!), user unlocks phone -> MUST abort pre-sleep socket immediately & succeed on 3rd wake retry!
  clock += 1500
  doc.visibilityState = 'visible'
  docTarget.emit('visibilitychange')
  await new Promise(r => setTimeout(r, 40))
  await preSleepPromise.catch(() => {})

  assert.equal(abortedPreSleep, true, 'must immediately abort pre-sleep fetch on foreground wake even under 6s')
  assert.equal(calls.length, 4, 'initial pre-sleep + 2 transient Load failed + 3rd wake retry success')
  assert.equal(hubState.stateSeq, 77)
  assert.equal(instances.length, 1)
})

test('v1.2.29 serverBootId detects Hub restart even when curSeq - nextSeq <= 16 or seqs collide, and controller deduplicates duplicate native push taps', async () => {
  const hub1 = new HubCore({ now: () => 1000 })
  const hub2 = new HubCore({ now: () => 2000 })
  assert.ok(hub1.serverBootId && hub2.serverBootId)
  assert.notEqual(hub1.serverBootId, hub2.serverBootId)

  // Client holds seq=10 from hub1; hub2 restarts and emits delta seq=1->2 (diff 8 <= 16, previously misclassified as stale!)
  const st1 = { ...hub1.getFullState(), stateSeq: 10 }
  const d2 = buildStateDelta(captureStateDigest(hub2.getFullState()), { ...hub2.getFullState(), stateSeq: 2 })
  assert.equal(d2.delta.serverBootId, hub2.serverBootId)
  const resLowDiff = applyStateDelta(st1, d2.delta)
  assert.equal(resLowDiff.ok, false, 'different serverBootId must never be swallowed as stale')
  assert.equal(resLowDiff.reason, 'seq_reset')

  // Even exact stateSeq collision across Hub restarts MUST trigger seq_reset!
  const resSameSeq = applyStateDelta(st1, { prevSeq: 9, stateSeq: 10, serverBootId: hub2.serverBootId })
  assert.equal(resSameSeq.ok, false)
  assert.equal(resSameSeq.reason, 'seq_reset')

  // SSE ping with changed serverBootId immediately triggers full resync even when stateSeq matches
  let hubState = { ok: true, stateSeq: 10, serverBootId: hub1.serverBootId, hosts: [] }
  const fetchCalls = []
  const { FakeEventSource, instances } = createFakeEventSourceFactory()
  const engine = createSyncEngine({
    getToken: () => 'tok-boot',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async url => {
      fetchCalls.push(url)
      return {
        json: async () => ({ ok: true, stateSeq: 10, serverBootId: fetchCalls.length === 1 ? hub1.serverBootId : hub2.serverBootId, hosts: [] }),
      }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => 900_000,
  })
  await engine.fetchState({ silent: true })
  engine.connectSSE()
  assert.match(instances[0].url, new RegExp(`boot=${encodeURIComponent(hub1.serverBootId)}`))
  instances[0].emitOpen()
  const beforePingFetches = fetchCalls.length
  instances[0].emitEvent('ping', { ts: 900_000, stateSeq: 10, serverBootId: hub2.serverBootId })
  await new Promise(r => setTimeout(r, 15))
  assert.equal(fetchCalls.length, beforePingFetches + 1, 'ping with new serverBootId must force resync even if stateSeq matches')
  assert.equal(hubState.serverBootId, hub2.serverBootId)

  // Controller deduplicates duplicate push-tap calls for the same target within 1.2s
  const ctrlSrc = await readFile(join(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  assert.match(ctrlSrc, /lastPushTapDedupKey/)
  assert.match(ctrlSrc, /tapDedupKey === lastPushTapDedupKey/)
})

test('v1.2.30 push-tap wake aborts silent half-open blackhole socket fast via wakeTimeoutsMs ladder and cache-busts retry', async () => {
  let hubState = { ok: true, stateSeq: 208, hosts: [] }
  const calls = []
  let abortedFirst = false
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-blackhole',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    retryDelaysMs: [10, 15],
    wakeTimeoutsMs: [60, 120, 200],
    apiFetch: (url, init = {}) => {
      const idx = calls.length
      calls.push({ url, cache: init.cache })
      if (idx === 0) {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            abortedFirst = true
            reject(new Error('AbortError'))
          })
        })
      }
      return Promise.resolve({
        json: async () => ({ ok: true, stateSeq: 223, hosts: [] }),
      })
    },
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
  })

  const t0 = Date.now()
  let afterCalled = false
  engine.handlePushNotificationSync({
    forceReconnect: true,
    preferFull: true,
    onAfterFetch: () => { afterCalled = true },
  })
  await new Promise(r => setTimeout(r, 140))

  assert.equal(abortedFirst, true, 'Attempt 0 hanging on a half-open socket must abort quickly via wakeTimeoutsMs[0]')
  assert.equal(calls.length, 2, 'must retry after fast blackhole abort')
  assert.equal(calls[0].url, '/api/state')
  assert.equal(calls[0].cache, 'no-store')
  assert.match(calls[1].url, /^\/api\/state\?_w=\d+$/, 'retry after wake abort must append cache-bust _w param')
  assert.equal(hubState.stateSeq, 223)
  assert.equal(afterCalled, true)
  assert.equal(instances.length, 1, 'must reconnect SSE after recovery')
  assert.ok(Date.now() - t0 < 500, 'fast ladder must recover well below legacy 20s timeout')
})

test('v1.2.30 iOS push tap while visibilityState===hidden still retries Load failed, reconnects SSE, and respects explicit re-hide', async () => {
  let attempts = 0
  let hubState = { ok: true, stateSeq: 208, hosts: [] }
  const docTarget = createFakeEventTarget()
  const winTarget = createFakeEventTarget()
  const doc = {
    visibilityState: 'hidden', // NativePushBridge.handleNotificationTap fires before WKWebView flips visible
    addEventListener: docTarget.addEventListener.bind(docTarget),
    getElementById: () => null,
    querySelectorAll: () => [],
  }
  const win = {
    addEventListener: winTarget.addEventListener.bind(winTarget),
    dispatchEvent: () => {},
  }
  const { FakeEventSource, instances } = createFakeEventSourceFactory()

  const engine = createSyncEngine({
    getToken: () => 'tok-hidden-tap',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    retryDelaysMs: [15, 20],
    wakeTimeoutsMs: [100, 150, 200],
    apiFetch: async () => {
      attempts += 1
      if (attempts === 1) {
        await new Promise(r => setTimeout(r, 20))
        throw new TypeError('Load failed')
      }
      return { json: async () => ({ ok: true, stateSeq: 223, hosts: [] }) }
    },
    EventSourceImpl: FakeEventSource,
    documentRef: doc,
    windowRef: win,
    storage: null,
    sessionStoreRef: null,
  })
  engine.attachLifecycleListeners()

  let afterCalled = false
  engine.handlePushNotificationSync({
    forceReconnect: true,
    preferFull: true,
    onAfterFetch: () => { afterCalled = true },
  })
  // Simulate didBecomeActive arriving 10ms later while Attempt 0 is still in-flight (deduped)
  setTimeout(() => {
    engine.resumeForegroundSync({ fromBackground: true, force: true })
  }, 10)

  await new Promise(r => setTimeout(r, 90))
  assert.equal(attempts, 2, 'must NOT abort retry just because document.visibilityState has not flipped from hidden yet')
  assert.equal(hubState.stateSeq, 223)
  assert.equal(afterCalled, true)
  assert.equal(instances.length, 1, 'must still establish SSE during wake grace window')
})

test('v1.2.30 scheduleFallbackStateSync self-heals SSE when disconnected, and concluded sessions never leak stale runningSummary', async () => {
  // 1. scheduleFallbackStateSync SSE heal
  const { FakeEventSource, instances } = createFakeEventSourceFactory()
  let hubState = { ok: true, stateSeq: 208, hosts: [] }
  const engine = createSyncEngine({
    getToken: () => 'tok-fallback-sse',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    apiFetch: async () => ({ json: async () => ({ ok: true, stateSeq: 223, hosts: [] }) }),
    EventSourceImpl: FakeEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
  })
  engine.scheduleFallbackStateSync()
  await new Promise(r => setTimeout(r, 320))
  assert.equal(hubState.stateSeq, 223)
  assert.equal(instances.length, 1, 'scheduleFallbackStateSync must restore SSE when !sseConnected')
  engine.closeSSE()

  // 2. parseAntigravityTranscript clears runningSummary on conclusion & session-store ignores stale runningSummary on idle tasks
  const t0 = Date.now() - 60_000
  const jsonl = [
    JSON.stringify({ step_index: 1, type: 'USER_INPUT', status: 'DONE', created_at: new Date(t0).toISOString(), content: '<USER_REQUEST>\n整理文档\n</USER_REQUEST>' }),
    JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 1000).toISOString(), content: '', tool_calls: [{ name: 'write_file', arguments: { Path: '/tmp/report.md', Content: 'ok' } }] }),
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date(t0 + 5000).toISOString(), content: '已完成全部整理。' }),
  ].join('\n')
  const parsed = parseAntigravityTranscript(jsonl, {
    conversationId: 'conv-clean-summary',
    mtimeMs: t0 + 5000,
    now: t0 + 6000,
    liveStatus: 'CASCADE_RUN_STATUS_IDLE',
    hasLiveSummary: true,
  })
  assert.equal(parsed.status, 'idle')
  assert.equal(parsed.runningSummary, '', 'concluded idle session must clear previous tool runningSummary')

  // Even if an un-restarted daemon sends stale runningSummary on an idle task, optimistic send must NOT show it
  const store = createSessionStore({ isDemoMode: true, now: () => t0 + 20_000 })
  store.setHubState({
    ok: true,
    stateSeq: 10,
    hosts: [{
      hostId: 'air',
      hostName: 'Air',
      online: true,
      activelyConnected: true,
      lastSeen: t0 + 20_000,
      bridgeState: {
        tasks: [{ ...parsed, runningSummary: '🔧 正在执行: Created old_doc.md' }],
        approvals: [],
      },
    }],
  })
  const optMap = store.ensureOptimisticMsgsMap()
  optMap[parsed.id] = [{
    id: 'opt_clean',
    cmdId: 'cmd-1',
    text: '再改一版',
    rawText: '再改一版',
    time: t0 + 20_000,
    baselineSameUserCount: 0,
    baselineTotalCount: parsed.transcript.length,
  }]
  const norm = store.getNormalizedSessions()[0]
  assert.equal(norm.status, 'running')
  assert.doesNotMatch(norm.lastPreview, /Created old_doc\.md/, 'optimistic send on idle task must never reuse stale runningSummary')

  // 3. Completed push syncing indicator hooks wired in controller + chat-stage-renderer
  const [ctrlSrc, rendererSrc] = await Promise.all([
    readFile(join(process.cwd(), 'hub/web/src/controller.js'), 'utf8'),
    readFile(join(process.cwd(), 'hub/web/src/chat/chat-stage-renderer.js'), 'utf8'),
  ])
  assert.match(ctrlSrc, /isCompletedPushSyncingForSession/)
  assert.match(rendererSrc, /data-syncing-completed="1"/)
  assert.match(rendererSrc, /正在同步最新结论/)
})
