import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { redactText } from './redact.js'
import { execFileAsync } from './antigravity/shared-utils.js'
import { invalidateAntigravityPluginsCache, toggleAntigravityPlugin } from './antigravity/meta-and-plugins.js'
import {
  buildHardenedGitCloneArgs,
  buildHardenedGitEnv,
  buildHardenedGitLsRemoteArgs,
  buildHardenedGitRevParseArgs,
  getDefaultAntigravityPluginsDir,
  inspectPluginDirectory,
  isRemotePluginInstallDisabled,
  parseSafeGitHubRepoUrl,
  readBoundedJson,
  sanitizeBranchName,
  sanitizePluginDirName,
  uninstallUserAntigravityPlugin,
  walkAndAuditPluginTree,
} from './antigravity/plugin-installer.js'

const SHA40_RE = /^[0-9a-f]{40}$/i
const COMPANION_OWNER_FILENAME = '.pocketagents-owner.json'
const PREVIEW_TTL_MS = 5 * 60_000
const MAX_PENDING_PREVIEWS = 24
const CONFIRM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const pendingPaPluginPreviews = new Map()
let cachedPaPlugins = null
let cachedPaPluginsKey = ''
let cachedPaPluginsAt = 0

export function getDefaultPocketAgentsPluginsDir(dshHome = '') {
  const base = String(dshHome || '').trim() || join(homedir(), '.dsh')
  return join(base, 'plugins')
}

export function invalidatePocketAgentsPluginsCache() {
  cachedPaPlugins = null
  cachedPaPluginsKey = ''
  cachedPaPluginsAt = 0
}

export function clearPendingPocketAgentsPreviews() {
  pendingPaPluginPreviews.clear()
}

function generateConfirmCode(length = 4) {
  const buf = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i += 1) {
    out += CONFIRM_ALPHABET[buf[i] % CONFIRM_ALPHABET.length]
  }
  return out
}

