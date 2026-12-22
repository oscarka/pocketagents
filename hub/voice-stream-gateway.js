import { randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { buildDynamicVoiceContext, resamplePcm16Mono } from './voice-copilot.js'
import { prewarmVoiceEndpoint } from './voice/provider-helpers.js'
import { assertSafeVoiceWsUrl } from './voice-vault.js'
import { evaluateStreamingBargeIn } from './voice-bargein-gate.js'
import { normalizeVoiceLang, parseTriageDecision } from './voice-briefing-coordinator.js'
import { WS_OPEN, acceptWebSocketUpgrade, connectWebSocket, rejectUpgradeSocket } from './ws-lite.js'

const MAX_ACTIVE_STREAM_SESSIONS = 32
const STREAM_IDLE_TIMEOUT_MS = 10 * 60_000
const PING_INTERVAL_MS = 25_000

// ── 1. Volcengine SAUC v3 Binary Protocol Helpers ─────────────────────────────

export function buildVolcSaucHeader(msgType, flags, serialization, compression) {
  const header = Buffer.alloc(4)
  header[0] = 0x11 // v1, 4-byte header
  header[1] = ((msgType & 0x0f) << 4) | (flags & 0x0f)
  header[2] = ((serialization & 0x0f) << 4) | (compression & 0x0f)
  header[3] = 0x00
  return header
}

export function buildVolcSaucFullRequest(payloadObj = {}) {
  const jsonBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8')
  const compressed = gzipSync(jsonBuf)
  const header = buildVolcSaucHeader(0x1, 0x0, 0x1, 0x1) // Full Client Request, JSON, Gzip
  const sizeBuf = Buffer.alloc(4)
  sizeBuf.writeUInt32BE(compressed.length, 0)
  return Buffer.concat([header, sizeBuf, compressed])
}

export function buildVolcSaucAudioPacket(pcmBuf, { isLast = false, compress = false } = {}) {
  const raw = Buffer.isBuffer(pcmBuf) ? pcmBuf : Buffer.from(pcmBuf || [])
  const payload = compress && raw.length > 0 ? gzipSync(raw) : raw
  const flags = isLast ? 0x2 : 0x0
  const compression = compress && raw.length > 0 ? 0x1 : 0x0
  const header = buildVolcSaucHeader(0x2, flags, 0x0, compression) // Audio-Only Request, raw PCM
  const sizeBuf = Buffer.alloc(4)
  sizeBuf.writeUInt32BE(payload.length, 0)
  return Buffer.concat([header, sizeBuf, payload])
}

export function parseVolcSaucServerFrame(frameBuf) {
  const buf = Buffer.isBuffer(frameBuf) ? frameBuf : Buffer.from(frameBuf || [])
  if (buf.length < 4) return null
  const headerWords = Math.max(1, buf[0] & 0x0f)
  const headerSize = headerWords * 4
  const msgType = (buf[1] & 0xf0) >> 4
  const flags = buf[1] & 0x0f
  const serialization = (buf[2] & 0xf0) >> 4
  const compression = buf[2] & 0x0f

  let offset = headerSize
  if (msgType === 0x0f) {
    // Server error frame: 4-byte errorCode + 4-byte msgSize + payload
    const errorCode = buf.length >= offset + 4 ? buf.readUInt32BE(offset) : 0
    offset += 4
    const msgSize = buf.length >= offset + 4 ? buf.readUInt32BE(offset) : 0
    offset += 4
    let rawMsg = buf.subarray(offset, msgSize > 0 ? Math.min(buf.length, offset + msgSize) : buf.length)
    if (compression === 0x1 && rawMsg.length > 0) {
      try { rawMsg = gunzipSync(rawMsg) } catch { }
    }
    const text = rawMsg.toString('utf8').trim()
    let parsed = null
    try { parsed = JSON.parse(text) } catch { }
    return {
      msgType,
      flags,
      isError: true,
      errorCode,
      errorMessage: parsed?.error || parsed?.message || text || `Volcengine SAUC error ${errorCode}`,
      payload: parsed,
    }
  }

  let sequence = null
  if ((flags & 0x01) !== 0) {
    if (buf.length < offset + 4) return null
    sequence = buf.readInt32BE(offset)
    offset += 4
  }
  if (buf.length < offset + 4) return null
  const payloadSize = buf.readUInt32BE(offset)
  offset += 4
  if (payloadSize === 0 || offset >= buf.length) {
    return { msgType, flags, sequence, isLast: (flags & 0x02) !== 0, payload: null }
  }
  let rawPayload = buf.subarray(offset, Math.min(buf.length, offset + payloadSize))
  if (compression === 0x1) {
    try {
      rawPayload = gunzipSync(rawPayload)
    } catch {
      return { msgType, flags, sequence, isLast: (flags & 0x02) !== 0, payload: null }
    }
  }
  let payload = null
  if (serialization === 0x1 || rawPayload[0] === 0x7b) {
    try {
      payload = JSON.parse(rawPayload.toString('utf8'))
    } catch {
      payload = { rawText: rawPayload.toString('utf8') }
    }
  } else {
    payload = { rawText: rawPayload.toString('utf8') }
  }
  return {
    msgType,
    flags,
    sequence,
    isLast: (flags & 0x02) !== 0,
    isError: false,
    payload,
  }
}

// ── 2. Provider Capability & Endpoint Resolution ──────────────────────────────

export function isVolcengineStreamingResource(resourceId = '', baseUrl = '') {
  const r = String(resourceId || '').trim().toLowerCase()
  const u = String(baseUrl || '').trim().toLowerCase()
  return r.includes('.sauc') || u.includes('/sauc/')
}

export function isOfficialOpenAiBaseUrl(baseUrl = '') {
  const s = String(baseUrl || '').trim()
  if (!s) return false
  try {
    return new URL(s).hostname.toLowerCase() === 'api.openai.com'
  } catch {
    return false
  }
}

export function resolveDashScopeRealtimeWsUrl(baseUrl = '', model = '') {
  const raw = String(baseUrl || '').trim()
  let wsBase = 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime'
  if (raw) {
    try {
      const parsed = new URL(raw)
      const host = parsed.hostname.toLowerCase()
      if (parsed.protocol === 'wss:' || parsed.protocol === 'ws:') {
        wsBase = `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '') || '/api-ws/v1/realtime'}`
      } else if (host.includes('dashscope-intl')) {
        wsBase = 'wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime'
      } else if (host.includes('.maas.aliyuncs.com')) {
        wsBase = `wss://${parsed.host}/api-ws/v1/realtime`
      } else if (host && host !== 'dashscope.aliyuncs.com') {
        // Custom OpenAI/DashScope proxy host
        wsBase = `${parsed.protocol === 'http:' ? 'ws:' : 'wss:'}//${parsed.host}/api-ws/v1/realtime`
      }
    } catch { }
  }
  if (!model) return wsBase
  const sep = wsBase.includes('?') ? '&' : '?'
  return `${wsBase}${sep}model=${encodeURIComponent(model)}`
}

export function resolveDeepgramWsUrl(baseUrl = '', { model = 'nova-3', language = 'multi' } = {}) {
  const raw = String(baseUrl || '').trim()
  let wsBase = 'wss://api.deepgram.com/v1/listen'
  if (raw) {
    try {
      const parsed = new URL(raw)
      const proto = parsed.protocol === 'http:' || parsed.protocol === 'ws:' ? 'ws:' : 'wss:'
      const cleanPath = parsed.pathname.replace(/\/+$/, '')
      wsBase = `${proto}//${parsed.host}${cleanPath.endsWith('/listen') ? cleanPath : `${cleanPath || '/v1'}/listen`}`
    } catch { }
  }
  const params = new URLSearchParams({
    model: String(model || 'nova-3').trim() || 'nova-3',
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    interim_results: 'true',
    vad_events: 'true',
    endpointing: '400',
    utterance_end_ms: '1000',
    smart_format: 'true',
    language: String(language || 'multi').trim() || 'multi',
  })
  return `${wsBase}?${params.toString()}`
}

export function resolveVolcSaucWsUrl(baseUrl = '') {
  const raw = String(baseUrl || '').trim()
  if (raw) {
    try {
      const parsed = new URL(raw)
      if ((parsed.protocol === 'wss:' || parsed.protocol === 'ws:') && parsed.pathname.includes('/sauc/')) {
        return raw
      }
      if (parsed.hostname.toLowerCase() !== 'openspeech.bytedance.com' && parsed.hostname) {
        const proto = parsed.protocol === 'http:' || parsed.protocol === 'ws:' ? 'ws:' : 'wss:'
        return `${proto}//${parsed.host}/api/v3/sauc/bigmodel_async`
      }
    } catch { }
  }
  return 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async'
}

export function resolveOpenAiRealtimeWsUrl(baseUrl = '', query = '') {
  const raw = String(baseUrl || '').trim()
  let wsBase = 'wss://api.openai.com/v1/realtime'
  if (raw) {
    try {
      const parsed = new URL(raw)
      const proto = parsed.protocol === 'http:' || parsed.protocol === 'ws:' ? 'ws:' : 'wss:'
      const cleanPath = parsed.pathname.replace(/\/+$/, '')
      const basePath = cleanPath.endsWith('/realtime') ? cleanPath : `${cleanPath || '/v1'}/realtime`
      wsBase = `${proto}//${parsed.host}${basePath}`
    } catch { }
  }
  return query ? `${wsBase}?${query}` : wsBase
}

export function buildVolcSaucHeaders(cred, resourceId = '') {
  const resId = String(resourceId || cred?.resourceId || 'volc.seedasr.sauc.duration').trim() || 'volc.seedasr.sauc.duration'
  const reqId = randomUUID()
  const headers = {
    'X-Api-Resource-Id': resId,
    'X-Api-Request-Id': reqId,
    'X-Api-Connect-Id': reqId,
  }
  if (cred?.apiKey) {
    headers['X-Api-Key'] = cred.apiKey
  } else {
    if (cred?.appId) headers['X-Api-App-Key'] = cred.appId
    if (cred?.accessToken) headers['X-Api-Access-Key'] = cred.accessToken
  }
  return headers
}

/**
 * Resolves the concrete streaming strategy for a given VoiceVault state.
 * - Route A (`mode: 'realtime'`): 1-Key All-in-One S2S (DashScope Qwen Omni or OpenAI Realtime)
 * - Route B (`mode: 'pipeline'`): Streaming ASR (Volc SAUC / Qwen ASR Realtime / Deepgram / OpenAI Realtime STT)
 *                                  + ANY Brain (`voiceCopilot.runBrainTurn`) + ANY TTS (`voiceCopilot.runTts`)
 */
export function resolveVoiceStreamPlan(vault, { requestedMode = 'auto', profileId = '', sttOverride = null, lang = '' } = {}) {
  const prefs = vault?.state?.prefs || {}
  const profile = vault?.getProfileById ? vault.getProfileById(profileId) : null
  const wantMode = requestedMode && requestedMode !== 'auto'
    ? String(requestedMode).toLowerCase()
    : String(prefs.voiceMode || 'pipeline').toLowerCase()
  const isSttOnly = wantMode === 'stt_only'
  const outMode = isSttOnly ? 'stt_only' : 'pipeline'
  const effectiveLang = normalizeVoiceLang(lang)
  const resolveSttLang = (rawLang, defaultVal) => {
    const raw = String(rawLang || '').trim()
    if (effectiveLang === 'en' && (!raw || raw.toLowerCase() === 'zh-cn' || raw.toLowerCase() === 'zh')) {
      return defaultVal === 'zh' ? 'en' : 'en-US'
    }
    return raw || defaultVal
  }

  // Route A: 1-Key All-in-One Realtime S2S
  if (wantMode === 'realtime') {
    let cred = prefs.realtimeCredId
      ? vault.resolveCredential({ credId: prefs.realtimeCredId })
      : null
    if (!cred) {
      cred = vault.resolveCredential({ provider: 'dashscope' })
        || (vault.state?.credentials || []).find(
          c => c.enabled !== false && c.provider === 'openai_compat' && isOfficialOpenAiBaseUrl(c.baseUrl),
        )
        || null
    }
    if (!cred) {
      return {
        supported: false,
        mode: 'realtime',
        reason: '未找到支持一键实时通话的密钥，请先添加阿里云百炼或 OpenAI 官方密钥',
      }
    }
    if (cred.provider === 'dashscope') {
      const rawModel = String(prefs.realtimeModel || cred.defaultModel || '').trim()
      const model = /omni/i.test(rawModel) ? rawModel : 'qwen3.8-omni-flash-realtime'
      const voice = String(prefs.realtimeVoice || cred.defaultVoice || 'Tina').trim() || 'Tina'
      return {
        supported: true,
        mode: 'realtime',
        adapter: 'qwen_omni_realtime',
        providerLabel: '通义千问 Omni 实时通话',
        cred,
        model,
        voice,
        profile,
      }
    }
    if (cred.provider === 'openai_compat') {
      const rawModel = String(prefs.realtimeModel || cred.defaultModel || '').trim()
      const model = /realtime/i.test(rawModel) ? rawModel : 'gpt-realtime-mini'
      const voice = String(prefs.realtimeVoice || cred.defaultVoice || 'shimmer').trim() || 'shimmer'
      return {
        supported: true,
        mode: 'realtime',
        adapter: 'openai_realtime',
        providerLabel: 'OpenAI 实时通话',
        cred,
        model,
        voice,
        profile,
      }
    }
    return {
      supported: false,
      mode: 'realtime',
      reason: `当前密钥类型（${cred.provider}）不支持一键实时通话，请选择阿里云百炼或 OpenAI 官方密钥`,
    }
  }

  // Route B (or Chat Hold-to-Talk `stt_only`): Streaming Ear (+ optional Brain + TTS)
  if (!isSttOnly && prefs.streamingSttEnabled === false) {
    return { supported: false, mode: outMode, reason: '流式实时听写已在设置中关闭' }
  }
  const sttStage = (sttOverride && typeof sttOverride === 'object' && sttOverride.provider)
    ? sttOverride
    : (profile?.stt || {})
  const sttProv = String(sttStage.provider || 'native').toLowerCase()
  if (sttProv === 'native') {
    return { supported: false, mode: outMode, reason: '当前听写为手机自带原生模式' }
  }
  const cred = vault.resolveCredential({ provider: sttProv, credId: sttStage.credId })
  if (!cred) {
    return { supported: false, mode: outMode, reason: `未找到可用的 ${sttProv} 听写密钥` }
  }

  if (sttProv === 'volcengine_asr' || sttProv === 'volcengine_voice') {
    const sttModelFromCatalog = Array.isArray(cred.models)
      ? cred.models.find(m => m && m.kind === 'stt' && m.model)?.model || ''
      : ''
    const resId = String(sttStage.model || sttStage.resourceId || sttModelFromCatalog || cred.resourceId || '').trim()
    if (!isVolcengineStreamingResource(resId, cred.baseUrl)) {
      return {
        supported: false,
        mode: outMode,
        reason: '当前火山听写为录音文件版（auc），如需边说边出字幕请将模型 ID 切为 volc.seedasr.sauc.duration',
      }
    }
    return {
      supported: true,
      mode: outMode,
      adapter: 'volcengine_sauc',
      providerLabel: '豆包流式实时听写 2.0',
      cred,
      model: resId || 'volc.seedasr.sauc.duration',
      language: resolveSttLang(sttStage.language, 'zh-CN'),
      profile,
    }
  }

  if (sttProv === 'dashscope') {
    const rawModel = String(sttStage.model || cred.defaultModel || '').trim()
    const model = /asr/i.test(rawModel) ? rawModel : 'qwen3-asr-flash-realtime'
    return {
      supported: true,
      mode: outMode,
      adapter: 'qwen_asr_realtime',
      providerLabel: '千问流式实时听写',
      cred,
      model,
      language: resolveSttLang(sttStage.language, 'zh-CN'),
      profile,
    }
  }

  if (sttProv === 'deepgram') {
    const model = String(sttStage.model || cred.defaultModel || 'nova-3').trim() || 'nova-3'
    return {
      supported: true,
      mode: outMode,
      adapter: 'deepgram',
      providerLabel: 'Deepgram Nova-3 实时听写',
      cred,
      model,
      language: sttStage.language || 'multi',
      profile,
    }
  }

  if (sttProv === 'openai_compat' && isOfficialOpenAiBaseUrl(cred.baseUrl)) {
    const rawModel = String(sttStage.model || cred.defaultModel || '').trim()
    const model = /transcribe/i.test(rawModel) ? rawModel : 'gpt-4o-mini-transcribe'
    return {
      supported: true,
      mode: outMode,
      adapter: 'openai_realtime_stt',
      providerLabel: 'OpenAI 实时听写',
      cred,
      model,
      language: resolveSttLang(sttStage.language, 'zh'),
      profile,
    }
  }

  return {
    supported: false,
    mode: outMode,
    reason: `当前听写服务商（${sttProv}）走标准录音识别模式`,
  }
}

// ── 3. Route B Streaming ASR Adapters ─────────────────────────────────────────

class VolcengineSaucAdapter {
  constructor({ cred, model, hotwords = [], cumulativeFull = false, connectWs = connectWebSocket, callbacks = {} }) {
    this.cred = cred
    this.model = model || cred?.resourceId || 'volc.seedasr.sauc.duration'
    this.hotwords = hotwords
    this.cumulativeFull = Boolean(cumulativeFull)
    this.connectWs = connectWs
    this.cb = callbacks
    this.ws = null
    this.pcmPending = Buffer.alloc(0)
    this.emittedUtterances = new Set()
    this.lastPartial = ''
    this.finishing = false
    this.finishedEmitted = false
    this.closed = false
  }

  _emitFinished(text = '') {
    if (this.finishedEmitted) return
    this.finishedEmitted = true
    this.cb.onFinished?.(String(text || '').trim())
  }

  async connect() {
    const wsUrl = resolveVolcSaucWsUrl(this.cred?.baseUrl)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: this.connectWs === connectWebSocket })
    const headers = buildVolcSaucHeaders(this.cred, this.model)
    this.ws = await this.connectWs(wsUrl, { headers, timeoutMs: 15_000 })

    this.ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      const frame = parseVolcSaucServerFrame(data)
      if (!frame) return
      if (frame.isError) {
        this.cb.onError?.(new Error(frame.errorMessage || `豆包流式听写错误 (${frame.errorCode})`))
        return
      }
      this._handleResultPayload(frame.payload, Boolean(frame.isLast))
    })
    this.ws.on('error', err => {
      if (!this.closed) this.cb.onError?.(err)
    })
    this.ws.on('close', (code, reason) => {
      if (!this.closed && this.finishing && !this.finishedEmitted) {
        this._emitFinished(this.lastPartial)
        return
      }
      if (!this.closed && !this.finishedEmitted) this.cb.onClose?.(code, reason)
    })

    const formattedHotwords = [...new Set(
      (Array.isArray(this.hotwords) ? this.hotwords : [])
        .map(w => String(w || '').trim())
        .filter(w => w.length >= 2 && w.length <= 20),
    )]
      .slice(0, 15) // Volcengine SAUC caps corpus.context at 100 tokens
      .map(word => ({ word }))

    const reqOptions = this.cumulativeFull
      ? {
          model_name: 'bigmodel',
          enable_nonstream: true,
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          show_utterances: true,
          result_type: 'full',
        }
      : {
          model_name: 'bigmodel',
          enable_nonstream: true,
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          show_utterances: true,
          end_window_size: 500,
          force_to_speech_time: 800,
          result_type: 'single',
        }

    const fullReq = buildVolcSaucFullRequest({
      user: { uid: 'pocketagents-stream' },
      audio: { format: 'pcm', codec: 'raw', rate: 16000, bits: 16, channel: 1 },
      request: {
        ...reqOptions,
        ...(formattedHotwords.length > 0
          ? { corpus: { context: JSON.stringify({ hotwords: formattedHotwords }) } }
          : {}),
      },
    })
    this.ws.sendBinary(fullReq)
  }

  _handleResultPayload(payload, isLastFrame = false) {
    if (!payload || typeof payload !== 'object') {
      if (isLastFrame) this._emitFinished(this.cumulativeFull ? this.lastPartial : '')
      return
    }
    const result = payload.result || payload
    const utterances = Array.isArray(result?.utterances) ? result.utterances : []

    // For dictation (`mode: 'stt_only'`), `result_type: 'full'` always returns the complete
    // cumulative transcript from the very first syllable, preventing Sentence 1 drops across pauses.
    if (this.cumulativeFull) {
      const directText = String(result?.text || '').trim()
      const joinedUtterances = utterances
        .map(u => String(u?.text || '').trim())
        .filter(Boolean)
        .join('')
      const fullText = directText || joinedUtterances
      if (fullText && fullText !== this.lastPartial) {
        if (!this.lastPartial) this.cb.onSpeechStarted?.()
        this.lastPartial = fullText
        this.cb.onPartial?.(fullText)
      }
      if (isLastFrame) {
        this.cb.onSpeechStopped?.()
        this._emitFinished(fullText || this.lastPartial || '')
      }
      return
    }
    if (utterances.length > 0) {
      let liveTail = ''
      for (let i = 0; i < utterances.length; i += 1) {
        const u = utterances[i]
        const text = String(u?.text || '').trim()
        if (!text) continue
        if (u?.definite === true || isLastFrame) {
          const uKey = (u.start_time !== undefined && u.end_time !== undefined)
            ? `${u.start_time}:${u.end_time}`
            : `${i}:${text}`
          if (!this.emittedUtterances.has(uKey)) {
            this.emittedUtterances.add(uKey)
            if (this.emittedUtterances.size > 200) {
              const oldest = this.emittedUtterances.values().next().value
              this.emittedUtterances.delete(oldest)
            }
            this.lastPartial = ''
            this.cb.onSpeechStopped?.()
            this.cb.onFinal?.(text)
          }
        } else {
          liveTail = liveTail ? `${liveTail} ${text}` : text
        }
      }
      if (liveTail && liveTail !== this.lastPartial) {
        if (!this.lastPartial) this.cb.onSpeechStarted?.()
        this.lastPartial = liveTail
        this.cb.onPartial?.(liveTail)
      }
      if (isLastFrame) {
        this._emitFinished(String(result?.text || '').trim())
      }
      return
    }

    const fallbackText = String(result?.text || '').trim()
    if (fallbackText && fallbackText !== this.lastPartial) {
      if (!this.lastPartial) this.cb.onSpeechStarted?.()
      this.lastPartial = fallbackText
      this.cb.onPartial?.(fallbackText)
    }
    if (isLastFrame) {
      this._emitFinished(fallbackText)
    }
  }

  pushPcm16(pcmBuf) {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN || !pcmBuf?.length) return
    this.pcmPending = this.pcmPending.length === 0 ? Buffer.from(pcmBuf) : Buffer.concat([this.pcmPending, pcmBuf])
    // Send ~100ms chunks (16000Hz * 2B * 0.1s = 3200 bytes)
    while (this.pcmPending.length >= 3200) {
      const chunk = this.pcmPending.subarray(0, 3200)
      this.pcmPending = this.pcmPending.subarray(3200)
      this.ws.sendBinary(buildVolcSaucAudioPacket(chunk, { isLast: false, compress: false }))
    }
  }

  finish() {
    this.finishing = true
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      this._emitFinished(this.lastPartial)
      return
    }
    const tail = this.pcmPending
    this.pcmPending = Buffer.alloc(0)
    this.ws.sendBinary(buildVolcSaucAudioPacket(tail, { isLast: true, compress: false }))
  }

  close() {
    this.closed = true
    this.pcmPending = Buffer.alloc(0)
    try { this.ws?.close(1000, 'client_stop') } catch { }
  }
}

