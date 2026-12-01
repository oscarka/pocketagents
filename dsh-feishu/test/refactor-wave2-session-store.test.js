import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuthClient } from '../../hub/web/src/state/auth-client.js'
import {
  createSessionStore,
  formatHostTelemetry,
  getHostProjects,
  hasOptimisticSyncedToWire,
  matchesOptimisticUserText,
} from '../../hub/web/src/state/session-store.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('Wave 2: auth-client injects auth headers, handles 401/403 DEVICE_APPROVAL_REQUIRED lock, and supersedes stale token calls', async () => {
  const storage = makeMemoryStorage({ dsh_hub_token: 'tok-1' })
  let sseClosed = 0
  let overlayShown = false
  const docStub = {
    getElementById: id => id === 'authOverlay'
      ? {
        classList: {
          add: cls => { if (cls === 'show') overlayShown = true },
          remove: cls => { if (cls === 'show') overlayShown = false },
        },
      }
      : null,
  }

  let nextStatus = 200
  let nextBody = { ok: true }
  const auth = createAuthClient({
    storage,
    documentRef: docStub,
    navigatorRef: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
    closeSSE: () => { sseClosed += 1 },
    fetchImpl: async (_url, opts) => {
      if (nextStatus === 401) {
        return { status: 401, ok: false, json: async () => ({ error: 'unauthorized' }), clone() { return this } }
      }
      if (nextStatus === 403) {
        return { status: 403, ok: false, json: async () => nextBody, clone() { return this } }
      }
      return { status: 200, ok: true, json: async () => ({ ...nextBody, seenHeaders: opts.headers }), clone() { return this } }
    },
  })

  assert.equal(auth.getToken(), 'tok-1')
  assert.equal(auth.detectClientDeviceName(), 'iPhone Safari')
  const devId1 = auth.getOrCreateClientDeviceId()
  assert.equal(auth.getOrCreateClientDeviceId(), devId1)

  const okRes = await auth.apiFetch('/api/state')
  const okJson = await okRes.json()
  assert.equal(okJson.seenHeaders.authorization, 'Bearer tok-1')
  assert.equal(auth.isAuthLockConfirmed(), false)

  // 401 locks browser & closes SSE
  nextStatus = 401
  await assert.rejects(() => auth.apiFetch('/api/state'), /Unauthorized/)
  assert.equal(auth.isAuthLockConfirmed(), true)
  assert.equal(overlayShown, true)
  assert.equal(sseClosed, 1)

  // 403 with DEVICE_APPROVAL_REQUIRED also locks
  nextStatus = 403
  nextBody = { code: 'DEVICE_APPROVAL_REQUIRED' }
  await assert.rejects(() => auth.apiFetch('/api/state'), /Unauthorized/)
  assert.equal(sseClosed, 2)

  // lockAndLogout wipes token
  auth.lockAndLogout()
  assert.equal(auth.getToken(), '')
  assert.equal(auth.isAuthLockConfirmed(), true)
})

