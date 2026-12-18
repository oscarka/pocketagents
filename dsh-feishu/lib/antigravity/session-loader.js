import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fastScanBrainDirs, isConversationLogsWatched } from '../../../dsh-turbo/index.js'
import { capSessionsPreservingImportant } from '../../../hub/shared/session-policy.js'
import {
  AGY_IDE_PREFIX,
  decodePbtxtQuotedString,
  execFileAsync,
  extractCustomTitleValue,
  getDefaultAntigravityBrainDirs,
  inferWorkspaceFromPath,
  isSafeAntigravityConvId,
  knownSubagentConvIds,
  localRevertCeilingByConvId,
  protoMetaCacheState,
  sessionParseCache,
  subagentDetectCache,
} from './shared-utils.js'
import { buildArtifactDescriptor } from './approval-and-tools.js'
import {
  isSubagentActivelyRunning,
  loadTruncatedStepContents,
  parseAntigravityTranscript,
} from './transcript-parser.js'
import { applyStateHysteresis, highConfidenceSessionStates } from './state-hysteresis.js'
import {
  getCachedRunningCommandsSnapshot,
  isSummaryActive,
  loadLiveTrajectorySummaries,
  parseSummaryModifiedMs,
} from './hub-rpc.js'

const MAX_SESSION_PARSE_CACHE = 32
const MAX_SUBAGENT_DETECT_CACHE = 600
const TRANSCRIPT_TAIL_READ_THRESHOLD_BYTES = 6 * 1024 * 1024
const TRANSCRIPT_HEAD_BYTES = 32 * 1024
const TRANSCRIPT_TAIL_BYTES = 4 * 1024 * 1024
const COLD_TRANSCRIPT_TAIL_BYTES = 512 * 1024

const protoFileStatCache = new Map()
const pbtxtFileCache = new Map()
const missingRescueNegCache = new Map()

/**
 * Bounded reader for huge `transcript.jsonl` files: preserves the first 32 KB (header/title)
 * and the trailing `tailBytes` (4 MB for active/recent/targeted, 512 KB for cold >24h directory scans)
 * so 64 MB conversations never pin hundreds of MB in V8 heap.
 */
async function readBoundedTranscriptText(
  filePath,
  fileSize = 0,
  { thresholdBytes = TRANSCRIPT_TAIL_READ_THRESHOLD_BYTES, tailBytes = TRANSCRIPT_TAIL_BYTES } = {},
) {
  if (!fileSize || fileSize <= thresholdBytes) {
    return await readFile(filePath, 'utf8')
  }
  let fh = null
  try {
    fh = await open(filePath, 'r')
    const headLen = Math.min(TRANSCRIPT_HEAD_BYTES, fileSize)
    const headBuf = Buffer.allocUnsafe(headLen)
    const { bytesRead: headRead } = await fh.read(headBuf, 0, headLen, 0)
    const headRaw = headBuf.subarray(0, headRead).toString('utf8')
    const headCut = headRaw.lastIndexOf('\n')
    const headPart = headCut > 0 ? headRaw.slice(0, headCut) : headRaw

    const tailLen = Math.min(tailBytes, Math.max(0, fileSize - headRead))
    const tailOffset = Math.max(headRead, fileSize - tailLen)
    const tailBuf = Buffer.allocUnsafe(tailLen)
    const { bytesRead: tailRead } = await fh.read(tailBuf, 0, tailLen, tailOffset)
    await fh.close()
    fh = null
    const tailRaw = tailBuf.subarray(0, tailRead).toString('utf8')
    const firstNl = tailRaw.indexOf('\n')
    const tailPart = tailOffset > headRead && firstNl >= 0 ? tailRaw.slice(firstNl + 1) : tailRaw
    return `${headPart}\n${tailPart}`
  } catch {
    if (fh) await fh.close().catch(() => {})
    return await readFile(filePath, 'utf8')
  }
}

async function readPbtxtParsedCached(pbtxtPath) {
  try {
    const st = await stat(pbtxtPath)
    if (!st.isFile()) return null
    const sig = `${Math.round(st.mtimeMs)}:${st.size}`
    const cached = pbtxtFileCache.get(pbtxtPath)
    if (cached && cached.sig === sig) {
      return cached.parsed
    }
    const pbtxt = await readFile(pbtxtPath, 'utf8')
    const pinned = /\bpinned:\s*true\b/i.test(pbtxt)
    const archived = /\barchived:\s*true\b/i.test(pbtxt)
    let title = ''
    let hasPbtxtTitle = false
    const m = pbtxt.match(/\btitle:\s*"((?:[^"\\]|\\.)*)"/)
    if (m && m[1].trim()) {
      const decoded = decodePbtxtQuotedString(m[1])
      if (decoded) {
        title = decoded
        hasPbtxtTitle = true
      }
    }
    const parsed = { hasPbtxt: true, pinned, archived, title, hasPbtxtTitle }
    pbtxtFileCache.set(pbtxtPath, { sig, parsed })
    while (pbtxtFileCache.size > 600) {
      const oldest = pbtxtFileCache.keys().next().value
      if (!oldest) break
      pbtxtFileCache.delete(oldest)
    }
    return parsed
  } catch {
    pbtxtFileCache.delete(pbtxtPath)
    return null
  }
}

function isLiveSummarySubagent(convId, liveSummary) {
  if (!liveSummary || typeof liveSummary !== 'object') return false
  const liveTrajMeta = liveSummary.trajectoryMetadata || null
  return Boolean(
    (liveTrajMeta?.parentConversationId && liveTrajMeta.parentConversationId !== convId)
    || (liveTrajMeta?.rootConversationId && liveTrajMeta.rootConversationId !== convId)
    || (liveSummary.parentConversationId && liveSummary.parentConversationId !== convId)
    || (liveSummary.rootConversationId && liveSummary.rootConversationId !== convId)
    || liveSummary.isSubagent
    || liveTrajMeta?.subagentSpec
    || Number(liveTrajMeta?.nestingDepth) > 0,
  )
}

