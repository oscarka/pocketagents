import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  extractAlwaysAllowCandidate,
} from '../permission-policy.js'
import {
  buildPlatformSpawnSpec,
  killProcessTree,
} from './dsh-headless-adapter.js'
import {
  capSessionsPreservingImportant,
  getSessionSyncHarnessLimit,
} from '../../../hub/shared/session-policy.js'
import {
  getClaudeApprovalDir,
  isClaudePermissionHookInstalled,
  touchClaudeWatcherHeartbeat,
} from '../claude-permission-hook.js'

const execFileAsync = promisify(execFile)

function isSafeClaudeId(rawId = '') {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(String(rawId || ''))
}

function isSafeClaudeModel(model = '') {
  return /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/.test(String(model || ''))
}

function isSafeClaudeApprovalCode(code = '') {
  return /^CLD-[A-Z2-9]{6}$/.test(String(code || ''))
}

function buildCleanClaudeEnv(claudeHome = '', dshHome = '') {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('FEISHU_') ||
      key === 'HUB_TOKEN' ||
      key === 'HUB_SIGNING_SECRET' ||
      key === 'DSH_HUB_TOKEN' ||
      key === 'VOICE_VAULT_SECRET' ||
      key.startsWith('VAPID_') ||
      key === 'TURN_SECRET'
    ) {
      delete env[key]
    }
  }
  const cleanHome = String(claudeHome || '').trim()
  if (cleanHome && resolve(cleanHome) !== resolve(join(homedir(), '.claude'))) {
    const resolvedClaude = resolve(cleanHome)
    env.CLAUDE_CONFIG_DIR = resolvedClaude
    env.CLAUDE_HOME = resolvedClaude
  }
  const cleanDshHome = String(dshHome || '').trim()
  if (cleanDshHome) {
    env.DSH_HOME = resolve(cleanDshHome)
  }
  return env
}

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1) return true
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

export const CLAUDE_SESSION_PREFIX = 'claude:'

export function isClaudeSessionId(id = '') {
  return String(id || '').startsWith(CLAUDE_SESSION_PREFIX)
}

export function toRawClaudeId(id = '') {
  const s = String(id || '')
  return s.startsWith(CLAUDE_SESSION_PREFIX) ? s.slice(CLAUDE_SESSION_PREFIX.length) : s
}

export function findClaudeBinary(customPath = '') {
  const home = homedir()
  const isWin = process.platform === 'win32'
  const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  const candidates = [
    customPath,
    process.env.CLAUDE_BIN,
    process.env.CLAUDE_CLI_PATH,
    ...(isWin
      ? [
          join(home, '.local', 'bin', 'claude.exe'),
          join(localAppData, 'Programs', 'claude', 'claude.exe'),
          join(localAppData, 'AnthropicClaude', 'claude.exe'),
          join(appData, 'npm', 'claude.cmd'),
          join(localAppData, 'pnpm', 'claude.cmd'),
          join(home, '.volta', 'bin', 'claude.exe'),
          join(home, '.bun', 'bin', 'claude.exe'),
          join(home, '.claude', 'local', 'claude.exe'),
          join(home, '.claude', 'local', 'claude.cmd'),
        ]
      : [
          '/opt/homebrew/bin/claude',
          '/usr/local/bin/claude',
          join(home, '.local/bin/claude'),
          join(home, '.claude/local/claude'),
        ]),
  ].filter(Boolean)
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  try {
    const out = execFileSync(isWin ? 'where' : 'which', ['claude'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
      ...(isWin ? { windowsHide: true } : {}),
    })
    const lines = String(out || '').trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (isWin) {
      const preferred = lines.find(p => /\.(?:exe|cmd|bat)$/i.test(p) && existsSync(p))
      if (preferred) return preferred
    }
    const first = lines.find(p => existsSync(p))
    if (first) return first
  } catch { }
  return ''
}

