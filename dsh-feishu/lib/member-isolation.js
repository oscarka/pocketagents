import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { buildNormalizedQuestionAnswers } from './bridge.js'
import { decorateTaskMetadata } from './harness-router.js'
import { DshAcpRunner } from './harnesses/dsh-acp-adapter.js'
import { MEMBER_SAFE_DSH_PATCH_IDS } from './harnesses/dsh-headless-adapter.js'
import { ClaudeAdapter, isClaudeSessionId } from './harnesses/claude-adapter.js'
import { CodexAdapter, isCodexSessionId } from './harnesses/codex-adapter.js'
import { installClaudePermissionHook } from './claude-permission-hook.js'
import { HostPermissionPolicyStore, normalizePermissionMode } from './permission-policy.js'
import {
  consumePendingDshInteractionResponse,
  deleteAgentSession,
  findPendingDshInteractionAck,
  formatUserQuestionReplyText,
  invalidateDshSessionParseCache,
  listWorkspaceFiles,
  loadDiskSessionsFromDshHome,
  persistCommandAttachments,
  readHostPinnedSessionsMap,
  readPendingDshInteractions,
  readWorkspaceFile,
  removePendingDshInteraction,
  renameDiskSession,
  setHostPinnedSession,
  setSessionPinnedInDshWorkspaceStorage,
  writePendingDshInteractionResponse,
} from './workspace-ops.js'
import {
  DEFAULT_SESSION_SYNC_POLICY,
  getSessionSyncHarnessLimit,
  normalizeSessionSyncPolicy,
} from '../../hub/shared/session-policy.js'

const SAFE_MEMBER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/
const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/
const SUPPORTED_ISOLATED_HARNESSES = new Set(['dsh', 'claude', 'codex'])
export const SHARED_DESKTOP_HARNESSES = new Set(['antigravity-ide', 'workbuddy'])
const SUPPORTED_MEMBER_HARNESSES = new Set([...SUPPORTED_ISOLATED_HARNESSES, ...SHARED_DESKTOP_HARNESSES])
const IDLE_COLLECT_TTL_MS = 12_000

function canonicalizeHostMemberHarness(raw = '') {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'antigravity' || s === 'antigravity-ide' || s === 'agy' || s === 'ide') return 'antigravity-ide'
  if (s === 'workbuddy' || s === 'codebuddy') return 'workbuddy'
  if (s === 'claude-code' || s === 'claudecode') return 'claude'
  if (s === 'codex-cli') return 'codex'
  if (s === 'deepseek-harness' || s === 'dsh-acp') return 'dsh'
  return s
}

function isSafeMemberId(id = '') {
  const s = String(id ?? '').trim()
  return SAFE_MEMBER_ID_RE.test(s) && !s.includes('..')
}

function sanitizeSafeSlug(raw = '', fallbackId = 'member') {
  const clean = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 44)
  if (clean && SAFE_SLUG_RE.test(clean)) return clean
  const fb = String(fallbackId || 'member').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
  return fb || 'member'
}

export function prefixMemberSessionId(memberId = '', rawSessionId = '') {
  const m = String(memberId ?? '').trim()
  const raw = String(rawSessionId ?? '').trim()
  if (!m || !raw) return raw
  const prefix = `m_${m}__`
  return raw.startsWith(prefix) ? raw : `${prefix}${raw}`
}

export function stripMemberSessionId(memberId = '', maybePrefixedId = '') {
  const m = String(memberId ?? '').trim()
  const raw = String(maybePrefixedId ?? '').trim()
  if (!m || !raw) return raw
  const prefix = `m_${m}__`
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
}

function tightenFileMode(filePath, mode = 0o600) {
  if (process.platform === 'win32' || !mode) return
  try {
    chmodSync(filePath, mode)
  } catch {
    // ignore on filesystems without POSIX chmod
  }
}

function syncFileIfNewer(srcPath, dstPath, { mode = 0o600 } = {}) {
  try {
    if (!existsSync(srcPath)) return false
    const srcStat = statSync(srcPath)
    if (!srcStat.isFile()) return false
    if (existsSync(dstPath)) {
      const dstStat = statSync(dstPath)
      if (dstStat.mtimeMs >= srcStat.mtimeMs && dstStat.size === srcStat.size) {
        tightenFileMode(dstPath, mode)
        return false
      }
    }
    mkdirSync(dirname(dstPath), { recursive: true, mode: 0o700 })
    copyFileSync(srcPath, dstPath)
    tightenFileMode(dstPath, mode)
    return true
  } catch {
    return false
  }
}

const SANITIZED_PATCH_MARKER = '# pocketagents-member-sanitized-v2'
const SANITIZED_CODEX_MARKER = '# pocketagents-member-codex-sanitized-v2'

/**
 * Allowlist ONLY pure model/provider/session config blocks from `cordis.patch.yml` so shared members
 * inherit model credentials while stripping all `- insert:` blocks, MCP servers, Feishu bridges,
 * custom hooks, approval/sandbox overrides, shell-env, admin instructions/skills, and private plugins.
 */
function syncSanitizedDshPatch(srcPath, dstPath) {
  try {
    if (!existsSync(srcPath)) return false
    const srcStat = statSync(srcPath)
    if (!srcStat.isFile()) return false
    if (existsSync(dstPath)) {
      const dstStat = statSync(dstPath)
      const existingDst = readFileSync(dstPath, 'utf8')
      if (existingDst.startsWith(SANITIZED_PATCH_MARKER) && dstStat.mtimeMs >= srcStat.mtimeMs) return false
    }
    const raw = readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n')
    const blocks = raw.split(/\n(?=-\s+)/)
    const kept = []
    for (const block of blocks) {
      const m = block.match(/^- id:\s*(\S+)/m)
      if (!m) continue
      const id = m[1].replace(/['"]/g, '')
      if (!MEMBER_SAFE_DSH_PATCH_IDS.has(id)) continue
      kept.push(block.trimEnd())
    }
    mkdirSync(dirname(dstPath), { recursive: true, mode: 0o700 })
    const out = kept.length > 0 ? `${SANITIZED_PATCH_MARKER}\n${kept.join('\n')}\n` : `${SANITIZED_PATCH_MARKER}\n`
    writeFileSync(dstPath, out, { mode: 0o600 })
    tightenFileMode(dstPath, 0o600)
    return true
  } catch {
    return false
  }
}

function clampMemberPermissionMode(rawMode, fallback = 'sandbox_auto') {
  const norm = normalizePermissionMode(rawMode, { fallback })
  return norm === 'strict' ? 'strict' : 'sandbox_auto'
}

/**
 * Strip `[mcp_servers...]` and `[hooks...]` sections from Codex `config.toml` so
 * admin private MCP secrets/tools are NEVER exposed to member Codex processes.
 */
function syncSanitizedCodexConfig(srcPath, dstPath) {
  try {
    if (!existsSync(srcPath)) return false
    const srcStat = statSync(srcPath)
    if (!srcStat.isFile()) return false
    if (existsSync(dstPath)) {
      const dstStat = statSync(dstPath)
      const existingDst = readFileSync(dstPath, 'utf8')
      if (existingDst.startsWith(SANITIZED_CODEX_MARKER) && dstStat.mtimeMs >= srcStat.mtimeMs) return false
    }
    const raw = readFileSync(srcPath, 'utf8')
    const lines = raw.split(/\r?\n/)
    const kept = []
    let skippingSection = false
    for (const line of lines) {
      const secMatch = /^\s*\[+([^\]]+)\]+/.exec(line)
      if (secMatch) {
        const secName = secMatch[1].trim().toLowerCase()
        skippingSection =
          secName === 'mcp_servers' ||
          secName.startsWith('mcp_servers.') ||
          secName === 'hooks' ||
          secName.startsWith('hooks.')
      }
      if (!skippingSection) kept.push(line)
    }
    mkdirSync(dirname(dstPath), { recursive: true, mode: 0o700 })
    writeFileSync(dstPath, `${SANITIZED_CODEX_MARKER}\n${kept.join('\n')}`, { mode: 0o600 })
    tightenFileMode(dstPath, 0o600)
    return true
  } catch {
    return false
  }
}

/**
 * Copy ONLY safe non-secret model/UI keys from admin Claude `settings.json` (stripping
 * `mcpServers`, `hooks`, `apiKeyHelper`, `statusLine`, etc.) and install PocketAgents'
 * isolated permission hook inside the member's own `claude-home`.
 */
function syncSanitizedClaudeSettings(srcPath, dstPath, memberClaudeHome) {
  try {
    const SAFE_CLAUDE_SETTINGS_KEYS = new Set([
      'model',
      'alwaysThinkingEnabled',
      'theme',
      'language',
      'includeCoAuthoredBy',
    ])
    let nextSettings = {}
    if (existsSync(dstPath)) {
      try {
        const cur = JSON.parse(readFileSync(dstPath, 'utf8'))
        if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
          nextSettings = cur
        }
      } catch { }
    }
    if (existsSync(srcPath)) {
      try {
        const src = JSON.parse(readFileSync(srcPath, 'utf8'))
        if (src && typeof src === 'object' && !Array.isArray(src)) {
          for (const key of SAFE_CLAUDE_SETTINGS_KEYS) {
            if (src[key] !== undefined) nextSettings[key] = src[key]
          }
        }
      } catch { }
    }
    // Always strip any admin MCP/hook/helper fields defensively
    delete nextSettings.mcpServers
    delete nextSettings.enabledMcpjsonServers
    delete nextSettings.disabledMcpjsonServers
    delete nextSettings.apiKeyHelper
    delete nextSettings.statusLine
    mkdirSync(dirname(dstPath), { recursive: true, mode: 0o700 })
    writeFileSync(dstPath, `${JSON.stringify(nextSettings, null, 2)}\n`, { mode: 0o600 })
    tightenFileMode(dstPath, 0o600)
    try {
      installClaudePermissionHook({ claudeHome: memberClaudeHome })
    } catch {
      // non-fatal if hook script unavailable in stripped test bundle
    }
    return true
  } catch {
    return false
  }
}

