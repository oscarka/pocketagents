import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { apply as applyDshPlugin } from '../index.js'
import { acquireDaemonLock } from '../lib/daemon-lock.js'
import { HubAgent } from '../lib/hub-agent.js'
import {
  buildDshAcpPatchFile,
  DshAcpRunner,
  parseDshModelOverride,
} from '../lib/harnesses/dsh-acp-adapter.js'
import {
  findPendingDshInteractionAck,
  readDesktopBridgeStatus,
  readPendingDshInteractionResponses,
  readPendingDshInteractions,
} from '../lib/workspace-ops.js'
import { registerDshDesktopBridge } from '../../scripts/register-dsh-desktop-bridge.mjs'

function createMockAcpChild({ onRpc = null } = {}) {
  const proc = new EventEmitter()
  proc.stdin = new PassThrough()
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  proc.killed = false
  proc.received = []
  proc.kill = () => {
    if (proc.killed) return
    proc.killed = true
    proc.emit('exit', 0)
  }

  let buf = ''
  proc.stdin.on('data', chunk => {
    buf += String(chunk)
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      proc.received.push(msg)
      if (onRpc) onRpc(msg, proc)
    }
  })

  proc.send = obj => {
    proc.stdout.write(`${JSON.stringify(obj)}\n`)
  }
  return proc
}

