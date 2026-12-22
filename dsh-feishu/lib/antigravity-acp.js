import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { access, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  buildEnhancedApprovalOptions,
  SYNTHETIC_ALWAYS_OPTION_ID,
} from './permission-policy.js'
import { redactText } from './redact.js'

const execFileAsync = promisify(execFile)

export const AGY_INSTALL_URL_UNIX = 'https://antigravity.google/cli/install.sh'
export const AGY_INSTALL_URL_WIN = 'https://antigravity.google/cli/install.ps1'

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

function withCliEnv(extra = {}) {
  const home = homedir()
  const basePath = process.env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  const extraPaths = [
    join(home, '.local', 'bin'),
    join(home, '.gemini', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  const sep = process.platform === 'win32' ? ';' : ':'
  const mergedPath = [...new Set([...extraPaths, ...basePath.split(sep).filter(Boolean)])].join(sep)
  const env = {
    ...process.env,
    PATH: mergedPath,
    ...extra,
  }
  if (!env.LANG || !/utf-?8/i.test(env.LANG)) env.LANG = 'en_US.UTF-8'
  if (!env.LC_CTYPE || !/utf-?8/i.test(env.LC_CTYPE)) env.LC_CTYPE = 'UTF-8'
  return env
}

/**
 * Locate the official Google Antigravity CLI (`agy`) binary across all standard install locations.
 */
export async function findOfficialAgyCliPath({
  home = homedir(),
  platform = process.platform,
  execImpl = execFileAsync,
  accessImpl = access,
} = {}) {
  const candidates = []
  if (process.env.ANTIGRAVITY_AGENTAPI_EXE) {
    candidates.push(process.env.ANTIGRAVITY_AGENTAPI_EXE)
  }
  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    candidates.push(
      join(localAppData, 'agy', 'bin', 'agy.exe'),
      join(home, '.local', 'bin', 'agy.exe'),
      join(home, '.gemini', 'bin', 'agy.exe'),
    )
  } else {
    candidates.push(
      join(home, '.gemini', 'bin', 'agy'),
      join(home, '.local', 'bin', 'agy'),
      '/opt/homebrew/bin/agy',
      '/usr/local/bin/agy',
    )
  }
  for (const cand of candidates) {
    if (!cand) continue
    try {
      await accessImpl(cand)
      return cand
    } catch {
      // try next candidate
    }
  }
  if (typeof execImpl === 'function') {
    try {
      const lookupCmd = platform === 'win32' ? 'where' : 'which'
      const { stdout } = await execImpl(lookupCmd, ['agy'], { timeout: 2500, env: withCliEnv() })
      const firstLine = String(stdout || '').split(/\r?\n/).map(s => s.trim()).find(Boolean)
      if (firstLine) {
        await accessImpl(firstLine)
        return firstLine
      }
    } catch {
      // not on PATH
    }
  }
  return ''
}

export async function detectAntigravityDesktopApp({
  home = homedir(),
  platform = process.platform,
  accessImpl = access,
} = {}) {
  const candidates = platform === 'darwin'
    ? [
      '/Applications/Antigravity.app',
      '/Applications/Antigravity IDE.app',
      join(home, 'Applications', 'Antigravity.app'),
      join(home, 'Applications', 'Antigravity IDE.app'),
    ]
    : platform === 'win32'
      ? [
        join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Programs', 'Antigravity', 'Antigravity.exe'),
      ]
      : [
        '/usr/bin/antigravity',
        join(home, '.local', 'share', 'applications', 'antigravity.desktop'),
      ]

  for (const appPath of candidates) {
    try {
      await accessImpl(appPath)
      return { installed: true, appPath }
    } catch {
      // try next
    }
  }
  return { installed: false, appPath: '' }
}

function summarizeAcpToolCall(toolCall = {}) {
  const title = String(toolCall.title || toolCall.name || toolCall.kind || '工具执行').trim()
  const rawInput = toolCall.rawInput || toolCall.input || toolCall.arguments || null
  let commandLine = ''
  let targetPath = ''
  if (rawInput && typeof rawInput === 'object') {
    commandLine = String(
      rawInput.CommandLine
      || rawInput.commandLine
      || rawInput.command
      || rawInput.TargetFile
      || rawInput.AbsolutePath
      || rawInput.Path
      || rawInput.path
      || rawInput.filePath
      || rawInput.file_path
      || '',
    ).trim()
    targetPath = String(
      rawInput.TargetFile
      || rawInput.AbsolutePath
      || rawInput.Path
      || rawInput.path
      || rawInput.filePath
      || rawInput.file_path
      || rawInput.DirectoryPath
      || rawInput.SearchPath
      || '',
    ).trim()
    if (!commandLine) {
      try {
        commandLine = JSON.stringify(rawInput).slice(0, 500)
      } catch {
        commandLine = ''
      }
    }
  } else if (typeof rawInput === 'string') {
    commandLine = rawInput.trim().slice(0, 500)
  }
  if (!targetPath && Array.isArray(toolCall.locations) && toolCall.locations[0]?.path) {
    targetPath = String(toolCall.locations[0].path).trim()
  }
  return {
    toolName: String(toolCall.kind || toolCall.name || 'tool').trim() || 'tool',
    acpKind: String(toolCall.kind || '').trim(),
    promptTitle: title || 'Allow action?',
    commandLine: commandLine || title,
    targetPath,
  }
}

function extractAcpTextFromContent(content) {
  if (!content) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map(extractAcpTextFromContent).filter(Boolean).join('')
  }
  if (typeof content === 'object') {
    if (typeof content.text === 'string') return content.text
    if (content.content) return extractAcpTextFromContent(content.content)
  }
  return ''
}

function extractReadableErrorData(data) {
  if (!data) return ''
  if (typeof data === 'string') return data.trim()
  if (typeof data === 'number' || typeof data === 'boolean') return String(data)
  if (Array.isArray(data)) {
    return data.map(extractReadableErrorData).filter(Boolean).join('; ').trim()
  }
  if (typeof data === 'object') {
    const parts = []
    const pushPart = val => {
      const s = typeof val === 'string'
        ? val.trim()
        : (val && typeof val === 'object' ? extractReadableErrorData(val) : '')
      if (s && !parts.some(p => p.includes(s) || s.includes(p))) {
        parts.push(s)
      }
    }
    pushPart(data.userErrorMessage)
    pushPart(data.shortError)
    pushPart(data.message)
    pushPart(data.detail)
    pushPart(data.details)
    pushPart(data.error)
    pushPart(data.reason)
    if (data.resetTime || data.reset_time) {
      pushPart(`reset: ${String(data.resetTime || data.reset_time).trim()}`)
    }
    if (data.retryAfter || data.retry_after) {
      pushPart(`retry after: ${String(data.retryAfter || data.retry_after).trim()}`)
    }
    if (parts.length > 0) return parts.join(' · ')
    try {
      const serialized = JSON.stringify(data)
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        return serialized.slice(0, 320)
      }
    } catch {
      // ignore circular JSON
    }
  }
  return ''
}

const GENERIC_ACP_ERROR_RE = /^(?:internal error|server error|acp rpc error|unknown error|request failed|error|acp process (?:exit|closed|error)|执行中断)$/i

