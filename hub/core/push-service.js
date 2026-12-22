import { randomBytes } from 'node:crypto'
import { sendWebPushNotification } from '../web-push.js'
import { getApnsPublicStatus } from '../apns-push.js'
import { formatWebPushNotification, shouldSuppressTaskPush } from '../push-formatter.js'

const ALLOWED_WEB_PUSH_HOST_PATTERNS = [
  /^fcm\.googleapis\.com$/,
  /^[a-z0-9-]+\.fcm\.googleapis\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
  /^[a-z0-9.-]+\.push\.samsungosp\.com$/,
  /^[a-z0-9.-]+\.push\.hicloud\.com$/,
  /^push-api\.cloud\.huawei\.com$/,
  /^android\.googleapis\.com$/,
]

function isAllowedWebPushHost(host = '') {
  const clean = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!clean) return false
  if (ALLOWED_WEB_PUSH_HOST_PATTERNS.some(re => re.test(clean))) return true
  const extraRaw = String(process.env.HUB_ALLOWED_PUSH_HOSTS || '').trim()
  if (extraRaw) {
    for (const part of extraRaw.split(',')) {
      const rule = part.trim().toLowerCase().replace(/\.+$/, '')
      if (!rule) continue
      if (rule.startsWith('*.')) {
        const suffix = rule.slice(1)
        if (clean.endsWith(suffix) && clean.length > suffix.length) return true
      } else if (clean === rule) {
        return true
      }
    }
  }
  return false
}

