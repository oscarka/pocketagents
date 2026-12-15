import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildSessionReadingSig,
  computeReadingProgressMetrics,
  shouldCaptureAutoReadingBookmark,
  resolveBookmarkRestoreScrollTop,
  isAutoReadingBookmarkInvalidForSession,
  getEffectiveReadingBookmark,
  pruneStaleAutoReadingBookmarks,
  captureReadingLeaveState,
  saveReadingBookmarks,
  loadReadingBookmarks,
  getReadingBookmark,
} from '../../hub/web/src/utils/readingBookmarks.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import { createSessionListRenderer } from '../../hub/web/src/features/session-list-renderer.js'
import { createSessionActionsController } from '../../hub/web/src/features/session-actions.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'

function createMemStorage() {
  const store = new Map()
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: k => { store.delete(k) },
  }
}

/**
 * Rich controllable fake DOM supporting dynamic scrollHeight, user/assistant bubble rects
 * with both `top` and `bottom`, `visibilitychange`, and session list / action sheet nodes.
 */
function createRichAppHarness({
  sessions = [],
  sessionReadState = {},
  clock = { t: 1_700_000_000_000 },
  layout = {
    scrollHeight: 20000,
    clientHeight: 700,
    userTop: 17600,
    replyTop: 17700,
    replyBottom: 19800,
    hasUserBubble: true,
    hasReplyBounds: true,
  },
  isHydratingSession = () => false,
  isDemoMode = false,
} = {}) {
  const storage = createMemStorage()
  const boxHandlers = {}
  const docHandlers = {}
  let activeSessionId = ''
  let currentProject = 'ALL'
  let currentHostId = 'ALL_HOSTS'
  const sessionList = sessions

  const box = {
    id: 'chatMessages',
    scrollTop: 0,
    get scrollHeight() { return layout.scrollHeight },
    set scrollHeight(v) { layout.scrollHeight = v },
    get clientHeight() { return layout.clientHeight },
    set clientHeight(v) { layout.clientHeight = v },
    style: {},
    dataset: {},
    addEventListener(type, fn) {
      ;(boxHandlers[type] ||= []).push(fn)
    },
    getBoundingClientRect: () => ({ top: 100, bottom: 100 + layout.clientHeight }),
    querySelectorAll(sel) {
      if (sel === '.bubble.user') {
        if (!layout.hasUserBubble) return []
        return [{
          getBoundingClientRect: () => ({
            top: 100 + layout.userTop - box.scrollTop,
            bottom: 100 + layout.userTop + 80 - box.scrollTop,
          }),
        }]
      }
      if (sel === '.bubble.assistant .md-body' || sel === '.bubble.assistant') {
        if (!layout.hasReplyBounds) return []
        return [{
          getBoundingClientRect: () => ({
            top: 100 + layout.replyTop - box.scrollTop,
            bottom: 100 + layout.replyBottom - box.scrollTop,
          }),
        }]
      }
      return []
    },
    get offsetHeight() { return layout.clientHeight },
  }

  let chatOpen = false
  const chatFullscreen = {
    style: {},
    classList: {
      add(c) { if (c === 'open') chatOpen = true },
      remove(c) { if (c === 'open') chatOpen = false },
      contains(c) { return c === 'open' ? chatOpen : false },
    },
  }
  const bodyClasses = new Set()
  const elements = {
    chatMessages: box,
    chatFullscreen,
    scrollBottomBtn: { style: { display: 'none' } },
    chatReturnBanner: { style: { display: 'none' }, dataset: {}, classList: { remove() {}, toggle() {} }, innerHTML: '' },
    projectStrip: { innerHTML: '', children: [], scrollLeft: 0 },
    mainViewport: { innerHTML: '', scrollTop: 0, querySelector: () => null },
    actionSheetTitle: { innerHTML: '' },
    actionSheetBody: { innerHTML: '' },
  }

  const documentRef = {
    visibilityState: 'visible',
    body: {
      classList: {
        add(c) { bodyClasses.add(c) },
        remove(c) { bodyClasses.delete(c) },
        contains(c) { return bodyClasses.has(c) },
      },
    },
    getElementById: id => elements[id] || null,
    addEventListener(type, fn) {
      ;(docHandlers[type] ||= []).push(fn)
    },
  }

  const hubState = {
    hosts: [
      { hostId: 'h1', hostName: 'MacAir', online: true, activelyConnected: true, bridgeState: { approvals: [] } },
      { hostId: 'h2', hostName: 'MacMini', online: true, activelyConnected: true, bridgeState: { approvals: [] } },
    ],
    sessionReadState,
  }

  const findSessionGlobal = id => {
    const s = sessionList.find(item => item.id === id)
    if (!s) return null
    const host = hubState.hosts.find(h => h.hostId === s.hostId) || { hostId: s.hostId, hostName: s.hostName || 'Mac' }
    return { session: s, host }
  }
  const getNormalizedSessions = () => sessionList.filter(s => currentHostId === 'ALL_HOSTS' || s.hostId === currentHostId)

  let listRenderer = null
  const chatNav = createChatReadingAndNavController({
    isDemoMode,
    getHubState: () => hubState,
    getActiveSessionId: () => activeSessionId,
    setActiveSession: sid => { activeSessionId = sid },
    findSessionGlobal,
    getNormalizedSessions,
    isHydratingSession,
    renderProjectStrip: s => listRenderer?.renderProjectStrip(s),
    renderSessionList: s => listRenderer?.renderSessionList(s),
    documentRef,
    windowRef: { innerWidth: 390 },
    storage,
    now: () => clock.t,
  })

  listRenderer = createSessionListRenderer({
    isDemoMode,
    getHubState: () => hubState,
    getCurrentHostId: () => currentHostId,
    getCurrentProject: () => currentProject,
    setCurrentProject: p => { currentProject = p },
    getActiveSessionId: () => activeSessionId,
    getReadingBookmarks: () => chatNav.readingBookmarks,
    getCompletedReadingSigs: () => chatNav.completedReadingSigs,
    reconcileReadingBookmarks: chatNav.reconcileReadingBookmarks,
    getNormalizedSessions,
    documentRef,
    windowRef: { innerWidth: 390 },
    storage,
    now: () => clock.t,
  })

  const actionsCtrl = createSessionActionsController({
    getHubState: () => hubState,
    getActiveSessionId: () => activeSessionId,
    getReadingBookmarks: () => chatNav.readingBookmarks,
    getCompletedReadingSigs: () => chatNav.completedReadingSigs,
    persistReadingBookmarks: chatNav.persistReadingBookmarks,
    markSessionCompletedNow: chatNav.markSessionCompletedNow,
    deletePendingRestoreScroll: chatNav.clearPendingRestoreScroll,
    isChatStageCurrentlyOpen: chatNav.isChatStageCurrentlyOpen,
    snapshotCurrentChatMetrics: chatNav.snapshotCurrentChatMetrics,
    findSessionGlobal,
    renderAll: () => {
      const next = getNormalizedSessions()
      listRenderer.renderProjectStrip(next)
      listRenderer.renderSessionList(next)
    },
    documentRef,
    now: () => clock.t,
  })

  chatNav.setupChatScrollWatcher()

  return {
    storage,
    box,
    elements,
    documentRef,
    hubState,
    layout,
    chatNav,
    listRenderer,
    actionsCtrl,
    setCurrentProject: p => { currentProject = p },
    setCurrentHostId: h => { currentHostId = h },
    fireBox: (type, evt = {}) => { for (const fn of boxHandlers[type] || []) fn(evt) },
    fireDoc: (type, evt = {}) => { for (const fn of docHandlers[type] || []) fn(evt) },
  }
}

