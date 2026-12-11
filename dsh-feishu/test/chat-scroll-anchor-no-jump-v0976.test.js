import test from 'node:test'
import assert from 'node:assert/strict'

import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import {
  buildStableMsgAnchorKeys,
  captureViewportMessageAnchor,
  restoreViewportMessageAnchor,
} from '../../hub/web/src/chat/chat-stage-renderer.js'

function createFakeChatDom({
  scrollHeight = 4000,
  clientHeight = 700,
  userTopInContent = 1620,
  replyTopInContent = 1800,
  hasUserBubble = true,
} = {}) {
  const handlers = {}
  const box = {
    id: 'chatMessages',
    scrollTop: 0,
    scrollHeight,
    clientHeight,
    style: {},
    dataset: {},
    addEventListener(type, fn) {
      ;(handlers[type] ||= []).push(fn)
    },
    getBoundingClientRect: () => ({ top: 100, bottom: 100 + clientHeight }),
    querySelectorAll(sel) {
      if (sel === '.bubble.user') {
        return hasUserBubble
          ? [{ getBoundingClientRect: () => ({ top: 100 + userTopInContent - box.scrollTop }) }]
          : []
      }
      if (sel === '.bubble.assistant .md-body') {
        return [{
          getBoundingClientRect: () => ({ top: 100 + replyTopInContent - box.scrollTop }),
        }]
      }
      return []
    },
    get offsetHeight() { return clientHeight },
  }
  const fire = (type, evt = {}) => {
    for (const fn of handlers[type] || []) fn(evt)
  }
  const scrollBtn = { style: { display: 'none' } }
  const chatFullscreen = {
    style: {},
    classList: { add() {}, remove() {}, contains: () => true },
  }
  const documentRef = {
    body: { classList: { add() {}, remove() {}, contains: () => false } },
    getElementById(id) {
      if (id === 'chatMessages') return box
      if (id === 'scrollBottomBtn') return scrollBtn
      if (id === 'chatFullscreen') return chatFullscreen
      return null
    },
    addEventListener() {},
    visibilityState: 'visible',
  }
  return { box, fire, scrollBtn, documentRef }
}

function makeCtrl({ session, dom, clock, renders = [], isHydratingSession = () => false }) {
  return createChatReadingAndNavController({
    isDemoMode: true,
    getHubState: () => ({ hosts: [], sessionReadState: {} }),
    getActiveSessionId: () => session.id,
    findSessionGlobal: id => (id === session.id ? { session, host: { hostId: 'h1' } } : null),
    getNormalizedSessions: () => [],
    isHydratingSession,
    renderActiveChatStage: () => { renders.push(clock.t) },
    documentRef: dom.documentRef,
    windowRef: { innerWidth: 390 },
    storage: null,
    now: () => clock.t,
  })
}

test('Opening an idle session (unread or already-read) anchors at the START of the latest user bubble (.bubble.user)', () => {
  const clock = { t: 1_000_000 }
  const dom = createFakeChatDom({ userTopInContent: 1620, replyTopInContent: 1800 })
  const session = { id: 's-new', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock })
  ctrl.setupChatScrollWatcher()

  ctrl.openChat('s-new')
  assert.equal(ctrl.isAnchorLatestReplyPending('s-new'), true)
  assert.equal(ctrl.getChatPinnedToBottom(), false)

  // Renderer applies the anchor after painting -> lands on user prompt start ("我说的开始")
  assert.equal(ctrl.anchorChatToLatestReplyImmediate(dom.box), true)
  assert.equal(dom.box.scrollTop, 1620 - 16, 'latest user prompt sits 16px below the top edge')
  assert.equal(ctrl.getChatPinnedToBottom(), false)
  assert.equal(dom.scrollBtn.style.display, 'flex')

  // Late image load / cold transcript hydration keeps the anchor glued to the user turn start
  dom.box.scrollHeight = 5200
  dom.fire('load')
  assert.equal(dom.box.scrollTop, 1604)

  // Already-read idle session also anchors consistently at latest user turn start
  const domRead = createFakeChatDom({ userTopInContent: 2100, replyTopInContent: 2300 })
  const readSession = { id: 's-already-read', hostId: 'h1', status: 'idle', hasUnreadConclusion: false, transcript: [] }
  const ctrlRead = makeCtrl({ session: readSession, dom: domRead, clock })
  ctrlRead.openChat('s-already-read')
  assert.equal(ctrlRead.isAnchorLatestReplyPending('s-already-read'), true)
  ctrlRead.anchorChatToLatestReplyImmediate(domRead.box)
  assert.equal(domRead.box.scrollTop, 2100 - 16)

  // Fallback to assistant reply start when no .bubble.user exists
  const domNoUser = createFakeChatDom({ hasUserBubble: false, replyTopInContent: 1800 })
  const ctrlNoUser = makeCtrl({ session, dom: domNoUser, clock })
  ctrlNoUser.openChat('s-new')
  ctrlNoUser.anchorChatToLatestReplyImmediate(domNoUser.box)
  assert.equal(domNoUser.box.scrollTop, 1800 - 16)
})

