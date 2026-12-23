import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FeishuBridge } from '../lib/bridge.js'
import { resolveConfig } from '../lib/config.js'
import { HubAgent } from '../lib/hub-agent.js'
import { MemberIsolationManager } from '../lib/member-isolation.js'
import {
  buildDshApprovalBridgeJs,
  buildDshUserQuestionBridgeJs,
} from '../lib/harnesses/dsh-headless-adapter.js'
import {
  consumePendingDshInteractionResponse,
  normalizeUserQuestionsList,
  upsertPendingDshInteraction,
  writePendingDshInteractionAck,
  writePendingDshInteractionResponse,
} from '../lib/workspace-ops.js'
import {
  isDshDesktopBridgeRegistered,
  isEphemeralPluginPath,
  registerDshDesktopBridge,
} from '../../scripts/register-dsh-desktop-bridge.mjs'
import { classifyApprovalRisk } from '../../hub/voice/audio-and-pin.js'
import {
  extractCleanApprovalPushContent,
  formatHumanToolLabel,
} from '../../hub/push-formatter.js'

test('v1219 1: npx ephemeral cache paths never overwrite permanent desktop bridge or write broken _npx symlinks', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-v1219-npx-'))
  try {
    const permanentPlugin = join(tmp, 'permanent-checkout', 'dsh-feishu')
    const npxPlugin = join(tmp, '.npm', '_npx', 'abc123', 'node_modules', 'pocketagents', 'dsh-feishu')
    const dshHome = join(tmp, 'dsh-home')
    await mkdir(permanentPlugin, { recursive: true })
    await mkdir(npxPlugin, { recursive: true })
    await writeFile(join(permanentPlugin, 'package.json'), JSON.stringify({ name: '@local/dsh-feishu' }))
    await writeFile(join(npxPlugin, 'package.json'), JSON.stringify({ name: '@local/dsh-feishu' }))

    assert.equal(isEphemeralPluginPath(npxPlugin), true)
    assert.equal(isEphemeralPluginPath(permanentPlugin), false)

    // 1. Fresh host running from _npx without permanent checkout -> skips writing dangling _npx symlink
    const freshNpxRes = registerDshDesktopBridge({ dshHome, pluginDir: npxPlugin })
    assert.equal(freshNpxRes.ok, false)
    assert.equal(freshNpxRes.skippedEphemeralPath, true)

    // 2. Register permanent checkout -> succeeds
    const permRes = registerDshDesktopBridge({ dshHome, pluginDir: permanentPlugin })
    assert.equal(permRes.ok, true)
    assert.equal(isDshDesktopBridgeRegistered({ dshHome, pluginDir: permanentPlugin }), true)

    // 3. Subsequent run from _npx MUST NOT mark permanent install invalid or overwrite it!
    assert.equal(isDshDesktopBridgeRegistered({ dshHome, pluginDir: npxPlugin }), true)
    const afterNpx = registerDshDesktopBridge({ dshHome, pluginDir: npxPlugin })
    assert.equal(afterNpx.ok, true)
    assert.equal(afterNpx.skippedEphemeralOverwrite, true)

    const manifest = JSON.parse(await readFile(join(dshHome, 'profiles', 'desktop', 'package.json'), 'utf8'))
    assert.equal(manifest.dependencies['@local/dsh-feishu'], `link:${permanentPlugin}`)
    assert.equal(await realpath(join(dshHome, 'profiles', 'desktop', 'node_modules', '@local', 'dsh-feishu')), await realpath(permanentPlugin))

    // 4. Stale real directory in node_modules/@local/dsh-feishu gets replaced by fresh symlink
    const linkPath = join(dshHome, 'profiles', 'desktop', 'node_modules', '@local', 'dsh-feishu')
    await rm(linkPath, { recursive: true, force: true })
    await mkdir(linkPath, { recursive: true })
    await writeFile(join(linkPath, 'stale.txt'), 'old')
    assert.equal(isDshDesktopBridgeRegistered({ dshHome, pluginDir: permanentPlugin }), false)
    const repaired = registerDshDesktopBridge({ dshHome, pluginDir: permanentPlugin })
    assert.equal(repaired.ok, true)
    assert.equal(await realpath(linkPath), await realpath(permanentPlugin))
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1219 2: Real DSH v0.3 CUA approval schema preserves subject.name, intent.always, cua-mouse-control, L2 voice risk, Feishu Always Allow, and hides frontend custom input', async () => {
  const appAccessRaw = [
    {
      id: 'cua-app-access',
      question: 'Allow computer use to launch if needed, read, capture, and control Terminal?',
      options: [
        { label: 'Allow for this session' },
        { label: 'Always allow' },
        { label: 'Deny' },
      ],
      intent: {
        kind: 'approval',
        approve: 'Allow for this session',
        always: 'Always allow',
        reject: 'Deny',
        subject: { name: 'Terminal', icon: 'terminal' },
        display: {
          question: { zh: '允许智能体通过 Computer Use 控制此应用吗？' },
          approve: { zh: '本会话允许' },
          always: { zh: '始终允许' },
        },
      },
    },
  ]

  const normApp = normalizeUserQuestionsList(appAccessRaw)
  assert.equal(normApp.length, 1)
  assert.match(normApp[0].question, /【Terminal】.*Computer Use/)
  assert.equal(normApp[0].subjectName, 'Terminal')
  assert.equal(normApp[0].rememberApproveValue, 'Always allow')
  assert.equal(normApp[0].allowCustom, false)
  assert.equal(normApp[0].options.find(o => o.label === 'Always allow')?.description, '始终允许')

  const mouseRaw = [
    {
      id: 'cua-mouse-control',
      question: 'Allow computer use to move the mouse and type?',
      options: [{ label: 'Allow for this session' }, { label: 'Deny' }],
      intent: {
        kind: 'approval',
        approve: 'Allow for this session',
        reject: 'Deny',
        display: {
          question: { zh: '允许智能体控制鼠标和键盘吗？' },
        },
      },
    },
  ]
  const normMouse = normalizeUserQuestionsList(mouseRaw)
  assert.equal(normMouse[0].header, '系统键鼠授权')
  assert.equal(normMouse[0].allowCustom, false)

  // Voice Copilot MUST classify CUA computer-use approvals as L2 (never L0 read-only!)
  assert.equal(
    classifyApprovalRisk({ kind: 'question', toolName: 'cua_app_access', questions: normApp }).level,
    'L2',
  )
  assert.equal(
    classifyApprovalRisk({ kind: 'question', toolName: 'cua_mouse_control', questions: normMouse }).level,
    'L2',
  )
  // Normal ask_user_question stays L0
  assert.equal(
    classifyApprovalRisk({
      kind: 'question',
      toolName: 'ask_user_question',
      questions: [{ id: 'q1', question: '选哪种方案？', options: [{ label: 'A' }] }],
    }).level,
    'L0',
  )

  // Push formatter shows human labels & CUA badge
  assert.equal(formatHumanToolLabel('cua_app_access'), '应用控制授权')
  assert.equal(formatHumanToolLabel('cua_mouse_control'), '键鼠接管授权')
  const pushInfo = extractCleanApprovalPushContent({
    kind: 'question',
    toolName: 'cua_app_access',
    questions: normApp,
  })
  assert.equal(pushInfo.badge, '🖥 电脑控制授权')

  // Feishu card renders Always Allow button & resolves exact `Always allow` string
  const sentCards = []
  const bridge = new FeishuBridge({
    config: resolveConfig({ dshHome: '', hostId: 'h1', hostName: 'Mac' }),
    agents: { list: () => [], get: () => undefined },
    transport: {
      sendCard: async (_cid, card) => {
        sentCards.push(card)
        return { messageId: 'm1' }
      },
      sendText: async () => ({ messageId: 'm2' }),
    },
    initialControlChat: 'oc_cua_chat',
    initialRemoteState: { active: true, lastActivity: Date.now() },
    desktopBridgeMode: true,
  })
  const p = bridge.onUserQuestion(
    { agentId: 'sess-cua-app', cwd: '/tmp/proj', questions: appAccessRaw },
    () => new Promise(() => {}),
  )
  await new Promise(r => setTimeout(r, 20))
  assert.equal(sentCards.length, 1)
  const actions = sentCards[0].elements.find(el => el.tag === 'action')?.actions || []
  assert.ok(actions.some(a => a.value?.action === 'approve_always'), 'Feishu CUA card must include Always Allow button')
  const code = [...bridge.pending.keys()][0]
  await bridge.resolveApproval({
    chatId: 'oc_cua_chat',
    openId: 'ou_1',
    code,
    decision: 'allowed-always',
    eventId: 'ev_always',
  })
  assert.deepEqual(await p, {
    answers: [{ id: 'cua-app-access', selected: ['Always allow'] }],
  })
  await bridge.dispose()

  // Frontend renderer hides custom input box on CUA questions
  const chatStageSrc = await readFile(join(process.cwd(), 'hub/web/src/chat/chat-stage-renderer.js'), 'utf8')
  assert.match(chatStageSrc, /isCuaQuestionApproval/)
  assert.match(chatStageSrc, /isCuaItem \? '' : `<label class="dsh-question-custom-wrap/)
  const triageSrc = await readFile(join(process.cwd(), 'hub/web/src/triage-deck.js'), 'utf8')
  assert.match(triageSrc, /canCustom: !isCuaApproval/)
})

test('v1219 3: Shared Member resolves DSHHL-A-* headless tool approvals over isolated memberDshHome without deadlock', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-v1219-member-'))
  try {
    const memberId = 'mem_alice'
    const mgr = new MemberIsolationManager({
      hostDshHome: tmp,
      baseWorkspacesRoot: join(tmp, 'member-workspaces'),
      logger: { info() {}, warn() {}, error() {} },
    })
    mgr.syncAssignedMembers([
      { id: memberId, name: 'Alice', slug: 'alice', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
    ])
    const ctx = mgr.ensureMemberContext(memberId, 'alice', 'sandbox_auto', { instantiateRunners: false })
    const code = 'DSHHL-A-MEM001-CALL88'
    await upsertPendingDshInteraction(ctx.dshHome, {
      code,
      kind: 'approval',
      harness: 'dsh',
      engine: 'dsh-headless',
      ipcOnly: true,
      agentId: 'sess-mem001',
      callId: 'call88',
      toolName: 'bash',
      reason: 'npm test',
      cwd: ctx.workspaceRoot,
      createdAt: Date.now(),
      expiresAt: Date.now() + 3600_000,
    })
    ctx.cachedApprovals = [{
      code,
      kind: 'approval',
      harness: 'dsh',
      engine: 'dsh-headless',
      ipcOnly: true,
      agentId: `m_${memberId}__sess-mem001`,
      callId: 'call88',
      toolName: 'bash',
      cwd: ctx.workspaceRoot,
    }]

    // Simulate the headless child polling & acking the isolated memberDshHome response
    const responder = (async () => {
      for (let i = 0; i < 20; i++) {
        const resp = await consumePendingDshInteractionResponse(ctx.dshHome, {
          code,
          callId: 'call88',
          agentId: 'sess-mem001',
          consumerEngine: 'dsh-headless',
        })
        if (resp) {
          assert.equal(resp.targetEngine, 'dsh-headless')
          assert.equal(resp.allow, true)
          await writePendingDshInteractionAck(ctx.dshHome, {
            code,
            bridgeCode: code,
            callId: 'call88',
            agentId: 'sess-mem001',
            decision: 'allowed-once',
            appliedBy: 'dsh-headless',
          })
          return true
        }
        await new Promise(r => setTimeout(r, 30))
      }
      return false
    })()

    const [cmdRes, acked] = await Promise.all([
      mgr.executeMemberCommand({
        type: 'approve',
        ownerMemberId: memberId,
        memberSlug: 'alice',
        code,
        agentId: `m_${memberId}__sess-mem001`,
        callId: 'call88',
      }),
      responder,
    ])
    assert.equal(acked, true)
    assert.equal(cmdRes.ok, true)
    assert.equal(cmdRes.decision, 'allowed-once')
    assert.equal(cmdRes.engine, 'dsh-headless')
    assert.equal(cmdRes.ownerMemberId, memberId)

    // Verify nonexistent resolveMemberSafeCwd was replaced by resolveConfinedWorkspaceCwd
    const memSrc = await readFile(join(process.cwd(), 'dsh-feishu/lib/member-isolation.js'), 'utf8')
    assert.doesNotMatch(memSrc, /resolveMemberSafeCwd/)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1219 4: HubAgent avoids false stale rejection on callId-less DSHACP-A vs DSHA, skips in-process bridge for DSHHL/DSHACP, and never fakes CUA Deny without ack', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-v1219-hub-'))
  try {
    let inProcessBridgeCalled = false
    const hubAgent = new HubAgent({
      config: { dshHome: tmp, hostId: 'mac1', hostName: 'Mac', hubUrl: 'https://hub.example' },
      bridge: {
        executeHubCommand: async () => {
          inProcessBridgeCalled = true
          return { ok: true, code: 'STOLEN' }
        },
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }),
      },
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    hubAgent.dshApprovalAckTimeoutMs = 220

    // 1. Disk session holds callId-less DSHA-*, while phone approves DSHACP-A-* (synthetic callId): must NOT return stale: true!
    hubAgent.cachedDiskSessions = [{
      id: 'sess-noid-1',
      pendingApproval: {
        code: 'DSHA-NOID01-APPR01',
        kind: 'approval',
        agentId: 'sess-noid-1',
        callId: '',
        toolName: 'plugin_build',
      },
    }]
    hubAgent.recentDshApprovals.set('DSHACP-A-NOID01-999999', {
      session: hubAgent.cachedDiskSessions[0],
      approval: {
        code: 'DSHACP-A-NOID01-999999',
        kind: 'approval',
        agentId: 'sess-noid-1',
        callId: 'appr-12345',
        toolName: 'plugin_build',
      },
    })
    const responder = (async () => {
      for (let i = 0; i < 15; i++) {
        const resp = await consumePendingDshInteractionResponse(tmp, {
          code: 'DSHACP-A-NOID01-999999',
          callId: 'appr-12345',
          agentId: 'sess-noid-1',
          consumerEngine: 'dsh-acp',
        })
        if (resp) {
          await writePendingDshInteractionAck(tmp, {
            code: 'DSHACP-A-NOID01-999999',
            bridgeCode: 'DSHACP-A-NOID01-999999',
            callId: 'appr-12345',
            agentId: 'sess-noid-1',
            decision: 'allowed-once',
            appliedBy: 'dsh-acp',
          })
          return true
        }
        await new Promise(r => setTimeout(r, 20))
      }
      return false
    })()

    const [acpRes, acked] = await Promise.all([
      hubAgent.handleHubCommand({
        type: 'approve',
        code: 'DSHACP-A-NOID01-999999',
        agentId: 'sess-noid-1',
        callId: 'appr-12345',
      }),
      responder,
    ])
    assert.equal(acked, true)
    assert.equal(acpRes.ok, true)
    assert.equal(acpRes.stale, undefined)
    assert.equal(inProcessBridgeCalled, false, 'In-process Desktop bridge must NOT steal DSHACP-*/DSHHL-* commands')

    // 1b. Same-channel callId-less DSHA-OLD vs DSHA-NEW MUST still be rejected as stale: true!
    hubAgent.cachedDiskSessions = [{
      id: 'sess-noid-2',
      pendingApproval: {
        code: 'DSHA-NOID02-NEW002',
        kind: 'approval',
        agentId: 'sess-noid-2',
        callId: '',
        toolName: 'plugin_build',
      },
    }]
    const sameChannelStale = await hubAgent.handleHubCommand({
      type: 'approve',
      code: 'DSHA-NOID02-OLD001',
      agentId: 'sess-noid-2',
    })
    assert.equal(sameChannelStale.ok, false)
    assert.equal(sameChannelStale.stale, true, 'Differing same-channel DSHA codes must still be rejected as stale')

    // 2. CUA approval Deny without Desktop Bridge ack MUST return ok:false (never fake success!)
    const cuaCode = 'CUA99'
    hubAgent.recentDshApprovals.set(cuaCode, {
      session: null,
      approval: {
        code: cuaCode,
        kind: 'question',
        agentId: 'sess-cua-noack',
        callId: 'call-cua-1',
        toolName: 'cua_app_access',
        questions: [{ id: 'cua-app-access', intentKind: 'approval', question: '允许控制 Terminal？' }],
      },
    })
    // Override bridge to simulate standalone daemon (not in-process)
    hubAgent.bridge.executeHubCommand = async () => ({ ok: false, error: 'not in process' })
    const noAckDeny = await hubAgent.handleHubCommand({
      type: 'deny',
      code: cuaCode,
      agentId: 'sess-cua-noack',
      callId: 'call-cua-1',
    })
    assert.equal(noAckDeny.ok, false, 'CUA approval Deny without Desktop Bridge ack must NOT fake success')

    // 3. consumePendingDshInteractionResponse enforces targetEngine / consumerEngine isolation
    await writePendingDshInteractionResponse(tmp, {
      code: 'DSHHL-Q-AAA111-BBB222',
      targetEngine: 'dsh-headless',
      callId: 'call-iso-1',
      agentId: 'sess-iso-1',
      allow: true,
    })
    const wrongEngine = await consumePendingDshInteractionResponse(tmp, {
      callId: 'call-iso-1',
      agentId: 'sess-iso-1',
      consumerEngine: 'dsh-desktop-bridge',
    })
    assert.equal(wrongEngine, null, 'Desktop bridge must NOT steal dsh-headless IPC responses')
    const rightEngine = await consumePendingDshInteractionResponse(tmp, {
      code: 'DSHHL-Q-AAA111-BBB222',
      callId: 'call-iso-1',
      agentId: 'sess-iso-1',
      consumerEngine: 'dsh-headless',
    })
    assert.equal(rightEngine?.code, 'DSHHL-Q-AAA111-BBB222')

    hubAgent.stop()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1219 5: FeishuBridge.needsElements respects 24h entry.expiresAt and hides non-CUA questions; user-question hook includes ttlTimer; daemon/upgrade guards present', async () => {
  const baseNow = Date.now()
  let fakeNow = baseNow
  const bridge = new FeishuBridge({
    config: resolveConfig({ dshHome: '', approvalTtlSeconds: 120 }),
    agents: { list: () => [], get: () => undefined },
    transport: null,
    now: () => fakeNow,
    initialControlChat: 'oc_inbox',
    desktopBridgeMode: true,
  })
  const appP = bridge.onApproval(
    {
      agent: { id: 'sess-inbox-1', cwd: '/tmp/proj', session: { log: [], deriveMessages: () => [] } },
      toolName: 'bash',
      callId: 'call-inbox-1',
      reason: 'run build',
    },
    () => new Promise(() => {}),
  )
  const qP = bridge.onUserQuestion(
    {
      agent: { id: 'sess-inbox-2', cwd: '/tmp/proj', session: { log: [], deriveMessages: () => [] } },
      questions: [{ id: 'pick', question: '选哪个方案？', options: [{ label: 'A' }, { label: 'B' }] }],
    },
    () => new Promise(() => {}),
  )

  // Advance clock by 10 minutes (> legacy 120s approvalTtlSeconds, < 24h desktopBridgeMode expiresAt)
  fakeNow = baseNow + 10 * 60_000
  const elements = bridge.needsElements('oc_inbox')
  const serialized = JSON.stringify(elements)
  assert.match(serialized, /待审批 1/, 'Desktop 24h approval must remain visible in Feishu inbox after 10 min')
  assert.doesNotMatch(serialized, /选哪个方案/, 'Non-CUA ask_user_question must NOT render Approve/Deny buttons in Feishu inbox')

  for (const entry of [...bridge.pending.values()]) {
    bridge.settle(entry, entry.kind === 'question' ? { answers: [] } : 'allowed-once', 'test')
  }
  await Promise.all([appP, qP])
  await bridge.dispose()

  // User-question bridge includes ttlTimer cleanup & targetEngine filter
  const qJs = buildDshUserQuestionBridgeJs('dsh-acp')
  assert.match(qJs, /ttlTimer\s*=\s*setTimeout/)
  assert.match(qJs, /clearTimeout\(ttlTimer\)/)
  assert.match(qJs, /it\.targetEngine/)
  const aJs = buildDshApprovalBridgeJs('dsh-headless')
  assert.match(aJs, /it\.targetEngine/)

  // daemon.mjs supports opt-out & enabledHarnesses, upgrade_turbo sets ELECTRON_RUN_AS_NODE=1
  const daemonSrc = await readFile(join(process.cwd(), 'dsh-feishu/daemon.mjs'), 'utf8')
  assert.match(daemonSrc, /--no-dsh-bridge/)
  assert.match(daemonSrc, /DSH_AUTO_REGISTER_BRIDGE/)
  assert.match(daemonSrc, /dshHarnessEnabled/)
  const hubAgentSrc = await readFile(join(process.cwd(), 'dsh-feishu/lib/hub-agent.js'), 'utf8')
  assert.match(hubAgentSrc, /ELECTRON_RUN_AS_NODE:\s*'1'/)
})
