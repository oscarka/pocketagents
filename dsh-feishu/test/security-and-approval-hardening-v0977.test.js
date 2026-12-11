import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import { buildSandboxedHtmlSrcdoc } from '../../hub/web/src/utils/html-sandbox.js'
import { createChatActionsController } from '../../hub/web/src/chat/chat-actions.js'
import { executeAntigravityIdeAction } from '../lib/antigravity/actions.js'
import { HubAgent } from '../lib/hub-agent.js'

test('P0-1: Hub rejects stale approval codes (409 STALE_APPROVAL) and forces live agentId to prevent cross-session mis-approval', () => {
  const nowMs = 1_797_000_000_000
  const hub = new HubCore({ now: () => nowMs })
  hub.handleHeartbeat({
    hostId: 'mac-1',
    hostName: 'Mac 1',
    bridgeState: {
      tasks: [
        { id: 'agy-ide:conv-aaa', title: 'Task A', status: 'approval' },
        { id: 'agy-ide:conv-bbb', title: 'Task B', status: 'idle' },
      ],
      approvals: [
        { code: 'AGY-AAA111-12', agentId: 'agy-ide:conv-aaa', toolName: 'run_command', commandLine: 'rm -rf /tmp/x' },
      ],
    },
  })

  // Stale code from previous step 5 must NOT slip through when live approval is step 12
  const staleRes = hub.queueCommand('mac-1', {
    type: 'approval',
    code: 'AGY-AAA111-5',
    agentId: 'agy-ide:conv-aaa',
    allow: true,
    optionIndex: 1,
  })
  assert.equal(staleRes.ok, false)
  assert.equal(staleRes.statusCode, 409)
  assert.equal(staleRes.code, 'STALE_APPROVAL')

  // Live code with a wrong client agentId (conv-bbb) gets rewritten to the authoritative live agentId (conv-aaa)
  const okRes = hub.queueCommand('mac-1', {
    type: 'approval',
    code: 'AGY-AAA111-12',
    agentId: 'agy-ide:conv-bbb',
    allow: true,
    optionIndex: 1,
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.command.agentId, 'agy-ide:conv-aaa')
})

test('P0-1: Daemon & Antigravity actions refuse stale approval codes / mismatched stepIndex instead of approving a newer step', async () => {
  const rpcCalls = []
  const res = await executeAntigravityIdeAction(
    {
      type: 'approve',
      code: 'AGY-CONV11-5',
      agentId: 'agy-ide:conv11-uuid',
      optionIndex: 1,
    },
    {
      execImpl: async bin => {
        if (bin === 'ps') {
          return { stdout: '/Applications/Antigravity.app/language_server_macos_arm --csrf_token tok123\n' }
        }
        if (bin === 'lsof') {
          return { stdout: 'language_ 100 cc 10u IPv4 0x1 0t0 TCP 127.0.0.1:59124 (LISTEN)\n' }
        }
        return { stdout: '' }
      },
      fetchImpl: async (url, init) => {
        rpcCalls.push({ url: String(url), body: JSON.parse(init?.body || '{}') })
        if (String(url).endsWith('/GetAllCascadeTrajectories')) {
          return new Response(
            JSON.stringify({
              trajectorySummaries: {
                'conv11-uuid': {
                  trajectoryId: 'traj-1',
                  status: 'CASCADE_RUN_STATUS_WAITING_FOR_USER',
                  // Step 5 is already gone; step 9 (a dangerous command) is now waiting!
                  waitingSteps: [{ stepIndex: 9, step: { status: 'CORTEX_STEP_STATUS_WAITING' } }],
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({}), { status: 200 })
      },
    },
  )
  assert.equal(res.ok, false)
  assert.equal(res.stale, true)
  assert.equal(
    rpcCalls.some(c => c.url.includes('HandleCascadeUserInteraction')),
    false,
    'must NEVER submit HandleCascadeUserInteraction when waiting stepIndex does not match approval code',
  )

  // Daemon-level check: HubAgent refuses stale AGY approval code when session holds a newer pendingApproval
  const agent = new HubAgent({
    config: { hostId: 'mac-1', hubUrl: 'http://127.0.0.1:9999', hostToken: 'hst_x' },
    bridge: { executeHubCommand: async () => ({ ok: true }) },
    transport: {},
    fetchImpl: async () => new Response('{}', { status: 200 }),
    execImpl: async () => ({ stdout: '' }),
  })
  agent.cachedAgySessions = [
    {
      id: 'agy-ide:conv11-uuid',
      cwd: '/tmp/ws',
      pendingApproval: { code: 'AGY-CONV11-9', agentId: 'agy-ide:conv11-uuid', waitingStepIndex: 9 },
    },
  ]
  const daemonRes = await agent.handleHubCommand({
    id: 'cmd-stale-1',
    type: 'approve',
    code: 'AGY-CONV11-5',
    agentId: 'agy-ide:conv11-uuid',
  })
  assert.equal(daemonRes.ok, false)
  assert.equal(daemonRes.stale, true)
  assert.equal(
    agent.cachedAgySessions[0].pendingApproval?.code,
    'AGY-CONV11-9',
    'newer pendingApproval must remain untouched when rejecting a stale code',
  )
})

test('P0-1: Frontend sendApprovalDecision does not leak activeSessionId onto cross-session list approval buttons', async () => {
  const sent = []
  const actions = createChatActionsController({
    getActiveSessionId: () => 'sess-active-other',
    findSessionGlobal: sid => ({
      session: { id: sid, approvalObj: { code: 'AGY-OTHER-1' } },
      host: { hostId: 'mac-1' },
    }),
    dispatchHostCommand: async (hostId, payload) => {
      sent.push({ hostId, payload })
      return { ok: true }
    },
    windowRef: {},
  })

  await actions.sendApprovalDecision('mac-1', 'AGY-CARD-9', true, 1, '')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].payload.agentId, undefined, 'must NOT substitute unrelated activeSessionId')

  await actions.sendApprovalDecision('mac-1', 'AGY-OTHER-1', true, 1, '')
  assert.equal(sent[1].payload.agentId, 'sess-active-other', 'may infer activeSessionId only when its live approval code matches')
})

test('P0-2: Scoped mt2 media ticket enforces hostId + directory prefix, blocks traversal, and HTML sandbox tightens CSP', async () => {
  const nowMs = 1_797_000_000_000
  const hub = new HubCore({ now: () => nowMs })
  hub.handleHeartbeat({
    hostId: 'host-a',
    hostName: 'Host A',
    bridgeState: { tasks: [], approvals: [], workspaces: ['/ws'] },
  })
  hub.handleHeartbeat({
    hostId: 'host-b',
    hostName: 'Host B',
    bridgeState: { tasks: [], approvals: [], workspaces: ['/ws'] },
  })

  const mt2 = hub.issueScopedMediaTicket({ hostId: 'host-a', pathPrefix: 'reports/q1', now: nowMs })
  assert.ok(mt2.startsWith('mt2.'))
  // Allowed: exact sibling / subdir inside reports/q1 on host-a
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-a', path: 'reports/q1/chart.png' }), true)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-a', path: 'reports/q1/assets/app.js' }), true)
  // Blocked: sibling prefix collision (reports/q10), parent directory, traversal, other host, missing scope, expired
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-a', path: 'reports/q10/secret.txt' }), false)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-a', path: 'reports/other.txt' }), false)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-a', path: 'reports/q1/../../secret.env' }), false)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, { hostId: 'host-b', path: 'reports/q1/chart.png' }), false)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs, null), false)
  assert.equal(hub.verifyMediaTicket(mt2, nowMs + 20 * 60_000, { hostId: 'host-a', path: 'reports/q1/chart.png' }), false)

  // HTML sandbox CSP must NOT allow wildcard `img-src *` exfiltration
  const srcdoc = buildSandboxedHtmlSrcdoc('<html><body><img src="./pic.png"></body></html>', {
    hostId: 'host-a',
    relPath: 'reports/q1/index.html',
    mediaTicket: mt2,
    origin: 'https://hub.example.com',
  })
  assert.doesNotMatch(srcdoc, /img-src\s+\*/)
  assert.match(srcdoc, /img-src 'self' https:\/\/hub\.example\.com data: blob:/)
  assert.match(srcdoc, /mt=mt2\./)
})

