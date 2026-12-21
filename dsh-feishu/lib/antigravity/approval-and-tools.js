import { basename } from 'node:path'
import { cleanForChat, redactText } from '../redact.js'
import { inferWorkspaceFromPath } from './shared-utils.js'

export const SILENT_TOOLS = new Set([
  'task_boundary',
  'view_file',
  'read_file',
  'list_dir',
  'grep_search',
  'find_by_name',
  'manage_task',
  'read_resource',
  'read_url_content',
  'list_resources',
  'schedule',
])


export function buildPendingApprovalFromWaitingStep(
  activeLiveWaiting,
  {
    targetConvId = '',
    subagentRole = '',
    lastActivity = Date.now(),
    now = Date.now(),
    fallbackStepIndex = 0,
    settledApprovals = new Set(),
  } = {},
) {
  if (!activeLiveWaiting || !targetConvId) return null
  const reqInt = activeLiveWaiting?.step?.requestedInteraction || null
  const livePermSpec = reqInt?.permission
    || (reqInt?.interaction?.case === 'permission' ? reqInt.interaction.value : null)
  const liveFilePermSpec = reqInt?.filePermission
    || (reqInt?.interaction?.case === 'filePermission' ? reqInt.interaction.value : null)
  const liveRunCmdSpec = reqInt?.runCommand
    || (reqInt?.interaction?.case === 'runCommand' ? reqInt.interaction.value : null)
  const liveQuestionSpec = extractLiveWaitingQuestionSpec(activeLiveWaiting)
  const waitingStepIndex = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex
    ?? activeLiveWaiting?.stepIndex
    ?? activeLiveWaiting?.index
    ?? fallbackStepIndex
  const waitingTrajectoryId = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.trajectoryId
    || targetConvId
  const code = `AGY-${String(targetConvId).slice(0, 6).toUpperCase()}-${waitingStepIndex}`
  if (settledApprovals?.has?.(code)) return null

  const cleanSubRole = String(subagentRole || '').trim()
  const subMeta = cleanSubRole
    ? {
      targetConversationId: targetConvId,
      subagentConversationId: targetConvId,
      subagentRole: cleanSubRole,
    }
    : {}

  if (liveQuestionSpec?.questions?.length > 0) {
    const baseTitle = liveQuestionSpec.promptTitle || '请做出选择以继续'
    return {
      code,
      stepIndex: waitingStepIndex,
      waitingStepIndex,
      trajectoryId: waitingTrajectoryId,
      ...subMeta,
      harness: 'antigravity-ide',
      kind: 'question',
      toolName: 'ask_question',
      promptTitle: cleanSubRole ? `🤖 ${cleanSubRole} · ${baseTitle}` : baseTitle,
      subtitle: 'Waiting for user input.',
      commandLine: '',
      questions: liveQuestionSpec.questions,
      options: [],
      reason: redactText(
        liveQuestionSpec.questions
          .map((q, idx) => (liveQuestionSpec.questions.length > 1 ? `${idx + 1}. ${q.question}` : q.question))
          .join(' · '),
      ).slice(0, 600),
      createdAt: lastActivity || now,
      expiresAt: (lastActivity || now) + 10 * 60 * 1000,
    }
  }

  // Extract generic / browser upload / filePermission / runCommand / MCP / permission metadata cleanly
  const rawInteractionVal = reqInt?.interaction?.value || null
  const rawInteractionCase = String(reqInt?.interaction?.case || '').trim()
  const liveMcpSpec =
    reqInt?.mcp
    || reqInt?.mcpTool
    || reqInt?.callMcpTool
    || (/mcp/i.test(rawInteractionCase) ? rawInteractionVal : null)
  const mcpSpecTarget = liveMcpSpec
    ? (
      liveMcpSpec.serverName && liveMcpSpec.toolName
        ? `${liveMcpSpec.serverName}/${liveMcpSpec.toolName}`
        : String(liveMcpSpec.toolName || liveMcpSpec.target || liveMcpSpec.name || '').trim()
    )
    : ''
  const browserUploadSpec =
    activeLiveWaiting?.step?.browserFileUpload ||
    reqInt?.browserFileUpload ||
    reqInt?.confirmUpload ||
    null
  const browserTarget = browserUploadSpec
    ? [
        browserUploadSpec.fileName ? `File: ${browserUploadSpec.fileName}` : '',
        browserUploadSpec.targetUrl ? `To: ${browserUploadSpec.targetUrl}` : '',
      ].filter(Boolean).join(' ')
    : ''
  const targetCmd = redactText(
    String(
      livePermSpec?.resource?.target
      || liveRunCmdSpec?.proposedCommandLine
      || liveFilePermSpec?.absolutePathUri
      || mcpSpecTarget
      || browserTarget
      || rawInteractionVal?.url
      || rawInteractionVal?.target
      || rawInteractionVal?.filePath
      || rawInteractionVal?.file
      || '',
    ).trim(),
  )
  const permAction = String(
    livePermSpec?.resource?.action
    || (liveFilePermSpec ? 'file_permission' : '')
    || (liveRunCmdSpec ? 'run_command' : '')
    || (liveMcpSpec ? 'mcp' : '')
    || (browserUploadSpec ? 'browser_upload' : '')
    || rawInteractionCase
    || 'unsandboxed',
  ).trim()
  const looksLikeMcpTarget = Boolean(
    targetCmd
    && /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(targetCmd)
    && !targetCmd.includes('://')
    && !/\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|exe|bat|cmd|bin|app|dmg|pkg)$/i.test(targetCmd),
  )
  const isMcpLike = Boolean(
    liveMcpSpec
    || /mcp/i.test(permAction)
    || (looksLikeMcpTarget && !liveFilePermSpec && !liveRunCmdSpec && !browserUploadSpec),
  )
  const actDesc = String(
    livePermSpec?.actionDescription
    || browserUploadSpec?.promptTitle
    || rawInteractionVal?.actionDescription
    || rawInteractionVal?.title
    || (liveFilePermSpec
      ? 'file access'
      : browserUploadSpec
        ? 'browser upload'
        : isMcpLike
          ? 'MCP tool execution'
          : 'command execution'),
  ).trim()
  const lowerAct = actDesc
    ? (/^[A-Z]{2}/.test(actDesc) ? actDesc : actDesc.charAt(0).toLowerCase() + actDesc.slice(1))
    : 'command execution'
  const firstSub = (targetCmd.split(/\s*(?:&&|\|\||;|\n)\s*/)[0] || targetCmd).trim()
  const persistLabel = String(livePermSpec?.suggestedPersistPattern || firstSub || targetCmd).trim()
  const isBrowserLike = /browser|upload|url|navigate|click/i.test(`${permAction} ${actDesc} ${cleanSubRole}`)
  const hasPersistOption = Boolean(
    !isBrowserLike && (
      livePermSpec?.suggestedPersistPattern
      || livePermSpec?.persistSuggestionType
      || liveFilePermSpec
      || livePermSpec
      || liveMcpSpec
      || isMcpLike
      || permAction === 'unsandboxed'
      || permAction === 'run_command'
      || Boolean(targetCmd)
    ),
  )
  const options = hasPersistOption
    ? [
      { index: 1, label: 'Yes, allow this time' },
      { index: 2, label: persistLabel ? `Yes, and always allow '${persistLabel}' in this conversation` : 'Yes, and always allow in this conversation' },
      { index: 3, label: persistLabel ? `Yes, and always allow '${persistLabel}'` : 'Yes, and always allow' },
      { index: 4, label: 'No (tell the agent what to do instead)' },
    ]
    : [
      { index: 1, label: 'Yes, allow this time' },
      { index: 2, label: 'No (tell the agent what to do instead)' },
    ]

  const basePromptTitle = /^allow\b/i.test(actDesc) ? (actDesc.endsWith('?') ? actDesc : `${actDesc}?`) : `Allow ${lowerAct}?`
  const subPrefix = cleanSubRole ? `${isBrowserLike ? '🌐' : '🤖'} ${cleanSubRole} · ` : ''
  return {
    code,
    stepIndex: waitingStepIndex,
    waitingStepIndex,
    trajectoryId: waitingTrajectoryId,
    ...subMeta,
    permissionAction: permAction,
    permissionTarget: targetCmd,
    suggestedPersistPattern: livePermSpec?.suggestedPersistPattern || '',
    persistSuggestionType: livePermSpec?.persistSuggestionType || '',
    harness: 'antigravity-ide',
    toolName: livePermSpec?.resource?.action
      ? `permission (${livePermSpec.resource.action})`
      : liveFilePermSpec
        ? 'file_permission'
        : isMcpLike
          ? `mcp (${targetCmd || 'tool'})`
          : 'run_command (BypassSandbox)',
    promptTitle: `${subPrefix}${basePromptTitle}`,
    subtitle: redactText(
      String(
        livePermSpec?.reason
        || rawInteractionVal?.reason
        || (cleanSubRole ? `子智能体 ${cleanSubRole} 正在等待你的确认` : 'the auto-run safety check did not reach a decision'),
      ),
    ),
    commandLine: targetCmd || (cleanSubRole ? `${cleanSubRole} 请求执行确认` : '请求宿主机终端执行权限'),
    firstSubcommand: firstSub,
    options,
    reason: redactText(
      `${subPrefix}${actDesc ? `${actDesc}: ` : ''}${targetCmd || '请求执行权限确认'}`,
    ).slice(0, 2000),
    createdAt: lastActivity || now,
    expiresAt: (lastActivity || now) + 10 * 60 * 1000,
  }
}