test('Scenario 1: Already-read cold session hydrated from 4 -> 30 -> 80 msgs NEVER resurrects 待续读 on close or screen-lock', () => {
  const clock = { t: 1_700_000_000_000 }
  const session = {
    id: 's-cold-read',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '深度架构调研',
    project: 'pocketagents',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false,
    isUnreadInterrupted: false,
    sessionRev: '30:59:idle:conclusion:',
    lastConclusionAt: clock.t - 120_000,
    updatedAt: clock.t - 120_000,
    totalTranscriptCount: 30,
    lastPreview: '总结：截断版本预览...',
    conclusionSig: 'conclusion:30:总结：截断版本预览...',
    transcript: [{ role: 'user', text: 'q1' }, { role: 'assistant', text: 'a1' }, { role: 'user', text: 'q2' }, { role: 'assistant', text: 'a2' }],
    timeLabel: '2m',
  }

  let hydrating = true
  const app = createRichAppHarness({
    sessions: [session],
    clock,
    layout: {
      scrollHeight: 2400,
      clientHeight: 700,
      userTop: 200,
      replyTop: 300,
      replyBottom: 2300,
      hasUserBubble: true,
      hasReplyBounds: true,
    },
    isHydratingSession: sid => hydrating && sid === session.id,
  })

  // 1. Open already-read session while wire-truncated (4 msgs) -> anchored at top of latest turn
  app.chatNav.openChat(session.id)
  assert.equal(app.chatNav.getScrollMode(), 'anchor_latest_turn')
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  assert.equal(app.box.scrollTop, 200 - 16)

  // 2. Async cold hydration completes -> transcript expands 4 -> 30 msgs, preview un-truncates, scrollHeight jumps to 20000
  hydrating = false
  session.transcript = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', text: `msg-${i}` }))
  session.lastPreview = '## 完整架构调研报告\n总结：完整展开版本...'
  app.layout.scrollHeight = 20000
  app.layout.userTop = 17600
  app.layout.replyTop = 17700
  app.layout.replyBottom = 19800
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  assert.equal(app.box.scrollTop, 17600 - 16)

  // 3. User clicks "load earlier" -> 80 msgs
  session.transcript = Array.from({ length: 80 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', text: `old-${i}` }))

  // 4. User locks screen (visibilitychange -> hidden) without scrolling to bottom
  app.documentRef.visibilityState = 'hidden'
  app.fireDoc('visibilitychange')
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, session.id), null, 'screen-lock on already-read hydrated chat must NEVER stamp 待续读')

  // 5. User closes chat -> still ZERO 待续读
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, session.id), null, 'closing already-read hydrated chat must NEVER stamp 待续读')
  assert.doesNotMatch(app.elements.projectStrip.innerHTML, /SMART_READING/)
  assert.doesNotMatch(app.elements.mainViewport.innerHTML, /待续读/)

  // 6. Legacy host WITHOUT sessionRev & WITHOUT totalTranscriptCount: transcript 4 -> 30 still keeps identical sig!
  const legacyBefore = buildSessionReadingSig({
    transcript: new Array(4).fill({ role: 'user', text: 'x' }),
    conclusionSig: 'conclusion:4:同样的结论开头',
    lastPreview: '同样的结论开头',
    lastConclusionAt: clock.t - 50_000,
  })
  const legacyAfter = buildSessionReadingSig({
    transcript: new Array(30).fill({ role: 'user', text: 'x' }),
    conclusionSig: 'conclusion:30:同样的结论开头',
    lastPreview: '同样的结论开头',
    lastConclusionAt: clock.t - 50_000,
  })
  assert.equal(legacyBefore, legacyAfter, 'legacy host sig must stay invariant across 4 -> 30 hydration')
})

test('Scenario 2: Marking read finished from list action sheet survives later reopen + hydration + close', () => {
  const clock = { t: 1_700_000_000_000 }
  const session = {
    id: 's-mark-done',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'codex',
    title: '性能排查报告',
    project: 'hub',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false,
    sessionRev: '18:35:idle:conclusion:',
    lastConclusionAt: clock.t - 60_000,
    updatedAt: clock.t - 60_000,
    lastPreview: '排查结果如下',
    transcript: [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'a' }],
    timeLabel: '1m',
  }
  const app = createRichAppHarness({ sessions: [session], clock })
  // Seed a valid auto bookmark for this exact revision
  app.chatNav.readingBookmarks[session.id] = {
    mode: 'auto',
    scrollTop: 18000,
    scrollHeight: 20000,
    clientHeight: 700,
    percent: 35,
    contentSig: buildSessionReadingSig(session),
    updatedAt: clock.t - 30_000,
  }

  // User opens action sheet on truncated list item and taps "标记为已看完"
  app.actionsCtrl.openSessionActions(session.id)
  assert.match(app.elements.actionSheetBody.innerHTML, /标记为已看完/)
  app.actionsCtrl.markTargetSessionReadFinished()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, session.id), null)

  // Later user opens chat, hydrates to 18 messages, glances at top, and exits
  app.chatNav.openChat(session.id)
  session.transcript = new Array(18).fill({ role: 'assistant', text: 'full' })
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, session.id), null, 'reopening after manual mark-finished must NEVER resurrect 待续读')
})

