import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { RELAY_STATUS } from '../../hub/relay/relay-store.js'
import {
  answerBlackboardQuestion,
  buildBlackboardSecretaryBrief,
  evaluateRelayTrafficLight,
  executeSecretaryDecision,
} from '../../hub/relay/relay-secretary.js'
import { VoiceCopilotEngine, buildDynamicVoiceContext } from '../../hub/voice-copilot.js'
import { VoiceVault } from '../../hub/voice-vault.js'

function mkTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function makeTestEnv() {
  const root = mkTmpDir('pa-w2-sec-')
  const token = 'wave2-admin-token-2026'
  const hub = new HubCore({
    stateFile: path.join(root, 'hub-state.json'),
    relayStateFile: path.join(root, 'relay-state.json'),
    tokenSecret: token,
    persistDebounceMs: 0,
    completionPushDebounceMs: 0,
  })
  const vault = new VoiceVault({
    filePath: path.join(root, 'voice-vault.enc.json'),
    keyFile: path.join(root, '.voice-vault.key'),
  })
  const srv = createHubServer({
    hub,
    token,
    requireToken: true,
    logger: { info() {}, warn() {}, error() {} },
  })
  hub.nativeRelay._sendHostCommandAndWait = async () => ({ ok: true, queued: true })
  const copilot = new VoiceCopilotEngine({ hub, vault })

  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      supportsMemberIsolation: true,
      supportsRelayHostPush: true,
      harnesses: ['antigravity-ide', 'dsh'],
      workspaces: [{ cwd: '/Users/cc/pet-med', project: 'pet-med' }],
      tasks: [
        { id: 'b-w2-1', harness: 'antigravity-ide', project: 'pet-med', cwd: '/Users/cc/relay-worktrees/pet-med-w2', status: 'idle', title: '[接力·开发] 宠物用药' },
      ],
      approvals: [],
    },
  })
  hub.handleHeartbeat({
    hostId: 'mac-studio',
    hostName: 'Mac Studio',
    bridgeState: {
      supportsMemberIsolation: true,
      supportsRelayHostPush: true,
      harnesses: ['antigravity-ide', 'dsh'],
      workspaces: [{ cwd: '/Users/cc/other', project: 'other' }],
      tasks: [
        { id: 'v-w2-1', harness: 'antigravity-ide', project: 'pet-med', cwd: '/Users/cc/relay-workspaces/pet-med-w2', status: 'idle', title: '[接力·验收] 宠物用药' },
      ],
      approvals: [],
    },
  })

  return {
    root,
    token,
    hub,
    vault,
    srv,
    copilot,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

test('Case 1 (Traffic-light triage): classifies Green cruise, Yellow dispute, Yellow scope-confirm, Yellow live L2 approval, and Yellow ready-to-merge accurately', () => {
  const env = makeTestEnv()
  try {
    const relay = env.hub.nativeRelay.store.createRelay({
      title: '宠物用药温暖度精修',
      goal: '优化首页温暖度与日语顶栏',
      project: 'pet-med',
      mode: 'dual_host',
      maxRounds: 10,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-studio', hostName: 'Mac Studio', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'v-w2-1' },
    })

    // 1. Active green cruise
    const greenCard = evaluateRelayTrafficLight(relay, env.hub.nativeRelay.getRelayDetail(relay.id))
    assert.equal(greenCard.trafficLight, 'green')
    assert.equal(greenCard.decision, null)
    assert.match(greenCard.badgeLabel, /自动巡航/)

    // 2. Scope confirmation -> Yellow
    env.hub.nativeRelay.store.recordScopeProposal(relay.id, {
      acceptanceCriteria: ['日语顶栏单行不折行', '真实根路径 / 可进入'],
      nonGoals: ['不改动 main 主干'],
      summary: '聚焦温暖度与多语言',
    })
    const scopeCard = evaluateRelayTrafficLight(
      env.hub.nativeRelay.store.get(relay.id),
      env.hub.nativeRelay.getRelayDetail(relay.id),
    )
    assert.equal(scopeCard.trafficLight, 'yellow')
    assert.equal(scopeCard.decision.kind, 'scope_confirm')
    assert.ok(scopeCard.decision.options.some(o => o.action === 'confirm_scope'))

    // 3. Dispute -> Yellow with builder vs verifier options
    env.hub.nativeRelay.store.confirmScope(relay.id)
    env.hub.nativeRelay.store.recordDispute(relay.id, {
      role: 'builder',
      builderClaim: '暗黑模式不在本次需求范围内',
      verifierClaim: '建议顺便把暗黑模式也补上',
    })
    const disputeCard = evaluateRelayTrafficLight(
      env.hub.nativeRelay.store.get(relay.id),
      env.hub.nativeRelay.getRelayDetail(relay.id),
    )
    assert.equal(disputeCard.trafficLight, 'yellow')
    assert.equal(disputeCard.decision.kind, 'dispute')
    assert.match(disputeCard.decision.whyPlain, /暗黑模式不在本次需求范围内/)
    assert.equal(disputeCard.decision.options.length, 2)

    // 4. Live dangerous approval (`rm -rf`) overrides status as highest-urgency Yellow L2 gate
    env.hub.hosts.get('mac-air').bridgeState.approvals = [
      {
        code: 'AP-RM99',
        agentId: 'b-w2-1',
        toolName: 'run_command',
        commandLine: 'rm -rf /tmp/old-cache && git push origin main',
        title: '清理并强制推主干',
      },
    ]
    const l2Card = evaluateRelayTrafficLight(
      env.hub.nativeRelay.store.get(relay.id),
      env.hub.nativeRelay.getRelayDetail(relay.id),
    )
    assert.equal(l2Card.trafficLight, 'yellow')
    assert.equal(l2Card.decision.kind, 'live_approval')
    assert.equal(l2Card.decision.riskLevel, 'L2')
    assert.equal(l2Card.decision.options[0].requiresConfirm, true)

    // 5. Clear approval & mark Approved -> Yellow ready-to-merge with requiresConfirm=true on merge option
    env.hub.hosts.get('mac-air').bridgeState.approvals = []
    env.hub.nativeRelay.store.update(relay.id, r => {
      r.status = RELAY_STATUS.APPROVED
      r.dispute = null
      r.completedAt = Date.now()
    })
    const approvedCard = evaluateRelayTrafficLight(
      env.hub.nativeRelay.store.get(relay.id),
      env.hub.nativeRelay.getRelayDetail(relay.id),
    )
    assert.equal(approvedCard.trafficLight, 'yellow')
    assert.equal(approvedCard.decision.kind, 'ready_to_merge')
    const mergeOpt = approvedCard.decision.options.find(o => o.action === 'merge')
    assert.ok(mergeOpt)
    assert.equal(mergeOpt.requiresConfirm, true)
  } finally {
    env.cleanup()
  }
})

test('Case 2 (0ms Black-Box Q&A): accurately diagnoses EOF crashes, P1 blockers, guard stats, and pending decisions with zero LLM hallucination', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    engine.streamCrashAutoResumeDelayMs = 0
    const relay = engine.store.createRelay({
      title: '宠物多语言排查',
      goal: '修日语顶栏折行与西语毒物警报',
      project: 'pet-med',
      mode: 'same_host',
      maxRounds: 8,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'v-w2-1' },
    })

    // Trigger real EOF auto-resume, 0-round self-heal, handoff, and P1 review rejection
    await engine.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: 'b-w2-1',
      lastOutput: 'stream reading error: unexpected EOF (attempt 8)',
    })
    await engine.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: 'b-w2-1',
      lastOutput: '我修好了但是忘记附交棒单了',
    })
    await engine.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: 'b-w2-1',
      lastOutput: '<<<RELAY_HANDOFF {"summary":"初版修复提交","changed_files":["petI18n.ts"],"commit_sha":"aa11223","build_status":"passed"} >>>',
    })
    await engine.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: 'v-w2-1',
      lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"日语顶栏仍折行","issues":[{"severity":"P1","title":"日语顶栏成分チェック折成两行","evidence":"见 01_ja.png"}],"passed_items":["首页温暖度正常"]} >>>',
    })

    // Q1: Bottleneck / black-box diagnosis
    const qDiag = await answerBlackboardQuestion({
      relayEngine: engine,
      relayId: relay.id,
      question: '现在卡在哪了？帮我查黑匣子',
    })
    assert.equal(qDiag.ok, true)
    assert.equal(qDiag.mode, 'deterministic')
    assert.match(qDiag.answer, /日语顶栏成分チェック折成两行/)
    assert.match(qDiag.answer, /断流自动续写 1 次/)
    assert.match(qDiag.answer, /0 轮静默补齐交棒 1 次/)

    // Q2: Guard stats
    const qGuards = await answerBlackboardQuestion({
      relayEngine: engine,
      relayId: relay.id,
      question: '黑板护栏刚才都帮我干了啥？',
    })
    assert.match(qGuards.answer, /0 轮自愈 1 次/)
    assert.match(qGuards.answer, /断流自动续写 1 次/)

    // Q3: Pending decision check -> currently Green autonomous cruise
    const qDec = await answerBlackboardQuestion({
      relayEngine: engine,
      relayId: relay.id,
      question: '有什么需要我拍板的？',
    })
    assert.match(qDec.answer, /绿灯自动巡航/)

    // Q4: Results check -> reports locked passes accurately
    const qRes = await answerBlackboardQuestion({
      relayEngine: engine,
      relayId: relay.id,
      question: '目前成果怎么样？',
    })
    assert.match(qRes.answer, /已锁定 1 项达标|已经锁定 1 项达标/)
  } finally {
    env.cleanup()
  }
})

