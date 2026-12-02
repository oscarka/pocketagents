export const CONFIDENCE_RANK = { low: 1, medium: 2, high: 3 }
export const highConfidenceSessionStates = new Map()

/**
 * 5-second hysteresis protection window:
 * Prevents low-confidence heuristics (`ps-heuristic` / `mtime-decay`) OR transient medium-confidence
 * `jsonl-tail` fallbacks (when `ls-rpc` briefly drops out while a session was running/waiting)
 * from overriding a recent high-confidence (`ls-rpc`) state observation within `windowMs` (default 5000ms).
 */
export function applyStateHysteresis(session, stateCache = highConfidenceSessionStates, now = Date.now(), windowMs = 5000) {
  if (!session || !session.id) return session
  const meta = session.stateMeta || { source: 'unknown', observedAt: now, confidence: 'low' }
  const curRank = CONFIDENCE_RANK[meta.confidence] || 1
  const prev = stateCache.get(session.id)

  if (curRank >= 3) {
    stateCache.set(session.id, {
      status: session.status,
      turnState: session.turnState,
      isMidTurn: Boolean(session.isMidTurn),
      hasActiveBackgroundTask: Boolean(session.hasActiveBackgroundTask),
      pinned: Boolean(session.pinned),
      statusLabel: session.statusLabel,
      pendingApproval: session.pendingApproval,
      stateMeta: { ...meta, observedAt: now },
      recordedAt: now,
    })
    if (stateCache.size > 200) {
      const oldest = stateCache.keys().next().value
      stateCache.delete(oldest)
    }
    return session
  }

  const prevWasActive = prev?.status === 'running' || prev?.status === 'approval'
  const shouldProtectMediumIdleDrop =
    curRank === 2 &&
    prevWasActive &&
    session.status === 'idle' &&
    !session.hasLiveSummary

  if (prev && (curRank === 1 || shouldProtectMediumIdleDrop) && now - prev.recordedAt <= windowMs) {
    const restoredApproval = prev.pendingApproval || null
    const restoredStatus = prev.status
    const restoredTurnState = prev.turnState
    const restoredSessionRev = `${session.transcript?.length || 0}:${session.lastStepIndex ?? -1}:${restoredStatus}:${restoredTurnState}:${restoredApproval?.code || ''}`
    return {
      ...session,
      status: restoredStatus,
      turnState: restoredTurnState,
      isMidTurn: prev.isMidTurn,
      hasActiveBackgroundTask: prev.hasActiveBackgroundTask,
      pinned: session.hasLiveSummary ? Boolean(session.pinned) : Boolean(session.pinned || prev.pinned),
      statusLabel: prev.statusLabel,
      pendingApproval: restoredApproval,
      sessionRev: restoredSessionRev,
      stateMeta: {
        ...prev.stateMeta,
        hysteresisProtected: true,
        ignoredLowConfidenceSource: meta.source,
      },
    }
  }

  return session
}
