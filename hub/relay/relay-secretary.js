/**
 * Super-Agent Blackboard Manager (`hub/relay/relay-secretary.js`)
 *
 * Strictly enforces Manager-vs-Worker separation (inspired by DeepSeek Super-Agent & Stably Orca):
 * - READS Blackboard state & Wave 1 Black-Box Diagnostics Ledger to synthesize plain-language briefings.
 * - TRIAGES every active relay into Green (autonomous cruise) / Yellow (needs 1-tap or 1-sentence boss
 *   judgment with concrete options & recommendation) / Red (hard guardrails: never edits code directly,
 *   never silently merges to main, never bypasses dangerous approvals, never leaks admin relays to members).
 * - ANSWERS progress / bottleneck / black-box / decision questions instantly at 0ms (Layer 1 deterministic
 *   analyst), with optional grounded BYOK cloud brain synthesis for open-ended questions (Layer 2).
 */
import { RELAY_STATUS, formatDurationPlain } from './relay-store.js'
import { classifyApprovalRisk } from '../voice/audio-and-pin.js'
import { translateApprovalDeterministic, sanitizeTextForVoiceBriefing } from '../voice/approval-briefing.js'

const SECRETARY_ALLOWED_ACTIONS = new Set([
  'confirm_scope',
  'intervene',
  'extend',
  'pause',
  'resume',
  'resolve_dispute',
  'approve_inline',
  'deny_inline',
  'merge',
  'archive',
  'cleanup',
])

function safeStr(val, maxLen = 240) {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function getLatestTurn(turns = [], kind = '') {
  if (!Array.isArray(turns)) return null
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (!kind || turns[i]?.kind === kind) return turns[i]
  }
  return null
}

function summarizeRecentBlackBoxHighlights(events = [], ds = {}) {
  const parts = []
  if (ds.duplicateBlockedCount > 0) parts.push(`拦下 ${ds.duplicateBlockedCount} 次重复派活`)
  if (ds.streamAutoResumeCount > 0) parts.push(`断流自动续写 ${ds.streamAutoResumeCount} 次`)
  if (ds.autoHealCount > 0) parts.push(`0 轮静默补齐交棒 ${ds.autoHealCount} 次`)
  if (ds.hostGitPushCount > 0) parts.push(`后台静默推分支 ${ds.hostGitPushCount} 次（零弹窗）`)
  if (ds.screenshotForwardCount > 0) parts.push(`跨机传报错图 ${ds.screenshotForwardCount} 张`)
  if (ds.contextResetCount > 0) parts.push(`自动换清爽会话 ${ds.contextResetCount} 次`)
  const recentErr = [...(events || [])].reverse().find(e => e?.level === 'error' || e?.level === 'warn')
  return {
    guardsSummary: parts.length > 0 ? parts.join('、') : '全程平稳运行，暂未触发异常护栏',
    recentWarning: recentErr ? safeStr(recentErr.message, 120) : '',
  }
}

/**
 * Evaluate a single Blackboard relay into a Green / Yellow / Red traffic-light card
 * with plain-Chinese status, black-box diagnosis, and structured 1-tap decision options.
 */
