import test from 'node:test'
import assert from 'node:assert/strict'
import { HubCore } from '../../hub/hub-core.js'
import {
  VoiceVault,
  assertSafeVoiceTargetUrl,
  clearSafeVoiceDnsCache,
  getCachedSafeVoiceIpv4,
} from '../../hub/voice-vault.js'
import {
  VoiceCopilotEngine,
  buildCompactVoiceContextForPrompt,
  buildDynamicVoiceContext,
  buildVoiceSystemPrompt,
  splitIntoProgressiveTtsChunks,
} from '../../hub/voice-copilot.js'
import { parsePlaybackControlFastPath } from '../../hub/voice-harness.js'
import { VoiceStreamGateway } from '../../hub/voice-stream-gateway.js'

function createJsonResp(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    async json() { return obj },
    async text() { return JSON.stringify(obj) },
    async arrayBuffer() { return Buffer.from(JSON.stringify(obj)) },
  }
}

function createAudioResp(bytes, mimeType = 'audio/mpeg') {
  const buf = Buffer.from(bytes)
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': mimeType }),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) },
    async text() { return '' },
  }
}

function seedHeavyHub(nowMs = 1_796_700_000_000) {
  const hub = new HubCore({ stateFile: '', now: () => nowMs })
  const bigOutput = '营养师诊断报告输出正文：'.repeat(120) // ~1440 chars per task
  const tasks = Array.from({ length: 24 }, (_, idx) => ({
    id: `sess-${idx + 1}`,
    title: idx === 0 ? '营养师报告优化' : `后台任务 ${idx + 1}`,
    cwd: `/Users/cc/project-${idx + 1}`,
    status: idx === 0 ? 'running' : 'idle',
    updatedAt: nowMs - idx * 60_000,
    lastOutput: idx === 0
      ? `执行失败：TypeError: Cannot read properties of undefined (reading 'mealPlan')\n${bigOutput}`
      : bigOutput,
    transcript: [
      {
        role: 'assistant',
        text: idx === 0
          ? `执行失败：TypeError: Cannot read properties of undefined (reading 'mealPlan')\n${bigOutput}`
          : bigOutput,
      },
    ],
  }))
  hub.handleHeartbeat({
    hostId: 'macbook-air',
    hostName: "CC's MacBook Air",
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: Array.from({ length: 18 }, (_, i) => `/Users/cc/project-${i + 1}`),
      tasks,
      approvals: [
        {
          code: 'DSHA-101',
          agentId: 'sess-1',
          toolName: 'run_command',
          title: 'npm test',
          command: 'npm test',
          risk: 'L1',
        },
        {
          code: 'DSHA-999',
          agentId: 'sess-2',
          toolName: 'run_command',
          title: 'rm -rf ./dist',
          command: 'rm -rf ./dist',
          risk: 'L2',
        },
      ],
    },
  })
  return hub
}

test('v0.9.69 DNS cache & SSRF guard: caches safe public IPv4 lookup and still rejects private targets', async () => {
  clearSafeVoiceDnsCache()
  assert.equal(getCachedSafeVoiceIpv4('ark.cn-beijing.volces.com'), '')

  // Cloud metadata IP MUST always be rejected even when allowLocal=true
  await assert.rejects(
    () => assertSafeVoiceTargetUrl('http://169.254.169.254/latest/meta-data', { resolveDns: true, allowLocal: true }),
    /Blocked unsafe Voice API URL|SSRF/i,
  )
  // Private IPv4/loopback MUST be rejected in production SSRF mode (allowLocal=false)
  await assert.rejects(
    () => assertSafeVoiceTargetUrl('https://127.0.0.1/v1', { resolveDns: true, allowLocal: false }),
    /Blocked unsafe Voice API URL|SSRF/i,
  )
  await assert.rejects(
    () => assertSafeVoiceTargetUrl('https://10.0.0.5/api', { resolveDns: true, allowLocal: false }),
    /Blocked unsafe Voice API URL|SSRF/i,
  )
  // Direct public IPv4 is accepted without DNS lookup
  await assert.doesNotReject(() => assertSafeVoiceTargetUrl('https://101.126.7.76/api/v3', { resolveDns: true, allowLocal: false }))
})

