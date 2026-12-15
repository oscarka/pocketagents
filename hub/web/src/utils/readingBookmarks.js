// Reading continuity helpers for PocketAgents:
// (A) Pick other sessions' pending approvals for the in-chat inline approval bar
// (B) Track & restore interrupted reading session + scroll position after approval jumps
// (C) Auto-capture unfinished long-chat reading progress ("📖 待续读") & manual "📌 待读" bookmarks

export const READING_BOOKMARKS_STORAGE_KEY = 'dsh_reading_bookmarks_v1';
export const READING_COMPLETED_STORAGE_KEY = 'dsh_reading_completed_v1';

const AUTO_BOOKMARK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MANUAL_BOOKMARK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const COMPLETED_SIG_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_READING_BOOKMARKS = 40;
const MAX_COMPLETED_SIGS = 120;
const RETURN_CTX_TTL_MS = 10 * 60 * 1000;

export function buildSessionReadingSig(session) {
  if (!session || typeof session !== 'object') return '';
  // Prefer host-generated deterministic sessionRev + conclusion/interrupted timestamp:
  // unlike frontend `session.transcript.length`, these NEVER drift when a cold/wire-truncated
  // session asynchronously hydrates its full message history or loads earlier turns.
  const rev = String(session.sessionRev || '').trim();
  const conclusionBucket = Math.floor(
    (Number(session.lastConclusionAt) || Number(session.lastInterruptedAt) || 0) / 1000,
  );
  if (rev) {
    return `rev:${rev}:${conclusionBucket}`;
  }
  const concSigRaw = String(session.conclusionSig || '').trim();
  // Strip volatile message count inside normalized `${turnState}:${count}:${preview}` signatures
  // so missing `totalTranscriptCount` on older hosts cannot cause hydration drift.
  const stableConcSig = concSigRaw.replace(/^([a-z_-]+):\d+:/i, '$1:');
  const lastPreview = String(session.lastPreview || '').trim().slice(0, 40);
  const updatedBucket = Math.floor(
    (Number(session.lastConclusionAt) || Number(session.lastInterruptedAt) || Number(session.updatedAt) || 0) / 1000,
  );
  const stableCount = Math.max(
    0,
    Number(session.totalTranscriptCount) || Number(session._wireTotalCount) || 0,
  );
  if (!stableConcSig && !lastPreview && !updatedBucket && !stableCount) return '';
  return `sig:${stableCount}:${stableConcSig}:${lastPreview}:${updatedBucket}`;
}

export function pruneCompletedReadingSigs(rawMap, now = Date.now()) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  const entries = [];
  for (const [sid, val] of Object.entries(rawMap)) {
    const id = String(sid || '').trim();
    if (!id || !val || typeof val !== 'object') continue;
    const sig = String(val.sig || '').trim();
    if (!sig) continue;
    const at = Number(val.at) || now;
    if (now - at > COMPLETED_SIG_TTL_MS) continue;
    entries.push([id, { sig, at }]);
  }
  entries.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  for (const [id, item] of entries.slice(0, MAX_COMPLETED_SIGS)) {
    out[id] = item;
  }
  return out;
}

export function loadCompletedReadingSigs(storage = typeof localStorage !== 'undefined' ? localStorage : null, now = Date.now()) {
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const raw = storage.getItem(READING_COMPLETED_STORAGE_KEY);
    if (!raw) return {};
    return pruneCompletedReadingSigs(JSON.parse(raw), now);
  } catch {
    return {};
  }
}

export function saveCompletedReadingSigs(map, storage = typeof localStorage !== 'undefined' ? localStorage : null, now = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    const cleaned = pruneCompletedReadingSigs(map, now);
    storage.setItem(READING_COMPLETED_STORAGE_KEY, JSON.stringify(cleaned));
  } catch { }
}

export function isSessionReadingCompleted(completedMap, sessionId, contentSig) {
  const id = String(sessionId || '').trim();
  const sig = String(contentSig || '').trim();
  if (!id || !sig || !completedMap || typeof completedMap !== 'object') return false;
  return Boolean(completedMap[id]?.sig && completedMap[id].sig === sig);
}

