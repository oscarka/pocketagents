import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { generateOrLoadVapidKeys, sendWebPushNotification } from './web-push.js'
import { getApnsPublicStatus, sendApnsNotification } from './apns-push.js'
import { formatWebPushNotification, shouldSuppressTaskPush } from './push-formatter.js'

const ONLINE_TTL_MS = 60_000
const ACTIVE_HEARTBEAT_WINDOW_MS = 60_000
const DEFAULT_COMMAND_TTL_MS = 10 * 60_000
const INLINE_TEXT_PREVIEW_MAX_CHARS = 16_384
const FILE_PREVIEW_BLOB_TTL_MS = 6 * 60 * 60_000
const PAIRING_RATE_WINDOW_MS = 60_000
const PAIRING_MAX_FAILS_PER_WINDOW = 10
const MAX_SNAPSHOTS = 15
const MAX_SHARES = 50
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const APPROVAL_SETTLING_TTL_MS = 45_000
const APPROVAL_SETTLED_COOL_MS = 15_000

export class HubCore {
  constructor({
    stateFile = '',
    now = () => Date.now(),
    pushFetch = globalThis.fetch,
    apnsSender = sendApnsNotification,
    apnsConfig = null,
    buildInfo = null,
    tokenSecret = '',
    deviceApprovalEnabled = false,
    persistDebounceMs = 4000,
    completionPushDebounceMs = 0,
  } = {}) {
    this.stateFile = stateFile
    this.now = now
    this.pushFetch = pushFetch
    this.apnsSender = apnsSender
    this.apnsConfig = apnsConfig
    this.buildInfo = buildInfo
    this.tokenSecret = String(tokenSecret ?? '').trim()
    this.persistDebounceMs = Math.max(0, Number(persistDebounceMs) || 0)
    this.completionPushDebounceMs = Math.max(0, Number(completionPushDebounceMs) || 0)
    this._persistTimer = null
    this.mediaSeed = randomBytes(32).toString('hex')
    this.activeHostId = ''
    this.hosts = new Map()
    this.snapshots = new Map()
    this.migrations = new Map()
    this.shares = new Map()
    this.pairingCodes = new Map()
    this.pairingFailBuckets = new Map()
    this.enrollment = null
    this.filePreviewBlobs = new Map()
    this.filePreviewHistory = new Map()
    this.signalingMailboxes = new Map()
    this.commandResultsById = new Map()
    this.approvalLedger = new Map()
    this.totalCommandsExecuted = 0
    this.vapidKeys = generateOrLoadVapidKeys()
    this.pushSubscriptions = new Map()
    this.apnsDevices = new Map()
    this.unsubscribedEndpoints = new Set()
    this.pushedApprovalCodes = new Set()
    this.pendingApprovalPushTimers = new Map()
    this.pendingCompletionPushTimers = new Map()
    this.pushedCompletionSigs = new Map()
    this.sessionReadState = new Map()
    this.sessionPinState = new Map()
    this.lastObservedHarnessPin = new Map()
    this.hostTaskStates = new Map()
    this.lastObservedConclusionSigs = new Map()
    this.pushHistory = []
    this.securityEvents = []
    this.securityIpHits = new Map()
    this.securityAlertCooldowns = new Map()
    this.securityGlobalPushTimes = []
    this.mfaPushWindowByIp = new Map()
    this.revokedHostTokens = new Set()
    this.deviceApprovalEnabled = Boolean(deviceApprovalEnabled)
    this.trustedDevices = new Map()
    this.pendingDeviceLogins = new Map()
    this.sseListeners = new Set()
    this.hostCommandListeners = new Set()
    this.hostFsListeners = new Set()
    this.hostFsAbortListeners = new Set()
    this.fullTranscriptCache = new Map()
    this.pendingFsRequests = new Map()
    this.fsHotCache = new Map()
    this.mediaStreamCache = new Map()
    this.mediaStreamCacheBytes = 0
    this.mediaStreamCacheMaxBytes = 24 * 1024 * 1024
    this.mediaStreamCacheMaxEntries = 60
    this.hlsSegmentCache = new Map()
    this.hlsSegmentCacheBytes = 0
    this.hlsSegmentCacheMaxBytes = 32 * 1024 * 1024
    this.hlsSegmentCacheMaxEntries = 120
    this.lastHostLivenessSig = new Map()
    this.stateSeq = 1
    this._persistInFlight = null
    this._persistQueued = false
  }

  setTokenSecret(secret = '', { rotateSeed = false } = {}) {
    this.tokenSecret = String(secret ?? '').trim()
    if (rotateSeed) {
      this.mediaSeed = randomBytes(32).toString('hex')
      void this.persist()
    }
  }

  getPrimaryMediaTicketKey() {
    const signingExtra = String(process.env.HUB_SIGNING_SECRET || '').trim()
    // Bind persisted mediaSeed whenever stateful, Zero-Trust Device Approval is enabled, or HUB_SIGNING_SECRET is configured
    // so a leaked HUB_TOKEN alone can NEVER forge mediaTickets offline.
    const bindSeed = Boolean(this.deviceApprovalEnabled || this.stateFile || signingExtra)
    if (this.tokenSecret) {
      const ctx = bindSeed ? `dsh-media-ticket-v2:${this.mediaSeed}:${signingExtra}` : 'dsh-media-ticket-v1'
      return createHmac('sha256', this.tokenSecret).update(ctx).digest()
    }
    return Buffer.from(this.mediaSeed, 'hex')
  }

  recordSecurityEvent({
    kind = 'unauth_api_scan',
    severity = 'warn',
    ip = 'unknown',
    method = 'GET',
    path = '',
    status = 401,
    detail = '',
    pushImmediately = false,
  } = {}) {
    const now = this.now()
    const cleanIp = String(ip || 'unknown').trim().slice(0, 80) || 'unknown'
    const cleanKind = String(kind || 'unauth_api_scan').trim().slice(0, 40)
    // Strip sensitive query tokens/tickets from logged paths so security logs never persist credentials
    const cleanPath = String(path || '')
      .replace(/([?&](?:token|mt|key)=)[^&\s]+/gi, '$1[REDACTED]')
      .slice(0, 200)
    const cleanDetail = String(detail || '').slice(0, 180)

    // Track rolling 2-minute hit burst per IP to detect scanners & brute-force without noisy single-miss false positives
    const windowMs = 2 * 60_000
    const prevHits = (this.securityIpHits.get(cleanIp) || []).filter(ts => now - ts < windowMs)
    prevHits.push(now)
    this.securityIpHits.set(cleanIp, prevHits)
    if (this.securityIpHits.size > 500) {
      const oldestIp = this.securityIpHits.keys().next().value
      this.securityIpHits.delete(oldestIp)
    }

    const highSignalKind =
      cleanKind === 'forged_host_token' ||
      cleanKind === 'sensitive_path_probe' ||
      cleanKind === 'auth_bruteforce'
    const isBurstScan = prevHits.length >= 3
    if (!highSignalKind && !isBurstScan && !pushImmediately) {
      return { recorded: false, alerted: false, burstCount: prevHits.length }
    }

    const cleanMethod = String(method || 'GET').toUpperCase().slice(0, 12)
    const lastEntry = this.securityEvents[this.securityEvents.length - 1]
    let entry
    if (
      !pushImmediately &&
      lastEntry &&
      lastEntry.ip === cleanIp &&
      lastEntry.kind === cleanKind &&
      lastEntry.path === cleanPath &&
      now - lastEntry.at < 30_000
    ) {
      lastEntry.at = now
      lastEntry.burstCount = prevHits.length
      if (cleanDetail) lastEntry.detail = cleanDetail
      entry = lastEntry
    } else {
      entry = {
        id: `sec-${now.toString(36)}-${randomBytes(3).toString('hex')}`,
        at: now,
        kind: cleanKind,
        severity: highSignalKind ? 'high' : severity,
        ip: cleanIp,
        method: cleanMethod,
        path: cleanPath,
        status: Number(status) || 401,
        detail: cleanDetail,
        burstCount: prevHits.length,
      }
      this.securityEvents.push(entry)
      if (this.securityEvents.length > 100) {
        this.securityEvents.splice(0, this.securityEvents.length - 100)
      }
    }

    const cooldownKey = `${cleanIp}:${cleanKind}`
    const cooldownMs = 5 * 60_000
    const lastAlertAt = this.securityAlertCooldowns.get(cooldownKey) || 0
    this.securityGlobalPushTimes = (this.securityGlobalPushTimes || []).filter(ts => now - ts < cooldownMs)
    const underGlobalPushCap = this.securityGlobalPushTimes.length < 8
    let alerted = false
    if (underGlobalPushCap && (pushImmediately || now - lastAlertAt >= cooldownMs)) {
      this.securityGlobalPushTimes.push(now)
      this.securityAlertCooldowns.set(cooldownKey, now)
      if (this.securityAlertCooldowns.size > 500) {
        const oldestKey = this.securityAlertCooldowns.keys().next().value
        this.securityAlertCooldowns.delete(oldestKey)
      }
      const kindLabels = {
        forged_host_token: '伪造主机令牌攻击',
        sensitive_path_probe: '敏感凭证路径探测',
        auth_bruteforce: '密码暴力破解拦截',
        unauth_api_scan: '高频未授权接口扫描',
      }
      const label = kindLabels[cleanKind] || '异常访问拦截'
      alerted = true
      void this.broadcastWebPush({
        title: `🚨 安全警报：拦截到${label}`,
        body: `来源 IP ${cleanIp} 请求 ${entry.method} ${cleanPath}（已返回 ${entry.status}，2 分钟内累计 ${prevHits.length} 次）${cleanDetail ? ` · ${cleanDetail}` : ''}`,
        tag: `dsh-sec-${cleanKind}-${cleanIp}`,
        badgeCount: 1,
        data: {
          type: 'security_alert',
          eventId: entry.id,
          ip: cleanIp,
          kind: cleanKind,
          url: '/#settings',
        },
      })
    }
    if (alerted || pushImmediately || now - (this._lastSecurityPersistAt || 0) >= 30_000) {
      this._lastSecurityPersistAt = now
      void this.persist()
    }
    if (alerted || pushImmediately || now - (this._lastSecurityEmitAt || 0) >= 5_000) {
      this._lastSecurityEmitAt = now
      this.emitStateChange('security_alert')
    }
    return { recorded: true, alerted, event: entry }
  }

  getSecuritySummary(now = this.now()) {
    const cutoff24h = now - 24 * 60 * 60_000
    const recent24h = this.securityEvents.filter(e => e && e.at >= cutoff24h)
    const ips = new Set(recent24h.map(e => e.ip).filter(Boolean))
    return {
      total24h: recent24h.length,
      high24h: recent24h.filter(e => e.severity === 'high').length,
      uniqueIps24h: ips.size,
      totalStored: this.securityEvents.length,
      recentEvents: this.securityEvents.slice(-25).reverse(),
    }
  }

  clearSecurityEvents() {
    this.securityEvents = []
    this.securityIpHits.clear()
    this.securityAlertCooldowns.clear()
    void this.persist()
    this.emitStateChange('security_cleared')
    return { ok: true, securitySummary: this.getSecuritySummary() }
  }

