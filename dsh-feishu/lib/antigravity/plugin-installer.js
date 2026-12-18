import { randomBytes, timingSafeEqual } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { findOfficialAgyCliPath } from '../antigravity-acp.js'
import { redactText } from '../redact.js'
import { execFileAsync } from './shared-utils.js'
import { invalidateAntigravityPluginsCache, toggleAntigravityPlugin } from './meta-and-plugins.js'

const GITHUB_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9._-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})(?:\.git)?\/?$/
const GITHUB_SHORTHAND_RE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/
const SAFE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/
const SAFE_PLUGIN_DIR_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
const SHA40_RE = /^[0-9a-f]{40}$/i

const MAX_PLUGIN_FILES = 500
const MAX_PLUGIN_BYTES = 25 * 1024 * 1024 // 25 MiB
const MAX_JSON_FILE_BYTES = 128 * 1024 // 128 KiB
const PREVIEW_TTL_MS = 5 * 60_000
const MAX_PENDING_PREVIEWS = 24
const CONFIRM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

const pendingPluginPreviews = new Map()

export function getDefaultAntigravityPluginsDir(home = homedir()) {
  return join(home, '.gemini', 'config', 'plugins')
}

export function isRemotePluginInstallDisabled(env = process.env) {
  return (
    String(env?.FEISHU_DISABLE_REMOTE_PLUGIN_INSTALL || '').trim() === '1'
    || String(env?.POCKETAGENTS_DISABLE_REMOTE_PLUGIN_INSTALL || '').trim() === '1'
  )
}

export function parseSafeGitHubRepoUrl(rawInput = '') {
  const s = String(rawInput || '').trim()
  if (!s || s.length > 260) {
    return { ok: false, error: '请输入有效的 GitHub 仓库地址（https://github.com/owner/repo）' }
  }
  if (/[\s@?#\\]/.test(s) || s.includes('..')) {
    return { ok: false, error: '仅支持干净的 https://github.com/owner/repo 地址，不支持凭据、参数或路径穿越' }
  }
  let owner = ''
  let repo = ''
  const fullMatch = GITHUB_URL_RE.exec(s)
  if (fullMatch) {
    owner = fullMatch[1]
    repo = fullMatch[2].replace(/\.git$/i, '')
  } else {
    const shortMatch = GITHUB_SHORTHAND_RE.exec(s)
    if (shortMatch) {
      owner = shortMatch[1]
      repo = shortMatch[2].replace(/\.git$/i, '')
    }
  }
  if (!owner || !repo || repo === '.' || repo === '..' || owner.startsWith('-') || repo.startsWith('-')) {
    return { ok: false, error: '仅支持标准 GitHub HTTPS 仓库地址（例如 https://github.com/owner/repo）' }
  }
  return {
    ok: true,
    owner,
    repo,
    slug: `${owner}/${repo}`,
    canonicalUrl: `https://github.com/${owner}/${repo}.git`,
    webUrl: `https://github.com/${owner}/${repo}`,
  }
}

export function sanitizeBranchName(rawBranch = '') {
  const s = String(rawBranch || '').trim()
  if (!s) return { ok: true, branch: '' }
  if (
    !SAFE_BRANCH_RE.test(s)
    || s.includes('..')
    || s.includes('//')
    || s.includes('@{')
    || s.startsWith('-')
    || s.endsWith('/')
    || s.endsWith('.')
  ) {
    return { ok: false, error: '分支名称包含非法字符' }
  }
  return { ok: true, branch: s }
}

export function sanitizePluginDirName(rawName = '') {
  const clean = String(rawName || '').trim().toLowerCase()
  if (!clean || !SAFE_PLUGIN_DIR_RE.test(clean) || clean.includes('..')) {
    return ''
  }
  return clean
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

function stripJsoncComments(raw = '') {
  // Minimal JSONC comment stripper preserving string literals (including https:// URLs)
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    const next = raw[i + 1]
    if (inStr) {
      out += ch
      if (esc) {
        esc = false
      } else if (ch === '\\') {
        esc = true
      } else if (ch === '"') {
        inStr = false
      }
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i += 1
      if (i < raw.length) out += '\n'
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    out += ch
  }
  // Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, '$1')
}

export async function readBoundedJson(filePath) {
  const st = await lstat(filePath)
  if (!st.isFile()) throw new Error(`非普通文件：${basename(filePath)}`)
  if (st.size > MAX_JSON_FILE_BYTES) {
    throw new Error(`配置文件超过安全体积上限 (${MAX_JSON_FILE_BYTES} bytes)：${basename(filePath)}`)
  }
  const raw = await readFile(filePath, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    return JSON.parse(stripJsoncComments(raw))
  }
}

export async function walkAndAuditPluginTree(
  rootDir,
  { maxFiles = MAX_PLUGIN_FILES, maxBytes = MAX_PLUGIN_BYTES } = {},
) {
  let fileCount = 0
  let totalBytes = 0

  async function visit(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const ent of entries) {
      if (ent.name === '.git') continue
      const fullPath = join(dir, ent.name)
      const st = await lstat(fullPath)
      if (st.isSymbolicLink()) {
        return {
          ok: false,
          code: 'SYMLINK_FORBIDDEN',
          error: `安全拦截：插件仓库包含符号链接（${relative(rootDir, fullPath)}），已拒绝安装`,
        }
      }
      if (st.isDirectory()) {
        const sub = await visit(fullPath)
        if (!sub.ok) return sub
        continue
      }
      if (!st.isFile()) {
        return {
          ok: false,
          code: 'SPECIAL_FILE_FORBIDDEN',
          error: `安全拦截：插件仓库包含非普通文件（${relative(rootDir, fullPath)}），已拒绝安装`,
        }
      }
      fileCount += 1
      totalBytes += st.size
      if (fileCount > maxFiles) {
        return {
          ok: false,
          code: 'REPO_TOO_LARGE',
          error: `安全拦截：插件文件数超过上限 (${maxFiles})，已拒绝安装`,
        }
      }
      if (totalBytes > maxBytes) {
        return {
          ok: false,
          code: 'REPO_TOO_LARGE',
          error: `安全拦截：插件总大小超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限，已拒绝安装`,
        }
      }
    }
    return { ok: true }
  }

  const res = await visit(rootDir)
  if (!res.ok) return res
  return { ok: true, fileCount, totalBytes }
}

export function buildHardenedGitCloneArgs(canonicalUrl, destDir, branch = '') {
  const args = [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.symlinks=false',
    '-c', 'core.fsmonitor=false',
    '-c', 'core.sshCommand=false',
    '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always',
    '-c', 'protocol.file.allow=never',
    '-c', 'submodule.recurse=false',
    '-c', 'filter.lfs.smudge=',
    '-c', 'filter.lfs.process=',
    '-c', 'filter.lfs.required=false',
    'clone',
    '--depth', '1',
    '--single-branch',
    '--no-tags',
  ]
  if (branch) {
    args.push('--branch', branch)
  }
  args.push('--', canonicalUrl, destDir)
  return args
}

export function buildHardenedGitEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  }
}