export function markSessionReadingCompleted(completedMap, sessionId, contentSig, { now = Date.now() } = {}) {
  const id = String(sessionId || '').trim();
  const sig = String(contentSig || '').trim();
  if (!id || !sig || !completedMap || typeof completedMap !== 'object') return false;
  if (completedMap[id]?.sig === sig) return false;
  completedMap[id] = { sig, at: now };
  return true;
}

export function pruneReadingBookmarks(rawMap, now = Date.now()) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  const entries = [];
  for (const [sid, val] of Object.entries(rawMap)) {
    const id = String(sid || '').trim();
    if (!id || !val || typeof val !== 'object') continue;
    const mode = val.mode === 'manual' ? 'manual' : val.mode === 'auto' ? 'auto' : '';
    if (!mode) continue;
    const updatedAt = Number(val.updatedAt) || now;
    const ttl = mode === 'manual' ? MANUAL_BOOKMARK_TTL_MS : AUTO_BOOKMARK_TTL_MS;
    if (now - updatedAt > ttl) continue;
    const item = {
      mode,
      scrollTop: Math.max(0, Math.round(Number(val.scrollTop) || 0)),
      scrollHeight: Math.max(0, Math.round(Number(val.scrollHeight) || 0)),
      clientHeight: Math.max(0, Math.round(Number(val.clientHeight) || 0)),
      percent: Math.max(1, Math.min(99, Math.round(Number(val.percent) || 1))),
      updatedAt,
    };
    const contentSig = String(val.contentSig || '').trim();
    if (contentSig) item.contentSig = contentSig;
    if (val.replyOffsetTop !== null && val.replyOffsetTop !== undefined && Number.isFinite(Number(val.replyOffsetTop))) {
      item.replyOffsetTop = Math.round(Number(val.replyOffsetTop));
    }
    if (val.fromBottom !== null && val.fromBottom !== undefined && Number.isFinite(Number(val.fromBottom))) {
      item.fromBottom = Math.max(0, Math.round(Number(val.fromBottom)));
    }
    if (val.progressScope === 'reply' || val.progressScope === 'chat') {
      item.progressScope = val.progressScope;
    }
    entries.push([id, item]);
  }
  entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
  for (const [id, item] of entries.slice(0, MAX_READING_BOOKMARKS)) {
    out[id] = item;
  }
  return out;
}

export function loadReadingBookmarks(storage = typeof localStorage !== 'undefined' ? localStorage : null, now = Date.now()) {
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const raw = storage.getItem(READING_BOOKMARKS_STORAGE_KEY);
    if (!raw) return {};
    return pruneReadingBookmarks(JSON.parse(raw), now);
  } catch {
    return {};
  }
}

export function saveReadingBookmarks(map, storage = typeof localStorage !== 'undefined' ? localStorage : null, now = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    const cleaned = pruneReadingBookmarks(map, now);
    storage.setItem(READING_BOOKMARKS_STORAGE_KEY, JSON.stringify(cleaned));
  } catch { }
}

