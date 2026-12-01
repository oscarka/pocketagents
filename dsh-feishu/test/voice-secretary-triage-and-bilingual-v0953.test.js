import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  VoiceBriefingCoordinator,
  formatTriagePrompt,
  normalizeVoiceLang,
  parseTriageDecision,
} from '../../hub/voice-briefing-coordinator.js'
import {
  evaluateBargeInUtterance,
  evaluateStreamingBargeIn,
} from '../../hub/voice-bargein-gate.js'
import {
  VoiceNewTaskDraftManager,
  classifyVoiceReply,
  detectNewTaskIntent,
  extractNewWorkspaceRequest,
  parsePlaybackControlFastPath,
} from '../../hub/voice-harness.js'
import {
  VoiceCopilotEngine,
  formatApprovalBriefingSpeech,
  translateApprovalDeterministic,
} from '../../hub/voice-copilot.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import { VoiceStreamGateway, resolveVoiceStreamPlan } from '../../hub/voice-stream-gateway.js'
import { WS_OPEN } from '../../hub/ws-lite.js'

function createMockHub({ approvals = [], tasks = [], hosts = null } = {}) {
  const queuedCommands = []
  const hostList = hosts || [
    {
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      online: true,
      runningCount: tasks.filter(t => t.status === 'running').length,
      taskCount: tasks.length,
      bridgeState: {
        workspaces: ['/Users/dev/pocketagents', '/Users/dev/demo-app'],
        tasks,
        approvals,
      },
    },
  ]
  return {
    queuedCommands,
    getFullState() {
      return { activeHostId: hostList[0]?.hostId || 'mac-air', hosts: hostList }
    },
    queueCommand(hostId, payload) {
      queuedCommands.push({ hostId, payload })
      return { ok: true, id: `cmd_${queuedCommands.length}` }
    },
  }
}

async function createMemoryVault(prefs = {}) {
  const vault = new VoiceVault({ filePath: '' })
  await vault.init()
  if (Object.keys(prefs).length > 0) {
    await vault.updatePrefs(prefs)
  }
  return vault
}

// ── 1. VoiceBriefingCoordinator: Zero Chaos, Self-Cleaning, Post-Busy Triage ──

test('Coordinator: single idle item speaks directly without nagging triage', () => {
  const coord = new VoiceBriefingCoordinator()
  coord.enqueue({
    kind: 'approval',
    key: 'mac-air:A101',
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    code: 'A101',
    title: 'Run tests',
  })

  const d1 = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(d1.action, 'speak_item')
  assert.equal(d1.item.code, 'A101')
  assert.equal(coord.getSnapshot().mode, 'speaking')

  // While speaking, a second call MUST wait (never overlap/fight!)
  const d2 = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(d2.action, 'wait')
  assert.equal(d2.reason, 'speaking')

  coord.finishSpeaking(d1.item.id)
  assert.equal(coord.decideNextAction({ isUserBusy: false, lang: 'zh' }).action, 'idle')
})

