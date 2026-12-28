import { getApnsPublicStatus } from '../apns-push.js'
import {
  compactTaskPreservingMetadata,
  filterTasksBySessionSyncPolicy,
  getTaskRecentTimestamp,
  isImportantSession,
  pickTopRecentTaskIds,
} from '../shared/session-policy.js'
import { ACTIVE_HEARTBEAT_WINDOW_MS, INLINE_TEXT_PREVIEW_MAX_CHARS } from './constants.js'

function overlayCachedTranscriptIfRicher(cached, liveTr, task = {}) {
  const safeLive = Array.isArray(liveTr) ? liveTr : []
  const cachedTr = Array.isArray(cached?.transcript) ? cached.transcript : []
  if (cachedTr.length === 0) return { transcript: safeLive, enriched: false }

  const getLastAsst = tr => {
    for (let i = tr.length - 1; i >= 0; i -= 1) {
      if (tr[i]?.role === 'assistant' && typeof tr[i]?.text === 'string') return tr[i]
    }
    return null
  }
  const getTotalLen = tr => tr.reduce((sum, m) => sum + (typeof m?.text === 'string' ? m.text.length : 0), 0)
  const sharesPrefix = (longer, shorter) => {
    const a = String(longer || '')
    const b = String(shorter || '')
    if (!a || !b) return false
    if (a === b) return true
    const probe = Math.min(b.length, 80)
    return probe >= 20 && a.startsWith(b.slice(0, probe))
  }
  const msgSig = m => `${m?.role || ''}:${String(m?.text || '').slice(0, 80)}`
  const preferRicherMsg = (richMsg, liveMsg) => {
    if (!richMsg || !liveMsg || richMsg.role !== liveMsg.role) return liveMsg
    const richTxt = String(richMsg.text || '')
    const liveTxt = String(liveMsg.text || '')
    if (richTxt.length > liveTxt.length && liveTxt.length >= 60 && richTxt.startsWith(liveTxt.slice(0, Math.min(liveTxt.length, 120)))) {
      return {
        ...liveMsg,
        text: richTxt,
        ...(richMsg.thinking && (!liveMsg.thinking || String(richMsg.thinking).length > String(liveMsg.thinking).length)
          ? { thinking: richMsg.thinking }
          : {}),
        ...(Array.isArray(richMsg.tools) && (!Array.isArray(liveMsg.tools) || richMsg.tools.length > liveMsg.tools.length)
          ? { tools: richMsg.tools }
          : {}),
      }
    }
    return liveMsg
  }

  const sameOrTruncMsg = (richMsg, liveMsg) => {
    if (!richMsg || !liveMsg || richMsg.role !== liveMsg.role) return false
    const a = String(richMsg.text || '')
    const b = String(liveMsg.text || '')
    if (a === b) return true
    return sharesPrefix(a, b) || sharesPrefix(b, a)
  }

  const cachedAsstLen = getLastAsst(cachedTr)?.text?.length || 0
  const liveAsstLen = getLastAsst(safeLive)?.text?.length || 0
  const cachedTotalLen = getTotalLen(cachedTr)
  const liveTotalLen = getTotalLen(safeLive)
  const cachedIsRicher =
    cachedTr.length > safeLive.length ||
    (cachedTr.length === safeLive.length && (cachedAsstLen > liveAsstLen || cachedTotalLen > liveTotalLen))
  if (!cachedIsRicher) return { transcript: safeLive, enriched: false }

  if (safeLive.length === 0) {
    return { transcript: [...cachedTr], enriched: true }
  }

  const cLast = cachedTr[cachedTr.length - 1]
  const lLast = safeLive[safeLive.length - 1]
  const sameRev = Boolean(cached?.sessionRev && task?.sessionRev && cached.sessionRev === task.sessionRev)
  const revChanged = Boolean(cached?.sessionRev && task?.sessionRev && cached.sessionRev !== task.sessionRev)
  const tailCompatible = Boolean(
    sameOrTruncMsg(cLast, lLast) ||
    (() => {
      const ca = getLastAsst(cachedTr)
      const la = getLastAsst(safeLive)
      return ca && la && sharesPrefix(ca.text, la.text) && cLast?.role === lLast?.role
    })(),
  )

  if (
    tailCompatible &&
    cachedAsstLen >= liveAsstLen &&
    cachedTotalLen >= liveTotalLen &&
    (sameRev || !revChanged)
  ) {
    return { transcript: [...cachedTr], enriched: true }
  }

  // Overlap merge so newer user/assistant turns appended after cache stay intact while truncated older turns get healed.
  // Require contiguous alignment (when safeLive has >=2 messages, second message must also match) and never drop trailing cached messages.
  let matchIdx = -1
  for (let i = cachedTr.length - 1; i >= 0; i -= 1) {
    if (!sameOrTruncMsg(cachedTr[i], safeLive[0])) continue
    if (safeLive.length > 1) {
      if (i + 1 < cachedTr.length && sameOrTruncMsg(cachedTr[i + 1], safeLive[1])) {
        matchIdx = i
        break
      }
      continue
    }
    matchIdx = i
    break
  }
  if (matchIdx >= 0 && matchIdx + safeLive.length >= cachedTr.length) {
    const mergedTail = safeLive.map((lm, offset) => preferRicherMsg(cachedTr[matchIdx + offset], lm))
    return { transcript: [...cachedTr.slice(0, matchIdx), ...mergedTail], enriched: true }
  }

  const lastCachedSig = msgSig(cLast)
  const anchorInLive = lastCachedSig ? safeLive.findIndex(m => m && msgSig(m) === lastCachedSig) : -1
  if (anchorInLive >= 0 && anchorInLive < safeLive.length - 1) {
    const mergedAnchor = preferRicherMsg(cLast, safeLive[anchorInLive])
    return {
      transcript: [...cachedTr.slice(0, -1), mergedAnchor, ...safeLive.slice(anchorInLive + 1)],
      enriched: true,
    }
  }

  if (tailCompatible && !revChanged) {
    return { transcript: [...cachedTr], enriched: true }
  }

  return { transcript: safeLive, enriched: false }
}

