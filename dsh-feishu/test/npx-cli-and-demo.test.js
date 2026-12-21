import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { accessSync, constants, readFileSync, writeFileSync, statSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildQrMatrix, renderTerminalQr } from '../lib/terminal-qr.js'
import {
  detectPocketAgentsEnvironment,
  runFeishuCommand,
  runStatusCommand,
  runVoiceCommand,
} from '../lib/cli-setup.js'
import { parseCliArgs } from '../../scripts/cli.mjs'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createDemoHubState, createDemoSandbox } from '../../hub/web/src/demo-sandbox.js'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

describe('terminal-qr zero-dependency generator', () => {
  it('builds a valid ISO/IEC 18004 QR matrix with finder patterns for pairing URLs', () => {
    const url = 'http://192.168.1.42:8788/?pair=AB12CD'
    const built = buildQrMatrix(url)
    assert.ok(built, 'expected QR matrix for LAN pairing URL')
    assert.equal(built.size, 29) // Version 3 (37 bytes <= 53 data bytes)
    // Verify top-left 7x7 finder outer ring & 3x3 dark core
    assert.equal(built.grid[0][0], 1)
    assert.equal(built.grid[0][6], 1)
    assert.equal(built.grid[6][0], 1)
    assert.equal(built.grid[1][1], 0)
    assert.equal(built.grid[3][3], 1)
    // Top-right & bottom-left finder centers
    assert.equal(built.grid[3][built.size - 4], 1)
    assert.equal(built.grid[built.size - 4][3], 1)
  })

  it('renders Unicode half-block terminal QR with and without ANSI colors', () => {
    const ansiQr = renderTerminalQr('http://192.168.1.5:8788/?pair=XYZ789', { useAnsi: true })
    assert.ok(ansiQr.includes('\x1b[30;47m'))
    assert.ok(ansiQr.includes('\x1b[0m'))
    assert.match(ansiQr, /[█▀▄]/)

    const plainQr = renderTerminalQr('http://192.168.1.5:8788/?pair=XYZ789', { useAnsi: false })
    assert.ok(!plainQr.includes('\x1b['))
    assert.match(plainQr, /[█▀▄]/)
    const lines = plainQr.split('\n')
    assert.ok(lines.length >= 14 && lines.length <= 24)
  })

  it('returns empty string gracefully if payload exceeds Version 6-L capacity', () => {
    const huge = 'https://example.com/' + 'a'.repeat(200)
    assert.equal(buildQrMatrix(huge), null)
    assert.equal(renderTerminalQr(huge), '')
  })
})

describe('npx CLI entrypoint & package.json bin', () => {
  it('declares executable bin entries for npx pocketagents and dsh-remote', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
    assert.equal(pkg.name, 'pocketagents')
    assert.equal(pkg.bin?.pocketagents, 'scripts/cli.mjs')
    assert.equal(pkg.bin?.pocketagent, 'scripts/cli.mjs')
    assert.equal(pkg.bin?.['dsh-remote'], 'scripts/cli.mjs')
    assert.ok(pkg.files.includes('scripts/cli.mjs'))
    assert.ok(pkg.files.includes('scripts/register-dsh-desktop-bridge.mjs'))
    assert.ok(!pkg.files.includes('scripts/*.mjs'))
    const cliPath = join(REPO_ROOT, 'scripts/cli.mjs')
    accessSync(cliPath, constants.X_OK)
    const firstLine = readFileSync(cliPath, 'utf8').split('\n')[0]
    assert.equal(firstLine, '#!/usr/bin/env node')
  })

  it('parses CLI flags cleanly', () => {
    const parsed = parseCliArgs(['--port', '9001', '--hub-only', '--no-qr', '--token=secret123'])
    assert.equal(parsed.port, 9001)
    assert.equal(parsed.hubOnly, true)
    assert.equal(parsed.noQr, true)
    assert.equal(parsed.token, 'secret123')
  })

  it('boots embedded Hub with --hub-only --port 0 --once and prints QR + pair code', () => {
    const tempHome = mkdtempSync(join(tmpdir(), 'dsh-cli-test-'))
    try {
      const cliPath = join(REPO_ROOT, 'scripts/cli.mjs')
      const out = execFileSync(
        process.execPath,
        [cliPath, '--hub-only', '--port', '0', '--once'],
        {
          env: {
            ...process.env,
            DSH_HOME: tempHome,
            NO_COLOR: '1',
          },
          encoding: 'utf8',
          timeout: 15000,
        },
      )
      assert.match(out, /PocketAgents v\d+\.\d+\.\d+/)
      assert.match(out, /Pair code:\s+[A-Z0-9]{6}/)
      assert.match(out, /Phone \(LAN\):/)
      assert.match(out, /[█▀▄]{4,}/)
    } finally {
      rmSync(tempHome, { recursive: true, force: true })
    }
  })
})

