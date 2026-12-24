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
 * - Full bilingual support (`zh` / `en`) and native multiple-choice question option rendering.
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
  'answer_question',
  'merge',
  'archive',
  'cleanup',
])

function isEnglishLang(lang = '') {
  return String(lang || '').trim().toLowerCase().startsWith('en')
}

function safeStr(val, maxLen = 240) {
  return String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function formatDurationLang(ms = 0, isEn = false) {
  if (!isEn) return formatDurationPlain(ms)
  const safe = Math.max(0, Math.round(Number(ms) || 0))
  if (safe < 1000) return '<1s'
  const sec = Math.round(safe / 1000)
  const hrs = Math.floor(sec / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  const remSec = sec % 60
  if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`
  if (mins > 0) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`
  return `${remSec}s`
}

function getLatestTurn(turns = [], kind = '') {
  if (!Array.isArray(turns)) return null
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (!kind || turns[i]?.kind === kind) return turns[i]
  }
  return null
}

function summarizeRecentBlackBoxHighlights(events = [], ds = {}, isEn = false) {
  const parts = []
  if (isEn) {
    if (ds.duplicateBlockedCount > 0) parts.push(`blocked ${ds.duplicateBlockedCount} duplicate dispatch${ds.duplicateBlockedCount > 1 ? 'es' : ''}`)
    if (ds.streamAutoResumeCount > 0) parts.push(`auto-resumed ${ds.streamAutoResumeCount} stream drop${ds.streamAutoResumeCount > 1 ? 's' : ''}`)
    if (ds.autoHealCount > 0) parts.push(`0-round auto-healed ${ds.autoHealCount} handoff${ds.autoHealCount > 1 ? 's' : ''}`)
    if (ds.hostGitPushCount > 0) parts.push(`silent host push ${ds.hostGitPushCount}x`)
    if (ds.screenshotForwardCount > 0) parts.push(`forwarded ${ds.screenshotForwardCount} error screenshot${ds.screenshotForwardCount > 1 ? 's' : ''}`)
    if (ds.contextResetCount > 0) parts.push(`fresh context reset ${ds.contextResetCount}x`)
  } else {
    if (ds.duplicateBlockedCount > 0) parts.push(`拦下 ${ds.duplicateBlockedCount} 次重复派活`)
    if (ds.streamAutoResumeCount > 0) parts.push(`断流自动续写 ${ds.streamAutoResumeCount} 次`)
    if (ds.autoHealCount > 0) parts.push(`0 轮静默补齐交棒 ${ds.autoHealCount} 次`)
    if (ds.hostGitPushCount > 0) parts.push(`后台静默推分支 ${ds.hostGitPushCount} 次（零弹窗）`)
    if (ds.screenshotForwardCount > 0) parts.push(`跨机传报错图 ${ds.screenshotForwardCount} 张`)
    if (ds.contextResetCount > 0) parts.push(`自动换清爽会话 ${ds.contextResetCount} 次`)
  }
  const recentErr = [...(events || [])].reverse().find(e => e?.level === 'error' || e?.level === 'warn')
  return {
    guardsSummary: parts.length > 0
      ? parts.join(isEn ? ', ' : '、')
      : (isEn ? 'Running smoothly with no guard interventions needed yet' : '全程平稳运行，暂未触发异常护栏'),
    recentWarning: recentErr ? safeStr(recentErr.message, 120) : '',
  }
}

function extractQuestionApprovalDetails(ap) {
  if (!ap || typeof ap !== 'object') return null
  const hasQuestionsArr = Array.isArray(ap.questions) && ap.questions.length > 0
  const isQuestion = ap.kind === 'question' || hasQuestionsArr || String(ap.code || '').startsWith('WBQ-')
  if (!isQuestion) return null
  const questions = hasQuestionsArr ? ap.questions : []
  const q0 = questions[0] || null
  const qId = String(q0?.id || 'q_1')
  const qPrompt = safeStr(
    q0?.question || q0?.prompt || q0?.title || ap.promptTitle || ap.reason || ap.summary || ap.title || '',
    180,
  )
  const rawOpts = Array.isArray(q0?.options) && q0.options.length > 0
    ? q0.options
    : (Array.isArray(ap.options) ? ap.options : [])
  const normalizedOpts = rawOpts
    .map((o, idx) => {
      if (typeof o === 'string') return { index: idx + 1, label: safeStr(o, 80), description: '' }
      const label = safeStr(o?.label || o?.title || o?.name || o?.value || '', 80)
      if (!label) return null
      return {
        index: Number(o?.index) || (idx + 1),
        label,
        description: safeStr(o?.description || '', 100),
      }
    })
    .filter(Boolean)
  const isMultiSelect = Boolean(q0?.multiSelect)
  const isMultiQuestion = questions.length > 1
  return {
    questions: hasQuestionsArr ? questions : [{ id: qId, question: qPrompt, options: normalizedOpts }],
    qId,
    qPrompt,
    options: normalizedOpts,
    isMultiSelect,
    isMultiQuestion,
  }
}

/**
 * Evaluate a single Blackboard relay into a Green / Yellow / Red traffic-light card
 * with plain-language status, black-box diagnosis, and structured 1-tap decision options.
 */
export function evaluateRelayTrafficLight(relay, detail = null, now = Date.now(), { lang = 'zh' } = {}) {
  if (!relay || typeof relay !== 'object') return null
  const isEn = isEnglishLang(lang)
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
    ? (isEn ? `Verifier (${relay.verifier?.hostName || 'Verifier'})` : `验收机 ${relay.verifier?.hostName || '验收电脑'}`)
    : (isEn ? `Builder (${relay.builder?.hostName || 'Builder'})` : `开发机 ${relay.builder?.hostName || '开发电脑'}`)
  const activeWorkPlain = formatDurationLang(ds.activeWorkMs || 0, isEn)
  const waitingPlain = formatDurationLang(ds.waitingOrIdleMs || 0, isEn)
  const totalPlain = formatDurationLang(ds.totalElapsedMs || Math.max(0, now - Number(relay.createdAt || now)), isEn)
  const shieldTotal =
    Number(ds.duplicateBlockedCount || 0) +
    Number(ds.autoHealCount || 0) +
    Number(ds.streamAutoResumeCount || 0) +
    Number(ds.hostGitPushCount || 0) +
    Number(ds.screenshotForwardCount || 0) +
    Number(ds.contextResetCount || 0)
  const bb = summarizeRecentBlackBoxHighlights(events, ds, isEn)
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
  let badgeLabel = isEn ? '🟢 Auto-Cruising' : '🟢 自动巡航中'
  let headline = ''
  let detailSummary = ''
  let decision = null

  // Priority 1: Live inline approval OR multiple-choice question waiting on Builder/Verifier
  if (liveApprovals.length > 0 && relay.status !== RELAY_STATUS.SETTLED && relay.status !== RELAY_STATUS.CANCELLED) {
    const ap = liveApprovals[0]
    const who = ap.role === 'verifier'
      ? (isEn ? 'Verifier' : '验收机')
      : (isEn ? 'Builder' : '开发机')
    const qDetails = extractQuestionApprovalDetails(ap)

    if (qDetails) {
      // Multiple-choice / interactive AI question: render real choice buttons instead of Approve/Deny!
      trafficLight = 'yellow'
      badgeLabel = isEn ? '🟡 Needs Choice · AI Question' : '🟡 待拍板 · AI 提了选择题'
      const qHeadline = qDetails.qPrompt || (isEn ? 'Choose an option to continue' : '请选一个方案继续')
      headline = isEn
        ? `${who} paused with a question for you: ${qHeadline}`
        : `${who}停下来问了你一个选择题：${qHeadline}`
      detailSummary = isEn
        ? `Pick one of the options below directly from the Manager card${qDetails.isMultiQuestion || qDetails.isMultiSelect ? ', or open the sub-chat for multi-select answers' : ''}.`
        : `这是 AI 发来的方案选择题，你可以直接在下方点选对应选项${qDetails.isMultiQuestion || qDetails.isMultiSelect ? '，或进入子对话完成多选' : ''}。`

      const canPickDirect = !qDetails.isMultiQuestion && !qDetails.isMultiSelect && qDetails.options.length > 0
      const choiceButtons = canPickDirect
        ? [
            ...qDetails.options.slice(0, 5).map((o, idx) => ({
              id: `question_opt_${idx + 1}`,
              label: `${idx + 1}. ${o.label}`,
              action: 'answer_question',
              tone: idx === 0 ? 'teal' : 'primary',
              payload: {
                approvalHostId: ap.hostId,
                approvalCode: ap.code,
                approvalAgentId: ap.agentId || '',
                answers: { [qDetails.qId]: o.label },
                questions: qDetails.questions,
                optionIndex: o.index || (idx + 1),
                optionLabel: o.label,
              },
            })),
            {
              id: 'deny_inline',
              label: isEn ? '✕ Skip / Dismiss' : '✕ 跳过此提问',
              action: 'deny_inline',
              tone: 'neutral',
              payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
            },
          ]
        : [
            {
              id: 'open_subchat_question',
              label: isEn ? `💬 Open ${who} Chat to Answer ›` : `💬 去${who}对话完成多选 ›`,
              action: 'open_subchat',
              tone: 'primary',
              payload: { role: ap.role || 'builder' },
            },
            {
              id: 'deny_inline',
              label: isEn ? '✕ Skip Question' : '✕ 跳过此提问',
              action: 'deny_inline',
              tone: 'neutral',
              payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
            },
          ]

      const optDescLines = qDetails.options
        .slice(0, 5)
        .map((o, idx) => `${idx + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`)
        .join('\n')
      const whyQuestion = optDescLines ? `${qHeadline}\n${optDescLines}` : qHeadline

      decision = {
        kind: 'live_approval',
        isQuestion: true,
        urgency: 94,
        title: isEn ? `${who} asks: ${safeStr(qHeadline, 56)}` : `${who}请教方案：${safeStr(qHeadline, 56)}`,
        whyPlain: whyQuestion,
        recommendation: canPickDirect
          ? (isEn
              ? 'Tap the option you prefer below and the agent will continue immediately.'
              : '直接点下面你想要的选项即可，选完后 AI 会立刻按你的方案继续干活。')
          : (isEn
              ? 'This prompt has multiple selections; tap below to answer in the sub-chat.'
              : '这道题包含多项选择，点下方按钮直接进子对话勾选最稳妥。'),
        riskLevel: 'L0',
        approval: {
          hostId: ap.hostId,
          code: ap.code,
          agentId: ap.agentId || '',
          role: ap.role || 'builder',
          kind: 'question',
          command: qHeadline,
        },
        options: choiceButtons,
      }
    } else {
      const risk = classifyApprovalRisk(ap)
      const detTrans = translateApprovalDeterministic(ap, isEn ? 'en' : 'zh')
      trafficLight = 'yellow'
      badgeLabel = isEn
        ? (risk.level === 'L2' ? '🟡 Needs Approval · High-Risk Action' : '🟡 Needs Approval · Out-of-Sandbox Action')
        : (risk.level === 'L2' ? '🟡 待拍板 · 高危操作确认' : '🟡 待拍板 · 越界操作确认')
      headline = isEn
        ? `${who} paused waiting for your approval: ${detTrans.summary}`
        : `${who}停下来等你确认一条操作：${detTrans.summary}`
      detailSummary = isEn
        ? `This action falls outside the isolated safe-mode allowlist (Risk ${risk.level}${risk.reason ? `: ${risk.reason}` : ''}), so the Manager paused it for your review.`
        : `这条操作超出了「隔离区安全免打扰」白名单（风险等级 ${risk.level}${risk.reason ? `：${risk.reason}` : ''}），管家已帮你稳稳拦住，等你点头再动。`
      const apCmd = safeStr(ap.command || ap.commandLine || ap.summary || '', 180)
      const whyWithCmd = apCmd && !detTrans.summary.includes(apCmd.slice(0, 24))
        ? `${detTrans.summary}\n💻 ${isEn ? 'Command' : '待执行命令'}：${apCmd}`
        : detTrans.summary
      decision = {
        kind: 'live_approval',
        isQuestion: false,
        urgency: risk.level === 'L2' ? 100 : 92,
        title: isEn
          ? `${who} requests approval: ${safeStr(ap.promptTitle || ap.title || ap.command || 'Pending action', 56)}`
          : `${who}请求确认：${safeStr(ap.promptTitle || ap.title || ap.command || '待审批操作', 56)}`,
        whyPlain: whyWithCmd,
        recommendation: isEn
          ? (risk.level === 'L2'
              ? 'This touches a sensitive or high-risk path. Double-check the command before allowing; deny if unsure.'
              : 'Allow if this matches your expectation, or deny so the agent takes a safer route.')
          : (risk.level === 'L2'
              ? '涉及高危或主干/敏感路径操作，管家建议先看清原命令再决定，不确定就点拒绝。'
              : '若符合你本轮预期可点放行；如果觉得没必要改这一步，直接拒绝让它换安全方式。'),
        riskLevel: risk.level,
        approval: {
          hostId: ap.hostId,
          code: ap.code,
          agentId: ap.agentId || '',
          role: ap.role || 'builder',
          command: apCmd,
        },
        options: [
          {
            id: 'approve_inline',
            label: isEn
              ? (risk.level === 'L2' ? '⚠️ Verified — Allow & Continue' : '✓ Allow This Action')
              : (risk.level === 'L2' ? '⚠️ 核对无误，放行继续' : '✓ 放行这条操作'),
            confirmLabel: isEn ? '⚠️ Tap again to confirm high-risk allow' : '⚠️ 再点一次确认放行高危操作',
            action: 'approve_inline',
            tone: risk.level === 'L2' ? 'amber' : 'teal',
            requiresConfirm: risk.level === 'L2',
            payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
          },
          {
            id: 'deny_inline',
            label: isEn ? '✕ Deny — Ask for Safer Plan' : '✕ 拒绝，让它换方案',
            action: 'deny_inline',
            tone: 'danger',
            payload: { approvalHostId: ap.hostId, approvalCode: ap.code, approvalAgentId: ap.agentId || '' },
          },
        ],
      }
    }
  } else if (relay.status === RELAY_STATUS.PAUSED_DISPUTE && relay.dispute) {
    // Priority 2: Builder vs Verifier dispute -> Boss 1-tap ruling
    trafficLight = 'yellow'
    badgeLabel = isEn ? '🟡 Needs Ruling · Agent Dispute' : '🟡 待拍板 · 双机意见分歧'
    const bClaim = safeStr(relay.dispute.builderClaim || (isEn ? 'Believes this request is out of scope' : '认为该要求超出本轮范围'), 110)
    const vClaim = safeStr(relay.dispute.verifierClaim || (isEn ? 'Believes this issue affects real UX and must be fixed' : '认为该问题影响实测体验需修复'), 110)
    headline = isEn
      ? `Builder and Verifier disagreed in Round ${relay.currentRound}/${relay.maxRounds} — needs your 1-tap call.`
      : `第 ${relay.currentRound}/${relay.maxRounds} 轮双机吵起来了，等你 1 秒拍板听谁的。`
    detailSummary = isEn
      ? `Builder says: "${bClaim}". Verifier says: "${vClaim}". Both are paused so you can pick the direction.`
      : `开发机说：「${bClaim}」；验收机说：「${vClaim}」。管家已暂停两边避免内耗，你拍板后马上按你的口径继续跑。`
    decision = {
      kind: 'dispute',
      urgency: 95,
      title: isEn ? 'Builder & Verifier disagree on scope — choose who wins' : '双机对修改范围有分歧，请拍板',
      whyPlain: isEn
        ? `🔵 Builder claim: ${bClaim}\n🟣 Verifier claim: ${vClaim}`
        : `🔵 开发机主张：${bClaim}\n🟣 验收机主张：${vClaim}`,
      recommendation: isEn
        ? 'Side with Verifier if this is a real user-facing bug; side with Builder if it is scope creep and you want to ship.'
        : '如果是体验真问题建议「听验收机修掉」；如果确实是无关加戏、你想先收口上线，就点「听开发机」跳过。',
      riskLevel: 'L1',
      options: [
        {
          id: 'side_verifier',
          label: isEn ? '🟣 Side with Verifier (Fix It)' : '🟣 听验收机的（让开发去修）',
          action: 'resolve_dispute',
          tone: 'primary',
          payload: { side: 'verifier' },
        },
        {
          id: 'side_builder',
          label: isEn ? '🔵 Side with Builder (Skip It)' : '🔵 听开发机的（跳过该项）',
          action: 'resolve_dispute',
          tone: 'teal',
          payload: { side: 'builder' },
        },
      ],
    }
  } else if (relay.status === RELAY_STATUS.WAITING_SCOPE_CONFIRM) {
    // Priority 3: Scope confirmation before Round 1
    const criteria = Array.isArray(relay.contract?.acceptanceCriteria) ? relay.contract.acceptanceCriteria : []
    const nonGoals = Array.isArray(relay.contract?.nonGoals) ? relay.contract.nonGoals : []
    trafficLight = 'yellow'
    badgeLabel = isEn ? '🟡 Needs Sign-off · Scope Plan' : '🟡 待拍板 · 确认改造范围'
    headline = isEn
      ? `Builder drafted ${criteria.length} acceptance checks and ${nonGoals.length} non-goals — ready for your green light to start Round 1.`
      : `开发机已经列好 ${criteria.length} 条验收标准和 ${nonGoals.length} 条不做清单，等你点头开跑第 1 轮。`
    detailSummary = isEn
      ? `Checks: ${criteria.slice(0, 3).join('; ') || relay.goal}. Non-goals: ${nonGoals.slice(0, 2).join('; ') || 'Do not touch main or unrelated refactors'}.`
      : `验收标准要点：${criteria.slice(0, 3).join('；') || relay.goal}。不做边界：${nonGoals.slice(0, 2).join('；') || '不改主干、不做无关重构'}。`
    decision = {
      kind: 'scope_confirm',
      urgency: 90,
      title: isEn ? 'Confirm scope & non-goals before Round 1' : '请确认本轮「做什么 / 不做什么」范围',
      whyPlain: isEn
        ? `Once confirmed, both agents will build and verify strictly against these ${criteria.length || 1} checks.`
        : `确认后两台电脑就严格按这 ${criteria.length || 1} 条标准自动互测，绝不跑偏加戏。`,
      recommendation: isEn
        ? 'If the scope checklist below looks good, tap Confirm to kick off autonomous relay; or send a quick note below to adjust it.'
        : '清单如果没问题，直接点「确认开跑」即可进入自动闭环；想增删条件可以在下方直接说一句。',
      riskLevel: 'L0',
      options: [
        {
          id: 'confirm_scope',
          label: isEn ? '✅ Scope Looks Good — Start Round 1' : '✅ 范围没问题，立刻开跑',
          action: 'confirm_scope',
          tone: 'teal',
          payload: {},
        },
        {
          id: 'pause',
          label: isEn ? '⏸ Pause for Now' : '⏸ 先暂停，我再想想',
          action: 'pause',
          tone: 'neutral',
          payload: {},
        },
      ],
    }
  } else if (relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS || relay.status === RELAY_STATUS.ESCALATED_TO_HUMAN) {
    // Priority 4: Hit round cap or anti-spin escalation
    const isMax = relay.status === RELAY_STATUS.PAUSED_MAX_ROUNDS
    const openIssues = Array.isArray(latestReview?.issues) ? latestReview.issues.filter(i => i?.severity === 'P0' || i?.severity === 'P1') : []
    const topIssueText = openIssues[0]
      ? safeStr(openIssues[0].title, 64)
      : safeStr(relay.pauseReason || (isEn ? 'Remaining open items' : '仍有未完全通过项'), 64)
    trafficLight = 'yellow'
    badgeLabel = isEn
      ? (isMax ? '🟡 Needs Call · Max Rounds' : '🟡 Needs Call · Loop Guard')
      : (isMax ? '🟡 待拍板 · 已满轮次' : '🟡 待拍板 · 防空转熔断')
    headline = isEn
      ? (isMax
          ? `Reached ${relay.currentRound}/${relay.maxRounds} rounds and paused to protect quota. Remaining: "${topIssueText}".`
          : `Stuck on "${topIssueText}" for multiple rounds — loop guard paused to save credits.`)
      : (isMax
          ? `已跑满 ${relay.currentRound}/${relay.maxRounds} 轮自动停住防烧额度，还剩「${topIssueText}」。`
          : `连续多轮卡在「${topIssueText}」，管家已自动熔断止损等你定夺。`)
    detailSummary = isEn
      ? `${lockedCount} passed checks are safely locked (never redone from scratch). Active work: ${activeWorkPlain}, waiting: ${waitingPlain}; guards: ${bb.guardsSummary}.`
      : `目前已锁定 ${lockedCount} 项达标功能（续跑绝不推倒重来）。耗时拆解：真干活 ${activeWorkPlain}，等待 ${waitingPlain}；黑匣子护栏：${bb.guardsSummary}。`
    decision = {
      kind: 'max_rounds_or_escalated',
      urgency: 86,
      title: isEn
        ? (isMax ? `Hit ${relay.maxRounds}-round cap — add more rounds?` : 'Loop guard triggered — give a hint or wrap up')
        : (isMax ? `已跑满 ${relay.maxRounds} 轮，要不要继续追加轮数？` : '触发防空转熔断，建议换思路或先收口'),
      whyPlain: isEn
        ? `Bottleneck: ${topIssueText}. All ${lockedCount} locked wins remain safely committed on the isolated branch.`
        : `卡点：${topIssueText}。已锁定的 ${lockedCount} 项成果都在独立分支里完好保存。`,
      recommendation: isEn
        ? (isMax
            ? 'If it is almost done, tap Add 5 Rounds to finish seamlessly; or send a quick steering hint below.'
            : 'Send a plain-language steering hint below, or add 5 rounds with a fresh angle.')
        : (isMax
            ? '只差最后收尾的话，点「追加 5 轮继续」最省心；如果发现方向不对，可以先在下方插话给新思路。'
            : '连续几轮原地打转说明需要老板点拨一句，建议在下方发一句大白话新思路，或直接点「追加 5 轮换策略」。'),
      riskLevel: 'L1',
      options: [
        {
          id: 'extend_5',
          label: isEn ? '🚀 Add 5 Rounds & Continue' : '🚀 追加 5 轮无缝续跑',
          action: 'extend',
          tone: 'teal',
          payload: { extraRounds: 5 },
        },
        {
          id: 'pause',
          label: isEn ? '⏸ Keep Paused' : '⏸ 先停着，我自己看看原文',
          action: 'pause',
          tone: 'neutral',
          payload: {},
        },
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
    const reasonText = safeStr(relay.pauseReason || bb.recentWarning || (isEn ? 'Task paused waiting to resume' : '任务已暂停等待继续'), 110)
    const isAuthOrEnv = relay.status === RELAY_STATUS.PAUSED_AUTH_OR_ENV
    const isOffline = relay.status === RELAY_STATUS.WAITING_HOST_ONLINE
    trafficLight = 'yellow'
    badgeLabel = isEn
      ? (isOffline
          ? '🟡 Waiting for Host'
          : isAuthOrEnv
            ? '🟡 Action Needed · Auth / Env'
            : relay.status === RELAY_STATUS.PAUSED_USER_TAKEOVER
              ? '🟡 Manual Takeover'
              : '🟡 Paused · Ready to Resume')
      : (isOffline
          ? '🟡 等待电脑上线'
          : isAuthOrEnv
            ? '🟡 待处理 · 缺权限或环境'
            : relay.status === RELAY_STATUS.PAUSED_USER_TAKEOVER
              ? '🟡 你正在亲自接管'
              : '🟡 任务已暂停待继续')
    headline = isEn
      ? `Safely paused at Round ${relay.currentRound}/${relay.maxRounds}: ${reasonText}`
      : `第 ${relay.currentRound}/${relay.maxRounds} 轮已安全停住：${reasonText}`
    detailSummary = isEn
      ? `All progress is preserved on the isolated branch (no rounds wasted). Active work: ${activeWorkPlain}; guards: ${bb.guardsSummary}.`
      : `进度完整保留在独立分支，不扣轮次。目前已干活 ${activeWorkPlain}，护栏记录：${bb.guardsSummary}。`
    const opts = [
      {
        id: 'resume',
        label: isEn
          ? (isOffline ? '🔄 Check & Resume Now' : '▶ Resume Auto Relay')
          : (isOffline ? '🔄 检查并立即续跑' : '▶ 恢复自动接力'),
        action: 'resume',
        tone: 'teal',
        payload: {},
      },
    ]
    if (isAuthOrEnv || relay.pauseCode === 'HOST_GIT_PUSH_FAILED' || relay.pauseCode === 'HOST_GIT_PUSH_TIMEOUT') {
      opts.push({
        id: 'pause_stay',
        label: isEn ? '⏸ Keep Paused While Fixing' : '⏸ 先保持暂停我去修权限',
        action: 'pause',
        tone: 'neutral',
        payload: {},
      })
    }
    decision = {
      kind: 'paused_blocker',
      urgency: isOffline ? 68 : 82,
      title: isEn
        ? (isOffline ? 'Waiting for host to come back online' : 'Paused on external blocker — 1 tap to resume')
        : (isOffline ? '等待电脑重新上线后自动继续' : '遇到外部阻塞已安全暂停，处理后一键续跑'),
      whyPlain: reasonText,
      recommendation: isEn
        ? (isOffline
            ? 'Relay resumes automatically once the host reconnects, or tap Resume once it is online.'
            : isAuthOrEnv
              ? 'After fixing GitHub auth or .env credentials on the host, tap Resume to pick up cleanly.'
              : 'Tap Resume when ready — the Manager checks whether the host is still busy so nothing gets double-dispatched.')
        : (isOffline
            ? '电脑唤醒联网后黑板会自动无缝续跑，你也可以等它上线后点一下「恢复自动接力」。'
            : isAuthOrEnv
              ? '补好电脑上的 GitHub 授权或 .env 密钥后，点「恢复自动接力」会接着刚才那一轮往下走。'
              : '确认没问题后点「恢复自动接力」，管家会先检查电脑是否在忙，绝不重复派活。'),
      riskLevel: 'L0',
      options: opts,
    }
  } else if (relay.status === RELAY_STATUS.APPROVED) {
    const isMerged = Boolean(relay.cleanupStatus?.mergedToMain || relay.cleanupStatus?.mergeState === 'merged')
    const isMerging = relay.cleanupStatus?.mergeState === 'merging'
    const baseBranch = relay.baseBranch || 'main'
    if (isMerging) {
      trafficLight = 'green'
      badgeLabel = isEn ? '🟢 Merging to Main' : '🟢 正在合并到主干'
      headline = isEn
        ? `Verification passed — Builder is safely merging the isolated branch back into ${baseBranch}.`
        : `验收已通过，开发机正在把独立分支安全合并回 ${baseBranch}。`
      detailSummary = isEn
        ? `Completed ${relay.currentRound}/${relay.maxRounds} rounds (${activeWorkPlain} active work); I will notify you as soon as the merge finishes.`
        : `共跑 ${relay.currentRound}/${relay.maxRounds} 轮，实际干活 ${activeWorkPlain}；等合并完成会立刻给你报喜。`
    } else if (isMerged) {
      trafficLight = 'green'
      badgeLabel = isEn ? '🟢 Merged · Ready to Archive' : '🟢 已合并主干 · 可随时归档'
      headline = isEn
        ? `All checks passed and merged into ${baseBranch}${relay.cleanupStatus?.mergedCommitSha ? ` (${relay.cleanupStatus.mergedCommitSha})` : ''}. Ready to use!`
        : `全部验收通过并已合并到 ${baseBranch}${relay.cleanupStatus?.mergedCommitSha ? ` (${relay.cleanupStatus.mergedCommitSha})` : ''}，可以直接用啦。`
      detailSummary = isEn
        ? `${relay.currentRound} rounds total, ${activeWorkPlain} active work, ${waitingPlain} waiting; guards: ${bb.guardsSummary}.`
        : `全程共 ${relay.currentRound} 轮，真干活 ${activeWorkPlain}，等待 ${waitingPlain}；黑匣子护栏：${bb.guardsSummary}。`
    } else {
      // Priority 6: Approved and waiting for Boss to review & merge/polish!
      const plainHeadline = safeStr(report?.headline || latestReview?.summary || (isEn ? 'All acceptance checks passed' : '全部验收标准已达标，可以直接体验'), 90)
      const fixedCount = Array.isArray(report?.fixedPlain) && report.fixedPlain.length > 0
        ? report.fixedPlain.length
        : (Array.isArray(report?.fixedIssues) ? report.fixedIssues.length : 0)
      trafficLight = 'yellow'
      badgeLabel = isEn ? '🟡 Ready to Settle · Approved' : '🟡 待拍板 · 验收已过待收尾'
      headline = isEn
        ? `Good news! Round ${relay.currentRound}/${relay.maxRounds} passed all checks: ${plainHeadline}`
        : `好消息！第 ${relay.currentRound}/${relay.maxRounds} 轮全部验过：${plainHeadline}`
      detailSummary = isEn
        ? `Fixed ${fixedCount} real issues and locked ${lockedCount} checks; active work ${activeWorkPlain} (waiting ${waitingPlain}); guards: ${bb.guardsSummary}.`
        : `这次帮你排掉了 ${fixedCount} 个真坑、锁定 ${lockedCount} 项达标；实际干活 ${activeWorkPlain}（等待 ${waitingPlain}），黑匣子护栏：${bb.guardsSummary}。`
      decision = {
        kind: 'ready_to_merge',
        urgency: 75,
        title: isEn ? 'Verification passed — ready for your merge call' : '双机验收已全部通过，等你拍板收尾',
        whyPlain: plainHeadline,
        recommendation: isEn
          ? `Review the delivery report and screenshots below. Tap Merge to ${baseBranch} (2-tap safety confirm) if satisfied, or add 4 rounds for polish.`
          : '建议先翻一下下方的终验报告与实测截图，满意就点「确认合并到 main」；还想微调直接点「追 4 轮」，系统会自动清爽换棒。',
        riskLevel: 'L2',
        options: [
          {
            id: 'merge_main',
            label: isEn ? `🔀 Looks Good — Merge to ${baseBranch}` : `🔀 满意，确认合并到 ${baseBranch}`,
            confirmLabel: isEn ? `⚠️ Tap again to confirm merge into ${baseBranch}` : `⚠️ 再点一次，确认合并到 ${baseBranch}`,
            action: 'merge',
            tone: 'primary',
            requiresConfirm: true,
            payload: { confirmMerge: true },
          },
          {
            id: 'extend_4',
            label: isEn ? '+ Request Changes (+4 Rounds)' : '＋ 还想改（追 4 轮）',
            action: 'extend',
            tone: 'teal',
            payload: { extraRounds: 4 },
          },
          {
            id: 'archive',
            label: isEn ? '🧹 Archive & Clean Up' : '🧹 先归档清理副本',
            action: 'archive',
            tone: 'neutral',
            payload: {},
          },
        ],
      }
    }
  } else if (relay.status === RELAY_STATUS.SETTLED || relay.status === RELAY_STATUS.CANCELLED) {
    trafficLight = 'green'
    badgeLabel = isEn
      ? (relay.status === RELAY_STATUS.CANCELLED ? '⚪ Cancelled' : '🟢 Archived')
      : (relay.status === RELAY_STATUS.CANCELLED ? '⚪ 已取消归档' : '🟢 已完成归档')
    headline = isEn
      ? (relay.status === RELAY_STATUS.CANCELLED
          ? `This Blackboard task was cancelled (${relay.currentRound} rounds run).`
          : `This Blackboard task is settled and archived (${relay.currentRound} rounds, ${activeWorkPlain} active work).`)
      : (relay.status === RELAY_STATUS.CANCELLED
          ? `该黑板任务已取消归档（共跑 ${relay.currentRound} 轮）。`
          : `该黑板任务已完成收尾并归档（共跑 ${relay.currentRound} 轮，实际干活 ${activeWorkPlain}）。`)
    detailSummary = isEn
      ? `${events.length} black-box events recorded; guards: ${bb.guardsSummary}.`
      : `黑匣子完整留档 ${events.length} 条记录，护栏：${bb.guardsSummary}。`
  } else {
    // ACTIVE or SCOPING -> Green autonomous cruise!
    trafficLight = 'green'
    badgeLabel = isEn
      ? (relay.status === RELAY_STATUS.SCOPING ? '🟢 Drafting Scope' : '🟢 Auto-Cruising')
      : (relay.status === RELAY_STATUS.SCOPING ? '🟢 正在起草范围' : '🟢 自动巡航中')
    const turnElapsedMs = relay.activeTurnStartedAt ? Math.max(0, now - Number(relay.activeTurnStartedAt)) : 0
    const turnElapsedPlain = turnElapsedMs >= 1000 ? formatDurationLang(turnElapsedMs, isEn) : (isEn ? 'just started' : '刚开始')
    const lastStepNote = latestReview?.issues?.length
      ? (isEn
          ? `Verifier flagged ${latestReview.issues.length} issue(s) last round and Builder is fixing them now`
          : `上一轮验收机挑出 ${latestReview.issues.length} 个问题，开发机正对着修复`)
      : latestHandoff?.summary
        ? (isEn
            ? `Last handoff: ${safeStr(latestHandoff.summary, 72)}${String(latestHandoff.summary || '').trim().length > 72 ? '…' : ''}`
            : `上一轮开发交棒：${safeStr(latestHandoff.summary, 72)}${String(latestHandoff.summary || '').trim().length > 72 ? '…' : ''}`)
        : (isEn ? 'Working on the initial implementation' : '正在推进首轮核心实现')
    headline = isEn
      ? (relay.status === RELAY_STATUS.SCOPING
          ? `Builder ${relay.builder?.hostName || ''} is drafting the scope checklist (${turnElapsedPlain}); I will ping you once it is ready.`
          : `Round ${relay.currentRound}/${relay.maxRounds}: ${activeRoleLabel} is actively working (${turnElapsedPlain} this turn). Everything looks healthy.`)
      : (relay.status === RELAY_STATUS.SCOPING
          ? `开发机 ${relay.builder?.hostName || ''} 正在起草范围清单（已用 ${turnElapsedPlain}），出稿后会叫你确认。`
          : `当前第 ${relay.currentRound}/${relay.maxRounds} 轮，${activeRoleLabel} 正在干活（本轮已跑 ${turnElapsedPlain}），一切正常。`)
    detailSummary = isEn
      ? `${lastStepNote}. Active work: ${activeWorkPlain}, ${lockedCount} checks locked; guards: ${bb.guardsSummary}.`
      : `${lastStepNote}。累计真干活 ${activeWorkPlain}，已锁定 ${lockedCount} 项达标；黑匣子护栏：${bb.guardsSummary}。`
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
export function buildBlackboardSecretaryBrief(relayEngine, { relayId = '', now = Date.now(), lang = 'zh' } = {}) {
  const isEn = isEnglishLang(lang)
  if (!relayEngine?.store) {
    return {
      ok: true,
      generatedAt: now,
      activeCount: 0,
      yellowCount: 0,
      greenCount: 0,
      overviewText: isEn ? 'There are no active Blackboard relay tasks right now.' : '当前没有正在运行的双机黑板任务。',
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
      const detail = typeof relayEngine.getRelayDetail === 'function' ? relayEngine.getRelayDetail(r.id, { lang }) : null
      return evaluateRelayTrafficLight(r, detail, now, { lang })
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
    overviewText = isEn
      ? 'No active Blackboard tasks right now — your machines are idle and ready.'
      : '目前没有运行中的双机黑板任务，电脑都空着随时待命。'
  } else if (yellowDecisions.length > 0) {
    const top = yellowDecisions[0]
    if (isEn) {
      const extra = yellowDecisions.length > 1 ? ` Plus ${yellowDecisions.length - 1} more item(s) waiting.` : ''
      const runningNote = greenCards.length > 0 ? ` ${greenCards.length} other task(s) are auto-cruising.` : ''
      overviewText = `${yellowDecisions.length} Blackboard decision(s) waiting: priority is "${safeStr(top.title, 26)}" — ${top.headline}${extra}${runningNote}`
    } else {
      const extra = yellowDecisions.length > 1 ? `另外还有 ${yellowDecisions.length - 1} 个待拍板项。` : ''
      const runningNote = greenCards.length > 0 ? `另有 ${greenCards.length} 个黑板任务正在自动巡航中。` : ''
      overviewText = `当前有 ${yellowDecisions.length} 个黑板事项等你拍板：优先看「${safeStr(top.title, 26)}」——${top.headline}${extra}${runningNote}`
    }
  } else {
    const lead = greenCards[0]
    if (isEn) {
      const leadHeadline = String(lead.headline || '').replace(/[.!?]+$/, '')
      const more = greenCards.length > 1 ? `; ${greenCards.length - 1} more running in the background.` : '.'
      overviewText = `All ${greenCards.length} Blackboard task(s) are green and auto-cruising. Focus: "${safeStr(lead.title, 26)}" — ${leadHeadline}${more}`
    } else {
      const leadHeadline = String(lead.headline || '').replace(/[。！？!?]+$/, '')
      const more = greenCards.length > 1 ? `；另外还有 ${greenCards.length - 1} 个任务在后台同步推进。` : '。'
      overviewText = `全部 ${greenCards.length} 个黑板任务都在绿灯自动巡航，不用你操心。重点看「${safeStr(lead.title, 26)}」：${leadHeadline}${more}`
    }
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
 * Layer-1 0ms deterministic plain-language Black-Box Q&A + optional Layer-2 BYOK brain synthesis.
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
  const isEn = isEnglishLang(lang)
  const brief = buildBlackboardSecretaryBrief(relayEngine, { relayId, now, lang })

  if (!brief.relays || brief.relays.length === 0) {
    const emptyMsg = isEn
      ? 'There are no active Blackboard relay tasks right now. Start one from New Task → Dual-Agent Auto Relay and I will monitor it end-to-end.'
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

  const detail = typeof relayEngine?.getRelayDetail === 'function' ? relayEngine.getRelayDetail(target.relayId, { lang }) : null
  const diag = detail?.diagnostics || null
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
    if (isEn) {
      const issuePart = openIssues.length > 0
        ? `The latest verification found ${openIssues.length} blocking issue(s), led by "${safeStr(openIssues[0].title, 60)}". `
        : target.recentWarning
          ? `Most recent warning: ${target.recentWarning}. `
          : 'No unresolved blocking errors right now. '
      const timePart = `Time ledger: ${target.metrics.totalPlain} total (${target.metrics.activeWorkPlain} active work, ${target.metrics.waitingPlain} waiting). `
      const guardPart = `Black-box guards: ${target.guardsSummary}.`
      deterministicAnswer = `Checked the black-box log for "${safeStr(target.title, 26)}": ${issuePart}${timePart}${guardPart}${target.decision ? ` Waiting on: ${target.decision.title} — tap the button above to decide.` : ' Everything looks healthy.'}`
    } else {
      const issuePart = openIssues.length > 0
        ? `最新一轮验收发现 ${openIssues.length} 个阻塞项，首要问题是「${safeStr(openIssues[0].title, 60)}」。`
        : target.recentWarning
          ? `最近一条告警是：${target.recentWarning}。`
          : '目前没有未解决的卡死报错。'
      const timePart = `时间账本：总耗时 ${target.metrics.totalPlain}，其中真干活 ${target.metrics.activeWorkPlain}，等待/暂停 ${target.metrics.waitingPlain}。`
      const guardPart = `黑匣子护栏实绩：${target.guardsSummary}。`
      deterministicAnswer = `帮你查完「${safeStr(target.title, 26)}」的黑匣子了：${issuePart}${timePart}${guardPart}${target.decision ? ` 当前卡点：${target.decision.title}，可直接点上方按钮拍板。` : ' 整体健康，不用额外干预。'}`
    }
  } else if (/(拍板|决定|分歧|选哪|怎么办|听谁|审批|授权|\b(?:decide|decision|dispute|approve|choose|action)\b)/i.test(q)) {
    intent = 'decision'
    if (target.decision) {
      const optLabels = (target.decision.options || []).map((o, i) => `${i + 1}. ${o.label}`).join(isEn ? '; ' : '；')
      const totalYellow = !relayId ? (brief.yellowDecisions?.length || 1) : 1
      if (isEn) {
        const countPrefix = totalYellow > 1
          ? `${totalYellow} items need your call; top priority is "${safeStr(target.title, 26)}" — [${target.decision.title}]. `
          : `1 item needs your call — [${target.decision.title}]. `
        deterministicAnswer = `${countPrefix}Context: ${safeStr(target.decision.whyPlain, 150)}. Advice: ${target.decision.recommendation} (Options: ${optLabels})`
      } else {
        const countPrefix = totalYellow > 1
          ? `目前共有 ${totalYellow} 件事等你拍板，最紧急的是「${safeStr(target.title, 26)}」——【${target.decision.title}】。`
          : `目前有 1 件事等你拍板——【${target.decision.title}】。`
        deterministicAnswer = `${countPrefix}情况：${safeStr(target.decision.whyPlain, 150)}。管家建议：${target.decision.recommendation}（可直接选：${optLabels}）`
      }
    } else {
      deterministicAnswer = isEn
        ? `"${safeStr(target.title, 26)}" is green and auto-cruising with no decisions needed right now. ${target.headline}`
        : `目前「${safeStr(target.title, 26)}」处于绿灯自动巡航，没有任何需要你拍板的卡点。${target.headline}`
    }
  } else if (/(成果|做成了什么|改了什么|修了哪些|亮点|能用吗|总结|报告|\b(?:result|done|fixed|highlight|summary|report|ready|progress)\b)/i.test(q)) {
    intent = 'results'
    const highlights = Array.isArray(report?.highlights) ? report.highlights.slice(0, 3) : []
    const fixedPlain = Array.isArray(report?.fixedPlain) ? report.fixedPlain.slice(0, 3) : []
    if (report?.ready) {
      if (isEn) {
        const hlStr = highlights.length > 0 ? ` Highlights: ${highlights.join('; ')}.` : ''
        const fixStr = fixedPlain.length > 0 ? ` Fixed issues: ${fixedPlain.map(f => `${f.title} (${f.fix})`).join('; ')}.` : ''
        deterministicAnswer = `"${safeStr(target.title, 26)}" passed verification! Summary: ${report.headline || target.headline}.${hlStr}${fixStr} Completed ${target.metrics.currentRound}/${target.metrics.maxRounds} rounds (${target.metrics.activeWorkPlain} active work).`
      } else {
        const hlStr = highlights.length > 0 ? `主要成果：${highlights.join('；')}。` : ''
        const fixStr = fixedPlain.length > 0 ? `过程中排掉的真坑：${fixedPlain.map(f => `${f.title}（${f.fix}）`).join('；')}。` : ''
        deterministicAnswer = `「${safeStr(target.title, 26)}」已经全部验过啦！总评：${report.headline || target.headline}。${hlStr}${fixStr}共跑 ${target.metrics.currentRound}/${target.metrics.maxRounds} 轮，真干活 ${target.metrics.activeWorkPlain}。`
      }
    } else {
      deterministicAnswer = isEn
        ? `"${safeStr(target.title, 26)}" is still in progress (Round ${target.metrics.currentRound}/${target.metrics.maxRounds}). ${target.detailSummary}`
        : `「${safeStr(target.title, 26)}」还在推进中（第 ${target.metrics.currentRound}/${target.metrics.maxRounds} 轮）。${target.detailSummary}`
    }
  } else if (/(护栏|自愈|断流|防重|代推|传图|换棒|\b(?:guard|heal|eof|push|screenshot|reset)\b)/i.test(q)) {
    intent = 'guards'
    deterministicAnswer = isEn
      ? `"${safeStr(target.title, 26)}" logged ${events.length} black-box events with ${target.metrics.shieldTotal} guard interventions: ${target.metrics.duplicateBlockedCount} duplicate blocks, ${target.metrics.autoHealCount} 0-round heals, ${target.metrics.streamAutoResumeCount} stream auto-resumes, ${target.metrics.hostGitPushCount} silent host pushes (${target.metrics.hostGitPushFailures} failed), ${target.metrics.screenshotForwardCount} forwarded error screenshots, and ${target.metrics.contextResetCount} fresh context resets.`
      : `「${safeStr(target.title, 26)}」全程共记录 ${events.length} 条黑匣子事件，稳固护栏共介入 ${target.metrics.shieldTotal} 次：防重派 ${target.metrics.duplicateBlockedCount} 次、0 轮自愈 ${target.metrics.autoHealCount} 次、断流自动续写 ${target.metrics.streamAutoResumeCount} 次、后台免弹窗代推 ${target.metrics.hostGitPushCount} 次（失败 ${target.metrics.hostGitPushFailures} 次）、跨机传报错图 ${target.metrics.screenshotForwardCount} 张、验收后清爽换棒 ${target.metrics.contextResetCount} 次。`
  } else {
    intent = 'overview'
    deterministicAnswer = isEn
      ? `${target.headline} ${target.detailSummary}${target.decision ? ` Manager advice: ${target.decision.recommendation}` : ''}`
      : `${target.headline} ${target.detailSummary}${target.decision ? ` 管家建议：${target.decision.recommendation}` : ''}`
  }

  let finalAnswer = deterministicAnswer
  let mode = 'deterministic'

  // Layer 2: Optional grounded BYOK cloud brain synthesis ONLY for open-ended non-preset questions
  const isOpenEnded = Boolean(q) && intent === 'overview' && !/^(?:进度|状态|现在怎么样|汇报一下|status|progress|update)[？?吗呢]*$/i.test(q)
  if (isOpenEnded && voiceCopilot && typeof voiceCopilot._callBrainModel === 'function' && voiceCopilot.vault) {
    try {
      const profile = voiceCopilot._resolveEffectiveProfile?.(profileId)
      if (profile?.brain?.provider && profile.brain.provider !== 'native') {
        const systemPrompt = isEn
          ? [
              'You are PocketAgents Blackboard Manager. Read ONLY the provided Blackboard & Black-Box ledger and answer the user in 2-4 plain, natural English sentences.',
              'Hard rules:',
              '1. Ground every fact strictly in the JSON below. Never fabricate files, commits, errors, or outcomes.',
              '2. You never edit code directly and never claim to have merged, approved, or mutated anything.',
              '3. Avoid jargon; speak like a crisp engineering lead summarizing status, bottlenecks, and recommended next call.',
            ].join('\n')
          : [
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
            {
              systemPrompt,
              history: [],
              userText: isEn
                ? `User question: ${q}\n\nBlackboard ledger:\n${groundedContext}`
                : `老板提问：${q}\n\n黑板真实账本：\n${groundedContext}`,
            },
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
  answers = null,
  questions = null,
  optionIndex = 1,
  optionLabel = '',
  lang = 'zh',
  source = 'secretary_ui',
} = {}) {
  const isEn = isEnglishLang(lang)
  const cleanAction = String(action || '').trim().toLowerCase()
  if (!SECRETARY_ALLOWED_ACTIONS.has(cleanAction)) {
    return {
      ok: false,
      code: 'ACTION_NOT_ALLOWED',
      error: isEn
        ? `Unsupported Blackboard Manager action: ${cleanAction || '(empty)'}`
        : `黑板管家不支持该操作：${cleanAction || '(空)'}`,
    }
  }
  const cleanRelayId = String(relayId || '').trim()
  const relay = cleanRelayId ? relayEngine?.store?.get?.(cleanRelayId) : null
  if (!relay) {
    return {
      ok: false,
      code: 'RELAY_NOT_FOUND',
      error: isEn ? 'Blackboard relay task not found' : '找不到对应的双机黑板任务',
    }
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
    if (!cleanNote) {
      return {
        ok: false,
        code: 'NOTE_REQUIRED',
        error: isEn ? 'Please enter an instruction for the agents' : '请填写要转达给双机的指示内容',
      }
    }
    out = await relayEngine.intervene(relay.id, { message: cleanNote })
    if (out?.ok) recordAudit(`通过黑板管家下发老板插话：${safeStr(cleanNote, 80)}`)
  } else if (cleanAction === 'extend') {
    const add = Math.max(1, Math.min(30, Number.parseInt(String(extraRounds || 5), 10) || 5))
    out = await relayEngine.extend(relay.id, { extraRounds: add, note })
    if (out?.ok) recordAudit(`通过黑板管家追加 ${add} 轮继续跑${note ? `（附注：${safeStr(note, 60)}）` : ''}`)
  } else if (cleanAction === 'pause') {
    out = relayEngine.pauseRelay(relay.id, note || (isEn ? 'Paused via Blackboard Manager' : '已通过黑板管家暂停自动接力'))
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
  } else if (cleanAction === 'answer_question') {
    const hostTarget = String(approvalHostId || '').trim()
    const codeTarget = String(approvalCode || '').trim()
    if (!hostTarget || !codeTarget || !hub || typeof hub.queueCommand !== 'function') {
      return {
        ok: false,
        code: 'APPROVAL_TARGET_MISSING',
        error: isEn ? 'Missing pending question code or host connection' : '缺少待回答单号或目标电脑连接',
      }
    }
    const safeAnswers = answers && typeof answers === 'object' ? answers : {}
    const safeQuestions = Array.isArray(questions) ? questions : []
    const safeOptIdx = Math.max(1, Number.parseInt(String(optionIndex || 1), 10) || 1)
    const queued = hub.queueCommand(hostTarget, {
      type: 'approval',
      code: codeTarget,
      ...(approvalAgentId ? { agentId: String(approvalAgentId) } : {}),
      allow: true,
      optionIndex: safeOptIdx,
      answers: safeAnswers,
      questions: safeQuestions,
    })
    if (!queued?.ok) {
      return {
        ok: false,
        code: 'APPROVAL_DISPATCH_FAILED',
        error: queued?.error || (isEn ? 'Failed to dispatch answer' : '提交选项失败'),
      }
    }
    const pickedDisplay = safeStr(optionLabel || Object.values(safeAnswers)[0] || `#${safeOptIdx}`, 60)
    recordAudit(`通过黑板管家回答了 AI 选择题（${codeTarget}）：${pickedDisplay}`)
    out = {
      ok: true,
      relay: relayEngine.getRelayDetail(relay.id, { lang }),
      toast: isEn
        ? `✓ Sent choice "${pickedDisplay}" to agent`
        : `✓ 管家已为你选择「${pickedDisplay}」，AI 继续推进`,
    }
  } else if (cleanAction === 'approve_inline' || cleanAction === 'deny_inline') {
    const hostTarget = String(approvalHostId || '').trim()
    const codeTarget = String(approvalCode || '').trim()
    if (!hostTarget || !codeTarget || !hub || typeof hub.queueCommand !== 'function') {
      return {
        ok: false,
        code: 'APPROVAL_TARGET_MISSING',
        error: isEn ? 'Missing pending approval code or host connection' : '缺少待审批单号或目标电脑连接',
      }
    }
    const allow = cleanAction === 'approve_inline'
    const queued = hub.queueCommand(hostTarget, {
      type: allow ? 'approve' : 'deny',
      code: codeTarget,
      ...(approvalAgentId ? { agentId: String(approvalAgentId) } : {}),
    })
    if (!queued?.ok) {
      return {
        ok: false,
        code: 'APPROVAL_DISPATCH_FAILED',
        error: queued?.error || (isEn ? 'Failed to dispatch approval decision' : '下发审批结果失败'),
      }
    }
    recordAudit(`通过黑板管家${allow ? '放行' : '拒绝'}了越界审批（${codeTarget}）`)
    out = {
      ok: true,
      relay: relayEngine.getRelayDetail(relay.id, { lang }),
      toast: isEn
        ? (allow ? '✓ Approved — relay continuing' : '✕ Denied — asking agent for a safer route')
        : (allow ? '✓ 管家已为你放行该操作，闭环继续' : '✕ 管家已拒绝该操作，让它换安全方案'),
    }
  } else if (cleanAction === 'merge') {
    // Hard Red-Light Gate: NEVER silently merge to main without explicit boss confirmation!
    if (confirmMerge !== true) {
      return {
        ok: false,
        requiresConfirm: true,
        code: 'MERGE_CONFIRM_REQUIRED',
        error: isEn
          ? `Merging into ${relay.baseBranch || 'main'} requires your explicit confirmation.`
          : `合并到 ${relay.baseBranch || 'main'} 属于关键收尾动作，必须由你明确确认后管家才能执行。`,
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
    ...(out || { ok: false, error: isEn ? 'Execution failed' : '执行失败' }),
    secretaryBrief: buildBlackboardSecretaryBrief(relayEngine, { relayId: relay.id, lang }),
  }
}
