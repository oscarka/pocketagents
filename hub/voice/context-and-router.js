import { basename } from 'node:path'
import { normalizeVoiceLang } from '../voice-harness.js'
import {
  APPROVE_INTENT_RE,
  HOMOPHONE_APPROVE_WITH_SLOT_RE,
  NATURAL_APPROVE_UTTERANCE_RE,
  REJECT_INTENT_RE,
  classifyApprovalRisk,
  resolveVoiceLang,
} from './audio-and-pin.js'
import {
  buildAmbiguousApprovalsReply,
  computeDenyOptionIndex,
  extractSpokenOptionIndex,
  formatApprovalBriefingSpeech,
  resolveApprovalTarget,
  sanitizeTextForVoiceBriefing,
} from './approval-briefing.js'
import { buildBlackboardSecretaryBrief } from '../relay/relay-secretary.js'

export function buildDynamicVoiceContext(hub, { activeHostId = '', activeSessionId = '', member = null, lang = '' } = {}) {
  let state = { hosts: [], activeHostId: '' }
  let activeMember = null
  if (member && member.id) {
    activeMember = typeof hub?.getActiveMember === 'function' ? hub.getActiveMember(member.id) : member
    if (activeMember && typeof hub?.getFullStateForMember === 'function') {
      state = hub.getFullStateForMember(activeMember, { lite: false, activeSessionId }) || { hosts: [], activeHostId: '' }
    }
  } else if (typeof hub?.getFullState === 'function') {
    state = hub.getFullState()
  }
  const hosts = Array.isArray(state?.hosts) ? state.hosts : []
  const effectiveActiveHostId = activeHostId || state?.activeHostId || hosts[0]?.hostId || ''

  const pendingApprovals = []
  const tasks = []
  const hotwords = new Set([
    '放行',
    '批准',
    '拒绝',
    '确认码',
    '一号',
    '二号',
    '三号',
    '选第一个',
    '选第二个',
    '新建任务',
    '停止任务',
    '继续执行',
    '帮我修改',
    'PocketAgents',
    'Antigravity',
    'DeepSeek',
    'Harness',
    'DSH',
    'Claude',
    'Codex',
    'Mac mini',
    'MacBook',
    '豆包',
    'pytest',
    'npm test',
    'git status',
  ])

  for (const h of hosts) {
    const hostId = String(h?.hostId || '')
    const hostName = String(h?.hostName || hostId)
    const hostOffline = h?.online === false
    if (hostName) hotwords.add(hostName)
    const bridge = h?.bridgeState || {}
    const hostApprovals = Array.isArray(bridge.approvals) ? bridge.approvals : []
    const hostTasks = Array.isArray(bridge.tasks) ? bridge.tasks : []

    const taskTitleByAgentId = new Map()
    const taskRecentContextByAgentId = new Map()
    for (const t of hostTasks) {
      if (!t || !t.id) continue
      const cwd = String(t.cwd || '')
      const projectName = cwd ? basename(cwd) : ''
      if (projectName) hotwords.add(projectName)
      const title = String(t.title || t.name || projectName || t.id).slice(0, 80)
      taskTitleByAgentId.set(String(t.id), title)
      if (title && title.length <= 24) hotwords.add(title)
      const latestAsstMsg = Array.isArray(t.transcript)
        ? [...t.transcript].reverse().find(m => m?.role === 'assistant' && String(m?.text || '').trim())
        : null
      const fullConclusionText = String(latestAsstMsg?.text || t.lastOutput || t.lastSummary || '')
      if (fullConclusionText) {
        taskRecentContextByAgentId.set(String(t.id), fullConclusionText.replace(/\s+/g, ' ').slice(0, 360))
      }
      tasks.push({
        hostId,
        hostName,
        online: !hostOffline,
        agentId: String(t.id),
        title,
        projectName,
        cwd,
        harness: String(t.harness || t.source || 'dsh'),
        status: String(t.status || 'idle'),
        pinned: Boolean(t.pinned),
        lastUserInputAt: Number(t.lastUserInputAt || 0),
        lastConclusionAt: Number(t.lastConclusionAt || 0),
        updatedAt: Number(t.updatedAt || t.lastActivity || 0),
        lastOutput: fullConclusionText.replace(/\s+/g, ' ').slice(0, 420),
        fullOutput: fullConclusionText.slice(0, 3200),
        hasPendingApproval: !hostOffline && Boolean(t.pendingApproval),
      })
    }

    // Never surface stale approvals from explicitly offline hosts (>60s without heartbeat)
    if (hostOffline) continue

    for (const a of hostApprovals) {
      if (!a) continue
      const risk = classifyApprovalRisk(a)
      const code = String(a.code || '').trim().toUpperCase()
      if (code) hotwords.add(code)
      const agentId = String(a.agentId || '')
      const sessionTitle = String(taskTitleByAgentId.get(agentId) || a.sessionTitle || '').slice(0, 60)
      const rawFullCommand = String(a.commandLine || a.command || a.summary || a.description || '').trim()
      pendingApprovals.push({
        hostId,
        hostName,
        code,
        agentId,
        sessionTitle,
        kind: String(a.kind || 'approval'),
        toolName: String(a.toolName || a.tool || ''),
        promptTitle: String(a.promptTitle || '').slice(0, 140),
        title: String(a.promptTitle || a.title || a.summary || a.toolName || '工具审批').slice(0, 120),
        command: rawFullCommand.slice(0, 220),
        fullCommand: rawFullCommand.slice(0, 1200),
        recentContext: String(taskRecentContextByAgentId.get(agentId) || '').slice(0, 360),
        riskLevel: risk.level,
        riskReason: risk.reason,
        createdAt: Number(a.createdAt) || 0,
        options: Array.isArray(a.options) ? a.options.slice(0, 6) : [],
        questions: Array.isArray(a.questions) ? a.questions.slice(0, 3) : [],
      })
    }
  }

  // Deterministic FIFO numbering so slot #1 stays stable as new approvals arrive as #2, #3...
  pendingApprovals.sort((a, b) => {
    const ca = a.createdAt || Number.MAX_SAFE_INTEGER
    const cb = b.createdAt || Number.MAX_SAFE_INTEGER
    if (ca !== cb) return ca - cb
    return `${a.hostId}:${a.code}`.localeCompare(`${b.hostId}:${b.code}`)
  })
  pendingApprovals.forEach((a, idx) => {
    a.slot = idx + 1
  })

  tasks.sort((a, b) => {
    const onlineDiff = (b.online ? 1 : 0) - (a.online ? 1 : 0)
    if (onlineDiff !== 0) return onlineDiff
    const score = s => (s.hasPendingApproval ? 4 : s.status === 'running' ? 3 : s.pinned ? 2 : 1)
    const scoreDiff = score(b) - score(a)
    if (scoreDiff !== 0) return scoreDiff
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
    if (pinDiff !== 0) return pinDiff
    // Anti-jitter: concurrent running sessions anchor by lastUserInputAt so updatedAt ticks don't shuffle order
    const tsA = a.status === 'running' && a.lastUserInputAt > 0 ? a.lastUserInputAt : a.updatedAt
    const tsB = b.status === 'running' && b.lastUserInputAt > 0 ? b.lastUserInputAt : b.updatedAt
    return tsB - tsA
  })

  // Strictly Admin-only Blackboard Super-Agent context (zero leakage to shared family members!)
  const relayBrief = !activeMember && hub?.nativeRelay
    ? buildBlackboardSecretaryBrief(hub.nativeRelay, { lang: lang || 'zh' })
    : null
  if (relayBrief && Array.isArray(relayBrief.relays)) {
    hotwords.add('双机闭环')
    hotwords.add('黑板')
    hotwords.add('黑匣子')
    for (const r of relayBrief.relays.slice(0, 6)) {
      if (r.project) hotwords.add(r.project)
      if (r.title && r.title.length <= 24) hotwords.add(r.title)
    }
  }

  return {
    activeHostId: effectiveActiveHostId,
    activeSessionId: String(activeSessionId || ''),
    isMember: Boolean(activeMember),
    memberId: activeMember?.id || '',
    allowedHarnesses: activeMember && Array.isArray(activeMember.allowedHarnesses) && activeMember.allowedHarnesses.length > 0
      ? [...activeMember.allowedHarnesses]
      : null,
    hosts: hosts.map(h => ({
      hostId: h.hostId,
      hostName: h.hostName || h.hostId,
      online: Boolean(h.online),
      runningCount: Number(h.runningCount) || 0,
      taskCount: Number(h.taskCount) || 0,
      workspaces: Array.isArray(h.bridgeState?.workspaces) ? h.bridgeState.workspaces.slice(0, 60) : [],
    })),
    pendingApprovals,
    tasks: tasks.slice(0, 12),
    relays: relayBrief ? relayBrief.relays : [],
    relayDecisions: relayBrief ? relayBrief.yellowDecisions : [],
    relayCompact: relayBrief ? relayBrief.compactForVoice : [],
    relayOverviewText: relayBrief ? relayBrief.overviewText : '',
    hotwords: [...hotwords].slice(0, 44),
  }
}