test('Scenario 3: Running and approval sessions NEVER capture auto 待续读 and immediately purge obsolete auto bookmarks (zero dual badges)', () => {
  const clock = { t: 1_700_000_000_000 }
  const runSess = {
    id: 's-running',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '修复推送逻辑',
    project: 'pocketagents',
    status: 'running',
    turnState: 'running',
    hasUnreadConclusion: false,
    sessionRev: '22:45:running:running:',
    updatedAt: clock.t,
    lastPreview: '正在跑测试...',
    transcript: [],
    timeLabel: '刚刚',
  }
  const appSess = {
    id: 's-approval',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '部署线上 Hub',
    project: 'pocketagents',
    status: 'approval',
    turnState: 'approval',
    approvalObj: { code: 'APP-9', title: '执行部署脚本' },
    hasUnreadConclusion: false,
    sessionRev: '10:21:approval:approval:APP-9',
    updatedAt: clock.t,
    lastPreview: '等待批准',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({ sessions: [runSess, appSess], clock })

  // Seed obsolete auto bookmarks from a previous finished turn on both sessions
  app.chatNav.readingBookmarks[runSess.id] = { mode: 'auto', scrollTop: 500, scrollHeight: 5000, clientHeight: 700, percent: 24, updatedAt: clock.t - 60_000 }
  app.chatNav.readingBookmarks[appSess.id] = { mode: 'auto', scrollTop: 800, scrollHeight: 5000, clientHeight: 700, percent: 30, updatedAt: clock.t - 60_000 }

  // Rendering list immediately reconciles & purges stale auto bookmarks -> zero dual badges, zero SMART_READING count
  app.listRenderer.renderProjectStrip()
  app.listRenderer.renderSessionList()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, runSess.id), null)
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, appSess.id), null)
  assert.doesNotMatch(app.elements.projectStrip.innerHTML, /SMART_READING/)
  assert.doesNotMatch(app.elements.mainViewport.innerHTML, /待续读/)
  assert.match(app.elements.mainViewport.innerHTML, /● 运行中/)
  assert.match(app.elements.mainViewport.innerHTML, /待你授权/)

  // Opening running session, scrolling way up, and leaving / locking screen must NEVER create auto 待续读
  app.chatNav.openChat(runSess.id)
  assert.equal(app.chatNav.getScrollMode(), 'follow_bottom')
  app.box.scrollTop = 2000
  app.documentRef.visibilityState = 'hidden'
  app.fireDoc('visibilitychange')
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, runSess.id), null)

  // Opening approval session, scrolling way up, and leaving must NEVER create auto 待续读
  app.chatNav.openChat(appSess.id, { fromApprovalJump: true })
  assert.equal(app.chatNav.getScrollMode(), 'follow_bottom')
  app.box.scrollTop = 1500
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, appSess.id), null)
})

test('Scenario 4: Desktop continuation, new unread conclusion, and queued prompt auto-expire stale mobile auto bookmarks; multi-host filter preserves other hosts', () => {
  const clock = { t: 1_700_000_000_000 }
  const desktopContinued = {
    id: 's-desk',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'claude',
    title: '重构数据库索引',
    project: 'db',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false, // Already read on desktop!
    sessionRev: '12:25:idle:conclusion:',
    lastUserInputAt: clock.t - 10_000,
    lastConclusionAt: clock.t - 5_000,
    updatedAt: clock.t - 5_000,
    lastPreview: '电脑端第二轮已完成',
    transcript: [],
    timeLabel: '刚刚',
  }
  const newUnread = {
    id: 's-unread',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '语音审批测试',
    project: 'ios',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true,
    sessionRev: '14:29:idle:conclusion:',
    lastConclusionAt: clock.t - 2_000,
    updatedAt: clock.t - 2_000,
    lastPreview: '新一轮结论已出',
    transcript: [],
    timeLabel: '刚刚',
  }
  const queuedOffline = {
    id: 's-queued',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: false,
    harness: 'codex',
    title: '离线排队任务',
    project: 'api',
    status: 'idle',
    queuedCount: 1,
    hasUnreadConclusion: false,
    sessionRev: '6:11:idle:conclusion:',
    lastConclusionAt: clock.t - 600_000,
    updatedAt: clock.t - 600_000,
    lastPreview: '旧结论',
    transcript: [],
    timeLabel: '10m',
  }
  const otherHostValid = {
    id: 's-host2',
    hostId: 'h2',
    hostName: 'MacMini',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '另一台电脑未看完的长报告',
    project: 'wiki',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false,
    sessionRev: '8:15:idle:conclusion:',
    lastConclusionAt: clock.t - 300_000,
    updatedAt: clock.t - 300_000,
    lastPreview: '长报告内容',
    transcript: [],
    timeLabel: '5m',
  }

  const app = createRichAppHarness({
    sessions: [desktopContinued, newUnread, queuedOffline, otherHostValid],
    clock,
  })

  // Seed auto bookmarks from earlier on phone
  app.chatNav.readingBookmarks[desktopContinued.id] = {
    mode: 'auto',
    scrollTop: 900,
    scrollHeight: 4000,
    clientHeight: 700,
    percent: 40,
    contentSig: 'rev:10:21:idle:conclusion::1699999500', // Old rev before desktop continued
    updatedAt: clock.t - 300_000,
  }
  app.chatNav.readingBookmarks[newUnread.id] = {
    mode: 'auto',
    scrollTop: 500,
    scrollHeight: 4000,
    clientHeight: 700,
    percent: 30,
    contentSig: 'rev:12:25:idle:conclusion::1699999500',
    updatedAt: clock.t - 300_000,
  }
  app.chatNav.readingBookmarks[queuedOffline.id] = {
    mode: 'auto',
    scrollTop: 500,
    scrollHeight: 4000,
    clientHeight: 700,
    percent: 30,
    contentSig: buildSessionReadingSig(queuedOffline),
    updatedAt: clock.t - 200_000,
  }
  app.chatNav.readingBookmarks[otherHostValid.id] = {
    mode: 'auto',
    scrollTop: 600,
    scrollHeight: 4000,
    clientHeight: 700,
    percent: 35,
    contentSig: buildSessionReadingSig(otherHostValid),
    updatedAt: clock.t - 200_000,
  }

  // Filter strictly to Host h1 first -> h1 stale bookmarks purge, h2 valid bookmark stays untouched!
  app.setCurrentHostId('h1')
  app.listRenderer.renderProjectStrip()
  app.listRenderer.renderSessionList()

  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, desktopContinued.id), null, 'desktop continuation must expire stale mobile auto bookmark')
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, newUnread.id), null, 'new unread conclusion must expire stale auto bookmark')
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, queuedOffline.id), null, 'queued follow-up prompt must expire stale auto bookmark')
  assert.ok(getReadingBookmark(app.chatNav.readingBookmarks, otherHostValid.id), 'filtering to h1 must NOT wipe valid h2 bookmark')
  assert.doesNotMatch(app.elements.mainViewport.innerHTML, /待续读/, 'zero stale 待续读 badges on h1')
  assert.match(app.elements.mainViewport.innerHTML, /🔵 已出结论/)

  // Action sheet for desktopContinued must NOT offer "清除待续读"
  app.actionsCtrl.openSessionActions(desktopContinued.id)
  assert.doesNotMatch(app.elements.actionSheetBody.innerHTML, /清除「待续读/)

  // Switch back to ALL_HOSTS -> only s-host2 shows as 待续读 35% and count = 1
  app.setCurrentHostId('ALL_HOSTS')
  app.listRenderer.renderProjectStrip()
  app.listRenderer.renderSessionList()
  assert.match(app.elements.projectStrip.innerHTML, /📖 待读 <span class="count">1<\/span>/)
  assert.match(app.elements.mainViewport.innerHTML, /📖 待续读 35%/)
})