test('P0-3: Enrollment code cannot silently overwrite an already-bound hostId even when deviceApprovalEnabled is false', () => {
  const hub = new HubCore()
  assert.equal(hub.deviceApprovalEnabled, false)
  const enroll = hub.getOrCreateEnrollmentCode({ forceNew: true }).code

  const first = hub.joinHostWithCode({
    code: enroll,
    hostId: 'mac-office',
    hostName: 'Office Mac',
    identity: { publicKey: 'ed25519-pub-legit', fingerprint: 'fp-legit' },
  })
  assert.equal(first.ok, true)

  // Attacker with leaked enrollment code tries to overwrite mac-office with a different/missing identity -> 409!
  const hijacked = hub.joinHostWithCode({
    code: enroll,
    hostId: 'mac-office',
    hostName: 'Evil Mac',
    identity: { publicKey: 'ed25519-pub-evil', fingerprint: 'fp-evil' },
  })
  assert.equal(hijacked.ok, false)
  assert.equal(hijacked.statusCode, 409)

  // Original machine with identical publicKey can still re-enroll cleanly
  const sameHost = hub.joinHostWithCode({
    code: enroll,
    hostId: 'mac-office',
    hostName: 'Office Mac',
    identity: { publicKey: 'ed25519-pub-legit', fingerprint: 'fp-legit' },
  })
  assert.equal(sameHost.ok, true)
})