test('Wave 2: session-store reconciles ghost pins, anchors running sort order, preserves 2400-char hydrated tail, and finds sessions globally without mutating filter host', () => {
  const nowMs = 1_796_300_000_000
  const storage = makeMemoryStorage({
    dsh_pinned_v4: JSON.stringify({ 'sess-ghost': true, 'sess-pin-1': true }),
    dsh_pinned_migrated_v1: '1',
  })
  const apiCalls = []
  let activeHostFilter = 'host-b'

  const store = createSessionStore({
    storage,
    getCurrentHostId: () => activeHostFilter,
    getActiveSessionId: () => '',
    isChatOpenNow: () => false,
    apiFetch: async (url, opts) => {
      apiCalls.push({ url, body: JSON.parse(opts.body) })
      return { ok: true }
    },
    now: () => nowMs,
  })

  const subscribedStates = []
  const unsub = store.subscribe(st => subscribedStates.push(st))

  const fullText = 'A'.repeat(5000)
  store.hydratedWireTranscriptBySession.set('sess-pin-1', {
    transcript: [
      { role: 'user', text: '排查' },
      { role: 'assistant', text: fullText },
    ],
    sessionRev: 'rev-1',
    complete: true,
  })

  store.setHubState({
    stateSeq: 10,
    sessionPinState: {
      'sess-pin-1': { pinned: true, updatedAt: nowMs },
      'sess-pin-2': { pinned: true, updatedAt: nowMs },
      'sess-ghost': { pinned: false, updatedAt: nowMs },
    },
    sessionReadState: {
      'sess-ghost': { unread: true, sig: 'conclusion:2:done', at: nowMs - 1000 },
    },
    hosts: [
      {
        hostId: 'host-a',
        hostName: 'MacBook Air',
        online: true,
        activelyConnected: true,
        bridgeState: {
          workspaces: [{ name: 'pocketagents', cwd: '/Users/cc/pocketagents' }],
          tasks: [
            {
              id: 'sess-pin-1',
              title: 'Pinned 1',
              status: 'running',
              pinned: true,
              sessionRev: 'rev-1',
              lastUserInputAt: nowMs - 10_000, // Newer prompt -> must stay ABOVE sess-pin-2
              updatedAt: nowMs - 5_000,
              transcript: [
                { role: 'user', text: '排查' },
                { role: 'assistant', text: fullText.slice(0, 2400) },
              ],
            },
            {
              id: 'sess-pin-2',
              title: 'Pinned 2',
              status: 'running',
              pinned: true,
              lastUserInputAt: nowMs - 60_000, // Older prompt
              updatedAt: nowMs - 1_000, // Newer updatedAt tick!
              transcript: [{ role: 'user', text: '跑测' }],
            },
            {
              id: 'sess-ghost',
              title: 'Unpinned Ghost',
              status: 'idle',
              pinned: false,
              turnState: 'conclusion',
              lastConclusionAt: nowMs - 2_000,
              updatedAt: nowMs - 2_000,
              transcript: [
                { role: 'user', text: 'hi' },
                { role: 'assistant', text: 'done' },
              ],
            },
          ],
          approvals: [],
        },
      },
      {
        hostId: 'host-b',
        hostName: 'Mac Mini',
        online: true,
        activelyConnected: true,
        bridgeState: { tasks: [], approvals: [] },
      },
    ],
  })

  // Subscriber fired & ghost pin purged immediately from pinnedMap and localStorage
  assert.equal(subscribedStates.length, 1)
  assert.equal(Boolean(store.pinnedMap['sess-ghost']), false)
  assert.equal(JSON.parse(storage.getItem('dsh_pinned_v4'))['sess-ghost'], undefined)

  // Filtered view for host-b is empty, YET findSessionGlobal locates host-a session cleanly without mutating activeHostFilter
  assert.equal(store.getNormalizedSessions().length, 0)
  const foundPin1 = store.findSessionGlobal('sess-pin-1')
  assert.ok(foundPin1 && foundPin1.session.id === 'sess-pin-1')
  assert.equal(activeHostFilter, 'host-b', 'findSessionGlobal must never mutate currentHostId')
  assert.equal(foundPin1.session.transcript.at(-1).text.length, 5000, 'hydrated 5000-char reply preserved over 2400-char wire')
  assert.equal(foundPin1.session._wireTruncated, false)

  // All-hosts sort order keeps sess-pin-1 ABOVE sess-pin-2 despite sess-pin-2 having newer updatedAt
  activeHostFilter = 'ALL_HOSTS'
  const all = store.getNormalizedSessions()
  assert.deepEqual(all.map(s => s.id), ['sess-pin-1', 'sess-pin-2', 'sess-ghost'])
  assert.equal(all[2].pinned, false)
  assert.equal(all[2].hasUnreadConclusion, true)

  // Pin & read sync helpers write authoritative store state & invoke API
  store.syncSessionPinToServer('sess-ghost', 'host-a', true)
  assert.equal(store.pinnedMap['sess-ghost'], true)
  assert.equal(store.getHubState().sessionPinState['sess-ghost'].pinned, true)
  assert.equal(apiCalls.at(-1).url, '/api/sessions/pin')

  // Pure helper exports work standalone
  assert.equal(matchesOptimisticUserText('hello\n[img]', { rawText: 'hello', text: 'hello\n[img]' }), true)
  assert.equal(hasOptimisticSyncedToWire([{ role: 'user', text: 'hello' }], 1, { text: 'hello', baselineSameUserCount: 0 }), true)
  assert.equal(formatHostTelemetry({ online: true, activelyConnected: true }).isOnline, true)
  assert.deepEqual(getHostProjects(store.getHubState().hosts[0]), [{ name: 'pocketagents', cwd: '/Users/cc/pocketagents' }])

  unsub()
})

