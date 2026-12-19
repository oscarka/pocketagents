import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { HubAgent } from '../lib/hub-agent.js'
import { MemberIsolationManager } from '../lib/member-isolation.js'

const ADMIN_TOKEN = 'admin-secret-master-token-999'

function makeHubHarness(extra = {}) {
  const hub = new HubCore({
    stateFile: extra.stateFile || '',
    pushFetch: extra.pushFetch || (async () => ({ ok: true, status: 201 })),
    completionPushDebounceMs: 0,
  })
  const { dispatchRequest } = createHubServer({
    hub,
    token: ADMIN_TOKEN,
    requireToken: true,
    logger: { info() {}, warn() {}, error() {} },
  })
  const req = (method, url, { token = ADMIN_TOKEN, body = {}, headers = {} } = {}) =>
    dispatchRequest({
      method,
      url,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'user-agent': 'PocketAgentsTest/1.0',
        ...headers,
      },
      body,
      remoteAddress: '127.0.0.1',
    })
  return { hub, dispatchRequest, req }
}

function seedTwoHosts(hub) {
  hub.handleHeartbeat({
    hostId: 'macbook-pro',
    hostName: '我的 MacBook Pro',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      agentVersion: '1.1.0',
      supportsMemberIsolation: true,
      workspaces: ['/Users/cc/secret-work'],
      tasks: [
        {
          id: 'sess-admin-mbp',
          harness: 'dsh',
          title: '主力电脑机密任务',
          status: 'idle',
          cwd: '/Users/cc/secret-work',
          lastOutput: '核心商业机密代码已完成',
          transcript: [
            { role: 'user', text: '整理主力代码' },
            { role: 'assistant', text: '核心商业机密代码已完成' },
          ],
        },
      ],
      approvals: [],
    },
  })

  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      agentVersion: '1.1.0',
      supportsMemberIsolation: true,
      workspaces: ['/Users/cc/mini-admin'],
      memberWorkspaces: {},
      tasks: [
        {
          id: 'sess-admin-mini',
          harness: 'dsh',
          title: '管理员在 mini 的对话',
          status: 'idle',
          cwd: '/Users/cc/mini-admin',
          lastOutput: '管理员自己的回复',
          transcript: [
            { role: 'user', text: 'mini 维护' },
            { role: 'assistant', text: '管理员自己的回复' },
          ],
        },
      ],
      approvals: [],
    },
  })
}

