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

/**
 * Cap a list of sessions/files to `maxCount` while GUARANTEEING that important entries
 * (pinned, waiting approval, or actively running) are never evicted by older/newer idle chatter.
 */
export function capSessionsPreservingImportant(items, maxCount, options = {}) {
  const list = Array.isArray(items) ? items : []
  const limit = Number(maxCount)
  if (list.length === 0 || !Number.isFinite(limit) || limit <= 0) return []

  const getId = typeof options.getId === 'function' ? options.getId : item => item?.id
  const isImportant = typeof options.isImportant === 'function' ? options.isImportant : isImportantSession
  const getSortKey = typeof options.getSortKey === 'function'
    ? options.getSortKey
    : item => Number(item?.lastActivity || item?.updatedAt || 0)
  const preserveOrder = Boolean(options.preserveOrder)

  const ordered = preserveOrder
    ? list.map((item, idx) => ({ item, idx }))
    : list
      .map((item, idx) => ({ item, idx, key: Number(getSortKey(item)) || 0 }))
      .sort((a, b) => (b.key - a.key) || (a.idx - b.idx))

  if (ordered.length <= limit) {
    return ordered.map(entry => entry.item)
  }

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
      normalEntries.push(entry)
    }
  }

  const normalSlots = Math.max(0, limit - importantEntries.length)
  const selected = [...importantEntries, ...normalEntries.slice(0, normalSlots)]

  if (preserveOrder) {
    selected.sort((a, b) => a.idx - b.idx)
  } else {
    selected.sort((a, b) => (b.key - a.key) || (a.idx - b.idx))
  }
  return selected.map(entry => entry.item)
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