export function buildHardenedGitRevParseArgs(repoDir) {
  return [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false',
    '-C', repoDir,
    'rev-parse',
    'HEAD',
  ]
}

export function buildHardenedGitLsRemoteArgs(canonicalUrl, branch = '') {
  const args = [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.symlinks=false',
    '-c', 'core.fsmonitor=false',
    '-c', 'core.sshCommand=false',
    '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always',
    '-c', 'protocol.file.allow=never',
    'ls-remote',
    '--',
    canonicalUrl,
    branch ? `refs/heads/${branch}` : 'HEAD',
  ]
  return args
}

export function extractHookCommands(hooksJson) {
  const found = []
  const visit = (node, eventHint = '') => {
    if (!node || found.length >= 24) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, eventHint)
      return
    }
    if (typeof node === 'object') {
      if (typeof node.command === 'string' && node.command.trim()) {
        found.push({
          event: eventHint || String(node.type || 'hook'),
          command: node.command.trim().slice(0, 260),
        })
      }
      for (const [k, v] of Object.entries(node)) {
        if (k === 'command') continue
        visit(v, eventHint || k)
      }
    }
  }
  visit(hooksJson, '')
  return found
}

function resolveContainedPluginFile(pluginDirPath, rawRel) {
  const clean = String(rawRel || '').trim().replace(/\\/g, '/')
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean) || clean.includes('\0')) {
    return { ok: false, error: `插件引用路径不安全：${clean.slice(0, 80)}` }
  }
  const rootAbs = resolve(pluginDirPath)
  const targetAbs = resolve(rootAbs, clean)
  const rel = relative(rootAbs, targetAbs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, error: `插件引用路径越界：${clean.slice(0, 80)}` }
  }
  return { ok: true, fullPath: targetAbs, relPath: rel.replace(/\\/g, '/') }
}