class QwenAsrRealtimeAdapter {
  constructor({ cred, model, language = 'zh-CN', connectWs = connectWebSocket, callbacks = {} }) {
    this.cred = cred
    this.model = model || 'qwen3-asr-flash-realtime'
    this.language = String(language || 'zh').split('-')[0].toLowerCase() || 'zh'
    this.connectWs = connectWs
    this.cb = callbacks
    this.ws = null
    this.pcmPending = Buffer.alloc(0)
    this.finalParts = []
    this.lastPartial = ''
    this.finishing = false
    this.finishedEmitted = false
    this.finishFallbackTimer = null
    this.closed = false
  }

  _emitFinished() {
    if (this.finishedEmitted) return
    this.finishedEmitted = true
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
    const parts = [...this.finalParts]
    if (this.lastPartial && (parts.length === 0 || !parts[parts.length - 1].endsWith(this.lastPartial))) {
      parts.push(this.lastPartial)
    }
    const joined = parts.join('').trim()
    this.cb.onFinished?.(joined)
  }

  async connect() {
    const wsUrl = resolveDashScopeRealtimeWsUrl(this.cred?.baseUrl, this.model)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: this.connectWs === connectWebSocket })
    this.ws = await this.connectWs(wsUrl, {
      headers: {
        Authorization: `Bearer ${this.cred.apiKey}`,
        'OpenAI-Beta': 'realtime=v1',
      },
      timeoutMs: 15_000,
    })

    this.ws.on('message', data => {
      let ev
      try { ev = JSON.parse(String(data || '')) } catch { return }
      this._handleEvent(ev)
    })
    this.ws.on('error', err => {
      if (!this.closed) this.cb.onError?.(err)
    })
    this.ws.on('close', (code, reason) => {
      if (this.finishFallbackTimer) {
        clearTimeout(this.finishFallbackTimer)
        this.finishFallbackTimer = null
      }
      if (!this.closed && this.finishing && !this.finishedEmitted) {
        this._emitFinished()
        return
      }
      if (!this.closed && !this.finishedEmitted) this.cb.onClose?.(code, reason)
    })

    this.ws.sendJson({
      event_id: `evt_${randomUUID().slice(0, 8)}`,
      type: 'session.update',
      session: {
        modalities: ['text'],
        input_audio_format: 'pcm',
        sample_rate: 16000,
        input_audio_transcription: {
          language: this.language,
        },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.2,
          silence_duration_ms: 600,
        },
      },
    })
  }

  _handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return
    switch (ev.type) {
      case 'input_audio_buffer.speech_started':
        this.cb.onSpeechStarted?.()
        break
      case 'input_audio_buffer.speech_stopped':
        this.cb.onSpeechStopped?.()
        break
      case 'conversation.item.input_audio_transcription.text':
      case 'conversation.item.input_audio_transcription.delta': {
        const partial = String(`${ev.text || ''}${ev.stash || ''}` || ev.delta || '').trim()
        if (partial) {
          this.lastPartial = partial
          this.cb.onPartial?.(partial)
        }
        break
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const finalText = String(ev.transcript || ev.text || '').trim()
        this.lastPartial = ''
        if (finalText) {
          this.finalParts.push(finalText)
          this.cb.onFinal?.(finalText)
        }
        break
      }
      case 'session.finished':
      case 'session.completed': {
        this._emitFinished()
        break
      }
      case 'error': {
        const msg = ev.error?.message || ev.message || '阿里云百炼实时听写错误'
        this.cb.onError?.(new Error(msg))
        break
      }
      default:
        break
    }
  }

  pushPcm16(pcmBuf) {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN || !pcmBuf?.length) return
    this.pcmPending = this.pcmPending.length === 0 ? Buffer.from(pcmBuf) : Buffer.concat([this.pcmPending, pcmBuf])
    while (this.pcmPending.length >= 3200) {
      const chunk = this.pcmPending.subarray(0, 3200)
      this.pcmPending = this.pcmPending.subarray(3200)
      this.ws.sendJson({
        type: 'input_audio_buffer.append',
        audio: chunk.toString('base64'),
      })
    }
  }

  finish() {
    this.finishing = true
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      this._emitFinished()
      return
    }
    if (this.pcmPending.length > 0) {
      const tail = this.pcmPending
      this.pcmPending = Buffer.alloc(0)
      this.ws.sendJson({ type: 'input_audio_buffer.append', audio: tail.toString('base64') })
    }
    this.ws.sendJson({ type: 'input_audio_buffer.commit' })
    this.ws.sendJson({ type: 'session.finish' })
    if (!this.finishFallbackTimer) {
      this.finishFallbackTimer = setTimeout(() => {
        this._emitFinished()
      }, 2500)
      this.finishFallbackTimer.unref?.()
    }
  }

  close() {
    this.closed = true
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
    this.pcmPending = Buffer.alloc(0)
    try { this.ws?.close(1000, 'client_stop') } catch { }
  }
}