test('Short turn that fits on screen shows bottom; running sessions keep bottom-follow; fresh unread supersedes stale auto bookmark', () => {
  const clock = { t: 2_000_000 }
  const dom = createFakeChatDom({ scrollHeight: 2000, clientHeight: 700, userTopInContent: 1400, replyTopInContent: 1500 })
  const session = { id: 's-short', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock })
  ctrl.openChat('s-short')
  ctrl.anchorChatToLatestReplyImmediate(dom.box)
  assert.equal(dom.box.scrollTop, 1300, 'whole latest turn fits -> pinned at bottom')

  const dom2 = createFakeChatDom()
  const running = { id: 's-run', hostId: 'h1', status: 'running', hasUnreadConclusion: false, transcript: [] }
  const ctrl2 = makeCtrl({ session: running, dom: dom2, clock })
  ctrl2.openChat('s-run')
  assert.equal(ctrl2.isAnchorLatestReplyPending('s-run'), false)
  assert.equal(ctrl2.getChatPinnedToBottom(), true)

  // Stale auto bookmark is cleared when a fresh unread conclusion arrives; manual bookmark stays honored
  const dom3 = createFakeChatDom({ userTopInContent: 2500, replyTopInContent: 2650 })
  const freshSess = { id: 's-bm', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl3 = makeCtrl({ session: freshSess, dom: dom3, clock })
  ctrl3.readingBookmarks['s-bm'] = { mode: 'auto', scrollTop: 400, scrollHeight: 4000, clientHeight: 700, percent: 25, updatedAt: clock.t - 60_000 }
  ctrl3.openChat('s-bm')
  assert.equal(ctrl3.pendingRestoreScrollBySession.has('s-bm'), false, 'stale auto bookmark must not override fresh unread conclusion')
  assert.equal(ctrl3.isAnchorLatestReplyPending('s-bm'), true)

  ctrl3.readingBookmarks['s-bm'] = { mode: 'manual', scrollTop: 420, scrollHeight: 4000, clientHeight: 700, percent: 25, updatedAt: clock.t - 60_000 }
  ctrl3.openChat('s-bm')
  assert.equal(ctrl3.pendingRestoreScrollBySession.get('s-bm'), 420, 'manual bookmark remains honored')
})