function isLiveSummaryArchived(liveSummary) {
  return Boolean(liveSummary?.annotations?.archived)
}

function rememberSubagentDetection(sig, isSub) {
  if (!sig) return
  if (subagentDetectCache.has(sig)) subagentDetectCache.delete(sig)
  subagentDetectCache.set(sig, Boolean(isSub))
  while (subagentDetectCache.size > MAX_SUBAGENT_DETECT_CACHE) {
    const oldestKey = subagentDetectCache.keys().next().value
    if (!oldestKey) break
    subagentDetectCache.delete(oldestKey)
  }
  const rawConvId = String(sig).split(':')[0]
  if (rawConvId) {
    if (isSub) {
      knownSubagentConvIds.delete(rawConvId)
      knownSubagentConvIds.add(rawConvId)
      while (knownSubagentConvIds.size > MAX_SUBAGENT_DETECT_CACHE) {
        const oldestId = knownSubagentConvIds.values().next().value
        if (!oldestId) break
        knownSubagentConvIds.delete(oldestId)
      }
    } else {
      knownSubagentConvIds.delete(rawConvId)
    }
  }
}

/**
 * Fast header check (up to 32 KB, scanning up to 5 leading SYSTEM_MESSAGE lines to stay compatible with
 * SessionStart hooks injected before the parent dispatch message) to identify offline subagent transcripts
 * without reading multi-MB JSONL files or polluting `sessionParseCache`.
 */
async function detectOfflineSubagentFromHeader(filePath, convId) {
  let fh = null
  try {
    fh = await open(filePath, 'r')
    const buf = Buffer.allocUnsafe(32768)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    if (bytesRead <= 0) return false
    const head = buf.subarray(0, bytesRead).toString('utf8')
    const rawLines = head.split('\n')
    let checked = 0
    for (let i = 0; i < rawLines.length && checked < 5; i += 1) {
      const line = rawLines[i].trim()
      if (!line) continue
      // Stop on truncated trailing line of the 32 KB buffer if it didn't finish with '}'
      if (i === rawLines.length - 1 && bytesRead === buf.length && !line.endsWith('}')) break
      checked += 1
      if (!line.includes('"SYSTEM_MESSAGE"')) break
      const step = JSON.parse(line)
      if (step?.type !== 'SYSTEM_MESSAGE') break
      if (typeof step.content === 'string') {
        const senderMatch = step.content.match(/sender=([^\s\r\n>]+)/i)
        if (
          senderMatch
          && senderMatch[1]
          && senderMatch[1] !== convId
          && !/^(?:user|system)$/i.test(senderMatch[1])
        ) {
          return true
        }
      }
    }
  } catch {
    // fallback to full parser
  } finally {
    await fh?.close?.().catch(() => {})
  }
  return false
}

async function statConversationTranscriptInBrainDirs(brainDirs, convId) {
  if (!isSafeAntigravityConvId(convId)) return null
  for (const brainDir of brainDirs) {
    if (!brainDir) continue
    const logsDir = join(brainDir, convId, '.system_generated', 'logs')
    for (const fileName of ['transcript.jsonl', 'transcript_full.jsonl']) {
      const candidate = join(logsDir, fileName)
      try {
        const st = await stat(candidate)
        if (st.isFile() && st.size > 20) {
          return {
            convId,
            path: candidate,
            mtimeMs: Math.round(st.mtimeMs),
            size: st.size,
          }
        }
      } catch {
        // try next
      }
    }
  }
  return null
}

/**
 * Extract the exact protobuf map<string, TrajectorySummary> value slice for `convId`
 * from `agyhub_summaries_proto.pb` using its wire-format key prefix (`0x0a <len> <uuid> 0x12 <varint>`).
 * Prevents over-reading into neighboring conversation records (which previously caused
 * `outside-of-project` / no-workspace sessions to inherit random neighbor workspace names)
 * and avoids matching subagent `parent_conversation_id` references (`0x2a <len> <uuid>`).
 */
export function extractAntigravitySummaryProtoEntry(pbBuf, convId) {
  if (!Buffer.isBuffer(pbBuf) || !convId) return null
  const idBuf = Buffer.from(String(convId), 'utf8')
  let entryBuf = null
  if (idBuf.length > 0 && idBuf.length < 128) {
    const needle = Buffer.concat([Buffer.from([0x0a, idBuf.length]), idBuf, Buffer.from([0x12])])
    const idx = pbBuf.indexOf(needle)
    if (idx !== -1) {
      let p = idx + needle.length
      let valLen = 0
      let shift = 0
      let validVarint = false
      while (p < pbBuf.length && shift <= 28) {
        const byte = pbBuf[p++]
        valLen |= (byte & 0x7f) << shift
        if ((byte & 0x80) === 0) {
          validVarint = true
          break
        }
        shift += 7
      }
      if (validVarint && valLen > 0 && valLen <= 65536 && p + valLen <= pbBuf.length) {
        entryBuf = pbBuf.subarray(p, p + valLen)
      }
    }
  }
  if (!entryBuf) return null

  const out = { title: '', workspace: null, outsideProject: false }
  const fileUriNeedle = Buffer.from('file:///')
  const uriRel = entryBuf.indexOf(fileUriNeedle)
  if (uriRel > 0) {
    const uriLen = entryBuf[uriRel - 1]
    let extractedPath = ''
    if (uriLen >= 9 && uriLen < 180 && uriRel + uriLen <= entryBuf.length) {
      extractedPath = entryBuf.subarray(uriRel + 7, uriRel + uriLen).toString('utf8')
    } else {
      const entryStr = entryBuf.toString('utf8')
      const wsMatch = entryStr.match(/file:\/\/(\/Users\/[^"\r\n\x00-\x1f]+|\/home\/[^"\r\n\x00-\x1f]+)/)
      if (wsMatch) extractedPath = wsMatch[1].replace(/B[\x20-\x7e].*$/, '')
    }
    if (extractedPath) {
      const ws = inferWorkspaceFromPath(extractedPath)
      if (ws) out.workspace = ws
    }
  }
  if (!out.workspace && entryBuf.includes(Buffer.from('outside-of-project'))) {
    out.outsideProject = true
    out.workspace = { cwd: '', project: '无项目', noWorkspace: true }
  }
  if (entryBuf.length >= 2 && entryBuf[0] === 0x0a) {
    let p = 1
    let tLen = 0
    let shift = 0
    let ok = false
    while (p < entryBuf.length && shift <= 21) {
      const byte = entryBuf[p++]
      tLen |= (byte & 0x7f) << shift
      if ((byte & 0x80) === 0) {
        ok = true
        break
      }
      shift += 7
    }
    if (ok && tLen >= 1 && tLen <= 200 && p + tLen <= entryBuf.length) {
      const candTitle = entryBuf.subarray(p, p + tLen).toString('utf8').trim()
      if (candTitle && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(candTitle)) {
        out.title = candTitle
      }
    }
  }
  return out
}

