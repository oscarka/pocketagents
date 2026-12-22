import { randomUUID } from 'node:crypto'
import { MAX_TTS_AUDIO_BYTES, encodePcm16ToWav, resamplePcm16Mono } from './audio-and-pin.js'
import { assertSafeVoiceTargetUrl } from '../voice-vault.js'
import { buildVolcHeaders, fetchWithTimeout, formatFetchError } from './provider-helpers.js'

function extractWavPcm16(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return null
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null
  let offset = 12
  let hasFmt = false
  let audioFormat = 0
  let bitsPerSample = 0
  let sampleRate = 24000
  let numChannels = 1
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4)
    const chunkSize = buf.readUInt32LE(offset + 4)
    const dataStart = offset + 8
    if (chunkId === 'fmt ' && dataStart + 16 <= buf.length) {
      hasFmt = true
      audioFormat = buf.readUInt16LE(dataStart)
      numChannels = Math.max(1, buf.readUInt16LE(dataStart + 2))
      sampleRate = Math.max(8000, buf.readUInt32LE(dataStart + 4))
      bitsPerSample = buf.readUInt16LE(dataStart + 14)
    } else if (chunkId === 'data') {
      if (!hasFmt || audioFormat !== 1 || bitsPerSample !== 16) return null
      const end = Math.min(buf.length, dataStart + chunkSize)
      let pcm = buf.subarray(dataStart, end)
      if (numChannels > 1) {
        const frames = Math.floor(pcm.length / (2 * numChannels))
        const mono = Buffer.allocUnsafe(frames * 2)
        for (let i = 0; i < frames; i += 1) {
          mono.writeInt16LE(pcm.readInt16LE(i * 2 * numChannels), i * 2)
        }
        pcm = mono
      }
      return { pcm, sampleRate }
    }
    offset = dataStart + chunkSize + (chunkSize % 2)
  }
  return null
}

export function resolveDashScopeMultimodalUrl(rawBaseUrl = '') {
  const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '')
  if (clean && /\/multimodal-generation\/generation$/i.test(clean)) return clean
  if (clean && /dashscope-intl\.aliyuncs\.com/i.test(clean)) {
    return 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
  }
  if (clean && /dashscope-us\.aliyuncs\.com/i.test(clean)) {
    return 'https://dashscope-us.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
  }
  if (clean && !/^https?:\/\/dashscope\.aliyuncs\.com(?:\/|$)/i.test(clean)) {
    try {
      const u = new URL(clean)
      return `${u.origin}/api/v1/services/aigc/multimodal-generation/generation`
    } catch { }
  }
  return 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
}

const resolveDashScopeTtsUrl = resolveDashScopeMultimodalUrl

const DASHSCOPE_AUDIO_HOST_RE = /(?:^|\.)(?:oss-[a-z0-9-]+\.aliyuncs\.com|dashscope[a-z0-9-]*\.aliyuncs\.com)$/i

export function validateAndUpgradeDashScopeAudioUrl(rawUrl = '') {
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    return { ok: false, error: '安全策略拦截：阿里云百炼返回了非法音频地址' }
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!host || !DASHSCOPE_AUDIO_HOST_RE.test(host)) {
    return { ok: false, error: '安全策略拦截：阿里云百炼音频下载地址不在官方 OSS 白名单域名内' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: '安全策略拦截：阿里云百炼音频下载地址协议不支持' }
  }
  // DashScope qwen3-tts-flash returns temporary OSS URLs with http://; upgrade to https:// safely
  // (OSS query signatures cover canonical resource + expiry, not the transport scheme).
  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:'
    if (parsed.port === '80') parsed.port = ''
  }
  return { ok: true, url: parsed.toString() }
}

export function splitDashScopeTtsText(text = '', maxChars = 540, maxSegments = 12) {
  const clean = String(text || '').trim()
  if (!clean) return []
  const safeMaxChars = Math.max(16, Number(maxChars) || 540)
  const safeMaxSegments = Math.max(1, Number(maxSegments) || 12)
  if (clean.length <= safeMaxChars) return [clean]
  const chunks = []
  let rest = clean
  while (rest.length > safeMaxChars && chunks.length < safeMaxSegments) {
    const windowStr = rest.slice(0, safeMaxChars)
    let cut = -1
    for (const sep of ['\n', '。', '！', '？', '；', '. ', '! ', '? ', '，', ', ', ' ']) {
      const idx = windowStr.lastIndexOf(sep)
      if (idx >= Math.floor(safeMaxChars * 0.45)) {
        cut = idx + sep.length
        break
      }
    }
    if (cut <= 0) cut = safeMaxChars
    // Never bisect a UTF-16 surrogate pair (e.g., emoji at boundary)
    if (cut > 1 && cut < rest.length) {
      const code = rest.charCodeAt(cut - 1)
      if (code >= 0xD800 && code <= 0xDBFF) cut -= 1
    }
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest && chunks.length < safeMaxSegments) {
    let tail = rest
    if (tail.length > safeMaxChars) {
      let cut = safeMaxChars
      const code = tail.charCodeAt(cut - 1)
      if (code >= 0xD800 && code <= 0xDBFF) cut -= 1
      tail = tail.slice(0, cut).trim()
    }
    if (tail) chunks.push(tail)
  }
  return chunks.filter(Boolean)
}

