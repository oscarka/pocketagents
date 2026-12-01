import { execFile, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { access, mkdir, open, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fastScanBrainDirs, sendNativeKeystroke } from '../../dsh-turbo/index.js'
import { detectMacSystemProxyEnv, findOfficialAgyCliPath } from './antigravity-acp.js'
import { cleanForChat, redactText } from './redact.js'

const execFileAsync = promisify(execFile)
const sessionParseCache = new Map()
const localRevertCeilingByConvId = new Map()
const EPHEMERAL_REVERT_HUB_IDLE_MS = 60_000
let ephemeralRevertHub = null
let ephemeralRevertHubStarting = null
const UTF8_CHILD_ENV = {
  LANG: 'en_US.UTF-8',
  LC_ALL: 'en_US.UTF-8',
  LC_CTYPE: 'UTF-8',
}

function withUtf8Env(baseEnv = process.env) {
  return {
    ...(baseEnv && typeof baseEnv === 'object' ? baseEnv : {}),
    ...UTF8_CHILD_ENV,
  }
}

function isSafeAntigravityConvId(id) {
  const s = String(id ?? '').trim()
  return Boolean(s && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s) && !s.includes('..'))
}

function isTrustedAgyBinPath(binPath = '', home = homedir()) {
  const clean = String(binPath || '').trim()
  if (!clean || !clean.startsWith('/') || clean.includes('..')) return false
  const norm = resolve(clean)
  const normHome = resolve(home || homedir())
  const allowedPrefixes = [
    `${join(normHome, '.gemini')}/`,
    `${join(normHome, '.local', 'bin')}/`,
    `${join(normHome, 'Applications')}/`,
    '/Applications/',
    '/opt/homebrew/',
    '/usr/local/',
    '/usr/bin/',
  ]
  return allowedPrefixes.some(prefix => norm.startsWith(prefix))
}

async function copyTextToClipboardSafe(text, execImpl = execFileAsync) {
  const str = String(text ?? '')
  const env = withUtf8Env()
  if (execImpl !== execFileAsync) {
    try {
      await execImpl('pbcopy', [], { input: str, timeout: 3000, env })
    } catch {
      // ignore pbcopy failure in test environments
    }
    return
  }
  await new Promise(resolveCopy => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveCopy()
    }
    const timer = setTimeout(done, 3000)
    timer.unref?.()
    try {
      // Force UTF-8 locale so macOS LaunchAgent (which lacks LANG/LC_CTYPE) never runs pbcopy
      // in C/GB18030 fallback encoding (which turns "继续4a" into "缁х画4a").
      const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'], env })
      child.on('error', done)
      child.on('close', done)
      child.stdin.on('error', done)
      child.stdin.end(str, 'utf8')
    } catch {
      done()
    }
  })
}

