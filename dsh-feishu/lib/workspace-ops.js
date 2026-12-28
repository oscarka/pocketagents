import { execFile } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, chmod, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import { basename, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import * as zlib from 'node:zlib'
import { cleanForChat, redactText } from './redact.js'
import { capSessionsPreservingImportant } from '../../hub/shared/session-policy.js'
import {
  isFfmpegAvailable,
  prepareWorkspaceHlsPlaylist,
  prepareWorkspaceHlsSegment,
  pruneHlsCacheDir,
  stopAllHlsEncoders,
} from './hls-streamer.js'

const execFileAsync = promisify(execFile)

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

function isSystemInjectedUserText(text) {
  const t = String(text ?? '').trim()
  if (!t) return true
  if (t.startsWith('Current runtime context.')) return true
  if (t.startsWith('<system-reminder>')) return true
  if (t.startsWith('Time sampled while preparing turn')) return true
  return false
}

const MAX_PREVIEW_BYTES = 256 * 1024 // 256 KiB max text/code file preview
const MAX_IMAGE_PREVIEW_BYTES = 5 * 1024 * 1024 // 5 MiB max inline legacy image preview
const DEFAULT_STREAM_CHUNK_BYTES = 8 * 1024 * 1024 // 8 MiB open-ended Range slice (16 MiB closed-range cap, safe below Serverless 32 MiB ingress limits)
const THUMB_MIN_BYTES = 120 * 1024 // Compress screenshots/photos >120 KiB into crisp mobile JPEGs; keep tiny icons untouched
const MAX_MEDIA_CACHE_FILES = 100
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.pnpm-store', '.cache', '.DS_Store', 'dist', 'build'])

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
}

const VIDEO_MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
}

const AUDIO_MIME = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.weba': 'audio/webm',
}

// Safe display/media/document extensions allowed for Zone 2 (system temp) and Zone 3 (session-referenced external files).
// Explicitly excludes dotfiles, .env, keys, databases (.db/.sqlite), shell scripts, and binary configs.
const SAFE_EXTERNAL_MEDIA_OR_DOC_EXT = new Set([
  ...Object.keys(IMAGE_MIME),
  ...Object.keys(VIDEO_MIME),
  ...Object.keys(AUDIO_MIME),
  '.pdf',
  '.html',
  '.htm',
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.pptx',
  '.ppt',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.rtf',
])

const DOCUMENT_MIME = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.mdx': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.json': 'application/json',
  '.jsonl': 'application/json',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.xml': 'application/xml',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
}

function resolveStreamMime(ext, { download = false, isText = false } = {}) {
  const lower = String(ext || '').toLowerCase()
  if (VIDEO_MIME[lower]) return VIDEO_MIME[lower]
  if (IMAGE_MIME[lower]) return IMAGE_MIME[lower]
  if (AUDIO_MIME[lower]) return AUDIO_MIME[lower]
  const docMime = DOCUMENT_MIME[lower]
  if (isText) {
    // Keep .html/.htm/.xml as text/plain on inline stream requests to prevent same-origin active content execution;
    // return original MIME only when download=true (which sets Content-Disposition: attachment).
    if ((lower === '.html' || lower === '.htm' || lower === '.xml') && !download) {
      return 'text/plain; charset=utf-8'
    }
    const base =
      docMime &&
        (docMime.startsWith('text/') || docMime === 'application/json' || docMime === 'application/xml')
        ? docMime
        : 'text/plain'
    return `${base}; charset=utf-8`
  }
  if ((lower === '.html' || lower === '.htm' || lower === '.xml') && !download) {
    return 'text/plain; charset=utf-8'
  }
  return docMime || 'application/octet-stream'
}

/**
 * Load or generate a persistent host cryptographic identity (Ed25519 / SHA-256 fingerprint)
 * for device pinning (replaces dsh.r2049.cn device identity descriptor).
 */
export async function loadOrCreateHostIdentity(dshHome) {
  const file = join(resolve(dshHome || '/tmp'), 'feishu-host.json')
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'))
    if (raw?.publicKey && raw?.fingerprint) {
      return raw
    }
  } catch {
    // generate new identity below
  }

  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubDer = publicKey.export({ type: 'spki', format: 'der' })
  const privDer = privateKey.export({ type: 'pkcs8', format: 'der' })
  const pubBase64 = pubDer.toString('base64url')
  const fingerprint = formatFingerprint(pubDer)

  const record = {
    algorithm: 'Ed25519',
    publicKey: pubBase64,
    privateKey: privDer.toString('base64url'),
    fingerprint,
    createdAt: Date.now(),
  }

  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, JSON.stringify(record, null, 2), { mode: 0o600 })
    if (process.platform !== 'win32') await chmod(file, 0o600)
  } catch {
    // ignore write error on read-only test paths
  }
  return record
}

export function formatFingerprint(buffer) {
  const hex = createHash('sha256').update(buffer).digest('hex').slice(0, 12).toUpperCase()
  return `${hex.slice(0, 4)} ${hex.slice(4, 8)} ${hex.slice(8, 12)}`
}

function parseToolArgsObject(rawArgs) {
  if (!rawArgs) return {}
  if (typeof rawArgs === 'object' && !Array.isArray(rawArgs)) return rawArgs
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      return { raw: rawArgs }
    }
  }
  return {}
}

function extractPrimaryArgSummary(argsObj) {
  const cmd = argsObj.command ?? argsObj.cmd ?? argsObj.CommandLine ?? argsObj.script ?? ''
  if (typeof cmd === 'string' && cmd.trim()) {
    const firstLine = cmd.trim().split('\n')[0].trim()
    return firstLine.length > 96 ? `${firstLine.slice(0, 96)}…` : firstLine
  }
  const filePath =
    argsObj.path ??
    argsObj.file_path ??
    argsObj.filePath ??
    argsObj.Path ??
    argsObj.TargetFile ??
    argsObj.target_file ??
    argsObj.cwd ??
    ''
  if (typeof filePath === 'string' && filePath.trim()) {
    return filePath.trim().replace(/^\/Users\/[^/]+/, '~')
  }
  const query = argsObj.pattern ?? argsObj.query ?? argsObj.regex ?? argsObj.glob ?? argsObj.url ?? ''
  if (typeof query === 'string' && query.trim()) {
    return query.trim().slice(0, 96)
  }
  const keys = Object.keys(argsObj)
  if (keys.length === 0) return ''
  try {
    const s = JSON.stringify(argsObj)
    return s.length > 96 ? `${s.slice(0, 96)}…` : s
  } catch {
    return ''
  }
}

function buildDshToolRecord(name, callId, rawArgs, resultText = '') {
  const cleanName = String(name || 'tool')
  const argsObj = parseToolArgsObject(rawArgs)
  const summary = redactText(extractPrimaryArgSummary(argsObj))
  let argsDetail = ''
  const cmd = argsObj.command ?? argsObj.cmd ?? argsObj.CommandLine ?? ''
  if (typeof cmd === 'string' && cmd.trim()) {
    argsDetail = `$ ${redactText(cmd.trim()).slice(0, 3500)}`
  } else if (Object.keys(argsObj).length > 0) {
    try {
      argsDetail = redactText(JSON.stringify(argsObj, null, 2)).slice(0, 2500)
    } catch {
      argsDetail = summary
    }
  }
  const cleanResult = resultText ? redactText(String(resultText).trim()).slice(0, 2500) : ''
  const detailParts = []
  if (argsDetail) detailParts.push(argsDetail)
  if (cleanResult) detailParts.push(`--- 执行输出 ---\n${cleanResult}`)
  return {
    name: cleanName,
    id: String(callId || ''),
    summary,
    commandLine: detailParts.join('\n\n') || summary || '执行完毕',
  }
}

/**
 * Merge consecutive `assistant` step items within a single turn (between `user` messages)
 * so 10-20 intermediate thinking + tool execution steps collapse into one turn bubble
 * with full thinking steps, full tool call details, and the complete untruncated final reply.
 */
export function mergeTurnAssistantMessages(items) {
  if (!Array.isArray(items) || items.length === 0) return []
  const merged = []
  let pendingAsst = null

  const flushAsst = () => {
    if (!pendingAsst) return
    const thoughtList = pendingAsst._thoughts.filter(Boolean)
    const combinedThinking =
      thoughtList.length === 0
        ? ''
        : thoughtList.length === 1
          ? thoughtList[0]
          : thoughtList
            .map((t, idx) => `【思考 ${idx + 1}】\n${t}`)
            .join('\n\n')
    const textList = pendingAsst._texts.filter(Boolean)
    const combinedText = cleanForChat(textList.join('\n\n').trim(), 48000)
    const tools = pendingAsst._tools
    merged.push({
      index: merged.length,
      role: 'assistant',
      text: combinedText,
      thinking: combinedThinking,
      thinkingStepCount: thoughtList.length,
      tools,
      time: pendingAsst.time || 0,
    })
    pendingAsst = null
  }

  for (const item of items) {
    if (!item) continue
    if (item.role !== 'assistant' || item.isErrorNotice) {
      flushAsst()
      const { toolCalls: _omitToolCalls, ...rest } = item
      merged.push({
        ...rest,
        index: merged.length,
      })
      continue
    }
    if (!pendingAsst) {
      pendingAsst = {
        time: item.time || 0,
        _thoughts: [],
        _texts: [],
        _tools: [],
        _seenToolIds: new Set(),
      }
    }
    if (item.time && item.time > pendingAsst.time) {
      pendingAsst.time = item.time
    }
    if (item.thinking && String(item.thinking).trim()) {
      pendingAsst._thoughts.push(String(item.thinking).trim())
    }
    if (item.text && String(item.text).trim()) {
      pendingAsst._texts.push(String(item.text).trim())
    }
    const itemTools =
      Array.isArray(item.tools) && item.tools.length > 0
        ? item.tools
        : Array.isArray(item.toolCalls)
          ? item.toolCalls
          : []
    for (const t of itemTools) {
      if (!t) continue
      const tid = typeof t === 'object' ? String(t.id || '') : ''
      if (tid && pendingAsst._seenToolIds.has(tid)) continue
      if (tid) pendingAsst._seenToolIds.add(tid)
      pendingAsst._tools.push(
        typeof t === 'string' ? { name: t, id: '', summary: '', commandLine: '执行完毕' } : t,
      )
    }
  }
  flushAsst()

  // Keep full fidelity on the most recent 4 merged items (2 full Q&A rounds),
  // and trim oversized thinking/tool outputs on older historical turns so mobile state stays fast.
  const recentCutoff = Math.max(0, merged.length - 4)
  return merged.map((m, idx) => {
    if (m.role !== 'assistant') return m
    const isRecent = idx >= recentCutoff
    const maxThink = isRecent ? 12000 : 800
    const maxTools = isRecent ? 25 : 8
    const maxCmd = isRecent ? 1200 : 220
    const maxText = isRecent ? 48000 : 12000
    return {
      ...m,
      text: m.text && m.text.length > maxText ? m.text.slice(0, maxText) : m.text,
      thinking: m.thinking && m.thinking.length > maxThink ? `${m.thinking.slice(0, maxThink)}\n...(历史思考已折叠)...` : m.thinking,
      tools: Array.isArray(m.tools)
        ? m.tools.slice(0, maxTools).map(t => ({
          name: t.name || 'tool',
          id: t.id || '',
          summary: t.summary ? String(t.summary).slice(0, 160) : '',
          commandLine: t.commandLine ? String(t.commandLine).slice(0, maxCmd) : '执行完毕',
        }))
        : [],
    }
  })
}

/**
 * Extract full structured conversation transcript and tool activity from a live agent
 * (for Full Remote Web Chat UI and E2EE Conversation Replay).
 */
export function extractSessionTranscript(agent, maxMessages = 24) {
  if (!agent) return []
  let rawMessages = []
  try {
    rawMessages = agent.session?.deriveMessages?.() ?? []
  } catch {
    rawMessages = []
  }

  const toolResultsByCallId = new Map()
  const rawLog = Array.isArray(agent.session?.log) ? agent.session.log : []
  for (const ev of rawLog) {
    if (ev?.type === 'tool/result') {
      const msg = ev.data?.message || {}
      const cid = String(msg?.source?.callId || ev.data?.callId || msg?.toolCallId || '')
      if (!cid) continue
      const blocks = Array.isArray(msg?.content) ? msg.content : []
      const outText = blocks
        .filter(b => b?.type === 'text' && typeof b.text === 'string')
        .map(b => b.text)
        .join('\n')
        .trim()
      if (outText) toolResultsByCallId.set(cid, outText)
    }
  }

  for (const msg of rawMessages) {
    if (msg?.role === 'tool') {
      const cid = String(msg?.source?.callId || msg?.toolCallId || msg?.id || '')
      if (!cid || toolResultsByCallId.has(cid)) continue
      const blocks = Array.isArray(msg?.content) ? msg.content : []
      const outText = blocks
        .filter(b => b?.type === 'text' && typeof b.text === 'string')
        .map(b => b.text)
        .join('\n')
        .trim()
      if (outText) toolResultsByCallId.set(cid, outText)
    }
  }

  const mapped = []
  for (const msg of rawMessages) {
    const role = String(msg?.role ?? 'unknown')
    if (role === 'tool' || role === 'system' || role === 'developer') continue
    const blocks = Array.isArray(msg?.content) ? msg.content : []
    const textParts = []
    const thinkingParts = []
    const tools = []

    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(redactText(block.text))
      } else if (block.type === 'thinking' || block.type === 'reasoning') {
        const thought = typeof block.thinking === 'string' ? block.thinking : typeof block.text === 'string' ? block.text : ''
        if (thought) thinkingParts.push(redactText(thought).slice(0, 8000))
      } else if (block.type === 'tool_use' || block.type === 'tool_call' || block.type === 'tool-call') {
        const callId = String(block.id || '')
        tools.push(
          buildDshToolRecord(
            block.name || block.toolName || 'tool',
            callId,
            block.arguments ?? block.input,
            toolResultsByCallId.get(callId) || '',
          ),
        )
      }
    }

    if (textParts.length === 0 && typeof msg?.content === 'string') {
      textParts.push(redactText(msg.content))
    }

    const rawJoinedText = textParts.join('\n').trim()
    const formattedUserReply =
      role === 'user' && msg?.source?.kind === 'user-question-reply'
        ? formatUserQuestionReplyText(rawJoinedText)
        : rawJoinedText
    const joinedText = cleanForChat(formattedUserReply, 48000)
    if (role === 'user' && isSystemInjectedUserText(joinedText)) {
      continue
    }
    if (!joinedText && !thinkingParts.length && !tools.length) {
      continue
    }

    mapped.push({
      index: mapped.length,
      role,
      text: joinedText,
      thinking: thinkingParts.join('\n').trim(),
      tools,
      toolCalls: tools,
      time: msg?.time || msg?.createdAt || 0,
    })
  }

  return mergeTurnAssistantMessages(mapped).slice(-maxMessages)
}

function decompressMultiFrameZstd(rawBuf) {
  if (typeof zlib.zstdDecompressSync !== 'function') return ''
  const offsets = []
  let idx = 0
  while ((idx = rawBuf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx)
    idx += 4
  }
  if (offsets.length === 0) return ''
  let out = ''
  for (let i = 0; i < offsets.length; i += 1) {
    const slice = rawBuf.subarray(offsets[i], offsets[i + 1] || rawBuf.length)
    try {
      out += zlib.zstdDecompressSync(slice).toString('utf8')
    } catch {
      // ignore partial frame
    }
  }
  return out
}

function readCustomTitleEntry(raw) {
  if (!raw) return null
  if (typeof raw === 'string') {
    const title = raw.trim()
    return title ? { title, updatedAt: 0 } : null
  }
  if (typeof raw === 'object' && typeof raw.title === 'string') {
    const title = raw.title.trim()
    return title ? { title, updatedAt: Number(raw.updatedAt || 0) } : null
  }
  return null
}

export async function clearCustomSessionTitle(dshHome, sessionIds) {
  if (!dshHome) return { ok: false, removed: false }
  const ids = (Array.isArray(sessionIds) ? sessionIds : [sessionIds])
    .map(v => String(v ?? '').trim())
    .filter(Boolean)
  if (ids.length === 0) return { ok: true, removed: false }
  const mapFile = join(resolve(dshHome), 'session-titles.json')
  let titlesMap = {}
  try {
    titlesMap = JSON.parse(await readFile(mapFile, 'utf8'))
  } catch {
    return { ok: true, removed: false }
  }
  if (!titlesMap || typeof titlesMap !== 'object' || Array.isArray(titlesMap)) {
    return { ok: true, removed: false }
  }
  let changed = false
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(titlesMap, id)) {
      delete titlesMap[id]
      changed = true
    }
  }
  if (!changed) return { ok: true, removed: false }
  const tmpPath = `${mapFile}.${randomBytes(3).toString('hex')}.tmp`
  await writeFile(tmpPath, JSON.stringify(titlesMap, null, 2), 'utf8')
  await rename(tmpPath, mapFile)
  return { ok: true, removed: true }
}

async function findDshSessionZstdPath(dshHome, sessionId) {
  const sessionsRoot = join(resolve(dshHome), 'sessions')
  let projDirs = []
  try {
    projDirs = await readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    return ''
  }
  for (const projEntry of projDirs) {
    if (!projEntry.isDirectory()) continue
    const candidate = join(sessionsRoot, projEntry.name, sessionId, 'session.v4.jsonl.zstd')
    try {
      const st = await stat(candidate)
      if (st.isFile() && st.size > 0) return candidate
    } catch {
      // try next project dir
    }
  }
  return ''
}

export async function renameDiskSession(dshHome, sessionId, newTitle, { nativeOnly = false } = {}) {
  const id = String(sessionId ?? '').trim()
  const title = String(newTitle ?? '').replace(/[\r\n]+/g, ' ').trim()
  if (!dshHome || !id || !title) return { ok: false, error: '会话 ID 或新标题不能为空' }

  // Native write for offline DSH v4 sessions: append a standalone zstd-compressed `session/title` frame
  // so DSH Desktop immediately reflects the new name and future desktop renames stay bidirectional.
  if (typeof zlib.zstdCompressSync === 'function' && !id.includes(':')) {
    try {
      const zstdPath = await findDshSessionZstdPath(dshHome, id)
      if (zstdPath) {
        const lockPath = join(dirname(zstdPath), 'session.lock')
        let hasLock = false
        try {
          await stat(lockPath)
          hasLock = true
        } catch {
          hasLock = false
        }
        if (!hasLock) {
          const line = `${JSON.stringify({ type: 'session/title', time: Date.now(), data: { title } })}\n`
          const frame = zlib.zstdCompressSync(Buffer.from(line, 'utf8'))
          await appendFile(zstdPath, frame)
          await clearCustomSessionTitle(dshHome, id)
          invalidateDshSessionParseCache()
          return { ok: true, id, title, method: 'dsh-zstd' }
        }
      }
    } catch {
      // fall through to timestamped session-titles.json fallback
    }
  }

  if (nativeOnly) {
    return { ok: false, id, title, skipped: true }
  }

  const mapFile = join(resolve(dshHome), 'session-titles.json')
  let titlesMap = {}
  try {
    titlesMap = JSON.parse(await readFile(mapFile, 'utf8'))
  } catch {
    titlesMap = {}
  }
  titlesMap[id] = { title, updatedAt: Date.now() }
  const tmpPath = `${mapFile}.${randomBytes(3).toString('hex')}.tmp`
  await writeFile(tmpPath, JSON.stringify(titlesMap, null, 2), 'utf8')
  await rename(tmpPath, mapFile)
  invalidateDshSessionParseCache()
  return { ok: true, id, title, method: 'session-titles' }
}

/**
 * Read `<dshHome>/storages/workspace.json` so the remote controller and DSH Desktop
 * share the exact same `archivedSessionIds` filter and workspace session membership.
 */
export async function readDshWorkspaceStorage(dshHome) {
  if (!dshHome) {
    return { raw: null, storagePath: '', archivedSet: new Set(), pinnedSet: new Set() }
  }
  const storagePath = join(resolve(dshHome), 'storages', 'workspace.json')
  try {
    const parsed = JSON.parse(await readFile(storagePath, 'utf8'))
    const archived = Array.isArray(parsed?.global?.archivedSessionIds)
      ? parsed.global.archivedSessionIds.map(id => String(id || '').trim()).filter(Boolean)
      : []
    const pinned = Array.isArray(parsed?.global?.pinnedSessionIds)
      ? parsed.global.pinnedSessionIds.map(id => String(id || '').trim()).filter(Boolean)
      : []
    return {
      raw: parsed,
      storagePath,
      archivedSet: new Set(archived),
      pinnedSet: new Set(pinned),
    }
  } catch {
    return { raw: null, storagePath, archivedSet: new Set(), pinnedSet: new Set() }
  }
}

/**
 * Ensure any unarchived DSH sessions created from the Phone Web UI or headless CLI
 * are registered inside `<dshHome>/storages/workspace.json` (`tables.workspaces[wsId].sessionIds`)
 * so DSH Desktop's workspace sidebar displays the exact same conversation list.
 */
