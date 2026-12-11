import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { VoiceCopilotEngine } from '../../hub/voice-copilot.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import {
  classifyVoiceReply,
  parsePlaybackControlFastPath,
  resolveNewWorkspacePath,
  sanitizeWorkspaceFolderName,
} from '../../hub/voice-harness.js'
import { evaluateBargeInUtterance } from '../../hub/web/src/voice/bargeInGate.js'

test('Voice Harness v1: classifyVoiceReply & 0ms playback/queue fast-path resist false triggers', () => {
  // Mini Health-derived affirmation / rejection / hedge classification
  for (const y of ['对', '可以', '行吧', '好的', '确认创建', '对的，对的，就。', 'ok', '没问题']) {
    assert.equal(classifyVoiceReply(y), 'yes', `"${y}" should classify as yes`)
  }
  for (const n of ['不对', '算了', '取消', '不要建', '不行', '先不']) {
    assert.equal(classifyVoiceReply(n), 'no', `"${n}" should classify as no`)
  }
  for (const a of ['等等', '没听清', '再说一遍', '嗯', '行吗']) {
    assert.equal(classifyVoiceReply(a), 'ambiguous', `"${a}" should classify as ambiguous`)
  }
  // Crucial guard: "好的，但是换个目录" MUST NOT classify as yes!
  assert.notEqual(classifyVoiceReply('好的，但是换个目录'), 'yes')
  assert.notEqual(classifyVoiceReply('不对，换mini2'), 'yes')

  // 0ms playback speed & queue navigation
  assert.equal(parsePlaybackControlFastPath('快一点', 1.0)?.speechRate, 1.25)
  assert.equal(parsePlaybackControlFastPath('加速', 1.75)?.speechRate, 2.0)
  assert.equal(parsePlaybackControlFastPath('再加速', 2.0)?.speechRate, 2.25)
  assert.equal(parsePlaybackControlFastPath('再加速', 3.0)?.speechRate, 3.0)
  assert.equal(parsePlaybackControlFastPath('慢一点', 1.0)?.speechRate, 0.75)
  assert.equal(parsePlaybackControlFastPath('1.5倍速', 1.0)?.speechRate, 1.5)
  assert.equal(parsePlaybackControlFastPath('恢复原速', 1.5)?.speechRate, 1.0)
  assert.equal(parsePlaybackControlFastPath('下一条', 1.0)?.kind, 'queue_next')
  assert.equal(parsePlaybackControlFastPath('跳过', 1.0)?.kind, 'queue_next')
  assert.equal(parsePlaybackControlFastPath('上一条', 1.0)?.kind, 'queue_prev')
  assert.equal(parsePlaybackControlFastPath('再念一遍', 1.0)?.kind, 'queue_repeat')
  assert.equal(parsePlaybackControlFastPath('暂停播报', 1.0)?.kind, 'queue_pause')
  assert.equal(parsePlaybackControlFastPath('继续播报', 1.0)?.kind, 'queue_resume')
  assert.equal(parsePlaybackControlFastPath('先不聊了', 1.0)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('挂断', 1.0)?.kind, 'handsfree_pause')
  assert.equal(parsePlaybackControlFastPath('休息一下', 1.0)?.kind, 'handsfree_pause')
  // Normal task sentences must NOT trigger playback fast-path
  assert.equal(parsePlaybackControlFastPath('帮我给网站提速优化一下', 1.0), null)
  assert.equal(parsePlaybackControlFastPath('新建任务查日志', 1.0), null)

  // Path traversal & workspace folder sanitization
  assert.equal(sanitizeWorkspaceFolderName('../evil/dir'), 'evil-dir')
  assert.equal(resolveNewWorkspacePath(['/Users/cc/deepseekharness-remote', '/Users/cc/mini-health'], 'my-video-app'), '/Users/cc/my-video-app')
  assert.equal(resolveNewWorkspacePath([], 'fresh-app'), '~/fresh-app')

  // Barge-in gate accepts speed/queue commands mid-playback
  for (const cmd of ['快一点', '1.5倍速', '上一条', '重播', '慢一点', '先不聊了', '挂断']) {
    assert.equal(evaluateBargeInUtterance(cmd, '正在播报一条长总结内容').accept, true, `barge-in should accept "${cmd}"`)
  }
})