function buildPendingApprovalFromWaitingStep(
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

  // Extract generic / browser upload / filePermission / runCommand / permission metadata cleanly
  const rawInteractionVal = reqInt?.interaction?.value || null
  const rawInteractionCase = String(reqInt?.interaction?.case || '').trim()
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
    || (browserUploadSpec ? 'browser_upload' : '')
    || rawInteractionCase
    || 'unsandboxed',
  ).trim()
  const actDesc = String(
    livePermSpec?.actionDescription
    || browserUploadSpec?.promptTitle
    || rawInteractionVal?.actionDescription
    || rawInteractionVal?.title
    || (liveFilePermSpec ? 'file access' : browserUploadSpec ? 'browser upload' : 'command execution'),
  ).trim()
  const lowerAct = actDesc ? actDesc.charAt(0).toLowerCase() + actDesc.slice(1) : 'command execution'
  const firstSub = (targetCmd.split(/\s*(?:&&|\|\||;|\n)\s*/)[0] || targetCmd).trim()
  const persistLabel = String(livePermSpec?.suggestedPersistPattern || firstSub || targetCmd).trim()
  const isBrowserLike = /browser|upload|url|navigate|click/i.test(`${permAction} ${actDesc} ${cleanSubRole}`)
  const hasPersistOption = Boolean(
    livePermSpec?.suggestedPersistPattern
    || livePermSpec?.persistSuggestionType
    || liveFilePermSpec
    || (!isBrowserLike && (permAction === 'unsandboxed' || permAction === 'run_command')),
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

export const AGY_IDE_PREFIX = 'agy-ide:'

const SILENT_TOOLS = new Set([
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

const SYSTEM_DIRS = new Set(['.gemini', 'Applications', 'Library', 'Desktop', 'Downloads', 'scratch', 'tmp'])

/**
 * Check if a session ID belongs to an Antigravity IDE conversation.
 */
export function isAntigravityIdeSessionId(id) {
  return String(id ?? '').startsWith(AGY_IDE_PREFIX)
}

/**
 * Strip `agy-ide:` prefix to get raw UUID conversation ID.
 */
export function toRawConversationId(id) {
  const s = String(id ?? '').trim()
  return s.startsWith(AGY_IDE_PREFIX) ? s.slice(AGY_IDE_PREFIX.length) : s
}

/**
 * Infer a human-readable workspace/project name and directory path from a file/folder path.
 * Preserves Antigravity's workspace-less Playground (`~/.gemini/antigravity/playground/<slug>`)
 * and Scratch (`~/.gemini/antigravity/scratch/...`) roots across POSIX & Windows, while ignoring
 * internal brain/config/app-bundle paths so they never pollute project names.
 */
export function inferWorkspaceFromPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null
  let cleaned = rawPath.replace(/^file:\/\//i, '').trim()
  if (/^\/[A-Za-z]:[/\\]/.test(cleaned)) {
    cleaned = cleaned.slice(1)
  }
  const norm = cleaned.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  const isPosixAbs = norm.startsWith('/')
  const isWinAbs = /^[A-Za-z]:\//.test(norm)
  if (!isPosixAbs && !isWinAbs) return null
  if (norm.includes('/Antigravity IDE.app/')) return null

  const playgroundMatch = /^(.*?\/\.gemini\/antigravity(?:-ide)?\/playground\/([^/]+))(?:\/|$)/i.exec(norm)
  if (playgroundMatch) {
    return { cwd: playgroundMatch[1], project: playgroundMatch[2] }
  }
  const scratchMatch = /^(.*?\/\.gemini\/antigravity(?:-ide)?\/scratch)(?:\/([^/]+))?(?:\/|$)/i.exec(norm)
  if (scratchMatch) {
    const sub = scratchMatch[2] || ''
    if (sub && !/\.[a-z0-9]{1,8}$/i.test(sub)) {
      return { cwd: `${scratchMatch[1]}/${sub}`, project: sub }
    }
    return { cwd: scratchMatch[1], project: 'scratch' }
  }
  if (norm.includes('/.gemini/')) return null

  const parts = norm.split('/').filter(Boolean)
  // Match /Users/<user>/<project>, /home/<user>/<project>, or C:/Users/<user>/<project>
  if ((parts[0] === 'Users' || parts[0] === 'home') && parts.length >= 3) {
    const userDir = parts[1]
    const topFolder = parts[2]
    if (!SYSTEM_DIRS.has(topFolder)) {
      const cwd = `/${parts[0]}/${userDir}/${topFolder}`
      return { cwd, project: topFolder }
    }
    if (topFolder === 'temp' && parts.length >= 3) {
      return { cwd: `/${parts[0]}/${userDir}/temp`, project: 'temp' }
    }
  } else if (/^[A-Za-z]:$/.test(parts[0] || '') && /^Users$/i.test(parts[1] || '') && parts.length >= 4) {
    const topFolder = parts[3]
    if (!SYSTEM_DIRS.has(topFolder)) {
      const cwd = `${parts[0]}/${parts[1]}/${parts[2]}/${topFolder}`
      return { cwd, project: topFolder }
    }
  }
  const dir = norm.endsWith('.docx') || norm.endsWith('.py') || norm.endsWith('.js') || norm.endsWith('.md') || norm.endsWith('.json') || norm.endsWith('.html')
    ? dirname(norm)
    : norm
  const proj = basename(dir)
  if (!proj || SYSTEM_DIRS.has(proj)) return null
  return { cwd: dir, project: proj }
}

/**
 * Extract clean user prompt and workspace metadata from an Antigravity USER_INPUT step.
 */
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

  // Check Active Workspaces / Command Working Directory / Active Document in metadata
  let boundWs = null
  const boundMatch = raw.match(/Command Working Directory:\s*([^\r\n]+)/i)
    || raw.match(/Active Workspaces:\s*\n-\s*([^\r\n]+)/i)
  if (boundMatch) {
    const candidate = inferWorkspaceFromPath(boundMatch[1].trim())
    if (candidate) {
      boundWs = candidate
      inferredWs = candidate
    }
  } else {
    const docMatch = raw.match(/Active Document:\s*([^\r\n(]+)/i)
    if (docMatch) {
      const candidate = inferWorkspaceFromPath(docMatch[1].trim())
      if (candidate) inferredWs = candidate
    }
  }

  return {
    userText: cleanForChat(redactText(userText), 4000),
    inferredWs,
    boundWs,
  }
}

function parseArtifactMetadata(rawMeta) {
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

function isBrainArtifactPath(rawPath) {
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

/**
 * When `transcript.jsonl` has `"truncated_fields": ["content"]` on `PLANNER_RESPONSE` steps,
 * hydrate the full untruncated `content` from `transcript_full.jsonl` in the same directory.
 */
async function loadTruncatedStepContents(compactPath, rawCompactText) {
  if (!compactPath || !compactPath.endsWith('transcript.jsonl')) return null
  if (!rawCompactText || !rawCompactText.includes('"truncated_fields"')) return null
  const fullPath = join(dirname(compactPath), 'transcript_full.jsonl')
  let fh = null
  try {
    const st = await stat(fullPath)
    if (!st.isFile() || st.size <= 0) return null
    const maxBytes = 8 * 1024 * 1024 // Read up to the last 8MB of transcript_full.jsonl
    const readLen = Math.min(st.size, maxBytes)
    const offset = Math.max(0, st.size - readLen)
    fh = await open(fullPath, 'r')
    const buf = Buffer.allocUnsafe(readLen)
    const { bytesRead } = await fh.read(buf, 0, readLen, offset)
    await fh.close()
    fh = null
    const text = buf.subarray(0, bytesRead).toString('utf8')
    const map = new Map()
    const rawLines = text.split('\n')
    // If we started mid-file, skip the first potentially partial line
    const startIdx = offset > 0 ? 1 : 0
    for (let i = startIdx; i < rawLines.length; i += 1) {
      const line = rawLines[i].trim()
      if (!line || !line.includes('"PLANNER_RESPONSE"')) continue
      try {
        const obj = JSON.parse(line)
        if (obj && obj.type === 'PLANNER_RESPONSE' && typeof obj.step_index === 'number') {
          const entry = {}
          if (typeof obj.content === 'string' && obj.content) entry.content = obj.content
          if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) entry.tool_calls = obj.tool_calls
          if (entry.content || entry.tool_calls) {
            map.set(obj.step_index, entry)
          }
        }
      } catch {
        // ignore partial/invalid line
      }
    }
    return map.size > 0 ? map : null
  } catch {
    if (fh) {
      try { await fh.close() } catch { }
    }
    return null
  }
}

const SUBAGENT_RUNNING_STALE_MS = 15 * 60_000

/**
 * Strict authoritative check for whether a child subagent trajectory is genuinely running right now.
 * Prevents false positives from idle browser tabs, completed/killed subagents, waiting-for-user popups,
 * or zombie/abandoned trajectories whose `lastModifiedTime` has been frozen for >= 15 minutes.
 */
export function isSubagentActivelyRunning(subSum, now = Date.now()) {
  if (!subSum || typeof subSum !== 'object') return false
  if (subSum.killed) return false
  if (subSum.status !== 'CASCADE_RUN_STATUS_RUNNING') return false
  const subWaitingSteps = Array.isArray(subSum.waitingSteps) ? subSum.waitingSteps : []
  if (subWaitingSteps.length > 0) return false
  const subModMs = parseSummaryModifiedMs(subSum)
  if (subModMs > 0 && now - subModMs >= SUBAGENT_RUNNING_STALE_MS) return false
  return true
}

/**
 * Parse a single Antigravity `transcript.jsonl` content string into a normalized session object.
 */
export function parseAntigravityTranscript(jsonlText, {
  conversationId,
  mtimeMs = Date.now(),
  customTitles = {},
  nativeTitle = '',
  nativeWorkspace = null,
  settledApprovals = new Set(),
  maxMessages = 40,
  now = Date.now(),
  liveStepCount = null,
  liveLastUserInputStepIndex = null,
  liveStatus = '',
  liveModel = '',
  liveLastModifiedMs = 0,
  hasLiveSummary = false,
  liveWaitingSteps = null,
  liveTrajectoryMeta = null,
  liveSummariesMap = null,
  blockedSubagents = [],
  runningSubagents = [],
  fullContentByStepIndex = null,
  diskArtifacts = [],
  localRevertStepCount = null,
} = {}) {
  const rawLines = String(jsonlText ?? '')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => {
      try {
        return JSON.parse(l)
      } catch {
        return null
      }
    })
    .filter(Boolean)

  if (rawLines.length === 0) return null

  // Antigravity's transcript.jsonl is append-only. When a user reverts ("撤回") to an earlier
  // step and continues, a new line with a smaller/equal `step_index` is appended at the end.
  // Roll back any superseded steps whose `step_index >= step.step_index`.
  const lines = []
  for (const step of rawLines) {
    if (typeof step.step_index === 'number') {
      while (
        lines.length > 0
        && typeof lines[lines.length - 1].step_index === 'number'
        && lines[lines.length - 1].step_index >= step.step_index
      ) {
        lines.pop()
      }
    }
    lines.push(step)
  }

  // When the user clicks "撤回" in Antigravity IDE and hasn't sent a replacement prompt yet,
  // `transcript.jsonl` on disk is not truncated yet, but LanguageServer's in-memory summary
  // immediately reflects the reverted `stepCount` and `lastUserInputStepIndex`.
  // Guard against stale summaries from another LanguageServer instance whose `lastModifiedTime`
  // is older than `transcript.jsonl` on disk.
  const isSummaryOlderThanDisk = liveLastModifiedMs > 0 && mtimeMs > 0 && mtimeMs - liveLastModifiedMs > 5000
  let revertedToEmpty = false
  if (typeof localRevertStepCount === 'number' && Number.isFinite(localRevertStepCount) && localRevertStepCount >= 0) {
    if (localRevertStepCount === 0) {
      lines.length = 0
      revertedToEmpty = true
    } else {
      while (
        lines.length > 0
        && typeof lines[lines.length - 1].step_index === 'number'
        && lines[lines.length - 1].step_index >= localRevertStepCount
      ) {
        lines.pop()
      }
    }
  } else if (liveStatus !== 'CASCADE_RUN_STATUS_RUNNING' && !isSummaryOlderThanDisk) {
    if (typeof liveStepCount === 'number' && Number.isFinite(liveStepCount) && liveStepCount >= 0) {
      if (liveStepCount === 0 && hasLiveSummary && liveLastModifiedMs > 0) {
        lines.length = 0
        revertedToEmpty = true
      } else if (liveStepCount > 0) {
        while (
          lines.length > 0
          && typeof lines[lines.length - 1].step_index === 'number'
          && lines[lines.length - 1].step_index >= liveStepCount
        ) {
          lines.pop()
        }
      }
    }
    if (typeof liveLastUserInputStepIndex === 'number' && Number.isFinite(liveLastUserInputStepIndex) && liveLastUserInputStepIndex >= 0) {
      const revertedUserIdx = lines.findIndex(
        s => s.type === 'USER_INPUT' && typeof s.step_index === 'number' && s.step_index > liveLastUserInputStepIndex,
      )
      if (revertedUserIdx > 0) {
        lines.length = revertedUserIdx
      }
    }
  }

  if (lines.length === 0 && !revertedToEmpty) return null

  const transcript = []
  let boundWs = nativeWorkspace || null
  let cwd = boundWs?.cwd || ''
  let project = boundWs?.project || 'Antigravity IDE'
  let checkpointTitle = ''
  let lastOutput = ''
  let lastConclusionText = ''
  let runningSummary = ''
  let lastActivity = mtimeMs
  let lastUserInputAt = 0
  let lastConclusionAt = 0
  let transcriptModel = ''
  let hasWorkflowFinishPrompt = false
  let hasFinishToolCall = false
  let pendingApproval = null
  let trailingError = null
  const pendingBackgroundTaskIds = new Set()
  const unassignedSubagentTools = []
  const subagentToolByConvId = new Map()
  const changedFilesMap = new Map()
  const artifactsMap = new Map()
  if (Array.isArray(diskArtifacts)) {
    for (const da of diskArtifacts) {
      if (da && da.path) artifactsMap.set(da.path, { ...da })
    }
  }

  let detectedParentConvId = ''
  const firstStep = lines[0] || {}
  if (firstStep.type === 'SYSTEM_MESSAGE' && typeof firstStep.content === 'string') {
    const senderUuidMatch = firstStep.content.match(/sender=([^\s\r\n>]+)/i)
    if (
      senderUuidMatch
      && senderUuidMatch[1]
      && senderUuidMatch[1] !== conversationId
      && !/^(?:user|system)$/i.test(senderUuidMatch[1])
    ) {
      detectedParentConvId = senderUuidMatch[1].trim()
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const step = lines[i]
    const stepType = String(step.type || '')
    const stepTime = step.created_at ? Date.parse(step.created_at) : 0
    if (Number.isFinite(stepTime) && stepTime > lastActivity) {
      lastActivity = stepTime
    }

    if (stepType === 'SYSTEM_MESSAGE' || (typeof step.content === 'string' && step.content.includes('<SYSTEM_MESSAGE>'))) {
      const sysContent = String(step.content || '')
      for (const m of sysContent.matchAll(/Task id "([^"]+)" finished/g)) {
        if (m[1]) pendingBackgroundTaskIds.delete(m[1].trim().replace(/[.,;]+$/, ''))
      }
      for (const m of sysContent.matchAll(/sender=([^\s\r\n>]+)/g)) {
        if (m[1]) {
          const senderId = m[1].trim().replace(/[.,;]+$/, '')
          pendingBackgroundTaskIds.delete(senderId)
          const subTool = subagentToolByConvId.get(senderId)
          if (subTool) {
            subTool.subagentStatus = 'done'
            subTool.summary = `🤖 子智能体已完成: ${subTool.subagentRole || senderId.slice(0, 8)} ✅`
            const contentMatch = sysContent.match(/sender=[^\s\r\n>]+\s+(?:[a-z_]+=[^\r\n]+\s+)*content=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/i)
            const replyPreview = contentMatch?.[1] ? cleanForChat(redactText(contentMatch[1].trim()), 1800) : ''
            const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
            subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ✅ 已完成并汇入当前对话 (${senderId.slice(0, 8)})${replyPreview ? `\n[子智能体汇报结果]\n${replyPreview}` : ''}`.trim()
          }
        }
      }
      if (stepType === 'SYSTEM_MESSAGE') continue
    }

    if (stepType === 'CHECKPOINT') {
      if (typeof step.user_objective === 'string' && step.user_objective.trim()) {
        checkpointTitle = step.user_objective.trim()
      } else if (typeof step.content === 'string') {
        const objMatch = step.content.match(/#\s*USER Objective:\s*\n+([^\r\n#]+)/i)
        if (objMatch && objMatch[1].trim()) {
          checkpointTitle = objMatch[1].trim()
        }
        if (!boundWs) {
          const wsCkptMatch = step.content.match(/\*\*Workspace\*\*:\s*`([^`]+)`/i)
            || step.content.match(/Workspace:\s*`?(\/Users\/[^\s`)\r\n]+)/i)
          if (wsCkptMatch) {
            const candidate = inferWorkspaceFromPath(wsCkptMatch[1].trim())
            if (candidate) {
              boundWs = candidate
              cwd = candidate.cwd
              project = candidate.project
            }
          }
        }
      }
      continue
    }

    if (stepType === 'USER_INPUT') {
      if (
        transcript.length === 0
        && typeof step.content === 'string'
        && /When you are done, call the finish tool with your result\.\s*(?:<\/USER_REQUEST>|$)/i.test(step.content)
      ) {
        hasWorkflowFinishPrompt = true
      }
      const { userText, inferredWs, boundWs: stepBoundWs } = parseAntigravityUserInput(step.content)
      if (stepBoundWs && !boundWs) {
        boundWs = stepBoundWs
        cwd = stepBoundWs.cwd
        project = stepBoundWs.project
      } else if (inferredWs && !boundWs) {
        cwd = inferredWs.cwd
        project = inferredWs.project
      }
      if (!userText) continue
      pendingApproval = null // Previous approval is resolved once user inputs
      pendingBackgroundTaskIds.clear()
      lastConclusionAt = 0
      lastConclusionText = ''
      lastOutput = ''
      trailingError = null
      lastUserInputAt = stepTime || lastActivity
      runningSummary = '💭 正在思考与分析...'
      transcript.push({
        index: transcript.length,
        role: 'user',
        text: userText,
        thinking: '',
        tools: [],
        toolCalls: [],
        time: stepTime || lastActivity,
        ...(typeof step.step_index === 'number' && Number.isFinite(step.step_index)
          ? { stepIndex: step.step_index }
          : {}),
      })
      continue
    }

    if (stepType === 'PLANNER_RESPONSE') {
      let fullStepContent = String(step.content ?? '')
      let fullStepToolCalls = step.tool_calls
      if (
        fullContentByStepIndex instanceof Map
        && typeof step.step_index === 'number'
        && fullContentByStepIndex.has(step.step_index)
      ) {
        const hydrated = fullContentByStepIndex.get(step.step_index)
        const candidateContent = typeof hydrated === 'string'
          ? hydrated
          : String(hydrated?.content || '')
        if (candidateContent.length > fullStepContent.length) {
          fullStepContent = candidateContent
        }
        if (
          hydrated && typeof hydrated === 'object' && Array.isArray(hydrated.tool_calls) && hydrated.tool_calls.length > 0
          && (
            (Array.isArray(step.truncated_fields) && step.truncated_fields.includes('tool_calls'))
            || !Array.isArray(fullStepToolCalls)
            || fullStepToolCalls.length === 0
          )
        ) {
          fullStepToolCalls = hydrated.tool_calls
        }
      }
      if (Array.isArray(step.media) && step.media.length > 0) {
        for (const m of step.media) {
          const uri = String(m?.uri || '').trim()
          const mime = String(m?.mime_type || '').trim().toLowerCase()
          if (!uri) continue
          const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(uri)
          if (isImg && !fullStepContent.includes(uri)) {
            const cleanUri = uri.replace(/^file:\/\//i, '')
            fullStepContent += `\n\n![${basename(cleanUri)}](${cleanUri})`
          }
        }
      }
      if (typeof step.model === 'string' && step.model.trim()) {
        transcriptModel = step.model.trim()
      }
      if (Array.isArray(fullStepToolCalls) && fullStepToolCalls.some(tc => String(tc?.name || '').trim() === 'finish')) {
        hasFinishToolCall = true
      }
      const rawContent = fullStepContent.trim()
      const rawThinking = String(step.thinking ?? '').trim()
      const { tools, inferredWs, approvalRequest, fileChanges, artifacts } = parseAntigravityToolCalls(fullStepToolCalls)
      for (const t of tools) {
        if (t && t.name === 'invoke_subagent') {
          unassignedSubagentTools.push(t)
        }
      }
      if (inferredWs && !boundWs && (!cwd || project === 'Antigravity IDE')) {
        cwd = inferredWs.cwd
        project = inferredWs.project
      }

      if (Array.isArray(fileChanges) && fileChanges.length > 0) {
        for (const fc of fileChanges) {
          const prev = changedFilesMap.get(fc.path)
          if (prev) {
            prev.added += fc.added
            prev.removed += fc.removed
          } else {
            changedFilesMap.set(fc.path, { ...fc })
          }
        }
      }

      if (Array.isArray(artifacts) && artifacts.length > 0) {
        for (let aIdx = 0; aIdx < artifacts.length; aIdx += 1) {
          const art = artifacts[aIdx]
          if (art && art.path) {
            const existing = artifactsMap.get(art.path)
            const merged = existing
              ? {
                ...existing,
                ...art,
                summary: art.summary || existing.summary || '',
              }
              : art
            artifacts[aIdx] = merged
            artifactsMap.set(art.path, { ...merged, updatedAt: stepTime || lastActivity })
          }
        }
      }

      // Filter silent read-only steps or pure thinking-only steps that have no user-facing content, unless it's the very last step
      const allSilent = tools.length > 0 && tools.every(t => SILENT_TOOLS.has(t.name))
      if ((allSilent || tools.length === 0) && !rawContent && (!artifacts || artifacts.length === 0) && i < lines.length - 1) {
        continue
      }
      if (!rawContent && !rawThinking && tools.length === 0) {
        continue
      }

      const asstText = cleanForChat(redactText(rawContent), 48000)
      const thinkingText = cleanForChat(redactText(rawThinking), 8000)
      if (asstText) {
        lastOutput = asstText.slice(0, 600)
        trailingError = null
      } else if (tools.length > 0) {
        lastOutput = tools.map(t => t.summary || t.name).join(' · ').slice(0, 400)
        trailingError = null
      }

      if (tools.length > 0) {
        lastConclusionAt = 0
        runningSummary = `🔧 正在执行: ${tools.map(t => t.summary || t.name).join(' · ')}`.slice(0, 240)
      } else if (asstText && step.status !== 'RUNNING') {
        if (pendingBackgroundTaskIds.size > 0) {
          lastConclusionAt = 0
          runningSummary = `⏳ 等待后台任务完成: ${asstText.replace(/\s+/g, ' ').slice(0, 120)}`
        } else {
          lastConclusionAt = stepTime || lastActivity
          lastConclusionText = asstText.slice(0, 600)
        }
      } else if (thinkingText) {
        lastConclusionAt = 0
        runningSummary = `💭 正在思考: ${thinkingText.replace(/\s+/g, ' ').slice(0, 120)}`
      }

      const activeLiveWaiting = hasLiveSummary
        ? (Array.isArray(liveWaitingSteps) && liveWaitingSteps.length > 0 ? liveWaitingSteps[0] : null)
        : null
      const livePermSpec = activeLiveWaiting?.step?.requestedInteraction?.permission
        || (activeLiveWaiting?.step?.requestedInteraction?.interaction?.case === 'permission'
          ? activeLiveWaiting.step.requestedInteraction.interaction.value
          : null)
      const liveQuestionSpec = extractLiveWaitingQuestionSpec(activeLiveWaiting)

      let effectiveApprovalRequest = approvalRequest
      if (
        effectiveApprovalRequest
        && (effectiveApprovalRequest.kind === 'question' || effectiveApprovalRequest.toolName === 'ask_question')
        && (!Array.isArray(effectiveApprovalRequest.questions) || effectiveApprovalRequest.questions.length === 0)
        && liveQuestionSpec?.questions?.length > 0
      ) {
        effectiveApprovalRequest = {
          ...effectiveApprovalRequest,
          kind: 'question',
          promptTitle: liveQuestionSpec.promptTitle || effectiveApprovalRequest.promptTitle,
          questions: liveQuestionSpec.questions,
          reason: liveQuestionSpec.questions.map((q, idx) => (liveQuestionSpec.questions.length > 1 ? `${idx + 1}. ${q.question}` : q.question)).join(' · ').slice(0, 600),
        }
      }
      if (!effectiveApprovalRequest && activeLiveWaiting && i === lines.length - 1) {
        if (liveQuestionSpec?.questions?.length > 0) {
          effectiveApprovalRequest = {
            kind: 'question',
            toolName: 'ask_question',
            promptTitle: liveQuestionSpec.promptTitle || '请做出选择以继续',
            subtitle: 'Waiting for user input.',
            commandLine: '',
            questions: liveQuestionSpec.questions,
            options: [],
            reason: liveQuestionSpec.questions.map((q, idx) => (liveQuestionSpec.questions.length > 1 ? `${idx + 1}. ${q.question}` : q.question)).join(' · ').slice(0, 600),
          }
        } else {
          const targetCmd = String(livePermSpec?.resource?.target || tools[0]?.commandLine || '').trim()
          const actDesc = String(livePermSpec?.actionDescription || tools[0]?.summary || 'command execution').trim()
          const lowerAct = actDesc ? actDesc.charAt(0).toLowerCase() + actDesc.slice(1) : 'command execution'
          const firstSub = (targetCmd.split(/\s*(?:&&|\|\||;|\n)\s*/)[0] || targetCmd).trim()
          const persistLabel = String(livePermSpec?.suggestedPersistPattern || firstSub || targetCmd).trim()
          effectiveApprovalRequest = {
            toolName: livePermSpec?.resource?.action ? `permission (${livePermSpec.resource.action})` : 'run_command (BypassSandbox)',
            promptTitle: `Allow ${lowerAct}?`,
            subtitle: String(livePermSpec?.reason || 'the auto-run safety check did not reach a decision'),
            commandLine: targetCmd || '请求宿主机终端执行权限',
            firstSubcommand: firstSub,
            options: [
              { index: 1, label: 'Yes, allow this time' },
              { index: 2, label: persistLabel ? `Yes, and always allow '${persistLabel}' in this conversation` : 'Yes, and always allow in this conversation' },
              { index: 3, label: persistLabel ? `Yes, and always allow '${persistLabel}'` : 'Yes, and always allow' },
              { index: 4, label: 'No (tell the agent what to do instead)' },
            ],
            reason: `${actDesc ? `${actDesc}: ` : ''}${targetCmd || '请求宿主机终端执行权限'}`.slice(0, 2000),
          }
        }
      }

      // When LanguageServer live trajectory summary is available (`hasLiveSummary === true`),
      // ONLY mark as waiting for approval when LanguageServer reports a step in `waitingSteps` (`CORTEX_STEP_STATUS_WAITING`).
      // Commands that were auto-approved on the computer ("Always allow") have `waitingSteps = []` and must NOT pop up on mobile.
      const isWaitingApproval = i === lines.length - 1
        && (hasLiveSummary ? Boolean(activeLiveWaiting && effectiveApprovalRequest) : Boolean(effectiveApprovalRequest))

      const toolDisplayLine = tools.length > 0
        ? tools
          .map(t => {
            const s = t.summary || t.name
            if (t.name === 'run_command' && !isWaitingApproval) {
              return `Ran ${s.charAt(0).toLowerCase() + s.slice(1)}`
            }
            return s
          })
          .join(' · ')
        : ''

      transcript.push({
        index: transcript.length,
        role: 'assistant',
        text: asstText || toolDisplayLine,
        isToolStepOnly: !asstText && tools.length > 0,
        waitingForInput: isWaitingApproval,
        thinking: thinkingText,
        tools,
        toolCalls: tools,
        artifacts: Array.isArray(artifacts) && artifacts.length > 0 ? artifacts : undefined,
        time: stepTime || lastActivity,
      })

      // Check if this step is currently waiting for user approval (no subsequent completion step yet)
      if (isWaitingApproval && effectiveApprovalRequest) {
        const code = `AGY-${String(conversationId).slice(0, 6).toUpperCase()}-${step.step_index ?? i}`
        const waitingStepIndex = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex
          ?? activeLiveWaiting?.stepIndex
          ?? ((typeof step.step_index === 'number' ? step.step_index : i) + 1)
        const waitingTrajectoryId = activeLiveWaiting?.step?.metadata?.sourceTrajectoryStepInfo?.trajectoryId
          || conversationId
        if (!settledApprovals.has(code) && now - lastActivity < 10 * 60 * 1000) {
          pendingApproval = {
            code,
            stepIndex: step.step_index ?? i,
            waitingStepIndex,
            trajectoryId: waitingTrajectoryId,
            permissionAction: livePermSpec?.resource?.action || 'unsandboxed',
            permissionTarget: livePermSpec?.resource?.target || effectiveApprovalRequest.commandLine || '',
            suggestedPersistPattern: livePermSpec?.suggestedPersistPattern || '',
            persistSuggestionType: livePermSpec?.persistSuggestionType || '',
            harness: 'antigravity-ide',
            ...(effectiveApprovalRequest.kind ? { kind: effectiveApprovalRequest.kind } : {}),
            ...(Array.isArray(effectiveApprovalRequest.questions) && effectiveApprovalRequest.questions.length > 0
              ? { questions: effectiveApprovalRequest.questions }
              : {}),
            toolName: effectiveApprovalRequest.toolName,
            promptTitle: effectiveApprovalRequest.promptTitle || '',
            subtitle: effectiveApprovalRequest.subtitle || '',
            commandLine: effectiveApprovalRequest.commandLine || '',
            firstSubcommand: effectiveApprovalRequest.firstSubcommand || '',
            options: effectiveApprovalRequest.options || [],
            reason: effectiveApprovalRequest.reason,
            createdAt: stepTime || lastActivity,
            expiresAt: (stepTime || lastActivity) + 10 * 60 * 1000,
          }
        }
      }
    } else if (stepType === 'RUN_COMMAND' || stepType === 'CODE_ACTION' || stepType === 'GENERIC') {
      pendingApproval = null
      lastConclusionAt = 0
      if (stepType === 'CODE_ACTION' && typeof step.content === 'string') {
        const createdMatch = step.content.match(/Created file file:\/\/(\/[^\s\r\n]+)/i)
          || step.content.match(/\bto:\s*(\/[^\s\r\n]+\.md)\b/i)
        if (createdMatch && createdMatch[1] && isBrainArtifactPath(createdMatch[1])) {
          const desc = buildArtifactDescriptor(createdMatch[1], null)
          if (desc) {
            const existing = artifactsMap.get(desc.path)
            const merged = existing ? { ...desc, ...existing } : desc
            artifactsMap.set(desc.path, { ...merged, updatedAt: stepTime || lastActivity })
            const prevAsst = transcript.at(-1)
            if (prevAsst && prevAsst.role === 'assistant') {
              const curArts = Array.isArray(prevAsst.artifacts) ? prevAsst.artifacts : []
              if (!curArts.some(a => a.path === merged.path)) {
                prevAsst.artifacts = [...curArts, merged]
              }
              prevAsst.isToolStepOnly = false
            }
          }
        }
      }
      if (typeof step.content === 'string') {
        const subCreatedMatch = step.content.match(/Created the following subagent:[\s\S]*?"conversationId":\s*"([^"]+)"/i)
        if (subCreatedMatch && subCreatedMatch[1]) {
          const subConvId = subCreatedMatch[1].trim()
          pendingBackgroundTaskIds.add(subConvId)
          const subTool = unassignedSubagentTools.shift()
          if (subTool) {
            subTool.subagentId = subConvId
            subTool.subagentStatus = 'running'
            subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)}`
            subTool.commandLine = `${String(subTool.commandLine || '').trim()}\n\n[子智能体状态] 🟢 正在后台执行 (${subConvId.slice(0, 8)})`.trim()
            subagentToolByConvId.set(subConvId, subTool)
          }
        }
        const bgMatch = step.content.match(/^(?:Created At:[^\r\n]+\r?\n)?Tool is running as a background task with task id:\s*([^\s\r\n"]+)/i)
        if (bgMatch && bgMatch[1]) {
          const prevAsst = transcript.at(-1)
          const isDaemonTask = Boolean(
            (prevAsst
              && prevAsst.role === 'assistant'
              && Array.isArray(prevAsst.tools)
              && prevAsst.tools.some(t => t.isDaemon))
            || step.content.includes('daemon.mjs'),
          )
          if (!isDaemonTask) {
            pendingBackgroundTaskIds.add(bgMatch[1].trim().replace(/[.,;]+$/, ''))
          }
        }
      }
      if (
        stepType === 'GENERIC' &&
        typeof step.content === 'string' &&
        (step.content.includes('There were sandbox errors') || step.content.includes('Operation not permitted'))
      ) {
        const prevMsg = transcript.at(-1)
        if (prevMsg && prevMsg.role === 'assistant' && Array.isArray(prevMsg.tools)) {
          for (const t of prevMsg.tools) {
            if (t.name === 'run_command' && !t.bypassSandbox && t.commandLine && !t.commandLine.includes('沙盒模式试探受限')) {
              t.commandLine = `${t.commandLine}\n# 🛡️ 沙盒模式试探受限 (Operation not permitted)，AI 随后会自动切换宿主机权限重试`
              t.command = t.commandLine
            }
          }
        }
      }
    } else if (stepType === 'ERROR_MESSAGE' || step.status === 'ERROR') {
      pendingApproval = null
      lastConclusionAt = 0
      const rawErr = cleanForChat(redactText(String(step.content || '').trim()), 400)
      const errText = rawErr || '执行流异常中断'
      if (trailingError && trailingError.text === errText) {
        trailingError.count += 1
        trailingError.time = stepTime || lastActivity
      } else {
        trailingError = {
          text: errText,
          count: 1,
          time: stepTime || lastActivity,
        }
      }
    }
  }

  if (trailingError) {
    const errBubbleText = trailingError.count > 1
      ? `⚠️ 执行中断（连续发生 ${trailingError.count} 次）：${trailingError.text}`
      : `⚠️ 执行中断：${trailingError.text}`
    transcript.push({
      index: transcript.length,
      role: 'assistant',
      text: errBubbleText,
      isErrorNotice: true,
      isToolStepOnly: false,
      waitingForInput: false,
      thinking: '',
      tools: [],
      toolCalls: [],
      time: trailingError.time || lastActivity,
    })
    lastOutput = errBubbleText.slice(0, 400)
  }

  // Fallback: if LanguageServer live summary explicitly reports a waiting step (`CORTEX_STEP_STATUS_WAITING`)
  // even after a GENERIC tool output line from a parallel tool call, surface the pending approval.
  if (hasLiveSummary && !pendingApproval && Array.isArray(liveWaitingSteps) && liveWaitingSteps.length > 0) {
    const activeLiveWaiting = liveWaitingSteps[liveWaitingSteps.length - 1]
    pendingApproval = buildPendingApprovalFromWaitingStep(activeLiveWaiting, {
      targetConvId: conversationId,
      lastActivity,
      now,
      fallbackStepIndex: lines.length,
      settledApprovals,
    })
  }

  if (transcript.length === 0 && !revertedToEmpty) return null

  const sessionId = `${AGY_IDE_PREFIX}${conversationId}`
  const firstUserMsg = transcript.find(m => m.role === 'user')?.text || ''
  const parentConversationId = String(
    liveTrajectoryMeta?.parentConversationId
    || (liveTrajectoryMeta?.rootConversationId && liveTrajectoryMeta.rootConversationId !== conversationId
      ? liveTrajectoryMeta.rootConversationId
      : '')
    || detectedParentConvId
    || '',
  ).trim()
  const isWorkflowWorker = Boolean(hasWorkflowFinishPrompt || hasFinishToolCall)
  const isSubagent = Boolean(
    parentConversationId
    || liveTrajectoryMeta?.subagentSpec
    || Number(liveTrajectoryMeta?.nestingDepth) > 0
    || (!firstUserMsg && firstStep?.type === 'SYSTEM_MESSAGE')
    || isWorkflowWorker,
  )

  const effectiveBlockedSubagents = []
  const seenBlockedSubIds = new Set()
  const pushBlockedSubagent = entry => {
    if (!entry?.convId || seenBlockedSubIds.has(entry.convId)) return
    seenBlockedSubIds.add(entry.convId)
    effectiveBlockedSubagents.push(entry)
  }
  if (Array.isArray(blockedSubagents)) {
    for (const item of blockedSubagents) pushBlockedSubagent(item)
  }

  const effectiveRunningSubagents = []
  const seenRunningSubIds = new Set()
  const pushRunningSubagent = entry => {
    if (!entry?.convId || seenRunningSubIds.has(entry.convId) || seenBlockedSubIds.has(entry.convId)) return
    if (!isSubagentActivelyRunning(entry.summary, now)) return
    seenRunningSubIds.add(entry.convId)
    effectiveRunningSubagents.push(entry)
  }
  if (Array.isArray(runningSubagents)) {
    for (const item of runningSubagents) pushRunningSubagent(item)
  }

  for (const [subConvId, subTool] of subagentToolByConvId.entries()) {
    const subLive = liveSummariesMap instanceof Map ? liveSummariesMap.get(subConvId) : null
    const subWaitingSteps = Array.isArray(subLive?.waitingSteps) ? subLive.waitingSteps : []
    const subIsWaiting = Boolean(
      subLive?.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' || subWaitingSteps.length > 0,
    )
    if (subIsWaiting) {
      subTool.subagentStatus = 'waiting'
      subTool.summary = `⏳ 子智能体等待授权: ${subTool.subagentRole || subConvId.slice(0, 8)}`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ⏳ 等待手机/桌面确认 (${subConvId.slice(0, 8)})`.trim()
      pushBlockedSubagent({
        convId: subConvId,
        role: subTool.subagentRole || subLive?.trajectoryMetadata?.subagentSpec?.role || subLive?.summary || 'Subagent',
        summary: subLive,
        waitingSteps: subWaitingSteps,
      })
      continue
    }
    if (isSubagentActivelyRunning(subLive, now)) {
      subTool.subagentStatus = 'running'
      const stepPart = subLive?.stepCount ? ` (已执行 ${subLive.stepCount} 步)` : ''
      subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)}${stepPart}`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] 🟢 正在后台执行 (${subConvId.slice(0, 8)})`.trim()
      pushRunningSubagent({
        convId: subConvId,
        role: subTool.subagentRole || subLive?.trajectoryMetadata?.subagentSpec?.role || subLive?.summary || 'Subagent',
        typeName: String(subLive?.trajectoryMetadata?.subagentSpec?.typeName || '').trim(),
        summary: subLive,
      })
      continue
    }
    if (subTool.subagentStatus !== 'running') continue
    const subFinished = Boolean(
      subLive?.status === 'CASCADE_RUN_STATUS_IDLE'
      || subLive?.killed
      || (!subLive && liveStatus === 'CASCADE_RUN_STATUS_IDLE')
      || (subLive?.status === 'CASCADE_RUN_STATUS_RUNNING' && !isSubagentActivelyRunning(subLive, now)),
    )
    if (subFinished) {
      pendingBackgroundTaskIds.delete(subConvId)
      subTool.subagentStatus = 'done'
      subTool.summary = `🤖 子智能体已完成: ${subTool.subagentRole || subConvId.slice(0, 8)} ✅`
      const baseCmd = String(subTool.commandLine || '').replace(/\n*\[子智能体状态\][^\n]*/g, '').trim()
      subTool.commandLine = `${baseCmd}\n\n[子智能体状态] ✅ 已完成 (${subConvId.slice(0, 8)})`.trim()
    } else if (subLive?.stepCount) {
      subTool.summary = `🟢 子智能体运行中: ${subTool.subagentRole || subConvId.slice(0, 8)} (已执行 ${subLive.stepCount} 步)`
    }
  }

  // Bubble blocked subagent approval popup up to the parent conversation so mobile PWA & lock-screen push receive it!
  if (!isSubagent && !pendingApproval && effectiveBlockedSubagents.length > 0) {
    for (let i = effectiveBlockedSubagents.length - 1; i >= 0; i -= 1) {
      const sub = effectiveBlockedSubagents[i]
      const subWaitingSteps = Array.isArray(sub?.waitingSteps) && sub.waitingSteps.length > 0
        ? sub.waitingSteps
        : (Array.isArray(sub?.summary?.waitingSteps) ? sub.summary.waitingSteps : [])
      const activeSubWaiting = subWaitingSteps[subWaitingSteps.length - 1] || null
      const subRole = String(
        sub?.role
        || subagentToolByConvId.get(sub.convId)?.subagentRole
        || sub?.summary?.trajectoryMetadata?.subagentSpec?.role
        || sub?.summary?.summary
        || 'Subagent',
      ).trim()
      const subModifiedMs = parseSummaryModifiedMs(sub?.summary) || lastActivity || now
      if (activeSubWaiting) {
        const bubbled = buildPendingApprovalFromWaitingStep(activeSubWaiting, {
          targetConvId: sub.convId,
          subagentRole: subRole,
          lastActivity: subModifiedMs,
          now,
          fallbackStepIndex: Number(sub?.summary?.stepCount) || 0,
          settledApprovals,
        })
        if (bubbled) {
          pendingApproval = bubbled
          break
        }
      } else if (sub?.summary?.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER') {
        const stepIdx = Number(sub?.summary?.stepCount) || 0
        const code = `AGY-${String(sub.convId).slice(0, 6).toUpperCase()}-${stepIdx}`
        if (!settledApprovals?.has?.(code)) {
          pendingApproval = {
            code,
            stepIndex: stepIdx,
            waitingStepIndex: stepIdx,
            trajectoryId: sub?.summary?.trajectoryId || sub.convId,
            targetConversationId: sub.convId,
            subagentConversationId: sub.convId,
            subagentRole: subRole,
            permissionAction: 'subagent_interaction',
            permissionTarget: subRole,
            harness: 'antigravity-ide',
            toolName: `subagent (${subRole})`,
            promptTitle: `🌐 ${subRole} · 需要你的授权确认`,
            subtitle: `子智能体 ${subRole} 正在等待你确认操作以继续执行`,
            commandLine: `${subRole} 等待授权确认`,
            firstSubcommand: subRole,
            options: [
              { index: 1, label: 'Yes, allow this time' },
              { index: 2, label: 'No (tell the agent what to do instead)' },
            ],
            reason: `子智能体 ${subRole} 正在等待授权确认`,
            createdAt: subModifiedMs,
            expiresAt: subModifiedMs + 10 * 60 * 1000,
          }
          break
        }
      }
    }
  }
  for (const msg of transcript) {
    if (msg.role === 'assistant' && msg.isToolStepOnly && Array.isArray(msg.tools) && msg.tools.some(t => t?.isSubagentTool)) {
      msg.text = msg.tools.map(t => t.summary || t.name).join(' · ')
    }
  }

  const cleanFirstLine = firstUserMsg
    .split('\n')[0]
    .replace(/^[#>*\-\s]+/, '')
    .slice(0, 42)
    .trim()

  const safeNativeTitle = nativeTitle && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(nativeTitle)
    ? nativeTitle
    : ''

  const title = extractCustomTitleValue(customTitles[sessionId])
    || extractCustomTitleValue(customTitles[conversationId])
    || safeNativeTitle
    || checkpointTitle
    || cleanFirstLine
    || `Antigravity 会话 ${String(conversationId).slice(0, 8)}`

  const changedFiles = [...changedFilesMap.values()].slice(-8)
  const artifacts = [...artifactsMap.values()].sort((a, b) => {
    const rank = k => (k === 'walkthrough' ? 0 : k === 'plan' ? 1 : k === 'task' ? 2 : 3)
    return rank(a.kind) - rank(b.kind)
  })

  // Merge consecutive non-waiting assistant steps within the same turn BEFORE slicing to `maxMessages`
  // so multi-step tool turns do not evict earlier user turns or artifact creation steps when sliced.
  const mergedTranscript = []
  for (const item of transcript) {
    const prev = mergedTranscript.at(-1)
    if (
      prev
      && prev.role === 'assistant'
      && item.role === 'assistant'
      && !prev.waitingForInput
      && !item.waitingForInput
      && !prev.isErrorNotice
      && !item.isErrorNotice
    ) {
      if (!prev._thoughtList) {
        prev._thoughtList = prev.thinking ? [String(prev.thinking).trim()] : []
        prev._textList = prev.text && !prev.isToolStepOnly ? [String(prev.text).trim()] : []
        prev._toolList = [...(Array.isArray(prev.tools) ? prev.tools : [])]
        prev._artifactMap = new Map(
          (Array.isArray(prev.artifacts) ? prev.artifacts : []).filter(a => a?.path).map(a => [a.path, a]),
        )
        prev._stepCount = prev.thinkingStepCount || (prev.thinking ? 1 : 0)
      }
      if (item.thinking && String(item.thinking).trim()) {
        prev._thoughtList.push(String(item.thinking).trim())
        prev._stepCount += item.thinkingStepCount || 1
      }
      if (item.text && !item.isToolStepOnly && String(item.text).trim()) {
        prev._textList.push(String(item.text).trim())
      }
      for (const t of (Array.isArray(item.tools) ? item.tools : [])) {
        if (t) prev._toolList.push(t)
      }
      for (const a of (Array.isArray(item.artifacts) ? item.artifacts : [])) {
        if (a?.path) prev._artifactMap.set(a.path, a)
      }
      prev.thinkingStepCount = prev._stepCount
      prev.thinking = prev._thoughtList.length <= 1
        ? (prev._thoughtList[0] || '')
        : prev._thoughtList
          .map((th, idx) => (th.startsWith('【思考') ? th : `【思考 ${idx + 1}】\n${th}`))
          .join('\n\n')
          .slice(-8000)
      const joinedText = prev._textList.join('\n\n')
      prev.tools = prev._toolList.slice(-24)
      prev.toolCalls = prev.tools
      prev.artifacts = prev._artifactMap.size > 0 ? [...prev._artifactMap.values()] : undefined
      prev.isToolStepOnly = !joinedText && prev.tools.length > 0 && (!prev.artifacts || prev.artifacts.length === 0)
      prev.text = joinedText || (prev.tools.map(t => t.summary || t.name).join(' · '))
      prev.time = item.time || prev.time
    } else {
      mergedTranscript.push({ ...item })
    }
  }
  for (const m of mergedTranscript) {
    delete m._thoughtList
    delete m._textList
    delete m._toolList
    delete m._artifactMap
    delete m._stepCount
    if (m.role === 'assistant' && Array.isArray(m.artifacts) && m.artifacts.length > 0) {
      const curText = String(m.text || '')
      const missingLinks = m.artifacts
        .filter(art => art?.path && !curText.includes(art.path))
        .map(art => `[${art.name}](file://${art.path})`)
      if (missingLinks.length > 0) {
        m.text = m.isToolStepOnly || !curText
          ? missingLinks.join('  ')
          : `${curText}\n\n${missingLinks.join('  ')}`
        m.isToolStepOnly = false
      }
    }
    m.index = mergedTranscript.indexOf(m)
  }

  const slicedTranscript = mergedTranscript.slice(-maxMessages)
  // Ensure that if the conversation has a Walkthrough artifact on disk, and none of the messages in
  // `slicedTranscript` currently carry it, we attach it to the latest assistant conclusion message so it's always clickable.
  const walkthroughArt = artifacts.find(a => a.kind === 'walkthrough')
  if (walkthroughArt && slicedTranscript.length > 0) {
    const alreadyInSlice = slicedTranscript.some(
      m =>
        (Array.isArray(m.artifacts) && m.artifacts.some(a => a.path === walkthroughArt.path))
        || String(m.text || '').includes(walkthroughArt.path),
    )
    if (!alreadyInSlice) {
      for (let idx = slicedTranscript.length - 1; idx >= 0; idx -= 1) {
        const msg = slicedTranscript[idx]
        if (msg.role === 'assistant' && !msg.waitingForInput) {
          msg.artifacts = [...(Array.isArray(msg.artifacts) ? msg.artifacts : []), walkthroughArt]
          break
        }
      }
    }
  }

  const activeSubagents = !isSubagent
    ? effectiveRunningSubagents.map(sub => {
      const subTool = subagentToolByConvId.get(sub.convId)
      const subRole = String(
        sub.role
        || subTool?.subagentRole
        || sub.summary?.trajectoryMetadata?.subagentSpec?.role
        || sub.summary?.summary
        || 'Subagent',
      ).trim()
      const typeName = String(
        sub.typeName
        || sub.summary?.trajectoryMetadata?.subagentSpec?.typeName
        || '',
      ).trim()
      return {
        id: sub.convId,
        role: subRole,
        ...(typeName ? { typeName } : {}),
        status: 'running',
        stepCount: Number(sub.summary?.stepCount) || 0,
      }
    })
    : []
  const hasRunningSubagent = !isSubagent && !pendingApproval && activeSubagents.length > 0

  const lastStep = lines.at(-1) || {}
  const lastStepType = String(lastStep.type || '')
  const lastStepTools = Array.isArray(lastStep.tool_calls) ? lastStep.tool_calls : []
  const hasActiveBackgroundTask = hasRunningSubagent || (pendingBackgroundTaskIds.size > 0 && (now - lastActivity < 15 * 60_000))
  const isLsRunning = liveStatus === 'CASCADE_RUN_STATUS_RUNNING'
  if (hasRunningSubagent && !isLsRunning) {
    const primarySub = activeSubagents[activeSubagents.length - 1]
    const isBrowserSub = /browser/i.test(`${primarySub?.typeName || ''} ${primarySub?.role || ''}`)
    const subIcon = isBrowserSub ? '🌐' : '🤖'
    if (activeSubagents.length === 1) {
      const stepPart = primarySub.stepCount > 0 ? ` (第 ${primarySub.stepCount} 步)` : ''
      runningSummary = `${subIcon} 子智能体「${primarySub.role}」正在后台执行${stepPart}...`
    } else {
      const names = activeSubagents.slice(0, 2).map(s => s.role).join('、')
      runningSummary = `${subIcon} ${activeSubagents.length} 个子智能体正在后台执行：${names}${activeSubagents.length > 2 ? ' 等' : ''}...`
    }
  }
  const isConcludedStep = !hasActiveBackgroundTask
    && !isLsRunning
    && lastStepType === 'PLANNER_RESPONSE'
    && lastStep.status !== 'RUNNING'
    && lastStepTools.length === 0
    && Boolean(String(lastStep.content || '').trim())
  const isErrorStep = lastStepType === 'ERROR_MESSAGE' || lastStep.status === 'ERROR' || Boolean(trailingError)
  const hasFinalConclusion = isConcludedStep
    || (!hasActiveBackgroundTask && !isLsRunning && !isErrorStep && lastConclusionAt > 0 && lastConclusionAt >= lastUserInputAt)
  const isMidTurn = !revertedToEmpty && (hasActiveBackgroundTask || isLsRunning || (!hasFinalConclusion && !isErrorStep))

  const isRecentlyActive = isLsRunning
    || hasActiveBackgroundTask
    || (isMidTurn && (now - lastActivity < 300_000) && liveStatus !== 'CASCADE_RUN_STATUS_IDLE')
    || (isErrorStep && (now - lastActivity < 15_000))

  const status = pendingApproval
    ? 'approval'
    : isRecentlyActive
      ? 'running'
      : 'idle'

  const hasConcludedCurrentTurn = !isRecentlyActive && hasFinalConclusion
  const turnState = pendingApproval
    ? 'approval'
    : status === 'running'
      ? 'running'
      : isErrorStep
        ? 'interrupted'
        : hasConcludedCurrentTurn
          ? 'conclusion'
          : 'idle'
  // Antigravity transcript.jsonl records `created_at` when PLANNER_RESPONSE *starts* generating
  // (often 20-60s earlier and truncated to whole seconds). When the turn has actually concluded,
  // use `Math.max(lastConclusionAt, lastActivity)` so `lastConclusionAt` reflects completion time.
  const effectiveLastConclusionAt = turnState === 'conclusion'
    ? Math.max(lastConclusionAt, lastActivity)
    : lastConclusionAt

  const statusLabel = pendingApproval
    ? '⏳ 待审批'
    : status === 'running'
      ? '🟢 运行中'
      : turnState === 'interrupted'
        ? '⚠️ 中断待继续'
        : turnState === 'conclusion'
          ? '🔵 已出结论'
          : '已完成'

  const lastStepIndex = typeof lastStep.step_index === 'number' ? lastStep.step_index : lines.length - 1
  const stateSource = (hasLiveSummary || hasRunningSubagent || effectiveBlockedSubagents.length > 0)
    ? 'ls-rpc'
    : (isConcludedStep || isErrorStep || Boolean(pendingApproval))
      ? 'jsonl-tail'
      : 'mtime-decay'
  const stateConfidence = stateSource === 'ls-rpc'
    ? 'high'
    : stateSource === 'jsonl-tail'
      ? 'medium'
      : 'low'
  const stateMeta = {
    source: stateSource,
    observedAt: now,
    confidence: stateConfidence,
  }
  const activeSubRev = activeSubagents.length > 0
    ? `:${activeSubagents.map(s => `${String(s.id).slice(0, 6)}-${s.stepCount}`).join(',')}`
    : ''
  const sessionRev = `${transcript.length}:${lastStepIndex}:${status}:${turnState}:${pendingApproval?.code || ''}${activeSubRev}`
  const resolvedModel = resolveAntigravityModelLabel(liveModel || transcriptModel)

  return {
    id: sessionId,
    rawId: conversationId,
    shortId: String(conversationId).slice(0, 8),
    harness: 'antigravity-ide',
    harnessLabel: 'Antigravity IDE',
    ...(isSubagent ? { isSubagent: true } : {}),
    ...(parentConversationId ? { parentConversationId } : {}),
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(activeSubagents.length > 0 ? { activeSubagents } : {}),
    controlMode: hasLiveSummary ? 'managed' : 'idle-resumable',
    capabilities: {
      canCreateSession: true,
      canPrompt: true,
      canSteer: true,
      canStop: true,
      canApprove: true,
    },
    title,
    status,
    turnState,
    isMidTurn,
    hasActiveBackgroundTask,
    statusLabel,
    lastStepIndex,
    sessionRev,
    stateMeta,
    project,
    cwd: cwd || process.cwd(),
    lastActivity,
    updatedAt: lastActivity,
    lastUserInputAt,
    lastConclusionAt: effectiveLastConclusionAt,
    lastInterruptedAt: isErrorStep ? lastActivity : 0,
    lastOutput: lastConclusionText || lastOutput || String(slicedTranscript.at(-1)?.text || '').slice(0, 400) || (revertedToEmpty ? '↩ 已撤回到对话起点，可重新输入指令' : ''),
    runningSummary: runningSummary || lastOutput,
    queuedSteers: [],
    changedFiles,
    artifacts,
    messageCount: mergedTranscript.length,
    hasLiveSummary: Boolean(hasLiveSummary),
    transcript: slicedTranscript,
    pendingApproval: pendingApproval
      ? {
        ...pendingApproval,
        agentId: sessionId,
        title,
        project,
        changedFiles,
        artifacts,
      }
      : null,
  }
}

