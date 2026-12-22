import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

export const execFileAsync = promisify(execFile)
export const sessionParseCache = new Map()
export const subagentDetectCache = new Map()
export const knownSubagentConvIds = new Set()
export const localRevertCeilingByConvId = new Map()
export const EPHEMERAL_REVERT_HUB_IDLE_MS = 60_000
export const ephemeralRevertState = { hub: null, starting: null }
export const protoMetaCacheState = { map: null, at: 0, key: '' }

export const UTF8_CHILD_ENV = {
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  LC_CTYPE: 'UTF-8',
}

export function withUtf8Env(baseEnv = process.env) {
  return {
    ...(baseEnv && typeof baseEnv === 'object' ? baseEnv : {}),
    ...UTF8_CHILD_ENV,
  }
}

export function isSafeAntigravityConvId(id) {
  const s = String(id ?? '').trim()
  return Boolean(s && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s) && !s.includes('..'))
}

export function isTrustedAgyBinPath(binPath = '', home = homedir()) {
  const clean = String(binPath || '').trim()
  if (!clean || !clean.startsWith('/') || clean.includes('..')) return false
  const norm = resolve(clean)
  const normHome = resolve(home || homedir())
  const allowedPrefixes = [
    `${join(normHome, '.gemini')}/`,
    `${join(normHome, '.local', 'bin')}/`,
    `${join(normHome, 'Applications')}/`,
    '/Applications/',
    '/opt/homebrew/',
    '/usr/local/',
    '/usr/bin/',
  ]
  return allowedPrefixes.some(prefix => norm.startsWith(prefix))
}

export async function copyTextToClipboardSafe(text, execImpl = execFileAsync) {
  const str = String(text ?? '')
  const env = withUtf8Env()
  if (execImpl !== execFileAsync) {
    try {
      await execImpl('pbcopy', [], { input: str, timeout: 3000, env })
    } catch {
      // ignore pbcopy failure in test environments
    }
    return
  }
  await new Promise(resolveCopy => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveCopy()
    }
    const timer = setTimeout(done, 3000)
    timer.unref?.()
    try {
      // Force UTF-8 locale so macOS LaunchAgent (which lacks LANG/LC_CTYPE) never runs pbcopy
      // in C/GB18030 fallback encoding (which turns "继续4a" into "缁х画4a").
      const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'], env })
      child.on('error', done)
      child.on('close', done)
      child.stdin.on('error', done)
      child.stdin.end(str, 'utf8')
    } catch {
      done()
    }
  })
}


export const AGY_IDE_PREFIX = 'agy-ide:'


export const SYSTEM_DIRS = new Set(['.gemini', 'Applications', 'Library', 'Desktop', 'Downloads', 'scratch', 'tmp'])

/**
 * Check if a session ID belongs to an Antigravity IDE conversation.
 */
export function isAntigravityIdeSessionId(id) {
  return String(id ?? '').startsWith(AGY_IDE_PREFIX)
}

/**
 * Strip `agy-ide:` prefix to get raw UUID conversation ID.
 */
export function toRawConversationId(id) {
  const s = String(id ?? '').trim()
  return s.startsWith(AGY_IDE_PREFIX) ? s.slice(AGY_IDE_PREFIX.length) : s
}

/**
 * Infer a human-readable workspace/project name and directory path from a file/folder path.
 * Preserves Antigravity's workspace-less Playground (`~/.gemini/antigravity/playground/<slug>`)
 * and Scratch (`~/.gemini/antigravity/scratch/...`) roots across POSIX & Windows, while ignoring
 * internal brain/config/app-bundle paths so they never pollute project names.
 */