test('Case 3 (Voice Secretary Native Mode): answers Blackboard status, rules on dispute by voice, and relays boss note faithfully', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    const relay = engine.store.createRelay({
      title: '语音税费计算器',
      goal: '修复养老金退税公式',
      project: 'tax-calc',
      mode: 'same_host',
      maxRounds: 8,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calc', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calc', sessionId: 'v-w2-1' },
    })
    engine.store.recordDispute(relay.id, {
      role: 'builder',
      builderClaim: '不想重做整个页面配色',
      verifierClaim: '养老金滑块退税公式没生效，必须修',
    })

    // Add a lower-urgency Approved relay alongside the Dispute relay to verify multi-relay priority sorting
    const approvedRelay = engine.store.createRelay({
      title: '个税退税已通过',
      goal: '等合并收尾',
      project: 'tax-calc-done',
      mode: 'same_host',
      maxRounds: 8,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calc', sessionId: 'b-w2-2' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calc', sessionId: 'v-w2-2' },
    })
    engine.store.update(approvedRelay.id, r => {
      r.status = RELAY_STATUS.APPROVED
      r.completedAt = Date.now()
    })

    // 1. Boss asks Blackboard progress by voice (native free mode, 0 cloud LLM!)
    // Must report BOTH pending items AND prioritize the higher-urgency Dispute over Ready-to-Merge!
    const turn1 = await env.copilot.runBrainTurn({
      text: '黑板进度怎么样了？有什么分歧要我拍板？',
      voiceSessionId: 'v-boss-1',
    })
    assert.equal(turn1.ok, true)
    assert.equal(turn1.action.type, 'relay_brief')
    assert.match(turn1.spokenReply, /2 件事等你拍板/)
    assert.match(turn1.spokenReply, /最紧急.*语音税费计算器/)
    assert.match(turn1.spokenReply, /分歧|拍板/)

    // 2. Boss rules by voice: "听验收机的"
    const turn2 = await env.copilot.runBrainTurn({
      text: '双机分歧听验收机的',
      voiceSessionId: 'v-boss-1',
    })
    assert.equal(turn2.ok, true)
    assert.equal(turn2.action.type, 'relay_resolve_dispute')
    assert.equal(turn2.execution.executed, true)
    assert.equal(engine.store.get(relay.id).status, RELAY_STATUS.ACTIVE)
    const diag = engine.getRelayDiagnostics(relay.id)
    assert.ok(diag.events.some(e => e.code === 'SECRETARY_DECISION_APPLIED'))

    // 3. Boss speaks follow-up guidance to Blackboard
    const turn3 = await env.copilot.runBrainTurn({
      text: '给双机插话说：养老金滑块最大支持 12000 元',
      voiceSessionId: 'v-boss-1',
    })
    assert.equal(turn3.ok, true)
    assert.equal(turn3.action.type, 'relay_intervene')
    assert.equal(turn3.execution.executed, true)
    assert.ok(
      (engine.store.get(relay.id).humanNotes || []).some(n => n.text.includes('养老金滑块最大支持 12000 元')),
    )
  } finally {
    env.cleanup()
  }
})