const CONFIDENCE_RANK = { low: 1, medium: 2, high: 3 }
const highConfidenceSessionStates = new Map()

/**
 * 5-second hysteresis protection window:
 * Prevents low-confidence heuristics (`ps-heuristic` / `mtime-decay`) OR transient medium-confidence
 * `jsonl-tail` fallbacks (when `ls-rpc` briefly drops out while a session was running/waiting)
 * from overriding a recent high-confidence (`ls-rpc`) state observation within `windowMs` (default 5000ms).
 */
export function applyStateHysteresis(session, stateCache = highConfidenceSessionStates, now = Date.now(), windowMs = 5000) {
  if (!session || !session.id) return session
  const meta = session.stateMeta || { source: 'unknown', observedAt: now, confidence: 'low' }
  const curRank = CONFIDENCE_RANK[meta.confidence] || 1
  const prev = stateCache.get(session.id)

  if (curRank >= 3) {
    stateCache.set(session.id, {
      status: session.status,
      turnState: session.turnState,
      isMidTurn: Boolean(session.isMidTurn),
      hasActiveBackgroundTask: Boolean(session.hasActiveBackgroundTask),
      pinned: Boolean(session.pinned),
      statusLabel: session.statusLabel,
      pendingApproval: session.pendingApproval,
      stateMeta: { ...meta, observedAt: now },
      recordedAt: now,
    })
    if (stateCache.size > 200) {
      const oldest = stateCache.keys().next().value
      stateCache.delete(oldest)
    }
    return session
  }

  const prevWasActive = prev?.status === 'running' || prev?.status === 'approval'
  const shouldProtectMediumIdleDrop =
    curRank === 2 &&
    prevWasActive &&
    session.status === 'idle' &&
    !session.hasLiveSummary

  if (prev && (curRank === 1 || shouldProtectMediumIdleDrop) && now - prev.recordedAt <= windowMs) {
    const restoredApproval = prev.pendingApproval || null
    const restoredStatus = prev.status
    const restoredTurnState = prev.turnState
    const restoredSessionRev = `${session.transcript?.length || 0}:${session.lastStepIndex ?? -1}:${restoredStatus}:${restoredTurnState}:${restoredApproval?.code || ''}`
    return {
      ...session,
      status: restoredStatus,
      turnState: restoredTurnState,
      isMidTurn: prev.isMidTurn,
      hasActiveBackgroundTask: prev.hasActiveBackgroundTask,
      pinned: session.hasLiveSummary ? Boolean(session.pinned) : Boolean(session.pinned || prev.pinned),
      statusLabel: prev.statusLabel,
      pendingApproval: restoredApproval,
      sessionRev: restoredSessionRev,
      stateMeta: {
        ...prev.stateMeta,
        hysteresisProtected: true,
        ignoredLowConfidenceSource: meta.source,
      },
    }
  }

  return session
}

/**
 * Default brain directories used by Antigravity IDE:
 * 1. `~/.gemini/antigravity/brain` (Antigravity IDE v2.6.0+ post-Oct 28 migration)
 * 2. `~/.gemini/antigravity-ide/brain` (Antigravity IDE pre-Oct 28 historical sessions)
 */
export function getDefaultAntigravityBrainDirs(home = homedir()) {
  return [
    join(home, '.gemini', 'antigravity', 'brain'),
    join(home, '.gemini', 'antigravity-ide', 'brain'),
  ]
}

/**
 * Extract native Antigravity IDE conversation titles and bound workspaces from:
 * 1. `<agyRoot>/annotations/<convId>.pbtxt` (`title:"..."`)
 * 2. `<agyRoot>/agyhub_summaries_proto.pb` (contains convId, summary title, and `file:///Users/...` workspace URI)
 */
let cachedProtoMetaMap = null
let cachedProtoMetaAt = 0
let cachedProtoMetaKey = ''

function decodePbtxtQuotedString(raw = '') {
  const bytes = []
  const s = String(raw || '')
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const next = s[i + 1]
      if (/[0-7]/.test(next)) {
        const oct = s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] || next
        bytes.push(parseInt(oct, 8) & 0xff)
        i += oct.length
        continue
      }
      if (next === 'n') {
        bytes.push(0x0a)
        i += 1
        continue
      }
      if (next === 'r') {
        bytes.push(0x0d)
        i += 1
        continue
      }
      if (next === 't') {
        bytes.push(0x09)
        i += 1
        continue
      }
      if (next === '"' || next === '\\' || next === "'") {
        bytes.push(...Buffer.from(next, 'utf8'))
        i += 1
        continue
      }
    }
    bytes.push(...Buffer.from(s[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8').trim()
}

function encodePbtxtQuotedString(value = '') {
  return String(value || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
}

function extractCustomTitleValue(entry) {
  if (!entry) return ''
  if (typeof entry === 'string') return entry.trim()
  if (typeof entry === 'object' && typeof entry.title === 'string') return entry.title.trim()
  return ''
}

async function loadAntigravityMetadataForCandidates(brainDirs, candidates) {
  const now = Date.now()
  const agyRoots = [...new Set(brainDirs.filter(Boolean).map(d => dirname(resolve(d))))]
  const key = `${brainDirs.join('|')}:${candidates.map(c => c.convId).join(',')}`
  let protoBaseMap = null
  if (cachedProtoMetaMap && cachedProtoMetaKey === key && now - cachedProtoMetaAt < 3000) {
    protoBaseMap = cachedProtoMetaMap
  } else {
    protoBaseMap = new Map()
    for (const agyRoot of agyRoots) {
      try {
        const pbBuf = await readFile(join(agyRoot, 'agyhub_summaries_proto.pb'))
        const pbStr = pbBuf.toString('utf8')
        const fileUriNeedle = Buffer.from('file:///')
        for (const item of candidates) {
          const bufIdx = pbBuf.indexOf(item.convId)
          if (bufIdx === -1) continue
          const subBuf = pbBuf.subarray(bufIdx, Math.min(pbBuf.length, bufIdx + 650))
          const slice = pbStr.slice(pbStr.indexOf(item.convId), pbStr.indexOf(item.convId) + 600)
          const existing = protoBaseMap.get(item.convId) || { title: '', workspace: null }
          const uriRel = subBuf.indexOf(fileUriNeedle)
          if (uriRel > 0 && !existing.workspace) {
            const uriLen = subBuf[uriRel - 1]
            let extractedPath = ''
            if (uriLen >= 9 && uriLen < 180 && uriRel + uriLen <= subBuf.length) {
              extractedPath = subBuf.subarray(uriRel + 7, uriRel + uriLen).toString('utf8')
            } else {
              const wsMatch = slice.match(/file:\/\/(\/Users\/[^"\r\n\x00-\x1f]+|\/home\/[^"\r\n\x00-\x1f]+)/)
              if (wsMatch) extractedPath = wsMatch[1].replace(/B[\x20-\x7e].*$/, '')
            }
            if (extractedPath) {
              const ws = inferWorkspaceFromPath(extractedPath)
              if (ws) existing.workspace = ws
            }
          }
          const titleMatch = slice.match(/\n\$([^\x00-\x1f\r\n]{2,90})/)
          if (titleMatch && !existing.title) {
            const candTitle = titleMatch[1].trim()
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(candTitle)) {
              existing.title = candTitle
            }
          }
          protoBaseMap.set(item.convId, existing)
        }
      } catch {
        // summary proto optional
      }
    }
    cachedProtoMetaMap = protoBaseMap
    cachedProtoMetaAt = now
    cachedProtoMetaKey = key
  }

  const metaMap = new Map()
  for (const [cid, entry] of protoBaseMap.entries()) {
    metaMap.set(cid, { ...entry, pinned: false, hasPbtxt: false, hasPbtxtTitle: false })
  }

  for (const agyRoot of agyRoots) {
    for (const item of candidates) {
      try {
        const pbtxt = await readFile(join(agyRoot, 'annotations', `${item.convId}.pbtxt`), 'utf8')
        const existing = metaMap.get(item.convId) || { title: '', workspace: null, pinned: false, hasPbtxt: false, hasPbtxtTitle: false }
        existing.hasPbtxt = true
        existing.pinned = /\bpinned:\s*true\b/i.test(pbtxt)
        const m = pbtxt.match(/\btitle:\s*"((?:[^"\\]|\\.)*)"/)
        if (m && m[1].trim()) {
          const decoded = decodePbtxtQuotedString(m[1])
          if (decoded) {
            existing.title = decoded
            existing.hasPbtxtTitle = true
          }
        }
        metaMap.set(item.convId, existing)
      } catch {
        // annotation file optional
      }
    }
  }

  return metaMap
}

let cachedPinnedAnnIds = null
let cachedPinnedAnnAt = 0
let cachedPinnedAnnKey = ''

