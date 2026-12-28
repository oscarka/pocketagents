import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
const gzipAsync = promisify(gzip)
import { checkAccessibilityPermission, getTurboNativeBinaryPath, TurboController } from '../../dsh-turbo/index.js'
import {
  isIsolatedRelayWorkspacePath,
  relayCheckGit,
  relayCleanupWorkspace,
  relayPrepareVerifierWorkspace,
  relayPrepareWorktree,
  relayPushBranch,
  relayRecordUi,
} from './relay-host-ops.js'
import {
  DEFAULT_SESSION_SYNC_POLICY,
  getSessionSyncHarnessLimit,
  getTaskRecentTimestamp,
  normalizeSessionSyncPolicy,
  pickTopRecentTaskIds,
} from '../../hub/shared/session-policy.js'
import {
  AntigravityAcpClient,
  detectAntigravityHostStatus,
  formatAntigravityTurnErrorNotice,
  installAntigravityCli,
  triggerAntigravityCliLogin,
} from './antigravity-acp.js'
import {
  discoverAntigravityModelCatalog,
  discoverAntigravityPlugins,
  executeAntigravityIdeAction,
  getDefaultAntigravityBrainDirs,
  invalidateAntigravityModelCatalogCache,
  invalidateAntigravityPluginsCache,
  isAntigravityIdeSessionId,
  isKnownAntigravitySubagentConvId,
  loadAntigravityIdeSessions,
  previewAntigravityRevert,
  resolveAntigravityModelLabel,
  resolveAntigravityModelSlug,
  revertAntigravityToStep,
  setAntigravityConversationPinned,
  setAntigravityConversationTitle,
  shutdownEphemeralRevertHub,
  toggleAntigravityPlugin,
  toRawConversationId,
  uninstallUserAntigravityPlugin,
} from './antigravity-ide.js'
import {
  checkPocketAgentsPluginUpdate,
  installPocketAgentsGitHubPlugin,
  invalidatePocketAgentsPluginsCache,
  listInstalledPocketAgentsPlugins,
  matchesSubscribedTool,
  previewPocketAgentsGitHubPlugin,
  togglePocketAgentsPlugin,
  uninstallPocketAgentsPlugin,
} from './pocketagents-plugins.js'

const execFileAsync = promisify(execFile)
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
let AGENT_VERSION = '0.9.4'
try {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  if (pkg?.version) AGENT_VERSION = String(pkg.version)
} catch { }
import { buildNormalizedQuestionAnswers } from './bridge.js'
import { createSnapshotBuffer, inspectDshHome, restoreSnapshotBuffer, wipeDshHome } from './migration.js'
import { decorateTaskMetadata, HarnessRouter } from './harness-router.js'
import { ClaudeAdapter } from './harnesses/claude-adapter.js'
import { CodexAdapter, discoverCodexModels } from './harnesses/codex-adapter.js'
import {
  discoverDoubaoModels,
  discoverDoubaoSessionRoots,
  DoubaoAdapter,
  getDoubaoChatsDir,
  getDoubaoDataRoot,
} from './harnesses/doubao-adapter.js'
import { discoverDshModels, findDshBinary } from './harnesses/dsh-headless-adapter.js'
import { DshAcpRunner } from './harnesses/dsh-acp-adapter.js'
import { discoverWorkBuddyModels, isWorkBuddySessionId, WorkBuddyAdapter } from './harnesses/workbuddy-adapter.js'
import {
  buildEnhancedApprovalOptions,
  extractAlwaysAllowCandidate,
  hasNativeAlwaysAllowOption,
  HostPermissionPolicyStore,
  loadRelaySafeRootsSync,
  matchRelaySafeRootForCwd,
  saveRelaySafeRootsSync,
} from './permission-policy.js'
import { MemberIsolationManager } from './member-isolation.js'
import { redactText, safeError } from './redact.js'

function redactDeepBounded(val, depth = 0) {
  if (depth > 8 || val === null || val === undefined) return val
  if (typeof val === 'string') return val ? redactText(val) : val
  if (Array.isArray(val)) return val.map(v => redactDeepBounded(v, depth + 1))
  if (typeof val === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(val)) {
      out[k] = redactDeepBounded(v, depth + 1)
    }
    return out
  }
  return val
}

function compactColdPluginToolEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return undefined
  return events.slice(-2).map(ev => {
    if (!ev || typeof ev !== 'object') return ev
    const r = ev.result && typeof ev.result === 'object' ? ev.result : null
    if (!r) return ev
    const {
      items: _omitItems,
      folders: _omitFolders,
      projects: _omitProjects,
      canvas_nodes: _omitCanvasNodes,
      groups: _omitGroups,
      summary: _omitSummary,
      notice: _omitNotice,
      message: _omitMessage,
      error: _omitError,
      topic: rawTopic,
      video: _omitVideo,
      ...lightRes
    } = r
    const compactTopic = rawTopic && typeof rawTopic === 'object'
      ? {
          ...(rawTopic.id ? { id: String(rawTopic.id).slice(0, 48) } : {}),
          ...(rawTopic.status ? { status: String(rawTopic.status).slice(0, 32) } : {}),
          ...(typeof rawTopic.current_round === 'number' ? { current_round: rawTopic.current_round } : {}),
          ...(typeof rawTopic.max_rounds === 'number' ? { max_rounds: rawTopic.max_rounds } : {}),
        }
      : undefined
    return {
      ...ev,
      result: {
        ...lightRes,
        ...(compactTopic && Object.keys(compactTopic).length > 0 ? { topic: compactTopic } : {}),
      },
    }
  })
}

function redactOutboundTask(t) {
  if (!t || typeof t !== 'object') return t
  const redactStr = v => (typeof v === 'string' && v ? redactText(v) : v)
  if (t.lastOutput) t.lastOutput = redactStr(t.lastOutput)
  if (t.runningSummary) t.runningSummary = redactStr(t.runningSummary)
  if (t.preview) t.preview = redactStr(t.preview)
  if (Array.isArray(t.transcript)) {
    for (const m of t.transcript) {
      if (!m || typeof m !== 'object') continue
      if (m.text) m.text = redactStr(m.text)
      if (m.thinking) m.thinking = redactStr(m.thinking)
      if (Array.isArray(m.tools)) {
        for (const tl of m.tools) {
          if (!tl || typeof tl !== 'object') continue
          if (tl.commandLine) tl.commandLine = redactStr(tl.commandLine)
          if (tl.summary) tl.summary = redactStr(tl.summary)
        }
      }
      if (Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          if (!tc || typeof tc !== 'object') continue
          if (tc.argsSummary) tc.argsSummary = redactStr(tc.argsSummary)
        }
      }
    }
  }
  if (Array.isArray(t.pluginToolEvents) && t.pluginToolEvents.length > 0) {
    t.pluginToolEvents = redactDeepBounded(t.pluginToolEvents)
  }
  if (t.pendingApproval && typeof t.pendingApproval === 'object') {
    const pa = t.pendingApproval
    if (pa.commandLine) pa.commandLine = redactStr(pa.commandLine)
    if (pa.command) pa.command = redactStr(pa.command)
    if (pa.reason) pa.reason = redactStr(pa.reason)
    if (pa.subtitle) pa.subtitle = redactStr(pa.subtitle)
    if (pa.summary) pa.summary = redactStr(pa.summary)
    if (pa.toolInput) delete pa.toolInput
  }
  return t
}

function redactOutboundApprovals(approvals) {
  if (!Array.isArray(approvals)) return approvals
  const redactStr = v => (typeof v === 'string' && v ? redactText(v) : v)
  return approvals.map(a => {
    if (!a || typeof a !== 'object') return a
    const copy = { ...a }
    if (copy.commandLine) copy.commandLine = redactStr(copy.commandLine)
    if (copy.command) copy.command = redactStr(copy.command)
    if (copy.reason) copy.reason = redactStr(copy.reason)
    if (copy.subtitle) copy.subtitle = redactStr(copy.subtitle)
    if (copy.summary) copy.summary = redactStr(copy.summary)
    if (copy.toolInput) delete copy.toolInput
    return copy
  })
}

export function redactOutboundBridgeState(state) {
  if (!state || typeof state !== 'object') return state
  if (Array.isArray(state.tasks)) {
    for (const t of state.tasks) {
      redactOutboundTask(t)
    }
  }
  if (Array.isArray(state.approvals)) {
    state.approvals = redactOutboundApprovals(state.approvals)
  }
  return state
}

export function computeSingleTaskSig(t) {
  if (!t || typeof t !== 'object') return ''
  const tr = Array.isArray(t.transcript) ? t.transcript : []
  const last = tr.at(-1)
  const pte = Array.isArray(t.pluginToolEvents) ? t.pluginToolEvents : []
  const lastPte = pte.at(-1)
  const pteSig = `${pte.length}:${lastPte?.at || ''}:${lastPte?.tool || ''}:${lastPte?.result?.status || ''}:${Array.isArray(lastPte?.result?.items) ? lastPte.result.items.length : 0}:${Array.isArray(lastPte?.result?.canvas_nodes) ? lastPte.result.canvas_nodes.length : 0}:${Array.isArray(lastPte?.result?.projects) ? lastPte.result.projects.length : 0}:${lastPte?.result?.topic?.status || ''}:${lastPte?.result?.topic?.current_round ?? ''}:${lastPte?.result?.verdict || ''}:${lastPte?.result?.video?.ok ? 1 : 0}:${lastPte?.result?.screenshot_count || 0}`
  return `${t.id}:${t.ownerMemberId || ''}:${t.title || ''}:${t.pinned ? 1 : 0}:${t.status || ''}:${t.turnState || ''}:${t.sessionRev || ''}:${(t.lastOutput || '').slice(0, 120)}:${(t.lastError || '').slice(0, 80)}:${t.runningSummary || ''}:${tr.length}:${last?.role || ''}:${(last?.text || '').length}:${(last?.text || '').slice(-40)}:${(last?.thinking || '').length}:${(last?.tools || []).length}:${(t.changedFiles || []).length}:${(t.artifacts || []).length}:${pteSig}:${t.model || ''}:${t.pendingApproval?.code || ''}:${t.pendingApproval?.kind || ''}:${Array.isArray(t.pendingApproval?.questions) ? t.pendingApproval.questions.length : 0}`
}

export function computeBridgeMetaSig(bridgeState = {}) {
  const wsSig = Array.isArray(bridgeState.workspaces)
    ? bridgeState.workspaces.map(w => (typeof w === 'string' ? w : `${w?.name || ''}:${w?.cwd || ''}`)).join('|')
    : ''
  const pluginsSig = Array.isArray(bridgeState.antigravityPlugins)
    ? bridgeState.antigravityPlugins.map(p => `${p.dir}:${p.enabled ? 1 : 0}:${p.version || ''}`).join('|')
    : ''
  const paPluginsSig = Array.isArray(bridgeState.pocketagentsPlugins)
    ? bridgeState.pocketagentsPlugins.map(p => `${p.id}:${p.enabled ? 1 : 0}:${p.installedSha || ''}:${p.version || ''}:${(p.prerequisiteChecks || []).map(c => `${c.id}=${c.ok ? 1 : 0}`).join(',')}`).join('|')
    : ''
  const agySt = bridgeState.antigravityStatus
  const agyStatusSig = agySt
    ? `${agySt.mode || ''}:${agySt.hasCli ? 1 : 0}:${agySt.cliAuthenticated === true ? 1 : agySt.cliAuthenticated === false ? 0 : -1}:${agySt.installing ? 1 : 0}:${agySt.installError || ''}`
    : ''
  const permPol = bridgeState.permissionPolicy
  const permPolSig = permPol
    ? `${permPol.updatedAt || 0}:${permPol.defaultMode || ''}:${Object.keys(permPol.harnesses || {}).length}:${Object.keys(permPol.conversations || {}).length}`
    : ''
  const mcKeys = bridgeState.modelCatalog && typeof bridgeState.modelCatalog === 'object'
    ? Object.entries(bridgeState.modelCatalog).map(([k, v]) => `${k}:${Array.isArray(v?.models) ? v.models.length : (Array.isArray(v) ? v.length : 0)}:${v?.defaultLabel || ''}`).join('|')
    : ''
  const memWsSig = bridgeState.memberWorkspaces && typeof bridgeState.memberWorkspaces === 'object'
    ? Object.entries(bridgeState.memberWorkspaces).sort().map(([k, arr]) => `${k}:${Array.isArray(arr) ? arr.map(w => w?.cwd || '').join(',') : ''}`).join('|')
    : ''
  return `${bridgeState.agentVersion || ''}:${Boolean(bridgeState.remoteActive)}:${Boolean(bridgeState.feishuConnected)}:${wsSig}#${pluginsSig}#${paPluginsSig}#${agyStatusSig}#${permPolSig}#${mcKeys}#${memWsSig}`
}

function compactSingleTaskForHeartbeat(task, { isHotSession, isWithin24h = false }) {
  if (!task || typeof task !== 'object') return task
  const maxMsgs = isHotSession ? 16 : 4
  const rawTr = Array.isArray(task.transcript) ? task.transcript : []
  const totalTranscriptCount = Math.max(
    Number(task.totalTranscriptCount) || 0,
    Number(task.messageCount) || 0,
    rawTr.length,
  )

  let slicedTr = rawTr.length > maxMsgs ? rawTr.slice(-maxMsgs) : rawTr
  // For hot sessions (16 recent messages kept intact), omitting older history >16 is normal pagination
  // tracked by totalTranscriptCount/hasMoreTranscript — do NOT mark wireTruncated unless actual latest reply text is truncated.
  let outboundTruncated = !isHotSession && slicedTr.length < rawTr.length
  let historyTextTruncated = false
  if (slicedTr.length > 0 && rawTr.some(m => m?.role === 'user') && !slicedTr.some(m => m?.role === 'user')) {
    const lastUser = [...rawTr].reverse().find(m => m?.role === 'user')
    if (lastUser) {
      slicedTr = [
        {
          role: 'user',
          text: typeof lastUser.text === 'string' ? lastUser.text.slice(0, 600) : '',
          ...(lastUser.time ? { time: lastUser.time } : {}),
          ...(typeof lastUser.stepIndex === 'number' && Number.isFinite(lastUser.stepIndex)
            ? { stepIndex: lastUser.stepIndex }
            : {}),
        },
        ...slicedTr.slice(-Math.max(1, maxMsgs - 1)),
      ]
    }
  }

  const recentCutoff = Math.max(0, slicedTr.length - 4)
  let lastAssistantIdx = -1
  for (let i = slicedTr.length - 1; i >= 0; i -= 1) {
    if (slicedTr[i]?.role === 'assistant') {
      lastAssistantIdx = i
      break
    }
  }

  const compactTranscript = slicedTr.map((m, mIdx) => {
    if (!m || typeof m !== 'object') return m
    const { toolCalls: rawToolCalls, tools: rawToolsField, thinking: rawThinking, ...mRest } = m
    const rawTools = Array.isArray(rawToolsField) && rawToolsField.length > 0
      ? rawToolsField
      : Array.isArray(rawToolCalls)
        ? rawToolCalls
        : []
    if (m.role !== 'assistant') {
      const maxUserText = isHotSession ? 12000 : 2400
      const userTrunc = typeof mRest.text === 'string' && mRest.text.length > maxUserText
      if (userTrunc) {
        if (isHotSession && mIdx < slicedTr.length - 2) historyTextTruncated = true
        else outboundTruncated = true
      }
      const text = userTrunc ? mRest.text.slice(0, maxUserText) : mRest.text
      return { ...mRest, text }
    }
    const isLatestAsst = mIdx === lastAssistantIdx
    const isHotRecent = isHotSession && (mIdx >= recentCutoff || isLatestAsst)
    const maxText = isLatestAsst && isHotSession
      ? 48000
      : isHotRecent
        ? 8000
        : isHotSession
          ? 2400
          : isLatestAsst
            ? 2400
            : 600
    const maxThink = isLatestAsst && isHotSession
      ? 4000
      : isHotRecent
        ? 500
        : 0
    const maxTools = isLatestAsst && isHotSession
      ? 16
      : isHotRecent
        ? 8
        : isHotSession
          ? 4
          : isLatestAsst
            ? 2
            : 0
    const maxCmd = isLatestAsst && isHotSession ? 500 : isHotRecent ? 160 : 100
    const textTrunc = typeof mRest.text === 'string' && mRest.text.length > maxText
    if (textTrunc) {
      if (isHotSession && !isLatestAsst) historyTextTruncated = true
      else outboundTruncated = true
    }
    const text = textTrunc ? mRest.text.slice(0, maxText) : mRest.text
    const thinking = maxThink === 0
      ? ''
      : typeof rawThinking === 'string' && rawThinking.length > maxThink
        ? `${rawThinking.slice(0, maxThink)}\n...(历史思考已折叠)...`
        : (rawThinking || '')
    const tools = rawTools.slice(0, maxTools).map(tl =>
      typeof tl === 'string'
        ? { name: tl, id: '', summary: '', commandLine: '' }
        : {
          name: tl?.name || 'tool',
          ...(tl?.id ? { id: tl.id } : {}),
          ...(tl?.summary ? { summary: String(tl.summary).slice(0, 160) } : {}),
          ...(tl?.commandLine ? { commandLine: String(tl.commandLine).slice(0, maxCmd) } : {}),
          ...(tl?.status ? { status: tl.status } : {}),
        },
    )
    return {
      ...mRest,
      text,
      ...(thinking ? { thinking } : {}),
      tools,
    }
  })

  const changedFiles = Array.isArray(task.changedFiles)
    ? (isHotSession ? task.changedFiles.slice(-20) : task.changedFiles.slice(-8))
    : task.changedFiles
  const artifacts = Array.isArray(task.artifacts)
    ? (isHotSession ? task.artifacts.slice(0, 12) : task.artifacts.slice(0, 6))
    : task.artifacts

  const { recentActivity: _omitRecentActivity, pluginToolEvents: rawPte, ...taskRest } = task
  const compactedPte = Array.isArray(rawPte) && rawPte.length > 0
    ? (isHotSession || isWithin24h ? rawPte.slice(-12) : compactColdPluginToolEvents(rawPte))
    : undefined
  return {
    ...taskRest,
    ...(typeof taskRest.lastOutput === 'string' && taskRest.lastOutput.length > (isHotSession ? 1600 : 400)
      ? { lastOutput: taskRest.lastOutput.slice(0, isHotSession ? 1600 : 400) }
      : {}),
    ...(compactedPte ? { pluginToolEvents: compactedPte } : {}),
    changedFiles,
    artifacts,
    messageCount: totalTranscriptCount,
    totalTranscriptCount,
    ...(outboundTruncated ? { wireTruncated: true } : {}),
    ...(historyTextTruncated ? { historyTextTruncated: true } : {}),
    transcript: compactTranscript,
  }
}

/**
 * Compact outbound `bridgeState` before serializing a full heartbeat so slow/lossy uplinks
 * never stall trying to upload multi-megabyte duplicate tool payloads (e.g. `tools` + `toolCalls`
 * copied twice across dozens of idle sessions). Preserves full richness for active/hot sessions
 * and keeps `messageCount`/`totalTranscriptCount` intact so Hub & mobile hydrate older turns on demand.
 */
export function compactOutboundBridgeStateForHeartbeat(bridgeState, now = Date.now()) {
  if (!bridgeState || typeof bridgeState !== 'object') return bridgeState
  const rawTasks = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
  const recentActiveCutoffMs = now - 60 * 60 * 1000
  const topRecentTaskIds = pickTopRecentTaskIds(rawTasks, 8)

  const tasks = rawTasks.map((task, taskIdx) => {
    if (!task || typeof task !== 'object') return task
    const isRunningOrApproval = task.status === 'running' || task.status === 'approval'
    const taskRecentTs = getTaskRecentTimestamp(task)
    const isHotSession =
      isRunningOrApproval ||
      Boolean(task.pinned) ||
      topRecentTaskIds.has(task.id) ||
      taskIdx < 6 ||
      taskRecentTs >= recentActiveCutoffMs
    const isWithin24h = taskRecentTs > 0 && now - taskRecentTs < 24 * 60 * 60 * 1000
    return compactSingleTaskForHeartbeat(task, { isHotSession, isWithin24h })
  })

  return {
    ...bridgeState,
    tasks,
  }
}
import {
  clearCustomSessionTitle,
  collectHostSystemTelemetry,
  consumePendingDshInteractionResponse,
  extractLocalFilePathsFromText,
  extractSessionTranscript,
  findPendingDshInteractionAck,
  formatUserQuestionReplyText,
  getBuiltinAgentTempRoots,
  invalidateDshSessionParseCache,
  isOverbroadWorkspaceRoot,
  listWorkspaceFiles,
  loadDiskSessionsFromDshHome,
  loadOrCreateHostIdentity,
  normalizeComparableFilePath,
  openWorkspaceFileStream,
  persistCommandAttachments,
  prepareWorkspaceFileStream,
  prepareWorkspaceHlsRequest,
  readDesktopBridgeStatus,
  readDshWorkspaceStorage,
  readHostPinnedSessionsMap,
  readPendingDshInteractions,
  readWorkspaceFileFastMeta,
  removePendingDshInteraction,
  renameDiskSession,
  setHostPinnedSession,
  setSessionPinnedInDshWorkspaceStorage,
  stopAllHlsEncoders,
  writePendingDshInteractionResponse,
} from './workspace-ops.js'
import { WebRtcMediaServer } from './webrtc-p2p.js'

/**
 * Outbound agent that synchronizes a local DSH host with the Cloud Run Control Hub
 * (or embedded local Hub). Handles:
 * - Heartbeat state reporting (live tasks, approvals, ~/.dsh storage metrics, Ed25519 identity, Antigravity IDE sessions)
 * - Active / Standby Feishu WebSocket coordination across multiple computers
 * - Executing Web UI commands (prompt, steer, new_session, rename/delete_session, list/read_file, share_session, stop, approve/deny, snapshot export/import, safe wipe)
 */
export class HubAgent {
  constructor({
    config,
    bridge,
    transport,
    audit,
    logger,
    fetchImpl = globalThis.fetch,
    execImpl = undefined,
    bootId = `boot-${randomBytes(6).toString('hex')}`,
    bootEpochMs = Date.now(),
    harnessRouter = undefined,
    heartbeatTimeoutMs = 12_000,
    memberIsolation = undefined,
  }) {
    this.config = config
    this.bridge = bridge
    this.transport = transport
    this.audit = audit
    this.logger = logger
    this.fetch = fetchImpl
    this.execImpl = execImpl
    this.bootId = bootId
    this.bootEpochMs = bootEpochMs
    this.heartbeatTimeoutMs = Math.max(100, Number(heartbeatTimeoutMs) || 12_000)
    this.heartbeatSeq = 0
    this.permissionPolicyStore = new HostPermissionPolicyStore({
      dshHome: this.config?.dshHome,
      persist: Boolean(this.config?.dshHome),
      logger: this.logger,
    })
    this.memberIsolation = memberIsolation || new MemberIsolationManager({
      baseDshHome: this.config?.dshHome,
      sharedWorkspacesRoot: this.config?.sharedWorkspacesRoot || '',
      antigravityBrainDirs: this.config?.antigravityBrainDirs,
      execImpl: this.execImpl,
      fetchImpl: this.fetch,
      logger: this.logger,
      onStateChange: () => {
        this.scheduleFollowUpTick?.(250)
      },
    })
    this.sessionSyncPolicy = this._loadInitialSessionSyncPolicy()
    this.autoApprovingAgyCodes = new Set()
    this.agyAcpClient = !this.execImpl
      ? new AntigravityAcpClient({
        execImpl: this.execImpl,
        logger: this.logger,
        modelSlugResolver: resolveAntigravityModelSlug,
        permissionPolicyStore: this.permissionPolicyStore,
        resolvePolicyContext: (agentId, cwd) => this.resolvePolicyStoreForSession(agentId, cwd),
        onStateChange: () => {
          this.scheduleFollowUpTick?.(250)
        },
      })
      : null
    this.cachedAgyHostStatus = null
    this.lastAgyHostStatusAt = 0
    this.agyCliInstalling = false
    this.agyCliInstallError = ''
    this.harnessRouter = harnessRouter || new HarnessRouter()
    if (!harnessRouter && this.shouldLoadExternalHarnesses()) {
      const enabledSet = Array.isArray(this.config?.enabledHarnesses)
        ? new Set(this.config.enabledHarnesses.map(s => String(s).toLowerCase()))
        : null
      const isLegacyDefaultSet =
        enabledSet &&
        enabledSet.has('dsh') &&
        enabledSet.has('antigravity-ide') &&
        enabledSet.has('codex') &&
        enabledSet.has('claude')
      if (
        !enabledSet ||
        isLegacyDefaultSet ||
        enabledSet.has('codex') ||
        Boolean(this.config?.codexHome)
      ) {
        this.harnessRouter.registerAdapter(
          new CodexAdapter({
            codexHome: this.config?.codexHome || undefined,
            maxSessions: this.config?.maxCodexSessions || 10,
            execImpl: this.execImpl,
            logger: this.logger,
            permissionPolicyStore: this.permissionPolicyStore,
            resolvePolicyContext: (agentId, cwd) => this.resolvePolicyStoreForSession(agentId, cwd),
            onStateChange: () => {
              this.scheduleFollowUpTick(250)
            },
          }),
        )
      }
      if (
        !enabledSet ||
        isLegacyDefaultSet ||
        enabledSet.has('workbuddy') ||
        enabledSet.has('codebuddy') ||
        Boolean(this.config?.workbuddyHome || this.config?.workbuddyAcpEndpoint)
      ) {
        this.harnessRouter.registerAdapter(
          new WorkBuddyAdapter({
            workbuddyHome: this.config?.workbuddyHome || undefined,
            acpEndpoint: this.config?.workbuddyAcpEndpoint || undefined,
            fetchImpl: this.fetch,
            logger: this.logger,
            permissionPolicyStore: this.permissionPolicyStore,
            resolvePolicyContext: (agentId, cwd) => this.resolvePolicyStoreForSession(agentId, cwd),
            onStateChange: () => {
              this.scheduleFollowUpTick(250)
            },
          }),
        )
      }
      if (!enabledSet || enabledSet.has('claude') || enabledSet.has('claude-code')) {
        this.harnessRouter.registerAdapter(
          new ClaudeAdapter({
            claudeHome: this.config?.claudeHome || undefined,
            dshHome: this.config?.dshHome || undefined,
            maxSessions: this.config?.maxClaudeSessions || 8,
            execImpl: this.execImpl,
            permissionPolicyStore: this.permissionPolicyStore,
            resolvePolicyContext: (agentId, cwd) => this.resolvePolicyStoreForSession(agentId, cwd),
          }),
        )
      }
      const isDefaultDshHome = Boolean(
        this.config?.dshHome && resolve(this.config.dshHome) === resolve(join(homedir(), '.dsh')),
      )
      const allowImplicitDoubao =
        isDefaultDshHome ||
        this.config?.enableExternalHarnesses === true ||
        Boolean(this.config?.doubaoHome)
      if (
        Boolean(this.config?.doubaoHome) ||
        (enabledSet
          ? enabledSet.has('doubao') || (isLegacyDefaultSet && allowImplicitDoubao)
          : allowImplicitDoubao)
      ) {
        this.harnessRouter.registerAdapter(
          new DoubaoAdapter({
            doubaoHome: this.config?.doubaoHome || undefined,
            maxSessions: this.config?.maxDoubaoSessions || 15,
            execImpl: this.execImpl,
            onStateChange: () => {
              this.scheduleFollowUpTick(250)
            },
          }),
        )
      }
    }
    this.timer = null
    this.polling = false
    this.disposed = false
    this.fleetSummary = []
    this.pendingResults = []
    this.cachedStats = null
    this.cachedDiskSessions = []
    this.cachedAgySessions = []
    this.cachedExternalSessions = []
    this.cachedPushSubscriptions = []
    this.settledAgyApprovals = new Set()
    this.recentAgyApprovals = new Map()
    this.settledDshApprovals = new Set()
    this.settledDshCallKeys = new Set()
    this.recentDshApprovals = new Map()
    this.forceRefreshDshNextTick = false
    this.recentExtApprovals = new Map()
    this.deletedAgyIds = new Set()
    this.pendingUserPrompts = new Map()
    this.sessionModelOverrides = new Map()
    this.relaySafeSessions = new Map()
    this.relaySafeRoots = new Map()
    for (const item of loadRelaySafeRootsSync(this.config?.dshHome)) {
      this.relaySafeRoots.set(item.relayIsolatedRoot, item)
    }
    this.sessionRefPathCache = new Map()
    this.lastStatsAt = 0
    this.lastAckedBridgeStateSig = ''
    this.lastRawBridgeStateSig = ''
    this.lastAckedTaskSigs = new Map()
    this.lastAckedTaskOrder = []
    this.lastAckedMetaSig = ''
    this.outboundTaskCache = new Map()
    this.hubSupportsDeltaHeartbeat = false
    this.lastFullHeartbeatAt = 0
    this.cachedAdaptersHealth = []
    this.lastAdaptersHealthAt = 0
    this.executedIds = new Set()
    this.pendingCommandAcks = new Set()
    this.lastHeartbeatFailed = false
    this.handledFsReqIds = new Set()
    this.abortedFsReqIds = new Set()
    this.inflightFsUploads = new Map()
    this.maxConcurrentFsUploads = 2
    this.activeFsUploadSlots = 0
    this.fsUploadSlotWaiters = []
    this.fsUploadTimeoutMs = 90_000
    this.fsUploadStallTimeoutMs = 35_000
    this.fsUploadSlotWaitTimeoutMs = 45_000
    this.webrtcServer = null
    this.prewarmedArtifactMtimes = new Map()
    this.identity = null
    this.turbo = null
    this.pendingRetick = false
    this.followUpTimer = null
    this.inflightTick = null
    this.recentDshTurnErrors = new Map()
    this.dshApprovalAckTimeoutMs = 1600
    this.dshHeadlessRunner = new DshAcpRunner({
      dshHome: this.config?.dshHome,
      logger: this.logger,
      permissionPolicyStore: this.permissionPolicyStore,
      resolvePolicyContext: (agentId, cwd) => this.resolvePolicyStoreForSession(agentId, cwd),
      onApprovalRequested: () => {
        if (!this.disposed) void this.tick()
      },
      onUpdate: () => {
        if (!this.disposed) {
          this.scheduleFollowUpTick(500)
        }
      },
      onTurnSettled: (sessionId, code, stderrBuf) => {
        invalidateDshSessionParseCache()
        this.forceRefreshDshNextTick = true
        if (sessionId) {
          if (code !== 0) {
            const cleanedErr = String(stderrBuf || '').trim().slice(-280)
            const errText = cleanedErr
              ? `⚠️ DSH 执行异常 (exit ${code})：${cleanedErr}`
              : `⚠️ DSH 进程异常退出 (exit ${code})，请检查模型配置或 API Key`
            const errAt = Date.now()
            this.recentDshTurnErrors.set(sessionId, { code, text: errText, at: errAt })
            while (this.recentDshTurnErrors.size > 40) {
              const oldest = this.recentDshTurnErrors.keys().next().value
              if (!oldest) break
              this.recentDshTurnErrors.delete(oldest)
            }
          } else {
            this.recentDshTurnErrors.delete(sessionId)
          }
        }
        if (!this.disposed) {
          if (this.polling) this.pendingRetick = true
          else void this.tick()
        }
      },
    })
    this.dshAcpRunner = this.dshHeadlessRunner
  }

