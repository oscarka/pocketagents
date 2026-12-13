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
    trackOverlay = () => { },
    dismissOverlay = (_k, fn) => fn?.(),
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

  const readingBookmarks = isDemoMode ? {} : loadReadingBookmarks();
  const completedReadingSigs = isDemoMode ? {} : loadCompletedReadingSigs();
  let approvalReturnCtx = null;
  let lastClosedReadingSnapshot = null;
  const pendingRestoreScrollBySession = new Map();

  let chatPaintSyncTimer = null;
  let chatPinnedToBottom = true;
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
  // When opening an idle/finished session (no active approval or reading bookmark), keep the viewport
  // anchored at the START of the latest user turn (`.bubble.user`, fallback latest AI reply) until user interacts.
  let anchorLatestReplySessionId = '';
  const USER_SCROLL_SETTLE_MS = 360;
  const LATEST_REPLY_ANCHOR_OFFSET_PX = 16;

  function isChatUserScrolling() {
    return chatUserTouchActive || now() - lastUserScrollActivityAt < USER_SCROLL_SETTLE_MS;
  }

  function isAnchorLatestReplyPending(sessionId = getActiveSessionId()) {
    const sid = String(sessionId || '');
    return Boolean(sid) && anchorLatestReplySessionId === sid;
  }

  function clearAnchorLatestReply() {
    anchorLatestReplySessionId = '';
  }

  function reanchorLatestTurn(sessionId = getActiveSessionId()) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    pendingRestoreScrollBySession.delete(sid);
    anchorLatestReplySessionId = sid;
    chatPinnedToBottom = false;
  }

  function persistReadingBookmarks() {
    if (isDemoMode) return;
    saveReadingBookmarks(readingBookmarks);
  }

  function persistCompletedReadingSigs() {
    if (isDemoMode) return;
    saveCompletedReadingSigs(completedReadingSigs);
  }

  function markSessionCompletedNow(sessionOrId) {
    const sess = typeof sessionOrId === 'string'
      ? findSessionGlobal(sessionOrId)?.session
      : sessionOrId;
    if (!sess || !sess.id) return false;
    const sig = buildSessionReadingSig(sess);
    if (!sig) return false;
    if (markSessionReadingCompleted(completedReadingSigs, sess.id, sig)) {
      persistCompletedReadingSigs();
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

  function snapshotCurrentChatMetrics() {
    const box = documentRef?.getElementById('chatMessages');
    if (!box || !isChatStageCurrentlyOpen()) {
      return { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
    }
    return {
      scrollTop: Math.max(0, Math.round(box.scrollTop || 0)),
      scrollHeight: Math.max(0, Math.round(box.scrollHeight || 0)),
      clientHeight: Math.max(0, Math.round(box.clientHeight || 0)),
    };
  }

  function captureLeavingSessionReadingState(sessionId, metricsArg = null) {
    const sid = String(sessionId || '').trim();
    if (!sid) return null;
    const metrics = metricsArg || snapshotCurrentChatMetrics();
    const found = findSessionGlobal(sid);
    const contentSig = found?.session ? buildSessionReadingSig(found.session) : '';
    const alreadyCompleted = Boolean(contentSig && isSessionReadingCompleted(completedReadingSigs, sid, contentSig));
    const res = captureReadingLeaveState(readingBookmarks, sid, metrics, { alreadyCompleted });
    if (res.changed) {
      persistReadingBookmarks();
    }
    if (res.reachedBottom && found?.session) {
      markSessionCompletedNow(found.session);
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
        at: now(),
      };
    }
    return { metrics, title, res };
  }

  function renderChatReturnBanner(currentSessionId = getActiveSessionId()) {
    const banner = documentRef?.getElementById('chatReturnBanner');
    if (!banner) return;
    const show = shouldShowApprovalReturnBanner(approvalReturnCtx, currentSessionId);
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
    approvalReturnCtx = null;
    renderChatReturnBanner('');
    openChat(targetId, { restoreScrollTop: restoreTop, fromReturnJump: true });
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

  function restoreChatScrollImmediate(boxEl, targetTop) {
    const box = boxEl || documentRef?.getElementById('chatMessages');
    if (!box) return;
    programmaticChatScrollUntil = now() + 220;
    const maxTop = Math.max(0, box.scrollHeight - box.clientHeight);
    const clamped = Math.max(0, Math.min(maxTop, Math.round(Number(targetTop) || 0)));
    box.scrollTop = clamped;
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
      return true;
    }
    programmaticChatScrollUntil = now() + 220;
    box.scrollTop = Math.max(0, Math.round(rawTop));
    lastChatScrollTop = box.scrollTop;
    lastKnownScrollHeight = box.scrollHeight;
    chatPinnedToBottom = false;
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
      if (scrollable && dist < 48 && !isAnchorLatestReplyPending(activeSessionId) && !isHydratingSession(activeSessionId)) {
        chatPinnedToBottom = true;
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
    if (chatScrollIdleTimer) clearTimeout(chatScrollIdleTimer);
    chatScrollIdleTimer = setTimeout(() => {
      chatScrollIdleTimer = null;
      flushDeferredChatRenderIfIdle();
    }, USER_SCROLL_SETTLE_MS + 40);
    if (typeof chatScrollIdleTimer?.unref === 'function') {
      chatScrollIdleTimer.unref();
    }
  }

  function scheduleChatPaintAndScrollSync(targetSessionId) {
    const flushOnce = () => {
      if (getActiveSessionId() !== targetSessionId) return;
      const box = documentRef?.getElementById('chatMessages');
      if (!box) return;
      if (chatTouchDownAt > 0 || isChatUserScrolling()) return;
      if (pendingRestoreScrollBySession.has(targetSessionId)) {
        restoreChatScrollImmediate(box, pendingRestoreScrollBySession.get(targetSessionId));
        return;
      }
      if (isAnchorLatestReplyPending(targetSessionId)) {
        anchorChatToLatestReplyImmediate(box);
        return;
      }
      if (!chatPinnedToBottom) return;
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
        pendingRestoreScrollBySession.delete(targetSessionId);
      }
    }, 265);
    if (typeof chatPaintSyncTimer?.unref === 'function') {
      chatPaintSyncTimer.unref();
    }
  }

  function openChat(sessionId, opts = {}) {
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
          toSessionId: found.session.id,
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
          toSessionId: found.session.id,
        });
      }
    }
    if (approvalReturnCtx && found.session.id === approvalReturnCtx.fromSessionId) {
      approvalReturnCtx = null;
    }

    setActiveSession(found.session.id, found.session.hostId);
    const activeSessionId = found.session.id;
    const isRunningOrApprovalOpen = found.session.status === 'running' || found.session.status === 'approval';
    const srvReadForOpen = getHubState()?.sessionReadState?.[activeSessionId];
    const hadUnreadOrActiveBeforeOpen = Boolean(
      found.session.hasUnreadConclusion
      || found.session.isUnreadInterrupted
      || isRunningOrApprovalOpen
      || srvReadForOpen?.unread
      || getReadingBookmark(readingBookmarks, activeSessionId)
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
    const chatEl = documentRef?.getElementById('chatFullscreen');
    if (chatEl) {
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

    const hasFreshUnreadConclusion = Boolean(found.session.hasUnreadConclusion || srvReadForOpen?.unread);
    let restoreTop = null;
    if (typeof opts.restoreScrollTop === 'number' && opts.restoreScrollTop >= 0) {
      restoreTop = opts.restoreScrollTop;
    } else if (!opts.fromApprovalJump && !isRunningOrApprovalOpen) {
      const savedBm = getReadingBookmark(readingBookmarks, found.session.id);
      if (savedBm) {
        if (savedBm.mode === 'auto' && hasFreshUnreadConclusion) {
          // A fresh unread conclusion supersedes an older auto bookmark so opening lands cleanly on the new turn.
          if (clearAutoReadingBookmark(readingBookmarks, found.session.id)) {
            persistReadingBookmarks();
          }
        } else if (savedBm.scrollHeight > 0 && savedBm.scrollHeight - savedBm.scrollTop - savedBm.clientHeight >= 100) {
          restoreTop = savedBm.scrollTop;
        }
      }
    }
    if (restoreTop !== null) {
      pendingRestoreScrollBySession.set(found.session.id, restoreTop);
      chatPinnedToBottom = false;
      anchorLatestReplySessionId = '';
    } else {
      pendingRestoreScrollBySession.delete(found.session.id);
      // For idle/finished sessions (both fresh conclusions and already-read chats), anchor to the start
      // of the latest user turn (`.bubble.user`) instead of jumping blindly to the bottom.
      // Running sessions and pending approvals keep pinning to bottom for live output / action buttons.
      const shouldAnchorLatestTurn = Boolean(
        !opts.fromApprovalJump
        && !isRunningOrApprovalOpen
      );
      anchorLatestReplySessionId = shouldAnchorLatestTurn ? found.session.id : '';
      chatPinnedToBottom = !shouldAnchorLatestTurn;
    }

    invalidateChatKey();
    renderActiveChatStage(found);
    scheduleChatPaintAndScrollSync(found.session.id);
    if (!opts.fromPushSync) {
      try { maybeRefreshStateOnChatOpen(found.session); } catch { }
    }
    if (
      (
        found.session._wireTruncated ||
        found.session._historyTextTruncated ||
        isLikelyTruncatedReplyText(found.session.transcript)
      ) &&
      !expandedTranscriptBySession.has(found.session.id)
    ) {
      void hydrateColdSessionTranscript(found.session.hostId, found.session.id, found.session.sessionRev || '');
    }
    const box = documentRef?.getElementById('chatMessages');
    if (box && box.scrollHeight - box.scrollTop - box.clientHeight >= 120) {
      setScrollBottomVisible(true);
    }
    if (!isDesktopSplitLayout()) {
      trackOverlay('chat', rawCloseChat);
      maybeShowSwipeHint();
    }
    const nextSessions = getNormalizedSessions();
    renderProjectStrip(nextSessions);
    renderSessionList(nextSessions);
    try {
      if (windowRef?.__dshVoiceByokStt?.isStreaming?.()) {
        windowRef.__dshVoiceByokStt.prewarm?.();
      }
    } catch { }
  }

  function rawCloseChat() {
    const activeSessionId = getActiveSessionId();
    if (activeSessionId) {
      captureLeavingSessionReadingState(activeSessionId);
    }
    anchorLatestReplySessionId = '';
    stopVoiceInput();
    try { windowRef?.__dshVoiceByokStt?.releaseWarmMic?.(); } catch { }
    stopAssistantSpeech();
    teardownMediaElementsIn(documentRef?.getElementById?.('chatMessages'));
    artifactsExpandedSessionIds.clear();
    filesExpandedSessionIds.clear();
    documentRef?.getElementById('chatFullscreen')?.classList.remove('open');
    documentRef?.body?.classList?.remove('mobile-chat-open');
    setScrollBottomVisible(false);
    const nextSessions = getNormalizedSessions();
    renderProjectStrip(nextSessions);
    renderSessionList(nextSessions);
    getTriageCtrl()?.onStateUpdated?.();
  }

  function closeMobileChat() {
    dismissOverlay('chat', rawCloseChat);
  }

  function closeMobileFile() {
    closeSheet('inChatFileSheet');
    documentRef?.body?.classList?.remove('mobile-file-open');
  }

  function scrollToChatBottom() {
    chatPinnedToBottom = true;
    anchorLatestReplySessionId = '';
    const activeSessionId = getActiveSessionId();
    if (activeSessionId) {
      pendingRestoreScrollBySession.delete(activeSessionId);
      markSessionCompletedNow(activeSessionId);
      if (clearAutoReadingBookmark(readingBookmarks, activeSessionId)) {
        persistReadingBookmarks();
        const nextSessions = getNormalizedSessions();
        renderProjectStrip(nextSessions);
        renderSessionList(nextSessions);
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
    let nearBottomCompletedKey = '';
    const distToBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight;
    const cancelProgrammaticScrollTargets = () => {
      anchorLatestReplySessionId = '';
      const activeSessionId = getActiveSessionId();
      if (activeSessionId) {
        pendingRestoreScrollBySession.delete(activeSessionId);
      }
    };
    const releaseAutoFollowForUser = () => {
      // The user grabbed the chat: stop auto-anchoring / bookmark-restore / bottom-following right away.
      cancelProgrammaticScrollTargets();
      if (distToBottom() > 2) {
        chatPinnedToBottom = false;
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
          if (dy > 24) chatPinnedToBottom = false;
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
      const dist = distToBottom();
      const activeSessionId = getActiveSessionId();
      const movedUp = box.scrollTop < lastChatScrollTop - 1;
      const scrollable = box.scrollHeight > box.clientHeight + 60;
      const userDriven = chatUserTouchActive || t - lastUserScrollActivityAt < USER_SCROLL_SETTLE_MS;
      if (userDriven) {
        // Chain iOS momentum scrolling so it still counts as the user's own scroll.
        lastUserScrollActivityAt = t;
        scheduleChatScrollIdleFlush();
      }
      if (userDriven && movedUp) {
        nearBottomCompletedKey = '';
        lastUserUpwardGestureAt = t;
        cancelProgrammaticScrollTargets();
        if (dist >= 8) {
          chatPinnedToBottom = false;
          setScrollBottomVisible(dist >= 96);
        }
      } else if (dist < 48) {
        if (scrollable && !isAnchorLatestReplyPending(activeSessionId) && !isHydratingSession(activeSessionId)) {
          chatPinnedToBottom = true;
        }
        setScrollBottomVisible(false);
        if (t >= programmaticChatScrollUntil && activeSessionId) {
          const nextNearBottomKey = `${activeSessionId}:${box.scrollHeight}`;
          if (nearBottomCompletedKey !== nextNearBottomKey) {
            nearBottomCompletedKey = nextNearBottomKey;
            markSessionCompletedNow(activeSessionId);
            if (clearAutoReadingBookmark(readingBookmarks, activeSessionId)) {
              persistReadingBookmarks();
              const nextSessions = getNormalizedSessions();
              renderProjectStrip(nextSessions);
              renderSessionList(nextSessions);
            }
          }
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
        chatPinnedToBottom = false;
        setScrollBottomVisible(true);
      } else if (dist >= 48) {
        nearBottomCompletedKey = '';
      }
      lastChatScrollTop = box.scrollTop;
      lastKnownScrollHeight = box.scrollHeight;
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
      if (chatPinnedToBottom) pinChatToBottomImmediate(box);
    };

    box.addEventListener('load', evt => {
      const prevSh = lastKnownScrollHeight;
      const activeSessionId = getActiveSessionId();
      const willAutoFollow =
        !(chatTouchDownAt > 0 || isChatUserScrolling()) &&
        !(activeSessionId && pendingRestoreScrollBySession.has(activeSessionId)) &&
        (isAnchorLatestReplyPending(activeSessionId) || chatPinnedToBottom);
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
    getApprovalReturnCtx: () => approvalReturnCtx,
    getChatPinnedToBottom: () => chatPinnedToBottom,
    setChatPinnedToBottom: v => {
      chatPinnedToBottom = Boolean(v);
      if (chatPinnedToBottom) {
        anchorLatestReplySessionId = '';
        const sid = getActiveSessionId();
        if (sid) pendingRestoreScrollBySession.delete(sid);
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
