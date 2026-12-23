import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ACTIVE_HEARTBEAT_WINDOW_MS,
  APPROVAL_SETTLED_COOL_MS,
  APPROVAL_SETTLING_TTL_MS,
  DEFAULT_COMMAND_TTL_MS,
  MAX_SHARES,
  MAX_SNAPSHOTS,
} from './constants.js'

const PLUGIN_REMOTE_CMD_TYPES = new Set([
  'preview_github_plugin',
  'install_github_plugin',
  'check_plugin_update',
  'toggle_pa_plugin',
  'uninstall_pa_plugin',
  'uninstall_plugin',
])
const PLUGIN_RATE_WINDOW_MS = 10 * 60_000
const PLUGIN_RATE_MAX_PER_WINDOW = 8
const PLUGIN_CHECK_UPDATE_RATE_MAX_PER_WINDOW = 30
const PLUGIN_CMD_TTL_MS = 60_000
const HUB_GITHUB_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9._-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})(?:\.git)?\/?$/
const HUB_GITHUB_SHORT_RE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/
const HUB_SHA40_RE = /^[0-9a-f]{40}$/i
const HUB_SAFE_PLUGIN_DIR_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/

function isSafeHubGitHubRepoInput(raw = '') {
  const s = String(raw || '').trim()
  if (!s || s.length > 260 || /[\s@?#\\]/.test(s) || s.includes('..')) return false
  return HUB_GITHUB_URL_RE.test(s) || HUB_GITHUB_SHORT_RE.test(s)
}

function getBlobFilePath(stateFile, kind, id) {
  if (!stateFile || !id) return ''
  const safeId = String(id).replace(/[^a-zA-Z0-9._-]/g, '_')
  return join(dirname(stateFile), 'blobs', kind, `${safeId}.bin`)
}

function writeExternalBlobSync(filePath, content) {
  if (!filePath) return false
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 })
    return true
  } catch {
    return false
  }
}

function unlinkExternalBlobSafe(filePath) {
  if (!filePath) return
  try {
    unlinkSync(filePath)
  } catch {
    // ignore missing file
  }
}

