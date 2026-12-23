// Realtime Sync Engine: /api/state lite->full hydration, granular SSE delta streaming,
// sequence-gap resync coalescing, snapshot cache persistence, foreground wake recovery,
// and safe OTA App-Shell upgrade reload coordination.
// Extracted from controller.js (Wave 2) with explicit dependency injection.

import { applyStateDelta } from './delta-merge.js';
import { buildCachedHubStateSnapshot, restoreCachedHubStateSnapshot } from './snapshot-cache.js';

export function detectLoadedBundleBuild(documentRef = typeof document !== 'undefined' ? document : null) {
  if (!documentRef || typeof documentRef.querySelectorAll !== 'function') return '';
  try {
    const scripts = documentRef.querySelectorAll('script[src]');
    for (const sc of scripts) {
      const src = sc.getAttribute('src') || '';
      const m = /\/assets\/index-([A-Za-z0-9_-]+)\.js/.exec(src);
      if (m && m[1]) return m[1];
    }
  } catch { }
  return '';
}

export function createSyncEngine(deps = {}) {
  const {
    isDemoMode = false,
    urlParams = null,
    getToken = () => '',
    isAuthLockConfirmed = () => false,
    setAuthLockConfirmed = () => {},
    apiFetch = async () => ({ ok: false }),
    getHubState = () => ({ hosts: [] }),
    setHubState = () => {},
    getActiveSessionId = () => '',
    preservePreviewUiState = () => {},
    renderAccessApprovalBanner = () => {},
    recoverInterruptedOutboxEntries = () => {},
    renderAll = () => {},
    flushPendingDeepLink = () => {},
    ensureLocalPushSubscriptionSynced = async () => {},
    hasActiveUserInputInProgress = () => false,
    isUserInteracting = () => false,
    clearHomeScreenAppBadge = () => {},
    onSseConnectGoalCopilotProbe = () => {},
    onFastApprovalUpdate = null,
    onAuthRevoked = null,
    EventSourceImpl = typeof EventSource !== 'undefined' ? EventSource : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    sessionStoreRef = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    now = () => Date.now(),
    retryDelaysMs = [350, 900],
    wakeTimeoutsMs = [4000, 7000, 15000],
  } = deps;

  let initialUiBuild = detectLoadedBundleBuild(documentRef);
  const bootedFromHashedBundle = Boolean(initialUiBuild);
  let lastSavedStateCacheAt = 0;
  let pendingIdleSnapshotHandle = null;
  let pendingIdleSnapshotUsesRic = false;
  let pendingIdleSnapshotState = null;
  let pendingDeltaRenderRafId = null;
  let pendingBackgroundUiReload = false;
  let pendingTargetUiBuild = '';

  let hasLoadedInitialState = false;
  let hasLoadedFullState = false;
  let fullStateUpgradeQueued = false;
  let stateFetchInFlight = false;
  let inFlightStatePromise = null;
  let inFlightStateToken = '';
  let inFlightPreferFull = false;
  let activeFetchController = null;
  let activeFetchStartedAt = 0;
  let inFlightNeedsFollowup = false;
  let inFlightFollowupMinSeq = 0;
  let lastStateFetchAt = 0;
  let lastPushTapSyncAt = 0;
  let stateFetchSeq = 0;
  let consecutiveStateFetchFailures = 0;

  let sseSource = null;
  let sseConnected = false;
  let sseUsingLite = false;
  let sseAnchoredSeq = 0;
  let sseDesyncPendingReanchor = false;
  let sseReconnectTimer = null;
  let sseErrorCount = 0;
  let lastSseConnectAttemptAt = 0;
  let lastSeqMismatchResyncAt = 0;
  let lastPingSeqResyncAt = 0;
  let seqMismatchResyncTimer = null;
  let lastSseEventAt = 0;
  let lastSseStateAt = 0;
  let sseRotatingUntil = 0;
  let wasHiddenSinceLastSync = Boolean(documentRef && documentRef.visibilityState === 'hidden');
  let lastWentHiddenAt = wasHiddenSinceLastSync ? now() : 0;
  let wakeGraceUntil = 0;
  let watchdogTimer = null;
  const STALE_SSE_TIMEOUT_MS = 18000;

  function markWakeIntent(durationMs = 15000) {
    wakeGraceUntil = Math.max(wakeGraceUntil, now() + Math.max(0, Number(durationMs) || 0));
  }

  function clearWakeIntent() {
    wakeGraceUntil = 0;
  }

  function isWakeGraceActive() {
    return wakeGraceUntil > 0 && now() < wakeGraceUntil;
  }

  let lastConnBannerVisible = null;
  let lastConnBannerMsg = '';

  function setConnectionBanner(disconnected, message = '') {
    const wantVisible = Boolean(disconnected);
    const wantMsg = wantVisible ? (message || '⚠️ 网络连接中断，正在自动重连… 点此立即重试') : '';
    if (lastConnBannerVisible === wantVisible && (!wantVisible || lastConnBannerMsg === wantMsg)) {
      return;
    }
    const banner = documentRef?.getElementById?.('connectionStatusBanner');
    if (!banner) return;
    lastConnBannerVisible = wantVisible;
    lastConnBannerMsg = wantMsg;
    if (wantVisible) {
      if (banner.textContent !== wantMsg) banner.textContent = wantMsg;
      if (banner.style.display !== 'flex') banner.style.display = 'flex';
    } else if (banner.style.display !== 'none') {
      banner.style.display = 'none';
    }
  }

  function flushCachedHubStateSnapshot(state, ts) {
    if (isDemoMode || !state || !Array.isArray(state.hosts) || state.hosts.length === 0) return;
    lastSavedStateCacheAt = ts;
    try {
      const payload = buildCachedHubStateSnapshot(state, ts);
      if (storage) storage.setItem('dsh_hub_state_cache_v1', JSON.stringify(payload));
    } catch { }
  }

  function cancelPendingIdleSnapshot() {
    if (pendingIdleSnapshotHandle != null) {
      try {
        if (pendingIdleSnapshotUsesRic && typeof windowRef?.cancelIdleCallback === 'function') {
          windowRef.cancelIdleCallback(pendingIdleSnapshotHandle);
        } else {
          clearTimeout(pendingIdleSnapshotHandle);
        }
      } catch { }
      pendingIdleSnapshotHandle = null;
      pendingIdleSnapshotUsesRic = false;
    }
    pendingIdleSnapshotState = null;
  }

  function saveCachedHubStateSnapshot(state, { force = false } = {}) {
    if (isDemoMode || !state || !Array.isArray(state.hosts) || state.hosts.length === 0) return;
    const ts = now();
    if (force) {
      cancelPendingIdleSnapshot();
      flushCachedHubStateSnapshot(state, ts);
      return;
    }
    if (ts - lastSavedStateCacheAt < 15000) return;
    pendingIdleSnapshotState = state;
    if (pendingIdleSnapshotHandle != null) return;
    const scheduleIdleSave = (delayMs = 1100) => {
      if (windowRef && typeof windowRef.requestIdleCallback === 'function' && delayMs <= 1100) {
        pendingIdleSnapshotUsesRic = true;
        pendingIdleSnapshotHandle = windowRef.requestIdleCallback(runIdleSave, { timeout: 2200 });
      } else if (windowRef && typeof windowRef.setTimeout === 'function') {
        pendingIdleSnapshotUsesRic = false;
        pendingIdleSnapshotHandle = windowRef.setTimeout(runIdleSave, delayMs);
      } else {
        runIdleSave();
      }
    };
    const runIdleSave = () => {
      pendingIdleSnapshotHandle = null;
      pendingIdleSnapshotUsesRic = false;
      const latest = pendingIdleSnapshotState;
      if (!latest) return;
      // Avoid synchronous localStorage.setItem while user is actively scrolling on iOS Safari / WKWebView,
      // and stagger well past the 600ms post-scroll list flush window so they never collide in one frame.
      if (isUserInteracting()) {
        scheduleIdleSave(1250);
        return;
      }
      pendingIdleSnapshotState = null;
      flushCachedHubStateSnapshot(latest, now());
    };
    scheduleIdleSave(1100);
  }

  function scheduleDeltaRender() {
    if (windowRef && typeof windowRef.requestAnimationFrame === 'function') {
      if (pendingDeltaRenderRafId != null) return;
      pendingDeltaRenderRafId = windowRef.requestAnimationFrame(() => {
        pendingDeltaRenderRafId = null;
        renderAll();
        flushPendingDeepLink();
      });
      return;
    }
    renderAll();
    flushPendingDeepLink();
  }

  function cancelPendingDeltaRender() {
    if (pendingDeltaRenderRafId != null) {
      try { windowRef?.cancelAnimationFrame?.(pendingDeltaRenderRafId); } catch { }
      pendingDeltaRenderRafId = null;
    }
  }

  function loadCachedHubStateSnapshot() {
    if (isDemoMode || !storage) return null;
    try {
      const raw = storage.getItem('dsh_hub_state_cache_v1');
      if (!raw) return null;
      return restoreCachedHubStateSnapshot(JSON.parse(raw), now());
    } catch { }
    return null;
  }

  function closeSSE() {
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (seqMismatchResyncTimer) {
      clearTimeout(seqMismatchResyncTimer);
      seqMismatchResyncTimer = null;
    }
    if (sseSource) {
      try { sseSource.close(); } catch { }
      sseSource = null;
    }
    sseConnected = false;
    sseAnchoredSeq = 0;
    sseDesyncPendingReanchor = false;
  }

  function reloadWithFreshAppShell(targetBuild = '') {
    if (!windowRef || !windowRef.location) return false;
    if (targetBuild) {
      try {
        if (sessionStoreRef && sessionStoreRef.getItem('dsh_reloaded_ui_build') === targetBuild) return false;
        if (sessionStoreRef) sessionStoreRef.setItem('dsh_reloaded_ui_build', targetBuild);
      } catch { }
    }
    saveCachedHubStateSnapshot(getHubState(), { force: true });
    closeSSE();
    try {
      const nextUrl = new URL(windowRef.location.href);
      nextUrl.searchParams.set('_r', String(now()));
      windowRef.location.replace(nextUrl.toString());
      return true;
    } catch { }
    if (typeof windowRef.location.reload === 'function') {
      windowRef.location.reload();
      return true;
    }
    return false;
  }

  function triggerAppShellUpgradeReload(nextBuild) {
    if (!nextBuild || nextBuild === 'dev') return;
    pendingTargetUiBuild = nextBuild;
    const isHidden = Boolean(documentRef && documentRef.visibilityState === 'hidden');
    const walkBusy = Boolean(windowRef && (windowRef.__dshWalkModeOpen || windowRef.__dshWalkKeepAliveActive));
    if (!isHidden && !hasActiveUserInputInProgress() && !walkBusy) {
      if (reloadWithFreshAppShell(nextBuild)) {
        pendingBackgroundUiReload = false;
        return;
      }
    }
    pendingBackgroundUiReload = true;
  }

  function maybeApplyPendingForegroundUiReload() {
    if (!pendingBackgroundUiReload || !pendingTargetUiBuild) return false;
    if (documentRef && documentRef.visibilityState === 'hidden') return false;
    const walkBusy = Boolean(windowRef && (windowRef.__dshWalkKeepAliveActive || windowRef.__dshWalkModeOpen));
    if (hasActiveUserInputInProgress() || walkBusy) return false;
    if (lastPushTapSyncAt > 0 && now() - lastPushTapSyncAt < 2500) return false;
    const target = pendingTargetUiBuild;
    pendingBackgroundUiReload = false;
    return reloadWithFreshAppShell(target);
  }

  function handleSwUpdated(nextBuild) {
    const cleanBuild = String(nextBuild || '').trim();
    if (cleanBuild && cleanBuild !== 'dev' && initialUiBuild && cleanBuild !== initialUiBuild) {
      triggerAppShellUpgradeReload(cleanBuild);
    }
  }

  function applyHubState(nextState, { skipCache = false } = {}) {
    const incomingBuild = String(nextState?.build?.uiBuild || '').trim();
    if (incomingBuild && incomingBuild !== 'dev') {
      if (!initialUiBuild) {
        initialUiBuild = incomingBuild;
      } else if (initialUiBuild !== incomingBuild) {
        const staleBootMismatch = bootedFromHashedBundle;
        initialUiBuild = incomingBuild;
        const isHidden = Boolean(documentRef && documentRef.visibilityState === 'hidden');
        const walkKeepAlive = Boolean(windowRef && (windowRef.__dshWalkKeepAliveActive || windowRef.__dshWalkModeOpen));
        const recentPushTap = Boolean(lastPushTapSyncAt > 0 && now() - lastPushTapSyncAt < 2500);
        // Never trigger a page reload while transitioning/running in background: iOS freezes WKWebView
        // mid-boot, stranding the reloaded page with dead SSE until the user forces a refresh.
        if (staleBootMismatch && !isHidden && !recentPushTap && !hasActiveUserInputInProgress() && !walkKeepAlive) {
          if (reloadWithFreshAppShell(incomingBuild)) {
            return;
          }
        } else {
          pendingTargetUiBuild = incomingBuild;
          pendingBackgroundUiReload = true;
        }
      }
    }
    preservePreviewUiState(nextState);
    setHubState(nextState);
    renderAccessApprovalBanner();
    try {
      if (windowRef) {
        windowRef.__dshLastHubState = nextState;
        windowRef.__dshActiveSessionId = getActiveSessionId();
        if (typeof CustomEvent === 'function' && typeof windowRef.dispatchEvent === 'function') {
          windowRef.dispatchEvent(new CustomEvent('dsh:hub-state', { detail: nextState }));
        }
      }
    } catch { }
    if (!skipCache) {
      saveCachedHubStateSnapshot(nextState);
    }
  }

  async function fetchStateOnceWithTimeout(timeoutMs = 20000, { preferFull = false, noStore = false, cacheBust = false } = {}) {
    if (!hasLoadedInitialState && !preferFull) {
      const preloaded = windowRef ? windowRef.__dshPreloadState : null;
      if (preloaded) {
        windowRef.__dshPreloadState = null;
        if (preloaded.token === getToken() && now() - (preloaded.startedAt || 0) < 25000) {
          const preRes = await preloaded.promise;
          if (preRes?.__status === 401) {
            setAuthLockConfirmed(true);
            closeSSE();
            try { onAuthRevoked?.('unauthorized'); } catch { }
            const authEl = documentRef?.getElementById?.('authOverlay');
            if (authEl?.classList && (!authEl.classList.contains || !authEl.classList.contains('show'))) {
              authEl.classList.add('show');
            }
            throw new Error('Unauthorized');
          }
          if (preRes?.__status === 200 && preRes.data) {
            setAuthLockConfirmed(false);
            const authEl = documentRef?.getElementById?.('authOverlay');
            if (authEl?.classList && (!authEl.classList.contains || authEl.classList.contains('show'))) {
              authEl.classList.remove('show');
            }
            return preRes.data;
          }
        }
      }
    }
    const useFullEndpoint = hasLoadedInitialState || Boolean(preferFull);
    // Always fetch canonical `/api/state` (or `/api/state?lite=1`) without `?activeSession=` so
    // the local wire projection matches `/api/events?delta=1&tp=1` bit-for-bit; cold chats hydrate
    // via `/transcript?compact=1` into an isolated overlay without mutating `hubState`.
    const baseStateUrl = useFullEndpoint ? '/api/state' : '/api/state?lite=1';
    const stateUrl = cacheBust
      ? `${baseStateUrl}${baseStateUrl.includes('?') ? '&' : '?'}_w=${now()}`
      : baseStateUrl;
    const canAbort = typeof AbortController === 'function';
    const ctrl = canAbort ? new AbortController() : null;
    activeFetchController = ctrl;
    activeFetchStartedAt = now();
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch { } }, timeoutMs) : null;
    try {
      const fetchOpts = {};
      if (ctrl) fetchOpts.signal = ctrl.signal;
      if (noStore) fetchOpts.cache = 'no-store';
      const res = await apiFetch(stateUrl, fetchOpts);
      const json = await res.json();
      if (json && typeof json === 'object' && useFullEndpoint) {
        json.__isFullState = true;
      }
      return json;
    } finally {
      if (timer) clearTimeout(timer);
      if (activeFetchController === ctrl) {
        activeFetchController = null;
      }
    }
  }

  async function runSingleStateFetch({ silent = false, preferFull = false, wakeRetry = false } = {}) {
    const mySeq = ++stateFetchSeq;
    stateFetchInFlight = true;
    try {
      let data = null;
      let lastErr = null;
      const delays = Array.isArray(retryDelaysMs) && retryDelaysMs.length > 0 ? retryDelaysMs : [350, 900];
      const timeouts = Array.isArray(wakeTimeoutsMs) && wakeTimeoutsMs.length > 0
        ? wakeTimeoutsMs
        : [4000, 7000, 15000];
      const maxAttempts = wakeRetry ? Math.max(3, delays.length + 1) : 2;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const attemptTimeoutMs = wakeRetry
          ? (Number(timeouts[Math.min(attempt, timeouts.length - 1)]) || 7000)
          : 20000;
        try {
          data = await fetchStateOnceWithTimeout(attemptTimeoutMs, {
            preferFull,
            noStore: wakeRetry,
            cacheBust: wakeRetry && attempt > 0,
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const msg = err && err.message ? err.message : String(err);
          if (msg === 'Unauthorized' || msg === 'Superseded') throw err;
          if (mySeq < stateFetchSeq) {
            return { ok: true, superseded: true };
          }
          if (attempt < maxAttempts - 1 && !isBackgroundSyncPaused({ allowWakeGrace: wakeRetry })) {
            const waitMs = Number(delays[Math.min(attempt, delays.length - 1)]) || 350;
            await new Promise(r => setTimeout(r, waitMs));
            if (mySeq < stateFetchSeq) {
              return { ok: true, superseded: true };
            }
          } else {
            break;
          }
        }
      }
      if (lastErr) throw lastErr;
      if (mySeq < stateFetchSeq) {
        return { ok: true, superseded: true };
      }
      if (data && data.ok) {
        const isFullPayload = Boolean(data.__isFullState);
        delete data.__isFullState;
        hasLoadedInitialState = true;
        if (isFullPayload) {
          hasLoadedFullState = true;
        }
        lastStateFetchAt = now();
        consecutiveStateFetchFailures = 0;
        setConnectionBanner(false);
        applyHubState(data);
        if (isFullPayload) {
          recoverInterruptedOutboxEntries();
        }
        cancelPendingDeltaRender();
        renderAll();
        flushPendingDeepLink();
        void ensureLocalPushSubscriptionSynced();
        const fetchedSeq = Number(data.stateSeq || 0);
        const willRunFollowup = Boolean(
          inFlightNeedsFollowup &&
          !(inFlightFollowupMinSeq > 0 && fetchedSeq >= inFlightFollowupMinSeq)
        );
        const needSseReanchor = Boolean(
          !willRunFollowup &&
          sseSource &&
          !isBackgroundSyncPaused({ allowWakeGrace: wakeRetry }) &&
          (
            sseDesyncPendingReanchor ||
            (fetchedSeq > 0 && sseAnchoredSeq > 0 && fetchedSeq !== sseAnchoredSeq)
          )
        );
        if (isFullPayload && sseSource && sseUsingLite) {
          connectSSE();
        } else if (needSseReanchor) {
          connectSSE();
        }
        if (!hasLoadedFullState && !fullStateUpgradeQueued) {
          // 首屏用 lite=1 实现 0.2s 秒开列表后，立即在后台静默拉取一次完整热会话状态（48,000 字无截断），
          // 使得用户点开任何近期会话时第 0 秒就是 100% 完整正文，彻底消灭点进会话 1 秒后内容突变与跳动！
          fullStateUpgradeQueued = true;
          setTimeout(() => {
            fullStateUpgradeQueued = false;
            if ((getToken() || !isAuthLockConfirmed()) && !hasLoadedFullState && !stateFetchInFlight) {
              void fetchState({ silent: true, forceFresh: true });
            }
          }, 120);
        }
        return { ok: true };
      }
      return { ok: false, error: (data && data.error) || '服务端返回异常' };
    } catch (err) {
      if (mySeq < stateFetchSeq) {
        return { ok: true, superseded: true };
      }
      const message = err && err.message ? err.message : String(err);
      if (message === 'Superseded') {
        return { ok: true, superseded: true };
      }
      if (message !== 'Unauthorized') {
        consecutiveStateFetchFailures += 1;
        const sseHealthy = sseConnected && (now() - lastSseEventAt < 30000);
        const browserOffline = Boolean(navigatorRef && navigatorRef.onLine === false);
        if (browserOffline || (!sseHealthy && (!silent || consecutiveStateFetchFailures >= 2))) {
          setConnectionBanner(true);
        }
      }
      return { ok: false, unauthorized: message === 'Unauthorized', error: message };
    } finally {
      if (mySeq === stateFetchSeq) {
        stateFetchInFlight = false;
      }
    }
  }

  async function fetchState(opts = {}) {
    if (isDemoMode) {
      return { ok: true, demo: true };
    }
    const silent = Boolean(opts && typeof opts === 'object' && opts.silent);
    const forceFresh = Boolean(opts && typeof opts === 'object' && opts.forceFresh);
    const abortStale = Boolean(opts && typeof opts === 'object' && opts.abortStale);
    const preferFull = Boolean(opts && typeof opts === 'object' && opts.preferFull);
    const wakeRetry = Boolean(opts && typeof opts === 'object' && opts.wakeRetry);
    const minSeq = Number(opts && typeof opts === 'object' ? opts.minSeq : 0) || 0;
    const reqToken = getToken();
    if (inFlightStatePromise) {
      const preSleepSocketFetch = Boolean(
        abortStale &&
        activeFetchStartedAt > 0 &&
        lastWentHiddenAt > 0 &&
        activeFetchStartedAt <= lastWentHiddenAt
      );
      const stalledTooLong = Boolean(
        abortStale &&
        activeFetchStartedAt > 0 &&
        now() - activeFetchStartedAt >= 6000
      );
      if (reqToken !== inFlightStateToken || stalledTooLong || preSleepSocketFetch) {
        stateFetchSeq += 1;
        try { activeFetchController?.abort(); } catch { }
        activeFetchController = null;
        inFlightStatePromise = null;
        inFlightPreferFull = false;
        stateFetchInFlight = false;
        inFlightNeedsFollowup = false;
        inFlightFollowupMinSeq = 0;
      } else {
        if (forceFresh) {
          const fetchJustStarted = activeFetchStartedAt > 0 && now() - activeFetchStartedAt < 2500;
          const satisfiesFull = inFlightPreferFull || !preferFull;
          if (minSeq > 0) {
            inFlightNeedsFollowup = true;
            inFlightFollowupMinSeq = Math.max(inFlightFollowupMinSeq, minSeq);
          } else if (!fetchJustStarted || !satisfiesFull) {
            // Coalesce bursty wake triggers (e.g. native push tap + __dshOnAppForeground + visibilitychange
            // firing across 1-2s cross-ocean RTT) onto the single in-flight fetch instead of duplicating 175KB!
            inFlightNeedsFollowup = true;
            inFlightFollowupMinSeq = 0;
          }
          if (preferFull) {
            inFlightPreferFull = true;
          }
        }
        return inFlightStatePromise;
      }
    }
    inFlightStateToken = reqToken;
    inFlightPreferFull = Boolean(preferFull || hasLoadedInitialState);
    const currentPromise = (async () => {
      let res = await runSingleStateFetch({ silent, preferFull, wakeRetry });
      const latestSeq = Number(getHubState()?.stateSeq || 0);
      const alreadyCaughtUp = inFlightFollowupMinSeq > 0 && latestSeq >= inFlightFollowupMinSeq;
      if (inFlightNeedsFollowup && !alreadyCaughtUp && res?.ok && getToken() === reqToken) {
        const followupPreferFull = Boolean(preferFull || inFlightPreferFull);
        inFlightNeedsFollowup = false;
        inFlightFollowupMinSeq = 0;
        res = await runSingleStateFetch({ silent: true, preferFull: followupPreferFull, wakeRetry });
      }
      inFlightNeedsFollowup = false;
      inFlightFollowupMinSeq = 0;
      return res;
    })();
    inFlightStatePromise = currentPromise;
    try {
      return await currentPromise;
    } finally {
      if (inFlightStatePromise === currentPromise) {
        inFlightStatePromise = null;
        inFlightPreferFull = false;
      }
    }
  }

  function scheduleFallbackStateSync() {
    const triggeredAt = now();
    if (!sseConnected) {
      const runFallbackAndHeal = () => {
        void fetchState({ silent: true, forceFresh: true }).finally(() => {
          if (!isBackgroundSyncPaused({ allowWakeGrace: true }) && !sseConnected && !sseSource) {
            connectSSE();
          }
        });
      };
      setTimeout(runFallbackAndHeal, 250);
      setTimeout(runFallbackAndHeal, 900);
      return;
    }
    setTimeout(() => {
      if (lastSseStateAt < triggeredAt) {
        void fetchState({ silent: true, forceFresh: true });
      }
    }, 900);
  }

  function scheduleSeqMismatchResync(targetSeq = 0) {
    sseDesyncPendingReanchor = true;
    const nowMs = now();
    if (stateFetchInFlight) {
      inFlightNeedsFollowup = true;
      if (targetSeq > 0) {
        inFlightFollowupMinSeq = Math.max(inFlightFollowupMinSeq, targetSeq);
      }
      return;
    }
    if (nowMs - lastSeqMismatchResyncAt >= 1200) {
      lastSeqMismatchResyncAt = nowMs;
      void fetchState({ silent: true, forceFresh: true, minSeq: targetSeq });
      return;
    }
    if (!seqMismatchResyncTimer) {
      const waitMs = Math.max(200, 1200 - (nowMs - lastSeqMismatchResyncAt));
      seqMismatchResyncTimer = setTimeout(() => {
        seqMismatchResyncTimer = null;
        if (!stateFetchInFlight) {
          lastSeqMismatchResyncAt = now();
          void fetchState({ silent: true, forceFresh: true, minSeq: targetSeq });
        } else {
          inFlightNeedsFollowup = true;
          if (targetSeq > 0) {
            inFlightFollowupMinSeq = Math.max(inFlightFollowupMinSeq, targetSeq);
          }
        }
      }, waitMs);
    }
  }

  function isBackgroundSyncPaused({ allowWakeGrace = false } = {}) {
    if (allowWakeGrace && isWakeGraceActive()) return false;
    return Boolean(
      documentRef &&
      documentRef.visibilityState === 'hidden' &&
      !(windowRef && windowRef.__dshWalkKeepAliveActive)
    );
  }

  function connectSSE() {
    if (isDemoMode) return;
    if (urlParams && urlParams.get('nosse') === '1') return;
    if (!getToken() && isAuthLockConfirmed()) return;
    if (!EventSourceImpl) return;
    onSseConnectGoalCopilotProbe();
    const prevSseEventAt = lastSseEventAt;
    closeSSE();
    const tk = getToken();
    const currentState = getHubState();
    const knownSeq = hasLoadedInitialState ? Number(currentState?.stateSeq || 0) : 0;
    const knownBootId = hasLoadedInitialState ? String(currentState?.serverBootId || '').trim() : '';
    sseAnchoredSeq = knownSeq;
    sseDesyncPendingReanchor = false;
    sseUsingLite = !hasLoadedFullState;
    const url =
      '/api/events?initial=0&delta=1&tp=1&resync=1' +
      (sseUsingLite ? '&lite=1' : '') +
      (knownSeq > 0 ? '&seq=' + encodeURIComponent(String(knownSeq)) : '') +
      (knownBootId ? '&boot=' + encodeURIComponent(knownBootId) : '') +
      (tk ? '&token=' + encodeURIComponent(tk) : '');
    try {
      lastSseConnectAttemptAt = now();
      const thisSource = new EventSourceImpl(url);
      sseSource = thisSource;
      thisSource.onopen = () => {
        if (sseSource !== thisSource) return;
        const hadRecentFetchFailure = consecutiveStateFetchFailures > 0;
        sseConnected = true;
        sseRotatingUntil = 0;
        sseErrorCount = 0;
        lastSseEventAt = now();
        consecutiveStateFetchFailures = 0;
        setConnectionBanner(false);
        if (
          !stateFetchInFlight &&
          (!hasLoadedInitialState ||
            hadRecentFetchFailure ||
            (prevSseEventAt > 0 && now() - prevSseEventAt > 15000 && now() - lastStateFetchAt > 4000))
        ) {
          void fetchState({ silent: hasLoadedInitialState, forceFresh: hadRecentFetchFailure });
        }
      };
      thisSource.onerror = () => {
        if (sseSource !== thisSource) return;
        sseConnected = false;
        closeSSE();
        if (isDemoMode || (!getToken() && isAuthLockConfirmed())) return;
        if (isBackgroundSyncPaused()) return;
        sseErrorCount = Math.min(sseErrorCount + 1, 6);
        const backoffMs = Math.min(12000, Math.round(1000 * Math.pow(1.6, sseErrorCount - 1)));
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          if (!sseConnected && !isBackgroundSyncPaused()) {
            connectSSE();
          }
        }, backoffMs);
      };
      thisSource.addEventListener('ping', evt => {
        if (sseSource !== thisSource) return;
        sseConnected = true;
        sseRotatingUntil = 0;
        sseErrorCount = 0;
        lastSseEventAt = now();
        consecutiveStateFetchFailures = 0;
        setConnectionBanner(false);
        try {
          if (evt?.data && hasLoadedInitialState && !stateFetchInFlight && now() - lastPingSeqResyncAt > 1500) {
            const pingData = JSON.parse(evt.data);
            const serverSeq = Number(pingData?.stateSeq || 0);
            const serverBootId = String(pingData?.serverBootId || '').trim();
            const curState = getHubState();
            const localSeq = Number(curState?.stateSeq || 0);
            const localBootId = String(curState?.serverBootId || '').trim();
            const bootChanged = Boolean(serverBootId && localBootId && serverBootId !== localBootId);
            if (bootChanged) {
              sseDesyncPendingReanchor = true;
              lastPingSeqResyncAt = now();
              void fetchState({ silent: true, forceFresh: true });
            } else if (serverSeq > 0 && localSeq > 0 && serverSeq === localSeq) {
              sseAnchoredSeq = serverSeq;
            } else if (serverSeq > 0 && localSeq > 0 && serverSeq !== localSeq) {
              sseDesyncPendingReanchor = true;
              lastPingSeqResyncAt = now();
              void fetchState({ silent: true, forceFresh: true, minSeq: serverSeq });
            }
          }
        } catch { }
      });
      thisSource.addEventListener('resync', evt => {
        if (sseSource !== thisSource) return;
        sseConnected = true;
        sseRotatingUntil = 0;
        sseErrorCount = 0;
        lastSseEventAt = now();
        consecutiveStateFetchFailures = 0;
        setConnectionBanner(false);
        let targetSeq = 0;
        try {
          const parsed = evt?.data ? JSON.parse(evt.data) : null;
          targetSeq = Number(parsed?.stateSeq || 0);
        } catch { }
        sseDesyncPendingReanchor = true;
        void fetchState({ silent: true, forceFresh: true, minSeq: targetSeq });
      });
      thisSource.addEventListener('rotate', () => {
        if (sseSource !== thisSource) return;
        sseRotatingUntil = now() + 5000;
        connectSSE();
      });
      thisSource.addEventListener('auth_revoked', evt => {
        if (sseSource !== thisSource) return;
        let reason = 'member_revoked';
        try {
          const parsed = evt?.data ? JSON.parse(evt.data) : null;
          if (parsed?.reason) reason = String(parsed.reason);
        } catch { }
        closeSSE();
        setAuthLockConfirmed(true);
        try { onAuthRevoked?.(reason); } catch { }
      });
      thisSource.addEventListener('approval_fast', evt => {
        if (sseSource !== thisSource) return;
        try {
          sseConnected = true;
          sseRotatingUntil = 0;
          sseErrorCount = 0;
          lastSseEventAt = now();
          consecutiveStateFetchFailures = 0;
          setConnectionBanner(false);
          const payload = evt?.data ? JSON.parse(evt.data) : null;
          if (payload && payload.ok && typeof onFastApprovalUpdate === 'function') {
            onFastApprovalUpdate(payload);
          }
        } catch { }
      });
      thisSource.addEventListener('state_delta', evt => {
        if (sseSource !== thisSource) return;
        try {
          sseConnected = true;
          sseRotatingUntil = 0;
          sseErrorCount = 0;
          const nowEvt = now();
          lastSseEventAt = nowEvt;
          consecutiveStateFetchFailures = 0;
          setConnectionBanner(false);
          if (!hasLoadedInitialState) {
            inFlightNeedsFollowup = true;
            if (!stateFetchInFlight) {
              void fetchState({ silent: true, forceFresh: true });
            }
            return;
          }
          const delta = JSON.parse(evt.data);
          const merged = applyStateDelta(getHubState(), delta);
          if (!merged.ok) {
            scheduleSeqMismatchResync(Number(delta?.stateSeq || 0));
            return;
          }
          lastSseStateAt = nowEvt;
          if (!merged.stale) {
            const nextDeltaSeq = Number(delta?.stateSeq || 0);
            if (nextDeltaSeq > 0) sseAnchoredSeq = nextDeltaSeq;
          }
          if (!merged.noop) {
            lastStateFetchAt = nowEvt;
            applyHubState(merged.state, { skipCache: Boolean(merged.metaOnly) });
            if (!merged.metaOnly) {
              scheduleDeltaRender();
            }
          }
        } catch { }
      });
      thisSource.addEventListener('state', evt => {
        if (sseSource !== thisSource) return;
        try {
          sseConnected = true;
          sseRotatingUntil = 0;
          sseErrorCount = 0;
          const nowEvt = now();
          lastSseEventAt = nowEvt;
          lastSseStateAt = nowEvt;
          consecutiveStateFetchFailures = 0;
          setConnectionBanner(false);
          const data = JSON.parse(evt.data);
          if (data.ok) {
            hasLoadedInitialState = true;
            const fullEvtSeq = Number(data?.stateSeq || 0);
            if (fullEvtSeq > 0) sseAnchoredSeq = fullEvtSeq;
            sseDesyncPendingReanchor = false;
            lastStateFetchAt = nowEvt;
            applyHubState(data);
            renderAll();
            flushPendingDeepLink();
          }
        } catch { }
      });
    } catch { }
  }

  function manualReconnectNow() {
    setConnectionBanner(true, '🔄 正在重新连接总控台…');
    closeSSE();
    void fetchState({ forceFresh: true, abortStale: true, preferFull: true }).finally(() => {
      connectSSE();
    });
  }

  function resumeForegroundSync({ resetTransforms = false, fromBackground = false, force = false } = {}) {
    clearHomeScreenAppBadge();
    if (resetTransforms && documentRef) {
      const chatEl = documentRef.getElementById('chatFullscreen');
      if (chatEl && chatEl.style) {
        chatEl.style.transition = '';
        chatEl.style.transform = '';
      }
    }
    const resumedFromHidden = Boolean(fromBackground || wasHiddenSinceLastSync);
    wasHiddenSinceLastSync = false;
    if (resumedFromHidden || force) {
      markWakeIntent(15000);
    }
    if (!getToken() || isAuthLockConfirmed()) return;
    // Deduplicate iOS native wake burst: WebShellView invokes flushPendingTapIfPossible()
    // followed milliseconds later by __dshOnAppForeground() and WebKit visibilitychange.
    if (
      lastPushTapSyncAt > 0 &&
      now() - lastPushTapSyncAt < 1000 &&
      (stateFetchInFlight || (lastStateFetchAt >= lastPushTapSyncAt && sseConnected))
    ) {
      return;
    }
    if (maybeApplyPendingForegroundUiReload()) {
      return;
    }
    const idleMs = now() - lastSseEventAt;
    const needReconnect = !sseConnected || idleMs > 5000;
    const shouldReconnect = needReconnect || resumedFromHidden || (Boolean(force) && idleMs > 3000);
    const needFetch = Boolean(force) || shouldReconnect || idleMs > 1500;
    if (shouldReconnect) {
      closeSSE();
    }
    if (needFetch) {
      void fetchState({
        silent: true,
        forceFresh: true,
        abortStale: true,
        wakeRetry: true,
        preferFull: hasLoadedInitialState || Boolean(getActiveSessionId()),
      }).finally(() => {
        if (isBackgroundSyncPaused({ allowWakeGrace: true })) return;
        if (shouldReconnect || !sseConnected) {
          connectSSE();
        }
      });
    } else if (shouldReconnect) {
      connectSSE();
    }
  }

  function handlePushNotificationSync({
    onAfterFetch = null,
    coalesceIfInFlight = false,
    forceReconnect = false,
    preferFull = false,
  } = {}) {
    wasHiddenSinceLastSync = false;
    markWakeIntent(15000);
    if (forceReconnect) {
      lastPushTapSyncAt = now();
    }
    const needSse = Boolean(forceReconnect) || !sseConnected || now() - lastSseEventAt > 4000;
    if (needSse) closeSSE();
    const stalledFetch = Boolean(
      stateFetchInFlight &&
      activeFetchStartedAt > 0 &&
      now() - activeFetchStartedAt >= 6000
    );
    if (coalesceIfInFlight && stateFetchInFlight && !stalledFetch) {
      inFlightNeedsFollowup = true;
      if (needSse || typeof onAfterFetch === 'function') {
        void inFlightStatePromise?.finally(() => {
          if (typeof onAfterFetch === 'function') onAfterFetch();
          if (!isBackgroundSyncPaused({ allowWakeGrace: true }) && (needSse || !sseConnected)) connectSSE();
        });
      }
      return;
    }
    const tapStamp = lastPushTapSyncAt;
    void fetchState({
      silent: true,
      forceFresh: true,
      abortStale: true,
      wakeRetry: true,
      preferFull: Boolean(preferFull || forceReconnect),
    }).then(res => {
      if (forceReconnect && res && !res.ok && !res.superseded && lastPushTapSyncAt === tapStamp) {
        lastPushTapSyncAt = 0;
      }
    }).finally(() => {
      if (typeof onAfterFetch === 'function') onAfterFetch();
      if (!isBackgroundSyncPaused({ allowWakeGrace: true }) && (needSse || !sseConnected)) connectSSE();
    });
  }

  function runWatchdogTick() {
    if (now() < sseRotatingUntil) return;
    if (!hasLoadedInitialState) return;
    if (!getToken() && isAuthLockConfirmed()) return;
    if (isBackgroundSyncPaused()) return;
    const sseConnecting = Boolean(sseSource && sseSource.readyState === 0 && now() - lastSseConnectAttemptAt < 15000);
    if (sseConnecting) return;
    const staleSse = !sseConnected || (lastSseEventAt > 0 && now() - lastSseEventAt > STALE_SSE_TIMEOUT_MS);
    if (!stateFetchInFlight && staleSse) {
      if (sseConnected && lastSseEventAt > 0 && now() - lastSseEventAt > STALE_SSE_TIMEOUT_MS) {
        closeSSE();
      }
      void fetchState({ silent: true, forceFresh: true }).finally(() => {
        if (isBackgroundSyncPaused()) return;
        const stillConnecting = Boolean(sseSource && sseSource.readyState === 0 && now() - lastSseConnectAttemptAt < 15000);
        if (!stillConnecting && (!sseConnected || (lastSseEventAt > 0 && now() - lastSseEventAt > STALE_SSE_TIMEOUT_MS)) && !sseReconnectTimer) {
          connectSSE();
        }
      });
    } else if (!stateFetchInFlight && !sseSource && !sseConnected && !sseReconnectTimer) {
      connectSSE();
    }
  }

  function attachLifecycleListeners() {
    if (windowRef) {
      windowRef.addEventListener('online', () => {
        setConnectionBanner(false);
        closeSSE();
        void fetchState({ silent: true, forceFresh: true, abortStale: true }).finally(() => {
          if (!isBackgroundSyncPaused()) {
            connectSSE();
          }
        });
      });
      windowRef.addEventListener('offline', () => {
        closeSSE();
        setConnectionBanner(true, '⚠️ 当前手机网络已断开，恢复网络后将自动重连');
      });
      windowRef.addEventListener('pagehide', () => {
        wasHiddenSinceLastSync = true;
        lastWentHiddenAt = now();
        clearWakeIntent();
        saveCachedHubStateSnapshot(getHubState(), { force: true });
      });
      windowRef.addEventListener('focus', () => {
        clearHomeScreenAppBadge();
      });
      windowRef.addEventListener('pageshow', evt => {
        const cameFromHidden = wasHiddenSinceLastSync || Boolean(evt && evt.persisted);
        wasHiddenSinceLastSync = false;
        resumeForegroundSync({ resetTransforms: Boolean(evt && evt.persisted), fromBackground: cameFromHidden });
      });
    }
    if (documentRef) {
      documentRef.addEventListener('visibilitychange', () => {
        if (documentRef.visibilityState === 'visible') {
          const cameFromHidden = wasHiddenSinceLastSync;
          wasHiddenSinceLastSync = false;
          resumeForegroundSync({ fromBackground: cameFromHidden });
        } else {
          wasHiddenSinceLastSync = true;
          lastWentHiddenAt = now();
          clearWakeIntent();
          saveCachedHubStateSnapshot(getHubState(), { force: true });
          // Never call reloadWithFreshAppShell while entering background on iOS: WKWebView suspends
          // mid-reload and leaves the freshly booted page stranded with dead SSE. Defer until visible.
        }
      });
    }
  }

  function startWatchdog(intervalMs = 5000) {
    if (watchdogTimer) clearInterval(watchdogTimer);
    watchdogTimer = setInterval(runWatchdogTick, intervalMs);
    return watchdogTimer;
  }

  function stopWatchdog() {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  return {
    setConnectionBanner,
    saveCachedHubStateSnapshot,
    loadCachedHubStateSnapshot,
    reloadWithFreshAppShell,
    triggerAppShellUpgradeReload,
    handleSwUpdated,
    applyHubState,
    fetchState,
    scheduleFallbackStateSync,
    scheduleSeqMismatchResync,
    connectSSE,
    closeSSE,
    manualReconnectNow,
    resumeForegroundSync,
    handlePushNotificationSync,
    attachLifecycleListeners,
    startWatchdog,
    stopWatchdog,
    runWatchdogTick,
    getLastSyncActivityAt: () => Math.max(lastSseEventAt, lastStateFetchAt),
    isSseHealthy: () => Boolean(sseConnected && now() - lastSseEventAt < STALE_SSE_TIMEOUT_MS),
    isSseConnected: () => sseConnected,
    isStateFetchInFlight: () => stateFetchInFlight,
    getActiveFetchAgeMs: () => (stateFetchInFlight && activeFetchStartedAt > 0 ? Math.max(0, now() - activeFetchStartedAt) : 0),
    getLastSseEventAt: () => lastSseEventAt,
    hasLoadedInitialState: () => hasLoadedInitialState,
    hasLoadedFullState: () => hasLoadedFullState,
    isPendingBackgroundUiReload: () => pendingBackgroundUiReload,
  };
}