async function loadAntigravityMetadataForCandidates(brainDirs, candidates) {
  const now = Date.now()
  const agyRoots = [...new Set(brainDirs.filter(Boolean).map(d => dirname(resolve(d))))]
  // Check proto file mtime+size before re-reading the whole protobuf summary file
  const protoSigs = await Promise.all(
    agyRoots.map(async agyRoot => {
      const p = join(agyRoot, 'agyhub_summaries_proto.pb')
      try {
        const st = await stat(p)
        return st.isFile() ? `${p}:${Math.round(st.mtimeMs)}:${st.size}` : `${p}:0`
      } catch {
        return `${p}:0`
      }
    }),
  )
  const key = `${protoSigs.join('|')}#${candidates.map(c => c.convId).join(',')}`
  let protoBaseMap = null
  if (protoMetaCacheState.map && protoMetaCacheState.key === key) {
    protoBaseMap = protoMetaCacheState.map
  } else {
    protoBaseMap = new Map()
    for (const agyRoot of agyRoots) {
      const pbPath = join(agyRoot, 'agyhub_summaries_proto.pb')
      try {
        const st = await stat(pbPath)
        if (!st.isFile() || st.size <= 0) continue
        const sig = `${Math.round(st.mtimeMs)}:${st.size}`
        const cachedBuf = protoFileStatCache.get(pbPath)
        let pbBuf
        if (cachedBuf && cachedBuf.sig === sig) {
          pbBuf = cachedBuf.buf
        } else {
          pbBuf = await readFile(pbPath)
          protoFileStatCache.set(pbPath, { sig, buf: pbBuf })
          while (protoFileStatCache.size > 4) {
            const oldest = protoFileStatCache.keys().next().value
            if (!oldest) break
            protoFileStatCache.delete(oldest)
          }
        }
        for (const item of candidates) {
          const parsedEntry = extractAntigravitySummaryProtoEntry(pbBuf, item.convId)
          if (!parsedEntry) continue
          const existing = protoBaseMap.get(item.convId) || { title: '', workspace: null, outsideProject: false }
          if (parsedEntry.workspace && !existing.workspace) {
            existing.workspace = parsedEntry.workspace
            existing.outsideProject = Boolean(parsedEntry.outsideProject)
          }
          if (parsedEntry.title && !existing.title) {
            existing.title = parsedEntry.title
          }
          protoBaseMap.set(item.convId, existing)
        }
      } catch {
        // summary proto optional
      }
    }
    protoMetaCacheState.map = protoBaseMap
    protoMetaCacheState.at = now
    protoMetaCacheState.key = key
  }

  const metaMap = new Map()
  for (const [cid, entry] of protoBaseMap.entries()) {
    metaMap.set(cid, { ...entry, pinned: false, hasPbtxt: false, hasPbtxtTitle: false })
  }

  await Promise.all(
    agyRoots.flatMap(agyRoot =>
      candidates.map(async item => {
        const pbInfo = await readPbtxtParsedCached(join(agyRoot, 'annotations', `${item.convId}.pbtxt`))
        if (!pbInfo) return
        const existing = metaMap.get(item.convId) || { title: '', workspace: null, pinned: false, hasPbtxt: false, hasPbtxtTitle: false }
        existing.hasPbtxt = true
        existing.pinned = pbInfo.pinned
        if (pbInfo.hasPbtxtTitle && pbInfo.title) {
          existing.title = pbInfo.title
          existing.hasPbtxtTitle = true
        }
        metaMap.set(item.convId, existing)
      }),
    ),
  )

  return metaMap
}

let cachedAnnFlags = null
let cachedAnnFlagsAt = 0
let cachedAnnFlagsKey = ''