export function evaluateRelayTrafficLight(relay, detail = null, now = Date.now()) {
  if (!relay || typeof relay !== 'object') return null
  const det = detail && typeof detail === 'object' ? detail : relay
  const diag = det.diagnostics || null
  const ds = diag?.summary || {}
  const events = Array.isArray(diag?.events) ? diag.events : (Array.isArray(relay.events) ? relay.events : [])
  const turns = Array.isArray(det.turns) ? det.turns : (Array.isArray(relay.turns) ? relay.turns : [])
  const liveApprovals = Array.isArray(det.liveApprovals) ? det.liveApprovals : []
  const report = det.deliveryReport || null
  const latestHandoff = getLatestTurn(turns, 'handoff')
  const latestReview = getLatestTurn(turns, 'review')
  const activeRoleLabel = relay.nextTurnRole === 'verifier'
    ? `验收机 ${relay.verifier?.hostName || '验收电脑'}`
    : `开发机 ${relay.builder?.hostName || '开发电脑'}`
  const activeWorkPlain = formatDurationPlain(ds.activeWorkMs || 0)
  const waitingPlain = formatDurationPlain(ds.waitingOrIdleMs || 0)
  const totalPlain = formatDurationPlain(ds.totalElapsedMs || Math.max(0, now - Number(relay.createdAt || now)))
  const shieldTotal =
    Number(ds.duplicateBlockedCount || 0) +
    Number(ds.autoHealCount || 0) +
    Number(ds.streamAutoResumeCount || 0) +
    Number(ds.hostGitPushCount || 0) +
    Number(ds.screenshotForwardCount || 0) +
    Number(ds.contextResetCount || 0)
  const bb = summarizeRecentBlackBoxHighlights(events, ds)
  const lockedCount = Array.isArray(relay.lockedPasses) ? relay.lockedPasses.length : Number(relay.lockedPassCount || 0)

  const metrics = {
    currentRound: Number(relay.currentRound || 0),
    maxRounds: Number(relay.maxRounds || 10),
    totalPlain,
    activeWorkPlain,
    waitingPlain,
    shieldTotal,
    duplicateBlockedCount: Number(ds.duplicateBlockedCount || 0),
    autoHealCount: Number(ds.autoHealCount || 0),
    streamAutoResumeCount: Number(ds.streamAutoResumeCount || 0),
    hostGitPushCount: Number(ds.hostGitPushCount || 0),
    hostGitPushFailures: Number(ds.hostGitPushFailures || 0),
    screenshotForwardCount: Number(ds.screenshotForwardCount || 0),
    contextResetCount: Number(ds.contextResetCount || 0),
    lockedPassCount: lockedCount,
    totalEvents: events.length,
  }

  let trafficLight = 'green'
  let badgeLabel = '🟢 自动巡航中'
  let headline = ''
  let detailSummary = ''
  let decision = null

  // Priority 1: Live inline approval waiting on Builder/Verifier (held outside isolated safe whitelist!)
  if (liveApprovals.length > 0 && relay.status !== RELAY_STATUS.SETTLED && relay.status !== RELAY_STATUS.CANCELLED) {
    const ap = liveApprovals[0]
    const risk = classifyApprovalRisk(ap)
    const detTrans = translateApprovalDeterministic(ap, 'zh')
    const who = ap.role === 'verifier' ? '验收机' : '开发机'
    trafficLight = 'yellow'
    badgeLabel = risk.level === 'L2' ? '🟡 待拍板 · 高危操作确认' : '🟡 待拍板 · 越界操作确认'
    headline = `${who}停下来等你确认一条操作：${detTrans.summary}`
    detailSummary = `这条操作超出了「隔离区安全免打扰」白名单（风险等级 ${risk.level}${risk.reason ? `：${risk.reason}` : ''}），管家已帮你稳稳拦住，等你点头再动。`
    const apCmd = safeStr(ap.command || ap.commandLine || ap.summary || '', 180)
    const whyWithCmd = apCmd && !detTrans.summary.includes(apCmd.slice(0, 24))
      ? `${detTrans.summary}\n💻 待执行命令：${apCmd}`
      : detTrans.summary
    decision = {
      kind: 'live_approval',
      urgency: risk.level === 'L2' ? 100 : 92,
      title: `${who}请求确认：${safeStr(ap.promptTitle || ap.title || ap.command || '待审批操作', 56)}`,
      whyPlain: whyWithCmd,
      recommendation: risk.level === 'L2'
        ? '涉及高危或主干/敏感路径操作，管家建议先看清原命令再决定，不确定就点拒绝。'
        : '若符合你本轮预期可点放行；如果觉得没必要改这一步，直接拒绝让它换安全方式。',
      riskLevel: risk.level,
      approval: {
        hostId: ap.hostId,
        code: ap.code,
        agentId: ap.agentId || '',
        role: ap.role || 'builder',
        command: safeStr(ap.command || ap.commandLine || ap.summary || '', 180),
      },
      options: [
        {
          id: 'approve_inline',
          label: risk.level === 'L2' ? '⚠️ 核对无误，放行继续' : '✓ 放行这条操作',
          action: 'approve_inline',
          tone: risk.level === 'L2' ? 'amber' : 'teal',
          requiresConfirm: risk.level === 'L2',
          payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
        },
        {
          id: 'deny_inline',
          label: '✕ 拒绝，让它换方案',
          action: 'deny_inline',
          tone: 'danger',
          payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
        },
      ],
    }
  } else if (relay.status === RELAY_STATUS.PAUSED_DISPUTE && relay.dispute) {
    // Priority 2: Builder vs Verifier dispute -> Boss 1-tap ruling
    trafficLight = 'yellow'
    badgeLabel = '🟡 待拍板 · 双机意见分歧'
    const bClaim = safeStr(relay.dispute.builderClaim || '认为该要求超出本轮范围', 110)
    const vClaim = safeStr(relay.dispute.verifierClaim || '认为该问题影响实测体验需修复', 110)
    headline = `第 ${relay.currentRound}/${relay.maxRounds} 轮双机吵起来了，等你 1 秒拍板听谁的。`
    detailSummary = `开发机说：「${bClaim}」；验收机说：「${vClaim}」。管家已暂停两边避免内耗，你拍板后马上按你的口径继续跑。`
    decision = {
      kind: 'dispute',
      urgency: 95,
      title: '双机对修改范围有分歧，请拍板',
      whyPlain: `🔵 开发机主张：${bClaim}\n🟣 验收机主张：${vClaim}`,
      recommendation: '如果是体验真问题建议「听验收机修掉」；如果确实是无关加戏、你想先收口上线，就点「听开发机」跳过。',
      riskLevel: 'L1',
      options: [
        { id: 'side_verifier', label: '🟣 听验收机的（让开发去修）', action: 'resolve_dispute', tone: 'primary', payload: { side: 'verifier' } },
        { id: 'side_builder', label: '🔵 听开发机的（跳过该项）', action: 'resolve_dispute', tone: 'teal', payload: { side: 'builder' } },
      ],
    }
  } else if (relay.status === RELAY_STATUS.WAITING_SCOPE_CONFIRM) {
    // Priority 3: Scope confirmation before Round 1
    const criteria = Array.isArray(relay.contract?.acceptanceCriteria) ? relay.contract.acceptanceCriteria : []
    const nonGoals = Array.isArray(relay.contract?.nonGoals) ? relay.contract.nonGoals : []
    trafficLight = 'yellow'
    badgeLabel = '🟡 待拍板 · 确认改造范围'
    headline = `开发机已经列好 ${criteria.length} 条验收标准和 ${nonGoals.length} 条不做清单，等你点头开跑第 1 轮。`
    detailSummary = `验收标准要点：${criteria.slice(0, 3).join('；') || relay.goal}。不做边界：${nonGoals.slice(0, 2).join('；') || '不改主干、不做无关重构'}。`
    decision = {
      kind: 'scope_confirm',
      urgency: 90,
      title: '请确认本轮「做什么 / 不做什么」范围',
      whyPlain: `确认后两台电脑就严格按这 ${criteria.length || 1} 条标准自动互测，绝不跑偏加戏。`,
      recommendation: '清单如果没问题，直接点「确认开跑」即可进入自动闭环；想增删条件可以在下方直接说一句。',
      riskLevel: 'L0',
      options: [
        { id: 'confirm_scope', label: '✅ 范围没问题，立刻开跑', action: 'confirm_scope', tone: 'teal', payload: {} },
        { id: 'pause', label: '⏸ 先暂停，我再想想', action: 'pause', tone: 'neutral', payload: {} },
      ],
    }
  } else if (relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS || relay.status === RELAY_STATUS.ESCALATED_TO_HUMAN) {
    // Priority 4: Hit round cap or anti-spin escalation
    const isMax = relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS
    const openIssues = Array.isArray(latestReview?.issues) ? latestReview.issues.filter(i => i?.severity === 'P0' || i?.severity === 'P1') : []
    const topIssueText = openIssues[0] ? safeStr(openIssues[0].title, 64) : safeStr(relay.pauseReason || '仍有未完全通过项', 64)
    trafficLight = 'yellow'
    badgeLabel = isMax ? '🟡 待拍板 · 已满轮次' : '🟡 待拍板 · 防空转熔断'
    headline = isMax
      ? `已跑满 ${relay.currentRound}/${relay.maxRounds} 轮自动停住防烧额度，还剩「${topIssueText}」。`
      : `连续多轮卡在「${topIssueText}」，管家已自动熔断止损等你定夺。`
    detailSummary = `目前已锁定 ${lockedCount} 项达标功能（续跑绝不推倒重来）。耗时拆解：真干活 ${activeWorkPlain}，等待 ${waitingPlain}；黑匣子护栏：${bb.guardsSummary}。`
    decision = {
      kind: 'max_rounds_or_escalated',
      urgency: 86,
      title: isMax ? `已跑满 ${relay.maxRounds} 轮，要不要继续追加轮数？` : '触发防空转熔断，建议换思路或先收口',
      whyPlain: `卡点：${topIssueText}。已锁定的 ${lockedCount} 项成果都在独立分支里完好保存。`,
      recommendation: isMax
        ? '只差最后收尾的话，点「追加 5 轮继续」最省心；如果发现方向不对，可以先在下方插话给新思路。'
        : '连续几轮原地打转说明需要老板点拨一句，建议在下方发一句大白话新思路，或直接点「追加 5 轮换策略」。',
      riskLevel: 'L1',
      options: [
        { id: 'extend_5', label: '🚀 追加 5 轮无缝续跑', action: 'extend', tone: 'teal', payload: { extraRounds: 5 } },
        { id: 'pause', label: '⏸ 先停着，我自己看看原文', action: 'pause', tone: 'neutral', payload: {} },
      ],
    }
  } else if (
    relay.status === RELAY_STATUS.PAUSED_AUTH_OR_ENV ||
    relay.status === RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA ||
    relay.status === RELAY_STATUS.PAUSED_MANUAL ||
    relay.status === RELAY_STATUS.PAUSED_USER_TAKEOVER ||
    relay.status === RELAY_STATUS.WAITING_HOST_ONLINE
  ) {
    // Priority 5: Paused blocker / offline / auth / quota / takeover
    const reasonText = safeStr(relay.pauseReason || bb.recentWarning || '任务已暂停等待继续', 110)
    const isAuthOrEnv = relay.status === RELAY_STATUS.PAUSED_AUTH_OR_ENV
    const isOffline = relay.status === RELAY_STATUS.WAITING_HOST_ONLINE
    trafficLight = 'yellow'
    badgeLabel = isOffline
      ? '🟡 等待电脑上线'
      : isAuthOrEnv
        ? '🟡 待处理 · 缺权限或环境'
        : relay.status === RELAY_STATUS.PAUSED_USER_TAKEOVER
          ? '🟡 你正在亲自接管'
          : '🟡 任务已暂停待继续'
    headline = `第 ${relay.currentRound}/${relay.maxRounds} 轮已安全停住：${reasonText}`
    detailSummary = `进度完整保留在独立分支，不扣轮次。目前已干活 ${activeWorkPlain}，护栏记录：${bb.guardsSummary}。`
    const opts = [
      { id: 'resume', label: isOffline ? '🔄 检查并立即续跑' : '▶ 恢复自动接力', action: 'resume', tone: 'teal', payload: {} },
    ]
    if (isAuthOrEnv || relay.pauseCode === 'HOST_GIT_PUSH_FAILED') {
      opts.push({ id: 'pause_stay', label: '⏸ 先保持暂停我去修权限', action: 'pause', tone: 'neutral', payload: {} })
    }
    decision = {
      kind: 'paused_blocker',
      urgency: isOffline ? 68 : 82,
      title: isOffline ? '等待电脑重新上线后自动继续' : '遇到外部阻塞已安全暂停，处理后一键续跑',
      whyPlain: reasonText,
      recommendation: isOffline
        ? '电脑唤醒联网后黑板会自动无缝续跑，你也可以等它上线后点一下「恢复自动接力」。'
        : isAuthOrEnv
          ? '补好电脑上的 GitHub 授权或 .env 密钥后，点「恢复自动接力」会接着刚才那一轮往下走。'
          : '确认没问题后点「恢复自动接力」，管家会先检查电脑是否在忙，绝不重复派活。',
      riskLevel: 'L0',
      options: opts,
    }
  } else if (relay.status === RELAY_STATUS.APPROVED) {
    const isMerged = Boolean(relay.cleanupStatus?.mergedToMain || relay.cleanupStatus?.mergeState === 'merged')
    const isMerging = relay.cleanupStatus?.mergeState === 'merging'
    if (isMerging) {
      trafficLight = 'green'
      badgeLabel = '🟢 正在合并到主干'
      headline = `验收已通过，开发机正在把独立分支安全合并回 ${relay.baseBranch || 'main'}。`
      detailSummary = `共跑 ${relay.currentRound}/${relay.maxRounds} 轮，实际干活 ${activeWorkPlain}；等合并完成会立刻给你报喜。`
    } else if (isMerged) {
      trafficLight = 'green'
      badgeLabel = '🟢 已合并主干 · 可随时归档'
      headline = `全部验收通过并已合并到 ${relay.baseBranch || 'main'}${relay.cleanupStatus?.mergedCommitSha ? ` (${relay.cleanupStatus.mergedCommitSha})` : ''}，可以直接用啦。`
      detailSummary = `全程共 ${relay.currentRound} 轮，真干活 ${activeWorkPlain}，等待 ${waitingPlain}；黑匣子护栏：${bb.guardsSummary}。`
    } else {
      // Priority 6: Approved and waiting for Boss to review & merge/polish!
      const plainHeadline = safeStr(report?.headline || latestReview?.summary || '全部验收标准已达标，可以直接体验', 90)
      const fixedCount = Array.isArray(report?.fixedPlain) && report.fixedPlain.length > 0
        ? report.fixedPlain.length
        : (Array.isArray(report?.fixedIssues) ? report.fixedIssues.length : 0)
      trafficLight = 'yellow'
      badgeLabel = '🟡 待拍板 · 验收已过待收尾'
      headline = `好消息！第 ${relay.currentRound}/${relay.maxRounds} 轮全部验过：${plainHeadline}`
      detailSummary = `这次帮你排掉了 ${fixedCount} 个真坑、锁定 ${lockedCount} 项达标；实际干活 ${activeWorkPlain}（等待 ${waitingPlain}），黑匣子护栏：${bb.guardsSummary}。`
      decision = {
        kind: 'ready_to_merge',
        urgency: 75,
        title: '双机验收已全部通过，等你拍板收尾',
        whyPlain: plainHeadline,
        recommendation: '建议先翻一下下方的终验报告与实测截图，满意就点「确认合并到 main」；还想微调直接点「追 4 轮」，系统会自动清爽换棒。',
        riskLevel: 'L2',
        options: [
          {
            id: 'merge_main',
            label: `🔀 满意，确认合并到 ${relay.baseBranch || 'main'}`,
            confirmLabel: `⚠️ 再点一次，确认合并到 ${relay.baseBranch || 'main'}`,
            action: 'merge',
            tone: 'primary',
            requiresConfirm: true,
            payload: { confirmMerge: true },
          },
          { id: 'extend_4', label: '＋ 还想改（追 4 轮）', action: 'extend', tone: 'teal', payload: { extraRounds: 4 } },
          { id: 'archive', label: '🧹 先归档清理副本', action: 'archive', tone: 'neutral', payload: {} },
        ],
      }
    }
  } else if (relay.status === RELAY_STATUS.SETTLED || relay.status === RELAY_STATUS.CANCELLED) {
    trafficLight = 'green'
    badgeLabel = relay.status === RELAY_STATUS.CANCELLED ? '⚪ 已取消归档' : '🟢 已完成归档'
    headline = relay.status === RELAY_STATUS.CANCELLED
      ? `该黑板任务已取消归档（共跑 ${relay.currentRound} 轮）。`
      : `该黑板任务已完成收尾并归档（共跑 ${relay.currentRound} 轮，实际干活 ${activeWorkPlain}）。`
    detailSummary = `黑匣子完整留档 ${events.length} 条记录，护栏：${bb.guardsSummary}。`
  } else {
    // ACTIVE or SCOPING -> Green autonomous cruise!
    trafficLight = 'green'
    badgeLabel = relay.status === RELAY_STATUS.SCOPING ? '🟢 正在起草范围' : '🟢 自动巡航中'
    const turnElapsedMs = relay.activeTurnStartedAt ? Math.max(0, now - Number(relay.activeTurnStartedAt)) : 0
    const turnElapsedPlain = turnElapsedMs >= 1000 ? formatDurationPlain(turnElapsedMs) : '刚开始'
    const lastStepNote = latestReview?.issues?.length
      ? `上一轮验收机挑出 ${latestReview.issues.length} 个问题，开发机正对着修复`
      : latestHandoff?.summary
        ? `上一轮开发交棒：${safeStr(latestHandoff.summary, 72)}${String(latestHandoff.summary || '').trim().length > 72 ? '…' : ''}`
        : '正在推进首轮核心实现'
    headline = relay.status === RELAY_STATUS.SCOPING
      ? `开发机 ${relay.builder?.hostName || ''} 正在起草范围清单（已用 ${turnElapsedPlain}），出稿后会叫你确认。`
      : `当前第 ${relay.currentRound}/${relay.maxRounds} 轮，${activeRoleLabel} 正在干活（本轮已跑 ${turnElapsedPlain}），一切正常。`
    detailSummary = `${lastStepNote}。累计真干活 ${activeWorkPlain}，已锁定 ${lockedCount} 项达标；黑匣子护栏：${bb.guardsSummary}。`
  }

  return {
    relayId: relay.id,
    title: relay.title,
    project: relay.project,
    status: relay.status,
    mode: relay.mode,
    gitBranch: relay.gitBranch || '',
    baseBranch: relay.baseBranch || 'main',
    trafficLight,
    badgeLabel,
    headline,
    detailSummary,
    decision,
    metrics,
    guardsSummary: bb.guardsSummary,
    recentWarning: bb.recentWarning,
    builderHost: relay.builder?.hostName || relay.builder?.hostId || '',
    verifierHost: relay.verifier?.hostName || relay.verifier?.hostId || '',
    nextTurnRole: relay.nextTurnRole || 'builder',
  }
}

