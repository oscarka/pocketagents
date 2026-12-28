import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import {
  PAIRING_ALPHABET,
  PAIRING_MAX_FAILS_PER_WINDOW,
  PAIRING_RATE_WINDOW_MS,
} from './constants.js'

export const hostEnrollmentMethods = {
  computeHostFingerprint(record) {
    const b = this.reconcileBridgeStateApprovals(record?.hostId || '', record?.bridgeState ?? {})
    const tasksSig = Array.isArray(b.tasks)
      ? b.tasks
        .map(t => {
          const tr = Array.isArray(t.transcript) ? t.transcript : []
          const last = tr.at(-1)
          const pte = Array.isArray(t.pluginToolEvents) ? t.pluginToolEvents : []
          const lastPte = pte.at(-1)
          return `${t.id}:${t.title || ''}:${t.pinned ? 1 : 0}:${t.status || ''}:${t.turnState || ''}:${t.sessionRev || ''}:${(t.lastOutput || '').slice(0, 120)}:${t.runningSummary || ''}:${tr.length}:${last?.role || ''}:${(last?.text || '').length}:${(last?.text || '').slice(-40)}:${(last?.thinking || '').length}:${(last?.tools || []).length}:${(t.changedFiles || []).length}:${(t.artifacts || []).length}:${pte.length}:${lastPte?.at || ''}:${lastPte?.tool || ''}:${lastPte?.result?.status || ''}:${Array.isArray(lastPte?.result?.items) ? lastPte.result.items.length : 0}:${Array.isArray(lastPte?.result?.canvas_nodes) ? lastPte.result.canvas_nodes.length : 0}:${Array.isArray(lastPte?.result?.projects) ? lastPte.result.projects.length : 0}:${lastPte?.result?.topic?.status || ''}:${lastPte?.result?.topic?.current_round ?? ''}:${lastPte?.result?.verdict || ''}:${lastPte?.result?.video?.ok ? 1 : 0}:${lastPte?.result?.screenshot_count || 0}`
        })
        .join('|')
      : ''
    const appSig = Array.isArray(b.approvals)
      ? b.approvals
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
          return `${a.code}:${a.kind || ''}:${Array.isArray(a.questions) ? a.questions.length : 0}:${a.promptTitle || ''}:${String(a.commandLine || '').length}:${optSig}:${qSig}:${Boolean(a.settling)}:${a.lastError || ''}`
        })
        .join('|')
      : ''
    const fsSig = `${record?.lastFsListing?.at || 0}:${record?.lastFilePreview?.at || 0}:${record?.lastShareResult?.at || 0}`
    const pluginsSig = Array.isArray(b.antigravityPlugins)
      ? b.antigravityPlugins.map(p => `${p.dir}:${p.enabled ? 1 : 0}:${p.version || ''}`).join('|')
      : ''
    const paPluginsSig = Array.isArray(b.pocketagentsPlugins)
      ? b.pocketagentsPlugins.map(p => `${p.id}:${p.enabled ? 1 : 0}:${p.installedSha || ''}:${p.version || ''}:${(p.prerequisiteChecks || []).map(c => `${c.id}=${c.ok ? 1 : 0}`).join(',')}`).join('|')
      : ''
    const agySt = b.antigravityStatus
    const agyStatusSig = agySt
      ? `${agySt.mode || ''}:${agySt.hasCli ? 1 : 0}:${agySt.cliAuthenticated === true ? 1 : agySt.cliAuthenticated === false ? 0 : -1}:${agySt.installing ? 1 : 0}:${agySt.installError || ''}`
      : ''
    // Track ONLY coarse battery percent + AC state (never jittery minute estimates or RTT)
    // so plug/unplug and 1% drops propagate promptly without extra SSE traffic or phone battery drain.
    const pwr = b.systemTelemetry?.power
    const powerSig = pwr
      ? `${pwr.hasBattery ? 1 : 0}:${pwr.acPower ? 1 : 0}:${pwr.percent ?? ''}`
      : ''
    const raw = `${record?.hostName || ''}:${record?.trust?.status || ''}:${b.agentVersion || ''}:${Boolean(b.remoteActive)}:${Boolean(b.feishuConnected)}:${tasksSig}#${appSig}#${fsSig}#${pluginsSig}#${paPluginsSig}#${agyStatusSig}#${powerSig}`
    return createHash('sha1').update(raw).digest('hex')
  },

  manageHostTrust(hostId, { action = 'pin' } = {}) {
    const record = this.hosts.get(hostId)
    if (!record) return { ok: false, error: `Host not found: ${hostId}` }
    const now = this.now()
    if (action === 'revoke' || action === 'revoke_token') {
      record.hostToken = ''
      record.hostTokenPreview = ''
      record.hostTokenRevokedAt = now
      record.trust = {
        ...(record.trust ?? {}),
        status: 'revoked',
        revokedAt: now,
      }
      if (this.activeHostId === hostId) {
        const nextHost = [...this.hosts.values()].find(h => h.hostId !== hostId && h.trust?.status !== 'revoked')
        this.activeHostId = nextHost?.hostId || ''
      }
      void this.persist()
      return { ok: true, hostId, trust: record.trust, tokenRevoked: true }
    }
    if (action === 'rotate_token') {
      const hostToken = this.issueSignedHostToken(hostId)
      record.hostToken = hostToken
      record.hostTokenCreatedAt = now
      record.hostTokenPreview = `${hostToken.slice(0, 8)}...${hostToken.slice(-4)}`
      void this.persist()
      return {
        ok: true,
        hostId,
        hostToken,
        hostTokenPreview: record.hostTokenPreview,
      }
    }
    if (action === 'reset_pin' || action === 'unrevoke') {
      record.trust = {
        status: 'unpinned',
        pinnedPublicKey: '',
        pinnedFingerprint: '',
        resetAt: now,
      }
      void this.persist()
      return { ok: true, hostId, trust: record.trust }
    }
    if (action === 'pin') {
      record.trust = {
        status: 'pinned',
        pinnedPublicKey: record.identity?.publicKey || record.trust?.pinnedPublicKey || '',
        pinnedFingerprint: record.identity?.fingerprint || record.trust?.pinnedFingerprint || '',
        pinnedAt: now,
      }
      void this.persist()
      return { ok: true, hostId, trust: record.trust }
    }
    return { ok: false, error: `Unknown trust action: ${action}` }
  },

  getOrCreateEnrollmentCode({ ttlMs = 15 * 60_000, forceNew = false } = {}) {
    const now = this.now()
    if (
      !forceNew &&
      this.enrollment &&
      !this.enrollment.revoked &&
      this.enrollment.expiresAt > now
    ) {
      return {
        code: this.enrollment.code,
        createdAt: this.enrollment.createdAt,
        expiresAt: this.enrollment.expiresAt,
        joinedCount: this.enrollment.joinedCount || 0,
        joinedHostIds: [...(this.enrollment.joinedHostIds || [])],
      }
    }
    let raw = ''
    for (let i = 0; i < 8; i += 1) {
      raw += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)]
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`
    this.enrollment = {
      code: formatted,
      createdAt: now,
      expiresAt: now + ttlMs,
      joinedCount: 0,
      joinedHostIds: [],
      failedAttempts: 0,
      revoked: false,
    }
    void this.persist()
    return {
      code: this.enrollment.code,
      createdAt: this.enrollment.createdAt,
      expiresAt: this.enrollment.expiresAt,
      joinedCount: 0,
      joinedHostIds: [],
    }
  },

  joinHostWithCode({
    code = '',
    hostId = '',
    hostName = '',
    platform = '',
    arch = '',
    identity = null,
    clientKey = 'global',
  } = {}) {
    const now = this.now()
    const bucketKey = `join:${String(clientKey || 'global').trim() || 'global'}`
    const bucket = (this.pairingFailBuckets.get(bucketKey) || []).filter(ts => now - ts < PAIRING_RATE_WINDOW_MS)
    if (bucket.length >= PAIRING_MAX_FAILS_PER_WINDOW) {
      this.pairingFailBuckets.set(bucketKey, bucket)
      return { ok: false, rateLimited: true, statusCode: 429, error: '尝试次数过多，请 1 分钟后再试' }
    }

    const recordFail = () => {
      bucket.push(now)
      this.pairingFailBuckets.set(bucketKey, bucket)
      if (this.pairingFailBuckets.size > 2000) {
        const oldestKey = this.pairingFailBuckets.keys().next().value
        this.pairingFailBuckets.delete(oldestKey)
      }
      if (this.enrollment && !this.enrollment.revoked) {
        this.enrollment.failedAttempts = (this.enrollment.failedAttempts || 0) + 1
        if (this.enrollment.failedAttempts >= 8) {
          this.enrollment.revoked = true
        }
        void this.persist()
      }
    }

    const normalizedInput = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (!normalizedInput) {
      recordFail()
      return { ok: false, statusCode: 401, error: '配对码不能为空' }
    }
    if (!this.enrollment || this.enrollment.revoked) {
      recordFail()
      return { ok: false, statusCode: 401, error: '配对码无效或已失效，请在控制台刷新配对码' }
    }
    if (now > this.enrollment.expiresAt) {
      recordFail()
      return { ok: false, statusCode: 401, error: '配对码已过期，请在控制台刷新配对码' }
    }
    const normalizedExpected = String(this.enrollment.code).toUpperCase().replace(/[^A-Z0-9]/g, '')
    const a = Buffer.from(normalizedInput)
    const b = Buffer.from(normalizedExpected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      recordFail()
      return { ok: false, statusCode: 401, error: '配对码不正确' }
    }

    const rawId = String(hostId || hostName || `mac-${randomBytes(3).toString('hex')}`)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-_]/g, '')
    const cleanHostId = rawId || `mac-${randomBytes(3).toString('hex')}`
    const cleanHostName = String(hostName || cleanHostId).trim() || cleanHostId
    const hostToken = this.issueSignedHostToken(cleanHostId)
    const hostTokenPreview = `${hostToken.slice(0, 8)}...${hostToken.slice(-4)}`

    const existing = this.hosts.get(cleanHostId)
    if (
      existing
      && existing.hostToken
      && existing.trust?.status !== 'revoked'
      && existing.trust?.status !== 'pending_approval'
    ) {
      const existingPub = String(existing.trust?.pinnedPublicKey || existing.identity?.publicKey || '').trim()
      const incomingPub = String(identity?.publicKey || '').trim()
      const sameKnownIdentity = Boolean(existingPub && incomingPub && existingPub === incomingPub)
      if (this.deviceApprovalEnabled || !sameKnownIdentity) {
        return {
          ok: false,
          statusCode: 409,
          error: `电脑 ${cleanHostId} 已绑定受信任凭证；为防越权接管，请先在手机「设备与设置」吊销旧凭证后再重新接入`,
        }
      }
    }
    const record = existing ?? {
      hostId: cleanHostId,
      hostName: cleanHostName,
      platform: String(platform || ''),
      arch: String(arch || ''),
      identity: null,
      trust: { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' },
      lastSeen: now,
      dshStats: {},
      bridgeState: { tasks: [], approvals: [], workspaces: [] },
      commands: [],
      recentResults: [],
    }
    record.hostName = cleanHostName
    if (platform) record.platform = String(platform)
    if (arch) record.arch = String(arch)
    if (identity && typeof identity === 'object' && identity.publicKey) {
      record.identity = {
        publicKey: String(identity.publicKey).slice(0, 256),
        fingerprint: String(identity.fingerprint || '').slice(0, 128),
      }
    }
    record.lastSeen = now
    record.hostToken = hostToken
    record.hostTokenCreatedAt = now
    record.hostTokenPreview = hostTokenPreview
    const needsHostApproval = Boolean(this.deviceApprovalEnabled)
    if (needsHostApproval) {
      record.trust = {
        status: 'pending_approval',
        pinnedPublicKey: '',
        pinnedFingerprint: '',
        requestedAt: now,
        ip: String(clientKey || '').slice(0, 64),
      }
    } else if (record.trust?.status === 'revoked') {
      record.trust = { status: 'unpinned', pinnedPublicKey: '', pinnedFingerprint: '' }
    }
    this.hosts.set(cleanHostId, record)
    if (!this.activeHostId && !needsHostApproval) {
      this.activeHostId = cleanHostId
    }

    if (needsHostApproval) {
      void this.broadcastWebPush({
        title: '💻 新电脑请求接入总控台',
        body: `电脑「${cleanHostName}」（IP ${clientKey || 'unknown'}）尝试接入，请在手机上点击「允许接入」或「拒绝」。`,
        tag: `dsh-host-join-${cleanHostId}`,
        badgeCount: 1,
        data: {
          type: 'host_join_pending',
          hostId: cleanHostId,
          url: '/',
        },
      })
    }

    if (!Array.isArray(this.enrollment.joinedHostIds)) {
      this.enrollment.joinedHostIds = []
    }
    if (!this.enrollment.joinedHostIds.includes(cleanHostId)) {
      this.enrollment.joinedHostIds.push(cleanHostId)
    }
    this.enrollment.joinedCount = this.enrollment.joinedHostIds.length
    this.pairingFailBuckets.delete(bucketKey)
    void this.persist()
    this.emitStateChange('host_joined')

    return {
      ok: true,
      pendingApproval: needsHostApproval,
      hostId: cleanHostId,
      hostName: cleanHostName,
      hostToken,
      hostTokenPreview,
      joinedCount: this.enrollment.joinedCount,
      expiresAt: this.enrollment.expiresAt,
    }
  },

  verifyHostCredential(hostId, candidateToken, { allowPending = false } = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    const candidate = String(candidateToken ?? '').trim()
    if (!candidate) return false
    if (this.revokedHostTokens.has(candidate)) return false
    const isAllowedTrust = status =>
      status !== 'revoked' && (allowPending || status !== 'pending_approval')
    if (!cleanHostId) {
      for (const h of this.hosts.values()) {
        if (h.hostToken && isAllowedTrust(h.trust?.status)) {
          const a = Buffer.from(candidate)
          const b = Buffer.from(String(h.hostToken))
          if (a.length === b.length && timingSafeEqual(a, b)) return true
        }
      }
      return false
    }
    const record = this.hosts.get(cleanHostId)
    if (record) {
      if (!isAllowedTrust(record.trust?.status)) return false
      if (!record.hostToken) return false
      const a = Buffer.from(candidate)
      const b = Buffer.from(String(record.hostToken))
      if (a.length !== b.length) return false
      return timingSafeEqual(a, b)
    }
    // Under Zero-Trust Device Approval, never auto-trust unknown hosts via stateless token recovery
    if (this.deviceApprovalEnabled) return false
    // Stateless container cold-start recovery (e.g. Cloud Run redeploy):
    // ONLY accept cryptographically HMAC-signed host tokens bound to BOTH this Hub's secret and this exact hostId.
    if (this.verifySignedHostToken(cleanHostId, candidate)) {
      for (const h of this.hosts.values()) {
        if (h.hostToken === candidate && h.hostId !== cleanHostId) {
          return false
        }
      }
      return true
    }
    return false
  },

  resolveAuthenticatedHostId(candidateToken, claimedHostId = '') {
    const candidate = String(candidateToken ?? '').trim()
    const cleanClaimed = String(claimedHostId ?? '').trim()
    if (!candidate || this.revokedHostTokens.has(candidate)) return ''
    if (cleanClaimed) {
      return this.verifyHostCredential(cleanClaimed, candidate) ? cleanClaimed : ''
    }
    for (const h of this.hosts.values()) {
      if (h.hostToken && h.trust?.status !== 'revoked' && h.trust?.status !== 'pending_approval') {
        const a = Buffer.from(candidate)
        const b = Buffer.from(String(h.hostToken))
        if (a.length === b.length && timingSafeEqual(a, b)) {
          return h.hostId
        }
      }
    }
    return ''
  },

  createPairingCode({ hostId = '', ttlMs = 5 * 60_000, memberId = '' } = {}) {
    const now = this.now()
    for (const [k, v] of this.pairingCodes) {
      if (now > v.expiresAt) this.pairingCodes.delete(k)
    }
    let code = ''
    for (let i = 0; i < 6; i += 1) {
      code += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)]
    }
    const cleanMemberId = String(memberId ?? '').trim()
    const entry = {
      code,
      hostId: hostId || this.activeHostId || '',
      ...(cleanMemberId ? { memberId: cleanMemberId, role: 'member' } : { role: 'admin' }),
      createdAt: now,
      expiresAt: now + ttlMs,
      failedAttempts: 0,
    }
    this.pairingCodes.set(code, entry)
    return entry
  },

  exchangePairingCode(code, { clientKey = 'global' } = {}) {
    const now = this.now()
    const bucketKey = String(clientKey || 'global').trim() || 'global'
    const bucket = (this.pairingFailBuckets.get(bucketKey) || []).filter(ts => now - ts < PAIRING_RATE_WINDOW_MS)
    if (bucket.length >= PAIRING_MAX_FAILS_PER_WINDOW) {
      this.pairingFailBuckets.set(bucketKey, bucket)
      return { ok: false, rateLimited: true, error: '尝试次数过多，请 1 分钟后再试' }
    }

    const recordFail = () => {
      bucket.push(now)
      this.pairingFailBuckets.set(bucketKey, bucket)
      for (const [k, v] of this.pairingCodes) {
        v.failedAttempts = (v.failedAttempts || 0) + 1
        // Protect 30-minute family member invite codes from being wiped out by 5-10 unrelated wrong guesses
        const maxMisses = v?.role === 'member' ? PAIRING_MAX_FAILS_PER_WINDOW * 5 : PAIRING_MAX_FAILS_PER_WINDOW
        if (v.failedAttempts >= maxMisses) {
          this.pairingCodes.delete(k)
        }
      }
    }

    const clean = String(code ?? '').trim().toUpperCase()
    if (!clean) {
      recordFail()
      return { ok: false, error: '配对码不能为空' }
    }
    const entry = this.pairingCodes.get(clean)
    if (!entry) {
      recordFail()
      return { ok: false, error: '配对码无效或已使用' }
    }
    this.pairingCodes.delete(clean)
    if (now > entry.expiresAt) {
      recordFail()
      return { ok: false, error: '配对码已过期' }
    }
    this.pairingFailBuckets.delete(bucketKey)
    return {
      ok: true,
      hostId: entry.hostId || this.activeHostId,
      role: entry.memberId ? 'member' : 'admin',
      ...(entry.memberId ? { memberId: entry.memberId } : {}),
      pairedAt: now,
    }
  },

  postSignalingMessage({ targetId, fromId = 'client', type = 'signal.offer', payload = {} } = {}) {
    const target = String(targetId ?? '').trim()
    if (!target) return { ok: false, error: 'targetId is required' }
    const now = this.now()
    for (const [k, msgs] of this.signalingMailboxes.entries()) {
      const fresh = msgs.filter(m => now - (m.at || 0) < 2 * 60_000)
      if (fresh.length === 0) this.signalingMailboxes.delete(k)
      else if (fresh.length !== msgs.length) this.signalingMailboxes.set(k, fresh)
    }
    const list = this.signalingMailboxes.get(target) ?? []
    const envelope = {
      id: `sig-${randomBytes(4).toString('hex')}`,
      targetId: target,
      fromId,
      type,
      payload,
      at: now,
    }
    list.push(envelope)
    if (list.length > 50) list.shift()
    this.signalingMailboxes.set(target, list)
    while (this.signalingMailboxes.size > 200) {
      const oldestKey = this.signalingMailboxes.keys().next().value
      this.signalingMailboxes.delete(oldestKey)
    }
    return { ok: true, envelope }
  },

  pullSignalingMessages(targetId) {
    const target = String(targetId ?? '').trim()
    const messages = this.signalingMailboxes.get(target) ?? []
    this.signalingMailboxes.delete(target)
    return { ok: true, targetId: target, messages }
  },

  getTurnCredentials({
    turnUrls = process.env.TURN_URLS ? process.env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean) : [],
    turnSecret = process.env.TURN_SECRET || this._ephemeralTurnSecret || (this._ephemeralTurnSecret = randomBytes(24).toString('hex')),
    ttlSeconds = 3600,
  } = {}) {
    const safeTtl = Math.max(60, Math.min(3600, Number(ttlSeconds) || 3600))
    const expiry = Math.floor(this.now() / 1000) + safeTtl
    const username = `${expiry}:dsh-peer`
    const credential = createHmac('sha1', turnSecret).update(username).digest('base64')
    const iceServers = [
      { urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] },
    ]
    if (turnUrls.length > 0) {
      iceServers.push({
        urls: turnUrls,
        username,
        credential,
      })
    }
    return {
      ok: true,
      ttlSeconds: safeTtl,
      username,
      credential,
      iceServers,
    }
  },
}
