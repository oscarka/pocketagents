import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { detectMacSystemProxyEnv, findOfficialAgyCliPath } from '../antigravity-acp.js'
import { redactText } from '../redact.js'
import {
  AGY_IDE_PREFIX,
  EPHEMERAL_REVERT_HUB_IDLE_MS,
  buildCleanAgentApiEnv,
  ephemeralRevertState,
  execFileAsync,
  getDefaultAntigravityBrainDirs,
  isSafeAntigravityConvId,
  isTrustedAgyBinPath,
  localRevertCeilingByConvId,
  sessionParseCache,
  toRawConversationId,
  withUtf8Env,
} from './shared-utils.js'
import {
  discoverAntigravityHubInstances,
  invalidateLiveSummariesCache,
  probeHubsForTrajectory,
} from './hub-rpc.js'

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
  const cur = ephemeralRevertState.hub
  ephemeralRevertState.hub = null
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
  if (!ephemeralRevertState.hub) return
  if (ephemeralRevertState.hub.idleTimer) {
    clearTimeout(ephemeralRevertState.hub.idleTimer)
  }
  ephemeralRevertState.hub.idleTimer = setTimeout(() => {
    shutdownEphemeralRevertHub()
  }, idleMs)
  ephemeralRevertState.hub.idleTimer.unref?.()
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
    ephemeralRevertState.hub
    && ephemeralRevertState.hub.proc
    && !ephemeralRevertState.hub.proc.killed
    && ephemeralRevertState.hub.proc.exitCode === null
  ) {
    touchEphemeralRevertHubIdleTimer(idleMs)
    return {
      hub: {
        address: ephemeralRevertState.hub.address,
        port: ephemeralRevertState.hub.port,
        csrfToken: ephemeralRevertState.hub.csrfToken,
        binPath: ephemeralRevertState.hub.binPath,
        kind: 'agy-ephemeral-revert',
      },
    }
  }
  if (ephemeralRevertState.starting) {
    return ephemeralRevertState.starting
  }

  ephemeralRevertState.starting = (async () => {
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
      if (ephemeralRevertState.hub?.proc === child) {
        shutdownEphemeralRevertHub()
      }
    })
    child.on?.('exit', code => {
      exitedEarly = true
      exitCode = code
      if (ephemeralRevertState.hub?.proc === child) {
        if (ephemeralRevertState.hub.idleTimer) clearTimeout(ephemeralRevertState.hub.idleTimer)
        ephemeralRevertState.hub = null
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

    ephemeralRevertState.hub = {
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
    return await ephemeralRevertState.starting
  } finally {
    ephemeralRevertState.starting = null
  }
}

function withRpcTimeout(ms) {
  return typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(ms) } : {}
}

function isStepIndexOutOfBoundsError(msg) {
  return /step_index\s+out\s+of\s+bounds/i.test(String(msg || ''))
}

function normalizeUserTextForStepMatch(raw) {
  let s = String(raw || '').trim()
  const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(s)
  if (reqMatch) {
    s = reqMatch[1].trim()
  } else {
    s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '').trim()
  }
  s = s.replace(/\[手机端上传图片附件\s*\(\d+\s*张\)[^\]]*\]:?[\s\S]*$/i, '').trim()
  return s.replace(/\s+/g, ' ').trim()
}

function extractStepUserText(step) {
  if (!step || typeof step !== 'object') return ''
  const ui = step.userInput
  if (ui && typeof ui === 'object') {
    if (Array.isArray(ui.items) && ui.items.length > 0) {
      const joined = ui.items
        .map(it => (typeof it === 'string' ? it : String(it?.text || '')))
        .filter(Boolean)
        .join('\n')
        .trim()
      if (joined) return joined
    }
    if (typeof ui.userResponse === 'string' && ui.userResponse.trim()) return ui.userResponse
    if (typeof ui.text === 'string' && ui.text.trim()) return ui.text
  }
  if (typeof step.content === 'string' && step.content.trim()) return step.content
  return ''
}

function orderHubsForStepIndex(orderedHubs, stepIndex) {
  if (!Array.isArray(orderedHubs) || orderedHubs.length <= 1) return orderedHubs
  return [...orderedHubs].sort((a, b) => {
    const aCount = Number(a?.targetSummary?.stepCount)
    const bCount = Number(b?.targetSummary?.stepCount)
    const aCovers = Number.isFinite(aCount) && aCount > stepIndex ? 1 : 0
    const bCovers = Number.isFinite(bCount) && bCount > stepIndex ? 1 : 0
    return bCovers - aCovers
  })
}