  registerTrustedDevice({ deviceId = '', name = '', userAgent = '', ip = '' } = {}) {
    const now = this.now()
    const cleanId =
      String(deviceId || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .slice(0, 64) || `devid_${randomBytes(6).toString('hex')}`
    const existing = this.trustedDevices.get(cleanId)
    const token = existing?.token || `dev_${randomBytes(24).toString('hex')}`
    const entry = {
      id: cleanId,
      name: String(name || existing?.name || '已信任设备').trim().slice(0, 80) || '已信任设备',
      userAgent: String(userAgent || existing?.userAgent || '').slice(0, 180),
      ip: String(ip || existing?.ip || '').slice(0, 64),
      token,
      tokenPreview: `${token.slice(0, 8)}...${token.slice(-4)}`,
      approvedAt: existing?.approvedAt || now,
      lastSeen: now,
    }
    this.trustedDevices.set(cleanId, entry)
    void this.persist()
    return { device: entry, deviceToken: token }
  }

  verifyTrustedDeviceToken(candidateToken = '') {
    const candidate = String(candidateToken ?? '').trim()
    if (!candidate || !candidate.startsWith('dev_')) return null
    const a = Buffer.from(candidate)
    for (const dev of this.trustedDevices.values()) {
      if (!dev?.token) continue
      const b = Buffer.from(String(dev.token))
      if (a.length === b.length && timingSafeEqual(a, b)) {
        dev.lastSeen = this.now()
        return dev
      }
    }
    return null
  }

  setDeviceApprovalEnabled(enabled, { deviceId = '', name = '', userAgent = '', ip = '' } = {}) {
    const next = Boolean(enabled)
    let issuedDeviceToken = ''
    let registeredDevice = null
    if (next) {
      if (deviceId || this.trustedDevices.size === 0) {
        const reg = this.registerTrustedDevice({ deviceId, name: name || '本机已信任设备', userAgent, ip })
        issuedDeviceToken = reg.deviceToken
        registeredDevice = reg.device
      }
    }
    this.deviceApprovalEnabled = next
    void this.persist()
    this.emitStateChange('access_control_updated')
    return {
      ok: true,
      deviceApprovalEnabled: this.deviceApprovalEnabled,
      ...(issuedDeviceToken ? { deviceToken: issuedDeviceToken, deviceId: registeredDevice?.id } : {}),
      accessControl: this.getAccessControlState(registeredDevice?.id || deviceId),
    }
  }

  createPendingDeviceLogin({ deviceId = '', name = '', userAgent = '', ip = 'unknown', ttlMs = 3 * 60_000 } = {}) {
    const now = this.now()
    for (const [k, v] of this.pendingDeviceLogins.entries()) {
      if (now > v.expiresAt) this.pendingDeviceLogins.delete(k)
    }
    const cleanDeviceId =
      String(deviceId || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .slice(0, 64) || `devid_${randomBytes(6).toString('hex')}`
    const cleanName = String(name || '未知浏览器设备').trim().slice(0, 80) || '未知浏览器设备'
    const cleanIp = String(ip || 'unknown').trim().slice(0, 64)

    for (const req of this.pendingDeviceLogins.values()) {
      if (req.deviceId === cleanDeviceId && req.ip === cleanIp && req.status === 'pending' && now <= req.expiresAt) {
        return {
          ok: true,
          pendingApproval: true,
          requestId: req.id,
          verifyCode: req.verifyCode,
          expiresAt: req.expiresAt,
        }
      }
    }

    const requestId = `dreq_${randomBytes(16).toString('hex')}`
    const verifyCode = String(randomInt(100000, 1000000))
    const entry = {
      id: requestId,
      deviceId: cleanDeviceId,
      name: cleanName,
      userAgent: String(userAgent || '').slice(0, 180),
      ip: cleanIp,
      verifyCode,
      status: 'pending',
      createdAt: now,
      expiresAt: now + ttlMs,
      issuedToken: '',
      claimed: false,
    }
    this.pendingDeviceLogins.set(requestId, entry)
    while (this.pendingDeviceLogins.size > 50) {
      const oldest = this.pendingDeviceLogins.keys().next().value
      this.pendingDeviceLogins.delete(oldest)
    }
    this.emitStateChange('device_login_pending')

    // Rate-limit MFA push alerts per IP (max 5 per 5 minutes) to prevent MFA push-bombing
    const mfaTimes = (this.mfaPushWindowByIp.get(cleanIp) || []).filter(ts => now - ts < 5 * 60_000)
    if (mfaTimes.length < 5) {
      mfaTimes.push(now)
      this.mfaPushWindowByIp.set(cleanIp, mfaTimes)
      if (this.mfaPushWindowByIp.size > 500) {
        const oldestIp = this.mfaPushWindowByIp.keys().next().value
        this.mfaPushWindowByIp.delete(oldestIp)
      }
      void this.broadcastWebPush({
        title: '🔐 新设备请求访问你的总控台',
        body: `${cleanName}（IP ${cleanIp}）输入了密码请求登录，核对码 ${verifyCode}。请在手机上点击「允许」或「拒绝」。`,
        tag: `dsh-dev-login-${requestId}`,
        badgeCount: 1,
        data: {
          type: 'device_login_pending',
          requestId,
          verifyCode,
          url: '/',
        },
      })
    }

    return {
      ok: true,
      pendingApproval: true,
      requestId,
      verifyCode,
      expiresAt: entry.expiresAt,
    }
  }

  getPendingDeviceLoginStatus(requestId = '') {
    const cleanId = String(requestId || '').trim()
    const entry = this.pendingDeviceLogins.get(cleanId)
    const now = this.now()
    if (!entry) {
      return { ok: false, status: 'expired', error: '审批请求不存在或已过期' }
    }
    if (now > entry.expiresAt) {
      this.pendingDeviceLogins.delete(cleanId)
      return { ok: false, status: 'expired', error: '审批请求已超时，请重新发起登录' }
    }
    if (entry.status === 'rejected') {
      this.pendingDeviceLogins.delete(cleanId)
      return { ok: false, status: 'rejected', error: '已在信任手机上拒绝该设备登录' }
    }
    if (entry.status === 'approved' && entry.issuedToken && !entry.claimed) {
      entry.claimed = true
      const token = entry.issuedToken
      const deviceId = entry.deviceId
      this.pendingDeviceLogins.delete(cleanId)
      return {
        ok: true,
        status: 'approved',
        token,
        deviceToken: token,
        deviceId,
      }
    }
    return {
      ok: true,
      status: 'pending',
      verifyCode: entry.verifyCode,
      expiresAt: entry.expiresAt,
    }
  }

  decidePendingDeviceLogin(requestId = '', allow = true) {
    const cleanId = String(requestId || '').trim()
    const entry = this.pendingDeviceLogins.get(cleanId)
    const now = this.now()
    if (!entry || now > entry.expiresAt) {
      if (entry) this.pendingDeviceLogins.delete(cleanId)
      return { ok: false, error: '该登录审批已过期或不存在' }
    }
    if (allow) {
      const reg = this.registerTrustedDevice({
        deviceId: entry.deviceId,
        name: entry.name,
        userAgent: entry.userAgent,
        ip: entry.ip,
      })
      entry.status = 'approved'
      entry.issuedToken = reg.deviceToken
      entry.expiresAt = now + 60_000
      this.emitStateChange('device_login_approved')
      return {
        ok: true,
        decision: 'approved',
        device: {
          id: reg.device.id,
          name: reg.device.name,
          ip: reg.device.ip,
          tokenPreview: reg.device.tokenPreview,
        },
        accessControl: this.getAccessControlState(),
      }
    }
    entry.status = 'rejected'
    this.recordSecurityEvent({
      kind: 'unauth_api_scan',
      severity: 'high',
      ip: entry.ip,
      method: 'POST',
      path: '/api/auth/verify',
      status: 403,
      detail: `管理员已在手机拒绝新设备「${entry.name}」的登录请求`,
      pushImmediately: false,
    })
    this.emitStateChange('device_login_rejected')
    return {
      ok: true,
      decision: 'rejected',
      accessControl: this.getAccessControlState(),
    }
  }

  revokeTrustedDevice(deviceId = '') {
    const cleanId = String(deviceId || '').trim()
    if (!this.trustedDevices.has(cleanId)) {
      return { ok: false, error: '未找到指定信任设备' }
    }
    if (this.deviceApprovalEnabled && this.trustedDevices.size <= 1) {
      return { ok: false, error: '这是最后一台受信任设备，为防止将自己锁在外面，请先关闭「新设备登录审批」或先批准另一台设备' }
    }
    this.trustedDevices.delete(cleanId)
    void this.persist()
    this.emitStateChange('device_revoked')
    return { ok: true, revokedId: cleanId, accessControl: this.getAccessControlState() }
  }

  decidePendingHostJoin(hostId = '', allow = true) {
    const cleanHostId = String(hostId || '').trim()
    const host = this.hosts.get(cleanHostId)
    if (!host) {
      return { ok: false, error: '未找到待审批电脑' }
    }
    if (allow) {
      host.trust = {
        status: host.identity?.publicKey ? 'pinned' : 'unpinned',
        pinnedPublicKey: host.identity?.publicKey || '',
        pinnedFingerprint: host.identity?.fingerprint || '',
        pinnedAt: this.now(),
      }
      if (!this.activeHostId) this.activeHostId = cleanHostId
      void this.persist()
      this.emitStateChange('host_approved')
      return { ok: true, decision: 'approved', hostId: cleanHostId, accessControl: this.getAccessControlState() }
    }
    host.trust = { status: 'revoked', pinnedPublicKey: '', pinnedFingerprint: '', revokedAt: this.now() }
    host.hostToken = ''
    host.hostTokenPreview = ''
    void this.persist()
    this.emitStateChange('host_rejected')
    return { ok: true, decision: 'rejected', hostId: cleanHostId, accessControl: this.getAccessControlState() }
  }

  getAccessControlState(currentDeviceId = '') {
    const now = this.now()
    for (const [k, v] of this.pendingDeviceLogins.entries()) {
      if (now > v.expiresAt) this.pendingDeviceLogins.delete(k)
    }
    const trustedDevices = [...this.trustedDevices.values()]
      .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
      .map(d => ({
        id: d.id,
        name: d.name,
        ip: d.ip,
        tokenPreview: d.tokenPreview,
        approvedAt: d.approvedAt,
        lastSeen: d.lastSeen,
        isCurrent: Boolean(currentDeviceId && d.id === currentDeviceId),
      }))
    const pendingDeviceLogins = [...this.pendingDeviceLogins.values()]
      .filter(r => r.status === 'pending' && now <= r.expiresAt)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(r => ({
        id: r.id,
        deviceId: r.deviceId,
        name: r.name,
        ip: r.ip,
        verifyCode: r.verifyCode,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
      }))
    const pendingHosts = [...this.hosts.values()]
      .filter(h => h?.trust?.status === 'pending_approval')
      .map(h => ({
        hostId: h.hostId,
        hostName: h.hostName || h.hostId,
        platform: h.platform || '',
        arch: h.arch || '',
        ip: h.trust?.ip || '',
        requestedAt: h.trust?.requestedAt || h.lastSeen || now,
      }))
    return {
      deviceApprovalEnabled: Boolean(this.deviceApprovalEnabled),
      trustedDevices,
      pendingDeviceLogins,
      pendingHosts,
    }
  }

  getHostTokenSigningKey() {
    const signingExtra = String(process.env.HUB_SIGNING_SECRET || '').trim()
    const bindSeed = Boolean(this.deviceApprovalEnabled || signingExtra)
    if (this.tokenSecret) {
      const ctx = bindSeed ? `dsh-host-token-v2:${this.mediaSeed}:${signingExtra}` : 'dsh-host-token-v1'
      return createHmac('sha256', this.tokenSecret).update(ctx).digest()
    }
    return createHmac('sha256', Buffer.from(this.mediaSeed, 'hex')).update('dsh-host-token-v1').digest()
  }

  issueSignedHostToken(hostId) {
    const cleanHostId = String(hostId ?? '').trim()
    const nonceHex = randomBytes(8).toString('hex')
    const macHex = createHmac('sha256', this.getHostTokenSigningKey())
      .update(`${cleanHostId}:${nonceHex}`)
      .digest('hex')
      .slice(0, 32)
    return `hst_${nonceHex}${macHex}`
  }

  verifySignedHostToken(hostId, candidateToken) {
    const cleanHostId = String(hostId ?? '').trim()
    const candidate = String(candidateToken ?? '').trim()
    if (!cleanHostId) return false
    const match = /^hst_([0-9a-f]{16})([0-9a-f]{32})$/.exec(candidate)
    if (!match) return false
    const [, nonceHex, presentedMac] = match
    const expectedMac = createHmac('sha256', this.getHostTokenSigningKey())
      .update(`${cleanHostId}:${nonceHex}`)
      .digest('hex')
      .slice(0, 32)
    const a = Buffer.from(presentedMac, 'utf8')
    const b = Buffer.from(expectedMac, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  }

  onStateChange(listener) {
    this.sseListeners.add(listener)
    return () => this.sseListeners.delete(listener)
  }

  onHostCommand(listener) {
    this.hostCommandListeners.add(listener)
    return () => this.hostCommandListeners.delete(listener)
  }

  onHostFsRequest(listener) {
    this.hostFsListeners.add(listener)
    return () => this.hostFsListeners.delete(listener)
  }

  onHostFsAbort(listener) {
    this.hostFsAbortListeners.add(listener)
    return () => this.hostFsAbortListeners.delete(listener)
  }

  emitHostFsRequest(hostId, fsReq) {
    if (this.hostFsListeners.size === 0) return
    for (const listener of this.hostFsListeners) {
      try {
        listener(hostId, fsReq)
      } catch {
        // ignore listener error
      }
    }
  }

  emitHostFsAbort(hostId, reqId) {
    if (this.hostFsAbortListeners.size === 0) return
    for (const listener of this.hostFsAbortListeners) {
      try {
        listener(hostId, { hostId, reqId })
      } catch {
        // ignore listener error
      }
    }
  }

  emitHostCommand(hostId, pendingCommandsCount) {
    if (this.hostCommandListeners.size === 0) return
    for (const listener of this.hostCommandListeners) {
      try {
        listener(hostId, pendingCommandsCount)
      } catch {
        // ignore listener error
      }
    }
  }

  emitStateChange(event = 'state') {
    this.stateSeq += 1
    if (this.sseListeners.size === 0) return
    const fullState = this.getFullState()
    for (const listener of this.sseListeners) {
      try {
        listener(event, fullState)
      } catch {
        // ignore listener error
      }
    }
  }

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
          if (sub?.endpoint && sub?.keys?.p256dh && sub?.keys?.auth) {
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
            this.hosts.set(h.hostId, {
              ...h,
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
              this.trustedDevices.set(String(d.id), {
                id: String(d.id),
                name: String(d.name || '已信任设备').slice(0, 80),
                userAgent: String(d.userAgent || '').slice(0, 180),
                ip: String(d.ip || '').slice(0, 64),
                token: String(d.token),
                tokenPreview: String(d.tokenPreview || `${String(d.token).slice(0, 8)}...${String(d.token).slice(-4)}`),
                approvedAt: Number(d.approvedAt) || now,
                lastSeen: Number(d.lastSeen) || now,
              })
            }
          }
        }
        if (this.deviceApprovalEnabled && this.trustedDevices.size === 0) {
          this.deviceApprovalEnabled = false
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
  }

  sanitizeFilePreviewForState(hostId, preview, { silentPreview = false } = {}) {
    if (!preview || typeof preview !== 'object') return null
    const at = Number(preview.at) || this.now()
    const hasBinaryOrLarge =
      Boolean(preview.dataBase64) ||
      (typeof preview.content === 'string' && preview.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS)

    if (hasBinaryOrLarge) {
      const existing = this.filePreviewBlobs.get(hostId)
      if (
        !existing ||
        existing.at !== at ||
        existing.relPath !== (preview.relPath || '') ||
        (preview.dataBase64 && !existing.dataBase64)
      ) {
        const blobObj = {
          at,
          agentId: preview.agentId || '',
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
        if (!silentPreview) {
          this.filePreviewBlobs.set(hostId, blobObj)
        }
        this.filePreviewHistory.set(`${hostId}:${at}`, blobObj)
        if (preview.relPath) {
          this.filePreviewHistory.set(`${hostId}:path:${preview.relPath}`, blobObj)
        }
        if (preview.name) {
          this.filePreviewHistory.set(`${hostId}:name:${preview.name}`, blobObj)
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
      relPath: preview.relPath || '',
      name: preview.name || '',
      ext: preview.ext || '',
      size: Number(preview.size) || 0,
      kind: preview.kind || 'text',
      mime: preview.mime || preview.mimeType || 'text/plain',
      hasBlob: Boolean(hasBinaryOrLarge || preview.hasBlob || this.filePreviewBlobs.get(hostId)?.at === at),
      previewUrl: `/api/hosts/${encodeURIComponent(hostId)}/file-preview?at=${at}`,
    }

    if (!hasBinaryOrLarge && typeof preview.content === 'string') {
      sanitized.content = preview.content
    }
    return sanitized
  }

  getFilePreviewBlob(hostId, expectedAt = null, expectedPath = null) {
    const cleanHostId = String(hostId ?? '').trim()
    if (!cleanHostId) return null
    if (expectedPath) {
      const byPath = this.filePreviewHistory.get(`${cleanHostId}:path:${expectedPath}`)
      if (byPath && (!byPath.expiresAt || this.now() <= byPath.expiresAt)) {
        return byPath
      }
      const baseName = String(expectedPath).split('/').filter(Boolean).pop() || ''
      if (baseName) {
        const byName = this.filePreviewHistory.get(`${cleanHostId}:name:${baseName}`)
        if (byName && (!byName.expiresAt || this.now() <= byName.expiresAt)) {
          return byName
        }
      }
      return null
    }
    if (expectedAt !== null && expectedAt !== undefined && expectedAt !== '') {
      const byAt = this.filePreviewHistory.get(`${cleanHostId}:${Number(expectedAt)}`)
      if (byAt && (!byAt.expiresAt || this.now() <= byAt.expiresAt)) {
        return byAt
      }
    }
    const blob = this.filePreviewBlobs.get(cleanHostId)
    if (blob) {
      if (blob.expiresAt && this.now() > blob.expiresAt) {
        this.filePreviewBlobs.delete(cleanHostId)
        return null
      }
      if (expectedAt !== null && expectedAt !== undefined && expectedAt !== '' && Number(expectedAt) !== blob.at) {
        return null
      }
      return blob
    }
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
  }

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
          this.commandResultsById.set(cmd.id, { hostId: record.hostId, ...expiredRes })
        }
        continue
      }
      kept.push(cmd)
    }
    if (prunedAny) {
      record.commands = kept
    }
    return prunedAny
  }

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
  }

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
  }