export function parseAntigravityUserInput(content) {
  const raw = String(content ?? '')
  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i)
  let userText = reqMatch ? reqMatch[1].trim() : raw.trim()

  // Strip system tags if raw fallback was used
  userText = userText
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '')
    .trim()

  // Simplify @[path] mentions for cleaner mobile display while extracting workspace path
  let inferredWs = null
  const mentionMatch = userText.match(/@\[([^\]]+)\]/)
  if (mentionMatch) {
    inferredWs = inferWorkspaceFromPath(mentionMatch[1])
    userText = userText.replace(/@\[([^\]]+)\]/g, (_, p) => `@${basename(p)}`)
  }

  // Check Active Workspaces / Command Working Directory in metadata.
  // Deliberately ignore `Active Document:` because it reflects whichever unrelated editor tab
  // the user currently happens to have focused in the IDE and causes no-workspace ("无项目")
  // sessions to randomly jump folder labels on every turn.
  let boundWs = null
  const boundMatch = raw.match(/Command Working Directory:\s*([^\r\n]+)/i)
    || raw.match(/Active Workspaces:\s*\n-\s*([^\r\n]+)/i)
  if (boundMatch) {
    const candidate = inferWorkspaceFromPath(boundMatch[1].trim())
    if (candidate) {
      boundWs = candidate
      inferredWs = candidate
    }
  }

  return {
    userText: cleanForChat(redactText(userText), 4000),
    inferredWs,
    boundWs,
  }
}