export function computeReadingProgressMetrics({
  scrollTop = 0,
  scrollHeight = 0,
  clientHeight = 0,
  replyTop = null,
  replyBottom = null,
} = {}) {
  const sh = Math.max(0, Math.round(Number(scrollHeight) || 0));
  const ch = Math.max(0, Math.round(Number(clientHeight) || 0));
  const st = Math.max(0, Math.round(Number(scrollTop) || 0));
  const minUnreadPx = ch > 0 ? Math.max(240, Math.round(ch * 0.35)) : 240;
  const fromBottom = ch > 0 && sh > 0 ? Math.max(0, Math.round(sh - st - ch)) : 0;

  const rTop = replyTop !== null && replyTop !== undefined ? Number(replyTop) : NaN;
  const rBottom = replyBottom !== null && replyBottom !== undefined ? Number(replyBottom) : NaN;
  const hasReplyBounds = ch > 0 && sh > 0 && Number.isFinite(rTop) && Number.isFinite(rBottom) && rBottom > rTop + 16;

  if (hasReplyBounds) {
    const replySpan = rBottom - rTop;
    const viewportBottom = st + ch;
    const unreadBelow = Math.max(0, Math.round(rBottom - viewportBottom));
    const viewed = Math.max(0, Math.min(replySpan, viewportBottom - rTop));
    const percent = Math.max(1, Math.min(99, Math.round((viewed / replySpan) * 100)));
    const reachedEnd = unreadBelow <= 120 || (percent >= 90 && unreadBelow <= minUnreadPx);
    const replyOffsetTop = st >= rTop - ch ? Math.round(st - rTop) : null;
    return {
      sh,
      ch,
      st,
      scope: 'reply',
      effectiveSpan: Math.round(replySpan),
      unreadBelow,
      minUnreadPx,
      percent,
      reachedEnd,
      isLongEnough: replySpan >= ch * 1.15,
      replyOffsetTop,
      fromBottom,
    };
  }

  if (sh <= 0 || ch <= 0) {
    return {
      sh,
      ch,
      st,
      scope: 'chat',
      effectiveSpan: sh,
      unreadBelow: 0,
      minUnreadPx,
      percent: 1,
      reachedEnd: false,
      isLongEnough: false,
      replyOffsetTop: null,
      fromBottom: 0,
    };
  }
  const viewed = Math.min(sh, st + ch);
  const percent = Math.max(1, Math.min(99, Math.round((viewed / sh) * 100)));
  const reachedEnd = fromBottom < 120 || (percent >= 90 && fromBottom <= minUnreadPx);
  return {
    sh,
    ch,
    st,
    scope: 'chat',
    effectiveSpan: sh,
    unreadBelow: fromBottom,
    minUnreadPx,
    percent,
    reachedEnd,
    isLongEnough: sh >= ch * 1.5,
    replyOffsetTop: null,
    fromBottom,
  };
}

export function computeReadingProgressPercent(metrics = {}) {
  return computeReadingProgressMetrics(metrics).percent;
}

export function shouldCaptureAutoReadingBookmark(metrics = {}) {
  const m = computeReadingProgressMetrics(metrics);
  if (!m.isLongEnough) return false;
  if (m.unreadBelow < m.minUnreadPx) return false;
  return m.percent <= 85;
}

export function resolveBookmarkRestoreScrollTop(target, boxMetrics = {}) {
  const sh = Math.max(0, Number(boxMetrics.scrollHeight) || 0);
  const ch = Math.max(0, Number(boxMetrics.clientHeight) || 0);
  const maxTop = Math.max(0, sh - ch);
  const clamp = v => Math.max(0, Math.min(maxTop, Math.round(Number(v) || 0)));

  if (target && typeof target === 'object') {
    const rTop = boxMetrics.replyTop !== null && boxMetrics.replyTop !== undefined ? Number(boxMetrics.replyTop) : NaN;
    if (
      target.replyOffsetTop !== null &&
      target.replyOffsetTop !== undefined &&
      Number.isFinite(Number(target.replyOffsetTop)) &&
      Number.isFinite(rTop) &&
      rTop >= 0
    ) {
      return clamp(rTop + Number(target.replyOffsetTop));
    }
    const savedSh = Number(target.scrollHeight) || 0;
    if (
      target.fromBottom !== null &&
      target.fromBottom !== undefined &&
      Number.isFinite(Number(target.fromBottom)) &&
      savedSh > 0 &&
      sh > 0 &&
      Math.abs(sh - savedSh) > 200
    ) {
      return clamp(sh - ch - Number(target.fromBottom));
    }
    return clamp(target.scrollTop);
  }
  return clamp(target);
}

export function getReadingBookmark(map, sessionId) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return null;
  const item = map[id];
  if (!item || (item.mode !== 'manual' && item.mode !== 'auto')) return null;
  return item;
}

export function getReadingBookmarkMode(map, sessionId) {
  const item = getReadingBookmark(map, sessionId);
  return item ? item.mode : '';
}

