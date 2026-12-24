// Lossless-metadata localStorage cache serializer/restorer for instant 0ms first paint.
// Preserves server-authoritative `sessionPinState`, `sessionReadState`, per-task metadata
// (default-passthrough via shared `compactTaskPreservingMetadata`, never dropping future scalar fields),
// host liveness (`lastSeen`, `activelyConnected`), and `approvals` so reloads / PWA resumes / OTA refreshes
// NEVER flash stale local pins or wrong order.
import { compactTaskPreservingMetadata } from '../../../shared/session-policy.js';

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
        ...(Array.isArray(h.bridgeState.harnesses)
          ? {
            harnesses: h.bridgeState.harnesses.map(item =>
              typeof item === 'string'
                ? item
                : {
                  id: item?.id || item?.harness || '',
                  installed: Boolean(item?.installed),
                  ...(typeof item?.hasBinary === 'boolean' ? { hasBinary: item.hasBinary } : {}),
                  ...(typeof item?.attachedDesktop === 'boolean' ? { attachedDesktop: item.attachedDesktop } : {}),
                  ...(item?.capabilities && typeof item.capabilities.canCreateSession === 'boolean'
                    ? { capabilities: { canCreateSession: item.capabilities.canCreateSession } }
                    : {}),
                },
            ),
          }
          : {}),
        ...(h.bridgeState.antigravityStatus && typeof h.bridgeState.antigravityStatus === 'object'
          ? { antigravityStatus: h.bridgeState.antigravityStatus }
          : {}),
        ...(h.bridgeState.supportsMemberIsolation ? { supportsMemberIsolation: true } : {}),
        turbo: h.bridgeState.turbo || null,
        systemTelemetry: h.bridgeState.systemTelemetry || null,
        tasks: (h.bridgeState.tasks || []).map((t, tIdx) => {
          // Keep synchronous localStorage snapshot lightweight (~85% smaller) for 0ms list boot;
          // full per-session transcripts persist asynchronously off-main-thread in IndexedDB.
          const isHot = tIdx < 8 || Boolean(t.pinned) || t.status === 'running' || t.status === 'approval';
          const maxCachedLen = isHot ? 600 : 220;
          const srcTr = Array.isArray(t.transcript) ? t.transcript : [];
          let slicedCacheTr = srcTr.slice(-(isHot ? 2 : 1));
          if (isHot && slicedCacheTr.length > 0 && srcTr.some(m => m?.role === 'user') && !slicedCacheTr.some(m => m?.role === 'user')) {
            const lastUser = [...srcTr].reverse().find(m => m?.role === 'user');
            if (lastUser) {
              slicedCacheTr = [lastUser, ...slicedCacheTr.slice(-1)];
            }
          }
          let cacheSliced = Boolean(t.wireTruncated || srcTr.length > slicedCacheTr.length);
          const cachedTranscript = slicedCacheTr.map(m => {
            const rawText = String(m?.text || '');
            if (rawText.length > maxCachedLen) cacheSliced = true;
            return {
              index: m.index,
              role: m.role,
              text: rawText.slice(0, maxCachedLen),
              time: m.time,
              artifacts: [],
            };
          });
          return compactTaskPreservingMetadata(t, {
            ...(Number(t.lastUserInputAt) > 0 ? { lastUserInputAt: Number(t.lastUserInputAt) } : {}),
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
          });
        }),
      }
      : { tasks: [], approvals: [] },
  }));

  const payload = {
    cachedAt: now,
    ...(state?.role ? { role: state.role } : {}),
    ...(state?.currentMember ? { currentMember: state.currentMember } : {}),
    activeHostId: state?.activeHostId || '',
    hosts: compactHosts,
  };
  if (state?.sessionPinState && typeof state.sessionPinState === 'object') {
    payload.sessionPinState = state.sessionPinState;
  }
  if (state?.sessionReadState && typeof state.sessionReadState === 'object') {
    payload.sessionReadState = state.sessionReadState;
  }
  if (Array.isArray(state?.relays) && state.relays.length > 0 && state?.role !== 'member') {
    payload.relays = state.relays.slice(0, 12);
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
    ...(parsed.role ? { role: parsed.role } : {}),
    ...(parsed.currentMember ? { currentMember: parsed.currentMember } : {}),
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
    relays: Array.isArray(parsed.relays) && parsed.role !== 'member' ? parsed.relays : [],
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