test('Member sharing: CRUD, persistence, host selection, pairing exchange, and instant revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-member-persist-'))
  try {
    const stateFile = join(dir, 'hub-state.json')
    const { hub, req } = makeHubHarness({ stateFile })
    seedTwoHosts(hub)

    // Create member assigned ONLY to mac-mini with dsh + sandbox_auto
    const createRes = await req('POST', '/api/members', {
      body: {
        name: '老婆',
        allowedHostIds: ['mac-mini'],
        allowedHarnesses: ['dsh'],
        permissionMode: 'sandbox_auto',
      },
    })
    assert.equal(createRes.status, 200)
    assert.equal(createRes.json.ok, true)
    const wife = createRes.json.member
    const pairCode = createRes.json.pairing.code
    assert.ok(wife.id.startsWith('mem_'))
    assert.deepEqual(wife.allowedHostIds, ['mac-mini'])
    assert.deepEqual(wife.allowedHarnesses, ['dsh'])
    assert.equal(wife.permissionMode, 'sandbox_auto')
    assert.ok(wife.accessPassword && wife.accessPassword.length >= 12)
    assert.equal(pairCode.length, 6)

    // Reject creating member with master password collision or empty host list
    const badMaster = await req('POST', '/api/members', {
      body: { name: 'Bad', allowedHostIds: ['mac-mini'], password: ADMIN_TOKEN },
    })
    assert.equal(badMaster.status, 400)
    const badNoHost = await req('POST', '/api/members', {
      body: { name: 'Bad', allowedHostIds: [] },
    })
    assert.equal(badNoHost.status, 400)

    // Wife exchanges one-time pairing code -> gets scoped dev_ token (NEVER master HUB_TOKEN!)
    const exRes = await req('POST', '/api/pairing/exchange', {
      token: '',
      body: { code: pairCode, deviceId: 'wife-iphone-1', deviceName: '老婆 iPhone' },
    })
    assert.equal(exRes.status, 200)
    assert.equal(exRes.json.ok, true)
    assert.equal(exRes.json.role, 'member')
    assert.equal(exRes.json.member.name, '老婆')
    assert.ok(exRes.json.token.startsWith('dev_'))
    assert.notEqual(exRes.json.token, ADMIN_TOKEN)
    const wifeToken = exRes.json.token

    // Wife can also log in via her accessPassword through /api/auth/verify even when admin deviceApproval is enabled
    hub.setDeviceApprovalEnabled(true, { deviceId: 'admin-iphone', name: '管理员 iPhone' })
    const pwVerify = await req('POST', '/api/auth/verify', {
      token: wife.accessPassword,
      body: { deviceId: 'wife-ipad-2', deviceName: '老婆 iPad' },
    })
    assert.equal(pwVerify.status, 200)
    assert.equal(pwVerify.json.ok, true)
    assert.equal(pwVerify.json.role, 'member')
    assert.ok(pwVerify.json.deviceToken.startsWith('dev_'))

    // Persist and restore in a fresh HubCore instance
    await hub.flushPersist()
    const restoredHub = new HubCore({ stateFile })
    await restoredHub.init()
    const restoredWife = restoredHub.getActiveMember(wife.id)
    assert.ok(restoredWife)
    assert.equal(restoredWife.name, '老婆')
    assert.deepEqual(restoredWife.allowedHostIds, ['mac-mini'])
    assert.ok(restoredHub.verifyTrustedDeviceToken(wifeToken))

    // Pause wife -> existing token immediately rejected (401), password login rejected (403 MEMBER_DISABLED)
    const pauseRes = await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, {
      token: hub.trustedDevices.get('admin-iphone').token,
      body: { enabled: false },
    })
    assert.equal(pauseRes.status, 200)
    const blockedState = await req('GET', '/api/state', { token: wifeToken })
    assert.equal(blockedState.status, 401)
    const blockedPw = await req('POST', '/api/auth/verify', { token: wife.accessPassword })
    assert.equal(blockedPw.status, 403)
    assert.equal(blockedPw.json.code, 'MEMBER_DISABLED')

    // Re-enable and rotate password -> old device token revoked, new password works
    const resumeRes = await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, {
      token: hub.trustedDevices.get('admin-iphone').token,
      body: { enabled: true },
    })
    assert.equal(resumeRes.status, 200)
    const rotRes = await req('POST', `/api/members/${encodeURIComponent(wife.id)}/rotate-password`, {
      token: hub.trustedDevices.get('admin-iphone').token,
      body: { revokeDevices: true },
    })
    assert.equal(rotRes.status, 200)
    assert.notEqual(rotRes.json.accessPassword, wife.accessPassword)
    const oldTokAfterRot = await req('GET', '/api/state', { token: wifeToken })
    assert.equal(oldTokAfterRot.status, 401)
    const newPwAfterRot = await req('POST', '/api/auth/verify', { token: rotRes.json.accessPassword })
    assert.equal(newPwAfterRot.status, 200)
    assert.equal(newPwAfterRot.json.role, 'member')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Strict backend isolation: state projection, cross-host/cross-session 403s, mt3 tickets, and push routing', async () => {
  const deliveredPushes = []
  const { hub, req } = makeHubHarness({
    pushFetch: async (url, init) => {
      deliveredPushes.push({ url: String(url), len: init?.body?.length || 0 })
      return { ok: true, status: 201 }
    },
  })
  seedTwoHosts(hub)

  const wifeCreate = await req('POST', '/api/members', {
    body: { name: '老婆', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
  })
  const dadCreate = await req('POST', '/api/members', {
    body: { name: '老爸', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh', 'codex'], permissionMode: 'strict' },
  })
  const wife = wifeCreate.json.member
  const dad = dadCreate.json.member

  const wifeAuth = await req('POST', '/api/auth/verify', { token: wife.accessPassword, body: { deviceId: 'dev-wife' } })
  const dadAuth = await req('POST', '/api/auth/verify', { token: dad.accessPassword, body: { deviceId: 'dev-dad' } })
  const wifeToken = wifeAuth.json.deviceToken
  const dadToken = dadAuth.json.deviceToken

  // Mac mini reports tasks belonging to Admin, Wife, and Dad on the SAME host
  const hb = hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    bridgeState: {
      agentVersion: '1.1.0',
      supportsMemberIsolation: true,
      workspaces: ['/Users/cc/mini-admin'],
      memberWorkspaces: {
        [wife.id]: [{ name: '老婆 的工作区', cwd: '/Users/cc/PocketAgents-Shared/wife' }],
        [dad.id]: [{ name: '老爸 的工作区', cwd: '/Users/cc/PocketAgents-Shared/dad' }],
      },
      tasks: [
        {
          id: 'sess-admin-mini',
          harness: 'dsh',
          title: '管理员对话',
          status: 'running',
          cwd: '/Users/cc/mini-admin',
          transcript: [{ role: 'user', text: 'admin secret' }],
        },
        {
          id: 'sess-wife-1',
          harness: 'dsh',
          ownerMemberId: wife.id,
          title: '老婆的食谱',
          status: 'approval',
          cwd: '/Users/cc/PocketAgents-Shared/wife',
          pendingApproval: {
            code: 'WIFE-APP-1',
            agentId: 'sess-wife-1',
            ownerMemberId: wife.id,
            toolName: 'write_file',
            promptTitle: '写入食谱.md',
          },
          transcript: [{ role: 'user', text: '写一份红烧肉食谱' }],
        },
        {
          id: 'sess-dad-1',
          harness: 'dsh',
          ownerMemberId: dad.id,
          title: '老爸的旅游攻略',
          status: 'running',
          cwd: '/Users/cc/PocketAgents-Shared/dad',
          transcript: [{ role: 'user', text: '计划云南自驾' }],
        },
      ],
      approvals: [
        {
          code: 'WIFE-APP-1',
          agentId: 'sess-wife-1',
          ownerMemberId: wife.id,
          toolName: 'write_file',
          promptTitle: '写入食谱.md',
        },
      ],
    },
  })

  // Heartbeat response sends assignedMembers ONLY for mac-mini (not macbook-pro)
  assert.equal(hb.assignedMembers.length, 2)
  assert.deepEqual(hub.getAssignedMembersForHost('macbook-pro'), [])

  // 1. State projection checks
  const wifeState = await req('GET', '/api/state', { token: wifeToken })
  assert.equal(wifeState.status, 200)
  assert.equal(wifeState.json.role, 'member')
  assert.equal(wifeState.json.enrollment, null)
  assert.equal(wifeState.json.accessControl, null)
  assert.ok(String(wifeState.json.mediaTicket || '').startsWith('mt3.'))
  assert.deepEqual(wifeState.json.hosts.map(h => h.hostId), ['mac-mini'])
  assert.deepEqual(wifeState.json.hosts[0].bridgeState.tasks.map(t => t.id), ['sess-wife-1'])
  assert.deepEqual(wifeState.json.hosts[0].bridgeState.approvals.map(a => a.code), ['WIFE-APP-1'])
  assert.deepEqual(wifeState.json.hosts[0].bridgeState.workspaces, [
    { name: '老婆 的工作区', cwd: '/Users/cc/PocketAgents-Shared/wife' },
  ])

  const dadState = await req('GET', '/api/state', { token: dadToken })
  assert.equal(dadState.status, 200)
  assert.deepEqual(dadState.json.hosts.map(h => h.hostId), ['mac-mini'])
  assert.deepEqual(dadState.json.hosts[0].bridgeState.tasks.map(t => t.id), ['sess-dad-1'])
  assert.equal(dadState.json.hosts[0].bridgeState.approvals.length, 0)

  // Admin state keeps Admin's chat list completely clean of Wife's and Dad's sessions!
  const adminState = await req('GET', '/api/state', { token: ADMIN_TOKEN })
  assert.equal(adminState.status, 200)
  assert.equal(adminState.json.role, 'admin')
  assert.equal(adminState.json.members.length, 2)
  const adminMini = adminState.json.hosts.find(h => h.hostId === 'mac-mini')
  assert.deepEqual(adminMini.bridgeState.tasks.map(t => t.id), ['sess-admin-mini'])
  assert.equal(adminMini.bridgeState.approvals.length, 0)

  // 2. Cross-host, cross-session, disallowed harness, and admin API defenses
  assert.equal(
    (await req('POST', '/api/hosts/macbook-pro/command', { token: wifeToken, body: { type: 'new_session', harness: 'dsh', prompt: 'hi' } })).status,
    403,
  )
  assert.equal(
    (await req('POST', '/api/hosts/mac-mini/command', { token: wifeToken, body: { type: 'prompt', agentId: 'sess-dad-1', text: 'peek' } })).status,
    403,
  )
  assert.equal(
    (await req('POST', '/api/hosts/mac-mini/command', { token: wifeToken, body: { type: 'prompt', agentId: 'sess-admin-mini', text: 'peek' } })).status,
    403,
  )
  assert.equal(
    (await req('POST', '/api/hosts/mac-mini/command', { token: dadToken, body: { type: 'approve', code: 'WIFE-APP-1', agentId: 'sess-wife-1' } })).status,
    403,
  )
  assert.equal(
    (await req('POST', '/api/hosts/mac-mini/command', { token: wifeToken, body: { type: 'new_session', harness: 'claude', prompt: 'not allowed' } })).status,
    403,
  )
  assert.equal(
    (await req('POST', '/api/hosts/mac-mini/command', { token: wifeToken, body: { type: 'upgrade_turbo' } })).status,
    403,
  )
  assert.equal(
    (await req('GET', '/api/hosts/mac-mini/sessions/sess-dad-1/transcript', { token: wifeToken })).status,
    403,
  )
  assert.equal((await req('GET', '/api/members', { token: wifeToken })).status, 403)
  assert.equal((await req('GET', '/api/hosts/enrollment', { token: wifeToken })).status, 403)
  assert.equal((await req('GET', '/api/security/events', { token: wifeToken })).status, 403)
  assert.equal((await req('GET', '/api/voice/config', { token: wifeToken })).status, 403)
  assert.equal((await req('POST', '/api/pairing/create', { token: wifeToken, body: {} })).status, 403)
  assert.equal((await req('POST', '/api/auth/change-token', { token: wifeToken, body: { newToken: 'hijack123' } })).status, 403)

  // Wife CAN send prompt to her OWN session & approve her OWN approval, with server-authoritative ownerMemberId stamped
  const wifePrompt = await req('POST', '/api/hosts/mac-mini/command', {
    token: wifeToken,
    body: { type: 'prompt', agentId: 'sess-wife-1', text: '再加点姜片', ownerMemberId: dad.id },
  })
  assert.equal(wifePrompt.status, 200)
  assert.equal(wifePrompt.json.command.ownerMemberId, wife.id)

  // Dad cannot inspect or cancel Wife's command
  assert.equal((await req('GET', `/api/commands/${encodeURIComponent(wifePrompt.json.command.id)}`, { token: dadToken })).status, 403)
  assert.equal((await req('POST', `/api/commands/${encodeURIComponent(wifePrompt.json.command.id)}/cancel`, { token: dadToken })).status, 403)

  // Wife's mt3 media ticket works ONLY for mac-mini and is REJECTED on macbook-pro
  const wifeMt = wifeState.json.mediaTicket
  assert.equal(hub.verifyMediaTicket(wifeMt, undefined, { hostId: 'mac-mini' }), true)
  assert.equal(hub.verifyMediaTicket(wifeMt, undefined, { hostId: 'macbook-pro' }), false)

  // 3. Push subscription & notification isolation
  const makeSub = ep => {
    const ecdh = createECDH('prime256v1')
    ecdh.generateKeys()
    return {
      subscription: {
        endpoint: ep,
        keys: {
          p256dh: ecdh.getPublicKey().toString('base64url'),
          auth: Buffer.alloc(16, 2).toString('base64url'),
        },
      },
      deviceName: ep,
    }
  }
  assert.equal((await req('POST', '/api/push/subscribe', { token: ADMIN_TOKEN, body: makeSub('https://push.example.com/admin') })).status, 200)
  assert.equal((await req('POST', '/api/push/subscribe', { token: wifeToken, body: makeSub('https://push.example.com/wife') })).status, 200)
  assert.equal((await req('POST', '/api/push/subscribe', { token: dadToken, body: makeSub('https://push.example.com/dad') })).status, 200)

  // Wife cannot delete Admin's push subscription
  assert.equal(
    (await req('POST', '/api/push/unsubscribe', { token: wifeToken, body: { endpoint: 'https://push.example.com/admin' } })).status,
    403,
  )

  // Dad's task concludes -> ONLY Dad's push endpoint is notified (zero leakage to Admin or Wife)
  deliveredPushes.length = 0
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    bridgeState: {
      agentVersion: '1.1.0',
      supportsMemberIsolation: true,
      tasks: [
        {
          id: 'sess-admin-mini',
          harness: 'dsh',
          title: '管理员对话',
          status: 'running',
          cwd: '/Users/cc/mini-admin',
        },
        {
          id: 'sess-wife-1',
          harness: 'dsh',
          ownerMemberId: wife.id,
          title: '老婆的食谱',
          status: 'running',
          cwd: '/Users/cc/PocketAgents-Shared/wife',
        },
        {
          id: 'sess-dad-1',
          harness: 'dsh',
          ownerMemberId: dad.id,
          title: '老爸的旅游攻略',
          status: 'idle',
          turnState: 'conclusion',
          lastConclusionAt: Date.now(),
          lastOutput: '云南 7 天自驾攻略已整理完成',
          cwd: '/Users/cc/PocketAgents-Shared/dad',
        },
      ],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 40))
  assert.ok(deliveredPushes.some(p => p.url === 'https://push.example.com/dad'))
  assert.ok(!deliveredPushes.some(p => p.url === 'https://push.example.com/admin'))
  assert.ok(!deliveredPushes.some(p => p.url === 'https://push.example.com/wife'))
  // Badge counts are isolated per member too
  assert.equal(hub.computeActionableBadgeCount(0, { targetMemberId: dad.id }), 1)
  assert.equal(hub.computeActionableBadgeCount(0, { targetMemberId: '' }), 1)
})

