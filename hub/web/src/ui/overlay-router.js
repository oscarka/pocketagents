import {
  isStandaloneApp,
  isIosDeviceForHint,
  isStandaloneForHint,
  shouldShowInstallHint,
} from '../utils/format.ts';
import {
  isWithinLeftSwipeBackZone,
  shouldDismissHorizontalSwipe,
  shouldDismissVerticalSwipe,
} from '../utils/gestures.ts';
import { applyLangToDom, translateZhStringToEn } from '../utils/i18n.js';

export function createOverlayRouter(deps = {}) {
  const {
    getLangPref = () => 'zh',
    getCurrentTab = () => 'chats',
    getActiveSessionId = () => '',
    getToken = () => '',
    getSettingsActiveSubpage = () => 'home',
    closeSettingsSubpage = () => {},
    clearDrawerChangedFiles = () => {},
    onCloseFileDrawer = () => {},
    stopVoiceInput = () => {},
    isDesktopSplitLayout = () => false,
    closeMobileChat = () => {},
    closeRelayStage = () => {},
    getChatTouchDownAt = () => 0,
    setChatTouchDownAt = () => {},
    getPendingChatRenderAfterTouch = () => false,
    setPendingChatRenderAfterTouch = () => {},
    renderActiveChatStage = () => {},
    isSseConnected = () => false,
    connectSSE = () => {},
    fetchState = async () => ({ ok: true }),
    reloadWithFreshAppShell = () => {},
    showToast = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    historyRef = typeof history !== 'undefined' ? history : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    localStorageRef = typeof localStorage !== 'undefined' ? localStorage : null,
    sessionStorageRef = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    now = () => Date.now(),
  } = deps;

  const overlayStack = [];
  const activeSwipeCleanups = new Set();
  let suppressPopstateCount = 0;
  let pendingPostPopOverlays = [];
  let lastSheetDragEndAt = 0;

  function detectIosNavigator(nav) {
    if (!nav) return false;
    const ua = String(nav.userAgent || '');
    if (/iPad|iPhone|iPod/i.test(ua)) return true;
    return String(nav.platform || '') === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1;
  }

  // On iOS (Safari, Add-to-Home-Screen PWA, and WKWebView), there is no hardware Back button,
  // and pushing overlay entries onto `window.history` activates iOS's system left-edge swipe-back
  // gesture which collides with our interactive swipe-back and double-pops into a full `GET /` reload.
  // Keep overlays in-memory on iOS while retaining full `history.pushState` / `popstate` on Android & Desktop.
  const useBrowserHistoryForOverlays =
    typeof deps.useBrowserHistory === 'boolean'
      ? deps.useBrowserHistory
      : !detectIosNavigator(navigatorRef);

  function cancelActiveSwipes() {
    for (const fn of activeSwipeCleanups) {
      try { fn(); } catch { }
    }
  }

  function setFileSheetExpanded(expanded) {
    const panel = documentRef?.querySelector('#inChatFileSheet .sheet-panel');
    if (!panel) return;
    const isExp = Boolean(expanded);
    panel.classList.toggle('sheet-expanded', isExp);
    const btn = documentRef?.getElementById('inChatFileExpandBtn');
    if (btn) {
      btn.textContent = isExp ? '⤡' : '⤢';
      const rawLabel = isExp ? '收起高度' : '展开显示更多';
      const label = getLangPref() === 'en' ? translateZhStringToEn(rawLabel) : rawLabel;
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
  }

  function toggleFileSheetExpanded() {
    if (now() - lastSheetDragEndAt < 260) return;
    const panel = documentRef?.querySelector('#inChatFileSheet .sheet-panel');
    if (!panel) return;
    setFileSheetExpanded(!panel.classList.contains('sheet-expanded'));
  }

  function rawCloseSheet(id) {
    if (id === 'newTaskSheet') stopVoiceInput();
    documentRef?.getElementById(id)?.classList.remove('open');
    if (id === 'inChatFileSheet') {
      documentRef?.body?.classList?.remove('mobile-file-open');
      clearDrawerChangedFiles();
      onCloseFileDrawer();
      setFileSheetExpanded(false);
    }
  }

  function flushPendingPostPopOverlays() {
    if (pendingPostPopOverlays.length === 0) return;
    const queued = pendingPostPopOverlays.splice(0, pendingPostPopOverlays.length);
    for (const pending of queued) {
      const idx = overlayStack.findIndex(item => item.kind === pending.kind && !item.pushed);
      if (idx < 0) continue;
      overlayStack[idx].pushed = true;
      try {
        historyRef?.pushState?.({ __dshOverlay: pending.kind, __dshDepth: idx + 1 }, '');
      } catch { }
    }
  }

  function trackOverlay(kind, closeFn) {
    if (overlayStack.some(item => item.kind === kind)) return;
    if (!useBrowserHistoryForOverlays) {
      overlayStack.push({ kind, closeFn, pushed: false });
      return;
    }
    if (suppressPopstateCount > 0) {
      overlayStack.push({ kind, closeFn, pushed: false });
      pendingPostPopOverlays.push({ kind });
      return;
    }
    overlayStack.push({ kind, closeFn, pushed: true });
    try {
      historyRef?.pushState?.({ __dshOverlay: kind, __dshDepth: overlayStack.length }, '');
    } catch { }
  }

  function openSheet(id) {
    const el = documentRef?.getElementById(id);
    if (!el) return;
    el.classList.add('open');
    applyLangToDom(el, getLangPref());
    trackOverlay('sheet:' + id, () => rawCloseSheet(id));
  }

  function dismissOverlay(kind, fallbackClose) {
    cancelActiveSwipes();
    const index = overlayStack.map(item => item.kind).lastIndexOf(kind);
    const entry = index >= 0 ? overlayStack.splice(index, 1)[0] : null;
    if (entry) entry.closeFn();
    else if (typeof fallbackClose === 'function') fallbackClose();
    const pendingIdx = pendingPostPopOverlays.map(item => item.kind).lastIndexOf(kind);
    if (pendingIdx >= 0) {
      pendingPostPopOverlays.splice(pendingIdx, 1);
    }
    if (entry && entry.pushed === false) {
      return;
    }
    if (!useBrowserHistoryForOverlays) {
      return;
    }
    if (entry && historyRef?.state && historyRef.state.__dshOverlay) {
      suppressPopstateCount += 1;
      try { historyRef.back(); } catch { suppressPopstateCount = Math.max(0, suppressPopstateCount - 1); }
    }
  }

  function clearOverlaysForNavigation(navigateFn, nextKind = '', nextCloseFn = null) {
    cancelActiveSwipes();
    pendingPostPopOverlays = [];
    let pushedPoppedCount = 0;
    while (overlayStack.length > 0) {
      const entry = overlayStack.pop();
      if (entry?.pushed !== false) pushedPoppedCount += 1;
      try { entry?.closeFn?.(); } catch { }
    }
    try { navigateFn?.(); } catch { }
    const hasNext = Boolean(nextKind && typeof nextCloseFn === 'function');
    const canGoBack = Boolean(
      useBrowserHistoryForOverlays &&
      pushedPoppedCount > 0 &&
      historyRef?.state &&
      historyRef.state.__dshOverlay &&
      typeof historyRef.go === 'function'
    );
    if (hasNext) {
      if (!useBrowserHistoryForOverlays) {
        overlayStack.push({ kind: nextKind, closeFn: nextCloseFn, pushed: false });
      } else if (canGoBack || suppressPopstateCount > 0) {
        overlayStack.push({ kind: nextKind, closeFn: nextCloseFn, pushed: false });
        pendingPostPopOverlays.push({ kind: nextKind });
      } else {
        overlayStack.push({ kind: nextKind, closeFn: nextCloseFn, pushed: true });
        try { historyRef?.pushState?.({ __dshOverlay: nextKind, __dshDepth: overlayStack.length }, ''); } catch { }
      }
    }
    if (canGoBack) {
      suppressPopstateCount += 1;
      try {
        historyRef.go(-pushedPoppedCount);
      } catch {
        suppressPopstateCount = Math.max(0, suppressPopstateCount - 1);
        flushPendingPostPopOverlays();
      }
    }
  }

  function closeSheet(id) {
    dismissOverlay('sheet:' + id, () => rawCloseSheet(id));
  }

  function attachHistoryListeners() {
    if (windowRef) {
      windowRef.addEventListener('popstate', () => {
        cancelActiveSwipes();
        if (suppressPopstateCount > 0) {
          suppressPopstateCount -= 1;
          if (suppressPopstateCount === 0) {
            flushPendingPostPopOverlays();
          }
          return;
        }
        const state = historyRef?.state || null;
        const targetDepth = state && typeof state.__dshDepth === 'number' ? state.__dshDepth : 0;
        while (overlayStack.length > targetDepth) {
          const entry = overlayStack.pop();
          if (entry) entry.closeFn();
        }
      });
    }
    if (documentRef) {
      documentRef.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || overlayStack.length === 0) return;
        const tag = (documentRef.activeElement && documentRef.activeElement.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        event.preventDefault();
        const top = overlayStack[overlayStack.length - 1];
        dismissOverlay(top.kind, top.closeFn);
      });
    }
  }

  function setupChatSwipeBack() {
    const chat = documentRef?.getElementById('chatFullscreen');
    if (!chat || !windowRef) return;
    let tracking = false;
    let decided = null;
    let startX = 0;
    let startY = 0;
    let startRelX = 0;
    let lastX = 0;
    let lastY = 0;
    let startedAt = 0;
    let width = 0;
    let originTarget = null;
    let windowMoveAttached = false;
    let lastHandledMoveEvt = null;
    let lastHandledEndEvt = null;

    const resetChatStyle = () => {
      chat.style.transition = '';
      chat.style.transform = '';
      chat.style.willChange = '';
      chat.style.boxShadow = '';
    };

    const flushDeferredChatRender = () => {
      setChatTouchDownAt(0);
      if (getPendingChatRenderAfterTouch() && getActiveSessionId()) {
        setPendingChatRenderAfterTouch(false);
        renderActiveChatStage();
      }
    };

    const isInteractiveSwipeExcluded = target => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          '.back-btn, .chat-navbar button, textarea, input, select, video, audio, #wechatHoldTalkBtn, #wechatHoldBtn, #wechatVoiceOverlay, [data-no-back-swipe]'
        )
      );
    };

    const canScrollHorizontally = (target, dx) => {
      if (startRelX <= 20) return false;
      let node = target;
      while (node && node !== chat && node.id !== 'chatMessages' && node.nodeType === 1) {
        const overflowX = windowRef.getComputedStyle(node).overflowX;
        if (/(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth + 8) {
          if (dx > 0 && node.scrollLeft > 2) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const detachOriginListeners = () => {
      if (windowMoveAttached) {
        try { windowRef.removeEventListener('touchmove', onMove); } catch { }
        windowMoveAttached = false;
      }
      if (!originTarget || originTarget === windowRef || typeof originTarget.removeEventListener !== 'function') {
        originTarget = null;
        return;
      }
      try {
        originTarget.removeEventListener('touchmove', onMove);
        originTarget.removeEventListener('touchend', finishSwipe);
        originTarget.removeEventListener('touchcancel', finishSwipe);
      } catch { }
      originTarget = null;
    };

    const cancelChatSwipe = () => {
      tracking = false;
      decided = null;
      detachOriginListeners();
      resetChatStyle();
    };
    activeSwipeCleanups.add(cancelChatSwipe);

    const onMove = event => {
      if (!tracking || !documentRef.body.classList.contains('mobile-chat-open')) {
        cancelChatSwipe();
        return;
      }
      if (event === lastHandledMoveEvt) return;
      lastHandledMoveEvt = event;
      if (!event.touches || event.touches.length !== 1) {
        tracking = false;
        decided = null;
        detachOriginListeners();
        resetChatStyle();
        flushDeferredChatRender();
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (decided === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (now() - startedAt > 400) {
          tracking = false;
          detachOriginListeners();
          return;
        }
        if (dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
          tracking = false;
          detachOriginListeners();
          return;
        }
        if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
          if (canScrollHorizontally(originTarget || event.target, dx)) {
            tracking = false;
            detachOriginListeners();
            return;
          }
          decided = true;
          chat.style.transition = 'none';
          chat.style.willChange = 'transform';
        } else if (Math.hypot(dx, dy) > 26) {
          tracking = false;
          detachOriginListeners();
          return;
        } else {
          return;
        }
      }
      const clampedX = Math.max(0, Math.min(dx, width));
      if (event.cancelable) event.preventDefault();
      chat.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      chat.style.boxShadow = clampedX > 0 ? '-10px 0 30px rgba(15, 23, 42, 0.16)' : '';
    };

    const finishSwipe = event => {
      if (event && event === lastHandledEndEvt) return;
      lastHandledEndEvt = event || null;
      if (!tracking) {
        if (getChatTouchDownAt() > 0) flushDeferredChatRender();
        return;
      }
      tracking = false;
      detachOriginListeners();
      const wasDecided = decided === true;
      decided = null;
      if (!wasDecided) {
        flushDeferredChatRender();
        return;
      }
      const effDx = Math.max(0, lastX - startX);
      const absDy = Math.abs(lastY - startY);
      const durationMs = Math.max(1, now() - startedAt);
      const velocity = effDx / durationMs;
      const distThreshold = Math.min(Math.max(60, width * 0.17), 115);
      const dismiss =
        absDy <= effDx * 1.15 &&
        (effDx >= distThreshold ||
          (effDx >= 30 && velocity >= 0.3) ||
          shouldDismissHorizontalSwipe({ dx: effDx, dy: absDy, width, durationMs }));
      if (dismiss) {
        setChatTouchDownAt(0);
        setPendingChatRenderAfterTouch(false);
        chat.style.transition = '';
        chat.style.willChange = '';
        chat.style.boxShadow = '';
        closeMobileChat();
        chat.style.transform = '';
      } else {
        chat.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        chat.style.transform = 'translate3d(0px, 0, 0)';
        setTimeout(() => {
          resetChatStyle();
          flushDeferredChatRender();
        }, 230);
      }
    };

    chat.addEventListener('touchstart', event => {
      if (!event.touches || event.touches.length !== 1) return;
      if (!documentRef.body.classList.contains('mobile-chat-open')) return;
      if (isDesktopSplitLayout()) return;
      if (documentRef.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      startedAt = now();
      setChatTouchDownAt(startedAt);
      if (isInteractiveSwipeExcluded(event.target)) return;
      detachOriginListeners();
      const touch = event.touches[0];
      const rect = chat.getBoundingClientRect();
      width = chat.offsetWidth || rect.width || windowRef.innerWidth || 375;
      startRelX = touch.clientX - rect.left;
      if (!isWithinLeftSwipeBackZone(startRelX, width)) return;
      tracking = true;
      decided = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      originTarget = event.target;
      if (!windowMoveAttached) {
        windowRef.addEventListener('touchmove', onMove, { passive: false });
        windowMoveAttached = true;
      }
      if (
        originTarget &&
        originTarget !== windowRef &&
        originTarget !== chat &&
        typeof originTarget.addEventListener === 'function'
      ) {
        try {
          originTarget.addEventListener('touchmove', onMove, { passive: false });
          originTarget.addEventListener('touchend', finishSwipe);
          originTarget.addEventListener('touchcancel', finishSwipe);
        } catch { }
      }
    }, { passive: true });

    windowRef.addEventListener('touchend', finishSwipe, { passive: true });
    windowRef.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  function setupRelaySwipeBack() {
    const stage = documentRef?.getElementById('relayFullscreen');
    if (!stage || !windowRef) return;
    if (stage.dataset?.dshSwipeWired === '1') return;
    if (stage.dataset) stage.dataset.dshSwipeWired = '1';
    let tracking = false;
    let decided = null;
    let startX = 0;
    let startY = 0;
    let startRelX = 0;
    let lastX = 0;
    let lastY = 0;
    let startedAt = 0;
    let width = 0;
    let originTarget = null;
    let windowMoveAttached = false;
    let lastHandledMoveEvt = null;
    let lastHandledEndEvt = null;
    let dismissTimer = null;
    let snapbackTimer = null;

    const clearSwipeTimers = () => {
      if (dismissTimer) { clearTimeout(dismissTimer); dismissTimer = null; }
      if (snapbackTimer) { clearTimeout(snapbackTimer); snapbackTimer = null; }
    };

    const resetStageStyle = () => {
      stage.style.transition = '';
      stage.style.transform = '';
      stage.style.willChange = '';
      stage.style.boxShadow = '';
    };

    const isInteractiveExcluded = target => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          '.back-btn, .nr-stage-nav button, textarea, input, select, video, audio, [data-no-back-swipe]'
        )
      );
    };

    const canScrollHorizontally = (target, dx) => {
      if (startRelX <= 20) return false;
      let node = target;
      while (node && node !== stage && node.id !== 'relayStageBody' && node.nodeType === 1) {
        const overflowX = windowRef.getComputedStyle(node).overflowX;
        if (/(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth + 8) {
          if (dx > 0 && node.scrollLeft > 2) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const detachOriginListeners = () => {
      if (windowMoveAttached) {
        try { windowRef.removeEventListener('touchmove', onMove); } catch { }
        windowMoveAttached = false;
      }
      if (!originTarget || originTarget === windowRef || typeof originTarget.removeEventListener !== 'function') {
        originTarget = null;
        return;
      }
      try {
        originTarget.removeEventListener('touchmove', onMove);
        originTarget.removeEventListener('touchend', finishSwipe);
        originTarget.removeEventListener('touchcancel', finishSwipe);
      } catch { }
      originTarget = null;
    };

    const cancelRelaySwipe = () => {
      tracking = false;
      decided = null;
      clearSwipeTimers();
      detachOriginListeners();
      resetStageStyle();
    };
    activeSwipeCleanups.add(cancelRelaySwipe);

    const onMove = event => {
      if (!tracking || !stage.classList.contains('open')) {
        cancelRelaySwipe();
        return;
      }
      if (event === lastHandledMoveEvt) return;
      lastHandledMoveEvt = event;
      if (!event.touches || event.touches.length !== 1) {
        cancelRelaySwipe();
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (decided === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (now() - startedAt > 400) {
          tracking = false;
          detachOriginListeners();
          return;
        }
        if (dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
          tracking = false;
          detachOriginListeners();
          return;
        }
        if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
          if (canScrollHorizontally(originTarget || event.target, dx)) {
            tracking = false;
            detachOriginListeners();
            return;
          }
          decided = true;
          stage.style.transition = 'none';
          stage.style.willChange = 'transform';
        } else if (Math.hypot(dx, dy) > 26) {
          tracking = false;
          detachOriginListeners();
          return;
        } else {
          return;
        }
      }
      const clampedX = Math.max(0, Math.min(dx, width));
      if (event.cancelable) event.preventDefault();
      stage.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      stage.style.boxShadow = clampedX > 0 ? '-10px 0 30px rgba(15, 23, 42, 0.16)' : '';
    };

    const finishSwipe = event => {
      if (event && event === lastHandledEndEvt) return;
      lastHandledEndEvt = event || null;
      if (!tracking) return;
      tracking = false;
      detachOriginListeners();
      const wasDecided = decided === true;
      decided = null;
      if (!wasDecided) return;
      const effDx = Math.max(0, lastX - startX);
      const absDy = Math.abs(lastY - startY);
      const durationMs = Math.max(1, now() - startedAt);
      const velocity = effDx / durationMs;
      const distThreshold = Math.min(Math.max(60, width * 0.17), 115);
      const dismiss =
        absDy <= effDx * 1.15 &&
        (effDx >= distThreshold ||
          (effDx >= 30 && velocity >= 0.3) ||
          shouldDismissHorizontalSwipe({ dx: effDx, dy: absDy, width, durationMs }));
      if (dismiss) {
        clearSwipeTimers();
        stage.style.transition = 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)';
        stage.style.transform = `translate3d(${width}px, 0, 0)`;
        dismissTimer = setTimeout(() => {
          dismissTimer = null;
          resetStageStyle();
          if (stage.classList.contains('open')) closeRelayStage();
        }, 185);
      } else {
        clearSwipeTimers();
        stage.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        stage.style.transform = 'translate3d(0px, 0, 0)';
        snapbackTimer = setTimeout(() => {
          snapbackTimer = null;
          resetStageStyle();
        }, 230);
      }
    };

    stage.addEventListener('touchstart', event => {
      if (!event.touches || event.touches.length !== 1) return;
      if (!stage.classList.contains('open')) return;
      if (isDesktopSplitLayout()) return;
      if (documentRef.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open, #imgLightbox.show')) return;
      const htmlOv = documentRef.getElementById('htmlPreviewOverlay');
      if (htmlOv && htmlOv.style.display && htmlOv.style.display !== 'none') return;
      const imgLb = documentRef.getElementById('imageLightboxOverlay');
      if (imgLb && imgLb.style.display && imgLb.style.display !== 'none') return;
      startedAt = now();
      if (isInteractiveExcluded(event.target)) return;
      clearSwipeTimers();
      detachOriginListeners();
      const touch = event.touches[0];
      const rect = stage.getBoundingClientRect();
      width = stage.offsetWidth || rect.width || windowRef.innerWidth || 375;
      startRelX = touch.clientX - rect.left;
      if (!isWithinLeftSwipeBackZone(startRelX, width)) return;
      tracking = true;
      decided = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      originTarget = event.target;
      if (!windowMoveAttached) {
        windowRef.addEventListener('touchmove', onMove, { passive: false });
        windowMoveAttached = true;
      }
      if (
        originTarget &&
        originTarget !== windowRef &&
        originTarget !== stage &&
        typeof originTarget.addEventListener === 'function'
      ) {
        try {
          originTarget.addEventListener('touchmove', onMove, { passive: false });
          originTarget.addEventListener('touchend', finishSwipe);
          originTarget.addEventListener('touchcancel', finishSwipe);
        } catch { }
      }
    }, { passive: true });

    windowRef.addEventListener('touchend', finishSwipe, { passive: true });
    windowRef.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  function setupSettingsSubpageSwipeBack() {
    const vp = documentRef?.getElementById('mainViewport');
    if (!vp || !windowRef) return;
    let tracking = false;
    let decided = null;
    let startX = 0;
    let startY = 0;
    let startRelX = 0;
    let lastX = 0;
    let lastY = 0;
    let startedAt = 0;
    let width = 0;
    let activePageEl = null;
    let originTarget = null;
    let settingsMoveAttached = false;
    let lastHandledMoveEvt = null;
    let lastHandledEndEvt = null;

    const resetPageStyle = (el = activePageEl) => {
      if (!el) return;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
      el.style.boxShadow = '';
    };

    const isInteractiveExcluded = target => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(target.closest('textarea, input, select, video, audio, [data-no-back-swipe]'));
    };

    const canScrollHorizontally = (target, dx) => {
      if (startRelX <= 20) return false;
      let node = target;
      while (node && node !== vp && node.nodeType === 1) {
        const overflowX = windowRef.getComputedStyle(node).overflowX;
        if (/(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth + 8) {
          if (dx > 0 && node.scrollLeft > 2) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const detachOriginListeners = () => {
      if (settingsMoveAttached) {
        try { windowRef.removeEventListener('touchmove', onMove); } catch { }
        settingsMoveAttached = false;
      }
      if (!originTarget || originTarget === windowRef || typeof originTarget.removeEventListener !== 'function') {
        originTarget = null;
        return;
      }
      try {
        originTarget.removeEventListener('touchmove', onMove);
        originTarget.removeEventListener('touchend', finishSwipe);
        originTarget.removeEventListener('touchcancel', finishSwipe);
      } catch { }
      originTarget = null;
    };

    const cancelSettingsSwipe = () => {
      tracking = false;
      decided = null;
      detachOriginListeners();
      resetPageStyle();
      activePageEl = null;
    };
    activeSwipeCleanups.add(cancelSettingsSwipe);

    const onMove = event => {
      if (
        !tracking ||
        !activePageEl ||
        getCurrentTab() !== 'settings' ||
        getSettingsActiveSubpage() === 'home'
      ) {
        cancelSettingsSwipe();
        return;
      }
      if (event === lastHandledMoveEvt) return;
      lastHandledMoveEvt = event;
      if (!event.touches || event.touches.length !== 1) {
        tracking = false;
        decided = null;
        detachOriginListeners();
        resetPageStyle();
        activePageEl = null;
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (decided === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (now() - startedAt > 400) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        }
        if (dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        }
        if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
          if (canScrollHorizontally(originTarget || event.target, dx)) {
            tracking = false;
            detachOriginListeners();
            activePageEl = null;
            return;
          }
          decided = true;
          activePageEl.style.transition = 'none';
          activePageEl.style.willChange = 'transform';
        } else if (Math.hypot(dx, dy) > 26) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        } else {
          return;
        }
      }
      const clampedX = Math.max(0, Math.min(dx, width));
      if (event.cancelable) event.preventDefault();
      activePageEl.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      activePageEl.style.boxShadow = clampedX > 0 ? '-10px 0 28px rgba(15, 23, 42, 0.14)' : '';
    };

    const finishSwipe = event => {
      if (event && event === lastHandledEndEvt) return;
      lastHandledEndEvt = event || null;
      if (!tracking) return;
      tracking = false;
      detachOriginListeners();
      const pageEl = activePageEl;
      activePageEl = null;
      const wasDecided = decided === true;
      decided = null;
      if (!wasDecided || !pageEl) return;

      const effDx = Math.max(0, lastX - startX);
      const absDy = Math.abs(lastY - startY);
      const durationMs = Math.max(1, now() - startedAt);
      const velocity = effDx / durationMs;
      const distThreshold = Math.min(Math.max(60, width * 0.17), 115);
      const dismiss =
        absDy <= effDx * 1.15 &&
        (effDx >= distThreshold ||
          (effDx >= 30 && velocity >= 0.3) ||
          shouldDismissHorizontalSwipe({ dx: effDx, dy: absDy, width, durationMs }));
      if (dismiss) {
        pageEl.style.transition = 'transform 0.14s cubic-bezier(0.22, 1, 0.36, 1)';
        pageEl.style.transform = `translate3d(${width}px, 0, 0)`;
        setTimeout(() => {
          resetPageStyle(pageEl);
          closeSettingsSubpage();
        }, 145);
      } else {
        pageEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        pageEl.style.transform = 'translate3d(0px, 0, 0)';
        setTimeout(() => {
          resetPageStyle(pageEl);
        }, 230);
      }
    };

    vp.addEventListener('touchstart', event => {
      if (!event.touches || event.touches.length !== 1) return;
      if (getCurrentTab() !== 'settings' || getSettingsActiveSubpage() === 'home') return;
      if (documentRef.body.classList.contains('mobile-chat-open')) return;
      if (documentRef.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      if (isInteractiveExcluded(event.target)) return;
      const pageEl = vp.querySelector('.ios-subpage-wrap');
      if (!pageEl) return;
      detachOriginListeners();
      const touch = event.touches[0];
      const rect = vp.getBoundingClientRect();
      width = vp.offsetWidth || rect.width || windowRef.innerWidth || 375;
      startRelX = touch.clientX - rect.left;
      if (!isWithinLeftSwipeBackZone(startRelX, width)) return;
      startedAt = now();
      tracking = true;
      decided = null;
      activePageEl = pageEl;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      originTarget = event.target;
      if (!settingsMoveAttached) {
        windowRef.addEventListener('touchmove', onMove, { passive: false });
        settingsMoveAttached = true;
      }
      if (
        originTarget &&
        originTarget !== windowRef &&
        originTarget !== vp &&
        typeof originTarget.addEventListener === 'function'
      ) {
        try {
          originTarget.addEventListener('touchmove', onMove, { passive: false });
          originTarget.addEventListener('touchend', finishSwipe);
          originTarget.addEventListener('touchcancel', finishSwipe);
        } catch { }
      }
    }, { passive: true });

    windowRef.addEventListener('touchend', finishSwipe, { passive: true });
    windowRef.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  function setupSheetSwipeDismiss() {
    if (!documentRef || !windowRef) return;
    documentRef.querySelectorAll('.sheet-backdrop').forEach(backdrop => {
      const panel = backdrop.querySelector('.sheet-panel');
      if (!panel) return;
      const expandable = panel.dataset.expandable === '1' || backdrop.id === 'inChatFileSheet';
      let tracking = false;
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let lastY = 0;
      let startedAt = 0;
      let dragMode = null;
      let startExpanded = false;
      let startH = 0;
      let defaultH = 0;
      let expandedH = 0;

      const resetPanelStyle = () => {
        panel.style.transition = '';
        panel.style.transform = '';
        panel.style.height = '';
        panel.style.willChange = '';
      };

      const hasScrolledInner = target => {
        let node = target;
        while (node && node !== panel && node.nodeType === 1) {
          const overflowY = windowRef.getComputedStyle(node).overflowY;
          if (/(auto|scroll)/.test(overflowY) && node.scrollTop > 0) return true;
          node = node.parentElement;
        }
        return false;
      };

      let decided = false;
      let panelMoveAttached = false;

      const detachPanelMove = () => {
        if (!panelMoveAttached) return;
        panelMoveAttached = false;
        try { panel.removeEventListener('touchmove', onPanelMove); } catch { }
      };

      const onPanelMove = event => {
        if (!tracking) {
          detachPanelMove();
          return;
        }
        const touch = event.touches[0];
        const dy = touch.clientY - startY;
        const dx = touch.clientX - startX;
        lastX = touch.clientX;
        lastY = touch.clientY;
        if (!decided) {
          const threshold = expandable ? 10 : 14;
          if (Math.abs(dy) < threshold && Math.abs(dx) < threshold) return;
          if (Math.abs(dx) > Math.abs(dy) * 1.15) {
            tracking = false;
            detachPanelMove();
            return;
          }
          if (dy < 0) {
            if (!expandable) {
              tracking = false;
              detachPanelMove();
              return;
            }
            dragMode = 'expand';
            decided = true;
            panel.style.transition = 'none';
            panel.style.willChange = 'height';
          } else {
            dragMode = expandable && startExpanded ? 'expand' : 'dismiss';
            decided = true;
            panel.style.transition = 'none';
            panel.style.willChange = dragMode === 'expand' ? 'height, transform' : 'transform';
          }
        }
        if (dragMode === 'expand') {
          if (event.cancelable) event.preventDefault();
          const rawNextH = startH - dy;
          if (rawNextH >= defaultH) {
            const clampedH = Math.min(expandedH, rawNextH);
            panel.style.height = `${clampedH}px`;
            panel.style.transform = '';
          } else {
            const overflowDown = defaultH - rawNextH;
            panel.style.height = `${defaultH}px`;
            panel.style.transform = `translateY(${overflowDown}px)`;
          }
          return;
        }
        if (dy <= 0) return;
        if (event.cancelable) event.preventDefault();
        panel.style.transform = `translateY(${dy}px)`;
      };

      activeSwipeCleanups.add(() => {
        tracking = false;
        decided = false;
        dragMode = null;
        detachPanelMove();
      });

      panel.addEventListener('touchstart', event => {
        if (event.touches.length !== 1) return;
        const onChromeHandle = Boolean(
          expandable &&
          event.target &&
          typeof event.target.closest === 'function' &&
          event.target.closest('.sheet-drag-zone, .sheet-handle, .sheet-title, .breadcrumbs-bar')
        );
        if (
          !onChromeHandle &&
          event.target &&
          typeof event.target.closest === 'function' &&
          (event.target.closest('img, video, iframe, pre, code, .file-preview-body') || event.target.closest('textarea, input, select'))
        ) {
          tracking = false;
          decided = false;
          dragMode = null;
          detachPanelMove();
          return;
        }
        if (!onChromeHandle && (panel.scrollTop > 0 || hasScrolledInner(event.target))) return;
        const touch = event.touches[0];
        tracking = true;
        decided = false;
        dragMode = null;
        startX = touch.clientX;
        startY = touch.clientY;
        lastX = startX;
        lastY = startY;
        startedAt = now();
        if (expandable) {
          const vh = windowRef.innerHeight || documentRef.documentElement.clientHeight || 800;
          const safeTop = parseFloat(windowRef.getComputedStyle(documentRef.documentElement).getPropertyValue('--safe-top')) || 0;
          defaultH = Math.round(vh * 0.80);
          expandedH = Math.max(defaultH + 40, Math.round(vh * 0.97 - safeTop));
          startExpanded = panel.classList.contains('sheet-expanded');
          startH = Math.round(panel.getBoundingClientRect().height) || (startExpanded ? expandedH : defaultH);
        }
        if (!panelMoveAttached) {
          panelMoveAttached = true;
          panel.addEventListener('touchmove', onPanelMove, { passive: false });
        }
      }, { passive: true });

      const finishSwipe = () => {
        detachPanelMove();
        if (!tracking) return;
        const wasDecided = decided;
        const mode = dragMode;
        tracking = false;
        decided = false;
        dragMode = null;
        if (!wasDecided) return;
        const dy = lastY - startY;
        const dx = lastX - startX;
        const durationMs = Math.max(1, now() - startedAt);
        const vy = dy / durationMs;

        if (mode === 'expand') {
          lastSheetDragEndAt = now();
          if (!startExpanded) {
            const shouldExpand = dy <= -32 || vy <= -0.28;
            panel.style.transition = '';
            panel.style.height = '';
            panel.style.transform = '';
            panel.style.willChange = '';
            setFileSheetExpanded(shouldExpand);
            return;
          }
          const rawEndH = startH - dy;
          const overflowDown = Math.max(0, defaultH - rawEndH);
          const shouldDismiss = overflowDown >= 110 || (dy >= 230 && vy >= 0.72);
          if (shouldDismiss) {
            panel.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
            panel.style.transform = `translateY(${panel.offsetHeight || 600}px)`;
            setTimeout(() => {
              closeSheet(backdrop.id);
              resetPanelStyle();
            }, 190);
            return;
          }
          const shouldCollapse = dy >= 36 || vy >= 0.30;
          panel.style.transition = '';
          panel.style.height = '';
          panel.style.transform = '';
          panel.style.willChange = '';
          setFileSheetExpanded(!shouldCollapse);
          return;
        }

        const downDy = Math.max(0, dy);
        const dismiss = shouldDismissVerticalSwipe({
          dy: downDy,
          dx,
          height: panel.offsetHeight,
          durationMs,
        });
        panel.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
        if (dismiss) {
          panel.style.transform = `translateY(${panel.offsetHeight || 600}px)`;
          setTimeout(() => {
            closeSheet(backdrop.id);
            resetPanelStyle();
          }, 190);
        } else {
          panel.style.transform = 'translateY(0)';
          setTimeout(resetPanelStyle, 220);
        }
      };

      panel.addEventListener('touchend', finishSwipe);
      panel.addEventListener('touchcancel', finishSwipe);
    });
  }

  function setupStandaloneImageLongPressSave() {
    if (!documentRef || !documentRef.addEventListener) return;
    let holdImg = null;
    let holdStartX = 0;
    let holdStartY = 0;
    let holdReady = false;
    let holdTimer = null;
    let readyFile = null;
    let holdFileName = 'image.png';

    const inferImgMime = name =>
      /\.jpe?g$/i.test(name)
        ? 'image/jpeg'
        : /\.webp$/i.test(name)
          ? 'image/webp'
          : /\.gif$/i.test(name)
            ? 'image/gif'
            : 'image/png';

    const buildCanvasFallbackFile = (imgEl, safeName) =>
      new Promise(resolve => {
        try {
          const w = imgEl.naturalWidth || imgEl.width || 0;
          const h = imgEl.naturalHeight || imgEl.height || 0;
          if (!w || !h) return resolve(null);
          const canvas = documentRef.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(null);
          ctx.drawImage(imgEl, 0, 0, w, h);
          const mime = inferImgMime(safeName);
          canvas.toBlob(
            blob => {
              canvas.width = 0;
              canvas.height = 0;
              if (!blob) return resolve(null);
              resolve(new File([blob], safeName, { type: mime }));
            },
            mime,
            0.95
          );
        } catch {
          resolve(null);
        }
      });

    const prefetchShareableImageFile = async (imgEl, safeName) => {
      const rawUrl = imgEl.getAttribute('data-download-url') || imgEl.currentSrc || imgEl.src || '';
      if (!rawUrl) return null;
      try {
        const token = getToken();
        const isData = rawUrl.startsWith('data:');
        const resp = isData
          ? await fetch(rawUrl)
          : await fetch(rawUrl, { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (resp.ok) {
          const blob = await resp.blob();
          const mime = (blob.type && blob.type.startsWith('image/')) ? blob.type : inferImgMime(safeName);
          return new File([blob], safeName, { type: mime });
        }
      } catch { }
      return buildCanvasFallbackFile(imgEl, safeName);
    };

    let holdEndAttached = false;
    const detachHoldEnd = () => {
      if (!holdEndAttached) return;
      holdEndAttached = false;
      try { documentRef.removeEventListener('touchend', onDocTouchEnd); } catch { }
    };

    const cleanupHold = () => {
      detachHoldEnd();
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (holdImg && holdImg.dataset?.holdBounce === '1') {
        holdImg.dataset.holdBounce = '0';
        if (holdImg.dataset?.zoomActive !== '1') {
          holdImg.style.transform = '';
        }
      }
      holdImg = null;
      holdReady = false;
      readyFile = null;
    };

    const onDocTouchEnd = event => {
      if (!holdImg) {
        detachHoldEnd();
        return;
      }
      const wasReady = holdReady;
      const fileToShare = readyFile;
      const nameToShare = holdFileName;
      const targetImg = holdImg;
      cleanupHold();
      if (!wasReady) return;
      if (event.cancelable) {
        try { event.preventDefault(); } catch { }
      }
      const openShare = async f => {
        if (!f) return;
        if (typeof navigatorRef.canShare === 'function' && !navigatorRef.canShare({ files: [f] })) return;
        try {
          await navigatorRef.share({ files: [f], title: nameToShare });
        } catch { }
      };
      if (fileToShare) {
        void openShare(fileToShare);
      } else {
        void buildCanvasFallbackFile(targetImg, nameToShare).then(openShare);
      }
    };

    documentRef.addEventListener('touchstart', event => {
      if (!isStandaloneApp() || event.touches.length !== 1) return;
      if (!navigatorRef || typeof navigatorRef.share !== 'function') return;
      const target = event.target;
      const img =
        target && typeof target.closest === 'function'
          ? target.closest('img.saveable-preview-img, img.md-inline-img')
          : null;
      if (!img) return;
      if (img.dataset?.zoomActive === '1') return;
      cleanupHold();
      const t = event.touches[0];
      holdImg = img;
      holdStartX = t.clientX;
      holdStartY = t.clientY;
      if (!holdEndAttached) {
        holdEndAttached = true;
        documentRef.addEventListener('touchend', onDocTouchEnd, { passive: false });
      }
      const rawName =
        img.getAttribute('data-file-name') ||
        img.getAttribute('alt') ||
        (img.src && !img.src.startsWith('data:') ? img.src.split('?')[0].split('/').pop() : '') ||
        'image.png';
      holdFileName = /\.(png|jpe?g|webp|gif)$/i.test(rawName) ? rawName : `${rawName}.png`;

      void prefetchShareableImageFile(img, holdFileName).then(file => {
        if (holdImg === img && file) {
          readyFile = file;
        }
      });

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!holdImg || holdImg.dataset?.zoomActive === '1') return;
        holdReady = true;
        if (holdImg.dataset) holdImg.dataset.holdBounce = '1';
        holdImg.style.transition = 'transform 0.14s ease';
        holdImg.style.transform = 'scale(0.975)';
        try { navigatorRef.vibrate?.(12); } catch { }
        showToast('📥 松开手指即可保存或分享图片');
      }, 450);
    }, { passive: true });

    documentRef.addEventListener('touchmove', event => {
      if (!holdImg) return;
      if (event.touches.length !== 1) {
        cleanupHold();
        return;
      }
      const t = event.touches[0];
      if (Math.hypot(t.clientX - holdStartX, t.clientY - holdStartY) > 12) {
        cleanupHold();
      }
    }, { passive: true });

    documentRef.addEventListener('touchcancel', cleanupHold, { passive: true });
  }

  function maybeShowSwipeHint() {
    if (!windowRef || !('ontouchstart' in windowRef)) return;
    try {
      if (localStorageRef?.getItem('dsh_swipe_hint_v1')) return;
      localStorageRef?.setItem('dsh_swipe_hint_v1', '1');
    } catch {
      return;
    }
    setTimeout(() => showToast('💡 提示：从屏幕左侧向右滑动即可返回会话列表'), 600);
  }

  async function forceHardUpgradeReload() {
    showToast(getLangPref() === 'en' ? '🚀 Clearing cache & loading latest version…' : '🚀 正在清理旧缓存并拉取最新版本…');
    try {
      sessionStorageRef?.removeItem('dsh_reloaded_ui_build');
    } catch { }
    try {
      if (typeof caches !== 'undefined' && caches && typeof caches.keys === 'function') {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch { }
    try {
      if (navigatorRef && navigatorRef.serviceWorker?.getRegistrations) {
        const regs = await navigatorRef.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.update().catch(() => { })));
      }
    } catch { }
    reloadWithFreshAppShell('');
  }

  function setupMainViewportPullRefresh() {
    const vp = documentRef?.getElementById('mainViewport');
    const slot = documentRef?.getElementById('pullRefreshSlot');
    const pill = documentRef?.getElementById('pullRefreshPill');
    const label = documentRef?.getElementById('pullRefreshLabel');
    if (!vp || !slot || !pill || !label) return;

    const PULL_START_DY = 32;
    const STAGE1_DY = 155;
    const STAGE2_DY = 285;
    let tracking = false;
    let pulling = false;
    let pullMoveAttached = false;
    let startX = 0;
    let startY = 0;
    let currentDy = 0;
    let lastStage = 0;

    const collapseSlot = () => {
      slot.style.transition = 'height 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      slot.style.height = '0px';
      slot.classList.remove('active');
      pill.classList.remove('stage-1', 'stage-2');
      lastStage = 0;
    };

    const detachPullMove = () => {
      if (!pullMoveAttached) return;
      pullMoveAttached = false;
      try { vp.removeEventListener('touchmove', onPullMove); } catch { }
    };

    const onPullMove = event => {
      if (!tracking) {
        detachPullMove();
        return;
      }
      if (event.touches.length !== 1) {
        tracking = false;
        detachPullMove();
        if (pulling) collapseSlot();
        return;
      }
      const t = event.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (!pulling) {
        if (dy < -2 || vp.scrollTop > 0.5) {
          tracking = false;
          detachPullMove();
          return;
        }
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        if (dy <= 0 || Math.abs(dy) < Math.abs(dx) * 1.35) {
          tracking = false;
          detachPullMove();
          return;
        }
        if (dy < PULL_START_DY) {
          return;
        }
        pulling = true;
        slot.style.transition = 'none';
        slot.classList.add('active');
      }
      currentDy = Math.max(0, dy);
      const effDy = Math.max(0, currentDy - PULL_START_DY);
      const visualH = Math.min(96, Math.round(Math.pow(effDy, 0.72) * 1.8));
      slot.style.height = `${visualH}px`;

      const en = getLangPref() === 'en';
      const nextStage = currentDy >= STAGE2_DY ? 2 : currentDy >= STAGE1_DY ? 1 : 0;
      if (nextStage !== lastStage) {
        if (nextStage === 1 && lastStage === 0) {
          try { navigatorRef?.vibrate?.(10); } catch { }
        } else if (nextStage === 2) {
          try { navigatorRef?.vibrate?.([16, 28, 22]); } catch { }
        }
        lastStage = nextStage;
      }
      pill.classList.toggle('stage-1', nextStage === 1);
      pill.classList.toggle('stage-2', nextStage === 2);
      if (nextStage === 2) {
        label.textContent = en
          ? '⚡ Ready! Release to force-update app'
          : '⚡ 已拉满！松手强制更新前端（清缓存重载）';
      } else if (nextStage === 1) {
        const pct = Math.min(
          99,
          Math.max(1, Math.round(((currentDy - STAGE1_DY) / (STAGE2_DY - STAGE1_DY)) * 100))
        );
        label.textContent = en
          ? `↻ Release to sync · Pull harder to update (${pct}%)`
          : `↻ 松手同步状态 · 继续深拉重刷版本 (${pct}%)`;
      } else {
        label.textContent = en
          ? '↓ Keep pulling to refresh…'
          : '↓ 继续向下拉刷新状态…';
      }
    };

    vp.addEventListener('touchstart', event => {
      if (!event.touches || event.touches.length !== 1) return;
      if (vp.scrollTop > 0.5) return;
      if (documentRef.body.classList.contains('mobile-chat-open')) return;
      if (documentRef.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      const t = event.touches[0];
      tracking = true;
      pulling = false;
      startX = t.clientX;
      startY = t.clientY;
      currentDy = 0;
      lastStage = 0;
      // Keep touchmove strictly passive on #mainViewport so iOS WKWebView never leaves its
      // fast native compositor scroll thread when swiping up from scrollTop === 0.
      if (!pullMoveAttached) {
        pullMoveAttached = true;
        vp.addEventListener('touchmove', onPullMove, { passive: true });
      }
    }, { passive: true });

    const finishPull = () => {
      detachPullMove();
      if (!tracking) return;
      tracking = false;
      if (!pulling) return;
      pulling = false;
      const en = getLangPref() === 'en';
      if (currentDy >= STAGE2_DY) {
        slot.style.transition = 'height 0.16s ease';
        slot.style.height = '48px';
        label.textContent = en ? '🚀 Updating to latest build…' : '🚀 正在清理缓存并加载最新版…';
        void forceHardUpgradeReload();
        return;
      }
      if (currentDy >= STAGE1_DY) {
        slot.style.transition = 'height 0.16s ease';
        slot.style.height = '42px';
        label.textContent = en ? '↻ Syncing latest sessions…' : '↻ 正在同步最新状态…';
        try {
          navigatorRef?.serviceWorker?.getRegistration?.().then(r => r?.update?.()).catch(() => { });
        } catch { }
        if (!isSseConnected()) connectSSE();
        void fetchState({ silent: true, forceFresh: true }).finally(() => {
          label.textContent = en ? '✅ Synced' : '✅ 已同步最新状态';
          setTimeout(collapseSlot, 360);
        });
        return;
      }
      collapseSlot();
    };

    vp.addEventListener('touchend', finishPull, { passive: true });
    vp.addEventListener('touchcancel', finishPull, { passive: true });
  }

  function setupOverlayGestures() {
    setupChatSwipeBack();
    setupRelaySwipeBack();
    setupSettingsSubpageSwipeBack();
    setupSheetSwipeDismiss();
    setupStandaloneImageLongPressSave();
    setupMainViewportPullRefresh();
  }

  function setupInstallHint() {
    const el = documentRef?.getElementById('installHint');
    if (!el) return;
    let dismissed = true;
    try { dismissed = localStorageRef?.getItem('dsh_a2hs_dismissed_v1') === '1'; } catch { }
    const show = shouldShowInstallHint({
      isIos: isIosDeviceForHint(),
      isStandalone: isStandaloneForHint(),
      dismissed,
    });
    if (!show) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    setTimeout(() => { el.classList.add('show'); }, 1200);
  }

  function dismissInstallHint() {
    try { localStorageRef?.setItem('dsh_a2hs_dismissed_v1', '1'); } catch { }
    const el = documentRef?.getElementById('installHint');
    if (el) {
      el.classList.remove('show');
      el.style.display = 'none';
    }
  }

  return {
    overlayStack,
    usesBrowserHistoryForOverlays: () => useBrowserHistoryForOverlays,
    cancelActiveSwipes,
    attachHistoryListeners,
    setFileSheetExpanded,
    toggleFileSheetExpanded,
    rawCloseSheet,
    trackOverlay,
    openSheet,
    dismissOverlay,
    clearOverlaysForNavigation,
    closeSheet,
    setupChatSwipeBack,
    setupRelaySwipeBack,
    setupSettingsSubpageSwipeBack,
    setupSheetSwipeDismiss,
    setupStandaloneImageLongPressSave,
    maybeShowSwipeHint,
    forceHardUpgradeReload,
    setupMainViewportPullRefresh,
    setupOverlayGestures,
    setupInstallHint,
    dismissInstallHint,
  };
}
