import { esc, escJsStr, formatTime } from '../utils/format.ts';
import {
  renderHarnessBadgeHtml,
  formatCompactProjectLabel,
  buildShortHostNameMap,
  stripRedundantProjectPrefix,
  isHostLiveOnline,
} from '../utils/session-labels.js';
import { isTriageEligibleSession } from '../triage-deck.js';
import {
  getEffectiveReadingBookmark,
} from '../utils/readingBookmarks.js';

export function createSessionListRenderer(deps = {}) {
  const {
    isDemoMode = false,
    getHubState = () => ({ hosts: [] }),
    getLangPref = () => 'zh',
    applyLangToDom = null,
    getCurrentHostId = () => 'ALL_HOSTS',
    getCurrentProject = () => 'ALL',
    setCurrentProject = () => {},
    getActiveSessionId = () => '',
    getSearchQuery = () => '',
    getToken = () => '',
    isAuthLockConfirmed = () => false,
    hasLoadedInitialState = () => false,
    getReadingBookmarks = () => ({}),
    getCompletedReadingSigs = () => ({}),
    reconcileReadingBookmarks = null,
    getNormalizedSessions = () => [],
    renderAddHostPanelHtml = () => '',
    isRelayRendererReady = () => true,
    renderHomeTopRelaysHtml = () => '',
    renderHomeSettledRelaysHtml = () => '',
    clearSearch = () => {},
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = deps;

  let lastRenderedStripKey = '';
  let lastRenderedListKey = '';
  let lastRenderedFilterKey = '';
  let lastRenderedStructureKey = '';
  let lastRenderedBannersKey = '';
  let lastRenderedRelayTopSig = '';
  let lastRenderedRelaySettledSig = '';
  let lastRenderedRowsSig = '';
  let lastRenderedRowSigById = new Map();
  let listScrollWatcherAttachedEl = null;
  let listTouchActive = false;
  let listTouchStartedAt = 0;
  let lastListScrollAt = 0;
  let exitTransitionFreezeUntil = 0;
  let pendingListRenderAfterScroll = false;
  let pendingDeferredFlushFn = null;
  let pendingListFlushTimer = null;
  const LIST_SCROLL_SETTLE_MS = 600;

  function freezeForExitTransition(durationMs = 300) {
    exitTransitionFreezeUntil = Math.max(exitTransitionFreezeUntil, now() + Math.max(0, Number(durationMs) || 0));
  }

  function clearPendingListFlush() {
    if (pendingListFlushTimer) {
      clearTimeout(pendingListFlushTimer);
      pendingListFlushTimer = null;
    }
  }

  function isListUserScrolling() {
    const nowMs = now();
    if (listTouchActive && listTouchStartedAt > 0 && nowMs - listTouchStartedAt > 4000) {
      listTouchActive = false;
    }
    return Boolean(
      listTouchActive ||
      (lastListScrollAt > 0 && nowMs - lastListScrollAt < LIST_SCROLL_SETTLE_MS) ||
      (exitTransitionFreezeUntil > 0 && nowMs < exitTransitionFreezeUntil)
    );
  }

  function scheduleListScrollFlush() {
    clearPendingListFlush();
    const setT = windowRef?.setTimeout || setTimeout;
    const nowMs = now();
    const activeScrollOrTouch = Boolean(
      listTouchActive ||
      (lastListScrollAt > 0 && nowMs - lastListScrollAt < LIST_SCROLL_SETTLE_MS)
    );
    const delayMs = !activeScrollOrTouch && exitTransitionFreezeUntil > nowMs
      ? Math.max(40, Math.min(LIST_SCROLL_SETTLE_MS + 40, exitTransitionFreezeUntil - nowMs + 20))
      : LIST_SCROLL_SETTLE_MS + 40;
    pendingListFlushTimer = setT(() => {
      pendingListFlushTimer = null;
      if (!pendingListRenderAfterScroll) return;
      if (isListUserScrolling()) {
        scheduleListScrollFlush();
        return;
      }
      pendingListRenderAfterScroll = false;
      const customFlush = pendingDeferredFlushFn;
      pendingDeferredFlushFn = null;
      if (typeof customFlush === 'function') {
        customFlush();
      } else {
        renderSessionList();
      }
    }, delayMs);
    if (typeof pendingListFlushTimer?.unref === 'function') {
      pendingListFlushTimer.unref();
    }
  }

  function deferRenderWhileScrolling(flushFn = null) {
    pendingListRenderAfterScroll = true;
    if (typeof flushFn === 'function') {
      pendingDeferredFlushFn = flushFn;
    }
    scheduleListScrollFlush();
  }

  function ensureListScrollWatcher(viewport) {
    if (!viewport || viewport === listScrollWatcherAttachedEl || typeof viewport.addEventListener !== 'function') {
      return;
    }
    listScrollWatcherAttachedEl = viewport;
    viewport.addEventListener('touchstart', () => {
      listTouchActive = true;
      listTouchStartedAt = now();
      lastListScrollAt = listTouchStartedAt;
    }, { passive: true });
    const onTouchRelease = () => {
      if (!listTouchActive) return;
      listTouchActive = false;
      listTouchStartedAt = 0;
      lastListScrollAt = now();
      if (pendingListRenderAfterScroll) scheduleListScrollFlush();
    };
    viewport.addEventListener('touchend', onTouchRelease, { passive: true });
    viewport.addEventListener('touchcancel', onTouchRelease, { passive: true });
    if (windowRef && typeof windowRef.addEventListener === 'function') {
      windowRef.addEventListener('touchend', onTouchRelease, { passive: true });
      windowRef.addEventListener('touchcancel', onTouchRelease, { passive: true });
    }
    viewport.addEventListener('scroll', () => {
      lastListScrollAt = now();
      if (pendingListRenderAfterScroll) scheduleListScrollFlush();
    }, { passive: true });
  }

  function invalidate() {
    lastRenderedStripKey = '';
    lastRenderedListKey = '';
    lastRenderedFilterKey = '';
    lastRenderedStructureKey = '';
    lastRenderedBannersKey = '';
    lastRenderedRelayTopSig = '';
    lastRenderedRelaySettledSig = '';
    lastRenderedRowsSig = '';
    lastRenderedRowSigById = new Map();
  }

  function renderProjectStrip(sessionsArg) {
    if (documentRef?.body?.classList?.contains?.('mobile-chat-open')) {
      return;
    }
    const sessions = Array.isArray(sessionsArg) ? sessionsArg : getNormalizedSessions();
    if (typeof reconcileReadingBookmarks === 'function') {
      reconcileReadingBookmarks(sessions);
    }
    const readingBookmarks = getReadingBookmarks();
    const completedReadingSigs = getCompletedReadingSigs();
    const sessionReadState = getHubState()?.sessionReadState || null;
    const hubStateForStrip = getHubState();
    const relayCount = hubStateForStrip?.role === 'member'
      ? 0
      : (Array.isArray(hubStateForStrip?.relays) ? hubStateForStrip.relays.length : 0);
    const currentProject = getCurrentProject();
    const triageCount = sessions.filter(isTriageEligibleSession).length;
    const activeCount = sessions.filter(s => s.hostOnline !== false && (s.status === 'running' || s.status === 'approval')).length;
    const unreadCount = sessions.filter(s => s.hasUnreadConclusion || s.isUnreadInterrupted).length;
    const readingCount = sessions.filter(s => Boolean(getEffectiveReadingBookmark(readingBookmarks, s, { completedMap: completedReadingSigs, sessionReadState }))).length;
    const agyCount = sessions.filter(s => s.harness === 'antigravity-ide').length;
    const codexCount = sessions.filter(s => s.harness === 'codex').length;
    const workbuddyCount = sessions.filter(s => s.harness === 'workbuddy').length;
    const doubaoCount = sessions.filter(s => s.harness === 'doubao').length;
    const claudeCount = sessions.filter(s => s.harness === 'claude').length;
    const dshCount = sessions.filter(s => s.harness === 'dsh').length;

    const counts = {};
    for (const s of sessions) {
      counts[s.project] = (counts[s.project] || 0) + 1;
    }
    const projects = Object.keys(counts);
    const strip = documentRef?.getElementById('projectStrip');
    if (!strip) return;
    const nowDate = new Date(now());
    const todayKey = `${nowDate.getFullYear()}-${nowDate.getMonth() + 1}-${nowDate.getDate()}`;
    const stripKey = `${todayKey}:${currentProject}:${sessions.length}:${relayCount}:${triageCount}:${activeCount}:${unreadCount}:${readingCount}:${agyCount}:${codexCount}:${workbuddyCount}:${doubaoCount}:${claudeCount}:${dshCount}:${projects.map(p => `${p}:${counts[p]}`).join(',')}`;
    if (stripKey === lastRenderedStripKey && strip.children && strip.children.length > 0) return;
    lastRenderedStripKey = stripKey;
    const prevScrollLeft = strip.scrollLeft || 0;

    const smartPills = [
      `<button class="filter-pill smart-pill ${currentProject === 'SMART_ACTIVE' ? 'active' : ''}" onclick="selectProject('SMART_ACTIVE')">🟢 运行中 <span class="count">${activeCount}</span></button>`,
      `<button class="filter-pill smart-pill ${currentProject === 'SMART_UNREAD' ? 'active' : ''}" onclick="selectProject('SMART_UNREAD')">🔵 已出结论 <span class="count">${unreadCount}</span></button>`,
    ];
    if (relayCount > 0 || currentProject === 'SMART_RELAYS') {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'SMART_RELAYS' ? 'active' : ''}" onclick="selectProject('SMART_RELAYS')">🔁 闭环 <span class="count">${relayCount}</span></button>`);
    }
    if (readingCount > 0 || currentProject === 'SMART_READING') {
      smartPills.push(`<button class="filter-pill smart-pill reading-smart-pill ${currentProject === 'SMART_READING' ? 'active' : ''}" onclick="selectProject('SMART_READING')">📖 待读 <span class="count">${readingCount}</span></button>`);
    }
    if (agyCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_AGY_IDE' ? 'active' : ''}" onclick="selectProject('HARNESS_AGY_IDE')">${renderHarnessBadgeHtml('antigravity-ide', 'pill')} IDE <span class="count">${agyCount}</span></button>`);
    }
    if (codexCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_CODEX' ? 'active' : ''}" onclick="selectProject('HARNESS_CODEX')">${renderHarnessBadgeHtml('codex', 'pill')} Codex <span class="count">${codexCount}</span></button>`);
    }
    if (workbuddyCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_WORKBUDDY' ? 'active' : ''}" onclick="selectProject('HARNESS_WORKBUDDY')">${renderHarnessBadgeHtml('workbuddy', 'pill')} WorkBuddy <span class="count">${workbuddyCount}</span></button>`);
    }
    if (doubaoCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_DOUBAO' ? 'active' : ''}" onclick="selectProject('HARNESS_DOUBAO')">${renderHarnessBadgeHtml('doubao', 'pill')} 豆包 <span class="count">${doubaoCount}</span></button>`);
    }
    if (claudeCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_CLAUDE' ? 'active' : ''}" onclick="selectProject('HARNESS_CLAUDE')">${renderHarnessBadgeHtml('claude', 'pill')} Claude <span class="count">${claudeCount}</span></button>`);
    }
    if (dshCount > 0 && (agyCount > 0 || codexCount > 0 || workbuddyCount > 0 || doubaoCount > 0 || claudeCount > 0)) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_DSH' ? 'active' : ''}" onclick="selectProject('HARNESS_DSH')">${renderHarnessBadgeHtml('dsh', 'pill')} DSH <span class="count">${dshCount}</span></button>`);
    }

    const triageGridBtnHtml = `<button type="button" class="triage-grid-entry-btn" id="triageGridEntryBtn" title="滑卡批阅模式" aria-label="滑卡批阅模式" onclick="openTriageDeckMode()"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1.5" y="1.5" width="5.2" height="5.2" rx="1.4"/><rect x="9.3" y="1.5" width="5.2" height="5.2" rx="1.4"/><rect x="1.5" y="9.3" width="5.2" height="5.2" rx="1.4"/><rect x="9.3" y="9.3" width="5.2" height="5.2" rx="1.4"/></svg>${triageCount > 0 ? '<span class="triage-grid-dot"></span>' : ''}</button>`;

    strip.innerHTML = [
      triageGridBtnHtml,
      `<button class="filter-pill ${currentProject === 'ALL' ? 'active' : ''}" onclick="selectProject('ALL')">全部 <span class="count">${sessions.length}</span></button>`,
      ...smartPills,
      ...projects.map(p => `<button class="filter-pill ${currentProject === p ? 'active' : ''}" title="${esc(p)}" onclick="selectProject('${escJsStr(p)}')">${esc(formatCompactProjectLabel(p, nowDate))} <span class="count">${counts[p]}</span></button>`),
    ].join('');
    strip.scrollLeft = prevScrollLeft;
    if (getLangPref() === 'en' && typeof applyLangToDom === 'function') {
      applyLangToDom(strip, 'en');
    }
  }

  function renderSessionList(sessionsArg) {
    if (documentRef?.body?.classList?.contains?.('mobile-chat-open')) {
      listTouchActive = false;
      listTouchStartedAt = 0;
      lastListScrollAt = 0;
      exitTransitionFreezeUntil = 0;
      return;
    }
    const viewport = documentRef?.getElementById('mainViewport');
    if (!viewport) return;
    ensureListScrollWatcher(viewport);
    const hubState = getHubState();
    const currentHostId = getCurrentHostId();
    const currentProject = getCurrentProject();
    const activeSessionId = getActiveSessionId();
    const readingBookmarks = getReadingBookmarks();
    const completedReadingSigs = getCompletedReadingSigs();
    const sessionReadState = hubState?.sessionReadState || null;
    const allSessions = Array.isArray(sessionsArg) ? sessionsArg : getNormalizedSessions();
    if (typeof reconcileReadingBookmarks === 'function') {
      reconcileReadingBookmarks(allSessions);
    }
    const effectiveBmOf = s => getEffectiveReadingBookmark(readingBookmarks, s, { completedMap: completedReadingSigs, sessionReadState });
    const nowMs = now();
    const nowDate = new Date(nowMs);
    const todayKey = `${nowDate.getFullYear()}-${nowDate.getMonth() + 1}-${nowDate.getDate()}`;

    let pendingAppInfo = null;
    const localSettling = windowRef?.__dshSettlingApprovals || {};
    for (const h of hubState.hosts || []) {
      if (!isHostLiveOnline(h)) continue;
      if (currentHostId && currentHostId !== 'ALL_HOSTS' && h.hostId !== currentHostId) continue;
      const appRaw = (h.bridgeState?.approvals || [])[0];
      if (appRaw) {
        const isLocalSettling = appRaw.code && localSettling[appRaw.code] && nowMs - localSettling[appRaw.code].at < 45000 && !appRaw.lastError;
        const app = isLocalSettling
          ? { ...appRaw, settling: true, settlingDecision: localSettling[appRaw.code].decision }
          : appRaw;
        pendingAppInfo = { app, host: h };
        break;
      }
    }

    const q = String(getSearchQuery() || '').trim().toLowerCase();
    const relayReady = Boolean(isRelayRendererReady());
    const relaysList = hubState?.role === 'member'
      ? []
      : (Array.isArray(hubState.relays) ? hubState.relays : []);
    const activeRelaysForHide = relaysList.filter(r => r && r.isTopPinned);
    const relayOwnedSessionIds = new Set();
    // Only hide relay-owned sub-sessions from the flat list when on ALL tab AND the grouped top card
    // is actually ready to render — never drop active sessions while lazy JS loads or inside filter tabs!
    if (relayReady && currentProject === 'ALL' && !q && activeRelaysForHide.length > 0) {
      for (const r of activeRelaysForHide) {
        if (r?.builder?.sessionId) relayOwnedSessionIds.add(String(r.builder.sessionId));
        if (r?.verifier?.sessionId) relayOwnedSessionIds.add(String(r.verifier.sessionId));
      }
    }
    const isRelayTabMode = currentProject === 'SMART_RELAYS';
    const filtered = isRelayTabMode
      ? []
      : allSessions.filter(s => {
        if (relayOwnedSessionIds.size > 0 && relayOwnedSessionIds.has(String(s.id))) return false;
        if (currentProject === 'SMART_ACTIVE' && (s.hostOnline === false || (s.status !== 'running' && s.status !== 'approval'))) return false;
        if (currentProject === 'SMART_UNREAD' && !s.hasUnreadConclusion && !s.isUnreadInterrupted) return false;
        if (currentProject === 'SMART_READING' && !effectiveBmOf(s)) return false;
        if (currentProject === 'HARNESS_DSH' && s.harness !== 'dsh') return false;
        if (currentProject === 'HARNESS_AGY_IDE' && s.harness !== 'antigravity-ide') return false;
        if (currentProject === 'HARNESS_CODEX' && s.harness !== 'codex') return false;
        if (currentProject === 'HARNESS_WORKBUDDY' && s.harness !== 'workbuddy') return false;
        if (currentProject === 'HARNESS_DOUBAO' && s.harness !== 'doubao') return false;
        if (currentProject === 'HARNESS_CLAUDE' && s.harness !== 'claude') return false;
        if (!['ALL', 'SMART_ACTIVE', 'SMART_UNREAD', 'SMART_READING', 'SMART_RELAYS', 'HARNESS_DSH', 'HARNESS_AGY_IDE', 'HARNESS_CODEX', 'HARNESS_WORKBUDDY', 'HARNESS_DOUBAO', 'HARNESS_CLAUDE'].includes(currentProject) && s.project !== currentProject) return false;
        if (!q) return true;
        const compactProj = formatCompactProjectLabel(s.project, nowDate).toLowerCase();
        return s.title.toLowerCase().includes(q) || s.project.toLowerCase().includes(q) || compactProj.includes(q) || s.lastPreview.toLowerCase().includes(q);
      });

    const showHostTag = currentHostId === 'ALL_HOSTS' && (hubState.hosts || []).length > 1;
    const shortHostMap = showHostTag ? buildShortHostNameMap(hubState.hosts || []) : {};
    const isPendingQuestion = Boolean(
      pendingAppInfo &&
      (pendingAppInfo.app.kind === 'question' || Array.isArray(pendingAppInfo.app.questions))
    );
    let step6Dismissed = false;
    try {
      step6Dismissed = storage?.getItem('dsh_step6_qr_dismissed') === '1';
    } catch { }
    const showStep6Banner = !isDemoMode && hubState?.role !== 'member' && (hubState.hosts || []).length > 0 && !step6Dismissed;
    const bannerKey = pendingAppInfo
      ? `${pendingAppInfo.host.hostId}:${pendingAppInfo.app.code}:${pendingAppInfo.app.kind || ''}:${pendingAppInfo.app.promptTitle || ''}:${pendingAppInfo.app.settling ? 1 : 0}:${pendingAppInfo.app.lastError || ''}`
      : '';
    const hostsSig = (hubState.hosts || [])
      .map(h => {
        const onlineNow = isHostLiveOnline(h);
        return `${h.hostId}:${h.hostName || ''}:${onlineNow ? 1 : 0}:${onlineNow ? '' : formatTime(h.lastSeen)}`;
      })
      .join(',');
    const rowSigsByIndex = filtered.map(s => {
      const bm = effectiveBmOf(s);
      return `${s.id}:${s.harness}:${s.hostOnline !== false ? 1 : 0}:${s.status}:${s.approvalObj?.kind || ''}:${s.approvalObj?.settling ? 1 : 0}:${s.approvalObj?.lastError || ''}:${s.queuedCount || 0}:${s.hasUnreadConclusion ? 1 : 0}:${s.isUnreadInterrupted ? 1 : 0}:${s.isStalledMidTurn ? 1 : 0}:${s.pinned ? 1 : 0}:${bm ? `${bm.mode}:${bm.percent}` : ''}:${s.id === activeSessionId ? 1 : 0}:${s.title}:${s.project}:${s.lastRole}:${s.lastPreview}:${s.timeLabel}`;
    });
    const rowsSig = rowSigsByIndex.join('|');
    const isInitialSyncPending = Boolean(getToken()) && !isAuthLockConfirmed() && !hasLoadedInitialState() && (hubState.hosts || []).length === 0;
    const enrollSig = `${hubState.enrollment?.code || ''}:${hubState.enrollment?.joinedCount || 0}:${isInitialSyncPending ? 'sync' : 'ready'}`;
    const sessionByIdMap = new Map();
    for (const s of allSessions) {
      if (s?.id) sessionByIdMap.set(String(s.id), s);
    }
    const formatRelaySigEntry = r => {
      const bSess = r?.builder?.sessionId ? sessionByIdMap.get(String(r.builder.sessionId)) : null;
      const vSess = r?.verifier?.sessionId ? sessionByIdMap.get(String(r.verifier.sessionId)) : null;
      return `${r.id}:${r.status}:${r.isTopPinned ? 1 : 0}:${r.cleanupStatus?.mergeState || ''}:${r.cleanupStatus?.mergedToMain ? 1 : 0}:${r.cleanupStatus?.mergedCommitSha || ''}:${r.currentRound}/${r.maxRounds}:${r.nextTurnRole}:${r.pendingApprovalCount || 0}:${r.pauseCode || ''}:${r.builder?.sessionId || ''}:${bSess?.status || ''}:${(bSess?.lastPreview || '').slice(0, 32)}:${r.verifier?.sessionId || ''}:${vSess?.status || ''}:${(vSess?.lastPreview || '').slice(0, 32)}:${r.updatedAt || 0}`;
    };
    const relayTopSig = `${relayReady ? 'R1' : 'R0'}:` + relaysList.filter(r => r?.isTopPinned).map(formatRelaySigEntry).join(',');
    const relaySettledSig = `${relayReady ? 'R1' : 'R0'}:${isRelayTabMode ? 'ALL' : '6'}:` + relaysList.filter(r => !r?.isTopPinned).map(formatRelaySigEntry).join(',');
    const relaysSig = `${relayTopSig}@@${relaySettledSig}`;
    const filterKey = `${currentHostId}:${currentProject}:${q}`;
    const listKey = `${todayKey}:${hostsSig}:${allSessions.length}:${currentProject}:${q}:${showHostTag ? 1 : 0}:${showStep6Banner ? 1 : 0}:${enrollSig}:${bannerKey}:${relaysSig}#${rowsSig}`;
    const existingListEl = viewport.querySelector?.('.session-list') || null;
    if (listKey === lastRenderedListKey && existingListEl) return;
    // Never replace DOM or touch scrollTop while the user's thumb is down or iOS momentum scroll is gliding
    // (filter/search switches by the user always render immediately).
    if (existingListEl && filterKey === lastRenderedFilterKey && isListUserScrolling()) {
      pendingListRenderAfterScroll = true;
      scheduleListScrollFlush();
      return;
    }
    pendingListRenderAfterScroll = false;
    pendingDeferredFlushFn = null;
    clearPendingListFlush();
    const pinnedCount = filtered.reduce((acc, item) => acc + (item.pinned ? 1 : 0), 0);
    // Keep Relay cards in their own isolated slots so high-frequency Relay progress ticks NEVER
    // invalidate `structureKey` or force 90-row reconciliation / banner wipes.
    const bannersKey = `${hostsSig}:${showStep6Banner ? 1 : 0}:${bannerKey}`;
    const structureKey = `${todayKey}:${bannersKey}:${currentProject}:${q}:${showHostTag ? 1 : 0}:${enrollSig}:${pinnedCount}#${filtered.map(s => `${s.id}:${s.pinned ? 1 : 0}`).join(',')}`;
    const renderSingleRowHtml = (s, idx, { includeGroupHeader = true } = {}) => {
      let groupHeaderHtml = '';
      if (includeGroupHeader && pinnedCount > 0) {
        if (idx === 0 && s.pinned) {
          groupHeaderHtml = `
            <div class="session-group-header pinned-group-header">
              <span>📌 置顶对话</span>
              <span class="session-group-count">${pinnedCount}</span>
            </div>
          `;
        } else if (!s.pinned && idx > 0 && filtered[idx - 1]?.pinned) {
          groupHeaderHtml = `
            <div class="session-group-header">
              <span>全部对话</span>
            </div>
          `;
        }
      }
      const isRowOffline = s.hostOnline === false;
      const readingBm = effectiveBmOf(s);
      let rowStateClass = isRowOffline ? 'row-host-offline' : '';
      let statusHtml = `<span class="session-time">${esc(s.timeLabel)}</span>`;
      let statusHasPrimaryBadge = false;
      if (isRowOffline) {
        if (s.queuedCount > 0) {
          statusHtml = `<span class="badge-approval" style="background:var(--amber-soft);color:#b45309;">⏳ ${s.queuedCount} 条排队</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.status === 'running') {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 上次运行中</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.status === 'approval') {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 待上线审批</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.hasUnreadConclusion) {
          statusHtml = `<span class="badge-conclusion" style="opacity:0.75;">🔵 已出结论</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.isUnreadInterrupted) {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 中断</span>`;
          statusHasPrimaryBadge = true;
        }
      } else if (s.status === 'approval') {
        rowStateClass = 'row-state-approval';
        statusHasPrimaryBadge = true;
        const isRowQuestion = Boolean(
          s.approvalObj && (s.approvalObj.kind === 'question' || Array.isArray(s.approvalObj.questions))
        );
        statusHtml = s.approvalObj?.settling
          ? `<span class="badge-approval">⏳ 同步电脑中...</span>`
          : s.approvalObj?.lastError
            ? `<span class="badge-interrupted">⚠️ ${isRowQuestion ? '选择待重试' : '审批待重试'}</span>`
            : `<span class="badge-approval">⏳ ${isRowQuestion ? '待你选择' : '待你授权'}</span>`;
      } else if (s.queuedCount > 0) {
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-approval" style="background:var(--amber-soft);color:#b45309;">⏳ ${s.queuedCount} 条排队</span>`;
      } else if (s.status === 'running') {
        rowStateClass = 'row-state-running';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-running">● 运行中</span>`;
      } else if (s.hasUnreadConclusion) {
        rowStateClass = 'row-state-conclusion';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-conclusion">🔵 已出结论</span>`;
      } else if (s.isUnreadInterrupted) {
        rowStateClass = 'row-state-interrupted';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-interrupted">⚠️ 中断待继续</span>`;
      }
      if (readingBm && !statusHasPrimaryBadge) {
        rowStateClass = rowStateClass || (readingBm.mode === 'manual' ? 'row-state-reading-manual' : 'row-state-reading-auto');
        statusHtml = readingBm.mode === 'manual'
          ? `<span class="badge-reading manual">📌 待读</span>`
          : `<span class="badge-reading auto">📖 待续读${readingBm.percent > 0 && readingBm.percent < 98 ? ` ${readingBm.percent}%` : ''}</span>`;
      }

      const pinHtml = s.pinned ? `<span class="pin-tag" title="已置顶">📌 置顶</span>` : '';
      // Auto "待续读" NEVER competes with a higher-priority status badge (running / approval / new conclusion);
      // only explicit user-pinned manual "📌 待读" may show alongside a primary badge.
      const readingInlineTagHtml = (readingBm && readingBm.mode === 'manual' && statusHasPrimaryBadge)
        ? `<span class="reading-mini-tag manual" title="已标为待读">📌 待读</span>`
        : '';
      const shortHostLabel = shortHostMap[s.hostId] || s.hostName;
      const hostBadgeHtml = showHostTag
        ? `<span class="host-mini-tag${isRowOffline ? ' offline' : ''}" title="${esc(s.hostName)}${isRowOffline ? ' (已离线)' : ''}">${isRowOffline ? '⚪ ' : ''}${esc(shortHostLabel)}</span>`
        : '';
      const harnessBadgeHtml = renderHarnessBadgeHtml(s.harness, 'row', s.harnessLabel);
      const compactProject = formatCompactProjectLabel(s.project, nowDate);
      const rolePrefix = s.status === 'running'
        ? ''
        : s.isStalledMidTurn
          ? '🔧 停在步骤: '
          : s.lastIsToolStepOnly
            ? '🔧 '
            : (s.lastRole === 'user' ? '🧑 我: ' : '🤖 ');
      const displayTitle = stripRedundantProjectPrefix(s.title, s.project);

      return `${groupHeaderHtml}
          <div class="session-row ${rowStateClass} ${s.pinned ? 'pinned-row' : ''} ${s.id === activeSessionId ? 'selected-desktop' : ''}" data-session-id="${esc(s.id)}" onclick="openChat('${escJsStr(s.id)}')">
            <div class="session-main">
              <div class="session-top-line">
                <div class="session-title-wrap">
                  ${pinHtml}
                  ${readingInlineTagHtml}
                  <div class="session-title">${esc(displayTitle)}</div>
                </div>
                <div class="session-right-meta">${statusHtml}</div>
              </div>
              <div class="session-sub-line">
                ${harnessBadgeHtml}
                ${hostBadgeHtml}
                <span class="project-mini-tag" title="${esc(s.project)}">📁 ${esc(compactProject)}</span>
                <span class="session-preview-text">${rolePrefix}${esc(s.lastPreview)}</span>
              </div>
            </div>
            <button class="row-more-btn" title="更多操作" onclick="event.stopPropagation(); openSessionActions('${escJsStr(s.id)}')">⋯</button>
          </div>
        `;
    };

    const buildBannersHtml = () => {
      const allHostsList = hubState.hosts || [];
      const selectedSingleHost = currentHostId && currentHostId !== 'ALL_HOSTS'
        ? allHostsList.find(h => h.hostId === currentHostId)
        : (allHostsList.length === 1 ? allHostsList[0] : null);
      const allHostsOffline = allHostsList.length > 0 && allHostsList.every(h => !isHostLiveOnline(h));
      let hostOfflineBannerHtml = '';
      if (selectedSingleHost && !isHostLiveOnline(selectedSingleHost)) {
        hostOfflineBannerHtml = `
        <div class="host-offline-list-banner">
          <span>⚪ <strong>${esc(selectedSingleHost.hostName)}</strong> 已离线${selectedSingleHost.lastSeen ? `（${esc(formatTime(selectedSingleHost.lastSeen))}）` : ''} · 可查看历史对话，发消息将排队 10 分钟等待上线</span>
        </div>
      `;
      } else if (allHostsOffline && allHostsList.length > 1) {
        hostOfflineBannerHtml = `
        <div class="host-offline-list-banner">
          <span>⚪ 当前 ${allHostsList.length} 台电脑均已离线 · 可查看历史对话，发消息将在上线后自动排队执行</span>
        </div>
      `;
      }

      const step6BannerHtml = showStep6Banner ? `
        <div class="step6-onboarding-banner" style="margin:10px 12px 4px;padding:10px 12px;border-radius:12px;background:var(--primary-soft);border:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="min-width:0;flex:1;font-size:12.5px;color:var(--text);line-height:1.45;">
            🎉 <strong>电脑已接入！第 ⑥ 步</strong>：点右侧生成二维码，用<strong>手机相机扫一扫</strong>即可免输密码直接遥控
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button class="pill-action-btn primary" style="padding:5px 10px;font-size:12px;" onclick="openPairingCodeSheet()">📱 手机扫码登录</button>
            <button class="pill-action-btn" style="padding:4px 8px;font-size:12px;color:var(--muted);" title="关闭提示" onclick="dismissStep6QrBanner()">✕</button>
          </div>
        </div>
      ` : '';

      const liveBannerHtml = pendingAppInfo ? `
        <div class="live-activity-bar">
          <div class="live-activity-left" onclick="openChat('${escJsStr(pendingAppInfo.app.agentId)}')">
            <div class="live-activity-title">${isPendingQuestion ? '💬' : '⏳'} [${esc(pendingAppInfo.host.hostName)}] ${esc(pendingAppInfo.app.project ? `${formatCompactProjectLabel(pendingAppInfo.app.project, nowDate)} / ` : '')}${esc(pendingAppInfo.app.settling ? (isPendingQuestion ? '正在同步你的选择到电脑端...' : '正在同步审批到电脑端...') : (pendingAppInfo.app.title || (isPendingQuestion ? '等待你做出选择' : '等待你批准工具执行')))}</div>
            <div class="live-activity-desc" ${pendingAppInfo.app.lastError ? 'style="color:#ef4444;font-weight:600;"' : ''}>${esc(pendingAppInfo.app.lastError ? `⚠️ ${pendingAppInfo.app.lastError}` : (pendingAppInfo.app.promptTitle || pendingAppInfo.app.reason || ''))}</div>
          </div>
          <div class="live-activity-actions">
            ${pendingAppInfo.app.settling ? `
              <button class="mini-approve-btn" disabled style="opacity:0.65;cursor:not-allowed;">⏳ 处理中...</button>
            ` : isPendingQuestion ? `
              <button class="mini-approve-btn" onclick="openChat('${escJsStr(pendingAppInfo.app.agentId)}')">去选择 ›</button>
              <button class="mini-approve-btn ghost" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', false, 4, '${escJsStr(pendingAppInfo.app.agentId || '')}')">跳过</button>
            ` : `
              <button class="mini-approve-btn" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', true, 1, '${escJsStr(pendingAppInfo.app.agentId || '')}')">✓ 允许</button>
              <button class="mini-approve-btn ghost" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', false, 4, '${escJsStr(pendingAppInfo.app.agentId || '')}')">拒绝</button>
            `}
          </div>
        </div>
      ` : '';

      return `${liveBannerHtml}${hostOfflineBannerHtml}${step6BannerHtml}`;
    };

    const patchRelaySlots = langEn => {
      if (relayTopSig !== lastRenderedRelayTopSig) {
        const existingRelayTopSlot = viewport.querySelector?.('.list-relay-top-slot') || null;
        if (existingRelayTopSlot) {
          existingRelayTopSlot.innerHTML = renderHomeTopRelaysHtml();
          if (langEn) applyLangToDom(existingRelayTopSlot, 'en');
        }
        lastRenderedRelayTopSig = relayTopSig;
      }
      if (relaySettledSig !== lastRenderedRelaySettledSig) {
        const existingSettledSlot = viewport.querySelector?.('.list-settled-relays-slot') || null;
        if (existingSettledSlot) {
          existingSettledSlot.innerHTML = renderHomeSettledRelaysHtml({ limit: isRelayTabMode ? 30 : 6 });
          if (langEn) applyLangToDom(existingSettledSlot, 'en');
        }
        lastRenderedRelaySettledSig = relaySettledSig;
      }
    };

    const createElementFromHtml = html => {
      const tpl = documentRef.createElement('template');
      tpl.innerHTML = String(html || '').trim();
      return tpl.content?.firstElementChild || null;
    };

    // Fast Path 1: identical order & banners — patch ONLY mutated relay slot(s) & `.session-row` element(s) in place.
    if (
      existingListEl &&
      filtered.length > 0 &&
      structureKey === lastRenderedStructureKey &&
      typeof existingListEl.querySelectorAll === 'function' &&
      typeof documentRef?.createElement === 'function'
    ) {
      const langEn = getLangPref() === 'en' && typeof applyLangToDom === 'function';
      if (rowsSig === lastRenderedRowsSig) {
        patchRelaySlots(langEn);
        lastRenderedListKey = listKey;
        lastRenderedFilterKey = filterKey;
        return;
      }
      const existingRowNodes = existingListEl.querySelectorAll('.session-row');
      if (existingRowNodes && existingRowNodes.length === filtered.length) {
        let patchedAllOk = true;
        for (let i = 0; i < filtered.length; i += 1) {
          const s = filtered[i];
          const nextRowSig = rowSigsByIndex[i];
          if (lastRenderedRowSigById.get(s.id) === nextRowSig) continue;
          const rowNode = existingRowNodes[i];
          if (!rowNode || typeof rowNode.replaceWith !== 'function') {
            patchedAllOk = false;
            break;
          }
          const nextEl = createElementFromHtml(renderSingleRowHtml(s, i, { includeGroupHeader: false }));
          if (!nextEl) {
            patchedAllOk = false;
            break;
          }
          rowNode.replaceWith(nextEl);
          if (langEn) applyLangToDom(nextEl, 'en');
          lastRenderedRowSigById.set(s.id, nextRowSig);
        }
        if (patchedAllOk) {
          patchRelaySlots(langEn);
          lastRenderedListKey = listKey;
          lastRenderedFilterKey = filterKey;
          lastRenderedRowsSig = rowsSig;
          return;
        }
      }
    }

    // Fast Path 2: True Keyed DOM reconciliation when order, membership, or banners change.
    // Reuses every unchanged `.session-row` DOM element by `data-session-id` (ZERO full innerHTML wipes,
    // ZERO `viewport.scrollTop` resets, and ZERO mass SVG re-creation on 90-row reorders!).
    const existingBannersSlot = viewport.querySelector?.('.list-banners-slot') || null;
    if (
      existingListEl &&
      filtered.length > 0 &&
      typeof existingListEl.querySelectorAll === 'function' &&
      typeof existingListEl.insertBefore === 'function' &&
      typeof existingListEl.removeChild === 'function' &&
      typeof documentRef?.createElement === 'function'
    ) {
      const langEn = getLangPref() === 'en' && typeof applyLangToDom === 'function';
      if (existingBannersSlot && bannersKey !== lastRenderedBannersKey) {
        existingBannersSlot.innerHTML = buildBannersHtml();
        if (langEn) applyLangToDom(existingBannersSlot, 'en');
        lastRenderedBannersKey = bannersKey;
      }
      patchRelaySlots(langEn);
      const existingRowMap = new Map();
      for (const rowNode of existingListEl.querySelectorAll('.session-row')) {
        const sid = rowNode.getAttribute?.('data-session-id') || rowNode.dataset?.sessionId || '';
        if (sid && !existingRowMap.has(sid)) {
          existingRowMap.set(sid, rowNode);
        }
      }
      let existingPinnedHeader = existingListEl.querySelector?.('.session-group-header.pinned-group-header') || null;
      let existingAllHeader = null;
      for (const hdr of existingListEl.querySelectorAll('.session-group-header')) {
        if (hdr !== existingPinnedHeader) {
          existingAllHeader = hdr;
          break;
        }
      }

      const desiredNodes = [];
      let keyedOk = true;
      for (let i = 0; i < filtered.length; i += 1) {
        const s = filtered[i];
        if (pinnedCount > 0) {
          if (i === 0 && s.pinned) {
            if (existingPinnedHeader) {
              const cntEl = existingPinnedHeader.querySelector?.('.session-group-count');
              const cntStr = String(pinnedCount);
              if (cntEl && cntEl.textContent !== cntStr) cntEl.textContent = cntStr;
              desiredNodes.push(existingPinnedHeader);
            } else {
              const hdrEl = createElementFromHtml(`
                <div class="session-group-header pinned-group-header">
                  <span>📌 置顶对话</span>
                  <span class="session-group-count">${pinnedCount}</span>
                </div>
              `);
              if (!hdrEl) { keyedOk = false; break; }
              if (langEn) applyLangToDom(hdrEl, 'en');
              existingPinnedHeader = hdrEl;
              desiredNodes.push(hdrEl);
            }
          } else if (!s.pinned && i > 0 && filtered[i - 1]?.pinned) {
            if (existingAllHeader) {
              desiredNodes.push(existingAllHeader);
            } else {
              const hdrEl = createElementFromHtml(`
                <div class="session-group-header">
                  <span>全部对话</span>
                </div>
              `);
              if (!hdrEl) { keyedOk = false; break; }
              if (langEn) applyLangToDom(hdrEl, 'en');
              existingAllHeader = hdrEl;
              desiredNodes.push(hdrEl);
            }
          }
        }

        const nextRowSig = rowSigsByIndex[i];
        const prevNode = existingRowMap.get(s.id);
        if (prevNode && lastRenderedRowSigById.get(s.id) === nextRowSig) {
          desiredNodes.push(prevNode);
        } else {
          const nextEl = createElementFromHtml(renderSingleRowHtml(s, i, { includeGroupHeader: false }));
          if (!nextEl) { keyedOk = false; break; }
          if (langEn) applyLangToDom(nextEl, 'en');
          desiredNodes.push(nextEl);
        }
      }

      if (keyedOk) {
        const desiredSet = new Set(desiredNodes);
        const curChildren = Array.from(existingListEl.children || []);
        for (const child of curChildren) {
          if (!desiredSet.has(child)) {
            existingListEl.removeChild(child);
          }
        }
        for (let pos = 0; pos < desiredNodes.length; pos += 1) {
          const wantNode = desiredNodes[pos];
          const curAtPos = existingListEl.children[pos] || null;
          if (curAtPos !== wantNode) {
            existingListEl.insertBefore(wantNode, curAtPos);
          }
        }
        lastRenderedListKey = listKey;
        lastRenderedFilterKey = filterKey;
        lastRenderedStructureKey = structureKey;
        lastRenderedBannersKey = bannersKey;
        lastRenderedRelayTopSig = relayTopSig;
        lastRenderedRelaySettledSig = relaySettledSig;
        lastRenderedRowsSig = rowsSig;
        lastRenderedRowSigById = new Map(filtered.map((s, i) => [s.id, rowSigsByIndex[i]]));
        return;
      }
    }

    lastRenderedListKey = listKey;
    lastRenderedFilterKey = filterKey;
    lastRenderedStructureKey = structureKey;
    lastRenderedBannersKey = bannersKey;
    lastRenderedRelayTopSig = relayTopSig;
    lastRenderedRelaySettledSig = relaySettledSig;
    lastRenderedRowsSig = rowsSig;
    lastRenderedRowSigById = new Map(filtered.map((s, i) => [s.id, rowSigsByIndex[i]]));
    const prevScrollTop = viewport.scrollTop || 0;
    const bannersHtml = buildBannersHtml();
    const relayTopHtml = renderHomeTopRelaysHtml();

    const rowsHtml = filtered.map((s, idx) => renderSingleRowHtml(s, idx, { includeGroupHeader: true })).join('');

    let emptyStateHtml = '';
    if (!rowsHtml) {
      const hostsCount = (hubState.hosts || []).length;
      if (isRelayTabMode && relaysList.length > 0) {
        emptyStateHtml = '';
      } else if (isRelayTabMode && relaysList.length === 0) {
        emptyStateHtml = `
            <div style="padding:44px 20px;text-align:center;">
              <div style="font-size:28px;margin-bottom:8px;">🔁</div>
              <div style="font-size:14.5px;font-weight:700;color:var(--text);margin-bottom:6px;">还没有双机闭环任务</div>
              <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;">点右上角「＋ 新建对话」切换到「双机自动闭环」即可发起</div>
              <button class="pill-action-btn primary" onclick="openNewTaskSheet()">＋ 发起双机闭环</button>
            </div>
          `;
      } else if (isInitialSyncPending) {
        emptyStateHtml = `
            <div style="padding:48px 20px;text-align:center;">
              <div style="font-size:28px;margin-bottom:10px;">⚡</div>
              <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">正在同步在线电脑与会话列表…</div>
              <div style="font-size:12.5px;color:var(--muted);">已通过安全校验，正在拉取实时任务快照</div>
            </div>
          `;
      } else if (hostsCount === 0) {
        emptyStateHtml = hubState?.role === 'member'
          ? `
            <div style="padding:48px 20px;text-align:center;">
              <div style="font-size:30px;margin-bottom:8px;">💻</div>
              <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">暂未分配可用电脑</div>
              <div style="font-size:12.5px;color:var(--muted);">请联系管理员在手机上为你勾选要共享的电脑</div>
            </div>
          `
          : renderAddHostPanelHtml({ isEmptyState: true });
      } else if (allSessions.length === 0) {
        emptyStateHtml = hubState?.role === 'member'
          ? `
            <div style="padding:44px 20px;text-align:center;">
              <div style="font-size:32px;margin-bottom:8px;">👋</div>
              <div style="font-size:15.5px;font-weight:700;color:var(--text);margin-bottom:6px;">欢迎进入你的专属对话空间</div>
              <div style="font-size:12.5px;color:var(--muted);margin-bottom:16px;line-height:1.55;">你的对话记录与文件完全独立，仅你自己可见。<br/>点击下方即可开始第一个对话。</div>
              <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
                <button class="pill-action-btn primary" onclick="openNewTaskSheet()">＋ 开始新对话</button>
              </div>
            </div>
          `
          : `
            <div style="padding:40px 20px;text-align:center;">
              <div style="font-size:30px;margin-bottom:8px;">✨</div>
              <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">电脑已接入，还没有对话记录</div>
              <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;">你可以直接在远程电脑上启动第一个任务，或点击「手机扫码登录」在手机上打开</div>
              <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
                <button class="pill-action-btn primary" onclick="openNewTaskSheet()">＋ 新建远程对话</button>
                <button class="pill-action-btn" onclick="openPairingCodeSheet()">📱 手机扫码登录</button>
              </div>
            </div>
          `;
      } else {
        emptyStateHtml = `
            <div style="padding:44px 20px;text-align:center;">
              <div style="font-size:14px;color:var(--muted);margin-bottom:12px;">🔍 暂无匹配的对话记录</div>
              <button class="pill-action-btn" onclick="resetSessionFilters()">↺ 清除筛选条件</button>
            </div>
          `;
      }
    }

    const settledRelaysHtml = renderHomeSettledRelaysHtml({ limit: isRelayTabMode ? 30 : 6 });
    viewport.innerHTML = `
        <div class="list-banners-slot">${bannersHtml}</div>
        <div class="list-relay-top-slot">${relayTopHtml}</div>
        <div class="session-list">
          ${rowsHtml || emptyStateHtml}
        </div>
        <div class="list-settled-relays-slot">${settledRelaysHtml}</div>
      `;
    viewport.scrollTop = prevScrollTop;
    if (getLangPref() === 'en' && typeof applyLangToDom === 'function') {
      applyLangToDom(viewport, 'en');
    }
  }

  function dismissStep6QrBanner() {
    try {
      storage?.setItem('dsh_step6_qr_dismissed', '1');
    } catch { }
    lastRenderedListKey = '';
    renderSessionList();
  }

  function resetSessionFilters() {
    setCurrentProject('ALL');
    clearSearch();
    renderProjectStrip();
    renderSessionList();
  }

  return {
    invalidate,
    invalidateList: () => {
      lastRenderedListKey = '';
      lastRenderedStructureKey = '';
      lastRenderedBannersKey = '';
      lastRenderedRowSigById = new Map();
    },
    isListUserScrolling,
    freezeForExitTransition,
    deferRenderWhileScrolling,
    renderProjectStrip,
    renderSessionList,
    dismissStep6QrBanner,
    resetSessionFilters,
  };
}
