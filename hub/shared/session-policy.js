// Cross-tier pure session policy primitives shared by:
// - Host Daemon & Harness Adapters (`dsh-feishu/lib/**`)
// - Cloud Hub (`hub/hub-core.js`)
// - Mobile Web Frontend (`hub/web/src/**`)
// Zero Node/DOM dependencies so the exact same invariants run everywhere.

export const DEFAULT_HEAVY_TASK_FIELDS = Object.freeze([
  'toolCalls',
  'recentActivity',
  'rawSteps',
  'debugTrace',
])

export function isImportantSession(item) {
  if (!item || typeof item !== 'object') return false
  return Boolean(
    item.pinned ||
    item.status === 'approval' ||
    item.status === 'running' ||
    item.pendingApproval,
  )
}

export function getTaskRecentTimestamp(task) {
  if (!task || typeof task !== 'object') return 0
  return Math.max(
    Number(task.lastConclusionAt) || 0,
    Number(task.updatedAt) || 0,
    Number(task.lastActivity) || 0,
  )
}

export const SESSION_SYNC_HARNESS_KEYS = Object.freeze([
  'antigravity-ide',
  'dsh',
  'workbuddy',
  'codex',
  'claude',
  'doubao',
])

export const SESSION_SYNC_LIMIT_MIN = 0
export const SESSION_SYNC_LIMIT_MAX = 60

export const DEFAULT_SESSION_SYNC_POLICY = Object.freeze({
  pinnedExemptFromLimit: true,
  hideInactiveDays: 0,
  harnessLimits: Object.freeze({
    'antigravity-ide': 25,
    dsh: 25,
    workbuddy: 20,
    codex: 10,
    claude: 10,
    doubao: 15,
  }),
  updatedAt: 0,
})

export function clampSessionSyncLimit(val, fallback = 20) {
  const n = Number(val)
  if (!Number.isFinite(n)) return Math.max(SESSION_SYNC_LIMIT_MIN, Math.min(SESSION_SYNC_LIMIT_MAX, Math.round(Number(fallback) || 20)))
  return Math.max(SESSION_SYNC_LIMIT_MIN, Math.min(SESSION_SYNC_LIMIT_MAX, Math.round(n)))
}

export function normalizeHideInactiveDays(val, fallback = 0) {
  const n = Number(val)
  if (!Number.isFinite(n)) return Math.max(0, Math.min(365, Math.round(Number(fallback) || 0)))
  const r = Math.round(n)
  return r <= 0 ? 0 : Math.min(365, r)
}

export function normalizeSessionSyncPolicy(raw = null, base = DEFAULT_SESSION_SYNC_POLICY) {
  const safeBase = base && typeof base === 'object' ? base : DEFAULT_SESSION_SYNC_POLICY
  const baseLimits = safeBase.harnessLimits && typeof safeBase.harnessLimits === 'object'
    ? safeBase.harnessLimits
    : DEFAULT_SESSION_SYNC_POLICY.harnessLimits
  const src = raw && typeof raw === 'object' ? raw : {}
  const srcLimits = src.harnessLimits && typeof src.harnessLimits === 'object' ? src.harnessLimits : {}
  const harnessLimits = {}
  for (const key of SESSION_SYNC_HARNESS_KEYS) {
    const defVal = baseLimits[key] ?? DEFAULT_SESSION_SYNC_POLICY.harnessLimits[key] ?? 20
    harnessLimits[key] = Object.prototype.hasOwnProperty.call(srcLimits, key)
      ? clampSessionSyncLimit(srcLimits[key], defVal)
      : clampSessionSyncLimit(defVal, 20)
  }
  const pinnedExemptFromLimit = typeof src.pinnedExemptFromLimit === 'boolean'
    ? src.pinnedExemptFromLimit
    : (typeof safeBase.pinnedExemptFromLimit === 'boolean' ? safeBase.pinnedExemptFromLimit : true)
  const hideInactiveDays = Object.prototype.hasOwnProperty.call(src, 'hideInactiveDays')
    ? normalizeHideInactiveDays(src.hideInactiveDays, safeBase.hideInactiveDays ?? 0)
    : normalizeHideInactiveDays(safeBase.hideInactiveDays ?? 0, 0)
  const updatedAt = Object.prototype.hasOwnProperty.call(src, 'updatedAt')
    ? Math.max(0, Number(src.updatedAt) || 0)
    : Math.max(0, Number(safeBase.updatedAt) || 0)
  return {
    pinnedExemptFromLimit,
    hideInactiveDays,
    harnessLimits,
    updatedAt,
  }
}

export function getSessionSyncHarnessLimit(policy, harnessId, fallback = 20) {
  const clean = String(harnessId || 'dsh').trim().toLowerCase()
  const key = clean === 'antigravity' ? 'antigravity-ide' : clean
  const raw = policy?.harnessLimits?.[key]
  if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
    return clampSessionSyncLimit(raw, fallback)
  }
  return clampSessionSyncLimit(fallback, 20)
}

/**
 * Cap a list of sessions/files to `maxCount` while GUARANTEEING that important entries
 * (pinned, waiting approval, or actively running) are never evicted by older/newer idle chatter.
 *
 * When `importantExempt` is true, important entries are preserved IN ADDITION TO up to `maxCount`
 * normal unpinned entries (and when `maxCount === 0`, only important entries are returned).
 * When `maxInactiveDays > 0`, non-important entries older than `maxInactiveDays` are hidden while
 * important entries remain permanently visible regardless of age.
 */
