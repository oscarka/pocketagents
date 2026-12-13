import { randomBytes } from 'node:crypto'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { findOfficialAgyCliPath } from '../antigravity-acp.js'
import { redactText } from '../redact.js'
import {
  AGY_IDE_PREFIX,
  encodePbtxtQuotedString,
  execFileAsync,
  getDefaultAntigravityBrainDirs,
  isSafeAntigravityConvId,
  protoMetaCacheState,
  sessionParseCache,
  toRawConversationId,
} from './shared-utils.js'
import {
  discoverAntigravityHubInstances,
  invalidateLiveSummariesCache,
  probeHubsForTrajectory,
} from './hub-rpc.js'

export async function setAntigravityConversationPinned(
  sessionIdOrConvId,
  pinned = true,
  {
    brainDirs = getDefaultAntigravityBrainDirs(),
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionIdOrConvId)
  if (!isSafeAntigravityConvId(rawConvId)) return { ok: false, error: 'valid conversationId is required' }
  const wantPin = Boolean(pinned)
  let rpcUpdated = false

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      const orderedHubs = hubs.length > 1
        ? await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
        : hubs
      for (const hub of orderedHubs) {
        if (hub.hasTargetTrajectory === false && orderedHubs.some(h => h.hasTargetTrajectory)) {
          continue
        }
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({
                cascadeId: rawConvId,
                annotations: { pinned: wantPin },
                mergeAnnotations: true,
              }),
            },
          )
          if (resp?.ok) {
            rpcUpdated = true
          }
        } catch {
          // try next hub or disk fallback
        }
      }
    } catch {
      // fall back to disk annotation update
    }
  }

  invalidateLiveSummariesCache()

  const agyRoots = [...new Set((brainDirs || []).filter(Boolean).map(d => dirname(resolve(d))))]
  let diskUpdated = false
  if (!rpcUpdated && agyRoots.length > 0) {
    let targetRoot = agyRoots[0]
    for (const root of agyRoots) {
      try {
        await access(join(root, 'annotations', `${rawConvId}.pbtxt`))
        targetRoot = root
        break
      } catch {
        try {
          await access(join(root, 'brain', rawConvId))
          targetRoot = root
          break
        } catch {
          // keep looking
        }
      }
    }
    try {
      const annDir = join(targetRoot, 'annotations')
      const annPath = join(annDir, `${rawConvId}.pbtxt`)
      let existingText = ''
      try {
        existingText = await readFile(annPath, 'utf8')
      } catch {
        existingText = ''
      }
      const stripped = existingText.replace(/\s*\bpinned:\s*(?:true|false)\b/gi, '').trim()
      const nextText = wantPin
        ? (stripped ? `${stripped}  pinned:true` : 'pinned:true')
        : stripped
      await mkdir(annDir, { recursive: true })
      const tmpPath = `${annPath}.${randomBytes(3).toString('hex')}.tmp`
      await writeFile(tmpPath, nextText, { mode: 0o600 })
      await rename(tmpPath, annPath)
      diskUpdated = true
    } catch {
      // ignore disk write error
    }
  }

  const cached = sessionParseCache.get(rawConvId)
  if (cached?.session) {
    cached.session.pinned = wantPin
  }

  return {
    ok: rpcUpdated || diskUpdated,
    id: `${AGY_IDE_PREFIX}${rawConvId}`,
    pinned: wantPin,
    method: rpcUpdated ? 'connect-rpc' : 'pbtxt',
  }
}

/**
 * Bidirectionally synchronize a session's title with Antigravity IDE:
 * 1. Invokes Connect-RPC `UpdateConversationAnnotations` (`annotations: { title }`, `mergeAnnotations: true`)
 *    across active Antigravity LanguageServer instances so open IDE sidebars update immediately.
 * 2. Falls back to atomic update of `<agyRoot>/annotations/<convId>.pbtxt` (`title:"..."`) when offline,
 *    preserving existing `pinned` and `last_user_view_time` fields.
 */