function safeEqualText(a = '', b = '') {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  if (ba.length === 0 || ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

function cleanShortText(val, maxLen = 160) {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function cleanTemplateText(val, maxLen = 1200) {
  return String(val ?? '').replace(/\r\n/g, '\n').trim().slice(0, maxLen)
}

function isSafeRelFilePath(relPath = '') {
  const s = String(relPath || '').trim().replace(/\\/g, '/')
  if (!s || s.length > 160 || s.startsWith('/') || s.includes('..') || /[\0\r\n]/.test(s)) return false
  return /^[A-Za-z0-9._/-]+$/.test(s)
}

function sanitizeStudioField(raw) {
  if (!raw || typeof raw !== 'object') return null
  const key = String(raw.key || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48)
  const label = cleanShortText(raw.label || key, 48)
  if (!key || !label) return null
  const type = ['select', 'session_select', 'toggle', 'text', 'number'].includes(raw.type) ? raw.type : 'text'
  const options = Array.isArray(raw.options)
    ? raw.options
      .map(opt => {
        if (typeof opt === 'string') return { value: cleanShortText(opt, 64), label: cleanShortText(opt, 80) }
        if (opt && typeof opt === 'object') {
          const v = cleanShortText(opt.value, 64)
          const l = cleanShortText(opt.label || v, 80)
          const d = cleanShortText(opt.desc || opt.description || '', 96)
          return v ? { value: v, label: l, ...(d ? { desc: d } : {}) } : null
        }
        return null
      })
      .filter(Boolean)
      .slice(0, 16)
    : []
  return {
    key,
    label,
    type,
    default: type === 'toggle' ? Boolean(raw.default) : cleanShortText(raw.default ?? '', 80),
    ...(options.length > 0 ? { options } : {}),
  }
}

function sanitizeStudioPanel(raw, manifestId = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const modes = Array.isArray(raw.modes)
    ? raw.modes
      .map(m => {
        if (!m || typeof m !== 'object') return null
        const id = sanitizePluginDirName(m.id || '') || cleanShortText(m.id, 32).replace(/[^a-z0-9_-]/gi, '')
        const label = cleanShortText(m.label || id, 48)
        if (!id || !label) return null
        const fields = Array.isArray(m.fields) ? m.fields.map(sanitizeStudioField).filter(Boolean).slice(0, 12) : []
        const actionId = cleanShortText(m.actionId || '', 64).replace(/[^a-zA-Z0-9_.-]/g, '')
        const executeLabel = cleanShortText(m.executeLabel || '', 48)
        const quoteLabel = cleanShortText(m.quoteLabel || '', 48)
        return {
          id,
          label,
          fields,
          ...(actionId ? { actionId } : {}),
          ...(executeLabel ? { executeLabel } : {}),
          ...(quoteLabel ? { quoteLabel } : {}),
          quotePromptTemplate: cleanTemplateText(m.quotePromptTemplate || '', 1200),
          executePromptTemplate: cleanTemplateText(m.executePromptTemplate || '', 1200),
        }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  const uploadTargets = Array.isArray(raw.uploadTargets)
    ? raw.uploadTargets
      .map(t => {
        if (!t || typeof t !== 'object') return null
        const id = cleanShortText(t.id, 32).replace(/[^a-z0-9_-]/gi, '')
        const label = cleanShortText(t.label || id, 64)
        const promptTemplate = cleanTemplateText(t.promptTemplate || '', 900)
        if (!id || !label || !promptTemplate) return null
        return {
          id,
          label,
          accept: cleanShortText(t.accept || 'image/*', 80),
          defaultFolder: cleanShortText(t.defaultFolder || 'Others', 64),
          promptTemplate,
        }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  const quickActions = Array.isArray(raw.quickActions)
    ? raw.quickActions
      .map(a => {
        if (!a || typeof a !== 'object') return null
        const id = cleanShortText(a.id, 32).replace(/[^a-z0-9_-]/gi, '')
        const label = cleanShortText(a.label || id, 48)
        const prompt = cleanTemplateText(a.prompt || '', 600)
        if (!id || !label || !prompt) return null
        return { id, label, prompt }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  const galleryActions = Array.isArray(raw.galleryActions)
    ? raw.galleryActions
      .map(a => {
        if (!a || typeof a !== 'object') return null
        const id = cleanShortText(a.id, 32).replace(/[^a-z0-9_-]/gi, '')
        const label = cleanShortText(a.label || id, 48)
        const promptTemplate = cleanTemplateText(a.promptTemplate || '', 600)
        if (!id || !label || !promptTemplate) return null
        const mediaTypes = Array.isArray(a.mediaTypes)
          ? [...new Set(a.mediaTypes.map(t => cleanShortText(t, 16).toLowerCase()).filter(t => ['video', 'image', 'audio', 'text', 'asset'].includes(t)))].slice(0, 6)
          : []
        return { id, label, promptTemplate, ...(mediaTypes.length > 0 ? { mediaTypes } : {}) }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  if (modes.length === 0 && uploadTargets.length === 0 && quickActions.length === 0) return null
  // P0 security boundary: a GitHub plugin may ONLY link to a companion HTTP plugin with the EXACT same ID,
  // preventing low-risk L1 plugins from hiding or hijacking another external plugin.
  const rawExternalId = sanitizePluginDirName(raw.externalPluginId || '')
  const externalPluginId = rawExternalId && manifestId && rawExternalId === manifestId ? rawExternalId : ''
  const openWebLabel = cleanShortText(raw.openWebLabel || '', 48)
  const promptLabel = cleanShortText(raw.promptLabel || '', 80)
  const promptPlaceholder = cleanShortText(raw.promptPlaceholder || '', 160)
  const canvasRefreshPrompt = cleanTemplateText(raw.canvasRefreshPrompt || '', 600)
  const canvasListPrompt = cleanTemplateText(raw.canvasListPrompt || '', 600)
  const canvasSwitchPromptTemplate = cleanTemplateText(raw.canvasSwitchPromptTemplate || '', 600)
  const canvasCreatePromptTemplate = cleanTemplateText(raw.canvasCreatePromptTemplate || '', 600)
  return {
    title: cleanShortText(raw.title || '插件工作台', 64),
    subtitle: cleanShortText(raw.subtitle || '', 120),
    showBalanceBanner: raw.showBalanceBanner !== false,
    balanceField: cleanShortText(raw.balanceField || 'available', 48),
    currencyUnit: cleanShortText(raw.currencyUnit || 'Credits', 24),
    supportsAssetLibrary: raw.supportsAssetLibrary !== false,
    supportsAttachmentUpload: raw.supportsAttachmentUpload !== false,
    ...(raw.supportsCanvas ? { supportsCanvas: true } : {}),
    ...(raw.autoShowChatCard === true ? { autoShowChatCard: true } : {}),
    ...(canvasRefreshPrompt ? { canvasRefreshPrompt } : {}),
    ...(canvasListPrompt ? { canvasListPrompt } : {}),
    ...(canvasSwitchPromptTemplate ? { canvasSwitchPromptTemplate } : {}),
    ...(canvasCreatePromptTemplate ? { canvasCreatePromptTemplate } : {}),
    ...(externalPluginId ? { externalPluginId } : {}),
    ...(openWebLabel ? { openWebLabel } : {}),
    ...(promptLabel ? { promptLabel } : {}),
    ...(promptPlaceholder ? { promptPlaceholder } : {}),
    modes,
    uploadTargets,
    quickActions,
    galleryActions,
  }
}

const PREREQ_BINARY_RE = /^[a-zA-Z0-9._-]{1,48}$/
const PREREQ_ENV_RE = /^[A-Z][A-Z0-9_]{2,48}$/
const PREREQ_BLOCKED_HOME_TOP = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.netrc',
  '.npmrc',
  '.dsh',
  '.gemini',
  '.claude',
  '.codex',
])
const PREREQ_BLOCKED_ENV_RE = /^(?:AWS_|GITHUB_TOKEN|GH_TOKEN|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|SSH_|HUB_TOKEN|DATABASE_URL|SUPABASE_)/

function isSafePrerequisitePath(rawPath = '', kind = 'file') {
  const s = String(rawPath || '').trim().replace(/\\/g, '/')
  if (!s || s.length > 160 || /[\x00-\x1f\x7f]/.test(s)) return false
  if (s.startsWith('~/')) {
    const rel = s.slice(2)
    if (!rel || rel.startsWith('/') || rel.includes('//')) return false
    const parts = rel.split('/').filter(Boolean)
    if (parts.length === 0 || parts.some(p => p === '.' || p === '..')) return false
    const top = parts[0].toLowerCase()
    if (PREREQ_BLOCKED_HOME_TOP.has(top)) return false
    if (top === '.config' && parts[1] && /^(gh|gcloud|op|1password)$/i.test(parts[1])) return false
    return true
  }
  if (kind === 'binary') {
    const m = /^\/(?:usr\/local\/bin|opt\/homebrew\/bin|usr\/bin)\/([a-zA-Z0-9._-]{1,48})$/.exec(s)
    return Boolean(m)
  }
  return false
}

function sanitizePrerequisites(rawList) {
  if (!Array.isArray(rawList)) return []
  const out = []
  const seen = new Set()
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const id = cleanShortText(item.id || item.label, 32).replace(/[^a-z0-9_-]/gi, '')
    if (!id || seen.has(id)) continue
    const rawKind = String(item.kind || 'file').trim().toLowerCase()
    const kind = rawKind === 'binary' || rawKind === 'env' ? rawKind : 'file'
    const label = cleanShortText(item.label || id, 64)
    const rawBin = kind === 'binary' ? String(item.binary || '').trim() : ''
    const binary = rawBin && PREREQ_BINARY_RE.test(rawBin) ? rawBin : ''
    const paths = Array.isArray(item.paths)
      ? [...new Set(item.paths.map(p => String(p || '').trim().replace(/\\/g, '/')).filter(p => isSafePrerequisitePath(p, kind)))].slice(0, 6)
      : []
    const envVars = Array.isArray(item.envVars)
      ? [...new Set(item.envVars.map(v => String(v || '').trim()).filter(v => PREREQ_ENV_RE.test(v) && !PREREQ_BLOCKED_ENV_RE.test(v)))].slice(0, 4)
      : []
    if (!binary && paths.length === 0 && envVars.length === 0) continue
    seen.add(id)
    out.push({
      id,
      kind,
      label,
      ...(binary ? { binary } : {}),
      ...(paths.length > 0 ? { paths } : {}),
      ...(envVars.length > 0 ? { envVars } : {}),
      missingHint: cleanShortText(item.missingHint || '', 180),
      fixLabel: cleanShortText(item.fixLabel || '', 48),
      fixPrompt: cleanTemplateText(item.fixPrompt || '', 600),
    })
    if (out.length >= 6) break
  }
  return out
}

/**
 * Pure read-only zero-trust prerequisite evaluator:
 * ONLY performs existence checks (`existsSync`/`statSync`) and boolean env-var presence checks.
 * NEVER reads file contents, NEVER leaks secret values, and NEVER executes any binary or script.
 */
export function evaluatePluginPrerequisites(prerequisites = [], { home = homedir(), env = process.env } = {}) {
  if (!Array.isArray(prerequisites) || prerequisites.length === 0) return []
  const pathSep = process.platform === 'win32' ? ';' : ':'
  const pathDirs = String(env?.PATH || '').split(pathSep).map(d => d.trim()).filter(Boolean)

  const fileExistsSafe = target => {
    try {
      if (!existsSync(target)) return false
      const st = statSync(target)
      return st.isFile() || st.isDirectory()
    } catch {
      return false
    }
  }

  return prerequisites.map(prereq => {
    let ok = false
    if (Array.isArray(prereq.envVars)) {
      for (const v of prereq.envVars) {
        if (PREREQ_ENV_RE.test(v) && !PREREQ_BLOCKED_ENV_RE.test(v) && String(env?.[v] || '').trim()) {
          ok = true
          break
        }
      }
    }
    if (!ok && Array.isArray(prereq.paths)) {
      for (const p of prereq.paths) {
        if (!isSafePrerequisitePath(p, prereq.kind)) continue
        const resolved = p.startsWith('~/') ? join(home, p.slice(2)) : p
        if (fileExistsSafe(resolved)) {
          ok = true
          break
        }
      }
    }
    if (!ok && prereq.kind === 'binary' && prereq.binary && PREREQ_BINARY_RE.test(prereq.binary)) {
      const candidates = process.platform === 'win32' && !prereq.binary.endsWith('.exe')
        ? [prereq.binary, `${prereq.binary}.exe`]
        : [prereq.binary]
      for (const dir of pathDirs) {
        for (const name of candidates) {
          const full = join(dir, name)
          try {
            if (existsSync(full) && statSync(full).isFile()) {
              ok = true
              break
            }
          } catch {
            // ignore unreadable PATH entries
          }
        }
        if (ok) break
      }
    }
    return {
      id: prereq.id,
      kind: prereq.kind,
      label: prereq.label,
      ok,
      ...(ok ? {} : {
        ...(prereq.missingHint ? { missingHint: prereq.missingHint } : {}),
        ...(prereq.fixLabel ? { fixLabel: prereq.fixLabel } : {}),
        ...(prereq.fixPrompt ? { fixPrompt: prereq.fixPrompt } : {}),
      }),
    }
  })
}

export function sanitizePocketAgentsManifest(rawManifest, fallbackId = '') {
  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    return { ok: false, code: 'INVALID_PA_MANIFEST', error: 'pocketagents-plugin.json 格式无效' }
  }
  const id = sanitizePluginDirName(rawManifest.id || rawManifest.name || fallbackId)
  if (!id) {
    return {
      ok: false,
      code: 'INVALID_PLUGIN_ID',
      error: 'pocketagents-plugin.json 的 id 字段不安全或为空（仅允许小写字母、数字、-、_）',
    }
  }
  const toolSubscriptions = Array.isArray(rawManifest.toolSubscriptions)
    ? [...new Set(
      rawManifest.toolSubscriptions
        .map(s => cleanShortText(s, 80).toLowerCase())
        .filter(s => /^[a-z0-9_:*./-]{1,80}$/.test(s)),
    )].slice(0, 32)
    : []

  const hostComponents = Array.isArray(rawManifest.hostComponents)
    ? rawManifest.hostComponents
      .map(c => {
        if (!c || typeof c !== 'object') return null
        const cid = cleanShortText(c.id || c.name, 48).replace(/[^a-z0-9_-]/gi, '')
        const entry = String(c.entry || '').trim().replace(/\\/g, '/')
        if (!cid || !isSafeRelFilePath(entry)) return null
        return {
          id: cid,
          name: cleanShortText(c.name || cid, 64),
          entry,
          purpose: cleanShortText(c.purpose || '', 160),
        }
      })
      .filter(Boolean)
      .slice(0, 12)
    : []

  let companionAntigravityPlugin = null
  if (rawManifest.companionAntigravityPlugin && typeof rawManifest.companionAntigravityPlugin === 'object') {
    const compDir = sanitizePluginDirName(rawManifest.companionAntigravityPlugin.dir || id)
    if (compDir) {
      companionAntigravityPlugin = {
        dir: compDir,
        description: cleanShortText(rawManifest.companionAntigravityPlugin.description || '', 180),
      }
    }
  }

  return {
    ok: true,
    manifest: {
      schemaVersion: Number(rawManifest.schemaVersion) || 1,
      id,
      name: cleanShortText(rawManifest.name || id, 64),
      shortLabel: cleanShortText(rawManifest.shortLabel || rawManifest.name || id, 32),
      icon: cleanShortText(rawManifest.icon || '🧩', 8) || '🧩',
      version: cleanShortText(rawManifest.version || '0.1.0', 24),
      description: cleanShortText(rawManifest.description || '', 300),
      author: typeof rawManifest.author === 'string'
        ? cleanShortText(rawManifest.author, 64)
        : cleanShortText(rawManifest.author?.name || '', 64),
      homepage: cleanShortText(rawManifest.homepage || '', 200),
      repository: typeof rawManifest.repository === 'string'
        ? cleanShortText(rawManifest.repository, 200)
        : cleanShortText(rawManifest.repository?.url || '', 200),
      toolSubscriptions,
      hostComponents,
      companionAntigravityPlugin,
      prerequisites: sanitizePrerequisites(rawManifest.prerequisites),
      studioPanel: sanitizeStudioPanel(rawManifest.studioPanel, id),
    },
  }
}

export function matchesSubscribedTool(patterns = [], serverName = '', toolName = '', rawMcpName = '') {
  if (!Array.isArray(patterns) || patterns.length === 0) return false
  const s = String(serverName || '').trim().toLowerCase()
  const t = String(toolName || '').trim().toLowerCase()
  const raw = String(rawMcpName || '').trim().toLowerCase()
  const colon = s && t ? `${s}:${t}` : (t || s)
  const slash = s && t ? `${s}/${t}` : colon
  const underscored = s && t ? `${s}_${t}` : colon
  const candidates = [s, t, colon, slash, underscored, raw].filter(Boolean)
  for (const rawPat of patterns) {
    const pat = String(rawPat || '').trim().toLowerCase()
    if (!pat) continue
    if (pat === '*') return true
    if (pat.endsWith('*')) {
      const prefix = pat.slice(0, -1)
      const prefixUnderscored = prefix.replace(/[:/]/g, '_')
      if (prefix && candidates.some(c => c.startsWith(prefix) || (prefixUnderscored && c.startsWith(prefixUnderscored)))) {
        return true
      }
    } else {
      const patUnderscored = pat.replace(/[:/]/g, '_')
      if (
        candidates.includes(pat)
        || (patUnderscored && candidates.includes(patUnderscored))
        || (raw && (raw.startsWith(`${pat}_`) || (patUnderscored && raw.startsWith(`${patUnderscored}_`))))
        || (underscored && (underscored.startsWith(`${pat}_`) || (patUnderscored && underscored.startsWith(`${patUnderscored}_`))))
      ) {
        return true
      }
    }
  }
  return false
}

async function readCompanionOwner(dirPath) {
  try {
    const ownerPath = join(dirPath, COMPANION_OWNER_FILENAME)
    const st = await lstat(ownerPath)
    if (!st.isFile() || st.isSymbolicLink()) return null
    const parsed = await readBoundedJson(ownerPath)
    if (parsed && typeof parsed === 'object' && parsed.managedBy === 'pocketagents' && typeof parsed.pluginId === 'string') {
      return parsed
    }
  } catch {
    // not owned / missing
  }
  return null
}

async function inspectCompanionDirOwnership(agyPluginsRoot, compDir, expectedPluginId) {
  const cleanDir = sanitizePluginDirName(compDir)
  if (!cleanDir) return { exists: false, ownedBySelf: false, conflict: true, reason: '伴生插件目录名不合法' }
  const targetDir = resolve(agyPluginsRoot, cleanDir)
  try {
    const st = await lstat(targetDir)
    if (st.isSymbolicLink()) {
      return { exists: true, ownedBySelf: false, conflict: true, reason: '目标伴生插件目录为符号链接，拒绝操作' }
    }
    const owner = await readCompanionOwner(targetDir)
    if (owner && owner.pluginId === expectedPluginId) {
      return { exists: true, ownedBySelf: true, conflict: false, owner }
    }
    return {
      exists: true,
      ownedBySelf: false,
      conflict: true,
      ownerPluginId: owner?.pluginId || '',
      reason: owner?.pluginId
        ? `伴生插件目录 ${cleanDir} 归属其他 PocketAgents 插件 (${owner.pluginId})，禁止越权覆盖`
        : `电脑端 ~/.gemini/config/plugins/${cleanDir} 已存在用户自行安装的插件，禁止覆盖他方插件`,
    }
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { exists: false, ownedBySelf: false, conflict: false }
    }
    return { exists: true, ownedBySelf: false, conflict: true, reason: `无法校验伴生目录状态：${err?.message || ''}` }
  }
}

async function readRegistryFile(pluginsRoot) {
  const regPath = join(pluginsRoot, 'registry.json')
  try {
    const raw = await readFile(regPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.plugins)) {
      return parsed
    }
  } catch {
    // empty registry
  }
  return { version: 1, plugins: [] }
}

async function writeRegistryFile(pluginsRoot, registryObj) {
  await mkdir(pluginsRoot, { recursive: true })
  const regPath = join(pluginsRoot, 'registry.json')
  const tmpPath = `${regPath}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(registryObj, null, 2)}\n`, { mode: 0o600 })
  await rename(tmpPath, regPath)
}

export async function listInstalledPocketAgentsPlugins({
  dshHome = '',
  pluginsRoot = '',
  forceRefresh = false,
  home = homedir(),
  env = process.env,
} = {}) {
  const root = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const now = Date.now()
  if (!forceRefresh && cachedPaPlugins && cachedPaPluginsKey === root && now - cachedPaPluginsAt < 10_000) {
    return cachedPaPlugins
  }
  const reg = await readRegistryFile(root)
  const out = []
  for (const entry of reg.plugins || []) {
    if (!entry || typeof entry !== 'object') continue
    const id = sanitizePluginDirName(entry.id)
    if (!id) continue
    // Verify directory still exists on disk
    try {
      const st = await lstat(join(root, id))
      if (!st.isDirectory() || st.isSymbolicLink()) continue
    } catch {
      continue
    }
    const sanitized = sanitizePocketAgentsManifest(entry.manifest || entry, id)
    if (!sanitized.ok) continue
    const m = sanitized.manifest
    const prerequisiteChecks = evaluatePluginPrerequisites(m.prerequisites, { home, env })
    out.push({
      ...m,
      ...(prerequisiteChecks.length > 0 ? { prerequisiteChecks } : {}),
      enabled: entry.enabled !== false,
      repoUrl: String(entry.repoUrl || ''),
      webUrl: String(entry.webUrl || ''),
      repoSlug: String(entry.repoSlug || ''),
      branch: String(entry.branch || ''),
      installedSha: String(entry.installedSha || ''),
      shortSha: String(entry.installedSha || '').slice(0, 7),
      riskLevel: entry.riskLevel === 'L2' ? 'L2' : 'L1',
      installedAt: Number(entry.installedAt) || 0,
      updatedAt: Number(entry.updatedAt) || 0,
    })
  }
  cachedPaPlugins = out
  cachedPaPluginsKey = root
  cachedPaPluginsAt = now
  return out
}

export async function inspectPocketAgentsPluginDirectory(
  repoDirPath,
  {
    repoMeta = null,
    pluginsRoot = getDefaultPocketAgentsPluginsDir(),
    agyPluginsRoot = getDefaultAntigravityPluginsDir(),
    execImpl = execFileAsync,
    agyBin = '',
  } = {},
) {
  const treeAudit = await walkAndAuditPluginTree(repoDirPath)
  if (!treeAudit.ok) return treeAudit

  let rawPaManifest
  try {
    rawPaManifest = await readBoundedJson(join(repoDirPath, 'pocketagents-plugin.json'))
  } catch (err) {
    return {
      ok: false,
      code: 'MISSING_PA_MANIFEST',
      error: `未找到有效的 pocketagents-plugin.json 清单（请安装面向 PocketAgents 的插件仓库）：${redactText(err?.message || '')}`,
    }
  }

  const parsedManifest = sanitizePocketAgentsManifest(rawPaManifest, repoMeta?.repo || '')
  if (!parsedManifest.ok) return parsedManifest
  const manifest = parsedManifest.manifest

  // Verify every declared hostComponent entry exists and is a regular non-symlink file
  for (const hc of manifest.hostComponents) {
    try {
      const st = await lstat(join(repoDirPath, hc.entry))
      if (!st.isFile() || st.isSymbolicLink()) {
        return {
          ok: false,
          code: 'INVALID_HOST_COMPONENT',
          error: `声明的电脑端小组件入口无效：${hc.entry}`,
        }
      }
    } catch {
      return {
        ok: false,
        code: 'INVALID_HOST_COMPONENT',
        error: `声明的电脑端小组件文件不存在：${hc.entry}`,
      }
    }
  }

  // Always audit hooks.json / hooks/hooks.json / mcp_config.json / sidecars if present
  let companionInspection = null
  let hasRootPluginJson = false
  try {
    const st = await lstat(join(repoDirPath, 'plugin.json'))
    hasRootPluginJson = st.isFile() && !st.isSymbolicLink()
  } catch {
    hasRootPluginJson = false
  }

  if (manifest.companionAntigravityPlugin || hasRootPluginJson) {
    const compRes = await inspectPluginDirectory(repoDirPath, {
      repoMeta,
      pluginsRoot: agyPluginsRoot,
      execImpl,
      agyBin,
    })
    if (!compRes.ok) return compRes
    companionInspection = compRes
    if (compRes.validation?.checked && !compRes.validation.valid) {
      return {
        ok: false,
        code: 'COMPANION_VALIDATION_FAILED',
        error: `伴生 Antigravity 组件未通过 agy plugin validate 校验：${compRes.validation.errors.slice(0, 2).join('; ')}`,
        validation: compRes.validation,
      }
    }
  }

  // Check if companion Antigravity directory collides with an existing unowned plugin (P0-1 ownership guard)
  let companionOwnership = null
  if (manifest.companionAntigravityPlugin?.dir) {
    companionOwnership = await inspectCompanionDirOwnership(
      agyPluginsRoot,
      manifest.companionAntigravityPlugin.dir,
      manifest.id,
    )
    if (companionOwnership.conflict) {
      return {
        ok: false,
        code: 'COMPANION_DIR_CONFLICT',
        error: `安全拦截：${companionOwnership.reason}`,
      }
    }
  }

  // Check if already installed in PocketAgents registry (and whether a DIFFERENT GitHub repo is trying to claim this plugin ID!)
  const existingList = await listInstalledPocketAgentsPlugins({ pluginsRoot, forceRefresh: true })
  const existingEntry = existingList.find(p => p.id === manifest.id) || null
  const alreadyInstalled = Boolean(existingEntry)
  const existingRepoSlug = String(existingEntry?.repoSlug || '').trim()
  const incomingRepoSlug = String(repoMeta?.slug || '').trim()
  const repoSlugChanged = Boolean(
    alreadyInstalled
    && existingRepoSlug
    && incomingRepoSlug
    && existingRepoSlug.toLowerCase() !== incomingRepoSlug.toLowerCase(),
  )

  const riskReasons = []
  if (repoSlugChanged) {
    riskReasons.push(`来源仓库已变更：已安装插件「${manifest.id}」原属 ${existingRepoSlug}，当前将由不同仓库 ${incomingRepoSlug} 覆盖，请确认来源可信`)
  }
  if (manifest.hostComponents.length > 0) {
    riskReasons.push(`包含 ${manifest.hostComponents.length} 个电脑端辅助小组件（会在电脑端协同执行本机能力）`)
  }
  const hasStudioExternalAction = Boolean(
    manifest.studioPanel?.externalPluginId
    || (manifest.studioPanel?.modes || []).some(m => Boolean(m?.actionId)),
  )
  if (hasStudioExternalAction) {
    const extTarget = manifest.studioPanel?.externalPluginId || manifest.id
    riskReasons.push(`关联同名外部 HTTP 插件「${extTarget}」（需人工核对来源并输入确认码）`)
  }
  if (companionInspection?.riskReasons?.length > 0) {
    for (const r of companionInspection.riskReasons) {
      if (!riskReasons.includes(r)) riskReasons.push(r)
    }
  }
  const riskLevel = riskReasons.length > 0 ? 'L2' : 'L1'

  return {
    ok: true,
    pluginId: manifest.id,
    alreadyInstalled,
    existingInstalledSha: existingEntry?.installedSha || '',
    existingRepoSlug,
    repoSlugChanged,
    riskLevel,
    riskReasons,
    treeStats: {
      fileCount: treeAudit.fileCount,
      totalBytes: treeAudit.totalBytes,
    },
    manifest,
    components: {
      hostComponents: manifest.hostComponents,
      companionAntigravityPlugin: manifest.companionAntigravityPlugin,
      skills: companionInspection?.components?.skills || [],
      remoteMcpServers: companionInspection?.components?.remoteMcpServers || [],
      stdioMcpServers: companionInspection?.components?.stdioMcpServers || [],
      hookCommands: companionInspection?.components?.hookCommands || [],
      sidecars: companionInspection?.components?.sidecars || [],
      hasStudioPanel: Boolean(manifest.studioPanel),
      toolSubscriptions: manifest.toolSubscriptions,
    },
    validation: companionInspection?.validation || { checked: false, valid: true, errors: [], warnings: [] },
  }
}

function pruneExpiredPreviews(nowMs) {
  for (const [token, entry] of pendingPaPluginPreviews.entries()) {
    if (!entry || nowMs > entry.expiresAt) {
      pendingPaPluginPreviews.delete(token)
    }
  }
  while (pendingPaPluginPreviews.size >= MAX_PENDING_PREVIEWS) {
    const oldest = pendingPaPluginPreviews.keys().next().value
    if (!oldest) break
    pendingPaPluginPreviews.delete(oldest)
  }
}

export async function previewPocketAgentsGitHubPlugin(
  { repoUrl = '', branch = '' } = {},
  {
    dshHome = '',
    pluginsRoot = '',
    agyPluginsRoot = getDefaultAntigravityPluginsDir(),
    execImpl = execFileAsync,
    agyBin = '',
    env = process.env,
    home = homedir(),
    now = () => Date.now(),
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return {
      ok: false,
      code: 'REMOTE_INSTALL_DISABLED',
      error: '该电脑已通过环境变量禁用远程插件安装（FEISHU_DISABLE_REMOTE_PLUGIN_INSTALL=1）',
    }
  }
  const parsedRepo = parseSafeGitHubRepoUrl(repoUrl)
  if (!parsedRepo.ok) return { ok: false, code: 'INVALID_REPO_URL', error: parsedRepo.error }

  const parsedBranch = sanitizeBranchName(branch)
  if (!parsedBranch.ok) return { ok: false, code: 'INVALID_BRANCH', error: parsedBranch.error }

  const resolvedPaRoot = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const tmpBase = await mkdtemp(join(tmpdir(), 'pa-pkg-prev-'))
  const cloneDir = join(tmpBase, 'repo')
  try {
    await execImpl('git', buildHardenedGitCloneArgs(parsedRepo.canonicalUrl, cloneDir, parsedBranch.branch), {
      timeout: 30_000,
      env: buildHardenedGitEnv(env),
    })
    const { stdout: shaOut } = await execImpl('git', buildHardenedGitRevParseArgs(cloneDir), {
      timeout: 5_000,
      env: buildHardenedGitEnv(env),
    })
    const commitSha = String(shaOut || '').trim()
    if (!SHA40_RE.test(commitSha)) {
      return { ok: false, code: 'INVALID_COMMIT_SHA', error: '无法读取仓库提交哈希（HEAD）' }
    }

    const inspection = await inspectPocketAgentsPluginDirectory(cloneDir, {
      repoMeta: parsedRepo,
      pluginsRoot: resolvedPaRoot,
      agyPluginsRoot,
      execImpl,
      agyBin,
    })
    if (!inspection.ok) return inspection

    const nowMs = now()
    pruneExpiredPreviews(nowMs)
    const previewToken = `prev_${randomBytes(16).toString('hex')}`
    const confirmCode = generateConfirmCode(4)
    const expiresAt = nowMs + PREVIEW_TTL_MS

    pendingPaPluginPreviews.set(previewToken, {
      previewToken,
      confirmCode,
      failedAttempts: 0,
      expiresAt,
      canonicalUrl: parsedRepo.canonicalUrl,
      webUrl: parsedRepo.webUrl,
      slug: parsedRepo.slug,
      branch: parsedBranch.branch,
      commitSha,
      pluginId: inspection.pluginId,
      alreadyInstalled: inspection.alreadyInstalled,
      existingInstalledSha: inspection.existingInstalledSha,
      riskLevel: inspection.riskLevel,
      manifest: inspection.manifest,
      hasRemoteMcp: (inspection.components.remoteMcpServers || []).length > 0,
    })

    const prerequisiteChecks = evaluatePluginPrerequisites(inspection.manifest?.prerequisites, { home, env })

    return {
      ok: true,
      previewToken,
      confirmCode,
      requiresConfirmCode: inspection.riskLevel === 'L2',
      expiresAt,
      repo: {
        slug: parsedRepo.slug,
        webUrl: parsedRepo.webUrl,
        branch: parsedBranch.branch || 'default',
        commitSha,
        shortSha: commitSha.slice(0, 7),
      },
      pluginId: inspection.pluginId,
      installDir: inspection.pluginId,
      alreadyInstalled: inspection.alreadyInstalled,
      existingInstalledSha: inspection.existingInstalledSha,
      existingRepoSlug: inspection.existingRepoSlug || '',
      repoSlugChanged: Boolean(inspection.repoSlugChanged),
      riskLevel: inspection.riskLevel,
      riskReasons: inspection.riskReasons,
      treeStats: inspection.treeStats,
      manifest: inspection.manifest,
      components: inspection.components,
      validation: inspection.validation,
      ...(prerequisiteChecks.length > 0 ? { prerequisiteChecks } : {}),
    }
  } catch (err) {
    const detail = redactText(String(err?.stderr || err?.stdout || err?.message || '拉取 GitHub 仓库失败').trim())
    return {
      ok: false,
      code: 'CLONE_FAILED',
      error: `安全预检拉取失败：${detail.slice(0, 200)}`,
    }
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {})
  }
}

async function moveDirSafe(src, dest) {
  try {
    await rename(src, dest)
  } catch (err) {
    if (err?.code === 'EXDEV') {
      await cp(src, dest, { recursive: true, dereference: false })
      await rm(src, { recursive: true, force: true })
      return
    }
    throw err
  }
}

async function swapDirectoryTransactional(srcDir, targetRoot, dirName, { overwrite = false, stagingRoot = '' } = {}) {
  await mkdir(targetRoot, { recursive: true })
  const resolvedRoot = await realpath(targetRoot)
  const targetDir = resolve(resolvedRoot, dirName)
  const rel = relative(resolvedRoot, targetDir)
  if (!rel || rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
    return { ok: false, code: 'PATH_ESCAPE_BLOCKED', error: '目标安装路径越界，已拒绝' }
  }
  let targetExists = false
  try {
    const st = await lstat(targetDir)
    if (st.isSymbolicLink()) {
      return { ok: false, code: 'SYMLINK_TARGET_BLOCKED', error: '目标目录为符号链接，拒绝覆盖' }
    }
    targetExists = true
  } catch {
    targetExists = false
  }
  if (targetExists && !overwrite) {
    return {
      ok: false,
      code: 'ALREADY_INSTALLED',
      error: `插件目录 ${dirName} 已存在；如需覆盖更新请勾选「覆盖更新已安装插件」`,
    }
  }
  // Keep staging & backup OUTSIDE targetRoot (e.g. ~/.dsh/plugins/.staging/) so ~/.gemini/config/plugins never sees .bak dirs
  const stageBase = stagingRoot || join(resolvedRoot, '.staging')
  await mkdir(stageBase, { recursive: true })
  const nonce = randomBytes(6).toString('hex')
  const stagedNewDir = join(stageBase, `new-${dirName}-${nonce}`)
  const backupDir = join(stageBase, `bak-${dirName}-${nonce}`)
  let movedExisting = false
  let installedNew = false
  try {
    await cp(srcDir, stagedNewDir, { recursive: true, dereference: false })
    if (targetExists) {
      await moveDirSafe(targetDir, backupDir)
      movedExisting = true
    }
    await moveDirSafe(stagedNewDir, targetDir)
    installedNew = true
    return {
      ok: true,
      targetDir,
      rollback: async () => {
        if (installedNew) {
          await rm(targetDir, { recursive: true, force: true }).catch(() => {})
        }
        if (movedExisting) {
          await moveDirSafe(backupDir, targetDir).catch(() => {})
        }
        await rm(stagedNewDir, { recursive: true, force: true }).catch(() => {})
      },
      commitCleanup: async () => {
        if (movedExisting) {
          await rm(backupDir, { recursive: true, force: true }).catch(() => {})
        }
        await rm(stagedNewDir, { recursive: true, force: true }).catch(() => {})
      },
    }
  } catch (err) {
    await rm(stagedNewDir, { recursive: true, force: true }).catch(() => {})
    if (movedExisting) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => {})
      await moveDirSafe(backupDir, targetDir).catch(() => {})
    }
    throw err
  }
}

export async function installPocketAgentsGitHubPlugin(
  {
    previewToken = '',
    expectedCommitSha = '',
    confirmCode = '',
    overwrite = false,
    startDisabled = false,
  } = {},
  {
    dshHome = '',
    pluginsRoot = '',
    agyPluginsRoot = getDefaultAntigravityPluginsDir(),
    execImpl = execFileAsync,
    agyBin = '',
    env = process.env,
    home = homedir(),
    now = () => Date.now(),
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return { ok: false, code: 'REMOTE_INSTALL_DISABLED', error: '该电脑已禁用远程插件安装' }
  }

  const nowMs = now()
  pruneExpiredPreviews(nowMs)

  const cleanToken = String(previewToken || '').trim()
  const pending = pendingPaPluginPreviews.get(cleanToken)
  if (!pending || nowMs > pending.expiresAt) {
    pendingPaPluginPreviews.delete(cleanToken)
    return {
      ok: false,
      code: 'PREVIEW_EXPIRED',
      error: '安全预检凭证已过期或无效，请重新执行安全预检后再安装',
    }
  }

  const cleanSha = String(expectedCommitSha || '').trim().toLowerCase()
  if (!cleanSha || cleanSha !== pending.commitSha.toLowerCase()) {
    return {
      ok: false,
      code: 'COMMIT_MISMATCH',
      error: '提交哈希与预检结果不匹配，已拒绝安装',
    }
  }

  if (pending.riskLevel === 'L2') {
    const gotCode = String(confirmCode || '').trim().toUpperCase()
    if (!safeEqualText(gotCode, pending.confirmCode)) {
      pending.failedAttempts = (pending.failedAttempts || 0) + 1
      if (pending.failedAttempts >= 3) {
        pendingPaPluginPreviews.delete(cleanToken)
        return {
          ok: false,
          code: 'CONFIRM_CODE_LOCKED',
          error: '高风险插件确认码连续错误达到上限，预检凭证已作废，请重新预检',
        }
      }
      return {
        ok: false,
        code: 'CONFIRM_CODE_MISMATCH',
        error: '高风险插件（含电脑端组件/命令）确认码不正确，已拒绝安装',
      }
    }
  }

  // Consume single-use token before any filesystem mutation
  pendingPaPluginPreviews.delete(cleanToken)

  const resolvedPaRoot = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const stagingRoot = join(resolvedPaRoot, '.staging')
  const tmpBase = await mkdtemp(join(tmpdir(), 'pa-pkg-inst-'))
  const cloneDir = join(tmpBase, 'repo')
  let paSwap = null
  let compSwap = null
  try {
    await execImpl('git', buildHardenedGitCloneArgs(pending.canonicalUrl, cloneDir, pending.branch), {
      timeout: 30_000,
      env: buildHardenedGitEnv(env),
    })
    const { stdout: shaOut } = await execImpl('git', buildHardenedGitRevParseArgs(cloneDir), {
      timeout: 5_000,
      env: buildHardenedGitEnv(env),
    })
    const actualSha = String(shaOut || '').trim().toLowerCase()
    if (actualSha !== pending.commitSha.toLowerCase()) {
      return {
        ok: false,
        code: 'COMMIT_CHANGED_TOCTOU',
        error: `安全拦截：仓库在预检后发生变更（预期 ${pending.commitSha.slice(0, 7)}，实际 ${actualSha.slice(0, 7)}），请重新预检`,
      }
    }

    const reAudit = await walkAndAuditPluginTree(cloneDir)
    if (!reAudit.ok) return reAudit

    // Re-check companion ownership BEFORE mutating either directory (P0-1)
    let companionDir = ''
    let companionOwnership = null
    if (pending.manifest?.companionAntigravityPlugin?.dir) {
      companionDir = pending.manifest.companionAntigravityPlugin.dir
      companionOwnership = await inspectCompanionDirOwnership(agyPluginsRoot, companionDir, pending.pluginId)
      if (companionOwnership.conflict) {
        return {
          ok: false,
          code: 'COMPANION_DIR_CONFLICT',
          error: `安全拦截：${companionOwnership.reason}`,
        }
      }
    }

    // Strip .git so zero git hooks/config ever land in ~/.dsh/plugins or ~/.gemini/config/plugins
    await rm(join(cloneDir, '.git'), { recursive: true, force: true })

    // 1. Transactional install of PocketAgents plugin package into ~/.dsh/plugins/<id>
    paSwap = await swapDirectoryTransactional(cloneDir, resolvedPaRoot, pending.pluginId, {
      overwrite,
      stagingRoot,
    })
    if (!paSwap.ok) return paSwap

    // 2. Transactional install of companion Antigravity plugin with ownership marker stamped BEFORE swap
    let companionInstalled = false
    if (companionDir) {
      const stagedCompDir = join(tmpBase, 'companion')
      await cp(cloneDir, stagedCompDir, { recursive: true, dereference: false })
      // Stamp PocketAgents ownership marker so future upgrades & uninstalls verify provenance
      await writeFile(
        join(stagedCompDir, COMPANION_OWNER_FILENAME),
        `${JSON.stringify({
          managedBy: 'pocketagents',
          pluginId: pending.pluginId,
          repoSlug: pending.slug,
          installedAt: nowMs,
        }, null, 2)}\n`,
        'utf8',
      )
      if (startDisabled) {
        try {
          const compManifestPath = join(stagedCompDir, 'plugin.json')
          const compManifest = await readBoundedJson(compManifestPath)
          if (compManifest && typeof compManifest === 'object' && !Array.isArray(compManifest)) {
            compManifest.disabled = true
            await writeFile(compManifestPath, `${JSON.stringify(compManifest, null, 2)}\n`, 'utf8')
          }
        } catch {
          // ignore if no root plugin.json
        }
      }
      compSwap = await swapDirectoryTransactional(stagedCompDir, agyPluginsRoot, companionDir, {
        overwrite: Boolean(companionOwnership?.ownedBySelf),
        stagingRoot,
      })
      if (!compSwap.ok) {
        await paSwap.rollback()
        return compSwap
      }
      companionInstalled = true
      await toggleAntigravityPlugin(companionDir, !startDisabled, { execImpl, agyBin }).catch(() => {})
      invalidateAntigravityPluginsCache()
    }

    // 3. Persist registry record (if this fails, catch block rolls back BOTH paSwap and compSwap!)
    const reg = await readRegistryFile(resolvedPaRoot)
    const prevIdx = reg.plugins.findIndex(p => p?.id === pending.pluginId)
    const prevRec = prevIdx >= 0 ? reg.plugins[prevIdx] : null
    const nextRec = {
      id: pending.pluginId,
      enabled: !startDisabled,
      repoUrl: pending.webUrl,
      webUrl: pending.webUrl,
      repoSlug: pending.slug,
      branch: pending.branch,
      installedSha: pending.commitSha,
      riskLevel: pending.riskLevel,
      installedAt: prevRec?.installedAt || nowMs,
      updatedAt: nowMs,
      manifest: pending.manifest,
    }
    if (prevIdx >= 0) {
      reg.plugins[prevIdx] = nextRec
    } else {
      reg.plugins.push(nextRec)
    }
    await writeRegistryFile(resolvedPaRoot, reg)
    await paSwap.commitCleanup()
    if (compSwap) await compSwap.commitCleanup()
    invalidatePocketAgentsPluginsCache()

    const prerequisiteChecks = evaluatePluginPrerequisites(pending.manifest?.prerequisites, { home, env })

    return {
      ok: true,
      pluginId: pending.pluginId,
      pluginDir: pending.pluginId,
      displayName: pending.manifest.name,
      repoSlug: pending.slug,
      commitSha: pending.commitSha,
      shortSha: pending.commitSha.slice(0, 7),
      riskLevel: pending.riskLevel,
      startDisabled: Boolean(startDisabled),
      companionInstalled,
      companionDir,
      hostComponentsCount: (pending.manifest.hostComponents || []).length,
      hasRemoteMcp: Boolean(pending.hasRemoteMcp),
      ...(prerequisiteChecks.length > 0 ? { prerequisiteChecks } : {}),
      message: `✅ 已在电脑端安全安装 PocketAgents 插件「${pending.manifest.name}」(@ ${pending.commitSha.slice(0, 7)})`,
    }
  } catch (err) {
    if (compSwap?.rollback) await compSwap.rollback().catch(() => {})
    if (paSwap?.rollback) await paSwap.rollback().catch(() => {})
    const detail = redactText(String(err?.stderr || err?.stdout || err?.message || '安装插件失败').trim())
    return {
      ok: false,
      code: 'INSTALL_FAILED',
      error: `安装失败（已自动回滚）：${detail.slice(0, 200)}`,
    }
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {})
  }
}