async function collectPinnedConvIdsFromAnnotations(brainDirs) {
  const now = Date.now()
  const agyRoots = [...new Set(brainDirs.filter(Boolean).map(d => dirname(resolve(d))))]
  const key = agyRoots.join('|')
  if (cachedPinnedAnnIds && cachedPinnedAnnKey === key && now - cachedPinnedAnnAt < 5000) {
    return cachedPinnedAnnIds
  }
  const pinnedIds = new Set()
  for (const agyRoot of agyRoots) {
    const annDir = join(agyRoot, 'annotations')
    let entries = []
    try {
      entries = await readdir(annDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.pbtxt')) continue
      try {
        const pbtxt = await readFile(join(annDir, ent.name), 'utf8')
        if (/\bpinned:\s*true\b/i.test(pbtxt)) {
          pinnedIds.add(ent.name.slice(0, -'.pbtxt'.length))
        }
      } catch {
        // ignore unreadable annotation
      }
    }
  }
  cachedPinnedAnnIds = pinnedIds
  cachedPinnedAnnAt = now
  cachedPinnedAnnKey = key
  return pinnedIds
}

/**
 * Inspect `<brainDir>/<convId>` for top-level Markdown artifacts (`walkthrough.md`, `implementation_plan.md`, `task.md`,
 * or any `*.md` accompanied by `*.md.metadata.json`).
 */
async function loadDiskArtifactsForConversation(transcriptPath) {
  try {
    const convDir = dirname(dirname(dirname(resolve(String(transcriptPath || '')))))
    const entries = await readdir(convDir)
    const entrySet = new Set(entries)
    const mdFiles = entries.filter(name => {
      if (!name.toLowerCase().endsWith('.md')) return false
      const lower = name.toLowerCase()
      return (
        lower === 'walkthrough.md'
        || lower === 'implementation_plan.md'
        || lower === 'task.md'
        || entrySet.has(`${name}.metadata.json`)
      )
    })
    if (mdFiles.length === 0) return []
    const out = []
    for (const mdName of mdFiles) {
      const fullPath = join(convDir, mdName)
      let meta = null
      if (entrySet.has(`${mdName}.metadata.json`)) {
        try {
          meta = JSON.parse(await readFile(join(convDir, `${mdName}.metadata.json`), 'utf8'))
        } catch {
          meta = null
        }
      }
      const desc = buildArtifactDescriptor(fullPath, meta)
      if (desc) {
        if (meta?.updatedAt) {
          const t = Date.parse(meta.updatedAt)
          if (Number.isFinite(t)) desc.updatedAt = t
        }
        out.push(desc)
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * Load Antigravity IDE sessions across configured brain directories.
 */
export async function loadAntigravityIdeSessions({
  brainDirs = getDefaultAntigravityBrainDirs(),
  dshHome = '',
  maxSessions = 20,
  maxMessages = 25,
  settledApprovals = new Set(),
  excludeConversationIds = new Set(),
  now = Date.now(),
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  readFileImpl = readFile,
  homeDir = homedir(),
} = {}) {
  let customTitles = {}
  if (dshHome) {
    try {
      customTitles = JSON.parse(await readFile(join(resolve(dshHome), 'session-titles.json'), 'utf8'))
    } catch {
      customTitles = {}
    }
  }

  const candidateFiles = []
  const seenConvIds = new Set()

  // Fast path: try Rust native sub-ms scanner first
  const rustScan = await fastScanBrainDirs(brainDirs)
  if (rustScan && Array.isArray(rustScan.items) && rustScan.items.length > 0) {
    for (const item of rustScan.items) {
      if (!item.convId || seenConvIds.has(item.convId) || excludeConversationIds.has(item.convId)) continue
      seenConvIds.add(item.convId)
      candidateFiles.push({
        convId: item.convId,
        path: item.path,
        mtimeMs: Number(item.mtimeMs) || 0,
        size: Number(item.size) || 0,
      })
    }
  } else {
    for (const brainDir of brainDirs) {
      if (!brainDir) continue
      let entries = []
      try {
        entries = await readdir(brainDir, { withFileTypes: true })
      } catch {
        continue
      }

      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const convId = entry.name
        if (convId.startsWith('.') || convId === 'tempmediaStorage') continue
        if (seenConvIds.has(convId) || excludeConversationIds.has(convId)) continue

        const logsDir = join(brainDir, convId, '.system_generated', 'logs')
        const compactPath = join(logsDir, 'transcript.jsonl')
        const fullPath = join(logsDir, 'transcript_full.jsonl')

        let chosenPath = ''
        let fileStat = null
        for (const candidate of [compactPath, fullPath]) {
          try {
            const st = await stat(candidate)
            if (st.isFile() && st.size > 20) {
              chosenPath = candidate
              fileStat = st
              break
            }
          } catch {
            // try next
          }
        }
        if (!chosenPath || !fileStat) continue

        seenConvIds.add(convId)
        candidateFiles.push({
          convId,
          path: chosenPath,
          mtimeMs: Math.round(fileStat.mtimeMs),
          size: fileStat.size,
        })
      }
    }
  }

  // Sort by mtime descending and scan candidates while filtering out subagent conversations
  candidateFiles.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const topCandidates = candidateFiles.slice(0, Math.max(maxSessions * 4, 60))
  const latestCandidateMtimeMs = topCandidates[0]?.mtimeMs || 0
  const [liveSummariesMap, annPinnedIds] = await Promise.all([
    loadLiveTrajectorySummaries({ minFreshAt: latestCandidateMtimeMs, execImpl, fetchImpl, readFileImpl, homeDir }),
    collectPinnedConvIdsFromAnnotations(brainDirs),
  ])
  // Promote older pinned conversations (from disk `.pbtxt` or live RPC) into `topCandidates`
  // so pinned sessions never vanish when they fall past the top-60 mtime cutoff.
  const prePromoteIds = new Set(topCandidates.map(c => c.convId))
  const pinnedOutsideTop = new Set(annPinnedIds)
  if (liveSummariesMap instanceof Map) {
    for (const [cid, sum] of liveSummariesMap.entries()) {
      if (sum?.annotations?.pinned) pinnedOutsideTop.add(cid)
    }
  }
  if (pinnedOutsideTop.size > 0) {
    const promotedPinned = []
    for (const cand of candidateFiles) {
      if (pinnedOutsideTop.has(cand.convId) && !prePromoteIds.has(cand.convId)) {
        prePromoteIds.add(cand.convId)
        promotedPinned.push(cand)
      }
    }
    if (promotedPinned.length > 0) {
      topCandidates.unshift(...promotedPinned)
    }
  }
  const nativeMetaMap = await loadAntigravityMetadataForCandidates(brainDirs, topCandidates)

  const settledKey = settledApprovals ? [...settledApprovals].join(',') : ''
  // Collect all live subagents currently blocked on a user approval popup OR actively running,
  // indexed by parent/root conversation ID.
  const blockedSubagentsByParent = new Map()
  const runningSubagentsByParent = new Map()
  if (liveSummariesMap instanceof Map) {
    for (const [subConvId, subSum] of liveSummariesMap.entries()) {
      if (!subSum || typeof subSum !== 'object') continue
      const subWaitingSteps = Array.isArray(subSum.waitingSteps) ? subSum.waitingSteps : []
      const isWaiting = subSum.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' || subWaitingSteps.length > 0
      const isRunning = !isWaiting && isSubagentActivelyRunning(subSum, now)
      if (!isWaiting && !isRunning) continue
      const subMeta = subSum.trajectoryMetadata || null
      const parentIds = new Set()
      const parentConvId = String(subMeta?.parentConversationId || subSum.parentConversationId || '').trim()
      const rootConvId = String(subMeta?.rootConversationId || subSum.rootConversationId || '').trim()
      if (parentConvId && parentConvId !== subConvId) {
        parentIds.add(parentConvId)
      }
      if (rootConvId && rootConvId !== subConvId) {
        parentIds.add(rootConvId)
      }
      if (parentIds.size === 0) continue
      const role = String(subMeta?.subagentSpec?.role || subSum.summary || 'Subagent').trim()
      const typeName = String(subMeta?.subagentSpec?.typeName || '').trim()
      if (isWaiting) {
        const entry = {
          convId: subConvId,
          role,
          typeName,
          summary: subSum,
          waitingSteps: subWaitingSteps,
        }
        for (const pid of parentIds) {
          const list = blockedSubagentsByParent.get(pid) || []
          list.push(entry)
          blockedSubagentsByParent.set(pid, list)
        }
      } else if (isRunning) {
        const entry = {
          convId: subConvId,
          role,
          typeName,
          summary: subSum,
        }
        for (const pid of parentIds) {
          const list = runningSubagentsByParent.get(pid) || []
          list.push(entry)
          runningSubagentsByParent.set(pid, list)
        }
      }
    }
  }

  // Ensure any parent conversation that currently has a blocked or actively running child subagent
  // is included in `topCandidates` even if the parent's own transcript mtime is older than the top-60 cutoff.
  const topCandidateIds = new Set(topCandidates.map(c => c.convId))
  const activeParentIds = new Set([...blockedSubagentsByParent.keys(), ...runningSubagentsByParent.keys()])
  if (activeParentIds.size > 0) {
    const promoted = []
    for (const cand of candidateFiles) {
      if (activeParentIds.has(cand.convId) && !topCandidateIds.has(cand.convId)) {
        topCandidateIds.add(cand.convId)
        promoted.push(cand)
      }
    }
    if (promoted.length > 0) {
      topCandidates.unshift(...promoted)
    }
  }

  const sessions = []
  for (const item of topCandidates) {
    if (sessions.length >= maxSessions * 2) break
    try {
      const nativeMeta = nativeMetaMap.get(item.convId)
      const liveSummary = liveSummariesMap.get(item.convId)
      const liveTrajMeta = liveSummary?.trajectoryMetadata || null
      const isLiveSubagent = Boolean(
        (liveTrajMeta?.parentConversationId && liveTrajMeta.parentConversationId !== item.convId)
        || (liveTrajMeta?.rootConversationId && liveTrajMeta.rootConversationId !== item.convId)
        || (liveSummary?.parentConversationId && liveSummary.parentConversationId !== item.convId)
        || (liveSummary?.rootConversationId && liveSummary.rootConversationId !== item.convId)
        || liveSummary?.isSubagent
        || liveTrajMeta?.subagentSpec
        || Number(liveTrajMeta?.nestingDepth) > 0,
      )
      if (isLiveSubagent) {
        continue
      }
      const hasLiveSummary = Boolean(liveSummary)
      const liveWaitingSteps = Array.isArray(liveSummary?.waitingSteps) ? liveSummary.waitingSteps : []
      const waitingKey = liveWaitingSteps.map(w => w?.stepIndex ?? '').join(',')
      const liveStepCount = liveSummary?.stepCount !== undefined ? Number(liveSummary.stepCount) : null
      const liveLastUserInputStepIndex = liveSummary?.lastUserInputStepIndex !== undefined
        ? Number(liveSummary.lastUserInputStepIndex)
        : null
      const liveStatus = String(liveSummary?.status || '')
      const liveModel = String(liveSummary?.planModel || '')
      const liveLastModifiedMs = parseSummaryModifiedMs(liveSummary)
      const liveAnnotationTitle = String(liveSummary?.annotations?.title || '').trim()
      const liveTitle = String(liveSummary?.summary || '').trim()
      const effectiveNativeTitle =
        liveAnnotationTitle
        || (nativeMeta?.hasPbtxtTitle ? nativeMeta.title : '')
        || liveTitle
        || nativeMeta?.title
        || ''
      const sessionId = `${AGY_IDE_PREFIX}${item.convId}`
      const prevKnownPinned = Boolean(
        sessionParseCache.get(item.convId)?.session?.pinned
        ?? highConfidenceSessionStates.get(sessionId)?.pinned
      )
      const effectivePinned = nativeMeta?.hasPbtxt
        ? Boolean(nativeMeta.pinned)
        : hasLiveSummary
          ? Boolean(liveSummary?.annotations?.pinned)
          : prevKnownPinned
      const blockedSubagents = blockedSubagentsByParent.get(item.convId) || []
      const blockedSubKey = blockedSubagents
        .map(s => `${s.convId}:${(s.waitingSteps || []).map(w => w?.stepIndex ?? '').join(',')}:${s.summary?.status || ''}`)
        .join('|')
      const runningSubagents = runningSubagentsByParent.get(item.convId) || []
      const runningSubKey = runningSubagents
        .map(s => `${s.convId}:${s.summary?.status || ''}:${s.summary?.stepCount ?? ''}:${parseSummaryModifiedMs(s.summary)}`)
        .join('|')
      const customTitle = extractCustomTitleValue(customTitles[sessionId]) || extractCustomTitleValue(customTitles[item.convId]) || ''
      let localRevertStepCount = null
      const localRevertEntry = localRevertCeilingByConvId.get(item.convId)
      if (localRevertEntry) {
        const transcriptAdvanced =
          (localRevertEntry.baselineMtimeMs > 0 && item.mtimeMs > localRevertEntry.baselineMtimeMs + 100)
          || (localRevertEntry.baselineSize > 0 && Number(item.size || 0) !== localRevertEntry.baselineSize)
        if (transcriptAdvanced) {
          localRevertCeilingByConvId.delete(item.convId)
        } else if (!hasLiveSummary || (liveLastModifiedMs > 0 && liveLastModifiedMs < localRevertEntry.revertedAt)) {
          localRevertStepCount = localRevertEntry.stepCount
        }
      }
      const cacheKey = `${item.convId}:${item.mtimeMs}:${item.size || 0}:${maxMessages}:${customTitle}:${effectiveNativeTitle}:${effectivePinned ? 1 : 0}:${settledKey}:${liveStepCount ?? ''}:${liveLastUserInputStepIndex ?? ''}:${liveStatus}:${liveModel}:${liveLastModifiedMs}:${hasLiveSummary ? 1 : 0}:${localRevertStepCount ?? ''}:${waitingKey}:${blockedSubKey}:${runningSubKey}`
      const cached = sessionParseCache.get(item.convId)
      if (cached && cached.cacheKey === cacheKey && cached.session) {
        if (cached.session.isSubagent) continue
        // Recompute dynamic running/idle status against current `now` while skipping disk read & JSONL parse
        const hasFreshRunningSub = runningSubagents.some(s => isSubagentActivelyRunning(s.summary, now))
        const hasBgTask = hasFreshRunningSub
          || (Boolean(cached.session.hasActiveBackgroundTask) && (now - cached.session.lastActivity <= 15 * 60_000))
        const isRecentlyActive = liveStatus === 'CASCADE_RUN_STATUS_RUNNING'
          || hasBgTask
          || (Boolean(cached.session.isMidTurn) && (now - cached.session.lastActivity <= 300_000) && liveStatus !== 'CASCADE_RUN_STATUS_IDLE')
        const status = cached.session.pendingApproval
          ? 'approval'
          : isRecentlyActive
            ? 'running'
            : 'idle'
        // If dynamic status transitioned (e.g. running -> idle after background task timeout),
        // fall through to re-parse so turnState & lastConclusionAt are accurately recomputed.
        if (status === cached.session.status) {
          const turnState = cached.session.pendingApproval
            ? 'approval'
            : status === 'running'
              ? 'running'
              : (cached.session.turnState || 'idle')
          const statusLabel = cached.session.pendingApproval
            ? '⏳ 待审批'
            : status === 'running'
              ? '🟢 运行中'
              : turnState === 'interrupted'
                ? '⚠️ 中断待继续'
                : turnState === 'conclusion'
                  ? '🔵 已出结论'
                  : '已完成'
          sessions.push({
            ...cached.session,
            pinned: effectivePinned,
            status,
            turnState,
            statusLabel,
          })
          continue
        }
      }

      const [rawText, diskArtifacts] = await Promise.all([
        readFile(item.path, 'utf8'),
        loadDiskArtifactsForConversation(item.path),
      ])
      const fullContentByStepIndex = await loadTruncatedStepContents(item.path, rawText)
      const parsed = parseAntigravityTranscript(rawText, {
        conversationId: item.convId,
        mtimeMs: item.mtimeMs,
        customTitles,
        nativeTitle: effectiveNativeTitle,
        nativeWorkspace: nativeMeta?.workspace || null,
        settledApprovals,
        maxMessages,
        now,
        liveStepCount,
        liveLastUserInputStepIndex,
        liveStatus,
        liveModel,
        liveLastModifiedMs,
        hasLiveSummary,
        liveWaitingSteps,
        liveTrajectoryMeta: liveTrajMeta,
        liveSummariesMap,
        blockedSubagents,
        runningSubagents,
        fullContentByStepIndex,
        diskArtifacts,
        localRevertStepCount,
      })
      if (parsed) {
        parsed.pinned = effectivePinned
        sessionParseCache.set(item.convId, { cacheKey, session: parsed })
        while (sessionParseCache.size > 45) {
          const oldestKey = sessionParseCache.keys().next().value
          if (!oldestKey) break
          sessionParseCache.delete(oldestKey)
        }
        if (!parsed.isSubagent) {
          sessions.push(parsed)
        }
      }
    } catch {
      // ignore unreadable transcript
    }
  }

  // If any session has a pendingApproval without live LanguageServer summary, check if the command is ALREADY approved and running on the computer
  const pendingSessions = sessions.filter(s => s.pendingApproval?.commandLine && !s.hasLiveSummary)
  if (pendingSessions.length > 0) {
    const psNorm = await getCachedRunningCommandsSnapshot()

    if (psNorm) {
      for (const s of pendingSessions) {
        const cmdNorm = String(s.pendingApproval.commandLine || '').replace(/\s+/g, ' ').trim()
        const subNorm = String(s.pendingApproval.firstSubcommand || '').replace(/\s+/g, ' ').trim()
        const needle = cmdNorm.slice(0, 42)
        const subNeedle = subNorm.slice(0, 42)
        const alreadyRunning = (needle.length >= 6 && psNorm.includes(needle))
          || (subNeedle.length >= 10 && psNorm.includes(subNeedle))

        if (alreadyRunning) {
          const prevHigh = highConfidenceSessionStates.get(s.id)
          if (prevHigh && now - prevHigh.recordedAt <= 5000 && prevHigh.pendingApproval) {
            // Protected by 5s high-confidence hysteresis window: do not let ps substring override recent ls-rpc waiting state
            continue
          }
          if (settledApprovals && typeof settledApprovals.add === 'function') {
            settledApprovals.add(s.pendingApproval.code)
          }
          s.pendingApproval = null
          s.status = 'running'
          s.turnState = 'running'
          s.statusLabel = '🟢 运行中'
          s.stateMeta = {
            source: 'ps-heuristic',
            observedAt: now,
            confidence: 'low',
          }
          s.sessionRev = `${s.transcript?.length || 0}:${s.lastStepIndex ?? -1}:${s.status}:${s.turnState}:`
          if (Array.isArray(s.transcript) && s.transcript.length > 0) {
            s.transcript[s.transcript.length - 1] = {
              ...s.transcript[s.transcript.length - 1],
              waitingForInput: false,
            }
          }
          sessionParseCache.delete(s.rawId)
        }
      }
    }
  }

  const stabilized = sessions.map(s => applyStateHysteresis(s, highConfidenceSessionStates, now, 12_000))
  stabilized.sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0))
  if (stabilized.length <= maxSessions) {
    return stabilized
  }
  const topSlice = stabilized.slice(0, maxSessions)
  const topIds = new Set(topSlice.map(s => s.id))
  const overflowImportant = stabilized
    .slice(maxSessions)
    .filter(s => (s.pinned || s.status === 'approval' || s.status === 'running') && !topIds.has(s.id))
  if (overflowImportant.length === 0) {
    return topSlice
  }
  const keptIdleCount = Math.max(0, maxSessions - overflowImportant.length)
  return [...overflowImportant, ...topSlice.slice(0, keptIdleCount)]
    .sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0))
}

let cachedPsNorm = ''
let cachedPsNormAt = 0

async function getCachedRunningCommandsSnapshot() {
  const now = Date.now()
  if (cachedPsNorm && now - cachedPsNormAt < 2500) {
    return cachedPsNorm
  }
  try {
    const { stdout } = await execFileAsync('ps', ['-ax', '-o', 'command='], { timeout: 1200 })
    cachedPsNorm = String(stdout || '')
      .split('\n')
      .filter(line => !line.includes('ps -ax -o command='))
      .map(line => line.replace(/\s+/g, ' ').trim())
      .join('\n')
    cachedPsNormAt = now
  } catch {
    cachedPsNorm = ''
  }
  return cachedPsNorm
}

let cachedLiveSummaries = new Map()
let cachedLiveSummariesAt = 0
const liveTrajectoryModelCache = new Map()

function parseSummaryModifiedMs(sum) {
  const candidates = [sum?.lastModifiedTime, sum?.trajectoryMetadata?.lastModifiedTime]
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Date.parse(raw)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
    if (raw && typeof raw === 'object' && raw.seconds != null) {
      const sec = Number(raw.seconds)
      const nanos = Number(raw.nanos) || 0
      if (Number.isFinite(sec) && sec > 0) {
        return sec * 1000 + Math.floor(nanos / 1e6)
      }
    }
  }
  return 0
}

function isSummaryActive(sum) {
  if (!sum || typeof sum !== 'object') return false
  return (
    sum.status === 'CASCADE_RUN_STATUS_RUNNING'
    || sum.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER'
    || (Array.isArray(sum.waitingSteps) && sum.waitingSteps.length > 0)
  )
}

/**
 * Deterministically rank two LanguageServer trajectory summary candidates for the same
 * conversation ID across multiple running `language_server` / `agy --hub` instances.
 * Returns > 0 when `a` is fresher/more authoritative than `b`, < 0 when `b` is better.
 */
export function compareTrajectoryCandidates(a, b) {
  const sumA = a?.sum || a
  const sumB = b?.sum || b
  const activeA = isSummaryActive(sumA)
  const activeB = isSummaryActive(sumB)
  const stepsA = Number.isFinite(Number(sumA?.stepCount)) ? Number(sumA.stepCount) : -1
  const stepsB = Number.isFinite(Number(sumB?.stepCount)) ? Number(sumB.stepCount) : -1
  const modMsA = parseSummaryModifiedMs(sumA)
  const modMsB = parseSummaryModifiedMs(sumB)

  if (activeA !== activeB) {
    if (activeA && (stepsA >= stepsB || modMsA >= modMsB)) return 1
    if (activeB && (stepsB >= stepsA || modMsB >= modMsA)) return -1
  }
  if (modMsA > 0 && modMsB > 0 && modMsA !== modMsB) {
    return modMsA - modMsB
  }
  if (stepsA !== stepsB) {
    return stepsA - stepsB
  }
  const userIdxA = Number.isFinite(Number(sumA?.lastUserInputStepIndex)) ? Number(sumA.lastUserInputStepIndex) : -1
  const userIdxB = Number.isFinite(Number(sumB?.lastUserInputStepIndex)) ? Number(sumB.lastUserInputStepIndex) : -1
  if (userIdxA !== userIdxB) {
    return userIdxA - userIdxB
  }
  if (activeA !== activeB) {
    return activeA ? 1 : -1
  }
  const waitA = Array.isArray(sumA?.waitingSteps) ? sumA.waitingSteps.length : 0
  const waitB = Array.isArray(sumB?.waitingSteps) ? sumB.waitingSteps.length : 0
  if (waitA !== waitB) {
    return waitA - waitB
  }
  const addrA = String(a?.hub?.address || '')
  const addrB = String(b?.hub?.address || '')
  return addrB.localeCompare(addrA)
}

