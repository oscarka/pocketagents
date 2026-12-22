import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FeishuBridge } from '../lib/bridge.js'
import { resolveConfig } from '../lib/config.js'
import { HubAgent } from '../lib/hub-agent.js'
import {
  buildDshAcpPatchFile,
  DshAcpRunner,
} from '../lib/harnesses/dsh-acp-adapter.js'
import {
  buildDshApprovalBridgeJs,
  buildDshHeadlessPatchFile,
  buildDshUserQuestionBridgeJs,
  findDshBinary,
} from '../lib/harnesses/dsh-headless-adapter.js'
import {
  extractPendingDshInteractionFromEvents,
  findPendingDshInteractionAck,
  normalizeUserQuestionsList,
  readPendingDshInteractions,
} from '../lib/workspace-ops.js'
import {
  isDshDesktopBridgeRegistered,
  registerDshDesktopBridge,
} from '../../scripts/register-dsh-desktop-bridge.mjs'
import { parseCliArgs } from '../../scripts/cli.mjs'

function makeFakeHookCtx() {
  const listeners = new Map()
  return {
    on(event, fn, opts) {
      const arr = listeners.get(event) || []
      if (opts?.prepend) arr.unshift(fn)
      else arr.push(fn)
      listeners.set(event, arr)
      return () => {}
    },
    async emitWaterfall(event, req, fallback) {
      const arr = listeners.get(event) || []
      let idx = 0
      const next = () => {
        const fn = arr[idx++]
        if (!fn) return fallback()
        return fn(req, next)
      }
      return await next()
    },
  }
}

test('v1218 1: extractPendingDshInteractionFromEvents prefers active approval/asked over historical continued question and preserves approval while session.lock held >15m', () => {
  const now = Date.now()
  const qTime = now - 60 * 60_000 // 1h ago timed question
  const appTime = now - 45 * 60_000 // 45m ago blocking approval (session.lock still held)
  const lines = [
    {
      type: 'tool/call',
      time: qTime,
      data: {
        name: 'ask_user_question',
        callId: 'call_q_old',
        arguments: JSON.stringify({
          questions: [
            { id: 'q1', question: '旧选择题', options: [{ label: 'A' }, { label: 'B' }] },
          ],
        }),
      },
    },
    {
      type: 'tool/result',
      time: qTime + 1000,
      data: {
        callId: 'call_q_old',
        message: {
          source: { callId: 'call_q_old' },
          content: [{ type: 'text', text: JSON.stringify({ pending: true }) }],
        },
      },
    },
    {
      type: 'approval/asked',
      time: appTime,
      data: {
        id: 'appr_live_99',
        toolName: 'bash',
        callId: 'call_bash_99',
        reason: 'escalate sandbox to danger-full-access: git push',
      },
    },
  ]

  const withLock = extractPendingDshInteractionFromEvents(lines, {
    sessionId: 'sess-123456',
    title: '测试会话',
    project: 'demo',
    cwd: '/tmp/demo',
    hasLock: true,
    ageMs: 45 * 60_000,
    now,
  })
  assert.ok(withLock, 'Active approval must be materialized at 45 min with session.lock')
  assert.equal(withLock.kind, 'approval')
  assert.match(withLock.code, /^DSHA-/)
  assert.equal(withLock.callId, 'call_bash_99')

  // Windows has no session.lock file (named semaphore): 45 min approval must still surface without 5m regression
  const withoutLockWindows = extractPendingDshInteractionFromEvents(lines, {
    sessionId: 'sess-123456',
    title: '测试会话',
    project: 'demo',
    cwd: '/tmp/demo',
    hasLock: false,
    ageMs: 45 * 60_000,
    now,
  })
  assert.equal(withoutLockWindows?.kind, 'approval')

  // After 60 min (even if stale macOS/Linux session.lock remains on disk), disk-fallback approval expires so no 24h phantom sticks
  const expiredStaleLock = extractPendingDshInteractionFromEvents(
    lines.map(l => (l.type === 'approval/asked' ? { ...l, time: now - 75 * 60_000 } : l)),
    {
      sessionId: 'sess-123456',
      title: '测试会话',
      project: 'demo',
      cwd: '/tmp/demo',
      hasLock: true,
      ageMs: 75 * 60_000,
      now,
    },
  )
  assert.equal(expiredStaleLock?.kind, 'question')

  // Explicit turn/end immediately clears any pending approval/asked from that turn
  const afterTurnEnd = extractPendingDshInteractionFromEvents(
    [...lines, { type: 'turn/end', time: appTime + 5000, data: {} }],
    {
      sessionId: 'sess-123456',
      title: '测试会话',
      project: 'demo',
      cwd: '/tmp/demo',
      hasLock: true,
      ageMs: 5 * 60_000,
      now,
    },
  )
  assert.equal(afterTurnEnd?.kind, 'question')
})