test('Scenario 5: Manual 📌 待读 stays immune across running, approvals, new conclusions, and scroll-to-bottom', () => {
  const clock = { t: 1_700_000_000_000 }
  const sess = {
    id: 's-manual',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '重要季度总结',
    project: 'ops',
    status: 'running',
    turnState: 'running',
    hasUnreadConclusion: false,
    sessionRev: '20:40:running:running:',
    updatedAt: clock.t,
    lastPreview: '继续补充数据...',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({ sessions: [sess], clock })

  app.actionsCtrl.openSessionActions(sess.id)
  app.actionsCtrl.toggleReadingTargetSession()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id)?.mode, 'manual')

  // Even while status === 'running', manual 📌 待读 stays valid and shows inline mini-tag alongside ● 运行中
  app.listRenderer.renderProjectStrip()
  app.listRenderer.renderSessionList()
  assert.match(app.elements.projectStrip.innerHTML, /📖 待读 <span class="count">1<\/span>/)
  assert.match(app.elements.mainViewport.innerHTML, /reading-mini-tag manual/)
  assert.match(app.elements.mainViewport.innerHTML, /📌 待读/)
  assert.match(app.elements.mainViewport.innerHTML, /● 运行中/)

  // Opening & tapping scrollToChatBottom does NOT wipe manual pin
  app.chatNav.openChat(sess.id)
  app.chatNav.scrollToChatBottom()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id)?.mode, 'manual')
})

test('Scenario 6: 30-turn long chat computes progress on the LATEST AI reply (not 20,000px full history!)', () => {
  const clock = { t: 1_700_000_000_000 }
  const sess = {
    id: 's-30-turns',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '超长多轮对话',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true, // Brand-new 3-screen reply at bottom of 30-turn history
    sessionRev: '60:120:idle:conclusion:',
    lastConclusionAt: clock.t - 5_000,
    updatedAt: clock.t - 5_000,
    lastPreview: '最新三屏深度分析...',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({
    sessions: [sess],
    clock,
    layout: {
      scrollHeight: 20000,
      clientHeight: 700,
      userTop: 17600,
      replyTop: 17700,
      replyBottom: 19800, // 2100px = 3 screens tall; 200px footer below
      hasUserBubble: true,
      hasReplyBounds: true,
    },
  })

  // Open fresh unread conclusion -> lands at start of latest user bubble (17584)
  app.chatNav.openChat(sess.id)
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  assert.equal(app.box.scrollTop, 17584)

  // User leaves without finishing the new 3-screen reply
  sess.hasUnreadConclusion = false // already marked read on open
  app.chatNav.rawCloseChat()

  const bm = getReadingBookmark(app.chatNav.readingBookmarks, sess.id)
  assert.ok(bm, '30-turn chat with unread 3-screen latest reply MUST capture auto 待续读 (old full-history math got 91% and dropped it!)')
  assert.equal(bm.mode, 'auto')
  assert.equal(bm.progressScope, 'reply')
  assert.equal(bm.percent, 28, 'viewport bottom 18284 is 584px into 2100px reply -> 28%')
  assert.equal(bm.replyOffsetTop, -116, 'stores exact offset relative to replyTop for hydration-proof restore')
  assert.equal(bm.contentSig, buildSessionReadingSig(sess))
  assert.match(app.elements.mainViewport.innerHTML, /📖 待续读 28%/)
})

test('Scenario 7: Short brand-new reply (<=1 screen) in a 30-turn chat NEVER creates 待续读 when user scrolls up to inspect old turns', () => {
  const clock = { t: 1_700_000_000_000 }
  const sess = {
    id: 's-short-reply',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '短结论长历史',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true,
    sessionRev: '50:99:idle:conclusion:',
    lastConclusionAt: clock.t - 3_000,
    updatedAt: clock.t - 3_000,
    lastPreview: '好的，已经改完并验证通过。',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({
    sessions: [sess],
    clock,
    layout: {
      scrollHeight: 20000,
      clientHeight: 700,
      userTop: 19450,
      replyTop: 19550,
      replyBottom: 19870, // Only 320px tall! Fits completely on screen
      hasUserBubble: true,
      hasReplyBounds: true,
    },
  })

  app.chatNav.openChat(sess.id)
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  assert.equal(app.box.scrollTop, 19300, 'whole short turn fits on screen -> pinned to bottom')

  // User scrolls way up to turn #3 to double check something, then leaves
  app.fireBox('touchstart', { touches: [{ clientY: 300 }] })
  app.box.scrollTop = 3000
  app.fireBox('scroll')
  app.fireBox('touchend')
  sess.hasUnreadConclusion = false
  app.chatNav.rawCloseChat()

  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id), null, 'short reply already seen on screen must NEVER create 待续读 after scrolling up')
  // Even without completed sig, shouldCaptureAutoReadingBookmark rejects short reply (<1.15x screen)
  assert.equal(
    shouldCaptureAutoReadingBookmark({
      scrollTop: 3000,
      scrollHeight: 20000,
      clientHeight: 700,
      replyTop: 19550,
      replyBottom: 19870,
    }),
    false,
  )
})