async function fetchTrajectoryPlanModel(hub, cid, sum, fetchImpl) {
  const stepKey = String(sum.lastUserInputStepIndex ?? 0)
  const modelCacheKey = `${hub.address}:${cid}`
  const cachedModelEntry = liveTrajectoryModelCache.get(modelCacheKey)
  if (cachedModelEntry && cachedModelEntry.stepKey === stepKey && cachedModelEntry.planModel) {
    return cachedModelEntry.planModel
  }
  if (sum.lastUserInputStepIndex === undefined) return ''
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 800)
  timer.unref?.()
  try {
    const stepResp = await fetchImpl(
      `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': hub.csrfToken,
        },
        body: JSON.stringify({
          cascadeId: cid,
          stepOffset: Math.max(0, Number(sum.lastUserInputStepIndex) || 0),
        }),
        signal: controller.signal,
      },
    )
    if (!stepResp?.ok) return ''
    const stepData = await stepResp.json().catch(() => null)
    const steps = Array.isArray(stepData?.steps) ? stepData.steps : []
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const pm = steps[i]?.userInput?.userConfig?.plannerConfig?.planModel
        || steps[i]?.metadata?.generatorModel
      if (pm) {
        const foundModel = String(pm).trim()
        liveTrajectoryModelCache.set(modelCacheKey, { stepKey, planModel: foundModel })
        if (liveTrajectoryModelCache.size > 300) {
          const oldest = liveTrajectoryModelCache.keys().next().value
          liveTrajectoryModelCache.delete(oldest)
        }
        return foundModel
      }
    }
  } catch {
    // ignore step model lookup failure
  } finally {
    clearTimeout(timer)
  }
  return ''
}

async function loadLiveTrajectorySummaries({
  minFreshAt = 0,
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  readFileImpl = readFile,
  homeDir = homedir(),
} = {}) {
  const isDefaultRuntime =
    execImpl === execFileAsync &&
    fetchImpl === globalThis.fetch &&
    readFileImpl === readFile &&
    homeDir === homedir()
  const now = Date.now()
  const hasWaitingInCache = Boolean(
    cachedLiveSummaries &&
    [...cachedLiveSummaries.values()].some(
      s =>
        s?.status === 'CASCADE_RUN_STATUS_RUNNING' ||
        s?.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' ||
        (Array.isArray(s?.waitingSteps) && s.waitingSteps.length > 0),
    ),
  )
  const ttlMs = hasWaitingInCache ? 350 : cachedLiveSummariesAt >= minFreshAt ? 2500 : 150
  if (isDefaultRuntime && now - cachedLiveSummariesAt < ttlMs) {
    return cachedLiveSummaries
  }
  if (isDefaultRuntime) {
    cachedLiveSummariesAt = now
  }
  const map = new Map()
  if (typeof fetchImpl !== 'function') return map
  try {
    const hubs = await discoverAntigravityHubInstances({ execImpl, readFileImpl, homeDir })
    const bestByCid = new Map()
    let succeededHubCount = 0
    await Promise.all(
      hubs.map(async hub => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 1400)
        timer.unref?.()
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({}),
              signal: controller.signal,
            },
          )
          if (!resp.ok) return
          const data = await resp.json().catch(() => null)
          const summaries = data?.trajectorySummaries
          if (!summaries || typeof summaries !== 'object') return
          succeededHubCount += 1
          for (const [cid, sum] of Object.entries(summaries)) {
            if (!cid || !sum || typeof sum !== 'object') continue
            const candidate = { hub, sum }
            const existing = bestByCid.get(cid)
            if (!existing || compareTrajectoryCandidates(candidate, existing) > 0) {
              bestByCid.set(cid, candidate)
            }
          }
        } catch {
          // ignore unreachable hub port
        } finally {
          clearTimeout(timer)
        }
      }),
    )

    if (isDefaultRuntime && hubs.length > 0 && succeededHubCount === 0) {
      // Every cached hub failed (e.g. IDE restarted and rotated hub port / CSRF token):
      // bust discovery cache immediately so the next poll re-discovers fresh credentials.
      cachedRawHubInstances = null
      cachedRawHubInstancesAt = 0
    }

    const modelLookups = []
    for (const [cid, { hub, sum }] of bestByCid.entries()) {
      map.set(cid, sum)
      if (sum.lastUserInputStepIndex !== undefined) {
        modelLookups.push(
          fetchTrajectoryPlanModel(hub, cid, sum, fetchImpl).then(foundModel => {
            if (foundModel) sum.planModel = foundModel
          }),
        )
      }
    }
    if (modelLookups.length > 0) {
      await Promise.all(modelLookups)
    }
  } catch {
    // ignore discovery error
  }
  if (isDefaultRuntime) {
    cachedLiveSummaries = map
  }
  return map
}

let cachedRawHubInstances = null
let cachedRawHubInstancesAt = 0

/**
 * Read Antigravity IDE v2.8.0+ hub daemon metadata (`~/.gemini/<appDataDir>/daemon/hub_<PORT>.json`),
 * which stores `{ pid, httpPort, httpsPort, lsVersion, csrfToken }` instead of exposing `--csrf_token` in argv.
 * Strictly validates that `meta.pid` (when present) matches the live process PID from `ps` so stale
 * `hub_*.json` files from prior IDE launches are never trusted.
 */
async function readHubDaemonMetadata({
  port,
  appDataDir = 'antigravity',
  expectedPid = 0,
  readFileImpl = readFile,
  homeDir = homedir(),
} = {}) {
  const numPort = Number(port)
  if (!Number.isInteger(numPort) || numPort <= 0 || typeof readFileImpl !== 'function') return null
  const cleanDir = /^[A-Za-z0-9._-]+$/.test(String(appDataDir || ''))
    ? String(appDataDir)
    : 'antigravity'
  const candidateDirs = [...new Set([cleanDir, 'antigravity', 'antigravity-ide'])]
  for (const dir of candidateDirs) {
    const metaPath = join(homeDir, '.gemini', dir, 'daemon', `hub_${numPort}.json`)
    try {
      const raw = await readFileImpl(metaPath, 'utf8')
      const meta = JSON.parse(String(raw || ''))
      const csrfToken = String(meta?.csrfToken || '').trim()
      if (!csrfToken) continue
      const metaPid = Number(meta?.pid)
      if (metaPid > 0 && Number(expectedPid) > 0 && metaPid !== Number(expectedPid)) {
        continue
      }
      return {
        csrfToken,
        httpPort: Number(meta?.httpPort) || numPort,
        httpsPort: Number(meta?.httpsPort) || 0,
        lsVersion: String(meta?.lsVersion || ''),
      }
    } catch {
      // try next candidate daemon directory
    }
  }
  return null
}

/**
 * Discover running Antigravity IDE LanguageServer (`agy --hub --hub-port=<PORT>` with inline
 * `--csrf_token=<TOKEN>` or v2.8.0+ `~/.gemini/<appDataDir>/daemon/hub_<PORT>.json` metadata,
 * as well as standalone `Antigravity.app` `language_server --csrf_token <TOKEN>`) instances.
 * Prioritizes the instance whose `--add-dir` matches `preferredCwd`.
 */
export async function discoverAntigravityHubInstances({
  execImpl = execFileAsync,
  preferredCwd = '',
  readFileImpl = readFile,
  homeDir = homedir(),
} = {}) {
  const instances = []
  const seenAddresses = new Set()

  const addInstance = ({ address, port, csrfToken, addDir = '', addDirs = [], binPath = '', kind = 'agy-hub' }) => {
    const rawAddr = String(address || (port ? `127.0.0.1:${port}` : '')).trim()
    const normAddr = rawAddr.replace(/^localhost:/i, '127.0.0.1:')
    const token = String(csrfToken || '').trim()
    if (!normAddr || !token || seenAddresses.has(normAddr)) return
    if (ephemeralRevertHub?.address && normAddr === ephemeralRevertHub.address) return
    seenAddresses.add(normAddr)
    const cleanDirs = [...new Set([...(Array.isArray(addDirs) ? addDirs : []), addDir].map(d => String(d || '').trim()).filter(Boolean))]
    instances.push({
      address: normAddr,
      port: Number(port) || Number(normAddr.split(':')[1]) || 0,
      csrfToken: token,
      addDir: cleanDirs[0] || '',
      addDirs: cleanDirs,
      binPath: String(binPath || '').trim(),
      kind,
    })
  }

  const isDefaultExec = execImpl === execFileAsync
  const isDefaultDiscovery = isDefaultExec && readFileImpl === readFile && homeDir === homedir()
  const now = Date.now()
  if (isDefaultDiscovery && cachedRawHubInstances && cachedRawHubInstances.length > 0 && now - cachedRawHubInstancesAt < 10_000) {
    for (const inst of cachedRawHubInstances) addInstance(inst)
  } else if (typeof execImpl === 'function') {
    try {
      const psArgs = typeof process.getuid === 'function'
        ? ['-u', String(process.getuid()), '-o', 'pid=,command=']
        : ['-ax', '-o', 'pid=,command=']
      const { stdout } = await execImpl('ps', psArgs, { timeout: 2500 })
      const standalonePids = []
      for (const rawLine of String(stdout || '').split('\n')) {
        const line = rawLine.trim()
        if (!line) continue
        const pidMatch = line.match(/^(\d+)\s+(.*)$/)
        const pid = pidMatch ? pidMatch[1] : '0'
        const cmdLine = pidMatch ? pidMatch[2] : line

        // Never treat our own on-demand ephemeral revert hub as a persistent IDE hub,
        // so Antigravity 2.0 ACP hosts never flip `hasLiveRpc` or hijack prompt routing.
        if (ephemeralRevertHub?.pid && Number(pid) === ephemeralRevertHub.pid) {
          continue
        }

        if (cmdLine.includes('--hub') && cmdLine.includes('--hub-port=')) {
          const portMatch = cmdLine.match(/--hub-port=(\d+)/)
          const csrfMatch = cmdLine.match(/--csrf_token=([^\s]+)/)
          const appDataMatch = cmdLine.match(/--app_data_dir=([^\s]+)/)
          const dirs = [...cmdLine.matchAll(/--add-dir=([^\s]+)/g)].map(m => m[1])
          const binMatch = cmdLine.match(/^(\S+\/agy)\b/)
          const candidateBin = binMatch ? binMatch[1] : ''
          if (portMatch) {
            const rawPort = Number(portMatch[1])
            let resolvedPort = rawPort
            let resolvedToken = csrfMatch ? csrfMatch[1] : ''
            if (!resolvedToken) {
              const meta = await readHubDaemonMetadata({
                port: rawPort,
                appDataDir: appDataMatch ? appDataMatch[1] : 'antigravity',
                expectedPid: Number(pid),
                readFileImpl,
                homeDir,
              })
              if (meta?.csrfToken) {
                resolvedToken = meta.csrfToken
                resolvedPort = meta.httpPort || rawPort
              }
            }
            if (resolvedToken && resolvedPort > 0) {
              addInstance({
                address: `127.0.0.1:${resolvedPort}`,
                port: resolvedPort,
                csrfToken: resolvedToken,
                addDir: dirs[0] || '',
                addDirs: dirs,
                binPath: isTrustedAgyBinPath(candidateBin, homeDir) ? candidateBin : '',
                kind: 'agy-hub',
              })
            }
          }
          continue
        }

        if (cmdLine.includes('language_server') && cmdLine.includes('--csrf_token') && pid) {
          const csrfMatch = cmdLine.match(/--csrf_token[= ]([^\s]+)/)
          const binMatch = cmdLine.match(/^(\S+\/language_server[^\s]*)/)
          if (csrfMatch) {
            standalonePids.push({
              pid,
              csrfToken: csrfMatch[1],
              binPath: binMatch ? binMatch[1] : '',
            })
          }
        }
      }

      for (const lsProc of standalonePids) {
        try {
          let lsofRes
          try {
            lsofRes = await execImpl(
              'lsof',
              ['-Pan', '-p', lsProc.pid, '-iTCP', '-sTCP:LISTEN'],
              { timeout: 3500 },
            )
          } catch (lsofErr) {
            if (isDefaultExec && lsofErr?.code === 'ENOENT') {
              lsofRes = await execImpl(
                '/usr/sbin/lsof',
                ['-Pan', '-p', lsProc.pid, '-iTCP', '-sTCP:LISTEN'],
                { timeout: 3500 },
              )
            } else {
              throw lsofErr
            }
          }
          const lsofOut = lsofRes?.stdout
          const ports = [
            ...new Set(
              [...String(lsofOut || '').matchAll(/(?:127\.0\.0\.1|localhost|\*|\[::1\]):(\d+)/g)]
                .map(m => Number(m[1]))
                .filter(Boolean),
            ),
          ]
          for (const p of ports.slice(0, 8)) {
            addInstance({
              address: `127.0.0.1:${p}`,
              port: p,
              csrfToken: lsProc.csrfToken,
              binPath: lsProc.binPath,
              kind: 'ls-standalone',
            })
          }
        } catch {
          // ignore lsof failure
        }
      }
      if (isDefaultDiscovery && instances.length > 0) {
        cachedRawHubInstances = instances.map(inst => ({ ...inst }))
        cachedRawHubInstancesAt = now
      }
    } catch {
      // ignore ps failure
    }
  }

  if ((isDefaultExec || instances.length === 0) && process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    addInstance({
      address: process.env.ANTIGRAVITY_LS_ADDRESS,
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
    })
  }

  const targetCwd = String(preferredCwd || '').trim()
  if (targetCwd && instances.length > 1) {
    const matchesDir = inst => {
      const dirs = Array.isArray(inst.addDirs) && inst.addDirs.length > 0 ? inst.addDirs : (inst.addDir ? [inst.addDir] : [])
      return dirs.some(d => d === targetCwd || targetCwd.startsWith(d + '/') || d.startsWith(targetCwd + '/')) ? 1 : 0
    }
    instances.sort((a, b) => matchesDir(b) - matchesDir(a))
  }

  return instances
}

function buildCleanAgentApiEnv(hub) {
  const env = { ...process.env }
  for (const k of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'http_proxy',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
    'RPC_PROXY_DEST_OVERRIDE',
    'RPC_PROXY_HEADER_AS_EXTENSION',
    'HUB_TOKEN',
    'VOICE_VAULT_SECRET',
    'VAPID_SECRET',
  ]) {
    delete env[k]
  }
  for (const k of Object.keys(env)) {
    if (k.startsWith('FEISHU_')) delete env[k]
  }
  if (hub?.address) env.ANTIGRAVITY_LS_ADDRESS = hub.address
  else delete env.ANTIGRAVITY_LS_ADDRESS
  if (hub?.csrfToken) env.ANTIGRAVITY_CSRF_TOKEN = hub.csrfToken
  else delete env.ANTIGRAVITY_CSRF_TOKEN
  if (!env.LANG || !/utf-?8/i.test(env.LANG)) env.LANG = 'en_US.UTF-8'
  if (!env.LC_CTYPE || !/utf-?8/i.test(env.LC_CTYPE)) env.LC_CTYPE = 'UTF-8'
  return env
}

const DEFAULT_AGY_MODELS = [
  { value: 'MODEL_PLACEHOLDER_M532', alias: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  { value: 'MODEL_PLACEHOLDER_M535', alias: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
  { value: 'MODEL_PLACEHOLDER_M533', alias: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M534', alias: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
  { value: 'MODEL_PLACEHOLDER_M427', alias: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
  { value: 'MODEL_PLACEHOLDER_M437', alias: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M438', alias: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
  { value: 'MODEL_PLACEHOLDER_M417', alias: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
  { value: 'MODEL_PLACEHOLDER_M418', alias: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M419', alias: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
  { value: 'MODEL_PLACEHOLDER_M525', alias: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
  { value: 'MODEL_PLACEHOLDER_M528', alias: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
  { value: 'MODEL_PLACEHOLDER_M526', alias: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M527', alias: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  { value: 'MODEL_PLACEHOLDER_M537', alias: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { value: 'MODEL_PLACEHOLDER_M667', alias: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
  { value: 'MODEL_PLACEHOLDER_M681', alias: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
  { value: 'MODEL_PLACEHOLDER_M318', alias: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
  { value: 'MODEL_PLACEHOLDER_M319', alias: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M320', alias: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
  { value: 'MODEL_PLACEHOLDER_M402', alias: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  { value: 'MODEL_PLACEHOLDER_M401', alias: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M400', alias: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
  { value: 'MODEL_PLACEHOLDER_M405', alias: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
  { value: 'MODEL_PLACEHOLDER_M404', alias: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  { value: 'MODEL_PLACEHOLDER_M403', alias: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
  { value: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM', alias: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
]

const AGY_ALIAS_TO_DEFAULT = new Map(
  DEFAULT_AGY_MODELS
    .filter(m => m.alias)
    .map(m => [m.alias.toLowerCase(), m]),
)

let cachedAgyModelCatalog = null
let cachedAgyModelCatalogAt = 0
let cachedAgyCliModelProbeAt = 0

export function invalidateAntigravityModelCatalogCache() {
  cachedAgyModelCatalog = null
  cachedAgyModelCatalogAt = 0
  cachedAgyCliModelProbeAt = 0
}

export function parseAgyModelsCliOutput(stdout = '') {
  const models = []
  const seen = new Set()
  const rawLines = String(stdout || '').split('\n')
  for (const rawLine of rawLines) {
    // Strip ANSI escape sequences and carriage-return spinner prefixes
    const clean = rawLine
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
      .split('\r')
      .pop()
      .trim()
    if (!clean) continue
    if (/^(?:Usage:|Error:|Flags:|[IWEF]\d{4}\s)/i.test(clean)) continue
    const match = clean.match(/^([a-z0-9][a-z0-9._-]{2,80})\s{2,}(.+?)$/)
    if (!match) continue
    const slug = match[1].trim()
    const label = match[2].trim()
    if (!slug || !label || /^(?:-h|--help)$/i.test(slug)) continue
    const known = AGY_ALIAS_TO_DEFAULT.get(slug.toLowerCase())
    const value = known ? known.value : slug
    if (seen.has(value)) continue
    seen.add(value)
    models.push({ value, label })
  }
  return models
}

export function resolveAntigravityModelLabel(rawModel = '') {
  const clean = String(rawModel || '').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  const pool = cachedAgyModelCatalog?.models || DEFAULT_AGY_MODELS
  const hit = pool.find(m => m.value === clean || m.label === clean || (m.alias && m.alias.toLowerCase() === lower))
    || DEFAULT_AGY_MODELS.find(m => m.value === clean || m.label === clean || (m.alias && m.alias.toLowerCase() === lower))
  if (hit) return hit.label
  return clean.startsWith('MODEL_PLACEHOLDER_') ? '' : clean
}

export function resolveAntigravityModelSlug(rawModel = '') {
  const clean = String(rawModel || '').trim()
  if (!clean) return ''
  const lower = clean.toLowerCase()
  const hit = DEFAULT_AGY_MODELS.find(
    m => m.value === clean || m.label === clean || (m.alias && m.alias.toLowerCase() === lower),
  )
  if (hit?.alias) return hit.alias
  return clean
}

export async function discoverAntigravityModelCatalog({
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  acpClient = null,
  agyBin = '',
  forceRefresh = false,
} = {}) {
  const now = Date.now()
  const isDefaultRuntime = execImpl === execFileAsync && fetchImpl === globalThis.fetch && !agyBin
  if (!forceRefresh && isDefaultRuntime && cachedAgyModelCatalog && now - cachedAgyModelCatalogAt < 60_000) {
    return cachedAgyModelCatalog
  }
  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      for (const hub of hubs) {
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({}),
            },
          )
          if (!resp?.ok) continue
          const data = await resp.json().catch(() => null)
          const rawConfigs = Array.isArray(data?.clientModelConfigs) ? data.clientModelConfigs : []
          if (rawConfigs.length > 0) {
            const models = []
            const seen = new Set()
            for (const c of rawConfigs) {
              const val = String(c?.modelOrAlias?.model || c?.modelOrAlias?.alias || '').trim()
              const lbl = String(c?.label || val).trim()
              if (!val || seen.has(val)) continue
              seen.add(val)
              models.push({ value: val, label: lbl })
            }
            if (models.length > 0) {
              const overrideDefaultVal = String(
                data?.defaultOverrideModelConfig?.modelOrAlias?.model
                || data?.defaultOverrideModelConfig?.modelOrAlias?.alias
                || '',
              ).trim()
              const defaultEntry =
                (overrideDefaultVal && models.find(m => m.value === overrideDefaultVal))
                || models[0]
              const result = {
                defaultModel: defaultEntry.value,
                defaultLabel: defaultEntry.label,
                models,
              }
              if (isDefaultRuntime) {
                cachedAgyModelCatalog = result
                cachedAgyModelCatalogAt = now
              }
              return result
            }
          }
        } catch { }
      }
    } catch { }
  }
  // Secondary live source: ACP client already fetched live availableModels from `session/resume` or `session/new`.
  if (acpClient?.liveModelCatalog?.models?.length > 0) {
    const acpModels = acpClient.liveModelCatalog.models.map(m => {
      const known = AGY_ALIAS_TO_DEFAULT.get(String(m.value || '').toLowerCase())
      return { value: known ? known.value : m.value, label: m.label }
    })
    const result = {
      defaultModel: acpModels[0].value,
      defaultLabel: acpModels[0].label,
      models: acpModels,
    }
    if (isDefaultRuntime) {
      cachedAgyModelCatalog = result
      cachedAgyModelCatalogAt = now
    }
    return result
  }
  // Tertiary official path: query `agy models` CLI when standalone Antigravity.app 2.0 does not expose a `--hub` RPC port.
  // Cooldown-protected (10 min) so hosts without `agy` CLI never spawn repeated subprocesses.
  if (typeof execImpl === 'function' && (!isDefaultRuntime || forceRefresh || now - cachedAgyCliModelProbeAt >= 600_000)) {
    if (isDefaultRuntime) {
      cachedAgyCliModelProbeAt = now
    }
    try {
      let cli = agyBin
      if (!cli) {
        const home = homedir()
        for (const cand of [
          process.env.ANTIGRAVITY_AGENTAPI_EXE,
          join(home, '.gemini', 'bin', 'agy'),
          join(home, '.local', 'bin', 'agy'),
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
        ].filter(Boolean)) {
          try {
            await access(cand)
            cli = cand
            break
          } catch { }
        }
      }
      if (cli) {
        const { stdout } = await execImpl(cli, ['models'], { timeout: 12_000 })
        const cliModels = parseAgyModelsCliOutput(stdout)
        if (cliModels.length > 0) {
          const result = {
            defaultModel: cliModels[0].value,
            defaultLabel: cliModels[0].label,
            models: cliModels,
          }
          if (isDefaultRuntime) {
            cachedAgyModelCatalog = result
            cachedAgyModelCatalogAt = now
          }
          return result
        }
      }
    } catch { }
  }
  const fallbackModels = DEFAULT_AGY_MODELS.map(({ value, label }) => ({ value, label }))
  return {
    defaultModel: fallbackModels[0].value,
    defaultLabel: fallbackModels[0].label,
    models: fallbackModels,
  }
}

async function resolveCascadeConfigForHub(hub, rawConvId, fetchImpl, peerTrajectoryIds = [], requestedModel = '') {
  const cleanRequestedModel = String(requestedModel || '').trim()
  const headers = {
    'Content-Type': 'application/json',
    'x-codeium-csrf-token': hub.csrfToken,
  }
  const candidateIds = [...new Set([rawConvId, ...peerTrajectoryIds].filter(Boolean))]
  for (const cid of candidateIds) {
    try {
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ cascadeId: cid, stepOffset: 0 }),
        },
      )
      if (!resp.ok) continue
      const data = await resp.json().catch(() => ({}))
      const steps = Array.isArray(data?.steps) ? data.steps : []
      for (let i = steps.length - 1; i >= 0; i -= 1) {
        const ui = steps[i]?.userInput
        if (ui?.userConfig?.plannerConfig?.planModel) {
          const clonedConfig = JSON.parse(JSON.stringify(ui.userConfig))
          if (cleanRequestedModel) {
            if (!clonedConfig.plannerConfig) clonedConfig.plannerConfig = {}
            clonedConfig.plannerConfig.planModel = cleanRequestedModel
          }
          return {
            cascadeConfig: clonedConfig,
            customAgentSpec: ui.userAgentSpec || undefined,
          }
        }
      }
    } catch {
      // try next trajectory
    }
  }

  let planModel = cleanRequestedModel || 'MODEL_PLACEHOLDER_M532'
  if (!cleanRequestedModel) {
    try {
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        },
      )
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}))
        const firstModel = data?.clientModelConfigs?.[0]?.modelOrAlias?.model
        if (firstModel) planModel = firstModel
      }
    } catch {
      // use default placeholder model
    }
  }

  return {
    cascadeConfig: {
      plannerConfig: {
        planModel,
        useAiCredits: true,
        supportsLatexRendering: true,
        toolConfig: {
          runCommand: {
            autoCommandConfig: {
              autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_AUTO',
            },
          },
          antigravityBrowser: {
            enableBrowserSubagentWebview: false,
          },
          notifyUser: {},
        },
      },
      executorConfig: {
        useCoreDirect: true,
      },
      conversationHistoryConfig: {},
    },
    customAgentSpec: {
      builtinAgent: {
        defaultAgent: {
          isGoogle: false,
          isInteractive: true,
          surface: 'AGENT_SURFACE_HUB',
        },
      },
    },
  }
}

async function probeHubsForTrajectory(hubs, rawConvId, fetchImpl) {
  const probed = []
  for (const hub of hubs) {
    try {
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': hub.csrfToken,
          },
          body: JSON.stringify({}),
        },
      )
      if (!resp.ok) continue
      const data = await resp.json().catch(() => null)
      if (!data || typeof data !== 'object') continue
      const summaries = data.trajectorySummaries && typeof data.trajectorySummaries === 'object'
        ? data.trajectorySummaries
        : {}
      const trajectoryIds = Object.keys(summaries)
      const targetSum = rawConvId && summaries[rawConvId] && typeof summaries[rawConvId] === 'object'
        ? summaries[rawConvId]
        : null
      probed.push({
        ...hub,
        hasTargetTrajectory: Boolean(targetSum),
        targetSummary: targetSum,
        trajectoryIds,
      })
    } catch {
      // If mock fetchImpl doesn't handle GetAllCascadeTrajectories, still keep hub as fallback candidate
    }
  }
  if (probed.length === 0) {
    return hubs.map(h => ({ ...h, hasTargetTrajectory: true, targetSummary: null, trajectoryIds: [] }))
  }
  probed.sort((a, b) => {
    const hasDiff = Number(b.hasTargetTrajectory) - Number(a.hasTargetTrajectory)
    if (hasDiff !== 0) return hasDiff
    if (a.targetSummary && b.targetSummary) {
      return compareTrajectoryCandidates({ hub: b, sum: b.targetSummary }, { hub: a, sum: a.targetSummary })
    }
    return 0
  })
  return probed
}

/**
 * Execute remote control actions targeting Antigravity IDE:
 * - `approve`: Trigger Antigravity IDE's acceptAgentStep (`Option + Enter` / `Enter` or numbered option `1`/`2`/`3` + `Enter`)
 * - `deny`: Trigger Antigravity IDE's rejectAgentStep (`Option + Shift + Enter` / `Escape` or option `4`)
 * - `stop`: Trigger Antigravity IDE's CancelCascadeInvocation RPC or interruptAgent (`Escape`)
 * - `prompt` / `steer`: Send message via Connect-RPC `SendUserCascadeMessage` or official `agentapi send-message <id> <text>` with discovered LS port + CSRF token, falling back to UI focus
 * - `new_session`: Create a new Antigravity IDE conversation via `agentapi new-conversation` or `Cmd + Shift + L`
 */
function formatAntigravityQuestionReplyText(questions = [], answers = {}) {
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

export async function executeAntigravityIdeAction(action, {
  home = homedir(),
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  acpClient = null,
} = {}) {
  const type = String(action?.type ?? '').trim()
  const rawConvId = toRawConversationId(action?.agentId || action?.conversationId || '')
  const optionIndex = Number(action?.optionIndex) || 1
  const preferredCwd = String(action?.cwd ?? '').trim()

  const runAppleScript = async script => {
    try {
      await execImpl('osascript', ['-e', script], { timeout: 5000, env: withUtf8Env() })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error?.message || String(error) }
    }
  }

  if (type === 'approve' || type === 'deny') {
    const allow = type === 'approve'
    if (acpClient && typeof acpClient.hasPendingPermission === 'function' && acpClient.hasPendingPermission(action?.code, rawConvId)) {
      return acpClient.resolvePermission({
        code: action?.code,
        sessionId: rawConvId,
        allow,
        optionIndex,
      })
    }
    const explicitSubConvId = toRawConversationId(
      action?.pendingApproval?.targetConversationId || action?.pendingApproval?.subagentConversationId || '',
    )
    const primaryConvId = explicitSubConvId || rawConvId
    let reachedAnyLsHub = false
    let sawConversationWithoutWaiting = false
    if (typeof fetchImpl === 'function') {
      try {
        const rawHubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })
        const hubs = primaryConvId && rawHubs.length > 1
          ? await probeHubsForTrajectory(rawHubs, primaryConvId, fetchImpl)
          : rawHubs
        for (const hub of hubs) {
          try {
            const sumResp = await fetchImpl(
              `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-codeium-csrf-token': hub.csrfToken,
                },
                body: JSON.stringify({}),
              },
            )
            if (sumResp?.ok) {
              reachedAnyLsHub = true
            }
            const sumData = sumResp?.ok ? await sumResp.json().catch(() => null) : null
            const summaries = sumData?.trajectorySummaries || {}

            let targetConvId = primaryConvId
            if (!targetConvId) {
              for (const [cid, sum] of Object.entries(summaries)) {
                if (Array.isArray(sum?.waitingSteps) && sum.waitingSteps.length > 0) {
                  targetConvId = cid
                  break
                }
              }
            }

            // If the parent conversation itself has no waitingSteps, automatically locate a blocked child subagent
            if (rawConvId && (!summaries[targetConvId]?.waitingSteps?.length)) {
              for (const [cid, sum] of Object.entries(summaries)) {
                if (!sum || typeof sum !== 'object' || cid === rawConvId) continue
                const meta = sum.trajectoryMetadata || null
                const isChildOfParent =
                  meta?.parentConversationId === rawConvId
                  || meta?.rootConversationId === rawConvId
                  || sum.parentConversationId === rawConvId
                  || sum.rootConversationId === rawConvId
                if (!isChildOfParent) continue
                const childWaiting = Array.isArray(sum.waitingSteps) ? sum.waitingSteps : []
                if (childWaiting.length > 0 || sum.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER') {
                  targetConvId = cid
                  break
                }
              }
            }

            const hasConversationOnHub = Boolean(
              targetConvId && summaries[targetConvId] && typeof summaries[targetConvId] === 'object',
            )
            if (!hasConversationOnHub && fetchImpl === globalThis.fetch) {
              continue
            }

            const liveSummary = targetConvId ? summaries[targetConvId] : null
            const waitingSteps = Array.isArray(liveSummary?.waitingSteps) ? liveSummary.waitingSteps : []
            let waitingEntry = waitingSteps[waitingSteps.length - 1] || null

            if (!waitingEntry && targetConvId && sumResp?.ok) {
              try {
                const stepsResp = await fetchImpl(
                  `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'x-codeium-csrf-token': hub.csrfToken,
                    },
                    body: JSON.stringify({ cascadeId: targetConvId, stepOffset: 0 }),
                  },
                )
                if (stepsResp?.ok) {
                  const stepsData = await stepsResp.json().catch(() => null)
                  const stepsList = Array.isArray(stepsData?.steps) ? stepsData.steps : []
                  for (let idx = stepsList.length - 1; idx >= 0; idx -= 1) {
                    const st = stepsList[idx]
                    // ONLY match steps genuinely still waiting for user interaction!
                    // Completed/running steps retain `requestedInteraction` in history and must NEVER be re-submitted.
                    if (st?.status === 'CORTEX_STEP_STATUS_WAITING') {
                      waitingEntry = {
                        stepIndex: st?.metadata?.sourceTrajectoryStepInfo?.stepIndex ?? idx,
                        step: st,
                      }
                      break
                    }
                  }
                }
              } catch {
                // ignore step probe failure
              }
            }

            if (hasConversationOnHub && !waitingEntry) {
              sawConversationWithoutWaiting = true
              continue
            }

            const stepIndex =
              waitingEntry?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex ??
              waitingEntry?.stepIndex ??
              waitingEntry?.index ??
              (!hasConversationOnHub ? (action?.pendingApproval?.waitingStepIndex ?? action?.stepIndex) : undefined)
            const trajectoryId = String(
              waitingEntry?.step?.metadata?.sourceTrajectoryStepInfo?.trajectoryId ||
              liveSummary?.trajectoryId ||
              action?.pendingApproval?.trajectoryId ||
              targetConvId ||
              '',
            )

            if (Number.isInteger(stepIndex) && stepIndex >= 0 && targetConvId) {
              const reqInt = waitingEntry?.step?.requestedInteraction || null
              const permReq = reqInt?.permission
                || (reqInt?.interaction?.case === 'permission' ? reqInt.interaction.value : null)
              const runCmdReq = reqInt?.runCommand
                || (reqInt?.interaction?.case === 'runCommand' ? reqInt.interaction.value : null)
              const filePermReq = reqInt?.filePermission
                || (reqInt?.interaction?.case === 'filePermission' ? reqInt.interaction.value : null)
              const liveQuestionReq = extractLiveWaitingQuestionSpec(waitingEntry)
              const isQuestionAction = Boolean(
                liveQuestionReq
                || action?.pendingApproval?.kind === 'question'
                || action?.pendingApproval?.toolName === 'ask_question'
                || action?.pendingApproval?.toolName === 'ask_user_question'
                || (action?.answers && typeof action.answers === 'object' && Object.keys(action.answers).length > 0),
              )

              if (isQuestionAction) {
                const qList =
                  (Array.isArray(action?.questions) && action.questions.length > 0 ? action.questions : null)
                  || (Array.isArray(action?.pendingApproval?.questions) && action.pendingApproval.questions.length > 0
                    ? action.pendingApproval.questions
                    : null)
                  || liveQuestionReq?.questions
                  || []
                const ansMap = action?.answers && typeof action.answers === 'object' ? action.answers : {}
                const rawReply = formatAntigravityQuestionReplyText(qList, ansMap)
                const formattedReply = rawReply
                  ? `已确认你的问题选项，请按以下选择直接继续执行：\n${rawReply}`
                  : ''
                const rpcHeaders = {
                  'Content-Type': 'application/json',
                  'x-codeium-csrf-token': hub.csrfToken,
                }

                // 1) Cleanly cancel the waiting `ask_question` step via CancelCascadeInvocation instead of sending
                // an undocumented HandleCascadeUserInteraction proto payload (which protobuf JSON silently drops
                // as an empty/skipped popup, triggering a wasted "you skipped the popup" idle reply).
                await fetchImpl(
                  `http://${hub.address}/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation`,
                  {
                    method: 'POST',
                    headers: rpcHeaders,
                    body: JSON.stringify({ cascadeId: targetConvId }),
                  },
                ).catch(() => null)

                if (!allow) {
                  cachedLiveSummariesAt = 0
                  return {
                    ok: true,
                    engine: 'connect-rpc-question-skip',
                    message: 'ℹ️ 已跳过问题确认弹窗',
                  }
                }

                // 2) Immediately deliver the user's exact selected options as a live user turn via SendUserCascadeMessage
                // so Antigravity transitions directly into RUNNING with the chosen options (with brief settle retries).
                if (formattedReply) {
                  const { cascadeConfig, customAgentSpec } = await resolveCascadeConfigForHub(
                    hub,
                    targetConvId,
                    fetchImpl,
                    Object.keys(summaries),
                  )
                  const settleDelays = fetchImpl === globalThis.fetch ? [280, 450, 700] : [0, 0]
                  for (let attempt = 0; attempt < settleDelays.length; attempt += 1) {
                    if (settleDelays[attempt] > 0) {
                      await new Promise(r => setTimeout(r, settleDelays[attempt]))
                    }
                    const msgResp = await fetchImpl(
                      `http://${hub.address}/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage`,
                      {
                        method: 'POST',
                        headers: rpcHeaders,
                        body: JSON.stringify({
                          cascadeId: targetConvId,
                          items: [{ text: formattedReply }],
                          cascadeConfig,
                          customAgentSpec,
                        }),
                      },
                    ).catch(() => null)
                    if (msgResp?.ok) {
                      const data = await msgResp.json().catch(() => ({}))
                      if (!data?.error && !data?.code) {
                        cachedLiveSummariesAt = 0
                        return {
                          ok: true,
                          engine: 'connect-rpc-question-message',
                          message: '✅ 已提交你的选项，Antigravity 正在按所选方案继续执行',
                        }
                      }
                    }
                  }
                }
                return {
                  ok: false,
                  error: '暂无法提交多选答案到 Antigravity，请重试或直接发消息回复选项',
                }
              }

              const interaction = {
                trajectoryId: trajectoryId || targetConvId,
                stepIndex,
              }

              if (runCmdReq && !permReq) {
                const cmdLine = String(
                  action?.pendingApproval?.commandLine ||
                  action?.pendingApproval?.command ||
                  runCmdReq.proposedCommandLine ||
                  '',
                )
                interaction.runCommand = {
                  confirm: allow,
                  proposedCommandLine: cmdLine,
                  submittedCommandLine: cmdLine,
                }
              } else if (filePermReq && !permReq) {
                const scope = !allow
                  ? 'PERMISSION_SCOPE_ONCE'
                  : optionIndex === 2
                    ? 'PERMISSION_SCOPE_CONVERSATION'
                    : optionIndex === 3
                      ? 'PERMISSION_SCOPE_GLOBAL'
                      : 'PERMISSION_SCOPE_ONCE'
                interaction.filePermission = {
                  allow,
                  scope,
                  absolutePathUri: String(filePermReq.absolutePathUri || ''),
                }
              } else {
                const scope = !allow
                  ? 'PERMISSION_SCOPE_ONCE'
                  : optionIndex === 2
                    ? 'PERMISSION_SCOPE_CONVERSATION'
                    : optionIndex === 3
                      ? 'PERMISSION_SCOPE_GLOBAL'
                      : 'PERMISSION_SCOPE_ONCE'
                const allowPatterns = []
                if (allow && (optionIndex === 2 || optionIndex === 3)) {
                  const permAction = String(
                    permReq?.resource?.action ||
                    action?.pendingApproval?.permissionAction ||
                    'unsandboxed',
                  ).trim() || 'unsandboxed'
                  const rawTarget = String(
                    permReq?.resource?.target ||
                    action?.pendingApproval?.permissionTarget ||
                    action?.pendingApproval?.commandLine ||
                    action?.pendingApproval?.command ||
                    '',
                  ).trim()
                  const suggested = String(
                    permReq?.suggestedPersistPattern || action?.pendingApproval?.suggestedPersistPattern || '',
                  ).trim()
                  const wrapGrant = pat => (/^[a-z_]+\([\s\S]*\)$/i.test(pat) ? pat : `${permAction}(${pat})`)
                  if (suggested) {
                    allowPatterns.push(wrapGrant(suggested))
                  } else if (rawTarget) {
                    allowPatterns.push(wrapGrant(rawTarget))
                  }
                }
                interaction.permission = {
                  allow,
                  scope,
                  ...(allowPatterns.length > 0
                    ? {
                      persistGrants: {
                        allow: allowPatterns,
                        deny: [],
                      },
                    }
                    : {}),
                }
              }

              const rpcResp = await fetchImpl(
                `http://${hub.address}/exa.language_server_pb.LanguageServerService/HandleCascadeUserInteraction`,
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-codeium-csrf-token': hub.csrfToken,
                  },
                  body: JSON.stringify({
                    cascadeId: targetConvId,
                    interaction,
                  }),
                },
              )
              cachedLiveSummariesAt = 0
              if (rpcResp?.ok) {
                return {
                  ok: true,
                  engine: 'connect-rpc',
                  message: allow
                    ? `✅ [Antigravity RPC] 已远程批准执行 (选项 ${optionIndex})`
                    : '🔴 [Antigravity RPC] 已远程拒绝执行',
                }
              }
              // RPC reached LanguageServer for this conversation, so failure means the step was JUST settled on desktop;
              // NEVER fall back to blind keystroke injection (which would type "1" + Enter into the chat box!).
              if (hasConversationOnHub) {
                return {
                  ok: true,
                  engine: 'connect-rpc-noop',
                  alreadySettled: true,
                  message: '✅ 该审批已在电脑端处理完毕，无需重复提交',
                }
              }
            }
          } catch {
            // Try next hub instance
          }
        }
        if (sawConversationWithoutWaiting || reachedAnyLsHub) {
          cachedLiveSummariesAt = 0
          return {
            ok: true,
            engine: 'connect-rpc-noop',
            alreadySettled: true,
            message: allow
              ? '✅ 该审批已在电脑端处理完毕，无需重复提交'
              : 'ℹ️ 该步骤已在电脑端执行完毕，无需拒绝',
          }
        }
      } catch {
        // Fall back to native keystroke / AppleScript only when no LanguageServer RPC is reachable
      }
    }
  }

  if (type === 'approve') {
    if (execImpl === execFileAsync) {
      const nativeAction = optionIndex === 2 ? 'approve-2' : optionIndex === 3 ? 'approve-3' : 'opt-enter'
      const nativeRes = await sendNativeKeystroke(nativeAction)
      if (nativeRes.ok) {
        return {
          ok: true,
          engine: 'rust-native',
          message: `✅ [Rust 极速引擎] 已在 Antigravity IDE 提交选项 ${optionIndex}【允许执行】`,
        }
      }
    }
    const keyChar = optionIndex === 2 ? '2' : optionIndex === 3 ? '3' : ''
    const selectOptionLine = keyChar ? `keystroke "${keyChar}"\n          delay 0.1` : `key code 36 using {option down}\n          delay 0.1`
    const script = `
      tell application "System Events"
        set procList to every process whose name contains "Antigravity IDE" or name contains "Electron" or name contains "Antigravity"
        if (count of procList) > 0 then
          set frontmost of item 1 of procList to true
          delay 0.15
          ${selectOptionLine}
          key code 36
          return true
        end if
      end tell
    `
    const res = await runAppleScript(script)
    return {
      ok: res.ok,
      message: res.ok ? `✅ 已在 Antigravity IDE 提交选项 ${optionIndex}【允许执行】` : `批准执行失败: ${res.error}`,
    }
  }

  if (type === 'deny') {
    if (execImpl === execFileAsync) {
      const nativeRes = await sendNativeKeystroke('deny-4')
      if (nativeRes.ok) {
        return {
          ok: true,
          engine: 'rust-native',
          message: '🔴 [Rust 极速引擎] 已在 Antigravity IDE 执行远程【拒绝】',
        }
      }
    }
    // Antigravity IDE extension defines `alt+shift+enter` for `antigravity.dynamic.rejectAgentStep` and `escape`
    const script = `
      tell application "System Events"
        set procList to every process whose name contains "Antigravity IDE" or name contains "Electron" or name contains "Antigravity"
        if (count of procList) > 0 then
          set frontmost of item 1 of procList to true
          delay 0.15
          key code 36 using {option down, shift down}
          delay 0.1
          key code 53
          return true
        end if
      end tell
    `
    const res = await runAppleScript(script)
    return {
      ok: res.ok,
      message: res.ok ? '🔴 已在 Antigravity IDE 执行远程【拒绝】' : `拒绝执行失败: ${res.error}`,
    }
  }

  if (type === 'stop') {
    if (rawConvId && acpClient && typeof acpClient.isSessionRunning === 'function' && acpClient.isSessionRunning(rawConvId)) {
      const cancelRes = await acpClient.cancelSession(rawConvId)
      if (cancelRes?.ok) return cancelRes
    }
    if (rawConvId && typeof fetchImpl === 'function') {
      const rawHubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })
      const hubs = rawHubs.length > 1
        ? await probeHubsForTrajectory(rawHubs, rawConvId, fetchImpl)
        : rawHubs
      // Also find any actively running or waiting child subagents owned by this parent session
      // so stopping a parent whose child subagent is running in the background cancels the child too.
      const activeChildIds = []
      try {
        const liveSummaries = await loadLiveTrajectorySummaries({ execImpl, fetchImpl })
        if (liveSummaries instanceof Map) {
          const stopNow = Date.now()
          for (const [subCid, subSum] of liveSummaries.entries()) {
            if (!subCid || subCid === rawConvId || !subSum || subSum.killed) continue
            const subMeta = subSum.trajectoryMetadata || null
            const pId = String(subMeta?.parentConversationId || subSum.parentConversationId || '').trim()
            const rId = String(subMeta?.rootConversationId || subSum.rootConversationId || '').trim()
            if (pId !== rawConvId && rId !== rawConvId) continue
            const isChildWaiting = subSum.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER'
              || (Array.isArray(subSum.waitingSteps) && subSum.waitingSteps.length > 0)
            if (isChildWaiting || isSubagentActivelyRunning(subSum, stopNow)) {
              activeChildIds.push(subCid)
            }
          }
        }
      } catch {
        // best-effort child lookup
      }
      let cancelledAny = false
      let cancelledChildCount = 0
      const targetIds = [rawConvId, ...activeChildIds]
      for (const targetId of targetIds) {
        for (const hub of hubs) {
          try {
            const resp = await fetchImpl(
              `http://${hub.address}/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-codeium-csrf-token': hub.csrfToken,
                },
                body: JSON.stringify({ cascadeId: targetId }),
              },
            )
            if (resp.ok) {
              cancelledAny = true
              if (targetId !== rawConvId) cancelledChildCount += 1
              break
            }
          } catch {
            // try next hub or fallback
          }
        }
      }
      if (cancelledAny) {
        return {
          ok: true,
          engine: 'connect-rpc',
          message: cancelledChildCount > 0
            ? `⏹️ 已通过 Antigravity RPC 停止当前任务及 ${cancelledChildCount} 个后台子智能体`
            : '⏹️ 已通过 Antigravity RPC 停止当前任务',
        }
      }
    }
    if (execImpl === execFileAsync) {
      const nativeRes = await sendNativeKeystroke('escape')
      if (nativeRes.ok) {
        return {
          ok: true,
          engine: 'rust-native',
          message: '⏹️ [Rust 极速引擎] 已向 Antigravity IDE 发送停止指令',
        }
      }
    }
    const script = `
      tell application "System Events"
        set procList to every process whose name contains "Antigravity IDE" or name contains "Electron" or name contains "Antigravity"
        if (count of procList) > 0 then
          set frontmost of item 1 of procList to true
          delay 0.15
          key code 53
          return true
        end if
      end tell
    `
    const res = await runAppleScript(script)
    return {
      ok: res.ok,
      message: res.ok ? '⏹️ 已向 Antigravity IDE 发送停止指令' : `停止失败: ${res.error}`,
    }
  }

  if (type === 'prompt' || type === 'steer') {
    const text = String(action?.text ?? '').trim()
    if (!text) return { ok: false, error: '发送内容不能为空' }

    const hubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })

    // Strategy 1A: Direct Connect-RPC `SendUserCascadeMessage` (with LoadTrajectory + inherited cascadeConfig)
    if (rawConvId && typeof fetchImpl === 'function' && hubs.length > 0) {
      const orderedHubs = await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
      for (const hub of orderedHubs) {
        try {
          const headers = {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': hub.csrfToken,
          }
          if (!hub.hasTargetTrajectory) {
            await fetchImpl(
              `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify({ cascadeId: rawConvId }),
              },
            ).catch(() => { })
          }
          const { cascadeConfig, customAgentSpec } = await resolveCascadeConfigForHub(
            hub,
            rawConvId,
            fetchImpl,
            hub.trajectoryIds || [],
            action?.model,
          )
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                cascadeId: rawConvId,
                items: [{ text }],
                cascadeConfig,
                customAgentSpec,
                ...(type === 'steer'
                  ? { deliveryStrategy: 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION' }
                  : {}),
              }),
            },
          )
          if (resp.ok) {
            const data = await resp.json().catch(() => ({}))
            if (!data?.error && !data?.code) {
              return {
                ok: true,
                agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
                method: 'connect-rpc',
                message: '📨 已通过 Antigravity RPC 通道投递指令',
              }
            }
          }
        } catch {
          // Try next hub or Strategy 1B
        }
      }
    }

    // Strategy 1A-ACP: Official persistent `agy acp --stdio --app-data-dir=antigravity` bridge
    // Works headless/screen-locked with Antigravity 2.0, exact session targeting, 27-model switching & approvals.
    if (rawConvId && acpClient && typeof acpClient.sendPrompt === 'function') {
      try {
        const acpRes = await acpClient.sendPrompt({
          sessionId: rawConvId,
          text,
          cwd: preferredCwd,
          model: action?.model,
          imagePaths: action?.imagePaths,
        })
        if (acpRes?.ok) return acpRes
        if (acpRes?.needsLogin) return acpRes
      } catch {
        // Fall through to legacy agentapi / AppleScript
      }
    }

    // Strategy 1B: Official `agentapi send-message <convId> <text>` with discovered LS address + CSRF token
    const agentApiCandidates = [
      ...hubs.map(h => h.binPath).filter(Boolean),
      join(home, '.gemini', 'antigravity', 'bin', 'agentapi'),
      join(home, '.gemini', 'bin', 'agy'),
    ]
    const uniqueBins = [...new Set(agentApiCandidates)]
    const envTargets = hubs.length > 0
      ? hubs.map(h => buildCleanAgentApiEnv(h))
      : [buildCleanAgentApiEnv(null)]

    for (const binPath of uniqueBins) {
      if (!isTrustedAgyBinPath(binPath, home)) continue
      try {
        await access(binPath)
      } catch {
        continue
      }
      if (!isSafeAntigravityConvId(rawConvId)) continue
      const args = binPath.endsWith('/agy')
        ? ['agentapi', 'send-message', '--', rawConvId, text]
        : ['send-message', '--', rawConvId, text]
      for (const envOpt of envTargets) {
        try {
          const execOpts = envOpt ? { timeout: 8000, env: envOpt } : { timeout: 8000 }
          const { stdout } = await execImpl(binPath, args, execOpts)
          const parsed = JSON.parse(stdout || '{}')
          if (!parsed.error) {
            return {
              ok: true,
              agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
              method: 'agentapi',
              message: '📨 已通过 Antigravity 官方 RPC 通道投递指令',
            }
          }
        } catch {
          // Try next hub env or fallback to Strategy 2
        }
      }
    }

    // Strategy 2: Focus Antigravity IDE chat panel and paste prompt (zero shell invocation)
    await copyTextToClipboardSafe(text, execImpl)
    const script = `
      tell application "System Events"
        set procList to every process whose name contains "Antigravity IDE" or name contains "Electron" or name contains "Antigravity"
        if (count of procList) > 0 then
          set frontmost of item 1 of procList to true
          delay 0.2
          keystroke "l" using {command down}
          delay 0.2
          keystroke "v" using {command down}
          delay 0.15
          key code 36
          return true
        end if
      end tell
    `
    const res = await runAppleScript(script)
    return {
      ok: res.ok,
      agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
      method: 'applescript',
      message: res.ok ? '📨 已将指令同步输入至 Antigravity IDE 对话框' : `发送失败: ${res.error}`,
    }
  }

  if (type === 'new_session') {
    const promptText = String(action?.prompt ?? action?.text ?? '').trim()
    const title = String(action?.title ?? '').trim() || (promptText ? promptText.slice(0, 36) : 'Antigravity 新对话')
    const hubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })

    // Strategy 1A: Direct Connect-RPC `StartCascade` + `SendUserCascadeMessage`
    if (typeof fetchImpl === 'function' && hubs.length > 0) {
      const orderedHubs = await probeHubsForTrajectory(hubs, '', fetchImpl)
      for (const hub of orderedHubs) {
        try {
          const headers = {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': hub.csrfToken,
          }
          const wsUri = preferredCwd
            ? `file://${preferredCwd}`
            : (hub.addDir ? `file://${hub.addDir}` : '')
          const startResp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/StartCascade`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
                trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE',
                workspaceUris: wsUri ? [wsUri] : [],
              }),
            },
          )
          if (startResp.ok) {
            const startData = await startResp.json().catch(() => ({}))
            const newCascadeId = startData?.cascadeId
            if (newCascadeId) {
              if (promptText) {
                const { cascadeConfig, customAgentSpec } = await resolveCascadeConfigForHub(
                  hub,
                  newCascadeId,
                  fetchImpl,
                  hub.trajectoryIds || [],
                  action?.model,
                )
                await fetchImpl(
                  `http://${hub.address}/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage`,
                  {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                      cascadeId: newCascadeId,
                      items: [{ text: promptText }],
                      cascadeConfig,
                      customAgentSpec,
                    }),
                  },
                )
              }
              return {
                ok: true,
                agentId: `${AGY_IDE_PREFIX}${newCascadeId}`,
                title,
                method: 'connect-rpc',
                message: `⚡ 已在 Antigravity IDE 创建新对话「${title}」`,
              }
            }
          }
        } catch {
          // Try next hub or Strategy 1B
        }
      }
    }

    // Strategy 1A-ACP: Official persistent `agy acp` `session/new` + `session/set_model` + `session/prompt`
    if (acpClient && typeof acpClient.createSession === 'function') {
      try {
        const acpNewRes = await acpClient.createSession({
          title,
          prompt: promptText,
          cwd: preferredCwd,
          model: action?.model,
          imagePaths: action?.imagePaths,
        })
        if (acpNewRes?.ok) return acpNewRes
        if (acpNewRes?.needsLogin) return acpNewRes
      } catch {
        // Fall through to legacy agentapi / AppleScript
      }
    }

    const agentApiCandidates = [
      ...hubs.map(h => h.binPath).filter(Boolean),
      join(home, '.gemini', 'antigravity', 'bin', 'agentapi'),
      join(home, '.gemini', 'bin', 'agy'),
    ]
    const uniqueBins = [...new Set(agentApiCandidates)]
    const envTargets = hubs.length > 0
      ? hubs.map(h => buildCleanAgentApiEnv(h))
      : [buildCleanAgentApiEnv(null)]

    for (const binPath of uniqueBins) {
      if (!isTrustedAgyBinPath(binPath, home)) continue
      try {
        await access(binPath)
      } catch {
        continue
      }
      const args = binPath.endsWith('/agy')
        ? ['agentapi', 'new-conversation', `--title=${title}`, '--', promptText || '你好']
        : ['new-conversation', `--title=${title}`, '--', promptText || '你好']
      for (const envOpt of envTargets) {
        try {
          const execOpts = envOpt ? { timeout: 8000, env: envOpt } : { timeout: 8000 }
          const { stdout } = await execImpl(binPath, args, execOpts)
          const parsed = JSON.parse(stdout || '{}')
          const newId = parsed?.response?.conversationId || parsed?.conversationId
          if (newId) {
            return {
              ok: true,
              agentId: `${AGY_IDE_PREFIX}${newId}`,
              title,
              message: `⚡ 已在 Antigravity IDE 创建新对话「${title}」`,
            }
          }
        } catch {
          // Try next hub or fallback
        }
      }
    }

    if (promptText) {
      await copyTextToClipboardSafe(promptText, execImpl)
    }
    const script = `
      tell application "System Events"
        set procList to every process whose name contains "Antigravity IDE" or name contains "Electron" or name contains "Antigravity"
        if (count of procList) > 0 then
          set frontmost of item 1 of procList to true
          delay 0.2
          keystroke "l" using {command down, shift down}
          delay 0.25
          ${promptText ? 'keystroke "v" using {command down}\ndelay 0.15\nkey code 36' : ''}
          return true
        end if
      end tell
    `
    const res = await runAppleScript(script)
    return {
      ok: res.ok,
      title,
      message: res.ok ? `⚡ 已在 Antigravity IDE 开启新对话「${title}」` : `开启新对话失败: ${res.error}`,
    }
  }

  return { ok: false, error: `不支持的 Antigravity IDE 操作: ${type}` }
}

