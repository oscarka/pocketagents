import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import http2 from 'node:http2'

const APNS_HOST_PRODUCTION = 'https://api.push.apple.com'
const APNS_HOST_SANDBOX = 'https://api.sandbox.push.apple.com'

let cachedJwt = {
  token: '',
  cacheKey: '',
  issuedAtSec: 0,
}

let cachedResolvedApns = {
  sig: '',
  value: null,
}

const apnsH2Pool = new Map()

function getOrCreateApnsH2Session(authority) {
  const existing = apnsH2Pool.get(authority)
  if (existing && existing.session && !existing.session.destroyed && !existing.session.closed) {
    clearTimeout(existing.idleTimer)
    existing.idleTimer = setTimeout(() => {
      try { existing.session.close() } catch {}
      if (apnsH2Pool.get(authority) === existing) apnsH2Pool.delete(authority)
    }, 55_000)
    existing.idleTimer.unref?.()
    return existing.session
  }
  const session = http2.connect(authority)
  const record = { session, idleTimer: null }
  const cleanup = () => {
    clearTimeout(record.idleTimer)
    if (apnsH2Pool.get(authority) === record) apnsH2Pool.delete(authority)
  }
  session.on('close', cleanup)
  session.on('goaway', () => {
    cleanup()
    try { session.close() } catch {}
  })
  session.on('error', cleanup)
  record.idleTimer = setTimeout(() => {
    cleanup()
    try { session.close() } catch {}
  }, 55_000)
  record.idleTimer.unref?.()
  apnsH2Pool.set(authority, record)
  return session
}

export function resetApnsJwtCache() {
  cachedJwt = { token: '', cacheKey: '', issuedAtSec: 0 }
  cachedResolvedApns = { sig: '', value: null }
  for (const [, rec] of apnsH2Pool.entries()) {
    clearTimeout(rec.idleTimer)
    try { rec.session.close() } catch {}
  }
  apnsH2Pool.clear()
}

/**
 * Resolve APNs token-based auth configuration from env vars (or explicit override).
 * Memoized by env/override + `.p8` file mtime so `getFullState()` never runs sync disk I/O
 * or OpenSSL PEM parsing on every SSE broadcast.
 */
export function resolveApnsConfig(override = null) {
  const src = override && typeof override === 'object' ? override : {}
  const keyId = String(src.keyId ?? process.env.APNS_KEY_ID ?? '').trim()
  const teamId = String(src.teamId ?? process.env.APNS_TEAM_ID ?? '').trim()
  const bundleId = String(
    src.bundleId ?? process.env.APNS_BUNDLE_ID ?? '',
  ).trim()
  const defaultEnv = String(src.env ?? process.env.APNS_ENV ?? 'auto').trim().toLowerCase()

  const inlinePem = String(src.privateKeyPem ?? src.privateKey ?? process.env.APNS_PRIVATE_KEY ?? '').trim()
  const privateKeyPath = String(src.privateKeyPath ?? process.env.APNS_PRIVATE_KEY_PATH ?? '').trim()
  let fileMtimeSig = ''
  if (!inlinePem && privateKeyPath) {
    try {
      const st = statSync(privateKeyPath)
      fileMtimeSig = `${Math.round(st.mtimeMs)}:${st.size}`
    } catch {
      fileMtimeSig = 'missing'
    }
  }
  const cacheSig = `${keyId}|${teamId}|${bundleId}|${defaultEnv}|${privateKeyPath}|${fileMtimeSig}|${inlinePem.length}:${inlinePem.slice(0, 24)}:${inlinePem.slice(-16)}`
  if (cachedResolvedApns.value && cachedResolvedApns.sig === cacheSig) {
    return cachedResolvedApns.value
  }

  let privateKeyPem = inlinePem
  if (!privateKeyPem && privateKeyPath) {
    try {
      privateKeyPem = readFileSync(privateKeyPath, 'utf8').trim()
    } catch {
      privateKeyPem = ''
    }
  }
  if (privateKeyPem && !privateKeyPem.includes('BEGIN PRIVATE KEY')) {
    try {
      const decoded = Buffer.from(privateKeyPem, 'base64').toString('utf8').trim()
      if (decoded.includes('BEGIN PRIVATE KEY')) {
        privateKeyPem = decoded
      }
    } catch {
      // keep raw
    }
  }
  if (privateKeyPem && privateKeyPem.includes('\\n')) {
    privateKeyPem = privateKeyPem.replace(/\\n/g, '\n')
  }

  let keyValid = false
  let keyObject = null
  if (privateKeyPem) {
    try {
      keyObject = createPrivateKey({ key: privateKeyPem, format: 'pem' })
      keyValid = true
    } catch {
      keyValid = false
      keyObject = null
    }
  }

  const configured = Boolean(keyId && teamId && bundleId && keyValid)
  const resolved = {
    configured,
    keyId,
    teamId,
    bundleId,
    defaultEnv,
    privateKeyPem: keyValid ? privateKeyPem : '',
    ...(keyObject ? { _keyObject: keyObject } : {}),
  }
  cachedResolvedApns = { sig: cacheSig, value: resolved }
  return resolved
}