test('Voice Harness v1: multi-turn new-task validation with NEW workspace creation, mid-draft correction, 0ms commit, and off-topic cancel', async () => {
  const hub = new HubCore()
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote', '/Users/cc/mini-health'],
      tasks: [{ id: 't1', title: '语音改造', harness: 'antigravity-ide', status: 'idle', cwd: '/Users/cc/deepseekharness-remote' }],
      approvals: [],
    },
  })
  hub.handleHeartbeat({
    hostId: 'no2demac-mini',
    hostName: 'no2mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/no2/project-a', '/Users/no2/project-b'],
      tasks: [{ id: 't2', title: '后台任务', harness: 'codex', status: 'idle', cwd: '/Users/no2/project-a' }],
      approvals: [],
    },
  })

  const vault = new VoiceVault({ vaultFile: '', secret: 'test-harness-secret' })
  await vault.init()
  const engine = new VoiceCopilotEngine({ hub, vault })

  // 1. 0ms playback speed fast-path persists speechRate into vault prefs
  const speedRes = await engine.runBrainTurn({ text: '快一点', voiceSessionId: 'vh1' })
  assert.equal(speedRes.ok, true)
  assert.equal(speedRes.fastPath, 'playback_control')
  assert.equal(speedRes.playbackControl.speechRate, 1.25)
  assert.equal(vault.state.prefs.speechRate, 1.25)

  // 2. Multi-turn new task with NEW workspace + mid-draft host switch correction + 0ms commit
  const bareNew = await engine.runBrainTurn({ text: '帮我新建个任务', voiceSessionId: 'vh_bare' })
  assert.equal(bareNew.fastPath, 'draft_start', '"帮我新建个任务" must trigger draft_start immediately')
  assert.equal(bareNew.draftCard.status, 'collecting')
  assert.match(bareNew.spokenReply, /哪台电脑/)

  const s1 = await engine.runBrainTurn({ text: '帮我新建一个任务查一下登录超时', voiceSessionId: 'vh2' })
  assert.equal(s1.fastPath, 'draft_start')
  assert.equal(s1.execution.executed, false)
  assert.equal(s1.draftCard.status, 'collecting')
  assert.match(s1.spokenReply, /哪台电脑/)
  assert.equal(hub.hosts.get('ccdemacbook-air').commands.length, 0)

  const s2 = await engine.runBrainTurn({ text: 'Air，新建工作区叫 login-fix', voiceSessionId: 'vh2' })
  assert.equal(s2.draftCard.status, 'awaiting_confirm')
  assert.equal(s2.draftCard.hostId, 'ccdemacbook-air')
  assert.equal(s2.draftCard.createDir, true)
  assert.equal(s2.draftCard.cwd, '/Users/cc/login-fix')
  assert.match(s2.spokenReply, /新建工作区「login-fix」/)
  assert.match(s2.spokenReply, /确认创建吗/)

  // Correction before confirming: switch host to mini2!
  const s3 = await engine.runBrainTurn({ text: '不对，换 mini2', voiceSessionId: 'vh2' })
  assert.equal(s3.draftCard.status, 'awaiting_confirm')
  assert.equal(s3.draftCard.hostId, 'no2demac-mini')
  assert.equal(s3.draftCard.cwd, '/Users/no2/login-fix')
  assert.equal(s3.draftCard.createDir, true)
  assert.equal(hub.hosts.get('no2demac-mini').commands.length, 0)

  // 0ms deterministic commit on "可以"
  const s4 = await engine.runBrainTurn({ text: '可以', voiceSessionId: 'vh2' })
  assert.equal(s4.fastPath, 'draft_commit')
  assert.equal(s4.execution.executed, true)
  assert.equal(s4.draftCard, null)
  const miniCmds = hub.hosts.get('no2demac-mini').commands
  assert.equal(miniCmds.length, 1)
  assert.equal(miniCmds[0].type, 'new_session')
  assert.equal(miniCmds[0].cwd, '/Users/no2/login-fix')
  assert.equal(miniCmds[0].createDir, true)
  assert.equal(miniCmds[0].prompt, '查一下登录超时')

  // 3. New workspace WITHOUT name yet -> asks name -> bare name reply -> 1-tap screen card confirmation!
  const n1 = await engine.runBrainTurn({ text: '在 Air 上新建工作区写个视频脚本', voiceSessionId: 'vh3' })
  assert.equal(n1.draftCard.hostId, 'ccdemacbook-air')
  assert.equal(n1.draftCard.workspaceMode, 'new')
  assert.equal(n1.draftCard.status, 'collecting')
  assert.match(n1.spokenReply, /叫什么名字/)

  const n2 = await engine.runBrainTurn({ text: 'travel-bot', voiceSessionId: 'vh3' })
  assert.equal(n2.draftCard.status, 'awaiting_confirm')
  assert.equal(n2.draftCard.cwd, '/Users/cc/travel-bot')
  assert.equal(n2.draftCard.createDir, true)

  const n3 = engine.resolveDraftAction({ voiceSessionId: 'vh3', action: 'confirm' })
  assert.equal(n3.ok, true)
  assert.equal(n3.execution.executed, true)
  assert.equal(hub.hosts.get('ccdemacbook-air').commands[0].cwd, '/Users/cc/travel-bot')
  assert.equal(hub.hosts.get('ccdemacbook-air').commands[0].createDir, true)

  // 4. Off-topic interruption while awaiting confirmation safely cancels draft with explicit notice
  await engine.runBrainTurn({ text: '在 Air 上新建工作区叫 temp-demo 帮我跑测试', voiceSessionId: 'vh4' })
  assert.ok(engine.getActiveDraft('vh4'))
  const off = await engine.runBrainTurn({ text: '现在有什么任务进度', voiceSessionId: 'vh4' })
  assert.equal(engine.getActiveDraft('vh4'), null, 'off-topic turn must discard unconfirmed draft')
  assert.match(off.spokenReply, /还没确认，我先不建了/)
  assert.equal(hub.hosts.get('ccdemacbook-air').commands.length, 1, 'no extra task should be created')

  // 5. LLM blind `create_task` guardrail: even if LLM brain emits `create_task`, Harness stages for confirmation!
  const credRes = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'Mock Brain',
    apiKey: 'sk-mock',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'deepseek-v4-1-flash-261017',
  })
  const profRes = await vault.upsertProfile({
    name: 'Mock Brain Prof',
    brain: { provider: 'openai_compat', credId: credRes.credential.id, model: 'deepseek-v4-1-flash-261017' },
  })
  const llmEngine = new VoiceCopilotEngine({
    hub,
    vault,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              spokenReply: '好的，我帮你建好了。',
              action: { type: 'create_task', hostId: 'ccdemacbook-air', prompt: '写一个定时爬虫' },
            }),
          },
        }],
      }),
    }),
  })
  const guarded = await llmEngine.runBrainTurn({
    text: '帮我在 Air 上搞个定时爬虫',
    voiceSessionId: 'vh5',
    profileId: profRes.profile.id,
  })
  assert.equal(guarded.fastPath, 'draft_staged_from_brain')
  assert.equal(guarded.execution.executed, false, 'LLM must NEVER blind-create without workspace validation & confirmation')
  assert.ok(guarded.draftCard)
  assert.match(guarded.spokenReply, /已有项目还是新建工作区/)
})