test('Scenario 8: Zero dead zone between 85% and 120px + footer cards do not trap 待续读 + mega-report 91% protection', () => {
  const clock = { t: 1_700_000_000_000 }
  const map = {}
  const baseMetrics = {
    scrollHeight: 20000,
    clientHeight: 700,
    replyTop: 17700,
    replyBottom: 19800, // 2100px reply + 200px footer
  }

  // Step 1: initial capture at 28%
  const cap1 = captureReadingLeaveState(map, 's-dz', { ...baseMetrics, scrollTop: 17584 }, { now: clock.t, contentSig: 'rev:1' })
  assert.equal(cap1.mode, 'auto')
  assert.equal(map['s-dz'].percent, 28)

  // Step 2: user reads into old dead zone (87%, unreadBelow=280px > 245px) -> MUST update to 87% (never freeze at 28%!)
  const cap2 = captureReadingLeaveState(map, 's-dz', { ...baseMetrics, scrollTop: 18820 }, { now: clock.t + 5_000, contentSig: 'rev:1' })
  assert.equal(cap2.changed, true)
  assert.equal(cap2.mode, 'auto')
  assert.equal(map['s-dz'].percent, 87)

  // Step 3: user reads to 92% (unreadBelow=160px <= 245px, still > 120px) -> MUST clear & mark reachedBottom!
  const cap3 = captureReadingLeaveState(map, 's-dz', { ...baseMetrics, scrollTop: 18940 }, { now: clock.t + 10_000, contentSig: 'rev:1' })
  assert.equal(cap3.changed, true)
  assert.equal(cap3.mode, '')
  assert.equal(cap3.reachedBottom, true)
  assert.equal(map['s-dz'], undefined)

  // Step 4: Mega 6-screen (4000px) report: at 91% there is still 360px (>245px, half a screen!) unread -> MUST update, NOT prematurely wipe!
  const megaMetrics = { scrollHeight: 10000, clientHeight: 700, replyTop: 5800, replyBottom: 9800 }
  captureReadingLeaveState(map, 's-mega', { ...megaMetrics, scrollTop: 6000 }, { now: clock.t, contentSig: 'rev:m' })
  assert.equal(map['s-mega'].percent, 23)
  const mega91 = captureReadingLeaveState(map, 's-mega', { ...megaMetrics, scrollTop: 8740 }, { now: clock.t + 5_000, contentSig: 'rev:m' })
  assert.equal(mega91.mode, 'auto', '91% of 4000px still has 360px unread -> keep bookmark')
  assert.equal(map['s-mega'].percent, 91)
  const mega95 = captureReadingLeaveState(map, 's-mega', { ...megaMetrics, scrollTop: 8900 }, { now: clock.t + 10_000, contentSig: 'rev:m' })
  assert.equal(mega95.mode, '', '95% with <=200px unread -> cleanly cleared')
  assert.equal(mega95.reachedBottom, true)

  // Step 5: Live scroll clearing when reaching end of .md-body even with 260px footer ("变动文件/推荐追问") below it!
  const sess = {
    id: 's-footer',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '带文件卡片的长回答',
    project: 'web',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false,
    sessionRev: '10:20:idle:conclusion:',
    lastConclusionAt: clock.t - 10_000,
    updatedAt: clock.t - 10_000,
    lastPreview: '改动已完成',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({
    sessions: [sess],
    clock,
    layout: {
      scrollHeight: 20060,
      clientHeight: 700,
      userTop: 17600,
      replyTop: 17700,
      replyBottom: 19800, // 260px of footer cards below replyBottom!
      hasUserBubble: true,
      hasReplyBounds: true,
    },
  })
  app.chatNav.readingBookmarks[sess.id] = {
    mode: 'auto',
    scrollTop: 18000,
    scrollHeight: 20060,
    clientHeight: 700,
    percent: 48,
    replyOffsetTop: 300,
    contentSig: buildSessionReadingSig(sess),
    updatedAt: clock.t - 5_000,
  }
  app.chatNav.openChat(sess.id)
  // User touches & scrolls down until the last line of .md-body is visible (viewportBottom = 19740, container dist = 320px!)
  clock.t += 500
  app.fireBox('touchstart', { touches: [{ clientY: 500 }] })
  app.box.scrollTop = 19040
  app.fireBox('scroll')
  app.fireBox('touchend')

  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id), null, 'reaching reply tail clears auto 待续读 even with 260px footer cards below')
  assert.ok(app.chatNav.completedReadingSigs[sess.id], 'marks current revision completed')
})

test('Scenario 9: Hydration-proof scroll restore lands with 0px drift and NEVER self-wipes bookmark during cold hydration', () => {
  const clock = { t: 1_700_000_000_000 }
  const sess = {
    id: 's-hydrate-restore',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '冷加载断点续读',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: false,
    sessionRev: '30:60:idle:conclusion:',
    lastConclusionAt: clock.t - 60_000,
    updatedAt: clock.t - 60_000,
    lastPreview: '分析结论...',
    transcript: [],
    timeLabel: '1m',
  }

  let hydrating = true
  // Initially truncated wire view (4 msgs, short scrollHeight=2500, replyTop=300, replyBottom=2400)
  const app = createRichAppHarness({
    sessions: [sess],
    clock,
    layout: {
      scrollHeight: 2500,
      clientHeight: 700,
      userTop: 200,
      replyTop: 300,
      replyBottom: 2400,
      hasUserBubble: true,
      hasReplyBounds: true,
    },
    isHydratingSession: sid => hydrating && sid === sess.id,
  })

  // Saved bookmark came from full 30-turn view (scrollTop=18350, scrollHeight=20000, replyOffsetTop=+650, fromBottom=950)
  app.chatNav.readingBookmarks[sess.id] = {
    mode: 'auto',
    scrollTop: 18350,
    scrollHeight: 20000,
    clientHeight: 700,
    percent: 64,
    replyOffsetTop: 650,
    fromBottom: 950,
    progressScope: 'reply',
    contentSig: buildSessionReadingSig(sess),
    updatedAt: clock.t - 30_000,
  }

  // 1. Open while cold wire is still hydrating
  app.chatNav.openChat(sess.id)
  assert.equal(app.chatNav.getScrollMode(), 'restore_bookmark')
  assert.equal(app.chatNav.pendingRestoreScrollBySession.get(sess.id), 18350)

  // 2. Restore on truncated DOM uses replyTop (300) + replyOffsetTop (650) = 950 (does NOT slam to maxTop 1800!)
  app.chatNav.restoreChatScrollImmediate(app.box, 18350, sess.id)
  assert.equal(app.box.scrollTop, 950, 'truncated view lands at exact same offset inside latest reply instead of clamping to bottom')

  // 3. Even if a stray scroll fires at bottom while hydrating past programmatic window -> MUST NOT wipe bookmark!
  clock.t += 400
  app.box.scrollTop = 1800 // dist = 0
  app.fireBox('scroll')
  assert.ok(getReadingBookmark(app.chatNav.readingBookmarks, sess.id), 'stray bottom scroll during hydration must NOT self-wipe bookmark')

  // 4. Even if screen locks mid-hydration -> existing bookmark stays intact (not overwritten by truncated metrics!)
  app.documentRef.visibilityState = 'hidden'
  app.fireDoc('visibilitychange')
  assert.equal(app.chatNav.readingBookmarks[sess.id].scrollTop, 18350)
  assert.equal(app.chatNav.readingBookmarks[sess.id].percent, 64)

  // 5. Cold hydration completes -> full 30 turns loaded (scrollHeight=20000, replyTop=17700, replyBottom=19800)
  hydrating = false
  app.layout.scrollHeight = 20000
  app.layout.userTop = 17600
  app.layout.replyTop = 17700
  app.layout.replyBottom = 19800
  app.chatNav.restoreChatScrollImmediate(app.box, 18350, sess.id)
  assert.equal(app.box.scrollTop, 17700 + 650, 'post-hydration restore hits 0px drift (18350)')
})