export async function syncDshWorkspaceStorage(dshHome, activeSessions = [], preloadedStorage = null) {
  if (!dshHome || !Array.isArray(activeSessions) || activeSessions.length === 0) {
    return { updated: false, addedSessionIds: [] }
  }
  const { raw, storagePath, archivedSet } =
    preloadedStorage && preloadedStorage.raw !== undefined
      ? preloadedStorage
      : await readDshWorkspaceStorage(dshHome)
  if (
    !raw ||
    typeof raw !== 'object' ||
    !raw.tables ||
    typeof raw.tables.workspaces !== 'object' ||
    !raw.tables.workspaces
  ) {
    return { updated: false, addedSessionIds: [] }
  }

  const workspacesTable = raw.tables.workspaces
  const accounted = new Set(archivedSet)
  const wsByPath = new Map()
  let isV2Schema = raw.unit?.version === 2

  for (const [wsId, record] of Object.entries(workspacesTable)) {
    if (!record || typeof record !== 'object') continue
    if (typeof record.title === 'string' || typeof record.createdAt === 'string') {
      isV2Schema = true
    }
    const wsPath = String(record.path || '').trim()
    if (wsPath) {
      wsByPath.set(wsPath, [wsId, record])
      const cleanPath = wsPath.replace(/\/+$/, '')
      if (cleanPath) wsByPath.set(cleanPath, [wsId, record])
      try {
        const realWsPath = await resolveRealRoot(wsPath)
        if (realWsPath) wsByPath.set(realWsPath, [wsId, record])
      } catch { }
    }
    if (Array.isArray(record.sessionIds)) {
      for (const sid of record.sessionIds) {
        if (sid) accounted.add(String(sid))
      }
    }
  }

  let dirty = false
  const addedSessionIds = []
  // Iterate from oldest to newest so prepending places newest at index 0
  const ordered = [...activeSessions].sort((a, b) => (a.lastActivity || 0) - (b.lastActivity || 0))
  for (const item of ordered) {
    const sid = String(item?.id || item?.sessionId || '').trim()
    const rawCwd = String(item?.cwd || '').trim()
    if (!sid || !rawCwd || accounted.has(sid)) continue

    let canonicalCwd = rawCwd
    try {
      canonicalCwd = await resolveRealRoot(rawCwd)
    } catch {
      canonicalCwd = rawCwd
    }
    const cleanRaw = rawCwd.replace(/\/+$/, '')
    const cleanCanon = canonicalCwd.replace(/\/+$/, '')
    let matched =
      wsByPath.get(canonicalCwd) ||
      wsByPath.get(cleanCanon) ||
      wsByPath.get(rawCwd) ||
      wsByPath.get(cleanRaw)

    if (!matched) {
      let dirExists = false
      try {
        const st = await stat(canonicalCwd)
        dirExists = st.isDirectory()
      } catch {
        dirExists = false
      }
      if (!dirExists) continue
      const newWsId = randomUUID()
      const nowIso = new Date().toISOString()
      const wsTitle = basename(canonicalCwd) || canonicalCwd
      const newRecord = isV2Schema
        ? {
          path: canonicalCwd,
          title: wsTitle,
          sessionIds: [sid],
          createdAt: nowIso,
          updatedAt: nowIso,
        }
        : {
          id: newWsId,
          path: canonicalCwd,
          sessionIds: [sid],
          createdAt: Date.now(),
        }
      workspacesTable[newWsId] = newRecord
      if (!raw.global || typeof raw.global !== 'object') {
        raw.global = { workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] }
      }
      if (!Array.isArray(raw.global.workspaceIds)) {
        raw.global.workspaceIds = []
      }
      if (!raw.global.workspaceIds.includes(newWsId)) {
        raw.global.workspaceIds = [newWsId, ...raw.global.workspaceIds]
      }
      matched = [newWsId, newRecord]
      wsByPath.set(canonicalCwd, matched)
      wsByPath.set(cleanCanon, matched)
      accounted.add(sid)
      addedSessionIds.push(sid)
      dirty = true
      continue
    }

    const [, record] = matched
    if (!Array.isArray(record.sessionIds)) {
      record.sessionIds = []
    }
    if (!record.sessionIds.includes(sid)) {
      record.sessionIds = [sid, ...record.sessionIds]
      if (typeof record.updatedAt === 'string' || isV2Schema) {
        record.updatedAt = new Date().toISOString()
      }
      accounted.add(sid)
      addedSessionIds.push(sid)
      dirty = true
    }
  }

  if (dirty && storagePath) {
    try {
      await mkdir(dirname(storagePath), { recursive: true })
      await writeFile(storagePath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 })
    } catch {
      return { updated: false, addedSessionIds: [] }
    }
  }
  return { updated: dirty, addedSessionIds }
}

/**
 * Remove a deleted session ID from `<dshHome>/storages/workspace.json`.
 */
export async function removeSessionFromDshWorkspaceStorage(dshHome, sessionId) {
  const sid = String(sessionId || '').trim()
  if (!dshHome || !sid) return false
  const { raw, storagePath } = await readDshWorkspaceStorage(dshHome)
  if (!raw || typeof raw !== 'object') return false
  let dirty = false
  if (Array.isArray(raw.global?.archivedSessionIds) && raw.global.archivedSessionIds.includes(sid)) {
    raw.global.archivedSessionIds = raw.global.archivedSessionIds.filter(id => id !== sid)
    dirty = true
  }
  if (Array.isArray(raw.global?.pinnedSessionIds) && raw.global.pinnedSessionIds.includes(sid)) {
    raw.global.pinnedSessionIds = raw.global.pinnedSessionIds.filter(id => id !== sid)
    dirty = true
  }
  const workspacesTable = raw.tables?.workspaces
  if (workspacesTable && typeof workspacesTable === 'object') {
    for (const record of Object.values(workspacesTable)) {
      if (record && Array.isArray(record.sessionIds) && record.sessionIds.includes(sid)) {
        record.sessionIds = record.sessionIds.filter(id => id !== sid)
        if (typeof record.updatedAt === 'string') {
          record.updatedAt = new Date().toISOString()
        }
        dirty = true
      }
    }
  }
  if (dirty && storagePath) {
    try {
      await writeFile(storagePath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 })
      return true
    } catch {
      return false
    }
  }
  return false
}

/**
 * Toggle or set a session ID inside `<dshHome>/storages/workspace.json` (`global.pinnedSessionIds`)
 * so DSH Desktop and Mobile Web / Hub share the exact same pinned state bidirectionally.
 */
export async function setSessionPinnedInDshWorkspaceStorage(dshHome, sessionId, pinned = true) {
  const sid = String(sessionId || '').trim()
  if (!dshHome || !sid) return { ok: false, error: 'dshHome and sessionId are required' }
  const storagePath = join(resolve(dshHome), 'storages', 'workspace.json')
  let raw = null
  try {
    raw = JSON.parse(await readFile(storagePath, 'utf8'))
  } catch {
    raw = null
  }
  if (!raw || typeof raw !== 'object') {
    raw = {
      unit: { version: 2 },
      global: { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: { workspaces: {} },
    }
  }
  if (!raw.global || typeof raw.global !== 'object') {
    raw.global = { workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] }
  }
  const curList = Array.isArray(raw.global.pinnedSessionIds)
    ? raw.global.pinnedSessionIds.map(id => String(id || '').trim()).filter(Boolean)
    : []
  const wantPin = Boolean(pinned)
  let nextList
  if (wantPin) {
    nextList = [sid, ...curList.filter(id => id !== sid)]
  } else {
    nextList = curList.filter(id => id !== sid)
  }
  raw.global.pinnedSessionIds = nextList
  try {
    await mkdir(dirname(storagePath), { recursive: true })
    const tmpPath = `${storagePath}.${randomBytes(3).toString('hex')}.tmp`
    await writeFile(tmpPath, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 })
    await rename(tmpPath, storagePath)
    return { ok: true, id: sid, pinned: wantPin }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
}

