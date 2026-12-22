import { randomUUID } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import {
  assertSafeVoiceTargetUrl,
  getCachedSafeVoiceAddress,
  isBlockedVoiceBaseUrl,
  isBlockedVoiceIp,
  shouldAllowLocalVoiceUrls,
} from '../voice-vault.js'
import { DEFAULT_HTTP_TIMEOUT_MS } from './audio-and-pin.js'

function makeIpv4FirstCachedLookup(allowLocalOverride) {
  return function ipv4FirstCachedLookup(hostname, options, callback) {
    const cb = typeof options === 'function' ? options : callback
    const opts = typeof options === 'function' ? {} : (options || {})
    const effectiveAllowLocal = allowLocalOverride !== undefined ? Boolean(allowLocalOverride) : shouldAllowLocalVoiceUrls()
    const cached = getCachedSafeVoiceAddress(hostname, { allowLocal: effectiveAllowLocal })
    if (cached) {
      if (isBlockedVoiceIp(cached.address, { allowLocal: effectiveAllowLocal })) {
        queueMicrotask(() => cb(new Error(`Blocked Voice API URL resolving to disallowed IP (${cached.address})`)))
        return
      }
      if (opts.all) {
        queueMicrotask(() => cb(null, [{ address: cached.address, family: cached.family }]))
      } else {
        queueMicrotask(() => cb(null, cached.address, cached.family))
      }
      return
    }
    const validateAndCallback = (err, addr, fam) => {
      if (err) {
        cb(err)
        return
      }
      const list = Array.isArray(addr) ? addr.map(a => a?.address) : [addr]
      for (const ip of list) {
        if (ip && isBlockedVoiceIp(ip, { allowLocal: effectiveAllowLocal })) {
          cb(new Error(`Blocked Voice API URL resolving to disallowed IP (${ip})`))
          return
        }
      }
      cb(null, addr, fam)
    }
    dns.lookup(hostname, { ...opts, family: 4 }, (err4, addr4, fam4) => {
      if (!err4) {
        validateAndCallback(null, addr4, fam4)
        return
      }
      dns.lookup(hostname, opts, validateAndCallback)
    })
  }
}

const ipv4FirstCachedLookup = makeIpv4FirstCachedLookup(undefined)
const ipv4FirstPublicOnlyLookup = makeIpv4FirstCachedLookup(false)
const ipv4FirstLocalOkLookup = makeIpv4FirstCachedLookup(true)

const VOICE_HTTP_AGENT = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 24,
  maxFreeSockets: 8,
  timeout: 90_000,
  lookup: ipv4FirstCachedLookup,
})

const VOICE_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 24,
  maxFreeSockets: 8,
  maxCachedSessions: 64,
  timeout: 90_000,
  lookup: ipv4FirstCachedLookup,
})

const VOICE_PUBLIC_HTTP_AGENT = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  timeout: 90_000,
  lookup: ipv4FirstPublicOnlyLookup,
})

const VOICE_PUBLIC_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  maxCachedSessions: 32,
  timeout: 90_000,
  lookup: ipv4FirstPublicOnlyLookup,
})

const VOICE_LOCAL_OK_HTTP_AGENT = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  timeout: 90_000,
  lookup: ipv4FirstLocalOkLookup,
})

const VOICE_LOCAL_OK_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  maxCachedSessions: 32,
  timeout: 90_000,
  lookup: ipv4FirstLocalOkLookup,
})

export function getPinnedHttpAgent({ isHttps = true, allowLocal = undefined } = {}) {
  if (allowLocal === true) {
    return isHttps ? VOICE_LOCAL_OK_HTTPS_AGENT : VOICE_LOCAL_OK_HTTP_AGENT
  }
  if (allowLocal === false) {
    return isHttps ? VOICE_PUBLIC_HTTPS_AGENT : VOICE_PUBLIC_HTTP_AGENT
  }
  return isHttps ? VOICE_HTTPS_AGENT : VOICE_HTTP_AGENT
}

