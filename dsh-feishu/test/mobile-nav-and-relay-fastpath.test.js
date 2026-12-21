import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { createSessionListRenderer } from '../../hub/web/src/features/session-list-renderer.js'
import { createOverlayRouter } from '../../hub/web/src/ui/overlay-router.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import { createAuthClient } from '../../hub/web/src/state/auth-client.js'
import { createPerfDiagReporter } from '../../hub/web/src/ui/perf-diag.js'
import { buildSandboxedHtmlSrcdoc } from '../../hub/web/src/utils/html-sandbox.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'

test('Relay progress ticks update ONLY .list-relay-top-slot via Fast Path 1 without touching banners or session rows', () => {
  let clock = 1_775_000_000_000
  const hostObj = { hostId: 'mac-air', hostName: 'MacAir', online: true, lastSeen: clock }
  const sessions = [
    {
      id: 'agy-ide:builder-1',
      hostId: 'mac-air',
      hostName: 'MacAir',
      hostOnline: true,
      harness: 'antigravity-ide',
      harnessLabel: 'IDE',
      title: 'pet-med 开发机',
      project: 'pet-med',
      status: 'running',
      lastRole: 'assistant',
      lastPreview: '第1步构建中',
      timeLabel: '刚刚',
      updatedAt: clock,
      pinned: false,
    },
    {
      id: 'agy-ide:other-2',
      hostId: 'mac-air',
      hostName: 'MacAir',
      hostOnline: true,
      harness: 'antigravity-ide',
      harnessLabel: 'IDE',
      title: '其他对话',
      project: 'demo',
      status: 'idle',
      lastRole: 'assistant',
      lastPreview: '已完成',
      timeLabel: '5分钟前',
      updatedAt: clock - 300_000,
      pinned: false,
    },
  ]

  let relayState = {
    id: 'rly-1',
    status: 'ACTIVE',
    isTopPinned: true,
    currentRound: 1,
    maxRounds: 10,
    nextTurnRole: 'verifier',
    pendingApprovalCount: 0,
    builder: { sessionId: 'agy-ide:builder-1' },
    verifier: { sessionId: '' },
    updatedAt: clock,
  }

  let viewportRebuilds = 0
  let bannerWrites = 0
  let relayTopWrites = 0
  let relaySettledWrites = 0
  let rowQueryCalls = 0
  let rowReplaces = 0

  const makeSlot = onWrite => {
    let val = ''
    return {
      get innerHTML() { return val },
      set innerHTML(v) { val = String(v); onWrite(val) },
    }
  }
  const bannersSlot = makeSlot(() => { bannerWrites += 1 })
  const relayTopSlot = makeSlot(() => { relayTopWrites += 1 })
  const relaySettledSlot = makeSlot(() => { relaySettledWrites += 1 })

  let listEl = null
  const makeRowNode = sid => ({
    dataset: { sessionId: sid },
    getAttribute: k => (k === 'data-session-id' ? sid : ''),
    replaceWith() { rowReplaces += 1 },
  })
  const vp = {
    scrollTop: 0,
    set innerHTML(v) {
      viewportRebuilds += 1
      const rows = [...String(v).matchAll(/<div class="session-row[\s\S]*?data-session-id="([^"]+)"/g)].map(m => makeRowNode(m[1]))
      listEl = {
        children: rows,
        querySelectorAll(sel) {
          if (sel === '.session-row') {
            rowQueryCalls += 1
            return this.children
          }
          return []
        },
        querySelector() { return null },
        insertBefore() {},
        removeChild() {},
      }
    },
    get innerHTML() { return '' },
    addEventListener() {},
    querySelector(sel) {
      if (sel === '.session-list') return listEl
      if (sel === '.list-banners-slot') return bannersSlot
      if (sel === '.list-relay-top-slot') return relayTopSlot
      if (sel === '.list-settled-relays-slot') return relaySettledSlot
      return null
    },
  }

  const doc = {
    body: { classList: { contains: () => false } },
    getElementById: id => (id === 'mainViewport' ? vp : null),
    createElement: () => ({
      set innerHTML(v) { this.content = { firstElementChild: makeRowNode('patched') } },
    }),
  }

  const renderer = createSessionListRenderer({
    getHubState: () => ({ hosts: [hostObj], relays: [relayState], sessionReadState: {} }),
    getNormalizedSessions: () => sessions,
    renderHomeTopRelaysHtml: () => (relayState.isTopPinned ? `<div class="nr-home-section">R${relayState.currentRound}@${relayState.updatedAt}</div>` : ''),
    renderHomeSettledRelaysHtml: () => (!relayState.isTopPinned ? `<div class="nr-home-section">DONE@${relayState.updatedAt}</div>` : ''),
    documentRef: doc,
    windowRef: { setTimeout: fn => { fn(); return 1 } },
    now: () => clock,
  })

  // Initial full render
  renderer.renderSessionList(sessions)
  assert.equal(viewportRebuilds, 1)
  assert.equal(bannerWrites, 0)
  assert.equal(relayTopWrites, 0)
  assert.equal(relaySettledWrites, 0)
  assert.equal(rowQueryCalls, 0)

  // Tick 1: Active Relay updates timestamp & round without changing session rows
  clock += 2000
  relayState = { ...relayState, currentRound: 2, updatedAt: clock }
  renderer.renderSessionList(sessions)
  assert.equal(viewportRebuilds, 1, 'Relay tick must NEVER rebuild viewport.innerHTML')
  assert.equal(bannerWrites, 0, 'Relay tick must NEVER rewrite .list-banners-slot')
  assert.equal(relaySettledWrites, 0, 'Active relay tick must NEVER rewrite .list-settled-relays-slot')
  assert.equal(rowQueryCalls, 0, 'When no session row changed, Relay tick must skip querySelectorAll(.session-row)')
  assert.equal(relayTopWrites, 1, 'ONLY .list-relay-top-slot should patch')
  assert.match(relayTopSlot.innerHTML, /R2@/)

  // Tick 2: Hidden relay builder preview updates -> ONLY .list-relay-top-slot patches, 0 row queries!
  clock += 2000
  sessions[0] = { ...sessions[0], lastPreview: '第2步验收中' }
  renderer.renderSessionList(sessions)
  assert.equal(viewportRebuilds, 1)
  assert.equal(bannerWrites, 0)
  assert.equal(relayTopWrites, 2)
  assert.equal(rowQueryCalls, 0, 'Hidden relay sub-session preview update must not query .session-row')

  // Tick 3: Relay ticks AND 1 visible session row preview changes -> patches ONLY that 1 row + relay top slot
  clock += 2000
  relayState = { ...relayState, updatedAt: clock }
  sessions[1] = { ...sessions[1], lastPreview: '新的普通对话回复' }
  renderer.renderSessionList(sessions)
  assert.equal(viewportRebuilds, 1)
  assert.equal(bannerWrites, 0)
  assert.equal(relayTopWrites, 3)
  assert.equal(rowReplaces, 1, 'Only the single mutated visible session row should be replaced')

  // Tick 4: Relay transitions from active top-pinned -> settled bottom archive
  clock += 2000
  relayState = { ...relayState, status: 'SETTLED', isTopPinned: false, updatedAt: clock }
  renderer.renderSessionList(sessions)
  assert.equal(viewportRebuilds, 1)
  assert.equal(bannerWrites, 0)
  assert.equal(relayTopWrites, 4)
  assert.equal(relayTopSlot.innerHTML, '')
  assert.equal(relaySettledWrites, 1)
  assert.match(relaySettledSlot.innerHTML, /DONE@/)
})

test('overlay-router handles fast close -> immediate reopen before async history.back() popstate lands without history desync', () => {
  const listeners = new Map()
  const historyStack = [{ __base: true }]
  let histIdx = 0
  const pendingPopTasks = []
  let pushCalls = 0
  let backCalls = 0

  const mockWin = {
    addEventListener: (evt, fn) => {
      if (!listeners.has(evt)) listeners.set(evt, [])
      listeners.get(evt).push(fn)
    },
  }
  const mockHistory = {
    get state() { return historyStack[histIdx] },
    pushState: state => {
      pushCalls += 1
      historyStack.splice(histIdx + 1)
      historyStack.push(state)
      histIdx = historyStack.length - 1
    },
    go: delta => {
      backCalls += 1
      // Queue popstate ASYNCHRONOUSLY like real Safari / WKWebView / Chrome!
      pendingPopTasks.push(() => {
        histIdx = Math.max(0, Math.min(historyStack.length - 1, histIdx + delta))
        for (const fn of listeners.get('popstate') || []) fn()
      })
    },
    back() { this.go(-1) },
  }
  const flushPopstate = () => {
    while (pendingPopTasks.length > 0) {
      const task = pendingPopTasks.shift()
      task()
    }
  }

  const router = createOverlayRouter({ windowRef: mockWin, historyRef: mockHistory, documentRef: null })
  router.attachHistoryListeners()

  const events = []
  // 1. Open Chat A
  router.trackOverlay('chat', () => events.push('close:A'))
  assert.equal(histIdx, 1)
  assert.equal(pushCalls, 1)

  // 2. User exits Chat A (async history.back() is now in flight!)
  router.dismissOverlay('chat')
  assert.deepEqual(events, ['close:A'])
  assert.equal(backCalls, 1)
  assert.equal(pendingPopTasks.length, 1)

  // 3. BEFORE popstate fires, user immediately taps Chat B
  router.trackOverlay('chat', () => events.push('close:B'))
  assert.equal(pushCalls, 1, 'must NOT call pushState while prior history.back() is still in flight')
  assert.equal(router.overlayStack.length, 1)

  // 4. Async popstate from Chat A's back() finally arrives -> replays Chat B pushState cleanly!
  flushPopstate()
  assert.equal(pushCalls, 2)
  assert.equal(histIdx, 1)
  assert.equal(historyStack.length, 2, 'must leave ZERO stale forward entries in browser history')
  assert.equal(mockHistory.state.__dshOverlay, 'chat')
  assert.equal(mockHistory.state.__dshDepth, 1)
  assert.deepEqual(events, ['close:A'], 'popstate from Chat A must NEVER prematurely close Chat B')

  // 5. Fast close B -> open C -> immediately close C all BEFORE popstate lands -> zero extra back()
  router.dismissOverlay('chat')
  assert.deepEqual(events, ['close:A', 'close:B'])
  assert.equal(backCalls, 2)
  router.trackOverlay('chat', () => events.push('close:C'))
  router.dismissOverlay('chat')
  assert.deepEqual(events, ['close:A', 'close:B', 'close:C'])
  assert.equal(backCalls, 2, 'dismissing an unpushed queued overlay must NOT trigger an extra history.back()')
  flushPopstate()
  assert.equal(histIdx, 0)
  assert.equal(router.overlayStack.length, 0)
})

test('rawCloseChat reconciles session list immediately BEFORE removing .open (eliminates 300ms post-exit row jump) and signals onUserNavigate', () => {
  const order = []
  let activeSid = ''
  const bodyClasses = new Set()
  const chatClasses = new Set()
  const navEvents = []
  let freezeMs = 0

  const sessionA = {
    id: 'agy-ide:chat-a',
    hostId: 'h1',
    title: 'Chat A',
    project: 'demo',
    status: 'idle',
    updatedAt: 1000,
    transcript: [],
  }

  const doc = {
    body: {
      classList: {
        add: c => bodyClasses.add(c),
        remove: c => { bodyClasses.delete(c); if (c === 'mobile-chat-open') order.push('remove:mobile-chat-open') },
        contains: c => bodyClasses.has(c),
      },
    },
    getElementById: id => {
      if (id === 'chatFullscreen') {
        return {
          style: {},
          offsetWidth: 390,
          classList: {
            add: c => chatClasses.add(c),
            remove: c => { chatClasses.delete(c); if (c === 'open') order.push('remove:chat.open') },
            contains: c => chatClasses.has(c),
          },
        }
      }
      if (id === 'mainViewport') {
        return { querySelector: sel => (sel === '.session-list' ? {} : null) }
      }
      return null
    },
  }

  const nav = createChatReadingAndNavController({
    isDemoMode: true,
    getActiveSessionId: () => activeSid,
    setActiveSession: sid => { activeSid = sid },
    findSessionGlobal: id => (id === sessionA.id ? { session: sessionA, host: { hostId: 'h1' } } : null),
    getNormalizedSessions: () => [sessionA],
    renderSessionList: () => order.push('renderSessionList'),
    renderProjectStrip: () => order.push('renderProjectStrip'),
    freezeListForExitTransition: ms => { freezeMs = ms; order.push(`freeze:${ms}`) },
    onUserNavigate: () => navEvents.push('nav'),
    documentRef: doc,
    windowRef: { innerWidth: 390, requestAnimationFrame: () => {}, setTimeout: () => 1 },
    storage: null,
  })

  // Push-triggered open does NOT count as manual user navigation
  nav.openChat(sessionA.id, { fromPushSync: true })
  assert.equal(navEvents.length, 0, 'fromPushSync open must not invalidate its own push sync epoch')

  // Manual open DOES count as user navigation
  nav.openChat(sessionA.id)
  assert.equal(navEvents.length, 1)

  order.length = 0
  nav.rawCloseChat()
  assert.equal(navEvents.length, 2, 'rawCloseChat must signal onUserNavigate to cancel stale push callbacks')
  assert.equal(freezeMs, 290, 'exit animation freeze must still protect 240ms slide-out from SSE')
  const listIdx = order.indexOf('renderSessionList')
  const closeOpenIdx = order.indexOf('remove:chat.open')
  assert.ok(listIdx >= 0 && closeOpenIdx > listIdx, `list must reconcile BEFORE chatFullscreen.open is removed, got: ${order.join(' -> ')}`)
})

test('controller push sync epoch guards against stale onAfterFetch hijack and iOS shell disables conflicting native back/forward swipe', () => {
  const ctrlSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  assert.match(ctrlSrc, /let userNavigationEpoch = 0;/)
  assert.match(ctrlSrc, /let latestPushSyncSeq = 0;/)
  assert.match(ctrlSrc, /onUserNavigate:\s*\(\)\s*=>\s*markUserNavigated\(\)/)
  assert.match(ctrlSrc, /if \(pushSyncSeq !== latestPushSyncSeq \|\| userNavigationEpoch !== pushNavEpoch\) \{\s*return;\s*\}/)

  const swiftPath = resolve(process.cwd(), 'ios-local-shell/PocketAgentsShell/WebShellView.swift')
  if (existsSync(swiftPath)) {
    const swiftSrc = readFileSync(swiftPath, 'utf8')
    assert.match(swiftSrc, /webView\.allowsBackForwardNavigationGestures = false/)
  }
})

test('SMART_RELAYS top filter pill surfaces both active and settled relays right at the top with zero empty-state noise', () => {
  const clock = 1_775_000_000_000
  const hostObj = { hostId: 'mac-air', hostName: 'MacAir', online: true, lastSeen: clock }
  const sessions = [{
    id: 'agy-ide:normal-1',
    hostId: 'mac-air',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    harnessLabel: 'IDE',
    title: '普通对话',
    project: 'demo',
    status: 'idle',
    lastRole: 'assistant',
    lastPreview: 'hello',
    timeLabel: '刚刚',
    updatedAt: clock,
    pinned: false,
  }]
  const relays = [
    { id: 'rly-active', status: 'ACTIVE', isTopPinned: true, currentRound: 2, maxRounds: 10, nextTurnRole: 'builder', updatedAt: clock },
    { id: 'rly-merged', status: 'SETTLED', isTopPinned: false, currentRound: 4, maxRounds: 10, cleanupStatus: { mergedToMain: true, mergedCommitSha: 'ac56c18' }, updatedAt: clock - 1000 },
  ]
  let currentProject = 'ALL'
  const stripEl = { innerHTML: '', scrollLeft: 0, children: [] }
  let vpHtml = ''
  const vpEl = {
    scrollTop: 0,
    get innerHTML() { return vpHtml },
    set innerHTML(v) { vpHtml = String(v) },
    addEventListener() {},
    querySelector() { return null },
  }
  const doc = {
    body: { classList: { contains: () => false } },
    getElementById: id => (id === 'projectStrip' ? stripEl : id === 'mainViewport' ? vpEl : null),
  }
  let settledLimitSeen = 0
  const renderer = createSessionListRenderer({
    getHubState: () => ({ hosts: [hostObj], relays, sessionReadState: {} }),
    getCurrentProject: () => currentProject,
    getNormalizedSessions: () => sessions,
    renderHomeTopRelaysHtml: () => '<div class="nr-home-section">ACTIVE_CARD</div>',
    renderHomeSettledRelaysHtml: opts => {
      settledLimitSeen = opts?.limit || 6
      return '<div class="nr-home-section">SETTLED_MERGED_AC56C18</div>'
    },
    documentRef: doc,
    windowRef: { setTimeout: fn => { fn(); return 1 } },
    now: () => clock,
  })

  renderer.renderProjectStrip(sessions)
  assert.match(stripEl.innerHTML, /SMART_RELAYS/, 'projectStrip must show 🔁 闭环 filter pill when relays exist')
  assert.match(stripEl.innerHTML, /🔁 闭环 <span class="count">2<\/span>/)

  currentProject = 'SMART_RELAYS'
  renderer.renderSessionList(sessions)
  assert.equal(settledLimitSeen, 30, 'SMART_RELAYS tab must show up to 30 settled relays instead of truncating at 6')
  assert.match(vpHtml, /ACTIVE_CARD/)
  assert.match(vpHtml, /SETTLED_MERGED_AC56C18/)
  assert.doesNotMatch(vpHtml, /普通对话/, 'SMART_RELAYS view must not bury settled relays underneath ordinary chats')
  assert.doesNotMatch(vpHtml, /暂无匹配的对话记录/, 'SMART_RELAYS view must not show empty-state noise when relays exist')
})

test('iOS overlay router skips history.pushState/back to prevent Safari/PWA swipe-back double-pop reload while keeping LIFO overlay stack', () => {
  let pushCalls = 0
  let backCalls = 0
  let goCalls = 0
  const historyRef = {
    state: null,
    pushState() { pushCalls += 1 },
    back() { backCalls += 1 },
    go() { goCalls += 1 },
  }
  const windowRef = {
    location: { href: 'https://harness.agentrun.vip/' },
    addEventListener() {},
    removeEventListener() {},
  }
  const iosRouter = createOverlayRouter({
    windowRef,
    historyRef,
    documentRef: null,
    navigatorRef: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 },
  })
  assert.equal(iosRouter.usesBrowserHistoryForOverlays(), false)
  const closed = []
  iosRouter.trackOverlay('chat', () => closed.push('chat'))
  iosRouter.trackOverlay('file', () => closed.push('file'))
  assert.equal(iosRouter.overlayStack.length, 2)
  assert.equal(pushCalls, 0, 'iOS must never pushState on overlay open')

  iosRouter.dismissOverlay('file')
  assert.deepEqual(closed, ['file'])
  assert.equal(iosRouter.overlayStack.length, 1)
  assert.equal(backCalls, 0, 'iOS must never call history.back() on overlay dismiss')

  iosRouter.clearOverlaysForNavigation()
  assert.deepEqual(closed, ['file', 'chat'])
  assert.equal(iosRouter.overlayStack.length, 0)
  assert.equal(goCalls, 0, 'iOS must never call history.go() on clearOverlaysForNavigation')

  const androidRouter = createOverlayRouter({
    windowRef,
    historyRef,
    documentRef: null,
    navigatorRef: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/135.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5 },
  })
  assert.equal(androidRouter.usesBrowserHistoryForOverlays(), true)
  androidRouter.trackOverlay('chat', () => {})
  assert.equal(pushCalls, 1, 'Android keeps full browser history pushState for hardware back button')
})