export function getApnsPublicStatus(override = null) {
  const cfg = resolveApnsConfig(override)
  return {
    configured: cfg.configured,
    bundleId: cfg.bundleId,
    teamId: cfg.teamId,
    keyIdPreview: cfg.keyId ? `${cfg.keyId.slice(0, 4)}…${cfg.keyId.slice(-2)}` : '',
    defaultEnv: cfg.defaultEnv,
  }
}

/**
 * Create (and cache for 45 min) an ES256 APNs Provider Authentication JWT (RFC 7519).
 */
export function createApnsProviderJwt(cfg, { nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const cacheKey = `${cfg.teamId}:${cfg.keyId}`
  if (
    cachedJwt.token &&
    cachedJwt.cacheKey === cacheKey &&
    nowSec - cachedJwt.issuedAtSec < 45 * 60
  ) {
    return cachedJwt.token
  }

  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'ES256', kid: cfg.keyId }),
  ).toString('base64url')
  const claimsB64 = Buffer.from(
    JSON.stringify({ iss: cfg.teamId, iat: nowSec }),
  ).toString('base64url')
  const signingInput = `${headerB64}.${claimsB64}`

  const privKey = createPrivateKey({ key: cfg.privateKeyPem, format: 'pem' })
  const sig = sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privKey,
    dsaEncoding: 'ieee-p1363',
  })
  const jwt = `${signingInput}.${sig.toString('base64url')}`
  cachedJwt = { token: jwt, cacheKey, issuedAtSec: nowSec }
  return jwt
}

export function resolveApnsAuthority(deviceEnv = '', configDefaultEnv = 'auto') {
  const dev = String(deviceEnv || '').trim().toLowerCase()
  const def = String(configDefaultEnv || 'auto').trim().toLowerCase()
  if (def === 'production') return APNS_HOST_PRODUCTION
  if (def === 'sandbox' || def === 'development') return APNS_HOST_SANDBOX
  if (dev === 'production') return APNS_HOST_PRODUCTION
  if (dev === 'sandbox' || dev === 'development') return APNS_HOST_SANDBOX
  return APNS_HOST_PRODUCTION
}

function truncateUtf8Bytes(input = '', maxBytes = 64) {
  const str = String(input || '').trim()
  if (!str || maxBytes <= 0) return ''
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str
  let out = ''
  let bytes = 0
  for (const ch of str) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (bytes + chBytes > maxBytes) break
    out += ch
    bytes += chBytes
  }
  return out
}

/**
 * Compute an Apple APNs `apns-collapse-id` (max 64 UTF-8 bytes) that stays unique
 * across distinct turns (`completed` / `failed`) and distinct `approval` codes within
 * the same session so unread lock-screen notifications do not overwrite each other.
 */
export function buildApnsCollapseId(payloadObj = {}) {
  const explicit = String(payloadObj?.collapseId || '').trim()
  if (explicit) return truncateUtf8Bytes(explicit, 64)
  const baseTag = String(payloadObj?.tag || '').trim()
  if (!baseTag) return ''
  const eventType = String(payloadObj?.data?.type || '').trim().toLowerCase()
  let rawSuffix = ''
  if (eventType === 'completed' || eventType === 'failed') {
    const turnKey = String(payloadObj?.data?.turnKey || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 20)
    if (turnKey) rawSuffix = `:${turnKey}`
  } else if (eventType === 'approval') {
    const code = String(payloadObj?.data?.code || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 24)
    if (code) rawSuffix = `:${code}`
  }
  if (!rawSuffix) return truncateUtf8Bytes(baseTag, 64)
  const suffixBytes = Buffer.byteLength(rawSuffix, 'utf8')
  const baseBudget = Math.max(8, 64 - suffixBytes)
  return `${truncateUtf8Bytes(baseTag, baseBudget)}${rawSuffix}`
}