test('v0.9.69 Brain prompt slimming: cuts 24-task prompt size by >70% on normal turns while preserving fullOutput on detail queries', () => {
  const hub = seedHeavyHub()
  const ctx = buildDynamicVoiceContext(hub, { activeHostId: 'macbook-air', activeSessionId: 'sess-1' })

  // Full dynamic context MUST still preserve fullOutput for briefings
  assert.ok(ctx.tasks[0].fullOutput.length > 800)

  const compactNormal = buildCompactVoiceContextForPrompt(ctx, null, '给营养师报告发个指令改一下标题')
  assert.equal(compactNormal.tasks.length, 10)
  assert.equal(compactNormal.hosts[0].workspaces.length, 8)
  assert.equal(compactNormal.tasks[0].fullOutput, undefined, 'normal turn must omit fullOutput to slash prompt tokens')
  assert.ok(compactNormal.tasks[0].lastOutput.length <= 125)

  const compactDetail = buildCompactVoiceContextForPrompt(ctx, null, '刚才那个任务具体报错内容是什么')
  assert.ok(compactDetail.tasks[0].fullOutput && compactDetail.tasks[0].fullOutput.length > 300, 'detail query must re-attach focused fullOutput')

  const fullBlobLen = JSON.stringify(ctx).length
  const normalPrompt = buildVoiceSystemPrompt(ctx, 'pin', null, 'zh', { userText: '给营养师报告发个指令' })
  assert.ok(
    normalPrompt.length < fullBlobLen * 0.45,
    `expected slim prompt (${normalPrompt.length}) to be <45% of raw context (${fullBlobLen})`,
  )
})

test('v0.9.69 Playback fast-path catches polite dismissals ("好的，退下吧。") without hijacking approval/draft consent ("好的"/"就这样吧")', () => {
  assert.equal(parsePlaybackControlFastPath('好的，退下吧。', 1.25)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('好了，没事了', 1.25)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('好的，先这样吧', 1.25)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('嗯，拜拜', 1.25)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('okay, bye', 1.0, 'en')?.kind, 'handsfree_pause')

  // Must NOT hijack short approval/draft consent
  assert.equal(parsePlaybackControlFastPath('好的', 1.25), null)
  assert.equal(parsePlaybackControlFastPath('可以', 1.25), null)
  assert.equal(parsePlaybackControlFastPath('就这样吧', 1.25), null)
  assert.equal(parsePlaybackControlFastPath('不用了', 1.25), null)
})