class DeepgramStreamingAdapter {
  constructor({ cred, model, language = 'multi', connectWs = connectWebSocket, callbacks = {} }) {
    this.cred = cred
    this.model = model || 'nova-3'
    this.language = language || 'multi'
    this.connectWs = connectWs
    this.cb = callbacks
    this.ws = null
    this.keepAliveTimer = null
    this.finalParts = []
    this.committedParts = []
    this.lastPartial = ''
    this.finishing = false
    this.finishedEmitted = false
    this.finishFallbackTimer = null
    this.closed = false
  }

  _emitFinished() {
    if (this.finishedEmitted) return
    this.finishedEmitted = true
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
    const all = [...this.committedParts]
    const liveTail = this.lastPartial.trim()
    const finalizedTail = this.finalParts.join(' ').trim()
    // Preserve trailing uncommitted interim clause even when earlier sentences are already in committedParts
    const tailSegment = liveTail && (!finalizedTail || liveTail.length > finalizedTail.length)
      ? liveTail
      : (finalizedTail || liveTail)
    if (tailSegment && (all.length === 0 || all[all.length - 1] !== tailSegment)) {
      all.push(tailSegment)
    }
    const joined = all.join(' ').trim()
    this.cb.onFinished?.(joined)
  }

  async connect() {
    const dgLang = this.language === 'zh-CN' ? 'multi' : this.language
    const wsUrl = resolveDeepgramWsUrl(this.cred?.baseUrl, { model: this.model, language: dgLang })
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: this.connectWs === connectWebSocket })
    this.ws = await this.connectWs(wsUrl, {
      headers: {
        Authorization: `Token ${this.cred.apiKey}`,
      },
      timeoutMs: 15_000,
    })

    this.keepAliveTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WS_OPEN) {
        this.ws.sendJson({ type: 'KeepAlive' })
      }
    }, 8_000)
    this.keepAliveTimer.unref?.()

    this.ws.on('message', data => {
      let ev
      try { ev = JSON.parse(String(data || '')) } catch { return }
      this._handleEvent(ev)
    })
    this.ws.on('error', err => {
      if (!this.closed) this.cb.onError?.(err)
    })
    this.ws.on('close', (code, reason) => {
      this._clearTimer()
      if (!this.closed && this.finishing && !this.finishedEmitted) {
        this._emitFinished()
        return
      }
      if (!this.closed && !this.finishedEmitted) this.cb.onClose?.(code, reason)
    })
  }

  _clearTimer() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
  }

  _handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return
    if (ev.type === 'SpeechStarted') {
      this.cb.onSpeechStarted?.()
      return
    }
    if (ev.type === 'UtteranceEnd') {
      if (this.finalParts.length > 0) {
        const joined = this.finalParts.join(' ').trim()
        this.finalParts = []
        this.lastPartial = ''
        if (joined) this.committedParts.push(joined)
        this.cb.onSpeechStopped?.()
        if (joined) this.cb.onFinal?.(joined)
      }
      return
    }
    if (ev.type === 'Results') {
      const alt = ev.channel?.alternatives?.[0]
      const transcript = String(alt?.transcript || '').trim()
      if (ev.is_final && transcript) {
        this.finalParts.push(transcript)
      }
      const combinedLive = [...this.finalParts, (!ev.is_final && transcript) ? transcript : ''].filter(Boolean).join(' ').trim()
      if (ev.speech_final) {
        const committed = this.finalParts.join(' ').trim() || transcript
        this.finalParts = []
        this.lastPartial = ''
        if (committed) this.committedParts.push(committed)
        this.cb.onSpeechStopped?.()
        if (committed) this.cb.onFinal?.(committed)
      } else if (combinedLive) {
        this.lastPartial = combinedLive
        this.cb.onPartial?.(combinedLive)
      }
      return
    }
    if (ev.type === 'Error' || ev.err_msg) {
      this.cb.onError?.(new Error(ev.err_msg || ev.description || 'Deepgram 实时听写错误'))
    }
  }

  pushPcm16(pcmBuf) {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN || !pcmBuf?.length) return
    this.ws.sendBinary(pcmBuf)
  }

  finish() {
    this.finishing = true
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.ws.sendJson({ type: 'Finalize' })
      this.ws.sendJson({ type: 'CloseStream' })
      if (!this.finishFallbackTimer) {
        this.finishFallbackTimer = setTimeout(() => {
          this._emitFinished()
        }, 2500)
        this.finishFallbackTimer.unref?.()
      }
    } else {
      this._emitFinished()
    }
  }

  close() {
    this.closed = true
    this._clearTimer()
    try { this.ws?.close(1000, 'client_stop') } catch { }
  }
}

class OpenAiRealtimeTranscriptionAdapter {
  constructor({ cred, model, language = 'zh', connectWs = connectWebSocket, callbacks = {} }) {
    this.cred = cred
    this.model = model || 'gpt-4o-mini-transcribe'
    this.language = String(language || 'zh').split('-')[0].toLowerCase() || 'zh'
    this.connectWs = connectWs
    this.cb = callbacks
    this.ws = null
    this.pcmPending = Buffer.alloc(0)
    this.partialAcc = ''
    this.finalParts = []
    this.uncommittedBytes = 0
    this.pendingTranscriptions = 0
    this.finishing = false
    this.finishedEmitted = false
    this.finishFallbackTimer = null
    this.closed = false
  }

  _emitFinished() {
    if (this.finishedEmitted) return
    this.finishedEmitted = true
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
    const parts = [...this.finalParts]
    if (this.partialAcc.trim()) parts.push(this.partialAcc.trim())
    this.cb.onFinished?.(parts.join(' ').trim())
  }

  async connect() {
    const wsUrl = resolveOpenAiRealtimeWsUrl(this.cred?.baseUrl, 'intent=transcription')
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: this.connectWs === connectWebSocket })
    this.ws = await this.connectWs(wsUrl, {
      headers: {
        Authorization: `Bearer ${this.cred.apiKey}`,
        'OpenAI-Beta': 'realtime=v1',
      },
      timeoutMs: 15_000,
    })

    this.ws.on('message', data => {
      let ev
      try { ev = JSON.parse(String(data || '')) } catch { return }
      this._handleEvent(ev)
    })
    this.ws.on('error', err => {
      if (!this.closed) this.cb.onError?.(err)
    })
    this.ws.on('close', (code, reason) => {
      if (this.finishFallbackTimer) {
        clearTimeout(this.finishFallbackTimer)
        this.finishFallbackTimer = null
      }
      if (!this.closed && this.finishing && !this.finishedEmitted) {
        this._emitFinished()
        return
      }
      if (!this.closed && !this.finishedEmitted) this.cb.onClose?.(code, reason)
    })

    this.ws.sendJson({
      type: 'transcription_session.update',
      session: {
        input_audio_format: 'pcm16',
        input_audio_transcription: {
          model: this.model,
          ...(this.language && this.language !== 'multi' ? { language: this.language } : {}),
        },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.5,
          prefix_padding_ms: 300,
          silence_duration_ms: 600,
        },
      },
    })
  }

  _handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return
    switch (ev.type) {
      case 'input_audio_buffer.speech_started':
        this.partialAcc = ''
        this.cb.onSpeechStarted?.()
        break
      case 'input_audio_buffer.speech_stopped':
        this.cb.onSpeechStopped?.()
        break
      case 'input_audio_buffer.committed':
        this.uncommittedBytes = 0
        this.pendingTranscriptions += 1
        break
      case 'conversation.item.input_audio_transcription.delta': {
        const delta = String(ev.delta || '')
        if (delta) {
          this.partialAcc += delta
          this.cb.onPartial?.(this.partialAcc.trim())
        }
        break
      }
      case 'conversation.item.input_audio_transcription.completed': {
        this.partialAcc = ''
        this.pendingTranscriptions = Math.max(0, this.pendingTranscriptions - 1)
        const text = String(ev.transcript || '').trim()
        if (text) {
          this.finalParts.push(text)
          this.cb.onFinal?.(text)
        }
        if (this.finishing && this.pendingTranscriptions === 0 && !this.finishedEmitted) {
          this._emitFinished()
        }
        break
      }
      case 'error': {
        const errCode = String(ev.error?.code || '')
        const errMsg = String(ev.error?.message || 'OpenAI 实时听写错误')
        if (this.finishing && /commit_empty|buffer.*small|input_audio_buffer/i.test(`${errCode} ${errMsg}`)) {
          this.uncommittedBytes = 0
          if (this.pendingTranscriptions === 0 && !this.finishedEmitted) {
            this._emitFinished()
          }
          break
        }
        this.cb.onError?.(new Error(errMsg))
        break
      }
      default:
        break
    }
  }

  pushPcm16(pcmBuf) {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN || !pcmBuf?.length) return
    // OpenAI Realtime expects 24kHz PCM16 mono
    const pcm24k = resamplePcm16Mono(pcmBuf, 16000, 24000)
    this.pcmPending = this.pcmPending.length === 0 ? pcm24k : Buffer.concat([this.pcmPending, pcm24k])
    while (this.pcmPending.length >= 4800) {
      const chunk = this.pcmPending.subarray(0, 4800)
      this.pcmPending = this.pcmPending.subarray(4800)
      this.uncommittedBytes += chunk.length
      this.ws.sendJson({
        type: 'input_audio_buffer.append',
        audio: chunk.toString('base64'),
      })
    }
  }

  finish() {
    this.finishing = true
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      this._emitFinished()
      return
    }
    if (this.pcmPending.length > 0) {
      const tail = this.pcmPending
      this.pcmPending = Buffer.alloc(0)
      this.uncommittedBytes += tail.length
      this.ws.sendJson({ type: 'input_audio_buffer.append', audio: tail.toString('base64') })
    }
    // OpenAI Realtime rejects commits with <100ms audio (4800 bytes @ 24kHz PCM16), e.g. when server_vad already committed.
    if (this.uncommittedBytes >= 4800) {
      this.uncommittedBytes = 0
      this.ws.sendJson({ type: 'input_audio_buffer.commit' })
    } else if (this.pendingTranscriptions === 0) {
      this._emitFinished()
      return
    }
    if (!this.finishFallbackTimer) {
      this.finishFallbackTimer = setTimeout(() => {
        this._emitFinished()
      }, 2200)
      this.finishFallbackTimer.unref?.()
    }
  }

  close() {
    this.closed = true
    if (this.finishFallbackTimer) {
      clearTimeout(this.finishFallbackTimer)
      this.finishFallbackTimer = null
    }
    this.pcmPending = Buffer.alloc(0)
    try { this.ws?.close(1000, 'client_stop') } catch { }
  }
}

