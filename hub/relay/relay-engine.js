/**
 * PocketAgents Native Multi-Host Relay Orchestrator Engine.
 * Zero external servers, zero extra ports, Node 18/20/22 compatible.
 * Directly hooks into HubCore heartbeats, task completions, command queues, and push alerts.
 */
import path from 'node:path'
import { ONLINE_TTL_MS } from '../core/constants.js'
import { detectQuotaOrAuthFailureText, extractRelayBlock } from './protocol-parser.js'
import {
  buildBuilderPrompt,
  buildProtocolHealPrompt,
  buildScopingPrompt,
  buildStreamCrashResumePrompt,
  buildVerifierPrompt,
} from './relay-prompts.js'
import {
  AUTO_SETTLE_AFTER_MS,
  NativeRelayStore,
  RELAY_STATUS,
  RelayGuardError,
  sanitizeSlug,
} from './relay-store.js'
import { evaluateRelayTrafficLight } from './relay-secretary.js'

const TURN_TIMEOUT_MS = 8 * 60 * 1000 // 8 minutes genuine inactivity stall watchdog (when zero session progress)
const STREAM_ERR_GRACE_MS = 30 * 1000 // 30s grace when idle on upstream stream error before fast-pausing
const RUNNING_STREAM_ERR_FREEZE_MS = 90 * 1000 // 90s frozen-with-zero-progress threshold when status is still running (allows Antigravity built-in attempt 1/2 retries!)
const IDLE_NO_HANDOFF_GRACE_MS = 45 * 1000 // 45s grace after running->idle without handoff block before hydrating/checking
const CATCHUP_SETTLE_MS = 20 * 1000 // 20s settle window after dispatch so stale idle heartbeats never re-fire
const ACTIVITY_PERSIST_INTERVAL_MS = 30 * 1000 // throttle persisting live running progress into relay.lastActivityAt
const GIT_CHECK_CACHE_TTL_MS = 15 * 1000
const DISPATCH_DEDUP_WINDOW_MS = 3000 // Block accidental 1s double-dispatch races (e.g. extend + intervene)
const MAX_PROTOCOL_SELF_HEALS_PER_TURN = 1 // Max free 0-round missing-block reminders per turn
const MAX_STREAM_CRASH_AUTO_RESUMES_PER_TURN = 2 // Max free auto-resumes after EOF/stream idle crash
const STREAM_CRASH_AUTO_RESUME_DELAY_MS = 30 * 1000 // 30s cooldown before auto-nudging crashed stream
const CONTEXT_RESET_AFTER_BUILDER_TURNS = 4 // Auto-spawn fresh clean Builder session on post-approval new wave after N turns
const MAX_FORWARDED_SCREENSHOTS = 3
const MAX_FORWARDED_SCREENSHOT_BYTES = 2 * 1024 * 1024

function extractMergeCommitSha(text = '', prevCommitSha = '') {
  const raw = String(text || '')
  if (!raw) return ''
  const prev = String(prevCommitSha || '').trim().toLowerCase()
  const labeled = /(?:最终合并\s*commit|合并\s*commit|merge\s+commit|commit(?:\s+sha)?|sha)\s*[：:=]?\s*`?([0-9a-f]{7,12})`?/i.exec(raw)
  if (labeled && labeled[1] && !/^\d+$/.test(labeled[1])) {
    return labeled[1]
  }
  const backticked = [...raw.matchAll(/`([0-9a-f]{7,12})`/gi)]
    .map(m => m[1])
    .filter(h => !/^\d+$/.test(h))
  const fresh = backticked.find(h => h.toLowerCase() !== prev)
  if (fresh) return fresh
  return backticked[0] || ''
}

function makeReplyFingerprint(text = '') {
  const clean = String(text || '').trim()
  if (!clean) return ''
  return `${clean.slice(0, 120)}::${clean.slice(-60)}::${clean.length}`
}

function makeReplyPrefix(text = '') {
  return String(text || '').trim().slice(0, 100)
}

function extractRawRelayBlockText(text = '') {
  const re = /<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi
  let last = ''
  let m
  while ((m = re.exec(String(text || ''))) !== null) {
    last = m[0].replace(/\s+/g, ' ').trim()
  }
  return last
}

