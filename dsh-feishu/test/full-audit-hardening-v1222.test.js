import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { HubCore } from '../../hub/hub-core.js'
import { normalizeMemberPermissionMode } from '../../hub/core/member-access.js'
import { isAllowedWebPushEndpointUrl } from '../../hub/web-push.js'
import { getPinnedHttpAgent } from '../../hub/voice/provider-helpers.js'
import { extractRelayBlock } from '../../hub/relay/protocol-parser.js'
import { NativeRelayEngine } from '../../hub/relay/relay-engine.js'
import { RELAY_STATUS } from '../../hub/relay/relay-store.js'
import { hasReadyCloudVoiceConfig } from '../../hub/web/src/voice/voice-ready.js'
import { hasReadyCloudVoiceConfig as hasReadyFromRouting } from '../../hub/web/src/voice/provider-routing.js'
import { evaluateApprovalWithPolicy } from '../lib/permission-policy.js'
import { MemberIsolationManager, prefixMemberSessionId } from '../lib/member-isolation.js'
import { buildClaudeApprovalDescriptor } from '../lib/claude-permission-hook.js'
import { quoteWindowsCmdArg } from '../lib/harnesses/dsh-headless-adapter.js'

test('v1.2.22 P0 Confinement: blocks rg/fd/sort exec flags, leading env vars, .git/config, quote/backslash tricks & interpreter self-approval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pa-v1222-confine-'))
  try {
    const memberWs = join(root, 'ws')
    const outsideSecret = join(root, 'secret.txt')
    mkdirSync(memberWs, { recursive: true })
    writeFileSync(outsideSecret, 'TOP_SECRET')
    writeFileSync(join(memberWs, 'ok.txt'), 'hello')
    symlinkSync(outsideSecret, join(memberWs, 'evil-link'))

    const policy = { defaultMode: 'sandbox_auto', confinedWorkspaceRoot: memberWs, harnesses: {}, conversations: {} }
    const mustHardDeny = [
      'rg --pre sh ok.txt',
      'fd -x sh ok.txt',
      'sort --compress-program=sh ok.txt',
      'rg -L .',
      'grep -R secret .',
      'GIT_CONFIG_GLOBAL=evil.cfg git status',
      'GIT_EXTERNAL_DIFF=sh git diff',
      'git -c core.fsmonitor=sh status',
      'cat ""/Users/cc/."dsh"/".credentials.yaml"',
      'cat \\/Users/cc/secret.txt',
      'grep -f="/Users/cc/secret.txt" ok.txt',
      'cat evil-*',
      'python3 pwn.py',
      'node pwn.js',
      'bash pwn.sh',
      'ln -s /etc/passwd leak.txt',
    ]
    for (const commandLine of mustHardDeny) {
      const res = evaluateApprovalWithPolicy(policy, {
        harness: 'dsh',
        toolName: 'run_command',
        commandLine,
        cwd: memberWs,
      })
      assert.equal(res.autoApprove, false, `Expected autoApprove=false for: ${commandLine}`)
      assert.equal(res.hardDenied, true, `Expected hardDenied=true for: ${commandLine}`)
    }

    // Writing to .git/config in confined workspace is also forbidden
    const gitWriteRes = evaluateApprovalWithPolicy(policy, {
      harness: 'dsh',
      toolName: 'write_file',
      targetPath: join(memberWs, '.git', 'config'),
      cwd: memberWs,
    })
    assert.equal(gitWriteRes.autoApprove, false)
    assert.equal(gitWriteRes.hardDenied, true)

    // Safe confined command still auto-approves cleanly
    const safeRes = evaluateApprovalWithPolicy(policy, {
      harness: 'dsh',
      toolName: 'run_command',
      commandLine: 'rg "hello" ok.txt',
      cwd: memberWs,
    })
    assert.equal(safeRes.autoApprove, true)
    assert.equal(safeRes.hardDenied, false)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {})
  }
})