test('v1218 2: buildDshApprovalBridgeJs bridges headless approval/request over IPC and settles via HubAgent', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-hl-appr-'))
  const prevDshHome = process.env.DSH_HOME
  const prevFlag = globalThis.__dshRemoteApprovalBridgeInstalled
  try {
    process.env.DSH_HOME = tmp
    delete globalThis.__dshRemoteApprovalBridgeInstalled
    const ctx = makeFakeHookCtx()
    const expr = buildDshApprovalBridgeJs('dsh-headless', { onlyWhenCallIdMissing: false })
    const disabledVal = new Function('ctx', `return (${expr})`)(ctx)
    assert.equal(disabledVal, false, 'Hook expression must return false so approval row stays enabled')

    const outcomePromise = ctx.emitWaterfall(
      'approval/request',
      {
        agent: { id: 'sess-hl-77', session: { header: { cwd: tmp } } },
        toolName: 'bash',
        callId: 'call_hl_bash_1',
        displayReason: { zh: '需要临时放开沙箱运行构建命令', en: 'Need wider sandbox' },
      },
      () => Promise.resolve('unavailable'),
    )

    await new Promise(r => setTimeout(r, 40))
    const pending = await readPendingDshInteractions(tmp)
    assert.equal(pending.length, 1)
    assert.match(pending[0].code, /^DSHHL-A-/)
    assert.equal(pending[0].engine, 'dsh-headless')
    assert.match(pending[0].reason, /临时放开沙箱/)

    const hubAgent = new HubAgent({
      config: { dshHome: tmp, hostId: 'mac1', hostName: 'Mac', hubUrl: 'https://hub.example' },
      bridge: {
        executeHubCommand: async () => ({ ok: false, error: 'not in process' }),
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }),
      },
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    hubAgent.recentDshApprovals.set(pending[0].code, { session: null, approval: pending[0] })

    const [cmdRes, dshOutcome] = await Promise.all([
      hubAgent.handleHubCommand({
        type: 'approve',
        code: pending[0].code,
        agentId: 'sess-hl-77',
        callId: 'call_hl_bash_1',
      }),
      outcomePromise,
    ])
    assert.equal(dshOutcome, 'allowed-once')
    assert.equal(cmdRes.ok, true)
    assert.equal(cmdRes.engine, 'dsh-headless')

    const ack = await findPendingDshInteractionAck(tmp, { code: pending[0].code })
    assert.equal(ack?.appliedBy, 'dsh-headless')
    assert.equal(ack?.decision, 'allowed-once')

    // Also verify AbortSignal cancels cleanly
    const ac = new AbortController()
    const cancelPromise = ctx.emitWaterfall(
      'approval/request',
      {
        agent: { id: 'sess-hl-77', session: { header: { cwd: tmp } } },
        toolName: 'bash',
        callId: 'call_hl_bash_2',
        reason: 'test abort',
        signal: ac.signal,
      },
      () => Promise.resolve('unavailable'),
    )
    ac.abort()
    assert.equal(await cancelPromise, 'cancelled')

    hubAgent.stop()
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    if (prevFlag === undefined) delete globalThis.__dshRemoteApprovalBridgeInstalled
    else globalThis.__dshRemoteApprovalBridgeInstalled = prevFlag
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1218 3: buildDshApprovalBridgeJs(onlyWhenCallIdMissing=true) delegates calls with callId to ACP and bridges calls without callId', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-acp-appr-fb-'))
  const prevDshHome = process.env.DSH_HOME
  const prevFlag = globalThis.__dshRemoteApprovalBridgeInstalled
  try {
    process.env.DSH_HOME = tmp
    delete globalThis.__dshRemoteApprovalBridgeInstalled
    const ctx = makeFakeHookCtx()
    const expr = buildDshApprovalBridgeJs('dsh-acp', { onlyWhenCallIdMissing: true })
    new Function('ctx', `return (${expr})`)(ctx)

    // 1. With callId -> delegates to next() (native ACP)
    let nextCalled = false
    const nativeOutcome = await ctx.emitWaterfall(
      'approval/request',
      {
        agent: { id: 'sess-acp-1', session: { header: { cwd: tmp } } },
        toolName: 'bash',
        callId: 'call_with_id',
        reason: 'normal tool',
      },
      async () => {
        nextCalled = true
        return 'allowed-once'
      },
    )
    assert.equal(nextCalled, true)
    assert.equal(nativeOutcome, 'allowed-once')

    // 2. Without callId -> intercepted via IPC fallback (instead of falling through to unavailable)
    const ac = new AbortController()
    const fallbackPromise = ctx.emitWaterfall(
      'approval/request',
      {
        agent: { id: 'sess-acp-1', session: { header: { cwd: tmp } } },
        toolName: 'plugin_build',
        reason: 'build plugin without callId',
        signal: ac.signal,
      },
      async () => 'unavailable',
    )
    await new Promise(r => setTimeout(r, 30))
    const pending = await readPendingDshInteractions(tmp)
    assert.equal(pending.length, 1)
    assert.match(pending[0].code, /^DSHACP-A-/)
    ac.abort()
    assert.equal(await fallbackPromise, 'cancelled')
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    if (prevFlag === undefined) delete globalThis.__dshRemoteApprovalBridgeInstalled
    else globalThis.__dshRemoteApprovalBridgeInstalled = prevFlag
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1218 4: buildDshAcpPatchFile & buildDshHeadlessPatchFile strip Desktop-only/v0.3.0-incompatible rows and mount approval bridges', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-v030-patch-'))
  try {
    const desktopDir = join(tmp, 'profiles', 'desktop')
    await mkdir(desktopDir, { recursive: true })
    await writeFile(
      join(desktopDir, 'cordis.patch.yml'),
      [
        '- id: ui-chat',
        '  name: "@deepseek-ai/dsh-client-ui-chat"',
        '- id: preset-standard',
        '  name: "@deepseek-ai/dsh-agent-preset"',
        '- id: tool-executor-native',
        '  disabled: false',
        '- id: sandbox-policy',
        '  config:',
        '    workspaceRoot: /desktop-only',
        '- id: session-log-deepseek',
        '  config:',
        '    enabled: false',
        '- delete: some-desktop-only-row',
        '- id: cua-runtime',
        '  disabled: false',
        '- id: llm-pi-ai',
        '  config:',
        '    providers:',
        '      openai:',
        '        baseURL: https://example.com/v1',
        '- id: agent-default-model',
        '  config:',
        '    provider: openai',
        '    model: deepseek-v4-flash',
      ].join('\n'),
    )

    const acpPatch = await readFile(buildDshAcpPatchFile(tmp), 'utf8')
    const hlPatch = await readFile(buildDshHeadlessPatchFile(tmp), 'utf8')

    for (const content of [acpPatch, hlPatch]) {
      assert.match(content, /- id: llm-pi-ai/)
      assert.match(content, /- id: agent-default-model/)
      assert.match(content, /- id: session-log-deepseek/)
      assert.match(content, /- id: approval\n  disabled: !!js /)
      assert.match(content, /- id: user-questions\n  disabled: !!js /)
      assert.doesNotMatch(content, /- id: ui-chat/)
      assert.doesNotMatch(content, /- id: preset-standard/)
      assert.doesNotMatch(content, /- id: tool-executor-native/)
      assert.doesNotMatch(content, /- id: sandbox-policy/)
      assert.doesNotMatch(content, /- delete: some-desktop-only-row/)
      assert.doesNotMatch(content, /- id: cua-runtime/)
    }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1218 5: DSH v0.3.0 CUA approvals (cua-app-access & cua-system-input) work on both Mobile Web and Feishu', async () => {
  const rawCuaQuestion = [
    {
      id: 'cua-system-input',
      question: 'Allow system keyboard and mouse input for this session?',
      detail: 'The agent wants to press Tab using system input.',
      options: [{ label: 'Allow for this session' }, { label: 'Deny' }],
      intent: {
        kind: 'approval',
        approve: 'Allow for this session',
        reject: 'Deny',
        remember: { approve: 'Always allow', reject: 'Always deny' },
        display: {
          question: { zh: '允许本会话控制系统键鼠输入吗？', en: 'Allow system keyboard and mouse input?' },
          detail: { zh: '智能体请求向当前窗口发送按键。', en: 'Agent wants to send keys.' },
          approve: { zh: '本会话允许', en: 'Allow for this session' },
        },
      },
    },
  ]

  const normalized = normalizeUserQuestionsList(rawCuaQuestion)
  assert.equal(normalized.length, 1)
  assert.equal(normalized[0].question, '允许本会话控制系统键鼠输入吗？')
  assert.equal(normalized[0].detail, '智能体请求向当前窗口发送按键。')
  assert.equal(normalized[0].intentKind, 'approval')
  assert.equal(normalized[0].approveValue, 'Allow for this session')
  assert.equal(normalized[0].rejectValue, 'Deny')
  // Exact English protocol value MUST be preserved as option label while description shows Chinese
  assert.equal(normalized[0].options[0].label, 'Allow for this session')
  assert.equal(normalized[0].options[0].description, '本会话允许')
  assert.ok(normalized[0].options.some(o => o.label === 'Always allow'))

  // Test FeishuBridge.onUserQuestion -> sends Feishu approval card & resolves exact CUA answer via /approve and /deny
  const sentCards = []
  const sentTexts = []
  const bridge = new FeishuBridge({
    config: resolveConfig({ dshHome: '', hostId: 'h1', hostName: 'Mac' }),
    agents: { list: () => [], get: () => undefined },
    transport: {
      sendCard: async (_cid, card) => {
        sentCards.push(card)
        return { messageId: 'm1' }
      },
      sendText: async (_cid, txt) => {
        sentTexts.push(txt)
        return { messageId: 'm2' }
      },
    },
    initialControlChat: 'oc_test_chat',
    initialRemoteState: { active: true, lastActivity: Date.now() },
    desktopBridgeMode: true,
  })

  const approvePromise = bridge.onUserQuestion(
    {
      agent: { id: 'sess-cua-1', cwd: '/tmp/proj', session: { log: [], deriveMessages: () => [] } },
      questions: rawCuaQuestion,
    },
    () => new Promise(() => {}),
  )
  await new Promise(r => setTimeout(r, 20))
  assert.equal(sentCards.length, 1, 'CUA approval must send a Feishu approval card in remote mode')
  const code = [...bridge.pending.keys()][0]
  assert.ok(code)

  await bridge.resolveApproval({
    chatId: 'oc_test_chat',
    openId: 'ou_1',
    code,
    decision: 'allowed-once',
    eventId: 'ev1',
  })
  assert.deepEqual(await approvePromise, {
    answers: [{ id: 'cua-system-input', selected: ['Allow for this session'] }],
  })

  // Test rejection via web-admin returns exact `Deny` value
  const rejectPromise = bridge.onUserQuestion(
    {
      agent: { id: 'sess-cua-2', cwd: '/tmp/proj', session: { log: [], deriveMessages: () => [] } },
      questions: rawCuaQuestion,
    },
    () => new Promise(() => {}),
  )
  const code2 = [...bridge.pending.keys()][0]
  const denyRes = await bridge.executeHubCommand({ type: 'deny', code: code2 })
  assert.equal(denyRes.ok, true)
  assert.deepEqual(await rejectPromise, {
    answers: [{ id: 'cua-system-input', selected: ['Deny'] }],
  })
  await bridge.dispose()
})