test('rawCloseChat applies chat-dormant at 260ms even during active list scrolling while deferring innerHTML teardown until idle', () => {
  let activeSid = ''
  let scrolling = true
  const chatClasses = new Set()
  const bodyClasses = new Set()
  const timers = new Map()
  let nextTimerId = 1
  const chatBox = { innerHTML: '<div>heavy-chat-with-13-pngs</div>', scrollTop: 500, scrollHeight: 500, clientHeight: 500 }
  const afterCloseCalls = []
  const sessionA = { id: 'agy-ide:heavy-1', hostId: 'h1', title: 'Heavy', project: 'demo', status: 'idle', updatedAt: 1000, transcript: [] }
  const doc = {
    body: {
      classList: {
        add: c => bodyClasses.add(c),
        remove: c => bodyClasses.delete(c),
        contains: c => bodyClasses.has(c),
      },
    },
    getElementById: id => {
      if (id === 'chatFullscreen') {
        return {
          style: {},
          offsetWidth: 390,
          classList: {
            add: c => chatClasses.add(c),
            remove: c => chatClasses.delete(c),
            contains: c => chatClasses.has(c),
          },
        }
      }
      if (id === 'chatMessages') return chatBox
      if (id === 'mainViewport') return { querySelector: sel => (sel === '.session-list' ? {} : null) }
      return null
    },
  }
  const win = {
    innerWidth: 390,
    requestAnimationFrame: () => {},
    setTimeout: (fn, delay) => {
      const id = nextTimerId++
      timers.set(id, { fn, delay })
      return id
    },
    clearTimeout: id => { timers.delete(id) },
  }
  const nav = createChatReadingAndNavController({
    isDemoMode: true,
    getActiveSessionId: () => activeSid,
    setActiveSession: sid => { activeSid = sid },
    findSessionGlobal: id => (id === sessionA.id ? { session: sessionA, host: { hostId: 'h1' } } : null),
    getNormalizedSessions: () => [sessionA],
    renderSessionList: () => {},
    renderProjectStrip: () => {},
    isListUserScrolling: () => scrolling,
    onAfterCloseChat: info => afterCloseCalls.push(info),
    documentRef: doc,
    windowRef: win,
    storage: null,
  })

  nav.openChat(sessionA.id)
  nav.rawCloseChat()
  assert.equal(afterCloseCalls.length, 1)
  assert.equal(afterCloseCalls[0].sessionId, sessionA.id)

  // Fire 260ms dormant timer WHILE user is actively scrolling
  const dormantEntry = [...timers.entries()].find(([, t]) => t.delay === 260)
  assert.ok(dormantEntry, 'must schedule 260ms chatDormantTimer')
  timers.delete(dormantEntry[0])
  dormantEntry[1].fn()
  assert.equal(chatClasses.has('chat-dormant'), true, 'chat-dormant (display:none) must apply immediately at 260ms even while scrolling')
  assert.notEqual(chatBox.innerHTML, '', 'heavy innerHTML teardown must still wait for scroll settle')

  // Fire 420ms DOM release timer while STILL scrolling -> reschedules at 950ms instead of janking mid-scroll
  const releaseEntry = [...timers.entries()].find(([, t]) => t.delay === 420)
  assert.ok(releaseEntry, 'must schedule 420ms chatDomReleaseTimer')
  timers.delete(releaseEntry[0])
  releaseEntry[1].fn()
  assert.notEqual(chatBox.innerHTML, '', 'must not clear innerHTML while scrolling')
  const retryEntry = [...timers.entries()].find(([, t]) => t.delay === 950)
  assert.ok(retryEntry, 'must reschedule innerHTML release at 950ms stagger')

  // Once scrolling stops, retry clears innerHTML cleanly
  scrolling = false
  timers.delete(retryEntry[0])
  retryEntry[1].fn()
  assert.equal(chatBox.innerHTML, '', 'innerHTML must be released once scroll settles')
})