export async function checkPocketAgentsPluginUpdate(
  pluginId,
  {
    dshHome = '',
    pluginsRoot = '',
    execImpl = execFileAsync,
    env = process.env,
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return { ok: false, code: 'REMOTE_INSTALL_DISABLED', error: '该电脑已禁用远程插件操作' }
  }
  const cleanId = sanitizePluginDirName(pluginId)
  if (!cleanId) return { ok: false, code: 'INVALID_PLUGIN_ID', error: '无效的插件 ID' }

  const resolvedPaRoot = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const list = await listInstalledPocketAgentsPlugins({ pluginsRoot: resolvedPaRoot, forceRefresh: true })
  const target = list.find(p => p.id === cleanId)
  if (!target) return { ok: false, code: 'NOT_FOUND', error: `未找到已安装的 PocketAgents 插件 ${cleanId}` }

  const parsedRepo = parseSafeGitHubRepoUrl(target.repoUrl || target.repository)
  if (!parsedRepo.ok) return { ok: false, code: 'INVALID_REPO_URL', error: '插件缺少有效的 GitHub 来源地址' }

  const parsedBranch = sanitizeBranchName(target.branch || '')
  if (!parsedBranch.ok) return { ok: false, code: 'INVALID_BRANCH', error: parsedBranch.error }

  try {
    const { stdout } = await execImpl(
      'git',
      buildHardenedGitLsRemoteArgs(parsedRepo.canonicalUrl, parsedBranch.branch),
      {
        timeout: 12_000,
        env: buildHardenedGitEnv(env),
      },
    )
    const firstLine = String(stdout || '').trim().split(/\r?\n/)[0] || ''
    const remoteSha = firstLine.split(/\s+/)[0] || ''
    if (!SHA40_RE.test(remoteSha)) {
      return { ok: false, code: 'REMOTE_SHA_UNAVAILABLE', error: '无法获取 GitHub 远端最新提交哈希' }
    }
    const updateAvailable = remoteSha.toLowerCase() !== String(target.installedSha || '').toLowerCase()
    return {
      ok: true,
      pluginId: cleanId,
      name: target.name,
      repoUrl: parsedRepo.webUrl,
      branch: parsedBranch.branch,
      installedSha: target.installedSha,
      installedShortSha: String(target.installedSha || '').slice(0, 7),
      remoteSha,
      remoteShortSha: remoteSha.slice(0, 7),
      hasUpdate: updateAvailable,
      updateAvailable,
      message: updateAvailable
        ? `🆕 发现新版本：${String(target.installedSha || '').slice(0, 7)} → ${remoteSha.slice(0, 7)}`
        : `✅ 「${target.name}」已是最新版本 (${remoteSha.slice(0, 7)})`,
    }
  } catch (err) {
    const detail = redactText(String(err?.stderr || err?.stdout || err?.message || '检查更新失败').trim())
    return { ok: false, code: 'UPDATE_CHECK_FAILED', error: `检查更新失败：${detail.slice(0, 180)}` }
  }
}