function normalizeDashScopeTtsVoice(rawVoice = '') {
  const v = String(rawVoice || '').trim()
  // Tina is Qwen-Omni Realtime only; qwen3-tts-flash rejects Tina / system-default / alloy with HTTP 400
  if (!v || /^tina$/i.test(v) || /^system-default$/i.test(v) || /^alloy$/i.test(v)) {
    return 'Cherry'
  }
  return v
}

const TTS_CACHE_MAX_TEXT_CHARS = 48
const TTS_CACHE_MAX_BYTES = 160 * 1024
const TTS_CACHE_MAX_ENTRIES = 64
const TTS_CACHE_TTL_MS = 30 * 60_000

async function synthesizeCloudTts({
  t0,
  cleanText,
  wantPcm16,
  targetSampleRate,
  stageCfg,
  provider,
  cred,
  voice,
  effectiveSpeed,
}) {
    if (provider === 'volcengine_tts' || provider === 'volcengine_voice') {
      const catalogTtsEntry = Array.isArray(cred.models) ? cred.models.find(m => m && m.kind === 'tts' && m.model) || null : null
      const resourceId = String(stageCfg.model || catalogTtsEntry?.model || (provider === 'volcengine_voice' ? 'doubao-seed-tts-3.0' : (cred.resourceId || cred.defaultModel || 'seed-tts-2.0'))).trim() || 'seed-tts-2.0'
      const isSeedTts3 =
        /3\.0/i.test(resourceId)
        || (provider === 'volcengine_tts' && /voice\.cn-beijing\.volces\.com|\/text-to-speech/i.test(cred.baseUrl || ''))

      if (isSeedTts3) {
        if (!cred.apiKey) {
          return {
            ok: false,
            provider,
            model: resourceId,
            credId: cred.id,
            latencyMs: this.now() - t0,
            error: '火山「语音合成 3.0」仅支持 API Key（X-Api-Key）鉴权，请填新版控制台的 API Key',
          }
        }
        const modelId3 = /^seed-tts-3\.0$/i.test(resourceId) ? 'doubao-seed-tts-3.0' : (resourceId || 'doubao-seed-tts-3.0')
        const speaker3 = String(voice || stageCfg.voice || catalogTtsEntry?.voice || cred.defaultVoice || 'multi_female_tuanzi_v3_uranus_bigtts').trim() || 'multi_female_tuanzi_v3_uranus_bigtts'
        const rawBase3 = String(cred.baseUrl || '').trim().replace(/\/+$/, '')
        let url3 = ''
        if (rawBase3 && /\/streaming$/i.test(rawBase3)) {
          url3 = rawBase3.replace(/\{voice_id\}/gi, encodeURIComponent(speaker3))
        } else if (rawBase3 && /\/text-to-speech$/i.test(rawBase3)) {
          url3 = `${rawBase3}/${encodeURIComponent(speaker3)}/streaming`
        } else if (rawBase3 && !/openspeech\.bytedance\.com/i.test(rawBase3)) {
          url3 = `${rawBase3}/api/v3/text-to-speech/${encodeURIComponent(speaker3)}/streaming`
        } else {
          url3 = `https://voice.cn-beijing.volces.com/api/v3/text-to-speech/${encodeURIComponent(speaker3)}/streaming`
        }
        const volc3Rate = wantPcm16
          ? (targetSampleRate <= 8000 ? 8000 : targetSampleRate <= 16000 ? 16000 : 24000)
          : 24000
        const serverSpeed3 = Math.max(0.5, Math.min(2.0, Math.round(effectiveSpeed * 100) / 100))
        const reqBody3 = {
          text: cleanText,
          model_id: modelId3,
          enable_subtitle: false,
          output_format: {
            format: wantPcm16 ? 'pcm' : 'mp3',
            sample_rate: volc3Rate,
          },
          ...(serverSpeed3 !== 1.0 ? { voice_settings: { speed: serverSpeed3 } } : {}),
        }
        let lastSeedTts3Err = null
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) {
            await new Promise(resolve => setTimeout(resolve, 350))
          }
          let resp3
          try {
            resp3 = await fetchWithTimeout(this.fetch, url3, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Api-Key': cred.apiKey,
                'X-Request-Id': randomUUID(),
              },
              body: JSON.stringify(reqBody3),
            })
          } catch (err) {
            lastSeedTts3Err = {
              ok: false,
              provider,
              model: modelId3,
              voice: speaker3,
              credId: cred.id,
              latencyMs: this.now() - t0,
              error: this._explainVoiceError(formatFetchError(err), 'volcengine_tts_v3'),
            }
            continue
          }
          const latencyMs = this.now() - t0
          const contentType = String(resp3.headers?.get?.('content-type') || '').toLowerCase()
          if (!resp3.ok) {
            const errText = await resp3.text().catch(() => '')
            let cleanErr = ''
            try {
              const parsed = JSON.parse(errText)
              const pMsg = parsed?.error?.message || parsed?.header?.message || parsed?.message || ''
              const pCode = parsed?.error?.code || parsed?.header?.code || parsed?.code || ''
              if (pMsg) cleanErr = pCode ? `${pMsg} (${pCode})` : String(pMsg)
            } catch {
              // non-json error body
            }
            const rawErr = cleanErr || errText.slice(0, 180) || `Volcengine Seed-TTS 3.0 HTTP ${resp3.status}`
            lastSeedTts3Err = {
              ok: false,
              provider,
              model: modelId3,
              voice: speaker3,
              credId: cred.id,
              latencyMs,
              error: this._explainVoiceError(rawErr, 'volcengine_tts_v3'),
            }
            // Retry once on transient rate limit / upstream 5xx errors
            if (attempt === 0 && (resp3.status === 429 || resp3.status >= 500)) {
              continue
            }
            return lastSeedTts3Err
          }
          if (contentType.startsWith('audio/')) {
            let rawAudioBuf
            try {
              rawAudioBuf = Buffer.from(await resp3.arrayBuffer())
            } catch (readErr) {
              lastSeedTts3Err = {
                ok: false,
                provider,
                model: modelId3,
                voice: speaker3,
                credId: cred.id,
                latencyMs,
                error: this._explainVoiceError(formatFetchError(readErr), 'volcengine_tts_v3'),
              }
              continue
            }
            if (rawAudioBuf.length > 0) {
              const audioBuf = wantPcm16
                ? resamplePcm16Mono(rawAudioBuf, volc3Rate, targetSampleRate)
                : rawAudioBuf
              return {
                ok: true,
                provider,
                model: modelId3,
                voice: speaker3,
                credId: cred.id,
                mimeType: wantPcm16
                  ? `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`
                  : (contentType.split(';')[0] || 'audio/mpeg'),
                ...(wantPcm16 ? { sampleRate: targetSampleRate, pcmBuffer: audioBuf } : {}),
                audioBase64: audioBuf.toString('base64'),
                byteLength: audioBuf.length,
                appliedSpeed: serverSpeed3,
                latencyMs,
              }
            }
            lastSeedTts3Err = {
              ok: false,
              provider,
              model: modelId3,
              voice: speaker3,
              credId: cred.id,
              latencyMs,
              error: '火山语音合成 3.0 返回空音频流',
            }
            continue
          }
          let rawBody3 = ''
          try {
            rawBody3 = await resp3.text()
          } catch (readErr) {
            lastSeedTts3Err = {
              ok: false,
              provider,
              model: modelId3,
              voice: speaker3,
              credId: cred.id,
              latencyMs,
              error: this._explainVoiceError(formatFetchError(readErr), 'volcengine_tts_v3'),
            }
            continue
          }
          const audioParts3 = []
          let apiError3 = ''
          for (const line of rawBody3.split(/\r?\n/)) {
            const trimmed = line.trim()
            if (!trimmed) continue
            try {
              const obj = JSON.parse(trimmed)
              if (obj.event === 'error') {
                const eMsg = obj?.error?.message || obj?.message || 'Seed-TTS 3.0 error'
                const eCode = obj?.error?.code || obj?.code || ''
                apiError3 = eCode ? `${eMsg} (${eCode})` : String(eMsg)
              }
              if (obj.event === 'audio' && typeof obj.audio === 'string' && obj.audio.length > 0) {
                audioParts3.push(Buffer.from(obj.audio, 'base64'))
              } else if (typeof obj.data === 'string' && obj.data.length > 0) {
                audioParts3.push(Buffer.from(obj.data, 'base64'))
              }
            } catch {
              // ignore non-json fragment
            }
          }
          if (audioParts3.length === 0) {
            const rawErr = apiError3 || '火山语音合成 3.0 未返回音频数据'
            lastSeedTts3Err = {
              ok: false,
              provider,
              model: modelId3,
              voice: speaker3,
              credId: cred.id,
              latencyMs,
              error: apiError3
                ? this._explainVoiceError(rawErr, 'volcengine_tts_v3')
                : '火山语音合成 3.0 未返回音频数据（请检查音色 ID 与账号开通状态）',
            }
            continue
          }
          const rawMerged3 = Buffer.concat(audioParts3)
          const merged3 = wantPcm16
            ? resamplePcm16Mono(rawMerged3, volc3Rate, targetSampleRate)
            : rawMerged3
          return {
            ok: true,
            provider,
            model: modelId3,
            voice: speaker3,
            credId: cred.id,
            mimeType: wantPcm16
              ? `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`
              : 'audio/mpeg',
            ...(wantPcm16 ? { sampleRate: targetSampleRate, pcmBuffer: merged3 } : {}),
            audioBase64: merged3.toString('base64'),
            byteLength: merged3.length,
            appliedSpeed: serverSpeed3,
            latencyMs,
          }
        }
        return lastSeedTts3Err || {
          ok: false,
          provider,
          model: modelId3,
          voice: speaker3,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: '火山语音合成 3.0 暂时不可用',
        }
      }

      const rawTts2Base = String(cred.baseUrl || '').trim()
      const url = (rawTts2Base && !/\/auc\/|\/sauc\/|text-to-speech/i.test(rawTts2Base))
        ? rawTts2Base
        : 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'
      const speaker = voice || stageCfg.voice || catalogTtsEntry?.voice || cred.defaultVoice || 'zh_female_vv_uranus_bigtts'
      const headers = buildVolcHeaders(cred, resourceId, 'volcengine_tts')
      // Volcengine V3 unidirectional audio_params.speech_rate: [-50, 100] maps linearly to [0.5x, 2.0x]
      const serverSpeed2 = Math.max(0.5, Math.min(2.0, Math.round(effectiveSpeed * 100) / 100))
      const speechRate = Math.max(-50, Math.min(100, Math.round((serverSpeed2 - 1) * 100)))
      const volcRate = wantPcm16 ? (targetSampleRate <= 8000 ? 8000 : targetSampleRate <= 16000 ? 16000 : 24000) : 24000
      const reqBody = {
        user: { uid: 'pocketagents-walk' },
        req_params: {
          text: cleanText,
          speaker,
          audio_params: {
            format: wantPcm16 ? 'pcm' : 'mp3',
            sample_rate: volcRate,
            ...(speechRate !== 0 ? { speech_rate: speechRate } : {}),
          },
        },
      }
      let resp
      try {
        resp = await fetchWithTimeout(this.fetch, url, {
          method: 'POST',
          headers,
          body: JSON.stringify(reqBody),
        })
      } catch (err) {
        return {
          ok: false,
          provider,
          model: resourceId,
          voice: speaker,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: this._explainVoiceError(formatFetchError(err), provider),
        }
      }
      const latencyMs = this.now() - t0
      const contentType = String(resp.headers?.get?.('content-type') || '').toLowerCase()
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '')
        let cleanErr = ''
        try {
          const parsed = JSON.parse(errText)
          const pMsg = parsed?.header?.message || parsed?.message || parsed?.error || ''
          const pCode = parsed?.header?.code || parsed?.code || ''
          if (pMsg) cleanErr = pCode ? `${pMsg} (${pCode})` : String(pMsg)
        } catch {
          // non-json error body
        }
        const rawErr = cleanErr || errText.slice(0, 180) || `Volcengine TTS HTTP ${resp.status}`
        return {
          ok: false,
          provider,
          model: resourceId,
          voice: speaker,
          credId: cred.id,
          latencyMs,
          error: this._explainVoiceError(rawErr, provider),
        }
      }
      if (contentType.startsWith('audio/')) {
        let rawBuf
        try {
          rawBuf = Buffer.from(await resp.arrayBuffer())
        } catch (readErr) {
          return {
            ok: false,
            provider,
            model: resourceId,
            voice: speaker,
            credId: cred.id,
            latencyMs,
            error: this._explainVoiceError(formatFetchError(readErr), provider),
          }
        }
        const audioBuf = wantPcm16 ? resamplePcm16Mono(rawBuf, volcRate, targetSampleRate) : rawBuf
        return {
          ok: true,
          provider,
          model: resourceId,
          voice: speaker,
          credId: cred.id,
          mimeType: wantPcm16
            ? `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`
            : contentType.split(';')[0] || 'audio/mpeg',
          ...(wantPcm16 ? { sampleRate: targetSampleRate, pcmBuffer: audioBuf } : {}),
          audioBase64: audioBuf.toString('base64'),
          byteLength: audioBuf.length,
          appliedSpeed: serverSpeed2,
          latencyMs,
        }
      }
      let rawBody = ''
      try {
        rawBody = await resp.text()
      } catch (readErr) {
        return {
          ok: false,
          provider,
          model: resourceId,
          voice: speaker,
          credId: cred.id,
          latencyMs,
          error: this._explainVoiceError(formatFetchError(readErr), provider),
        }
      }
      const audioParts = []
      let apiError = ''
      for (const line of rawBody.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const obj = JSON.parse(trimmed)
          if (obj.code && obj.code !== 0 && obj.code !== 20000000) {
            apiError = obj.message || `Volcengine TTS code ${obj.code}`
          }
          if (typeof obj.data === 'string' && obj.data.length > 0) {
            audioParts.push(Buffer.from(obj.data, 'base64'))
          }
        } catch {
          // ignore non-json fragment
        }
      }
      if (audioParts.length === 0) {
        const rawErr = apiError || '火山 TTS 未返回音频数据'
        return {
          ok: false,
          provider,
          model: resourceId,
          voice: speaker,
          credId: cred.id,
          latencyMs,
          error: apiError
            ? this._explainVoiceError(rawErr, provider)
            : '火山 TTS 未返回音频数据（请检查该账号是否已开通 Seed-TTS 2.0 权限，或播报先改用手机自带免费）',
        }
      }
      const rawMerged = Buffer.concat(audioParts)
      const merged = wantPcm16 ? resamplePcm16Mono(rawMerged, volcRate, targetSampleRate) : rawMerged
      return {
        ok: true,
        provider,
        model: resourceId,
        voice: speaker,
        credId: cred.id,
        mimeType: wantPcm16
          ? `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`
          : 'audio/mpeg',
        ...(wantPcm16 ? { sampleRate: targetSampleRate, pcmBuffer: merged } : {}),
        audioBase64: merged.toString('base64'),
        byteLength: merged.length,
        appliedSpeed: serverSpeed2,
        latencyMs,
      }
    }

    if (provider === 'gemini') {
      const model = stageCfg.model || cred.defaultModel || 'gemini-2.5-flash-preview-tts'
      const voiceName = voice || stageCfg.voice || cred.defaultVoice || 'Kore'
      const base = cred.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent`
      const payload = {
        contents: [{ role: 'user', parts: [{ text: cleanText }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      }
      let resp
      try {
        resp = await fetchWithTimeout(this.fetch, url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cred.apiKey,
          },
          body: JSON.stringify(payload),
        })
      } catch (err) {
        return {
          ok: false,
          provider,
          model,
          voice: voiceName,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: this._explainVoiceError(formatFetchError(err), provider),
        }
      }
      const latencyMs = this.now() - t0
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          model,
          voice: voiceName,
          credId: cred.id,
          latencyMs,
          error: data?.error?.message || `Gemini TTS HTTP ${resp.status}`,
        }
      }
      const parts = data?.candidates?.[0]?.content?.parts || []
      const audioPart = parts.find(p => p?.inlineData?.data)
      if (!audioPart) {
        return { ok: false, provider, model, voice: voiceName, credId: cred.id, latencyMs, error: 'Gemini TTS 未返回音频数据' }
      }
      const rawMime = String(audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000')
      const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64')
      const isPcm = /pcm|l16/i.test(rawMime)
      const rateMatch = /rate=(\d+)/i.exec(rawMime)
      const sourceRate = rateMatch ? Number(rateMatch[1]) : 24000
      if (wantPcm16 && isPcm) {
        const resampled = resamplePcm16Mono(rawBuf, sourceRate, targetSampleRate)
        return {
          ok: true,
          provider,
          model,
          voice: voiceName,
          credId: cred.id,
          mimeType: `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`,
          sampleRate: targetSampleRate,
          pcmBuffer: resampled,
          audioBase64: resampled.toString('base64'),
          byteLength: resampled.length,
          appliedSpeed: 1.0,
          latencyMs,
        }
      }
      const finalBuf = isPcm ? encodePcm16ToWav(rawBuf, sourceRate, 1) : rawBuf
      const finalMime = isPcm ? 'audio/wav' : rawMime.split(';')[0]
      return {
        ok: true,
        provider,
        model,
        voice: voiceName,
        credId: cred.id,
        mimeType: finalMime,
        audioBase64: finalBuf.toString('base64'),
        byteLength: finalBuf.length,
        appliedSpeed: 1.0,
        latencyMs,
      }
    }

    if (provider === 'openai_compat') {
      const model = stageCfg.model || cred.defaultModel || 'gpt-4o-mini-tts'
      const chosenVoice = voice || stageCfg.voice || cred.defaultVoice || 'alloy'
      const base = cred.baseUrl || 'https://api.openai.com/v1'
      const url = `${base}/audio/speech`
      // Cap upstream OpenAI-compatible speed at 2.0 so third-party proxies never 400 on 3x;
      // client applies residual pitch-preserved multiplier via appliedSpeed.
      const serverSpeedOpenAi = Math.max(0.5, Math.min(2.0, Math.round(effectiveSpeed * 100) / 100))
      let resp
      try {
        resp = await fetchWithTimeout(this.fetch, url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cred.apiKey}`,
          },
          body: JSON.stringify({
            model,
            input: cleanText,
            voice: chosenVoice,
            response_format: wantPcm16 ? 'pcm' : 'mp3',
            speed: serverSpeedOpenAi,
          }),
        })
      } catch (err) {
        return {
          ok: false,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: this._explainVoiceError(formatFetchError(err), provider),
        }
      }
      const latencyMs = this.now() - t0
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}))
        return {
          ok: false,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          latencyMs,
          error: errData?.error?.message || `OpenAI-compat TTS HTTP ${resp.status}`,
        }
      }
      const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase()
      if (ct && !ct.startsWith('audio/') && !ct.startsWith('application/octet-stream')) {
        return {
          ok: false,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          latencyMs,
          error: `OpenAI-compat TTS 返回非音频类型 (${ct.split(';')[0]})`,
        }
      }
      let rawBuf
      try {
        rawBuf = Buffer.from(await resp.arrayBuffer())
      } catch (readErr) {
        return {
          ok: false,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          latencyMs,
          error: this._explainVoiceError(formatFetchError(readErr), provider),
        }
      }
      if (rawBuf.length > MAX_TTS_AUDIO_BYTES) {
        return {
          ok: false,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          latencyMs,
          error: 'TTS 音频响应体积超限',
        }
      }
      const buf = wantPcm16 ? resamplePcm16Mono(rawBuf, 24000, targetSampleRate) : rawBuf
      return {
        ok: true,
        provider,
        model,
        voice: chosenVoice,
        credId: cred.id,
        mimeType: wantPcm16
          ? `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`
          : ct.startsWith('audio/')
            ? ct.split(';')[0]
            : 'audio/mpeg',
        ...(wantPcm16 ? { sampleRate: targetSampleRate, pcmBuffer: buf } : {}),
        audioBase64: buf.toString('base64'),
        byteLength: buf.length,
        appliedSpeed: serverSpeedOpenAi,
        latencyMs,
      }
    }

    if (provider === 'dashscope') {
      const catalogTts = Array.isArray(cred.models)
        ? cred.models.find(m => m && m.kind === 'tts' && m.model) || null
        : null
      const rawStageModel = String(stageCfg.model || catalogTts?.model || '').trim()
      const model = rawStageModel && /tts/i.test(rawStageModel) ? rawStageModel : 'qwen3-tts-flash'
      const chosenVoice = normalizeDashScopeTtsVoice(voice || stageCfg.voice || catalogTts?.voice || cred.defaultVoice || 'Cherry')
      const ttsUrl = resolveDashScopeTtsUrl(cred.baseUrl)
      const textSegments = splitDashScopeTtsText(cleanText, 540)

      const fetchSingleDashScopeSegment = async segText => {
        let resp
        try {
          resp = await fetchWithTimeout(this.fetch, ttsUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${cred.apiKey}`,
            },
            body: JSON.stringify({
              model,
              input: {
                text: segText,
                voice: chosenVoice,
                language_type: 'Auto',
              },
            }),
          })
        } catch (err) {
          return { ok: false, error: this._explainVoiceError(formatFetchError(err), 'dashscope') }
        }
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '')
          return { ok: false, error: this._explainVoiceError(`DashScope TTS HTTP ${resp.status}: ${errText.slice(0, 220)}`, 'dashscope') }
        }
        const data = await resp.json().catch(() => ({}))
        const errCode = data?.code !== undefined && data?.code !== null ? String(data.code).trim() : ''
        if (errCode && errCode !== '200' && errCode !== '0') {
          return { ok: false, error: this._explainVoiceError(`DashScope TTS ${errCode}: ${data?.message || ''}`.trim(), 'dashscope') }
        }
        let rawBuf = null
        let detectedMime = 'audio/wav'
        const inlineB64 = String(data?.output?.audio?.data || '').trim()
        const audioUrl = String(data?.output?.audio?.url || data?.output?.audio_url || '').trim()
        if (inlineB64) {
          rawBuf = Buffer.from(inlineB64, 'base64')
        } else if (audioUrl) {
          const check = validateAndUpgradeDashScopeAudioUrl(audioUrl)
          if (!check.ok) {
            return { ok: false, error: check.error }
          }
          const safeAudioUrl = check.url
          try {
            if (this.fetch === globalThis.fetch) {
              await assertSafeVoiceTargetUrl(safeAudioUrl, { allowLocal: false, resolveDns: true })
            }
            const audioResp = await fetchWithTimeout(this.fetch, safeAudioUrl, {
              method: 'GET',
              allowLocal: false,
              maxBytes: MAX_TTS_AUDIO_BYTES,
            })
            if (!audioResp.ok) {
              return { ok: false, error: `阿里云百炼音频文件拉取失败 (HTTP ${audioResp.status})` }
            }
            const ct = String(audioResp.headers?.get?.('content-type') || '').toLowerCase()
            if (ct && !ct.startsWith('audio/') && !ct.startsWith('application/octet-stream')) {
              return { ok: false, error: `阿里云百炼音频地址返回非音频内容 (${ct.split(';')[0]})` }
            }
            if (ct.startsWith('audio/')) detectedMime = ct.split(';')[0]
            else if (/\.mp3(?:\?|$)/i.test(safeAudioUrl)) detectedMime = 'audio/mpeg'
            rawBuf = Buffer.from(await audioResp.arrayBuffer())
          } catch (err) {
            return { ok: false, error: this._explainVoiceError(formatFetchError(err), 'dashscope') }
          }
        }
        if (!rawBuf || rawBuf.length === 0) {
          return { ok: false, error: '阿里云百炼语音合成未返回音频数据' }
        }
        if (rawBuf.length > MAX_TTS_AUDIO_BYTES) {
          return { ok: false, error: 'TTS 音频响应体积超限' }
        }
        const headAscii = rawBuf.subarray(0, 16).toString('utf8').trimStart()
        if (/^(?:<!doctype|<html|<\?xml|\{)/i.test(headAscii)) {
          return { ok: false, error: '阿里云百炼音频下载返回了错误页而非音频数据' }
        }
        return { ok: true, buf: rawBuf, mimeType: detectedMime }
      }

      const segResults = []
      for (const segText of textSegments) {
        const segRes = await fetchSingleDashScopeSegment(segText)
        if (!segRes.ok) {
          return {
            ok: false,
            provider,
            model,
            voice: chosenVoice,
            credId: cred.id,
            latencyMs: this.now() - t0,
            error: segRes.error,
          }
        }
        segResults.push(segRes)
      }

      const latencyMs = this.now() - t0
      if (wantPcm16) {
        const pcmParts = []
        for (const seg of segResults) {
          const wav = extractWavPcm16(seg.buf)
          if (!wav) {
            return {
              ok: false,
              provider,
              model,
              voice: chosenVoice,
              credId: cred.id,
              latencyMs,
              error: `阿里云百炼实时 PCM 播报要求 WAV 格式，但收到 ${seg.mimeType || '非 WAV 音频'}`,
            }
          }
          pcmParts.push(resamplePcm16Mono(wav.pcm, wav.sampleRate, targetSampleRate))
        }
        const pcmBuf = pcmParts.length === 1 ? pcmParts[0] : Buffer.concat(pcmParts)
        if (pcmBuf.length > MAX_TTS_AUDIO_BYTES) {
          return { ok: false, provider, model, voice: chosenVoice, credId: cred.id, latencyMs, error: 'TTS 音频响应体积超限' }
        }
        return {
          ok: true,
          provider,
          model,
          voice: chosenVoice,
          credId: cred.id,
          mimeType: `audio/pcm; rate=${targetSampleRate}; bits=16; channels=1`,
          sampleRate: targetSampleRate,
          pcmBuffer: pcmBuf,
          audioBase64: pcmBuf.toString('base64'),
          byteLength: pcmBuf.length,
          latencyMs,
          appliedSpeed: 1.0,
        }
      }

      let finalBuf = segResults[0].buf
      let finalMime = segResults[0].mimeType || 'audio/wav'
      if (segResults.length > 1) {
        const wavParts = segResults.map(s => extractWavPcm16(s.buf))
        if (wavParts.every(Boolean)) {
          const baseRate = wavParts[0].sampleRate
          const stitchedPcm = Buffer.concat(wavParts.map(w => resamplePcm16Mono(w.pcm, w.sampleRate, baseRate)))
          finalBuf = encodePcm16ToWav(stitchedPcm, baseRate, 1)
          finalMime = 'audio/wav'
        } else {
          finalBuf = Buffer.concat(segResults.map(s => s.buf))
        }
        if (finalBuf.length > MAX_TTS_AUDIO_BYTES) {
          return { ok: false, provider, model, voice: chosenVoice, credId: cred.id, latencyMs, error: 'TTS 音频响应体积超限' }
        }
      }
      return {
        ok: true,
        provider,
        model,
        voice: chosenVoice,
        credId: cred.id,
        mimeType: finalMime,
        audioBase64: finalBuf.toString('base64'),
        byteLength: finalBuf.length,
        latencyMs,
        appliedSpeed: 1.0,
      }
    }

    return { ok: false, provider, error: `不支持的 TTS 服务商：${provider}`, latencyMs: this.now() - t0 }
}

export const ttsDriverMethods = {
  async runTts({
    text = '',
    profileId = '',
    stageOverride = null,
    voice = '',
    speed = null,
    credOverride = null,
    outputFormat = 'auto',
    sampleRate = 24000,
  } = {}) {
    const t0 = this.now()
    const cleanText = String(text || '').trim()
    if (!cleanText) {
      return { ok: false, error: '合成文本为空', latencyMs: 0 }
    }
    const wantPcm16 = String(outputFormat || 'auto').toLowerCase() === 'pcm16'
    const targetSampleRate = wantPcm16
      ? Math.max(8000, Math.min(24000, Math.round(Number(sampleRate) || 16000)))
      : 24000
    const profile = this._resolveEffectiveProfile(profileId, stageOverride ? { tts: stageOverride } : null)
    const stageCfg = profile.tts || {}
    const provider = String(stageCfg.provider || 'native').toLowerCase()

    // Skip pure-punctuation / symbol-only chunks cleanly so cloud TTS (e.g. Volcengine Seed-TTS 3.0)
    // never returns 502 "no audio" mid-stream and causes awkward gaps or fallbacks.
    if (!/[\p{L}\p{N}]/u.test(cleanText)) {
      return {
        ok: true,
        skippedEmpty: true,
        provider,
        audioBase64: '',
        mimeType: 'audio/mpeg',
        byteLength: 0,
        latencyMs: 0,
      }
    }

    if (provider === 'native') {
      return {
        ok: true,
        provider: 'native',
        model: 'browser-speech-synthesis',
        useBrowserSpeech: true,
        text: cleanText,
        latencyMs: this.now() - t0,
      }
    }

    const cred = credOverride || this.vault.resolveCredential({ provider, credId: stageCfg.credId })
    if (!cred) {
      return {
        ok: false,
        provider,
        error: `未找到可用的 ${provider} 语音合成密钥，请先在「密钥池 (BYOK)」中添加`,
        latencyMs: this.now() - t0,
      }
    }

    const rawSpeed = Number(speed || stageCfg.speed || this.vault.state.prefs.speechRate || 1.0)
    const effectiveSpeed = Number.isFinite(rawSpeed)
      ? Math.max(0.5, Math.min(3.0, Math.round(rawSpeed * 100) / 100))
      : 1.0

    // Bounded in-memory LRU cache for frequent short spoken confirmations (<= 48 chars, <= 160 KiB, 30 min TTL)
    let cacheKey = ''
    if (!credOverride && cleanText.length <= TTS_CACHE_MAX_TEXT_CHARS) {
      const cacheModel = String(stageCfg.model || cred.resourceId || cred.defaultModel || '').trim()
      const cacheVoice = String(voice || stageCfg.voice || cred.defaultVoice || '').trim()
      const fmtKey = wantPcm16 ? `pcm:${targetSampleRate}` : 'mp3'
      cacheKey = `${provider}|${cred.id || ''}|${cacheModel}|${cacheVoice}|${effectiveSpeed.toFixed(2)}|${fmtKey}|${cleanText}`
      if (!this.ttsAudioCache) this.ttsAudioCache = new Map()
      const cached = this.ttsAudioCache.get(cacheKey)
      if (cached) {
        if (this.now() - cached.at <= TTS_CACHE_TTL_MS) {
          this.ttsAudioCache.delete(cacheKey)
          this.ttsAudioCache.set(cacheKey, cached)
          return {
            ...cached.payload,
            cached: true,
            latencyMs: 0,
          }
        }
        this.ttsAudioCache.delete(cacheKey)
      }
    }

    const result = await synthesizeCloudTts.call(this, {
      t0,
      cleanText,
      wantPcm16,
      targetSampleRate,
      stageCfg,
      provider,
      cred,
      voice,
      effectiveSpeed,
    })

    if (
      cacheKey
      && result?.ok
      && !result.useBrowserSpeech
      && result.audioBase64
      && Number(result.byteLength) > 0
      && Number(result.byteLength) <= TTS_CACHE_MAX_BYTES
    ) {
      if (!this.ttsAudioCache) this.ttsAudioCache = new Map()
      this.ttsAudioCache.set(cacheKey, {
        at: this.now(),
        payload: { ...result },
      })
      while (this.ttsAudioCache.size > TTS_CACHE_MAX_ENTRIES) {
        const oldestKey = this.ttsAudioCache.keys().next().value
        this.ttsAudioCache.delete(oldestKey)
      }
    }

    return result
  },
}