export function buildApnsPayload(payloadObj = {}) {
  const title = String(payloadObj.title || 'PocketAgents 通知').slice(0, 120)
  const body = String(payloadObj.body || '').slice(0, 320)
  const badgeNum = Number(payloadObj.badgeCount)
  const eventType = String(payloadObj.data?.type || 'info')
  const isUrgent = Boolean(
    payloadObj.requireInteraction
    || eventType === 'approval'
    || eventType === 'security',
  )
  // Include content-available: 1 on actionable completion/approval/failure events so iOS
  // wakes the native PocketAgents shell in background (~30s window) to duck foreground video
  // and speak the Walk Mode briefing without draining battery via constant polling.
  const wakeForWalkBriefing = (
    eventType === 'approval'
    || eventType === 'completed'
    || eventType === 'failed'
  )
  const isApproval = eventType === 'approval'
  const aps = {
    alert: { title, body },
    sound: 'default',
    ...(Number.isFinite(badgeNum) && badgeNum >= 0 ? { badge: Math.min(99, Math.floor(badgeNum)) } : {}),
    ...(wakeForWalkBriefing ? { 'content-available': 1 } : {}),
    ...(isApproval ? { 'mutable-content': 1, category: 'PA_APPROVAL' } : {}),
    'interruption-level': isUrgent ? 'time-sensitive' : 'active',
  }
  const dsh = {
    type: eventType,
    hostId: String(payloadObj.data?.hostId || ''),
    hostName: String(payloadObj.data?.hostName || ''),
    agentId: String(payloadObj.data?.agentId || ''),
    sessionTitle: String(payloadObj.data?.sessionTitle || ''),
    title: String(payloadObj.data?.title || ''),
    code: String(payloadObj.data?.code || ''),
    url: String(payloadObj.data?.url || '/'),
    tag: String(payloadObj.tag || 'dsh-notify'),
  }
  if (isApproval) {
    if (payloadObj.data?.harness) dsh.harness = String(payloadObj.data.harness).slice(0, 40)
    if (payloadObj.data?.kind) dsh.kind = String(payloadObj.data.kind).slice(0, 40)
    if (payloadObj.data?.toolName) dsh.toolName = String(payloadObj.data.toolName).slice(0, 80)
    if (payloadObj.data?.subtitle) dsh.subtitle = String(payloadObj.data.subtitle).slice(0, 160)
    if (payloadObj.data?.commandLine) dsh.commandLine = String(payloadObj.data.commandLine).slice(0, 280)
    if (Array.isArray(payloadObj.data?.options) && payloadObj.data.options.length > 0) {
      dsh.options = payloadObj.data.options.slice(0, 4).map(opt => ({
        index: Number(opt?.index || 0),
        label: String(opt?.label || '').slice(0, 72),
        ...(opt && typeof opt === 'object' && opt.isSyntheticAlways ? { isSyntheticAlways: true } : {}),
      })).filter(opt => opt.index > 0 && opt.label)
    }
    if (Array.isArray(payloadObj.data?.questions) && payloadObj.data.questions.length > 0) {
      dsh.questions = payloadObj.data.questions.slice(0, 3).map((q, qIdx) => ({
        id: String(q?.id || `q_${qIdx + 1}`).slice(0, 40),
        ...(q?.header ? { header: String(q.header).slice(0, 32) } : {}),
        question: String(q?.question || q?.title || '').slice(0, 100),
        ...(q?.multiSelect ? { multiSelect: true } : {}),
        options: (Array.isArray(q?.options) ? q.options : []).slice(0, 4).map((opt, oIdx) => ({
          label: String(typeof opt === 'string' ? opt : (opt?.label || `选项 ${oIdx + 1}`)).slice(0, 48),
          ...(opt && typeof opt === 'object' && opt.description ? { description: String(opt.description).slice(0, 40) } : {}),
        })),
      }))
    }
  }
  const out = {
    aps,
    dsh,
  }
  // Enforce APNs hard 4096-byte UTF-8 ceiling (with safe margin for aps envelope) so rich Chinese
  // multi-question payloads never trigger APNs 413 PayloadTooLarge.
  if (dsh.questions && Buffer.byteLength(JSON.stringify(out), 'utf8') > 3850) {
    dsh.questions = dsh.questions.slice(0, 2).map(q => ({
      id: q.id,
      ...(q.header ? { header: q.header } : {}),
      question: String(q.question || '').slice(0, 60),
      ...(q.multiSelect ? { multiSelect: true } : {}),
      options: (q.options || []).slice(0, 3).map(o => ({ label: String(o.label || '').slice(0, 28) })),
    }))
    if (Buffer.byteLength(JSON.stringify(out), 'utf8') > 3850) {
      delete dsh.questions
    }
  }
  return out
}