test('Coordinator: real-time self-cleaning purges manually clicked approvals and manually read sessions', () => {
  const coord = new VoiceBriefingCoordinator()
  coord.enqueue({
    kind: 'approval',
    key: 'mac-air:A101',
    hostId: 'mac-air',
    code: 'A101',
    title: 'Run npm test',
  }, { isUserBusy: true })
  coord.enqueue({
    kind: 'approval',
    key: 'mac-air:A102',
    hostId: 'mac-air',
    code: 'A102',
    title: 'Run build',
  }, { isUserBusy: true })
  coord.enqueue({
    kind: 'completed',
    key: 'mac-air:sess-1:1000',
    hostId: 'mac-air',
    agentId: 'sess-1',
    title: 'Fix login bug',
    conclusionAt: 1000,
  }, { isUserBusy: true })
  coord.enqueue({
    kind: 'completed',
    key: 'mac-air:sess-2:2000',
    hostId: 'mac-air',
    agentId: 'sess-2',
    title: 'Add dark mode',
    conclusionAt: 2000,
  }, { isUserBusy: true })

  // User manually clicked A101 on phone screen AND manually opened sess-1 (readTs=1500 >= 1000)
  const cleanRes = coord.reconcile({
    activeApprovalKeys: new Set(['mac-air:A102']),
    readSessionTimestamps: { 'sess-1': 1500, 'sess-2': 500 },
  })
  assert.equal(cleanRes.removed.length, 2)
  assert.equal(cleanRes.remainingCount, 2)

  // Now user becomes free -> triage prompt ONLY counts the remaining 1 approval + 1 conclusion!
  const next = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(next.action, 'ask_triage')
  assert.equal(next.counts.approvals, 1)
  assert.equal(next.counts.completed, 1)
  assert.match(next.spokenReply, /1 条待审批.*1 条新结论/)

  // If user manually clicks the remaining 2 items too while awaiting triage -> triage clears cleanly!
  coord.reconcile({
    activeApprovalKeys: new Set(),
    readSessionIds: new Set(['sess-2']),
  })
  const snap = coord.getSnapshot()
  assert.equal(snap.totalCount, 0)
  assert.equal(snap.awaitingTriage, false)
  assert.equal(snap.mode, 'idle')
})

test('Coordinator: mid-briefing interruption for side task preserves item #1 and runs polite 2-stage triage when free', () => {
  const coord = new VoiceBriefingCoordinator()
  coord.enqueue({ kind: 'approval', key: 'mac-air:A1', hostId: 'mac-air', code: 'A1', title: 'Approve A1' })
  const first = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(first.action, 'speak_item')
  assert.equal(first.item.code, 'A1')

  // User interrupts mid-briefing without deciding on A1 to create a new task!
  coord.markInterruptedUnresolved(first.item, { byStopOnly: false })

  // While user is busy drafting new task, A2 and a completed result C1 arrive silently
  coord.enqueue({ kind: 'approval', key: 'mac-air:A2', hostId: 'mac-air', code: 'A2', title: 'Approve A2' }, { isUserBusy: true })
  coord.enqueue({ kind: 'completed', key: 'mac-air:s1:3000', hostId: 'mac-air', agentId: 's1', title: 'Report ready', conclusionAt: 3000 }, { isUserBusy: true })

  // Still busy -> MUST wait
  assert.equal(coord.decideNextAction({ isUserBusy: true, lang: 'zh' }).action, 'wait')

  // User finishes side task -> polite triage check-in mentions interrupted item + exact counts (2 approvals, 1 conclusion)
  const triage1 = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(triage1.action, 'ask_triage')
  assert.equal(triage1.counts.approvals, 2)
  assert.equal(triage1.counts.completed, 1)
  assert.equal(triage1.counts.hasInterrupted, true)
  assert.match(triage1.spokenReply, /刚才没说完/)

  // User chooses "先听审批" -> plays A1 (interrupted) first, then A2, then asks before C1!
  const pickApprovals = coord.applyTriageDecision('先听审批', { lang: 'zh' })
  assert.equal(pickApprovals.handled, true)
  assert.equal(pickApprovals.nextItem.code, 'A1')

  coord.finishSpeaking(pickApprovals.nextItem.id)
  const nextA2 = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(nextA2.action, 'speak_item')
  assert.equal(nextA2.item.code, 'A2')

  coord.finishSpeaking(nextA2.item.id)
  // Approvals finished, 1 conclusion left -> polite second-stage check-in!
  const triage2 = coord.decideNextAction({ isUserBusy: false, lang: 'zh' })
  assert.equal(triage2.action, 'ask_triage')
  assert.equal(triage2.afterCategoryDone, 'approval')
  assert.match(triage2.spokenReply, /待审批都处理完了.*1 条任务新结论/)

  // User says "稍后" -> pauses cleanly and holds C1
  const deferRes = coord.applyTriageDecision('稍后', { lang: 'zh' })
  assert.equal(deferRes.handled, true)
  assert.equal(deferRes.decisionKind, 'defer')
  assert.equal(coord.getSnapshot().paused, true)
  assert.equal(coord.decideNextAction({ isUserBusy: false, lang: 'zh' }).action, 'wait')

  // Later user resumes -> plays C1!
  const resumed = coord.resume({ lang: 'zh' })
  assert.equal(resumed.action, 'speak_item')
  assert.equal(resumed.item.agentId, 's1')
})