/**
 * Build a complete Super-Agent Blackboard Manager briefing across active (or one specific) relay.
 */
export function buildBlackboardSecretaryBrief(relayEngine, { relayId = '', now = Date.now() } = {}) {
  if (!relayEngine?.store) {
    return {
      ok: true,
      generatedAt: now,
      activeCount: 0,
      yellowCount: 0,
      greenCount: 0,
      overviewText: '当前没有正在运行的双机黑板任务。',
      yellowDecisions: [],
      relays: [],
      compactForVoice: [],
    }
  }

  const allRaw = relayId
    ? [relayEngine.store.get(relayId)].filter(Boolean)
    : relayEngine.store.listAll().filter(r => r && (r.status !== RELAY_STATUS.SETTLED && r.status !== RELAY_STATUS.CANCELLED))

  const cards = allRaw
    .map(r => {
      const detail = typeof relayEngine.getRelayDetail === 'function' ? relayEngine.getRelayDetail(r.id) : null
      return evaluateRelayTrafficLight(r, detail, now)
    })
    .filter(Boolean)

  const yellowDecisions = cards
    .filter(c => c.trafficLight === 'yellow' && c.decision)
    .map(c => ({
      ...c.decision,
      relayId: c.relayId,
      relayTitle: c.title,
      decisionTitle: c.decision.title,
      title: c.title,
      project: c.project,
      badgeLabel: c.badgeLabel,
      headline: c.headline,
    }))
    .sort((a, b) => (b.urgency || 0) - (a.urgency || 0))

  const greenCards = cards.filter(c => c.trafficLight === 'green')

  let overviewText = ''
  if (cards.length === 0) {
    overviewText = '目前没有运行中的双机黑板任务，电脑都空着随时待命。'
  } else if (yellowDecisions.length > 0) {
    const top = yellowDecisions[0]
    const extra = yellowDecisions.length > 1 ? `另外还有 ${yellowDecisions.length - 1} 个待拍板项。` : ''
    const runningNote = greenCards.length > 0 ? `另有 ${greenCards.length} 个黑板任务正在自动巡航中。` : ''
    overviewText = `当前有 ${yellowDecisions.length} 个黑板事项等你拍板：优先看「${safeStr(top.title, 26)}」——${top.headline}${extra}${runningNote}`
  } else {
    const lead = greenCards[0]
    const leadHeadline = String(lead.headline || '').replace(/[。！？!?]+$/, '')
    const more = greenCards.length > 1 ? `；另外还有 ${greenCards.length - 1} 个任务在后台同步推进。` : '。'
    overviewText = `全部 ${greenCards.length} 个黑板任务都在绿灯自动巡航，不用你操心。重点看「${safeStr(lead.title, 26)}」：${leadHeadline}${more}`
  }

  const compactForVoice = cards.slice(0, 5).map(c => ({
    relayId: c.relayId,
    title: safeStr(c.title, 42),
    project: c.project,
    status: c.status,
    round: `${c.metrics.currentRound}/${c.metrics.maxRounds}`,
    trafficLight: c.trafficLight,
    headline: safeStr(c.headline, 110),
    activeWork: c.metrics.activeWorkPlain,
    waiting: c.metrics.waitingPlain,
    guards: safeStr(c.guardsSummary, 90),
    ...(c.decision
      ? {
          pendingDecision: {
            kind: c.decision.kind,
            title: safeStr(c.decision.title, 64),
            why: safeStr(c.decision.whyPlain, 130),
            recommendation: safeStr(c.decision.recommendation, 90),
            options: (c.decision.options || []).map(o => ({ action: o.action, label: o.label })),
          },
        }
      : {}),
  }))

  return {
    ok: true,
    generatedAt: now,
    activeCount: cards.length,
    yellowCount: yellowDecisions.length,
    greenCount: greenCards.length,
    overviewText,
    yellowDecisions,
    relays: cards,
    compactForVoice,
  }
}