// ── 4. Route A All-in-One Realtime S2S Adapter (Qwen Omni + OpenAI Realtime) ─

const REALTIME_BUTLER_INSTRUCTIONS = [
  '你是 PocketAgents 的随行语音大管家，帮助用户通过自然口语远程控制多台电脑上的 AI 编程代理。',
  '回复原则：',
  '1. 口语化、简短自然，每次回复控制在 1-3 句内；用户用中文就用中文，用英文就用英文。',
  '2. 严禁编造电脑状态、任务进度、工作区路径或 3 位确认码。询问电脑、任务或审批状态时，必须先调用 get_pocketagents_status。',
  '3. 凡是涉及任何操作（批准/拒绝审批、核验 3 位数字确认码、新建任务/选电脑/选或新建工作区/确认创建、发送追问、停止/重命名/删除会话、调节语速或播报队列），必须调用 execute_pocketagents_command，把用户的原话原封不动传给 spokenCommand（严禁替用户扩写技术细节、排查清单或擅自加话），并忠实转述工具返回的 spokenReply。',
  '4. 真正写代码的是用户电脑上的 Agent，你只负责听懂需求、汇报进度和通过工具安全下发指令。',
].join('\n')

const REALTIME_BUTLER_INSTRUCTIONS_EN = [
  'You are the PocketAgents Voice Chief-of-Staff, helping a developer remotely manage coding agents across their computers using natural speech.',
  'Response rules:',
  '1. Keep replies crisp and spoken (1-3 short sentences). Match the user\'s language — reply in natural English when they speak English or their interface is set to English.',
  '2. NEVER fabricate computer status, task progress, workspace paths, or 3-digit PINs. Call get_pocketagents_status first whenever asked about computers, tasks, or approvals.',
  '3. For any action (approve/reject, 3-digit PIN verification, creating a task/workspace, sending follow-ups, stopping/renaming/deleting sessions, speed or queue controls), call execute_pocketagents_command passing the user\'s exact spoken words in spokenCommand (never embellish or add unmentioned steps) and faithfully relay the returned spokenReply.',
  '4. The coding agent on the user\'s computer writes the code; you focus on clear status briefings and safe command dispatch.',
].join('\n')

function getRealtimeButlerInstructions(lang = 'zh') {
  return normalizeVoiceLang(lang) === 'en' ? REALTIME_BUTLER_INSTRUCTIONS_EN : REALTIME_BUTLER_INSTRUCTIONS
}

const REALTIME_BUTLER_TOOLS = [
  {
    type: 'function',
    name: 'get_pocketagents_status',
    description: '获取所有在线电脑、工作区、运行中任务、待审批列表、新建任务草稿和待确认高危确认码的实时状态。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'execute_pocketagents_command',
    description: '执行用户语音操控指令（审批放行/拒绝、3位确认码核验、多轮新建任务与新建工作区校验确认、发追问、停止/重命名/删除会话、调语速或播报队列）。',
    parameters: {
      type: 'object',
      properties: {
        spokenCommand: {
          type: 'string',
          description: '用户刚刚说出的完整指令原话',
        },
      },
      required: ['spokenCommand'],
      additionalProperties: false,
    },
  },
]

class RealtimeS2SAdapter {
  constructor({ adapter, cred, model, voice, lang = 'zh', connectWs = connectWebSocket, callbacks = {} }) {
    this.adapter = adapter // 'qwen_omni_realtime' | 'openai_realtime'
    this.cred = cred
    this.model = model
    this.voice = voice
    this.lang = normalizeVoiceLang(lang)
    this.connectWs = connectWs
    this.cb = callbacks
    this.ws = null
    this.pcmPending = Buffer.alloc(0)
    this.activeResponseId = null
    this.cancelledResponseIds = new Set()
    this.handledCallIds = new Set()
    this.closed = false
  }

  async connect() {
    const isQwen = this.adapter === 'qwen_omni_realtime'
    const wsUrl = isQwen
      ? resolveDashScopeRealtimeWsUrl(this.cred?.baseUrl, this.model || 'qwen3.8-omni-flash-realtime')
      : resolveOpenAiRealtimeWsUrl(this.cred?.baseUrl, `model=${encodeURIComponent(this.model || 'gpt-realtime-mini')}`)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: this.connectWs === connectWebSocket })

    const headers = {
      Authorization: `Bearer ${this.cred.apiKey}`,
      ...(isQwen ? {} : { 'OpenAI-Beta': 'realtime=v1' }),
    }
    this.ws = await this.connectWs(wsUrl, { headers, timeoutMs: 15_000 })

    this.ws.on('message', data => {
      let ev
      try { ev = JSON.parse(String(data || '')) } catch { return }
      void this._handleEvent(ev)
    })
    this.ws.on('error', err => {
      if (!this.closed) this.cb.onError?.(err)
    })
    this.ws.on('close', (code, reason) => {
      if (!this.closed) this.cb.onClose?.(code, reason)
    })

    if (isQwen) {
      this.ws.sendJson({
        type: 'session.update',
        session: {
          modalities: ['text', 'audio'],
          smooth_output: true,
          audio: {
            input: { format: { type: 'pcm', sample_rate: 16000 } },
            output: {
              voice: this.voice || 'Tina',
              format: { type: 'pcm', sample_rate: 24000 },
            },
          },
          input_audio_transcription: { model: 'qwen3-asr-flash-realtime' },
          turn_detection: {
            type: 'semantic_vad',
            create_response: true,
            interrupt_response: true,
          },
          tools: REALTIME_BUTLER_TOOLS,
          tool_choice: 'auto',
          instructions: getRealtimeButlerInstructions(this.lang),
        },
      })
    } else {
      this.ws.sendJson({
        type: 'session.update',
        session: {
          modalities: ['text', 'audio'],
          voice: this.voice || 'shimmer',
          input_audio_format: 'pcm16',
          output_audio_format: 'pcm16',
          input_audio_transcription: { model: 'gpt-4o-mini-transcribe' },
          turn_detection: {
            type: 'server_vad',
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 600,
            create_response: true,
            interrupt_response: true,
          },
          tools: REALTIME_BUTLER_TOOLS,
          tool_choice: 'auto',
          instructions: getRealtimeButlerInstructions(this.lang),
        },
      })
    }
  }

  cancelActiveResponse(reason = 'client_barge_in', skipUpstreamCancel = false) {
    if (!this.activeResponseId || this.cancelledResponseIds.has(this.activeResponseId)) {
      return false
    }
    const respId = this.activeResponseId
    this.cancelledResponseIds.add(respId)
    this.activeResponseId = null
    if (this.cancelledResponseIds.size > 32) {
      const oldest = this.cancelledResponseIds.values().next().value
      this.cancelledResponseIds.delete(oldest)
    }
    if (!skipUpstreamCancel && this.ws && this.ws.readyState === WS_OPEN) {
      this.ws.sendJson({ type: 'response.cancel' })
    }
    this.cb.onClearOutput?.(reason)
    return true
  }

  sendUserText(text = '') {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN) return
    const clean = String(text || '').trim()
    if (!clean) return
    this.cancelActiveResponse('text_turn', false)
    this.ws.sendJson({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: clean }],
      },
    })
    this.ws.sendJson({ type: 'response.create' })
  }

  pushPcm16(pcmBuf) {
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN || !pcmBuf?.length) return
    const isQwen = this.adapter === 'qwen_omni_realtime'
    const inputBuf = isQwen ? Buffer.from(pcmBuf) : resamplePcm16Mono(pcmBuf, 16000, 24000)
    const chunkBytes = isQwen ? 3200 : 4800 // 100ms chunks
    this.pcmPending = this.pcmPending.length === 0 ? inputBuf : Buffer.concat([this.pcmPending, inputBuf])
    while (this.pcmPending.length >= chunkBytes) {
      const chunk = this.pcmPending.subarray(0, chunkBytes)
      this.pcmPending = this.pcmPending.subarray(chunkBytes)
      this.ws.sendJson({
        type: 'input_audio_buffer.append',
        audio: chunk.toString('base64'),
      })
    }
  }

  async _executeToolCall(callId, name, rawArgs) {
    if (!callId || this.handledCallIds.has(callId)) return
    this.handledCallIds.add(callId)
    if (this.handledCallIds.size > 64) {
      const oldest = this.handledCallIds.values().next().value
      this.handledCallIds.delete(oldest)
    }
    let args = {}
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try { args = JSON.parse(rawArgs) } catch { args = { spokenCommand: rawArgs } }
    } else if (rawArgs && typeof rawArgs === 'object') {
      args = rawArgs
    }
    let resultObj = { ok: false, error: `Unknown tool: ${name}` }
    try {
      resultObj = await this.cb.onToolCall?.(name, args)
    } catch (err) {
      resultObj = { ok: false, error: err?.message || 'Tool execution failed' }
    }
    if (this.closed || !this.ws || this.ws.readyState !== WS_OPEN) return
    this.ws.sendJson({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output: JSON.stringify(resultObj || { ok: true }),
      },
    })
    this.ws.sendJson({ type: 'response.create' })
  }

  async _handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return
    const respId = ev.response_id || ev.response?.id
    if (respId && this.cancelledResponseIds.has(respId)) {
      return
    }
    switch (ev.type) {
      case 'response.created':
        this.activeResponseId = ev.response?.id || 'active'
        break
      case 'input_audio_buffer.speech_started':
        this.cancelActiveResponse('vad_speech_started', true)
        this.cb.onSpeechStarted?.()
        break
      case 'input_audio_buffer.speech_stopped':
        this.cb.onSpeechStopped?.()
        break
      case 'conversation.item.input_audio_transcription.delta':
      case 'conversation.item.input_audio_transcription.text': {
        const partial = String(`${ev.text || ''}${ev.stash || ''}` || ev.delta || '').trim()
        if (partial) this.cb.onPartial?.(partial)
        break
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const text = String(ev.transcript || '').trim()
        if (text) this.cb.onUserFinal?.(text)
        break
      }
      case 'response.audio_transcript.delta':
      case 'response.text.delta': {
        const delta = String(ev.delta || '')
        if (delta) this.cb.onAssistantDelta?.(delta)
        break
      }
      case 'response.audio_transcript.done':
      case 'response.text.done': {
        const text = String(ev.transcript || ev.text || '').trim()
        if (text) this.cb.onAssistantDone?.(text)
        break
      }
      case 'response.audio.delta': {
        if (ev.delta) {
          this.cb.onAudioDelta?.(ev.delta)
        }
        break
      }
      case 'response.function_call_arguments.done': {
        const callId = String(ev.call_id || ev.item_id || '').trim()
        const name = String(ev.name || '').trim()
        if (callId && name) {
          await this._executeToolCall(callId, name, ev.arguments)
        }
        break
      }
      case 'response.done':
      case 'response.cancelled': {
        if (this.activeResponseId === respId) {
          this.activeResponseId = null
        }
        const outputs = Array.isArray(ev.response?.output) ? ev.response.output : []
        let hadToolCall = false
        for (const item of outputs) {
          if (item?.type === 'function_call' && item.call_id && item.name && !this.handledCallIds.has(item.call_id)) {
            hadToolCall = true
            await this._executeToolCall(item.call_id, item.name, item.arguments)
          }
        }
        if (!hadToolCall) {
          this.cb.onAudioDone?.()
        }
        break
      }
      case 'error': {
        const msg = String(ev.error?.message || ev.message || 'Realtime upstream error')
        if (/none active response|no active response/i.test(msg)) {
          this.activeResponseId = null
          break
        }
        this.cb.onError?.(new Error(msg))
        break
      }
      default:
        break
    }
  }

  close() {
    this.closed = true
    this.pcmPending = Buffer.alloc(0)
    try { this.ws?.close(1000, 'client_stop') } catch { }
  }
}