test('Voice Harness v1 UI contracts: center AI hero icon without text label, docked AI tab, speed pill, queue bar, and draft card', () => {
  const rootDir = resolve(process.cwd())
  const bottomTabsSrc = readFileSync(resolve(rootDir, 'hub/web/src/components/BottomTabs.tsx'), 'utf8')
  const walkSrc = [
    readFileSync(resolve(rootDir, 'hub/web/src/components/VoiceCopilotSheets.tsx'), 'utf8'),
    readFileSync(resolve(rootDir, 'hub/web/src/components/walk/WalkCanvas.tsx'), 'utf8'),
    readFileSync(resolve(rootDir, 'hub/web/src/components/walk/WalkQueueAndTriageCard.tsx'), 'utf8'),
    readFileSync(resolve(rootDir, 'hub/web/src/components/walk/WalkDraftAndPinCard.tsx'), 'utf8'),
    readFileSync(resolve(rootDir, 'hub/web/src/voice/useWalkAudioPipeline.ts'), 'utf8'),
    readFileSync(resolve(rootDir, 'hub/web/src/voice/useWalkStreamAndBench.ts'), 'utf8'),
  ].join('\n')
  const ctrlSrc = readFileSync(resolve(rootDir, 'hub/web/src/controller.js'), 'utf8')

  assert.match(bottomTabsSrc, /id="tab-ai"/)
  assert.match(bottomTabsSrc, /tab-ai-hero/)
  assert.match(bottomTabsSrc, /tab-ai-orb/)
  assert.match(bottomTabsSrc, /hasReadyCloudVoiceConfig/, 'center tab must adaptively gate AI Orb on ready cloud voice keys')
  assert.match(bottomTabsSrc, /id="tab-files"/, 'classic Files tab must show when no cloud AI voice key is ready')
  assert.match(bottomTabsSrc, /<span>项目文件<\/span>/, 'classic Files label must render when AI keys are not configured')
  assert.match(walkSrc, /walkSpeedPillBtn/)
  assert.match(walkSrc, /walk-queue-bar/)
  assert.match(walkSrc, /id="walkDraftCard"/)
  assert.match(walkSrc, /aiTabMount/)
  assert.match(walkSrc, /stayHandsFreeLoop/)
  assert.match(walkSrc, /handsfree_pause/)
  assert.match(walkSrc, /mic_probe/)
  const walkAudioSrc = readFileSync(resolve(rootDir, 'hub/web/src/voice/walkAudio.ts'), 'utf8')
  assert.match(walkAudioSrc, /export class AdaptiveLevelVad/)
  assert.match(walkAudioSrc, /js_vad_agc_plateau/)
  assert.match(ctrlSrc, /tab-ai-active/)
})

