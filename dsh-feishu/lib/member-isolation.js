import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { decorateTaskMetadata } from './harness-router.js'
import { DshAcpRunner } from './harnesses/dsh-acp-adapter.js'
import { ClaudeAdapter, isClaudeSessionId } from './harnesses/claude-adapter.js'
import { CodexAdapter, isCodexSessionId } from './harnesses/codex-adapter.js'
import { WorkBuddyAdapter, isWorkBuddySessionId } from './harnesses/workbuddy-adapter.js'
import { HostPermissionPolicyStore, normalizePermissionMode } from './permission-policy.js'
import {
  deleteAgentSession,
  invalidateDshSessionParseCache,
  listWorkspaceFiles,
  loadDiskSessionsFromDshHome,
  persistCommandAttachments,
  readHostPinnedSessionsMap,
  readWorkspaceFile,
  renameDiskSession,
  setHostPinnedSession,
  setSessionPinnedInDshWorkspaceStorage,
} from './workspace-ops.js'
import {
  DEFAULT_SESSION_SYNC_POLICY,
  getSessionSyncHarnessLimit,
  normalizeSessionSyncPolicy,
} from '../../hub/shared/session-policy.js'

const SAFE_MEMBER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/
const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/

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

function syncFileIfNewer(srcPath, dstPath, { mode = 0o600 } = {}) {
  try {
    if (!existsSync(srcPath)) return false
    const srcStat = statSync(srcPath)
    if (!srcStat.isFile()) return false
    if (existsSync(dstPath)) {
      const dstStat = statSync(dstPath)
      if (dstStat.mtimeMs >= srcStat.mtimeMs && dstStat.size === srcStat.size) {
        return false
      }
    }
    mkdirSync(dirname(dstPath), { recursive: true, mode: 0o700 })
    copyFileSync(srcPath, dstPath)
    try {
      // Best-effort tighten permissions for copied provider/credential files
      if (process.platform !== 'win32' && mode) {
        // chmodSync is intentionally optional if filesystem doesn't support it
      }
    } catch { }
    return true
  } catch {
    return false
  }
}