export function capSessionsPreservingImportant(items, maxCount, options = {}) {
  const list = Array.isArray(items) ? items : []
  const limit = Number(maxCount)
  const importantExempt = Boolean(options.importantExempt)
  const maxInactiveDays = normalizeHideInactiveDays(options.maxInactiveDays ?? 0, 0)
  const now = Number(options.now) > 0 ? Number(options.now) : Date.now()
  if (list.length === 0 || !Number.isFinite(limit) || limit < 0) return []
  if (limit === 0 && !importantExempt) return []

  const getId = typeof options.getId === 'function' ? options.getId : item => item?.id
  const isImportant = typeof options.isImportant === 'function' ? options.isImportant : isImportantSession
  const getSortKey = typeof options.getSortKey === 'function'
    ? options.getSortKey
    : item => Number(item?.lastActivity || item?.updatedAt || 0)
  const preserveOrder = Boolean(options.preserveOrder)

  const ordered = preserveOrder
    ? list.map((item, idx) => ({ item, idx, key: Number(getSortKey(item)) || 0 }))
    : list
      .map((item, idx) => ({ item, idx, key: Number(getSortKey(item)) || 0 }))
      .sort((a, b) => (b.key - a.key) || (a.idx - b.idx))

  if (maxInactiveDays <= 0 && limit > 0 && ordered.length <= limit) {
    return ordered.map(entry => entry.item)
  }

  const inactiveCutoffMs = maxInactiveDays > 0 ? maxInactiveDays * 86_400_000 : 0
  const seenIds = new Set()
  const importantEntries = []
  const normalEntries = []
  for (const entry of ordered) {
    const id = getId(entry.item)
    if (id !== undefined && id !== null && id !== '') {
      if (seenIds.has(id)) continue
      seenIds.add(id)
    }
    if (isImportant(entry.item)) {
      importantEntries.push(entry)
    } else {
      if (inactiveCutoffMs > 0 && entry.key > 0 && now - entry.key > inactiveCutoffMs) {
        continue
      }
      normalEntries.push(entry)
    }
  }

  const normalSlots = importantExempt
    ? Math.max(0, Math.floor(limit))
    : Math.max(0, Math.floor(limit) - importantEntries.length)
  const selected = [...importantEntries, ...normalEntries.slice(0, normalSlots)]

  if (preserveOrder) {
    selected.sort((a, b) => a.idx - b.idx)
  } else {
    selected.sort((a, b) => (b.key - a.key) || (a.idx - b.idx))
  }
  return selected.map(entry => entry.item)
}

/**
 * Filter a heterogeneous host `tasks` list using the global `sessionSyncPolicy`,
 * applying per-harness caps & inactive-day pruning independently while preserving relative order.
 */
export function filterTasksBySessionSyncPolicy(tasks, policy, { now = Date.now(), isImportant = isImportantSession } = {}) {
  const list = Array.isArray(tasks) ? tasks : []
  if (list.length === 0) return []
  const norm = normalizeSessionSyncPolicy(policy)
  const grouped = new Map()
  list.forEach((task, idx) => {
    const rawH = String(task?.harness || 'dsh').trim().toLowerCase()
    const key = rawH === 'antigravity' ? 'antigravity-ide' : rawH
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push({ task, idx })
  })
  const keptIndices = new Set()
  for (const [harnessKey, entries] of grouped.entries()) {
    const limit = getSessionSyncHarnessLimit(norm, harnessKey, 20)
    const kept = capSessionsPreservingImportant(entries, limit, {
      importantExempt: norm.pinnedExemptFromLimit,
      maxInactiveDays: norm.hideInactiveDays,
      now,
      getId: e => e.task?.id,
      isImportant: e => isImportant(e.task),
      getSortKey: e => getTaskRecentTimestamp(e.task),
    })
    for (const e of kept) keptIndices.add(e.idx)
  }
  return list.filter((_, idx) => keptIndices.has(idx))
}

/**
 * Pick the top N most recently active session IDs across ALL harnesses,
 * preventing older DSH sessions at array indices 0..N from hogging the hot-session budget.
 */
export function pickTopRecentTaskIds(tasks, limit = 8) {
  const list = Array.isArray(tasks) ? tasks : []
  const cap = Number(limit) > 0 ? Number(limit) : 8
  return new Set(
    list
      .map(t => ({ id: t?.id, ts: getTaskRecentTimestamp(t) }))
      .filter(x => x.id)
      .sort((a, b) => b.ts - a.ts)
      .slice(0, cap)
      .map(x => x.id),
  )
}

/**
 * Detect transient Antigravity IDE fallback heartbeats (Connect-RPC timeout without `.pbtxt`)
 * that would falsely report `pinned: false` for an actively pinned session.
 */
export function isLowConfidencePinDrop(task, curPin) {
  if (!task || typeof task !== 'object') return false
  return Boolean(
    task.harness === 'antigravity-ide' &&
    task.hasLiveSummary === false &&
    task.stateMeta?.source !== 'ls-rpc' &&
    curPin?.pinned === true &&
    task.pinned === false,
  )
}

/**
 * Default-passthrough metadata compactor: preserves EVERY scalar & metadata field on `task`
 * (preventing silent field drops when new attributes like `pinned` or `lastUserInputAt` are added),
 * stripping only explicit heavy/transient fields and applying compacted overrides.
 */
export function compactTaskPreservingMetadata(task, overrides = {}, options = {}) {
  if (!task || typeof task !== 'object') return overrides && typeof overrides === 'object' ? { ...overrides } : {}
  const omitSet = new Set(Array.isArray(options.omitFields) ? options.omitFields : DEFAULT_HEAVY_TASK_FIELDS)
  const out = {}
  for (const [k, v] of Object.entries(task)) {
    if (omitSet.has(k) || v === undefined) continue
    out[k] = v
  }
  if (overrides && typeof overrides === 'object') {
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) {
        delete out[k]
      } else {
        out[k] = v
      }
    }
  }
  return out
}
