import { getApnsPublicStatus } from '../apns-push.js'
import {
  compactTaskPreservingMetadata,
  getTaskRecentTimestamp,
  pickTopRecentTaskIds,
} from '../shared/session-policy.js'
import { ACTIVE_HEARTBEAT_WINDOW_MS, INLINE_TEXT_PREVIEW_MAX_CHARS } from './constants.js'

export const wireCompactorMethods = {
  compactBridgeStateForWire(bridgeState, now = this.now(), { lite = false } = {}) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const recentActiveCutoffMs = now - 60 * 60 * 1000
    const rawTasksArr = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    // Pick top 8 most recently active sessions across ALL harnesses (not raw array index < 6,
    // which was hogged by older DSH sessions placed ahead of Antigravity IDE sessions).
    const topRecentTaskIds = pickTopRecentTaskIds(rawTasksArr, 8)
    const tasks = rawTasksArr.map((nextTask, taskIdx) => {
        // Server-side transcript & preview budget guard:
        // Hot sessions (pinned, top 8 most recent across all harnesses, running/approval, or active within 60 min)
        // keep 14 messages and full 48,000-char recent reply budgets so mobile conclusions are NEVER truncated.
        // Cold historical idle sessions (>60 min old & unpinned & outside top 8) keep 3 short preview messages
        // and set `wireTruncated: true` for automatic on-demand full transcript hydration.
        // In `lite` mode (initial mobile /api/state?lite=1 load), idle sessions ship minimal
        // 2-message previews and hydrate full transcripts automatically on tap.
        const isRunningOrApproval =
          nextTask?.status === 'running' || nextTask?.status === 'approval'
        const isPinnedHot = Boolean(
          nextTask?.pinned || (nextTask?.id && this.sessionPinState?.get(nextTask.id)?.pinned),
        )
        const taskRecentTs = getTaskRecentTimestamp(nextTask)
        const isHotSession =
          isRunningOrApproval ||
          (!lite && (isPinnedHot || topRecentTaskIds.has(nextTask?.id) || taskIdx < 6 || taskRecentTs >= recentActiveCutoffMs))
        const maxMsgs = lite ? (isRunningOrApproval ? 6 : 2) : isHotSession ? 14 : 3
        const rawTr = Array.isArray(nextTask?.transcript) ? nextTask.transcript : []
        const totalTranscriptCount = Math.max(Number(nextTask?.messageCount) || 0, rawTr.length)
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
        let wireTruncated = Boolean(nextTask?.wireTruncated || ((lite || !isHotSession) && slicedTr.length < rawTr.length))
        const compactedTr = slicedTr.map((m, mIdx) => {
          if (!m || typeof m !== 'object') return m
          const { toolCalls: _omitTc, ...mRest } = m
          if (m.role !== 'assistant') {
            const maxUserText = lite ? (isRunningOrApproval ? 4000 : 280) : !isHotSession ? 2400 : Infinity
            if (typeof m.text === 'string' && m.text.length > maxUserText) {
              wireTruncated = true
              return { ...mRest, text: m.text.slice(0, maxUserText) }
            }
            return mRest
          }
          const isHotRecent = isHotSession && (mIdx >= recentCutoff || mIdx === lastAssistantIdx)
          const isLatestAsst = mIdx === lastAssistantIdx
          const maxText = lite
            ? (isRunningOrApproval ? (isLatestAsst ? 12000 : 2400) : 280)
            : isLatestAsst && isHotSession
              ? 48000
              : isHotRecent
                ? 8000
                : isHotSession
                  ? 2000
                  : isLatestAsst
                    ? 2400
                    : 400
          const maxThink = lite
            ? (isRunningOrApproval ? 600 : 0)
            : isLatestAsst && isHotSession
              ? 4000
              : isHotRecent
                ? 400
                : 0
          const maxTools = lite
            ? (isRunningOrApproval ? 6 : 0)
            : isLatestAsst && isHotSession
              ? 16
              : isHotRecent
                ? 6
                : isHotSession
                  ? 3
                  : 0
          const maxCmd = lite ? 140 : isLatestAsst && isHotSession ? 500 : isHotRecent ? 120 : 80
          const rawTools = Array.isArray(m.tools) ? m.tools : Array.isArray(m.toolCalls) ? m.toolCalls : []
          const textTrunc = typeof m.text === 'string' && m.text.length > maxText
          const thinkTrunc = typeof m.thinking === 'string' && m.thinking.length > maxThink
          const toolsTrunc = rawTools.length > maxTools
          // Also detect legacy cold-heartbeat truncation (2000/2400 chars) sent by unupdated host daemons
          // that didn't stamp `wireTruncated: true`, so mobile auto-hydrates the full reply on open.
          const legacyDaemonTrunc = isLatestAsst && typeof m.text === 'string' && [2000, 2400].includes(m.text.length)
          // For full hot sessions (`!lite && isHotSession`), only mark `wireTruncated` when the latest reply
          // itself exceeded the 48k budget (or looks pre-truncated by an unupdated daemon) — never for collapsed
          // older thinking/tool traces, so hot chats open immediately without flashing "全文同步中…".
          if ((isLatestAsst && (textTrunc || legacyDaemonTrunc)) || ((!isHotSession || lite) && (textTrunc || thinkTrunc || toolsTrunc))) {
            wireTruncated = true
          }
          const compactMetaForColdOrLite = (lite || !isHotSession) && !isRunningOrApproval
          if (compactMetaForColdOrLite && Array.isArray(mRest.artifacts) && mRest.artifacts.length > 0) {
            wireTruncated = true
          }
          return {
            ...mRest,
            ...(compactMetaForColdOrLite && Array.isArray(mRest.artifacts)
              ? {
                artifacts: mRest.artifacts.slice(0, 3).map(a => ({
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
        if (walkthroughArt && compactedTr.length > 0) {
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
        const compactTaskMeta = (lite || !isHotSession) && !isRunningOrApproval
        const maxLastOutput = compactTaskMeta ? 220 : 600
        const rawChangedFiles = Array.isArray(nextTask?.changedFiles) ? nextTask.changedFiles : undefined
        const rawTaskArtifacts = Array.isArray(nextTask?.artifacts) ? nextTask.artifacts : undefined
        if (compactTaskMeta) {
          if ((rawChangedFiles && rawChangedFiles.length > 5) || (rawTaskArtifacts && rawTaskArtifacts.length > 4)) {
            wireTruncated = true
          }
        }
        return compactTaskPreservingMetadata(nextTask, {
          ...(compactTaskMeta ? { recentActivity: undefined } : {}),
          ...(compactTaskMeta && rawChangedFiles
            ? {
              changedFiles: rawChangedFiles.slice(-8).map(cf =>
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
                  },
              ),
            }
            : {}),
          ...(compactTaskMeta && rawTaskArtifacts
            ? {
              artifacts: rawTaskArtifacts.slice(0, 4).map(a => ({
                name: a?.name,
                path: a?.path,
                kind: a?.kind,
                title: a?.title,
                ...(taskIdx < 6 && a?.summary ? { summary: String(a.summary).slice(0, 120) } : {}),
              })),
            }
            : {}),
          lastOutput:
            typeof nextTask?.lastOutput === 'string' && nextTask.lastOutput.length > maxLastOutput
              ? nextTask.lastOutput.slice(0, maxLastOutput)
              : nextTask?.lastOutput,
          totalTranscriptCount,
          omittedTranscriptCount,
          hasMoreTranscript: omittedTranscriptCount > 0,
          wireTruncated,
          transcript: compactedTr,
        }, { omitFields: compactTaskMeta ? ['recentActivity', 'toolCalls'] : ['toolCalls'] })
      })

    return {
      ...bridgeState,
      tasks,
    }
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
    const findOverlapIdx = (richTr, incomingTr) => {
      if (!Array.isArray(richTr) || !Array.isArray(incomingTr) || incomingTr.length === 0) return -1
      const firstSig = msgHeadSig(incomingTr[0])
      const secondSig = incomingTr.length > 1 ? msgHeadSig(incomingTr[1]) : null
      let fallbackIdx = -1
      for (let i = richTr.length - 1; i >= 0; i -= 1) {
        if (msgHeadSig(richTr[i]) !== firstSig) continue
        if (secondSig === null) return i
        if (i + 1 < richTr.length && msgHeadSig(richTr[i + 1]) === secondSig) return i
        if (fallbackIdx < 0) fallbackIdx = i
      }
      return fallbackIdx
    }

    let bestTr = liveTr
    let fromCache = false
    let staleCache = false
    const cachedLen = Array.isArray(cached?.transcript) ? cached.transcript.length : 0
    const cachedLastAsstLen = getLastAsstLen(cached?.transcript)
    const liveLastAsstLen = getLastAsstLen(liveTr)
    const cachedMatchesCurrentRev = Boolean(
      cached && cached.sessionRev && liveTask?.sessionRev && cached.sessionRev === liveTask.sessionRev,
    )
    const cachedIsRicher = Boolean(
      cached &&
      cachedLen > 0 &&
      (cachedLen > liveTr.length || (cachedLen === liveTr.length && cachedLastAsstLen > liveLastAsstLen)),
    )
    if (cachedIsRicher) {
      const revChanged = Boolean(
        cached.sessionRev && liveTask?.sessionRev && cached.sessionRev !== liveTask.sessionRev,
      )
      const tailCompatible = cacheTailMatchesLive(cached.transcript, liveTr)
      if (liveTr.length === 0 || (cachedMatchesCurrentRev && tailCompatible && cachedLastAsstLen >= liveLastAsstLen)) {
        fromCache = true
        bestTr = [...cached.transcript]
      } else {
        const matchIdx = findOverlapIdx(cached.transcript, liveTr)
        if (matchIdx >= 0) {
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
      ? bestTr.slice(-14).map((m, idx, arr) => {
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
      : bestTr
    const hasMore = outTranscript.length < totalCount || staleCache
    const lastOutAsstLen = getLastAsstLen(outTranscript)
    const outLastAsst = getLastAsstMsg(outTranscript)
    const liveLastAsst = getLastAsstMsg(liveTr)
    const outTailSharesLivePrefix =
      !liveLastAsst || (outLastAsst && sharesTextPrefix(outLastAsst.text, liveLastAsst.text))
    const outTailWasEnrichedByCache =
      fromCache && !staleCache && lastOutAsstLen > liveLastAsstLen && outTailSharesLivePrefix
    const maybeTruncated = Boolean(
      !outTailWasEnrichedByCache &&
      !(cachedMatchesCurrentRev && fromCache && !staleCache) &&
      (
        [280, 600, 2000, 2400].includes(lastOutAsstLen) ||
        (!fromCache && liveTask?.wireTruncated)
      ),
    )
    return {
      ok: true,
      hostId: cleanHostId,
      agentId: cleanAgentId,
      totalCount,
      hasMore,
      fromCache,
      maybeTruncated,
      sessionRev: liveTask?.sessionRev || cached?.sessionRev || '',
      transcript: outTranscript,
    }
  },

  getFullState({ lite = false } = {}) {
    const now = this.now()
    let prunedAnyHost = false
    const summaryById = new Map(this.getHostsSummary().map(item => [item.hostId, item]))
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
      const activeCommands = host.commands ?? []
      const reconciledBridgeState = this.compactBridgeStateForWire(
        this.reconcileBridgeStateApprovals(
          host.hostId,
          host.bridgeState ?? { tasks: [], approvals: [], workspaces: [] },
          now,
        ),
        now,
        { lite },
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
        inflightCommands: this.pruneInflightCommands(host, now).map(ic => ({
          id: ic.id,
          type: ic.type,
          agentId: ic.agentId || '',
          text: ic.text || '',
          createdAt: ic.createdAt || now,
          pulledAt: ic.pulledAt || now,
          baselineSameCount: ic.baselineSameCount || 0,
          baselineTotalCount: ic.baselineTotalCount || 0,
        })),
        recentResults: (host.recentResults ?? [])
          .slice(-10)
          .reverse()
          .map(r => {
            if (!r) return r
            if (lite) {
              return {
                id: r.id,
                type: r.type,
                agentId: r.agentId,
                ok: r.ok,
                cancelled: r.cancelled,
                expired: r.expired,
                error: r.error,
                at: r.at,
                ...(typeof r.text === 'string' ? { text: r.text.slice(0, 200) } : {}),
              }
            }
            if (
              r.dataBase64 ||
              Array.isArray(r.transcript) ||
              (typeof r.content === 'string' && r.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS)
            ) {
              const { dataBase64, content, transcript, ...rest } = r
              return { ...rest, hasBlob: true }
            }
            return r
          }),
      }
    })
    const snapshots = [...this.snapshots.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(s => ({
        id: s.id,
        createdAt: s.createdAt,
        meta: s.meta,
      }))
    const migrations = [...this.migrations.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 10)
    const shares = this.listShares()
    if (prunedAnyHost) {
      this.stateSeq += 1
      void this.persist()
    }
    return {
      now,
      stateSeq: this.stateSeq,
      ...(this.buildInfo ? { build: this.buildInfo } : {}),
      activeHostId: this.activeHostId,
      mediaTicket: this.issueMediaTicket(now),
      vapidPublicKey: this.vapidKeys.publicKey,
      pushSubscriptions: this.listPushSubscriptions(),
      apnsDevices: this.listApnsDevices(),
      apnsConfig: getApnsPublicStatus(this.apnsConfig),
      pushHistory: this.pushHistory.slice(-10).reverse(),
      securitySummary: this.getSecuritySummary(now),
      accessControl: this.getAccessControlState(),
      stats: this.getUsageStats(),
      enrollment: this.getOrCreateEnrollmentCode(),
      sessionReadState: Object.fromEntries(this.sessionReadState),
      sessionPinState: Object.fromEntries(this.sessionPinState),
      hosts,
      snapshots,
      migrations,
      shares,
    }
  },
}