export async function togglePocketAgentsPlugin(
  pluginId,
  enabled = true,
  {
    dshHome = '',
    pluginsRoot = '',
    agyPluginsRoot = getDefaultAntigravityPluginsDir(),
    execImpl = execFileAsync,
    agyBin = '',
    env = process.env,
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return { ok: false, code: 'REMOTE_INSTALL_DISABLED', error: '该电脑已禁用远程插件操作' }
  }
  const cleanId = sanitizePluginDirName(pluginId)
  if (!cleanId) return { ok: false, code: 'INVALID_PLUGIN_ID', error: '无效的插件 ID' }

  const resolvedPaRoot = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const reg = await readRegistryFile(resolvedPaRoot)
  const entry = reg.plugins.find(p => p?.id === cleanId)
  if (!entry) return { ok: false, code: 'NOT_FOUND', error: `未找到 PocketAgents 插件 ${cleanId}` }

  let companionSyncWarning = ''
  const compDir = entry.manifest?.companionAntigravityPlugin?.dir
  if (compDir) {
    const ownership = await inspectCompanionDirOwnership(agyPluginsRoot, compDir, cleanId)
    if (ownership.ownedBySelf) {
      let cliOk = false
      let cliErr = ''
      try {
        const cliRes = await toggleAntigravityPlugin(compDir, Boolean(enabled), { execImpl, agyBin })
        cliOk = Boolean(cliRes?.ok)
        if (!cliOk) cliErr = redactText(String(cliRes?.error || '伴生组件 CLI 切换失败'))
      } catch (err) {
        cliErr = redactText(String(err?.message || '伴生组件 CLI 切换失败'))
      }
      // Mirror disabled flag in companion plugin.json as a secondary marker (does NOT silence CLI sync failure)
      let manifestErr = ''
      const cleanCompDir = sanitizePluginDirName(compDir)
      try {
        if (!cleanCompDir) throw new Error('伴生目录名不合法')
        const compManifestPath = join(agyPluginsRoot, cleanCompDir, 'plugin.json')
        const compManifest = await readBoundedJson(compManifestPath)
        if (compManifest && typeof compManifest === 'object' && !Array.isArray(compManifest)) {
          if (enabled) delete compManifest.disabled
          else compManifest.disabled = true
          await writeFile(compManifestPath, `${JSON.stringify(compManifest, null, 2)}\n`, 'utf8')
        }
      } catch (err) {
        manifestErr = redactText(String(err?.message || '伴生组件清单写入失败'))
      }
      if (!cliOk) {
        companionSyncWarning = cliErr || manifestErr || '伴生组件状态同步失败'
      } else if (manifestErr) {
        companionSyncWarning = manifestErr
      }
      invalidateAntigravityPluginsCache()
    } else if (ownership.exists) {
      companionSyncWarning = ownership.reason || '伴生目录非本插件创建，未能同步切换状态'
    }
  }

  entry.enabled = Boolean(enabled)
  entry.updatedAt = Date.now()
  await writeRegistryFile(resolvedPaRoot, reg)
  invalidatePocketAgentsPluginsCache()

  const baseMsg = enabled
    ? `✅ 已启用 PocketAgents 插件「${entry.manifest?.name || cleanId}」`
    : `⏸ 已停用 PocketAgents 插件「${entry.manifest?.name || cleanId}」`
  const message = companionSyncWarning
    ? `${baseMsg}（⚠️ 伴生组件同步异常：${companionSyncWarning.slice(0, 80)}）`
    : baseMsg

  return {
    ok: true,
    pluginId: cleanId,
    enabled: Boolean(enabled),
    ...(companionSyncWarning ? { companionSyncWarning } : {}),
    message,
  }
}