test('Wave 2: sync-engine upgrades lite->full, applies SSE deltas, triggers resync on seq gap, and defers OTA reload while user is typing', async () => {
  let fakeNow = 1_796_400_000_000
  const storage = makeMemoryStorage()
  const sessionStoreRef = makeMemoryStorage()
  let currentHubState = { hosts: [], stateSeq: 0 }
  let renderCalls = 0
  let outboxRecoverCalls = 0
  let typingBusy = true
  let replacedUrl = ''
  const fetchedUrls = []

  const esInstances = []
  class FakeEventSource {
    constructor(url) {
      this.url = url
      this.readyState = 1
      this.listeners = new Map()
      this.closed = false
      esInstances.push(this)
    }
    addEventListener(evt, fn) {
      this.listeners.set(evt, fn)
    }
    emit(evt, data) {
      const fn = this.listeners.get(evt)
      if (fn) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) })
    }
    close() {
      this.closed = true
      this.readyState = 2
    }
  }

  const sync = createSyncEngine({
    getToken: () => 'tok-sync',
    getHubState: () => currentHubState,
    setHubState: next => { currentHubState = next },
    renderAll: () => { renderCalls += 1 },
    recoverInterruptedOutboxEntries: () => { outboxRecoverCalls += 1 },
    hasActiveUserInputInProgress: () => typingBusy,
    EventSourceImpl: FakeEventSource,
    storage,
    sessionStoreRef,
    documentRef: {
      visibilityState: 'visible',
      querySelectorAll: () => [{ getAttribute: () => '/assets/index-OLDHASH1.js' }],
      getElementById: () => null,
      addEventListener: () => {},
    },
    windowRef: {
      location: {
        href: 'https://harness.agentrun.vip/',
        replace: url => { replacedUrl = url },
      },
      addEventListener: () => {},
      dispatchEvent: () => {},
    },
    apiFetch: async url => {
      fetchedUrls.push(url)
      const isFull = url === '/api/state'
      return {
        ok: true,
        json: async () => ({
          ok: true,
          stateSeq: isFull ? 2 : 1,
          build: { uiBuild: 'OLDHASH1' },
          hosts: [{ hostId: 'mac-air', hostName: 'MacBook Air', online: true, bridgeState: { tasks: [] } }],
        }),
      }
    },
    now: () => fakeNow,
  })

  // 1. Initial fetch uses /api/state?lite=1
  const res1 = await sync.fetchState()
  assert.equal(res1.ok, true)
  assert.equal(fetchedUrls[0], '/api/state?lite=1')
  assert.equal(sync.hasLoadedInitialState(), true)
  assert.equal(sync.hasLoadedFullState(), false)

  // 2. Subsequent fetch uses full /api/state and runs outbox recovery
  const res2 = await sync.fetchState({ forceFresh: true })
  assert.equal(res2.ok, true)
  assert.equal(fetchedUrls[1], '/api/state')
  assert.equal(sync.hasLoadedFullState(), true)
  assert.equal(outboxRecoverCalls, 1)
  assert.ok(renderCalls >= 2)

  // 3. Connect SSE -> verifies full granular delta URL, and seq gap schedules resync
  sync.connectSSE()
  assert.equal(esInstances.length, 1)
  assert.match(esInstances[0].url, /\/api\/events\?initial=0&delta=1&tp=1&resync=1&seq=2/)
  esInstances[0].onopen()
  assert.equal(sync.isSseConnected(), true)

  // Simulate sequence gap (prevSeq=99 !== local 2) -> triggers resync fetch
  fakeNow += 5000
  const fetchCountBeforeGap = fetchedUrls.length
  esInstances[0].emit('state_delta', { prevSeq: 99, stateSeq: 100, changedHosts: [] })
  await new Promise(r => setTimeout(r, 20))
  assert.ok(fetchedUrls.length > fetchCountBeforeGap, 'sequence gap must trigger /api/state resync')

  // 4. OTA build mismatch while user is typing must DEFER reload instead of interrupting input
  sync.applyHubState({
    ok: true,
    stateSeq: 101,
    build: { uiBuild: 'NEWHASH2' },
    hosts: currentHubState.hosts,
  })
  assert.equal(replacedUrl, '', 'OTA reload must be deferred while user is actively typing')
  assert.equal(sync.isPendingBackgroundUiReload(), true)

  // 5. Once idle, triggerAppShellUpgradeReload executes clean reload with cache-buster
  typingBusy = false
  sync.triggerAppShellUpgradeReload('NEWHASH2')
  assert.match(replacedUrl, /\?_r=/, 'idle OTA reload must replace URL with fresh cache-buster')
  assert.equal(esInstances[0].closed, true)

  sync.closeSSE()
})
