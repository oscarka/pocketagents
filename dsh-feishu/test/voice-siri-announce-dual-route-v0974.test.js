import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildApnsPayload } from '../../hub/apns-push.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { VoiceCopilotEngine, formatApprovalBriefingSpeech } from '../../hub/voice-copilot.js'
import { VoiceVault } from '../../hub/voice-vault.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..')

function makeMockHubWithApprovals(approvals = []) {
  const hub = new HubCore({ now: () => 1_800_000_000_000 })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'cc的MacBook Air',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:sess-1',
          harness: 'antigravity-ide',
          title: '亚健康饮食与运动指南',
          status: 'waiting_approval',
          updatedAt: 1_800_000_000_000,
        },
      ],
      approvals,
      workspaces: [],
    },
  })
  return hub
}

test('formatApprovalBriefingSpeech adapts spoken reply cues cleanly across live, siri_announce, and siri_wake modes', () => {
  const normalApproval = {
    slot: 1,
    hostId: 'mac-air',
    hostName: 'cc的MacBook Air',
    sessionTitle: '亚健康饮食与运动指南',
    kind: 'approval',
    riskLevel: 'L1',
    title: 'Run test script',
    options: [{ index: 1, label: 'Yes' }, { index: 2, label: 'No' }],
  }

  const liveZh = formatApprovalBriefingSpeech(normalApproval, { totalCount: 1, humanSummary: '运行测试脚本', lang: 'zh', replyMode: 'live' })
  assert.match(liveZh, /请说放行或拒绝/)
  assert.doesNotMatch(liveZh, /Siri/)

  const siriAnnounceZh = formatApprovalBriefingSpeech(normalApproval, { totalCount: 1, humanSummary: '运行测试脚本', lang: 'zh', replyMode: 'siri_announce' })
  assert.equal(siriAnnounceZh, 'cc的MacBook Air：运行测试脚本')
  assert.doesNotMatch(siriAnnounceZh, /播完直接说|选项1允许|1号待审批|喊 Siri/)

  const siriAnnounceMultiZh = formatApprovalBriefingSpeech(normalApproval, { totalCount: 2, humanSummary: '运行测试脚本', lang: 'zh', replyMode: 'siri_announce' })
  assert.equal(siriAnnounceMultiZh, '1号 · cc的MacBook Air：运行测试脚本')

  const siriWakeZh = formatApprovalBriefingSpeech(normalApproval, { totalCount: 1, humanSummary: '运行测试脚本', lang: 'zh', replyMode: 'siri_wake' })
  assert.match(siriWakeZh, /当前后台未开麦/)
  assert.match(siriWakeZh, /喊 Siri 同意审批/)

  const siriWakeEn = formatApprovalBriefingSpeech(normalApproval, { totalCount: 1, humanSummary: 'run test script', lang: 'en', replyMode: 'siri_wake' })
  assert.match(siriWakeEn, /Hey Siri approve in PocketAgents/)

  const siriAnnounceEn = formatApprovalBriefingSpeech(normalApproval, { totalCount: 1, humanSummary: 'run test script', lang: 'en', replyMode: 'siri_announce' })
  assert.equal(siriAnnounceEn, 'cc的MacBook Air: run test script')
  assert.doesNotMatch(siriAnnounceEn, /After this, reply|Approval #1/)

  const l2Approval = { ...normalApproval, riskLevel: 'L2', title: 'Delete database' }
  const l2WakeZh = formatApprovalBriefingSpeech(l2Approval, { totalCount: 1, humanSummary: '删除数据库', lang: 'zh', replyMode: 'siri_wake' })
  assert.match(l2WakeZh, /高危操作请点通知确认/)
  const l2AnnounceZh = formatApprovalBriefingSpeech(l2Approval, { totalCount: 1, humanSummary: '删除数据库', lang: 'zh', replyMode: 'siri_announce' })
  assert.match(l2AnnounceZh, /⚠️ 高危（cc的MacBook Air）：删除数据库（需确认码）/)
  assert.doesNotMatch(l2AnnounceZh, /播完直接说/)

  const questionItem = {
    slot: 1,
    hostId: 'mac-air',
    hostName: 'cc的MacBook Air',
    sessionTitle: '部署策略',
    kind: 'question',
    questions: [{ question: '要走哪个方案？', options: [{ label: '方案A' }, { label: '方案B' }] }],
  }
  const qAnnounceZh = formatApprovalBriefingSpeech(questionItem, { totalCount: 1, lang: 'zh', replyMode: 'siri_announce' })
  assert.match(qAnnounceZh, /cc的MacBook Air：要走哪个方案？/)
  assert.doesNotMatch(qAnnounceZh, /播完直接说选第几个/)
  assert.match(
    formatApprovalBriefingSpeech(questionItem, { totalCount: 1, lang: 'zh', replyMode: 'siri_wake' }),
    /喊 Siri 回复审批/,
  )
})

test('buildApnsPayload sets mutable-content=1 and category=PA_APPROVAL on approval pushes with session metadata', () => {
  const approvalPayload = buildApnsPayload({
    title: '⏳ 待审批',
    body: '运行测试脚本',
    badgeCount: 1,
    data: {
      type: 'approval',
      hostId: 'mac-air',
      hostName: 'cc的MacBook Air',
      agentId: 'agy-ide:sess-1',
      sessionTitle: '亚健康饮食与运动指南',
      title: 'Run live H5 E2E',
      code: 'AGY-501B27-4360',
    },
  })
  assert.equal(approvalPayload.aps['mutable-content'], 1)
  assert.equal(approvalPayload.aps['content-available'], 1)
  assert.equal(approvalPayload.aps.category, 'PA_APPROVAL')
  assert.equal(approvalPayload.aps['interruption-level'], 'time-sensitive')
  assert.equal(approvalPayload.dsh.sessionTitle, '亚健康饮食与运动指南')
  assert.equal(approvalPayload.dsh.hostName, 'cc的MacBook Air')

  const completedPayload = buildApnsPayload({
    title: '✅ 任务完成',
    body: '全部通过',
    data: { type: 'completed', hostId: 'mac-air', agentId: 'agy-ide:sess-1' },
  })
  assert.equal(completedPayload.aps['mutable-content'], undefined)
  assert.equal(completedPayload.aps.category, undefined)
})

test('VoiceCopilot.buildProactiveBriefing forwards replyMode, mirrors siri-bg focus, and handleSiriAction executes approve/reject/reply & L2 PIN guard', async () => {
  const hub = makeMockHubWithApprovals([
    {
      code: 'AGY-501B27-4360',
      agentId: 'agy-ide:sess-1',
      title: '亚健康饮食与运动指南',
      promptTitle: 'Allow run python test script?',
      commandLine: 'python3 test.py',
      toolName: 'permission (command)',
      options: [
        { index: 1, label: 'Yes, allow this time' },
        { index: 4, label: 'No' },
      ],
    },
  ])
  const vault = new VoiceVault({ filePath: '' })
  const copilot = new VoiceCopilotEngine({ hub, vault, now: () => 1_800_000_000_000 })

  // 1. Briefing with siri_announce returns concise eye-and-ear-friendly summary (zero voice boilerplate) & mirrors focus to siri-bg
  const briefAnnounce = await copilot.buildProactiveBriefing({
    kind: 'approval',
    hostId: 'mac-air',
    code: 'AGY-501B27-4360',
    voiceSessionId: 'native-bg',
    replyMode: 'siri_announce',
    lang: 'zh',
  })
  assert.equal(briefAnnounce.ok, true)
  assert.equal(briefAnnounce.replyMode, 'siri_announce')
  assert.match(briefAnnounce.spokenReply, /^cc的MacBook Air：/)
  assert.doesNotMatch(briefAnnounce.spokenReply, /播完直接说|选项1允许|1号待审批/)

  // 2. Briefing with siri_wake explicitly reminds user to say Siri
  const briefWake = await copilot.buildProactiveBriefing({
    kind: 'approval',
    hostId: 'mac-air',
    code: 'AGY-501B27-4360',
    voiceSessionId: 'native-bg',
    replyMode: 'siri_wake',
    lang: 'zh',
  })
  assert.equal(briefWake.ok, true)
  assert.equal(briefWake.replyMode, 'siri_wake')
  assert.match(briefWake.spokenReply, /喊 Siri 同意审批/)

  // 3. HTTP route POST /api/voice/siri-action enforces auth and executes approve cleanly
  const { dispatchRequest } = createHubServer({
    hub,
    token: 'siri-secret-tok',
    requireToken: true,
    voiceVaultFile: '',
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  })
  const unauthRes = await dispatchRequest({
    method: 'POST',
    url: '/api/voice/siri-action',
    headers: {},
    body: { action: 'approve' },
  })
  assert.equal(unauthRes.status, 401)
  const httpApproveRes = await dispatchRequest({
    method: 'POST',
    url: '/api/voice/siri-action',
    headers: { 'x-hub-token': 'siri-secret-tok' },
    body: { action: 'approve', hostId: 'mac-air', code: 'AGY-501B27-4360', lang: 'zh' },
  })
  assert.equal(httpApproveRes.status, 200)
  assert.equal(httpApproveRes.json.ok, true)
  assert.equal(httpApproveRes.json.executed, true)
  assert.equal(httpApproveRes.json.code, 'AGY-501B27-4360')
  assert.match(httpApproveRes.json.spokenReply, /已放行/)
  const host = hub.hosts.get('mac-air')
  assert.ok(host.commands.some(c => c.code === 'AGY-501B27-4360' && c.type === 'approve'))

  // 4. Siri natural-language voice reply ("同意" / "拒绝") routes through fast-path brain turn
  const hub2 = makeMockHubWithApprovals([
    {
      code: 'AGY-501B27-9999',
      agentId: 'agy-ide:sess-1',
      title: '亚健康饮食与运动指南',
      promptTitle: 'Allow npm test?',
      commandLine: 'npm test',
      toolName: 'permission (command)',
      options: [
        { index: 1, label: 'Yes' },
        { index: 2, label: 'No' },
      ],
    },
  ])
  const copilot2 = new VoiceCopilotEngine({ hub: hub2, vault, now: () => 1_800_000_000_000 })
  const replyRes = await copilot2.handleSiriAction({
    action: 'reply',
    text: '同意',
    hostId: 'mac-air',
    code: 'AGY-501B27-9999',
    lang: 'zh',
  })
  assert.equal(replyRes.ok, true)
  assert.equal(replyRes.executed, true)
  assert.ok(hub2.hosts.get('mac-air').commands.some(c => c.code === 'AGY-501B27-9999' && c.type === 'approve'))

  // 5. L2 high-risk approval via Siri requires PIN and does NOT blindly auto-approve
  const hubL2 = makeMockHubWithApprovals([
    {
      code: 'AGY-L2-1001',
      agentId: 'agy-ide:sess-1',
      title: '危险清理',
      promptTitle: 'rm -rf /tmp/prod-data',
      commandLine: 'rm -rf /tmp/prod-data',
      toolName: 'permission (command)',
      options: [{ index: 1, label: 'Yes' }, { index: 2, label: 'No' }],
    },
  ])
  const copilotL2 = new VoiceCopilotEngine({ hub: hubL2, vault, now: () => 1_800_000_000_000 })
  const l2Res = await copilotL2.handleSiriAction({
    action: 'approve',
    hostId: 'mac-air',
    code: 'AGY-L2-1001',
    lang: 'zh',
  })
  assert.equal(l2Res.ok, true)
  assert.equal(l2Res.executed, false)
  assert.equal(l2Res.requiresPin, true)
  assert.match(l2Res.spokenReply, /高危操作/)
  assert.equal(hubL2.hosts.get('mac-air').commands.length, 0, 'L2 must never execute without PIN')
})

test('iOS native shell & extension contracts wire dual-route Siri handoff, AppIntents, and App Group entitlements', async t => {
  const audioSwiftPath = resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsShell/NativeAudioBridge.swift')
  if (!existsSync(audioSwiftPath)) {
    t.skip('ios-local-shell is gitignored and absent in clean CI checkouts')
    return
  }
  const audioSwift = await readFile(audioSwiftPath, 'utf8')
  const pushSwift = await readFile(resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsShell/NativePushBridge.swift'), 'utf8')
  const intentsSwift = await readFile(resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsShell/PocketAgentsIntents.swift'), 'utf8')
  const nseSwift = await readFile(resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsNotificationService/NotificationService.swift'), 'utf8')
  const replySwift = await readFile(resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsSiriReply/IntentHandler.swift'), 'utf8')
  const replyPlist = await readFile(resolve(REPO_ROOT, 'ios-local-shell/PocketAgentsSiriReply/Info.plist'), 'utf8')

  assert.match(audioSwift, /detectSiriAnnounceRoute/)
  assert.match(audioSwift, /bg_briefing_handed_to_siri/)
  assert.match(audioSwift, /"replyMode": effectiveReplyMode/)
  assert.match(audioSwift, /settings\.announcementSetting == \.enabled/)

  assert.match(pushSwift, /PA_APPROVAL|approvalCategoryId/)
  assert.match(pushSwift, /PocketAgentsShortcuts\.updateAppShortcutParameters/)
  assert.match(pushSwift, /\/api\/voice\/siri-action/)

  assert.match(intentsSwift, /ApprovePendingIntent/)
  assert.match(intentsSwift, /RejectPendingIntent/)
  assert.match(intentsSwift, /ReplyApprovalIntent/)
  assert.match(intentsSwift, /authenticationPolicy: IntentAuthenticationPolicy = \.alwaysAllowed/)
  assert.match(intentsSwift, /openAppWhenRun: Bool = false/)

  assert.match(nseSwift, /detectSiriAnnounceRoute/)
  assert.match(nseSwift, /settings\.announcementSetting == \.enabled/)
  assert.match(nseSwift, /shouldEnrichForSiri/)
  assert.match(nseSwift, /INSendMessageIntent/)
  assert.match(nseSwift, /"replyMode": "siri_announce"/)
  assert.match(nseSwift, /mutable\.updating\(from: intent\)/)
  assert.doesNotMatch(nseSwift, /播完直接说同意或拒绝/)

  assert.match(replySwift, /INSendMessageIntentHandling/)
  assert.match(replySwift, /INSearchForMessagesIntentHandling/)
  assert.match(replySwift, /\/api\/voice\/siri-action/)
  assert.match(replyPlist, /<key>IntentsRestrictedWhileLocked<\/key>\s*<array\/>/)
})