/**
 * Bidirectionally synchronize a session's `Pinned Conversations` state with Antigravity IDE:
 * 1. Invokes Connect-RPC `UpdateConversationAnnotations` (`mergeAnnotations: true`) across active
 *    Antigravity LanguageServer instances so open IDE windows update their sidebar immediately.
 * 2. Falls back to atomic update of `<agyRoot>/annotations/<convId>.pbtxt` when offline.
 */
export async function setAntigravityConversationPinned(
  sessionIdOrConvId,
  pinned = true,
  {
    brainDirs = getDefaultAntigravityBrainDirs(),
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionIdOrConvId)
  if (!isSafeAntigravityConvId(rawConvId)) return { ok: false, error: 'valid conversationId is required' }
  const wantPin = Boolean(pinned)
  let rpcUpdated = false

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      const orderedHubs = hubs.length > 1
        ? await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
        : hubs
      for (const hub of orderedHubs) {
        if (hub.hasTargetTrajectory === false && orderedHubs.some(h => h.hasTargetTrajectory)) {
          continue
        }
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({
                cascadeId: rawConvId,
                annotations: { pinned: wantPin },
                mergeAnnotations: true,
              }),
            },
          )
          if (resp?.ok) {
            rpcUpdated = true
          }
        } catch {
          // try next hub or disk fallback
        }
      }
    } catch {
      // fall back to disk annotation update
    }
  }

  cachedLiveSummariesAt = 0

  const agyRoots = [...new Set((brainDirs || []).filter(Boolean).map(d => dirname(resolve(d))))]
  let diskUpdated = false
  if (!rpcUpdated && agyRoots.length > 0) {
    let targetRoot = agyRoots[0]
    for (const root of agyRoots) {
      try {
        await access(join(root, 'annotations', `${rawConvId}.pbtxt`))
        targetRoot = root
        break
      } catch {
        try {
          await access(join(root, 'brain', rawConvId))
          targetRoot = root
          break
        } catch {
          // keep looking
        }
      }
    }
    try {
      const annDir = join(targetRoot, 'annotations')
      const annPath = join(annDir, `${rawConvId}.pbtxt`)
      let existingText = ''
      try {
        existingText = await readFile(annPath, 'utf8')
      } catch {
        existingText = ''
      }
      const stripped = existingText.replace(/\s*\bpinned:\s*(?:true|false)\b/gi, '').trim()
      const nextText = wantPin
        ? (stripped ? `${stripped}  pinned:true` : 'pinned:true')
        : stripped
      await mkdir(annDir, { recursive: true })
      const tmpPath = `${annPath}.${randomBytes(3).toString('hex')}.tmp`
      await writeFile(tmpPath, nextText, { mode: 0o600 })
      await rename(tmpPath, annPath)
      diskUpdated = true
    } catch {
      // ignore disk write error
    }
  }

  const cached = sessionParseCache.get(rawConvId)
  if (cached?.session) {
    cached.session.pinned = wantPin
  }

  return {
    ok: rpcUpdated || diskUpdated,
    id: `${AGY_IDE_PREFIX}${rawConvId}`,
    pinned: wantPin,
    method: rpcUpdated ? 'connect-rpc' : 'pbtxt',
  }
}