/**
 * Extract a concise, human-readable, redacted error message from a JSON-RPC error object
 * (combining `message` and structured/string `data`, where ACP returns quota/reset details).
 */
export function formatAcpRpcError(errObj) {
  if (!errObj) return 'ACP RPC error'
  if (typeof errObj === 'string') {
    const clean = redactText(errObj).replace(/\s+/g, ' ').trim()
    return (clean || 'ACP RPC error').slice(0, 420)
  }
  const msg = String(errObj.message || '').replace(/\s+/g, ' ').trim()
  const dataDetail = extractReadableErrorData(errObj.data ?? errObj.details ?? errObj.error)
    .replace(/\s+/g, ' ')
    .trim()
  let combined = ''
  if (msg && dataDetail) {
    if (msg.toLowerCase().includes(dataDetail.toLowerCase())) {
      combined = msg
    } else if (dataDetail.toLowerCase().includes(msg.toLowerCase()) || GENERIC_ACP_ERROR_RE.test(msg)) {
      combined = dataDetail
    } else {
      combined = `${msg}: ${dataDetail}`
    }
  } else {
    combined = msg || dataDetail || (errObj.code !== undefined ? `ACP error ${errObj.code}` : 'ACP RPC error')
  }
  return redactText(combined).replace(/\s+/g, ' ').trim().slice(0, 420) || 'ACP RPC error'
}

/**
 * Classify raw Antigravity ACP / transcript errors (quota exhausted, rate limit, auth expired,
 * context length, etc.) into clear user-facing notices while preserving exact raw details.
 */
export function formatAntigravityTurnErrorNotice(
  rawErr,
  modelLabel = '',
  { genericPrefix = '⚠️ Antigravity 执行报错', repeatCount = 1 } = {},
) {
  const detail = redactText(String(rawErr || '').replace(/\s+/g, ' ').trim()).slice(0, 380) || '执行流异常中断'
  const cleanModel = String(modelLabel || '').trim()
  const modelTag = cleanModel && !detail.toLowerCase().includes(cleanModel.toLowerCase())
    ? `[${cleanModel}] `
    : ''
  const repeatSuffix = Number(repeatCount) > 1 ? `（连续发生 ${Number(repeatCount)} 次）` : ''

  if (/quota|exhausted|resource_exhausted|usage.?limit|limit reached|insufficient.*(?:quota|balance|credit)|out of (?:quota|credits?)|billing/i.test(detail)) {
    return `⚠️ 当前模型额度已用完（请切换底部模型后重试）${repeatSuffix}：${modelTag}${detail}`
  }
  if (/\b429\b|rate.?limit|too many requests|overloaded|capacity|temporarily unavailable|\b503\b|service unavailable|high demand/i.test(detail)) {
    return `⚠️ 模型当前限流或繁忙（可稍候或切换模型重试）${repeatSuffix}：${modelTag}${detail}`
  }
  if (/sign in|not logged in|unauthenticated|unauthorized|\b401\b|oauth|expired.*token|invalid.*credentials/i.test(detail)) {
    return `🔑 Antigravity 登录态已失效（请在电脑重新登录 agy CLI）${repeatSuffix}：${detail}`
  }
  if (/context.*(?:length|limit|window)|token.*limit|too long|max.*tokens|prompt.*too.*large/i.test(detail)) {
    return `⚠️ 对话上下文超长（建议新建对话继续）${repeatSuffix}：${detail}`
  }
  return `${genericPrefix}${repeatSuffix}：${detail}`
}

/**
 * Persistent official Agent Client Protocol (`agy acp --stdio --app-data-dir=antigravity`) bridge.
 *
 * Provides full remote control over Antigravity 2.0 sessions even when the desktop GUI is closed,
 * screen-locked, or no legacy `--csrf_token` Connect-RPC hub is running:
 * - Lists & resumes existing `Antigravity.app` sessions (`session/list`, `session/resume`)
 * - Creates new conversations (`session/new`)
 * - Switches models & reasoning levels (`session/set_model`, `session/set_config_option`)
 * - Streams prompt turns with native text + image content blocks (`session/prompt`)
 * - Cancels running turns (`session/cancel`)
 * - Bridges `session/request_permission` JSON-RPC callbacks to mobile approval cards
 */
export class AntigravityAcpClient {
  constructor({
    cliPath = '',
    appDataDir = 'antigravity',
    spawnImpl = spawn,
    execImpl = execFileAsync,
    home = homedir(),
    logger = console,
    onStateChange = null,
    modelSlugResolver = null,
    permissionPolicyStore = null,
    resolvePolicyContext = null,
  } = {}) {
    this.cliPath = String(cliPath || '').trim()
    this.appDataDir = String(appDataDir || 'antigravity').trim()
    this.spawnImpl = spawnImpl
    this.execImpl = execImpl
    this.home = home
    this.logger = logger
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null
    this.modelSlugResolver = typeof modelSlugResolver === 'function' ? modelSlugResolver : (m => String(m || '').trim())
    this.permissionPolicyStore = permissionPolicyStore || null
    this.resolvePolicyContext = typeof resolvePolicyContext === 'function' ? resolvePolicyContext : null

    this.proc = null
    this.stdoutBuffer = ''
    this.nextRpcId = 1
    this.pendingRpc = new Map()
    this.initialized = false
    this.initPromise = null
    this.lastError = ''
    this.authenticated = null // true | false | null
    this.lastAuthCheckAt = 0

    // Loaded/resumed ACP session metadata keyed by raw conversationId
    this.loadedSessions = new Set()
    // Active turns launched via ACP: convId -> { status, startedAt, updatedAt, text, thinking, tools, modelId, cwd }
    this.activeTurns = new Map()
    // Recent ACP turn errors keyed by raw conversationId (15-min TTL) so HubAgent surfaces quota/model failures cleanly
    this.recentTurnErrors = new Map()
    // Short ring buffer of recent stderr lines to enrich terse RPC/process-exit errors
    this.recentStderrLines = []
    // Pending Agent->Client `session/request_permission` callbacks keyed by approval code (AGY-ACP-...)
    this.pendingPermissions = new Map()
    // Cached live model catalog returned by `session/resume` or `session/new`
    this.liveModelCatalog = null
  }

  async resolveCliPath() {
    if (this.cliPath) {
      try {
        await access(this.cliPath)
        return this.cliPath
      } catch {
        this.cliPath = ''
      }
    }
    const found = await findOfficialAgyCliPath({
      home: this.home,
      execImpl: this.execImpl,
    })
    if (found) this.cliPath = found
    return this.cliPath
  }