test('Coordinator: continue_all drains entire approved batch cleanly in EN mode', () => {
  const coord = new VoiceBriefingCoordinator()
  coord.enqueue({ kind: 'approval', key: 'mac-air:A1', hostId: 'mac-air', code: 'A1', title: 'Run test' }, { isUserBusy: true })
  coord.enqueue({ kind: 'completed', key: 'mac-air:s1:100', hostId: 'mac-air', agentId: 's1', title: 'Build done', conclusionAt: 100 }, { isUserBusy: true })

  const ask = coord.decideNextAction({ isUserBusy: false, lang: 'en' })
  assert.equal(ask.action, 'ask_triage')
  assert.match(ask.spokenReply, /Are you free now\?.*1 pending approval and 1 completed result/i)

  const go = coord.applyTriageDecision('go ahead', { lang: 'en' })
  assert.equal(go.handled, true)
  assert.equal(go.nextItem.code, 'A1')

  coord.finishSpeaking(go.nextItem.id)
  const second = coord.decideNextAction({ isUserBusy: false, lang: 'en' })
  assert.equal(second.action, 'speak_item')
  assert.equal(second.item.agentId, 's1')

  coord.finishSpeaking(second.item.id)
  assert.equal(coord.decideNextAction({ isUserBusy: false, lang: 'en' }).action, 'idle')
})

test('parseTriageDecision: handles bilingual ZH/EN choices and never hijacks side commands', () => {
  assert.equal(parseTriageDecision('先听审批', 'zh')?.kind, 'approvals_first')
  assert.equal(parseTriageDecision('结论优先', 'zh')?.kind, 'completed_first')
  assert.equal(parseTriageDecision('稍后再说', 'zh')?.kind, 'defer')
  assert.equal(parseTriageDecision('全部继续', 'zh')?.kind, 'continue_all')
  assert.equal(parseTriageDecision('先听第2条', 'zh')?.index, 2)

  assert.equal(parseTriageDecision('approvals first', 'en')?.kind, 'approvals_first')
  assert.equal(parseTriageDecision('results first', 'en')?.kind, 'completed_first')
  assert.equal(parseTriageDecision('not now', 'en')?.kind, 'defer')
  assert.equal(parseTriageDecision('continue', 'en')?.kind, 'continue_all')
  assert.equal(parseTriageDecision('second one', 'en')?.index, 2)

  // Substantive side commands MUST return null so Brain handles them!
  assert.equal(parseTriageDecision('帮我在 Air 新建一个任务修登录 bug', 'zh'), null)
  assert.equal(parseTriageDecision('Create a new task on MacBook Air to fix auth', 'en'), null)
  assert.equal(parseTriageDecision('approve number 1', 'en'), null)
})

// ── 2. Backend /api/voice/briefing Stale Fix + English Briefings ──────────────