export function isAutoReadingBookmarkInvalidForSession(
  bm,
  session,
  { completedMap = null, sessionReadState = null } = {},
) {
  if (!bm || bm.mode !== 'auto' || !session || typeof session !== 'object') return false;
  if (session.status === 'running' || session.status === 'approval') return true;
  if ((Number(session.queuedCount) || 0) > 0) return true;
  if (session.hasUnreadConclusion || session.isUnreadInterrupted) return true;
  const bmAt = Number(bm.updatedAt) || 0;
  const srvRead = session.id && sessionReadState ? sessionReadState[session.id] : null;
  if (srvRead?.unread) {
    // Ignore stale in-flight server `unread: true` from BEFORE this bookmark was captured
    // (i.e. user opened a fresh unread turn on mobile, local `seenSigMap` cleared `hasUnreadConclusion`,
    // and user backed out mid-read before the async `/read` round-trip flipped `sessionReadState.unread`).
    const srvAt = Number(srvRead.at) || 0;
    const srvSig = String(srvRead.sig || '').trim();
    const isStalePreBookmarkUnread = Boolean(
      bmAt > 0 &&
      srvAt > 0 &&
      srvAt <= bmAt + 2000 &&
      (!srvSig || !session.conclusionSig || srvSig === session.conclusionSig),
    );
    if (!isStalePreBookmarkUnread) return true;
  }

  const currentSig = buildSessionReadingSig(session);
  if (bm.contentSig && currentSig && bm.contentSig !== currentSig) return true;
  if (completedMap && session.id && currentSig && isSessionReadingCompleted(completedMap, session.id, currentSig)) {
    return true;
  }
  const latestActivityAt = Math.max(
    Number(session.lastUserInputAt) || 0,
    Number(session.lastConclusionAt) || 0,
    Number(session.lastInterruptedAt) || 0,
  );
  if (bmAt > 0 && latestActivityAt > bmAt + 2000) return true;
  return false;
}

export function getEffectiveReadingBookmark(
  map,
  session,
  { completedMap = null, sessionReadState = null } = {},
) {
  if (!session || typeof session !== 'object' || !session.id) return null;
  const bm = getReadingBookmark(map, session.id);
  if (!bm) return null;
  if (isAutoReadingBookmarkInvalidForSession(bm, session, { completedMap, sessionReadState })) {
    return null;
  }
  return bm;
}

export function pruneStaleAutoReadingBookmarks(
  map,
  sessions = [],
  { completedMap = null, sessionReadState = null } = {},
) {
  if (!map || typeof map !== 'object' || !Array.isArray(sessions) || sessions.length === 0) return false;
  let changed = false;
  for (const s of sessions) {
    if (!s || !s.id) continue;
    const bm = getReadingBookmark(map, s.id);
    if (bm?.mode === 'auto' && isAutoReadingBookmarkInvalidForSession(bm, s, { completedMap, sessionReadState })) {
      delete map[s.id];
      changed = true;
    }
  }
  return changed;
}