/**
 * Send a single APNs HTTP/2 notification to an iOS native device token.
 * Completely independent from W3C Web Push (VAPID).
 */
export async function sendApnsNotification(
  deviceRecord,
  payloadObj = {},
  { apnsConfig = null, http2Connect = http2.connect, timeoutMs = 10_000 } = {},
) {
  const cfg = resolveApnsConfig(apnsConfig)
  if (!cfg.configured) {
    return {
      ok: false,
      configured: false,
      error: '云端 Hub 尚未配置 Apple APNs (.p8 密钥 / Key ID / Team ID)',
    }
  }
  const cleanToken = String(deviceRecord?.deviceToken || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase()
  if (cleanToken.length < 32) {
    return { ok: false, expired: true, error: 'Invalid APNs device token' }
  }

  const topic = String(deviceRecord?.bundleId || cfg.bundleId).trim() || cfg.bundleId
  const authority = resolveApnsAuthority(deviceRecord?.apnsEnv, cfg.defaultEnv)
  const jwt = createApnsProviderJwt(cfg)
  const bodyJson = JSON.stringify(buildApnsPayload(payloadObj))
  const collapseId = buildApnsCollapseId(payloadObj)

  const reqHeaders = {
    ':method': 'POST',
    ':path': `/3/device/${cleanToken}`,
    authorization: `bearer ${jwt}`,
    'apns-topic': topic,
    'apns-push-type': 'alert',
    'apns-priority': '10',
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(bodyJson, 'utf8'),
    ...(collapseId ? { 'apns-collapse-id': collapseId } : {}),
  }

  const usePooledH2 = http2Connect === http2.connect
  return await new Promise(resolve => {
    let settled = false
    let client = null
    const finish = out => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!usePooledH2) {
        try { client?.close?.() } catch { }
      }
      resolve(out)
    }
    const timer = setTimeout(() => {
      finish({ ok: false, error: 'APNs HTTP/2 请求超时' })
    }, timeoutMs)
    timer.unref?.()

    try {
      client = usePooledH2 ? getOrCreateApnsH2Session(authority) : http2Connect(authority)
      const onClientErr = err => {
        finish({ ok: false, error: err?.message || 'APNs HTTP/2 连接失败' })
      }
      client.once('error', onClientErr)
      const req = client.request(reqHeaders)
      req.on('error', err => {
        client.off?.('error', onClientErr)
        finish({ ok: false, error: err?.message || 'APNs HTTP/2 流错误' })
      })
      let status = 0
      let apnsId = ''
      const chunks = []
      req.on('response', headers => {
        status = Number(headers[':status'] || 0)
        apnsId = String(headers['apns-id'] || '')
      })
      req.setEncoding('utf8')
      req.on('data', c => chunks.push(c))
      req.on('end', () => {
        client.off?.('error', onClientErr)
        const raw = chunks.join('').trim()
        let reason = ''
        try {
          reason = String(JSON.parse(raw || '{}')?.reason || '')
        } catch {
          reason = raw.slice(0, 120)
        }
        if (status >= 200 && status < 300) {
          finish({ ok: true, status, apnsId, env: authority === APNS_HOST_SANDBOX ? 'sandbox' : 'production' })
          return
        }
        const expired =
          status === 410
          || (status === 400 && /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/i.test(reason))
        finish({
          ok: false,
          status,
          expired,
          reason,
          error: reason ? `APNs ${status}: ${reason}` : `APNs HTTP ${status}`,
        })
      })
      req.on('error', err => {
        finish({ ok: false, error: err?.message || 'APNs 请求失败' })
      })
      req.end(bodyJson)
    } catch (err) {
      finish({ ok: false, error: err?.message || 'APNs 初始化失败' })
    }
  })
}