/**
 * Layer-1 0ms deterministic plain-Chinese Black-Box Q&A + optional Layer-2 BYOK brain synthesis.
 * NEVER fabricates files, commits, or executed mutations.
 */
export async function answerBlackboardQuestion({
  relayEngine,
  relayId = '',
  question = '',
  voiceCopilot = null,
  profileId = '',
  lang = 'zh',
  now = Date.now(),
} = {}) {
  const q = safeStr(question, 300)
  const isEn = String(lang || '').toLowerCase().startsWith('en')
  const brief = buildBlackboardSecretaryBrief(relayEngine, { relayId, now })

  if (!brief.relays || brief.relays.length === 0) {
    const emptyMsg = isEn
      ? 'There are no active Blackboard relay tasks right now.'
      : '目前没有正在进行的双机黑板任务。你可以先在首页点「新建对话 → 双机自动验收闭环」发起一个，我就帮你全程盯着。'
    return {
      ok: true,
      mode: 'deterministic',
      answer: emptyMsg,
      trafficLight: 'green',
      decision: null,
      suggestedActions: [],
      brief,
    }
  }

  // Target specific relay or the highest-urgency Yellow-Light decision first, then first active relay
  const topYellowId = brief.yellowDecisions?.[0]?.relayId || ''
  const target =
    (relayId && brief.relays.find(r => r.relayId === relayId)) ||
    (topYellowId && brief.relays.find(r => r.relayId === topYellowId)) ||
    brief.relays[0]

  const detail = typeof relayEngine?.getRelayDetail === 'function' ? relayEngine.getRelayDetail(target.relayId) : null
  const diag = detail?.diagnostics || null
  const ds = diag?.summary || {}
  const events = Array.isArray(diag?.events) ? diag.events : []
  const report = detail?.deliveryReport || null
  const latestReview = getLatestTurn(detail?.turns || [], 'review')
  const openIssues = Array.isArray(latestReview?.issues)
    ? latestReview.issues.filter(i => i?.severity === 'P0' || i?.severity === 'P1')
    : []

  let deterministicAnswer = ''
  let intent = 'overview'

  if (/(卡在哪|为什么.*慢|怎么这么慢|出什么问题|报错|失败|卡住|黑匣子|耗时|等了多久|诊断|\b(?:stuck|slow|error|fail|stall|why|bottleneck|blackbox|diag)\b)/i.test(q)) {
    intent = 'diagnose'
    const issuePart = openIssues.length > 0
      ? `最新一轮验收发现 ${openIssues.length} 个阻塞项，首要问题是「${safeStr(openIssues[0].title, 60)}」。`
      : target.recentWarning
        ? `最近一条告警是：${target.recentWarning}。`
        : '目前没有未解决的卡死报错。'
    const timePart = `时间账本：总耗时 ${target.metrics.totalPlain}，其中真干活 ${target.metrics.activeWorkPlain}，等待/暂停 ${target.metrics.waitingPlain}。`
    const guardPart = `黑匣子护栏实绩：${target.guardsSummary}。`
    deterministicAnswer = `帮你查完「${safeStr(target.title, 26)}」的黑匣子了：${issuePart}${timePart}${guardPart}${target.decision ? ` 当前卡点：${target.decision.title}，可直接点上方按钮拍板。` : ' 整体健康，不用额外干预。'}`
  } else if (/(拍板|决定|分歧|选哪|怎么办|听谁|审批|授权|\b(?:decide|decision|dispute|approve|choose|action)\b)/i.test(q)) {
    intent = 'decision'
    if (target.decision) {
      const optLabels = (target.decision.options || []).map((o, i) => `${i + 1}. ${o.label}`).join('；')
      const totalYellow = !relayId ? (brief.yellowDecisions?.length || 1) : 1
      const countPrefix = totalYellow > 1
        ? `目前共有 ${totalYellow} 件事等你拍板，最紧急的是「${safeStr(target.title, 26)}」——【${target.decision.title}】。`
        : `目前有 1 件事等你拍板——【${target.decision.title}】。`
      deterministicAnswer = `${countPrefix}情况：${safeStr(target.decision.whyPlain, 150)}。管家建议：${target.decision.recommendation}（可直接选：${optLabels}）`
    } else {
      deterministicAnswer = `目前「${safeStr(target.title, 26)}」处于绿灯自动巡航，没有任何需要你拍板的卡点。${target.headline}`
    }
  } else if (/(成果|做成了什么|改了什么|修了哪些|亮点|能用吗|总结|报告|\b(?:result|done|fixed|highlight|summary|report|ready)\b)/i.test(q)) {
    intent = 'results'
    const highlights = Array.isArray(report?.highlights) ? report.highlights.slice(0, 3) : []
    const fixedPlain = Array.isArray(report?.fixedPlain) ? report.fixedPlain.slice(0, 3) : []
    if (report?.ready) {
      const hlStr = highlights.length > 0 ? `主要成果：${highlights.join('；')}。` : ''
      const fixStr = fixedPlain.length > 0 ? `过程中排掉的真坑：${fixedPlain.map(f => `${f.title}（${f.fix}）`).join('；')}。` : ''
      deterministicAnswer = `「${safeStr(target.title, 26)}」已经全部验过啦！总评：${report.headline || target.headline}。${hlStr}${fixStr}共跑 ${target.metrics.currentRound}/${target.metrics.maxRounds} 轮，真干活 ${target.metrics.activeWorkPlain}。`
    } else {
      deterministicAnswer = `「${safeStr(target.title, 26)}」还在推进中（第 ${target.metrics.currentRound}/${target.metrics.maxRounds} 轮）。${target.detailSummary}`
    }
  } else if (/(护栏|自愈|断流|防重|代推|传图|换棒|\b(?:guard|heal|eof|push|screenshot|reset)\b)/i.test(q)) {
    intent = 'guards'
    deterministicAnswer = `「${safeStr(target.title, 26)}」全程共记录 ${events.length} 条黑匣子事件，稳固护栏共介入 ${target.metrics.shieldTotal} 次：防重派 ${target.metrics.duplicateBlockedCount} 次、0 轮自愈 ${target.metrics.autoHealCount} 次、断流自动续写 ${target.metrics.streamAutoResumeCount} 次、后台免弹窗代推 ${target.metrics.hostGitPushCount} 次（失败 ${target.metrics.hostGitPushFailures} 次）、跨机传报错图 ${target.metrics.screenshotForwardCount} 张、验收后清爽换棒 ${target.metrics.contextResetCount} 次。`
  } else {
    intent = 'overview'
    deterministicAnswer = `${target.headline} ${target.detailSummary}${target.decision ? ` 管家建议：${target.decision.recommendation}` : ''}`
  }

  let finalAnswer = deterministicAnswer
  let mode = 'deterministic'

  // Layer 2: Optional grounded BYOK cloud brain synthesis ONLY for open-ended non-preset questions
  const isOpenEnded = Boolean(q) && intent === 'overview' && !/^(?:进度|状态|现在怎么样|汇报一下)[？?吗呢]*$/.test(q)
  if (isOpenEnded && voiceCopilot && typeof voiceCopilot._callBrainModel === 'function' && voiceCopilot.vault) {
    try {
      const profile = voiceCopilot._resolveEffectiveProfile?.(profileId)
      if (profile?.brain?.provider && profile.brain.provider !== 'native') {
        const systemPrompt = [
          '你是 PocketAgents 的「Super-Agent 黑板大管家」，只读黑板与黑匣子账本，用 2～4 句自然大白话中文回答老板的问题。',
          '铁律：',
          '1. 只能依据下方真实黑板数据回答，严禁编造文件名、提交号、报错或假设结果。',
          '2. 你绝不直接改代码，也绝不能声称已经帮老板执行了合并、放行或修改（你只是在回答问题和给建议）。',
          '3. 禁止堆技术术语，像靠谱的资深研发主管一样把「卡在哪、耗时花在哪、建议老板怎么拍板」说清。',
        ].join('\n')
        const groundedContext = JSON.stringify({
          relay: {
            title: target.title,
            status: target.status,
            round: `${target.metrics.currentRound}/${target.metrics.maxRounds}`,
            trafficLight: target.trafficLight,
            headline: target.headline,
            detailSummary: target.detailSummary,
            decision: target.decision,
            metrics: target.metrics,
            recentEvents: events.slice(-10).map(e => `${e.code}: ${e.message}`),
          },
        })
        let timer = null
        const llmRes = await Promise.race([
          voiceCopilot._callBrainModel(
            { ...profile.brain, thinkingLevel: 'off', maxTokens: 220 },
            { systemPrompt, history: [], userText: `老板提问：${q}\n\n黑板真实账本：\n${groundedContext}` },
          ),
          new Promise(resolve => {
            timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 4500)
            timer.unref?.()
          }),
        ])
        if (timer) clearTimeout(timer)
        const rawText = String(llmRes?.rawText || '').trim()
        if (llmRes?.ok && rawText && rawText.length <= 420 && !/^\{/.test(rawText)) {
          finalAnswer = sanitizeTextForVoiceBriefing(rawText, 360)
          mode = 'cloud_grounded'
        }
      }
    } catch {
      // Fall back cleanly to deterministic Layer-1 black-box answer
    }
  }

  return {
    ok: true,
    mode,
    intent,
    relayId: target.relayId,
    answer: finalAnswer,
    trafficLight: target.trafficLight,
    badgeLabel: target.badgeLabel,
    decision: target.decision,
    suggestedActions: target.decision?.options || [],
    brief,
  }
}

