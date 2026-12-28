import { open, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { cleanForChat, redactText } from '../redact.js'
import { formatAntigravityTurnErrorNotice } from '../antigravity-acp.js'
import { AGY_IDE_PREFIX, extractCustomTitleValue, inferWorkspaceFromPath } from './shared-utils.js'
import {
  SILENT_TOOLS,
  buildArtifactDescriptor,
  buildPendingApprovalFromWaitingStep,
  extractLiveWaitingQuestionSpec,
  isBrainArtifactPath,
  parseAntigravityToolCalls,
  parseAntigravityUserInput,
} from './approval-and-tools.js'
import { parseSummaryModifiedMs, resolveAntigravityModelLabel } from './hub-rpc.js'

const truncatedStepContentCache = new Map()
const MAX_TRUNCATED_STEP_CACHE = 8
const TRUNCATED_STEP_CACHE_TTL_MS = 3 * 60_000
const MAX_PLUGIN_TOOL_EVENTS = 12

function extractTruncatedStepIndices(rawCompactText) {
  if (typeof rawCompactText !== 'string' || !rawCompactText.includes('"truncated_fields"')) {
    return null
  }
  const needed = new Set()
  const lines = rawCompactText.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line || !line.includes('"truncated_fields"')) continue
    const m = /"step_index"\s*:\s*(\d+)/.exec(line)
    if (m && m[1]) {
      needed.add(Number(m[1]))
    }
  }
  return needed
}

function parseLooseStringOrJson(val) {
  if (val === null || val === undefined) return ''
  if (typeof val === 'string') {
    const t = val.trim()
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        return JSON.parse(t)
      } catch {
        return t
      }
    }
    return t
  }
  return val
}

function compactMcpArgs(rawArgs) {
  const parsed = parseLooseStringOrJson(rawArgs)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  // Unwrap estimate_generation_cost({ tool, arguments: {...} }) so studio panel sees actual params directly
  const inner = parsed.arguments && typeof parsed.arguments === 'object' && !Array.isArray(parsed.arguments)
    ? parsed.arguments
    : parsed
  const out = {}
  if (typeof parsed.tool === 'string' && parsed.tool) out.tool = parsed.tool.slice(0, 64)
  for (const key of ['model', 'mode', 'resolution', 'aspect_ratio', 'quality', 'title', 'project_id', 'draft_id', 'query', 'folder_id', 'folder_name']) {
    if (typeof inner[key] === 'string' && inner[key].trim()) {
      out[key] = redactText(inner[key].trim()).slice(0, 120)
    }
  }
  if (typeof inner.duration === 'number' && Number.isFinite(inner.duration)) out.duration = inner.duration
  if (typeof inner.generate_audio === 'boolean') out.generate_audio = inner.generate_audio
  if (typeof inner.prompt === 'string' && inner.prompt.trim()) {
    out.prompt = redactText(inner.prompt.trim()).slice(0, 600)
  }
  for (const arrKey of ['image_ids', 'video_ids', 'audio_ids', 'node_ids']) {
    if (Array.isArray(inner[arrKey]) && inner[arrKey].length > 0) {
      out[arrKey] = inner[arrKey].map(v => redactText(String(v || '').trim()).slice(0, 120)).filter(Boolean).slice(0, 12)
    }
  }
  return out
}

function redactSafeUrl(raw = '') {
  const s = String(raw || '').trim()
  if (!s) return ''
  // Redact credentials/secrets (user:pass@, api_key=, access_token=, JWT, sk-...) while preserving normal signed CDN links
  return redactText(s).slice(0, 420)
}