function walkClaudeProjectFiles(dir, maxDepth = 3, depth = 0, out = []) {
  if (!dir || !existsSync(dir) || depth > maxDepth) return out
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      if (e.isDirectory() && e.name === 'subagents') continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        walkClaudeProjectFiles(full, maxDepth, depth + 1, out)
      } else if (e.isFile() && e.name.endsWith('.jsonl') && !e.name.startsWith('agent-')) {
        try {
          const st = statSync(full)
          out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size })
        } catch { }
      }
    }
  } catch { }
  return out
}

function extractCleanPromptTitle(raw = '') {
  const text = String(raw || '').trim()
  if (!text) return ''
  const currentReqMatch = text.match(/当前请求:\s*\n+([^\n]+)/)
  if (currentReqMatch?.[1]) {
    return currentReqMatch[1].trim().slice(0, 48)
  }
  const firstLine =
    text
      .replace(/^#+\s*/gm, '')
      .split('\n')
      .map(l => l.trim())
      .find(Boolean) || ''
  return firstLine.replace(/\s+/g, ' ').slice(0, 48)
}

export function parseClaudeSessionContent(rawContent = '', fallbackId = '') {
  const lines = String(rawContent || '').split('\n').filter(Boolean)
  let sessionId = fallbackId
  let cwd = ''
  let model = ''
  let customTitle = ''
  let lastRole = 'idle'
  let lastStepIndex = 0
  const transcript = []

  for (let i = 0; i < lines.length; i++) {
    let rec
    try {
      rec = JSON.parse(lines[i])
    } catch {
      continue
    }
    lastStepIndex = i
    if (rec.sessionId) sessionId = rec.sessionId
    if (rec.cwd) cwd = rec.cwd
    if (rec.type === 'custom-title' && typeof rec.customTitle === 'string' && rec.customTitle.trim()) {
      customTitle = rec.customTitle.trim()
      continue
    }
    if (rec.type === 'agent-name' && typeof rec.agentName === 'string' && rec.agentName.trim() && !customTitle) {
      customTitle = rec.agentName.trim()
      continue
    }
    const ts = rec.timestamp ? Date.parse(rec.timestamp) || 0 : 0

    if (rec.type === 'user' && rec.message) {
      let text = ''
      if (typeof rec.message.content === 'string') {
        text = rec.message.content
      } else if (Array.isArray(rec.message.content)) {
        text = rec.message.content
          .filter(c => c.type === 'text' && c.text)
          .map(c => c.text)
          .join('\n')
      }
      const trimmed = String(text || '').trim()
      if (trimmed) {
        lastRole = 'user'
        transcript.push({
          index: transcript.length,
          role: 'user',
          text: trimmed,
          thinking: '',
          tools: [],
          toolCalls: [],
          time: ts || Date.now(),
        })
      }
    } else if (rec.type === 'assistant' && rec.message) {
      if (rec.isApiErrorMessage && String(rec.error || '') === 'authentication_failed') {
        continue
      }
      if (rec.message.model && rec.message.model !== '<synthetic>') {
        model = rec.message.model
      }
      const content = Array.isArray(rec.message.content) ? rec.message.content : []
      const textParts = []
      const thinkingParts = []
      const tools = []
      const toolCalls = []

      for (const block of content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text)
        } else if (block.type === 'thinking' && block.thinking) {
          thinkingParts.push(block.thinking)
        } else if (block.type === 'tool_use') {
          const name = block.name || 'tool'
          if (!tools.includes(name)) tools.push(name)
          toolCalls.push({
            name,
            argsSummary: JSON.stringify(block.input || {}).slice(0, 120),
          })
        }
      }

      const text = textParts.join('\n').trim()
      const thinking = thinkingParts.join('\n').trim()
      if (text || thinking || tools.length > 0) {
        lastRole = 'assistant'
        transcript.push({
          index: transcript.length,
          role: 'assistant',
          text,
          thinking,
          tools,
          toolCalls,
          time: ts || Date.now(),
        })
      }
    }
  }

  return {
    sessionId,
    cwd,
    model,
    customTitle,
    lastRole,
    lastStepIndex,
    transcript: transcript.slice(-80),
  }
}