export async function setAntigravityConversationTitle(
  sessionIdOrConvId,
  newTitle = '',
  {
    brainDirs = getDefaultAntigravityBrainDirs(),
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionIdOrConvId)
  const cleanTitle = String(newTitle ?? '').replace(/[\r\n]+/g, ' ').trim()
  if (!isSafeAntigravityConvId(rawConvId) || !cleanTitle) {
    return { ok: false, error: '会话 ID 无效或新标题不能为空' }
  }
  let rpcUpdated = false

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      const orderedHubs = hubs.length > 1
        ? await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
        : hubs
      for (const hub of orderedHubs) {
        if (hub.hasTargetTrajectory === false && orderedHubs.some(h => h.hasTargetTrajectory)) {
          continue
        }
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({
                cascadeId: rawConvId,
                annotations: { title: cleanTitle },
                mergeAnnotations: true,
              }),
            },
          )
          if (resp?.ok) {
            rpcUpdated = true
          }
        } catch {
          // try next hub or disk fallback
        }
      }
    } catch {
      // fall back to disk annotation update
    }
  }

  invalidateLiveSummariesCache()
  protoMetaCacheState.at = 0

  const agyRoots = [...new Set((brainDirs || []).filter(Boolean).map(d => dirname(resolve(d))))]
  let diskUpdated = false
  if (!rpcUpdated && agyRoots.length > 0) {
    let targetRoot = agyRoots[0]
    for (const root of agyRoots) {
      try {
        await access(join(root, 'annotations', `${rawConvId}.pbtxt`))
        targetRoot = root
        break
      } catch {
        try {
          await access(join(root, 'brain', rawConvId))
          targetRoot = root
          break
        } catch {
          // keep looking
        }
      }
    }
    try {
      const annDir = join(targetRoot, 'annotations')
      const annPath = join(annDir, `${rawConvId}.pbtxt`)
      let existingText = ''
      try {
        existingText = await readFile(annPath, 'utf8')
      } catch {
        existingText = ''
      }
      const encoded = encodePbtxtQuotedString(cleanTitle)
      const titleField = `title:"${encoded}"`
      let nextText
      if (/\btitle:\s*"(?:[^"\\]|\\.)*"/.test(existingText)) {
        nextText = existingText.replace(/\btitle:\s*"(?:[^"\\]|\\.)*"/, titleField)
      } else {
        const trimmed = existingText.trim()
        nextText = trimmed ? `${titleField}  ${trimmed}` : titleField
      }
      await mkdir(annDir, { recursive: true })
      const tmpPath = `${annPath}.${randomBytes(3).toString('hex')}.tmp`
      await writeFile(tmpPath, nextText, { mode: 0o600 })
      await rename(tmpPath, annPath)
      diskUpdated = true
    } catch {
      // ignore disk write error
    }
  }

  const cached = sessionParseCache.get(rawConvId)
  if (cached?.session) {
    cached.session.title = cleanTitle
    cached.cacheKey = ''
  }

  return {
    ok: rpcUpdated || diskUpdated,
    id: `${AGY_IDE_PREFIX}${rawConvId}`,
    title: cleanTitle,
    method: rpcUpdated ? 'connect-rpc' : 'pbtxt',
  }
}

let cachedAgyPlugins = null
let cachedAgyPluginsAt = 0

export function invalidateAntigravityPluginsCache() {
  cachedAgyPlugins = null
  cachedAgyPluginsAt = 0
}