export async function readHostPinnedSessionsMap(dshHome) {
  if (!dshHome) return {}
  try {
    const p = join(resolve(dshHome), 'pinned-sessions.json')
    const parsed = JSON.parse(await readFile(p, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export async function setHostPinnedSession(dshHome, sessionId, pinned = true) {
  const sid = String(sessionId || '').trim()
  if (!dshHome || !sid) return { ok: false }
  const p = join(resolve(dshHome), 'pinned-sessions.json')
  const map = await readHostPinnedSessionsMap(dshHome)
  if (pinned) {
    map[sid] = true
  } else {
    map[sid] = false
  }
  try {
    await mkdir(dirname(p), { recursive: true })
    await writeFile(p, `${JSON.stringify(map, null, 2)}\n`, { mode: 0o600 })
    return { ok: true, id: sid, pinned: Boolean(pinned) }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
}

/**
 * Read real historical DSH v4 sessions (`session.v4.jsonl.zstd`) directly from `~/.dsh/sessions`
 * so the Web UI displays all of the user's real projects & conversations even when DSH Desktop
 * hasn't hydrated them into memory yet.
 */
const dshSessionParseCache = new Map()

function resolveLocalizedDisplayText(val) {
  if (typeof val === 'string') return val.trim()
  if (val && typeof val === 'object') {
    for (const k of ['zh', 'zh-CN', 'en']) {
      if (typeof val[k] === 'string' && val[k].trim()) return val[k].trim()
    }
    for (const v of Object.values(val)) {
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
  }
  return ''
}

export function normalizeUserQuestionsList(rawQuestions) {
  if (!Array.isArray(rawQuestions)) return []
  return rawQuestions
    .map((q, idx) => {
      if (!q || typeof q !== 'object') return null
      const id = String(q.id || `q-${idx + 1}`).trim()
      const intent = q.intent && typeof q.intent === 'object' ? q.intent : null
      const isCuaApproval =
        intent?.kind === 'approval' ||
        id === 'cua-app-access' ||
        id === 'cua-mouse-control' ||
        id === 'cua-system-input'
      const isMouseOrSystemCua = id === 'cua-mouse-control' || id === 'cua-system-input'
      const subjectName = isCuaApproval ? String(intent?.subject?.name || '').trim() : ''
      const localizedQ = isCuaApproval ? resolveLocalizedDisplayText(intent?.display?.question) : ''
      const rawQuestionText = String(q.question || q.title || '').trim()
      const question = localizedQ
        ? (subjectName && !localizedQ.includes(subjectName) ? `【${subjectName}】${localizedQ}` : localizedQ)
        : rawQuestionText
      if (!question) return null
      const header = String(
        q.header || (isCuaApproval ? (isMouseOrSystemCua ? '系统键鼠授权' : '应用操作授权') : ''),
      ).trim()
      const localizedDetail = isCuaApproval ? resolveLocalizedDisplayText(intent?.display?.detail) : ''
      const detail = String(localizedDetail || q.detail || '').trim()
      const multiSelect = Boolean(q.multi_select ?? q.multiSelect)

      const approveVal = isCuaApproval ? String(intent?.approve || '').trim() : ''
      const rejectVal = isCuaApproval ? String(intent?.reject || '').trim() || 'Deny' : ''
      const remApproveVal = isCuaApproval
        ? String(intent?.always || intent?.remember?.approve || '').trim()
        : ''
      const remRejectVal = isCuaApproval ? String(intent?.remember?.reject || '').trim() : ''
      const localizedApproveHint = isCuaApproval ? resolveLocalizedDisplayText(intent?.display?.approve) : ''
      const localizedAlwaysHint = isCuaApproval ? resolveLocalizedDisplayText(intent?.display?.always) : ''
      const localizedRejectHint = isCuaApproval ? resolveLocalizedDisplayText(intent?.display?.reject) : ''

      let options = Array.isArray(q.options)
        ? q.options
          .map(o => {
            if (typeof o === 'string') return { label: o.trim(), description: '' }
            if (!o || typeof o !== 'object') return null
            const label = String(o.label || o.title || '').trim()
            if (!label) return null
            let description = String(o.description || o.desc || '').trim()
            if (isCuaApproval && !description) {
              if (approveVal && label === approveVal) {
                description = localizedApproveHint && localizedApproveHint !== label
                  ? localizedApproveHint
                  : '允许本次/本会话操作'
              } else if (remApproveVal && label === remApproveVal) {
                description = localizedAlwaysHint && localizedAlwaysHint !== label
                  ? localizedAlwaysHint
                  : (subjectName ? `记住选择，以后自动允许 ${subjectName}` : '记住选择，以后自动允许此应用')
              } else if (rejectVal && label === rejectVal) {
                description = localizedRejectHint && localizedRejectHint !== label
                  ? localizedRejectHint
                  : '拒绝本次操作'
              } else if (remRejectVal && label === remRejectVal) {
                description = '记住选择，以后自动拒绝此应用'
              }
            }
            return { label, description }
          })
          .filter(Boolean)
        : []

      if (isCuaApproval) {
        const seenLabels = new Set(options.map(o => o.label))
        const ensureOpt = (val, desc) => {
          if (!val || seenLabels.has(val)) return
          seenLabels.add(val)
          options.push({ label: val, description: desc })
        }
        ensureOpt(
          approveVal,
          localizedApproveHint && localizedApproveHint !== approveVal ? localizedApproveHint : '允许本次/本会话操作',
        )
        ensureOpt(
          remApproveVal,
          localizedAlwaysHint && localizedAlwaysHint !== remApproveVal
            ? localizedAlwaysHint
            : (subjectName ? `记住选择，以后自动允许 ${subjectName}` : '记住选择，以后自动允许此应用'),
        )
        ensureOpt(
          rejectVal,
          localizedRejectHint && localizedRejectHint !== rejectVal ? localizedRejectHint : '拒绝本次操作',
        )
        ensureOpt(remRejectVal, '记住选择，以后自动拒绝此应用')
      }

      return {
        id,
        header,
        question,
        ...(detail ? { detail } : {}),
        multiSelect,
        options,
        ...(isCuaApproval
          ? {
            intentKind: 'approval',
            allowCustom: false,
            ...(subjectName ? { subjectName } : {}),
            ...(approveVal ? { approveValue: approveVal } : {}),
            ...(rejectVal ? { rejectValue: rejectVal } : {}),
            ...(remApproveVal ? { rememberApproveValue: remApproveVal } : {}),
            ...(remRejectVal ? { rememberRejectValue: remRejectVal } : {}),
          }
          : {}),
      }
    })
    .filter(Boolean)
}

export function formatUserQuestionReplyText(rawText) {
  const clean = String(rawText ?? '').trim()
  if (!clean) return ''
  try {
    const parsed = JSON.parse(clean)
    if (
      parsed &&
      (parsed.kind === 'answer_to_pending_question' || Array.isArray(parsed.answers))
    ) {
      const qMap = new Map()
      if (Array.isArray(parsed.questions)) {
        for (const q of parsed.questions) {
          if (q?.id) qMap.set(String(q.id), q.header || q.question || q.id)
        }
      }
      const parts = []
      for (const ans of parsed.answers || []) {
        if (!ans || typeof ans !== 'object') continue
        const selected = Array.isArray(ans.selected) ? ans.selected.filter(Boolean) : []
        const custom = String(ans.custom || '').trim()
        const val = [...selected, ...(custom ? [custom] : [])].join('、')
        if (!val) continue
        const label = qMap.get(String(ans.id || ''))
        parts.push(label && (parsed.answers || []).length > 1 ? `[${label}] ${val}` : val)
      }
      if (parts.length > 0) {
        return `✅ 已选择：${parts.join('；')}`
      }
    }
  } catch {
    // not JSON, return as-is
  }
  return clean
}

function extractRawPendingDshInteraction(lines = []) {
  const questionsByCallId = new Map()
  const approvalsById = new Map()

  const recordQuestionToolCall = (toolName, callId, rawArgs, time = 0, state = 'open') => {
    if (!callId) return
    let parsedArgs = rawArgs
    if (typeof rawArgs === 'string') {
      try {
        parsedArgs = JSON.parse(rawArgs)
      } catch {
        parsedArgs = null
      }
    }
    if (toolName === 'ask_user_question' && parsedArgs && typeof parsedArgs === 'object') {
      const questions = normalizeUserQuestionsList(parsedArgs.questions)
      if (questions.length > 0) {
        questionsByCallId.set(callId, {
          kind: 'question',
          toolName: 'ask_user_question',
          callId,
          questions,
          state,
          time,
        })
      }
    } else if (toolName === 'exit_plan_mode') {
      const plan = String(parsedArgs?.plan || '').trim()
      const questions = [
        {
          id: 'plan-review',
          header: 'Plan review',
          question: 'Approve this plan and leave plan mode?',
          ...(plan ? { detail: plan } : {}),
          multiSelect: false,
          options: [
            {
              label: 'Approve',
              description: 'Leave plan mode; the plan is carried out from the next step.',
            },
            {
              label: 'Keep planning',
              description: 'Stay in plan mode; feedback goes back to the model.',
            },
          ],
        },
      ]
      questionsByCallId.set(callId, {
        kind: 'question',
        toolName: 'exit_plan_mode',
        callId,
        questions,
        state,
        time,
      })
    }
  }

  const contentHasPendingFlag = content => {
    const outText =
      typeof content === 'string'
        ? content.trim()
        : (Array.isArray(content) ? content : [])
          .filter(b => b?.type === 'text' && typeof b.text === 'string')
          .map(b => b.text)
          .join('\n')
          .trim()
    if (!outText) return false
    try {
      const parsedOut = JSON.parse(outText)
      return Boolean(parsedOut && parsedOut.pending === true)
    } catch {
      return false
    }
  }

  for (const e of lines) {
    if (!e || typeof e !== 'object') continue
    const toolCallName = e.data?.name || e.data?.toolName
    if (e.type === 'tool/call' && toolCallName) {
      const toolName = String(toolCallName)
      const callId = String(e.data.callId || e.data.id || '').trim()
      recordQuestionToolCall(toolName, callId, e.data.arguments ?? e.data.input ?? e.data.args, e.time || 0, 'open')
    } else if (e.type === 'tool/ptc-dispatch-start' && toolCallName) {
      const toolName = String(toolCallName)
      const subCallId = String(e.data.subCallId || e.data.callId || '').trim()
      recordQuestionToolCall(toolName, subCallId, e.data.arguments ?? e.data.input ?? e.data.args, e.time || 0, 'open')
    } else if (e.type === 'tool/ptc-dispatch' && toolCallName) {
      const toolName = String(toolCallName)
      const subCallId = String(e.data.subCallId || e.data.callId || '').trim()
      if (!subCallId) continue
      const isPendingPtc = !e.data.isError && contentHasPendingFlag(e.data.content)
      if (isPendingPtc && toolName === 'ask_user_question') {
        const existing = questionsByCallId.get(subCallId)
        if (existing) {
          existing.state = 'continued'
          if (e.time) existing.time = e.time
        } else {
          recordQuestionToolCall(toolName, subCallId, e.data.arguments ?? e.data.input ?? e.data.args, e.time || 0, 'continued')
        }
      } else {
        questionsByCallId.delete(subCallId)
      }
    } else if (e.type === 'tool/result') {
      const msg = e.data?.message || e.data || {}
      const cid = String(msg?.source?.callId || e.data?.callId || msg?.toolCallId || '').trim()
      if (!cid) continue
      for (const [appId, app] of approvalsById.entries()) {
        if (app.callId === cid) approvalsById.delete(appId)
      }
      const qEntry = questionsByCallId.get(cid)
      if (!qEntry) continue
      let isContinued =
        e.data?.error?.code === 'TOOL_OUTCOME_UNKNOWN' ||
        e.data?.outcome === 'TOOL_OUTCOME_UNKNOWN'
      if (!isContinued) {
        isContinued = contentHasPendingFlag(msg?.content)
      }
      if (isContinued && qEntry.toolName === 'ask_user_question') {
        qEntry.state = 'continued'
      } else {
        questionsByCallId.delete(cid)
      }
    } else if (e.type === 'approval/asked' && e.data?.id) {
      const appId = String(e.data.id).trim()
      const rawReason = e.data.reason
      const reasonStr =
        typeof rawReason === 'string'
          ? rawReason
          : rawReason?.zh || rawReason?.en || rawReason?.reason || rawReason?.message || ''
      approvalsById.set(appId, {
        kind: 'approval',
        approvalId: appId,
        toolName: String(e.data.toolName || 'tool'),
        callId: String(e.data.callId || ''),
        reason: String(reasonStr || '请求执行权限').trim(),
        time: e.time || 0,
      })
    } else if (e.type === 'approval/decided' && e.data?.id) {
      approvalsById.delete(String(e.data.id).trim())
    } else if (e.type === 'turn/end' || e.type === 'turn/error' || e.type === 'agent/error') {
      approvalsById.clear()
    } else if (e.type === 'user/message') {
      const srcKind = e.data?.source?.kind
      if (srcKind === 'user-question-reply') {
        const replyCallId = String(e.data?.source?.callId || '').trim()
        if (replyCallId) {
          questionsByCallId.delete(replyCallId)
        } else {
          questionsByCallId.clear()
        }
      } else if (!srcKind || srcKind === 'user') {
        const blocks = Array.isArray(e.data?.content) ? e.data.content : []
        const txt =
          typeof e.data?.content === 'string'
            ? e.data.content.trim()
            : blocks
              .filter(b => b?.type === 'text' && typeof b.text === 'string')
              .map(b => b.text)
              .join('\n')
              .trim()
        if (txt && !isSystemInjectedUserText(txt)) {
          // Close blocking `open` questions and approvals on any new user turn;
          // allow 1 side-chat user turn for `continued` timed questions, then auto-expire
          // on >=2 subsequent ordinary user turns so answered-in-chat questions never stick forever.
          for (const [cid, qItem] of questionsByCallId.entries()) {
            if (qItem.state !== 'continued') {
              questionsByCallId.delete(cid)
            } else {
              qItem.subsequentUserTurns = (qItem.subsequentUserTurns || 0) + 1
              if (qItem.subsequentUserTurns >= 2) {
                questionsByCallId.delete(cid)
              }
            }
          }
          approvalsById.clear()
        }
      }
    }
  }

  const latestQuestion = [...questionsByCallId.values()].at(-1) || null
  const latestApproval = [...approvalsById.values()].at(-1) || null
  return { latestQuestion, latestApproval }
}

function materializePendingDshInteraction(
  rawPending,
  { sessionId = '', title = '', project = '', cwd = '', hasLock = false, ageMs = 0, now = Date.now() } = {},
) {
  if (!rawPending) return null
  const cleanSid = String(sessionId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'SESS'
  const q = rawPending.latestQuestion
  const app = rawPending.latestApproval

  let freshQuestion = null
  if (q) {
    const qAgeMs =
      Number(q.time) > 1_000_000_000_000
        ? Math.max(ageMs, Math.max(0, now - Number(q.time)))
        : ageMs
    const isFreshContinued = q.state === 'continued' && qAgeMs <= 24 * 60 * 60_000
    const isFreshOpen = q.state === 'open' && (hasLock || qAgeMs <= 4 * 60 * 60_000)
    if (isFreshContinued || isFreshOpen) {
      freshQuestion = q
    }
  }

  let freshApproval = null
  if (app) {
    const appAgeMs =
      Number(app.time) > 1_000_000_000_000
        ? Math.max(ageMs, Math.max(0, now - Number(app.time)))
        : ageMs
    // NOTE: On macOS/Linux DSH uses flock(2) and never deletes `session.lock` on exit,
    // while on Windows DSH uses a named semaphore and never creates `session.lock` at all.
    // Therefore use a uniform cross-platform 60-minute disk-fallback window regardless of `hasLock`
    // (live Desktop Bridge / ACP / Headless IPC entries independently track 24h TTL + PID liveness).
    const isFreshApp = appAgeMs <= 60 * 60_000
    if (isFreshApp) {
      freshApproval = app
    }
  }

  // An active blocking `approval/asked` MUST NEVER be hidden behind a historical non-blocking `continued`
  // question (or an older question); only let a strictly newer `open` blocking question take precedence.
  const preferApproval = Boolean(
    freshApproval &&
      (!freshQuestion ||
        freshQuestion.state === 'continued' ||
        Number(freshApproval.time || 0) >= Number(freshQuestion.time || 0)),
  )

  if (preferApproval && freshApproval) {
    const cleanAid = String(freshApproval.approvalId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'APPR'
    return {
      code: `DSHA-${cleanSid}-${cleanAid}`,
      kind: 'approval',
      harness: 'dsh',
      agentId: sessionId,
      title: title || freshApproval.toolName,
      project,
      cwd,
      toolName: freshApproval.toolName,
      callId: freshApproval.callId,
      approvalId: freshApproval.approvalId,
      promptTitle: `等待你确认工具调用：${freshApproval.toolName}`,
      reason: cleanForChat(freshApproval.reason || '请求执行权限', 400),
      createdAt: freshApproval.time || Date.now(),
    }
  }

  if (freshQuestion) {
    const cleanCid = String(freshQuestion.callId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'CALL'
    const firstQ = freshQuestion.questions[0]
    const promptTitle =
      freshQuestion.toolName === 'exit_plan_mode'
        ? '📋 计划审批：是否批准该方案并退出计划模式？'
        : firstQ?.question || '请做出选择以继续'
    const reason = freshQuestion.questions
      .map(
        item =>
          `${item.header ? `[${item.header}] ` : ''}${item.question}${item.options?.length ? ` (${item.options.map(o => o.label).join(' / ')})` : ''
          }`,
      )
      .join('；')
    return {
      code: `DSHQ-${cleanSid}-${cleanCid}`,
      kind: 'question',
      harness: 'dsh',
      agentId: sessionId,
      title: title || '等待你做出选择',
      project,
      cwd,
      toolName: freshQuestion.toolName,
      callId: freshQuestion.callId,
      questionState: freshQuestion.state,
      promptTitle,
      reason: cleanForChat(reason, 400),
      questions: freshQuestion.questions,
      createdAt: freshQuestion.time || Date.now(),
    }
  }
  return null
}

export function extractPendingDshInteractionFromEvents(lines = [], meta = {}) {
  const raw = extractRawPendingDshInteraction(lines)
  return materializePendingDshInteraction(raw, meta)
}

export async function atomicWriteJsonFile(file, payload, { renameImpl = rename } = {}) {
  await mkdir(dirname(file), { recursive: true })
  const serialized = JSON.stringify(payload, null, 2)
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  await writeFile(tmp, serialized, { mode: 0o600 })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await renameImpl(tmp, file)
      return
    } catch (err) {
      const transientLock = err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')
      if (!transientLock) {
        await rm(tmp, { force: true }).catch(() => {})
        throw err
      }
      if (attempt < 4) {
        await new Promise(r => setTimeout(r, 15 * (attempt + 1)))
      } else {
        // Windows fallback when another polling process momentarily holds a read handle on `file`
        await writeFile(file, serialized, { mode: 0o600 })
        await rm(tmp, { force: true }).catch(() => {})
        return
      }
    }
  }
}

function isLocalPidDead(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1) return false
  try {
    process.kill(n, 0)
    return false
  } catch (err) {
    return err?.code === 'ESRCH'
  }
}

export async function readPendingDshInteractions(dshHome) {
  if (!dshHome) return []
  try {
    const file = join(resolve(dshHome), 'pending-interactions.json')
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const now = Date.now()
    const list = Array.isArray(raw?.items) ? raw.items : []
    return list.filter(item => {
      if (!item) return false
      if (item.expiresAt && item.expiresAt <= now) return false
      if (item.pid && isLocalPidDead(item.pid)) return false
      return true
    })
  } catch {
    return []
  }
}

export async function upsertPendingDshInteraction(dshHome, entry) {
  if (!dshHome || !entry?.code) return
  try {
    const file = join(resolve(dshHome), 'pending-interactions.json')
    const existing = await readPendingDshInteractions(dshHome)
    const filtered = existing.filter(
      item =>
        item.code !== entry.code &&
        !(entry.callId && item.callId === entry.callId && item.agentId === entry.agentId),
    )
    filtered.push({ pid: process.pid, ...entry })
    await atomicWriteJsonFile(file, { updatedAt: Date.now(), items: filtered })
  } catch { }
}

export async function removePendingDshInteraction(dshHome, { code = '', callId = '', agentId = '' } = {}) {
  if (!dshHome) return
  try {
    const file = join(resolve(dshHome), 'pending-interactions.json')
    const existing = await readPendingDshInteractions(dshHome)
    const cleanCode = String(code || '').trim().toUpperCase()
    const filtered = existing.filter(item => {
      if (cleanCode && String(item.code || '').toUpperCase() === cleanCode) return false
      if (callId && item.callId === callId && (!agentId || item.agentId === agentId)) return false
      if (!cleanCode && !callId && agentId && item.agentId === agentId) return false
      return true
    })
    if (filtered.length !== existing.length) {
      await atomicWriteJsonFile(file, { updatedAt: Date.now(), items: filtered })
    }
  } catch { }
}

export async function readPendingDshInteractionResponses(dshHome) {
  if (!dshHome) return []
  try {
    const file = join(resolve(dshHome), 'pending-interaction-responses.json')
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const now = Date.now()
    const list = Array.isArray(raw?.items) ? raw.items : []
    return list.filter(item => item && now - (item.at || 0) <= 60_000)
  } catch {
    return []
  }
}

export async function writePendingDshInteractionResponse(dshHome, respEntry) {
  if (!dshHome || !respEntry) return
  try {
    const file = join(resolve(dshHome), 'pending-interaction-responses.json')
    const existing = await readPendingDshInteractionResponses(dshHome)
    const cleanCode = String(respEntry.code || '').trim().toUpperCase()
    const filtered = existing.filter(
      item =>
        !(cleanCode && String(item.code || '').toUpperCase() === cleanCode) &&
        !(respEntry.callId && item.callId === respEntry.callId && item.agentId === respEntry.agentId),
    )
    filtered.push({
      ...respEntry,
      code: cleanCode,
      at: Date.now(),
    })
    await atomicWriteJsonFile(file, { updatedAt: Date.now(), items: filtered })
  } catch { }
}

export async function consumePendingDshInteractionResponse(
  dshHome,
  { code = '', callId = '', agentId = '', toolName = '', consumerEngine = '' } = {},
) {
  if (!dshHome) return null
  try {
    const file = join(resolve(dshHome), 'pending-interaction-responses.json')
    const existing = await readPendingDshInteractionResponses(dshHome)
    const cleanCode = String(code || '').trim().toUpperCase()
    const cleanTool = String(toolName || '').trim().toLowerCase()
    const cleanConsumer = String(consumerEngine || '').trim()
    let matched = null
    const remaining = []
    for (const item of existing) {
      const itemCodeUpper = String(item?.code || '').trim().toUpperCase()
      const itemTargetEngine = String(item?.targetEngine || '').trim()
      if (cleanConsumer && itemTargetEngine && itemTargetEngine !== cleanConsumer) {
        remaining.push(item)
        continue
      }
      if (
        cleanConsumer === 'dsh-desktop-bridge' &&
        (itemCodeUpper.startsWith('DSHACP-') || itemCodeUpper.startsWith('DSHHL-'))
      ) {
        remaining.push(item)
        continue
      }
      const codeMatch = cleanCode && itemCodeUpper === cleanCode
      const callMatch =
        Boolean(callId && item.callId && item.callId === callId) &&
        (!agentId || !item.agentId || item.agentId === agentId)
      const toolFallbackMatch =
        Boolean(agentId && item.agentId === agentId) &&
        Boolean(cleanTool && item.toolName && String(item.toolName).trim().toLowerCase() === cleanTool) &&
        !Array.isArray(item.answers)
      const agentFallbackMatch =
        !cleanCode && !callId && Boolean(agentId && item.agentId === agentId)
      if (!matched && (codeMatch || callMatch || toolFallbackMatch || agentFallbackMatch)) {
        matched = item
      } else {
        remaining.push(item)
      }
    }
    if (matched) {
      await atomicWriteJsonFile(file, { updatedAt: Date.now(), items: remaining })
    }
    return matched
  } catch {
    return null
  }
}

export async function readPendingDshInteractionAcks(dshHome) {
  if (!dshHome) return []
  try {
    const file = join(resolve(dshHome), 'pending-interaction-acks.json')
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const now = Date.now()
    const list = Array.isArray(raw?.items) ? raw.items : []
    return list.filter(item => item && now - (item.at || 0) <= 60_000)
  } catch {
    return []
  }
}

export async function writePendingDshInteractionAck(dshHome, ackEntry) {
  if (!dshHome || !ackEntry) return
  try {
    const file = join(resolve(dshHome), 'pending-interaction-acks.json')
    const existing = await readPendingDshInteractionAcks(dshHome)
    const cleanCode = String(ackEntry.code || '').trim().toUpperCase()
    const cleanBridgeCode = String(ackEntry.bridgeCode || '').trim().toUpperCase()
    const filtered = existing.filter(
      item =>
        !(cleanCode && String(item.code || '').toUpperCase() === cleanCode) &&
        !(ackEntry.callId && item.callId === ackEntry.callId && item.agentId === ackEntry.agentId),
    )
    filtered.push({
      ...ackEntry,
      code: cleanCode,
      ...(cleanBridgeCode ? { bridgeCode: cleanBridgeCode } : {}),
      at: Date.now(),
    })
    await atomicWriteJsonFile(file, { updatedAt: Date.now(), items: filtered.slice(-40) })
  } catch { }
}

export async function findPendingDshInteractionAck(
  dshHome,
  { code = '', callId = '', agentId = '', since = 0 } = {},
) {
  if (!dshHome) return null
  const items = await readPendingDshInteractionAcks(dshHome)
  const cleanCode = String(code || '').trim().toUpperCase()
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (!item || (since > 0 && (item.at || 0) < since)) continue
    const codeMatch =
      cleanCode &&
      (String(item.code || '').toUpperCase() === cleanCode ||
        String(item.bridgeCode || '').toUpperCase() === cleanCode)
    const callMatch =
      Boolean(callId && item.callId && item.callId === callId) &&
      (!agentId || !item.agentId || item.agentId === agentId)
    if (codeMatch || callMatch) return item
  }
  return null
}

export async function writeDesktopBridgeHeartbeat(
  dshHome,
  { pid = process.pid, mode = 'desktop-bridge', startedAt = Date.now(), version = '' } = {},
) {
  if (!dshHome) return
  try {
    const file = join(resolve(dshHome), 'desktop-bridge-heartbeat.json')
    await mkdir(resolve(dshHome), { recursive: true })
    await writeFile(
      file,
      JSON.stringify({ pid, mode, startedAt, updatedAt: Date.now(), version }, null, 2),
      { mode: 0o600 },
    )
  } catch { }
}

export async function clearDesktopBridgeHeartbeat(dshHome, pid = process.pid) {
  if (!dshHome) return
  try {
    const file = join(resolve(dshHome), 'desktop-bridge-heartbeat.json')
    const raw = JSON.parse(await readFile(file, 'utf8'))
    if (!raw || Number(raw.pid) === Number(pid)) {
      await rm(file, { force: true })
    }
  } catch { }
}

export async function readDesktopBridgeStatus(dshHome, { now = Date.now(), maxAgeMs = 15_000 } = {}) {
  if (!dshHome) return { active: false, pid: 0, mode: '', updatedAt: 0, ageMs: Infinity }
  try {
    const file = join(resolve(dshHome), 'desktop-bridge-heartbeat.json')
    const raw = JSON.parse(await readFile(file, 'utf8'))
    const pid = Number(raw?.pid || 0)
    const updatedAt = Number(raw?.updatedAt || 0)
    const ageMs = updatedAt > 0 ? Math.max(0, now - updatedAt) : Infinity
    let pidAlive = false
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0)
        pidAlive = true
      } catch (err) {
        pidAlive = Boolean(err && err.code === 'EPERM')
      }
    }
    return {
      active: pidAlive && ageMs <= maxAgeMs,
      pid,
      mode: String(raw?.mode || ''),
      updatedAt,
      ageMs,
    }
  } catch {
    return { active: false, pid: 0, mode: '', updatedAt: 0, ageMs: Infinity }
  }
}


/**
 * Extract a concise, redacted, user-friendly error message from a DSH v4 error event
 * (`turn/end` with `reason.kind === 'error'`, `turn/error`, or `agent/error`).
 */
export function extractDshTurnErrorDetail(event) {
  if (!event || typeof event !== 'object') return ''
  const evType = String(event.type || '')
  let errObj = null
  if (evType === 'turn/end') {
    const reason = event.data?.reason
    if (!reason || reason.kind !== 'error') return ''
    errObj = reason.error || reason
  } else if (evType === 'turn/error' || evType === 'agent/error' || evType === 'error') {
    errObj = event.data?.error || event.error || event.data
  } else {
    return ''
  }
  if (!errObj) return ''

  const status = Number(errObj?.status || errObj?.statusCode || 0)
  const code = String(errObj?.code || '').trim()
  const rawMsg = typeof errObj === 'string'
    ? errObj
    : String(errObj?.message || errObj?.detail || errObj?.reason || '').trim()
  const cleanMsg = cleanForChat(redactText(rawMsg), 360)
  if (!cleanMsg && !status && !code) return ''

  const hay = `${code} ${cleanMsg}`.toLowerCase()
  let category = '执行中断'
  if (status === 401 || status === 403 || /\bauth\b|api key|unauthorized|invalid_api_key|authentication/i.test(hay)) {
    category = status ? `模型认证失败（HTTP ${status}）` : '模型认证失败'
  } else if (status === 402 || /insufficient|balance|quota|billing|payment|余额|欠费/i.test(hay)) {
    category = status ? `模型余额或额度不足（HTTP ${status}）` : '模型余额或额度不足'
  } else if (status === 404 || /model.*not.*found|does not exist|endpoint.*not.*found/i.test(hay)) {
    category = status ? `模型或接口不可用（HTTP ${status}）` : '模型或接口不可用'
  } else if (status === 429 || /rate.?limit|too many requests|限流/i.test(hay)) {
    category = status ? `请求频率超限（HTTP ${status}）` : '请求频率超限'
  } else if (status >= 500) {
    category = `模型服务异常（HTTP ${status}）`
  } else if (/econn|etimedout|enotfound|fetch failed|network|socket|tls|proxy|断网|timeout/i.test(hay)) {
    category = '网络连接异常'
  } else if (status > 0) {
    category = `执行中断（HTTP ${status}）`
  } else if (code) {
    category = `执行中断（${code}）`
  }

  return cleanMsg ? `⚠️ ${category}：${cleanMsg}` : `⚠️ ${category}`
}

export async function loadDiskSessionsFromDshHome(
  dshHome,
  {
    maxSessions = 25,
    importantExempt = false,
    maxInactiveDays = 0,
    now = Date.now(),
    maxMessages = 14,
    includeArchived = false,
    syncWorkspaceStorage = true,
  } = {},
) {
  if (!dshHome) return []
  const sessionsRoot = join(resolve(dshHome), 'sessions')
  const wsStorage = await readDshWorkspaceStorage(dshHome)
  const archivedSet = includeArchived ? new Set() : wsStorage.archivedSet
  let customTitles = {}
  try {
    customTitles = JSON.parse(await readFile(join(resolve(dshHome), 'session-titles.json'), 'utf8'))
  } catch {
    customTitles = {}
  }
  let projDirs = []
  try {
    projDirs = await readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    return []
  }

  // Stat all non-archived sessions first, sort by recency (preserving pinned), and cap BEFORE zstd decompression
  // so >40 historical sessions never thrash `dshSessionParseCache` to 0% hit rate.
  const rawCandidates = []
  await Promise.all(
    projDirs
      .filter(p => p.isDirectory())
      .map(async projEntry => {
        const projPath = join(sessionsRoot, projEntry.name)
        let sessDirs = []
        try {
          sessDirs = await readdir(projPath, { withFileTypes: true })
        } catch {
          return
        }
        await Promise.all(
          sessDirs
            .filter(s => s.isDirectory() && !archivedSet.has(s.name))
            .map(async sessEntry => {
              const zstdPath = join(projPath, sessEntry.name, 'session.v4.jsonl.zstd')
              try {
                const fileStat = await stat(zstdPath)
                if (fileStat.isFile() && fileStat.size >= 100) {
                  rawCandidates.push({
                    projPath,
                    sessEntry,
                    zstdPath,
                    fileStat,
                    isPinned: Boolean(wsStorage.pinnedSet?.has(sessEntry.name)),
                  })
                }
              } catch {}
            }),
        )
      }),
  )

  rawCandidates.sort((a, b) => (Number(b.isPinned) - Number(a.isPinned)) || (b.fileStat.mtimeMs - a.fileStat.mtimeMs))
  const pinnedCandCount = rawCandidates.reduce((acc, c) => acc + (c.isPinned ? 1 : 0), 0)
  const candidateBudget = Math.max((importantExempt ? pinnedCandCount + maxSessions : maxSessions) + 12, 36)
  const dshParseCacheCap = Math.max(64, candidateBudget + 16)
  const selectedCandidates = rawCandidates.slice(0, candidateBudget)

  const results = []
  for (const { projPath, sessEntry, zstdPath, fileStat } of selectedCandidates) {

      const customTitleForDir = readCustomTitleEntry(customTitles[sessEntry.name])
      const cachedKey = `${Math.round(fileStat.mtimeMs)}:${fileStat.size}:${customTitleForDir?.title || ''}:${customTitleForDir?.updatedAt || 0}`
      const cachedEntry = dshSessionParseCache.get(zstdPath)
      const cacheCoversRequested =
        !cachedEntry ||
        maxMessages <= (cachedEntry.cachedTailCap || 120) ||
        (cachedEntry.totalTranscriptCount || 0) <= (cachedEntry.tailTranscript?.length || 0)
      if (cachedEntry && cachedEntry.cachedKey === cachedKey && cachedEntry.session && cacheCoversRequested) {
        // Refresh LRU order on cache hit
        dshSessionParseCache.delete(zstdPath)
        dshSessionParseCache.set(zstdPath, cachedEntry)
        if (archivedSet.has(cachedEntry.session.id)) continue
        const customEntry = readCustomTitleEntry(customTitles[cachedEntry.session.id])
        const customOverride =
          customEntry && (!cachedEntry.nativeTitleTime || customEntry.updatedAt === 0 || customEntry.updatedAt >= cachedEntry.nativeTitleTime)
            ? customEntry.title
            : ''
        const tailTr = Array.isArray(cachedEntry.tailTranscript)
          ? cachedEntry.tailTranscript
          : Array.isArray(cachedEntry.fullTranscript)
            ? cachedEntry.fullTranscript
            : cachedEntry.session.transcript || []
        const totalTrCount = Math.max(Number(cachedEntry.totalTranscriptCount) || 0, tailTr.length)
        let hasLockNow = false
        try {
          await stat(join(projPath, sessEntry.name, 'session.lock'))
          hasLockNow = true
        } catch { }
        const ageNow = Date.now() - fileStat.mtimeMs
        const isActivelyRunningNow =
          hasLockNow && (ageNow <= 6000 || (ageNow <= 45000 && !cachedEntry.hasConcluded))
        const effTitleNow = customOverride || cachedEntry.session.title
        const pendingApprovalNow = materializePendingDshInteraction(
          cachedEntry.rawPendingInteraction,
          {
            sessionId: cachedEntry.session.id,
            title: effTitleNow,
            project: cachedEntry.session.project,
            cwd: cachedEntry.session.cwd,
            hasLock: hasLockNow,
            ageMs: ageNow,
          },
        )
        const hasErrNow = Boolean(cachedEntry.hasTurnError && !cachedEntry.hasConcluded)
        results.push({
          ...cachedEntry.session,
          ...(customOverride ? { title: customOverride } : {}),
          pinned: wsStorage.pinnedSet.has(cachedEntry.session.id),
          status: pendingApprovalNow ? 'approval' : isActivelyRunningNow ? 'running' : 'idle',
          isMidTurn: Boolean(pendingApprovalNow) || (!cachedEntry.hasConcluded && !hasErrNow),
          turnState: pendingApprovalNow
            ? 'approval'
            : isActivelyRunningNow
              ? 'running'
              : hasErrNow
                ? 'interrupted'
                : cachedEntry.hasConcluded
                  ? 'conclusion'
                  : 'idle',
          statusLabel: pendingApprovalNow
            ? pendingApprovalNow.kind === 'question'
              ? '⏳ 待你选择'
              : '⏳ 待你授权'
            : isActivelyRunningNow
              ? '🟢 运行中'
              : hasErrNow
                ? '⚠️ 执行中断'
                : cachedEntry.hasConcluded
                  ? '🔵 已出结论'
                  : '已完成',
          pendingApproval: pendingApprovalNow || null,
          messageCount: totalTrCount,
          totalTranscriptCount: totalTrCount,
          transcript: tailTr.slice(-maxMessages),
        })
        continue
      }

      try {
        const rawBuf = await readFile(zstdPath)
        const text = decompressMultiFrameZstd(rawBuf)
        if (!text) continue
        const lines = text
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(line => {
            try {
              return JSON.parse(line)
            } catch {
              return null
            }
          })
          .filter(Boolean)

        const header = lines.find(e => e.type === 'session') || {}
        if (header.origin === 'subagent') continue
        const headerId = String(header.id || sessEntry.name).trim()
        if (archivedSet.has(headerId)) continue
        const cwd = String(header.cwd || '').trim()
        const titles = lines.filter(e => e.type === 'session/title' && e.data?.title)
        const lastNativeTitleEvent = titles.at(-1) || null
        const title = String(lastNativeTitleEvent?.data?.title || '').trim()
        const nativeTitleTime = Number(lastNativeTitleEvent?.time || 0)

        // Map tool/result outputs by callId so tool/call records include real execution output (capped to avoid pinning megabytes in RAM)
        const toolResultsByCallId = new Map()
        for (const e of lines) {
          if (e.type === 'tool/result') {
            const msg = e.data?.message || {}
            const cid = String(msg?.source?.callId || e.data?.callId || msg?.toolCallId || '')
            if (!cid) continue
            const blocks = Array.isArray(msg?.content) ? msg.content : []
            const outText = blocks
              .filter(b => b?.type === 'text' && typeof b.text === 'string')
              .map(b => b.text)
              .join('\n')
              .trim()
            if (outText) toolResultsByCallId.set(cid, outText.slice(0, 4000))
          }
        }

        // Group tool/call events by turn+step so we can attach them to assistant messages
        const toolsByStep = new Map()
        for (const e of lines) {
          if (e.type === 'tool/call' && e.data?.name) {
            const key = `${e.data.turn ?? 0}:${e.data.step ?? 0}`
            const arr = toolsByStep.get(key) || []
            const callId = String(e.data.callId || e.data.id || '')
            arr.push(
              buildDshToolRecord(
                e.data.name,
                callId,
                e.data.arguments ?? e.data.input ?? e.data.args,
                toolResultsByCallId.get(callId) || '',
              ),
            )
            toolsByStep.set(key, arr)
          }
        }

        const rawTranscript = []
        let lastOutput = ''
        let lastConclusionText = ''
        let runningSummary = ''
        let sessionModel = ''
        let lastActivity = Math.round(fileStat.mtimeMs)
        let lastUserInputAt = 0
        let lastConclusionAt = 0
        let lastTurnError = null

        for (const e of lines) {
          if (e.time && e.time > lastActivity) lastActivity = e.time
          if (e.type === 'request/header' && e.data?.header?.config?.model) {
            const prov = String(e.data.header.config.provider || '').trim()
            const mod = String(e.data.header.config.model || '').trim()
            const eff = String(e.data.header.config.reasoningEffort || '').trim()
            if (mod) sessionModel = prov ? `${prov}::${mod}${eff ? `::${eff}` : ''}` : mod
          } else if (e.type === 'request/context' && e.data?.model && !sessionModel) {
            const prov = String(e.data.provider || '').trim()
            const mod = String(e.data.model || '').trim()
            if (mod) sessionModel = prov ? `${prov}::${mod}` : mod
          }
          if (e.type === 'user/message') {
            const srcKind = e.data?.source?.kind
            if (srcKind && srcKind !== 'user' && srcKind !== 'user-question-reply') continue
            const blocks = Array.isArray(e.data?.content) ? e.data.content : []
            const rawUserText = blocks
              .filter(b => b?.type === 'text' && typeof b.text === 'string')
              .map(b => redactText(b.text))
              .join('\n')
              .trim()
            const formattedUserText =
              srcKind === 'user-question-reply'
                ? formatUserQuestionReplyText(rawUserText)
                : rawUserText
            const userText = cleanForChat(formattedUserText, 48000)
            if (!userText || isSystemInjectedUserText(userText)) continue
            lastUserInputAt = e.time || lastActivity
            lastConclusionAt = 0
            lastTurnError = null
            runningSummary = '💭 正在思考与分析...'
            rawTranscript.push({
              index: rawTranscript.length,
              role: 'user',
              text: userText,
              thinking: '',
              tools: [],
              toolCalls: [],
              time: e.time || 0,
            })
          } else if (e.type === 'tool/call' || e.type === 'tool/result') {
            lastConclusionAt = 0
          } else if (e.type === 'assistant/message') {
            const blocks = Array.isArray(e.data?.message?.content) ? e.data.message.content : []
            const asstText = cleanForChat(
              blocks
                .filter(b => b?.type === 'text' && typeof b.text === 'string')
                .map(b => redactText(b.text))
                .join('\n')
                .trim(),
              48000,
            )
            const thinkingText = blocks
              .filter(b => (b?.type === 'reasoning' || b?.type === 'thinking') && typeof (b.text || b.thinking) === 'string')
              .map(b => redactText(b.text || b.thinking))
              .join('\n')
              .trim()
              .slice(0, 8000)
            const stepKey = `${e.data?.turn ?? 0}:${e.data?.step ?? 0}`
            const stepTools = [...(toolsByStep.get(stepKey) || [])]
            const seenStepToolIds = new Set(stepTools.map(t => t.id).filter(Boolean))
            for (const b of blocks) {
              if (b?.type === 'tool-call' || b?.type === 'tool_use' || b?.type === 'tool_call') {
                const cid = String(b.id || '')
                if (cid && seenStepToolIds.has(cid)) continue
                if (cid) seenStepToolIds.add(cid)
                stepTools.push(
                  buildDshToolRecord(
                    b.name || b.toolName || 'tool',
                    cid,
                    b.arguments ?? b.input,
                    toolResultsByCallId.get(cid) || '',
                  ),
                )
              }
            }
            if (!asstText && !thinkingText && stepTools.length === 0) continue
            if (asstText) lastOutput = asstText.slice(0, 600)
            if (stepTools.length > 0) {
              lastConclusionAt = 0
              runningSummary = `🔧 正在执行: ${stepTools.map(t => (t.summary ? `${t.name} (${t.summary})` : t.name)).join(' · ')}`.slice(0, 240)
            } else if (asstText) {
              lastConclusionAt = e.time || lastActivity
              lastConclusionText = asstText.slice(0, 600)
              lastTurnError = null
            } else if (thinkingText) {
              lastConclusionAt = 0
              runningSummary = `💭 正在思考: ${thinkingText.replace(/\s+/g, ' ').slice(0, 120)}`
            }
            rawTranscript.push({
              index: rawTranscript.length,
              role: 'assistant',
              text: asstText,
              thinking: thinkingText,
              tools: stepTools,
              time: e.time || 0,
            })
          } else if (e.type === 'turn/end' || e.type === 'turn/error' || e.type === 'agent/error' || e.type === 'error') {
            const errDetail = extractDshTurnErrorDetail(e)
            if (errDetail) {
              const errTime = e.time || lastActivity
              lastTurnError = { text: errDetail, time: errTime }
              lastConclusionAt = 0
              lastOutput = errDetail.slice(0, 600)
              runningSummary = errDetail.slice(0, 240)
              rawTranscript.push({
                index: rawTranscript.length,
                role: 'assistant',
                text: errDetail,
                isErrorNotice: true,
                isToolStepOnly: false,
                waitingForInput: false,
                thinking: '',
                tools: [],
                time: errTime,
              })
            }
          }
        }

        const transcript = mergeTurnAssistantMessages(rawTranscript)

        // Skip completely empty sessions with no user messages
        if (transcript.length === 0) continue

        const id = header.id || sessEntry.name
        const shortId = id.startsWith('session-') ? id.slice(8, 16) : id.slice(0, 8)
        const projectParts = cwd.split('/').filter(Boolean)
        const rawProj = projectParts.at(-1) || '默认项目'
        const project = rawProj === 'default-workspace' ? '默认工作区' : rawProj
        const hasConcluded = lastConclusionAt > 0 && lastConclusionAt >= lastUserInputAt
        const hasTurnError = Boolean(lastTurnError && !hasConcluded)
        let hasLock = false
        try {
          await stat(join(projPath, sessEntry.name, 'session.lock'))
          hasLock = true
        } catch { }
        const ageMs = Date.now() - fileStat.mtimeMs
        const isActivelyRunning =
          hasLock && (ageMs <= 6000 || (ageMs <= 45000 && !hasConcluded && !hasTurnError))
        const customEntry = readCustomTitleEntry(customTitles[id])
        const useCustomTitle = Boolean(
          customEntry?.title && (!title || !nativeTitleTime || customEntry.updatedAt === 0 || customEntry.updatedAt >= nativeTitleTime),
        )
        const effTitle = (useCustomTitle ? customEntry.title : title) || transcript[0]?.text?.slice(0, 36) || '历史会话'
        const rawPendingInteraction = extractRawPendingDshInteraction(lines)
        const pendingApproval = materializePendingDshInteraction(rawPendingInteraction, {
          sessionId: id,
          title: effTitle,
          project,
          cwd,
          hasLock,
          ageMs,
        })

        const sessionObj = {
          id,
          shortId,
          harness: 'dsh',
          harnessLabel: 'DeepSeek Harness',
          ...(sessionModel ? { model: sessionModel } : {}),
          title: effTitle,
          pinned: wsStorage.pinnedSet.has(id),
          status: pendingApproval ? 'approval' : isActivelyRunning ? 'running' : 'idle',
          isMidTurn: Boolean(pendingApproval) || (!hasConcluded && !hasTurnError),
          turnState: pendingApproval
            ? 'approval'
            : isActivelyRunning
              ? 'running'
              : hasTurnError
                ? 'interrupted'
                : hasConcluded
                  ? 'conclusion'
                  : 'idle',
          statusLabel: pendingApproval
            ? pendingApproval.kind === 'question'
              ? '⏳ 待你选择'
              : '⏳ 待你授权'
            : isActivelyRunning
              ? '🟢 运行中'
              : hasTurnError
                ? '⚠️ 执行中断'
                : hasConcluded
                  ? '🔵 已出结论'
                  : '已完成',
          pendingApproval: pendingApproval || null,
          project,
          cwd,
          lastActivity,
          updatedAt: lastActivity,
          lastConclusionAt,
          ...(hasTurnError ? { lastInterruptedAt: lastTurnError.time || lastActivity, lastError: lastTurnError.text } : {}),
          lastOutput: hasTurnError ? lastTurnError.text : (lastConclusionText || lastOutput),
          runningSummary: runningSummary || lastOutput,
          queuedSteers: [],
          messageCount: transcript.length,
          totalTranscriptCount: transcript.length,
          transcript: transcript.slice(-maxMessages),
        }
        const cachedTailCap = Math.max(120, maxMessages)
        dshSessionParseCache.set(zstdPath, {
          cachedKey,
          hasConcluded,
          hasTurnError,
          nativeTitleTime,
          rawPendingInteraction,
          cachedTailCap,
          totalTranscriptCount: transcript.length,
          tailTranscript: transcript.slice(-cachedTailCap),
          session: sessionObj,
        })
        while (dshSessionParseCache.size > dshParseCacheCap) {
          const oldestKey = dshSessionParseCache.keys().next().value
          if (!oldestKey) break
          dshSessionParseCache.delete(oldestKey)
        }
        results.push({ ...sessionObj })
      } catch {
        // ignore unreadable session file
      }
  }

  results.sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0))
  if (syncWorkspaceStorage && results.length > 0) {
    const syncSig = `${resolve(dshHome)}:${results.map(r => `${r.id}:${r.cwd || ''}:${r.title || ''}`).join('|')}`
    if (lastSyncedDshStorageSig !== syncSig) {
      try {
        await syncDshWorkspaceStorage(dshHome, results, wsStorage)
        lastSyncedDshStorageSig = syncSig
      } catch {
        // ignore storage sync errors
      }
    }
  }
  return capSessionsPreservingImportant(results, maxSessions, {
    importantExempt,
    maxInactiveDays,
    now,
    getSortKey: s => Number(s?.lastActivity || 0),
  })
}

