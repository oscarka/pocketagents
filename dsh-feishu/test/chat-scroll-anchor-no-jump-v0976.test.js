import test from 'node:test'
import assert from 'node:assert/strict'

import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'

function createFakeChatDom({ scrollHeight = 4000, clientHeight = 700, replyTopInContent = 1800 } = {}) {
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

function makeCtrl({ session, dom, clock, renders = [] }) {
  return createChatReadingAndNavController({
    isDemoMode: true,
    getHubState: () => ({ hosts: [], sessionReadState: {} }),
    getActiveSessionId: () => session.id,
    findSessionGlobal: id => (id === session.id ? { session, host: { hostId: 'h1' } } : null),
    getNormalizedSessions: () => [],
    renderActiveChatStage: () => { renders.push(clock.t) },
    documentRef: dom.documentRef,
    windowRef: { innerWidth: 390 },
    storage: null,
    now: () => clock.t,
  })
}

test('Opening a fresh unread conclusion anchors at the START of the latest AI reply instead of the bottom', () => {
  const clock = { t: 1_000_000 }
  const dom = createFakeChatDom({ replyTopInContent: 1800 })
  const session = { id: 's-new', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock })
  ctrl.setupChatScrollWatcher()

  ctrl.openChat('s-new')
  assert.equal(ctrl.isAnchorLatestReplyPending('s-new'), true)
  assert.equal(ctrl.getChatPinnedToBottom(), false)

  // Renderer applies the anchor after painting
  assert.equal(ctrl.anchorChatToLatestReplyImmediate(dom.box), true)
  assert.equal(dom.box.scrollTop, 1800 - 16, 'reply start sits 16px below the top edge')
  assert.equal(ctrl.getChatPinnedToBottom(), false)
  assert.equal(dom.scrollBtn.style.display, 'flex')

  // Late image load / cold transcript hydration keeps the anchor glued to the reply start (not the bottom)
  dom.box.scrollHeight = 5200
  dom.fire('load')
  assert.equal(dom.box.scrollTop, 1784)
})

test('Short reply that fits on screen simply shows the bottom; running sessions keep bottom-follow', () => {
  const clock = { t: 2_000_000 }
  const dom = createFakeChatDom({ scrollHeight: 2000, clientHeight: 700, replyTopInContent: 1500 })
  const session = { id: 's-short', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock })
  ctrl.openChat('s-short')
  ctrl.anchorChatToLatestReplyImmediate(dom.box)
  assert.equal(dom.box.scrollTop, 1300, 'whole reply fits -> pinned at bottom')

  const dom2 = createFakeChatDom()
  const running = { id: 's-run', hostId: 'h1', status: 'running', hasUnreadConclusion: false, transcript: [] }
  const ctrl2 = makeCtrl({ session: running, dom: dom2, clock })
  ctrl2.openChat('s-run')
  assert.equal(ctrl2.isAnchorLatestReplyPending('s-run'), false)
  assert.equal(ctrl2.getChatPinnedToBottom(), true)
})

test('Scrolling up by finger immediately stops auto-follow, and late layout changes never yank the page back', async () => {
  const clock = { t: 3_000_000 }
  const renders = []
  const dom = createFakeChatDom({ scrollHeight: 4000, clientHeight: 700 })
  const session = { id: 's-read', hostId: 'h1', status: 'idle', hasUnreadConclusion: false, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock, renders })
  ctrl.setupChatScrollWatcher()
  ctrl.openChat('s-read')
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
})

test('Any touch on the chat cancels the latest-reply anchor so it never fights the user', () => {
  const clock = { t: 4_000_000 }
  const dom = createFakeChatDom({ replyTopInContent: 1800 })
  const session = { id: 's-anchor', hostId: 'h1', status: 'idle', hasUnreadConclusion: true, transcript: [] }
  const ctrl = makeCtrl({ session, dom, clock })
  ctrl.setupChatScrollWatcher()
  ctrl.openChat('s-anchor')
  ctrl.anchorChatToLatestReplyImmediate(dom.box)
  assert.equal(dom.box.scrollTop, 1784)

  dom.fire('touchstart', { touches: [{ clientY: 500 }] })
  assert.equal(ctrl.isAnchorLatestReplyPending('s-anchor'), false)
  dom.fire('touchend', {})

  clock.t += 2000
  dom.box.scrollTop = 1500
  dom.fire('load')
  assert.equal(dom.box.scrollTop, 1500, 'no re-anchoring after the user took over')

  ctrl.scrollToChatBottom()
  assert.equal(ctrl.getChatPinnedToBottom(), true)
})