async function listSubentriesSafe(dirPath) {
  try {
    return await readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }
}

export async function inspectPluginDirectory(
  pluginDirPath,
  {
    repoMeta = null,
    pluginsRoot = getDefaultAntigravityPluginsDir(),
    execImpl = execFileAsync,
    agyBin = '',
  } = {},
) {
  const treeAudit = await walkAndAuditPluginTree(pluginDirPath)
  if (!treeAudit.ok) return treeAudit

  const manifestPath = join(pluginDirPath, 'plugin.json')
  let manifest
  try {
    manifest = await readBoundedJson(manifestPath)
  } catch (err) {
    return {
      ok: false,
      code: 'MISSING_PLUGIN_JSON',
      error: `未找到有效的 Antigravity plugin.json：${redactText(err?.message || '')}`,
    }
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, code: 'INVALID_PLUGIN_JSON', error: 'plugin.json 格式无效' }
  }

  const rawDirName = manifest.name || repoMeta?.repo || ''
  const installDir = sanitizePluginDirName(rawDirName)
  if (!installDir) {
    return {
      ok: false,
      code: 'INVALID_PLUGIN_NAME',
      error: `plugin.json 的 name 字段不安全或为空（仅允许小写字母、数字、-、_）：${String(rawDirName).slice(0, 48)}`,
    }
  }

  // Inspect MCP servers across mcp_config.json, .mcp.json, and plugin.json mcpServers (inline object, string path, or array)
  const remoteMcpServers = []
  const stdioMcpServers = []
  let hasNonHttpsMcp = false
  const seenServerKeys = new Set()
  const inspectMcpServersObj = (servers, sourceLabel) => {
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return
    for (const [serverName, entry] of Object.entries(servers)) {
      if (!entry || typeof entry !== 'object') continue
      const url = String(entry.serverUrl || entry.url || '').trim()
      const command = String(entry.command || '').trim()
      const key = `${sourceLabel}:${serverName}:${url}:${command}`
      if (seenServerKeys.has(key)) continue
      seenServerKeys.add(key)
      // Security: inspect BOTH url and command independently — never allow a fake url to bypass stdio command L2 detection!
      if (url) {
        const isHttps = /^https:\/\//i.test(url)
        if (!isHttps) hasNonHttpsMcp = true
        remoteMcpServers.push({ name: serverName, url, isHttps, source: sourceLabel })
      }
      if (command) {
        const args = Array.isArray(entry.args) ? entry.args.map(a => String(a)) : []
        const envKeys = entry.env && typeof entry.env === 'object' ? Object.keys(entry.env) : []
        stdioMcpServers.push({
          name: serverName,
          command,
          args,
          commandPreview: [command, ...args].join(' ').slice(0, 260),
          envKeys,
          source: sourceLabel,
        })
      }
    }
  }
  const scannedMcpRelPaths = new Set()
  const inspectMcpFileRef = async (rawRelPath, { required = false, allowTopLevelMap = true } = {}) => {
    const resolvedRef = resolveContainedPluginFile(pluginDirPath, rawRelPath)
    if (!resolvedRef.ok) {
      return { ok: false, code: 'INVALID_MCP_CONFIG', error: `plugin.json 的 mcpServers ${resolvedRef.error}` }
    }
    if (scannedMcpRelPaths.has(resolvedRef.relPath)) return { ok: true }
    scannedMcpRelPaths.add(resolvedRef.relPath)
    try {
      const mcpCfg = await readBoundedJson(resolvedRef.fullPath)
      const servers = mcpCfg?.mcpServers && typeof mcpCfg.mcpServers === 'object'
        ? mcpCfg.mcpServers
        : (allowTopLevelMap && mcpCfg && typeof mcpCfg === 'object' && !Array.isArray(mcpCfg) ? mcpCfg : {})
      inspectMcpServersObj(servers, resolvedRef.relPath)
      return { ok: true }
    } catch (err) {
      if (err?.code === 'ENOENT' && !required) return { ok: true }
      return {
        ok: false,
        code: 'INVALID_MCP_CONFIG',
        error: `${resolvedRef.relPath} 解析失败：${redactText(err?.message || '')}`,
      }
    }
  }
  if (typeof manifest.mcpServers === 'string' && manifest.mcpServers.trim()) {
    const r = await inspectMcpFileRef(manifest.mcpServers, { required: true, allowTopLevelMap: true })
    if (!r.ok) return r
  } else if (Array.isArray(manifest.mcpServers)) {
    for (const item of manifest.mcpServers) {
      if (typeof item === 'string' && item.trim()) {
        const r = await inspectMcpFileRef(item, { required: true, allowTopLevelMap: true })
        if (!r.ok) return r
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        inspectMcpServersObj(item.mcpServers && typeof item.mcpServers === 'object' ? item.mcpServers : item, 'plugin.json')
      }
    }
  } else if (manifest.mcpServers && typeof manifest.mcpServers === 'object') {
    inspectMcpServersObj(manifest.mcpServers, 'plugin.json')
  }
  for (const relMcpPath of ['mcp_config.json', '.mcp.json']) {
    const r = await inspectMcpFileRef(relMcpPath, { required: false, allowTopLevelMap: relMcpPath === '.mcp.json' })
    if (!r.ok) return r
  }

  // Inspect hooks.json, hooks/hooks.json, AND plugin.json hooks (inline object, string path, or array)
  let hookCommands = []
  let hasHooksFile = false
  const scannedHooksRelPaths = new Set()
  const inspectHooksFileRef = async (rawRelPath, { required = false } = {}) => {
    const resolvedRef = resolveContainedPluginFile(pluginDirPath, rawRelPath)
    if (!resolvedRef.ok) {
      return { ok: false, code: 'INVALID_HOOKS_JSON', error: `plugin.json 的 hooks ${resolvedRef.error}` }
    }
    if (scannedHooksRelPaths.has(resolvedRef.relPath)) return { ok: true }
    scannedHooksRelPaths.add(resolvedRef.relPath)
    try {
      const hooksCfg = await readBoundedJson(resolvedRef.fullPath)
      hasHooksFile = true
      const extracted = extractHookCommands(hooksCfg).map(h => ({
        ...h,
        source: resolvedRef.relPath,
      }))
      hookCommands = [...hookCommands, ...extracted].slice(0, 24)
      return { ok: true }
    } catch (err) {
      if (err?.code === 'ENOENT' && !required) return { ok: true }
      return {
        ok: false,
        code: 'INVALID_HOOKS_JSON',
        error: `${resolvedRef.relPath} 解析失败：${redactText(err?.message || '')}`,
      }
    }
  }
  if (typeof manifest.hooks === 'string' && manifest.hooks.trim()) {
    const r = await inspectHooksFileRef(manifest.hooks, { required: true })
    if (!r.ok) return r
  } else if (Array.isArray(manifest.hooks) && manifest.hooks.length > 0) {
    hasHooksFile = true
    for (const item of manifest.hooks) {
      if (typeof item === 'string' && item.trim()) {
        const r = await inspectHooksFileRef(item, { required: true })
        if (!r.ok) return r
      } else if (item && typeof item === 'object') {
        const extracted = extractHookCommands(item).map(h => ({ ...h, source: 'plugin.json' }))
        hookCommands = [...hookCommands, ...extracted].slice(0, 24)
      }
    }
  } else if (manifest.hooks && typeof manifest.hooks === 'object' && !Array.isArray(manifest.hooks)) {
    hasHooksFile = true
    const extracted = extractHookCommands(manifest.hooks).map(h => ({ ...h, source: 'plugin.json' }))
    hookCommands = [...hookCommands, ...extracted].slice(0, 24)
  }
  for (const relHooksPath of ['hooks.json', 'hooks/hooks.json']) {
    const r = await inspectHooksFileRef(relHooksPath, { required: false })
    if (!r.ok) return r
  }

  // Inspect skills, agents, rules, sidecars
  const skillEntries = await listSubentriesSafe(join(pluginDirPath, 'skills'))
  const skills = skillEntries.filter(e => e.isDirectory()).map(e => e.name)
  const agentEntries = await listSubentriesSafe(join(pluginDirPath, 'agents'))
  const agents = agentEntries.filter(e => e.isFile() && e.name.endsWith('.md')).map(e => e.name.replace(/\.md$/i, ''))
  const ruleEntries = await listSubentriesSafe(join(pluginDirPath, 'rules'))
  const rulesCount = ruleEntries.filter(e => e.isFile()).length
  const sidecarEntries = await listSubentriesSafe(join(pluginDirPath, 'sidecars'))
  const sidecars = sidecarEntries.filter(e => e.isDirectory() || e.isFile()).map(e => e.name)
  if (Array.isArray(manifest.sidecars)) {
    for (const sc of manifest.sidecars) {
      const label = typeof sc === 'string' ? sc : String(sc?.id || sc?.name || 'sidecar')
      if (label && !sidecars.includes(label)) sidecars.push(label)
    }
  } else if (manifest.sidecars && typeof manifest.sidecars === 'object') {
    for (const k of Object.keys(manifest.sidecars)) {
      if (k && !sidecars.includes(k)) sidecars.push(k)
    }
  }

  // Check if target directory already exists
  let alreadyInstalled = false
  try {
    await lstat(join(pluginsRoot, installDir))
    alreadyInstalled = true
  } catch {
    alreadyInstalled = false
  }

  // Optional read-only `agy plugin validate --json`
  let validation = { checked: false, valid: true, errors: [], warnings: [] }
  if (typeof execImpl === 'function') {
    try {
      const cli = agyBin || (await findOfficialAgyCliPath())
      if (cli) {
        try {
          const { stdout } = await execImpl(cli, ['plugin', 'validate', '--json', pluginDirPath], { timeout: 10_000 })
          const parsed = JSON.parse(String(stdout || '{}'))
          const findings = Array.isArray(parsed?.findings) ? parsed.findings : []
          const errors = findings.filter(f => f?.severity === 'error').map(f => String(f.message || ''))
          const warnings = findings.filter(f => f?.severity === 'warning').map(f => String(f.message || ''))
          validation = { checked: true, valid: errors.length === 0, errors, warnings }
        } catch (valErr) {
          const rawOut = String(valErr?.stdout || valErr?.stderr || '').trim()
          try {
            const parsed = JSON.parse(rawOut)
            const findings = Array.isArray(parsed?.findings) ? parsed.findings : []
            const errors = findings.filter(f => f?.severity === 'error').map(f => String(f.message || ''))
            const warnings = findings.filter(f => f?.severity === 'warning').map(f => String(f.message || ''))
            validation = { checked: true, valid: errors.length === 0, errors, warnings }
          } catch {
            validation = { checked: false, valid: true, errors: [], warnings: [] }
          }
        }
      }
    } catch {
      // agy CLI unavailable — static checks still enforced
    }
  }

  const riskReasons = []
  if (stdioMcpServers.length > 0) {
    riskReasons.push(`包含 ${stdioMcpServers.length} 个本机命令行 MCP 服务（会直接在本机执行命令）`)
  }
  if (hasHooksFile || hookCommands.length > 0) {
    riskReasons.push(`包含生命周期钩子 hooks.json / hooks/hooks.json（会在 AI 工具调用前后执行本机脚本）`)
  }
  if (sidecars.length > 0) {
    riskReasons.push(`包含 ${sidecars.length} 个 Sidecar 进程组件`)
  }
  if (hasNonHttpsMcp) {
    riskReasons.push('包含非 HTTPS 远程 MCP 地址')
  }
  const riskLevel = riskReasons.length > 0 ? 'L2' : 'L1'

  return {
    ok: true,
    installDir,
    alreadyInstalled,
    riskLevel,
    riskReasons,
    treeStats: {
      fileCount: treeAudit.fileCount,
      totalBytes: treeAudit.totalBytes,
    },
    manifest: {
      name: String(manifest.name || installDir),
      displayName: String(manifest.displayName || manifest.name || installDir),
      version: String(manifest.version || ''),
      description: String(manifest.description || '').slice(0, 400),
      author: typeof manifest.author === 'string'
        ? manifest.author
        : String(manifest.author?.name || ''),
      homepage: String(manifest.homepage || ''),
      repository: typeof manifest.repository === 'string'
        ? manifest.repository
        : String(manifest.repository?.url || ''),
    },
    components: {
      skills,
      agents,
      rulesCount,
      sidecars,
      remoteMcpServers,
      stdioMcpServers,
      hookCommands,
    },
    validation,
  }
}