test('v1218 6: Desktop bridge approval TTL is >=24h (never auto-kills after 120s) and default config TTL is 3600s', async () => {
  const cfg = resolveConfig({})
  assert.equal(cfg.approvalTtlSeconds, 3600)
  assert.equal(resolveConfig({ approvalTtlSeconds: 86400 }).approvalTtlSeconds, 86400)

  const bridge = new FeishuBridge({
    config: resolveConfig({ dshHome: '', approvalTtlSeconds: 120 }),
    agents: { list: () => [], get: () => undefined },
    transport: null,
    desktopBridgeMode: true,
  })
  const p = bridge.onApproval(
    {
      agent: { id: 'sess-ttl-1', cwd: '/tmp/proj', session: { log: [], deriveMessages: () => [] } },
      toolName: 'bash',
      callId: 'call_ttl_1',
      reason: 'long wait',
    },
    () => new Promise(() => {}),
  )
  const entry = [...bridge.pending.values()][0]
  assert.ok(entry.expiresAt - entry.createdAt >= 86400 * 1000, 'Desktop bridge approval must keep >=24h TTL')
  bridge.settle(entry, 'allowed-once', 'test')
  assert.equal(await p, 'allowed-once')
  await bridge.dispose()
})

test('v1218 7: registerDshDesktopBridge avoids duplicating pocketagents plugin, findDshBinary checks PATH, CLI parses bridge flags, and root package ships dsh-feishu/package.json', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-pkg-path-'))
  const prevPath = process.env.PATH
  const prevDshBin = process.env.DSH_BIN
  try {
    // 1. Existing `pocketagents` plugin bundle should not be duplicated with `@local/dsh-feishu`
    const profileDir = join(tmp, 'profiles', 'desktop')
    await mkdir(profileDir, { recursive: true })
    await writeFile(
      join(profileDir, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        private: true,
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'pocketagents'] } },
      }),
    )
    const pluginDir = join(process.cwd(), 'dsh-feishu')
    assert.equal(isDshDesktopBridgeRegistered({ dshHome: tmp, pluginDir }), true)
    const res = registerDshDesktopBridge({ dshHome: tmp, pluginDir })
    assert.equal(res.alreadyProvidedByPocketAgents, true)
    assert.equal(res.bundleAdded, false)
    assert.deepEqual(res.bundles, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'pocketagents'])

    // 2. CLI flags
    assert.equal(parseCliArgs(['--install-dsh-bridge']).installDshBridge, true)
    assert.equal(parseCliArgs(['--no-dsh-bridge']).noDshBridge, true)

    // 3. Root package.json ships dsh-feishu/package.json for npx auto-register
    const rootPkg = JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8'))
    assert.ok(rootPkg.files.includes('dsh-feishu/package.json'))

    // 4. daemon.mjs and upgrade_turbo wire DSH desktop bridge auto-registration
    const daemonSrc = await readFile(join(process.cwd(), 'dsh-feishu', 'daemon.mjs'), 'utf8')
    assert.match(daemonSrc, /registerDshDesktopBridge/)
    const hubAgentSrc = await readFile(join(process.cwd(), 'dsh-feishu', 'lib', 'hub-agent.js'), 'utf8')
    assert.match(hubAgentSrc, /register-dsh-desktop-bridge\.mjs/)

    // 5. findDshBinary resolves PATH fallback when DSH_BIN is unset
    const fakeBinDir = join(tmp, 'bin')
    await mkdir(fakeBinDir, { recursive: true })
    const fakeBin = join(fakeBinDir, process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
    await writeFile(fakeBin, '#!/bin/sh\necho ok\n', { mode: 0o755 })
    delete process.env.DSH_BIN
    process.env.PATH = fakeBinDir
    const found = findDshBinary()
    assert.ok(found.length > 0)
  } finally {
    if (prevPath === undefined) delete process.env.PATH
    else process.env.PATH = prevPath
    if (prevDshBin === undefined) delete process.env.DSH_BIN
    else process.env.DSH_BIN = prevDshBin
    await rm(tmp, { recursive: true, force: true })
  }
})
