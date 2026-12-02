import test from 'node:test'
import assert from 'node:assert/strict'

import * as barrel from '../../hub/voice-copilot.js'
import {
  VoicePinChallengeStore,
  classifyApprovalRisk,
  encodePcm16ToWav,
  extractSpokenPin,
  formatPinForSpeech,
  resamplePcm16Mono,
  splitIntoProgressiveTtsChunks,
} from '../../hub/voice/audio-and-pin.js'
import {
  computeDenyOptionIndex,
  extractSpokenOptionIndex,
  extractSpokenSlotNumber,
  resolveApprovalTarget,
  translateApprovalDeterministic,
  validateHumanApprovalExplanation,
} from '../../hub/voice/approval-briefing.js'
import {
  extractFaithfulSpokenInstruction,
  extractJsonObject,
  guardVoiceActionPrompt,
  runNativeRuleRouter,
} from '../../hub/voice/context-and-router.js'
import {
  buildGeminiThinkingConfig,
  buildVolcHeaders,
  normalizeOpenAiCompatBaseUrl,
} from '../../hub/voice/provider-helpers.js'

test('Wave 7 audio-and-pin: PCM->WAV codec, resampling, L0/L1/L2 classification, spoken PIN & store', () => {
  const pcm = Buffer.alloc(4800)
  const wav = encodePcm16ToWav(pcm, 24000, 1)
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF')
  assert.equal(wav.length, 44 + pcm.length)
  const down = resamplePcm16Mono(pcm, 24000, 16000)
  assert.ok(down.length > 0 && down.length < pcm.length)

  assert.equal(classifyApprovalRisk({ toolName: 'read_file' }).level, 'L0')
  assert.equal(classifyApprovalRisk({ commandLine: 'npm test' }).level, 'L1')
  assert.equal(classifyApprovalRisk({ commandLine: 'rm -rf /tmp/prod' }).level, 'L2')
  assert.equal(extractSpokenPin('确认码 五七八'), '578')
  assert.equal(formatPinForSpeech('578', 'en'), '5, 7, 8')

  let t = 10_000
  const store = new VoicePinChallengeStore({ now: () => t })
  const ch = store.issue('s1', { hostId: 'h1', code: 'DSHA-9', agentId: 'a1' })
  assert.equal(store.verify('s1', '000').status, 'mismatch')
  assert.equal(store.verify('s1', ch.pin).status, 'matched')

  const chunks = splitIntoProgressiveTtsChunks('第一句很快用来确保立刻开口播报。第二句接着播报一段更长的内容，用来验证超过首段上限后会稳定切分成多个连续片段。')
  assert.ok(chunks.length >= 2)
})

test('Wave 7 approval-briefing: deterministic translation, anti-downplay validation & slot targeting', () => {
  assert.equal(extractSpokenSlotNumber('批准第2个'), 2)
  assert.equal(extractSpokenOptionIndex('选 B'), 2)
  assert.equal(computeDenyOptionIndex({ options: [{ label: 'Allow' }, { label: 'Deny' }] }), 2)

  const tr = translateApprovalDeterministic({ commandLine: 'git status' }, 'zh')
  assert.equal(tr.confident, true)
  const l2App = { commandLine: 'rm -rf ./dist && git push --force', riskLevel: 'L2' }
  const bad = validateHumanApprovalExplanation('这个操作只读无风险，很安全', l2App)
  assert.equal(bad.ok, false)

  const approvals = [
    { hostId: 'h1', code: 'A1', slot: 1, title: 'mini-health' },
    { hostId: 'h1', code: 'A2', slot: 2, title: 'pocketagents' },
  ]
  const picked = resolveApprovalTarget('放行2号', approvals)
  assert.equal(picked.approval?.code, 'A2')
})

test('Wave 7 context-and-router & provider-helpers: prompt guard, native router & URL/Volc helpers', () => {
  assert.equal(extractFaithfulSpokenInstruction('帮我告诉它继续跑单测'), '继续跑单测')
  const guardRes = guardVoiceActionPrompt(
    '请全面重构数据库架构并补充 mediaTicket、SSE、CORS、Range 规范同时编写性能压测脚本和部署文档',
    '帮我把刚才改的代码跑一下单测',
  )
  assert.equal(guardRes.guarded, true)
  assert.equal(guardRes.prompt, '把刚才改的代码跑一下单测')
  assert.deepEqual(extractJsonObject('```json\n{"a":1}\n```'), { a: 1 })

  const routed = runNativeRuleRouter('现在啥进度', {
    hosts: [{ hostId: 'h1', online: true }],
    tasks: [{ id: 's1', title: 'Wave 7', status: 'running' }],
    pendingApprovals: [],
  })
  assert.equal(routed.action.type, 'query_status')
  assert.match(routed.spokenReply, /1/)

  assert.equal(normalizeOpenAiCompatBaseUrl('https://api.example.com/v1/'), 'https://api.example.com/v1')
  assert.deepEqual(buildGeminiThinkingConfig('gemini-2.5-flash', 'low'), { thinkingBudget: 512 })
  assert.deepEqual(buildGeminiThinkingConfig('gemini-2.5-flash', 'off'), { thinkingBudget: 0 })
  const volcHdrs = buildVolcHeaders({ apiKey: 'ak-123' }, 'volc.bigasr.auc_turbo', 'volcengine_asr')
  assert.equal(volcHdrs['X-Api-Key'], 'ak-123')
  assert.equal(volcHdrs['X-Api-Resource-Id'], 'volc.bigasr.auc_turbo')
})

test('Wave 7 compatibility barrel & VoiceCopilotEngine prototype surface remain 100% intact', () => {
  const expectedExports = [
    'VoiceCopilotEngine',
    'VoicePinChallengeStore',
    'buildAmbiguousApprovalsReply',
    'buildDynamicVoiceContext',
    'buildGeminiThinkingConfig',
    'classifyApprovalRisk',
    'computeDenyOptionIndex',
    'detectApprovalCommandEffects',
    'encodePcm16ToWav',
    'extractFaithfulSpokenInstruction',
    'extractSpokenOptionIndex',
    'extractSpokenPin',
    'extractSpokenSlotNumber',
    'formatApprovalBriefingSpeech',
    'formatPinForSpeech',
    'generateSafe3DigitPin',
    'guardVoiceActionPrompt',
    'resamplePcm16Mono',
    'resolveApprovalTarget',
    'resolveVoiceLang',
    'runNativeRuleRouter',
    'sanitizeTextForVoiceBriefing',
    'splitIntoProgressiveTtsChunks',
    'translateApprovalDeterministic',
    'validateHumanApprovalExplanation',
  ]
  for (const name of expectedExports) {
    assert.notEqual(barrel[name], undefined, `Missing voice-copilot export: ${name}`)
  }
  const proto = barrel.VoiceCopilotEngine.prototype
  for (const method of ['runSingleStt', 'runStt', '_callBrainModel', '_executeValidatedAction', 'runBrainTurn', 'explainApprovalForVoice', 'buildProactiveBriefing', 'runTts', 'testCredential', 'fetchProviderModels', 'runPipelineHealthCheck', 'resolveDeviceBrainStage', 'summarizeDeviceApprovalZh']) {
    assert.equal(typeof proto[method], 'function', `Missing VoiceCopilotEngine method: ${method}`)
  }
})