test('Case 4 (Hard Red-Light Safety Gate): merge requires confirmMerge=true over HTTP AND 3-digit L2 spoken PIN over voice', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    const relay = engine.store.createRelay({
      title: '宠物温暖度发布',
      goal: '终验后安全合并',
      project: 'pet-med',
      mode: 'same_host',
      maxRounds: 8,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'v-w2-1' },
    })
    engine.store.update(relay.id, r => {
      r.status = RELAY_STATUS.APPROVED
      r.completedAt = Date.now()
    })

    // 1. Direct executeSecretaryDecision merge WITHOUT confirmMerge=true MUST be rejected!
    const blockedHttp = await executeSecretaryDecision({
      relayEngine: engine,
      hub: env.hub,
      relayId: relay.id,
      action: 'merge',
      confirmMerge: false,
    })
    assert.equal(blockedHttp.ok, false)
    assert.equal(blockedHttp.code, 'MERGE_CONFIRM_REQUIRED')
    assert.equal(engine.store.get(relay.id).cleanupStatus.mergeState, '')

    // 2. Voice merge request -> boss cancels ("算了，取消") -> MUST cancel cleanly with ZERO bogus host commands!
    const queuedCommands = []
    const origQueue = env.hub.queueCommand.bind(env.hub)
    env.hub.queueCommand = (hostId, payload) => {
      queuedCommands.push({ hostId, payload })
      return origQueue(hostId, payload)
    }
    const askCancel = await env.copilot.runBrainTurn({
      text: '把双机黑板合并到 main',
      voiceSessionId: 'v-merge-cancel',
    })
    assert.equal(askCancel.execution.requiresPin, true)
    const cancelled = await env.copilot.runBrainTurn({
      text: '算了，取消',
      voiceSessionId: 'v-merge-cancel',
    })
    assert.equal(cancelled.fastPath, 'l2_pin_rejected')
    assert.equal(cancelled.execution.cancelled, true)
    assert.equal(queuedCommands.length, 0, 'Cancelling relay merge PIN must NEVER send bogus deny command to host')
    assert.equal(engine.store.get(relay.id).cleanupStatus.mergeState, '')

    // 3. Voice merge request MUST NOT merge directly — MUST issue 3-digit L2 PIN challenge!
    const askMerge = await env.copilot.runBrainTurn({
      text: '把双机黑板合并到 main',
      voiceSessionId: 'v-merge-1',
    })
    assert.equal(askMerge.ok, true)
    assert.equal(askMerge.execution.requiresPin, true)
    assert.equal(askMerge.execution.riskLevel, 'L2')
    assert.ok(askMerge.pinChallenge?.pin)
    assert.equal(engine.store.get(relay.id).cleanupStatus.mergeState, '')

    // 4. Wrong PIN MUST NOT trigger merge
    const wrongPin = askMerge.pinChallenge.pin === '123' ? '456' : '123'
    const badAttempt = await env.copilot.runBrainTurn({
      text: wrongPin,
      voiceSessionId: 'v-merge-1',
    })
    assert.equal(badAttempt.fastPath, 'l2_pin_mismatch')
    assert.equal(engine.store.get(relay.id).cleanupStatus.mergeState, '')

    // 5. Correct 3-digit spoken PIN triggers real merge cleanly!
    const okAttempt = await env.copilot.runBrainTurn({
      text: `确认码 ${askMerge.pinChallenge.pin}`,
      voiceSessionId: 'v-merge-1',
    })
    assert.equal(okAttempt.fastPath, 'l2_pin_matched')
    assert.equal(okAttempt.execution.executed, true)
    assert.equal(engine.store.get(relay.id).cleanupStatus.mergeState, 'merging')
  } finally {
    env.cleanup()
  }
})

