import { normalizeVoiceLang } from '../voice-harness.js'
import { buildDynamicVoiceContext } from './context-and-router.js'
import {
  buildGeminiThinkingConfig,
  buildVolcHeaders,
  fetchWithTimeout,
  formatFetchError,
  normalizeOpenAiCompatBaseUrl,
} from './provider-helpers.js'
import { resolveDashScopeMultimodalUrl } from './tts-driver.js'

export const sttAndBrainDriverMethods = {
  async runSingleStt(stageCfg, { audioBase64, mimeType = 'audio/wav', language = 'zh-CN', hotwords = [], credOverride = null } = {}) {
    const t0 = this.now()
    const provider = String(stageCfg?.provider || 'native').toLowerCase()
    if (provider === 'native') {
      return {
        ok: false,
        provider: 'native',
        error: '当前 STT 配置为系统原生浏览器识别，无需服务端转写',
        latencyMs: this.now() - t0,
      }
    }
    const cred = credOverride || this.vault.resolveCredential({ provider, credId: stageCfg?.credId })
    if (!cred) {
      return {
        ok: false,
        provider,
        error: `未找到可用的 ${provider} 密钥，请先在「密钥池 (BYOK)」中添加`,
        latencyMs: this.now() - t0,
      }
    }
    const cleanB64 = String(audioBase64 || '').replace(/^data:[^;]+;base64,/i, '').trim()
    if (!cleanB64) {
      return { ok: false, provider, error: '音频数据为空', latencyMs: this.now() - t0 }
    }

    if (provider === 'volcengine_asr' || provider === 'volcengine_voice') {
      const catalogStt = Array.isArray(cred.models) ? cred.models.find(m => m && m.kind === 'stt' && m.model)?.model || '' : ''
      const rawUrl = cred.baseUrl || 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash'
      const resourceId = String(stageCfg?.model || catalogStt || cred.resourceId || (provider === 'volcengine_voice' ? 'volc.seedasr.sauc.duration' : 'volc.bigasr.auc_turbo')).trim() || 'volc.bigasr.auc_turbo'
      if (resourceId.toLowerCase().includes('.sauc') || rawUrl.toLowerCase().includes('/sauc/')) {
        const { transcribeWavViaVolcSauc } = await import('../voice-stream-gateway.js')
        return transcribeWavViaVolcSauc(cred, Buffer.from(cleanB64, 'base64'), {
          resourceId,
          mimeType,
          hotwords,
          ...(this.connectWs ? { connectWs: this.connectWs } : {}),
          now: this.now,
        })
      }
      const audioFormat = /mp4|m4a/i.test(mimeType)
        ? 'mp4'
        : /mp3|mpeg/i.test(mimeType)
          ? 'mp3'
          : /ogg/i.test(mimeType)
            ? 'ogg'
            : 'wav'
      const isAsyncStandardAuc =
        resourceId === 'volc.seedasr.auc'
        || resourceId === 'volc.bigasr.auc'
        || /\/auc\/bigmodel\/submit\/?$/i.test(rawUrl)

      // Volcengine BigModel v3 AUC requires `corpus.context = JSON.stringify({ hotwords: [{ word: "..." }] })`
      const formattedHotwords = [...new Set(
        (Array.isArray(hotwords) ? hotwords : [])
          .map(w => String(w || '').trim())
          .filter(w => w.length >= 2 && w.length <= 24),
      )]
        .slice(0, 30)
        .map(word => ({ word }))

      const reqBody = {
        user: { uid: 'pocketagents-walk' },
        audio: isAsyncStandardAuc ? { data: cleanB64, format: audioFormat } : { data: cleanB64 },
        request: {
          model_name: 'bigmodel',
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          ...(formattedHotwords.length > 0
            ? { corpus: { context: JSON.stringify({ hotwords: formattedHotwords }) } }
            : {}),
        },
      }
      const serializedBody = JSON.stringify(reqBody)
      const isMockFetch = this.fetch !== globalThis.fetch
      const isRetryableHttp = status => status === 429 || status === 502 || status === 503 || status === 504

      if (isAsyncStandardAuc) {
        const submitUrl = /\/recognize\/flash\/?$/i.test(rawUrl)
          ? rawUrl.replace(/\/recognize\/flash\/?$/i, '/submit')
          : /\/submit\/?$/i.test(rawUrl)
            ? rawUrl
            : 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit'
        const queryUrl = submitUrl.replace(/\/submit\/?$/i, '/query')

        let lastSubmitErr = null
        let activeHeaders = null
        for (let subTry = 0; subTry < 2; subTry += 1) {
          if (subTry > 0 && !isMockFetch) {
            await new Promise(r => setTimeout(r, 350))
          }
          const headers = {
            ...buildVolcHeaders(cred, resourceId, 'volcengine_asr'),
            'X-Api-Sequence': '-1',
          }
          let subResp
          try {
            subResp = await fetchWithTimeout(this.fetch, submitUrl, {
              method: 'POST',
              headers,
              body: serializedBody,
            })
          } catch (err) {
            lastSubmitErr = err?.name === 'AbortError' ? 'Volcengine ASR submit timeout' : (err?.message || 'Volcengine ASR submit network error')
            if (subTry === 0) continue
            return {
              ok: false,
              provider,
              model: resourceId,
              credId: cred.id,
              latencyMs: this.now() - t0,
              error: lastSubmitErr,
            }
          }
          const subCode = String(subResp.headers?.get?.('x-api-status-code') || '').trim()
          const subMsg = String(subResp.headers?.get?.('x-api-message') || '').trim()
          const subData = await subResp.json().catch(() => ({}))
          if (!subResp.ok || (subCode && subCode !== '20000000')) {
            const hdrCode = subData?.header?.code ? ` (${subData.header.code})` : ''
            const hdrMsg = subData?.header?.message ? `${subData.header.message}${hdrCode}` : ''
            lastSubmitErr = subMsg || hdrMsg || subData?.message || subData?.error || `Volcengine ASR submit HTTP ${subResp.status} (${subCode || 'err'})`
            if (subTry === 0 && isRetryableHttp(subResp.status)) {
              continue
            }
            return {
              ok: false,
              provider,
              model: resourceId,
              credId: cred.id,
              latencyMs: this.now() - t0,
              error: lastSubmitErr,
            }
          }
          activeHeaders = headers
          break
        }

        // Poll /query using the exact same X-Api-Request-Id (short utterances typically finish in 300-900ms)
        const queryHeaders = { ...activeHeaders }
        delete queryHeaders['X-Api-Sequence']
        const maxPolls = 40
        let transientQueryErrors = 0
        for (let attempt = 0; attempt < maxPolls; attempt++) {
          const waitMs = isMockFetch ? 0 : (attempt < 3 ? 250 : 400)
          if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
          let qResp
          try {
            qResp = await fetchWithTimeout(this.fetch, queryUrl, {
              method: 'POST',
              headers: queryHeaders,
              body: '{}',
            })
          } catch (err) {
            transientQueryErrors += 1
            if (transientQueryErrors <= 2) continue
            return {
              ok: false,
              provider,
              model: resourceId,
              credId: cred.id,
              latencyMs: this.now() - t0,
              error: err?.message || 'Volcengine ASR query network error',
            }
          }
          if (isRetryableHttp(qResp.status) && transientQueryErrors < 2) {
            transientQueryErrors += 1
            continue
          }
          const qCode = String(qResp.headers?.get?.('x-api-status-code') || '').trim()
          const qMsg = String(qResp.headers?.get?.('x-api-message') || '').trim()
          if (qCode === '20000001' || qCode === '20000002') {
            continue
          }
          const latencyMs = this.now() - t0
          if (qCode === '20000003') {
            return { ok: true, text: '', silence: true, provider, model: resourceId, credId: cred.id, latencyMs }
          }
          const qData = await qResp.json().catch(() => ({}))
          if (!qResp.ok || (qCode && qCode !== '20000000')) {
            const hdrCode = qData?.header?.code ? ` (${qData.header.code})` : ''
            const hdrMsg = qData?.header?.message ? `${qData.header.message}${hdrCode}` : ''
            return {
              ok: false,
              provider,
              model: resourceId,
              credId: cred.id,
              latencyMs,
              error: qMsg || hdrMsg || qData?.message || qData?.error || `Volcengine ASR query HTTP ${qResp.status} (${qCode || 'err'})`,
            }
          }
          const text = String(qData?.result?.text || qData?.text || '').trim()
          return { ok: true, text, silence: !text, provider, model: resourceId, credId: cred.id, latencyMs }
        }
        return {
          ok: false,
          provider,
          model: resourceId,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: '火山标准版语音识别查询超时，请稍后重试',
        }
      }

      for (let flashTry = 0; flashTry < 2; flashTry += 1) {
        if (flashTry > 0 && !isMockFetch) {
          await new Promise(r => setTimeout(r, 350))
        }
        const headers = {
          ...buildVolcHeaders(cred, resourceId, 'volcengine_asr'),
          'X-Api-Sequence': '-1',
        }
        let resp
        try {
          resp = await fetchWithTimeout(this.fetch, rawUrl, {
            method: 'POST',
            headers,
            body: serializedBody,
          })
        } catch (err) {
          if (flashTry === 0) continue
          return {
            ok: false,
            provider,
            model: resourceId,
            credId: cred.id,
            latencyMs: this.now() - t0,
            error: err?.name === 'AbortError' ? 'Volcengine ASR timeout' : (err?.message || 'Volcengine ASR network error'),
          }
        }
        const statusCode = String(resp.headers?.get?.('x-api-status-code') || '').trim()
        const statusMsg = String(resp.headers?.get?.('x-api-message') || '').trim()
        const latencyMs = this.now() - t0
        if (statusCode === '20000003') {
          return { ok: true, text: '', silence: true, provider, model: resourceId, credId: cred.id, latencyMs }
        }
        const data = await resp.json().catch(() => ({}))
        if (!resp.ok || (statusCode && statusCode !== '20000000')) {
          if (flashTry === 0 && isRetryableHttp(resp.status)) {
            continue
          }
          const hdrCode = data?.header?.code ? ` (${data.header.code})` : ''
          const hdrMsg = data?.header?.message ? `${data.header.message}${hdrCode}` : ''
          return {
            ok: false,
            provider,
            model: resourceId,
            credId: cred.id,
            latencyMs,
            error: statusMsg || hdrMsg || data?.message || data?.error || `Volcengine ASR HTTP ${resp.status} (${statusCode || 'err'})`,
          }
        }
        const text = String(data?.result?.text || data?.text || '').trim()
        return { ok: true, text, silence: !text, provider, model: resourceId, credId: cred.id, latencyMs }
      }
    }

    if (provider === 'gemini') {
      const model = stageCfg?.model || cred.defaultModel || 'gemini-2.5-flash'
      const base = cred.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent`
      const thinkingConfig = buildGeminiThinkingConfig(model, stageCfg?.thinkingLevel || 'low', { isAudioStt: true })
      const hotwordHint = hotwords.length > 0 ? `参考专有名词：${hotwords.slice(0, 20).join('、')}。` : ''
      const payload = {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `请精准逐字转写这段语音（支持中英混说和数字确认码）。只输出转写文本本身，不要添加任何解释；如果只有静音或环境杂音，返回空字符串。${hotwordHint}`,
              },
              {
                inlineData: {
                  mimeType: mimeType || 'audio/wav',
                  data: cleanB64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 256,
          ...(thinkingConfig ? { thinkingConfig } : {}),
        },
      }
      const resp = await fetchWithTimeout(this.fetch, url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cred.apiKey,
        },
        body: JSON.stringify(payload),
      })
      const latencyMs = this.now() - t0
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: data?.error?.message || `Gemini STT HTTP ${resp.status}`,
        }
      }
      const parts = data?.candidates?.[0]?.content?.parts || []
      const text = parts
        .filter(p => typeof p?.text === 'string' && !p.thought)
        .map(p => p.text)
        .join('')
        .trim()
      return { ok: true, text, silence: !text, provider, model, credId: cred.id, latencyMs }
    }

    if (provider === 'openai_compat') {
      const model = stageCfg?.model || cred.defaultModel || 'whisper-1'
      const base = cred.baseUrl || 'https://api.openai.com/v1'
      const url = `${base}/audio/transcriptions`
      const audioBuf = Buffer.from(cleanB64, 'base64')
      const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('webm') ? 'webm' : 'wav'
      const form = new FormData()
      form.append('file', new Blob([audioBuf], { type: mimeType || 'audio/wav' }), `speech.${ext}`)
      form.append('model', model)
      if (language) form.append('language', String(language).split('-')[0])
      if (hotwords.length > 0) form.append('prompt', hotwords.slice(0, 20).join(', '))
      const resp = await fetchWithTimeout(this.fetch, url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cred.apiKey}` },
        body: form,
      })
      const latencyMs = this.now() - t0
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: data?.error?.message || data?.message || `OpenAI-compat STT HTTP ${resp.status}`,
        }
      }
      const text = String(data?.text || '').trim()
      return { ok: true, text, silence: !text, provider, model, credId: cred.id, latencyMs }
    }

    if (provider === 'dashscope') {
      const catalogStt = Array.isArray(cred.models)
        ? cred.models.find(m => m && m.kind === 'stt' && m.model)?.model || ''
        : ''
      const rawModel = String(stageCfg?.model || catalogStt || 'qwen3-asr-flash').trim()
      // Non-streaming REST endpoint expects qwen3-asr-flash (strip -realtime suffix if configured for WS)
      const model = rawModel && !/realtime|omni/i.test(rawModel)
        ? rawModel
        : 'qwen3-asr-flash'
      const url = resolveDashScopeMultimodalUrl(cred.baseUrl)
      const audioMime = String(mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav'
      const rawLang = String(language || '').trim()
      const explicitLang = !rawLang || /^auto$/i.test(rawLang)
        ? ''
        : (/^en/i.test(rawLang) ? 'en' : /^zh/i.test(rawLang) ? 'zh' : rawLang.slice(0, 8))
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
            input: {
              messages: [
                ...(hotwords.length > 0
                  ? [{ role: 'system', content: [{ text: hotwords.slice(0, 20).join(', ') }] }]
                  : []),
                {
                  role: 'user',
                  content: [{ audio: `data:${audioMime};base64,${cleanB64}` }],
                },
              ],
            },
            parameters: {
              asr_options: {
                enable_itn: true,
                ...(explicitLang ? { language: explicitLang } : {}),
              },
            },
          }),
        })
      } catch (err) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: this._explainVoiceError(formatFetchError(err), 'dashscope'),
        }
      }
      const latencyMs = this.now() - t0
      const rawBody = await resp.text().catch(() => '')
      let data = null
      try {
        data = rawBody ? JSON.parse(rawBody) : null
      } catch {
        data = null
      }
      if (!data || typeof data !== 'object') {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: this._explainVoiceError(
            `DashScope STT 返回非 JSON 响应 (HTTP ${resp.status}): ${rawBody.slice(0, 140)}`,
            'dashscope',
          ),
        }
      }
      const errCode = data?.code !== undefined && data?.code !== null ? String(data.code).trim() : ''
      if (!resp.ok || (errCode && errCode !== '200' && errCode !== '0')) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: this._explainVoiceError(
            data?.message || data?.error?.message || `DashScope STT HTTP ${resp.status}`,
            'dashscope',
          ),
        }
      }
      const content = data?.output?.choices?.[0]?.message?.content
      const text = Array.isArray(content)
        ? content.map(p => (typeof p?.text === 'string' ? p.text : '')).join('').trim()
        : String(typeof content === 'string' ? content : (data?.output?.text || '')).trim()
      return { ok: true, text, silence: !text, provider, model, credId: cred.id, latencyMs }
    }

    if (provider === 'deepgram') {
      const model = stageCfg?.model || cred.defaultModel || 'nova-3'
      const base = (cred.baseUrl || 'https://api.deepgram.com/v1').replace(/\/+$/, '')
      const url = `${base.endsWith('/listen') ? base : `${base}/listen`}?model=${encodeURIComponent(model)}&smart_format=true&language=multi`
      const audioBuf = Buffer.from(cleanB64, 'base64')
      const resp = await fetchWithTimeout(this.fetch, url, {
        method: 'POST',
        headers: {
          Authorization: `Token ${cred.apiKey}`,
          'Content-Type': mimeType || 'audio/wav',
        },
        body: audioBuf,
      })
      const latencyMs = this.now() - t0
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: data?.err_msg || data?.message || `Deepgram STT HTTP ${resp.status}`,
        }
      }
      const text = String(data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || '').trim()
      return { ok: true, text, silence: !text, provider, model, credId: cred.id, latencyMs }
    }

    return { ok: false, provider, error: `不支持的 STT 服务商：${provider}`, latencyMs: this.now() - t0 }
  },

  async runStt({ audioBase64, mimeType = 'audio/wav', profileId = '', stageOverride = null, language = '', lang = '', member = null } = {}) {
    const profile = this._resolveEffectiveProfile(profileId, stageOverride ? { stt: stageOverride } : null)
    const ctx = buildDynamicVoiceContext(this.hub, { member })
    const chain = [profile.stt, ...(Array.isArray(profile.stt?.fallbackChain) ? profile.stt.fallbackChain : [])]
    const attempts = []
    const uiFallbackLang = normalizeVoiceLang(lang) === 'en' ? 'en-US' : 'zh-CN'

    for (const step of chain) {
      if (!step || step.provider === 'native') continue
      try {
        const stepLang = (!step.language || (uiFallbackLang === 'en-US' && step.language === 'zh-CN'))
          ? uiFallbackLang
          : step.language
        const res = await this.runSingleStt(step, {
          audioBase64,
          mimeType,
          language: language || stepLang,
          hotwords: ctx.hotwords,
        })
        attempts.push({
          provider: res.provider,
          model: res.model || step.model || '',
          ok: res.ok,
          latencyMs: res.latencyMs,
          ...(res.error ? { error: res.error } : {}),
        })
        if (res.ok) {
          return { ...res, attempts }
        }
      } catch (err) {
        attempts.push({
          provider: step.provider,
          model: step.model || '',
          ok: false,
          latencyMs: 0,
          error: err?.name === 'AbortError' ? '请求超时' : (err?.message || String(err)),
        })
      }
    }

    return {
      ok: false,
      provider: profile.stt?.provider || 'native',
      error: attempts[attempts.length - 1]?.error || '未配置可用的云端 STT 引擎',
      attempts,
    }
  },

  async _callBrainModel(stageCfg, { systemPrompt, history = [], userText = '', credOverride = null, jsonMode = false } = {}) {
    const t0 = this.now()
    const provider = String(stageCfg?.provider || 'native').toLowerCase()
    const cred = credOverride || this.vault.resolveCredential({ provider, credId: stageCfg?.credId })
    if (!cred) {
      return {
        ok: false,
        provider,
        error: `未找到可用的 ${provider} 大脑密钥，请先在「密钥池 (BYOK)」中添加`,
        latencyMs: this.now() - t0,
      }
    }

    if (provider === 'gemini') {
      const model = stageCfg?.model || cred.defaultModel || 'gemini-2.5-flash'
      const base = cred.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent`
      const thinkingConfig = buildGeminiThinkingConfig(model, stageCfg?.thinkingLevel || 'off', { isAudioStt: false })
      const contents = [
        ...history.slice(-6).map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.text || '') }],
        })),
        { role: 'user', parts: [{ text: userText }] },
      ]
      const payload = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: Number(stageCfg?.maxTokens) || 320,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          ...(thinkingConfig ? { thinkingConfig } : {}),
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
          credId: cred.id,
          latencyMs,
          error: data?.error?.message || `Gemini Brain HTTP ${resp.status}`,
        }
      }
      const parts = data?.candidates?.[0]?.content?.parts || []
      const rawText = parts
        .filter(p => typeof p?.text === 'string' && !p.thought)
        .map(p => p.text)
        .join('')
        .trim()
      return { ok: true, rawText, provider, model, credId: cred.id, latencyMs }
    }

    if (provider === 'openai_compat' || provider === 'dashscope') {
      const defaultBrainModel = provider === 'dashscope' ? 'qwen-flash' : 'gpt-4o-mini'
      const rawStageModel = String(stageCfg?.model || cred.defaultModel || '').trim()
      const model = (provider === 'dashscope' && /asr|omni|realtime/i.test(rawStageModel))
        ? 'qwen-flash'
        : (rawStageModel || defaultBrainModel)
      const fallbackBase = provider === 'dashscope'
        ? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
        : 'https://api.openai.com/v1'
      const base = normalizeOpenAiCompatBaseUrl(cred.baseUrl) || fallbackBase
      const url = `${base}/chat/completions`
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-4).map(m => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.text || ''),
        })),
        { role: 'user', content: userText },
      ]
      const wantDisableThinking =
        String(stageCfg?.thinkingLevel || 'off').toLowerCase() === 'off' &&
        /ark\.|volces|deepseek|doubao|seed/i.test(`${base} ${model}`)
      const wantJsonObject =
        Boolean(jsonMode) &&
        /ark\.|volces|deepseek|api\.openai\.com|dashscope|groq\.com/i.test(`${base} ${model}`)

      const baseBody = {
        model,
        messages,
        temperature: 0.2,
        max_tokens: Number(stageCfg?.maxTokens) || 260,
      }
      const firstBody = {
        ...baseBody,
        ...(wantDisableThinking ? { thinking: { type: 'disabled' } } : {}),
        ...(wantJsonObject ? { response_format: { type: 'json_object' } } : {}),
      }
      const hasOptionalParams = wantDisableThinking || wantJsonObject
      const isMockFetch = this.fetch !== globalThis.fetch
      const isRetryableHttp = status => status === 429 || status === 502 || status === 503 || status === 504
      let resp = null
      let lastNetErr = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0 && !isMockFetch) {
          await new Promise(r => setTimeout(r, 250))
        }
        try {
          resp = await fetchWithTimeout(this.fetch, url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${cred.apiKey}`,
            },
            body: JSON.stringify(firstBody),
          })
          lastNetErr = null
          if (!resp.ok && isRetryableHttp(resp.status) && attempt === 0) {
            continue
          }
          break
        } catch (err) {
          lastNetErr = err
          if (attempt === 0) continue
        }
      }
      if (lastNetErr || !resp) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs: this.now() - t0,
          error: formatFetchError(lastNetErr),
        }
      }
      let data = await resp.json().catch(() => ({}))
      // Graceful retry without optional `thinking` / `response_format` fields if a custom gateway rejects them
      if (!resp.ok && (resp.status === 400 || resp.status === 422 || resp.status === 500) && hasOptionalParams) {
        try {
          resp = await fetchWithTimeout(this.fetch, url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${cred.apiKey}`,
            },
            body: JSON.stringify(baseBody),
          })
          data = await resp.json().catch(() => ({}))
        } catch (err) {
          return {
            ok: false,
            provider,
            model,
            credId: cred.id,
            latencyMs: this.now() - t0,
            error: formatFetchError(err),
          }
        }
      }
      const latencyMs = this.now() - t0
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          model,
          credId: cred.id,
          latencyMs,
          error: data?.error?.message || data?.message || `OpenAI-compat Brain HTTP ${resp.status}`,
        }
      }
      const rawText = String(data?.choices?.[0]?.message?.content || '').trim()
      return { ok: true, rawText, provider, model, credId: cred.id, latencyMs }
    }

    return { ok: false, provider, error: `不支持的大脑服务商：${provider}`, latencyMs: this.now() - t0 }
  },
}