test('Scenario 10: Fallback fromBottom restore survives prepended turns without reply bounds + localStorage round-trip preserves metadata', () => {
  // Prepended turns increased scrollHeight from 20000 -> 22500 without replyTop available
  const restored = resolveBookmarkRestoreScrollTop(
    { scrollTop: 12000, scrollHeight: 20000, clientHeight: 700, fromBottom: 7300 },
    { scrollHeight: 22500, clientHeight: 700 },
  )
  assert.equal(restored, 14500, 'fromBottom fallback compensates +2500px prepended above viewport')

  // Storage round-trip preserves contentSig, replyOffsetTop, fromBottom, progressScope & enforces 7d auto / 30d manual TTL
  const storage = createMemStorage()
  const t0 = 1_700_000_000_000
  saveReadingBookmarks({
    's-auto': {
      mode: 'auto',
      scrollTop: 18350,
      scrollHeight: 20000,
      clientHeight: 700,
      percent: 64,
      contentSig: 'rev:30:60:idle:conclusion::1699999940',
      replyOffsetTop: -80,
      fromBottom: 950,
      progressScope: 'reply',
      updatedAt: t0,
    },
    's-manual': {
      mode: 'manual',
      scrollTop: 400,
      scrollHeight: 3000,
      clientHeight: 700,
      percent: 37,
      fromBottom: 1900,
      progressScope: 'chat',
      updatedAt: t0,
    },
  }, storage, t0)

  const reloaded = loadReadingBookmarks(storage, t0 + 10_000)
  assert.equal(reloaded['s-auto'].contentSig, 'rev:30:60:idle:conclusion::1699999940')
  assert.equal(reloaded['s-auto'].replyOffsetTop, -80)
  assert.equal(reloaded['s-auto'].fromBottom, 950)
  assert.equal(reloaded['s-auto'].progressScope, 'reply')
  assert.equal(reloaded['s-manual'].fromBottom, 1900)

  // After 8 days: auto expired, manual still present
  const after8d = loadReadingBookmarks(storage, t0 + 8 * 24 * 60 * 60 * 1000)
  assert.equal(after8d['s-auto'], undefined)
  assert.equal(after8d['s-manual'].mode, 'manual')
})

test('Scenario 11: Single-owner scrollMode transitions cleanly across all chat interactions and scrollToChatBottom never marks running chat completed', () => {
  const clock = { t: 1_700_000_000_000 }
  const idleSess = {
    id: 's-idle',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '状态机测试',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true,
    sessionRev: '10:20:idle:conclusion:',
    lastConclusionAt: clock.t - 5_000,
    updatedAt: clock.t - 5_000,
    lastPreview: '长结论',
    transcript: [],
    timeLabel: '刚刚',
  }
  const runSess = {
    ...idleSess,
    id: 's-run',
    status: 'running',
    turnState: 'running',
    hasUnreadConclusion: false,
    sessionRev: '11:22:running:running:',
  }
  const app = createRichAppHarness({ sessions: [idleSess, runSess], clock })

  // 1. Open idle session -> anchor_latest_turn
  app.chatNav.openChat(idleSess.id)
  assert.equal(app.chatNav.getScrollMode(), 'anchor_latest_turn')
  assert.equal(app.chatNav.getChatPinnedToBottom(), false)

  // 2. Touch immediately transfers ownership -> user_free
  app.fireBox('touchstart', { touches: [{ clientY: 400 }] })
  assert.equal(app.chatNav.getScrollMode(), 'user_free')
  assert.equal(app.chatNav.isAnchorLatestReplyPending(idleSess.id), false)
  app.fireBox('touchend')

  // 3. Reanchor -> anchor_latest_turn
  app.chatNav.reanchorLatestTurn(idleSess.id)
  assert.equal(app.chatNav.getScrollMode(), 'anchor_latest_turn')

  // 4. Tap scrollToChatBottom -> follow_bottom + marks idle session completed
  app.chatNav.scrollToChatBottom()
  assert.equal(app.chatNav.getScrollMode(), 'follow_bottom')
  assert.equal(app.chatNav.getChatPinnedToBottom(), true)
  assert.ok(app.chatNav.completedReadingSigs[idleSess.id])

  // 5. Open running session -> follow_bottom, scrollToChatBottom MUST NOT mark running session completed
  app.chatNav.openChat(runSess.id)
  assert.equal(app.chatNav.getScrollMode(), 'follow_bottom')
  app.chatNav.scrollToChatBottom()
  assert.equal(app.chatNav.completedReadingSigs[runSess.id], undefined, 'running session must never be stamped completed')

  // 6. Close chat -> user_free
  app.chatNav.rawCloseChat()
  assert.equal(app.chatNav.getScrollMode(), 'user_free')
})

test('Scenario 12: Direct validity & metrics edge cases (clock skew tolerance, server unread flag, empty bounds)', () => {
  const t0 = 1_700_000_000_000
  const sess = {
    id: 's-edge',
    status: 'idle',
    hasUnreadConclusion: false,
    sessionRev: '5:9:idle:conclusion:',
    lastConclusionAt: t0 + 1_000, // Within 2s clock-skew tolerance of bookmark updatedAt
    updatedAt: t0 + 1_000,
  }
  const bm = {
    mode: 'auto',
    scrollTop: 400,
    scrollHeight: 3000,
    clientHeight: 700,
    percent: 35,
    contentSig: buildSessionReadingSig(sess),
    updatedAt: t0,
  }
  assert.equal(isAutoReadingBookmarkInvalidForSession(bm, sess), false, '1s clock skew must NOT self-expire fresh bookmark')

  // Server sessionReadState.unread=true invalidates stale auto bookmark even before local flag flips
  assert.equal(
    isAutoReadingBookmarkInvalidForSession(bm, sess, { sessionReadState: { 's-edge': { unread: true } } }),
    true,
  )

  // Activity >2s newer invalidates legacy auto bookmark even without contentSig
  const legacyBm = { mode: 'auto', scrollTop: 400, scrollHeight: 3000, clientHeight: 700, percent: 35, updatedAt: t0 }
  assert.equal(
    isAutoReadingBookmarkInvalidForSession(legacyBm, { ...sess, lastUserInputAt: t0 + 5_000 }),
    true,
  )

  // Effective bookmark returns null when invalid, and pruneStaleAutoReadingBookmarks returns true/false accurately
  const map = { 's-edge': legacyBm }
  assert.equal(getEffectiveReadingBookmark(map, { ...sess, lastUserInputAt: t0 + 5_000 }), null)
  assert.equal(pruneStaleAutoReadingBookmarks(map, [{ ...sess, lastUserInputAt: t0 + 5_000 }]), true)
  assert.equal(pruneStaleAutoReadingBookmarks(map, [{ ...sess, lastUserInputAt: t0 + 5_000 }]), false)

  // Zero-height container returns safe defaults without NaN
  const zero = computeReadingProgressMetrics({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 })
  assert.equal(zero.percent, 1)
  assert.equal(zero.reachedEnd, false)
  assert.equal(zero.isLongEnough, false)
})