export function inferWorkspaceFromPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null
  let cleaned = rawPath.replace(/^file:\/\//i, '').trim()
  if (/^\/[A-Za-z]:[/\\]/.test(cleaned)) {
    cleaned = cleaned.slice(1)
  }
  const norm = cleaned.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  const isPosixAbs = norm.startsWith('/')
  const isWinAbs = /^[A-Za-z]:\//.test(norm)
  if (!isPosixAbs && !isWinAbs) return null
  if (norm.includes('/Antigravity IDE.app/')) return null

  const playgroundMatch = /^(.*?\/\.gemini\/antigravity(?:-ide)?\/playground\/([^/]+))(?:\/|$)/i.exec(norm)
  if (playgroundMatch) {
    return { cwd: playgroundMatch[1], project: playgroundMatch[2] }
  }
  const scratchMatch = /^(.*?\/\.gemini\/antigravity(?:-ide)?\/scratch)(?:\/([^/]+))?(?:\/|$)/i.exec(norm)
  if (scratchMatch) {
    const sub = scratchMatch[2] || ''
    if (sub && !/\.[a-z0-9]{1,8}$/i.test(sub)) {
      return { cwd: `${scratchMatch[1]}/${sub}`, project: sub }
    }
    return { cwd: scratchMatch[1], project: 'scratch' }
  }
  if (norm.includes('/.gemini/')) return null

  const parts = norm.split('/').filter(Boolean)
  // Match /Users/<user>/<project>, /home/<user>/<project>, or C:/Users/<user>/<project>
  // Preserve 4th segment under PocketAgents-Shared/<memberSlug> so member workspaces are never truncated to the shared parent folder!
  if ((parts[0] === 'Users' || parts[0] === 'home') && parts.length >= 3) {
    const userDir = parts[1]
    const topFolder = parts[2]
    if (topFolder === 'PocketAgents-Shared' && parts.length >= 4) {
      const slugDir = parts[3]
      return { cwd: `/${parts[0]}/${userDir}/${topFolder}/${slugDir}`, project: slugDir }
    }
    if (!SYSTEM_DIRS.has(topFolder)) {
      const cwd = `/${parts[0]}/${userDir}/${topFolder}`
      return { cwd, project: topFolder }
    }
    if (topFolder === 'temp' && parts.length >= 3) {
      return { cwd: `/${parts[0]}/${userDir}/temp`, project: 'temp' }
    }
  } else if (/^[A-Za-z]:$/.test(parts[0] || '') && /^Users$/i.test(parts[1] || '') && parts.length >= 4) {
    const topFolder = parts[3]
    if (topFolder === 'PocketAgents-Shared' && parts.length >= 5) {
      const slugDir = parts[4]
      return { cwd: `${parts[0]}/${parts[1]}/${parts[2]}/${topFolder}/${slugDir}`, project: slugDir }
    }
    if (!SYSTEM_DIRS.has(topFolder)) {
      const cwd = `${parts[0]}/${parts[1]}/${parts[2]}/${topFolder}`
      return { cwd, project: topFolder }
    }
  }
  const dir = norm.endsWith('.docx') || norm.endsWith('.py') || norm.endsWith('.js') || norm.endsWith('.md') || norm.endsWith('.json') || norm.endsWith('.html')
    ? dirname(norm)
    : norm
  const proj = basename(dir)
  if (!proj || SYSTEM_DIRS.has(proj)) return null
  return { cwd: dir, project: proj }
}

/**
 * Extract clean user prompt and workspace metadata from an Antigravity USER_INPUT step.
 */

/**
 * Default brain directories used by Antigravity IDE:
 * 1. `~/.gemini/antigravity/brain` (Antigravity IDE v2.6.0+ post-Oct 28 migration)
 * 2. `~/.gemini/antigravity-ide/brain` (Antigravity IDE pre-Oct 28 historical sessions)
 */
export function getDefaultAntigravityBrainDirs(home = homedir()) {
  return [
    join(home, '.gemini', 'antigravity', 'brain'),
    join(home, '.gemini', 'antigravity-ide', 'brain'),
  ]
}


export function decodePbtxtQuotedString(raw = '') {
  const bytes = []
  const s = String(raw || '')
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const next = s[i + 1]
      if (/[0-7]/.test(next)) {
        const oct = s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] || next
        bytes.push(parseInt(oct, 8) & 0xff)
        i += oct.length
        continue
      }
      if (next === 'n') {
        bytes.push(0x0a)
        i += 1
        continue
      }
      if (next === 'r') {
        bytes.push(0x0d)
        i += 1
        continue
      }
      if (next === 't') {
        bytes.push(0x09)
        i += 1
        continue
      }
      if (next === '"' || next === '\\' || next === "'") {
        bytes.push(...Buffer.from(next, 'utf8'))
        i += 1
        continue
      }
    }
    bytes.push(...Buffer.from(s[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8').trim()
}

export function encodePbtxtQuotedString(value = '') {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
}

export function extractCustomTitleValue(entry) {
  if (!entry) return ''
  if (typeof entry === 'string') return entry.trim()
  if (typeof entry === 'object' && typeof entry.title === 'string') return entry.title.trim()
  return ''
}


export function buildCleanAgentApiEnv(hub) {
  const env = { ...process.env }
  for (const k of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'http_proxy',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
    'RPC_PROXY_DEST_OVERRIDE',
    'RPC_PROXY_HEADER_AS_EXTENSION',
    'HUB_TOKEN',
    'VOICE_VAULT_SECRET',
    'VAPID_SECRET',
  ]) {
    delete env[k]
  }
  for (const k of Object.keys(env)) {
    if (k.startsWith('FEISHU_')) delete env[k]
  }
  if (hub?.address) env.ANTIGRAVITY_LS_ADDRESS = hub.address
  else delete env.ANTIGRAVITY_LS_ADDRESS
  if (hub?.csrfToken) env.ANTIGRAVITY_CSRF_TOKEN = hub.csrfToken
  else delete env.ANTIGRAVITY_CSRF_TOKEN
  if (!env.LANG || !/utf-?8/i.test(env.LANG)) env.LANG = 'en_US.UTF-8'
  if (!env.LC_CTYPE || !/utf-?8/i.test(env.LC_CTYPE)) env.LC_CTYPE = 'UTF-8'
  return env
}

