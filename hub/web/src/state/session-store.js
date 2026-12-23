// Single Source of Truth (SSOT) Session Store for PocketAgents Web UI.
// Owns `hubState`, server-authoritative pin/read mirrors, transcript hydration caches,
// optimistic message reconciliation, anti-jitter running sort anchors, and normalized session lists.
// Zero DOM requirements so all session normalization & state invariants run in 1ms Node unit tests.

import { cleanPreviewText, formatTime } from '../utils/format.ts';
import { isHostLiveOnline, sortNormalizedSessions } from '../utils/session-labels.js';
import { reconcileLocalPinnedMapFromState } from './snapshot-cache.js';
import {
  getLastAssistantTextLen,
  getTotalTranscriptTextLen,
  hasTruncatedEarlierTurnText,
  isLikelyTruncatedReplyText,
  mergeRicherTranscript,
  shouldKeepHydratedTranscript,
} from './transcript-merge.js';

export const OPT_MSGS_STORAGE_KEY = 'dsh_optimistic_msgs_v1';

export function matchesOptimisticUserText(msgText, opt) {
  const m = String(msgText || '').trim();
  if (!m) return false;
  const full = String((typeof opt === 'object' ? opt?.text : opt) || '').trim();
  const raw = String((typeof opt === 'object' ? (opt?.rawText || opt?.text) : opt) || '').trim();
  return Boolean((full && m === full) || (raw && (m === raw || m.startsWith(`${raw}\n`))));
}

export function hasOptimisticSyncedToWire(wireTranscript, serverTotalCount, opt) {
  if (!Array.isArray(wireTranscript) || wireTranscript.length === 0) return false;
  let sameCount = 0;
  let lastMatchIdx = -1;
  for (let i = 0; i < wireTranscript.length; i += 1) {
    const m = wireTranscript[i];
    if (m && m.role === 'user' && matchesOptimisticUserText(m.text, opt)) {
      sameCount += 1;
      lastMatchIdx = i;
    }
  }
  if (lastMatchIdx < 0) return false;
  const baseSame = typeof opt?.baselineSameUserCount === 'number' ? opt.baselineSameUserCount : 0;
  const baseTotal = typeof opt?.baselineTotalCount === 'number' ? opt.baselineTotalCount : 0;
  if (baseSame === 0) return true;
  if (sameCount > baseSame) return true;
  if (serverTotalCount > baseTotal && lastMatchIdx >= Math.max(0, wireTranscript.length - 3)) return true;
  return false;
}

export function formatHostTelemetry(host) {
  const sys = host?.bridgeState?.systemTelemetry || host?.systemTelemetry || null;
  const power = sys?.power || null;
  const net = sys?.network || null;
  const isOnline = Boolean(host && host.online !== false && host.activelyConnected !== false);
  const powerIcon = power?.icon || (power?.hasBattery ? '🔋' : '🔌');
  const powerShort = power?.shortLabel || (power?.hasBattery && power?.percent != null ? `${power.percent}%` : (power ? '电源直供' : '供电正常'));
  const powerDetail = power?.label || (power ? powerShort : '供电正常');
  const netIcon = net?.icon || '📶';
  const rttStr = net?.rttMs ? `${net.rttMs}ms` : '';
  const netShort = net?.shortLabel || `${net?.kindLabel || '网络'}${rttStr ? ` ${rttStr}` : ''}`;
  const netDetail = net?.label || `${net?.kindLabel || '在线'}${net?.localIp ? ` (${net.localIp})` : ''}${rttStr ? ` · ${rttStr}` : ''}`;
  const lowBattery = Boolean(power?.lowBattery);
  const slowNet = Boolean(net?.rttMs && net.rttMs > 600);
  return {
    hasTelemetry: Boolean(sys),
    isOnline,
    lowBattery,
    slowNet,
    powerIcon,
    powerShort,
    powerDetail,
    netIcon,
    netShort,
    netDetail,
    compactBadge: `${powerIcon} ${powerShort} · ${netIcon} ${netShort}`,
    fullLine: `${powerIcon} ${powerDetail} · ${netIcon} ${netDetail}`,
  };
}

export function getHostProjects(host) {
  if (!host) return [];
  const map = new Map();
  for (const w of host.bridgeState?.workspaces || []) {
    if (w.cwd) {
      const name = w.name || w.cwd.split('/').filter(Boolean).pop() || w.cwd;
      map.set(name, w.cwd);
    }
  }
  for (const t of host.bridgeState?.tasks || []) {
    if (t.cwd) {
      const name = t.project || t.cwd.split('/').filter(Boolean).pop() || t.cwd;
      if (!map.has(name)) map.set(name, t.cwd);
    }
  }
  if (map.size === 0) {
    map.set('默认工作区', '');
  }
  return [...map.entries()].map(([name, cwd]) => ({ name, cwd }));
}