function resolveSafeRealpathInside(realBase, candidatePath) {
  const abs = resolve(candidatePath)
  const checkInside = p => p === realBase || p.startsWith(`${realBase}${sep}`)

  // Reject any existing path component that is a symlink resolving outside `realBase`
  if (existsSync(abs)) {
    const realTarget = realpathSync(abs)
    if (!checkInside(realTarget)) return null
    return realTarget
  }

  // Candidate does not exist yet: walk up to nearest existing ancestor and verify realpath
  const missingSegs = []
  let cur = abs
  while (cur && cur !== dirname(cur) && !existsSync(cur)) {
    missingSegs.unshift(basename(cur))
    cur = dirname(cur)
  }
  if (!existsSync(cur)) return null
  const realAncestor = realpathSync(cur)
  if (!checkInside(realAncestor)) return null
  const projected = missingSegs.length > 0 ? resolve(realAncestor, ...missingSegs) : realAncestor
  if (!checkInside(projected)) return null
  return projected
}

function hasExistingDiskSessions(dshHome = '') {
  try {
    const sessRoot = join(dshHome, 'sessions')
    if (!existsSync(sessRoot)) return false
    const dirs = readdirSync(sessRoot)
    return dirs.length > 0
  } catch {
    return false
  }
}

export class MemberIsolationManager {
  constructor({
    baseDshHome = '',
    sharedWorkspacesRoot = '',
    antigravityBrainDirs = null,
    execImpl = null,
    fetchImpl = globalThis.fetch,
    logger = null,
    onStateChange = null,
    createDshRunner = null,
  } = {}) {
    this.baseDshHome = baseDshHome ? resolve(baseDshHome) : resolve(join(homedir(), '.dsh'))
    const defaultHostDshHome = resolve(join(homedir(), '.dsh'))
    const explicitRoot = String(sharedWorkspacesRoot || process.env.POCKETAGENTS_SHARED_ROOT || '').trim()
    this.sharedWorkspacesRoot = explicitRoot
      ? resolve(explicitRoot)
      : this.baseDshHome === defaultHostDshHome
        ? resolve(join(homedir(), 'PocketAgents-Shared'))
        : resolve(join(this.baseDshHome, 'shared-workspaces'))
    this.antigravityBrainDirs = Array.isArray(antigravityBrainDirs)
      ? antigravityBrainDirs.filter(Boolean)
      : null
    this.execImpl = execImpl
    this.fetch = fetchImpl
    this.logger = logger
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null
    this.createDshRunner = typeof createDshRunner === 'function' ? createDshRunner : null

    this.assignedMembers = new Map()
    this.contexts = new Map()
    this.lastSyncSig = ''
    this.sharedSessionOwnersFile = resolve(this.baseDshHome, 'members', 'shared-session-owners.json')
    this.sharedSessionOwners = this._loadSharedSessionOwners()
  }