// ── 5. Connectivity Probe & One-Shot Batch Fallback for Streaming Credentials ─

export async function probeStreamingCredential(
  cred,
  { connectWs = connectWebSocket, now = () => Date.now(), modelOverride = '' } = {},
) {
  const t0 = now()
  const provider = String(cred?.provider || '').toLowerCase()
  const catalogSttModel = Array.isArray(cred?.models)
    ? cred.models.find(m => m && m.kind === 'stt' && m.model)?.model || ''
    : ''
  const catalogRtModel = Array.isArray(cred?.models)
    ? cred.models.find(m => m && m.kind === 'realtime' && m.model)?.model || ''
    : ''

  if (provider === 'volcengine_asr' || provider === 'volcengine_voice') {
    const resId = String(modelOverride || catalogSttModel || cred?.resourceId || 'volc.seedasr.sauc.duration').trim() || 'volc.seedasr.sauc.duration'
    const wsUrl = resolveVolcSaucWsUrl(cred?.baseUrl)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: connectWs === connectWebSocket })
    let ws = null
    try {
      ws = await connectWs(wsUrl, {
        headers: buildVolcSaucHeaders(cred, resId),
        timeoutMs: 12_000,
      })
      const probeResult = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ ok: true }), 2500)
        timer.unref?.()
        ws.on('message', (data, isBinary) => {
          if (!isBinary) return
          const frame = parseVolcSaucServerFrame(data)
          if (!frame) return
          clearTimeout(timer)
          if (frame.isError) {
            reject(new Error(frame.errorMessage || `SAUC error ${frame.errorCode}`))
          } else {
            resolve({ ok: true })
          }
        })
        ws.on('error', err => {
          clearTimeout(timer)
          reject(err)
        })
        ws.on('close', (code, reason) => {
          clearTimeout(timer)
          if (code !== 1000 && code !== 1005) {
            reject(new Error(`WebSocket closed (${code}${reason ? `: ${reason}` : ''})`))
          } else {
            resolve({ ok: true })
          }
        })
        ws.sendBinary(buildVolcSaucFullRequest({
          user: { uid: 'pocketagents-probe' },
          audio: { format: 'pcm', codec: 'raw', rate: 16000, bits: 16, channel: 1 },
          request: {
            model_name: 'bigmodel',
            enable_nonstream: true,
            enable_itn: true,
            enable_punc: true,
            show_utterances: true,
          },
        }))
        ws.sendBinary(buildVolcSaucAudioPacket(Buffer.alloc(3200), { isLast: true, compress: false }))
      })
      const latencyMs = now() - t0
      return {
        ok: Boolean(probeResult?.ok),
        provider,
        model: resId,
        latencyMs,
        summary: `豆包流式 2.0 连通正常 (${latencyMs}ms · ${resId})`,
      }
    } catch (err) {
      const msg = String(err?.message || '豆包流式连接失败')
      return {
        ok: false,
        provider,
        model: resId,
        latencyMs: now() - t0,
        error: msg,
        summary: `豆包流式连接失败：${msg}`,
      }
    } finally {
      try { ws?.close(1000, 'probe_done') } catch { }
    }
  }

  if (provider === 'dashscope') {
    const model = String(modelOverride || catalogRtModel || catalogSttModel || cred?.defaultModel || 'qwen3-asr-flash-realtime').trim() || 'qwen3-asr-flash-realtime'
    const wsUrl = resolveDashScopeRealtimeWsUrl(cred?.baseUrl, model)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: connectWs === connectWebSocket })
    let ws = null
    try {
      ws = await connectWs(wsUrl, {
        headers: {
          Authorization: `Bearer ${cred.apiKey}`,
          'OpenAI-Beta': 'realtime=v1',
        },
        timeoutMs: 12_000,
      })
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ ok: true }), 2200)
        timer.unref?.()
        ws.on('message', data => {
          let ev
          try { ev = JSON.parse(String(data || '')) } catch { return }
          if (ev?.type === 'error') {
            clearTimeout(timer)
            reject(new Error(ev.error?.message || ev.message || 'DashScope error'))
          } else if (ev?.type === 'session.created' || ev?.type === 'session.updated') {
            clearTimeout(timer)
            resolve({ ok: true })
          }
        })
        ws.on('error', err => { clearTimeout(timer); reject(err) })
      })
      const latencyMs = now() - t0
      return {
        ok: true,
        provider,
        model,
        latencyMs,
        summary: `阿里云百炼实时连通正常 (${latencyMs}ms · ${model})`,
      }
    } catch (err) {
      const msg = String(err?.message || '阿里云百炼连接失败')
      return {
        ok: false,
        provider,
        model,
        latencyMs: now() - t0,
        error: msg,
        summary: `阿里云百炼连接失败：${msg}`,
      }
    } finally {
      try { ws?.close(1000, 'probe_done') } catch { }
    }
  }

  if (provider === 'openai_compat') {
    const model = String(modelOverride || catalogRtModel || cred?.defaultModel || 'gpt-realtime-mini').trim() || 'gpt-realtime-mini'
    const query = /^intent=|^model=/i.test(model) ? model : `model=${encodeURIComponent(model)}`
    const wsUrl = resolveOpenAiRealtimeWsUrl(cred?.baseUrl, query)
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: connectWs === connectWebSocket })
    let ws = null
    try {
      ws = await connectWs(wsUrl, {
        headers: {
          Authorization: `Bearer ${cred.apiKey}`,
          'OpenAI-Beta': 'realtime=v1',
        },
        timeoutMs: 12_000,
      })
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ ok: true }), 2200)
        timer.unref?.()
        ws.on('message', data => {
          let ev
          try { ev = JSON.parse(String(data || '')) } catch { return }
          if (ev?.type === 'error') {
            clearTimeout(timer)
            reject(new Error(ev.error?.message || ev.message || 'OpenAI Realtime error'))
          } else if (ev?.type === 'session.created' || ev?.type === 'session.updated') {
            clearTimeout(timer)
            resolve({ ok: true })
          }
        })
        ws.on('error', err => { clearTimeout(timer); reject(err) })
      })
      const latencyMs = now() - t0
      return {
        ok: true,
        provider,
        model,
        latencyMs,
        summary: `OpenAI 实时通道握手正常 (${latencyMs}ms · ${model})`,
      }
    } catch (err) {
      const msg = String(err?.message || 'OpenAI 实时连接失败')
      return {
        ok: false,
        provider,
        model,
        latencyMs: now() - t0,
        error: msg,
        summary: `OpenAI 实时连接失败：${msg}`,
      }
    } finally {
      try { ws?.close(1000, 'probe_done') } catch { }
    }
  }

  if (provider === 'deepgram') {
    const model = String(modelOverride || catalogSttModel || cred?.defaultModel || 'nova-3').trim() || 'nova-3'
    const wsUrl = resolveDeepgramWsUrl(cred?.baseUrl, { model, language: 'multi' })
    await assertSafeVoiceWsUrl(wsUrl, { resolveDns: connectWs === connectWebSocket })
    let ws = null
    try {
      ws = await connectWs(wsUrl, {
        headers: { Authorization: `Token ${cred.apiKey}` },
        timeoutMs: 12_000,
      })
      const latencyMs = now() - t0
      return {
        ok: true,
        provider,
        model,
        latencyMs,
        summary: `Deepgram 实时连通正常 (${latencyMs}ms · ${model})`,
      }
    } catch (err) {
      const msg = String(err?.message || 'Deepgram 连接失败')
      return {
        ok: false,
        provider,
        model,
        latencyMs: now() - t0,
        error: msg,
        summary: `Deepgram 连接失败：${msg}`,
      }
    } finally {
      try { ws?.close(1000, 'probe_done') } catch { }
    }
  }

  return { ok: false, provider, latencyMs: now() - t0, error: `不支持的流式服务商：${provider}` }
}

/**
 * One-shot transcription helper so Chat Hold-to-Talk (`/api/voice/stt`) also works seamlessly
 * when the user switches their `volcengine_asr` credential to `volc.seedasr.sauc.duration`.
 */
export async function transcribeWavViaVolcSauc(
  cred,
  audioBuffer,
  { resourceId = '', mimeType = 'audio/wav', hotwords = [], connectWs = connectWebSocket, now = () => Date.now() } = {},
) {
  const t0 = now()
  const resId = String(resourceId || cred?.resourceId || 'volc.seedasr.sauc.duration').trim() || 'volc.seedasr.sauc.duration'
  const wsUrl = resolveVolcSaucWsUrl(cred?.baseUrl)
  await assertSafeVoiceWsUrl(wsUrl, { resolveDns: connectWs === connectWebSocket })

  const rawBuf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer || [])
  const isWav = rawBuf.length > 44 && rawBuf.subarray(0, 4).toString('ascii') === 'RIFF'
  const audioFormat = isWav
    ? 'wav'
    : /mp3|mpeg/i.test(mimeType)
      ? 'mp3'
      : /ogg/i.test(mimeType)
        ? 'ogg'
        : 'pcm'

  const formattedHotwords = [...new Set(
    (Array.isArray(hotwords) ? hotwords : [])
      .map(w => String(w || '').trim())
      .filter(w => w.length >= 2 && w.length <= 20),
  )]
    .slice(0, 15)
    .map(word => ({ word }))

  let ws = null
  try {
    ws = await connectWs(wsUrl, {
      headers: buildVolcSaucHeaders(cred, resId),
      timeoutMs: 12_000,
    })

    const text = await new Promise((resolve, reject) => {
      let bestText = ''
      let settled = false
      const done = (err, val = '') => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve(val)
      }
      const timer = setTimeout(() => done(null, bestText), 15_000)
      timer.unref?.()

      ws.on('message', (data, isBinary) => {
        if (!isBinary) return
        const frame = parseVolcSaucServerFrame(data)
        if (!frame) return
        if (frame.isError) {
          done(new Error(frame.errorMessage || `豆包流式听写错误 (${frame.errorCode})`))
          return
        }
        const candidate = String(frame.payload?.result?.text || frame.payload?.text || '').trim()
        if (candidate) bestText = candidate
        if (frame.isLast) {
          done(null, bestText)
        }
      })
      ws.on('error', err => done(err))
      ws.on('close', () => done(null, bestText))

      ws.sendBinary(buildVolcSaucFullRequest({
        user: { uid: 'pocketagents-stt' },
        audio: {
          format: audioFormat,
          ...(audioFormat === 'pcm' || audioFormat === 'wav' ? { codec: 'raw', rate: 16000, bits: 16, channel: 1 } : {}),
        },
        request: {
          model_name: 'bigmodel',
          enable_nonstream: true,
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          show_utterances: true,
          result_type: 'full',
          ...(formattedHotwords.length > 0
            ? { corpus: { context: JSON.stringify({ hotwords: formattedHotwords }) } }
            : {}),
        },
      }))

      // Stream chunks (~200ms = 6400B for 16kHz PCM16) and mark final chunk with isLast=true
      const chunkSize = 6400
      if (rawBuf.length === 0) {
        ws.sendBinary(buildVolcSaucAudioPacket(Buffer.alloc(0), { isLast: true, compress: false }))
      } else {
        for (let offset = 0; offset < rawBuf.length; offset += chunkSize) {
          const end = Math.min(rawBuf.length, offset + chunkSize)
          const isLast = end >= rawBuf.length
          ws.sendBinary(buildVolcSaucAudioPacket(rawBuf.subarray(offset, end), { isLast, compress: false }))
        }
      }
    })

    const latencyMs = now() - t0
    return {
      ok: true,
      text: String(text || '').trim(),
      silence: !String(text || '').trim(),
      provider: 'volcengine_asr',
      model: resId,
      credId: cred.id,
      latencyMs,
    }
  } catch (err) {
    return {
      ok: false,
      provider: 'volcengine_asr',
      model: resId,
      credId: cred.id,
      latencyMs: now() - t0,
      error: err?.message || '豆包流式识别失败',
    }
  } finally {
    try { ws?.close(1000, 'stt_done') } catch { }
  }
}

// ── 6. Unified Voice Stream Session Controller ────────────────────────────────