function isReplyAlreadyConsumed(relay, role, text = '') {
  const clean = String(text || '').trim()
  if (!clean) return false
  const entry = relay?.lastConsumedReplyByRole?.[role]
  if (entry) {
    if (entry.full && makeReplyFingerprint(clean) === entry.full) return true
    const blockFp = extractRawRelayBlockText(clean)
    if (blockFp) {
      // Complete structured block present: compare exact block content (never false-match another round by 100-char prefix!)
      return Boolean(entry.blockFp && blockFp === entry.blockFp)
    }
    // Truncated preview without closing `>>>`: fall back to prefix match
    if (entry.prefix && clean.length >= 60 && makeReplyPrefix(clean) === entry.prefix) return true
    return false
  }
  // Backward-compat guard ONLY for legacy persisted relays without lastConsumedReplyByRole:
  const lastRoleTurn = [...(relay?.turns || [])].reverse().find(t => t && t.role === role)
  if (lastRoleTurn?.summary && lastRoleTurn.summary.length >= 16) {
    const sumMatch = /"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(clean)
    if (sumMatch?.[1]) {
      const candidateSum = sumMatch[1].replace(/\\"/g, '"').trim()
      if (candidateSum === lastRoleTurn.summary) return true
    }
  }
  return false
}

function inferNextRoleFromTurns(relay) {
  const turns = Array.isArray(relay?.turns) ? relay.turns : []
  const lastTurn = turns[turns.length - 1]
  return lastTurn?.role === 'builder' ? 'verifier' : 'builder'
}

function normalizeProjectKey(nameOrCwd = '') {
  const raw = String(nameOrCwd || '').trim().replace(/[\\/]+$/, '')
  if (!raw) return ''
  const base = raw.includes('/') || raw.includes('\\') ? path.basename(raw) : raw
  return base.toLowerCase()
}

function inferHostHomeDir(host) {
  const candidates = [
    ...(host?.bridgeState?.workspaces || []).map(w => w?.cwd || w?.path || ''),
    ...(host?.bridgeState?.tasks || []).filter(t => t && !t.ownerMemberId).map(t => t?.cwd || ''),
  ].filter(Boolean)
  for (const c of candidates) {
    const mUnix = /^(\/(?:Users|home)\/[^/]+)/.exec(String(c))
    if (mUnix) return mUnix[1]
    const mWin = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(String(c))
    if (mWin) return mWin[1]
  }
  return '~'
}

function inferHostHarnesses(host) {
  // Every online PocketAgents host daemon supports built-in dsh
  const set = new Set(['dsh'])
  const declared = Array.isArray(host?.bridgeState?.harnesses) ? host.bridgeState.harnesses : []
  for (const h of declared) {
    const id = typeof h === 'string' ? h : h?.id || h?.harness || ''
    if (id) set.add(String(id))
  }
  const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
  for (const t of tasks) {
    if (!t || t.ownerMemberId) continue
    if (t?.harness) set.add(String(t.harness))
  }
  return set
}

function isTemporaryRelayPath(p = '') {
  return /(?:^|[\\/])relay-(?:workspaces|worktrees)(?:[\\/]|$)/i.test(String(p || '').trim())
}

function findMatchingProjectOnHost(host, projectKey = '') {
  if (!host || !projectKey) return null
  const workspaces = Array.isArray(host?.bridgeState?.workspaces) ? host.bridgeState.workspaces : []
  for (const w of workspaces) {
    const cwd = String(w?.cwd || w?.path || '').trim()
    if (!cwd || isTemporaryRelayPath(cwd)) continue
    const proj = normalizeProjectKey(w?.project || w?.name || cwd)
    if (proj === projectKey) return { cwd, project: w?.project || path.basename(cwd) }
  }
  const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
  for (const t of tasks) {
    if (!t || t.ownerMemberId) continue
    const cwd = String(t?.cwd || '').trim()
    if (!cwd || isTemporaryRelayPath(cwd)) continue
    const proj = normalizeProjectKey(t?.project || cwd)
    if (proj === projectKey) return { cwd, project: t?.project || path.basename(cwd) }
  }
  return null
}

function shouldAutoScopeGoal(goal = '', explicitStartMode = 'auto') {
  if (explicitStartMode === 'direct') return false
  if (explicitStartMode === 'scoping') return true
  const text = String(goal || '').trim()
  if (text.length > 180) return true
  if (/(重做|重构|从零|架构设计|全新开发|大改|全面改版|redesign|rewrite|from scratch)/i.test(text)) {
    return true
  }
  return false
}

export class NativeRelayEngine {
  constructor({
    hub,
    stateFile = '',
    now = () => Date.now(),
    turnTimeoutMs = TURN_TIMEOUT_MS,
    streamCrashAutoResumeDelayMs = STREAM_CRASH_AUTO_RESUME_DELAY_MS,
    contextResetAfterBuilderTurns = CONTEXT_RESET_AFTER_BUILDER_TURNS,
    enableHostGitPush = true,
    hostGitPushTimeoutMs = 45_000,
    hostGitPushRetryTimeoutMs = 60_000,
    enableScreenshotForwarding = true,
  } = {}) {
    this.hub = hub
    this.now = now
    this.turnTimeoutMs = turnTimeoutMs
    this.streamCrashAutoResumeDelayMs = Math.max(0, Number(streamCrashAutoResumeDelayMs) || 0)
    this.contextResetAfterBuilderTurns = Math.max(1, Number(contextResetAfterBuilderTurns) || CONTEXT_RESET_AFTER_BUILDER_TURNS)
    this.enableHostGitPush = enableHostGitPush !== false
    this.hostGitPushTimeoutMs = Math.max(50, Number(hostGitPushTimeoutMs) || 45_000)
    this.hostGitPushRetryTimeoutMs = Math.max(50, Number(hostGitPushRetryTimeoutMs) || 60_000)
    this.enableScreenshotForwarding = enableScreenshotForwarding !== false
    const relayStateFile = stateFile
      ? path.join(path.dirname(path.resolve(stateFile)), 'relay-state.json')
      : ''
    this.store = new NativeRelayStore({ filePath: relayStateFile, now })
    this._gitCheckCache = new Map()
    this._turnActivityMap = new Map()
    this._completingRelays = new Set()
    this._dispatchLocks = new Set()
    this._autoResumeTimers = new Map()
    this._streamAutoResumeMeta = new Map()
  }

  _cancelAutoResumeTimer(relayId = '', { keepMeta = false } = {}) {
    const key = String(relayId || '').trim()
    const timer = this._autoResumeTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      this._autoResumeTimers.delete(key)
    }
    if (!keepMeta) {
      this._streamAutoResumeMeta.delete(key)
    }
  }

  _getLiveRoleTask(relay, role) {
    const slot = role === 'verifier' ? relay?.verifier : relay?.builder
    if (!slot?.hostId || !slot?.sessionId) return null
    const host = this.hub?.hosts?.get?.(slot.hostId)
    const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
    return tasks.find(t => t && !t.ownerMemberId && String(t.id) === String(slot.sessionId)) || null
  }

  _isRoleTaskCurrentlyRunning(relay, role) {
    const task = this._getLiveRoleTask(relay, role)
    if (!task) return false
    const st = String(task.status || '').toLowerCase()
    return st === 'running' || st === 'approval' || Boolean(task.pendingApproval)
  }

  _buildContextResetSummary(relay) {
    const handoffs = (relay?.turns || []).filter(t => t && t.kind === 'handoff').slice(-4)
    const lines = []
    if (handoffs.length > 0) {
      lines.push('此前已完成的关键提交（请先 `git log -n 6 --oneline` 确认当前分支状态，切勿推倒重做）：')
      for (const h of handoffs) {
        lines.push(`- 第 ${h.round} 轮${h.commitSha ? ` (\`${h.commitSha}\`)` : ''}：${h.summary}`)
      }
    }
    const locked = (relay?.lockedPasses || []).map(p => p.title)
    if (locked.length > 0) {
      lines.push(`已累计锁定 ${locked.length} 项达标功能（绝对禁止回归破坏）。`)
    }
    return lines.join('\n')
  }

  async _pushBuilderBranchFromHost(relay) {
    if (!this.enableHostGitPush) return { ok: true, skipped: true }
    if (!relay || relay.mode !== 'dual_host') return { ok: true, skipped: true }
    if (relay.builder?.isGitRepo === false || !relay.gitBranch) return { ok: true, skipped: true }
    const hostId = relay.builder?.hostId
    const cwd = relay.builder?.worktreePath || relay.builder?.cwd
    if (!hostId || !cwd) return { ok: true, skipped: true }
    const hostRecord = this.hub?.hosts?.get(hostId)
    const hostSupportsPush = Boolean(
      relay.builder?.supportsHostGitPush ||
      hostRecord?.bridgeState?.supportsRelayHostPush,
    )
    if (!hostSupportsPush) {
      return { ok: true, skipped: true }
    }

    const pushCmd = {
      type: 'relay_git_push',
      relayId: relay.id,
      cwd,
      branch: relay.gitBranch,
    }
    let res = await this._sendHostCommandAndWait(hostId, pushCmd, this.hostGitPushTimeoutMs)
    // Because hostSupportsPush is already confirmed true, a timeout or queued/offline response
    // means network slowness or transient disconnect — NEVER silently skip and let Verifier test stale code!
    if (!res || res.timedOut || res.queued) {
      this.store.recordEvent(relay.id, {
        level: 'warn',
        code: 'HOST_GIT_PUSH_RETRY',
        role: 'builder',
        message: `宿主机后台推送分支 ${relay.gitBranch} ${res?.queued ? '遇开发机短暂离线' : '响应超时'}，正在自动放宽超时重试 1 次`,
      })
      res = await this._sendHostCommandAndWait(hostId, pushCmd, this.hostGitPushRetryTimeoutMs)
    }
    if (!res || res.timedOut || res.queued) {
      const isOffline = Boolean(res?.queued)
      const errMsg = isOffline
        ? `开发机暂时离线，分支 ${relay.gitBranch} 尚未推到远端（已自动重试 1 次），已暂停防止验收机验旧代码。`
        : `开发机后台推送分支 ${relay.gitBranch} 超时（已自动重试 1 次），已暂停防止验收机验旧代码。`
      this.store.incrementMetric(relay.id, 'hostGitPushFailures', 1, { persist: false })
      this.store.update(relay.id, r => {
        r.pendingHostGitPush = true
      })
      this.store.recordEvent(relay.id, {
        level: 'error',
        code: isOffline ? 'HOST_GIT_PUSH_OFFLINE' : 'HOST_GIT_PUSH_TIMEOUT',
        role: 'builder',
        message: errMsg,
      })
      this.store.pause(relay.id, {
        status: isOffline ? RELAY_STATUS.WAITING_HOST_ONLINE : RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA,
        code: isOffline ? 'HOST_GIT_PUSH_OFFLINE' : 'HOST_GIT_PUSH_TIMEOUT',
        waitingForHostId: isOffline ? hostId : '',
        reason: errMsg,
        detail: '本地代码已安全提交，确认开发机网络通畅后点「恢复自动接力」即可自动补推并立即交棒验收机。',
      })
      this._pushPhoneAlert({
        title: `⚠️ 后台推送分支${isOffline ? '掉线' : '超时'} · ${relay.title}`,
        body: errMsg,
        relayId: relay.id,
      })
      this._notifyStateChanged('relay_paused')
      return { ok: false, error: errMsg }
    }
    if (res.ok === true) {
      this.store.incrementMetric(relay.id, 'hostGitPushCount', 1, { persist: false })
      this.store.recordEvent(relay.id, {
        level: 'info',
        code: 'HOST_GIT_PUSH_OK',
        role: 'builder',
        message: `宿主机后台已自动推送分支 ${relay.gitBranch}${res.commitSha ? ` (${res.commitSha})` : ''}，零沙箱弹窗`,
        meta: { commitSha: res.commitSha || '', alreadyUpToDate: Boolean(res.alreadyUpToDate) },
      })
      this.store.update(relay.id, r => {
        r.pendingHostGitPush = false
        if (res.commitSha) {
          r.lastCommitSha = String(res.commitSha).slice(0, 40)
        }
      })
      return { ok: true, commitSha: res.commitSha || '' }
    }
    // Legacy daemon that doesn't recognize relay_git_push -> degrade gracefully without breaking old hosts
    const errText = String(res.error || '')
    const isUnknownLegacy =
      res.code === 'UNKNOWN_COMMAND' ||
      /unknown command|不支持|unsupported/i.test(errText)
    if (isUnknownLegacy) {
      this.store.update(relay.id, r => {
        r.pendingHostGitPush = false
      })
      this.store.recordEvent(relay.id, {
        level: 'info',
        code: 'HOST_GIT_PUSH_LEGACY_FALLBACK',
        role: 'builder',
        message: '开发机为旧版守护进程，跳过后台代推直接交棒验收机',
      })
      return { ok: true, skipped: true }
    }
    this.store.incrementMetric(relay.id, 'hostGitPushFailures', 1, { persist: false })
    this.store.update(relay.id, r => {
      r.pendingHostGitPush = true
    })
    this.store.recordEvent(relay.id, {
      level: 'error',
      code: 'HOST_GIT_PUSH_FAILED',
      role: 'builder',
      message: `宿主机后台推送分支 ${relay.gitBranch} 失败：${errText.slice(0, 180)}`,
    })
    const isAuth = res.code === 'GIT_AUTH_REQUIRED' || /permission denied|authentication failed|could not read username/i.test(errText)
    this.store.pause(relay.id, {
      status: isAuth ? RELAY_STATUS.PAUSED_AUTH_OR_ENV : RELAY_STATUS.PAUSED_MANUAL,
      code: String(res.code || 'HOST_GIT_PUSH_FAILED'),
      reason: `开发机后台推送独立分支 ${relay.gitBranch} 失败，已暂停防止验收机拉取旧代码：${errText.slice(0, 180)}`,
      detail: isAuth ? '请在开发机检查 GitHub SSH / gh auth 权限后点击「继续」。' : errText.slice(0, 320),
    })
    this._pushPhoneAlert({
      title: `⚠️ 后台推送分支失败 · ${relay.title}`,
      body: errText.slice(0, 160) || '推送分支失败，已暂停等待重试。',
      relayId: relay.id,
    })
    this._notifyStateChanged('relay_paused')
    return { ok: false, error: errText }
  }

  async _fetchForwardedVerifierScreenshots(relay, screenshots = []) {
    if (!this.enableScreenshotForwarding) return []
    if (!relay || relay.mode !== 'dual_host') return []
    const vHostId = relay.verifier?.hostId
    const bHostId = relay.builder?.hostId
    if (!vHostId || !bHostId || vHostId === bHostId) return []
    if (typeof this.hub?.dispatchFastFsRequest !== 'function') return []

    const imgPaths = (Array.isArray(screenshots) ? screenshots : [])
      .map(p => String(p || '').trim())
      .filter(p => /\.(png|jpe?g|webp)$/i.test(p))
      .slice(0, MAX_FORWARDED_SCREENSHOTS)
    if (imgPaths.length === 0) return []

    const attachments = []
    for (const sp of imgPaths) {
      try {
        const res = await this.hub.dispatchFastFsRequest(
          vHostId,
          {
            op: 'stream',
            path: sp,
            cwd: relay.verifier?.clonedPath || relay.verifier?.cwd || '',
            agentId: relay.verifier?.sessionId || '',
            thumb: true,
          },
          { timeoutMs: 6000 },
        )
        if (
          res?.ok &&
          Buffer.isBuffer(res.buffer) &&
          res.buffer.length > 0 &&
          res.buffer.length <= MAX_FORWARDED_SCREENSHOT_BYTES
        ) {
          const ext = path.extname(sp).toLowerCase()
          const mimeType = String(res.meta?.mime || (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'))
          attachments.push({
            name: path.basename(sp),
            dataBase64: res.buffer.toString('base64'),
            mimeType,
          })
        }
      } catch {
        // Non-fatal: still dispatch Builder with text evidence
      }
    }

    if (attachments.length > 0) {
      this.store.incrementMetric(relay.id, 'screenshotForwardCount', attachments.length, { persist: false })
      this.store.recordEvent(relay.id, {
        level: 'info',
        code: 'SCREENSHOTS_FORWARDED',
        role: 'builder',
        message: `已跨机自动将验收机 ${attachments.length} 张报错截图传给开发机（${attachments.map(a => a.name).join('、')}）`,
      })
    }
    return attachments
  }

  _extractLatestAssistantFromTranscript(transcript) {
    if (!Array.isArray(transcript) || transcript.length === 0) return ''
    for (let i = transcript.length - 1; i >= 0; i -= 1) {
      const m = transcript[i]
      if (m && m.role === 'assistant' && typeof m.text === 'string' && m.text.trim()) {
        return m.text.trim()
      }
    }
    return ''
  }

  _extractFullAssistantReply(hostId = '', agentId = '', { task = null, fallbackOutput = '' } = {}) {
    const candidates = []
    const cleanFallback = String(fallbackOutput || '').trim()
    if (cleanFallback) candidates.push(cleanFallback)
    const fromTaskTr = this._extractLatestAssistantFromTranscript(task?.transcript)
    if (fromTaskTr) candidates.push(fromTaskTr)
    const cached = hostId && agentId
      ? this.hub?.fullTranscriptCache?.get?.(`${hostId}:${agentId}`)
      : null
    const fromCacheTr = this._extractLatestAssistantFromTranscript(cached?.transcript)
    if (fromCacheTr) candidates.push(fromCacheTr)
    const fromTaskLast = String(task?.lastOutput || task?.summary || '').trim()
    if (fromTaskLast) candidates.push(fromTaskLast)

    if (candidates.length === 0) return ''
    const completeBlockRe = /<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/i
    const completeHits = candidates.filter(c => completeBlockRe.test(c))
    if (completeHits.length > 0) {
      completeHits.sort((a, b) => b.length - a.length)
      return completeHits[0]
    }
    candidates.sort((a, b) => b.length - a.length)
    return candidates[0]
  }

  async _hydrateFullReplyIfTruncated(hostId = '', agentId = '', currentText = '', task = null) {
    const completeBlockRe = /<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/i
    if (completeBlockRe.test(currentText)) return currentText
    const looksTruncatedProtocol =
      /<<<(?:RELAY|AGENT_BOARD)_/i.test(currentText) ||
      Boolean(task?.wireTruncated) ||
      (currentText.length > 0 && currentText.length <= 360)
    if (!looksTruncatedProtocol || !hostId || !agentId) return currentText
    const host = this.hub?.hosts?.get?.(hostId)
    if (!host || !this._isHostOnline(host)) return currentText
    try {
      const res = await this._sendHostCommandAndWait(
        hostId,
        { type: 'load_full_transcript', agentId, maxMessages: 16 },
        6000,
      )
      if (res?.ok && Array.isArray(res.transcript)) {
        const hydratedText = this._extractLatestAssistantFromTranscript(res.transcript)
        if (hydratedText && (completeBlockRe.test(hydratedText) || hydratedText.length > currentText.length)) {
          return hydratedText
        }
      }
    } catch {
      // ignore hydration timeout
    }
    return currentText
  }

  async checkBuilderGit(hostId = '', cwd = '', { forceFresh = false } = {}) {
    const cleanHostId = String(hostId || '').trim()
    const cleanCwd = String(cwd || '').trim()
    if (!cleanHostId || !cleanCwd) return { checked: false }
    const host = this.hub?.hosts?.get(cleanHostId)
    if (!host || !this._isHostOnline(host)) return { checked: false }

    const cacheKey = `${cleanHostId}::${cleanCwd}`
    const cached = this._gitCheckCache.get(cacheKey)
    if (!forceFresh && cached && this.now() - cached.at < GIT_CHECK_CACHE_TTL_MS) {
      return cached.result
    }
    const res = await this._sendHostCommandAndWait(
      cleanHostId,
      { type: 'relay_check_git', cwd: cleanCwd },
      3500,
    )
    if (!res || res.timedOut || res.queued || res.ok === false || typeof res.hasGitRemote !== 'boolean') {
      return { checked: false }
    }
    const result = {
      checked: true,
      exists: res.exists !== false,
      isGitRepo: Boolean(res.isGitRepo),
      hasGitRemote: Boolean(res.hasGitRemote),
      gitRepoUrl: String(res.gitRepoUrl || ''),
      baseBranch: String(res.baseBranch || ''),
      wasDirty: Boolean(res.wasDirty),
    }
    this._gitCheckCache.set(cacheKey, { at: this.now(), result })
    while (this._gitCheckCache.size > 64) {
      const oldest = this._gitCheckCache.keys().next().value
      if (!oldest) break
      this._gitCheckCache.delete(oldest)
    }
    return result
  }

  async recommendPairingWithGitCheck(params = {}) {
    const plan = this.recommendPairing(params)
    const cleanCwd = String(params?.cwd || '').trim()
    const gitCheck = plan.builderHostId && cleanCwd
      ? await this.checkBuilderGit(plan.builderHostId, cleanCwd)
      : { checked: false }
    return {
      ...plan,
      gitCheck,
    }
  }

  _isHostOnline(host) {
    if (!host) return false
    if (host.trust?.status === 'revoked') return false
    return this.now() - Number(host.lastSeen || 0) <= ONLINE_TTL_MS
  }

  _notifyStateChanged(reason = 'relay_updated') {
    try {
      this.hub?.emitStateChange?.(reason)
    } catch {
      // ignore
    }
  }

  _pushPhoneAlert({ title = '', body = '', relayId = '' } = {}) {
    if (!title) return
    try {
      void this.hub?.broadcastWebPush?.({
        title: String(title).slice(0, 90),
        body: String(body || '').slice(0, 220),
        tag: relayId ? `relay-${relayId}` : 'relay',
        data: { kind: 'relay', relayId },
      })
    } catch {
      // ignore if push not configured
    }
  }

  async _sendHostCommandAndWait(hostId, payload, timeoutMs = 8000) {
    if (!this.hub || !hostId) return { ok: false, error: '主机未连接' }
    const queued = this.hub.queueCommand(hostId, payload)
    if (!queued?.ok) return queued || { ok: false, error: '下发主机指令失败' }
    const cmdId = queued.command?.id
    if (!cmdId || typeof this.hub.waitForCommandResult !== 'function') {
      return { ok: true, commandId: cmdId, queued: true }
    }
    try {
      const res = await this.hub.waitForCommandResult(cmdId, timeoutMs)
      return res || { ok: true, commandId: cmdId, timedOut: true }
    } catch {
      return { ok: true, commandId: cmdId, timedOut: true }
    }
  }

  recommendPairing({ builderHostId = '', cwd = '', project = '', harness = 'antigravity-ide' } = {}) {
    const hostsMap = this.hub?.hosts instanceof Map ? this.hub.hosts : new Map()
    const allHosts = [...hostsMap.values()]
    const cleanBuilderId = String(builderHostId || this.hub?.activeHostId || allHosts[0]?.hostId || '').trim()
    const cleanHarness = String(harness || 'antigravity-ide').trim() || 'antigravity-ide'
    const projectKey = normalizeProjectKey(project || cwd)

    const hostInfos = allHosts.map(h => {
      const online = this._isHostOnline(h)
      const harnesses = inferHostHarnesses(h)
      const hasHarness = harnesses.has(cleanHarness)
      const match = findMatchingProjectOnHost(h, projectKey)
      let disabledReason = ''
      if (!online) disabledReason = '电脑离线'
      else if (!hasHarness && cleanHarness === 'antigravity-ide') disabledReason = '未启动 Antigravity'
      else if (!hasHarness) disabledReason = `未检测到 ${cleanHarness}`
      return {
        hostId: h.hostId,
        hostName: h.hostName || h.hostId,
        online,
        harnesses: [...harnesses],
        hasHarness,
        hasMatchingProject: Boolean(match),
        matchingCwd: match?.cwd || '',
        autoClonePlanned: Boolean(online && hasHarness && !match && h.hostId !== cleanBuilderId),
        disabledReason,
      }
    })

    const builderInfo = hostInfos.find(h => h.hostId === cleanBuilderId) || hostInfos.find(h => h.online) || null
    const otherCandidates = hostInfos.filter(
      h => h.hostId !== builderInfo?.hostId && h.online && h.hasHarness,
    )
    // Priority 1: another online host with same engine AND matching project
    // Priority 2: another online host with same engine (auto-clone to ~/relay-workspaces/)
    // Priority 3: same-host isolated dual-session fallback
    const bestOther =
      otherCandidates.find(h => h.hasMatchingProject) ||
      otherCandidates[0] ||
      null

    let recommendedVerifier = null
    if (bestOther) {
      recommendedVerifier = {
        hostId: bestOther.hostId,
        hostName: bestOther.hostName,
        mode: 'dual_host',
        hasMatchingProject: bestOther.hasMatchingProject,
        matchingCwd: bestOther.matchingCwd,
        autoClonePlanned: !bestOther.hasMatchingProject,
        summary: bestOther.hasMatchingProject
          ? `${bestOther.hostName}（本地已有同名项目 · 自动新建干净验收对话）`
          : `${bestOther.hostName}（本地无此项目 · 将自动拉取到 ~/relay-workspaces 隔离目录）`,
      }
    } else if (builderInfo) {
      recommendedVerifier = {
        hostId: builderInfo.hostId,
        hostName: builderInfo.hostName,
        mode: 'same_host',
        hasMatchingProject: true,
        matchingCwd: cwd || builderInfo.matchingCwd || '',
        autoClonePlanned: false,
        summary: `仅 1 台可用电脑 · 自动切为「${builderInfo.hostName} 本机双开隔离闭环」`,
      }
    }

    return {
      ok: true,
      project: project || (cwd ? path.basename(cwd) : ''),
      harness: cleanHarness,
      builderHostId: builderInfo?.hostId || '',
      recommendedVerifier,
      hosts: hostInfos,
    }
  }

  async startRelay({
    goal = '',
    title = '',
    project = '',
    cwd = '',
    builderHostId = '',
    verifierHostId = '',
    harness = 'antigravity-ide',
    model = '',
    maxRounds = 10,
    startMode = 'auto',
    autoApproveSafeCommands = false,
    allowSameHostFallback = false,
    sourceChat = null,
  } = {}) {
    const cleanGoal = String(goal || '').trim()
    if (!cleanGoal) {
      return { ok: false, error: '请先输入你想让双机闭环完成的任务目标' }
    }
    const plan = this.recommendPairing({ builderHostId, cwd, project, harness })
    const bHost = this.hub?.hosts?.get(plan.builderHostId)
    if (!bHost || !this._isHostOnline(bHost)) {
      return { ok: false, error: '所选开发电脑当前不在线，请先确认电脑已连接 PocketAgents' }
    }

    const explicitVId = String(verifierHostId || '').trim()
    const chosenVInfo = explicitVId
      ? plan.hosts.find(h => h.hostId === explicitVId)
      : plan.recommendedVerifier
    if (explicitVId && (!chosenVInfo || !chosenVInfo.online)) {
      return { ok: false, error: '所选验收电脑当前离线，请换一台在线电脑或选择本机双开' }
    }

    let mode = chosenVInfo && chosenVInfo.hostId !== bHost.hostId ? 'dual_host' : 'same_host'
    const vHost = this.hub?.hosts?.get(chosenVInfo?.hostId || bHost.hostId) || bHost
    const resolvedBuilderCwd = String(cwd || findMatchingProjectOnHost(bHost, normalizeProjectKey(project))?.cwd || '').trim()
    const resolvedProject = String(project || (resolvedBuilderCwd ? path.basename(resolvedBuilderCwd) : 'workspace')).trim()

    // Pre-check Git remote BEFORE creating any relay or session when dual-host is requested!
    // Never silently downgrade a non-Git folder to local same-host unless the user explicitly opted in.
    if (mode === 'dual_host' && resolvedBuilderCwd && !allowSameHostFallback) {
      const preGit = await this.checkBuilderGit(bHost.hostId, resolvedBuilderCwd)
      if (preGit.checked && !preGit.hasGitRemote) {
        return {
          ok: false,
          code: 'GIT_REMOTE_REQUIRED',
          gitCheck: preGit,
          error: `目录「${resolvedProject}」尚未关联 Git 远程仓库，无法同步分支给「${vHost.hostName || vHost.hostId}」验收。请先为项目关联 GitHub 仓库（或换一个 Git 项目），或在弹窗中明确选择「改用本机双开」。`,
        }
      }
    }

    // Check if another active relay already exists on the exact same project (warn via metadata, still isolate via worktree)
    const effectiveStartMode = shouldAutoScopeGoal(cleanGoal, startMode) ? 'scoping' : 'direct'

    const relay = this.store.createRelay({
      title,
      goal: cleanGoal,
      project: resolvedProject,
      mode,
      startMode: effectiveStartMode,
      maxRounds,
      autoApproveSafeCommands,
      sourceChat,
      builder: {
        hostId: bHost.hostId,
        hostName: bHost.hostName || bHost.hostId,
        harness,
        model,
        cwd: resolvedBuilderCwd,
      },
      verifier: {
        hostId: vHost.hostId,
        hostName: vHost.hostName || vHost.hostId,
        harness,
        model,
        cwd: mode === 'same_host'
          ? resolvedBuilderCwd
          : (chosenVInfo?.matchingCwd || ''),
        autoClonePlanned: mode === 'dual_host' && !chosenVInfo?.hasMatchingProject,
      },
    })

    // Step 1: Ask Builder host to prepare isolated git worktree & detect git remote URL (gracefully falls back on legacy daemons)
    let worktreeNotice = ''
    if (resolvedBuilderCwd) {
      const prepRes = await this._sendHostCommandAndWait(
        bHost.hostId,
        {
          type: 'relay_prepare_worktree',
          relayId: relay.id,
          cwd: resolvedBuilderCwd,
          branch: relay.gitBranch,
          project: resolvedProject,
        },
        7000,
      )
      if (prepRes?.ok && !prepRes.timedOut && !prepRes.queued) {
        if (prepRes.hasGitRemote === false && mode === 'dual_host' && !allowSameHostFallback) {
          this.store.deleteRelay?.(relay.id)
          return {
            ok: false,
            code: 'GIT_REMOTE_REQUIRED',
            error: `目录「${resolvedProject}」尚未关联 Git 远程仓库，无法同步分支给「${vHost.hostName || vHost.hostId}」验收。请先为项目关联 GitHub 仓库（或换一个 Git 项目），或在弹窗中明确选择「改用本机双开」。`,
          }
        }
        this.store.update(relay.id, r => {
          if (prepRes.gitRepoUrl) r.gitRepoUrl = String(prepRes.gitRepoUrl)
          if (prepRes.baseBranch) r.baseBranch = String(prepRes.baseBranch)
          if (typeof prepRes.isGitRepo === 'boolean') r.builder.isGitRepo = prepRes.isGitRepo
          if (prepRes.supportsHostGitPush === true) r.builder.supportsHostGitPush = true
          if (prepRes.hostEnv && typeof prepRes.hostEnv === 'object') {
            r.builder.hostEnv = { ...prepRes.hostEnv }
          }
          if (prepRes.worktreePath) {
            r.builder.worktreePath = String(prepRes.worktreePath)
            r.builder.usedWorktree = Boolean(prepRes.usedWorktree)
            r.builder.prepared = true
          }
          if (prepRes.isGitRepo === false) {
            r.mode = 'same_host'
            r.verifier.hostId = r.builder.hostId
            r.verifier.hostName = r.builder.hostName
            r.verifier.cwd = r.builder.cwd
            r.verifier.autoClonePlanned = false
            worktreeNotice = '当前目录为非 Git 本地文件夹，已按本地同机模式运行（无需 git commit/push）。'
          } else if (prepRes.hasGitRemote === false && r.mode === 'dual_host') {
            r.mode = 'same_host'
            r.verifier.hostId = r.builder.hostId
            r.verifier.hostName = r.builder.hostName
            r.verifier.cwd = r.builder.worktreePath || r.builder.cwd
            r.verifier.autoClonePlanned = false
            worktreeNotice = '当前目录未配置 Git 远程仓库，已按你的选择运行本机隔离双开闭环。'
          } else if (prepRes.usedWorktree && prepRes.wasDirty) {
            worktreeNotice = `检测到原目录有未提交改动，已自动在平行 worktree（${prepRes.worktreePath}）拉出独立分支，原目录草稿纹丝不动。`
          }
        })
        this.store.recordEvent(relay.id, {
          level: 'info',
          code: 'WORKTREE_PREPARED',
          role: 'builder',
          round: 0,
          message: prepRes.usedWorktree
            ? `开发机已就绪独立 worktree（${prepRes.worktreePath}）`
            : prepRes.isGitRepo === false
              ? `开发机以非 Git 本地目录就绪（${resolvedBuilderCwd}）`
              : `开发机目录已就绪（${resolvedBuilderCwd}）`,
        })
      }
    }

    // Step 2: Spawn brand-new isolated Builder session via new_session
    const freshRelay = this.store.get(relay.id)
    const prompt = freshRelay.status === RELAY_STATUS.SCOPING
      ? buildScopingPrompt(freshRelay)
      : buildBuilderPrompt(freshRelay, { worktreeNotice })
    const builderTitle = `[接力·开发] ${freshRelay.title}`.slice(0, 42)
    const builderCwd = freshRelay.builder.worktreePath || freshRelay.builder.cwd
    const relayIsolatedRoot = freshRelay.builder.usedWorktree ? freshRelay.builder.worktreePath : ''

    const spawnRes = await this._sendHostCommandAndWait(
      freshRelay.builder.hostId,
      {
        type: 'new_session',
        harness: freshRelay.builder.harness,
        cwd: builderCwd,
        title: builderTitle,
        prompt,
        ...(freshRelay.builder.model ? { model: freshRelay.builder.model } : {}),
        fromRelay: true,
        relayId: freshRelay.id,
        relayRole: 'builder',
        relayAutoApproveSafe: Boolean(freshRelay.autoApproveSafeCommands && relayIsolatedRoot),
        ...(relayIsolatedRoot ? { relayWorktreeRoot: relayIsolatedRoot } : {}),
      },
      12_000,
    )

    if (spawnRes?.ok === false && spawnRes?.error) {
      this.store.pause(freshRelay.id, {
        status: RELAY_STATUS.PAUSED_MANUAL,
        code: 'BUILDER_SPAWN_FAILED',
        reason: `开发机创建新对话失败：${spawnRes.error}`,
      })
      this._notifyStateChanged('relay_updated')
      return { ok: false, error: `开发机创建新对话失败：${spawnRes.error}`, relay: this.getRelayDetail(freshRelay.id) }
    }

    if (spawnRes?.agentId) {
      this.store.update(freshRelay.id, r => {
        r.builder.sessionId = String(spawnRes.agentId)
      })
    }
    this.store.recordEvent(freshRelay.id, {
      level: 'info',
      code: 'DISPATCH_SENT',
      role: 'builder',
      message: `已新建并唤醒开发机对话（${freshRelay.builder.hostName || freshRelay.builder.hostId}）`,
      meta: { dispatchTag: freshRelay.status === RELAY_STATUS.SCOPING ? 'scope' : 'initial_builder' },
    })

    this._notifyStateChanged('relay_started')
    return {
      ok: true,
      relay: this.getRelayDetail(freshRelay.id),
      toast: freshRelay.mode === 'same_host'
        ? `🔁 已启动本机隔离闭环（上限 ${freshRelay.maxRounds} 轮）`
        : `🔁 已启动双机闭环：${freshRelay.builder.hostName} ⇄ ${freshRelay.verifier.hostName}`,
    }
  }

  async _dispatchToRole(relay, role, prompt, { attachments = [], allowWhileRunning = false, dispatchTag = 'turn' } = {}) {
    const slot = role === 'verifier' ? relay.verifier : relay.builder
    const host = this.hub?.hosts?.get(slot.hostId)
    const now = this.now()

    // Guard A: Never fire duplicate prompt into a session that is ALREADY actively running!
    if (!allowWhileRunning && slot.sessionId && this._isRoleTaskCurrentlyRunning(relay, role)) {
      this.store.incrementMetric(relay.id, 'duplicateBlockedCount', 1, { persist: false })
      this.store.recordEvent(relay.id, {
        level: 'guard',
        code: 'DISPATCH_SKIPPED_RUNNING',
        role,
        message: `防重拦截：${role === 'verifier' ? '验收机' : '开发机'}当前仍在运行中，已跳过重复派发`,
        meta: { dispatchTag },
      })
      this._notifyStateChanged('relay_dispatch_deduped')
      return { ok: true, skippedRunning: true }
    }

    // Guard B: Short-window duplicate dispatch dedup (prevents 1s extend+intervene double-send race!)
    const dispatchFp = `${relay.currentRound}:${role}:${dispatchTag}:${String(prompt || '').slice(0, 120)}:${String(prompt || '').length}`
    if (
      relay.lastDispatchFingerprint === dispatchFp &&
      relay.lastDispatchedAt > 0 &&
      now - relay.lastDispatchedAt <= DISPATCH_DEDUP_WINDOW_MS
    ) {
      this.store.incrementMetric(relay.id, 'duplicateBlockedCount', 1, { persist: false })
      this.store.recordEvent(relay.id, {
        level: 'guard',
        code: 'DISPATCH_DEDUPED',
        role,
        message: `防竞态拦截：${DISPATCH_DEDUP_WINDOW_MS / 1000} 秒内重复派发同一${role === 'verifier' ? '验收' : '开发'}回合，已自动去重`,
      })
      return { ok: true, deduped: true }
    }

    this._cancelAutoResumeTimer(relay.id, { keepMeta: String(dispatchTag || '').startsWith('stream_resume_') })

    // Edge case #2: target computer slept / went offline -> pause cleanly without burning a round
    if (!host || !this._isHostOnline(host)) {
      this.store.pause(relay.id, {
        status: RELAY_STATUS.WAITING_HOST_ONLINE,
        code: 'HOST_OFFLINE',
        reason: `${slot.hostName || slot.hostId} 当前离线/休眠，已暂存本轮进度，重新上线后自动继续。`,
        waitingForHostId: slot.hostId,
      })
      this._pushPhoneAlert({
        title: `⏳ 等待 ${slot.hostName} 上线 · ${relay.title}`,
        body: '电脑休眠或断网，不扣轮次；上线后自动从当前轮继续。',
        relayId: relay.id,
      })
      this._notifyStateChanged('relay_waiting_host')
      return { ok: false, waitingOnline: true }
    }

    this.store.update(relay.id, r => {
      r.lastDispatchFingerprint = dispatchFp
      r.lastDispatchedAt = now
    })

    // If Verifier doesn't have its dedicated clean session yet, prepare workspace (auto-clone if missing!) and spawn new_session
    if (role === 'verifier' && !slot.sessionId) {
      let verifierCwd = slot.cwd
      if (relay.mode === 'same_host') {
        verifierCwd = relay.builder.worktreePath || relay.builder.cwd
      } else if (slot.autoClonePlanned || !verifierCwd) {
        const home = inferHostHomeDir(host)
        const cloneDirName = `${sanitizeSlug(relay.project, 'repo')}-${relay.id.slice(-6)}`
        const defaultClonePath = `${home.replace(/\/+$/, '')}/relay-workspaces/${cloneDirName}`
        const prepV = await this._sendHostCommandAndWait(
          slot.hostId,
          {
            type: 'relay_prepare_verifier_workspace',
            relayId: relay.id,
            gitRepoUrl: relay.gitRepoUrl,
            branch: relay.gitBranch,
            targetDir: defaultClonePath,
            project: relay.project,
          },
          65_000,
        )
        if (prepV?.ok === false) {
          const isAuth = prepV?.code === 'GIT_AUTH_REQUIRED'
          this.store.pause(relay.id, {
            status: isAuth ? RELAY_STATUS.PAUSED_AUTH_OR_ENV : RELAY_STATUS.PAUSED_MANUAL,
            code: String(prepV.code || 'VERIFIER_PREP_FAILED'),
            reason: isAuth
              ? `${slot.hostName} 首次拉取私有仓库缺少 GitHub 权限`
              : `${slot.hostName} 准备工作区失败：${prepV.error || '克隆仓库失败'}`,
            detail: isAuth
              ? (prepV.error || '请在验收电脑执行一次 gh auth login 或配置 SSH 密钥后点击「继续」。')
              : (prepV.error || '请检查仓库远端地址与网络后点击「继续」。'),
          })
          this._pushPhoneAlert({
            title: isAuth ? `🔑 验收机缺私有仓权限 · ${relay.title}` : `⚠️ 验收机工作区准备失败 · ${relay.title}`,
            body: isAuth
              ? `${slot.hostName} 无法拉取私有仓，补一次授权后点继续即可无缝续跑。`
              : `${slot.hostName} 克隆或切分支失败：${String(prepV.error || '').slice(0, 120)}`,
            relayId: relay.id,
          })
          this._notifyStateChanged('relay_paused')
          return { ok: false, paused: true, error: prepV.error || '验收机工作区准备失败' }
        }
        verifierCwd = String(prepV?.cwd || defaultClonePath)
        this.store.update(relay.id, r => {
          r.verifier.cwd = verifierCwd
          r.verifier.clonedPath = verifierCwd
          r.verifier.prepared = Boolean(prepV?.ok && !prepV.timedOut && !prepV.queued)
          if (prepV?.hostEnv && typeof prepV.hostEnv === 'object') {
            r.verifier.hostEnv = { ...prepV.hostEnv }
          }
        })
      }

      const fresh = this.store.get(relay.id)
      const vTitle = `[接力·验收] ${fresh.title}`.slice(0, 42)
      const vIsolatedRoot = fresh.verifier.clonedPath || (fresh.mode === 'same_host' && fresh.builder.usedWorktree ? fresh.builder.worktreePath : '')
      const spawnRes = await this._sendHostCommandAndWait(
        fresh.verifier.hostId,
        {
          type: 'new_session',
          harness: fresh.verifier.harness,
          cwd: verifierCwd,
          createDir: true,
          title: vTitle,
          prompt,
          ...(fresh.verifier.model ? { model: fresh.verifier.model } : {}),
          fromRelay: true,
          relayId: fresh.id,
          relayRole: 'verifier',
          relayAutoApproveSafe: Boolean(fresh.autoApproveSafeCommands && vIsolatedRoot),
          ...(vIsolatedRoot ? { relayWorktreeRoot: vIsolatedRoot } : {}),
        },
        12_000,
      )
      if (spawnRes?.ok === false && spawnRes?.error) {
        this.store.pause(fresh.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'VERIFIER_SPAWN_FAILED',
          reason: `验收机创建新对话失败：${spawnRes.error}`,
        })
        this._notifyStateChanged('relay_paused')
        return { ok: false, paused: true, error: spawnRes.error }
      }
      if (spawnRes?.agentId) {
        this.store.update(fresh.id, r => {
          r.verifier.sessionId = String(spawnRes.agentId)
        })
      }
      this.store.recordEvent(fresh.id, {
        level: 'info',
        code: 'DISPATCH_SENT',
        role: 'verifier',
        message: `已新建并唤醒验收机对话（${fresh.verifier.hostName}）`,
        meta: { dispatchTag },
      })
      this._notifyStateChanged('relay_dispatched')
      return { ok: true, spawned: true }
    }

    // If Builder doesn't have a bound session yet (e.g. initial spawn timed out or context-reset rotated), re-spawn cleanly!
    if (role === 'builder' && !slot.sessionId) {
      const builderCwd = slot.worktreePath || slot.cwd
      const bTitle = `[接力·开发] ${relay.title}`.slice(0, 42)
      const bIsolatedRoot = slot.usedWorktree ? slot.worktreePath : ''
      const spawnRes = await this._sendHostCommandAndWait(
        slot.hostId,
        {
          type: 'new_session',
          harness: slot.harness,
          cwd: builderCwd,
          createDir: false,
          title: bTitle,
          prompt,
          ...(slot.model ? { model: slot.model } : {}),
          ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
          fromRelay: true,
          relayId: relay.id,
          relayRole: 'builder',
          relayAutoApproveSafe: Boolean(relay.autoApproveSafeCommands && bIsolatedRoot),
          ...(bIsolatedRoot ? { relayWorktreeRoot: bIsolatedRoot } : {}),
        },
        12_000,
      )
      if (spawnRes?.ok === false && spawnRes?.error) {
        this.store.pause(relay.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'BUILDER_SPAWN_FAILED',
          reason: `开发机创建新对话失败：${spawnRes.error}`,
        })
        this._notifyStateChanged('relay_paused')
        return { ok: false, paused: true, error: spawnRes.error }
      }
      if (spawnRes?.agentId) {
        this.store.update(relay.id, r => {
          r.builder.sessionId = String(spawnRes.agentId)
        })
      }
      this.store.recordEvent(relay.id, {
        level: 'info',
        code: 'DISPATCH_SENT',
        role: 'builder',
        message: `已新建并唤醒开发机清爽对话（${slot.hostName || slot.hostId}）`,
        meta: { dispatchTag },
      })
      this._notifyStateChanged('relay_dispatched')
      return { ok: true, spawned: true }
    }

    if (!slot.sessionId) {
      this.store.pause(relay.id, {
        status: RELAY_STATUS.PAUSED_MANUAL,
        code: 'MISSING_SESSION_ID',
        reason: `${role === 'verifier' ? '验收机' : '开发机'}尚未绑定会话 ID（新建会话可能已超时），已暂停等待重试。`,
      })
      this._notifyStateChanged('relay_paused')
      return { ok: false, paused: true }
    }

    const promptIsolatedRoot =
      role === 'verifier'
        ? (slot.clonedPath || (relay.mode === 'same_host' && relay.builder.usedWorktree ? relay.builder.worktreePath : ''))
        : (slot.usedWorktree ? slot.worktreePath : '')

    // Standard prompt dispatch into existing bound clean session
    const queued = this.hub.queueCommand(slot.hostId, {
      type: 'prompt',
      agentId: slot.sessionId,
      text: prompt,
      ...(slot.model ? { model: slot.model } : {}),
      ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
      fromCopilot: true,
      fromRelay: true,
      relayId: relay.id,
      relayRole: role,
      relayAutoApproveSafe: Boolean(relay.autoApproveSafeCommands && promptIsolatedRoot),
      ...(promptIsolatedRoot ? { relayWorktreeRoot: promptIsolatedRoot } : {}),
    })
    this.store.recordEvent(relay.id, {
      level: 'info',
      code: 'DISPATCH_SENT',
      role,
      message: `已向${role === 'verifier' ? '验收机' : '开发机'}下发本轮指令${attachments.length > 0 ? `（随附 ${attachments.length} 张报错截图）` : ''}`,
      meta: { dispatchTag, attachmentCount: attachments.length },
    })
    this._notifyStateChanged('relay_dispatched')
    return queued
  }

  handleHostHeartbeat(hostId = '', record = null) {
    if (!hostId || !record) return
    // Strictly ignore shared-member sessions so admin relay never binds or reads member conversations
    const rawTasks = Array.isArray(record?.bridgeState?.tasks) ? record.bridgeState.tasks : []
    const tasks = rawTasks.filter(t => t && !t.ownerMemberId)
    const now = this.now()

    for (const relay of this.store.listAll()) {
      if (relay.status === RELAY_STATUS.SETTLED || relay.status === RELAY_STATUS.CANCELLED) continue

      // 1. Resolve any pending newly-created sessionId by matching pendingTag / title + cwd
      for (const role of ['builder', 'verifier']) {
        const slot = relay[role]
        if (!slot || slot.hostId !== hostId || slot.sessionId) continue
        const expectedTitlePrefix = role === 'builder' ? '[接力·开发]' : '[接力·验收]'
        const hit = tasks.find(t => {
          if (!t?.id) return false
          const trText = Array.isArray(t.transcript) ? t.transcript.map(m => m?.text || '').join('\n') : ''
          if (slot.pendingTag && trText.includes(slot.pendingTag)) return true
          if (String(t.title || '').startsWith(expectedTitlePrefix) && String(t.title || '').includes(relay.title.slice(0, 12))) {
            return Number(t.updatedAt || t.createdAt || now) >= relay.createdAt - 5000
          }
          return false
        })
        if (hit?.id) {
          this.store.update(relay.id, r => {
            r[role].sessionId = String(hit.id)
          })
          this._notifyStateChanged('relay_bound')
        }
      }

      // 1.5 Track active live coding/verification progress & fast-detect upstream stream interruption!
      if (relay.status === RELAY_STATUS.ACTIVE || relay.status === RELAY_STATUS.SCOPING) {
        // Auto-heal legacy/resumed relays whose nextTurnRole was stuck on 'human' while ACTIVE
        let effectiveNextRole = relay.nextTurnRole
        if (relay.status === RELAY_STATUS.ACTIVE && effectiveNextRole !== 'builder' && effectiveNextRole !== 'verifier') {
          effectiveNextRole = inferNextRoleFromTurns(relay)
          this.store.update(relay.id, r => {
            r.nextTurnRole = effectiveNextRole
          })
        }
        const activeRole = effectiveNextRole === 'verifier' ? 'verifier' : 'builder'
        const activeSlot = relay[activeRole]
        if (activeSlot?.hostId === hostId && activeSlot.sessionId) {
          const activeTask = tasks.find(t => t && String(t.id) === String(activeSlot.sessionId))
          if (activeTask) {
            const taskStatus = String(activeTask.status || '').toLowerCase()
            const turnState = String(activeTask.turnState || '').toLowerCase()
            const isWaitingApproval = taskStatus === 'approval' || Boolean(activeTask.pendingApproval)
            const isRunning = taskStatus === 'running'
            const isIdle = taskStatus === 'idle' || taskStatus === 'completed'
            const tailOut = String(activeTask.lastOutput || '').slice(-220)
            const msgLen = Array.isArray(activeTask.transcript) ? activeTask.transcript.length : 0
            const subSig = Array.isArray(activeTask.activeSubagents)
              ? activeTask.activeSubagents.map(s => `${s?.convId || ''}:${s?.status || ''}:${s?.stepCount || ''}`).join(',')
              : ''
            const sig = [
              taskStatus,
              turnState,
              activeTask.sessionRev || '',
              String(activeTask.runningSummary || '').slice(-120),
              activeTask.pendingApproval?.code || '',
              subSig,
              msgLen,
              tailOut,
            ].join('|')
            const turnEpoch = Number(relay.activeTurnStartedAt || 0)
            const existingAct = this._turnActivityMap.get(relay.id)
            const prev = existingAct && existingAct.turnEpoch === turnEpoch
              ? existingAct
              : {
                turnEpoch,
                sig: '',
                lastChangedAt: turnEpoch || now,
                lastStatus: '',
                waitingApproval: false,
                idleWithoutBlockSince: 0,
                errorSeenAt: 0,
                sawRunning: false,
                lastPersistedActivityAt: 0,
              }
            prev.lastStatus = taskStatus
            prev.waitingApproval = isWaitingApproval

            const latestText = isIdle
              ? this._extractFullAssistantReply(hostId, activeTask.id, { task: activeTask })
              : ''
            const hasFreshRelayBlock = Boolean(
              isIdle &&
              /<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(latestText) &&
              !isReplyAlreadyConsumed(relay, activeRole, latestText),
            )

            // Coordinate with pending stream-crash auto-resume timer & post-dispatch settle window:
            // NEVER burn attempt #2 or false-pause on the exact same stale error while waiting for the
            // 30s auto-resume countdown or while the freshly dispatched nudge is starting up!
            const hasPendingAutoResume = this._autoResumeTimers.has(relay.id)
            const resumeMeta = this._streamAutoResumeMeta.get(relay.id) || null
            if (hasPendingAutoResume) {
              if (hasFreshRelayBlock || isRunning) {
                this._cancelAutoResumeTimer(relay.id)
              } else {
                prev.errorSeenAt = 0
                prev.idleWithoutBlockSince = 0
                prev.sig = sig
                this._turnActivityMap.set(relay.id, prev)
                continue
              }
            }

            // Only treat error text as an upstream interruption if the task has NOT already produced
            // a valid new relay block (avoid false-pausing summaries that mention "429"/"EOF").
            const errSourceText = isIdle
              ? `${activeTask.lastError || ''}\n${activeTask.lastOutput || ''}`
              : (activeTask.lastOutput || '')
            const errSig = `${activeTask.sessionRev || ''}|${msgLen}|${errSourceText.slice(-160)}`
            let suppressStaleResumedErr = false
            if (resumeMeta) {
              if (isRunning || hasFreshRelayBlock) {
                this._streamAutoResumeMeta.delete(relay.id)
              } else if (
                isIdle &&
                errSig === resumeMeta.errSig &&
                (now - Number(resumeMeta.dispatchedAt || 0)) < Math.max(CATCHUP_SETTLE_MS, STREAM_ERR_GRACE_MS + 15_000)
              ) {
                suppressStaleResumedErr = true
              } else if (errSig !== resumeMeta.errSig) {
                this._streamAutoResumeMeta.delete(relay.id)
              }
            }
            const errHit = !hasFreshRelayBlock && !isWaitingApproval && !suppressStaleResumedErr
              ? detectQuotaOrAuthFailureText(errSourceText)
              : null

            if (errHit) {
              const sigChanged = Boolean(prev.sig && sig !== prev.sig)
              if (isRunning && sigChanged) {
                // Antigravity is still running and steps/output moved (e.g. attempt 1 retry succeeded!):
                // NEVER false-pause while the session is actively making progress!
                prev.sawRunning = true
                prev.errorSeenAt = now
                prev.lastChangedAt = now
                prev.sig = sig
                this._turnActivityMap.set(relay.id, prev)
              } else {
                if (!prev.errorSeenAt) prev.errorSeenAt = now
                prev.sig = sig
                if (isRunning) prev.sawRunning = true
                this._turnActivityMap.set(relay.id, prev)
                const errGraceMs = isRunning ? RUNNING_STREAM_ERR_FREEZE_MS : STREAM_ERR_GRACE_MS
                if (now - prev.errorSeenAt >= errGraceMs) {
                  this._turnActivityMap.delete(relay.id)
                  if (isIdle && errHit.code === 'STREAM_INTERRUPTED') {
                    this._pauseIfQuotaOrAuthError(relay, errSourceText, activeRole, { errSig })
                  } else {
                    const isAuth = errHit.code === 'GIT_AUTH_REQUIRED'
                    this.store.pause(relay.id, {
                      status: isAuth ? RELAY_STATUS.PAUSED_AUTH_OR_ENV : RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA,
                      code: errHit.code,
                      reason: errHit.message,
                    })
                    this._pushPhoneAlert({
                      title: `⚠️ 本轮执行中断 · ${relay.title}`,
                      body: errHit.message,
                      relayId: relay.id,
                    })
                    this._notifyStateChanged('relay_stream_error')
                  }
                }
              }
            } else {
              prev.errorSeenAt = 0
              if (isWaitingApproval) {
                // Waiting for human approval on phone: never treat as stalled or idle-finished!
                prev.sawRunning = true
                prev.sig = sig
                prev.lastChangedAt = now
                prev.idleWithoutBlockSince = 0
              } else if (isRunning) {
                prev.sawRunning = true
                prev.idleWithoutBlockSince = 0
                if (sig !== prev.sig) {
                  prev.sig = sig
                  prev.lastChangedAt = now
                  if (now - (prev.lastPersistedActivityAt || 0) >= ACTIVITY_PERSIST_INTERVAL_MS) {
                    prev.lastPersistedActivityAt = now
                    this.store.update(relay.id, r => { r.lastActivityAt = now })
                  }
                }
              }
              this._turnActivityMap.set(relay.id, prev)
            }

            // Session-state-driven completion & fast-interruption catch-up:
            // ONLY trigger if either we observed running->idle in this turn OR at least
            // CATCHUP_SETTLE_MS (20s) has elapsed since dispatch (eliminates stale-idle race!).
            const settledForCatchup = prev.sawRunning || (turnEpoch > 0 && now - turnEpoch >= CATCHUP_SETTLE_MS)
            if (isIdle && settledForCatchup && !this._completingRelays.has(relay.id) && !errHit) {
              if (hasFreshRelayBlock) {
                prev.idleWithoutBlockSince = 0
                void this.handleTaskCompleted({ hostId, task: activeTask }).catch(err => {
                  this.logger?.warn?.(`[relay] handleTaskCompleted error relay=${relay.id}: ${err?.message || err}`)
                })
              } else if (prev.sawRunning) {
                // PocketAgents confirmed the session ran and genuinely stopped (idle/interrupted)
                // without surfacing a relay block in the heartbeat summary. Wait IDLE_NO_HANDOFF_GRACE_MS
                // for transcript flush / brief retry, then hydrate full transcript and either consume
                // a truncated handoff block or pause cleanly with the real reason instead of waiting 8 min!
                if (!prev.idleWithoutBlockSince) prev.idleWithoutBlockSince = now
                this._turnActivityMap.set(relay.id, prev)
                if (now - prev.idleWithoutBlockSince >= IDLE_NO_HANDOFF_GRACE_MS) {
                  prev.idleWithoutBlockSince = 0
                  this._turnActivityMap.set(relay.id, prev)
                  void this.handleTaskCompleted({ hostId, task: activeTask }).catch(err => {
                    this.logger?.warn?.(`[relay] handleTaskCompleted (grace) error relay=${relay.id}: ${err?.message || err}`)
                  })
                }
              }
            }
          }
        }
      }

      // 1b. Auto-heal PAUSED_TIMEOUT_OR_QUOTA if the bound role's session recovered on its own
      // and emitted a fresh, unconsumed structured relay block! (Never overrides manual/max/dispute pauses.)
      if (
        relay.status === RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA &&
        (relay.nextTurnRole === 'builder' || relay.nextTurnRole === 'verifier') &&
        !this._completingRelays.has(relay.id)
      ) {
        const healRole = relay.nextTurnRole
        const healSlot = relay[healRole]
        if (healSlot?.hostId === hostId && healSlot?.sessionId) {
          const healTask = tasks.find(t => t && !t.ownerMemberId && String(t.id) === healSlot.sessionId)
          const healStatus = String(healTask?.status || '').toLowerCase()
          const healIdle = healStatus === 'idle' || healStatus === 'completed'
          if (healTask && healIdle) {
            const latestText = this._extractFullAssistantReply(hostId, healTask.id, { task: healTask })
            const expectedMarker = healRole === 'verifier'
              ? /<<<(?:RELAY|AGENT_BOARD)_(?:REVIEW|DISPUTE|BLOCKER)\b/i
              : /<<<(?:RELAY|AGENT_BOARD)_(?:HANDOFF|DISPUTE|BLOCKER)\b/i
            if (expectedMarker.test(latestText) && !isReplyAlreadyConsumed(relay, healRole, latestText)) {
              this.store.update(relay.id, r => {
                r.status = RELAY_STATUS.ACTIVE
                r.pauseCode = ''
                r.pauseReason = ''
                r.pauseDetail = ''
                r.silentGuards.push({
                  code: 'AUTO_HEAL_AFTER_RETRY',
                  message: '上游自动重试已恢复并交出完整结果，已自动解冻继续接力',
                  at: now,
                })
                r.lastActivityAt = now
                r.updatedAt = now
              })
              this._notifyStateChanged('relay_auto_healed')
              void this.handleTaskCompleted({ hostId, task: healTask }).catch(err => {
                this.logger?.warn?.(`[relay] handleTaskCompleted (auto-heal) error relay=${relay.id}: ${err?.message || err}`)
              })
            }
          }
        }
      }

      // 1c. Live merge-to-main tracking: once builder completes merging, record commit SHA and mark merged
      if (
        relay.status === RELAY_STATUS.APPROVED &&
        relay.cleanupStatus?.mergeState === 'merging' &&
        relay.builder?.hostId === hostId &&
        relay.builder?.sessionId
      ) {
        const mergeTask = tasks.find(t => t && !t.ownerMemberId && String(t.id) === relay.builder.sessionId)
        if (mergeTask) {
          const mStatus = String(mergeTask.status || '').toLowerCase()
          const mergeReqAt = Number(relay.cleanupStatus.mergeRequestedAt || 0)
          const mergeTrackKey = `${relay.id}:merge`
          const prevM = this._turnActivityMap.get(mergeTrackKey) || { sawRunning: false, mergeReqAt }
          if (prevM.mergeReqAt !== mergeReqAt) {
            prevM.sawRunning = false
            prevM.mergeReqAt = mergeReqAt
          }
          if (mStatus === 'running') {
            prevM.sawRunning = true
            this._turnActivityMap.set(mergeTrackKey, prevM)
          } else if (
            (mStatus === 'idle' || mStatus === 'completed') &&
            (prevM.sawRunning || (Number(mergeTask.updatedAt || 0) > mergeReqAt + 1000))
          ) {
            const replyText = this._extractFullAssistantReply(hostId, mergeTask.id, { task: mergeTask })
            if (/(?:合并|merge|merged|pull\s+request|\bPR\b)/i.test(replyText)) {
              const sha = extractMergeCommitSha(replyText, relay.lastCommitSha)
              const firstLine = replyText.split(/\r?\n/).map(s => s.trim()).find(Boolean) || ''
              this.store.markMerged(relay.id, { commitSha: sha, summary: firstLine.slice(0, 180) })
              this._turnActivityMap.delete(mergeTrackKey)
              this._pushPhoneAlert({
                title: `✅ 已合并到 ${relay.baseBranch || 'main'}${sha ? ` (${sha})` : ''} · ${relay.title}`,
                body: firstLine.slice(0, 140) || '分支已安全合并完成，可随时在首页「🔁 闭环」查看报告。',
                relayId: relay.id,
              })
              this._notifyStateChanged('relay_merged')
            }
          }
        }
      }

      // 2. Auto-resume WAITING_HOST_ONLINE when target host comes back online!
      if (
        relay.status === RELAY_STATUS.WAITING_HOST_ONLINE &&
        relay.waitingForHostId === hostId &&
        this._isHostOnline(record)
      ) {
        const role = relay.nextTurnRole === 'verifier' ? 'verifier' : 'builder'
        this.store.update(relay.id, r => {
          const resumeInScoping =
            r.startMode === 'scoping' && !r.contract?.confirmed && r.currentRound === 0 && (r.turns || []).length === 0
          r.status = resumeInScoping ? RELAY_STATUS.SCOPING : RELAY_STATUS.ACTIVE
          r.pauseCode = ''
          r.pauseReason = ''
          r.waitingForHostId = ''
          r.activeTurnStartedAt = now
        })
        const fresh = this.store.get(relay.id)
        const latestHandoff = [...fresh.turns].reverse().find(t => t.kind === 'handoff') || null
        const latestReview = [...fresh.turns].reverse().find(t => t.kind === 'review') || null
        const preservedNote = this.store.getPendingHumanNoteText(fresh)
        const prompt = fresh.status === RELAY_STATUS.SCOPING
          ? `${buildScopingPrompt(fresh)}${preservedNote ? `\n\n【用户补充要求】：${preservedNote}` : ''}`
          : role === 'verifier'
            ? buildVerifierPrompt(fresh, { latestHandoff, humanNote: preservedNote })
            : buildBuilderPrompt(fresh, { latestReview, humanNote: preservedNote })
        void this._dispatchToRole(fresh, role, prompt, { dispatchTag: 'host_back_online' })
      }
    }
  }

  handleUserSpoke({ hostId = '', agentId = '' } = {}) {
    const match = this.store.findBySession(hostId, agentId)
    if (!match) return false
    const { relay, role } = match
    if (relay.status !== RELAY_STATUS.ACTIVE && relay.status !== RELAY_STATUS.SCOPING) return false
    const label = role === 'builder' ? '开发机' : '验收机'
    this.store.pause(relay.id, {
      status: RELAY_STATUS.PAUSED_USER_TAKEOVER,
      code: 'USER_TAKEOVER',
      reason: `检测到你亲自在${label}对话里发了消息，已自动暂停接力避免抢键盘；聊完点「恢复自动接力」即可继续。`,
    })
    this._notifyStateChanged('relay_user_takeover')
    return true
  }

  async handleTaskCompleted(payload = {}) {
    const task = payload?.task && typeof payload.task === 'object' ? payload.task : null
    const hostId = String(payload?.hostId || '').trim()
    const agentId = String(payload?.agentId || task?.id || '').trim()
    if (!hostId || !agentId) return { handled: false }

    let lastOutput = this._extractFullAssistantReply(hostId, agentId, {
      task,
      fallbackOutput: payload?.lastOutput || payload?.summary || '',
    })
    const fullTranscriptText = Array.isArray(task?.transcript)
      ? task.transcript.map(m => m?.text || '').join('\n')
      : ''

    // Try direct match first; if not bound yet, try resolving pendingTag from payload/transcript
    let match = this.store.findBySession(hostId, agentId)
    if (!match) {
      const searchCorpus = `${fullTranscriptText}\n${lastOutput}`
      for (const r of this.store.listAll()) {
        if (r.builder?.hostId === hostId && !r.builder.sessionId && r.builder.pendingTag && searchCorpus.includes(r.builder.pendingTag)) {
          this.store.update(r.id, x => { x.builder.sessionId = agentId })
          match = { relay: this.store.get(r.id), role: 'builder' }
          break
        }
        if (r.verifier?.hostId === hostId && !r.verifier.sessionId && r.verifier.pendingTag && searchCorpus.includes(r.verifier.pendingTag)) {
          this.store.update(r.id, x => { x.verifier.sessionId = agentId })
          match = { relay: this.store.get(r.id), role: 'verifier' }
          break
        }
      }
    }
    if (!match) return { handled: false }

    const { relay, role } = match
    // Live merge completion hook: if boss clicked "合并到 main" and builder just finished merging
    if (
      relay.status === RELAY_STATUS.APPROVED &&
      relay.cleanupStatus?.mergeState === 'merging' &&
      role === 'builder'
    ) {
      const hydratedMergeText = await this._hydrateFullReplyIfTruncated(hostId, agentId, lastOutput, task)
      if (/(?:合并|merge|merged|pull\s+request|\bPR\b)/i.test(hydratedMergeText)) {
        const sha = extractMergeCommitSha(hydratedMergeText, relay.lastCommitSha)
        const firstLine = hydratedMergeText.split(/\r?\n/).map(s => s.trim()).find(Boolean) || ''
        this.store.markMerged(relay.id, { commitSha: sha, summary: firstLine.slice(0, 180) })
        this._turnActivityMap.delete(`${relay.id}:merge`)
        this._pushPhoneAlert({
          title: `✅ 已合并到 ${relay.baseBranch || 'main'}${sha ? ` (${sha})` : ''} · ${relay.title}`,
          body: firstLine.slice(0, 140) || '分支已安全合并完成，可随时在首页「🔁 闭环」查看报告。',
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_merged')
        return { handled: true, action: 'merged_to_main', commitSha: sha }
      }
      return { handled: false, ignored: 'status=APPROVED_MERGING' }
    }

    // Auto-heal PAUSED_TIMEOUT_OR_QUOTA if active role recovered & emitted a fresh unconsumed relay block
    if (
      relay.status === RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA &&
      role === relay.nextTurnRole &&
      !this._completingRelays.has(relay.id)
    ) {
      const expectedMarker = role === 'verifier'
        ? /<<<(?:RELAY|AGENT_BOARD)_(?:REVIEW|DISPUTE|BLOCKER)\b/i
        : /<<<(?:RELAY|AGENT_BOARD)_(?:HANDOFF|DISPUTE|BLOCKER)\b/i
      if (expectedMarker.test(lastOutput) && !isReplyAlreadyConsumed(relay, role, lastOutput)) {
        const now = this.now()
        this.store.update(relay.id, r => {
          r.status = RELAY_STATUS.ACTIVE
          r.pauseCode = ''
          r.pauseReason = ''
          r.pauseDetail = ''
          r.silentGuards.push({
            code: 'AUTO_HEAL_AFTER_RETRY',
            message: '上游自动重试已恢复并交出完整结果，已自动解冻继续接力',
            at: now,
          })
          r.lastActivityAt = now
          r.updatedAt = now
        })
        this._notifyStateChanged('relay_auto_healed')
      }
    }

    const activeRelay = this.store.get(relay.id)
    if (!activeRelay || (activeRelay.status !== RELAY_STATUS.ACTIVE && activeRelay.status !== RELAY_STATUS.SCOPING)) {
      return { handled: false, ignored: `status=${activeRelay?.status || relay.status}` }
    }
    if (this._completingRelays.has(relay.id)) {
      return { handled: false, ignored: 'in_flight' }
    }

    this._completingRelays.add(relay.id)
    try {
      lastOutput = await this._hydrateFullReplyIfTruncated(hostId, agentId, lastOutput, task)
      if (!lastOutput) return { handled: false }

      // Re-fetch fresh state after optional async hydration
      const freshRelay = this.store.get(relay.id)
      if (!freshRelay || (freshRelay.status !== RELAY_STATUS.ACTIVE && freshRelay.status !== RELAY_STATUS.SCOPING)) {
        return { handled: false, ignored: `status=${freshRelay?.status || 'gone'}` }
      }
      if (freshRelay.status === RELAY_STATUS.ACTIVE && freshRelay.nextTurnRole !== role) {
        return { handled: false, ignored: `wrong_turn_role:${freshRelay.nextTurnRole}` }
      }

      // Deduplicate by content fingerprint (independent of currentRound!) so an earlier round's
      // stale reply can NEVER be re-consumed in a later round.
      if (isReplyAlreadyConsumed(freshRelay, role, lastOutput)) {
        return { handled: false, ignored: 'already_consumed_reply' }
      }
      const sig = `${freshRelay.currentRound}:${role}:${lastOutput.slice(0, 120)}:${lastOutput.length}`
      if (freshRelay.lastTurnSignature === sig) {
        return { handled: false, ignored: 'duplicate_sig' }
      }
      const prevSig = freshRelay.lastTurnSignature
      const prevConsumedEntry = freshRelay.lastConsumedReplyByRole?.[role] || null
      this.store.update(freshRelay.id, r => {
        r.lastTurnSignature = sig
        if (!r.lastConsumedReplyByRole || typeof r.lastConsumedReplyByRole !== 'object') {
          r.lastConsumedReplyByRole = { builder: null, verifier: null }
        }
        r.lastConsumedReplyByRole[role] = {
          full: makeReplyFingerprint(lastOutput),
          prefix: makeReplyPrefix(lastOutput),
          blockFp: extractRawRelayBlockText(lastOutput),
          len: String(lastOutput || '').trim().length,
        }
      })

      try {
        return await this._processCompletedTurn(freshRelay, role, lastOutput)
      } catch (err) {
        const errCode = String(err?.code || 'RELAY_GUARD_ERROR')
        const errMsg = String(err?.message || '双机接力校验异常，已安全暂停')
        const isDeterministicGuard = err instanceof RelayGuardError
        this.logger?.warn?.(`[relay] turn guard/process error relay=${freshRelay.id} role=${role} code=${errCode}: ${errMsg}`)
        // Only roll back consumed fingerprint on transient non-guard failures; keep deterministic
        // RelayGuardError replies marked consumed so clicking Resume won't loop on the exact same bad reply.
        if (!isDeterministicGuard) {
          this.store.update(freshRelay.id, r => {
            r.lastTurnSignature = prevSig
            if (r.lastConsumedReplyByRole && typeof r.lastConsumedReplyByRole === 'object') {
              r.lastConsumedReplyByRole[role] = prevConsumedEntry
            }
          })
        }
        const pauseStatus = errCode === 'MAX_ROUNDS_REACHED'
          ? RELAY_STATUS.PAUSED_MAX_ROUNDS
          : RELAY_STATUS.PAUSED_MANUAL
        this.store.pause(freshRelay.id, {
          status: pauseStatus,
          code: errCode,
          reason: errMsg,
        })
        this._pushPhoneAlert({
          title: `⚠️ 接力规则拦截 · ${freshRelay.title}`,
          body: errMsg,
          relayId: freshRelay.id,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, paused: errCode, error: errMsg }
      }
    } finally {
      this._completingRelays.delete(relay.id)
    }
  }

  _pauseIfQuotaOrAuthError(relay, lastOutput, role = '', { errSig = '' } = {}) {
    const infraErr = detectQuotaOrAuthFailureText(lastOutput)
    if (!infraErr) return null
    const targetRole = role || (relay.nextTurnRole === 'verifier' ? 'verifier' : 'builder')
    // Stream interruption auto-resume: up to MAX_STREAM_CRASH_AUTO_RESUMES_PER_TURN free nudges
    // instead of freezing dead for hours when local proxy drops TCP/EOF!
    if (infraErr.code === 'STREAM_INTERRUPTED') {
      // Never burn another attempt if an auto-resume countdown is already armed for this relay!
      if (this._autoResumeTimers.has(relay.id)) {
        return { handled: true, action: 'stream_auto_resume_pending' }
      }
    }
    if (
      infraErr.code === 'STREAM_INTERRUPTED' &&
      Number(relay.turnStreamAutoResumeCount || 0) < MAX_STREAM_CRASH_AUTO_RESUMES_PER_TURN
    ) {
      const attempt = Number(relay.turnStreamAutoResumeCount || 0) + 1
      const capturedErrSig = errSig || String(lastOutput || '').slice(-160)
      this.store.update(relay.id, r => {
        r.turnStreamAutoResumeCount = attempt
        r.metrics.streamAutoResumeCount = Number(r.metrics.streamAutoResumeCount || 0) + 1
        r.activeTurnStartedAt = this.now()
        r.silentGuards.push({
          round: r.currentRound + 1,
          code: 'STREAM_CRASH_AUTO_RESUME',
          message: `检测到上游断流中断（第 ${attempt}/${MAX_STREAM_CRASH_AUTO_RESUMES_PER_TURN} 次），${Math.round(this.streamCrashAutoResumeDelayMs / 1000)} 秒后自动续写未完成部分（不扣轮次）`,
          at: this.now(),
        })
        if (r.silentGuards.length > 20) r.silentGuards = r.silentGuards.slice(-20)
      })
      const cleanErrHint = String(infraErr.message || '').replace(/，已自动暂停[；;。]?.*$/, '')
      this.store.recordEvent(relay.id, {
        level: 'guard',
        code: 'STREAM_CRASH_AUTO_RESUME',
        role: targetRole,
        message: `触发断流自动续写 #${attempt}（不扣轮次）：${cleanErrHint || '上游模型连接中断'}，已自动续接未完成进度`,
      })
      this._notifyStateChanged('relay_stream_auto_resume')

      const runResume = () => {
        this._autoResumeTimers.delete(relay.id)
        const latest = this.store.get(relay.id)
        if (!latest || (latest.status !== RELAY_STATUS.ACTIVE && latest.status !== RELAY_STATUS.SCOPING)) return
        if (this._isRoleTaskCurrentlyRunning(latest, targetRole)) return
        const dispatchNow = this.now()
        this._turnActivityMap.delete(relay.id)
        this._streamAutoResumeMeta.set(relay.id, {
          dispatchedAt: dispatchNow,
          errSig: capturedErrSig,
          attempt,
        })
        this.store.update(relay.id, r => {
          r.activeTurnStartedAt = dispatchNow
        })
        const preservedNote = this.store.getPendingHumanNoteText(latest)
        const nudgePrompt = buildStreamCrashResumePrompt(latest, targetRole, {
          humanNote: preservedNote,
          attempt,
          errHint: infraErr.message,
        })
        void this._dispatchToRole(latest, targetRole, nudgePrompt, { dispatchTag: `stream_resume_${attempt}` })
      }

      this._cancelAutoResumeTimer(relay.id)
      if (this.streamCrashAutoResumeDelayMs <= 0) {
        runResume()
      } else {
        const timer = setTimeout(runResume, this.streamCrashAutoResumeDelayMs)
        timer.unref?.()
        this._autoResumeTimers.set(relay.id, timer)
      }
      return { handled: true, action: 'stream_auto_resume', attempt }
    }

    const isAuth = infraErr.code === 'GIT_AUTH_REQUIRED'
    this.store.pause(relay.id, {
      status: isAuth ? RELAY_STATUS.PAUSED_AUTH_OR_ENV : RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA,
      code: infraErr.code,
      reason: infraErr.message,
    })
    this._pushPhoneAlert({
      title: `${isAuth ? '🔑 缺拉取权限' : '⚠️ 模型额度/限流'} · ${relay.title}`,
      body: infraErr.message,
      relayId: relay.id,
    })
    this._notifyStateChanged('relay_paused')
    return { handled: true, paused: infraErr.code }
  }

  async _tryProtocolSelfHeal(relay, role, reason = '') {
    if (Number(relay.turnProtocolHealCount || 0) >= MAX_PROTOCOL_SELF_HEALS_PER_TURN) {
      return null
    }
    const nextCount = Number(relay.turnProtocolHealCount || 0) + 1
    const reasonZhMap = {
      MISSING_BLOCK: '缺少交接卡片',
      INVALID_JSON: '格式解析失败',
      MISSING_FIELDS: '缺少必填字段',
      UNSUPPORTED_VERDICT: '验收结论无效',
    }
    const reasonLabel = reasonZhMap[String(reason || '').trim()] || '缺少交接卡片'
    const msg = `${role === 'verifier' ? '验收机' : '开发机'}回复遗漏标准交接格式（${reasonLabel}），已 0 轮次静默提醒补发，未打扰老板`
    this.store.update(relay.id, r => {
      r.turnProtocolHealCount = nextCount
      r.metrics.autoHealCount = Number(r.metrics.autoHealCount || 0) + 1
      r.activeTurnStartedAt = this.now()
      r.silentGuards.push({
        round: r.currentRound + 1,
        code: 'PROTOCOL_SELF_HEAL',
        message: msg,
        at: this.now(),
      })
      if (r.silentGuards.length > 20) r.silentGuards = r.silentGuards.slice(-20)
    })
    this.store.recordEvent(relay.id, {
      level: 'guard',
      code: 'PROTOCOL_SELF_HEAL',
      role,
      message: msg,
    })
    const fresh = this.store.get(relay.id)
    const healPrompt = buildProtocolHealPrompt(fresh, role, reason)
    await this._dispatchToRole(fresh, role, healPrompt, { dispatchTag: `protocol_heal_${nextCount}` })
    return { handled: true, action: 'protocol_self_heal' }
  }

  async _processCompletedTurn(relay, role, lastOutput) {
    // ---------- Phase 0: Scoping ----------
    if (relay.status === RELAY_STATUS.SCOPING && role === 'builder') {
      const parsed = extractRelayBlock(lastOutput, ['contract', 'blocker'])
      if (!parsed.ok) {
        const infraPaused = this._pauseIfQuotaOrAuthError(relay, lastOutput, 'builder')
        if (infraPaused) return infraPaused
        const healed = await this._tryProtocolSelfHeal(relay, 'builder', parsed.reason)
        if (healed) return healed
        this.store.pause(relay.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'MISSING_CONTRACT',
          reason: `开发机回复缺少结构化范围区块（${parsed.reason}），已暂停等待检查或重试。`,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, paused: 'MISSING_CONTRACT' }
      }
      if (parsed.kind === 'blocker') {
        return this._handleBlockerBlock(relay, parsed.data)
      }
      try {
        this.store.recordScopeProposal(relay.id, {
          acceptanceCriteria: parsed.data.acceptance_criteria || parsed.data.acceptanceCriteria || [],
          nonGoals: parsed.data.non_goals || parsed.data.nonGoals || [],
          aestheticAnchor: parsed.data.aesthetic_anchor || parsed.data.aestheticAnchor || '',
          summary: parsed.data.summary || '',
        })
        this._pushPhoneAlert({
          title: `📋 请确认改造范围 · ${relay.title}`,
          body: '开发机已起草验收标准与不做清单，点开确认后立刻开始第 1 轮。',
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_scope_ready')
        return { handled: true, status: RELAY_STATUS.WAITING_SCOPE_CONFIRM }
      } catch (err) {
        this.store.pause(relay.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'CONTRACT_INVALID',
          reason: err.message,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, paused: 'CONTRACT_INVALID' }
      }
    }

    // ---------- Active Turn: Builder ----------
    if (role === 'builder') {
      if (relay.nextTurnRole !== 'builder') {
        return { handled: false, ignored: 'not_builder_turn' }
      }
      const parsed = extractRelayBlock(lastOutput, ['handoff', 'dispute', 'blocker'])
      if (!parsed.ok) {
        const infraPaused = this._pauseIfQuotaOrAuthError(relay, lastOutput, 'builder')
        if (infraPaused) return infraPaused
        const healed = await this._tryProtocolSelfHeal(relay, 'builder', parsed.reason)
        if (healed) return healed
        this.store.pause(relay.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'MISSING_HANDOFF',
          reason: `开发机回复缺少 <<<RELAY_HANDOFF>>> 交接区块，已安全暂停防止盲目唤醒验收机。`,
        })
        this._pushPhoneAlert({
          title: `⚠️ 开发机未交接 · ${relay.title}`,
          body: '回复缺少标准交接单，已暂停等待你点重试或查看原文。',
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, paused: 'MISSING_HANDOFF' }
      }
      if (parsed.kind === 'dispute') {
        this.store.recordDispute(relay.id, {
          role: 'builder',
          builderClaim: parsed.data.builder_claim || parsed.data.builderClaim || parsed.data.summary || '',
          verifierClaim: parsed.data.verifier_claim || parsed.data.verifierClaim || '',
        })
        this._pushPhoneAlert({
          title: `⚖️ 双机意见分歧请裁决 · ${relay.title}`,
          body: '开发机与验收机对修改范围有分歧，点开 1 秒拍板。',
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_dispute')
        return { handled: true, paused: 'DISPUTE' }
      }
      if (parsed.kind === 'blocker') {
        return this._handleBlockerBlock(relay, parsed.data)
      }

      const handoffRes = this.store.submitHandoff(relay.id, {
        summary: parsed.data.summary,
        changedFiles: parsed.data.changed_files || parsed.data.changedFiles || [],
        commitSha: parsed.data.commit_sha || parsed.data.commitSha || parsed.data.sha || '',
        gitBranch: parsed.data.git_branch || parsed.data.gitBranch || '',
        buildStatus: parsed.data.build_status || parsed.data.buildStatus || '',
        verificationHint: parsed.data.verification_hint || parsed.data.verificationHint || '',
        gitRepoUrl: parsed.data.git_repo_url || parsed.data.gitRepoUrl || '',
      })

      if (handoffRes.action === 'max_rounds' || handoffRes.action === 'escalated') {
        this._pushPhoneAlert({
          title: `${handoffRes.action === 'max_rounds' ? `⏹ 已满 ${handoffRes.relay.maxRounds} 轮` : '🛑 触发防空转熔断'} · ${relay.title}`,
          body: handoffRes.notice,
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, action: handoffRes.action }
      }

      // Host-side deterministic git push BEFORE waking Verifier (eliminates SSH sandbox popups & forgotten push!)
      const pushOut = await this._pushBuilderBranchFromHost(handoffRes.relay)
      if (!pushOut.ok) {
        return { handled: true, paused: 'HOST_GIT_PUSH_FAILED', error: pushOut.error }
      }

      const fresh = this.store.get(relay.id)
      const latestHandoff = [...fresh.turns].reverse().find(t => t.kind === 'handoff') || null
      const vPrompt = buildVerifierPrompt(fresh, {
        latestHandoff,
        humanNote: this.store.getPendingHumanNoteText(fresh),
      })
      await this._dispatchToRole(fresh, 'verifier', vPrompt, { dispatchTag: `verify_r${fresh.currentRound + 1}` })
      return { handled: true, action: 'dispatched_verifier' }
    }

    // ---------- Active Turn: Verifier ----------
    if (role === 'verifier') {
      if (relay.nextTurnRole !== 'verifier') {
        return { handled: false, ignored: 'not_verifier_turn' }
      }
      const parsed = extractRelayBlock(lastOutput, ['review', 'dispute', 'blocker'])
      if (!parsed.ok) {
        const infraPaused = this._pauseIfQuotaOrAuthError(relay, lastOutput, 'verifier')
        if (infraPaused) return infraPaused
        const healed = await this._tryProtocolSelfHeal(relay, 'verifier', parsed.reason)
        if (healed) return healed
        this.store.pause(relay.id, {
          status: RELAY_STATUS.PAUSED_MANUAL,
          code: 'MISSING_REVIEW',
          reason: `验收机回复缺少 <<<RELAY_REVIEW>>> 验收区块，已安全暂停。`,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, paused: 'MISSING_REVIEW' }
      }
      if (parsed.kind === 'dispute') {
        this.store.recordDispute(relay.id, {
          role: 'verifier',
          builderClaim: parsed.data.builder_claim || parsed.data.builderClaim || '',
          verifierClaim: parsed.data.verifier_claim || parsed.data.verifierClaim || parsed.data.summary || '',
        })
        this._pushPhoneAlert({
          title: `⚖️ 双机意见分歧请裁决 · ${relay.title}`,
          body: '开发机与验收机对修改范围有分歧，点开 1 秒拍板。',
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_dispute')
        return { handled: true, paused: 'DISPUTE' }
      }
      if (parsed.kind === 'blocker') {
        return this._handleBlockerBlock(relay, parsed.data)
      }

      const revRes = this.store.submitReview(relay.id, {
        verdict: parsed.data.verdict,
        summary: parsed.data.summary,
        issues: parsed.data.issues || [],
        passedItems: parsed.data.passed_items || parsed.data.passedItems || [],
        screenshots: parsed.data.screenshots || [],
        videoPath: parsed.data.video_path || parsed.data.videoPath || '',
        telemetry: parsed.data.telemetry || null,
        bossReport: parsed.data.boss_report || parsed.data.bossReport || null,
      })

      if (revRes.action === 'retry_evidence') {
        const fresh = revRes.relay
        const latestHandoff = [...fresh.turns].reverse().find(t => t.kind === 'handoff') || null
        const retryPrompt = buildVerifierPrompt(fresh, {
          latestHandoff,
          evidenceRetry: revRes.missingTitles,
        })
        await this._dispatchToRole(fresh, 'verifier', retryPrompt, { dispatchTag: `retry_evidence_r${fresh.currentRound + 1}` })
        return { handled: true, action: 'retry_evidence' }
      }

      if (revRes.action === 'approved') {
        this._pushPhoneAlert({
          title: `✅ 验收通过（${revRes.relay.currentRound}/${revRes.relay.maxRounds} 轮）· ${relay.title}`,
          body: revRes.notice,
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_approved')
        return { handled: true, action: 'approved' }
      }

      if (revRes.action === 'max_rounds' || revRes.action === 'escalated') {
        this._pushPhoneAlert({
          title: `${revRes.action === 'max_rounds' ? `⏹ 已满 ${revRes.relay.maxRounds} 轮` : '🛑 触发防空转熔断'} · ${relay.title}`,
          body: revRes.notice,
          relayId: relay.id,
        })
        this._notifyStateChanged('relay_paused')
        return { handled: true, action: revRes.action }
      }

      const fresh = revRes.relay
      const latestReview = [...fresh.turns].reverse().find(t => t.kind === 'review') || null
      // Cross-host screenshot forwarding: fetch Verifier's error screenshots so Builder sees them directly!
      const forwardedAttachments = await this._fetchForwardedVerifierScreenshots(fresh, parsed.data.screenshots || [])
      const bPrompt = buildBuilderPrompt(fresh, {
        latestReview,
        humanNote: this.store.getPendingHumanNoteText(fresh),
        forwardedScreenshotCount: forwardedAttachments.length,
      })
      await this._dispatchToRole(fresh, 'builder', bPrompt, {
        attachments: forwardedAttachments,
        dispatchTag: `fix_r${fresh.currentRound + 1}`,
      })
      return { handled: true, action: 'dispatched_builder', forwardedScreenshots: forwardedAttachments.length }
    }

    return { handled: false }
  }

  _handleBlockerBlock(relay, data = {}) {
    const code = String(data.code || 'ENV_MISSING').trim().toUpperCase()
    const message = String(data.message || '验收机缺少运行依赖或密钥配置，已暂停等待处理。').trim()
    this.store.pause(relay.id, {
      status: RELAY_STATUS.PAUSED_AUTH_OR_ENV,
      code,
      reason: message,
      detail: String(data.hint || data.detail || ''),
    })
    this._pushPhoneAlert({
      title: `🔑 验收受阻需协助 · ${relay.title}`,
      body: message,
      relayId: relay.id,
    })
    this._notifyStateChanged('relay_paused')
    return { handled: true, paused: code }
  }

  runWatchdog(now = this.now()) {
    let changed = this.store.autoSettleExpired(now)
    for (const r of this.store.listAll()) {
      if (r.status !== RELAY_STATUS.ACTIVE && r.status !== RELAY_STATUS.SCOPING) continue
      const activeRole = r.nextTurnRole === 'verifier' ? 'verifier' : 'builder'
      const activeSlot = r[activeRole]
      const hostRec = activeSlot?.hostId ? this.hub?.hosts?.get?.(activeSlot.hostId) : null
      const liveTasks = Array.isArray(hostRec?.bridgeState?.tasks) ? hostRec.bridgeState.tasks : []
      const liveTask = activeSlot?.sessionId
        ? liveTasks.find(t => t && !t.ownerMemberId && String(t.id) === String(activeSlot.sessionId))
        : null
      const liveStatus = String(liveTask?.status || '').toLowerCase()
      const act = this._turnActivityMap.get(r.id)

      // 1. If PocketAgents reports the session is waiting for human approval on phone OR waiting on
      //    a scheduled stream-crash auto-resume countdown, NEVER false-timeout!
      if (liveStatus === 'approval' || Boolean(liveTask?.pendingApproval) || act?.waitingApproval || this._autoResumeTimers.has(r.id)) {
        if (act) act.lastChangedAt = now
        continue
      }

      // 2. Session-state-driven stall detection (NO arbitrary 25-min hard ceiling while actively running!):
      //    Only pause if there has been ZERO real progress (no sessionRev / runningSummary / output / subagent
      //    advancement) for >= turnTimeoutMs (default 8 min), or the host went offline / session never started.
      const turnStartedAt = Number(r.activeTurnStartedAt || r.lastActivityAt || r.updatedAt || 0)
      const lastProgress = Math.max(turnStartedAt, Number(act?.lastChangedAt || 0))
      const stalledTooLong = lastProgress > 0 && now - lastProgress >= this.turnTimeoutMs
      if (stalledTooLong) {
        const roleLabel = activeRole === 'verifier' ? '验收机' : '开发机'
        const hostOffline = Boolean(hostRec && !this._isHostOnline(hostRec))
        const idleMins = Math.round(this.turnTimeoutMs / 60_000)
        this.store.pause(r.id, {
          status: hostOffline ? RELAY_STATUS.WAITING_HOST_ONLINE : RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA,
          code: hostOffline ? 'HOST_OFFLINE' : 'TURN_TIMEOUT',
          waitingForHostId: hostOffline ? (activeSlot?.hostId || '') : '',
          reason: hostOffline
            ? `${roleLabel}（${activeSlot?.hostName || activeSlot?.hostId}）已离线，待其上线后将自动续跑。`
            : `${roleLabel} 连续 ${idleMins} 分钟无新步骤进展，已自动暂停防止空等；可一键重试或切换模型。`,
        })
        this._turnActivityMap.delete(r.id)
        this._pushPhoneAlert({
          title: hostOffline ? `🔌 ${roleLabel}已离线 · ${r.title}` : `⏱ 本轮无进展暂停 · ${r.title}`,
          body: hostOffline
            ? `${activeSlot?.hostName || roleLabel} 上线后将自动继续接力。`
            : `${roleLabel} 连续 ${idleMins} 分钟无新进展，已暂停，点开可一键重试或换模型。`,
          relayId: r.id,
        })
        changed = true
      }
    }
    if (changed) this._notifyStateChanged('relay_watchdog')
    return changed
  }

  // ---------- Boss Actions ----------

  async confirmScope(id, params = {}) {
    if (this._dispatchLocks.has(id)) {
      this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: true })
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '✅ 正在确认范围并启动第 1 轮，请勿重复点击',
      }
    }
    const existing = this.store.get(id)
    if (existing && existing.status === RELAY_STATUS.ACTIVE && existing.contract?.confirmed) {
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '✅ 范围已确认，第 1 轮已在运行中',
      }
    }
    this._dispatchLocks.add(id)
    try {
      const relay = this.store.confirmScope(id, params)
      const prompt = buildBuilderPrompt(relay, { humanNote: params.note || '' })
      await this._dispatchToRole(relay, 'builder', prompt)
      return { ok: true, relay: this.getRelayDetail(id) }
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || 'ERROR' }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  async intervene(id, { message = '', addNonGoal = '', extraRounds = 0 } = {}) {
    const relay = this.store.get(id)
    if (!relay) return { ok: false, error: '找不到该接力任务' }
    if (relay.cleanupStatus?.mergeState === 'merging') {
      return {
        ok: false,
        code: 'MERGE_IN_PROGRESS',
        error: `正在将独立分支合并到 ${relay.baseBranch || 'main'}，请等待这几十秒合并完成后再插话或追加修改。`,
      }
    }
    const cleanMsg = String(message || '').trim()
    if (!cleanMsg && !addNonGoal && !extraRounds) {
      return { ok: false, error: '请输入插话内容或选择追加轮数' }
    }
    if (this._dispatchLocks.has(id)) {
      if (cleanMsg) this.store.addPendingHumanNote(id, cleanMsg, { source: 'intervene_queued' })
      this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: true })
      this.store.recordEvent(id, {
        level: 'guard',
        code: 'DISPATCH_LOCKED_RACE',
        role: 'human',
        message: '检测到并发操作，已安全记下你的插话并避免重复派发',
      })
      return { ok: true, deduped: true, relay: this.getRelayDetail(id), toast: '💬 已记下你的插话，避免与刚发出的指令撞车' }
    }

    // If task was already settled or approved and boss sends a new message, seamlessly reopen + extend!
    if (
      relay.status === RELAY_STATUS.APPROVED ||
      relay.status === RELAY_STATUS.SETTLED ||
      relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS ||
      extraRounds > 0
    ) {
      const add = extraRounds > 0 ? extraRounds : (relay.currentRound >= relay.maxRounds ? 5 : 2)
      return await this.extend(id, { extraRounds: add, note: cleanMsg, addNonGoal })
    }

    this._dispatchLocks.add(id)
    try {
      if (cleanMsg) {
        this.store.addPendingHumanNote(id, cleanMsg, { source: 'intervene', persist: false })
      }
      this.store.update(id, r => {
        if (addNonGoal && !r.contract.nonGoals.includes(addNonGoal)) {
          r.contract.nonGoals.push(String(addNonGoal).trim().slice(0, 180))
        }
        const wasPausedInScoping =
          r.pauseCode === 'MISSING_CONTRACT' ||
          r.pauseCode === 'CONTRACT_INVALID' ||
          (r.startMode === 'scoping' && r.contract && !r.contract.confirmed && r.currentRound === 0 && (r.turns || []).length === 0)
        r.status = wasPausedInScoping ? RELAY_STATUS.SCOPING : RELAY_STATUS.ACTIVE
        r.pauseCode = ''
        r.pauseReason = ''
        r.activeTurnStartedAt = this.now()
      })
      const fresh = this.store.get(id)
      const targetRole = fresh.status === RELAY_STATUS.SCOPING ? 'builder' : (fresh.nextTurnRole === 'verifier' ? 'verifier' : 'builder')
      const mergedNote = this.store.getPendingHumanNoteText(fresh) || cleanMsg

      // If target session is actively running, preserve the boss note in pendingHumanNotes for the next handoff/retry
      // instead of colliding mid-stream (especially critical for Claude Code & proxy stability!).
      if (this._isRoleTaskCurrentlyRunning(fresh, targetRole)) {
        this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: false })
        this.store.recordEvent(id, {
          level: 'guard',
          code: 'INTERVENE_QUEUED_WHILE_RUNNING',
          role: 'human',
          message: `电脑正在运行本轮，已将老板插话记入最高优先级备忘（本轮结束或重试时必带入，不抢键盘）`,
        })
        return {
          ok: true,
          queuedForNextTurn: true,
          relay: this.getRelayDetail(id),
          toast: '📝 电脑正在干活，已将插话记在最高优先级，交棒/重试时必带入',
        }
      }

      const latestReview = [...fresh.turns].reverse().find(t => t.kind === 'review') || null
      const latestHandoff = [...fresh.turns].reverse().find(t => t.kind === 'handoff') || null
      const prompt = fresh.status === RELAY_STATUS.SCOPING
        ? `${buildScopingPrompt(fresh)}${mergedNote ? `\n\n【用户补充要求】：${mergedNote}` : ''}`
        : targetRole === 'verifier'
          ? buildVerifierPrompt(fresh, { latestHandoff, humanNote: mergedNote })
          : buildBuilderPrompt(fresh, { latestReview, humanNote: mergedNote })
      await this._dispatchToRole(fresh, targetRole, prompt, { dispatchTag: 'intervene' })
      return { ok: true, relay: this.getRelayDetail(id), toast: '💬 已向双机下发最高优先级插话' }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  async extend(id, { extraRounds = 10, note = '', addNonGoal = '' } = {}) {
    if (this._dispatchLocks.has(id)) {
      if (note) this.store.addPendingHumanNote(id, note, { source: 'extend_race' })
      this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: true })
      this.store.recordEvent(id, {
        level: 'guard',
        code: 'EXTEND_RACE_DEDUPED',
        role: 'human',
        message: '拦截 1 秒内重复续轮请求，已安全合并你的附带指示',
      })
      return { ok: true, deduped: true, relay: this.getRelayDetail(id), toast: '🚀 已合并刚才的续轮请求' }
    }
    this._dispatchLocks.add(id)
    try {
      const before = this.store.get(id)
      if (!before) return { ok: false, error: '找不到对应接力任务' }
      if (before.cleanupStatus?.mergeState === 'merging') {
        return {
          ok: false,
          code: 'MERGE_IN_PROGRESS',
          error: `正在将独立分支合并到 ${before.baseBranch || 'main'}，请等待合并完成后再追加续轮。`,
        }
      }
      this._cancelAutoResumeTimer(id)
      const wasPostApprovalWave =
        before.status === RELAY_STATUS.APPROVED || before.status === RELAY_STATUS.SETTLED
      let contextResetSummary = ''
      // Context Reset on post-approval new wave: avoid 972-step context bloat when stacking features!
      if (
        wasPostApprovalWave &&
        before.builder?.sessionId &&
        Number(before.builder.turnCountInSession || 0) >= this.contextResetAfterBuilderTurns
      ) {
        contextResetSummary = this._buildContextResetSummary(before)
        this.store.rotateRoleSession(id, 'builder', {
          reason: `已完成 ${before.builder.turnCountInSession} 轮开发，新一波需求自动换清爽新会话接棒`,
        })
      }

      const relay = this.store.extendRounds(id, { extraRounds, note, addNonGoal })
      const targetRole = relay.nextTurnRole === 'verifier' ? 'verifier' : 'builder'
      const mergedNote = this.store.getPendingHumanNoteText(relay) || note
      const latestReview = [...relay.turns].reverse().find(t => t.kind === 'review') || null
      const latestHandoff = [...relay.turns].reverse().find(t => t.kind === 'handoff') || null
      const prompt = targetRole === 'verifier'
        ? buildVerifierPrompt(relay, { latestHandoff, humanNote: mergedNote })
        : buildBuilderPrompt(relay, { latestReview, humanNote: mergedNote, contextResetSummary })
      await this._dispatchToRole(relay, targetRole, prompt, { dispatchTag: `extend_${relay.maxRounds}` })
      return {
        ok: true,
        contextReset: Boolean(contextResetSummary),
        relay: this.getRelayDetail(id),
        toast: contextResetSummary
          ? `✨ 已追加 ${extraRounds} 轮并自动换清爽新会话接棒（保留全部已过项）`
          : `🚀 已追加 ${extraRounds} 轮（新上限 ${relay.maxRounds} 轮），从第 ${relay.currentRound + 1} 轮继续`,
      }
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || 'ERROR' }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  pauseRelay(id, reason = '已手动暂停自动接力') {
    this._cancelAutoResumeTimer(id)
    const relay = this.store.pause(id, {
      status: RELAY_STATUS.PAUSED_MANUAL,
      code: 'MANUAL_PAUSE',
      reason,
    })
    if (!relay) return { ok: false, error: '找不到该接力任务' }
    this._notifyStateChanged('relay_paused')
    return { ok: true, relay: this.getRelayDetail(id), toast: '⏸ 已暂停自动接力' }
  }

  async resumeRelay(id, { verifyMode = '', switchModel = '', note = '' } = {}) {
    const relay = this.store.get(id)
    if (!relay) return { ok: false, error: '找不到该接力任务' }
    if (relay.cleanupStatus?.mergeState === 'merging') {
      return {
        ok: false,
        code: 'MERGE_IN_PROGRESS',
        error: `正在将独立分支合并到 ${relay.baseBranch || 'main'}，请等待合并完成后再操作。`,
      }
    }
    if (relay.currentRound >= relay.maxRounds) {
      return { ok: false, error: `当前已满 ${relay.maxRounds} 轮，请先点击「＋ 续轮」追加轮数` }
    }
    if (!note && !switchModel && this._completingRelays.has(id)) {
      return {
        ok: true,
        relay: this.getRelayDetail(id),
        toast: '✅ 正在自动接住刚完成的交棒，无需重复触发！',
      }
    }
    if (this._dispatchLocks.has(id)) {
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '✅ 正在恢复接力，请勿重复点击',
      }
    }
    this._dispatchLocks.add(id)
    try {
      this._cancelAutoResumeTimer(id)
      const hadPendingPush = Boolean(relay.pendingHostGitPush && !note)
      const wasPostMergeWave = Boolean(
        (relay.status === RELAY_STATUS.APPROVED || relay.status === RELAY_STATUS.SETTLED) &&
        (relay.cleanupStatus?.mergedToMain || relay.cleanupStatus?.mergeState === 'merged'),
      )
      if (note) {
        this.store.addPendingHumanNote(id, note, { source: 'resume', persist: false })
      }
      this.store.update(id, r => {
        // Restore proper builder/verifier role when resuming from ESCALATED_TO_HUMAN or PAUSED_MAX_ROUNDS
        if (r.nextTurnRole !== 'builder' && r.nextTurnRole !== 'verifier') {
          r.nextTurnRole = inferNextRoleFromTurns(r)
        }
        if (wasPostMergeWave && r.cleanupStatus && typeof r.cleanupStatus === 'object') {
          const prev = Array.isArray(r.cleanupStatus.previousMerges) ? r.cleanupStatus.previousMerges : []
          prev.push({
            commitSha: r.cleanupStatus.mergedCommitSha || '',
            mergedAt: Number(r.cleanupStatus.mergedAt || 0),
            round: Number(r.currentRound || 0),
          })
          r.cleanupStatus.previousMerges = prev.slice(-10)
          r.cleanupStatus.mergedToMain = false
          r.cleanupStatus.mergeState = ''
          r.cleanupStatus.mergedCommitSha = ''
          r.cleanupStatus.mergedAt = 0
          r.cleanupStatus.mergeRequestedAt = 0
          r.cleanupStatus.mergeSummary = ''
        }
        if (verifyMode === 'code_only' || verifyMode === 'auto' || verifyMode === 'ui_video') {
          r.verifier.verifyMode = verifyMode
        }
        if (switchModel) {
          if (r.nextTurnRole === 'verifier') r.verifier.model = String(switchModel)
          else r.builder.model = String(switchModel)
        }
        const wasPausedInScoping =
          r.pauseCode === 'MISSING_CONTRACT' ||
          r.pauseCode === 'CONTRACT_INVALID' ||
          (r.startMode === 'scoping' && r.contract && !r.contract.confirmed && r.currentRound === 0 && (r.turns || []).length === 0)
        r.status = wasPausedInScoping ? RELAY_STATUS.SCOPING : RELAY_STATUS.ACTIVE
        r.pauseCode = ''
        r.pauseReason = ''
        r.pauseDetail = ''
        r.waitingForHostId = ''
        r.staleRejectStreak = 0
        r.turnProtocolHealCount = 0
        r.turnStreamAutoResumeCount = 0
        r.activeTurnStartedAt = this.now()
      })
      const fresh = this.store.get(id)

      // If we paused specifically because host-side git push timed out / failed after Builder already committed,
      // re-run host git push FIRST so Verifier immediately gets the freshly pushed code without wasting a Builder turn!
      if (hadPendingPush) {
        const pushOut = await this._pushBuilderBranchFromHost(fresh)
        if (!pushOut.ok) {
          return {
            ok: false,
            relay: this.getRelayDetail(id),
            paused: true,
            error: pushOut.error || '后台推送分支仍失败，请检查网络/权限后重试',
          }
        }
        const afterPush = this.store.get(id)
        const latestHandoff = [...afterPush.turns].reverse().find(t => t.kind === 'handoff') || null
        const vPrompt = buildVerifierPrompt(afterPush, {
          latestHandoff,
          humanNote: this.store.getPendingHumanNoteText(afterPush),
        })
        await this._dispatchToRole(afterPush, 'verifier', vPrompt, { dispatchTag: `verify_after_push_r${afterPush.currentRound + 1}` })
        return { ok: true, relay: this.getRelayDetail(id), toast: '✅ 后台补推分支成功，已唤醒验收机继续验收' }
      }
      if (note) {
        this.store.update(id, r => { r.pendingHostGitPush = false })
      }
      const targetRole = fresh.nextTurnRole === 'verifier' ? 'verifier' : 'builder'
      const activeSlot = fresh[targetRole]

      // Critical fix from Relay #1/#2/#3 logs: NEVER send a duplicate prompt if the target session is STILL running!
      if (!note && !switchModel && this._isRoleTaskCurrentlyRunning(fresh, targetRole)) {
        this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: false })
        this.store.recordEvent(id, {
          level: 'guard',
          code: 'DISPATCH_SKIPPED_RUNNING',
          role: targetRole,
          message: `点击恢复时检测到${targetRole === 'verifier' ? '验收机' : '开发机'}仍在执行本轮，已切回盯守状态，拦截了重复派活`,
        })
        this._notifyStateChanged('relay_resumed_attached')
        return {
          ok: true,
          skippedRunning: true,
          relay: this.getRelayDetail(id),
          toast: '✅ 电脑仍在继续跑本轮，已重新接管盯守（未重复派活）',
        }
      }

      // Smart catch-up on resume: if the active role's session ALREADY finished and emitted an
      // unprocessed <<<RELAY_*>>> block while paused (e.g. after timeout/escalation), consume it directly
      // instead of forcing the agent to redo finished work!
      if (!note && !switchModel && activeSlot?.hostId && activeSlot?.sessionId) {
        const hostRec = this.hub?.hosts?.get?.(activeSlot.hostId)
        const existingTask = (hostRec?.bridgeState?.tasks || []).find(t => t && String(t.id) === String(activeSlot.sessionId))
        const stLower = String(existingTask?.status || '').toLowerCase()
        if (existingTask && (stLower === 'idle' || stLower === 'completed')) {
          let existingReply = this._extractFullAssistantReply(activeSlot.hostId, activeSlot.sessionId, { task: existingTask })
          if (
            /<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(existingReply) &&
            !isReplyAlreadyConsumed(fresh, targetRole, existingReply)
          ) {
            existingReply = await this._hydrateFullReplyIfTruncated(activeSlot.hostId, activeSlot.sessionId, existingReply, existingTask)
            const parsedCheck = extractRelayBlock(existingReply)
            if (parsedCheck.ok && !isReplyAlreadyConsumed(fresh, targetRole, existingReply)) {
              const consumed = await this.handleTaskCompleted({
                hostId: activeSlot.hostId,
                agentId: activeSlot.sessionId,
                task: existingTask,
                lastOutput: existingReply,
              })
              if (consumed?.paused) {
                return {
                  ok: false,
                  relay: this.getRelayDetail(id),
                  paused: consumed.paused,
                  error: consumed.error || '接力规则拦截已暂停',
                }
              }
              if (consumed?.handled) {
                return {
                  ok: true,
                  relay: this.getRelayDetail(id),
                  toast: targetRole === 'builder'
                    ? '✅ 已接住开发机刚完成的交棒，直接唤醒验收机！'
                    : '✅ 已接住验收机刚提交的结论，继续推进！',
                }
              }
            }
          }
        }
      }

      const latestReview = [...fresh.turns].reverse().find(t => t.kind === 'review') || null
      const latestHandoff = [...fresh.turns].reverse().find(t => t.kind === 'handoff') || null
      const dispatchRole = fresh.status === RELAY_STATUS.SCOPING ? 'builder' : targetRole
      // Preserve any unconsumed boss instruction on retry/resume!
      const preservedNote = this.store.getPendingHumanNoteText(fresh) || note
      const prompt = fresh.status === RELAY_STATUS.SCOPING
        ? `${buildScopingPrompt(fresh)}${preservedNote ? `\n\n【用户补充要求】：${preservedNote}` : ''}`
        : dispatchRole === 'verifier'
          ? buildVerifierPrompt(fresh, { latestHandoff, humanNote: preservedNote })
          : buildBuilderPrompt(fresh, { latestReview, humanNote: preservedNote })
      const dispatchRes = await this._dispatchToRole(fresh, dispatchRole, prompt, { dispatchTag: 'resume' })
      if (dispatchRes?.ok === false) {
        return {
          ok: false,
          relay: this.getRelayDetail(id),
          ...(dispatchRes.waitingOnline ? { waitingOnline: true } : {}),
          ...(dispatchRes.paused ? { paused: true } : {}),
          error: dispatchRes.error || '恢复自动接力失败，请检查电脑状态',
        }
      }
      return { ok: true, relay: this.getRelayDetail(id), toast: '▶ 已恢复自动接力' }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  async resolveDispute(id, { side = 'builder', note = '', addNonGoal = '' } = {}) {
    if (this._dispatchLocks.has(id)) {
      this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: true })
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '⚖️ 老板裁决正在下发中，请勿重复点击',
      }
    }
    const existing = this.store.get(id)
    if (existing && existing.status === RELAY_STATUS.ACTIVE && !existing.dispute) {
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '⚖️ 分歧已裁决并继续执行中',
      }
    }
    this._dispatchLocks.add(id)
    try {
      const relay = this.store.resolveDispute(id, { side, note, addNonGoal })
      const targetRole = relay.nextTurnRole === 'verifier' ? 'verifier' : 'builder'
      const latestReview = [...relay.turns].reverse().find(t => t.kind === 'review') || null
      const latestHandoff = [...relay.turns].reverse().find(t => t.kind === 'handoff') || null
      const lastNote = relay.humanNotes[relay.humanNotes.length - 1]?.text || ''
      const prompt = targetRole === 'verifier'
        ? buildVerifierPrompt(relay, { latestHandoff, humanNote: lastNote })
        : buildBuilderPrompt(relay, { latestReview, humanNote: lastNote })
      await this._dispatchToRole(relay, targetRole, prompt)
      return { ok: true, relay: this.getRelayDetail(id), toast: '⚖️ 老板裁决已生效，接力继续' }
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || 'ERROR' }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  async settleRelay(id, { action = 'archive', cleanupWorkspaces = false } = {}) {
    if (this._dispatchLocks.has(id)) {
      this.store.incrementMetric(id, 'duplicateBlockedCount', 1, { persist: true })
      return {
        ok: true,
        deduped: true,
        relay: this.getRelayDetail(id),
        toast: '✅ 正在处理收尾操作，请勿重复点击',
      }
    }
    this._cancelAutoResumeTimer(id)
    const relay = this.store.get(id)
    if (!relay) return { ok: false, error: '找不到该接力任务' }

    if (action === 'merge') {
      if (relay.cleanupStatus?.mergeState === 'merging') {
        return {
          ok: true,
          deduped: true,
          relay: this.getRelayDetail(id),
          toast: `🔀 正在合并到 ${relay.baseBranch || 'main'} 中，请勿重复发起`,
        }
      }
      if (relay.cleanupStatus?.mergeState === 'merged' || relay.cleanupStatus?.mergedToMain) {
        return {
          ok: true,
          deduped: true,
          relay: this.getRelayDetail(id),
          toast: `✅ 该分支已安全合并到 ${relay.baseBranch || 'main'}`,
        }
      }
    }

    this._dispatchLocks.add(id)
    try {
      const cleanupResult = { builderCleaned: false, verifierCleaned: false }

      if (action === 'merge' && relay.builder.hostId && relay.builder.sessionId) {
        const mergePrompt = `老板已确认本次双机闭环（${relay.title}）验收通过！请把独立分支 \`${relay.gitBranch}\` 安全合并回 \`${relay.baseBranch}\`（或发起 Pull Request，严禁强推覆盖他人提交），完成后汇报最终合并 commit。`
        this.hub?.queueCommand?.(relay.builder.hostId, {
          type: 'prompt',
          agentId: relay.builder.sessionId,
          text: mergePrompt,
          fromRelay: true,
          fromCopilot: true,
          relayId: relay.id,
        })
        // Keep the card visible at the top while merging so the boss sees live progress -> merged commit SHA
        // instead of the card vanishing the instant they click "合并到 main"!
        const merging = this.store.markMerging(id)
        this._notifyStateChanged('relay_merging')
        return {
          ok: true,
          relay: this.getRelayDetail(merging.id),
          toast: `🔀 已通知开发机合并到 ${relay.baseBranch || 'main'}，卡片将留在顶部实时显示合并进度`,
        }
      }

      if (action === 'cleanup' || cleanupWorkspaces) {
        if (relay.builder.usedWorktree && relay.builder.worktreePath && relay.builder.hostId) {
          const res = await this._sendHostCommandAndWait(
            relay.builder.hostId,
            {
              type: 'relay_cleanup_workspace',
              relayId: relay.id,
              targetPath: relay.builder.worktreePath,
              repoCwd: relay.builder.cwd,
              kind: 'worktree',
            },
            6000,
          )
          if (res?.ok) cleanupResult.builderCleaned = true
        }
        if (relay.verifier.clonedPath && relay.verifier.hostId) {
          const res = await this._sendHostCommandAndWait(
            relay.verifier.hostId,
            {
              type: 'relay_cleanup_workspace',
              relayId: relay.id,
              targetPath: relay.verifier.clonedPath,
              kind: 'clone',
            },
            6000,
          )
          if (res?.ok) cleanupResult.verifierCleaned = true
        }
      }

      const settled = this.store.settle(id, { action, cleanupResult })
      this._notifyStateChanged('relay_settled')
      const toastMap = {
        merge: '🔀 已通知开发机合并分支，任务已收起沉入普通列表',
        cleanup: '🧹 已清理临时副本并收起双机对话',
        discard: '🗑 已标记放弃分支并撤出顶部列表',
        archive: '✓ 已收起并沉入普通对话列表',
      }
      return {
        ok: true,
        relay: this.getRelayDetail(settled.id),
        toast: toastMap[action] || '✓ 已完成收尾',
      }
    } finally {
      this._dispatchLocks.delete(id)
    }
  }

  _collectLiveApprovals(relay) {
    const out = []
    for (const role of ['builder', 'verifier']) {
      const slot = relay[role]
      if (!slot?.hostId || !slot?.sessionId) continue
      const host = this.hub?.hosts?.get(slot.hostId)
      const approvals = Array.isArray(host?.bridgeState?.approvals) ? host.bridgeState.approvals : []
      for (const ap of approvals) {
        if (ap?.ownerMemberId) continue
        if (String(ap?.agentId || '') === slot.sessionId) {
          out.push({ ...ap, hostId: slot.hostId, role })
        }
      }
    }
    return out
  }

  _buildSummary(relay, { lang = 'zh' } = {}) {
    const isEn = String(lang || '').trim().toLowerCase().startsWith('en')
    const latestTurn = relay.turns[relay.turns.length - 1] || null
    const latestReview = [...relay.turns].reverse().find(t => t.kind === 'review') || null
    const latestVideoTurn = [...relay.turns].reverse().find(t => t.videoPath) || null
    const isTopPinned =
      relay.status !== RELAY_STATUS.SETTLED &&
      relay.status !== RELAY_STATUS.CANCELLED &&
      !(relay.status === RELAY_STATUS.APPROVED && relay.completedAt > 0 && this.now() - relay.completedAt >= AUTO_SETTLE_AFTER_MS)

    const liveApprovals = this._collectLiveApprovals(relay)
    const isYellowStatus =
      liveApprovals.length > 0 ||
      relay.status === RELAY_STATUS.PAUSED_DISPUTE ||
      relay.status === RELAY_STATUS.WAITING_SCOPE_CONFIRM ||
      relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS ||
      relay.status === RELAY_STATUS.ESCALATED_TO_HUMAN ||
      relay.status === RELAY_STATUS.PAUSED_AUTH_OR_ENV ||
      relay.status === RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA ||
      relay.status === RELAY_STATUS.PAUSED_MANUAL ||
      relay.status === RELAY_STATUS.PAUSED_USER_TAKEOVER ||
      relay.status === RELAY_STATUS.WAITING_HOST_ONLINE ||
      (relay.status === RELAY_STATUS.APPROVED && !relay.cleanupStatus?.mergedToMain && relay.cleanupStatus?.mergeState !== 'merged' && relay.cleanupStatus?.mergeState !== 'merging')
    const firstApprovalIsQuestion = Boolean(
      liveApprovals[0] && (liveApprovals[0].kind === 'question' || (Array.isArray(liveApprovals[0].questions) && liveApprovals[0].questions.length > 0)),
    )
    const yellowTag = liveApprovals.length > 0
      ? (isEn ? (firstApprovalIsQuestion ? 'AI Question' : 'Approval Needed') : (firstApprovalIsQuestion ? '选择题待选' : '待确认操作'))
      : relay.status === RELAY_STATUS.PAUSED_DISPUTE
        ? (isEn ? 'Dispute Ruling' : '分歧待裁决')
        : relay.status === RELAY_STATUS.WAITING_SCOPE_CONFIRM
          ? (isEn ? 'Confirm Scope' : '待确认范围')
          : relay.status === RELAY_STATUS.APPROVED && isYellowStatus
            ? (isEn ? 'Ready to Settle' : '验完待拍板')
            : relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS
              ? (isEn ? 'Max Rounds' : '满轮待续')
              : relay.status === RELAY_STATUS.ESCALATED_TO_HUMAN
                ? (isEn ? 'Loop Guard' : '熔断待定夺')
                : isYellowStatus
                  ? (isEn ? 'Paused' : '暂停待处理')
                  : ''

    return {
      id: relay.id,
      title: relay.title,
      goal: relay.goal,
      project: relay.project,
      gitBranch: relay.gitBranch,
      baseBranch: relay.baseBranch,
      mode: relay.mode,
      status: relay.status,
      isTopPinned,
      trafficLight: isYellowStatus ? 'yellow' : 'green',
      yellowTag,
      currentRound: relay.currentRound,
      maxRounds: relay.maxRounds,
      nextTurnRole: relay.nextTurnRole,
      pauseCode: relay.pauseCode,
      pauseReason: relay.pauseReason,
      builder: {
        hostId: relay.builder.hostId,
        hostName: relay.builder.hostName,
        harness: relay.builder.harness,
        sessionId: relay.builder.sessionId,
        usedWorktree: relay.builder.usedWorktree,
      },
      verifier: {
        hostId: relay.verifier.hostId,
        hostName: relay.verifier.hostName,
        harness: relay.verifier.harness,
        sessionId: relay.verifier.sessionId,
        autoClonePlanned: relay.verifier.autoClonePlanned,
        verifyMode: relay.verifier.verifyMode,
      },
      lockedPassCount: (relay.lockedPasses || []).length,
      silentGuardCount: (relay.silentGuards || []).length,
      pendingApprovalCount: liveApprovals.length,
      latestSummary: latestTurn?.summary || '',
      latestBlockingCount: latestReview?.blockingCount ?? null,
      hasVideo: Boolean(latestVideoTurn?.videoPath),
      cleanupStatus: relay.cleanupStatus,
      createdAt: relay.createdAt,
      updatedAt: relay.updatedAt,
      completedAt: relay.completedAt,
      settledAt: relay.settledAt,
    }
  }

  listRelaysForState({ lang = 'zh' } = {}) {
    this.store.autoSettleExpired(this.now())
    return this.store.listAll().slice(0, 30).map(r => this._buildSummary(r, { lang }))
  }

  getRelayDiagnostics(id) {
    return this.store.getDiagnostics(id, this.now())
  }

  getRelayDetail(id, { lang = 'zh' } = {}) {
    const relay = this.store.get(id)
    if (!relay) return null
    const summary = this._buildSummary(relay, { lang })
    const mediaTicket = typeof this.hub?.issueMediaTicket === 'function' ? this.hub.issueMediaTicket(this.now()) : ''
    const verifierSid = String(relay.verifier?.sessionId || '').trim()
    const buildStreamUrl = (hostId, filePath, extra = {}) => {
      const qs = new URLSearchParams({
        path: filePath,
        ...(verifierSid ? { agentId: verifierSid } : {}),
        ...extra,
        ...(mediaTicket ? { mt: mediaTicket } : {}),
      }).toString()
      return `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${qs}`
    }
    const buildHlsUrl = (hostId, filePath) => {
      const qs = new URLSearchParams({
        path: filePath,
        ...(verifierSid ? { agentId: verifierSid } : {}),
        ...(mediaTicket ? { mt: mediaTicket } : {}),
      }).toString()
      return `/api/hosts/${encodeURIComponent(hostId)}/fs/hls/master.m3u8?${qs}`
    }
    const isImageFile = p => /\.(png|jpe?g|webp|gif|avif)$/i.test(String(p || '').trim())
    const latestBossReport = [...relay.turns].reverse().find(t => t?.bossReport)?.bossReport || null
    const shotNotesMap = latestBossReport?.screenshotNotes || {}
    const friendlyShotLabel = p => {
      const fileName = path.basename(String(p || '').trim())
      if (fileName && shotNotesMap[fileName]) return shotNotesMap[fileName]
      const base = fileName.replace(/\.[^.]+$/, '')
      if (base && shotNotesMap[base]) return shotNotesMap[base]
      const mNum = /^0*(\d+)[_-]+(.+)$/.exec(base)
      if (mNum) {
        return `图 ${mNum[1]} · ${mNum[2].replace(/[_-]+/g, ' ').trim()}`.slice(0, 44)
      }
      return base.replace(/[_-]+/g, ' ').trim().slice(0, 44) || '实测截图'
    }

    const turns = relay.turns.map(t => {
      const shotHostId = t.videoHostId || t.hostId || relay.verifier?.hostId || ''
      const rawShots = Array.isArray(t.screenshots) ? t.screenshots : []
      const screenshotItems = shotHostId
        ? rawShots
            .filter(isImageFile)
            .map(sp => ({
              path: sp,
              name: path.basename(sp),
              label: friendlyShotLabel(sp),
              round: t.round,
              thumbUrl: buildStreamUrl(shotHostId, sp, { thumb: '1' }),
              fullUrl: buildStreamUrl(shotHostId, sp),
            }))
        : []
      const hasVid = Boolean(t.videoPath && t.videoHostId)
      return {
        ...t,
        screenshotItems,
        videoStreamUrl: hasVid ? buildStreamUrl(t.videoHostId, t.videoPath) : '',
        videoTranscodeUrl: hasVid ? buildStreamUrl(t.videoHostId, t.videoPath, { transcode: '1' }) : '',
        videoHlsUrl: hasVid ? buildHlsUrl(t.videoHostId, t.videoPath) : '',
      }
    })

    // Build structured Boss Final Delivery Report aggregated across all turns
    const isFinished = relay.status === RELAY_STATUS.APPROVED || relay.status === RELAY_STATUS.SETTLED
    const changedFileSet = new Set()
    const commits = []
    for (const t of turns) {
      if (t.kind === 'handoff') {
        for (const f of t.changedFiles || []) {
          if (f) changedFileSet.add(f)
        }
        commits.push({
          round: t.round,
          sha: t.commitSha || '',
          summary: t.summary || '',
          changedFiles: t.changedFiles || [],
        })
      }
    }
    const fixedIssues = []
    const seenIssueKeys = new Set()
    for (const t of turns) {
      if (t.kind !== 'review') continue
      for (const iss of t.issues || []) {
        if (!iss || (iss.severity !== 'P0' && iss.severity !== 'P1')) continue
        const key = `${iss.severity}:${String(iss.title || '').trim().toLowerCase()}`
        if (seenIssueKeys.has(key)) continue
        seenIssueKeys.add(key)
        fixedIssues.push({
          round: t.round,
          severity: iss.severity,
          title: iss.title,
          evidence: iss.evidence || '',
          location: iss.location || '',
          fixed: isFinished,
        })
      }
    }
    const reportShots = []
    const seenShotPaths = new Set()
    // Prefer ONLY the latest round that produced screenshots so finished reports never mix stale
    // earlier rounds with the latest round (and cut concurrent thumbnail tunnel traffic in half!).
    const latestTurnWithShots = [...turns].reverse().find(t => Array.isArray(t.screenshotItems) && t.screenshotItems.length > 0) || null
    const shotSourceTurns = latestTurnWithShots ? [latestTurnWithShots] : [...turns].reverse()
    for (const t of shotSourceTurns) {
      for (const item of t.screenshotItems || []) {
        if (!item?.path || seenShotPaths.has(item.path)) continue
        seenShotPaths.add(item.path)
        reportShots.push(item)
        if (reportShots.length >= 8) break
      }
      if (reportShots.length >= 8) break
    }
    // Keep chronological order inside the latest round if shots have numbered prefixes like 01_, 02_
    reportShots.sort((a, b) => {
      if (b.round !== a.round) return b.round - a.round
      return String(a.name || '').localeCompare(String(b.name || ''))
    })
    const latestVideoTurn = [...turns].reverse().find(t => t.videoStreamUrl) || null
    const latestReview = [...turns].reverse().find(t => t.kind === 'review') || null
    const latestHandoff = [...turns].reverse().find(t => t.kind === 'handoff') || null
    const allChangedFiles = [...changedFileSet]
    // Prefer the final approved round's clean passedItems so Round 2 & Round 4 don't stack near-duplicate pills
    const cleanPassedItems =
      isFinished && Array.isArray(latestReview?.passedItems) && latestReview.passedItems.length > 0
        ? latestReview.passedItems
        : (relay.lockedPasses || []).map(p => p.title)
    // Auto-detect interactive HTML preview entry for web projects (prefer built dist/build HTML first)
    const explicitPreviewHtml = String(latestBossReport?.previewHtml || '').trim()
    const detectedHtmlFile =
      explicitPreviewHtml ||
      allChangedFiles.find(f => /(?:^|\/)(?:dist|build|public)\/index\.html?$/i.test(String(f || '').trim())) ||
      allChangedFiles.find(f => /(?:^|\/)index\.html?$/i.test(String(f || '').trim())) ||
      allChangedFiles.find(f => /\.html?$/i.test(String(f || '').trim())) ||
      ''
    const previewCwd = String(relay.builder?.worktreePath || relay.builder?.cwd || '').trim()
    const verifierPreviewCwd = String(relay.verifier?.clonedPath || relay.verifier?.cwd || '').trim()
    const previewHtml =
      detectedHtmlFile && relay.builder?.hostId && previewCwd
        ? {
            hostId: relay.builder.hostId,
            cwd: previewCwd,
            relPath: detectedHtmlFile,
            agentId: String(relay.builder?.sessionId || relay.verifier?.sessionId || '').trim(),
            ...(relay.verifier?.hostId && verifierPreviewCwd && relay.verifier.hostId !== relay.builder.hostId
              ? {
                  fallbackHostId: relay.verifier.hostId,
                  fallbackCwd: verifierPreviewCwd,
                  fallbackAgentId: String(relay.verifier?.sessionId || '').trim(),
                }
              : {}),
            title: `${relay.project || '成品'} · 手机在线试玩`,
          }
        : null

    const deliveryReport = {
      ready: isFinished,
      totalRounds: relay.currentRound,
      maxRounds: relay.maxRounds,
      completedAt: relay.completedAt || relay.updatedAt || 0,
      durationMs: Math.max(0, (relay.completedAt || relay.updatedAt || this.now()) - (relay.createdAt || this.now())),
      headline: latestBossReport?.headline || latestReview?.summary || latestHandoff?.summary || relay.goal,
      highlights: Array.isArray(latestBossReport?.highlights) && latestBossReport.highlights.length > 0
        ? latestBossReport.highlights
        : commits.map(c => c.summary).filter(Boolean),
      howToUse: Array.isArray(latestBossReport?.howToUse) ? latestBossReport.howToUse : [],
      fixedPlain: Array.isArray(latestBossReport?.fixedPlain) ? latestBossReport.fixedPlain : [],
      builderSummary: latestHandoff?.summary || '',
      commits,
      changedFiles: allChangedFiles,
      fixedIssues,
      passedItems: cleanPassedItems,
      screenshots: reportShots,
      previewHtml,
      latestVideo: latestVideoTurn
        ? {
            round: latestVideoTurn.round,
            summary: latestVideoTurn.summary || '',
            videoPath: latestVideoTurn.videoPath || '',
            videoStreamUrl: latestVideoTurn.videoStreamUrl,
            videoTranscodeUrl: latestVideoTurn.videoTranscodeUrl,
            videoHlsUrl: latestVideoTurn.videoHlsUrl,
            posterUrl: reportShots[0]?.thumbUrl || reportShots[0]?.fullUrl || '',
            telemetry: latestVideoTurn.telemetry || null,
          }
        : null,
    }

    const detailPayload = {
      ...summary,
      gitRepoUrl: relay.gitRepoUrl,
      builder: { ...relay.builder },
      verifier: { ...relay.verifier },
      contract: relay.contract,
      lockedPasses: relay.lockedPasses,
      silentGuards: relay.silentGuards,
      dispute: relay.dispute,
      pauseDetail: relay.pauseDetail,
      waitingForHostId: relay.waitingForHostId,
      humanNotes: relay.humanNotes,
      pendingHumanNotes: relay.pendingHumanNotes || [],
      autoApproveSafeCommands: Boolean(relay.autoApproveSafeCommands),
      liveApprovals: this._collectLiveApprovals(relay),
      turns,
      deliveryReport,
      diagnostics: this.store.getDiagnostics(relay.id, this.now()),
    }
    return {
      ...detailPayload,
      secretary: evaluateRelayTrafficLight(relay, detailPayload, this.now(), { lang }),
    }
  }
}