async function collectAnnotationFlags(brainDirs) {
  const now = Date.now()
  const agyRoots = [...new Set(brainDirs.filter(Boolean).map(d => dirname(resolve(d))))]
  const key = agyRoots.join('|')
  if (cachedAnnFlags && cachedAnnFlagsKey === key && now - cachedAnnFlagsAt < 5000) {
    return cachedAnnFlags
  }
  const pinnedIds = new Set()
  const archivedIds = new Set()
  for (const agyRoot of agyRoots) {
    const annDir = join(agyRoot, 'annotations')
    let entries = []
    try {
      entries = await readdir(annDir, { withFileTypes: true })
    } catch {
      continue
    }
    const pbFiles = entries.filter(ent => ent.isFile() && ent.name.endsWith('.pbtxt'))
    const BATCH = 16
    for (let i = 0; i < pbFiles.length; i += BATCH) {
      const chunk = pbFiles.slice(i, i + BATCH)
      await Promise.all(
        chunk.map(async ent => {
          const parsed = await readPbtxtParsedCached(join(annDir, ent.name))
          if (!parsed) return
          const convId = ent.name.slice(0, -'.pbtxt'.length)
          if (parsed.pinned) pinnedIds.add(convId)
          if (parsed.archived) archivedIds.add(convId)
        }),
      )
    }
  }
  const flags = { pinnedIds, archivedIds }
  cachedAnnFlags = flags
  cachedAnnFlagsAt = now
  cachedAnnFlagsKey = key
  return flags
}

function isConversationArchived(convId, liveSummary, annArchivedIds) {
  if (typeof liveSummary?.annotations?.archived === 'boolean') {
    return liveSummary.annotations.archived
  }
  return Boolean(annArchivedIds?.has(convId))
}

/**
 * Inspect `<brainDir>/<convId>` for top-level Markdown artifacts (`walkthrough.md`, `implementation_plan.md`, `task.md`,
 * or any `*.md` accompanied by `*.md.metadata.json`).
 */