test('authClient toggleAuthOverlay avoids no-op classList.remove mutations on repeated 200 OK polls', async () => {
  let removeCalls = 0
  let addCalls = 0
  const classes = new Set()
  const overlayEl = {
    classList: {
      contains: c => classes.has(c),
      add: c => { addCalls += 1; classes.add(c) },
      remove: c => { removeCalls += 1; classes.delete(c) },
    },
  }
  const storageMap = new Map([['dsh_hub_token', 'tok-test']])
  const client = createAuthClient({
    documentRef: { getElementById: id => (id === 'authOverlay' ? overlayEl : null) },
    storage: {
      getItem: k => storageMap.get(k) || null,
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: k => storageMap.delete(k),
    },
    fetchImpl: async () => ({ status: 200, ok: true, json: async () => ({ ok: true }) }),
  })
  await client.apiFetch('/api/commands/cmd1')
  await client.apiFetch('/api/commands/cmd1')
  await client.apiFetch('/api/commands/cmd1')
  assert.equal(removeCalls, 0, '200 OK API responses must not mutate #authOverlay when .show is already absent')
  assert.equal(addCalls, 0)
})

test('createPerfDiagReporter stays silent when smooth and reports only real reload/jank anomalies; /api/perf/diag logs & guards access', async () => {
  const sent = []
  const store = new Map()
  const storageRef = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  }
  let clock = 1_700_000_000_000
  let pNow = 0
  const rafQueue = []
  const winRef = {
    requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length },
    cancelAnimationFrame: () => {},
  }
  const docRef = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    getElementById: id => {
      if (id === 'mainViewport') return { scrollTop: pNow }
      if (id === 'chatFullscreen') return { classList: { contains: c => c === 'chat-dormant' && pNow >= 260 } }
      if (id === 'chatMessages') return { childElementCount: pNow >= 500 ? 0 : 120 }
      return null
    },
  }

  // 1. Normal cold boot + smooth 60fps post-exit scroll -> ZERO network calls
  const reporter = createPerfDiagReporter({
    windowRef: winRef,
    documentRef: docRef,
    navigatorRef: { userAgent: 'iPhone', maxTouchPoints: 5, standalone: true },
    historyRef: { length: 1 },
    performanceRef: { getEntriesByType: () => [{ type: 'navigate' }], now: () => pNow },
    sessionStorageRef: storageRef,
    apiFetch: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }) },
    usesBrowserHistoryForOverlays: () => false,
    getUiBuild: () => 'v1.2.14',
    now: () => clock,
    perfNow: () => pNow,
  })
  assert.equal(reporter.checkBootReload({ hadRecoveryParam: false }), false)
  reporter.onChatExited({ sessionId: 'chat-smooth' })
  while (rafQueue.length && pNow <= 4100) {
    const fn = rafQueue.shift()
    pNow += 16.6
    fn()
  }
  assert.equal(sent.length, 0, 'smooth boot & scroll must send ZERO perf diag requests')

  // 2. Severe frame stall (110ms) post-exit -> reports exactly 1 post_exit_scroll_jank
  pNow = 10_000
  clock += 5000
  reporter.onChatExited({ sessionId: 'chat-jank' })
  let step = 0
  while (rafQueue.length && pNow <= 14_500) {
    const fn = rafQueue.shift()
    step += 1
    pNow += step === 5 ? 110 : 16.6
    fn()
  }
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, '/api/perf/diag')
  assert.equal(sent[0].body.event, 'post_exit_scroll_jank')
  assert.equal(sent[0].body.source, 'ios-pwa')
  assert.ok(sent[0].body.maxFrameMs >= 110)

  // 3. Reload occurring 1.5s after chat exit -> reports unexpected_reload
  clock += 1500
  const reloadReporter = createPerfDiagReporter({
    windowRef: winRef,
    documentRef: docRef,
    navigatorRef: { userAgent: 'iPhone', maxTouchPoints: 5, standalone: true },
    historyRef: { length: 1 },
    performanceRef: { getEntriesByType: () => [{ type: 'navigate' }], now: () => 0 },
    sessionStorageRef: storageRef,
    apiFetch: async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }) },
    usesBrowserHistoryForOverlays: () => false,
    getUiBuild: () => 'v1.2.14',
    now: () => clock,
  })
  assert.equal(reloadReporter.checkBootReload({ hadRecoveryParam: false }), true)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].body.event, 'unexpected_reload')
  assert.match(sent[1].body.detail, /reason=post_exit_reload/)

  // 4. Hub /api/perf/diag endpoint: auth-guarded, logs [perf-diag], blocks member (403)
  const logs = []
  const hub = new HubCore()
  const createdMember = hub.createMember({ name: 'Family', allowedHostIds: ['h1'] })
  assert.equal(createdMember.ok, true)
  const token = 'admin-perf-secret-1234'
  const app = createHubServer({
    hub,
    token,
    requireToken: true,
    logger: { info: m => logs.push(String(m)), warn() {}, error() {} },
  })
  const memAuth = await app.dispatchRequest({
    method: 'POST',
    url: '/api/auth/verify',
    headers: { authorization: `Bearer ${createdMember.member.accessPassword}` },
    body: { deviceId: 'family-phone' },
  })
  assert.equal(memAuth.status, 200)
  const memToken = memAuth.json.deviceToken
  const unauth = await app.dispatchRequest({ method: 'POST', url: '/api/perf/diag', body: sent[0].body })
  assert.equal(unauth.status, 401)
  const memForbidden = await app.dispatchRequest({
    method: 'POST',
    url: '/api/perf/diag',
    headers: { authorization: `Bearer ${memToken}` },
    body: sent[0].body,
  })
  assert.equal(memForbidden.status, 403)
  const okPost = await app.dispatchRequest({
    method: 'POST',
    url: '/api/perf/diag',
    headers: { authorization: `Bearer ${token}` },
    body: sent[0].body,
  })
  assert.equal(okPost.status, 200)
  assert.equal(okPost.json.recorded, 1)
  assert.ok(logs.some(l => l.includes('[perf-diag]') && l.includes('post_exit_scroll_jank')))
  const okGet = await app.dispatchRequest({
    method: 'GET',
    url: '/api/perf/diag?limit=5',
    headers: { authorization: `Bearer ${token}` },
  })
  assert.equal(okGet.status, 200)
  assert.equal(okGet.json.events.length, 1)
})