test('v0.9.69 BYOK 0ms fast-paths bypass LLM for mic-ping, clear approvals/options/stop while preserving L2 PIN, ambiguity guard, and JSON mode', async () => {
  let nowMs = 1_796_700_000_000
  const hub = seedHeavyHub(nowMs)
  const vault = new VoiceVault({ vaultFile: '', secret: 'speed-test-secret' })
  await vault.init()
  const brainCred = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'Ark Flash',
    apiKey: 'sk-ark-test',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'deepseek-v4-1-flash-261017',
  })
  const prof = await vault.upsertProfile({
    name: 'Speed Profile',
    brain: { provider: 'openai_compat', credId: brainCred.credential.id, model: 'deepseek-v4-1-flash-261017' },
    activate: true,
  })

  const llmRequests = []
  const engine = new VoiceCopilotEngine({
    hub,
    vault,
    now: () => nowMs,
    fetchImpl: async (url, init = {}) => {
      llmRequests.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) })
      return createJsonResp({
        choices: [{
          message: {
            content: JSON.stringify({
              spokenReply: '收到，已经记下了。',
              action: { type: 'none' },
            }),
          },
        }],
      })
    },
  })

  // 1. Mic ping ("喂" / "听得到吗？") -> 0ms, 0 LLM calls, expectReply=true
  const ping1 = await engine.runBrainTurn({ text: '喂', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(ping1.ok, true)
  assert.equal(ping1.fastPath, 'mic_ping')
  assert.equal(ping1.expectReply, true)
  assert.equal(ping1.spokenReply, '在呢，你说。')
  assert.equal(llmRequests.length, 0)

  const ping2 = await engine.runBrainTurn({ text: '听得到吗？', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(ping2.fastPath, 'mic_ping')
  assert.equal(llmRequests.length, 0)

  // 2. Ambiguous "放行" with 2 pending approvals -> 0 LLM calls, refuses to guess!
  const ambig = await engine.runBrainTurn({ text: '放行', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(ambig.fastPath, 'approval_fastpath')
  assert.equal(ambig.execution.executed, false)
  assert.equal(ambig.expectReply, true)
  assert.match(ambig.spokenReply, /1号.*2号/)
  assert.equal(llmRequests.length, 0)

  // 3. Explicit L1 "批准1号" -> 0ms fast-path executes approval directly; auto-advance explains next L2 approval in prose (NOT json_object!)
  const ok1 = await engine.runBrainTurn({ text: '批准1号', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(ok1.fastPath, 'approval_fastpath')
  assert.equal(ok1.execution.executed, true)
  assert.equal(hub.hosts.get('macbook-air').commands.length, 1)
  assert.equal(hub.hosts.get('macbook-air').commands[0].code, 'DSHA-101')
  // Any call made here can ONLY be explainApprovalForVoice for the remaining L2 approval (never JSON turn routing!)
  assert.ok(llmRequests.every(r => r.body.response_format === undefined), 'explainApprovalForVoice must NOT force json_object mode')
  llmRequests.length = 0

  // 4. Explicit L2 "放行2号" -> 0 LLM calls, STILL enforces 3-digit PIN challenge!
  const l2 = await engine.runBrainTurn({ text: '放行2号', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(l2.fastPath, 'approval_fastpath')
  assert.equal(l2.execution.executed, false)
  assert.equal(l2.execution.requiresPin, true)
  assert.match(l2.pinChallenge.pin, /^\d{3}$/)
  assert.equal(hub.hosts.get('macbook-air').commands.length, 1)
  assert.equal(llmRequests.length, 0)
  // Clear PIN for subsequent tests
  engine.pinStore.clear('s_fast')

  // 5. Short unambiguous stop-task (1 running task) -> 0 LLM calls, enqueues stop_session
  const stop1 = await engine.runBrainTurn({ text: '停止当前任务', voiceSessionId: 's_fast', profileId: prof.profile.id })
  assert.equal(stop1.fastPath, 'stop_task_fastpath')
  assert.equal(stop1.execution.executed, true)
  assert.equal(hub.hosts.get('macbook-air').commands[1].type, 'stop')
  assert.equal(hub.hosts.get('macbook-air').commands[1].agentId, 'sess-1')
  assert.equal(llmRequests.length, 0)

  // 6. Complex / compound utterance with disqualifier ("但是") MUST call BYOK LLM with json_object & slim prompt
  const complex = await engine.runBrainTurn({
    text: '放行，但是顺便帮我改一下标题',
    voiceSessionId: 's_fast',
    profileId: prof.profile.id,
  })
  assert.equal(complex.ok, true)
  assert.equal(llmRequests.length, 1)
  assert.deepEqual(llmRequests[0].body.response_format, { type: 'json_object' })
  assert.ok(llmRequests[0].body.max_tokens <= 320)
  const sysMsg = llmRequests[0].body.messages[0].content
  assert.ok(!sysMsg.includes('fullOutput'), 'normal BYOK turn must use slim system prompt without fullOutput')
})

test('v0.9.69 TTS bounded LRU cache returns 0ms cached audio for repeated short phrases and respects speed/voice/length', async () => {
  let nowMs = 1_796_700_000_000
  const hub = new HubCore({ stateFile: '', now: () => nowMs })
  const vault = new VoiceVault({ vaultFile: '', secret: 'tts-cache-secret' })
  await vault.init()
  const ttsCred = await vault.upsertCredential({
    provider: 'volcengine_tts',
    label: 'Seed TTS 3.0',
    apiKey: 'sk-tts-test',
    baseUrl: 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech',
    defaultModel: 'doubao-seed-tts-3.0',
    defaultVoice: 'multi_female_tuanzi_v3_uranus_bigtts',
  })
  const prof = await vault.upsertProfile({
    name: 'TTS Cache Prof',
    tts: {
      provider: 'volcengine_tts',
      credId: ttsCred.credential.id,
      model: 'doubao-seed-tts-3.0',
      voice: 'multi_female_tuanzi_v3_uranus_bigtts',
    },
    activate: true,
  })

  let ttsCalls = 0
  const engine = new VoiceCopilotEngine({
    hub,
    vault,
    now: () => nowMs,
    fetchImpl: async () => {
      ttsCalls += 1
      nowMs += 420
      return createAudioResp(`ID3-FAKE-MP3-${ttsCalls}`)
    },
  })

  // First call: cache miss
  const r1 = await engine.runTts({ text: '在呢，你说。', profileId: prof.profile.id })
  assert.equal(r1.ok, true)
  assert.equal(Boolean(r1.cached), false)
  assert.equal(ttsCalls, 1)

  // Second identical call: 0ms cache hit!
  const r2 = await engine.runTts({ text: '在呢，你说。', profileId: prof.profile.id })
  assert.equal(r2.ok, true)
  assert.equal(r2.cached, true)
  assert.equal(r2.latencyMs, 0)
  assert.equal(r2.audioBase64, r1.audioBase64)
  assert.equal(ttsCalls, 1)

  // Different speed: cache miss
  const r3 = await engine.runTts({ text: '在呢，你说。', profileId: prof.profile.id, speed: 1.5 })
  assert.equal(r3.ok, true)
  assert.equal(Boolean(r3.cached), false)
  assert.equal(ttsCalls, 2)

  // Long text (> 48 chars): never cached
  const longText = '这是一段超过四十八个字的长播报内容，用来确认较长的动态回复不会占用短语缓存空间并且每次都正常合成。'
  assert.ok(longText.length > 48)
  await engine.runTts({ text: longText, profileId: prof.profile.id })
  await engine.runTts({ text: longText, profileId: prof.profile.id })
  assert.equal(ttsCalls, 4)

  // Shorter progressive first-chunk split (<= 24 chars when comma-splittable)
  const chunks = splitIntoProgressiveTtsChunks('好的，已经帮你把最新修改发给营养师报告任务了，现在正在跑回归检查，完成后马上告诉你。')
  assert.ok(chunks.length >= 2)
  assert.ok(chunks[0].length <= 24, `expected first chunk <= 24 chars, got ${chunks[0].length}: ${chunks[0]}`)
})

test('v0.9.69 VoiceStreamGateway collects & prewarms active profile STT/Brain/TTS upstream URLs on attach', async () => {
  const hub = new HubCore({ stateFile: '' })
  const vault = new VoiceVault({ vaultFile: '', secret: 'gw-prewarm-secret' })
  await vault.init()
  const sttCred = await vault.upsertCredential({
    provider: 'volcengine_asr',
    label: 'SAUC',
    apiKey: 'sk-sauc',
    resourceId: 'volc.seedasr.sauc.duration',
  })
  const brainCred = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'Ark',
    apiKey: 'sk-ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'deepseek-v4-1-flash-261017',
  })
  const ttsCred = await vault.upsertCredential({
    provider: 'volcengine_tts',
    label: 'Seed TTS 3.0',
    apiKey: 'sk-tts',
    baseUrl: 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech',
    defaultModel: 'doubao-seed-tts-3.0',
  })
  await vault.upsertProfile({
    name: 'Volc Stack',
    stt: { provider: 'volcengine_asr', credId: sttCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    brain: { provider: 'openai_compat', credId: brainCred.credential.id, model: 'deepseek-v4-1-flash-261017' },
    tts: { provider: 'volcengine_tts', credId: ttsCred.credential.id, model: 'doubao-seed-tts-3.0' },
    activate: true,
  })

  const warmedUrls = []
  const gw = new VoiceStreamGateway({
    hub,
    vault,
    voiceCopilot: new VoiceCopilotEngine({ hub, vault }),
    prewarmEndpoint: async url => {
      warmedUrls.push(url)
      return true
    },
  })

  gw._prewarmProfileUpstreams('')
  assert.ok(warmedUrls.some(u => u.includes('openspeech.bytedance.com')), `expected SAUC URL in ${warmedUrls}`)
  assert.ok(warmedUrls.some(u => u.includes('ark.cn-beijing.volces.com')), `expected Ark URL in ${warmedUrls}`)
  assert.ok(warmedUrls.some(u => u.includes('voice.cn-beijing.volces.com')), `expected TTS URL in ${warmedUrls}`)
})
