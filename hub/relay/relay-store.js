/**
 * Zero-dependency, Node 18/20/22 compatible atomic JSON store for PocketAgents Native Relay.
 * Enforces all hard state-machine guards:
 *  - Hard max rounds cap (PAUSED_MAX_ROUNDS) with explicit human extend (+2/+5/+10/custom)
 *  - Evidence-gated P0/P1 reviews (0 round burned on evidence-free nitpick)
 *  - P2-only auto-approve (never blocks on cosmetic nits)
 *  - Locked passes (no regression / no flip-flopping)
 *  - Duplicate commit & non-converging plateau circuit breaker (3 consecutive stalled rounds)
 *  - Auto-settle after 24h so finished tasks sink out of top home section
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const RELAY_STATUS = {
  PREPARING: 'PREPARING',
  SCOPING: 'SCOPING',
  WAITING_SCOPE_CONFIRM: 'WAITING_SCOPE_CONFIRM',
  ACTIVE: 'ACTIVE',
  WAITING_HOST_ONLINE: 'WAITING_HOST_ONLINE',
  PAUSED_USER_TAKEOVER: 'PAUSED_USER_TAKEOVER',
  PAUSED_DISPUTE: 'PAUSED_DISPUTE',
  PAUSED_AUTH_OR_ENV: 'PAUSED_AUTH_OR_ENV',
  PAUSED_TIMEOUT_OR_QUOTA: 'PAUSED_TIMEOUT_OR_QUOTA',
  PAUSED_MANUAL: 'PAUSED_MANUAL',
  PAUSED_MAX_ROUNDS: 'PAUSED_MAX_ROUNDS',
  ESCALATED_TO_HUMAN: 'ESCALATED_TO_HUMAN',
  APPROVED: 'APPROVED',
  SETTLED: 'SETTLED',
  CANCELLED: 'CANCELLED',
}

export const AUTO_SETTLE_AFTER_MS = 24 * 60 * 60 * 1000
export const MAX_STORED_RELAYS = 80
export const MAX_TURNS_PER_RELAY = 60

export class RelayGuardError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'RelayGuardError'
    this.code = code
    this.details = details
  }
}

export function sanitizeSlug(text = '', fallback = 'task') {
  const ascii = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28)
  return ascii || fallback
}

export function makeSafeBranchName(project = '', title = '', suffix = '') {
  const slug = sanitizeSlug(`${project}-${title}`, 'relay')
  const tail = suffix || randomBytes(2).toString('hex')
  const branch = `agent/relay-${slug}-${tail}`.replace(/--+/g, '-').slice(0, 64)
  if (/^(main|master|HEAD|develop|production)$/i.test(branch)) {
    return `agent/relay-${tail}`
  }
  return branch
}

function normalizeStringList(items = [], maxItems = 20, maxLen = 200) {
  if (!Array.isArray(items)) return []
  const seen = new Set()
  const out = []
  for (const raw of items) {
    const s = String(raw || '').trim().slice(0, maxLen)
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

function normalizeIssues(rawIssues = []) {
  if (!Array.isArray(rawIssues)) return []
  return rawIssues
    .filter(item => item && typeof item === 'object')
    .slice(0, 20)
    .map(item => {
      const sev = String(item.severity || 'P2').trim().toUpperCase()
      const severity = sev === 'P0' || sev === 'P1' || sev === 'P2' ? sev : 'P2'
      return {
        severity,
        title: String(item.title || item.summary || '').trim().slice(0, 180),
        evidence: String(item.evidence || '').trim().slice(0, 500),
        contractRef: String(item.contract_ref || item.contractRef || '').trim().slice(0, 64),
        location: String(item.location || '').trim().slice(0, 140),
      }
    })
    .filter(it => it.title)
}

function isEvidenceSubstantive(evidence = '', screenshots = []) {
  const clean = String(evidence || '').trim()
  if (Array.isArray(screenshots) && screenshots.length > 0 && clean.length >= 6) {
    return true
  }
  // Reject vague 1-word subjective complaints like "丑", "不好看", "weird"
  if (clean.length < 10) return false
  if (/^(丑|难看|不好看|不对|有问题|奇怪|有点怪|bad|ugly|broken|weird|fix it)$/i.test(clean)) {
    return false
  }
  return true
}

export class NativeRelayStore {
  constructor({ filePath = '', now = () => Date.now() } = {}) {
    this.filePath = String(filePath || '').trim()
    this.now = now
    this.relays = new Map()
    this._load()
  }

  _load() {
    if (!this.filePath || !existsSync(this.filePath)) return
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
      const list = Array.isArray(parsed?.relays) ? parsed.relays : []
      for (const item of list) {
        if (item?.id) this.relays.set(String(item.id), item)
      }
    } catch {
      // Ignore corrupt file on startup
    }
  }

  persist() {
    if (!this.filePath) return
    try {
      const dir = path.dirname(this.filePath)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const payload = JSON.stringify(
        {
          schemaVersion: 1,
          updatedAt: this.now(),
          relays: [...this.relays.values()],
        },
        null,
        2,
      )
      const tmp = `${this.filePath}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`
      writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, this.filePath)
      try {
        chmodSync(this.filePath, 0o600)
      } catch {
        // ignore chmod failures on non-POSIX filesystems
      }
    } catch {
      // Non-fatal in ephemeral test environments
    }
  }

  _prune() {
    if (this.relays.size <= MAX_STORED_RELAYS) return
    const sorted = [...this.relays.values()].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
    for (const r of sorted) {
      if (this.relays.size <= MAX_STORED_RELAYS) break
      if (r.status === RELAY_STATUS.SETTLED || r.status === RELAY_STATUS.CANCELLED) {
        this.relays.delete(r.id)
      }
    }
  }

  createRelay({
    title = '',
    goal = '',
    project = '',
    gitRepoUrl = '',
    gitBranch = '',
    baseBranch = 'main',
    mode = 'dual_host',
    startMode = 'direct',
    maxRounds = 10,
    autoApproveSafeCommands = false,
    builder = {},
    verifier = {},
    sourceChat = null,
    contract = null,
  } = {}) {
    const cleanGoal = String(goal || '').trim()
    if (!cleanGoal) {
      throw new RelayGuardError('EMPTY_GOAL', '请先填写任务目标')
    }
    const ts = this.now()
    const rand = randomBytes(2).toString('hex')
    const id = `rly-${ts.toString(36)}-${rand}`
    const cleanProject = String(project || path.basename(String(builder.cwd || '')) || 'workspace').trim()
    const cleanTitle = String(title || cleanGoal.split(/[\n。！？]/)[0] || cleanProject)
      .trim()
      .slice(0, 48)
    const boundedMaxRounds = Math.max(2, Math.min(30, Number.parseInt(String(maxRounds || 10), 10) || 10))
    const branch = gitBranch && !/^(main|master|HEAD)$/i.test(gitBranch)
      ? String(gitBranch).trim()
      : makeSafeBranchName(cleanProject, cleanTitle, rand)

    const initialStatus = startMode === 'scoping' ? RELAY_STATUS.SCOPING : RELAY_STATUS.ACTIVE
    const relay = {
      id,
      title: cleanTitle,
      goal: cleanGoal.slice(0, 2000),
      project: cleanProject,
      gitRepoUrl: String(gitRepoUrl || '').trim(),
      gitBranch: branch,
      baseBranch: String(baseBranch || 'main').trim() || 'main',
      mode: mode === 'same_host' ? 'same_host' : 'dual_host',
      startMode: startMode === 'scoping' ? 'scoping' : 'direct',
      autoApproveSafeCommands: Boolean(autoApproveSafeCommands),
      status: initialStatus,
      currentRound: 0,
      maxRounds: boundedMaxRounds,
      nextTurnRole: 'builder',
      activeTurnStartedAt: ts,
      lastActivityAt: ts,
      completedAt: 0,
      settledAt: 0,
      sourceChat: sourceChat && typeof sourceChat === 'object'
        ? { hostId: String(sourceChat.hostId || ''), agentId: String(sourceChat.agentId || '') }
        : null,
      builder: {
        hostId: String(builder.hostId || ''),
        hostName: String(builder.hostName || builder.hostId || ''),
        harness: String(builder.harness || 'antigravity-ide'),
        model: String(builder.model || ''),
        cwd: String(builder.cwd || ''),
        worktreePath: String(builder.worktreePath || ''),
        usedWorktree: Boolean(builder.usedWorktree),
        sessionId: String(builder.sessionId || ''),
        pendingTag: `[Relay:${id}:builder]`,
        prepared: Boolean(builder.prepared),
      },
      verifier: {
        hostId: String(verifier.hostId || builder.hostId || ''),
        hostName: String(verifier.hostName || verifier.hostId || builder.hostName || ''),
        harness: String(verifier.harness || builder.harness || 'antigravity-ide'),
        model: String(verifier.model || ''),
        cwd: String(verifier.cwd || ''),
        clonedPath: String(verifier.clonedPath || ''),
        autoClonePlanned: Boolean(verifier.autoClonePlanned),
        sessionId: String(verifier.sessionId || ''),
        pendingTag: `[Relay:${id}:verifier]`,
        prepared: Boolean(verifier.prepared),
        verifyMode: String(verifier.verifyMode || 'auto'),
      },
      contract: {
        confirmed: startMode !== 'scoping',
        acceptanceCriteria: normalizeStringList(contract?.acceptanceCriteria || contract?.acceptance_criteria || []),
        nonGoals: normalizeStringList(contract?.nonGoals || contract?.non_goals || []),
        aestheticAnchor: String(contract?.aestheticAnchor || contract?.aesthetic_anchor || '').trim().slice(0, 240),
      },
      lockedPasses: [],
      silentGuards: [],
      dispute: null,
      pauseReason: '',
      pauseCode: '',
      pauseDetail: '',
      waitingForHostId: '',
      lastCommitSha: '',
      lastBlockingCount: null,
      staleRejectStreak: 0,
      lastTurnSignature: '',
      lastConsumedReplyByRole: { builder: null, verifier: null },
      turns: [],
      humanNotes: [],
      cleanupStatus: {
        builderWorktreeCleaned: false,
        verifierCloneCleaned: false,
        subSessionsArchived: false,
        mergedToMain: false,
        mergeState: '',
        mergedCommitSha: '',
        mergeRequestedAt: 0,
        mergeSummary: '',
        discarded: false,
      },
      createdAt: ts,
      updatedAt: ts,
    }
    this.relays.set(id, relay)
    this._prune()
    this.persist()
    return relay
  }

  get(id) {
    return this.relays.get(String(id || '').trim()) || null
  }

  listAll() {
    return [...this.relays.values()].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  }

  findBySession(hostId = '', agentId = '') {
    const h = String(hostId || '').trim()
    const a = String(agentId || '').trim()
    if (!h || !a) return null
    for (const r of this.listAll()) {
      if (r.builder?.hostId === h && r.builder?.sessionId === a) {
        return { relay: r, role: 'builder' }
      }
      if (r.verifier?.hostId === h && r.verifier?.sessionId === a) {
        return { relay: r, role: 'verifier' }
      }
    }
    return null
  }

  update(id, mutator) {
    const relay = this.get(id)
    if (!relay) return null
    mutator(relay)
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  recordScopeProposal(id, { acceptanceCriteria = [], nonGoals = [], aestheticAnchor = '', summary = '' } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const criteria = normalizeStringList(acceptanceCriteria)
    if (criteria.length === 0) {
      throw new RelayGuardError('CONTRACT_INVALID', '验收标准不能为空，请至少列出 1 条具体可核验标准')
    }
    relay.contract = {
      confirmed: false,
      acceptanceCriteria: criteria,
      nonGoals: normalizeStringList([...relay.contract.nonGoals, ...nonGoals]),
      aestheticAnchor: String(aestheticAnchor || relay.contract.aestheticAnchor || '').trim().slice(0, 240),
    }
    relay.status = RELAY_STATUS.WAITING_SCOPE_CONFIRM
    relay.nextTurnRole = 'human'
    relay.lastActivityAt = this.now()
    relay.turns.push({
      id: `trn-${this.now().toString(36)}-${randomBytes(2).toString('hex')}`,
      round: 0,
      role: 'builder',
      kind: 'contract',
      hostId: relay.builder.hostId,
      sessionId: relay.builder.sessionId,
      summary: String(summary || '开发机已起草改造范围与不做清单，等待确认').slice(0, 280),
      at: this.now(),
    })
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  confirmScope(id, { acceptanceCriteria = null, nonGoals = null, note = '' } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    if (relay.status !== RELAY_STATUS.WAITING_SCOPE_CONFIRM && relay.status !== RELAY_STATUS.SCOPING) {
      throw new RelayGuardError('INVALID_STATE', `当前状态（${relay.status}）不可确认范围`)
    }
    if (Array.isArray(acceptanceCriteria) && acceptanceCriteria.length > 0) {
      relay.contract.acceptanceCriteria = normalizeStringList(acceptanceCriteria)
    }
    if (Array.isArray(nonGoals)) {
      relay.contract.nonGoals = normalizeStringList(nonGoals)
    }
    if (String(note || '').trim()) {
      relay.humanNotes.push({ text: String(note).trim().slice(0, 600), at: this.now() })
    }
    relay.contract.confirmed = true
    relay.status = RELAY_STATUS.ACTIVE
    relay.nextTurnRole = 'builder'
    relay.activeTurnStartedAt = this.now()
    relay.lastActivityAt = this.now()
    relay.pauseReason = ''
    relay.pauseCode = ''
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  submitHandoff(id, {
    summary = '',
    changedFiles = [],
    commitSha = '',
    gitBranch = '',
    buildStatus = '',
    verificationHint = '',
    gitRepoUrl = '',
  } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    if (relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS || relay.currentRound >= relay.maxRounds) {
      relay.status = RELAY_STATUS.PAUSED_MAX_ROUNDS
      relay.nextTurnRole = 'human'
      this.persist()
      throw new RelayGuardError('MAX_ROUNDS_REACHED', `已达到最大轮数上限（${relay.currentRound}/${relay.maxRounds}），请先追加轮数`)
    }
    if (relay.status !== RELAY_STATUS.ACTIVE) {
      throw new RelayGuardError('INVALID_STATE', `当前任务状态为 ${relay.status}，无法交接`)
    }

    const cleanSha = String(commitSha || '').trim().slice(0, 40)
    if (cleanSha && relay.lastCommitSha && cleanSha === relay.lastCommitSha) {
      relay.status = RELAY_STATUS.ESCALATED_TO_HUMAN
      relay.nextTurnRole = 'human'
      relay.pauseCode = 'DUPLICATE_COMMIT'
      relay.pauseReason = `开发机提交了与上一轮完全相同的 commit（${cleanSha}），已触发防空转熔断。`
      relay.updatedAt = this.now()
      this.persist()
      return { relay, action: 'escalated', notice: relay.pauseReason }
    }

    const cleanBranch = String(gitBranch || '').trim()
    if (cleanBranch && /^(main|master|HEAD)$/i.test(cleanBranch)) {
      throw new RelayGuardError('MAIN_BRANCH_FORBIDDEN', '严禁在 main/master 分支直接开发，请切回独立分支')
    }
    if (cleanBranch) relay.gitBranch = cleanBranch
    if (gitRepoUrl && !relay.gitRepoUrl) relay.gitRepoUrl = String(gitRepoUrl).trim()
    if (cleanSha) relay.lastCommitSha = cleanSha

    relay.currentRound += 1
    relay.lastActivityAt = this.now()
    relay.turns.push({
      id: `trn-${this.now().toString(36)}-${randomBytes(2).toString('hex')}`,
      round: relay.currentRound,
      role: 'builder',
      kind: 'handoff',
      hostId: relay.builder.hostId,
      sessionId: relay.builder.sessionId,
      summary: String(summary || '开发机已提交本轮修复').trim().slice(0, 320),
      commitSha: cleanSha,
      changedFiles: normalizeStringList(changedFiles, 30, 160),
      buildStatus: String(buildStatus || '').trim().slice(0, 160),
      verificationHint: String(verificationHint || '').trim().slice(0, 320),
      at: this.now(),
    })
    if (relay.turns.length > MAX_TURNS_PER_RELAY) {
      relay.turns = relay.turns.slice(-MAX_TURNS_PER_RELAY)
    }

    if (relay.currentRound >= relay.maxRounds) {
      relay.status = RELAY_STATUS.PAUSED_MAX_ROUNDS
      relay.nextTurnRole = 'human'
      relay.pauseCode = 'MAX_ROUNDS_REACHED'
      relay.pauseReason = `已跑满 ${relay.maxRounds} 轮上限，已自动暂停等待你决定是否追加轮数或收尾。`
      relay.updatedAt = this.now()
      this.persist()
      return { relay, action: 'max_rounds', notice: relay.pauseReason }
    }

    relay.nextTurnRole = 'verifier'
    relay.activeTurnStartedAt = this.now()
    relay.updatedAt = this.now()
    this.persist()
    return { relay, action: 'dispatch_verifier', notice: `第 ${relay.currentRound}/${relay.maxRounds} 轮开发已交棒，正在唤醒验收机` }
  }

  submitReview(id, {
    verdict = 'request_changes',
    summary = '',
    issues = [],
    passedItems = [],
    screenshots = [],
    videoPath = '',
    telemetry = null,
    bossReport = null,
  } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    if (relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS || relay.currentRound >= relay.maxRounds) {
      relay.status = RELAY_STATUS.PAUSED_MAX_ROUNDS
      relay.nextTurnRole = 'human'
      this.persist()
      throw new RelayGuardError('MAX_ROUNDS_REACHED', `已达到最大轮数上限（${relay.currentRound}/${relay.maxRounds}）`)
    }
    if (relay.status !== RELAY_STATUS.ACTIVE) {
      throw new RelayGuardError('INVALID_STATE', `当前任务状态为 ${relay.status}，无法提交验收`)
    }

    const normIssues = normalizeIssues(issues)
    const normScreens = normalizeStringList(screenshots, 12, 300)
    const cleanVideo = String(videoPath || normScreens.find(p => /\.mp4$/i.test(p)) || '').trim().slice(0, 300)
    const blockingIssues = normIssues.filter(i => i.severity === 'P0' || i.severity === 'P1')
    const rawVerdict = String(verdict || '').trim().toLowerCase()

    // Guard 1: Evidence-gated P0/P1 (0 round burned! Silently request retry with evidence)
    if (rawVerdict !== 'approve' && blockingIssues.length > 0) {
      const missingEvidence = blockingIssues.filter(i => !isEvidenceSubstantive(i.evidence, normScreens))
      if (missingEvidence.length > 0) {
        const msg = `第 ${relay.currentRound + 1} 轮拦截 1 次无证据打回（${missingEvidence[0].title}），未扣轮次，已要求补齐截图或报错日志`
        relay.silentGuards.push({
          round: relay.currentRound + 1,
          code: 'EVIDENCE_REQUIRED',
          message: msg,
          at: this.now(),
        })
        if (relay.silentGuards.length > 20) relay.silentGuards = relay.silentGuards.slice(-20)
        relay.activeTurnStartedAt = this.now()
        relay.updatedAt = this.now()
        this.persist()
        return {
          relay,
          action: 'retry_evidence',
          missingTitles: missingEvidence.map(i => i.title),
          notice: msg,
        }
      }
    }

    // Lock passed items so future rounds never regress or flip-flop
    const newPassed = normalizeStringList(passedItems, 20, 120)
    const existingPassSet = new Set(relay.lockedPasses.map(p => p.title.toLowerCase()))
    for (const p of newPassed) {
      if (!existingPassSet.has(p.toLowerCase())) {
        relay.lockedPasses.push({
          id: `lp-${randomBytes(2).toString('hex')}`,
          title: p,
          lockedAtRound: relay.currentRound + 1,
          lockedAt: this.now(),
        })
        existingPassSet.add(p.toLowerCase())
      }
    }

    relay.currentRound += 1
    relay.lastActivityAt = this.now()

    // Guard 2: P2-only cannot block -> auto-approve!
    let finalVerdict = rawVerdict === 'approve' ? 'approve' : 'request_changes'
    let autoApprovedReason = ''
    if (finalVerdict !== 'approve' && blockingIssues.length === 0) {
      finalVerdict = 'approve'
      autoApprovedReason = '验收机仅剩非阻塞 P2 细节建议，系统触发「不因 P2 卡死」规则自动放行。'
      relay.silentGuards.push({
        round: relay.currentRound,
        code: 'P2_CANNOT_BLOCK',
        message: autoApprovedReason,
        at: this.now(),
      })
    }

    const normBossReport = bossReport && typeof bossReport === 'object'
      ? {
          headline: String(bossReport.headline || '').trim().slice(0, 260),
          highlights: normalizeStringList(bossReport.highlights || [], 8, 160),
          howToUse: normalizeStringList(bossReport.howToUse || bossReport.how_to_use || [], 6, 160),
          fixedPlain: Array.isArray(bossReport.fixedPlain || bossReport.fixed_plain)
            ? (bossReport.fixedPlain || bossReport.fixed_plain)
                .filter(it => it && typeof it === 'object' && String(it.title || '').trim())
                .slice(0, 10)
                .map(it => ({
                  title: String(it.title || '').trim().slice(0, 140),
                  fix: String(it.fix || it.result || '').trim().slice(0, 200),
                }))
            : [],
          screenshotNotes: (() => {
            const rawNotes = bossReport.screenshotNotes || bossReport.screenshot_notes
            if (!rawNotes || typeof rawNotes !== 'object' || Array.isArray(rawNotes)) return {}
            const out = {}
            for (const [k, v] of Object.entries(rawNotes).slice(0, 20)) {
              const ck = String(k || '').trim().slice(0, 120)
              const cv = String(v || '').trim().slice(0, 160)
              if (ck && cv) out[ck] = cv
            }
            return out
          })(),
          previewHtml: String(bossReport.previewHtml || bossReport.preview_html || '').trim().slice(0, 160),
        }
      : null

    relay.turns.push({
      id: `trn-${this.now().toString(36)}-${randomBytes(2).toString('hex')}`,
      round: relay.currentRound,
      role: 'verifier',
      kind: 'review',
      hostId: relay.verifier.hostId,
      sessionId: relay.verifier.sessionId,
      verdict: finalVerdict,
      summary: String(summary || (finalVerdict === 'approve' ? '全部验收标准已达标通过' : '发现待修复问题')).trim().slice(0, 320),
      issues: normIssues,
      blockingCount: blockingIssues.length,
      passedItems: newPassed,
      screenshots: normScreens,
      videoPath: cleanVideo,
      videoHostId: cleanVideo ? relay.verifier.hostId : '',
      telemetry: telemetry && typeof telemetry === 'object' ? telemetry : null,
      ...(normBossReport ? { bossReport: normBossReport } : {}),
      at: this.now(),
    })
    if (relay.turns.length > MAX_TURNS_PER_RELAY) {
      relay.turns = relay.turns.slice(-MAX_TURNS_PER_RELAY)
    }

    if (finalVerdict === 'approve') {
      relay.status = RELAY_STATUS.APPROVED
      relay.nextTurnRole = 'human'
      relay.completedAt = this.now()
      relay.pauseCode = ''
      relay.pauseReason = autoApprovedReason
      relay.lastBlockingCount = 0
      relay.staleRejectStreak = 0
      relay.updatedAt = this.now()
      this.persist()
      return {
        relay,
        action: 'approved',
        notice: autoApprovedReason || `第 ${relay.currentRound}/${relay.maxRounds} 轮验收全部通过！`,
      }
    }

    // Guard 3: Hard max rounds cap
    if (relay.currentRound >= relay.maxRounds) {
      relay.status = RELAY_STATUS.PAUSED_MAX_ROUNDS
      relay.nextTurnRole = 'human'
      relay.pauseCode = 'MAX_ROUNDS_REACHED'
      relay.pauseReason = `已跑满 ${relay.maxRounds} 轮上限（剩余 ${blockingIssues.length} 项 P0/P1），已自动锁死等你决定是否续轮。`
      relay.updatedAt = this.now()
      this.persist()
      return { relay, action: 'max_rounds', notice: relay.pauseReason }
    }

    // Guard 4: Non-converging plateau breaker (3 consecutive rejections without reducing blocking count)
    if (relay.lastBlockingCount !== null && blockingIssues.length >= relay.lastBlockingCount) {
      relay.staleRejectStreak += 1
    } else {
      relay.staleRejectStreak = 0
    }
    relay.lastBlockingCount = blockingIssues.length

    if (relay.staleRejectStreak >= 3) {
      relay.status = RELAY_STATUS.ESCALATED_TO_HUMAN
      relay.nextTurnRole = 'human'
      relay.pauseCode = 'PLATEAU_BREAKER'
      relay.pauseReason = `连续 3 轮问题数未收敛（当前仍剩 ${blockingIssues.length} 项 P0/P1），已自动熔断防止空转。`
      relay.updatedAt = this.now()
      this.persist()
      return { relay, action: 'escalated', notice: relay.pauseReason }
    }

    relay.nextTurnRole = 'builder'
    relay.activeTurnStartedAt = this.now()
    relay.updatedAt = this.now()
    this.persist()
    return {
      relay,
      action: 'dispatch_builder',
      notice: `第 ${relay.currentRound}/${relay.maxRounds} 轮验收打回 ${blockingIssues.length} 项 P0/P1，已自动交回开发机修复`,
    }
  }

  recordDispute(id, { role = 'builder', builderClaim = '', verifierClaim = '' } = {}) {
    const relay = this.get(id)
    if (!relay) return null
    relay.status = RELAY_STATUS.PAUSED_DISPUTE
    relay.nextTurnRole = 'human'
    relay.pauseCode = 'DISPUTE'
    relay.pauseReason = '开发机与验收机对需求范围存在分歧，请老板一秒裁决。'
    relay.dispute = {
      raisedBy: role,
      builderClaim: String(builderClaim || '认为该项超出本次契约/不做清单').slice(0, 400),
      verifierClaim: String(verifierClaim || '认为该项属于必须修复的体验问题').slice(0, 400),
      at: this.now(),
    }
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  resolveDispute(id, { side = 'builder', note = '', addNonGoal = '' } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const chosen = side === 'verifier' ? 'verifier' : 'builder'
    const rulingText = note
      ? String(note).trim()
      : chosen === 'builder'
        ? '老板裁决：按开发机意见执行，该争议项记入明确不做清单，验收机不得再以此打回。'
        : '老板裁决：按验收机意见补修该项问题。'
    if (addNonGoal) {
      relay.contract.nonGoals = normalizeStringList([...relay.contract.nonGoals, addNonGoal])
    } else if (chosen === 'builder' && relay.dispute?.verifierClaim) {
      relay.contract.nonGoals = normalizeStringList([
        ...relay.contract.nonGoals,
        `不处理争议项：${relay.dispute.verifierClaim.slice(0, 90)}`,
      ])
    }
    relay.humanNotes.push({ text: rulingText, at: this.now() })
    relay.dispute = null
    relay.pauseCode = ''
    relay.pauseReason = ''
    relay.status = RELAY_STATUS.ACTIVE
    relay.nextTurnRole = chosen === 'builder' ? 'verifier' : 'builder'
    relay.activeTurnStartedAt = this.now()
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  extendRounds(id, { extraRounds = 10, note = '', addNonGoal = '' } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const add = Math.max(1, Math.min(30, Number.parseInt(String(extraRounds || 10), 10) || 10))
    relay.maxRounds = Math.min(60, relay.maxRounds + add)
    if (addNonGoal) {
      relay.contract.nonGoals = normalizeStringList([...relay.contract.nonGoals, addNonGoal])
    }
    if (String(note || '').trim()) {
      relay.humanNotes.push({ text: String(note).trim().slice(0, 600), addedRounds: add, at: this.now() })
    }
    relay.staleRejectStreak = 0
    relay.pauseCode = ''
    relay.pauseReason = ''
    relay.pauseDetail = ''
    relay.completedAt = 0
    relay.settledAt = 0
    relay.status = RELAY_STATUS.ACTIVE
    // Resume whichever role should act next; if settled/approved/builder-last, let builder incorporate boss note
    if (relay.nextTurnRole !== 'builder' && relay.nextTurnRole !== 'verifier') {
      relay.nextTurnRole = 'builder'
    }
    relay.activeTurnStartedAt = this.now()
    relay.lastActivityAt = this.now()
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  pause(id, { status = RELAY_STATUS.PAUSED_MANUAL, code = 'MANUAL_PAUSE', reason = '已手动暂停自动接力', detail = '', waitingForHostId = '' } = {}) {
    const relay = this.get(id)
    if (!relay) return null
    relay.status = status
    relay.pauseCode = code
    relay.pauseReason = String(reason || '').slice(0, 320)
    relay.pauseDetail = String(detail || '').slice(0, 500)
    relay.waitingForHostId = String(waitingForHostId || '')
    relay.updatedAt = this.now()
    this.persist()
    return relay
  }

  markMerging(id) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const now = this.now()
    if (!relay.cleanupStatus || typeof relay.cleanupStatus !== 'object') {
      relay.cleanupStatus = {}
    }
    relay.cleanupStatus.mergeState = 'merging'
    relay.cleanupStatus.mergeRequestedAt = now
    relay.cleanupStatus.mergeSummary = ''
    if (relay.status === RELAY_STATUS.SETTLED) {
      relay.status = RELAY_STATUS.APPROVED
      relay.settledAt = 0
    }
    relay.updatedAt = now
    this.persist()
    return relay
  }

  markMerged(id, { commitSha = '', summary = '' } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const now = this.now()
    if (!relay.cleanupStatus || typeof relay.cleanupStatus !== 'object') {
      relay.cleanupStatus = {}
    }
    relay.cleanupStatus.mergedToMain = true
    relay.cleanupStatus.mergeState = 'merged'
    if (commitSha) relay.cleanupStatus.mergedCommitSha = String(commitSha).trim().slice(0, 40)
    if (summary) relay.cleanupStatus.mergeSummary = String(summary).trim().slice(0, 240)
    relay.completedAt = now
    relay.updatedAt = now
    this.persist()
    return relay
  }

  settle(id, { action = 'archive', cleanupResult = null } = {}) {
    const relay = this.get(id)
    if (!relay) throw new RelayGuardError('NOT_FOUND', '找不到对应接力任务')
    const now = this.now()
    if (action === 'merge') {
      relay.cleanupStatus.mergedToMain = true
      relay.cleanupStatus.mergeState = 'merged'
    }
    if (action === 'discard') relay.cleanupStatus.discarded = true
    if (action === 'cleanup') {
      relay.cleanupStatus.subSessionsArchived = true
      if (cleanupResult?.builderCleaned) relay.cleanupStatus.builderWorktreeCleaned = true
      if (cleanupResult?.verifierCleaned) relay.cleanupStatus.verifierCloneCleaned = true
    }
    relay.status = action === 'discard' ? RELAY_STATUS.CANCELLED : RELAY_STATUS.SETTLED
    relay.nextTurnRole = 'human'
    relay.settledAt = now
    if (!relay.completedAt) relay.completedAt = now
    relay.updatedAt = now
    this.persist()
    return relay
  }

  deleteRelay(id) {
    if (!id || !this.relays.has(id)) return false
    this.relays.delete(id)
    this.persist()
    return true
  }

  autoSettleExpired(now = this.now()) {
    let changed = false
    for (const r of this.relays.values()) {
      if (
        r.status === RELAY_STATUS.APPROVED &&
        r.cleanupStatus?.mergeState !== 'merging' &&
        r.completedAt > 0 &&
        now - r.completedAt >= AUTO_SETTLE_AFTER_MS
      ) {
        r.status = RELAY_STATUS.SETTLED
        r.settledAt = now
        r.updatedAt = now
        changed = true
      }
    }
    if (changed) this.persist()
    return changed
  }
}