test('Workspace matching beyond top-8/top-4, spoken Chinese digits (CC 幺二九 -> CC1129), and cross-host auto-resolve', async () => {
  const { matchExistingWorkspaceInText } = await import('../../hub/voice-harness.js')
  const { buildDynamicVoiceContext } = await import('../../hub/voice-copilot.js')

  const manyWorkspaces = Array.from({ length: 14 }, (_, i) => `/Users/cc/project-${i + 1}`)
  manyWorkspaces.push('/Users/cc/CC1129')
  const presentedTop4 = manyWorkspaces.slice(0, 4).map((cwd, idx) => ({
    slot: idx + 1,
    cwd,
    label: `project-${idx + 1}`,
  }))

  // 1. Folder #15 (CC1129) must still match even when presentedWorkspaces only contains top 4!
  const hitExact = matchExistingWorkspaceInText('在 CC1129 里面', manyWorkspaces, presentedTop4)
  assert.deepEqual(hitExact, { cwd: '/Users/cc/CC1129', label: 'CC1129' })

  // 2. Spoken Chinese digits & ASR 1-char slip ("是 CC 幺二九" / "CC 幺幺二九") match CC1129
  const hitSpokenFull = matchExistingWorkspaceInText('叫 CC 幺幺二九 里面', manyWorkspaces, presentedTop4)
  assert.deepEqual(hitSpokenFull, { cwd: '/Users/cc/CC1129', label: 'CC1129' })

  const hitSpokenSlip = matchExistingWorkspaceInText('是 CC 幺二九', manyWorkspaces, presentedTop4)
  assert.deepEqual(hitSpokenSlip, { cwd: '/Users/cc/CC1129', label: 'CC1129' })

  // 3. buildDynamicVoiceContext preserves workspaces past index 8 (up to 60)
  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: "CC's MacBook Air",
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote', '/Users/cc/mini-health'],
      tasks: [],
      approvals: [],
    },
  })
  hub.handleHeartbeat({
    hostId: 'no2demac-mini',
    hostName: 'no2的Mac mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: manyWorkspaces,
      tasks: [],
      approvals: [],
    },
  })

  const ctx = buildDynamicVoiceContext(hub)
  const miniCtx = ctx.hosts.find(h => h.hostId === 'no2demac-mini')
  assert.ok(miniCtx.workspaces.includes('/Users/cc/CC1129'), 'buildDynamicVoiceContext must NOT truncate folder #15')

  // 4. Cross-host unique workspace auto-resolution fills host + cwd + prompt in one turn!
  const vault = new VoiceVault({ vaultFile: '', secret: 'test-cross-secret' })
  await vault.init()
  const engine = new VoiceCopilotEngine({ hub, vault })
  const res = await engine.runBrainTurn({
    text: '在 CC1129 里面新建一个任务，分析一下公司问题',
    voiceSessionId: 'vh_cross',
  })
  assert.equal(res.fastPath, 'draft_start')
  assert.equal(res.draftCard.status, 'awaiting_confirm')
  assert.equal(res.draftCard.hostId, 'no2demac-mini')
  assert.equal(res.draftCard.cwd, '/Users/cc/CC1129')
  assert.match(res.spokenReply, /CC1129/)
})

