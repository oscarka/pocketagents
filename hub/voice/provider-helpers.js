import { randomUUID } from 'node:crypto'
import { assertSafeVoiceTargetUrl, isBlockedVoiceBaseUrl } from '../voice-vault.js'
import { DEFAULT_HTTP_TIMEOUT_MS } from './audio-and-pin.js'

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

export async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
  await assertSafeVoiceTargetUrl(url, { resolveDns: fetchImpl === globalThis.fetch })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...options, redirect: 'error', signal: ctrl.signal })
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
        return `密钥无效或未授权：请确认填的是火山「语音合成 3.0」新版控制台里的 API Key，而不是火山方舟大模型密钥（${msg}）`
      }
      if (provider.startsWith('volcengine_')) {
        return `密钥无效或未授权：请确认填的是火山「语音技术」密钥，不是「火山方舟」大模型密钥；旧版应用请切到 AppID + Token（${msg}）`
      }
      return `密钥格式不对或未授权：请检查 API Key 是否复制完整（${msg}）`
    }
    if (/resourceid.*not allowed/i.test(lower) && provider === 'volcengine_asr') {
      return `Resource ID 不正确（不要填控制台里的「实例 ID」）：流式 2.0 请填 volc.seedasr.sauc.duration，录音 2.0 请填 volc.seedasr.auc，极速版请填 volc.bigasr.auc_turbo（${msg}）`
    }
    if (/403|forbidden|permission|not granted|not enabled|resource.*not|45000000|55000000|requested resource/i.test(lower)) {
      if (provider === 'volcengine_tts_v3') {
        return `无权限调用「语音合成 3.0」或当前音色 ID 未开通：请在火山新版控制台确认已开通语音合成 3.0 且音色 ID 匹配（${msg}）`
      }
      if (provider === 'volcengine_tts') {
        return `该火山密钥可能尚未开通「语音合成 Seed-TTS 2.0」权限：可在火山控制台开通，或播报先改用手机自带免费（${msg}）`
      }
      if (provider === 'volcengine_asr') {
        return `该火山密钥未开通当前 Resource ID 的权限：如果你开通的是「流式 2.0」，请填 volc.seedasr.sauc.duration；如果是「2.0 录音标准版」，请填 volc.seedasr.auc；「极速版」请填 volc.bigasr.auc_turbo（${msg}）`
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