  isAlive() {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null)
  }

  async ensureStarted() {
    if (this.isAlive() && this.initialized) return true
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      const bin = await this.resolveCliPath()
      if (!bin) {
        this.lastError = '未找到官方 agy CLI'
        return false
      }
      const proxyEnv = process.platform === 'darwin' && this.spawnImpl === spawn
        ? await detectMacSystemProxyEnv(this.execImpl)
        : {}
      this.cleanupProcess('restart')
      const args = ['acp', '--stdio', `--app-data-dir=${this.appDataDir}`]
      const child = this.spawnImpl(bin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: withCliEnv(proxyEnv),
      })
      this.proc = child
      this.stdoutBuffer = ''
      this.initialized = false
      this.loadedSessions.clear()

      child.stdout?.setEncoding?.('utf8')
      child.stdout?.on('data', chunk => this._handleStdoutChunk(String(chunk || '')))
      child.stderr?.setEncoding?.('utf8')
      child.stderr?.on('data', chunk => {
        const rawLines = String(chunk || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        const now = Date.now()
        for (const line of rawLines) {
          if (/not logged in|please sign in|unauthorized/i.test(line)) {
            this.authenticated = false
          }
          const clean = redactText(line).slice(0, 300)
          if (clean) {
            this.recentStderrLines.push({ text: clean, at: now })
            if (this.recentStderrLines.length > 8) {
              this.recentStderrLines.splice(0, this.recentStderrLines.length - 8)
            }
          }
        }
      })
      child.on('error', err => {
        this.lastError = err?.message || 'ACP 启动失败'
        this.cleanupProcess('error')
      })
      child.on('exit', () => {
        this.cleanupProcess('exit')
      })

      try {
        const initRes = await this._sendRequest(
          'initialize',
          {
            protocolVersion: 1,
            // Advertise empty clientCapabilities so agy ACP uses its own built-in server-side
            // file/terminal tools instead of delegating reverse RPCs that a headless bridge declines.
            clientCapabilities: {},
            clientInfo: {
              name: 'PocketAgents',
              version: '1.0.5',
            },
          },
          12_000,
        )
        if (!initRes || typeof initRes !== 'object') {
          this.lastError = 'ACP initialize 无响应'
          this.cleanupProcess('init-failed')
          return false
        }
        this.initialized = true
        this.lastError = ''
        return true
      } catch (err) {
        this.lastError = err?.message || 'ACP 握手失败'
        this.cleanupProcess('init-error')
        return false
      }
    })()

    try {
      return await this.initPromise
    } finally {
      this.initPromise = null
    }
  }

  cleanupProcess(reason = 'closed') {
    const oldProc = this.proc
    this.proc = null
    this.initialized = false
    this.loadedSessions.clear()
    this.stdoutBuffer = ''
    for (const [, waiter] of this.pendingRpc.entries()) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error(`ACP process ${reason}`))
    }
    this.pendingRpc.clear()
    this.pendingPermissions.clear()
    for (const [, turn] of this.activeTurns.entries()) {
      turn.status = 'idle'
    }
    this.activeTurns.clear()
    if (oldProc && !oldProc.killed && oldProc.exitCode === null) {
      try {
        oldProc.kill('SIGTERM')
      } catch {
        // ignore kill error
      }
    }
  }

  shutdown() {
    this.cleanupProcess('shutdown')
  }

  _sendRaw(payload) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) {
      throw new Error('ACP stdin is not writable')
    }
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  _sendRequest(method, params = {}, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
      if (!this.isAlive()) {
        reject(new Error('ACP server not running'))
        return
      }
      const id = this.nextRpcId
      this.nextRpcId += 1
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id)
        reject(new Error(`ACP request ${method} timed out`))
      }, timeoutMs)
      timer.unref?.()
      this.pendingRpc.set(id, { resolve, reject, timer, method })
      try {
        this._sendRaw({ jsonrpc: '2.0', id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.pendingRpc.delete(id)
        reject(err)
      }
    })
  }

  _sendNotification(method, params = {}) {
    if (!this.isAlive()) return
    try {
      this._sendRaw({ jsonrpc: '2.0', method, params })
    } catch {
      // ignore
    }
  }

  _handleStdoutChunk(chunk) {
    this.stdoutBuffer += chunk
    let idx
    while ((idx = this.stdoutBuffer.indexOf('\n')) !== -1) {
      const line = this.stdoutBuffer.slice(0, idx).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1)
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      this._handleMessage(msg)
    }
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return

    // 1. JSON-RPC response to our outgoing request
    if (msg.id !== undefined && !msg.method) {
      const waiter = this.pendingRpc.get(msg.id)
      if (!waiter) return
      this.pendingRpc.delete(msg.id)
      clearTimeout(waiter.timer)
      if (msg.error) {
        const errMsg = formatAcpRpcError(msg.error)
        if (/sign in|not logged in|auth|unauthenticated/i.test(errMsg)) {
          this.authenticated = false
        }
        waiter.reject(new Error(errMsg))
      } else {
        waiter.resolve(msg.result)
      }
      return
    }

    // 2. Agent -> Client JSON-RPC Request (expects a response with matching `id`)
    if (msg.id !== undefined && msg.method) {
      this._handleIncomingRequest(msg)
      return
    }

    // 3. Agent -> Client Notification (e.g., `session/update`)
    if (msg.method === 'session/update') {
      this._handleSessionUpdate(msg.params || {})
    }
  }

  _handleIncomingRequest(msg) {
    const { id, method, params = {} } = msg
    if (method === 'session/request_permission') {
      const sessionId = String(params.sessionId || '').trim()
      const rawOptions = Array.isArray(params.options) ? params.options : []
      const toolInfo = summarizeAcpToolCall(params.toolCall || {})
      const short = (sessionId || randomBytes(3).toString('hex')).slice(0, 6).toUpperCase()
      const code = `AGY-ACP-${short}-${id}`
      const now = Date.now()
      const baseOptions = rawOptions.length > 0
        ? rawOptions.map((opt, idx) => ({
          index: idx + 1,
          optionId: String(opt?.optionId || opt?.id || `opt_${idx + 1}`),
          kind: String(opt?.kind || '').trim(),
          label: String(opt?.name || opt?.label || opt?.optionId || `选项 ${idx + 1}`).trim(),
        }))
        : [
          { index: 1, optionId: 'allow_once', kind: 'allow_once', label: 'Yes, allow this time' },
          { index: 2, optionId: 'allow_always', kind: 'allow_always', label: 'Yes, and always allow' },
          { index: 3, optionId: 'reject_once', kind: 'reject_once', label: 'No, reject' },
        ]

      const turn = this.activeTurns.get(sessionId)
      const agentId = sessionId ? `agy-ide:${sessionId}` : ''
      const policyCtx = this.resolvePolicyContext
        ? this.resolvePolicyContext(agentId, turn?.cwd || '')
        : { isMember: false, disabled: false, policyStore: this.permissionPolicyStore, confinedWorkspaceRoot: '' }
      const activePolicyStore = policyCtx?.policyStore || null
      const effectiveCwd = policyCtx?.confinedWorkspaceRoot || turn?.cwd || ''
      const policyDecision = activePolicyStore?.evaluateApproval?.({
        harness: 'antigravity-ide',
        conversationId: agentId || sessionId,
        kind: 'permission',
        toolName: toolInfo.toolName,
        acpKind: toolInfo.acpKind,
        commandLine: toolInfo.commandLine,
        targetPath: toolInfo.targetPath,
        cwd: effectiveCwd,
        ...(policyCtx?.confinedWorkspaceRoot ? { confinedWorkspaceRoot: policyCtx.confinedWorkspaceRoot } : {}),
      }) || null

      if (policyDecision?.autoApprove && !policyCtx?.disabled) {
        const allowOpt =
          baseOptions.find(o => /allow_once|allow/i.test(o.kind || o.optionId) && !/reject|deny/i.test(o.kind || o.optionId))
          || baseOptions[0]
          || { optionId: 'allow_once' }
        try {
          this._sendRaw({
            jsonrpc: '2.0',
            id,
            result: { outcome: { outcome: 'selected', optionId: allowOpt.optionId } },
          })
          activePolicyStore?.recordAutoApproval?.({
            harness: 'antigravity-ide',
            conversationId: agentId || sessionId,
            toolName: toolInfo.toolName,
            commandLine: toolInfo.commandLine,
            reason: policyDecision.autoReason,
            mode: policyDecision.effectiveMode,
          })
          this.logger?.log?.(
            `[dsh-feishu] ⚡ Auto-approved Antigravity ACP (${policyDecision.autoReason}/${policyDecision.effectiveMode}): ${String(toolInfo.commandLine || toolInfo.promptTitle).slice(0, 120)}`,
          )
          if (turn) {
            turn.status = 'running'
            turn.updatedAt = now
            turn.runningSummary = `⚡ 已自动放行: ${toolInfo.promptTitle}`.slice(0, 180)
          }
          this.onStateChange?.('auto_approved', { agentId, code, toolInfo, policyDecision })
          return
        } catch (err) {
          this.logger?.warn?.(`[dsh-feishu] Antigravity ACP auto-approve send failed: ${err?.message || err}`)
        }
      }

      const filteredBaseOptions = policyDecision?.isHighRisk
        ? baseOptions.filter(o => !/always/i.test(o.kind || o.optionId || o.label))
        : baseOptions
      const enhanced = buildEnhancedApprovalOptions(
        filteredBaseOptions.length > 0 ? filteredBaseOptions : baseOptions,
        policyDecision?.alwaysAllowCandidate || null,
      )

      const approval = {
        code,
        rpcRequestId: id,
        harness: 'antigravity-ide',
        agentId,
        rawSessionId: sessionId,
        toolName: toolInfo.toolName,
        promptTitle: toolInfo.promptTitle,
        subtitle: 'Antigravity ACP permission request',
        commandLine: toolInfo.commandLine,
        reason: `${toolInfo.promptTitle}${toolInfo.commandLine && toolInfo.commandLine !== toolInfo.promptTitle ? `: ${toolInfo.commandLine}` : ''}`.slice(0, 1800),
        options: enhanced.displayOptions,
        rawOptions: enhanced.rawOptions,
        ...(policyDecision?.alwaysAllowCandidate ? { alwaysAllowSuggestion: policyDecision.alwaysAllowCandidate } : {}),
        ...(policyDecision?.isHighRisk ? { isHighRisk: true } : {}),
        createdAt: now,
        expiresAt: now + 10 * 60_000,
      }
      this.pendingPermissions.set(code.toUpperCase(), approval)
      if (turn) {
        turn.status = 'approval'
        turn.updatedAt = now
        turn.runningSummary = `⏳ 等待确认: ${toolInfo.promptTitle}`.slice(0, 180)
      }
      this.onStateChange?.('permission', approval)
      return
    }

    // Politely decline unsupported reverse client requests (e.g. fs/terminal) so ACP never hangs
    try {
      this._sendRaw({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Client method not implemented by headless PocketAgents ACP bridge: ${method}`,
        },
      })
    } catch {
      // ignore
    }
  }

  _handleSessionUpdate(params = {}) {
    const sessionId = String(params.sessionId || '').trim()
    const update = params.update || {}
    if (!sessionId) return
    const turn = this.activeTurns.get(sessionId)
    if (!turn) return
    const now = Date.now()
    turn.updatedAt = now
    const kind = String(update.sessionUpdate || update.type || '').trim()
    if (kind === 'agent_message_chunk') {
      const chunk = extractAcpTextFromContent(update.content)
      if (chunk) {
        turn.text = `${turn.text || ''}${chunk}`.slice(-24_000)
        turn.runningSummary = turn.text.replace(/\s+/g, ' ').trim().slice(-160)
      }
    } else if (kind === 'agent_thought_chunk') {
      const chunk = extractAcpTextFromContent(update.content)
      if (chunk) {
        turn.thinking = `${turn.thinking || ''}${chunk}`.slice(-8000)
        if (!turn.text) {
          turn.runningSummary = `💭 正在思考: ${turn.thinking.replace(/\s+/g, ' ').trim().slice(-120)}`
        }
      }
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      const title = String(update.title || update.name || update.kind || '').trim()
      if (title) {
        turn.runningSummary = `🔧 正在执行: ${title}`.slice(0, 180)
      }
    } else if (kind === 'error' || update.error) {
      const errDetail = formatAcpRpcError(update.error || update)
      if (errDetail) {
        turn.streamError = errDetail
        turn.runningSummary = `⚠️ ${errDetail}`.slice(0, 180)
      }
    }
  }

  _getRecentStderrErrorHint(sinceMs = Date.now() - 8000) {
    for (let i = this.recentStderrLines.length - 1; i >= 0; i -= 1) {
      const item = this.recentStderrLines[i]
      if (!item || item.at < sinceMs) break
      if (/quota|exhausted|resource_exhausted|\b429\b|rate.?limit|overloaded|capacity|unauthenticated|unauthorized|\b401\b|\b403\b|forbidden|billing|credit|context.*length|token.*limit|\berror\b|\bfailed\b/i.test(item.text)) {
        return item.text
      }
    }
    return ''
  }

  _recordTurnError(rawId, rawErr, modelLabel = '') {
    const now = Date.now()
    let effectiveRaw = String(rawErr || '').replace(/\s+/g, ' ').trim()
    if (!effectiveRaw || GENERIC_ACP_ERROR_RE.test(effectiveRaw)) {
      const stderrHint = this._getRecentStderrErrorHint(now - 8000)
      if (stderrHint) {
        effectiveRaw = effectiveRaw && !stderrHint.toLowerCase().includes(effectiveRaw.toLowerCase())
          ? `${effectiveRaw}: ${stderrHint}`
          : stderrHint
      }
    }
    effectiveRaw = redactText(effectiveRaw || '执行中断').slice(0, 420)
    const cleanModel = String(modelLabel || '').trim()
    const text = formatAntigravityTurnErrorNotice(effectiveRaw, cleanModel)
    const entry = {
      sessionId: rawId,
      rawError: effectiveRaw,
      text,
      model: cleanModel,
      at: now,
    }
    this.recentTurnErrors.set(rawId, entry)
    for (const [k, v] of this.recentTurnErrors.entries()) {
      if (!v || now - v.at > 15 * 60_000) this.recentTurnErrors.delete(k)
    }
    while (this.recentTurnErrors.size > 60) {
      const oldest = this.recentTurnErrors.keys().next().value
      if (!oldest) break
      this.recentTurnErrors.delete(oldest)
    }
    this.logger?.warn?.(
      `[dsh-feishu] Antigravity ACP turn error (${String(rawId).slice(0, 8)}${cleanModel ? ` / ${cleanModel}` : ''}): ${effectiveRaw.slice(0, 320)}`,
    )
    return entry
  }

  clearTurnError(sessionId) {
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    if (rawId) this.recentTurnErrors.delete(rawId)
  }

  _captureModelsFromSessionResult(result) {
    const available = Array.isArray(result?.models?.availableModels)
      ? result.models.availableModels
      : []
    if (available.length === 0) return
    const models = []
    const seen = new Set()
    for (const item of available) {
      const rawId = String(item?.modelId || item?.id || '').trim()
      const label = String(item?.name || item?.label || rawId).trim()
      if (!rawId || seen.has(rawId)) continue
      seen.add(rawId)
      models.push({ value: rawId, label })
    }
    if (models.length > 0) {
      const cur = String(result?.models?.currentModelId || '').trim()
      const def = (cur && models.find(m => m.value === cur)) || models[0]
      this.liveModelCatalog = {
        defaultModel: def.value,
        defaultLabel: def.label,
        models,
        source: 'agy-acp',
      }
    }
  }

  async checkAuthAndSessions({ cwd = '', force = false } = {}) {
    const now = Date.now()
    if (!force && this.authenticated !== null && now - this.lastAuthCheckAt < 60_000) {
      return { ok: this.authenticated, authenticated: this.authenticated }
    }
    const started = await this.ensureStarted()
    if (!started) {
      return { ok: false, authenticated: false, error: this.lastError || 'ACP 启动失败' }
    }
    try {
      const res = await this._sendRequest('session/list', cwd ? { cwd } : {}, 10_000)
      this.authenticated = true
      this.lastAuthCheckAt = now
      const sessions = Array.isArray(res?.sessions) ? res.sessions : []
      return { ok: true, authenticated: true, sessionCount: sessions.length }
    } catch (err) {
      const errMsg = err?.message || 'ACP 会话检查失败'
      const needsLogin = /sign in|not logged in|auth|unauthenticated|oauth/i.test(errMsg)
      if (needsLogin) this.authenticated = false
      this.lastAuthCheckAt = now
      return { ok: false, authenticated: false, needsLogin, error: errMsg }
    }
  }

  async _buildPromptBlocks(text = '', imagePaths = []) {
    const blocks = []
    const cleanText = String(text || '').trim()
    if (cleanText) {
      blocks.push({ type: 'text', text: cleanText })
    }
    if (Array.isArray(imagePaths) && imagePaths.length > 0) {
      for (const imgPath of imagePaths.slice(0, 6)) {
        try {
          const st = await stat(imgPath)
          if (!st.isFile() || st.size > 12 * 1024 * 1024) continue
          const ext = extname(imgPath).toLowerCase()
          const mimeType = IMAGE_MIME_BY_EXT[ext]
          if (!mimeType) continue
          const data = (await readFile(imgPath)).toString('base64')
          blocks.push({ type: 'image', mimeType, data })
        } catch {
          // ignore unreadable attachment
        }
      }
    }
    return blocks
  }

  async _applySessionModel(sessionId, requestedModel = '') {
    const cleanModel = String(requestedModel || '').trim()
    if (!cleanModel) return
    const modelSlug = this.modelSlugResolver(cleanModel) || cleanModel
    try {
      await this._sendRequest('session/set_model', { sessionId, modelId: modelSlug }, 8000)
    } catch {
      // Fallback: try split `model` + `thought_level` config options if `session/set_model` rejected
      const effortMatch = modelSlug.match(/^(.+?)-(xhigh|high|medium|low)$/i)
      if (effortMatch) {
        try {
          await this._sendRequest(
            'session/set_config_option',
            { sessionId, configId: 'model', value: effortMatch[1] },
            6000,
          )
          await this._sendRequest(
            'session/set_config_option',
            { sessionId, configId: 'thought_level', value: effortMatch[2].toLowerCase() },
            6000,
          )
        } catch {
          // ignore best-effort effort config
        }
      }
    }
  }

  async sendPrompt({
    sessionId,
    text = '',
    cwd = '',
    model = '',
    modelLabel = '',
    imagePaths = [],
  } = {}) {
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    if (!rawId) return { ok: false, error: '无效的 Antigravity 会话 ID' }
    const promptBlocks = await this._buildPromptBlocks(text, imagePaths)
    if (promptBlocks.length === 0) return { ok: false, error: '发送内容不能为空' }

    const started = await this.ensureStarted()
    if (!started) {
      return { ok: false, error: this.lastError || 'agy ACP 服务未能启动' }
    }

    const effectiveCwd = String(cwd || this.home || process.cwd()).trim()
    const effectiveModelLabel = String(modelLabel || model || '').trim()
    this.recentTurnErrors.delete(rawId)
    const wasAlreadyLoaded = this.loadedSessions.has(rawId)
    if (!wasAlreadyLoaded) {
      try {
        const res = await this._sendRequest(
          'session/resume',
          { sessionId: rawId, cwd: effectiveCwd, mcpServers: [] },
          15_000,
        )
        this.authenticated = true
        this.loadedSessions.add(rawId)
        this._captureModelsFromSessionResult(res)
      } catch (err) {
        const msg = err?.message || '恢复会话失败'
        if (/sign in|not logged in|auth|unauthenticated/i.test(msg)) {
          this.authenticated = false
          return { ok: false, needsLogin: true, error: 'agy CLI 尚未登录，请先在电脑完成一次 Google 登录' }
        }
        return { ok: false, error: msg }
      }
    }

    if (model) {
      await this._applySessionModel(rawId, model)
    }

    const now = Date.now()
    const turnToken = `${now}-${Math.random().toString(36).slice(2, 8)}`
    this.activeTurns.set(rawId, {
      sessionId: rawId,
      turnToken,
      status: 'running',
      startedAt: now,
      updatedAt: now,
      text: '',
      thinking: '',
      streamError: '',
      runningSummary: '💭 正在通过官方 agy ACP 执行...',
      cwd: effectiveCwd,
      model,
      modelLabel: effectiveModelLabel,
    })

    // Keep the ACP session loaded across turns: Antigravity's `session/close` calls
    // ForceStopCascadeTree(kill_background_tasks=true), which kills dev servers, tunnels,
    // timers, and subagents right after a normal reply. Only explicit teardown paths like
    // `revert_to_step` (`releaseSession()`) should send `session/close`.
    const dispatchPrompt = async canRetryStaleSession => {
      try {
        const promptRes = await this._sendRequest('session/prompt', { sessionId: rawId, prompt: promptBlocks }, 30 * 60_000)
        const cur = this.activeTurns.get(rawId)
        const stopReason = String(promptRes?.stopReason || '').trim().toLowerCase()
        const explicitResError = promptRes?.error
          ? formatAcpRpcError(promptRes.error)
          : (stopReason === 'error' || stopReason === 'refusal')
            ? formatAcpRpcError(promptRes?.errorMessage || promptRes?.message || cur?.streamError || `ACP stopped (${stopReason})`)
            : (!cur?.text && cur?.streamError)
              ? cur.streamError
              : ''
        if (explicitResError) {
          const recorded = this._recordTurnError(rawId, explicitResError, effectiveModelLabel)
          if (cur && cur.turnToken === turnToken) {
            cur.status = 'error'
            cur.error = recorded.rawError
            cur.updatedAt = Date.now()
          }
          setTimeout(() => {
            const latest = this.activeTurns.get(rawId)
            if (latest && latest.turnToken === turnToken && latest.status === 'error') this.activeTurns.delete(rawId)
          }, 6000).unref?.()
          this.onStateChange?.('turn_error', { sessionId: rawId, error: recorded.rawError, text: recorded.text })
          return
        }
        this.recentTurnErrors.delete(rawId)
        if (cur && cur.turnToken === turnToken) {
          cur.status = 'done'
          cur.updatedAt = Date.now()
        }
        setTimeout(() => {
          const latest = this.activeTurns.get(rawId)
          if (latest && latest.turnToken === turnToken && latest.status === 'done') this.activeTurns.delete(rawId)
        }, 4000).unref?.()
        this.onStateChange?.('turn_done', { sessionId: rawId })
      } catch (err) {
        const errMsg = String(err?.message || '')
        const isSessionStale = /session.*(?:not found|not loaded|closed|expired|invalid)|unknown session/i.test(errMsg)
        if (isSessionStale) {
          // Drop stale client-side cache only (never send `session/close`)
          this.loadedSessions.delete(rawId)
          const latest = this.activeTurns.get(rawId)
          if (canRetryStaleSession && latest && latest.turnToken === turnToken && this.isAlive()) {
            try {
              const res = await this._sendRequest(
                'session/resume',
                { sessionId: rawId, cwd: effectiveCwd, mcpServers: [] },
                15_000,
              )
              this.authenticated = true
              this.loadedSessions.add(rawId)
              this._captureModelsFromSessionResult(res)
              if (model) await this._applySessionModel(rawId, model)
              return await dispatchPrompt(false)
            } catch (retryErr) {
              err = retryErr
            }
          }
        }
        const cur = this.activeTurns.get(rawId)
        const rawErrMsg = String(err?.message || cur?.streamError || '执行中断')
        const recorded = this._recordTurnError(rawId, rawErrMsg, effectiveModelLabel)
        if (cur && cur.turnToken === turnToken) {
          cur.status = 'error'
          cur.error = recorded.rawError
          cur.updatedAt = Date.now()
        }
        setTimeout(() => {
          const latest = this.activeTurns.get(rawId)
          if (latest && latest.turnToken === turnToken && latest.status === 'error') this.activeTurns.delete(rawId)
        }, 6000).unref?.()
        this.onStateChange?.('turn_error', { sessionId: rawId, error: recorded.rawError, text: recorded.text })
      }
    }

    // Dispatch `session/prompt` asynchronously (a full agent turn can run for minutes)
    void dispatchPrompt(wasAlreadyLoaded)

    return {
      ok: true,
      agentId: `agy-ide:${rawId}`,
      method: 'agy-acp',
      message: '📨 已通过官方 agy ACP 通道精准投递指令',
    }
  }

  async createSession({
    title = '',
    prompt = '',
    cwd = '',
    model = '',
    imagePaths = [],
    onSessionCreated = null,
  } = {}) {
    const started = await this.ensureStarted()
    if (!started) {
      return { ok: false, error: this.lastError || 'agy ACP 服务未能启动' }
    }
    const effectiveCwd = String(cwd || this.home || process.cwd()).trim()
    let newSessionId = ''
    try {
      const res = await this._sendRequest(
        'session/new',
        { cwd: effectiveCwd, mcpServers: [] },
        15_000,
      )
      this.authenticated = true
      newSessionId = String(res?.sessionId || '').trim()
      if (!newSessionId) {
        return { ok: false, error: 'ACP 未返回新会话 ID' }
      }
      this.loadedSessions.add(newSessionId)
      this._captureModelsFromSessionResult(res)
      try {
        onSessionCreated?.(`agy-ide:${newSessionId}`)
      } catch { }
    } catch (err) {
      const msg = err?.message || '创建新会话失败'
      if (/sign in|not logged in|auth|unauthenticated/i.test(msg)) {
        this.authenticated = false
        return { ok: false, needsLogin: true, error: 'agy CLI 尚未登录，请先在电脑完成一次 Google 登录' }
      }
      return { ok: false, error: msg }
    }

    if (model) {
      await this._applySessionModel(newSessionId, model)
    }

    const cleanPrompt = String(prompt || '').trim()
    if (cleanPrompt || (Array.isArray(imagePaths) && imagePaths.length > 0)) {
      const sendRes = await this.sendPrompt({
        sessionId: newSessionId,
        text: cleanPrompt,
        cwd: effectiveCwd,
        model: '',
        imagePaths,
      })
      if (!sendRes.ok) {
        return sendRes
      }
    }

    const effectiveTitle = String(title || '').trim() || (cleanPrompt ? cleanPrompt.slice(0, 36) : 'Antigravity 新对话')
    return {
      ok: true,
      agentId: `agy-ide:${newSessionId}`,
      title: effectiveTitle,
      method: 'agy-acp',
      message: `⚡ 已通过官方 agy ACP 创建新对话「${effectiveTitle}」`,
    }
  }

  isSessionRunning(sessionId) {
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    const turn = this.activeTurns.get(rawId)
    return Boolean(turn && (turn.status === 'running' || turn.status === 'approval'))
  }

  async cancelSession(sessionId) {
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    if (!rawId || !this.isAlive()) return { ok: false, error: '当前没有运行中的 ACP 会话' }
    this._sendNotification('session/cancel', { sessionId: rawId })
    const turn = this.activeTurns.get(rawId)
    if (turn) {
      turn.status = 'done'
      turn.updatedAt = Date.now()
    }
    // Reject any pending permission tied to this session
    for (const [code, perm] of this.pendingPermissions.entries()) {
      if (perm.rawSessionId === rawId) {
        this.pendingPermissions.delete(code)
        try {
          this._sendRaw({
            jsonrpc: '2.0',
            id: perm.rpcRequestId,
            result: { outcome: { outcome: 'cancelled' } },
          })
        } catch {
          // ignore
        }
      }
    }
    return {
      ok: true,
      method: 'agy-acp',
      message: '⏹️ 已通过官方 agy ACP 停止当前任务',
    }
  }

  async releaseSession(sessionId) {
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    if (!rawId) return
    const hadSession = this.loadedSessions.has(rawId) || this.activeTurns.has(rawId)
    this.loadedSessions.delete(rawId)
    this.activeTurns.delete(rawId)
    this.recentTurnErrors.delete(rawId)
    if (hadSession && this.isAlive()) {
      await this._sendRequest('session/close', { sessionId: rawId }, 1500).catch(() => {})
    }
  }

  hasPendingPermission(code = '', sessionId = '') {
    const upper = String(code || '').trim().toUpperCase()
    if (upper && this.pendingPermissions.has(upper)) return true
    const rawId = String(sessionId || '').replace(/^agy-ide:/, '').trim()
    if (rawId) {
      for (const perm of this.pendingPermissions.values()) {
        if (perm.rawSessionId === rawId) return true
      }
    }
    return false
  }

  resolvePermission({ code = '', sessionId = '', allow = true, optionIndex = 1 } = {}) {
    const upper = String(code || '').trim().toUpperCase()
    let perm = upper ? this.pendingPermissions.get(upper) : null
    if (!perm && sessionId) {
      const rawId = String(sessionId).replace(/^agy-ide:/, '').trim()
      for (const item of this.pendingPermissions.values()) {
        if (item.rawSessionId === rawId) {
          perm = item
          break
        }
      }
    }
    if (!perm) return { ok: false, error: '未找到对应的 ACP 待审批请求' }
    this.pendingPermissions.delete(perm.code.toUpperCase())

    const rawOptions = Array.isArray(perm.rawOptions) ? perm.rawOptions : []
    const nativeOptions = rawOptions.filter(o => !o?.isSyntheticAlways && o?.optionId !== SYNTHETIC_ALWAYS_OPTION_ID)
    let chosen = null
    let rememberedFamily = null
    const permPolicyCtx = this.resolvePolicyContext
      ? this.resolvePolicyContext(perm.agentId || `agy-ide:${perm.rawSessionId}`, this.activeTurns.get(perm.rawSessionId)?.cwd || '')
      : { isMember: false, disabled: false, policyStore: this.permissionPolicyStore, confinedWorkspaceRoot: '' }
    const activePermPolicyStore = permPolicyCtx?.policyStore || null
    if (!allow) {
      chosen = nativeOptions.find(o => /reject|deny/i.test(o.kind || o.optionId)) || null
    } else {
      const idx = Math.max(0, Number(optionIndex || 1) - 1)
      const picked = rawOptions[idx] || null
      if (picked && (picked.isSyntheticAlways || picked.optionId === SYNTHETIC_ALWAYS_OPTION_ID)) {
        if (picked.familyKey && activePermPolicyStore && !permPolicyCtx?.disabled) {
          const added = activePermPolicyStore.addConversationAlwaysAllow({
            harness: 'antigravity-ide',
            conversationId: perm.agentId || perm.rawSessionId,
            familyKey: picked.familyKey,
          })
          if (added?.ok) {
            rememberedFamily = picked.displayLabel || picked.familyKey
          }
        }
        chosen =
          nativeOptions.find(o => /allow_once|allow/i.test(o.kind || o.optionId) && !/reject|deny/i.test(o.kind || o.optionId))
          || nativeOptions[0]
          || null
      } else {
        chosen =
          (picked && !/reject|deny/i.test(picked.kind || picked.optionId) ? picked : null)
          || nativeOptions.find(o => /allow_once|allow/i.test(o.kind || o.optionId) && !/reject|deny/i.test(o.kind || o.optionId))
          || nativeOptions[0]
          || null
      }
    }

    const outcome = chosen
      ? { outcome: 'selected', optionId: chosen.optionId }
      : { outcome: 'cancelled' }

    try {
      this._sendRaw({
        jsonrpc: '2.0',
        id: perm.rpcRequestId,
        result: { outcome },
      })
    } catch (err) {
      return { ok: false, error: err?.message || '回传 ACP 审批结果失败' }
    }

    const turn = this.activeTurns.get(perm.rawSessionId)
    if (turn) {
      turn.status = allow ? 'running' : 'idle'
      turn.updatedAt = Date.now()
      turn.runningSummary = allow ? '🟢 已批准，正在继续执行...' : '🔴 已拒绝该操作'
    }
    return {
      ok: true,
      engine: 'agy-acp',
      code: perm.code,
      ...(rememberedFamily
        ? {
          decision: 'allowed-session-family',
          familyKey: rememberedFamily,
          ...(!permPolicyCtx?.isMember && activePermPolicyStore ? { permissionPolicy: activePermPolicyStore.getPublicSnapshot() } : {}),
        }
        : {}),
      message: !allow
        ? '🔴 [Antigravity ACP] 已远程拒绝执行'
        : rememberedFamily
          ? `✅ [Antigravity ACP] 已批准，本对话后续「${rememberedFamily}」同类命令将自动放行`
          : `✅ [Antigravity ACP] 已远程批准执行 (选项 ${optionIndex})`,
    }
  }

  getActiveOverlays() {
    const now = Date.now()
    const runningByRawId = new Map()
    for (const [rawId, turn] of this.activeTurns.entries()) {
      if (turn.status === 'running' || turn.status === 'approval') {
        runningByRawId.set(rawId, { ...turn })
      }
    }
    const approvals = [...this.pendingPermissions.values()].map(p => {
      const { rpcRequestId: _id, rawOptions: _opts, ...pub } = p
      return pub
    })
    const errorByRawId = new Map()
    for (const [rawId, errEntry] of this.recentTurnErrors.entries()) {
      if (!errEntry || now - errEntry.at > 15 * 60_000) {
        this.recentTurnErrors.delete(rawId)
        continue
      }
      errorByRawId.set(rawId, { ...errEntry })
    }
    return { runningByRawId, approvals, errorByRawId }
  }
}

const agyCliVersionCache = new Map()

/**
 * Compute live Antigravity integration status for this host so the mobile UI can clearly distinguish
 * full Connect-RPC / ACP mode vs desktop-only fallback mode (and offer 1-tap `agy` CLI installation).
 */
export async function detectAntigravityHostStatus({
  hasLiveRpc = false,
  hasAntigravitySessions = false,
  acpClient = null,
  installing = false,
  installError = '',
  home = homedir(),
  platform = process.platform,
  execImpl = execFileAsync,
  accessImpl = access,
} = {}) {
  const [desktopInfo, cliPath] = await Promise.all([
    detectAntigravityDesktopApp({ home, platform, accessImpl }),
    findOfficialAgyCliPath({ home, platform, execImpl, accessImpl }),
  ])
  const hasCli = Boolean(cliPath)
  const hasDesktopApp = Boolean(desktopInfo.installed || hasAntigravitySessions)
  let cliVersion = ''
  if (hasCli && typeof execImpl === 'function') {
    const isDefaultExec = execImpl === execFileAsync
    const cachedVer = isDefaultExec ? agyCliVersionCache.get(cliPath) : null
    if (cachedVer && Date.now() - cachedVer.at < 5 * 60_000) {
      cliVersion = cachedVer.version
    } else {
      try {
        const { stdout } = await execImpl(cliPath, ['--version'], { timeout: 3000, env: withCliEnv() })
        cliVersion = String(stdout || '').trim().split(/\r?\n/)[0]?.slice(0, 60) || ''
      } catch {
        // version check optional
      }
      if (isDefaultExec) {
        agyCliVersionCache.set(cliPath, { version: cliVersion, at: Date.now() })
      }
    }
  }

  // Never spawn a heavy background `agy acp` child process during passive status heartbeats;
  // use cached auth state from active ACP calls or explicit `installAntigravityCli` verification.
  const cliAuthenticated = acpClient ? acpClient.authenticated : null

  let mode = 'not-installed'
  if (hasLiveRpc) {
    mode = 'connect-rpc'
  } else if (hasCli && cliAuthenticated !== false) {
    mode = 'acp'
  } else if (hasCli && cliAuthenticated === false) {
    mode = 'acp-needs-login'
  } else if (hasDesktopApp) {
    mode = 'desktop-only'
  }

  return {
    mode,
    hasDesktopApp,
    hasLiveRpc: Boolean(hasLiveRpc),
    hasCli,
    cliPath,
    cliVersion,
    cliAuthenticated,
    needsCliInstall: Boolean(!hasLiveRpc && !hasCli && hasDesktopApp),
    needsCliLogin: Boolean(!hasLiveRpc && hasCli && cliAuthenticated === false),
    installing: Boolean(installing),
    installError: String(installError || '').slice(0, 200),
    updatedAt: Date.now(),
  }
}

/**
 * Trigger official Google Antigravity CLI (`agy`) installation on the host machine.
 * Uses strictly the official installer documented at https://antigravity.google/docs/getting-started.md.
 */
export async function detectMacSystemProxyEnv(execImpl = execFileAsync) {
  if (process.platform !== 'darwin' || typeof execImpl !== 'function') return {}
  if (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy) {
    return {}
  }
  try {
    const { stdout } = await execImpl('/usr/sbin/scutil', ['--proxy'], { timeout: 2500 })
    const txt = String(stdout || '')
    const httpsEnable = /HTTPSEnable\s*:\s*1/.test(txt)
    const httpsHost = txt.match(/HTTPSProxy\s*:\s*([^\s]+)/)?.[1] || ''
    const httpsPort = txt.match(/HTTPSPort\s*:\s*(\d+)/)?.[1] || ''
    if (httpsEnable && httpsHost && httpsPort) {
      const url = `http://${httpsHost}:${httpsPort}`
      return { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url }
    }
    const httpEnable = /HTTPEnable\s*:\s*1/.test(txt)
    const httpHost = txt.match(/HTTPProxy\s*:\s*([^\s]+)/)?.[1] || ''
    const httpPort = txt.match(/HTTPPort\s*:\s*(\d+)/)?.[1] || ''
    if (httpEnable && httpHost && httpPort) {
      const url = `http://${httpHost}:${httpPort}`
      return { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url }
    }
    const socksEnable = /SOCKSEnable\s*:\s*1/.test(txt)
    const socksHost = txt.match(/SOCKSProxy\s*:\s*([^\s]+)/)?.[1] || ''
    const socksPort = txt.match(/SOCKSPort\s*:\s*(\d+)/)?.[1] || ''
    if (socksEnable && socksHost && socksPort) {
      const url = `socks5h://${socksHost}:${socksPort}`
      return { ALL_PROXY: url, all_proxy: url, HTTPS_PROXY: url, https_proxy: url }
    }
  } catch {
    // system proxy optional
  }
  return {}
}

export async function installAntigravityCli({
  acpClient = null,
  home = homedir(),
  platform = process.platform,
  execImpl = execFileAsync,
  accessImpl = access,
  spawnImpl = spawn,
} = {}) {
  const proxyEnv = platform === 'darwin' ? await detectMacSystemProxyEnv(execImpl) : {}
  const env = withCliEnv(proxyEnv)
  try {
    if (platform === 'win32') {
      await execImpl(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm ${AGY_INSTALL_URL_WIN} | iex`],
        { timeout: 180_000, env },
      )
    } else {
      await execImpl(
        '/bin/bash',
        ['-lc', `curl -fsSL ${AGY_INSTALL_URL_UNIX} | bash`],
        { timeout: 180_000, env },
      )
    }
  } catch (err) {
    const detail = String(err?.stderr || err?.stdout || err?.message || '安装脚本执行失败').trim().slice(0, 220)
    return {
      ok: false,
      error: `安装官方 agy CLI 失败：${detail}`,
    }
  }

  const cliPath = await findOfficialAgyCliPath({ home, platform, execImpl, accessImpl })
  if (!cliPath) {
    return {
      ok: false,
      error: '安装脚本已结束，但未在 ~/.local/bin/agy 或 ~/.gemini/bin/agy 找到可执行文件，请检查网络或代理后重试',
    }
  }

  let cliVersion = ''
  try {
    const { stdout } = await execImpl(cliPath, ['--version'], { timeout: 4000, env })
    cliVersion = String(stdout || '').trim().split(/\r?\n/)[0]?.slice(0, 60) || ''
  } catch {
    // ignore
  }

  if (acpClient) {
    acpClient.cliPath = cliPath
    acpClient.authenticated = null
    acpClient.lastAuthCheckAt = 0
    const authRes = await acpClient.checkAuthAndSessions({ force: true })
    if (authRes.authenticated) {
      return {
        ok: true,
        mode: 'acp',
        cliPath,
        cliVersion,
        authenticated: true,
        needsLogin: false,
        message: `✅ 已安装官方 agy CLI${cliVersion ? ` (${cliVersion})` : ''}，并已自动连接 ACP 直连通道！`,
      }
    }
    // Installed cleanly, needs one-time Google OAuth login — launch login helper best-effort
    await triggerAntigravityCliLogin({ cliPath, platform, spawnImpl, execImpl, home, accessImpl }).catch(() => null)
    return {
      ok: true,
      mode: 'acp-needs-login',
      cliPath,
      cliVersion,
      authenticated: false,
      needsLogin: true,
      message: '✅ 官方 agy CLI 已安装完成！已在电脑端弹出 Google 登录授权窗口，点一次确认即可解锁完整遥控',
    }
  }

  return {
    ok: true,
    mode: 'acp',
    cliPath,
    cliVersion,
    authenticated: null,
    needsLogin: false,
    message: `✅ 已成功安装官方 agy CLI${cliVersion ? ` (${cliVersion})` : ''}`,
  }
}

/**
 * Trigger the official `agy acp --login` interactive OAuth flow on the host machine.
 */
export async function triggerAntigravityCliLogin({
  cliPath = '',
  home = homedir(),
  platform = process.platform,
  execImpl = execFileAsync,
  accessImpl = access,
  spawnImpl = spawn,
} = {}) {
  const bin = cliPath || await findOfficialAgyCliPath({ home, platform, execImpl, accessImpl })
  if (!bin) {
    return { ok: false, error: '当前电脑尚未安装 agy CLI，请先点击「一键安装」' }
  }
  try {
    if (platform === 'darwin') {
      // Open macOS Terminal cleanly running `agy acp --login` so OAuth URL & browser launch smoothly
      const escaped = bin.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      const script = `tell application "Terminal"
        activate
        do script "\\"${escaped}\\" acp --login --app-data-dir=antigravity"
      end tell`
      await execImpl('osascript', ['-e', script], { timeout: 6000, env: withCliEnv() })
    } else {
      const child = spawnImpl(bin, ['acp', '--login', '--app-data-dir=antigravity'], {
        detached: true,
        stdio: 'ignore',
        env: withCliEnv(),
      })
      child.unref?.()
    }
    return {
      ok: true,
      message: '🔑 已在电脑端打开官方 agy 登录授权流程，请在电脑浏览器确认 Google 登录',
    }
  } catch (err) {
    return {
      ok: false,
      error: `无法自动拉起登录窗口，请在电脑终端手动运行 agy acp --login（${err?.message || '未知错误'}）`,
    }
  }
}