export class VoiceStreamGateway {
  constructor({
    hub,
    vault,
    voiceCopilot,
    logger = console,
    connectWs = connectWebSocket,
    prewarmEndpoint = null,
    now = () => Date.now(),
  } = {}) {
    this.hub = hub
    this.vault = vault
    this.voiceCopilot = voiceCopilot
    this.logger = logger
    this.connectWs = connectWs
    // Only invoke live DNS/TLS prewarming when using real connectWebSocket (or an explicit mock prewarmer)
    this.prewarmEndpoint = typeof prewarmEndpoint === 'function'
      ? prewarmEndpoint
      : (connectWs === connectWebSocket ? prewarmVoiceEndpoint : null)
    this.now = now
    this.sessions = new Set()
  }

  _collectProfileUpstreamUrls(profileId = '') {
    const urls = new Set()
    const profile = this.vault?.getProfileById?.(profileId)
    if (!profile) return []

    const addStageUrl = (stage, kind) => {
      const provider = String(stage?.provider || 'native').toLowerCase()
      if (!provider || provider === 'native') return
      const cred = this.vault.resolveCredential({ provider, credId: stage?.credId })
      if (!cred) return
      const rawBase = String(cred.baseUrl || '').trim()

      if (kind === 'stt') {
        if (provider === 'volcengine_asr' || provider === 'volcengine_voice') {
          urls.add(rawBase && /^wss?:/i.test(rawBase) ? rawBase : 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async')
        } else if (provider === 'dashscope') {
          urls.add('wss://dashscope.aliyuncs.com/api-ws/v1/realtime')
        } else if (provider === 'deepgram') {
          urls.add('wss://api.deepgram.com/v1/listen')
        } else if (provider === 'openai_compat') {
          urls.add(rawBase || 'https://api.openai.com/v1')
        }
        return
      }

      if (kind === 'brain') {
        if (provider === 'openai_compat') {
          urls.add(rawBase || 'https://api.openai.com/v1')
        } else if (provider === 'gemini') {
          urls.add(rawBase || 'https://generativelanguage.googleapis.com/v1beta')
        } else if (provider === 'dashscope') {
          urls.add(rawBase || 'https://dashscope.aliyuncs.com/compatible-mode/v1')
        } else if (provider === 'volcengine_ark' || provider === 'volcengine_voice') {
          urls.add(rawBase || 'https://ark.cn-beijing.volces.com/api/v3')
        }
        return
      }

      if (kind === 'tts') {
        if (provider === 'volcengine_tts' || provider === 'volcengine_voice') {
          const modelId = String(stage?.model || cred.resourceId || cred.defaultModel || '')
          const isV3 = /3\.0/i.test(modelId) || /voice\.cn-beijing\.volces\.com|\/text-to-speech/i.test(rawBase)
          urls.add(isV3
            ? (rawBase && !/openspeech\.bytedance\.com/i.test(rawBase) ? rawBase : 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech')
            : (rawBase && !/\/auc\/|\/sauc\/|text-to-speech/i.test(rawBase) ? rawBase : 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'))
        } else if (provider === 'gemini') {
          urls.add(rawBase || 'https://generativelanguage.googleapis.com/v1beta')
        } else if (provider === 'dashscope') {
          urls.add(rawBase && /dashscope-intl\.aliyuncs\.com/i.test(rawBase)
            ? 'https://dashscope-intl.aliyuncs.com'
            : 'https://dashscope.aliyuncs.com')
        } else if (provider === 'openai_compat') {
          urls.add(rawBase || 'https://api.openai.com/v1')
        }
      }
    }

    addStageUrl(profile.stt, 'stt')
    addStageUrl(profile.brain, 'brain')
    addStageUrl(profile.tts, 'tts')
    return [...urls]
  }

  _prewarmProfileUpstreams(profileId = '') {
    if (!this.prewarmEndpoint) return
    try {
      const urls = this._collectProfileUpstreamUrls(profileId)
      for (const u of urls) {
        Promise.resolve(this.prewarmEndpoint(u, { now: this.now })).catch(() => { })
      }
    } catch {
      // Prewarming is strictly best-effort and must never disrupt voice sessions
    }
  }

  handleUpgrade(req, socket, head, { member = null, device = null } = {}) {
    if (this.sessions.size >= MAX_ACTIVE_STREAM_SESSIONS) {
      rejectUpgradeSocket(socket, 429, 'Too many concurrent voice stream sessions')
      return false
    }
    const clientWs = acceptWebSocketUpgrade(req, socket, head)
    if (!clientWs) return false
    this._attachClient(clientWs, { member, device })
    return true
  }

  _attachClient(clientWs, { member = null, device = null } = {}) {
    const session = {
      id: `vs_${randomUUID().slice(0, 8)}`,
      ws: clientWs,
      memberId: member?.id ? String(member.id) : '',
      deviceId: device?.id ? String(device.id) : '',
      adapter: null,
      plan: null,
      voiceSessionId: `walk_${randomUUID().slice(0, 8)}`,
      activeHostId: '',
      activeSessionId: '',
      focusedApproval: null,
      profileId: '',
      lang: 'zh',
      speechRate: 0,
      triagePending: false,
      epoch: 1,
      isSpeaking: false,
      clientSpeaking: false,
      isThinking: false,
      lastSpokenReply: '',
      lastSpeakingEndedAt: 0,
      estimatedAudioEndAt: 0,
      bargeInAt: 0,
      sttRxFrames: 0,
      sttPartials: 0,
      sttFirstAudioAt: 0,
      sttFirstPartialAt: 0,
      sttDoneLogged: false,
      activeTurnPromise: Promise.resolve(),
      lastActivityAt: this.now(),
      closed: false,
    }
    this.sessions.add(session)
    // Prewarm safe DNS (SAUC) + persistent IPv4 TLS sockets (Brain & TTS) as soon as client opens WS
    this._prewarmProfileUpstreams('')

    const sendClient = obj => {
      if (!session.closed && clientWs.readyState === WS_OPEN) {
        clientWs.sendJson(obj)
      }
    }

    const resolveLiveMemberOrAbort = () => {
      if (!session.memberId) return { ok: true, member: null }
      const live = typeof this.hub?.getActiveMember === 'function'
        ? this.hub.getActiveMember(session.memberId)
        : null
      const deviceStillValid = !session.deviceId
        || !this.hub?.trustedDevices
        || this.hub.trustedDevices.has(session.deviceId)
      if (!live || !deviceStillValid) {
        sendClient({ type: 'error', code: 'member_revoked', message: '该共享访问权限已暂停或失效', fatal: true })
        try { clientWs.close(4003, 'member_revoked') } catch { }
        cleanup()
        return { ok: false, member: null }
      }
      return { ok: true, member: live }
    }

    const isAiSpeakingNow = () => {
      if (session.isSpeaking || session.clientSpeaking) return true
      if (session.estimatedAudioEndAt > 0 && this.now() < session.estimatedAudioEndAt) return true
      return false
    }

    let unregisterMemberDisconnect = null
    const cleanup = () => {
      if (session.closed) return
      if (unregisterMemberDisconnect) {
        try { unregisterMemberDisconnect() } catch { }
        unregisterMemberDisconnect = null
      }
      if (session.plan?.mode === 'stt_only' && !session.sttDoneLogged) {
        session.sttDoneLogged = true
        const firstPartialMs = (session.sttFirstAudioAt > 0 && session.sttFirstPartialAt > 0)
          ? Math.max(0, session.sttFirstPartialAt - session.sttFirstAudioAt)
          : -1
        this.logger?.info?.(
          `[voice-stream] stt_only_close sid=${session.id} rxFrames=${session.sttRxFrames} partials=${session.sttPartials} firstPartialMs=${firstPartialMs}`,
        )
      }
      session.closed = true
      clearInterval(heartbeat)
      try { session.adapter?.close?.() } catch { }
      session.adapter = null
      this.sessions.delete(session)
    }

    const heartbeat = setInterval(() => {
      if (session.closed || clientWs.readyState !== WS_OPEN) {
        cleanup()
        return
      }
      if (!resolveLiveMemberOrAbort().ok) return
      if (this.now() - session.lastActivityAt > STREAM_IDLE_TIMEOUT_MS) {
        sendClient({ type: 'error', code: 'idle_timeout', message: '长时间未说话，实时连接已自动待命', fatal: true })
        clientWs.close(1000, 'idle_timeout')
        cleanup()
        return
      }
      clientWs.ping('pa')
      // Keep upstream Brain/TTS TLS keep-alive sockets warm across silent walk pauses (rate-limited per origin)
      this._prewarmProfileUpstreams(session.profileId)
    }, PING_INTERVAL_MS)
    heartbeat.unref?.()
    if (session.memberId && typeof this.hub?.registerMemberSseDisconnector === 'function') {
      unregisterMemberDisconnect = this.hub.registerMemberSseDisconnector(session.memberId, reason => {
        if (session.closed) return
        if (reason === 'device_revoked' && session.deviceId && this.hub?.trustedDevices?.has(session.deviceId)) {
          return
        }
        sendClient({ type: 'error', code: 'member_revoked', message: '该共享访问权限已暂停或失效', fatal: true })
        try { clientWs.close(4003, reason || 'member_revoked') } catch { }
        cleanup()
      })
    }

    const bumpOutputEpoch = (reason = 'barge_in') => {
      const wasSpeaking = isAiSpeakingNow()
      session.epoch += 1
      session.isSpeaking = false
      session.clientSpeaking = false
      session.isThinking = false
      session.estimatedAudioEndAt = 0
      session.bargeInAt = this.now()
      if (wasSpeaking) session.lastSpeakingEndedAt = this.now()
      if (session.plan?.mode === 'realtime' && session.adapter?.cancelActiveResponse) {
        session.adapter.cancelActiveResponse(reason, false)
      }
      sendClient({ type: 'clear_output', epoch: session.epoch, reason })
    }

    const streamTtsChunks = async (chunks, turnEpoch, spokenReply = '') => {
      const list = (Array.isArray(chunks) ? chunks : [])
        .map(c => String(c || '').trim())
        .filter(Boolean)
      const fullSpoken = String(spokenReply || list.join(' ')).trim()
      if (fullSpoken) session.lastSpokenReply = fullSpoken

      const profile = this.vault.getProfileById(session.profileId)
      const useCloudTts = Boolean(profile?.tts?.provider && profile.tts.provider !== 'native')

      if (list.length > 0 && useCloudTts && this.vault.state.prefs.autoPlayWalkReplies !== false) {
        session.isSpeaking = true
        // Pipeline up to 2 chunks ahead so Chunk 1 has 0ms gap behind Chunk 0 while still aborting cleanly on barge-in.
        // Attach `.catch()` on every lookahead promise so abandoned chunks on barge-in/disconnect NEVER cause UnhandledPromiseRejection.
        const inflight = new Map()
        const kickChunk = idx => {
          if (idx < list.length && !inflight.has(idx)) {
            inflight.set(
              idx,
              Promise.resolve(
                this.voiceCopilot.runTts({
                  text: list[idx],
                  profileId: session.profileId,
                }),
              ).catch(err => ({ ok: false, error: err?.message || 'tts_lookahead_failed' })),
            )
          }
        }
        kickChunk(0)
        kickChunk(1)
        let sentAnyAudio = false
        for (let i = 0; i < list.length; i += 1) {
          if (session.closed || session.epoch !== turnEpoch) return
          kickChunk(i)
          const ttsRes = await inflight.get(i)
          inflight.delete(i)
          if (session.closed || session.epoch !== turnEpoch) return
          kickChunk(i + 1)
          kickChunk(i + 2)
          if (ttsRes?.ok && ttsRes.audioBase64) {
            sentAnyAudio = true
            sendClient({
              type: 'audio_chunk',
              format: /wav/i.test(ttsRes.mimeType || '') ? 'wav' : 'mp3',
              mimeType: ttsRes.mimeType || 'audio/mpeg',
              audioBase64: ttsRes.audioBase64,
              chunkIndex: i,
              latencyMs: ttsRes.latencyMs || 0,
              epoch: turnEpoch,
            })
          }
        }
        if (!session.closed && session.epoch === turnEpoch) {
          session.isSpeaking = false
          // Keep barge-in armed while phone finishes playing buffered TTS audio
          // (cleared immediately once client reports `{ type: 'speaking_state', speaking: false }`).
          if (sentAnyAudio && !session.clientSpeaking) {
            const estMs = Math.min(25_000, Math.max(2_000, session.lastSpokenReply.length * 240))
            session.estimatedAudioEndAt = this.now() + estMs
          }
          sendClient({ type: 'audio_done', epoch: turnEpoch, ...(sentAnyAudio ? {} : { useNativeTts: true }) })
        }
      } else {
        sendClient({ type: 'audio_done', epoch: turnEpoch, useNativeTts: !useCloudTts })
      }
    }

    const runPipelineUtterance = async (spokenText, sttMs = 0) => {
      const clean = String(spokenText || '').trim()
      if (!clean || session.closed) return
      // Interrupt any previous reply stream cleanly
      session.epoch += 1
      const turnEpoch = session.epoch
      session.isSpeaking = false
      session.clientSpeaking = false
      session.estimatedAudioEndAt = 0
      session.isThinking = true
      sendClient({ type: 'clear_output', epoch: turnEpoch, reason: 'new_turn' })
      sendClient({ type: 'transcript_final', text: clean, sttMs, epoch: turnEpoch })
      sendClient({ type: 'turn_thinking', text: clean, epoch: turnEpoch })

      try {
        // 0ms Deterministic Triage Fast-Path when client coordinator is awaiting user's briefing choice
        if (session.triagePending) {
          const triageDecision = parseTriageDecision(clean, session.lang)
          session.triagePending = false
          if (triageDecision) {
            session.isThinking = false
            const triageTurn = {
              ok: true,
              fastPath: 'triage_decision',
              provider: 'voice_coordinator',
              model: 'deterministic-0ms',
              latencyMs: 0,
              userText: clean,
              spokenReply: '',
              spokenChunks: [],
              triageDecision,
              playbackControl: { kind: 'triage_decision', decision: triageDecision },
              action: { type: 'triage_decision', ...triageDecision },
              execution: { executed: true, dryRun: false, type: 'triage_decision' },
            }
            sendClient({ type: 'turn_result', turn: triageTurn, epoch: turnEpoch })
            sendClient({ type: 'audio_done', epoch: turnEpoch })
            return
          }
        }

        const memCheck = resolveLiveMemberOrAbort()
        if (!memCheck.ok) return
        const turnRes = await this.voiceCopilot.runBrainTurn({
          text: clean,
          voiceSessionId: session.voiceSessionId,
          activeHostId: session.activeHostId,
          activeSessionId: session.activeSessionId,
          focusedApproval: session.focusedApproval,
          profileId: session.profileId,
          lang: session.lang,
          ...(session.speechRate > 0 ? { speechRate: session.speechRate } : {}),
          dryRun: false,
          member: memCheck.member,
        })
        if (session.closed || session.epoch !== turnEpoch) return
        session.isThinking = false
        if (turnRes?.playbackControl?.kind === 'set_speed' && Number(turnRes.playbackControl.speechRate) > 0) {
          session.speechRate = Number(turnRes.playbackControl.speechRate)
        }

        if (turnRes?.nextFocusedApproval !== undefined) {
          session.focusedApproval = turnRes.nextFocusedApproval || null
        } else if (turnRes?.execution?.executed) {
          session.focusedApproval = null
        }
        if (turnRes?.focusedSession?.hostId) {
          session.activeHostId = String(turnRes.focusedSession.hostId)
          if (turnRes.focusedSession.agentId) {
            session.activeSessionId = String(turnRes.focusedSession.agentId)
          }
        }

        const reply = String(turnRes?.spokenReply || '').trim()
        const chunks = Array.isArray(turnRes?.spokenChunks) && turnRes.spokenChunks.length > 0
          ? turnRes.spokenChunks
          : (reply ? [reply] : [])
        session.lastSpokenReply = chunks.join(' ') || reply

        this.logger?.info?.(
          `[voice-stream] turn sid=${session.id} text=${JSON.stringify(clean.slice(0, 48))} fastPath=${turnRes?.fastPath || '-'} action=${turnRes?.action?.type || 'none'} exec=${turnRes?.execution?.executed ? 1 : 0} falseClaim=${turnRes?.execution?.falseClaimBlocked ? 1 : 0} promptGuarded=${turnRes?.execution?.promptGuarded || turnRes?.action?._promptGuarded ? 1 : 0} draft=${turnRes?.draftCard?.status || '-'} host=${turnRes?.execution?.hostId || turnRes?.action?.hostId || '-'} ms=${turnRes?.latencyMs ?? 0}`,
        )

        sendClient({ type: 'turn_result', turn: turnRes, epoch: turnEpoch })

        await streamTtsChunks(chunks, turnEpoch, reply)
      } catch (err) {
        if (!session.closed && session.epoch === turnEpoch) {
          session.isThinking = false
          session.isSpeaking = false
          sendClient({
            type: 'error',
            code: 'turn_error',
            message: err?.message || '语音大脑处理失败',
            fatal: false,
          })
        }
      }
    }

    const startUpstream = async startMsg => {
      const connectStartedAt = this.now()
      const myConnectSeq = (session.connectSeq || 0) + 1
      session.connectSeq = myConnectSeq
      const isCurrentConn = () => !session.closed && session.connectSeq === myConnectSeq

      await this.vault.init()
      if (!isCurrentConn()) return
      try { session.adapter?.close?.() } catch { }
      session.adapter = null

      session.voiceSessionId = String(startMsg?.voiceSessionId || session.voiceSessionId).slice(0, 64)
      session.profileId = String(startMsg?.profileId || '').slice(0, 80)
      session.activeHostId = String(startMsg?.activeHostId || '').slice(0, 80)
      session.activeSessionId = String(startMsg?.activeSessionId || '').slice(0, 80)
      session.focusedApproval = startMsg?.focusedApproval || null
      session.lang = normalizeVoiceLang(startMsg?.lang || session.lang)
      session.triagePending = Boolean(startMsg?.triagePending)
      if (Number(startMsg?.speechRate) > 0) {
        session.speechRate = Number(startMsg.speechRate)
      }
      this._prewarmProfileUpstreams(session.profileId)

      const memCheck = resolveLiveMemberOrAbort()
      if (!memCheck.ok) return
      const safeSttOverride = startMsg?.sttOverride && typeof startMsg.sttOverride === 'object'
        ? (session.memberId
          ? {
            ...(startMsg.sttOverride.provider ? { provider: String(startMsg.sttOverride.provider) } : {}),
            ...(startMsg.sttOverride.credId ? { credId: String(startMsg.sttOverride.credId) } : {}),
            ...(startMsg.sttOverride.model ? { model: String(startMsg.sttOverride.model) } : {}),
            ...(startMsg.sttOverride.resourceId ? { resourceId: String(startMsg.sttOverride.resourceId) } : {}),
            ...(startMsg.sttOverride.language ? { language: String(startMsg.sttOverride.language) } : {}),
          }
          : startMsg.sttOverride)
        : null
      let effectiveRequestedMode = String(startMsg?.mode || 'auto').trim().toLowerCase() || 'auto'
      if (
        session.memberId
        && effectiveRequestedMode === 'realtime'
        && String(this.vault?.state?.prefs?.voiceMode || 'pipeline').toLowerCase() !== 'realtime'
      ) {
        effectiveRequestedMode = 'pipeline'
      }
      const plan = resolveVoiceStreamPlan(this.vault, {
        requestedMode: effectiveRequestedMode,
        profileId: session.profileId,
        sttOverride: safeSttOverride,
        lang: session.lang,
      })
      if (!plan.supported) {
        sendClient({
          type: 'error',
          code: 'streaming_not_configured',
          message: plan.reason || '当前配置未启用流式实时语音',
          fatal: true,
        })
        return
      }

      session.plan = plan
      const ctx = buildDynamicVoiceContext(this.hub, {
        activeHostId: session.activeHostId,
        activeSessionId: session.activeSessionId,
        member: memCheck.member,
      })

      if (plan.mode === 'realtime') {
        const adapter = new RealtimeS2SAdapter({
          adapter: plan.adapter,
          cred: plan.cred,
          model: plan.model,
          voice: plan.voice,
          lang: session.lang,
          connectWs: this.connectWs,
          callbacks: {
            onSpeechStarted: () => {
              if (!isCurrentConn()) return
              session.lastActivityAt = this.now()
              sendClient({ type: 'speech_started', epoch: session.epoch })
            },
            onSpeechStopped: () => {
              if (!isCurrentConn()) return
              sendClient({ type: 'speech_stopped', epoch: session.epoch })
            },
            onPartial: text => {
              if (!isCurrentConn()) return
              session.lastActivityAt = this.now()
              sendClient({ type: 'transcript_partial', text, epoch: session.epoch })
            },
            onUserFinal: text => {
              if (!isCurrentConn()) return
              session.lastActivityAt = this.now()
              sendClient({ type: 'transcript_final', text, sttMs: 0, epoch: session.epoch })
            },
            onAssistantDelta: delta => {
              if (!isCurrentConn()) return
              session.isSpeaking = true
              sendClient({ type: 'assistant_delta', delta, epoch: session.epoch })
            },
            onAssistantDone: text => {
              if (!isCurrentConn()) return
              sendClient({ type: 'assistant_done', text, epoch: session.epoch })
            },
            onAudioDelta: audioBase64 => {
              if (!isCurrentConn()) return
              session.isSpeaking = true
              sendClient({
                type: 'audio_chunk',
                format: 'pcm16',
                sampleRate: 24000,
                audioBase64,
                epoch: session.epoch,
              })
            },
            onAudioDone: () => {
              if (!isCurrentConn()) return
              session.isSpeaking = false
              sendClient({ type: 'audio_done', epoch: session.epoch })
            },
            onClearOutput: reason => {
              if (!isCurrentConn()) return
              session.epoch += 1
              session.isSpeaking = false
              sendClient({ type: 'clear_output', epoch: session.epoch, reason })
            },
            onToolCall: async (name, args) => {
              if (!isCurrentConn()) return { ok: false, error: 'Stale connection' }
              const toolMemCheck = resolveLiveMemberOrAbort()
              if (!toolMemCheck.ok) return { ok: false, error: 'Member access revoked' }
              session.lastActivityAt = this.now()
              if (name === 'get_pocketagents_status') {
                const liveCtx = buildDynamicVoiceContext(this.hub, {
                  activeHostId: session.activeHostId,
                  activeSessionId: session.activeSessionId,
                  member: toolMemCheck.member,
                })
                return {
                  ok: true,
                  hosts: liveCtx.hosts.map(h => ({
                    hostId: h.hostId,
                    hostName: h.hostName,
                    online: h.online,
                    workspaces: (h.workspaces || []).slice(0, 8),
                    runningTasks: h.runningTasks,
                  })),
                  pendingApprovals: liveCtx.pendingApprovals.slice(0, 8),
                  tasks: liveCtx.tasks.slice(0, 10),
                  activeDraft: this.voiceCopilot.getActiveDraft(session.voiceSessionId, { member: toolMemCheck.member }),
                  activePin: this.voiceCopilot.getActivePinChallenge(session.voiceSessionId, { member: toolMemCheck.member }),
                }
              }
              if (name === 'execute_pocketagents_command') {
                const spokenCommand = String(args?.spokenCommand || '').trim()
                if (!spokenCommand) return { ok: false, error: 'Missing spokenCommand' }
                const turnRes = await this.voiceCopilot.runBrainTurn({
                  text: spokenCommand,
                  voiceSessionId: session.voiceSessionId,
                  activeHostId: session.activeHostId,
                  activeSessionId: session.activeSessionId,
                  focusedApproval: session.focusedApproval,
                  profileId: session.profileId,
                  lang: session.lang,
                  ...(session.speechRate > 0 ? { speechRate: session.speechRate } : {}),
                  dryRun: false,
                  member: toolMemCheck.member,
                })
                if (turnRes?.playbackControl?.kind === 'set_speed' && Number(turnRes.playbackControl.speechRate) > 0) {
                  session.speechRate = Number(turnRes.playbackControl.speechRate)
                }
                if (turnRes?.nextFocusedApproval !== undefined) {
                  session.focusedApproval = turnRes.nextFocusedApproval || null
                } else if (turnRes?.execution?.executed) {
                  session.focusedApproval = null
                }
                this.logger?.info?.(
                  `[voice-stream] realtime_tool sid=${session.id} text=${JSON.stringify(spokenCommand.slice(0, 48))} fastPath=${turnRes?.fastPath || '-'} action=${turnRes?.action?.type || 'none'} exec=${turnRes?.execution?.executed ? 1 : 0} falseClaim=${turnRes?.execution?.falseClaimBlocked ? 1 : 0} draft=${turnRes?.draftCard?.status || '-'} host=${turnRes?.execution?.hostId || turnRes?.action?.hostId || '-'}`,
                )
                sendClient({ type: 'turn_result', turn: turnRes, fromRealtimeTool: true, epoch: session.epoch })
                return {
                  ok: Boolean(turnRes?.ok),
                  spokenReply: turnRes?.spokenReply || '',
                  action: turnRes?.action || null,
                  execution: turnRes?.execution || null,
                  draftCard: turnRes?.draftCard || null,
                  pinChallenge: turnRes?.pinChallenge || null,
                }
              }
              return { ok: false, error: `Unknown tool: ${name}` }
            },
            onError: err => {
              if (!isCurrentConn()) return
              sendClient({ type: 'error', code: 'upstream_error', message: err?.message || '实时通道异常', fatal: false })
            },
            onClose: () => {
              if (isCurrentConn()) {
                sendClient({ type: 'error', code: 'upstream_closed', message: '云端实时语音通道已断开，轻点圆麦重连', fatal: true })
              }
            },
          },
        })
        await adapter.connect()
        if (!isCurrentConn()) {
          adapter.close()
          return
        }
        session.adapter = adapter
      } else {
        let speechStartedAt = 0
        const asrCallbacks = {
          onSpeechStarted: () => {
            if (!isCurrentConn()) return
            session.lastActivityAt = this.now()
            speechStartedAt = this.now()
            sendClient({ type: 'speech_started', epoch: session.epoch })
          },
          onSpeechStopped: () => {
            if (!isCurrentConn()) return
            sendClient({ type: 'speech_stopped', epoch: session.epoch })
          },
          onPartial: text => {
            if (!isCurrentConn()) return
            session.lastActivityAt = this.now()
            if (plan.mode === 'stt_only') {
              session.sttPartials += 1
              if (!session.sttFirstPartialAt) session.sttFirstPartialAt = this.now()
              sendClient({ type: 'transcript_partial', text, epoch: session.epoch })
              return
            }
            const speakingNow = isAiSpeakingNow()
            if (speakingNow || session.isThinking) {
              const verdict = evaluateStreamingBargeIn(text, session.lastSpokenReply, {
                isFinal: false,
                hasPendingApproval: Boolean(session.focusedApproval),
              })
              if (verdict.isEcho) {
                return
              }
              if (verdict.interrupt && (speakingNow || verdict.stopOnly)) {
                this.logger?.info?.(
                  `[voice-stream] barge_in sid=${session.id} reason=${verdict.reason} speaking=${speakingNow ? 1 : 0} text=${JSON.stringify(verdict.cleaned.slice(0, 30))}`,
                )
                bumpOutputEpoch('speech_barge_in')
              }
            }
            sendClient({ type: 'transcript_partial', text, epoch: session.epoch })
          },
          onFinal: text => {
            if (!isCurrentConn()) return
            session.lastActivityAt = this.now()
            const sttMs = speechStartedAt > 0 ? Math.max(0, this.now() - speechStartedAt) : 0
            speechStartedAt = 0
            if (plan.mode === 'stt_only') {
              sendClient({ type: 'transcript_final', text: String(text || '').trim(), sttMs, epoch: session.epoch })
              return
            }
            const speakingOrTail = isAiSpeakingNow()
              || (session.lastSpeakingEndedAt > 0 && this.now() - session.lastSpeakingEndedAt < 1500)
            const recentlyBargedIn = session.bargeInAt > 0 && this.now() - session.bargeInAt < 2500
            if (speakingOrTail || recentlyBargedIn) {
              const verdict = evaluateStreamingBargeIn(text, session.lastSpokenReply, {
                isFinal: true,
                hasPendingApproval: Boolean(session.focusedApproval),
              })
              if (verdict.isEcho && speakingOrTail) {
                this.logger?.info?.(
                  `[voice-stream] drop_echo_final sid=${session.id} text=${JSON.stringify(verdict.cleaned.slice(0, 40))}`,
                )
                return
              }
              if (verdict.stopOnly) {
                this.logger?.info?.(
                  `[voice-stream] voice_stop_only sid=${session.id} text=${JSON.stringify(verdict.cleaned.slice(0, 30))}`,
                )
                bumpOutputEpoch('voice_stop_only')
                sendClient({ type: 'transcript_final', text: verdict.cleaned, sttMs, epoch: session.epoch })
                sendClient({
                  type: 'turn_result',
                  turn: {
                    ok: true,
                    userText: verdict.cleaned,
                    spokenReply: '',
                    playbackControl: { kind: 'barge_in_stop' },
                    latencyMs: 0,
                  },
                  epoch: session.epoch,
                })
                sendClient({ type: 'audio_done', epoch: session.epoch })
                return
              }
            }
            session.activeTurnPromise = session.activeTurnPromise
              .catch(() => { })
              .then(() => runPipelineUtterance(text, sttMs))
          },
          onFinished: fullText => {
            if (!isCurrentConn()) return
            if (plan.mode === 'stt_only') {
              const cleanFinal = String(fullText || '').trim()
              session.sttDoneLogged = true
              const firstPartialMs = (session.sttFirstAudioAt > 0 && session.sttFirstPartialAt > 0)
                ? Math.max(0, session.sttFirstPartialAt - session.sttFirstAudioAt)
                : -1
              this.logger?.info?.(
                `[voice-stream] stt_only_done sid=${session.id} rxFrames=${session.sttRxFrames} partials=${session.sttPartials} firstPartialMs=${firstPartialMs} finalLen=${cleanFinal.length}`,
              )
              sendClient({ type: 'stt_done', text: cleanFinal, epoch: session.epoch })
            }
          },
          onError: err => {
            if (!isCurrentConn()) return
            const errMsg = String(err?.message || '流式听写异常')
            const isSessionDead = /session has ended|timed out waiting for the next audio|connection closed/i.test(errMsg)
            sendClient({ type: 'error', code: 'upstream_asr_error', message: errMsg, fatal: isSessionDead })
            if (isSessionDead) {
              try { session.adapter?.close?.() } catch { }
            }
          },
          onClose: () => {
            if (isCurrentConn()) {
              sendClient({ type: 'error', code: 'upstream_closed', message: '实时听写连接已关闭', fatal: true })
            }
          },
        }

        session.sttRxFrames = 0
        session.sttPartials = 0
        session.sttFirstAudioAt = 0
        session.sttFirstPartialAt = 0
        session.sttDoneLogged = false

        let adapter = null
        if (plan.adapter === 'volcengine_sauc') {
          adapter = new VolcengineSaucAdapter({
            cred: plan.cred,
            model: plan.model,
            hotwords: ctx.hotwords,
            cumulativeFull: plan.mode === 'stt_only',
            connectWs: this.connectWs,
            callbacks: asrCallbacks,
          })
        } else if (plan.adapter === 'qwen_asr_realtime') {
          adapter = new QwenAsrRealtimeAdapter({
            cred: plan.cred,
            model: plan.model,
            language: plan.language,
            connectWs: this.connectWs,
            callbacks: asrCallbacks,
          })
        } else if (plan.adapter === 'deepgram') {
          adapter = new DeepgramStreamingAdapter({
            cred: plan.cred,
            model: plan.model,
            language: plan.language,
            connectWs: this.connectWs,
            callbacks: asrCallbacks,
          })
        } else if (plan.adapter === 'openai_realtime_stt') {
          adapter = new OpenAiRealtimeTranscriptionAdapter({
            cred: plan.cred,
            model: plan.model,
            language: plan.language,
            connectWs: this.connectWs,
            callbacks: asrCallbacks,
          })
        }

        await adapter.connect()
        if (!isCurrentConn()) {
          adapter.close()
          return
        }
        session.adapter = adapter
      }

      const connectMs = Math.max(0, this.now() - connectStartedAt)
      const isCumulative = Boolean(plan.mode === 'stt_only' && plan.adapter === 'volcengine_sauc')
      this.logger?.info?.(
        `[voice-stream] ready sid=${session.id} mode=${plan.mode} adapter=${plan.adapter} model=${plan.model} cumulative=${isCumulative ? 1 : 0} connectMs=${connectMs}`,
      )
      sendClient({
        type: 'ready',
        mode: plan.mode,
        adapter: plan.adapter,
        providerLabel: plan.providerLabel,
        model: plan.model,
        voice: plan.voice || '',
        cumulative: isCumulative,
        sampleRateIn: 16000,
        sampleRateOut: 24000,
        connectMs,
        epoch: session.epoch,
      })
    }

    clientWs.on('message', (data, isBinary) => {
      session.lastActivityAt = this.now()
      if (!resolveLiveMemberOrAbort().ok) return
      if (isBinary) {
        if (session.plan?.mode === 'stt_only') {
          session.sttRxFrames += 1
          if (!session.sttFirstAudioAt) session.sttFirstAudioAt = this.now()
        }
        if (session.adapter?.pushPcm16) {
          session.adapter.pushPcm16(data)
        }
        return
      }
      let msg
      try { msg = JSON.parse(String(data || '')) } catch { return }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'ping') {
        sendClient({ type: 'pong', ts: this.now() })
        this._prewarmProfileUpstreams(session.profileId)
        return
      }
      if (msg.type === 'start') {
        const targetSeq = (session.connectSeq || 0) + 1
        void startUpstream(msg).catch(err => {
          if (session.closed || session.connectSeq !== targetSeq) return
          this.logger?.warn?.(`[voice-stream] start failed sid=${session.id} err=${err?.message || err}`)
          sendClient({
            type: 'error',
            code: 'upstream_connect_failed',
            message: err?.message || '无法连接云端实时语音通道',
            fatal: true,
          })
        })
        return
      }
      if (msg.type === 'audio' && msg.pcmBase64 && session.adapter?.pushPcm16) {
        try {
          if (session.plan?.mode === 'stt_only') {
            session.sttRxFrames += 1
            if (!session.sttFirstAudioAt) session.sttFirstAudioAt = this.now()
          }
          session.adapter.pushPcm16(Buffer.from(String(msg.pcmBase64), 'base64'))
        } catch { }
        return
      }
      if (msg.type === 'speaking_state') {
        const speaking = Boolean(msg.speaking)
        const wasSpeaking = session.clientSpeaking
        session.clientSpeaking = speaking
        session.estimatedAudioEndAt = 0
        if (!speaking && wasSpeaking) {
          session.lastSpeakingEndedAt = this.now()
        }
        return
      }
      if (msg.type === 'barge_in') {
        if (msg.auto === true && typeof msg.epoch === 'number' && msg.epoch < session.epoch && !isAiSpeakingNow() && !session.isThinking) {
          return
        }
        bumpOutputEpoch('client_barge_in')
        return
      }
      if (msg.type === 'context') {
        if (msg.activeHostId !== undefined) session.activeHostId = String(msg.activeHostId || '').slice(0, 80)
        if (msg.activeSessionId !== undefined) session.activeSessionId = String(msg.activeSessionId || '').slice(0, 80)
        if (msg.focusedApproval !== undefined) session.focusedApproval = msg.focusedApproval || null
        if (msg.lang !== undefined) session.lang = normalizeVoiceLang(msg.lang)
        if (msg.triagePending !== undefined) session.triagePending = Boolean(msg.triagePending)
        if (Number(msg.speechRate) > 0) session.speechRate = Number(msg.speechRate)
        return
      }
      if (msg.type === 'speak_chunks' && (Array.isArray(msg.chunks) || msg.spokenReply)) {
        if (!resolveLiveMemberOrAbort().ok) return
        const chunks = Array.isArray(msg.chunks) && msg.chunks.length > 0
          ? msg.chunks
          : (msg.spokenReply ? [String(msg.spokenReply)] : [])
        if (chunks.length > 0) {
          session.activeTurnPromise = session.activeTurnPromise
            .catch(() => { })
            .then(async () => {
              if (session.closed) return
              session.epoch += 1
              const speakEpoch = session.epoch
              session.isSpeaking = false
              session.clientSpeaking = false
              session.estimatedAudioEndAt = 0
              sendClient({ type: 'clear_output', epoch: speakEpoch, reason: 'new_turn' })
              await streamTtsChunks(chunks, speakEpoch, String(msg.spokenReply || chunks.join(' ')))
            })
        }
        return
      }
      if (msg.type === 'text_turn' && msg.text) {
        if (session.plan?.mode === 'realtime' && session.adapter?.sendUserText) {
          session.adapter.sendUserText(msg.text)
        } else {
          session.activeTurnPromise = session.activeTurnPromise
            .catch(() => { })
            .then(() => runPipelineUtterance(msg.text, 0))
        }
        return
      }
      if (msg.type === 'finish') {
        try { session.adapter?.finish?.() } catch { }
        return
      }
      if (msg.type === 'stop') {
        try { session.adapter?.finish?.() } catch { }
        cleanup()
        clientWs.close(1000, 'client_stop')
      }
    })

    clientWs.on('close', cleanup)
    clientWs.on('error', cleanup)
  }
}
