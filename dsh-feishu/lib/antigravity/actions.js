import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { sendNativeKeystroke } from '../../../dsh-turbo/index.js'
import { redactText } from '../redact.js'
import {
  AGY_IDE_PREFIX,
  buildCleanAgentApiEnv,
  copyTextToClipboardSafe,
  execFileAsync,
  isSafeAntigravityConvId,
  isTrustedAgyBinPath,
  toRawConversationId,
  withUtf8Env,
} from './shared-utils.js'
import { extractLiveWaitingQuestionSpec, formatAntigravityQuestionReplyText } from './approval-and-tools.js'
import { isSubagentActivelyRunning } from './transcript-parser.js'
import {
  discoverAntigravityHubInstances,
  invalidateLiveSummariesCache,
  loadLiveTrajectorySummaries,
  probeHubsForTrajectory,
  resolveCascadeConfigForHub,
} from './hub-rpc.js'

export async function executeAntigravityIdeAction(action, {
  home = homedir(),
  execImpl = execFileAsync,
  fetchImpl = globalThis.fetch,
  acpClient = null,
  disableGuiFallback = false,
  onSessionCreated = null,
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

            const codeStepMatch = /^AGY-[A-Z0-9]+-(\d+)$/i.exec(String(action?.code || '').trim())
            const expectedStepIndex = Number.isInteger(action?.pendingApproval?.waitingStepIndex)
              ? action.pendingApproval.waitingStepIndex
              : (codeStepMatch ? Number(codeStepMatch[1]) : null)

            let targetConvId = primaryConvId
            if (!targetConvId && expectedStepIndex === null && !action?.code) {
              // Only infer a waiting conversation when neither agentId nor approval code was supplied
              const waitingCids = Object.entries(summaries)
                .filter(([, sum]) => Array.isArray(sum?.waitingSteps) && sum.waitingSteps.length > 0)
                .map(([cid]) => cid)
              if (waitingCids.length === 1) {
                targetConvId = waitingCids[0]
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
            const extractEntryStepIdx = entry => {
              const n = entry?.step?.metadata?.sourceTrajectoryStepInfo?.stepIndex ?? entry?.stepIndex ?? entry?.index
              return Number.isInteger(n) ? n : null
            }
            let waitingEntry = null
            let sawStepMismatch = false
            if (expectedStepIndex !== null && waitingSteps.length > 0) {
              waitingEntry = waitingSteps.find(w => extractEntryStepIdx(w) === expectedStepIndex) || null
              if (!waitingEntry) sawStepMismatch = true
            } else {
              waitingEntry = waitingSteps[waitingSteps.length - 1] || null
            }

            if (!waitingEntry && !sawStepMismatch && targetConvId && sumResp?.ok) {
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
                      const sIdx = st?.metadata?.sourceTrajectoryStepInfo?.stepIndex ?? idx
                      if (expectedStepIndex !== null && sIdx !== expectedStepIndex) {
                        sawStepMismatch = true
                        continue
                      }
                      waitingEntry = {
                        stepIndex: sIdx,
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

            if (sawStepMismatch && !waitingEntry) {
              return {
                ok: false,
                stale: true,
                engine: 'connect-rpc-stale-step',
                error: '该审批步骤已结束或已切换为新步骤，已拦截本次旧审批防止误放行',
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
                  invalidateLiveSummariesCache()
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
                        invalidateLiveSummariesCache()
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
              invalidateLiveSummariesCache()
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
          invalidateLiveSummariesCache()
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
    if (disableGuiFallback) {
      return {
        ok: false,
        error: 'Antigravity 后台 RPC 服务暂不可用，请确认电脑端 Antigravity 已运行或已登录 agy CLI',
      }
    }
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
    if (disableGuiFallback) {
      return {
        ok: false,
        error: 'Antigravity 后台 RPC 服务暂不可用，无法执行拒绝操作',
      }
    }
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
    if (disableGuiFallback) {
      return {
        ok: false,
        error: 'Antigravity 后台 RPC 服务暂不可用，无法发送停止指令',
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
          modelLabel: action?.modelLabel || action?.model || '',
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

    if (disableGuiFallback) {
      return {
        ok: false,
        error: 'Antigravity 后台 RPC 服务暂不可用，请确认电脑端 Antigravity 已运行或已登录 agy CLI',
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
              const fullAgentId = `${AGY_IDE_PREFIX}${newCascadeId}`
              try {
                onSessionCreated?.(fullAgentId)
              } catch { }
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
              invalidateLiveSummariesCache()
              return {
                ok: true,
                agentId: fullAgentId,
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
          onSessionCreated,
        })
        if (acpNewRes?.ok) {
          invalidateLiveSummariesCache()
          return acpNewRes
        }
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

    if (disableGuiFallback) {
      return {
        ok: false,
        error: 'Antigravity 后台 RPC / ACP 服务暂不可用，请确认电脑端 Antigravity 已运行或已登录 agy CLI',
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
