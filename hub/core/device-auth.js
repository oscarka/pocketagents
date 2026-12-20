import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const deviceAuthMethods = {
  setTokenSecret(secret = '', { rotateSeed = false } = {}) {
    this.tokenSecret = String(secret ?? '').trim()
    this._cachedMediaTicketKey = null
    this._cachedHostTokenKey = null
    if (rotateSeed) {
      this.mediaSeed = randomBytes(32).toString('hex')
      void this.persist()
    }
  },

  getPrimaryMediaTicketKey() {
    const signingExtra = String(process.env.HUB_SIGNING_SECRET || '').trim()
    const bindSeed = Boolean(this.deviceApprovalEnabled || this.stateFile || signingExtra)
    const sig = `${this.tokenSecret || ''}|${bindSeed ? 1 : 0}|${this.mediaSeed || ''}|${signingExtra}`
    if (this._cachedMediaTicketKey && this._cachedMediaTicketKey.sig === sig) {
      return this._cachedMediaTicketKey.key
    }
    let key
    if (this.tokenSecret) {
      const ctx = bindSeed ? `dsh-media-ticket-v2:${this.mediaSeed}:${signingExtra}` : 'dsh-media-ticket-v1'
      key = createHmac('sha256', this.tokenSecret).update(ctx).digest()
    } else {
      key = Buffer.from(this.mediaSeed, 'hex')
    }
    this._cachedMediaTicketKey = { sig, key }
    return key
  },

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
  },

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
  },

  clearSecurityEvents() {
    this.securityEvents = []
    this.securityIpHits.clear()
    this.securityAlertCooldowns.clear()
    void this.persist()
    this.emitStateChange('security_cleared')
    return { ok: true, securitySummary: this.getSecuritySummary() }
  },

  registerTrustedDevice({ deviceId = '', name = '', userAgent = '', ip = '', scope = 'admin', memberId = '' } = {}) {
    const now = this.now()
    const rawCleanId =
      String(deviceId || '')
        .trim()
        .replace(/[^a-zA-Z0-9._:-]/g, '')
        .slice(0, 64) || `devid_${randomBytes(6).toString('hex')}`
    const cleanMemberId = String(memberId || '').trim()
    const normalizedScope =
      scope === 'member' && cleanMemberId
        ? 'member'
        : scope === 'device'
          ? 'device'
          : 'admin'
    const resolvedMemberId = normalizedScope === 'member' ? cleanMemberId : ''

    // Namespace member device IDs strictly under `mem:<memberId>:` so a member can NEVER overwrite
    // an admin or sibling member device entry, and prevent an admin re-login on the same browser
    // from silently inheriting a prior member scope.
    let storageId = rawCleanId
    if (normalizedScope === 'member') {
      const memPrefix = `mem:${resolvedMemberId}:`
      const stripped = rawCleanId.startsWith(memPrefix)
        ? rawCleanId.slice(memPrefix.length)
        : rawCleanId.replace(/^mem:[^:]+:/, '')
      storageId = `${memPrefix}${stripped || randomBytes(6).toString('hex')}`.slice(0, 96)
    } else {
      const maybeExisting = this.trustedDevices.get(rawCleanId)
      if (maybeExisting && (maybeExisting.scope !== normalizedScope || (maybeExisting.memberId || '') !== '')) {
        storageId = `devid_${randomBytes(6).toString('hex')}`
      }
    }

    const existing = this.trustedDevices.get(storageId)
    const isSameIdentity = Boolean(
      existing &&
      existing.scope === normalizedScope &&
      String(existing.memberId || '') === resolvedMemberId,
    )
    const token = isSameIdentity && existing?.token ? existing.token : `dev_${randomBytes(24).toString('hex')}`
    const entry = {
      id: storageId,
      name: String(name || (isSameIdentity ? existing?.name : '') || '已信任设备').trim().slice(0, 80) || '已信任设备',
      userAgent: String(userAgent || (isSameIdentity ? existing?.userAgent : '') || '').slice(0, 180),
      ip: String(ip || (isSameIdentity ? existing?.ip : '') || '').slice(0, 64),
      scope: normalizedScope,
      ...(resolvedMemberId ? { memberId: resolvedMemberId } : {}),
      token,
      tokenPreview: `${token.slice(0, 8)}...${token.slice(-4)}`,
      approvedAt: (isSameIdentity && existing?.approvedAt) || now,
      lastSeen: now,
    }
    this.trustedDevices.set(storageId, entry)
    void this.persist()
    return { device: entry, deviceToken: token }
  },

  verifyTrustedDeviceToken(candidateToken = '') {
    const candidate = String(candidateToken ?? '').trim()
    if (!candidate || !candidate.startsWith('dev_')) return null
    const a = Buffer.from(candidate)
    for (const dev of this.trustedDevices.values()) {
      if (!dev?.token) continue
      const b = Buffer.from(String(dev.token))
      if (a.length === b.length && timingSafeEqual(a, b)) {
        if (dev.scope === 'member') {
          const activeMember = this.getActiveMember?.(dev.memberId)
          if (!activeMember) return null
          const now = this.now()
          if (!activeMember.lastSeen || now - Number(activeMember.lastSeen) >= 60_000) {
            activeMember.lastSeen = now
          }
        }
        // Quantize trusted device lastSeen updates to 60s buckets to avoid churning accessControl on every SSE delta
        const now = this.now()
        if (!dev.lastSeen || now - Number(dev.lastSeen) >= 60_000) {
          dev.lastSeen = now
        }
        return dev
      }
    }
    return null
  },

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
  },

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
  },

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
  },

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
  },

  revokeTrustedDevice(deviceId = '') {
    const cleanId = String(deviceId || '').trim()
    if (!this.trustedDevices.has(cleanId)) {
      return { ok: false, error: '未找到指定信任设备' }
    }
    const target = this.trustedDevices.get(cleanId)
    const isAdminDevice = d => d?.scope !== 'device' && d?.scope !== 'member'
    const adminCount = [...this.trustedDevices.values()].filter(isAdminDevice).length
    if (this.deviceApprovalEnabled && isAdminDevice(target) && adminCount <= 1) {
      return { ok: false, error: '这是最后一台受信任设备，为防止将自己锁在外面，请先关闭「新设备登录审批」或先批准另一台设备' }
    }
    this.trustedDevices.delete(cleanId)
    if (target?.scope === 'member' && target.memberId) {
      this._disconnectMemberSseStreams?.(target.memberId, 'device_revoked')
    }
    void this.persist()
    this.emitStateChange('device_revoked')
    return { ok: true, revokedId: cleanId, accessControl: this.getAccessControlState() }
  },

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
  },

  getAccessControlState(currentDeviceId = '') {
    const now = this.now()
    for (const [k, v] of this.pendingDeviceLogins.entries()) {
      if (now > v.expiresAt) this.pendingDeviceLogins.delete(k)
    }
    const trustedDevices = [...this.trustedDevices.values()]
      .filter(d => d?.scope !== 'member')
      .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
      .map(d => ({
        id: d.id,
        name: d.name,
        ip: d.ip,
        scope: d.scope || 'admin',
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
  },

  getHostTokenSigningKey() {
    const signingExtra = String(process.env.HUB_SIGNING_SECRET || '').trim()
    const bindSeed = Boolean(this.deviceApprovalEnabled || signingExtra)
    const sig = `${this.tokenSecret || ''}|${bindSeed ? 1 : 0}|${this.mediaSeed || ''}|${signingExtra}`
    if (this._cachedHostTokenKey && this._cachedHostTokenKey.sig === sig) {
      return this._cachedHostTokenKey.key
    }
    const key = this.tokenSecret
      ? createHmac('sha256', this.tokenSecret)
        .update(bindSeed ? `dsh-host-token-v2:${this.mediaSeed}:${signingExtra}` : 'dsh-host-token-v1')
        .digest()
      : createHmac('sha256', Buffer.from(this.mediaSeed, 'hex')).update('dsh-host-token-v1').digest()
    this._cachedHostTokenKey = { sig, key }
    return key
  },

  issueSignedHostToken(hostId) {
    const cleanHostId = String(hostId ?? '').trim()
    const nonceHex = randomBytes(8).toString('hex')
    const macHex = createHmac('sha256', this.getHostTokenSigningKey())
      .update(`${cleanHostId}:${nonceHex}`)
      .digest('hex')
      .slice(0, 32)
    return `hst_${nonceHex}${macHex}`
  },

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
  },
}
