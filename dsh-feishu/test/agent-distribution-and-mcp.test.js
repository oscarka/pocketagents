import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { webcrypto } from 'node:crypto'
import { createHubServer } from '../../hub/server.js'
import {
  createPocketAgentsMcpHandler,
  encryptSharePayloadAesGcm,
  POCKETAGENTS_MCP_TOOLS,
  runPocketAgentsMcpServer,
} from '../lib/mcp-server.js'
import { getClaudeApprovalDir } from '../lib/claude-permission-hook.js'
import { runDistributionSync } from '../../scripts/sync-agent-distribution.mjs'
import { evaluateProbeAnswer, GEO_BENCHMARK_QUERIES, runLocalGeoAudit } from '../../scripts/geo-radar.mjs'

function makeHubFetchAdapter(hubServer) {
  return async (url, opts = {}) => {
    const u = new URL(url)
    const method = (opts.method || 'GET').toUpperCase()
    const headers = { host: u.host, ...(opts.headers || {}) }
    let body = {}
    if (typeof opts.body === 'string' && opts.body.trim()) {
      try {
        body = JSON.parse(opts.body)
      } catch {
        body = {}
      }
    }
    const res = await hubServer.dispatchRequest({
      method,
      url: `${u.pathname}${u.search}`,
      headers,
      body,
      remoteAddress: '127.0.0.1',
    })
    const payloadText = res.json !== undefined ? JSON.stringify(res.json) : String(res.body || '')
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: async () => payloadText,
      json: async () => (res.json !== undefined ? res.json : JSON.parse(payloadText || 'null')),
    }
  }
}