const prewarmLastAt = new Map()
const PREWARM_MIN_INTERVAL_MS = 35_000

function normalizeBodyToBuffer(body) {
  if (body === undefined || body === null) return null
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (typeof body === 'string') return Buffer.from(body, 'utf8')
  return null
}

function sendKeepAliveHttpRequest(urlStr, options = {}, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = new URL(urlStr)
    } catch (err) {
      reject(err)
      return
    }
    const isHttps = parsed.protocol === 'https:'
    if (!isHttps && parsed.protocol !== 'http:') {
      reject(new Error(`Unsupported Voice API protocol: ${parsed.protocol}`))
      return
    }

    const bodyBuf = normalizeBodyToBuffer(options.body)
    const reqHeaders = {}
    if (options.headers && typeof options.headers === 'object') {
      if (typeof options.headers.forEach === 'function') {
        options.headers.forEach((v, k) => { reqHeaders[k] = v })
      } else {
        for (const [k, v] of Object.entries(options.headers)) {
          if (v !== undefined && v !== null) reqHeaders[k] = v
        }
      }
    }
    if (bodyBuf && !Object.keys(reqHeaders).some(k => k.toLowerCase() === 'content-length')) {
      reqHeaders['Content-Length'] = String(bodyBuf.length)
    }

    const mod = isHttps ? https : http
    const agent = getPinnedHttpAgent({ isHttps, allowLocal: options.allowLocal })
    const bareHost = String(parsed.hostname || '').replace(/^\[|\]$/g, '')
    let settled = false
    let timer = null

    const finishErr = err => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (options.signal) options.signal.removeEventListener('abort', onAbort)
      reject(err)
    }

    const req = mod.request(
      {
        protocol: parsed.protocol,
        hostname: bareHost,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname || '/'}${parsed.search || ''}`,
        method: String(options.method || 'GET').toUpperCase(),
        headers: reqHeaders,
        agent,
        ...(isHttps && isIP(bareHost) === 0 ? { servername: bareHost } : {}),
      },
      res => {
        const status = Number(res.statusCode) || 0
        if (status >= 300 && status < 400 && res.headers?.location) {
          res.resume()
          finishErr(new Error(`Unexpected redirect (${status}) blocked by SSRF policy`))
          return
        }
        const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : 16 * 1024 * 1024
        const contentLen = Number(res.headers?.['content-length'] || 0)
        if (Number.isFinite(contentLen) && contentLen > maxBytes) {
          res.resume()
          req.destroy()
          finishErr(new Error(`Voice API response exceeds ${maxBytes} bytes limit`))
          return
        }
        const chunks = []
        let totalBytes = 0
        res.on('data', chunk => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          totalBytes += buf.length
          if (totalBytes > maxBytes) {
            chunks.length = 0
            res.destroy()
            req.destroy()
            finishErr(new Error(`Voice API response exceeds ${maxBytes} bytes limit`))
            return
          }
          chunks.push(buf)
        })
        res.on('error', err => finishErr(err))
        res.on('aborted', () => finishErr(new Error('Upstream HTTP response aborted mid-body')))
        res.on('close', () => {
          if (!settled && !res.complete) {
            finishErr(new Error('Upstream HTTP connection closed prematurely'))
          }
        })
        res.on('end', () => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          if (options.signal) options.signal.removeEventListener('abort', onAbort)
          const rawBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
          const hdrs = new Headers()
          for (const [k, v] of Object.entries(res.headers || {})) {
            if (Array.isArray(v)) {
              for (const item of v) hdrs.append(k, String(item))
            } else if (v !== undefined) {
              hdrs.set(k, String(v))
            }
          }
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: hdrs,
            async text() {
              return rawBuf.toString('utf8')
            },
            async json() {
              return JSON.parse(rawBuf.toString('utf8'))
            },
            async arrayBuffer() {
              return rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength)
            },
          })
        })
      },
    )

    const onAbort = () => {
      const abortErr = new Error('The operation was aborted')
      abortErr.name = 'AbortError'
      try { req.destroy(abortErr) } catch { }
      finishErr(abortErr)
    }

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }

    timer = setTimeout(() => {
      const abortErr = new Error(`Voice API request timeout after ${timeoutMs}ms`)
      abortErr.name = 'AbortError'
      try { req.destroy(abortErr) } catch { }
      finishErr(abortErr)
    }, Math.max(1000, Number(timeoutMs) || DEFAULT_HTTP_TIMEOUT_MS))
    timer.unref?.()

    req.on('socket', sock => {
      try { sock.setNoDelay?.(true) } catch { }
    })
    req.on('error', err => finishErr(err))

    if (bodyBuf) {
      req.write(bodyBuf)
    }
    req.end()
  })
}

/**
 * Fire-and-forget DNS + TCP + TLS keep-alive pre-warmer for Voice Brain/TTS origins.
 * Sends a zero-auth HEAD / probe (zero LLM tokens, zero TTS billing) so the persistent IPv4
 * socket and TLS session ticket sit warm in VOICE_HTTPS_AGENT before the user finishes speaking.
 */
export async function prewarmVoiceEndpoint(rawUrl = '', { now = () => Date.now(), force = false } = {}) {
  const s = String(rawUrl || '').trim()
  if (!s) return false
  let parsed
  try {
    parsed = new URL(s.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:'))
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
  const origin = parsed.origin
  const ts = now()
  const prev = prewarmLastAt.get(origin) || 0
  if (!force && ts - prev < PREWARM_MIN_INTERVAL_MS) return false
  prewarmLastAt.set(origin, ts)
  while (prewarmLastAt.size > 64) {
    const oldest = prewarmLastAt.keys().next().value
    if (!oldest) break
    prewarmLastAt.delete(oldest)
  }
  try {
    await assertSafeVoiceTargetUrl(origin, { resolveDns: true })
    if (/^wss?:/i.test(s)) {
      // For WebSocket origins (e.g. Volcengine SAUC), caching safe DNS IPv4 is enough without opening an extra WS
      return true
    }
    await sendKeepAliveHttpRequest(`${origin}/`, { method: 'HEAD' }, 6000).catch(() => null)
    return true
  } catch {
    return false
  }
}

export function buildGeminiThinkingConfig(model = '', thinkingLevel = 'default', { isAudioStt = false } = {}) {
  const m = String(model || '').toLowerCase()
  const level = String(thinkingLevel || 'default').toLowerCase()
  if (level === 'default') return undefined

  const isGemini25 = m.includes('2.5')
  const isGemini3Or4 = /gemini-[34]|hydrogen/.test(m)

  if (isGemini25) {
    if (isAudioStt) {
      // Verified live on Cloud Run: thinkingBudget=0 on 2.5-flash audio STT causes dropped words!
      if (level === 'off') return undefined
      if (level === 'low') return { thinkingBudget: 256 }
      if (level === 'medium') return { thinkingBudget: 1024 }
      return { thinkingBudget: 4096 }
    }
    if (level === 'off') return { thinkingBudget: 0 }
    if (level === 'low') return { thinkingBudget: 512 }
    if (level === 'medium') return { thinkingBudget: 2048 }
    return { thinkingBudget: 8192 }
  }

  if (isGemini3Or4) {
    // Verified live on Cloud Run: Gemini 3.8 & 4-hydrogen reject MINIMAL/budget=0 with HTTP 400; 'low' is minimum valid!
    if (level === 'off' || level === 'low') return { thinkingLevel: 'low' }
    if (level === 'medium') return { thinkingLevel: 'medium' }
    return { thinkingLevel: 'high' }
  }

  return undefined
}

export function normalizeOpenAiCompatBaseUrl(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|audio\/transcriptions|audio\/speech)$/i, '')
}

export function formatFetchError(err) {
  if (!err) return 'fetch failed'
  if (err?.name === 'AbortError') return '请求超时（timeout）'
  const cause = err?.cause
  const nestedErr = Array.isArray(cause?.errors) && cause.errors.length > 0 ? cause.errors[0] : null
  const code = nestedErr?.code || cause?.code || err?.code || ''
  const detail = nestedErr?.message || cause?.message || err?.message || 'fetch failed'
  if (code && !String(detail).includes(String(code))) {
    return `${detail} (${code})`
  }
  return String(detail)
}

function wrapResponseWithMaxBytes(resp, maxBytes) {
  if (!resp || !(Number(maxBytes) > 0)) return resp
  const limit = Number(maxBytes)
  const contentLen = Number(resp.headers?.get?.('content-length') || 0)
  if (Number.isFinite(contentLen) && contentLen > limit) {
    try { void resp.body?.cancel?.() } catch { }
    throw new Error(`Voice API response exceeds ${limit} bytes limit`)
  }
  let cachedBufPromise = null
  const readBoundedBuffer = async () => {
    if (cachedBufPromise) return cachedBufPromise
    cachedBufPromise = (async () => {
      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader()
        const chunks = []
        let total = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
            total += chunk.length
            if (total > limit) {
              await reader.cancel().catch(() => { })
              throw new Error(`Voice API response exceeds ${limit} bytes limit`)
            }
            chunks.push(chunk)
          }
        } finally {
          reader.releaseLock?.()
        }
        return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
      }
      if (typeof resp.arrayBuffer === 'function') {
        const ab = await resp.arrayBuffer()
        const buf = Buffer.from(ab)
        if (buf.length > limit) {
          throw new Error(`Voice API response exceeds ${limit} bytes limit`)
        }
        return buf
      }
      if (typeof resp.text === 'function') {
        const buf = Buffer.from(String(await resp.text()), 'utf8')
        if (buf.length > limit) {
          throw new Error(`Voice API response exceeds ${limit} bytes limit`)
        }
        return buf
      }
      return null
    })()
    return cachedBufPromise
  }
  return {
    ok: resp.ok,
    status: resp.status,
    headers: resp.headers,
    async arrayBuffer() {
      const buf = await readBoundedBuffer()
      if (!buf) return new ArrayBuffer(0)
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    },
    async text() {
      const buf = await readBoundedBuffer()
      return buf ? buf.toString('utf8') : ''
    },
    async json() {
      if (!resp.body && typeof resp.json === 'function') {
        const obj = await resp.json()
        if (obj !== undefined && Buffer.byteLength(JSON.stringify(obj), 'utf8') > limit) {
          throw new Error(`Voice API response exceeds ${limit} bytes limit`)
        }
        return obj
      }
      const buf = await readBoundedBuffer()
      if (buf === null && typeof resp.json === 'function') {
        return resp.json()
      }
      return JSON.parse((buf ? buf.toString('utf8') : '') || '{}')
    },
  }
}

export async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
  const isLiveFetch = fetchImpl === globalThis.fetch
  const ssrfOpts = {
    resolveDns: isLiveFetch,
    ...(options?.allowLocal !== undefined ? { allowLocal: Boolean(options.allowLocal) } : {}),
  }
  await assertSafeVoiceTargetUrl(url, ssrfOpts)
  const isFormDataBody = typeof FormData !== 'undefined' && options?.body instanceof FormData
  if (isLiveFetch && /^https?:\/\//i.test(String(url || ''))) {
    if (isFormDataBody) {
      // Serialize multipart/form-data to Buffer so FormData STT requests also use our pinned-IP keep-alive agent (zero DNS rebinding!)
      const serialized = new Response(options.body)
      const boundaryContentType = serialized.headers.get('content-type') || ''
      const bodyBuf = Buffer.from(await serialized.arrayBuffer())
      const mergedHeaders = {}
      if (options.headers && typeof options.headers === 'object') {
        if (typeof options.headers.forEach === 'function') {
          options.headers.forEach((v, k) => { mergedHeaders[k] = v })
        } else {
          for (const [k, v] of Object.entries(options.headers)) {
            if (v !== undefined && v !== null) mergedHeaders[k] = v
          }
        }
      }
      if (boundaryContentType && !Object.keys(mergedHeaders).some(k => k.toLowerCase() === 'content-type')) {
        mergedHeaders['Content-Type'] = boundaryContentType
      }
      return sendKeepAliveHttpRequest(url, { ...options, headers: mergedHeaders, body: bodyBuf }, timeoutMs)
    }
    return sendKeepAliveHttpRequest(url, options, timeoutMs)
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  timer.unref?.()
  try {
    const { allowLocal: _al, maxBytes, ...fetchOpts } = options || {}
    const resp = await fetchImpl(url, { ...fetchOpts, redirect: 'error', signal: ctrl.signal })
    return (isLiveFetch || Number(maxBytes) > 0)
      ? wrapResponseWithMaxBytes(resp, Number(maxBytes) > 0 ? Number(maxBytes) : 16 * 1024 * 1024)
      : resp
  } finally {
    clearTimeout(timer)
  }
}

export function buildVolcHeaders(cred, resourceId, provider = '') {
  const headers = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': resourceId,
    'X-Api-Request-Id': randomUUID(),
  }
  if (cred.apiKey) {
    headers['X-Api-Key'] = cred.apiKey
  } else {
    if (provider === 'volcengine_asr') {
      headers['X-Api-App-Key'] = cred.appId
    } else if (provider === 'volcengine_tts') {
      headers['X-Api-App-Id'] = cred.appId
    } else {
      headers['X-Api-App-Id'] = cred.appId
      headers['X-Api-App-Key'] = cred.appId
    }
    headers['X-Api-Access-Key'] = cred.accessToken
  }
  return headers
}


export const providerHelperMethods = {
  _explainVoiceError(rawErr = '', provider = '') {
    const raw = String(rawErr || '').trim()
    if (!raw) return '调用失败，请检查接口地址、密钥与模型名'
    if (raw.includes('（') && raw.includes('）')) return raw
    const msg = raw.replace(/\s*Request id:\s*[A-Za-z0-9_-]+/gi, '').trim().slice(0, 140) || raw.slice(0, 140)
    const lower = msg.toLowerCase()
    if (/401|unauthorized|invalid.*api.?key|incorrect api key|api.?key.*(incorrect|invalid|format|malformed|missing|wrong)|authentication|access denied|auth/i.test(lower)) {
      if (provider === 'volcengine_tts_v3') {
        return `密钥无效或未授权：请确认填的是火山「新版豆包语音」(console.volcengine.com/speech/new → 左侧 API Key)，不要填「火山方舟」或旧版 AppID 控制台的密钥（${msg}）`
      }
      if (provider.startsWith('volcengine_')) {
        return `密钥无效或未授权：请确认填的是火山「新版豆包语音」(console.volcengine.com/speech/new → 左侧 API Key)，不要填成「火山方舟」文本大模型密钥（${msg}）`
      }
      if (provider === 'dashscope') {
        return `阿里云百炼密钥无效：请到 bailian.console.aliyun.com（确保右上角选「华北2(北京)」）→ API-KEY 管理页重新复制完整 sk- 密钥（${msg}）`
      }
      if (provider === 'gemini') {
        return `Google Gemini 密钥无效：请到 aistudio.google.com/apikey 重新复制完整 AIza 密钥（${msg}）`
      }
      return `密钥格式不对或未授权：请检查 API Key 是否复制完整（${msg}）`
    }
    if (/resourceid.*not allowed/i.test(lower) && provider === 'volcengine_asr') {
      return `Resource ID 不正确（不要填控制台里的「实例 ID」）：流式 2.0 请填 volc.seedasr.sauc.duration，录音 2.0 请填 volc.seedasr.auc，极速版请填 volc.bigasr.auc_turbo（${msg}）`
    }
    if (/403|forbidden|permission|not granted|not enabled|resource.*not|45000000|55000000|requested resource|arrearage|workspace/i.test(lower)) {
      if (provider === 'volcengine_tts_v3') {
        return `未开通「语音合成大模型 3.0」或音色未授权：请到 console.volcengine.com/speech/new → 左侧「开通管理」确认已开通语音合成 3.0（${msg}）`
      }
      if (provider === 'volcengine_tts') {
        return `该火山密钥尚未开通「语音合成 Seed-TTS 2.0」：请到 console.volcengine.com/speech/new → 开通管理勾选开通，或播报先改用手机自带免费（${msg}）`
      }
      if (provider === 'volcengine_asr') {
        return `该火山密钥未开通当前识别服务：请到 console.volcengine.com/speech/new → 开通管理确认已开通「流式语音识别大模型 2.0」(volc.seedasr.sauc.duration)（${msg}）`
      }
      if (provider === 'dashscope') {
        return `阿里云百炼无权限或尚未开通服务：请到 bailian.console.aliyun.com 切到「华北2(北京)」同意开通协议，并检查实名认证与免费额度是否用尽（${msg}）`
      }
      if (provider === 'gemini') {
        return `Google Gemini 访问受限（常见于国内直连或地区限制）：把 Hub 部署在 Railway 海外服务器后即可免翻墙直连（${msg}）`
      }
      return `无权限访问该接口或模型：请检查账号权限与余额（${msg}）`
    }
    if (/404|not found/i.test(lower)) {
      if (provider === 'openai_compat') {
        return `接口地址或模型 ID 不存在：请检查 Base URL 是否漏了 /v1 或模型名是否拼错（${msg}）`
      }
      return `接口地址或模型不存在（${msg}）`
    }
    if (/429|rate limit|quota|insufficient|balance/i.test(lower)) {
      return `额度不足或触发限流：请检查账户余额（${msg}）`
    }
    if (/timeout|etimedout|aborted|econnrefused|econnreset|enetunreach|enotfound|err_invalid_url|redirect|fetch failed/i.test(lower)) {
      if (provider === 'gemini') {
        return `无法连接 Google Gemini（国内直连常见）：把 Hub 部署在 Railway 海外服务器后即可免翻墙直连（${msg}）`
      }
      return `连接超时或地址不可达：请检查接口地址（Base URL）是否以 https:// 开头且拼写正确（${msg}）`
    }
    return msg
  },

  _resolveDraftTestCred(draft = {}) {
    const provider = String(draft?.provider || '').trim().toLowerCase()
    if (!['openai_compat', 'gemini', 'volcengine_voice', 'volcengine_asr', 'volcengine_tts', 'dashscope', 'deepgram'].includes(provider)) {
      return { ok: false, error: `不支持的协议类型：${provider || '(空)'}` }
    }
    const existingId = String(draft?.id || '').trim()
    const existing = existingId ? this.vault.resolveCredential({ credId: existingId }) : null

    const draftModels = Array.isArray(draft?.models)
      ? draft.models
      : (Array.isArray(existing?.models) ? existing.models : [])
    const draftResId = String(draft?.resourceId || existing?.resourceId || '').trim()
    const isVolcTts3Draft = provider === 'volcengine_tts' && (/3\.0/i.test(draftResId) || /voice\.cn-beijing\.volces\.com|text-to-speech/i.test(String(draft?.baseUrl || '')))
    const defaultBaseUrlMap = {
      openai_compat: '',
      gemini: 'https://generativelanguage.googleapis.com/v1beta',
      volcengine_voice: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
      volcengine_asr: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
      volcengine_tts: isVolcTts3Draft
        ? 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech'
        : 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
      dashscope: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      deepgram: 'https://api.deepgram.com/v1',
    }
    const baseUrlRaw = String(draft?.baseUrl ?? '').trim() || existing?.baseUrl || defaultBaseUrlMap[provider] || ''
    if (provider === 'openai_compat' && !baseUrlRaw) {
      return { ok: false, error: '请先填写接口地址（Base URL），例如 https://ark.cn-beijing.volces.com/api/v3' }
    }
    if (baseUrlRaw && isBlockedVoiceBaseUrl(baseUrlRaw)) {
      return { ok: false, error: '安全策略拦截：不支持指向云内网元数据或非法地址' }
    }
    const cleanBaseUrl = baseUrlRaw.replace(/\/+$/, '')

    // Security invariant: only reuse existing stored secret if editing the SAME host (zero secret exfiltration)
    let canReuseStoredSecret = false
    if (existing && existing.provider === provider) {
      try {
        const oldHost = existing.baseUrl ? new URL(existing.baseUrl).host.toLowerCase() : ''
        const newHost = cleanBaseUrl ? new URL(cleanBaseUrl).host.toLowerCase() : ''
        canReuseStoredSecret = Boolean(oldHost && newHost && oldHost === newHost)
      } catch {
        canReuseStoredSecret = false
      }
    }

    const rawApiKey = String(draft?.apiKey || '').trim()
    const rawAppId = String(draft?.appId || '').trim()
    const rawAccessToken = String(draft?.accessToken || '').trim()
    const volcAuthMode = String(draft?.authMode || '').trim().toLowerCase()
    const isVolc = provider === 'volcengine_voice' || provider === 'volcengine_asr' || provider === 'volcengine_tts'

    let apiKey = ''
    let appId = ''
    let accessToken = ''
    if (isVolc && volcAuthMode === 'apptoken') {
      // Explicit AppID + Access Token mode: NEVER fall back to stale stored apiKey!
      appId = rawAppId || (canReuseStoredSecret ? existing.appId : '')
      accessToken = rawAccessToken || (canReuseStoredSecret ? existing.accessToken : '')
    } else if (isVolc && volcAuthMode === 'apikey') {
      apiKey = rawApiKey || (canReuseStoredSecret ? existing.apiKey : '')
    } else {
      apiKey = rawApiKey || (canReuseStoredSecret ? existing.apiKey : '')
      appId = rawAppId || (canReuseStoredSecret ? existing.appId : '')
      accessToken = rawAccessToken || (canReuseStoredSecret ? existing.accessToken : '')
    }

    if (isVolc) {
      if (!apiKey && !(appId && accessToken)) {
        return {
          ok: false,
          error: existing && !canReuseStoredSecret
            ? '修改接口地址后，请重新填写密钥再测试'
            : '请先填写 API Key，或切换并填写 AppID 与 Access Token',
        }
      }
    } else if (!apiKey) {
      return {
        ok: false,
        error: existing && !canReuseStoredSecret
          ? '修改接口地址后，请重新填写 API Key 再测试'
          : '请先填写 API Key 再测试连通性',
      }
    }

    return {
      ok: true,
      cred: {
        id: existing?.id || `draft_${provider}`,
        provider,
        label: String(draft?.label || provider).trim().slice(0, 80),
        baseUrl: cleanBaseUrl,
        apiKey,
        appId,
        accessToken,
        resourceId: String(draft?.resourceId || existing?.resourceId || '').trim().slice(0, 80),
        defaultModel: String(draft?.defaultModel || existing?.defaultModel || '').trim().slice(0, 120),
        defaultVoice: String(draft?.defaultVoice || existing?.defaultVoice || '').trim().slice(0, 120),
        models: draftModels,
        enabled: true,
        active: true,
      },
    }
  },
}