test('Scrolling up by finger immediately stops auto-follow and cancels pending bookmark restore before 265ms timer', async () => {
  const clock = { t: 3_000_000 }
  const renders = []
  const dom = createFakeChatDom({ scrollHeight: 4000, clientHeight: 700 })
  const session = { id: 's-live', hostId: 'h1', status: 'running', hasUnreadConclusion: false, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock, renders })
  ctrl.setupChatScrollWatcher()
  ctrl.openChat('s-live')
  assert.equal(ctrl.getChatPinnedToBottom(), true)
  ctrl.pinChatToBottomImmediate(dom.box)
  assert.equal(dom.box.scrollTop, 3300)

  // Programmatic pin window is still active (e.g. right after opening) — the user's finger must still win.
  ctrl.setProgrammaticChatScrollUntil(clock.t + 5000)
  dom.fire('touchstart', { touches: [{ clientY: 300 }] })
  clock.t += 16
  dom.fire('touchmove', { touches: [{ clientY: 330 }] })
  assert.equal(ctrl.getChatPinnedToBottom(), false, 'unpinned as soon as the finger drags down (scrolling up)')
  dom.box.scrollTop = 3270
  dom.fire('scroll')
  clock.t += 16
  dom.box.scrollTop = 3240 // still within 96px of bottom: old logic stayed pinned here and snapped back
  dom.fire('scroll')
  assert.equal(ctrl.getChatPinnedToBottom(), false)
  assert.equal(ctrl.isChatUserScrolling(), true)

  // Finger lifts, iOS momentum keeps scrolling up
  dom.fire('touchend', {})
  for (let i = 0; i < 5; i += 1) {
    clock.t += 16
    dom.box.scrollTop -= 120
    dom.fire('scroll')
  }
  const readingTop = dom.box.scrollTop
  assert.ok(readingTop < 3000)

  // Image loads / hydration finish mid-momentum: must NOT jump to the bottom
  dom.box.scrollHeight = 4600
  dom.fire('load')
  assert.equal(dom.box.scrollTop, readingTop)
  assert.equal(ctrl.getChatPinnedToBottom(), false)

  // A re-render requested mid-scroll is deferred and flushed only after the scroll settles
  const rendersBefore = renders.length
  ctrl.setPendingChatRenderAfterTouch(true)
  clock.t += 1000
  await new Promise(r => setTimeout(r, 450))
  assert.equal(renders.length, rendersBefore + 1, 'deferred render flushed once after scroll settled')
  assert.equal(ctrl.getPendingChatRenderAfterTouch(), false)
  assert.equal(dom.box.scrollTop, readingTop)

  // Scrolling back down to the very bottom re-enables bottom-follow
  dom.fire('touchstart', { touches: [{ clientY: 400 }] })
  dom.box.scrollTop = 3890
  dom.fire('scroll')
  assert.equal(ctrl.getChatPinnedToBottom(), true)
  dom.fire('touchend', {})

  // Touching a bookmarked session within 265ms cancels pendingRestoreScrollBySession so timer never yanks back
  const domBm = createFakeChatDom({ scrollHeight: 4000, clientHeight: 700 })
  const sessBm = { id: 's-bm-touch', hostId: 'h1', status: 'idle', hasUnreadConclusion: false, transcript: [] }
  const ctrlBm = makeCtrl({ session: sessBm, dom: domBm, clock })
  ctrlBm.setupChatScrollWatcher()
  ctrlBm.openChat('s-bm-touch', { restoreScrollTop: 900 })
  assert.equal(ctrlBm.pendingRestoreScrollBySession.get('s-bm-touch'), 900)
  domBm.box.scrollTop = 1400
  domBm.fire('touchstart', { touches: [{ clientY: 400 }] })
  assert.equal(ctrlBm.pendingRestoreScrollBySession.has('s-bm-touch'), false, 'touch immediately cancels pending restore')
  domBm.fire('touchend', {})
})

test('Short truncated preview does NOT silently arm chatPinnedToBottom before cold hydration arrives', () => {
  const clock = { t: 4_000_000 }
  const dom = createFakeChatDom({ scrollHeight: 420, clientHeight: 700, userTopInContent: 80, replyTopInContent: 140 })
  const session = { id: 's-cold', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock, isHydratingSession: sid => sid === 's-cold' })
  ctrl.setupChatScrollWatcher()
  ctrl.openChat('s-cold')
  dom.fire('touchstart', { touches: [{ clientY: 300 }] })
  dom.fire('scroll')
  dom.fire('touchend', {})
  assert.equal(ctrl.getChatPinnedToBottom(), false, 'non-scrollable hydrating preview must never silently flip chatPinnedToBottom=true')
})

