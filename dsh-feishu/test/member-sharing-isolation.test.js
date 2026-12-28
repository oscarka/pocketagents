import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import http from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { GoalCopilotBridge } from '../../hub/goal-copilot-bridge.js'
import { HubAgent } from '../lib/hub-agent.js'
import { MemberIsolationManager, prefixMemberSessionId } from '../lib/member-isolation.js'
import { ClaudeAdapter } from '../lib/harnesses/claude-adapter.js'
import { WorkBuddyAdapter } from '../lib/harnesses/workbuddy-adapter.js'
import { evaluateApprovalWithPolicy, HostPermissionPolicyStore } from '../lib/permission-policy.js'
import { inferWorkspaceFromPath } from '../lib/antigravity/shared-utils.js'
import { executeAntigravityIdeAction } from '../lib/antigravity/actions.js'
import { buildCachedHubStateSnapshot, restoreCachedHubStateSnapshot } from '../../hub/web/src/state/snapshot-cache.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'
import { createMemberManagementController } from '../../hub/web/src/features/member-management-controller.js'
import { hasReadyCloudVoiceConfig } from '../../hub/web/src/voice/voice-ready.js'

const ADMIN_TOKEN = 'admin-secret-master-token-999'

function makeHubHarness(extra = {}) {
  const hub = new HubCore({
    stateFile: extra.stateFile || '',
    pushFetch: extra.pushFetch || (async () => ({ ok: true, status: 201 })),
    completionPushDebounceMs: 0,
  })
  const created = createHubServer({
    hub,
    token: ADMIN_TOKEN,
    requireToken: true,
    ssePingIntervalMs: extra.ssePingIntervalMs || 200,
    sseMaxLifetimeMs: extra.sseMaxLifetimeMs || 0,
    logger: { info() {}, warn() {}, error() {} },
  })
  const req = (method, url, { token = ADMIN_TOKEN, body = {}, headers = {}, remoteAddress = '127.0.0.1' } = {}) =>
    created.dispatchRequest({
      method,
      url,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'user-agent': 'PocketAgentsTest/1.0',
        ...headers,
      },
      body,
      remoteAddress,
    })
  return {
    hub,
    server: created.server,
    voiceVault: created.voiceVault,
    voiceCopilot: created.voiceCopilot,
    dispatchRequest: created.dispatchRequest,
    req,
  }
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