test('Case 5 (BYOK Brain Anti-Expansion Guard + Proactive Walk Mode Briefing): prevents hallucinated jargon on relay_intervene and briefs yellow decisions cleanly', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    const relay = engine.store.createRelay({
      title: '宠物按钮放大',
      goal: '放大移动端主要按钮',
      project: 'pet-med',
      mode: 'same_host',
      maxRounds: 6,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'v-w2-1' },
    })

    // Configure fake BYOK brain profile that tries to bloat user's short spoken instruction with invented jargon
    env.copilot._resolveEffectiveProfile = () => ({
      brain: { provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test' },
    })
    env.copilot._callBrainModel = async () => ({
      ok: true,
      rawText: JSON.stringify({
        spokenReply: '好的，已经把你的要求发给双机了。',
        action: {
          type: 'relay_intervene',
          relayId: relay.id,
          prompt: '请全面重构 Tailwind CSS flexbox media-query viewport breakpoint 与 WCAG AAA accessibility padding matrix，把按钮调大一点',
        },
      }),
    })

    const turn = await env.copilot.runBrainTurn({
      text: '告诉双机把按钮调大一点',
      voiceSessionId: 'v-byok-guard',
    })
    assert.equal(turn.ok, true)
    assert.equal(turn.execution.promptGuarded, true)
    const savedNotes = engine.store.get(relay.id).humanNotes || []
    const lastNote = savedNotes[savedNotes.length - 1]?.text || ''
    assert.match(lastNote, /把按钮调大一点/)
    assert.doesNotMatch(lastNote, /Tailwind|WCAG|flexbox/i)

    // Proactive Walk Mode briefing for a Yellow-Light dispute
    engine.store.recordDispute(relay.id, {
      role: 'builder',
      builderClaim: '按钮已经够大了',
      verifierClaim: '390px 屏幕上点按高度只有 28px',
    })
    const briefRes = await env.copilot.buildProactiveBriefing({
      kind: 'relay_decision',
      agentId: relay.id,
      voiceSessionId: 'v-walk-1',
    })
    assert.equal(briefRes.ok, true)
    assert.equal(briefRes.expectReply, true)
    assert.match(briefRes.spokenReply, /黑板管家提醒/)
  } finally {
    env.cleanup()
  }
})

