import test from 'node:test'
import assert from 'node:assert/strict'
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
  assert.match(ctrlSrc, /syncEngine\.handlePushNotificationSync\(\{\s*forceReconnect:\s*true,/)
  assert.match(rendererSrc, /isApprovalPushSyncingForSession/)
  assert.match(rendererSrc, /data-syncing-approval="1"/)
})