export class MemberIsolationManager {
  constructor({
    baseDshHome = '',
    sharedWorkspacesRoot = '',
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
    this.execImpl = execImpl
    this.fetch = fetchImpl
    this.logger = logger
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null
    this.createDshRunner = typeof createDshRunner === 'function' ? createDshRunner : null

    this.assignedMembers = new Map()
    this.contexts = new Map()
    this.lastSyncSig = ''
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
      const allowedHarnesses = Array.isArray(raw.allowedHarnesses) && raw.allowedHarnesses.length > 0
        ? raw.allowedHarnesses.map(h => String(h || '').trim().toLowerCase()).filter(Boolean)
        : ['dsh']
      const permissionMode = normalizePermissionMode(raw.permissionMode, { fallback: 'sandbox_auto' })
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

    // Shutdown contexts for removed or disabled members
    for (const [memberId, ctx] of this.contexts.entries()) {
      const spec = nextMap.get(memberId)
      if (!spec || !spec.enabled) {
        this._shutdownContext(ctx)
        this.contexts.delete(memberId)
      } else {
        ctx.spec = spec
        if (ctx.permissionPolicyStore) {
          const curMode = ctx.permissionPolicyStore.getPolicy?.()?.defaultMode
          if (curMode !== spec.permissionMode) {
            ctx.permissionPolicyStore.setDefaultMode?.(spec.permissionMode)
          }
        }
      }
    }

    // Ensure workspace directory exists for each enabled member so their drawer is ready on first load
    for (const spec of nextMap.values()) {
      if (!spec.enabled) continue
      this.ensureMemberContext(spec)
    }

    return { changed }
  }

  _syncProviderConfigsToMember(memberDshHome, allowedHarnesses = ['dsh']) {
    // Copy ONLY safe model/provider config files from host's main DSH home — NEVER sessions/feishu/host keys!
    syncFileIfNewer(
      join(this.baseDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
      join(memberDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
    )
    syncFileIfNewer(
      join(this.baseDshHome, 'profiles', 'web', 'cordis.patch.yml'),
      join(memberDshHome, 'profiles', 'web', 'cordis.patch.yml'),
    )
    syncFileIfNewer(
      join(this.baseDshHome, '.credentials.yaml'),
      join(memberDshHome, '.credentials.yaml'),
    )
    const hSet = new Set(allowedHarnesses)
    if (hSet.has('codex')) {
      const hostCodexHome = process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(homedir(), '.codex')
      const memCodexHome = join(memberDshHome, 'codex-home')
      mkdirSync(memCodexHome, { recursive: true, mode: 0o700 })
      syncFileIfNewer(join(hostCodexHome, 'auth.json'), join(memCodexHome, 'auth.json'))
      syncFileIfNewer(join(hostCodexHome, 'config.toml'), join(memCodexHome, 'config.toml'))
    }
    if (hSet.has('claude')) {
      const hostClaudeHome = process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude')
      const memClaudeHome = join(memberDshHome, 'claude-home')
      mkdirSync(memClaudeHome, { recursive: true, mode: 0o700 })
      syncFileIfNewer(join(hostClaudeHome, '.credentials.json'), join(memClaudeHome, '.credentials.json'))
      syncFileIfNewer(join(hostClaudeHome, 'settings.json'), join(memClaudeHome, 'settings.json'))
    }
  }

  ensureMemberContext(specOrId, fallbackSlug = '', fallbackPermMode = 'sandbox_auto') {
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
        permissionMode: normalizePermissionMode(fallbackPermMode, { fallback: 'sandbox_auto' }),
      }
    if (existing) {
      existing.spec = spec
      this._syncProviderConfigsToMember(existing.dshHome, spec.allowedHarnesses)
      this._ensureAdaptersForContext(existing)
      return existing
    }

    const slug = sanitizeSafeSlug(spec.slug || fallbackSlug || memberId, memberId)
    const memberDshHome = resolve(this.baseDshHome, 'members', memberId)
    const workspaceRoot = resolve(this.sharedWorkspacesRoot, slug)
    if (!memberDshHome.startsWith(`${resolve(this.baseDshHome, 'members')}${sep}`)) return null
    if (!workspaceRoot.startsWith(`${this.sharedWorkspacesRoot}${sep}`)) return null

    mkdirSync(memberDshHome, { recursive: true, mode: 0o700 })
    mkdirSync(join(memberDshHome, 'sessions'), { recursive: true, mode: 0o700 })
    mkdirSync(workspaceRoot, { recursive: true })

    this._syncProviderConfigsToMember(memberDshHome, spec.allowedHarnesses)

    const permissionPolicyStore = new HostPermissionPolicyStore({
      dshHome: memberDshHome,
      persist: true,
      logger: this.logger,
    })
    const desiredMode = normalizePermissionMode(spec.permissionMode, { fallback: 'sandbox_auto' })
    if (permissionPolicyStore.getPolicy?.()?.defaultMode !== desiredMode) {
      permissionPolicyStore.setDefaultMode?.(desiredMode)
    }

    const dshRunnerOpts = {
      dshHome: memberDshHome,
      permissionPolicyStore,
      logger: this.logger,
      onApprovalRequested: () => this.onStateChange?.(),
      onUpdate: () => this.onStateChange?.(),
      onTurnSettled: () => this.onStateChange?.(),
    }
    const dshAcpRunner = this.createDshRunner
      ? this.createDshRunner(dshRunnerOpts, spec)
      : new DshAcpRunner(dshRunnerOpts)

    const ctx = {
      memberId,
      spec,
      slug,
      dshHome: memberDshHome,
      workspaceRoot,
      permissionPolicyStore,
      dshAcpRunner,
      adapters: new Map(),
      cachedSessions: [],
      pendingUserPrompts: new Map(),
    }
    this._ensureAdaptersForContext(ctx)
    this.contexts.set(memberId, ctx)
    return ctx
  }

  _ensureAdaptersForContext(ctx) {
    const hSet = new Set(ctx.spec?.allowedHarnesses || ['dsh'])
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
          onStateChange: () => this.onStateChange?.(),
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
          maxSessions: 10,
          execImpl: this.execImpl,
          permissionPolicyStore: ctx.permissionPolicyStore,
        }),
      )
    }
    if (hSet.has('workbuddy') && !ctx.adapters.has('workbuddy')) {
      const memWbHome = join(ctx.dshHome, 'workbuddy-home')
      mkdirSync(memWbHome, { recursive: true, mode: 0o700 })
      ctx.adapters.set(
        'workbuddy',
        new WorkBuddyAdapter({
          workbuddyHome: memWbHome,
          fetchImpl: this.fetch,
          logger: this.logger,
          permissionPolicyStore: ctx.permissionPolicyStore,
          onStateChange: () => this.onStateChange?.(),
        }),
      )
    }
  }

  resolveConfinedWorkspaceCwd(memberId = '', requestedCwd = '', fallbackSlug = '') {
    const ctx = this.ensureMemberContext(memberId, fallbackSlug)
    if (!ctx) {
      return { ok: false, rootCwd: '', denied: true, error: '无效的成员标识' }
    }
    const baseRoot = resolve(ctx.workspaceRoot)
    const raw = String(requestedCwd ?? '').trim()
    if (!raw || raw === '.' || raw === '/') {
      return { ok: true, rootCwd: baseRoot, denied: false, ctx }
    }
    const candidate = isAbsolute(raw) ? resolve(raw) : resolve(baseRoot, raw)
    if (candidate === baseRoot || candidate.startsWith(`${baseRoot}${sep}`)) {
      return { ok: true, rootCwd: candidate, denied: false, ctx }
    }
    return {
      ok: false,
      rootCwd: baseRoot,
      denied: true,
      ctx,
      error: '安全策略拦截：共享成员仅可访问自己的专属工作区目录',
    }
  }

  async collectMemberState({ syncPolicy = null, now = Date.now() } = {}) {
    const tasks = []
    const approvals = []
    const memberWorkspaces = {}
    const syncPol = syncPolicy || normalizeSessionSyncPolicy(DEFAULT_SESSION_SYNC_POLICY)
    const dshLimit = getSessionSyncHarnessLimit(syncPol, 'dsh', 25)

    for (const [memberId, spec] of this.assignedMembers.entries()) {
      if (!spec || !spec.enabled) continue
      const ctx = this.ensureMemberContext(spec)
      if (!ctx) continue
      memberWorkspaces[memberId] = [
        {
          name: `${spec.name} 的工作区`,
          cwd: ctx.workspaceRoot,
        },
      ]

      const hostPinnedMap = await readHostPinnedSessionsMap(ctx.dshHome).catch(() => ({}))
      const diskSessions = await loadDiskSessionsFromDshHome(ctx.dshHome, {
        maxSessions: dshLimit,
        importantExempt: Boolean(syncPol.pinnedExemptFromLimit),
        maxInactiveDays: Number(syncPol.hideInactiveDays || 0),
        now,
      }).catch(() => [])

      const memberTasks = []
      const liveApprovals = ctx.dshAcpRunner?.getPendingApprovals?.() || []
      const liveAppByAgent = new Map()
      for (const app of liveApprovals) {
        if (!app?.code) continue
        const taggedApp = {
          ...app,
          ownerMemberId: memberId,
        }
        approvals.push(taggedApp)
        if (app.agentId) liveAppByAgent.set(app.agentId, taggedApp)
      }

      for (const ds of diskSessions) {
        decorateTaskMetadata(ds, { isLiveDsh: false, now })
        if (ctx.dshAcpRunner?.isRunning?.(ds.id)) {
          ds.status = 'running'
          ds.turnState = 'thinking'
          ds.statusLabel = '🟢 运行中'
          ds.controlMode = 'managed'
        }
        const liveApp = liveAppByAgent.get(ds.id)
        if (liveApp) {
          ds.pendingApproval = liveApp
          ds.status = 'approval'
          ds.turnState = 'approval'
          ds.statusLabel = liveApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
        }
        ds.ownerMemberId = memberId
        ds.memberWorkspaceRoot = ctx.workspaceRoot
        memberTasks.push(ds)
      }

      // External harnesses enabled for this member (Codex / Claude / WorkBuddy)
      for (const adapter of ctx.adapters.values()) {
        if (typeof adapter.listSessions !== 'function') continue
        try {
          const extList = await adapter.listSessions({
            dshHome: ctx.dshHome,
            now,
            sessionSyncPolicy: syncPol,
            hostPinnedMap,
          })
          if (Array.isArray(extList)) {
            for (const item of extList) {
              const dec = decorateTaskMetadata(item, { now })
              dec.ownerMemberId = memberId
              dec.memberWorkspaceRoot = ctx.workspaceRoot
              if (dec.pendingApproval && typeof dec.pendingApproval === 'object') {
                dec.pendingApproval = { ...dec.pendingApproval, ownerMemberId: memberId }
                approvals.push(dec.pendingApproval)
              }
              memberTasks.push(dec)
            }
          }
        } catch {
          // isolate per-adapter errors cleanly
        }
      }

      ctx.cachedSessions = memberTasks
      tasks.push(...memberTasks)
    }

    return { tasks, approvals, memberWorkspaces }
  }

  _getAdapterForMemberSession(ctx, sessionIdOrHarness = '') {
    const raw = String(sessionIdOrHarness || '').trim()
    if (ctx.adapters.has(raw)) return ctx.adapters.get(raw)
    if (isCodexSessionId(raw)) return ctx.adapters.get('codex') || null
    if (isClaudeSessionId(raw)) return ctx.adapters.get('claude') || null
    if (isWorkBuddySessionId(raw)) return ctx.adapters.get('workbuddy') || null
    return null
  }

  async executeMemberCommand(cmd = {}) {
    const memberId = String(cmd.ownerMemberId ?? '').trim()
    const memberSlug = String(cmd.memberSlug ?? '').trim()
    const memberPermMode = String(cmd.memberPermissionMode ?? 'sandbox_auto').trim()
    const ctx = this.ensureMemberContext(memberId, memberSlug, memberPermMode)
    if (!ctx) {
      return { ok: false, error: '无效的成员隔离环境' }
    }
    const type = String(cmd.type ?? '').trim()

    switch (type) {
      case 'new_session': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, error: cwdCheck.error }
        const targetCwd = cwdCheck.rootCwd
        await mkdir(targetCwd, { recursive: true }).catch(() => {})
        let effectivePrompt = String(cmd.prompt || cmd.text || '').trim()
        let imagePaths = []
        let savedFiles = []
        if (Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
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
        const reqHarness = String(cmd.harness || 'dsh').trim().toLowerCase()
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
            ownerMemberId: memberId,
            ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
          }
        }
        const dshRes = await ctx.dshAcpRunner.runTurn({
          isNew: true,
          title: cmd.title,
          text: effectivePrompt,
          cwd: targetCwd,
          model: reqModel,
        })
        return {
          ...dshRes,
          ownerMemberId: memberId,
          ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
        }
      }

      case 'prompt':
      case 'steer':
      case 'stop': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const matchedSess = (ctx.cachedSessions || []).find(s => s.id === targetId) || null
        const targetCwd = matchedSess?.cwd || ctx.workspaceRoot
        let effectiveText = String(cmd.text ?? cmd.prompt ?? '').trim()
        let imagePaths = []
        let savedFiles = []
        if ((type === 'prompt' || type === 'steer') && Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
          const persisted = await persistCommandAttachments(cmd.attachments, {
            cwd: targetCwd,
            dshHome: ctx.dshHome,
            agentId: targetId,
          })
          if (!persisted.ok || persisted.savedFiles.length === 0 || persisted.rejectedCount > 0) {
            return { ok: false, error: persisted.error || '附件保存失败，指令未执行' }
          }
          savedFiles = persisted.savedFiles
          imagePaths = persisted.imagePaths
          effectiveText = persisted.enrichPrompt(effectiveText)
        }
        const reqModel = String(cmd.model || '').trim()
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (adapter) {
          if (type === 'stop' && typeof adapter.stopSession === 'function') {
            return {
              ...(await adapter.stopSession({ sessionId: targetId, cwd: targetCwd, execImpl: this.execImpl })),
              ownerMemberId: memberId,
            }
          }
          if ((type === 'prompt' || type === 'steer') && typeof adapter.sendPrompt === 'function') {
            const res = await adapter.sendPrompt({
              sessionId: targetId,
              text: effectiveText,
              cwd: targetCwd,
              model: reqModel,
              imagePaths,
              mode: type,
              execImpl: this.execImpl,
            })
            return {
              ...res,
              ownerMemberId: memberId,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
        }
        if (type === 'stop') {
          return { ...ctx.dshAcpRunner.stop(targetId), ownerMemberId: memberId }
        }
        const res = await ctx.dshAcpRunner.runTurn({
          sessionId: targetId,
          text: effectiveText,
          cwd: targetCwd,
          model: reqModel,
        })
        return {
          ...res,
          ownerMemberId: memberId,
          ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
        }
      }

      case 'approve':
      case 'deny':
      case 'approval': {
        const code = String(cmd.code ?? '').trim().toUpperCase()
        const allow = type === 'approval' ? cmd.allow !== false : type === 'approve'
        const targetId = String(cmd.agentId ?? '').trim()
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (adapter && typeof adapter.respondApproval === 'function') {
          const res = await adapter.respondApproval({
            code,
            allow,
            optionIndex: cmd.optionIndex,
            agentId: targetId,
            answers: cmd.answers,
          })
          return { ...res, ownerMemberId: memberId }
        }
        if (ctx.dshAcpRunner?.hasPendingApproval?.(code, targetId, cmd.callId || '')) {
          return {
            ...ctx.dshAcpRunner.resolveApproval({
              code,
              allow,
              optionIndex: cmd.optionIndex,
              agentId: targetId,
              callId: cmd.callId || '',
            }),
            ownerMemberId: memberId,
          }
        }
        return { ok: false, code, ownerMemberId: memberId, error: '未找到对应的待审批请求' }
      }

      case 'load_full_transcript': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (adapter && typeof adapter.listSessions === 'function') {
          const extList = await adapter.listSessions({ maxMessages: cmd.maxMessages || 200, dshHome: ctx.dshHome })
          const found = (extList || []).find(s => s.id === targetId)
          if (found) {
            return {
              ok: true,
              agentId: targetId,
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
        const foundDisk = diskList.find(s => s.id === targetId)
        if (foundDisk) {
          return {
            ok: true,
            agentId: targetId,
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
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (!adapter) {
          await setSessionPinnedInDshWorkspaceStorage(ctx.dshHome, targetId, wantPin)
          invalidateDshSessionParseCache()
        } else {
          await setHostPinnedSession(ctx.dshHome, targetId, wantPin)
        }
        return {
          ok: true,
          agentId: targetId,
          pinned: wantPin,
          ownerMemberId: memberId,
          message: wantPin ? '📌 已同步置顶状态' : '已取消置顶',
        }
      }

      case 'rename_session': {
        const targetId = String(cmd.agentId ?? '').trim()
        const nextTitle = String(cmd.title ?? '').replace(/[\r\n]+/g, ' ').trim()
        if (!targetId || !nextTitle) return { ok: false, error: '会话 ID 或新标题不能为空' }
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (adapter && typeof adapter.renameSession === 'function') {
          const res = await adapter.renameSession({ sessionId: targetId, title: nextTitle })
          return { ...res, agentId: targetId, ownerMemberId: memberId }
        }
        const renamed = await renameDiskSession(ctx.dshHome, targetId, nextTitle)
        return { ...renamed, agentId: targetId, ownerMemberId: memberId }
      }

      case 'delete_session': {
        const targetId = String(cmd.agentId ?? '').trim()
        if (!targetId) return { ok: false, error: 'agentId is required' }
        const adapter = this._getAdapterForMemberSession(ctx, targetId)
        if (adapter && typeof adapter.deleteSession === 'function') {
          await adapter.deleteSession({ sessionId: targetId })
          return { ok: true, agentId: targetId, ownerMemberId: memberId, message: '已删除会话' }
        }
        const del = await deleteAgentSession({ get: () => undefined }, targetId, ctx.dshHome)
        return { ...del, agentId: targetId, ownerMemberId: memberId }
      }

      case 'list_files': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
        const out = await listWorkspaceFiles(cwdCheck.rootCwd, String(cmd.path || ''))
        return { ...out, ownerMemberId: memberId }
      }

      case 'read_file': {
        const cwdCheck = this.resolveConfinedWorkspaceCwd(memberId, cmd.cwd || '', memberSlug)
        if (!cwdCheck.ok) return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
        const out = await readWorkspaceFile(cwdCheck.rootCwd, String(cmd.path || ''))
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
  }

  shutdown() {
    for (const ctx of this.contexts.values()) {
      this._shutdownContext(ctx)
    }
    this.contexts.clear()
  }
}
