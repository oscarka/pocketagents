// Lossless-metadata localStorage cache serializer/restorer for instant 0ms first paint.
// Preserves server-authoritative `sessionPinState`, `sessionReadState`, per-task `pinned`
// & `lastUserInputAt`, host liveness (`lastSeen`, `activelyConnected`), and `approvals`
// so reloads / PWA resumes / OTA refreshes NEVER flash stale local pins or wrong order.

export function buildCachedHubStateSnapshot(state, now = Date.now()) {
  const compactHosts = (state?.hosts || []).map(h => ({
    hostId: h.hostId,
    hostName: h.hostName,
    online: h.online,
    lastSeen: h.lastSeen,
    activelyConnected: h.activelyConnected,
    bridgeState: h.bridgeState
      ? {
        workspaces: h.bridgeState.workspaces || [],
        approvals: Array.isArray(h.bridgeState.approvals) ? h.bridgeState.approvals : [],
        modelCatalog: h.bridgeState.modelCatalog || {},
        turbo: h.bridgeState.turbo || null,
        systemTelemetry: h.bridgeState.systemTelemetry || null,
        tasks: (h.bridgeState.tasks || []).map((t, tIdx) => {
          const isHot = tIdx < 8 || Boolean(t.pinned) || t.status === 'running' || t.status === 'approval';
          const maxCachedLen = isHot ? 24000 : 600;
          const srcTr = Array.isArray(t.transcript) ? t.transcript : [];
          let slicedCacheTr = srcTr.slice(-(isHot ? 6 : 2));
          if (slicedCacheTr.length > 0 && srcTr.some(m => m?.role === 'user') && !slicedCacheTr.some(m => m?.role === 'user')) {
            const lastUser = [...srcTr].reverse().find(m => m?.role === 'user');
            if (lastUser) {
              slicedCacheTr = [lastUser, ...slicedCacheTr.slice(-(isHot ? 5 : 1))];
            }
          }
          let cacheSliced = Boolean(t.wireTruncated || (!isHot && srcTr.length > slicedCacheTr.length));
          const cachedTranscript = slicedCacheTr.map(m => {
            const rawText = String(m?.text || '');
            if (rawText.length > maxCachedLen) cacheSliced = true;
            return {
              index: m.index,
              role: m.role,
              text: rawText.slice(0, maxCachedLen),
              time: m.time,
              ...(isHot && m.thinking ? { thinking: String(m.thinking).slice(0, 2000) } : {}),
              ...(isHot && Array.isArray(m.tools) && m.tools.length > 0 ? { tools: m.tools.slice(0, 8) } : {}),
              artifacts: m.artifacts || [],
            };
          });
          return {
            id: t.id,
            rawId: t.rawId,
            shortId: t.shortId,
            harness: t.harness,
            harnessLabel: t.harnessLabel,
            model: t.model,
            title: t.title,
            status: t.status,
            turnState: t.turnState,
            statusLabel: t.statusLabel,
            project: t.project,
            cwd: t.cwd,
            ...(typeof t.pinned === 'boolean' ? { pinned: t.pinned } : {}),
            lastActivity: t.lastActivity,
            updatedAt: t.updatedAt,
            ...(Number(t.lastUserInputAt) > 0 ? { lastUserInputAt: Number(t.lastUserInputAt) } : {}),
            lastConclusionAt: t.lastConclusionAt,
            ...(Number(t.lastInterruptedAt) > 0 ? { lastInterruptedAt: Number(t.lastInterruptedAt) } : {}),
            lastOutput: String(t.lastOutput || '').slice(0, 260),
            runningSummary: String(t.runningSummary || '').slice(0, 200),
            pendingApproval: t.pendingApproval || null,
            changedFiles: Array.isArray(t.changedFiles) ? t.changedFiles.slice(-8) : [],
            artifacts: t.artifacts || [],
            messageCount: t.messageCount || 0,
            totalTranscriptCount: t.totalTranscriptCount || t.messageCount || srcTr.length,
            omittedTranscriptCount: Math.max(
              0,
              (t.totalTranscriptCount || t.messageCount || srcTr.length) - cachedTranscript.length
            ),
            wireTruncated: cacheSliced,
            transcript: cachedTranscript,
          };
        }),
      }
      : { tasks: [], approvals: [] },
  }));

  const payload = {
    cachedAt: now,
    activeHostId: state?.activeHostId || '',
    hosts: compactHosts,
  };
  if (state?.sessionPinState && typeof state.sessionPinState === 'object') {
    payload.sessionPinState = state.sessionPinState;
  }
  if (state?.sessionReadState && typeof state.sessionReadState === 'object') {
    payload.sessionReadState = state.sessionReadState;
  }
  return payload;
}

export function restoreCachedHubStateSnapshot(parsed, now = Date.now(), maxAgeMs = 60 * 60 * 1000) {
  if (
    !parsed ||
    !Array.isArray(parsed.hosts) ||
    parsed.hosts.length === 0 ||
    Number(parsed.cachedAt || 0) <= now - maxAgeMs
  ) {
    return null;
  }
  return {
    hosts: parsed.hosts,
    activeHostId: parsed.activeHostId || '',
    ...(parsed.sessionPinState && typeof parsed.sessionPinState === 'object'
      ? { sessionPinState: parsed.sessionPinState }
      : {}),
    ...(parsed.sessionReadState && typeof parsed.sessionReadState === 'object'
      ? { sessionReadState: parsed.sessionReadState }
      : {}),
    migrations: [],
    shares: [],
    pushSubscriptions: [],
  };
}

/**
 * Reconcile legacy localStorage `pinnedMap` (`dsh_pinned_v4`) against server-authoritative
 * `state.sessionPinState` and per-task `t.pinned`, purging stale unpinned entries (e.g. a
 * session unpinned on desktop IDE) so fallback never resurrects ghost pinned items.
 */
export function reconcileLocalPinnedMapFromState(pinnedMap, state) {
  if (!pinnedMap || typeof pinnedMap !== 'object' || !state || typeof state !== 'object') {
    return false;
  }
  let changed = false;
  const srvPins = state.sessionPinState && typeof state.sessionPinState === 'object'
    ? state.sessionPinState
    : null;
  if (srvPins) {
    for (const [sid, entry] of Object.entries(srvPins)) {
      if (!sid) continue;
      const nextVal = Boolean(entry?.pinned);
      if (Boolean(pinnedMap[sid]) !== nextVal) {
        if (nextVal) pinnedMap[sid] = true;
        else delete pinnedMap[sid];
        changed = true;
      }
    }
  }
  for (const h of state.hosts || []) {
    for (const t of h?.bridgeState?.tasks || []) {
      if (!t || !t.id || typeof t.pinned !== 'boolean') continue;
      if (srvPins && Object.prototype.hasOwnProperty.call(srvPins, t.id)) continue;
      if (Boolean(pinnedMap[t.id]) !== t.pinned) {
        if (t.pinned) pinnedMap[t.id] = true;
        else delete pinnedMap[t.id];
        changed = true;
      }
    }
  }
  return changed;
}