  getFleetSummary() {
    return this.fleetSummary
  }

  getPublicWebUrl() {
    if (this.config.hubUrl) return this.config.hubUrl
    if (this.config.localWebPort) return `http://127.0.0.1:${this.config.localWebPort}`
    return ''
  }

  scheduleFollowUpTick(delayMs = 250) {
    if (!this.timer || this.disposed) return
    if (this.followUpTimer) return
    this.followUpTimer = setTimeout(() => {
      this.followUpTimer = null
      void this.tick()
    }, delayMs)
    this.followUpTimer.unref?.()
  }

  start() {
    if (this.timer || this.disposed || !this.config.hubUrl) return
    this.bridge?.setHubAgent?.(this)
    this.turbo = new TurboController({
      hostId: this.config.hostId,
      brainDirs: this.config.antigravityBrainDirs || getDefaultAntigravityBrainDirs(),
      dshHome: this.config.dshHome,
      claudeHome: this.config.claudeHome || join(homedir(), '.claude'),
      hubUrl: this.config.hubUrl,
      hubToken: this.config.hubToken,
      fetchImpl: this.fetch,
      execImpl: this.execImpl,
      onTriggerSync: () => {
        void this.tick()
      },
      onFsRequest: fsReq => {
        void this.handleFastFsRequest(fsReq)
      },
      onFsAbort: payload => {
        this.abortFastFsRequest(payload?.reqId)
      },
      getPriorityConvIds: () =>
        (this.cachedAgySessions || [])
          .filter(s => s && (s.status === 'running' || s.status === 'approval' || Boolean(s.pendingApproval)))
          .map(s => s.rawId || toRawConversationId(s.id))
          .filter(Boolean),
      isExcludedConvId: convId => isKnownAntigravitySubagentConvId(convId),
    })
    void this.turbo.start()
    this.lastTickCompletedAt = 0
    this.hasActiveWork = false
    this.timer = setInterval(() => {
      // Never stack a redundant `pendingRetick` from the routine periodic timer when a heartbeat
      // (e.g. on a 900-1850ms RTT Mac mini) is still in-flight; event-driven triggers (FSEvents,
      // Hub SSE commands, approvals) call `this.tick()` directly and DO queue `pendingRetick`.
      if (this.polling) {
        return
      }
      // Adaptive idle backoff: when FSEvents + Hub SSE are live and no tasks are running/awaiting approval,
      // poll every 5s instead of 1.5s (events still trigger immediate <150ms ticks via TurboController).
      if (
        this.turbo?.sseConnected
        && !this.hasActiveWork
        && this.lastTickCompletedAt > 0
        && Date.now() - this.lastTickCompletedAt < 5000
      ) {
        return
      }
      void this.tick()
    }, this.config.hubPollMs || 1500)
    this.timer.unref?.()
    void this.migrateLegacyCustomTitles()
    void this.tick()
  }

  /**
   * Automatically migrate any legacy mobile-renamed titles stored in `<dshHome>/session-titles.json`
   * into each local AI tool's native storage (Antigravity IDE, Claude Code, offline DSH) so every
   * enrolled computer self-heals upon upgrading/restarting without manual scripts.
   */
  async migrateLegacyCustomTitles() {
    if (!this.config?.dshHome) return { ok: true, migrated: 0 }
    const mapFile = join(resolve(this.config.dshHome), 'session-titles.json')
    if (!existsSync(mapFile)) return { ok: true, migrated: 0 }
    let titlesMap = null
    try {
      titlesMap = JSON.parse(readFileSync(mapFile, 'utf8'))
    } catch {
      return { ok: false, migrated: 0 }
    }
    if (!titlesMap || typeof titlesMap !== 'object' || Array.isArray(titlesMap)) {
      return { ok: true, migrated: 0 }
    }
    const entries = Object.entries(titlesMap)
    if (entries.length === 0) return { ok: true, migrated: 0 }

    const brainDirs = this.config.antigravityBrainDirs || getDefaultAntigravityBrainDirs()
    const agyRoots = [...new Set(brainDirs.filter(Boolean).map(d => dirname(resolve(d))))]
    let migrated = 0

    for (const [key, rawVal] of entries) {
      const title = (typeof rawVal === 'string' ? rawVal : rawVal?.title || '').replace(/[\r\n]+/g, ' ').trim()
      if (!key || !title) continue

      try {
        if (isAntigravityIdeSessionId(key)) {
          const rawConvId = toRawConversationId(key)
          const existsLocally = agyRoots.some(
            root =>
              existsSync(join(root, 'brain', rawConvId)) ||
              existsSync(join(root, 'annotations', `${rawConvId}.pbtxt`)),
          )
          if (!existsLocally) continue
          const res = await setAntigravityConversationTitle(key, title, {
            brainDirs,
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
          })
          if (res.ok) {
            await clearCustomSessionTitle(this.config.dshHome, [key, rawConvId])
            migrated += 1
          }
          continue
        }

        if (key.startsWith('claude:')) {
          const claudeAdapter = this.harnessRouter?.getAdapter(key)
          if (claudeAdapter && typeof claudeAdapter.renameSession === 'function') {
            const res = await claudeAdapter.renameSession({ sessionId: key, title })
            if (res?.ok && res.method === 'claude-jsonl') {
              await clearCustomSessionTitle(this.config.dshHome, key)
              migrated += 1
            }
          }
          continue
        }

        if (!key.includes(':')) {
          const res = await renameDiskSession(this.config.dshHome, key, title, { nativeOnly: true })
          if (res?.ok && res.method === 'dsh-zstd') {
            migrated += 1
          }
        }
      } catch {
        // never let a single broken entry block startup migration of remaining sessions
      }
    }

    if (migrated > 0) {
      this.logger?.info?.(`✅ 已自动将 ${migrated} 条历史手机改名同步写回本机工具并清理旧覆写`)
      this.scheduleFollowUpTick?.(300)
    }
    return { ok: true, migrated }
  }

  stop() {
    this.disposed = true
    if (this.turbo) {
      this.turbo.stop()
      this.turbo = null
    }
    if (this.webrtcServer) {
      this.webrtcServer.closeAll()
      this.webrtcServer = null
    }
    if (this.agyAcpClient) {
      this.agyAcpClient.shutdown()
    }
    if (this.dshAcpRunner?.shutdown) {
      this.dshAcpRunner.shutdown()
    }
    shutdownEphemeralRevertHub()
    stopAllHlsEncoders()
    for (const entry of this.inflightFsUploads.values()) {
      try {
        entry.abortController?.abort()
        entry.nodeStream?.destroy?.()
      } catch { }
    }
    this.inflightFsUploads.clear()
    while (this.fsUploadSlotWaiters.length > 0) {
      const waiter = this.fsUploadSlotWaiters.shift()
      if (waiter?.timer) clearTimeout(waiter.timer)
      try {
        waiter?.resolve?.(false)
      } catch { }
    }
    this.activeFsUploadSlots = 0
    if (this.followUpTimer) {
      clearTimeout(this.followUpTimer)
      this.followUpTimer = null
    }
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    for (const adapter of this.harnessRouter?.adapters?.values?.() || []) {
      try {
        adapter.shutdown?.()
      } catch {
        // ignore adapter shutdown errors
      }
    }
    try {
      this.memberIsolation?.shutdown?.()
    } catch {
      // ignore member isolation shutdown errors
    }
  }

  shouldLoadAntigravityIde() {
    if (this.config.enableAntigravityIde === false) return false
    if (Array.isArray(this.config?.enabledHarnesses)) {
      const set = new Set(this.config.enabledHarnesses.map(s => String(s).toLowerCase()))
      if (!set.has('antigravity-ide') && !set.has('agy') && !set.has('ide')) return false
    }
    if (this.config.enableAntigravityIde === true) return true
    if (Array.isArray(this.config.antigravityBrainDirs) && this.config.antigravityBrainDirs.length > 0) return true
    const defaultDshHome = join(homedir(), '.dsh')
    return Boolean(this.config.dshHome && resolve(this.config.dshHome) === resolve(defaultDshHome))
  }

  shouldLoadExternalHarnesses() {
    if (this.config?.enableExternalHarnesses === false) return false
    if (this.config?.enableExternalHarnesses === true) return true
    if (this.config?.codexHome || this.config?.claudeHome || this.config?.workbuddyHome || this.config?.doubaoHome) return true
    if (Array.isArray(this.config?.enabledHarnesses) && this.config.enabledHarnesses.some(s => String(s).toLowerCase() === 'doubao')) {
      return true
    }
    const defaultDshHome = join(homedir(), '.dsh')
    return Boolean(this.config?.dshHome && resolve(this.config.dshHome) === resolve(defaultDshHome))
  }

  _loadInitialSessionSyncPolicy() {
    const baseLimits = {
      ...DEFAULT_SESSION_SYNC_POLICY.harnessLimits,
      ...(Number(this.config?.maxAntigravitySessions) > 0 ? { 'antigravity-ide': Number(this.config.maxAntigravitySessions) } : {}),
      ...(Number(this.config?.maxCodexSessions) > 0 ? { codex: Number(this.config.maxCodexSessions) } : {}),
      ...(Number(this.config?.maxClaudeSessions) > 0 ? { claude: Number(this.config.maxClaudeSessions) } : {}),
      ...(Number(this.config?.maxDoubaoSessions) > 0 ? { doubao: Number(this.config.maxDoubaoSessions) } : {}),
    }
    const base = normalizeSessionSyncPolicy({ harnessLimits: baseLimits })
    if (this.config?.dshHome) {
      try {
        const policyPath = join(resolve(this.config.dshHome), 'session-sync-policy.json')
        if (existsSync(policyPath)) {
          const parsed = JSON.parse(readFileSync(policyPath, 'utf8'))
          return normalizeSessionSyncPolicy(parsed, base)
        }
      } catch {
        // ignore missing or corrupt local policy file
      }
    }
    return base
  }