export function parseArtifactMetadata(rawMeta) {
  if (!rawMeta) return null
  if (typeof rawMeta === 'object') return rawMeta
  if (typeof rawMeta === 'string') {
    const trimmed = rawMeta.trim()
    try {
      const first = JSON.parse(trimmed)
      if (typeof first === 'string') {
        try {
          return JSON.parse(first)
        } catch {
          return { Summary: first }
        }
      }
      return first
    } catch {
      const unquoted = trimmed.replace(/^"(.*)"$/s, '$1').replace(/\\"/g, '"').replace(/\\n/g, '\n')
      try {
        return JSON.parse(unquoted)
      } catch {
        return { Summary: unquoted }
      }
    }
  }
  return null
}

export function isBrainArtifactPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return false
  const cleaned = rawPath.replace(/^file:\/\//i, '').trim()
  if (!cleaned.includes('/.gemini/antigravity/brain/') && !cleaned.includes('/.gemini/antigravity-ide/brain/')) {
    return false
  }
  if (
    cleaned.includes('/scratch/')
    || cleaned.includes('/.system_generated/')
    || cleaned.includes('/.user_uploaded/')
    || cleaned.includes('/tempmediaStorage/')
  ) {
    return false
  }
  return /\.(md|markdown|html)$/i.test(cleaned) && !/\.metadata\.json$/i.test(cleaned)
}

export function buildArtifactDescriptor(filePath, rawMeta = null) {
  const cleanPath = String(filePath || '').replace(/^file:\/\//i, '').trim()
  if (!cleanPath) return null
  const name = basename(cleanPath)
  if (!name || name.startsWith('.') || /\.metadata\.json$/i.test(name)) return null
  const lower = name.toLowerCase()
  const meta = parseArtifactMetadata(rawMeta)
  const rawType = String(meta?.ArtifactType || meta?.artifactType || '').toLowerCase()
  const artifactType = rawType.includes('walkthrough') || lower === 'walkthrough.md' || lower.includes('walkthrough')
    ? 'walkthrough'
    : rawType.includes('plan') || lower === 'implementation_plan.md' || lower.includes('_plan.md') || lower.includes('plan')
      ? 'plan'
      : rawType.includes('task') || lower === 'task.md'
        ? 'task'
        : 'artifact'
  const title = artifactType === 'walkthrough'
    ? 'Walkthrough'
    : artifactType === 'plan'
      ? 'Implementation Plan'
      : artifactType === 'task'
        ? 'Task List'
        : '交付文档'
  const summary = String(meta?.Summary || meta?.summary || '').replace(/\s+/g, ' ').trim().slice(0, 320)
  const requestFeedback = Boolean(meta?.RequestFeedback ?? meta?.requestFeedback)
  const userFacing = meta?.UserFacing !== undefined
    ? Boolean(meta.UserFacing)
    : meta?.userFacing !== undefined
      ? Boolean(meta.userFacing)
      : true
  return {
    path: cleanPath,
    name,
    title,
    kind: artifactType,
    artifactType,
    summary,
    requestFeedback,
    userFacing,
  }
}

export function normalizeAntigravityQuestions(rawQuestions) {
  let list = rawQuestions
  if (typeof list === 'string') {
    const trimmed = list.trim()
    if (trimmed.startsWith('[')) {
      try {
        list = JSON.parse(trimmed)
      } catch {
        list = []
      }
    } else {
      list = []
    }
  }
  if (!Array.isArray(list)) return []
  const normalized = []
  for (let i = 0; i < list.length; i += 1) {
    const q = list[i]
    if (!q || typeof q !== 'object') continue
    const rawOpts = Array.isArray(q.options) ? q.options : Array.isArray(q.choices) ? q.choices : []
    const options = rawOpts
      .map((opt, oIdx) => {
        if (typeof opt === 'string') {
          const clean = opt.trim()
          return clean ? { label: clean, description: '' } : null
        }
        if (opt && typeof opt === 'object') {
          const label = String(opt.label || opt.text || opt.title || opt.value || `选项 ${oIdx + 1}`).trim()
          const description = String(opt.description || opt.subtitle || opt.detail || '').trim()
          return label ? { label, description } : null
        }
        return null
      })
      .filter(Boolean)
    const questionText = String(q.question || q.prompt || q.title || q.text || '').trim()
    if (!questionText && options.length === 0) continue
    normalized.push({
      id: String(q.id || `q_${i + 1}`),
      header: String(q.header || (list.length > 1 ? `问题 ${i + 1}` : '')).trim(),
      question: questionText || `请选择一项 (${i + 1})`,
      multiSelect: Boolean(q.is_multi_select ?? q.isMultiSelect ?? q.multiSelect ?? q.multi_select),
      options,
    })
  }
  return normalized
}

export function extractLiveWaitingQuestionSpec(waitingStep = null) {
  const step = waitingStep?.step || waitingStep
  if (!step || typeof step !== 'object') return null
  const reqInt = step.requestedInteraction || null
  const candidates = [
    reqInt?.askQuestion,
    reqInt?.askUserQuestion,
    reqInt?.userQuestion,
    reqInt?.question,
    reqInt?.multipleChoice,
    reqInt?.interaction?.value,
    step.askQuestion,
    step.userQuestion,
  ].filter(v => v && typeof v === 'object')
  for (const cand of candidates) {
    const qs = normalizeAntigravityQuestions(cand.questions || cand.items || (cand.question ? [cand] : null))
    if (qs.length > 0) {
      return {
        questions: qs,
        promptTitle: String(cand.title || cand.promptTitle || (qs.length === 1 ? qs[0].question : `请确认以下 ${qs.length} 个选项`)).trim(),
        rawCase: reqInt?.interaction?.case || Object.keys(reqInt || {}).find(k => /question|choice/i.test(k)) || 'askQuestion',
      }
    }
  }
  return null
}

/**
 * Parse tool_calls array from an Antigravity PLANNER_RESPONSE step.
 */
export function parseAntigravityToolCalls(rawToolCalls) {
  if (!Array.isArray(rawToolCalls)) {
    return { tools: [], inferredWs: null, approvalRequest: null, fileChanges: [], artifacts: [] }
  }
  const tools = []
  const fileChanges = []
  const artifacts = []
  let inferredWs = null
  let approvalRequest = null

  for (const tc of rawToolCalls) {
    if (!tc || typeof tc !== 'object') continue
    const name = String(tc.name || 'tool').trim()
    if (name === 'task_boundary') continue
    let args = tc.args ?? tc.arguments ?? {}
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        args = { raw: args }
      }
    }
    const unquote = val => {
      if (typeof val !== 'string') return val
      return val.replace(/^"(.*)"$/s, '$1').replace(/\\"/g, '"').replace(/\\n/g, '\n')
    }

    const pathArg = unquote(args.Path || args.TargetFile || args.Cwd || args.SearchPath || args.AbsolutePath || '')
    if (pathArg && !inferredWs) {
      inferredWs = inferWorkspaceFromPath(pathArg)
    }

    const isWriteOrEdit =
      name === 'edit_file'
      || name === 'write_file'
      || name === 'write_to_file'
      || name === 'replace_file_content'
      || name === 'multi_replace_file_content'

    const rawArtifactMeta = args.ArtifactMetadata ?? args.artifactMetadata ?? null
    let detectedArtifact = null
    if (isWriteOrEdit && (rawArtifactMeta || isBrainArtifactPath(pathArg))) {
      detectedArtifact = buildArtifactDescriptor(pathArg, rawArtifactMeta)
      if (detectedArtifact && detectedArtifact.userFacing !== false) {
        artifacts.push(detectedArtifact)
      }
    }

    if (isWriteOrEdit && pathArg && !pathArg.includes('/.gemini/antigravity')) {
      const targetStr = String(unquote(args.Target || args.TargetContent || '') || '')
      const replacementStr = String(unquote(args.Replacement || args.ReplacementContent || args.Content || args.CodeContent || '') || '')
      const removed = targetStr ? targetStr.split('\n').length : 0
      const added = replacementStr ? replacementStr.split('\n').length : 0
      fileChanges.push({
        path: pathArg,
        name: basename(pathArg),
        displayPath: pathArg.replace(/^\/Users\/[^/]+/, '~'),
        added: Math.max(1, added),
        removed,
      })
    }

    const cmdLine = unquote(args.CommandLine || '')
    const toolSummary = unquote(args.toolSummary || args.toolAction || '')
    const bypassRaw = args.BypassSandbox
    const bypassSandbox = bypassRaw === true || bypassRaw === 'true' || bypassRaw === '"true"'
    const isDaemonRaw = args.IsDaemon
    const isDaemon = isDaemonRaw === true || isDaemonRaw === 'true' || isDaemonRaw === '"true"'

    const isInvokeSubagent = name === 'invoke_subagent'
    const isSendSubagentMsg = name === 'send_message'
    const isManageSubagents = name === 'manage_subagents'
    const subRole = isInvokeSubagent ? String(unquote(args.Role || '') || '').trim() : ''
    const subType = isInvokeSubagent ? String(unquote(args.TypeName || 'subagent') || '').trim() : ''
    const subPrompt = isInvokeSubagent ? String(unquote(args.Prompt || '') || '').trim() : ''
    const subRecipient = isSendSubagentMsg ? String(unquote(args.Recipient || '') || '').trim() : ''
    const subMessage = isSendSubagentMsg ? String(unquote(args.Message || '') || '').trim() : ''
    const subManageAction = isManageSubagents ? String(unquote(args.Action || 'list') || '').trim() : ''

    const defaultToolSummary = isInvokeSubagent
      ? `🤖 子智能体: ${subRole || subType || 'Subagent'}${subRole && subType ? ` (${subType})` : ''}`
      : isSendSubagentMsg
        ? `💬 发送消息给子智能体 (${subRecipient.slice(0, 8) || 'subagent'})`
        : isManageSubagents
          ? `⚙️ 管理子智能体 (${subManageAction})`
          : detectedArtifact
            ? `${name === 'edit_file' || name.includes('replace') ? 'Updated' : 'Created'} ${detectedArtifact.title} (${detectedArtifact.name})`
            : isWriteOrEdit && pathArg
              ? `${name === 'edit_file' || name.includes('replace') ? 'Edited' : 'Wrote'} ${basename(pathArg)}`
              : (name === 'read_file' || name === 'view_file') && pathArg
                ? `Read ${basename(pathArg)}`
                : name

    const defaultCommandLine = isInvokeSubagent
      ? `${subRole ? `[子智能体角色] ${subRole}${subType ? ` (${subType})` : ''}\n` : ''}${subPrompt ? `[分配任务]\n${subPrompt.slice(0, 1600)}` : ''}`.trim()
      : isSendSubagentMsg
        ? subMessage.slice(0, 1600)
        : cmdLine
          ? cmdLine.slice(0, 2000)
          : detectedArtifact
            ? `${detectedArtifact.path}${detectedArtifact.summary ? `\n${detectedArtifact.summary}` : ''}`
            : pathArg || ''

    tools.push({
      name,
      id: String(tc.id || ''),
      summary: toolSummary || (cmdLine ? `执行: ${cmdLine.slice(0, 80)}` : defaultToolSummary),
      commandLine: defaultCommandLine,
      ...(pathArg ? { filePath: pathArg } : {}),
      ...(rawArtifactMeta ? { artifactMeta: parseArtifactMetadata(rawArtifactMeta) } : {}),
      ...(isInvokeSubagent ? { isSubagentTool: true, subagentRole: subRole || subType || 'Subagent', subagentType: subType } : {}),
      bypassSandbox,
      isDaemon,
    })

    if (name === 'run_command' && bypassSandbox) {
      const cleanSummary = toolSummary || 'command execution'
      const lowerSummary = cleanSummary.charAt(0).toLowerCase() + cleanSummary.slice(1)
      const firstSubcmd = (cmdLine.split(/\s*(?:&&|\|\||;|\n)\s*/)[0] || cmdLine).trim()
      approvalRequest = {
        toolName: 'run_command (BypassSandbox)',
        promptTitle: `Allow ${lowerSummary}?`,
        subtitle: 'the auto-run safety check did not reach a decision',
        commandLine: cmdLine || '请求宿主机终端执行权限',
        firstSubcommand: firstSubcmd,
        options: [
          { index: 1, label: 'Yes, allow this time' },
          { index: 2, label: `Yes, and always allow '${firstSubcmd}' in this conversation` },
          { index: 3, label: `Yes, and always allow '${firstSubcmd}'` },
          { index: 4, label: 'No (tell the agent what to do instead)' },
        ],
        reason: `${toolSummary ? `${toolSummary}: ` : ''}${cmdLine || '请求宿主机终端执行权限'}`.slice(0, 2000),
      }
    } else if (name === 'ask_question' || name === 'ask_user_question') {
      const parsedQuestions = normalizeAntigravityQuestions(
        args.questions ?? args.Questions ?? (args.question ? [args] : []),
      )
      const qCount = parsedQuestions.length
      const firstQ = parsedQuestions[0]?.question || ''
      approvalRequest = {
        kind: 'question',
        toolName: name,
        promptTitle:
          qCount > 1
            ? `请确认以下 ${qCount} 个选项`
            : firstQ || '请做出选择以继续',
        subtitle: 'Waiting for user input.',
        commandLine: '',
        ...(qCount > 0 ? { questions: parsedQuestions } : {}),
        options: [],
        reason:
          qCount > 0
            ? parsedQuestions.map((q, idx) => (qCount > 1 ? `${idx + 1}. ${q.question}` : q.question)).join(' · ').slice(0, 600)
            : '等待你在对话框中确认选项或回答澄清问题',
      }
    }
  }

  return { tools, inferredWs, approvalRequest, fileChanges, artifacts }
}


export function formatAntigravityQuestionReplyText(questions = [], answers = {}) {
  const qList = Array.isArray(questions) ? questions : []
  const ansObj = answers && typeof answers === 'object' ? answers : {}
  const lines = []
  if (qList.length > 0) {
    qList.forEach((q, idx) => {
      const qId = String(q?.id || `q_${idx + 1}`)
      const raw = ansObj[qId]
      const val = Array.isArray(raw) ? raw.filter(Boolean).join('、') : String(raw || '').trim()
      if (!val) return
      const label = String(q?.question || q?.header || `问题 ${idx + 1}`).trim()
      lines.push(qList.length > 1 ? `${idx + 1}. ${label}：${val}` : `${label}：${val}`)
    })
  }
  if (lines.length === 0) {
    Object.entries(ansObj).forEach(([k, v], idx) => {
      const val = Array.isArray(v) ? v.filter(Boolean).join('、') : String(v || '').trim()
      if (val) lines.push(`${idx + 1}. ${val}`)
    })
  }
  return lines.join('\n').trim()
}