export function captureReadingLeaveState(
  map,
  sessionId,
  metrics = {},
  {
    now = Date.now(),
    alreadyCompleted = false,
    contentSig = '',
    sessionStatus = '',
    isHydrating = false,
  } = {},
) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return { changed: false, mode: '', reachedBottom: false };
  const existing = getReadingBookmark(map, id);

  // Never create, update, or wipe bookmarks from a half-hydrated truncated cold preview.
  if (isHydrating) {
    return { changed: false, mode: existing?.mode || '', reachedBottom: false };
  }

  const prog = computeReadingProgressMetrics(metrics);

  if (existing?.mode === 'manual') {
    if (prog.ch > 0 && prog.sh > 0) {
      map[id] = {
        ...existing,
        scrollTop: prog.st,
        scrollHeight: prog.sh,
        clientHeight: prog.ch,
        percent: prog.percent,
        ...(prog.replyOffsetTop !== null ? { replyOffsetTop: prog.replyOffsetTop } : {}),
        fromBottom: prog.fromBottom,
        progressScope: prog.scope,
        updatedAt: now,
      };
      if (prog.replyOffsetTop === null) delete map[id].replyOffsetTop;
      return { changed: true, mode: 'manual', reachedBottom: prog.reachedEnd };
    }
    return { changed: false, mode: 'manual', reachedBottom: prog.reachedEnd };
  }

  // Active running or approval-waiting sessions NEVER capture auto "待续读"; clear any obsolete auto bookmark.
  if (sessionStatus === 'running' || sessionStatus === 'approval') {
    if (existing?.mode === 'auto') {
      delete map[id];
      return { changed: true, mode: '', reachedBottom: false };
    }
    return { changed: false, mode: '', reachedBottom: false };
  }

  // If the user has ALREADY read this latest version of the session to the end,
  // scrolling back up later to reference an earlier paragraph MUST NOT resurrect "待续读"!
  if (alreadyCompleted) {
    if (existing?.mode === 'auto') {
      delete map[id];
      return { changed: true, mode: '', reachedBottom: prog.reachedEnd };
    }
    return { changed: false, mode: '', reachedBottom: prog.reachedEnd };
  }

  const nextSig = String(contentSig || existing?.contentSig || '').trim();

  // Existing auto bookmark: ZERO dead zone — either finished (clear + mark completed) or updated with latest progress.
  if (existing?.mode === 'auto') {
    if (prog.ch > 0 && prog.sh > 0) {
      if (prog.reachedEnd) {
        delete map[id];
        return { changed: true, mode: '', reachedBottom: true };
      }
      const nextBm = {
        mode: 'auto',
        scrollTop: prog.st,
        scrollHeight: prog.sh,
        clientHeight: prog.ch,
        percent: prog.percent,
        fromBottom: prog.fromBottom,
        progressScope: prog.scope,
        updatedAt: now,
      };
      if (nextSig) nextBm.contentSig = nextSig;
      if (prog.replyOffsetTop !== null) nextBm.replyOffsetTop = prog.replyOffsetTop;
      map[id] = nextBm;
      return { changed: true, mode: 'auto', reachedBottom: false };
    }
    return { changed: false, mode: 'auto', reachedBottom: false };
  }

  if (shouldCaptureAutoReadingBookmark(metrics)) {
    const nextBm = {
      mode: 'auto',
      scrollTop: prog.st,
      scrollHeight: prog.sh,
      clientHeight: prog.ch,
      percent: prog.percent,
      fromBottom: prog.fromBottom,
      progressScope: prog.scope,
      updatedAt: now,
    };
    if (nextSig) nextBm.contentSig = nextSig;
    if (prog.replyOffsetTop !== null) nextBm.replyOffsetTop = prog.replyOffsetTop;
    map[id] = nextBm;
    return { changed: true, mode: 'auto', reachedBottom: false };
  }

  return { changed: false, mode: '', reachedBottom: prog.reachedEnd };
}

export function toggleManualReadingBookmark(map, sessionId, metrics = {}, { now = Date.now() } = {}) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return { marked: false, mode: '' };
  const existing = getReadingBookmark(map, id);
  if (existing?.mode === 'manual') {
    delete map[id];
    return { marked: false, mode: '' };
  }
  const mergedMetrics = {
    scrollTop: Number(metrics.scrollTop) || existing?.scrollTop || 0,
    scrollHeight: Number(metrics.scrollHeight) || existing?.scrollHeight || 0,
    clientHeight: Number(metrics.clientHeight) || existing?.clientHeight || 0,
    replyTop: metrics.replyTop,
    replyBottom: metrics.replyBottom,
  };
  const prog = computeReadingProgressMetrics(mergedMetrics);
  const nextBm = {
    mode: 'manual',
    scrollTop: prog.st,
    scrollHeight: prog.sh,
    clientHeight: prog.ch,
    percent: prog.sh > 0 && prog.ch > 0 ? prog.percent : (existing?.percent || 50),
    fromBottom: prog.fromBottom,
    progressScope: prog.scope,
    updatedAt: now,
  };
  if (prog.replyOffsetTop !== null) {
    nextBm.replyOffsetTop = prog.replyOffsetTop;
  } else if (existing?.replyOffsetTop !== null && existing?.replyOffsetTop !== undefined && Number.isFinite(Number(existing.replyOffsetTop))) {
    nextBm.replyOffsetTop = Math.round(Number(existing.replyOffsetTop));
  }
  map[id] = nextBm;
  return { marked: true, mode: 'manual' };
}