test('Universal anti-false-claim guard blocks hallucinated new-task claims, normalizes action aliases, and reports queueCommand failures honestly', async () => {
  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: "CC's MacBook Air",
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote', '/Users/cc/CC1129'],
      tasks: [{ id: 's1', title: '常规对话', status: 'idle', updatedAt: Date.now() }],
      approvals: [],
    },
  })

  const vault = new VoiceVault({ vaultFile: '', secret: 'test-fc-secret' })
  await vault.init()
  const credRes = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'Mock Brain',
    apiKey: 'sk-mock',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'deepseek-v4-1-flash-261017',
  })
  const profRes = await vault.upsertProfile({
    name: 'Mock Brain Prof',
    brain: { provider: 'openai_compat', credId: credRes.credential.id, model: 'deepseek-v4-1-flash-261017' },
  })

  let mockReplyPayload = {
    spokenReply: '好的，已经为您在 CC1129 目录下新建了任务，正在分析这个公司目前遇到的问题。',
    action: { type: 'none' },
  }
  const engine = new VoiceCopilotEngine({
    hub,
    vault,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(mockReplyPayload) } }],
      }),
    }),
  })

  // 1. Hallucinated "已新建任务" with action.type='none' and ZERO pending approvals MUST be blocked!
  const blocked = await engine.runBrainTurn({
    text: '分析一下这个公司现在还有遇到的哪些问题',
    voiceSessionId: 'vh_fc1',
    profileId: profRes.profile.id,
  })
  assert.equal(blocked.execution.executed, false)
  assert.equal(blocked.execution.falseClaimBlocked, true)
  assert.equal(blocked.expectReply, true)
  assert.match(blocked.spokenReply, /实际还没有向电脑下发新建任务/)
  assert.doesNotMatch(blocked.spokenReply, /已经为您.*新建了任务/)

  // 2. LLM action alias `new_session` normalizes to `create_task` and stages draft instead of silently dropping!
  mockReplyPayload = {
    spokenReply: '好的，马上帮你在 CC1129 启动分析。',
    action: { type: 'new_session', hostId: 'ccdemacbook-air', cwd: '/Users/cc/CC1129', prompt: '分析公司问题' },
  }
  const aliased = await engine.runBrainTurn({
    text: '帮我在 CC1129 跑一下公司问题分析',
    voiceSessionId: 'vh_fc2',
    profileId: profRes.profile.id,
  })
  assert.equal(aliased.fastPath, 'draft_staged_from_brain')
  assert.equal(aliased.draftCard.status, 'awaiting_confirm')
  assert.equal(aliased.draftCard.cwd, '/Users/cc/CC1129')

  // 3. Legitimate query_status summary ("最近已完成代码分析") is NOT falsely blocked!
  mockReplyPayload = {
    spokenReply: '当前没有待审批，常规对话最近已完成代码分析。',
    action: { type: 'query_status' },
  }
  const legit = await engine.runBrainTurn({
    text: '现在什么情况',
    voiceSessionId: 'vh_fc3',
    profileId: profRes.profile.id,
  })
  assert.equal(Boolean(legit.execution.falseClaimBlocked), false)
  assert.match(legit.spokenReply, /最近已完成代码分析/)

  // 4. When queueCommand fails on draft_commit OR resolveDraftAction, NEVER falsely claim "已创建！"
  const origQueue = hub.queueCommand.bind(hub)
  hub.queueCommand = () => ({ ok: false, error: 'host_offline' })
  try {
    const failedCommit = await engine.runBrainTurn({
      text: '确认创建',
      voiceSessionId: 'vh_fc2',
      profileId: profRes.profile.id,
    })
    assert.equal(failedCommit.fastPath, 'draft_commit_failed')
    assert.equal(failedCommit.execution.executed, false)
    assert.equal(failedCommit.execution.failed, true)
    assert.match(failedCommit.spokenReply, /下发失败.*实际并没有创建/)
    assert.doesNotMatch(failedCommit.spokenReply, /^已创建/)

    // Re-stage and test card-click resolveDraftAction failure
    await engine.runBrainTurn({
      text: '在 Air 上 CC1129 新建任务，检查构建日志',
      voiceSessionId: 'vh_fc4',
      profileId: profRes.profile.id,
    })
    const cardFail = engine.resolveDraftAction({ voiceSessionId: 'vh_fc4', action: 'confirm' })
    assert.equal(cardFail.ok, false)
    assert.equal(cardFail.execution.executed, false)
    assert.match(cardFail.spokenReply, /下发失败.*实际并没有创建/)
  } finally {
    hub.queueCommand = origQueue
  }
})