describe('?demo=1 zero-backend interactive sandbox', () => {
  it('builds bilingual 2-host, 5-harness mock state with approvals, pinned & deliverables', () => {
    for (const lang of ['en', 'zh']) {
      const state = createDemoHubState(lang)
      assert.equal(state.demoMode, true)
      assert.equal(state.hosts.length, 2)
      const allTasks = state.hosts.flatMap(h => h.bridgeState.tasks)
      const harnesses = new Set(allTasks.map(t => t.harness))
      assert.ok(harnesses.has('claude'))
      assert.ok(harnesses.has('antigravity-ide'))
      assert.ok(harnesses.has('codex'))
      assert.ok(harnesses.has('dsh'))
      assert.ok(harnesses.has('workbuddy'))
      assert.ok(allTasks.some(t => t.pinned))
      const allApprovals = state.hosts.flatMap(h => h.bridgeState.approvals)
      assert.equal(allApprovals.length, 2)
      assert.ok(allApprovals.some(a => a.kind === 'command'))
      assert.ok(allApprovals.some(a => a.kind === 'question'))
    }
  })

  it('handles approvals, file reads, directory listings, and prompts entirely in memory', async () => {
    globalThis.location = globalThis.location || { origin: 'https://demo.local' }
    let state = createDemoHubState('en')
    let mutated = 0
    const toasts = []
    const sandbox = createDemoSandbox({
      getHubState: () => state,
      setHubState: next => {
        state = next
      },
      getLang: () => 'en',
      onStateMutated: () => {
        mutated += 1
      },
      showToast: msg => toasts.push(msg),
    })

    // 1. Virtual file read (HTML live preview)
    const htmlRes = await sandbox.handleApiFetch(
      '/api/hosts/demo-macbook-office/fs/read?path=reports/checkout-preview.html',
    )
    const htmlData = await htmlRes.json()
    assert.equal(htmlData.ok, true)
    assert.equal(htmlData.ext, '.html')
    assert.ok(htmlData.content.includes('Checkout Conversion Funnel'))

    // 2. Virtual directory listing
    const listRes = await sandbox.handleApiFetch('/api/hosts/demo-macbook-office/fs/list?subDir=')
    const listData = await listRes.json()
    assert.equal(listData.ok, true)
    assert.ok(listData.entries.some(e => e.name === 'reports' && e.isDirectory))

    // 3. Approval command resolves approval immediately
    const appRes = await sandbox.handleApiFetch('/api/hosts/demo-macbook-office/command', {
      method: 'POST',
      body: JSON.stringify({
        type: 'approval',
        code: 'DEMO01',
        agentId: 'demo-claude-webhook',
        allow: true,
      }),
    })
    const appData = await appRes.json()
    assert.equal(appData.ok, true)
    assert.equal(
      state.hosts[0].bridgeState.approvals.some(a => a.code === 'DEMO01'),
      false,
    )
    assert.ok(mutated >= 1)

    // 4. Reset restores fresh approvals
    sandbox.reset()
    assert.equal(state.hosts[0].bridgeState.approvals.length, 2)
  })
})

