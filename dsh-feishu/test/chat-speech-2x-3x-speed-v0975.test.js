import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  SPEECH_RATES,
  createChatSpeechController,
} from '../../hub/web/src/chat/chat-speech-controller.js'
import { parsePlaybackControlFastPath } from '../../hub/voice-harness.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import { VoiceCopilotEngine } from '../../hub/voice-copilot.js'
import { WalkSpeechPlayer } from '../../hub/web/src/voice/walkAudio.ts'

function createMemStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

test('Chat speech controller supports 1x/1.25x/1.5x/2x/3x cycling, persistence, and zero-restart live cloud rate updates', () => {
  assert.deepEqual(SPEECH_RATES, [1, 1.25, 1.5, 2, 3])

  const storage = createMemStorage({ dsh_tts_rate: '2' })
  let speakCalls = 0
  let stopCalls = 0
  const speakRates = []
  const liveRates = []
  let nowMs = 10000

  const winStub = {
    speechSynthesis: { getVoices: () => [], cancel() {} },
    SpeechSynthesisUtterance: class { constructor(t) { this.text = t } },
    __dshVoiceByokCanSpeak: () => true,
    __dshVoiceByokSpeak: (_txt, _onDone, opts) => {
      speakCalls += 1
      speakRates.push(opts?.rate)
      return true
    },
    __dshVoiceByokSetRate: rate => {
      liveRates.push(rate)
      return true
    },
    __dshVoiceByokStopSpeak: () => { stopCalls += 1 },
  }

  const ctrl = createChatSpeechController({
    getActiveSessionId: () => 'sess-speed',
    getLastRenderedAssistantTexts: () => ({
      0: '第一句用于测试二倍速和三倍速播报。第二句用于验证中途无卡顿平滑变速。',
    }),
    windowRef: winStub,
    documentRef: null,
    navigatorRef: null,
    storage,
    now: () => nowMs,
  })

  // Restores saved 2x rate on startup
  assert.equal(ctrl.activeSpeechState.rate, 2)

  ctrl.toggleSpeakAssistantReply(0)
  assert.equal(ctrl.activeSpeechState.playing, true)
  assert.equal(ctrl.activeSpeechState.usingCloudTts, true)
  assert.equal(speakCalls, 1)
  assert.deepEqual(speakRates, [2])
  const stopCallsBeforeCycle = stopCalls

  // Cycle 2x -> 3x -> 1x -> 1.25x -> 1.5x -> 2x live without restarting cloud TTS
  nowMs += 1500
  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 3)
  assert.equal(storage.getItem('dsh_tts_rate'), '3')

  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 1)

  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 1.25)

  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 1.5)

  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 2)

  assert.equal(speakCalls, 1, 'live cloud TTS rate updates must NOT abort/re-fetch active playback')
  assert.equal(stopCalls, stopCallsBeforeCycle)
  assert.deepEqual(liveRates, [3, 1, 1.25, 1.5, 2])
})

test('Chat speech controller falls back to clean restart from resume offset when live rate update returns false', () => {
  const storage = createMemStorage({ dsh_tts_rate: '1.5' })
  const spokenSegments = []
  let nowMs = 50000

  const winStub = {
    speechSynthesis: { getVoices: () => [], cancel() {} },
    SpeechSynthesisUtterance: class { constructor(t) { this.text = t } },
    __dshVoiceByokCanSpeak: () => true,
    __dshVoiceByokSpeak: (txt, _onDone, opts) => {
      spokenSegments.push({ txt, rate: opts?.rate })
      return true
    },
    __dshVoiceByokSetRate: () => false,
    __dshVoiceByokStopSpeak: () => {},
  }

  const ctrl = createChatSpeechController({
    getActiveSessionId: () => 'sess-fallback',
    getLastRenderedAssistantTexts: () => ({
      0: '这里有一段足够长的中文测试文本用来确认当底层播放器不支持热变速时能够从当前进度自然续播而不是从头重播。',
    }),
    windowRef: winStub,
    documentRef: null,
    navigatorRef: null,
    storage,
    now: () => nowMs,
  })

  ctrl.toggleSpeakAssistantReply(0)
  assert.equal(spokenSegments.length, 1)
  assert.equal(spokenSegments[0].rate, 1.5)

  nowMs += 3000
  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 2)
  assert.equal(spokenSegments.length, 2)
  assert.equal(spokenSegments[1].rate, 2)
  assert.ok(
    spokenSegments[1].txt.length < spokenSegments[0].txt.length,
    'fallback restart must advance past already-spoken characters',
  )
})