let lastSyncedDshStorageSig = ''

export function invalidateDshSessionParseCache() {
  dshSessionParseCache.clear()
  lastSyncedDshStorageSig = ''
}

/**
 * Format battery remaining minutes into clear human-readable duration (never clock-like `HH:MM` such as `20:00`).
 */
export function formatBatteryDuration(totalMinutes) {
  const mins = Math.round(Number(totalMinutes))
  if (!Number.isFinite(mins) || mins <= 0 || mins >= 1200) return ''
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hours > 0 && remMins > 0) return `${hours} 小时 ${remMins} 分`
  if (hours > 0) return `${hours} 小时`
  return `${remMins} 分钟`
}

/**
 * Parse `H:MM` duration from `pmset -g batt`. Rejects `0:00`, `no estimate`, and macOS's
 * notorious `20:00` (1200-minute) saturated hard-cap ceiling.
 */
export function parsePmsetDurationMinutes(rawStr = '') {
  const clean = String(rawStr || '')
    .replace(/present:\s*(true|false)/gi, '')
    .replace(/remaining/gi, '')
    .trim()
  if (!clean || /^0:00$|^no estimate$|^\(no estimate\)$/i.test(clean)) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(clean)
  if (!m) return null
  const mins = Number(m[1]) * 60 + Number(m[2])
  if (!Number.isFinite(mins) || mins <= 0 || mins >= 1200) return null
  return mins
}

/**
 * Parse real hardware-gauge time-to-empty / time-to-full minutes from `ioreg -rw0 -f -c AppleSmartBattery`.
 * Ignores invalid SMBus sentinel values (`0`, `>= 1200`, `65535`).
 */
export function parseIoregSmartBatteryMinutes(rawText = '', { acPower = false } = {}) {
  const text = String(rawText || '')
  if (!text) return null
  const pickValid = key => {
    const re = new RegExp(`"${key}"\\s*=\\s*(\\d+)`, 'i')
    const m = re.exec(text)
    if (!m) return null
    const val = Number(m[1])
    if (!Number.isFinite(val) || val <= 0 || val >= 1200) return null
    return val
  }
  if (acPower) {
    return pickValid('AvgTimeToFull') ?? pickValid('TimeRemaining')
  }
  return pickValid('AvgTimeToEmpty') ?? pickValid('TimeRemaining')
}

/**
 * Parse macOS `pmset -g batt` output into structured battery & power source telemetry.
 * Optionally prefers real `AppleSmartBattery` hardware-gauge minutes over `pmset`'s slow 20:00-capped estimate.
 */
export function parsePmsetBatteryOutput(rawText = '', { smartBatteryMinutes = null } = {}) {
  const text = String(rawText || '')
  const acPower = /Now drawing from\s+'AC Power'/i.test(text)
  const battMatch = /InternalBattery[^\n\t]*\t\s*(\d+)%;\s*([^;]+);\s*([^;\n]+)/i.exec(text)
  if (battMatch) {
    const percent = Math.max(0, Math.min(100, Number(battMatch[1]) || 0))
    const stateRaw = String(battMatch[2] || '').trim().toLowerCase()
    const pmsetMins = parsePmsetDurationMinutes(battMatch[3])
    const hwMins = Number.isFinite(Number(smartBatteryMinutes)) && Number(smartBatteryMinutes) > 0 && Number(smartBatteryMinutes) < 1200
      ? Math.round(Number(smartBatteryMinutes))
      : null
    const effectiveMinutes = hwMins ?? pmsetMins
    const timeRemaining = effectiveMinutes ? formatBatteryDuration(effectiveMinutes) : ''
    const charging =
      acPower ||
      stateRaw === 'charging' ||
      stateRaw === 'charged' ||
      stateRaw === 'finishing charge'
    const lowBattery = !acPower && percent <= 20
    const icon = lowBattery ? '🪫' : acPower ? '🔋⚡' : '🔋'
    let label = ''
    if (acPower && (stateRaw === 'charged' || percent >= 99)) {
      label = `${percent}% · 电源供电`
    } else if (acPower) {
      label = `${percent}% · 充电中${timeRemaining ? ` (约 ${timeRemaining}充满)` : ''}`
    } else {
      label = `${percent}% · 电池放电${timeRemaining ? ` (约剩 ${timeRemaining})` : ''}`
    }
    return {
      hasBattery: true,
      acPower,
      percent,
      charging,
      state: stateRaw || (acPower ? 'charged' : 'discharging'),
      timeRemaining,
      timeRemainingMinutes: effectiveMinutes,
      lowBattery,
      icon,
      label,
      shortLabel: `${percent}%${acPower ? '⚡' : ''}`,
    }
  }
  return {
    hasBattery: false,
    acPower: true,
    percent: null,
    charging: true,
    state: 'ac-only',
    timeRemaining: '',
    timeRemainingMinutes: null,
    lowBattery: false,
    icon: '🔌',
    label: '台式机电源常供',
    shortLabel: '电源直供',
  }
}

let cachedSystemTelemetry = null
let cachedSystemTelemetryAt = 0
let cachedHwPortMap = null
let cachedHwPortMapAt = 0

/**
 * Collect real-time host power/battery & network interface/latency telemetry.
 * Cached for 15s (with instant RTT updates) so 1.5s heartbeats incur zero overhead.
 */
let telemetryRefreshPromise = null

export async function collectHostSystemTelemetry({
  lastRttMs = null,
  execImpl = execFileAsync,
  force = false,
  platform = execImpl !== execFileAsync ? 'darwin' : process.platform,
} = {}) {
  const now = Date.now()
  const rttMs = Number(lastRttMs) > 0 ? Math.round(Number(lastRttMs)) : null
  const isDefaultExec = execImpl === execFileAsync

  const decorateCached = base => {
    const net = base.network || {}
    const effectiveRtt = rttMs ?? net.rttMs ?? null
    const quality = !effectiveRtt
      ? 'good'
      : effectiveRtt <= 180
        ? 'excellent'
        : effectiveRtt <= 450
          ? 'good'
          : 'slow'
    const qualityLabel = quality === 'excellent' ? '极佳' : quality === 'good' ? '良好' : '较慢'
    return {
      ...base,
      network: {
        ...net,
        rttMs: effectiveRtt,
        quality,
        qualityLabel,
        label: `${net.kindLabel || '在线'}${net.localIp ? ` (${net.localIp})` : ''}${effectiveRtt ? ` · ${effectiveRtt}ms` : ''}`,
        shortLabel: `${net.kindLabel || '在线'}${effectiveRtt ? ` ${effectiveRtt}ms` : ''}`,
      },
      updatedAt: now,
    }
  }

  if (!force && cachedSystemTelemetry) {
    const age = now - cachedSystemTelemetryAt
    if (age < 30_000) {
      return decorateCached(cachedSystemTelemetry)
    }
    // Stale-while-revalidate on real host daemon so OS subprocesses never block tick() latency
    if (isDefaultExec && !telemetryRefreshPromise) {
      telemetryRefreshPromise = collectHostSystemTelemetry({
        lastRttMs: rttMs,
        execImpl,
        force: true,
        platform,
      })
        .catch(() => cachedSystemTelemetry)
        .finally(() => {
          telemetryRefreshPromise = null
        })
      return decorateCached(cachedSystemTelemetry)
    }
  }

  let power = {
    hasBattery: false,
    acPower: true,
    percent: null,
    charging: true,
    state: 'ac-only',
    timeRemaining: '',
    lowBattery: false,
    icon: '🔌',
    label: '电源直供',
    shortLabel: '电源直供',
  }
  let primaryIface = ''
  let localIp = ''
  let hasVpn = false

  const needsHwPortRefresh = platform === 'darwin' && (!cachedHwPortMap || now - cachedHwPortMapAt > 300_000)
  if (platform === 'darwin') {
    const [pmsetSettled, hwPortSettled, scutilSettled] = await Promise.allSettled([
      execImpl('/usr/bin/pmset', ['-g', 'batt'], { timeout: 1500 }),
      needsHwPortRefresh
        ? execImpl('/usr/sbin/networksetup', ['-listallhardwareports'], { timeout: 1500 })
        : Promise.resolve(null),
      execImpl('/usr/sbin/scutil', ['--nwi'], { timeout: 1200 }),
    ])
    if (pmsetSettled.status === 'fulfilled') {
      try {
        const res = pmsetSettled.value
        const stdout = typeof res === 'string' ? res : res?.stdout || ''
        const basePower = parsePmsetBatteryOutput(stdout)
        let smartBatteryMinutes = null
        const needsHwEstimate =
          basePower.hasBattery
          && !(basePower.acPower && (basePower.state === 'charged' || Number(basePower.percent) >= 99))
        if (needsHwEstimate) {
          try {
            const ioRes = await execImpl('/usr/sbin/ioreg', ['-rw0', '-f', '-c', 'AppleSmartBattery'], {
              timeout: 1200,
              maxBuffer: 2 * 1024 * 1024,
            })
            const ioOut = typeof ioRes === 'string' ? ioRes : ioRes?.stdout || ''
            smartBatteryMinutes = parseIoregSmartBatteryMinutes(ioOut, { acPower: basePower.acPower })
          } catch {
            // ignore ioreg errors and fall back to sanitized pmset estimate
          }
        }
        power = smartBatteryMinutes != null
          ? parsePmsetBatteryOutput(stdout, { smartBatteryMinutes })
          : basePower
      } catch {
        // keep default AC power
      }
    }
    if (needsHwPortRefresh) {
      const map = new Map()
      if (hwPortSettled.status === 'fulfilled' && hwPortSettled.value) {
        const out = typeof hwPortSettled.value === 'string' ? hwPortSettled.value : hwPortSettled.value?.stdout || ''
        const blocks = out.split(/\n\s*\n/)
        for (const blk of blocks) {
          const portMatch = /Hardware Port:\s*([^\n]+)/i.exec(blk)
          const devMatch = /Device:\s*([^\s\n]+)/i.exec(blk)
          if (portMatch && devMatch) {
            map.set(devMatch[1].trim(), portMatch[1].trim())
          }
        }
      }
      cachedHwPortMap = map
      cachedHwPortMapAt = now
    }
    if (scutilSettled.status === 'fulfilled' && scutilSettled.value) {
      const out = typeof scutilSettled.value === 'string' ? scutilSettled.value : scutilSettled.value?.stdout || ''
      const m = /^\s*([a-z0-9]+)\s*:\s*flags[^\n]*\n\s*address\s*:\s*([0-9.]+)/im.exec(out)
      if (m) {
        primaryIface = m[1].trim()
        localIp = m[2].trim()
      }
    }
  } else if (platform === 'linux') {
    try {
      let capStr = ''
      let statusStr = ''
      for (const batDir of ['BAT0', 'BAT1', 'battery']) {
        try {
          capStr = await readFile(`/sys/class/power_supply/${batDir}/capacity`, 'utf8')
          statusStr = await readFile(`/sys/class/power_supply/${batDir}/status`, 'utf8')
          break
        } catch { }
      }
      if (capStr) {
        const percent = Math.max(0, Math.min(100, Number(capStr.trim()) || 0))
        const stateRaw = statusStr.trim().toLowerCase()
        const acPower = stateRaw !== 'discharging'
        const lowBattery = !acPower && percent <= 20
        power = {
          hasBattery: true,
          acPower,
          percent,
          charging: acPower,
          state: stateRaw,
          timeRemaining: '',
          lowBattery,
          icon: lowBattery ? '🪫' : acPower ? '🔋⚡' : '🔋',
          label: `${percent}% · ${acPower ? '电源供电' : '电池放电'}`,
          shortLabel: `${percent}%${acPower ? '⚡' : ''}`,
        }
      }
    } catch { }
  }

  try {
    const ifaces = networkInterfaces()
    for (const [name, addrs] of Object.entries(ifaces || {})) {
      for (const addr of addrs || []) {
        const isV4 = addr.family === 'IPv4' || addr.family === 4
        if (!isV4 || addr.internal) continue
        if (/^(utun|tun|tap|wg|tailscale)/i.test(name)) {
          hasVpn = true
          continue
        }
        if (!primaryIface || (!localIp && name === primaryIface)) {
          primaryIface = name
          localIp = addr.address
        }
      }
    }
  } catch { }

  const hwPortName = (cachedHwPortMap && primaryIface && cachedHwPortMap.get(primaryIface)) || ''
  let kind = 'network'
  let kindLabel = '在线'
  let netIcon = '🌐'
  if (/wi-fi|airport|wlan/i.test(hwPortName) || /^wl/i.test(primaryIface)) {
    kind = 'wifi'
    kindLabel = 'Wi-Fi'
    netIcon = '📶'
  } else if (/ethernet|lan|thunderbolt|usb/i.test(hwPortName) || /^eth/i.test(primaryIface)) {
    kind = 'ethernet'
    kindLabel = '有线网络'
    netIcon = '🌐'
  } else if (primaryIface === 'en0') {
    kind = 'wifi'
    kindLabel = 'Wi-Fi'
    netIcon = '📶'
  } else if (primaryIface) {
    kindLabel = primaryIface
  }

  const quality = !rttMs ? 'good' : rttMs <= 180 ? 'excellent' : rttMs <= 450 ? 'good' : 'slow'
  const qualityLabel = quality === 'excellent' ? '极佳' : quality === 'good' ? '良好' : '较慢'

  const network = {
    online: true,
    kind,
    kindLabel,
    iface: primaryIface,
    hwPort: hwPortName,
    localIp,
    hasVpn,
    rttMs,
    quality,
    qualityLabel,
    icon: netIcon,
    label: `${kindLabel}${localIp ? ` (${localIp})` : ''}${rttMs ? ` · ${rttMs}ms` : ''}`,
    shortLabel: `${kindLabel}${rttMs ? ` ${rttMs}ms` : ''}`,
  }

  cachedSystemTelemetry = {
    power,
    network,
    updatedAt: now,
  }
  cachedSystemTelemetryAt = now
  return cachedSystemTelemetry
}

/**
 * Create a new agent session on the host (or initialize an empty one).
 */
