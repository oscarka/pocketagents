import { access, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { findOfficialAgyCliPath } from '../antigravity-acp.js'
import { ephemeralRevertState, execFileAsync, isTrustedAgyBinPath } from './shared-utils.js'

let cachedPsNorm = ''
let cachedPsNormAt = 0

export async function getCachedRunningCommandsSnapshot() {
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

export function parseSummaryModifiedMs(sum) {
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

export function isSummaryActive(sum) {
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

function extractStepErrorMessage(step) {
  if (!step || typeof step !== 'object') return ''
  const raw =
    step.errorMessage?.error?.userErrorMessage
    || step.errorMessage?.error?.shortError
    || step.errorMessage?.error?.message
    || step.error?.userErrorMessage
    || step.error?.shortError
    || step.error?.message
    || step.error_message
    || (typeof step.error === 'string' ? step.error : '')
    || (typeof step.content === 'string' ? step.content : '')
    || (typeof step.message === 'string' ? step.message : '')
  return String(raw || '').replace(/\s+/g, ' ').trim()
}

async function fetchTrajectoryPlanModelAndError(hub, cid, sum, fetchImpl) {
  const stepKey = sum.status === 'CASCADE_RUN_STATUS_RUNNING'
    ? `${sum.lastUserInputStepIndex ?? 0}:run`
    : `${sum.lastUserInputStepIndex ?? 0}:${sum.stepCount ?? 0}`
  const modelCacheKey = `${hub.address}:${cid}`
  const cachedModelEntry = liveTrajectoryModelCache.get(modelCacheKey)
  if (cachedModelEntry && cachedModelEntry.stepKey === stepKey) {
    liveTrajectoryModelCache.delete(modelCacheKey)
    liveTrajectoryModelCache.set(modelCacheKey, cachedModelEntry)
    return {
      planModel: cachedModelEntry.planModel || '',
      liveError: cachedModelEntry.liveError || null,
    }
  }
  if (sum.lastUserInputStepIndex === undefined) return { planModel: '', liveError: null }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 800)
  timer.unref?.()
  try {
    const lastUserOffset = Math.max(0, Number(sum.lastUserInputStepIndex) || 0)
    const totalStepCount = Number(sum.stepCount) || 0
    // Bound step fetch to the trailing 6 steps whenever stepCount is known so large multi-tool
    // or image-generation turns (10-50+ MB from lastUserInputStepIndex) drop to ~20-100 KB / ~2 ms
    // while still capturing terminal errors and metadata.generatorModel on tail PLANNER_RESPONSE steps.
    const TAIL_STEP_WINDOW = 6
    const stepOffset = totalStepCount > 0
      ? Math.max(lastUserOffset, totalStepCount - TAIL_STEP_WINDOW)
      : lastUserOffset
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
          stepOffset,
        }),
        signal: controller.signal,
      },
    )
    if (!stepResp?.ok) return { planModel: '', liveError: null }
    const stepData = await stepResp.json().catch(() => null)
    const steps = Array.isArray(stepData?.steps) ? stepData.steps : []
    let foundModel = ''
    let foundLiveError = null
    let sawAssistantConclusion = false
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const st = steps[i]
      if (!st || typeof st !== 'object') continue
      if (!foundModel) {
        const pm = st.userInput?.userConfig?.plannerConfig?.planModel
          || st.metadata?.generatorModel
        if (pm) foundModel = String(pm).trim()
      }
      if (!foundLiveError && !sawAssistantConclusion) {
        const stType = String(st.type || '')
        const stStatus = String(st.status || '')
        const isErr = stType === 'CORTEX_STEP_TYPE_ERROR_MESSAGE'
          || stType === 'ERROR_MESSAGE'
          || stStatus === 'CORTEX_STEP_STATUS_ERROR'
          || stStatus === 'ERROR'
          || Boolean(st.errorMessage)
        if (isErr) {
          const msg = extractStepErrorMessage(st)
          if (msg) {
            const errAt = Date.parse(st.metadata?.createdAt || st.created_at || '') || parseSummaryModifiedMs(sum) || Date.now()
            foundLiveError = { message: msg.slice(0, 420), at: errAt }
          }
        } else if (
          (stType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' || stType === 'PLANNER_RESPONSE')
          && String(st.plannerResponse?.response || st.plannerResponse?.modifiedResponse || st.content || '').trim()
        ) {
          sawAssistantConclusion = true
        } else if (stType === 'CORTEX_STEP_TYPE_USER_INPUT' || stType === 'USER_INPUT') {
          sawAssistantConclusion = true
        }
      }
      if (foundModel && (foundLiveError || sawAssistantConclusion)) break
    }
    // Cache both hits and negative lookups (empty model/error) so old/subagent trajectories never re-query
    const resolvedPlanModel = foundModel || cachedModelEntry?.planModel || ''
    liveTrajectoryModelCache.delete(modelCacheKey)
    liveTrajectoryModelCache.set(modelCacheKey, {
      stepKey,
      planModel: resolvedPlanModel,
      liveError: foundLiveError,
    })
    while (liveTrajectoryModelCache.size > 400) {
      const oldest = liveTrajectoryModelCache.keys().next().value
      if (!oldest) break
      liveTrajectoryModelCache.delete(oldest)
    }
    return {
      planModel: resolvedPlanModel,
      liveError: foundLiveError,
    }
  } catch {
    // ignore step model lookup failure
  } finally {
    clearTimeout(timer)
  }
  return { planModel: cachedModelEntry?.planModel || '', liveError: null }
}