async function loadDiskArtifactsForConversation(transcriptPath) {
  try {
    const convDir = dirname(dirname(dirname(resolve(String(transcriptPath || '')))))
    const entries = await readdir(convDir)
    const entrySet = new Set(entries)
    const mdFiles = entries.filter(name => {
      if (!name.toLowerCase().endsWith('.md')) return false
      const lower = name.toLowerCase()
      return (
        lower === 'walkthrough.md'
        || lower === 'implementation_plan.md'
        || lower === 'task.md'
        || entrySet.has(`${name}.metadata.json`)
      )
    })
    if (mdFiles.length === 0) return []
    const out = []
    for (const mdName of mdFiles) {
      const fullPath = join(convDir, mdName)
      let meta = null
      if (entrySet.has(`${mdName}.metadata.json`)) {
        try {
          meta = JSON.parse(await readFile(join(convDir, `${mdName}.metadata.json`), 'utf8'))
        } catch {
          meta = null
        }
      }
      const desc = buildArtifactDescriptor(fullPath, meta)
      if (desc) {
        try {
          const mdSt = await stat(fullPath)
          if (mdSt.isFile()) desc.mtimeMs = Math.round(mdSt.mtimeMs)
        } catch {}
        if (meta?.updatedAt) {
          const t = Date.parse(meta.updatedAt)
          if (Number.isFinite(t)) desc.updatedAt = t
        }
        if (!desc.updatedAt && desc.mtimeMs) desc.updatedAt = desc.mtimeMs
        out.push(desc)
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * Load Antigravity IDE sessions across configured brain directories.
 */
export async function loadAntigravityIdeSessions({
  brainDirs = getDefaultAntigravityBrainDirs(),
  dshHome = '',
  maxSessions = 20,
  importantExempt = false,
  maxInactiveDays = 0,
  maxMessages = 25,
  targetConversationId = '',
  settledApprovals = new Set(),
  excludeConversationIds = new Set(),
  now = Date.now(),
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  readFileImpl = readFile,
  fastScanImpl = fastScanBrainDirs,
  homeDir = homedir(),
} = {}) {
  const cleanTargetConvId = String(targetConversationId || '')
    .trim()
    .replace(/^agy-ide:/i, '')
  let customTitles = {}
  if (dshHome) {
    try {
      customTitles = JSON.parse(await readFile(join(resolve(dshHome), 'session-titles.json'), 'utf8'))
    } catch {
      customTitles = {}
    }
  }

  const candidateById = new Map()

  if (cleanTargetConvId) {
    if (!excludeConversationIds.has(cleanTargetConvId)) {
      const targetCand = await statConversationTranscriptInBrainDirs(brainDirs, cleanTargetConvId)
      if (targetCand) {
        candidateById.set(targetCand.convId, targetCand)
      }
    }
  } else {
    // Fast path: try Rust native sub-ms scanner first (returns up to 500 recent dirs).
    // Bypass the 2.5s fast-scan cache ONLY if a previously-known active conversation is not yet
    // covered by an active per-conversation FSWatcher (zero idle CPU impact).
    let hasUnwatchedActiveConv = false
    for (const [cid, entry] of sessionParseCache.entries()) {
      const st = entry?.session?.status
      if ((st === 'running' || st === 'approval' || entry?.session?.pendingApproval) && !isConversationLogsWatched(brainDirs, cid)) {
        hasUnwatchedActiveConv = true
        break
      }
    }
    const rustScan = typeof fastScanImpl === 'function'
      ? (hasUnwatchedActiveConv
        ? await fastScanImpl(brainDirs, { bypassCache: true })
        : await fastScanImpl(brainDirs))
      : null
    if (rustScan && Array.isArray(rustScan.items) && rustScan.items.length > 0) {
      for (const item of rustScan.items) {
        if (!item.convId || candidateById.has(item.convId) || excludeConversationIds.has(item.convId)) continue
        candidateById.set(item.convId, {
          convId: item.convId,
          path: item.path,
          mtimeMs: Number(item.mtimeMs) || 0,
          size: Number(item.size) || 0,
        })
      }
    } else {
      for (const brainDir of brainDirs) {
        if (!brainDir) continue
        let entries = []
        try {
          entries = await readdir(brainDir, { withFileTypes: true })
        } catch {
          continue
        }

        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const convId = entry.name
          if (convId.startsWith('.') || convId === 'tempmediaStorage') continue
          if (candidateById.has(convId) || excludeConversationIds.has(convId)) continue

          const logsDir = join(brainDir, convId, '.system_generated', 'logs')
          const compactPath = join(logsDir, 'transcript.jsonl')
          const fullPath = join(logsDir, 'transcript_full.jsonl')

          let chosenPath = ''
          let fileStat = null
          for (const candidate of [compactPath, fullPath]) {
            try {
              const st = await stat(candidate)
              if (st.isFile() && st.size > 20) {
                chosenPath = candidate
                fileStat = st
                break
              }
            } catch {
              // try next
            }
          }
          if (!chosenPath || !fileStat) continue

          candidateById.set(convId, {
            convId,
            path: chosenPath,
            mtimeMs: Math.round(fileStat.mtimeMs),
            size: fileStat.size,
          })
        }
      }
    }
  }

  let latestCandidateMtimeMs = 0
  for (const cand of candidateById.values()) {
    if (cand.mtimeMs > latestCandidateMtimeMs) latestCandidateMtimeMs = cand.mtimeMs
  }

  const [liveSummariesMap, annFlags] = await Promise.all([
    loadLiveTrajectorySummaries({ minFreshAt: latestCandidateMtimeMs, execImpl, fetchImpl, readFileImpl, homeDir }),
    cleanTargetConvId ? Promise.resolve({ pinnedIds: new Set(), archivedIds: new Set() }) : collectAnnotationFlags(brainDirs),
  ])
  const annPinnedIds = annFlags?.pinnedIds || new Set()
  const annArchivedIds = annFlags?.archivedIds || new Set()

  const settledKey = settledApprovals ? [...settledApprovals].join(',') : ''
  // Collect all live subagents currently blocked on a user approval popup OR actively running,
  // indexed by parent/root conversation ID.
  const blockedSubagentsByParent = new Map()
  const runningSubagentsByParent = new Map()
  if (liveSummariesMap instanceof Map) {
    for (const [subConvId, subSum] of liveSummariesMap.entries()) {
      if (!subSum || typeof subSum !== 'object') continue
      const subWaitingSteps = Array.isArray(subSum.waitingSteps) ? subSum.waitingSteps : []
      const isWaiting = subSum.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' || subWaitingSteps.length > 0
      const isRunning = !isWaiting && isSubagentActivelyRunning(subSum, now)
      if (!isWaiting && !isRunning) continue
      const subMeta = subSum.trajectoryMetadata || null
      const parentIds = new Set()
      const parentConvId = String(subMeta?.parentConversationId || subSum.parentConversationId || '').trim()
      const rootConvId = String(subMeta?.rootConversationId || subSum.rootConversationId || '').trim()
      if (parentConvId && parentConvId !== subConvId) {
        parentIds.add(parentConvId)
      }
      if (rootConvId && rootConvId !== subConvId) {
        parentIds.add(rootConvId)
      }
      if (parentIds.size === 0) continue
      const role = String(subMeta?.subagentSpec?.role || subSum.summary || 'Subagent').trim()
      const typeName = String(subMeta?.subagentSpec?.typeName || '').trim()
      if (isWaiting) {
        const entry = {
          convId: subConvId,
          role,
          typeName,
          summary: subSum,
          waitingSteps: subWaitingSteps,
        }
        for (const pid of parentIds) {
          const list = blockedSubagentsByParent.get(pid) || []
          list.push(entry)
          blockedSubagentsByParent.set(pid, list)
        }
      } else if (isRunning) {
        const entry = {
          convId: subConvId,
          role,
          typeName,
          summary: subSum,
        }
        for (const pid of parentIds) {
          const list = runningSubagentsByParent.get(pid) || []
          list.push(entry)
          runningSubagentsByParent.set(pid, list)
        }
      }
    }
  }

  const activeParentIds = new Set([...blockedSubagentsByParent.keys(), ...runningSubagentsByParent.keys()])

  // Directly rescue any pinned session, active subagent parent, or non-subagent live main conversation
  // that was missed by the fast-scan window (e.g. buried under hundreds of subagent folders on disk).
  if (!cleanTargetConvId) {
  const directRescueIds = new Set()
  const considerRescueId = cid => {
    if (!cid || candidateById.has(cid) || excludeConversationIds.has(cid)) return
    const liveSum = liveSummariesMap instanceof Map ? liveSummariesMap.get(cid) : null
    if (isLiveSummarySubagent(cid, liveSum)) return
    if (isConversationArchived(cid, liveSum, annArchivedIds)) return
    directRescueIds.add(cid)
  }
  for (const cid of annPinnedIds) considerRescueId(cid)
  for (const cid of activeParentIds) considerRescueId(cid)
  if (liveSummariesMap instanceof Map) {
    for (const [cid, sum] of liveSummariesMap.entries()) {
      if (isLiveSummarySubagent(cid, sum)) continue
      if (isConversationArchived(cid, sum, annArchivedIds)) continue
      considerRescueId(cid)
    }
  }
  if (directRescueIds.size > 0) {
    const idsToStat = [...directRescueIds].filter(cid => {
      const negAt = missingRescueNegCache.get(`${brainDirs.join('|')}:${cid}`)
      return !(negAt && now - negAt < 45_000)
    })
    if (idsToStat.length > 0) {
      const statResults = await Promise.all(
        idsToStat.map(async cid => ({
          cid,
          found: await statConversationTranscriptInBrainDirs(brainDirs, cid),
        })),
      )
      for (const { cid, found } of statResults) {
        const negKey = `${brainDirs.join('|')}:${cid}`
        if (found && !candidateById.has(found.convId)) {
          missingRescueNegCache.delete(negKey)
          candidateById.set(found.convId, found)
        } else if (!found) {
          missingRescueNegCache.set(negKey, now)
          while (missingRescueNegCache.size > 400) {
            const oldest = missingRescueNegCache.keys().next().value
            if (!oldest) break
            missingRescueNegCache.delete(oldest)
          }
        }
      }
    }
  }
  }

  // Filter out known live subagents, archived sessions, and cached offline subagents BEFORE
  // reading metadata or applying any candidate budget so subagents NEVER steal main-session slots.
  const priorityCandidates = []
  const normalCandidates = []
  for (const cand of candidateById.values()) {
    if (excludeConversationIds.has(cand.convId)) continue
    const liveSummary = liveSummariesMap instanceof Map ? liveSummariesMap.get(cand.convId) : null
    if (isLiveSummarySubagent(cand.convId, liveSummary)) continue
    if (!cleanTargetConvId && isConversationArchived(cand.convId, liveSummary, annArchivedIds)) continue
    const subSig = `${cand.convId}:${cand.mtimeMs}:${cand.size || 0}`
    if (!liveSummary && subagentDetectCache.get(subSig) === true) continue

    const isPriority = Boolean(
      annPinnedIds.has(cand.convId)
      || liveSummary?.annotations?.pinned
      || activeParentIds.has(cand.convId)
      || isSummaryActive(liveSummary),
    )
    const sortMs = Math.max(Number(cand.mtimeMs) || 0, parseSummaryModifiedMs(liveSummary) || 0)
    const enriched = { ...cand, _isPriority: isPriority, _sortMs: sortMs, _subSig: subSig }
    if (isPriority) {
      priorityCandidates.push(enriched)
    } else {
      normalCandidates.push(enriched)
    }
  }

  priorityCandidates.sort((a, b) => b._sortMs - a._sortMs)
  normalCandidates.sort((a, b) => b._sortMs - a._sortMs)

  // Pre-filter offline subagents via fast 4 KB header sniff BEFORE reading `.pbtxt`/proto metadata
  // so `topCandidates` stays compact and subagents NEVER waste metadata I/O or steal main-session slots.
  const remainingNormalSlots = importantExempt
    ? Math.max(0, maxSessions)
    : Math.max(4, maxSessions - priorityCandidates.length)
  const normalCandidateTarget = remainingNormalSlots === 0
    ? 0
    : Math.min(Math.max(remainingNormalSlots + 8, 28), remainingNormalSlots + 12)
  const selectedNormalCandidates = []
  let offlineHeaderProbes = 0
  const MAX_OFFLINE_HEADER_PROBES = 240
  for (const cand of normalCandidates) {
    if (selectedNormalCandidates.length >= normalCandidateTarget) break
    const hasLive = liveSummariesMap instanceof Map && liveSummariesMap.has(cand.convId)
    if (!hasLive) {
      const cachedFlag = subagentDetectCache.get(cand._subSig)
      if (cachedFlag === true) continue
      if (cachedFlag === undefined) {
        if (offlineHeaderProbes >= MAX_OFFLINE_HEADER_PROBES) break
        offlineHeaderProbes += 1
        const isHeaderSub = await detectOfflineSubagentFromHeader(cand.path, cand.convId)
        if (isHeaderSub) {
          rememberSubagentDetection(cand._subSig, true)
          continue
        }
      }
    }
    selectedNormalCandidates.push(cand)
  }

  const topCandidates = [
    ...priorityCandidates,
    ...selectedNormalCandidates,
  ]

  const nativeMetaMap = await loadAntigravityMetadataForCandidates(brainDirs, topCandidates)

  const sessions = []
  const normalSessionTarget = remainingNormalSlots === 0
    ? 0
    : Math.min(Math.max(remainingNormalSlots + 4, 24), remainingNormalSlots + 8)
  const effectiveParseCacheCap = Math.max(MAX_SESSION_PARSE_CACHE, priorityCandidates.length + Math.max(maxSessions, 20) + 20, 64)
  let collectedNormalSessions = 0
  for (const item of topCandidates) {
    if (!item._isPriority && collectedNormalSessions >= normalSessionTarget) break
    try {
      const nativeMeta = nativeMetaMap.get(item.convId)
      const liveSummary = liveSummariesMap instanceof Map ? liveSummariesMap.get(item.convId) : null
      if (isLiveSummarySubagent(item.convId, liveSummary)) {
        continue
      }
      const hasLiveSummary = Boolean(liveSummary)
      const liveTrajMeta = liveSummary?.trajectoryMetadata || null
      const liveWaitingSteps = Array.isArray(liveSummary?.waitingSteps) ? liveSummary.waitingSteps : []
      const waitingKey = liveWaitingSteps.map(w => w?.stepIndex ?? '').join(',')
      const liveStepCount = liveSummary?.stepCount !== undefined ? Number(liveSummary.stepCount) : null
      const liveLastUserInputStepIndex = liveSummary?.lastUserInputStepIndex !== undefined
        ? Number(liveSummary.lastUserInputStepIndex)
        : null
      const liveStatus = String(liveSummary?.status || '')
      const liveModel = String(liveSummary?.planModel || '')
      const liveLastModifiedMs = parseSummaryModifiedMs(liveSummary)
      const liveAnnotationTitle = String(liveSummary?.annotations?.title || '').trim()
      const liveTitle = String(liveSummary?.summary || '').trim()
      const effectiveNativeTitle =
        liveAnnotationTitle
        || (nativeMeta?.hasPbtxtTitle ? nativeMeta.title : '')
        || liveTitle
        || nativeMeta?.title
        || ''
      const sessionId = `${AGY_IDE_PREFIX}${item.convId}`
      const prevKnownPinned = Boolean(
        sessionParseCache.get(item.convId)?.session?.pinned
        ?? highConfidenceSessionStates.get(sessionId)?.pinned
      )
      const effectivePinned = nativeMeta?.hasPbtxt
        ? Boolean(nativeMeta.pinned)
        : hasLiveSummary
          ? Boolean(liveSummary?.annotations?.pinned)
          : prevKnownPinned
      const blockedSubagents = blockedSubagentsByParent.get(item.convId) || []
      const blockedSubKey = blockedSubagents
        .map(s => `${s.convId}:${(s.waitingSteps || []).map(w => w?.stepIndex ?? '').join(',')}:${s.summary?.status || ''}`)
        .join('|')
      const runningSubagents = runningSubagentsByParent.get(item.convId) || []
      const runningSubKey = runningSubagents
        .map(s => `${s.convId}:${s.summary?.status || ''}:${s.summary?.stepCount ?? ''}:${parseSummaryModifiedMs(s.summary)}`)
        .join('|')
      const customTitle = extractCustomTitleValue(customTitles[sessionId]) || extractCustomTitleValue(customTitles[item.convId]) || ''
      let localRevertStepCount = null
      const localRevertEntry = localRevertCeilingByConvId.get(item.convId)
      if (localRevertEntry) {
        const transcriptAdvanced =
          (localRevertEntry.baselineMtimeMs > 0 && item.mtimeMs > localRevertEntry.baselineMtimeMs + 100)
          || (localRevertEntry.baselineSize > 0 && Number(item.size || 0) !== localRevertEntry.baselineSize)
        if (transcriptAdvanced) {
          localRevertCeilingByConvId.delete(item.convId)
        } else if (!hasLiveSummary || (liveLastModifiedMs > 0 && liveLastModifiedMs < localRevertEntry.revertedAt)) {
          localRevertStepCount = localRevertEntry.stepCount
        }
      }
      let effectiveNativeWorkspace = nativeMeta?.workspace || null
      if (!effectiveNativeWorkspace && liveSummary && Array.isArray(liveSummary.workspaces)) {
        const firstWsUri = liveSummary.workspaces
          .map(w => w?.workspaceFolderAbsoluteUri || w?.uri || (typeof w === 'string' ? w : ''))
          .find(Boolean)
        if (firstWsUri) {
          effectiveNativeWorkspace = inferWorkspaceFromPath(firstWsUri)
        } else if (liveSummary.workspaces.length === 0) {
          effectiveNativeWorkspace = { cwd: '', project: '无项目', noWorkspace: true }
        }
      }
      const liveError = liveSummary?.liveError || null
      const liveErrorKey = liveError?.message ? `${liveError.at || 0}:${String(liveError.message).slice(0, 60)}` : ''
      const wsCacheKey = `${effectiveNativeWorkspace?.project || ''}:${effectiveNativeWorkspace?.noWorkspace ? 1 : 0}`
      const cacheKey = `${item.convId}:${item.mtimeMs}:${item.size || 0}:${customTitle}:${effectiveNativeTitle}:${effectivePinned ? 1 : 0}:${wsCacheKey}:${settledKey}:${liveStepCount ?? ''}:${liveLastUserInputStepIndex ?? ''}:${liveStatus}:${liveModel}:${liveLastModifiedMs}:${hasLiveSummary ? 1 : 0}:${localRevertStepCount ?? ''}:${waitingKey}:${blockedSubKey}:${runningSubKey}:${liveErrorKey}`
      const isColdDirectoryScan = Boolean(
        !cleanTargetConvId
        && !item._isPriority
        && !effectivePinned
        && collectedNormalSessions >= 10
        && now - (Number(item._sortMs) || 0) > 24 * 60 * 60_000,
      )
      const sessionMaxMessages = isColdDirectoryScan ? Math.min(maxMessages, 6) : maxMessages
      const needFullHydration = !isColdDirectoryScan
      const cached = sessionParseCache.get(item.convId)
      const cachedCoversMax = Boolean(
        cached
        && (!needFullHydration || cached.hydratedFull !== false)
        && (
          (cached.maxMessages || 40) >= sessionMaxMessages
          || (cached.session?.messageCount || 0) <= (cached.session?.transcript?.length || 0)
        ),
      )
      if (cached && cached.cacheKey === cacheKey && cached.session && cachedCoversMax) {
        if (cached.session.isSubagent) {
          rememberSubagentDetection(item._subSig, true)
          sessionParseCache.delete(item.convId)
          continue
        }
        // True LRU refresh so frequently accessed large transcripts (e.g. 64 MB) never get FIFO-evicted
        sessionParseCache.delete(item.convId)
        sessionParseCache.set(item.convId, cached)
        // Recompute dynamic running/idle status against current `now` while skipping disk read & JSONL parse
        const hasFreshRunningSub = runningSubagents.some(s => isSubagentActivelyRunning(s.summary, now))
        const hasBgTask = hasFreshRunningSub
          || (Boolean(cached.session.hasActiveBackgroundTask) && (now - cached.session.lastActivity <= 15 * 60_000))
        const isRecentlyActive = liveStatus === 'CASCADE_RUN_STATUS_RUNNING'
          || hasBgTask
          || (Boolean(cached.session.isMidTurn) && (now - cached.session.lastActivity <= 300_000) && liveStatus !== 'CASCADE_RUN_STATUS_IDLE')
        const status = cached.session.pendingApproval
          ? 'approval'
          : isRecentlyActive
            ? 'running'
            : 'idle'
        // If dynamic status transitioned (e.g. running -> idle after background task timeout),
        // fall through to re-parse so turnState & lastConclusionAt are accurately recomputed.
        if (status === cached.session.status) {
          const turnState = cached.session.pendingApproval
            ? 'approval'
            : status === 'running'
              ? 'running'
              : (cached.session.turnState || 'idle')
          const statusLabel = cached.session.pendingApproval
            ? '⏳ 待审批'
            : status === 'running'
              ? '🟢 运行中'
              : turnState === 'interrupted'
                ? '⚠️ 中断待继续'
                : turnState === 'conclusion'
                  ? '🔵 已出结论'
                  : '已完成'
          const cachedTr = Array.isArray(cached.session.transcript) && cached.session.transcript.length > maxMessages
            ? cached.session.transcript.slice(-maxMessages)
            : cached.session.transcript
          const nextSess = {
            ...cached.session,
            transcript: cachedTr,
            pinned: effectivePinned,
            status,
            turnState,
            statusLabel,
          }
          sessions.push(nextSess)
          if (!item._isPriority && !nextSess.pinned && status !== 'running' && status !== 'approval' && !nextSess.pendingApproval) {
            collectedNormalSessions += 1
          }
          continue
        }
      }

      const [rawText, diskArtifacts] = await Promise.all([
        sessionMaxMessages > 120
          ? readFile(item.path, 'utf8')
          : isColdDirectoryScan
            ? readBoundedTranscriptText(item.path, item.size || 0, {
              thresholdBytes: 768 * 1024,
              tailBytes: COLD_TRANSCRIPT_TAIL_BYTES,
            })
            : readBoundedTranscriptText(item.path, item.size || 0),
        loadDiskArtifactsForConversation(item.path),
      ])
      const fullContentByStepIndex = needFullHydration
        ? await loadTruncatedStepContents(item.path, rawText)
        : null
      const parsed = parseAntigravityTranscript(rawText, {
        conversationId: item.convId,
        mtimeMs: item.mtimeMs,
        customTitles,
        nativeTitle: effectiveNativeTitle,
        nativeWorkspace: effectiveNativeWorkspace,
        settledApprovals,
        maxMessages: sessionMaxMessages,
        now,
        liveStepCount,
        liveLastUserInputStepIndex,
        liveStatus,
        liveModel,
        liveLastModifiedMs,
        liveError,
        hasLiveSummary,
        liveWaitingSteps,
        liveTrajectoryMeta: liveTrajMeta,
        liveSummariesMap,
        blockedSubagents,
        runningSubagents,
        fullContentByStepIndex,
        diskArtifacts,
        localRevertStepCount,
      })
      if (parsed) {
        if (parsed.isSubagent) {
          // Record in dedicated lightweight subagent cache — NEVER pollute or evict `sessionParseCache`!
          rememberSubagentDetection(item._subSig, true)
          continue
        }
        rememberSubagentDetection(item._subSig, false)
        parsed.pinned = effectivePinned
        if (isColdDirectoryScan) {
          parsed.wireTruncated = true
        }
        if (sessionParseCache.has(item.convId)) sessionParseCache.delete(item.convId)
        sessionParseCache.set(item.convId, {
          cacheKey,
          maxMessages: sessionMaxMessages,
          hydratedFull: needFullHydration,
          session: parsed,
        })
        while (sessionParseCache.size > effectiveParseCacheCap) {
          const oldestKey = sessionParseCache.keys().next().value
          if (!oldestKey) break
          sessionParseCache.delete(oldestKey)
        }
        sessions.push(parsed)
        if (!item._isPriority && !parsed.pinned && parsed.status !== 'running' && parsed.status !== 'approval' && !parsed.pendingApproval) {
          collectedNormalSessions += 1
        }
      }
    } catch {
      // ignore unreadable transcript
    }
  }

  // If any session has a pendingApproval without live LanguageServer summary, check if the command is ALREADY approved and running on the computer
  const pendingSessions = sessions.filter(s => s.pendingApproval?.commandLine && !s.hasLiveSummary)
  if (pendingSessions.length > 0) {
    const psNorm = await getCachedRunningCommandsSnapshot()

    if (psNorm) {
      for (const s of pendingSessions) {
        const cmdNorm = String(s.pendingApproval.commandLine || '').replace(/\s+/g, ' ').trim()
        const subNorm = String(s.pendingApproval.firstSubcommand || '').replace(/\s+/g, ' ').trim()
        const needle = cmdNorm.slice(0, 42)
        const subNeedle = subNorm.slice(0, 42)
        const alreadyRunning = (needle.length >= 6 && psNorm.includes(needle))
          || (subNeedle.length >= 10 && psNorm.includes(subNeedle))

        if (alreadyRunning) {
          const prevHigh = highConfidenceSessionStates.get(s.id)
          if (prevHigh && now - prevHigh.recordedAt <= 5000 && prevHigh.pendingApproval) {
            // Protected by 5s high-confidence hysteresis window: do not let ps substring override recent ls-rpc waiting state
            continue
          }
          // NOTE: Do NOT permanently add ps-heuristic matches to `settledApprovals`!
          // A sibling terminal running `npm test` (or a reused stepIndex after revert) would otherwise
          // permanently hide a real waiting approval card. Only hide transiently for this scan.
          s.pendingApproval = null
          s.status = 'running'
          s.turnState = 'running'
          s.statusLabel = '🟢 运行中'
          s.stateMeta = {
            source: 'ps-heuristic',
            observedAt: now,
            confidence: 'low',
          }
          s.sessionRev = `${s.transcript?.length || 0}:${s.lastStepIndex ?? -1}:${s.status}:${s.turnState}:`
          if (Array.isArray(s.transcript) && s.transcript.length > 0) {
            s.transcript[s.transcript.length - 1] = {
              ...s.transcript[s.transcript.length - 1],
              waitingForInput: false,
            }
          }
          sessionParseCache.delete(s.rawId)
        }
      }
    }
  }

  const stabilized = sessions.map(s => applyStateHysteresis(s, highConfidenceSessionStates, now, 12_000))
  return capSessionsPreservingImportant(stabilized, maxSessions, {
    importantExempt,
    maxInactiveDays,
    now,
    getSortKey: s => Number(s?.lastActivity || 0),
  })
}