test('Voice TTS driver clamps upstream cloud speed cleanly at 2.0 and reports exact appliedSpeed for 3x client residual playback', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tts-speed-'))
  try {
    const vault = new VoiceVault({
      vaultFile: path.join(tmpDir, 'vault.json'),
      secret: 'test-secret-key-for-speed-v0975',
    })
    await vault.init()
    const volc3Cred = (await vault.upsertCredential({
      provider: 'volcengine_voice',
      label: 'Volc 3.0',
      apiKey: 'ak-v3-test',
    })).credential
    const volc2Cred = (await vault.upsertCredential({
      provider: 'volcengine_tts',
      label: 'Volc 2.0',
      appId: '123456',
      accessToken: 'tok-v2-test',
      resourceId: 'seed-tts-2.0',
    })).credential
    const geminiCred = (await vault.upsertCredential({
      provider: 'gemini',
      label: 'Gemini TTS',
      apiKey: 'gem-test',
    })).credential
    const openaiCred = (await vault.upsertCredential({
      provider: 'openai_compat',
      label: 'OpenAI TTS',
      apiKey: 'oai-test',
    })).credential

    // Vault accepts 3.0 speechRate without resetting to 1.0
    const updatedPrefs = await vault.updatePrefs({ speechRate: 3.0 })
    assert.equal(updatedPrefs.prefs.speechRate, 3.0)

    const capturedBodies = []
    const mockFetch = async (url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}'))
      capturedBodies.push({ url, body: parsed })
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({
          candidates: [{
            content: {
              parts: [{
                inlineData: {
                  mimeType: 'audio/L16;codec=pcm;rate=24000',
                  data: Buffer.from([0, 0, 1, 0, 2, 0, 3, 0]).toString('base64'),
                },
              }],
            },
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      })
    }

    const copilot = new VoiceCopilotEngine({ vault, fetchImpl: mockFetch })

    // 1. Volcengine Seed-TTS 3.0 at 3x -> upstream speed clamped to 2.0, appliedSpeed: 2.0
    const rV3 = await copilot.runTts({
      text: '测试三倍速播报',
      speed: 3.0,
      stageOverride: { provider: 'volcengine_voice', credId: volc3Cred.id, model: 'doubao-seed-tts-3.0' },
    })
    assert.equal(rV3.ok, true)
    assert.equal(rV3.appliedSpeed, 2.0)
    assert.equal(capturedBodies[0].body.voice_settings.speed, 2.0)

    // 2. Volcengine Seed-TTS 2.0 at 1.5x -> speech_rate = 50, appliedSpeed: 1.5
    const rV2a = await copilot.runTts({
      text: '测试一点五倍速',
      speed: 1.5,
      stageOverride: { provider: 'volcengine_tts', credId: volc2Cred.id, model: 'seed-tts-2.0' },
    })
    assert.equal(rV2a.ok, true)
    assert.equal(rV2a.appliedSpeed, 1.5)
    assert.equal(capturedBodies[1].body.req_params.audio_params.speech_rate, 50)

    // 3. Volcengine Seed-TTS 2.0 at 3x -> speech_rate = 100 (2.0x max), appliedSpeed: 2.0
    const rV2b = await copilot.runTts({
      text: '测试火山二代三倍速',
      speed: 3.0,
      stageOverride: { provider: 'volcengine_tts', credId: volc2Cred.id, model: 'seed-tts-2.0' },
    })
    assert.equal(rV2b.ok, true)
    assert.equal(rV2b.appliedSpeed, 2.0)
    assert.equal(capturedBodies[2].body.req_params.audio_params.speech_rate, 100)

    // 4. Gemini TTS at 3x -> always reports appliedSpeed: 1.0 so client multiplies by 3.0x
    const rGem = await copilot.runTts({
      text: 'Gemini speed check',
      speed: 3.0,
      stageOverride: { provider: 'gemini', credId: geminiCred.id },
    })
    assert.equal(rGem.ok, true)
    assert.equal(rGem.appliedSpeed, 1.0)

    // 5. OpenAI-compat TTS at 3x -> capped to 2.0 upstream, appliedSpeed: 2.0
    const rOai = await copilot.runTts({
      text: 'OpenAI speed check',
      speed: 3.0,
      stageOverride: { provider: 'openai_compat', credId: openaiCred.id },
    })
    assert.equal(rOai.ok, true)
    assert.equal(rOai.appliedSpeed, 2.0)
    assert.equal(capturedBodies[4].body.speed, 2.0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('WalkSpeechPlayer prevents double speed multiplication, applies residual 1.5x for 3x on iOS shell 1.2, and updates active HTMLAudioElement live', async () => {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevAudio = globalThis.Audio
  const prevCreateObj = URL.createObjectURL
  const prevRevokeObj = URL.revokeObjectURL

  const createdAudios = []
  let nativePlayCalls = 0
  let resolveCurrentAudio = null

  class MockAudio {
    constructor(src = '') {
      this.src = src
      this.playbackRate = 1
      this.defaultPlaybackRate = 1
      this.preservesPitch = false
      this.webkitPreservesPitch = false
      this.muted = false
      this.volume = 1
      this.paused = true
      createdAudios.push(this)
    }
    play() {
      this.paused = false
      return new Promise(resolve => {
        resolve()
        resolveCurrentAudio = () => {
          this.paused = true
          this.onended?.()
        }
      })
    }
    pause() {
      this.paused = true
    }
  }

  try {
    globalThis.window = {
      __dshNativeAudio: {
        platform: 'ios-native',
        version: '1.2.0',
        playBase64Audio: async () => {
          nativePlayCalls += 1
          return true
        },
        stopPlayback: async () => true,
      },
    }
    globalThis.document = { visibilityState: 'visible' }
    globalThis.Audio = MockAudio
    URL.createObjectURL = () => 'blob:mock-audio'
    URL.revokeObjectURL = () => {}

    const player = new WalkSpeechPlayer()
    const fetchRates = []
    const sampleB64 = Buffer.from([1, 2, 3, 4]).toString('base64')

    const playPromise = player.speakChunksProgressive(['第一句测试', '第二句测试'], {
      useCloudTts: true,
      speechRate: 3.0,
      preferHtmlAudio: true,
      fetchTts: async (_text, _signal, liveRate) => {
        fetchRates.push(liveRate)
        return { ok: true, audioBase64: sampleB64, mimeType: 'audio/mpeg', appliedSpeed: Math.min(2.0, liveRate) }
      },
    })

    // Wait microtasks for chunk 0 to start playing via HTMLAudioElement (bypassing iOS 1.2 nativeBridge)
    await new Promise(r => setTimeout(r, 10))
    assert.equal(nativePlayCalls, 0, 'foreground chat TTS at 3x on iOS 1.2 must use HTMLAudioElement for true pitch-preserved 3x')
    assert.equal(createdAudios.length, 1)
    assert.equal(createdAudios[0].preservesPitch, true)
    assert.equal(createdAudios[0].playbackRate, 1.5, '3.0x target / 2.0x server appliedSpeed = 1.5x exact residual multiplier')
    assert.equal(createdAudios[0].defaultPlaybackRate, 1.5)
    assert.equal(player.canChangeRateLive(), true)

    // Switch live mid-sentence to 2.0x -> exact 1.0x multiplier (zero double-speed!)
    player.setPlaybackRate(2.0)
    assert.equal(createdAudios[0].playbackRate, 1.0)
    assert.equal(createdAudios[0].defaultPlaybackRate, 1.0)

    // Finish chunk 0 and chunk 1
    resolveCurrentAudio?.()
    await new Promise(r => setTimeout(r, 10))
    resolveCurrentAudio?.()
    await playPromise

    assert.equal(fetchRates[0], 3.0)
    assert.equal(createdAudios.length, 2)
    assert.equal(createdAudios[1].playbackRate, 1.0, 'chunk 1 must play at exact 2.0x without double multiplication')

    // In background (lock screen), nativeBridge must still be used so background audio stays alive
    globalThis.document = { visibilityState: 'hidden' }
    await player.speakChunksProgressive(['后台播报'], {
      useCloudTts: true,
      speechRate: 3.0,
      preferHtmlAudio: true,
      fetchTts: async (_text, _signal, liveRate) => ({
        ok: true,
        audioBase64: sampleB64,
        mimeType: 'audio/mpeg',
        appliedSpeed: Math.min(2.0, liveRate),
      }),
    })
    assert.equal(nativePlayCalls, 1, 'lock-screen / hidden tab must route to nativeBridge')
  } finally {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
    globalThis.Audio = prevAudio
    URL.createObjectURL = prevCreateObj
    URL.revokeObjectURL = prevRevokeObj
  }
})

test('Voice harness fast path recognizes 2.5x/3x Chinese & English speed commands and clamps at 3x', () => {
  assert.equal(parsePlaybackControlFastPath('3倍速', 1.5, 'zh')?.speechRate, 3.0)
  assert.equal(parsePlaybackControlFastPath('调到三倍速', 1.0, 'zh')?.speechRate, 3.0)
  assert.equal(parsePlaybackControlFastPath('2.5倍速', 1.0, 'zh')?.speechRate, 2.5)
  assert.equal(parsePlaybackControlFastPath('set speed to 3x', 1.5, 'en')?.speechRate, 3.0)

  const stepFrom2 = parsePlaybackControlFastPath('再快一点', 2.0, 'zh')
  assert.equal(stepFrom2?.speechRate, 2.25)

  const atMaxZh = parsePlaybackControlFastPath('再快一点', 3.0, 'zh')
  assert.equal(atMaxZh?.speechRate, 3.0)
  assert.match(atMaxZh?.spokenReply || '', /3 倍速/)

  const atMaxEn = parsePlaybackControlFastPath('faster', 3.0, 'en')
  assert.equal(atMaxEn?.speechRate, 3.0)
  assert.match(atMaxEn?.spokenReply || '', /maximum 3x speed/i)
})