function unwrapMcpJsonPayload(rawText, depth = 0) {
  if (depth > 2 || typeof rawText !== 'string' || !rawText.trim()) return null
  const stripped = rawText
    .replace(/^(?:(?:Created At|Completed At|Duration):[^\r\n]*\r?\n)+/i, '')
    .trim()
  if (!stripped.startsWith('{') && !stripped.startsWith('[')) return null
  let parsed
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return null
  }
  if (Array.isArray(parsed)) {
    // Unwrap MCP content-block wrapper: [{ type: "text", text: "{...}" }]
    const textBlocks = parsed
      .filter(b => b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string' && b.text.trim())
      .map(b => b.text.trim())
    if (textBlocks.length > 0) {
      for (const tb of textBlocks) {
        const inner = unwrapMcpJsonPayload(tb, depth + 1)
        if (inner) return inner
      }
      return null
    }
    // Wrap top-level array of asset/media objects cleanly
    if (parsed.length > 0 && parsed.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
      return { items: parsed }
    }
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  // Also unwrap { content: [{ type: "text", text: "{...}" }] } MCP envelope
  if (Array.isArray(parsed.content) && parsed.content.some(b => b?.type === 'text' && typeof b?.text === 'string')) {
    const inner = unwrapMcpJsonPayload(JSON.stringify(parsed.content), depth + 1)
    if (inner) return inner
  }
  return parsed
}

function compactMcpResultPayload(rawText) {
  const obj = unwrapMcpJsonPayload(rawText)
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const out = {}
  for (const k of [
    'status', 'tool', 'unit', 'project_id', 'project_name', 'project_url', 'image_id', 'top_up_url', 'task_id', 'next_action',
    'topic_id', 'title', 'summary', 'notice', 'message', 'verdict', 'error', 'next_turn_role', 'git_branch',
  ]) {
    if (typeof obj[k] === 'string' && obj[k].trim()) {
      out[k] = k.endsWith('_url') ? redactSafeUrl(obj[k]) : redactText(obj[k].trim()).slice(0, 260)
    }
  }
  let numCount = 0
  for (const [k, v] of Object.entries(obj)) {
    if (numCount >= 10) break
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    if (/^(?:estimated_[a-z0-9_]+|spendable_[a-z0-9_]+|cost|available|balance|credits|points|tokens|round|current_round|max_rounds|stepCount|message_id|count|total)$/i.test(k)) {
      out[k] = v
      numCount += 1
    }
  }
  for (const k of ['balance_covers', 'would_submit', 'has_more', 'ok', 'auto_relay']) {
    if (typeof obj[k] === 'boolean') out[k] = obj[k]
  }
  if (obj.topic && typeof obj.topic === 'object' && !Array.isArray(obj.topic)) {
    const tp = {}
    for (const tk of ['id', 'title', 'status', 'next_turn_role', 'git_branch']) {
      if (typeof obj.topic[tk] === 'string' && obj.topic[tk].trim()) {
        tp[tk] = redactText(obj.topic[tk].trim()).slice(0, 120)
      }
    }
    for (const nk of ['current_round', 'max_rounds']) {
      if (typeof obj.topic[nk] === 'number' && Number.isFinite(obj.topic[nk])) {
        tp[nk] = Math.round(obj.topic[nk])
      }
    }
    if (Object.keys(tp).length > 0) out.topic = tp
  }
  if (Array.isArray(obj.topics)) {
    out.topic_count = obj.topics.length
    const head = obj.topics[0]
    if (head && typeof head === 'object' && !Array.isArray(head) && !out.topic) {
      const tp = {
        ...(typeof head.id === 'string' && head.id.trim() ? { id: redactText(head.id.trim()).slice(0, 80) } : {}),
        ...(typeof head.title === 'string' && head.title.trim() ? { title: redactText(head.title.trim()).slice(0, 120) } : {}),
        ...(typeof head.status === 'string' && head.status.trim() ? { status: redactText(head.status.trim()).slice(0, 40) } : {}),
        ...(typeof head.current_round === 'number' && Number.isFinite(head.current_round) ? { current_round: Math.round(head.current_round) } : {}),
        ...(typeof head.max_rounds === 'number' && Number.isFinite(head.max_rounds) ? { max_rounds: Math.round(head.max_rounds) } : {}),
      }
      if (Object.keys(tp).length > 0) out.topic = tp
    }
  }
  if (obj.video && typeof obj.video === 'object' && !Array.isArray(obj.video)) {
    const vOut = {}
    if (typeof obj.video.ok === 'boolean') vOut.ok = obj.video.ok
    if (typeof obj.video.frameCount === 'number' && Number.isFinite(obj.video.frameCount)) vOut.frameCount = Math.round(obj.video.frameCount)
    if (typeof obj.video.bytes === 'number' && Number.isFinite(obj.video.bytes)) vOut.bytes = Math.round(obj.video.bytes)
    if (Object.keys(vOut).length > 0) out.video = vOut
  }
  if (Array.isArray(obj.screenshots) && obj.screenshots.length > 0) {
    out.screenshot_count = obj.screenshots.length
  }
  if (obj.wallet && typeof obj.wallet === 'object') {
    out.wallet = {
      ...(typeof obj.wallet.available === 'number' ? { available: obj.wallet.available } : {}),
      ...(typeof obj.wallet.on_hold === 'number' ? { on_hold: obj.wallet.on_hold } : {}),
      ...(typeof obj.wallet.total === 'number' ? { total: obj.wallet.total } : {}),
    }
  }
  if (obj.plan && typeof obj.plan === 'object' && typeof obj.plan.name === 'string') {
    out.planName = redactText(obj.plan.name).slice(0, 48)
  }
  if (obj.applied_params && typeof obj.applied_params === 'object') {
    out.applied_params = compactMcpArgs(obj.applied_params)
  }
  if (Array.isArray(obj.node_ids) && obj.node_ids.length > 0) {
    out.node_ids = obj.node_ids.map(v => redactText(String(v || '')).slice(0, 80)).filter(Boolean).slice(0, 8)
  }
  if (Array.isArray(obj.items) && obj.items.length > 0) {
    const compactedItems = obj.items
      .filter(it => it && typeof it === 'object')
      .slice(0, 12)
      .map(it => {
        const pluralUrls = Array.isArray(it.media_urls)
          ? it.media_urls.map(u => redactSafeUrl(u)).filter(Boolean).slice(0, 6)
          : []
        const singleMediaUrl = it.media_url ? redactSafeUrl(it.media_url) : (pluralUrls[0] || '')
        const rawThumb = it.thumbnail_url || it.thumb_url || it.cover_url || it.poster_url || it.preview_url || it.first_frame_url || ''
        const safeThumbUrl = rawThumb ? redactSafeUrl(rawThumb) : ''
        return {
          ...(it.node_id ? { node_id: redactText(String(it.node_id)).slice(0, 80) } : {}),
          ...(it.asset_id ? { asset_id: redactText(String(it.asset_id)).slice(0, 80) } : {}),
          ...(it.folder_id ? { folder_id: redactText(String(it.folder_id)).slice(0, 80) } : {}),
          ...(it.name ? { name: redactText(String(it.name)).slice(0, 100) } : {}),
          ...(it.title ? { title: redactText(String(it.title)).slice(0, 100) } : {}),
          ...(it.type ? { type: String(it.type).slice(0, 32) } : {}),
          ...(it.media_type ? { media_type: String(it.media_type).slice(0, 32) } : {}),
          ...(it.status ? { status: String(it.status).slice(0, 32) } : {}),
          ...(it.group ? { group: redactText(String(it.group)).slice(0, 64) } : {}),
          ...(it.model ? { model: redactText(String(it.model)).slice(0, 64) } : {}),
          ...(it.prompt ? { prompt: redactText(String(it.prompt)).slice(0, 420) } : {}),
          ...(it.resolution ? { resolution: String(it.resolution).slice(0, 24) } : {}),
          ...(it.aspect_ratio ? { aspect_ratio: String(it.aspect_ratio).slice(0, 24) } : {}),
          ...(typeof it.duration === 'number' && Number.isFinite(it.duration) && it.duration > 0 ? { duration: Math.round(it.duration) } : {}),
          ...(Array.isArray(it.upstream) && it.upstream.length > 0 ? { upstream: it.upstream.map(u => redactText(String(u || '')).slice(0, 64)).filter(Boolean).slice(0, 6) } : {}),
          ...(Array.isArray(it.downstream) && it.downstream.length > 0 ? { downstream: it.downstream.map(u => redactText(String(u || '')).slice(0, 64)).filter(Boolean).slice(0, 6) } : {}),
          ...(it.path ? { path: redactText(String(it.path)).slice(0, 140) } : {}),
          ...(typeof it.width === 'number' && Number.isFinite(it.width) && it.width > 0 ? { width: Math.round(it.width) } : {}),
          ...(typeof it.height === 'number' && Number.isFinite(it.height) && it.height > 0 ? { height: Math.round(it.height) } : {}),
          ...(singleMediaUrl ? { media_url: singleMediaUrl } : {}),
          ...(pluralUrls.length > 0 ? { media_urls: pluralUrls } : {}),
          ...(it.image_url ? { image_url: redactSafeUrl(it.image_url) } : {}),
          ...(safeThumbUrl ? { thumbnail_url: safeThumbUrl } : {}),
        }
      })
      .filter(it => Object.keys(it).length > 0)
    if (compactedItems.length > 0) out.items = compactedItems
  }
  if (Array.isArray(obj.folders) && obj.folders.length > 0) {
    const compactedFolders = obj.folders
      .filter(fl => fl && typeof fl === 'object')
      .slice(0, 12)
      .map(fl => ({
        ...(fl.folder_id ? { folder_id: redactText(String(fl.folder_id)).slice(0, 80) } : {}),
        ...(fl.name ? { name: redactText(String(fl.name)).slice(0, 80) } : {}),
        ...(fl.path ? { path: redactText(String(fl.path)).slice(0, 140) } : {}),
      }))
      .filter(fl => Object.keys(fl).length > 0)
    if (compactedFolders.length > 0) out.folders = compactedFolders
  }
  if (Array.isArray(obj.projects) && obj.projects.length > 0) {
    const compactedProjects = obj.projects
      .filter(pr => pr && typeof pr === 'object' && (pr.project_id || pr.uuid || pr.id))
      .slice(0, 12)
      .map(pr => {
        const pid = String(pr.project_id || pr.uuid || pr.id).trim().slice(0, 80)
        const cover = pr.cover_url || pr.coverUrl ? redactSafeUrl(pr.cover_url || pr.coverUrl) : ''
        const purl = pr.project_url || pr.url ? redactSafeUrl(pr.project_url || pr.url) : ''
        return {
          project_id: redactText(pid),
          name: redactText(String(pr.name || pr.title || pid)).slice(0, 100),
          ...(cover ? { cover_url: cover } : {}),
          ...(purl ? { project_url: purl } : {}),
          ...(typeof pr.node_count === 'number' && Number.isFinite(pr.node_count) && pr.node_count >= 0 ? { node_count: Math.round(pr.node_count) } : {}),
          ...(typeof pr.updated_at === 'number' && Number.isFinite(pr.updated_at) && pr.updated_at > 0 ? { updated_at: Math.round(pr.updated_at) } : {}),
        }
      })
    if (compactedProjects.length > 0) out.projects = compactedProjects
  }
  if (Array.isArray(obj.groups) && obj.groups.length > 0) {
    const compactedGroups = obj.groups
      .filter(gr => gr && typeof gr === 'object' && (gr.group_id || gr.name))
      .slice(0, 12)
      .map(gr => ({
        ...(gr.group_id ? { group_id: redactText(String(gr.group_id)).slice(0, 80) } : {}),
        ...(gr.name ? { name: redactText(String(gr.name)).slice(0, 80) } : {}),
        ...(typeof gr.count === 'number' && Number.isFinite(gr.count) && gr.count >= 0 ? { count: Math.round(gr.count) } : {}),
      }))
    if (compactedGroups.length > 0) out.groups = compactedGroups
  }
  if (Array.isArray(obj.canvas_nodes) && obj.canvas_nodes.length > 0) {
    const compactedNodes = obj.canvas_nodes
      .filter(nd => nd && typeof nd === 'object' && (nd.node_id || nd.id))
      .slice(0, 32)
      .map(nd => {
        const nid = redactText(String(nd.node_id || nd.id)).slice(0, 80)
        const murl = nd.media_url ? redactSafeUrl(nd.media_url) : ''
        const turl = nd.thumbnail_url ? redactSafeUrl(nd.thumbnail_url) : ''
        return {
          node_id: nid,
          name: redactText(String(nd.name || nd.title || nid)).slice(0, 100),
          type: String(nd.type || nd.media_type || 'asset').slice(0, 24),
          ...(nd.status ? { status: String(nd.status).slice(0, 24) } : {}),
          ...(nd.group ? { group: redactText(String(nd.group)).slice(0, 64) } : {}),
          ...(nd.model ? { model: redactText(String(nd.model)).slice(0, 64) } : {}),
          ...(nd.prompt ? { prompt: redactText(String(nd.prompt)).slice(0, 420) } : {}),
          ...(nd.resolution ? { resolution: String(nd.resolution).slice(0, 24) } : {}),
          ...(nd.aspect_ratio ? { aspect_ratio: String(nd.aspect_ratio).slice(0, 24) } : {}),
          ...(typeof nd.duration === 'number' && Number.isFinite(nd.duration) && nd.duration > 0 ? { duration: Math.round(nd.duration) } : {}),
          ...(typeof nd.width === 'number' && Number.isFinite(nd.width) && nd.width > 0 ? { width: Math.round(nd.width) } : {}),
          ...(typeof nd.height === 'number' && Number.isFinite(nd.height) && nd.height > 0 ? { height: Math.round(nd.height) } : {}),
          ...(murl ? { media_url: murl } : {}),
          ...(turl ? { thumbnail_url: turl } : {}),
          ...(nd.project_id ? { project_id: redactText(String(nd.project_id)).slice(0, 80) } : {}),
          ...(Array.isArray(nd.upstream) && nd.upstream.length > 0 ? { upstream: nd.upstream.map(u => redactText(String(u || '')).slice(0, 64)).filter(Boolean).slice(0, 6) } : {}),
          ...(Array.isArray(nd.downstream) && nd.downstream.length > 0 ? { downstream: nd.downstream.map(u => redactText(String(u || '')).slice(0, 64)).filter(Boolean).slice(0, 6) } : {}),
        }
      })
    if (compactedNodes.length > 0) out.canvas_nodes = compactedNodes
  }
  if (Object.keys(out).length === 0) return null
  return out
}

function extractPendingMcpCall(tc) {
  if (!tc || typeof tc !== 'object') return null
  const name = String(tc.name || '').trim()
  if (name === 'call_mcp_tool') {
    const rawArgs = parseLooseStringOrJson(tc.args)
    if (!rawArgs || typeof rawArgs !== 'object') return null
    const server = String(parseLooseStringOrJson(rawArgs.ServerName || rawArgs.serverName || '') || '').trim().toLowerCase()
    const tool = String(parseLooseStringOrJson(rawArgs.ToolName || rawArgs.toolName || '') || '').trim()
    if (!server && !tool) return null
    return { server, tool, args: compactMcpArgs(rawArgs.Arguments ?? rawArgs.arguments) }
  }
  if (name.startsWith('mcp_')) {
    const rest = name.slice(4)
    const parts = rest.split('_').filter(Boolean)
    if (parts.length >= 2) {
      // Preserve both first-segment split and full rest so servers with underscores still match wildcard/exact subscriptions
      const server = parts[0].toLowerCase()
      const tool = parts.slice(1).join('_')
      return { server, tool, rawMcpName: rest.toLowerCase(), args: compactMcpArgs(tc.args) }
    }
  }
  return null
}

/**
 * When `transcript.jsonl` has `"truncated_fields": ["content"]` on `PLANNER_RESPONSE` steps,
 * hydrate the full untruncated `content` from `transcript_full.jsonl` in the same directory.
 * Filters strictly to the exact `step_index` set marked truncated in `rawCompactText` and caps
 * the cache to 8 active entries (3-min idle TTL) so idle conversations never pin hundreds of MB
 * in V8 heap.
 */
export async function loadTruncatedStepContents(compactPath, rawCompactText) {
  if (!compactPath || !compactPath.endsWith('transcript.jsonl')) return null
  if (!rawCompactText || !rawCompactText.includes('"truncated_fields"')) return null
  const neededStepIndices = extractTruncatedStepIndices(rawCompactText)
  if (neededStepIndices && neededStepIndices.size === 0) return null
  const fullPath = join(dirname(compactPath), 'transcript_full.jsonl')
  let fh = null
  try {
    const nowMs = Date.now()
    for (const [k, entry] of truncatedStepContentCache.entries()) {
      if (!entry || nowMs - (entry.at || 0) > TRUNCATED_STEP_CACHE_TTL_MS) {
        truncatedStepContentCache.delete(k)
      }
    }
    const st = await stat(fullPath)
    if (!st.isFile() || st.size <= 0) return null
    const neededSig = neededStepIndices
      ? [...neededStepIndices].sort((a, b) => a - b).join(',')
      : '*'
    const cacheSig = `${Math.round(st.mtimeMs)}:${st.size}:${neededSig}`
    const cached = truncatedStepContentCache.get(fullPath)
    if (cached && cached.sig === cacheSig) {
      cached.at = nowMs
      truncatedStepContentCache.delete(fullPath)
      truncatedStepContentCache.set(fullPath, cached)
      return cached.map
    }
    const maxBytes = 8 * 1024 * 1024 // Read up to the last 8MB of transcript_full.jsonl
    const readLen = Math.min(st.size, maxBytes)
    const offset = Math.max(0, st.size - readLen)
    fh = await open(fullPath, 'r')
    const buf = Buffer.allocUnsafe(readLen)
    const { bytesRead } = await fh.read(buf, 0, readLen, offset)
    await fh.close()
    fh = null
    const text = buf.subarray(0, bytesRead).toString('utf8')
    const map = new Map()
    const rawLines = text.split('\n')
    // If we started mid-file, skip the first potentially partial line
    const startIdx = offset > 0 ? 1 : 0
    const genericStepIndices = []
    for (let i = startIdx; i < rawLines.length; i += 1) {
      const line = rawLines[i].trim()
      if (!line) continue
      const maybePlanner = line.includes('"PLANNER_RESPONSE"')
      const maybeGeneric = line.includes('"GENERIC"')
      if (!maybePlanner && !maybeGeneric) continue
      if (neededStepIndices) {
        const idxMatch = /"step_index"\s*:\s*(\d+)/.exec(line)
        if (!idxMatch || !neededStepIndices.has(Number(idxMatch[1]))) continue
      }
      if (!maybePlanner && line.length > 320 * 1024) continue
      try {
        const obj = JSON.parse(line)
        if (!obj || typeof obj.step_index !== 'number') continue
        if (neededStepIndices && !neededStepIndices.has(obj.step_index)) continue
        if (obj.type === 'PLANNER_RESPONSE') {
          const entry = {}
          if (typeof obj.content === 'string' && obj.content) entry.content = obj.content
          if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) entry.tool_calls = obj.tool_calls
          if (entry.content || entry.tool_calls) {
            map.set(obj.step_index, entry)
          }
        } else if (obj.type === 'GENERIC' && typeof obj.content === 'string' && obj.content.length <= 256 * 1024) {
          // Only hydrate JSON/MCP-shaped GENERIC steps (skip plain file reads / terminal logs)
          const stripped = obj.content.replace(/^(?:(?:Created At|Completed At|Duration):[^\r\n]*\r?\n)+/i, '').trim()
          if (stripped.startsWith('{') || stripped.startsWith('[')) {
            map.set(obj.step_index, { type: 'GENERIC', content: obj.content })
            genericStepIndices.push(obj.step_index)
            while (genericStepIndices.length > 24) {
              const oldIdx = genericStepIndices.shift()
              if (oldIdx !== undefined && map.get(oldIdx)?.type === 'GENERIC') map.delete(oldIdx)
            }
          }
        }
      } catch {
        // ignore partial/invalid line
      }
    }
    const result = map.size > 0 ? map : null
    truncatedStepContentCache.set(fullPath, { sig: cacheSig, map: result, at: nowMs })
    while (truncatedStepContentCache.size > MAX_TRUNCATED_STEP_CACHE) {
      const oldest = truncatedStepContentCache.keys().next().value
      if (!oldest) break
      truncatedStepContentCache.delete(oldest)
    }
    return result
  } catch {
    if (fh) {
      try { await fh.close() } catch { }
    }
    return null
  }
}