  compactBridgeStateForDisk(bridgeState) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const rawTasks = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    const tasks = rawTasks.map(task => {
      if (!task || typeof task !== 'object') return task
      const rawTr = Array.isArray(task.transcript) ? task.transcript : []
      const totalCount = Math.max(Number(task.totalTranscriptCount) || 0, Number(task.messageCount) || 0, rawTr.length)
      let slicedTr = rawTr.length > 4 ? rawTr.slice(-4) : rawTr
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
            ...slicedTr.slice(-3),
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
        const maxText = isLatestAsst ? 2000 : 600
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
          if (!isLatestAsst) {
            if (thinking.length > 0) diskTrimmed = true
            thinking = ''
          } else if (thinking.length > 400) {
            thinking = thinking.slice(0, 400)
            diskTrimmed = true
          }
        }
        const rawTools = Array.isArray(m.tools) ? m.tools : Array.isArray(m.toolCalls) ? m.toolCalls : []
        const tools = rawTools.slice(0, 6).map(tl =>
          typeof tl === 'string'
            ? { name: tl, id: '', summary: '', commandLine: '' }
            : {
              name: tl?.name || 'tool',
              id: tl?.id || '',
              summary: tl?.summary ? String(tl.summary).slice(0, 140) : '',
              commandLine: tl?.commandLine ? String(tl.commandLine).slice(0, 160) : '',
            },
        )
        if (rawTools.length > 6) diskTrimmed = true
        return {
          ...mRest,
          text,
          thinking,
          tools,
        }
      })
      const changedFiles = Array.isArray(task.changedFiles) ? task.changedFiles.slice(0, 20) : task.changedFiles
      const artifacts = Array.isArray(task.artifacts) ? task.artifacts.slice(0, 10) : task.artifacts
      return {
        ...task,
        lastOutput: typeof task.lastOutput === 'string' && task.lastOutput.length > 1200
          ? task.lastOutput.slice(0, 1200)
          : task.lastOutput,
        runningSummary: typeof task.runningSummary === 'string' && task.runningSummary.length > 300
          ? task.runningSummary.slice(0, 300)
          : task.runningSummary,
        changedFiles,
        artifacts,
        totalTranscriptCount: totalCount,
        ...(diskTrimmed ? { wireTruncated: true } : {}),
        transcript,
      }
    })
    return {
      ...bridgeState,
      tasks,
    }
  }

  schedulePersist(delayMs = this.persistDebounceMs) {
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
  }

  async flushPersist() {
    if (this._persistTimer) {
      clearTimeout(this._persistTimer)
      this._persistTimer = null
      return this.persist()
    }
    if (this._persistInFlight) {
      return this._persistInFlight
    }
    return undefined
  }

  async persist() {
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
              const { lastFsListing: _omitFsListing, ...hostRest } = h
              return {
                ...hostRest,
                bridgeState: this.compactBridgeStateForDisk(h.bridgeState),
                lastFilePreview: h.lastFilePreview ? this.sanitizeFilePreviewForState(h.hostId, h.lastFilePreview) : null,
                commands: (h.commands ?? []).filter(c => c && (!c.expiresAt || now <= c.expiresAt)),
                recentResults: (h.recentResults ?? []).slice(-15).map(r => {
                  if (
                    r &&
                    (r.dataBase64 ||
                      Array.isArray(r.transcript) ||
                      (typeof r.content === 'string' && r.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS))
                  ) {
                    const { dataBase64, content, transcript, ...rest } = r
                    return { ...rest, hasBlob: true }
                  }
                  return r
                }),
              }
            }),
            snapshots: [...this.snapshots.values()],
            shares: [...this.shares.values()],
            approvalLedger: [...this.approvalLedger.entries()],
            sessionReadState: Object.fromEntries(this.sessionReadState),
            sessionPinState: Object.fromEntries(this.sessionPinState),
            securityEvents: this.securityEvents.slice(-100),
            deviceApprovalEnabled: Boolean(this.deviceApprovalEnabled),
            trustedDevices: [...this.trustedDevices.values()],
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
  }

  isOnline(host, now = this.now()) {
    if (!host?.lastSeen) return false
    return now - host.lastSeen <= ONLINE_TTL_MS
  }

  getHostLivenessSig(host, now = this.now()) {
    const online = this.isOnline(host, now)
    const activelyConnected = Boolean(host?.lastSeen && now - host.lastSeen <= ACTIVE_HEARTBEAT_WINDOW_MS)
    return `${online ? 1 : 0}:${activelyConnected ? 1 : 0}`
  }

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
  }

  getHostsSummary() {
    const now = this.now()
    const list = []
    for (const host of this.hosts.values()) {
      const online = this.isOnline(host, now)
      const activelyConnected = Boolean(host.lastSeen && now - host.lastSeen <= ACTIVE_HEARTBEAT_WINDOW_MS)
      const bridge = host.bridgeState ?? {}
      const rawBridgeTasks = Array.isArray(bridge.tasks) ? bridge.tasks : []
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
        runningCount: Number(bridge.runningCount) || 0,
        taskCount: Math.max(0, (Number(bridge.taskCount) || rawBridgeTasks.length) - phantomWbCount),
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
  }

  getUsageStats() {
    const summaries = this.getHostsSummary()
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
  }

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
  }

  compactBridgeStateForWire(bridgeState, now = this.now(), { lite = false } = {}) {
    if (!bridgeState || typeof bridgeState !== 'object') {
      return { tasks: [], approvals: [], workspaces: [] }
    }
    const recentActiveCutoffMs = now - 60 * 60 * 1000
    const rawTasksArr = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    // Pick top 8 most recently active sessions across ALL harnesses (not raw array index < 6,
    // which was hogged by older DSH sessions placed ahead of Antigravity IDE sessions).
    const topRecentTaskIds = new Set(
      rawTasksArr
        .map(t => ({
          id: t?.id,
          ts: Math.max(Number(t?.lastConclusionAt) || 0, Number(t?.updatedAt) || 0, Number(t?.lastActivity) || 0),
        }))
        .filter(x => x.id)
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 8)
        .map(x => x.id),
    )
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
        const taskRecentTs = Math.max(
          Number(nextTask?.lastConclusionAt) || 0,
          Number(nextTask?.updatedAt) || 0,
          Number(nextTask?.lastActivity) || 0,
        )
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
        return {
          ...nextTask,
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
        }
      })

    return {
      ...bridgeState,
      tasks,
    }
  }

  getSessionFullTranscript(hostId, agentId, { compact = false } = {}) {
    const cleanHostId = String(hostId ?? '').trim()
    const cleanAgentId = String(agentId ?? '').trim()
    if (!cleanHostId || !cleanAgentId) return null
    const cached = this.fullTranscriptCache.get(`${cleanHostId}:${cleanAgentId}`)
    const host = this.hosts.get(cleanHostId)
    const liveTask = (host?.bridgeState?.tasks || []).find(t => t?.id === cleanAgentId)
    const liveTr = Array.isArray(liveTask?.transcript) ? liveTask.transcript : []
    if (!liveTask && !cached) return null

    const getLastAsstLen = tr => {
      if (!Array.isArray(tr)) return 0
      for (let i = tr.length - 1; i >= 0; i -= 1) {
        if (tr[i]?.role === 'assistant' && typeof tr[i]?.text === 'string') return tr[i].text.length
      }
      return 0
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
      fromCache = true
      const revChanged = Boolean(
        cached.sessionRev && liveTask?.sessionRev && cached.sessionRev !== liveTask.sessionRev,
      )
      if (liveTr.length === 0 || (cachedMatchesCurrentRev && cachedLastAsstLen >= liveLastAsstLen)) {
        bestTr = [...cached.transcript]
      } else {
        const matchIdx = findOverlapIdx(cached.transcript, liveTr)
        if (matchIdx >= 0) {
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
            const mergedAnchor = preferRicherMsg(lastCached, liveTr[lastCachedMatchInLive])
            bestTr = [...cached.transcript.slice(0, -1), mergedAnchor, ...liveTr.slice(lastCachedMatchInLive + 1)]
          } else {
            bestTr = [...cached.transcript]
            if (revChanged) staleCache = true
          }
        }
      }
    }

    const totalCount = Math.max(
      Number(liveTask?.totalTranscriptCount) || 0,
      Number(liveTask?.messageCount) || 0,
      Number(cached?.totalCount) || 0,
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
    const outTailWasEnrichedByCache = fromCache && lastOutAsstLen > liveLastAsstLen
    const maybeTruncated = Boolean(
      !outTailWasEnrichedByCache &&
      !cachedMatchesCurrentRev &&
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
  }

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
  }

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
    void this.persist()
    return { ok: true, sessionId: cleanId, readState: { unread: false, sig: nextSig, at: nextAt } }
  }

  setSessionPinned({
    sessionId = '',
    hostId = '',
    pinned = true,
    at = 0,
    source = 'client',
    dispatchToHost = true,
  } = {}) {
    const cleanId = String(sessionId ?? '').trim()
    if (!cleanId) return { ok: false, error: 'sessionId is required' }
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
      })
    } else {
      void this.persist()
      this.emitStateChange('session_pinned')
    }
    return { ok: true, sessionId: cleanId, hostId: resolvedHostId, pinState: pinEntry }
  }

  getVapidPublicKey() {
    return this.vapidKeys.publicKey
  }

  addPushSubscription({ subscription, deviceName = 'iPhone / Web App', userAgent = '' } = {}) {
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return { ok: false, error: '无效的 Web Push 订阅数据（缺少 endpoint 或 p256dh/auth 密钥）' }
    }
    const endpoint = String(subscription.endpoint).trim()
    let parsedEp = null
    try {
      parsedEp = new URL(endpoint)
    } catch {
      return { ok: false, error: '无效的 Web Push 订阅地址' }
    }
    const epHost = String(parsedEp.hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
    const isUnsafePushHost =
      parsedEp.protocol !== 'https:'
      || !epHost
      || epHost === 'localhost'
      || epHost.endsWith('.local')
      || epHost.endsWith('.internal')
      || /^(?:127\.|10\.|169\.254\.|192\.168\.|0\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(epHost)
      || /^(?:::1|::|fe[89ab][0-9a-f]:|f[cd][0-9a-f]{2}:|::ffff:)/i.test(epHost)
    if (isUnsafePushHost) {
      return { ok: false, error: 'Web Push 订阅地址仅允许公网 HTTPS 推送端点' }
    }
    const endpointHost = parsedEp.host || 'push-service'
    const existing = this.pushSubscriptions.get(endpoint)
    const record = {
      id: existing?.id || `sub-${randomBytes(4).toString('hex')}`,
      endpoint,
      endpointHost,
      keys: {
        p256dh: String(subscription.keys.p256dh),
        auth: String(subscription.keys.auth),
      },
      deviceName: String(deviceName || 'iPhone / Web App').slice(0, 64),
      userAgent: String(userAgent || '').slice(0, 160),
      createdAt: existing?.createdAt || this.now(),
      updatedAt: this.now(),
      lastSentAt: existing?.lastSentAt || 0,
    }
    this.unsubscribedEndpoints.delete(endpoint)
    this.pushSubscriptions.set(endpoint, record)
    void this.persist()
    this.emitStateChange('push_subscribed')
    return {
      ok: true,
      subscription: {
        id: record.id,
        deviceName: record.deviceName,
        endpointHost: record.endpointHost,
        createdAt: record.createdAt,
      },
    }
  }

  removePushSubscription(idOrEndpoint) {
    const target = String(idOrEndpoint ?? '').trim()
    if (!target) return { ok: false }
    if (this.pushSubscriptions.has(target)) {
      this.unsubscribedEndpoints.add(target)
      this.pushSubscriptions.delete(target)
      void this.persist()
      this.emitStateChange('push_unsubscribed')
      return { ok: true }
    }
    for (const [ep, sub] of this.pushSubscriptions) {
      if (sub.id === target) {
        this.unsubscribedEndpoints.add(ep)
        this.pushSubscriptions.delete(ep)
        void this.persist()
        this.emitStateChange('push_unsubscribed')
        return { ok: true }
      }
    }
    return { ok: false }
  }

  listPushSubscriptions() {
    return [...this.pushSubscriptions.values()].map(sub => ({
      id: sub.id,
      deviceName: sub.deviceName,
      endpointHost: sub.endpointHost,
      createdAt: sub.createdAt,
      lastSentAt: sub.lastSentAt || 0,
    }))
  }

  addApnsDevice({
    deviceToken = '',
    deviceName = 'iPhone 原生 App',
    apnsEnv = 'sandbox',
    bundleId = '',
    appVersion = '',
    userAgent = '',
  } = {}) {
    const cleanToken = String(deviceToken ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (cleanToken.length < 32 || cleanToken.length > 512) {
      return { ok: false, error: '无效的 Apple APNs 设备令牌 (deviceToken)' }
    }
    const normEnv = String(apnsEnv || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox'
    const existing = this.apnsDevices.get(cleanToken)
    const now = this.now()
    const record = {
      id: existing?.id || `apns-${randomBytes(4).toString('hex')}`,
      deviceToken: cleanToken,
      tokenPreview: `${cleanToken.slice(0, 8)}…${cleanToken.slice(-6)}`,
      deviceName: String(deviceName || 'iPhone 原生 App').slice(0, 64),
      apnsEnv: normEnv,
      bundleId: String(bundleId || 'vip.agentrun.pocketagents.shell').slice(0, 128),
      appVersion: String(appVersion || '').slice(0, 32),
      userAgent: String(userAgent || '').slice(0, 160),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastSentAt: existing?.lastSentAt || 0,
    }
    this.apnsDevices.set(cleanToken, record)
    void this.persist()
    this.emitStateChange('apns_subscribed')
    return {
      ok: true,
      apnsConfig: getApnsPublicStatus(this.apnsConfig),
      device: {
        id: record.id,
        deviceName: record.deviceName,
        tokenPreview: record.tokenPreview,
        apnsEnv: record.apnsEnv,
        bundleId: record.bundleId,
        createdAt: record.createdAt,
      },
    }
  }

  removeApnsDevice(idOrToken) {
    const raw = String(idOrToken ?? '').trim()
    if (!raw) return { ok: false }
    const cleanToken = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (cleanToken && this.apnsDevices.has(cleanToken)) {
      this.apnsDevices.delete(cleanToken)
      void this.persist()
      this.emitStateChange('apns_unsubscribed')
      return { ok: true }
    }
    for (const [tok, dev] of this.apnsDevices) {
      if (dev.id === raw) {
        this.apnsDevices.delete(tok)
        void this.persist()
        this.emitStateChange('apns_unsubscribed')
        return { ok: true }
      }
    }
    return { ok: false }
  }

  listApnsDevices() {
    return [...this.apnsDevices.values()].map(dev => ({
      id: dev.id,
      deviceName: dev.deviceName,
      tokenPreview: dev.tokenPreview || `${dev.deviceToken.slice(0, 8)}…${dev.deviceToken.slice(-6)}`,
      apnsEnv: dev.apnsEnv || 'sandbox',
      bundleId: dev.bundleId || '',
      appVersion: dev.appVersion || '',
      createdAt: dev.createdAt,
      lastSentAt: dev.lastSentAt || 0,
    }))
  }

  async broadcastApnsPush(payloadObj = {}) {
    const devices = [...this.apnsDevices.values()]
    const apnsStatus = getApnsPublicStatus(this.apnsConfig)
    if (devices.length === 0) {
      return {
        ok: true,
        configured: apnsStatus.configured,
        sentCount: 0,
        totalDevices: 0,
        results: [],
      }
    }
    const results = []
    let sentCount = 0
    for (const dev of devices) {
      try {
        const res = await this.apnsSender(dev, payloadObj, {
          apnsConfig: this.apnsConfig,
        })
        if (res?.ok) {
          dev.lastSentAt = this.now()
          sentCount += 1
        } else if (res?.expired) {
          this.apnsDevices.delete(dev.deviceToken)
        }
        results.push({
          id: dev.id,
          channel: 'apns',
          deviceName: dev.deviceName,
          apnsEnv: dev.apnsEnv,
          ...res,
        })
      } catch (error) {
        results.push({
          id: dev.id,
          channel: 'apns',
          deviceName: dev.deviceName,
          ok: false,
          error: error?.message || 'apns failed',
        })
      }
    }
    void this.persist()
    return {
      ok: true,
      configured: apnsStatus.configured,
      sentCount,
      totalDevices: devices.length,
      results,
    }
  }

  async broadcastWebPush(payloadObj = {}) {
    const subs = [...this.pushSubscriptions.values()]
    const apnsCount = this.apnsDevices.size
    const record = {
      id: `push-${randomBytes(4).toString('hex')}`,
      at: this.now(),
      title: payloadObj.title || 'DSH 通知',
      body: payloadObj.body || '',
      tag: payloadObj.tag || 'dsh-notify',
      data: payloadObj.data || {},
      sentCount: 0,
      totalSubscriptions: subs.length + apnsCount,
    }
    this.pushHistory.push(record)
    if (this.pushHistory.length > 30) this.pushHistory.shift()

    if (subs.length === 0 && apnsCount === 0) {
      return {
        ok: true,
        sentCount: 0,
        totalSubscriptions: 0,
        webPushSent: 0,
        webPushTotal: 0,
        apnsSent: 0,
        apnsTotal: 0,
        results: [],
      }
    }

    // Channel 1: W3C Web Push (Safari PWA / Desktop Browser) — completely untouched & isolated
    const results = []
    let webPushSent = 0
    for (const sub of subs) {
      try {
        const res = await sendWebPushNotification(sub, payloadObj, this.vapidKeys, {
          fetchImpl: this.pushFetch,
        })
        if (res.ok) {
          sub.lastSentAt = this.now()
          webPushSent += 1
          record.sentCount += 1
        } else if (res.expired) {
          this.pushSubscriptions.delete(sub.endpoint)
        }
        results.push({ id: sub.id, channel: 'webpush', deviceName: sub.deviceName, ...res })
      } catch (error) {
        results.push({ id: sub.id, channel: 'webpush', deviceName: sub.deviceName, ok: false, error: error?.message || 'push failed' })
      }
    }

    // Channel 2: Native iOS APNs (PocketAgents iOS App) — fully isolated so any APNs error never affects Web Push
    let apnsSent = 0
    let apnsTotal = 0
    if (apnsCount > 0) {
      try {
        const apnsOut = await this.broadcastApnsPush(payloadObj)
        apnsSent = apnsOut.sentCount || 0
        apnsTotal = apnsOut.totalDevices || 0
        record.sentCount += apnsSent
        for (const r of apnsOut.results || []) results.push(r)
      } catch {
        // never propagate APNs failures into Web Push flow
      }
    }

    void this.persist()
    return {
      ok: true,
      sentCount: record.sentCount,
      totalSubscriptions: subs.length + apnsTotal,
      webPushSent,
      webPushTotal: subs.length,
      apnsSent,
      apnsTotal,
      results,
    }
  }

  computeActionableBadgeCount(currentApprovalsCount = 0) {
    const now = this.now()
    const liveTaskIds = new Set()
    const anyKnownTaskIds = new Set()
    for (const host of this.hosts.values()) {
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      const isOnline = now - Number(host?.lastSeenAt || 0) <= 60_000
      for (const t of tasks) {
        if (!t?.id) continue
        anyKnownTaskIds.add(String(t.id))
        if (isOnline && !shouldSuppressTaskPush(t)) {
          liveTaskIds.add(String(t.id))
        }
      }
    }
    let unreadCount = 0
    for (const [sessionId, entry] of this.sessionReadState.entries()) {
      if (!entry?.unread) continue
      if (liveTaskIds.has(String(sessionId))) {
        unreadCount += 1
      } else if (!anyKnownTaskIds.has(String(sessionId)) && now - Number(entry.at || 0) > 6 * 3600_000) {
        // Clear stale ghost unread markers for deleted/gone sessions so badge never bloats forever
        entry.unread = false
      }
    }
    return Math.max(1, Number(currentApprovalsCount || 0) + unreadCount)
  }

  detectAndTriggerWebPush(hostId, hostName, bridgeState) {
    if (!bridgeState || typeof bridgeState !== 'object') return false
    let triggeredUrgentEvent = false
    const approvals = Array.isArray(bridgeState.approvals) ? bridgeState.approvals : []
    const tasks = Array.isArray(bridgeState.tasks) ? bridgeState.tasks : []
    const liveApprovalCodeSet = new Set(
      approvals.map(a => String(a?.code || '').trim()).filter(Boolean),
    )

    // Cancel any pending debounced approval push whose code already auto-settled on the computer
    for (const [pendingKey, pendingObj] of this.pendingApprovalPushTimers.entries()) {
      if (pendingObj.hostId === hostId && !liveApprovalCodeSet.has(pendingObj.code)) {
        clearTimeout(pendingObj.timer)
        this.pendingApprovalPushTimers.delete(pendingKey)
      }
    }

    const pushApprovalNow = (app, matchedTask, activeApprovalsLen) => {
      if (!app?.code || this.pushedApprovalCodes.has(app.code)) return
      const ledger = this.approvalLedger.get(`${hostId}:${app.code}`)
      if (ledger && (ledger.status === 'settling' || ledger.status === 'settled')) return
      triggeredUrgentEvent = true
      this.pushedApprovalCodes.add(app.code)
      while (this.pushedApprovalCodes.size > 300) {
        this.pushedApprovalCodes.delete(this.pushedApprovalCodes.values().next().value)
      }
      const formatted = formatWebPushNotification({
        kind: 'approval',
        hosts: [...this.hosts.values()],
        hostId,
        hostName,
        task: matchedTask,
        approval: app,
      })
      void this.broadcastWebPush({
        title: formatted.title,
        body: formatted.body,
        tag: formatted.tag,
        badgeCount: this.computeActionableBadgeCount(activeApprovalsLen),
        data: {
          type: 'approval',
          hostId,
          hostName,
          agentId: app.agentId,
          code: app.code,
          url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(app.agentId || '')}`,
        },
      })
    }

    // 1. Check for new pending approvals or selection questions
    for (const app of approvals) {
      if (!app?.code || this.pushedApprovalCodes.has(app.code)) continue
      const pendingKey = `${hostId}:${app.code}`
      if (this.pendingApprovalPushTimers.has(pendingKey)) continue
      const ledger = this.approvalLedger.get(pendingKey)
      if (ledger && (ledger.status === 'settling' || ledger.status === 'settled')) continue
      const matchedTask = tasks.find(t => t?.id === app.agentId) || null
      if (matchedTask && shouldSuppressTaskPush(matchedTask)) continue

      // Unconfirmed jsonl-tail approvals on Antigravity IDE may auto-settle on the desktop within ~1s;
      // debounce 1.5s to verify it is genuinely waiting before buzzing the phone.
      const needsConfirmDebounce =
        app.harness === 'antigravity-ide' &&
        matchedTask?.stateMeta &&
        matchedTask.stateMeta.source !== 'ls-rpc'

      if (needsConfirmDebounce) {
        const timer = setTimeout(() => {
          this.pendingApprovalPushTimers.delete(pendingKey)
          const curHost = this.hosts.get(hostId)
          const curApprovals = Array.isArray(curHost?.bridgeState?.approvals)
            ? curHost.bridgeState.approvals
            : []
          const curApp = curApprovals.find(a => a?.code === app.code)
          if (!curApp) return
          const curTasks = Array.isArray(curHost?.bridgeState?.tasks)
            ? curHost.bridgeState.tasks
            : []
          const curTask = curTasks.find(t => t?.id === curApp.agentId) || null
          pushApprovalNow(curApp, curTask, curApprovals.length)
        }, 1500)
        timer.unref?.()
        this.pendingApprovalPushTimers.set(pendingKey, { hostId, code: app.code, timer })
      } else {
        pushApprovalNow(app, matchedTask, approvals.length)
      }
    }

    // 2. Check for task completion or failure transitions (filtering out background subagents & internal stubs)
    const cancelPendingCompletion = key => {
      const pending = this.pendingCompletionPushTimers.get(key)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pendingCompletionPushTimers.delete(key)
    }

    const computeTaskEffectiveStatus = (t, curApprovals) => {
      const curStatus = String(t?.status || 'unknown')
      const hasPendingApprovalForTask = Array.isArray(curApprovals) && curApprovals.some(a => a?.agentId === t?.id)
      const isStillMidTurn =
        Boolean(t?.isMidTurn) ||
        Boolean(t?.hasActiveBackgroundTask) ||
        hasPendingApprovalForTask ||
        t?.turnState === 'running' ||
        t?.turnState === 'approval'
      return {
        curStatus,
        isStillMidTurn,
        effectiveStatus: curStatus === 'idle' && isStillMidTurn ? 'running' : curStatus,
      }
    }

    const commitCompletionPush = (targetTask, targetHostName, targetApprovals, { fromTimer = false } = {}) => {
      if (!targetTask || shouldSuppressTaskPush(targetTask)) return false
      const key = `${hostId}:${targetTask.id}`
      const { effectiveStatus: curEffectiveStatus } = computeTaskEffectiveStatus(targetTask, targetApprovals)
      if (curEffectiveStatus !== 'idle' || targetTask.turnState === 'interrupted') return false
      const completionSig = `${targetTask.lastStepIndex ?? ''}:${targetTask.lastConclusionAt || ''}:${String(targetTask.lastOutput || '').slice(0, 80)}`
      if (completionSig && this.pushedCompletionSigs.get(key) === completionSig) return false
      if (completionSig) {
        this.pushedCompletionSigs.set(key, completionSig)
        while (this.pushedCompletionSigs.size > 400) {
          this.pushedCompletionSigs.delete(this.pushedCompletionSigs.keys().next().value)
        }
      }
      const conclusionAt = Math.max(Number(targetTask.lastConclusionAt) || 0, Number(targetTask.updatedAt) || 0, this.now())
      const existingRead = this.sessionReadState.get(targetTask.id)
      const alreadyReadConclusion = Boolean(
        existingRead &&
        existingRead.unread === false &&
        String(existingRead.sig || '').startsWith('conclusion:') &&
        Number(existingRead.at) >= Math.max(Number(targetTask.lastConclusionAt) || 0, Number(targetTask.updatedAt) || 0),
      )
      if (!alreadyReadConclusion) {
        this.sessionReadState.set(targetTask.id, {
          unread: true,
          sig: '',
          at: conclusionAt,
        })
      }
      const formatted = formatWebPushNotification({
        kind: 'completed',
        hosts: [...this.hosts.values()],
        hostId,
        hostName: targetHostName,
        task: targetTask,
      })
      void this.broadcastWebPush({
        title: formatted.title,
        body: formatted.body,
        tag: formatted.tag,
        badgeCount: this.computeActionableBadgeCount(Array.isArray(targetApprovals) ? targetApprovals.length : 0),
        data: {
          type: 'completed',
          hostId,
          hostName: targetHostName,
          agentId: targetTask.id,
          url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(targetTask.id)}`,
        },
      })
      try {
        this.onTaskCompleted?.({ hostId, hostName: targetHostName, task: targetTask, approvals: targetApprovals })
      } catch { }
      if (fromTimer) {
        void this.persist()
        this.emitStateChange('task_concluded')
      }
      return true
    }

    for (const task of tasks) {
      const key = `${hostId}:${task.id}`
      if (shouldSuppressTaskPush(task)) {
        cancelPendingCompletion(key)
        continue
      }
      const prevStatus = this.hostTaskStates.get(key)
      const prevConclusionContentSig = this.lastObservedConclusionSigs.get(key)
      const { curStatus, effectiveStatus } = computeTaskEffectiveStatus(task, approvals)
      this.hostTaskStates.set(key, effectiveStatus)

      if (effectiveStatus !== 'idle' || task.turnState === 'interrupted') {
        cancelPendingCompletion(key)
      }

      const isConcludedIdle = effectiveStatus === 'idle' && task.turnState === 'conclusion'
      const conclusionContentSig = isConcludedIdle
        ? `${task.lastStepIndex ?? ''}:${String(task.lastOutput || '').slice(0, 80)}`
        : ''
      if (isConcludedIdle && conclusionContentSig) {
        this.lastObservedConclusionSigs.set(key, conclusionContentSig)
        while (this.lastObservedConclusionSigs.size > 1200) {
          this.lastObservedConclusionSigs.delete(this.lastObservedConclusionSigs.keys().next().value)
        }
      }

      if (!prevStatus) continue

      const wasActiveTurn = prevStatus === 'running' || prevStatus === 'approval'
      const fastIdleToIdleConclusion = Boolean(
        prevStatus === 'idle' &&
        isConcludedIdle &&
        prevConclusionContentSig &&
        conclusionContentSig &&
        conclusionContentSig !== prevConclusionContentSig,
      )
      if ((wasActiveTurn && effectiveStatus === 'idle') || fastIdleToIdleConclusion) {
        if (task.turnState === 'interrupted') {
          cancelPendingCompletion(key)
          continue
        }
        const completionSig = `${task.lastStepIndex ?? ''}:${task.lastConclusionAt || ''}:${String(task.lastOutput || '').slice(0, 80)}`
        if (completionSig && this.pushedCompletionSigs.get(key) === completionSig) continue

        if (this.completionPushDebounceMs > 0) {
          cancelPendingCompletion(key)
          const timer = setTimeout(() => {
            this.pendingCompletionPushTimers.delete(key)
            const curHost = this.hosts.get(hostId)
            const curTasks = Array.isArray(curHost?.bridgeState?.tasks)
              ? curHost.bridgeState.tasks
              : []
            const curTask = curTasks.find(t => t?.id === task.id) || null
            if (!curTask) return
            const curApprovals = Array.isArray(curHost?.bridgeState?.approvals)
              ? curHost.bridgeState.approvals
              : []
            commitCompletionPush(curTask, curHost?.hostName || hostName, curApprovals, { fromTimer: true })
          }, this.completionPushDebounceMs)
          timer.unref?.()
          this.pendingCompletionPushTimers.set(key, { hostId, taskId: task.id, completionSig, timer })
        } else if (commitCompletionPush(task, hostName, approvals, { fromTimer: false })) {
          triggeredUrgentEvent = true
        }
      } else if ((curStatus === 'error' || curStatus === 'failed') && prevStatus !== curStatus) {
        cancelPendingCompletion(key)
        const formatted = formatWebPushNotification({
          kind: 'failed',
          hosts: [...this.hosts.values()],
          hostId,
          hostName,
          task,
        })
        void this.broadcastWebPush({
          title: formatted.title,
          body: formatted.body,
          tag: formatted.tag,
          badgeCount: this.computeActionableBadgeCount(approvals.length),
          data: {
            type: 'failed',
            hostId,
            hostName,
            agentId: task.id,
            url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(task.id)}`,
          },
        })
        triggeredUrgentEvent = true
      }
    }
    return triggeredUrgentEvent
  }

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
        commands: [],
        recentResults: [],
      }
      this.hosts.set(hostId, record)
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
          record.bridgeState = payload.bridgeState
          if (payload.bridgeStateSig) {
            record._lastBridgeStateSig = String(payload.bridgeStateSig)
          }
        } else if (payload.liteHeartbeat && record.bridgeState && payload.systemTelemetry) {
          record.bridgeState.systemTelemetry = payload.systemTelemetry
        }
      }
    }

    const existingTasksCount = Array.isArray(record?.bridgeState?.tasks) ? record.bridgeState.tasks.length : 0
    const expectedTasksCount = Number(payload.expectedTaskCount) || 0
    const needFullSync = Boolean(
      payload.liteHeartbeat
      && (
        !record?._lastBridgeStateSig
        || (payload.bridgeStateSig && record._lastBridgeStateSig !== String(payload.bridgeStateSig))
        || (expectedTasksCount > 0 && existingTasksCount === 0)
      ),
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
        this.onCommandResult(hostId, res)
        const lightResForById =
          res && (res.dataBase64 || (typeof res.content === 'string' && res.content.length > INLINE_TEXT_PREVIEW_MAX_CHARS))
            ? (({ dataBase64, content, ...rest }) => ({ ...rest, hasBlob: true }))(res)
            : res
        const lightResForState =
          lightResForById && Array.isArray(lightResForById.transcript)
            ? (({ transcript, ...rest }) => ({ ...rest, transcriptCount: transcript.length }))(lightResForById)
            : lightResForById
        const existingIdx = res?.id
          ? record.recentResults.findIndex(item => item && item.id === res.id)
          : -1
        if (existingIdx >= 0) {
          record.recentResults[existingIdx] = lightResForState
        } else {
          record.recentResults.push(lightResForState)
        }
        if (res?.id) {
          this.commandResultsById.set(res.id, { hostId, ...lightResForById })
          if (this.commandResultsById.size > 300) {
            const oldest = this.commandResultsById.keys().next().value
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
    if ((payload.bridgeState || Array.isArray(payload.liveApprovalCodes)) && !isStaleSnapshot) {
      const rawCodes = payload.bridgeState
        ? (Array.isArray(payload.bridgeState.approvals) ? payload.bridgeState.approvals.map(a => a?.code) : [])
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
      if (payload.bridgeState) {
        urgentStateTransition = Boolean(this.detectAndTriggerWebPush(hostId, hostName, payload.bridgeState))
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
        })
      }
    }

    const skipCommandPull = Boolean(payload.skipCommandPull)
    const supportsCommandAck = Boolean(payload.supportsCommandAck)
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
          const deliveryStale = Boolean(cmd.deliveredAt && now - cmd.deliveredAt >= 6_000)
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
        const isLowConfidenceAgyPinDrop = Boolean(
          t.harness === 'antigravity-ide' &&
          t.hasLiveSummary === false &&
          t.stateMeta?.source !== 'ls-rpc' &&
          curPin?.pinned === true &&
          t.pinned === false,
        )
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
          pinStateChangedByHarness = true
        } else if (curPin && prevObs === undefined && curPin.pinned !== t.pinned) {
          // On initial host boot, if Hub already holds an explicit user pin decision that hasn't reached the host yet,
          // preserve it and queue a background sync to the host!
          t.pinned = Boolean(curPin.pinned)
          record.commands = record.commands ?? []
          if (!record.commands.some(c => c?.type === 'pin_session' && c?.agentId === t.id)) {
            record.commands.push({
              id: `cmd-pinsync-${randomBytes(3).toString('hex')}`,
              type: 'pin_session',
              agentId: t.id,
              pinned: Boolean(curPin.pinned),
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
    const nextFingerprint = this.computeHostFingerprint(record)
    const urgentPersist =
      urgentStateTransition ||
      hasCommandActivity ||
      pinStateChangedByHarness ||
      livenessChanged
    const stateChanged = urgentPersist || nextFingerprint !== record._lastFingerprint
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
      this.emitStateChange(urgentStateTransition ? 'task_concluded' : 'heartbeat')
    }

    return {
      ok: true,
      staleSnapshotIgnored: isStaleSnapshot,
      ...(needFullSync ? { needFullSync: true } : {}),
      activeHostId: this.activeHostId,
      shouldConnectFeishu: this.activeHostId === hostId,
      commands,
      ...(fsRequests.length > 0 ? { fsRequests } : {}),
      hostsSummary: this.getHostsSummary(),
    }
  }

  computeHostFingerprint(record) {
    const b = this.reconcileBridgeStateApprovals(record?.hostId || '', record?.bridgeState ?? {})
    const tasksSig = Array.isArray(b.tasks)
      ? b.tasks
        .map(t => {
          const tr = Array.isArray(t.transcript) ? t.transcript : []
          const last = tr.at(-1)
          return `${t.id}:${t.title || ''}:${t.pinned ? 1 : 0}:${t.status || ''}:${t.turnState || ''}:${t.sessionRev || ''}:${(t.lastOutput || '').slice(0, 120)}:${t.runningSummary || ''}:${tr.length}:${last?.role || ''}:${(last?.text || '').length}:${(last?.text || '').slice(-40)}:${(last?.thinking || '').length}:${(last?.tools || []).length}:${(t.changedFiles || []).length}:${(t.artifacts || []).length}`
        })
        .join('|')
      : ''
    const appSig = Array.isArray(b.approvals)
      ? b.approvals.map(a => `${a.code}:${a.promptTitle || ''}:${Boolean(a.settling)}:${a.lastError || ''}`).join('|')
      : ''
    const fsSig = `${record?.lastFsListing?.at || 0}:${record?.lastFilePreview?.at || 0}:${record?.lastShareResult?.at || 0}`
    const pluginsSig = Array.isArray(b.antigravityPlugins)
      ? b.antigravityPlugins.map(p => `${p.dir}:${p.enabled ? 1 : 0}:${p.version || ''}`).join('|')
      : ''
    const agySt = b.antigravityStatus
    const agyStatusSig = agySt
      ? `${agySt.mode || ''}:${agySt.hasCli ? 1 : 0}:${agySt.cliAuthenticated === true ? 1 : agySt.cliAuthenticated === false ? 0 : -1}:${agySt.installing ? 1 : 0}:${agySt.installError || ''}`
      : ''
    return `${record?.hostName || ''}:${record?.trust?.status || ''}:${b.agentVersion || ''}:${Boolean(b.remoteActive)}:${Boolean(b.feishuConnected)}:${tasksSig}#${appSig}#${fsSig}#${pluginsSig}#${agyStatusSig}`
  }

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
  }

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
  }

  joinHostWithCode({
    code = '',
    hostId = '',
    hostName = '',
    platform = '',
    arch = '',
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
      this.deviceApprovalEnabled
      && existing
      && existing.hostToken
      && existing.trust?.status !== 'revoked'
      && existing.trust?.status !== 'pending_approval'
    ) {
      return {
        ok: false,
        statusCode: 409,
        error: `电脑 ${cleanHostId} 已绑定受信任凭证；为防越权接管，请先在手机「设备与设置」吊销旧凭证后再重新接入`,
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
  }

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
  }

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
  }

  createPairingCode({ hostId = '', ttlMs = 5 * 60_000 } = {}) {
    const now = this.now()
    for (const [k, v] of this.pairingCodes) {
      if (now > v.expiresAt) this.pairingCodes.delete(k)
    }
    let code = ''
    for (let i = 0; i < 6; i += 1) {
      code += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)]
    }
    const entry = {
      code,
      hostId: hostId || this.activeHostId || '',
      createdAt: now,
      expiresAt: now + ttlMs,
      failedAttempts: 0,
    }
    this.pairingCodes.set(code, entry)
    return entry
  }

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
        if (v.failedAttempts >= PAIRING_MAX_FAILS_PER_WINDOW) {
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
      pairedAt: now,
    }
  }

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
  }

  pullSignalingMessages(targetId) {
    const target = String(targetId ?? '').trim()
    const messages = this.signalingMailboxes.get(target) ?? []
    this.signalingMailboxes.delete(target)
    return { ok: true, targetId: target, messages }
  }

  getTurnCredentials({
    turnUrls = process.env.TURN_URLS ? process.env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean) : [],
    turnSecret = process.env.TURN_SECRET || 'dsh-selfhosted-turn-secret',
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
  }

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
    const entry = {
      id,
      title: String(title || '加密会话分享').slice(0, 120),
      hostId: String(hostId || ''),
      hostName: String(hostName || hostId || ''),
      agentId: String(agentId || ''),
      messageCount: Number(messageCount) || 0,
      sizeBytes,
      ivBase64,
      ciphertextBase64,
      createdAt: this.now(),
    }
    this.shares.set(id, entry)
    while (this.shares.size > MAX_SHARES) {
      const oldest = this.shares.keys().next().value
      this.shares.delete(oldest)
    }
    void this.persist()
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
  }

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
  }

  getShare(shareId) {
    return this.shares.get(shareId) || null
  }

  deleteShare(shareId) {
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
  }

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
  }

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
  }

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
    if (this.activeHostId === hostId) {
      const next = this.hosts.keys().next().value || ''
      this.activeHostId = next
    }
    void this.persist()
    return { ok: existed }
  }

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

    let resolvedApprovalCode = ''
    if (isApprovalCmd) {
      const requestedDecision =
        cmdType === 'approval' ? (commandPayload.allow !== false ? 'approve' : 'deny') : cmdType
      const requestedOptionIndex =
        commandPayload.optionIndex !== undefined
          ? Number(commandPayload.optionIndex) || (requestedDecision === 'approve' ? 1 : 4)
          : null
      resolvedApprovalCode = String(commandPayload.code ?? '').trim().toUpperCase()
      if (!resolvedApprovalCode && commandPayload.agentId && Array.isArray(host.bridgeState?.approvals)) {
        const matched = host.bridgeState.approvals.find(a => a?.agentId === commandPayload.agentId)
        if (matched?.code) resolvedApprovalCode = String(matched.code).trim().toUpperCase()
      }
      if (resolvedApprovalCode) {
        const existingEntry = this.approvalLedger.get(`${cleanHostId}:${resolvedApprovalCode}`)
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
        return { ok: false, statusCode: 413, error: '单次最多上传 4 张图片附件' }
      }
      for (const att of commandPayload.attachments) {
        const b64 = String(att?.dataBase64 || att?.base64 || '').trim()
        if (!b64 || b64.length > 11_500_000) {
          return { ok: false, statusCode: 413, error: '图片附件为空或单张超过 8MB 上限' }
        }
      }
    }

    // Approval commands ALWAYS enforce server-authoritative 45s TTL; client ttlMs/expiresAt cannot bypass it
    const ttlMs = isApprovalCmd
      ? APPROVAL_SETTLING_TTL_MS
      : Number(commandPayload.ttlMs) > 0
        ? Number(commandPayload.ttlMs)
        : DEFAULT_COMMAND_TTL_MS
    const expiresAt = isApprovalCmd
      ? now + APPROVAL_SETTLING_TTL_MS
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
      ...(expiresAt > 0 ? { expiresAt } : {}),
      ...(resolvedApprovalCode ? { code: resolvedApprovalCode } : {}),
    }
    if (isApprovalCmd && resolvedApprovalCode) {
      const decision = cmdType === 'approval' ? (commandPayload.allow !== false ? 'approve' : 'deny') : cmdType
      this.approvalLedger.set(`${cleanHostId}:${resolvedApprovalCode}`, {
        actionId: cmd.id,
        hostId: cleanHostId,
        agentId: String(commandPayload.agentId || ''),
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
  }

  cancelCommand(cmdId) {
    const targetId = String(cmdId ?? '').trim()
    if (!targetId) return { ok: false, error: 'cmdId is required' }
    const now = this.now()
    for (const host of this.hosts.values()) {
      const idx = (host.commands ?? []).findIndex(c => c?.id === targetId)
      if (idx !== -1) {
        const [removed] = host.commands.splice(idx, 1)
        for (const [k, entry] of this.approvalLedger.entries()) {
          if (
            entry?.actionId === targetId ||
            (removed?.code && k === `${host.hostId}:${String(removed.code).trim().toUpperCase()}`)
          ) {
            this.approvalLedger.delete(k)
          }
        }
        const cancelledRes = {
          id: targetId,
          type: removed?.type || '',
          agentId: removed?.agentId || '',
          ok: false,
          cancelled: true,
          error: '已取消排队中的指令',
          at: now,
        }
        host.recentResults = host.recentResults ?? []
        host.recentResults.push(cancelledRes)
        this.commandResultsById.set(targetId, { hostId: host.hostId, ...cancelledRes })
        void this.persist()
        this.emitStateChange('command_cancelled')
        return { ok: true, cancelled: true, commandId: targetId, hostId: host.hostId }
      }
    }
    return { ok: false, error: '该指令已执行或不存在' }
  }

  getCommandResult(cmdId) {
    return this.commandResultsById.get(cmdId) || null
  }

  addSnapshot({ meta = {}, dataBase64 = '', migrationId = '', authHostId = '' } = {}) {
    if (!dataBase64) throw new Error('Snapshot dataBase64 is empty')
    const id = `snap-${this.now().toString(36)}-${randomBytes(8).toString('hex')}`
    const safeMeta = authHostId ? { ...meta, hostId: authHostId } : { ...meta }
    const entry = {
      id,
      createdAt: this.now(),
      meta: {
        ...safeMeta,
        compressedBytes: Number(safeMeta.compressedBytes) || Buffer.from(dataBase64, 'base64').length,
      },
      dataBase64,
    }
    this.snapshots.set(id, entry)
    while (this.snapshots.size > MAX_SNAPSHOTS) {
      const oldestKey = this.snapshots.keys().next().value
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
  }

  getSnapshot(snapshotId) {
    return this.snapshots.get(snapshotId) || null
  }

  deleteSnapshot(snapshotId) {
    const ok = this.snapshots.delete(snapshotId)
    void this.persist()
    return { ok }
  }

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

    const queued = this.queueCommand(sourceHostId, {
      type: 'export_snapshot',
      migrationId,
      includeCredentials: job.includeCredentials,
      note: `迁移 ${job.sourceHostName} -> ${job.targetHostName}`,
    })
    job.exportCommandId = queued.command?.id || ''

    void this.persist()
    return { ok: true, migration: job }
  }

  onCommandResult(hostId, res = {}) {
    const now = this.now()
    const host = this.hosts.get(hostId)
    if (res.type === 'revert_to_step' && res.ok && res.agentId) {
      this.fullTranscriptCache.delete(`${hostId}:${res.agentId}`)
    }
    if (res.type === 'load_full_transcript' && res.ok && res.agentId && Array.isArray(res.transcript)) {
      const liveTask = (host?.bridgeState?.tasks || []).find(t => t?.id === res.agentId)
      this.fullTranscriptCache.set(`${hostId}:${res.agentId}`, {
        at: now,
        sessionRev: liveTask?.sessionRev || '',
        totalCount: Number(res.totalCount) || res.transcript.length,
        transcript: res.transcript,
      })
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
      if (res.type === 'list_files' && res.ok) {
        host.lastFsListing = {
          at: this.now(),
          agentId: res.agentId || '',
          rootCwd: res.rootCwd,
          subDir: res.subDir,
          entries: res.entries,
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
            relPath: res.relPath,
            name: res.name,
            ext: res.ext,
            size: res.size,
            kind: res.kind,
            mime: res.mime || res.mimeType,
            content: res.content,
            dataBase64: res.dataBase64,
          },
          { silentPreview: isSilent },
        )
        if (!isSilent) {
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
  }

  issueMediaTicket(now = this.now()) {
    const bucketMs = 30 * 60_000
    const exp = Math.ceil((now + 2 * 60 * 60_000) / bucketMs) * bucketMs
    const sig = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`mt1.${exp}`)
      .digest('base64url')
    return `mt1.${exp}.${sig}`
  }

  verifyMediaTicket(ticket, now = this.now()) {
    const raw = String(ticket ?? '').trim()
    if (!raw.startsWith('mt1.')) return false
    const parts = raw.split('.')
    if (parts.length !== 3) return false
    const exp = Number(parts[1])
    const sig = parts[2]
    if (!Number.isFinite(exp) || exp <= now || exp - now > 4 * 60 * 60_000 || !sig) return false
    const expected = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`mt1.${exp}`)
      .digest('base64url')
    const a = Buffer.from(sig, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  }

  storeFsHotCache(hostId, relPath, value, ttlMs = 10 * 60_000) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanPath = String(relPath ?? '').trim()
    if (!cleanHost || !cleanPath || !value) return
    const key = `${cleanHost}::${cleanPath}`
    this.fsHotCache.delete(key)
    this.fsHotCache.set(key, {
      value,
      expiresAt: this.now() + ttlMs,
    })
    while (this.fsHotCache.size > 80) {
      const oldestKey = this.fsHotCache.keys().next().value
      this.fsHotCache.delete(oldestKey)
    }
  }

  getFsHotCache(hostId, relPath) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanPath = String(relPath ?? '').trim()
    if (!cleanHost || !cleanPath) return null
    const key = `${cleanHost}::${cleanPath}`
    const hit = this.fsHotCache.get(key)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.fsHotCache.delete(key)
      return null
    }
    this.fsHotCache.delete(key)
    this.fsHotCache.set(key, hit)
    return hit.value
  }

  buildMediaStreamCacheKey(hostId, { cwd = '', path = '', thumb = false, raw = false } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanCwd = String(cwd ?? '').trim().replace(/\/+$/, '')
    const cleanPath = String(path ?? '').trim()
    if (!cleanHost || !cleanPath) return ''
    const variant = raw ? 'raw' : thumb ? 'th' : 'orig'
    return `${cleanHost}::${cleanCwd}::${cleanPath}::${variant}`
  }

  storeMediaStreamCache(key, entry, ttlMs = 90_000) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !entry || !Buffer.isBuffer(entry.buffer)) return
    const byteLen = entry.buffer.length
    if (byteLen === 0 || byteLen > 1.5 * 1024 * 1024) return
    const existing = this.mediaStreamCache.get(cleanKey)
    if (existing) {
      this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - existing.buffer.length)
      this.mediaStreamCache.delete(cleanKey)
    }
    this.mediaStreamCache.set(cleanKey, {
      buffer: entry.buffer,
      mime: String(entry.mime || 'application/octet-stream'),
      etag: String(entry.etag || ''),
      name: String(entry.name || ''),
      variant: String(entry.variant || ''),
      isThumb: Boolean(entry.isThumb),
      origSize: Number(entry.origSize) || 0,
      expiresAt: this.now() + ttlMs,
    })
    this.mediaStreamCacheBytes += byteLen
    while (
      this.mediaStreamCache.size > this.mediaStreamCacheMaxEntries ||
      this.mediaStreamCacheBytes > this.mediaStreamCacheMaxBytes
    ) {
      const oldestKey = this.mediaStreamCache.keys().next().value
      if (!oldestKey) break
      const oldest = this.mediaStreamCache.get(oldestKey)
      this.mediaStreamCache.delete(oldestKey)
      if (oldest) {
        this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - oldest.buffer.length)
      }
    }
  }

  getMediaStreamCache(key) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey) return null
    const hit = this.mediaStreamCache.get(cleanKey)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.mediaStreamCache.delete(cleanKey)
      this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - hit.buffer.length)
      return null
    }
    this.mediaStreamCache.delete(cleanKey)
    this.mediaStreamCache.set(cleanKey, hit)
    return hit
  }

  buildHlsSegmentCacheKey(hostId, { sessionHash = '', cwd = '', path = '', raw = false, segment = '' } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanSeg = String(segment ?? '').trim()
    const cleanHash = String(sessionHash ?? '').trim()
    const cleanPath = String(path ?? '').trim()
    if (!cleanHost || !cleanSeg) return ''
    if (cleanHash) {
      return `${cleanHost}::h:${cleanHash}::${cleanSeg}`
    }
    if (!cleanPath) return ''
    const cleanCwd = String(cwd ?? '').trim().replace(/\/+$/, '')
    return `${cleanHost}::${cleanCwd}::${cleanPath}::${raw ? 'raw' : 'std'}::${cleanSeg}`
  }

  storeHlsSegmentCache(key, entry, ttlMs = 10 * 60_000) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !entry || !Buffer.isBuffer(entry.buffer)) return
    const byteLen = entry.buffer.length
    if (byteLen === 0 || byteLen > 3.5 * 1024 * 1024) return
    const existing = this.hlsSegmentCache.get(cleanKey)
    if (existing) {
      this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - existing.buffer.length)
      this.hlsSegmentCache.delete(cleanKey)
    }
    this.hlsSegmentCache.set(cleanKey, {
      buffer: entry.buffer,
      variant: String(entry.variant || ''),
      expiresAt: this.now() + ttlMs,
    })
    this.hlsSegmentCacheBytes += byteLen
    while (
      this.hlsSegmentCache.size > this.hlsSegmentCacheMaxEntries ||
      this.hlsSegmentCacheBytes > this.hlsSegmentCacheMaxBytes
    ) {
      const oldestKey = this.hlsSegmentCache.keys().next().value
      if (!oldestKey) break
      const oldest = this.hlsSegmentCache.get(oldestKey)
      this.hlsSegmentCache.delete(oldestKey)
      if (oldest) {
        this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - oldest.buffer.length)
      }
    }
  }

  getHlsSegmentCache(key) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey) return null
    const hit = this.hlsSegmentCache.get(cleanKey)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.hlsSegmentCache.delete(cleanKey)
      this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - hit.buffer.length)
      return null
    }
    this.hlsSegmentCache.delete(cleanKey)
    this.hlsSegmentCache.set(cleanKey, hit)
    return hit
  }

  drainPendingFsRequests(hostId) {
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost || this.pendingFsRequests.size === 0) return []
    const now = this.now()
    const out = []
    for (const [reqId, entry] of this.pendingFsRequests.entries()) {
      if (now > entry.expiresAt) {
        clearTimeout(entry.timer)
        this.pendingFsRequests.delete(reqId)
        entry.resolve({ ok: false, status: 504, meta: { ok: false, status: 504, error: 'FS request expired' }, buffer: null })
        continue
      }
      if (entry.hostId === cleanHost && !entry.dispatchedViaHb) {
        entry.dispatchedViaHb = true
        out.push(entry.fsReq)
      }
    }
    return out
  }

  dispatchFastFsRequest(hostId, reqSpec = {}, { timeoutMs = 12_000, signal = null } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const host = this.hosts.get(cleanHost)
    if (!cleanHost || !host) {
      return Promise.resolve({
        ok: false,
        status: 404,
        meta: { ok: false, status: 404, error: `Unknown host: ${cleanHost}` },
        buffer: null,
      })
    }
    if (host.trust?.status === 'revoked' || host.trust?.status === 'pending_approval') {
      return Promise.resolve({
        ok: false,
        status: 403,
        meta: { ok: false, status: 403, error: `Host access blocked: ${cleanHost}` },
        buffer: null,
      })
    }
    if (this.pendingFsRequests.size >= 32) {
      return Promise.resolve({
        ok: false,
        status: 429,
        meta: { ok: false, status: 429, error: 'Too many concurrent file tunnel requests' },
        buffer: null,
      })
    }
    if (!this.isOnline(host)) {
      return Promise.resolve({
        ok: false,
        status: 503,
        meta: { ok: false, status: 503, error: `Host offline: ${cleanHost}` },
        buffer: null,
      })
    }
    if (signal?.aborted) {
      return Promise.resolve({
        ok: false,
        status: 499,
        meta: { ok: false, status: 499, error: 'Client closed connection' },
        buffer: null,
      })
    }
    const now = this.now()
    const reqId = `fsr-${randomBytes(8).toString('hex')}`
    const fsReq = {
      reqId,
      hostId: cleanHost,
      op: String(reqSpec.op || 'read'),
      path: String(reqSpec.path || ''),
      cwd: String(reqSpec.cwd || ''),
      agentId: String(reqSpec.agentId || ''),
      rangeHeader: String(reqSpec.rangeHeader || ''),
      ifNoneMatch: String(reqSpec.ifNoneMatch || ''),
      thumb: Boolean(reqSpec.thumb),
      transcode: Boolean(reqSpec.transcode),
      fastPreview: Boolean(reqSpec.fastPreview),
      download: Boolean(reqSpec.download),
      raw: Boolean(reqSpec.raw),
      ...(reqSpec.segment ? { segment: String(reqSpec.segment) } : {}),
      ...(reqSpec.sdp ? { sdp: String(reqSpec.sdp) } : {}),
      createdAt: now,
    }
    return new Promise(resolve => {
      let settled = false
      let onAbort = null
      const finish = (payload, { notifyHostAbort = false } = {}) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (signal && onAbort) {
          try {
            signal.removeEventListener('abort', onAbort)
          } catch { }
        }
        const hadPending = this.pendingFsRequests.delete(reqId)
        if (notifyHostAbort && hadPending) {
          this.emitHostFsAbort(cleanHost, reqId)
        }
        resolve(payload)
      }
      const timer = setTimeout(() => {
        finish(
          {
            ok: false,
            status: 504,
            meta: { ok: false, status: 504, error: `等待电脑端响应文件流超时（${Math.round(timeoutMs / 1000)}s）` },
            buffer: null,
          },
          { notifyHostAbort: true },
        )
      }, timeoutMs)
      timer.unref?.()
      if (signal && typeof signal.addEventListener === 'function') {
        onAbort = () => {
          finish(
            {
              ok: false,
              status: 499,
              meta: { ok: false, status: 499, error: 'Client closed connection' },
              buffer: null,
            },
            { notifyHostAbort: true },
          )
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.pendingFsRequests.set(reqId, {
        reqId,
        hostId: cleanHost,
        fsReq,
        createdAt: now,
        expiresAt: now + timeoutMs,
        dispatchedViaHb: false,
        timer,
        resolve: finish,
      })
      this.emitHostFsRequest(cleanHost, fsReq)
    })
  }

  fulfillFastFsRequest(reqId, meta = {}, buffer = null, stream = null) {
    const cleanId = String(reqId ?? '').trim()
    const entry = this.pendingFsRequests.get(cleanId)
    if (!entry) {
      return { ok: false, status: 404, error: 'Unknown or expired fs request' }
    }
    const claimedHostId = String(meta?.hostId ?? '').trim()
    if (claimedHostId && entry.hostId && claimedHostId !== entry.hostId) {
      return { ok: false, status: 403, error: 'Host mismatch for fs tunnel request' }
    }
    clearTimeout(entry.timer)
    this.pendingFsRequests.delete(cleanId)
    let onStreamDone = null
    let streamDone = null
    const hasStream = Boolean(stream && (typeof stream.pipe === 'function' || Symbol.asyncIterator in stream))
    if (hasStream) {
      // Guard against unhandled 'error' events on raw HTTP streams before/after pipeline attaches
      if (typeof stream.on === 'function') {
        stream.on('error', () => { })
      }
      streamDone = new Promise(resolveDone => {
        let settled = false
        onStreamDone = () => {
          if (settled) return
          settled = true
          resolveDone()
        }
      })
      if (typeof stream.once === 'function') {
        stream.once('error', () => onStreamDone?.())
        stream.once('aborted', () => onStreamDone?.())
      }
    }
    entry.resolve({
      ok: meta?.ok !== false,
      status: Number(meta?.status) || (meta?.ok === false ? 400 : 200),
      meta: meta || {},
      buffer: Buffer.isBuffer(buffer) ? buffer : null,
      stream: hasStream ? stream : null,
      onStreamDone,
    })
    return { ok: true, reqId: cleanId, hostId: entry.hostId, streamDone, onStreamDone }
  }
}