test('Scenario 13: Real createSessionStore end-to-end pipeline — wire truncation -> cold hydration -> Turn 2 desktop continuation -> re-arm on fresh Turn 2 conclusion', () => {
  const clock = { t: 1_796_500_000_000 }
  const storage = createMemStorage()
  let activeSessionId = ''
  let chatOpen = false
  let hydrating = false

  const layout = {
    scrollHeight: 2400,
    clientHeight: 700,
    userTop: 200,
    replyTop: 300,
    replyBottom: 2300,
  }
  const box = {
    id: 'chatMessages',
    scrollTop: 0,
    get scrollHeight() { return layout.scrollHeight },
    get clientHeight() { return layout.clientHeight },
    style: {},
    dataset: {},
    addEventListener() {},
    getBoundingClientRect: () => ({ top: 100, bottom: 100 + layout.clientHeight }),
    querySelectorAll(sel) {
      if (sel === '.bubble.user') {
        return [{ getBoundingClientRect: () => ({ top: 100 + layout.userTop - box.scrollTop, bottom: 100 + layout.userTop + 80 - box.scrollTop }) }]
      }
      if (sel === '.bubble.assistant .md-body' || sel === '.bubble.assistant') {
        return [{ getBoundingClientRect: () => ({ top: 100 + layout.replyTop - box.scrollTop, bottom: 100 + layout.replyBottom - box.scrollTop }) }]
      }
      return []
    },
  }
  const elements = {
    chatMessages: box,
    chatFullscreen: {
      style: {},
      classList: {
        add(c) { if (c === 'open') chatOpen = true },
        remove(c) { if (c === 'open') chatOpen = false },
        contains(c) { return c === 'open' ? chatOpen : false },
      },
    },
    scrollBottomBtn: { style: { display: 'none' } },
    projectStrip: { innerHTML: '', children: [], scrollLeft: 0 },
    mainViewport: { innerHTML: '', scrollTop: 0, querySelector: () => null },
  }
  const documentRef = {
    visibilityState: 'visible',
    body: { classList: { add() {}, remove() {}, contains: () => false } },
    getElementById: id => elements[id] || null,
    addEventListener() {},
  }

  const store = createSessionStore({
    storage,
    now: () => clock.t,
    getActiveSessionId: () => activeSessionId,
    isChatStageCurrentlyOpen: () => chatOpen,
  })

  // Phase 1: Hub delivers a wire-truncated, already-read session (4 of 30 msgs on wire)
  store.setHubState({
    ok: true,
    hosts: [{
      hostId: 'mac-air',
      hostName: 'MacAir',
      online: true,
      activelyConnected: true,
      lastSeen: clock.t,
      bridgeState: {
        tasks: [{
          id: 'agy-ide:real-1',
          title: '真实流水线集成测试',
          cwd: '/Users/cc/app',
          status: 'idle',
          turnState: 'conclusion',
          sessionRev: '30:59:idle:conclusion:',
          lastConclusionAt: clock.t - 120_000,
          updatedAt: clock.t - 120_000,
          totalTranscriptCount: 30,
          wireTruncated: true,
          transcript: [
            { role: 'user', text: '第14轮问题', time: clock.t - 180_000 },
            { role: 'assistant', text: '第14轮回答', time: clock.t - 160_000 },
            { role: 'user', text: '第15轮问题', time: clock.t - 140_000 },
            { role: 'assistant', text: '第15轮截断版结论...', time: clock.t - 120_000 },
          ],
        }],
        approvals: [],
      },
    }],
    sessionReadState: {
      'agy-ide:real-1': { unread: false, at: clock.t - 60_000, sig: 'conclusion:30:第15轮截断版结论...' },
    },
  })

  let listRenderer = null
  const chatNav = createChatReadingAndNavController({
    getHubState: () => store.getHubState(),
    getActiveSessionId: () => activeSessionId,
    setActiveSession: sid => { activeSessionId = sid },
    seenMap: store.seenMap,
    seenSigMap: store.seenSigMap,
    expandedTranscriptBySession: store.expandedTranscriptBySession,
    findSessionGlobal: store.findSessionGlobal,
    getNormalizedSessions: store.getNormalizedSessions,
    isHydratingSession: () => hydrating,
    renderProjectStrip: s => listRenderer?.renderProjectStrip(s),
    renderSessionList: s => listRenderer?.renderSessionList(s),
    documentRef,
    windowRef: { innerWidth: 390 },
    storage,
    now: () => clock.t,
  })
  listRenderer = createSessionListRenderer({
    getHubState: () => store.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getReadingBookmarks: () => chatNav.readingBookmarks,
    getCompletedReadingSigs: () => chatNav.completedReadingSigs,
    reconcileReadingBookmarks: chatNav.reconcileReadingBookmarks,
    getNormalizedSessions: store.getNormalizedSessions,
    documentRef,
    windowRef: { innerWidth: 390 },
    storage,
    now: () => clock.t,
  })

  // Open already-read cold session -> hydrate 30 full messages via REAL store.expandedTranscriptBySession -> close without scrolling
  assert.ok(store.findSessionGlobal('agy-ide:real-1'), 'Phase 1 session must exist in real store')
  chatNav.openChat('agy-ide:real-1')
  chatNav.anchorChatToLatestReplyImmediate(box)
  store.expandedTranscriptBySession.set('agy-ide:real-1', {
    transcript: Array.from({ length: 30 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: i === 29 ? '## 完整第15轮长结论\n'.repeat(120) : `历史消息 #${i}`,
      time: clock.t - (30 - i) * 10_000,
    })),
    totalCount: 30,
    fetchedAt: clock.t,
  })
  layout.scrollHeight = 20000
  layout.userTop = 17600
  layout.replyTop = 17700
  layout.replyBottom = 19800
  chatNav.anchorChatToLatestReplyImmediate(box)
  chatNav.rawCloseChat()

  assert.equal(getReadingBookmark(chatNav.readingBookmarks, 'agy-ide:real-1'), null, 'real store hydration must NOT resurrect 待续读 on already-read chat')

  // Phase 2: Brand-new Turn 16 arrives as unread conclusion on server!
  clock.t += 60_000
  store.setHubState({
    ok: true,
    hosts: [{
      hostId: 'mac-air',
      hostName: 'MacAir',
      online: true,
      activelyConnected: true,
      lastSeen: clock.t,
      bridgeState: {
        tasks: [{
          id: 'agy-ide:real-1',
          title: '真实流水线集成测试',
          cwd: '/Users/cc/app',
          status: 'idle',
          turnState: 'conclusion',
          sessionRev: '32:63:idle:conclusion:',
          lastUserInputAt: clock.t - 20_000,
          lastConclusionAt: clock.t - 2_000,
          updatedAt: clock.t - 2_000,
          totalTranscriptCount: 32,
          transcript: [
            { role: 'user', text: '第16轮新问题', time: clock.t - 20_000 },
            { role: 'assistant', text: '第16轮三屏长报告', time: clock.t - 2_000 },
          ],
        }],
        approvals: [],
      },
    }],
    sessionReadState: {
      'agy-ide:real-1': { unread: true, at: clock.t - 2_000 },
    },
  })

  // Open fresh Turn 16 -> leave mid-read -> MUST capture auto 待续读 28%!
  chatNav.openChat('agy-ide:real-1')
  chatNav.anchorChatToLatestReplyImmediate(box)
  chatNav.rawCloseChat()
  const turn16Bm = getReadingBookmark(chatNav.readingBookmarks, 'agy-ide:real-1')
  assert.ok(turn16Bm && turn16Bm.mode === 'auto', 'fresh Turn 16 left mid-read MUST arm auto 待续读')
  assert.equal(turn16Bm.percent, 28)

  // Phase 3: Desktop starts Turn 17 (`status: 'running'`) -> list render immediately clears Turn 16's auto 待续读!
  clock.t += 30_000
  store.setHubState({
    ok: true,
    hosts: [{
      hostId: 'mac-air',
      hostName: 'MacAir',
      online: true,
      activelyConnected: true,
      lastSeen: clock.t,
      bridgeState: {
        tasks: [{
          id: 'agy-ide:real-1',
          title: '真实流水线集成测试',
          cwd: '/Users/cc/app',
          status: 'running',
          turnState: 'running',
          sessionRev: '33:64:running:running:',
          lastUserInputAt: clock.t - 1_000,
          updatedAt: clock.t,
          totalTranscriptCount: 33,
          transcript: [{ role: 'user', text: '电脑端继续追问', time: clock.t - 1_000 }],
        }],
        approvals: [],
      },
    }],
    sessionReadState: {},
  })
  listRenderer.renderProjectStrip()
  listRenderer.renderSessionList()
  assert.equal(getReadingBookmark(chatNav.readingBookmarks, 'agy-ide:real-1'), null, 'Turn 17 running on desktop must immediately clear Turn 16 auto 待续读')
  assert.doesNotMatch(elements.mainViewport.innerHTML, /待续读/)
  assert.match(elements.mainViewport.innerHTML, /● 运行中/)
})