export const pushServiceMethods = {
  getVapidPublicKey() {
    return this.vapidKeys.publicKey
  },

  addPushSubscription({ subscription, deviceName = 'iPhone / Web App', userAgent = '', ownerMemberId = '' } = {}) {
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
    if (isUnsafePushHost || !isAllowedWebPushHost(epHost)) {
      return { ok: false, error: 'Web Push 订阅地址仅允许标准浏览器推送服务商（Apple / Google FCM / Mozilla / Windows / Huawei）的 HTTPS 端点' }
    }
    const endpointHost = parsedEp.host || 'push-service'
    const cleanOwner = String(ownerMemberId || '').trim()
    const existing = this.pushSubscriptions.get(endpoint)
    if (existing && String(existing.ownerMemberId || '') !== cleanOwner) {
      return { ok: false, forbidden: true, error: '该推送端点已绑定其他账号，禁止覆盖' }
    }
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
      ownerMemberId: cleanOwner,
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
  },

  removePushSubscription(idOrEndpoint, { ownerMemberId = null } = {}) {
    const target = String(idOrEndpoint ?? '').trim()
    if (!target) return { ok: false }
    const canDelete = sub =>
      ownerMemberId === null || String(sub?.ownerMemberId || '') === String(ownerMemberId || '')
    if (this.pushSubscriptions.has(target)) {
      const sub = this.pushSubscriptions.get(target)
      if (!canDelete(sub)) return { ok: false, forbidden: true }
      this.unsubscribedEndpoints.add(target)
      this.pushSubscriptions.delete(target)
      void this.persist()
      this.emitStateChange('push_unsubscribed')
      return { ok: true }
    }
    for (const [ep, sub] of this.pushSubscriptions) {
      if (sub.id === target) {
        if (!canDelete(sub)) return { ok: false, forbidden: true }
        this.unsubscribedEndpoints.add(ep)
        this.pushSubscriptions.delete(ep)
        void this.persist()
        this.emitStateChange('push_unsubscribed')
        return { ok: true }
      }
    }
    return { ok: false }
  },

  listPushSubscriptions({ ownerMemberId = null } = {}) {
    return [...this.pushSubscriptions.values()]
      .filter(sub => ownerMemberId === null || String(sub?.ownerMemberId || '') === String(ownerMemberId || ''))
      .map(sub => ({
      id: sub.id,
      deviceName: sub.deviceName,
      endpointHost: sub.endpointHost,
      createdAt: sub.createdAt,
      lastSentAt: sub.lastSentAt || 0,
    }))
  },

  addApnsDevice({
    deviceToken = '',
    deviceName = 'iPhone 原生 App',
    apnsEnv = 'sandbox',
    bundleId = '',
    appVersion = '',
    userAgent = '',
    ownerMemberId = '',
  } = {}) {
    const cleanToken = String(deviceToken ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (cleanToken.length < 32 || cleanToken.length > 512) {
      return { ok: false, error: '无效的 Apple APNs 设备令牌 (deviceToken)' }
    }
    const normEnv = String(apnsEnv || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox'
    const cleanOwner = String(ownerMemberId || '').trim()
    const existing = this.apnsDevices.get(cleanToken)
    if (existing && String(existing.ownerMemberId || '') !== cleanOwner) {
      return { ok: false, forbidden: true, error: '该 APNs 设备令牌已绑定其他账号，禁止覆盖' }
    }
    const now = this.now()
    const record = {
      id: existing?.id || `apns-${randomBytes(4).toString('hex')}`,
      deviceToken: cleanToken,
      tokenPreview: `${cleanToken.slice(0, 8)}…${cleanToken.slice(-6)}`,
      deviceName: String(deviceName || 'iPhone 原生 App').slice(0, 64),
      apnsEnv: normEnv,
      bundleId: String(bundleId || this.apnsConfig?.bundleId || '').slice(0, 128),
      appVersion: String(appVersion || '').slice(0, 32),
      userAgent: String(userAgent || '').slice(0, 160),
      ownerMemberId: cleanOwner,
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
  },

  removeApnsDevice(idOrToken, { ownerMemberId = null } = {}) {
    const raw = String(idOrToken ?? '').trim()
    if (!raw) return { ok: false }
    const canDelete = dev =>
      ownerMemberId === null || String(dev?.ownerMemberId || '') === String(ownerMemberId || '')
    const cleanToken = raw.replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (cleanToken && this.apnsDevices.has(cleanToken)) {
      const dev = this.apnsDevices.get(cleanToken)
      if (!canDelete(dev)) return { ok: false, forbidden: true }
      this.apnsDevices.delete(cleanToken)
      void this.persist()
      this.emitStateChange('apns_unsubscribed')
      return { ok: true }
    }
    for (const [tok, dev] of this.apnsDevices) {
      if (dev.id === raw) {
        if (!canDelete(dev)) return { ok: false, forbidden: true }
        this.apnsDevices.delete(tok)
        void this.persist()
        this.emitStateChange('apns_unsubscribed')
        return { ok: true }
      }
    }
    return { ok: false }
  },

  listApnsDevices({ ownerMemberId = null } = {}) {
    return [...this.apnsDevices.values()]
      .filter(dev => ownerMemberId === null || String(dev?.ownerMemberId || '') === String(ownerMemberId || ''))
      .map(dev => ({
      id: dev.id,
      deviceName: dev.deviceName,
      tokenPreview: dev.tokenPreview || `${dev.deviceToken.slice(0, 8)}…${dev.deviceToken.slice(-6)}`,
      apnsEnv: dev.apnsEnv || 'sandbox',
      bundleId: dev.bundleId || '',
      appVersion: dev.appVersion || '',
      createdAt: dev.createdAt,
      lastSentAt: dev.lastSentAt || 0,
    }))
  },

  async broadcastApnsPush(payloadObj = {}, { skipPersist = false, targetMemberId = '' } = {}) {
    const cleanTarget = String(targetMemberId || '').trim()
    if (cleanTarget) {
      const activeMember = this.getActiveMember?.(cleanTarget)
      const payloadHostId = String(payloadObj?.data?.hostId || '').trim()
      if (!activeMember || (payloadHostId && !this.canMemberAccessHost?.(activeMember, payloadHostId))) {
        const apnsStatus = getApnsPublicStatus(this.apnsConfig)
        return { ok: true, configured: apnsStatus.configured, sentCount: 0, totalDevices: 0, results: [] }
      }
    }
    const devices = [...this.apnsDevices.values()].filter(
      dev => String(dev?.ownerMemberId || '') === cleanTarget,
    )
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
    let sentCount = 0
    const results = await Promise.all(
      devices.map(async dev => {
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
          return {
            id: dev.id,
            channel: 'apns',
            deviceName: dev.deviceName,
            apnsEnv: dev.apnsEnv,
            ...res,
          }
        } catch (error) {
          return {
            id: dev.id,
            channel: 'apns',
            deviceName: dev.deviceName,
            ok: false,
            error: error?.message || 'apns failed',
          }
        }
      }),
    )
    if (!skipPersist) this.schedulePersist()
    return {
      ok: true,
      configured: apnsStatus.configured,
      sentCount,
      totalDevices: devices.length,
      results,
    }
  },

  async broadcastWebPush(payloadObj = {}, { targetMemberId = '' } = {}) {
    const cleanTarget = String(targetMemberId || '').trim()
    if (cleanTarget) {
      const activeMember = this.getActiveMember?.(cleanTarget)
      const payloadHostId = String(payloadObj?.data?.hostId || '').trim()
      if (!activeMember || (payloadHostId && !this.canMemberAccessHost?.(activeMember, payloadHostId))) {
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
    }
    const subs = [...this.pushSubscriptions.values()].filter(
      sub => String(sub?.ownerMemberId || '') === cleanTarget,
    )
    const apnsCount = [...this.apnsDevices.values()].filter(
      dev => String(dev?.ownerMemberId || '') === cleanTarget,
    ).length
    const record = {
      id: `push-${randomBytes(4).toString('hex')}`,
      at: this.now(),
      ownerMemberId: cleanTarget,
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

    // Channel 1 (W3C Web Push) + Channel 2 (Native iOS APNs) run concurrently so slow endpoints never stall other devices
    let webPushSent = 0
    const [webPushResults, apnsOut] = await Promise.all([
      Promise.all(
        subs.map(async sub => {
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
            return {
              id: sub.id,
              channel: 'webpush',
              deviceName: sub.deviceName,
              ok: Boolean(res.ok),
              status: Number(res.status) || 0,
              expired: Boolean(res.expired),
              ...(res.ok ? {} : { error: res.expired ? '订阅已失效并自动清理' : (res.status ? `推送服务返回 HTTP ${res.status}` : '推送发送失败') }),
            }
          } catch {
            return { id: sub.id, channel: 'webpush', deviceName: sub.deviceName, ok: false, error: '推送发送失败' }
          }
        }),
      ),
      apnsCount > 0
        ? this.broadcastApnsPush(payloadObj, { skipPersist: true, targetMemberId: cleanTarget }).catch(() => ({
          sentCount: 0,
          totalDevices: 0,
          results: [],
        }))
        : Promise.resolve({ sentCount: 0, totalDevices: 0, results: [] }),
    ])

    const apnsSent = apnsOut.sentCount || 0
    const apnsTotal = apnsOut.totalDevices || 0
    record.sentCount += apnsSent
    const results = [...webPushResults, ...(apnsOut.results || [])]

    if (record.totalSubscriptions > 0 && process.env.DSH_SILENCE_PUSH_LOG !== '1') {
      const pushType = String(record.data?.type || 'generic').replace(/[\r\n\s]+/g, '_')
      const hostTag = String(record.data?.hostId || '-').replace(/[\r\n\s]+/g, '_').slice(0, 32)
      const rawAgent = String(record.data?.agentId || '-')
      const agentShort = rawAgent.length > 22 ? rawAgent.slice(0, 22) : rawAgent
      const codePart = record.data?.code ? ` code=${String(record.data.code).slice(0, 32)}` : ''
      const badgeVal = Number(payloadObj.badgeCount)
      const badgePart = Number.isFinite(badgeVal) && badgeVal >= 0 ? ` badge=${Math.min(99, Math.floor(badgeVal))}` : ''
      const safeTitle = String(record.title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 48)
      console.log(
        `[push] type=${pushType} sent=${record.sentCount}/${record.totalSubscriptions} web=${webPushSent}/${subs.length} apns=${apnsSent}/${apnsTotal}${badgePart} host=${hostTag} agent=${agentShort}${codePart} title=${JSON.stringify(safeTitle)}`,
      )
    }

    this.schedulePersist()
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
  },

  computeActionableBadgeCount(currentApprovalsCount = 0, { targetMemberId = '' } = {}) {
    const now = this.now()
    const cleanTarget = String(targetMemberId || '').trim()
    const BADGE_UNREAD_MAX_AGE_MS = 24 * 3600_000
    const onlineActionableIdleTaskMap = new Map()
    const onlineApprovalSessionIds = new Set()
    const anyKnownTaskIds = new Set()
    let onlineApprovalsTotal = 0

    for (const host of this.hosts.values()) {
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      const hostApprovals = Array.isArray(host?.bridgeState?.approvals) ? host.bridgeState.approvals : []
      // Fix: host liveness field is `host.lastSeen` (keep `lastSeenAt` fallback for backwards compatibility)
      const isOnline = now - Number(host?.lastSeen || host?.lastSeenAt || 0) <= 60_000
      const taskById = new Map()
      for (const t of tasks) {
        if (!t?.id) continue
        const tid = String(t.id)
        anyKnownTaskIds.add(tid)
        taskById.set(tid, t)
      }
      if (!isOnline) continue

      const hostApprovalAgentIds = new Set()
      for (const app of hostApprovals) {
        const code = String(app?.code || '').trim().toUpperCase()
        if (code) {
          const ledger = this.approvalLedger.get(`${host.hostId}:${code}`)
          if (ledger && (ledger.status === 'settling' || ledger.status === 'settled')) continue
        }
        const matchedTask = app?.agentId ? taskById.get(String(app.agentId)) : null
        if (matchedTask && shouldSuppressTaskPush(matchedTask)) continue
        const appOwner = String(
          app?.ownerMemberId || matchedTask?.ownerMemberId || this.getSessionOwner?.(host.hostId, app?.agentId) || '',
        ).trim()
        if (appOwner !== cleanTarget) continue
        onlineApprovalsTotal += 1
        if (app?.agentId) {
          const aid = String(app.agentId)
          onlineApprovalSessionIds.add(aid)
          hostApprovalAgentIds.add(aid)
        }
      }

      for (const t of tasks) {
        if (!t?.id || shouldSuppressTaskPush(t)) continue
        const taskOwner = String(t.ownerMemberId || this.getSessionOwner?.(host.hostId, t.id) || '').trim()
        if (taskOwner !== cleanTarget) continue
        const tid = String(t.id)
        const st = String(t.status || 'unknown')
        const isActiveNow =
          st === 'running'
          || st === 'approval'
          || Boolean(t.isMidTurn)
          || Boolean(t.hasActiveBackgroundTask)
          || hostApprovalAgentIds.has(tid)
          || t.turnState === 'running'
          || t.turnState === 'approval'
        if (!isActiveNow) {
          onlineActionableIdleTaskMap.set(tid, t)
        }
      }
    }

    let unreadCount = 0
    let clearedStale = false
    for (const [sessionId, entry] of this.sessionReadState.entries()) {
      if (!entry?.unread) continue
      const sid = String(sessionId)
      const unreadAt = Number(entry.at || 0)
      const isExpired = unreadAt > 0 && now - unreadAt > BADGE_UNREAD_MAX_AGE_MS
      if (isExpired || (!anyKnownTaskIds.has(sid) && now - unreadAt > 6 * 3600_000)) {
        // Clear stale >24h or deleted-session ghost unread markers so Home Screen badge never bloats forever
        entry.unread = false
        clearedStale = true
        continue
      }
      if (onlineApprovalSessionIds.has(sid)) continue
      const idleTask = onlineActionableIdleTaskMap.get(sid)
      if (!idleTask) continue
      const userSpokeAfterUnread =
        Number(idleTask.lastUserInputAt || 0) > unreadAt
        && idleTask.turnState !== 'conclusion'
        && idleTask.turnState !== 'interrupted'
      if (userSpokeAfterUnread) {
        entry.unread = false
        entry.sig = ''
        entry.at = Math.max(unreadAt, Number(idleTask.lastUserInputAt) || 0)
        clearedStale = true
        continue
      }
      unreadCount += 1
    }
    if (clearedStale) {
      this.schedulePersist()
    }
    const effectiveApprovals = Math.max(onlineApprovalsTotal, Number(currentApprovalsCount) || 0)
    return Math.max(1, effectiveApprovals + unreadCount)
  },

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
      const isQuestionKind = app.kind === 'question' || Array.isArray(app.questions)
      const compactPushOptions = !isQuestionKind && Array.isArray(app.options) && app.options.length > 0
        ? app.options.slice(0, 4).map((opt, idx) => ({
          index: Number(opt?.index) || (idx + 1),
          label: String(typeof opt === 'string' ? opt : (opt?.label || '')).slice(0, 90),
          ...(opt && typeof opt === 'object' && opt.isSyntheticAlways ? { isSyntheticAlways: true } : {}),
        }))
        : undefined
      const buildCompactPushQuestions = (rawList, { maxQuestions = 3, maxOptions = 4, maxQLen = 120, maxLabelLen = 60, includeDesc = true } = {}) =>
        rawList.slice(0, maxQuestions).map((q, qIdx) => ({
          id: String(q?.id || `q_${qIdx + 1}`).slice(0, 40),
          ...(q?.header ? { header: String(q.header).slice(0, 32) } : {}),
          question: String(q?.question || q?.title || '').slice(0, maxQLen),
          ...(q?.multiSelect ? { multiSelect: true } : {}),
          options: (Array.isArray(q?.options) ? q.options : []).slice(0, maxOptions).map((opt, oIdx) => ({
            label: String(typeof opt === 'string' ? opt : (opt?.label || `选项 ${oIdx + 1}`)).slice(0, maxLabelLen),
            ...(includeDesc && opt && typeof opt === 'object' && opt.description
              ? { description: String(opt.description).slice(0, 48) }
              : {}),
          })),
        }))
      let compactPushQuestions = isQuestionKind && Array.isArray(app.questions) && app.questions.length > 0
        ? buildCompactPushQuestions(app.questions)
        : undefined
      if (compactPushQuestions && Buffer.byteLength(JSON.stringify(compactPushQuestions), 'utf8') > 1600) {
        compactPushQuestions = buildCompactPushQuestions(app.questions, {
          maxQuestions: 3,
          maxOptions: 4,
          maxQLen: 80,
          maxLabelLen: 36,
          includeDesc: false,
        })
      }
      if (compactPushQuestions && Buffer.byteLength(JSON.stringify(compactPushQuestions), 'utf8') > 1600) {
        compactPushQuestions = buildCompactPushQuestions(app.questions, {
          maxQuestions: 2,
          maxOptions: 3,
          maxQLen: 60,
          maxLabelLen: 28,
          includeDesc: false,
        })
      }
      const appOwnerMemberId = String(
        app.ownerMemberId || matchedTask?.ownerMemberId || this.getSessionOwner?.(hostId, app.agentId) || '',
      ).trim()
      const ownedApprovalsLen = Array.isArray(activeApprovalsLen)
        ? activeApprovalsLen.filter(a => String(a?.ownerMemberId || this.getSessionOwner?.(hostId, a?.agentId) || '').trim() === appOwnerMemberId).length
        : (appOwnerMemberId ? 1 : activeApprovalsLen)
      const pushPayload = {
        title: formatted.title,
        body: formatted.body,
        tag: formatted.tag,
        badgeCount: this.computeActionableBadgeCount(ownedApprovalsLen, { targetMemberId: appOwnerMemberId }),
        data: {
          type: 'approval',
          hostId,
          hostName,
          agentId: app.agentId,
          sessionTitle: String(matchedTask?.title || app.title || '').slice(0, 80),
          title: String(app.promptTitle || app.title || app.toolName || '').slice(0, 100),
          code: app.code,
          harness: String(app.harness || '').slice(0, 40),
          ...(app.kind ? { kind: String(app.kind).slice(0, 32) } : (isQuestionKind ? { kind: 'question' } : {})),
          toolName: String(app.toolName || '').slice(0, 60),
          subtitle: String(app.subtitle || '').slice(0, 140),
          commandLine: String(app.commandLine || app.reason || '').slice(0, 260),
          ...(compactPushOptions ? { options: compactPushOptions } : {}),
          ...(compactPushQuestions ? { questions: compactPushQuestions } : {}),
          url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(app.agentId || '')}`,
        },
      }
      // Enforce strict Web Push (RFC 8291 3992B) & APNs (4096B) UTF-8 byte ceiling so rich Chinese
      // multi-question popups never fail delivery with 413 Payload Too Large (app still hydrates full state).
      if (pushPayload.data.questions && Buffer.byteLength(JSON.stringify(pushPayload), 'utf8') > 3500) {
        delete pushPayload.data.questions
      }
      void this.broadcastWebPush(pushPayload, { targetMemberId: appOwnerMemberId })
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
          pushApprovalNow(curApp, curTask, curApprovals)
        }, 1500)
        timer.unref?.()
        this.pendingApprovalPushTimers.set(pendingKey, { hostId, code: app.code, timer })
      } else {
        pushApprovalNow(app, matchedTask, approvals)
      }
    }

    // 2. Check for task completion or failure transitions (filtering out background subagents & internal stubs)
    const cancelPendingCompletion = key => {
      const pending = this.pendingCompletionPushTimers.get(key)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pendingCompletionPushTimers.delete(key)
    }

    const cancelPendingFailure = key => {
      const pending = this.pendingFailurePushTimers.get(key)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pendingFailurePushTimers.delete(key)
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
        while (this.sessionReadState.size > 500) {
          const oldest = this.sessionReadState.keys().next().value
          if (!oldest) break
          this.sessionReadState.delete(oldest)
        }
      }
      const formatted = formatWebPushNotification({
        kind: 'completed',
        hosts: [...this.hosts.values()],
        hostId,
        hostName: targetHostName,
        task: targetTask,
      })
      const turnKey = `c${targetTask.lastStepIndex ?? targetTask.lastConclusionAt ?? conclusionAt}`
      const taskOwnerMemberId = String(
        targetTask.ownerMemberId || this.getSessionOwner?.(hostId, targetTask.id) || '',
      ).trim()
      const ownedApprovalsCount = Array.isArray(targetApprovals)
        ? targetApprovals.filter(a => String(a?.ownerMemberId || this.getSessionOwner?.(hostId, a?.agentId) || '').trim() === taskOwnerMemberId).length
        : 0
      void this.broadcastWebPush({
        title: formatted.title,
        body: formatted.body,
        tag: formatted.tag,
        badgeCount: this.computeActionableBadgeCount(ownedApprovalsCount, { targetMemberId: taskOwnerMemberId }),
        data: {
          type: 'completed',
          hostId,
          hostName: targetHostName,
          agentId: targetTask.id,
          turnKey,
          url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(targetTask.id)}`,
        },
      }, { targetMemberId: taskOwnerMemberId })
      if (!taskOwnerMemberId) {
        const adminOnlyApprovals = Array.isArray(targetApprovals)
          ? targetApprovals.filter(a => !String(a?.ownerMemberId || this.getSessionOwner?.(hostId, a?.agentId) || '').trim())
          : []
        try {
          this.onTaskCompleted?.({ hostId, hostName: targetHostName, task: targetTask, approvals: adminOnlyApprovals })
        } catch { }
      }
      if (fromTimer) {
        void this.persist()
        this.emitStateChange('task_concluded')
      }
      return true
    }

    const commitFailurePush = (targetTask, targetHostName, targetApprovals, { fromTimer = false } = {}) => {
      if (!targetTask || shouldSuppressTaskPush(targetTask)) return false
      const key = `${hostId}:${targetTask.id}`
      const { curStatus, effectiveStatus: curEffectiveStatus } = computeTaskEffectiveStatus(targetTask, targetApprovals)
      const isTerminalInterrupted = curEffectiveStatus === 'idle' && targetTask.turnState === 'interrupted'
      const isExplicitErrorStatus = curStatus === 'error' || curStatus === 'failed'
      if (!isTerminalInterrupted && !isExplicitErrorStatus) return false
      const failureSig = `${targetTask.lastStepIndex ?? ''}:${targetTask.lastInterruptedAt || ''}:${String(targetTask.lastError || targetTask.lastOutput || curStatus).slice(0, 80)}`
      if (failureSig && this.pushedFailureSigs.get(key) === failureSig) return false
      if (failureSig) {
        this.pushedFailureSigs.set(key, failureSig)
        while (this.pushedFailureSigs.size > 400) {
          this.pushedFailureSigs.delete(this.pushedFailureSigs.keys().next().value)
        }
      }
      const interruptedAt = Math.max(Number(targetTask.lastInterruptedAt) || 0, Number(targetTask.updatedAt) || 0, this.now())
      const existingRead = this.sessionReadState.get(targetTask.id)
      const alreadyReadInterruption = Boolean(
        existingRead &&
        existingRead.unread === false &&
        Number(existingRead.at) >= Math.max(Number(targetTask.lastInterruptedAt) || 0, Number(targetTask.updatedAt) || 0),
      )
      if (!alreadyReadInterruption) {
        this.sessionReadState.set(targetTask.id, {
          unread: true,
          sig: '',
          at: interruptedAt,
        })
        while (this.sessionReadState.size > 500) {
          const oldest = this.sessionReadState.keys().next().value
          if (!oldest) break
          this.sessionReadState.delete(oldest)
        }
      }
      const formatted = formatWebPushNotification({
        kind: 'failed',
        hosts: [...this.hosts.values()],
        hostId,
        hostName: targetHostName,
        task: targetTask,
      })
      const turnKey = `f${targetTask.lastStepIndex ?? targetTask.lastInterruptedAt ?? interruptedAt}`
      const failOwnerMemberId = String(
        targetTask.ownerMemberId || this.getSessionOwner?.(hostId, targetTask.id) || '',
      ).trim()
      const ownedFailApprovalsCount = Array.isArray(targetApprovals)
        ? targetApprovals.filter(a => String(a?.ownerMemberId || this.getSessionOwner?.(hostId, a?.agentId) || '').trim() === failOwnerMemberId).length
        : 0
      void this.broadcastWebPush({
        title: formatted.title,
        body: formatted.body,
        tag: formatted.tag,
        badgeCount: this.computeActionableBadgeCount(ownedFailApprovalsCount, { targetMemberId: failOwnerMemberId }),
        data: {
          type: 'failed',
          hostId,
          hostName: targetHostName,
          agentId: targetTask.id,
          turnKey,
          url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(targetTask.id)}`,
        },
      }, { targetMemberId: failOwnerMemberId })
      if (fromTimer) {
        void this.persist()
        this.emitStateChange('task_interrupted')
      }
      return true
    }

    for (const task of tasks) {
      const key = `${hostId}:${task.id}`
      if (shouldSuppressTaskPush(task)) {
        cancelPendingCompletion(key)
        cancelPendingFailure(key)
        continue
      }
      const prevStatus = this.hostTaskStates.get(key)
      const prevTurnState = this.hostTaskTurnStates.get(key)
      const prevConclusionContentSig = this.lastObservedConclusionSigs.get(key)
      const prevInterruptedSig = this.lastObservedInterruptedSigs.get(key)
      const { curStatus, effectiveStatus } = computeTaskEffectiveStatus(task, approvals)
      this.hostTaskStates.set(key, effectiveStatus)
      while (this.hostTaskStates.size > 1200) {
        const oldest = this.hostTaskStates.keys().next().value
        if (!oldest) break
        this.hostTaskStates.delete(oldest)
      }
      this.hostTaskTurnStates.set(key, String(task.turnState || ''))
      while (this.hostTaskTurnStates.size > 1200) {
        const oldest = this.hostTaskTurnStates.keys().next().value
        if (!oldest) break
        this.hostTaskTurnStates.delete(oldest)
      }

      const isConcludedIdle = effectiveStatus === 'idle' && task.turnState === 'conclusion'
      const isInterruptedIdle = effectiveStatus === 'idle' && task.turnState === 'interrupted'
      const isExplicitErrorStatus = curStatus === 'error' || curStatus === 'failed'

      if (effectiveStatus !== 'idle' || task.turnState === 'interrupted') {
        cancelPendingCompletion(key)
      }
      if (!isInterruptedIdle && !isExplicitErrorStatus) {
        cancelPendingFailure(key)
      }

      // If the user resumed this session on the computer (running / approval / newer user input)
      // or if an unvisited unread marker is >24h old, auto-clear the superseded unread flag so
      // Home Screen badge counts and server read state never stay stuck on stale items.
      const existingReadForTask = this.sessionReadState.get(task.id)
      if (existingReadForTask?.unread) {
        const nowMs = this.now()
        const unreadAt = Number(existingReadForTask.at || 0)
        const userResumedTurn =
          effectiveStatus === 'running'
          || effectiveStatus === 'approval'
          || (Number(task.lastUserInputAt || 0) > unreadAt && !isConcludedIdle && !isInterruptedIdle)
        const expiredUnread = unreadAt > 0 && nowMs - unreadAt > 24 * 3600_000
        if (userResumedTurn || expiredUnread) {
          existingReadForTask.unread = false
          existingReadForTask.sig = ''
          existingReadForTask.at = Math.max(unreadAt, Number(task.lastUserInputAt) || 0)
          this.schedulePersist()
        }
      }

      const conclusionContentSig = isConcludedIdle
        ? `${task.lastStepIndex ?? ''}:${String(task.lastOutput || '').slice(0, 80)}`
        : ''
      if (isConcludedIdle && conclusionContentSig) {
        this.lastObservedConclusionSigs.set(key, conclusionContentSig)
        while (this.lastObservedConclusionSigs.size > 1200) {
          this.lastObservedConclusionSigs.delete(this.lastObservedConclusionSigs.keys().next().value)
        }
      }

      const interruptedSig = isInterruptedIdle
        ? `${task.lastStepIndex ?? ''}:${task.lastInterruptedAt || ''}:${String(task.lastError || task.lastOutput || '').slice(0, 80)}`
        : ''
      if (isInterruptedIdle && interruptedSig) {
        this.lastObservedInterruptedSigs.set(key, interruptedSig)
        while (this.lastObservedInterruptedSigs.size > 1200) {
          this.lastObservedInterruptedSigs.delete(this.lastObservedInterruptedSigs.keys().next().value)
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
      const fastIdleToInterrupted = Boolean(
        prevStatus === 'idle' &&
        isInterruptedIdle &&
        (prevTurnState !== 'interrupted' || (prevInterruptedSig && interruptedSig && interruptedSig !== prevInterruptedSig)) &&
        (Boolean(task.lastError) || Number(task.lastInterruptedAt) > 0),
      )

      if ((wasActiveTurn && effectiveStatus === 'idle' && !isInterruptedIdle) || fastIdleToIdleConclusion) {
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
      } else if ((wasActiveTurn && isInterruptedIdle) || fastIdleToInterrupted) {
        if (interruptedSig && this.pushedFailureSigs.get(key) === interruptedSig) continue
        if (this.pendingFailurePushTimers.get(key)?.failureSig === interruptedSig) continue

        if (this.completionPushDebounceMs > 0) {
          cancelPendingFailure(key)
          const timer = setTimeout(() => {
            this.pendingFailurePushTimers.delete(key)
            const curHost = this.hosts.get(hostId)
            const curTasks = Array.isArray(curHost?.bridgeState?.tasks)
              ? curHost.bridgeState.tasks
              : []
            const curTask = curTasks.find(t => t?.id === task.id) || null
            if (!curTask) return
            const curApprovals = Array.isArray(curHost?.bridgeState?.approvals)
              ? curHost.bridgeState.approvals
              : []
            commitFailurePush(curTask, curHost?.hostName || hostName, curApprovals, { fromTimer: true })
          }, this.completionPushDebounceMs)
          timer.unref?.()
          this.pendingFailurePushTimers.set(key, { hostId, taskId: task.id, failureSig: interruptedSig, timer })
        } else if (commitFailurePush(task, hostName, approvals, { fromTimer: false })) {
          triggeredUrgentEvent = true
        }
      } else if (isExplicitErrorStatus && prevStatus !== curStatus) {
        cancelPendingCompletion(key)
        cancelPendingFailure(key)
        if (commitFailurePush(task, hostName, approvals, { fromTimer: false })) {
          triggeredUrgentEvent = true
        }
      }
    }
    return triggeredUrgentEvent
  },
}