test('v1.2.16 Antigravity Connect-RPC preserves native Always-Allow options on git push while keeping isHighRisk guard', () => {
  const agentSrc = readFileSync(resolve(process.cwd(), 'dsh-feishu/lib/hub-agent.js'), 'utf8')
  const highRiskBlockMatch = /if\s*\(policyDecision\?\.isHighRisk\)\s*\{[\s\S]{0,600}?\}\s*else if\s*\(policyDecision\?\.alwaysAllowCandidate/.exec(agentSrc)
  assert.ok(highRiskBlockMatch, 'expected isHighRisk policy branch in hub-agent.js')
  assert.doesNotMatch(
    highRiskBlockMatch[0],
    /\.filter\s*\(\s*o\s*=>\s*!\/always/,
    'hub-agent must NOT strip Antigravity native Always-Allow options or re-index option 4 -> 2',
  )
  assert.match(highRiskBlockMatch[0], /pendingObj\.isHighRisk\s*=\s*true/)
})

test('v1.2.16 buildSandboxedHtmlSrcdoc rewrites Vite dist root-relative /assets/*, injects importmap & localStorage shim, and keeps strict CSP', () => {
  const viteDistHtml = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <script type="module" crossorigin src="/assets/index-DI7UGID8.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-react-DDwC_z6H.js">
    <link rel="stylesheet" crossorigin href="/assets/index-D28wGpxo.css">
  </head>
  <body><div id="root"></div></body>
</html>`
  const built = buildSandboxedHtmlSrcdoc(viteDistHtml, {
    hostId: 'ccdemacbook-air',
    relPath: 'stack/repos/mini-health/dist/index.html',
    cwd: '/Users/cc/relay-worktrees/pet-med-c-6c5b',
    mediaTicket: 'mt2.test.sig',
    origin: 'https://harness.agentrun.vip',
  })
  assert.match(built, /connect-src 'none'/, 'CSP exfiltration lock must remain intact')
  assert.match(
    built,
    /src="https:\/\/harness\.agentrun\.vip\/api\/hosts\/ccdemacbook-air\/fs\/stream\?path=stack%2Frepos%2Fmini-health%2Fdist%2Fassets%2Findex-DI7UGID8\.js/,
    'root-relative /assets/index-*.js must rewrite relative to dist/ directory',
  )
  assert.match(
    built,
    /href="https:\/\/harness\.agentrun\.vip\/api\/hosts\/ccdemacbook-air\/fs\/stream\?path=stack%2Frepos%2Fmini-health%2Fdist%2Fassets%2Findex-D28wGpxo\.css/,
    'root-relative /assets/index-*.css must rewrite relative to dist/ directory',
  )
  assert.match(built, /<script type="importmap" data-dsh-importmap="1">/)
  assert.ok(
    built.indexOf('type="importmap"') < built.indexOf('type="module"'),
    'importmap MUST precede module scripts in <head>',
  )
  assert.match(
    built,
    /https:\/\/harness\.agentrun\.vip\/api\/hosts\/ccdemacbook-air\/fs\/vendor-react-DDwC_z6H\.js/,
    'importmap must map sibling ESM chunk URLs to their /fs/stream URLs',
  )
  assert.match(built, /localStorage/, 'opaque-origin srcdoc must include localStorage fallback shim')
})

test('v1.2.16 setupRelaySwipeBack dismisses #relayFullscreen via left-edge right swipe cleanly', async () => {
  let closedCount = 0
  let clock = 1000
  const listeners = new Map()
  const winListeners = new Map()
  const stageClasses = new Set(['open'])
  const stage = {
    id: 'relayFullscreen',
    dataset: {},
    style: {},
    offsetWidth: 390,
    classList: { contains: c => stageClasses.has(c) },
    getBoundingClientRect: () => ({ left: 0, width: 390 }),
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, [])
      listeners.get(ev).push(fn)
    },
    removeEventListener: () => {},
  }
  const winRef = {
    innerWidth: 390,
    getComputedStyle: () => ({ overflowX: 'visible' }),
    addEventListener: (ev, fn) => {
      if (!winListeners.has(ev)) winListeners.set(ev, [])
      winListeners.get(ev).push(fn)
    },
    removeEventListener: (ev, fn) => {
      const arr = winListeners.get(ev) || []
      winListeners.set(ev, arr.filter(x => x !== fn))
    },
  }
  const docRef = {
    getElementById: id => (id === 'relayFullscreen' ? stage : null),
    querySelector: () => null,
  }
  const router = createOverlayRouter({
    documentRef: docRef,
    windowRef: winRef,
    historyRef: null,
    navigatorRef: { userAgent: 'iPhone', maxTouchPoints: 5 },
    closeRelayStage: () => { closedCount += 1; stageClasses.delete('open') },
    now: () => clock,
  })
  router.setupRelaySwipeBack()
  assert.equal(stage.dataset.dshSwipeWired, '1')

  // Simulate left-edge swipe right (x=14 -> x=160 over 120ms)
  const startEv = { touches: [{ clientX: 14, clientY: 320 }], target: stage }
  for (const fn of listeners.get('touchstart') || []) fn(startEv)
  clock += 60
  const moveEv = { touches: [{ clientX: 160, clientY: 324 }], target: stage, cancelable: true, preventDefault() {} }
  for (const fn of [...(winListeners.get('touchmove') || [])]) fn(moveEv)
  assert.match(stage.style.transform, /translate3d\(146px, 0, 0\)/)
  clock += 60
  for (const fn of [...(winListeners.get('touchend') || [])]) fn({})

  await new Promise(r => setTimeout(r, 220))
  assert.equal(closedCount, 1, 'left-edge swipe right on #relayFullscreen must dismiss relay stage')
})

test('v1.2.16 relay video preservation, staggered thumbnail loader, direct MP4 preference & fixed-size ffmpeg padding contracts', () => {
  const rcSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/features/relay-controller.js'), 'utf8')
  assert.match(rcSrc, /existingVideoWrap/, 'relay-controller must preserve live/loading video node across refreshes')
  assert.match(rcSrc, /hydrateRelayThumbnailsStaggered/, 'relay-controller must stagger thumbnail fetches to avoid 504 dark boxes')
  assert.match(rcSrc, /fallbackHostId/, 'openRelayLivePreview must support verifier fallback host')
  assert.match(rcSrc, /useDirectFirst/, 'relay-controller should prefer direct faststart MP4 before heavy HLS transcode')

  const recSrc = readFileSync(resolve(process.cwd(), 'dsh-feishu/lib/relay-recorder.mjs'), 'utf8')
  assert.match(recSrc, /force_original_aspect_ratio=decrease,pad=/, 'relay-recorder must normalize frame dimensions to avoid grey-half concat corruption')

  const engSrc = readFileSync(resolve(process.cwd(), 'hub/relay/relay-engine.js'), 'utf8')
  assert.match(engSrc, /latestTurnWithShots/, 'relay-engine deliveryReport should prefer latest round screenshots instead of mixing stale rounds')
})
