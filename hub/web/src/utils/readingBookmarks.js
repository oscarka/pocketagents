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
  const msgCount = Array.isArray(session.transcript) ? session.transcript.length : 0;
  const concSig = String(session.conclusionSig || '').trim();
  const lastPreview = String(session.lastPreview || '').trim().slice(0, 40);
  const updatedBucket = Math.floor((Number(session.lastConclusionAt || session.updatedAt || 0)) / 1000);
  return `${msgCount}:${concSig}:${lastPreview}:${updatedBucket}`;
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
    entries.push([
      id,
      {
        mode,
        scrollTop: Math.max(0, Math.round(Number(val.scrollTop) || 0)),
        scrollHeight: Math.max(0, Math.round(Number(val.scrollHeight) || 0)),
        clientHeight: Math.max(0, Math.round(Number(val.clientHeight) || 0)),
        percent: Math.max(1, Math.min(99, Math.round(Number(val.percent) || 1))),
        updatedAt,
      },
    ]);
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

export function computeReadingProgressPercent({ scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
  const sh = Math.max(0, Number(scrollHeight) || 0);
  const ch = Math.max(0, Number(clientHeight) || 0);
  const st = Math.max(0, Number(scrollTop) || 0);
  if (sh <= 0 || ch <= 0) return 1;
  const viewed = Math.min(sh, st + ch);
  return Math.max(1, Math.min(99, Math.round((viewed / sh) * 100)));
}

export function shouldCaptureAutoReadingBookmark({ scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
  const sh = Math.max(0, Number(scrollHeight) || 0);
  const ch = Math.max(0, Number(clientHeight) || 0);
  const st = Math.max(0, Number(scrollTop) || 0);
  if (ch <= 0 || sh < ch * 1.5) return false;
  const remainingBelow = sh - st - ch;
  const minUnreadPx = Math.max(240, Math.round(ch * 0.35));
  if (remainingBelow < minUnreadPx) return false;
  const pct = computeReadingProgressPercent({ scrollTop: st, scrollHeight: sh, clientHeight: ch });
  return pct <= 85;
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

export function captureReadingLeaveState(
  map,
  sessionId,
  metrics = {},
  { now = Date.now(), alreadyCompleted = false } = {},
) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return { changed: false, mode: '', reachedBottom: false };
  const sh = Math.max(0, Math.round(Number(metrics.scrollHeight) || 0));
  const ch = Math.max(0, Math.round(Number(metrics.clientHeight) || 0));
  const st = Math.max(0, Math.round(Number(metrics.scrollTop) || 0));
  const remainingBelow = ch > 0 ? Math.max(0, sh - st - ch) : 0;
  const reachedBottom = ch > 0 && sh > 0 && remainingBelow < 120;
  const existing = getReadingBookmark(map, id);

  if (existing?.mode === 'manual') {
    if (ch > 0 && sh > 0) {
      map[id] = {
        ...existing,
        scrollTop: st,
        scrollHeight: sh,
        clientHeight: ch,
        percent: computeReadingProgressPercent({ scrollTop: st, scrollHeight: sh, clientHeight: ch }),
        updatedAt: now,
      };
      return { changed: true, mode: 'manual', reachedBottom };
    }
    return { changed: false, mode: 'manual', reachedBottom };
  }

  // If the user has ALREADY read this latest version of the session to the end,
  // scrolling back up later to reference an earlier paragraph MUST NOT resurrect "待续读"!
  if (alreadyCompleted) {
    if (existing?.mode === 'auto') {
      delete map[id];
      return { changed: true, mode: '', reachedBottom };
    }
    return { changed: false, mode: '', reachedBottom };
  }

  if (shouldCaptureAutoReadingBookmark({ scrollTop: st, scrollHeight: sh, clientHeight: ch })) {
    map[id] = {
      mode: 'auto',
      scrollTop: st,
      scrollHeight: sh,
      clientHeight: ch,
      percent: computeReadingProgressPercent({ scrollTop: st, scrollHeight: sh, clientHeight: ch }),
      updatedAt: now,
    };
    return { changed: true, mode: 'auto', reachedBottom: false };
  }

  if (existing?.mode === 'auto' && ch > 0 && remainingBelow < 120) {
    delete map[id];
    return { changed: true, mode: '', reachedBottom: true };
  }
  return { changed: false, mode: existing?.mode || '', reachedBottom };
}

export function toggleManualReadingBookmark(map, sessionId, metrics = {}, { now = Date.now() } = {}) {
  const id = String(sessionId || '').trim();
  if (!id || !map || typeof map !== 'object') return { marked: false, mode: '' };
  const existing = getReadingBookmark(map, id);
  if (existing?.mode === 'manual') {
    delete map[id];
    return { marked: false, mode: '' };
  }
  const sh = Math.max(0, Math.round(Number(metrics.scrollHeight) || existing?.scrollHeight || 0));
  const ch = Math.max(0, Math.round(Number(metrics.clientHeight) || existing?.clientHeight || 0));
  const st = Math.max(0, Math.round(Number(metrics.scrollTop) || existing?.scrollTop || 0));
  map[id] = {
    mode: 'manual',
    scrollTop: st,
    scrollHeight: sh,
    clientHeight: ch,
    percent: sh > 0 && ch > 0
      ? computeReadingProgressPercent({ scrollTop: st, scrollHeight: sh, clientHeight: ch })
      : (existing?.percent || 50),
    updatedAt: now,
  };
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
  toSessionId = '',
  now = Date.now(),
} = {}) {
  const fromId = String(fromSessionId || '').trim();
  const toId = String(toSessionId || '').trim();
  if (!fromId || !toId || fromId === toId) return null;
  const st = Math.max(0, Math.round(Number(fromScrollTop) || 0));
  const sh = Math.max(0, Math.round(Number(fromScrollHeight) || 0));
  const ch = Math.max(0, Math.round(Number(fromClientHeight) || 0));
  return {
    fromSessionId: fromId,
    fromTitle: String(fromTitle || '刚才的会话').trim() || '刚才的会话',
    fromScrollTop: st,
    fromScrollHeight: sh,
    fromClientHeight: ch,
    fromPercent: sh > 0 && ch > 0
      ? computeReadingProgressPercent({ scrollTop: st, scrollHeight: sh, clientHeight: ch })
      : 0,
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