export async function createNewAgentSession(agents, { cwd = process.cwd(), title = '' } = {}) {
  const cleanCwd = String(cwd || process.cwd()).trim()
  const cleanTitle = String(title || '远程新建任务').trim()

  let agent = null
  if (typeof agents.createViaController === 'function') {
    agent = await agents.createViaController({ cwd: cleanCwd, title: cleanTitle })
  } else if (typeof agents.create === 'function') {
    const res = await agents.create({ cwd: cleanCwd, title: cleanTitle })
    agent = res?.agent || res
  } else if (typeof agents.spawn === 'function') {
    agent = await agents.spawn({ cwd: cleanCwd, title: cleanTitle })
  } else if (typeof agents.newSession === 'function') {
    agent = await agents.newSession({ cwd: cleanCwd, title: cleanTitle })
  } else if (Array.isArray(agents._list) || typeof agents.add === 'function') {
    const id = `session-${randomBytes(4).toString('hex')}-${Date.now().toString(36)}`
    agent = {
      id,
      status: 'idle',
      session: {
        header: { cwd: cleanCwd },
        log: [{ type: 'session/title', time: Date.now(), data: { title: cleanTitle } }],
        _messages: [],
        deriveMessages() {
          return this._messages ?? []
        },
      },
      followup({ content }) {
        const text = content?.[0]?.text ?? ''
        this.session._messages = [
          ...(this.session._messages ?? []),
          { role: 'user', content: [{ type: 'text', text }] },
        ]
        this.status = 'running'
      },
      async whenIdle() {
        this.status = 'idle'
      },
      async cancel() {
        this.cancelled = true
        this.status = 'idle'
      },
    }
    if (typeof agents.add === 'function') agents.add(agent)
    else if (Array.isArray(agents._list)) agents._list.push(agent)
  } else {
    const existingEmpty = (agents.list?.() ?? []).find(a => {
      const msgs = a.session?.deriveMessages?.() ?? []
      return a.status === 'idle' && msgs.length === 0
    })
    if (existingEmpty) {
      agent = existingEmpty
      if (agent.session?.header) agent.session.header.cwd = cleanCwd
      if (Array.isArray(agent.session?.log)) {
        agent.session.log.push({ type: 'session/title', time: Date.now(), data: { title: cleanTitle } })
      }
    }
  }

  return agent || null
}

/**
 * Rename an existing agent session.
 */
export function renameAgentSession(agent, newTitle) {
  if (!agent) return { ok: false, error: '找不到目标会话' }
  const title = String(newTitle ?? '').trim()
  if (!title) return { ok: false, error: '新标题不能为空' }
  if (typeof agent.rename === 'function') {
    agent.rename(title)
  }
  if (!agent.session) agent.session = {}
  if (!Array.isArray(agent.session.log)) agent.session.log = []
  agent.session.log.push({
    type: 'session/title',
    time: Date.now(),
    data: { title },
  })
  return { ok: true, id: agent.id, title }
}

/**
 * Delete a session from live agents registry and/or ~/.dsh/sessions.
 */
export async function deleteAgentSession(agents, agentId, dshHome = '') {
  const id = String(agentId ?? '').trim()
  if (!id) return { ok: false, error: '缺少会话 ID' }
  const agent = agents.get?.(id)
  if (agent && agent.status === 'running' && typeof agent.cancel === 'function') {
    try {
      await agent.cancel({ kind: 'user' })
    } catch {
      // ignore cancel error
    }
  }
  let removedLive = false
  if (typeof agents.delete === 'function') {
    await agents.delete(id)
    removedLive = true
  } else if (typeof agents.remove === 'function') {
    await agents.remove(id)
    removedLive = true
  } else if (Array.isArray(agents._list)) {
    const idx = agents._list.findIndex(a => a.id === id)
    if (idx >= 0) {
      agents._list.splice(idx, 1)
      removedLive = true
    }
  }

  let removedDisk = false
  if (dshHome) {
    const safeId = basename(String(id || '').trim())
    if (!safeId || safeId === '.' || safeId === '..' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(safeId) || safeId.includes('..')) {
      return { ok: false, id, error: '无效的会话 ID' }
    }
    const sessionsDir = join(resolve(dshHome), 'sessions')
    let realSessionsDir = sessionsDir
    try {
      realSessionsDir = await realpath(sessionsDir)
    } catch {
      realSessionsDir = sessionsDir
    }
    const candidates = [
      join(sessionsDir, safeId),
      join(sessionsDir, `${safeId}.json`),
    ]
    try {
      const subDirs = await readdir(sessionsDir, { withFileTypes: true })
      for (const d of subDirs) {
        if (d.isDirectory()) {
          candidates.push(join(sessionsDir, d.name, safeId))
        }
      }
    } catch {
      // ignore missing sessionsDir
    }
    for (const candidate of candidates) {
      try {
        const realCand = await realpath(candidate)
        if (realCand === realSessionsDir || !realCand.startsWith(realSessionsDir + sep)) {
          continue
        }
        await stat(realCand)
        await rm(realCand, { recursive: true, force: true })
        removedDisk = true
      } catch {
        // ignore missing file
      }
    }
    try {
      await removeSessionFromDshWorkspaceStorage(dshHome, id)
    } catch {
      // ignore workspace.json cleanup error
    }
  }

  return { ok: true, id, removedLive, removedDisk }
}

const SENSITIVE_HOST_SYSTEM_ROOT_RE = /^(?:\/(?:private\/)?etc|\/proc|\/sys|\/(?:private\/)?var\/lib\/dsh-hub|[A-Za-z]:\/Windows\/System32\/config)(?:\/|$)/i
const SENSITIVE_HOST_DIR_SEGMENT_RE =
  /(?:^|\/)(?:\.ssh|\.aws|\.azure|\.gnupg|\.kube|Library\/Keychains|Library\/LaunchAgents|Library\/Cookies|Library\/Application Support\/(?:Google\/Chrome|BraveSoftware|Microsoft Edge|Firefox|Chromium|Arc)\/.*(?:Cookies|Login Data|Local State|key4\.db|logins\.json)|AppData\/(?:Local|Roaming)\/(?:Google\/Chrome|Microsoft\/Edge|Mozilla\/Firefox)\/.*(?:Cookies|Login Data|Local State|key4\.db|logins\.json)|\.config\/(?:gcloud|gh|op|1password|stripe|vercel|railway|rclone)|\.docker\/config\.json|\.cargo\/credentials\.toml|\.codex\/auth\.json|\.claude\/\.credentials\.json|\.gemini\/oauth_creds\.json|CodeBuddyExtension\/.*\/workbuddy-cli\.info)(?:\/|$)/i
const SENSITIVE_HOST_DSH_RE = /(?:^|\/)\.dsh(?:\/|$)/i
const SENSITIVE_HOST_BASENAME_RE =
  /^(?:\.credentials\.yaml|\.credentials\.json|feishu\.env|feishu-host\.json|local-hub\.token|local-hub-info\.json|hub-state\.json|dsh-hub-state\.json|voice-vault\.enc\.json|\.voice-vault\.key|\.claude\.json|oauth_creds\.json|workbuddy-cli\.info|session\.v\d+\.jsonl\.zstd|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_ecdsa(?:\.pub)?|id_dsa(?:\.pub)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.my\.cnf|key4\.db|logins\.json|Login Data)$/i
const SENSITIVE_HOME_REL_RE =
  /^\.(?:zshenv|zshrc|zprofile|zlogin|zlogout|zsh_history|bashrc|bash_profile|bash_history|profile|local\/bin\/env)$/i
const SENSITIVE_RAW_STREAM_BASENAME_RE =
  /^(?:\.env(?:\.(?!example$|sample$|template$|dist$)[^/]+)?|\.envrc|[^/]+\.env|.*\.(?:pem|key|p8|p12|pfx|ppk|kdbx|ovpn|jks|keystore)|credentials\.json|service-account[^/]*\.json|auth\.json)$/i

export function normalizeComparableFilePath(rawPath = '', home = homedir()) {
  let s = String(rawPath || '').trim().replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim()
  if (!s) return ''
  for (let i = 0; i < 2; i += 1) {
    if (!/%[0-9a-fA-F]{2}/.test(s)) break
    try {
      const dec = decodeURIComponent(s)
      if (dec === s) break
      s = dec
    } catch {
      break
    }
  }
  if (/^\/[A-Za-z]:[/\\]/.test(s)) {
    s = s.slice(1)
  }
  if (s === '~') {
    s = home
  } else if (s.startsWith('~/') || s.startsWith('~\\')) {
    s = join(home, s.slice(2))
  }
  let norm = s.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  norm = norm.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '') || '/'
  if (norm.length > 1 && !/^[A-Za-z]:\/$/.test(norm)) {
    norm = norm.replace(/\/+$/, '')
  }
  if (/^[A-Za-z]:/.test(norm)) {
    norm = norm[0].toLowerCase() + norm.slice(1)
  }
  return norm
}

/**
 * Returns true for overbroad roots (/, ~, /Users, /home, C:\, C:\Users, raw /tmp or os.tmpdir())
 * that must NEVER be promoted into blanket workspace allowlists.
 */
export function isOverbroadWorkspaceRoot(targetPath = '', { homeRoot = homedir(), tempRoot = tmpdir() } = {}) {
  const norm = normalizeComparableFilePath(targetPath, homeRoot)
  if (!norm) return true
  if (
    norm === '/' ||
    norm === '/Users' ||
    norm === '/home' ||
    norm === '/root' ||
    norm === '/tmp' ||
    norm === '/private/tmp' ||
    norm === '/var' ||
    norm === '/private/var' ||
    /^[a-z]:\/?$/i.test(norm) ||
    /^[a-z]:\/users$/i.test(norm)
  ) {
    return true
  }
  const normHome = normalizeComparableFilePath(homeRoot, homeRoot)
  if (normHome && norm.toLowerCase() === normHome.toLowerCase()) {
    return true
  }
  const normTemp = normalizeComparableFilePath(tempRoot, homeRoot)
  if (normTemp && norm.toLowerCase() === normTemp.toLowerCase()) {
    return true
  }
  return false
}

/**
 * Cross-platform built-in agent artifact / workspace-less playground / temp zones (Zone 2).
 * Zero third-party media app names hardcoded; resolved dynamically from homedir().
 */
export function getBuiltinAgentTempRoots(home = homedir()) {
  const baseHome = home || homedir()
  return [
    join(baseHome, '.gemini', 'antigravity', 'brain'),
    join(baseHome, '.gemini', 'antigravity-ide', 'brain'),
    join(baseHome, '.gemini', 'antigravity', 'playground'),
    join(baseHome, '.gemini', 'antigravity-ide', 'playground'),
    join(baseHome, '.gemini', 'antigravity', 'scratch'),
    join(baseHome, '.gemini', 'antigravity-ide', 'scratch'),
    join(baseHome, '.gemini', 'antigravity', 'browser_recordings'),
    join(baseHome, '.gemini', 'antigravity', 'html_artifacts'),
    join(baseHome, 'Documents', 'deepseek-harness', 'default-workspace'),
    join(baseHome, 'Documents', 'deepseek-harness', 'relay-media'),
    join(baseHome, 'WorkBuddy'),
  ]
}

/**
 * Extract absolute local file paths explicitly mentioned in a session's authentic local transcript/tool logs
 * for Zone 3 (Session Provenance Verification). Supports POSIX, tilde (~), and Windows drive paths.
 */
export function extractLocalFilePathsFromText(rawText = '', home = homedir()) {
  const text = String(rawText || '')
  if (!text || text.length < 4) return []
  const found = new Set()
  const addCandidate = raw => {
    let cand = String(raw || '').trim()
    if (!cand) return
    cand = cand.replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim()
    // Strip trailing prose punctuation (keep closing paren if balanced inside filename like "(39s).mp4")
    while (/[。，、；：）】」"'`<>|,;:\s]$/.test(cand)) {
      if (cand.endsWith(')')) {
        const opens = (cand.match(/\(/g) || []).length
        const closes = (cand.match(/\)/g) || []).length
        if (closes <= opens) break
      }
      cand = cand.slice(0, -1).trim()
    }
    if (!cand || cand.length > 512) return
    if (/^\\\\|^\/\/[^/]/.test(cand)) return // never UNC
    const norm = normalizeComparableFilePath(cand, home)
    if (!norm || norm === '/' || !/^(?:\/|[a-z]:\/)/i.test(norm)) return
    found.add(norm)
  }

  // 1. Markdown links/images: [label](target) or ![alt](target) — preserves spaces & balanced parens like "(39s).mp4"
  const mdLinkRe = /!?\[[^\]]*\]\((file:\/\/\/?(?:[^()\r\n]|\([^()\r\n]*\))+|(?:\/|~\/|[A-Za-z]:[/\\])(?:[^()\r\n]|\([^()\r\n]*\))+)\)/g
  let m
  while ((m = mdLinkRe.exec(text)) !== null) {
    addCandidate(m[1])
  }

  // 2. Backticked paths: `/path/to/file.mp4` or `~/path/file.pptx` or `C:\path\file.png`
  const codePathRe = /`((?:file:\/\/\/?|\/|~\/|[A-Za-z]:[/\\])[^`\r\n]{2,500})`/g
  while ((m = codePathRe.exec(text)) !== null) {
    addCandidate(m[1])
  }

  // 3. Explicit file:// URIs outside markdown parens
  const fileUriRe = /file:\/\/\/[^\s"'<>`\]}]+/gi
  while ((m = fileUriRe.exec(text)) !== null) {
    addCandidate(m[0])
  }

  // 4. Bare POSIX / home / Windows paths with an extension
  const barePathRe = /(?:^|[\s(["'：:,])((?:\/(?:Users|home|tmp|private\/tmp|var\/folders|opt|mnt|Volumes|srv|data)\/|~\/|[A-Za-z]:[/\\])[^\s"'<>`\]}]{2,400}\.[A-Za-z0-9]{1,8})(?=$|[\s)"'\]}。，、；：,;])/g
  while ((m = barePathRe.exec(text)) !== null) {
    addCandidate(m[1])
  }

  return [...found]
}

export function isSensitiveHostPath(targetPath = '', { isStream = false, homeRoot = '' } = {}) {
  let norm = String(targetPath || '').replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  if (!norm) return false
  // Strip macOS APFS firmlink prefix (/System/Volumes/Data) so canonicalized paths cannot bypass anchor rules
  norm = norm.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '') || '/'
  if (
    SENSITIVE_HOST_SYSTEM_ROOT_RE.test(norm) ||
    SENSITIVE_HOST_DIR_SEGMENT_RE.test(norm) ||
    SENSITIVE_HOST_DSH_RE.test(norm)
  ) {
    return true
  }
  const base = norm.split('/').pop() || ''
  if (base && (SENSITIVE_HOST_BASENAME_RE.test(base) || SENSITIVE_RAW_STREAM_BASENAME_RE.test(base))) {
    return true
  }
  const normHome = String(homeRoot || homedir() || '')
    .replace(/\\/g, '/')
    .replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '')
    .replace(/\/+$/, '')
  if (normHome && norm.toLowerCase().startsWith(`${normHome.toLowerCase()}/`)) {
    const relFromHome = norm.slice(normHome.length + 1)
    if (SENSITIVE_HOME_REL_RE.test(relFromHome)) {
      return true
    }
  } else if (/^\/(?:Users|home)\/[^/]+\/\.(?:zshenv|zshrc|zprofile|zlogin|zlogout|zsh_history|bashrc|bash_profile|bash_history|profile|local\/bin\/env)$/i.test(norm)) {
    return true
  }
  void isStream
  return false
}

/**
 * Read-only workspace directory listing (strictly confined inside workspace root).
 */
export async function listWorkspaceFiles(workspaceRoot, subDir = '') {
  try {
    if (!workspaceRoot) return { ok: false, error: '该任务未关联工作区目录' }
    const root = await resolveRealRoot(workspaceRoot)
    const homeRoot = await resolveRealRoot(homedir())
    const cleanSub = String(subDir || '').replace(/^([/\\])+/, '').trim()
    if (cleanSub.startsWith('..') || cleanSub.includes(`..${sep}`) || cleanSub.includes('../')) {
      return { ok: false, error: '拒绝越界访问工作区以外的目录' }
    }
    const targetDir = cleanSub ? resolve(root, cleanSub) : root
    const realTarget = await resolveSafeTarget(root, targetDir)
    if (isSensitiveHostPath(realTarget, { homeRoot })) {
      return { ok: false, status: 403, error: '安全策略拦截：禁止远程浏览敏感凭证或系统密钥目录' }
    }

    const dirEntries = await readdir(realTarget, { withFileTypes: true })
    const entries = []
    for (const entry of dirEntries) {
      if (IGNORED_DIRS.has(entry.name)) continue
      const fullPath = join(realTarget, entry.name)
      if (isSensitiveHostPath(fullPath, { homeRoot })) continue
      let info
      try {
        info = await lstat(fullPath)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) {
        try {
          const linked = await realpath(fullPath)
          if (linked !== root && !linked.startsWith(root + sep)) continue
          if (isSensitiveHostPath(linked, { homeRoot })) continue
          info = await stat(linked)
        } catch {
          continue
        }
      }
      const relPath = relative(root, fullPath).split(sep).join('/')
      const isDirectory = info.isDirectory()
      entries.push({
        name: entry.name,
        relPath,
        isDirectory,
        type: isDirectory ? 'dir' : 'file',
        size: info.isFile() ? info.size : 0,
        mtimeMs: Math.round(info.mtimeMs),
      })
    }

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    return {
      ok: true,
      rootCwd: root,
      subDir: cleanSub,
      entries: entries.slice(0, 200),
    }
  } catch (error) {
    return { ok: false, error: error?.message || '读取目录失败' }
  }
}

function matchesSessionReferencedSet(candidatePaths = [], sessionReferencedFiles = null, homeRoot = homedir()) {
  if (!sessionReferencedFiles || sessionReferencedFiles.size === 0) return false
  const isCaseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32'
  for (const raw of candidatePaths) {
    if (!raw) continue
    const norm = normalizeComparableFilePath(raw, homeRoot)
    if (!norm) continue
    if (sessionReferencedFiles.has(norm)) return true
    if (isCaseInsensitiveFs && sessionReferencedFiles.has(norm.toLowerCase())) return true
  }
  return false
}

const SUBDIR_FALLBACK_SKIP_DIRS = new Set([
  ...IGNORED_DIRS,
  'venv',
  '.venv',
  '__pycache__',
  'target',
  'vendor',
  'coverage',
])

