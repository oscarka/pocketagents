const PERF_LAST_BOOT_KEY = 'dsh_perf_last_boot_ts_v1';
const PERF_LAST_EXIT_KEY = 'dsh_perf_last_exit_ts_v1';
const REPORT_COOLDOWN_MS = 20_000;
const POST_EXIT_MONITOR_MS = 4000;
const UNEXPECTED_RELOAD_EXIT_WINDOW_MS = 8000;
const RAPID_RELOAD_BOOT_WINDOW_MS = 45_000;

function detectPerfSource(navigatorRef, windowRef) {
  const ua = String(navigatorRef?.userAgent || '');
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(navigatorRef?.maxTouchPoints || 0) > 1);
  if (windowRef?.webkit?.messageHandlers?.pocketAgentsNative) return 'ios-native-web';
  const standalone = Boolean(
    navigatorRef?.standalone ||
    windowRef?.matchMedia?.('(display-mode: standalone)')?.matches,
  );
  if (isIos) return standalone ? 'ios-pwa' : 'ios-safari';
  return standalone ? 'web-pwa' : 'web';
}

function readNavigationType(performanceRef) {
  try {
    const entries = performanceRef?.getEntriesByType?.('navigation');
    if (Array.isArray(entries) && entries[0]?.type) return String(entries[0].type);
  } catch { }
  return 'navigate';
}

