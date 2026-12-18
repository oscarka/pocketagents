import { randomBytes, timingSafeEqual } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { redactText } from './redact.js'
import { execFileAsync } from './antigravity/shared-utils.js'
import { invalidateAntigravityPluginsCache, toggleAntigravityPlugin } from './antigravity/meta-and-plugins.js'
import {
  buildHardenedGitCloneArgs,
  buildHardenedGitLsRemoteArgs,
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
  const type = ['select', 'toggle', 'text', 'number'].includes(raw.type) ? raw.type : 'text'
  const options = Array.isArray(raw.options)
    ? raw.options
      .map(opt => {
        if (typeof opt === 'string') return { value: cleanShortText(opt, 64), label: cleanShortText(opt, 80) }
        if (opt && typeof opt === 'object') {
          const v = cleanShortText(opt.value, 64)
          const l = cleanShortText(opt.label || v, 80)
          return v ? { value: v, label: l } : null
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

function sanitizeStudioPanel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const modes = Array.isArray(raw.modes)
    ? raw.modes
      .map(m => {
        if (!m || typeof m !== 'object') return null
        const id = sanitizePluginDirName(m.id || '') || cleanShortText(m.id, 32).replace(/[^a-z0-9_-]/gi, '')
        const label = cleanShortText(m.label || id, 48)
        if (!id || !label) return null
        const fields = Array.isArray(m.fields) ? m.fields.map(sanitizeStudioField).filter(Boolean).slice(0, 12) : []
        return {
          id,
          label,
          fields,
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
        return { id, label, promptTemplate }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  if (modes.length === 0 && uploadTargets.length === 0 && quickActions.length === 0) return null
  return {
    title: cleanShortText(raw.title || '插件工作台', 64),
    subtitle: cleanShortText(raw.subtitle || '', 120),
    balanceField: cleanShortText(raw.balanceField || 'available', 48),
    currencyUnit: cleanShortText(raw.currencyUnit || 'Credits', 24),
    supportsAssetLibrary: raw.supportsAssetLibrary !== false,
    supportsAttachmentUpload: raw.supportsAttachmentUpload !== false,
    modes,
    uploadTargets,
    quickActions,
    galleryActions,
  }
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
        .filter(s => /^[a-z0-9_:*.-]{1,80}$/.test(s)),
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
      studioPanel: sanitizeStudioPanel(rawManifest.studioPanel),
    },
  }
}

export function matchesSubscribedTool(patterns = [], serverName = '', toolName = '') {
  if (!Array.isArray(patterns) || patterns.length === 0) return false
  const s = String(serverName || '').trim().toLowerCase()
  const t = String(toolName || '').trim().toLowerCase()
  const combined = s && t ? `${s}:${t}` : (t || s)
  const underscored = s && t ? `${s}_${t}` : combined
  const candidates = [s, t, combined, underscored].filter(Boolean)
  for (const rawPat of patterns) {
    const pat = String(rawPat || '').trim().toLowerCase()
    if (!pat) continue
    if (pat === '*') return true
    if (pat.endsWith('*')) {
      const prefix = pat.slice(0, -1)
      if (candidates.some(c => c.startsWith(prefix))) return true
    } else if (candidates.includes(pat)) {
      return true
    }
  }
  return false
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
    out.push({
      ...m,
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

  // Check if already installed in PocketAgents registry
  const existingList = await listInstalledPocketAgentsPlugins({ pluginsRoot, forceRefresh: true })
  const existingEntry = existingList.find(p => p.id === manifest.id) || null
  const alreadyInstalled = Boolean(existingEntry)

  const riskReasons = []
  if (manifest.hostComponents.length > 0) {
    riskReasons.push(`包含 ${manifest.hostComponents.length} 个电脑端辅助小组件（会在电脑端协同执行本机能力）`)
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
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    const { stdout: shaOut } = await execImpl('git', ['-C', cloneDir, 'rev-parse', 'HEAD'], { timeout: 5_000 })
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
      riskLevel: inspection.riskLevel,
      riskReasons: inspection.riskReasons,
      treeStats: inspection.treeStats,
      manifest: inspection.manifest,
      components: inspection.components,
      validation: inspection.validation,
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

async function copyDirectoryAtomicWithRollback(srcDir, targetRoot, dirName, { overwrite = false } = {}) {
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
  const backupDir = `${targetDir}.bak.${randomBytes(4).toString('hex')}`
  let movedExisting = false
  try {
    if (targetExists) {
      await rename(targetDir, backupDir)
      movedExisting = true
    }
    await cp(srcDir, targetDir, { recursive: true, dereference: false })
    if (movedExisting) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => {})
      movedExisting = false
    }
    return { ok: true, targetDir }
  } catch (err) {
    if (movedExisting) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => {})
      await rename(backupDir, targetDir).catch(() => {})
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
  const tmpBase = await mkdtemp(join(tmpdir(), 'pa-pkg-inst-'))
  const cloneDir = join(tmpBase, 'repo')
  try {
    await execImpl('git', buildHardenedGitCloneArgs(pending.canonicalUrl, cloneDir, pending.branch), {
      timeout: 30_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
    const { stdout: shaOut } = await execImpl('git', ['-C', cloneDir, 'rev-parse', 'HEAD'], { timeout: 5_000 })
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

    // Strip .git so zero git hooks/config ever land in ~/.dsh/plugins or ~/.gemini/config/plugins
    await rm(join(cloneDir, '.git'), { recursive: true, force: true })

    // 1. Install PocketAgents plugin package into ~/.dsh/plugins/<id>
    const paCopy = await copyDirectoryAtomicWithRollback(cloneDir, resolvedPaRoot, pending.pluginId, { overwrite })
    if (!paCopy.ok) return paCopy

    // 2. If companion Antigravity plugin is declared, install companion copy cleanly as well
    let companionInstalled = false
    let companionDir = ''
    if (pending.manifest?.companionAntigravityPlugin?.dir) {
      companionDir = pending.manifest.companionAntigravityPlugin.dir
      // Stamp `"disabled": true` into staged companion plugin.json BEFORE copying if startDisabled
      const stagedCompDir = join(tmpBase, 'companion')
      await cp(cloneDir, stagedCompDir, { recursive: true, dereference: false })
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
      const compCopy = await copyDirectoryAtomicWithRollback(stagedCompDir, agyPluginsRoot, companionDir, {
        overwrite: true, // companion always updates in lockstep with parent PocketAgents plugin
      })
      if (compCopy.ok) {
        companionInstalled = true
        if (startDisabled) {
          await toggleAntigravityPlugin(companionDir, false, { execImpl, agyBin }).catch(() => {})
        } else {
          await toggleAntigravityPlugin(companionDir, true, { execImpl, agyBin }).catch(() => {})
        }
        invalidateAntigravityPluginsCache()
      }
    }

    // 3. Persist registry record with repoUrl + branch + installedSha for one-click update checks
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
    invalidatePocketAgentsPluginsCache()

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
      message: `✅ 已在电脑端安全安装 PocketAgents 插件「${pending.manifest.name}」(@ ${pending.commitSha.slice(0, 7)})`,
    }
  } catch (err) {
    const detail = redactText(String(err?.stderr || err?.stdout || err?.message || '安装插件失败').trim())
    return {
      ok: false,
      code: 'INSTALL_FAILED',
      error: `安装失败：${detail.slice(0, 200)}`,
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
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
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

  entry.enabled = Boolean(enabled)
  entry.updatedAt = Date.now()
  await writeRegistryFile(resolvedPaRoot, reg)
  invalidatePocketAgentsPluginsCache()

  const compDir = entry.manifest?.companionAntigravityPlugin?.dir
  if (compDir) {
    await toggleAntigravityPlugin(compDir, Boolean(enabled), { execImpl, agyBin }).catch(() => {})
    invalidateAntigravityPluginsCache()
  }

  return {
    ok: true,
    pluginId: cleanId,
    enabled: Boolean(enabled),
    message: enabled
      ? `✅ 已启用 PocketAgents 插件「${entry.manifest?.name || cleanId}」`
      : `⏸ 已停用 PocketAgents 插件「${entry.manifest?.name || cleanId}」`,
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
  if (compDir) {
    const compRes = await uninstallUserAntigravityPlugin(compDir, { pluginsRoot: agyPluginsRoot, env })
    companionRemoved = Boolean(compRes?.ok)
  }

  return {
    ok: true,
    pluginId: cleanId,
    companionRemoved,
    message: `🗑️ 已从电脑端彻底卸载 PocketAgents 插件「${removed?.manifest?.name || cleanId}」${companionRemoved ? '及其电脑端伴生组件' : ''}`,
  }
}
