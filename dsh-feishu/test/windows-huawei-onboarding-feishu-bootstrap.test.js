import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer, detectLanOrigins } from '../../hub/server.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import { VoiceCopilotEngine, encodePcm16ToWav } from '../../hub/voice-copilot.js'
import {
  buildDshApprovalBridgeJs,
  buildDshUserQuestionBridgeJs,
  buildPlatformSpawnSpec,
  quoteWindowsCmdArg,
} from '../lib/harnesses/dsh-headless-adapter.js'
import { DshAcpRunner } from '../lib/harnesses/dsh-acp-adapter.js'
import { expandHome, parseEnvFile } from '../lib/config.js'
import { atomicWriteJsonFile } from '../lib/workspace-ops.js'
import { runFeishuCommand, runSetupCommand, runVoiceCommand } from '../lib/cli-setup.js'
import {
  FEISHU_REQUIRED_PERMISSIONS,
  buildFeishuAppConsoleUrls,
  buildFeishuTestApprovalCard,
  detectSystemBrowserExecutable,
  runFeishuBootstrap,
  saveFeishuEnvCredentials,
  serializeEnvMerged,
  verifyFeishuCredentials,
} from '../lib/feishu-bootstrap.js'
import { createAuthClient } from '../../hub/web/src/state/auth-client.js'
import { createHostManagementController } from '../../hub/web/src/features/host-management-controller.js'
import { createPushAndSecurityController } from '../../hub/web/src/features/push-and-security-controller.js'
import {
  BUILTIN_PROVIDER_DIRECTORY,
  STAGE_CAPABILITIES,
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

describe('Gate 2: Windows runtime bug fixes (spawn EINVAL, expandHome, file rename locks)', () => {
  it('routes Windows .cmd/.bat binaries through cmd.exe /d /s /c with verbatim quoting and keeps .exe/Unix direct', () => {
    assert.equal(quoteWindowsCmdArg('plain'), 'plain')
    assert.equal(quoteWindowsCmdArg('C:\\Program Files\\DeepSeek Harness\\dsh.cmd'), '"C:\\Program Files\\DeepSeek Harness\\dsh.cmd"')
    assert.equal(quoteWindowsCmdArg('100% & calc | whoami'), '"100%% & calc | whoami"')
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
    assert.ok(winCmd.args[3].includes('"C:\\Users\\Alice Smith\\AppData\\Local\\Programs\\DeepSeek Harness\\dsh.cmd"'))
    assert.ok(winCmd.args[3].includes('"C:\\Users\\Alice Smith\\.dsh\\acp-patch.yml"'))

    const winExe = buildPlatformSpawnSpec('C:\\Program Files\\dsh\\dsh.exe', ['--version'], { platform: 'win32' })
    assert.equal(winExe.isWindowsBatch, false)
    assert.equal(winExe.command, 'C:\\Program Files\\dsh\\dsh.exe')
    assert.deepEqual(winExe.args, ['--version'])
    assert.equal(winExe.spawnOptions.windowsHide, true)

    const macBin = buildPlatformSpawnSpec('/Applications/DeepSeek Harness.app/Contents/bin/dsh', ['--profile', 'headless'], { platform: 'darwin' })
    assert.equal(macBin.isWindowsBatch, false)
    assert.equal(macBin.command, '/Applications/DeepSeek Harness.app/Contents/bin/dsh')
    assert.deepEqual(macBin.spawnOptions, {})
  })

  it('expands both Unix ~/ and Windows ~\\ home paths cleanly', () => {
    const unixPath = expandHome('~/.dsh/feishu.env')
    const winPath = expandHome('~\\.dsh\\feishu.env')
    assert.equal(unixPath.startsWith('~'), false)
    assert.equal(winPath.startsWith('~'), false)
    assert.ok(unixPath.endsWith('feishu.env'))
    assert.ok(winPath.endsWith('feishu.env'))
    assert.equal(expandHome('~').startsWith('~'), false)
  })

  it('hardens atomicWriteJsonFile and DSH approval/question bridge scripts against Windows EPERM/EBUSY locks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-win-atomic-'))
    try {
      const target = join(dir, 'state.json')
      await atomicWriteJsonFile(target, { ok: true, count: 42 })
      const parsed = JSON.parse(await readFile(target, 'utf8'))
      assert.deepEqual(parsed, { ok: true, count: 42 })

      // Simulate Windows persistent EPERM lock on rename -> must fall back to direct write & clean tmp file
      let renameAttempts = 0
      await atomicWriteJsonFile(
        target,
        { ok: true, count: 99, windowsFallback: true },
        {
          renameImpl: async () => {
            renameAttempts += 1
            const err = new Error('EPERM: operation not permitted, rename')
            err.code = 'EPERM'
            throw err
          },
        },
      )
      assert.equal(renameAttempts, 5)
      const parsed2 = JSON.parse(await readFile(target, 'utf8'))
      assert.deepEqual(parsed2, { ok: true, count: 99, windowsFallback: true })

      const approvalJs = buildDshApprovalBridgeJs('dsh-headless')
      const questionJs = buildDshUserQuestionBridgeJs('dsh-headless')
      assert.match(approvalJs, /EPERM|EBUSY|EACCES/)
      assert.match(questionJs, /EPERM|EBUSY|EACCES/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('skips bash enable-turbo.sh on win32 in hub-agent.js and routes DshAcpRunner through buildPlatformSpawnSpec', async () => {
    const hubAgentSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'lib', 'hub-agent.js'), 'utf8')
    assert.match(hubAgentSrc, /process\.platform !== ['"]win32['"]/)
    assert.match(hubAgentSrc, /windowsHide:\s*true/)

    const acpSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'lib', 'harnesses', 'dsh-acp-adapter.js'), 'utf8')
    assert.ok(acpSrc.includes('buildPlatformSpawnSpec'))

    // Smoke-check DshAcpRunner spawns cleanly via injected spawnImpl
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
      const runner = new DshAcpRunner({
        dshHome: dir,
        binaryPath: '/tmp/fake-dsh',
        spawnImpl: fakeSpawn,
      })
      await runner.ensureConnected()
      assert.equal(calls.length, 1)
      assert.equal(calls[0].cmd, '/tmp/fake-dsh')
      assert.ok(calls[0].args.includes('acp'))
      runner.shutdown()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 1 & 2: Windows PowerShell installer, /install.ps1 route & virtual LAN adapter filtering', () => {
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
      'Loopback Pseudo-Interface 1': [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
      '以太网': [{ family: 'IPv4', internal: false, address: '10.0.0.12' }],
      'WLAN': [{ family: 'IPv4', internal: false, address: '192.168.31.88' }],
    }
    const origins = detectLanOrigins(8788, { interfaces: winInterfaces })
    assert.deepEqual(origins, ['http://192.168.31.88:8788', 'http://10.0.0.12:8788'])

    // Clash TUN even under a generic adapter name (198.18.0.0/15) must still be filtered out
    const fakeIpOnly = detectLanOrigins(8788, {
      interfaces: {
        'Ethernet 3': [{ family: 'IPv4', internal: false, address: '198.18.0.1' }],
        'en0': [{ family: 'IPv4', internal: false, address: '192.168.1.25' }],
        'utun4': [{ family: 'IPv4', internal: false, address: '10.200.0.2' }],
        'awdl0': [{ family: 'IPv4', internal: false, address: '169.254.5.6' }],
      },
    })
    assert.deepEqual(fakeIpOnly, ['http://192.168.1.25:8788'])
  })

  it('serves /install.ps1 and /connect-host.ps1 with dynamic HUB URL + sanitized join code and blocks script injection', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-ps1-hub-'))
    const hub = new HubCore({ stateFile: join(dir, 'hub-state.json') })
    await hub.init()
    const { server } = createHubServer({ hub, token: 'test-token-123456' })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}`
    try {
      const res1 = await fetch(`${base}/install.ps1?code=abcd-1234`)
      assert.equal(res1.status, 200)
      const body1 = await res1.text()
      assert.ok(body1.includes(`$DEFAULT_HUB_URL = "${base}"`))
      assert.ok(body1.includes(`$DEFAULT_JOIN_CODE = "ABCD-1234"`))
      assert.ok(body1.includes('schtasks'))
      assert.ok(body1.includes('icacls'))

      // Malicious code injection attempt must be dropped cleanly
      const res2 = await fetch(`${base}/connect-host.ps1?code=${encodeURIComponent("ABCD';calc.exe#'")}`)
      assert.equal(res2.status, 200)
      const body2 = await res2.text()
      assert.ok(body2.includes('$DEFAULT_JOIN_CODE = ""'))
      assert.equal(body2.includes('calc.exe'), false)

      // Packaging files must include connect-host.ps1
      const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'))
      assert.ok(pkg.files.includes('connect-host.ps1'))
      const dockerfile = await readFile(join(REPO_ROOT, 'Dockerfile'), 'utf8')
      assert.ok(dockerfile.includes('connect-host.ps1'))
      const deployVm = await readFile(join(REPO_ROOT, 'deploy-vm.sh'), 'utf8')
      assert.ok(deployVm.includes('connect-host.ps1'))
    } finally {
      await new Promise(r => server.close(r))
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('connect-host.ps1 has balanced delimiters and required Windows enrollment features', async () => {
    const ps1 = await readFile(join(REPO_ROOT, 'connect-host.ps1'), 'utf8')
    assert.ok(ps1.includes('[switch]$Uninstall'))
    assert.ok(ps1.includes('[switch]$DryRun'))
    assert.ok(ps1.includes('[switch]$NoService'))
    assert.ok(ps1.includes('wscript.exe'))
    assert.ok(ps1.includes('DeepSeek Harness'))
    assert.ok(ps1.includes('/api/hosts/join'))
    assert.ok(ps1.includes('icacls'))
    // Quick brace balance sanity check (excluding comments/strings with simple count parity)
    const openBraces = (ps1.match(/\{/g) || []).length
    const closeBraces = (ps1.match(/\}/g) || []).length
    assert.equal(openBraces, closeBraces, 'connect-host.ps1 braces must be balanced')
  })
})

describe('Gate 1 & 2: Bundled `npx pocketagents setup` CLI', () => {
  it('outputs structured preflight JSON, transparent Railway pricing, and blocks raw --token argv', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-cli-setup-'))
    try {
      // 1. Security block on raw --token
      const errLines = []
      const blockedCode = await runSetupCommand(['--url', 'https://demo.up.railway.app', '--token', 'secret123'], {
        dshHome: dir,
        stderr: m => errLines.push(m),
      })
      assert.equal(blockedCode, 2)
      assert.match(errLines.join('\n'), /Security block/i)

      // 2. Preflight JSON with clear 2-mode split + honest 3 voice providers
      const out1 = []
      const code1 = await runSetupCommand(['--json'], {
        dshHome: dir,
        claudeHome: join(dir, 'claude'),
        env: {},
        platform: 'win32',
        execImpl: async (_cmd, args) => {
          if (args[0] === 'railway') return { stdout: 'C:\\railway.exe' }
          throw new Error('not found')
        },
        stdout: m => out1.push(m),
      })
      assert.equal(code1, 0)
      const preflight = JSON.parse(out1.join('\n'))
      assert.equal(preflight.ok, true)
      assert.equal(preflight.platform, 'win32')
      assert.equal(preflight.hasRailwayCli, true)
      assert.equal(preflight.recommendations.modeChoice.length, 2)
      assert.deepEqual(
        preflight.recommendations.voiceProviders.map(v => v.id),
        ['dashscope', 'gemini', 'volcengine_voice'],
      )
      assert.equal(preflight.recommendations.feishuCommand, 'npx pocketagents feishu bootstrap')

      // 3. Railway guide JSON
      const out2 = []
      const code2 = await runSetupCommand(['--railway', '--json'], {
        dshHome: dir,
        env: {},
        execImpl: async () => { throw new Error('missing') },
        stdout: m => out2.push(m),
      })
      assert.equal(code2, 0)
      const rw = JSON.parse(out2.join('\n'))
      assert.equal(rw.hasRailwayCli, false)
      assert.ok(rw.deployTemplateUrl.includes('railway.com'))
      assert.match(rw.pricingNote, /\$5/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('enrolls host with --url + --code in 1 command while preserving existing Feishu credentials', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-cli-enroll-'))
    const claudeDir = join(dir, '.claude')
    await mkdir(claudeDir, { recursive: true })
    await mkdir(join(dir, 'profiles', 'desktop'), { recursive: true })
    const envFile = join(dir, 'feishu.env')
    await writeFile(envFile, 'FEISHU_APP_ID="cli_aaaaaaaaaaaaaaaa"\nFEISHU_APP_SECRET="existing-secret"\n', 'utf8')

    let hookInstalled = false
    let dshBridgeRegistered = false
    const fakeToken = `hst_${'a'.repeat(48)}`
    const out = []
    try {
      const code = await runSetupCommand(
        ['--url', 'https://my-hub.up.railway.app', '--code', 'ab12-cd34', '--name', 'Home-Win-PC', '--no-start', '--json'],
        {
          dshHome: dir,
          claudeHome: claudeDir,
          env: {},
          platform: 'darwin',
          fetchImpl: async (url, init) => {
            assert.equal(url, 'https://my-hub.up.railway.app/api/hosts/join')
            const body = JSON.parse(init.body)
            assert.equal(body.code, 'AB12-CD34')
            assert.equal(body.hostName, 'Home-Win-PC')
            return createMockResponse({ status: 200, json: { ok: true, hostToken: fakeToken } })
          },
          installClaudeHookImpl: () => {
            hookInstalled = true
            return { ok: true }
          },
          registerDshBridgeImpl: () => {
            dshBridgeRegistered = true
            return { ok: true }
          },
          stdout: m => out.push(m),
        },
      )
      assert.equal(code, 0)
      const res = JSON.parse(out.join('\n'))
      assert.equal(res.ok, true)
      assert.equal(res.httpsReady, true)
      assert.equal(res.claudeHookOk, true)
      assert.equal(res.dshBridgeOk, true)
      assert.equal(hookInstalled, true)
      assert.equal(dshBridgeRegistered, true)

      const saved = parseEnvFile(await readFile(envFile, 'utf8'))
      assert.equal(saved.FEISHU_HUB_URL, 'https://my-hub.up.railway.app')
      assert.equal(saved.FEISHU_HUB_TOKEN, fakeToken)
      assert.equal(saved.FEISHU_HOST_NAME, 'Home-Win-PC')
      assert.equal(saved.FEISHU_APP_ID, 'cli_aaaaaaaaaaaaaaaa')
      assert.equal(saved.FEISHU_APP_SECRET, 'existing-secret')
      const st = await stat(envFile)
      assert.equal(st.mode & 0o777, 0o600)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 3: Alibaba Bailian (DashScope) Qwen-TTS, honest 3-provider diagnostics & Voice CLI', () => {
  it('synthesizes DashScope qwen3-tts-flash via output.audio.url (WAV -> PCM16) and inline output.audio.data, and enforces SSRF checks', async () => {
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
        { kind: 'stt', model: 'fun-asr-realtime', label: 'fun-asr-realtime' },
        { kind: 'tts', model: 'qwen3-tts-flash', label: 'qwen3-tts-flash', voice: 'Cherry' },
      ],
    })
    assert.equal(up.ok, true)

    const samplePcm = Buffer.alloc(24000 * 2 * 0.1, 0x11)
    const sampleWav = encodePcm16ToWav(samplePcm, 24000, 1)

    let mode = 'url'
    const fetchMock = async (url, init) => {
      if (String(url).includes('/services/aigc/multimodal-generation/generation')) {
        const req = JSON.parse(init.body)
        assert.equal(req.model, 'qwen3-tts-flash')
        assert.equal(req.input.voice, 'Cherry')
        if (mode === 'url') {
          return createMockResponse({
            status: 200,
            json: { output: { audio: { url: 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/demo.wav' } } },
          })
        }
        if (mode === 'ssrf') {
          return createMockResponse({
            status: 200,
            json: { output: { audio: { url: 'http://127.0.0.1:8080/internal-secret' } } },
          })
        }
        return createMockResponse({
          status: 200,
          json: { output: { audio: { data: sampleWav.toString('base64') } } },
        })
      }
      if (String(url).startsWith('https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/')) {
        return createMockResponse({
          status: 200,
          buffer: sampleWav,
          headers: { 'content-type': 'audio/wav' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }

    const engine = new VoiceCopilotEngine({ hub, vault, fetchImpl: fetchMock })
    try {
      // 1. URL-based WAV download + PCM16 resample to 16kHz
      const resUrl = await engine.runTts({
        text: '测试百炼语音合成',
        outputFormat: 'pcm16',
        sampleRate: 16000,
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash', voice: 'Cherry' },
      })
      assert.equal(resUrl.ok, true)
      assert.equal(resUrl.provider, 'dashscope')
      assert.equal(resUrl.sampleRate, 16000)
      assert.ok(Buffer.isBuffer(resUrl.pcmBuffer) && resUrl.pcmBuffer.length > 0)

      // 2. Inline base64 data path
      mode = 'inline'
      const resInline = await engine.runTts({
        text: '测试内联音频',
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash', voice: 'Cherry' },
      })
      assert.equal(resInline.ok, true)
      assert.equal(resInline.mimeType, 'audio/wav')
      assert.ok(resInline.byteLength > 44)

      // 3. SSRF check blocks loopback/plain-http OSS redirect
      mode = 'ssrf'
      const resSsrf = await engine.runTts({
        text: 'SSRF 拦截测试',
        stageOverride: { provider: 'dashscope', credId: up.credential.id, model: 'qwen3-tts-flash', voice: 'Cherry' },
      })
      assert.equal(resSsrf.ok, false)
      assert.match(resSsrf.error, /HTTPS|安全/i)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('runs dual STT+TTS health probe for DashScope and explains provider errors in plain Chinese with exact URLs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-dashscope-health-'))
    const hub = new HubCore({ stateFile: join(dir, 'hub.json') })
    await hub.init()
    const vault = new VoiceVault({ vaultFile: join(dir, 'vault.enc.json') })
    await vault.init()
    const up = await vault.upsertCredential({
      provider: 'dashscope',
      label: '百炼 Key',
      apiKey: 'sk-dashscope-dual-probe-1234',
      models: [
        { kind: 'stt', model: 'fun-asr-realtime', label: 'fun-asr-realtime' },
        { kind: 'tts', model: 'qwen3-tts-flash', label: 'qwen3-tts-flash', voice: 'Cherry' },
      ],
    })

    const fakeWsFactory = () => {
      const ws = new EventEmitter()
      ws.readyState = 1
      ws.send = raw => {
        try {
          const msg = JSON.parse(String(raw))
          if (msg?.header?.action === 'run-task') {
            setImmediate(() => {
              ws.emit('message', JSON.stringify({ header: { event: 'task-started', task_id: msg.header.task_id } }))
            })
          }
        } catch { }
      }
      ws.close = () => { ws.readyState = 3 }
      setImmediate(() => ws.emit('open'))
      return ws
    }

    const sampleWav = encodePcm16ToWav(Buffer.alloc(1600, 0x05), 24000, 1)
    let ttsShouldFail = false
    const engine = new VoiceCopilotEngine({
      hub,
      vault,
      connectWs: fakeWsFactory,
      fetchImpl: async url => {
        if (String(url).includes('/multimodal-generation/generation')) {
          if (ttsShouldFail) {
            return createMockResponse({ status: 401, json: { message: 'InvalidApiKey' } })
          }
          return createMockResponse({ status: 200, json: { output: { audio: { data: sampleWav.toString('base64') } } } })
        }
        throw new Error(`Unexpected URL: ${url}`)
      },
    })

    try {
      const okRes = await engine.testCredential({ credId: up.credential.id })
      assert.equal(okRes.ok, true)
      assert.equal(okRes.asrOk, true)
      assert.equal(okRes.ttsOk, true)
      assert.match(okRes.summary, /听写连通.*播报连通/)

      ttsShouldFail = true
      const partialRes = await engine.testCredential({ credId: up.credential.id })
      assert.equal(partialRes.ok, false)
      assert.equal(partialRes.partialOk, true)
      assert.equal(partialRes.asrOk, true)
      assert.equal(partialRes.ttsOk, false)
      assert.match(partialRes.error, /bailian\.console\.aliyun\.com/)

      // Verify plain-Chinese targeted explanations for Volcengine & Gemini
      const volcHint = engine._explainVoiceError('401 Unauthorized invalid x-api-key', 'volcengine_voice')
      assert.ok(volcHint.includes('console.volcengine.com/speech/new'))
      assert.ok(volcHint.includes('火山方舟'))

      const geminiHint = engine._explainVoiceError('fetch failed ECONNREFUSED', 'gemini')
      assert.ok(geminiHint.includes('Railway'))

      // Verify frontend directory lists dashscope with TTS + all 3 honest direct consoleUrls
      assert.ok(STAGE_CAPABILITIES.dashscope.includes('tts'))
      const topKeys = BUILTIN_PROVIDER_DIRECTORY.slice(0, 3).map(p => p.key)
      assert.deepEqual(topKeys, ['dashscope', 'volcengine_voice', 'gemini'])
      for (const key of topKeys) {
        const entry = BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === key)
        assert.ok(entry?.consoleUrl?.startsWith('https://'), `${key} must expose official consoleUrl`)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('voice setup --provider dashscope binds both chatSttTarget and chatTtsTarget (qwen3-tts-flash)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-voice-cli-dash-'))
    const calls = []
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
            calls.push({ method: init?.method || 'GET', path, body })
            if (path === '/api/voice/credentials' && init?.method === 'POST') {
              return createMockResponse({
                status: 200,
                json: { ok: true, credential: { id: 'cred-dash-1', provider: 'dashscope', label: body.label, maskedApiKey: 'sk-d…3456' } },
              })
            }
            if (path === '/api/voice/prefs') {
              return createMockResponse({ status: 200, json: { ok: true } })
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
      assert.equal(parsed.ok, true)
      assert.equal(parsed.bound.chatSttTarget, 'cred:cred-dash-1::qwen3-asr-flash-realtime')
      assert.equal(parsed.bound.chatTtsTarget, 'cred:cred-dash-1::qwen3-tts-flash')
      const credCall = calls.find(c => c.path === '/api/voice/credentials')
      assert.ok(credCall.body.models.some(m => m.kind === 'tts' && m.model === 'qwen3-tts-flash'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Gate 4: Standalone daemon Feishu bridge fix & automated `feishu bootstrap/verify/permissions` CLI', () => {
  it('daemon.mjs instantiates FeishuTransport when FEISHU_APP_ID & FEISHU_APP_SECRET exist and stops it cleanly', async () => {
    const daemonSrc = await readFile(join(REPO_ROOT, 'dsh-feishu', 'daemon.mjs'), 'utf8')
    assert.ok(daemonSrc.includes("import('./lib/feishu-transport.js')"))
    assert.ok(daemonSrc.includes('new FeishuTransport'))
    assert.ok(daemonSrc.includes('transport: feishuTransport'))
    assert.ok(daemonSrc.includes('feishuTransport.start()'))
    assert.ok(daemonSrc.includes('feishuTransport?.stop?.()'))
    assert.ok(daemonSrc.includes('bridge.startNotifier()'))
  })

  it('exports valid Feishu permissions JSON, deep console URLs, system browser detection, and merged env serializer', () => {
    assert.ok(Array.isArray(FEISHU_REQUIRED_PERMISSIONS.scopes.tenant))
    assert.ok(FEISHU_REQUIRED_PERMISSIONS.scopes.tenant.includes('im:message'))
    assert.ok(FEISHU_REQUIRED_PERMISSIONS.scopes.tenant.includes('im:message.p2p_msg:readonly'))
    assert.ok(FEISHU_REQUIRED_PERMISSIONS.scopes.tenant.includes('cardkit:card:write'))

    const urls = buildFeishuAppConsoleUrls('cli_0123456789abcdef')
    assert.equal(urls.auth, 'https://open.feishu.cn/app/cli_0123456789abcdef/auth')
    assert.equal(urls.event, 'https://open.feishu.cn/app/cli_0123456789abcdef/event')

    const merged = serializeEnvMerged(
      'FEISHU_HUB_URL="https://hub.up.railway.app"\nFEISHU_APP_ID="old"\n',
      { FEISHU_APP_ID: 'cli_0123456789abcdef', FEISHU_APP_SECRET: 'new-sec' },
    )
    const parsed = parseEnvFile(merged)
    assert.equal(parsed.FEISHU_HUB_URL, 'https://hub.up.railway.app')
    assert.equal(parsed.FEISHU_APP_ID, 'cli_0123456789abcdef')
    assert.equal(parsed.FEISHU_APP_SECRET, 'new-sec')

    const winBrowser = detectSystemBrowserExecutable({
      platform: 'win32',
      env: { PROGRAMFILES: 'C:\\Program Files' },
      existsSyncImpl: p => p.includes('msedge.exe'),
    })
    assert.ok(winBrowser.endsWith('msedge.exe'))

    const card = buildFeishuTestApprovalCard('测试助手')
    assert.ok(card.header.title.content.includes('测试助手'))
  })

  it('verifies Feishu credentials (OpenAPI + bot info + WebSocket ready) and handles failure modes', async () => {
    // Bad App ID
    const badId = await verifyFeishuCredentials({ appId: 'invalid_id', appSecret: 'sec' })
    assert.equal(badId.ok, false)
    assert.match(badId.error, /cli_/)

    // Valid token + bot + WS ready
    let stopped = false
    const okRes = await verifyFeishuCredentials({
      appId: 'cli_0123456789abcdef',
      appSecret: 'sec_live_123',
      fetchImpl: async url => {
        if (String(url).includes('tenant_access_token')) {
          return createMockResponse({ status: 200, json: { code: 0, tenant_access_token: 't-token-xyz' } })
        }
        if (String(url).includes('/bot/v3/info')) {
          return createMockResponse({ status: 200, json: { code: 0, bot: { app_name: 'PocketAgents 助手', open_id: 'ou_bot1' } } })
        }
        throw new Error(`Unexpected URL: ${url}`)
      },
      transportFactory: async opts => ({
        connected: false,
        start: async () => { opts.onStatus('ready') },
        stop: async () => { stopped = true },
      }),
    })
    assert.equal(okRes.ok, true)
    assert.equal(okRes.tokenOk, true)
    assert.equal(okRes.botOk, true)
    assert.equal(okRes.botName, 'PocketAgents 助手')
    assert.equal(okRes.wsReady, true)
    assert.equal(stopped, true)
  })

  it('runs automated `feishu bootstrap` end-to-end: starts live WS before event save, captures /whoami open_id, sends test card & degrades gracefully without Playwright', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-feishu-boot-'))
    const envFile = join(dir, 'feishu.env')
    await writeFile(envFile, 'FEISHU_HUB_URL="https://hub.up.railway.app"\nFEISHU_HUB_TOKEN="hst_keepme"\n', 'utf8')

    const stageOrder = []
    const sentCards = []
    let capturedOnEvent = null
    const mockTransportFactory = async opts => {
      capturedOnEvent = opts.onEvent
      return {
        connected: false,
        start: async () => {
          stageOrder.push('ws_started')
          opts.onStatus('ready')
        },
        stop: async () => {
          stageOrder.push('ws_stopped')
        },
        sendCard: async (chatId, card) => {
          sentCards.push({ chatId, card })
        },
      }
    }

    try {
      // 1. Automated path with injected browserStepRunner (simulating Playwright clicks)
      const res = await runFeishuBootstrap({
        dshHome: dir,
        env: {},
        stdout: () => { },
        stderr: () => { },
        waitWhoamiSec: 5,
        transportFactory: mockTransportFactory,
        fetchImpl: async url => {
          if (String(url).includes('tenant_access_token')) {
            return createMockResponse({ status: 200, json: { code: 0, tenant_access_token: 't-ok' } })
          }
          if (String(url).includes('/bot/v3/info')) {
            return createMockResponse({ status: 200, json: { code: 0, bot: { app_name: 'PocketAgents 助手', open_id: 'ou_bot' } } })
          }
          return createMockResponse({ status: 200, json: { code: 0 } })
        },
        browserStepRunner: async ({ onCredentialsReady }) => {
          stageOrder.push('browser_created_app')
          const { wsReady } = await onCredentialsReady({
            appId: 'cli_fedcba9876543210',
            appSecret: 'sec_boot_999',
          })
          assert.equal(wsReady, true)
          stageOrder.push('browser_saved_long_connection_event')
          // Simulate user sending /whoami right after publish
          setTimeout(() => {
            void capturedOnEvent?.({
              sender: { sender_id: { open_id: 'ou_huawei_user_123' } },
              message: { chat_id: 'oc_dm_chat_001' },
            })
          }, 30)
          return {
            appId: 'cli_fedcba9876543210',
            appSecret: 'sec_boot_999',
            completedStages: ['login', 'create_app', 'read_credentials', 'bot_enabled', 'permissions_imported', 'event_long_connection', 'version_published'],
          }
        },
      })

      assert.equal(res.ok, true)
      assert.equal(res.appId, 'cli_fedcba9876543210')
      assert.equal(res.boundOpenId, 'ou_huawei_user_123')
      assert.equal(res.testCardSent, true)
      // Critical ordering invariant: live WebSocket MUST be started BEFORE saving long-connection event subscription
      assert.ok(stageOrder.indexOf('ws_started') < stageOrder.indexOf('browser_saved_long_connection_event'))
      assert.equal(sentCards.length, 1)
      assert.equal(sentCards[0].chatId, 'oc_dm_chat_001')

      // Hub settings preserved + Feishu credentials & open_id persisted
      const saved = parseEnvFile(await readFile(envFile, 'utf8'))
      assert.equal(saved.FEISHU_HUB_URL, 'https://hub.up.railway.app')
      assert.equal(saved.FEISHU_HUB_TOKEN, 'hst_keepme')
      assert.equal(saved.FEISHU_APP_ID, 'cli_fedcba9876543210')
      assert.equal(saved.FEISHU_APP_SECRET, 'sec_boot_999')
      assert.equal(saved.FEISHU_ALLOWED_OPEN_IDS, 'ou_huawei_user_123')

      // 2. Graceful fallback when Playwright is not installed
      const fallbackDir = await mkdtemp(join(tmpdir(), 'pa-feishu-nopw-'))
      try {
        const fbOut = []
        const fb = await runFeishuBootstrap({
          dshHome: fallbackDir,
          env: {},
          stdout: m => fbOut.push(m),
          stderr: () => { },
          playwrightLoader: async () => null,
        })
        assert.equal(fb.ok, false)
        assert.equal(fb.mode, 'manual_guide')
        assert.equal(fb.needsPlaywright, true)
        assert.ok(fbOut.join('\n').includes('im:message.p2p_msg:readonly'))
      } finally {
        await rm(fallbackDir, { recursive: true, force: true })
      }

      // 3. CLI rejects raw --app-secret flag & supports `feishu permissions --json`
      const secErr = []
      const blockCode = await runFeishuCommand(['setup', '--app-id', 'cli_0123456789abcdef', '--app-secret', 'leak'], {
        dshHome: dir,
        stderr: m => secErr.push(m),
      })
      assert.equal(blockCode, 2)
      assert.match(secErr.join('\n'), /Security block/i)

      const permOut = []
      const permCode = await runFeishuCommand(['permissions', '--app-id', 'cli_0123456789abcdef', '--json'], {
        dshHome: dir,
        stdout: m => permOut.push(m),
      })
      assert.equal(permCode, 0)
      const permJson = JSON.parse(permOut.join('\n'))
      assert.equal(permJson.urls.auth, 'https://open.feishu.cn/app/cli_0123456789abcdef/auth')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Huawei / HarmonyOS / Windows / WeChat / LAN Web UX contracts', () => {
  it('recognizes HarmonyOS, OpenHarmony, HuaweiBrowser, HUAWEI & HONOR in detectClientDeviceName()', () => {
    const checkUa = ua => createAuthClient({ navigatorRef: { userAgent: ua } }).detectClientDeviceName()
    assert.equal(checkUa('Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 HuaweiBrowser/15.0'), '华为鸿蒙浏览器')
    assert.equal(checkUa('Mozilla/5.0 (Linux; HarmonyOS 4.2; HUAWEI ALN-AL00) AppleWebKit/537.36'), '华为鸿蒙手机')
    assert.equal(checkUa('Mozilla/5.0 (Linux; Android 12; HUAWEI NOH-AN00) Chrome/110.0'), '华为手机')
    assert.equal(checkUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edge/125.0'), 'Windows 浏览器')
  })

  it('switches Add Computer panel cleanly between Mac/Linux bash and Windows PowerShell commands', () => {
    const ctrl = createHostManagementController({
      getHubState: () => ({
        hosts: [],
        enrollment: { code: 'WIN9-8765', expiresAt: Date.now() + 600_000, joinedCount: 0 },
      }),
      locationRef: { origin: 'https://hub.up.railway.app' },
    })

    ctrl.setAddHostOsTab('win')
    const winHtml = ctrl.renderAddHostPanelHtml({ forceExpanded: true })
    assert.ok(winHtml.includes('irm &quot;https://hub.up.railway.app/install.ps1?code=WIN9-8765&quot; | iex'))
    assert.ok(winHtml.includes(encodeURIComponent('npx pocketagents setup --url https://hub.up.railway.app --code WIN9-8765')))
    assert.ok(winHtml.includes(encodeURIComponent('.\\connect-host.ps1')))

    ctrl.setAddHostOsTab('unix')
    const unixHtml = ctrl.renderAddHostPanelHtml({ forceExpanded: true })
    assert.ok(unixHtml.includes('curl -fsSL https://hub.up.railway.app/install.sh | bash -s -- --code WIN9-8765'))
  })

  it('gives Huawei/Android Feishu push guidance and HTTP LAN guidance instead of iPhone/Safari copy', async () => {
    const statusEl = { textContent: '', style: {} }
    const listEl = { textContent: '' }
    const doc = {
      getElementById: id => (id === 'pushLocalStatus' ? statusEl : id === 'pushDeviceList' ? listEl : null),
    }

    // 1. Plain HTTP LAN origin
    const lanCtrl = createPushAndSecurityController({
      documentRef: doc,
      windowRef: { location: { protocol: 'http:', hostname: '192.168.31.88' } },
      navigatorRef: { userAgent: 'Mozilla/5.0 (Linux; HarmonyOS 4.2; HUAWEI) HuaweiBrowser/15.0' },
    })
    await lanCtrl.refreshPushStatus(true)
    assert.match(statusEl.textContent, /局域网.*http|HTTPS|Railway/)
    assert.doesNotMatch(statusEl.textContent, /Safari/)

    // 2. HTTPS on Huawei phone without PushManager
    const huaweiHttpsCtrl = createPushAndSecurityController({
      documentRef: doc,
      windowRef: { location: { protocol: 'https:', hostname: 'demo.up.railway.app' } },
      navigatorRef: { userAgent: 'Mozilla/5.0 (Phone; OpenHarmony 5.0) HuaweiBrowser/15.0' },
    })
    await huaweiHttpsCtrl.refreshPushStatus(true)
    assert.match(statusEl.textContent, /华为|飞书/)
    assert.doesNotMatch(statusEl.textContent, /iPhone/)
  })

  it('verifies WeChat banner, LAN HTTP banner, Voice LAN warning, non-iOS mic error & triage hold contextmenu guard exist in source & built bundle', async () => {
    const topBarSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'components', 'TopBar.tsx'), 'utf8')
    assert.ok(topBarSrc.includes('wechatBrowserBanner'))
    assert.ok(topBarSrc.includes('lanModeBanner'))
    assert.ok(topBarSrc.includes('MicroMessenger'))

    const voiceSheetSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'components', 'VoiceProviderSheet.tsx'), 'utf8')
    assert.ok(voiceSheetSrc.includes('vpLanHttpWarning'))
    assert.ok(voiceSheetSrc.includes('consoleUrl'))

    const voiceHookSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'hooks', 'useVoiceInput.ts'), 'utf8')
    assert.ok(voiceHookSrc.includes('isPlainHttpLan'))
    assert.ok(voiceHookSrc.includes('isIos'))

    const triageSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'triage-deck.js'), 'utf8')
    assert.ok(triageSrc.includes('oncontextmenu="event.preventDefault()"'))

    const sessionActionsSrc = await readFile(join(REPO_ROOT, 'hub', 'web', 'src', 'features', 'session-actions.js'), 'utf8')
    assert.ok(sessionActionsSrc.includes('微信扫一扫'))

    // Built Vite bundle exists
    assert.equal(existsSync(join(REPO_ROOT, 'hub', 'public', 'index.html')), true)
  })
})