export const SUBAGENT_RUNNING_STALE_MS = 15 * 60_000

/**
 * Strict authoritative check for whether a child subagent trajectory is genuinely running right now.
 * Prevents false positives from idle browser tabs, completed/killed subagents, waiting-for-user popups,
 * or zombie/abandoned trajectories whose `lastModifiedTime` has been frozen for >= 15 minutes.
 */
export function isSubagentActivelyRunning(subSum, now = Date.now()) {
  if (!subSum || typeof subSum !== 'object') return false
  if (subSum.killed) return false
  if (subSum.status !== 'CASCADE_RUN_STATUS_RUNNING') return false
  const subWaitingSteps = Array.isArray(subSum.waitingSteps) ? subSum.waitingSteps : []
  if (subWaitingSteps.length > 0) return false
  const subModMs = parseSummaryModifiedMs(subSum)
  if (subModMs > 0 && now - subModMs >= SUBAGENT_RUNNING_STALE_MS) return false
  return true
}

function extractAntigravityErrorStepText(step) {
  if (!step || typeof step !== 'object') return ''
  const raw =
    (typeof step.content === 'string' && step.content.trim() ? step.content : '')
    || step.errorMessage?.error?.userErrorMessage
    || step.errorMessage?.error?.shortError
    || step.errorMessage?.error?.message
    || step.error?.userErrorMessage
    || step.error?.shortError
    || step.error?.message
    || step.error_message
    || (typeof step.error === 'string' ? step.error : '')
    || (typeof step.message === 'string' ? step.message : '')
  return cleanForChat(String(raw || '').trim(), 400)
}

/**
 * Parse a single Antigravity `transcript.jsonl` content string into a normalized session object.
 */