async function resolveOfficialAgyCliPath() {
  const home = homedir()
  const candidates = [
    process.env.ANTIGRAVITY_AGENTAPI_EXE,
    join(home, '.gemini', 'bin', 'agy'),
    join(home, '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter(Boolean)
  for (const bin of candidates) {
    try {
      await access(bin)
      return bin
    } catch {
      // try next candidate
    }
  }
  return 'agy'
}

function normalizeCompactPluginItem(raw = {}) {
  const rawPath = String(raw.path || '').replace(/^file:\/\//i, '').replace(/\/+$/, '')
  const dir = rawPath ? basename(rawPath) : String(raw.dir || raw.name || '').trim()
  const name = String(raw.name || dir || '').trim()
  if (!name && !dir) return null
  const displayName = String(raw.displayName || name || dir).trim()
  const description = String(raw.description || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  const installedFrom = raw.installedFrom || raw.userConfig?.installedFrom || null
  const catalogId = String(installedFrom?.id || raw.catalogId || '').trim()
  const marketplace = String(installedFrom?.marketplace || raw.source || raw.marketplace || '').trim()
  const isBuiltin = Boolean(raw.isBuiltin || /\/builtin\/plugins\//i.test(rawPath))
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : !Boolean(raw.disabled)
  const skills = Array.isArray(raw.skills)
    ? raw.skills
      .map(s => (typeof s === 'string' ? s : String(s?.name || '').trim()))
      .filter(Boolean)
      .slice(0, 24)
    : []
  const mcpServers = Array.isArray(raw.mcpServers)
    ? raw.mcpServers
      .map(m => (typeof m === 'string' ? m : String(m?.name || '').trim()))
      .filter(Boolean)
      .slice(0, 12)
    : []
  const rulesCount = Array.isArray(raw.rules) ? raw.rules.length : Number(raw.rulesCount) || 0
  const hooksCount = raw.hooksJson
    ? 1
    : Array.isArray(raw.hooks)
      ? raw.hooks.length
      : Number(raw.hooksCount) || 0
  const sidecars = Array.isArray(raw.sidecars)
    ? raw.sidecars
      .map(sc => {
        if (typeof sc === 'string') return { id: sc, name: sc, hasWebUi: true }
        const scId = String(sc?.id || sc?.sidecarId || sc?.name || '').trim()
        const scName = String(sc?.displayName || sc?.name || scId || 'UI 面板').trim()
        if (!scId && !scName) return null
        return { id: scId || scName, name: scName, hasWebUi: sc?.hasWebUi !== false }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  return {
    dir: dir || name,
    name,
    displayName,
    description,
    version: String(raw.version || installedFrom?.version || '').trim(),
    enabled,
    isBuiltin,
    isGlobal: raw.isGlobal !== false,
    catalogId,
    marketplace,
    skills,
    rulesCount,
    mcpServers,
    hooksCount,
    sidecars,
    homepage: String(raw.homepage || '').trim(),
    repository: String(raw.repository || '').trim(),
  }
}

/**
 * Discover installed Antigravity plugins (compact metadata only — never inlines SKILL.md or README bodies).
 * Primary: Connect-RPC `GetAllPlugins` on live Antigravity Language Server.
 * Fallback: official `agy plugin list --json` CLI when desktop IDE is closed.
 */
export async function discoverAntigravityPlugins({
  workspacePaths = [],
  forceRefresh = false,
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  agyBin = '',
} = {}) {
  const now = Date.now()
  if (!forceRefresh && cachedAgyPlugins && now - cachedAgyPluginsAt < 30_000) {
    return cachedAgyPlugins
  }

  const wsUris = [...new Set(
    (workspacePaths || [])
      .map(p => String(p || '').trim())
      .filter(p => p.startsWith('/'))
      .slice(0, 6)
      .map(p => `file://${p}`),
  )]

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      for (const hub of hubs) {
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllPlugins`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify(wsUris.length > 0 ? { workspaceUris: wsUris } : {}),
            },
          )
          if (!resp?.ok) continue
          const data = await resp.json().catch(() => null)
          const rawList = Array.isArray(data?.plugins) ? data.plugins : null
          if (rawList) {
            const normalized = rawList
              .map(normalizeCompactPluginItem)
              .filter(Boolean)
            cachedAgyPlugins = normalized
            cachedAgyPluginsAt = now
            return normalized
          }
        } catch {
          // try next hub
        }
      }
    } catch {
      // fall through to CLI
    }
  }

  if (typeof execImpl === 'function') {
    try {
      const cli = agyBin || (await resolveOfficialAgyCliPath())
      const { stdout } = await execImpl(cli, ['plugin', 'list', '--json'], { timeout: 6000 })
      const parsed = JSON.parse(String(stdout || '[]'))
      if (Array.isArray(parsed)) {
        const normalized = parsed
          .map(normalizeCompactPluginItem)
          .filter(Boolean)
        cachedAgyPlugins = normalized
        cachedAgyPluginsAt = now
        return normalized
      }
    } catch {
      // CLI unavailable or older format
    }
  }

  const fallback = cachedAgyPlugins || []
  // Cache empty/unavailable result for 30s so closed IDE / missing `agy` never spawns `ps` + `agy` every 1.5s
  if (execImpl === execFileAsync && fetchImpl === globalThis.fetch) {
    cachedAgyPlugins = fallback
    cachedAgyPluginsAt = now
  }
  return fallback
}

/**
 * Enable or disable an installed Antigravity plugin strictly via the official `agy plugin enable/disable` CLI.
 * Never hand-edits `~/.gemini/config/config.json`.
 */
export async function toggleAntigravityPlugin(
  pluginName,
  enabled = true,
  { execImpl = execFileAsync, agyBin = '' } = {},
) {
  const cleanName = String(pluginName || '').trim()
  if (!cleanName || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(cleanName) || cleanName.includes('..')) {
    return { ok: false, error: '无效的插件名称' }
  }
  const verb = enabled ? 'enable' : 'disable'
  try {
    const cli = agyBin || (await resolveOfficialAgyCliPath())
    const { stdout, stderr } = await execImpl(cli, ['plugin', verb, cleanName], { timeout: 12_000 })
    invalidateAntigravityPluginsCache()
    const detail = redactText(String(stdout || stderr || '').trim())
    return {
      ok: true,
      pluginName: cleanName,
      enabled: Boolean(enabled),
      message: enabled
        ? `✅ 已在电脑端启用插件 ${cleanName}${detail ? ` (${detail.slice(0, 80)})` : ''}`
        : `⏸ 已在电脑端停用插件 ${cleanName}${detail ? ` (${detail.slice(0, 80)})` : ''}`,
    }
  } catch (error) {
    const errText = redactText(String(error?.stderr || error?.stdout || error?.message || '操作失败').trim())
    return {
      ok: false,
      pluginName: cleanName,
      enabled: Boolean(enabled),
      error: errText.slice(0, 180) || `执行 agy plugin ${verb} 失败`,
    }
  }
}

