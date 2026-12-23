import { randomBytes } from 'node:crypto'
import {
  DEFAULT_SESSION_SYNC_POLICY,
  isLowConfidencePinDrop,
  normalizeSessionSyncPolicy,
} from '../shared/session-policy.js'
import {
  ACTIVE_HEARTBEAT_WINDOW_MS,
  APPROVAL_SETTLED_COOL_MS,
  INLINE_TEXT_PREVIEW_MAX_CHARS,
  ONLINE_TTL_MS,
} from './constants.js'

function isLatestReplyIntactForTranscriptStore(task) {
  if (!task?.id || !Array.isArray(task.transcript) || task.transcript.length === 0) return false
  // Cold preview stubs (<=4 messages marked wireTruncated) must not overwrite complete transcripts,
  // whereas hot 5–16 message heartbeats whose latest reply is intact MUST be persisted even when
  // an older turn (>4 turns ago) was trimmed to 2400 chars (including legacy daemons that stamped wireTruncated).
  if (task.diskCompacted) return false
  if (task.wireTruncated && task.transcript.length <= 4) return false
  let lastAsstText = null
  for (let i = task.transcript.length - 1; i >= 0; i -= 1) {
    const m = task.transcript[i]
    if (m?.role === 'assistant' && typeof m.text === 'string') {
      lastAsstText = m.text
      break
    }
  }
  if (lastAsstText !== null && [160, 280, 320, 600, 2000, 2400].includes(lastAsstText.length)) {
    return false
  }
  return true
}

function persistHeartbeatTasksToTranscriptStore(transcriptStore, hostId, tasks, now) {
  if (!transcriptStore || !Array.isArray(tasks) || tasks.length === 0) return
  for (const task of tasks) {
    if (!isLatestReplyIntactForTranscriptStore(task)) continue
    transcriptStore.put(hostId, task.id, {
      transcript: task.transcript,
      sessionRev: task.sessionRev || '',
      totalCount: Math.max(
        Number(task.totalTranscriptCount) || 0,
        Number(task.messageCount) || 0,
        task.transcript.length,
      ),
      at: now,
    })
  }
}