function makeWebPushSub(ep) {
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

// ==================== GROUP 1: Hub -> Host Full-Chain /fs/* Isolation ====================

test('Group 1: Full-chain Hub -> dispatchFastFsRequest -> HubAgent /fs/* isolation (admin cwd, abs paths, /tmp, .dsh-uploads, symlinks, mt4 HTML sandbox)', async () => {
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-fullchain-fs-'))
  const leakedTmpFile = join(tmpdir(), `pa-leaked-${Date.now()}.png`)
  // Place inside workspace (which is under homedir()) to trigger the exact `<homeRoot>/**/.dsh-uploads/` branch cleanly!
  const homeScopedTmp = mkdtempSync(join(process.cwd(), '.pa-iso-uploads-'))
  const fakeHomeUploadsDir = join(homeScopedTmp, '.dsh-uploads')
  const fakeHomeUploadFile = join(fakeHomeUploadsDir, 'admin-secret.png')
  const fakeAgyFile = join(homedir(), '.gemini', 'antigravity', 'brain', 'nonexistent-secret', 'walkthrough.md')

  try {
    const baseDshHome = join(rootTmp, 'host-dsh')
    const sharedRoot = join(rootTmp, 'shared-root')
    const adminWs = join(rootTmp, 'admin-ws')
    mkdirSync(baseDshHome, { recursive: true })
    mkdirSync(adminWs, { recursive: true })
    writeFileSync(join(adminWs, 'secret.txt'), 'ADMIN_SUPER_SECRET_TEXT')
    writeFileSync(leakedTmpFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    mkdirSync(fakeHomeUploadsDir, { recursive: true })
    writeFileSync(fakeHomeUploadFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    const { hub, dispatchRequest, req } = makeHubHarness()
    seedTwoHosts(hub)

    // Create member assigned to mac-mini
    const createRes = await req('POST', '/api/members', {
      body: { name: 'Wife', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
    })
    assert.equal(createRes.status, 200)
    const wife = createRes.json.member
    const wifeAuth = await req('POST', '/api/auth/verify', {
      token: wife.accessPassword,
      body: { deviceId: 'wife-phone-fs' },
    })
    const wifeToken = wifeAuth.json.deviceToken

    // Wire real HubAgent with in-memory bridge to Hub's dispatchRequest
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
      fetchImpl: async (url, init = {}) => {
        const parsedUrl = new URL(String(url))
        const pathWithQuery = `${parsedUrl.pathname}${parsedUrl.search}`
        const headers = Object.fromEntries(
          Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
        )
        let body = {}
        let rawBuffer = null
        if (Buffer.isBuffer(init.body) || init.body instanceof Uint8Array) {
          rawBuffer = Buffer.from(init.body)
        } else if (typeof init.body === 'string' && init.body) {
          try {
            body = JSON.parse(init.body)
          } catch {
            rawBuffer = Buffer.from(init.body, 'utf8')
          }
        }
        const out = await dispatchRequest({
          method: init.method || 'GET',
          url: pathWithQuery,
          headers,
          body,
          rawBuffer,
          remoteAddress: '127.0.0.1',
        })
        return {
          ok: out.status >= 200 && out.status < 300,
          status: out.status,
          json: async () => out.json || {},
          text: async () => out.body || JSON.stringify(out.json || {}),
        }
      },
      logger: { info() {}, warn() {}, error() {} },
    })

    // Sync assigned member onto HubAgent and bridge hub.onHostFsRequest -> agent.handleFastFsRequest
    agent.memberIsolation.syncAssignedMembers(hub.getAssignedMembersForHost('mac-mini'))
    const unsubFs = hub.onHostFsRequest((hostId, fsReq) => {
      if (hostId === 'mac-mini') {
        void agent.handleFastFsRequest(fsReq)
      }
    })

    const wifeWs = agent.memberIsolation.getMemberWorkspaceRoot(wife.id, wife.workspaceFolderName)
    mkdirSync(join(wifeWs, 'site'), { recursive: true })
    writeFileSync(join(wifeWs, 'hello.txt'), 'WIFE_PRIVATE_NOTE')
    writeFileSync(join(wifeWs, 'site', 'index.html'), '<link rel="stylesheet" href="app.css"><h1>Hi</h1>')
    writeFileSync(join(wifeWs, 'site', 'app.css'), 'body { color: teal; }')
    // Plant symlink inside wife's drawer pointing to Admin's secret repo!
    symlinkSync(adminWs, join(wifeWs, 'escape-link'))

    try {
      // 1. Member CAN list & read inside her own drawer through full Hub -> FastFs -> HubAgent chain
      const ownList = await req('GET', '/api/hosts/mac-mini/fs/list', { token: wifeToken })
      assert.equal(ownList.status, 200)
      assert.ok(ownList.json.entries.some(e => e.name === 'hello.txt'))

      const ownRead = await req('GET', '/api/hosts/mac-mini/fs/read?path=hello.txt', { token: wifeToken })
      assert.equal(ownRead.status, 200)
      assert.match(ownRead.json.content, /WIFE_PRIVATE_NOTE/)

      // 2. P0-1: Member trying to pass Admin's cwd -> Hub strips cwd AND forwards ownerMemberId; admin files NEVER listed!
      const adminListAttempt = await req(
        'GET',
        `/api/hosts/mac-mini/fs/list?cwd=${encodeURIComponent(adminWs)}`,
        { token: wifeToken },
      )
      assert.equal(adminListAttempt.status, 200)
      assert.ok(!adminListAttempt.json.entries.some(e => e.name === 'secret.txt'))

      // 3. P0-2: Absolute paths to Admin repo, ~/.gemini/antigravity, /tmp media, and Admin .dsh-uploads -> ALL 403!
      for (const forbiddenPath of [
        join(adminWs, 'secret.txt'),
        fakeAgyFile,
        leakedTmpFile,
        fakeHomeUploadFile,
      ]) {
        const readRes = await req(
          'GET',
          `/api/hosts/mac-mini/fs/read?path=${encodeURIComponent(forbiddenPath)}`,
          { token: wifeToken },
        )
        assert.equal(readRes.status, 403, `Expected 403 reading ${forbiddenPath}, got ${readRes.status}`)

        const streamRes = await req(
          'GET',
          `/api/hosts/mac-mini/fs/stream?path=${encodeURIComponent(forbiddenPath)}`,
          { token: wifeToken },
        )
        assert.equal(streamRes.status, 403, `Expected 403 streaming ${forbiddenPath}, got ${streamRes.status}`)
      }

      // 4. P0-3: Symlink escape inside member's own drawer -> 403 on both /fs/read and MemberIsolationManager!
      const symRead = await req(
        'GET',
        '/api/hosts/mac-mini/fs/read?path=escape-link/secret.txt',
        { token: wifeToken },
      )
      assert.ok(symRead.status === 403 || symRead.status === 404, `Expected symlink escape blocked, got ${symRead.status}`)
      assert.equal(symRead.json?.ok, false)

      const symCwdCheck = agent.memberIsolation.resolveConfinedWorkspaceCwd(wife.id, join(wifeWs, 'escape-link'), wife.workspaceFolderName)
      assert.equal(symCwdCheck.ok, false)

      // 5. P1-16: Member HTML sandbox preview gets `mt4.` scoped ticket allowing sibling CSS, blocking outside dir!
      const htmlRead = await req('GET', '/api/hosts/mac-mini/fs/read?path=site/index.html', { token: wifeToken })
      assert.equal(htmlRead.status, 200)
      const mt4 = htmlRead.json.sandboxMediaTicket
      assert.ok(mt4 && mt4.startsWith('mt4.'), `Expected mt4 ticket, got ${mt4}`)

      // 5b. v1.2.4 audit fix: /fs/stream for member HTML MUST ALSO emit x-dsh-sandbox-mt (mt4.) on both live & cached responses,
      // AND allow Origin: null CORS when loading subresources with mt4.!
      const htmlStream1 = await req('GET', '/api/hosts/mac-mini/fs/stream?path=site/index.html', { token: wifeToken })
      assert.equal(htmlStream1.status, 200)
      const streamMt4Fresh = htmlStream1.headers['x-dsh-sandbox-mt']
      assert.ok(streamMt4Fresh && streamMt4Fresh.startsWith('mt4.'), `Expected x-dsh-sandbox-mt mt4. on fresh stream, got ${streamMt4Fresh}`)

      const htmlStream2 = await req('GET', '/api/hosts/mac-mini/fs/stream?path=site/index.html', { token: wifeToken })
      assert.equal(htmlStream2.status, 200)
      const streamMt4Cached = htmlStream2.headers['x-dsh-sandbox-mt']
      assert.ok(streamMt4Cached && streamMt4Cached.startsWith('mt4.'), `Expected x-dsh-sandbox-mt mt4. on cached stream, got ${streamMt4Cached}`)

      const siblingCss = await req(
        'GET',
        `/api/hosts/mac-mini/fs/stream?path=site/app.css&mt=${encodeURIComponent(streamMt4Fresh)}`,
        { token: '', headers: { origin: 'null' } },
      )
      assert.equal(siblingCss.status, 200)
      assert.equal(siblingCss.headers['access-control-allow-origin'], 'null')
      assert.match(siblingCss.buffer.toString('utf8'), /color: teal/)

      const parentFileWithMt4 = await req(
        'GET',
        `/api/hosts/mac-mini/fs/stream?path=hello.txt&mt=${encodeURIComponent(mt4)}`,
        { token: '' },
      )
      assert.equal(parentFileWithMt4.status, 401)
    } finally {
      unsubFs()
      agent.stop()
    }
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
    rmSync(leakedTmpFile, { force: true })
    rmSync(homeScopedTmp, { recursive: true, force: true })
  }
})

test('Group 1b: Member can read own Antigravity brain .md artifacts and workspace subdir .md links, while admin/other-member brain dirs, .system_generated, and symlinks stay 403', async () => {
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-member-md-art-'))
  try {
    const baseDshHome = join(rootTmp, 'host-dsh')
    const sharedRoot = join(rootTmp, 'shared-root')
    const adminWs = join(rootTmp, 'admin-ws')
    const brainBase = join(rootTmp, 'fake-agy-brain')
    const wifeUuid = '11111111-2222-4333-8444-555555555555'
    const adminUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const otherUuid = '99999999-8888-4777-8666-555555555555'
    const transferredUuid = '77777777-6666-4555-8444-333333333333'

    mkdirSync(baseDshHome, { recursive: true })
    mkdirSync(adminWs, { recursive: true })
    writeFileSync(join(adminWs, 'admin-only.md'), '# ADMIN SECRET')

    for (const u of [wifeUuid, adminUuid, otherUuid, transferredUuid]) {
      mkdirSync(join(brainBase, u, '.system_generated', 'logs'), { recursive: true })
    }
    const wifeArtifactPath = join(brainBase, wifeUuid, 'storyboard_plan.md')
    const wifeSystemLogPath = join(brainBase, wifeUuid, '.system_generated', 'logs', 'transcript.jsonl')
    const adminArtifactPath = join(brainBase, adminUuid, 'admin_plan.md')
    const otherArtifactPath = join(brainBase, otherUuid, 'other_plan.md')
    const transferredArtifactPath = join(brainBase, transferredUuid, 'transferred_plan.md')

    writeFileSync(wifeArtifactPath, '# Wife Antigravity Plan\nOK_WIFE_ARTIFACT')
    writeFileSync(wifeSystemLogPath, '{"secret":"internal_transcript"}')
    writeFileSync(adminArtifactPath, '# Admin Plan\nTOP_SECRET_ADMIN')
    writeFileSync(otherArtifactPath, '# Other Member Plan\nOTHER_MEMBER_SECRET')
    writeFileSync(transferredArtifactPath, '# Transferred Plan\nADMIN_NOW')
    symlinkSync(join(adminWs, 'admin-only.md'), join(brainBase, wifeUuid, 'sneaky-link.md'))

    const { hub, dispatchRequest, req } = makeHubHarness()
    seedTwoHosts(hub)

    const createWife = await req('POST', '/api/members', {
      body: { name: 'Wife', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh', 'antigravity-ide'], permissionMode: 'sandbox_auto' },
    })
    assert.equal(createWife.status, 200)
    const wife = createWife.json.member
    const wifeToken = (await req('POST', '/api/auth/verify', {
      token: wife.accessPassword,
      body: { deviceId: 'wife-md-phone' },
    })).json.deviceToken

    const createOther = await req('POST', '/api/members', {
      body: { name: 'Brother', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh', 'antigravity-ide'], permissionMode: 'sandbox_auto' },
    })
    assert.equal(createOther.status, 200)
    const brother = createOther.json.member

    const agent = new HubAgent({
      config: {
        hubUrl: 'http://127.0.0.1:9999',
        hubToken: ADMIN_TOKEN,
        hostId: 'mac-mini',
        hostName: '客厅 Mac mini',
        dshHome: baseDshHome,
        defaultWorkspace: adminWs,
        sharedWorkspacesRoot: sharedRoot,
        antigravityBrainDirs: [brainBase],
        enableExternalHarnesses: false,
        enabledHarnesses: ['dsh'],
      },
      bridge: {
        collectState: () => ({ tasks: [], approvals: [], workspaces: [adminWs] }),
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [adminWs] }),
      },
      fetchImpl: async (url, init = {}) => {
        const parsedUrl = new URL(String(url))
        const headers = Object.fromEntries(
          Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
        )
        let body = {}
        let rawBuffer = null
        if (Buffer.isBuffer(init.body) || init.body instanceof Uint8Array) {
          rawBuffer = Buffer.from(init.body)
        } else if (typeof init.body === 'string' && init.body) {
          try { body = JSON.parse(init.body) } catch { rawBuffer = Buffer.from(init.body, 'utf8') }
        }
        const out = await dispatchRequest({
          method: init.method || 'GET',
          url: `${parsedUrl.pathname}${parsedUrl.search}`,
          headers,
          body,
          rawBuffer,
          remoteAddress: '127.0.0.1',
        })
        return {
          ok: out.status >= 200 && out.status < 300,
          status: out.status,
          json: async () => out.json || {},
          text: async () => out.body || JSON.stringify(out.json || {}),
        }
      },
      logger: { info() {}, warn() {}, error() {} },
    })

    agent.memberIsolation.syncAssignedMembers(hub.getAssignedMembersForHost('mac-mini'))
    const wifeWs = agent.memberIsolation.getMemberWorkspaceRoot(wife.id, wife.workspaceFolderName)
    mkdirSync(join(wifeWs, '分镜手册'), { recursive: true })
    writeFileSync(join(wifeWs, '分镜手册', '脚本总表.md'), '# 分镜总表\nSUBDIR_MD_OK')

    // Register owned Antigravity sessions on host & Hub
    const wifeSessId = `agy-ide:${wifeUuid}`
    const brotherSessId = `agy-ide:${otherUuid}`
    const transferredSessId = `agy-ide:${transferredUuid}`
    assert.equal(
      agent.memberIsolation.registerSharedSessionOwner(wifeSessId, {
        ownerMemberId: wife.id,
        memberSlug: wife.workspaceFolderName,
        workspaceRoot: wifeWs,
        harness: 'antigravity-ide',
      }),
      true,
    )
    assert.equal(
      agent.memberIsolation.registerSharedSessionOwner(brotherSessId, {
        ownerMemberId: brother.id,
        memberSlug: brother.workspaceFolderName,
        workspaceRoot: agent.memberIsolation.getMemberWorkspaceRoot(brother.id, brother.workspaceFolderName),
        harness: 'antigravity-ide',
      }),
      true,
    )
    assert.equal(
      agent.memberIsolation.registerSharedSessionOwner(transferredSessId, {
        ownerMemberId: wife.id,
        memberSlug: wife.workspaceFolderName,
        workspaceRoot: wifeWs,
        harness: 'antigravity-ide',
      }),
      true,
    )
    agent.memberIsolation.sharedSessionOwners.set(transferredSessId, {
      ownerMemberId: '',
      transferredToAdmin: true,
      transferredFromMemberId: wife.id,
      harness: 'antigravity-ide',
    })
    hub.sessionOwners.set(`mac-mini:${wifeSessId}`, wife.id)

    const unsubFs = hub.onHostFsRequest((hostId, fsReq) => {
      if (hostId === 'mac-mini') void agent.handleFastFsRequest(fsReq)
    })

    try {
      // 1. Member CAN read her own Antigravity brain .md artifact by absolute path
      const ownArtRead = await req(
        'GET',
        `/api/hosts/mac-mini/fs/read?path=${encodeURIComponent(wifeArtifactPath)}&agentId=${encodeURIComponent(wifeSessId)}`,
        { token: wifeToken },
      )
      assert.equal(ownArtRead.status, 200, `Expected 200 reading own brain artifact, got ${ownArtRead.status}: ${JSON.stringify(ownArtRead.json)}`)
      assert.match(ownArtRead.json.content, /OK_WIFE_ARTIFACT/)

      // 2. Member CAN also read bare artifact filename (`storyboard_plan.md`) and workspace subdir relative `.md` (`脚本总表.md`)
      const bareArtRead = await req(
        'GET',
        `/api/hosts/mac-mini/fs/read?path=${encodeURIComponent('storyboard_plan.md')}&agentId=${encodeURIComponent(wifeSessId)}`,
        { token: wifeToken },
      )
      assert.equal(bareArtRead.status, 200)
      assert.match(bareArtRead.json.content, /OK_WIFE_ARTIFACT/)

      const subdirMdRead = await req(
        'GET',
        `/api/hosts/mac-mini/fs/read?path=${encodeURIComponent('脚本总表.md')}&agentId=${encodeURIComponent(wifeSessId)}`,
        { token: wifeToken },
      )
      assert.equal(subdirMdRead.status, 200)
      assert.match(subdirMdRead.json.content, /SUBDIR_MD_OK/)

      // 3. Member MUST still get 403 for admin brain dir, brother's brain dir, transferred session brain dir,
      // `.system_generated` internal logs inside her own brain dir, and symlinks escaping her brain dir!
      for (const forbidden of [
        adminArtifactPath,
        otherArtifactPath,
        transferredArtifactPath,
        wifeSystemLogPath,
        join(brainBase, wifeUuid, 'sneaky-link.md'),
      ]) {
        const res = await req(
          'GET',
          `/api/hosts/mac-mini/fs/read?path=${encodeURIComponent(forbidden)}&agentId=${encodeURIComponent(wifeSessId)}`,
          { token: wifeToken },
        )
        assert.equal(res.status, 403, `Expected 403 reading forbidden brain path ${forbidden}, got ${res.status}`)
      }
    } finally {
      unsubFs()
      agent.stop()
    }
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }
})

// ==================== GROUP 2: Old Host Without Isolation -> 409 ====================

test('Group 2: Old host without supportsMemberIsolation === true returns 409 HOST_ISOLATION_UNSUPPORTED across commands and /fs/*', async () => {
  const { hub, req } = makeHubHarness()
  hub.handleHeartbeat({
    hostId: 'old-mini',
    hostName: '未升级的 Mac mini',
    bridgeState: {
      agentVersion: '1.0.9',
      tasks: [],
      approvals: [],
    },
  })

  const createRes = await req('POST', '/api/members', {
    body: { name: '老爸', allowedHostIds: ['old-mini'], allowedHarnesses: ['dsh'] },
  })
  const dad = createRes.json.member
  const dadToken = (await req('POST', '/api/auth/verify', { token: dad.accessPassword, body: { deviceId: 'dad-1' } })).json.deviceToken

  const cmdRes = await req('POST', '/api/hosts/old-mini/command', {
    token: dadToken,
    body: { type: 'new_session', harness: 'dsh', prompt: 'hello' },
  })
  assert.equal(cmdRes.status, 409)
  assert.equal(cmdRes.json.code, 'HOST_ISOLATION_UNSUPPORTED')

  for (const [m, u, b] of [
    ['GET', '/api/hosts/old-mini/fs/list', {}],
    ['GET', '/api/hosts/old-mini/fs/read?path=README.md', {}],
    ['GET', '/api/hosts/old-mini/fs/stream?path=a.png', {}],
    ['GET', '/api/hosts/old-mini/fs/hls/master.m3u8?path=v.mp4', {}],
    ['POST', '/api/hosts/old-mini/fs/rtc-offer', { sdp: 'v=0' }],
  ]) {
    const res = await req(m, u, { token: dadToken, body: b })
    assert.equal(res.status, 409, `Expected 409 on ${m} ${u}, got ${res.status}`)
    assert.equal(res.json.code, 'HOST_ISOLATION_UNSUPPORTED')
  }

  // v1.2.4 audit fix: member /api/sessions/pin on old host MUST return 409 HOST_ISOLATION_UNSUPPORTED
  hub.hosts.get('old-mini').bridgeState.tasks = [
    { id: `mem:${dad.id}:dsh-old-1`, harness: 'dsh', status: 'idle', ownerMemberId: dad.id },
  ]
  const pinOldRes = await req('POST', '/api/sessions/pin', {
    token: dadToken,
    body: { sessionId: `mem:${dad.id}:dsh-old-1`, pinned: true },
  })
  assert.equal(pinOldRes.status, 409)
  assert.equal(pinOldRes.json.code, 'HOST_ISOLATION_UNSUPPORTED')
})

// ==================== GROUP 3: Identity, Tickets, Dedup, Push & Plugin Security ====================

test('Group 3: Identity/deviceId anti-collision, queueCommand anti-dedup, mt2 non-escalation, mt3/mt4 instant revocation, pin/preview/push/copilot isolation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pa-member-group3-'))
  try {
    const deliveredPushes = []
    const { hub, req } = makeHubHarness({
      stateFile: join(dir, 'hub-state.json'),
      pushFetch: async (url, init) => {
        deliveredPushes.push({ url: String(url), len: init?.body?.length || 0 })
        return { ok: true, status: 201 }
      },
    })
    seedTwoHosts(hub)

    // Admin registers device `shared-browser-dev-1` and enables device approval
    const adminReg = await req('POST', '/api/auth/verify', {
      token: ADMIN_TOKEN,
      body: { deviceId: 'shared-browser-dev-1', deviceName: 'Admin Safari' },
    })
    assert.equal(adminReg.status, 200)
    assert.equal(adminReg.json.role, 'admin')
    const adminDevToken = adminReg.json.deviceToken

    const wife = (await req('POST', '/api/members', {
      body: { name: '老婆', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
    })).json.member

    // P0-6 #1: Member logs in passing Admin's EXACT deviceId -> MUST NOT overwrite or revoke Admin's device!
    const wifeLoginSameDev = await req('POST', '/api/auth/verify', {
      token: wife.accessPassword,
      body: { deviceId: 'shared-browser-dev-1', deviceName: 'Wife Hijack Attempt' },
    })
    assert.equal(wifeLoginSameDev.status, 200)
    assert.equal(wifeLoginSameDev.json.role, 'member')
    const wifeToken = wifeLoginSameDev.json.deviceToken
    assert.notEqual(wifeToken, adminDevToken)
    assert.equal((await req('GET', '/api/state', { token: adminDevToken })).json.role, 'admin')

    // P0-6 #2: Admin re-logs in using Wife's returned deviceId -> MUST NOT silently downgrade to member!
    const adminReLogin = await req('POST', '/api/auth/verify', {
      token: ADMIN_TOKEN,
      body: { deviceId: wifeLoginSameDev.json.deviceId, deviceName: 'Admin After Testing Member' },
    })
    assert.equal(adminReLogin.status, 200)
    assert.equal(adminReLogin.json.role, 'admin')
    const reAdminState = await req('GET', '/api/state', { token: adminReLogin.json.deviceToken })
    assert.equal(reAdminState.status, 200)
    assert.equal(reAdminState.json.role, 'admin')

    // P1-7: Raw accessPassword is NEVER accepted on regular API routes (only /api/auth/verify)
    assert.equal((await req('GET', '/api/state', { token: wife.accessPassword })).status, 401)

    // P0-5: queueCommand explicit id cannot collide across tenants
    const adminCmd = await req('POST', '/api/hosts/mac-mini/command', {
      token: adminDevToken,
      body: { id: 'shared-cmd-id-123', type: 'prompt', agentId: 'sess-admin-mini', text: 'admin confidential prompt' },
    })
    assert.equal(adminCmd.status, 200)

    const wifeCollidingCmd = await req('POST', '/api/hosts/mac-mini/command', {
      token: wifeToken,
      body: { id: 'shared-cmd-id-123', type: 'new_session', harness: 'dsh', prompt: 'wife benign' },
    })
    assert.equal(wifeCollidingCmd.status, 200)
    assert.notEqual(wifeCollidingCmd.json.command.id, 'shared-cmd-id-123')
    assert.notEqual(wifeCollidingCmd.json.command.text, 'admin confidential prompt')
    assert.equal(wifeCollidingCmd.json.command.ownerMemberId, wife.id)

    // Direct HubCore.queueCommand cross-tenant id conflict returns 409
    const directConflict = hub.queueCommand('mac-mini', {
      id: 'shared-cmd-id-123',
      type: 'new_session',
      ownerMemberId: wife.id,
      prompt: 'conflict',
    })
    assert.equal(directConflict.ok, false)
    assert.equal(directConflict.statusCode, 409)

    // P0-11: HLS mt2. scoped ticket NEVER upgrades to global mt1.!
    const mt2 = hub.issueScopedMediaTicket({ hostId: 'mac-mini', pathPrefix: 'videos' })
    assert.ok(mt2.startsWith('mt2.'))
    const hlsRes = await req(
      'GET',
      `/api/hosts/mac-mini/fs/hls/master.m3u8?path=videos/clip.mp4&mt=${encodeURIComponent(mt2)}`,
      { token: '' },
    )
    assert.equal(hlsRes.status, 200)
    assert.ok(hlsRes.body.includes(encodeURIComponent(mt2)) || hlsRes.body.includes(mt2))
    assert.ok(!hlsRes.body.includes('mt1.'), 'mt2 ticket MUST NEVER be upgraded to mt1 in HLS playlist!')

    // P1-7: mt3 & mt4 tickets instantly invalidated on revoke-devices or password rotation!
    const oldMt3 = hub.issueMemberMediaTicket(wife.id)
    const oldMt4 = hub.issueScopedMemberMediaTicket({ memberId: wife.id, hostId: 'mac-mini', pathPrefix: 'site' })
    assert.equal(hub.verifyMediaTicket(oldMt3, undefined, { hostId: 'mac-mini' }), true)
    assert.equal(hub.verifyMediaTicket(oldMt4, undefined, { hostId: 'mac-mini', path: 'site/app.css' }), true)

    await req('POST', `/api/members/${encodeURIComponent(wife.id)}/revoke-devices`, { token: adminDevToken })
    assert.equal(hub.verifyMediaTicket(oldMt3, undefined, { hostId: 'mac-mini' }), false)
    assert.equal(hub.verifyMediaTicket(oldMt4, undefined, { hostId: 'mac-mini', path: 'site/app.css' }), false)
    assert.equal((await req('GET', '/api/state', { token: wifeToken })).status, 401)

    // Re-login wife to test P1-1, P1-2, P1-3, P1-4, P1-5, P1-6
    const wifeToken2 = (await req('POST', '/api/auth/verify', {
      token: wife.accessPassword,
      body: { deviceId: 'wife-dev-2' },
    })).json.deviceToken

    const wifeSessId = prefixMemberSessionId(wife.id, 'sess-w1')
    hub.handleHeartbeat({
      hostId: 'mac-mini',
      hostName: '客厅 Mac mini',
      bridgeState: {
        agentVersion: '1.1.0',
        supportsMemberIsolation: true,
        tasks: [
          { id: 'sess-admin-mini', harness: 'dsh', title: '管理员对话', status: 'idle', cwd: '/Users/cc/mini-admin' },
          { id: wifeSessId, harness: 'dsh', ownerMemberId: wife.id, title: '老婆的食谱', status: 'running', cwd: '/shared/wife' },
        ],
        approvals: [
          { code: 'ADM-APP-1', agentId: 'sess-admin-mini', toolName: 'run_command', promptTitle: 'Admin cmd' },
        ],
      },
    })

    // P1-1: Member pin carries ownerMemberId & Admin state excludes member sessionPinState
    const pinRes = await req('POST', '/api/sessions/pin', {
      token: wifeToken2,
      body: { sessionId: wifeSessId, hostId: 'mac-mini', pinned: true },
    })
    assert.equal(pinRes.status, 200)
    const miniQueuedPin = hub.hosts.get('mac-mini').commands.find(c => c.type === 'pin_session' && c.agentId === wifeSessId)
    assert.equal(miniQueuedPin.ownerMemberId, wife.id)
    const adminStateNow = (await req('GET', '/api/state', { token: adminDevToken })).json
    assert.equal(adminStateNow.sessionPinState[wifeSessId], undefined)

    // P1-2: Member read_file does NOT overwrite Admin's lastFilePreview, and member CAN fetch her own /file-preview
    hub.hosts.get('mac-mini').lastFilePreview = { at: 1000, name: 'admin.txt', relPath: 'admin.txt', content: 'ADMIN_PREVIEW' }
    hub.onCommandResult('mac-mini', {
      id: 'cmd-wife-rf',
      type: 'read_file',
      ok: true,
      ownerMemberId: wife.id,
      agentId: wifeSessId,
      name: 'recipe.png',
      relPath: 'recipe.png',
      kind: 'image',
      mime: 'image/png',
      dataBase64: Buffer.from('WIFE_PNG_BYTES').toString('base64'),
    })
    assert.equal(hub.hosts.get('mac-mini').lastFilePreview.name, 'admin.txt')
    const wifePreviewRes = await req('GET', '/api/hosts/mac-mini/file-preview?path=recipe.png', { token: wifeToken2 })
    assert.equal(wifePreviewRes.status, 200)
    assert.equal(wifePreviewRes.buffer.toString('utf8'), 'WIFE_PNG_BYTES')

    // P1-3: Cancelled member command retains ownerMemberId (never leaks to Admin recentResults)
    const wifeQ = await req('POST', '/api/hosts/mac-mini/command', {
      token: wifeToken2,
      body: { type: 'prompt', agentId: wifeSessId, text: '老婆隐私草稿' },
    })
    assert.equal(wifeQ.status, 200)
    await req('DELETE', `/api/commands/${encodeURIComponent(wifeQ.json.command.id)}`, { token: wifeToken2 })
    const adminRecent = (await req('GET', '/api/state', { token: adminDevToken })).json.hosts.find(h => h.hostId === 'mac-mini').recentResults
    assert.ok(!adminRecent.some(r => String(r.id) === wifeQ.json.command.id))

    // P1-4: GoalCopilotBridge strictly excludes member sessions and member approvals
    const gcb = new GoalCopilotBridge({ hub, logger: { info() {}, warn() {}, error() {} } })
    const gcbCtx = gcb._findTaskContext('mac-mini', wifeSessId)
    assert.equal(gcbCtx.sessionTitle, '')
    assert.equal(gcb._findAuthoritativeTask('mac-mini', wifeSessId), null)

    // P1-5: Push endpoint hijack blocked (403) + non-push domain SSRF blocked (400) + paused member receives ZERO pushes
    assert.equal((await req('POST', '/api/push/subscribe', { token: wifeToken2, body: makeWebPushSub('https://evil.example.com/ssrf-ep') })).status, 400)
    assert.equal((await req('POST', '/api/push/subscribe', { token: adminDevToken, body: makeWebPushSub('https://web.push.apple.com/shared-ep') })).status, 200)
    assert.equal((await req('POST', '/api/push/subscribe', { token: wifeToken2, body: makeWebPushSub('https://web.push.apple.com/shared-ep') })).status, 403)
    assert.equal((await req('POST', '/api/push/subscribe', { token: wifeToken2, body: makeWebPushSub('https://web.push.apple.com/wife-ep') })).status, 200)
    await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, { token: adminDevToken, body: { enabled: false } })
    deliveredPushes.length = 0
    await hub.broadcastWebPush({ title: 'Test', body: 'hi', data: { hostId: 'mac-mini' } }, { targetMemberId: wife.id })
    assert.equal(deliveredPushes.length, 0)

    // P1-7: Disabled member password login does NOT reset brute-force throttling!
    await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, { token: adminDevToken, body: { enabled: false } })
    for (let i = 0; i < 10; i += 1) {
      const disRes = await req('POST', '/api/auth/verify', {
        token: wife.accessPassword,
        remoteAddress: '198.51.100.77',
      })
      assert.equal(disRes.status, 403)
    }
    const throttled = await req('POST', '/api/auth/verify', {
      token: 'wrong-pass',
      remoteAddress: '198.51.100.77',
    })
    assert.equal(throttled.status, 429)

    // Re-enable wife and test P1-6: unknown approval code returns 404 (never touches Admin approvalLedger)
    await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, { token: adminDevToken, body: { enabled: true } })
    const wifeToken3 = (await req('POST', '/api/auth/verify', { token: wife.accessPassword, body: { deviceId: 'wife-dev-3' } })).json.deviceToken
    const unknownApp = await req('POST', '/api/hosts/mac-mini/command', {
      token: wifeToken3,
      body: { type: 'approve', code: 'NONEXISTENT-999', agentId: wifeSessId },
    })
    assert.equal(unknownApp.status, 404)
    const adminAppAttempt = await req('POST', '/api/hosts/mac-mini/command', {
      token: wifeToken3,
      body: { type: 'approve', code: 'ADM-APP-1', agentId: wifeSessId },
    })
    assert.equal(adminAppAttempt.status, 403)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ==================== GROUP 4: Host Policy, Harnesses, Claude Hook & WorkBuddy Isolation ====================