export function clearAutoReadingBookmark(map, sessionId) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return false;
  if (map[id]?.mode === 'auto') {
    delete map[id];
    return true;
  }
  return false;
}

export function clearReadingBookmark(map, sessionId) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return false;
  if (map[id]) {
    delete map[id];
    return true;
  }
  return false;
}

export function pickOtherPendingApprovals(
  hosts = [],
  activeSessionId = '',
  settlingMap = {},
  { isHostOnline = h => h && h.online !== false && h.activelyConnected !== false, now = Date.now() } = {},
) {
  const activeId = String(activeSessionId || '').trim();
  const list = [];
  for (const h of Array.isArray(hosts) ? hosts : []) {
    if (!h || !isHostOnline(h)) continue;
    const approvals = Array.isArray(h.bridgeState?.approvals) ? h.bridgeState.approvals : [];
    for (const raw of approvals) {
      if (!raw || !raw.code) continue;
      if (activeId && String(raw.agentId || '') === activeId) continue;
      const settleEntry = settlingMap?.[raw.code];
      const isLocalSettling = Boolean(
        settleEntry
        && now - (Number(settleEntry.at) || 0) < 45_000
        && !raw.lastError,
      );
      const app = isLocalSettling
        ? { ...raw, settling: true, settlingDecision: settleEntry.decision }
        : raw;
      list.push({ app, host: h });
    }
  }
  // Surface actionable (non-settling) approvals ahead of already-submitted settling ones
  // so rapid multi-approval inline flows advance immediately to the next item!
  list.sort((a, b) => Number(Boolean(a.app.settling)) - Number(Boolean(b.app.settling)));
  return {
    primary: list[0] || null,
    totalCount: list.length,
    all: list,
  };
}

export function createApprovalReturnContext({
  fromSessionId = '',
  fromTitle = '',
  fromScrollTop = 0,
  fromScrollHeight = 0,
  fromClientHeight = 0,
  fromReplyTop = null,
  fromReplyBottom = null,
  toSessionId = '',
  now = Date.now(),
} = {}) {
  const fromId = String(fromSessionId || '').trim();
  const toId = String(toSessionId || '').trim();
  if (!fromId || !toId || fromId === toId) return null;
  const st = Math.max(0, Math.round(Number(fromScrollTop) || 0));
  const sh = Math.max(0, Math.round(Number(fromScrollHeight) || 0));
  const ch = Math.max(0, Math.round(Number(fromClientHeight) || 0));
  const prog = sh > 0 && ch > 0
    ? computeReadingProgressMetrics({
      scrollTop: st,
      scrollHeight: sh,
      clientHeight: ch,
      replyTop: fromReplyTop,
      replyBottom: fromReplyBottom,
    })
    : null;
  return {
    fromSessionId: fromId,
    fromTitle: String(fromTitle || '刚才的会话').trim() || '刚才的会话',
    fromScrollTop: st,
    fromScrollHeight: sh,
    fromClientHeight: ch,
    ...(prog && prog.replyOffsetTop !== null ? { fromReplyOffsetTop: prog.replyOffsetTop } : {}),
    fromPercent: prog ? prog.percent : 0,
    toSessionId: toId,
    createdAt: now,
    approvalSettled: false,
  };
}

export function markApprovalReturnSettled(ctx, settledAgentId = '') {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const target = String(settledAgentId || '').trim();
  if (!target || target === ctx.toSessionId) {
    return { ...ctx, approvalSettled: true };
  }
  return ctx;
}

export function shouldShowApprovalReturnBanner(ctx, currentSessionId = '', now = Date.now()) {
  if (!ctx || !ctx.fromSessionId) return false;
  if (now - (Number(ctx.createdAt) || 0) > RETURN_CTX_TTL_MS) return false;
  const cur = String(currentSessionId || '').trim();
  if (!cur || cur === ctx.fromSessionId) return false;
  return Boolean(ctx.approvalSettled || cur === ctx.toSessionId);
}