export const sessionSyncMethods = {
  isOnline(host, now = this.now()) {
    if (!host?.lastSeen) return false
    return now - host.lastSeen <= ONLINE_TTL_MS
  },

  getHostLivenessSig(host, now = this.now()) {
    const online = this.isOnline(host, now)
    const activelyConnected = Boolean(host?.lastSeen && now - host.lastSeen <= ACTIVE_HEARTBEAT_WINDOW_MS)
    return `${online ? 1 : 0}:${activelyConnected ? 1 : 0}`
  },

  checkHostLivenessTransitions(now = this.now()) {
    let changed = false
    for (const host of this.hosts.values()) {
      const nextSig = this.getHostLivenessSig(host, now)
      const prevSig = this.lastHostLivenessSig.get(host.hostId)
      if (prevSig !== undefined && prevSig !== nextSig) {
        changed = true
      }
      this.lastHostLivenessSig.set(host.hostId, nextSig)
    }
    if (changed) {
      this.emitStateChange('host_liveness')
    }
    return changed
  },

  getHostsSummary() {
    const now = this.now()
    const list = []
    for (const host of this.hosts.values()) {
      const online = this.isOnline(host, now)
      const activelyConnected = Boolean(host.lastSeen && now - host.lastSeen <= ACTIVE_HEARTBEAT_WINDOW_MS)
      const bridge = host.bridgeState ?? {}
      const rawBridgeTasks = (Array.isArray(bridge.tasks) ? bridge.tasks : []).filter(
        t => !this.isTaskOwnedByAnyMember?.(host.hostId, t),
      )
      const adminRunningCount = rawBridgeTasks.filter(t => t?.status === 'running').length
      const phantomWbCount = rawBridgeTasks.filter(t =>
        /^workbuddy:\d+$/.test(String(t?.id || '').trim()) &&
        (!Array.isArray(t?.transcript) || t.transcript.length === 0) &&
        !(Number(t?.messageCount) > 0) &&
        t?.status !== 'running' &&
        t?.status !== 'approval' &&
        !t?.pendingApproval,
      ).length
      const dsh = host.dshStats ?? {}
      const trust = host.trust ?? { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' }
      list.push({
        hostId: host.hostId,
        hostName: host.hostName || host.hostId,
        platform: host.platform || '',
        arch: host.arch || '',
        online,
        activelyConnected,
        lastSeen: host.lastSeen,
        isFeishuActive: this.activeHostId === host.hostId,
        feishuConnected: Boolean(bridge.feishuConnected),
        feishuStandby: Boolean(bridge.feishuStandby),
        remoteActive: Boolean(bridge.remoteActive),
        runningCount: Array.isArray(bridge.tasks) ? adminRunningCount : (Number(bridge.runningCount) || 0),
        taskCount: Math.max(0, rawBridgeTasks.length - phantomWbCount),
        sessionCount: Number(dsh.sessionCount) || 0,
        totalBytes: Number(dsh.totalBytes) || 0,
        fileCount: Number(dsh.fileCount) || 0,
        trustStatus: trust.status || 'unpinned',
        fingerprint: trust.pinnedFingerprint || host.identity?.fingerprint || '',
        hasDedicatedToken: Boolean(host.hostToken),
        hostTokenPreview: host.hostTokenPreview || '',
        hostTokenCreatedAt: host.hostTokenCreatedAt || 0,
        systemTelemetry: bridge.systemTelemetry || null,
      })
    }
    return list
  },

  getUsageStats(precomputedSummaries = null) {
    const summaries = Array.isArray(precomputedSummaries) ? precomputedSummaries : this.getHostsSummary()
    return {
      totalHosts: summaries.length,
      onlineHosts: summaries.filter(h => h.online).length,
      totalRunningTasks: summaries.reduce((acc, h) => acc + h.runningCount, 0),
      totalTasks: summaries.reduce((acc, h) => acc + h.taskCount, 0),
      totalSessionsOnDisk: summaries.reduce((acc, h) => acc + h.sessionCount, 0),
      totalStorageBytes: summaries.reduce((acc, h) => acc + h.totalBytes, 0),
      snapshotsCount: this.snapshots.size,
      sharesCount: this.shares.size,
      pushSubscriptionsCount: this.pushSubscriptions.size,
      totalCommandsExecuted: this.totalCommandsExecuted,
    }
  },

  reconcileBridgeStateApprovals(hostId, bridgeState, now = this.now()) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const prefix = `${hostId}:`
    for (const [k, entry] of this.approvalLedger.entries()) {
      if (!k.startsWith(prefix)) continue
      if (entry.status === 'settling' && now > entry.expiresAt) {
        entry.status = 'failed'
        entry.failedAt = now
        entry.error = '等待电脑端执行审批超时（45s），请重试'
        entry.expiresAt = now + 60_000
      } else if ((entry.status === 'settled' || entry.status === 'failed') && now > entry.expiresAt) {
        this.approvalLedger.delete(k)
      }
    }

    const decorateApproval = app => {
      if (!app || !app.code) return app
      const code = String(app.code).trim().toUpperCase()
      const entry = this.approvalLedger.get(`${hostId}:${code}`)
      if (!entry) return app
      if (String(entry.ownerMemberId || '').trim() !== String(app.ownerMemberId || '').trim()) {
        return app
      }
      if (entry.status === 'settled') return null
      if (entry.status === 'settling') {
        return {
          ...app,
          settling: true,
          settlingDecision: entry.decision,
          settlingOptionIndex: entry.optionIndex,
          settlingAt: entry.requestedAt,
          actionId: entry.actionId,
          lastError: '',
        }
      }
      if (entry.status === 'failed') {
        return {
          ...app,
          settling: false,
          lastError: entry.error || '电脑端执行审批失败',
          failedAt: entry.failedAt,
          actionId: entry.actionId,
        }
      }
      return app
    }

    const approvals = Array.isArray(bridgeState.approvals)
      ? bridgeState.approvals.map(decorateApproval).filter(Boolean)
      : []

    const rawTasks = Array.isArray(bridgeState.tasks)
      ? bridgeState.tasks.filter(t => {
        if (t?.isSubagent || t?.origin === 'subagent' || t?.parentConversationId) {
          return false
        }
        if (
          (String(t?.harness || '') === 'antigravity-ide' ||
            String(t?.harnessId || '') === 'antigravity' ||
            String(t?.id || '').startsWith('antigravity:')) &&
          Array.isArray(t?.transcript) &&
          t.transcript.length > 0 &&
          !t.transcript.some(m => m?.role === 'user')
        ) {
          return false
        }
        if (
          /^workbuddy:\d+$/.test(String(t?.id || '').trim()) &&
          (!Array.isArray(t?.transcript) || t.transcript.length === 0) &&
          !(Number(t?.messageCount) > 0) &&
          t?.status !== 'running' &&
          t?.status !== 'approval' &&
          !t?.pendingApproval
        ) {
          return false
        }
        return true
      })
      : []

    const tasks = rawTasks.map((t, taskIdx) => {
      let nextTask = t
      const isDshTask =
        nextTask?.harness === 'dsh' ||
        (!nextTask?.harness && String(nextTask?.id || '').startsWith('session-'))
      if (isDshTask && nextTask?.controlMode === 'observe-only') {
        nextTask = {
          ...nextTask,
          controlMode: 'idle-resumable',
          capabilities: {
            ...(nextTask.capabilities || {}),
            canCreateSession: true,
            canPrompt: true,
          },
        }
      }
      if (nextTask?.pendingApproval?.code) {
        const decorated = decorateApproval(nextTask.pendingApproval)
        if (!decorated) {
          nextTask = {
            ...nextTask,
            pendingApproval: null,
            status: nextTask.status === 'approval' ? 'running' : nextTask.status,
            turnState: nextTask.turnState === 'approval' ? 'running' : nextTask.turnState,
          }
        } else if (decorated !== nextTask.pendingApproval) {
          nextTask = { ...nextTask, pendingApproval: decorated }
        }
      }
      return nextTask
    })

    return {
      ...bridgeState,
      ...(typeof bridgeState.taskCount === 'number' ? { taskCount: tasks.length } : {}),
      tasks,
      approvals,
    }
  },

  markSessionRead({ sessionId = '', sig = '', at = 0 } = {}) {
    const cleanId = String(sessionId ?? '').trim()
    if (!cleanId) return { ok: false, error: 'sessionId is required' }
    const now = this.now()
    const prev = this.sessionReadState.get(cleanId)
    const rawSig = String(sig || '').trim()
    // Never let a non-conclusion read receipt (e.g. peeking at a `running:` or `approval:` session)
    // wipe out an unread conclusion that just arrived!
    if (prev?.unread && /^(?:running|approval):/.test(rawSig)) {
      return { ok: true, sessionId: cleanId, readState: { ...prev }, preservedUnread: true }
    }
    const nextAt = Math.max(Number(at) || 0, Number(prev?.at) || 0, now)
    const nextSig = rawSig || String(prev?.sig || '')
    this.sessionReadState.set(cleanId, { unread: false, sig: nextSig, at: nextAt })
    while (this.sessionReadState.size > 500) {
      const oldestKey = this.sessionReadState.keys().next().value
      this.sessionReadState.delete(oldestKey)
    }
    this.schedulePersist()
    return { ok: true, sessionId: cleanId, readState: { unread: false, sig: nextSig, at: nextAt } }
  },

  setSessionPinned({
    sessionId = '',
    hostId = '',
    pinned = true,
    at = 0,
    source = 'client',
    dispatchToHost = true,
    ownerMemberId = '',
    memberSlug = '',
  } = {}) {
    const cleanId = String(sessionId ?? '').trim()
    if (!cleanId) return { ok: false, error: 'sessionId is required' }
    const cleanOwner = String(ownerMemberId || '').trim()
    const cleanSlug = String(memberSlug || '').trim()
    const now = this.now()
    const isPinned = Boolean(pinned)
    const nextAt = Math.max(Number(at) || 0, now)
    const pinEntry = { pinned: isPinned, at: nextAt, source: String(source || 'client') }
    this.sessionPinState.set(cleanId, pinEntry)
    while (this.sessionPinState.size > 600) {
      const oldestKey = this.sessionPinState.keys().next().value
      this.sessionPinState.delete(oldestKey)
    }

    let resolvedHostId = String(hostId ?? '').trim()
    for (const [hid, record] of this.hosts.entries()) {
      const tasks = record?.bridgeState?.tasks
      if (Array.isArray(tasks)) {
        const matched = tasks.find(t => t && t.id === cleanId)
        if (matched) {
          matched.pinned = isPinned
          if (!resolvedHostId) resolvedHostId = hid
        }
      }
    }

    if (dispatchToHost && resolvedHostId && this.hosts.has(resolvedHostId)) {
      this.queueCommand(resolvedHostId, {
        type: 'pin_session',
        agentId: cleanId,
        pinned: isPinned,
        ...(cleanOwner ? { ownerMemberId: cleanOwner, memberSlug: cleanSlug || cleanOwner } : {}),
      })
    } else {
      void this.persist()
      this.emitStateChange('session_pinned')
    }
    return { ok: true, sessionId: cleanId, hostId: resolvedHostId, pinState: pinEntry }
  },

  getSessionSyncPolicy() {
    return normalizeSessionSyncPolicy(this.sessionSyncPolicy)
  },

  setSessionSyncPolicy(patch = {}, { reset = false } = {}) {
    const now = this.now()
    const base = reset ? DEFAULT_SESSION_SYNC_POLICY : (this.sessionSyncPolicy || DEFAULT_SESSION_SYNC_POLICY)
    const rawPatch = reset ? {} : (patch && typeof patch === 'object' ? patch : {})
    const mergedHarnessLimits = {
      ...(base.harnessLimits || DEFAULT_SESSION_SYNC_POLICY.harnessLimits),
      ...(rawPatch.harnessLimits && typeof rawPatch.harnessLimits === 'object' ? rawPatch.harnessLimits : {}),
    }
    const nextPolicy = normalizeSessionSyncPolicy(
      {
        ...rawPatch,
        harnessLimits: mergedHarnessLimits,
        updatedAt: now,
      },
      base,
    )
    this.sessionSyncPolicy = nextPolicy

    const notifiedHosts = []
    for (const host of this.hosts.values()) {
      if (!host?.hostId || host.trust?.status === 'revoked') continue
      if (!this.isOnline(host, now)) continue
      host.commands = (host.commands ?? []).filter(c => c && c.type !== 'set_session_sync_policy')
      const cmd = {
        id: `cmd-${now.toString(36)}-${randomBytes(3).toString('hex')}`,
        type: 'set_session_sync_policy',
        sessionSyncPolicy: nextPolicy,
        createdAt: now,
        expiresAt: now + 90_000,
      }
      host.commands.push(cmd)
      notifiedHosts.push(host.hostId)
      this.emitHostCommand(host.hostId, host.commands.length)
    }

    void this.persist()
    this.emitStateChange('session_sync_policy_updated')
    return {
      ok: true,
      sessionSyncPolicy: nextPolicy,
      notifiedHosts,
    }
  },

  handleHeartbeat(payload = {}) {
    const hostId = String(payload.hostId ?? '').trim()
    if (!hostId) throw new Error('hostId is required')
    const hostName = String(payload.hostName || hostId).trim()
    const now = this.now()

    let record = this.hosts.get(hostId)
    if (record?.trust?.status === 'revoked') {
      return {
        ok: false,
        code: 'DEVICE_REVOKED',
        error: `设备 ${hostId} 已被吊销访问权限`,
      }
    }
    if (record?.trust?.status === 'pending_approval') {
      record.lastSeen = now
      return {
        ok: true,
        pendingApproval: true,
        hostId,
        activeHostId: this.activeHostId,
        isActive: false,
        commands: [],
        serverTime: now,
        message: '该电脑正在等待手机管理员审批放行',
      }
    }

    const incomingIdentity = payload.identity && typeof payload.identity === 'object' ? payload.identity : null
    if (record?.trust?.status === 'pinned' && record.trust.pinnedPublicKey) {
      if (incomingIdentity?.publicKey && record.trust.pinnedPublicKey !== incomingIdentity.publicKey) {
        return {
          ok: false,
          code: 'PEER_IDENTITY_MISMATCH',
          error: `设备 ${hostId} 公钥指纹异常变更，已拒绝同步（防伪造保护）`,
        }
      }
      if (!incomingIdentity?.publicKey && (this.deviceApprovalEnabled || payload._strictIdentityCheck)) {
        return {
          ok: false,
          code: 'PEER_IDENTITY_MISMATCH',
          error: `设备 ${hostId} 缺少已钉扎的设备公钥身份，已拒绝同步`,
        }
      }
    }

    const incomingSync = payload.syncMeta && typeof payload.syncMeta === 'object' ? payload.syncMeta : null
    let isStaleSnapshot = false
    if (incomingSync && record?.syncMeta) {
      const prevSync = record.syncMeta
      if (incomingSync.bootId && prevSync.bootId && incomingSync.bootId === prevSync.bootId) {
        if (Number(incomingSync.seq) > 0 && Number(prevSync.seq) > 0 && Number(incomingSync.seq) < Number(prevSync.seq)) {
          isStaleSnapshot = true
        }
      } else if (incomingSync.bootId && prevSync.bootId && incomingSync.bootId !== prevSync.bootId) {
        if (
          Number(incomingSync.bootEpochMs) > 0 &&
          Number(prevSync.bootEpochMs) > 0 &&
          Number(incomingSync.bootEpochMs) < Number(prevSync.bootEpochMs)
        ) {
          isStaleSnapshot = true
        }
      }
    }

    let deltaApplied = false
    if (!record) {
      const trust = incomingIdentity?.publicKey
        ? {
          status: 'pinned',
          pinnedPublicKey: incomingIdentity.publicKey,
          pinnedFingerprint: incomingIdentity.fingerprint || '',
          pinnedAt: now,
        }
        : { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' }
      record = {
        hostId,
        hostName,
        platform: payload.platform || '',
        arch: payload.arch || '',
        identity: incomingIdentity,
        syncMeta: incomingSync
          ? {
            bootId: String(incomingSync.bootId || ''),
            bootEpochMs: Number(incomingSync.bootEpochMs) || now,
            seq: Number(incomingSync.seq) || 0,
            capturedAt: Number(incomingSync.capturedAt) || now,
          }
          : null,
        trust,
        lastSeen: now,
        ...(payload.presentedHostToken && this.verifySignedHostToken(hostId, payload.presentedHostToken)
          ? {
            hostToken: payload.presentedHostToken,
            hostTokenCreatedAt: now,
            hostTokenPreview: `${payload.presentedHostToken.slice(0, 8)}...${payload.presentedHostToken.slice(-4)}`,
          }
          : {}),
        dshStats: payload.dshStats ?? {},
        bridgeState: payload.bridgeState ?? { tasks: [], approvals: [], workspaces: [] },
        ...(payload.bridgeState && payload.bridgeStateSig
          ? { _lastBridgeStateSig: String(payload.bridgeStateSig) }
          : {}),
        commands: [],
        recentResults: [],
      }
      this.hosts.set(hostId, record)
      persistHeartbeatTasksToTranscriptStore(this.transcriptStore, hostId, payload.bridgeState?.tasks, now)
    } else {
      record.hostName = hostName
      record.platform = payload.platform || record.platform
      record.arch = payload.arch || record.arch
      record.lastSeen = now
      if (incomingIdentity) {
        record.identity = incomingIdentity
        if (!record.trust || record.trust.status === 'unpinned') {
          record.trust = {
            status: 'pinned',
            pinnedPublicKey: incomingIdentity.publicKey || '',
            pinnedFingerprint: incomingIdentity.fingerprint || '',
            pinnedAt: now,
          }
        }
      }
      if (!isStaleSnapshot) {
        if (incomingSync) {
          record.syncMeta = {
            bootId: String(incomingSync.bootId || ''),
            bootEpochMs: Number(incomingSync.bootEpochMs) || now,
            seq: Number(incomingSync.seq) || 0,
            capturedAt: Number(incomingSync.capturedAt) || now,
          }
        }
        if (payload.dshStats) record.dshStats = payload.dshStats
        if (payload.bridgeState) {
          const prevPolicy = record.bridgeState?.permissionPolicy
          const nextPolicy = payload.bridgeState?.permissionPolicy
          if (
            prevPolicy
            && typeof prevPolicy === 'object'
            && Number(prevPolicy.updatedAt || 0) > Number(nextPolicy?.updatedAt || 0)
          ) {
            payload.bridgeState.permissionPolicy = prevPolicy
          }
          record.bridgeState = payload.bridgeState
          if (payload.bridgeStateSig) {
            record._lastBridgeStateSig = String(payload.bridgeStateSig)
          }
          persistHeartbeatTasksToTranscriptStore(this.transcriptStore, hostId, payload.bridgeState?.tasks, now)
        } else if (payload.deltaHeartbeat && payload.bridgeStateDelta && record.bridgeState) {
          const delta = payload.bridgeStateDelta
          const baseSigMatches = Boolean(
            record._lastBridgeStateSig
            && delta.baseSig
            && record._lastBridgeStateSig === String(delta.baseSig)
            && Array.isArray(delta.taskOrder),
          )
          if (baseSigMatches) {
            const existingById = new Map()
            for (const t of record.bridgeState.tasks || []) {
              if (t?.id) existingById.set(t.id, t)
            }
            if (Array.isArray(delta.removedTaskIds)) {
              for (const rid of delta.removedTaskIds) {
                existingById.delete(String(rid || ''))
              }
            }
            const upsertedList = Array.isArray(delta.upsertedTasks) ? delta.upsertedTasks : []
            for (const ut of upsertedList) {
              if (ut?.id) existingById.set(ut.id, ut)
            }
            const nextTasks = []
            let missingOrderId = false
            for (const tid of delta.taskOrder) {
              const found = existingById.get(tid)
              if (!found) {
                missingOrderId = true
                break
              }
              nextTasks.push(found)
            }
            if (!missingOrderId) {
              const nextBridgeState = {
                ...record.bridgeState,
                tasks: nextTasks,
                taskCount: typeof delta.taskCount === 'number' && Number.isFinite(delta.taskCount)
                  ? delta.taskCount
                  : nextTasks.length,
              }
              if (Array.isArray(delta.approvals)) nextBridgeState.approvals = delta.approvals
              if (delta.turbo !== undefined) nextBridgeState.turbo = delta.turbo
              if (delta.systemTelemetry !== undefined) nextBridgeState.systemTelemetry = delta.systemTelemetry
              if (delta.meta && typeof delta.meta === 'object') {
                const prevPolicy = record.bridgeState?.permissionPolicy
                const nextPolicy = delta.meta.permissionPolicy
                Object.assign(nextBridgeState, delta.meta)
                if (
                  prevPolicy
                  && typeof prevPolicy === 'object'
                  && nextPolicy !== undefined
                  && Number(prevPolicy.updatedAt || 0) > Number(nextPolicy?.updatedAt || 0)
                ) {
                  nextBridgeState.permissionPolicy = prevPolicy
                }
              }
              record.bridgeState = nextBridgeState
              const nextSig = String(delta.nextSig || payload.bridgeStateSig || '')
              if (nextSig) record._lastBridgeStateSig = nextSig
              deltaApplied = true
              persistHeartbeatTasksToTranscriptStore(this.transcriptStore, hostId, upsertedList, now)
            }
          }
        } else if (payload.liteHeartbeat && record.bridgeState && payload.systemTelemetry) {
          record.bridgeState.systemTelemetry = payload.systemTelemetry
        }
      }
    }

    const existingTasksCount = Array.isArray(record?.bridgeState?.tasks) ? record.bridgeState.tasks.length : 0
    const expectedTasksCount = Number(payload.expectedTaskCount) || 0
    const needFullSync = Boolean(
      (
        payload.liteHeartbeat
        && (
          !record?._lastBridgeStateSig
          || (payload.bridgeStateSig && record._lastBridgeStateSig !== String(payload.bridgeStateSig))
          || (expectedTasksCount > 0 && existingTasksCount === 0)
        )
      )
      || (payload.deltaHeartbeat && !deltaApplied && !isStaleSnapshot),
    )

    if (!this.activeHostId) {
      this.activeHostId = hostId
    } else {
      const currentActive = this.hosts.get(this.activeHostId)
      if (!currentActive || currentActive.trust?.status === 'revoked') {
        this.activeHostId = hostId
      }
    }

    const ackedIdSet = new Set()
    if (Array.isArray(payload.ackedCommandIds)) {
      for (const aid of payload.ackedCommandIds) {
        const cleanAck = String(aid || '').trim()
        if (cleanAck) ackedIdSet.add(cleanAck)
      }
    }
    if (Array.isArray(payload.commandResults) && payload.commandResults.length > 0) {
      for (const res of payload.commandResults) {
        if (res?.id) ackedIdSet.add(String(res.id).trim())
        const alreadyRecorded = Boolean(res?.id && this.commandResultsById.has(res.id))
        if (!alreadyRecorded) {
          this.totalCommandsExecuted += 1
        }
        const cmdOwnerMeta = res?.id ? this.commandOwnersById?.get(String(res.id)) : null
        const resolvedOwnerMemberId = String(res?.ownerMemberId || cmdOwnerMeta?.ownerMemberId || '').trim()
        if (resolvedOwnerMemberId && res && typeof res === 'object') {
          res.ownerMemberId = resolvedOwnerMemberId
        }
        this.onCommandResult(hostId, res)
        const lightResForById =
          res && (res.dataBase64 || (typeof res.content === 'string' && res.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS))
            ? (({ dataBase64, content, ...rest }) => ({ ...rest, hasBlob: true }))(res)
            : res
        const stripTransientPluginSecrets = obj => {
          if (!obj || typeof obj !== 'object') return obj
          if (!('previewToken' in obj) && !('confirmCode' in obj)) return obj
          const { previewToken: _pt, confirmCode: _cc, ...clean } = obj
          return clean
        }
        const lightResForState = stripTransientPluginSecrets(
          lightResForById && Array.isArray(lightResForById.transcript)
            ? (({ transcript, ...rest }) => ({ ...rest, transcriptCount: transcript.length }))(lightResForById)
            : lightResForById,
        )
        const existingIdx = res?.id
          ? record.recentResults.findIndex(item => item && item.id === res.id)
          : -1
        if (existingIdx >= 0) {
          record.recentResults[existingIdx] = lightResForState
        } else {
          record.recentResults.push(lightResForState)
        }
        if (res?.id) {
          // Strip oversized transcripts after 120 entries / store with timestamp for janitor TTL expiry
          const storedCmdResult = { hostId, ...lightResForById, _cachedAt: now }
          this.commandResultsById.set(res.id, storedCmdResult)
          this.notifyCommandResultWaiters?.(res.id, storedCmdResult)
          while (this.commandResultsById.size > 120) {
            const oldest = this.commandResultsById.keys().next().value
            if (!oldest) break
            this.commandResultsById.delete(oldest)
          }
        }
      }
      if (record.recentResults.length > 25) {
        record.recentResults.splice(0, record.recentResults.length - 25)
      }
    }
    let ackedAnyCommand = false
    if (ackedIdSet.size > 0 && Array.isArray(record.commands) && record.commands.length > 0) {
      const beforeLen = record.commands.length
      record.commands = record.commands.filter(c => !(c?.id && ackedIdSet.has(c.id)))
      ackedAnyCommand = record.commands.length !== beforeLen
    }

    let urgentStateTransition = false
    const effectiveBridgeState = payload.bridgeState || (deltaApplied ? record.bridgeState : null)
    if (effectiveBridgeState && !isStaleSnapshot) {
      // Apply member purge / transfer barriers BEFORE updating sessionOwners or push triggers
      // so stale in-flight or post-reconnect heartbeats can never resurrect purged orphans or reclaim transferred chats.
      const pendingPurgeIds = new Set(this.purgedMemberIds || [])
      const pendingTransferIds = new Set(Array.isArray(record.pendingTransferMemberIds) ? record.pendingTransferMemberIds : [])
      for (const cmd of [...(record.commands || []), ...(record.inflightCommands || [])]) {
        const mid = String(cmd?.memberId || '').trim()
        if (!mid) continue
        if (cmd.type === 'member_purge') pendingPurgeIds.add(mid)
        else if (cmd.type === 'member_transfer_to_admin') pendingTransferIds.add(mid)
      }
      if (Array.isArray(effectiveBridgeState.tasks)) {
        const nextTasks = []
        for (const t of effectiveBridgeState.tasks) {
          if (!t) continue
          const owner = String(t.ownerMemberId || '').trim()
          if (owner && pendingPurgeIds.has(owner)) {
            continue
          }
          if (owner && pendingTransferIds.has(owner)) {
            if (String(t.id || '').startsWith(`m_${owner}__`)) continue
            delete t.ownerMemberId
            delete t.memberWorkspaceRoot
          }
          nextTasks.push(t)
        }
        effectiveBridgeState.tasks = nextTasks
      }
      if (Array.isArray(effectiveBridgeState.approvals)) {
        const nextApps = []
        for (const a of effectiveBridgeState.approvals) {
          if (!a) continue
          const owner = String(a.ownerMemberId || '').trim()
          if (owner && pendingPurgeIds.has(owner)) {
            continue
          }
          if (owner && pendingTransferIds.has(owner)) {
            if (String(a.agentId || '').startsWith(`m_${owner}__`)) continue
            delete a.ownerMemberId
          }
          nextApps.push(a)
        }
        effectiveBridgeState.approvals = nextApps
      }
    }
    if ((effectiveBridgeState || Array.isArray(payload.liveApprovalCodes)) && !isStaleSnapshot) {
      const rawCodes = effectiveBridgeState
        ? (Array.isArray(effectiveBridgeState.approvals) ? effectiveBridgeState.approvals.map(a => a?.code) : [])
        : payload.liveApprovalCodes
      const liveCodes = new Set(
        (rawCodes || []).map(c => String(c || '').trim().toUpperCase()).filter(Boolean),
      )
      const prefix = `${hostId}:`
      for (const [k, entry] of this.approvalLedger.entries()) {
        if (!k.startsWith(prefix)) continue
        if (entry.status === 'settling' && entry.pulledByHost && !liveCodes.has(entry.code)) {
          entry.status = 'settled'
          entry.settledAt = now
          entry.expiresAt = now + APPROVAL_SETTLED_COOL_MS
        }
      }
      if (effectiveBridgeState) {
        const hostSupportsIsolation = effectiveBridgeState.supportsMemberIsolation === true
        if (Array.isArray(effectiveBridgeState.tasks)) {
          for (const t of effectiveBridgeState.tasks) {
            if (!t?.id) continue
            const owner = String(t.ownerMemberId || '').trim()
            if (owner) {
              this.setSessionOwner?.(hostId, t.id, owner)
            } else if (hostSupportsIsolation && this.sessionOwners?.has(`${hostId}:${t.id}`)) {
              // Host is authoritative for desktop session ownership; clear stale owner after transfer-to-admin
              this.setSessionOwner?.(hostId, t.id, '')
            }
          }
        }
        urgentStateTransition = Boolean(this.detectAndTriggerWebPush(hostId, hostName, effectiveBridgeState))
      }
    }
    if (
      Array.isArray(record.pendingTransferMemberIds)
      && record.pendingTransferMemberIds.length > 0
      && Array.isArray(payload.commandResults)
      && payload.commandResults.length > 0
    ) {
      const doneTransfers = new Set()
      for (const res of payload.commandResults) {
        if (res?.ok && res.type === 'member_transfer_to_admin' && res.memberId) {
          doneTransfers.add(String(res.memberId).trim())
        }
      }
      if (doneTransfers.size > 0) {
        record.pendingTransferMemberIds = record.pendingTransferMemberIds.filter(id => !doneTransfers.has(id))
      }
    }

    if (Array.isArray(payload.prewarmedFiles) && payload.prewarmedFiles.length > 0 && !isStaleSnapshot) {
      for (const item of payload.prewarmedFiles) {
        if (!item?.relPath || typeof item.content !== 'string') continue
        if (Buffer.byteLength(item.content, 'utf8') > 256 * 1024) continue
        this.storeFsHotCache(hostId, item.relPath, {
          ok: true,
          kind: item.kind || 'text',
          mime: item.mime || 'text/markdown; charset=utf-8',
          name: item.name || String(item.relPath).split('/').filter(Boolean).pop() || 'file.md',
          ext: item.ext || '.md',
          relPath: item.relPath,
          size: Number(item.size) || Buffer.byteLength(item.content, 'utf8'),
          mtimeMs: Number(item.mtimeMs) || now,
          etag: item.etag || '',
          content: item.content,
        }, 10 * 60_000, String(item.ownerMemberId || '').trim())
      }
    }

    const skipCommandPull = Boolean(payload.skipCommandPull)
    const supportsCommandAck = Boolean(payload.supportsCommandAck)
    if (supportsCommandAck) record.supportsCommandAck = true
    if (payload.supportsFileAttachments !== undefined) {
      record.supportsFileAttachments = Boolean(payload.supportsFileAttachments)
    }
    const afterHeartbeatError = Boolean(payload.afterHeartbeatError)
    const hasCommandActivity = (Array.isArray(payload.commandResults) && payload.commandResults.length > 0)
      || ackedAnyCommand
      || (!skipCommandPull && record.commands.length > 0)
    this.pruneExpiredCommands(record, now)
    if (Array.isArray(payload.commandResults) && payload.commandResults.length > 0 && Array.isArray(record.inflightCommands)) {
      const failedIds = new Set(
        payload.commandResults.filter(r => r && r.id && r.ok === false).map(r => r.id),
      )
      if (failedIds.size > 0) {
        record.inflightCommands = record.inflightCommands.filter(ic => !failedIds.has(ic.id))
      }
    }
    this.pruneInflightCommands(record, now)
    let commands = []
    if (!isStaleSnapshot && !skipCommandPull) {
      if (supportsCommandAck) {
        const curBootId = String(incomingSync?.bootId || '')
        for (const cmd of record.commands) {
          if (!cmd) continue
          const neverDelivered = !cmd.deliveredAt
          const bootChanged = Boolean(curBootId && cmd.deliveredBootId && cmd.deliveredBootId !== curBootId)
          const hasLargeAttachments = Array.isArray(cmd.attachments) && cmd.attachments.length > 0
          const deliveryStaleMs = hasLargeAttachments ? 45_000 : 6_000
          const deliveryStale = Boolean(cmd.deliveredAt && now - cmd.deliveredAt >= deliveryStaleMs)
          if (neverDelivered || afterHeartbeatError || bootChanged || deliveryStale) {
            cmd.deliveredAt = now
            cmd.deliveredBootId = curBootId
            cmd.deliveryCount = (Number(cmd.deliveryCount) || 0) + 1
            commands.push(cmd)
          }
        }
      } else {
        commands = record.commands.splice(0)
      }
    }
    const fsRequests = (isStaleSnapshot || skipCommandPull) ? [] : this.drainPendingFsRequests(hostId)
    for (const cmd of commands) {
      if ((cmd?.type === 'prompt' || cmd?.type === 'steer') && cmd.agentId) {
        record.inflightCommands = record.inflightCommands ?? []
        const existingInflight = cmd.id ? record.inflightCommands.find(ic => ic && ic.id === cmd.id) : null
        if (existingInflight) {
          existingInflight.pulledAt = now
        } else {
          const curTask = (record.bridgeState?.tasks || []).find(t => t && t.id === cmd.agentId)
          const curTr = Array.isArray(curTask?.transcript) ? curTask.transcript : []
          const cmdText = String(cmd.text || cmd.prompt || '').trim()
          const baselineSameCount = curTr.filter(m => {
            const mText = String(m?.text || '').trim()
            return m && m.role === 'user' && cmdText && (mText === cmdText || mText.startsWith(`${cmdText}\n`))
          }).length
          const baselineTotalCount = Math.max(Number(curTask?.messageCount) || 0, curTr.length)
          record.inflightCommands.push({
            id: cmd.id,
            type: cmd.type,
            agentId: cmd.agentId,
            ...(cmd.ownerMemberId ? { ownerMemberId: String(cmd.ownerMemberId) } : {}),
            text: cmdText,
            createdAt: cmd.createdAt || now,
            pulledAt: now,
            baselineSameCount,
            baselineTotalCount,
          })
          if (record.inflightCommands.length > 15) {
            record.inflightCommands.splice(0, record.inflightCommands.length - 15)
          }
        }
      }
      if (cmd?.type === 'approve' || cmd?.type === 'deny' || cmd?.type === 'approval') {
        const code = String(cmd.code || '').trim().toUpperCase()
        const entry = code ? this.approvalLedger.get(`${hostId}:${code}`) : null
        if (entry) {
          entry.pulledByHost = true
          entry.pulledAt = now
        }
      }
    }
    let pinStateChangedByHarness = false
    if (Array.isArray(record.bridgeState?.tasks)) {
      for (const t of record.bridgeState.tasks) {
        if (!t || !t.id || typeof t.pinned !== 'boolean') continue
        const obsKey = `${hostId}:${t.id}`
        const prevObs = this.lastObservedHarnessPin.get(obsKey)
        const curPin = this.sessionPinState.get(t.id)
        const dispatchedNow = commands.some(c => c?.type === 'pin_session' && c?.agentId === t.id)
        const stillQueued = Array.isArray(record.commands) && record.commands.some(c => c?.type === 'pin_session' && c?.agentId === t.id)
        if (dispatchedNow && curPin) {
          curPin.dispatchedAt = now
          curPin.converged = false
        }
        if (curPin && curPin.source === 'client' && !dispatchedNow && !stillQueued && t.pinned === Boolean(curPin.pinned)) {
          curPin.converged = true
        }
        const lastClientAnchor = curPin ? Math.max(Number(curPin.at) || 0, Number(curPin.dispatchedAt) || 0) : 0
        const awaitingHostPinSync =
          curPin &&
          curPin.source === 'client' &&
          !curPin.converged &&
          (dispatchedNow || stillQueued || now - lastClientAnchor < 8_000)
        if (awaitingHostPinSync) {
          t.pinned = Boolean(curPin.pinned)
          continue
        }
        // Guard against transient Connect-RPC timeouts on Antigravity IDE (where `hasLiveSummary === false`
        // and the session has no local `.pbtxt` file, temporarily reporting `pinned: false`):
        // never let a low-confidence fallback heartbeat wipe out an active pinned session.
        const isLowConfidenceAgyPinDrop = isLowConfidencePinDrop(t, curPin)
        if (isLowConfidenceAgyPinDrop) {
          t.pinned = true
          continue
        }
        this.lastObservedHarnessPin.set(obsKey, t.pinned)
        if ((prevObs !== undefined && prevObs !== t.pinned) || (!curPin && t.pinned === true) || (curPin && curPin.pinned !== t.pinned && curPin.source === 'harness')) {
          this.sessionPinState.set(t.id, {
            pinned: t.pinned,
            at: now,
            source: 'harness',
          })
          while (this.sessionPinState.size > 600) {
            const oldestPin = this.sessionPinState.keys().next().value
            if (!oldestPin) break
            this.sessionPinState.delete(oldestPin)
          }
          pinStateChangedByHarness = true
        } else if (curPin && prevObs === undefined && curPin.pinned !== t.pinned) {
          // On initial host boot, if Hub already holds an explicit user pin decision that hasn't reached the host yet,
          // preserve it and queue a background sync to the host (strictly preserving member scope when owned by a member!).
          t.pinned = Boolean(curPin.pinned)
          const pinOwnerMemberId = String(t.ownerMemberId || this.getSessionOwner?.(hostId, t.id) || '').trim()
          const canQueuePinSync = !pinOwnerMemberId || Boolean(record?.bridgeState?.supportsMemberIsolation)
          record.commands = record.commands ?? []
          if (canQueuePinSync && !record.commands.some(c => c?.type === 'pin_session' && c?.agentId === t.id)) {
            const ownerMember = pinOwnerMemberId ? this.getMember?.(pinOwnerMemberId) : null
            record.commands.push({
              id: `cmd-pinsync-${randomBytes(3).toString('hex')}`,
              type: 'pin_session',
              agentId: t.id,
              pinned: Boolean(curPin.pinned),
              ...(pinOwnerMemberId
                ? {
                    ownerMemberId: pinOwnerMemberId,
                    memberSlug: ownerMember?.workspaceFolderName || pinOwnerMemberId,
                  }
                : {}),
              createdAt: now,
            })
          }
        } else if (curPin && curPin.source === 'client' && !curPin.converged && curPin.pinned !== t.pinned) {
          // Keep task payload aligned with authoritative client pin state even if host couldn't persist natively
          t.pinned = Boolean(curPin.pinned)
        }
      }
      while (this.lastObservedHarnessPin.size > 1200) {
        this.lastObservedHarnessPin.delete(this.lastObservedHarnessPin.keys().next().value)
      }
    }
    const prevLivenessSig = this.lastHostLivenessSig.get(hostId)
    const nextLivenessSig = this.getHostLivenessSig(record, now)
    const livenessChanged = prevLivenessSig !== undefined && prevLivenessSig !== nextLivenessSig
    this.lastHostLivenessSig.set(hostId, nextLivenessSig)
    const reconciledForApprovalSig = this.reconcileBridgeStateApprovals(hostId, record?.bridgeState ?? {}, now)
    const nextApprovalCodesSig = Array.isArray(reconciledForApprovalSig?.approvals)
      ? reconciledForApprovalSig.approvals
        .map(a => {
          const optSig = Array.isArray(a?.options)
            ? a.options.map(o => `${o?.index || ''}:${String(o?.label || '').length}:${o?.isSyntheticAlways ? 1 : 0}`).join(',')
            : ''
          const qSig = Array.isArray(a?.questions)
            ? a.questions
              .map(q => {
                const qOpts = Array.isArray(q?.options)
                  ? q.options.map(o => `${String(typeof o === 'string' ? o : (o?.label || '')).length}:${String(o?.description || '').length}`).join('.')
                  : ''
                return `${q?.id || ''}:${String(q?.question || '').length}:${q?.multiSelect ? 1 : 0}:${String(q?.detail || '').length}:${qOpts}`
              })
              .join(',')
            : ''
          return `${String(a?.code || '').trim().toUpperCase()}:${a?.kind || ''}:${String(a?.promptTitle || '').length}:${String(a?.commandLine || '').length}:${optSig}:${qSig}:${a?.settling ? 1 : 0}:${a?.lastError ? 1 : 0}`
        })
        .filter(Boolean)
        .sort()
        .join('|')
      : ''
    const prevApprovalCodesSig = record._lastApprovalCodesSig
    const approvalsChanged = Boolean(
      !isStaleSnapshot
      && (
        (prevApprovalCodesSig !== undefined && prevApprovalCodesSig !== nextApprovalCodesSig)
        || (prevApprovalCodesSig === undefined && nextApprovalCodesSig !== '')
      ),
    )
    record._lastApprovalCodesSig = nextApprovalCodesSig
    const nextFingerprint = this.computeHostFingerprint(record)
    const urgentPersist =
      urgentStateTransition ||
      approvalsChanged ||
      pinStateChangedByHarness ||
      livenessChanged
    const stateChanged = urgentPersist || hasCommandActivity || nextFingerprint !== record._lastFingerprint
    if (stateChanged || now - (record._lastBroadcastAt || 0) >= 60_000) {
      record._lastFingerprint = nextFingerprint
      record._lastBroadcastAt = now
      if (urgentPersist) {
        void this.persist()
      } else if (stateChanged) {
        // Routine streaming / progress heartbeat: debounce disk flush so multi-host traffic
        // coalesces into one compact atomic write instead of thrashing e2-micro CPU.
        this.schedulePersist()
      }
      const sseEventType = approvalsChanged
        ? 'approval_urgent'
        : urgentStateTransition
          ? 'task_concluded'
          : 'heartbeat'
      this.emitStateChange(sseEventType)
    }

    try {
      this.nativeRelay?.handleHostHeartbeat?.(hostId, record)
    } catch {
      // ignore relay heartbeat hook error
    }

    return {
      ok: true,
      supportsDeltaHeartbeat: true,
      staleSnapshotIgnored: isStaleSnapshot,
      ...(needFullSync ? { needFullSync: true } : {}),
      activeHostId: this.activeHostId,
      shouldConnectFeishu: this.activeHostId === hostId,
      sessionSyncPolicy: this.getSessionSyncPolicy(),
      assignedMembers: this.getAssignedMembersForHost ? this.getAssignedMembersForHost(hostId) : [],
      commands,
      ...(fsRequests.length > 0 ? { fsRequests } : {}),
      hostsSummary: this.getHostsSummary(),
    }
  },
}