test('Host MemberIsolationManager: physical drawer isolation, provider config sync, and strict FS confinement', async () => {
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-host-member-iso-'))
  try {
    const baseDshHome = join(rootTmp, 'host-dsh')
    const sharedRoot = join(rootTmp, 'shared-workspaces')
    const adminSecretWorkspace = join(rootTmp, 'admin-secret-repo')
    mkdirSync(join(baseDshHome, 'profiles', 'desktop'), { recursive: true })
    mkdirSync(join(baseDshHome, 'sessions', 'proj-admin', 'sess-admin-1'), { recursive: true })
    mkdirSync(adminSecretWorkspace, { recursive: true })

    // Host has provider config + sensitive feishu.env + admin session
    writeFileSync(join(baseDshHome, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: agent-default-model\n  config:\n    provider: deepseek\n    model: deepseek-chat\n')
    writeFileSync(join(baseDshHome, 'feishu.env'), 'FEISHU_APP_SECRET=top-secret-never-copy\n')
    writeFileSync(join(adminSecretWorkspace, 'secrets.txt'), 'ADMIN_PRIVATE_DATA')

    const runnerCalls = []
    const mgr = new MemberIsolationManager({
      baseDshHome,
      sharedWorkspacesRoot: sharedRoot,
      createDshRunner: (opts, spec) => ({
        dshHome: opts.dshHome,
        isRunning: () => false,
        getPendingApprovals: () => [],
        shutdown: () => { runnerCalls.push({ op: 'shutdown', memberId: spec.id }) },
        runTurn: async args => {
          runnerCalls.push({ op: 'runTurn', memberId: spec.id, dshHome: opts.dshHome, cwd: args.cwd, text: args.text })
          return { ok: true, agentId: `sess-${spec.id}-01`, message: 'started' }
        },
        stop: sid => ({ ok: true, agentId: sid }),
      }),
    })

    const syncRes = mgr.syncAssignedMembers([
      { id: 'mem_wife', name: '老婆', slug: 'wife', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
      { id: 'mem_dad', name: '老爸', slug: 'dad', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'strict' },
    ])
    assert.equal(syncRes.changed, true)

    // Verify provider config synced cleanly while feishu.env & admin sessions were NEVER copied
    const wifeDshHome = join(baseDshHome, 'members', 'mem_wife')
    assert.equal(existsSync(join(wifeDshHome, 'profiles', 'desktop', 'cordis.patch.yml')), true)
    assert.equal(existsSync(join(wifeDshHome, 'feishu.env')), false)
    assert.equal(existsSync(join(wifeDshHome, 'sessions', 'proj-admin')), false)

    // Verify isolated workspaces created separately
    const wifeWs = join(sharedRoot, 'wife')
    const dadWs = join(sharedRoot, 'dad')
    assert.equal(existsSync(wifeWs), true)
    assert.equal(existsSync(dadWs), true)
    writeFileSync(join(wifeWs, 'recipe.md'), '# 红烧肉做法')
    writeFileSync(join(dadWs, 'travel.md'), '# 老爸私密攻略')

    // Wife creates a new session -> routed strictly to wife's isolated DshAcpRunner & wife's workspace
    const newRes = await mgr.executeMemberCommand({
      type: 'new_session',
      harness: 'dsh',
      prompt: '帮我写一份菜谱',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
      memberPermissionMode: 'sandbox_auto',
    })
    assert.equal(newRes.ok, true)
    assert.equal(newRes.ownerMemberId, 'mem_wife')
    assert.equal(runnerCalls[0].dshHome, wifeDshHome)
    assert.equal(runnerCalls[0].cwd, wifeWs)

    // Wife can read her own file
    const ownFile = await mgr.executeMemberCommand({
      type: 'read_file',
      path: 'recipe.md',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(ownFile.ok, true)
    assert.match(ownFile.content, /红烧肉做法/)

    // Wife attempting to read Dad's folder or Admin's repo via cwd escape or path traversal is strictly blocked
    const escapeCwd = await mgr.executeMemberCommand({
      type: 'read_file',
      cwd: dadWs,
      path: 'travel.md',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(escapeCwd.ok, false)

    const escapeAdmin = await mgr.executeMemberCommand({
      type: 'read_file',
      cwd: adminSecretWorkspace,
      path: 'secrets.txt',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(escapeAdmin.ok, false)

    const traversalPath = await mgr.executeMemberCommand({
      type: 'read_file',
      path: '../dad/travel.md',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(traversalPath.ok, false)

    // Disabling Wife shuts down her runner cleanly
    mgr.syncAssignedMembers([
      { id: 'mem_wife', name: '老婆', slug: 'wife', enabled: false, allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
      { id: 'mem_dad', name: '老爸', slug: 'dad', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'strict' },
    ])
    assert.ok(runnerCalls.some(c => c.op === 'shutdown' && c.memberId === 'mem_wife'))
    mgr.shutdown()
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }
})

test('Frontend UI wiring contract: member management settings subpage & member mode isolation hooks', () => {
  const settingsSrc = readFileSync(join(process.cwd(), 'hub/web/src/settings/settings-panel.js'), 'utf8')
  const memberCtrlSrc = readFileSync(join(process.cwd(), 'hub/web/src/features/member-management-controller.js'), 'utf8')
  const sheetsSrc = readFileSync(join(process.cwd(), 'hub/web/src/components/Sheets.tsx'), 'utf8')
  const bottomTabsSrc = readFileSync(join(process.cwd(), 'hub/web/src/components/BottomTabs.tsx'), 'utf8')
  const topBarSrc = readFileSync(join(process.cwd(), 'hub/web/src/components/TopBar.tsx'), 'utf8')
  const newTaskSrc = readFileSync(join(process.cwd(), 'hub/web/src/features/new-task-controller.js'), 'utf8')

  assert.match(settingsSrc, /members:\s*'共享与成员管理'/)
  assert.match(settingsSrc, /data-settings-row="members"/)
  assert.match(settingsSrc, /renderMemberHomeHtml/)
  assert.match(memberCtrlSrc, /openMemberEditorSheet/)
  assert.match(memberCtrlSrc, /openMemberInviteSheet/)
  assert.match(memberCtrlSrc, /选择要共享哪台电脑/)
  assert.match(sheetsSrc, /id="memberEditorSheet"/)
  assert.match(sheetsSrc, /id="memberInviteSheet"/)
  assert.match(bottomTabsSrc, /isMemberRole/)
  assert.match(topBarSrc, /isMemberRole/)
  assert.match(newTaskSrc, /allowedHarnesses/)
})

test('End-to-end HubAgent fast-FS tunnel confinement for assigned members', async () => {
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-agent-fs-iso-'))
  try {
    const baseDshHome = join(rootTmp, 'host-dsh')
    const sharedRoot = join(rootTmp, 'shared-root')
    const adminWs = join(rootTmp, 'admin-ws')
    mkdirSync(baseDshHome, { recursive: true })
    mkdirSync(adminWs, { recursive: true })
    writeFileSync(join(adminWs, 'secret.txt'), 'TOP_SECRET_ADMIN_FILE')

    const uploadedMeta = []
    const agent = new HubAgent({
      config: {
        hubUrl: 'http://127.0.0.1:9999',
        hubToken: ADMIN_TOKEN,
        hostId: 'mac-mini',
        hostName: '客厅 Mac mini',
        dshHome: baseDshHome,
        defaultWorkspace: adminWs,
        sharedWorkspacesRoot: sharedRoot,
        enableExternalHarnesses: false,
        enabledHarnesses: ['dsh'],
      },
      bridge: {
        collectState: () => ({ tasks: [], approvals: [], workspaces: [adminWs] }),
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [adminWs] }),
      },
      fetchImpl: async (url, init) => {
        const parsed = init?.body ? JSON.parse(String(init.body)) : {}
        uploadedMeta.push({ url: String(url), meta: parsed.meta || parsed })
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      },
      logger: { info() {}, warn() {}, error() {} },
    })

    // Sync assigned member onto HubAgent
    agent.memberIsolation.syncAssignedMembers([
      { id: 'mem_wife', name: '老婆', slug: 'wife', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
    ])
    const wifeWs = join(sharedRoot, 'wife')
    writeFileSync(join(wifeWs, 'hello.txt'), 'WIFE_OWN_FILE')

    // 1. Member CAN list & read inside her own workspace
    await agent.handleFastFsRequest({
      reqId: 'req-own-list',
      op: 'list',
      cwd: wifeWs,
      path: '',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    const ownList = uploadedMeta.pop().meta
    assert.equal(ownList.status, 200)
    assert.ok(ownList.entries.some(e => e.name === 'hello.txt'))

    await agent.handleFastFsRequest({
      reqId: 'req-own-read',
      op: 'read',
      cwd: wifeWs,
      path: 'hello.txt',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    const ownRead = uploadedMeta.pop().meta
    assert.equal(ownRead.status, 200)
    assert.match(ownRead.content, /WIFE_OWN_FILE/)

    // 2. Member CANNOT list or read Admin's workspace (even via explicit cwd or absolute path)
    await agent.handleFastFsRequest({
      reqId: 'req-esc-cwd',
      op: 'list',
      cwd: adminWs,
      path: '',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    const escCwd = uploadedMeta.pop().meta
    assert.equal(escCwd.status, 403)

    await agent.handleFastFsRequest({
      reqId: 'req-esc-abs',
      op: 'read',
      cwd: wifeWs,
      path: join(adminWs, 'secret.txt'),
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    const escAbs = uploadedMeta.pop().meta
    assert.equal(escAbs.status, 403)

    agent.stop()
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }
})
