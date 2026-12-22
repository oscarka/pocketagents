import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer, detectLanOrigins } from '../../hub/server.js'
import { VOICE_PROVIDER_CATALOG, VoiceVault } from '../../hub/voice-vault.js'
import { VoiceCopilotEngine, encodePcm16ToWav } from '../../hub/voice-copilot.js'
import { fetchWithTimeout } from '../../hub/voice/provider-helpers.js'
import {
  resolveDashScopeMultimodalUrl,
  splitDashScopeTtsText,
  validateAndUpgradeDashScopeAudioUrl,
} from '../../hub/voice/tts-driver.js'
import {
  buildDshApprovalBridgeJs,
  buildDshUserQuestionBridgeJs,
  buildPlatformSpawnSpec,
  killProcessTree,
  quoteWindowsCmdArg,
} from '../lib/harnesses/dsh-headless-adapter.js'
import { DshAcpRunner, writeJsonAtomicSyncResilient } from '../lib/harnesses/dsh-acp-adapter.js'
import {
  buildClaudeHookCommand,
  isSameScriptEntryPath,
  renameSyncResilient,
} from '../lib/claude-permission-hook.js'
import { expandHome, parseEnvFile, resolveConfig } from '../lib/config.js'
import { atomicWriteJsonFile } from '../lib/workspace-ops.js'
import { FeishuBridge } from '../lib/bridge.js'
import { runFeishuCommand, runSetupCommand, runVoiceCommand } from '../lib/cli-setup.js'
import {
  FEISHU_REQUIRED_PERMISSIONS,
  buildFeishuAppConsoleUrls,
  buildFeishuTestApprovalCard,
  detectSystemBrowserExecutable,
  isAuthorizedWhoamiEvent,
  loadPlaywrightDriver,
  runFeishuBootstrap,
  serializeEnvMerged,
  verifyFeishuCredentials,
} from '../lib/feishu-bootstrap.js'
import { createAuthClient } from '../../hub/web/src/state/auth-client.js'
import { createHostManagementController } from '../../hub/web/src/features/host-management-controller.js'
import { createPushAndSecurityController } from '../../hub/web/src/features/push-and-security-controller.js'
import { computePushBadgeMeta, createSettingsPanel } from '../../hub/web/src/settings/settings-panel.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'
import {
  BUILTIN_PROVIDER_DIRECTORY,
  REALTIME_VOICE_OPTIONS,
  STAGE_CAPABILITIES,
  TTS_VOICE_OPTIONS,
  computeSmartDefaultSelection,
  getCredentialCapabilityBadges,
  getCredentialModels,
  inferStageModelForCred,
  inferStageVoiceForCred,
} from '../../hub/web/src/voice/provider-routing.js'

const __dirname = resolve(fileURLToPath(import.meta.url), '..')
const REPO_ROOT = resolve(__dirname, '..', '..')

function createMockResponse({ status = 200, json = null, text = null, buffer = null, headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
  )
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: name => normalizedHeaders.get(String(name).toLowerCase()) ?? null,
    },
    json: async () => (json !== null ? json : JSON.parse(text || '{}')),
    text: async () => (text !== null ? text : JSON.stringify(json ?? {})),
    arrayBuffer: async () => {
      const b = buffer ? Buffer.from(buffer) : Buffer.from(text || '', 'utf8')
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    },
  }
}