async function findRelativeFileInWorkspaceSubdirs(
  root,
  rawRel,
  { sessionReferencedFiles = null, isStream = false, homeRoot = '' } = {},
) {
  if (!root || !rawRel || isOverbroadWorkspaceRoot(root, { homeRoot })) return null
  const rawRelNorm = String(rawRel).replace(/\\/g, '/').replace(/^\.\//, '').trim()
  if (!rawRelNorm || rawRelNorm.includes('..')) return null
  const relSegments = rawRelNorm.split('/').filter(Boolean)
  if (relSegments.length === 0 || relSegments.some(seg => seg.startsWith('.'))) {
    return null
  }

  const tryCandidate = async candidatePath => {
    try {
      const safe = await resolveSafeTarget(root, candidatePath)
      if (isSensitiveHostPath(safe, { isStream, homeRoot })) return null
      const st = await stat(safe)
      if (!st.isFile()) return null
      return {
        realFile: safe,
        relPath: relative(root, safe).replace(/\\/g, '/'),
      }
    } catch {
      return null
    }
  }

  if (sessionReferencedFiles && sessionReferencedFiles.size > 0) {
    const isCaseInsensitiveFs = process.platform === 'darwin' || process.platform === 'win32'
    const rootPrefix = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/`
    const rootPrefixCmp = isCaseInsensitiveFs ? rootPrefix.toLowerCase() : rootPrefix
    const suffix = `/${rawRelNorm}`
    const suffixCmp = isCaseInsensitiveFs ? suffix.toLowerCase() : suffix
    for (const refPath of sessionReferencedFiles) {
      const normRef = String(refPath || '').replace(/\\/g, '/')
      const cmpRef = isCaseInsensitiveFs ? normRef.toLowerCase() : normRef
      if (!cmpRef.startsWith(rootPrefixCmp) || !cmpRef.endsWith(suffixCmp)) continue
      const hit = await tryCandidate(normRef)
      if (hit) return hit
    }
  }

  const queue = [{ dir: root, depth: 0 }]
  let visitedDirs = 0
  const MAX_VISITED_DIRS = 64
  while (queue.length > 0 && visitedDirs < MAX_VISITED_DIRS) {
    const current = queue.shift()
    if (!current || current.depth >= 2) continue
    let entries = []
    try {
      entries = await readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (visitedDirs >= MAX_VISITED_DIRS) break
      if (!entry.isDirectory()) continue
      const name = String(entry.name || '')
      if (!name || name.startsWith('.') || SUBDIR_FALLBACK_SKIP_DIRS.has(name.toLowerCase())) continue
      const subDir = join(current.dir, name)
      visitedDirs += 1
      const hit = await tryCandidate(resolve(subDir, rawRelNorm))
      if (hit) return hit
      if (current.depth + 1 < 2) {
        queue.push({ dir: subDir, depth: current.depth + 1 })
      }
    }
  }
  return null
}

async function resolveWorkspaceOrArtifactFile(
  workspaceRoot,
  relPath = '',
  {
    extraRoots = [],
    memberArtifactRoots = [],
    sessionReferencedFiles = null,
    isStream = false,
    strictRootDenied = false,
    strictWorkspaceOnly = false,
    scopedTicket = false,
  } = {},
) {
  const originalRel = String(relPath || '').trim()
  let cleanedInput = originalRel.replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim()
  // Decode up to 2 passes to cure double-percent-encoded filenames (e.g. %2520 from markdown file:// links)
  for (let i = 0; i < 2; i += 1) {
    if (!/%[0-9a-fA-F]{2}/.test(cleanedInput)) break
    try {
      const dec = decodeURIComponent(cleanedInput)
      if (dec === cleanedInput) break
      cleanedInput = dec
    } catch {
      break
    }
  }
  if (/^\/[A-Za-z]:[/\\]/.test(cleanedInput)) {
    cleanedInput = cleanedInput.slice(1)
  }
  // Reject UNC network paths (\\server\share or //server/share) to prevent SMB credential leakage
  if (/^\\\\|^\/\/[^/]/.test(cleanedInput)) {
    return { ok: false, status: 403, error: '安全策略拦截：禁止访问远程网络共享路径' }
  }
  if (cleanedInput.startsWith('~/') || cleanedInput.startsWith('~\\')) {
    cleanedInput = join(homedir(), cleanedInput.slice(2))
  }

  const rawRel = cleanedInput.replace(/^([/\\])+/, '').trim()
  const normCheck = cleanedInput.replace(/\\/g, '/')
  if (!rawRel || rawRel.startsWith('..') || rawRel.includes(`..${sep}`) || normCheck.includes('../') || normCheck.endsWith('/..')) {
    return { ok: false, status: 403, error: '拒绝越界访问工作区外部文件' }
  }

  const homeRoot = await resolveRealRoot(homedir())
  const root = workspaceRoot ? await resolveRealRoot(workspaceRoot) : ''
  const isAbsPath = cleanedInput.startsWith('/') || /^[A-Za-z]:[/\\]/.test(cleanedInput)
  let realFile = ''
  let returnRelPath = originalRel.startsWith('/') || originalRel.startsWith('file://')
    ? originalRel
    : rawRel
  if (isAbsPath) {
    const candidateAbs = resolve(cleanedInput)
    const candidateReal = await realpath(candidateAbs).catch(() => candidateAbs)
    const extraResolved = []
    if (!strictWorkspaceOnly) {
      for (const r of extraRoots || []) {
        if (!r || isOverbroadWorkspaceRoot(r, { homeRoot })) continue
        extraResolved.push(await resolveRealRoot(r))
      }
    }
    const builtinTempResolved = []
    if (!strictWorkspaceOnly) {
      for (const br of getBuiltinAgentTempRoots(homeRoot)) {
        builtinTempResolved.push(await resolveRealRoot(br))
      }
    }
    const memberArtifactResolved = []
    if (strictWorkspaceOnly && Array.isArray(memberArtifactRoots) && memberArtifactRoots.length > 0) {
      for (const mr of memberArtifactRoots) {
        if (!mr || isOverbroadWorkspaceRoot(mr, { homeRoot })) continue
        memberArtifactResolved.push(await resolveRealRoot(mr))
      }
    }
    const allowedArtifactRoots = [
      root && !isOverbroadWorkspaceRoot(root, { homeRoot }) ? root : '',
      ...extraResolved,
      ...builtinTempResolved,
    ].filter(Boolean)
    let matchedRoot = null
    let matchedViaMemberArtifactRoot = false
    for (const ar of allowedArtifactRoots) {
      if (ar && (candidateReal === ar || candidateReal.startsWith(ar + sep))) {
        matchedRoot = ar
        break
      }
    }
    if (!matchedRoot && memberArtifactResolved.length > 0) {
      for (const mr of memberArtifactResolved) {
        if (mr && candidateReal.startsWith(mr + sep)) {
          const relInside = relative(mr, candidateReal).replace(/\\/g, '/')
          // Strictly forbid hidden dotfiles / `.system_generated` logs inside member-owned brain artifact dirs
          if (!relInside || relInside.startsWith('..') || /(?:^|\/)\.[^/]+/.test(relInside)) {
            return {
              ok: false,
              status: 403,
              error: '安全策略拦截：禁止访问会话内部隐藏目录或系统日志文件',
            }
          }
          matchedRoot = mr
          matchedViaMemberArtifactRoot = true
          break
        }
      }
    }
    if (!matchedRoot && !strictWorkspaceOnly) {
      const extCand = extname(candidateReal).toLowerCase()
      const baseCand = basename(candidateReal)
      const isHiddenDotfile = baseCand.startsWith('.')
      const isSafeTempMedia = Boolean(
        !isHiddenDotfile &&
        (VIDEO_MIME[extCand] || IMAGE_MIME[extCand] || AUDIO_MIME[extCand] || extCand === '.html' || extCand === '.htm' || extCand === '.pdf'),
      )
      const isSafeSessionMediaOrDoc = Boolean(
        !isHiddenDotfile && SAFE_EXTERNAL_MEDIA_OR_DOC_EXT.has(extCand),
      )
      if (isSafeTempMedia) {
        const tempRoots = [
          await resolveRealRoot('/tmp'),
          await resolveRealRoot(tmpdir()),
        ].filter(Boolean)
        for (const tr of tempRoots) {
          if (tr && candidateReal.startsWith(tr + sep)) {
            matchedRoot = tr
            break
          }
        }
      }
      // Also allow reading mobile-uploaded images and safe documents inside any `<workspace>/.dsh-uploads/` under user home
      // even if a historical message belongs to a session whose workspace root moved or wasn't bound yet.
      // Disabled for scoped HTML sandbox tickets (`mt2`/`mt4`) to prevent cross-workspace leakage.
      if (
        !matchedRoot &&
        !scopedTicket &&
        !isHiddenDotfile &&
        (IMAGE_MIME[extCand] || SAFE_EXTERNAL_MEDIA_OR_DOC_EXT.has(extCand) || DOCUMENT_MIME[extCand]) &&
        candidateReal.includes(`${sep}.dsh-uploads${sep}`)
      ) {
        if (homeRoot && candidateReal.startsWith(homeRoot + sep)) {
          matchedRoot = dirname(candidateReal)
        }
      }
      // Zone 3 (Plan A): Session-referenced external media/documents (verified against authentic local session logs)
      if (
        !matchedRoot &&
        isSafeSessionMediaOrDoc &&
        !isSensitiveHostPath(candidateReal, { isStream, homeRoot }) &&
        matchesSessionReferencedSet([candidateReal, candidateAbs, cleanedInput], sessionReferencedFiles, homeRoot)
      ) {
        matchedRoot = dirname(candidateReal)
      }
    }
    if (matchedRoot) {
      realFile = await resolveSafeTarget(matchedRoot, candidateReal)
      if (matchedViaMemberArtifactRoot && isSensitiveHostPath(realFile, { isStream, homeRoot })) {
        return {
          ok: false,
          status: 403,
          error: '安全策略拦截：禁止远程读取敏感凭证或系统密钥文件',
        }
      }
    } else if (!strictWorkspaceOnly && root && !isOverbroadWorkspaceRoot(root, { homeRoot })) {
      // Check if an antigravity brain fallback inside workspace root matches (handled below if stat fails),
      // otherwise explicitly reject disallowed external absolute paths with 403.
      if (/\/\.gemini\/antigravity(?:-ide)?\/brain\//.test(normCheck)) {
        const targetFile = resolve(root, rawRel)
        realFile = await resolveSafeTarget(root, targetFile)
      } else {
        return {
          ok: false,
          status: 403,
          error: '安全策略拦截：该外部文件未在当前会话中引用或不在允许目录内',
        }
      }
    } else {
      return {
        ok: false,
        status: 403,
        error: strictWorkspaceOnly || strictRootDenied
          ? '安全策略拦截：请求文件不在已授权专属工作区范围内'
          : '安全策略拦截：该外部文件未在当前会话中引用或不在允许目录内',
      }
    }
  } else if (root) {
    const targetFile = resolve(root, rawRel)
    try {
      realFile = await resolveSafeTarget(root, targetFile)
    } catch (directErr) {
      if (!scopedTicket && String(directErr?.message || '') === '文件或目录不存在') {
        // Safe for strictWorkspaceOnly too: findRelativeFileInWorkspaceSubdirs strictly confines hits inside `root`.
        const subHit = await findRelativeFileInWorkspaceSubdirs(root, rawRel, {
          sessionReferencedFiles,
          isStream,
          homeRoot,
        })
        if (subHit) {
          realFile = subHit.realFile
          returnRelPath = subHit.relPath
        } else if (
          strictWorkspaceOnly &&
          Array.isArray(memberArtifactRoots) &&
          memberArtifactRoots.length > 0 &&
          !/(?:^|\/)\.[^/]+/.test(rawRel.replace(/\\/g, '/'))
        ) {
          // Fallback to member's own Antigravity conversation artifact directory for bare artifact links (e.g. `plan.md`)
          let artHit = ''
          for (const mr of memberArtifactRoots) {
            if (!mr || isOverbroadWorkspaceRoot(mr, { homeRoot })) continue
            try {
              const mrReal = await resolveRealRoot(mr)
              const safeArt = await resolveSafeTarget(mrReal, resolve(mrReal, rawRel))
              if (isSensitiveHostPath(safeArt, { isStream, homeRoot })) continue
              const st = await stat(safeArt)
              if (st.isFile()) {
                artHit = safeArt
                break
              }
            } catch {
              // continue checking next owned brain root
            }
          }
          if (artHit) {
            realFile = artHit
            returnRelPath = artHit
          } else {
            throw directErr
          }
        } else {
          throw directErr
        }
      } else {
        throw directErr
      }
    }
  } else {
    return {
      ok: false,
      status: strictRootDenied ? 403 : 404,
      error: strictRootDenied ? '安全策略拦截：请求目录不在已授权工作区范围内' : '该任务未关联工作区目录',
    }
  }

  let info = null
  try {
    info = await stat(realFile)
  } catch (statErr) {
    if (root && /\/\.gemini\/antigravity(?:-ide)?\/brain\//.test(cleanedInput)) {
      const baseName = basename(cleanedInput)
      for (const fallbackCandidate of [resolve(root, 'out', baseName), resolve(root, baseName)]) {
        try {
          const safeFallback = await resolveSafeTarget(root, fallbackCandidate)
          const fbInfo = await stat(safeFallback)
          if (fbInfo.isFile()) {
            realFile = safeFallback
            info = fbInfo
            break
          }
        } catch {
          // continue
        }
      }
    }
    if (!info) throw statErr
  }
  if (!info.isFile()) {
    return { ok: false, error: '目标路径不是普通文件' }
  }
  if (isSensitiveHostPath(realFile, { isStream, homeRoot })) {
    return { ok: false, status: 403, error: '安全策略拦截：禁止远程读取敏感凭证或系统密钥文件' }
  }
  return {
    ok: true,
    realFile,
    info,
    returnRelPath,
    ext: extname(realFile).toLowerCase(),
    name: basename(realFile),
  }
}

/**
 * Read-only workspace file preview (strictly confined inside workspace root or AI artifact roots, with secret redaction).
 */
export async function readWorkspaceFile(workspaceRoot, relPath = '', options = {}) {
  try {
    const resolved = await resolveWorkspaceOrArtifactFile(workspaceRoot, relPath, options)
    if (!resolved.ok) return resolved
    const { realFile, info, returnRelPath, ext, name } = resolved

    if (VIDEO_MIME[ext]) {
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'video',
        mime: VIDEO_MIME[ext],
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
      }
    }

    if (IMAGE_MIME[ext]) {
      if (info.size > MAX_IMAGE_PREVIEW_BYTES) {
        return { ok: false, error: '图片文件超过 5MB 预览上限' }
      }
      const bytes = await readFile(realFile)
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'image',
        mime: IMAGE_MIME[ext],
        size: info.size,
        dataBase64: bytes.toString('base64'),
      }
    }

    const truncated = info.size > MAX_PREVIEW_BYTES
    let slice
    if (truncated) {
      const fh = await open(realFile, 'r')
      try {
        const buf = Buffer.allocUnsafe(MAX_PREVIEW_BYTES)
        const { bytesRead } = await fh.read(buf, 0, MAX_PREVIEW_BYTES, 0)
        slice = buf.subarray(0, bytesRead)
      } finally {
        await fh.close()
      }
    } else {
      slice = await readFile(realFile)
    }

    if (slice.includes(0)) {
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'binary',
        size: info.size,
        content: `[二进制文件，大小 ${info.size} 字节，不支持直接文本预览]`,
      }
    }

    const rawText = slice.toString('utf8')
    return {
      ok: true,
      relPath: returnRelPath,
      name,
      ext,
      kind: 'text',
      size: info.size,
      truncated,
      content: redactText(rawText),
    }
  } catch (error) {
    return { ok: false, error: error?.message || '读取文件失败' }
  }
}

export function parseImageDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  }
  // WebP
  if (buf.length >= 30 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    const chunk = buf.subarray(12, 16).toString('ascii')
    if (chunk === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    }
    if (chunk === 'VP8L') {
      const bits = buf.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8X') {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buf[offset + 1]
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) }
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const segLen = buf.readUInt16BE(offset + 2)
      if (segLen < 2) break
      offset += 2 + segLen
    }
  }
  return null
}

async function pruneMediaCacheDir(cacheDir, maxFiles = MAX_MEDIA_CACHE_FILES) {
  try {
    const names = await readdir(cacheDir)
    if (names.length <= maxFiles) return
    const items = []
    for (const n of names) {
      if (n.includes('.tmp-')) continue
      const p = join(cacheDir, n)
      try {
        const st = await stat(p)
        if (st.isFile()) items.push({ p, mtimeMs: st.mtimeMs })
      } catch { }
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const old of items.slice(maxFiles)) {
      await rm(old.p, { force: true }).catch(() => { })
    }
  } catch { }
}

async function getOrCreateSmartThumbnail(
  realFile,
  info,
  ext,
  { dshHome = '', maxWidth = 1280, execImpl = execFileAsync } = {},
) {
  // Never downscale SVG vectors or animated GIFs; keep small images untouched (except HEIC/HEIF)
  if (ext === '.svg' || ext === '.gif') return null
  const isHeic = ext === '.heic' || ext === '.heif'
  if (!isHeic && info.size <= THUMB_MIN_BYTES) return null
  if (process.platform !== 'darwin') return null

  const cacheDir = join(resolve(dshHome || '/tmp'), 'cache', 'thumbs')
  const key = createHash('sha1')
    .update(`${realFile}:${info.size}:${Math.round(info.mtimeMs)}:w${maxWidth}`)
    .digest('hex')
    .slice(0, 24)
  const outPath = join(cacheDir, `${key}.jpg`)
  try {
    const cachedInfo = await stat(outPath)
    if (cachedInfo.isFile() && cachedInfo.size > 0) {
      return { filePath: outPath, size: cachedInfo.size, mime: 'image/jpeg' }
    }
  } catch { }

  return withSingleFlightMediaJob(`thumb:${key}`, async () => {
    try {
      const cachedInfo = await stat(outPath)
      if (cachedInfo.isFile() && cachedInfo.size > 0) {
        return { filePath: outPath, size: cachedInfo.size, mime: 'image/jpeg' }
      }
    } catch { }

    let dims = null
    try {
      const fh = await open(realFile, 'r')
      try {
        const headLen = Math.min(info.size, 65536)
        const headBuf = Buffer.allocUnsafe(headLen)
        const { bytesRead } = await fh.read(headBuf, 0, headLen, 0)
        dims = parseImageDimensions(headBuf.subarray(0, bytesRead))
      } finally {
        await fh.close()
      }
    } catch { }

    await mkdir(cacheDir, { recursive: true })
    const tmpOut = join(cacheDir, `${key}.tmp-${randomBytes(3).toString('hex')}.jpg`)
    let sipsArgs
    if (dims?.width && dims?.height) {
      if (dims.width <= maxWidth) {
        // Preserve 100% pixel width for tall screenshots so small code/text stays sharp
        sipsArgs = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', realFile, '--out', tmpOut]
      } else {
        const targetMaxSide =
          dims.height > dims.width
            ? Math.min(12000, Math.round((maxWidth * dims.height) / dims.width))
            : maxWidth
        sipsArgs = ['-Z', String(targetMaxSide), '-s', 'format', 'jpeg', '-s', 'formatOptions', '78', realFile, '--out', tmpOut]
      }
    } else {
      sipsArgs = ['-Z', '1920', '-s', 'format', 'jpeg', '-s', 'formatOptions', '78', realFile, '--out', tmpOut]
    }

    try {
      await execImpl('/usr/bin/sips', sipsArgs, { timeout: 8000 })
      const outInfo = await stat(tmpOut)
      if (!outInfo.isFile() || outInfo.size === 0 || (!isHeic && outInfo.size >= info.size)) {
        await rm(tmpOut, { force: true }).catch(() => { })
        return null
      }
      await rename(tmpOut, outPath)
      void pruneMediaCacheDir(cacheDir)
      return { filePath: outPath, size: outInfo.size, mime: 'image/jpeg' }
    } catch {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
  })
}

const inflightMediaJobs = new Map()
const videoProbeCache = new Map()

function withSingleFlightMediaJob(jobKey, fn) {
  if (inflightMediaJobs.has(jobKey)) {
    return inflightMediaJobs.get(jobKey)
  }
  const p = Promise.resolve()
    .then(fn)
    .finally(() => {
      inflightMediaJobs.delete(jobKey)
    })
  inflightMediaJobs.set(jobKey, p)
  return p
}

function iterIsoBoxes(buf, startOffset = 0, endOffset = buf.length) {
  const boxes = []
  let off = startOffset
  const limit = Math.min(endOffset, buf.length)
  while (off + 8 <= limit && boxes.length < 256) {
    let sz = buf.readUInt32BE(off)
    const type = buf.subarray(off + 4, off + 8).toString('ascii')
    let hdr = 8
    if (sz === 1) {
      if (off + 16 > limit) break
      sz = Number(buf.readBigUInt64BE(off + 8))
      hdr = 16
    } else if (sz === 0) {
      sz = limit - off
    }
    if (!Number.isFinite(sz) || sz < hdr || off + sz > limit) break
    boxes.push({
      type,
      boxOffset: off,
      boxEnd: off + sz,
      payloadOffset: off + hdr,
      payloadEnd: off + sz,
    })
    off += sz
  }
  return boxes
}

export function parseMoovVideoInfo(moovBuf) {
  if (!Buffer.isBuffer(moovBuf) || moovBuf.length < 8) {
    return { codec: null, avcProfile: null, avcLevel: null, width: 0, height: 0, audioCodec: null }
  }
  let payloadStart = 0
  let payloadEnd = moovBuf.length
  if (moovBuf.length >= 8 && moovBuf.subarray(4, 8).toString('ascii') === 'moov') {
    const outer = iterIsoBoxes(moovBuf, 0, moovBuf.length)[0]
    if (outer) {
      payloadStart = outer.payloadOffset
      payloadEnd = outer.payloadEnd
    }
  }

  let codec = null
  let avcProfile = null
  let avcLevel = null
  let width = 0
  let height = 0
  let audioCodec = null
  let durationSec = 0

  const topChildren = iterIsoBoxes(moovBuf, payloadStart, payloadEnd)
  for (const topBox of topChildren) {
    if (topBox.type === 'mvhd' && topBox.payloadEnd - topBox.payloadOffset >= 20) {
      const ver = moovBuf[topBox.payloadOffset]
      if (ver === 1 && topBox.payloadEnd - topBox.payloadOffset >= 32) {
        const timescale = moovBuf.readUInt32BE(topBox.payloadOffset + 20)
        const dur = Number(moovBuf.readBigUInt64BE(topBox.payloadOffset + 24))
        if (timescale > 0 && dur > 0 && dur < Number.MAX_SAFE_INTEGER) {
          durationSec = Math.round((dur / timescale) * 1000) / 1000
        }
      } else if (ver === 0) {
        const timescale = moovBuf.readUInt32BE(topBox.payloadOffset + 12)
        const dur = moovBuf.readUInt32BE(topBox.payloadOffset + 16)
        if (timescale > 0 && dur > 0 && dur !== 0xffffffff) {
          durationSec = Math.round((dur / timescale) * 1000) / 1000
        }
      }
      continue
    }
    if (topBox.type !== 'trak') continue
    const trak = topBox
    const trakChildren = iterIsoBoxes(moovBuf, trak.payloadOffset, trak.payloadEnd)
    const mdia = trakChildren.find(b => b.type === 'mdia')
    if (!mdia) continue
    const mdiaChildren = iterIsoBoxes(moovBuf, mdia.payloadOffset, mdia.payloadEnd)
    const hdlr = mdiaChildren.find(b => b.type === 'hdlr')
    if (!hdlr || hdlr.payloadEnd - hdlr.payloadOffset < 12) continue
    const handlerType = moovBuf.subarray(hdlr.payloadOffset + 8, hdlr.payloadOffset + 12).toString('ascii')
    const minf = mdiaChildren.find(b => b.type === 'minf')
    if (!minf) continue
    const stbl = iterIsoBoxes(moovBuf, minf.payloadOffset, minf.payloadEnd).find(b => b.type === 'stbl')
    if (!stbl) continue
    const stsd = iterIsoBoxes(moovBuf, stbl.payloadOffset, stbl.payloadEnd).find(b => b.type === 'stsd')
    if (!stsd || stsd.payloadEnd - stsd.payloadOffset < 16) continue
    const sampleEntries = iterIsoBoxes(moovBuf, stsd.payloadOffset + 8, stsd.payloadEnd)
    if (sampleEntries.length === 0) continue

    const entry = sampleEntries[0]
    const entryCodec = entry.type.trim().toLowerCase()
    if (handlerType === 'vide' && !codec) {
      codec = entryCodec
      if (entry.payloadEnd - entry.payloadOffset >= 28) {
        width = moovBuf.readUInt16BE(entry.payloadOffset + 24)
        height = moovBuf.readUInt16BE(entry.payloadOffset + 26)
      }
      if ((codec === 'avc1' || codec === 'avc3') && entry.payloadEnd - entry.payloadOffset >= 86) {
        const visualChildren = iterIsoBoxes(moovBuf, entry.payloadOffset + 78, entry.payloadEnd)
        const avcC = visualChildren.find(b => b.type === 'avcC')
        if (avcC && avcC.payloadEnd - avcC.payloadOffset >= 4) {
          avcProfile = moovBuf[avcC.payloadOffset + 1]
          avcLevel = moovBuf[avcC.payloadOffset + 3]
        }
      }
    } else if (handlerType === 'soun' && !audioCodec) {
      audioCodec = entryCodec
    }
  }

  return { codec, avcProfile, avcLevel, width, height, audioCodec, durationSec }
}

const COMPAT_AVC_PROFILES = new Set([66, 77, 88, 100])

export async function probeVideoCompatibility(realFile, info, ext = '') {
  const cleanExt = String(ext || extname(realFile)).toLowerCase()
  const cacheKey = `${realFile}:${info.size}:${Math.round(info.mtimeMs)}`
  const cached = videoProbeCache.get(cacheKey)
  if (cached) return cached

  const store = val => {
    videoProbeCache.set(cacheKey, val)
    while (videoProbeCache.size > 200) {
      const oldest = videoProbeCache.keys().next().value
      videoProbeCache.delete(oldest)
    }
    return val
  }

  if (cleanExt !== '.mp4' && cleanExt !== '.m4v' && cleanExt !== '.mov') {
    const containerName = cleanExt.replace(/^\./, '') || 'unknown'
    return store({
      hasMoov: false,
      container: containerName,
      codec: cleanExt === '.webm' ? 'vp9/webm' : containerName,
      avcProfile: null,
      width: 0,
      height: 0,
      faststart: false,
      universalDirectPlay: false,
      strategy: 'transcode',
      reason: 'non_mp4_container',
    })
  }

  const containerName = cleanExt.slice(1)
  let firstMdatOffset = -1
  let moovBox = null
  let moovBuf = null

  const fh = await open(realFile, 'r')
  try {
    const hdrBuf = Buffer.allocUnsafe(16)
    let offset = 0
    for (let i = 0; i < 64 && offset + 8 <= info.size; i += 1) {
      const readLen = Math.min(16, info.size - offset)
      const { bytesRead } = await fh.read(hdrBuf, 0, readLen, offset)
      if (bytesRead < 8) break
      let sz = hdrBuf.readUInt32BE(0)
      const type = hdrBuf.subarray(4, 8).toString('ascii')
      let hdrLen = 8
      if (sz === 1) {
        if (bytesRead < 16) break
        sz = Number(hdrBuf.readBigUInt64BE(8))
        hdrLen = 16
      } else if (sz === 0) {
        sz = info.size - offset
      }
      if (!Number.isFinite(sz) || sz < hdrLen || offset + sz > info.size) break
      if (type === 'mdat' && sz > hdrLen && firstMdatOffset === -1) {
        firstMdatOffset = offset
      } else if (type === 'moov') {
        moovBox = {
          offset,
          payloadOffset: offset + hdrLen,
          payloadSize: sz - hdrLen,
        }
        break
      }
      offset += sz
    }

    if (moovBox && moovBox.payloadSize > 0) {
      const maxMoovRead = Math.min(moovBox.payloadSize, 4 * 1024 * 1024)
      const rawMoov = Buffer.allocUnsafe(maxMoovRead)
      const { bytesRead } = await fh.read(rawMoov, 0, maxMoovRead, moovBox.payloadOffset)
      moovBuf = rawMoov.subarray(0, bytesRead)
    }
  } finally {
    await fh.close()
  }

  if (!moovBox || !moovBuf) {
    return store({
      hasMoov: false,
      container: containerName,
      codec: 'unknown',
      avcProfile: null,
      width: 0,
      height: 0,
      faststart: true,
      universalDirectPlay: cleanExt !== '.mov',
      strategy: cleanExt === '.mov' ? 'transcode' : 'direct',
      reason: 'no_moov',
    })
  }

  const faststart = firstMdatOffset === -1 || moovBox.offset < firstMdatOffset
  const parsed = parseMoovVideoInfo(moovBuf)
  const codec = parsed.codec || 'unknown'
  const avcProfile = parsed.avcProfile
  const durationFields = parsed.durationSec > 0 ? { durationSec: parsed.durationSec } : {}
  const isCompatAvc =
    (codec === 'avc1' || codec === 'avc3') &&
    (avcProfile === null || COMPAT_AVC_PROFILES.has(avcProfile))

  if (isCompatAvc) {
    if ((cleanExt === '.mp4' || cleanExt === '.m4v') && (faststart || info.size <= 512 * 1024)) {
      return store({
        hasMoov: true,
        container: containerName,
        codec,
        avcProfile,
        width: parsed.width,
        height: parsed.height,
        ...durationFields,
        faststart,
        universalDirectPlay: true,
        strategy: 'direct',
        reason: 'h264_yuv420p_faststart',
      })
    }
    return store({
      hasMoov: true,
      container: containerName,
      codec,
      avcProfile,
      width: parsed.width,
      height: parsed.height,
      ...durationFields,
      faststart,
      universalDirectPlay: false,
      strategy: 'remux',
      reason: cleanExt === '.mov' ? 'mov_h264_remux' : 'moov_at_tail',
    })
  }

  if (codec === 'hvc1' && (cleanExt === '.mp4' || cleanExt === '.m4v') && (faststart || info.size <= 512 * 1024)) {
    return store({
      hasMoov: true,
      container: containerName,
      codec,
      avcProfile: null,
      width: parsed.width,
      height: parsed.height,
      ...durationFields,
      faststart,
      universalDirectPlay: false,
      strategy: 'direct',
      reason: 'hevc_hvc1',
    })
  }

  const reason =
    avcProfile === 244
      ? 'h264_yuv444p'
      : avcProfile !== null
        ? `h264_profile_${avcProfile}`
        : `codec_${codec}`

  return store({
    hasMoov: true,
    container: containerName,
    codec,
    avcProfile,
    width: parsed.width,
    height: parsed.height,
    ...durationFields,
    faststart,
    universalDirectPlay: false,
    strategy: 'transcode',
    reason,
  })
}

async function getOrCreateFastRemuxMp4(
  realFile,
  info,
  { dshHome = '', execImpl = execFileAsync } = {},
) {
  const cacheDir = join(resolve(dshHome || '/tmp'), 'cache', 'thumbs')
  const key = createHash('sha1')
    .update(`${realFile}:${info.size}:${Math.round(info.mtimeMs)}:remux1`)
    .digest('hex')
    .slice(0, 24)
  const outPath = join(cacheDir, `${key}-remux.mp4`)

  return withSingleFlightMediaJob(outPath, async () => {
    try {
      const cachedInfo = await stat(outPath)
      if (cachedInfo.isFile() && cachedInfo.size > 0) {
        return { filePath: outPath, size: cachedInfo.size, mime: 'video/mp4' }
      }
    } catch { }

    await mkdir(cacheDir, { recursive: true })
    const tmpOut = join(cacheDir, `${key}.tmp-${randomBytes(3).toString('hex')}.mp4`)
    try {
      await execImpl(
        'ffmpeg',
        ['-y', '-protocol_whitelist', 'file', '-i', realFile, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', tmpOut],
        { timeout: 25_000 },
      )
      const outInfo = await stat(tmpOut)
      if (!outInfo.isFile() || outInfo.size === 0) {
        await rm(tmpOut, { force: true }).catch(() => { })
        return null
      }
      await rename(tmpOut, outPath)
      void pruneMediaCacheDir(cacheDir)
      return { filePath: outPath, size: outInfo.size, mime: 'video/mp4' }
    } catch {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
  })
}

async function getOrCreateFastPreviewMp4(
  realFile,
  info,
  { dshHome = '', execImpl = execFileAsync, platform = process.platform } = {},
) {
  const cacheDir = join(resolve(dshHome || '/tmp'), 'cache', 'thumbs')
  const key = createHash('sha1')
    .update(`${realFile}:${info.size}:${Math.round(info.mtimeMs)}:pv720v1`)
    .digest('hex')
    .slice(0, 24)
  const outPath = join(cacheDir, `${key}-pv720.mp4`)

  return withSingleFlightMediaJob(outPath, async () => {
    try {
      const cachedInfo = await stat(outPath)
      if (cachedInfo.isFile() && cachedInfo.size > 0) {
        return { filePath: outPath, size: cachedInfo.size, mime: 'video/mp4' }
      }
    } catch { }

    await mkdir(cacheDir, { recursive: true })
    const tmpOut = join(cacheDir, `${key}.tmp-${randomBytes(3).toString('hex')}.mp4`)
    const pvScaleFilter = "scale='min(1280,trunc(iw/2)*2)':-2,format=yuv420p"
    let converted = false

    if (platform === 'darwin') {
      try {
        await execImpl(
          'ffmpeg',
          [
            '-y',
            '-protocol_whitelist',
            'file',
            '-i',
            realFile,
            '-vf',
            pvScaleFilter,
            '-c:v',
            'h264_videotoolbox',
            '-profile:v',
            'main',
            '-b:v',
            '1100k',
            '-maxrate',
            '1500k',
            '-bufsize',
            '3000k',
            '-allow_sw',
            '1',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            tmpOut,
          ],
          { timeout: 45_000 },
        )
        converted = true
      } catch {
        await rm(tmpOut, { force: true }).catch(() => { })
      }
    }

    if (!converted) {
      try {
        await execImpl(
          'ffmpeg',
          [
            '-y',
            '-protocol_whitelist',
            'file',
            '-i',
            realFile,
            '-vf',
            pvScaleFilter,
            '-c:v',
            'libx264',
            '-profile:v',
            'main',
            '-pix_fmt',
            'yuv420p',
            '-preset',
            'ultrafast',
            '-crf',
            '27',
            '-maxrate',
            '1500k',
            '-bufsize',
            '3000k',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            tmpOut,
          ],
          { timeout: 45_000 },
        )
        converted = true
      } catch {
        await rm(tmpOut, { force: true }).catch(() => { })
      }
    }

    if (!converted) {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
    try {
      const outInfo = await stat(tmpOut)
      if (!outInfo.isFile() || outInfo.size === 0 || outInfo.size >= info.size * 0.9) {
        await rm(tmpOut, { force: true }).catch(() => { })
        return null
      }
      await rename(tmpOut, outPath)
      void pruneMediaCacheDir(cacheDir)
      return { filePath: outPath, size: outInfo.size, mime: 'video/mp4' }
    } catch {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
  })
}

async function getOrCreateCompatibleMp4(
  realFile,
  info,
  { dshHome = '', execImpl = execFileAsync, platform = process.platform } = {},
) {
  const cacheDir = join(resolve(dshHome || '/tmp'), 'cache', 'thumbs')
  const key = createHash('sha1')
    .update(`${realFile}:${info.size}:${Math.round(info.mtimeMs)}:h264v2`)
    .digest('hex')
    .slice(0, 24)
  const outPath = join(cacheDir, `${key}-h264.mp4`)

  return withSingleFlightMediaJob(outPath, async () => {
    try {
      const cachedInfo = await stat(outPath)
      if (cachedInfo.isFile() && cachedInfo.size > 0) {
        return { filePath: outPath, size: cachedInfo.size, mime: 'video/mp4' }
      }
    } catch { }

    await mkdir(cacheDir, { recursive: true })
    const tmpOut = join(cacheDir, `${key}.tmp-${randomBytes(3).toString('hex')}.mp4`)
    const evenScaleFilter = "scale='min(1920,trunc(iw/2)*2)':-2,format=yuv420p"
    let converted = false

    // 1. macOS Apple Silicon / Intel VideoToolbox hardware H.264 encoder (5-10x faster, ~0% CPU contention)
    if (platform === 'darwin') {
      try {
        await execImpl(
          'ffmpeg',
          [
            '-y',
            '-protocol_whitelist',
            'file',
            '-i',
            realFile,
            '-vf',
            evenScaleFilter,
            '-c:v',
            'h264_videotoolbox',
            '-profile:v',
            'high',
            '-b:v',
            '4M',
            '-allow_sw',
            '1',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            tmpOut,
          ],
          { timeout: 55_000 },
        )
        converted = true
      } catch {
        await rm(tmpOut, { force: true }).catch(() => { })
      }
    }

    // 2. Cross-platform FFmpeg libx264 (Linux / Windows / macOS software fallback)
    if (!converted) {
      try {
        await execImpl(
          'ffmpeg',
          [
            '-y',
            '-protocol_whitelist',
            'file',
            '-i',
            realFile,
            '-vf',
            evenScaleFilter,
            '-c:v',
            'libx264',
            '-profile:v',
            'high',
            '-pix_fmt',
            'yuv420p',
            '-preset',
            'veryfast',
            '-crf',
            '24',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            tmpOut,
          ],
          { timeout: 55_000 },
        )
        converted = true
      } catch {
        await rm(tmpOut, { force: true }).catch(() => { })
      }
    }

    // 3. Zero-dependency macOS built-in avconvert fallback (ships on every Mac even without Homebrew/FFmpeg)
    if (!converted && platform === 'darwin') {
      try {
        await execImpl(
          '/usr/bin/avconvert',
          ['--source', realFile, '--output', tmpOut, '--preset', 'Preset1920x1080', '--replace'],
          { timeout: 55_000 },
        )
        converted = true
      } catch {
        await rm(tmpOut, { force: true }).catch(() => { })
      }
    }

    if (!converted) {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
    try {
      const outInfo = await stat(tmpOut)
      if (!outInfo.isFile() || outInfo.size === 0) {
        await rm(tmpOut, { force: true }).catch(() => { })
        return null
      }
      await rename(tmpOut, outPath)
      void pruneMediaCacheDir(cacheDir)
      return { filePath: outPath, size: outInfo.size, mime: 'video/mp4' }
    } catch {
      await rm(tmpOut, { force: true }).catch(() => { })
      return null
    }
  })
}

export function parseHttpByteRange(rangeHeader, totalSize, maxChunkBytes = DEFAULT_STREAM_CHUNK_BYTES) {
  const raw = String(rangeHeader || '').trim()
  if (!raw || !raw.toLowerCase().startsWith('bytes=')) return null
  if (totalSize <= 0) return { ok: false, unsatisfied: true }
  const spec = raw.slice(6).split(',')[0].trim()
  const dashIdx = spec.indexOf('-')
  if (dashIdx === -1) return null
  const startStr = spec.slice(0, dashIdx).trim()
  const endStr = spec.slice(dashIdx + 1).trim()

  if (!startStr && endStr) {
    const suffixLen = Number.parseInt(endStr, 10)
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { ok: false, unsatisfied: true }
    const start = Math.max(0, totalSize - suffixLen)
    const end = Math.min(totalSize - 1, start + maxChunkBytes * 2 - 1)
    return { ok: true, start, end }
  }

  const start = Number.parseInt(startStr, 10)
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return { ok: false, unsatisfied: true }
  }
  if (!endStr) {
    const end = Math.min(totalSize - 1, start + maxChunkBytes - 1)
    return { ok: true, start, end }
  }
  const requestedEnd = Number.parseInt(endStr, 10)
  if (!Number.isFinite(requestedEnd) || requestedEnd < start) {
    return { ok: false, unsatisfied: true }
  }
  const cappedEnd = Math.min(totalSize - 1, requestedEnd, start + maxChunkBytes * 2 - 1)
  return { ok: true, start, end: cappedEnd }
}

export async function readWorkspaceFileFastMeta(
  workspaceRoot,
  relPath = '',
  { extraRoots = [], memberArtifactRoots = [], sessionReferencedFiles = null, strictRootDenied = false, strictWorkspaceOnly = false, scopedTicket = false, execImpl = execFileAsync } = {},
) {
  try {
    const resolved = await resolveWorkspaceOrArtifactFile(workspaceRoot, relPath, {
      extraRoots,
      memberArtifactRoots,
      sessionReferencedFiles,
      strictRootDenied,
      strictWorkspaceOnly,
      scopedTicket,
    })
    if (!resolved.ok) return resolved
    const { realFile, info, returnRelPath, ext, name } = resolved
    const mtimeMs = Math.round(info.mtimeMs)
    const etag = `W/"${info.size.toString(16)}-${mtimeMs.toString(16)}"`

    if (VIDEO_MIME[ext]) {
      const [videoProbe, hlsAvailable] = await Promise.all([
        probeVideoCompatibility(realFile, info, ext).catch(() => null),
        isFfmpegAvailable({ execImpl }).catch(() => false),
      ])
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'video',
        mime: VIDEO_MIME[ext],
        size: info.size,
        mtimeMs,
        etag,
        hlsAvailable: Boolean(hlsAvailable),
        ...(videoProbe ? { videoProbe } : {}),
      }
    }

    if (IMAGE_MIME[ext]) {
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'image',
        mime: IMAGE_MIME[ext],
        size: info.size,
        mtimeMs,
        etag,
      }
    }

    const truncated = info.size > MAX_PREVIEW_BYTES
    let slice
    if (truncated) {
      const fh = await open(realFile, 'r')
      try {
        const buf = Buffer.allocUnsafe(MAX_PREVIEW_BYTES)
        const { bytesRead } = await fh.read(buf, 0, MAX_PREVIEW_BYTES, 0)
        slice = buf.subarray(0, bytesRead)
      } finally {
        await fh.close()
      }
    } else {
      slice = await readFile(realFile)
    }

    if (slice.includes(0)) {
      return {
        ok: true,
        relPath: returnRelPath,
        name,
        ext,
        kind: 'binary',
        size: info.size,
        mtimeMs,
        etag,
        content: `[二进制文件，大小 ${info.size} 字节，不支持直接文本预览]`,
      }
    }

    return {
      ok: true,
      relPath: returnRelPath,
      name,
      ext,
      kind: 'text',
      size: info.size,
      mtimeMs,
      etag,
      truncated,
      content: redactText(slice.toString('utf8')),
    }
  } catch (error) {
    return { ok: false, error: error?.message || '读取文件失败' }
  }
}

export async function prepareWorkspaceFileStream(
  workspaceRoot,
  relPath = '',
  {
    rangeHeader = '',
    ifNoneMatch = '',
    thumb = false,
    transcode = false,
    fastPreview = false,
    download = false,
    raw = false,
    skipChunkCap = false,
    dshHome = '',
    extraRoots = [],
    memberArtifactRoots = [],
    sessionReferencedFiles = null,
    strictRootDenied = false,
    strictWorkspaceOnly = false,
    scopedTicket = false,
    maxChunkBytes = DEFAULT_STREAM_CHUNK_BYTES,
    execImpl = execFileAsync,
    platform = process.platform,
  } = {},
) {
  const resolved = await resolveWorkspaceOrArtifactFile(workspaceRoot, relPath, {
    extraRoots,
    memberArtifactRoots,
    sessionReferencedFiles,
    strictRootDenied,
    strictWorkspaceOnly,
    scopedTicket,
    isStream: true,
  })
  if (!resolved.ok) return { ok: false, status: resolved.status || 404, error: resolved.error }
  const { realFile, info, returnRelPath, ext, name } = resolved

  let streamFile = realFile
  let streamSize = info.size
  let streamMime = resolveStreamMime(ext, { download, isText: false })
  let variant = 'orig'
  let transcodeUnavailable = false

  if (thumb && IMAGE_MIME[ext] && !download && !raw) {
    const th = await getOrCreateSmartThumbnail(realFile, info, ext, { dshHome, execImpl })
    if (th) {
      streamFile = th.filePath
      streamSize = th.size
      streamMime = th.mime
      variant = 'th'
    }
  } else if (VIDEO_MIME[ext] && !download && !raw) {
    if (transcode) {
      const tc = await getOrCreateCompatibleMp4(realFile, info, { dshHome, execImpl, platform })
      if (tc) {
        streamFile = tc.filePath
        streamSize = tc.size
        streamMime = tc.mime
        variant = 'tc'
      } else {
        transcodeUnavailable = true
      }
    } else if (fastPreview && info.size > 4 * 1024 * 1024) {
      const probe = await probeVideoCompatibility(realFile, info, ext).catch(() => null)
      // Never block >20 MiB already-compatible faststart MP4s on whole-file ffmpeg re-encoding (use HLS for large videos!)
      const skipWholeFilePreviewEncode = Boolean(probe?.hasMoov && probe?.universalDirectPlay && info.size > 20 * 1024 * 1024)
      const pv = skipWholeFilePreviewEncode
        ? null
        : await getOrCreateFastPreviewMp4(realFile, info, { dshHome, execImpl, platform })
      if (pv) {
        streamFile = pv.filePath
        streamSize = pv.size
        streamMime = pv.mime
        variant = 'pv'
      } else if (probe?.strategy === 'remux') {
        const remuxed = await getOrCreateFastRemuxMp4(realFile, info, { dshHome, execImpl })
        if (remuxed) {
          streamFile = remuxed.filePath
          streamSize = remuxed.size
          streamMime = remuxed.mime
          variant = 'remux'
        }
      } else if (probe?.strategy === 'transcode') {
        const tc = await getOrCreateCompatibleMp4(realFile, info, { dshHome, execImpl, platform })
        if (tc) {
          streamFile = tc.filePath
          streamSize = tc.size
          streamMime = tc.mime
          variant = 'tc'
        } else {
          transcodeUnavailable = true
        }
      }
    } else {
      const probe = await probeVideoCompatibility(realFile, info, ext).catch(() => null)
      if (probe?.strategy === 'remux') {
        const remuxed = await getOrCreateFastRemuxMp4(realFile, info, { dshHome, execImpl })
        if (remuxed) {
          streamFile = remuxed.filePath
          streamSize = remuxed.size
          streamMime = remuxed.mime
          variant = 'remux'
        } else if (ext === '.mov') {
          const tc = await getOrCreateCompatibleMp4(realFile, info, { dshHome, execImpl, platform })
          if (tc) {
            streamFile = tc.filePath
            streamSize = tc.size
            streamMime = tc.mime
            variant = 'tc'
          } else {
            transcodeUnavailable = true
          }
        }
      } else if (probe?.strategy === 'transcode') {
        const tc = await getOrCreateCompatibleMp4(realFile, info, { dshHome, execImpl, platform })
        if (tc) {
          streamFile = tc.filePath
          streamSize = tc.size
          streamMime = tc.mime
          variant = 'tc'
        } else {
          transcodeUnavailable = true
        }
      }
    }
  }

  const isThumb = variant === 'th'
  const transcoded = variant === 'tc' || variant === 'pv'
  const remuxed = variant === 'remux'
  const mtimeMs = Math.round(info.mtimeMs)
  const etag = `W/"${info.size.toString(16)}-${mtimeMs.toString(16)}-${variant}"`

  if (!rangeHeader && ifNoneMatch && String(ifNoneMatch).trim() === etag) {
    return {
      ok: true,
      status: 304,
      relPath: returnRelPath,
      name,
      mime: streamMime,
      etag,
      variant,
      isThumb,
      transcoded,
      remuxed,
      transcodeUnavailable,
      byteLength: 0,
      headers: {
        etag,
        'cache-control': 'private, max-age=86400',
      },
      buffer: Buffer.alloc(0),
    }
  }

  const baseHeaders = {
    'content-type': streamMime,
    'accept-ranges': 'bytes',
    etag,
    'cache-control': 'private, max-age=86400',
  }

  if (streamSize === 0) {
    return {
      ok: true,
      status: 200,
      relPath: returnRelPath,
      name,
      mime: streamMime,
      etag,
      variant,
      isThumb,
      transcoded,
      remuxed,
      transcodeUnavailable,
      byteLength: 0,
      headers: { ...baseHeaders, 'content-length': '0' },
      buffer: Buffer.alloc(0),
    }
  }

  const isVideoPlayback = Boolean(VIDEO_MIME[ext]) && !download
  const effectiveRangeCap = skipChunkCap
    ? Math.max(streamSize, maxChunkBytes)
    : isVideoPlayback
      ? 1024 * 1024 // parseHttpByteRange uses 2x for closed ranges -> 2 MiB max per HTTP video slice (eliminates Cloud Run 60s GFE buffering 504s!)
      : maxChunkBytes

  // Text files (non-image, non-video) MUST undergo secret redaction BEFORE any Range slicing
  // so callers cannot bypass redactText() by sending a Range: bytes=0- header.
  if (!IMAGE_MIME[ext] && !VIDEO_MIME[ext] && streamSize <= 16 * 1024 * 1024) {
    const fullBuf = await readFile(streamFile)
    if (!fullBuf.includes(0)) {
      const redacted = Buffer.from(redactText(fullBuf.toString('utf8')), 'utf8')
      const textMime = resolveStreamMime(ext, { download, isText: true })
      const parsedTextRange = parseHttpByteRange(rangeHeader, redacted.length, effectiveRangeCap)
      if (parsedTextRange) {
        if (!parsedTextRange.ok) {
          const contentRange = `bytes */${redacted.length}`
          return {
            ok: false,
            status: 416,
            contentRange,
            headers: { 'content-range': contentRange },
            error: 'Requested Range Not Satisfiable',
          }
        }
        const { start, end } = parsedTextRange
        const slice = redacted.subarray(start, end + 1)
        const contentRange = `bytes ${start}-${end}/${redacted.length}`
        return {
          ok: true,
          status: 206,
          relPath: returnRelPath,
          name,
          mime: textMime,
          etag,
          variant,
          isThumb,
          transcoded,
          remuxed,
          transcodeUnavailable,
          contentRange,
          byteLength: slice.length,
          headers: {
            ...baseHeaders,
            'content-type': textMime,
            'content-range': contentRange,
            'content-length': String(slice.length),
          },
          buffer: slice,
        }
      }
      return {
        ok: true,
        status: 200,
        relPath: returnRelPath,
        name,
        mime: textMime,
        etag,
        variant,
        isThumb,
        transcoded,
        remuxed,
        transcodeUnavailable,
        byteLength: redacted.length,
        headers: {
          ...baseHeaders,
          'content-type': textMime,
          'content-length': String(redacted.length),
        },
        buffer: redacted,
      }
    }
  }

  const parsedRange = parseHttpByteRange(rangeHeader, streamSize, effectiveRangeCap)
  if (parsedRange) {
    if (!parsedRange.ok) {
      const contentRange = `bytes */${streamSize}`
      return {
        ok: false,
        status: 416,
        contentRange,
        headers: { 'content-range': contentRange },
        error: 'Requested Range Not Satisfiable',
      }
    }
    let { start, end } = parsedRange
    // For initial video playback probe (Safari sends Range: bytes=0-<entire-file>), cap first slice at 1 MiB so frame 1 starts in ~1-3s!
    if (!skipChunkCap && isVideoPlayback && start === 0 && end - start + 1 > 1024 * 1024) {
      end = Math.min(streamSize - 1, 1024 * 1024 - 1)
    }
    const chunkLen = end - start + 1
    const contentRange = `bytes ${start}-${end}/${streamSize}`
    return {
      ok: true,
      status: 206,
      relPath: returnRelPath,
      name,
      mime: streamMime,
      etag,
      variant,
      isThumb,
      transcoded,
      remuxed,
      transcodeUnavailable,
      contentRange,
      byteLength: chunkLen,
      headers: {
        ...baseHeaders,
        'content-range': contentRange,
        'content-length': String(chunkLen),
      },
      streamSpec: { filePath: streamFile, start, end },
    }
  }

  // Non-Range GET: cap video playback at 2 MiB and general downloads at 16 MiB (unless P2P skipChunkCap is true)
  const maxNonRange = skipChunkCap
    ? streamSize
    : isVideoPlayback
      ? 2 * 1024 * 1024
      : 16 * 1024 * 1024
  if (streamSize > maxNonRange) {
    const end = maxNonRange - 1
    const contentRange = `bytes 0-${end}/${streamSize}`
    return {
      ok: true,
      status: 206,
      relPath: returnRelPath,
      name,
      mime: streamMime,
      etag,
      variant,
      isThumb,
      transcoded,
      remuxed,
      transcodeUnavailable,
      contentRange,
      byteLength: maxNonRange,
      headers: {
        ...baseHeaders,
        'content-range': contentRange,
        'content-length': String(maxNonRange),
      },
      streamSpec: { filePath: streamFile, start: 0, end },
    }
  }

  // Small text files (non-image, non-video) still undergo secret redaction
  if (!IMAGE_MIME[ext] && !VIDEO_MIME[ext]) {
    const fullBuf = await readFile(streamFile)
    if (!fullBuf.includes(0)) {
      const redacted = Buffer.from(redactText(fullBuf.toString('utf8')), 'utf8')
      const textMime = resolveStreamMime(ext, { download, isText: true })
      return {
        ok: true,
        status: 200,
        relPath: returnRelPath,
        name,
        mime: textMime,
        etag,
        variant,
        isThumb,
        transcoded,
        remuxed,
        transcodeUnavailable,
        byteLength: redacted.length,
        headers: {
          ...baseHeaders,
          'content-type': textMime,
          'content-length': String(redacted.length),
        },
        buffer: redacted,
      }
    }
    return {
      ok: true,
      status: 200,
      relPath: returnRelPath,
      name,
      mime: streamMime,
      etag,
      variant,
      isThumb,
      transcoded,
      remuxed,
      transcodeUnavailable,
      byteLength: fullBuf.length,
      headers: {
        ...baseHeaders,
        'content-length': String(fullBuf.length),
        'content-disposition': `inline; filename="${encodeURIComponent(name)}"`,
      },
      buffer: fullBuf,
    }
  }

  return {
    ok: true,
    status: 200,
    relPath: returnRelPath,
    name,
    mime: streamMime,
    etag,
    variant,
    isThumb,
    origSize: info.size,
    transcoded,
    remuxed,
    transcodeUnavailable,
    byteLength: streamSize,
    headers: {
      ...baseHeaders,
      'content-length': String(streamSize),
      'content-disposition': `inline; filename="${encodeURIComponent(name)}"`,
    },
    streamSpec: { filePath: streamFile, start: 0, end: streamSize - 1 },
  }
}

export { pruneHlsCacheDir, stopAllHlsEncoders }

export async function prepareWorkspaceHlsRequest(
  workspaceRoot,
  relPath = '',
  {
    item = 'index.m3u8',
    raw = false,
    quality = '',
    dshHome = '',
    extraRoots = [],
    memberArtifactRoots = [],
    sessionReferencedFiles = null,
    strictRootDenied = false,
    strictWorkspaceOnly = false,
    scopedTicket = false,
    execImpl = execFileAsync,
    spawnImpl = undefined,
    platform = process.platform,
  } = {},
) {
  try {
    const resolved = await resolveWorkspaceOrArtifactFile(workspaceRoot, relPath, {
      extraRoots,
      memberArtifactRoots,
      sessionReferencedFiles,
      strictRootDenied,
      strictWorkspaceOnly,
      scopedTicket,
    })
    if (!resolved.ok) return { ok: false, status: resolved.status || 404, error: resolved.error }
    const { realFile, info, ext } = resolved
    if (!VIDEO_MIME[ext]) {
      return { ok: false, status: 400, error: 'Not a supported video file' }
    }
    const videoProbe = await probeVideoCompatibility(realFile, info, ext).catch(() => null)
    if (item === 'index.m3u8') {
      return prepareWorkspaceHlsPlaylist(resolved, {
        videoProbe,
        raw,
        quality,
        dshHome,
        execImpl,
        ...(spawnImpl ? { spawnImpl } : {}),
        platform,
      })
    }
    return prepareWorkspaceHlsSegment(resolved, item, {
      videoProbe,
      raw,
      quality,
      dshHome,
      execImpl,
      ...(spawnImpl ? { spawnImpl } : {}),
      platform,
    })
  } catch (error) {
    return { ok: false, status: 500, error: error?.message || 'HLS 切片流准备失败' }
  }
}

export async function openWorkspaceFileStream(workspaceRoot, relPath = '', options = {}) {
  try {
    const prep = await prepareWorkspaceFileStream(workspaceRoot, relPath, options)
    if (!prep.ok || prep.buffer !== undefined || !prep.streamSpec) {
      return prep
    }
    const { filePath, start, end } = prep.streamSpec
    const { streamSpec: _ignored, ...rest } = prep
    return {
      ...rest,
      createBodyStream: () => createReadStream(filePath, { start, end }),
    }
  } catch (error) {
    return { ok: false, status: 404, error: error?.message || '读取文件流失败' }
  }
}

export async function readWorkspaceFileStreamChunk(workspaceRoot, relPath = '', options = {}) {
  try {
    const prep = await prepareWorkspaceFileStream(workspaceRoot, relPath, options)
    if (!prep.ok || prep.buffer !== undefined || !prep.streamSpec) {
      return prep
    }
    const { filePath, start, end } = prep.streamSpec
    const { streamSpec: _ignored, ...rest } = prep
    const chunkLen = end - start + 1
    const fh = await open(filePath, 'r')
    let buf
    try {
      const rawBuf = Buffer.allocUnsafe(chunkLen)
      const { bytesRead } = await fh.read(rawBuf, 0, chunkLen, start)
      buf = rawBuf.subarray(0, bytesRead)
    } finally {
      await fh.close()
    }
    return {
      ...rest,
      byteLength: buf.length,
      buffer: buf,
    }
  } catch (error) {
    return { ok: false, status: 404, error: error?.message || '读取文件流失败' }
  }
}

async function resolveRealRoot(workspaceRoot) {
  const root = resolve(workspaceRoot)
  try {
    return await realpath(root)
  } catch {
    return root
  }
}

async function resolveSafeTarget(realRoot, candidatePath) {
  if (candidatePath !== realRoot && !candidatePath.startsWith(realRoot + sep)) {
    throw new Error('拒绝越界访问工作区外部路径')
  }
  let real
  try {
    real = await realpath(candidatePath)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('文件或目录不存在')
    throw error
  }
  if (real !== realRoot && !real.startsWith(realRoot + sep)) {
    throw new Error('拒绝通过符号链接越界访问工作区外部文件')
  }
  return real
}

const MAX_ATTACHMENTS_PER_CMD = 4
export const MAX_SINGLE_ATTACHMENT_BYTES = 20 * 1024 * 1024

const BLOCKED_UPLOAD_EXTS = new Set([
  '.exe', '.msi', '.dmg', '.pkg', '.app', '.bat', '.cmd', '.com',
  '.scr', '.vbs', '.vbe', '.ps1', '.sh', '.zsh', '.bash', '.csh',
  '.dll', '.so', '.dylib', '.jar', '.apk', '.ipa',
])

const EXTRA_UPLOAD_DOC_MIME = {
  '.rtf': 'application/rtf',
  '.pages': 'application/vnd.apple.pages',
  '.key': 'application/vnd.apple.keynote',
  '.numbers': 'application/vnd.apple.numbers',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.jsx': 'text/javascript',
  '.py': 'text/x-python',
  '.sql': 'text/sql',
  '.ini': 'text/plain',
  '.toml': 'text/plain',
  '.7z': 'application/x-7z-compressed',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
}

function isLikelyUtf8TextBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false
  const sampleLen = Math.min(buf.length, 4096)
  let ctrlCount = 0
  for (let i = 0; i < sampleLen; i += 1) {
    const b = buf[i]
    if (b === 0x00) return false
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) ctrlCount += 1
  }
  return ctrlCount / sampleLen < 0.05
}

export function detectAttachmentFormat(buf, mimeType = '', name = '') {
  const m = String(mimeType || '').toLowerCase().trim()
  const ext = extname(String(name || '')).toLowerCase()

  if (ext && BLOCKED_UPLOAD_EXTS.has(ext)) {
    return { blocked: true, ext, mime: m || 'application/octet-stream', isImage: false }
  }

  // 1. Magic-byte detection (highest confidence)
  if (Buffer.isBuffer(buf) && buf.length >= 4) {
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { ext: '.png', mime: 'image/png', isImage: true }
    }
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: '.jpg', mime: 'image/jpeg', isImage: true }
    }
    // GIF: GIF87a / GIF89a
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
      return { ext: '.gif', mime: 'image/gif', isImage: true }
    }
    // WebP: RIFF....WEBP
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { ext: '.webp', mime: 'image/webp', isImage: true }
    }
    // ISO Base Media (HEIC / HEIF / AVIF)
    if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buf.subarray(8, 12).toString('ascii').toLowerCase()
      if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) {
        return { ext: '.heic', mime: 'image/heic', isImage: true }
      }
      if (['avif', 'avis'].includes(brand)) {
        return { ext: '.avif', mime: 'image/avif', isImage: true }
      }
    }
    // PDF: %PDF-
    if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
      return { ext: '.pdf', mime: 'application/pdf', isImage: false }
    }
    // RTF: {\rtf
    if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '{\\rtf') {
      return { ext: '.rtf', mime: 'application/rtf', isImage: false }
    }
    // ZIP / OOXML (DOCX, PPTX, XLSX, iWork, OpenDocument)
    if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) {
      if (ext === '.docx' || m.includes('wordprocessingml')) {
        return { ext: '.docx', mime: DOCUMENT_MIME['.docx'], isImage: false }
      }
      if (ext === '.pptx' || m.includes('presentationml')) {
        return { ext: '.pptx', mime: DOCUMENT_MIME['.pptx'], isImage: false }
      }
      if (ext === '.xlsx' || m.includes('spreadsheetml')) {
        return { ext: '.xlsx', mime: DOCUMENT_MIME['.xlsx'], isImage: false }
      }
      if (['.pages', '.key', '.numbers', '.odt', '.ods', '.odp'].includes(ext)) {
        return { ext, mime: EXTRA_UPLOAD_DOC_MIME[ext] || 'application/octet-stream', isImage: false }
      }
      return { ext: '.zip', mime: 'application/zip', isImage: false }
    }
    // Legacy Microsoft Office OLE2 Compound Document (.doc / .ppt / .xls)
    if (
      buf.length >= 8 &&
      buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 &&
      buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1
    ) {
      if (ext === '.ppt' || m.includes('powerpoint')) return { ext: '.ppt', mime: DOCUMENT_MIME['.ppt'], isImage: false }
      if (ext === '.xls' || m.includes('excel')) return { ext: '.xls', mime: DOCUMENT_MIME['.xls'], isImage: false }
      return { ext: '.doc', mime: DOCUMENT_MIME['.doc'], isImage: false }
    }
  }

  // 2. Explicit image MIME or extension
  if (m.includes('heic') || m.includes('heif') || ext === '.heic' || ext === '.heif') {
    return { ext: '.heic', mime: 'image/heic', isImage: true }
  }
  if (m === 'image/png' || ext === '.png') return { ext: '.png', mime: 'image/png', isImage: true }
  if (m === 'image/webp' || ext === '.webp') return { ext: '.webp', mime: 'image/webp', isImage: true }
  if (m === 'image/gif' || ext === '.gif') return { ext: '.gif', mime: 'image/gif', isImage: true }
  if (m === 'image/svg+xml' || ext === '.svg') return { ext: '.svg', mime: 'image/svg+xml', isImage: true }
  if (m === 'image/bmp' || ext === '.bmp') return { ext: '.bmp', mime: 'image/bmp', isImage: true }
  if (m === 'image/avif' || ext === '.avif') return { ext: '.avif', mime: 'image/avif', isImage: true }
  if (m === 'image/jpeg' || m === 'image/jpg' || ext === '.jpg' || ext === '.jpeg' || m.startsWith('image/')) {
    return { ext: '.jpg', mime: 'image/jpeg', isImage: true }
  }

  // 3. Explicit safe document / text / media extension
  if (ext && (DOCUMENT_MIME[ext] || EXTRA_UPLOAD_DOC_MIME[ext] || AUDIO_MIME[ext] || VIDEO_MIME[ext])) {
    return {
      ext,
      mime: DOCUMENT_MIME[ext] || EXTRA_UPLOAD_DOC_MIME[ext] || AUDIO_MIME[ext] || VIDEO_MIME[ext],
      isImage: false,
    }
  }

  // 4. MIME-based document fallback (e.g. extensionless iOS Files items like "文本")
  if (m.includes('pdf')) return { ext: '.pdf', mime: 'application/pdf', isImage: false }
  if (m.includes('wordprocessingml')) return { ext: '.docx', mime: DOCUMENT_MIME['.docx'], isImage: false }
  if (m.includes('msword')) return { ext: '.doc', mime: DOCUMENT_MIME['.doc'], isImage: false }
  if (m.includes('presentationml')) return { ext: '.pptx', mime: DOCUMENT_MIME['.pptx'], isImage: false }
  if (m.includes('ms-powerpoint')) return { ext: '.ppt', mime: DOCUMENT_MIME['.ppt'], isImage: false }
  if (m.includes('spreadsheetml')) return { ext: '.xlsx', mime: DOCUMENT_MIME['.xlsx'], isImage: false }
  if (m.includes('ms-excel')) return { ext: '.xls', mime: DOCUMENT_MIME['.xls'], isImage: false }
  if (m.includes('markdown')) return { ext: '.md', mime: 'text/markdown', isImage: false }
  if (m.includes('csv')) return { ext: '.csv', mime: 'text/csv', isImage: false }
  if (m.includes('json')) return { ext: '.json', mime: 'application/json', isImage: false }
  if (m.includes('html')) return { ext: '.html', mime: 'text/html', isImage: false }
  if (m.includes('xml')) return { ext: '.xml', mime: 'application/xml', isImage: false }
  if (m.includes('rtf')) return { ext: '.rtf', mime: 'application/rtf', isImage: false }
  if (m.startsWith('text/')) return { ext: '.txt', mime: m, isImage: false }
  if (m.includes('zip')) return { ext: '.zip', mime: 'application/zip', isImage: false }

  // 5. Extensionless UTF-8 text sniff vs safe generic binary
  if (isLikelyUtf8TextBuffer(buf)) {
    return { ext: '.txt', mime: 'text/plain', isImage: false }
  }
  return { ext: '.bin', mime: m || 'application/octet-stream', isImage: false }
}

/**
 * Persist mobile-uploaded image and document attachments (PDF, Word, PPT, Excel, TXT, MD, etc.)
 * to the target workspace (`.dsh-uploads`) and (when targeting Antigravity IDE) to the conversation's
 * `.user_uploaded` brain directory so all harnesses can inspect them directly.
 */
export async function persistCommandAttachments(
  attachments,
  { cwd = '', dshHome = '', agentId = '', now = Date.now() } = {},
) {
  const rawList = Array.isArray(attachments) ? attachments : []
  const list = rawList.slice(0, MAX_ATTACHMENTS_PER_CMD)
  const savedFiles = []
  const errors = []
  let rejectedCount = Math.max(0, rawList.length - list.length)

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]
    if (!item || typeof item !== 'object') {
      rejectedCount += 1
      errors.push(`附件 #${i + 1} 格式无效`)
      continue
    }
    const rawB64 = String(item.dataBase64 || item.base64 || '').trim()
    if (!rawB64) {
      rejectedCount += 1
      errors.push(`附件 ${item.name || `#${i + 1}`} 内容为空`)
      continue
    }
    const cleanB64 = rawB64.replace(/^data:[^;]+;base64,/i, '')
    let buf
    try {
      buf = Buffer.from(cleanB64, 'base64')
    } catch {
      rejectedCount += 1
      errors.push(`附件 ${item.name || `#${i + 1}`} Base64 解码失败`)
      continue
    }
    if (!buf || buf.length === 0) {
      rejectedCount += 1
      errors.push(`附件 ${item.name || `#${i + 1}`} 解码后为空`)
      continue
    }
    if (buf.length > MAX_SINGLE_ATTACHMENT_BYTES) {
      rejectedCount += 1
      errors.push(`附件 ${item.name || `#${i + 1}`} 超过 20MB 上限`)
      continue
    }

    const detected = detectAttachmentFormat(buf, item.mimeType || item.mime, item.name)
    if (detected.blocked) {
      rejectedCount += 1
      errors.push(`安全策略拒绝上传可执行或脚本文件 (${detected.ext})`)
      continue
    }
    let ext = detected.ext
    let effectiveMime = detected.mime
    const isImage = Boolean(detected.isImage)
    const fallbackStem = isImage ? `screenshot_${i + 1}` : `file_${i + 1}`
    const rawBase = basename(String(item.name || fallbackStem), extname(String(item.name || '')))
      .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_')
      .slice(0, 48) || fallbackStem
    const shortHex = randomBytes(3).toString('hex')
    let fileName = `mobile-${now}-${i + 1}-${rawBase}${ext}`

    let primaryPath = ''
    if (cwd) {
      try {
        const wsUploadDir = join(resolve(cwd), '.dsh-uploads')
        await mkdir(wsUploadDir, { recursive: true })
        // Ensure git never tracks .dsh-uploads in any project workspace
        const gitignorePath = join(wsUploadDir, '.gitignore')
        try {
          await writeFile(gitignorePath, '*\n', { flag: 'wx' })
        } catch { }
        const candidate = join(wsUploadDir, fileName)
        await writeFile(candidate, buf, { mode: 0o600 })
        primaryPath = candidate
      } catch {
        primaryPath = ''
      }
    }
    if (!primaryPath) {
      try {
        const fallbackDir = join(resolve(dshHome || '/tmp'), 'uploads')
        await mkdir(fallbackDir, { recursive: true })
        const candidate = join(fallbackDir, fileName)
        await writeFile(candidate, buf, { mode: 0o600 })
        primaryPath = candidate
      } catch (err) {
        rejectedCount += 1
        errors.push(`附件 ${item.name || `#${i + 1}`} 写入磁盘失败: ${err?.message || err}`)
        continue
      }
    }

    // If raw HEIC image was uploaded on macOS, convert it to JPEG via /usr/bin/sips so Codex (-i) & Claude can read it
    if (isImage && ext === '.heic' && process.platform === 'darwin' && primaryPath) {
      const convertedPath = primaryPath.replace(/\.heic$/i, '.jpg')
      try {
        await execFileAsync('/usr/bin/sips', ['-s', 'format', 'jpeg', primaryPath, '--out', convertedPath])
        buf = await readFile(convertedPath)
        await rm(primaryPath, { force: true })
        primaryPath = convertedPath
        ext = '.jpg'
        effectiveMime = 'image/jpeg'
        fileName = basename(convertedPath)
      } catch {
        // Keep .heic file if sips conversion is unavailable
      }
    }

    let brainPath = ''
    const targetId = String(agentId || '')
    if (targetId.startsWith('agy-ide:') && process.env.HOME) {
      const rawConvId = targetId.slice('agy-ide:'.length).trim()
      if (rawConvId && !rawConvId.includes('/') && !rawConvId.includes('..')) {
        try {
          const agyUploadDir = join(
            process.env.HOME,
            '.gemini',
            'antigravity',
            'brain',
            rawConvId,
            '.user_uploaded',
          )
          await mkdir(agyUploadDir, { recursive: true })
          const candidate = join(agyUploadDir, `media_${now}_${shortHex}${ext}`)
          await writeFile(candidate, buf, { mode: 0o600 })
          brainPath = candidate
        } catch {
          brainPath = ''
        }
      }
    }

    const displayName = String(item.name || fileName).trim() || fileName
    savedFiles.push({
      name: displayName,
      fileName,
      ext,
      isImage,
      mimeType: effectiveMime,
      size: buf.length,
      path: primaryPath,
      brainPath,
      preferredPath: primaryPath || brainPath,
    })
  }

  // Only pass real images to vision/image-only harness APIs (e.g. Codex -i, Antigravity image blocks)
  const imagePaths = savedFiles.filter(f => f.isImage).map(f => f.preferredPath)
  const filePaths = savedFiles.map(f => f.preferredPath)
  const enrichPrompt = (baseText = '') => {
    const allImages = savedFiles.length > 0 && savedFiles.every(f => f.isImage)
    const allDocs = savedFiles.length > 0 && savedFiles.every(f => !f.isImage)
    const defaultPrompt = allImages
      ? '请查看我从手机上传的图片并帮我分析处理：'
      : allDocs
        ? '请查看我从手机上传的文件并帮我分析处理：'
        : '请查看我从手机上传的附件并帮我分析处理：'
    const cleanBase = String(baseText ?? '').trim() || defaultPrompt
    if (savedFiles.length === 0) return cleanBase
    const lines = savedFiles.map((f, idx) => {
      const extraBrain = f.brainPath && f.brainPath !== f.path ? ` (备用路径: ${f.brainPath})` : ''
      const labelKind = f.isImage ? '手机上传图片' : '手机上传文件'
      return `- 📎 ${labelKind} ${idx + 1} (${f.name}): ${f.path}${extraBrain}`
    })
    const header = allImages
      ? `[手机端上传图片附件 (${savedFiles.length} 张) — 已保存至本机，请直接读取查看]:`
      : allDocs
        ? `[手机端上传文件附件 (${savedFiles.length} 个) — 已保存至本机，请直接读取查看]:`
        : `[手机端上传附件 (${savedFiles.length} 个) — 已保存至本机，请直接读取查看]:`
    return `${cleanBase}\n\n${header}\n${lines.join('\n')}`
  }

  return {
    ok: rawList.length === 0 || savedFiles.length > 0,
    savedFiles,
    imagePaths,
    filePaths,
    rejectedCount,
    errors,
    error: errors[0] || '',
    enrichPrompt,
  }
}