export const wireCompactorMethods = {
  compactBridgeStateForWire(
    bridgeState,
    now = this.now(),
    { lite = false, activeSessionId = '', isPrimaryHost = true, hostId = '', skipSessionSyncPolicy = false } = {},
  ) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const recentActiveCutoffMs = now - 60 * 60 * 1000
    const recentDayCutoffMs = now - 24 * 60 * 60 * 1000
    const unfilteredTasksArr = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    const activeSyncPolicy = skipSessionSyncPolicy ? null : this.sessionSyncPolicy
    const rawTasksArr = activeSyncPolicy && Number(activeSyncPolicy.updatedAt) > 0
      ? filterTasksBySessionSyncPolicy(unfilteredTasksArr, activeSyncPolicy, {
        now,
        isImportant: t => Boolean(
          isImportantSession(t) ||
          (t?.id && this.sessionPinState?.get(t.id)?.pinned),
        ),
      })
      : unfilteredTasksArr
    // Only promote recently active sessions (within 24h) as top-recent hot sessions so ancient
    // idle sessions on secondary Macs never bloat `/api/state` with 14-message full transcripts!
    const recent24hTasks = rawTasksArr.filter(t => getTaskRecentTimestamp(t) >= recentDayCutoffMs)
    const topRecentLimit = isPrimaryHost ? 6 : 2
    const topRecentTaskIds = pickTopRecentTaskIds(recent24hTasks, topRecentLimit)
    const cleanActiveSessionId = String(activeSessionId || '').trim()
    const tasks = rawTasksArr.map((nextTask, taskIdx) => {
        // Server-side transcript & preview budget guard:
        // - Active / running / approval / currently opened (`activeSessionId`) sessions get full
        //   14-message recent transcripts + thinking + tool logs.
        // - Hot idle sessions (pinned, recent <60m, or top-recent within 24h) ALWAYS keep their
        //   FULL latest assistant reply (48,000 chars, zero truncation, zero "全文同步中…") while
        //   stripping collapsed thinking/tool traces and older message bloat (~4x smaller `/api/state`!).
        // - Cold historical idle sessions (>60m & unpinned & outside recent-24h top set) keep 3 short
        //   preview messages and set `wireTruncated: true` for automatic on-demand hydration.
        // - In `lite` mode (initial mobile /api/state?lite=1 load), idle sessions ship minimal
        //   2-message previews without changedFiles/artifacts bloat.
        const isRunningOrApproval =
          nextTask?.status === 'running' || nextTask?.status === 'approval'
        const isActiveSelected = Boolean(cleanActiveSessionId && nextTask?.id === cleanActiveSessionId)
        const isPinnedHot = Boolean(
          nextTask?.pinned || (nextTask?.id && this.sessionPinState?.get(nextTask.id)?.pinned),
        )
        const taskRecentTs = getTaskRecentTimestamp(nextTask)
        const isRecentHour = taskRecentTs >= recentActiveCutoffMs
        const isMinimalSingleHostFallback = rawTasksArr.length <= 2 && taskIdx === 0
        const cachedFullEntry =
          hostId && nextTask?.id && this.fullTranscriptCache?.size > 0
            ? this.fullTranscriptCache.get(`${hostId}:${nextTask.id}`)
            : null
        const isRecentlyHydrated = Boolean(
          !lite && cachedFullEntry && now - (Number(cachedFullEntry.at) || 0) <= 10 * 60 * 1000,
        )
        const isRichLiveHot = isRunningOrApproval || isActiveSelected
        const isStaleIdlePinned =
          !isRichLiveHot && !isRecentlyHydrated && isPinnedHot && taskRecentTs < recentDayCutoffMs && !isMinimalSingleHostFallback
        const isHotSession =
          isRunningOrApproval ||
          isActiveSelected ||
          (!lite && (
            isPinnedHot ||
            isRecentlyHydrated ||
            topRecentTaskIds.has(nextTask?.id) ||
            isRecentHour ||
            isMinimalSingleHostFallback
          ))
        const maxMsgs = lite
          ? (isRichLiveHot ? 2 : 2)
          : isHotSession
            ? ((isRichLiveHot || isRecentlyHydrated) ? 14 : 4)
            : 3
        const liveRawTr = Array.isArray(nextTask?.transcript) ? nextTask.transcript : []
        const cachedFull = ((!lite && isHotSession) || isActiveSelected) ? cachedFullEntry : null
        const overlaid = cachedFull
          ? overlayCachedTranscriptIfRicher(cachedFull, liveRawTr, nextTask)
          : { transcript: liveRawTr, enriched: false }
        const rawTr = overlaid.transcript
        const totalTranscriptCount = Math.max(
          Number(nextTask?.messageCount) || 0,
          overlaid.enriched ? (Number(cachedFull?.totalCount) || 0) : 0,
          rawTr.length,
        )
        let slicedTr = rawTr.length > maxMsgs ? rawTr.slice(-maxMsgs) : rawTr
        // Keep at least one user-role message when present so client list filters never drop the session
        if (slicedTr.length > 0 && rawTr.some(m => m?.role === 'user') && !slicedTr.some(m => m?.role === 'user')) {
          const lastUserMsg = [...rawTr].reverse().find(m => m?.role === 'user')
          if (lastUserMsg) {
            slicedTr = [
              {
                role: 'user',
                text: typeof lastUserMsg.text === 'string' ? lastUserMsg.text.slice(0, 600) : '',
                ...(lastUserMsg.time ? { time: lastUserMsg.time } : {}),
                ...(typeof lastUserMsg.stepIndex === 'number' && Number.isFinite(lastUserMsg.stepIndex)
                  ? { stepIndex: lastUserMsg.stepIndex }
                  : {}),
              },
              ...slicedTr.slice(-Math.max(1, maxMsgs - 1)),
            ]
          }
        }
        const omittedTranscriptCount = Math.max(0, totalTranscriptCount - slicedTr.length)
        const recentCutoff = Math.max(0, slicedTr.length - 4)
        let lastAssistantIdx = -1
        for (let i = slicedTr.length - 1; i >= 0; i -= 1) {
          if (slicedTr[i]?.role === 'assistant') {
            lastAssistantIdx = i
            break
          }
        }
        // CRITICAL: For hot full sessions (`!lite && isHotSession`), NEVER blindly inherit an older
        // un-restarted host daemon's `nextTask.wireTruncated` flag (which was stamped solely because
        // `totalMessages > 14`, even when the latest reply text is 100% intact!).
        // HOWEVER, if the task was disk-compacted on Hub restart (`nextTask.diskCompacted` without a richer cache overlay),
        // we MUST preserve `wireTruncated: true` so clients immediately hydrate the full reply instead of showing a 320-char stub!
        let wireTruncated = Boolean(
          ((lite || !isHotSession) && (nextTask?.wireTruncated || slicedTr.length < rawTr.length)) ||
          (nextTask?.diskCompacted && !overlaid.enriched),
        )
        let historyTextTruncated = Boolean(!lite && isHotSession && nextTask?.historyTextTruncated)
        if (!lite && isHotSession && rawTr.length === 0 && totalTranscriptCount > 0) {
          wireTruncated = true
        }
        const compactedTr = slicedTr.map((m, mIdx) => {
          if (!m || typeof m !== 'object') return m
          const { toolCalls: _omitTc, ...mRest } = m
          if (m.role !== 'assistant') {
            const maxUserText = lite
              ? (isRichLiveHot ? 4000 : 100)
              : isRichLiveHot
                ? Infinity
                : isHotSession
                  ? 1600
                  : 240
            if (typeof m.text === 'string' && m.text.length > maxUserText) {
              if (lite || !isHotSession) wireTruncated = true
              else historyTextTruncated = true
              return { ...mRest, text: m.text.slice(0, maxUserText) }
            }
            return mRest
          }
          const isHotRecent = isHotSession && (mIdx >= recentCutoff || mIdx === lastAssistantIdx)
          const isLatestAsst = mIdx === lastAssistantIdx
          const maxText = lite
            ? (isRichLiveHot ? (isLatestAsst ? 12000 : 2400) : 160)
            : isLatestAsst && isHotSession
              ? 48000
              : isRichLiveHot && isHotRecent
                ? 8000
                : isRichLiveHot
                  ? 2000
                  : isHotSession
                    ? (isStaleIdlePinned ? 600 : 1400)
                    : isLatestAsst
                      ? 600
                      : 120
          const maxThink = lite
            ? (isRichLiveHot ? 600 : 0)
            : isRichLiveHot && isLatestAsst
              ? 4000
              : isRichLiveHot && isHotRecent
                ? 400
                : 0
          const maxTools = lite
            ? (isRichLiveHot ? 6 : 0)
            : isRichLiveHot && isLatestAsst
              ? 16
              : isRichLiveHot && isHotRecent
                ? 6
                : isRichLiveHot
                  ? 3
                  : isHotSession && isLatestAsst
                    ? 4
                    : 0
          const maxCmd = lite ? 140 : isRichLiveHot && isLatestAsst ? 500 : isRichLiveHot && isHotRecent ? 120 : 100
          const rawTools = Array.isArray(m.tools) ? m.tools : Array.isArray(m.toolCalls) ? m.toolCalls : []
          const textTrunc = typeof m.text === 'string' && m.text.length > maxText
          const thinkTrunc = typeof m.thinking === 'string' && m.thinking.length > maxThink
          const toolsTrunc = rawTools.length > maxTools
          // Also detect disk-compacted (160/320) & legacy cold-heartbeat truncation (280/600/2000/2400 chars)
          // so mobile auto-hydrates the full reply on open instead of displaying a stub.
          const legacyDaemonTrunc = isLatestAsst && typeof m.text === 'string' && [160, 280, 320, 600, 2000, 2400].includes(m.text.length)
          const earlierTextWasTrunc =
            !isLatestAsst &&
            (textTrunc || (typeof m.text === 'string' && [160, 320, 600, 1400, 2000, 2400, 8000].includes(m.text.length)))
          // For full hot sessions (`!lite && isHotSession`), keep `wireTruncated` strictly for the latest
          // reply so hot chats & Triage open immediately without flashing "全文同步中…", while separately
          // flagging `historyTextTruncated` whenever any earlier turn's text was trimmed so opening the
          // chat silently hydrates full earlier turns from Cloud Hub RAM (~30ms).
          if ((isLatestAsst && (textTrunc || legacyDaemonTrunc)) || ((!isHotSession || lite) && (textTrunc || thinkTrunc || toolsTrunc))) {
            wireTruncated = true
          }
          if (earlierTextWasTrunc) {
            historyTextTruncated = true
          }
          const compactMetaForColdOrLite = (lite || !isHotSession) && !isRichLiveHot
          if (compactMetaForColdOrLite && Array.isArray(mRest.artifacts) && mRest.artifacts.length > 0) {
            wireTruncated = true
          }
          return {
            ...mRest,
            ...(compactMetaForColdOrLite && Array.isArray(mRest.artifacts)
              ? {
                artifacts: lite
                  ? undefined
                  : mRest.artifacts.slice(0, 2).map(a => ({
                    name: a?.name,
                    path: a?.path,
                    kind: a?.kind,
                    title: a?.title,
                  })),
              }
              : {}),
            text: textTrunc ? m.text.slice(0, maxText) : m.text,
            thinking: maxThink === 0
              ? undefined
              : thinkTrunc
                ? `${m.thinking.slice(0, maxThink)}\n...(历史思考已折叠)...`
                : m.thinking,
            tools: rawTools.slice(0, maxTools).map(tl =>
              typeof tl === 'string'
                ? { name: tl, id: '', summary: '', commandLine: '执行完毕' }
                : {
                  name: tl?.name || 'tool',
                  id: tl?.id || '',
                  summary: tl?.summary ? String(tl.summary).slice(0, 140) : '',
                  commandLine: tl?.commandLine ? String(tl.commandLine).slice(0, maxCmd) : '执行完毕',
                },
            ),
          }
        })
        const walkthroughArt = Array.isArray(nextTask?.artifacts)
          ? nextTask.artifacts.find(a => a?.kind === 'walkthrough')
          : null
        if (walkthroughArt && compactedTr.length > 0 && !(lite && !isRichLiveHot)) {
          const alreadyInCompacted = compactedTr.some(
            m =>
              (Array.isArray(m?.artifacts) && m.artifacts.some(a => a?.path === walkthroughArt.path))
              || String(m?.text || '').includes(walkthroughArt.path),
          )
          if (!alreadyInCompacted) {
            for (let idx = compactedTr.length - 1; idx >= 0; idx -= 1) {
              const msg = compactedTr[idx]
              if (msg && msg.role === 'assistant' && !msg.waitingForInput) {
                msg.artifacts = [...(Array.isArray(msg.artifacts) ? msg.artifacts : []), walkthroughArt]
                break
              }
            }
          }
        }
        const compactTaskMeta = (lite || !isHotSession) && !isRichLiveHot
        const isIdleHotMeta = !lite && isHotSession && !isRichLiveHot
        const hasAsstTextInTr = compactedTr.some(m => m?.role === 'assistant' && typeof m.text === 'string' && m.text.trim().length > 0)
        const maxLastOutput = lite
          ? (hasAsstTextInTr ? 0 : 140)
          : compactTaskMeta
            ? (hasAsstTextInTr ? 0 : 180)
            : isIdleHotMeta
              ? (hasAsstTextInTr ? 180 : 400)
              : 600
        const rawChangedFiles = Array.isArray(nextTask?.changedFiles) ? nextTask.changedFiles : undefined
        const rawTaskArtifacts = Array.isArray(nextTask?.artifacts) ? nextTask.artifacts : undefined
        if (compactTaskMeta) {
          if ((rawChangedFiles && rawChangedFiles.length > (lite ? 0 : 3)) || (rawTaskArtifacts && rawTaskArtifacts.length > (lite ? 0 : 2))) {
            wireTruncated = true
          }
        }
        const slimChangedFile = cf =>
          typeof cf === 'string'
            ? cf
            : {
              name: cf?.name,
              path: cf?.path,
              displayPath: cf?.displayPath,
              status: cf?.status,
              added: cf?.added,
              removed: cf?.removed,
              additions: cf?.additions,
              deletions: cf?.deletions,
            }
        const slimArtifact = a => ({
          name: a?.name,
          path: a?.path,
          kind: a?.kind,
          title: a?.title,
        })
        const buildCappedArtifacts = (list, limit) => {
          const picked = []
          const seenPaths = new Set()
          if (walkthroughArt?.path) {
            picked.push(slimArtifact(walkthroughArt))
            seenPaths.add(walkthroughArt.path)
          }
          // Prefer newest artifacts first when capped (e.g. long-running conversations with 100+ artifacts)
          for (let i = list.length - 1; i >= 0 && picked.length < limit; i -= 1) {
            const a = list[i]
            const p = a?.path || ''
            if (p && seenPaths.has(p)) continue
            if (p) seenPaths.add(p)
            picked.push(slimArtifact(a))
          }
          return picked
        }
        const omitTaskFields = (compactTaskMeta || isIdleHotMeta) ? ['recentActivity', 'toolCalls'] : ['toolCalls']
        return compactTaskPreservingMetadata(nextTask, {
          ...((compactTaskMeta || isIdleHotMeta) ? { recentActivity: undefined } : {}),
          ...(rawChangedFiles
            ? {
              changedFiles: lite
                ? (isRichLiveHot ? rawChangedFiles.slice(-8).map(slimChangedFile) : [])
                : compactTaskMeta
                  ? rawChangedFiles.slice(-3).map(slimChangedFile)
                  : isIdleHotMeta
                    ? rawChangedFiles.slice(isStaleIdlePinned ? -4 : -12).map(slimChangedFile)
                    : rawChangedFiles.slice(-24).map(slimChangedFile),
            }
            : {}),
          ...(rawTaskArtifacts
            ? {
              artifacts: lite
                ? (isRichLiveHot ? buildCappedArtifacts(rawTaskArtifacts, 4) : [])
                : compactTaskMeta
                  ? rawTaskArtifacts.slice(0, 2).map(slimArtifact)
                  : isIdleHotMeta
                    ? buildCappedArtifacts(rawTaskArtifacts, isStaleIdlePinned ? 2 : 6)
                    : buildCappedArtifacts(rawTaskArtifacts, 12),
            }
            : {}),
          lastOutput:
            maxLastOutput === 0
              ? ''
              : typeof nextTask?.lastOutput === 'string' && nextTask.lastOutput.length > maxLastOutput
                ? nextTask.lastOutput.slice(0, maxLastOutput)
                : nextTask?.lastOutput,
          totalTranscriptCount,
          omittedTranscriptCount,
          hasMoreTranscript: omittedTranscriptCount > 0,
          wireTruncated,
          ...(historyTextTruncated ? { historyTextTruncated: true } : {}),
          transcript: compactedTr,
        }, { omitFields: omitTaskFields })
      })

    if (lite) {
      const { modelCatalog: _omitMc, antigravityPlugins: _omitAp, pocketagentsPlugins: _omitPa, ...restBridge } = bridgeState
      return {
        ...restBridge,
        tasks: tasks.map(t => {
          if (!t || !t.pluginToolEvents) return t
          const { pluginToolEvents: _omitEv, ...tRest } = t
          return tRest
        }),
      }
    }
    const nowMs = Number(now) || Date.now()
    const trimmedTasks = tasks.map((t, idx) => {
      if (!t || !Array.isArray(t.pluginToolEvents) || t.pluginToolEvents.length === 0) return t
      const ts = Number(t.updatedAt || t.lastUserInputAt || 0)
      const isActiveSelected = Boolean(cleanActiveSessionId && t.id === cleanActiveSessionId)
      const isHotOrFresh = isActiveSelected || idx < 6 || Boolean(t.pinned) || t.status === 'running' || t.status === 'approval' || (ts > 0 && nowMs - ts < 24 * 60 * 60 * 1000)
      if (isHotOrFresh) return t
      return {
        ...t,
        pluginToolEvents: t.pluginToolEvents.slice(-2).map(ev => {
          if (!ev?.result || typeof ev.result !== 'object') return ev
          const {
            items: _i,
            folders: _f,
            projects: _pr,
            canvas_nodes: _cn,
            groups: _gr,
            summary: _s,
            notice: _n,
            message: _m,
            error: _e,
            video: _v,
            topic: rawTopic,
            ...lightRes
          } = ev.result
          const compactTopic = rawTopic && typeof rawTopic === 'object'
            ? {
                ...(rawTopic.id ? { id: String(rawTopic.id).slice(0, 48) } : {}),
                ...(rawTopic.status ? { status: String(rawTopic.status).slice(0, 32) } : {}),
              }
            : undefined
          return {
            ...ev,
            result: {
              ...lightRes,
              ...(compactTopic && Object.keys(compactTopic).length > 0 ? { topic: compactTopic } : {}),
            },
          }
        }),
      }
    })
    return {
      ...bridgeState,
      tasks: trimmedTasks,
    }
  },

  compactTranscriptForCompactWire(transcript, { maxMessages = 14 } = {}) {
    if (!Array.isArray(transcript)) return []
    const sliced = maxMessages > 0 && transcript.length > maxMessages ? transcript.slice(-maxMessages) : transcript
    return sliced.map((m, idx, arr) => {
      if (!m || typeof m !== 'object') return m
      const { toolCalls: _omitTc, ...mRest } = m
      if (m.role !== 'assistant') return mRest
      const isLatest = idx === arr.length - 1
      const maxThink = isLatest ? 4000 : 300
      const maxTools = isLatest ? 16 : 4
      const maxCmd = isLatest ? 400 : 120
      const rawTools = Array.isArray(m.tools) ? m.tools : Array.isArray(m.toolCalls) ? m.toolCalls : []
      return {
        ...mRest,
        thinking:
          typeof m.thinking === 'string' && m.thinking.length > maxThink
            ? `${m.thinking.slice(0, maxThink)}\n...(历史思考已折叠)...`
            : m.thinking,
        tools: rawTools.slice(0, maxTools).map(tl =>
          typeof tl === 'string'
            ? { name: tl, id: '', summary: '', commandLine: '执行完毕' }
            : {
              name: tl?.name || 'tool',
              id: tl?.id || '',
              summary: tl?.summary ? String(tl.summary).slice(0, 140) : '',
              commandLine: tl?.commandLine ? String(tl.commandLine).slice(0, maxCmd) : '执行完毕',
            },
        ),
      }
    })
  },

  getSessionFullTranscript(hostId, agentId, { compact = false } = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    const cleanAgentId = String(agentId ?? '').trim()
    if (!cleanHostId || !cleanAgentId) return null
    const cached = this.fullTranscriptCache.get(`${cleanHostId}:${cleanAgentId}`)
    const host = this.hosts.get(cleanHostId)
    const liveTask = (host?.bridgeState?.tasks || []).find(t => t?.id === cleanAgentId)
    const liveTr = Array.isArray(liveTask?.transcript) ? liveTask.transcript : []
    if (!liveTask && !cached) return null

    const getLastAsstMsg = tr => {
      if (!Array.isArray(tr)) return null
      for (let i = tr.length - 1; i >= 0; i -= 1) {
        if (tr[i]?.role === 'assistant' && typeof tr[i]?.text === 'string') return tr[i]
      }
      return null
    }
    const getLastAsstLen = tr => {
      const m = getLastAsstMsg(tr)
      return m ? m.text.length : 0
    }
    const getTotalTextLen = tr => {
      if (!Array.isArray(tr)) return 0
      let sum = 0
      for (const m of tr) {
        if (m && typeof m.text === 'string') sum += m.text.length
      }
      return sum
    }
    const sharesTextPrefix = (longerTxt, shorterTxt) => {
      const a = String(longerTxt || '')
      const b = String(shorterTxt || '')
      if (!a || !b) return false
      if (a === b) return true
      const probeLen = Math.min(b.length, 80)
      return probeLen >= 20 && a.startsWith(b.slice(0, probeLen))
    }
    const cacheTailMatchesLive = (cachedTr, liveArr) => {
      if (!Array.isArray(liveArr) || liveArr.length === 0) return true
      if (!Array.isArray(cachedTr) || cachedTr.length === 0) return false
      const cLast = cachedTr[cachedTr.length - 1]
      const lLast = liveArr[liveArr.length - 1]
      if (cLast && lLast && cLast.role === lLast.role) {
        const cTxt = String(cLast.text || '')
        const lTxt = String(lLast.text || '')
        if (cTxt === lTxt || sharesTextPrefix(cTxt, lTxt) || sharesTextPrefix(lTxt, cTxt)) {
          return true
        }
      }
      const cAsst = getLastAsstMsg(cachedTr)
      const lAsst = getLastAsstMsg(liveArr)
      if (cAsst && lAsst && (cAsst.text === lAsst.text || sharesTextPrefix(cAsst.text, lAsst.text))) {
        return cLast?.role === lLast?.role
      }
      return false
    }
    const preferRicherMsg = (richMsg, liveMsg) => {
      if (!richMsg || !liveMsg || richMsg.role !== liveMsg.role) return liveMsg
      const richTxt = String(richMsg.text || '')
      const liveTxt = String(liveMsg.text || '')
      // Never let a truncated cold-heartbeat copy overwrite a fuller cached message that shares the same prefix
      if (richTxt.length > liveTxt.length && liveTxt.length >= 80 && richTxt.startsWith(liveTxt.slice(0, Math.min(liveTxt.length, 120)))) {
        return {
          ...liveMsg,
          text: richTxt,
          ...(richMsg.thinking && (!liveMsg.thinking || String(richMsg.thinking).length > String(liveMsg.thinking).length)
            ? { thinking: richMsg.thinking }
            : {}),
          ...(Array.isArray(richMsg.tools) && (!Array.isArray(liveMsg.tools) || richMsg.tools.length > liveMsg.tools.length)
            ? { tools: richMsg.tools }
            : {}),
        }
      }
      return liveMsg
    }

    const msgHeadSig = m => `${m?.role || ''}:${String(m?.text || '').slice(0, 80)}`
    const sameOrTruncMsg = (richMsg, liveMsg) => {
      if (!richMsg || !liveMsg || richMsg.role !== liveMsg.role) return false
      const a = String(richMsg.text || '')
      const b = String(liveMsg.text || '')
      if (a === b) return true
      return sharesTextPrefix(a, b) || sharesTextPrefix(b, a)
    }
    const findOverlapIdx = (richTr, incomingTr) => {
      if (!Array.isArray(richTr) || !Array.isArray(incomingTr) || incomingTr.length === 0) return -1
      for (let i = richTr.length - 1; i >= 0; i -= 1) {
        if (!sameOrTruncMsg(richTr[i], incomingTr[0])) continue
        if (incomingTr.length > 1) {
          if (i + 1 < richTr.length && sameOrTruncMsg(richTr[i + 1], incomingTr[1])) return i
          continue
        }
        return i
      }
      return -1
    }

    let bestTr = liveTr
    let fromCache = false
    let staleCache = false
    const cachedLen = Array.isArray(cached?.transcript) ? cached.transcript.length : 0
    const cachedLastAsstLen = getLastAsstLen(cached?.transcript)
    const liveLastAsstLen = getLastAsstLen(liveTr)
    const cachedTotalTextLen = getTotalTextLen(cached?.transcript)
    const liveTotalTextLen = getTotalTextLen(liveTr)
    const cachedMatchesCurrentRev = Boolean(
      cached && cached.sessionRev && liveTask?.sessionRev && cached.sessionRev === liveTask.sessionRev,
    )
    const cachedIsRicherOrEqual = Boolean(
      cached &&
      cachedLen > 0 &&
      (
        cachedLen > liveTr.length ||
        (cachedLen === liveTr.length && (
          cachedLastAsstLen > liveLastAsstLen ||
          cachedTotalTextLen > liveTotalTextLen ||
          (cachedMatchesCurrentRev && cachedLastAsstLen >= liveLastAsstLen && cachedTotalTextLen >= liveTotalTextLen)
        ))
      ),
    )
    if (cachedIsRicherOrEqual) {
      const revChanged = Boolean(
        cached.sessionRev && liveTask?.sessionRev && cached.sessionRev !== liveTask.sessionRev,
      )
      const tailCompatible = cacheTailMatchesLive(cached.transcript, liveTr)
      if (
        liveTr.length === 0 ||
        ((cachedMatchesCurrentRev || !revChanged) && tailCompatible && cachedLastAsstLen >= liveLastAsstLen && cachedTotalTextLen >= liveTotalTextLen)
      ) {
        fromCache = true
        bestTr = [...cached.transcript]
      } else {
        const matchIdx = findOverlapIdx(cached.transcript, liveTr)
        if (matchIdx >= 0 && matchIdx + liveTr.length >= cached.transcript.length) {
          fromCache = true
          const mergedTail = liveTr.map((lm, offset) => preferRicherMsg(cached.transcript[matchIdx + offset], lm))
          bestTr = [...cached.transcript.slice(0, matchIdx), ...mergedTail]
        } else {
          // Append any newer messages from liveTr that aren't at the end of cached.transcript
          const lastCached = cached.transcript.at(-1)
          const lastCachedSig = lastCached ? msgHeadSig(lastCached) : ''
          const lastCachedMatchInLive = lastCached
            ? liveTr.findIndex(m => m && msgHeadSig(m) === lastCachedSig)
            : -1
          if (lastCachedMatchInLive >= 0 && lastCachedMatchInLive < liveTr.length - 1) {
            fromCache = true
            const mergedAnchor = preferRicherMsg(lastCached, liveTr[lastCachedMatchInLive])
            bestTr = [...cached.transcript.slice(0, -1), mergedAnchor, ...liveTr.slice(lastCachedMatchInLive + 1)]
          } else if (tailCompatible && !revChanged) {
            fromCache = true
            bestTr = [...cached.transcript]
          } else {
            // CRITICAL: liveTr has scrolled completely past cached.transcript (zero overlap & different tail).
            // NEVER throw away newer live messages to serve a stale older cache! Evict obsolete cache & serve liveTr.
            bestTr = [...liveTr]
            fromCache = false
            staleCache = true
            this.fullTranscriptCache.delete(`${cleanHostId}:${cleanAgentId}`)
            this.transcriptStore?.delete(cleanHostId, cleanAgentId)
          }
        }
      }
    }

    const totalCount = Math.max(
      Number(liveTask?.totalTranscriptCount) || 0,
      Number(liveTask?.messageCount) || 0,
      staleCache ? 0 : (Number(cached?.totalCount) || 0),
      bestTr.length,
    )
    const outTranscript = compact
      ? this.compactTranscriptForCompactWire(bestTr, { maxMessages: 14 })
      : bestTr
    const hasMore = outTranscript.length < totalCount || staleCache
    const lastOutAsstLen = getLastAsstLen(outTranscript)
    let lastOutAsstIdx = -1
    for (let i = outTranscript.length - 1; i >= 0; i -= 1) {
      if (outTranscript[i]?.role === 'assistant' && typeof outTranscript[i]?.text === 'string') {
        lastOutAsstIdx = i
        break
      }
    }
    const hasTruncatedEarlierAsst = outTranscript.some(
      (m, i) =>
        i !== lastOutAsstIdx &&
        m?.role === 'assistant' &&
        typeof m.text === 'string' &&
        [600, 1400, 2000, 2400, 8000].includes(m.text.length),
    )
    const outLastAsst = getLastAsstMsg(outTranscript)
    const liveLastAsst = getLastAsstMsg(liveTr)
    const outTailSharesLivePrefix =
      !liveLastAsst || (outLastAsst && sharesTextPrefix(outLastAsst.text, liveLastAsst.text))
    const outTailWasEnrichedByCache =
      fromCache && !staleCache && lastOutAsstLen > liveLastAsstLen && outTailSharesLivePrefix
    const latestMaybeTruncated =
      !outTailWasEnrichedByCache &&
      (
        [280, 600, 2000, 2400].includes(lastOutAsstLen) ||
        (!fromCache && liveTask?.wireTruncated && (lastOutAsstLen === 0 || outTranscript.length <= 3))
      )
    const maybeTruncated = Boolean(
      !(cachedMatchesCurrentRev && fromCache && !staleCache) &&
      (latestMaybeTruncated || hasTruncatedEarlierAsst),
    )
    return {
      ok: true,
      hostId: cleanHostId,
      agentId: cleanAgentId,
      totalCount,
      hasMore,
      fromCache,
      maybeTruncated,
      latestMaybeTruncated: Boolean(!(cachedMatchesCurrentRev && fromCache && !staleCache) && latestMaybeTruncated),
      sessionRev: liveTask?.sessionRev || cached?.sessionRev || '',
      transcript: outTranscript,
    }
  },

  async getSessionFullTranscriptAsync(hostId, agentId, { compact = false, ifRev = '', ifCount = 0 } = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    const cleanAgentId = String(agentId ?? '').trim()
    if (!cleanHostId || !cleanAgentId) return null
    const cacheKey = `${cleanHostId}:${cleanAgentId}`
    let fromDiskStore = false
    if (!this.fullTranscriptCache.has(cacheKey) && this.transcriptStore) {
      const persisted = await this.transcriptStore.getAsync(cleanHostId, cleanAgentId)
      if (persisted && Array.isArray(persisted.transcript) && persisted.transcript.length > 0) {
        this.fullTranscriptCache.set(cacheKey, {
          at: persisted.at || this.now(),
          cachedAt: this.now(),
          sessionRev: persisted.sessionRev || '',
          totalCount: Number(persisted.totalCount) || persisted.transcript.length,
          transcript: persisted.transcript,
        })
        fromDiskStore = true
      }
    }
    const full = this.getSessionFullTranscript(cleanHostId, cleanAgentId, { compact })
    if (!full) return null

    if (
      this.transcriptStore &&
      !full.latestMaybeTruncated &&
      Array.isArray(full.transcript) &&
      full.transcript.length > 0
    ) {
      const cachedAfter = this.fullTranscriptCache.get(cacheKey)
      const baseTr =
        compact &&
        cachedAfter &&
        Array.isArray(cachedAfter.transcript) &&
        cachedAfter.transcript.length > full.transcript.length
          ? cachedAfter.transcript
          : full.transcript
      this.transcriptStore.put(cleanHostId, cleanAgentId, {
        transcript: baseTr,
        sessionRev: full.sessionRev || '',
        totalCount: full.totalCount,
        at: this.now(),
      })
    }

    const cleanIfRev = String(ifRev || '').trim()
    const cleanIfCount = Math.max(0, Number(ifCount) || 0)
    if (
      cleanIfRev &&
      full.sessionRev &&
      cleanIfRev === full.sessionRev &&
      !full.maybeTruncated &&
      cleanIfCount >= full.transcript.length
    ) {
      return {
        ok: true,
        unchanged: true,
        hostId: cleanHostId,
        agentId: cleanAgentId,
        sessionRev: full.sessionRev,
        totalCount: full.totalCount,
        hasMore: full.hasMore,
        fromCache: full.fromCache,
        fromDiskStore,
      }
    }
    return fromDiskStore ? { ...full, fromDiskStore: true } : full
  },

  getFullState({ lite = false, activeSessionId = '' } = {}) {
    const now = this.now()
    const cleanActiveSessionId = String(activeSessionId || '').trim()
    // Fast memoized hit when canonical stateSeq has not advanced and caller has no custom activeSessionId
    if (!cleanActiveSessionId) {
      const cacheKey = lite ? '_cachedFullStateLite' : '_cachedFullStateFull'
      const cached = this[cacheKey]
      if (
        cached
        && cached.stateSeq === this.stateSeq
        && cached.hostsSize === this.hosts.size
        && now - cached.at < 1200
      ) {
        return cached.state
      }
    }
    let prunedAnyHost = false
    const hostSummaries = this.getHostsSummary()
    const summaryById = new Map(hostSummaries.map(item => [item.hostId, item]))
    const hosts = [...this.hosts.values()].map(host => {
      if (this.pruneExpiredCommands(host, now)) {
        prunedAnyHost = true
      }
      const summary = summaryById.get(host.hostId) ?? {}
      const sanitizedPreview = host.lastFilePreview
        ? this.sanitizeFilePreviewForState(host.hostId, host.lastFilePreview)
        : null
      if (sanitizedPreview && host.lastFilePreview?.dataBase64) {
        host.lastFilePreview = sanitizedPreview
      }
      const activeCommands = (host.commands ?? []).filter(c => !c?.ownerMemberId)
      const isPrimaryHost = Boolean(
        !this.activeHostId ||
        host.hostId === this.activeHostId ||
        this.hosts.size <= 1,
      )
      const rawHostBridge = host.bridgeState ?? { tasks: [], approvals: [], workspaces: [] }
      const adminOnlyBridge = {
        ...rawHostBridge,
        tasks: (Array.isArray(rawHostBridge.tasks) ? rawHostBridge.tasks : []).filter(
          t => !this.isTaskOwnedByAnyMember?.(host.hostId, t),
        ),
        approvals: (Array.isArray(rawHostBridge.approvals) ? rawHostBridge.approvals : []).filter(a => {
          if (!a) return false
          if (a.ownerMemberId && String(a.ownerMemberId).trim()) return false
          if (a.agentId && this.getSessionOwner?.(host.hostId, a.agentId)) return false
          return true
        }),
      }
      const reconciledBridgeState = this.compactBridgeStateForWire(
        this.reconcileBridgeStateApprovals(
          host.hostId,
          adminOnlyBridge,
          now,
        ),
        now,
        { lite, activeSessionId: cleanActiveSessionId, isPrimaryHost, hostId: host.hostId },
      )
      return {
        ...summary,
        activelyConnected: Boolean(host.lastSeen && now - host.lastSeen <= ACTIVE_HEARTBEAT_WINDOW_MS),
        syncMeta: host.syncMeta ?? null,
        identity: host.identity ?? null,
        trust: host.trust ?? { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' },
        dshStats: host.dshStats ?? {},
        bridgeState: reconciledBridgeState,
        lastFsListing: lite ? null : (host.lastFsListing ?? null),
        lastFilePreview: lite ? null : sanitizedPreview,
        lastShareResult: lite ? null : (host.lastShareResult ?? null),
        pendingCommandsCount: activeCommands.filter(c => !c?.deliveredAt || now - c.deliveredAt >= 6_000).length,
        pendingCommands: activeCommands.map(c => ({
          id: c.id,
          type: c.type,
          agentId: c.agentId || '',
          text: c.text || '',
          createdAt: c.createdAt || now,
          expiresAt: c.expiresAt || 0,
          queued: Boolean(c.queued),
          ...(c.deliveredAt ? { delivering: true } : {}),
        })),
        inflightCommands: this.pruneInflightCommands(host, now)
          .filter(ic => !ic?.ownerMemberId)
          .map(ic => ({
          id: ic.id,
          type: ic.type,
          agentId: ic.agentId || '',
          text: ic.text || '',
          createdAt: ic.createdAt || now,
          pulledAt: ic.pulledAt || now,
          baselineSameCount: ic.baselineSameCount || 0,
          baselineTotalCount: ic.baselineTotalCount || 0,
        })),
        recentResults: lite
          ? []
          : (host.recentResults ?? [])
            .filter(r => !r?.ownerMemberId)
            .slice(-8)
            .reverse()
            .map(r => {
              if (!r) return r
              if (
                r.dataBase64 ||
                Array.isArray(r.transcript) ||
                (typeof r.content === 'string' && r.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS)
              ) {
                const { dataBase64, content, transcript, ...rest } = r
                return {
                  ...rest,
                  ...(typeof rest.text === 'string' && rest.text.length > 400 ? { text: rest.text.slice(0, 400) } : {}),
                  hasBlob: true,
                }
              }
              if (typeof r.text === 'string' && r.text.length > 400) {
                return { ...r, text: r.text.slice(0, 400) }
              }
              return r
            }),
      }
    })
    const activeTaskIds = new Set()
    for (const h of hosts) {
      for (const t of h?.bridgeState?.tasks || []) {
        if (t?.id) activeTaskIds.add(String(t.id))
      }
    }
    const wireSessionReadState = {}
    for (const [k, v] of this.sessionReadState.entries()) {
      if (this.isSessionIdOwnedByAnyMember?.(k)) continue
      if (activeTaskIds.size === 0 || activeTaskIds.has(k)) {
        wireSessionReadState[k] = v
      }
    }
    const wireSessionPinState = {}
    for (const [k, v] of this.sessionPinState.entries()) {
      if (this.isSessionIdOwnedByAnyMember?.(k)) continue
      if (activeTaskIds.size === 0 || activeTaskIds.has(k) || Boolean(v?.pinned)) {
        wireSessionPinState[k] = v
      }
    }
    const snapshots = lite
      ? []
      : [...this.snapshots.values()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(s => ({
          id: s.id,
          createdAt: s.createdAt,
          meta: s.meta,
        }))
    const migrations = lite
      ? []
      : [...this.migrations.values()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 10)
    const shares = lite ? [] : this.listShares()
    const rawSecuritySummary = this.getSecuritySummary(now)
    const wireSecuritySummary = lite && rawSecuritySummary && typeof rawSecuritySummary === 'object'
      ? { ...rawSecuritySummary, recentEvents: [] }
      : rawSecuritySummary
    if (prunedAnyHost) {
      this.stateSeq += 1
      void this.persist()
    }
    const stateObj = {
      now,
      stateSeq: this.stateSeq,
      serverBootId: this.serverBootId,
      ...(this.buildInfo ? { build: this.buildInfo } : {}),
      role: 'admin',
      members: this.listMembersForAdmin ? this.listMembersForAdmin() : [],
      archivedMembers: this.listArchivedMembersForAdmin ? this.listArchivedMembersForAdmin() : [],
      orphanMembers: this.listOrphanMembersForAdmin ? this.listOrphanMembersForAdmin() : [],
      activeHostId: this.activeHostId,
      mediaTicket: this.issueMediaTicket(now),
      vapidPublicKey: this.vapidKeys.publicKey,
      pushSubscriptions: this.listPushSubscriptions({ ownerMemberId: '' }),
      apnsDevices: this.listApnsDevices({ ownerMemberId: '' }),
      apnsConfig: getApnsPublicStatus(this.apnsConfig),
      pushHistory: lite ? [] : this.pushHistory.filter(p => !p?.ownerMemberId).slice(-10).reverse(),
      securitySummary: wireSecuritySummary,
      accessControl: this.getAccessControlState(),
      stats: this.getUsageStats(hostSummaries),
      enrollment: this.getOrCreateEnrollmentCode(),
      sessionReadState: wireSessionReadState,
      sessionPinState: wireSessionPinState,
      sessionSyncPolicy: this.getSessionSyncPolicy(),
      hosts,
      relays: this.nativeRelay?.listRelaysForState?.() || [],
      snapshots,
      migrations,
      shares,
    }
    if (!cleanActiveSessionId) {
      const cacheKey = lite ? '_cachedFullStateLite' : '_cachedFullStateFull'
      this[cacheKey] = {
        stateSeq: this.stateSeq,
        hostsSize: this.hosts.size,
        at: now,
        state: stateObj,
      }
    }
    return stateObj
  },
}