test('v1.2.22 P0 Bypass Fixes: answers:[] cannot bypass MEMBER_CONFINEMENT_DENIED; Claude Read captures targetPath; normalizeMemberPermissionMode never returns turbo', async () => {
  assert.equal(normalizeMemberPermissionMode('full'), 'sandbox_auto')
  assert.equal(normalizeMemberPermissionMode('allow_all'), 'sandbox_auto')
  assert.equal(normalizeMemberPermissionMode('turbo'), 'sandbox_auto')

  // Claude Read descriptor preserves file_path in toolInput so hook & host guard inspect targetPath
  const readDesc = buildClaudeApprovalDescriptor({
    session_id: 'sess-1',
    tool_name: 'Read',
    tool_input: { file_path: '/Users/admin/.ssh/id_rsa' },
    cwd: '/tmp/member-ws',
  })
  assert.equal(readDesc.toolInput.file_path, '/Users/admin/.ssh/id_rsa')

  // Member cannot bypass host confinement check by injecting `answers: []` on a command approval
  const root = mkdtempSync(join(tmpdir(), 'pa-v1222-ans-'))
  try {
    const adminDshHome = join(root, 'admin-dsh')
    const sharedRoot = join(root, 'shared')
    mkdirSync(join(adminDshHome, 'profiles', 'desktop'), { recursive: true })
    writeFileSync(
      join(adminDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
      [
        '- id: llm-pi-ai',
        '  config:',
        '    provider: deepseek',
        '- id: bash-sandbox',
        '  config:',
        '    disabled: true',
        '- id: shell-env',
        '  config:',
        '    SECRET: admin-secret',
      ].join('\n'),
    )
    const mgr = new MemberIsolationManager({
      baseDshHome: adminDshHome,
      sharedWorkspacesRoot: sharedRoot,
      logger: { log() {}, warn() {} },
    })
    mgr.syncAssignedMembers([
      { id: 'mem_bob', name: 'Bob', slug: 'bob', enabled: true, allowedHarnesses: ['dsh', 'codex'], permissionMode: 'strict' },
    ])
    const ctx = mgr.ensureMemberContext('mem_bob', 'bob', 'strict', { instantiateRunners: false })
    const sanitizedPatch = readFileSync(join(ctx.dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
    assert.match(sanitizedPatch, /llm-pi-ai/)
    assert.doesNotMatch(sanitizedPatch, /bash-sandbox/)
    assert.doesNotMatch(sanitizedPatch, /shell-env/)

    let adapterSawAllow = null
    ctx.adapters.set('codex', {
      async resolveApproval({ allow }) {
        adapterSawAllow = allow
        return { ok: true }
      },
    })
    ctx.cachedApprovals = [
      {
        code: 'CDX-BYPASS',
        kind: 'permission',
        harness: 'codex',
        agentId: prefixMemberSessionId('mem_bob', 'codex:t1'),
        toolName: 'Bash',
        commandLine: 'cat /etc/passwd',
        cwd: ctx.workspaceRoot,
      },
    ]
    const bypassRes = await mgr.executeMemberCommand({
      type: 'approve',
      code: 'CDX-BYPASS',
      agentId: prefixMemberSessionId('mem_bob', 'codex:t1'),
      ownerMemberId: 'mem_bob',
      memberSlug: 'bob',
      answers: [],
      questions: [{}],
    })
    assert.equal(bypassRes.ok, false)
    assert.equal(bypassRes.statusCode, 403)
    assert.equal(bypassRes.code, 'MEMBER_CONFINEMENT_DENIED')
    assert.equal(adapterSawAllow, false)
    mgr.shutdown()
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {})
  }
})

test('v1.2.22 P0/P1 Windows Quoting, mt2 scopedTicket & Web Push / allowLocal agent parity', () => {
  // Windows cmd.exe /c safe quoting
  assert.equal(quoteWindowsCmdArg('%OPENAI_API_KEY%'), '^%"OPENAI_API_KEY"^%')
  assert.equal(quoteWindowsCmdArg('50%'), '"50"^%')
  assert.equal(quoteWindowsCmdArg('C:\\My Dir\\'), '"C:\\My Dir\\\\"')
  assert.equal(quoteWindowsCmdArg('a\\" --dangerously-skip-permissions \\"x'), '"a\\\\"" --dangerously-skip-permissions \\\\""x"')

  // Workspace-root mt2 rejects ~/, file://, and C:/ paths, and dispatchFastFsRequest forwards scopedTicket
  const hub = new HubCore({ token: 'tok-v1222' })
  const mt2Root = hub.issueScopedMediaTicket({ hostId: 'h1', pathPrefix: '', cwd: '/Users/cc/proj-a' })
  assert.equal(hub.verifyMediaTicket(mt2Root, undefined, { hostId: 'h1', path: 'assets/app.js', cwd: '/Users/cc/proj-a' }), true)
  assert.equal(hub.verifyMediaTicket(mt2Root, undefined, { hostId: 'h1', path: '~/proj-b/secret.png', cwd: '/Users/cc/proj-a' }), false)
  assert.equal(hub.verifyMediaTicket(mt2Root, undefined, { hostId: 'h1', path: 'file:///Users/cc/secret.png', cwd: '/Users/cc/proj-a' }), false)
  assert.equal(hub.verifyMediaTicket(mt2Root, undefined, { hostId: 'h1', path: 'C:/Users/cc/secret.png', cwd: '/Users/cc/proj-a' }), false)

  // Web Push endpoint validation rejects credentialed URLs and supports multi-label Apple/Mozilla subdomains
  assert.equal(isAllowedWebPushEndpointUrl('https://user:pass@fcm.googleapis.com/fcm/send/abc'), false)
  assert.equal(isAllowedWebPushEndpointUrl('https://sg1.web.push.apple.com/Q123'), true)
  assert.equal(isAllowedWebPushEndpointUrl('https://evil.example.com/push'), false)

  // Pinned HTTP agent separates allowLocal=true vs allowLocal=false vs undefined
  const localAgent = getPinnedHttpAgent({ isHttps: false, allowLocal: true })
  const pubAgent = getPinnedHttpAgent({ isHttps: false, allowLocal: false })
  const defAgent = getPinnedHttpAgent({ isHttps: false, allowLocal: undefined })
  assert.notEqual(localAgent, pubAgent)
  assert.notEqual(localAgent, defAgent)
})

test('v1.2.22 P1 Voice Orb Readiness (voice-ready.js === provider-routing.js) supports Volcengine AppID+AccessToken & blocks non-realtime Ark/DeepSeek', () => {
  assert.equal(hasReadyCloudVoiceConfig, hasReadyFromRouting)

  // Volcengine AppID + AccessToken credential MUST light up the bottom center AI Command Orb
  const volcAppTokenCfg = {
    prefs: { voiceMode: 'pipeline' },
    credentials: [
      { id: 'c_volc', provider: 'volcengine_voice', enabled: true, hasApiKey: false, hasAppId: true, hasAccessToken: true },
    ],
    activeProfile: {
      id: 'p_volc',
      stt: { provider: 'volcengine_voice', credId: 'c_volc' },
      brain: { provider: 'native' },
      tts: { provider: 'volcengine_voice', credId: 'c_volc' },
    },
  }
  assert.equal(hasReadyCloudVoiceConfig(volcAppTokenCfg), true)

  // DeepSeek / Ark openai_compat without realtime models MUST NOT report realtime ready
  const deepseekRealtimeCfg = {
    prefs: { voiceMode: 'realtime' },
    credentials: [
      { id: 'c_ds', provider: 'openai_compat', baseUrl: 'https://api.deepseek.com/v1', enabled: true, hasApiKey: true, models: [] },
    ],
    activeProfile: { id: 'native' },
  }
  assert.equal(hasReadyCloudVoiceConfig(deepseekRealtimeCfg), false)
})

test('v1.2.22 P1 Relay SCOPING resume dispatches scoping prompt (not builder handoff) & protocol-parser scans blocks followed by >256KB logs', async () => {
  // Block followed by 300KB trailing logs is still parsed cleanly
  const hugeLogs = 'x'.repeat(300_000)
  const parsed = extractRelayBlock(
    `<<<RELAY_HANDOFF\n{"summary":"done","changed_files":["a.js"]}\n>>>\n${hugeLogs}`,
    ['handoff'],
  )
  assert.equal(parsed.ok, true)
  assert.equal(parsed.kind, 'handoff')

  // SCOPING relay resumed after MISSING_CONTRACT must dispatch buildScopingPrompt (requiring <<<RELAY_CONTRACT)
  const queuedCmds = []
  const fakeHub = {
    hosts: new Map([
      ['h1', { hostId: 'h1', hostName: 'Mac', lastSeen: Date.now(), bridgeState: { tasks: [] } }],
    ]),
    queueCommand(hostId, cmd) {
      queuedCmds.push({ hostId, cmd })
      return { ok: true, id: 'cmd-1' }
    },
    sendPushToAdmins() {},
  }
  const engine = new NativeRelayEngine({ hub: fakeHub, stateFile: '' })
  const relay = engine.store.createRelay({
    title: 'Scope Resume Test',
    goal: 'Refine onboarding flow',
    project: 'demo',
    startMode: 'scoping',
    builder: { hostId: 'h1', hostName: 'Mac', cwd: '/tmp/demo', sessionId: 'sess-b1' },
    verifier: { hostId: 'h1', hostName: 'Mac', cwd: '/tmp/demo' },
  })
  assert.equal(relay.contract.confirmed, false)
  engine.store.pause(relay.id, { status: RELAY_STATUS.PAUSED_MANUAL, code: 'MISSING_CONTRACT', reason: 'missing contract' })

  const resumeRes = await engine.resumeRelay(relay.id)
  assert.equal(resumeRes.ok, true)
  assert.equal(engine.store.get(relay.id).status, RELAY_STATUS.SCOPING)
  assert.equal(queuedCmds.length, 1)
  assert.match(queuedCmds[0].cmd.text, /<<<RELAY_CONTRACT/)
})

test('v1.2.23 Hub restart recovery: drops persisted _lastBridgeStateSig to force full sync, preserves wireTruncated on disk-compacted 320-char stubs & heals client cache', async () => {
  const { isLikelyTruncatedReplyText } = await import('../../hub/web/src/state/transcript-merge.js')
  const root = mkdtempSync(join(tmpdir(), 'pa-v1223-restart-'))
  try {
    const stateFile = join(root, 'hub-state.json')
    const longReply = '第一轮 6 大全新盲测 + 安全对抗跑完：' + '详细分析内容。'.repeat(120)
    const hub1 = new HubCore({ stateFile, persistDebounceMs: 0 })
    const tasks = Array.from({ length: 6 }, (_, i) => ({
      id: `agy-ide:sess-${i}`,
      title: `Session ${i}`,
      status: 'idle',
      updatedAt: Date.now() - i * 1000,
      transcript: [
        { role: 'user', text: '测试一下' },
        { role: 'assistant', text: i === 5 ? longReply : 'ok' },
      ],
    }))
    hub1.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'Air',
      bridgeStateSig: 'sig-full-123',
      bridgeState: { tasks, approvals: [], workspaces: [] },
    })
    await hub1.flushPersist()

    // Reboot a fresh HubCore instance from disk
    const hub2 = new HubCore({ stateFile, persistDebounceMs: 0 })
    await hub2.init()
    const reloadedHost = hub2.hosts.get('mac-air')
    assert.equal(reloadedHost._lastBridgeStateSig, undefined)

    // First liteHeartbeat after restart MUST request needFullSync so Mac immediately re-uploads full replies
    const hbRes = hub2.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'Air',
      liteHeartbeat: true,
      bridgeStateSig: 'sig-full-123',
      expectedTaskCount: 6,
    })
    assert.equal(hbRes.needFullSync, true)

    // Even BEFORE Mac re-syncs, compactBridgeStateForWire on a pinned disk-compacted 320-char task MUST keep wireTruncated: true
    hub2.setSessionPinned({ sessionId: 'agy-ide:sess-5', hostId: 'mac-air', pinned: true })
    const wired = hub2.compactBridgeStateForWire(reloadedHost.bridgeState, Date.now(), {
      lite: false,
      isPrimaryHost: true,
      hostId: 'mac-air',
    })
    const pinnedTask = wired.tasks.find(t => t.id === 'agy-ide:sess-5')
    assert.equal(pinnedTask.transcript[1].text.length, 320)
    assert.equal(pinnedTask.wireTruncated, true)
    assert.equal(isLikelyTruncatedReplyText(pinnedTask.transcript), true)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {})
  }
})