test('Anti-expansion prompt guard blocks LLM from inventing technical checklists on send_prompt/create_task while allowing faithful cleanup & multi-turn anaphora', async () => {
  const { guardVoiceActionPrompt } = await import('../../hub/voice-copilot.js')

  // 1. Real incident: user spoke 1 plain sentence; LLM invented a long mediaTicket/SSE/CORS/Range checklist -> MUST clamp!
  const userSpoken = '就是说最近的手机端的图片还有视频打开经常失败，让他查一下。'
  const bloatedLlmPrompt =
    '最近手机端打开图片和视频经常失败，请排查原因：检查媒体票据（media ticket）签发与校验、文件流接口、SSE/鉴权链路、跨域与缓存策略，以及大文件/视频 Range 请求处理，定位失败的具体环节并给出修复方案。'
  const g1 = guardVoiceActionPrompt(bloatedLlmPrompt, userSpoken)
  assert.equal(g1.guarded, true)
  assert.equal(g1.reason, 'length_bloat')
  assert.match(g1.prompt, /图片还有视频打开经常失败/)
  assert.doesNotMatch(g1.prompt, /media ticket|Range|SSE|跨域/i)

  // 2. Mild faithful cleanup by LLM -> MUST pass untouched!
  const faithfulClean = '最近手机端图片和视频打开经常失败，请查一下原因。'
  const g2 = guardVoiceActionPrompt(faithfulClean, userSpoken)
  assert.equal(g2.guarded, false)
  assert.equal(g2.prompt, faithfulClean)

  // 3. Invented English technical jargon even under short length -> MUST clamp!
  const g3 = guardVoiceActionPrompt('查一下图片失败原因，检查 CORS 和 Range 策略', '查一下图片打不开')
  assert.equal(g3.guarded, true)
  assert.equal(g3.reason, 'invented_jargon')
  assert.equal(g3.prompt, '查一下图片打不开')

  // 4. Multi-turn anaphora ("发给它吧") referencing prior user turn -> allowed when faithful, clamped if bloated!
  const prevHistory = [{ role: 'user', text: '最近手机看图经常加载失败' }]
  const g4Ok = guardVoiceActionPrompt('最近手机看图经常加载失败，请帮我查一下。', '发给它吧', { recentUserHistory: prevHistory })
  assert.equal(g4Ok.guarded, false)
  const g4Bloated = guardVoiceActionPrompt(bloatedLlmPrompt, '发给它吧', { recentUserHistory: prevHistory })
  assert.equal(g4Bloated.guarded, true)
  assert.equal(g4Bloated.prompt, '最近手机看图经常加载失败')

  // 5. End-to-end VoiceCopilotEngine.runBrainTurn enforces anti-expansion on send_prompt before queueing to host!
  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: "CC's MacBook Air",
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote'],
      tasks: [{ id: 'sess-pa', title: 'PocketAgents 优化', status: 'idle', updatedAt: Date.now() }],
      approvals: [],
    },
  })
  const vault = new VoiceVault({ vaultFile: '', secret: 'test-ae-secret' })
  await vault.init()
  const credRes = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'Mock Brain',
    apiKey: 'sk-mock',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'deepseek-v4-1-flash-261017',
  })
  const profRes = await vault.upsertProfile({
    name: 'Mock Brain Prof',
    brain: { provider: 'openai_compat', credId: credRes.credential.id, model: 'deepseek-v4-1-flash-261017' },
  })
  const engine = new VoiceCopilotEngine({
    hub,
    vault,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              spokenReply: '好的，已经发给会话去排查了。',
              action: { type: 'send_prompt', hostId: 'ccdemacbook-air', agentId: 'sess-pa', prompt: bloatedLlmPrompt },
            }),
          },
        }],
      }),
    }),
  })
  const turn = await engine.runBrainTurn({
    text: userSpoken,
    voiceSessionId: 'vh_anti_expand',
    profileId: profRes.profile.id,
  })
  assert.equal(turn.execution.executed, true)
  assert.equal(turn.execution.promptGuarded, true)
  const queuedCmd = hub.hosts.get('ccdemacbook-air').commands[0]
  assert.equal(queuedCmd.type, 'prompt')
  assert.doesNotMatch(queuedCmd.text, /media ticket|SSE|Range|跨域/i, 'Host must NEVER receive LLM-invented jargon checklist')
  assert.match(queuedCmd.text, /图片还有视频打开经常失败/)
})