/**
 * Bidirectionally synchronize a session's title with Antigravity IDE:
 * 1. Invokes Connect-RPC `UpdateConversationAnnotations` (`annotations: { title }`, `mergeAnnotations: true`)
 *    across active Antigravity LanguageServer instances so open IDE sidebars update immediately.
 * 2. Falls back to atomic update of `<agyRoot>/annotations/<convId>.pbtxt` (`title:"..."`) when offline,
 *    preserving existing `pinned` and `last_user_view_time` fields.
 */
export async function setAntigravityConversationTitle(
  sessionIdOrConvId,
  newTitle = '',
  {
    brainDirs = getDefaultAntigravityBrainDirs(),
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionIdOrConvId)
  const cleanTitle = String(newTitle ?? '').replace(/[\r\n]+/g, ' ').trim()
  if (!isSafeAntigravityConvId(rawConvId) || !cleanTitle) {
    return { ok: false, error: '会话 ID 无效或新标题不能为空' }
  }
  let rpcUpdated = false

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      const orderedHubs = hubs.length > 1
        ? await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
        : hubs
      for (const hub of orderedHubs) {
        if (hub.hasTargetTrajectory === false && orderedHubs.some(h => h.hasTargetTrajectory)) {
          continue
        }
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify({
                cascadeId: rawConvId,
                annotations: { title: cleanTitle },
                mergeAnnotations: true,
              }),
            },
          )
          if (resp?.ok) {
            rpcUpdated = true
          }
        } catch {
          // try next hub or disk fallback
        }
      }
    } catch {
      // fall back to disk annotation update
    }
  }

  cachedLiveSummariesAt = 0
  cachedProtoMetaAt = 0

  const agyRoots = [...new Set((brainDirs || []).filter(Boolean).map(d => dirname(resolve(d))))]
  let diskUpdated = false
  if (!rpcUpdated && agyRoots.length > 0) {
    let targetRoot = agyRoots[0]
    for (const root of agyRoots) {
      try {
        await access(join(root, 'annotations', `${rawConvId}.pbtxt`))
        targetRoot = root
        break
      } catch {
        try {
          await access(join(root, 'brain', rawConvId))
          targetRoot = root
          break
        } catch {
          // keep looking
        }
      }
    }
    try {
      const annDir = join(targetRoot, 'annotations')
      const annPath = join(annDir, `${rawConvId}.pbtxt`)
      let existingText = ''
      try {
        existingText = await readFile(annPath, 'utf8')
      } catch {
        existingText = ''
      }
      const encoded = encodePbtxtQuotedString(cleanTitle)
      const titleField = `title:"${encoded}"`
      let nextText
      if (/\btitle:\s*"(?:[^"\\]|\\.)*"/.test(existingText)) {
        nextText = existingText.replace(/\btitle:\s*"(?:[^"\\]|\\.)*"/, titleField)
      } else {
        const trimmed = existingText.trim()
        nextText = trimmed ? `${titleField}  ${trimmed}` : titleField
      }
      await mkdir(annDir, { recursive: true })
      const tmpPath = `${annPath}.${randomBytes(3).toString('hex')}.tmp`
      await writeFile(tmpPath, nextText, { mode: 0o600 })
      await rename(tmpPath, annPath)
      diskUpdated = true
    } catch {
      // ignore disk write error
    }
  }

  const cached = sessionParseCache.get(rawConvId)
  if (cached?.session) {
    cached.session.title = cleanTitle
    cached.cacheKey = ''
  }

  return {
    ok: rpcUpdated || diskUpdated,
    id: `${AGY_IDE_PREFIX}${rawConvId}`,
    title: cleanTitle,
    method: rpcUpdated ? 'connect-rpc' : 'pbtxt',
  }
}

let cachedAgyPlugins = null
let cachedAgyPluginsAt = 0

export function invalidateAntigravityPluginsCache() {
  cachedAgyPlugins = null
  cachedAgyPluginsAt = 0
}

