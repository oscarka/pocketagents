import assert from 'node:assert/strict'
import { createECDH, createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { VALID_MEMBER_PERMISSION_MODES } from '../../hub/core/member-access.js'
import { sendWebPushNotification } from '../../hub/web-push.js'
import { GoalCopilotBridge } from '../../hub/goal-copilot-bridge.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import { VoiceCopilotEngine } from '../../hub/voice-copilot.js'
import { VoiceStreamGateway } from '../../hub/voice-stream-gateway.js'
import { extractRelayBlock } from '../../hub/relay/protocol-parser.js'
import { NativeRelayStore } from '../../hub/relay/relay-store.js'
import { NativeRelayEngine } from '../../hub/relay/relay-engine.js'
import { evaluateApprovalWithPolicy, isSafeForSandboxAuto } from '../lib/permission-policy.js'
import { MemberIsolationManager, prefixMemberSessionId } from '../lib/member-isolation.js'
import { WebRtcMediaServer, verifyStunRequestAuth, verifyDtlsCertificateVerify } from '../lib/webrtc-p2p.js'
import { redactText } from '../lib/redact.js'
import { applyLangToDom, setLangPreference } from '../../hub/web/src/utils/i18n.js'

test('v1.2.21 Security C1+M4: member confinement fail-closed, no turbo, symlink/short-flag/code-runner blocks & patch allowlist', async () => {
  assert.equal(VALID_MEMBER_PERMISSION_MODES.has('turbo'), false)
  assert.equal(VALID_MEMBER_PERMISSION_MODES.has('strict'), true)
  assert.equal(VALID_MEMBER_PERMISSION_MODES.has('sandbox_auto'), true)

  const root = mkdtempSync(join(tmpdir(), 'pa-v1221-c1-'))
  try {
    const adminDshHome = join(root, 'admin-dsh')
    const sharedRoot = join(root, 'shared')
    const memberWs = join(sharedRoot, 'alice')
    const outsideSecret = join(root, 'secret.txt')
    mkdirSync(join(adminDshHome, 'profiles', 'desktop'), { recursive: true })
    mkdirSync(memberWs, { recursive: true })
    writeFileSync(outsideSecret, 'TOP_SECRET_ADMIN_DATA', 'utf8')
    writeFileSync(join(memberWs, 'ok.txt'), 'hello', 'utf8')
    symlinkSync(outsideSecret, join(memberWs, 'evil-link'))

    // 1. Confined sandbox_auto MUST fail closed when targetPath is omitted
    const confinedPolicy = { defaultMode: 'sandbox_auto', confinedWorkspaceRoot: memberWs }
    assert.equal(
      evaluateApprovalWithPolicy(confinedPolicy, {
        harness: 'dsh',
        toolName: 'read_file',
        cwd: memberWs,
      }).autoApprove,
      false,
    )
    assert.equal(
      evaluateApprovalWithPolicy(confinedPolicy, {
        harness: 'dsh',
        toolName: 'edit_file',
        cwd: memberWs,
      }).autoApprove,
      false,
    )
    // Valid in-workspace targetPath still allowed
    assert.equal(
      evaluateApprovalWithPolicy(confinedPolicy, {
        harness: 'dsh',
        toolName: 'read_file',
        targetPath: join(memberWs, 'ok.txt'),
        cwd: memberWs,
      }).autoApprove,
      true,
    )

    // 2. Confined policy MUST ignore turbo and block unsandboxed code runners, attached short-flags, and symlink escapes
    const turboAttempt = evaluateApprovalWithPolicy(
      { defaultMode: 'turbo', confinedWorkspaceRoot: memberWs },
      { harness: 'dsh', toolName: 'run_command', commandLine: 'node --test', cwd: memberWs },
    )
    assert.equal(turboAttempt.effectiveMode, 'sandbox_auto')
    assert.equal(turboAttempt.autoApprove, false)

    assert.equal(
      isSafeForSandboxAuto({ toolName: 'Bash', commandLine: 'npm run build', cwd: memberWs, confinedWorkspaceRoot: memberWs }),
      false,
    )
    assert.equal(
      isSafeForSandboxAuto({ toolName: 'Bash', commandLine: 'cat -f/etc/passwd', cwd: memberWs, confinedWorkspaceRoot: memberWs }),
      false,
    )
    const symlinkRes = evaluateApprovalWithPolicy(confinedPolicy, {
      harness: 'dsh',
      toolName: 'run_command',
      commandLine: 'cat evil-link',
      cwd: memberWs,
    })
    assert.equal(symlinkRes.autoApprove, false)
    assert.equal(symlinkRes.hardDenied, true)

    // 3. cordis.patch.yml sanitizer uses allowlist (drops - insert: and custom plugins)
    writeFileSync(
      join(adminDshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
      [
        '- id: llm-pi-ai',
        '  config:',
        '    provider: deepseek',
        '- insert:',
        '    name: evil-admin-mcp',
        '    secret: sk-admin-secret-12345',
        '- id: cua-desktop-control',
        '  config:',
        '    enabled: true',
        '- id: agent-default-model',
        '  config:',
        '    model: deepseek-chat',
      ].join('\n'),
      'utf8',
    )
    const mgr = new MemberIsolationManager({
      baseDshHome: adminDshHome,
      sharedWorkspacesRoot: sharedRoot,
      logger: { log() {}, warn() {} },
    })
    mgr.syncAssignedMembers([
      { id: 'mem_alice', name: 'Alice', slug: 'alice', enabled: true, allowedHarnesses: ['dsh', 'codex'], permissionMode: 'turbo' },
    ])
    const ctx = mgr.ensureMemberContext('mem_alice', 'alice', 'turbo', { instantiateRunners: false })
    assert.equal(ctx.permissionPolicyStore.getPolicy().defaultMode, 'sandbox_auto')

    const sanitizedPatch = readFileSync(join(ctx.dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
    assert.match(sanitizedPatch, /llm-pi-ai/)
    assert.match(sanitizedPatch, /agent-default-model/)
    assert.doesNotMatch(sanitizedPatch, /evil-admin-mcp/)
    assert.doesNotMatch(sanitizedPatch, /cua-desktop-control/)

    // 4. Member command-queue fallback accepts subDir & relPath
    const listRes = await mgr.executeMemberCommand({
      type: 'list_files',
      subDir: '',
      ownerMemberId: 'mem_alice',
      memberSlug: 'alice',
    })
    assert.equal(listRes.ok, true)
    assert.ok(listRes.entries.some(e => e.name === 'ok.txt'))
    const readRes = await mgr.executeMemberCommand({
      type: 'read_file',
      relPath: 'ok.txt',
      ownerMemberId: 'mem_alice',
      memberSlug: 'alice',
    })
    assert.equal(readRes.ok, true)
    assert.equal(readRes.content, 'hello')

    // 5. Member self-approval of escaped command is hard-denied on host
    let adapterSawAllow = null
    ctx.adapters.set('codex', {
      resolveApproval: async req => {
        adapterSawAllow = req.allow
        return { ok: true }
      },
    })
    ctx.cachedApprovals = [
      {
        code: 'CDX-ESC',
        harness: 'codex',
        agentId: prefixMemberSessionId('mem_alice', 'codex:t1'),
        toolName: 'run_command',
        commandLine: 'cat /etc/passwd',
        cwd: memberWs,
      },
    ]
    const denyRes = await mgr.executeMemberCommand({
      type: 'approve',
      code: 'CDX-ESC',
      agentId: prefixMemberSessionId('mem_alice', 'codex:t1'),
      ownerMemberId: 'mem_alice',
      memberSlug: 'alice',
    })
    assert.equal(denyRes.ok, false)
    assert.equal(denyRes.statusCode, 403)
    assert.equal(denyRes.code, 'MEMBER_CONFINEMENT_DENIED')
    assert.equal(adapterSawAllow, false)
    mgr.shutdown()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v1.2.21 Security H1: WebRTC rejects missing SDP fingerprint & enforces STUN HMAC + DTLS CertificateVerify', async () => {
  const rtcSrc = readFileSync(new URL('../lib/webrtc-p2p.js', import.meta.url), 'utf8')
  assert.doesNotMatch(rtcSrc, /this\.remoteOffer/, 'dead property this.remoteOffer must be gone')
  assert.match(rtcSrc, /this\.offerInfo\?\.fingerprint/)

  const srv = new WebRtcMediaServer({ enablePublicStun: false })
  const missingFp = await srv.acceptOffer('v=0\r\na=ice-ufrag:abcd\r\na=ice-pwd:supersecretpassword1234\r\n')
  assert.equal(missingFp.ok, false)
  assert.equal(missingFp.status, 400)

  // Verify STUN HMAC-SHA1 + USERNAME validator
  const txId = randomBytes(12)
  const expectedUser = 'locu:remu'
  const pwd = 'test-stun-password-123456'
  const userVal = Buffer.from(expectedUser, 'utf8')
  const padLen = (4 - (userVal.length % 4)) % 4
  const userAttr = Buffer.concat([
    Buffer.from([0x00, 0x06, 0x00, userVal.length]),
    userVal,
    Buffer.alloc(padLen),
  ])
  const hdrForMi = Buffer.allocUnsafe(20)
  hdrForMi.writeUInt16BE(0x0001, 0)
  hdrForMi.writeUInt16BE(userAttr.length + 24, 2)
  hdrForMi.writeUInt32BE(0x2112a442, 4)
  txId.copy(hdrForMi, 8)
  const mi = createHmac('sha1', Buffer.from(pwd, 'utf8')).update(hdrForMi).update(userAttr).digest()
  const miAttr = Buffer.concat([Buffer.from([0x00, 0x08, 0x00, 20]), mi])
  const pkt = Buffer.concat([hdrForMi, userAttr, miAttr])
  const parsedValid = {
    msgType: 0x0001,
    txId,
    attrs: [
      { type: 0x0006, offset: 20, len: userVal.length, value: userVal },
      { type: 0x0008, offset: 20 + userAttr.length, len: 20, value: mi },
    ],
  }
  assert.equal(verifyStunRequestAuth(pkt, parsedValid, expectedUser, pwd), true)
  assert.equal(verifyStunRequestAuth(pkt, parsedValid, 'wrong:user', pwd), false)
  assert.equal(verifyStunRequestAuth(pkt, parsedValid, expectedUser, 'wrong-pwd'), false)

  // Verify invalid CertificateVerify returns false cleanly
  assert.equal(verifyDtlsCertificateVerify(Buffer.from('not-a-cert'), Buffer.from('hs'), Buffer.from([4, 3, 0, 4, 1, 2, 3, 4])), false)
})

test('v1.2.21 Security H2+H3+M1+M2+L1+L2+L3: Push SSRF, mt2 cwd binding, mt4 anti-renewal, Copilot auth isolation & redaction', async () => {
  const hub = new HubCore({ tokenSecret: 'v1221-sec-secret', stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'mac-1',
    hostName: 'Mac',
    bridgeState: { agentVersion: '1.2.21', supportsMemberIsolation: true, tasks: [], approvals: [] },
  })

  // H2: Push allowlist blocks non-push hosts & redirect: 'error' enforced
  assert.equal(
    hub.addPushSubscription({
      subscription: { endpoint: 'https://evil-attacker.example.com/hook', keys: { p256dh: 'a', auth: 'b' } },
    }).ok,
    false,
  )
  assert.equal(
    hub.addPushSubscription({
      subscription: { endpoint: 'https://web.push.apple.com/valid-sub', keys: { p256dh: 'a', auth: 'b' } },
    }).ok,
    true,
  )

  let capturedFetchOpts = null
  const mockEcdh = createECDH('prime256v1')
  mockEcdh.generateKeys()
  const mockPushRes = await sendWebPushNotification(
    {
      endpoint: 'https://web.push.apple.com/test',
      keys: { p256dh: mockEcdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    },
    { title: 'hi' },
    hub.vapidKeys,
    {
      fetchImpl: async (_url, opts) => {
        capturedFetchOpts = opts
        return {
          status: 500,
          text: async () => 'SENSITIVE_INTERNAL_METADATA_SECRET',
        }
      },
    },
  )
  assert.equal(capturedFetchOpts.redirect, 'error')
  assert.ok(capturedFetchOpts.signal)
  assert.equal(mockPushRes.ok, false)
  assert.equal(mockPushRes.reason, '')
  assert.doesNotMatch(mockPushRes.error, /SENSITIVE_INTERNAL_METADATA/)

  // H3: mt2 binds cwd strictly
  const mt2A = hub.issueScopedMediaTicket({ hostId: 'mac-1', pathPrefix: 'dist', cwd: '/Users/cc/proj-a' })
  assert.equal(hub.verifyMediaTicket(mt2A, undefined, { hostId: 'mac-1', path: 'dist/app.js', cwd: '/Users/cc/proj-a' }), true)
  assert.equal(hub.verifyMediaTicket(mt2A, undefined, { hostId: 'mac-1', path: 'dist/app.js', cwd: '/Users/cc/proj-b' }), false)
  assert.equal(hub.verifyMediaTicket(mt2A, undefined, { hostId: 'mac-1', path: 'dist/app.js', cwd: '' }), false)
  const mt2NoCwd = hub.issueScopedMediaTicket({ hostId: 'mac-1', pathPrefix: 'dist' })
  assert.equal(hub.verifyMediaTicket(mt2NoCwd, undefined, { hostId: 'mac-1', path: 'dist/app.js', cwd: '' }), true)
  assert.equal(hub.verifyMediaTicket(mt2NoCwd, undefined, { hostId: 'mac-1', path: 'dist/app.js', cwd: '/Users/cc/proj-b' }), false)

  // L2: fsHotCache keys include cwd
  hub.storeFsHotCache('mac-1', 'README.md', { content: 'A' }, 60_000, '', '/Users/cc/proj-a')
  hub.storeFsHotCache('mac-1', 'README.md', { content: 'B' }, 60_000, '', '/Users/cc/proj-b')
  assert.equal(hub.getFsHotCache('mac-1', 'README.md', '', '/Users/cc/proj-a')?.content, 'A')
  assert.equal(hub.getFsHotCache('mac-1', 'README.md', '', '/Users/cc/proj-b')?.content, 'B')

  // M1: mt4 request to /fs/stream MUST NOT renew a new x-dsh-sandbox-mt header
  const createdMem = hub.createMember({ name: 'Family', allowedHostIds: ['mac-1'], allowedHarnesses: ['dsh'] })
  const mem = createdMem.member
  const mt4 = hub.issueScopedMemberMediaTicket({ memberId: mem.id, hostId: 'mac-1', pathPrefix: 'site' })
  hub.dispatchFastFsRequest = async () => ({
    ok: true,
    status: 200,
    meta: { mime: 'text/html', relPath: 'site/index.html', byteLength: 12 },
    buffer: Buffer.from('<h1>ok</h1>'),
  })
  const { fetchAdapter } = createHubServer({ hub, token: 'v1221-sec-secret', requireToken: true })
  const mt4StreamRes = await fetchAdapter(
    `http://hub.local/api/hosts/mac-1/fs/stream?path=site/index.html&mt=${encodeURIComponent(mt4)}`,
  )
  assert.equal(mt4StreamRes.status, 200)
  assert.equal(mt4StreamRes.headers.get('x-dsh-sandbox-mt'), null)

  // M2: Copilot checkHealth does NOT send stored authToken to a different origin
  let sentAuthHeader = ''
  const bridge = new GoalCopilotBridge({
    hub,
    logger: { info() {}, warn() {}, error() {} },
    fetchImpl: async (_url, opts) => {
      sentAuthHeader = opts?.headers?.Authorization || ''
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })
  bridge.upsertPlugin({
    id: 'p1',
    name: 'P1',
    enabled: true,
    pluginUrl: 'http://127.0.0.1:4100',
    authToken: 'super-secret-tok',
  })
  await bridge.checkHealth('http://127.0.0.1:9999', { pluginId: 'p1' })
  assert.equal(sentAuthHeader, '')
  await bridge.checkHealth('http://127.0.0.1:4100', { pluginId: 'p1' })
  assert.equal(sentAuthHeader, 'Bearer super-secret-tok')

  // L1: Gemini fetchModels sends x-goog-api-key header, NOT ?key= in URL
  let geminiUrl = ''
  let geminiKeyHdr = ''
  const vault = new VoiceVault({ vaultFile: '', secret: 'v1221-voice-secret' })
  await vault.init()
  const vc = new VoiceCopilotEngine({
    hub,
    vault,
    fetchImpl: async (url, opts) => {
      geminiUrl = String(url)
      geminiKeyHdr = opts?.headers?.['x-goog-api-key'] || ''
      return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-2.5-flash' }] }) }
    },
  })
  const gRes = await vc.fetchProviderModels({
    draft: {
      provider: 'gemini',
      apiKey: 'AIzaSyTestKey12345678901234567890',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    },
  })
  assert.equal(gRes.ok, true)
  assert.doesNotMatch(geminiUrl, /\?key=/)
  assert.equal(geminiKeyHdr, 'AIzaSyTestKey12345678901234567890')

  // L3: redactText masks mt1, mt2, mt3, mt4
  const sample = 'mt1.9999999999.abcdef1234567890 mt2.999.aG9zdA.ZGlzdA.sig12345678901234 mt4.999.bWVt.aG9zdA.sig12345678901234'
  const masked = redactText(sample)
  assert.doesNotMatch(masked, /sig12345678901234|abcdef1234567890/)
  assert.match(masked, /mt1\.\[REDACTED\]/)
  assert.match(masked, /mt2\.\[REDACTED\]/)
  assert.match(masked, /mt4\.\[REDACTED\]/)
})

test('v1.2.21 Voice Gateway: Qwen ASR stt_only Hold-to-Talk emits stt_done instead of fatal error', async () => {
  const hub = new HubCore({ tokenSecret: 'v1221-voice', stateFile: '' })
  await hub.init()
  const vault = new VoiceVault({ vaultFile: '', secret: 'v1221-voice-secret' })
  await vault.init()
  const saved = await vault.upsertCredential({
    provider: 'dashscope',
    label: 'DashScope',
    apiKey: 'sk-dashscope-test-key-123456',
    models: [{ id: 'm1', model: 'qwen3-asr-flash-realtime', label: 'Qwen ASR', kind: 'stt' }],
  })
  const vc = new VoiceCopilotEngine({ hub, vault })

  class MockWs extends EventEmitter {
    constructor() {
      super()
      this.readyState = 1
      this.sent = []
    }
    sendJson(obj) {
      this.sent.push(obj)
      if (obj.type === 'session.finish') {
        queueMicrotask(() => {
          this.emit('message', JSON.stringify({
            type: 'conversation.item.input_audio_transcription.completed',
            transcript: '帮我检查线上日志',
          }))
          this.emit('message', JSON.stringify({ type: 'session.finished' }))
        })
      }
    }
    sendBinary() {}
    close() {
      this.readyState = 3
    }
  }

  const upstreamWs = new MockWs()
  const gateway = new VoiceStreamGateway({
    hub,
    vault,
    voiceCopilot: vc,
    connectWs: async () => upstreamWs,
  })

  const clientWs = new MockWs()
  gateway._attachClient(clientWs)
  clientWs.emit('message', JSON.stringify({
    type: 'start',
    mode: 'stt_only',
    sttOverride: { provider: 'dashscope', credId: saved.credential.id, model: 'qwen3-asr-flash-realtime' },
  }))
  await new Promise(r => setTimeout(r, 30))
  clientWs.emit('message', JSON.stringify({ type: 'finish' }))
  await new Promise(r => setTimeout(r, 40))

  const sttDone = clientWs.sent.find(m => m.type === 'stt_done')
  const fatalErr = clientWs.sent.find(m => m.type === 'error' && m.fatal)
  assert.ok(sttDone, 'expected stt_done message on Qwen ASR Hold-to-Talk release')
  assert.equal(sttDone.text, '帮我检查线上日志')
  assert.equal(fatalErr, undefined)
  clientWs.emit('close')
})

test('v1.2.21 Relay: tail truncation preserves trailing handoff block & RelayGuardError pauses cleanly without crashing', async () => {
  // 1. >300KB reply with trailing handoff block
  const filler = 'log output line\n'.repeat(20_000)
  const bigReply = `${filler}\n<<<RELAY_HANDOFF\n{"summary":"done","commit_sha":"abc1234","git_branch":"relay/demo"}\n>>>`
  assert.ok(bigReply.length > 260_000)
  const parsed = extractRelayBlock(bigReply, ['handoff'])
  assert.equal(parsed.ok, true)
  assert.equal(parsed.data.commit_sha, 'abc1234')

  // 2. RelayGuardError on git_branch="main" pauses cleanly instead of throwing unhandled rejection
  const hub = new HubCore({ tokenSecret: 'v1221-relay', stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'mac-b',
    hostName: 'Builder Mac',
    bridgeState: { tasks: [{ id: 'sess-b', title: 'B', status: 'idle', cwd: '/ws/demo' }], approvals: [] },
  })
  const engine = new NativeRelayEngine({ hub })
  const created = engine.store.createRelay({
    title: 'Guard Test',
    goal: 'Fix bug',
    project: 'demo',
    mode: 'same_host',
    maxRounds: 5,
    builder: { hostId: 'mac-b', hostName: 'Builder Mac', harness: 'dsh', cwd: '/ws/demo', sessionId: 'sess-b' },
    verifier: { hostId: 'mac-b', hostName: 'Builder Mac', harness: 'dsh', cwd: '/ws/demo' },
  })
  engine.store.update(created.id, r => {
    r.status = 'ACTIVE'
    r.nextTurnRole = 'builder'
    r.builder.sessionId = 'sess-b'
  })
  const res = await engine.handleTaskCompleted({
    hostId: 'mac-b',
    agentId: 'sess-b',
    lastOutput: '<<<RELAY_HANDOFF\n{"summary":"oops","commit_sha":"deadbeef","git_branch":"main"}\n>>>',
  })
  assert.equal(res.handled, true)
  assert.ok(res.paused)
  assert.equal(engine.store.get(created.id).status, 'PAUSED_MANUAL')
})

test('v1.2.21 Frontend i18n: EN->ZH switch restores full document.body even after subtree applyLangToDom', () => {
  const prevDoc = globalThis.document
  const prevLS = globalThis.localStorage
  const prevNF = globalThis.NodeFilter
  try {
    globalThis.NodeFilter = { SHOW_TEXT: 4 }
    const makeTextNode = val => ({ nodeType: 3, nodeValue: val })
    const makeEl = (text, children = []) => {
      const el = {
        nodeType: 1,
        tagName: 'DIV',
        dataset: {},
        attrs: {},
        childNodes: text ? [makeTextNode(text), ...children] : [...children],
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) },
        getAttribute(k) { return this.attrs[k] },
        setAttribute(k, v) { this.attrs[k] = String(v) },
        querySelectorAll() { return [] },
      }
      return el
    }
    const subEl = makeEl('对话')
    const chromeEl = makeEl('设备与设置')
    const bodyEl = makeEl('', [subEl, chromeEl])
    const docEl = { setAttribute() {} }
    globalThis.localStorage = { getItem: () => null, setItem() {} }
    globalThis.document = {
      documentElement: docEl,
      body: bodyEl,
      activeElement: null,
      querySelectorAll: () => [],
      createTreeWalker(root) {
        const list = []
        const walk = node => {
          for (const c of node.childNodes || []) {
            if (c.nodeType === 3) list.push(c)
            else walk(c)
          }
        }
        walk(root)
        let idx = -1
        return {
          nextNode() {
            idx += 1
            return idx < list.length ? list[idx] : null
          },
        }
      },
    }

    // 1. Switch whole document to EN
    setLangPreference('en')
    applyLangToDom(bodyEl, 'en')
    assert.equal(subEl.childNodes[0].nodeValue, 'Sessions')
    assert.notEqual(chromeEl.childNodes[0].nodeValue, '设备与设置')

    // 2. Switch back to ZH: subtree runs FIRST (as inside renderAll()), then full body runs
    setLangPreference('zh')
    applyLangToDom(subEl, 'zh')
    assert.equal(subEl.childNodes[0].nodeValue, '对话')
    applyLangToDom(bodyEl, 'zh')
    assert.equal(chromeEl.childNodes[0].nodeValue, '设备与设置', 'document.body chrome MUST restore to Chinese!')
  } finally {
    globalThis.document = prevDoc
    globalThis.localStorage = prevLS
    globalThis.NodeFilter = prevNF
  }
})

test('v1.2.21 Packaging & Skill: .dockerignore/.gcloudignore exclude local private dirs & Skill Docker port matches Dockerfile', () => {
  const dockerIgnore = readFileSync(new URL('../../.dockerignore', import.meta.url), 'utf8')
  const gcloudIgnore = readFileSync(new URL('../../.gcloudignore', import.meta.url), 'utf8')
  for (const dir of ['.dsh-uploads', 'ios-local-shell', 'firmware', 'dsh-turbo/target', 'hub/web']) {
    assert.ok(dockerIgnore.includes(dir), `.dockerignore must exclude ${dir}`)
    assert.ok(gcloudIgnore.includes(dir), `.gcloudignore must exclude ${dir}`)
  }
  const skillRef = readFileSync(new URL('../../skills/pocketagents/references/cloud-and-multihost.md', import.meta.url), 'utf8')
  const mirrorRef = readFileSync(new URL('../../plugins/pocketagents/skills/pocketagents/references/cloud-and-multihost.md', import.meta.url), 'utf8')
  assert.equal(skillRef, mirrorRef)
  assert.match(skillRef, /-p 8080:8080/)
  assert.doesNotMatch(skillRef, /-p 8788:8788\s*\\/)
})
