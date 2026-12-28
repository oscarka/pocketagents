import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { generateOrLoadVapidKeys, isAllowedWebPushEndpointUrl } from '../web-push.js'
import { normalizeSessionSyncPolicy } from '../shared/session-policy.js'
import {
  APPROVAL_SETTLING_TTL_MS,
  FILE_PREVIEW_BLOB_TTL_MS,
  INLINE_TEXT_PREVIEW_MAX_CHARS,
} from './constants.js'

export const persistenceAndFileMethods = {
  async init() {
    if (!this.stateFile) return
    try {
      const text = await readFile(this.stateFile, 'utf8')
      const data = JSON.parse(text)
      if (typeof data.activeHostId === 'string') this.activeHostId = data.activeHostId
      if (typeof data.mediaSeed === 'string' && /^[0-9a-f]{64}$/i.test(data.mediaSeed)) {
        this.mediaSeed = data.mediaSeed.toLowerCase()
      }
      if (data.vapidKeys?.publicKey && data.vapidKeys?.privateJwk) {
        this.vapidKeys = generateOrLoadVapidKeys(data.vapidKeys)
      }
      if (Array.isArray(data.pushSubscriptions)) {
        for (const sub of data.pushSubscriptions) {
          if (sub?.endpoint && sub?.keys?.p256dh && sub?.keys?.auth && isAllowedWebPushEndpointUrl(sub.endpoint)) {
            this.pushSubscriptions.set(sub.endpoint, sub)
          }
        }
      }
      if (Array.isArray(data.apnsDevices)) {
        for (const dev of data.apnsDevices) {
          if (dev?.deviceToken && typeof dev.deviceToken === 'string') {
            this.apnsDevices.set(dev.deviceToken, dev)
          }
        }
      }
      if (Array.isArray(data.hosts)) {
        for (const h of data.hosts) {
          if (h?.hostId) {
            const { _lastBridgeStateSig: _dropDiskSig, ...cleanHost } = h
            this.hosts.set(h.hostId, {
              ...cleanHost,
              trust: h.trust ?? { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' },
              commands: h.commands ?? [],
              recentResults: h.recentResults ?? [],
            })
          }
        }
      }
      const now = this.now()
      if (Array.isArray(data.approvalLedger)) {
        for (const item of data.approvalLedger) {
          const [key, entry] = Array.isArray(item)
            ? item
            : [item?.hostId && item?.code ? `${item.hostId}:${item.code}` : '', item]
          if (key && entry && typeof entry === 'object' && (!entry.expiresAt || now <= entry.expiresAt)) {
            this.approvalLedger.set(String(key), entry)
          }
        }
      }
      // Reconstruct any missing settling approval ledger entries from persisted pending commands
      for (const h of this.hosts.values()) {
        for (const cmd of h.commands ?? []) {
          const cmdType = String(cmd?.type || '').trim()
          if (cmdType === 'approve' || cmdType === 'deny' || cmdType === 'approval') {
            const code = String(cmd.code || '').trim().toUpperCase()
            if (!code) continue
            const key = `${h.hostId}:${code}`
            if (!this.approvalLedger.has(key)) {
              const decision = cmdType === 'approval' ? (cmd.allow !== false ? 'approve' : 'deny') : cmdType
              this.approvalLedger.set(key, {
                actionId: cmd.id,
                hostId: h.hostId,
                agentId: String(cmd.agentId || ''),
                code,
                decision,
                optionIndex: Number(cmd.optionIndex) || 1,
                status: 'settling',
                pulledByHost: false,
                requestedAt: cmd.createdAt || now,
                expiresAt: cmd.expiresAt || (cmd.createdAt || now) + APPROVAL_SETTLING_TTL_MS,
                error: '',
              })
            }
          }
        }
      }
      if (Array.isArray(data.snapshots)) {
        for (const s of data.snapshots) {
          if (s?.id) this.snapshots.set(s.id, s)
        }
      }
      if (Array.isArray(data.shares)) {
        for (const sh of data.shares) {
          if (sh?.id) this.shares.set(sh.id, sh)
        }
      }
      if (data.sessionReadState && typeof data.sessionReadState === 'object') {
        for (const [k, v] of Object.entries(data.sessionReadState)) {
          if (k && v && typeof v === 'object') {
            this.sessionReadState.set(String(k), {
              unread: Boolean(v.unread),
              sig: String(v.sig || ''),
              at: Number(v.at) || 0,
            })
          }
        }
      }
      if (data.sessionPinState && typeof data.sessionPinState === 'object') {
        for (const [k, v] of Object.entries(data.sessionPinState)) {
          if (k && v && typeof v === 'object') {
            this.sessionPinState.set(String(k), {
              pinned: Boolean(v.pinned),
              at: Number(v.at) || 0,
              source: String(v.source || 'client'),
            })
          }
        }
      }
      if (data.sessionSyncPolicy && typeof data.sessionSyncPolicy === 'object') {
        this.sessionSyncPolicy = normalizeSessionSyncPolicy(data.sessionSyncPolicy)
      }
      if (Array.isArray(data.securityEvents)) {
        this.securityEvents = data.securityEvents
          .filter(e => e && typeof e === 'object' && e.at)
          .slice(-100)
      }
      if (process.env.HUB_RESET_TRUSTED_DEVICES !== '1') {
        if (typeof data.deviceApprovalEnabled === 'boolean') {
          this.deviceApprovalEnabled = data.deviceApprovalEnabled
        }
        if (Array.isArray(data.trustedDevices)) {
          for (const d of data.trustedDevices) {
            if (d?.id && d?.token) {
              const scope =
                d.scope === 'member' && d.memberId
                  ? 'member'
                  : d.scope === 'device'
                    ? 'device'
                    : 'admin'
              this.trustedDevices.set(String(d.id), {
                id: String(d.id),
                name: String(d.name || '已信任设备').slice(0, 80),
                userAgent: String(d.userAgent || '').slice(0, 180),
                ip: String(d.ip || '').slice(0, 64),
                scope,
                ...(scope === 'member' ? { memberId: String(d.memberId) } : {}),
                token: String(d.token),
                tokenPreview: String(d.tokenPreview || `${String(d.token).slice(0, 8)}...${String(d.token).slice(-4)}`),
                approvedAt: Number(d.approvedAt) || now,
                lastSeen: Number(d.lastSeen) || now,
              })
            }
          }
        }
        const adminDevCount = [...this.trustedDevices.values()].filter(d => d?.scope !== 'device' && d?.scope !== 'member').length
        if (this.deviceApprovalEnabled && adminDevCount === 0) {
          this.deviceApprovalEnabled = false
        }
      }
      if (Array.isArray(data.members)) {
        for (const m of data.members) {
          if (m?.id && m?.accessPassword) {
            this.members.set(String(m.id), {
              id: String(m.id),
              name: String(m.name || '共享成员').slice(0, 40),
              enabled: m.enabled !== false && !(Number(m.archivedAt) > 0),
              archivedAt: Number(m.archivedAt) || 0,
              transferredToAdminAt: Number(m.transferredToAdminAt) || 0,
              accessPassword: String(m.accessPassword),
              passwordUpdatedAt: Number(m.passwordUpdatedAt) || Number(m.createdAt) || now,
              devicesRevokedAt: Number(m.devicesRevokedAt) || 0,
              allowedHostIds: Array.isArray(m.allowedHostIds) ? m.allowedHostIds.map(x => String(x)).filter(Boolean) : [],
              allowedHarnesses: Array.isArray(m.allowedHarnesses) && m.allowedHarnesses.length > 0
                ? m.allowedHarnesses
                  .map(x => String(x).trim().toLowerCase())
                  .map(x => (x === 'antigravity' || x === 'agy' || x === 'ide' ? 'antigravity-ide' : x === 'codebuddy' ? 'workbuddy' : x))
                  .filter(x => ['dsh', 'claude', 'codex', 'antigravity-ide', 'workbuddy'].includes(x))
                : ['dsh'],
              permissionMode: String(m.permissionMode || 'sandbox_auto'),
              workspaceFolderName: String(m.workspaceFolderName || m.id),
              allowCustomWorkspace: false,
              createdAt: Number(m.createdAt) || now,
              updatedAt: Number(m.updatedAt) || now,
              lastSeen: Number(m.lastSeen) || 0,
            })
          }
        }
      }
      if (data.sessionOwners && typeof data.sessionOwners === 'object') {
        for (const [k, v] of Object.entries(data.sessionOwners)) {
          if (k && typeof v === 'string' && v.trim()) {
            this.sessionOwners.set(String(k), v.trim())
          }
        }
      }
      if (Array.isArray(data.purgedMemberIds)) {
        for (const mid of data.purgedMemberIds.slice(-200)) {
          if (typeof mid === 'string' && mid.trim()) this.purgedMemberIds.add(mid.trim())
        }
      }
      if (Array.isArray(data.revokedHostTokens)) {
        for (const tk of data.revokedHostTokens.slice(-500)) {
          if (typeof tk === 'string' && tk.trim()) this.revokedHostTokens.add(tk.trim())
        }
      }
      if (data.enrollment && typeof data.enrollment === 'object' && data.enrollment.code) {
        if (!data.enrollment.expiresAt || now <= data.enrollment.expiresAt) {
          this.enrollment = {
            code: String(data.enrollment.code),
            createdAt: Number(data.enrollment.createdAt) || now,
            expiresAt: Number(data.enrollment.expiresAt) || now + 15 * 60_000,
            joinedCount: Number(data.enrollment.joinedCount) || 0,
            joinedHostIds: Array.isArray(data.enrollment.joinedHostIds) ? data.enrollment.joinedHostIds : [],
            failedAttempts: Number(data.enrollment.failedAttempts) || 0,
            revoked: Boolean(data.enrollment.revoked),
          }
        }
      }
    } catch {
      // ignore missing or corrupt state file on startup
    }
  },

  sanitizeFilePreviewForState(hostId, preview, { silentPreview = false, ownerMemberId = '' } = {}) {
    if (!preview || typeof preview !== 'object') return null
    const at = Number(preview.at) || this.now()
    const cleanOwner = String(ownerMemberId || preview.ownerMemberId || '').trim()
    const blobSlotKey = cleanOwner ? `${hostId}:m:${cleanOwner}` : hostId
    const hasBinaryOrLarge =
      Boolean(preview.dataBase64) ||
      (typeof preview.content === 'string' && preview.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS)

    if (hasBinaryOrLarge || (cleanOwner && typeof preview.content === 'string')) {
      const existing = this.filePreviewBlobs.get(blobSlotKey)
      if (
        !existing ||
        existing.at !== at ||
        existing.relPath !== (preview.relPath || '') ||
        (preview.dataBase64 && !existing.dataBase64)
      ) {
        const blobObj = {
          at,
          agentId: preview.agentId || '',
          ...(cleanOwner ? { ownerMemberId: cleanOwner } : {}),
          relPath: preview.relPath || '',
          name: preview.name || '',
          ext: preview.ext || '',
          size: Number(preview.size) || 0,
          kind: preview.kind || 'binary',
          mime: preview.mime || preview.mimeType || 'application/octet-stream',
          content: preview.content,
          dataBase64: preview.dataBase64,
          expiresAt: this.now() + FILE_PREVIEW_BLOB_TTL_MS,
        }
        if (!silentPreview || cleanOwner) {
          this.filePreviewBlobs.set(blobSlotKey, blobObj)
        }
        this.filePreviewHistory.set(`${blobSlotKey}:${at}`, blobObj)
        if (preview.relPath) {
          this.filePreviewHistory.set(`${blobSlotKey}:path:${preview.relPath}`, blobObj)
        }
        if (preview.name) {
          this.filePreviewHistory.set(`${blobSlotKey}:name:${preview.name}`, blobObj)
        }
        while (this.filePreviewHistory.size > 120) {
          const oldestKey = this.filePreviewHistory.keys().next().value
          this.filePreviewHistory.delete(oldestKey)
        }
      }
    }

    const sanitized = {
      at,
      agentId: preview.agentId || '',
      ...(cleanOwner ? { ownerMemberId: cleanOwner } : {}),
      relPath: preview.relPath || '',
      name: preview.name || '',
      ext: preview.ext || '',
      size: Number(preview.size) || 0,
      kind: preview.kind || 'text',
      mime: preview.mime || preview.mimeType || 'text/plain',
      hasBlob: Boolean(hasBinaryOrLarge || preview.hasBlob || this.filePreviewBlobs.get(blobSlotKey)?.at === at),
      previewUrl: `/api/hosts/${encodeURIComponent(hostId)}/file-preview?at=${at}`,
    }

    if (!hasBinaryOrLarge && typeof preview.content === 'string') {
      sanitized.content = preview.content
    }
    return sanitized
  },

  getFilePreviewBlob(hostId, expectedAt = null, expectedPath = null, { ownerMemberId = '' } = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    if (!cleanHostId) return null
    const cleanOwner = String(ownerMemberId || '').trim()
    const blobSlotKey = cleanOwner ? `${cleanHostId}:m:${cleanOwner}` : cleanHostId
    if (expectedPath) {
      const byPath = this.filePreviewHistory.get(`${blobSlotKey}:path:${expectedPath}`)
      if (byPath && (!byPath.expiresAt || this.now() <= byPath.expiresAt)) {
        return byPath
      }
      const baseName = String(expectedPath).split('/').filter(Boolean).pop() || ''
      if (baseName) {
        const byName = this.filePreviewHistory.get(`${blobSlotKey}:name:${baseName}`)
        if (byName && (!byName.expiresAt || this.now() <= byName.expiresAt)) {
          return byName
        }
      }
      return null
    }
    if (expectedAt !== null && expectedAt !== undefined && expectedAt !== '') {
      const byAt = this.filePreviewHistory.get(`${blobSlotKey}:${Number(expectedAt)}`)
      if (byAt && (!byAt.expiresAt || this.now() <= byAt.expiresAt)) {
        return byAt
      }
    }
    const blob = this.filePreviewBlobs.get(blobSlotKey)
    if (blob) {
      if (blob.expiresAt && this.now() > blob.expiresAt) {
        this.filePreviewBlobs.delete(blobSlotKey)
        return null
      }
      if (expectedAt !== null && expectedAt !== undefined && expectedAt !== '' && Number(expectedAt) !== blob.at) {
        return null
      }
      return blob
    }
    if (cleanOwner) return null
    const host = this.hosts.get(cleanHostId)
    const preview = host?.lastFilePreview
    if (!preview) return null
    if (preview.hasBlob && !preview.dataBase64 && typeof preview.content !== 'string') {
      return null
    }
    if (expectedAt !== null && expectedAt !== undefined && expectedAt !== '' && Number(expectedAt) !== Number(preview.at)) {
      return null
    }
    return preview
  },

  pruneExpiredCommands(record, now = this.now()) {
    if (!record || !Array.isArray(record.commands) || record.commands.length === 0) return false
    const kept = []
    let prunedAny = false
    for (const cmd of record.commands) {
      if (cmd?.expiresAt && now > cmd.expiresAt) {
        prunedAny = true
        const cmdType = String(cmd.type || '').trim()
        const isApproval = cmdType === 'approve' || cmdType === 'deny' || cmdType === 'approval'
        if (isApproval) {
          const code = String(cmd.code || '').trim().toUpperCase()
          const ledgerKey = code ? `${record.hostId}:${code}` : ''
          const entry = ledgerKey ? this.approvalLedger.get(ledgerKey) : null
          if (entry && (!entry.actionId || entry.actionId === cmd.id) && entry.status === 'settling') {
            entry.status = 'failed'
            entry.failedAt = now
            entry.error = '等待电脑端执行审批超时（45s），请重试'
            entry.expiresAt = now + 60_000
          }
        }
        const expiredRes = {
          id: cmd.id,
          commandId: cmd.id,
          type: cmd.type,
          agentId: cmd.agentId || '',
          ...(cmd.ownerMemberId ? { ownerMemberId: String(cmd.ownerMemberId).trim() } : {}),
          text: cmd.text || cmd.prompt || '',
          createdAt: cmd.createdAt || now,
          ok: false,
          expired: true,
          error: isApproval
            ? '等待电脑端执行审批超时（45s），该审批指令已自动作废'
            : '指令排队已超时（超过 10 分钟未上线），已自动丢弃未执行',
          at: now,
        }
        record.recentResults = record.recentResults ?? []
        record.recentResults.push(expiredRes)
        if (record.recentResults.length > 25) {
          record.recentResults.splice(0, record.recentResults.length - 25)
        }
        if (cmd.id) {
          const storedExpired = { hostId: record.hostId, ...expiredRes }
          this.commandResultsById.set(cmd.id, storedExpired)
          this.notifyCommandResultWaiters?.(cmd.id, storedExpired)
        }
        continue
      }
      kept.push(cmd)
    }
    if (prunedAny) {
      record.commands = kept
    }
    return prunedAny
  },

  pruneInflightCommands(record, now = this.now()) {
    if (!record || !Array.isArray(record.inflightCommands) || record.inflightCommands.length === 0) {
      return []
    }
    const tasks = Array.isArray(record.bridgeState?.tasks) ? record.bridgeState.tasks : []
    const kept = []
    for (const ic of record.inflightCommands) {
      if (!ic || now - (ic.pulledAt || ic.createdAt || 0) > 90_000) continue
      const task = tasks.find(t => t && t.id === ic.agentId)
      const tr = Array.isArray(task?.transcript) ? task.transcript : []
      const icText = String(ic.text || '').trim()
      let sameCount = 0
      let lastMatchIdx = -1
      for (let i = 0; i < tr.length; i += 1) {
        const m = tr[i]
        const mText = String(m?.text || '').trim()
        if (m && m.role === 'user' && icText && (mText === icText || mText.startsWith(`${icText}\n`))) {
          sameCount += 1
          lastMatchIdx = i
        }
      }
      const curTotal = Math.max(Number(task?.messageCount) || 0, tr.length)
      const baseTotal = ic.baselineTotalCount || 0
      const effectiveTaskConclusionAt = Math.max(
        Number(task?.lastConclusionAt) || 0,
        task?.turnState === 'conclusion' ? (Number(task?.updatedAt) || 0) : 0,
      )
      const taskAlreadyConcludedAfterCmd =
        task?.status === 'idle' &&
        !task?.isMidTurn &&
        (effectiveTaskConclusionAt > (ic.createdAt || 0) || curTotal >= baseTotal + 2)
      const imageOnlySynced = !icText && curTotal > baseTotal
      const synced =
        taskAlreadyConcludedAfterCmd ||
        imageOnlySynced ||
        (lastMatchIdx >= 0 &&
          ((ic.baselineSameCount || 0) === 0 ||
            sameCount > (ic.baselineSameCount || 0) ||
            (curTotal > baseTotal && lastMatchIdx >= Math.max(0, tr.length - 3))))
      if (synced) continue
      kept.push(ic)
    }
    record.inflightCommands = kept
    return kept
  },

  clearFilePreview(hostId) {
    const cleanHostId = String(hostId ?? '').trim()
    this.filePreviewBlobs.delete(cleanHostId)
    const host = this.hosts.get(cleanHostId)
    if (host) {
      host.lastFilePreview = null
      void this.persist()
      this.emitStateChange('preview_cleared')
    }
    return { ok: true }
  },

  compactBridgeStateForDisk(bridgeState) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const rawTasks = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    const tasks = rawTasks.map((task, taskIdx) => {
      if (!task || typeof task !== 'object') return task
      // Full transcripts now persist separately as gzipped `.json.gz` files in PersistentTranscriptStore.
      // Keep full 4-msg snapshot for active/top-4 tasks; keep lightweight directory preview for cold idle tasks (~80% smaller state.json).
      const isActiveOrTopDisk =
        task.status === 'running' || task.status === 'approval' || taskIdx < 4
      const maxDiskMsgs = isActiveOrTopDisk ? 4 : 2
      const rawTr = Array.isArray(task.transcript) ? task.transcript : []
      const totalCount = Math.max(Number(task.totalTranscriptCount) || 0, Number(task.messageCount) || 0, rawTr.length)
      let slicedTr = rawTr.length > maxDiskMsgs ? rawTr.slice(-maxDiskMsgs) : rawTr
      if (slicedTr.length > 0 && rawTr.some(m => m?.role === 'user') && !slicedTr.some(m => m?.role === 'user')) {
        const lastUser = [...rawTr].reverse().find(m => m?.role === 'user')
        if (lastUser) {
          slicedTr = [
            {
              role: 'user',
              text: typeof lastUser.text === 'string' ? lastUser.text.slice(0, isActiveOrTopDisk ? 600 : 160) : '',
              ...(lastUser.time ? { time: lastUser.time } : {}),
              ...(typeof lastUser.stepIndex === 'number' && Number.isFinite(lastUser.stepIndex)
                ? { stepIndex: lastUser.stepIndex }
                : {}),
            },
            ...slicedTr.slice(-Math.max(1, maxDiskMsgs - 1)),
          ]
        }
      }
      let lastAsstIdx = -1
      for (let i = slicedTr.length - 1; i >= 0; i -= 1) {
        if (slicedTr[i]?.role === 'assistant') {
          lastAsstIdx = i
          break
        }
      }
      let diskTrimmed = slicedTr.length < rawTr.length
      const transcript = slicedTr.map((m, idx) => {
        if (!m || typeof m !== 'object') return m
        const { toolCalls: _omitTc, ...mRest } = m
        const isLatestAsst = idx === lastAsstIdx
        const maxText = isActiveOrTopDisk
          ? (isLatestAsst ? 2000 : 600)
          : (isLatestAsst ? 320 : 160)
        let text = mRest.text
        if (typeof text === 'string' && text.length > maxText) {
          text = text.slice(0, maxText)
          diskTrimmed = true
        }
        if (m.role !== 'assistant') {
          return { ...mRest, text }
        }
        let thinking = mRest.thinking
        if (typeof thinking === 'string') {
          if (!isActiveOrTopDisk || !isLatestAsst) {
            if (thinking.length > 0) diskTrimmed = true
            thinking = ''
          } else if (thinking.length > 400) {
            thinking = thinking.slice(0, 400)
            diskTrimmed = true
          }
        }
        const rawTools = Array.isArray(m.tools) ? m.tools : Array.isArray(m.toolCalls) ? m.toolCalls : []
        const maxTools = isActiveOrTopDisk ? 6 : 0
        const tools = maxTools === 0
          ? []
          : rawTools.slice(0, maxTools).map(tl =>
            typeof tl === 'string'
              ? { name: tl, id: '', summary: '', commandLine: '' }
              : {
                name: tl?.name || 'tool',
                id: tl?.id || '',
                summary: tl?.summary ? String(tl.summary).slice(0, 140) : '',
                commandLine: tl?.commandLine ? String(tl.commandLine).slice(0, 160) : '',
              },
          )
        if (rawTools.length > maxTools) diskTrimmed = true
        return {
          ...mRest,
          text,
          thinking,
          tools,
        }
      })
      const changedFiles = Array.isArray(task.changedFiles)
        ? task.changedFiles.slice(isActiveOrTopDisk ? 0 : -4, isActiveOrTopDisk ? 20 : undefined)
        : task.changedFiles
      const artifacts = Array.isArray(task.artifacts)
        ? task.artifacts.slice(0, isActiveOrTopDisk ? 10 : 3)
        : task.artifacts
      const maxLastOutput = isActiveOrTopDisk ? 1200 : 240
      const diskPluginToolEvents = Array.isArray(task.pluginToolEvents) && task.pluginToolEvents.length > 0
        ? (isActiveOrTopDisk
          ? task.pluginToolEvents.slice(-4)
          : task.pluginToolEvents.slice(-2).map(ev => {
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
          }))
        : task.pluginToolEvents
      return {
        ...task,
        ...(diskPluginToolEvents !== undefined ? { pluginToolEvents: diskPluginToolEvents } : {}),
        lastOutput: typeof task.lastOutput === 'string' && task.lastOutput.length > maxLastOutput
          ? task.lastOutput.slice(0, maxLastOutput)
          : task.lastOutput,
        runningSummary: typeof task.runningSummary === 'string' && task.runningSummary.length > 300
          ? task.runningSummary.slice(0, 300)
          : task.runningSummary,
        changedFiles,
        artifacts,
        totalTranscriptCount: totalCount,
        ...(diskTrimmed ? { wireTruncated: true, diskCompacted: true } : {}),
        transcript,
      }
    })
    return {
      ...bridgeState,
      tasks,
    }
  },

  schedulePersist(delayMs = this.persistDebounceMs) {
    this._cachedFullStateFull = null
    this._cachedFullStateLite = null
    if (!this.stateFile) return
    const waitMs = Math.max(0, Number(delayMs) || 0)
    if (waitMs === 0) {
      void this.persist()
      return
    }
    if (this._persistTimer) return
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null
      void this.persist()
    }, waitMs)
    this._persistTimer.unref?.()
  },

  async flushPersist() {
    let out
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
      out = await this.persist()
    } else if (this._persistInFlight) {
      out = await this._persistInFlight
    }
    if (this.transcriptStore) {
      await this.transcriptStore.flush()
    }
    return out
  },

  async persist() {
    this._cachedFullStateFull = null
    this._cachedFullStateLite = null
    if (!this.stateFile) return
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
    }
    if (this._persistInFlight) {
      this._persistQueued = true
      return this._persistInFlight
    }
    this._persistInFlight = (async () => {
      // Coalesce synchronous mutations within the same tick into a single atomic write
      await Promise.resolve()
      do {
        let tmpPath = ''
        try {
          if (!this._stateDirPrepared) {
            await mkdir(dirname(this.stateFile), { recursive: true })
            this._stateDirPrepared = true
          }
          // Clear queued flag right before reading the in-memory snapshot so
          // multiple synchronous mutations in the same tick coalesce into one write.
          this._persistQueued = false
          const now = this.now()
          const payload = {
            activeHostId: this.activeHostId,
            mediaSeed: this.mediaSeed,
            vapidKeys: this.vapidKeys,
            pushSubscriptions: [...this.pushSubscriptions.values()],
            apnsDevices: [...this.apnsDevices.values()],
            hosts: [...this.hosts.values()].map(h => {
              // Never persist `_lastBridgeStateSig` alongside disk-compacted `bridgeState`: after a Hub restart,
              // forcing the first host heartbeat to return `needFullSync: true` restores full untruncated transcripts immediately.
              const {
                lastFsListing: _omitFsListing,
                _lastFingerprint: _omitFp,
                _lastBridgeStateSig: _omitBridgeSig,
                ...hostRest
              } = h
              return {
                ...hostRest,
                bridgeState: this.compactBridgeStateForDisk(h.bridgeState),
                lastFilePreview: h.lastFilePreview ? this.sanitizeFilePreviewForState(h.hostId, h.lastFilePreview) : null,
                commands: (h.commands ?? []).filter(
                  c => c && c.type !== 'install_github_plugin' && (!c.expiresAt || now <= c.expiresAt),
                ),
                recentResults: (h.recentResults ?? []).slice(-15).map(r => {
                  if (!r || typeof r !== 'object') return r
                  const { previewToken: _pt, confirmCode: _cc, ...safeR } = r
                  if (
                    safeR.dataBase64 ||
                    Array.isArray(safeR.transcript) ||
                    (typeof safeR.content === 'string' && safeR.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS)
                  ) {
                    const { dataBase64, content, transcript, ...rest } = safeR
                    return { ...rest, hasBlob: true }
                  }
                  return safeR
                }),
              }
            }),
            snapshots: [...this.snapshots.values()],
            shares: [...this.shares.values()],
            approvalLedger: [...this.approvalLedger.entries()],
            sessionReadState: Object.fromEntries(this.sessionReadState),
            sessionPinState: Object.fromEntries(this.sessionPinState),
            sessionSyncPolicy: this.sessionSyncPolicy,
            securityEvents: this.securityEvents.slice(-100),
            deviceApprovalEnabled: Boolean(this.deviceApprovalEnabled),
            trustedDevices: [...this.trustedDevices.values()],
            members: [...(this.members?.values() || [])],
            sessionOwners: this.sessionOwners ? Object.fromEntries(this.sessionOwners) : {},
            purgedMemberIds: [...(this.purgedMemberIds || [])].slice(-200),
            revokedHostTokens: [...this.revokedHostTokens].slice(-500),
            enrollment: this.enrollment,
          }
          tmpPath = `${this.stateFile}.tmp.${process.pid}`
          await writeFile(tmpPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
          await rename(tmpPath, this.stateFile)
        } catch {
          this._persistQueued = false
          if (tmpPath) await unlink(tmpPath).catch(() => {})
          // best effort persistence
        }
      } while (this._persistQueued)
    })().finally(() => {
      this._persistInFlight = null
    })
    return this._persistInFlight
  },
}