export function createPerfDiagReporter(deps = {}) {
  const {
    windowRef = typeof window !== 'undefined' ? window : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    historyRef = typeof history !== 'undefined' ? history : null,
    performanceRef = typeof performance !== 'undefined' ? performance : null,
    sessionStorageRef = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    apiFetch,
    isEnabled = () => true,
    isDesktopSplitLayout = () => false,
    isChatOpen = () => false,
    usesBrowserHistoryForOverlays = () => true,
    getUiBuild = () => '',
    now = () => Date.now(),
    perfNow = () => (typeof performanceRef?.now === 'function' ? performanceRef.now() : now()),
  } = deps;

  let lastReportAt = 0;
  let activeMonitorCancel = null;
  let bootChecked = false;
  const bootAtMs = now();
  let prevBootTs = 0;
  let prevExitTs = 0;
  try {
    prevBootTs = Number(sessionStorageRef?.getItem?.(PERF_LAST_BOOT_KEY) || 0) || 0;
    prevExitTs = Number(sessionStorageRef?.getItem?.(PERF_LAST_EXIT_KEY) || 0) || 0;
    sessionStorageRef?.setItem?.(PERF_LAST_BOOT_KEY, String(bootAtMs));
  } catch { }

  function sendDiag(payload, { bypassCooldown = false } = {}) {
    if (typeof apiFetch !== 'function' || !isEnabled()) return;
    const t = now();
    if (!bypassCooldown && lastReportAt > 0 && t - lastReportAt < REPORT_COOLDOWN_MS) return;
    lastReportAt = t;
    const source = detectPerfSource(navigatorRef, windowRef);
    const body = {
      at: t,
      source,
      version: String(getUiBuild() || '').slice(0, 24),
      ...payload,
    };
    try {
      void Promise.resolve(
        apiFetch('/api/perf/diag', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: true,
        }),
      ).catch(() => { });
    } catch { }
  }

  function checkBootReload({ hadRecoveryParam = false } = {}) {
    if (bootChecked || !isEnabled()) return false;
    bootChecked = true;
    const navType = readNavigationType(performanceRef);
    const msSinceExit = prevExitTs > 0 ? bootAtMs - prevExitTs : -1;
    const msSinceBoot = prevBootTs > 0 ? bootAtMs - prevBootTs : -1;
    const postExitReload = !hadRecoveryParam && msSinceExit >= 0 && msSinceExit < UNEXPECTED_RELOAD_EXIT_WINDOW_MS;
    const rapidReload = !hadRecoveryParam && navType === 'reload' && msSinceBoot >= 0 && msSinceBoot < RAPID_RELOAD_BOOT_WINDOW_MS;
    const backForwardReload = navType === 'back_forward';
    if (!postExitReload && !rapidReload && !backForwardReload) return false;
    const reason = backForwardReload
      ? 'back_forward'
      : postExitReload
        ? 'post_exit_reload'
        : 'rapid_reload';
    sendDiag(
      {
        event: 'unexpected_reload',
        navType,
        detail: `reason=${reason} nav=${navType} sinceExit=${msSinceExit}ms sinceBoot=${msSinceBoot}ms histLen=${Number(historyRef?.length || 0)} histPush=${usesBrowserHistoryForOverlays() ? 1 : 0}`,
      },
      { bypassCooldown: true },
    );
    return true;
  }

  function cancelActiveMonitor() {
    if (typeof activeMonitorCancel === 'function') {
      const fn = activeMonitorCancel;
      activeMonitorCancel = null;
      fn();
    }
  }

  function onChatExited({ sessionId = '' } = {}) {
    try {
      sessionStorageRef?.setItem?.(PERF_LAST_EXIT_KEY, String(now()));
    } catch { }
    cancelActiveMonitor();
    if (!isEnabled() || isDesktopSplitLayout()) return;
    const raf = windowRef?.requestAnimationFrame?.bind(windowRef);
    const caf = windowRef?.cancelAnimationFrame?.bind(windowRef);
    if (typeof raf !== 'function') return;

    let cancelled = false;
    let rafId = 0;
    const startedAt = perfNow();
    let prevTs = startedAt;
    let maxDt = 0;
    let drops50 = 0;
    let drops80 = 0;
    let frames = 0;
    let dormantAtMs = -1;
    let nodesAt500 = -1;
    const vp = documentRef?.getElementById?.('mainViewport') || null;
    let lastScrollTop = vp ? Number(vp.scrollTop || 0) : 0;
    let scrollDelta = 0;

    const onVisibilityChange = () => {
      if (documentRef?.visibilityState === 'hidden') {
        cancelActiveMonitor();
      }
    };
    documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);

    activeMonitorCancel = () => {
      cancelled = true;
      if (rafId && typeof caf === 'function') caf(rafId);
      rafId = 0;
      documentRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
    };

    const tick = () => {
      if (cancelled) return;
      if (documentRef?.visibilityState === 'hidden' || isChatOpen()) {
        cancelActiveMonitor();
        return;
      }
      const curTs = perfNow();
      const dt = curTs - prevTs;
      prevTs = curTs;
      const elapsed = curTs - startedAt;
      frames += 1;
      if (dt > maxDt) maxDt = dt;
      if (dt >= 50) drops50 += 1;
      if (dt >= 80) drops80 += 1;
      if (vp) {
        const st = Number(vp.scrollTop || 0);
        scrollDelta += Math.abs(st - lastScrollTop);
        lastScrollTop = st;
      }
      if (dormantAtMs < 0) {
        const fs = documentRef?.getElementById?.('chatFullscreen');
        if (fs?.classList?.contains?.('chat-dormant')) dormantAtMs = Math.round(elapsed);
      }
      if (nodesAt500 < 0 && elapsed >= 500) {
        const box = documentRef?.getElementById?.('chatMessages');
        nodesAt500 = box ? box.childElementCount : 0;
      }
      if (elapsed < POST_EXIT_MONITOR_MS) {
        rafId = raf(tick);
        return;
      }
      cancelActiveMonitor();
      if (maxDt < 80 && drops50 < 3) return;
      const box = documentRef?.getElementById?.('chatMessages');
      const fs = documentRef?.getElementById?.('chatFullscreen');
      const nodesEnd = box ? box.childElementCount : 0;
      const dormantNow = Boolean(fs?.classList?.contains?.('chat-dormant'));
      sendDiag({
        event: 'post_exit_scroll_jank',
        maxFrameMs: Math.round(maxDt),
        drops50,
        drops80,
        detail: `sid=${String(sessionId || '').slice(0, 12)} frames=${frames} scrollPx=${Math.round(scrollDelta)} dormant=${dormantNow ? 1 : 0}@${dormantAtMs}ms nodes=${nodesAt500}->${nodesEnd} histPush=${usesBrowserHistoryForOverlays() ? 1 : 0}`,
      });
    };

    rafId = raf(tick);
  }

  return {
    checkBootReload,
    onChatExited,
    cancelActiveMonitor,
  };
}