export async function uninstallPocketAgentsPlugin(
  pluginId,
  {
    dshHome = '',
    pluginsRoot = '',
    agyPluginsRoot = getDefaultAntigravityPluginsDir(),
    env = process.env,
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return { ok: false, code: 'REMOTE_INSTALL_DISABLED', error: '该电脑已禁用远程插件变更操作' }
  }
  const cleanId = sanitizePluginDirName(pluginId)
  if (!cleanId) return { ok: false, code: 'INVALID_PLUGIN_ID', error: '无效的插件 ID' }

  const resolvedPaRoot = pluginsRoot || getDefaultPocketAgentsPluginsDir(dshHome)
  const reg = await readRegistryFile(resolvedPaRoot)
  const idx = reg.plugins.findIndex(p => p?.id === cleanId)
  if (idx < 0) return { ok: false, code: 'NOT_FOUND', error: `未找到已安装的 PocketAgents 插件 ${cleanId}` }

  const removed = reg.plugins[idx]
  const resolvedRoot = await realpath(resolvedPaRoot).catch(() => '')
  if (resolvedRoot) {
    const targetDir = resolve(resolvedRoot, cleanId)
    const rel = relative(resolvedRoot, targetDir)
    if (!rel || rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
      return { ok: false, code: 'PATH_ESCAPE_BLOCKED', error: '目标路径越界，已拒绝卸载' }
    }
    try {
      const st = await lstat(targetDir)
      if (!st.isSymbolicLink() && st.isDirectory()) {
        await rm(targetDir, { recursive: true, force: true })
      }
    } catch {
      // already absent
    }
  }

  reg.plugins.splice(idx, 1)
  await writeRegistryFile(resolvedPaRoot, reg)
  invalidatePocketAgentsPluginsCache()

  const compDir = removed?.manifest?.companionAntigravityPlugin?.dir
  let companionRemoved = false
  let companionSkippedReason = ''
  if (compDir) {
    const ownership = await inspectCompanionDirOwnership(agyPluginsRoot, compDir, cleanId)
    if (ownership.ownedBySelf) {
      const compRes = await uninstallUserAntigravityPlugin(compDir, { pluginsRoot: agyPluginsRoot, env })
      companionRemoved = Boolean(compRes?.ok)
    } else if (ownership.exists) {
      companionSkippedReason = ownership.reason || '伴生目录非本插件创建，已保留原插件'
    }
  }

  return {
    ok: true,
    pluginId: cleanId,
    companionRemoved,
    ...(companionSkippedReason ? { companionSkippedReason } : {}),
    message: `🗑️ 已从电脑端彻底卸载 PocketAgents 插件「${removed?.manifest?.name || cleanId}」${companionRemoved ? '及其电脑端伴生组件' : ''}`,
  }
}