async function resolveLiveUserStepIndexOnHub(hub, rawConvId, requestedStepIndex, targetText, fetchImpl) {
  const headers = {
    'Content-Type': 'application/json',
    'x-codeium-csrf-token': hub.csrfToken,
  }
  let actualStepCount = -1
  try {
    const sumResp = await fetchImpl(
      `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`,
      {
        method: 'POST',
        headers,
        body: '{}',
        ...withRpcTimeout(5000),
      },
    )
    if (sumResp?.ok) {
      const sumData = await sumResp.json().catch(() => null)
      const sum = sumData?.trajectorySummaries?.[rawConvId]
      const sc = Number(sum?.stepCount)
      if (Number.isFinite(sc) && sc >= 0) actualStepCount = sc
    }
  } catch {
    // ignore summary lookup error
  }

  const cleanTarget = normalizeUserTextForStepMatch(targetText)
  if (!cleanTarget || actualStepCount <= 0) {
    return { resolvedStepIndex: -1, actualStepCount }
  }

  const tailOffset = Math.max(0, actualStepCount - 80)
  try {
    const stepsResp = await fetchImpl(
      `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ cascadeId: rawConvId, stepOffset: tailOffset }),
        ...withRpcTimeout(6000),
      },
    )
    if (!stepsResp?.ok) return { resolvedStepIndex: -1, actualStepCount }
    const stepsData = await stepsResp.json().catch(() => null)
    const steps = Array.isArray(stepsData?.steps) ? stepsData.steps : []
    const baseOffset = steps.length > (actualStepCount - tailOffset) ? 0 : tailOffset
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const st = steps[i]
      const isUserStep = Boolean(
        st?.userInput
        || String(st?.type || '').toUpperCase().includes('USER_INPUT'),
      )
      if (!isUserStep) continue
      const stepText = normalizeUserTextForStepMatch(extractStepUserText(st))
      if (!stepText) continue
      const exactMatch = stepText === cleanTarget
      const minLen = Math.min(stepText.length, cleanTarget.length)
      const maxLen = Math.max(stepText.length, cleanTarget.length)
      const prefixMatch =
        !exactMatch
        && minLen >= 6
        && (minLen >= 24 || minLen / maxLen >= 0.6)
        && (stepText.startsWith(cleanTarget.slice(0, 60)) || cleanTarget.startsWith(stepText.slice(0, 60)))
      if (!exactMatch && !prefixMatch) continue
      const liveIdx = baseOffset + i
      if (Number.isInteger(liveIdx) && liveIdx >= 0 && liveIdx < actualStepCount) {
        return { resolvedStepIndex: liveIdx, actualStepCount }
      }
    }
  } catch {
    // ignore tail steps lookup error
  }
  return { resolvedStepIndex: -1, actualStepCount }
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
    targetText = '',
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
  let triedEphemeralInitially = false
  let reusedWarmEphemeral = false
  if (hubs.length === 0 && allowEphemeralHub) {
    triedEphemeralInitially = true
    reusedWarmEphemeral = Boolean(
      ephemeralRevertState.hub
      && ephemeralRevertState.hub.proc
      && !ephemeralRevertState.hub.proc.killed
      && ephemeralRevertState.hub.proc.exitCode === null,
    )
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

  const orderedHubs = orderHubsForStepIndex(
    await probeHubsForTrajectory(hubs, rawConvId, fetchImpl),
    cleanStepIndex,
  )
  let lastError = ''
  let sawOutOfBounds = false
  let observedStepCount = -1

  const tryPreviewOnHub = async (hub, { forceLoad = false } = {}) => {
    let stage = 'LoadTrajectory'
    try {
      const headers = {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': hub.csrfToken,
      }
      const summaryStepCount = Number(hub.targetSummary?.stepCount)
      if (Number.isFinite(summaryStepCount) && summaryStepCount >= 0) {
        observedStepCount = summaryStepCount
      }
      let reloadedTrajectory = false
      const needsLoad =
        forceLoad
        || !hub.hasTargetTrajectory
        || (Number.isFinite(summaryStepCount) && summaryStepCount <= cleanStepIndex)
      if (needsLoad) {
        await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ cascadeId: rawConvId }),
            ...withRpcTimeout(8000),
          },
        ).catch(() => {})
        reloadedTrajectory = true
      }

      const invokePreview = async targetStepIndex => {
        stage = 'GetRevertPreview'
        const resp = await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/GetRevertPreview`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              cascadeId: rawConvId,
              stepIndex: targetStepIndex,
            }),
            ...withRpcTimeout(8000),
          },
        )
        const data = await resp.json().catch(() => ({}))
        const ok = Boolean(resp.ok && !data?.error && !data?.code)
        const errMsg = ok ? '' : String(data?.message || data?.error || `HTTP ${resp.status}`).trim()
        return { ok, data, errMsg }
      }

      let effectiveStepIndex = cleanStepIndex
      let attempt = await invokePreview(effectiveStepIndex)
      if (!attempt.ok && isStepIndexOutOfBoundsError(attempt.errMsg)) {
        sawOutOfBounds = true
        if (!reloadedTrajectory) {
          stage = 'LoadTrajectory'
          await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({ cascadeId: rawConvId }),
              ...withRpcTimeout(8000),
            },
          ).catch(() => {})
          reloadedTrajectory = true
          attempt = await invokePreview(effectiveStepIndex)
        }
        if (!attempt.ok && isStepIndexOutOfBoundsError(attempt.errMsg)) {
          const { resolvedStepIndex, actualStepCount } = await resolveLiveUserStepIndexOnHub(
            hub,
            rawConvId,
            cleanStepIndex,
            targetText,
            fetchImpl,
          )
          if (actualStepCount >= 0) observedStepCount = actualStepCount
          if (resolvedStepIndex >= 0 && resolvedStepIndex !== effectiveStepIndex) {
            effectiveStepIndex = resolvedStepIndex
            attempt = await invokePreview(effectiveStepIndex)
          }
        }
      }

      if (attempt.ok) {
        if (hub.kind === 'agy-ephemeral-revert') touchEphemeralRevertHubIdleTimer()
        const rawList = Array.isArray(attempt.data?.codeEditPreviews) ? attempt.data.codeEditPreviews : []
        const files = rawList
          .map(it => normalizeRevertPreviewItem(it, preferredCwd))
          .filter(Boolean)
        return {
          ok: true,
          agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
          cascadeId: rawConvId,
          stepIndex: effectiveStepIndex,
          engine: hub.kind === 'agy-ephemeral-revert' ? 'agy-ephemeral-hub' : 'connect-rpc',
          files,
          fileCount: files.length,
        }
      }
      lastError = `${stage}: ${attempt.errMsg}`
    } catch (err) {
      lastError = `${stage}: ${err?.message || String(err)}`
    }
    return null
  }

  for (const hub of orderedHubs) {
    const res = await tryPreviewOnHub(hub)
    if (res) return res
  }

  if (sawOutOfBounds && allowEphemeralHub && (!triedEphemeralInitially || reusedWarmEphemeral)) {
    // Running IDE hub (or previously warm ephemeral hub) may hold a stale in-memory trajectory
    // that lags behind steps written to disk by `agy` ACP CLI. Boot a fresh disk-reading `agy --hub`.
    shutdownEphemeralRevertHub()
    const freshEph = await ensureEphemeralRevertHub({
      execImpl,
      fetchImpl,
      spawnImpl,
      accessImpl,
      cliPath,
      home,
      portAllocator,
    })
    if (freshEph.hub) {
      const res = await tryPreviewOnHub(freshEph.hub, { forceLoad: true })
      if (res) return res
    }
  }

  if (sawOutOfBounds) {
    const countHint = observedStepCount >= 0 ? `，当前最新步骤总数 ${observedStepCount}` : ''
    return {
      ok: false,
      error: `该消息尚未同步到可撤回检查点或已被撤回（step ${cleanStepIndex}${countHint}），请刷新会话后再试或选择前一条消息`,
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
    targetText = '',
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
  let triedEphemeralInitially = false
  let reusedWarmEphemeral = false
  if (hubs.length === 0 && allowEphemeralHub) {
    triedEphemeralInitially = true
    reusedWarmEphemeral = Boolean(
      ephemeralRevertState.hub
      && ephemeralRevertState.hub.proc
      && !ephemeralRevertState.hub.proc.killed
      && ephemeralRevertState.hub.proc.exitCode === null,
    )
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

  const orderedHubs = orderHubsForStepIndex(
    await probeHubsForTrajectory(hubs, rawConvId, fetchImpl),
    cleanStepIndex,
  )
  let lastError = ''
  let sawOutOfBounds = false
  let observedStepCount = -1

  const tryRevertOnHub = async (hub, { forceLoad = false } = {}) => {
    let stage = 'LoadTrajectory'
    try {
      const headers = {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': hub.csrfToken,
      }
      const summaryStepCount = Number(hub.targetSummary?.stepCount)
      if (Number.isFinite(summaryStepCount) && summaryStepCount >= 0) {
        observedStepCount = summaryStepCount
      }
      let reloadedTrajectory = false
      const needsLoad =
        forceLoad
        || !hub.hasTargetTrajectory
        || (Number.isFinite(summaryStepCount) && summaryStepCount <= cleanStepIndex)
      if (needsLoad) {
        await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ cascadeId: rawConvId }),
            ...withRpcTimeout(8000),
          },
        ).catch(() => {})
        reloadedTrajectory = true
      }
      // Only cancel an in-flight invocation on the hub that actually holds/loaded this trajectory
      if (hub.hasTargetTrajectory || reloadedTrajectory) {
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
      }

      stage = 'GetCascadeModelConfigData'
      const overrideConfig = await resolveFastRevertOverrideConfig(
        hub,
        rawConvId,
        cleanStepIndex,
        fetchImpl,
      ).catch(() => undefined)

      const invokeRevert = async targetStepIndex => {
        stage = 'RevertToCascadeStep'
        const resp = await fetchImpl(
          `http://${hub.address}/exa.language_server_pb.LanguageServerService/RevertToCascadeStep`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              cascadeId: rawConvId,
              stepIndex: targetStepIndex,
              ...(overrideConfig ? { overrideConfig } : {}),
              conversationOnly: onlyChat,
            }),
            ...withRpcTimeout(14000),
          },
        )
        const data = await resp.json().catch(() => ({}))
        const ok = Boolean(resp.ok && !data?.error && !data?.code)
        const errMsg = ok ? '' : String(data?.message || data?.error || `HTTP ${resp.status}`).trim()
        return { ok, data, errMsg }
      }

      let effectiveStepIndex = cleanStepIndex
      let attempt = await invokeRevert(effectiveStepIndex)
      if (!attempt.ok && isStepIndexOutOfBoundsError(attempt.errMsg)) {
        sawOutOfBounds = true
        if (!reloadedTrajectory) {
          stage = 'LoadTrajectory'
          await fetchImpl(
            `http://${hub.address}/exa.language_server_pb.LanguageServerService/LoadTrajectory`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({ cascadeId: rawConvId }),
              ...withRpcTimeout(8000),
            },
          ).catch(() => {})
          reloadedTrajectory = true
          attempt = await invokeRevert(effectiveStepIndex)
        }
        if (!attempt.ok && isStepIndexOutOfBoundsError(attempt.errMsg)) {
          const { resolvedStepIndex, actualStepCount } = await resolveLiveUserStepIndexOnHub(
            hub,
            rawConvId,
            cleanStepIndex,
            targetText,
            fetchImpl,
          )
          if (actualStepCount >= 0) observedStepCount = actualStepCount
          if (resolvedStepIndex >= 0 && resolvedStepIndex !== effectiveStepIndex) {
            effectiveStepIndex = resolvedStepIndex
            attempt = await invokeRevert(effectiveStepIndex)
          }
        }
      }

      if (attempt.ok) {
        if (hub.kind === 'agy-ephemeral-revert') touchEphemeralRevertHubIdleTimer()
        invalidateLiveSummariesCache()
        sessionParseCache.delete(rawConvId)
        await recordLocalRevertCeiling(rawConvId, effectiveStepIndex, brainDirs)
        const rawUris = Array.isArray(attempt.data?.metadata?.revertedUris) ? attempt.data.metadata.revertedUris : []
        const revertedFiles = rawUris.map(u => normalizeRevertFilePath(u, preferredCwd)).filter(f => f.fileUri)
        return {
          ok: true,
          agentId: `${AGY_IDE_PREFIX}${rawConvId}`,
          cascadeId: rawConvId,
          stepIndex: effectiveStepIndex,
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
      lastError = `${stage}: ${attempt.errMsg}`
    } catch (err) {
      lastError = `${stage}: ${err?.message || String(err)}`
    }
    return null
  }

  for (const hub of orderedHubs) {
    const res = await tryRevertOnHub(hub)
    if (res) return res
  }

  if (sawOutOfBounds && allowEphemeralHub && (!triedEphemeralInitially || reusedWarmEphemeral)) {
    shutdownEphemeralRevertHub()
    const freshEph = await ensureEphemeralRevertHub({
      execImpl,
      fetchImpl,
      spawnImpl,
      accessImpl,
      cliPath,
      home,
      portAllocator,
    })
    if (freshEph.hub) {
      const res = await tryRevertOnHub(freshEph.hub, { forceLoad: true })
      if (res) return res
    }
  }

  if (sawOutOfBounds) {
    const countHint = observedStepCount >= 0 ? `，当前最新步骤总数 ${observedStepCount}` : ''
    return {
      ok: false,
      error: `该消息尚未同步到可撤回检查点或已被撤回（step ${cleanStepIndex}${countHint}），请刷新会话后再试或选择前一条消息`,
    }
  }
  return {
    ok: false,
    error: redactText(lastError).slice(0, 180) || '撤回失败，请确认 Antigravity IDE 正在电脑上运行',
  }
}