export const commandsAndSharesMethods = {
  createShare({
    title = '加密会话分享',
    hostId = '',
    hostName = '',
    agentId = '',
    messageCount = 0,
    ivBase64 = '',
    ciphertextBase64 = '',
  } = {}) {
    if (!ivBase64 || !ciphertextBase64) {
      throw new Error('ivBase64 and ciphertextBase64 are required for E2EE share')
    }
    const id = `shr-${this.now().toString(36)}-${randomBytes(12).toString('hex')}`
    const sizeBytes = Buffer.from(ciphertextBase64, 'base64').length
    const blobPath = getBlobFilePath(this.stateFile, 'shares', id)
    const externalized = blobPath
      ? writeExternalBlobSync(blobPath, JSON.stringify({ ivBase64, ciphertextBase64 }))
      : false
    const entry = {
      id,
      title: String(title || '加密会话分享').slice(0, 120),
      hostId: String(hostId || ''),
      hostName: String(hostName || hostId || ''),
      agentId: String(agentId || ''),
      messageCount: Number(messageCount) || 0,
      sizeBytes,
      ...(externalized ? { blobPath } : { ivBase64, ciphertextBase64 }),
      createdAt: this.now(),
    }
    this.shares.set(id, entry)
    while (this.shares.size > MAX_SHARES) {
      const oldest = this.shares.keys().next().value
      const evicted = this.shares.get(oldest)
      if (evicted?.blobPath) unlinkExternalBlobSafe(evicted.blobPath)
      this.shares.delete(oldest)
    }
    this.schedulePersist()
    return {
      id: entry.id,
      title: entry.title,
      hostId: entry.hostId,
      hostName: entry.hostName,
      agentId: entry.agentId,
      messageCount: entry.messageCount,
      sizeBytes: entry.sizeBytes,
      createdAt: entry.createdAt,
    }
  },

  listShares() {
    return [...this.shares.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(s => ({
        id: s.id,
        shareId: s.id,
        title: s.title,
        hostId: s.hostId,
        hostName: s.hostName,
        agentId: s.agentId,
        messageCount: s.messageCount,
        sizeBytes: s.sizeBytes,
        createdAt: s.createdAt,
      }))
  },

  getShare(shareId) {
    const entry = this.shares.get(shareId)
    if (!entry) return null
    if (entry.ciphertextBase64 && entry.ivBase64) return entry
    if (entry.blobPath) {
      try {
        const blob = JSON.parse(readFileSync(entry.blobPath, 'utf8'))
        return { ...entry, ivBase64: blob.ivBase64 || '', ciphertextBase64: blob.ciphertextBase64 || '' }
      } catch {
        return null
      }
    }
    return entry
  },

  deleteShare(shareId) {
    const existing = this.shares.get(shareId)
    if (existing?.blobPath) unlinkExternalBlobSafe(existing.blobPath)
    const ok = this.shares.delete(shareId)
    for (const host of this.hosts.values()) {
      if (
        host.lastShareResult &&
        (host.lastShareResult.shareId === shareId ||
          host.lastShareResult.id === shareId ||
          String(host.lastShareResult.shareUrl || '').includes(shareId))
      ) {
        host.lastShareResult = null
      }
    }
    void this.persist()
    this.emitStateChange('share_deleted')
    return { ok }
  },

  getMarketCatalog() {
    return {
      version: 1,
      selfHosted: true,
      plugins: [
        {
          name: 'dsh-feishu',
          title: 'DeepSeek Harness 飞书 + 多机自托管总控中心',
          version: '2.0.0',
          description: '完全脱离第三方服务器的飞书遥控、多电脑切换、数据迁移、工作区文件浏览与端到端加密回放套件。',
          installed: true,
        },
      ],
    }
  },

  activateHost(hostId) {
    const targetId = String(hostId ?? '').trim()
    if (!targetId) return { ok: false, error: 'hostId is empty' }
    let match = this.hosts.get(targetId)
    if (!match) {
      for (const h of this.hosts.values()) {
        if (h.hostId.toLowerCase() === targetId.toLowerCase() || String(h.hostName).toLowerCase() === targetId.toLowerCase()) {
          match = h
          break
        }
      }
    }
    if (!match) return { ok: false, error: `Host not found: ${targetId}` }
    if (match.trust?.status === 'revoked') {
      return { ok: false, error: `Host ${match.hostId} is revoked` }
    }
    if (match.trust?.status === 'pending_approval') {
      return { ok: false, error: `Host ${match.hostId} is awaiting approval` }
    }
    const previousHostId = this.activeHostId
    this.activeHostId = match.hostId
    void this.persist()
    return {
      ok: true,
      previousHostId,
      activeHostId: this.activeHostId,
      hostName: match.hostName,
    }
  },

  removeHost(hostId) {
    const existing = this.hosts.get(hostId)
    if (existing?.hostToken) {
      this.revokedHostTokens.add(String(existing.hostToken))
      if (this.revokedHostTokens.size > 500) {
        const oldest = this.revokedHostTokens.values().next().value
        this.revokedHostTokens.delete(oldest)
      }
    }
    const existed = this.hosts.delete(hostId)
    if (this.sessionOwners && hostId) {
      const hostPrefix = `${hostId}:`
      for (const k of [...this.sessionOwners.keys()]) {
        if (k.startsWith(hostPrefix)) this.sessionOwners.delete(k)
      }
    }
    if (this.activeHostId === hostId) {
      const next = this.hosts.keys().next().value || ''
      this.activeHostId = next
    }
    void this.persist()
    return { ok: existed }
  },

  queueCommand(hostId, commandPayload = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    if (!cleanHostId) return { ok: false, error: 'hostId is required' }
    const now = this.now()
    let host = this.hosts.get(cleanHostId)
    if (!host) {
      host = {
        hostId: cleanHostId,
        hostName: cleanHostId,
        platform: '',
        arch: '',
        identity: null,
        trust: { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' },
        lastSeen: 0,
        dshStats: {},
        bridgeState: { tasks: [], approvals: [], workspaces: [] },
        commands: [],
        recentResults: [],
      }
      this.hosts.set(cleanHostId, host)
    }
    if (host.trust?.status === 'revoked') {
      return { ok: false, error: `Host ${cleanHostId} is revoked` }
    }
    if (host.trust?.status === 'pending_approval') {
      return { ok: false, statusCode: 403, error: `Host ${cleanHostId} is awaiting approval` }
    }
    const ageMs = host.lastSeen ? now - host.lastSeen : Infinity
    const isActivelyOnline = Boolean(host.lastSeen && ageMs <= ACTIVE_HEARTBEAT_WINDOW_MS)
    const cmdType = String(commandPayload.type ?? '').trim()
    const isInteractivePrompt = cmdType === 'prompt' || cmdType === 'steer'
    const isApprovalCmd = cmdType === 'approve' || cmdType === 'deny' || cmdType === 'approval'
    const isRemotePluginCmd = PLUGIN_REMOTE_CMD_TYPES.has(cmdType)

    if (isRemotePluginCmd) {
      if (!isActivelyOnline) {
        return {
          ok: false,
          statusCode: 409,
          code: 'HOST_OFFLINE',
          error: '远程插件操作仅允许在电脑实时在线时执行，禁止离线排队',
        }
      }
      if (!this.pluginCmdRateBuckets) this.pluginCmdRateBuckets = new Map()
      const isReadOnlyCheckUpdate = cmdType === 'check_plugin_update'
      const rateBucketKey = isReadOnlyCheckUpdate ? `check:${cleanHostId}` : cleanHostId
      const rateLimitMax = isReadOnlyCheckUpdate ? PLUGIN_CHECK_UPDATE_RATE_MAX_PER_WINDOW : PLUGIN_RATE_MAX_PER_WINDOW
      const bucket = (this.pluginCmdRateBuckets.get(rateBucketKey) || []).filter(ts => now - ts < PLUGIN_RATE_WINDOW_MS)
      if (bucket.length >= rateLimitMax) {
        this.pluginCmdRateBuckets.set(rateBucketKey, bucket)
        return {
          ok: false,
          statusCode: 429,
          code: 'PLUGIN_RATE_LIMITED',
          error: isReadOnlyCheckUpdate
            ? '检查更新过于频繁（每 10 分钟最多 30 次），请稍后再试'
            : '远程插件安装/卸载操作过于频繁（每 10 分钟最多 8 次），请稍后再试',
        }
      }
      if (cmdType === 'preview_github_plugin' && !isSafeHubGitHubRepoInput(commandPayload.repoUrl)) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_REPO_URL',
          error: '仅支持标准 GitHub HTTPS 仓库地址（https://github.com/owner/repo）',
        }
      }
      if (cmdType === 'install_github_plugin') {
        const pTok = String(commandPayload.previewToken || '').trim()
        const sha = String(commandPayload.expectedCommitSha || '').trim()
        if (!pTok.startsWith('prev_') || !HUB_SHA40_RE.test(sha)) {
          return {
            ok: false,
            statusCode: 400,
            code: 'PREVIEW_REQUIRED',
            error: '禁止跳过安全预检直接安装插件，请先执行安全预检并核对提交哈希',
          }
        }
      }
      if (cmdType === 'uninstall_plugin' || cmdType === 'check_plugin_update' || cmdType === 'toggle_pa_plugin' || cmdType === 'uninstall_pa_plugin') {
        const dir = String(commandPayload.pluginId || commandPayload.id || commandPayload.pluginDir || commandPayload.dir || commandPayload.pluginName || '').trim().toLowerCase()
        if (!HUB_SAFE_PLUGIN_DIR_RE.test(dir)) {
          return {
            ok: false,
            statusCode: 400,
            code: 'INVALID_PLUGIN_DIR',
            error: '无效的插件标识名称',
          }
        }
      }
      bucket.push(now)
      this.pluginCmdRateBuckets.set(rateBucketKey, bucket)
    }

    let resolvedApprovalCode = ''
    let resolvedApprovalAgentId = ''
    if (isApprovalCmd) {
      const requestedDecision =
        cmdType === 'approval' ? (commandPayload.allow !== false ? 'approve' : 'deny') : cmdType
      const requestedOptionIndex =
        commandPayload.optionIndex !== undefined
          ? Number(commandPayload.optionIndex) || (requestedDecision === 'approve' ? 1 : 4)
          : null
      const cmdOwnerMemberId = String(commandPayload.ownerMemberId || '').trim()
      const liveApprovals = Array.isArray(host.bridgeState?.approvals)
        ? host.bridgeState.approvals.filter(
            a => String(a?.ownerMemberId || '').trim() === cmdOwnerMemberId,
          )
        : null
      resolvedApprovalCode = String(commandPayload.code ?? '').trim().toUpperCase()
      if (!resolvedApprovalCode && commandPayload.agentId && liveApprovals) {
        const matched = liveApprovals.find(a => a?.agentId === commandPayload.agentId)
        if (matched?.code) resolvedApprovalCode = String(matched.code).trim().toUpperCase()
      }
      if (resolvedApprovalCode) {
        const existingEntryRaw = this.approvalLedger.get(`${cleanHostId}:${resolvedApprovalCode}`)
        const existingEntry =
          existingEntryRaw && String(existingEntryRaw.ownerMemberId || '').trim() === cmdOwnerMemberId
            ? existingEntryRaw
            : null
        if (existingEntry && existingEntry.status === 'settling' && now <= existingEntry.expiresAt) {
          const decisionConflict = existingEntry.decision !== requestedDecision
          const optionConflict =
            requestedOptionIndex !== null &&
            existingEntry.optionIndex !== undefined &&
            Number(existingEntry.optionIndex) !== requestedOptionIndex
          if (decisionConflict || optionConflict) {
            return {
              ok: false,
              statusCode: 409,
              code: 'APPROVAL_CONFLICT',
              conflict: true,
              existingDecision: existingEntry.decision,
              existingOptionIndex: existingEntry.optionIndex,
              actionId: existingEntry.actionId,
              error: `该审批正在同步「${existingEntry.decision === 'approve' ? '允许' : '拒绝'}」指令，无法同时改为相反决定`,
            }
          }
          const existingCmd =
            (host.commands ?? []).find(c => c?.id === existingEntry.actionId) || {
              id: existingEntry.actionId,
              type: cmdType,
              code: resolvedApprovalCode,
              allow: existingEntry.decision === 'approve',
              optionIndex: existingEntry.optionIndex,
              agentId: existingEntry.agentId,
              createdAt: existingEntry.requestedAt,
              expiresAt: existingEntry.expiresAt,
            }
          return {
            ok: true,
            deduplicated: true,
            queued: !isActivelyOnline,
            hostOnline: isActivelyOnline,
            hostLastSeenAgeMs: Number.isFinite(ageMs) ? ageMs : null,
            command: existingCmd,
          }
        }
        // Reject stale approval codes when the host has reported live bridgeState approvals
        // so tapping an outdated card can NEVER approve a subsequent waiting step!
        if (liveApprovals && host.lastSeen > 0) {
          const liveMatch = liveApprovals.find(
            a => String(a?.code || '').trim().toUpperCase() === resolvedApprovalCode,
          )
          if (liveMatch) {
            if (liveMatch.agentId) {
              resolvedApprovalAgentId = String(liveMatch.agentId)
            }
          } else {
            const hasLiveApprovalsForHost = liveApprovals.length > 0
            const hadLedgerEntry = Boolean(existingEntry)
            if (hasLiveApprovalsForHost || hadLedgerEntry) {
              return {
                ok: false,
                statusCode: 409,
                code: 'STALE_APPROVAL',
                stale: true,
                error: '该审批已处理或已过期，请刷新查看最新状态',
              }
            }
          }
        }
      }
    }

    const explicitCmdId = String(commandPayload.id ?? '').trim()
    if (explicitCmdId) {
      const existingQueued = (host.commands ?? []).find(c => c && c.id === explicitCmdId)
      const existingInflight = (host.inflightCommands ?? []).find(c => c && c.id === explicitCmdId)
      const existingResult = this.commandResultsById.get(explicitCmdId)
      const matched =
        existingQueued ||
        existingInflight ||
        (existingResult && existingResult.hostId === cleanHostId ? existingResult : null)
      if (matched) {
        const reqOwner = String(commandPayload.ownerMemberId || '').trim()
        const matchedOwner = String(
          matched.ownerMemberId || this.commandOwnersById?.get(explicitCmdId)?.ownerMemberId || '',
        ).trim()
        if (matchedOwner !== reqOwner) {
          return {
            ok: false,
            statusCode: 409,
            code: 'COMMAND_ID_CONFLICT',
            error: '命令 ID 归属冲突',
          }
        }
        return {
          ok: true,
          deduplicated: true,
          queued: !isActivelyOnline,
          hostOnline: isActivelyOnline,
          hostLastSeenAgeMs: Number.isFinite(ageMs) ? ageMs : null,
          command: matched,
        }
      }
    }

    if (Array.isArray(commandPayload.attachments) && commandPayload.attachments.length > 0) {
      if (commandPayload.attachments.length > 4) {
        return { ok: false, statusCode: 413, error: '单次最多上传 4 个附件' }
      }
      const isImageAtt = att => {
        const mime = String(att?.mimeType || att?.mime || '').toLowerCase()
        const name = String(att?.name || '').toLowerCase()
        if (mime.startsWith('image/')) return true
        return /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|avif)$/i.test(name)
      }
      const isLegacyDaemon = Boolean(host.supportsCommandAck === true && host.supportsFileAttachments !== true)
      let totalB64Len = 0
      for (const att of commandPayload.attachments) {
        const b64 = String(att?.dataBase64 || att?.base64 || '').trim()
        if (!b64 || b64.length > 28_000_000) {
          return { ok: false, statusCode: 413, error: '附件为空或单个超过 20MB 上限' }
        }
        if (isLegacyDaemon && (!isImageAtt(att) || b64.length > 11_500_000)) {
          return {
            ok: false,
            statusCode: 400,
            error: '该电脑端版本暂仅支持 8MB 内图片，请先升级电脑端 PocketAgents 后再上传文档或大文件',
          }
        }
        totalB64Len += b64.length
      }
      if (totalB64Len > 38_000_000) {
        return { ok: false, statusCode: 413, error: '单次附件总大小超过 28MB 上限' }
      }
    }

    // Approval and remote plugin commands ALWAYS enforce server-authoritative TTL; client ttlMs/expiresAt cannot bypass it
    const ttlMs = isApprovalCmd
      ? APPROVAL_SETTLING_TTL_MS
      : isRemotePluginCmd
        ? PLUGIN_CMD_TTL_MS
        : Number(commandPayload.ttlMs) > 0
          ? Number(commandPayload.ttlMs)
          : DEFAULT_COMMAND_TTL_MS
    const expiresAt = isApprovalCmd
      ? now + APPROVAL_SETTLING_TTL_MS
      : isRemotePluginCmd
        ? now + PLUGIN_CMD_TTL_MS
        : commandPayload.expiresAt !== undefined
          ? Number(commandPayload.expiresAt)
          : isInteractivePrompt
            ? now + ttlMs
            : 0

    const { expiresAt: _clientExpiresAt, ttlMs: _clientTtlMs, ...cleanPayload } = commandPayload
    const cmd = {
      id: commandPayload.id || `cmd-${randomBytes(4).toString('hex')}`,
      createdAt: now,
      queued: !isActivelyOnline,
      ...cleanPayload,
      ...(resolvedApprovalAgentId ? { agentId: resolvedApprovalAgentId } : {}),
      ...(expiresAt > 0 ? { expiresAt } : {}),
      ...(resolvedApprovalCode ? { code: resolvedApprovalCode } : {}),
    }
    if (isApprovalCmd && resolvedApprovalCode) {
      const decision = cmdType === 'approval' ? (commandPayload.allow !== false ? 'approve' : 'deny') : cmdType
      this.approvalLedger.set(`${cleanHostId}:${resolvedApprovalCode}`, {
        actionId: cmd.id,
        hostId: cleanHostId,
        agentId: String(resolvedApprovalAgentId || commandPayload.agentId || ''),
        ...(cmd.ownerMemberId ? { ownerMemberId: String(cmd.ownerMemberId).trim() } : {}),
        code: resolvedApprovalCode,
        decision,
        optionIndex: Number(commandPayload.optionIndex) || 1,
        status: 'settling',
        pulledByHost: false,
        requestedAt: now,
        expiresAt,
        error: '',
      })
    }
    host.commands.push(cmd)
    if (!this.commandOwnersById) this.commandOwnersById = new Map()
    this.commandOwnersById.set(cmd.id, {
      hostId: cleanHostId,
      ownerMemberId: String(cmd.ownerMemberId || '').trim(),
      type: cmdType,
      at: now,
    })
    while (this.commandOwnersById.size > 600) {
      const oldest = this.commandOwnersById.keys().next().value
      if (!oldest) break
      this.commandOwnersById.delete(oldest)
    }
    if (cmd.silentPreview) {
      this.silentPreviewCommandIds = this.silentPreviewCommandIds || new Set()
      this.silentPreviewCommandIds.add(cmd.id)
      if (this.silentPreviewCommandIds.size > 500) {
        const oldest = this.silentPreviewCommandIds.values().next().value
        this.silentPreviewCommandIds.delete(oldest)
      }
    }
    void this.persist()
    this.emitHostCommand(cleanHostId, host.commands.length)
    this.emitStateChange('command_queued')
    const { attachments: rawAttachments, ...echoCmd } = cmd
    return {
      ok: true,
      queued: !isActivelyOnline,
      hostOnline: isActivelyOnline,
      hostLastSeenAgeMs: Number.isFinite(ageMs) ? ageMs : null,
      command:
        Array.isArray(rawAttachments) && rawAttachments.length > 0
          ? { ...echoCmd, attachmentCount: rawAttachments.length }
          : cmd,
    }
  },

  cancelCommand(cmdId) {
    const targetId = String(cmdId ?? '').trim()
    if (!targetId) return { ok: false, error: 'cmdId is required' }
    const now = this.now()
    for (const host of this.hosts.values()) {
      const idx = (host.commands ?? []).findIndex(c => c?.id === targetId)
      if (idx !== -1) {
        const [removed] = host.commands.splice(idx, 1)
        const removedOwner = String(removed?.ownerMemberId || '').trim()
        for (const [k, entry] of this.approvalLedger.entries()) {
          if (
            entry?.actionId === targetId ||
            (removed?.code && k === `${host.hostId}:${String(removed.code).trim().toUpperCase()}` &&
              String(entry?.ownerMemberId || '').trim() === removedOwner)
          ) {
            this.approvalLedger.delete(k)
          }
        }
        const cancelledRes = {
          id: targetId,
          type: removed?.type || '',
          agentId: removed?.agentId || '',
          ...(removedOwner ? { ownerMemberId: removedOwner } : {}),
          ok: false,
          cancelled: true,
          error: '已取消排队中的指令',
          at: now,
        }
        host.recentResults = host.recentResults ?? []
        host.recentResults.push(cancelledRes)
        const storedCancelled = { hostId: host.hostId, ...cancelledRes }
        this.commandResultsById.set(targetId, storedCancelled)
        this.notifyCommandResultWaiters?.(targetId, storedCancelled)
        void this.persist()
        this.emitStateChange('command_cancelled')
        return { ok: true, cancelled: true, commandId: targetId, hostId: host.hostId }
      }
    }
    return { ok: false, error: '该指令已执行或不存在' }
  },

  getCommandResult(cmdId) {
    return this.commandResultsById.get(cmdId) || null
  },

  addSnapshot({ meta = {}, dataBase64 = '', migrationId = '', authHostId = '' } = {}) {
    if (!dataBase64) throw new Error('Snapshot dataBase64 is empty')
    const id = `snap-${this.now().toString(36)}-${randomBytes(8).toString('hex')}`
    const safeMeta = authHostId ? { ...meta, hostId: authHostId } : { ...meta }
    const blobPath = getBlobFilePath(this.stateFile, 'snapshots', id)
    const externalized = blobPath ? writeExternalBlobSync(blobPath, dataBase64) : false
    const entry = {
      id,
      createdAt: this.now(),
      meta: {
        ...safeMeta,
        compressedBytes: Number(safeMeta.compressedBytes) || Buffer.from(dataBase64, 'base64').length,
      },
      ...(externalized ? { blobPath } : { dataBase64 }),
    }
    this.snapshots.set(id, entry)
    while (this.snapshots.size > MAX_SNAPSHOTS) {
      const oldestKey = this.snapshots.keys().next().value
      const evicted = this.snapshots.get(oldestKey)
      if (evicted?.blobPath) unlinkExternalBlobSafe(evicted.blobPath)
      this.snapshots.delete(oldestKey)
    }

    if (migrationId && this.migrations.has(migrationId)) {
      const job = this.migrations.get(migrationId)
      // Prevent cross-host migration hijacking: if uploaded by a host token, it MUST be the migration's sourceHostId
      if (authHostId && job.sourceHostId && job.sourceHostId !== authHostId) {
        return {
          id,
          createdAt: entry.createdAt,
          meta: entry.meta,
          migrationIgnored: true,
        }
      }
      job.snapshotId = id
      job.status = 'importing'
      job.updatedAt = this.now()
      const importQueued = this.queueCommand(job.targetHostId, {
        type: 'import_snapshot',
        snapshotId: id,
        migrationId,
        skipCredentials: job.includeCredentials !== true,
      })
      job.importCommandId = importQueued.command?.id || ''

      if (job.wipeSource) {
        const wipeQueued = this.queueCommand(job.sourceHostId, {
          type: 'wipe_host',
          backupFirst: false,
          keepCredentials: job.keepCredentials !== false,
          migrationId,
        })
        job.wipeCommandId = wipeQueued.command?.id || ''
      }
      if (job.switchFeishu !== false) {
        this.activateHost(job.targetHostId)
      }
    }

    void this.persist()
    return {
      id,
      createdAt: entry.createdAt,
      meta: entry.meta,
    }
  },

  getSnapshot(snapshotId) {
    const entry = this.snapshots.get(snapshotId)
    if (!entry) return null
    if (entry.dataBase64) return entry
    if (entry.blobPath) {
      try {
        const dataBase64 = readFileSync(entry.blobPath, 'utf8')
        return { ...entry, dataBase64 }
      } catch {
        return null
      }
    }
    return entry
  },

  deleteSnapshot(snapshotId) {
    const existing = this.snapshots.get(snapshotId)
    if (existing?.blobPath) unlinkExternalBlobSafe(existing.blobPath)
    const ok = this.snapshots.delete(snapshotId)
    this.schedulePersist()
    return { ok }
  },

  startMigration({
    sourceHostId,
    targetHostId,
    wipeSource = false,
    keepCredentials = true,
    includeCredentials = false,
    switchFeishu = true,
  } = {}) {
    if (!sourceHostId || !targetHostId) {
      return { ok: false, error: '必须选择源电脑和目标电脑' }
    }
    if (sourceHostId === targetHostId) {
      return { ok: false, error: '源电脑与目标电脑不能相同' }
    }
    const source = this.hosts.get(sourceHostId)
    const target = this.hosts.get(targetHostId)
    if (!source) return { ok: false, error: `找不到源电脑: ${sourceHostId}` }
    if (!target) return { ok: false, error: `找不到目标电脑: ${targetHostId}` }

    const migrationId = `mig-${this.now().toString(36)}-${randomBytes(3).toString('hex')}`
    const job = {
      id: migrationId,
      sourceHostId,
      sourceHostName: source.hostName || sourceHostId,
      targetHostId,
      targetHostName: target.hostName || targetHostId,
      wipeSource: Boolean(wipeSource),
      keepCredentials: keepCredentials !== false,
      includeCredentials: Boolean(includeCredentials),
      switchFeishu: switchFeishu !== false,
      status: 'exporting',
      snapshotId: '',
      exportCommandId: '',
      importCommandId: '',
      wipeCommandId: '',
      error: '',
      createdAt: this.now(),
      updatedAt: this.now(),
    }
    this.migrations.set(migrationId, job)
    while (this.migrations.size > 30) {
      const oldestMig = this.migrations.keys().next().value
      if (!oldestMig) break
      this.migrations.delete(oldestMig)
    }

    const queued = this.queueCommand(sourceHostId, {
      type: 'export_snapshot',
      migrationId,
      includeCredentials: job.includeCredentials,
      note: `迁移 ${job.sourceHostName} -> ${job.targetHostName}`,
    })
    job.exportCommandId = queued.command?.id || ''

    void this.persist()
    return { ok: true, migration: job }
  },

  onCommandResult(hostId, res = {}) {
    this._cachedFullStateFull = null
    this._cachedFullStateLite = null
    const now = this.now()
    const host = this.hosts.get(hostId)
    const cmdOwnerMeta = res?.id ? this.commandOwnersById?.get(String(res.id)) : null
    const ownerMemberId = String(res?.ownerMemberId || cmdOwnerMeta?.ownerMemberId || '').trim()
    if (res.type === 'new_session' && res.ok && res.agentId && ownerMemberId) {
      this.setSessionOwner?.(hostId, res.agentId, ownerMemberId)
    }
    if (res.type === 'revert_to_step' && res.ok && res.agentId) {
      this.fullTranscriptCache.delete(`${hostId}:${res.agentId}`)
      this.transcriptStore?.delete(hostId, res.agentId)
    }
    if (res.type === 'load_full_transcript' && res.ok && res.agentId && Array.isArray(res.transcript)) {
      const liveTask = (host?.bridgeState?.tasks || []).find(t => t?.id === res.agentId)
      const cacheKey = `${hostId}:${res.agentId}`
      this.fullTranscriptCache.delete(cacheKey)
      this.fullTranscriptCache.set(cacheKey, {
        at: now,
        sessionRev: liveTask?.sessionRev || '',
        totalCount: Number(res.totalCount) || res.transcript.length,
        transcript: res.transcript,
      })
      this.transcriptStore?.put(hostId, res.agentId, {
        transcript: res.transcript,
        sessionRev: liveTask?.sessionRev || '',
        totalCount: Number(res.totalCount) || res.transcript.length,
        at: now,
        force: true,
      })
      while (this.fullTranscriptCache.size > 80) {
        const oldestKey = this.fullTranscriptCache.keys().next().value
        if (!oldestKey) break
        this.fullTranscriptCache.delete(oldestKey)
      }
      // Also heal truncated liveTask.transcript directly so SSE deltas & persisted snapshots carry the full reply immediately
      if (liveTask && res.transcript.length > 0) {
        const liveTr = Array.isArray(liveTask.transcript) ? liveTask.transcript : []
        const getLastAsstLen = tr => {
          for (let i = tr.length - 1; i >= 0; i -= 1) {
            if (tr[i]?.role === 'assistant' && typeof tr[i]?.text === 'string') return tr[i].text.length
          }
          return 0
        }
        const getTotalLen = tr => tr.reduce((s, m) => s + (typeof m?.text === 'string' ? m.text.length : 0), 0)
        const slice14 = res.transcript.slice(-14)
        if (
          slice14.length > liveTr.length ||
          getLastAsstLen(slice14) > getLastAsstLen(liveTr) ||
          getTotalLen(slice14) > getTotalLen(liveTr)
        ) {
          liveTask.transcript = slice14
          liveTask.totalTranscriptCount = Math.max(Number(res.totalCount) || 0, Number(liveTask.messageCount) || 0, res.transcript.length)
          liveTask.wireTruncated = false
          liveTask.historyTextTruncated = false
        }
      }
    }
    if (res.type === 'approve' || res.type === 'deny' || res.type === 'approval' || res.code) {
      const code = String(res.code || '').trim().toUpperCase()
      let ledgerEntry = null
      if (res.id) {
        for (const entry of this.approvalLedger.values()) {
          if (entry.hostId === hostId && entry.actionId === res.id) {
            ledgerEntry = entry
            break
          }
        }
      }
      if (!ledgerEntry && code) {
        const byCode = this.approvalLedger.get(`${hostId}:${code}`)
        // Only settle by code when res.id is absent or matches the active actionId (never let a stale result settle a newer actionId)
        if (byCode && (!res.id || !byCode.actionId || byCode.actionId === res.id)) {
          ledgerEntry = byCode
        }
      }
      if (ledgerEntry) {
        if (res.ok !== false) {
          ledgerEntry.status = 'settled'
          ledgerEntry.settledAt = now
          ledgerEntry.expiresAt = now + APPROVAL_SETTLED_COOL_MS
          ledgerEntry.error = ''
        } else {
          ledgerEntry.status = 'failed'
          ledgerEntry.failedAt = now
          ledgerEntry.expiresAt = now + 60_000
          ledgerEntry.error = String(res.error || res.message || '电脑端执行审批失败')
        }
      }
    }
    if (host) {
      if (res.ok !== false && res.permissionPolicy && typeof res.permissionPolicy === 'object') {
        host.bridgeState = host.bridgeState && typeof host.bridgeState === 'object'
          ? host.bridgeState
          : { tasks: [], approvals: [], workspaces: [] }
        const prevUpdatedAt = Number(host.bridgeState.permissionPolicy?.updatedAt || 0)
        const nextUpdatedAt = Number(res.permissionPolicy.updatedAt || 0)
        if (nextUpdatedAt >= prevUpdatedAt) {
          host.bridgeState.permissionPolicy = res.permissionPolicy
        }
      }
      const resOwnerMemberId = String(res.ownerMemberId || '').trim()
      if (res.type === 'list_files' && res.ok) {
        if (!resOwnerMemberId) {
          host.lastFsListing = {
            at: this.now(),
            agentId: res.agentId || '',
            rootCwd: res.rootCwd,
            subDir: res.subDir,
            entries: res.entries,
          }
        }
      } else if (res.type === 'read_file' && res.ok) {
        const at = this.now()
        const isSilent = Boolean(
          res.silentPreview || (res.id && this.silentPreviewCommandIds && this.silentPreviewCommandIds.has(res.id)),
        )
        if (res.id && this.silentPreviewCommandIds) {
          this.silentPreviewCommandIds.delete(res.id)
        }
        const sanitized = this.sanitizeFilePreviewForState(
          hostId,
          {
            at,
            agentId: res.agentId || '',
            ...(resOwnerMemberId ? { ownerMemberId: resOwnerMemberId } : {}),
            relPath: res.relPath,
            name: res.name,
            ext: res.ext,
            size: res.size,
            kind: res.kind,
            mime: res.mime || res.mimeType,
            content: res.content,
            dataBase64: res.dataBase64,
          },
          { silentPreview: isSilent || Boolean(resOwnerMemberId), ownerMemberId: resOwnerMemberId },
        )
        if (!isSilent && !resOwnerMemberId) {
          host.lastFilePreview = sanitized
        }
      } else if (res.type === 'share_session' && res.ok) {
        host.lastShareResult = {
          at: this.now(),
          shareId: res.shareId,
          shareUrl: res.shareUrl,
          title: res.title,
        }
      }
    }

    for (const job of this.migrations.values()) {
      if (job.status === 'completed' || job.status === 'failed') continue
      if (res.id === job.exportCommandId && (!job.sourceHostId || hostId === job.sourceHostId) && !res.ok) {
        job.status = 'failed'
        job.error = res.error || '源电脑导出快照失败'
        job.updatedAt = this.now()
      } else if (res.id === job.importCommandId && (!job.targetHostId || hostId === job.targetHostId)) {
        if (res.ok) {
          job.status = 'completed'
          job.updatedAt = this.now()
        } else {
          job.status = 'failed'
          job.error = res.error || '目标电脑恢复快照失败'
          job.updatedAt = this.now()
        }
      }
    }
  },
}