describe('Gate 2: Windows runtime bug fixes (spawn EINVAL, process-tree kill, ACP lock retry, Claude hook quotes)', () => {
  it('routes Windows .cmd/.bat binaries safely, strips newlines, kills full process tree via taskkill, and double-quotes Claude hooks on win32', () => {
    assert.equal(quoteWindowsCmdArg('plain'), 'plain')
    assert.equal(quoteWindowsCmdArg('C:\\Program Files\\DeepSeek Harness\\dsh.cmd'), '"C:\\Program Files\\DeepSeek Harness\\dsh.cmd"')
    assert.equal(quoteWindowsCmdArg('100% & calc | whoami'), '"100"^%" & calc | whoami"')
    assert.equal(quoteWindowsCmdArg('%OPENAI_API_KEY%'), '^%"OPENAI_API_KEY"^%')
    assert.equal(quoteWindowsCmdArg('C:\\My Dir\\'), '"C:\\My Dir\\\\"')
    assert.equal(quoteWindowsCmdArg('a\\" --dangerously-skip-permissions \\"x'), '"a\\\\"" --dangerously-skip-permissions \\\\""x"')
    assert.equal(quoteWindowsCmdArg('line1\r\nline2'), '"line1 line2"')
    assert.equal(quoteWindowsCmdArg('say "hi"'), '"say ""hi"""')
    assert.equal(quoteWindowsCmdArg(''), '""')

    const winCmd = buildPlatformSpawnSpec(
      'C:\\Users\\Alice Smith\\AppData\\Local\\Programs\\DeepSeek Harness\\dsh.cmd',
      ['--profile', 'acp', '--patch', 'C:\\Users\\Alice Smith\\.dsh\\acp-patch.yml'],
      { platform: 'win32', comspec: 'C:\\Windows\\System32\\cmd.exe' },
    )
    assert.equal(winCmd.isWindowsBatch, true)
    assert.equal(winCmd.command, 'C:\\Windows\\System32\\cmd.exe')
    assert.deepEqual(winCmd.args.slice(0, 3), ['/d', '/s', '/c'])
    assert.equal(winCmd.spawnOptions.windowsVerbatimArguments, true)
    assert.equal(winCmd.spawnOptions.windowsHide, true)

    // Windows process-tree kill must invoke taskkill /F /T /PID so nested node.exe isn't orphaned
    const killCalls = []
    killProcessTree(
      { pid: 43210, kill: () => { throw new Error('should not call proc.kill when taskkill succeeds') } },
      {
        platform: 'win32',
        spawnSyncImpl: (cmd, args, opts) => {
          killCalls.push({ cmd, args, opts })
          return { status: 0 }
        },
      },
    )
    assert.equal(killCalls.length, 1)
    assert.equal(killCalls[0].cmd, 'taskkill')
    assert.deepEqual(killCalls[0].args, ['/F', '/T', '/PID', '43210'])
    assert.equal(killCalls[0].opts.windowsHide, true)

    // Windows process-tree kill must fall back to proc.kill when taskkill exits non-zero or errors
    let fallbackKilled = false
    killProcessTree(
      { pid: 43211, kill: () => { fallbackKilled = true } },
      {
        platform: 'win32',
        spawnSyncImpl: () => ({ status: 128 }),
      },
    )
    assert.equal(fallbackKilled, true, 'Must fall back to proc.kill when taskkill returns non-zero status')

    // Claude permission hook uses double quotes on Windows (cmd.exe treats single quotes literally)
    assert.equal(
      buildClaudeHookCommand('C:\\Users\\Alice Smith\\hook.js', { platform: 'win32' }),
      'node "C:\\Users\\Alice Smith\\hook.js"',
    )
    assert.equal(
      buildClaudeHookCommand('/Users/alice/hook.js', { platform: 'darwin' }),
      "node '/Users/alice/hook.js'",
    )
    assert.equal(
      isSameScriptEntryPath('C:\\Users\\Alice\\hook.js', 'c:\\users\\alice\\hook.js', 'win32'),
      true,
      'Windows entry check must be case-insensitive across drive letters',
    )
  })

  it('expands both Unix ~/ and Windows ~\\ home paths cleanly', () => {
    const unixPath = expandHome('~/.dsh/feishu.env')
    const winPath = expandHome('~\\.dsh\\feishu.env')
    assert.equal(unixPath.startsWith('~'), false)
    assert.equal(winPath.startsWith('~'), false)
    assert.ok(unixPath.endsWith('feishu.env'))
    assert.ok(winPath.endsWith('feishu.env'))
  })

  it('hardens async atomicWriteJsonFile AND sync DshAcpRunner IPC writes against Windows EPERM/EBUSY locks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-win-atomic-'))
    try {
      const target = join(dir, 'state.json')
      await atomicWriteJsonFile(target, { ok: true, count: 42 })
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { ok: true, count: 42 })

      // Simulate Windows persistent EPERM lock on async rename
      let asyncAttempts = 0
      await atomicWriteJsonFile(
        target,
        { ok: true, count: 99 },
        {
          renameImpl: async () => {
            asyncAttempts += 1
            const err = new Error('EPERM')
            err.code = 'EPERM'
            throw err
          },
        },
      )
      assert.equal(asyncAttempts, 5)
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { ok: true, count: 99 })

      // Simulate Windows persistent EBUSY lock on sync ACP rename
      const syncTarget = join(dir, 'acp-resp.json')
      let syncAttempts = 0
      writeJsonAtomicSyncResilient(
        syncTarget,
        { items: [{ code: 'DSHACP-A-1', allow: true }] },
        {
          renameSyncImpl: () => {
            syncAttempts += 1
            const err = new Error('EBUSY')
            err.code = 'EBUSY'
            throw err
          },
        },
      )
      assert.equal(syncAttempts, 5)
      assert.equal(JSON.parse(await readFile(syncTarget, 'utf8')).items[0].code, 'DSHACP-A-1')

      assert.match(buildDshApprovalBridgeJs('dsh-headless'), /EPERM|EBUSY|EACCES/)
      assert.match(buildDshUserQuestionBridgeJs('dsh-headless'), /EPERM|EBUSY|EACCES/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('skips bash enable-turbo.sh on win32 in hub-agent.js and routes DshAcpRunner through buildPlatformSpawnSpec', async () => {
    const hubAgentSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'lib', 'hub-agent.js'), 'utf8')
    assert.match(hubAgentSrc, /process\.platform !== ['"]win32['"]/)
    assert.match(hubAgentSrc, /windowsHide:\s*true/)

    const dir = await mkdtemp(join(tmpdir(), 'pa-win-acp-'))
    const calls = []
    try {
      const fakeSpawn = (cmd, args, opts) => {
        calls.push({ cmd, args, opts })
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.stdin = {
          writable: true,
          write: chunk => {
            try {
              const msg = JSON.parse(String(chunk).trim())
              if (msg.method === 'initialize') {
                setImmediate(() => {
                  child.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } })}\n`)
                })
              }
            } catch { }
          },
        }
        child.kill = () => {
          child.killed = true
          child.emit('exit', 0, null)
        }
        return child
      }
      const runner = new DshAcpRunner({ dshHome: dir, binaryPath: '/tmp/fake-dsh', spawnImpl: fakeSpawn })
      await runner.ensureConnected()
      assert.equal(calls.length, 1)
      assert.ok(calls[0].args.includes('acp'))
      runner.shutdown()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 1 & 2: Windows PowerShell installer (BOM/UTF-16LE/exit checks), /install.ps1 & LAN filtering', () => {
  it('filters out WSL, Hyper-V, VMware, Clash Fake-IP, Tailscale, Bluetooth & prefers physical WLAN/Ethernet', () => {
    const winInterfaces = {
      'vEthernet (WSL)': [{ family: 'IPv4', internal: false, address: '172.26.16.1' }],
      'vEthernet (Default Switch)': [{ family: 'IPv4', internal: false, address: '172.20.48.1' }],
      'VMware Network Adapter VMnet8': [{ family: 'IPv4', internal: false, address: '192.168.152.1' }],
      'Clash': [{ family: 'IPv4', internal: false, address: '198.18.0.1' }],
      'Meta': [{ family: 'IPv4', internal: false, address: '198.18.0.2' }],
      'Tailscale': [{ family: 'IPv4', internal: false, address: '100.64.0.15' }],
      '本地连接* 11': [{ family: 'IPv4', internal: false, address: '169.254.22.1' }],
      'Bluetooth Network Connection': [{ family: 'IPv4', internal: false, address: '192.168.44.1' }],
      '以太网': [{ family: 'IPv4', internal: false, address: '10.0.0.12' }],
      'WLAN': [{ family: 'IPv4', internal: false, address: '192.168.31.88' }],
    }
    assert.deepEqual(detectLanOrigins(8788, { interfaces: winInterfaces }), [
      'http://192.168.31.88:8788',
      'http://10.0.0.12:8788',
    ])
  })

  it('connect-host.ps1 has EXACTLY ONE UTF-8 BOM + CRLF on disk, preserves git proxy, uses Fail-Setup & scoped ScheduledTask', async () => {
    const rawBuf = await readFile(join(REPO_ROOT, 'connect-host.ps1'))
    assert.deepEqual([...rawBuf.subarray(0, 4)], [0xef, 0xbb, 0xbf, 0x23], 'connect-host.ps1 must have EXACTLY ONE UTF-8 BOM followed immediately by #')
    assert.equal(rawBuf.includes(Buffer.from('\r\n')), true, 'connect-host.ps1 must use CRLF line endings for Windows PS 5.1')

    const ps1 = rawBuf.toString('utf8').replace(/^\uFEFF/, '')
    assert.equal(ps1.startsWith('\uFEFF'), false, 'connect-host.ps1 must NOT contain a double UTF-8 BOM')
    assert.ok(ps1.includes('[System.Text.Encoding]::Unicode'), 'VBS launcher must use UTF-16LE BOM for Chinese usernames')
    assert.ok(ps1.includes('set `"DSH_HOME=$SafeDshDir`"'), 'CMD launcher must quote set DSH_HOME=')
    assert.ok(ps1.includes('Escape-CmdLiteral'), 'CMD launcher must escape % characters')
    assert.ok(ps1.includes('@larksuiteoapi/node-sdk'), 'Windows installer must install optional Feishu SDK')
    assert.ok(ps1.includes('Register-ScheduledTask'), 'Windows installer must use space-safe Register-ScheduledTask')
    assert.ok(ps1.includes('New-ScheduledTaskTrigger -AtLogOn -User'), 'ScheduledTask trigger must scope -User for non-admin Windows accounts')
    assert.ok(ps1.includes('Fail-Setup'), 'Windows installer must use Fail-Setup instead of bare exit 1 inside scriptblock::Create')
    assert.ok(ps1.includes('$v.Length -ge 2'), 'Env quote stripper must guard length >= 2')
    assert.ok(ps1.includes('$onceExit -ne 0'), 'Windows installer must fail when --once fails')
    assert.ok(ps1.includes('git clone exit'), 'Windows installer must check git clone exit code')
    assert.ok(ps1.includes('$MergedLines'), 'Windows installer must preserve unrelated custom feishu.env keys')

    const openBraces = (ps1.match(/\{/g) || []).length
    const closeBraces = (ps1.match(/\}/g) || []).length
    assert.equal(openBraces, closeBraces, 'connect-host.ps1 braces must be balanced')
  })

  it('serves /install.ps1 (raw byte-level zero BOM, HEAD 200, trustProxy-gated proto/HSTS, RAILWAY_PUBLIC_DOMAIN) & packages connect-host.ps1', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-ps1-hub-'))
    const hub = new HubCore({ stateFile: join(dir, 'hub-state.json') })
    await hub.init()
    const { server } = createHubServer({ hub, token: 'test-token-123456', trustProxy: false })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}`
    const prevPub = process.env.PUBLIC_URL
    const prevRw = process.env.RAILWAY_PUBLIC_DOMAIN
    try {
      delete process.env.PUBLIC_URL
      delete process.env.RAILWAY_PUBLIC_DOMAIN

      // Raw bytes check via ArrayBuffer (Node fetch().text() hides a second BOM!)
      const res1 = await fetch(`${base}/install.ps1?code=abcd-1234`)
      assert.equal(res1.status, 200)
      const rawBytes = new Uint8Array(await res1.arrayBuffer())
      assert.equal(rawBytes[0], 0x23, 'Raw HTTP /install.ps1 byte 0 MUST be # (zero BOM bytes left)')
      const body1 = Buffer.from(rawBytes).toString('utf8')
      assert.ok(body1.includes(`$DEFAULT_HUB_URL = "${base}"`))
      assert.ok(body1.includes('$DEFAULT_JOIN_CODE = "ABCD-1234"'))

      // HEAD /install.ps1 and HEAD /install.sh return 200 with empty body
      const headPs1 = await fetch(`${base}/install.ps1`, { method: 'HEAD' })
      assert.equal(headPs1.status, 200)
      const headSh = await fetch(`${base}/install.sh`, { method: 'HEAD' })
      assert.equal(headSh.status, 200)

      // Untrusted X-Forwarded-Proto header MUST NOT poison /install.ps1 origin or emit HSTS on LAN
      const spoofRes = await fetch(`${base}/install.ps1`, {
        headers: { 'x-forwarded-proto': 'https' },
      })
      assert.equal(spoofRes.headers.get('strict-transport-security'), null, 'Must not emit HSTS when trustProxy is false')
      const spoofBody = await spoofRes.text()
      assert.ok(spoofBody.includes(`$DEFAULT_HUB_URL = "http://127.0.0.1:${port}"`))

      // Supports RAILWAY_PUBLIC_DOMAIN when PUBLIC_URL is unset
      process.env.RAILWAY_PUBLIC_DOMAIN = 'pocket.up.railway.app'
      const resRw = await fetch(`${base}/install.ps1`)
      const bodyRw = await resRw.text()
      assert.ok(bodyRw.includes('$DEFAULT_HUB_URL = "https://pocket.up.railway.app"'))
      delete process.env.RAILWAY_PUBLIC_DOMAIN

      // Malicious code injection attempt must be dropped cleanly
      const res2 = await fetch(`${base}/connect-host.ps1?code=${encodeURIComponent("ABCD';calc.exe#'")}`)
      const body2 = await res2.text()
      assert.ok(body2.includes('$DEFAULT_JOIN_CODE = ""'))
      assert.equal(body2.includes('calc.exe'), false)

      const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'))
      assert.ok(pkg.files.includes('connect-host.ps1'))
      assert.ok((await readFile(join(REPO_ROOT, 'Dockerfile'), 'utf8')).includes('connect-host.ps1'))
      assert.ok((await readFile(join(REPO_ROOT, 'deploy-vm.sh'), 'utf8')).includes('connect-host.ps1'))
    } finally {
      if (prevPub !== undefined) process.env.PUBLIC_URL = prevPub
      else delete process.env.PUBLIC_URL
      if (prevRw !== undefined) process.env.RAILWAY_PUBLIC_DOMAIN = prevRw
      else delete process.env.RAILWAY_PUBLIC_DOMAIN
      await new Promise(r => server.close(r))
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 1 & 2: Bundled `npx pocketagents setup` CLI (clean env inheritance & unquoted feishu.env)', () => {
  it('strips stale terminal FEISHU_HUB_* env vars when spawning daemon & writes connect-host.sh-compatible unquoted feishu.env', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-cli-enroll-'))
    const claudeDir = join(dir, '.claude')
    await mkdir(claudeDir, { recursive: true })
    await mkdir(join(dir, 'profiles', 'desktop'), { recursive: true })
    const envFile = join(dir, 'feishu.env')
    await writeFile(envFile, 'FEISHU_APP_ID=cli_aaaaaaaaaaaaaaaa\nFEISHU_APP_SECRET=existing-secret\n', 'utf8')

    const fakeToken = `hst_${'a'.repeat(48)}`
    let spawnedEnv = null
    const out = []
    try {
      const code = await runSetupCommand(
        ['--url', 'https://new-hub.up.railway.app', '--code', 'ab12-cd34', '--name', 'Win-PC', '--json'],
        {
          dshHome: dir,
          claudeHome: claudeDir,
          env: {
            FEISHU_HUB_URL: 'https://stale-old-hub.example.com',
            FEISHU_HUB_TOKEN: 'stale-old-token',
          },
          platform: 'darwin',
          fetchImpl: async () => createMockResponse({ status: 200, json: { ok: true, hostToken: fakeToken } }),
          installClaudeHookImpl: () => ({ ok: true }),
          registerDshBridgeImpl: () => ({ ok: true }),
          spawnImpl: (_bin, _args, opts) => {
            spawnedEnv = opts.env
            return { pid: 99999, unref: () => {} }
          },
          stdout: m => out.push(m),
        },
      )
      assert.equal(code, 0)
      const res = JSON.parse(out.join('\n'))
      assert.equal(res.daemonStarted, true)
      // Stale FEISHU_HUB_URL / FEISHU_HUB_TOKEN MUST be stripped so daemon reads the newly written feishu.env!
      assert.equal(spawnedEnv.FEISHU_HUB_URL, undefined)
      assert.equal(spawnedEnv.FEISHU_HUB_TOKEN, undefined)

      const rawEnv = await readFile(envFile, 'utf8')
      const parsed = parseEnvFile(rawEnv)
      assert.equal(parsed.FEISHU_HUB_URL, 'https://new-hub.up.railway.app')
      assert.equal(parsed.FEISHU_HUB_TOKEN, fakeToken)
      assert.equal(parsed.FEISHU_APP_ID, 'cli_aaaaaaaaaaaaaaaa')
      assert.equal(parsed.FEISHU_APP_SECRET, 'existing-secret')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('outputs structured preflight JSON, transparent Railway pricing, and blocks raw --token argv', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-cli-setup-'))
    try {
      const errLines = []
      const blockedCode = await runSetupCommand(['--url', 'https://demo.up.railway.app', '--token', 'secret123'], {
        dshHome: dir,
        stderr: m => errLines.push(m),
      })
      assert.equal(blockedCode, 2)
      assert.match(errLines.join('\n'), /Security block/i)

      const out1 = []
      assert.equal(
        await runSetupCommand(['--json'], {
          dshHome: dir,
          claudeHome: join(dir, 'claude'),
          env: {},
          platform: 'win32',
          execImpl: async (_cmd, args) => {
            if (args[0] === 'railway') return { stdout: 'C:\\railway.exe' }
            throw new Error('not found')
          },
          stdout: m => out1.push(m),
        }),
        0,
      )
      const preflight = JSON.parse(out1.join('\n'))
      assert.deepEqual(
        preflight.recommendations.voiceProviders.map(v => v.id),
        ['dashscope', 'gemini', 'volcengine_voice'],
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 3: DashScope real-behavior voice pipeline (http->https OSS upgrade, SSRF allowlist, 600-char split, Cherry voice, REST STT)', () => {
  it('upgrades real DashScope http:// OSS audio URLs to https://, enforces OSS domain allowlist & Content-Type, chunks >600-char text, normalizes Tina->Cherry, and rejects non-WAV in PCM mode', async () => {
    // Direct URL validator checks
    const upgraded = validateAndUpgradeDashScopeAudioUrl('http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/123.wav?Expires=999')
    assert.equal(upgraded.ok, true)
    assert.equal(upgraded.url, 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/123.wav?Expires=999')
    assert.equal(validateAndUpgradeDashScopeAudioUrl('http://127.0.0.1:8080/secret').ok, false)
    assert.equal(validateAndUpgradeDashScopeAudioUrl('http://100.100.100.200/latest/meta-data/').ok, false)
    assert.equal(validateAndUpgradeDashScopeAudioUrl('https://evil.example.com/a.wav').ok, false)

    // 600-char smart splitter
    const longText = `${'你好世界，这是一段测试长文本。'.repeat(50)}`
    const parts = splitDashScopeTtsText(longText, 540)
    assert.ok(parts.length >= 2)
    for (const p of parts) assert.ok(p.length <= 540)

    const dir = await mkdtemp(join(tmpdir(), 'pa-dashscope-tts-'))
    const hub = new HubCore({ stateFile: join(dir, 'hub.json') })
    await hub.init()
    const vault = new VoiceVault({ vaultFile: join(dir, 'vault.enc.json') })
    await vault.init()
    const up = await vault.upsertCredential({
      provider: 'dashscope',
      label: '阿里云百炼',
      apiKey: 'sk-dashscope-test-key-123456',
      models: [
        { kind: 'stt', model: 'qwen3-asr-flash-realtime', label: '千问实时听写' },
        { kind: 'tts', model: 'qwen3-tts-flash', label: '千问语音播报', voice: 'Cherry' },
      ],
    })

    const sampleWav = encodePcm16ToWav(Buffer.alloc(24000 * 2 * 0.05, 0x11), 24000, 1)
    let mode = 'http_oss'
    const seenDownloadUrls = []
    const seenVoices = []
    let ttsPostCount = 0

    const engine = new VoiceCopilotEngine({
      hub,
      vault,
      fetchImpl: async (url, init) => {
        if (String(url).includes('/services/aigc/multimodal-generation/generation')) {
          const req = JSON.parse(init.body)
          if (req?.input?.messages) {
            // Non-streaming DashScope REST STT
            assert.equal(req.model, 'qwen3-asr-flash')
            return createMockResponse({
              status: 200,
              json: { output: { choices: [{ message: { content: [{ text: '帮我跑一下单元测试' }] } }] } },
            })
          }
          ttsPostCount += 1
          seenVoices.push(req.input.voice)
          if (mode === 'http_oss') {
            // Real DashScope behavior: returns plain http:// OSS URL!
            return createMockResponse({
              status: 200,
              json: { output: { audio: { url: 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/live.wav?OSSAccessKeyId=test' } } },
            })
          }
          if (mode === 'html_err') {
            return createMockResponse({
              status: 200,
              json: { output: { audio: { url: 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/err.wav' } } },
            })
          }
          if (mode === 'mp3_pcm') {
            return createMockResponse({
              status: 200,
              json: { output: { audio: { url: 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/out.mp3' } } },
            })
          }
          return createMockResponse({
            status: 200,
            json: { output: { audio: { url: 'http://100.100.100.200/latest/meta-data/' } } },
          })
        }
        seenDownloadUrls.push(String(url))
        if (mode === 'html_err') {
          return createMockResponse({ status: 200, text: '<html>Error</html>', headers: { 'content-type': 'text/html' } })
        }
        if (mode === 'mp3_pcm') {
          return createMockResponse({ status: 200, buffer: Buffer.from('ID3mockmp3bytes'), headers: { 'content-type': 'audio/mpeg' } })
        }
        return createMockResponse({ status: 200, buffer: sampleWav, headers: { 'content-type': 'audio/wav' } })
      },
    })

    try {
      // 1. Real http:// OSS URL upgraded to https:// AND Tina normalized to Cherry AND >600-char text split into 2 calls!
      const resLong = await engine.runTts({
        text: longText,
        voice: 'Tina', // Qwen-Omni voice must be safely normalized to Cherry for qwen3-tts-flash
        outputFormat: 'pcm16',
        sampleRate: 16000,
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash' },
      })
      assert.equal(resLong.ok, true)
      assert.ok(ttsPostCount >= 2, 'Long text >540 chars must be split into multiple DashScope TTS calls')
      assert.ok(seenVoices.every(v => v === 'Cherry'), `Expected Tina normalized to Cherry, got ${seenVoices}`)
      assert.ok(seenDownloadUrls.every(u => u.startsWith('https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/')))

      // 2. Rejects text/html error pages returned from OSS
      mode = 'html_err'
      const resHtml = await engine.runTts({
        text: '测试异常页拦截',
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash' },
      })
      assert.equal(resHtml.ok, false)
      assert.match(resHtml.error, /非音频/)

      // 3. Rejects non-WAV MP3 bytes when PCM16 streaming is requested (no static noise!)
      mode = 'mp3_pcm'
      const resMp3Pcm = await engine.runTts({
        text: '测试 MP3 拒绝转 PCM',
        outputFormat: 'pcm16',
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash' },
      })
      assert.equal(resMp3Pcm.ok, false)
      assert.match(resMp3Pcm.error, /WAV/)

      // 4. Blocks cloud metadata SSRF
      mode = 'ssrf'
      const resSsrf = await engine.runTts({
        text: 'SSRF 拦截',
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash' },
      })
      assert.equal(resSsrf.ok, false)
      assert.match(resSsrf.error, /白名单|安全/)

      // 5. Non-streaming REST STT works with DashScope (maps qwen3-asr-flash-realtime -> qwen3-asr-flash)
      const sttRes = await engine.runSingleStt(
        { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-asr-flash-realtime' },
        { audioBase64: sampleWav.toString('base64'), mimeType: 'audio/wav', language: 'zh-CN' },
      )
      assert.equal(sttRes.ok, true)
      assert.equal(sttRes.text, '帮我跑一下单元测试')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('probes DashScope STT with explicit stt modelOverride (not omni), auto-binds DashScope TTS, and keeps Cherry first in TTS_VOICE_OPTIONS', async () => {
    // Frontend routing contracts
    assert.equal(TTS_VOICE_OPTIONS.dashscope[0].value, 'Cherry')
    assert.equal(TTS_VOICE_OPTIONS.dashscope.some(v => v.value === 'Tina'), false)
    assert.ok(STAGE_CAPABILITIES.dashscope.includes('tts'))
    assert.deepEqual(BUILTIN_PROVIDER_DIRECTORY.slice(0, 3).map(p => p.key), ['dashscope', 'volcengine_voice', 'gemini'])

    // Legacy DashScope credential without explicit models array still includes TTS qwen3-tts-flash + Cherry
    const legacyModels = getCredentialModels({ id: 'c_old', provider: 'dashscope', defaultModel: 'qwen3-asr-flash-realtime' })
    const legacyTts = legacyModels.find(m => m.kind === 'tts')
    assert.equal(legacyTts?.model, 'qwen3-tts-flash')
    assert.equal(legacyTts?.voice, 'Cherry')

    // Auto-assignment binds sttVal, brainVal, AND ttsVal for DashScope
    const autoSel = computeSmartDefaultSelection(
      { id: 'c_ds', provider: 'dashscope', models: legacyModels },
      { sttVal: 'native', brainVal: 'native', ttsVal: 'native' },
    )
    assert.equal(autoSel.sttVal, 'cred:c_ds')
    assert.equal(autoSel.brainVal, 'cred:c_ds')
    assert.equal(autoSel.ttsVal, 'cred:c_ds')

    // Probe checks WS URL uses stt model (qwen3-asr-flash-realtime), NOT qwen3.8-omni-flash-realtime
    const dir = await mkdtemp(join(tmpdir(), 'pa-dashscope-probe-'))
    const hub = new HubCore({ stateFile: join(dir, 'hub.json') })
    await hub.init()
    const vault = new VoiceVault({ vaultFile: join(dir, 'vault.enc.json') })
    await vault.init()
    const up = await vault.upsertCredential({
      provider: 'dashscope',
      label: '百炼 Key',
      apiKey: 'sk-dashscope-dual-probe-1234',
      models: [
        { kind: 'realtime', model: 'qwen3.8-omni-flash-realtime', label: 'Omni', voice: 'Tina' },
        { kind: 'stt', model: 'qwen3-asr-flash-realtime', label: '千问实时听写' },
        { kind: 'tts', model: 'qwen3-tts-flash', label: '千问语音播报', voice: 'Cherry' },
      ],
    })

    let probedWsUrl = ''
    const fakeWsFactory = url => {
      probedWsUrl = String(url)
      const ws = new EventEmitter()
      ws.readyState = 1
      ws.send = () => {}
      ws.close = () => { ws.readyState = 3 }
      setImmediate(() => {
        ws.emit('open')
        setImmediate(() => ws.emit('message', JSON.stringify({ type: 'session.created' })))
      })
      return ws
    }
    const sampleWav = encodePcm16ToWav(Buffer.alloc(1600, 0x05), 24000, 1)
    const engine = new VoiceCopilotEngine({
      hub,
      vault,
      connectWs: fakeWsFactory,
      fetchImpl: async () => createMockResponse({
        status: 200,
        json: { output: { audio: { data: sampleWav.toString('base64') } } },
      }),
    })
    try {
      const okRes = await engine.testCredential({ credId: up.credential.id })
      assert.equal(okRes.ok, true)
      assert.ok(probedWsUrl.includes('model=qwen3-asr-flash-realtime'), `Expected ASR model probe, got ${probedWsUrl}`)
      assert.equal(probedWsUrl.includes('omni'), false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('voice setup --provider dashscope binds both chatSttTarget and chatTtsTarget (qwen3-tts-flash)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-voice-cli-dash-'))
    const out = []
    try {
      const code = await runVoiceCommand(
        ['setup', '--provider', 'dashscope', '--api-key-env', 'TEST_DASHSCOPE_KEY', '--hub-url', 'https://hub.example.com', '--hub-token-env', 'TEST_HUB_TOKEN', '--no-test', '--json'],
        {
          dshHome: dir,
          env: { TEST_DASHSCOPE_KEY: 'sk-dashscope-abc123456', TEST_HUB_TOKEN: 'admin-token-123' },
          fetchImpl: async (url, init) => {
            const path = new URL(url).pathname
            const body = init?.body ? JSON.parse(init.body) : null
            if (path === '/api/voice/credentials' && init?.method === 'POST') {
              return createMockResponse({
                status: 200,
                json: { ok: true, credential: { id: 'cred-dash-1', provider: 'dashscope', label: body.label, maskedApiKey: 'sk-d…3456' } },
              })
            }
            if (path === '/api/voice/profiles') {
              return createMockResponse({ status: 200, json: { ok: true, profile: { id: 'prof-1', name: body.name } } })
            }
            return createMockResponse({ status: 200, json: { ok: true } })
          },
          stdout: m => out.push(m),
        },
      )
      assert.equal(code, 0)
      const parsed = JSON.parse(out.join('\n'))
      assert.equal(parsed.bound.chatSttTarget, 'cred:cred-dash-1::qwen3-asr-flash-realtime')
      assert.equal(parsed.bound.chatTtsTarget, 'cred:cred-dash-1::qwen3-tts-flash')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 4: Standalone daemon Feishu merge + multi-harness bridge + anti-hijack Feishu bootstrap', () => {
  it('daemon.mjs merges baseConfig defaults, calls bridge.dispose(), and FeishuBridge forwards external harness approvals/completions bidirectionally', async () => {
    const daemonSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'daemon.mjs'), 'utf8')
    assert.ok(daemonSrc.includes('config = { ...baseConfig, ...loadedSettings }'))
    assert.ok(daemonSrc.includes('bridge?.dispose?.()'))
    assert.ok(daemonSrc.includes('bridge.setHubAgent(hubAgent)'))

    // Real behavioral test: external Claude Code approval & completion forwarded to Feishu & approved via FeishuBridge!
    const sentCards = []
    const sentTexts = []
    const hubCommands = []
    const cfg = resolveConfig({ appId: 'cli_0123456789abcdef', allowedOpenIds: ['ou_owner'], hostName: 'Win-PC' })
    const transport = {
      sendCard: async (chatId, card) => { sentCards.push({ chatId, card }); return { messageId: 'm1' } },
      sendText: async (chatId, text) => { sentTexts.push({ chatId, text }); return { messageId: 'm2' } },
    }
    const bridge = new FeishuBridge({
      config: cfg,
      agents: { list: () => [], get: () => undefined },
      transport,
      initialControlChat: 'oc_owner_dm',
      initialRemoteState: { active: true, lastActivity: Date.now() },
      logger: { info() {}, warn() {}, error() {} },
    })
    bridge.setHubAgent({
      handleHubCommand: async cmd => {
        hubCommands.push(cmd)
        return { ok: true, code: cmd.code }
      },
    })

    // 1. HubAgent reports an external Claude Code task (running) + pending approval
    await bridge.notifyExternalHostState({
      tasks: [{ id: 'claude-sess-1', harness: 'claude', title: '修支付模块 Bug', status: 'running' }],
      approvals: [{ code: 'CLAUDE-7788', agentId: 'claude-sess-1', harness: 'claude', toolName: 'Bash', title: 'npm test', reason: '运行测试' }],
    })
    assert.equal(sentCards.length, 1)
    assert.equal(sentCards[0].chatId, 'oc_owner_dm')

    // 2. User taps Approve in Feishu -> delegates to hubAgent.handleHubCommand!
    await bridge.resolveApproval({
      chatId: 'oc_owner_dm',
      openId: 'ou_owner',
      code: 'CLAUDE-7788',
      decision: 'allowed-once',
    })
    assert.equal(hubCommands.length, 1)
    assert.equal(hubCommands[0].type, 'approve')
    assert.equal(hubCommands[0].code, 'CLAUDE-7788')
    assert.equal(hubCommands[0].allow, true)

    // 3. Task finishes -> Feishu sends completion notice
    await bridge.notifyExternalHostState({
      tasks: [{ id: 'claude-sess-1', harness: 'claude', title: '修支付模块 Bug', status: 'idle', lastOutput: '全部 18 项测试通过' }],
      approvals: [],
    })
    assert.ok(sentTexts.some(t => t.text.includes('任务已完成') && t.text.includes('修支付模块 Bug')))

    // 4. User sends `连接`/`任务` in standalone daemon -> sendSessions renders external tasks snapshot
    await bridge.sendSessions('oc_owner_dm')
    assert.ok(sentTexts.some(t => t.text.includes('检测到 1 个会话') && t.text.includes('修支付模块 Bug')))
    await bridge.dispose()
  })

  it('prevents Feishu whitelist hijacking via random /whoami <CODE> + p2p user check, resolves global playwright, subscribes event & card callback, and emits pure --json', async () => {
    const bootSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'lib', 'feishu-bootstrap.js'), 'utf8')
    assert.ok(bootSrc.includes('im.message.receive_v1'))
    assert.ok(bootSrc.includes('card.action.trigger'))
    assert.ok(bootSrc.includes('createBtn.waitFor'))

    // Unit-check anti-hijack filter directly
    assert.equal(isAuthorizedWhoamiEvent({
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_attacker' } },
      message: { chat_id: 'oc_1', chat_type: 'p2p', content: JSON.stringify({ text: 'hello' }) },
    }, 'AB12CD').ok, false)
    assert.equal(isAuthorizedWhoamiEvent({
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_attacker' } },
      message: { chat_id: 'oc_1', chat_type: 'p2p', content: JSON.stringify({ text: '/whoami' }) },
    }, 'AB12CD').ok, false)
    assert.equal(isAuthorizedWhoamiEvent({
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_group_spy' } },
      message: { chat_id: 'oc_grp', chat_type: 'group', content: JSON.stringify({ text: '/whoami AB12CD' }) },
    }, 'AB12CD').ok, false)
    assert.equal(isAuthorizedWhoamiEvent({
      sender: { sender_type: 'bot', sender_id: { open_id: 'ou_bot' } },
      message: { chat_id: 'oc_1', chat_type: 'p2p', content: JSON.stringify({ text: '/whoami AB12CD' }) },
    }, 'AB12CD').ok, false)
    assert.equal(isAuthorizedWhoamiEvent({
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_real_owner' } },
      message: { chat_id: 'oc_1', chat_type: 'p2p', content: JSON.stringify({ text: '/whoami ab12cd' }) },
    }, 'AB12CD').ok, true)

    // Global playwright-core resolution test (npm root -g)
    const fakeGlobalRoot = await mkdtemp(join(tmpdir(), 'pa-pw-global-'))
    try {
      await mkdir(join(fakeGlobalRoot, 'playwright-core'), { recursive: true })
      await writeFile(join(fakeGlobalRoot, 'playwright-core', 'index.mjs'), 'export const chromium = { launch: () => null }\n', 'utf8')
      const loadedPw = await loadPlaywrightDriver(null, {
        env: {},
        execImpl: async () => ({ stdout: `${fakeGlobalRoot}\n` }),
      })
      assert.equal(typeof loadedPw?.chromium?.launch, 'function')
    } finally {
      await rm(fakeGlobalRoot, { recursive: true, force: true })
    }

    // End-to-end bootstrap + hijack rejection + pure `--json` stdout via runFeishuCommand
    const dir = await mkdtemp(join(tmpdir(), 'pa-feishu-boot-'))
    const envFile = join(dir, 'feishu.env')
    await writeFile(envFile, 'FEISHU_HUB_URL=https://hub.up.railway.app\nFEISHU_HUB_TOKEN=hst_keepme\n', 'utf8')

    let capturedOnEvent = null
    const sentCards = []
    const jsonStdout = []
    try {
      const exitCode = await runFeishuCommand(['bootstrap', '--wait-sec', '5', '--json'], {
        dshHome: dir,
        env: {},
        stdout: m => jsonStdout.push(m),
        stderr: () => {},
        transportFactory: async opts => {
          capturedOnEvent = opts.onEvent
          return {
            connected: true,
            start: async () => { opts.onStatus('ready') },
            stop: async () => {},
            sendCard: async (chatId, card) => { sentCards.push({ chatId, card }) },
          }
        },
        fetchImpl: async url => {
          if (String(url).includes('tenant_access_token')) {
            return createMockResponse({ status: 200, json: { code: 0, tenant_access_token: 't-ok' } })
          }
          return createMockResponse({ status: 200, json: { code: 0, bot: { app_name: 'PocketAgents 助手', open_id: 'ou_bot' } } })
        },
        browserStepRunner: async ({ verifyCode, onCredentialsReady }) => {
          assert.match(verifyCode, /^[A-Z0-9]{6}$/)
          await onCredentialsReady({ appId: 'cli_fedcba9876543210', appSecret: 'sec_boot_999' })
          // First: attacker tries hijacking without the random code -> MUST be ignored!
          setTimeout(() => {
            void capturedOnEvent?.({
              sender: { sender_type: 'user', sender_id: { open_id: 'ou_attacker_blocked' } },
              message: { chat_id: 'oc_bad', chat_type: 'p2p', content: JSON.stringify({ text: '/whoami WRONG9' }) },
            })
            // Second: real owner sends exact p2p DM with random verifyCode -> MUST bind!
            void capturedOnEvent?.({
              sender: { sender_type: 'user', sender_id: { open_id: 'ou_huawei_owner' } },
              message: { chat_id: 'oc_owner_dm', chat_type: 'p2p', content: JSON.stringify({ text: `/whoami ${verifyCode}` }) },
            })
          }, 25)
          return { appId: 'cli_fedcba9876543210', appSecret: 'sec_boot_999', completedStages: ['login', 'create_app'] }
        },
      })
      assert.equal(exitCode, 0)
      // stdout MUST be 100% pure parseable JSON (zero human progress lines mixed in!)
      const parsed = JSON.parse(jsonStdout.join('\n'))
      assert.equal(parsed.ok, true)
      assert.equal(parsed.boundOpenId, 'ou_huawei_owner')
      assert.equal(parsed.testCardSent, true)
      assert.equal(sentCards.length, 1)
      assert.equal(sentCards[0].chatId, 'oc_owner_dm')

      const saved = parseEnvFile(await readFile(envFile, 'utf8'))
      assert.equal(saved.FEISHU_ALLOWED_OPEN_IDS, 'ou_huawei_owner')
      assert.equal(saved.FEISHU_HUB_URL, 'https://hub.up.railway.app')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('connect-host.sh strips optional quotes from feishu.env, serializeEnvMerged preserves custom keys, and browser detection works', async () => {
    const merged = serializeEnvMerged(
      'FEISHU_HUB_URL=https://old.example.com\nCUSTOM_KEY=keep_me\n',
      { FEISHU_HUB_URL: 'https://hub.up.railway.app', FEISHU_HOST_NAME: 'My Win PC' },
    )
    const parsed = parseEnvFile(merged)
    assert.equal(parsed.FEISHU_HUB_URL, 'https://hub.up.railway.app')
    assert.equal(parsed.CUSTOM_KEY, 'keep_me')
    assert.equal(parsed.FEISHU_HOST_NAME, 'My Win PC')

    const connectSh = await readFile(join(REPO_ROOT, 'connect-host.sh'), 'utf8')
    assert.ok(connectSh.includes('read_env_val()'), 'connect-host.sh must strip quotes from feishu.env cleanly')

    const winBrowser = detectSystemBrowserExecutable({
      platform: 'win32',
      env: { PROGRAMFILES: 'C:\\Program Files' },
      existsSyncImpl: p => p.includes('msedge.exe'),
    })
    assert.ok(winBrowser.endsWith('msedge.exe'))
    assert.ok(buildFeishuTestApprovalCard('测试助手').header.title.content.includes('测试助手'))
    assert.equal(buildFeishuAppConsoleUrls('cli_0123456789abcdef').event, 'https://open.feishu.cn/app/cli_0123456789abcdef/event')
    assert.ok(FEISHU_REQUIRED_PERMISSIONS.scopes.tenant.includes('cardkit:card:write'))
  })
})

describe('Huawei / Member Isolation / 0-Host Tab Switch / EN i18n / Push Badge Contracts', () => {
  it('recognizes HarmonyOS, OpenHarmony, HuaweiBrowser, HUAWEI & HONOR in detectClientDeviceName()', () => {
    const checkUa = ua => createAuthClient({ navigatorRef: { userAgent: ua } }).detectClientDeviceName()
    assert.equal(checkUa('Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 HuaweiBrowser/15.0'), '华为鸿蒙浏览器')
    assert.equal(checkUa('Mozilla/5.0 (Linux; HarmonyOS 4.2; HUAWEI ALN-AL00) AppleWebKit/537.36'), '华为鸿蒙手机')
    assert.equal(checkUa('Mozilla/5.0 (Linux; Android 12; HUAWEI NOH-AN00) Chrome/110.0'), '华为手机')
    assert.equal(checkUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edge/125.0'), 'Windows 浏览器')
  })

  it('setAddHostOsTab does NOT clobber Chats tab with Settings on 0-host home screen & uses log-safe PowerShell -Code invocation', () => {
    let settingsRenderCount = 0
    let sessionListInvalidated = 0
    let renderAllCount = 0
    let activeTab = 'chats'
    const ctrl = createHostManagementController({
      getHubState: () => ({
        hosts: [],
        enrollment: { code: 'WIN9-8765', expiresAt: Date.now() + 600_000, joinedCount: 0 },
      }),
      getCurrentTab: () => activeTab,
      locationRef: { origin: 'https://hub.up.railway.app' },
      invalidateSessionList: () => { sessionListInvalidated += 1 },
      renderSettingsTab: () => { settingsRenderCount += 1 },
      renderAll: () => { renderAllCount += 1 },
    })

    ctrl.setAddHostOsTab('win')
    assert.equal(settingsRenderCount, 0, 'Must NOT call renderSettingsTab when on Chats tab!')
    assert.equal(sessionListInvalidated, 1)
    assert.equal(renderAllCount, 1)

    const winHtml = ctrl.renderAddHostPanelHtml({ forceExpanded: true })
    assert.ok(winHtml.includes("scriptblock]::Create((irm &#39;https://hub.up.railway.app/install.ps1&#39;))) -Code &#39;WIN9-8765&#39;"))
    assert.equal(winHtml.includes('install.ps1?code='), false, 'Pairing code must stay out of URL query string')

    activeTab = 'settings'
    ctrl.setAddHostOsTab('unix')
    assert.equal(settingsRenderCount, 1, 'Should re-render Settings tab when currently on Settings tab')
  })

  it('enforces Member role isolation on Push / Settings / Badges and translates all new UI strings cleanly to English', async () => {
    // 1. Push badges map LAN & Feishu accurately (not 需主屏幕 / 查看)
    assert.deepEqual(
      computePushBadgeMeta('本机：局域网 http:// 地址不支持网页推送（升级 Railway https:// 公网，或华为/安卓用飞书机器人接提醒）'),
      { text: '需公网', tone: 'amber' },
    )
    assert.deepEqual(
      computePushBadgeMeta('本机：华为/安卓浏览器无谷歌推送服务，强烈推荐配飞书机器人（终端跑 npx pocketagents feishu bootstrap 一键扫码搞定）'),
      { text: '飞书提醒', tone: 'amber' },
    )

    // 2. Shared Member on Huawei + LAN sees ZERO admin Railway/feishu-bootstrap commands
    const statusEl = { textContent: '', style: {} }
    const listEl = { textContent: '' }
    const doc = { getElementById: id => (id === 'pushLocalStatus' ? statusEl : id === 'pushDeviceList' ? listEl : null) }
    const memberCtrl = createPushAndSecurityController({
      getHubState: () => ({ role: 'member', hosts: [] }),
      documentRef: doc,
      windowRef: { location: { protocol: 'http:', hostname: '192.168.31.88' } },
      navigatorRef: { userAgent: 'Mozilla/5.0 (Phone; OpenHarmony 5.0) HuaweiBrowser/15.0' },
    })
    await memberCtrl.refreshPushStatus(true)
    assert.equal(statusEl.textContent.includes('Railway'), false)
    assert.equal(statusEl.textContent.includes('feishu bootstrap'), false)

    // 3. EN i18n zero-Chinese check across all newly added strings
    const newUiStrings = [
      '需公网',
      '飞书提醒',
      '在浏览器中打开',
      '仅局域网模式',
      '升级公网',
      '⚠️ 当前为局域网 http:// 地址：',
      'Railway 固定公网 HTTPS',
      '在 Windows PowerShell 粘贴执行这一行（自动安装、无黑窗后台常驻、开机自启）：',
      '📋 复制 Windows 一行安装命令',
      '⚡ 复制 npx setup 命令',
      '启用手机锁屏实时推送',
      '👉 直达官方获取页面：https://bailian.console.aliyun.com/',
      '本机：局域网 http:// 地址不支持网页推送（升级 Railway https:// 公网，或华为/安卓用飞书机器人接提醒）',
      '本机：当前为局域网 http:// 地址，浏览器暂不支持网页推送',
      '通知权限已被拒绝：请在手机「设置 → 应用 → 浏览器 → 通知」中改为允许',
    ]
    for (const zh of newUiStrings) {
      const en = translateZhStringToEn(zh)
      assert.notEqual(en, zh, `Untranslated EN string: ${zh}`)
      assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `Leftover Chinese in EN: "${zh}" -> "${en}"`)
    }

    // 4. Built Vite bundle exists & respects strict JS (< 1050 KB) and CSS (< 250 KB) budgets
    const indexHtmlPath = join(REPO_ROOT, 'hub', 'public', 'index.html')
    assert.equal(existsSync(indexHtmlPath), true)
    const assetsDir = join(REPO_ROOT, 'hub', 'public', 'assets')
    const assetNames = await readdir(assetsDir)
    const mainJs = assetNames.find(f => /^index-[A-Za-z0-9_-]+\.js$/.test(f))
    const mainCss = assetNames.find(f => /^index-[A-Za-z0-9_-]+\.css$/.test(f))
    assert.ok(mainJs, 'Main Vite JS bundle must exist')
    assert.ok(mainCss, 'Main Vite CSS bundle must exist')
    const jsStat = await stat(join(assetsDir, mainJs))
    const cssStat = await stat(join(assetsDir, mainCss))
    assert.ok(jsStat.size < 1050 * 1024, `Main JS ${jsStat.size} bytes exceeded 1050 KB budget`)
    assert.ok(cssStat.size < 250 * 1024, `Main CSS ${cssStat.size} bytes exceeded 250 KB budget`)
  })

  it('Round-2 audit regressions: Feishu member isolation/disconnect/tombstone/toast, DashScope US STT/surrogates/realtime Tina, TopBar logout & EN i18n completeness', async () => {
    // 1. FeishuBridge defense-in-depth member isolation, disconnect completion silence, 60s approval tombstone, project cwd, multi-choice question, and failure toast
    const sentCards = []
    const sentTexts = []
    let hubShouldFail = false
    const cfg = resolveConfig({ appId: 'cli_0123456789abcdef', allowedOpenIds: ['ou_owner'], hostName: 'Win-PC' })
    const bridge = new FeishuBridge({
      config: cfg,
      agents: { list: () => [], get: () => undefined },
      transport: {
        sendCard: async (chatId, card) => { sentCards.push({ chatId, card }); return { messageId: 'm1' } },
        sendText: async (chatId, text) => { sentTexts.push({ chatId, text }); return { messageId: 'm2' } },
      },
      initialControlChat: 'oc_owner_dm',
      initialRemoteState: { active: false, lastActivity: 0 }, // disconnected!
      logger: { info() {}, warn() {}, error() {} },
    })
    bridge.setHubAgent({
      handleHubCommand: async cmd => (hubShouldFail ? { ok: false, error: '已过期' } : { ok: true, code: cmd.code }),
    })

    // Member task & approval MUST be dropped completely (never leaked to admin Feishu)
    await bridge.notifyExternalHostState({
      tasks: [
        { id: 'mem-task-1', ownerMemberId: 'mem_family', harness: 'claude', title: '家人私密会话', status: 'running' },
        { id: 'adm-task-1', harness: 'claude', title: '管理员任务', status: 'approval' },
      ],
      approvals: [
        { code: 'MEM-SECRET-1', ownerMemberId: 'mem_family', agentId: 'mem-task-1', toolName: 'Bash', title: '私密命令' },
        { code: 'ADM-OK-1', agentId: 'adm-task-1', harness: 'claude', toolName: 'Bash', title: '跑单测', cwd: '/Users/dev/pay-service' },
        { code: 'ADM-Q-1', agentId: 'adm-task-1', harness: 'dsh', kind: 'question', title: '选方案', reason: '方案A / 方案B' },
      ],
    })
    assert.equal(sentCards.length, 1, 'Only admin non-question approval should render Approve/Deny card')
    assert.equal(JSON.stringify(sentCards[0].card).includes('MEM-SECRET-1'), false)
    assert.equal(JSON.stringify(sentCards[0].card).includes('pay-service'), true, 'Approval card must resolve real project name from cwd')
    assert.ok(sentTexts.some(t => t.text.includes('多个选项') && t.text.includes('选方案')), 'Plain question must send Web UI choice guidance, not Approve/Deny card')

    // sendSessions shows 🔔 待审批 for status === 'approval' and excludes member tasks
    await bridge.sendSessions('oc_owner_dm')
    const sessionsMsg = sentTexts[sentTexts.length - 1]?.text || ''
    assert.equal(sessionsMsg.includes('家人私密会话'), false)
    assert.equal(sessionsMsg.includes('🔔 待审批'), true)

    // Disconnected remote mode MUST NOT push completion notifications
    const textCountBeforeDone = sentTexts.length
    await bridge.notifyExternalHostState({
      tasks: [{ id: 'adm-task-1', harness: 'claude', title: '管理员任务', status: 'running' }],
      approvals: [{ code: 'ADM-OK-1', agentId: 'adm-task-1', harness: 'claude', toolName: 'Bash', title: '跑单测' }],
    })
    await bridge.notifyExternalHostState({
      tasks: [{ id: 'adm-task-1', harness: 'claude', title: '管理员任务', status: 'idle', lastOutput: 'done' }],
      approvals: [{ code: 'ADM-OK-1', agentId: 'adm-task-1', harness: 'claude', toolName: 'Bash', title: '跑单测' }],
    })
    assert.equal(sentTexts.length, textCountBeforeDone, 'Disconnected Feishu mode must not spam task completion notices')

    // Approving ADM-OK-1 sets 60s tombstone so next tick does NOT re-send the card
    const okToast = await bridge.handleCardAction({
      operator: { openId: 'ou_owner' },
      chatId: 'oc_owner_dm',
      action: { value: { action: 'approve', code: 'ADM-OK-1' } },
      messageId: 'msg-1',
    })
    assert.equal(okToast.toast.type, 'success')
    await bridge.notifyExternalHostState({
      tasks: [],
      approvals: [{ code: 'ADM-OK-1', agentId: 'adm-task-1', harness: 'claude', toolName: 'Bash', title: '跑单测' }],
    })
    assert.equal(sentCards.length, 1, '60s tombstone must prevent duplicate card push right after approve')

    // Failed external approval returns error toast (not green success!)
    hubShouldFail = true
    await bridge.notifyExternalHostState({
      tasks: [],
      approvals: [{ code: 'ADM-FAIL-2', agentId: 'adm-task-1', harness: 'claude', toolName: 'Bash', title: '过期审批' }],
    })
    const errToast = await bridge.handleCardAction({
      operator: { openId: 'ou_owner' },
      chatId: 'oc_owner_dm',
      action: { value: { action: 'approve', code: 'ADM-FAIL-2' } },
      messageId: 'msg-2',
    })
    assert.equal(errToast.toast.type, 'error', 'Failed external approval must surface error toast')
    await bridge.dispose()

    // 2. serializeEnvMerged drops duplicate trailing keys so old duplicates cannot win
    const dedupEnv = serializeEnvMerged(
      'FEISHU_APP_ID=cli_old1\nOTHER=1\nFEISHU_APP_ID=cli_old2\n',
      { FEISHU_APP_ID: 'cli_new_final' },
    )
    assert.equal(parseEnvFile(dedupEnv).FEISHU_APP_ID, 'cli_new_final')
    assert.equal((dedupEnv.match(/FEISHU_APP_ID=/g) || []).length, 1)

    // 3. DashScope US/custom URL resolution, numeric code 200, non-JSON STT rejection, surrogate-safe split + segment cap, fallback maxBytes
    assert.equal(
      resolveDashScopeMultimodalUrl('https://dashscope-us.aliyuncs.com/compatible-mode/v1'),
      'https://dashscope-us.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    )
    assert.equal(
      resolveDashScopeMultimodalUrl('https://ws-proxy.example.com/v1'),
      'https://ws-proxy.example.com/api/v1/services/aigc/multimodal-generation/generation',
    )
    const emojiBoundary = `${'a'.repeat(19)}🚀${'b'.repeat(20)}`
    const emojiChunks = splitDashScopeTtsText(emojiBoundary, 20, 4)
    assert.ok(emojiChunks.every(c => !/[\uD800-\uDBFF]$/.test(c) && !/^[\uDC00-\uDFFF]/.test(c)), 'Must never split UTF-16 emoji surrogate pairs')
    assert.equal(splitDashScopeTtsText('测'.repeat(5000), 100, 5).length, 5, 'Must enforce maxSegments cap')

    // Fallback fetchImpl enforces maxBytes limit
    await assert.rejects(
      async () => {
        const res = await fetchWithTimeout(
          async () => createMockResponse({ status: 200, buffer: Buffer.alloc(1024, 1) }),
          'https://api.example.com/big',
          { maxBytes: 128 },
        )
        await res.arrayBuffer()
      },
      /exceeds 128 bytes limit/,
    )

    // Non-JSON HTTP 200 in DashScope STT returns ok: false (not silence: true) AND honors custom baseUrl
    const sttDir = await mkdtemp(join(tmpdir(), 'pa-ds-stt-r2-'))
    try {
      const hub = new HubCore({ stateFile: join(sttDir, 'hub.json') })
      await hub.init()
      const vault = new VoiceVault({ vaultFile: join(sttDir, 'vault.enc.json') })
      await vault.init()
      const up = await vault.upsertCredential({
        provider: 'dashscope',
        label: 'US 百炼',
        baseUrl: 'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
        apiKey: 'sk-us-test-key-1234',
      })
      let seenSttUrl = ''
      let seenSttBody = null
      let sttReplyMode = 'html'
      const engine = new VoiceCopilotEngine({
        hub,
        vault,
        fetchImpl: async (url, init) => {
          seenSttUrl = String(url)
          seenSttBody = JSON.parse(String(init?.body || '{}'))
          if (sttReplyMode === 'html') {
            return createMockResponse({ status: 200, text: '<html>Gateway Error</html>' })
          }
          return createMockResponse({
            status: 200,
            json: { code: 200, output: { choices: [{ message: { content: [{ text: 'hello world' }] } }] } },
          })
        },
      })
      const wav = encodePcm16ToWav(Buffer.alloc(320, 0), 16000, 1)
      const htmlRes = await engine.runSingleStt(
        { provider: 'dashscope', credId: up.credential.id },
        { audioBase64: wav.toString('base64'), mimeType: 'audio/wav', language: 'auto' },
      )
      assert.equal(htmlRes.ok, false, 'Non-JSON HTTP 200 must fail instead of returning silence: true')
      assert.equal(seenSttUrl, 'https://dashscope-us.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation')
      assert.equal(seenSttBody.parameters.asr_options.language, undefined, 'Auto language must not force zh/en')

      sttReplyMode = 'num200'
      const num200Res = await engine.runSingleStt(
        { provider: 'dashscope', credId: up.credential.id },
        { audioBase64: wav.toString('base64'), mimeType: 'audio/wav', language: 'en-US' },
      )
      assert.equal(num200Res.ok, true, 'Numeric code: 200 must succeed')
      assert.equal(num200Res.text, 'hello world')
    } finally {
      await rm(sttDir, { recursive: true, force: true })
    }

    // 4. DashScope catalog, routing, REALTIME_VOICE_OPTIONS vs TTS_VOICE_OPTIONS, and Huawei HTTPS member badge
    const vaultDash = VOICE_PROVIDER_CATALOG.find(p => p.id === 'dashscope')
    assert.ok(vaultDash?.capabilities.includes('tts'))
    assert.ok(vaultDash?.sampleModels?.tts?.includes('qwen3-tts-flash'))
    assert.equal(REALTIME_VOICE_OPTIONS.dashscope[0].value, 'Tina')
    assert.equal(TTS_VOICE_OPTIONS.dashscope[0].value, 'Cherry')
    assert.equal(inferStageModelForCred({ provider: 'dashscope', defaultModel: 'qwen-flash' }, 'tts'), 'qwen3-tts-flash')
    assert.equal(inferStageVoiceForCred({ provider: 'dashscope', defaultVoice: 'Tina' }), 'Cherry')
    assert.ok(getCredentialCapabilityBadges({ provider: 'dashscope' }).some(b => b.key === 'tts'))
    assert.deepEqual(
      computePushBadgeMeta('本机：华为/安卓浏览器暂不支持标准网页锁屏推送'),
      { text: '暂不支持', tone: 'amber' },
    )

    // 5. Verify TopBar positive admin check, VoiceProviderSheet defaults & REALTIME_VOICE_OPTIONS, and trimmed EN i18n keys
    const topBarSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'components', 'TopBar.tsx'), 'utf8')
    assert.ok(topBarSrc.includes("hubRole === 'admin'"))
    assert.ok(topBarSrc.includes('!isWechatInApp'))
    const sheetSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'components', 'VoiceProviderSheet.tsx'), 'utf8')
    assert.ok(sheetSrc.includes("useState('dashscope')"))
    assert.ok(sheetSrc.includes('REALTIME_VOICE_OPTIONS.dashscope'))
    const bootSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'lib', 'feishu-bootstrap.js'), 'utf8')
    assert.equal(bootSrc.includes("text=回调配置, text=Callback"), false, 'Invalid Playwright comma-separated text selector must be removed')

    for (const zh of [
      '暂不支持',
      '华为鸿蒙浏览器',
      '手机浏览器会拦截麦克风导致无法按住说话，且本地密钥不会自动同步到云端。建议先通过',
      '部署后再配模型，一次配好不白忙活。',
      '🎙️ 局域网 http:// 地址被手机浏览器禁用麦克风，请先用系统键盘语音输入',
      '⚠️ 浏览器自带语音识别在国内网络常不可达：建议在设置配置百炼/火山/Gemini 语音，或用键盘「🎤」',
      'Windows 模式：无需 macOS 辅助功能权限，通过原生协议与后台服务运行。',
    ]) {
      const en = translateZhStringToEn(zh)
      assert.notEqual(en, zh, `Missing EN translation: ${zh}`)
      assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `Leftover Chinese in EN: ${en}`)
    }
  })
})
