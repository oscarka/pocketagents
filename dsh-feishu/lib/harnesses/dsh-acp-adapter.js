import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { cleanForChat, redactText } from '../redact.js'
import {
  buildEnhancedApprovalOptions,
  SYNTHETIC_ALWAYS_OPTION_ID,
} from '../permission-policy.js'
import { syncDshWorkspaceStorage } from '../workspace-ops.js'
import {
  buildDshApprovalBridgeJs,
  buildDshUserQuestionBridgeJs,
  buildPlatformSpawnSpec,
  DSH_SAFE_PROFILE_PATCH_IDS,
  DshHeadlessRunner,
  findDshBinary,
  isDshSessionActivelyWriting,
  killProcessTree,
} from './dsh-headless-adapter.js'

export function writeJsonAtomicSyncResilient(targetFile, payload, { renameSyncImpl = renameSync } = {}) {
  const serialized = JSON.stringify(payload, null, 2)
  const tmpFile = `${targetFile}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  writeFileSync(tmpFile, serialized, { mode: 0o600 })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      renameSyncImpl(tmpFile, targetFile)
      return true
    } catch (err) {
      const transientLock = err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')
      if (!transientLock) {
        try { unlinkSync(tmpFile) } catch { }
        throw err
      }
      if (attempt < 4) {
        const endAt = Date.now() + 15 * (attempt + 1)
        while (Date.now() < endAt) { /* brief backoff for Windows reader lock */ }
      } else {
        writeFileSync(targetFile, serialized, { mode: 0o600 })
        try { unlinkSync(tmpFile) } catch { }
        return true
      }
    }
  }
  return true
}

const ACP_PROTOCOL_VERSION = 1

function isSafeDshSessionId(id = '') {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(String(id || ''))
}

function buildCleanDshAcpEnv(dshHome) {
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
  if (dshHome) {
    env.DSH_HOME = resolve(dshHome)
  }
  return env
}

export function parseDshModelOverride(raw = '') {
  const clean = String(raw || '').trim()
  if (!clean) return { provider: '', model: '', reasoningEffort: '' }
  const parts = clean.split('::')
  if (parts.length >= 2) {
    return {
      provider: String(parts[0] || '').trim(),
      model: String(parts[1] || '').trim(),
      reasoningEffort: String(parts[2] || '').trim(),
    }
  }
  return { provider: '', model: clean, reasoningEffort: '' }
}

/**
 * Build `~/.dsh/acp-remote-patch.yml` so `dsh --profile acp` inherits the user's
 * desktop/web provider & default model configuration (`llm-pi-ai`, `agent-default-model`,
 * `credentials`, `deepseek-account`, `web-search-deepseek`) without mounting any UI plugins.
 */
export function buildDshAcpPatchFile(dshHome) {
  const resolvedHome = resolve(dshHome || join(homedir(), '.dsh'))
  mkdirSync(resolvedHome, { recursive: true })
  const patchPath = join(resolvedHome, 'acp-remote-patch.yml')

  const extraBlocks = []
  let defaultProvider = ''
  let defaultModel = ''
  for (const profileName of ['desktop', 'web']) {
    const pFile = join(resolvedHome, 'profiles', profileName, 'cordis.patch.yml')
    try {
      if (!existsSync(pFile)) continue
      const raw = readFileSync(pFile, 'utf8')
      const blocks = raw.split(/\n(?=- (?:id|insert|delete|remove|update):\s*)/)
      for (const block of blocks) {
        const m = block.match(/^- id:\s*(\S+)/m)
        if (!m) continue
        const id = m[1].replace(/['"]/g, '')
        if (!DSH_SAFE_PROFILE_PATCH_IDS.has(id)) continue
        if (id === 'agent-default-model' && !defaultModel) {
          const provM = block.match(/^\s*provider:\s*(\S+)/m)
          const modM = block.match(/^\s*model:\s*(\S+)/m)
          if (provM) defaultProvider = provM[1].replace(/['"]/g, '')
          if (modM) defaultModel = modM[1].replace(/['"]/g, '')
        }
        extraBlocks.push(block.trim())
      }
      if (extraBlocks.length > 0) break
    } catch { }
  }

  const questionBridgeJs = buildDshUserQuestionBridgeJs('dsh-acp')
  const approvalFallbackJs = buildDshApprovalBridgeJs('dsh-acp', { onlyWhenCallIdMissing: true })
  const yamlLines = [
    '- id: credentials',
    '  disabled: false',
    '- id: authorization',
    '  disabled: false',
    '- id: deepseek-account',
    '  disabled: false',
    '  config:',
    `    desktopPlatform: ${process.platform}`,
    ...extraBlocks,
    '- id: approval',
    `  disabled: !!js ${JSON.stringify(approvalFallbackJs)}`,
    '- id: user-questions',
    `  disabled: !!js ${JSON.stringify(questionBridgeJs)}`,
    '- insert:',
    '    - id: tool-ask-user',
    '      name: "@deepseek-ai/dsh-tool-ask-user"',
    '      disabled: false',
    '      config:',
    '        mode: timed',
    '        timeout: -1',
  ]

  if (defaultProvider && defaultModel) {
    yamlLines.push(
      '- id: acp',
      '  config:',
      `    provider: ${JSON.stringify(defaultProvider)}`,
      `    model: ${JSON.stringify(defaultModel)}`,
    )
  }

  writeFileSync(patchPath, `${yamlLines.join('\n')}\n`, { mode: 0o600 })
  return patchPath
}

function extractTargetPathFromRawInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'object') return ''
  for (const key of ['file_path', 'filePath', 'target_path', 'targetPath', 'notebook_path', 'path', 'directory', 'dir']) {
    const val = rawInput[key]
    if (typeof val === 'string' && val.trim()) return val.trim().slice(0, 800)
  }
  return ''
}

function extractCommandFromRawInput(rawInput) {
  if (!rawInput) return ''
  if (typeof rawInput === 'string') return rawInput.trim().slice(0, 800)
  if (typeof rawInput === 'object') {
    const cmd = rawInput.command || rawInput.cmd || rawInput.script || rawInput.path || rawInput.file_path || ''
    if (typeof cmd === 'string' && cmd.trim()) return cmd.trim().slice(0, 800)
    try {
      return JSON.stringify(rawInput).slice(0, 600)
    } catch { }
  }
  return ''
}

function extractReasonFromRawInput(rawInput, fallback = '') {
  if (rawInput && typeof rawInput === 'object') {
    const justification =
      rawInput.justification || rawInput.reason || rawInput.description || rawInput.purpose || ''
    if (typeof justification === 'string' && justification.trim()) {
      return cleanForChat(justification.trim(), 400)
    }
    const cmd = extractCommandFromRawInput(rawInput)
    if (cmd) return cleanForChat(cmd, 400)
  }
  return cleanForChat(fallback || '请求执行权限', 400)
}

function formatAcpError(err) {
  if (!err) return 'unknown ACP error'
  if (typeof err === 'string') return err
  const dataMsg =
    err?.data && typeof err.data === 'object'
      ? err.data.message || err.data.details || ''
      : typeof err?.data === 'string'
        ? err.data
        : ''
  const base = err?.message || String(err)
  return dataMsg && !base.includes(dataMsg) ? `${base}: ${dataMsg}` : base
}

/**
 * Official DeepSeek Harness ACP (Agent Client Protocol) v1 stdio client.
 *
 * Replaces `dsh --profile headless` for phone-initiated & resumed DSH sessions so
 * escalated tool calls (`danger-full-access`, out-of-workspace writes, etc.) surface
 * natively via ACP `session/request_permission` and can be approved/rejected in 1 tap
 * from the mobile Web UI — zero computer-use, zero fake UI clicking.
 *
 * Falls back cleanly to `DshHeadlessRunner` when:
 * - Structured `questionReply` resume is requested (`ask_user_question` is outside ACP v1), or
 * - The local DSH version does not support `--profile acp`.
 */
export class DshAcpRunner {
  constructor({
    dshHome = '',
    binaryPath = '',
    spawnImpl = spawn,
    fallbackRunner = null,
    onTurnSettled = null,
    onApprovalRequested = null,
    onUpdate = null,
    idleCloseDelayMs = 1500,
    rpcTimeoutMs = 30_000,
    logger = null,
    permissionPolicyStore = null,
    resolvePolicyContext = null,
  } = {}) {
    this.dshHome = dshHome || join(homedir(), '.dsh')
    this.binaryPath = binaryPath || findDshBinary()
    this.spawnImpl = spawnImpl
    this.onTurnSettled = onTurnSettled
    this.onApprovalRequested = onApprovalRequested
    this.onUpdate = onUpdate
    this.idleCloseDelayMs = idleCloseDelayMs
    this.rpcTimeoutMs = rpcTimeoutMs
    this.logger = logger
    this.permissionPolicyStore = permissionPolicyStore || null
    this.resolvePolicyContext = typeof resolvePolicyContext === 'function' ? resolvePolicyContext : null

    this.fallbackRunner =
      fallbackRunner ||
      new DshHeadlessRunner({
        dshHome: this.dshHome,
        binaryPath: this.binaryPath,
        onTurnSettled,
        onApprovalRequested,
        permissionPolicyStore: this.permissionPolicyStore,
      })

    this.proc = null
    this.connectPromise = null
    this.nextRpcId = 1
    this.pendingRpc = new Map()
    this.stdoutLineBuf = ''
    this.stderrLineBuf = ''
    this.stderrBuf = ''

    this.loadedSessions = new Map()
    this.activeTurns = new Map()
    this.idleCloseTimers = new Map()
    this.toolCallsByKey = new Map()
    this.pendingApprovals = new Map()
  }

  isRunning(sessionId) {
    const id = String(sessionId || '')
    return this.activeTurns.has(id) || Boolean(this.fallbackRunner?.isRunning?.(id))
  }

  getPendingApprovals() {
    return [...this.pendingApprovals.values()].map(entry => ({ ...entry.approval }))
  }

  hasPendingApproval(code = '', agentId = '', callId = '') {
    return Boolean(this._findPendingApprovalEntry({ code, agentId, callId }))
  }

  _findPendingApprovalEntry({ code = '', agentId = '', callId = '' } = {}) {
    const cleanCode = String(code || '').trim().toUpperCase()
    if (cleanCode && this.pendingApprovals.has(cleanCode)) {
      return this.pendingApprovals.get(cleanCode)
    }
    for (const entry of this.pendingApprovals.values()) {
      if (callId && entry.callId === callId && (!agentId || entry.sessionId === agentId)) {
        return entry
      }
      if (!cleanCode && !callId && agentId && entry.sessionId === agentId) {
        return entry
      }
    }
    return null
  }

  _writeQuestionResponseSync(respEntry) {
    if (!this.dshHome || !respEntry) return false
    try {
      const resolvedHome = resolve(this.dshHome)
      mkdirSync(resolvedHome, { recursive: true })
      const respFile = join(resolvedHome, 'pending-interaction-responses.json')
      let existing = []
      try {
        const raw = JSON.parse(readFileSync(respFile, 'utf8'))
        const now = Date.now()
        existing = (Array.isArray(raw?.items) ? raw.items : []).filter(
          it => it && now - (it.at || 0) <= 120_000,
        )
      } catch { }
      const cleanCode = String(respEntry.code || '').trim().toUpperCase()
      const filtered = existing.filter(
        it =>
          !(cleanCode && String(it.code || '').toUpperCase() === cleanCode) &&
          !(respEntry.callId && it.callId === respEntry.callId && it.agentId === respEntry.agentId),
      )
      filtered.push({
        ...respEntry,
        code: cleanCode,
        at: Date.now(),
      })
      writeJsonAtomicSyncResilient(respFile, { updatedAt: Date.now(), items: filtered })
      return true
    } catch {
      return false
    }
  }

  _removePendingQuestionFromDiskSync({ code = '', callId = '', agentId = '' } = {}) {
    if (!this.dshHome) return
    try {
      const pendingFile = join(resolve(this.dshHome), 'pending-interactions.json')
      if (!existsSync(pendingFile)) return
      const raw = JSON.parse(readFileSync(pendingFile, 'utf8'))
      const existing = Array.isArray(raw?.items) ? raw.items : []
      const cleanCode = String(code || '').trim().toUpperCase()
      const filtered = existing.filter(it => {
        if (!it) return false
        if (cleanCode && String(it.code || '').toUpperCase() === cleanCode) return false
        if (callId && it.callId === callId && (!agentId || it.agentId === agentId)) return false
        return true
      })
      if (filtered.length !== existing.length) {
        writeJsonAtomicSyncResilient(pendingFile, { updatedAt: Date.now(), items: filtered })
      }
    } catch { }
  }

  _handleStderrLine(line) {
    const trimmed = String(line || '').trim()
    if (!trimmed) return
    if (trimmed.startsWith('[dsh-acp-approval]')) {
      try {
        const parsed = JSON.parse(trimmed.slice('[dsh-acp-approval]'.length))
        const code = String(parsed?.code || '').trim().toUpperCase()
        const sessionId = String(parsed?.agentId || '').trim()
        if (!code || !sessionId) return
        const sessMeta = this.loadedSessions.get(sessionId) || this.activeTurns.get(sessionId) || {}
        const cwd = parsed.cwd || sessMeta.cwd || ''
        const targetPath = String(
          parsed.targetPath || parsed.filePath || parsed.file_path || parsed.path || '',
        ).trim()
        const policyCtx = typeof this.resolvePolicyContext === 'function'
          ? this.resolvePolicyContext(sessionId, cwd)
          : null
        const activePolicyStore = policyCtx?.disabled
          ? null
          : (policyCtx?.policyStore || this.permissionPolicyStore)
        const policyDecision = activePolicyStore?.evaluateApproval?.({
          harness: 'dsh',
          conversationId: sessionId,
          kind: 'approval',
          toolName: parsed.toolName || 'tool',
          commandLine: parsed.commandLine || parsed.reason || '',
          targetPath,
          cwd,
        }) || null
        if (policyDecision?.hardDenied) {
          this._writeQuestionResponseSync({
            code,
            targetEngine: 'dsh-acp',
            callId: String(parsed.callId || ''),
            agentId: sessionId,
            toolName: parsed.toolName || 'tool',
            allow: false,
            decision: 'rejected',
            optionIndex: 0,
          })
          this._removePendingQuestionFromDiskSync({
            code,
            callId: String(parsed.callId || ''),
            agentId: sessionId,
          })
          return
        }
        if (policyDecision?.autoApprove) {
          const written = this._writeQuestionResponseSync({
            code,
            targetEngine: 'dsh-acp',
            callId: String(parsed.callId || ''),
            agentId: sessionId,
            toolName: parsed.toolName || 'tool',
            allow: true,
            decision: 'allowed-once',
            optionIndex: 1,
          })
          if (written) {
            this.permissionPolicyStore?.recordAutoApproval?.({
              harness: 'dsh',
              conversationId: sessionId,
              toolName: parsed.toolName || 'tool',
              commandLine: parsed.reason || parsed.toolName || 'tool',
              reason: policyDecision.autoReason,
              mode: policyDecision.effectiveMode,
            })
            this._removePendingQuestionFromDiskSync({
              code,
              callId: String(parsed.callId || ''),
              agentId: sessionId,
            })
            return
          }
        }
        const approval = {
          ...parsed,
          code,
          kind: 'approval',
          harness: 'dsh',
          engine: 'dsh-acp',
          ipcOnly: true,
          bridgeLive: true,
          agentId: sessionId,
          title: sessMeta.title || parsed.title || parsed.toolName || '等待你确认工具调用',
          project: parsed.project || (cwd ? basename(cwd) : 'dsh'),
          cwd,
        }
        this.pendingApprovals.set(code, {
          code,
          kind: 'approval',
          ipcOnly: true,
          sessionId,
          callId: String(parsed.callId || ''),
          approval,
        })
        try {
          this.onApprovalRequested?.(approval)
        } catch { }
      } catch { }
      return
    }
    if (trimmed.startsWith('[dsh-acp-approval-settled]')) {
      try {
        const parsed = JSON.parse(trimmed.slice('[dsh-acp-approval-settled]'.length))
        const code = String(parsed?.code || '').trim().toUpperCase()
        if (code) this.pendingApprovals.delete(code)
      } catch { }
      return
    }
    if (trimmed.startsWith('[dsh-acp-question]')) {
      try {
        const parsed = JSON.parse(trimmed.slice('[dsh-acp-question]'.length))
        const code = String(parsed?.code || '').trim().toUpperCase()
        const sessionId = String(parsed?.agentId || '').trim()
        if (!code || !sessionId) return
        const sessMeta = this.loadedSessions.get(sessionId) || this.activeTurns.get(sessionId) || {}
        const cwd = parsed.cwd || sessMeta.cwd || ''
        const approval = {
          ...parsed,
          code,
          kind: 'question',
          harness: 'dsh',
          engine: 'dsh-acp',
          bridgeLive: true,
          agentId: sessionId,
          title: sessMeta.title || parsed.title || parsed.toolName || '等待你做出选择',
          project: parsed.project || (cwd ? basename(cwd) : 'dsh'),
          cwd,
        }
        this.pendingApprovals.set(code, {
          code,
          kind: 'question',
          sessionId,
          callId: String(parsed.callId || ''),
          questions: Array.isArray(parsed.questions) ? parsed.questions : [],
          approval,
        })
        try {
          this.onApprovalRequested?.(approval)
        } catch { }
      } catch { }
      return
    }
    if (trimmed.startsWith('[dsh-acp-question-settled]')) {
      try {
        const parsed = JSON.parse(trimmed.slice('[dsh-acp-question-settled]'.length))
        const code = String(parsed?.code || '').trim().toUpperCase()
        if (code) this.pendingApprovals.delete(code)
      } catch { }
      return
    }
    this.stderrBuf = `${this.stderrBuf}${trimmed}\n`.slice(-2000)
  }

  resolveApproval({ code = '', allow = true, optionIndex = 1, answers = undefined, questions = undefined, agentId = '', callId = '' } = {}) {
    const entry = this._findPendingApprovalEntry({ code, agentId, callId })
    if (!entry) {
      return { ok: false, notFound: true, error: '未找到对应的 DSH ACP 待审批请求' }
    }
    if (entry.ipcOnly) {
      const decision = allow ? 'allowed-once' : 'rejected'
      const written = this._writeQuestionResponseSync({
        code: entry.code,
        targetEngine: 'dsh-acp',
        callId: entry.callId || callId || '',
        agentId: entry.sessionId || agentId || '',
        toolName: entry.approval?.toolName || 'tool',
        allow: Boolean(allow),
        decision,
        optionIndex,
      })
      if (!written) {
        return {
          ok: false,
          code: entry.code,
          error: '写入 DSH ACP 审批回复失败，请重试',
        }
      }
      this.pendingApprovals.delete(entry.code)
      this._removePendingQuestionFromDiskSync({
        code: entry.code,
        callId: entry.callId,
        agentId: entry.sessionId,
      })
      return {
        ok: true,
        code: entry.code,
        agentId: entry.sessionId,
        decision,
        engine: 'dsh-acp',
        message: allow ? '✅ 已通过 DSH ACP 批准执行' : '已拒绝该工具调用',
      }
    }
    if (entry.kind === 'question' || entry.approval?.kind === 'question') {
      const qList = Array.isArray(questions) && questions.length > 0
        ? questions
        : (Array.isArray(entry.questions) ? entry.questions : [])
      const written = this._writeQuestionResponseSync({
        code: entry.code,
        targetEngine: 'dsh-acp',
        callId: entry.callId || callId || '',
        agentId: entry.sessionId || agentId || '',
        toolName: entry.approval?.toolName || 'ask_user_question',
        allow: Boolean(allow),
        decision: allow ? 'answered' : 'rejected',
        optionIndex,
        ...(answers !== undefined ? { answers } : {}),
        ...(qList.length > 0 ? { questions: qList } : {}),
      })
      if (!written) {
        return {
          ok: false,
          code: entry.code,
          error: '写入 DSH ACP 选择回复失败，请重试',
        }
      }
      this.pendingApprovals.delete(entry.code)
      this._removePendingQuestionFromDiskSync({
        code: entry.code,
        callId: entry.callId,
        agentId: entry.sessionId,
      })
      return {
        ok: true,
        code: entry.code,
        agentId: entry.sessionId,
        decision: allow ? 'answered' : 'rejected',
        ...(Array.isArray(answers) ? { answers } : {}),
        engine: 'dsh-acp',
        message: allow ? '✅ 已提交选择并继续执行' : '已跳过该选择弹窗',
      }
    }
    this.pendingApprovals.delete(entry.code)
    const rawOpts = Array.isArray(entry.rawOptions) && entry.rawOptions.length > 0
      ? entry.rawOptions
      : (Array.isArray(entry.options) ? entry.options : [])
    const nativeOpts = rawOpts.filter(o => !o?.isSyntheticAlways && o?.optionId !== SYNTHETIC_ALWAYS_OPTION_ID)
    let rememberedFamily = null
    let chosen = null
    if (!allow) {
      chosen = nativeOpts.find(o => o?.kind === 'reject_once' || o?.optionId === 'reject-once' || /reject|deny/i.test(o?.kind || o?.optionId || ''))?.optionId || 'reject-once'
    } else {
      const idx = Math.max(0, Number(optionIndex || 1) - 1)
      const picked = rawOpts[idx] || null
      if (picked && (picked.isSyntheticAlways || picked.optionId === SYNTHETIC_ALWAYS_OPTION_ID)) {
        if (picked.familyKey && this.permissionPolicyStore) {
          const added = this.permissionPolicyStore.addConversationAlwaysAllow({
            harness: 'dsh',
            conversationId: entry.sessionId,
            familyKey: picked.familyKey,
          })
          if (added?.ok) rememberedFamily = picked.displayLabel || picked.familyKey
        }
        chosen = nativeOpts.find(o => o?.kind === 'allow_once' || o?.optionId === 'allow-once' || /allow/i.test(o?.kind || o?.optionId || ''))?.optionId || 'allow-once'
      } else {
        chosen = (picked && !/reject|deny/i.test(picked?.kind || picked?.optionId || '') ? picked.optionId : null)
          || nativeOpts.find(o => o?.kind === 'allow_once' || o?.optionId === 'allow-once')?.optionId
          || 'allow-once'
      }
    }
    const sent = this._sendMessage({
      jsonrpc: '2.0',
      id: entry.rpcId,
      result: {
        outcome: {
          outcome: 'selected',
          optionId: chosen,
        },
      },
    })
    if (!sent) {
      return {
        ok: false,
        code: entry.code,
        error: 'DSH ACP 连接已断开，无法回传审批结果',
      }
    }
    return {
      ok: true,
      code: entry.code,
      agentId: entry.sessionId,
      decision: allow ? (rememberedFamily ? 'allowed-session-family' : 'allowed-once') : 'rejected',
      ...(rememberedFamily
        ? {
          familyKey: rememberedFamily,
          ...(this.permissionPolicyStore ? { permissionPolicy: this.permissionPolicyStore.getPublicSnapshot() } : {}),
        }
        : {}),
      engine: 'dsh-acp',
      message: !allow
        ? '已拒绝该工具调用'
        : rememberedFamily
          ? `✅ 已通过 DSH ACP 批准，本对话后续「${rememberedFamily}」同类命令将自动放行`
          : '✅ 已通过 DSH ACP 批准执行',
    }
  }

  stop(sessionId) {
    const id = String(sessionId || '')
    if (this.fallbackRunner?.isRunning?.(id)) {
      return this.fallbackRunner.stop(id)
    }
    if (!this.activeTurns.has(id) && !this.loadedSessions.has(id)) {
      return { ok: false, error: '该 DSH 会话当前没有正在运行的后台进程' }
    }
    this._cancelPendingApprovalsForSession(id)
    this._sendMessage({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: id },
    })
    return {
      ok: true,
      agentId: id,
      engine: 'dsh-acp',
      message: `⏹ 已发送取消指令给 DSH 会话 (${id.slice(0, 14)})`,
    }
  }

  shutdown() {
    for (const timer of this.idleCloseTimers.values()) clearTimeout(timer)
    this.idleCloseTimers.clear()
    for (const entry of this.pendingApprovals.values()) {
      if (entry.kind === 'question' || entry.rpcId === undefined) {
        this._removePendingQuestionFromDiskSync({
          code: entry.code,
          callId: entry.callId,
          agentId: entry.sessionId,
        })
      } else {
        this._sendMessage({
          jsonrpc: '2.0',
          id: entry.rpcId,
          result: { outcome: { outcome: 'cancelled' } },
        })
      }
    }
    this.pendingApprovals.clear()
    for (const req of this.pendingRpc.values()) {
      if (req.timer) clearTimeout(req.timer)
      req.reject(new Error('DSH ACP runner shut down'))
    }
    this.pendingRpc.clear()
    this.activeTurns.clear()
    this.loadedSessions.clear()
    this.toolCallsByKey.clear()
    const proc = this.proc
    this.proc = null
    this.connectPromise = null
    if (proc) {
      try {
        proc.stdin?.end?.()
      } catch { }
      killProcessTree(proc)
    }
    try {
      this.fallbackRunner?.shutdown?.()
    } catch { }
  }

  _sendMessage(obj) {
    if (!this.proc || this.proc.killed || !this.proc.stdin || this.proc.stdin.destroyed) {
      return false
    }
    try {
      this.proc.stdin.write(`${JSON.stringify(obj)}\n`)
      return true
    } catch {
      return false
    }
  }

  _rpc(method, params, { timeoutMs = this.rpcTimeoutMs } = {}) {
    const id = this.nextRpcId++
    return new Promise((resolvePromise, rejectPromise) => {
      let timer = null
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pendingRpc.delete(id)
          rejectPromise(new Error(`DSH ACP ${method} timed out after ${timeoutMs}ms`))
        }, timeoutMs)
        timer.unref?.()
      }
      this.pendingRpc.set(id, {
        method,
        resolve: resolvePromise,
        reject: rejectPromise,
        timer,
      })
      const ok = this._sendMessage({
        jsonrpc: '2.0',
        id,
        method,
        params,
      })
      if (!ok) {
        if (timer) clearTimeout(timer)
        this.pendingRpc.delete(id)
        rejectPromise(new Error(`DSH ACP stdin unavailable for ${method}`))
      }
    })
  }

  _cancelPendingApprovalsForSession(sessionId) {
    for (const [code, entry] of this.pendingApprovals.entries()) {
      if (entry.sessionId !== sessionId) continue
      this.pendingApprovals.delete(code)
      if (entry.kind === 'question' || entry.rpcId === undefined) {
        this._removePendingQuestionFromDiskSync({
          code: entry.code,
          callId: entry.callId,
          agentId: entry.sessionId,
        })
      } else {
        this._sendMessage({
          jsonrpc: '2.0',
          id: entry.rpcId,
          result: { outcome: { outcome: 'cancelled' } },
        })
      }
    }
  }

  _handleIncomingLine(line) {
    const trimmed = String(line || '').trim()
    if (!trimmed || !trimmed.startsWith('{')) return
    let msg
    try {
      msg = JSON.parse(trimmed)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    // 1. JSON-RPC response to one of our requests
    if (msg.id !== undefined && msg.method === undefined) {
      const pending = this.pendingRpc.get(msg.id)
      if (!pending) return
      this.pendingRpc.delete(msg.id)
      if (pending.timer) clearTimeout(pending.timer)
      if (msg.error) {
        pending.reject(new Error(formatAcpError(msg.error)))
      } else {
        pending.resolve(msg.result)
      }
      return
    }

    // 2. Server -> Client notification (`session/update`)
    if (msg.method === 'session/update' && msg.id === undefined) {
      const sessionId = String(msg.params?.sessionId || '')
      const update = msg.params?.update
      if (sessionId && update && typeof update === 'object') {
        if (update.sessionUpdate === 'tool_call' && update.toolCallId) {
          const key = `${sessionId}:${update.toolCallId}`
          this.toolCallsByKey.set(key, {
            toolName: String(update.title || 'tool'),
            rawInput: update.rawInput,
            commandLine: extractCommandFromRawInput(update.rawInput),
            targetPath: extractTargetPathFromRawInput(update.rawInput),
            reason: extractReasonFromRawInput(update.rawInput, update.title),
          })
          while (this.toolCallsByKey.size > 200) {
            const oldest = this.toolCallsByKey.keys().next().value
            if (!oldest) break
            this.toolCallsByKey.delete(oldest)
          }
        }
        try {
          this.onUpdate?.(sessionId, update)
        } catch { }
      }
      return
    }

    // 3. Server -> Client request (`session/request_permission`)
    if (msg.method === 'session/request_permission' && msg.id !== undefined) {
      const sessionId = String(msg.params?.sessionId || '')
      const callId = String(msg.params?.toolCall?.toolCallId || `call-${msg.id}`)
      const options = Array.isArray(msg.params?.options) ? msg.params.options : []
      const toolInfo = this.toolCallsByKey.get(`${sessionId}:${callId}`) || null
      const sessMeta = this.loadedSessions.get(sessionId) || this.activeTurns.get(sessionId) || {}

      const cleanSid = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'SESS'
      const cleanCid = callId.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || String(msg.id)
      const code = `DSHACP-${cleanSid}-${cleanCid}`
      const rawInput = msg.params?.toolCall?.rawInput || null
      const toolName = toolInfo?.toolName || String(msg.params?.toolCall?.title || msg.params?.toolCall?.kind || 'tool')
      const commandLine =
        toolInfo?.commandLine ||
        (rawInput && typeof rawInput === 'object' ? String(rawInput.command || rawInput.cmd || rawInput.commandLine || '') : '')
      const targetPath = toolInfo?.targetPath || extractTargetPathFromRawInput(rawInput)
      const reason = toolInfo?.reason || commandLine || '请求执行越权工具操作'
      const cwd = sessMeta.cwd || ''
      const project = cwd ? basename(cwd) : 'dsh'

      const policyCtx = typeof this.resolvePolicyContext === 'function'
        ? this.resolvePolicyContext(sessionId, cwd)
        : null
      const activePolicyStore = policyCtx?.disabled
        ? null
        : (policyCtx?.policyStore || this.permissionPolicyStore)
      const policyDecision = activePolicyStore?.evaluateApproval?.({
        harness: 'dsh',
        conversationId: sessionId,
        kind: 'approval',
        toolName,
        commandLine,
        targetPath,
        cwd,
      }) || null

      if (policyDecision?.hardDenied) {
        const rejectOptId =
          options.find(o => o?.kind === 'reject_once' || o?.optionId === 'reject-once' || /reject|deny/i.test(o?.kind || o?.optionId || ''))?.optionId
          || 'reject-once'
        this._sendMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: { outcome: { outcome: 'selected', optionId: rejectOptId } },
        })
        return
      }

      if (policyDecision?.autoApprove) {
        const allowOptId =
          options.find(o => o?.kind === 'allow_once' || o?.optionId === 'allow-once' || /allow/i.test(o?.kind || o?.optionId || ''))?.optionId
          || 'allow-once'
        const sent = this._sendMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: { outcome: { outcome: 'selected', optionId: allowOptId } },
        })
        if (sent) {
          this.permissionPolicyStore?.recordAutoApproval?.({
            harness: 'dsh',
            conversationId: sessionId,
            toolName,
            commandLine: commandLine || reason,
            reason: policyDecision.autoReason,
            mode: policyDecision.effectiveMode,
          })
          this.logger?.log?.(
            `[dsh-feishu] ⚡ Auto-approved DSH ACP (${policyDecision.autoReason}/${policyDecision.effectiveMode}): ${String(commandLine || toolName).slice(0, 120)}`,
          )
          return
        }
      }

      const baseOpts = options.length > 0
        ? options.map((o, idx) => ({
          index: idx + 1,
          optionId: String(o?.optionId || o?.id || `opt_${idx + 1}`),
          kind: String(o?.kind || '').trim(),
          label: String(o?.name || o?.label || o?.optionId || (o?.kind === 'allow_once' ? '允许本次执行' : '拒绝')).trim(),
        }))
        : [
          { index: 1, optionId: 'allow-once', kind: 'allow_once', label: '允许本次执行' },
          { index: 2, optionId: 'reject-once', kind: 'reject_once', label: '拒绝' },
        ]
      const filteredBaseOpts = policyDecision?.isHighRisk
        ? baseOpts.filter(o => !/always/i.test(o.kind || o.optionId || o.label))
        : baseOpts
      const enhanced = buildEnhancedApprovalOptions(
        filteredBaseOpts.length > 0 ? filteredBaseOpts : baseOpts,
        policyDecision?.alwaysAllowCandidate || null,
      )

      const approval = {
        code,
        kind: 'approval',
        harness: 'dsh',
        engine: 'dsh-acp',
        bridgeLive: true,
        agentId: sessionId,
        callId,
        toolName,
        commandLine,
        title: sessMeta.title || toolName,
        project,
        cwd,
        promptTitle: `等待你确认工具调用：${toolName}`,
        reason,
        options: enhanced.displayOptions,
        ...(policyDecision?.alwaysAllowCandidate ? { alwaysAllowSuggestion: policyDecision.alwaysAllowCandidate } : {}),
        ...(policyDecision?.isHighRisk ? { isHighRisk: true } : {}),
        createdAt: Date.now(),
      }
      this.pendingApprovals.set(code, {
        code,
        rpcId: msg.id,
        sessionId,
        callId,
        options,
        rawOptions: enhanced.rawOptions,
        approval,
      })
      try {
        this.onApprovalRequested?.(approval)
      } catch { }
      return
    }

    // 4. Unknown server->client JSON-RPC request: reply method not found so server never hangs
    if (msg.method && msg.id !== undefined) {
      this._sendMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      })
    }
  }

  async ensureConnected() {
    if (this.proc && !this.proc.killed && this.connectPromise) {
      return await this.connectPromise
    }
    const bin = this.binaryPath || findDshBinary()
    if (!bin) {
      throw new Error('本机未找到 DeepSeek Harness CLI，请先安装或打开 DeepSeek Harness 桌面端')
    }
    const patchFile = buildDshAcpPatchFile(this.dshHome)
    this.stderrBuf = ''
    this.stderrLineBuf = ''
    this.stdoutLineBuf = ''

    const spawnSpec = buildPlatformSpawnSpec(bin, ['--profile', 'acp', '--patch', patchFile])
    const proc = this.spawnImpl(spawnSpec.command, spawnSpec.args, {
      cwd: process.cwd(),
      env: buildCleanDshAcpEnv(this.dshHome),
      stdio: ['pipe', 'pipe', 'pipe'],
      ...spawnSpec.spawnOptions,
    })
    this.proc = proc

    proc.stdout?.setEncoding?.('utf8')
    proc.stdout?.on('data', chunk => {
      this.stdoutLineBuf += String(chunk)
      let nlIdx
      while ((nlIdx = this.stdoutLineBuf.indexOf('\n')) !== -1) {
        const line = this.stdoutLineBuf.slice(0, nlIdx)
        this.stdoutLineBuf = this.stdoutLineBuf.slice(nlIdx + 1)
        this._handleIncomingLine(line)
      }
    })

    proc.stderr?.setEncoding?.('utf8')
    proc.stderr?.on('data', chunk => {
      this.stderrLineBuf += String(chunk)
      let nlIdx
      while ((nlIdx = this.stderrLineBuf.indexOf('\n')) !== -1) {
        const line = this.stderrLineBuf.slice(0, nlIdx)
        this.stderrLineBuf = this.stderrLineBuf.slice(nlIdx + 1)
        this._handleStderrLine(line)
      }
    })
    proc.stderr?.on('end', () => {
      if (this.stderrLineBuf) {
        this._handleStderrLine(this.stderrLineBuf)
        this.stderrLineBuf = ''
      }
    })

    const handleTermination = (exitCode, err) => {
      if (this.proc !== proc) return
      if (this.stderrLineBuf) {
        this._handleStderrLine(this.stderrLineBuf)
        this.stderrLineBuf = ''
      }
      this.proc = null
      this.connectPromise = null
      const safeErr = redactText(err?.message || this.stderrBuf || `ACP process exited (${exitCode ?? 'unknown'})`)
      for (const req of this.pendingRpc.values()) {
        if (req.timer) clearTimeout(req.timer)
        req.reject(new Error(safeErr))
      }
      this.pendingRpc.clear()
      for (const entry of this.pendingApprovals.values()) {
        if (entry?.kind === 'question' || entry?.rpcId === undefined) {
          this._removePendingQuestionFromDiskSync({
            code: entry.code,
            callId: entry.callId,
            agentId: entry.sessionId,
          })
        }
      }
      this.pendingApprovals.clear()
      const interruptedTurns = [...this.activeTurns.keys()]
      this.activeTurns.clear()
      this.loadedSessions.clear()
      for (const timer of this.idleCloseTimers.values()) clearTimeout(timer)
      this.idleCloseTimers.clear()
      for (const sid of interruptedTurns) {
        try {
          this.onTurnSettled?.(sid, exitCode || 1, safeErr)
        } catch { }
      }
    }

    proc.on('error', err => handleTermination(1, err))
    proc.on('exit', code => handleTermination(code, null))

    this.connectPromise = (async () => {
      const initRes = await this._rpc(
        'initialize',
        {
          protocolVersion: ACP_PROTOCOL_VERSION,
          clientInfo: { name: 'pocketagents', version: '1.0.1' },
          clientCapabilities: {},
        },
        { timeoutMs: Math.min(this.rpcTimeoutMs, 20_000) },
      )
      return initRes
    })()

    try {
      return await this.connectPromise
    } catch (err) {
      this.shutdown()
      throw err
    }
  }

  _scheduleIdleClose(sessionId) {
    const existing = this.idleCloseTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    if (this.idleCloseDelayMs <= 0) return
    const timer = setTimeout(() => {
      this.idleCloseTimers.delete(sessionId)
      if (this.activeTurns.has(sessionId) || !this.loadedSessions.has(sessionId)) return
      this.loadedSessions.delete(sessionId)
      void this._rpc('session/close', { sessionId }, { timeoutMs: 8000 }).catch(() => { })
    }, this.idleCloseDelayMs)
    timer.unref?.()
    this.idleCloseTimers.set(sessionId, timer)
  }

  async _applyModelConfig(sessionId, rawModel, initialConfigOptions = []) {
    const parsed = parseDshModelOverride(rawModel)
    if (!parsed.model) return
    let configOptions = Array.isArray(initialConfigOptions) ? initialConfigOptions : []
    let targetProvider = parsed.provider
    if (!targetProvider) {
      const modelOpt = configOptions.find(o => o?.id === 'model')
      for (const grp of modelOpt?.options || []) {
        const hit = (grp?.options || []).find(opt => {
          try {
            const arr = JSON.parse(opt.value)
            return Array.isArray(arr) && arr[1] === parsed.model
          } catch {
            return false
          }
        })
        if (hit) {
          try {
            targetProvider = JSON.parse(hit.value)[0]
          } catch { }
          break
        }
      }
    }
    if (targetProvider) {
      const modelVal = JSON.stringify([targetProvider, parsed.model])
      const res = await this._rpc(
        'session/set_config_option',
        { sessionId, configId: 'model', value: modelVal },
        { timeoutMs: 15_000 },
      )
      if (Array.isArray(res?.configOptions) && res.configOptions.length > 0) {
        configOptions = res.configOptions
      }
    }
    if (parsed.reasoningEffort) {
      const hasEffort = configOptions.some(
        o =>
          o?.id === 'reasoning_effort' &&
          Array.isArray(o.options) &&
          o.options.some(opt => String(opt?.value || '') === parsed.reasoningEffort),
      )
      if (hasEffort) {
        await this._rpc(
          'session/set_config_option',
          { sessionId, configId: 'reasoning_effort', value: parsed.reasoningEffort },
          { timeoutMs: 15_000 },
        )
      }
    }
  }

  _checkDiskSessionNotBusyAndCleanStaleLock(sessionId) {
    try {
      const sessRoot = resolve(this.dshHome, 'sessions')
      if (!existsSync(sessRoot)) return { busy: false }
      for (const proj of readdirSync(sessRoot)) {
        const projDir = resolve(sessRoot, proj)
        if (!projDir.startsWith(`${sessRoot}${sep}`)) continue
        const sessDir = resolve(projDir, sessionId)
        if (!sessDir.startsWith(`${projDir}${sep}`)) continue
        if (!existsSync(sessDir)) continue
        if (isDshSessionActivelyWriting(sessDir)) {
          return { busy: true }
        }
        const lockCandidate = join(sessDir, 'session.lock')
        if (existsSync(lockCandidate)) {
          try {
            unlinkSync(lockCandidate)
          } catch { }
        }
      }
    } catch { }
    return { busy: false }
  }

  async runTurn({
    sessionId = '',
    text = '',
    cwd = '',
    isNew = false,
    title = '',
    model = '',
    desktopBusy = false,
    questionReply = null,
  } = {}) {
    const cleanText = String(text || '').trim()
    // Structured ask_user_question replies require user-question-reply source injection (outside ACP v1)
    if (questionReply && typeof questionReply === 'object') {
      return await this.fallbackRunner.runTurn({
        sessionId,
        text: cleanText,
        cwd,
        isNew,
        title,
        model,
        desktopBusy,
        questionReply,
      })
    }
    if (!isNew && !cleanText) {
      return { ok: false, error: '发送内容不能为空' }
    }
    const requestedId = String(sessionId || '').trim()
    if (!isNew && requestedId && !isSafeDshSessionId(requestedId)) {
      return { ok: false, error: '无效的 DSH 会话 ID' }
    }
    if (!isNew && requestedId && this.isRunning(requestedId)) {
      return {
        ok: false,
        busy: true,
        error: '该 DSH 会话正在后台执行上一条指令，请等待完成或点击停止后再发',
      }
    }
    if (desktopBusy) {
      return {
        ok: false,
        busy: true,
        error: '该 DSH 会话当前正在电脑桌面端运行中，请等待当前回合完成后再从手机发送',
      }
    }

    const targetCwd = resolve(cwd && existsSync(cwd) ? cwd : process.cwd())
    if (!isNew && requestedId && !this.loadedSessions.has(requestedId)) {
      const diskCheck = this._checkDiskSessionNotBusyAndCleanStaleLock(requestedId)
      if (diskCheck.busy) {
        return {
          ok: false,
          busy: true,
          error: '该 DSH 会话当前正在电脑桌面端运行中，请等待当前回合完成后再从手机发送',
        }
      }
    }

    try {
      await this.ensureConnected()
    } catch (initErr) {
      this.logger?.warn?.(
        `[dsh-feishu] DSH ACP init failed, falling back to headless runner: ${initErr?.message || initErr}`,
      )
      return await this.fallbackRunner.runTurn({
        sessionId,
        text: cleanText,
        cwd: targetCwd,
        isNew,
        title,
        model,
        desktopBusy,
      })
    }

    let activeSessionId = requestedId
    let configOptions = []
    try {
      if (isNew || !activeSessionId) {
        const created = await this._rpc('session/new', { cwd: targetCwd, mcpServers: [] })
        activeSessionId = String(created?.sessionId || '').trim()
        if (!activeSessionId) throw new Error('DSH ACP session/new returned empty sessionId')
        configOptions = Array.isArray(created?.configOptions) ? created.configOptions : []
        this.loadedSessions.set(activeSessionId, {
          cwd: targetCwd,
          title: title || cleanText.slice(0, 36) || activeSessionId,
          configOptions,
        })
        void syncDshWorkspaceStorage(this.dshHome, [
          { id: activeSessionId, cwd: targetCwd, lastActivity: Date.now() },
        ]).catch(() => { })
      } else {
        const closeTimer = this.idleCloseTimers.get(activeSessionId)
        if (closeTimer) {
          clearTimeout(closeTimer)
          this.idleCloseTimers.delete(activeSessionId)
        }
        if (!this.loadedSessions.has(activeSessionId)) {
          const resumed = await this._rpc('session/resume', {
            sessionId: activeSessionId,
            cwd: targetCwd,
            mcpServers: [],
          })
          configOptions = Array.isArray(resumed?.configOptions) ? resumed.configOptions : []
          this.loadedSessions.set(activeSessionId, {
            cwd: targetCwd,
            title: title || cleanText.slice(0, 36) || activeSessionId,
            configOptions,
          })
        } else {
          configOptions = this.loadedSessions.get(activeSessionId)?.configOptions || []
        }
      }

      if (model) {
        try {
          await this._applyModelConfig(activeSessionId, model, configOptions)
        } catch (modelErr) {
          this.logger?.warn?.(
            `[dsh-feishu] DSH ACP model select (${model}) failed: ${modelErr?.message || modelErr}`,
          )
        }
      }
    } catch (sessErr) {
      const errMsg = redactText(sessErr?.message || String(sessErr))
      if (errMsg.includes('SessionAlreadyOwnedError') || errMsg.includes('active write handle')) {
        return {
          ok: false,
          busy: true,
          error: '该会话当前已在 DeepSeek Harness 桌面端运行或占用，请等待桌面端完成后再试',
        }
      }
      this.logger?.warn?.(`[dsh-feishu] DSH ACP session setup failed, falling back to headless: ${errMsg}`)
      return await this.fallbackRunner.runTurn({
        sessionId,
        text: cleanText,
        cwd: targetCwd,
        isNew,
        title,
        model,
        desktopBusy,
      })
    }

    if (!cleanText) {
      this._scheduleIdleClose(activeSessionId)
      return {
        ok: true,
        agentId: activeSessionId,
        engine: 'dsh-acp',
        title: title || activeSessionId,
        cwd: targetCwd,
        message: `🚀 已创建 DSH 新会话「${(title || activeSessionId).slice(0, 28)}」`,
      }
    }

    const turnMeta = {
      sessionId: activeSessionId,
      cwd: targetCwd,
      title: title || cleanText.slice(0, 36) || activeSessionId,
      startedAt: Date.now(),
    }
    this.activeTurns.set(activeSessionId, turnMeta)

    // Dispatch `session/prompt` asynchronously (timeoutMs=0 because real agent turns can run minutes
    // and pause on `session/request_permission` waiting for mobile approval).
    const promptPromise = this._rpc(
      'session/prompt',
      {
        sessionId: activeSessionId,
        prompt: [{ type: 'text', text: cleanText }],
      },
      { timeoutMs: 0 },
    )

    void promptPromise
      .then(() => {
        this.activeTurns.delete(activeSessionId)
        this._cancelPendingApprovalsForSession(activeSessionId)
        void syncDshWorkspaceStorage(this.dshHome, [
          { id: activeSessionId, cwd: targetCwd, lastActivity: Date.now() },
        ]).catch(() => { })
        this._scheduleIdleClose(activeSessionId)
        try {
          this.onTurnSettled?.(activeSessionId, 0, '')
        } catch { }
      })
      .catch(err => {
        this.activeTurns.delete(activeSessionId)
        this._cancelPendingApprovalsForSession(activeSessionId)
        this._scheduleIdleClose(activeSessionId)
        const safeErr = redactText(err?.message || String(err))
        try {
          this.onTurnSettled?.(activeSessionId, 1, safeErr)
        } catch { }
      })

    return {
      ok: true,
      agentId: activeSessionId,
      engine: 'dsh-acp',
      title: turnMeta.title,
      cwd: targetCwd,
      message: isNew
        ? `🚀 已通过 DSH ACP 启动新会话「${turnMeta.title.slice(0, 28)}」，支持手机原生审批...`
        : `🚀 已通过 DSH ACP 唤醒会话并注入指令，正在后台执行...`,
    }
  }
}
