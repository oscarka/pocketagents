import { esc } from '../utils/format.ts';
import { applyLangToDom } from '../utils/i18n.js';
import { stripRedundantProjectPrefix } from '../utils/session-labels.js';
import { isLikelyTruncatedReplyText } from '../state/transcript-merge.js';
import { teardownMediaElementsIn } from '../utils/hlsPlayer.js';
import {
  buildSessionReadingSig,
  loadReadingBookmarks,
  saveReadingBookmarks,
  loadCompletedReadingSigs,
  saveCompletedReadingSigs,
  isSessionReadingCompleted,
  markSessionReadingCompleted,
  getReadingBookmark,
  getEffectiveReadingBookmark,
  pruneStaleAutoReadingBookmarks,
  resolveBookmarkRestoreScrollTop,
  captureReadingLeaveState,
  clearAutoReadingBookmark,
  createApprovalReturnContext,
  markApprovalReturnSettled,
  shouldShowApprovalReturnBanner,
} from '../utils/readingBookmarks.js';

export function createChatReadingAndNavController(deps = {}) {
  const {
    isDemoMode = false,
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    setActiveSession = () => { },
    getLangPref = () => 'zh',
    getTriageCtrl = () => null,
    seenMap = {},
    seenSigMap = {},
    expandedTranscriptBySession = new Map(),
    artifactsExpandedSessionIds = new Set(),
    filesExpandedSessionIds = new Set(),
    isHydratingSession = () => false,
    maybeRefreshStateOnChatOpen = () => { },
    findSessionGlobal = () => null,
    getNormalizedSessions = () => [],
    syncSessionReadToServer = () => { },
    clearHomeScreenAppBadge = () => { },
    invalidateChatKey = () => { },
    renderActiveChatStage = () => { },
    hydrateColdSessionTranscript = async () => { },
    renderProjectStrip = () => { },
    renderSessionList = () => { },
    isListUserScrolling = () => false,
    freezeListForExitTransition = () => { },
    deferListRenderWhileScrolling = fn => { if (typeof fn === 'function') fn(); },
    trackOverlay = () => { },
    dismissOverlay = (_k, fn) => fn?.(),
    onBeforeCloseChat = () => { },
    onAfterCloseChat = () => { },
    onUserNavigate = () => { },
    closeSheet = () => { },
    maybeShowSwipeHint = () => { },
    stopVoiceInput = () => { },
    stopAssistantSpeech = () => { },
    showToast = () => { },
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    now = () => Date.now(),
  } = deps;

  const readingBookmarks = isDemoMode ? {} : loadReadingBookmarks(storage, now());
  const completedReadingSigs = isDemoMode ? {} : loadCompletedReadingSigs(storage, now());
  let approvalReturnCtx = null;
  let lastClosedReadingSnapshot = null;
  const pendingRestoreScrollBySession = new Map();
  const pendingRestoreMetaBySession = new Map();

  let chatPaintSyncTimer = null;
  let chatDormantTimer = null;
  let chatDomReleaseTimer = null;
  let readingPersistTimer = null;
  let readingBookmarksDirty = false;
  let completedReadingDirty = false;
  // Single-owner scroll state machine — at most ONE mode controls #chatMessages scrollTop:
  //   'follow_bottom'      — live running/approval output or user pinned at bottom
  //   'anchor_latest_turn' — idle/finished chat anchored at latest .bubble.user start until user interacts
  //   'restore_bookmark'   — restoring saved reading bookmark / approval-return position
  //   'user_free'          — user took manual control via touch/wheel/keyboard
  let scrollMode = 'follow_bottom';
  let scrollModeSessionId = '';
  let programmaticChatScrollUntil = 0;
  let lastUserUpwardGestureAt = 0;
  let lastChatScrollTop = 0;
  let lastKnownScrollHeight = 0;
  let chatTouchDownAt = 0;
  let pendingChatRenderAfterTouch = false;
  // Real finger / wheel scroll tracking: any user gesture immediately takes control away from auto-follow,
  // and re-renders are deferred until the scroll (incl. iOS momentum) settles so the page never jumps mid-read.
  let chatUserTouchActive = false;
  let lastUserScrollActivityAt = 0;
  let chatScrollIdleTimer = null;
  let nearBottomCompletedKey = '';
  let cachedReplyBounds = { sessionId: '', scrollHeight: -1, bounds: null };
  const USER_SCROLL_SETTLE_MS = 360;
  const LATEST_REPLY_ANCHOR_OFFSET_PX = 16;

  function invalidateReplyBoundsCache() {
    cachedReplyBounds = { sessionId: '', scrollHeight: -1, bounds: null };
    nearBottomCompletedKey = '';
  }

  function getCachedLatestReplyBounds(box, sessionId = getActiveSessionId(), knownScrollHeight = -1) {
    const sid = String(sessionId || '');
    const sh = knownScrollHeight >= 0 ? knownScrollHeight : (Number(box?.scrollHeight) || 0);
    if (
      cachedReplyBounds.sessionId === sid &&
      cachedReplyBounds.scrollHeight === sh &&
      sh > 0
    ) {
      return cachedReplyBounds.bounds;
    }
    const bounds = measureLatestReplyBounds(box);
    cachedReplyBounds = { sessionId: sid, scrollHeight: sh, bounds };
    return bounds;
  }

  function clearPendingRestoreScroll(sessionId = getActiveSessionId()) {
    const sid = String(sessionId || '').trim();
    if (sid) {
      pendingRestoreScrollBySession.delete(sid);
      pendingRestoreMetaBySession.delete(sid);
      if (scrollMode === 'restore_bookmark' && (!scrollModeSessionId || scrollModeSessionId === sid)) {
        scrollMode = 'user_free';
      }
    }
  }

  function setScrollMode(nextMode, sessionId = getActiveSessionId(), restoreSpec = null) {
    const sid = String(sessionId || '').trim();
    scrollMode = nextMode;
    scrollModeSessionId = sid;
    if (nextMode === 'restore_bookmark' && sid && restoreSpec && typeof restoreSpec.scrollTop === 'number') {
      pendingRestoreScrollBySession.set(sid, restoreSpec.scrollTop);
      if (restoreSpec.meta && typeof restoreSpec.meta === 'object') {
        pendingRestoreMetaBySession.set(sid, restoreSpec.meta);
      } else {
        pendingRestoreMetaBySession.delete(sid);
      }
    } else if (sid) {
      pendingRestoreScrollBySession.delete(sid);
      pendingRestoreMetaBySession.delete(sid);
    }
  }

  function isChatUserScrolling() {
    return chatUserTouchActive || now() - lastUserScrollActivityAt < USER_SCROLL_SETTLE_MS;
  }

  function isAnchorLatestReplyPending(sessionId = getActiveSessionId()) {
    const sid = String(sessionId || '').trim();
    return Boolean(sid) && scrollMode === 'anchor_latest_turn' && scrollModeSessionId === sid;
  }

  function clearAnchorLatestReply() {
    if (scrollMode === 'anchor_latest_turn') {
      scrollMode = 'user_free';
    }
  }

  function reanchorLatestTurn(sessionId = getActiveSessionId()) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    setScrollMode('anchor_latest_turn', sid);
  }

  function flushDeferredReadingPersist() {
    if (readingPersistTimer) {
      clearTimeout(readingPersistTimer);
      readingPersistTimer = null;
    }
    if (isDemoMode) {
      readingBookmarksDirty = false;
      completedReadingDirty = false;
      return;
    }
    if (readingBookmarksDirty) {
      readingBookmarksDirty = false;
      saveReadingBookmarks(readingBookmarks, storage, now());
    }
    if (completedReadingDirty) {
      completedReadingDirty = false;
      saveCompletedReadingSigs(completedReadingSigs, storage, now());
    }
  }

  function scheduleDeferredReadingPersist(delayMs = 750) {
    if (isDemoMode) return;
    if (!windowRef || typeof windowRef.requestAnimationFrame !== 'function') {
      flushDeferredReadingPersist();
      return;
    }
    if (readingPersistTimer) return;
    const setT = windowRef.setTimeout || setTimeout;
    readingPersistTimer = setT(() => {
      readingPersistTimer = null;
      if (isListUserScrolling()) {
        scheduleDeferredReadingPersist(700);
        return;
      }
      flushDeferredReadingPersist();
    }, delayMs);
    if (typeof readingPersistTimer?.unref === 'function') {
      readingPersistTimer.unref();
    }
  }

  if (windowRef && typeof windowRef.addEventListener === 'function') {
    windowRef.addEventListener('pagehide', () => {
      if (readingBookmarksDirty || completedReadingDirty) flushDeferredReadingPersist();
    });
  }

  function persistReadingBookmarks({ deferred = false } = {}) {
    if (isDemoMode) return;
    if (deferred) {
      readingBookmarksDirty = true;
      scheduleDeferredReadingPersist();
      return;
    }
    readingBookmarksDirty = false;
    saveReadingBookmarks(readingBookmarks, storage, now());
  }

  function persistCompletedReadingSigs({ deferred = false } = {}) {
    if (isDemoMode) return;
    if (deferred) {
      completedReadingDirty = true;
      scheduleDeferredReadingPersist();
      return;
    }
    completedReadingDirty = false;
    saveCompletedReadingSigs(completedReadingSigs, storage, now());
  }

  function reconcileReadingBookmarks(sessions = []) {
    const sessionReadState = getHubState()?.sessionReadState || null;
    const changed = pruneStaleAutoReadingBookmarks(readingBookmarks, sessions, {
      completedMap: completedReadingSigs,
      sessionReadState,
    });
    if (changed) {
      persistReadingBookmarks({ deferred: true });
    }
    return changed;
  }

  function markSessionCompletedNow(sessionOrId, { deferred = false } = {}) {
    const sess = typeof sessionOrId === 'string'
      ? findSessionGlobal(sessionOrId)?.session
      : sessionOrId;
    if (!sess || !sess.id) return false;
    const sig = buildSessionReadingSig(sess);
    if (!sig) return false;
    if (markSessionReadingCompleted(completedReadingSigs, sess.id, sig)) {
      persistCompletedReadingSigs({ deferred });
      return true;
    }
    return false;
  }

  function isDesktopSplitLayout() {
    return (
      Boolean(windowRef) &&
      windowRef.innerWidth >= 769 &&
      Boolean(documentRef?.body?.classList?.contains('DesktopSplitMode'))
    );
  }

  function isChatStageCurrentlyOpen() {
    const chatEl = documentRef?.getElementById('chatFullscreen');
    return Boolean(chatEl?.classList?.contains('open') || isDesktopSplitLayout());
  }

  function measureLatestReplyBounds(box) {
    if (!box || typeof box.querySelectorAll !== 'function' || typeof box.getBoundingClientRect !== 'function') {
      return null;
    }
    const boxRect = box.getBoundingClientRect();
    if (!boxRect || !Number.isFinite(boxRect.top)) return null;
    const bodies = box.querySelectorAll('.bubble.assistant .md-body');
    let targetEl = bodies && bodies.length ? bodies[bodies.length - 1] : null;
    if (!targetEl) {
      const assistants = box.querySelectorAll('.bubble.assistant');
      targetEl = assistants && assistants.length ? assistants[assistants.length - 1] : null;
    }
    if (!targetEl || typeof targetEl.getBoundingClientRect !== 'function') return null;
    const rect = targetEl.getBoundingClientRect();
    if (!rect || !Number.isFinite(rect.top)) return null;
    const bottomPx = Number.isFinite(rect.bottom)
      ? rect.bottom
      : (Number.isFinite(rect.height) ? rect.top + rect.height : NaN);
    if (!Number.isFinite(bottomPx) || bottomPx <= rect.top + 16) return null;
    const st = Number(box.scrollTop) || 0;
    const replyTop = Math.max(0, Math.round(st + (rect.top - boxRect.top)));
    const replyBottom = Math.max(replyTop, Math.round(st + (bottomPx - boxRect.top)));
    return { replyTop, replyBottom };
  }

  function snapshotCurrentChatMetrics() {
    const box = documentRef?.getElementById('chatMessages');
    if (!box || !isChatStageCurrentlyOpen()) {
      return { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
    }
    const bounds = measureLatestReplyBounds(box);
    return {
      scrollTop: Math.max(0, Math.round(box.scrollTop || 0)),
      scrollHeight: Math.max(0, Math.round(box.scrollHeight || 0)),
      clientHeight: Math.max(0, Math.round(box.clientHeight || 0)),
      ...(bounds ? { replyTop: bounds.replyTop, replyBottom: bounds.replyBottom } : {}),
    };
  }

  function captureLeavingSessionReadingState(sessionId, metricsArg = null) {
    const sid = String(sessionId || '').trim();
    if (!sid) return null;
    const metrics = metricsArg || snapshotCurrentChatMetrics();
    const found = findSessionGlobal(sid);
    const sessionStatus = found?.session?.status || '';
    const hydratingNow = Boolean(isHydratingSession(sid));
    const contentSig = found?.session ? buildSessionReadingSig(found.session) : '';
    const alreadyCompleted = Boolean(contentSig && isSessionReadingCompleted(completedReadingSigs, sid, contentSig));
    const res = captureReadingLeaveState(readingBookmarks, sid, metrics, {
      now: now(),
      alreadyCompleted,
      contentSig,
      sessionStatus,
      isHydrating: hydratingNow,
    });
    if (res.changed) {
      persistReadingBookmarks({ deferred: true });
    }
    if (
      res.reachedBottom &&
      found?.session &&
      !hydratingNow &&
      sessionStatus !== 'running' &&
      sessionStatus !== 'approval'
    ) {
      markSessionCompletedNow(found.session, { deferred: true });
    }
    const title = found?.session
      ? stripRedundantProjectPrefix(found.session.title, found.session.project)
      : '刚才的会话';
    if (metrics.clientHeight > 0 && metrics.scrollHeight > 0) {
      lastClosedReadingSnapshot = {
        sessionId: sid,
        title: title || '刚才的会话',
        scrollTop: metrics.scrollTop,
        scrollHeight: metrics.scrollHeight,
        clientHeight: metrics.clientHeight,
        ...(Number.isFinite(metrics.replyTop) ? { replyTop: metrics.replyTop } : {}),
        ...(Number.isFinite(metrics.replyBottom) ? { replyBottom: metrics.replyBottom } : {}),
        at: now(),
      };
    }
    return { metrics, title, res };
  }

  function renderChatReturnBanner(currentSessionId = getActiveSessionId()) {
    const banner = documentRef?.getElementById('chatReturnBanner');
    if (!banner) return;
    const show = shouldShowApprovalReturnBanner(approvalReturnCtx, currentSessionId, now());
    if (!show || !approvalReturnCtx) {
      banner.style.display = 'none';
      banner.dataset.returnSig = '';
      banner.classList.remove('settled');
      return;
    }
    const settled = Boolean(approvalReturnCtx.approvalSettled);
    const titleText = String(approvalReturnCtx.fromTitle || '刚才的会话').trim();
    const pctText = approvalReturnCtx.fromPercent > 0 && approvalReturnCtx.fromPercent < 98
      ? `（上次看到 ${approvalReturnCtx.fromPercent}%）`
      : '';
    const html = `
      <div class="chat-return-left" onclick="returnToInterruptedReading()">
        <span class="chat-return-icon">${settled ? '✅' : '📖'}</span>
        <span class="chat-return-text">${settled ? '审批已提交 · 回到刚才在看的' : '刚才在看'}「${esc(titleText)}」${esc(pctText)}</span>
      </div>
      <div class="chat-return-actions">
        <button type="button" class="chat-return-btn ${settled ? 'settled' : ''}" onclick="returnToInterruptedReading()">↩ ${settled ? '立即返回' : '返回原位'}</button>
        <button type="button" class="chat-return-dismiss" title="关闭提示" aria-label="关闭提示" onclick="dismissApprovalReturnBanner()">✕</button>
      </div>
    `;
    banner.classList.toggle('settled', settled);
    banner.style.display = 'flex';
    const langPref = getLangPref();
    const sig = `${langPref}:${settled ? 1 : 0}:${approvalReturnCtx.fromSessionId}:${approvalReturnCtx.fromPercent}:${titleText}`;
    if (banner.dataset.returnSig !== sig) {
      banner.dataset.returnSig = sig;
      banner.innerHTML = html;
      if (langPref === 'en') applyLangToDom(banner, langPref);
    }
  }

  function markApprovalReturnSettledAndRender(targetSessionId) {
    if (approvalReturnCtx) {
      approvalReturnCtx = markApprovalReturnSettled(approvalReturnCtx, targetSessionId);
      renderChatReturnBanner(getActiveSessionId());
    }
  }

  function jumpToApprovalSession(targetSessionId) {
    const targetId = String(targetSessionId || '').trim();
    if (!targetId) return;
    openChat(targetId, { fromApprovalJump: true });
  }

  function returnToInterruptedReading() {
    const ctx = approvalReturnCtx;
    if (!ctx || !ctx.fromSessionId) {
      dismissApprovalReturnBanner();
      return;
    }
    const targetId = ctx.fromSessionId;
    const targetTitle = ctx.fromTitle || '刚才的会话';
    const restoreTop = Math.max(0, Number(ctx.fromScrollTop) || 0);
    const restoreMeta = ctx.fromScrollHeight > 0 && ctx.fromClientHeight > 0
      ? {
        scrollTop: restoreTop,
        scrollHeight: ctx.fromScrollHeight,
        clientHeight: ctx.fromClientHeight,
        ...(Number.isFinite(ctx.fromReplyOffsetTop) ? { replyOffsetTop: ctx.fromReplyOffsetTop } : {}),
        fromBottom: Math.max(0, Math.round(ctx.fromScrollHeight - restoreTop - ctx.fromClientHeight)),
      }
      : null;
    approvalReturnCtx = null;
    renderChatReturnBanner('');
    openChat(targetId, { restoreScrollTop: restoreTop, restoreMeta, fromReturnJump: true });
    showToast(`↩ 已回到「${targetTitle.slice(0, 18)}」上次阅读位置`);
  }

  function dismissApprovalReturnBanner() {
    approvalReturnCtx = null;
    renderChatReturnBanner('');
  }

  function setScrollBottomVisible(visible) {
    const btn = documentRef?.getElementById('scrollBottomBtn');
    if (!btn) return;
    const chatOpen = isChatStageCurrentlyOpen();
    const nextDisplay = visible && chatOpen ? 'flex' : 'none';
    if (btn.style.display !== nextDisplay) {
      btn.style.display = nextDisplay;
    }
  }

  function pinChatToBottomImmediate(boxEl = null) {
    const box = boxEl || documentRef?.getElementById('chatMessages');
    if (!box) return;
    programmaticChatScrollUntil = now() + 150;
    const maxTop = Math.max(0, box.scrollHeight - box.clientHeight);
    box.scrollTop = maxTop;
    if (maxTop > 1) {
      box.scrollTop = maxTop - 1;
      box.scrollTop = maxTop;
    } else if (box.style) {
      box.style.transform = 'translateZ(0.01px)';
      void box.offsetHeight;
      box.style.transform = 'translateZ(0)';
    }
    lastChatScrollTop = box.scrollTop;
    lastKnownScrollHeight = box.scrollHeight;
    setScrollBottomVisible(false);
  }

  function restoreChatScrollImmediate(boxEl, targetTop, sessionIdArg = '') {
    const box = boxEl || documentRef?.getElementById('chatMessages');
    if (!box) return;
    programmaticChatScrollUntil = now() + 220;
    const sid = String(sessionIdArg || getActiveSessionId() || '').trim();
    const savedMeta = sid ? pendingRestoreMetaBySession.get(sid) : null;
    const bounds = measureLatestReplyBounds(box);
    const targetInput = savedMeta && Number(savedMeta.scrollTop) === Number(targetTop)
      ? savedMeta
      : targetTop;
    const resolvedTop = resolveBookmarkRestoreScrollTop(targetInput, {
      scrollHeight: box.scrollHeight,
      clientHeight: box.clientHeight,
      ...(bounds ? { replyTop: bounds.replyTop } : {}),
    });
    box.scrollTop = resolvedTop;
    lastChatScrollTop = box.scrollTop;
    lastKnownScrollHeight = box.scrollHeight;
    const remaining = box.scrollHeight - box.scrollTop - box.clientHeight;
    setScrollBottomVisible(remaining >= 96);
  }

  /**
   * Scroll so the start of the latest user turn (`.bubble.user`, i.e. "我说的开始")
   * sits near the top of the viewport, followed naturally by the AI's reply.
   * Falls back to `.bubble.assistant .md-body` / `.bubble.assistant` when no user bubble exists.
   * If the whole latest turn already fits on screen, simply show the bottom.
   */
  function anchorChatToLatestReplyImmediate(boxEl = null) {
    const box = boxEl || documentRef?.getElementById('chatMessages');
    if (!box) return false;
    const queryAll = sel => (typeof box.querySelectorAll === 'function' ? box.querySelectorAll(sel) : []);
    const userBubbles = queryAll('.bubble.user');
    let target = userBubbles && userBubbles.length ? userBubbles[userBubbles.length - 1] : null;
    if (!target) {
      const bodies = queryAll('.bubble.assistant .md-body');
      target = bodies && bodies.length ? bodies[bodies.length - 1] : null;
    }
    if (!target) {
      const assistants = queryAll('.bubble.assistant');
      target = assistants && assistants.length ? assistants[assistants.length - 1] : null;
    }
    if (!target || typeof target.getBoundingClientRect !== 'function' || typeof box.getBoundingClientRect !== 'function') {
      pinChatToBottomImmediate(box);
      return false;
    }
    const boxRect = box.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const rawTop = (box.scrollTop || 0) + (targetRect.top - boxRect.top) - LATEST_REPLY_ANCHOR_OFFSET_PX;
    const maxTop = Math.max(0, box.scrollHeight - box.clientHeight);
    if (rawTop >= maxTop - 2) {
      pinChatToBottomImmediate(box);
      const activeId = getActiveSessionId();
      if (activeId && !isHydratingSession(activeId)) {
        const curSess = findSessionGlobal(activeId)?.session;
        if (curSess && curSess.status !== 'running' && curSess.status !== 'approval') {
          markSessionCompletedNow(curSess);
          if (clearAutoReadingBookmark(readingBookmarks, activeId)) {
            persistReadingBookmarks();
          }
        }
      }
      return true;
    }
    programmaticChatScrollUntil = now() + 220;
    box.scrollTop = Math.max(0, Math.round(rawTop));
    lastChatScrollTop = box.scrollTop;
    lastKnownScrollHeight = box.scrollHeight;
    if (scrollMode === 'follow_bottom') {
      scrollMode = 'anchor_latest_turn';
    }
    setScrollBottomVisible(true);
    return true;
  }

  function flushDeferredChatRenderIfIdle() {
    if (isChatUserScrolling()) {
      scheduleChatScrollIdleFlush();
      return;
    }
    const box = documentRef?.getElementById('chatMessages');
    if (box) {
      const activeSessionId = getActiveSessionId();
      const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
      const scrollable = box.scrollHeight > box.clientHeight + 60;
      if (
        scrollable &&
        dist < 48 &&
        !isAnchorLatestReplyPending(activeSessionId) &&
        !pendingRestoreScrollBySession.has(activeSessionId) &&
        !isHydratingSession(activeSessionId)
      ) {
        setScrollMode('follow_bottom', activeSessionId);
        setScrollBottomVisible(false);
      }
      lastKnownScrollHeight = box.scrollHeight;
    }
    if (pendingChatRenderAfterTouch && getActiveSessionId() && chatTouchDownAt === 0) {
      pendingChatRenderAfterTouch = false;
      renderActiveChatStage();
    }
  }

  function scheduleChatScrollIdleFlush() {
    if (chatScrollIdleTimer) return;
    const armTimer = delayMs => {
      chatScrollIdleTimer = setTimeout(() => {
        chatScrollIdleTimer = null;
        if (chatUserTouchActive) {
          armTimer(USER_SCROLL_SETTLE_MS + 40);
          return;
        }
        const elapsed = now() - lastUserScrollActivityAt;
        const remaining = USER_SCROLL_SETTLE_MS + 40 - elapsed;
        if (remaining > 20) {
          armTimer(remaining);
          return;
        }
        flushDeferredChatRenderIfIdle();
      }, Math.max(40, delayMs));
      if (typeof chatScrollIdleTimer?.unref === 'function') {
        chatScrollIdleTimer.unref();
      }
    };
    armTimer(USER_SCROLL_SETTLE_MS + 40);
  }

  function scheduleChatPaintAndScrollSync(targetSessionId) {
    const flushOnce = () => {
      if (getActiveSessionId() !== targetSessionId) return;
      const box = documentRef?.getElementById('chatMessages');
      if (!box) return;
      if (chatTouchDownAt > 0 || isChatUserScrolling()) return;
      if (pendingRestoreScrollBySession.has(targetSessionId)) {
        restoreChatScrollImmediate(box, pendingRestoreScrollBySession.get(targetSessionId), targetSessionId);
        return;
      }
      if (isAnchorLatestReplyPending(targetSessionId)) {
        anchorChatToLatestReplyImmediate(box);
        return;
      }
      if (scrollMode !== 'follow_bottom') return;
      pinChatToBottomImmediate(box);
    };
    const raf = windowRef?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
    if (raf) {
      raf(() => {
        flushOnce();
        raf(flushOnce);
      });
    }
    if (chatPaintSyncTimer) clearTimeout(chatPaintSyncTimer);
    chatPaintSyncTimer = setTimeout(() => {
      chatPaintSyncTimer = null;
      flushOnce();
      if (!isHydratingSession(targetSessionId)) {
        clearPendingRestoreScroll(targetSessionId);
      }
    }, 265);
    if (typeof chatPaintSyncTimer?.unref === 'function') {
      chatPaintSyncTimer.unref();
    }
  }

  function openChat(sessionId, opts = {}) {
    if (chatDomReleaseTimer) {
      clearTimeout(chatDomReleaseTimer);
      chatDomReleaseTimer = null;
    }
    if (!opts.fromPushSync) {
      try { onUserNavigate(); } catch { }
    }
    const found = findSessionGlobal(sessionId);
    if (!found) return;
    const prevSessionId = getActiveSessionId();
    const wasChatOpen = isChatStageCurrentlyOpen();
    if (wasChatOpen && prevSessionId && prevSessionId !== found.session.id) {
      const left = captureLeavingSessionReadingState(prevSessionId);
      if (
        !opts.fromReturnJump
        && (opts.fromApprovalJump || found.session.status === 'approval')
      ) {
        approvalReturnCtx = createApprovalReturnContext({
          fromSessionId: prevSessionId,
          fromTitle: left?.title || '刚才的会话',
          fromScrollTop: left?.metrics?.scrollTop || 0,
          fromScrollHeight: left?.metrics?.scrollHeight || 0,
          fromClientHeight: left?.metrics?.clientHeight || 0,
          fromReplyTop: left?.metrics?.replyTop,
          fromReplyBottom: left?.metrics?.replyBottom,
          toSessionId: found.session.id,
          now: now(),
        });
      }
    } else if (
      !wasChatOpen
      && !opts.fromReturnJump
      && found.session.status === 'approval'
      && lastClosedReadingSnapshot
      && lastClosedReadingSnapshot.sessionId !== found.session.id
      && now() - (lastClosedReadingSnapshot.at || 0) < 120_000
    ) {
      const snapBm = getReadingBookmark(readingBookmarks, lastClosedReadingSnapshot.sessionId);
      if (snapBm || (lastClosedReadingSnapshot.scrollHeight - lastClosedReadingSnapshot.scrollTop - lastClosedReadingSnapshot.clientHeight >= 140)) {
        approvalReturnCtx = createApprovalReturnContext({
          fromSessionId: lastClosedReadingSnapshot.sessionId,
          fromTitle: lastClosedReadingSnapshot.title,
          fromScrollTop: lastClosedReadingSnapshot.scrollTop,
          fromScrollHeight: lastClosedReadingSnapshot.scrollHeight,
          fromClientHeight: lastClosedReadingSnapshot.clientHeight,
          fromReplyTop: lastClosedReadingSnapshot.replyTop,
          fromReplyBottom: lastClosedReadingSnapshot.replyBottom,
          toSessionId: found.session.id,
          now: now(),
        });
      }
    }
    if (approvalReturnCtx && found.session.id === approvalReturnCtx.fromSessionId) {
      approvalReturnCtx = null;
    }

    setActiveSession(found.session.id, found.session.hostId);
    const activeSessionId = found.session.id;
    const isRunningOrApprovalOpen = found.session.status === 'running' || found.session.status === 'approval';
    const sessionReadState = getHubState()?.sessionReadState || null;
    const srvReadForOpen = sessionReadState?.[activeSessionId];
    const rawSavedBm = getReadingBookmark(readingBookmarks, activeSessionId);
    const effectiveBm = getEffectiveReadingBookmark(readingBookmarks, found.session, {
      completedMap: completedReadingSigs,
      sessionReadState,
    });
    // Single-source-of-truth purge: if an auto bookmark was superseded (running / approval / new conclusion / desktop reply),
    // clear it right away instead of keeping stale local state around.
    if (rawSavedBm?.mode === 'auto' && (!effectiveBm || opts.fromApprovalJump || isRunningOrApprovalOpen)) {
      if (clearAutoReadingBookmark(readingBookmarks, activeSessionId)) {
        persistReadingBookmarks();
      }
    }
    const hadUnreadOrActiveBeforeOpen = Boolean(
      found.session.hasUnreadConclusion
      || found.session.isUnreadInterrupted
      || isRunningOrApprovalOpen
      || srvReadForOpen?.unread
      || effectiveBm
    );
    if (!hadUnreadOrActiveBeforeOpen) {
      markSessionCompletedNow(found.session);
    }
    const shouldMarkSessionReadOnOpen = !isRunningOrApprovalOpen
      || Boolean(found.session.hasUnreadConclusion || found.session.isUnreadInterrupted || srvReadForOpen?.unread);
    if (shouldMarkSessionReadOnOpen) {
      const readTs = Math.max(
        found.session.updatedAt || 0,
        found.session.lastConclusionAt || 0,
        now()
      );
      seenMap[activeSessionId] = readTs;
      if (found.session.turnState === 'conclusion' && found.session.conclusionSig) {
        seenSigMap[activeSessionId] = found.session.conclusionSig;
      }
      if (!isDemoMode) {
        try {
          storage?.setItem('dsh_seen_v4', JSON.stringify(seenMap));
          storage?.setItem('dsh_seen_sig_v1', JSON.stringify(seenSigMap));
        } catch { }
      }
      syncSessionReadToServer(
        activeSessionId,
        found.session.turnState === 'conclusion' ? (found.session.conclusionSig || '') : '',
        readTs
      );
    }
    clearHomeScreenAppBadge();
    if (chatDormantTimer) {
      clearTimeout(chatDormantTimer);
      chatDormantTimer = null;
    }
    if (chatDomReleaseTimer) {
      clearTimeout(chatDomReleaseTimer);
      chatDomReleaseTimer = null;
    }
    const chatEl = documentRef?.getElementById('chatFullscreen');
    if (chatEl) {
      if (chatEl.classList?.contains?.('chat-dormant')) {
        chatEl.classList.remove('chat-dormant');
        // Force a single targeted frame on chatEl so slide-in transition still animates from translateX(100%)
        void chatEl.offsetWidth;
      }
      chatEl.style.transition = '';
      chatEl.style.transform = '';
      chatEl.style.willChange = '';
      chatEl.style.boxShadow = '';
      chatEl.classList.add('open');
    }
    if (!isDesktopSplitLayout()) {
      documentRef?.body?.classList?.add('mobile-chat-open');
    } else {
      documentRef?.body?.classList?.remove('mobile-chat-open');
    }
    artifactsExpandedSessionIds.delete(found.session.id);
    filesExpandedSessionIds.delete(found.session.id);

    let restoreTop = null;
    let restoreMeta = null;
    if (typeof opts.restoreScrollTop === 'number' && opts.restoreScrollTop >= 0) {
      restoreTop = opts.restoreScrollTop;
      if (opts.restoreMeta && typeof opts.restoreMeta === 'object') {
        restoreMeta = opts.restoreMeta;
      }
    } else if (!opts.fromApprovalJump && !isRunningOrApprovalOpen && effectiveBm) {
      const hasSavedRelative =
        effectiveBm.replyOffsetTop !== null &&
        effectiveBm.replyOffsetTop !== undefined &&
        Number.isFinite(Number(effectiveBm.replyOffsetTop));
      const hasSavedUnreadBelow =
        effectiveBm.scrollHeight > 0 &&
        effectiveBm.scrollHeight - effectiveBm.scrollTop - effectiveBm.clientHeight >= 100;
      if (hasSavedUnreadBelow || (effectiveBm.mode === 'auto' && hasSavedRelative)) {
        restoreTop = effectiveBm.scrollTop;
        restoreMeta = {
          scrollTop: effectiveBm.scrollTop,
          scrollHeight: effectiveBm.scrollHeight,
          clientHeight: effectiveBm.clientHeight,
          ...(hasSavedRelative ? { replyOffsetTop: Number(effectiveBm.replyOffsetTop) } : {}),
          ...(Number.isFinite(Number(effectiveBm.fromBottom)) ? { fromBottom: Number(effectiveBm.fromBottom) } : {}),
        };
      }
    }
    if (restoreTop !== null) {
      setScrollMode('restore_bookmark', found.session.id, { scrollTop: restoreTop, meta: restoreMeta });
    } else {
      // For idle/finished sessions (both fresh conclusions and already-read chats), anchor to the start
      // of the latest user turn (`.bubble.user`) instead of jumping blindly to the bottom.
      // Running sessions and pending approvals keep pinning to bottom for live output / action buttons.
      const shouldAnchorLatestTurn = Boolean(
        !opts.fromApprovalJump
        && !isRunningOrApprovalOpen
      );
      setScrollMode(shouldAnchorLatestTurn ? 'anchor_latest_turn' : 'follow_bottom', found.session.id);
    }

    invalidateReplyBoundsCache();
    invalidateChatKey();
    renderActiveChatStage(found);
    scheduleChatPaintAndScrollSync(found.session.id);
    if (!opts.fromPushSync) {
      try { maybeRefreshStateOnChatOpen(found.session); } catch { }
    }
    const needsImmediateLatestHydration = Boolean(
      found.session._wireTruncated ||
      isLikelyTruncatedReplyText(found.session.transcript)
    );
    const needsHistoryOnlyHydration = Boolean(
      !needsImmediateLatestHydration &&
      found.session._historyTextTruncated
    );
    const isApprovalFocusOpen = Boolean(
      opts.fromApprovalJump ||
      found.session.status === 'approval' ||
      found.session.approvalObj
    );
    if (
      (needsImmediateLatestHydration || needsHistoryOnlyHydration) &&
      !expandedTranscriptBySession.has(found.session.id)
    ) {
      if (isApprovalFocusOpen && needsHistoryOnlyHydration) {
        // When opening an approval whose latest reply is already intact, defer non-urgent
        // earlier-turn history hydration by 900ms so approval state & action buttons get priority bandwidth.
        const targetSid = found.session.id;
        const targetHostId = found.session.hostId;
        const targetRev = found.session.sessionRev || '';
        setTimeout(() => {
          if (getActiveSessionId() === targetSid && !expandedTranscriptBySession.has(targetSid)) {
            void hydrateColdSessionTranscript(targetHostId, targetSid, targetRev);
          }
        }, 900);
      } else {
        void hydrateColdSessionTranscript(found.session.hostId, found.session.id, found.session.sessionRev || '');
      }
    }
    const box = documentRef?.getElementById('chatMessages');
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight >= 120) {
      setScrollBottomVisible(true);
    }
    if (!isDesktopSplitLayout()) {
      if (!opts.skipOverlayTrack) {
        trackOverlay('chat', rawCloseChat);
      }
      maybeShowSwipeHint();
    }
    if (isDesktopSplitLayout()) {
      const nextSessions = getNormalizedSessions();
      renderProjectStrip(nextSessions);
      renderSessionList(nextSessions);
    } else {
      // Mobile fullscreen chat covers the list; let list renderer clear its keys without running O(N) normalization.
      renderProjectStrip();
      renderSessionList();
    }
    try {
      if (windowRef?.__dshVoiceByokStt?.isStreaming?.()) {
        windowRef.__dshVoiceByokStt.prewarm?.();
      }
    } catch { }
  }

  function rawCloseChat() {
    try { onUserNavigate(); } catch { }
    try { onBeforeCloseChat?.(); } catch { }
    if (chatPaintSyncTimer) {
      clearTimeout(chatPaintSyncTimer);
      chatPaintSyncTimer = null;
    }
    if (chatScrollIdleTimer) {
      clearTimeout(chatScrollIdleTimer);
      chatScrollIdleTimer = null;
    }
    chatUserTouchActive = false;
    lastUserScrollActivityAt = 0;
    chatTouchDownAt = 0;
    pendingChatRenderAfterTouch = false;
    const activeSessionId = getActiveSessionId();
    if (activeSessionId) {
      captureLeavingSessionReadingState(activeSessionId);
      clearPendingRestoreScroll(activeSessionId);
    }
    invalidateReplyBoundsCache();
    invalidateChatKey({ resetDom: true });
    setScrollMode('user_free', '');
    stopVoiceInput();
    try { windowRef?.__dshVoiceByokStt?.releaseWarmMic?.(); } catch { }
    stopAssistantSpeech();
    teardownMediaElementsIn(documentRef?.getElementById?.('chatMessages'));
    artifactsExpandedSessionIds.clear();
    filesExpandedSessionIds.clear();
    // Reconcile the session list BEFORE removing `.open` (while `#chatFullscreen` still covers the
    // viewport prior to the first slide-out paint frame), so rows NEVER jump 300ms later right
    // underneath the user's thumb! Then freeze incoming SSE list mutations during the 240ms slide-out.
    documentRef?.body?.classList?.remove('mobile-chat-open');
    setScrollBottomVisible(false);
    const hasExistingMobileList = Boolean(
      !isDesktopSplitLayout() &&
      windowRef &&
      typeof windowRef.requestAnimationFrame === 'function' &&
      documentRef?.getElementById?.('mainViewport')?.querySelector?.('.session-list')
    );
    const nextSessions = getNormalizedSessions();
    renderProjectStrip(nextSessions);
    renderSessionList(nextSessions);
    getTriageCtrl()?.onStateUpdated?.();
    documentRef?.getElementById('chatFullscreen')?.classList.remove('open');
    if (hasExistingMobileList) {
      freezeListForExitTransition(290);
    }
    // Step 1: Put `#chatFullscreen` into `display: none` (`chat-dormant`) right after the 240ms
    // slide-out completes (260ms) EVEN if the user has already started scrolling `#mainViewport`.
    // Because `#chatFullscreen` is `position: absolute; visibility: hidden; transform: translateX(100%)`,
    // toggling `display: none` causes zero list layout shift while immediately releasing `.chat-messages`
    // (`transform: translateZ(0)`) GPU layers and tens of MB of decoded image bitmaps on iOS!
    // Step 2: Keep heavy `box.innerHTML = ''` DOM teardown deferred until idle and staggered past
    // the 600ms post-scroll `renderAll()` window so DOM teardown never collides with list rendering.
    if (chatDormantTimer) {
      clearTimeout(chatDormantTimer);
      chatDormantTimer = null;
    }
    if (chatDomReleaseTimer) {
      clearTimeout(chatDomReleaseTimer);
      chatDomReleaseTimer = null;
    }
    if (!isDesktopSplitLayout()) {
      const setT = windowRef?.setTimeout || setTimeout;
      chatDormantTimer = setT(() => {
        chatDormantTimer = null;
        if (isChatStageCurrentlyOpen()) return;
        const chatEl = documentRef?.getElementById?.('chatFullscreen');
        if (chatEl && !chatEl.classList?.contains?.('open')) {
          chatEl.classList?.add?.('chat-dormant');
        }
      }, 260);
      if (typeof chatDormantTimer?.unref === 'function') {
        chatDormantTimer.unref();
      }
      const scheduleChatDomRelease = delayMs => {
        chatDomReleaseTimer = setT(() => {
          chatDomReleaseTimer = null;
          if (isChatStageCurrentlyOpen()) return;
          if (isListUserScrolling()) {
            scheduleChatDomRelease(950);
            return;
          }
          const chatEl = documentRef?.getElementById?.('chatFullscreen');
          if (chatEl && !chatEl.classList?.contains?.('open')) {
            chatEl.classList?.add?.('chat-dormant');
          }
          const box = documentRef?.getElementById?.('chatMessages');
          if (box && box.innerHTML) {
            teardownMediaElementsIn(box);
            box.innerHTML = '';
          }
        }, delayMs);
        if (typeof chatDomReleaseTimer?.unref === 'function') {
          chatDomReleaseTimer.unref();
        }
      };
      scheduleChatDomRelease(420);
    }
    try { onAfterCloseChat?.({ sessionId: activeSessionId }); } catch { }
  }

  function closeMobileChat() {
    dismissOverlay('chat', rawCloseChat);
  }

  function closeMobileFile() {
    closeSheet('inChatFileSheet');
    documentRef?.body?.classList?.remove('mobile-file-open');
  }

  function scrollToChatBottom() {
    const activeSessionId = getActiveSessionId();
    setScrollMode('follow_bottom', activeSessionId);
    if (activeSessionId) {
      const curSess = findSessionGlobal(activeSessionId)?.session;
      if (curSess && curSess.status !== 'running' && curSess.status !== 'approval') {
        markSessionCompletedNow(curSess);
      }
      if (clearAutoReadingBookmark(readingBookmarks, activeSessionId)) {
        persistReadingBookmarks();
        if (isDesktopSplitLayout() || !documentRef?.body?.classList?.contains?.('mobile-chat-open')) {
          const nextSessions = getNormalizedSessions();
          renderProjectStrip(nextSessions);
          renderSessionList(nextSessions);
        } else {
          renderProjectStrip();
          renderSessionList();
        }
      }
    }
    const box = documentRef?.getElementById('chatMessages');
    if (box) {
      programmaticChatScrollUntil = now() + 450;
      if (typeof box.scrollTo === 'function') {
        box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      } else {
        box.scrollTop = box.scrollHeight;
      }
      lastChatScrollTop = box.scrollTop;
    }
    setScrollBottomVisible(false);
  }

  function setupChatScrollWatcher() {
    const box = documentRef?.getElementById('chatMessages');
    if (!box) return;
    let gestureStartY = 0;
    const distToBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight;
    const cancelProgrammaticScrollTargets = () => {
      const activeSessionId = getActiveSessionId();
      if (scrollMode === 'anchor_latest_turn' || scrollMode === 'restore_bookmark') {
        scrollMode = 'user_free';
      }
      if (activeSessionId) {
        pendingRestoreScrollBySession.delete(activeSessionId);
        pendingRestoreMetaBySession.delete(activeSessionId);
      }
    };
    const releaseAutoFollowForUser = () => {
      // The user grabbed the chat: stop auto-anchoring / bookmark-restore / bottom-following right away.
      cancelProgrammaticScrollTargets();
      if (distToBottom() > 2 && scrollMode === 'follow_bottom') {
        scrollMode = 'user_free';
      }
    };

    box.addEventListener('touchstart', e => {
      chatUserTouchActive = true;
      lastUserScrollActivityAt = now();
      cancelProgrammaticScrollTargets();
      if (e.touches && e.touches.length === 1) {
        gestureStartY = e.touches[0].clientY;
      }
    }, { passive: true });
    box.addEventListener('touchmove', e => {
      lastUserScrollActivityAt = now();
      if (e.touches && e.touches.length === 1) {
        const dy = e.touches[0].clientY - gestureStartY;
        if (dy > 8) {
          lastUserUpwardGestureAt = now();
          releaseAutoFollowForUser();
          if (dy > 24 && scrollMode === 'follow_bottom') scrollMode = 'user_free';
        }
      }
    }, { passive: true });
    const onTouchEnd = () => {
      chatUserTouchActive = false;
      lastUserScrollActivityAt = now();
      scheduleChatScrollIdleFlush();
    };
    box.addEventListener('touchend', onTouchEnd, { passive: true });
    box.addEventListener('touchcancel', onTouchEnd, { passive: true });
    box.addEventListener('wheel', e => {
      lastUserScrollActivityAt = now();
      cancelProgrammaticScrollTargets();
      if (e.deltaY < -4) {
        lastUserUpwardGestureAt = now();
        releaseAutoFollowForUser();
      }
      scheduleChatScrollIdleFlush();
    }, { passive: true });
    box.addEventListener('pointerdown', e => {
      if (e?.pointerType === 'mouse' || e?.pointerType === 'pen') {
        lastUserScrollActivityAt = now();
        cancelProgrammaticScrollTargets();
        scheduleChatScrollIdleFlush();
      }
    }, { passive: true });
    documentRef?.addEventListener?.('keydown', e => {
      if (!isChatStageCurrentlyOpen()) return;
      const tag = String(e?.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e?.target?.isContentEditable) return;
      if (e?.key === 'PageUp' || e?.key === 'Home' || e?.key === 'ArrowUp') {
        lastUserScrollActivityAt = now();
        lastUserUpwardGestureAt = now();
        releaseAutoFollowForUser();
        scheduleChatScrollIdleFlush();
      } else if (e?.key === 'PageDown' || e?.key === 'End' || e?.key === 'ArrowDown' || e?.key === ' ') {
        lastUserScrollActivityAt = now();
        cancelProgrammaticScrollTargets();
        scheduleChatScrollIdleFlush();
      }
    });

    box.addEventListener('scroll', () => {
      const t = now();
      const curScrollTop = box.scrollTop;
      const curScrollHeight = box.scrollHeight;
      const curClientHeight = box.clientHeight;
      const dist = curScrollHeight - curScrollTop - curClientHeight;
      const activeSessionId = getActiveSessionId();
      const movedUp = curScrollTop < lastChatScrollTop - 1;
      const scrollable = curScrollHeight > curClientHeight + 60;
      const userDriven = chatUserTouchActive || t - lastUserScrollActivityAt < USER_SCROLL_SETTLE_MS;
      if (userDriven) {
        // Chain iOS momentum scrolling so it still counts as the user's own scroll.
        lastUserScrollActivityAt = t;
        scheduleChatScrollIdleFlush();
      }
      const nextNearBottomKey = `${activeSessionId}:${curScrollHeight}`;
      const markCompletedIfFinished = () => {
        if (!activeSessionId) return;
        if (t < programmaticChatScrollUntil) return;
        if (isHydratingSession(activeSessionId)) return;
        if (scrollMode === 'restore_bookmark' || pendingRestoreScrollBySession.has(activeSessionId)) return;
        if (nearBottomCompletedKey === nextNearBottomKey) return;
        const curSess = findSessionGlobal(activeSessionId)?.session;
        if (!curSess || curSess.status === 'running' || curSess.status === 'approval') return;
        nearBottomCompletedKey = nextNearBottomKey;
        markSessionCompletedNow(curSess);
        if (clearAutoReadingBookmark(readingBookmarks, activeSessionId)) {
          persistReadingBookmarks();
          if (isDesktopSplitLayout()) {
            const nextSessions = getNormalizedSessions();
            renderProjectStrip(nextSessions);
            renderSessionList(nextSessions);
          } else {
            renderProjectStrip();
            renderSessionList();
          }
        }
      };

      // Avoid synchronous querySelectorAll + getBoundingClientRect() on every 60-120Hz scroll frame:
      // only consult cached content-space replyBounds when scrolling down into the footer zone near the bottom.
      let reachedReplyTail = false;
      if (
        !movedUp &&
        userDriven &&
        dist >= 48 &&
        dist <= 1400 &&
        curClientHeight > 0 &&
        t >= programmaticChatScrollUntil &&
        nearBottomCompletedKey !== nextNearBottomKey
      ) {
        const replyBounds = getCachedLatestReplyBounds(box, activeSessionId, curScrollHeight);
        reachedReplyTail = Boolean(
          replyBounds &&
          (curScrollTop + curClientHeight) >= (replyBounds.replyBottom - 80)
        );
      }

      if (userDriven && movedUp) {
        nearBottomCompletedKey = '';
        lastUserUpwardGestureAt = t;
        cancelProgrammaticScrollTargets();
        if (dist >= 8) {
          if (scrollMode === 'follow_bottom') scrollMode = 'user_free';
          setScrollBottomVisible(dist >= 96);
        }
      } else if (dist < 48) {
        if (
          scrollable &&
          !isAnchorLatestReplyPending(activeSessionId) &&
          !pendingRestoreScrollBySession.has(activeSessionId) &&
          !isHydratingSession(activeSessionId)
        ) {
          setScrollMode('follow_bottom', activeSessionId);
        }
        setScrollBottomVisible(false);
        if (scrollable || (activeSessionId && nearBottomCompletedKey !== nextNearBottomKey && getCachedLatestReplyBounds(box, activeSessionId, curScrollHeight))) {
          markCompletedIfFinished();
        }
      } else if (reachedReplyTail) {
        markCompletedIfFinished();
        if (dist >= 96) {
          setScrollBottomVisible(true);
        }
      } else if (userDriven && dist >= 96) {
        nearBottomCompletedKey = '';
        setScrollBottomVisible(true);
      } else if (
        t >= programmaticChatScrollUntil &&
        t - lastUserUpwardGestureAt < 1600 &&
        movedUp &&
        dist >= 96
      ) {
        nearBottomCompletedKey = '';
        if (scrollMode === 'follow_bottom') scrollMode = 'user_free';
        setScrollBottomVisible(true);
      } else if (dist >= 48) {
        nearBottomCompletedKey = '';
      }
      lastChatScrollTop = curScrollTop;
      lastKnownScrollHeight = curScrollHeight;
    }, { passive: true });

    if (documentRef) {
      documentRef.addEventListener('visibilitychange', () => {
        const activeSessionId = getActiveSessionId();
        if (documentRef.visibilityState === 'hidden' && activeSessionId && isChatStageCurrentlyOpen()) {
          captureLeavingSessionReadingState(activeSessionId);
        }
      });
    }

    const autoFollowAfterLayoutChange = () => {
      if (chatTouchDownAt > 0 || isChatUserScrolling()) return;
      const activeSessionId = getActiveSessionId();
      if (activeSessionId && pendingRestoreScrollBySession.has(activeSessionId)) return;
      if (isAnchorLatestReplyPending(activeSessionId)) {
        anchorChatToLatestReplyImmediate(box);
        return;
      }
      if (scrollMode === 'follow_bottom') pinChatToBottomImmediate(box);
    };

    box.addEventListener('load', evt => {
      const prevSh = lastKnownScrollHeight;
      const activeSessionId = getActiveSessionId();
      const willAutoFollow =
        !(chatTouchDownAt > 0 || isChatUserScrolling()) &&
        !(activeSessionId && pendingRestoreScrollBySession.has(activeSessionId)) &&
        (isAnchorLatestReplyPending(activeSessionId) || scrollMode === 'follow_bottom');
      if (willAutoFollow) {
        autoFollowAfterLayoutChange();
        const raf = windowRef?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
        if (raf) {
          raf(autoFollowAfterLayoutChange);
        }
      } else if (
        prevSh > 0 &&
        box.scrollHeight > prevSh &&
        box.scrollTop > 0 &&
        evt?.target &&
        typeof evt.target.getBoundingClientRect === 'function' &&
        typeof box.getBoundingClientRect === 'function'
      ) {
        // Manual iOS Safari overflow-anchor: when an image above the viewport decodes and expands,
        // compensate scrollTop by the exact height delta so visible reading text stays stationary.
        const targetRect = evt.target.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        if (Number.isFinite(targetRect?.top) && Number.isFinite(boxRect?.top) && targetRect.top < boxRect.top + 8) {
          const delta = box.scrollHeight - prevSh;
          programmaticChatScrollUntil = now() + 120;
          box.scrollTop = Math.max(0, Math.round(box.scrollTop + delta));
          lastChatScrollTop = box.scrollTop;
        }
      }
      lastKnownScrollHeight = box.scrollHeight;
    }, true);

    box.addEventListener('dsh:chat-layout-settled', () => {
      invalidateReplyBoundsCache();
      autoFollowAfterLayoutChange();
      lastKnownScrollHeight = box.scrollHeight;
    });

    if (typeof ResizeObserver === 'function') {
      try {
        const ro = new ResizeObserver(() => {
          autoFollowAfterLayoutChange();
        });
        ro.observe(box);
      } catch { }
    }
  }

  return {
    readingBookmarks,
    completedReadingSigs,
    pendingRestoreScrollBySession,
    getScrollMode: () => scrollMode,
    reconcileReadingBookmarks,
    clearPendingRestoreScroll,
    invalidateReplyBoundsCache,
    getApprovalReturnCtx: () => approvalReturnCtx,
    getChatPinnedToBottom: () => scrollMode === 'follow_bottom',
    setChatPinnedToBottom: v => {
      const sid = getActiveSessionId();
      if (v) {
        setScrollMode('follow_bottom', sid);
      } else if (scrollMode === 'follow_bottom') {
        scrollMode = 'user_free';
      }
    },
    isChatUserScrolling,
    isAnchorLatestReplyPending,
    clearAnchorLatestReply,
    reanchorLatestTurn,
    anchorChatToLatestReplyImmediate,
    setProgrammaticChatScrollUntil: v => { programmaticChatScrollUntil = Number(v) || 0; },
    setLastChatScrollTop: v => {
      lastChatScrollTop = Number(v) || 0;
      const box = documentRef?.getElementById('chatMessages');
      if (box) lastKnownScrollHeight = box.scrollHeight || 0;
    },
    getChatTouchDownAt: () => chatTouchDownAt,
    setChatTouchDownAt: v => { chatTouchDownAt = Number(v) || 0; },
    getPendingChatRenderAfterTouch: () => pendingChatRenderAfterTouch,
    setPendingChatRenderAfterTouch: v => { pendingChatRenderAfterTouch = Boolean(v); },
    persistReadingBookmarks,
    persistCompletedReadingSigs,
    markSessionCompletedNow,
    isDesktopSplitLayout,
    isChatStageCurrentlyOpen,
    snapshotCurrentChatMetrics,
    captureLeavingSessionReadingState,
    renderChatReturnBanner,
    markApprovalReturnSettledAndRender,
    jumpToApprovalSession,
    returnToInterruptedReading,
    dismissApprovalReturnBanner,
    pinChatToBottomImmediate,
    restoreChatScrollImmediate,
    scheduleChatPaintAndScrollSync,
    openChat,
    rawCloseChat,
    closeMobileChat,
    closeMobileFile,
    scrollToChatBottom,
    setScrollBottomVisible,
    setupChatScrollWatcher,
  };
}