async function resolveOfficialAgyCliPath() {
  const home = homedir()
  const candidates = [
    process.env.ANTIGRAVITY_AGENTAPI_EXE,
    join(home, '.gemini', 'bin', 'agy'),
    join(home, '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter(Boolean)
  for (const bin of candidates) {
    try {
      await access(bin)
      return bin
    } catch {
      // try next candidate
    }
  }
  return 'agy'
}

function normalizeCompactPluginItem(raw = {}) {
  const rawPath = String(raw.path || '').replace(/^file:\/\//i, '').replace(/\/+$/, '')
  const dir = rawPath ? basename(rawPath) : String(raw.dir || raw.name || '').trim()
  const name = String(raw.name || dir || '').trim()
  if (!name && !dir) return null
  const displayName = String(raw.displayName || name || dir).trim()
  const description = String(raw.description || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  const installedFrom = raw.installedFrom || raw.userConfig?.installedFrom || null
  const catalogId = String(installedFrom?.id || raw.catalogId || '').trim()
  const marketplace = String(installedFrom?.marketplace || raw.source || raw.marketplace || '').trim()
  const isBuiltin = Boolean(raw.isBuiltin || /\/builtin\/plugins\//i.test(rawPath))
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : !Boolean(raw.disabled)
  const skills = Array.isArray(raw.skills)
    ? raw.skills
      .map(s => (typeof s === 'string' ? s : String(s?.name || '').trim()))
      .filter(Boolean)
      .slice(0, 24)
    : []
  const mcpServers = Array.isArray(raw.mcpServers)
    ? raw.mcpServers
      .map(m => (typeof m === 'string' ? m : String(m?.name || '').trim()))
      .filter(Boolean)
      .slice(0, 12)
    : []
  const rulesCount = Array.isArray(raw.rules) ? raw.rules.length : Number(raw.rulesCount) || 0
  const hooksCount = raw.hooksJson
    ? 1
    : Array.isArray(raw.hooks)
      ? raw.hooks.length
      : Number(raw.hooksCount) || 0
  const sidecars = Array.isArray(raw.sidecars)
    ? raw.sidecars
      .map(sc => {
        if (typeof sc === 'string') return { id: sc, name: sc, hasWebUi: true }
        const scId = String(sc?.id || sc?.sidecarId || sc?.name || '').trim()
        const scName = String(sc?.displayName || sc?.name || scId || 'UI 面板').trim()
        if (!scId && !scName) return null
        return { id: scId || scName, name: scName, hasWebUi: sc?.hasWebUi !== false }
      })
      .filter(Boolean)
      .slice(0, 6)
    : []

  return {
    dir: dir || name,
    name,
    displayName,
    description,
    version: String(raw.version || installedFrom?.version || '').trim(),
    enabled,
    isBuiltin,
    isGlobal: raw.isGlobal !== false,
    catalogId,
    marketplace,
    skills,
    rulesCount,
    mcpServers,
    hooksCount,
    sidecars,
    homepage: String(raw.homepage || '').trim(),
    repository: String(raw.repository || '').trim(),
  }
}

/**
 * Discover installed Antigravity plugins (compact metadata only — never inlines SKILL.md or README bodies).
 * Primary: Connect-RPC `GetAllPlugins` on live Antigravity Language Server.
 * Fallback: official `agy plugin list --json` CLI when desktop IDE is closed.
 */
export async function discoverAntigravityPlugins({
  workspacePaths = [],
  forceRefresh = false,
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  agyBin = '',
} = {}) {
  const now = Date.now()
  if (!forceRefresh && cachedAgyPlugins && now - cachedAgyPluginsAt < 30_000) {
    return cachedAgyPlugins
  }

  const wsUris = [...new Set(
    (workspacePaths || [])
      .map(p => String(p || '').trim())
      .filter(p => p.startsWith('/'))
      .slice(0, 6)
      .map(p => `file://${p}`),
  )]

  if (typeof fetchImpl === 'function') {
    try {
      const hubs = await discoverAntigravityHubInstances({ execImpl })
      for (const hub of hubs) {
        try {
          const resp = await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllPlugins`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-codeium-csrf-token': hub.csrfToken,
              },
              body: JSON.stringify(wsUris.length > 0 ? { workspaceUris: wsUris } : {}),
            },
          )
          if (!resp?.ok) continue
          const data = await resp.json().catch(() => null)
          const rawList = Array.isArray(data?.plugins) ? data.plugins : null
          if (rawList) {
            const normalized = rawList
              .map(normalizeCompactPluginItem)
              .filter(Boolean)
            cachedAgyPlugins = normalized
            cachedAgyPluginsAt = now
            return normalized
          }
        } catch {
          // try next hub
        }
      }
    } catch {
      // fall through to CLI
    }
  }

  if (typeof execImpl === 'function') {
    try {
      const cli = agyBin || (await resolveOfficialAgyCliPath())
      const { stdout } = await execImpl(cli, ['plugin', 'list', '--json'], { timeout: 6000 })
      const parsed = JSON.parse(String(stdout || '[]'))
      if (Array.isArray(parsed)) {
        const normalized = parsed
          .map(normalizeCompactPluginItem)
          .filter(Boolean)
        cachedAgyPlugins = normalized
        cachedAgyPluginsAt = now
        return normalized
      }
    } catch {
      // CLI unavailable or older format
    }
  }

  return cachedAgyPlugins || []
}

/**
 * Enable or disable an installed Antigravity plugin strictly via the official `agy plugin enable/disable` CLI.
 * Never hand-edits `~/.gemini/config/config.json`.
 */
export async function toggleAntigravityPlugin(
  pluginName,
  enabled = true,
  { execImpl = execFileAsync, agyBin = '' } = {},
) {
  const cleanName = String(pluginName || '').trim()
  if (!cleanName || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(cleanName) || cleanName.includes('..')) {
    return { ok: false, error: '无效的插件名称' }
  }
  const verb = enabled ? 'enable' : 'disable'
  try {
    const cli = agyBin || (await resolveOfficialAgyCliPath())
    const { stdout, stderr } = await execImpl(cli, ['plugin', verb, cleanName], { timeout: 12_000 })
    invalidateAntigravityPluginsCache()
    const detail = redactText(String(stdout || stderr || '').trim())
    return {
      ok: true,
      pluginName: cleanName,
      enabled: Boolean(enabled),
      message: enabled
        ? `✅ 已在电脑端启用插件 ${cleanName}${detail ? ` (${detail.slice(0, 80)})` : ''}`
        : `⏸ 已在电脑端停用插件 ${cleanName}${detail ? ` (${detail.slice(0, 80)})` : ''}`,
    }
  } catch (error) {
    const errText = redactText(String(error?.stderr || error?.stdout || error?.message || '操作失败').trim())
    return {
      ok: false,
      pluginName: cleanName,
      enabled: Boolean(enabled),
      error: errText.slice(0, 180) || `执行 agy plugin ${verb} 失败`,
    }
  }
}

function normalizeRevertFilePath(fileUri, preferredCwd = '') {
  const raw = String(fileUri || '').trim()
  if (!raw) return { fileUri: '', path: '', relPath: '', basename: '' }
  let fsPath = raw.replace(/^file:\/\//i, '')
  try {
    fsPath = decodeURIComponent(fsPath)
  } catch { }
  const cleanCwd = String(preferredCwd || '').replace(/\/+$/, '')
  let relPath = fsPath
  if (cleanCwd && fsPath.startsWith(`${cleanCwd}/`)) {
    relPath = fsPath.slice(cleanCwd.length + 1)
  }
  const base = fsPath.split('/').filter(Boolean).pop() || fsPath
  return { fileUri: raw, path: fsPath, relPath, basename: base }
}

function normalizeRevertPreviewItem(item, preferredCwd = '') {
  const info = normalizeRevertFilePath(item?.fileUri || item?.uri || '', preferredCwd)
  if (!info.fileUri) return null
  const rawAction = String(item?.actionType || '').toUpperCase()
  let actionType = 'modify'
  if (rawAction.includes('DELETE')) actionType = 'delete'
  else if (rawAction.includes('CREATE')) actionType = 'create'
  return {
    ...info,
    actionType,
  }
}

function allocateLoopbackPort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.unref?.()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = addr && typeof addr === 'object' ? addr.port : 0
      srv.close(err => {
        if (err || !port) rejectPort(err || new Error('Failed to allocate loopback port'))
        else resolvePort(port)
      })
    })
  })
}

export function clearLocalAntigravityRevertCeilings() {
  localRevertCeilingByConvId.clear()
}

export function shutdownEphemeralRevertHub() {
  const cur = ephemeralRevertHub
  ephemeralRevertHub = null
  if (!cur) return
  if (cur.idleTimer) {
    clearTimeout(cur.idleTimer)
    cur.idleTimer = null
  }
  if (cur.proc && !cur.proc.killed && cur.proc.exitCode === null) {
    try {
      cur.proc.kill('SIGTERM')
    } catch {
      // ignore kill error
    }
  }
}

function touchEphemeralRevertHubIdleTimer(idleMs = EPHEMERAL_REVERT_HUB_IDLE_MS) {
  if (!ephemeralRevertHub) return
  if (ephemeralRevertHub.idleTimer) {
    clearTimeout(ephemeralRevertHub.idleTimer)
  }
  ephemeralRevertHub.idleTimer = setTimeout(() => {
    shutdownEphemeralRevertHub()
  }, idleMs)
  ephemeralRevertHub.idleTimer.unref?.()
}

async function recordLocalRevertCeiling(rawConvId, stepCount, brainDirs = undefined) {
  const dirs = Array.isArray(brainDirs) && brainDirs.length > 0
    ? brainDirs
    : getDefaultAntigravityBrainDirs()
  let baselineMtimeMs = 0
  let baselineSize = 0
  for (const dir of dirs) {
    const transcriptPath = join(dir, rawConvId, '.system_generated', 'logs', 'transcript.jsonl')
    try {
      const st = await stat(transcriptPath)
      if (st.isFile()) {
        baselineMtimeMs = Number(st.mtimeMs) || 0
        baselineSize = Number(st.size) || 0
        break
      }
    } catch {
      // try next brain dir
    }
  }
  localRevertCeilingByConvId.set(rawConvId, {
    stepCount,
    baselineMtimeMs,
    baselineSize,
    revertedAt: Date.now(),
  })
  if (localRevertCeilingByConvId.size > 64) {
    const oldestKey = localRevertCeilingByConvId.keys().next().value
    localRevertCeilingByConvId.delete(oldestKey)
  }
}

/**
 * Spin up an on-demand ephemeral `agy --hub` process for revert preview / execution on
 * standalone Antigravity 2.0 / ACP hosts where no persistent IDE Connect-RPC hub is running.
 * Automatically terminates after 60s of inactivity and is excluded from `discoverAntigravityHubInstances`
 * so it never disrupts ACP routing or `hasLiveRpc` detection.
 */
async function ensureEphemeralRevertHub({
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  accessImpl = access,
  cliPath = '',
  home = homedir(),
  portAllocator = allocateLoopbackPort,
  idleMs = EPHEMERAL_REVERT_HUB_IDLE_MS,
} = {}) {
  if (
    ephemeralRevertHub
    && ephemeralRevertHub.proc
    && !ephemeralRevertHub.proc.killed
    && ephemeralRevertHub.proc.exitCode === null
  ) {
    touchEphemeralRevertHubIdleTimer(idleMs)
    return {
      hub: {
        address: ephemeralRevertHub.address,
        port: ephemeralRevertHub.port,
        csrfToken: ephemeralRevertHub.csrfToken,
        binPath: ephemeralRevertHub.binPath,
        kind: 'agy-ephemeral-revert',
      },
    }
  }
  if (ephemeralRevertHubStarting) {
    return ephemeralRevertHubStarting
  }

  ephemeralRevertHubStarting = (async () => {
    const binPath = String(cliPath || '').trim()
      || await findOfficialAgyCliPath({ home, execImpl, accessImpl })
    if (!binPath) {
      return {
        hub: null,
        error: '未检测到运行中的 Antigravity IDE 语言服务，也未找到官方 agy CLI（请在设置页一键安装 agy CLI 或打开 Antigravity IDE）',
      }
    }
    if (spawnImpl === spawn && !isTrustedAgyBinPath(binPath, home)) {
      return {
        hub: null,
        error: '检测到的 agy CLI 路径不受信任，已拒绝启动临时语言服务',
      }
    }

    let port
    try {
      port = await portAllocator()
    } catch (err) {
      return {
        hub: null,
        error: `无法分配本地临时端口启动 agy 服务：${err?.message || '未知错误'}`,
      }
    }

    const csrfToken = randomUUID()
    const address = `127.0.0.1:${port}`
    // Inherit working proxy (or macOS scutil system proxy on LaunchAgent hosts) so `agy --hub`
    // can reach Google Cloud (`GetCascadeModelConfigData` / `RevertToCascadeStep`) behind GFW,
    // while keeping 127.0.0.1/localhost strictly direct via NO_PROXY.
    const inheritedProxy = {}
    for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
      if (process.env[k]) inheritedProxy[k] = process.env[k]
    }
    const macProxy = Object.keys(inheritedProxy).length === 0 && process.platform === 'darwin' && spawnImpl === spawn
      ? await detectMacSystemProxyEnv(execImpl).catch(() => ({}))
      : {}
    const env = {
      ...withUtf8Env(buildCleanAgentApiEnv(null)),
      ...inheritedProxy,
      ...macProxy,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1',
      // Required in headless macOS LaunchAgent environments (which lack IDE-inherited env vars):
      // without AGY_ENABLE_HUB=1, `agy --hub` falls back to launching the interactive TUI and exits with code=0 on non-TTY stdin.
      AGY_ENABLE_HUB: '1',
    }
    let child
    try {
      child = spawnImpl(
        binPath,
        ['--hub', `--hub-port=${port}`, '--app_data_dir=antigravity', `--csrf_token=${csrfToken}`],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env,
        },
      )
    } catch (err) {
      return {
        hub: null,
        error: `启动临时 agy 服务失败：${err?.message || '未知错误'}`,
      }
    }

    let stdoutBuf = ''
    let stderrBuf = ''
    let exitedEarly = false
    let exitCode = null
    child.stdout?.on?.('data', chunk => {
      if (stdoutBuf.length < 1000) stdoutBuf += String(chunk || '')
    })
    child.stderr?.on?.('data', chunk => {
      if (stderrBuf.length < 1000) stderrBuf += String(chunk || '')
    })
    child.on?.('error', err => {
      exitedEarly = true
      if (!stderrBuf) stderrBuf = err?.message || 'spawn error'
      if (ephemeralRevertHub?.proc === child) {
        shutdownEphemeralRevertHub()
      }
    })
    child.on?.('exit', code => {
      exitedEarly = true
      exitCode = code
      if (ephemeralRevertHub?.proc === child) {
        if (ephemeralRevertHub.idleTimer) clearTimeout(ephemeralRevertHub.idleTimer)
        ephemeralRevertHub = null
      }
    })

    const headers = {
      'Content-Type': 'application/json',
      'x-codeium-csrf-token': csrfToken,
    }
    const probeUrl = `http://${address}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`
    let ready = false
    const maxAttempts = spawnImpl === spawn ? 50 : 12
    const pollDelayMs = spawnImpl === spawn ? 120 : 20
    for (let i = 0; i < maxAttempts; i += 1) {
      if (exitedEarly) break
      if (i > 0) {
        await new Promise(r => setTimeout(r, pollDelayMs))
        if (exitedEarly) break
      }
      try {
        const resp = await fetchImpl(probeUrl, {
          method: 'POST',
          headers,
          body: '{}',
          ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(1500) } : {}),
        })
        if (resp?.ok) {
          ready = true
          break
        }
      } catch {
        // still starting up
      }
    }

    if (!ready) {
      try {
        if (!child.killed && child.exitCode === null) child.kill('SIGTERM')
      } catch {
        // ignore
      }
      const rawOut = (stderrBuf.trim() || stdoutBuf.replace(/\x1b\[[0-9;?<>]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '').trim())
      const detail = redactText(rawOut).slice(0, 140)
      return {
        hub: null,
        error: detail
          ? `临时 agy 语言服务未能就绪（${detail}）`
          : exitedEarly
            ? `临时 agy 语言服务提前退出（code=${exitCode ?? '?'}，${basename(binPath)}），请升级官方 agy CLI 或打开 Antigravity IDE`
            : '临时 agy 语言服务启动超时，请稍后重试或打开 Antigravity IDE',
      }
    }

    ephemeralRevertHub = {
      proc: child,
      pid: Number(child.pid) || 0,
      port,
      address,
      csrfToken,
      binPath,
      idleTimer: null,
    }
    touchEphemeralRevertHubIdleTimer(idleMs)
    // Best-effort non-blocking pre-warm of Google Cloud model catalog while user views preview sheet,
    // so subsequent RevertToCascadeStep completes in <200ms without cold model-config latency.
    if (spawnImpl === spawn && typeof fetchImpl === 'function') {
      void fetchImpl(
        `http://${address}/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData`,
        {
          method: 'POST',
          headers,
          body: '{}',
          ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(8000) } : {}),
        },
      ).catch(() => {})
    }
    return {
      hub: {
        address,
        port,
        csrfToken,
        binPath,
        kind: 'agy-ephemeral-revert',
      },
    }
  })()

  try {
    return await ephemeralRevertHubStarting
  } finally {
    ephemeralRevertHubStarting = null
  }
}

function withRpcTimeout(ms) {
  return typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(ms) } : {}
}

/**
 * Fast overrideConfig builder for `RevertToCascadeStep`.
 * Uses lightweight `GetCascadeModelConfigData` (~46KB, ~14ms warm) instead of downloading the entire
 * conversation via `GetCascadeTrajectorySteps({ stepOffset: 0 })` (which can exceed 80–300MB on
 * long media/Blender trajectories and cause mobile revert timeouts).
 */
async function resolveFastRevertOverrideConfig(hub, rawConvId, stepIndex, fetchImpl) {
  const headers = {
    'Content-Type': 'application/json',
    'x-codeium-csrf-token': hub.csrfToken,
  }
  let planModel = ''
  try {
    const resp = await fetchImpl(
      `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData`,
      {
        method: 'POST',
        headers,
        body: '{}',
        ...withRpcTimeout(6500),
      },
    )
    if (resp?.ok) {
      const data = await resp.json().catch(() => ({}))
      planModel = String(
        data?.defaultOverrideModelConfig?.modelOrAlias?.model
        || data?.clientModelConfigs?.[0]?.modelOrAlias?.model
        || '',
      ).trim()
    }
  } catch {
    // fall through to step-level fallback
  }

  if (!planModel) {
    try {
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ cascadeId: rawConvId, stepOffset: Math.max(0, Number(stepIndex) || 0) }),
          ...withRpcTimeout(4500),
        },
      )
      if (resp?.ok) {
        const data = await resp.json().catch(() => ({}))
        const steps = Array.isArray(data?.steps) ? data.steps : []
        for (let i = steps.length - 1; i >= 0; i -= 1) {
          const uc = steps[i]?.userInput?.userConfig
          if (uc?.plannerConfig?.planModel) {
            return uc
          }
        }
      }
    } catch {
      // fall through
    }
  }

  if (!planModel) return undefined
  return {
    plannerConfig: {
      planModel,
      requestedModel: { model: planModel },
      useAiCredits: true,
      supportsLatexRendering: true,
      toolConfig: {
        runCommand: {
          autoCommandConfig: {
            autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_AUTO',
          },
        },
        antigravityBrowser: {
          enableBrowserSubagentWebview: false,
        },
        notifyUser: {},
      },
    },
    executorConfig: {
      useCoreDirect: true,
    },
    conversationHistoryConfig: {},
  }
}

/**
 * Preview which workspace code files would be modified/deleted/recreated if an Antigravity IDE
 * conversation is reverted to `stepIndex` via Connect-RPC `GetRevertPreview`.
 * Automatically falls back to an on-demand ephemeral `agy --hub` on standalone Antigravity 2.0 / ACP hosts.
 */
export async function previewAntigravityRevert(
  sessionId,
  stepIndex,
  {
    preferredCwd = '',
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
    spawnImpl = spawn,
    accessImpl = access,
    cliPath = '',
    home = homedir(),
    portAllocator = allocateLoopbackPort,
    allowEphemeralHub = true,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionId)
  const cleanStepIndex = Number(stepIndex)
  if (!rawConvId || !isSafeAntigravityConvId(rawConvId)) {
    return { ok: false, error: '无效的 Antigravity 会话 ID' }
  }
  if (!Number.isInteger(cleanStepIndex) || cleanStepIndex < 0) {
    return { ok: false, error: '无效的撤回消息步骤索引' }
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: '当前环境不支持 Antigravity RPC 查询' }
  }

  let hubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })
  if (hubs.length === 0 && allowEphemeralHub) {
    const eph = await ensureEphemeralRevertHub({
      execImpl,
      fetchImpl,
      spawnImpl,
      accessImpl,
      cliPath,
      home,
      portAllocator,
    })
    if (eph.hub) {
      hubs = [eph.hub]
    } else {
      return { ok: false, error: eph.error || '未检测到运行中的 Antigravity IDE 语言服务，请先打开 Antigravity IDE 或安装官方 agy CLI' }
    }
  }
  if (hubs.length === 0) {
    return { ok: false, error: '未检测到运行中的 Antigravity IDE 语言服务，请先在电脑上打开 Antigravity IDE' }
  }

  const orderedHubs = await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
  let lastError = ''
  for (const hub of orderedHubs) {
    let stage = 'LoadTrajectory'
    try {
      const headers = {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': hub.csrfToken,
      }
      if (!hub.hasTargetTrajectory) {
        await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ cascadeId: rawConvId }),
            ...withRpcTimeout(8000),
          },
        ).catch(() => {})
      }
      stage = 'GetRevertPreview'
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetRevertPreview`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            cascadeId: rawConvId,
            stepIndex: cleanStepIndex,
          }),
          ...withRpcTimeout(8000),
        },
      )
      const data = await resp.json().catch(() => ({}))
      if (resp.ok && !data?.error && !data?.code) {
        if (hub.kind === 'agy-ephemeral-revert') touchEphemeralRevertHubIdleTimer()
        const rawList = Array.isArray(data?.codeEditPreviews) ? data.codeEditPreviews : []
        const files = rawList
          .map(it => normalizeRevertPreviewItem(it, preferredCwd))
          .filter(Boolean)
        return {
          ok: true,
          agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
          cascadeId: rawConvId,
          stepIndex: cleanStepIndex,
          engine: hub.kind === 'agy-ephemeral-revert' ? 'agy-ephemeral-hub' : 'connect-rpc',
          files,
          fileCount: files.length,
        }
      }
      lastError = `${stage}: ${String(data?.message || data?.error || `HTTP ${resp.status}`).trim()}`
    } catch (err) {
      lastError = `${stage}: ${err?.message || String(err)}`
    }
  }
  return {
    ok: false,
    error: redactText(lastError).slice(0, 180) || '无法获取 Antigravity 撤回预览，请确认对话已在电脑端加载',
  }
}

/**
 * Revert an Antigravity IDE conversation to `stepIndex` via Connect-RPC `RevertToCascadeStep`.
 * Supports both full revert (`conversationOnly: false`, restoring code files) and chat-only revert
 * (`conversationOnly: true`, keeping code changes intact).
 * Automatically falls back to an on-demand ephemeral `agy --hub` on standalone Antigravity 2.0 / ACP hosts.
 */
export async function revertAntigravityToStep(
  sessionId,
  stepIndex,
  {
    conversationOnly = false,
    preferredCwd = '',
    execImpl = execFileAsync,
    fetchImpl = globalThis.fetch,
    spawnImpl = spawn,
    accessImpl = access,
    cliPath = '',
    home = homedir(),
    brainDirs = undefined,
    portAllocator = allocateLoopbackPort,
    allowEphemeralHub = true,
  } = {},
) {
  const rawConvId = toRawConversationId(sessionId)
  const cleanStepIndex = Number(stepIndex)
  const onlyChat = Boolean(conversationOnly)
  if (!rawConvId || !isSafeAntigravityConvId(rawConvId)) {
    return { ok: false, error: '无效的 Antigravity 会话 ID' }
  }
  if (!Number.isInteger(cleanStepIndex) || cleanStepIndex < 0) {
    return { ok: false, error: '无效的撤回消息步骤索引' }
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: '当前环境不支持 Antigravity RPC 撤回' }
  }

  let hubs = await discoverAntigravityHubInstances({ execImpl, preferredCwd })
  if (hubs.length === 0 && allowEphemeralHub) {
    const eph = await ensureEphemeralRevertHub({
      execImpl,
      fetchImpl,
      spawnImpl,
      accessImpl,
      cliPath,
      home,
      portAllocator,
    })
    if (eph.hub) {
      hubs = [eph.hub]
    } else {
      return { ok: false, error: eph.error || '未检测到运行中的 Antigravity IDE 语言服务，请先打开 Antigravity IDE 或安装官方 agy CLI' }
    }
  }
  if (hubs.length === 0) {
    return { ok: false, error: '未检测到运行中的 Antigravity IDE 语言服务，请先在电脑上打开 Antigravity IDE' }
  }

  const orderedHubs = await probeHubsForTrajectory(hubs, rawConvId, fetchImpl)
  let lastError = ''
  for (const hub of orderedHubs) {
    let stage = 'LoadTrajectory'
    try {
      const headers = {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': hub.csrfToken,
      }
      if (!hub.hasTargetTrajectory) {
        await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ cascadeId: rawConvId }),
            ...withRpcTimeout(8000),
          },
        ).catch(() => {})
      }
      // Best-effort cancel any in-flight invocation before reverting
      stage = 'CancelCascadeInvocation'
      await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ cascadeId: rawConvId }),
          ...withRpcTimeout(3000),
        },
      ).catch(() => {})

      stage = 'GetCascadeModelConfigData'
      const overrideConfig = await resolveFastRevertOverrideConfig(
        hub,
        rawConvId,
        cleanStepIndex,
        fetchImpl,
      ).catch(() => undefined)

      stage = 'RevertToCascadeStep'
      const resp = await fetchImpl(
        `http://${hub.address}/exa.language_server_pb.LanguageServerService/RevertToCascadeStep`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            cascadeId: rawConvId,
            stepIndex: cleanStepIndex,
            ...(overrideConfig ? { overrideConfig } : {}),
            conversationOnly: onlyChat,
          }),
          ...withRpcTimeout(14000),
        },
      )
      const data = await resp.json().catch(() => ({}))
      if (resp.ok && !data?.error && !data?.code) {
        if (hub.kind === 'agy-ephemeral-revert') touchEphemeralRevertHubIdleTimer()
        cachedLiveSummariesAt = 0
        sessionParseCache.delete(rawConvId)
        await recordLocalRevertCeiling(rawConvId, cleanStepIndex, brainDirs)
        const rawUris = Array.isArray(data?.metadata?.revertedUris) ? data.metadata.revertedUris : []
        const revertedFiles = rawUris.map(u => normalizeRevertFilePath(u, preferredCwd)).filter(f => f.fileUri)
        return {
          ok: true,
          agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
          cascadeId: rawConvId,
          stepIndex: cleanStepIndex,
          conversationOnly: onlyChat,
          engine: hub.kind === 'agy-ephemeral-revert' ? 'agy-ephemeral-hub' : 'connect-rpc',
          revertedFiles,
          revertedCount: revertedFiles.length,
          message: onlyChat
            ? '✅ 已仅撤回对话（保留已改代码）'
            : revertedFiles.length > 0
              ? `✅ 已撤回对话并还原 ${revertedFiles.length} 个代码文件`
              : '✅ 已撤回对话并还原代码',
        }
      }
      lastError = `${stage}: ${String(data?.message || data?.error || `HTTP ${resp.status}`).trim()}`
    } catch (err) {
      lastError = `${stage}: ${err?.message || String(err)}`
    }
  }
  return {
    ok: false,
    error: redactText(lastError).slice(0, 180) || '撤回失败，请确认 Antigravity IDE 正在电脑上运行',
  }
}