  applySessionSyncPolicy(rawPolicy, { persist = true } = {}) {
    if (!rawPolicy || typeof rawPolicy !== 'object') {
      return { changed: false, policy: this.sessionSyncPolicy }
    }
    const prev = this.sessionSyncPolicy || normalizeSessionSyncPolicy(DEFAULT_SESSION_SYNC_POLICY)
    const next = normalizeSessionSyncPolicy(rawPolicy, prev)
    const changed = JSON.stringify(prev) !== JSON.stringify(next)
    this.sessionSyncPolicy = next
    if (this.harnessRouter?.adapters) {
      for (const [id, adapter] of this.harnessRouter.adapters.entries()) {
        if (adapter && typeof adapter === 'object' && typeof adapter.maxSessions === 'number') {
          adapter.maxSessions = getSessionSyncHarnessLimit(next, id, adapter.maxSessions)
        }
      }
    }
    if (persist && this.config?.dshHome) {
      try {
        const dshDir = resolve(this.config.dshHome)
        const policyPath = join(dshDir, 'session-sync-policy.json')
        writeFileSync(policyPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 })
      } catch {
        // best effort local persistence
      }
    }
    return { changed, policy: next }
  }

  async refreshDshStats(force = false) {
    const now = Date.now()
    const syncPol = this.sessionSyncPolicy || normalizeSessionSyncPolicy(DEFAULT_SESSION_SYNC_POLICY)
    const dshLimit = getSessionSyncHarnessLimit(syncPol, 'dsh', 25)
    // Ensure shared desktop harnesses (`antigravity-ide`, `workbuddy`) remain scannable whenever
    // an active assigned member is granted access, even if Admin set their own harness limit to 0.
    let effectiveAgyLimit = getSessionSyncHarnessLimit(syncPol, 'antigravity-ide', this.config.maxAntigravitySessions || 25)
    let effectiveExtSyncPol = syncPol
    if (this.memberIsolation?.assignedMembers?.size > 0) {
      let memberNeedsAgy = false
      let memberNeedsWb = false
      for (const spec of this.memberIsolation.assignedMembers.values()) {
        if (!spec || !spec.enabled) continue
        const list = Array.isArray(spec.allowedHarnesses) ? spec.allowedHarnesses : []
        if (list.includes('antigravity-ide')) memberNeedsAgy = true
        if (list.includes('workbuddy')) memberNeedsWb = true
      }
      if (memberNeedsAgy && !(effectiveAgyLimit > 0)) {
        effectiveAgyLimit = DEFAULT_SESSION_SYNC_POLICY.harnessLimits['antigravity-ide'] || 25
      }
      if (memberNeedsWb && !(getSessionSyncHarnessLimit(syncPol, 'workbuddy', 20) > 0)) {
        effectiveExtSyncPol = {
          ...syncPol,
          harnessLimits: {
            ...(syncPol.harnessLimits || DEFAULT_SESSION_SYNC_POLICY.harnessLimits),
            workbuddy: DEFAULT_SESSION_SYNC_POLICY.harnessLimits.workbuddy || 20,
          },
        }
      }
    }
    const agyLimit = effectiveAgyLimit
    const hostPinnedMap = this.config?.dshHome
      ? await readHostPinnedSessionsMap(this.config.dshHome).catch(() => ({}))
      : {}
    try {
      const [statsRes, diskRes, agyRes, extRes] = await Promise.allSettled([
        force || !this.cachedStats || now - this.lastStatsAt >= 25_000
          ? inspectDshHome(this.config.dshHome)
          : Promise.resolve(this.cachedStats),
        loadDiskSessionsFromDshHome(this.config.dshHome, {
          maxSessions: dshLimit,
          importantExempt: Boolean(syncPol.pinnedExemptFromLimit),
          maxInactiveDays: Number(syncPol.hideInactiveDays || 0),
          now,
        }),
        this.shouldLoadAntigravityIde()
          ? loadAntigravityIdeSessions({
            brainDirs: this.config.antigravityBrainDirs || undefined,
            dshHome: this.config.dshHome,
            maxSessions: agyLimit,
            maxMessages: 16,
            importantExempt: Boolean(syncPol.pinnedExemptFromLimit),
            maxInactiveDays: Number(syncPol.hideInactiveDays || 0),
            settledApprovals: this.settledAgyApprovals,
            excludeConversationIds: this.deletedAgyIds,
            now,
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
          })
          : Promise.resolve([]),
        this.harnessRouter && this.harnessRouter.adapters.size > 0
          ? this.harnessRouter.listExternalSessions({
            dshHome: this.config.dshHome,
            now,
            sessionSyncPolicy: effectiveExtSyncPol,
            hostPinnedMap,
          })
          : Promise.resolve([]),
      ])
      if (statsRes.status === 'fulfilled' && statsRes.value) {
        if (force || !this.cachedStats || now - this.lastStatsAt >= 25_000) {
          this.cachedStats = statsRes.value
          this.lastStatsAt = now
        }
      } else if (statsRes.status === 'rejected') {
        throw statsRes.reason
      }
      this.cachedDiskSessions = diskRes.status === 'fulfilled' && Array.isArray(diskRes.value) ? diskRes.value : []
      for (const ds of this.cachedDiskSessions) {
        if (this.dshHeadlessRunner?.isRunning(ds.id)) {
          ds.controlMode = 'managed'
          const diskAppCode = String(ds.pendingApproval?.code || '').toUpperCase()
          const diskCallKey = ds.pendingApproval?.callId ? `${ds.id}:${ds.pendingApproval.callId}` : ''
          const hasUnsettledDiskApproval = Boolean(
            diskAppCode &&
            !this.settledDshApprovals?.has(diskAppCode) &&
            (!diskCallKey || !this.settledDshCallKeys?.has(diskCallKey)),
          )
          if (!hasUnsettledDiskApproval) {
            ds.status = 'running'
            ds.turnState = 'thinking'
            ds.statusLabel = '🟢 运行中'
            ds.runningSummary = '💭 正在后台思考与执行...'
          }
        } else if (this.recentDshTurnErrors?.has(ds.id)) {
          const errEntry = this.recentDshTurnErrors.get(ds.id)
          const expired = !errEntry || now - errEntry.at > 10 * 60_000
          const alreadyHasDiskError = Boolean(ds.lastError && Number(ds.lastInterruptedAt || 0) >= errEntry.at - 2000)
          const alreadyConcluded = ds.turnState === 'conclusion' && Number(ds.lastConclusionAt || 0) >= errEntry.at - 2000
          if (expired || alreadyHasDiskError || alreadyConcluded) {
            this.recentDshTurnErrors.delete(ds.id)
          } else {
            if (!Array.isArray(ds.transcript)) ds.transcript = []
            const alreadyAppended = ds.transcript.some(m => m?.isErrorNotice && m.text === errEntry.text)
            if (!alreadyAppended) {
              ds.transcript = [
                ...ds.transcript,
                {
                  index: ds.transcript.length,
                  role: 'assistant',
                  text: errEntry.text,
                  isErrorNotice: true,
                  isToolStepOnly: false,
                  waitingForInput: false,
                  thinking: '',
                  tools: [],
                  time: errEntry.at,
                },
              ]
              ds.messageCount = ds.transcript.length
              ds.totalTranscriptCount = Math.max(Number(ds.totalTranscriptCount || 0), ds.transcript.length)
            }
            ds.status = 'idle'
            ds.isMidTurn = false
            ds.turnState = 'interrupted'
            ds.statusLabel = '⚠️ 执行中断'
            ds.lastInterruptedAt = errEntry.at
            ds.lastError = errEntry.text
            ds.lastOutput = errEntry.text
            ds.lastActivity = Math.max(Number(ds.lastActivity || 0), errEntry.at)
            ds.updatedAt = Math.max(Number(ds.updatedAt || 0), errEntry.at)
          }
        }
        const pending = this.pendingUserPrompts.get(ds.id)
        if (!pending || pending.length === 0) continue
        if (!Array.isArray(ds.transcript)) ds.transcript = []
        const remaining = []
        for (const item of pending) {
          if (now - item.time >= 45_000) continue
          const alreadyInTranscript = ds.transcript.some(
            m => m.role === 'user' && String(m.text || '').trim() === item.text,
          )
          if (alreadyInTranscript) continue
          remaining.push(item)
          ds.transcript = [
            ...ds.transcript,
            {
              index: ds.transcript.length,
              role: 'user',
              text: item.text,
              thinking: '',
              tools: [],
              toolCalls: [],
              time: item.time,
            },
          ]
          ds.lastActivity = Math.max(ds.lastActivity || 0, item.time)
          ds.updatedAt = Math.max(ds.updatedAt || 0, item.time)
        }
        if (remaining.length === 0) {
          this.pendingUserPrompts.delete(ds.id)
        } else {
          this.pendingUserPrompts.set(ds.id, remaining)
        }
      }
      if (this.shouldLoadAntigravityIde()) {
        this.cachedAgySessions = agyRes.status === 'fulfilled' && Array.isArray(agyRes.value) ? agyRes.value : []
        if (!this._didInitialAgyWatcherRefresh && this.turbo) {
          this._didInitialAgyWatcherRefresh = true
          void this.turbo.refreshFileWatchers?.()
        }
        for (const sess of this.cachedAgySessions) {
          const pending = this.pendingUserPrompts.get(sess.id)
          if (!pending || pending.length === 0) continue
          if (!Array.isArray(sess.transcript)) sess.transcript = []
          const remaining = []
          for (const item of pending) {
            if (now - item.time >= 20_000) continue
            const alreadyInTranscript = sess.transcript.some(
              m => m.role === 'user' && String(m.text || '').trim() === item.text,
            )
            if (alreadyInTranscript) {
              // Once persisted into transcript.jsonl, retire from pendingUserPrompts so a subsequent revert won't re-inject it
              continue
            }
            remaining.push(item)
            sess.transcript = [
              ...sess.transcript,
              {
                index: sess.transcript.length,
                role: 'user',
                text: item.text,
                thinking: '',
                tools: [],
                toolCalls: [],
                time: item.time,
              },
            ]
            sess.lastActivity = Math.max(sess.lastActivity || 0, item.time)
            sess.updatedAt = Math.max(sess.updatedAt || 0, item.time)
          }
          if (remaining.length === 0) {
            this.pendingUserPrompts.delete(sess.id)
          } else {
            this.pendingUserPrompts.set(sess.id, remaining)
          }
        }
      } else {
        this.cachedAgySessions = []
      }
      if (this.harnessRouter && this.harnessRouter.adapters.size > 0) {
        this.cachedExternalSessions = extRes.status === 'fulfilled' && Array.isArray(extRes.value) ? extRes.value : []
        for (const extSess of this.cachedExternalSessions) {
          const pending = this.pendingUserPrompts.get(extSess.id)
          if (!pending || pending.length === 0) continue
          if (!Array.isArray(extSess.transcript)) extSess.transcript = []
          const remaining = []
          for (const item of pending) {
            if (now - item.time >= 25_000) continue
            const alreadyInTranscript = extSess.transcript.some(
              m => m.role === 'user' && String(m.text || '').trim() === item.text,
            )
            if (alreadyInTranscript) continue
            remaining.push(item)
            extSess.transcript = [
              ...extSess.transcript,
              {
                index: extSess.transcript.length,
                role: 'user',
                text: item.text,
                thinking: '',
                tools: [],
                toolCalls: [],
                time: item.time,
              },
            ]
            extSess.lastActivity = Math.max(extSess.lastActivity || 0, item.time)
            extSess.updatedAt = Math.max(extSess.updatedAt || 0, item.time)
          }
          if (remaining.length === 0) {
            this.pendingUserPrompts.delete(extSess.id)
          } else {
            this.pendingUserPrompts.set(extSess.id, remaining)
          }
        }
      } else {
        this.cachedExternalSessions = []
      }
    } catch (error) {
      this.logger?.warn?.(`dsh-feishu: inspectDshHome failed: ${safeError(error)}`)
      if (!this.cachedStats) {
        this.cachedStats = {
          exists: false,
          dshHome: this.config.dshHome,
          sessionCount: 0,
          fileCount: 0,
          totalBytes: 0,
          hasFeishuEnv: false,
          updatedAt: 0,
        }
      }
    }
    return this.cachedStats
  }

  headers(extra = {}) {
    const result = {
      'content-type': 'application/json',
      ...extra,
    }
    if (this.config.hubToken) {
      result.authorization = `Bearer ${this.config.hubToken}`
      result['x-hub-token'] = this.config.hubToken
    }
    return result
  }

  expandUserPath(rawPath = '') {
    const trimmed = String(rawPath || '').trim()
    if (!trimmed) return ''
    if (trimmed === '~') return homedir()
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
      return join(homedir(), trimmed.slice(2))
    }
    return trimmed
  }

  findSessionByAgentId(agentId = '') {
    const targetId = String(agentId || '').trim()
    if (!targetId) return null
    const liveAgent = this.bridge?.agents?.get?.(targetId)
    if (liveAgent) return { kind: 'live', liveAgent, session: liveAgent.session || null }
    const cachedSess =
      (this.cachedDiskSessions || []).find(s => s.id === targetId) ||
      (this.cachedAgySessions || []).find(s => s.id === targetId) ||
      (this.cachedExternalSessions || []).find(s => s.id === targetId)
    if (cachedSess) return { kind: 'cached', session: cachedSess }
    const snap = this.bridge?.getSnapshotState?.() || this.bridge?.collectState?.() || null
    const snapTask = Array.isArray(snap?.tasks) ? snap.tasks.find(t => t?.id === targetId) : null
    if (snapTask) return { kind: 'snapshot', session: snapTask }
    return null
  }

  collectTrustedWorkspaceRoots() {
    const out = new Set()
    const home = homedir()
    const addIfSafe = raw => {
      const expanded = this.expandUserPath(raw)
      if (!expanded) return
      const resolvedPath = resolve(expanded)
      if (isOverbroadWorkspaceRoot(resolvedPath, { homeRoot: home })) return
      out.add(resolvedPath)
    }
    addIfSafe(this.config?.defaultWorkspace)
    addIfSafe(this.config?.defaultCwd)
    for (const extra of Array.isArray(this.config?.extraMediaDirs) ? this.config.extraMediaDirs : []) {
      addIfSafe(extra)
    }
    for (const live of this.bridge?.agents?.list?.() || []) {
      addIfSafe(live?.session?.header?.cwd || live?.session?.cwd || live?.cwd)
    }
    const snap = this.bridge?.getSnapshotState?.() || this.bridge?.collectState?.() || null
    for (const w of Array.isArray(snap?.workspaces) ? snap.workspaces : []) {
      addIfSafe(typeof w === 'string' ? w : w?.cwd)
    }
    for (const t of Array.isArray(snap?.tasks) ? snap.tasks : []) {
      addIfSafe(t?.cwd)
    }
    for (const s of [
      ...(this.cachedDiskSessions || []),
      ...(this.cachedAgySessions || []),
      ...(this.cachedExternalSessions || []),
    ]) {
      addIfSafe(s?.cwd)
    }
    return [...out]
  }

  resolveFsRootCwd(cwd = '', agentId = '') {
    const explicit = this.expandUserPath(cwd)
    if (explicit) return explicit
    const targetId = String(agentId || '').trim()
    if (targetId) {
      const liveAgent = this.bridge?.agents?.get?.(targetId)
      const liveCwd = liveAgent?.session?.header?.cwd || liveAgent?.session?.cwd || liveAgent?.cwd
      if (liveCwd) return String(liveCwd).trim()
      const cachedSess =
        (this.cachedDiskSessions || []).find(s => s.id === targetId) ||
        (this.cachedAgySessions || []).find(s => s.id === targetId) ||
        (this.cachedExternalSessions || []).find(s => s.id === targetId)
      if (cachedSess?.cwd) return String(cachedSess.cwd).trim()
    }
    if (this.config?.defaultWorkspace) return String(this.config.defaultWorkspace).trim()
    if (this.config?.defaultCwd) return String(this.config.defaultCwd).trim()
    const firstLive = this.bridge?.agents?.list?.()?.[0]
    const firstCwd = firstLive?.session?.header?.cwd || firstLive?.session?.cwd || firstLive?.cwd
    if (firstCwd) return String(firstCwd).trim()
    return process.cwd()
  }

  resolveExtraArtifactRoots() {
    const roots = new Set([
      ...this.collectTrustedWorkspaceRoots(),
      ...getBuiltinAgentTempRoots(),
      ...discoverDoubaoSessionRoots(getDoubaoDataRoot(this.config?.doubaoHome || '')),
      getDoubaoChatsDir(),
      ...(Array.isArray(this.config?.antigravityBrainDirs) ? this.config.antigravityBrainDirs : []),
      ...(Array.isArray(this.config?.extraMediaDirs) ? this.config.extraMediaDirs : []),
    ].filter(Boolean))
    return [...roots]
  }

  /**
   * Security boundary for file read/stream/HLS requests:
   * - Never blindly trusts arbitrary client-supplied `cwd` (closes mediaTicket cwd=~/Documents escape).
   * - Never promotes overbroad roots (`~`, `/`, `/Users`, `C:\`) into blanket readable roots.
   * - Admin `op === 'list'` explicitly sets `allowBrowseOutsideWorkspaces: true` for the new-task directory picker.
   */
  async resolveTrustedFsRootCwd(cwd = '', agentId = '', { allowBrowseOutsideWorkspaces = false } = {}) {
    if (allowBrowseOutsideWorkspaces) {
      return { rootCwd: this.resolveFsRootCwd(cwd, agentId), denied: false }
    }
    const home = homedir()
    const homeReal = await realpath(home).catch(() => resolve(home))
    const found = this.findSessionByAgentId(agentId)
    const rawSessionCwd =
      found?.liveAgent?.session?.header?.cwd ||
      found?.liveAgent?.session?.cwd ||
      found?.liveAgent?.cwd ||
      found?.session?.cwd ||
      ''
    const safeSessionCwd =
      rawSessionCwd && !isOverbroadWorkspaceRoot(rawSessionCwd, { homeRoot: homeReal })
        ? resolve(this.expandUserPath(rawSessionCwd))
        : ''

    const explicit = this.expandUserPath(cwd)
    if (!explicit) {
      if (safeSessionCwd) return { rootCwd: safeSessionCwd, denied: false }
      const trusted = this.collectTrustedWorkspaceRoots()
      if (trusted.length > 0) return { rootCwd: trusted[0], denied: false }
      const fallback = this.resolveFsRootCwd('', agentId)
      if (fallback && !isOverbroadWorkspaceRoot(fallback, { homeRoot: homeReal })) {
        return { rootCwd: fallback, denied: false }
      }
      return { rootCwd: '', denied: false }
    }

    const explicitResolved = resolve(explicit)
    const explicitReal = await realpath(explicitResolved).catch(() => explicitResolved)
    if (isOverbroadWorkspaceRoot(explicitReal, { homeRoot: homeReal })) {
      return { rootCwd: safeSessionCwd, denied: true }
    }

    const trustedRoots = [...this.collectTrustedWorkspaceRoots(), ...this.resolveExtraArtifactRoots()]
    const isCaseInsensitive = process.platform === 'darwin' || process.platform === 'win32'
    const normCand = normalizeComparableFilePath(explicitReal, homeReal)
    const candKey = isCaseInsensitive ? normCand.toLowerCase() : normCand

    for (const tr of trustedRoots) {
      if (!tr || isOverbroadWorkspaceRoot(tr, { homeRoot: homeReal })) continue
      const trReal = await realpath(tr).catch(() => resolve(tr))
      const normTr = normalizeComparableFilePath(trReal, homeReal)
      const trKey = isCaseInsensitive ? normTr.toLowerCase() : normTr
      if (candKey === trKey || candKey.startsWith(`${trKey}/`)) {
        return { rootCwd: explicitReal, denied: false }
      }
    }

    // Client supplied a `cwd` outside every registered workspace & agent temp zone:
    // drop untrusted `cwd` so relative paths fail 403, while absolute paths can still pass Zone 1/2/3 verification.
    return { rootCwd: safeSessionCwd, denied: true }
  }

  async _scanAntigravityConvReferencedPaths(rawConvId) {
    const cleanId = String(rawConvId || '').trim()
    if (!cleanId || cleanId.includes('..') || cleanId.includes('/') || cleanId.includes('\\')) return []
    const brainDirs = Array.isArray(this.config?.antigravityBrainDirs) && this.config.antigravityBrainDirs.length > 0
      ? this.config.antigravityBrainDirs
      : getDefaultAntigravityBrainDirs()
    const home = homedir()

    for (const brainDir of brainDirs) {
      if (!brainDir) continue
      const convDir = join(brainDir, cleanId)
      const logCandidates = [
        join(convDir, '.system_generated', 'logs', 'transcript.jsonl'),
        join(convDir, '.system_generated', 'logs', 'transcript_full.jsonl'),
      ]
      let transcriptFile = ''
      let transcriptStat = null
      for (const cand of logCandidates) {
        try {
          const st = await stat(cand)
          if (st.isFile() && st.size > 0) {
            transcriptFile = cand
            transcriptStat = st
            break
          }
        } catch { }
      }
      if (!transcriptFile && !existsSync(convDir)) continue

      const cacheKey = `${convDir}:${transcriptStat ? `${Math.round(transcriptStat.mtimeMs)}:${transcriptStat.size}` : 'no-log'}`
      const cached = this.sessionRefPathCache.get(cacheKey)
      if (cached) return cached

      const extracted = new Set()
      const scanText = txt => {
        for (const p of extractLocalFilePathsFromText(txt, home)) {
          extracted.add(p)
        }
      }

      if (transcriptFile && transcriptStat && transcriptStat.size <= 16 * 1024 * 1024) {
        try {
          const raw = await readFile(transcriptFile, 'utf8')
          for (const line of raw.split(/\r?\n/)) {
            if (!line) continue
            try {
              const obj = JSON.parse(line)
              if (typeof obj.content === 'string') scanText(obj.content)
              if (Array.isArray(obj.media)) {
                for (const m of obj.media) {
                  if (m?.uri) scanText(String(m.uri))
                }
              }
              if (Array.isArray(obj.tool_calls)) {
                scanText(JSON.stringify(obj.tool_calls))
              }
            } catch {
              scanText(line)
            }
          }
        } catch { }
      }

      // Also scan top-level markdown artifacts (e.g. walkthrough.md / implementation_plan.md) in this conversation
      try {
        const entries = await readdir(convDir, { withFileTypes: true })
        for (const ent of entries) {
          if (!ent.isFile() || !/\.(md|markdown|html)$/i.test(ent.name)) continue
          const fp = join(convDir, ent.name)
          try {
            const st = await stat(fp)
            if (st.size <= 512 * 1024) {
              scanText(await readFile(fp, 'utf8'))
            }
          } catch { }
        }
      } catch { }

      const list = [...extracted]
      this.sessionRefPathCache.set(cacheKey, list)
      while (this.sessionRefPathCache.size > 40) {
        const oldest = this.sessionRefPathCache.keys().next().value
        this.sessionRefPathCache.delete(oldest)
      }
      return list
    }
    return []
  }

  /**
   * Zone 3 (Plan A): Collect canonical local file paths authentically mentioned in this session's
   * local transcript / artifacts / tool outputs. Never trusts client-supplied strings.
   */
  async collectSessionReferencedFiles(agentId = '') {
    const targetId = String(agentId || '').trim()
    const result = new Set()
    if (!targetId) return result

    const home = homedir()
    const isCaseInsensitive = process.platform === 'darwin' || process.platform === 'win32'
    const rawCandidates = new Set()
    const addText = text => {
      for (const p of extractLocalFilePathsFromText(text, home)) {
        rawCandidates.add(p)
      }
    }
    const addPath = p => {
      const norm = normalizeComparableFilePath(p, home)
      if (norm && /^(?:\/|[a-z]:\/)/i.test(norm)) rawCandidates.add(norm)
    }

    const found = this.findSessionByAgentId(targetId)
    const sess = found?.session || null
    if (sess) {
      if (Array.isArray(sess.artifacts)) {
        for (const a of sess.artifacts) {
          if (a?.path) addPath(a.path)
        }
      }
      if (Array.isArray(sess.changedFiles)) {
        for (const cf of sess.changedFiles) {
          if (cf?.path) addPath(cf.path)
        }
      }
      if (typeof sess.lastOutput === 'string') addText(sess.lastOutput)
      if (Array.isArray(sess.transcript)) {
        for (const m of sess.transcript) {
          if (!m || typeof m !== 'object') continue
          if (typeof m.text === 'string') addText(m.text)
          if (Array.isArray(m.artifacts)) {
            for (const a of m.artifacts) {
              if (a?.path) addPath(a.path)
            }
          }
          if (Array.isArray(m.tools)) {
            for (const tl of m.tools) {
              if (tl?.commandLine) addText(tl.commandLine)
              if (tl?.summary) addText(tl.summary)
            }
          }
        }
      }
      if (Array.isArray(sess.log)) {
        for (const entry of sess.log) {
          if (!entry || typeof entry !== 'object') continue
          const d = entry.data
          if (typeof d === 'string') addText(d)
          else if (d && typeof d === 'object') {
            if (typeof d.text === 'string') addText(d.text)
            if (typeof d.content === 'string') addText(d.content)
            if (typeof d.output === 'string') addText(d.output)
          }
        }
      }
    }

    if (isAntigravityIdeSessionId(targetId)) {
      const rawConvId = toRawConversationId(targetId)
      const diskRefs = await this._scanAntigravityConvReferencedPaths(rawConvId)
      for (const p of diskRefs) rawCandidates.add(p)
    }

    for (const p of rawCandidates) {
      result.add(p)
      if (isCaseInsensitive) result.add(p.toLowerCase())
      try {
        const rp = await realpath(p)
        const normReal = normalizeComparableFilePath(rp, home)
        if (normReal) {
          result.add(normReal)
          if (isCaseInsensitive) result.add(normReal.toLowerCase())
        }
      } catch { }
    }
    return result
  }

  async collectPrewarmedWalkthroughs(tasks = []) {
    const prewarmed = []
    if (!Array.isArray(tasks) || tasks.length === 0) return prewarmed
    const extraRoots = this.resolveExtraArtifactRoots()
    for (const task of tasks) {
      if (task?.ownerMemberId) continue
      if (prewarmed.length >= 2) break
      const arts = Array.isArray(task?.artifacts) ? task.artifacts : []
      for (const art of arts) {
        if (prewarmed.length >= 2) break
        const artName = String(art?.name || '').toLowerCase()
        const artPath = String(art?.path || '').trim()
        if (!artPath || (artName !== 'walkthrough.md' && artName !== 'board.md')) continue
        const mtimeKey = Number(art.mtimeMs || art.updatedAt) || 0
        if (mtimeKey > 0 && this.prewarmedArtifactMtimes.get(artPath) === mtimeKey) continue
        try {
          const meta = await readWorkspaceFileFastMeta(
            this.resolveFsRootCwd(task?.cwd || '', task?.id || ''),
            artPath,
            { extraRoots },
          )
          if (meta.ok && meta.kind === 'text' && typeof meta.content === 'string' && meta.size <= 128 * 1024) {
            const effectiveMtime = Number(meta.mtimeMs) || mtimeKey || Date.now()
            if (this.prewarmedArtifactMtimes.get(artPath) === effectiveMtime) continue
            this.prewarmedArtifactMtimes.set(artPath, effectiveMtime)
            while (this.prewarmedArtifactMtimes.size > 100) {
              const oldest = this.prewarmedArtifactMtimes.keys().next().value
              this.prewarmedArtifactMtimes.delete(oldest)
            }
            prewarmed.push({
              relPath: artPath,
              name: meta.name || 'walkthrough.md',
              ext: meta.ext || '.md',
              kind: 'text',
              mime: meta.mime || 'text/markdown; charset=utf-8',
              size: meta.size,
              mtimeMs: meta.mtimeMs,
              etag: meta.etag || '',
              content: meta.content,
            })
          }
        } catch {
          // ignore prewarm read error
        }
      }
    }
    return prewarmed
  }

  ensureWebRtcServer() {
    if (!this.webrtcServer) {
      this.webrtcServer = new WebRtcMediaServer({
        enablePublicStun: this.fetch === globalThis.fetch,
        onStreamRequest: (req, ctx = {}) => this.handleWebRtcStreamRequest(req, ctx),
        onDebug: msg => {
          if (/alert|closed by peer|shutdown|rejected/i.test(String(msg || ''))) {
            this.logger?.warn?.(`dsh-feishu: webrtc-p2p: ${msg}`)
          }
        },
      })
    }
    return this.webrtcServer
  }

  async handleWebRtcStreamRequest(req = {}, ctx = {}) {
    // Lock WebRTC P2P file stream strictly to the workspace cwd/agentId bound when the authenticated offer was created
    const lockedCwd = ctx.cwd || req.cwd || ''
    const lockedAgentId = ctx.agentId || req.agentId || ''
    const lockedMemberId = String(ctx.ownerMemberId || req.ownerMemberId || '').trim()
    if (lockedMemberId) {
      const memCwd = this.memberIsolation.resolveConfinedWorkspaceCwd(lockedMemberId, lockedCwd, ctx.memberSlug || req.memberSlug || '')
      if (!memCwd.ok) {
        return { ok: false, status: 403, error: memCwd.error || '无权访问该目录' }
      }
      const memberArtifactRoots = this.memberIsolation.resolveMemberOwnedAntigravityBrainRoots(
        lockedMemberId,
        lockedAgentId,
        this.config?.antigravityBrainDirs,
      )
      return prepareWorkspaceFileStream(memCwd.rootCwd, String(req.path || ''), {
        rangeHeader: String(req.rangeHeader || ''),
        thumb: Boolean(req.thumb),
        transcode: Boolean(req.transcode),
        fastPreview: Boolean(req.fastPreview),
        download: Boolean(req.download),
        raw: Boolean(req.raw),
        skipChunkCap: true,
        dshHome: memCwd.ctx?.dshHome || '',
        extraRoots: [],
        memberArtifactRoots,
        sessionReferencedFiles: new Set(),
        strictRootDenied: true,
        strictWorkspaceOnly: true,
        execImpl: this.execImpl,
      })
    }
    const { rootCwd, denied } = await this.resolveTrustedFsRootCwd(lockedCwd, lockedAgentId)
    const sessionReferencedFiles = await this.collectSessionReferencedFiles(lockedAgentId)
    return prepareWorkspaceFileStream(rootCwd, String(req.path || ''), {
      rangeHeader: String(req.rangeHeader || ''),
      thumb: Boolean(req.thumb),
      transcode: Boolean(req.transcode),
      fastPreview: Boolean(req.fastPreview),
      download: Boolean(req.download),
      raw: Boolean(req.raw),
      skipChunkCap: true,
      dshHome: this.config?.dshHome || '',
      extraRoots: this.resolveExtraArtifactRoots(),
      sessionReferencedFiles,
      strictRootDenied: denied,
      execImpl: this.execImpl,
    })
  }

  abortFastFsRequest(reqId) {
    const cleanId = String(reqId ?? '').trim()
    if (!cleanId) return
    this.abortedFsReqIds.add(cleanId)
    while (this.abortedFsReqIds.size > 500) {
      const oldest = this.abortedFsReqIds.values().next().value
      this.abortedFsReqIds.delete(oldest)
    }
    const inflight = this.inflightFsUploads.get(cleanId)
    if (inflight) {
      this.inflightFsUploads.delete(cleanId)
      try {
        inflight.abortController?.abort()
      } catch { }
      try {
        inflight.nodeStream?.destroy?.()
      } catch { }
    }
    for (let i = this.fsUploadSlotWaiters.length - 1; i >= 0; i -= 1) {
      if (this.fsUploadSlotWaiters[i]?.reqId === cleanId) {
        const [waiter] = this.fsUploadSlotWaiters.splice(i, 1)
        if (waiter?.timer) clearTimeout(waiter.timer)
        try {
          waiter?.resolve?.(false)
        } catch { }
      }
    }
  }

  async acquireFsUploadSlot(reqId, { priority = 0, waitTimeoutMs = this.fsUploadSlotWaitTimeoutMs } = {}) {
    if (this.disposed || this.abortedFsReqIds.has(reqId)) return false
    const limit = Math.max(1, Number(this.maxConcurrentFsUploads) || 2)
    if (this.activeFsUploadSlots < limit) {
      this.activeFsUploadSlots += 1
      return true
    }
    const prio = Number(priority) || 0
    return new Promise(resolve => {
      const waiter = { reqId, priority: prio, resolve, timer: null }
      const timeoutMs = Number(waitTimeoutMs) || 0
      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          const idx = this.fsUploadSlotWaiters.indexOf(waiter)
          if (idx >= 0) this.fsUploadSlotWaiters.splice(idx, 1)
          try {
            resolve(false)
          } catch { }
        }, timeoutMs)
        waiter.timer.unref?.()
      }
      // Insert ahead of lower-priority waiters so explicit user downloads (`priority=2`)
      // jump ahead of large background HLS segment prefetches (`priority=0`).
      const insertAt = this.fsUploadSlotWaiters.findIndex(w => (w?.priority || 0) < prio)
      if (insertAt >= 0) {
        this.fsUploadSlotWaiters.splice(insertAt, 0, waiter)
      } else {
        this.fsUploadSlotWaiters.push(waiter)
      }
    })
  }

  releaseFsUploadSlot() {
    while (this.fsUploadSlotWaiters.length > 0) {
      const next = this.fsUploadSlotWaiters.shift()
      if (!next) continue
      if (next.timer) clearTimeout(next.timer)
      if (this.disposed || this.abortedFsReqIds.has(next.reqId)) {
        try {
          next.resolve(false)
        } catch { }
        continue
      }
      try {
        next.resolve(true)
      } catch { }
      return
    }
    this.activeFsUploadSlots = Math.max(0, this.activeFsUploadSlots - 1)
  }

  async handleFastFsRequest(fsReq = {}) {
    const reqId = String(fsReq?.reqId ?? '').trim()
    if (!reqId || this.disposed || !this.config?.hubUrl) return
    if (this.handledFsReqIds.has(reqId) || this.abortedFsReqIds.has(reqId)) return
    this.handledFsReqIds.add(reqId)
    while (this.handledFsReqIds.size > 500) {
      const oldest = this.handledFsReqIds.values().next().value
      this.handledFsReqIds.delete(oldest)
    }
    const op = String(fsReq.op || 'read')
    const ownerMemberId = String(fsReq.ownerMemberId ?? '').trim()
    const memberSlug = String(fsReq.memberSlug ?? '').trim()
    let rootCwd = ''
    let strictRootDenied = false
    let memberDshHomeForFs = ''
    const targetUrl = `${this.config.hubUrl.replace(/\/+$/, '')}/api/fs-tunnel/${encodeURIComponent(reqId)}`
    if (ownerMemberId) {
      const memCwd = this.memberIsolation.resolveConfinedWorkspaceCwd(ownerMemberId, fsReq.cwd || '', memberSlug)
      if (!memCwd.ok) {
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ok: false,
              status: 403,
              error: memCwd.error || '无权访问该目录',
              hostId: this.config.hostId,
              agentId: fsReq.agentId || '',
            },
          }),
        }).catch(() => {})
        return
      }
      rootCwd = memCwd.rootCwd
      strictRootDenied = true
      memberDshHomeForFs = memCwd.ctx?.dshHome || ''
    } else {
      const resolvedRoot = await this.resolveTrustedFsRootCwd(fsReq.cwd, fsReq.agentId, {
        allowBrowseOutsideWorkspaces: op === 'list',
      })
      rootCwd = resolvedRoot.rootCwd
      strictRootDenied = resolvedRoot.denied
    }

    try {
      if (op === 'rtc_offer') {
        const rtcAns = await this.ensureWebRtcServer().acceptOffer(String(fsReq.sdp || ''), {
          cwd: rootCwd,
          agentId: fsReq.agentId || '',
          ...(ownerMemberId ? { ownerMemberId, memberSlug } : {}),
        })
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ...rtcAns,
              status: rtcAns.ok ? 200 : rtcAns.status || 400,
              hostId: this.config.hostId,
              agentId: fsReq.agentId || '',
            },
          }),
        })
        return
      }

      if (op === 'list') {
        const listed = await listWorkspaceFiles(rootCwd, String(fsReq.path || ''))
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ...listed,
              status: listed.ok ? 200 : listed.status || 400,
              hostId: this.config.hostId,
              agentId: fsReq.agentId || '',
            },
          }),
        })
        return
      }

      const extraRoots = ownerMemberId ? [] : this.resolveExtraArtifactRoots()
      const memberArtifactRoots = ownerMemberId
        ? this.memberIsolation.resolveMemberOwnedAntigravityBrainRoots(
            ownerMemberId,
            fsReq.agentId || '',
            this.config?.antigravityBrainDirs,
          )
        : []
      const sessionReferencedFiles = ownerMemberId ? new Set() : await this.collectSessionReferencedFiles(fsReq.agentId || '')
      const effectiveFsDshHome = ownerMemberId ? memberDshHomeForFs : (this.config?.dshHome || '')
      const strictWorkspaceOnly = Boolean(ownerMemberId)
      const scopedTicket = Boolean(fsReq.scopedTicket)

      if (op === 'read') {
        const readMeta = await readWorkspaceFileFastMeta(rootCwd, String(fsReq.path || ''), {
          extraRoots,
          memberArtifactRoots,
          sessionReferencedFiles,
          strictRootDenied,
          strictWorkspaceOnly,
          scopedTicket,
          execImpl: this.execImpl,
        })
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ...readMeta,
              status: readMeta.ok ? 200 : readMeta.status || 404,
              hostId: this.config.hostId,
              agentId: fsReq.agentId || '',
            },
          }),
        })
        return
      }

      if (op === 'hls_playlist') {
        const hlsPlaylist = await prepareWorkspaceHlsRequest(rootCwd, String(fsReq.path || ''), {
          item: 'index.m3u8',
          raw: Boolean(fsReq.raw),
          quality: String(fsReq.quality || ''),
          dshHome: effectiveFsDshHome,
          extraRoots,
          memberArtifactRoots,
          sessionReferencedFiles,
          strictRootDenied,
          strictWorkspaceOnly,
          scopedTicket,
          execImpl: this.execImpl,
        })
        if (this.abortedFsReqIds.has(reqId)) return
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ...hlsPlaylist,
              status: hlsPlaylist.ok ? 200 : hlsPlaylist.status || 404,
              hostId: this.config.hostId,
              agentId: fsReq.agentId || '',
            },
          }),
        })
        return
      }

      const streamRes =
        op === 'hls_segment'
          ? await prepareWorkspaceHlsRequest(rootCwd, String(fsReq.path || ''), {
            item: String(fsReq.segment || ''),
            raw: Boolean(fsReq.raw),
            quality: String(fsReq.quality || ''),
            dshHome: effectiveFsDshHome,
            extraRoots,
            memberArtifactRoots,
            sessionReferencedFiles,
            strictRootDenied,
            strictWorkspaceOnly,
            scopedTicket,
            execImpl: this.execImpl,
          })
          : await openWorkspaceFileStream(rootCwd, String(fsReq.path || ''), {
            rangeHeader: String(fsReq.rangeHeader || ''),
            ifNoneMatch: String(fsReq.ifNoneMatch || ''),
            thumb: Boolean(fsReq.thumb),
            transcode: Boolean(fsReq.transcode),
            fastPreview: Boolean(fsReq.fastPreview),
            download: Boolean(fsReq.download),
            raw: Boolean(fsReq.raw),
            dshHome: effectiveFsDshHome,
            extraRoots,
            memberArtifactRoots,
            sessionReferencedFiles,
            strictRootDenied,
            strictWorkspaceOnly,
            scopedTicket,
            execImpl: this.execImpl,
          })
      if (this.abortedFsReqIds.has(reqId)) return
      const { buffer, createBodyStream, ...metaRest } = streamRes
      const metaHeader = Buffer.from(
        JSON.stringify({
          ...metaRest,
          hostId: this.config.hostId,
          agentId: fsReq.agentId || '',
        }),
        'utf8',
      ).toString('base64url')
      if (typeof createBodyStream === 'function' && Number(metaRest.byteLength) > 0) {
        const uploadPriority = fsReq.download ? 2 : (op === 'hls_segment' ? 0 : 1)
        const acquired = await this.acquireFsUploadSlot(reqId, { priority: uploadPriority })
        if (!acquired || this.disposed || this.abortedFsReqIds.has(reqId)) {
          if (acquired) {
            this.releaseFsUploadSlot()
          } else if (!this.disposed && !this.abortedFsReqIds.has(reqId)) {
            await this.fetch(targetUrl, {
              method: 'POST',
              headers: this.headers(),
              body: JSON.stringify({
                meta: {
                  ok: false,
                  status: 503,
                  hostId: this.config.hostId,
                  error: '电脑端文件传输队列繁忙，请稍后重试',
                },
              }),
            }).catch(() => {})
          }
          return
        }
        const nodeStream = createBodyStream()
        const abortController = new AbortController()
        this.inflightFsUploads.set(reqId, { abortController, nodeStream })
        const byteLen = Number(metaRest.byteLength) || 0
        const baseUploadTimeout = Math.max(1_000, Number(this.fsUploadTimeoutMs) || 90_000)
        const hardTimeoutMs = Math.max(
          baseUploadTimeout,
          Math.min(180_000, Math.ceil(byteLen / (64 * 1024)) * 1000 + 30_000),
        )
        const configuredStall = Number(this.fsUploadStallTimeoutMs) || 35_000
        // Fail fast (20s) on small <=4 MiB download slices so mobile resumes promptly on proxy hiccups,
        // while keeping longer grace for large >4 MiB HLS segments (respecting small test overrides too).
        const stallTimeoutMs = Math.max(
          500,
          byteLen > 0 && byteLen <= 4 * 1024 * 1024 ? Math.min(configuredStall, 20_000) : configuredStall,
        )
        let hardTimer = null
        let stallTimer = null
        let timedOutReason = ''
        const resetStallTimer = () => {
          if (stallTimer) clearTimeout(stallTimer)
          stallTimer = setTimeout(() => {
            timedOutReason = `fs-tunnel upload stalled (${Math.round(stallTimeoutMs / 1000)}s)`
            try { abortController.abort(new Error(timedOutReason)) } catch { }
            try { nodeStream.destroy?.() } catch { }
          }, stallTimeoutMs)
          stallTimer.unref?.()
        }
        hardTimer = setTimeout(() => {
          timedOutReason = `fs-tunnel upload timeout (${Math.round(hardTimeoutMs / 1000)}s)`
          try { abortController.abort(new Error(timedOutReason)) } catch { }
          try { nodeStream.destroy?.() } catch { }
        }, hardTimeoutMs)
        hardTimer.unref?.()
        resetStallTimer()
        try {
          const webStream = Readable.toWeb(nodeStream)
          const trackedBody = typeof TransformStream === 'function'
            ? webStream.pipeThrough(
                new TransformStream({
                  transform(chunk, controller) {
                    resetStallTimer()
                    controller.enqueue(chunk)
                  },
                }),
              )
            : webStream
          await this.fetch(targetUrl, {
            method: 'POST',
            headers: this.headers({
              'content-type': 'application/octet-stream',
              'content-length': String(metaRest.byteLength),
              'x-fs-meta': metaHeader,
            }),
            body: trackedBody,
            duplex: 'half',
            signal: abortController.signal,
          })
        } catch (uploadErr) {
          nodeStream.destroy?.()
          if (!this.disposed && !this.abortedFsReqIds.has(reqId)) {
            const errMsg = timedOutReason || safeError(uploadErr)
            this.logger?.warn?.(`dsh-feishu: fs-tunnel upload failed (${reqId}): ${errMsg}`)
            // Notify Hub promptly so mobile clients retry immediately instead of stalling 60s at 0%
            const errAc = new AbortController()
            const errTimer = setTimeout(() => errAc.abort(), 5_000)
            errTimer.unref?.()
            try {
              await this.fetch(targetUrl, {
                method: 'POST',
                headers: this.headers(),
                body: JSON.stringify({
                  meta: {
                    ok: false,
                    status: 502,
                    hostId: this.config.hostId,
                    error: `电脑端文件流上传中断：${errMsg}`,
                  },
                }),
                signal: errAc.signal,
              })
            } catch {
              // ignore secondary error reporting failure
            } finally {
              clearTimeout(errTimer)
            }
          }
        } finally {
          if (hardTimer) clearTimeout(hardTimer)
          if (stallTimer) clearTimeout(stallTimer)
          this.inflightFsUploads.delete(reqId)
          this.releaseFsUploadSlot()
        }
        return
      }
      const fallbackBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0)
      await this.fetch(targetUrl, {
        method: 'POST',
        headers: this.headers({
          'content-type': 'application/octet-stream',
          'content-length': String(fallbackBuf.length),
          'x-fs-meta': metaHeader,
        }),
        body: fallbackBuf,
      })
    } catch (error) {
      if (this.abortedFsReqIds.has(reqId)) return
      try {
        await this.fetch(targetUrl, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            meta: {
              ok: false,
              status: 500,
              hostId: this.config.hostId,
              error: safeError(error),
            },
          }),
        })
      } catch {
        // ignore tunnel error reporting failure
      }
    }
  }

  async ensureIdentity() {
    if (this.identity) return this.identity
    try {
      const loaded = await loadOrCreateHostIdentity(this.config.dshHome)
      this.identity = {
        publicKey: loaded.publicKey,
        fingerprint: loaded.fingerprint,
      }
    } catch (error) {
      this.logger?.warn?.(`dsh-feishu: loadOrCreateHostIdentity failed: ${safeError(error)}`)
    }
    return this.identity
  }

  resetHeartbeatSyncAnchor() {
    this.lastAckedBridgeStateSig = ''
    this.lastRawBridgeStateSig = ''
    this.lastAckedTaskSigs.clear()
    this.lastAckedTaskOrder = []
    this.lastAckedMetaSig = ''
  }

  buildCompactedRedactedBridgeStateCached(bridgeState, now = Date.now()) {
    if (!bridgeState || typeof bridgeState !== 'object') return bridgeState
    const rawTasks = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    const recentActiveCutoffMs = now - 60 * 60 * 1000
    const topRecentTaskIds = pickTopRecentTaskIds(rawTasks, 8)
    const seenIds = new Set()
    const tasks = rawTasks.map((task, taskIdx) => {
      if (!task || typeof task !== 'object') return task
      const isRunningOrApproval = task.status === 'running' || task.status === 'approval'
      const taskRecentTs = getTaskRecentTimestamp(task)
      const isHotSession =
        isRunningOrApproval ||
        Boolean(task.pinned) ||
        topRecentTaskIds.has(task.id) ||
        taskIdx < 6 ||
        taskRecentTs >= recentActiveCutoffMs
      const tid = String(task.id || '')
      if (tid) seenIds.add(tid)
      const isWithin24h = taskRecentTs > 0 && now - taskRecentTs < 24 * 60 * 60 * 1000
      const rawKey = tid ? `${computeSingleTaskSig(task)}|h=${isHotSession ? 1 : 0}|w24=${isWithin24h ? 1 : 0}` : ''
      const cached = tid ? this.outboundTaskCache.get(tid) : null
      if (cached && cached.rawKey === rawKey) {
        return cached.task
      }
      const nextTask = redactOutboundTask(compactSingleTaskForHeartbeat(task, { isHotSession, isWithin24h }))
      if (tid) {
        this.outboundTaskCache.set(tid, { rawKey, task: nextTask })
      }
      return nextTask
    })
    for (const k of this.outboundTaskCache.keys()) {
      if (!seenIds.has(k)) this.outboundTaskCache.delete(k)
    }
    while (this.outboundTaskCache.size > 200) {
      const oldest = this.outboundTaskCache.keys().next().value
      if (!oldest) break
      this.outboundTaskCache.delete(oldest)
    }
    return {
      ...bridgeState,
      tasks,
      approvals: redactOutboundApprovals(bridgeState.approvals),
    }
  }

  computeBridgeStateSig(bridgeState = {}) {
    const tasksSig = Array.isArray(bridgeState.tasks)
      ? bridgeState.tasks.map(computeSingleTaskSig).join('|')
      : ''
    const appSig = Array.isArray(bridgeState.approvals)
      ? bridgeState.approvals
        .map(a => `${a.code}:${a.kind || ''}:${Array.isArray(a.questions) ? a.questions.length : 0}:${a.promptTitle || ''}:${a.reason || ''}`)
        .join('|')
      : ''
    const wsCount = Array.isArray(bridgeState.workspaces) ? bridgeState.workspaces.length : 0
    const pluginsSig = Array.isArray(bridgeState.antigravityPlugins)
      ? bridgeState.antigravityPlugins.map(p => `${p.dir}:${p.enabled ? 1 : 0}:${p.version || ''}`).join('|')
      : ''
    const paPluginsSig = Array.isArray(bridgeState.pocketagentsPlugins)
      ? bridgeState.pocketagentsPlugins.map(p => `${p.id}:${p.enabled ? 1 : 0}:${p.installedSha || ''}:${p.version || ''}:${(p.prerequisiteChecks || []).map(c => `${c.id}=${c.ok ? 1 : 0}`).join(',')}`).join('|')
      : ''
    const agySt = bridgeState.antigravityStatus
    const agyStatusSig = agySt
      ? `${agySt.mode || ''}:${agySt.hasCli ? 1 : 0}:${agySt.cliAuthenticated === true ? 1 : agySt.cliAuthenticated === false ? 0 : -1}:${agySt.installing ? 1 : 0}:${agySt.installError || ''}`
      : ''
    const permPol = bridgeState.permissionPolicy
    const permPolSig = permPol
      ? `${permPol.updatedAt || 0}:${permPol.defaultMode || ''}:${Object.keys(permPol.harnesses || {}).length}:${Object.keys(permPol.conversations || {}).length}`
      : ''
    const rawSig = `${bridgeState.agentVersion || ''}:${Boolean(bridgeState.remoteActive)}:${Boolean(bridgeState.feishuConnected)}:${wsCount}:${tasksSig}#${appSig}#${pluginsSig}#${paPluginsSig}#${agyStatusSig}#${permPolSig}`
    return createHash('sha1').update(rawSig).digest('hex')
  }

  applyAgyAcpErrorOverlay(rawAgySess, acpErr, now = Date.now()) {
    if (!rawAgySess || !acpErr) return rawAgySess
    const rawId = rawAgySess.rawId || toRawConversationId(rawAgySess.id)
    const errAt = Number(acpErr.at || 0)
    const expired = !errAt || now - errAt > 15 * 60_000
    const alreadyHasDiskError = Boolean(
      rawAgySess.lastError && Number(rawAgySess.lastInterruptedAt || 0) >= errAt - 2000,
    )
    const alreadyConcluded =
      rawAgySess.turnState === 'conclusion' && Number(rawAgySess.lastConclusionAt || 0) >= errAt - 2000
    const newerUserPromptOnDisk = Number(rawAgySess.lastUserInputAt || 0) > errAt + 2000
    const diskIsActive = rawAgySess.status === 'running' || rawAgySess.status === 'approval'
    if (expired || alreadyHasDiskError || alreadyConcluded || newerUserPromptOnDisk || diskIsActive) {
      if (rawId) this.agyAcpClient?.clearTurnError?.(rawId)
      return rawAgySess
    }
    const errText =
      acpErr.rawError && !acpErr.model && rawAgySess.model
        ? formatAntigravityTurnErrorNotice(acpErr.rawError, rawAgySess.model)
        : String(acpErr.text || '').trim()
    if (!errText) return rawAgySess
    const baseTranscript = Array.isArray(rawAgySess.transcript) ? rawAgySess.transcript : []
    const alreadyAppended = baseTranscript.some(m => m?.isErrorNotice && m.text === errText)
    const nextTranscript = alreadyAppended
      ? baseTranscript
      : [
        ...baseTranscript,
        {
          index: baseTranscript.length,
          role: 'assistant',
          text: errText,
          isErrorNotice: true,
          isToolStepOnly: false,
          waitingForInput: false,
          thinking: '',
          tools: [],
          toolCalls: [],
          time: errAt,
        },
      ]
    const nextAt = Math.max(Number(rawAgySess.lastActivity || 0), errAt)
    return {
      ...rawAgySess,
      transcript: nextTranscript,
      messageCount: Math.max(Number(rawAgySess.messageCount || 0), nextTranscript.length),
      status: 'idle',
      isMidTurn: false,
      turnState: 'interrupted',
      statusLabel: '⚠️ 执行中断',
      lastInterruptedAt: errAt,
      lastError: errText,
      lastOutput: errText.slice(0, 400),
      runningSummary: errText.slice(0, 200),
      lastActivity: nextAt,
      updatedAt: Math.max(Number(rawAgySess.updatedAt || 0), errAt),
      sessionRev: `${rawAgySess.sessionRev || ''}:acperr-${errAt}`,
    }
  }

  async tick() {
    if (this.disposed || !this.config.hubUrl) return
    if (this.polling) {
      if (this.timer) this.pendingRetick = true
      // 等待正在进行的这一轮结束，避免调用方被告知「已刷新」却拿到旧状态
      if (this.inflightTick) await this.inflightTick
      return
    }
    this.polling = true
    let resolveInflight = null
    this.inflightTick = new Promise(resolve => { resolveInflight = resolve })
    let executedAny = false
    let resultsToSend = []
    let resultsCommitted = false
    try {
      // Stamp snapshot capture time & monotonic sequence BEFORE reading disk/RPC so out-of-order slow captures are detected
      const capturedAt = Date.now()
      const seq = ++this.heartbeatSeq
      const syncMeta = {
        bootId: this.bootId,
        bootEpochMs: this.bootEpochMs,
        seq,
        capturedAt,
      }
      const identity = await this.ensureIdentity()
      const forceDshRefresh = Boolean(this.forceRefreshDshNextTick)
      this.forceRefreshDshNextTick = false
      const dshStats = await this.refreshDshStats(forceDshRefresh)
      const bridgeState = this.bridge.getSnapshotState()
      for (const t of bridgeState.tasks || []) {
        decorateTaskMetadata(t, { isLiveDsh: true, now: capturedAt })
      }
      const dshPinnedSet = this.config?.dshHome
        ? (await readDshWorkspaceStorage(this.config.dshHome)).pinnedSet
        : new Set()
      const hostPinnedMap = this.config?.dshHome
        ? await readHostPinnedSessionsMap(this.config.dshHome)
        : {}
      for (const t of bridgeState.tasks || []) {
        if (t && t.id) {
          t.pinned = dshPinnedSet.has(t.id)
        }
      }
      const existingIds = new Set((bridgeState.tasks || []).map(t => t.id))
      const wsSet = new Set(Array.isArray(bridgeState.workspaces) ? bridgeState.workspaces : [])
      if (!Array.isArray(bridgeState.approvals)) bridgeState.approvals = []
      const existingDshCodes = new Set(bridgeState.approvals.map(a => String(a?.code || '').toUpperCase()))
      const existingDshCallIds = new Set(
        bridgeState.approvals.map(a => `${a?.agentId || ''}:${a?.callId || ''}`).filter(k => !k.endsWith(':')),
      )
      const liveDshApprovalByCallKey = new Map()
      const liveDshApprovalByAgentId = new Map()
      for (const liveApp of bridgeState.approvals) {
        if (liveApp?.code) {
          const matchedLiveTask = (bridgeState.tasks || []).find(t => t.id === liveApp.agentId) || null
          this.recentDshApprovals.set(String(liveApp.code).toUpperCase(), {
            session: matchedLiveTask,
            approval: liveApp,
          })
          if (liveApp.agentId && liveApp.callId) {
            liveDshApprovalByCallKey.set(`${liveApp.agentId}:${liveApp.callId}`, liveApp)
          }
          if (liveApp.agentId) {
            liveDshApprovalByAgentId.set(liveApp.agentId, liveApp)
          }
        }
      }

      // Priority 1: Live DSH ACP native `session/request_permission` approvals
      const acpDshApprovals = this.dshAcpRunner?.getPendingApprovals?.() || []
      for (const acpApp of acpDshApprovals) {
        if (!acpApp?.code) continue
        const upperCode = String(acpApp.code).toUpperCase()
        const callKey = `${acpApp.agentId || ''}:${acpApp.callId || ''}`
        if (this.settledDshApprovals.has(upperCode)) continue
        if (acpApp.callId && this.settledDshCallKeys.has(callKey)) continue
        const matchedTask =
          (bridgeState.tasks || []).find(t => t.id === acpApp.agentId) ||
          (this.cachedDiskSessions || []).find(t => t.id === acpApp.agentId) ||
          null
        this.recentDshApprovals.set(upperCode, {
          session: matchedTask,
          approval: acpApp,
        })
        if (!existingDshCodes.has(upperCode) && (!acpApp.callId || !existingDshCallIds.has(callKey))) {
          bridgeState.approvals.push(acpApp)
          existingDshCodes.add(upperCode)
          if (acpApp.callId) existingDshCallIds.add(callKey)
        }
        if (acpApp.agentId && acpApp.callId) liveDshApprovalByCallKey.set(callKey, acpApp)
        if (acpApp.agentId) liveDshApprovalByAgentId.set(acpApp.agentId, acpApp)
      }

      // Priority 2: Live DSH Desktop in-process bridge IPC interactions (before disk fallback scan)
      if (this.config?.dshHome) {
        bridgeState.dshDesktopBridge = await readDesktopBridgeStatus(this.config.dshHome, { now: capturedAt })
        const ipcItems = await readPendingDshInteractions(this.config.dshHome)
        for (const ipcApp of ipcItems) {
          if (!ipcApp?.code) continue
          const upperCode = String(ipcApp.code).toUpperCase()
          const callKey = `${ipcApp.agentId || ''}:${ipcApp.callId || ''}`
          if (this.settledDshApprovals.has(upperCode)) continue
          if (ipcApp.callId && this.settledDshCallKeys.has(callKey)) continue
          const matchedTask =
            (bridgeState.tasks || []).find(t => t.id === ipcApp.agentId) ||
            (this.cachedDiskSessions || []).find(t => t.id === ipcApp.agentId) ||
            null
          this.recentDshApprovals.set(upperCode, {
            session: matchedTask,
            approval: ipcApp,
          })
          if (!existingDshCodes.has(upperCode) && (!ipcApp.callId || !existingDshCallIds.has(callKey))) {
            bridgeState.approvals.push(ipcApp)
            existingDshCodes.add(upperCode)
            if (ipcApp.callId) existingDshCallIds.add(callKey)
          }
          if (ipcApp.agentId && ipcApp.callId) liveDshApprovalByCallKey.set(callKey, ipcApp)
          if (ipcApp.agentId && !liveDshApprovalByAgentId.has(ipcApp.agentId)) {
            liveDshApprovalByAgentId.set(ipcApp.agentId, ipcApp)
          }
        }
      }

      // Priority 3: Disk-scanned DSH sessions (prefer live ACP / Desktop Bridge approval over disk fallback)
      if (Array.isArray(this.cachedDiskSessions) && this.cachedDiskSessions.length > 0) {
        for (const ds of this.cachedDiskSessions) {
          decorateTaskMetadata(ds, { isLiveDsh: false, now: capturedAt })
          const liveAppForSession =
            (ds.pendingApproval?.callId && liveDshApprovalByCallKey.get(`${ds.id}:${ds.pendingApproval.callId}`)) ||
            liveDshApprovalByAgentId.get(ds.id) ||
            null
          if (liveAppForSession) {
            ds.pendingApproval = liveAppForSession
            ds.status = 'approval'
            ds.turnState = 'approval'
            ds.statusLabel = liveAppForSession.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
          } else if (ds.pendingApproval?.code) {
            const diskApp = ds.pendingApproval
            const upperCode = String(diskApp.code).toUpperCase()
            const diskCallKey = diskApp.callId ? `${diskApp.agentId || ds.id}:${diskApp.callId}` : ''
            if (this.settledDshApprovals.has(upperCode) || (diskCallKey && this.settledDshCallKeys.has(diskCallKey))) {
              ds.pendingApproval = null
              if (ds.status === 'approval') {
                ds.status = 'running'
                ds.turnState = 'running'
                ds.statusLabel = '🟢 运行中'
              }
            } else {
              ds.status = 'approval'
              ds.turnState = 'approval'
              ds.statusLabel = diskApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
              this.recentDshApprovals.set(upperCode, {
                session: ds,
                approval: diskApp,
              })
              while (this.recentDshApprovals.size > 200) {
                const oldestKey = this.recentDshApprovals.keys().next().value
                this.recentDshApprovals.delete(oldestKey)
              }
              const callKey = `${diskApp.agentId || ds.id}:${diskApp.callId || ''}`
              if (!existingDshCodes.has(upperCode) && (!diskApp.callId || !existingDshCallIds.has(callKey))) {
                bridgeState.approvals.push(diskApp)
                existingDshCodes.add(upperCode)
                if (diskApp.callId) existingDshCallIds.add(callKey)
              }
            }
          }
          if (!existingIds.has(ds.id)) {
            bridgeState.tasks.push(ds)
            existingIds.add(ds.id)
          } else if (ds.pendingApproval && !this.settledDshApprovals.has(String(ds.pendingApproval.code || '').toUpperCase())) {
            const existingTask = (bridgeState.tasks || []).find(t => t.id === ds.id)
            if (existingTask && !existingTask.pendingApproval) {
              existingTask.pendingApproval = ds.pendingApproval
              existingTask.status = 'approval'
              existingTask.turnState = 'approval'
              existingTask.statusLabel =
                ds.pendingApproval.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
            }
          }
          if (ds.cwd) wsSet.add(ds.cwd)
        }
      }
      for (const [agentId, liveApp] of liveDshApprovalByAgentId.entries()) {
        const matchedTask = (bridgeState.tasks || []).find(t => t.id === agentId)
        if (matchedTask && !matchedTask.pendingApproval) {
          matchedTask.pendingApproval = liveApp
          matchedTask.status = 'approval'
          matchedTask.turnState = 'approval'
          matchedTask.statusLabel = liveApp.kind === 'question' ? '⏳ 待你选择' : '⏳ 待你授权'
        }
      }
      if (Array.isArray(this.cachedAgySessions) && this.cachedAgySessions.length > 0) {
        if (!Array.isArray(bridgeState.approvals)) bridgeState.approvals = []
        const existingCodes = new Set(bridgeState.approvals.map(a => a.code))
        const acpOverlays = this.agyAcpClient?.getActiveOverlays?.() || {
          runningByRawId: new Map(),
          approvals: [],
          errorByRawId: new Map(),
        }
        const acpApprovalByRawId = new Map()
        for (const rawAcpApp of acpOverlays.approvals || []) {
          const acpAgentId = rawAcpApp.agentId || (rawAcpApp.rawSessionId ? `agy-ide:${rawAcpApp.rawSessionId}` : '')
          const matchedCachedAgy = acpAgentId
            ? (this.cachedAgySessions || []).find(s => s && s.id === acpAgentId)
            : null
          const acpSharedOwner = acpAgentId
            ? this.memberIsolation.getSharedSessionOwner(acpAgentId, rawAcpApp.cwd || matchedCachedAgy?.cwd || '')
            : null
          if (acpSharedOwner?.deleted) continue
          const acpApp = acpSharedOwner ? { ...rawAcpApp, ownerMemberId: acpSharedOwner.ownerMemberId } : rawAcpApp
          if (acpApp.rawSessionId) acpApprovalByRawId.set(acpApp.rawSessionId, acpApp)
          if (acpApp.code) {
            this.recentAgyApprovals.set(acpApp.code.toUpperCase(), {
              session: matchedCachedAgy || null,
              approval: acpApp,
            })
            if (!existingCodes.has(acpApp.code) && !this.settledAgyApprovals.has(acpApp.code)) {
              bridgeState.approvals.push(acpApp)
              existingCodes.add(acpApp.code)
            }
          }
        }
        for (const rawAgySess of this.cachedAgySessions) {
          let agySess = { ...rawAgySess }
          const agySharedOwner = this.memberIsolation.getSharedSessionOwner(agySess.id, agySess.cwd)
          if (agySharedOwner?.deleted) continue
          if (agySharedOwner) {
            agySess.ownerMemberId = agySharedOwner.ownerMemberId
            agySess.memberWorkspaceRoot = agySharedOwner.workspaceRoot
          }
          const rawId = agySess.rawId || toRawConversationId(agySess.id)
          const acpTurn = rawId ? acpOverlays.runningByRawId.get(rawId) : null
          const acpApp = rawId ? acpApprovalByRawId.get(rawId) : null
          const acpErr = rawId ? acpOverlays.errorByRawId?.get(rawId) : null
          if (acpApp && !this.settledAgyApprovals.has(acpApp.code)) {
            agySess.pendingApproval = {
              ...acpApp,
              ...(agySharedOwner ? { ownerMemberId: agySharedOwner.ownerMemberId } : {}),
              title: agySess.title,
              project: agySess.project,
            }
            agySess.status = 'approval'
            agySess.turnState = 'approval'
            agySess.statusLabel = '⏳ 待审批'
            agySess.controlMode = 'managed'
          } else if (acpTurn) {
            agySess.status = 'running'
            agySess.turnState = 'running'
            agySess.statusLabel = '🟢 运行中'
            agySess.controlMode = 'managed'
            if (acpTurn.runningSummary) agySess.runningSummary = acpTurn.runningSummary
            if (acpTurn.updatedAt > (agySess.lastActivity || 0)) {
              agySess.lastActivity = acpTurn.updatedAt
              agySess.updatedAt = acpTurn.updatedAt
            }
          } else if (
            agySess.pendingApproval?.code
            && !this.settledAgyApprovals.has(agySess.pendingApproval.code)
          ) {
            // Antigravity Desktop Connect-RPC approval: evaluate real 3-layer permission policy + Always-Allow
            const pendingObj = {
              ...agySess.pendingApproval,
              ...(agySharedOwner ? { ownerMemberId: agySharedOwner.ownerMemberId } : {}),
              ...(Array.isArray(agySess.pendingApproval.options)
                ? { options: agySess.pendingApproval.options.map(o => (o && typeof o === 'object' ? { ...o } : o)) }
                : {}),
            }
            agySess.pendingApproval = pendingObj
            const upperCode = String(pendingObj.code).toUpperCase()
            const policyCtx = this.resolvePolicyStoreForSession(agySess.id, agySess.cwd)
            const activePolicyStore = policyCtx?.policyStore || null
            const policyDecision = activePolicyStore
              ? activePolicyStore.evaluateApproval({
                harness: 'antigravity-ide',
                conversationId: agySess.id,
                kind: pendingObj.kind || 'permission',
                toolName: pendingObj.toolName || 'tool',
                commandLine: pendingObj.commandLine || pendingObj.reason || '',
                cwd: policyCtx?.confinedWorkspaceRoot || agySess.cwd || '',
                ...(policyCtx?.confinedWorkspaceRoot ? { confinedWorkspaceRoot: policyCtx.confinedWorkspaceRoot } : {}),
              })
              : null
            if (policyDecision?.autoApprove && !policyCtx?.disabled) {
              if (!this.autoApprovingAgyCodes.has(upperCode)) {
                this.autoApprovingAgyCodes.add(upperCode)
                void executeAntigravityIdeAction(
                  {
                    type: 'approve',
                    code: upperCode,
                    optionIndex: 1,
                    agentId: agySess.id,
                    cwd: policyCtx?.confinedWorkspaceRoot || agySess.cwd,
                    pendingApproval: pendingObj,
                  },
                  {
                    execImpl: this.execImpl,
                    fetchImpl: this.fetch,
                    acpClient: this.agyAcpClient,
                    disableGuiFallback: Boolean(policyCtx?.isMember),
                  },
                ).then(res => {
                  if (res?.ok) {
                    this.settledAgyApprovals.add(upperCode)
                    activePolicyStore?.recordAutoApproval?.({
                      harness: 'antigravity-ide',
                      conversationId: agySess.id,
                      toolName: pendingObj.toolName || 'tool',
                      commandLine: pendingObj.commandLine || pendingObj.reason || '',
                      reason: policyDecision.autoReason,
                      mode: policyDecision.effectiveMode,
                    })
                    this.logger?.log?.(
                      `[dsh-feishu] ⚡ Auto-approved Antigravity Connect-RPC (${policyDecision.autoReason}/${policyDecision.effectiveMode}): ${String(pendingObj.commandLine || pendingObj.promptTitle || '').slice(0, 120)}`,
                    )
                    this.scheduleFollowUpTick?.(350)
                  }
                }).catch(() => {}).finally(() => {
                  setTimeout(() => this.autoApprovingAgyCodes.delete(upperCode), 4000).unref?.()
                })
              }
              agySess.pendingApproval = null
              agySess.status = 'running'
              agySess.turnState = 'running'
              agySess.statusLabel = '🟢 运行中'
              agySess.runningSummary = `⚡ 已自动放行: ${String(pendingObj.promptTitle || pendingObj.toolName || '').slice(0, 80)}`
            } else if (!policyDecision?.isQuestion) {
              if (policyDecision?.isHighRisk) {
                // Keep `isHighRisk = true` so `sandbox_auto` NEVER auto-approves this command and
                // PocketAgents NEVER injects a broad synthetic wildcard Always-Allow family, while
                // preserving Antigravity IDE's own native options (e.g. exact-command Always Allow on
                // `git push origin main`) and original option indices intact for manual mobile approval.
                pendingObj.isHighRisk = true
              } else if (policyDecision?.alwaysAllowCandidate && !hasNativeAlwaysAllowOption(pendingObj.options)) {
                const baseOpts = Array.isArray(pendingObj.options) && pendingObj.options.length > 0
                  ? pendingObj.options
                  : [
                    { index: 1, label: 'Allow' },
                    { index: 2, label: 'Deny' },
                  ]
                const enhanced = buildEnhancedApprovalOptions(baseOpts, policyDecision.alwaysAllowCandidate)
                pendingObj.options = enhanced.displayOptions
                pendingObj.alwaysAllowSuggestion = policyDecision.alwaysAllowCandidate
              }
            }
          } else if (acpErr) {
            agySess = this.applyAgyAcpErrorOverlay(agySess, acpErr, capturedAt)
          }
          decorateTaskMetadata(agySess, { isLiveDsh: false, now: capturedAt })
          agySess.pinned = Boolean(agySess.pinned)
          if (!existingIds.has(agySess.id)) {
            bridgeState.tasks.push(agySess)
            existingIds.add(agySess.id)
          }
          if (
            this.turbo
            && rawId
            && (agySess.status === 'running' || agySess.status === 'approval' || Boolean(agySess.pendingApproval))
          ) {
            this.turbo.ensureConvLogsWatched?.(rawId)
          }
          if (agySess.cwd && !agySharedOwner) wsSet.add(agySess.cwd)
          if (agySess.pendingApproval?.code) {
            this.recentAgyApprovals.set(agySess.pendingApproval.code.toUpperCase(), {
              session: agySess,
              approval: agySess.pendingApproval,
            })
            if (this.recentAgyApprovals.size > 200) {
              const oldestKey = this.recentAgyApprovals.keys().next().value
              this.recentAgyApprovals.delete(oldestKey)
            }
          }
          if (
            agySess.pendingApproval
            && !existingCodes.has(agySess.pendingApproval.code)
            && !this.settledAgyApprovals.has(agySess.pendingApproval.code)
          ) {
            bridgeState.approvals.push(agySess.pendingApproval)
            existingCodes.add(agySess.pendingApproval.code)
          }
        }
      }
      if (Array.isArray(this.cachedExternalSessions) && this.cachedExternalSessions.length > 0) {
        if (!Array.isArray(bridgeState.approvals)) bridgeState.approvals = []
        const existingExtCodes = new Set(bridgeState.approvals.map(a => String(a?.code || '').toUpperCase()))
        for (const extSess of this.cachedExternalSessions) {
          decorateTaskMetadata(extSess, { isLiveDsh: false, now: capturedAt })
          const wbSharedOwner = isWorkBuddySessionId(extSess.id)
            ? this.memberIsolation.getSharedSessionOwner(extSess.id, extSess.cwd)
            : null
          if (wbSharedOwner?.deleted) continue
          if (wbSharedOwner) {
            extSess.ownerMemberId = wbSharedOwner.ownerMemberId
            extSess.memberWorkspaceRoot = wbSharedOwner.workspaceRoot
            if (extSess.pendingApproval && typeof extSess.pendingApproval === 'object') {
              extSess.pendingApproval = {
                ...extSess.pendingApproval,
                ownerMemberId: wbSharedOwner.ownerMemberId,
              }
            }
          }
          const extAdapter = this.harnessRouter?.getAdapter(extSess.id)
          if (!extAdapter?.pinSession && Object.prototype.hasOwnProperty.call(hostPinnedMap, extSess.id)) {
            extSess.pinned = Boolean(hostPinnedMap[extSess.id])
          } else if (typeof extSess.pinned !== 'boolean') {
            extSess.pinned = Boolean(hostPinnedMap[extSess.id])
          }
          if (!existingIds.has(extSess.id)) {
            bridgeState.tasks.push(extSess)
            existingIds.add(extSess.id)
          }
          if (extSess.cwd && !wbSharedOwner) wsSet.add(extSess.cwd)
          if (extSess.pendingApproval?.code) {
            const upperExtCode = String(extSess.pendingApproval.code).toUpperCase()
            this.recentExtApprovals.set(upperExtCode, {
              session: extSess,
              approval: extSess.pendingApproval,
            })
            if (this.recentExtApprovals.size > 200) {
              const oldestKey = this.recentExtApprovals.keys().next().value
              this.recentExtApprovals.delete(oldestKey)
            }
            if (!existingExtCodes.has(upperExtCode)) {
              bridgeState.approvals.push(extSess.pendingApproval)
              existingExtCodes.add(upperExtCode)
            }
          }
        }
      }
      // Collect physically isolated member sessions & workspaces for assigned shared members
      try {
        const memState = await this.memberIsolation.collectMemberState({
          syncPolicy: this.sessionSyncPolicy,
          now: capturedAt,
        })
        if (Array.isArray(memState.tasks) && memState.tasks.length > 0) {
          for (const mt of memState.tasks) {
            if (!mt?.id) continue
            const uniqueKey = `${mt.ownerMemberId || ''}:${mt.id}`
            if (!existingIds.has(uniqueKey)) {
              bridgeState.tasks.push(mt)
              existingIds.add(uniqueKey)
            }
          }
        }
        if (Array.isArray(memState.approvals) && memState.approvals.length > 0) {
          if (!Array.isArray(bridgeState.approvals)) bridgeState.approvals = []
          for (const ma of memState.approvals) {
            if (ma?.code) bridgeState.approvals.push(ma)
          }
        }
        bridgeState.memberWorkspaces = memState.memberWorkspaces || {}
      } catch {
        bridgeState.memberWorkspaces = {}
      }
      bridgeState.supportsMemberIsolation = true
      bridgeState.supportsRelayHostPush = true
      const adminOnlyTasks = (bridgeState.tasks || []).filter(t => !t?.ownerMemberId)
      const adminOnlyApprovals = (bridgeState.approvals || []).filter(a => !a?.ownerMemberId)
      bridgeState.taskCount = adminOnlyTasks.length
      bridgeState.runningCount = adminOnlyTasks.filter(t => t.status === 'running').length
      bridgeState.workspaces = [...wsSet]
      bridgeState.agentVersion = AGENT_VERSION
      bridgeState.permissionPolicy = this.permissionPolicyStore.getPublicSnapshot()
      if (this.harnessRouter) {
        if (!this.lastAdaptersHealthAt || capturedAt - this.lastAdaptersHealthAt >= 15_000) {
          this.cachedAdaptersHealth = await this.harnessRouter.getAdaptersHealth()
          this.lastAdaptersHealthAt = capturedAt
        }
        bridgeState.harnesses = this.cachedAdaptersHealth
      } else {
        bridgeState.harnesses = []
      }
      try {
        const dshCatalog = discoverDshModels(this.config?.dshHome)
        const agyCatalog = this.config?.enableAntigravityIde === false
          ? { defaultModel: 'MODEL_PLACEHOLDER_M37', defaultLabel: 'Gemini 3.1 Pro (High)', models: [] }
          : await discoverAntigravityModelCatalog({
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
            acpClient: this.agyAcpClient,
          })
        const codexCatalog = discoverCodexModels(this.config?.codexHome)
        const workbuddyCatalog = discoverWorkBuddyModels(this.config?.workbuddyHome)
        bridgeState.modelCatalog = {
          dsh: dshCatalog,
          'antigravity-ide': agyCatalog,
          claude: {
            defaultModel: 'sonnet',
            defaultLabel: 'Claude Sonnet (默认)',
            models: [
              { value: 'sonnet', label: 'Claude Sonnet (均衡推荐)' },
              { value: 'opus', label: 'Claude Opus (深度推理)' },
              { value: 'haiku', label: 'Claude Haiku (极速轻量)' },
            ],
          },
          codex: codexCatalog,
          workbuddy: workbuddyCatalog,
          doubao: discoverDoubaoModels(),
        }
        for (const t of bridgeState.tasks || []) {
          const override = this.sessionModelOverrides.get(t.id)
          if (override) {
            t.model = t.harness === 'antigravity-ide'
              ? (resolveAntigravityModelLabel(override) || override)
              : override
          } else if (!t.model && t.harness === 'dsh' && dshCatalog?.defaultLabel) {
            t.model = dshCatalog.defaultLabel
          } else if (!t.model && t.harness === 'antigravity-ide' && agyCatalog?.defaultLabel) {
            t.model = agyCatalog.defaultLabel
          }
        }
      } catch { }
      try {
        if (this.config?.enableAntigravityIde !== false) {
          bridgeState.antigravityPlugins = await discoverAntigravityPlugins({
            workspacePaths: Array.isArray(bridgeState.workspaces) ? bridgeState.workspaces : [],
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
          })
          const hasLiveRpc = Boolean(
            (this.cachedAgySessions || []).some(s => Boolean(s?.hasLiveSummary)),
          )
          const hasAgySessions = Boolean((this.cachedAgySessions || []).length > 0)
          if (
            !this.cachedAgyHostStatus
            || this.agyCliInstalling
            || capturedAt - this.lastAgyHostStatusAt >= 20_000
            || this.cachedAgyHostStatus.hasLiveRpc !== hasLiveRpc
          ) {
            this.cachedAgyHostStatus = await detectAntigravityHostStatus({
              hasLiveRpc,
              hasAntigravitySessions: hasAgySessions,
              acpClient: this.execImpl ? null : this.agyAcpClient,
              installing: this.agyCliInstalling,
              installError: this.agyCliInstallError,
              execImpl: this.execImpl,
            })
            this.lastAgyHostStatusAt = capturedAt
          } else {
            this.cachedAgyHostStatus = {
              ...this.cachedAgyHostStatus,
              installing: this.agyCliInstalling,
              installError: this.agyCliInstallError,
            }
          }
          bridgeState.antigravityStatus = this.cachedAgyHostStatus
        }
      } catch { }
      try {
        const paPlugins = await listInstalledPocketAgentsPlugins({ dshHome: this.config?.dshHome })
        // Always emit array (even []) so uninstalling the last plugin clears Hub/mobile state cleanly (P1-5)
        bridgeState.pocketagentsPlugins = paPlugins
        // Whitelisted tool-detail passthrough: only transmit structured MCP tool results subscribed by enabled PocketAgents plugins
        const enabledSubs = paPlugins
          .filter(p => p && p.enabled && Array.isArray(p.toolSubscriptions))
          .flatMap(p => p.toolSubscriptions)
        for (const t of bridgeState.tasks || []) {
          if (!t || !Array.isArray(t.pluginToolEvents)) continue
          if (enabledSubs.length === 0) {
            delete t.pluginToolEvents
          } else {
            const filtered = t.pluginToolEvents.filter(ev =>
              matchesSubscribedTool(enabledSubs, ev?.server, ev?.tool, ev?.rawMcpName),
            )
            if (filtered.length > 0) {
              t.pluginToolEvents = filtered
            } else {
              delete t.pluginToolEvents
            }
          }
        }
      } catch { }
      bridgeState.turbo = this.turbo
        ? this.turbo.getTelemetry()
        : {
          enabled: true,
          version: '2.0.0',
          engine: getTurboNativeBinaryPath() ? 'rust-native' : 'node-fsevents',
          engineLabel: getTurboNativeBinaryPath() ? '🦀 Rust 原生极速引擎 + 实时流' : '⚡ FSEvents 实时事件流',
          accessibilityGranted: true,
        }
      try {
        bridgeState.systemTelemetry = await collectHostSystemTelemetry({
          lastRttMs: this.lastHeartbeatRttMs,
          execImpl: this.execImpl,
        })
      } catch { }
      // Fast pre-check BEFORE compacting + 19-regex redaction: if nothing in raw bridgeState changed
      // within the 5-min safety resync window, skip compaction & redaction completely (saves ~90% idle CPU).
      const rawBridgeSig = this.computeBridgeStateSig(bridgeState)
      const withinFullResyncWindow = capturedAt - this.lastFullHeartbeatAt < 5 * 60_000
      const fastUnchangedLite = Boolean(
        this.lastAckedBridgeStateSig
        && this.lastRawBridgeStateSig
        && this.lastRawBridgeStateSig === rawBridgeSig
        && withinFullResyncWindow,
      )
      let outboundBridgeState = null
      let bridgeStateSig = this.lastAckedBridgeStateSig
      let nextTaskSigs = null
      let nextTaskOrder = null
      let nextMetaSig = ''
      let isLiteHeartbeat = fastUnchangedLite
      let isDeltaHeartbeat = false
      let bridgeStateDelta = null

      if (fastUnchangedLite) {
        this.hasActiveWork = Boolean(
          (bridgeState.approvals && bridgeState.approvals.length > 0)
          || (bridgeState.tasks || []).some(t => t?.status === 'running' || t?.status === 'approval'),
        )
      } else {
        // Per-task memoized compact + redact: unchanged tasks reuse cached redacted objects in O(1)
        outboundBridgeState = this.buildCompactedRedactedBridgeStateCached(bridgeState, capturedAt)
        this.hasActiveWork = Boolean(
          (outboundBridgeState.approvals && outboundBridgeState.approvals.length > 0)
          || (outboundBridgeState.tasks || []).some(t => t?.status === 'running' || t?.status === 'approval'),
        )
        bridgeStateSig = this.computeBridgeStateSig(outboundBridgeState)
        nextTaskSigs = new Map()
        nextTaskOrder = []
        for (const t of outboundBridgeState.tasks || []) {
          if (!t?.id) continue
          nextTaskOrder.push(t.id)
          nextTaskSigs.set(t.id, computeSingleTaskSig(t))
        }
        nextMetaSig = computeBridgeMetaSig(outboundBridgeState)
        isLiteHeartbeat = Boolean(
          this.lastAckedBridgeStateSig
          && this.lastAckedBridgeStateSig === bridgeStateSig
          && withinFullResyncWindow,
        )
        if (
          !isLiteHeartbeat
          && this.hubSupportsDeltaHeartbeat
          && this.lastAckedBridgeStateSig
          && this.lastAckedTaskSigs.size > 0
          && withinFullResyncWindow
        ) {
          const upsertedTasks = []
          for (const t of outboundBridgeState.tasks || []) {
            if (!t?.id) continue
            if (this.lastAckedTaskSigs.get(t.id) !== nextTaskSigs.get(t.id)) {
              upsertedTasks.push(t)
            }
          }
          const removedTaskIds = []
          for (const prevId of this.lastAckedTaskSigs.keys()) {
            if (!nextTaskSigs.has(prevId)) removedTaskIds.push(prevId)
          }
          const totalTasks = outboundBridgeState.tasks?.length || 0
          if (totalTasks >= 2 && upsertedTasks.length <= Math.max(1, Math.floor(totalTasks * 0.6))) {
            const metaChanged = nextMetaSig !== this.lastAckedMetaSig
            isDeltaHeartbeat = true
            bridgeStateDelta = {
              baseSig: this.lastAckedBridgeStateSig,
              nextSig: bridgeStateSig,
              taskCount: outboundBridgeState.taskCount,
              taskOrder: nextTaskOrder,
              upsertedTasks,
              removedTaskIds,
              approvals: outboundBridgeState.approvals,
              turbo: outboundBridgeState.turbo,
              systemTelemetry: outboundBridgeState.systemTelemetry,
              ...(metaChanged
                ? {
                  meta: {
                    agentVersion: outboundBridgeState.agentVersion,
                    remoteActive: outboundBridgeState.remoteActive,
                    feishuConnected: outboundBridgeState.feishuConnected,
                    workspaces: outboundBridgeState.workspaces,
                    memberWorkspaces: outboundBridgeState.memberWorkspaces,
                    supportsMemberIsolation: Boolean(outboundBridgeState.supportsMemberIsolation),
                    supportsRelayHostPush: Boolean(outboundBridgeState.supportsRelayHostPush),
                    modelCatalog: outboundBridgeState.modelCatalog,
                    antigravityPlugins: outboundBridgeState.antigravityPlugins,
                    pocketagentsPlugins: Array.isArray(outboundBridgeState.pocketagentsPlugins)
                      ? outboundBridgeState.pocketagentsPlugins
                      : [],
                    antigravityStatus: outboundBridgeState.antigravityStatus,
                    permissionPolicy: outboundBridgeState.permissionPolicy,
                  },
                }
                : {}),
            }
          }
        }
      }
      resultsToSend = this.pendingResults.splice(0)
      const acksToSend = [...this.pendingCommandAcks]
      const prewarmedFiles = isLiteHeartbeat
        ? []
        : await this.collectPrewarmedWalkthroughs(
          isDeltaHeartbeat ? bridgeStateDelta.upsertedTasks : outboundBridgeState.tasks,
        )
      const hbPayload = isLiteHeartbeat
        ? {
          hostId: this.config.hostId,
          hostName: this.config.hostName,
          platform: process.platform,
          arch: process.arch,
          identity,
          syncMeta,
          supportsCommandAck: true,
          supportsFileAttachments: true,
          ...(acksToSend.length > 0 ? { ackedCommandIds: acksToSend } : {}),
          ...(this.lastHeartbeatFailed ? { afterHeartbeatError: true } : {}),
          liteHeartbeat: true,
          bridgeStateSig,
          expectedTaskCount: outboundBridgeState ? outboundBridgeState.taskCount : bridgeState.taskCount,
          liveApprovalCodes: ((outboundBridgeState ? outboundBridgeState.approvals : bridgeState.approvals) || [])
            .map(a => String(a?.code || '').trim().toUpperCase())
            .filter(Boolean),
          systemTelemetry: outboundBridgeState ? outboundBridgeState.systemTelemetry : bridgeState.systemTelemetry,
          commandResults: resultsToSend,
        }
        : isDeltaHeartbeat
          ? {
            hostId: this.config.hostId,
            hostName: this.config.hostName,
            platform: process.platform,
            arch: process.arch,
            identity,
            syncMeta,
            supportsCommandAck: true,
            supportsFileAttachments: true,
            ...(acksToSend.length > 0 ? { ackedCommandIds: acksToSend } : {}),
            ...(this.lastHeartbeatFailed ? { afterHeartbeatError: true } : {}),
            deltaHeartbeat: true,
            bridgeStateDelta,
            bridgeStateSig,
            commandResults: resultsToSend,
            ...(prewarmedFiles.length > 0 ? { prewarmedFiles } : {}),
          }
          : {
            hostId: this.config.hostId,
            hostName: this.config.hostName,
            platform: process.platform,
            arch: process.arch,
            identity,
            syncMeta,
            supportsCommandAck: true,
            supportsFileAttachments: true,
            ...(acksToSend.length > 0 ? { ackedCommandIds: acksToSend } : {}),
            ...(this.lastHeartbeatFailed ? { afterHeartbeatError: true } : {}),
            dshStats,
            bridgeState: outboundBridgeState,
            bridgeStateSig,
            commandResults: resultsToSend,
            pushSubscriptionsBackup: this.cachedPushSubscriptions,
            ...(prewarmedFiles.length > 0 ? { prewarmedFiles } : {}),
          }
      const rawBody = JSON.stringify(hbPayload)
      const shouldGzip = this.fetch === globalThis.fetch && rawBody.length > 2048
      const reqBody = shouldGzip ? await gzipAsync(Buffer.from(rawBody, 'utf8'), { level: 3 }) : rawBody
      const reqHeaders = shouldGzip ? this.headers({ 'content-encoding': 'gzip' }) : this.headers()
      const hbReqStart = Date.now()
      const hbAbort = new AbortController()
      const effectiveTimeoutMs = isLiteHeartbeat
        ? this.heartbeatTimeoutMs
        : (this.heartbeatTimeoutMs >= 10_000 ? Math.max(this.heartbeatTimeoutMs, 22_000) : this.heartbeatTimeoutMs)
      let hbTimeout = setTimeout(() => {
        hbAbort.abort(new Error(`heartbeat timeout after ${effectiveTimeoutMs}ms`))
      }, effectiveTimeoutMs)
      hbTimeout.unref?.()
      let data
      try {
        const response = await this.fetch(`${this.config.hubUrl}/api/heartbeat`, {
          method: 'POST',
          headers: reqHeaders,
          body: reqBody,
          signal: hbAbort.signal,
        })
        if (!response.ok) {
          if (resultsToSend.length > 0) this.pendingResults.unshift(...resultsToSend)
          this.lastHeartbeatFailed = true
          resultsCommitted = true
          return
        }
        // Extend read deadline once headers arrive so large mobile PDF/PPT/Word attachments (up to 20MB)
        // never abort mid-download on higher-latency links.
        if (this.heartbeatTimeoutMs >= 10_000) {
          const bodyTimeoutMs = Math.max(effectiveTimeoutMs, 60_000)
          clearTimeout(hbTimeout)
          hbTimeout = setTimeout(() => {
            hbAbort.abort(new Error(`heartbeat body timeout after ${bodyTimeoutMs}ms`))
          }, bodyTimeoutMs)
          hbTimeout.unref?.()
        }
        this.lastHeartbeatRttMs = Math.max(1, Date.now() - hbReqStart)
        this.lastTickCompletedAt = Date.now()
        data = await response.json()
        resultsCommitted = true
        this.lastHeartbeatFailed = false
        for (const ackId of acksToSend) {
          this.pendingCommandAcks.delete(ackId)
        }
      } finally {
        clearTimeout(hbTimeout)
      }
      if (Array.isArray(data.fsRequests) && data.fsRequests.length > 0) {
        if (this.timer) {
          // Live daemon mode: dispatch fallback fs-tunnel transfers without blocking the heartbeat loop
          for (const r of data.fsRequests) {
            void this.handleFastFsRequest(r)
          }
        } else {
          await Promise.all(data.fsRequests.map(r => this.handleFastFsRequest(r)))
        }
      }
      if (data.supportsDeltaHeartbeat === true) {
        this.hubSupportsDeltaHeartbeat = true
      }
      if (data.needFullSync) {
        this.resetHeartbeatSyncAnchor()
        this.pendingRetick = true
      } else {
        this.lastAckedBridgeStateSig = bridgeStateSig
        this.lastRawBridgeStateSig = rawBridgeSig
        if (!isLiteHeartbeat && nextTaskSigs) {
          this.lastAckedTaskSigs = nextTaskSigs
          this.lastAckedTaskOrder = nextTaskOrder || []
          this.lastAckedMetaSig = nextMetaSig
        }
        if (!isLiteHeartbeat && !isDeltaHeartbeat) {
          this.lastFullHeartbeatAt = capturedAt
        }
      }
      if (Array.isArray(data.hostsSummary)) {
        this.fleetSummary = data.hostsSummary
      }
      if (data.sessionSyncPolicy && typeof data.sessionSyncPolicy === 'object') {
        const incomingUpdatedAt = Number(data.sessionSyncPolicy.updatedAt || 0)
        const currentUpdatedAt = Number(this.sessionSyncPolicy?.updatedAt || 0)
        if (incomingUpdatedAt > currentUpdatedAt) {
          const applied = this.applySessionSyncPolicy(data.sessionSyncPolicy)
          if (applied.changed) {
            this.resetHeartbeatSyncAnchor()
            this.scheduleFollowUpTick?.(120)
          }
        }
      }
      if (Array.isArray(data.assignedMembers)) {
        const mSync = this.memberIsolation.syncAssignedMembers(data.assignedMembers)
        if (mSync.changed) {
          this.resetHeartbeatSyncAnchor()
          this.scheduleFollowUpTick?.(120)
        }
      }
      if (Array.isArray(data.pushSubscriptionsBackup) && data.pushSubscriptionsBackup.length > 0) {
        this.cachedPushSubscriptions = data.pushSubscriptionsBackup
      }
      await this.reconcileFeishuActiveState(data.shouldConnectFeishu !== false, data.activeHostId)
      // Forward admin-only external-harness tasks & approvals AFTER active/standby Feishu state is reconciled
      // (prevents standby multi-host boot race and prevents leaking member-isolated sessions/approvals to admin Feishu).
      void this.bridge?.notifyExternalHostState?.({
        tasks: adminOnlyTasks,
        approvals: adminOnlyApprovals,
      })
      if (Array.isArray(data.commands) && data.commands.length > 0) {
        let hasFastReadCmd = false
        const receivedCmdIds = []
        for (const cmd of data.commands) {
          if (cmd?.id) {
            this.pendingCommandAcks.add(cmd.id)
            receivedCmdIds.push(cmd.id)
            if (this.pendingCommandAcks.size > 500) {
              const oldest = this.pendingCommandAcks.values().next().value
              this.pendingCommandAcks.delete(oldest)
            }
          }
          if (cmd?.id && this.executedIds.has(cmd.id)) continue
          if (cmd?.id) {
            this.executedIds.add(cmd.id)
            if (this.executedIds.size > 500) {
              const oldest = this.executedIds.values().next().value
              this.executedIds.delete(oldest)
            }
          }
          executedAny = true
          if (
            cmd?.type === 'read_file'
            || cmd?.type === 'list_files'
            || cmd?.type === 'load_full_transcript'
            || cmd?.type === 'toggle_plugin'
            || cmd?.type === 'preview_github_plugin'
            || cmd?.type === 'install_github_plugin'
            || cmd?.type === 'check_plugin_update'
            || cmd?.type === 'toggle_pa_plugin'
            || cmd?.type === 'uninstall_pa_plugin'
            || cmd?.type === 'uninstall_plugin'
            || cmd?.type === 'revert_preview'
            || cmd?.type === 'revert_to_step'
            || cmd?.type === 'set_permission_policy'
            || cmd?.type === 'set_session_sync_policy'
          ) {
            hasFastReadCmd = true
          }
          const outcome = await this.handleHubCommand(cmd)
          this.pendingResults.push({
            id: cmd.id,
            type: cmd.type,
            ...(cmd.ownerMemberId ? { ownerMemberId: String(cmd.ownerMemberId) } : {}),
            at: Date.now(),
            ...outcome,
          })
        }
        // In live daemon mode, immediately flush read_file / list_files results back to Hub
        // without waiting for a second full disk & RPC scan tick (~500ms saved).
        // Always set `skipCommandPull: true` so this fast flush NEVER pulls and discards newly queued commands!
        if (this.timer && hasFastReadCmd && this.pendingResults.length > 0) {
          const fastResults = this.pendingResults.splice(0)
          const fastAcks = [...new Set([...receivedCmdIds, ...fastResults.map(r => r?.id).filter(Boolean)])]
          const fastAbort = new AbortController()
          const fastTimeoutMs = Math.min(this.heartbeatTimeoutMs, 8_000)
          const fastTimeout = setTimeout(() => {
            fastAbort.abort(new Error(`fast heartbeat flush timeout after ${fastTimeoutMs}ms`))
          }, fastTimeoutMs)
          fastTimeout.unref?.()
          try {
            const fastRes = await this.fetch(`${this.config.hubUrl}/api/heartbeat`, {
              method: 'POST',
              headers: this.headers(),
              body: JSON.stringify({
                hostId: this.config.hostId,
                hostName: this.config.hostName,
                platform: process.platform,
                arch: process.arch,
                identity,
                supportsCommandAck: true,
                supportsFileAttachments: true,
                skipCommandPull: true,
                ackedCommandIds: fastAcks,
                commandResults: fastResults,
              }),
              signal: fastAbort.signal,
            })
            if (!fastRes.ok) {
              this.pendingResults.unshift(...fastResults)
            } else {
              for (const aid of fastAcks) this.pendingCommandAcks.delete(aid)
              executedAny = false
            }
          } catch {
            this.pendingResults.unshift(...fastResults)
          } finally {
            clearTimeout(fastTimeout)
          }
        }
      }
    } catch (error) {
      if (!resultsCommitted && resultsToSend.length > 0) {
        this.pendingResults.unshift(...resultsToSend)
      }
      this.lastHeartbeatFailed = true
      this.logger?.warn?.(`dsh-feishu: hub heartbeat error: ${safeError(error)}`)
    } finally {
      this.polling = false
      if (resolveInflight) {
        resolveInflight()
        this.inflightTick = null
      }
      if (this.timer && (this.pendingRetick || executedAny)) {
        this.pendingRetick = false
        setImmediate(() => void this.tick())
        if (executedAny) {
          if (this.followUpTimer) clearTimeout(this.followUpTimer)
          this.followUpTimer = setTimeout(() => void this.tick(), 350)
          this.followUpTimer.unref?.()
        }
      }
    }
  }

  async createEncryptedShare(agent) {
    if (!agent) return { ok: false, error: '找不到任务会话' }
    if (!this.config.hubUrl) return { ok: false, error: '未配置 Hub 地址' }
    const transcript = Array.isArray(agent.transcript) && !agent.session
      ? agent.transcript
      : extractSessionTranscript(agent, 120)
    const title = agent.session ? this.bridge.taskTitle(agent) : (agent.title || agent.id)
    const cwd = agent?.session?.header?.cwd ?? agent?.session?.cwd ?? agent?.cwd ?? ''
    const plainPayload = {
      version: 1,
      agentId: agent.id,
      title,
      cwd,
      hostId: this.config.hostId,
      hostName: this.config.hostName,
      createdAt: Date.now(),
      transcript,
    }
    const key = randomBytes(32)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(plainPayload), 'utf8'),
      cipher.final(),
    ])
    const authTag = cipher.getAuthTag()
    // WebCrypto AES-GCM expects ciphertext + 16-byte tag concatenated
    const combinedCiphertext = Buffer.concat([encrypted, authTag])

    const res = await this.fetch(`${this.config.hubUrl}/api/shares`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        title,
        hostId: this.config.hostId,
        hostName: this.config.hostName,
        agentId: agent.id,
        messageCount: transcript.length,
        ivBase64: iv.toString('base64'),
        ciphertextBase64: combinedCiphertext.toString('base64'),
      }),
    })
    if (!res.ok) {
      return { ok: false, error: `上传加密分享失败 (${res.status})` }
    }
    const data = await res.json()
    const shareId = data.share?.id
    const keyBase64Url = key.toString('base64url')
    const baseUrl = this.getPublicWebUrl() || this.config.hubUrl
    const shareUrl = `${baseUrl.replace(/\/+$/, '')}/share/${shareId}#k=${keyBase64Url}`
    await this.audit?.write('session_shared_e2ee', {
      agentId: agent.id,
      shareId,
      messageCount: transcript.length,
    })
    return {
      ok: true,
      shareId,
      keyBase64Url,
      shareUrl,
      title,
      messageCount: transcript.length,
      message: `已生成端到端加密分享链接：${shareUrl}`,
    }
  }

  async reconcileFeishuActiveState(shouldConnect, activeHostId) {
    if (!this.transport) return
    if (!shouldConnect && !this.bridge.feishuStandby) {
      this.bridge.feishuStandby = true
      await this.transport.stop()
      await this.audit?.write('feishu_standby', {
        hostId: this.config.hostId,
        activeHostId,
      })
      this.logger?.info?.(`dsh-feishu: entered Feishu standby (active host is ${activeHostId})`)
    } else if (shouldConnect && this.bridge.feishuStandby) {
      this.bridge.feishuStandby = false
      await this.transport.start()
      await this.audit?.write('feishu_activated', {
        hostId: this.config.hostId,
      })
      this.logger?.info?.(`dsh-feishu: activated Feishu long connection on ${this.config.hostId}`)
      if (this.bridge.controlChatId) {
        await this.bridge.safeSend(
          this.bridge.controlChatId,
          `🖥 飞书控制已切换到电脑：${this.config.hostName} (${this.config.hostId})`,
        )
        await this.bridge.sendSessions(this.bridge.controlChatId)
      }
    }
  }

  async requestSwitchHost(targetHostId) {
    if (!this.config.hubUrl) return false
    try {
      const response = await this.fetch(
        `${this.config.hubUrl}/api/hosts/${encodeURIComponent(targetHostId)}/activate`,
        {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ fromHostId: this.config.hostId }),
        },
      )
      if (!response.ok) return false
      const result = await response.json()
      if (result.ok) {
        void this.tick()
      }
      return Boolean(result.ok)
    } catch (error) {
      this.logger?.warn?.(`dsh-feishu: requestSwitchHost failed: ${safeError(error)}`)
      return false
    }
  }

  registerRelaySafeSession(agentId = '', cmd = null, homeDir = undefined) {
    if (!cmd || typeof cmd !== 'object') return false
    if (cmd._sharedDesktopBypass || cmd.ownerMemberId) return false
    if (!cmd.fromRelay || !cmd.relayAutoApproveSafe) return false
    const root = String(cmd.relayWorktreeRoot || '').trim()
    if (!root || !isIsolatedRelayWorkspacePath(root, homeDir)) return false
    const resolvedRoot = resolve(root)
    const entry = {
      relayIsolatedRoot: resolvedRoot,
      relayId: String(cmd.relayId || ''),
      registeredAt: Date.now(),
    }
    if (!this.relaySafeRoots) this.relaySafeRoots = new Map()
    this.relaySafeRoots.set(resolvedRoot, entry)
    while (this.relaySafeRoots.size > 64) {
      const oldestRoot = this.relaySafeRoots.keys().next().value
      if (!oldestRoot) break
      this.relaySafeRoots.delete(oldestRoot)
    }
    const cleanId = String(agentId || '').trim()
    if (cleanId) {
      this.relaySafeSessions.set(cleanId, entry)
      while (this.relaySafeSessions.size > 64) {
        const oldest = this.relaySafeSessions.keys().next().value
        if (!oldest) break
        this.relaySafeSessions.delete(oldest)
      }
    }
    if (this.config?.dshHome) {
      saveRelaySafeRootsSync(this.config.dshHome, [...this.relaySafeRoots.values()], { homeDir })
    }
    return true
  }

  resolvePolicyStoreForSession(agentId = '', cwd = '', homeDir = undefined) {
    const sharedOwner = this.memberIsolation?.getSharedSessionOwner?.(agentId, cwd) || null
    if (!sharedOwner) {
      const cleanId = String(agentId || '').trim()
      const relaySafe = cleanId ? this.relaySafeSessions?.get(cleanId) : null
      const matchedRootByCwd = !relaySafe?.relayIsolatedRoot && cwd && this.relaySafeRoots?.size
        ? matchRelaySafeRootForCwd([...this.relaySafeRoots.values()], cwd, { homeDir })
        : ''
      const isolatedRoot = relaySafe?.relayIsolatedRoot || matchedRootByCwd || ''
      if (isolatedRoot && this.permissionPolicyStore) {
        const baseStore = this.permissionPolicyStore
        return {
          isMember: false,
          disabled: false,
          policyStore: {
            evaluateApproval: (req = {}) =>
              baseStore.evaluateApproval({
                ...req,
                relayIsolatedRoot: isolatedRoot,
              }),
            resolveEffectivePolicy: (...args) => baseStore.resolveEffectivePolicy?.(...args),
            getPolicy: (...args) => baseStore.getPolicy?.(...args),
            recordAutoApproval: (...args) => baseStore.recordAutoApproval?.(...args),
            getPublicState: (...args) => baseStore.getPublicState?.(...args),
          },
          confinedWorkspaceRoot: '',
          relayIsolatedRoot: isolatedRoot,
        }
      }
      return {
        isMember: false,
        disabled: false,
        policyStore: this.permissionPolicyStore,
        confinedWorkspaceRoot: '',
      }
    }
    const spec = this.memberIsolation?.assignedMembers?.get?.(sharedOwner.ownerMemberId) || null
    if (!spec || !spec.enabled || sharedOwner.deleted) {
      return {
        isMember: true,
        disabled: true,
        policyStore: null,
        confinedWorkspaceRoot: sharedOwner.workspaceRoot || '',
      }
    }
    const ctx = this.memberIsolation.ensureMemberContext(
      sharedOwner.ownerMemberId,
      spec.slug || sharedOwner.memberSlug,
      spec.permissionMode,
      { instantiateRunners: false },
    )
    return {
      isMember: true,
      disabled: false,
      policyStore: ctx?.permissionPolicyStore || null,
      confinedWorkspaceRoot: ctx?.workspaceRoot || sharedOwner.workspaceRoot || '',
    }
  }

  _isSharedDesktopMemberCommand(cmd = {}) {
    const type = String(cmd?.type ?? '').trim()
    // File listing/reading MUST always run inside memberIsolation.executeMemberCommand (strictWorkspaceOnly: true)!
    if (type === 'list_files' || type === 'read_file') {
      return false
    }
    if (type === 'new_session') {
      const h = String(cmd?.harness ?? '').trim().toLowerCase()
      return h === 'antigravity-ide' || h === 'antigravity' || h === 'workbuddy' || h === 'codebuddy'
    }
    const targetId = String(cmd?.agentId ?? '').trim()
    if (isAntigravityIdeSessionId(targetId) || isWorkBuddySessionId(targetId)) {
      return true
    }
    if (type === 'approve' || type === 'deny' || type === 'approval') {
      const code = String(cmd?.code ?? '').trim().toUpperCase()
      if (code.startsWith('AGY-') || code.startsWith('WB-') || code.startsWith('WBQ-')) return true
      const matchedAgy = code ? this.recentAgyApprovals?.get(code) : null
      if (matchedAgy) return true
      const matchedExt = code ? this.recentExtApprovals?.get(code) : null
      if (matchedExt && isWorkBuddySessionId(matchedExt.session?.id || matchedExt.approval?.agentId || '')) {
        return true
      }
    }
    return false
  }

  async _executeSharedDesktopMemberCommand(cmd = {}) {
    const memberId = String(cmd?.ownerMemberId ?? '').trim()
    const memberSlug = String(cmd?.memberSlug ?? '').trim()
    const memberPermMode = String(cmd?.memberPermissionMode ?? 'sandbox_auto').trim()
    const type = String(cmd?.type ?? '').trim()
    const spec = this.memberIsolation?.assignedMembers?.get?.(memberId) || null
    if (!spec || !spec.enabled) {
      return { ok: false, statusCode: 403, ownerMemberId: memberId, error: '该共享访问权限已暂停或未分配到此电脑' }
    }
    const ctx = this.memberIsolation.ensureMemberContext(memberId, spec.slug || memberSlug, spec.permissionMode || memberPermMode, {
      instantiateRunners: false,
    })
    if (!ctx) {
      return { ok: false, ownerMemberId: memberId, error: '无效的成员隔离环境' }
    }
    const cwdCheck = this.memberIsolation.resolveConfinedWorkspaceCwd(memberId, '', spec.slug || memberSlug)
    if (!cwdCheck.ok) {
      return { ok: false, ownerMemberId: memberId, error: cwdCheck.error }
    }
    const memberCwd = cwdCheck.rootCwd
    const stripAdminPolicy = rawRes => {
      if (!rawRes || typeof rawRes !== 'object') return rawRes
      if (!('permissionPolicy' in rawRes)) return rawRes
      const { permissionPolicy: _dropPolicy, ...clean } = rawRes
      return clean
    }

    if (type === 'new_session') {
      const rawH = String(cmd.harness || '').trim().toLowerCase()
      const normH = rawH === 'antigravity' ? 'antigravity-ide' : rawH === 'codebuddy' ? 'workbuddy' : rawH
      if (!this.memberIsolation.isSharedDesktopHarnessAllowed(memberId, normH)) {
        return { ok: false, ownerMemberId: memberId, error: `管理员未开放该 AI 工具 (${normH})` }
      }
      await mkdir(memberCwd, { recursive: true }).catch(() => {})
      if (Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
        if (!this.memberIsolation._assertUploadsDirSafe(memberCwd)) {
          return { ok: false, ownerMemberId: memberId, error: '安全策略拦截：上传目录异常（禁止符号链接）' }
        }
      }
      const registerEarly = createdAgentId => {
        if (createdAgentId) {
          this.memberIsolation.registerSharedSessionOwner(createdAgentId, {
            ownerMemberId: memberId,
            memberSlug: ctx.slug,
            workspaceRoot: memberCwd,
            harness: normH,
          })
        }
      }
      const res = await this.handleHubCommand({
        ...cmd,
        harness: normH,
        cwd: memberCwd,
        createDir: false,
        ownerMemberId: '',
        memberSlug: '',
        memberPermissionMode: '',
        _sharedDesktopBypass: true,
        _memberDshHome: ctx.dshHome,
        _onSessionCreated: registerEarly,
      })
      if (res?.agentId) {
        registerEarly(res.agentId)
      }
      return { ...stripAdminPolicy(res), ownerMemberId: memberId }
    }

    if (type === 'approve' || type === 'deny' || type === 'approval') {
      const code = String(cmd.code ?? '').trim().toUpperCase()
      const matchedRec = (code ? (this.recentAgyApprovals?.get(code) || this.recentExtApprovals?.get(code)) : null) || null
      const recAgentId = String(matchedRec?.approval?.agentId || matchedRec?.session?.id || '').trim()
      const callerAgentId = String(cmd.agentId || '').trim()
      if (recAgentId && callerAgentId && recAgentId !== callerAgentId) {
        return { ok: false, statusCode: 403, ownerMemberId: memberId, error: '审批请求与目标会话不匹配' }
      }
      const targetId = recAgentId || callerAgentId
      const matchedSess =
        matchedRec?.session ||
        (this.cachedAgySessions || []).find(s => s.id === targetId) ||
        (this.cachedExternalSessions || []).find(s => s.id === targetId) ||
        null
      const ownerInfo = targetId
        ? this.memberIsolation.getSharedSessionOwner(targetId, matchedSess?.cwd || matchedRec?.approval?.cwd || '')
        : null
      if (!ownerInfo || ownerInfo.ownerMemberId !== memberId || ownerInfo.deleted) {
        return { ok: false, statusCode: 403, ownerMemberId: memberId, error: '无权处理该审批请求' }
      }
      const matchedApp = matchedRec?.approval || matchedSess?.pendingApproval || null
      let effectiveType = type === 'approval' ? (cmd.allow !== false ? 'approve' : 'deny') : type
      const isHostQuestion =
        matchedApp?.kind === 'question' ||
        code.startsWith('WBQ-') ||
        (Array.isArray(matchedApp?.questions) && matchedApp.questions.length > 0)
      let blockedByConfinement = false
      if (effectiveType === 'approve' && !isHostQuestion && ctx.permissionPolicyStore?.evaluateApproval) {
        const evalRes = ctx.permissionPolicyStore.evaluateApproval({
          harness: isWorkBuddySessionId(targetId) ? 'workbuddy' : 'antigravity-ide',
          conversationId: targetId,
          kind: 'approval',
          toolName: matchedApp?.toolName || cmd.toolName || 'tool',
          commandLine: matchedApp?.commandLine || matchedApp?.command || matchedApp?.reason || cmd.commandLine || cmd.command || '',
          targetPath: matchedApp?.targetPath || matchedApp?.filePath || matchedApp?.permissionTarget || cmd.targetPath || '',
          cwd: memberCwd,
          confinedWorkspaceRoot: memberCwd,
        })
        if (evalRes?.hardDenied) {
          effectiveType = 'deny'
          blockedByConfinement = true
        }
      }
      // Never allow member approval to send PERMISSION_SCOPE_GLOBAL (optionIndex 3) or mutate Admin's policy store
      const safeOptionIndex = isHostQuestion
        ? cmd.optionIndex
        : effectiveType === 'approve'
          ? 1
          : (blockedByConfinement ? 2 : (Number(cmd.optionIndex) || 2))
      const res = await this.handleHubCommand({
        ...cmd,
        type: effectiveType,
        allow: effectiveType === 'approve',
        optionIndex: safeOptionIndex,
        agentId: targetId,
        cwd: memberCwd,
        ownerMemberId: '',
        memberSlug: '',
        memberPermissionMode: '',
        _sharedDesktopBypass: true,
        _sharedDesktopMemberApproval: true,
      })
      if (blockedByConfinement) {
        return {
          ok: false,
          statusCode: 403,
          code: 'MEMBER_CONFINEMENT_DENIED',
          agentId: targetId,
          ownerMemberId: memberId,
          error: '安全策略拦截：共享成员禁止批准越界路径或高危系统命令（已自动拒绝）',
        }
      }
      return { ...stripAdminPolicy(res), ...(targetId ? { agentId: targetId } : {}), ownerMemberId: memberId }
    }

    const targetId = String(cmd.agentId ?? '').trim()
    if (!targetId) return { ok: false, ownerMemberId: memberId, error: 'agentId is required' }
    const targetHarness = isAntigravityIdeSessionId(targetId)
      ? 'antigravity-ide'
      : isWorkBuddySessionId(targetId)
        ? 'workbuddy'
        : ''
    const matchedSess =
      (this.cachedAgySessions || []).find(s => s.id === targetId) ||
      (this.cachedExternalSessions || []).find(s => s.id === targetId) ||
      null
    const ownerInfo = this.memberIsolation.getSharedSessionOwner(targetId, matchedSess?.cwd || '')
    if (!ownerInfo || ownerInfo.ownerMemberId !== memberId || ownerInfo.deleted) {
      return { ok: false, statusCode: 403, ownerMemberId: memberId, error: '无权操作该对话会话' }
    }
    if ((type === 'prompt' || type === 'steer') && targetHarness) {
      if (!this.memberIsolation.isSharedDesktopHarnessAllowed(memberId, targetHarness)) {
        return { ok: false, ownerMemberId: memberId, error: `管理员已关闭该 AI 工具 (${targetHarness})` }
      }
      if (Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
        if (!this.memberIsolation._assertUploadsDirSafe(memberCwd)) {
          return { ok: false, ownerMemberId: memberId, error: '安全策略拦截：上传目录异常（禁止符号链接）' }
        }
      }
    }
    const res = await this.handleHubCommand({
      ...cmd,
      cwd: memberCwd,
      ownerMemberId: '',
      memberSlug: '',
      memberPermissionMode: '',
      _sharedDesktopBypass: true,
      _memberDshHome: ctx.dshHome,
    })
    if (type === 'delete_session' && res?.ok) {
      this.memberIsolation.markSharedSessionDeleted(targetId)
    }
    return { ...stripAdminPolicy(res), ...(targetId ? { agentId: targetId } : {}), ownerMemberId: memberId }
  }

  async handleHubCommand(cmd) {
    const type = String(cmd?.type ?? '')
    try {
      if (!cmd?._sharedDesktopBypass && cmd?.ownerMemberId && String(cmd.ownerMemberId).trim()) {
        if (this._isSharedDesktopMemberCommand(cmd)) {
          return await this._executeSharedDesktopMemberCommand(cmd)
        }
        return await this.memberIsolation.executeMemberCommand(cmd)
      }
      switch (type) {
        case 'member_transfer_to_admin': {
          const out = this.memberIsolation.transferMemberSessionsToAdmin(cmd.memberId, cmd.memberSlug)
          this.forceRefreshDshNextTick = true
          this.outboundTaskCache?.clear?.()
          await this.refreshDshStats(true).catch(() => {})
          this.resetHeartbeatSyncAnchor()
          this.scheduleFollowUpTick?.(80)
          return { ...out, type: 'member_transfer_to_admin' }
        }
        case 'member_purge': {
          const out = this.memberIsolation.purgeMemberData(cmd.memberId, cmd.memberSlug, {
            deleteWorkspaceFiles: Boolean(cmd.deleteWorkspaceFiles),
          })
          this.forceRefreshDshNextTick = true
          this.outboundTaskCache?.clear?.()
          await this.refreshDshStats(true).catch(() => {})
          this.resetHeartbeatSyncAnchor()
          this.scheduleFollowUpTick?.(80)
          return { ...out, type: 'member_purge' }
        }
        case 'export_snapshot': {
          const { buffer, meta } = await createSnapshotBuffer(this.config.dshHome, {
            hostId: this.config.hostId,
            hostName: this.config.hostName,
            includeCredentials: cmd.includeCredentials === true,
            note: cmd.note || `Export from ${this.config.hostName}`,
          })
          const uploadRes = await this.fetch(`${this.config.hubUrl}/api/snapshots`, {
            method: 'POST',
            headers: this.headers(),
            body: JSON.stringify({
              meta,
              migrationId: cmd.migrationId || '',
              dataBase64: buffer.toString('base64'),
            }),
          })
          if (!uploadRes.ok) {
            throw new Error(`Snapshot upload failed with status ${uploadRes.status}`)
          }
          const uploaded = await uploadRes.json()
          await this.refreshDshStats(true)
          await this.audit?.write('snapshot_exported', {
            snapshotId: uploaded.snapshot?.id,
            fileCount: meta.fileCount,
            compressedBytes: meta.compressedBytes,
          })
          return {
            ok: true,
            snapshotId: uploaded.snapshot?.id,
            meta,
            message: `已导出快照 (${meta.fileCount} 个文件, ${meta.sessionCount} 个会话)`,
          }
        }
        case 'import_snapshot': {
          const snapshotId = String(cmd.snapshotId ?? '').trim()
          if (!snapshotId) throw new Error('Missing snapshotId for import_snapshot')
          const downloadRes = await this.fetch(
            `${this.config.hubUrl}/api/snapshots/${encodeURIComponent(snapshotId)}/download`,
            {
              method: 'GET',
              headers: this.headers({ 'content-type': undefined }),
            },
          )
          if (!downloadRes.ok) {
            throw new Error(`Snapshot download failed with status ${downloadRes.status}`)
          }
          const arrayBuf = await downloadRes.arrayBuffer()
          const restored = await restoreSnapshotBuffer(this.config.dshHome, Buffer.from(arrayBuf), {
            skipCredentials: cmd.skipCredentials === true,
          })
          await this.refreshDshStats(true)
          await this.audit?.write('snapshot_imported', {
            snapshotId,
            restoredFiles: restored.restoredFiles,
            sessionCount: restored.sessionCount,
          })
          return {
            ok: true,
            snapshotId,
            ...restored,
            message: `已恢复快照 (${restored.restoredFiles} 个文件, ${restored.sessionCount} 个会话)`,
          }
        }
        case 'wipe_host': {
          let backupSnapshotId = ''
          if (cmd.backupFirst !== false) {
            const exported = await this.handleHubCommand({
              type: 'export_snapshot',
              includeCredentials: false,
              note: `清理前自动备份 (${this.config.hostName})`,
            })
            if (exported.ok) backupSnapshotId = exported.snapshotId || ''
          }
          // Cancel any running live agents before wiping
          for (const agent of this.bridge.agents.list()) {
            if (agent.status === 'running' && typeof agent.cancel === 'function') {
              try {
                await agent.cancel({ kind: 'user' })
              } catch {
                // ignore cancel failure
              }
            }
          }
          this.bridge.remote.active = false
          await this.bridge.saveRemoteState()
          const wiped = await wipeDshHome(this.config.dshHome, {
            keepCredentials: cmd.keepCredentials !== false,
          })
          await this.refreshDshStats(true)
          await this.audit?.write('host_wiped', {
            wipedEntries: wiped.wipedEntries,
            keptCredentials: wiped.keptCredentials,
            backupSnapshotId,
          })
          return {
            ok: true,
            ...wiped,
            backupSnapshotId,
            message: `已清理本机 DSH 数据 (移除 ${wiped.wipedEntries} 项${backupSnapshotId ? `，已备份快照 ${backupSnapshotId}` : ''})`,
          }
        }
        case 'share_session': {
          const targetId = String(cmd.agentId ?? '')
          const agent = this.bridge.agents.get(targetId)
            || (this.cachedDiskSessions || []).find(s => s.id === targetId)
            || (this.cachedAgySessions || []).find(s => s.id === targetId)
            || (this.cachedExternalSessions || []).find(s => s.id === targetId)
          if (!agent) return { ok: false, error: '找不到该任务会话' }
          return await this.createEncryptedShare(agent)
        }
        case 'pin_session': {
          const targetId = String(cmd.agentId ?? '').trim()
          if (!targetId) return { ok: false, error: '会话 ID 不能为空' }
          const wantPin = Boolean(cmd.pinned)

          const extAdapter = this.harnessRouter?.getAdapter(targetId)
          if (extAdapter && typeof extAdapter.pinSession === 'function') {
            const extPinned = await extAdapter.pinSession({ sessionId: targetId, pinned: wantPin })
            const extSess = (this.cachedExternalSessions || []).find(s => s.id === targetId)
            if (extSess) extSess.pinned = wantPin
            return {
              ok: extPinned?.ok !== false,
              agentId: targetId,
              pinned: wantPin,
              message: wantPin ? '📌 已同步置顶至电脑端对应工具' : '已同步取消电脑端置顶',
            }
          }

          if (isAntigravityIdeSessionId(targetId)) {
            const agyRes = await setAntigravityConversationPinned(targetId, wantPin, {
              brainDirs: this.config.antigravityBrainDirs || getDefaultAntigravityBrainDirs(),
              execImpl: this.execImpl,
              fetchImpl: this.fetch,
            })
            const agySess = (this.cachedAgySessions || []).find(s => s.id === targetId)
            if (agySess) agySess.pinned = wantPin
            return {
              ok: agyRes.ok !== false,
              agentId: targetId,
              pinned: wantPin,
              message: wantPin ? '📌 已同步置顶至 Antigravity IDE' : '已同步取消 Antigravity IDE 置顶',
            }
          }

          if (!extAdapter) {
            await setSessionPinnedInDshWorkspaceStorage(this.config.dshHome, targetId, wantPin)
            invalidateDshSessionParseCache()
          } else {
            await setHostPinnedSession(this.config.dshHome, targetId, wantPin)
          }
          const matchedCached =
            (this.cachedDiskSessions || []).find(s => s.id === targetId) ||
            (this.cachedAgySessions || []).find(s => s.id === targetId) ||
            (this.cachedExternalSessions || []).find(s => s.id === targetId)
          if (matchedCached) matchedCached.pinned = wantPin
          const liveAgent = this.bridge?.agents?.get?.(targetId)
          if (liveAgent) liveAgent.pinned = wantPin
          return {
            ok: true,
            agentId: targetId,
            pinned: wantPin,
            message: wantPin ? '📌 已同步置顶状态' : '已取消置顶',
          }
        }
        case 'rename_session': {
          const targetId = String(cmd.agentId ?? '').trim()
          const nextTitle = String(cmd.title ?? '').replace(/[\r\n]+/g, ' ').trim()
          if (!targetId || !nextTitle) return { ok: false, error: '会话 ID 或新标题不能为空' }

          const liveAgent = this.bridge.agents.get(targetId)
          if (liveAgent) {
            const liveRes = await this.bridge.executeHubCommand({ ...cmd, title: nextTitle })
            if (liveRes?.ok) {
              await clearCustomSessionTitle(this.config.dshHome, targetId).catch(() => {})
            }
            return liveRes
          }

          if (isAntigravityIdeSessionId(targetId)) {
            const agyRes = await setAntigravityConversationTitle(targetId, nextTitle, {
              brainDirs: this.config.antigravityBrainDirs || getDefaultAntigravityBrainDirs(),
              execImpl: this.execImpl,
              fetchImpl: this.fetch,
            })
            if (agyRes.ok) {
              await clearCustomSessionTitle(this.config.dshHome, [targetId, toRawConversationId(targetId)]).catch(() => {})
              const agySess = (this.cachedAgySessions || []).find(s => s.id === targetId)
              if (agySess) agySess.title = agyRes.title
              return {
                ...agyRes,
                agentId: targetId,
                message: `已同步重命名至 Antigravity IDE：「${agyRes.title}」`,
              }
            }
          }

          const extAdapter = this.harnessRouter?.getAdapter(targetId)
          if (extAdapter && typeof extAdapter.renameSession === 'function') {
            const extRenamed = await extAdapter.renameSession({ sessionId: targetId, title: nextTitle })
            const extSess = (this.cachedExternalSessions || []).find(s => s.id === targetId)
            if (extRenamed?.ok) {
              if (extSess) extSess.title = extRenamed.title
              await clearCustomSessionTitle(this.config.dshHome, targetId).catch(() => {})
            }
            return {
              ...extRenamed,
              agentId: targetId,
              message: extRenamed?.ok ? `已重命名会话为「${extRenamed.title}」` : extRenamed?.error,
            }
          }

          const diskSession = (this.cachedDiskSessions || []).find(s => s.id === targetId)
            || (this.cachedAgySessions || []).find(s => s.id === targetId)
            || (this.cachedExternalSessions || []).find(s => s.id === targetId)
          if (!diskSession) return { ok: false, error: '找不到该任务会话' }
          const renamed = await renameDiskSession(this.config.dshHome, targetId, nextTitle)
          if (renamed.ok) {
            diskSession.title = renamed.title
          }
          return {
            ...renamed,
            agentId: targetId,
            message: renamed.ok ? `已重命名会话为「${renamed.title}」` : renamed.error,
          }
        }
        case 'delete_session': {
          const targetId = String(cmd.agentId ?? '')
          if (isAntigravityIdeSessionId(targetId)) {
            this.deletedAgyIds.add(toRawConversationId(targetId))
            this.cachedAgySessions = (this.cachedAgySessions || []).filter(s => s.id !== targetId)
            return {
              ok: true,
              agentId: targetId,
              message: `已从总控台隐藏 Antigravity IDE 会话 (${toRawConversationId(targetId).slice(0, 8)})`,
            }
          }
          const extAdapter = this.harnessRouter?.getAdapter(targetId)
          if (extAdapter) {
            if (typeof extAdapter.deleteSession === 'function') {
              await extAdapter.deleteSession({ sessionId: targetId })
            }
            this.cachedExternalSessions = (this.cachedExternalSessions || []).filter(s => s.id !== targetId)
            return {
              ok: true,
              agentId: targetId,
              message: `已从总控台隐藏 ${extAdapter.label || extAdapter.id} 会话`,
            }
          }
          const res = await this.bridge.executeHubCommand(cmd)
          this.cachedDiskSessions = (this.cachedDiskSessions || []).filter(s => s.id !== targetId)
          await this.refreshDshStats(true)
          return res
        }
        case 'toggle_plugin': {
          const pluginName = String(cmd.pluginName || cmd.dir || '').trim()
          const enabled = cmd.enabled !== false
          const res = await toggleAntigravityPlugin(pluginName, enabled, {
            execImpl: this.execImpl,
          })
          invalidateAntigravityPluginsCache()
          this.pendingRetick = true
          this.scheduleFollowUpTick?.(200)
          return res
        }
        case 'preview_github_plugin': {
          return await previewPocketAgentsGitHubPlugin(
            {
              repoUrl: String(cmd.repoUrl || '').trim(),
              branch: String(cmd.branch || '').trim(),
            },
            {
              dshHome: this.config?.dshHome,
              execImpl: this.execImpl,
            },
          )
        }
        case 'install_github_plugin': {
          const res = await installPocketAgentsGitHubPlugin(
            {
              previewToken: String(cmd.previewToken || '').trim(),
              expectedCommitSha: String(cmd.expectedCommitSha || '').trim(),
              confirmCode: String(cmd.confirmCode || '').trim(),
              overwrite: Boolean(cmd.overwrite),
              startDisabled: Boolean(cmd.startDisabled),
            },
            {
              dshHome: this.config?.dshHome,
              execImpl: this.execImpl,
            },
          )
          invalidatePocketAgentsPluginsCache()
          invalidateAntigravityPluginsCache()
          this.pendingRetick = true
          this.scheduleFollowUpTick?.(200)
          return res
        }
        case 'check_plugin_update': {
          const pluginId = String(cmd.pluginId || cmd.id || '').trim()
          return await checkPocketAgentsPluginUpdate(pluginId, {
            dshHome: this.config?.dshHome,
            execImpl: this.execImpl,
          })
        }
        case 'toggle_pa_plugin': {
          const pluginId = String(cmd.pluginId || cmd.id || '').trim()
          const enabled = cmd.enabled !== false
          const res = await togglePocketAgentsPlugin(pluginId, enabled, {
            dshHome: this.config?.dshHome,
            execImpl: this.execImpl,
          })
          invalidatePocketAgentsPluginsCache()
          invalidateAntigravityPluginsCache()
          this.pendingRetick = true
          this.scheduleFollowUpTick?.(200)
          return res
        }
        case 'uninstall_pa_plugin': {
          const pluginId = String(cmd.pluginId || cmd.id || '').trim()
          const res = await uninstallPocketAgentsPlugin(pluginId, {
            dshHome: this.config?.dshHome,
          })
          invalidatePocketAgentsPluginsCache()
          invalidateAntigravityPluginsCache()
          this.pendingRetick = true
          this.scheduleFollowUpTick?.(200)
          return res
        }
        case 'uninstall_plugin': {
          const pluginDir = String(cmd.pluginDir || cmd.dir || cmd.pluginName || '').trim()
          const res = await uninstallUserAntigravityPlugin(pluginDir)
          invalidateAntigravityPluginsCache()
          this.pendingRetick = true
          this.scheduleFollowUpTick?.(200)
          return res
        }
        case 'revert_preview': {
          const targetId = String(cmd.agentId ?? '').trim()
          if (!isAntigravityIdeSessionId(targetId)) {
            return { ok: false, error: '当前仅支持 Antigravity IDE 会话撤回预览' }
          }
          const agySess = (this.cachedAgySessions || []).find(s => s.id === targetId)
          return await previewAntigravityRevert(targetId, cmd.stepIndex, {
            preferredCwd: cmd.cwd || agySess?.cwd || '',
            targetText: String(cmd.targetText || ''),
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
          })
        }
        case 'revert_to_step': {
          const targetId = String(cmd.agentId ?? '').trim()
          if (!isAntigravityIdeSessionId(targetId)) {
            return { ok: false, error: '当前仅支持 Antigravity IDE 会话撤回' }
          }
          const agySess = (this.cachedAgySessions || []).find(s => s.id === targetId)
          await this.agyAcpClient?.releaseSession?.(targetId).catch(() => {})
          const res = await revertAntigravityToStep(targetId, cmd.stepIndex, {
            conversationOnly: Boolean(cmd.conversationOnly),
            preferredCwd: cmd.cwd || agySess?.cwd || '',
            targetText: String(cmd.targetText || ''),
            brainDirs: this.config.antigravityBrainDirs || undefined,
            execImpl: this.execImpl,
            fetchImpl: this.fetch,
          })
          if (res?.ok) {
            await this.agyAcpClient?.releaseSession?.(targetId).catch(() => {})
            // Clear settled approval codes for this conversation because revert reuses step indices
            const rawRevertConv = targetId.replace(/^agy-ide:/i, '')
            const convTag = rawRevertConv.replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase()
            if (convTag && this.settledAgyApprovals) {
              const prefix = `AGY-${convTag}-`
              for (const c of [...this.settledAgyApprovals]) {
                if (String(c).toUpperCase().startsWith(prefix)) {
                  this.settledAgyApprovals.delete(c)
                }
              }
            }
            this.pendingUserPrompts.delete(targetId)
            this.lastFullHeartbeatAt = 0
            this.resetHeartbeatSyncAnchor()
            this.pendingRetick = true
            this.scheduleFollowUpTick?.(450)
          }
          return res
        }
        case 'list_files':
        case 'read_file': {
          const targetId = String(cmd.agentId ?? '')
          const diskSession = (this.cachedDiskSessions || []).find(s => s.id === targetId)
            || (this.cachedAgySessions || []).find(s => s.id === targetId)
            || (this.cachedExternalSessions || []).find(s => s.id === targetId)
          const enrichedCmd = (!cmd.cwd && diskSession?.cwd)
            ? { ...cmd, cwd: diskSession.cwd }
            : cmd
          const out = await this.bridge.executeHubCommand(enrichedCmd)
          return cmd.silentPreview && out && typeof out === 'object'
            ? { ...out, silentPreview: true }
            : out
        }
        case 'approve':
        case 'deny':
        case 'approval': {
          const code = String(cmd.code ?? '').trim().toUpperCase()
          const effectiveType = type === 'approval' ? (cmd.allow !== false ? 'approve' : 'deny') : type
          if (code.startsWith('AGY-') || isAntigravityIdeSessionId(cmd.agentId)) {
            const remembered = code ? this.recentAgyApprovals.get(code) : null
            let matchedSession = remembered?.session || null
            let matchedApproval = remembered?.approval || null
            // 1) Strictly match by approval code FIRST so a stale code can NEVER hijack a newer waiting step!
            if (code) {
              for (const s of this.cachedAgySessions || []) {
                if (s.pendingApproval?.code?.toUpperCase() === code) {
                  matchedSession = s
                  // Preserve policy-decorated approval from recentAgyApprovals (keeps isHighRisk & syntheticAlways flags)
                  if (!matchedApproval || String(matchedApproval.code || '').toUpperCase() !== code) {
                    matchedApproval = s.pendingApproval
                  }
                  break
                }
              }
              // Check if the target session currently has a DIFFERENT pending approval code -> refuse as stale!
              const agentSession = (this.cachedAgySessions || []).find(
                s => s.id === (matchedSession?.id || cmd.agentId),
              )
              if (
                agentSession?.pendingApproval?.code &&
                agentSession.pendingApproval.code.toUpperCase() !== code
              ) {
                return {
                  ok: false,
                  stale: true,
                  code,
                  error: '该审批已过期，当前等待的是另一个步骤，已阻止误放行',
                }
              }
              if (matchedSession && matchedSession.pendingApproval?.code?.toUpperCase() === code) {
                matchedSession.pendingApproval = null
                matchedSession.status = effectiveType === 'approve' ? 'running' : 'idle'
                matchedSession.statusLabel = effectiveType === 'approve' ? '🟢 运行中' : '已完成'
              }
            } else if (cmd.agentId) {
              for (const s of this.cachedAgySessions || []) {
                if (s.id === cmd.agentId) {
                  matchedSession = s
                  if (s.pendingApproval) {
                    matchedApproval = s.pendingApproval
                    s.pendingApproval = null
                    s.status = effectiveType === 'approve' ? 'running' : 'idle'
                    s.statusLabel = effectiveType === 'approve' ? '🟢 运行中' : '已完成'
                  }
                  break
                }
              }
            }
            let effectiveOptionIndex = cmd.optionIndex
            let rememberedConnectRpcFamily = null
            if (
              effectiveType === 'approve'
              && !cmd._sharedDesktopMemberApproval
              && !this.agyAcpClient?.hasPendingPermission?.(code, matchedSession?.id || matchedApproval?.agentId || cmd.agentId)
              && Array.isArray(matchedApproval?.options)
            ) {
              const targetConvId = matchedSession?.id || matchedApproval?.agentId || cmd.agentId
              const pickedOpt = matchedApproval.options.find(
                o => Number(o?.index) === Number(cmd.optionIndex),
              )
              if (pickedOpt?.isSyntheticAlways && pickedOpt?.familyKey) {
                const added = this.permissionPolicyStore.addConversationAlwaysAllow({
                  harness: 'antigravity-ide',
                  conversationId: targetConvId,
                  familyKey: pickedOpt.familyKey,
                })
                if (added?.ok) rememberedConnectRpcFamily = pickedOpt.displayLabel || pickedOpt.familyKey
                effectiveOptionIndex = 1
              } else if (
                (Number(cmd.optionIndex) === 2 || Number(cmd.optionIndex) === 3)
                && !matchedApproval?.isHighRisk
                && /always|始终允许/i.test(String(pickedOpt?.label || ''))
              ) {
                // Also persist safe conversation-level fallback when user clicks native Always (2 or 3)
                // so MCP tools / commands remain auto-approved even if Antigravity LS ignores persistGrants.
                const candidate = matchedApproval?.alwaysAllowSuggestion || extractAlwaysAllowCandidate({
                  kind: matchedApproval?.kind || 'permission',
                  toolName: matchedApproval?.toolName || 'tool',
                  commandLine: matchedApproval?.commandLine || matchedApproval?.permissionTarget || '',
                  targetPath: matchedApproval?.permissionTarget || '',
                  cwd: matchedSession?.cwd || cmd.cwd || '',
                })
                if (candidate?.familyKey) {
                  const added = this.permissionPolicyStore.addConversationAlwaysAllow({
                    harness: 'antigravity-ide',
                    conversationId: targetConvId,
                    familyKey: candidate.familyKey,
                  })
                  if (added?.ok) rememberedConnectRpcFamily = candidate.displayLabel || candidate.familyKey
                }
              }
            }
            const res = await executeAntigravityIdeAction(
              {
                type: effectiveType,
                code,
                optionIndex: effectiveOptionIndex,
                answers: cmd.answers,
                questions: cmd.questions,
                agentId: matchedSession?.id || matchedApproval?.agentId || cmd.agentId,
                cwd: (cmd._sharedDesktopBypass && cmd.cwd) ? cmd.cwd : (matchedSession?.cwd || cmd.cwd),
                pendingApproval: matchedApproval,
              },
              {
                execImpl: this.execImpl,
                fetchImpl: this.fetch,
                acpClient: this.agyAcpClient,
                disableGuiFallback: Boolean(cmd._sharedDesktopBypass),
              },
            )
            if (res?.ok && code) {
              this.settledAgyApprovals.add(code)
              while (this.settledAgyApprovals.size > 300) {
                const oldest = this.settledAgyApprovals.values().next().value
                this.settledAgyApprovals.delete(oldest)
              }
            }
            if (rememberedConnectRpcFamily || res?.permissionPolicy) {
              this.resetHeartbeatSyncAnchor()
            }
            this.logger?.log?.(
              `[dsh-feishu] Antigravity ${effectiveType} (${code}, option=${cmd.optionIndex ?? 1}) -> ok=${res?.ok} engine=${res?.engine || 'fallback'} msg=${res?.message || res?.error || ''}`,
            )
            return {
              ...res,
              code,
              decision: res?.decision || (effectiveType === 'approve' ? (rememberedConnectRpcFamily ? 'allowed-session-family' : 'allowed-once') : 'rejected'),
              ...(rememberedConnectRpcFamily
                ? {
                  familyKey: rememberedConnectRpcFamily,
                  permissionPolicy: this.permissionPolicyStore.getPublicSnapshot(),
                }
                : {}),
            }
          }
          const rememberedExt = code ? this.recentExtApprovals.get(code) : null
          const extTargetId =
            cmd.agentId
            || rememberedExt?.session?.id
            || rememberedExt?.approval?.agentId
            || (code.startsWith('CDX-') || code.startsWith('CDXQ-')
              ? 'codex'
              : code.startsWith('WB-') || code.startsWith('WBQ-')
                ? 'workbuddy'
                : code.startsWith('CLD-')
                  ? 'claude'
                  : '')
          const extAdapter = this.harnessRouter?.getAdapter(extTargetId)
          if (extAdapter && typeof extAdapter.resolveApproval === 'function') {
            if (rememberedExt?.session && rememberedExt.session.pendingApproval?.code?.toUpperCase() === code) {
              rememberedExt.session.pendingApproval = null
              rememberedExt.session.status = effectiveType === 'approve' ? 'running' : 'idle'
              rememberedExt.session.statusLabel = effectiveType === 'approve' ? '🟢 运行中' : '已完成'
            }
            const extRes = await extAdapter.resolveApproval({
              sessionId: cmd.agentId || rememberedExt?.session?.id || rememberedExt?.approval?.agentId || '',
              code,
              allow: effectiveType === 'approve',
              optionIndex: cmd.optionIndex,
              answers: cmd.answers,
              questions: cmd.questions,
            })
            if (extRes?.permissionPolicy) {
              this.resetHeartbeatSyncAnchor()
            }
            return extRes
          }
          const rememberedDsh = code ? this.recentDshApprovals.get(code) : null
          let matchedDshSession = rememberedDsh?.session || null
          let matchedDshApproval = rememberedDsh?.approval || null
          if (code) {
            for (const ds of this.cachedDiskSessions || []) {
              if (ds.pendingApproval?.code?.toUpperCase() === code) {
                matchedDshSession = ds
                matchedDshApproval = ds.pendingApproval
                break
              }
            }
            const agentDiskSess = (this.cachedDiskSessions || []).find(
              ds => ds.id === (matchedDshSession?.id || cmd.agentId),
            )
            const incomingCallId = String(cmd.callId || matchedDshApproval?.callId || '').trim()
            const diskPendingCallId = String(agentDiskSess?.pendingApproval?.callId || '').trim()
            const isSameDshCallAcrossChannels = Boolean(
              incomingCallId && diskPendingCallId && incomingCallId === diskPendingCallId,
            )
            const diskCodeUpper = String(agentDiskSess?.pendingApproval?.code || '').toUpperCase()
            const isSameDshChannelDifferentCode =
              (code.startsWith('DSHA-') && diskCodeUpper.startsWith('DSHA-')) ||
              (code.startsWith('DSHACP-A-') && diskCodeUpper.startsWith('DSHACP-A-')) ||
              (code.startsWith('DSHHL-A-') && diskCodeUpper.startsWith('DSHHL-A-'))
            const isCallIdLessSameAgentApproval = Boolean(
              !isSameDshChannelDifferentCode &&
                (!incomingCallId || !diskPendingCallId) &&
                agentDiskSess?.pendingApproval?.kind === 'approval' &&
                (code.startsWith('DSHACP-A-') ||
                  code.startsWith('DSHHL-A-') ||
                  code.startsWith('DSHA-') ||
                  diskCodeUpper.startsWith('DSHA-')),
            )
            if (
              diskCodeUpper &&
              diskCodeUpper !== code &&
              !isSameDshCallAcrossChannels &&
              !isCallIdLessSameAgentApproval
            ) {
              return {
                ok: false,
                stale: true,
                code,
                error: '该审批已过期，当前等待的是另一个步骤，已阻止误放行',
              }
            }
          } else if (cmd.agentId) {
            for (const ds of this.cachedDiskSessions || []) {
              if (ds.id === cmd.agentId) {
                matchedDshSession = ds
                if (ds.pendingApproval) matchedDshApproval = ds.pendingApproval
                break
              }
            }
          }
          const targetDshAgentId =
            matchedDshApproval?.agentId || matchedDshSession?.id || cmd.agentId || ''
          const targetCallId = cmd.callId || matchedDshApproval?.callId || ''
          const targetToolName = cmd.toolName || matchedDshApproval?.toolName || ''
          const targetQuestions =
            Array.isArray(cmd.questions) && cmd.questions.length > 0
              ? cmd.questions
              : matchedDshApproval?.questions || []
          const hasObjectAnswers = Boolean(
            cmd.answers && typeof cmd.answers === 'object' && !Array.isArray(cmd.answers) && Object.keys(cmd.answers).length > 0,
          )
          const isCuaApproval = Boolean(
            /^cua_/i.test(String(targetToolName || '')) ||
              targetQuestions.some(
                q =>
                  q?.intentKind === 'approval' ||
                  q?.id === 'cua-app-access' ||
                  q?.id === 'cua-mouse-control' ||
                  q?.id === 'cua-system-input',
              ),
          )
          const isQuestionInteraction =
            matchedDshApproval?.kind === 'question' ||
            code.startsWith('DSHQ-') ||
            code.startsWith('DSHACP-Q-') ||
            code.startsWith('DSHHL-Q-') ||
            Array.isArray(cmd.answers) ||
            hasObjectAnswers ||
            targetQuestions.length > 0
          const normalizedAnswers = isQuestionInteraction
            ? effectiveType === 'approve'
              ? buildNormalizedQuestionAnswers(targetQuestions, cmd.answers, cmd.optionIndex)
              : []
            : undefined

          const markDshInteractionSettled = async (extraCodes = []) => {
            const siblingCodes = []
            if (targetDshAgentId && targetCallId) {
              const cleanSid = String(targetDshAgentId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'SESS'
              const cleanCid = String(targetCallId).replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase() || 'CALL'
              siblingCodes.push(
                `DSHQ-${cleanSid}-${cleanCid}`,
                `DSHACP-Q-${cleanSid}-${cleanCid}`,
                `DSHHL-Q-${cleanSid}-${cleanCid}`,
                `DSHACP-A-${cleanSid}-${cleanCid}`,
                `DSHHL-A-${cleanSid}-${cleanCid}`,
              )
              this.settledDshCallKeys.add(`${targetDshAgentId}:${targetCallId}`)
              while (this.settledDshCallKeys.size > 300) {
                const oldestKey = this.settledDshCallKeys.values().next().value
                this.settledDshCallKeys.delete(oldestKey)
              }
            }
            const codesToSettle = new Set(
              [code, matchedDshApproval?.code, ...siblingCodes, ...extraCodes]
                .map(c => String(c || '').trim().toUpperCase())
                .filter(Boolean),
            )
            for (const c of codesToSettle) {
              this.settledDshApprovals.add(c)
            }
            while (this.settledDshApprovals.size > 300) {
              const oldest = this.settledDshApprovals.values().next().value
              this.settledDshApprovals.delete(oldest)
            }
            for (const ds of this.cachedDiskSessions || []) {
              const dsAppCode = String(ds.pendingApproval?.code || '').trim().toUpperCase()
              const sameCall =
                Boolean(targetCallId && ds.pendingApproval?.callId === targetCallId) &&
                (!targetDshAgentId || ds.id === targetDshAgentId)
              const codeMatches = Boolean(dsAppCode && codesToSettle.has(dsAppCode))
              const allowAgentOnlyClear = !code && Boolean(targetDshAgentId && ds.id === targetDshAgentId && ds.pendingApproval)
              if (codeMatches || sameCall || allowAgentOnlyClear) {
                if (dsAppCode) this.settledDshApprovals.add(dsAppCode)
                ds.pendingApproval = null
                ds.status = effectiveType === 'approve' ? 'running' : 'idle'
                ds.turnState = effectiveType === 'approve' ? 'running' : 'idle'
                ds.statusLabel = effectiveType === 'approve' ? '🟢 运行中' : '已完成'
              }
            }
            if (this.config?.dshHome) {
              await removePendingDshInteraction(this.config.dshHome, {
                code,
                callId: targetCallId,
                agentId: targetDshAgentId,
              })
            }
          }

          // Channel 1: Live DSH ACP native `session/request_permission` & `user-questions/request` bridge
          if (this.dshAcpRunner?.hasPendingApproval?.(code, targetDshAgentId, targetCallId)) {
            const acpRes = this.dshAcpRunner.resolveApproval({
              code,
              allow: effectiveType === 'approve',
              optionIndex: cmd.optionIndex,
              answers: normalizedAnswers,
              questions: targetQuestions,
              agentId: targetDshAgentId,
              callId: targetCallId,
            })
            if (acpRes?.ok) {
              if (acpRes.permissionPolicy) this.resetHeartbeatSyncAnchor()
              await markDshInteractionSettled([acpRes.code])
              return acpRes
            }
            return acpRes
          }

          // Channel 2: Same-process FeishuBridge (when running inside DSH Desktop host directly).
          // Skip for external child-process prefixes (`DSHHL-*` / `DSHACP-*`) so in-process Desktop
          // bridge never steals responses meant for an external headless/ACP child process.
          const isExternalChildDshCode = code.startsWith('DSHHL-') || code.startsWith('DSHACP-')
          const bridgeRes = isExternalChildDshCode
            ? { ok: false, error: 'external_child_dsh_code' }
            : await this.bridge.executeHubCommand({
              ...cmd,
              type: effectiveType,
              agentId: targetDshAgentId,
              callId: targetCallId,
              questions: targetQuestions,
              ...(normalizedAnswers ? { answers: normalizedAnswers } : {}),
            })
          if (bridgeRes?.ok) {
            await markDshInteractionSettled([bridgeRes.code])
            return bridgeRes
          }

          // Channel 3: Lightweight DSH Desktop Cordis bridge over ~/.dsh IPC with explicit ack verification
          let desktopBridgeAck = null
          if (this.config?.dshHome) {
            const writeStartedAt = Date.now()
            await writePendingDshInteractionResponse(this.config.dshHome, {
              code,
              ...(code.startsWith('DSHHL-')
                ? { targetEngine: 'dsh-headless' }
                : code.startsWith('DSHACP-')
                  ? { targetEngine: 'dsh-acp' }
                  : {}),
              callId: targetCallId,
              agentId: targetDshAgentId,
              toolName: targetToolName,
              allow: effectiveType === 'approve',
              decision:
                effectiveType === 'approve'
                  ? isQuestionInteraction
                    ? 'answered'
                    : 'allowed-once'
                  : 'rejected',
              optionIndex: cmd.optionIndex,
              ...(normalizedAnswers ? { answers: normalizedAnswers } : {}),
              ...(targetQuestions.length > 0 ? { questions: targetQuestions } : {}),
            })
            const waitBudgetMs = Math.max(
              200,
              Number(
                isQuestionInteraction && !isCuaApproval
                  ? Math.min(this.dshApprovalAckTimeoutMs || 1600, 900)
                  : this.dshApprovalAckTimeoutMs || 1600,
              ),
            )
            const deadline = Date.now() + waitBudgetMs
            while (Date.now() < deadline) {
              desktopBridgeAck = await findPendingDshInteractionAck(this.config.dshHome, {
                code,
                callId: targetCallId,
                agentId: targetDshAgentId,
                since: writeStartedAt - 500,
              })
              if (desktopBridgeAck) break
              await new Promise(r => setTimeout(r, 80))
            }
          }

          if (desktopBridgeAck) {
            await markDshInteractionSettled([desktopBridgeAck.code, desktopBridgeAck.bridgeCode])
            const ackEngine = desktopBridgeAck.appliedBy || 'dsh-desktop-bridge'
            if (isQuestionInteraction) {
              return {
                ok: true,
                code,
                decision: effectiveType === 'approve' ? 'answered' : 'rejected',
                answers: normalizedAnswers || [],
                engine: ackEngine,
                message: isCuaApproval
                  ? (effectiveType === 'approve' ? '✅ 电脑端 DSH 已收到并放行该电脑控制授权' : '已拒绝该电脑控制授权')
                  : (effectiveType === 'approve' ? '✅ 电脑端 DSH 已收到选择并继续执行' : '已跳过该选择弹窗'),
              }
            }
            return {
              ok: true,
              code,
              decision: effectiveType === 'approve' ? 'allowed-once' : 'rejected',
              engine: ackEngine,
              message:
                effectiveType === 'approve'
                  ? '✅ 电脑端 DSH 已收到并放行本次操作'
                  : '已拒绝该工具调用',
            }
          }

          if (isQuestionInteraction && !isCuaApproval) {
            if (effectiveType !== 'approve') {
              await markDshInteractionSettled()
              return {
                ok: true,
                code,
                decision: 'rejected',
                answers: [],
                message: '已跳过该选择弹窗',
              }
            }
            const questionReplyPayload = {
              kind: 'answer_to_pending_question',
              tool: matchedDshApproval?.toolName || 'ask_user_question',
              callId: targetCallId,
              questions: targetQuestions,
              answers: normalizedAnswers || [],
            }
            const replyPreview = formatUserQuestionReplyText(JSON.stringify(questionReplyPayload))
            if (targetDshAgentId && this.dshHeadlessRunner) {
              const hlRes = await this.dshHeadlessRunner.runTurn({
                sessionId: targetDshAgentId,
                text: replyPreview,
                cwd: matchedDshSession?.cwd || matchedDshApproval?.cwd || cmd.cwd,
                questionReply: questionReplyPayload,
              })
              if (hlRes?.ok || hlRes?.busy) {
                await markDshInteractionSettled()
                if (replyPreview) {
                  const nowTs = Date.now()
                  const list = this.pendingUserPrompts.get(targetDshAgentId) || []
                  list.push({ text: replyPreview, time: nowTs })
                  this.pendingUserPrompts.set(targetDshAgentId, list)
                  if (matchedDshSession && Array.isArray(matchedDshSession.transcript)) {
                    matchedDshSession.transcript = [
                      ...matchedDshSession.transcript,
                      {
                        index: matchedDshSession.transcript.length,
                        role: 'user',
                        text: replyPreview,
                        thinking: '',
                        tools: [],
                        toolCalls: [],
                        time: nowTs,
                      },
                    ]
                    matchedDshSession.lastActivity = nowTs
                    matchedDshSession.updatedAt = nowTs
                  }
                }
                return {
                  ok: true,
                  code,
                  decision: 'answered',
                  answers: normalizedAnswers || [],
                  message: hlRes?.ok ? '✅ 已提交选择并继续执行' : '✅ 已同步选择到电脑端 DSH',
                }
              }
              return hlRes
            }
            return {
              ok: false,
              code,
              error: '⚠️ 未检测到电脑端 DSH 选择桥接，也无法唤醒会话提交回答，请在电脑端完成选择',
            }
          }

          // No ack from Desktop Bridge and not handled by ACP/in-process bridge:
          // Clean up unconsumed IPC response and NEVER fake success or clear `pendingApproval`!
          if (this.config?.dshHome) {
            await consumePendingDshInteractionResponse(this.config.dshHome, {
              code,
              callId: targetCallId,
              agentId: targetDshAgentId,
              toolName: targetToolName,
            })
          }
          if (code.startsWith('DSHA-') || code.startsWith('DSHACP-') || code.startsWith('DSHHL-') || matchedDshApproval) {
            const bridgeStatus = this.config?.dshHome
              ? await readDesktopBridgeStatus(this.config.dshHome)
              : { active: false }
            return {
              ok: false,
              code,
              bridgeMissing: !bridgeStatus.active,
              error: !bridgeStatus.active
                ? '⚠️ 批准未送达电脑端：当前未检测到 DeepSeek Harness 桌面审批桥接。请先在电脑桌面端点击「允许一次」；如需永久支持手机审批桌面端弹窗，请在电脑终端运行一次 node scripts/register-dsh-desktop-bridge.mjs 并重启 DeepSeek Harness。'
                : '⚠️ 电脑端 DSH 未确认收到该审批（可能已在电脑端处理或已超时），待审批卡片已保留，请检查电脑桌面端状态。',
            }
          }

          return bridgeRes
        }
        case 'prompt':
        case 'steer':
        case 'stop': {
          const targetId = String(cmd.agentId ?? '')
          const matchedAnySess =
            (this.cachedAgySessions || []).find(s => s.id === targetId) ||
            (this.cachedExternalSessions || []).find(s => s.id === targetId) ||
            (this.cachedDiskSessions || []).find(s => s.id === targetId)
          const effectiveCwd = (cmd._sharedDesktopBypass && cmd.cwd)
            ? cmd.cwd
            : (matchedAnySess?.cwd || cmd.cwd || this.config?.defaultWorkspace || '')
          let effectiveText = String(cmd.text ?? cmd.prompt ?? '').trim()
          let imagePaths = []
          let savedFiles = []
          if ((type === 'prompt' || type === 'steer') && Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
            const persisted = await persistCommandAttachments(cmd.attachments, {
              cwd: effectiveCwd,
              dshHome: cmd._memberDshHome || this.config.dshHome,
              agentId: targetId,
            })
            if (!persisted.ok || persisted.savedFiles.length === 0 || persisted.rejectedCount > 0) {
              return {
                ok: false,
                error:
                  persisted.error ||
                  `共上传 ${cmd.attachments.length} 个附件，其中 ${persisted.rejectedCount} 个保存失败，指令未执行`,
              }
            }
            savedFiles = persisted.savedFiles
            imagePaths = persisted.imagePaths
            effectiveText = persisted.enrichPrompt(effectiveText)
          }

          const requestedModel = String(cmd.model || '').trim()
          if (requestedModel && targetId) {
            this.sessionModelOverrides.set(targetId, requestedModel)
          }
          if (targetId && cmd.fromRelay) {
            this.registerRelaySafeSession(targetId, cmd)
          }

          if (isAntigravityIdeSessionId(targetId)) {
            const sess = (this.cachedAgySessions || []).find(s => s.id === targetId)
            if (type === 'prompt' || type === 'steer') {
              this.agyAcpClient?.clearTurnError?.(targetId)
            }
            const res = await executeAntigravityIdeAction(
              {
                type,
                agentId: targetId,
                text: effectiveText,
                cwd: (cmd._sharedDesktopBypass && cmd.cwd) ? cmd.cwd : (sess?.cwd || cmd.cwd),
                model: requestedModel,
                modelLabel: requestedModel || sess?.model || '',
                imagePaths,
              },
              {
                execImpl: this.execImpl,
                fetchImpl: this.fetch,
                acpClient: this.agyAcpClient,
                disableGuiFallback: Boolean(cmd._sharedDesktopBypass),
              },
            )
            if (res.ok && (type === 'prompt' || type === 'steer')) {
              const trimmedText = effectiveText
              if (trimmedText) {
                const nowTs = Date.now()
                const list = this.pendingUserPrompts.get(targetId) || []
                list.push({ text: trimmedText, time: nowTs })
                this.pendingUserPrompts.set(targetId, list)
                if (sess && Array.isArray(sess.transcript)) {
                  sess.transcript = [
                    ...sess.transcript,
                    {
                      index: sess.transcript.length,
                      role: 'user',
                      text: trimmedText,
                      thinking: '',
                      tools: [],
                      time: nowTs,
                    },
                  ]
                  sess.lastActivity = nowTs
                  sess.updatedAt = nowTs
                }
              }
            }
            return {
              ...res,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
          const extAdapter = this.harnessRouter?.getAdapter(targetId)
          if (extAdapter) {
            const extSess = (this.cachedExternalSessions || []).find(s => s.id === targetId)
            if (extSess?.controlMode === 'observe-only') {
              return {
                ok: false,
                error: `该 ${extAdapter.label || extAdapter.id} 会话当前正在电脑独立终端运行中（只读观测模式），请等待回合结束后再从手机续聊`,
              }
            }
            if (type === 'stop' && typeof extAdapter.stopSession === 'function') {
              const stopRes = await extAdapter.stopSession({
                sessionId: targetId,
                cwd: extSess?.cwd || cmd.cwd,
                execImpl: this.execImpl,
              })
              this.logger?.log?.(
                `[dsh-feishu] ⏹ ${extAdapter.label || extAdapter.id} stop (${targetId}) -> ok=${stopRes?.ok} msg=${stopRes?.message || stopRes?.error || ''}`,
              )
              return stopRes
            }
            if ((type === 'prompt' || type === 'steer') && typeof extAdapter.sendPrompt === 'function') {
              this.logger?.log?.(
                `[dsh-feishu] 📨 ${extAdapter.label || extAdapter.id} ${type} (${targetId}) -> "${effectiveText.slice(0, 60)}"`,
              )
              const extRes = await extAdapter.sendPrompt({
                sessionId: targetId,
                text: effectiveText,
                cwd: extSess?.cwd || cmd.cwd,
                model: requestedModel,
                imagePaths,
                mode: type,
                execImpl: this.execImpl,
              })
              if (extRes?.ok && effectiveText) {
                const nowTs = Date.now()
                const list = this.pendingUserPrompts.get(targetId) || []
                list.push({ text: effectiveText, time: nowTs })
                this.pendingUserPrompts.set(targetId, list)
                if (extSess && Array.isArray(extSess.transcript)) {
                  const lastMsg = extSess.transcript[extSess.transcript.length - 1]
                  if (!lastMsg || lastMsg.role !== 'user' || String(lastMsg.text || '').trim() !== effectiveText) {
                    extSess.transcript = [
                      ...extSess.transcript,
                      {
                        index: extSess.transcript.length,
                        role: 'user',
                        text: effectiveText,
                        thinking: '',
                        tools: [],
                        toolCalls: [],
                        time: nowTs,
                      },
                    ]
                  }
                  extSess.status = 'running'
                  extSess.turnState = 'thinking'
                  extSess.statusLabel = '🟢 运行中'
                  extSess.lastActivity = nowTs
                  extSess.updatedAt = nowTs
                }
              }
              this.logger?.log?.(
                `[dsh-feishu] ${extRes?.ok ? '✅' : '⚠️'} ${extAdapter.label || extAdapter.id} ${type} result (${targetId}) -> ok=${extRes?.ok} msg=${extRes?.message || extRes?.error || ''}`,
              )
              return {
                ...extRes,
                ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
              }
            }
          }
          const enrichedCmd =
            effectiveText && effectiveText !== cmd.text
              ? { ...cmd, text: effectiveText, prompt: effectiveText }
              : cmd
          const bridgeRes = await this.bridge.executeHubCommand(enrichedCmd)
          if (!bridgeRes?.ok && bridgeRes?.error === '找不到该任务会话') {
            if (type === 'stop' && this.dshHeadlessRunner?.isRunning(targetId)) {
              return this.dshHeadlessRunner.stop(targetId)
            }
            const diskSess = (this.cachedDiskSessions || []).find(s => s.id === targetId)
            if (diskSess && (type === 'prompt' || type === 'steer')) {
              const trimmedText = effectiveText
              const headlessRes = await this.dshHeadlessRunner.runTurn({
                sessionId: targetId,
                text: trimmedText,
                cwd: diskSess.cwd || cmd.cwd,
                model: requestedModel,
              })
              if (headlessRes.ok && trimmedText) {
                const nowTs = Date.now()
                this.recentDshTurnErrors?.delete(targetId)
                const list = this.pendingUserPrompts.get(targetId) || []
                list.push({ text: trimmedText, time: nowTs })
                this.pendingUserPrompts.set(targetId, list)
                diskSess.status = 'running'
                diskSess.statusLabel = '🟢 运行中'
                diskSess.lastActivity = nowTs
                diskSess.updatedAt = nowTs
              }
              return {
                ...headlessRes,
                ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
              }
            }
          }
          return {
            ...bridgeRes,
            ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
          }
        }
        case 'new_session': {
          const explicitCwd = this.expandUserPath(cmd.cwd)
          if (explicitCwd) {
            try {
              await mkdir(explicitCwd, { recursive: true })
            } catch (err) {
              if (cmd.createDir) {
                return {
                  ok: false,
                  error: `无法创建工作区目录 (${explicitCwd}): ${err?.message || '权限不足或路径非法'}`,
                }
              }
            }
          }
          const newCwd = explicitCwd || this.config?.defaultWorkspace || process.cwd()
          let effectivePrompt = String(cmd.prompt || cmd.text || '').trim()
          let imagePaths = []
          let savedFiles = []
          if (Array.isArray(cmd.attachments) && cmd.attachments.length > 0) {
            const persisted = await persistCommandAttachments(cmd.attachments, {
              cwd: newCwd,
              dshHome: cmd._memberDshHome || this.config.dshHome,
            })
            if (!persisted.ok || persisted.savedFiles.length === 0 || persisted.rejectedCount > 0) {
              return {
                ok: false,
                error:
                  persisted.error ||
                  `共上传 ${cmd.attachments.length} 个附件，其中 ${persisted.rejectedCount} 个保存失败，任务未创建`,
              }
            }
            savedFiles = persisted.savedFiles
            imagePaths = persisted.imagePaths
            effectivePrompt = persisted.enrichPrompt(effectivePrompt)
          }
          const requestedNewModel = String(cmd.model || '').trim()
          // Pre-register isolated relay root BEFORE spawning any harness (Claude/Codex/DSH/Agy/WorkBuddy)
          // so even the very first permission check or out-of-process Claude hook recognizes the safe root immediately.
          if (cmd.fromRelay) {
            this.registerRelaySafeSession('', cmd)
          }
          if (cmd.harness === 'antigravity-ide') {
            const agyRes = await executeAntigravityIdeAction(
              {
                type: 'new_session',
                title: cmd.title,
                prompt: effectivePrompt,
                cwd: explicitCwd || cmd.cwd,
                model: requestedNewModel,
                imagePaths,
              },
              {
                execImpl: this.execImpl,
                fetchImpl: this.fetch,
                acpClient: this.agyAcpClient,
                disableGuiFallback: Boolean(cmd._sharedDesktopBypass),
                onSessionCreated: cmd.fromRelay
                  ? (createdId) => {
                      if (createdId) this.registerRelaySafeSession(createdId, cmd)
                      cmd._onSessionCreated?.(createdId)
                    }
                  : (cmd._onSessionCreated || null),
              },
            )
            if (agyRes?.agentId && requestedNewModel) {
              this.sessionModelOverrides.set(agyRes.agentId, requestedNewModel)
            }
            if (agyRes?.agentId && cmd.fromRelay) {
              this.registerRelaySafeSession(agyRes.agentId, cmd)
            }
            return {
              ...agyRes,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
          const extAdapter = this.harnessRouter?.getAdapter(cmd.harness)
          if (extAdapter && typeof extAdapter.createSession === 'function') {
            this.logger?.log?.(
              `[dsh-feishu] 🚀 ${extAdapter.label || extAdapter.id} new_session -> "${effectivePrompt.slice(0, 60)}"`,
            )
            const extNewRes = await extAdapter.createSession({
              title: cmd.title,
              prompt: effectivePrompt,
              cwd: explicitCwd || cmd.cwd,
              model: requestedNewModel,
              imagePaths,
              execImpl: this.execImpl,
              ...(cmd.fromRelay
                ? {
                    onSessionCreated: (createdId) => {
                      if (createdId) this.registerRelaySafeSession(createdId, cmd)
                      cmd._onSessionCreated?.(createdId)
                    },
                  }
                : cmd._onSessionCreated
                  ? { onSessionCreated: cmd._onSessionCreated }
                  : {}),
            })
            this.logger?.log?.(
              `[dsh-feishu] ${extNewRes?.ok ? '✅' : '⚠️'} ${extAdapter.label || extAdapter.id} new_session result -> ok=${extNewRes?.ok} id=${extNewRes?.agentId || ''} msg=${extNewRes?.message || extNewRes?.error || ''}`,
            )
            if (extNewRes?.agentId && requestedNewModel) {
              this.sessionModelOverrides.set(extNewRes.agentId, requestedNewModel)
            }
            if (extNewRes?.agentId && cmd.fromRelay) {
              this.registerRelaySafeSession(extNewRes.agentId, cmd)
            }
            return {
              ...extNewRes,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
          const bridgeNewRes = await this.bridge.executeHubCommand({
            ...cmd,
            cwd: explicitCwd || cmd.cwd,
            prompt: effectivePrompt,
            text: effectivePrompt,
          })
          if (!bridgeNewRes?.ok && bridgeNewRes?.error === '当前 DSH 实例不支持动态创建会话') {
            const hlNewRes = await this.dshHeadlessRunner.runTurn({
              isNew: true,
              title: cmd.title,
              text: effectivePrompt,
              cwd: newCwd,
              model: requestedNewModel,
            })
            if (hlNewRes?.agentId && requestedNewModel) {
              this.sessionModelOverrides.set(hlNewRes.agentId, requestedNewModel)
            }
            if (hlNewRes?.agentId && cmd.fromRelay) {
              this.registerRelaySafeSession(hlNewRes.agentId, cmd)
            }
            return {
              ...hlNewRes,
              ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
            }
          }
          if (bridgeNewRes?.agentId && cmd.fromRelay) {
            this.registerRelaySafeSession(bridgeNewRes.agentId, cmd)
          }
          return {
            ...bridgeNewRes,
            ...(savedFiles.length > 0 ? { savedAttachments: savedFiles.map(f => ({ name: f.name, path: f.preferredPath })) } : {}),
          }
        }
        case 'load_full_transcript': {
          const targetId = String(cmd.agentId || '').trim()
          if (!targetId) return { ok: false, error: 'agentId is required' }
          if (isAntigravityIdeSessionId(targetId)) {
            const agySessions = await loadAntigravityIdeSessions({
              brainDirs: this.config.antigravityBrainDirs || undefined,
              dshHome: this.config.dshHome,
              maxSessions: 1,
              maxMessages: Math.max(14, Math.min(300, Number(cmd.maxMessages) || 120)),
              targetConversationId: targetId,
              settledApprovals: this.settledAgyApprovals,
              execImpl: this.execImpl,
              fetchImpl: this.fetch,
            })
            const found = agySessions.find(s => s.id === targetId)
            if (found) {
              const rawId = found.rawId || toRawConversationId(targetId)
              const acpErr = rawId ? this.agyAcpClient?.getActiveOverlays?.()?.errorByRawId?.get(rawId) : null
              const hydrated = acpErr ? this.applyAgyAcpErrorOverlay(found, acpErr) : found
              return {
                ok: true,
                agentId: targetId,
                totalCount: hydrated.messageCount || hydrated.transcript?.length || 0,
                transcript: hydrated.transcript || [],
              }
            }
          }
          const extAdapter = this.harnessRouter?.getAdapter(targetId)
          if (extAdapter && typeof extAdapter.listSessions === 'function') {
            const extList = await extAdapter.listSessions({ maxMessages: cmd.maxMessages || 200 })
            const found = (extList || []).find(s => s.id === targetId)
            if (found) {
              return {
                ok: true,
                agentId: targetId,
                totalCount: found.messageCount || found.transcript?.length || 0,
                transcript: found.transcript || [],
              }
            }
          }
          const diskList = await loadDiskSessionsFromDshHome(this.config.dshHome, {
            maxSessions: 80,
            maxMessages: 120,
          })
          const foundDisk = diskList.find(s => s.id === targetId)
          if (foundDisk) {
            return {
              ok: true,
              agentId: targetId,
              totalCount: foundDisk.messageCount || foundDisk.transcript?.length || 0,
              transcript: foundDisk.transcript || [],
            }
          }
          return { ok: false, error: '未找到该会话的完整历史记录' }
        }
        case 'install_agy_cli': {
          if (this.agyCliInstalling) {
            return {
              ok: true,
              started: true,
              alreadyRunning: true,
              message: '⏳ 电脑端已在后台安装官方 agy CLI，请稍候约 20-60 秒...',
            }
          }
          this.agyCliInstalling = true
          this.agyCliInstallError = ''
          this.lastAgyHostStatusAt = 0
          const runInstallTask = async () => {
            try {
              const installRes = await installAntigravityCli({
                acpClient: this.execImpl ? null : this.agyAcpClient,
                execImpl: this.execImpl,
              })
              if (!installRes.ok) {
                this.agyCliInstallError = installRes.error || '安装失败'
              }
              invalidateAntigravityModelCatalogCache()
              invalidateAntigravityPluginsCache()
              return installRes
            } catch (err) {
              this.agyCliInstallError = safeError(err) || '安装异常'
              return { ok: false, error: this.agyCliInstallError }
            } finally {
              this.agyCliInstalling = false
              this.lastAgyHostStatusAt = 0
              this.scheduleFollowUpTick?.(200)
            }
          }
          // In live daemon mode (`this.timer`), run asynchronously so 220MB download NEVER blocks heartbeats!
          if (this.timer && !this.execImpl) {
            this.scheduleFollowUpTick?.(120)
            void runInstallTask().then(res => {
              this.pendingResults.push({
                id: `${cmd.id || 'install-agy'}-done`,
                type: 'install_agy_cli_done',
                at: Date.now(),
                ...res,
              })
              this.scheduleFollowUpTick?.(150)
            })
            return {
              ok: true,
              started: true,
              message: '⚡ 已在电脑后台启动官方 agy CLI 安装（自动继承系统代理，完成后手机自动刷新）',
            }
          }
          return await runInstallTask()
        }
        case 'login_agy_cli': {
          const loginRes = await triggerAntigravityCliLogin({
            execImpl: this.execImpl,
          })
          if (this.agyAcpClient) {
            this.agyAcpClient.authenticated = null
            this.agyAcpClient.lastAuthCheckAt = 0
          }
          this.lastAgyHostStatusAt = 0
          this.scheduleFollowUpTick?.(300)
          return loginRes
        }
        case 'set_permission_policy': {
          const policyRes = this.permissionPolicyStore.applyCommand(cmd)
          if (!policyRes?.ok) {
            return { ok: false, error: policyRes?.error || '更新审批档位失败' }
          }
          this.resetHeartbeatSyncAnchor()
          this.scheduleFollowUpTick?.(120)
          return {
            ok: true,
            scope: cmd.scope,
            harness: cmd.harness || undefined,
            conversationId: cmd.conversationId || cmd.agentId || undefined,
            mode: cmd.mode || undefined,
            permissionPolicy: policyRes.permissionPolicy,
            message: '✅ 已在电脑端生效并保存审批档位',
          }
        }
        case 'set_session_sync_policy': {
          const applied = this.applySessionSyncPolicy(cmd.sessionSyncPolicy || cmd)
          await this.refreshDshStats(true)
          this.resetHeartbeatSyncAnchor()
          this.scheduleFollowUpTick?.(80)
          return {
            ok: true,
            sessionSyncPolicy: applied.policy,
            message: '✅ 已在电脑端生效对话同步配置',
          }
        }
        case 'request_ax_permission': {
          const perm = await checkAccessibilityPermission({
            prompt: true,
            execImpl: this.execImpl || execFileAsync,
          })
          if (this.turbo) {
            this.turbo.axTrusted = Boolean(perm.trusted)
            this.turbo.lastAxCheckAt = Date.now()
          }
          return {
            ok: true,
            trusted: Boolean(perm.trusted),
            prompted: true,
            message: perm.trusted
              ? '✅ 当前电脑已具备 macOS 辅助功能权限'
              : '🔓 已在电脑端弹出 macOS「系统设置 → 辅助功能」授权窗口，请勾选开启',
          }
        }
        case 'upgrade_agent':
        case 'upgrade_turbo': {
          const runExec = this.execImpl || execFileAsync
          let gitSyncOk = false
          let gitSyncErr = ''
          try {
            // Prefer shallow single-branch fetch (90s timeout) so cross-region/domestic links
            // and hosts previously on a feature branch reliably update refs/remotes/origin/main.
            await runExec(
              'git',
              ['-C', REPO_ROOT, 'fetch', '--depth', '1', 'origin', '+refs/heads/main:refs/remotes/origin/main'],
              { timeout: 90_000 },
            )
            await runExec('git', ['-C', REPO_ROOT, 'checkout', '-f', '-B', 'main', 'origin/main'], { timeout: 20_000 })
            gitSyncOk = true
          } catch (firstErr) {
            gitSyncErr = safeError(firstErr)
            try {
              await runExec(
                'git',
                ['-C', REPO_ROOT, 'fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'],
                { timeout: 90_000 },
              )
              await runExec('git', ['-C', REPO_ROOT, 'checkout', '-f', '-B', 'main', 'origin/main'], { timeout: 20_000 })
              await runExec('git', ['-C', REPO_ROOT, 'reset', '--hard', 'origin/main'], { timeout: 25_000 })
              gitSyncOk = true
              gitSyncErr = ''
            } catch (secondErr) {
              gitSyncErr = safeError(secondErr) || gitSyncErr
            }
          }
          if (!gitSyncOk) {
            return {
              ok: false,
              error: `拉取最新代码失败：${gitSyncErr || 'Git 网络超时，请稍后重试'}`,
            }
          }
          let updatedVer = ''
          try {
            const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
            updatedVer = String(pkg?.version || '').trim()
          } catch { }
          if (process.platform !== 'win32') {
            try {
              await runExec(join(REPO_ROOT, 'dsh-turbo', 'enable-turbo.sh'), [], { timeout: 10_000 })
            } catch { }
          }
          try {
            const regScript = join(REPO_ROOT, 'scripts', 'register-dsh-desktop-bridge.mjs')
            const dshHomeDir = this.config?.dshHome || join(homedir(), '.dsh')
            if (
              !this.execImpl &&
              existsSync(regScript) &&
              (existsSync(join(dshHomeDir, 'profiles', 'desktop')) || Boolean(findDshBinary()))
            ) {
              await runExec(
                process.execPath,
                [regScript, '--dsh-home', dshHomeDir, '--plugin-dir', join(REPO_ROOT, 'dsh-feishu')],
                { timeout: 10_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
              )
            }
          } catch { }
          if (this.turbo) {
            await this.turbo.refreshAccessibilityState(true)
          }
          if (this.timer && !this.execImpl) {
            setTimeout(() => {
              try {
                const plistPath = join(homedir(), 'Library', 'LaunchAgents', 'com.dsh.remotecontrol.plist')
                if (process.platform === 'darwin' && existsSync(plistPath)) {
                  try {
                    const plistRaw = readFileSync(plistPath, 'utf8')
                    if (plistRaw.includes('daemon.mjs</string>') && !plistRaw.includes('<string>--replace</string>')) {
                      const patched = plistRaw.replace(
                        'daemon.mjs</string>',
                        'daemon.mjs</string>\n    <string>--replace</string>',
                      )
                      writeFileSync(plistPath, patched, 'utf8')
                    }
                  } catch { }
                }
                const child = spawn(
                  process.execPath,
                  [join(REPO_ROOT, 'dsh-feishu', 'daemon.mjs'), '--replace'],
                  { detached: true, stdio: 'ignore', ...(process.platform === 'win32' ? { windowsHide: true } : {}) },
                )
                child.unref()
              } catch { }
            }, 1800).unref?.()
          }
          return {
            ok: true,
            ...(updatedVer ? { version: updatedVer } : {}),
            engine: getTurboNativeBinaryPath() ? 'rust-native' : 'node-fsevents',
            message: updatedVer
              ? `⚡ 已同步最新代码 (v${updatedVer}) 并在后台热重启电脑端服务`
              : '⚡ 已同步最新代码并在后台热重启电脑端服务',
          }
        }
        case 'relay_check_git': {
          return await relayCheckGit({
            cwd: cmd.cwd,
          })
        }
        case 'relay_prepare_worktree': {
          return await relayPrepareWorktree({
            cwd: cmd.cwd,
            branch: cmd.branch,
            project: cmd.project,
            relayId: cmd.relayId,
          })
        }
        case 'relay_prepare_verifier_workspace': {
          return await relayPrepareVerifierWorkspace({
            gitRepoUrl: cmd.gitRepoUrl,
            branch: cmd.branch,
            targetDir: cmd.targetDir,
            project: cmd.project,
            relayId: cmd.relayId,
          })
        }
        case 'relay_cleanup_workspace': {
          return await relayCleanupWorkspace({
            targetPath: cmd.targetPath,
            repoCwd: cmd.repoCwd,
            kind: cmd.kind,
          })
        }
        case 'relay_git_push': {
          return await relayPushBranch({
            cwd: cmd.cwd,
            branch: cmd.branch,
          })
        }
        case 'relay_record_ui': {
          return await relayRecordUi(cmd.options || cmd)
        }
        // 兼容两种叫法：Web UI 早期发 remote_toggle/enable，插件内部统一用 remote_mode/active
        case 'remote_mode':
        case 'remote_toggle': {
          const active = cmd.active !== undefined ? cmd.active !== false : cmd.enable !== false
          return await this.bridge.executeHubCommand({ ...cmd, type: 'remote_mode', active })
        }
        default:
          return await this.bridge.executeHubCommand(cmd)
      }
    } catch (error) {
      const msg = safeError(error)
      this.logger?.warn?.(`dsh-feishu: hub command ${type} failed: ${msg}`)
      return { ok: false, error: msg }
    }
  }
}

