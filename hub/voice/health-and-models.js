import { encodePcm16ToWav } from './audio-and-pin.js'
import {
  fetchWithTimeout,
  formatFetchError,
  normalizeOpenAiCompatBaseUrl,
} from './provider-helpers.js'

export const healthAndModelMethods = {
  async testCredential({ credId = '', stage = '', draft = null } = {}) {
    let cred = null
    if (draft && typeof draft === 'object') {
      const resolved = this._resolveDraftTestCred(draft)
      if (!resolved.ok) return { ok: false, error: resolved.error, summary: resolved.error }
      cred = resolved.cred
    } else {
      cred = this.vault.resolveCredential({ credId })
    }
    if (!cred) {
      return { ok: false, error: '未找到要测试的密钥', summary: '未找到要测试的密钥' }
    }
    const provider = cred.provider
    try {
      return await this._runTestCredentialInner(cred, { stage, draft })
    } catch (err) {
      const detail = formatFetchError(err)
      const niceErr = this._explainVoiceError(detail, provider)
      return {
        ok: false,
        provider,
        model: cred.defaultModel || cred.resourceId || '',
        latencyMs: 0,
        error: niceErr,
        summary: niceErr,
      }
    }
  },

  async _runTestCredentialInner(cred, { stage = '', draft = null } = {}) {
    const provider = cred.provider

    if (provider === 'volcengine_voice') {
      const models = Array.isArray(cred.models) ? cred.models : []
      const sttEntry = models.find(m => m && m.kind === 'stt' && m.model) || null
      const ttsEntry = models.find(m => m && m.kind === 'tts' && m.model) || null
      const testStt = stage === 'stt' || (!stage && (Boolean(sttEntry) || !ttsEntry))
      const testTts = stage === 'tts' || (!stage && Boolean(ttsEntry))
      let asrRes = null
      let ttsRes = null

      if (testStt) {
        const resId = String(sttEntry?.model || cred.resourceId || 'volc.seedasr.sauc.duration').trim() || 'volc.seedasr.sauc.duration'
        if (resId.toLowerCase().includes('.sauc') || String(cred.baseUrl || '').toLowerCase().includes('/sauc/')) {
          const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
          asrRes = await probeStreamingCredential(cred, {
            modelOverride: resId,
            ...(this.connectWs ? { connectWs: this.connectWs } : {}),
            now: this.now,
          })
        } else {
          const silentWav = encodePcm16ToWav(Buffer.alloc(16000 * 2 * 0.3), 16000, 1)
          asrRes = await this.runSingleStt(
            { provider: 'volcengine_voice', credId: cred.id, model: resId },
            { audioBase64: silentWav.toString('base64'), mimeType: 'audio/wav', credOverride: cred },
          )
        }
      }

      if (testTts) {
        const ttsModel = String(ttsEntry?.model || 'doubao-seed-tts-3.0').trim() || 'doubao-seed-tts-3.0'
        const isV3 = /3\.0/i.test(ttsModel)
        const ttsVoice = String(ttsEntry?.voice || cred.defaultVoice || (isV3 ? 'multi_female_tuanzi_v3_uranus_bigtts' : 'zh_female_vv_uranus_bigtts')).trim()
        ttsRes = await this.runTts({
          text: '测试成功',
          stageOverride: {
            provider: 'volcengine_voice',
            credId: cred.id,
            model: ttsModel,
            voice: ttsVoice,
          },
          credOverride: cred,
        })
      }

      const asrErr = asrRes && !asrRes.ok ? this._explainVoiceError(asrRes.error, 'volcengine_asr') : ''
      const ttsErr = ttsRes && !ttsRes.ok
        ? this._explainVoiceError(ttsRes.error, /3\.0/i.test(String(ttsEntry?.model || '')) ? 'volcengine_tts_v3' : 'volcengine_tts')
        : ''

      if (asrRes && ttsRes) {
        if (asrRes.ok && ttsRes.ok) {
          return {
            ok: true,
            provider,
            latencyMs: Math.max(asrRes.latencyMs || 0, ttsRes.latencyMs || 0),
            audioBase64: ttsRes.audioBase64 || '',
            mimeType: ttsRes.mimeType || 'audio/mpeg',
            asrOk: true,
            ttsOk: true,
            summary: `识别连通 (${asrRes.latencyMs}ms) · 合成连通 (${ttsRes.latencyMs}ms)`,
          }
        }
        if (asrRes.ok && !ttsRes.ok) {
          return {
            ok: false,
            partialOk: true,
            provider,
            latencyMs: asrRes.latencyMs,
            asrOk: true,
            ttsOk: false,
            error: ttsErr,
            summary: `识别连通 (${asrRes.latencyMs}ms)，但合成失败：${ttsErr}`,
          }
        }
        return {
          ok: false,
          partialOk: Boolean(ttsRes.ok),
          provider,
          latencyMs: asrRes.latencyMs || ttsRes.latencyMs || 0,
          asrOk: false,
          ttsOk: Boolean(ttsRes.ok),
          audioBase64: ttsRes.ok ? (ttsRes.audioBase64 || '') : '',
          mimeType: ttsRes.ok ? (ttsRes.mimeType || 'audio/mpeg') : '',
          error: asrErr,
          summary: ttsRes.ok
            ? `合成连通 (${ttsRes.latencyMs}ms)，但识别失败：${asrErr}`
            : `识别失败：${asrErr}`,
        }
      }

      if (ttsRes) {
        return {
          ok: ttsRes.ok,
          provider,
          model: ttsRes.model,
          latencyMs: ttsRes.latencyMs,
          audioBase64: ttsRes.audioBase64 || '',
          mimeType: ttsRes.mimeType || 'audio/mpeg',
          error: ttsErr || undefined,
          summary: ttsRes.ok ? `播报连通正常 (${ttsRes.latencyMs}ms)` : ttsErr,
        }
      }

      return {
        ...asrRes,
        error: asrErr || undefined,
        summary: asrRes?.ok ? (asrRes.summary || `识别连通正常 (${asrRes.latencyMs}ms)`) : (asrErr || '识别测试失败'),
      }
    }

    if (provider === 'dashscope') {
      const models = Array.isArray(cred.models) ? cred.models : []
      const sttEntry = models.find(m => m && m.kind === 'stt' && m.model) || null
      const ttsEntry = models.find(m => m && m.kind === 'tts' && m.model) || null
      const testStt = stage !== 'tts'
      const testTts = stage === 'tts' || (!stage && Boolean(ttsEntry))

      const sttPromise = testStt
        ? (async () => {
          const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
          const sttModel = String(sttEntry?.model || 'qwen3-asr-flash-realtime').trim() || 'qwen3-asr-flash-realtime'
          return probeStreamingCredential(cred, {
            modelOverride: sttModel,
            ...(this.connectWs ? { connectWs: this.connectWs } : {}),
            now: this.now,
          })
        })()
        : Promise.resolve(null)

      const ttsPromise = testTts
        ? (async () => {
          const ttsModel = String(ttsEntry?.model || 'qwen3-tts-flash').trim() || 'qwen3-tts-flash'
          const rawTtsVoice = String(ttsEntry?.voice || cred.defaultVoice || '').trim()
          const ttsVoice = !rawTtsVoice || /^tina$/i.test(rawTtsVoice) || /^alloy$/i.test(rawTtsVoice) ? 'Cherry' : rawTtsVoice
          return this.runTts({
            text: '测试成功',
            stageOverride: {
              provider: 'dashscope',
              credId: cred.id,
              model: ttsModel,
              voice: ttsVoice,
            },
            credOverride: cred,
          })
        })()
        : Promise.resolve(null)

      const [sttRes, ttsRes] = await Promise.all([sttPromise, ttsPromise])

      const sttErr = sttRes && !sttRes.ok ? this._explainVoiceError(sttRes.error, 'dashscope') : ''
      const ttsErr = ttsRes && !ttsRes.ok ? this._explainVoiceError(ttsRes.error, 'dashscope') : ''

      if (sttRes && ttsRes) {
        if (sttRes.ok && ttsRes.ok) {
          return {
            ok: true,
            provider,
            latencyMs: Math.max(sttRes.latencyMs || 0, ttsRes.latencyMs || 0),
            audioBase64: ttsRes.audioBase64 || '',
            mimeType: ttsRes.mimeType || 'audio/wav',
            asrOk: true,
            ttsOk: true,
            summary: `听写连通 (${sttRes.latencyMs}ms) · 播报连通 (${ttsRes.latencyMs}ms)`,
          }
        }
        if (sttRes.ok && !ttsRes.ok) {
          return {
            ok: false,
            partialOk: true,
            provider,
            latencyMs: sttRes.latencyMs || 0,
            asrOk: true,
            ttsOk: false,
            error: ttsErr,
            summary: `听写连通 (${sttRes.latencyMs}ms)，但播报失败：${ttsErr}`,
          }
        }
        const combinedErr = ttsRes.ok
          ? sttErr
          : `听写失败：${sttErr}${ttsErr ? `；播报失败：${ttsErr}` : ''}`
        return {
          ok: false,
          partialOk: Boolean(ttsRes.ok),
          provider,
          latencyMs: Math.max(sttRes.latencyMs || 0, ttsRes.latencyMs || 0),
          asrOk: false,
          ttsOk: Boolean(ttsRes.ok),
          audioBase64: ttsRes.ok ? (ttsRes.audioBase64 || '') : '',
          mimeType: ttsRes.ok ? (ttsRes.mimeType || 'audio/wav') : '',
          error: combinedErr,
          summary: ttsRes.ok
            ? `播报连通 (${ttsRes.latencyMs}ms)，但听写失败：${sttErr}`
            : combinedErr,
        }
      }
      if (ttsRes) {
        return {
          ok: ttsRes.ok,
          provider,
          model: ttsRes.model,
          latencyMs: ttsRes.latencyMs,
          audioBase64: ttsRes.audioBase64 || '',
          mimeType: ttsRes.mimeType || 'audio/wav',
          error: ttsErr || undefined,
          summary: ttsRes.ok ? `百炼播报连通正常 (${ttsRes.latencyMs}ms)` : ttsErr,
        }
      }
      return {
        ...sttRes,
        error: sttErr || undefined,
        summary: sttRes?.ok ? sttRes.summary : sttErr,
      }
    }

    if (provider === 'deepgram') {
      const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
      const probeRes = await probeStreamingCredential(cred, {
        ...(this.connectWs ? { connectWs: this.connectWs } : {}),
        now: this.now,
      })
      const niceErr = probeRes.ok ? '' : this._explainVoiceError(probeRes.error, provider)
      return {
        ...probeRes,
        error: niceErr || undefined,
        summary: probeRes.ok ? probeRes.summary : niceErr,
      }
    }

    if (provider === 'volcengine_asr') {
      const resId = String(cred.resourceId || 'volc.bigasr.auc_turbo').trim() || 'volc.bigasr.auc_turbo'
      let asrRes
      if (resId.toLowerCase().includes('.sauc') || String(cred.baseUrl || '').toLowerCase().includes('/sauc/')) {
        const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
        asrRes = await probeStreamingCredential(cred, {
          ...(this.connectWs ? { connectWs: this.connectWs } : {}),
          now: this.now,
        })
      } else {
        const silentWav = encodePcm16ToWav(Buffer.alloc(16000 * 2 * 0.3), 16000, 1)
        asrRes = await this.runSingleStt(
          { provider, credId: cred.id, model: resId },
          { audioBase64: silentWav.toString('base64'), mimeType: 'audio/wav', credOverride: cred },
        )
      }
      const asrErr = asrRes.ok ? '' : this._explainVoiceError(asrRes.error, 'volcengine_asr')

      // Optional paired TTS check when configuring Volcengine ASR + TTS together in the editor
      if (draft && draft.alsoTestTts) {
        const ttsCred = {
          ...cred,
          id: `${cred.id}_tts`,
          provider: 'volcengine_tts',
          baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
          resourceId: String(draft.pairedTtsResourceId || 'seed-tts-2.0').trim() || 'seed-tts-2.0',
          defaultVoice: String(draft.pairedTtsVoice || 'zh_female_vv_uranus_bigtts').trim() || 'zh_female_vv_uranus_bigtts',
        }
        const ttsRes = await this.runTts({
          text: '测试成功',
          stageOverride: {
            provider: 'volcengine_tts',
            credId: ttsCred.id,
            model: ttsCred.resourceId,
            voice: ttsCred.defaultVoice,
          },
          credOverride: ttsCred,
        })
        const ttsErr = ttsRes.ok ? '' : this._explainVoiceError(ttsRes.error, 'volcengine_tts')
        if (asrRes.ok && ttsRes.ok) {
          return {
            ok: true,
            provider,
            latencyMs: asrRes.latencyMs,
            audioBase64: ttsRes.audioBase64 || '',
            mimeType: ttsRes.mimeType || 'audio/mpeg',
            asrOk: true,
            ttsOk: true,
            summary: `听写连通 (${asrRes.latencyMs}ms) · 播报连通 (${ttsRes.latencyMs}ms)`,
          }
        }
        if (asrRes.ok && !ttsRes.ok) {
          return {
            ok: false,
            partialOk: true,
            provider,
            latencyMs: asrRes.latencyMs,
            asrOk: true,
            ttsOk: false,
            error: ttsErr,
            summary: `听写连通 (${asrRes.latencyMs}ms)，但播报失败：${ttsErr}`,
          }
        }
        return {
          ok: false,
          provider,
          latencyMs: asrRes.latencyMs,
          asrOk: false,
          ttsOk: Boolean(ttsRes.ok),
          error: asrErr,
          summary: ttsRes.ok
            ? `播报连通 (${ttsRes.latencyMs}ms)，但听写失败：${asrErr}`
            : `听写失败：${asrErr}`,
        }
      }

      return {
        ...asrRes,
        error: asrErr || undefined,
        summary: asrRes.ok
          ? `听写连通正常 (${asrRes.latencyMs}ms${asrRes.silence ? ' · 静音校验通过' : ''})`
          : asrErr,
      }
    }

    if (provider === 'volcengine_tts') {
      const ttsModel = cred.resourceId || 'seed-tts-2.0'
      const isV3 = /3\.0/i.test(ttsModel) || /voice\.cn-beijing\.volces\.com|text-to-speech/i.test(cred.baseUrl || '')
      const res = await this.runTts({
        text: '测试成功',
        stageOverride: {
          provider,
          credId: cred.id,
          model: ttsModel,
          voice: cred.defaultVoice || (isV3 ? 'multi_female_tuanzi_v3_uranus_bigtts' : 'zh_female_vv_uranus_bigtts'),
        },
        credOverride: cred,
      })
      const niceErr = res.ok ? '' : this._explainVoiceError(res.error, isV3 ? 'volcengine_tts_v3' : 'volcengine_tts')
      return {
        ok: res.ok,
        provider,
        model: res.model,
        latencyMs: res.latencyMs,
        byteLength: res.byteLength || 0,
        audioBase64: res.audioBase64 || '',
        mimeType: res.mimeType || 'audio/mpeg',
        error: niceErr || undefined,
        summary: res.ok
          ? `播报连通正常 (${res.latencyMs}ms · ${Math.max(1, Math.round((res.byteLength || 0) / 1024))} KB)`
          : niceErr,
      }
    }

    if (stage === 'tts') {
      const res = await this.runTts({
        text: '测试成功',
        stageOverride: {
          provider,
          credId: cred.id,
          model: cred.defaultModel || (provider === 'gemini' ? 'gemini-2.5-flash-preview-tts' : 'gpt-4o-mini-tts'),
          voice: cred.defaultVoice || (provider === 'gemini' ? 'Kore' : 'alloy'),
        },
        credOverride: cred,
      })
      const niceErr = res.ok ? '' : this._explainVoiceError(res.error, provider)
      return {
        ok: res.ok,
        provider,
        model: res.model,
        latencyMs: res.latencyMs,
        byteLength: res.byteLength || 0,
        audioBase64: res.audioBase64 || '',
        mimeType: res.mimeType || 'audio/mpeg',
        error: niceErr || undefined,
        summary: res.ok ? `播报连通正常 (${res.latencyMs}ms)` : niceErr,
      }
    }

    // Brain / general connectivity probe (Gemini or OpenAI-compatible)
    const model = cred.defaultModel || (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')
    const res = await this._callBrainModel(
      { provider, credId: cred.id, model, thinkingLevel: 'off', maxTokens: 48 },
      {
        systemPrompt: '只返回 JSON：{"ok":true,"spokenReply":"ok"}',
        userText: 'ping',
        credOverride: cred,
      },
    )
    const niceErr = res.ok ? '' : this._explainVoiceError(res.error, provider)
    return {
      ok: res.ok,
      provider,
      model: res.model || model,
      latencyMs: res.latencyMs,
      error: niceErr || undefined,
      summary: res.ok ? `连通正常 (${res.latencyMs}ms · ${res.model || model})` : niceErr,
    }
  },

  _classifyDiscoveredModelKind(modelId = '') {
    const m = String(modelId || '').toLowerCase()
    if (/realtime|omni|seeduplex/i.test(m)) return 'realtime'
    if (/transcribe|whisper|sauc|bigasr|seedasr|\basr\b|sensevoice|nova-[23]/i.test(m)) return 'stt'
    if (/\btts\b|speech|cosyvoice|seed-tts|fish-speech/i.test(m)) return 'tts'
    return 'brain'
  },

  async fetchProviderModels({ credId = '', draft = null } = {}) {
    let cred = null
    if (draft && typeof draft === 'object') {
      const resolved = this._resolveDraftTestCred(draft)
      if (!resolved.ok) return { ok: false, error: resolved.error, models: [] }
      cred = resolved.cred
    } else {
      cred = this.vault.resolveCredential({ credId })
    }
    if (!cred) {
      return { ok: false, error: '请先填写密钥或选择提供商', models: [] }
    }
    const provider = String(cred.provider || '').toLowerCase()

    if (provider === 'volcengine_voice' || provider === 'volcengine_asr' || provider === 'volcengine_tts') {
      const suggested = []
      if (provider !== 'volcengine_tts') {
        suggested.push(
          { model: 'volc.seedasr.sauc.duration', label: '豆包流式识别 2.0', kind: 'stt', voice: '' },
          { model: 'volc.seedasr.auc', label: '豆包录音识别 2.0', kind: 'stt', voice: '' },
        )
      }
      if (provider !== 'volcengine_asr') {
        suggested.push(
          { model: 'doubao-seed-tts-3.0', label: '豆包合成 3.0 (团子)', kind: 'tts', voice: 'multi_female_tuanzi_v3_uranus_bigtts' },
          { model: 'seed-tts-2.0', label: '豆包合成 2.0 (vv)', kind: 'tts', voice: 'zh_female_vv_uranus_bigtts' },
        )
      }
      if (provider === 'volcengine_voice') {
        suggested.push(
          { model: 'doubao-seeduplex', label: '豆包 Seeduplex (预留)', kind: 'realtime', voice: '' },
        )
      }
      return {
        ok: true,
        source: 'curated',
        note: '火山豆包语音无在线拉取列表接口，已填入当前官方推荐模型（全部可自由修改）',
        models: suggested,
      }
    }

    if (provider === 'deepgram') {
      return {
        ok: true,
        source: 'curated',
        note: '已填入 Deepgram 常用流式模型（全部可自由修改）',
        models: [
          { model: 'nova-3', label: 'Nova-3 多语种流式', kind: 'stt', voice: '' },
          { model: 'nova-2', label: 'Nova-2 流式', kind: 'stt', voice: '' },
        ],
      }
    }

    if (provider === 'gemini') {
      const base = String(cred.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')
      const url = `${base}/models`
      try {
        const resp = await fetchWithTimeout(this.fetch, url, {
          method: 'GET',
          headers: { 'x-goog-api-key': cred.apiKey },
        }, 12_000)
        const data = await resp.json().catch(() => null)
        if (!resp.ok || !Array.isArray(data?.models)) {
          return { ok: false, error: `拉取失败 (HTTP ${resp.status})`, models: [] }
        }
        const picked = []
        for (const item of data.models) {
          const rawName = String(item?.name || '').replace(/^models\//, '').trim()
          if (!rawName || !/gemini/i.test(rawName)) continue
          const kind = /tts/i.test(rawName) ? 'tts' : 'brain'
          picked.push({
            model: rawName,
            label: String(item?.displayName || rawName).slice(0, 60),
            kind,
            voice: kind === 'tts' ? 'Kore' : '',
          })
          if (picked.length >= 24) break
        }
        return { ok: true, source: 'remote', note: `已从 Gemini 拉取 ${picked.length} 个模型`, models: picked }
      } catch (err) {
        return { ok: false, error: `拉取模型失败：${formatFetchError(err)}`, models: [] }
      }
    }

    // OpenAI-compatible or DashScope compatible-mode /models endpoint
    const base = normalizeOpenAiCompatBaseUrl(
      cred.baseUrl || (provider === 'dashscope' ? 'https://dashscope.aliyuncs.com/compatible-mode/v1' : 'https://api.openai.com/v1'),
    )
    const url = `${base}/models`
    try {
      const resp = await fetchWithTimeout(
        this.fetch,
        url,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${cred.apiKey}` },
        },
        12_000,
      )
      const data = await resp.json().catch(() => null)
      const rawList = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : null)
      if (!resp.ok || !rawList) {
        return {
          ok: false,
          error: `拉取模型列表失败 (HTTP ${resp.status})，可直接点「+ 添加模型」手动填写`,
          models: [],
        }
      }
      const out = []
      const seen = new Set()
      for (const item of rawList) {
        const id = String(typeof item === 'string' ? item : (item?.id || item?.name || '')).trim()
        if (!id || seen.has(id.toLowerCase())) continue
        seen.add(id.toLowerCase())
        const kind = this._classifyDiscoveredModelKind(id)
        out.push({
          model: id,
          label: id,
          kind,
          voice: kind === 'tts'
            ? (provider === 'dashscope' ? 'Cherry' : 'alloy')
            : kind === 'realtime'
              ? (provider === 'dashscope' ? 'Tina' : 'shimmer')
              : '',
        })
        if (out.length >= 40) break
      }
      return {
        ok: true,
        source: 'remote',
        note: `已从服务端拉取 ${out.length} 个可用模型`,
        models: out,
      }
    } catch (err) {
      return {
        ok: false,
        error: `拉取模型列表异常：${formatFetchError(err)}`,
        models: [],
      }
    }
  }

  /**
   * Fixed, zero-side-effect end-to-end pipeline health check for the AI Voice Control Center.
   * Never dispatches commands to connected Macs; verifies real connectivity + latency + safety guard.
   */,

  async runPipelineHealthCheck({ profileId = '', lang = 'zh' } = {}) {
    const isEn = String(lang || '').toLowerCase().startsWith('en')
    const prefs = this.vault?.state?.prefs || {}
    const mode = String(prefs.voiceMode || 'pipeline').toLowerCase() === 'realtime' ? 'realtime' : 'pipeline'

    if (mode === 'realtime') {
      const { resolveVoiceStreamPlan, probeStreamingCredential } = await import('../voice-stream-gateway.js')
      const plan = resolveVoiceStreamPlan(this.vault, { requestedMode: 'realtime', profileId })
      const steps = []
      if (!plan.supported || !plan.cred) {
        steps.push({
          key: 'realtime',
          title: '全双工实时通道',
          ok: false,
          warn: false,
          latencyMs: 0,
          detail: plan.reason || '未配置支持端到端实时通话的密钥',
          credId: prefs.realtimeCredId || '',
        })
      } else {
        const probeRes = await probeStreamingCredential(plan.cred, {
          modelOverride: plan.model,
          ...(this.connectWs ? { connectWs: this.connectWs } : {}),
          now: this.now,
        })
        const niceErr = probeRes.ok ? '' : this._explainVoiceError(probeRes.error, plan.cred.provider)
        steps.push({
          key: 'realtime',
          title: probeRes.ok ? '全双工实时通道握手正常' : '全双工实时通道连接失败',
          ok: Boolean(probeRes.ok),
          warn: false,
          latencyMs: Number(probeRes.latencyMs) || 0,
          detail: probeRes.ok ? `${plan.providerLabel} · ${plan.model}` : (niceErr || probeRes.summary || '握手失败'),
          credId: plan.cred.id,
        })
      }
      const guardMounted = Boolean(this.pinStore && this.draftManager)
      steps.push({
        key: 'guard',
        title: '电脑操控与 3 位确认码已挂载',
        ok: guardMounted,
        warn: false,
        latencyMs: 0,
        badgeText: guardMounted ? '已保护' : '异常',
        detail: prefs.l2Policy === 'screen_only'
          ? '高危操作仅允许点手机屏幕确认'
          : '高危操作强制触发 3 位语音确认码护栏',
        credId: '',
      })
      return {
        ok: steps.every(s => s.ok),
        mode: 'realtime',
        steps,
        audioBase64: '',
        mimeType: '',
      }
    }

    const profile = this._resolveEffectiveProfile(profileId, null)
    const steps = []
    let audioBase64 = ''
    let mimeType = ''

    // 1. Ear (STT)
    const sttStage = profile?.stt || { provider: 'native' }
    if (!sttStage.provider || sttStage.provider === 'native') {
      steps.push({
        key: 'stt',
        title: '听：手机自带听写',
        ok: true,
        warn: true,
        latencyMs: 0,
        badgeText: '本机',
        detail: '无需 Key，切豆包流式 / 百炼 / Deepgram 可开启边说边出字幕',
        credId: '',
      })
    } else {
      const sttCred = this.vault.resolveCredential({ provider: sttStage.provider, credId: sttStage.credId })
      if (!sttCred) {
        steps.push({
          key: 'stt',
          title: '听：语音识别密钥缺失',
          ok: false,
          warn: false,
          latencyMs: 0,
          detail: '请在 AI 模型库检查该听写提供商',
          credId: '',
        })
      } else {
        const resModel = String(sttStage.model || sttCred.resourceId || sttCred.defaultModel || '').trim()
        const isStreaming =
          sttCred.provider === 'dashscope'
          || sttCred.provider === 'deepgram'
          || ((sttCred.provider === 'volcengine_asr' || sttCred.provider === 'volcengine_voice')
            && (resModel.toLowerCase().includes('.sauc') || String(sttCred.baseUrl || '').toLowerCase().includes('/sauc/')))
        if (isStreaming) {
          const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
          const probe = await probeStreamingCredential(sttCred, {
            modelOverride: resModel,
            ...(this.connectWs ? { connectWs: this.connectWs } : {}),
            now: this.now,
          })
          const niceErr = probe.ok ? '' : this._explainVoiceError(probe.error, sttCred.provider)
          steps.push({
            key: 'stt',
            title: probe.ok ? '听：实时听写握手正常' : '听：实时听写握手失败',
            ok: Boolean(probe.ok),
            warn: false,
            latencyMs: Number(probe.latencyMs) || 0,
            detail: probe.ok ? `${sttCred.label} · ${probe.model || resModel}` : (niceErr || probe.summary),
            credId: sttCred.id,
          })
        } else if (sttCred.provider === 'openai_compat' && /^https:\/\/api\.openai\.com\b/i.test(String(sttCred.baseUrl || ''))) {
          const { probeStreamingCredential } = await import('../voice-stream-gateway.js')
          const probe = await probeStreamingCredential(sttCred, {
            modelOverride: 'intent=transcription',
            ...(this.connectWs ? { connectWs: this.connectWs } : {}),
            now: this.now,
          })
          const niceErr = probe.ok ? '' : this._explainVoiceError(probe.error, sttCred.provider)
          steps.push({
            key: 'stt',
            title: probe.ok ? '听：OpenAI 实时听写正常' : '听：OpenAI 实时听写失败',
            ok: Boolean(probe.ok),
            warn: false,
            latencyMs: Number(probe.latencyMs) || 0,
            detail: probe.ok ? `${sttCred.label} · 实时转录通道` : (niceErr || probe.summary),
            credId: sttCred.id,
          })
        } else {
          const silentWav = encodePcm16ToWav(Buffer.alloc(16000 * 2 * 0.3), 16000, 1)
          const sttRes = await this.runSingleStt(sttStage, {
            audioBase64: silentWav.toString('base64'),
            mimeType: 'audio/wav',
            credOverride: sttCred,
          })
          const niceErr = sttRes.ok ? '' : this._explainVoiceError(sttRes.error, sttCred.provider)
          steps.push({
            key: 'stt',
            title: sttRes.ok ? '听：录音识别正常（非流式）' : '听：识别接口异常',
            ok: Boolean(sttRes.ok),
            warn: Boolean(sttRes.ok),
            latencyMs: Number(sttRes.latencyMs) || 0,
            detail: sttRes.ok ? `${sttCred.label} · 换流式模型可边说边出字幕` : niceErr,
            credId: sttCred.id,
          })
        }
      }
    }

    // 2. Brain (LLM)
    const brainStage = profile?.brain || { provider: 'native' }
    if (!brainStage.provider || brainStage.provider === 'native') {
      steps.push({
        key: 'brain',
        title: '想：本地基础口令',
        ok: true,
        warn: false,
        latencyMs: 0,
        badgeText: '本机',
        detail: '支持基础快捷口令；绑定任意大模型即可自然对话',
        credId: '',
      })
    } else {
      const brainCred = this.vault.resolveCredential({ provider: brainStage.provider, credId: brainStage.credId })
      if (!brainCred) {
        steps.push({
          key: 'brain',
          title: '想：语言模型密钥缺失',
          ok: false,
          warn: false,
          latencyMs: 0,
          detail: '请在 AI 模型库检查该语言模型提供商',
          credId: '',
        })
      } else {
        const model = brainStage.model || brainCred.defaultModel || (brainCred.provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')
        const bRes = await this._callBrainModel(
          { provider: brainCred.provider, credId: brainCred.id, model, thinkingLevel: 'off', maxTokens: 32 },
          {
            systemPrompt: '只返回 JSON：{"ok":true,"spokenReply":"ok"}',
            userText: 'ping',
            credOverride: brainCred,
          },
        )
        const niceErr = bRes.ok ? '' : this._explainVoiceError(bRes.error, brainCred.provider)
        steps.push({
          key: 'brain',
          title: bRes.ok ? '想：大脑安全试答正常' : '想：大脑接口调用失败',
          ok: Boolean(bRes.ok),
          warn: false,
          latencyMs: Number(bRes.latencyMs) || 0,
          detail: bRes.ok ? `${brainCred.label} · ${bRes.model || model}` : niceErr,
          credId: brainCred.id,
        })
      }
    }

    // 3. Mouth (TTS)
    const ttsStage = profile?.tts || { provider: 'native' }
    if (!ttsStage.provider || ttsStage.provider === 'native') {
      steps.push({
        key: 'tts',
        title: '说：手机自带播报',
        ok: true,
        warn: false,
        latencyMs: 0,
        badgeText: '本机',
        detail: '系统朗读可用，切豆包 / OpenAI 音色更自然',
        credId: '',
      })
    } else {
      const ttsCred = this.vault.resolveCredential({ provider: ttsStage.provider, credId: ttsStage.credId })
      if (!ttsCred) {
        steps.push({
          key: 'tts',
          title: '说：语音合成密钥缺失',
          ok: false,
          warn: false,
          latencyMs: 0,
          detail: '请在 AI 模型库检查该语音合成提供商',
          credId: '',
        })
      } else {
        const ttsRes = await this.runTts({
          text: isEn ? 'Voice control pipeline health check passed.' : '语音中控台链路体检正常。',
          stageOverride: ttsStage,
          credOverride: ttsCred,
        })
        const niceErr = ttsRes.ok
          ? ''
          : this._explainVoiceError(ttsRes.error, /3\.0/i.test(String(ttsStage.model || ttsCred.resourceId || '')) ? 'volcengine_tts_v3' : ttsCred.provider)
        if (ttsRes.ok && ttsRes.audioBase64) {
          audioBase64 = ttsRes.audioBase64
          mimeType = ttsRes.mimeType || 'audio/mpeg'
        }
        steps.push({
          key: 'tts',
          title: ttsRes.ok ? '说：音色试听已就绪' : '说：语音合成失败',
          ok: Boolean(ttsRes.ok),
          warn: false,
          latencyMs: Number(ttsRes.latencyMs) || 0,
          detail: ttsRes.ok ? `${ttsCred.label} · ${ttsRes.voice || ttsStage.voice || '默认音色'}` : niceErr,
          credId: ttsCred.id,
        })
      }
    }

    return {
      ok: steps.every(s => s.ok),
      mode: 'pipeline',
      steps,
      audioBase64,
      mimeType,
    }
  },
}