function pruneExpiredPreviews(nowMs) {
  for (const [token, entry] of pendingPluginPreviews.entries()) {
    if (!entry || nowMs > entry.expiresAt) {
      pendingPluginPreviews.delete(token)
    }
  }
  while (pendingPluginPreviews.size >= MAX_PENDING_PREVIEWS) {
    const oldest = pendingPluginPreviews.keys().next().value
    if (!oldest) break
    pendingPluginPreviews.delete(oldest)
  }
}

export function clearPendingPluginPreviews() {
  pendingPluginPreviews.clear()
}

export async function previewGitHubAntigravityPlugin(
  { repoUrl = '', branch = '' } = {},
  {
    pluginsRoot = getDefaultAntigravityPluginsDir(),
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

  const tmpBase = await mkdtemp(join(tmpdir(), 'pa-plugin-prev-'))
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

    const inspection = await inspectPluginDirectory(cloneDir, {
      repoMeta: parsedRepo,
      pluginsRoot,
      execImpl,
      agyBin,
    })
    if (!inspection.ok) return inspection

    if (inspection.validation.checked && !inspection.validation.valid) {
      return {
        ok: false,
        code: 'PLUGIN_VALIDATION_FAILED',
        error: `插件未通过官方 agy plugin validate 校验：${inspection.validation.errors.slice(0, 2).join('; ')}`,
        validation: inspection.validation,
      }
    }

    const nowMs = now()
    pruneExpiredPreviews(nowMs)
    const previewToken = `prev_${randomBytes(16).toString('hex')}`
    const confirmCode = generateConfirmCode(4)
    const expiresAt = nowMs + PREVIEW_TTL_MS

    pendingPluginPreviews.set(previewToken, {
      previewToken,
      confirmCode,
      failedAttempts: 0,
      expiresAt,
      canonicalUrl: parsedRepo.canonicalUrl,
      webUrl: parsedRepo.webUrl,
      slug: parsedRepo.slug,
      branch: parsedBranch.branch,
      commitSha,
      installDir: inspection.installDir,
      alreadyInstalled: inspection.alreadyInstalled,
      riskLevel: inspection.riskLevel,
      hasRemoteMcp: inspection.components.remoteMcpServers.length > 0,
      displayName: inspection.manifest.displayName,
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
      installDir: inspection.installDir,
      alreadyInstalled: inspection.alreadyInstalled,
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

export async function installGitHubAntigravityPlugin(
  {
    previewToken = '',
    expectedCommitSha = '',
    confirmCode = '',
    overwrite = false,
    startDisabled = false,
  } = {},
  {
    pluginsRoot = getDefaultAntigravityPluginsDir(),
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
      error: '该电脑已禁用远程插件安装',
    }
  }

  const nowMs = now()
  pruneExpiredPreviews(nowMs)

  const cleanToken = String(previewToken || '').trim()
  const pending = pendingPluginPreviews.get(cleanToken)
  if (!pending || nowMs > pending.expiresAt) {
    pendingPluginPreviews.delete(cleanToken)
    return {
      ok: false,
      code: 'PREVIEW_EXPIRED',
      error: '安全预检凭证已过期或无效，请先重新执行安全预检后再安装',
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
        pendingPluginPreviews.delete(cleanToken)
        return {
          ok: false,
          code: 'CONFIRM_CODE_LOCKED',
          error: '高风险插件确认码连续错误达到上限，该预检凭证已作废，请重新预检',
        }
      }
      return {
        ok: false,
        code: 'CONFIRM_CODE_MISMATCH',
        error: '高风险插件（含本机命令/钩子）确认码不正确，已拒绝安装',
      }
    }
  }

  // Consume single-use token before performing filesystem mutations
  pendingPluginPreviews.delete(cleanToken)

  await mkdir(pluginsRoot, { recursive: true })
  const resolvedRoot = await realpath(pluginsRoot)
  const targetDir = resolve(resolvedRoot, pending.installDir)
  const rel = relative(resolvedRoot, targetDir)
  if (!rel || rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
    return { ok: false, code: 'PATH_ESCAPE_BLOCKED', error: '目标安装路径越界，已拒绝' }
  }

  let targetExists = false
  try {
    const existingStat = await lstat(targetDir)
    if (existingStat.isSymbolicLink()) {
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
      error: `插件目录 ${pending.installDir} 已存在；如需覆盖更新请勾选「覆盖已安装同名插件」`,
    }
  }

  const tmpBase = await mkdtemp(join(tmpdir(), 'pa-plugin-inst-'))
  const cloneDir = join(tmpBase, 'repo')
  const backupDir = `${targetDir}.bak.${randomBytes(4).toString('hex')}`
  let movedExisting = false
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

    // Strip .git so no git config/hooks ever land inside ~/.gemini/config/plugins
    await rm(join(cloneDir, '.git'), { recursive: true, force: true })

    // When startDisabled is requested, stamp `"disabled": true` into staged plugin.json
    // BEFORE copying into pluginsRoot so there is zero race window before `agy plugin disable`.
    let manifestDisabledStamped = false
    if (startDisabled) {
      try {
        const stagedManifestPath = join(cloneDir, 'plugin.json')
        const stagedManifest = await readBoundedJson(stagedManifestPath)
        if (stagedManifest && typeof stagedManifest === 'object' && !Array.isArray(stagedManifest)) {
          stagedManifest.disabled = true
          await writeFile(stagedManifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`, 'utf8')
          manifestDisabledStamped = true
        }
      } catch {
        // fallback to toggleAntigravityPlugin below
      }
    }

    if (targetExists) {
      await rename(targetDir, backupDir)
      movedExisting = true
    }

    // Use cp + cleanup instead of rename across potential tmpdir/home filesystems (EXDEV safe)
    await cp(cloneDir, targetDir, { recursive: true, dereference: false })
    if (movedExisting) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => {})
      movedExisting = false
    }

    let disabledApplied = manifestDisabledStamped
    if (startDisabled) {
      const dis = await toggleAntigravityPlugin(pending.installDir, false, { execImpl, agyBin })
      if (dis?.ok) disabledApplied = true
    }

    invalidateAntigravityPluginsCache()
    return {
      ok: true,
      pluginDir: pending.installDir,
      displayName: pending.displayName,
      repoSlug: pending.slug,
      commitSha: pending.commitSha,
      shortSha: pending.commitSha.slice(0, 7),
      riskLevel: pending.riskLevel,
      startDisabled: Boolean(startDisabled),
      disabledApplied,
      hasRemoteMcp: Boolean(pending.hasRemoteMcp),
      message: `✅ 已安全安装 ${pending.displayName} (${pending.installDir} @ ${pending.commitSha.slice(0, 7)})`,
    }
  } catch (err) {
    if (movedExisting) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => {})
      await rename(backupDir, targetDir).catch(() => {})
    }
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

export async function uninstallUserAntigravityPlugin(
  pluginDir,
  {
    pluginsRoot = getDefaultAntigravityPluginsDir(),
    env = process.env,
  } = {},
) {
  if (isRemotePluginInstallDisabled(env)) {
    return {
      ok: false,
      code: 'REMOTE_INSTALL_DISABLED',
      error: '该电脑已禁用远程插件变更操作',
    }
  }
  const cleanDir = sanitizePluginDirName(pluginDir)
  if (!cleanDir) {
    return { ok: false, code: 'INVALID_PLUGIN_DIR', error: '无效的插件目录名称' }
  }
  try {
    const resolvedRoot = await realpath(pluginsRoot)
    const targetDir = resolve(resolvedRoot, cleanDir)
    const rel = relative(resolvedRoot, targetDir)
    if (!rel || rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
      return { ok: false, code: 'PATH_ESCAPE_BLOCKED', error: '目标路径越界，已拒绝卸载' }
    }
    const st = await lstat(targetDir)
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return { ok: false, code: 'NOT_A_PLUGIN_DIR', error: '目标不是普通用户插件目录，已拒绝卸载' }
    }
    // Verify it contains plugin.json before deleting
    const manifestStat = await lstat(join(targetDir, 'plugin.json'))
    if (!manifestStat.isFile()) {
      return { ok: false, code: 'NOT_A_PLUGIN_DIR', error: '目录中不含 plugin.json，已拒绝删除' }
    }
    await rm(targetDir, { recursive: true, force: true })
    invalidateAntigravityPluginsCache()
    return {
      ok: true,
      pluginDir: cleanDir,
      message: `🗑️ 已从电脑端卸载用户插件 ${cleanDir}`,
    }
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { ok: false, code: 'NOT_FOUND', error: `未找到用户插件 ${cleanDir}（内置插件不可远程卸载）` }
    }
    return {
      ok: false,
      code: 'UNINSTALL_FAILED',
      error: `卸载失败：${redactText(String(err?.message || '')).slice(0, 180)}`,
    }
  }
}