export function createSessionStore(deps = {}) {
  const {
    isDemoMode = false,
    apiFetch = async () => ({ ok: false }),
    saveCachedSnapshot = () => {},
    getCurrentHostId = () => 'ALL_HOSTS',
    getActiveSessionId = () => '',
    isChatOpenNow = () => {
      if (typeof document === 'undefined') return false;
      const isPageVisibleNow = document.visibilityState !== 'hidden';
      return isPageVisibleNow && (
        Boolean(document.getElementById('chatFullscreen')?.classList.contains('open'))
        || Boolean(document.body?.classList?.contains('DesktopSplitMode'))
      );
    },
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    sessionStoreRef = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = deps;

  let hubState = {
    hosts: [],
    activeHostId: '',
    migrations: [],
    shares: [],
    pushSubscriptions: [],
    apnsDevices: [],
    apnsConfig: null,
  };

  const pinnedMap = {};
  const seenMap = {};
  const seenSigMap = {};
  if (!isDemoMode && storage) {
    try { Object.assign(pinnedMap, JSON.parse(storage.getItem('dsh_pinned_v4') || '{}') || {}); } catch { }
    try { Object.assign(seenMap, JSON.parse(storage.getItem('dsh_seen_v4') || '{}') || {}); } catch { }
    try { Object.assign(seenSigMap, JSON.parse(storage.getItem('dsh_seen_sig_v1') || '{}') || {}); } catch { }
  }

  const expandedTranscriptBySession = new Map();
  const hydratedWireTranscriptBySession = new Map();
  const hydratingWireSessionIds = new Set();
  const hostHydratedSessionRevBySession = new Map();
  // Freeze each actively running session's sort timestamp to its latest user prompt (or first-seen running timestamp)
  // so concurrent running sessions don't leapfrog each other every few seconds as tool steps advance `updatedAt`.
  const runningSortAnchorBySession = new Map();
  let fastApprovalOverlay = null;
  const pushApprovalHintByAgent = new Map();
  const FAST_APPROVAL_TTL_MS = 20_000;
  const PUSH_APPROVAL_HINT_TTL_MS = 15_000;
  let legacyPinsMigratedThisSession = false;
  let fallbackOptimisticMsgs = {};
  const subscribers = new Set();

  function persistPinnedMap() {
    if (isDemoMode || !storage) return;
    try { storage.setItem('dsh_pinned_v4', JSON.stringify(pinnedMap)); } catch { }
  }

  let seenPersistTimer = null;
  let seenPersistPending = false;

  function persistSeenMaps() {
    if (seenPersistTimer) {
      clearTimeout(seenPersistTimer);
      seenPersistTimer = null;
    }
    seenPersistPending = false;
    if (isDemoMode || !storage) return;
    try {
      storage.setItem('dsh_seen_v4', JSON.stringify(seenMap));
      storage.setItem('dsh_seen_sig_v1', JSON.stringify(seenSigMap));
    } catch { }
  }

  function schedulePersistSeenMaps() {
    if (isDemoMode || !storage) return;
    if (!windowRef || typeof windowRef.addEventListener !== 'function') {
      persistSeenMaps();
      return;
    }
    seenPersistPending = true;
    if (seenPersistTimer) return;
    seenPersistTimer = setTimeout(() => {
      seenPersistTimer = null;
      if (seenPersistPending) persistSeenMaps();
    }, 200);
    if (typeof seenPersistTimer?.unref === 'function') {
      seenPersistTimer.unref();
    }
  }

  if (windowRef && typeof windowRef.addEventListener === 'function') {
    windowRef.addEventListener('pagehide', () => {
      if (seenPersistPending) persistSeenMaps();
    });
  }

  function ensureOptimisticMsgsMap() {
    if (windowRef) {
      if (!windowRef.__dshOptimisticMsgs) {
        try {
          const raw = sessionStoreRef ? sessionStoreRef.getItem(OPT_MSGS_STORAGE_KEY) : null;
          windowRef.__dshOptimisticMsgs = raw ? JSON.parse(raw) || {} : {};
        } catch {
          windowRef.__dshOptimisticMsgs = {};
        }
      }
      return windowRef.__dshOptimisticMsgs;
    }
    return fallbackOptimisticMsgs;
  }

  function persistOptimisticMsgsMap() {
    try {
      const data = windowRef ? (windowRef.__dshOptimisticMsgs || {}) : fallbackOptimisticMsgs;
      if (sessionStoreRef) {
        sessionStoreRef.setItem(OPT_MSGS_STORAGE_KEY, JSON.stringify(data));
      }
    } catch { }
  }

  function applyFastApprovalSnapshot(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.hosts)) return false;
    const incomingSeq = Number(payload.stateSeq || 0);
    const currentSeq = Number(hubState?.stateSeq || 0);
    if (incomingSeq > 0 && currentSeq > 0 && incomingSeq <= currentSeq) {
      return false;
    }
    const hostsByHostId = new Map();
    for (const h of payload.hosts) {
      if (!h || !h.hostId) continue;
      hostsByHostId.set(String(h.hostId), Array.isArray(h.approvals) ? h.approvals : []);
    }
    fastApprovalOverlay = {
      stateSeq: incomingSeq,
      receivedAt: now(),
      hostsByHostId,
    };
    return true;
  }

  function setPushApprovalHint({ hostId = '', agentId = '', approval = null } = {}) {
    const cleanAgentId = String(agentId || '').trim();
    if (!cleanAgentId || !approval || !approval.code) return false;
    pushApprovalHintByAgent.set(cleanAgentId, {
      hostId: String(hostId || '').trim(),
      agentId: cleanAgentId,
      approval: { ...approval, agentId: cleanAgentId },
      at: now(),
    });
    return true;
  }

  function clearPushApprovalHint(agentId = '') {
    const cleanAgentId = String(agentId || '').trim();
    if (cleanAgentId) {
      pushApprovalHintByAgent.delete(cleanAgentId);
    } else {
      pushApprovalHintByAgent.clear();
    }
  }

  function setHubState(nextState, { reconcilePins = true } = {}) {
    hubState = nextState || {
      hosts: [],
      activeHostId: '',
      migrations: [],
      shares: [],
      pushSubscriptions: [],
      apnsDevices: [],
      apnsConfig: null,
    };
    const nextSeq = Number(hubState?.stateSeq || 0);
    if (fastApprovalOverlay && (nextSeq >= Number(fastApprovalOverlay.stateSeq || 0) || now() - fastApprovalOverlay.receivedAt >= FAST_APPROVAL_TTL_MS)) {
      fastApprovalOverlay = null;
    }
    if (reconcilePins && !isDemoMode && reconcileLocalPinnedMapFromState(pinnedMap, hubState)) {
      persistPinnedMap();
    }
    for (const listener of subscribers) {
      try { listener(hubState); } catch { }
    }
    return hubState;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
  }

  const lastReadSyncSentBySession = new Map();

  function syncSessionReadToServer(sessionId, sig, at) {
    if (!sessionId) return;
    const readTs = Number(at) || now();
    const cleanSig = String(sig || '');
    hubState.sessionReadState = hubState.sessionReadState || {};
    hubState.sessionReadState[sessionId] = { unread: false, sig: cleanSig, at: readTs };
    try {
      if (windowRef && typeof CustomEvent === 'function') {
        windowRef.dispatchEvent(new CustomEvent('dsh:session-read', { detail: { sessionId: String(sessionId), readTs } }));
      }
    } catch { }
    const sentAt = now();
    const prevSent = lastReadSyncSentBySession.get(sessionId);
    if (
      prevSent &&
      prevSent.sig === cleanSig &&
      sentAt - prevSent.sentAt < 2500 &&
      Math.abs(readTs - prevSent.readTs) < 5000
    ) {
      return;
    }
    lastReadSyncSentBySession.set(sessionId, { sig: cleanSig, readTs, sentAt });
    void apiFetch('/api/sessions/read', {
      method: 'POST',
      body: JSON.stringify({ sessionId, sig: cleanSig, at: readTs }),
    }).catch(() => { });
  }

  function syncSessionPinToServer(sessionId, hostId, pinned) {
    if (!sessionId) return;
    const isPinned = Boolean(pinned);
    const ts = now();
    hubState.sessionPinState = hubState.sessionPinState || {};
    hubState.sessionPinState[sessionId] = { pinned: isPinned, at: ts, source: 'client' };
    if (isPinned) pinnedMap[sessionId] = true;
    else delete pinnedMap[sessionId];
    persistPinnedMap();
    saveCachedSnapshot(hubState, { force: true });
    void apiFetch('/api/sessions/pin', {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        hostId: String(hostId || ''),
        pinned: isPinned,
        at: ts,
      }),
    }).catch(() => { });
  }

  function maybeMigrateLegacyLocalPinsToServer() {
    if (legacyPinsMigratedThisSession) return;
    if (!hubState || !Array.isArray(hubState.hosts) || hubState.hosts.length === 0) return;
    legacyPinsMigratedThisSession = true;
    try {
      if (storage && storage.getItem('dsh_pinned_migrated_v1') === '1') return;
      const srvPins = hubState.sessionPinState || {};
      for (const [sid, val] of Object.entries(pinnedMap || {})) {
        if (!val || Object.prototype.hasOwnProperty.call(srvPins, sid)) continue;
        const ownerHost = (hubState.hosts || []).find(h =>
          Array.isArray(h?.bridgeState?.tasks) && h.bridgeState.tasks.some(t => t && t.id === sid)
        );
        syncSessionPinToServer(sid, ownerHost?.hostId || '', true);
      }
      if (storage) storage.setItem('dsh_pinned_migrated_v1', '1');
    } catch { }
  }

  function buildHostNormalizationContext(h, nowMs) {
    const isHostOnlineNow = isHostLiveOnline(h);
    const localSettling = (windowRef && windowRef.__dshSettlingApprovals) || {};
    const activeFastOverlay =
      fastApprovalOverlay &&
      nowMs - fastApprovalOverlay.receivedAt < FAST_APPROVAL_TTL_MS &&
      Number(fastApprovalOverlay.stateSeq || 0) > Number(hubState?.stateSeq || 0)
        ? fastApprovalOverlay
        : null;
    const usedFastApprovals = Boolean(activeFastOverlay && activeFastOverlay.hostsByHostId.has(h.hostId));
    const hostApprovalsSource = usedFastApprovals
      ? activeFastOverlay.hostsByHostId.get(h.hostId)
      : (h.bridgeState?.approvals || []);
    const approvalByAgent = new Map();
    const scoreApprovalPriority = (item) => {
      if (!item) return -1;
      const isSettling = Boolean(item.settling);
      const isQuestion = Boolean(item.kind === 'question' || Array.isArray(item.questions));
      return (isSettling ? 0 : 10) + (isQuestion ? 2 : 1);
    };
    for (const a of hostApprovalsSource || []) {
      if (!a || !a.agentId) continue;
      const decorated =
        a.code && localSettling[a.code] && nowMs - localSettling[a.code].at < 45000 && !a.lastError
          ? { ...a, settling: true, settlingDecision: localSettling[a.code].decision }
          : a;
      const prev = approvalByAgent.get(a.agentId);
      if (!prev || scoreApprovalPriority(decorated) > scoreApprovalPriority(prev)) {
        approvalByAgent.set(a.agentId, decorated);
      }
    }
    if (pushApprovalHintByAgent.size > 0) {
      for (const [hintAgentId, entry] of pushApprovalHintByAgent.entries()) {
        if (!entry || nowMs - entry.at >= PUSH_APPROVAL_HINT_TTL_MS) {
          pushApprovalHintByAgent.delete(hintAgentId);
          continue;
        }
        if (entry.hostId && entry.hostId !== h.hostId) continue;
        // Never resurrect a stale push hint once a strictly newer fast approval overlay arrived
        if (usedFastApprovals && activeFastOverlay?.receivedAt && activeFastOverlay.receivedAt > entry.at) {
          continue;
        }
        const hintApp = entry.approval;
        if (!hintApp || !hintApp.code) continue;
        const decoratedHint =
          localSettling[hintApp.code] && nowMs - localSettling[hintApp.code].at < 45000
            ? { ...hintApp, settling: true, settlingDecision: localSettling[hintApp.code].decision }
            : hintApp;
        const prev = approvalByAgent.get(hintAgentId);
        if (!prev || scoreApprovalPriority(decoratedHint) > scoreApprovalPriority(prev)) {
          approvalByAgent.set(hintAgentId, decoratedHint);
        }
      }
    }
    const pendingPromptByAgent = new Map();
    for (const c of h.pendingCommands || []) {
      if (!c || !c.agentId || (c.type !== 'prompt' && c.type !== 'steer')) continue;
      let arr = pendingPromptByAgent.get(c.agentId);
      if (!arr) {
        arr = [];
        pendingPromptByAgent.set(c.agentId, arr);
      }
      arr.push(c);
    }
    const inflightPromptByAgent = new Map();
    for (const c of h.inflightCommands || []) {
      if (!c || !c.agentId || (c.type !== 'prompt' && c.type !== 'steer')) continue;
      let arr = inflightPromptByAgent.get(c.agentId);
      if (!arr) {
        arr = [];
        inflightPromptByAgent.set(c.agentId, arr);
      }
      arr.push(c);
    }
    const expiredByAgent = new Map();
    const cancelledOrFailedIds = new Set();
    for (const r of h.recentResults || []) {
      if (!r) continue;
      if (r.id && (r.cancelled || r.ok === false)) {
        cancelledOrFailedIds.add(r.id);
      }
      if (r.expired && (r.type === 'prompt' || r.type === 'steer') && r.agentId && r.text) {
        let arr = expiredByAgent.get(r.agentId);
        if (!arr) {
          arr = [];
          expiredByAgent.set(r.agentId, arr);
        }
        arr.push(r);
      }
    }
    return {
      isHostOnlineNow,
      localSettling,
      usedFastApprovals,
      scoreApprovalPriority,
      approvalByAgent,
      pendingPromptByAgent,
      inflightPromptByAgent,
      expiredByAgent,
      cancelledOrFailedIds,
    };
  }

  function normalizeSingleTaskForHost(h, t, hostCtx, optMap, nowMs, dirtyState) {
    if (t?.isSubagent || t?.origin === 'subagent' || t?.parentConversationId) {
      return null;
    }
    if (
      String(t?.harness || '') === 'antigravity-ide' &&
      Array.isArray(t?.transcript) &&
      t.transcript.length > 0 &&
      !t.transcript.some(m => m?.role === 'user')
    ) {
      return null;
    }
    if (
      /^workbuddy:\d+$/.test(String(t?.id || '').trim()) &&
      (!Array.isArray(t?.transcript) || t.transcript.length === 0) &&
      !(Number(t?.messageCount) > 0) &&
      t?.status !== 'running' &&
      t?.status !== 'approval' &&
      !t?.pendingApproval
    ) {
      return null;
    }
    const {
      isHostOnlineNow,
      localSettling,
      usedFastApprovals,
      scoreApprovalPriority,
      approvalByAgent,
      pendingPromptByAgent,
      inflightPromptByAgent,
      expiredByAgent,
      cancelledOrFailedIds,
    } = hostCtx;
    const ts = t.updatedAt || t.lastActivity || 0;
    const fallbackTaskPendingApp =
      !usedFastApprovals && t.pendingApproval && t.pendingApproval.code
        ? (
          localSettling[t.pendingApproval.code] &&
          nowMs - localSettling[t.pendingApproval.code].at < 45000 &&
          !t.pendingApproval.lastError
            ? { ...t.pendingApproval, settling: true, settlingDecision: localSettling[t.pendingApproval.code].decision }
            : t.pendingApproval
        )
        : null;
    const hostLevelPendingApp = approvalByAgent.get(t.id) || null;
    const pendingApp =
      hostLevelPendingApp && fallbackTaskPendingApp
        ? (scoreApprovalPriority(fallbackTaskPendingApp) > scoreApprovalPriority(hostLevelPendingApp)
            ? fallbackTaskPendingApp
            : hostLevelPendingApp)
        : (hostLevelPendingApp || fallbackTaskPendingApp);
    const rawWireTranscript = Array.isArray(t.transcript) ? [...t.transcript] : [];
    const hydratedWire = hydratedWireTranscriptBySession.get(t.id);
    let wireTranscript = rawWireTranscript;
    const isTaskRunningOrApproval = t.status === 'running' || t.status === 'approval';
    if (shouldKeepHydratedTranscript(hydratedWire, rawWireTranscript, t)) {
      const sameHydratedRev =
        !t.sessionRev ||
        !hydratedWire.sessionRev ||
        hydratedWire.sessionRev === t.sessionRev;
      wireTranscript = mergeRicherTranscript(hydratedWire.transcript, rawWireTranscript, {
        sameRev: sameHydratedRev,
        isRunning: isTaskRunningOrApproval,
      });
    }
    const serverWireTotalCount = Math.max(
      Number(t.totalTranscriptCount) || 0,
      Number(t.messageCount) || 0,
      wireTranscript.length
    );
    const expandedEntry = expandedTranscriptBySession.get(t.id);
    let baseTranscript = [...wireTranscript];
    if (
      expandedEntry &&
      Array.isArray(expandedEntry.transcript) &&
      (
        expandedEntry.transcript.length > wireTranscript.length ||
        (
          expandedEntry.transcript.length === wireTranscript.length &&
          (
            getLastAssistantTextLen(expandedEntry.transcript) > getLastAssistantTextLen(wireTranscript) ||
            getTotalTranscriptTextLen(expandedEntry.transcript) > getTotalTranscriptTextLen(wireTranscript)
          )
        )
      )
    ) {
      baseTranscript = mergeRicherTranscript(expandedEntry.transcript, wireTranscript, {
        sameRev: false,
        isRunning: isTaskRunningOrApproval,
      });
    }
    const pendingPromptCmds = pendingPromptByAgent.get(t.id) || [];
    const inflightPromptCmds = inflightPromptByAgent.get(t.id) || [];
    const queuedCmds = pendingPromptCmds.filter(c => c.queued || !isHostOnlineNow);
    const dispatchingCmds = pendingPromptCmds.filter(c => !c.queued && isHostOnlineNow);
    const expiredCmds = expiredByAgent.get(t.id) || [];
    const optimisticList = optMap[t.id] || [];
    const serverConcludedAt = t.status === 'idle' && !t.isMidTurn
      ? Math.max(Number(t.lastConclusionAt) || 0, t.turnState === 'conclusion' ? (Number(t.updatedAt) || 0) : 0)
      : 0;
    const remainingOpt = [];
    const renderedOptItems = [];
    for (const opt of optimisticList) {
      if (!opt || nowMs - opt.time >= 180000) {
        dirtyState.optMapDirty = true;
        continue;
      }
      const concludedSinceOpt = Boolean(
        t.status === 'idle' &&
        !t.isMidTurn &&
        ((serverConcludedAt > 0 && serverConcludedAt > (opt.time || 0)) ||
          (typeof opt.baselineTotalCount === 'number' && serverWireTotalCount >= opt.baselineTotalCount + 2))
      );
      if (
        concludedSinceOpt ||
        (opt.cmdId && cancelledOrFailedIds.has(opt.cmdId)) ||
        hasOptimisticSyncedToWire(wireTranscript, serverWireTotalCount, opt) ||
        expiredCmds.some(ec => (opt.cmdId && ec.id === opt.cmdId) || matchesOptimisticUserText(ec.text, opt))
      ) {
        dirtyState.optMapDirty = true;
        continue;
      }
      remainingOpt.push(opt);
      if (queuedCmds.some(qc => (opt.cmdId && qc.id === opt.cmdId) || matchesOptimisticUserText(qc.text, opt))) {
        continue;
      }
      renderedOptItems.push(opt);
      baseTranscript.push({ role: 'user', text: opt.text, time: opt.time, optId: opt.id });
    }
    for (const dc of [...dispatchingCmds, ...inflightPromptCmds]) {
      const alreadyRendered = renderedOptItems.some(
        opt => (opt.cmdId && dc.id && opt.cmdId === dc.id) || matchesOptimisticUserText(dc.text, opt)
      );
      const alreadySynced = hasOptimisticSyncedToWire(wireTranscript, serverWireTotalCount, {
        text: dc.text,
        rawText: dc.text,
        baselineSameUserCount: typeof dc.baselineSameCount === 'number' ? dc.baselineSameCount : 0,
        baselineTotalCount: typeof dc.baselineTotalCount === 'number' ? dc.baselineTotalCount : 0,
      });
      if (!alreadyRendered && !alreadySynced) {
        renderedOptItems.push({ cmdId: dc.id || '', text: dc.text, rawText: dc.text });
        baseTranscript.push({
          role: 'user',
          text: dc.text,
          time: dc.createdAt || nowMs,
        });
      }
    }
    for (const ec of expiredCmds) {
      if (nowMs - (ec.at || 0) <= 30 * 60 * 1000) {
        baseTranscript.push({
          role: 'user',
          text: ec.text,
          time: ec.createdAt || ec.at || nowMs,
          expiredCmdId: ec.id,
          expiredError: ec.error || '电脑超过 10 分钟未上线，该指令已超时未执行',
        });
      }
    }
    for (const qc of queuedCmds) {
      baseTranscript.push({
        role: 'user',
        text: qc.text,
        time: qc.createdAt || nowMs,
        queuedCmdId: qc.id,
        expiresAt: qc.expiresAt || 0,
      });
    }
    if (optMap[t.id]) {
      if (remainingOpt.length > 0) {
        optMap[t.id] = remainingOpt;
      } else {
        delete optMap[t.id];
        dirtyState.optMapDirty = true;
      }
    }
    const transcript = baseTranscript;
    const lastMsg = transcript.length > 0 ? transcript[transcript.length - 1] : null;
    const project = t.project || (t.cwd ? t.cwd.split('/').filter(Boolean).pop() : '默认工作区') || '默认工作区';
    const activeInflightCmds = inflightPromptCmds.filter(ic => {
      if (t.status === 'idle' && !t.isMidTurn) {
        if (serverConcludedAt > 0 && serverConcludedAt > (ic.createdAt || 0)) return false;
        if (typeof ic.baselineTotalCount === 'number' && serverWireTotalCount >= ic.baselineTotalCount + 2) return false;
      }
      return true;
    });
    const hasActiveInflight = isHostOnlineNow && (dispatchingCmds.length > 0 || activeInflightCmds.length > 0 || renderedOptItems.length > 0);
    const status = pendingApp
      ? 'approval'
      : (t.status === 'running' || hasActiveInflight
        ? 'running'
        : (t.status === 'approval' && usedFastApprovals ? 'running' : (t.status || 'idle')));
    const queuedCount = queuedCmds.length;
    const rawIdStr = String(t.id || '');
    const harness = t.harness || (
      rawIdStr.startsWith('agy-ide:') ? 'antigravity-ide' :
        rawIdStr.startsWith('codex:') ? 'codex' :
          rawIdStr.startsWith('workbuddy:') ? 'workbuddy' :
            rawIdStr.startsWith('doubao:') ? 'doubao' :
              rawIdStr.startsWith('claude:') ? 'claude' : 'dsh'
    );
    const harnessLabel = t.harnessLabel || (
      harness === 'antigravity-ide' ? 'Antigravity IDE' :
        harness === 'codex' ? 'Codex' :
          harness === 'workbuddy' ? 'WorkBuddy' :
            harness === 'doubao' ? '豆包电脑版' :
              harness === 'claude' ? 'Claude Code' : 'DeepSeek Harness'
    );

    const isStalledMidTurn = Boolean(status === 'idle' && (t.isMidTurn || lastMsg?.isToolStepOnly));
    let lastConclusionAt = Number(t.lastConclusionAt) || 0;
    if (!lastConclusionAt && status === 'idle' && !isStalledMidTurn && lastMsg?.role === 'assistant' && Boolean(lastMsg?.text)) {
      lastConclusionAt = ts;
    }
    const lastInterruptedAt = Number(t.lastInterruptedAt) || 0;
    const turnState = status === 'approval'
      ? 'approval'
      : status === 'running'
        ? 'running'
        : t.turnState === 'interrupted'
          ? 'interrupted'
          : (t.turnState === 'conclusion' || lastConclusionAt > 0)
            ? 'conclusion'
            : 'idle';

    const latestMsgText = String(lastMsg?.text || '').trim();
    const serverRunningSummary = t.status === 'running' ? String(t.runningSummary || '').trim() : '';
    const rawPreview = status === 'running'
      ? (serverRunningSummary || (hasActiveInflight ? '💭 已发送，等待电脑端开始执行…' : '') || latestMsgText || t.lastOutput || '正在思考与执行任务...')
      : status === 'approval'
        ? (pendingApp?.promptTitle || pendingApp?.reason || latestMsgText || t.lastOutput || '等待你批准工具执行')
        : (latestMsgText || t.lastOutput || t.cwd || '点击查看对话详情');

    const changedFiles = Array.isArray(t.changedFiles)
      ? t.changedFiles
      : (Array.isArray(pendingApp?.changedFiles) ? pendingApp.changedFiles : []);
    const artifacts = Array.isArray(t.artifacts)
      ? t.artifacts
      : (Array.isArray(pendingApp?.artifacts) ? pendingApp.artifacts : []);

    const totalTranscriptCount = Math.max(
      Number(t.totalTranscriptCount) || 0,
      Number(t.messageCount) || 0,
      transcript.length
    );
    const omittedTranscriptCount = expandedEntry
      ? 0
      : Math.max(0, Number(t.omittedTranscriptCount) || (totalTranscriptCount - wireTranscript.length));

    const cleanPrev = cleanPreviewText(String(rawPreview || '').slice(0, 360)) || '点击查看对话详情';
    const msgCountVal = totalTranscriptCount || transcript.length || 0;
    const conclusionSig = `${turnState}:${msgCountVal}:${cleanPrev.slice(0, 80)}`;

    let lastUserInputAt = Number(t.lastUserInputAt) || 0;
    if (!lastUserInputAt && Array.isArray(transcript) && transcript.length > 0) {
      for (let i = transcript.length - 1; i >= 0; i -= 1) {
        const m = transcript[i];
        if (m && m.role === 'user' && Number(m.time) > 0) {
          lastUserInputAt = Number(m.time);
          break;
        }
      }
    }
    let sortTime = 0;
    if (status === 'running' || queuedCount > 0) {
      if (lastUserInputAt > 0) {
        sortTime = lastUserInputAt;
        runningSortAnchorBySession.set(t.id, lastUserInputAt);
      } else if (runningSortAnchorBySession.has(t.id)) {
        sortTime = runningSortAnchorBySession.get(t.id);
      } else {
        sortTime = ts;
        runningSortAnchorBySession.set(t.id, ts);
      }
    } else {
      runningSortAnchorBySession.delete(t.id);
    }

    return {
      id: t.id,
      hostId: h.hostId,
      hostName: h.hostName || h.hostId,
      hostOnline: isHostOnlineNow,
      hostLastSeen: Number(h.lastSeen) || 0,
      harness,
      harnessLabel,
      controlMode: t.controlMode || 'managed',
      capabilities: t.capabilities || null,
      stateMeta: t.stateMeta || null,
      sessionRev: t.sessionRev || '',
      title: t.title || '未命名会话',
      project,
      cwd: t.cwd || '',
      status,
      turnState,
      lastConclusionAt,
      lastInterruptedAt,
      lastUserInputAt,
      sortTime,
      conclusionSig,
      approvalObj: pendingApp || null,
      changedFiles,
      artifacts,
      queuedCount,
      msgCount: msgCountVal,
      totalTranscriptCount,
      omittedTranscriptCount,
      hasMoreTranscript: Boolean(omittedTranscriptCount > 0 || (t.hasMoreTranscript && !expandedEntry)),
      updatedAt: ts,
      timeLabel: formatTime(ts),
      pinned: (hubState.sessionPinState && Object.prototype.hasOwnProperty.call(hubState.sessionPinState, t.id))
        ? Boolean(hubState.sessionPinState[t.id]?.pinned)
        : (typeof t.pinned === 'boolean' ? t.pinned : Boolean(pinnedMap[t.id])),
      unread: false,
      hasUnreadConclusion: false,
      isUnreadInterrupted: false,
      isRecentActive: false,
      lastRole: lastMsg?.role || 'assistant',
      lastIsToolStepOnly: Boolean(lastMsg?.isToolStepOnly),
      isStalledMidTurn,
      lastPreview: cleanPrev,
      rawLastPreview: rawPreview,
      runningSummary: String(t.runningSummary || ''),
      activeSubagents: Array.isArray(t.activeSubagents) ? t.activeSubagents : [],
      pluginToolEvents: Array.isArray(t.pluginToolEvents) ? t.pluginToolEvents : [],
      transcript,
      _wireTranscript: wireTranscript,
      _wireTotalCount: serverWireTotalCount,
      _wireTruncated: Boolean(
        !expandedEntry &&
        (
          isLikelyTruncatedReplyText(wireTranscript) ||
          (
            !(hydratedWire && (hydratedWire.complete || hydratedWire.latestComplete) && wireTranscript !== rawWireTranscript) &&
            (t.wireTruncated && wireTranscript === rawWireTranscript)
          )
        )
      ),
      _historyTextTruncated: Boolean(
        !expandedEntry &&
        !(
          hydratedWire &&
          hydratedWire.complete &&
          (!t.sessionRev || !hydratedWire.sessionRev || hydratedWire.sessionRev === t.sessionRev)
        ) &&
        (
          (t.historyTextTruncated && wireTranscript === rawWireTranscript) ||
          hasTruncatedEarlierTurnText(wireTranscript)
        )
      ),
    };
  }

  function applyReadStatusToNormalizedSession(s, { serverReadMap, activeSessionId, chatOpenNow, nowMs, dirtyState }) {
    const srvRead = serverReadMap[s.id];
    const srvSigStr = String(srvRead?.sig || '');
    const isLegacyNonConclusionSrvRead = /^(?:running|approval):/.test(srvSigStr);
    if (srvRead && !srvRead.unread && !isLegacyNonConclusionSrvRead) {
      if (srvRead.at && (!seenMap[s.id] || srvRead.at > seenMap[s.id])) {
        seenMap[s.id] = srvRead.at;
        dirtyState.seenDirty = true;
      }
      if (srvSigStr && seenSigMap[s.id] !== srvSigStr && (!seenMap[s.id] || srvRead.at >= seenMap[s.id])) {
        seenSigMap[s.id] = srvSigStr;
        dirtyState.seenDirty = true;
      }
    }

    if (s.status === 'running' || s.status === 'approval') {
      if (!seenMap[s.id]) {
        seenMap[s.id] = s.lastConclusionAt || 1;
        dirtyState.seenDirty = true;
      }
      s.hasUnreadConclusion = false;
      s.isUnreadInterrupted = false;
      s.unread = false;
      return;
    }

    const effectiveConclusionAt = Math.max(
      Number(s.lastConclusionAt) || 0,
      s.turnState === 'conclusion' ? (Number(s.updatedAt) || 0) : 0
    );

    if (s.id === activeSessionId && chatOpenNow) {
      const maxTs = Math.max(seenMap[s.id] || 0, s.updatedAt || 0, effectiveConclusionAt);
      if (seenMap[s.id] !== maxTs || (s.turnState === 'conclusion' && seenSigMap[s.id] !== s.conclusionSig)) {
        seenMap[s.id] = maxTs;
        if (s.turnState === 'conclusion') {
          seenSigMap[s.id] = s.conclusionSig;
          if (!srvRead || srvRead.unread || srvRead.sig !== s.conclusionSig) {
            syncSessionReadToServer(s.id, s.conclusionSig, maxTs);
          }
        }
        dirtyState.seenDirty = true;
      }
    }

    if (!seenMap[s.id]) {
      if (srvRead?.unread && s.turnState === 'conclusion' && s.id !== activeSessionId) {
        seenMap[s.id] = Math.max(1, (effectiveConclusionAt || s.updatedAt || 2) - 1000);
      } else {
        seenMap[s.id] = Math.max(s.updatedAt || 0, effectiveConclusionAt, nowMs);
        if (s.turnState === 'conclusion') {
          seenSigMap[s.id] = s.conclusionSig;
        }
      }
      dirtyState.seenDirty = true;
    }

    const seenAt = Number(seenMap[s.id]) || 0;
    const seenSig = String(seenSigMap[s.id] || '');
    const isCurrentOpen = s.id === activeSessionId && chatOpenNow;
    const serverSaysUnread = Boolean(srvRead?.unread && s.conclusionSig !== seenSig);
    s.hasUnreadConclusion = !isCurrentOpen
      && s.turnState === 'conclusion'
      && s.conclusionSig !== seenSig
      && (serverSaysUnread || (effectiveConclusionAt > 0 && effectiveConclusionAt > seenAt));
    s.isUnreadInterrupted = !isCurrentOpen
      && s.turnState === 'interrupted'
      && (s.lastInterruptedAt || s.updatedAt) > seenAt;
    s.unread = s.hasUnreadConclusion || s.isUnreadInterrupted;
  }

  function getNormalizedSessions(opts = {}) {
    const filterHostId = opts.hostId !== undefined ? opts.hostId : getCurrentHostId();
    const activeSessionId = opts.activeSessionId !== undefined ? opts.activeSessionId : getActiveSessionId();
    const chatOpenNow = opts.isChatOpenNow !== undefined ? Boolean(opts.isChatOpenNow) : Boolean(isChatOpenNow());

    const list = [];
    const optMap = ensureOptimisticMsgsMap();
    const dirtyState = { optMapDirty: false, seenDirty: false };
    const nowMs = now();

    for (const h of hubState.hosts || []) {
      if (filterHostId && filterHostId !== 'ALL_HOSTS' && h.hostId !== filterHostId) continue;
      const tasks = h.bridgeState?.tasks || [];
      const hostCtx = buildHostNormalizationContext(h, nowMs);
      for (const t of tasks) {
        const normalized = normalizeSingleTaskForHost(h, t, hostCtx, optMap, nowMs, dirtyState);
        if (normalized) list.push(normalized);
      }
    }
    if (dirtyState.optMapDirty) {
      persistOptimisticMsgsMap();
    }

    maybeMigrateLegacyLocalPinsToServer();
    const sortedByTime = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const serverReadMap = hubState.sessionReadState || {};
    sortedByTime.forEach((s) => {
      applyReadStatusToNormalizedSession(s, { serverReadMap, activeSessionId, chatOpenNow, nowMs, dirtyState });
    });

    if (dirtyState.seenDirty && !isDemoMode) {
      schedulePersistSeenMaps();
    }

    return sortNormalizedSessions(list);
  }

  function findSessionGlobal(sessionId, opts = {}) {
    const targetId = String(sessionId || '');
    if (!targetId) return null;
    const activeSessionId = opts.activeSessionId !== undefined ? opts.activeSessionId : getActiveSessionId();
    const chatOpenNow = opts.isChatOpenNow !== undefined ? Boolean(opts.isChatOpenNow) : Boolean(isChatOpenNow());
    const hosts = hubState.hosts || [];
    for (const h of hosts) {
      const tasks = h?.bridgeState?.tasks;
      if (!Array.isArray(tasks) || tasks.length === 0) continue;
      let matchedTask = null;
      for (let i = 0; i < tasks.length; i += 1) {
        if (tasks[i] && tasks[i].id === targetId) {
          matchedTask = tasks[i];
          break;
        }
      }
      if (!matchedTask) continue;
      const nowMs = now();
      const optMap = ensureOptimisticMsgsMap();
      const dirtyState = { optMapDirty: false, seenDirty: false };
      const hostCtx = buildHostNormalizationContext(h, nowMs);
      const normalized = normalizeSingleTaskForHost(h, matchedTask, hostCtx, optMap, nowMs, dirtyState);
      if (!normalized) continue;
      if (dirtyState.optMapDirty) {
        persistOptimisticMsgsMap();
      }
      maybeMigrateLegacyLocalPinsToServer();
      const serverReadMap = hubState.sessionReadState || {};
      applyReadStatusToNormalizedSession(normalized, { serverReadMap, activeSessionId, chatOpenNow, nowMs, dirtyState });
      if (dirtyState.seenDirty && !isDemoMode) {
        schedulePersistSeenMaps();
      }
      return { session: normalized, host: h };
    }
    return null;
  }

  return {
    getHubState: () => hubState,
    setHubState,
    applyFastApprovalSnapshot,
    setPushApprovalHint,
    clearPushApprovalHint,
    subscribe,
    pinnedMap,
    seenMap,
    seenSigMap,
    persistPinnedMap,
    persistSeenMaps,
    expandedTranscriptBySession,
    hydratedWireTranscriptBySession,
    hydratingWireSessionIds,
    hostHydratedSessionRevBySession,
    runningSortAnchorBySession,
    ensureOptimisticMsgsMap,
    persistOptimisticMsgsMap,
    syncSessionReadToServer,
    syncSessionPinToServer,
    maybeMigrateLegacyLocalPinsToServer,
    getNormalizedSessions,
    findSessionGlobal,
  };
}