test('Case 6 (HTTP Secretary API + STRICT Family Member Isolation Firewall): Admin gets full Secretary API while shared members get 403 & zero voice leakage', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    const relay = engine.store.createRelay({
      title: '管理员机密黑板项目',
      goal: '仅管理员可见',
      project: 'secret-app',
      mode: 'same_host',
      maxRounds: 6,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/secret-app', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/secret-app', sessionId: 'v-w2-1' },
    })
    engine.store.recordScopeProposal(relay.id, {
      acceptanceCriteria: ['完成内部核心修复'],
      nonGoals: ['不碰主干'],
      summary: '管理员私有范围',
    })

    const req = (method, url, { tok = env.token, body = {} } = {}) =>
      env.srv.dispatchRequest({
        method,
        url,
        headers: { authorization: `Bearer ${tok}`, 'user-agent': 'PocketAgentsWave2Test/1.0' },
        body,
        remoteAddress: '127.0.0.1',
      })

    // 1. Admin can call all 3 Secretary HTTP endpoints cleanly
    const adminBrief = await req('GET', '/api/relay/secretary/brief')
    assert.equal(adminBrief.status, 200)
    assert.equal(adminBrief.json.yellowCount, 1)

    const adminAsk = await req('POST', '/api/relay/secretary/ask', {
      body: { relayId: relay.id, question: '有什么需要我拍板的？' },
    })
    assert.equal(adminAsk.status, 200)
    assert.match(adminAsk.json.answer, /范围/)

    // 2. Create family member & verify 403 on every /api/relay/secretary/* endpoint!
    const createMem = await req('POST', '/api/members', {
      body: { name: 'FamilyMember', allowedHostIds: ['mac-air'], allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
    })
    const memAuth = await req('POST', '/api/auth/verify', {
      tok: createMem.json.member.accessPassword,
      body: { deviceId: 'family-phone-w2' },
    })
    const memToken = memAuth.json.deviceToken
    const memberObj = env.hub.getActiveMember(createMem.json.member.id)

    assert.equal((await req('GET', '/api/relay/secretary/brief', { tok: memToken })).status, 403)
    assert.equal((await req('POST', '/api/relay/secretary/ask', { tok: memToken, body: { question: '进度' } })).status, 403)
    assert.equal((await req('POST', '/api/relay/secretary/decide', { tok: memToken, body: { relayId: relay.id, action: 'confirm_scope' } })).status, 403)

    // 3. Family member voice context MUST have zero relays & zero leakage!
    const memVoiceCtx = buildDynamicVoiceContext(env.hub, { member: memberObj })
    assert.deepEqual(memVoiceCtx.relays, [])
    assert.deepEqual(memVoiceCtx.relayDecisions, [])
    assert.deepEqual(memVoiceCtx.relayCompact, [])

    const memTurn = await env.copilot.runBrainTurn({
      text: '黑板进度怎么样？管理员机密黑板项目怎么了？',
      voiceSessionId: 'v-mem-1',
      member: memberObj,
    })
    assert.doesNotMatch(memTurn.spokenReply, /管理员机密黑板项目|内部核心修复/)

    const memDirectAction = await env.copilot._executeRelaySecretaryAction(
      { type: 'relay_confirm_scope', relayId: relay.id },
      memVoiceCtx,
      { member: memberObj },
    )
    assert.equal(memDirectAction.executed, false)
    assert.equal(memDirectAction.blockedByPolicy, 'member_forbidden')

    const memProactive = await env.copilot.buildProactiveBriefing({
      kind: 'relay_decision',
      agentId: relay.id,
      member: memberObj,
    })
    assert.equal(memProactive.ok, false)
    assert.equal(memProactive.statusCode, 403)

    // 4. Admin confirms scope via Secretary HTTP decide -> relay transitions cleanly to ACTIVE!
    const adminDecide = await req('POST', '/api/relay/secretary/decide', {
      body: { relayId: relay.id, action: 'confirm_scope' },
    })
    assert.equal(adminDecide.status, 200)
    assert.equal(adminDecide.json.ok, true)
    assert.equal(engine.store.get(relay.id).status, RELAY_STATUS.ACTIVE)
  } finally {
    env.cleanup()
  }
})

test('Case 7 (Super-Agent Manager Boundary): strictly rejects direct code-edit or arbitrary shell actions through Secretary', async () => {
  const env = makeTestEnv()
  try {
    const engine = env.hub.nativeRelay
    const relay = engine.store.createRelay({
      title: '只管黑板不乱改代码',
      goal: '边界测试',
      project: 'pet-med',
      mode: 'same_host',
      maxRounds: 6,
      builder: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'b-w2-1' },
      verifier: { hostId: 'mac-air', hostName: 'MacBook Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'v-w2-1' },
    })

    for (const badAction of ['edit_file', 'write_file', 'run_command', 'git_push_main', 'delete_repo', '']) {
      const res = await executeSecretaryDecision({
        relayEngine: engine,
        hub: env.hub,
        relayId: relay.id,
        action: badAction,
      })
      assert.equal(res.ok, false)
      assert.equal(res.code, 'ACTION_NOT_ALLOWED')
    }

    const brief = buildBlackboardSecretaryBrief(engine)
    assert.equal(brief.ok, true)
    assert.equal(brief.activeCount, 1)
  } finally {
    env.cleanup()
  }
})