test('Scenario 14: Approval jump from mid-read 30-turn reply shows accurate reply % on return banner and restores exact replyOffsetTop', () => {
  const clock = { t: 1_700_000_000_000 }
  const longSess = {
    id: 's-read-a',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '长篇分析报告',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true,
    sessionRev: '40:80:idle:conclusion:',
    lastConclusionAt: clock.t - 5_000,
    updatedAt: clock.t - 5_000,
    lastPreview: '分析报告正文',
    transcript: [],
    timeLabel: '刚刚',
  }
  const approvalSess = {
    id: 's-app-b',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '审批部署',
    project: 'ops',
    status: 'approval',
    turnState: 'approval',
    approvalObj: { code: 'APP-42', title: '执行上线脚本' },
    hasUnreadConclusion: false,
    sessionRev: '8:15:approval:approval:APP-42',
    updatedAt: clock.t,
    lastPreview: '等待批准',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({
    sessions: [longSess, approvalSess],
    clock,
    layout: {
      scrollHeight: 20000,
      clientHeight: 700,
      userTop: 17600,
      replyTop: 17700,
      replyBottom: 19800,
      hasUserBubble: true,
      hasReplyBounds: true,
    },
  })

  // Open longSess, read 600px into the 2100px latest reply (scrollTop = 18100 -> viewportBottom 18800 -> 52% of reply, NOT 94%!)
  app.chatNav.openChat(longSess.id)
  longSess.hasUnreadConclusion = false
  app.box.scrollTop = 18100

  // Jump via inline approval bar to approvalSess
  app.chatNav.jumpToApprovalSession(approvalSess.id)
  assert.equal(app.chatNav.getScrollMode(), 'follow_bottom')
  app.chatNav.renderChatReturnBanner(approvalSess.id)
  const ctx = app.chatNav.getApprovalReturnCtx()
  assert.ok(ctx)
  assert.equal(ctx.fromPercent, 52, 'return banner must show latest-reply progress (52%), not 94% full-history percentage')
  assert.equal(ctx.fromReplyOffsetTop, 400)
  assert.match(app.elements.chatReturnBanner.innerHTML, /上次看到 52%/)

  // Approve settles -> return back to longSess even if older turns prepended (+3000px shift!)
  app.chatNav.markApprovalReturnSettledAndRender(approvalSess.id)
  app.layout.scrollHeight = 23000
  app.layout.replyTop = 20700
  app.layout.replyBottom = 22800
  app.chatNav.returnToInterruptedReading()
  assert.equal(app.chatNav.getScrollMode(), 'restore_bookmark')
  app.chatNav.restoreChatScrollImmediate(app.box, ctx.fromScrollTop, longSess.id)
  assert.equal(app.box.scrollTop, 20700 + 400, 'returning from approval lands on exact same paragraph after +3000px history shift')
})

test('Scenario 15: Sending a follow-up prompt mid-read clears 待续读 and closing while running never resurrects it', () => {
  const clock = { t: 1_700_000_000_000 }
  const sess = {
    id: 's-send-midread',
    hostId: 'h1',
    hostName: 'MacAir',
    hostOnline: true,
    harness: 'antigravity-ide',
    title: '边看边追问',
    project: 'core',
    status: 'idle',
    turnState: 'conclusion',
    hasUnreadConclusion: true,
    sessionRev: '12:24:idle:conclusion:',
    lastConclusionAt: clock.t - 5_000,
    updatedAt: clock.t - 5_000,
    lastPreview: '三屏回复',
    transcript: [],
    timeLabel: '刚刚',
  }
  const app = createRichAppHarness({ sessions: [sess], clock })

  // Leave mid-read -> arms auto 待续读
  app.chatNav.openChat(sess.id)
  sess.hasUnreadConclusion = false
  app.chatNav.anchorChatToLatestReplyImmediate(app.box)
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id)?.mode, 'auto')

  // Reopen, immediately send a prompt (mirrors chat-actions.js sendPromptToActiveSession flow)
  app.chatNav.openChat(sess.id)
  app.chatNav.markSessionCompletedNow(sess)
  delete app.chatNav.readingBookmarks[sess.id]
  app.chatNav.clearPendingRestoreScroll(sess.id)
  app.chatNav.setChatPinnedToBottom(true)
  sess.status = 'running'
  sess.turnState = 'running'

  // User scrolls up slightly and closes chat while running -> ZERO 待续读 resurrected
  app.box.scrollTop = 17000
  app.chatNav.rawCloseChat()
  assert.equal(getReadingBookmark(app.chatNav.readingBookmarks, sess.id), null)
})