describe('Secret-safe status, voice setup, and feishu setup CLI (v1.2.15)', () => {
  function makeInMemoryFetch(app) {
    return async (url, init = {}) => {
      const u = new URL(url)
      const body = init.body ? JSON.parse(String(init.body)) : {}
      const res = await app.dispatchRequest({
        method: init.method || 'GET',
        url: u.pathname + u.search,
        headers: init.headers || {},
        body,
      })
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        json: async () => res.json,
      }
    }
  }

  it('blocks raw secret flags on argv for both voice and feishu subcommands', async () => {
    const errs = []
    const vCode = await runVoiceCommand(['setup', '--provider', 'gemini', '--api-key', 'AIza-secret'], {
      stderr: m => errs.push(m),
    })
    assert.equal(vCode, 2)
    assert.match(errs.join('\n'), /Security block/)
    assert.ok(!errs.join('\n').includes('AIza-secret'), 'must never echo raw key in error output')

    const errs2 = []
    const fCode = await runFeishuCommand(['setup', '--app-id', 'cli_abc', '--app-secret', 'sec_12345'], {
      stderr: m => errs2.push(m),
    })
    assert.equal(fCode, 2)
    assert.match(errs2.join('\n'), /Security block/)
    assert.ok(!errs2.join('\n').includes('sec_12345'))
  })

  it('detects Cloud Hub vs Local Hub accurately and refuses hst_ host tokens for /api/voice/*', async () => {
    const tmpHome = mkdtempSync(join(tmpdir(), 'pa-cli-cloud-'))
    try {
      writeFileSync(
        join(tmpHome, 'feishu.env'),
        'FEISHU_HUB_URL="https://hub.example.com"\nFEISHU_HUB_TOKEN="hst_hostonlytoken123456"\n',
        { mode: 0o600 },
      )
      writeFileSync(
        join(tmpHome, 'local-hub-info.json'),
        JSON.stringify({ pid: process.pid, port: 8788, localUrl: 'http://localhost:8788', lanOrigins: ['http://192.168.1.9:8788'] }),
      )
      writeFileSync(join(tmpHome, 'local-hub.token'), 'local-admin-token-999999\n', { mode: 0o600 })

      const envInfo = detectPocketAgentsEnvironment({ dshHome: tmpHome, env: {} })
      assert.equal(envInfo.mode, 'cloud')
      assert.equal(envInfo.activeHubUrl, 'https://hub.example.com')
      assert.equal(envInfo.isHostScopedToken, true)

      const statusOut = []
      const sCode = await runStatusCommand(['--json'], {
        dshHome: tmpHome,
        env: {},
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, build: { version: '1.2.15', uiBuild: 'abc' }, hostsCount: 2 }) }),
        stdout: m => statusOut.push(m),
      })
      assert.equal(sCode, 0)
      const parsed = JSON.parse(statusOut.join('\n'))
      assert.equal(parsed.mode, 'cloud')
      assert.equal(parsed.httpsReady, true)
      assert.equal(parsed.cloud.tokenType, 'host (hst_...)')
      assert.ok(!statusOut.join('\n').includes('hst_hostonlytoken123456'), 'status output must never print raw tokens')
      assert.ok(!statusOut.join('\n').includes('local-admin-token-999999'))

      const voiceErrs = []
      const vCode = await runVoiceCommand(['setup', '--provider', 'volcengine_voice', '--api-key-env', 'TEST_KEY'], {
        dshHome: tmpHome,
        env: { TEST_KEY: 'volc-secret-key-123456' },
        stderr: m => voiceErrs.push(m),
      })
      assert.equal(vCode, 1)
      assert.match(voiceErrs.join('\n'), /host-scoped token \(hst_\.\.\.\)/)
    } finally {
      rmSync(tmpHome, { recursive: true, force: true })
    }
  })

  it('completes end-to-end voice setup (Volcengine + DeepSeek brain merge) via --secrets-stdin & --api-key-env with zero secret leaks', async () => {
    const tmpHome = mkdtempSync(join(tmpdir(), 'pa-cli-voice-e2e-'))
    try {
      const adminToken = 'hub-admin-secret-987654321'
      const volcKey = 'volc-super-secret-key-abcdefgh'
      const dsKey = 'sk-deepseek-super-secret-123456'
      const hub = new HubCore({ stateFile: join(tmpHome, 'hub-state.json') })
      await hub.init()
      const app = createHubServer({
        hub,
        token: adminToken,
        requireToken: true,
        logger: { info() {}, warn() {}, error() {} },
      })
      const mockFetch = makeInMemoryFetch(app)

      // 1. Add Volcengine Voice via --secrets-stdin JSON (--no-test to avoid external network)
      const out1 = []
      const code1 = await runVoiceCommand(
        ['setup', '--hub-url', 'https://hub.example.com', '--provider', 'volc', '--secrets-stdin', '--no-test', '--json'],
        {
          dshHome: tmpHome,
          env: {},
          fetchImpl: mockFetch,
          stdin: Readable.from([JSON.stringify({ apiKey: volcKey, hubToken: adminToken })]),
          stdout: m => out1.push(m),
          stderr: m => out1.push(m),
        },
      )
      assert.equal(code1, 0, out1.join('\n'))
      const res1Text = out1.join('\n')
      assert.ok(!res1Text.includes(volcKey), 'stdout must never contain raw volc API key')
      assert.ok(!res1Text.includes(adminToken), 'stdout must never contain raw HUB_TOKEN')
      const res1 = JSON.parse(res1Text)
      assert.equal(res1.ok, true)
      assert.equal(res1.credential.provider, 'volcengine_voice')
      assert.match(res1.bound.chatSttTarget, /^cred:cred_volcengine_voice_.*::volc\.seedasr\.sauc\.duration$/)
      assert.match(res1.bound.chatTtsTarget, /^cred:cred_volcengine_voice_.*::doubao-seed-tts-3\.0$/)
      assert.ok(res1.bound.walkProfile?.id, 'should activate Walk Mode profile automatically')

      // 2. Add DeepSeek brain via --api-key-env -> should fill native brain slot in existing Walk Mode profile!
      const out2 = []
      const code2 = await runVoiceCommand(
        ['setup', '--hub-url', 'https://hub.example.com', '--hub-token-env', 'MY_HUB_TOK', '--provider', 'deepseek', '--api-key-env', 'MY_DS_KEY', '--no-test', '--json'],
        {
          dshHome: tmpHome,
          env: { MY_HUB_TOK: adminToken, MY_DS_KEY: dsKey },
          fetchImpl: mockFetch,
          stdout: m => out2.push(m),
          stderr: m => out2.push(m),
        },
      )
      assert.equal(code2, 0, out2.join('\n'))
      const res2Text = out2.join('\n')
      assert.ok(!res2Text.includes(dsKey), 'stdout must never contain raw DeepSeek key')
      assert.ok(!res2Text.includes(adminToken))

      // 3. Verify final Hub /api/voice/config has BOTH credentials, Chat STT/TTS bound to Volcengine, and Walk Mode has Volcengine STT+TTS + DeepSeek Brain!
      const cfgRes = await app.dispatchRequest({
        method: 'GET',
        url: '/api/voice/config',
        headers: { authorization: `Bearer ${adminToken}` },
      })
      assert.equal(cfgRes.status, 200)
      assert.equal(cfgRes.json.credentials.length, 2)
      assert.match(cfgRes.json.prefs.chatSttTarget, /^cred:cred_volcengine_voice_/)
      assert.match(cfgRes.json.prefs.chatTtsTarget, /^cred:cred_volcengine_voice_/)
      const activeProf = cfgRes.json.profiles.find(p => p.id === cfgRes.json.prefs.activeProfileId)
      assert.equal(activeProf.stt.provider, 'volcengine_voice')
      assert.equal(activeProf.tts.provider, 'volcengine_voice')
      assert.equal(activeProf.brain.provider, 'openai_compat')
      assert.equal(activeProf.brain.model, 'deepseek-chat')

      // 4. Verify `voice status --json` summarizes cleanly without secrets
      const out3 = []
      const code3 = await runVoiceCommand(
        ['status', '--hub-url', 'https://hub.example.com', '--hub-token-env', 'MY_HUB_TOK', '--json'],
        {
          dshHome: tmpHome,
          env: { MY_HUB_TOK: adminToken },
          fetchImpl: mockFetch,
          stdout: m => out3.push(m),
        },
      )
      assert.equal(code3, 0)
      const stJson = JSON.parse(out3.join('\n'))
      assert.equal(stJson.credentialsCount, 2)
      assert.ok(!out3.join('\n').includes(volcKey))
      assert.ok(!out3.join('\n').includes(dsKey))
    } finally {
      rmSync(tmpHome, { recursive: true, force: true })
    }
  })

  it('feishu setup merges credentials into ~/.dsh/feishu.env with mode 0600 while preserving Hub keys', async () => {
    const tmpHome = mkdtempSync(join(tmpdir(), 'pa-cli-feishu-'))
    try {
      const envFile = join(tmpHome, 'feishu.env')
      writeFileSync(envFile, 'FEISHU_HUB_URL="https://hub.example.com"\nFEISHU_HUB_TOKEN="hst_keep_me"\n', { mode: 0o600 })
      const out = []
      const code = await runFeishuCommand(
        ['setup', '--app-id', 'cli_demo1234', '--secret-stdin', '--open-id', 'ou_user888'],
        {
          dshHome: tmpHome,
          env: {},
          stdin: Readable.from(['feishu-secret-xyz999\n']),
          stdout: m => out.push(m),
          stderr: m => out.push(m),
        },
      )
      assert.equal(code, 0, out.join('\n'))
      assert.ok(!out.join('\n').includes('feishu-secret-xyz999'), 'must never print Feishu App Secret')
      const content = readFileSync(envFile, 'utf8')
      assert.match(content, /FEISHU_HUB_URL="https:\/\/hub\.example\.com"/)
      assert.match(content, /FEISHU_HUB_TOKEN="hst_keep_me"/)
      assert.match(content, /FEISHU_APP_ID="cli_demo1234"/)
      assert.match(content, /FEISHU_APP_SECRET="feishu-secret-xyz999"/)
      assert.match(content, /FEISHU_ALLOWED_OPEN_IDS="ou_user888"/)
      assert.equal(statSync(envFile).mode & 0o777, 0o600)
    } finally {
      rmSync(tmpHome, { recursive: true, force: true })
    }
  })
})