export class ClaudeAdapter {
  constructor({
    claudeHome = join(homedir(), '.claude'),
    dshHome = '',
    binaryPath = '',
    maxSessions = 10,
    execImpl = undefined,
    spawnImpl = spawn,
    permissionPolicyStore = null,
    resolvePolicyContext = null,
  } = {}) {
    this.id = 'claude'
    this.label = 'Claude Code'
    this.icon = '✴️'
    this.claudeHome = claudeHome
    this.dshHome = dshHome || ''
    this.binaryPath = binaryPath || findClaudeBinary()
    this.maxSessions = maxSessions
    this.execImpl = execImpl
    this.spawnImpl = spawnImpl
    this.permissionPolicyStore = permissionPolicyStore || null
    this.resolvePolicyContext = typeof resolvePolicyContext === 'function' ? resolvePolicyContext : null
    this.fileCache = new Map()
    this.activeRuns = new Map()
    this.deletedIds = new Set()
    this.customTitles = new Map()
    this._lastWatcherHeartbeatAt = 0
  }

  getCapabilities() {
    const hasBin = Boolean(this.binaryPath && existsSync(this.binaryPath))
    const hookInstalled = isClaudePermissionHookInstalled({ claudeHome: this.claudeHome })
    return {
      canCreateSession: hasBin,
      canPrompt: hasBin,
      canSteer: false,
      canStop: true,
      canApprove: hasBin || hookInstalled,
      claudeHookInstalled: hookInstalled,
    }
  }

  async detectHealth() {
    const projectsDir = join(this.claudeHome, 'projects')
    const hasDir = existsSync(projectsDir)
    const hasBin = Boolean(this.binaryPath && existsSync(this.binaryPath))
    const hookInstalled = isClaudePermissionHookInstalled({ claudeHome: this.claudeHome })
    return {
      installed: hasBin || hasDir,
      hasBinary: hasBin,
      binaryPath: this.binaryPath,
      projectsDir: hasDir ? projectsDir : '',
      claudeHookInstalled: hookInstalled,
    }
  }

  listPendingApprovals({ now = Date.now(), maxAgeMs = 10 * 60_000 } = {}) {
    if (now - this._lastWatcherHeartbeatAt >= 12_000) {
      this._lastWatcherHeartbeatAt = now
      touchClaudeWatcherHeartbeat({ claudeHome: this.claudeHome, now })
    }
    const dir = getClaudeApprovalDir(this.claudeHome)
    if (!existsSync(dir)) return []
    const out = []
    let entries = []
    try {
      entries = readdirSync(dir)
    } catch {
      return []
    }
    for (const name of entries) {
      if (!name.startsWith('req-') || !name.endsWith('.json')) continue
      const fullPath = join(dir, name)
      try {
        const raw = JSON.parse(readFileSync(fullPath, 'utf8'))
        const createdAt = Number(raw?.createdAt || 0)
        const ageMs = createdAt > 0 ? now - createdAt : 0
        if (ageMs > maxAgeMs || (raw?.pid && !isPidAlive(raw.pid))) {
          try {
            unlinkSync(fullPath)
          } catch {}
          continue
        }
        if (raw?.code) {
          out.push(raw)
        }
      } catch {
        // skip half-written or corrupted files
      }
    }
    return out.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
  }