/**
 * Execute an explicit boss-confirmed Blackboard decision safely through NativeRelayEngine.
 * Enforces hard red-line guardrails (never edits code directly; merge requires explicit confirmMerge=true).
 */
export async function executeSecretaryDecision({
  relayEngine,
  hub = null,
  relayId = '',
  action = '',
  side = '',
  note = '',
  extraRounds = 5,
  confirmMerge = false,
  approvalHostId = '',
  approvalCode = '',
  approvalAgentId = '',
  source = 'secretary_ui',
} = {}) {
  const cleanAction = String(action || '').trim().toLowerCase()
  if (!SECRETARY_ALLOWED_ACTIONS.has(cleanAction)) {
    return { ok: false, code: 'ACTION_NOT_ALLOWED', error: `黑板管家不支持该操作：${cleanAction || '(空)'}` }
  }
  const cleanRelayId = String(relayId || '').trim()
  const relay = cleanRelayId ? relayEngine?.store?.get?.(cleanRelayId) : null
  if (!relay) {
    return { ok: false, code: 'RELAY_NOT_FOUND', error: '找不到对应的双机黑板任务' }
  }

  const recordAudit = (msg) => {
    relayEngine.store.recordEvent(relay.id, {
      level: 'info',
      code: 'SECRETARY_DECISION_APPLIED',
      role: 'human',
      message: msg,
      meta: { action: cleanAction, source },
    })
  }

  let out = null
  if (cleanAction === 'confirm_scope') {
    out = await relayEngine.confirmScope(relay.id, { note })
    if (out?.ok) recordAudit(`通过黑板管家确认范围并启动第 1 轮${note ? `（附注：${safeStr(note, 60)}）` : ''}`)
  } else if (cleanAction === 'intervene') {
    const cleanNote = safeStr(note, 600)
    if (!cleanNote) return { ok: false, code: 'NOTE_REQUIRED', error: '请填写要转达给双机的指示内容' }
    out = await relayEngine.intervene(relay.id, { message: cleanNote })
    if (out?.ok) recordAudit(`通过黑板管家下发老板插话：${safeStr(cleanNote, 80)}`)
  } else if (cleanAction === 'extend') {
    const add = Math.max(1, Math.min(30, Number.parseInt(String(extraRounds || 5), 10) || 5))
    out = await relayEngine.extend(relay.id, { extraRounds: add, note })
    if (out?.ok) recordAudit(`通过黑板管家追加 ${add} 轮继续跑${note ? `（附注：${safeStr(note, 60)}）` : ''}`)
  } else if (cleanAction === 'pause') {
    out = relayEngine.pauseRelay(relay.id, note || '已通过黑板管家暂停自动接力')
    if (out?.ok) recordAudit('通过黑板管家暂停自动接力')
  } else if (cleanAction === 'resume') {
    out = await relayEngine.resumeRelay(relay.id, { note })
    if (out?.ok) recordAudit(`通过黑板管家恢复自动接力${out.skippedRunning ? '（电脑仍在跑，已防重切回盯守）' : ''}`)
  } else if (cleanAction === 'resolve_dispute') {
    const cleanSide = ['builder', 'verifier', 'custom'].includes(String(side || '').toLowerCase())
      ? String(side).toLowerCase()
      : 'verifier'
    out = await relayEngine.resolveDispute(relay.id, { side: cleanSide, note })
    if (out?.ok) {
      const sideZh = cleanSide === 'builder' ? '听开发机' : cleanSide === 'verifier' ? '听验收机' : '老板折中裁决'
      recordAudit(`通过黑板管家拍板分歧：${sideZh}${note ? `（${safeStr(note, 60)}）` : ''}`)
    }
  } else if (cleanAction === 'approve_inline' || cleanAction === 'deny_inline') {
    const hostTarget = String(approvalHostId || '').trim()
    const codeTarget = String(approvalCode || '').trim()
    if (!hostTarget || !codeTarget || !hub || typeof hub.queueCommand !== 'function') {
      return { ok: false, code: 'APPROVAL_TARGET_MISSING', error: '缺少待审批单号或目标电脑连接' }
    }
    const allow = cleanAction === 'approve_inline'
    const queued = hub.queueCommand(hostTarget, {
      type: allow ? 'approve' : 'deny',
      code: codeTarget,
      ...(approvalAgentId ? { agentId: String(approvalAgentId) } : {}),
    })
    if (!queued?.ok) {
      return { ok: false, code: 'APPROVAL_DISPATCH_FAILED', error: queued?.error || '下发审批结果失败' }
    }
    recordAudit(`通过黑板管家${allow ? '放行' : '拒绝'}了越界审批（${codeTarget}）`)
    out = {
      ok: true,
      relay: relayEngine.getRelayDetail(relay.id),
      toast: allow ? '✓ 管家已为你放行该操作，闭环继续' : '✕ 管家已拒绝该操作，让它换安全方案',
    }
  } else if (cleanAction === 'merge') {
    // Hard Red-Light Gate: NEVER silently merge to main without explicit boss confirmation!
    if (confirmMerge !== true) {
      return {
        ok: false,
        requiresConfirm: true,
        code: 'MERGE_CONFIRM_REQUIRED',
        error: `合并到 ${relay.baseBranch || 'main'} 属于关键收尾动作，必须由你明确确认后管家才能执行。`,
      }
    }
    out = await relayEngine.settleRelay(relay.id, { action: 'merge' })
    if (out?.ok) recordAudit(`老板明确确认后，通过黑板管家发起合并到 ${relay.baseBranch || 'main'}`)
  } else if (cleanAction === 'archive' || cleanAction === 'cleanup') {
    out = await relayEngine.settleRelay(relay.id, {
      action: cleanAction,
      cleanupWorkspaces: cleanAction === 'cleanup',
    })
    if (out?.ok) recordAudit(`通过黑板管家完成${cleanAction === 'cleanup' ? '归档并清理临时副本' : '归档收尾'}`)
  }

  return {
    ...(out || { ok: false, error: '执行失败' }),
    secretaryBrief: buildBlackboardSecretaryBrief(relayEngine, { relayId: relay.id }),
  }
}