test('DOM message-anchor preservation holds 0px drift when earlier turns expand or prepend, and above-viewport image load compensates scrollTop', () => {
  const beforeMsgs = [
    { role: 'user', text: '第一轮问题' },
    { role: 'assistant', text: '第一轮被截断的旧回复……' },
    { role: 'user', text: '第二轮问题' },
    { role: 'assistant', text: '第二轮完整回复，用户正在看这一段' },
  ]
  const afterMsgs = [
    { role: 'user', text: '更早的第零轮问题' },
    { role: 'assistant', text: '更早的第零轮回复' },
    { role: 'user', text: '第一轮问题' },
    { role: 'assistant', text: '第一轮被截断的旧回复……（现已完整展开八千字）' },
    { role: 'user', text: '第二轮问题' },
    { role: 'assistant', text: '第二轮完整回复，用户正在看这一段' },
  ]
  const keysBefore = buildStableMsgAnchorKeys(beforeMsgs)
  const keysAfter = buildStableMsgAnchorKeys(afterMsgs)
  assert.equal(keysBefore[2], keysAfter[4], 'user turn key stays identical after prepending older turns')
  assert.equal(keysBefore[3], keysAfter[5], 'assistant turn key stays identical after prepending & expanding earlier turns')

  // Simulate viewport reading message #3 (top=1900 in content, scrollTop=2020 -> offsetTop=-120 inside viewport)
  const makeAnchorBox = (positions, scrollTop, scrollHeight) => {
    const box = {
      scrollTop,
      scrollHeight,
      clientHeight: 700,
      getBoundingClientRect: () => ({ top: 100, bottom: 800 }),
      querySelectorAll(sel) {
        if (sel !== '[data-msg-anchor]') return []
        return positions.map(p => ({
          dataset: { msgAnchor: p.key },
          getBoundingClientRect: () => ({
            top: 100 + p.top - box.scrollTop,
            bottom: 100 + p.top + p.height - box.scrollTop,
          }),
        }))
      },
    }
    return box
  }

  const boxBefore = makeAnchorBox(
    [
      { key: keysBefore[0], top: 0, height: 100 },
      { key: keysBefore[1], top: 120, height: 800 },
      { key: keysBefore[2], top: 940, height: 100 },
      { key: keysBefore[3], top: 1060, height: 2200 },
    ],
    1180,
    3300,
  )
  const captured = captureViewportMessageAnchor(boxBefore)
  assert.deepEqual(captured, { key: keysBefore[3], offsetTop: -120 })

  // Earlier turns expanded by +5000px above the user's reading position
  const boxAfter = makeAnchorBox(
    [
      { key: keysAfter[0], top: 0, height: 100 },
      { key: keysAfter[1], top: 120, height: 1200 },
      { key: keysAfter[2], top: 1340, height: 100 },
      { key: keysAfter[3], top: 1460, height: 4500 },
      { key: keysAfter[4], top: 5980, height: 100 },
      { key: keysAfter[5], top: 6100, height: 2200 },
    ],
    1180, // stale scrollTop before restoration
    8340,
  )
  assert.equal(restoreViewportMessageAnchor(boxAfter, captured), true)
  assert.equal(boxAfter.scrollTop, 6100 + 120, 'viewport stays locked to the exact pixel inside the same bubble')

  // Manual iOS overflow-anchor: above-viewport image load adds its height delta to scrollTop
  const clock = { t: 5_000_000 }
  const domImg = createFakeChatDom({ scrollHeight: 3000, clientHeight: 700, userTopInContent: 1200 })
  const sessImg = { id: 's-img', hostId: 'h1', status: 'idle', hasUnreadConclusion: false, transcript: [] }
  const ctrlImg = makeCtrl({ session: sessImg, dom: domImg, clock })
  ctrlImg.setupChatScrollWatcher()
  ctrlImg.openChat('s-img')
  ctrlImg.anchorChatToLatestReplyImmediate(domImg.box)
  // User takes control by touching and scrolling to 1500
  domImg.fire('touchstart', { touches: [{ clientY: 400 }] })
  domImg.box.scrollTop = 1500
  domImg.fire('scroll')
  domImg.fire('touchend', {})
  clock.t += 500

  // An image above the viewport finishes decoding (+260px)
  domImg.box.scrollHeight = 3260
  domImg.fire('load', { target: { getBoundingClientRect: () => ({ top: -180, bottom: 80 }) } })
  assert.equal(domImg.box.scrollTop, 1760, 'above-viewport image expansion compensated by +260px')
})