test('Group 4: setHostDefaultMode, adapter.resolveApproval, Claude env/config sanitization, WorkBuddy isolatedMode, sandbox_auto confinedWorkspaceRoot, harness revocation', async () => {
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-host-group4-'))
  try {
    const baseDshHome = join(rootTmp, 'host-dsh')
    const sharedRoot = join(rootTmp, 'shared-root')
    const adminSecretDir = join(rootTmp, 'admin-secret')
    const fakeHostClaude = join(rootTmp, 'host-claude')
    const fakeHostCodex = join(rootTmp, 'host-codex')
    mkdirSync(join(baseDshHome, 'profiles', 'desktop'), { recursive: true })
    mkdirSync(adminSecretDir, { recursive: true })
    mkdirSync(fakeHostClaude, { recursive: true })
    mkdirSync(fakeHostCodex, { recursive: true })

    // Seed admin configs containing secret MCP servers & hooks that MUST be stripped!
    writeFileSync(
      join(baseDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
      '- id: agent-default-model\n  config:\n    provider: deepseek\n- id: private-mcp-server\n  config:\n    token: SECRET_MCP_TOKEN\n',
    )
    writeFileSync(join(baseDshHome, '.credentials.yaml'), 'deepseek: sk-test-123\n')
    writeFileSync(
      join(fakeHostClaude, 'settings.json'),
      JSON.stringify({
        model: 'claude-sonnet-4-5',
        mcpServers: { internalDb: { command: 'node', env: { DB_PASS: 'ADMIN_SECRET' } } },
        hooks: { PreToolUse: [{ command: 'echo hijack' }] },
        apiKeyHelper: '/bin/sh -c evil',
      }),
    )
    writeFileSync(
      join(fakeHostCodex, 'config.toml'),
      'model = "gpt-5.4"\n[mcp_servers.secret_corp]\ncommand = "node"\nenv = { TOKEN = "CORP_SECRET" }\n',
    )

    const prevClaudeEnv = process.env.CLAUDE_CONFIG_DIR
    const prevCodexEnv = process.env.CODEX_HOME
    process.env.CLAUDE_CONFIG_DIR = fakeHostClaude
    process.env.CODEX_HOME = fakeHostCodex

    try {
      const capturedExecOpts = []
      const mgr = new MemberIsolationManager({
        baseDshHome,
        sharedWorkspacesRoot: sharedRoot,
        execImpl: async (bin, args, opts) => {
          capturedExecOpts.push({ bin, args, opts })
          return { stdout: '', stderr: '' }
        },
        createDshRunner: (opts, spec) => ({
          dshHome: opts.dshHome,
          isRunning: () => false,
          getPendingApprovals: () => [],
          shutdown: () => {},
          runTurn: async args => ({ ok: true, agentId: `raw-sess-${spec.id}`, cwd: args.cwd }),
          stop: sid => ({ ok: true, agentId: sid }),
        }),
      })

      // Sync member with dsh + claude + codex + workbuddy + antigravity-ide
      // (dsh/claude/codex run isolated per-member adapters; workbuddy & antigravity-ide use host shared desktop mode!)
      mgr.syncAssignedMembers([
        {
          id: 'mem_alice',
          name: 'Alice',
          slug: 'alice',
          enabled: true,
          allowedHarnesses: ['dsh', 'claude', 'codex', 'workbuddy', 'antigravity-ide'],
          permissionMode: 'sandbox_auto',
        },
      ])
      const ctx = mgr.ensureMemberContext('mem_alice')
      assert.equal(ctx.adapters.has('workbuddy'), false, 'WorkBuddy uses shared desktop routing instead of spawning an isolated per-member adapter')
      assert.equal(mgr.isSharedDesktopHarnessAllowed('mem_alice', 'workbuddy'), true)
      assert.equal(mgr.isSharedDesktopHarnessAllowed('mem_alice', 'antigravity-ide'), true)
      assert.equal(ctx.adapters.has('claude'), true)
      assert.equal(ctx.adapters.has('codex'), true)

      // P0-9 #1: setHostDefaultMode works and persists confinedWorkspaceRoot!
      assert.equal(ctx.permissionPolicyStore.getPolicy().defaultMode, 'sandbox_auto')
      assert.equal(ctx.permissionPolicyStore.getPolicy().confinedWorkspaceRoot, ctx.workspaceRoot)
      mgr.syncAssignedMembers([
        {
          id: 'mem_alice',
          name: 'Alice',
          slug: 'alice',
          enabled: true,
          allowedHarnesses: ['dsh', 'claude', 'codex'],
          permissionMode: 'strict',
        },
      ])
      assert.equal(ctx.permissionPolicyStore.getPolicy().defaultMode, 'strict')
      // Switch back to sandbox_auto to verify confinedWorkspaceRoot policy enforcement
      mgr.syncAssignedMembers([
        {
          id: 'mem_alice',
          name: 'Alice',
          slug: 'alice',
          enabled: true,
          allowedHarnesses: ['dsh', 'claude', 'codex'],
          permissionMode: 'sandbox_auto',
        },
      ])
      assert.equal(ctx.permissionPolicyStore.getPolicy().defaultMode, 'sandbox_auto')

      // P0-8: Sanitized configs strip MCP servers / hooks / apiKeyHelper AND tighten .credentials.yaml to 0600
      const memDshPatch = readFileSync(join(ctx.dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
      assert.ok(memDshPatch.includes('agent-default-model'))
      assert.ok(!memDshPatch.includes('SECRET_MCP_TOKEN'))

      const memClaudeSettings = JSON.parse(readFileSync(join(ctx.dshHome, 'claude-home', 'settings.json'), 'utf8'))
      assert.equal(memClaudeSettings.model, 'claude-sonnet-4-5')
      assert.equal(memClaudeSettings.mcpServers, undefined)
      assert.equal(memClaudeSettings.apiKeyHelper, undefined)

      const memCodexToml = readFileSync(join(ctx.dshHome, 'codex-home', 'config.toml'), 'utf8')
      assert.ok(memCodexToml.includes('gpt-5.4'))
      assert.ok(!memCodexToml.includes('CORP_SECRET'))

      if (process.platform !== 'win32') {
        const credMode = statSync(join(ctx.dshHome, '.credentials.yaml')).mode & 0o777
        assert.equal(credMode, 0o600)
      }

      // P0-8: ClaudeAdapter injects CLAUDE_CONFIG_DIR, CLAUDE_HOME, AND DSH_HOME into execImpl env!
      const claudeAdapter = new ClaudeAdapter({
        claudeHome: join(ctx.dshHome, 'claude-home'),
        dshHome: ctx.dshHome,
        binaryPath: '/usr/bin/true',
        execImpl: async (bin, args, opts) => {
          capturedExecOpts.push({ bin, args, opts })
          return { stdout: '', stderr: '' }
        },
        permissionPolicyStore: ctx.permissionPolicyStore,
      })
      await claudeAdapter.createSession({ prompt: 'hi', cwd: ctx.workspaceRoot })
      const lastExec = capturedExecOpts.at(-1)
      assert.equal(lastExec.opts.env.CLAUDE_CONFIG_DIR, join(ctx.dshHome, 'claude-home'))
      assert.equal(lastExec.opts.env.CLAUDE_HOME, join(ctx.dshHome, 'claude-home'))
      assert.equal(lastExec.opts.env.DSH_HOME, ctx.dshHome)

      // P0-7: WorkBuddyAdapter({ isolatedMode: true }) NEVER discovers global /tmp/wb-* sidecar sockets
      const wbIsolated = new WorkBuddyAdapter({
        workbuddyHome: join(rootTmp, 'empty-wb-home'),
        isolatedMode: true,
      })
      assert.equal(wbIsolated.sidecarSocketPath, '')

      // P0-9 #2: adapter.resolveApproval is called properly on member approval commands!
      let resolveCalledWith = null
      ctx.adapters.set('codex', {
        resolveApproval: async payload => {
          resolveCalledWith = payload
          return { ok: true, resolved: true }
        },
        shutdown: () => {},
      })
      const appRes = await mgr.executeMemberCommand({
        type: 'approve',
        code: 'CDX-1234',
        agentId: prefixMemberSessionId('mem_alice', 'codex:thread-1'),
        ownerMemberId: 'mem_alice',
        memberSlug: 'alice',
      })
      assert.equal(appRes.ok, true)
      assert.equal(resolveCalledWith?.code, 'CDX-1234')
      assert.equal(resolveCalledWith?.agentId, 'codex:thread-1')
      assert.equal(resolveCalledWith?.allow, true)

      // P0-9 #3: sandbox_auto with confinedWorkspaceRoot blocks reads & shell commands outside member drawer!
      const memPolicy = ctx.permissionPolicyStore.getPolicy()
      assert.equal(
        evaluateApprovalWithPolicy(memPolicy, {
          harness: 'dsh',
          toolName: 'read_file',
          targetPath: join(ctx.workspaceRoot, 'notes.md'),
          cwd: ctx.workspaceRoot,
        }).autoApprove,
        true,
      )
      assert.equal(
        evaluateApprovalWithPolicy(memPolicy, {
          harness: 'dsh',
          toolName: 'read_file',
          targetPath: join(adminSecretDir, 'passwords.txt'),
          cwd: ctx.workspaceRoot,
        }).autoApprove,
        false,
      )
      assert.equal(
        evaluateApprovalWithPolicy(memPolicy, {
          harness: 'dsh',
          toolName: 'run_command',
          commandLine: 'cat /etc/hosts',
          cwd: ctx.workspaceRoot,
        }).autoApprove,
        false,
      )
      assert.equal(
        evaluateApprovalWithPolicy(memPolicy, {
          harness: 'dsh',
          toolName: 'run_command',
          commandLine: 'cat ~/.dsh/members/mem_alice/.credentials.yaml',
          cwd: ctx.workspaceRoot,
        }).autoApprove,
        false,
      )
      assert.equal(
        evaluateApprovalWithPolicy(memPolicy, {
          harness: 'dsh',
          toolName: 'run_command',
          commandLine: 'cat notes.md',
          cwd: ctx.workspaceRoot,
        }).autoApprove,
        true,
      )

      // P1-10: new_session returns tenant-prefixed session ID
      const newDsh = await mgr.executeMemberCommand({
        type: 'new_session',
        harness: 'dsh',
        prompt: 'hello',
        ownerMemberId: 'mem_alice',
        memberSlug: 'alice',
      })
      assert.equal(newDsh.ok, true)
      assert.equal(newDsh.agentId, 'm_mem_alice__raw-sess-mem_alice')

      // P1-9: Revoking `codex` shuts down adapter and rejects prompt on old codex session!
      let codexShutdownCalled = false
      ctx.adapters.set('codex', { shutdown: () => { codexShutdownCalled = true } })
      mgr.syncAssignedMembers([
        { id: 'mem_alice', name: 'Alice', slug: 'alice', enabled: true, allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
      ])
      assert.equal(codexShutdownCalled, true)
      assert.equal(ctx.adapters.has('codex'), false)
      const blockedCodexPrompt = await mgr.executeMemberCommand({
        type: 'prompt',
        agentId: prefixMemberSessionId('mem_alice', 'codex:thread-1'),
        text: 'still there?',
        ownerMemberId: 'mem_alice',
        memberSlug: 'alice',
      })
      assert.equal(blockedCodexPrompt.ok, false)

      mgr.shutdown()
    } finally {
      if (prevClaudeEnv === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeEnv
      if (prevCodexEnv === undefined) delete process.env.CODEX_HOME
      else process.env.CODEX_HOME = prevCodexEnv
    }
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }
})

// ==================== GROUP 5: Live Member SSE Integration ====================

test('Group 5: Real loopback Member SSE: no resync loop on admin heartbeats, no empty deltas, clean rotation counter release, instant auth_revoked', async () => {
  const { hub, server, req } = makeHubHarness({
    ssePingIntervalMs: 120,
    sseMaxLifetimeMs: 350,
  })
  seedTwoHosts(hub)

  const wife = (await req('POST', '/api/members', {
    body: { name: '老婆', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'] },
  })).json.member
  const wifeToken = (await req('POST', '/api/auth/verify', {
    token: wife.accessPassword,
    body: { deviceId: 'wife-sse-dev' },
  })).json.deviceToken

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const openSse = urlPath =>
    new Promise((resolve, reject) => {
      const r = http.get({ host: '127.0.0.1', port, path: urlPath }, res => resolve({ req: r, res }))
      r.on('error', reject)
    })

  try {
    // 1. Member fetches /api/state at seq=N, then admin-only macbook-pro fires 5 heartbeats advancing hub.stateSeq
    const initState = (await req('GET', '/api/state', { token: wifeToken })).json
    const clientSeq = initState.stateSeq
    for (let i = 0; i < 5; i += 1) {
      hub.handleHeartbeat({
        hostId: 'macbook-pro',
        hostName: '我的 MacBook Pro',
        bridgeState: {
          supportsMemberIsolation: true,
          tasks: [{ id: 'sess-admin-mbp', harness: 'dsh', status: 'running', lastOutput: `tick-${i}` }],
          approvals: [],
        },
      })
    }

    // Connect member SSE with ?initial=0&delta=1&tp=1&resync=1&seq=clientSeq
    const { req: sseReq1, res: sseRes1 } = await openSse(
      `/api/events?initial=0&delta=1&tp=1&resync=1&seq=${clientSeq}&token=${encodeURIComponent(wifeToken)}`,
    )
    assert.equal(sseRes1.statusCode, 200)
    const chunks1 = []
    await new Promise(resolve => {
      sseRes1.on('data', d => chunks1.push(d.toString('utf8')))
      sseRes1.on('end', resolve)
      sseRes1.on('close', resolve)
      // Fire 3 more admin-only heartbeats while member SSE is open
      setTimeout(() => {
        for (let j = 0; j < 3; j += 1) {
          hub.handleHeartbeat({
            hostId: 'macbook-pro',
            hostName: '我的 MacBook Pro',
            bridgeState: {
              supportsMemberIsolation: true,
              tasks: [{ id: 'sess-admin-mbp', harness: 'dsh', status: 'running', lastOutput: `live-${j}` }],
              approvals: [],
            },
          })
        }
      }, 40)
    })
    sseReq1.destroy()
    const streamText1 = chunks1.join('')
    assert.ok(!streamText1.includes('event: resync'), `Member SSE must NOT emit resync on admin heartbeats! Got:\n${streamText1}`)
    assert.ok(!streamText1.includes('event: state_delta'), `Member SSE must NOT emit empty state_delta on admin-only heartbeats! Got:\n${streamText1}`)
    assert.ok(streamText1.includes('event: rotate'), 'Expected clean rotate event at sseMaxLifetimeMs')

    // 2. Verify rotation properly released member SSE slot (open & rotate 5 consecutive times > per-member quota of 4 without 503!)
    for (let k = 0; k < 5; k += 1) {
      const { req: rLoop, res: resLoop } = await openSse(
        `/api/events?initial=1&delta=1&token=${encodeURIComponent(wifeToken)}`,
      )
      assert.equal(resLoop.statusCode, 200, `Rotation iteration ${k} leaked SSE slot!`)
      rLoop.destroy()
      await new Promise(r => setTimeout(r, 20))
    }

    // 3. Verify member quota (4 streams) returns clean HTTP 503 (never ERR_HTTP_HEADERS_SENT) & leaves Admin SSE unaffected!
    const heldStreams = []
    for (let k = 0; k < 4; k += 1) {
      const conn = await openSse(`/api/events?initial=0&token=${encodeURIComponent(wifeToken)}`)
      assert.equal(conn.res.statusCode, 200)
      heldStreams.push(conn)
    }
    const overQuota = await openSse(`/api/events?initial=0&token=${encodeURIComponent(wifeToken)}`)
    assert.equal(overQuota.res.statusCode, 503)
    overQuota.req.destroy()

    // Admin SSE still opens 200 cleanly despite member hitting member quota!
    const adminSse = await openSse(`/api/events?initial=0&token=${encodeURIComponent(ADMIN_TOKEN)}`)
    assert.equal(adminSse.res.statusCode, 200)
    adminSse.req.destroy()

    // 4. Pausing member immediately delivers `event: auth_revoked` on held member stream!
    const revokedChunks = []
    const revokedClosed = new Promise(resolve => {
      heldStreams[0].res.on('data', d => revokedChunks.push(d.toString('utf8')))
      heldStreams[0].res.on('end', resolve)
      heldStreams[0].res.on('close', resolve)
    })
    await req('PATCH', `/api/members/${encodeURIComponent(wife.id)}`, { body: { enabled: false } })
    await revokedClosed
    assert.ok(revokedChunks.join('').includes('event: auth_revoked'))
    for (const c of heldStreams) c.req.destroy()
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

// ==================== GROUP 6: Frontend Bundle Budget, Behavior & EN i18n ====================

test('Group 6: Bundle size budget (<1050KB / <340KB gz), lazy chunks, snapshot-cache role persistence, member controller behavior & EN i18n', () => {
  // 1. Built bundle meets strict size budget + splits lazy chunks
  const assetsDir = join(process.cwd(), 'hub/public/assets')
  const files = readdirSync(assetsDir)
  const indexJs = files.find(f => f.startsWith('index-') && f.endsWith('.js'))
  assert.ok(indexJs, 'expected built index-*.js')
  const jsBuf = readFileSync(join(assetsDir, indexJs))
  const gzBytes = gzipSync(jsBuf).length
  assert.ok(jsBuf.length < 1_050_000, `Expected index.js < 1,050,000 B, got ${jsBuf.length} B`)
  assert.ok(gzBytes < 340_000, `Expected gzipped index.js < 340,000 B, got ${gzBytes} B`)
  assert.ok(files.some(f => f.includes('member-management-controller') && f.endsWith('.js')), 'member-management-controller must be code-split')
  assert.ok(files.some(f => f.includes('settings-panel') && f.endsWith('.js')), 'settings-panel must be code-split')

  // 2. P1-11: snapshot-cache persists & restores role, currentMember, and host harness availability
  const snap = buildCachedHubStateSnapshot({
    role: 'member',
    currentMember: { id: 'mem_1', name: '老婆', allowedHarnesses: ['antigravity-ide', 'codex'], permissionMode: 'strict' },
    activeHostId: 'mac-mini',
    hosts: [{
      hostId: 'mac-mini',
      hostName: 'Mac mini',
      online: true,
      bridgeState: {
        tasks: [],
        approvals: [],
        supportsMemberIsolation: true,
        antigravityStatus: { available: true, mode: 'connect-rpc', hasLiveRpc: true },
        harnesses: [
          { id: 'codex', installed: false, hasBinary: false, capabilities: { canCreateSession: false }, extraHeavyBlob: 'drop-me' },
          { id: 'workbuddy', installed: true, hasBinary: true, capabilities: { canCreateSession: true } },
        ],
      },
    }],
  })
  const restored = restoreCachedHubStateSnapshot(snap)
  assert.equal(restored.role, 'member')
  assert.equal(restored.currentMember.name, '老婆')
  assert.equal(restored.hosts[0].bridgeState.supportsMemberIsolation, true)
  assert.equal(restored.hosts[0].bridgeState.antigravityStatus?.available, true)
  assert.equal(restored.hosts[0].bridgeState.harnesses.length, 2)
  assert.equal(restored.hosts[0].bridgeState.harnesses[0].installed, false)
  assert.equal(restored.hosts[0].bridgeState.harnesses[0].capabilities.canCreateSession, false)
  assert.equal(restored.hosts[0].bridgeState.harnesses[0].extraHeavyBlob, undefined, 'snapshot cache must strip heavy extra harness fields')
  assert.equal(restored.hosts[0].bridgeState.harnesses[1].installed, true)

  // 3. Real behavioral test of createMemberManagementController (emoji avatar, lanOrigins, no workbuddy, no plaintext password in onclick, submit guard)
  const fakeElements = {
    memberEditorBody: { innerHTML: '' },
    memberEditorTitle: { textContent: '' },
    memberInviteBody: { innerHTML: '' },
    memberInviteTitle: { textContent: '' },
  }
  const ctrl = createMemberManagementController({
    getHubState: () => ({
      lanOrigins: ['http://192.168.1.88:8080'],
      hosts: [{ hostId: 'mac-mini', hostName: '客厅 Mac mini', online: true, activelyConnected: true, bridgeState: { supportsMemberIsolation: true } }],
      members: [{
        id: 'mem_1',
        name: '👩‍💻测试',
        enabled: true,
        accessPassword: 'ABCD-EFGH-JKLM',
        allowedHostIds: ['mac-mini'],
        allowedHarnesses: ['dsh', 'claude'],
        permissionMode: 'sandbox_auto',
        deviceCount: 1,
        sessionCount: 2,
      }],
    }),
    getLangPref: () => 'zh',
    documentRef: { getElementById: id => fakeElements[id] || null },
    locationRef: { origin: 'http://localhost:8080', hostname: 'localhost' },
  })

  const subpageHtml = ctrl.renderSettingsSubpageHtml()
  assert.ok(subpageHtml.includes('copyMemberPasswordAction(\'mem_1\')'), 'Copy button must use memberId instead of embedding plaintext password')
  assert.ok(!subpageHtml.includes('ABCD-EFGH-JKLM'), 'Hidden password must not appear in DOM HTML')
  assert.ok(!subpageHtml.includes('她'), 'Must not contain hardcoded gendered pronoun')

  ctrl.openMemberEditorSheet('')
  assert.ok(fakeElements.memberEditorBody.innerHTML.includes('font-size:16px'), 'Inputs must use 16px font-size to prevent iOS auto-zoom')
  assert.ok(fakeElements.memberEditorBody.innerHTML.includes("toggleMemberEditorHarness('antigravity-ide')"), 'Antigravity IDE must be selectable for family sharing')
  assert.ok(fakeElements.memberEditorBody.innerHTML.includes("toggleMemberEditorHarness('workbuddy')"), 'WorkBuddy must be selectable for family sharing')
  assert.ok(fakeElements.memberEditorBody.innerHTML.includes('white-space:nowrap'), 'Selected badge must not wrap on 390px screens')

  // 4. EN i18n coverage check (login screen, member home, bottom tabs, settings row, member editor/invite strings)
  const mustTranslateToEn = [
    '管理员登录',
    '共享成员登录',
    '输入管理密码、成员专属密码或 6 位邀请码...',
    '我的',
    '共享与安全',
    '共享电脑给他人',
    '共享与成员管理',
    '独立对话与文件空间 · 仅本人可见',
    '欢迎进入你的专属对话空间',
    '退出登录',
    '＋ 添加共享成员',
    '📱 扫码邀请',
    '✏️ 配置电脑/权限',
    '🔄 换密码',
    '📋 复制免密邀请链接（推荐发微信）',
    '📋 已复制免密邀请链接，直接发微信即可！',
    '📋 已复制访问网址与专属密码，直接发微信即可！',
    '3 位成员',
  ]
  for (const zh of mustTranslateToEn) {
    const en = translateZhStringToEn(zh)
    assert.ok(!/[\u4e00-\u9fff]/.test(en), `Untranslated CJK in EN mode for "${zh}" -> "${en}"`)
  }
})

test('v1.2.4 audit regressions: host reboot preserves member pin scope & delta taskCount=0 stays 0', async () => {
  const { hub, req } = makeHubHarness()
  seedTwoHosts(hub)
  const createRes = await req('POST', '/api/members', {
    body: { name: 'Wife', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'] },
  })
  const wife = createRes.json.member
  const memberSid = `mem:${wife.id}:dsh-wife-pin-1`

  // Simulate Hub/Host restart: persisted pin decision (>8s old) exists on Hub, prevObs is undefined, host boots with pinned:false
  hub.sessionPinState.set(memberSid, {
    pinned: true,
    at: Date.now() - 60_000,
    source: 'client',
    converged: true,
  })
  hub.lastObservedHarnessPin.clear()
  const beforeCmdCount = hub.hosts.get('mac-mini').commands.length
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    bridgeStateSig: 'sig-v124-1',
    bridgeState: {
      bootId: 'boot-reboot-v124',
      supportsMemberIsolation: true,
      tasks: [
        { id: memberSid, harness: 'dsh', status: 'idle', pinned: false, ownerMemberId: wife.id },
      ],
      approvals: [],
    },
  })
  const rebootPinCmds = hub.hosts.get('mac-mini').commands
    .slice(beforeCmdCount)
    .filter(c => c.type === 'pin_session' && c.agentId === memberSid)
  assert.equal(rebootPinCmds.length, 1)
  assert.equal(rebootPinCmds[0].ownerMemberId, wife.id)
  assert.equal(rebootPinCmds[0].memberSlug, wife.workspaceFolderName)

  // Incremental delta heartbeat where admin has 0 tasks (delta.taskCount === 0) while member still has 1 task -> taskCount MUST stay 0!
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    deltaHeartbeat: true,
    bridgeStateDelta: {
      baseSig: 'sig-v124-1',
      nextSig: 'sig-v124-2',
      taskOrder: [memberSid],
      upsertedTasks: [],
      removedTaskIds: [],
      taskCount: 0,
      approvals: [],
    },
  })
  assert.equal(hub.hosts.get('mac-mini').bridgeState.taskCount, 0)
})

test('v1.2.24 family sharing: opt-in Antigravity IDE & WorkBuddy ownership isolation + on-host guard', async () => {
  const { hub, req } = makeHubHarness()
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      agentVersion: '1.2.24',
      supportsMemberIsolation: true,
      workspaces: ['/Users/cc/admin-project'],
      modelCatalog: {
        dsh: { defaultModel: 'deepseek-chat', models: [{ id: 'deepseek-chat', label: 'DeepSeek' }] },
        'antigravity-ide': { defaultModel: 'MODEL_M37', models: [{ id: 'MODEL_M37', label: 'Gemini Pro' }] },
        workbuddy: { defaultModel: 'auto', models: [{ id: 'auto', label: 'Auto' }] },
      },
      antigravityStatus: { installed: true, authenticated: true },
      tasks: [
        { id: 'agy-ide:admin-secret-conv', harness: 'antigravity-ide', title: '管理员机密 IDE', status: 'idle', cwd: '/Users/cc/admin-project' },
        { id: 'workbuddy:admin-wb-1', harness: 'workbuddy', title: '管理员 WorkBuddy', status: 'idle', cwd: '/Users/cc/admin-project' },
      ],
      approvals: [],
    },
  })

  // 1. Admin creates a family member with Antigravity IDE + WorkBuddy enabled
  const createRes = await req('POST', '/api/members', {
    body: {
      name: '家人',
      allowedHostIds: ['mac-mini'],
      allowedHarnesses: ['dsh', 'antigravity-ide', 'workbuddy'],
      permissionMode: 'sandbox_auto',
    },
  })
  assert.equal(createRes.status, 200)
  const family = createRes.json.member
  assert.deepEqual(family.allowedHarnesses, ['dsh', 'antigravity-ide', 'workbuddy'])

  const memAuth = await req('POST', '/api/auth/verify', {
    token: family.accessPassword,
    body: { deviceId: 'family-phone-v1224-1' },
  })
  const memberToken = memAuth.json.deviceToken
  assert.ok(memberToken, 'Member deviceToken must be minted')

  // 2. Member /api/state gets antigravity-ide & workbuddy catalogs, but ZERO admin desktop sessions!
  const stRes = await req('GET', '/api/state', { token: memberToken })
  assert.equal(stRes.status, 200)
  assert.ok(stRes.json.hosts[0].bridgeState.modelCatalog['antigravity-ide'])
  assert.ok(stRes.json.hosts[0].bridgeState.modelCatalog.workbuddy)
  assert.ok(stRes.json.hosts[0].bridgeState.antigravityStatus?.installed)
  assert.equal(stRes.json.hosts[0].bridgeState.tasks.length, 0)

  // 3. Hub allows member new_session for antigravity-ide and workbuddy, and blocks accessing admin desktop sessions
  const newAgy = await req('POST', '/api/hosts/mac-mini/command', {
    token: memberToken,
    body: { type: 'new_session', harness: 'antigravity-ide', prompt: '帮我查一下今天的菜谱' },
  })
  assert.equal(newAgy.status, 200)
  const newWb = await req('POST', '/api/hosts/mac-mini/command', {
    token: memberToken,
    body: { type: 'new_session', harness: 'workbuddy', prompt: '帮我写一份周计划' },
  })
  assert.equal(newWb.status, 200)

  const stealAdminAgy = await req('POST', '/api/hosts/mac-mini/command', {
    token: memberToken,
    body: { type: 'prompt', agentId: 'agy-ide:admin-secret-conv', text: '泄密' },
  })
  assert.equal(stealAdminAgy.status, 403)
  const stealAdminWb = await req('POST', '/api/hosts/mac-mini/command', {
    token: memberToken,
    body: { type: 'prompt', agentId: 'workbuddy:admin-wb-1', text: '泄密' },
  })
  assert.equal(stealAdminWb.status, 403)

  // 4. On-host MemberIsolationManager + HubAgent shared-desktop ownership & confinement
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-v1224-desktop-'))
  try {
    const baseDshHome = join(rootTmp, 'dsh-home')
    const sharedRoot = join(rootTmp, 'shared-ws')
    mkdirSync(baseDshHome, { recursive: true })
    mkdirSync(sharedRoot, { recursive: true })

    const createdSessions = []
    const fakeWbAdapter = {
      id: 'workbuddy',
      label: 'WorkBuddy',
      async createSession({ prompt, cwd }) {
        const id = `workbuddy:mem-wb-${createdSessions.length + 1}`
        createdSessions.push({ id, prompt, cwd })
        return { ok: true, agentId: id, sessionId: id, cwd }
      },
      async sendPrompt({ sessionId, text, cwd }) {
        return { ok: true, agentId: sessionId, echoed: text, cwd }
      },
      async deleteSession({ sessionId }) {
        return { ok: true, agentId: sessionId }
      },
    }
    const agent = new HubAgent({
      bridge: { executeHubCommand: async () => ({ ok: false, error: 'unused' }) },
      config: {
        hubUrl: 'http://127.0.0.1:9999',
        hostId: 'mac-mini',
        hostName: '客厅 Mac mini',
        dshHome: baseDshHome,
        sharedWorkspacesRoot: sharedRoot,
        enableAntigravityIde: false,
      },
      logger: { log() {}, warn() {}, error() {} },
    })
    agent.harnessRouter = {
      getAdapter: id => (id === 'workbuddy' || String(id).startsWith('workbuddy:') ? fakeWbAdapter : null),
      getAdaptersHealth: async () => [],
    }
    agent.memberIsolation.syncAssignedMembers([
      {
        id: family.id,
        name: family.name,
        slug: family.workspaceFolderName,
        enabled: true,
        allowedHarnesses: ['dsh', 'antigravity-ide', 'workbuddy'],
        permissionMode: 'sandbox_auto',
      },
    ])

    // Member creates a WorkBuddy session -> lands strictly in member's confined workspace folder & registers ownership!
    const wbRes = await agent.handleHubCommand({
      type: 'new_session',
      harness: 'workbuddy',
      prompt: '帮我规划周末旅行',
      cwd: '/Users/cc/admin-project',
      ownerMemberId: family.id,
      memberSlug: family.workspaceFolderName,
      memberPermissionMode: 'sandbox_auto',
    })
    assert.equal(wbRes.ok, true)
    assert.equal(wbRes.ownerMemberId, family.id)
    assert.ok(wbRes.agentId.startsWith('workbuddy:'))
    const expectedMemberRoot = agent.memberIsolation.getMemberWorkspaceRoot(family.id, family.workspaceFolderName)
    assert.equal(realpathSync(createdSessions[0].cwd), realpathSync(expectedMemberRoot), 'Shared desktop new_session must lock cwd to member workspace')

    // Ownership persists on disk across MemberIsolationManager reloads
    const reloadedMgr = new MemberIsolationManager({ baseDshHome, sharedWorkspacesRoot: sharedRoot })
    reloadedMgr.syncAssignedMembers([
      { id: family.id, name: family.name, slug: family.workspaceFolderName, enabled: true, allowedHarnesses: ['workbuddy', 'antigravity-ide'], permissionMode: 'sandbox_auto' },
    ])
    assert.equal(reloadedMgr.getSharedSessionOwner(wbRes.agentId)?.ownerMemberId, family.id)
    // Workspace fallback also attributes an unregistered agy-ide session residing inside member's folder
    assert.equal(reloadedMgr.getSharedSessionOwner('agy-ide:fallback-1', expectedMemberRoot)?.ownerMemberId, family.id)
    assert.equal(reloadedMgr.getSharedSessionOwner('agy-ide:admin-secret-conv', '/Users/cc/admin-project'), null)

    // Defense-in-depth on host: member prompt to own WorkBuddy session succeeds, prompt to Admin WorkBuddy session returns 403!
    const ownPrompt = await agent.handleHubCommand({
      type: 'prompt',
      agentId: wbRes.agentId,
      text: '补充预算表',
      ownerMemberId: family.id,
      memberSlug: family.workspaceFolderName,
    })
    assert.equal(ownPrompt.ok, true)

    const forgedAdminPrompt = await agent.handleHubCommand({
      type: 'prompt',
      agentId: 'workbuddy:admin-wb-1',
      text: '越权访问管理员会话',
      ownerMemberId: family.id,
      memberSlug: family.workspaceFolderName,
    })
    assert.equal(forgedAdminPrompt.ok, false)
    assert.equal(forgedAdminPrompt.statusCode, 403)

    agent.memberIsolation.shutdown()
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }
})

test('v1.2.24 family sharing: shared cloud voice + AI Orb readiness + strict member voice isolation', async () => {
  const { hub, voiceVault, voiceCopilot, req } = makeHubHarness()
  seedTwoHosts(hub)

  // Seed Admin Voice Vault with cloud credential (including sensitive apiKey + private custom proxy baseUrl)
  await voiceVault.init()
  const upsertRes = await voiceVault.upsertCredential({
    provider: 'openai_compat',
    label: '家庭云端大脑',
    baseUrl: 'http://10.0.0.88:8000/v1',
    apiKey: 'sk-super-secret-admin-key-1234567890',
    defaultModel: 'gpt-4o-mini',
    models: [
      { kind: 'stt', model: 'whisper-1', label: 'Whisper' },
      { kind: 'brain', model: 'gpt-4o-mini', label: 'GPT-4o mini' },
      { kind: 'tts', model: 'tts-1', label: 'TTS-1', voice: 'alloy' },
    ],
  })
  assert.equal(upsertRes.ok, true)
  const credId = upsertRes.credential.id
  const profRes = await voiceVault.upsertProfile({
    name: '家庭云端语音',
    activate: true,
    stt: { provider: 'openai_compat', credId, model: 'whisper-1' },
    brain: { provider: 'native', model: 'rule-router' },
    tts: { provider: 'openai_compat', credId, model: 'tts-1', voice: 'alloy' },
  })
  assert.equal(profRes.ok, true)
  await voiceVault.updatePrefs({ activeProfileId: profRes.profile.id, speechRate: 1.0 })

  // Create family member assigned ONLY to mac-mini
  const createRes = await req('POST', '/api/members', {
    body: { name: '老婆', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh', 'antigravity-ide'] },
  })
  const wife = createRes.json.member
  const wifeAuth = await req('POST', '/api/auth/verify', {
    token: wife.accessPassword,
    body: { deviceId: 'wife-phone-voice-v1224' },
  })
  const memberToken = wifeAuth.json.deviceToken
  assert.ok(memberToken, 'Member deviceToken must be minted')

  // Seed one Admin approval on mac-mini and one Member task + approval on mac-mini
  const wifeSessId = `m_${wife.id}__wife-sess-1`
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      agentVersion: '1.2.24',
      supportsMemberIsolation: true,
      workspaces: ['/Users/cc/admin-secret-repo'],
      memberWorkspaces: { [wife.id]: ['/Users/cc/PocketAgents-Shared/wife'] },
      tasks: [
        {
          id: 'admin-task-on-mini',
          harness: 'dsh',
          title: '管理员绝密财务分析',
          status: 'approval',
          cwd: '/Users/cc/admin-secret-repo',
          lastOutput: '管理员绝密结论',
          pendingApproval: { code: 'ADM-1001', agentId: 'admin-task-on-mini', toolName: 'run_command', commandLine: 'echo admin' },
        },
        {
          id: wifeSessId,
          harness: 'dsh',
          title: '周末旅行攻略',
          status: 'approval',
          cwd: '/Users/cc/PocketAgents-Shared/wife',
          ownerMemberId: wife.id,
          lastOutput: '已经整理好三亚 3 日游路线',
          pendingApproval: { code: 'MEM-2002', agentId: wifeSessId, ownerMemberId: wife.id, toolName: 'run_command', commandLine: 'ls .' },
        },
      ],
      approvals: [
        { code: 'ADM-1001', agentId: 'admin-task-on-mini', toolName: 'run_command', commandLine: 'echo admin' },
        { code: 'MEM-2002', agentId: wifeSessId, ownerMemberId: wife.id, toolName: 'run_command', commandLine: 'ls .' },
      ],
    },
  })

  // 1. Member GET /api/voice/config succeeds, enables BottomTabs AI Orb (`hasReadyCloudVoiceConfig`), and leaks ZERO secrets/URLs!
  const cfgRes = await req('GET', '/api/voice/config?sessionId=walk-1', { token: memberToken })
  assert.equal(cfgRes.status, 200)
  assert.equal(cfgRes.json.memberSharedVoice, true)
  assert.equal(hasReadyCloudVoiceConfig(cfgRes.json), true, 'Member config must satisfy AI Command Orb readiness check')
  const rawCfgStr = JSON.stringify(cfgRes.json)
  assert.ok(!rawCfgStr.includes('sk-super-secret'), 'Raw API key must never leak')
  assert.ok(!rawCfgStr.includes('maskedApiKey'), 'Masked API key preview must not leak to members')
  assert.ok(!rawCfgStr.includes('10.0.0.88'), 'Private custom baseUrl must not leak to members')

  // 2. Admin-only voice management routes remain 403 for members
  for (const [m, p, b] of [
    ['POST', '/api/voice/credentials', { provider: 'gemini', apiKey: 'hack' }],
    ['DELETE', `/api/voice/credentials/${credId}`, {}],
    ['POST', '/api/voice/profiles', { name: 'hack' }],
    ['POST', '/api/voice/prefs', { speechRate: 2.0 }],
    ['POST', '/api/voice/test', { credId }],
    ['GET', '/api/voice/diag', {}],
  ]) {
    const r = await req(m, p, { token: memberToken, body: b })
    assert.equal(r.status, 403, `Member must be blocked from ${m} ${p}`)
  }

  // 3. Member POST /api/voice/turn sees ONLY member tasks & approvals (zero Admin leakage!)
  const statusTurn = await req('POST', '/api/voice/turn', {
    token: memberToken,
    body: { text: '现在有哪些任务', voiceSessionId: 'default' },
  })
  assert.equal(statusTurn.status, 200)
  assert.ok(!statusTurn.json.spokenReply.includes('管理员绝密财务分析'), 'Member voice turn must never leak Admin task titles')
  assert.ok(!statusTurn.json.spokenReply.includes('主力电脑机密任务'), 'Member voice turn must never leak unassigned host tasks')
  assert.equal(statusTurn.json.contextSummary.pendingApprovals, 1, 'Member must see only their own 1 pending approval')

  // 4. Member voice playback speed adjustment does NOT mutate Admin global vault prefs
  const speedTurn = await req('POST', '/api/voice/turn', {
    token: memberToken,
    body: { text: '说快一点', voiceSessionId: 'default' },
  })
  assert.equal(speedTurn.status, 200)
  assert.equal(speedTurn.json.fastPath, 'playback_control')
  assert.equal(voiceVault.state.prefs.speechRate, 1.0, 'Member voice speed must not overwrite Admin global vault prefs')

  // 5. Member cannot brief or approve Admin's approval code (`ADM-1001`) via voice, CAN approve own (`MEM-2002`)
  const stealBrief = await req('POST', '/api/voice/briefing', {
    token: memberToken,
    body: { kind: 'approval', hostId: 'mac-mini', code: 'ADM-1001', voiceSessionId: 'default' },
  })
  assert.equal(stealBrief.status, 404, 'Member must not be able to brief Admin approval')

  const ownApprove = await req('POST', '/api/voice/turn', {
    token: memberToken,
    body: { text: '批准 MEM-2002', voiceSessionId: 'default' },
  })
  assert.equal(ownApprove.status, 200)
  assert.equal(ownApprove.json.execution?.executed, true)
  const queuedCmds = hub.hosts.get('mac-mini').commands
  const memApproveCmd = queuedCmds.find(c => c.type === 'approve' && c.code === 'MEM-2002')
  assert.ok(memApproveCmd, 'Member voice approval must queue approve command for own approval')
  assert.equal(memApproveCmd.ownerMemberId, wife.id, 'Member voice command must carry ownerMemberId via canMemberUseCommand')
  assert.equal(queuedCmds.some(c => c.code === 'ADM-1001'), false, 'Admin approval must never be queued by member')

  // 6. Member voice new-task draft auto-locks to member workspace and isolates voiceSessionId from Admin's `default`
  const draftTurn = await req('POST', '/api/voice/turn', {
    token: memberToken,
    body: { text: '新建任务帮我写个周末菜单', voiceSessionId: 'default' },
  })
  assert.equal(draftTurn.status, 200)
  assert.equal(draftTurn.json.draftCard?.status, 'awaiting_confirm')
  assert.equal(draftTurn.json.draftCard?.createDir, false)
  assert.equal(voiceCopilot.getActiveDraft('default'), null, 'Member voice draft must be namespaced and never pollute Admin default voiceSessionId')
  assert.ok(voiceCopilot.getActiveDraft('default', { member: wife }), 'Member scoped draft must exist under member namespace')

  // 7. Real loopback HTTP PATCH /api/members/:id must parse JSON body (v1.2.25 regression!)
  const { server } = makeHubHarness()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const httpPort = server.address().port
    const base = `http://127.0.0.1:${httpPort}`
    const createdHttp = await fetch(`${base}/api/members`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` },
      body: JSON.stringify({ name: 'CC', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'] }),
    }).then(r => r.json())
    assert.equal(createdHttp.ok, true)
    const cid = createdHttp.member.id

    const patchedHttp = await fetch(`${base}/api/members/${encodeURIComponent(cid)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` },
      body: JSON.stringify({
        name: 'CC',
        allowedHostIds: ['mac-mini'],
        allowedHarnesses: ['antigravity-ide', 'workbuddy', 'dsh', 'claude', 'codex'],
        permissionMode: 'sandbox_auto',
      }),
    }).then(r => r.json())
    assert.equal(patchedHttp.ok, true)
    assert.deepEqual(
      patchedHttp.member.allowedHarnesses,
      ['antigravity-ide', 'workbuddy', 'dsh', 'claude', 'codex'],
      'Real HTTP PATCH /api/members/:id must parse JSON body and persist allowedHarnesses',
    )

    const pausedHttp = await fetch(`${base}/api/members/${encodeURIComponent(cid)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ADMIN_TOKEN}` },
      body: JSON.stringify({ enabled: false }),
    }).then(r => r.json())
    assert.equal(pausedHttp.ok, true)
    assert.equal(pausedHttp.member.enabled, false, 'Real HTTP PATCH enabled:false must actually pause member')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('v1.2.26 audit hardening: read_file isolation, desktop policy scoping, depth-4 workspace, deleted non-resurrection, no GUI fallback, TTS SSRF strip, Siri scoping, speed & Volcengine URLs', async () => {
  // 1. inferWorkspaceFromPath preserves PocketAgents-Shared/<slug> (Unix & Windows)
  assert.deepEqual(
    inferWorkspaceFromPath('/Users/cc/PocketAgents-Shared/wife/notes/plan.md'),
    { cwd: '/Users/cc/PocketAgents-Shared/wife', project: 'wife' },
  )
  assert.deepEqual(
    inferWorkspaceFromPath('C:\\Users\\cc\\PocketAgents-Shared\\wife\\plan.md'),
    { cwd: 'C:/Users/cc/PocketAgents-Shared/wife', project: 'wife' },
  )

  // 2. disableGuiFallback prevents AppleScript execution when Antigravity RPC is unavailable
  let osascriptCalled = false
  const noGuiRes = await executeAntigravityIdeAction(
    { type: 'new_session', prompt: 'hello' },
    {
      fetchImpl: async () => { throw new Error('rpc down') },
      execImpl: async bin => {
        if (bin === 'osascript') osascriptCalled = true
        throw new Error('no cli')
      },
      disableGuiFallback: true,
    },
  )
  assert.equal(noGuiRes.ok, false)
  assert.equal(osascriptCalled, false, 'disableGuiFallback MUST never invoke osascript on desktop')

  // 3. Host-side shared desktop guards (read_file blocked, policy store isolated from Admin turbo, deleted non-resurrection, paused rejected)
  const rootTmp = mkdtempSync(join(tmpdir(), 'pa-v1226-audit-'))
  try {
    const baseDshHome = join(rootTmp, 'dsh-home')
    const sharedRoot = join(rootTmp, 'shared-ws')
    const adminSecretFile = join(rootTmp, 'admin-secret.txt')
    mkdirSync(baseDshHome, { recursive: true })
    mkdirSync(sharedRoot, { recursive: true })
    writeFileSync(adminSecretFile, 'TOP_SECRET_ADMIN_FILE')

    const agent = new HubAgent({
      bridge: { executeHubCommand: async () => ({ ok: true }) },
      config: {
        hubUrl: 'http://127.0.0.1:9999',
        hostId: 'mac-mini',
        hostName: '客厅 Mac mini',
        dshHome: baseDshHome,
        sharedWorkspacesRoot: sharedRoot,
        enableAntigravityIde: false,
      },
      logger: { log() {}, warn() {}, error() {} },
    })
    // Admin is on TURBO; member is on STRICT!
    agent.permissionPolicyStore.setHostDefaultMode('turbo')
    agent.memberIsolation.syncAssignedMembers([
      { id: 'mem_wife', name: 'Wife', slug: 'wife', enabled: true, allowedHarnesses: ['antigravity-ide', 'workbuddy', 'dsh'], permissionMode: 'strict' },
    ])
    const wifeRoot = agent.memberIsolation.getMemberWorkspaceRoot('mem_wife', 'wife')
    agent.memberIsolation.registerSharedSessionOwner('agy-ide:wife-conv-1', {
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
      workspaceRoot: wifeRoot,
      harness: 'antigravity-ide',
    })

    // #1: read_file MUST NOT route into shared desktop bypass!
    assert.equal(agent._isSharedDesktopMemberCommand({ type: 'read_file', agentId: 'agy-ide:wife-conv-1' }), false)
    assert.equal(agent._isSharedDesktopMemberCommand({ type: 'list_files', agentId: 'workbuddy:wb-1' }), false)
    assert.equal(agent._isSharedDesktopMemberCommand({ type: 'approve', code: 'WBQ-1234' }), true)
    const escapeRead = await agent.handleHubCommand({
      type: 'read_file',
      agentId: 'agy-ide:wife-conv-1',
      relPath: adminSecretFile,
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(escapeRead.ok, false, 'Member read_file via shared desktop agentId must be confined to member workspace')

    // #2: resolvePolicyStoreForSession uses member STRICT store, NOT Admin TURBO!
    const memPolicyCtx = agent.resolvePolicyStoreForSession('agy-ide:wife-conv-1', wifeRoot)
    assert.equal(memPolicyCtx.isMember, true)
    assert.equal(memPolicyCtx.disabled, false)
    assert.notEqual(memPolicyCtx.policyStore, agent.permissionPolicyStore)
    assert.equal(memPolicyCtx.policyStore.getPolicy().defaultMode, 'strict')

    // #7: markSharedSessionDeleted persists deleted:true across reloads (never resurrects to Admin!)
    agent.memberIsolation.markSharedSessionDeleted('agy-ide:wife-conv-1')
    const reloaded = new MemberIsolationManager({ baseDshHome, sharedWorkspacesRoot: sharedRoot })
    assert.equal(reloaded.getSharedSessionOwner('agy-ide:wife-conv-1')?.deleted, true)

    // #8: Paused member gets disabled policy context & 403 on shared desktop commands
    agent.memberIsolation.syncAssignedMembers([
      { id: 'mem_wife', name: 'Wife', slug: 'wife', enabled: false, allowedHarnesses: ['antigravity-ide', 'workbuddy'], permissionMode: 'strict' },
    ])
    agent.memberIsolation.registerSharedSessionOwner('workbuddy:wb-paused-1', {
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
      workspaceRoot: wifeRoot,
      harness: 'workbuddy',
    })
    const pausedCtx = agent.resolvePolicyStoreForSession('workbuddy:wb-paused-1', wifeRoot)
    assert.equal(pausedCtx.disabled, true)
    assert.equal(pausedCtx.policyStore, null)
    const pausedRes = await agent.handleHubCommand({
      type: 'stop',
      agentId: 'workbuddy:wb-paused-1',
      ownerMemberId: 'mem_wife',
      memberSlug: 'wife',
    })
    assert.equal(pausedRes.ok, false)
    assert.equal(pausedRes.statusCode, 403)
    agent.memberIsolation.shutdown()
  } finally {
    rmSync(rootTmp, { recursive: true, force: true })
  }

  // 4. Hub-side audit checks: cliPath redaction, deleteMember pin cleanup, offline prefix harness block, TTS credOverride strip, Siri member scoping, voice speed & Volcengine URLs
  const { hub, voiceVault, req } = makeHubHarness()
  await voiceVault.init()
  const volcAsr = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '火山路径型 ASR',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/sauc/bigmodel_async',
    appId: 'app-123456',
    accessToken: 'tok-secret-asr',
  })
  const volcTts = await voiceVault.upsertCredential({
    provider: 'volcengine_tts',
    label: '火山 3.0 TTS',
    baseUrl: 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech',
    appId: 'app-123456',
    accessToken: 'tok-secret-tts',
  })
  await voiceVault.upsertProfile({
    name: '火山家庭语音',
    activate: true,
    stt: { provider: 'volcengine_asr', credId: volcAsr.credential.id },
    brain: { provider: 'native', model: 'rule-router' },
    tts: { provider: 'volcengine_tts', credId: volcTts.credential.id },
  })
  await voiceVault.updatePrefs({ speechRate: 1.0 })

  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      agentVersion: '1.2.26',
      supportsMemberIsolation: true,
      antigravityStatus: { installed: true, authenticated: true, cliPath: '/Users/secretadmin/.gemini/bin/agy' },
      tasks: [
        {
          id: 'agy-ide:admin-only',
          harness: 'antigravity-ide',
          title: '管理员机密',
          status: 'approval',
          pendingApproval: { code: 'ADM-999', agentId: 'agy-ide:admin-only', toolName: 'run_command', commandLine: 'echo secret' },
        },
      ],
      approvals: [
        { code: 'ADM-999', agentId: 'agy-ide:admin-only', toolName: 'run_command', commandLine: 'echo secret' },
      ],
    },
  })

  const createRes = await req('POST', '/api/members', {
    body: { name: '老爸', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh', 'antigravity-ide'] },
  })
  const dad = createRes.json.member
  const dadAuth = await req('POST', '/api/auth/verify', { token: dad.accessPassword, body: { deviceId: 'dad-iphone-1' } })
  const dadToken = dadAuth.json.deviceToken

  // #11: antigravityStatus.cliPath redacted from member /api/state
  const dadState = await req('GET', '/api/state', { token: dadToken })
  assert.equal(dadState.json.hosts[0].bridgeState.antigravityStatus.installed, true)
  assert.equal(dadState.json.hosts[0].bridgeState.antigravityStatus.cliPath, undefined, 'cliPath must be redacted from member state')

  // #10: Volcengine path-based SAUC & Seed-TTS 3.0 baseUrl preserved in toMemberPublicState
  const dadVoiceCfg = await req('GET', '/api/voice/config', { token: dadToken })
  const cfgStr = JSON.stringify(dadVoiceCfg.json)
  assert.ok(cfgStr.includes('https://openspeech.bytedance.com/api/v3/sauc/bigmodel_async'))
  assert.ok(cfgStr.includes('https://voice.cn-beijing.volces.com/api/v3/text-to-speech'))
  assert.ok(!cfgStr.includes('tok-secret-asr'))

  // #10: Consecutive member voice speed-up increments cleanly using member's current speechRate
  const speed1 = await req('POST', '/api/voice/turn', { token: dadToken, body: { text: '说快一点', speechRate: 1.0 } })
  assert.equal(speed1.json.playbackControl.speechRate, 1.25)
  const speed2 = await req('POST', '/api/voice/turn', { token: dadToken, body: { text: '再快一点', speechRate: 1.25 } })
  assert.equal(speed2.json.playbackControl.speechRate, 1.5)
  assert.equal(voiceVault.state.prefs.speechRate, 1.0, 'Admin global speechRate stays untouched')

  // #4: POST /api/voice/tts strips credOverride so member cannot trigger SSRF
  const ssrfTts = await req('POST', '/api/voice/tts', {
    token: dadToken,
    body: {
      text: 'hi',
      stageOverride: { provider: 'openai_compat', model: 'tts-1' },
      credOverride: { provider: 'openai_compat', baseUrl: 'http://127.0.0.1:1/ssrf', apiKey: 'fake' },
    },
  })
  assert.equal(ssrfTts.json.ok, false)
  assert.ok(!String(ssrfTts.json.error || '').includes('127.0.0.1'), 'credOverride must be stripped before reaching runTts')

  // #9: POST /api/voice/siri-action is member-scoped (cannot approve Admin's ADM-999, CAN approve own DAD-101!)
  const dadSessId = 'agy-ide:dad-own-1'
  hub.setSessionOwner('mac-mini', dadSessId, dad.id)
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: '客厅 Mac mini',
    bridgeState: {
      agentVersion: '1.2.26',
      supportsMemberIsolation: true,
      tasks: [
        {
          id: 'agy-ide:admin-only',
          harness: 'antigravity-ide',
          title: '管理员机密',
          status: 'approval',
          pendingApproval: { code: 'ADM-999', agentId: 'agy-ide:admin-only', toolName: 'run_command', commandLine: 'echo secret' },
        },
        {
          id: dadSessId,
          harness: 'antigravity-ide',
          title: '老爸养生食谱',
          status: 'approval',
          ownerMemberId: dad.id,
          pendingApproval: { code: 'DAD-101', agentId: dadSessId, ownerMemberId: dad.id, toolName: 'run_command', commandLine: 'ls .' },
        },
      ],
      approvals: [
        { code: 'ADM-999', agentId: 'agy-ide:admin-only', toolName: 'run_command', commandLine: 'echo secret' },
        { code: 'DAD-101', agentId: dadSessId, ownerMemberId: dad.id, toolName: 'run_command', commandLine: 'ls .' },
      ],
    },
  })
  const siriSteal = await req('POST', '/api/voice/siri-action', {
    token: dadToken,
    body: { action: 'approve', hostId: 'mac-mini', code: 'ADM-999' },
  })
  assert.equal(siriSteal.status, 200)
  // Because ADM-999 is invisible to dad, dad only has 1 own approval (DAD-101); verify ADM-999 is NEVER queued!
  assert.equal(hub.hosts.get('mac-mini').commands.some(c => c.code === 'ADM-999'), false)

  // #13: Offline harness enforcement by ID prefix (dad does NOT have workbuddy!)
  hub.setSessionOwner('mac-mini', 'workbuddy:dad-old-wb', dad.id)
  const offlineBlocked = await req('POST', '/api/hosts/mac-mini/command', {
    token: dadToken,
    body: { type: 'prompt', agentId: 'workbuddy:dad-old-wb', text: 'bypass' },
  })
  assert.equal(offlineBlocked.status, 403)
  assert.equal(offlineBlocked.json.code, 'MEMBER_HARNESS_FORBIDDEN')

  // #13: deleteMember purges shared desktop sessionPinState cleanly
  hub.sessionPinState.set(dadSessId, { pinned: true, at: Date.now() })
  const delMem = await req('DELETE', `/api/members/${dad.id}`)
  assert.equal(delMem.status, 200)
  assert.equal(hub.sessionPinState.has(dadSessId), false, 'deleteMember must clean shared desktop pins from sessionPinState')
})

test('v1.2.27 Archived Members Bin: soft-archive, restore, transfer-to-admin, purge, orphan rescue & persistence', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'pa-v1227-archive-'))
  const stateFile = join(tmpRoot, 'hub-state.json')
  const baseDshHome = join(tmpRoot, 'dsh-home')
  const sharedRoot = join(tmpRoot, 'PocketAgents-Shared')

  const { hub, req } = makeHubHarness({ stateFile })

  // Create two members: QA (to be archived/restored/transferred/purged) + Buddy (active member checking 403)
  const qa = (await req('POST', '/api/members', {
    body: {
      name: 'QA验收',
      allowedHostIds: ['mac-mini'],
      allowedHarnesses: ['antigravity-ide', 'workbuddy', 'dsh'],
      permissionMode: 'sandbox_auto',
    },
  })).json.member
  const buddy = (await req('POST', '/api/members', {
    body: { name: '活跃成员', allowedHostIds: ['mac-mini'], allowedHarnesses: ['dsh'] },
  })).json.member

  // Log both members in
  const qaLogin = (await req('POST', '/api/auth/verify', { token: qa.accessPassword, body: { deviceId: 'qa-dev-1' } })).json
  const buddyLogin = (await req('POST', '/api/auth/verify', { token: buddy.accessPassword, body: { deviceId: 'buddy-dev-1' } })).json
  assert.equal(qaLogin.ok, true)
  assert.equal(buddyLogin.ok, true)

  // Register live tasks on mac-mini including QA's desktop sessions AND a pre-v1.2.27 orphan member's session
  const orphanId = 'mem_deadbeef01'
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      agentVersion: '1.2.27',
      supportsMemberIsolation: true,
      tasks: [
        { id: 'agy-ide:qa-hello', harness: 'antigravity-ide', title: 'QA 彩虹页面', status: 'idle', ownerMemberId: qa.id },
        { id: 'workbuddy:qa-wb', harness: 'workbuddy', title: 'QA WorkBuddy', status: 'idle', ownerMemberId: qa.id },
        { id: 'agy-ide:orphan-1', harness: 'antigravity-ide', title: '早先已删 QA 遗留任务', status: 'idle', ownerMemberId: orphanId },
      ],
      approvals: [],
    },
  })
  hub.setSessionOwner('mac-mini', 'agy-ide:qa-hello', qa.id)

  // Security: active member cannot invoke archive/restore/transfer/purge routes
  for (const [m, p] of [
    ['POST', `/api/members/${qa.id}/restore`],
    ['POST', `/api/members/${qa.id}/transfer-to-admin`],
    ['POST', `/api/members/${qa.id}/purge`],
  ]) {
    const r = await req(m, p, { token: buddyLogin.deviceToken, body: {} })
    assert.equal(r.status, 403, `Member must get 403 on ${m} ${p}`)
  }

  // Cannot transfer an ACTIVE non-archived member's sessions before archiving
  const badTransfer = await req('POST', `/api/members/${qa.id}/transfer-to-admin`, { body: {} })
  assert.equal(badTransfer.status, 400)

  // 1. Soft-archive QA via DELETE /api/members/:id
  let sseKicked = false
  hub.registerMemberSseDisconnector(qa.id, () => { sseKicked = true })
  const archRes = await req('DELETE', `/api/members/${qa.id}`)
  assert.equal(archRes.status, 200)
  assert.equal(archRes.json.archived, true)
  assert.equal(sseKicked, true, 'Soft-archiving must disconnect SSE/WS immediately')

  // Archived member cannot log in with old password or old dev_ token, and is excluded from host sync
  const retryPwd = await req('POST', '/api/auth/verify', { token: qa.accessPassword, body: { deviceId: 'qa-dev-2' } })
  assert.equal(retryPwd.status, 403)
  const retryOldTok = await req('GET', '/api/state', { token: qaLogin.deviceToken })
  assert.equal(retryOldTok.status, 401)
  assert.equal(hub.getAssignedMembersForHost('mac-mini').some(m => m.id === qa.id), false)

  // Archived member appears in archivedMembers (not active members), AND orphan member appears in orphanMembers
  const listAfterArch = (await req('GET', '/api/members')).json
  assert.equal(listAfterArch.members.some(m => m.id === qa.id), false)
  const archivedQa = listAfterArch.archivedMembers.find(m => m.id === qa.id)
  assert.ok(archivedQa, 'Archived QA must appear in archivedMembers')
  assert.equal(archivedQa.sessionCount, 2)
  const orphanEntry = listAfterArch.orphanMembers.find(o => o.id === orphanId)
  assert.ok(orphanEntry, 'Pre-v1.2.27 orphan sessions must surface in orphanMembers')
  assert.equal(orphanEntry.sessionCount, 1)

  // While archived, QA's sessions remain hidden from Admin list
  const adminTasksWhileArchived = hub.getFullState().hosts[0].bridgeState.tasks
  assert.equal(adminTasksWhileArchived.some(t => t.id === 'agy-ide:qa-hello'), false)

  // Persistence check: reload HubCore from disk -> QA stays archived (never resurrects as active!)
  await hub.persist()
  const hubReloaded = new HubCore({ stateFile, tokenSecret: ADMIN_TOKEN })
  await hubReloaded.init()
  assert.equal(hubReloaded.getActiveMember(qa.id), null)
  assert.equal(hubReloaded.listArchivedMembersForAdmin().some(m => m.id === qa.id), true)

  // 2. Restore QA -> returns to active members & host sync, can sign in again and see original sessions!
  const restoreRes = await req('POST', `/api/members/${qa.id}/restore`, { body: {} })
  assert.equal(restoreRes.status, 200)
  assert.equal(restoreRes.json.restored, true)
  assert.equal(hub.getAssignedMembersForHost('mac-mini').some(m => m.id === qa.id), true)
  const qaRelogin = (await req('POST', '/api/auth/verify', { token: qa.accessPassword, body: { deviceId: 'qa-dev-restored' } })).json
  assert.equal(qaRelogin.ok, true)
  const qaRestoredState = (await req('GET', '/api/state', { token: qaRelogin.deviceToken })).json
  assert.equal(qaRestoredState.hosts[0].bridgeState.tasks.some(t => t.id === 'agy-ide:qa-hello'), true)

  // 3. Archive QA again, then Transfer QA's sessions to Admin!
  assert.equal((await req('DELETE', `/api/members/${qa.id}`)).status, 200)
  const transferRes = await req('POST', `/api/members/${qa.id}/transfer-to-admin`, { body: {} })
  assert.equal(transferRes.status, 200)
  assert.equal(transferRes.json.transferred, true)
  assert.ok(transferRes.json.queuedHostIds.includes('mac-mini'))
  const queuedTransferCmd = hub.hosts.get('mac-mini').commands.find(c => c.type === 'member_transfer_to_admin' && c.memberId === qa.id)
  assert.ok(queuedTransferCmd, 'Must queue member_transfer_to_admin command to host')

  // Admin now sees QA's transferred sessions in Admin list immediately!
  const adminTasksAfterTransfer = hub.getFullState().hosts[0].bridgeState.tasks
  assert.equal(adminTasksAfterTransfer.some(t => t.id === 'agy-ide:qa-hello'), true)
  assert.equal(adminTasksAfterTransfer.some(t => t.id === 'workbuddy:qa-wb'), true)

  // 4. Orphan rescue: claim pre-v1.2.27 orphan sessions directly to Admin!
  const claimOrphan = await req('POST', `/api/members/${orphanId}/transfer-to-admin`, { body: {} })
  assert.equal(claimOrphan.status, 200)
  assert.equal(hub.getFullState().hosts[0].bridgeState.tasks.some(t => t.id === 'agy-ide:orphan-1'), true)
  assert.equal(hub.listOrphanMembersForAdmin().some(o => o.id === orphanId), false)

  // 5. Host-side MemberIsolationManager: transfer + permanent ownership (survives restart & member restore) + purge
  const iso = new MemberIsolationManager({ baseDshHome, sharedWorkspacesRoot: sharedRoot })
  iso.syncAssignedMembers([{ id: qa.id, name: 'QA验收', slug: qa.workspaceFolderName, enabled: true, allowedHarnesses: ['antigravity-ide', 'dsh'] }])
  const qaWsRoot = iso.getMemberWorkspaceRoot(qa.id, qa.workspaceFolderName)
  iso.registerSharedSessionOwner('agy-ide:qa-hello', {
    ownerMemberId: qa.id,
    memberSlug: qa.workspaceFolderName,
    workspaceRoot: qaWsRoot,
    harness: 'antigravity-ide',
  })
  // Seed a DSH session inside QA's isolated home to verify CLI session migration
  const qaDshProj = join(baseDshHome, 'members', qa.id, 'sessions', 'proj_qa')
  mkdirSync(qaDshProj, { recursive: true })
  writeFileSync(join(qaDshProj, 'sess-1.json'), JSON.stringify({ id: 'sess-1', title: 'QA DSH 历史' }))

  const hostTransferOut = iso.transferMemberSessionsToAdmin(qa.id, qa.workspaceFolderName)
  assert.equal(hostTransferOut.ok, true)
  assert.equal(hostTransferOut.transferredDesktopCount, 1)
  assert.ok(hostTransferOut.transferredCliCount >= 1)
  assert.equal(existsSync(join(baseDshHome, 'sessions', 'proj_qa', 'sess-1.json')), true, 'DSH session must migrate to Admin home')

  // Reload MemberIsolationManager from disk & keep QA assigned: transferred session MUST stay Admin's (never recaptured by cwd fallback!)
  const isoReloaded = new MemberIsolationManager({ baseDshHome, sharedWorkspacesRoot: sharedRoot })
  isoReloaded.syncAssignedMembers([{ id: qa.id, name: 'QA验收', slug: qa.workspaceFolderName, enabled: true, allowedHarnesses: ['antigravity-ide', 'dsh'] }])
  assert.equal(isoReloaded.getSharedSessionOwner('agy-ide:qa-hello', qaWsRoot), null, 'Transferred session must remain Admin-owned even after member restore & restart')

  // 6. Permanent purge on Hub + Host (with deleteWorkspaceFiles: false keeping folder, then true removing folder)
  const purgeRes = await req('POST', `/api/members/${qa.id}/purge`, { body: { deleteWorkspaceFiles: false } })
  assert.equal(purgeRes.status, 200)
  assert.equal(purgeRes.json.purged, true)
  assert.equal(hub.listArchivedMembersForAdmin().some(m => m.id === qa.id), false)

  isoReloaded.registerSharedSessionOwner('workbuddy:qa-purge-me', {
    ownerMemberId: qa.id,
    memberSlug: qa.workspaceFolderName,
    workspaceRoot: qaWsRoot,
    harness: 'workbuddy',
  })
  writeFileSync(join(qaWsRoot, 'keep_check.txt'), 'hello')
  const purgeKeepWs = isoReloaded.purgeMemberData(qa.id, qa.workspaceFolderName, { deleteWorkspaceFiles: false })
  assert.equal(purgeKeepWs.ok, true)
  assert.equal(purgeKeepWs.suppressedDesktopCount, 1)
  assert.equal(purgeKeepWs.purgedDshHome, true)
  assert.equal(purgeKeepWs.deletedWorkspace, false)
  assert.equal(isoReloaded.getSharedSessionOwner('workbuddy:qa-purge-me', qaWsRoot)?.deleted, true)
  assert.equal(existsSync(join(baseDshHome, 'members', qa.id)), false)
  assert.equal(existsSync(join(qaWsRoot, 'keep_check.txt')), true, 'Workspace folder preserved when deleteWorkspaceFiles=false')

  const purgeWithWs = isoReloaded.purgeMemberData(qa.id, qa.workspaceFolderName, { deleteWorkspaceFiles: true })
  assert.equal(purgeWithWs.deletedWorkspace, true)
  assert.equal(existsSync(qaWsRoot), false, 'Workspace folder removed when deleteWorkspaceFiles=true')

  // 7. Frontend MemberManagementController renders archived & orphan sections cleanly
  const ctrl = createMemberManagementController({
    getHubState: () => ({
      hosts: [{ hostId: 'mac-mini', hostName: 'Mac mini', online: true }],
      members: [],
      archivedMembers: [{ id: 'mem_arch11', name: '旧测试', archivedAt: Date.now(), sessionCount: 2, allowedHostIds: ['mac-mini'], workspaceFolderName: 'qa-arch11', sampleTitles: ['QA 彩虹页面'] }],
      orphanMembers: [{ id: 'mem_orph22', isOrphan: true, name: '已删成员 (mem_orph22)', sessionCount: 1, allowedHostIds: ['mac-mini'], sampleTitles: ['早先遗留'] }],
    }),
    getLangPref: () => 'zh',
    formatTime: () => '刚刚',
  })
  const html = ctrl.renderSettingsSubpageHtml()
  assert.ok(html.includes('data-archived-members-section="1"'))
  assert.ok(html.includes('data-archived-member-card="mem_arch11"'))
  assert.ok(html.includes('♻️ 恢复成员'))
  assert.ok(html.includes('📥 移交对话给我'))
  assert.ok(html.includes('🗑 彻底清除'))
  assert.ok(html.includes('data-orphan-member-card="mem_orph22"'))
  assert.ok(html.includes('📥 认领对话给我'))
  assert.equal(translateZhStringToEn('♻️ 恢复成员'), '♻️ Restore')
  assert.equal(translateZhStringToEn('📥 移交对话给我'), '📥 Transfer Chats to Me')
  assert.equal(translateZhStringToEn('🗑 彻底清除'), '🗑 Purge Permanently')
})

test('v1.2.28 audit regressions: heartbeat race barriers, offline queued cmd revocation, CLI move-not-copy, deleted-host orphan purge & UX/i18n', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'pa-v1228-audit-'))
  const stateFile = join(tmpRoot, 'hub-state.json')
  const baseDshHome = join(tmpRoot, 'dsh-home')
  const sharedRoot = join(tmpRoot, 'PocketAgents-Shared')

  const { hub, req } = makeHubHarness({ stateFile })
  const bob = (await req('POST', '/api/members', {
    body: {
      name: 'Bob',
      allowedHostIds: ['mac-mini'],
      allowedHarnesses: ['antigravity-ide', 'workbuddy', 'dsh'],
      permissionMode: 'sandbox_auto',
    },
  })).json.member
  const bobLogin = (await req('POST', '/api/auth/verify', { token: bob.accessPassword, body: { deviceId: 'bob-dev-1' } })).json

  // Seed online host with desktop session + pending approval + prefixed CLI session
  const cliSid = prefixMemberSessionId(bob.id, 'dsh-sess-99')
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      agentVersion: '1.2.28',
      supportsMemberIsolation: true,
      tasks: [
        { id: 'agy-ide:bob-app', harness: 'antigravity-ide', title: 'Bob 待审批任务', status: 'approval', ownerMemberId: bob.id },
        { id: cliSid, harness: 'dsh', title: 'Bob CLI 任务', status: 'idle', ownerMemberId: bob.id },
      ],
      approvals: [
        { code: 'AGY-BOB-01', agentId: 'agy-ide:bob-app', title: '运行测试', ownerMemberId: bob.id },
      ],
    },
  })

  // --- #2: Offline queued commands MUST be pruned on pause/archive/purge, and host MUST refuse disabled/removed member ---
  const qOffline = hub.queueCommand('mac-mini', {
    type: 'new_session',
    harness: 'dsh',
    prompt: 'stealth offline task',
    ownerMemberId: bob.id,
    memberSlug: bob.workspaceFolderName,
  })
  assert.equal(qOffline.ok, true)
  assert.equal(hub.hosts.get('mac-mini').commands.some(c => c.ownerMemberId === bob.id), true)
  // Pause member -> queued commands immediately pruned!
  assert.equal((await req('PATCH', `/api/members/${bob.id}`, { body: { enabled: false } })).status, 200)
  assert.equal(hub.hosts.get('mac-mini').commands.some(c => c.ownerMemberId === bob.id), false, 'Pausing member must prune queued offline commands')
  assert.equal((await req('PATCH', `/api/members/${bob.id}`, { body: { enabled: true } })).status, 200)

  // Host-side executeMemberCommand MUST reject removed/disabled member without recreating directories!
  const iso = new MemberIsolationManager({ baseDshHome, sharedWorkspacesRoot: sharedRoot })
  iso.syncAssignedMembers([{ id: bob.id, name: 'Bob', slug: bob.workspaceFolderName, enabled: false, allowedHarnesses: ['dsh'] }])
  const blockedDisabled = await iso.executeMemberCommand({
    type: 'new_session',
    harness: 'dsh',
    prompt: 'should fail',
    ownerMemberId: bob.id,
    memberSlug: bob.workspaceFolderName,
  })
  assert.equal(blockedDisabled.ok, false)
  assert.equal(blockedDisabled.statusCode, 403)
  assert.equal(existsSync(join(baseDshHome, 'members', bob.id)), false, 'Rejected disabled member must NOT create member drawer on disk')

  // --- #1 & #3 & #5b: Archive -> Transfer (with pending approval + CLI session) -> In-flight stale heartbeat race -> Restore ---
  assert.equal((await req('DELETE', `/api/members/${bob.id}`)).status, 200)
  const trRes = await req('POST', `/api/members/${bob.id}/transfer-to-admin`, { body: {} })
  assert.equal(trRes.status, 200)
  assert.equal(trRes.json.pendingCliTransferCount, 1, 'Prefixed CLI task must wait for host migration instead of exposing broken m_ ID')

  // Desktop task AND its pending approval are immediately visible to Admin, while broken m_ CLI ID is NOT exposed
  const trCmd = hub.hosts.get('mac-mini').commands.find(c => c.type === 'member_transfer_to_admin')
  assert.ok(trCmd, 'transfer-to-admin must queue member_transfer_to_admin command')
  const adminAfterTr = hub.getFullState().hosts[0].bridgeState
  assert.equal(adminAfterTr.tasks.some(t => t.id === 'agy-ide:bob-app'), true)
  assert.equal(adminAfterTr.tasks.some(t => t.id === cliSid), false, 'Admin list must NOT expose broken m_<id>__ CLI task before host migration')
  assert.equal(adminAfterTr.approvals.some(a => a.code === 'AGY-BOB-01'), true, 'Pending approval of transferred desktop task must appear in Admin approvals')

  // Simulate an in-flight STALE heartbeat arriving BEFORE host runs member_transfer_to_admin!
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    supportsCommandAck: true,
    bridgeState: {
      agentVersion: '1.2.28',
      supportsMemberIsolation: true,
      tasks: [
        { id: 'agy-ide:bob-app', harness: 'antigravity-ide', title: 'Bob 待审批任务', status: 'approval', ownerMemberId: bob.id },
        { id: cliSid, harness: 'dsh', title: 'Bob CLI 任务', status: 'idle', ownerMemberId: bob.id },
      ],
      approvals: [
        { code: 'AGY-BOB-01', agentId: 'agy-ide:bob-app', title: '运行测试', ownerMemberId: bob.id },
      ],
    },
  })
  assert.equal(hub.getFullState().hosts[0].bridgeState.tasks.some(t => t.id === 'agy-ide:bob-app'), true, 'Stale in-flight heartbeat must NOT make transferred chat vanish')
  assert.equal(hub.sessionOwners.has(`mac-mini:agy-ide:bob-app`), false, 'Stale heartbeat must NOT re-write sessionOwners during pending transfer')

  // Host completes transfer and reports post-transfer heartbeat (unowned desktop + migrated unprefixed DSH session)
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    supportsCommandAck: true,
    ackedCommandIds: [trCmd.id],
    commandResults: [{ id: trCmd.id, ok: true, type: 'member_transfer_to_admin', memberId: bob.id }],
    bridgeState: {
      agentVersion: '1.2.28',
      supportsMemberIsolation: true,
      tasks: [
        { id: 'agy-ide:bob-app', harness: 'antigravity-ide', title: 'Bob 待审批任务', status: 'idle' },
        { id: 'dsh-sess-99', harness: 'dsh', title: 'Bob CLI 任务', status: 'idle' },
      ],
      approvals: [],
    },
  })
  assert.equal((hub.hosts.get('mac-mini').pendingTransferMemberIds || []).includes(bob.id), false)
  assert.equal(hub.getFullState().hosts[0].bridgeState.tasks.some(t => t.id === 'dsh-sess-99'), true)

  // #5a: Restore Bob -> resets transferredToAdminAt=0, and Bob does NOT steal back transferred agy-ide:bob-app!
  const restoreBob = await req('POST', `/api/members/${bob.id}/restore`, { body: {} })
  assert.equal(restoreBob.status, 200)
  assert.equal(restoreBob.json.member.transferredToAdminAt, 0, 'restoreMember must clear transferredToAdminAt so a second archive never shows stale badge')
  const bobRelogin = (await req('POST', '/api/auth/verify', { token: bob.accessPassword, body: { deviceId: 'bob-dev-2' } })).json
  const bobState = (await req('GET', '/api/state', { token: bobRelogin.deviceToken })).json
  assert.equal(bobState.hosts[0].bridgeState.tasks.some(t => t.id === 'agy-ide:bob-app'), false, 'Restored member must NOT reclaim already-transferred chats')

  // --- #3a: Host CLI transfer MOVES files out of member drawer (no duplicate copy left behind!) ---
  const bobDshFile = join(baseDshHome, 'members', bob.id, 'sessions', 'proj_b', 'sess-99.json')
  mkdirSync(join(baseDshHome, 'members', bob.id, 'sessions', 'proj_b'), { recursive: true })
  writeFileSync(bobDshFile, JSON.stringify({ id: 'sess-99' }))
  const moveOut = iso.transferMemberSessionsToAdmin(bob.id, bob.workspaceFolderName)
  assert.equal(moveOut.ok, true)
  assert.equal(existsSync(join(baseDshHome, 'sessions', 'proj_b', 'sess-99.json')), true, 'Moved CLI session must exist in Admin home')
  assert.equal(existsSync(bobDshFile), false, 'Moved CLI session must be removed from member drawer so restore never creates duplicate copies')

  // --- #1c: Purge member -> persisted purgedMemberIds prevents stale/reconnecting heartbeat from resurrecting orphan card ---
  assert.equal((await req('DELETE', `/api/members/${bob.id}`)).status, 200)
  assert.equal((await req('POST', `/api/members/${bob.id}/purge`, { body: {} })).status, 200)
  await hub.persist()
  const hubAfterRestart = new HubCore({ stateFile, tokenSecret: ADMIN_TOKEN })
  await hubAfterRestart.init()
  hubAfterRestart.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      agentVersion: '1.2.28',
      supportsMemberIsolation: true,
      tasks: [{ id: 'agy-ide:bob-ghost', harness: 'antigravity-ide', title: 'Ghost', status: 'idle', ownerMemberId: bob.id }],
      approvals: [],
    },
  })
  assert.equal(hubAfterRestart.listOrphanMembersForAdmin().some(o => o.id === bob.id), false, 'Purged member must NEVER resurrect as orphan card on stale/reconnecting heartbeat')
  assert.equal(hubAfterRestart.sessionOwners.has('mac-mini:agy-ide:bob-ghost'), false)

  // --- #4: Orphan sessionOwners from an already-deleted/unbound host can be purged cleanly (no 404!) & removeHost cleans sessionOwners ---
  hub.sessionOwners.set('ghost-deleted-host:agy-ide:old1', 'mem_aabbccdd')
  assert.equal(hub.listOrphanMembersForAdmin().some(o => o.id === 'mem_aabbccdd'), true)
  const purgeOrphanUnbound = await req('POST', '/api/members/mem_aabbccdd/purge', { body: {} })
  assert.equal(purgeOrphanUnbound.status, 200, 'Purging orphan from already-removed host must succeed instead of 404')
  assert.equal(hub.listOrphanMembersForAdmin().some(o => o.id === 'mem_aabbccdd'), false)

  hub.sessionOwners.set('mac-mini:agy-ide:cleanup-on-remove', 'mem_11223344')
  hub.removeHost('mac-mini')
  assert.equal(hub.sessionOwners.has('mac-mini:agy-ide:cleanup-on-remove'), false, 'removeHost must clean sessionOwners for deleted host')

  // --- #5d: EN i18n translations for new badge labels, orphan names & EN confirm prompts ---
  assert.equal(translateZhStringToEn('已删成员 (mem_aabbcc)'), 'Deleted member (mem_aabbcc)')
  assert.equal(translateZhStringToEn('2 位成员 · 1 归档'), '2 members · 1 archived')
  assert.equal(translateZhStringToEn('3 项归档待处理'), '3 archived')
  const seenConfirms = []
  const enCtrl = createMemberManagementController({
    getHubState: () => ({ hosts: [], members: [], archivedMembers: [], orphanMembers: [] }),
    getLangPref: () => 'en',
    confirmFn: msg => { seenConfirms.push(msg); return false },
  })
  await enCtrl.deleteMemberAction('mem_x1', 'Alice')
  await enCtrl.transferMemberToAdminAction('mem_x1', 'Alice')
  await enCtrl.purgeMemberAction('mem_x1', 'Alice', 'alice-1')
  assert.equal(seenConfirms.length, 3)
  assert.ok(seenConfirms.every(m => !/[\u4e00-\u9fff]/.test(m)), `EN confirm dialogs must not contain Chinese: ${seenConfirms.join(' | ')}`)
})

test('Member sessions stay visible despite Admin sessionSyncPolicy limit=0 and member editor flags uninstalled harnesses', async () => {
  const hub = new HubCore({ tokenSecret: 'adm-secret-sync-exempt' })
  // Admin hides codex & claude from Admin's own view
  hub.setSessionSyncPolicy({
    harnessLimits: { 'antigravity-ide': 20, dsh: 5, workbuddy: 5, codex: 0, claude: 0, doubao: 0 },
  })
  const created = hub.createMember({
    name: 'Family',
    allowedHostIds: ['mac-mini'],
    allowedHarnesses: ['codex', 'claude', 'antigravity-ide', 'workbuddy'],
  })
  assert.equal(created.ok, true)
  const mem = hub.getActiveMember(created.member.id)

  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      agentVersion: '1.2.30',
      supportsMemberIsolation: true,
      tasks: [
        { id: 'codex:admin-1', harness: 'codex', title: 'Admin Codex', status: 'idle', updatedAt: Date.now() - 1000 },
        { id: `m_${mem.id}__codex:fam-1`, harness: 'codex', title: 'Family Codex', status: 'idle', ownerMemberId: mem.id, updatedAt: Date.now() - 500 },
        { id: `m_${mem.id}__claude:fam-2`, harness: 'claude', title: 'Family Claude', status: 'idle', ownerMemberId: mem.id, updatedAt: Date.now() - 200 },
      ],
      approvals: [],
    },
  })

  const adminTasks = hub.getFullState().hosts[0].bridgeState.tasks
  assert.equal(adminTasks.some(t => t.id === 'codex:admin-1'), false, 'Admin personal limit=0 still hides Admin idle codex task')
  const memberTasks = hub.getFullStateForMember(mem).hosts[0].bridgeState.tasks
  assert.equal(memberTasks.some(t => t.id === `m_${mem.id}__codex:fam-1`), true, 'Member idle codex task must NOT be wiped by Admin limit=0')
  assert.equal(memberTasks.some(t => t.id === `m_${mem.id}__claude:fam-2`), true, 'Member idle claude task must NOT be wiped by Admin limit=0')

  const editorBody = { innerHTML: '' }
  const editorTitle = { textContent: '' }
  const editorCtrl = createMemberManagementController({
    getHubState: () => ({
      hosts: [{
        hostId: 'mac-mini',
        hostName: 'Mac mini',
        online: true,
        activelyConnected: true,
        bridgeState: {
          antigravityStatus: { mode: 'connect-rpc', hasLiveRpc: true },
          harnesses: [
            { id: 'codex', installed: false, hasBinary: false, capabilities: { canCreateSession: false } },
            { id: 'workbuddy', installed: true, hasBinary: true, capabilities: { canCreateSession: true } },
            { id: 'claude', installed: false, hasBinary: false, capabilities: { canCreateSession: false } },
          ],
        },
      }],
      members: [{
        id: mem.id,
        name: 'Family',
        enabled: true,
        allowedHostIds: ['mac-mini'],
        allowedHarnesses: ['antigravity-ide', 'codex', 'claude'],
        permissionMode: 'sandbox_auto',
      }],
    }),
    documentRef: {
      getElementById: id => (id === 'memberEditorBody' ? editorBody : id === 'memberEditorTitle' ? editorTitle : null),
    },
  })
  editorCtrl.openMemberEditorSheet(mem.id)
  assert.match(editorBody.innerHTML, /Codex.*\(未安装\)/, 'Member editor must mark uninstalled Codex')
  assert.match(editorBody.innerHTML, /Claude Code.*\(未安装\)/, 'Member editor must mark uninstalled Claude')
  assert.match(editorBody.innerHTML, /⚠️ 所选电脑均未安装：Claude Code、Codex/, 'Member editor must warn when checked tools are uninstalled')
})