test('P0-4: Hardware device token minted via /api/device/mint-token is strictly scoped to /api/device/* (403 on admin routes)', async () => {
  const hub = new HubCore()
  hub.handleHeartbeat({
    hostId: 'mac-1',
    hostName: 'Mac 1',
    bridgeState: { tasks: [], approvals: [], workspaces: ['/ws'] },
  })
  const { dispatchRequest } = createHubServer({ hub, token: 'master-admin-secret-99', requireToken: true })
  const adminHeaders = { 'x-hub-token': 'master-admin-secret-99' }

  const mintRes = await dispatchRequest({
    method: 'POST',
    url: '/api/device/mint-token',
    headers: adminHeaders,
    body: { deviceName: 'FoloToy Desk Badge' },
  })
  assert.equal(mintRes.status, 200)
  const devToken = mintRes.json.token
  assert.ok(devToken.startsWith('dev_'))

  // Allowed: /api/device/digest
  const digRes = await dispatchRequest({
    method: 'GET',
    url: '/api/device/digest',
    headers: { 'x-hub-token': devToken },
  })
  assert.equal(digRes.status, 200)

  // Blocked with 403 DEVICE_SCOPE_FORBIDDEN on admin endpoints!
  for (const req of [
    { method: 'POST', url: '/api/hosts/mac-1/command', body: { type: 'wipe_host' } },
    { method: 'GET', url: '/api/hosts/mac-1/fs/read?path=README.md' },
    { method: 'POST', url: '/api/auth/change-token', body: { newToken: 'hijacked-token' } },
    { method: 'GET', url: '/api/voice/config' },
    { method: 'GET', url: '/api/state' },
  ]) {
    const res = await dispatchRequest({ ...req, headers: { 'x-hub-token': devToken } })
    assert.equal(res.status, 403, `${req.method} ${req.url} must reject device-scoped token with 403`)
    assert.equal(res.json.code, 'DEVICE_SCOPE_FORBIDDEN')
  }
})

test('H3 & Security #8: VoiceVault locks writes on decrypt failure instead of wiping keys, and clears apiKey when baseUrl host changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vault-hardening-'))
  const vaultFile = join(dir, 'voice-vault.enc.json')
  try {
    const v1 = new VoiceVault({ vaultFile, secret: 'correct-secret-123' })
    await v1.init()
    const saved = await v1.upsertCredential({
      provider: 'openai_compat',
      label: 'My OpenAI',
      apiKey: 'sk-real-secret-key-999999',
      baseUrl: 'https://api.openai.com/v1',
    })
    assert.equal(saved.ok, true)
    const encryptedBefore = await readFile(vaultFile, 'utf8')

    // Changing baseUrl to a different host without supplying a new apiKey must NOT carry over the saved secret
    const hostChangeRes = await v1.upsertCredential({
      id: saved.credential.id,
      provider: 'openai_compat',
      label: 'My OpenAI',
      baseUrl: 'https://attacker.example.com/v1',
    })
    assert.equal(hostChangeRes.ok, false, 'must reject carrying saved apiKey to a different host')

    // Reopening with the WRONG secret must lock writes so the original encrypted file is preserved intact!
    const vWrong = new VoiceVault({ vaultFile, secret: 'wrong-secret-000' })
    await vWrong.init()
    assert.equal(vWrong._decryptFailedLocked, true)
    const persistRes = await vWrong.persist()
    assert.equal(persistRes.ok, false)
    assert.equal(persistRes.locked, true)
    const encryptedAfter = await readFile(vaultFile, 'utf8')
    assert.equal(encryptedAfter, encryptedBefore, 'original encrypted vault file must NOT be overwritten on decrypt failure')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