  _loadSharedSessionOwners() {
    const map = new Map()
    try {
      if (!existsSync(this.sharedSessionOwnersFile)) return map
      const raw = JSON.parse(readFileSync(this.sharedSessionOwnersFile, 'utf8'))
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [sid, meta] of Object.entries(raw)) {
          const cleanSid = String(sid || '').trim()
          if (!cleanSid) continue
          if (meta?.transferredToAdmin === true) {
            map.set(cleanSid, {
              ownerMemberId: '',
              transferredToAdmin: true,
              transferredFromMemberId: String(meta?.transferredFromMemberId || '').trim(),
              transferredAt: Number(meta?.transferredAt) || Date.now(),
              harness: canonicalizeHostMemberHarness(meta?.harness || ''),
            })
            continue
          }
          const ownerMemberId = String(meta?.ownerMemberId || '').trim()
          if (!isSafeMemberId(ownerMemberId)) continue
          map.set(cleanSid, {
            ownerMemberId,
            memberSlug: sanitizeSafeSlug(meta?.memberSlug || ownerMemberId, ownerMemberId),
            workspaceRoot: String(meta?.workspaceRoot || '').trim(),
            harness: canonicalizeHostMemberHarness(meta?.harness || ''),
            createdAt: Number(meta?.createdAt) || Date.now(),
            ...(meta?.deleted ? { deleted: true } : {}),
          })
        }
      }
    } catch {
      // ignore missing or corrupt shared-session ownership registry
    }
    return map
  }

  _persistSharedSessionOwners() {
    try {
      mkdirSync(dirname(this.sharedSessionOwnersFile), { recursive: true, mode: 0o700 })
      const obj = {}
      for (const [sid, meta] of this.sharedSessionOwners.entries()) {
        obj[sid] = meta
      }
      writeFileSync(this.sharedSessionOwnersFile, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode: 0o600 })
    } catch {
      // ignore non-fatal disk persistence errors
    }
  }

  registerSharedSessionOwner(sessionId = '', { ownerMemberId = '', memberSlug = '', workspaceRoot = '', harness = '' } = {}) {
    const cleanSid = String(sessionId || '').trim()
    const cleanMember = String(ownerMemberId || '').trim()
    if (!cleanSid || !isSafeMemberId(cleanMember)) return false
    const resolvedRoot = workspaceRoot || this.getMemberWorkspaceRoot(cleanMember, memberSlug)
    const spec = this.assignedMembers.get(cleanMember)
    const slug = sanitizeSafeSlug(memberSlug || spec?.slug || cleanMember, cleanMember)
    this.sharedSessionOwners.set(cleanSid, {
      ownerMemberId: cleanMember,
      memberSlug: slug,
      workspaceRoot: resolvedRoot,
      harness: canonicalizeHostMemberHarness(harness),
      createdAt: Date.now(),
    })
    while (this.sharedSessionOwners.size > 600) {
      const oldest = this.sharedSessionOwners.keys().next().value
      if (!oldest) break
      this.sharedSessionOwners.delete(oldest)
    }
    this._persistSharedSessionOwners()
    return true
  }

  markSharedSessionDeleted(sessionId = '') {
    const cleanSid = String(sessionId || '').trim()
    if (!cleanSid) return false
    const existing = this.sharedSessionOwners.get(cleanSid)
    if (!existing) return false
    this.sharedSessionOwners.set(cleanSid, {
      ...existing,
      deleted: true,
      deletedAt: Date.now(),
    })
    this._persistSharedSessionOwners()
    return true
  }

  unregisterSharedSessionOwner(sessionId = '') {
    return this.markSharedSessionDeleted(sessionId)
  }

  _moveDirNonDestructive(srcDir, dstDir) {
    let moved = 0
    if (!existsSync(srcDir)) return moved
    try {
      const st = lstatSync(srcDir)
      if (st.isSymbolicLink() || !st.isDirectory()) return moved
      mkdirSync(dstDir, { recursive: true, mode: 0o700 })
      for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
        if (!entry || entry.isSymbolicLink()) continue
        const sPath = join(srcDir, entry.name)
        const dPath = join(dstDir, entry.name)
        if (entry.isDirectory()) {
          if (!existsSync(dPath)) {
            cpSync(sPath, dPath, { recursive: true, errorOnExist: true, force: false })
            rmSync(sPath, { recursive: true, force: true })
            moved += 1
          } else {
            moved += this._moveDirNonDestructive(sPath, dPath)
            try {
              if (readdirSync(sPath).length === 0) rmSync(sPath, { recursive: true, force: true })
            } catch { }
          }
        } else if (entry.isFile()) {
          if (!existsSync(dPath)) {
            copyFileSync(sPath, dPath)
            moved += 1
          }
          // Always remove from member's isolated drawer after migration so restoring the member never duplicates chats
          try { rmSync(sPath, { force: true }) } catch { }
        }
      }
    } catch {
      // best effort non-destructive session migration
    }
    return moved
  }

  transferMemberSessionsToAdmin(memberId = '', memberSlug = '') {
    const cleanId = String(memberId ?? '').trim()
    if (!isSafeMemberId(cleanId)) {
      return { ok: false, error: '无效的成员 ID' }
    }
    // Tear down any live member context first
    const existingCtx = this.contexts.get(cleanId)
    if (existingCtx) {
      this._shutdownContext(existingCtx)
      this.contexts.delete(cleanId)
    }
    // 1. Transfer shared desktop (Antigravity IDE / WorkBuddy) ownership permanently to Admin
    let transferredDesktopCount = 0
    let changedRegistry = false
    for (const [sid, meta] of [...this.sharedSessionOwners.entries()]) {
      if (meta?.ownerMemberId !== cleanId) continue
      if (meta.deleted) continue
      this.sharedSessionOwners.set(sid, {
        ownerMemberId: '',
        transferredToAdmin: true,
        transferredFromMemberId: cleanId,
        transferredAt: Date.now(),
        harness: meta.harness || '',
      })
      transferredDesktopCount += 1
      changedRegistry = true
    }
    if (changedRegistry) {
      this._persistSharedSessionOwners()
    }
    // 2. Move isolated CLI sessions (DSH / Claude / Codex) into host Admin homes (never leaving duplicates behind)
    const membersRoot = resolve(this.baseDshHome, 'members')
    const memberDshHome = resolve(membersRoot, cleanId)
    let transferredCliCount = 0
    if (memberDshHome.startsWith(`${membersRoot}${sep}`) && existsSync(memberDshHome)) {
      transferredCliCount += this._moveDirNonDestructive(
        join(memberDshHome, 'sessions'),
        join(this.baseDshHome, 'sessions'),
      )
      // Merge custom session titles without overwriting Admin's titles, then clear migrated keys from member file
      try {
        const memTitlesFile = join(memberDshHome, 'session-titles.json')
        const hostTitlesFile = join(this.baseDshHome, 'session-titles.json')
        if (existsSync(memTitlesFile)) {
          const memTitles = JSON.parse(readFileSync(memTitlesFile, 'utf8'))
          let hostTitles = {}
          if (existsSync(hostTitlesFile)) {
            try { hostTitles = JSON.parse(readFileSync(hostTitlesFile, 'utf8')) || {} } catch { hostTitles = {} }
          }
          let merged = false
          for (const [k, v] of Object.entries(memTitles || {})) {
            if (k && v && !(k in hostTitles)) {
              hostTitles[k] = v
              merged = true
            }
          }
          if (merged) {
            writeFileSync(hostTitlesFile, JSON.stringify(hostTitles, null, 2), { encoding: 'utf8', mode: 0o600 })
          }
          try { rmSync(memTitlesFile, { force: true }) } catch { }
        }
      } catch { }
      const hostClaudeHome = process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude')
      transferredCliCount += this._moveDirNonDestructive(
        join(memberDshHome, 'claude-home', 'projects'),
        join(hostClaudeHome, 'projects'),
      )
      const hostCodexHome = process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(homedir(), '.codex')
      transferredCliCount += this._moveDirNonDestructive(
        join(memberDshHome, 'codex-home', 'sessions'),
        join(hostCodexHome, 'sessions'),
      )
      try { invalidateDshSessionParseCache?.() } catch { }
    }
    return {
      ok: true,
      type: 'member_transfer_to_admin',
      memberId: cleanId,
      memberSlug: String(memberSlug || ''),
      transferredDesktopCount,
      transferredCliCount,
    }
  }

  purgeMemberData(memberId = '', memberSlug = '', { deleteWorkspaceFiles = false } = {}) {
    const cleanId = String(memberId ?? '').trim()
    if (!isSafeMemberId(cleanId)) {
      return { ok: false, error: '无效的成员 ID' }
    }
    const existingCtx = this.contexts.get(cleanId)
    if (existingCtx) {
      this._shutdownContext(existingCtx)
      this.contexts.delete(cleanId)
    }
    // 1. Suppress all shared desktop (Antigravity IDE / WorkBuddy) sessions permanently from heartbeats
    let suppressedDesktopCount = 0
    let changedRegistry = false
    let inferredSlug = ''
    for (const [sid, meta] of [...this.sharedSessionOwners.entries()]) {
      if (meta?.ownerMemberId !== cleanId) continue
      if (!inferredSlug && meta.memberSlug) inferredSlug = meta.memberSlug
      if (!meta.deleted) {
        this.sharedSessionOwners.set(sid, {
          ...meta,
          deleted: true,
          deletedAt: Date.now(),
        })
        suppressedDesktopCount += 1
        changedRegistry = true
      }
    }
    if (changedRegistry) {
      this._persistSharedSessionOwners()
    }
    // 2. Remove isolated ~/.dsh/members/<memberId> drawer strictly inside members root
    let purgedDshHome = false
    const membersRoot = resolve(this.baseDshHome, 'members')
    const memberDshHome = resolve(membersRoot, cleanId)
    if (
      memberDshHome !== membersRoot &&
      memberDshHome.startsWith(`${membersRoot}${sep}`) &&
      existsSync(memberDshHome)
    ) {
      try {
        const st = lstatSync(memberDshHome)
        if (!st.isSymbolicLink()) {
          rmSync(memberDshHome, { recursive: true, force: true })
          purgedDshHome = true
        }
      } catch { }
    }
    // 3. Optionally remove ~/PocketAgents-Shared/<slug> folder ONLY when explicitly requested
    let deletedWorkspace = false
    const rawSlug = String(memberSlug || inferredSlug || '').trim()
    if (deleteWorkspaceFiles && rawSlug && SAFE_SLUG_RE.test(rawSlug)) {
      const wsCandidate = resolve(this.sharedWorkspacesRoot, rawSlug)
      if (
        wsCandidate !== this.sharedWorkspacesRoot &&
        wsCandidate.startsWith(`${this.sharedWorkspacesRoot}${sep}`) &&
        existsSync(wsCandidate)
      ) {
        try {
          const st = lstatSync(wsCandidate)
          if (!st.isSymbolicLink()) {
            const realBase = existsSync(this.sharedWorkspacesRoot) ? realpathSync(this.sharedWorkspacesRoot) : this.sharedWorkspacesRoot
            const realTarget = realpathSync(wsCandidate)
            if (realTarget !== realBase && realTarget.startsWith(`${realBase}${sep}`)) {
              rmSync(realTarget, { recursive: true, force: true })
              deletedWorkspace = true
            }
          }
        } catch { }
      }
    }
    try { invalidateDshSessionParseCache?.() } catch { }
    return {
      ok: true,
      memberId: cleanId,
      suppressedDesktopCount,
      purgedDshHome,
      deletedWorkspace,
    }
  }

  getSharedSessionOwner(sessionId = '', sessionCwd = '') {
    const cleanSid = String(sessionId || '').trim()
    if (cleanSid) {
      const direct = this.sharedSessionOwners.get(cleanSid)
      if (direct?.transferredToAdmin === true) {
        return null
      }
      if (direct && isSafeMemberId(direct.ownerMemberId)) {
        const spec = this.assignedMembers.get(direct.ownerMemberId)
        const wsRoot = direct.workspaceRoot || this.getMemberWorkspaceRoot(direct.ownerMemberId, direct.memberSlug)
        return {
          ...direct,
          memberSlug: spec?.slug || direct.memberSlug,
          workspaceRoot: wsRoot,
        }
      }
    }
    // Fallback attribution by confined member workspace root (survives cache resets or restarts)
    const rawCwd = String(sessionCwd || '').trim()
    if (rawCwd && this.assignedMembers.size > 0) {
      let resolvedCwd = ''
      try {
        resolvedCwd = existsSync(rawCwd) ? realpathSync(rawCwd) : resolve(rawCwd)
      } catch {
        resolvedCwd = resolve(rawCwd)
      }
      for (const spec of this.assignedMembers.values()) {
        const wsRoot = this.getMemberWorkspaceRoot(spec.id, spec.slug)
        if (!wsRoot) continue
        let resolvedWsRoot = wsRoot
        try {
          if (existsSync(wsRoot)) resolvedWsRoot = realpathSync(wsRoot)
        } catch { }
        const matches = process.platform === 'win32'
          ? (resolvedCwd.toLowerCase() === resolvedWsRoot.toLowerCase() || resolvedCwd.toLowerCase().startsWith(`${resolvedWsRoot.toLowerCase()}${sep}`))
          : (resolvedCwd === resolvedWsRoot || resolvedCwd.startsWith(`${resolvedWsRoot}${sep}`))
        if (matches) {
          return {
            ownerMemberId: spec.id,
            memberSlug: spec.slug,
            workspaceRoot: wsRoot,
            harness: '',
          }
        }
      }
    }
    return null
  }

  isSharedDesktopHarnessAllowed(memberId = '', harness = '') {
    const cleanId = String(memberId || '').trim()
    const norm = canonicalizeHostMemberHarness(harness)
    if (!isSafeMemberId(cleanId) || !SHARED_DESKTOP_HARNESSES.has(norm)) return false
    const spec = this.assignedMembers.get(cleanId)
    if (!spec || !spec.enabled) return false
    return Array.isArray(spec.allowedHarnesses) && spec.allowedHarnesses.includes(norm)
  }

  getMemberWorkspaceRoot(memberId = '', fallbackSlug = '') {
    const cleanId = String(memberId ?? '').trim()
    if (!isSafeMemberId(cleanId)) return ''
    const existing = this.contexts.get(cleanId)
    if (existing?.workspaceRoot) return existing.workspaceRoot
    const spec = this.assignedMembers.get(cleanId)
    const slug = sanitizeSafeSlug(spec?.slug || fallbackSlug || cleanId, cleanId)
    const root = resolve(this.sharedWorkspacesRoot, slug)
    if (!root.startsWith(`${this.sharedWorkspacesRoot}${sep}`)) return ''
    return root
  }

  syncAssignedMembers(list = []) {
    const incoming = Array.isArray(list) ? list : []
    const nextMap = new Map()
    const sigParts = []
    for (const raw of incoming) {
      if (!raw || !isSafeMemberId(raw.id)) continue
      const id = String(raw.id).trim()
      const slug = sanitizeSafeSlug(raw.slug || raw.workspaceFolderName || id, id)
      const enabled = raw.enabled !== false
      const rawHarnesses = Array.isArray(raw.allowedHarnesses) && raw.allowedHarnesses.length > 0
        ? raw.allowedHarnesses.map(h => canonicalizeHostMemberHarness(h)).filter(h => SUPPORTED_MEMBER_HARNESSES.has(h))
        : ['dsh']
      const allowedHarnesses = rawHarnesses.length > 0 ? [...new Set(rawHarnesses)] : ['dsh']
      const permissionMode = clampMemberPermissionMode(raw.permissionMode, 'sandbox_auto')
      const spec = {
        id,
        name: String(raw.name || id).trim().slice(0, 40) || id,
        slug,
        enabled,
        allowedHarnesses,
        permissionMode,
      }
      nextMap.set(id, spec)
      sigParts.push(`${id}:${spec.slug}:${enabled ? 1 : 0}:${allowedHarnesses.join(',')}:${permissionMode}`)
    }
    const nextSig = sigParts.sort().join('|')
    const changed = nextSig !== this.lastSyncSig
    this.lastSyncSig = nextSig
    this.assignedMembers = nextMap

    // Shutdown contexts for removed or disabled members; update policy & adapters for active contexts
    for (const [memberId, ctx] of this.contexts.entries()) {
      const spec = nextMap.get(memberId)
      if (!spec || !spec.enabled) {
        this._shutdownContext(ctx)
        this.contexts.delete(memberId)
      } else {
        ctx.spec = spec
        ctx.lastCollectAt = 0
        if (ctx.permissionPolicyStore) {
          const curMode = ctx.permissionPolicyStore.getPolicy?.()?.defaultMode
          if (curMode !== spec.permissionMode) {
            ctx.permissionPolicyStore.setHostDefaultMode?.(spec.permissionMode)
          }
        }
        this._syncProviderConfigsToMember(ctx.dshHome, spec.allowedHarnesses)
        this._ensureAdaptersForContext(ctx)
      }
    }

    // Prepare directories & provider configs lazily (without spinning up idle Runner/Adapters yet)
    for (const spec of nextMap.values()) {
      if (!spec.enabled) continue
      this.ensureMemberDirectories(spec)
    }

    return { changed }
  }

  ensureMemberDirectories(spec) {
    if (!spec || !isSafeMemberId(spec.id)) return null
    const slug = sanitizeSafeSlug(spec.slug || spec.id, spec.id)
    const memberDshHome = resolve(this.baseDshHome, 'members', spec.id)
    const workspaceRoot = resolve(this.sharedWorkspacesRoot, slug)
    if (!memberDshHome.startsWith(`${resolve(this.baseDshHome, 'members')}${sep}`)) return null
    if (!workspaceRoot.startsWith(`${this.sharedWorkspacesRoot}${sep}`)) return null
    mkdirSync(memberDshHome, { recursive: true, mode: 0o700 })
    mkdirSync(join(memberDshHome, 'sessions'), { recursive: true, mode: 0o700 })
    mkdirSync(workspaceRoot, { recursive: true })
    this._syncProviderConfigsToMember(memberDshHome, spec.allowedHarnesses)
    return { memberDshHome, workspaceRoot, slug }
  }

  _syncProviderConfigsToMember(memberDshHome, allowedHarnesses = ['dsh']) {
    // Copy ONLY sanitized model/provider config files from host's main DSH home — NEVER sessions/feishu/MCP secrets!
    syncSanitizedDshPatch(
      join(this.baseDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
      join(memberDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
    )
    syncSanitizedDshPatch(
      join(this.baseDshHome, 'profiles', 'web', 'cordis.patch.yml'),
      join(memberDshHome, 'profiles', 'web', 'cordis.patch.yml'),
    )
    syncFileIfNewer(
      join(this.baseDshHome, '.credentials.yaml'),
      join(memberDshHome, '.credentials.yaml'),
      { mode: 0o600 },
    )
    const hSet = new Set(allowedHarnesses)
    if (hSet.has('codex')) {
      const hostCodexHome = process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(homedir(), '.codex')
      const memCodexHome = join(memberDshHome, 'codex-home')
      mkdirSync(memCodexHome, { recursive: true, mode: 0o700 })
      syncFileIfNewer(join(hostCodexHome, 'auth.json'), join(memCodexHome, 'auth.json'), { mode: 0o600 })
      syncSanitizedCodexConfig(join(hostCodexHome, 'config.toml'), join(memCodexHome, 'config.toml'))
    }
    if (hSet.has('claude')) {
      const hostClaudeHome = process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude')
      const memClaudeHome = join(memberDshHome, 'claude-home')
      mkdirSync(memClaudeHome, { recursive: true, mode: 0o700 })
      syncFileIfNewer(join(hostClaudeHome, '.credentials.json'), join(memClaudeHome, '.credentials.json'), { mode: 0o600 })
      syncSanitizedClaudeSettings(join(hostClaudeHome, 'settings.json'), join(memClaudeHome, 'settings.json'), memClaudeHome)
    }
  }

  ensureMemberContext(specOrId, fallbackSlug = '', fallbackPermMode = 'sandbox_auto', { instantiateRunners = true } = {}) {
    const isObj = specOrId && typeof specOrId === 'object'
    const memberId = String(isObj ? specOrId.id : specOrId ?? '').trim()
    if (!isSafeMemberId(memberId)) return null
    const existing = this.contexts.get(memberId)
    const spec = isObj
      ? specOrId
      : this.assignedMembers.get(memberId) || {
        id: memberId,
        name: memberId,
        slug: sanitizeSafeSlug(fallbackSlug || memberId, memberId),
        enabled: true,
        allowedHarnesses: ['dsh'],
        permissionMode: clampMemberPermissionMode(fallbackPermMode, 'sandbox_auto'),
      }
    if (existing) {
      existing.spec = spec
      if (existing.permissionPolicyStore) {
        const desiredMode = clampMemberPermissionMode(spec.permissionMode, 'sandbox_auto')
        if (existing.permissionPolicyStore.getPolicy?.()?.defaultMode !== desiredMode) {
          existing.permissionPolicyStore.setHostDefaultMode?.(desiredMode)
        }
      }
      this._syncProviderConfigsToMember(existing.dshHome, spec.allowedHarnesses)
      if (instantiateRunners) {
        this._ensureRunnerForContext(existing)
        this._ensureAdaptersForContext(existing)
      }
      return existing
    }

    const dirs = this.ensureMemberDirectories(spec)
    if (!dirs) return null
    const { memberDshHome, workspaceRoot, slug } = dirs

    const permissionPolicyStore = new HostPermissionPolicyStore({
      dshHome: memberDshHome,
      persist: true,
      confinedWorkspaceRoot: workspaceRoot,
      logger: this.logger,
    })
    const desiredMode = clampMemberPermissionMode(spec.permissionMode, 'sandbox_auto')
    if (permissionPolicyStore.getPolicy?.()?.defaultMode !== desiredMode) {
      permissionPolicyStore.setHostDefaultMode?.(desiredMode)
    }

    const ctx = {
      memberId,
      spec,
      slug,
      dshHome: memberDshHome,
      workspaceRoot,
      permissionPolicyStore,
      dshAcpRunner: null,
      adapters: new Map(),
      cachedSessions: [],
      cachedApprovals: [],
      settledDshApprovals: new Set(),
      settledDshCallKeys: new Set(),
      lastCollectAt: 0,
      pendingUserPrompts: new Map(),
    }
    if (instantiateRunners) {
      this._ensureRunnerForContext(ctx)
      this._ensureAdaptersForContext(ctx)
    }
    this.contexts.set(memberId, ctx)
    return ctx
  }

  _ensureRunnerForContext(ctx) {
    if (ctx.dshAcpRunner) return ctx.dshAcpRunner
    const markDirty = () => {
      ctx.lastCollectAt = 0
      this.onStateChange?.()
    }
    const dshRunnerOpts = {
      dshHome: ctx.dshHome,
      permissionPolicyStore: ctx.permissionPolicyStore,
      logger: this.logger,
      onApprovalRequested: markDirty,
      onUpdate: markDirty,
      onTurnSettled: markDirty,
    }
    ctx.dshAcpRunner = this.createDshRunner
      ? this.createDshRunner(dshRunnerOpts, ctx.spec)
      : new DshAcpRunner(dshRunnerOpts)
    return ctx.dshAcpRunner
  }

  _ensureAdaptersForContext(ctx) {
    const hSet = new Set(
      (ctx.spec?.allowedHarnesses || ['dsh']).filter(h => SUPPORTED_ISOLATED_HARNESSES.has(h)),
    )

    // Actively shut down and evict any adapter removed from allowedHarnesses
    for (const [key, adapter] of [...ctx.adapters.entries()]) {
      if (!hSet.has(key)) {
        try {
          adapter.shutdown?.()
        } catch { }
        ctx.adapters.delete(key)
      }
    }

    const markDirty = () => {
      ctx.lastCollectAt = 0
      this.onStateChange?.()
    }

    if (hSet.has('codex') && !ctx.adapters.has('codex')) {
      const memCodexHome = join(ctx.dshHome, 'codex-home')
      mkdirSync(memCodexHome, { recursive: true, mode: 0o700 })
      ctx.adapters.set(
        'codex',
        new CodexAdapter({
          codexHome: memCodexHome,
          maxSessions: 12,
          execImpl: this.execImpl,
          logger: this.logger,
          permissionPolicyStore: ctx.permissionPolicyStore,
          onStateChange: markDirty,
        }),
      )
    }
    if (hSet.has('claude') && !ctx.adapters.has('claude')) {
      const memClaudeHome = join(ctx.dshHome, 'claude-home')
      mkdirSync(memClaudeHome, { recursive: true, mode: 0o700 })
      ctx.adapters.set(
        'claude',
        new ClaudeAdapter({
          claudeHome: memClaudeHome,
          dshHome: ctx.dshHome,
          maxSessions: 10,
          execImpl: this.execImpl,
          permissionPolicyStore: ctx.permissionPolicyStore,
        }),
      )
    }
    // Note: `antigravity-ide` and `workbuddy` run via the host's shared desktop app/adapter
    // with per-member default workspace folders and session ownership isolation in hub-agent.js.
  }

  resolveConfinedWorkspaceCwd(memberId = '', requestedCwd = '', fallbackSlug = '') {
    const ctx = this.ensureMemberContext(memberId, fallbackSlug, 'sandbox_auto', { instantiateRunners: false })
    if (!ctx) {
      return { ok: false, rootCwd: '', denied: true, error: '无效的成员标识' }
    }
    mkdirSync(ctx.workspaceRoot, { recursive: true })
    let realBase = resolve(ctx.workspaceRoot)
    try {
      realBase = realpathSync(realBase)
    } catch {
      return { ok: false, rootCwd: '', denied: true, error: '无法解析成员专属工作区路径' }
    }
    const raw = String(requestedCwd ?? '').trim()
    if (!raw || raw === '.' || raw === '/') {
      return { ok: true, rootCwd: realBase, denied: false, ctx }
    }
    const candidate = isAbsolute(raw) ? resolve(raw) : resolve(realBase, raw)
    const safeReal = resolveSafeRealpathInside(realBase, candidate)
    if (safeReal) {
      return { ok: true, rootCwd: safeReal, denied: false, ctx }
    }
    return {
      ok: false,
      rootCwd: realBase,
      denied: true,
      ctx,
      error: '安全策略拦截：共享成员仅可访问自己的专属工作区目录（禁止越界或符号链接逃逸）',
    }
  }

  /**
   * Resolve Antigravity per-conversation brain directories strictly owned by `memberId`.
   * Security invariant:
   * - ONLY includes UUIDs explicitly recorded in `this.sharedSessionOwners` for `memberId`
   *   (with `!deleted && !transferredToAdmin`), so admin or other members' brain dirs are NEVER exposed.
   * - Verifies realpath confinement inside each brain base dir to block symlink escapes.
   */
  resolveMemberOwnedAntigravityBrainRoots(memberId = '', preferredAgentId = '', brainBaseDirs = null) {
    const cleanMember = String(memberId ?? '').trim()
    if (!isSafeMemberId(cleanMember)) return []
    const spec = this.assignedMembers.get(cleanMember)
    if (spec && spec.enabled === false) return []

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const extractAgyUuid = sid => {
      const s = String(sid || '').trim()
      const m = /^(?:agy-ide|agy|antigravity-ide):(.+)$/i.exec(s)
      const uuid = m ? m[1].trim() : ''
      return UUID_RE.test(uuid) ? uuid : ''
    }

    const ownedUuids = []
    const seenUuids = new Set()
    const cleanPreferred = String(preferredAgentId || '').trim()
    if (cleanPreferred) {
      const prefMeta = this.sharedSessionOwners.get(cleanPreferred)
      if (
        prefMeta &&
        prefMeta.ownerMemberId === cleanMember &&
        !prefMeta.deleted &&
        !prefMeta.transferredToAdmin
      ) {
        const prefUuid = extractAgyUuid(cleanPreferred)
        if (prefUuid) {
          seenUuids.add(prefUuid.toLowerCase())
          ownedUuids.push(prefUuid)
        }
      }
    }

    for (const [sid, meta] of this.sharedSessionOwners.entries()) {
      if (!meta || meta.ownerMemberId !== cleanMember || meta.deleted || meta.transferredToAdmin) continue
      const uuid = extractAgyUuid(sid)
      if (!uuid) continue
      const low = uuid.toLowerCase()
      if (seenUuids.has(low)) continue
      seenUuids.add(low)
      ownedUuids.push(uuid)
    }

    if (ownedUuids.length === 0) return []

    const candidateBases = [
      ...(Array.isArray(brainBaseDirs) ? brainBaseDirs : []),
      ...(Array.isArray(this.antigravityBrainDirs) ? this.antigravityBrainDirs : []),
      join(homedir(), '.gemini', 'antigravity', 'brain'),
      join(homedir(), '.gemini', 'antigravity-ide', 'brain'),
    ].filter(Boolean)

    const uniqueRealBases = []
    const seenBases = new Set()
    for (const b of candidateBases) {
      try {
        const absBase = resolve(String(b))
        if (!existsSync(absBase)) continue
        const realBase = realpathSync(absBase)
        if (seenBases.has(realBase)) continue
        seenBases.add(realBase)
        uniqueRealBases.push(realBase)
      } catch {
        // ignore inaccessible base dir
      }
    }

    const out = []
    const seenRoots = new Set()
    for (const uuid of ownedUuids) {
      for (const realBase of uniqueRealBases) {
        const cand = join(realBase, uuid)
        if (!existsSync(cand)) continue
        const safeReal = resolveSafeRealpathInside(realBase, cand)
        if (safeReal && safeReal !== realBase && !seenRoots.has(safeReal)) {
          seenRoots.add(safeReal)
          out.push(safeReal)
        }
      }
    }
    return out
  }

  _assertUploadsDirSafe(realWorkspaceRoot) {
    const uploadsDir = join(realWorkspaceRoot, '.dsh-uploads')
    if (!existsSync(uploadsDir)) return true
    try {
      const st = lstatSync(uploadsDir)
      if (st.isSymbolicLink()) return false
      const realUploads = realpathSync(uploadsDir)
      return realUploads === realWorkspaceRoot || realUploads.startsWith(`${realWorkspaceRoot}${sep}`)
    } catch {
      return false
    }
  }

  async collectMemberState({ syncPolicy = null, now = Date.now(), force = false } = {}) {
    const tasks = []
    const approvals = []
    const memberWorkspaces = {}
    const syncPol = syncPolicy || normalizeSessionSyncPolicy(DEFAULT_SESSION_SYNC_POLICY)
    const dshLimit = getSessionSyncHarnessLimit(syncPol, 'dsh', 25)

    for (const [memberId, spec] of this.assignedMembers.entries()) {
      if (!spec || !spec.enabled) continue
      const dirs = this.ensureMemberDirectories(spec)
      if (!dirs) continue
      memberWorkspaces[memberId] = [
        {
          name: `${spec.name} 的工作区`,
          cwd: dirs.workspaceRoot,
        },
      ]

      // Lazy context check: avoid instantiating idle runners/adapters unless active or disk sessions exist
      let ctx = this.contexts.get(memberId) || null
      const hasExternalAllowed = (spec.allowedHarnesses || []).some(h => h !== 'dsh' && SUPPORTED_ISOLATED_HARNESSES.has(h))
      if (!ctx) {
        if (!hasExistingDiskSessions(dirs.memberDshHome) && !hasExternalAllowed) {
          continue
        }
        ctx = this.ensureMemberContext(spec, spec.slug, spec.permissionMode, { instantiateRunners: hasExternalAllowed })
      }
      if (!ctx) continue

      const hasActiveRunning = (ctx.cachedSessions || []).some(s => s?.status === 'running' || s?.status === 'approval')
        || (ctx.dshAcpRunner?.getPendingApprovals?.() || []).length > 0
      if (!force && !hasActiveRunning && ctx.lastCollectAt > 0 && now - ctx.lastCollectAt < IDLE_COLLECT_TTL_MS) {
        tasks.push(...(ctx.cachedSessions || []))
        approvals.push(...(ctx.cachedApprovals || []))
        continue
      }

      // Exempt harnesses explicitly granted to this member from Admin's personal `limit === 0` hide filter
      const memberHarnessLimits = {
        ...DEFAULT_SESSION_SYNC_POLICY.harnessLimits,
        ...(syncPol.harnessLimits || {}),
      }
      for (const ah of spec.allowedHarnesses || ['dsh']) {
        if (!(Number(memberHarnessLimits[ah]) > 0)) {
          memberHarnessLimits[ah] = DEFAULT_SESSION_SYNC_POLICY.harnessLimits[ah] || 15
        }
      }
      const memberSyncPol = {
        ...syncPol,
        harnessLimits: memberHarnessLimits,
      }
      const memberDshLimit = getSessionSyncHarnessLimit(memberSyncPol, 'dsh', 25)

      const hostPinnedMap = await readHostPinnedSessionsMap(ctx.dshHome).catch(() => ({}))
      const diskSessions = await loadDiskSessionsFromDshHome(ctx.dshHome, {
        maxSessions: memberDshLimit,
        importantExempt: Boolean(memberSyncPol.pinnedExemptFromLimit),
        maxInactiveDays: Number(memberSyncPol.hideInactiveDays || 0),
        now,
      }).catch(() => [])

      const memberTasks = []
      const memberApprovals = []
      const seenCodes = new Set()
      const seenCallKeys = new Set()
      const liveApprovals = ctx.dshAcpRunner?.getPendingApprovals?.() || []
      const liveAppByRawAgent = new Map()
      const liveAppByRawCallKey = new Map()
      const addLiveMemberApproval = app => {
        if (!app?.code) return
        const upperCode = String(app.code).trim().toUpperCase()
        const rawAgent = String(app.agentId || '').trim()
        const rawCallId = String(app.callId || '').trim()
        const callKey = rawAgent && rawCallId ? `${rawAgent}:${rawCallId}` : ''
        if (ctx.settledDshApprovals?.has(upperCode)) return
        if (callKey && ctx.settledDshCallKeys?.has(callKey)) return
        if (seenCodes.has(upperCode) || (callKey && seenCallKeys.has(callKey))) return
        const prefixedAgentId = rawAgent ? prefixMemberSessionId(memberId, rawAgent) : ''
        const taggedApp = {
          ...app,
          ...(prefixedAgentId ? { agentId: prefixedAgentId } : {}),
          ownerMemberId: memberId,
        }
        memberApprovals.push(taggedApp)
        seenCodes.add(upperCode)
        if (callKey) {
          seenCallKeys.add(callKey)
          liveAppByRawCallKey.set(callKey, taggedApp)
        }
        if (rawAgent && !liveAppByRawAgent.has(rawAgent)) liveAppByRawAgent.set(rawAgent, taggedApp)
      }
      for (const app of liveApprovals) addLiveMemberApproval(app)
      const ipcItems = await readPendingDshInteractions(ctx.dshHome).catch(() => [])
      for (const ipcApp of ipcItems) addLiveMemberApproval(ipcApp)

      for (const ds of diskSessions) {
        const rawDsId = String(ds.id || '')
        decorateTaskMetadata(ds, { isLiveDsh: false, now })
        const diskAppCode = String(ds.pendingApproval?.code || '').trim().toUpperCase()
        const diskCallId = String(ds.pendingApproval?.callId || '').trim()
        const diskCallKey = rawDsId && diskCallId ? `${rawDsId}:${diskCallId}` : ''
        const diskAppSettled = Boolean(
          (diskAppCode && ctx.settledDshApprovals?.has(diskAppCode)) ||
          (diskCallKey && ctx.settledDshCallKeys?.has(diskCallKey)),
        )
        if (diskAppSettled) {
          ds.pendingApproval = null
          if (ds.status === 'approval') {
            ds.status = 'running'
            ds.turnState = 'running'
            ds.statusLabel = '🟢 运行中'
          }
        }
        if (ctx.dshAcpRunner?.isRunning?.(rawDsId)) {
          ds.controlMode = 'managed'
          if (!ds.pendingApproval) {
            ds.status = 'running'
            ds.turnState = 'thinking'
            ds.statusLabel = '🟢 运行中'
          }
        }
        const liveApp =
          (diskCallKey && liveAppByRawCallKey.get(diskCallKey)) ||
          liveAppByRawAgent.get(rawDsId) ||
          null
        const prefixedId = prefixMemberSessionId(memberId, rawDsId)
        if (liveApp) {
          ds.pendingApproval = liveApp
          ds.status = 'approval'
          ds.turnState = 'approval'
          ds.statusLabel = liveApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
        } else if (ds.pendingApproval?.code) {
          const taggedDiskApp = {
            ...ds.pendingApproval,
            agentId: prefixedId,
            ownerMemberId: memberId,
          }
          ds.pendingApproval = taggedDiskApp
          ds.status = 'approval'
          ds.turnState = 'approval'
          ds.statusLabel = taggedDiskApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
          const upperDiskCode = String(taggedDiskApp.code).trim().toUpperCase()
          if (!seenCodes.has(upperDiskCode) && (!diskCallKey || !seenCallKeys.has(diskCallKey))) {
            memberApprovals.push(taggedDiskApp)
            seenCodes.add(upperDiskCode)
            if (diskCallKey) seenCallKeys.add(diskCallKey)
          }
        }
        ds.id = prefixedId
        ds.ownerMemberId = memberId
        ds.memberWorkspaceRoot = ctx.workspaceRoot
        memberTasks.push(ds)
      }

      // External harnesses enabled for this member (Codex / Claude only)
      for (const adapter of ctx.adapters.values()) {
        if (typeof adapter.listSessions !== 'function') continue
        try {
          const extList = await adapter.listSessions({
            dshHome: ctx.dshHome,
            now,
            sessionSyncPolicy: memberSyncPol,
            hostPinnedMap,
          })
          if (Array.isArray(extList)) {
            for (const item of extList) {
              const dec = decorateTaskMetadata(item, { now })
              const prefixedId = prefixMemberSessionId(memberId, dec.id)
              dec.id = prefixedId
              dec.ownerMemberId = memberId
              dec.memberWorkspaceRoot = ctx.workspaceRoot
              if (dec.pendingApproval && typeof dec.pendingApproval === 'object') {
                dec.pendingApproval = {
                  ...dec.pendingApproval,
                  agentId: prefixedId,
                  ownerMemberId: memberId,
                }
                memberApprovals.push(dec.pendingApproval)
              }
              memberTasks.push(dec)
            }
          }
        } catch {
          // isolate per-adapter errors cleanly
        }
      }

      ctx.cachedSessions = memberTasks
      ctx.cachedApprovals = memberApprovals
      ctx.lastCollectAt = now
      tasks.push(...memberTasks)
      approvals.push(...memberApprovals)
    }

    return { tasks, approvals, memberWorkspaces }
  }

  _getAdapterForMemberSession(ctx, rawSessionIdOrHarness = '') {
    const raw = String(rawSessionIdOrHarness || '').trim()
    if (ctx.adapters.has(raw)) return ctx.adapters.get(raw)
    if (isCodexSessionId(raw)) return ctx.adapters.get('codex') || null
    if (isClaudeSessionId(raw)) return ctx.adapters.get('claude') || null
    return null
  }

  _detectHarnessFromRawId(rawId = '') {
    if (isCodexSessionId(rawId)) return 'codex'
    if (isClaudeSessionId(rawId)) return 'claude'
    return 'dsh'
  }

  _isHarnessAllowedForCtx(ctx, harness = 'dsh') {
    const norm = String(harness || 'dsh').trim().toLowerCase()
    if (!SUPPORTED_ISOLATED_HARNESSES.has(norm)) return false
    const allowed = ctx?.spec?.allowedHarnesses || ['dsh']
    return allowed.includes(norm)
  }

  async executeMemberCommand(cmd = {}) {
    const memberId = String(cmd.ownerMemberId ?? '').trim()
    const memberSlug = String(cmd.memberSlug ?? '').trim()
    const memberPermMode = String(cmd.memberPermissionMode ?? 'sandbox_auto').trim()
    if (!isSafeMemberId(memberId)) {
      return { ok: false, statusCode: 403, error: '无效的成员身份' }
    }
    const assignedSpec = this.assignedMembers.get(memberId)
    if (!assignedSpec || !assignedSpec.enabled) {
      return {
        ok: false,
        statusCode: 403,
        ownerMemberId: memberId,
        error: '该共享成员权限已被暂停或移除，拒绝执行排队指令',
      }
    }
    const ctx = this.ensureMemberContext(assignedSpec, memberSlug, memberPermMode, { instantiateRunners: true })
    if (!ctx) {
      return { ok: false, error: '无效的成员隔离环境' }
    }
    ctx.lastCollectAt = 0
    const type = String(cmd.type ?? '').trim()

    switch (type) {
      case 'new_session': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, error: cwdCheck.error }
        const targetCwd = cwdCheck.rootCwd
        await mkdir(targetCwd, { recursive: true }).catch(() => {})
        const reqHarness = String(cmd.harness || 'dsh').trim().toLowerCase()
        if (!this._isHarnessAllowedForCtx(ctx, reqHarness)) {
          return { ok: false, ownerMemberId: memberId, error: `管理员未开放该 AI 工具 (${reqHarness})` }
        }
        let effectivePrompt = String(cmd.prompt || cmd.text || '').trim()
        let imagePaths = []
        let savedFiles = []
        if (Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
          if (!this._assertUploadsDirSafe(targetCwd)) {
            return { ok: false, ownerMemberId: memberId, error: '安全策略拦截：上传目录异常（禁止符号链接）' }
          }
          const persisted = await persistCommandAttachments(cmd.attachments, {
            cwd: targetCwd,
            dshHome: ctx.dshHome,
          })
          if (!persisted.ok || persisted.savedFiles.length === 0 || persisted.rejectedCount > 0) {
            return { ok: false, error: persisted.error || '附件保存失败，任务未创建' }
          }
          savedFiles = persisted.savedFiles
          imagePaths = persisted.imagePaths
          effectivePrompt = persisted.enrichPrompt(effectivePrompt)
        }
        const reqModel = String(cmd.model || '').trim()
        if (reqHarness !== 'dsh') {
          const adapter = this._getAdapterForMemberSession(ctx, reqHarness)
          if (!adapter || typeof adapter.createSession !== 'function') {
            return { ok: false, error: `该电脑未启用成员专属 ${reqHarness} 引擎` }
          }
          const extRes = await adapter.createSession({
            title: cmd.title,
            prompt: effectivePrompt,
            cwd: targetCwd,
            model: reqModel,
            imagePaths,
            execImpl: this.execImpl,
          })
          return {
            ...extRes,
            ...(extRes?.agentId ? { agentId: prefixMemberSessionId(memberId, extRes.agentId) } : {}),
            ownerMemberId: memberId,
            ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
          }
        }
        const runner = this._ensureRunnerForContext(ctx)
        const dshRes = await runner.runTurn({
          isNew: true,
          title: cmd.title,
          text: effectivePrompt,
          cwd: targetCwd,
          model: reqModel,
        })
        return {
          ...dshRes,
          ...(dshRes?.agentId ? { agentId: prefixMemberSessionId(memberId, dshRes.agentId) } : {}),
          ownerMemberId: memberId,
          ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
        }
      }

      case 'prompt':
      case 'steer':
      case 'stop': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const rawId = stripMemberSessionId(memberId, targetId)
        const targetHarness = this._detectHarnessFromRawId(rawId)
        if ((type === 'prompt' || type === 'steer') && !this._isHarnessAllowedForCtx(ctx, targetHarness)) {
          return { ok: false, ownerMemberId: memberId, error: `管理员已关闭该 AI 工具 (${targetHarness})` }
        }
        const matchedSess = (ctx.cachedSessions || []).find(s => s.id === targetId || s.id === rawId) || null
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, matchedSess?.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
        const targetCwd = cwdCheck.rootCwd
        let effectiveText = String(cmd.text ?? cmd.prompt ?? '').trim()
        let imagePaths = []
        let savedFiles = []
        if ((type === 'prompt' || type === 'steer') && Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
          if (!this._assertUploadsDirSafe(targetCwd)) {
            return { ok: false, ownerMemberId: memberId, error: '安全策略拦截：上传目录异常（禁止符号链接）' }
          }
          const persisted = await persistCommandAttachments(cmd.attachments, {
            cwd: targetCwd,
            dshHome: ctx.dshHome,
            agentId: rawId,
          })
          if (!persisted.ok || persisted.savedFiles.length === 0 || persisted.rejectedCount > 0) {
            return { ok: false, error: persisted.error || '附件保存失败，指令未执行' }
          }
          savedFiles = persisted.savedFiles
          imagePaths = persisted.imagePaths
          effectiveText = persisted.enrichPrompt(effectiveText)
        }
        const reqModel = String(cmd.model || '').trim()
        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (adapter) {
          if (type === 'stop' && typeof adapter.stopSession === 'function') {
            return {
              ...(await adapter.stopSession({ sessionId: rawId, cwd: targetCwd, execImpl: this.execImpl })),
              agentId: prefixMemberSessionId(memberId, rawId),
              ownerMemberId: memberId,
            }
          }
          if ((type === 'prompt' || type === 'steer') && typeof adapter.sendPrompt === 'function') {
            const res = await adapter.sendPrompt({
              sessionId: rawId,
              text: effectiveText,
              cwd: targetCwd,
              model: reqModel,
              imagePaths,
              mode: type,
              execImpl: this.execImpl,
            })
            return {
              ...res,
              agentId: prefixMemberSessionId(memberId, rawId),
              ownerMemberId: memberId,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
        }
        const runner = this._ensureRunnerForContext(ctx)
        if (type === 'stop') {
          return { ...runner.stop(rawId), agentId: prefixMemberSessionId(memberId, rawId), ownerMemberId: memberId }
        }
        const res = await runner.runTurn({
          sessionId: rawId,
          text: effectiveText,
          cwd: targetCwd,
          model: reqModel,
        })
        return {
          ...res,
          agentId: prefixMemberSessionId(memberId, res?.agentId || rawId),
          ownerMemberId: memberId,
          ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
        }
      }

      case 'approve':
      case 'deny':
      case 'approval': {
        const code = String(cmd.code ?? '').trim().toUpperCase()
        let allow = type === 'approval' ? cmd.allow !== false : type === 'approve'
        const targetId = String(cmd.agentId ?? '').trim()
        const rawId = stripMemberSessionId(memberId, targetId)
        const cachedMatch =
          (ctx.cachedApprovals || []).find(
            a =>
              (code && String(a?.code || '').trim().toUpperCase() === code) ||
              (cmd.callId && a?.callId === cmd.callId && stripMemberSessionId(memberId, a?.agentId || '') === rawId),
          ) || null
        const targetRawId = rawId || stripMemberSessionId(memberId, cachedMatch?.agentId || '')
        const targetCallId = String(cmd.callId || cachedMatch?.callId || '').trim()
        const targetQuestions =
          Array.isArray(cmd.questions) && cmd.questions.length > 0
            ? cmd.questions
            : (Array.isArray(cachedMatch?.questions) ? cachedMatch.questions : [])
        const hasObjectAnswers = Boolean(
          cmd.answers && typeof cmd.answers === 'object' && !Array.isArray(cmd.answers) && Object.keys(cmd.answers).length > 0,
        )
        // NEVER trust caller-supplied `cmd.answers` / `cmd.questions` to classify a permission approval as a question!
        // Only host-recorded `cachedMatch.kind === 'question'` or explicit question code prefixes qualify.
        const isHostVerifiedQuestion =
          cachedMatch?.kind === 'question' ||
          code.startsWith('DSHQ-') ||
          code.startsWith('DSHACP-Q-') ||
          code.startsWith('DSHHL-Q-')
        const isExplicitPermissionCode =
          code.startsWith('CLD-') ||
          code.startsWith('CDX-') ||
          code.startsWith('DSHHL-A-') ||
          code.startsWith('DSHACP-A-') ||
          (cachedMatch && cachedMatch.kind && cachedMatch.kind !== 'question')
        const isQuestionInteraction = !isExplicitPermissionCode && isHostVerifiedQuestion

        // Host-side confinement guard: a shared member can NEVER self-approve out-of-workspace escapes
        // or high-risk host commands even in `strict` mode! Convert to hard-deny on the host.
        let blockedByConfinement = false
        if (allow && !isQuestionInteraction && ctx.permissionPolicyStore?.evaluateApproval) {
          const evalRes = ctx.permissionPolicyStore.evaluateApproval({
            harness: cachedMatch?.harness || (isClaudeSessionId(targetRawId) ? 'claude' : isCodexSessionId(targetRawId) ? 'codex' : 'dsh'),
            conversationId: targetRawId,
            kind: 'approval',
            toolName: cachedMatch?.toolName || cmd.toolName || 'tool',
            commandLine:
              cachedMatch?.commandLine ||
              cachedMatch?.command ||
              cachedMatch?.reason ||
              cmd.commandLine ||
              cmd.command ||
              '',
            targetPath:
              cachedMatch?.targetPath ||
              cachedMatch?.filePath ||
              cachedMatch?.toolInput?.file_path ||
              cachedMatch?.toolInput?.path ||
              cachedMatch?.toolInput?.notebook_path ||
              cmd.targetPath ||
              '',
            cwd: cachedMatch?.cwd || ctx.workspaceRoot,
            confinedWorkspaceRoot: ctx.workspaceRoot,
          })
          if (evalRes?.hardDenied) {
            allow = false
            blockedByConfinement = true
          }
        }

        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (adapter && typeof adapter.resolveApproval === 'function') {
          const res = await adapter.resolveApproval({
            code,
            allow,
            optionIndex: blockedByConfinement ? 0 : cmd.optionIndex,
            sessionId: rawId,
            agentId: rawId,
            answers: cmd.answers,
            questions: cmd.questions,
            answerText: cmd.answerText,
          })
          if (blockedByConfinement) {
            return {
              ok: false,
              statusCode: 403,
              code: 'MEMBER_CONFINEMENT_DENIED',
              ownerMemberId: memberId,
              error: '安全策略拦截：共享成员禁止批准越界路径或高危系统命令（已自动拒绝）',
            }
          }
          return { ...res, ownerMemberId: memberId }
        }
        const isHeadlessIpcApproval =
          !isQuestionInteraction &&
          (code.startsWith('DSHHL-') ||
            code.startsWith('DSHACP-A-') ||
            cachedMatch?.ipcOnly === true ||
            cachedMatch?.engine === 'dsh-headless')
        const normalizedAnswers = isQuestionInteraction
          ? (allow ? buildNormalizedQuestionAnswers(targetQuestions, cmd.answers, cmd.optionIndex) : [])
          : undefined
        const markMemberDshSettled = async (extraCodes = []) => {
          const siblingCodes = []
          if (targetRawId && targetCallId) {
            const cleanSid = String(targetRawId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'SESS'
            const cleanCid = String(targetCallId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'CALL'
            siblingCodes.push(
              `DSHQ-${cleanSid}-${cleanCid}`,
              `DSHACP-Q-${cleanSid}-${cleanCid}`,
              `DSHHL-Q-${cleanSid}-${cleanCid}`,
              `DSHACP-A-${cleanSid}-${cleanCid}`,
              `DSHHL-A-${cleanSid}-${cleanCid}`,
            )
            ctx.settledDshCallKeys?.add(`${targetRawId}:${targetCallId}`)
            while ((ctx.settledDshCallKeys?.size || 0) > 200) {
              ctx.settledDshCallKeys.delete(ctx.settledDshCallKeys.values().next().value)
            }
          }
          for (const c of [code, cachedMatch?.code, ...siblingCodes, ...extraCodes]) {
            const up = String(c || '').trim().toUpperCase()
            if (up) ctx.settledDshApprovals?.add(up)
          }
          while ((ctx.settledDshApprovals?.size || 0) > 200) {
            ctx.settledDshApprovals.delete(ctx.settledDshApprovals.values().next().value)
          }
          await removePendingDshInteraction(ctx.dshHome, {
            code,
            callId: targetCallId,
            agentId: targetRawId,
          }).catch(() => {})
          ctx.lastCollectAt = 0
        }
        if (ctx.dshAcpRunner?.hasPendingApproval?.(code, targetRawId, targetCallId)) {
          const acpRes = ctx.dshAcpRunner.resolveApproval({
            code,
            allow,
            optionIndex: blockedByConfinement ? 0 : cmd.optionIndex,
            answers: normalizedAnswers,
            questions: targetQuestions,
            agentId: targetRawId,
            callId: targetCallId,
          })
          if (acpRes?.ok) await markMemberDshSettled([acpRes.code])
          if (blockedByConfinement) {
            return {
              ok: false,
              statusCode: 403,
              code: 'MEMBER_CONFINEMENT_DENIED',
              ownerMemberId: memberId,
              error: '安全策略拦截：共享成员禁止批准越界路径或高危系统命令（已自动拒绝）',
            }
          }
          return {
            ...acpRes,
            ownerMemberId: memberId,
          }
        }
        // Member Channel 2a: Headless / IPC tool approval (`DSHHL-A-*` / `DSHACP-A-*`) over isolated memberDshHome
        if (isHeadlessIpcApproval) {
          const targetEngine = code.startsWith('DSHACP-') ? 'dsh-acp' : 'dsh-headless'
          const decision = allow ? 'allowed-once' : 'rejected'
          const writeStartedAt = Date.now()
          await writePendingDshInteractionResponse(ctx.dshHome, {
            code,
            targetEngine,
            callId: targetCallId,
            agentId: targetRawId,
            toolName: cachedMatch?.toolName || cmd.toolName || 'tool',
            allow,
            decision,
            optionIndex: cmd.optionIndex,
          })
          let ipcAck = null
          const deadline = Date.now() + 1600
          while (Date.now() < deadline) {
            ipcAck = await findPendingDshInteractionAck(ctx.dshHome, {
              code,
              callId: targetCallId,
              agentId: targetRawId,
              since: writeStartedAt - 500,
            })
            if (ipcAck) break
            await new Promise(r => setTimeout(r, 80))
          }
          if (ipcAck) {
            await markMemberDshSettled([ipcAck.code, ipcAck.bridgeCode])
            return {
              ok: true,
              code,
              agentId: targetRawId ? prefixMemberSessionId(memberId, targetRawId) : '',
              ownerMemberId: memberId,
              decision,
              engine: ipcAck.appliedBy || targetEngine,
              message: allow ? '✅ 已批准执行该工具调用' : '已拒绝该工具调用',
            }
          }
          await consumePendingDshInteractionResponse(ctx.dshHome, {
            code,
            callId: targetCallId,
            agentId: targetRawId,
            consumerEngine: targetEngine,
          }).catch(() => {})
          return {
            ok: false,
            code,
            ownerMemberId: memberId,
            error: '⚠️ 成员后台进程未确认收到该审批（可能已退出或超时），请刷新会话状态',
          }
        }
        // Member Channel 2b: Headless / IPC question bridge over isolated memberDshHome
        if (isQuestionInteraction) {
          const writeStartedAt = Date.now()
          await writePendingDshInteractionResponse(ctx.dshHome, {
            code,
            targetEngine: code.startsWith('DSHACP-') ? 'dsh-acp' : 'dsh-headless',
            callId: targetCallId,
            agentId: targetRawId,
            toolName: cachedMatch?.toolName || 'ask_user_question',
            allow,
            decision: allow ? 'answered' : 'rejected',
            optionIndex: cmd.optionIndex,
            ...(normalizedAnswers ? { answers: normalizedAnswers } : {}),
            ...(targetQuestions.length > 0 ? { questions: targetQuestions } : {}),
          })
          let ipcAck = null
          const deadline = Date.now() + 900
          while (Date.now() < deadline) {
            ipcAck = await findPendingDshInteractionAck(ctx.dshHome, {
              code,
              callId: targetCallId,
              agentId: targetRawId,
              since: writeStartedAt - 500,
            })
            if (ipcAck) break
            await new Promise(r => setTimeout(r, 80))
          }
          if (ipcAck) {
            await markMemberDshSettled([ipcAck.code, ipcAck.bridgeCode])
            return {
              ok: true,
              code,
              agentId: targetRawId ? prefixMemberSessionId(memberId, targetRawId) : '',
              ownerMemberId: memberId,
              decision: allow ? 'answered' : 'rejected',
              answers: normalizedAnswers || [],
              engine: ipcAck.appliedBy || 'dsh-headless',
              message: allow ? '✅ 已提交选择并继续执行' : '已跳过该选择弹窗',
            }
          }
          if (!allow) {
            await markMemberDshSettled()
            return {
              ok: true,
              code,
              ownerMemberId: memberId,
              decision: 'rejected',
              answers: [],
              message: '已跳过该选择弹窗',
            }
          }
          if (targetRawId) {
            const runner = this._ensureRunnerForContext(ctx)
            const questionReplyPayload = {
              kind: 'answer_to_pending_question',
              tool: cachedMatch?.toolName || 'ask_user_question',
              callId: targetCallId,
              questions: targetQuestions,
              answers: normalizedAnswers || [],
            }
            const replyPreview = formatUserQuestionReplyText(JSON.stringify(questionReplyPayload))
            const cwdCheck = this.resolveConfinedWorkspaceCwd(
              memberId,
              cachedMatch?.cwd || cmd.cwd || '',
              memberSlug,
            )
            const targetCwd = cwdCheck?.ok && cwdCheck.rootCwd ? cwdCheck.rootCwd : ctx.workspaceRoot
            const hlRes = await runner.runTurn({
              sessionId: targetRawId,
              text: replyPreview,
              cwd: targetCwd,
              questionReply: questionReplyPayload,
            })
            if (hlRes?.ok || hlRes?.busy) {
              await markMemberDshSettled()
              return {
                ...hlRes,
                ok: true,
                code,
                agentId: prefixMemberSessionId(memberId, targetRawId),
                ownerMemberId: memberId,
                decision: 'answered',
                answers: normalizedAnswers || [],
                message: '✅ 已提交选择并继续执行',
              }
            }
            return { ...hlRes, ownerMemberId: memberId }
          }
        }
        return { ok: false, code, ownerMemberId: memberId, error: '未找到对应的待审批请求' }
      }

      case 'load_full_transcript': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const rawId = stripMemberSessionId(memberId, targetId)
        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (adapter && typeof adapter.listSessions === 'function') {
          const extList = await adapter.listSessions({ maxMessages: cmd.maxMessages || 200, dshHome: ctx.dshHome })
          const found = (extList || []).find(s => s.id === rawId)
          if (found) {
            return {
              ok: true,
              agentId: prefixMemberSessionId(memberId, rawId),
              ownerMemberId: memberId,
              totalCount: found.messageCount || found.transcript?.length || 0,
              transcript: found.transcript || [],
            }
          }
        }
        const diskList = await loadDiskSessionsFromDshHome(ctx.dshHome, {
          maxSessions: 80,
          maxMessages: Math.max(20, Math.min(300, Number(cmd.maxMessages) || 120)),
        })
        const foundDisk = diskList.find(s => s.id === rawId)
        if (foundDisk) {
          return {
            ok: true,
            agentId: prefixMemberSessionId(memberId, rawId),
            ownerMemberId: memberId,
            totalCount: foundDisk.messageCount || foundDisk.transcript?.length || 0,
            transcript: foundDisk.transcript || [],
          }
        }
        return { ok: false, ownerMemberId: memberId, error: '未找到该会话的完整历史记录' }
      }

      case 'pin_session': {
        const targetId = String(cmd.agentId ?? '').trim()
        const wantPin = cmd.pinned !== false
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const rawId = stripMemberSessionId(memberId, targetId)
        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (!adapter) {
          await setSessionPinnedInDshWorkspaceStorage(ctx.dshHome, rawId, wantPin)
          invalidateDshSessionParseCache()
        } else {
          await setHostPinnedSession(ctx.dshHome, rawId, wantPin)
        }
        return {
          ok: true,
          agentId: prefixMemberSessionId(memberId, rawId),
          pinned: wantPin,
          ownerMemberId: memberId,
          message: wantPin ? '📌 已同步置顶状态' : '已取消置顶',
        }
      }

      case 'rename_session': {
        const targetId = String(cmd.agentId ?? '').trim()
        const nextTitle = String(cmd.title ?? '').replace(/[\r\n]+/g, ' ').trim()
        if (!targetId || !nextTitle) return { ok: false, error: '会话 ID 或新标题不能为空' }
        const rawId = stripMemberSessionId(memberId, targetId)
        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (adapter && typeof adapter.renameSession === 'function') {
          const res = await adapter.renameSession({ sessionId: rawId, title: nextTitle })
          return { ...res, agentId: prefixMemberSessionId(memberId, rawId), ownerMemberId: memberId }
        }
        const renamed = await renameDiskSession(ctx.dshHome, rawId, nextTitle)
        return { ...renamed, agentId: prefixMemberSessionId(memberId, rawId), ownerMemberId: memberId }
      }

      case 'delete_session': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const rawId = stripMemberSessionId(memberId, targetId)
        const adapter = this._getAdapterForMemberSession(ctx, rawId)
        if (adapter && typeof adapter.deleteSession === 'function') {
          await adapter.deleteSession({ sessionId: rawId })
          return { ok: true, agentId: prefixMemberSessionId(memberId, rawId), ownerMemberId: memberId, message: '已删除会话' }
        }
        const del = await deleteAgentSession({ get: () => undefined }, rawId, ctx.dshHome)
        return { ...del, agentId: prefixMemberSessionId(memberId, rawId), ownerMemberId: memberId }
      }

      case 'list_files': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
        const out = await listWorkspaceFiles(cwdCheck.rootCwd, String(cmd.subDir ?? cmd.path ?? ''))
        return { ...out, ownerMemberId: memberId }
      }

      case 'read_file': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
        const memberArtifactRoots = this.resolveMemberOwnedAntigravityBrainRoots(
          memberId,
          cmd.agentId || '',
        )
        const out = await readWorkspaceFile(cwdCheck.rootCwd, String(cmd.relPath ?? cmd.path ?? ''), {
          extraRoots: [],
          memberArtifactRoots,
          sessionReferencedFiles: new Set(),
          strictRootDenied: true,
          strictWorkspaceOnly: true,
        })
        return { ...out, ownerMemberId: memberId }
      }

      default:
        return { ok: false, ownerMemberId: memberId, error: `共享成员不支持该操作: ${type}` }
    }
  }

  _shutdownContext(ctx) {
    if (!ctx) return
    try {
      ctx.dshAcpRunner?.shutdown?.()
    } catch { }
    for (const adapter of ctx.adapters?.values?.() || []) {
      try {
        adapter.shutdown?.()
      } catch { }
    }
    ctx.adapters?.clear?.()
  }

  shutdown() {
    for (const ctx of this.contexts.values()) {
      this._shutdownContext(ctx)
    }
    this.contexts.clear()
  }
}