export function parseAntigravityTranscript(jsonlText, {
  conversationId,
  mtimeMs = Date.now(),
  customTitles = {},
  nativeTitle = '',
  nativeWorkspace = null,
  settledApprovals = new Set(),
  maxMessages = 40,
  now = Date.now(),
  liveStepCount = null,
  liveLastUserInputStepIndex = null,
  liveStatus = '',
  liveModel = '',
  liveLastModifiedMs = 0,
  liveError = null,
  hasLiveSummary = false,
  liveWaitingSteps = null,
  liveTrajectoryMeta = null,
  liveSummariesMap = null,
  blockedSubagents = [],
  runningSubagents = [],
  fullContentByStepIndex = null,
  diskArtifacts = [],
  localRevertStepCount = null,
} = {}) {
  const rawLines = String(jsonlText ?? '')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
    .filter(Boolean)

  if (rawLines.length === 0) return null

  // Antigravity's transcript.jsonl is append-only. When a user reverts ("撤回") to an earlier
  // step and continues, a new line with a smaller/equal `step_index` is appended at the end.
  // Roll back any superseded steps whose `step_index >= step.step_index`.
  const lines = []
  for (const step of rawLines) {
    if (typeof step.step_index === 'number') {
      while (
        lines.length > 0
        && typeof lines[lines.length - 1].step_index === 'number'
        && lines[lines.length - 1].step_index >= step.step_index
      ) {
        lines.pop()
      }
    }
    lines.push(step)
  }

  // When the user clicks "撤回" in Antigravity IDE and hasn't sent a replacement prompt yet,
  // `transcript.jsonl` on disk is not truncated yet, but LanguageServer's in-memory summary
  // immediately reflects the reverted `stepCount` and `lastUserInputStepIndex`.
  // Guard against stale summaries from another LanguageServer instance whose `lastModifiedTime`
  // is older than `transcript.jsonl` on disk.
  const isSummaryOlderThanDisk = liveLastModifiedMs > 0 && mtimeMs > 0 && mtimeMs - liveLastModifiedMs > 5000
  let revertedToEmpty = false
  if (typeof localRevertStepCount === 'number' && Number.isFinite(localRevertStepCount) && localRevertStepCount >= 0) {
    if (localRevertStepCount === 0) {
      lines.length = 0
      revertedToEmpty = true
    } else {
      while (
        lines.length > 0
        && typeof lines[lines.length - 1].step_index === 'number'
        && lines[lines.length - 1].step_index >= localRevertStepCount
      ) {
        lines.pop()
      }
    }
  } else if (liveStatus !== 'CASCADE_RUN_STATUS_RUNNING' && !isSummaryOlderThanDisk) {
    if (typeof liveStepCount === 'number' && Number.isFinite(liveStepCount) && liveStepCount >= 0) {
      if (liveStepCount === 0 && hasLiveSummary && liveLastModifiedMs > 0) {
        lines.length = 0
        revertedToEmpty = true
      } else if (liveStepCount > 0) {
        while (
          lines.length > 0
          && typeof lines[lines.length - 1].step_index === 'number'
          && lines[lines.length - 1].step_index >= liveStepCount
        ) {
          lines.pop()
        }
      }
    }
    if (typeof liveLastUserInputStepIndex === 'number' && Number.isFinite(liveLastUserInputStepIndex) && liveLastUserInputStepIndex >= 0) {
      const revertedUserIdx = lines.findIndex(
        s => s.type === 'USER_INPUT' && typeof s.step_index === 'number' && s.step_index > liveLastUserInputStepIndex,
      )
      if (revertedUserIdx > 0) {
        lines.length = revertedUserIdx
      }
    }
  }

  if (lines.length === 0 && !revertedToEmpty) return null

  const transcript = []
  let boundWs = nativeWorkspace || null
  let cwd = boundWs?.cwd || ''
  let project = boundWs?.project || 'Antigravity IDE'
  let checkpointTitle = ''
  let lastOutput = ''
  let lastConclusionText = ''
  let runningSummary = ''
  let lastActivity = mtimeMs
  let lastUserInputAt = 0
  let lastConclusionAt = 0
  let lastResponseWasInterimWaiting = false
  let transcriptModel = ''
  let hasWorkflowFinishPrompt = false
  let hasFinishToolCall = false
  let pendingApproval = null
  let lastTurnQuestionApproval = null
  let trailingError = null
  const pendingBackgroundTaskIds = new Set()
  const pendingBackgroundTaskAddedAt = new Map()
  const addPendingBackgroundTask = (taskId, ts = 0) => {
    if (!taskId) return
    pendingBackgroundTaskIds.add(taskId)
    if (Number.isFinite(ts) && ts > 0) {
      pendingBackgroundTaskAddedAt.set(taskId, ts)
    }
  }
  const deletePendingBackgroundTask = taskId => {
    if (!taskId) return
    pendingBackgroundTaskIds.delete(taskId)
    pendingBackgroundTaskAddedAt.delete(taskId)
  }
  const clearPendingBackgroundTasks = () => {
    pendingBackgroundTaskIds.clear()
    pendingBackgroundTaskAddedAt.clear()
  }
  const unassignedSubagentTools = []
  const pendingMcpCalls = []
  const pluginToolEvents = []
  const subagentToolByConvId = new Map()
  const subagentCreatedAtByConvId = new Map()
  const changedFilesMap = new Map()
  const artifactsMap = new Map()
  if (Array.isArray(diskArtifacts)) {
    for (const da of diskArtifacts) {
      if (da && da.path) artifactsMap.set(da.path, { ...da })
    }
  }

  let detectedParentConvId = ''
  const firstStep = lines[0] || {}
  for (let idx = 0; idx < Math.min(lines.length, 5); idx += 1) {
    const leadStep = lines[idx]
    if (!leadStep || leadStep.type !== 'SYSTEM_MESSAGE') break
    if (typeof leadStep.content !== 'string') continue
    const senderUuidMatch = leadStep.content.match(/sender=([^\s\r\n>]+)/i)
    if (
      senderUuidMatch
      && senderUuidMatch[1]
      && senderUuidMatch[1] !== conversationId
      && !/^(?:user|system)$/i.test(senderUuidMatch[1])
    ) {
      detectedParentConvId = senderUuidMatch[1].trim()
      break
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const step = lines[i]
    const stepType = String(step.type || '')
    const stepTime = step.created_at ? Date.parse(step.created_at) : 0
    if (Number.isFinite(stepTime) && stepTime > lastActivity) {
      lastActivity = stepTime
    }

    const isSystemMessageStep = stepType === 'SYSTEM_MESSAGE'
      || (stepType === 'USER_INPUT' && typeof step.content === 'string' && step.content.includes('<SYSTEM_MESSAGE>'))
    if (isSystemMessageStep) {
      const sysContent = String(step.content || '')
      const isStillRunningNotice = /\b(?:Background command is still running after|still running after \d+s)\b/i.test(sysContent)
      for (const m of sysContent.matchAll(/Task id "([^"]+)" (?:finished|was cancell?ed|cancell?ed|failed|timed out)/gi)) {
        if (m[1]) deletePendingBackgroundTask(m[1].trim().replace(/[.,;]+$/, ''))
      }
      for (const m of sysContent.matchAll(/sender=([^\s\r\n>]+)/g)) {
        if (m[1]) {
          const senderId = m[1].trim().replace(/[.,;]+$/, '')
          if (isStillRunningNotice) {
            if (/^[A-Za-z0-9._:-]+\/task-[A-Za-z0-9._-]+$/i.test(senderId)) {
              addPendingBackgroundTask(senderId, stepTime || lastActivity)
            }
            continue
          }
          deletePendingBackgroundTask(senderId)
          const subTool = subagentToolByConvId.get(senderId)
          if (subTool) {
            subTool.subagentStatus = 'done'
            subTool.summary = `🤖 子智能体已完成: ${subTool.subagentRole || senderId.slice(0, 8)} ✅`
            const contentMatch = sysContent.match(/sender=[^\s\r\n>]+\s+(?:[a-z_]+=[^\r\n]+\s+)*content=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/i)
            const replyPreview = contentMatch?.[1] ? cleanForChat(redactText(contentMatch[1].trim()), 1800) : ''
            const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
            subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ✅ 已完成并汇入当前对话 (${senderId.slice(0, 8)})${replyPreview ? `\n[子智能体汇报结果]\n${replyPreview}` : ''}`.trim()
          }
        }
      }
      if (stepType === 'SYSTEM_MESSAGE') continue
    }

    if (stepType === 'CHECKPOINT') {
      lastTurnQuestionApproval = null
      if (typeof step.user_objective === 'string' && step.user_objective.trim()) {
        checkpointTitle = step.user_objective.trim()
      } else if (typeof step.content === 'string') {
        const objMatch = step.content.match(/#\s*USER Objective:\s*\n+([^\r\n#]+)/i)
        if (objMatch && objMatch[1].trim()) {
          checkpointTitle = objMatch[1].trim()
        }
        if (!boundWs) {
          const wsCkptMatch = step.content.match(/\*\*Workspace\*\*:\s*`([^`]+)`/i)
            || step.content.match(/Workspace:\s*`?(\/Users\/[^\s`)\r\n]+)/i)
          if (wsCkptMatch) {
            const candidate = inferWorkspaceFromPath(wsCkptMatch[1].trim())
            if (candidate) {
              boundWs = candidate
              cwd = candidate.cwd
              project = candidate.project
            }
          }
        }
      }
      continue
    }

    if (stepType === 'USER_INPUT') {
      if (
        transcript.length === 0
        && typeof step.content === 'string'
        && /When you are done, call the finish tool with your result\.\s*(?:<\/USER_REQUEST>|$)/i.test(step.content)
      ) {
        hasWorkflowFinishPrompt = true
      }
      const { userText, inferredWs, boundWs: stepBoundWs } = parseAntigravityUserInput(step.content)
      if (stepBoundWs && (!boundWs || boundWs.noWorkspace)) {
        boundWs = stepBoundWs
        cwd = stepBoundWs.cwd
        project = stepBoundWs.project
      } else if (inferredWs && !boundWs && (!cwd || project === 'Antigravity IDE')) {
        cwd = inferredWs.cwd
        project = inferredWs.project
      }
      if (!userText) continue
      pendingApproval = null // Previous approval is resolved once user inputs
      lastTurnQuestionApproval = null
      pendingMcpCalls.length = 0 // P0-3: Reset pending MCP call queue on each new user turn
      clearPendingBackgroundTasks()
      unassignedSubagentTools.length = 0
      lastConclusionAt = 0
      lastResponseWasInterimWaiting = false
      lastConclusionText = ''
      lastOutput = ''
      trailingError = null
      lastUserInputAt = stepTime || lastActivity
      runningSummary = '💭 正在思考与分析...'
      transcript.push({
        index: transcript.length,
        role: 'user',
        text: userText,
        thinking: '',
        tools: [],
        toolCalls: [],
        time: stepTime || lastActivity,
        ...(typeof step.step_index === 'number' && Number.isFinite(step.step_index)
          ? { stepIndex: step.step_index }
          : {}),
      })
      continue
    }

    if (stepType === 'PLANNER_RESPONSE') {
      let fullStepContent = String(step.content ?? '')
      let fullStepToolCalls = step.tool_calls
      if (
        fullContentByStepIndex instanceof Map
        && typeof step.step_index === 'number'
        && fullContentByStepIndex.has(step.step_index)
      ) {
        const hydrated = fullContentByStepIndex.get(step.step_index)
        const candidateContent = typeof hydrated === 'string'
          ? hydrated
          : String(hydrated?.content || '')
        if (candidateContent.length > fullStepContent.length) {
          fullStepContent = candidateContent
        }
        if (
          hydrated && typeof hydrated === 'object' && Array.isArray(hydrated.tool_calls) && hydrated.tool_calls.length > 0
          && (
            (Array.isArray(step.truncated_fields) && step.truncated_fields.includes('tool_calls'))
            || !Array.isArray(fullStepToolCalls)
            || fullStepToolCalls.length === 0
          )
        ) {
          fullStepToolCalls = hydrated.tool_calls
        }
      }
      if (Array.isArray(step.media) && step.media.length > 0) {
        for (const m of step.media) {
          const uri = String(m?.uri || '').trim()
          const mime = String(m?.mime_type || '').trim().toLowerCase()
          if (!uri) continue
          const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(uri)
          if (isImg && !fullStepContent.includes(uri)) {
            const cleanUri = uri.replace(/^file:\/\//i, '')
            fullStepContent += `\n\n![${basename(cleanUri)}](${cleanUri})`
          }
        }
      }
      if (typeof step.model === 'string' && step.model.trim()) {
        transcriptModel = step.model.trim()
      }
      if (Array.isArray(fullStepToolCalls) && fullStepToolCalls.some(tc => String(tc?.name || '').trim() === 'finish')) {
        hasFinishToolCall = true
      }
      const rawContent = fullStepContent.trim()
      const rawThinking = String(step.thinking ?? '').trim()
      const { tools, inferredWs, approvalRequest, fileChanges, artifacts } = parseAntigravityToolCalls(fullStepToolCalls)
      if (approvalRequest?.kind === 'question') {
        const hasParallelBypassCommand = tools.some(
          t => t && t.name === 'run_command' && Boolean(t.bypassSandbox),
        )
        lastTurnQuestionApproval = {
          request: approvalRequest,
          stepIndex: step.step_index ?? i,
          stepTime: stepTime || lastActivity,
          parallelToolCount: Math.max(1, tools.length),
          completedParallelResults: 0,
          hasParallelBypassCommand,
        }
      } else {
        lastTurnQuestionApproval = null
      }
      // Reset any unconsumed MCP calls from an earlier planner step (e.g. errored or non-JSON tool result)
      // so they can never shift or misattribute tool results in this new planner step.
      pendingMcpCalls.length = 0
      if (Array.isArray(fullStepToolCalls)) {
        for (const tc of fullStepToolCalls) {
          const mcpCall = extractPendingMcpCall(tc)
          if (mcpCall) pendingMcpCalls.push(mcpCall)
        }
      }
      for (const t of tools) {
        if (t && t.name === 'invoke_subagent') {
          unassignedSubagentTools.push(t)
        }
      }
      if (inferredWs && !boundWs && (!cwd || project === 'Antigravity IDE')) {
        cwd = inferredWs.cwd
        project = inferredWs.project
      }

      if (Array.isArray(fileChanges) && fileChanges.length > 0) {
        for (const fc of fileChanges) {
          const prev = changedFilesMap.get(fc.path)
          if (prev) {
            prev.added += fc.added
            prev.removed += fc.removed
          } else {
            changedFilesMap.set(fc.path, { ...fc })
          }
        }
      }

      if (Array.isArray(artifacts) && artifacts.length > 0) {
        for (let aIdx = 0; aIdx < artifacts.length; aIdx += 1) {
          const art = artifacts[aIdx]
          if (art && art.path) {
            const existing = artifactsMap.get(art.path)
            const merged = existing
              ? {
                ...existing,
                ...art,
                summary: art.summary || existing.summary || '',
              }
              : art
            artifacts[aIdx] = merged
            artifactsMap.set(art.path, { ...merged, updatedAt: stepTime || lastActivity })
          }
        }
      }

      // Clear any prior transient ERROR_MESSAGE once the model resumes with a non-error PLANNER_RESPONSE
      // (including silent read-only tools like read_file/grep that `continue` below).
      if (
        step.status !== 'ERROR'
        && step.status !== 'CORTEX_STEP_STATUS_ERROR'
        && (tools.length > 0 || rawContent || rawThinking)
      ) {
        trailingError = null
      }

      // Filter silent read-only steps or pure thinking-only steps that have no user-facing content, unless it's the very last step
      const allSilent = tools.length > 0 && tools.every(t => SILENT_TOOLS.has(t.name))
      if ((allSilent || tools.length === 0) && !rawContent && (!artifacts || artifacts.length === 0) && i < lines.length - 1) {
        continue
      }
      if (!rawContent && !rawThinking && tools.length === 0) {
        continue
      }

      const asstText = cleanForChat(rawContent, 48000)
      const thinkingText = cleanForChat(rawThinking, 8000)
      if (asstText) {
        lastOutput = asstText.slice(0, 600)
        trailingError = null
      } else if (tools.length > 0) {
        lastOutput = tools.map(t => t.summary || t.name).join(' · ').slice(0, 400)
        trailingError = null
      }

      if (tools.length > 0) {
        lastConclusionAt = 0
        lastResponseWasInterimWaiting = false
        runningSummary = `🔧 正在执行: ${tools.map(t => t.summary || t.name).join(' · ')}`.slice(0, 240)
      } else if (asstText && step.status !== 'RUNNING') {
        const curStepTs = stepTime || lastActivity
        const hasFreshPendingBg = pendingBackgroundTaskIds.size > 0 && [...pendingBackgroundTaskIds].some(id => {
          if (subagentToolByConvId.has(id)) return true
          const addedAt = pendingBackgroundTaskAddedAt.get(id) || 0
          return !addedAt || !curStepTs || (curStepTs - addedAt < 15 * 60_000)
        })
        if (hasFreshPendingBg) {
          lastConclusionAt = 0
          lastResponseWasInterimWaiting = true
          runningSummary = `⏳ 等待后台任务完成: ${asstText.replace(/\s+/g, ' ').slice(0, 120)}`
        } else {
          lastConclusionAt = stepTime || lastActivity
          lastConclusionText = asstText.slice(0, 600)
          lastResponseWasInterimWaiting = false
          runningSummary = ''
        }
      } else if (thinkingText) {
        lastConclusionAt = 0
        lastResponseWasInterimWaiting = false
        runningSummary = `💭 正在思考: ${thinkingText.replace(/\s+/g, ' ').slice(0, 120)}`
      }

      const activeLiveWaiting = hasLiveSummary
        ? (Array.isArray(liveWaitingSteps) && liveWaitingSteps.length > 0 ? liveWaitingSteps[0] : null)
        : null
      const livePermSpec = activeLiveWaiting?.step?.requestedInteraction?.permission
        || (activeLiveWaiting?.step?.requestedInteraction?.interaction?.case === 'permission'
          ? activeLiveWaiting.step.requestedInteraction.interaction.value
          : null)
      const liveQuestionSpec = extractLiveWaitingQuestionSpec(activeLiveWaiting)

      let effectiveApprovalRequest = approvalRequest
      if (
        effectiveApprovalRequest
        && (effectiveApprovalRequest.kind === 'question' || effectiveApprovalRequest.toolName === 'ask_question')
        && (!Array.isArray(effectiveApprovalRequest.questions) || effectiveApprovalRequest.questions.length === 0)
        && liveQuestionSpec?.questions?.length > 0
      ) {
        effectiveApprovalRequest = {
          ...effectiveApprovalRequest,
          kind: 'question',
          promptTitle: liveQuestionSpec.promptTitle || effectiveApprovalRequest.promptTitle,
          questions: liveQuestionSpec.questions,
          reason: liveQuestionSpec.questions.map((q, idx) => (liveQuestionSpec.questions.length > 1 ? `${idx + 1}. ${q.question}` : q.question)).join(' · ').slice(0, 600),
        }
      }
      if (!effectiveApprovalRequest && activeLiveWaiting && i === lines.length - 1) {
        if (liveQuestionSpec?.questions?.length > 0) {
          effectiveApprovalRequest = {
            kind: 'question',
            toolName: 'ask_question',
            promptTitle: liveQuestionSpec.promptTitle || '请做出选择以继续',
            subtitle: 'Waiting for user input.',
            commandLine: '',
            questions: liveQuestionSpec.questions,
            options: [],
            reason: liveQuestionSpec.questions.map((q, idx) => (liveQuestionSpec.questions.length > 1 ? `${idx + 1}. ${q.question}` : q.question)).join(' · ').slice(0, 600),
          }
        } else {
          const targetCmd = String(livePermSpec?.resource?.target || tools[0]?.commandLine || '').trim()
          const permAction = String(livePermSpec?.resource?.action || '').trim()
          const looksLikeMcpTarget = Boolean(
            targetCmd
            && /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(targetCmd)
            && !targetCmd.includes('://')
            && !/\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|exe|bat|cmd|bin|app|dmg|pkg)$/i.test(targetCmd),
          )
          const isMcpPerm = Boolean(/mcp/i.test(permAction) || looksLikeMcpTarget)
          const actDesc = String(
            livePermSpec?.actionDescription
            || (isMcpPerm ? 'MCP tool execution' : (tools[0]?.summary || 'command execution')),
          ).trim()
          const lowerAct = actDesc
            ? (/^[A-Z]{2}/.test(actDesc) ? actDesc : actDesc.charAt(0).toLowerCase() + actDesc.slice(1))
            : 'command execution'
          const firstSub = (targetCmd.split(/\s*(?:&&|\|\||;|\n)\s*/)[0] || targetCmd).trim()
          const persistLabel = String(livePermSpec?.suggestedPersistPattern || firstSub || targetCmd).trim()
          const isBrowserLike = /browser|upload|url|navigate|click/i.test(`${permAction} ${actDesc}`)
          effectiveApprovalRequest = {
            toolName: permAction
              ? `permission (${permAction})`
              : isMcpPerm
                ? `mcp (${targetCmd || 'tool'})`
                : 'run_command (BypassSandbox)',
            promptTitle: /^allow\b/i.test(actDesc) ? (actDesc.endsWith('?') ? actDesc : `${actDesc}?`) : `Allow ${lowerAct}?`,
            subtitle: String(livePermSpec?.reason || 'the auto-run safety check did not reach a decision'),
            commandLine: targetCmd || '请求宿主机终端执行权限',
            firstSubcommand: firstSub,
            options: isBrowserLike
              ? [
                { index: 1, label: 'Yes, allow this time' },
                { index: 2, label: 'No (tell the agent what to do instead)' },
              ]
              : [
                { index: 1, label: 'Yes, allow this time' },
                { index: 2, label: persistLabel ? `Yes, and always allow '${persistLabel}' in this conversation` : 'Yes, and always allow in this conversation' },
                { index: 3, label: persistLabel ? `Yes, and always allow '${persistLabel}'` : 'Yes, and always allow' },
                { index: 4, label: 'No (tell the agent what to do instead)' },
              ],
            reason: `${actDesc ? `${actDesc}: ` : ''}${targetCmd || '请求宿主机终端执行权限'}`.slice(0, 2000),
          }
        }
      }

      // When LanguageServer live trajectory summary is available (`hasLiveSummary === true`),
      // ONLY mark as waiting for approval when LanguageServer reports a step in `waitingSteps` (`CORTEX_STEP_STATUS_WAITING`).
      // Commands that were auto-approved on the computer ("Always allow") have `waitingSteps = []` and must NOT pop up on mobile.
      const isWaitingApproval = i === lines.length - 1
        && (hasLiveSummary ? Boolean(activeLiveWaiting && effectiveApprovalRequest) : Boolean(effectiveApprovalRequest))

      const toolDisplayLine = tools.length > 0
        ? tools
          .map(t => {
            const s = t.summary || t.name
            if (t.name === 'run_command' && !isWaitingApproval) {
              return `Ran ${s.charAt(0).toLowerCase() + s.slice(1)}`
            }
            return s
          })
          .join(' · ')
        : ''

      transcript.push({
        index: transcript.length,
        role: 'assistant',
        text: asstText || toolDisplayLine,
        isToolStepOnly: !asstText && tools.length > 0,
        waitingForInput: isWaitingApproval,
        thinking: thinkingText,
        tools,
        toolCalls: tools,
        artifacts: Array.isArray(artifacts) && artifacts.length > 0 ? artifacts : undefined,
        time: stepTime || lastActivity,
      })

      // Check if this step is currently waiting for user approval (no subsequent completion step yet)
      if (isWaitingApproval && effectiveApprovalRequest) {
        const code = `AGY-${String(conversationId).slice(0, 6).toUpperCase()}-${step.step_index ?? i}`
        const waitingStepIndex = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex
          ?? activeLiveWaiting?.stepIndex
          ?? ((typeof step.step_index === 'number' ? step.step_index : i) + 1)
        const waitingTrajectoryId = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.trajectoryId
          || conversationId
        const approvalFreshWindowMs = effectiveApprovalRequest.kind === 'question' ? 60 * 60 * 1000 : 10 * 60 * 1000
        const isApprovalFresh = Boolean((hasLiveSummary && activeLiveWaiting) || now - lastActivity < approvalFreshWindowMs)
        if (!settledApprovals.has(code) && isApprovalFresh) {
          pendingApproval = {
            code,
            stepIndex: step.step_index ?? i,
            waitingStepIndex,
            trajectoryId: waitingTrajectoryId,
            permissionAction: livePermSpec?.resource?.action || 'unsandboxed',
            permissionTarget: livePermSpec?.resource?.target || effectiveApprovalRequest.commandLine || '',
            suggestedPersistPattern: livePermSpec?.suggestedPersistPattern || '',
            persistSuggestionType: livePermSpec?.persistSuggestionType || '',
            harness: 'antigravity-ide',
            ...(effectiveApprovalRequest.kind ? { kind: effectiveApprovalRequest.kind } : {}),
            ...(Array.isArray(effectiveApprovalRequest.questions) && effectiveApprovalRequest.questions.length > 0
              ? { questions: effectiveApprovalRequest.questions }
              : {}),
            toolName: effectiveApprovalRequest.toolName,
            promptTitle: effectiveApprovalRequest.promptTitle || '',
            subtitle: effectiveApprovalRequest.subtitle || '',
            commandLine: effectiveApprovalRequest.commandLine || '',
            firstSubcommand: effectiveApprovalRequest.firstSubcommand || '',
            options: effectiveApprovalRequest.options || [],
            reason: effectiveApprovalRequest.reason,
            createdAt: stepTime || lastActivity,
            expiresAt: (stepTime || lastActivity) + 10 * 60 * 1000,
          }
        }
      }
    } else if (stepType === 'RUN_COMMAND' || stepType === 'CODE_ACTION' || stepType === 'GENERIC') {
      pendingApproval = null
      if (lastTurnQuestionApproval) {
        lastTurnQuestionApproval.completedParallelResults += 1
        const stepContentStr = typeof step.content === 'string' ? step.content : ''
        const looksLikeQuestionResult =
          /\b(?:user answered|user selected|question answer|ask_question.*(?:answered|skipped|cancelled|canceled)|"answers"\s*:)\b/i.test(stepContentStr) ||
          /^\s*(?:skipped|cancelled|canceled)\s*$/i.test(stepContentStr)
        if (
          looksLikeQuestionResult ||
          lastTurnQuestionApproval.completedParallelResults >= lastTurnQuestionApproval.parallelToolCount
        ) {
          lastTurnQuestionApproval = null
        }
      }
      lastConclusionAt = 0
      lastResponseWasInterimWaiting = false
      if (stepType === 'GENERIC' && pendingMcpCalls.length > 0) {
        let genericContent = typeof step.content === 'string' ? step.content : ''
        if (
          fullContentByStepIndex instanceof Map
          && typeof step.step_index === 'number'
          && fullContentByStepIndex.has(step.step_index)
        ) {
          const hydrated = fullContentByStepIndex.get(step.step_index)
          const cand = typeof hydrated === 'string' ? hydrated : String(hydrated?.content || '')
          if (cand.length > genericContent.length) genericContent = cand
        }
        // P0-3: Parse first BEFORE shifting pendingMcpCalls so parallel non-MCP GENERIC steps (read_file/run_command) never steal the queue!
        const compactedResult = compactMcpResultPayload(genericContent)
        if (compactedResult) {
          let matchIdx = 0
          if (compactedResult.tool) {
            const want = String(compactedResult.tool).toLowerCase()
            const exact = pendingMcpCalls.findIndex(c => c && (c.tool?.toLowerCase() === want || c.args?.tool?.toLowerCase() === want))
            if (exact >= 0) matchIdx = exact
          }
          const [mcpCall] = pendingMcpCalls.splice(matchIdx, 1)
          if (mcpCall) {
            pluginToolEvents.push({
              server: mcpCall.server,
              tool: mcpCall.tool,
              ...(mcpCall.rawMcpName ? { rawMcpName: mcpCall.rawMcpName } : {}),
              at: stepTime || lastActivity,
              ...(mcpCall.args && Object.keys(mcpCall.args).length > 0 ? { args: mcpCall.args } : {}),
              result: compactedResult,
            })
            if (pluginToolEvents.length > MAX_PLUGIN_TOOL_EVENTS) {
              pluginToolEvents.shift()
            }
          }
        }
      }
      if (step.status !== 'ERROR' && step.status !== 'CORTEX_STEP_STATUS_ERROR') {
        trailingError = null
      }
      if (stepType === 'CODE_ACTION' && typeof step.content === 'string') {
        const createdMatch = step.content.match(/Created file file:\/\/(\/[^\s\r\n]+)/i)
          || step.content.match(/\bto:\s*(\/[^\s\r\n]+\.md)\b/i)
        if (createdMatch && createdMatch[1] && isBrainArtifactPath(createdMatch[1])) {
          const desc = buildArtifactDescriptor(createdMatch[1], null)
          if (desc) {
            const existing = artifactsMap.get(desc.path)
            const merged = existing ? { ...desc, ...existing } : desc
            artifactsMap.set(desc.path, { ...merged, updatedAt: stepTime || lastActivity })
            const prevAsst = transcript.at(-1)
            if (prevAsst && prevAsst.role === 'assistant') {
              const curArts = Array.isArray(prevAsst.artifacts) ? prevAsst.artifacts : []
              if (!curArts.some(a => a.path === merged.path)) {
                prevAsst.artifacts = [...curArts, merged]
              }
              prevAsst.isToolStepOnly = false
            }
          }
        }
      }
      if (typeof step.content === 'string') {
        const subCreatedMatch = unassignedSubagentTools.length > 0
          ? step.content.match(/^(?:(?:Created|Completed) At:[^\r\n]+\r?\n){0,3}\s*Created the following subagent:\r?\n\{\r?\n[\s\S]{0,600}?"conversationId":\s*"([^"]+)"/i)
          : null
        if (subCreatedMatch && subCreatedMatch[1]) {
          const subConvId = subCreatedMatch[1].trim()
          const createdTs = stepTime || lastActivity
          addPendingBackgroundTask(subConvId, createdTs)
          if (createdTs > 0) subagentCreatedAtByConvId.set(subConvId, createdTs)
          const subTool = unassignedSubagentTools.shift()
          if (subTool) {
            subTool.subagentId = subConvId
            subTool.createdAt = createdTs
            subTool.subagentStatus = 'running'
            subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)}`
            subTool.commandLine = `${String(subTool.commandLine || '').trim()}\n\n[子智能体状态] 🟢 正在后台执行 (${subConvId.slice(0, 8)})`.trim()
            subagentToolByConvId.set(subConvId, subTool)
          }
        }
        const bgMatch = step.content.match(/^(?:(?:Created|Completed) At:[^\r\n]+\r?\n){0,3}Tool is running as a background task with task id:\s*([^\s\r\n"]+)/i)
        if (bgMatch && bgMatch[1]) {
          const prevAsst = transcript.at(-1)
          const isDaemonTask = Boolean(
            (prevAsst
              && prevAsst.role === 'assistant'
              && Array.isArray(prevAsst.tools)
              && prevAsst.tools.some(t => t.isDaemon))
            || step.content.includes('daemon.mjs'),
          )
          if (!isDaemonTask) {
            addPendingBackgroundTask(bgMatch[1].trim().replace(/[.,;]+$/, ''), stepTime || lastActivity)
          }
        }
        const manageStatusMatch = step.content.match(/^(?:(?:Created|Completed) At:[^\r\n]+\r?\n){0,3}Task:\s*([^\s\r\n"]+)\r?\nStatus:\s*([A-Z_]+)/i)
        if (manageStatusMatch && manageStatusMatch[1] && manageStatusMatch[2]) {
          const managedTaskId = manageStatusMatch[1].trim().replace(/[.,;]+$/, '')
          const managedStatus = manageStatusMatch[2].trim().toUpperCase()
          if (managedStatus === 'RUNNING') {
            if (!step.content.includes('daemon.mjs')) {
              addPendingBackgroundTask(managedTaskId, stepTime || lastActivity)
            }
          } else if (['DONE', 'COMPLETED', 'FAILED', 'CANCELLED', 'CANCELED', 'EXITED'].includes(managedStatus)) {
            deletePendingBackgroundTask(managedTaskId)
          }
        }
        const manageCancelMatch = step.content.match(/^(?:(?:Created|Completed) At:[^\r\n]+\r?\n){0,3}Task\s+"([^"]+)"\s+cancell?ed\b/i)
        if (manageCancelMatch && manageCancelMatch[1]) {
          deletePendingBackgroundTask(manageCancelMatch[1].trim().replace(/[.,;]+$/, ''))
        }
      }
      if (
        stepType === 'GENERIC' &&
        typeof step.content === 'string' &&
        (step.content.includes('There were sandbox errors') || step.content.includes('Operation not permitted'))
      ) {
        const prevMsg = transcript.at(-1)
        if (prevMsg && prevMsg.role === 'assistant' && Array.isArray(prevMsg.tools)) {
          for (const t of prevMsg.tools) {
            if (t.name === 'run_command' && !t.bypassSandbox && t.commandLine && !t.commandLine.includes('沙盒模式试探受限')) {
              t.commandLine = `${t.commandLine}\n# 🛡️ 沙盒模式试探受限 (Operation not permitted)，AI 随后会自动切换宿主机权限重试`
              t.command = t.commandLine
            }
          }
        }
      }
    } else if (
      stepType === 'ERROR_MESSAGE'
      || stepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE'
      || step.status === 'ERROR'
      || step.status === 'CORTEX_STEP_STATUS_ERROR'
    ) {
      pendingApproval = null
      lastTurnQuestionApproval = null
      lastConclusionAt = 0
      lastResponseWasInterimWaiting = false
      const rawErr = extractAntigravityErrorStepText(step)
      const errText = rawErr || '执行流异常中断'
      if (trailingError && trailingError.text === errText) {
        trailingError.count += 1
        trailingError.time = stepTime || lastActivity
      } else {
        trailingError = {
          text: errText,
          count: 1,
          time: stepTime || lastActivity,
        }
      }
    } else if (stepType) {
      // Any other terminal/progress step (NOTIFY_USER, TASK_BOUNDARY, etc.) supersedes an older ask_question
      lastTurnQuestionApproval = null
    }
  }

  if (
    !trailingError
    && !pendingApproval
    && liveStatus !== 'CASCADE_RUN_STATUS_RUNNING'
    && liveError?.message
    && lastConclusionAt < lastUserInputAt
  ) {
    const liveErrText = cleanForChat(String(liveError.message || '').trim(), 400)
    if (liveErrText) {
      trailingError = {
        text: liveErrText,
        count: 1,
        time: Number(liveError.at) || lastActivity,
      }
    }
  }

  let trailingErrorBubbleText = ''
  if (trailingError) {
    const resolvedErrModel = resolveAntigravityModelLabel(liveModel || transcriptModel)
    const errBubbleText = formatAntigravityTurnErrorNotice(trailingError.text, resolvedErrModel, {
      genericPrefix: '⚠️ 执行中断',
      repeatCount: trailingError.count,
    })
    trailingErrorBubbleText = errBubbleText
    transcript.push({
      index: transcript.length,
      role: 'assistant',
      text: errBubbleText,
      isErrorNotice: true,
      isToolStepOnly: false,
      waitingForInput: false,
      thinking: '',
      tools: [],
      toolCalls: [],
      time: trailingError.time || lastActivity,
    })
    lastOutput = errBubbleText.slice(0, 400)
  }

  // Fallback: if LanguageServer live summary explicitly reports a waiting step (`CORTEX_STEP_STATUS_WAITING`)
  // even after a GENERIC tool output line from a parallel tool call, surface the pending approval.
  if (hasLiveSummary && !pendingApproval && Array.isArray(liveWaitingSteps) && liveWaitingSteps.length > 0) {
    const activeLiveWaiting = liveWaitingSteps[liveWaitingSteps.length - 1]
    const reqInt = activeLiveWaiting?.step?.requestedInteraction || null
    const interactionCase = String(reqInt?.interaction?.case || '').trim()
    const hasExplicitPermSpec = Boolean(
      activeLiveWaiting?.step?.browserFileUpload
      || reqInt?.permission
      || reqInt?.filePermission
      || reqInt?.runCommand
      || reqInt?.mcp
      || reqInt?.mcpTool
      || reqInt?.callMcpTool
      || reqInt?.browserFileUpload
      || reqInt?.confirmUpload
      || (interactionCase && !/question/i.test(interactionCase)),
    )
    const liveQSpec = extractLiveWaitingQuestionSpec(activeLiveWaiting)
    const liveStepIdx = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex
      ?? activeLiveWaiting?.stepIndex
      ?? activeLiveWaiting?.index
    const waitingIdxWithinParallelTurn =
      lastTurnQuestionApproval
      && (typeof liveStepIdx !== 'number'
        || (liveStepIdx >= lastTurnQuestionApproval.stepIndex
          && liveStepIdx <= lastTurnQuestionApproval.stepIndex + lastTurnQuestionApproval.parallelToolCount + 1))
    if (
      !liveQSpec
      && !hasExplicitPermSpec
      && lastTurnQuestionApproval?.request
      && !lastTurnQuestionApproval.hasParallelBypassCommand
      && waitingIdxWithinParallelTurn
    ) {
      const qReq = lastTurnQuestionApproval.request
      const waitingStepIndex = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex
        ?? activeLiveWaiting?.stepIndex
        ?? activeLiveWaiting?.index
        ?? (lastTurnQuestionApproval.stepIndex + 1)
      const waitingTrajectoryId = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.trajectoryId
        || conversationId
      const code = `AGY-${String(conversationId).slice(0, 6).toUpperCase()}-${lastTurnQuestionApproval.stepIndex}`
      if (!settledApprovals.has(code)) {
        pendingApproval = {
          code,
          stepIndex: lastTurnQuestionApproval.stepIndex,
          waitingStepIndex,
          trajectoryId: waitingTrajectoryId,
          harness: 'antigravity-ide',
          kind: 'question',
          toolName: qReq.toolName || 'ask_question',
          promptTitle: qReq.promptTitle || '请做出选择以继续',
          subtitle: 'Waiting for user input.',
          commandLine: '',
          ...(Array.isArray(qReq.questions) && qReq.questions.length > 0 ? { questions: qReq.questions } : {}),
          options: [],
          reason: qReq.reason || '等待你在对话框中确认选项或回答澄清问题',
          createdAt: lastTurnQuestionApproval.stepTime || lastActivity,
          expiresAt: (lastTurnQuestionApproval.stepTime || lastActivity) + 60 * 60 * 1000,
        }
      }
    } else {
      pendingApproval = buildPendingApprovalFromWaitingStep(activeLiveWaiting, {
        targetConvId: conversationId,
        lastActivity,
        now,
        fallbackStepIndex: lines.length,
        settledApprovals,
      })
    }
  } else if (
    !hasLiveSummary
    && !pendingApproval
    && !trailingError
    && lastTurnQuestionApproval?.request
    && now - (lastTurnQuestionApproval.stepTime || lastActivity) < 60 * 60 * 1000
  ) {
    const qReq = lastTurnQuestionApproval.request
    const code = `AGY-${String(conversationId).slice(0, 6).toUpperCase()}-${lastTurnQuestionApproval.stepIndex}`
    if (!settledApprovals.has(code)) {
      pendingApproval = {
        code,
        stepIndex: lastTurnQuestionApproval.stepIndex,
        waitingStepIndex: lastTurnQuestionApproval.stepIndex + 1,
        trajectoryId: conversationId,
        harness: 'antigravity-ide',
        kind: 'question',
        toolName: qReq.toolName || 'ask_question',
        promptTitle: qReq.promptTitle || '请做出选择以继续',
        subtitle: 'Waiting for user input.',
        commandLine: '',
        ...(Array.isArray(qReq.questions) && qReq.questions.length > 0 ? { questions: qReq.questions } : {}),
        options: [],
        reason: qReq.reason || '等待你在对话框中确认选项或回答澄清问题',
        createdAt: lastTurnQuestionApproval.stepTime || lastActivity,
        expiresAt: (lastTurnQuestionApproval.stepTime || lastActivity) + 60 * 60 * 1000,
      }
    }
  }

  if (transcript.length === 0 && !revertedToEmpty) return null

  const sessionId = `${AGY_IDE_PREFIX}${conversationId}`
  const firstUserMsg = transcript.find(m => m.role === 'user')?.text || ''
  const parentConversationId = String(
    liveTrajectoryMeta?.parentConversationId
    || (liveTrajectoryMeta?.rootConversationId && liveTrajectoryMeta.rootConversationId !== conversationId
      ? liveTrajectoryMeta.rootConversationId
      : '')
    || detectedParentConvId
    || '',
  ).trim()
  const isWorkflowWorker = Boolean(hasWorkflowFinishPrompt || hasFinishToolCall)
  const isSubagent = Boolean(
    parentConversationId
    || liveTrajectoryMeta?.subagentSpec
    || Number(liveTrajectoryMeta?.nestingDepth) > 0
    || (!firstUserMsg && firstStep?.type === 'SYSTEM_MESSAGE')
    || isWorkflowWorker,
  )

  const effectiveBlockedSubagents = []
  const seenBlockedSubIds = new Set()
  const pushBlockedSubagent = entry => {
    if (!entry?.convId || seenBlockedSubIds.has(entry.convId)) return
    seenBlockedSubIds.add(entry.convId)
    effectiveBlockedSubagents.push(entry)
  }
  if (Array.isArray(blockedSubagents)) {
    for (const item of blockedSubagents) pushBlockedSubagent(item)
  }

  const effectiveRunningSubagents = []
  const seenRunningSubIds = new Set()
  const pushRunningSubagent = entry => {
    if (!entry?.convId || seenRunningSubIds.has(entry.convId) || seenBlockedSubIds.has(entry.convId)) return
    if (!isSubagentActivelyRunning(entry.summary, now)) return
    seenRunningSubIds.add(entry.convId)
    effectiveRunningSubagents.push(entry)
  }
  if (Array.isArray(runningSubagents)) {
    for (const item of runningSubagents) pushRunningSubagent(item)
  }

  let hasRecentSubagentHandoff = false
  for (const [subConvId, subTool] of subagentToolByConvId.entries()) {
    const subLive = liveSummariesMap instanceof Map ? liveSummariesMap.get(subConvId) : null
    const subWaitingSteps = Array.isArray(subLive?.waitingSteps) ? subLive.waitingSteps : []
    const subIsWaiting = Boolean(
      subLive?.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' || subWaitingSteps.length > 0,
    )
    if (subIsWaiting) {
      subTool.subagentStatus = 'waiting'
      subTool.summary = `⏳ 子智能体等待授权: ${subTool.subagentRole || subConvId.slice(0, 8)}`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ⏳ 等待手机/桌面确认 (${subConvId.slice(0, 8)})`.trim()
      pushBlockedSubagent({
        convId: subConvId,
        role: subTool.subagentRole || subLive?.trajectoryMetadata?.subagentSpec?.role || subLive?.summary || 'Subagent',
        summary: subLive,
        waitingSteps: subWaitingSteps,
      })
      continue
    }
    if (isSubagentActivelyRunning(subLive, now)) {
      subTool.subagentStatus = 'running'
      const stepPart = subLive?.stepCount ? ` (已执行 ${subLive.stepCount} 步)` : ''
      subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)}${stepPart}`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] 🟢 正在后台执行 (${subConvId.slice(0, 8)})`.trim()
      pushRunningSubagent({
        convId: subConvId,
        role: subTool.subagentRole || subLive?.trajectoryMetadata?.subagentSpec?.role || subLive?.summary || 'Subagent',
        typeName: String(subLive?.trajectoryMetadata?.subagentSpec?.typeName || '').trim(),
        summary: subLive,
      })
      continue
    }
    if (subTool.subagentStatus !== 'running') continue
    const subCreatedAt = Number(subagentCreatedAtByConvId.get(subConvId) || subTool.createdAt || 0)
    const isFreshlySpawnedSub = subCreatedAt > 0 && now - subCreatedAt < 20_000
    const subFinished = Boolean(
      subLive?.status === 'CASCADE_RUN_STATUS_IDLE'
      || subLive?.killed
      || (!subLive && liveStatus === 'CASCADE_RUN_STATUS_IDLE' && !isFreshlySpawnedSub)
      || (subLive?.status === 'CASCADE_RUN_STATUS_RUNNING' && !isSubagentActivelyRunning(subLive, now)),
    )
    if (subFinished) {
      deletePendingBackgroundTask(subConvId)
      const subModMs = parseSummaryModifiedMs(subLive)
      if (lastResponseWasInterimWaiting && subModMs > 0 && now - subModMs < 15_000) {
        hasRecentSubagentHandoff = true
      }
      subTool.subagentStatus = 'done'
      subTool.summary = `🤖 子智能体已完成: ${subTool.subagentRole || subConvId.slice(0, 8)} ✅`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ✅ 已完成 (${subConvId.slice(0, 8)})`.trim()
    } else if (subLive?.stepCount) {
      subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)} (已执行 ${subLive.stepCount} 步)`
    }
  }

  // Bubble blocked subagent approval popup up to the parent conversation so mobile PWA & lock-screen push receive it!
  if (!isSubagent && !pendingApproval && effectiveBlockedSubagents.length > 0) {
    for (let i = effectiveBlockedSubagents.length - 1; i >= 0; i -= 1) {
      const sub = effectiveBlockedSubagents[i]
      const subWaitingSteps = Array.isArray(sub?.waitingSteps) && sub.waitingSteps.length > 0
        ? sub.waitingSteps
        : (Array.isArray(sub?.summary?.waitingSteps) ? sub.summary.waitingSteps : [])
      const activeSubWaiting = subWaitingSteps[subWaitingSteps.length - 1] || null
      const subRole = String(
        sub?.role
        || subagentToolByConvId.get(sub.convId)?.subagentRole
        || sub?.summary?.trajectoryMetadata?.subagentSpec?.role
        || sub?.summary?.summary
        || 'Subagent',
      ).trim()
      const subModifiedMs = parseSummaryModifiedMs(sub?.summary) || lastActivity || now
      if (activeSubWaiting) {
        const bubbled = buildPendingApprovalFromWaitingStep(activeSubWaiting, {
          targetConvId: sub.convId,
          subagentRole: subRole,
          lastActivity: subModifiedMs,
          now,
          fallbackStepIndex: Number(sub?.summary?.stepCount) || 0,
          settledApprovals,
        })
        if (bubbled) {
          pendingApproval = bubbled
          break
        }
      } else if (sub?.summary?.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER') {
        const stepIdx = Number(sub?.summary?.stepCount) || 0
        const code = `AGY-${String(sub.convId).slice(0, 6).toUpperCase()}-${stepIdx}`
        if (!settledApprovals?.has?.(code)) {
          pendingApproval = {
            code,
            stepIndex: stepIdx,
            waitingStepIndex: stepIdx,
            trajectoryId: sub?.summary?.trajectoryId || sub.convId,
            targetConversationId: sub.convId,
            subagentConversationId: sub.convId,
            subagentRole: subRole,
            permissionAction: 'subagent_interaction',
            permissionTarget: subRole,
            harness: 'antigravity-ide',
            toolName: `subagent (${subRole})`,
            promptTitle: `🌐 ${subRole} · 需要你的授权确认`,
            subtitle: `子智能体 ${subRole} 正在等待你确认操作以继续执行`,
            commandLine: `${subRole} 等待授权确认`,
            firstSubcommand: subRole,
            options: [
              { index: 1, label: 'Yes, allow this time' },
              { index: 2, label: 'No (tell the agent what to do instead)' },
            ],
            reason: `子智能体 ${subRole} 正在等待授权确认`,
            createdAt: subModifiedMs,
            expiresAt: subModifiedMs + 10 * 60 * 1000,
          }
          break
        }
      }
    }
  }
  for (const msg of transcript) {
    if (msg.role === 'assistant' && msg.isToolStepOnly && Array.isArray(msg.tools) && msg.tools.some(t => t?.isSubagentTool)) {
      msg.text = msg.tools.map(t => t.summary || t.name).join(' · ')
    }
  }

  const cleanFirstLine = firstUserMsg
    .split('\n')[0]
    .replace(/^[#>*\-\s]+/, '')
    .slice(0, 42)
    .trim()

  const safeNativeTitle = nativeTitle && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(nativeTitle)
    ? nativeTitle
    : ''

  const title = extractCustomTitleValue(customTitles[sessionId])
    || extractCustomTitleValue(customTitles[conversationId])
    || safeNativeTitle
    || checkpointTitle
    || cleanFirstLine
    || `Antigravity 会话 ${String(conversationId).slice(0, 8)}`

  const changedFiles = [...changedFilesMap.values()].slice(-8)
  const artifacts = [...artifactsMap.values()].sort((a, b) => {
    const rank = k => (k === 'walkthrough' ? 0 : k === 'plan' ? 1 : k === 'task' ? 2 : 3)
    return rank(a.kind) - rank(b.kind)
  })

  // Merge consecutive non-waiting assistant steps within the same turn BEFORE slicing to `maxMessages`
  // so multi-step tool turns do not evict earlier user turns or artifact creation steps when sliced.
  const mergedTranscript = []
  for (const item of transcript) {
    const prev = mergedTranscript.at(-1)
    if (
      prev
      && prev.role === 'assistant'
      && item.role === 'assistant'
      && !prev.waitingForInput
      && !item.waitingForInput
      && !prev.isErrorNotice
      && !item.isErrorNotice
    ) {
      if (!prev._thoughtList) {
        prev._thoughtList = prev.thinking ? [String(prev.thinking).trim()] : []
        prev._textList = prev.text && !prev.isToolStepOnly ? [String(prev.text).trim()] : []
        prev._toolList = [...(Array.isArray(prev.tools) ? prev.tools : [])]
        prev._artifactMap = new Map(
          (Array.isArray(prev.artifacts) ? prev.artifacts : []).filter(a => a?.path).map(a => [a.path, a]),
        )
        prev._stepCount = prev.thinkingStepCount || (prev.thinking ? 1 : 0)
      }
      if (item.thinking && String(item.thinking).trim()) {
        prev._thoughtList.push(String(item.thinking).trim())
        prev._stepCount += item.thinkingStepCount || 1
      }
      if (item.text && !item.isToolStepOnly && String(item.text).trim()) {
        prev._textList.push(String(item.text).trim())
      }
      for (const t of (Array.isArray(item.tools) ? item.tools : [])) {
        if (t) prev._toolList.push(t)
      }
      for (const a of (Array.isArray(item.artifacts) ? item.artifacts : [])) {
        if (a?.path) prev._artifactMap.set(a.path, a)
      }
      prev.thinkingStepCount = prev._stepCount
      prev.thinking = prev._thoughtList.length <= 1
        ? (prev._thoughtList[0] || '')
        : prev._thoughtList
          .map((th, idx) => (th.startsWith('【思考') ? th : `【思考 ${idx + 1}】\n${th}`))
          .join('\n\n')
          .slice(-8000)
      const joinedText = prev._textList.join('\n\n')
      prev.tools = prev._toolList.slice(-24)
      prev.toolCalls = prev.tools
      prev.artifacts = prev._artifactMap.size > 0 ? [...prev._artifactMap.values()] : undefined
      prev.isToolStepOnly = !joinedText && prev.tools.length > 0 && (!prev.artifacts || prev.artifacts.length === 0)
      prev.text = joinedText || (prev.tools.map(t => t.summary || t.name).join(' · '))
      prev.time = item.time || prev.time
    } else {
      mergedTranscript.push({ ...item })
    }
  }
  for (let mIdx = 0; mIdx < mergedTranscript.length; mIdx += 1) {
    const m = mergedTranscript[mIdx]
    delete m._thoughtList
    delete m._textList
    delete m._toolList
    delete m._artifactMap
    delete m._stepCount
    if (m.role === 'assistant' && Array.isArray(m.artifacts) && m.artifacts.length > 0) {
      const curText = String(m.text || '')
      const missingLinks = m.artifacts
        .filter(art => art?.path && !curText.includes(art.path))
        .map(art => `[${art.name}](file://${art.path})`)
      if (missingLinks.length > 0) {
        m.text = m.isToolStepOnly || !curText
          ? missingLinks.join('  ')
          : `${curText}\n\n${missingLinks.join('  ')}`
        m.isToolStepOnly = false
      }
    }
    m.index = mIdx
  }

  const slicedTranscript = mergedTranscript.slice(-maxMessages)
  // Ensure that if the conversation has a Walkthrough artifact on disk, and none of the messages in
  // `slicedTranscript` currently carry it, we attach it to the latest assistant conclusion message so it's always clickable.
  const walkthroughArt = artifacts.find(a => a.kind === 'walkthrough')
  if (walkthroughArt && slicedTranscript.length > 0) {
    const alreadyInSlice = slicedTranscript.some(
      m =>
        (Array.isArray(m.artifacts) && m.artifacts.some(a => a.path === walkthroughArt.path))
        || String(m.text || '').includes(walkthroughArt.path),
    )
    if (!alreadyInSlice) {
      for (let idx = slicedTranscript.length - 1; idx >= 0; idx -= 1) {
        const msg = slicedTranscript[idx]
        if (msg.role === 'assistant' && !msg.waitingForInput) {
          msg.artifacts = [...(Array.isArray(msg.artifacts) ? msg.artifacts : []), walkthroughArt]
          break
        }
      }
    }
  }

  const activeSubagents = !isSubagent
    ? effectiveRunningSubagents.map(sub => {
      const subTool = subagentToolByConvId.get(sub.convId)
      const subRole = String(
        sub.role
        || subTool?.subagentRole
        || sub.summary?.trajectoryMetadata?.subagentSpec?.role
        || sub.summary?.summary
        || 'Subagent',
      ).trim()
      const typeName = String(
        sub.typeName
        || sub.summary?.trajectoryMetadata?.subagentSpec?.typeName
        || '',
      ).trim()
      return {
        id: sub.convId,
        role: subRole,
        ...(typeName ? { typeName } : {}),
        status: 'running',
        stepCount: Number(sub.summary?.stepCount) || 0,
      }
    })
    : []
  const hasRunningSubagent = !isSubagent && !pendingApproval && activeSubagents.length > 0

  const lastStep = lines.at(-1) || {}
  const lastStepType = String(lastStep.type || '')
  const lastStepTools = Array.isArray(lastStep.tool_calls) ? lastStep.tool_calls : []
  const hasActiveBackgroundTask = hasRunningSubagent || (pendingBackgroundTaskIds.size > 0 && (now - lastActivity < 15 * 60_000))
  const isLsRunning = liveStatus === 'CASCADE_RUN_STATUS_RUNNING'
  if (hasRunningSubagent && !isLsRunning) {
    const primarySub = activeSubagents[activeSubagents.length - 1]
    const isBrowserSub = /browser/i.test(`${primarySub?.typeName || ''} ${primarySub?.role || ''}`)
    const subIcon = isBrowserSub ? '🌐' : '🤖'
    if (activeSubagents.length === 1) {
      const stepPart = primarySub.stepCount > 0 ? ` (第 ${primarySub.stepCount} 步)` : ''
      runningSummary = `${subIcon} 子智能体「${primarySub.role}」正在后台执行${stepPart}...`
    } else {
      const names = activeSubagents.slice(0, 2).map(s => s.role).join('、')
      runningSummary = `${subIcon} ${activeSubagents.length} 个子智能体正在后台执行：${names}${activeSubagents.length > 2 ? ' 等' : ''}...`
    }
  }
  const isConcludedStep = !hasActiveBackgroundTask
    && !isLsRunning
    && !lastResponseWasInterimWaiting
    && lastStepType === 'PLANNER_RESPONSE'
    && lastStep.status !== 'RUNNING'
    && lastStepTools.length === 0
    && Boolean(String(lastStep.content || '').trim())
  const isErrorStep = lastStepType === 'ERROR_MESSAGE'
    || lastStepType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE'
    || lastStep.status === 'ERROR'
    || lastStep.status === 'CORTEX_STEP_STATUS_ERROR'
    || Boolean(trailingError)
  const hasFinalConclusion = isConcludedStep
    || (!hasActiveBackgroundTask && !isLsRunning && !isErrorStep && !lastResponseWasInterimWaiting && lastConclusionAt > 0 && lastConclusionAt >= lastUserInputAt)
  const isMidTurn = !revertedToEmpty && (hasActiveBackgroundTask || hasRecentSubagentHandoff || isLsRunning || (!hasFinalConclusion && !isErrorStep))

  const isTerminalQuotaOrFatalError = Boolean(
    trailingError
    && (
      liveStatus === 'CASCADE_RUN_STATUS_IDLE'
      || /quota|exhausted|resource_exhausted|usage.?limit|limit reached|insufficient.*(?:quota|balance|credit)|out of (?:quota|credits?)|billing|\b429\b|rate.?limit|too many requests|sign in|not logged in|unauthenticated|unauthorized|\b401\b|oauth|expired.*token|context.*(?:length|limit|window)|token.*limit|too long|max.*tokens/i.test(trailingError.text)
    ),
  )

  const isRecentlyActive = isLsRunning
    || hasActiveBackgroundTask
    || hasRecentSubagentHandoff
    || (isMidTurn && (now - lastActivity < 300_000) && liveStatus !== 'CASCADE_RUN_STATUS_IDLE')
    || (isErrorStep && !isTerminalQuotaOrFatalError && (now - lastActivity < 15_000))

  const status = pendingApproval
    ? 'approval'
    : isRecentlyActive
      ? 'running'
      : 'idle'

  const hasConcludedCurrentTurn = !isRecentlyActive && hasFinalConclusion
  const turnState = pendingApproval
    ? 'approval'
    : status === 'running'
      ? 'running'
      : isErrorStep
        ? 'interrupted'
        : hasConcludedCurrentTurn
          ? 'conclusion'
          : 'idle'
  // Antigravity transcript.jsonl records `created_at` when PLANNER_RESPONSE *starts* generating
  // (often 20-60s earlier and truncated to whole seconds). When the turn has actually concluded,
  // use `Math.max(lastConclusionAt, lastActivity)` so `lastConclusionAt` reflects completion time.
  const effectiveLastConclusionAt = turnState === 'conclusion'
    ? Math.max(lastConclusionAt, lastActivity)
    : lastConclusionAt

  const statusLabel = pendingApproval
    ? '⏳ 待审批'
    : status === 'running'
      ? '🟢 运行中'
      : turnState === 'interrupted'
        ? '⚠️ 中断待继续'
        : turnState === 'conclusion'
          ? '🔵 已出结论'
          : '已完成'

  const lastStepIndex = typeof lastStep.step_index === 'number' ? lastStep.step_index : lines.length - 1
  const stateSource = (hasLiveSummary || hasRunningSubagent || effectiveBlockedSubagents.length > 0)
    ? 'ls-rpc'
    : (isConcludedStep || isErrorStep || Boolean(pendingApproval))
      ? 'jsonl-tail'
      : 'mtime-decay'
  const stateConfidence = stateSource === 'ls-rpc'
    ? 'high'
    : stateSource === 'jsonl-tail'
      ? 'medium'
      : 'low'
  const stateMeta = {
    source: stateSource,
    observedAt: now,
    confidence: stateConfidence,
  }
  const activeSubRev = activeSubagents.length > 0
    ? `:${activeSubagents.map(s => `${String(s.id).slice(0, 6)}-${s.stepCount}`).join(',')}`
    : ''
  const sessionRev = `${transcript.length}:${lastStepIndex}:${status}:${turnState}:${pendingApproval?.code || ''}${activeSubRev}`
  const resolvedModel = resolveAntigravityModelLabel(liveModel || transcriptModel)

  return {
    id: sessionId,
    rawId: conversationId,
    shortId: String(conversationId).slice(0, 8),
    harness: 'antigravity-ide',
    harnessLabel: 'Antigravity IDE',
    ...(isSubagent ? { isSubagent: true } : {}),
    ...(parentConversationId ? { parentConversationId } : {}),
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(activeSubagents.length > 0 ? { activeSubagents } : {}),
    controlMode: hasLiveSummary ? 'managed' : 'idle-resumable',
    capabilities: {
      canCreateSession: true,
      canPrompt: true,
      canSteer: true,
      canStop: true,
      canApprove: true,
    },
    title,
    status,
    turnState,
    isMidTurn,
    hasActiveBackgroundTask,
    statusLabel,
    lastStepIndex,
    sessionRev,
    stateMeta,
    project,
    cwd: boundWs?.noWorkspace ? '' : (cwd || process.cwd()),
    lastActivity,
    updatedAt: lastActivity,
    lastUserInputAt,
    lastConclusionAt: effectiveLastConclusionAt,
    lastInterruptedAt: isErrorStep ? (trailingError?.time || lastActivity) : 0,
    ...(trailingErrorBubbleText ? { lastError: trailingErrorBubbleText } : {}),
    lastOutput: trailingErrorBubbleText
      ? trailingErrorBubbleText.slice(0, 400)
      : (lastConclusionText || lastOutput || String(slicedTranscript.at(-1)?.text || '').slice(0, 400) || (revertedToEmpty ? '↩ 已撤回到对话起点，可重新输入指令' : '')),
    runningSummary: status === 'running' ? (runningSummary || lastOutput) : '',
    queuedSteers: [],
    changedFiles,
    artifacts,
    ...(pluginToolEvents.length > 0 ? { pluginToolEvents } : {}),
    messageCount: mergedTranscript.length,
    hasLiveSummary: Boolean(hasLiveSummary),
    transcript: slicedTranscript,
    pendingApproval: pendingApproval
      ? {
        ...pendingApproval,
        agentId: sessionId,
        title,
        project,
        changedFiles,
        artifacts,
      }
      : null,
  }
}