export async function loadLiveTrajectorySummaries({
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
    [...cachedLiveSummaries.values()].some(s => {
      if (!s || typeof s !== 'object') return false
      if (Array.isArray(s.waitingSteps) && s.waitingSteps.length > 0) return true
      if (s.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER') return true
      if (s.status === 'CASCADE_RUN_STATUS_RUNNING') {
        const modMs = parseSummaryModifiedMs(s)
        // Exclude stale/abandoned subagents frozen for >= 15 min so TTL does not stay pinned at 350ms
        const isSub = Boolean(
          s.isSubagent
          || s.trajectoryMetadata?.parentConversationId
          || s.trajectoryMetadata?.subagentSpec
          || Number(s.trajectoryMetadata?.nestingDepth) > 0,
        )
        if (isSub && modMs > 0 && now - modMs >= 15 * 60_000) return false
        return true
      }
      return false
    }),
  )
  // Stay responsive (350ms TTL) whenever a conversation is running/waiting OR had a disk write
  // within the last 15s (catching newly-started turns immediately), while keeping the full 2.5s
  // low-power cache when all conversations are genuinely idle.
  const recentlyModifiedOnDisk = minFreshAt > 0 && now - minFreshAt < 15_000
  const ttlMs = (hasWaitingInCache || recentlyModifiedOnDisk)
    ? 350
    : cachedLiveSummariesAt >= minFreshAt
      ? 2500
      : 150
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

    const lookupTargets = []
    for (const [cid, { hub, sum }] of bestByCid.entries()) {
      map.set(cid, sum)
      if (sum.lastUserInputStepIndex === undefined) continue
      const isSub = Boolean(
        sum.isSubagent
        || (sum.trajectoryMetadata?.parentConversationId && sum.trajectoryMetadata.parentConversationId !== cid)
        || (sum.trajectoryMetadata?.rootConversationId && sum.trajectoryMetadata.rootConversationId !== cid)
        || sum.trajectoryMetadata?.subagentSpec
        || Number(sum.trajectoryMetadata?.nestingDepth) > 0,
      )
      if (isSub || sum.annotations?.archived) continue
      lookupTargets.push({
        cid,
        hub,
        sum,
        priority: Boolean(sum.annotations?.pinned || sum.status === 'CASCADE_RUN_STATUS_RUNNING' || (Array.isArray(sum.waitingSteps) && sum.waitingSteps.length > 0)),
        sortMs: parseSummaryModifiedMs(sum),
      })
    }
    lookupTargets.sort((a, b) => (Number(b.priority) - Number(a.priority)) || (b.sortMs - a.sortMs))
    const cappedTargets = lookupTargets.slice(0, 32)
    if (cappedTargets.length > 0) {
      const CONCURRENCY = 6
      let cursor = 0
      const workers = Array.from({ length: Math.min(CONCURRENCY, cappedTargets.length) }, async () => {
        while (cursor < cappedTargets.length) {
          const idx = cursor++
          const { cid, hub, sum } = cappedTargets[idx]
          const { planModel, liveError } = await fetchTrajectoryPlanModelAndError(hub, cid, sum, fetchImpl)
          if (planModel) sum.planModel = planModel
          if (liveError) sum.liveError = liveError
        }
      })
      await Promise.all(workers)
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
    if (ephemeralRevertState.hub?.address && normAddr === ephemeralRevertState.hub.address) return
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
  const rawHubCacheTtl = cachedRawHubInstances && cachedRawHubInstances.length > 0 ? 10_000 : 6_000
  if (isDefaultDiscovery && Array.isArray(cachedRawHubInstances) && now - cachedRawHubInstancesAt < rawHubCacheTtl) {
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
        if (ephemeralRevertState.hub?.pid && Number(pid) === ephemeralRevertState.hub.pid) {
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
      if (isDefaultDiscovery) {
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


export function isKnownLiveSubagentConvId(convId) {
  const cid = String(convId || '').trim()
  if (!cid || !(cachedLiveSummaries instanceof Map)) return false
  const sum = cachedLiveSummaries.get(cid)
  if (!sum || typeof sum !== 'object') return false
  const meta = sum.trajectoryMetadata || null
  const parentId = String(meta?.parentConversationId || sum.parentConversationId || '').trim()
  const rootId = String(meta?.rootConversationId || sum.rootConversationId || '').trim()
  return Boolean(
    sum.isSubagent
    || sum.annotations?.archived
    || (parentId && parentId !== cid)
    || (rootId && rootId !== cid)
    || meta?.subagentSpec
    || Number(meta?.nestingDepth) > 0,
  )
}

export function invalidateLiveSummariesCache() {
  cachedLiveSummariesAt = 0
}

export const DEFAULT_AGY_MODELS = [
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

export const AGY_ALIAS_TO_DEFAULT = new Map(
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
  const isDefaultExec = execImpl === execFileAsync && !agyBin
  const hasAcpLiveModels = Boolean(acpClient?.liveModelCatalog?.models?.length > 0)
  if (!forceRefresh && isDefaultExec && cachedAgyModelCatalog && now - cachedAgyModelCatalogAt < 60_000) {
    if (!hasAcpLiveModels || cachedAgyModelCatalog._source !== 'fallback') {
      return cachedAgyModelCatalog
    }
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
              ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(4000) } : {}),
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
              if (isDefaultExec) {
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
    if (isDefaultExec) {
      cachedAgyModelCatalog = result
      cachedAgyModelCatalogAt = now
    }
    return result
  }
  // Tertiary official path: query `agy models` CLI when standalone Antigravity.app 2.0 does not expose a `--hub` RPC port.
  // Cooldown-protected (10 min) whenever running real OS execImpl so closed IDE / test suites never spawn repeated subprocesses.
  if (typeof execImpl === 'function' && (!isDefaultExec || forceRefresh || now - cachedAgyCliModelProbeAt >= 600_000)) {
    if (isDefaultExec) {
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
          if (isDefaultExec) {
            cachedAgyModelCatalog = result
            cachedAgyModelCatalogAt = now
          }
          return result
        }
      }
    } catch { }
  }
  const fallbackModels = DEFAULT_AGY_MODELS.map(({ value, label }) => ({ value, label }))
  const fallbackResult = {
    defaultModel: fallbackModels[0].value,
    defaultLabel: fallbackModels[0].label,
    models: fallbackModels,
  }
  if (isDefaultExec) {
    // Negative-cache fallback for 30s (out of 60s TTL -> offset 30s) so closed IDE never spawns `ps`/`lsof` every tick
    cachedAgyModelCatalog = Object.assign({}, fallbackResult, { _source: 'fallback' })
    cachedAgyModelCatalogAt = now - 30_000
  }
  return fallbackResult
}

export async function resolveCascadeConfigForHub(hub, rawConvId, fetchImpl, peerTrajectoryIds = [], requestedModel = '') {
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

export async function probeHubsForTrajectory(hubs, rawConvId, fetchImpl) {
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