function createFakeCordisCtx(agents = []) {
  const listeners = new Map()
  const effects = []
  const root = {}
  return {
    root,
    logger: {
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    agents: {
      list: () => agents,
      get: id => agents.find(a => a.id === id),
    },
    get: () => null,
    effect(fn) {
      effects.push(fn)
    },
    on(event, handler, opts) {
      const arr = listeners.get(event) || []
      if (opts?.prepend) arr.unshift(handler)
      else arr.push(handler)
      listeners.set(event, arr)
      return () => {}
    },
    async runEffects() {
      const cleanups = []
      for (const fn of effects) {
        const c = fn()
        if (typeof c === 'function') cleanups.push(c)
      }
      return cleanups
    },
    emitWaterfall(event, request, next) {
      const arr = listeners.get(event) || []
      const h = arr[0]
      if (!h) return next()
      return h(request, next)
    },
  }
}

test('v0966 1: registerDshDesktopBridge registers @local/dsh-feishu into dsh.profile.bundles, dependencies, and node_modules symlink idempotently', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-reg-bridge-'))
  try {
    const profileDir = join(tmp, 'profiles', 'desktop')
    await mkdir(profileDir, { recursive: true })
    await writeFile(
      join(profileDir, 'package.json'),
      JSON.stringify(
        {
          name: 'dsh-profile-desktop',
          private: true,
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
          dependencies: { '@local/dsh-feishu': 'link:/old/stale/path' },
        },
        null,
        2,
      ),
    )

    const pluginDir = resolve(new URL('..', import.meta.url).pathname)
    const first = registerDshDesktopBridge({ dshHome: tmp, pluginDir })
    assert.equal(first.ok, true)
    assert.equal(first.bundleAdded, true)
    assert.equal(first.depUpdated, true)
    assert.deepEqual(first.bundles, [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@local/dsh-feishu',
    ])

    const saved = JSON.parse(await readFile(join(profileDir, 'package.json'), 'utf8'))
    assert.equal(saved.dependencies['@local/dsh-feishu'], `link:${pluginDir}`)
    assert.equal(await realpath(join(profileDir, 'node_modules', '@local', 'dsh-feishu')), await realpath(pluginDir))

    // Second run is idempotent and does not duplicate bundle entry
    const second = registerDshDesktopBridge({ dshHome: tmp, pluginDir })
    assert.equal(second.bundleAdded, false)
    assert.equal(second.depUpdated, false)
    assert.equal(second.bundles.filter(b => b === '@local/dsh-feishu').length, 1)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0966 2: daemon-lock protects inProcessHost Desktop lock from --replace SIGTERM/SIGKILL', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-lock-protect-'))
  try {
    const hostLock = await acquireDaemonLock({
      dshHome: tmp,
      hostId: 'mac-mini',
      inProcessHost: true,
      pid: 42424,
      script: '/Applications/DeepSeek Harness.app/dsh-desktop-host/lib/index.js',
      isAliveImpl: p => p === 42424,
    })
    assert.equal(hostLock.acquired, true)

    let killCalled = false
    const replaceAttempt = await acquireDaemonLock({
      dshHome: tmp,
      hostId: 'mac-mini',
      replace: true,
      pid: 55555,
      isAliveImpl: p => p === 42424,
      killImpl: () => {
        killCalled = true
      },
    })
    assert.equal(replaceAttempt.acquired, false)
    assert.equal(replaceAttempt.reason, 'IN_PROCESS_HOST_ACTIVE')
    assert.equal(killCalled, false, 'External daemon --replace must NEVER kill in-process DSH Desktop host')
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0966 3: HubAgent NEVER fakes success when Desktop Bridge is absent (preserves pendingApproval & cleans unconsumed IPC)', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-no-fake-ack-'))
  try {
    const dummyBridge = {
      executeHubCommand: async () => ({ ok: false, error: '找不到审批码' }),
      getHubState: () => ({ tasks: [], approvals: [], workspaces: [] }),
    }
    const agent = new HubAgent({
      config: { dshHome: tmp, hostId: 'no2mini', hostName: 'no2mini', hubUrl: 'https://hub.example' },
      bridge: dummyBridge,
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    agent.dshApprovalAckTimeoutMs = 240
    const pendingApp = {
      code: 'DSHA-B8C4B5-E66CE7',
      kind: 'approval',
      harness: 'dsh',
      agentId: 'session-6964dd69-4762-49fd-8a72-1529a1b8c4b5',
      callId: 'call_00_git_clone',
      toolName: 'bash',
      reason: 'git clone doctor-chat',
    }
    const diskSess = {
      id: pendingApp.agentId,
      title: '对比GitHub最新代码与本地差异',
      cwd: '/Users/no2/doctor-chat',
      status: 'approval',
      turnState: 'approval',
      statusLabel: '⏳ 待你授权',
      pendingApproval: pendingApp,
    }
    agent.cachedDiskSessions = [diskSess]
    agent.recentDshApprovals.set(pendingApp.code, { session: diskSess, approval: pendingApp })

    const res = await agent.handleHubCommand({
      type: 'approve',
      code: pendingApp.code,
      agentId: pendingApp.agentId,
    })

    assert.equal(res.ok, false, 'Must NOT fake ok:true when Desktop Bridge did not consume approval')
    assert.equal(res.bridgeMissing, true)
    assert.match(res.error, /未检测到 DeepSeek Harness 桌面审批桥接/)
    assert.equal(diskSess.pendingApproval?.code, pendingApp.code, 'Must preserve pendingApproval card when delivery failed')
    assert.equal(diskSess.status, 'approval', 'Must NOT falsely flip status to running')
    assert.equal(agent.settledDshApprovals.has(pendingApp.code), false)

    // Unconsumed response must be cleaned up so it cannot accidentally approve a future tool call
    const leftover = await readPendingDshInteractionResponses(tmp)
    assert.equal(leftover.length, 0)
    agent.stop()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0966 4: Lightweight Desktop Bridge coexists with external daemon.mjs, settles live approval via IPC, and confirms via explicit ack', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-desktop-bridge-e2e-'))
  let cleanups = []
  try {
    // 1. Simulate standalone daemon.mjs (different live PID = parent process) already holding daemon.lock
    const extDaemonLock = await acquireDaemonLock({
      dshHome: tmp,
      hostId: 'no2mini',
      pid: process.ppid > 1 ? process.ppid : process.pid + 1,
      script: 'dsh-feishu/daemon.mjs',
    })
    assert.equal(extDaemonLock.acquired, true)
    await writeFile(
      join(tmp, 'feishu.env'),
      'FEISHU_HUB_URL=https://hub.example\nFEISHU_HUB_TOKEN=tok-test\n',
      { mode: 0o600 },
    )

    // 2. Mount dsh-feishu Cordis plugin inside simulated DSH Desktop host
    const liveAgent = {
      id: 'session-6964dd69-4762-49fd-8a72-1529a1b8c4b5',
      cwd: '/Users/no2/doctor-chat',
      session: { log: [], deriveMessages: () => [] },
    }
    const ctx = createFakeCordisCtx([liveAgent])
    let readyInfo = null
    const readyPromise = new Promise(resolveReady => {
      applyDshPlugin(ctx, {
        enabled: true,
        dshHome: tmp,
        autoLocalHub: false,
        onReady: info => {
          readyInfo = info
          resolveReady(info)
        },
      })
    })
    cleanups = await ctx.runEffects()
    await readyPromise

    assert.equal(readyInfo.mode, 'desktop-bridge', 'Must enter lightweight desktop-bridge mode instead of killing standalone daemon')
    assert.equal(readyInfo.hubAgent, null)

    const bridgeStatus = await readDesktopBridgeStatus(tmp)
    assert.equal(bridgeStatus.active, true)
    assert.equal(bridgeStatus.mode, 'desktop-bridge')

    // 3. DSH Desktop requests approval for `bash` (next() simulates Desktop popup staying open)
    let desktopNextCalled = false
    const approvalPromise = ctx.emitWaterfall(
      'approval/request',
      {
        agent: liveAgent,
        toolName: 'bash',
        callId: 'call_00_git_clone',
        reason: 'danger-full-access: git clone ~/doctor-chat-main',
      },
      () => {
        desktopNextCalled = true
        return new Promise(() => {}) // Desktop UI still waiting on user click
      },
    )
    assert.equal(desktopNextCalled, true, 'Desktop UI popup must still be shown in parallel')

    // Wait briefly for pending-interactions.json write
    await new Promise(r => setTimeout(r, 80))
    const ipcItems = await readPendingDshInteractions(tmp)
    assert.equal(ipcItems.length, 1)
    assert.equal(ipcItems[0].bridgeLive, true)
    assert.equal(ipcItems[0].callId, 'call_00_git_clone')

    // 4. Standalone daemon's HubAgent receives phone approval (even using disk-fallback code DSHA-...!)
    const daemonHubAgent = new HubAgent({
      config: { dshHome: tmp, hostId: 'no2mini', hostName: 'no2mini', hubUrl: 'https://hub.example' },
      bridge: {
        executeHubCommand: async () => ({ ok: false, error: '找不到审批码' }),
        getHubState: () => ({ tasks: [], approvals: [], workspaces: [] }),
      },
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    const diskFallbackApp = {
      code: 'DSHA-B8C4B5-E66CE7',
      kind: 'approval',
      harness: 'dsh',
      agentId: liveAgent.id,
      callId: 'call_00_git_clone',
      toolName: 'bash',
    }
    const diskSess = {
      id: liveAgent.id,
      status: 'approval',
      turnState: 'approval',
      statusLabel: '⏳ 待你授权',
      pendingApproval: diskFallbackApp,
    }
    daemonHubAgent.cachedDiskSessions = [diskSess]
    daemonHubAgent.recentDshApprovals.set(diskFallbackApp.code, { session: diskSess, approval: diskFallbackApp })

    const [approveRes, desktopOutcome] = await Promise.all([
      daemonHubAgent.handleHubCommand({
        type: 'approve',
        code: diskFallbackApp.code,
        agentId: liveAgent.id,
      }),
      approvalPromise,
    ])

    assert.equal(desktopOutcome, 'allowed-once', 'DSH Desktop approval promise MUST resolve allowed-once!')
    assert.equal(approveRes.ok, true)
    assert.equal(approveRes.engine, 'dsh-desktop-bridge')
    assert.equal(diskSess.pendingApproval, null)
    assert.equal(diskSess.status, 'running')

    const ack = await findPendingDshInteractionAck(tmp, {
      code: diskFallbackApp.code,
      callId: 'call_00_git_clone',
      agentId: liveAgent.id,
    })
    assert.ok(ack, 'Explicit ack must be recorded in pending-interaction-acks.json')
    assert.equal(ack.decision, 'allowed-once')

    daemonHubAgent.stop()
    extDaemonLock.release()
  } finally {
    for (const c of cleanups) {
      try {
        c()
      } catch {}
    }
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0966 5: DshAcpRunner builds patch inheriting desktop provider/model and runs full ACP session + native permission approval', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-acp-runner-'))
  try {
    const desktopDir = join(tmp, 'profiles', 'desktop')
    await mkdir(desktopDir, { recursive: true })
    await writeFile(
      join(desktopDir, 'cordis.patch.yml'),
      [
        '- id: ui-chat',
        '  name: "@deepseek-ai/dsh-client-ui-chat"',
        '  config:',
        '    transcriptView: standard',
        '- id: llm-pi-ai',
        '  name: "@deepseek-ai/dsh-llm-pi-ai"',
        '  config:',
        '    providers:',
        '      openai:',
        '        baseURL: https://ark.cn-beijing.volces.com/api/v3',
        '- id: agent-default-model',
        '  name: "@deepseek-ai/dsh-agent-default-model"',
        '  config:',
        '    provider: openai',
        '    model: deepseek-v4-1-flash-261017',
      ].join('\n'),
    )

    const patchPath = buildDshAcpPatchFile(tmp)
    assert.equal(existsSync(patchPath), true)
    const patchContent = await readFile(patchPath, 'utf8')
    assert.match(patchContent, /- id: llm-pi-ai/)
    assert.match(patchContent, /- id: acp[\s\S]*provider: "openai"[\s\S]*model: "deepseek-v4-1-flash-261017"/)
    assert.doesNotMatch(patchContent, /- id: ui-chat/)

    assert.deepEqual(parseDshModelOverride('openai::deepseek-v4-1-flash-261017::high'), {
      provider: 'openai',
      model: 'deepseek-v4-1-flash-261017',
      reasoningEffort: 'high',
    })

    // Full mock ACP server verifying initialize -> session/new -> set_config_option -> prompt -> tool_call -> request_permission -> approve -> complete -> idle session/close
    let mockProc = null
    let promptRpcId = null
    let closedSessionId = ''
    let permissionOutcome = null
    let settledInfo = null
    let approvalEvents = []

    const spawnMock = () => {
      mockProc = createMockAcpChild({
        onRpc(msg, proc) {
          if (msg.method === 'initialize') {
            proc.send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } })
          } else if (msg.method === 'session/new') {
            proc.send({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                sessionId: 'acp-sess-123456',
                configOptions: [
                  {
                    id: 'model',
                    options: [
                      {
                        group: 'openai',
                        options: [{ value: JSON.stringify(['openai', 'deepseek-v4-1-flash-261017']) }],
                      },
                    ],
                  },
                  {
                    id: 'reasoning_effort',
                    options: [{ value: 'medium' }, { value: 'high' }],
                  },
                ],
              },
            })
          } else if (msg.method === 'session/set_config_option') {
            proc.send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } })
          } else if (msg.method === 'session/prompt') {
            promptRpcId = msg.id
            // 1. Emit tool_call update
            proc.send({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 'acp-sess-123456',
                update: {
                  sessionUpdate: 'tool_call',
                  toolCallId: 'call_git_clone_99',
                  title: 'bash',
                  kind: 'other',
                  status: 'in_progress',
                  rawInput: {
                    command: 'git clone https://github.com/oscarka/doctor-chat.git ~/doctor-chat-main',
                    justification: '需要写入工作区之外的目录',
                  },
                },
              },
            })
            // 2. Emit native ACP permission request
            proc.send({
              jsonrpc: '2.0',
              id: 777,
              method: 'session/request_permission',
              params: {
                sessionId: 'acp-sess-123456',
                toolCall: { toolCallId: 'call_git_clone_99' },
                options: [
                  { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
                  { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
                ],
              },
            })
          } else if (msg.id === 777 && msg.result) {
            permissionOutcome = msg.result.outcome
            // Complete the prompt turn after approval
            proc.send({ jsonrpc: '2.0', id: promptRpcId, result: { stopReason: 'end_turn' } })
          } else if (msg.method === 'session/close') {
            closedSessionId = msg.params?.sessionId || ''
            proc.send({ jsonrpc: '2.0', id: msg.id, result: {} })
          }
        },
      })
      return mockProc
    }

    const runner = new DshAcpRunner({
      dshHome: tmp,
      binaryPath: '/fake/dsh',
      spawnImpl: spawnMock,
      idleCloseDelayMs: 60,
      onApprovalRequested: app => approvalEvents.push(app),
      onTurnSettled: (sid, code, err) => {
        settledInfo = { sid, code, err }
      },
    })

    const turnRes = await runner.runTurn({
      isNew: true,
      cwd: tmp,
      text: '把 doctor-chat 拉到同级目录',
      model: 'openai::deepseek-v4-1-flash-261017::high',
    })
    assert.equal(turnRes.ok, true)
    assert.equal(turnRes.engine, 'dsh-acp')
    assert.equal(turnRes.agentId, 'acp-sess-123456')

    // Wait for tool_call + session/request_permission to arrive
    await new Promise(r => setTimeout(r, 40))
    assert.equal(approvalEvents.length, 1)
    const app = approvalEvents[0]
    assert.match(app.code, /^DSHACP-/)
    assert.equal(app.toolName, 'bash')
    assert.match(app.commandLine, /git clone/)
    assert.match(app.reason, /工作区之外/)
    assert.equal(runner.hasPendingApproval(app.code), true)

    // Approve via HubAgent Channel 1 (native ACP)
    const approveRes = runner.resolveApproval({ code: app.code, allow: true })
    assert.equal(approveRes.ok, true)
    assert.equal(approveRes.engine, 'dsh-acp')
    assert.equal(approveRes.decision, 'allowed-once')

    // Wait for prompt completion + idle session/close
    await new Promise(r => setTimeout(r, 150))
    assert.deepEqual(permissionOutcome, { outcome: 'selected', optionId: 'allow-once' })
    assert.deepEqual(settledInfo, { sid: 'acp-sess-123456', code: 0, err: '' })
    assert.equal(closedSessionId, 'acp-sess-123456', 'Idle ACP session must auto-close to release session.lock for Desktop')

    // Verify model & reasoning effort config RPCs were sent properly
    const setCfgCalls = mockProc.received.filter(m => m.method === 'session/set_config_option')
    assert.equal(setCfgCalls.length, 2)
    assert.equal(setCfgCalls[0].params.configId, 'model')
    assert.equal(setCfgCalls[0].params.value, JSON.stringify(['openai', 'deepseek-v4-1-flash-261017']))
    assert.equal(setCfgCalls[1].params.configId, 'reasoning_effort')
    assert.equal(setCfgCalls[1].params.value, 'high')

    runner.shutdown()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0966 6: DshAcpRunner falls back cleanly to DshHeadlessRunner on ACP init failure or structured questionReply', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-acp-fallback-'))
  try {
    const fallbackCalls = []
    const fakeFallback = {
      isRunning: () => false,
      runTurn: async opts => {
        fallbackCalls.push(opts)
        return { ok: true, agentId: opts.sessionId || 'fb-1', engine: 'headless-fallback' }
      },
    }

    const runner = new DshAcpRunner({
      dshHome: tmp,
      binaryPath: '/fake/dsh',
      fallbackRunner: fakeFallback,
      spawnImpl: () => {
        const proc = createMockAcpChild()
        setTimeout(() => proc.emit('exit', 1), 10)
        return proc
      },
    })

    // 1. questionReply goes straight to headless fallback
    const qRes = await runner.runTurn({
      sessionId: 'session-q1',
      cwd: tmp,
      text: '选项 A',
      questionReply: { kind: 'answer_to_pending_question', callId: 'c1', answers: [] },
    })
    assert.equal(qRes.engine, 'headless-fallback')
    assert.equal(fallbackCalls.length, 1)

    // 2. ACP exit/failure falls back cleanly to headless
    const fbRes = await runner.runTurn({
      isNew: true,
      cwd: tmp,
      text: 'hello',
    })
    assert.equal(fbRes.engine, 'headless-fallback')
    assert.equal(fallbackCalls.length, 2)

    runner.shutdown()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