test('buildProactiveBriefing: returns stale=true instead of leaking another approval when explicit code was resolved', async () => {
  const hub = createMockHub({
    approvals: [
      { code: 'B202', agentId: 'ag-2', toolName: 'run_command', command: 'npm test', title: 'Run tests' },
    ],
    tasks: [
      { id: 'ag-2', title: 'Unit Tests', status: 'approval', lastOutput: '' },
    ],
  })
  const vault = await createMemoryVault()
  const engine = new VoiceCopilotEngine({ hub, vault })

  // A101 was manually clicked on phone screen; B202 is still pending.
  // Requesting briefing for A101 MUST return ok=false, stale=true — NEVER leak B202!
  const staleRes = await engine.buildProactiveBriefing({
    kind: 'approval',
    hostId: 'mac-air',
    code: 'A101',
    lang: 'en',
  })
  assert.equal(staleRes.ok, false)
  assert.equal(staleRes.stale, true)
  assert.match(staleRes.error, /already been handled/i)

  // Requesting B202 in English succeeds with fluent natural English!
  const enRes = await engine.buildProactiveBriefing({
    kind: 'approval',
    hostId: 'mac-air',
    code: 'B202',
    lang: 'en',
  })
  assert.equal(enRes.ok, true)
  assert.match(enRes.spokenReply, /Approval #1 on MacBook Air/i)
  assert.match(enRes.spokenReply, /run automated project tests/i)
  assert.match(enRes.spokenReply, /Say approve or reject/i)
  assert.ok(!/[\u4e00-\u9fa5]/.test(enRes.spokenReply), `Expected pure English briefing, got: ${enRes.spokenReply}`)
})

// ── 3. English Barge-In Echo-Exemption & Bilingual Harness ────────────────────

test('Barge-in gate: English "approve", "reject", and "results first" are NOT blocked as TTS echo', () => {
  const enBriefing = 'Approval #1 on MacBook Air (Unit Tests): wants to run automated project tests. Say approve or reject.'
  const vApprove = evaluateBargeInUtterance('approve', enBriefing, { hasPendingApproval: true })
  assert.equal(vApprove.accept, true)

  const vReject = evaluateBargeInUtterance('reject', enBriefing, { hasPendingApproval: true })
  assert.equal(vReject.accept, true)

  const enTriage = 'Are you free now? You have 2 pending approvals and 1 completed result. Want approvals first, results first, or later?'
  const vResults = evaluateBargeInUtterance('results first', enTriage, { hasPendingApproval: false })
  assert.equal(vResults.accept, true)

  const vStreamApprove = evaluateStreamingBargeIn('approve', enBriefing, { isFinal: true, hasPendingApproval: true })
  assert.equal(vStreamApprove.interrupt, true)
  assert.equal(vStreamApprove.isEcho, false)

  // Actual speaker echo of the body text MUST STILL be rejected!
  const vRealEcho = evaluateBargeInUtterance('MacBook Air wants to run automated project tests', enBriefing, { hasPendingApproval: true })
  assert.equal(vRealEcho.accept, false)
  assert.match(vRealEcho.reason, /tts_echo/)
})

test('Voice Harness & Copilot: full English playback control, new-task draft, and L2 PIN flow', async () => {
  // 1. English 0ms playback controls
  const speedUp = parsePlaybackControlFastPath('speed up', 1.0, 'en')
  assert.equal(speedUp?.kind, 'set_speed')
  assert.equal(speedUp?.speechRate, 1.25)
  assert.match(speedUp?.spokenReply || '', /1\.25x/)

  const explicitSpeed = parsePlaybackControlFastPath('set speed to 1.5x', 1.0, 'en')
  assert.equal(explicitSpeed?.speechRate, 1.5)
  assert.match(explicitSpeed?.spokenReply || '', /1\.5x/)

  assert.equal(parsePlaybackControlFastPath('pause briefings', 1.0, 'en')?.kind, 'queue_pause')
  assert.equal(parsePlaybackControlFastPath('say that again', 1.0, 'en')?.kind, 'queue_repeat')

  // 2. English new-task draft multi-turn flow
  assert.equal(detectNewTaskIntent('Create a new task on MacBook Air'), true)
  assert.deepEqual(extractNewWorkspaceRequest('create a new workspace called billing-api'), {
    workspaceMode: 'new',
    newWorkspaceName: 'billing-api',
  })
  assert.equal(classifyVoiceReply('sounds good'), 'yes')
  assert.equal(classifyVoiceReply('never mind'), 'no')

  const hub = createMockHub({
    approvals: [
      { code: 'D999', agentId: 'ag-del', toolName: 'run_command', command: 'rm -rf ./dist', title: 'rm -rf ./dist', risk: 'L2' },
    ],
    tasks: [
      { id: 'ag-del', title: 'Cleanup', status: 'approval', lastOutput: '' },
    ],
  })
  const vault = await createMemoryVault({ l2Policy: 'pin' })
  const engine = new VoiceCopilotEngine({ hub, vault })

  const t1 = await engine.runBrainTurn({
    text: 'Create a new task on MacBook Air in new workspace called video-lab to build landing page',
    voiceSessionId: 'en_sess_1',
    lang: 'en',
  })
  assert.equal(t1.ok, true)
  assert.equal(t1.fastPath, 'draft_start')
  assert.equal(t1.draftCard?.status, 'awaiting_confirm')
  assert.match(t1.spokenReply, /Quick check: on MacBook Air.*video-lab.*Ready to create it\?/i)

  const t2 = await engine.runBrainTurn({
    text: 'yes go ahead',
    voiceSessionId: 'en_sess_1',
    lang: 'en',
  })
  assert.equal(t2.ok, true)
  assert.equal(t2.fastPath, 'draft_commit')
  assert.equal(t2.execution.executed, true)
  assert.match(t2.spokenReply, /Created! Starting your task on MacBook Air/i)
  assert.equal(hub.queuedCommands[0]?.payload?.type, 'new_session')
  assert.equal(hub.queuedCommands[0]?.payload?.createDir, true)

  // 3. English L2 high-risk PIN readout + spoken English digits verification
  const l2Ask = await engine.runBrainTurn({
    text: 'approve number 1',
    voiceSessionId: 'en_sess_pin',
    lang: 'en',
  })
  assert.equal(l2Ask.ok, true)
  assert.equal(l2Ask.execution.requiresPin, true)
  assert.match(l2Ask.spokenReply, /High-risk warning.*Say PIN/i)
  const pin = l2Ask.pinChallenge.pin
  const digitWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
  const spokenDigits = pin.split('').map(d => digitWords[Number(d)]).join(' ')

  const l2Ok = await engine.runBrainTurn({
    text: spokenDigits,
    voiceSessionId: 'en_sess_pin',
    lang: 'en',
  })
  assert.equal(l2Ok.ok, true)
  assert.equal(l2Ok.fastPath, 'l2_pin_matched')
  assert.equal(l2Ok.execution.executed, true)
  assert.match(l2Ok.spokenReply, /PIN verified\. Approved/i)
})

// ── 4. VoiceStreamGateway: English STT Language Resolution & 0ms Triage ───────

test('VoiceStreamGateway: resolves EN STT language and intercepts triage decisions in 0ms without calling Brain', async () => {
  const hub = createMockHub()
  const vault = await createMemoryVault({ voiceMode: 'pipeline' })
  const savedCred = await vault.upsertCredential({
    provider: 'dashscope',
    label: 'Qwen',
    apiKey: 'sk-test',
    defaultModel: 'qwen3-asr-flash-realtime',
  })
  const credId = savedCred.credential.id
  const savedProf = await vault.upsertProfile({
    id: 'p_qwen',
    name: 'Qwen Stream',
    stt: { provider: 'dashscope', credId, model: 'qwen3-asr-flash-realtime', language: 'zh-CN' },
    brain: { provider: 'native', model: 'rule-router' },
    tts: { provider: 'native', model: 'browser-speech-synthesis' },
  })
  const profileId = savedProf?.profile?.id || 'p_qwen'

  // When UI language is 'en' and profile STT still has default 'zh-CN', stream plan adapts to 'en-US'!
  const enPlan = resolveVoiceStreamPlan(vault, { requestedMode: 'pipeline', profileId, lang: 'en' })
  assert.equal(enPlan.supported, true)
  assert.equal(enPlan.language, 'en-US')

  // Verify 0ms streaming triage interception inside VoiceStreamGateway
  let brainCalls = 0
  const fakeCopilot = {
    async runBrainTurn() {
      brainCalls += 1
      return { ok: true, spokenReply: 'brain', spokenChunks: ['brain'], action: { type: 'none' }, execution: { executed: false } }
    },
    async runTts() {
      return { ok: true, useBrowserSpeech: true }
    },
  }

  class MockWs extends EventEmitter {
    constructor() {
      super()
      this.readyState = WS_OPEN
      this.sent = []
    }
    sendJson(obj) { this.sent.push(obj) }
    sendBinary(buf) { this.sent.push(buf) }
    ping() {}
    close() { this.readyState = 3 }
  }

  const upstreamWs = new MockWs()
  const gateway = new VoiceStreamGateway({
    hub,
    vault,
    voiceCopilot: fakeCopilot,
    logger: { info() {}, warn() {} },
    connectWs: async () => upstreamWs,
  })

  const clientWs = new MockWs()
  gateway._attachClient(clientWs)

  // Client starts stream in English with triagePending=true
  clientWs.emit('message', Buffer.from(JSON.stringify({
    type: 'start',
    profileId,
    mode: 'pipeline',
    lang: 'en',
    triagePending: true,
  })), false)
  await new Promise(r => setTimeout(r, 20))

  // Simulate user saying "approvals first" via text_turn -> MUST return 0ms triage_decision without calling Brain!
  clientWs.emit('message', Buffer.from(JSON.stringify({
    type: 'text_turn',
    text: 'approvals first',
  })), false)
  await new Promise(r => setTimeout(r, 25))

  assert.equal(brainCalls, 0, 'Triage decision must be intercepted in 0ms without calling LLM Brain')
  const turnEv = clientWs.sent.find(m => m?.type === 'turn_result' && m?.turn?.fastPath === 'triage_decision')
  assert.ok(turnEv, 'Expected turn_result with fastPath=triage_decision')
  assert.equal(turnEv.turn.triageDecision.kind, 'approvals_first')
  clientWs.emit('close')
})

// ── 5. Full English UI Localization Zero-Chinese-Leak Guard (v0.9.54) ─────────

test('v0.9.54 EN localization: zero untranslated Chinese or Chinglish across AI Model Library, Providers, Health Check & Walk Mode', async () => {
  const { translateZhStringToEn } = await import('../../hub/web/src/utils/i18n.js')
  const {
    BUILTIN_PROVIDER_DIRECTORY,
    PROTOCOL_LABELS,
    TTS_VOICE_OPTIONS,
    diagnoseVoiceCombination,
    getStageModelOptions,
  } = await import('../../hub/web/src/voice/provider-routing.js')

  const assertCleanEn = (zh, ctx = '') => {
    if (!zh || !/[\u4e00-\u9fff]/.test(zh)) return
    const en = translateZhStringToEn(zh)
    assert.notEqual(en, zh, `Untranslated Chinese (${ctx}): ${zh}`)
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `Leftover Chinese / Chinglish (${ctx}): "${zh}" -> "${en}"`)
  }

  // 1. Every Built-in Provider Directory entry (name, label, placeholder, keyHelp, defaultModels, presetHints)
  for (const p of BUILTIN_PROVIDER_DIRECTORY) {
    assertCleanEn(p.name, `dir:${p.key}.name`)
    assertCleanEn(p.label, `dir:${p.key}.label`)
    assertCleanEn(p.keyPlaceholder, `dir:${p.key}.placeholder`)
    assertCleanEn(p.keyHelp, `dir:${p.key}.keyHelp`)
    for (const m of p.defaultModels || []) assertCleanEn(m.label, `dir:${p.key}.model`)
    for (const h of p.presetHints || []) {
      assertCleanEn(h.label, `dir:${p.key}.hint.label`)
      assertCleanEn(h.displayName, `dir:${p.key}.hint.displayName`)
    }
  }
  for (const [k, v] of Object.entries(PROTOCOL_LABELS)) assertCleanEn(v, `proto:${k}`)
  for (const [k, list] of Object.entries(TTS_VOICE_OPTIONS)) {
    for (const item of list) assertCleanEn(item.label, `voice:${k}`)
  }

  // 2. Specific screenshot regression checks (must NEVER become "火山Doubao语音" or "Doubao大脑")
  assert.equal(translateZhStringToEn('火山豆包语音'), 'Doubao Voice')
  assert.equal(translateZhStringToEn('DeepSeek · 豆包大脑'), 'DeepSeek · Doubao LLM')
  assert.equal(translateZhStringToEn('豆'), 'DB')
  assert.equal(translateZhStringToEn('方'), 'AK')
  assert.equal(translateZhStringToEn('千'), 'QW')
  assert.equal(translateZhStringToEn('硅'), 'SF')
  assert.equal(translateZhStringToEn('切换'), 'Change')

  // 3. Key VoiceProviderSheet, Health Check, Diagnostics & Walk Mode dynamic templates
  const dynamicSamples = [
    '流式识别 · 语音合成',
    '高性价比语言大脑',
    '全能 · Realtime 实时',
    '千问听写 · Omni 实时',
    '全球流式 · Nova-3',
    '语言 · 识别 · 合成',
    '国内多模型聚合',
    '全球多模型聚合',
    'OpenAI 兼容接口',
    '火山豆包语音 · 豆包流式识别 2.0 (流式)',
    '显示名：豆包流式识别 2.0 · 实时流式 WS',
    '显示名：豆包团子 3.0 · 音色：multi_female_tuanzi_v3_uranus_bigtts',
    '确定删除提供商「火山豆包语音」吗？\n删除后如果中控台正在使用它，对应环节会自动回退。',
    '识别连通 (120ms) · 合成连通 (210ms)',
    '听：实时听写握手正常',
    '想：大脑安全试答正常',
    '说：音色试听已就绪',
    '📋 队列 1 / 3',
    '🔔 第 1/3 条 · 待审批 #2',
    '📋 有新播报待听，先听哪类？',
    '🔔 先听审批',
    '✅ 先听结论',
    '▶️ 全部继续',
    '⏸ 稍后',
    '📝 新建任务核对单 · 等待确认',
    '待命中 · 轻点圆麦开启免提连续对话',
    '⚡ 火山豆包语音 · 直接说话，边说边出字幕',
    '仅审批播报 · 详细要点 · 自动开麦',
    '审批与完成播报 · 原文精读 · 听歌混音',
    '手动播报 · 极简一句 · 自动停顿',
    '主控 · 缺 agy CLI',
    '主控 · 待登 CLI',
  ]
  for (const s of dynamicSamples) assertCleanEn(s, 'dynamic')

  // 4. Diagnostics & stage model options with Chinese saved credentials
  const creds = [
    {
      id: 'c1',
      provider: 'volcengine_voice',
      label: '火山豆包语音',
      models: [
        { id: 'm1', model: 'volc.seedasr.sauc.duration', label: '豆包流式识别 2.0', kind: 'stt' },
        { id: 'm2', model: 'doubao-seed-tts-3.0', label: '豆包团子 3.0', kind: 'tts', voice: 'multi_female_tuanzi_v3_uranus_bigtts' },
      ],
    },
    {
      id: 'c2',
      provider: 'openai_compat',
      label: '火山方舟 Ark',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      defaultModel: 'deepseek-r1',
      models: [{ id: 'm3', model: 'deepseek-r1', label: '方舟 DeepSeek R1', kind: 'brain' }],
    },
  ]
  const diag = diagnoseVoiceCombination({
    credentials: creds,
    prefs: { voiceMode: 'pipeline' },
    activeProfile: {
      stt: { provider: 'volcengine_voice', credId: 'c1', model: 'volc.seedasr.sauc.duration' },
      brain: { provider: 'openai_compat', credId: 'c2', model: 'deepseek-r1' },
      tts: { provider: 'volcengine_voice', credId: 'c1', model: 'doubao-seed-tts-3.0' },
    },
  })
  for (const field of [diag.headline, diag.detail, diag.ctaLabel, diag.bannerTitle, diag.bannerSub, diag.sttBadge, diag.sttNote, diag.brainBadge, diag.brainNote, diag.ttsBadge, diag.ttsNote]) {
    assertCleanEn(field, 'diag')
  }
  for (const stage of ['stt', 'brain', 'tts']) {
    for (const opt of getStageModelOptions(stage, creds)) {
      assertCleanEn(opt.label, `stageOpt:${stage}`)
    }
  }
})