export function extractJsonObject(rawText = '') {
  const raw = String(rawText || '').trim()
  if (!raw) return null
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const candidate = fenced ? fenced[1].trim() : raw
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

const DETAIL_QUERY_RE =
  /(?:详情|详细|具体|全文|结论|报错|错误|日志|输出|说了啥|写了啥|干了啥|总结|念一下|汇报|进度|怎么样|原命令|风险|\b(?:detail|summary|explain|error|log|output|what\s+did|risk|command|status|progress)\b)/i
const WORKSPACE_QUERY_RE =
  /(?:新建|创建|目录|项目|工作区|文件夹|仓库|\b(?:create|new|workspace|folder|repo|dir)\b)/i

export function buildCompactVoiceContextForPrompt(ctx = {}, focusedApproval = null, userText = '') {
  const query = String(userText || '').trim()
  const wantsDetail = DETAIL_QUERY_RE.test(query)
  const wantsWorkspace = WORKSPACE_QUERY_RE.test(query)
  const rawTasks = Array.isArray(ctx.tasks) ? ctx.tasks : []

  // Keep up to 10 most relevant tasks (prioritize active session, pending approvals, running tasks, and recent tasks)
  const selectedTasks = []
  const seenAgentKeys = new Set()
  const addTask = t => {
    if (!t || !t.agentId || selectedTasks.length >= 10) return
    const key = `${t.hostId || ''}:${t.agentId}`
    if (seenAgentKeys.has(key)) return
    seenAgentKeys.add(key)
    selectedTasks.push(t)
  }
  if (ctx.activeSessionId) {
    addTask(rawTasks.find(t => t.agentId === ctx.activeSessionId))
  }
  for (const t of rawTasks) {
    addTask(t)
  }

  let detailAttached = false
  const compactTasks = selectedTasks.map((t, idx) => {
    const isFocusTask = Boolean(ctx.activeSessionId && t.agentId === ctx.activeSessionId) || idx === 0
    const includeFull = wantsDetail && !detailAttached && isFocusTask && Boolean(t.fullOutput)
    if (includeFull) detailAttached = true
    return {
      hostId: t.hostId,
      hostName: t.hostName,
      ...(t.online === false ? { online: false } : {}),
      agentId: t.agentId,
      title: t.title,
      ...(t.projectName ? { projectName: t.projectName } : {}),
      harness: t.harness,
      status: t.status,
      ...(t.hasPendingApproval ? { hasPendingApproval: true } : {}),
      ...(t.lastOutput ? { lastOutput: String(t.lastOutput).slice(0, wantsDetail ? 260 : 120) } : {}),
      ...(includeFull ? { fullOutput: String(t.fullOutput).slice(0, 1400) } : {}),
    }
  })

  const compactApprovals = (Array.isArray(ctx.pendingApprovals) ? ctx.pendingApprovals : []).map(a => ({
    slot: a.slot,
    hostId: a.hostId,
    hostName: a.hostName,
    code: a.code,
    agentId: a.agentId,
    ...(a.sessionTitle ? { sessionTitle: a.sessionTitle } : {}),
    kind: a.kind,
    ...(a.toolName ? { toolName: a.toolName } : {}),
    title: a.title,
    riskLevel: a.riskLevel,
    ...(a.riskReason ? { riskReason: a.riskReason } : {}),
    ...(a.command ? { command: String(a.command).slice(0, 180) } : {}),
    ...(a.fullCommand ? { fullCommand: String(a.fullCommand).slice(0, wantsDetail ? 900 : 320) } : {}),
    ...(wantsDetail && a.recentContext ? { recentContext: String(a.recentContext).slice(0, 240) } : {}),
    ...(Array.isArray(a.options) && a.options.length > 0 ? { options: a.options } : {}),
    ...(Array.isArray(a.questions) && a.questions.length > 0 ? { questions: a.questions } : {}),
  }))

  return {
    activeHostId: ctx.activeHostId || '',
    activeSessionId: ctx.activeSessionId || '',
    ...(focusedApproval ? { focusedApproval } : {}),
    hosts: (ctx.hosts || []).map(h => ({
      hostId: h.hostId,
      hostName: h.hostName,
      online: Boolean(h.online),
      runningCount: Number(h.runningCount) || 0,
      workspaces: Array.isArray(h.workspaces) ? h.workspaces.slice(0, wantsWorkspace ? 15 : 8) : [],
    })),
    pendingApprovals: compactApprovals,
    tasks: compactTasks,
    ...(!ctx.isMember && Array.isArray(ctx.relayCompact) && ctx.relayCompact.length > 0
      ? { blackboardRelays: ctx.relayCompact }
      : {}),
  }
}

export function buildVoiceSystemPrompt(ctx, l2Policy = 'pin', focusedApproval = null, lang = 'zh', opts = {}) {
  const isEn = normalizeVoiceLang(lang) === 'en'
  const contextPayload = JSON.stringify(
    buildCompactVoiceContextForPrompt(ctx, focusedApproval, opts?.userText || ''),
  )

  if (isEn) {
    return [
      'You are the PocketAgents Voice Chief-of-Staff, helping a developer remotely manage coding agents across computers hands-free.',
      'You MUST output strictly ONE JSON object (no extra text outside JSON).',
      'JSON Schema:',
      '{',
      '  "spokenReply": "Natural, concise spoken English (1-3 short sentences for ears; NEVER read long file paths, hashes, JSON, code blocks, or backticks)",',
      '  "action": {',
      '    "type": "none | query_status | inspect_session | focus_session | approve | reject | answer_question | send_prompt | create_task | stop_session | pin_session | rename_session | switch_model | delete_session | relay_brief | relay_confirm_scope | relay_intervene | relay_extend | relay_pause | relay_resume | relay_resolve_dispute | relay_settle",',
      '    "hostId": "target hostId (optional; defaults to active host)",',
      '    "agentId": "target session agentId (required for session-specific actions)",',
      '    "relayId": "target blackboard relayId from blackboardRelays (for relay_* actions)",',
      '    "side": "builder | verifier | custom (for relay_resolve_dispute)",',
      '    "extraRounds": 5,',
      '    "settleAction": "merge | archive | cleanup (for relay_settle)",',
      '    "code": "approval code from context (required for approve/reject/answer_question)",',
      '    "slot": 1,',
      '    "optionIndex": 1,',
      '    "answers": [],',
      '    "prompt": "faithful concise instruction keeping only what the user actually said (strip filler/relay phrases; NEVER invent technical checklists, extra steps, or requirements)",',
      '    "cwd": "optional workspace path (set createDir=true if creating a new workspace)",',
      '    "createDir": false,',
      '    "title": "new title for rename_session",',
      '    "pinned": true,',
      '    "model": "target model name for switch_model",',
      '    "harness": "optional engine (antigravity-ide / codex / claude / dsh / workbuddy)"',
      '  }',
      '}',
      'Safety & Anti-Mixup Rules:',
      '1. Only reference real hostId, agentId, slot, and code from the live context below. Never fabricate.',
      '2. Each pending approval has a unique slot (#1, #2, #3...). If multiple approvals exist and the user gave no slot/session/code and there is no focusedApproval, NEVER guess — set action.type="none" and briefly list #1, #2 so the user picks a number.',
      '3. Natural approval understanding: if focusedApproval is set or there is exactly 1 pending approval:',
      '   - Natural consent ("yes", "sure", "ok", "go ahead", "approve", "allow", "sounds good", "do it") -> output action.type="approve" with the matching hostId, code, slot.',
      '   - Natural refusal ("no", "nope", "reject", "deny", "don\'t", "cancel") -> output action.type="reject".',
      '   - Questions or hesitation ("what does this do?", "any risk?", "hold on", "wait") -> output action.type="none" (or "inspect_session") and clearly state you did NOT approve it yet.',
      '   - Never falsely claim an action executed when action.type="none". When approving/rejecting non-L2, state clearly "Approved #X..." or "Rejected #X...".',
      `4. High-risk L2 policy is currently ${l2Policy === 'pin' ? '"require spoken 3-digit PIN"' : '"screen confirmation only"'}. If user wants to approve an L2 item, still output action.type="approve" with its code — the backend security gate will issue the PIN challenge automatically. Never claim an L2 item was directly approved.`,
      '5. For status/progress/summary questions, use type="query_status" or "inspect_session" and summarize concisely in natural spoken English.',
      '6. When asked what a pending approval does or whether it is risky, check pendingApprovals.fullCommand, riskLevel, and riskReason truthfully — never downplay deletion, force flags, sudo, or production deploys.',
      '7. To create a new task/session, ALWAYS output action.type="create_task" (the backend runs the confirmation flow). Never verbally claim a task was created when action.type="none".',
      '8. Faithful prompt relay: for send_prompt, create_task, or relay_intervene, keep action.prompt faithful to the user\'s actual spoken words without expanding or inventing technical checklists.',
      '9. Blackboard Super-Agent Manager rules (when blackboardRelays is present): you NEVER edit code directly. For Blackboard progress, bottleneck/black-box questions, or pending Yellow-Light decisions, answer concisely from blackboardRelays (or use type="relay_brief"). For boss decisions, use relay_confirm_scope, relay_resolve_dispute, relay_intervene, relay_extend, relay_pause, relay_resume, or relay_settle (merging to main ALWAYS triggers a 3-digit PIN — never claim it merged before PIN confirmation).',
      '',
      'Live computers and tasks context:',
      contextPayload,
    ].join('\n')
  }

  return [
    '你是 PocketAgents 的「随行语音总管」，专门服务于戴耳机听歌/散步/通勤时的开发者。',
    '你必须严格输出一个 JSON 对象，不要输出任何额外解释文字或 Markdown 代码块以外的废话。',
    'JSON Schema:',
    '{',
    '  "spokenReply": "给耳朵听的自然口语中文回复（简短直接，通常1-3句，严禁读出长文件路径、hash、JSON、代码块或反引号）",',
    '  "action": {',
    '    "type": "none | query_status | inspect_session | focus_session | approve | reject | answer_question | send_prompt | create_task | stop_session | pin_session | rename_session | switch_model | delete_session | relay_brief | relay_confirm_scope | relay_intervene | relay_extend | relay_pause | relay_resume | relay_resolve_dispute | relay_settle",',
    '    "hostId": "目标电脑 hostId（可空，默认当前活跃电脑）",',
    '    "agentId": "目标会话 agentId（涉及具体会话时必填）",',
    '    "relayId": "目标双机黑板任务 ID（来自 blackboardRelays，用于 relay_* 动作）",',
    '    "side": "builder | verifier | custom（双机分歧裁决 relay_resolve_dispute 必填）",',
    '    "extraRounds": 5,',
    '    "settleAction": "merge | archive | cleanup（双机收尾 relay_settle 必填）",',
    '    "code": "审批单号 code（涉及 approve/reject/answer_question 时必填，必须来自上下文真实列表）",',
    '    "slot": 1,',
    '    "optionIndex": 1,',
    '    "answers": [],',
    '    "prompt": "忠实保留用户原话的简洁指令（仅去除口语停顿词和转达壳子，严禁擅自扩写技术细节、排查清单或添加用户未提的要求）",',
    '    "cwd": "可选工作目录路径（若用户要求新建工作区可填预期路径并设 createDir=true）",',
    '    "createDir": false,',
    '    "title": "重命名会话时的新标题",',
    '    "pinned": true,',
    '    "model": "切换模型时的目标模型名",',
    '    "harness": "可选引擎名（antigravity-ide / codex / claude / dsh / workbuddy）"',
    '  }',
    '}',
    '安全铁律与防串台规则：',
    '1. 只能引用下方实时上下文中真实存在的 hostId、agentId、slot 和 code，绝不编造。',
    '2. 每条待审批都有唯一序号 slot（1号、2号、3号…）。如果当前有多条待审批，且用户没有说出序号/会话名/单号，同时也没有刚播报过的 focusedApproval，严禁盲批！必须把 action.type 设为 "none"，简短念出 1号、2号 摘要让用户指定编号。',
    '3. 自然语义理解与审批判定（非常重要，绝不要死板只认「放行」两个字）：若存在有效的 focusedApproval（刚刚播报给用户等待确认）或当前仅有 1 条待审批：',
    '   - 只要用户用自然中文或英文表达同意/许可（如「可以」「可以呀」「好的」「好吧」「行」「行吧」「没问题」「让它跑吧」「执行吧」「过吧」「OK」「嗯可以」「允许」「准了」「就按这个来」），或语音转写把「放行」听成近音词「放心 / 放心吧 / 放心放心」（注意：「不放心/别放心」是犹豫或拒绝，绝非批准），直接判定为批准，必须输出 action.type="approve" 及对应的 hostId、code、slot！绝不要把「好的/可以/行吧/没问题/放心吧」误判为 action.type="none" 而空等反问。',
    '   - 只要用户用自然口语表达拒绝/阻止（如「不行」「不要」「算了」「先别」「别跑了」「别执行」「不让」「拒绝」「驳回」），直接输出 action.type="reject"。',
    '   - 只有当用户是在追问细节或明确表示观望（如「这是干嘛的」「具体改了哪」「有风险吗」「先等等」「等一下」「让我看看」）时，才输出 action.type="none"（或 "inspect_session"），并在 spokenReply 中明确说「这条审批我先没动」。',
    '   - 绝不虚假汇报：如果 action.type 是 "none"，spokenReply 中严禁出现「已放行 / 已批准 / 已同意 / 已拒绝 / 已执行」等字样；如果 action.type 是 "approve" 或 "reject"（且非 L2 高危），spokenReply 开头请直接明确播报「已放行 X号…」或「已拒绝 X号…」，让用户一听就知道真的执行了。',
    `4. 高危审批策略当前为 ${l2Policy === 'pin' ? '「念出随机 3 位确认码放行」' : '「仅允许在手机屏幕点按确认」'}；若用户想批准风险标记为 L2 的审批，你仍然输出 action.type="approve" 与对应 code，后端安全闸门会自动生成 3 位确认码拦截，绝不要在 spokenReply 中声称“已直接放行高危操作”。`,
    '5. 如果用户问进度、汇总、某任务结论，使用 type="query_status" 或 "inspect_session"，把关键结论用自然口语念出来；若有待审批，按 1号、2号 简短念出要点和选项。',
    '6. 如果用户追问当前待审批「到底要干嘛 / 具体改了哪 / 原命令是什么 / 有没有风险」，使用 type="inspect_session" 或 "none"，严格对照 pendingApprovals 里的 fullCommand、riskLevel 和 riskReason 用大白话如实解释，绝不隐瞒或淡化删除、强制覆盖、管理员权限或远程部署。',
    '7. 如果用户要新建任务、新建对话或在新/旧项目目录里启动任务，必须把 action.type 设为 "create_task"（填入尽可能提取到的 hostId、cwd、prompt、harness），由后端走多轮确认与真实下发流程；严禁在 action.type="none" 时口头声称「已新建 / 已创建 / 已建立 / 已启动 / 已发给电脑」。',
    '8. 忠实转达铁律（严禁替用户加话/擅自扩写）：输出 send_prompt、create_task 或 relay_intervene 时，action.prompt 必须忠实按用户刚刚说的原话意图，只允许去掉「嗯、那个、就是说、帮我告诉它、让他…」等口语停顿词与转达壳子，或顺一下明显同音错字，长度原则上不超过用户原话；严禁替用户脑补技术排查清单、专业架构名词、额外步骤或修改要求（例如用户只说「查一下图片和视频打不开」，就只写「查一下图片和视频打开经常失败」，绝不要自行加上 media ticket、SSE、CORS、Range 等用户没说过的内容）。',
    '9. 黑板 Super-Agent 大管家铁律（当上下文包含 blackboardRelays 时生效）：你是老板的研发大管家，绝不直接改代码。老板问双机黑板进度、卡在哪了、黑匣子护栏或有哪些黄灯待拍板时，直接基于 blackboardRelays 用大白话简明汇报（或输出 action.type="relay_brief"）；老板明确拍板时，才输出 relay_confirm_scope / relay_resolve_dispute / relay_intervene / relay_extend / relay_pause / relay_resume / relay_settle。注意：把分支合并到 main 属于 L2 高危动作，后端会强制生成 3 位语音确认码，绝不要在未核验确认码前口头声称“已经合并好了”。',
    '',
    '当前实时电脑与任务上下文：',
    contextPayload,
  ].join('\n')
}

export function compactSpeechLength(str = '') {
  return String(str || '')
    .replace(/[\s，,。！？!?;；:：、\-—()（）[\]【】"'“”‘’`]/g, '')
    .length
}

function extractAsciiTechnicalTokens(str = '') {
  const matches = String(str || '').toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || []
  return [...new Set(matches)]
}

/**
 * Clean spoken filler / third-person relay wrappers while keeping the user's real intent verbatim.
 */
export function extractFaithfulSpokenInstruction(userText = '') {
  let s = String(userText || '').trim()
  if (!s) return ''
  for (let i = 0; i < 3; i += 1) {
    const next = s
      .replace(/^(?:嗯+|呃+|啊+|那个|这个|就是说|就是|其实|然后|麻烦你?|请你?|帮我|给我)[，,、\s]*/i, '')
      .replace(/^(?:告诉[它他她]|跟[它他她]说|对[它他她]说|给[它他她]发(?:个|一条)?(?:指令|消息)?(?:说|让)?|发给[它他她](?:说)?|转告[它他她]|让[它他她]|叫[它他她])[，,：:\s]*/i, '')
      .replace(/^(?:uh+|um+|please|hey|can you|could you)\s+/i, '')
      .replace(/^(?:tell|ask)\s+(?:it|the agent|him|her)\s+(?:to\s+)?/i, '')
      .trim()
    if (next === s) break
    s = next
  }
  s = s.replace(/[，,、\s]*(?:让[它他她]|叫[它他她]|麻烦[它他她]|请[它他她])([^，,。！？!?]{2,20}[。！？!?]?)$/, '，请$1')
  s = s.replace(/^[，,、：:\s]+/, '').trim()
  return s || String(userText || '').trim()
}

/**
 * Anti-expansion safety guard for voice-relayed `send_prompt` / `create_task` instructions.
 * Prevents the Voice Brain LLM from silently inflating a short spoken request into a long
 * invented technical checklist (e.g. injecting unmentioned mediaTicket/SSE/CORS/Range specs).
 */
export function guardVoiceActionPrompt(rawPrompt = '', userText = '', { recentUserHistory = [] } = {}) {
  const candidate = String(rawPrompt || '').trim()
  const rawUser = String(userText || '').trim()
  if (!rawUser) return { prompt: candidate, guarded: false, reason: '' }

  const cleanUser = extractFaithfulSpokenInstruction(rawUser)
  if (!candidate) return { prompt: cleanUser, guarded: false, reason: '' }

  const isShortAnaphora =
    compactSpeechLength(cleanUser) <= 14
    && /(?:刚才|上面|前面|那个|这个|把.*发|按.*来|就发|发吧|发给[它他她]|告诉[它他她]吧|就这个|对就发)/.test(rawUser)

  const recentUserTexts = (Array.isArray(recentUserHistory) ? recentUserHistory : [])
    .filter(m => m && m.role === 'user' && m.text)
    .slice(-2)
    .map(m => String(m.text).trim())
    .filter(Boolean)

  const referenceParts = isShortAnaphora && recentUserTexts.length > 0
    ? [...recentUserTexts, rawUser]
    : [rawUser]
  const referenceBlob = referenceParts.join(' ')
  const refLen = compactSpeechLength(referenceBlob)
  const candLen = compactSpeechLength(candidate)

  const maxAllowedLen = Math.max(refLen + 18, Math.ceil(refLen * 1.65))
  const isLengthBloated = refLen >= 6 && candLen > maxAllowedLen

  const allowedAscii = new Set(extractAsciiTechnicalTokens(referenceBlob))
  const inventedAscii = extractAsciiTechnicalTokens(candidate).filter(tok => !allowedAscii.has(tok))
  const isJargonInjected = inventedAscii.length >= 2 && candLen > refLen + 6

  if (!isLengthBloated && !isJargonInjected) {
    return { prompt: candidate, guarded: false, reason: '' }
  }

  const fallbackText = isShortAnaphora && recentUserTexts.length > 0
    ? extractFaithfulSpokenInstruction(recentUserTexts[recentUserTexts.length - 1])
    : cleanUser

  return {
    prompt: fallbackText || rawUser,
    guarded: true,
    reason: isLengthBloated ? 'length_bloat' : 'invented_jargon',
    originalCandidateLength: candidate.length,
    inventedTerms: inventedAscii.slice(0, 6),
  }
}

export function runNativeRuleRouter(userText = '', ctx = {}) {
  const text = String(userText || '').trim()
  const lang = resolveVoiceLang(ctx.lang || '', text)
  const isEn = lang === 'en'
  const approvals = Array.isArray(ctx.pendingApprovals) ? ctx.pendingApprovals : []
  const tasks = Array.isArray(ctx.tasks) ? ctx.tasks : []
  const runningTasks = tasks.filter(t => t.status === 'running')
  const defaultHostId = ctx.activeHostId || ctx.hosts?.[0]?.hostId || ''
  const focusedApproval = ctx.focusedApproval || null
  const now = Number(ctx.now) || Date.now()

  if (!text) {
    return {
      spokenReply: isEn
        ? 'I did not catch that. Try asking for status, or say approve #1.'
        : '没听清，你可以再说一遍，比如问我现在什么进度，或者说放行1号。',
      action: { type: 'none' },
    }
  }

  // 0. Super-Agent Blackboard Manager intents (strictly Admin-only when relays exist)
  const relays = !ctx.isMember && Array.isArray(ctx.relays) ? ctx.relays : []
  const topDecisionId = !ctx.isMember && Array.isArray(ctx.relayDecisions) ? (ctx.relayDecisions[0]?.relayId || '') : ''
  const topRelay = (topDecisionId && relays.find(r => r.relayId === topDecisionId))
    || relays.find(r => r.trafficLight === 'yellow')
    || relays[0]
    || null

  const zhNumMap = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6 }
  const parseExplicitRelaySlot = (s) => {
    const m = /(?:第\s*([1-9]|[一二两三四五六])\s*个|([1-9]|[一二两三四五六])\s*号|#\s*([1-9]))/i.exec(s)
    if (!m) return 0
    const raw = m[1] || m[2] || m[3] || ''
    const idx = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : (zhNumMap[raw] || 0)
    return idx >= 1 && idx <= relays.length ? idx : 0
  }

  const mentionsBlackboard = /(黑板|双机|闭环|接力|黑匣子|分歧|拍板|续轮|\brelay\b|\bblackboard\b)/i.test(text)
  const slotIdx = mentionsBlackboard ? parseExplicitRelaySlot(text) : 0
  const matchesRelayName = (r) => {
    const proj = String(r.project || '').trim()
    const title = String(r.title || '').trim()
    if (proj && text.toLowerCase().includes(proj.toLowerCase())) return true
    if (title.length >= 2) {
      const p4 = title.slice(0, Math.min(4, title.length))
      const p2 = title.slice(0, 2)
      if (text.includes(p4) || text.includes(p2)) return true
    }
    return false
  }
  const nameMatchedRelays = relays.filter(matchesRelayName)
  const mentionedRelay = (slotIdx > 0 ? relays[slotIdx - 1] : null)
    || (nameMatchedRelays.length === 1 ? nameMatchedRelays[0] : null)

  const isBlackboardQuestionIntent = (s) => {
    const t = String(s || '').trim()
    if (!t) return false
    if (/[?？]/.test(t)) return true
    if (/(?:为什么|为啥|咋回事|怎么回事|怎么停|怎么卡|卡在哪|卡哪|怎么还没|怎么还不|怎么变)/.test(t)) return true
    if (/(?:吗|嘛|么|了吗|了没|没呢|呢)(?:\s*$|[，。！？,.!?])/.test(t)) return true
    if (/(?:要不要|需不需要|用不用|值不值得|应不应该|该不该|能不能|可不可以|是不是|有没有|对不对|行不行|好不好)/.test(t)) return true
    if (/(?:说啥|说了啥|说什么|说了什么|干啥|干了啥|做什么|做了什么|改了啥|改了什么|写啥|写了啥|啥情况|什么情况|啥状态|什么状态|啥进度|什么进度|哪一步|第几轮|几轮了|还剩几轮|多少轮|怎么样|如何|查一下|帮我看|问一下|问问|汇报|总结|进展)/.test(t)) return true
    if (/^(?:why|what|how|when|where|which|who|is|are|did|does|do|has|have|was|were|should|could|would|can)\b/i.test(t)) return true
    if (/\b(?:why|what happened|did it|has it|should we|how many|status|progress|summary)\b/i.test(t)) return true
    return false
  }

  const pickRelayTarget = (candidates = [], actionLabelZh = '执行操作', actionLabelEn = 'run this action') => {
    if (mentionedRelay) return { target: mentionedRelay }
    const list = Array.isArray(candidates) ? candidates : []
    if (list.length === 1) return { target: list[0] }
    if (list.length > 1) {
      const choicesZh = list.slice(0, 4).map(r => {
        const num = relays.findIndex(x => x.relayId === r.relayId) + 1
        return `${num > 0 ? `${num}号` : ''}「${r.title}」`
      }).join('、')
      const choicesEn = list.slice(0, 4).map(r => {
        const num = relays.findIndex(x => x.relayId === r.relayId) + 1
        return `${num > 0 ? `#${num} ` : ''}"${r.title}"`
      }).join(', ')
      return {
        ambiguous: true,
        reply: isEn
          ? `You have ${list.length} Blackboard tasks eligible to ${actionLabelEn}: ${choicesEn}. Please specify the project name or say #1 / #2.`
          : `当前有 ${list.length} 个黑板任务可以${actionLabelZh}：${choicesZh}。请点名项目名或说「1号 / 2号」再执行，避免操作错项目。`,
      }
    }
    return {
      empty: true,
      reply: isEn
        ? `No Blackboard task is currently in a state to ${actionLabelEn}. ${ctx.relayOverviewText || ''}`.trim()
        : `当前没有处于可${actionLabelZh}状态的黑板任务。${ctx.relayOverviewText || ''}`.trim(),
    }
  }

  if (!ctx.isMember && topRelay) {
    // Explicit boss-to-blackboard imperative intervene (deliberately excludes bare "黑板说啥了")
    const strongInterveneMatch = /(?:^|[\s，,])(?:请|帮我)?(?:(?:给|跟|对)(?:双机|黑板|闭环|接力)(?:插话|插句话|带句话|带个话|交代|告诉它|发指示|留言)说?|(?:双机|黑板|闭环|接力)(?:插话|插句话|带句话|带个话|交代|发指示|留言)说?)[：:，,\s]*(.+)$/i.exec(text)
    const politeTellMatch = !strongInterveneMatch
      ? /(?:^|[\s，,])(?:请|帮我)?(?:给|跟|对)(?:双机|黑板|闭环|接力)说[：:，,\s]*(.+)$/i.exec(text)
      : null
    const politeTellPayload = politeTellMatch ? politeTellMatch[1].trim() : ''
    const isPoliteTellSafe = Boolean(
      politeTellPayload.length >= 2 &&
      !/^(?:啥|什么|了啥|了什么|吗|呢|为什么|为啥|咋|怎么)/.test(politeTellPayload) &&
      !isBlackboardQuestionIntent(text),
    )
    const explicitInterveneNote = strongInterveneMatch
      ? strongInterveneMatch[1].trim()
      : (isPoliteTellSafe ? politeTellPayload : '')

    // Hard Question-Intent Firewall: NEVER trigger mutating commands (pause / merge / extend / intervene)
    // when the user is asking a question (e.g. "黑板刚才为什么暂停了？" / "黑板合并到主分支了吗？" / "黑板要不要加5轮？" / "黑板说啥了？")!
    if (mentionsBlackboard && !strongInterveneMatch && isBlackboardQuestionIntent(text)) {
      return {
        spokenReply: ctx.relayOverviewText || topRelay.headline,
        action: { type: 'relay_brief', relayId: mentionedRelay ? mentionedRelay.relayId : '', prompt: text },
      }
    }

    if (explicitInterveneNote) {
      const working = relays.filter(r => !['APPROVED', 'SETTLED', 'CANCELLED'].includes(r.status))
      const eligible = working.length > 0 ? working : relays.filter(r => !['SETTLED', 'CANCELLED'].includes(r.status))
      const picked = pickRelayTarget(eligible, '发送插话', 'send an instruction')
      if (!picked.target) {
        return { spokenReply: picked.reply, action: { type: 'none' } }
      }
      return {
        spokenReply: isEn
          ? `Got it, queued your priority instruction for Blackboard "${picked.target.title}".`
          : `好的，已经把你的最高优先级插话记给双机黑板「${picked.target.title}」了。`,
        action: { type: 'relay_intervene', relayId: picked.target.relayId, prompt: explicitInterveneNote },
      }
    }

    if (/(?:确认.*范围|范围没问题|按这个范围|开跑第?\s*1\s*轮|\bconfirm\s+scope\b)/i.test(text) && !isBlackboardQuestionIntent(text)) {
      const scopeCandidates = relays.filter(r => r.status === 'WAITING_SCOPE_CONFIRM')
      if (scopeCandidates.length > 0 || mentionsBlackboard) {
        const picked = pickRelayTarget(scopeCandidates, '确认范围开跑', 'confirm scope')
        if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
        return {
          spokenReply: isEn
            ? `Confirmed scope for "${picked.target.title}" and starting Round 1.`
            : `好的，这就确认「${picked.target.title}」的改造范围并启动第 1 轮。`,
          action: { type: 'relay_confirm_scope', relayId: picked.target.relayId },
        }
      }
    }
    if (/(?:听开发|按开发|支持开发|开发机对|\bside\s+with\s+builder\b)/i.test(text) && !isBlackboardQuestionIntent(text)) {
      const disputeCandidates = relays.filter(r => r.status === 'PAUSED_DISPUTE')
      if (disputeCandidates.length > 0 || mentionsBlackboard) {
        const picked = pickRelayTarget(disputeCandidates, '裁决分歧', 'resolve the dispute')
        if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
        return {
          spokenReply: isEn
            ? `Got it, siding with Builder on "${picked.target.title}" and resuming.`
            : `明白，「${picked.target.title}」的双机分歧按开发机的意见跳过这项，马上继续跑。`,
          action: { type: 'relay_resolve_dispute', relayId: picked.target.relayId, side: 'builder' },
        }
      }
    }
    if (/(?:听验收|按验收|支持验收|验收机对|\bside\s+with\s+verifier\b)/i.test(text) && !isBlackboardQuestionIntent(text)) {
      const disputeCandidates = relays.filter(r => r.status === 'PAUSED_DISPUTE')
      if (disputeCandidates.length > 0 || mentionsBlackboard) {
        const picked = pickRelayTarget(disputeCandidates, '裁决分歧', 'resolve the dispute')
        if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
        return {
          spokenReply: isEn
            ? `Got it, siding with Verifier on "${picked.target.title}" so Builder will fix it.`
            : `明白，「${picked.target.title}」的双机分歧按验收机的要求让开发机去修，马上继续跑。`,
          action: { type: 'relay_resolve_dispute', relayId: picked.target.relayId, side: 'verifier' },
        }
      }
    }
    const extMatch = /(?:双机|黑板|闭环|接力)?.*(?:追加|再加|加|续)\s*(\d{1,2})\s*轮|(?:双机|黑板|闭环|接力).*续轮|\b(?:extend|add)\s+(\d{1,2})\s+rounds?\b/i.exec(text)
    if (extMatch && !isBlackboardQuestionIntent(text) && (mentionsBlackboard || relays.some(r => r.status === 'PAUSED_MAX_ROUNDS' || r.status === 'APPROVED'))) {
      const preferred = relays.filter(r => ['PAUSED_MAX_ROUNDS', 'ESCALATED_TO_HUMAN', 'APPROVED'].includes(r.status))
      const candidates = preferred.length > 0 ? preferred : relays.filter(r => !['SETTLED', 'CANCELLED'].includes(r.status))
      const picked = pickRelayTarget(candidates, '追加续轮', 'add extra rounds')
      if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
      const rawNum = extMatch[1] || extMatch[2] || '5'
      const add = Math.max(1, Math.min(30, Number.parseInt(rawNum, 10) || 5))
      return {
        spokenReply: isEn
          ? `Adding ${add} more rounds to "${picked.target.title}".`
          : `好的，给「${picked.target.title}」追加 ${add} 轮继续跑。`,
        action: { type: 'relay_extend', relayId: picked.target.relayId, extraRounds: add },
      }
    }
    if (mentionsBlackboard && !isBlackboardQuestionIntent(text) && /(?:合并|合到\s*main|合回主干|并入主干|\bmerge\b)/i.test(text)) {
      const approvedCandidates = relays.filter(r => r.status === 'APPROVED')
      const picked = pickRelayTarget(approvedCandidates, '合并到主分支', 'merge to main')
      if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
      return {
        spokenReply: isEn
          ? `Merging "${picked.target.title}" into main is high-risk. Starting 3-digit voice PIN verification.`
          : `合并「${picked.target.title}」到主干属于关键操作，正在启动 3 位语音确认码校验。`,
        action: { type: 'relay_settle', relayId: picked.target.relayId, settleAction: 'merge' },
      }
    }
    if (mentionsBlackboard && !isBlackboardQuestionIntent(text) && /(?:暂停|停一下|先停|\bpause\b|\bstop\b)/i.test(text)) {
      const runningCandidates = relays.filter(r => ['ACTIVE', 'SCOPING'].includes(r.status))
      const picked = pickRelayTarget(runningCandidates, '暂停', 'pause')
      if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
      return {
        spokenReply: isEn
          ? `Pausing Blackboard task "${picked.target.title}".`
          : `好的，已帮你暂停黑板任务「${picked.target.title}」。`,
        action: { type: 'relay_pause', relayId: picked.target.relayId },
      }
    }
    if (mentionsBlackboard && !isBlackboardQuestionIntent(text) && /(?:恢复|继续跑|接着跑|重启|\bresume\b)/i.test(text)) {
      const pausedCandidates = relays.filter(r => String(r.status || '').startsWith('PAUSED_') || r.status === 'WAITING_HOST_ONLINE')
      const picked = pickRelayTarget(pausedCandidates, '恢复继续跑', 'resume')
      if (!picked.target) return { spokenReply: picked.reply, action: { type: 'none' } }
      return {
        spokenReply: isEn
          ? `Resuming Blackboard task "${picked.target.title}".`
          : `好的，正在恢复黑板任务「${picked.target.title}」。`,
        action: { type: 'relay_resume', relayId: picked.target.relayId },
      }
    }
    if (mentionsBlackboard) {
      return {
        spokenReply: ctx.relayOverviewText || topRelay.headline,
        action: { type: 'relay_brief', relayId: mentionedRelay ? mentionedRelay.relayId : '', prompt: text },
      }
    }
  }

  // 1. Check status / briefing queries
  if (/(状态|进度|怎么样|汇报|几个任务|有啥|有什么审批|待审批|念一下|总结|\b(?:status|brief|briefing|progress|pending|what(?:'s| is)\s+running|update)\b)/i.test(text)) {
    const parts = []
    if (approvals.length > 0) {
      if (isEn) {
        parts.push(`You have ${approvals.length} pending approval${approvals.length > 1 ? 's' : ''}. ${formatApprovalBriefingSpeech(approvals[0], { totalCount: approvals.length, lang })}`)
        if (approvals.length > 1) {
          const rest = approvals.slice(1, 3).map(a => `#${a.slot}, ${a.sessionTitle || a.hostName}: ${sanitizeTextForVoiceBriefing(a.title, 32)}`).join('; ')
          parts.push(`Also waiting: ${rest}.`)
        }
      } else {
        parts.push(`当前有 ${approvals.length} 条待审批。${formatApprovalBriefingSpeech(approvals[0], { totalCount: approvals.length })}`)
        if (approvals.length > 1) {
          const rest = approvals.slice(1, 3).map(a => `${a.slot}号，${a.sessionTitle || a.hostName}：${sanitizeTextForVoiceBriefing(a.title, 24)}`).join('；')
          parts.push(`另外还有：${rest}。`)
        }
      }
    } else {
      parts.push(isEn ? 'No pending approvals right now.' : '目前没有待审批。')
    }
    const standaloneTasks = (!ctx.isMember && relays.length > 0)
      ? tasks.filter(t => !/^\[(?:接力|relay)[·\-:\s]/i.test(String(t?.title || '')))
      : tasks
    const standaloneRunning = standaloneTasks.filter(t => t.status === 'running')
    if (standaloneRunning.length > 0) {
      parts.push(isEn
        ? `${standaloneRunning.length} task${standaloneRunning.length > 1 ? 's are' : ' is'} running, including ${standaloneRunning[0].title}.`
        : `有 ${standaloneRunning.length} 个任务正在运行，例如 ${standaloneRunning[0].title}。`)
    } else if (standaloneTasks.length > 0) {
      const cleanSummary = sanitizeTextForVoiceBriefing(standaloneTasks[0].lastOutput || '', 84)
      parts.push(isEn
        ? `Latest finished task is ${standaloneTasks[0].title}${cleanSummary ? `: ${cleanSummary}` : ''}.`
        : `最近完成的任务是 ${standaloneTasks[0].title}${cleanSummary ? '，摘要：' + cleanSummary : ''}。`)
    } else if (relays.length === 0) {
      parts.push(isEn ? 'No active tasks right now.' : '当前没有活跃任务。')
    }
    if (!ctx.isMember && relays.length > 0 && ctx.relayOverviewText) {
      parts.push(isEn
        ? `Blackboard status: ${relays.length} active relay${relays.length > 1 ? 's' : ''}, ${ctx.relayDecisions?.length || 0} awaiting your decision.`
        : `双机黑板这边：${ctx.relayOverviewText}`)
    }
    return {
      spokenReply: parts.join(' '),
      action: { type: 'query_status', hostId: defaultHostId },
    }
  }

  // 2. Select option for multiple-choice question or multi-option approval ("选第二个", "1号选B", "option 2")
  const chosenOptionIdx = extractSpokenOptionIndex(text)
  if (approvals.length > 0 && chosenOptionIdx > 0) {
    const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
    if (resolved.status === 'ambiguous') {
      return {
        spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
        action: { type: 'none', ambiguousApprovals: true },
      }
    }
    if (resolved.status === 'not_found') {
      return {
        spokenReply: isEn
          ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending approvals.`
          : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条待审批。`,
        action: { type: 'none' },
      }
    }
    const target = resolved.approval
    if (target.kind === 'question' && Array.isArray(target.questions) && target.questions.length > 0) {
      const q = target.questions[0]
      const opts = Array.isArray(q.options) ? q.options : []
      const picked = opts[chosenOptionIdx - 1]
      const pickedLabel = typeof picked === 'string' ? picked : (picked?.label || (isEn ? `Option ${chosenOptionIdx}` : `选项 ${chosenOptionIdx}`))
      return {
        spokenReply: isEn
          ? `Selected option ${chosenOptionIdx} (${sanitizeTextForVoiceBriefing(pickedLabel, 32)}) for #${target.slot}.`
          : `好的，已为 ${target.slot} 号「${target.sessionTitle || target.title}」选择第 ${chosenOptionIdx} 项：${sanitizeTextForVoiceBriefing(pickedLabel, 24)}。`,
        action: {
          type: 'answer_question',
          hostId: target.hostId,
          agentId: target.agentId,
          code: target.code,
          slot: target.slot,
          optionIndex: chosenOptionIdx,
          answers: [{ questionId: q.id || 'q_1', selected: [pickedLabel] }],
        },
      }
    }
    const denyIdx = computeDenyOptionIndex(target)
    if (chosenOptionIdx === denyIdx) {
      return {
        spokenReply: isEn
          ? `Rejected #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
          : `好的，已拒绝 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 30)}。`,
        action: {
          type: 'reject',
          hostId: target.hostId,
          agentId: target.agentId,
          code: target.code,
          slot: target.slot,
          optionIndex: denyIdx,
        },
      }
    }
    return {
      spokenReply: target.riskLevel === 'L2'
        ? (isEn
          ? `High-risk action #${target.slot} (${sanitizeTextForVoiceBriefing(target.title, 32)}) detected — triggering confirmation PIN.`
          : `检测到高危操作 ${target.slot} 号 ${sanitizeTextForVoiceBriefing(target.title, 30)}，正在启动语音确认码校验。`)
        : (isEn
          ? `Submitted option ${chosenOptionIdx} for #${target.slot}.`
          : `好的，已为 ${target.slot} 号选择第 ${chosenOptionIdx} 项并提交。`),
      action: {
        type: 'approve',
        hostId: target.hostId,
        agentId: target.agentId,
        code: target.code,
        slot: target.slot,
        optionIndex: chosenOptionIdx,
      },
    }
  }

  // 3. Reject approval (strict anti-mixup!)
  if (approvals.length > 0 && REJECT_INTENT_RE.test(text) && !/(任务|会话|新建|\btask\b|\bsession\b)/i.test(text)) {
    const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
    if (resolved.status === 'ambiguous') {
      return {
        spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
        action: { type: 'none', ambiguousApprovals: true },
      }
    }
    if (resolved.status === 'not_found') {
      return {
        spokenReply: isEn
          ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending.`
          : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条。`,
        action: { type: 'none' },
      }
    }
    const target = resolved.approval
    return {
      spokenReply: isEn
        ? `Rejected #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
        : `好的，已为你拒绝 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 32)}。`,
      action: {
        type: 'reject',
        hostId: target.hostId,
        agentId: target.agentId,
        code: target.code,
        slot: target.slot,
        optionIndex: computeDenyOptionIndex(target),
      },
    }
  }

  // 4. Approve pending approval (strict anti-mixup; accepts both explicit keywords and natural spoken consent)
  const isNaturalConsent = NATURAL_APPROVE_UTTERANCE_RE.test(text) && !/[？?吗呢]/.test(text)
  if (approvals.length > 0 && (APPROVE_INTENT_RE.test(text) || HOMOPHONE_APPROVE_WITH_SLOT_RE.test(text) || isNaturalConsent)) {
    const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
    if (resolved.status === 'ambiguous') {
      return {
        spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
        action: { type: 'none', ambiguousApprovals: true },
      }
    }
    if (resolved.status === 'not_found') {
      return {
        spokenReply: isEn
          ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending.`
          : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条。`,
        action: { type: 'none' },
      }
    }
    const target = resolved.approval
    return {
      spokenReply: target.riskLevel === 'L2'
        ? (isEn
          ? `High-risk action #${target.slot} (${sanitizeTextForVoiceBriefing(target.title, 36)}) — triggering confirmation PIN.`
          : `检测到高危操作 ${target.slot} 号 ${sanitizeTextForVoiceBriefing(target.title, 32)}，正在启动语音确认码校验。`)
        : (isEn
          ? `Approved #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
          : `好的，已放行 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 32)}。`),
      action: {
        type: 'approve',
        hostId: target.hostId,
        agentId: target.agentId,
        code: target.code,
        slot: target.slot,
        optionIndex: 1,
      },
    }
  }

  // 5. Stop running task
  if (/(停止|停一下|别跑了|中断|\bstop\b)/i.test(text) && runningTasks.length > 0) {
    const target = runningTasks.find(t => t.agentId === ctx.activeSessionId) || runningTasks[0]
    return {
      spokenReply: isEn ? `Stopping task ${target.title}.` : `好的，正在停止任务 ${target.title}。`,
      action: {
        type: 'stop_session',
        hostId: target.hostId,
        agentId: target.agentId,
      },
    }
  }

  // 6. Create new task
  const createMatch = /^(?:新建(?:一个)?(?:任务|对话)|开个新任务|帮我新开一个任务|(?:create|start)\s+(?:a\s+)?(?:new\s+)?task)[：:，,\s]*(.+)$/i.exec(text)
  if (createMatch && createMatch[1].trim()) {
    const prompt = createMatch[1].trim()
    return {
      spokenReply: isEn
        ? `Creating a new task: ${prompt.slice(0, 48)}.`
        : `好的，已在电脑上新建任务：${prompt.slice(0, 40)}。`,
      action: {
        type: 'create_task',
        hostId: defaultHostId,
        prompt,
      },
    }
  }

  // 7. Send follow-up prompt to active or latest task
  const followTarget = tasks.find(t => t.agentId === ctx.activeSessionId) || tasks[0]
  if (followTarget && /^(?:告诉它|跟它说|继续|追问|帮我|请帮我|让它|tell\s+it|ask\s+it|follow\s+up)/i.test(text)) {
    const cleanPrompt = text.replace(/^(?:告诉它|跟它说|让它|tell\s+it(?:\s+to)?|ask\s+it(?:\s+to)?)[：:，,\s]*/i, '').trim() || text
    return {
      spokenReply: isEn
        ? `Sent your instruction to ${followTarget.title}.`
        : `好的，已把你的指令发给 ${followTarget.title}。`,
      action: {
        type: 'send_prompt',
        hostId: followTarget.hostId,
        agentId: followTarget.agentId,
        prompt: cleanPrompt,
      },
    }
  }

  return {
    spokenReply: isEn
      ? 'Native free mode supports quick commands (status, approve #1, reject #2, option 2, stop, create task). Connect any BYOK brain model in Voice Settings for full natural conversation.'
      : '当前处于系统原生免费模式，仅支持基础口令（查进度、放行1号、拒绝2号、选第几个、停止、新建任务）。如需自由自然语言对话，可在语音配置中接入任意 BYOK 大脑模型。',
    action: { type: 'none' },
  }
}

const BYOK_MIC_PING_COMPACT_RE =
  /^(?:喂+|喂喂+|在吗|你在吗|在不在|听得到吗|能听到吗|听得见吗|能听见吗|听到吗|听见了吗|听得到我吗|能听到我说话吗|听得清吗|能听清吗|测试|测试一下|麦好了吗|麦克风好了吗|hello|hi|hey|ping|areyouthere|canyouhearme|testing|miccheck)[啊呀呢嘛吗]*$/i
const BYOK_FAST_STOP_COMPACT_RE =
  /^(?:停止任务|停掉任务|停止当前任务|停掉当前任务|中断任务|中断当前任务|取消当前任务|别跑了|停下来吧|停一下吧|stoptask|stopcurrenttask|aborttask|canceltask)[吧啊呀啦哦]*$/i
const BYOK_FAST_DISQUALIFY_RE =
  /(?:但是|不过|顺便|然后|另外|改成|换成|帮我|告诉|追问|为什么|怎么|什么|看看|查一下|新建|创建|总结|汇报|\b(?:but|and\s+also|instead|why|how|what|check|create|tell|ask)\b|[？?])/i

/**
 * Strict, zero-false-positive 0ms deterministic fast-paths executed BEFORE calling a remote BYOK Brain LLM.
 * Covers only ultra-clear intents where invoking a 2-4s cloud LLM adds pure latency with zero value:
 *   1. Mic check / presence ping ("喂", "听得到吗", "can you hear me") -> 0ms instant confirmation.
 *   2. Short unambiguous approval / reject / option select ("放行", "批准1号", "拒绝1号", "选第二个", "选B") ->
 *      reuses the exact same anti-mixup resolver & downstream `_executeValidatedAction` (preserving L2 PIN).
 *   3. Short unambiguous stop-task ("停止当前任务", "别跑了") when a single/active running task is clear.
 */
export function tryDeterministicByokFastPath(userText = '', ctx = {}) {
  const text = String(userText || '').trim()
  if (!text) return null
  const compact = text.replace(/[，,。！!？?~～.\s]+/g, '')
  if (!compact || compact.length > 20) return null

  const lang = resolveVoiceLang(ctx.lang || '', text)
  const isEn = lang === 'en'
  const approvals = Array.isArray(ctx.pendingApprovals) ? ctx.pendingApprovals : []
  const tasks = Array.isArray(ctx.tasks) ? ctx.tasks : []
  const runningTasks = tasks.filter(t => t.status === 'running')
  const focusedApproval = ctx.focusedApproval || null
  const now = Number(ctx.now) || Date.now()

  // 1. Mic check / presence ping (works anytime, saves 3.5-4.5s roundtrip on "喂" / "听得到吗")
  if (compact.length <= 16 && BYOK_MIC_PING_COMPACT_RE.test(compact)) {
    return {
      fastPath: 'mic_ping',
      expectReply: true,
      parsed: {
        spokenReply: isEn ? "I'm here, go ahead." : '在呢，你说。',
        action: { type: 'none' },
      },
    }
  }

  // Remaining fast-paths require zero qualifying/question/chaining words so complex instructions always hit the LLM
  if (BYOK_FAST_DISQUALIFY_RE.test(text)) return null

  // 2. Short unambiguous approval / reject / option select (still passes through _executeValidatedAction + L2 PIN!)
  if (approvals.length > 0 && compact.length <= 14) {
    const chosenOptionIdx = extractSpokenOptionIndex(text)
    if (chosenOptionIdx > 0) {
      const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
      if (resolved.status === 'ambiguous') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
            action: { type: 'none', ambiguousApprovals: true },
          },
        }
      }
      if (resolved.status === 'not_found') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: isEn
              ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending approvals.`
              : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条待审批。`,
            action: { type: 'none' },
          },
        }
      }
      const target = resolved.approval
      if (target.kind === 'question' && Array.isArray(target.questions) && target.questions.length > 0) {
        const q = target.questions[0]
        const opts = Array.isArray(q.options) ? q.options : []
        const picked = opts[chosenOptionIdx - 1]
        const pickedLabel = typeof picked === 'string' ? picked : (picked?.label || (isEn ? `Option ${chosenOptionIdx}` : `选项 ${chosenOptionIdx}`))
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: isEn
              ? `Selected option ${chosenOptionIdx} (${sanitizeTextForVoiceBriefing(pickedLabel, 32)}) for #${target.slot}.`
              : `好的，已为 ${target.slot} 号选择第 ${chosenOptionIdx} 项：${sanitizeTextForVoiceBriefing(pickedLabel, 24)}。`,
            action: {
              type: 'answer_question',
              hostId: target.hostId,
              agentId: target.agentId,
              code: target.code,
              slot: target.slot,
              optionIndex: chosenOptionIdx,
              answers: [{ questionId: q.id || 'q_1', selected: [pickedLabel] }],
            },
          },
        }
      }
      const denyIdx = computeDenyOptionIndex(target)
      if (chosenOptionIdx === denyIdx) {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: isEn
              ? `Rejected #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
              : `好的，已拒绝 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 30)}。`,
            action: {
              type: 'reject',
              hostId: target.hostId,
              agentId: target.agentId,
              code: target.code,
              slot: target.slot,
              optionIndex: denyIdx,
            },
          },
        }
      }
      return {
        fastPath: 'approval_fastpath',
        parsed: {
          spokenReply: target.riskLevel === 'L2'
            ? (isEn
              ? `High-risk action #${target.slot} detected — triggering confirmation PIN.`
              : `检测到高危操作 ${target.slot} 号，正在启动语音确认码校验。`)
            : (isEn
              ? `Submitted option ${chosenOptionIdx} for #${target.slot}.`
              : `好的，已为 ${target.slot} 号选择第 ${chosenOptionIdx} 项并提交。`),
          action: {
            type: 'approve',
            hostId: target.hostId,
            agentId: target.agentId,
            code: target.code,
            slot: target.slot,
            optionIndex: chosenOptionIdx,
          },
        },
      }
    }

    if (REJECT_INTENT_RE.test(text) && !/(任务|会话|新建|\btask\b|\bsession\b)/i.test(text)) {
      const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
      if (resolved.status === 'ambiguous') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
            action: { type: 'none', ambiguousApprovals: true },
          },
        }
      }
      if (resolved.status === 'not_found') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: isEn
              ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending.`
              : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条。`,
            action: { type: 'none' },
          },
        }
      }
      const target = resolved.approval
      return {
        fastPath: 'approval_fastpath',
        parsed: {
          spokenReply: isEn
            ? `Rejected #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
            : `好的，已为你拒绝 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 32)}。`,
          action: {
            type: 'reject',
            hostId: target.hostId,
            agentId: target.agentId,
            code: target.code,
            slot: target.slot,
            optionIndex: computeDenyOptionIndex(target),
          },
        },
      }
    }

    const isExplicitApprove = APPROVE_INTENT_RE.test(text) || HOMOPHONE_APPROVE_WITH_SLOT_RE.test(text)
    const isNaturalApprove = NATURAL_APPROVE_UTTERANCE_RE.test(text) && !/[？?吗呢]/.test(text) && (approvals.length === 1 || Boolean(focusedApproval))
    if (isExplicitApprove || isNaturalApprove) {
      const resolved = resolveApprovalTarget(text, approvals, { focusedApproval, now })
      if (resolved.status === 'ambiguous') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: buildAmbiguousApprovalsReply(approvals, lang),
            action: { type: 'none', ambiguousApprovals: true },
          },
        }
      }
      if (resolved.status === 'not_found') {
        return {
          fastPath: 'approval_fastpath',
          parsed: {
            spokenReply: isEn
              ? `Could not find approval #${resolved.slot}. There are ${approvals.length} pending.`
              : `没有找到 ${resolved.slot} 号待审批，当前共有 ${approvals.length} 条。`,
            action: { type: 'none' },
          },
        }
      }
      const target = resolved.approval
      return {
        fastPath: 'approval_fastpath',
        parsed: {
          spokenReply: target.riskLevel === 'L2'
            ? (isEn
              ? `High-risk action #${target.slot} detected — triggering confirmation PIN.`
              : `检测到高危操作 ${target.slot} 号，正在启动语音确认码校验。`)
            : (isEn
              ? `Approved #${target.slot}: ${sanitizeTextForVoiceBriefing(target.title, 36)}.`
              : `好的，已放行 ${target.slot} 号：${sanitizeTextForVoiceBriefing(target.title, 32)}。`),
          action: {
            type: 'approve',
            hostId: target.hostId,
            agentId: target.agentId,
            code: target.code,
            slot: target.slot,
            optionIndex: 1,
          },
        },
      }
    }
  }

  // 3. Short unambiguous stop-task when target running task is clear
  if (runningTasks.length > 0 && compact.length <= 12 && BYOK_FAST_STOP_COMPACT_RE.test(compact)) {
    const target = runningTasks.find(t => t.agentId === ctx.activeSessionId)
      || (runningTasks.length === 1 ? runningTasks[0] : null)
    if (target) {
      return {
        fastPath: 'stop_task_fastpath',
        parsed: {
          spokenReply: isEn ? `Stopping task ${target.title}.` : `好的，正在停止任务 ${target.title}。`,
          action: {
            type: 'stop_session',
            hostId: target.hostId,
            agentId: target.agentId,
          },
        },
      }
    }
  }

  return null
}