  async resolveApproval({ sessionId = '', code = '', allow = true, optionIndex = 1, answers = undefined, message = '' } = {}) {
    const dir = getClaudeApprovalDir(this.claudeHome)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const cleanCode = String(code || '').trim().toUpperCase()
    const cleanSid = String(sessionId || '').trim()
    const pending = this.listPendingApprovals()
    const matched =
      (cleanCode && pending.find(p => String(p.code || '').toUpperCase() === cleanCode)) ||
      (cleanSid && pending.find(p => p.agentId === cleanSid || p.rawSessionId === toRawClaudeId(cleanSid))) ||
      null

    const targetCode = String(matched?.code || cleanCode || '').trim().toUpperCase()
    if (!targetCode) {
      return { ok: false, error: '未找到对应的 Claude Code 待审批请求（可能已在电脑端处理）' }
    }
    if (!isSafeClaudeApprovalCode(targetCode)) {
      return { ok: false, error: '无效的 Claude Code 审批码格式' }
    }

    const resolvedDir = resolve(dir)
    const resPath = resolve(resolvedDir, `res-${targetCode}.json`)
    if (!resPath.startsWith(`${resolvedDir}${sep}`)) {
      return { ok: false, error: '无效的审批响应路径' }
    }
    const tmpPath = `${resPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    const payload = {
      code: targetCode,
      allow: allow !== false,
      optionIndex: Number(optionIndex) || 1,
      ...(answers !== undefined ? { answers } : {}),
      ...(message ? { message: String(message) } : {}),
      decidedAt: Date.now(),
    }
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 })
    renameSync(tmpPath, resPath)

    let rememberedPolicy = null
    if (payload.allow && payload.optionIndex === 2 && matched && this.permissionPolicyStore) {
      const candidate = extractAlwaysAllowCandidate({
        kind: matched.kind,
        toolName: matched.toolName,
        commandLine: matched.commandLine || matched.command || '',
        targetPath: matched.toolInput?.file_path || '',
        cwd: matched.cwd || '',
      })
      if (candidate?.familyKey) {
        const added = this.permissionPolicyStore.addConversationAlwaysAllow({
          harness: 'claude',
          conversationId: matched.agentId || cleanSid,
          familyKey: candidate.familyKey,
        })
        if (added?.ok) rememberedPolicy = added.permissionPolicy
      }
    }

    return {
      ok: true,
      code: targetCode,
      decision: payload.allow ? (payload.optionIndex === 2 ? 'allowed-session' : 'allowed-once') : 'rejected',
      ...(rememberedPolicy ? { permissionPolicy: rememberedPolicy } : {}),
      message: payload.allow ? '已批准 Claude Code 工具调用' : '已拒绝 Claude Code 工具调用',
    }
  }

  async hasExternalClaudeProcess(now = Date.now()) {
    const runExec = this.execImpl || execFileAsync
    const isDefaultExec = !this.execImpl
    if (isDefaultExec && this._extClaudeProcAt && now - this._extClaudeProcAt < 4000) {
      return Boolean(this._extClaudeProcVal)
    }
    try {
      const psArgs =
        typeof process.getuid === 'function'
          ? ['-u', String(process.getuid()), '-o', 'command=']
          : ['-ax', '-o', 'command=']
      const { stdout } = await runExec('ps', psArgs, { timeout: 1500 })
      const lines = String(stdout || '').split('\n')
      const running = lines.some(line => /\bclaude\b/.test(line) && !line.includes('probe-harnesses'))
      if (isDefaultExec) {
        this._extClaudeProcVal = running
        this._extClaudeProcAt = now
      }
      return running
    } catch {
      return false
    }
  }

  async listSessions({ now = Date.now(), sessionSyncPolicy = null, hostPinnedMap = null } = {}) {
    const effectiveMaxSessions = sessionSyncPolicy
      ? getSessionSyncHarnessLimit(sessionSyncPolicy, 'claude', this.maxSessions)
      : this.maxSessions
    const importantExempt = sessionSyncPolicy
      ? Boolean(sessionSyncPolicy.pinnedExemptFromLimit)
      : false
    const maxInactiveDays = sessionSyncPolicy ? Number(sessionSyncPolicy.hideInactiveDays || 0) : 0
    const pendingApprovals = this.listPendingApprovals({ now })
    const pendingBySession = new Map()
    for (const app of pendingApprovals) {
      if (app?.agentId && !pendingBySession.has(app.agentId)) {
        pendingBySession.set(app.agentId, app)
      }
    }

    const pinnedRawIds = new Set()
    if (hostPinnedMap && typeof hostPinnedMap === 'object') {
      for (const [k, v] of Object.entries(hostPinnedMap)) {
        if (v && String(k).startsWith(CLAUDE_SESSION_PREFIX)) {
          pinnedRawIds.add(String(k).slice(CLAUDE_SESSION_PREFIX.length))
        }
      }
    }

    const projectsDir = join(this.claudeHome, 'projects')
    const allFiles = existsSync(projectsDir)
      ? walkClaudeProjectFiles(projectsDir, 3).sort((a, b) => b.mtimeMs - a.mtimeMs)
      : []
    const scanBudget = Math.max((importantExempt ? pinnedRawIds.size + effectiveMaxSessions : effectiveMaxSessions) * 3, 25)
    const files = capSessionsPreservingImportant(allFiles, scanBudget, {
      importantExempt: true,
      getId: f => f.path,
      getSortKey: f => f.mtimeMs,
      isImportant: f => {
        const rawId = basename(f.path, '.jsonl')
        return pinnedRawIds.has(rawId) || pendingBySession.has(`${CLAUDE_SESSION_PREFIX}${rawId}`)
      },
    })
    const dynamicFileCacheCap = Math.max(64, effectiveMaxSessions + pinnedRawIds.size + 20)

    if (files.length === 0 && pendingApprovals.length === 0) return []
    const hasBin = Boolean(this.binaryPath && existsSync(this.binaryPath))
    const anyRecentFile = files.some(f => now - f.mtimeMs < 45_000)
    const externalRunning = anyRecentFile ? await this.hasExternalClaudeProcess(now) : false

    const results = []
    const seenSessionIds = new Set()
    let normalParsedCount = 0
    const normalParseTarget = effectiveMaxSessions + 6
    for (const file of files) {
      const quickRawId = basename(file.path, '.jsonl')
      const quickPinned = pinnedRawIds.has(quickRawId) || pendingBySession.has(`${CLAUDE_SESSION_PREFIX}${quickRawId}`)
      if (!quickPinned && normalParsedCount >= normalParseTarget) continue
      let parsed = this.fileCache.get(file.path)
      if (!parsed || parsed.mtimeMs !== file.mtimeMs || parsed.size !== file.size) {
        try {
          const raw = readFileSync(file.path, 'utf8')
          const fallbackUuid = basename(file.path, '.jsonl')
          const data = parseClaudeSessionContent(raw, fallbackUuid)
          parsed = {
            mtimeMs: file.mtimeMs,
            size: file.size,
            data,
          }
          this.fileCache.delete(file.path)
          this.fileCache.set(file.path, parsed)
          while (this.fileCache.size > dynamicFileCacheCap) {
            const oldest = this.fileCache.keys().next().value
            if (!oldest) break
            this.fileCache.delete(oldest)
          }
        } catch {
          continue
        }
      } else {
        this.fileCache.delete(file.path)
        this.fileCache.set(file.path, parsed)
      }

      const { sessionId, cwd, model, customTitle, lastRole, lastStepIndex, transcript } = parsed.data
      const fullId = `${CLAUDE_SESSION_PREFIX}${sessionId}`
      const livePendingApp = pendingBySession.get(fullId) || null
      const hasAssistantReply = transcript.some(m => m.role === 'assistant')
      if (!sessionId || this.deletedIds.has(sessionId) || (!livePendingApp && (transcript.length === 0 || !hasAssistantReply))) continue
      const isManagedRunning = this.activeRuns.has(sessionId)
      const isExternallyActive =
        !isManagedRunning && lastRole === 'user' && now - file.mtimeMs < 45_000 && externalRunning

      let status = 'idle'
      let statusLabel = hasBin ? '🔵 可续聊' : '👀 仅观测'
      let controlMode = hasBin ? 'idle-resumable' : 'observe-only'
      let confidence = 'high'
      let source = 'jsonl-tail'

      if (livePendingApp) {
        status = 'approval'
        statusLabel = livePendingApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
        controlMode = 'managed'
        source = 'permission-hook'
        confidence = 'high'
      } else if (isManagedRunning) {
        status = 'running'
        statusLabel = '🟢 运行中'
        controlMode = 'managed'
        source = 'cli-managed'
        confidence = 'high'
      } else if (isExternallyActive) {
        status = 'running'
        statusLabel = '👀 终端运行中'
        controlMode = 'observe-only'
        source = 'jsonl-tail'
        confidence = 'medium'
      }

      const firstUser = transcript.find(m => m.role === 'user')
      const lastAssistant = [...transcript].reverse().find(m => m.role === 'assistant')
      const title =
        this.customTitles.get(sessionId)
        || customTitle
        || extractCleanPromptTitle(firstUser?.text)
        || livePendingApp?.title
        || `Claude (${sessionId.slice(0, 8)})`

      const hasConcluded = status !== 'running' && status !== 'approval' && lastRole === 'assistant' && Boolean(lastAssistant?.text)
      const lastConclusionAt = hasConcluded ? Math.round(file.mtimeMs) : 0
      const updatedAt = Math.max(Math.round(file.mtimeMs), Number(livePendingApp?.createdAt || 0))

      seenSessionIds.add(fullId)
      results.push({
        id: fullId,
        rawId: sessionId,
        harness: 'claude',
        harnessLabel: 'Claude Code',
        pinned: Boolean(hostPinnedMap?.[fullId] || pinnedRawIds.has(sessionId)),
        title,
        status,
        statusLabel,
        turnState: status === 'approval' ? 'approval' : status === 'running' ? 'running' : hasConcluded ? 'conclusion' : 'idle',
        lastConclusionAt,
        controlMode,
        cwd: cwd || livePendingApp?.cwd || '',
        model: model || 'claude',
        lastActivity: updatedAt,
        updatedAt,
        lastStepIndex,
        preview: String(livePendingApp?.reason || lastAssistant?.text || firstUser?.text || '').slice(0, 160),
        transcript,
        ...(livePendingApp ? { pendingApproval: livePendingApp } : {}),
        stateMeta: {
          source,
          observedAt: updatedAt,
          confidence,
        },
      })
      if (!quickPinned) normalParsedCount += 1
    }

    // Surface first-turn Claude sessions awaiting tool permission even before .jsonl flushes an assistant entry
    for (const app of pendingApprovals) {
      if (!app?.agentId || seenSessionIds.has(app.agentId)) continue
      seenSessionIds.add(app.agentId)
      const ts = Number(app.createdAt || now)
      results.unshift({
        id: app.agentId,
        rawId: app.rawSessionId || toRawClaudeId(app.agentId),
        harness: 'claude',
        harnessLabel: 'Claude Code',
        title: app.title || `Claude (${app.project || 'session'})`,
        status: 'approval',
        statusLabel: app.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权',
        turnState: 'approval',
        lastConclusionAt: 0,
        controlMode: 'managed',
        cwd: app.cwd || '',
        model: 'claude',
        lastActivity: ts,
        updatedAt: ts,
        lastStepIndex: 0,
        preview: String(app.reason || app.commandLine || '').slice(0, 160),
        transcript: [],
        pendingApproval: app,
        stateMeta: {
          source: 'permission-hook',
          observedAt: ts,
          confidence: 'high',
        },
      })
    }

    return capSessionsPreservingImportant(results, effectiveMaxSessions, {
      importantExempt,
      maxInactiveDays,
      now,
      getSortKey: s => Number(s?.lastActivity || s?.updatedAt || 0),
    })
  }

  async createSession({ prompt, cwd, model = '', execImpl } = {}) {
    const text = String(prompt || '').trim()
    if (!text) return { ok: false, error: '请输入新建任务的指令内容' }
    const bin = this.binaryPath || findClaudeBinary()
    const runExec = execImpl || this.execImpl
    if (!bin && !runExec) {
      return { ok: false, error: '当前电脑未检测到 claude CLI 可执行文件' }
    }
    const cleanModel = String(model || '').trim()
    if (cleanModel && !isSafeClaudeModel(cleanModel)) {
      return { ok: false, error: '无效的 Claude 模型名称' }
    }
    const modelFlags = cleanModel ? ['--model', cleanModel] : []
    const isConfined = Boolean(this.permissionPolicyStore?.getPolicy?.()?.confinedWorkspaceRoot)
    const policyCtx = typeof this.resolvePolicyContext === 'function'
      ? this.resolvePolicyContext('', cwd || '')
      : null
    const isRelayIsolatedSafe = Boolean(!isConfined && !policyCtx?.isMember && policyCtx?.relayIsolatedRoot)
    const effectivePolicy = this.permissionPolicyStore?.resolveEffectivePolicy?.({
      harness: 'claude',
      conversationId: '',
    })
    const permFlags = isConfined
      ? []
      : effectivePolicy?.mode === 'turbo'
        ? ['--dangerously-skip-permissions']
        : (effectivePolicy?.mode === 'sandbox_auto' || isRelayIsolatedSafe)
          ? ['--permission-mode', 'acceptEdits']
          : []
    const promptArgs = text.startsWith('-') ? ['--', text] : [text]
    const args = [...permFlags, ...modelFlags, '-p', ...promptArgs]
    if (runExec) {
      await runExec(bin || 'claude', args, {
        cwd: cwd || undefined,
        env: buildCleanClaudeEnv(this.claudeHome, this.dshHome),
        timeout: 60_000,
      })
      return {
        ok: true,
        harness: 'claude',
        message: '已在电脑端启动新的 Claude Code 任务',
      }
    }
    const spec = buildPlatformSpawnSpec(bin, args)
    const child = this.spawnImpl(spec.command, spec.args, {
      ...spec.spawnOptions,
      cwd: cwd && existsSync(cwd) ? cwd : homedir(),
      env: buildCleanClaudeEnv(this.claudeHome, this.dshHome),
      stdio: 'ignore',
      detached: false,
    })
    const runKey = `new-${Date.now()}`
    this.activeRuns.set(runKey, child)
    child.on('exit', () => this.activeRuns.delete(runKey))
    child.on('error', () => this.activeRuns.delete(runKey))
    return {
      ok: true,
      harness: 'claude',
      message: '已在电脑端启动新的 Claude Code 后台任务',
    }
  }

  async sendPrompt({ sessionId, text, cwd, model = '', mode = 'prompt', execImpl } = {}) {
    const rawId = toRawClaudeId(sessionId)
    if (!isSafeClaudeId(rawId)) {
      return { ok: false, error: '无效的 Claude Code 会话 ID' }
    }
    const prompt = String(text || '').trim()
    if (!prompt) return { ok: false, error: '请输入指令内容' }
    if (this.activeRuns.has(rawId)) {
      return {
        ok: false,
        busy: true,
        error: '该 Claude Code 会话正在后台执行上一条指令，不支持并发插话，请等待本轮完成或先点击停止',
      }
    }
    if (mode === 'steer') {
      return {
        ok: false,
        busy: true,
        error: 'Claude Code CLI 不支持运行中途插话（Steer），请等待当前回合完成或先点击停止',
      }
    }
    const bin = this.binaryPath || findClaudeBinary()
    const runExec = execImpl || this.execImpl
    if (!bin && !runExec) {
      return { ok: false, error: '当前电脑未检测到 claude CLI 可执行文件' }
    }
    const cleanModel = String(model || '').trim()
    if (cleanModel && !isSafeClaudeModel(cleanModel)) {
      return { ok: false, error: '无效的 Claude 模型名称' }
    }
    const modelFlags = cleanModel ? ['--model', cleanModel] : []
    const isConfined = Boolean(this.permissionPolicyStore?.getPolicy?.()?.confinedWorkspaceRoot)
    const convId = `${CLAUDE_SESSION_PREFIX}${rawId}`
    const policyCtx = typeof this.resolvePolicyContext === 'function'
      ? this.resolvePolicyContext(convId, cwd || '')
      : null
    const isRelayIsolatedSafe = Boolean(!isConfined && !policyCtx?.isMember && policyCtx?.relayIsolatedRoot)
    const effectivePolicy = this.permissionPolicyStore?.resolveEffectivePolicy?.({
      harness: 'claude',
      conversationId: convId,
    })
    const permFlags = isConfined
      ? []
      : effectivePolicy?.mode === 'turbo'
        ? ['--dangerously-skip-permissions']
        : (effectivePolicy?.mode === 'sandbox_auto' || isRelayIsolatedSafe)
          ? ['--permission-mode', 'acceptEdits']
          : []
    const promptArgs = prompt.startsWith('-') ? ['--', prompt] : [prompt]
    const args = ['--resume', rawId, ...permFlags, ...modelFlags, '-p', ...promptArgs]
    if (runExec) {
      await runExec(bin || 'claude', args, {
        cwd: cwd || undefined,
        env: buildCleanClaudeEnv(this.claudeHome, this.dshHome),
        timeout: 60_000,
      })
      return {
        ok: true,
        agentId: `${CLAUDE_SESSION_PREFIX}${rawId}`,
        message: `已在 Claude Code 会话 (${rawId.slice(0, 8)}) 中继续执行`,
      }
    }
    const spec = buildPlatformSpawnSpec(bin, args)
    const child = this.spawnImpl(spec.command, spec.args, {
      ...spec.spawnOptions,
      cwd: cwd && existsSync(cwd) ? cwd : homedir(),
      env: buildCleanClaudeEnv(this.claudeHome, this.dshHome),
      stdio: 'ignore',
      detached: false,
    })
    this.activeRuns.set(rawId, child)
    child.on('exit', () => {
      this.activeRuns.delete(rawId)
    })
    child.on('error', () => {
      this.activeRuns.delete(rawId)
    })
    return {
      ok: true,
      agentId: `${CLAUDE_SESSION_PREFIX}${rawId}`,
      message: `已在 Claude Code 会话 (${rawId.slice(0, 8)}) 中启动后台续跑`,
    }
  }

  async stopSession({ sessionId } = {}) {
    const rawId = toRawClaudeId(sessionId)
    const child = this.activeRuns.get(rawId)
    if (child && typeof child.kill === 'function') {
      try {
        killProcessTree(child)
      } catch { }
      this.activeRuns.delete(rawId)
      return { ok: true, agentId: sessionId, message: '已中止 Claude Code 后台任务' }
    }
    return { ok: false, error: '该 Claude Code 会话当前没有受管运行中的后台进程' }
  }

  async renameSession({ sessionId = '', title = '' } = {}) {
    const rawId = toRawClaudeId(sessionId)
    const clean = String(title ?? '').replace(/[\r\n]+/g, ' ').trim()
    if (!rawId || !clean) {
      return { ok: false, error: '会话 ID 或新标题不能为空' }
    }
    const projectsDir = join(this.claudeHome, 'projects')
    let targetFile = ''
    if (existsSync(projectsDir)) {
      const files = walkClaudeProjectFiles(projectsDir, 3)
      const byName = files.find(f => basename(f.path, '.jsonl') === rawId)
      if (byName) {
        targetFile = byName.path
      } else {
        for (const f of files) {
          const cached = this.fileCache.get(f.path)
          if (cached?.data?.sessionId === rawId) {
            targetFile = f.path
            break
          }
        }
      }
    }
    if (targetFile) {
      try {
        const record = `${JSON.stringify({ type: 'custom-title', customTitle: clean, sessionId: rawId })}\n`
        appendFileSync(targetFile, record, 'utf8')
        this.fileCache.delete(targetFile)
        this.customTitles.delete(rawId)
        return {
          ok: true,
          agentId: `${CLAUDE_SESSION_PREFIX}${rawId}`,
          title: clean,
          method: 'claude-jsonl',
        }
      } catch {
        // fall through to in-memory fallback
      }
    }
    this.customTitles.set(rawId, clean)
    return {
      ok: true,
      agentId: `${CLAUDE_SESSION_PREFIX}${rawId}`,
      title: clean,
      method: 'memory',
    }
  }

  async deleteSession({ sessionId } = {}) {
    const rawId = toRawClaudeId(sessionId)
    this.deletedIds.add(rawId)
    return { ok: true }
  }

  shutdown() {
    for (const child of this.activeRuns.values()) {
      try { killProcessTree(child) } catch { }
    }
    this.activeRuns.clear()
  }
}