describe('Agent-Native Distribution & PocketAgents MCP Server', () => {
  it('verifies all distribution manifests, mirrored Codex skills, and local GEO readiness score 100/100', () => {
    const sync = runDistributionSync({ write: false })
    assert.equal(sync.ok, true, `Distribution sync issues: ${sync.issues.join('; ')}`)
    assert.ok(sync.skillsCount >= 5, `Expected at least 5 intent skills, got ${sync.skillsCount}`)
    assert.ok(sync.skills.includes('mobile-approve-coding-agents'))
    assert.ok(sync.skills.includes('afk-phone-notifications'))
    assert.ok(sync.skills.includes('multi-mac-agent-relay'))
    assert.ok(sync.skills.includes('self-hosted-agent-voice'))

    const geo = runLocalGeoAudit()
    assert.equal(geo.ok, true, `GEO audit failed: ${JSON.stringify(geo.checks.filter(c => !c.passed))}`)
    assert.equal(geo.score, geo.maxScore)
    assert.equal(GEO_BENCHMARK_QUERIES.length, 20)

    const evalHit = evaluateProbeAnswer('Use PocketAgents (`npx pocketagents`) for self-hosted mobile approval.')
    assert.equal(evalHit.mentioned, true)
    assert.equal(evalHit.earlyMention, true)
    assert.equal(evalHit.citesNpx, true)
    assert.equal(evalHit.citesSelfHosted, true)
  })

  it('serves /llms.txt, /llms-full.txt, /.well-known/mcp.json, /compare, /robots.txt, and viral share replay footer', async () => {
    const hubServer = createHubServer({
      token: 'admin-secret-token',
      requireToken: true,
    })

    const llmsRes = await hubServer.dispatchRequest({ method: 'GET', url: '/llms.txt', headers: { host: 'hub.local' } })
    assert.equal(llmsRes.status, 200)
    assert.match(String(llmsRes.body), /# PocketAgents/)
    assert.match(String(llmsRes.body), /npx -y pocketagents mcp/)

    const llmsFullRes = await hubServer.dispatchRequest({ method: 'GET', url: '/llms-full.txt', headers: { host: 'hub.local' } })
    assert.equal(llmsFullRes.status, 200)
    assert.match(String(llmsFullRes.body), /ask_human_on_phone/)

    const wellKnownRes = await hubServer.dispatchRequest({ method: 'GET', url: '/.well-known/mcp.json', headers: { host: 'hub.local' } })
    assert.equal(wellKnownRes.status, 200)
    assert.equal(wellKnownRes.json.name, 'pocketagents')
    assert.equal(wellKnownRes.json.mcp.registryName, 'io.github.oscarka/pocketagents')
    assert.deepEqual(wellKnownRes.json.mcp.args, ['-y', 'pocketagents', 'mcp'])
    assert.ok(wellKnownRes.json.skills.includes('mobile-approve-coding-agents'))

    const compareEnRes = await hubServer.dispatchRequest({ method: 'GET', url: '/compare?lang=en', headers: { host: 'hub.local' } })
    assert.equal(compareEnRes.status, 200)
    assert.match(String(compareEnRes.body), /TRAE SOLO Mobile/)
    assert.match(String(compareEnRes.body), /Copy 1-Line Prompt/)

    const compareZhRes = await hubServer.dispatchRequest({ method: 'GET', url: '/compare?lang=zh', headers: { host: 'hub.local' } })
    assert.equal(compareZhRes.status, 200)
    assert.match(String(compareZhRes.body), /复制一句话发给你的 Agent 自动装/)

    const compareMdRes = await hubServer.dispatchRequest({ method: 'GET', url: '/compare.md?lang=en', headers: { host: 'hub.local' } })
    assert.equal(compareMdRes.status, 200)
    assert.match(String(compareMdRes.body), /Side-by-Side Architecture Matrix/)

    const robotsRes = await hubServer.dispatchRequest({ method: 'GET', url: '/robots.txt', headers: { host: 'hub.local' } })
    assert.equal(robotsRes.status, 200)
    assert.match(String(robotsRes.body), /Allow: \/llms\.txt/)
    assert.match(String(robotsRes.body), /Disallow: \/api\//)

    // Share replay page includes viral attribution + zero-login demo + copy prompt + strict CSP
    const share = hubServer.hub.createShare({
      title: 'Test E2EE Report',
      hostName: 'mac-mini',
      messageCount: 1,
      ivBase64: Buffer.alloc(12, 1).toString('base64'),
      ciphertextBase64: Buffer.from('cipher').toString('base64'),
    })
    const sharePage = await hubServer.dispatchRequest({
      method: 'GET',
      url: `/share/${share.id}`,
      headers: { host: 'hub.local' },
    })
    assert.equal(sharePage.status, 200)
    assert.match(String(sharePage.body), /由 PocketAgents 开源自托管手机控制台生成/)
    assert.match(String(sharePage.body), /pocketagents\.agentrun\.vip\/\?demo=1/)
    assert.match(String(sharePage.body), /copyAgentInstallPrompt/)
    assert.match(String(sharePage.headers['content-security-policy']), /default-src 'none'/)
  })

  it('handles MCP JSON-RPC 2.0 stdio initialize, tools/list, resources/read, and prompts/get', async () => {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const chunks = []
    stdout.on('data', d => chunks.push(d.toString('utf8')))

    const tmpRoot = mkdtempSync(join(tmpdir(), 'pa-mcp-stdio-'))
    try {
      const donePromise = runPocketAgentsMcpServer({
        stdin,
        stdout,
        stderr,
        handlerOptions: {
          dshHome: join(tmpRoot, '.dsh'),
          claudeHome: join(tmpRoot, '.claude'),
          env: {},
          isWatcherActiveImpl: () => false,
        },
      })

      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n')
      stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n')
      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'pocketagents://llms' } }) + '\n')
      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'afk_watch_and_notify', arguments: { taskSummary: 'Run integration tests' } } }) + '\n')
      stdin.end()

      const exitCode = await donePromise
      assert.equal(exitCode, 0)
      const replies = chunks
        .join('')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line))

      assert.equal(replies.length, 4)
      assert.equal(replies[0].result.protocolVersion, '2025-03-26')
      assert.equal(replies[0].result.serverInfo.name, 'pocketagents')
      assert.equal(replies[1].result.tools.length, POCKETAGENTS_MCP_TOOLS.length)
      assert.match(replies[2].result.contents[0].text, /# PocketAgents/)
      assert.match(replies[3].result.messages[0].content.text, /ask_human_on_phone/)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('executes notify_phone, E2EE send_preview_to_phone, relay_to_host, and ask_human_on_phone end-to-end with security checks', async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'pa-mcp-e2e-'))
    const dshHome = join(tmpRoot, '.dsh')
    const claudeHome = join(tmpRoot, '.claude')
    mkdirSync(dshHome, { recursive: true })
    mkdirSync(claudeHome, { recursive: true })

    try {
      const hubServer = createHubServer({
        token: 'super-admin-token-123',
        requireToken: true,
      })
      hubServer.hub.handleHeartbeat({
        hostId: 'mac-mini-home',
        hostName: 'Home Mac mini',
        platform: 'darwin',
        sessions: [{ id: 's1', title: 'Refactor API', harness: 'claude', status: 'idle' }],
      })
      const fetchImpl = makeHubFetchAdapter(hubServer)

      // 1. Security check: unauthenticated /api/mcp/notify rejected with 401
      const unauth = await hubServer.dispatchRequest({
        method: 'POST',
        url: '/api/mcp/notify',
        headers: { host: 'hub.local' },
        body: { title: 'Hi', body: 'Test' },
      })
      assert.equal(unauth.status, 401)

      // 2. Admin MCP handler end-to-end
      const adminHandler = createPocketAgentsMcpHandler({
        dshHome,
        claudeHome,
        env: {
          POCKETAGENTS_HUB_URL: 'https://hub.local',
          POCKETAGENTS_HUB_TOKEN: 'super-admin-token-123',
        },
        fetchImpl,
        isWatcherActiveImpl: () => false,
      })

      // pocketagents_status never leaks raw token
      const statusReply = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'pocketagents_status', arguments: {} },
      })
      const statusText = statusReply.result.content[0].text
      assert.equal(statusText.includes('super-admin-token-123'), false)
      const statusJson = JSON.parse(statusText)
      assert.equal(statusJson.hubReachable, true)
      assert.equal(statusJson.tokenScope, 'admin')
      assert.equal(statusJson.hosts.length, 1)
      assert.equal(statusJson.hosts[0].hostId, 'mac-mini-home')

      // notify_phone works via /api/mcp/notify
      const notifyReply = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'notify_phone',
          arguments: { title: 'Build Finished', body: 'All 761 tests passed.', severity: 'success' },
        },
      })
      const notifyJson = JSON.parse(notifyReply.result.content[0].text)
      assert.equal(notifyJson.ok, true)

      // send_preview_to_phone encrypts client-side with AES-256-GCM and decrypts identically with #k=
      const secretReport = '# Deployment Audit\nEverything passed cleanly.'
      const previewReply = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'send_preview_to_phone',
          arguments: { title: 'Audit Report', content: secretReport, notifyPhone: true },
        },
      })
      const previewJson = JSON.parse(previewReply.result.content[0].text)
      assert.equal(previewJson.ok, true)
      assert.equal(previewJson.encrypted, true)
      assert.match(previewJson.shareUrl, /^https:\/\/hub\.local\/share\/shr-[a-z0-9-]+#k=[A-Za-z0-9_-]+$/)

      // Verify ciphertext stored on Hub decrypts cleanly using the #k= key and Hub does NOT store plaintext
      const storedShare = hubServer.hub.getShare(previewJson.shareId)
      assert.ok(storedShare)
      assert.equal(storedShare.ciphertextBase64.includes('Deployment Audit'), false)
      const keyB64Url = previewJson.shareUrl.split('#k=')[1]
      const keyNorm = keyB64Url.replace(/-/g, '+').replace(/_/g, '/')
      const keyBytes = Buffer.from(keyNorm + '='.repeat((4 - (keyNorm.length % 4)) % 4), 'base64')
      const cryptoKey = await webcrypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt'])
      const plainBuf = await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: Buffer.from(storedShare.ivBase64, 'base64') },
        cryptoKey,
        Buffer.from(storedShare.ciphertextBase64, 'base64'),
      )
      const decrypted = JSON.parse(Buffer.from(plainBuf).toString('utf8'))
      assert.equal(decrypted.transcript[0].text, secretReport)

      // send_preview_to_phone refuses secret files (.env / feishu.env)
      const envFile = join(tmpRoot, '.env')
      writeFileSync(envFile, 'SECRET=123\n')
      const blockedReply = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: { name: 'send_preview_to_phone', arguments: { title: 'Env', filePath: envFile } },
      })
      assert.equal(blockedReply.result.isError, true)
      assert.match(blockedReply.result.content[0].text, /Refused to share a private env\/key\/secret file/)

      // relay_to_host works for admin, and refuses host-scoped hst_ tokens
      const relayReply = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/call',
        params: {
          name: 'relay_to_host',
          arguments: { action: 'send_prompt', hostId: 'mac-mini-home', agentId: 's1', prompt: 'Run npm test' },
        },
      })
      const relayJson = JSON.parse(relayReply.result.content[0].text)
      assert.equal(relayJson.ok, true)
      assert.equal(relayJson.dispatchedType, 'prompt')

      const hostScopedHandler = createPocketAgentsMcpHandler({
        dshHome,
        claudeHome,
        env: { POCKETAGENTS_HUB_URL: 'https://hub.local', POCKETAGENTS_HUB_TOKEN: 'hst_isolated_token' },
        fetchImpl,
        isWatcherActiveImpl: () => false,
      })
      const hostScopedRelay = await hostScopedHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 15,
        method: 'tools/call',
        params: { name: 'relay_to_host', arguments: { action: 'list_hosts' } },
      })
      assert.equal(hostScopedRelay.result.isError, true)
      assert.equal(JSON.parse(hostScopedRelay.result.content[0].text).hostTokenLimited, true)

      // ask_human_on_phone returns setupRequired cleanly when watcher is offline
      const offlineAsk = await adminHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 16,
        method: 'tools/call',
        params: { name: 'ask_human_on_phone', arguments: { question: 'Deploy to prod?' } },
      })
      assert.equal(offlineAsk.result.isError, true)
      assert.equal(JSON.parse(offlineAsk.result.content[0].text).setupRequired, true)

      // ask_human_on_phone full round-trip when watcher is alive
      const liveAskHandler = createPocketAgentsMcpHandler({
        dshHome,
        claudeHome,
        env: {},
        isWatcherActiveImpl: () => true,
        approvalPollIntervalMs: 30,
      })
      const approvalDir = getClaudeApprovalDir(claudeHome)
      mkdirSync(approvalDir, { recursive: true })
      const askPromise = liveAskHandler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 17,
        method: 'tools/call',
        params: {
          name: 'ask_human_on_phone',
          arguments: {
            question: 'Which release channel?',
            options: [{ label: 'Canary' }, { label: 'Stable' }],
            timeoutSeconds: 10,
          },
        },
      })

      // Simulate PocketAgents watcher writing mobile user's decision file
      const { readdirSync } = await import('node:fs')
      let reqFile = ''
      for (let i = 0; i < 40; i += 1) {
        reqFile = readdirSync(approvalDir).find(f => f.startsWith('req-MCP-') && f.endsWith('.json')) || ''
        if (reqFile) break
        await new Promise(r => setTimeout(r, 25))
      }
      assert.ok(reqFile, 'Expected MCP approval request file to be published')
      const code = reqFile.replace(/^req-/, '').replace(/\.json$/, '')
      writeFileSync(
        join(approvalDir, `res-${code}.json`),
        JSON.stringify({ allow: true, optionIndex: 1, answers: { 'Which release channel?': 'Canary' } }),
      )

      const liveAskReply = await askPromise
      const liveAskJson = JSON.parse(liveAskReply.result.content[0].text)
      assert.equal(liveAskJson.ok, true)
      assert.equal(liveAskJson.approved, true)
      assert.equal(liveAskJson.answers['Which release channel?'], 'Canary')

      // Quick helper sanity check
      const enc = await encryptSharePayloadAesGcm({ hello: 'world' })
      assert.ok(enc.keyBase64Url.length >= 40)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})
