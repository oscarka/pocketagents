import { execFile, spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expandHome, parseEnvFile } from './config.js'
import {
  installClaudePermissionHook,
  isClaudePermissionHookInstalled,
} from './claude-permission-hook.js'
import {
  FEISHU_REQUIRED_PERMISSIONS,
  buildFeishuAppConsoleUrls,
  runFeishuBootstrap,
  saveFeishuEnvCredentials,
  serializeEnvMerged,
  verifyFeishuCredentials,
} from './feishu-bootstrap.js'

const execFileAsync = promisify(execFile)
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const CLI_REPO_ROOT = resolve(__dirname, '..', '..')

export const VOICE_PROVIDER_PRESETS = Object.freeze({
  volcengine_voice: {
    provider: 'volcengine_voice',
    label: '火山豆包语音',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
    resourceId: 'volc.seedasr.sauc.duration',
    sttModel: 'volc.seedasr.sauc.duration',
    ttsModel: 'doubao-seed-tts-3.0',
    voice: 'zh_female_vv_uranus_bigtts',
    capabilities: ['stt', 'tts', 'realtime'],
  },
  volcengine_asr: {
    provider: 'volcengine_asr',
    label: '火山豆包语音识别',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
    resourceId: 'volc.seedasr.sauc.duration',
    sttModel: 'volc.seedasr.sauc.duration',
    capabilities: ['stt'],
  },
  volcengine_tts: {
    provider: 'volcengine_tts',
    label: '火山豆包语音合成',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
    resourceId: 'seed-tts-2.0',
    ttsModel: 'doubao-seed-tts-3.0',
    voice: 'zh_female_vv_uranus_bigtts',
    capabilities: ['tts'],
  },
  dashscope: {
    provider: 'dashscope',
    label: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    sttModel: 'qwen3-asr-flash-realtime',
    ttsModel: 'qwen3-tts-flash',
    brainModel: 'qwen-flash',
    realtimeModel: 'qwen3.8-omni-flash-realtime',
    voice: 'Cherry',
    capabilities: ['stt', 'brain', 'tts', 'realtime'],
  },
  gemini: {
    provider: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    sttModel: 'gemini-2.5-flash',
    brainModel: 'gemini-2.5-flash',
    ttsModel: 'gemini-2.5-flash-preview-tts',
    voice: 'Kore',
    capabilities: ['stt', 'brain', 'tts'],
  },
  deepgram: {
    provider: 'deepgram',
    label: 'Deepgram Nova-3',
    baseUrl: 'https://api.deepgram.com/v1',
    sttModel: 'nova-3',
    capabilities: ['stt'],
  },
  openai_compat: {
    provider: 'openai_compat',
    label: 'OpenAI 兼容接口',
    baseUrl: 'https://api.openai.com/v1',
    sttModel: 'gpt-4o-mini-transcribe',
    brainModel: 'gpt-4o-mini',
    ttsModel: 'gpt-4o-mini-tts',
    voice: 'nova',
    capabilities: ['stt', 'brain', 'tts'],
  },
  openai: {
    provider: 'openai_compat',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    sttModel: 'gpt-4o-mini-transcribe',
    brainModel: 'gpt-4o-mini',
    ttsModel: 'gpt-4o-mini-tts',
    voice: 'nova',
    capabilities: ['stt', 'brain', 'tts'],
  },
  deepseek: {
    provider: 'openai_compat',
    label: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    brainModel: 'deepseek-chat',
    capabilities: ['brain'],
  },
  ark: {
    provider: 'openai_compat',
    label: '火山方舟 Ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    brainModel: 'doubao-seed-2-0-lite-260215',
    capabilities: ['brain'],
  },
  openrouter: {
    provider: 'openai_compat',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    brainModel: 'openai/gpt-4o-mini',
    capabilities: ['brain'],
  },
  siliconflow: {
    provider: 'openai_compat',
    label: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    brainModel: 'deepseek-ai/DeepSeek-V3',
    capabilities: ['brain'],
  },
  groq: {
    provider: 'openai_compat',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    sttModel: 'whisper-large-v3-turbo',
    brainModel: 'llama-3.3-70b-versatile',
    capabilities: ['stt', 'brain'],
  },
  ollama: {
    provider: 'openai_compat',
    label: '本机 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    brainModel: 'qwen2.5:7b',
    capabilities: ['brain'],
  },
})

const PROVIDER_ALIASES = Object.freeze({
  volc: 'volcengine_voice',
  volcengine: 'volcengine_voice',
  doubao: 'volcengine_voice',
  'volcengine-voice': 'volcengine_voice',
  'volcengine-asr': 'volcengine_asr',
  'volcengine-tts': 'volcengine_tts',
  aliyun: 'dashscope',
  bailian: 'dashscope',
  qwen: 'dashscope',
  google: 'gemini',
  'openai-compat': 'openai_compat',
})

export function resolveVoiceProviderPreset(rawProvider = '') {
  const key = String(rawProvider || '').trim().toLowerCase()
  const canonicalKey = PROVIDER_ALIASES[key] || key
  return VOICE_PROVIDER_PRESETS[canonicalKey] || null
}

function isProcessAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function readEnvSafe(filePath) {
  try {
    if (!existsSync(filePath)) return {}
    return parseEnvFile(readFileSync(filePath, 'utf8'))
  } catch {
    return {}
  }
}

function isPlainHttpLanUrl(rawUrl = '') {
  try {
    const parsed = new URL(String(rawUrl || '').trim())
    if (parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1'
  } catch {
    return false
  }
}

export function detectPocketAgentsEnvironment({
  dshHome = process.env.FEISHU_DSH_HOME || process.env.DSH_HOME || join(homedir(), '.dsh'),
  claudeHome = process.env.CLAUDE_HOME || join(homedir(), '.claude'),
  env = process.env,
} = {}) {
  const resolvedDshHome = expandHome(dshHome || '~/.dsh')
  const resolvedClaudeHome = expandHome(claudeHome || '~/.claude')
  const feishuEnvPath = expandHome(env.FEISHU_APP_SECRET_FILE || join(resolvedDshHome, 'feishu.env'))
  const feishuEnv = readEnvSafe(feishuEnvPath)
  const daemonLockPath = join(resolvedDshHome, 'daemon.lock')
  const daemonLock = readJsonSafe(daemonLockPath)
  const localHubInfoPath = join(resolvedDshHome, 'local-hub-info.json')
  const localHubInfo = readJsonSafe(localHubInfoPath)
  const localTokenPath = join(resolvedDshHome, 'local-hub.token')

  const cloudHubUrl = String(env.FEISHU_HUB_URL || feishuEnv.FEISHU_HUB_URL || '').trim().replace(/\/+$/, '')
  const configuredHubToken = String(env.FEISHU_HUB_TOKEN || feishuEnv.FEISHU_HUB_TOKEN || '').trim()
  const isHostScopedToken = configuredHubToken.startsWith('hst_')
  const feishuAppId = String(env.FEISHU_APP_ID || feishuEnv.FEISHU_APP_ID || '').trim()
  const hasFeishuSecret = Boolean(String(env.FEISHU_APP_SECRET || feishuEnv.FEISHU_APP_SECRET || '').trim())

  const daemonAlive = Boolean(daemonLock?.pid && isProcessAlive(daemonLock.pid))
  const localHubAlive = Boolean(localHubInfo?.pid && isProcessAlive(localHubInfo.pid) && Number(localHubInfo?.port) > 0)
  const hasLocalTokenFile = existsSync(localTokenPath)

  let mode = 'unconfigured'
  let activeHubUrl = ''
  if (cloudHubUrl) {
    mode = 'cloud'
    activeHubUrl = cloudHubUrl
  } else if (localHubAlive && localHubInfo?.port) {
    mode = 'local'
    activeHubUrl = `http://127.0.0.1:${localHubInfo.port}`
  } else if (hasLocalTokenFile) {
    mode = 'local_stopped'
  }

  return {
    dshHome: resolvedDshHome,
    mode,
    activeHubUrl,
    cloudHubUrl,
    hasConfiguredHubToken: Boolean(configuredHubToken),
    isHostScopedToken,
    feishuConfigured: Boolean(feishuAppId && hasFeishuSecret),
    feishuAppId: feishuAppId ? `${feishuAppId.slice(0, 8)}…` : '',
    feishuEnvPath,
    daemon: {
      alive: daemonAlive,
      pid: daemonAlive ? Number(daemonLock.pid) : 0,
      hostId: String(daemonLock?.hostId || feishuEnv.FEISHU_HOST_ID || ''),
    },
    localHub: {
      alive: localHubAlive,
      pid: localHubAlive ? Number(localHubInfo.pid) : 0,
      port: Number(localHubInfo?.port || 0),
      localUrl: String(localHubInfo?.localUrl || ''),
      lanOrigins: Array.isArray(localHubInfo?.lanOrigins) ? localHubInfo.lanOrigins : [],
      hasTokenFile: hasLocalTokenFile,
      tokenFile: hasLocalTokenFile ? localTokenPath : '',
    },
    claudeHookInstalled: isClaudePermissionHookInstalled({ claudeHome: resolvedClaudeHome }),
  }
}

async function readLocalHubAdminToken(tokenFile) {
  if (!tokenFile || !existsSync(tokenFile)) return ''
  try {
    return (await readFile(tokenFile, 'utf8')).trim()
  } catch {
    return ''
  }
}

async function fetchJsonSafe(fetchImpl, url, opts = {}, timeoutMs = 6000) {
  try {
    const res = await fetchImpl(url, {
      ...opts,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const json = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, json }
  } catch (err) {
    return { ok: false, status: 0, error: String(err?.message || err || 'network error'), json: null }
  }
}

async function readAllStdin(stdinStream = process.stdin) {
  if (!stdinStream) return ''
  if (stdinStream.isTTY) return ''
  const chunks = []
  for await (const chunk of stdinStream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function summarizeVoiceConfig(cfg = {}) {
  const creds = Array.isArray(cfg?.credentials) ? cfg.credentials : []
  const prefs = cfg?.prefs || {}
  const profiles = Array.isArray(cfg?.profiles) ? cfg.profiles : []
  const activeProfile = profiles.find(p => p.id === prefs.activeProfileId) || profiles[0] || null
  return {
    credentialsCount: creds.length,
    credentials: creds.map(c => ({
      id: c.id,
      provider: c.provider,
      label: c.label,
      active: Boolean(c.active),
      enabled: c.enabled !== false,
      keyPreview: c.maskedApiKey || c.maskedAccessToken || c.apiKeyMasked || c.accessTokenMasked || 'configured',
      defaultModel: c.defaultModel || c.resourceId || '',
    })),
    chatSttTarget: prefs.chatSttTarget || 'native',
    chatTtsTarget: prefs.chatTtsTarget || 'native',
    voiceMode: prefs.voiceMode || 'pipeline',
    activeProfileId: prefs.activeProfileId || 'native',
    activeProfileName: activeProfile?.name || 'native',
    streamSupported: Boolean(cfg?.streamCapability?.supported),
    streamAdapter: cfg?.streamCapability?.adapter || '',
  }
}

export function parseFlagArgs(argv = [], { forbiddenSecretFlags = [] } = {}) {
  const flags = {}
  const positionals = []
  const forbiddenHit = []
  const forbiddenSet = new Set(forbiddenSecretFlags)
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '')
    if (!arg.startsWith('-')) {
      positionals.push(arg)
      continue
    }
    const eqIdx = arg.indexOf('=')
    const name = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg
    if (forbiddenSet.has(name)) {
      forbiddenHit.push(name)
      if (eqIdx < 0 && i + 1 < argv.length && !String(argv[i + 1]).startsWith('-')) {
        i += 1
      }
      continue
    }
    if (eqIdx >= 0) {
      flags[name] = arg.slice(eqIdx + 1)
    } else {
      const next = argv[i + 1]
      if (next !== undefined && !String(next).startsWith('-')) {
        flags[name] = String(next)
        i += 1
      } else {
        flags[name] = true
      }
    }
  }
  return { flags, positionals, forbiddenHit }
}

export async function runStatusCommand(subArgs = [], deps = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    stdout = msg => console.log(msg),
    dshHome,
    claudeHome,
  } = deps
  const { flags } = parseFlagArgs(subArgs)
  const asJson = Boolean(flags['--json'])
  const info = detectPocketAgentsEnvironment({
    dshHome: typeof flags['--dsh-home'] === 'string' ? flags['--dsh-home'] : dshHome,
    claudeHome,
    env,
  })
  const explicitUrl = typeof flags['--hub-url'] === 'string' ? flags['--hub-url'].trim().replace(/\/+$/, '') : ''
  const targetUrl = explicitUrl || info.activeHubUrl

  let health = null
  let voice = null
  if (targetUrl) {
    const hRes = await fetchJsonSafe(fetchImpl, `${targetUrl}/api/health`, {}, 4500)
    health = hRes.ok && hRes.json
      ? {
          reachable: true,
          version: hRes.json?.build?.version || '',
          uiBuild: hRes.json?.build?.uiBuild || '',
          hostsCount: hRes.json?.hostsCount ?? null,
        }
      : { reachable: false, status: hRes.status, error: hRes.error || `HTTP ${hRes.status}` }

    let adminToken = ''
    if (typeof flags['--hub-token-env'] === 'string' && env[flags['--hub-token-env']]) {
      adminToken = String(env[flags['--hub-token-env']]).trim()
    } else if (env.HUB_TOKEN && !String(env.HUB_TOKEN).startsWith('hst_')) {
      adminToken = String(env.HUB_TOKEN).trim()
    } else if (!explicitUrl && info.mode === 'local' && info.localHub.tokenFile) {
      adminToken = await readLocalHubAdminToken(info.localHub.tokenFile)
    }
    if (adminToken && !adminToken.startsWith('hst_') && health.reachable) {
      const vRes = await fetchJsonSafe(
        fetchImpl,
        `${targetUrl}/api/voice/config`,
        { headers: { authorization: `Bearer ${adminToken}` } },
        4500,
      )
      if (vRes.ok && vRes.json?.ok) {
        voice = summarizeVoiceConfig(vRes.json)
      }
    }
  }

  const lanHttpWarning = Boolean(
    (targetUrl && isPlainHttpLanUrl(targetUrl)) ||
    (info.mode === 'local' && info.localHub.lanOrigins.some(u => isPlainHttpLanUrl(u))),
  )

  const report = {
    mode: info.mode,
    activeHubUrl: targetUrl || '',
    httpsReady: targetUrl ? targetUrl.startsWith('https://') : false,
    lanHttpWarning,
    daemon: info.daemon,
    localHub: {
      alive: info.localHub.alive,
      port: info.localHub.port,
      localUrl: info.localHub.localUrl,
      lanOrigins: info.localHub.lanOrigins,
    },
    cloud: {
      configured: Boolean(info.cloudHubUrl),
      hubUrl: info.cloudHubUrl,
      tokenType: info.hasConfiguredHubToken ? (info.isHostScopedToken ? 'host (hst_...)' : 'admin/custom') : 'none',
    },
    feishuConfigured: info.feishuConfigured,
    claudeHookInstalled: info.claudeHookInstalled,
    health,
    voice,
  }

  if (asJson) {
    stdout(JSON.stringify(report, null, 2))
    return 0
  }

  stdout(`PocketAgents Status`)
  stdout(`  Mode:         ${report.mode}${report.activeHubUrl ? ` (${report.activeHubUrl})` : ''}`)
  stdout(`  Host Daemon:  ${report.daemon.alive ? `running (PID ${report.daemon.pid}${report.daemon.hostId ? `, host=${report.daemon.hostId}` : ''})` : 'not running'}`)
  if (report.localHub.alive) {
    stdout(`  Local Hub:    running on port ${report.localHub.port} (${report.localHub.localUrl})`)
  }
  if (report.cloud.configured) {
    stdout(`  Cloud Hub:    ${report.cloud.hubUrl} (local credential: ${report.cloud.tokenType})`)
  }
  if (health) {
    stdout(
      health.reachable
        ? `  Hub Health:   OK (v${health.version || '?'}, uiBuild=${health.uiBuild || '?'}${health.hostsCount !== null ? `, hosts=${health.hostsCount}` : ''})`
        : `  Hub Health:   UNREACHABLE (${health.error})`,
    )
  }
  stdout(`  Claude Hook:  ${report.claudeHookInstalled ? 'installed' : 'not installed'}`)
  stdout(`  Feishu Bot:   ${report.feishuConfigured ? 'configured' : 'not configured'}`)
  if (voice) {
    stdout(`  Voice Pool:   ${voice.credentialsCount} provider(s) · Chat STT=${voice.chatSttTarget} · Chat TTS=${voice.chatTtsTarget} · Walk=${voice.activeProfileName}`)
  } else if (report.cloud.configured && info.isHostScopedToken) {
    stdout(`  Voice Pool:   (stored on Cloud Hub — inspect in Settings → AI Models or pass HUB_TOKEN via env)`)
  }
  if (lanHttpWarning) {
    stdout(`  ⚠️ HTTPS Tip: Plain http:// LAN URLs block mobile browser microphone & iOS Push. Use HTTPS (Railway / Cloudflare Tunnel / reverse proxy) for Voice & Push.`)
  }
  return 0
}

function buildCredentialModels(preset, flags) {
  const models = []
  const sttModel = typeof flags['--stt-model'] === 'string'
    ? flags['--stt-model'].trim()
    : (typeof flags['--model'] === 'string' && preset.capabilities.includes('stt') && !preset.capabilities.includes('brain')
        ? flags['--model'].trim()
        : preset.sttModel || '')
  const brainModel = typeof flags['--brain-model'] === 'string'
    ? flags['--brain-model'].trim()
    : (typeof flags['--model'] === 'string' && preset.capabilities.includes('brain')
        ? flags['--model'].trim()
        : preset.brainModel || '')
  const ttsModel = typeof flags['--tts-model'] === 'string'
    ? flags['--tts-model'].trim()
    : (typeof flags['--model'] === 'string' && preset.capabilities.includes('tts') && !preset.capabilities.includes('stt') && !preset.capabilities.includes('brain')
        ? flags['--model'].trim()
        : preset.ttsModel || '')
  const realtimeModel = typeof flags['--realtime-model'] === 'string'
    ? flags['--realtime-model'].trim()
    : (preset.realtimeModel || '')
  const voice = typeof flags['--voice'] === 'string' ? flags['--voice'].trim() : (preset.voice || '')

  if (sttModel && preset.capabilities.includes('stt')) {
    models.push({ kind: 'stt', model: sttModel, label: sttModel })
  }
  if (brainModel && preset.capabilities.includes('brain')) {
    models.push({ kind: 'brain', model: brainModel, label: brainModel })
  }
  if (ttsModel && preset.capabilities.includes('tts')) {
    models.push({ kind: 'tts', model: ttsModel, label: ttsModel, voice })
  }
  if (realtimeModel && preset.capabilities.includes('realtime')) {
    models.push({ kind: 'realtime', model: realtimeModel, label: realtimeModel, voice })
  }
  return { models, sttModel, brainModel, ttsModel, realtimeModel, voice }
}

function printVoiceHelp(stdout) {
  stdout(`
PocketAgents Voice CLI (Secret-Safe)

Usage:
  npx pocketagents voice status [--hub-url <url>] [--hub-token-env <VAR>] [--json]
  npx pocketagents voice setup --provider <name> [secret option] [options]

Recommended Providers (1 Key Covers All):
  dashscope (alias: aliyun, qwen)          国内最省心：阿里云百炼 (https://bailian.console.aliyun.com/ · 华北2北京 → API-KEY)
                                           1 Key covers Streaming STT + Qwen3-TTS + Brain + Omni Realtime
  gemini (alias: google)                   海外/Railway 免翻墙：Google Gemini (https://aistudio.google.com/apikey)
                                           1 Key covers STT + Brain + TTS (free tier, works from Railway without phone VPN)
  volcengine_voice (alias: volc, doubao)   国内音质顶配：火山新版豆包语音 (https://console.volcengine.com/speech/new · 左侧 API Key)
                                           ⚠️ 请务必走新版 /speech/new 单 Key，不要去旧版 AppID 控制台或火山方舟！

Other Supported --provider values:
  volcengine_asr / volcengine_tts          Volcengine ASR-only or TTS-only
  deepgram                                 Deepgram Nova-3 Streaming STT
  openai / deepseek / ark / openrouter / siliconflow / groq / ollama / openai_compat

Secret input options (raw --api-key / --hub-token CLI args are intentionally blocked):
  --api-key-env <ENV_VAR>       Read API key from an environment variable (recommended)
  --api-key-stdin               Read API key from stdin (zero shell-history / ps exposure)
  --secrets-stdin               Read JSON {"apiKey","hubToken","appId","accessToken"} from stdin
  --hub-token-env <ENV_VAR>     Read Cloud Hub admin HUB_TOKEN from env (auto-read for local Hub)
  --app-id <id>                 Volcengine 2.0 AppID (pair with --access-token-env / --secrets-stdin)
  --access-token-env <ENV_VAR>  Volcengine 2.0 Access Token from env

Binding & customization options:
  --hub-url <url>               Target Hub URL (auto-detected from ~/.dsh/feishu.env or local Hub)
  --bind <mode>                 auto (default) | chat | chat-stt | chat-tts | walk | realtime | none
  --label <name>                Friendly key label
  --base-url <url>              Custom OpenAI-compatible or gateway Base URL
  --stt-model / --tts-model / --brain-model / --realtime-model / --voice <val>
  --no-test                     Skip live POST /api/voice/test probe
  --force-bind                  Bind even if live probe fails
  --json                        Output machine-readable JSON (always secret-free)
`.trim())
}

export async function runVoiceCommand(subArgs = [], deps = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    stdin = process.stdin,
    stdout = msg => console.log(msg),
    stderr = msg => console.error(msg),
    dshHome,
    claudeHome,
  } = deps

  const action = String(subArgs[0] || '').trim().toLowerCase()
  if (!action || action === '-h' || action === '--help' || action === 'help') {
    printVoiceHelp(stdout)
    return 0
  }

  const { flags, forbiddenHit } = parseFlagArgs(subArgs.slice(1), {
    forbiddenSecretFlags: ['--api-key', '--key', '--hub-token', '--token', '--access-token', '--secret'],
  })

  if (forbiddenHit.length > 0) {
    stderr(
      `❌ Security block: refused raw secret flag (${forbiddenHit.join(', ')}) on command-line argv.\n` +
      `   Passing API keys or HUB_TOKEN directly in argv leaks them to shell history and process listings.\n` +
      `   Use --api-key-env <ENV_VAR>, --api-key-stdin, or --secrets-stdin instead (or paste in Web Settings → AI Models).`,
    )
    return 2
  }

  const asJson = Boolean(flags['--json'])
  const info = detectPocketAgentsEnvironment({
    dshHome: typeof flags['--dsh-home'] === 'string' ? flags['--dsh-home'] : dshHome,
    claudeHome,
    env,
  })

  let stdinSecrets = {}
  let stdinApiKey = ''
  if (flags['--secrets-stdin']) {
    const raw = (await readAllStdin(stdin)).trim()
    try {
      stdinSecrets = raw ? JSON.parse(raw) : {}
    } catch {
      stderr('❌ Failed to parse JSON from --secrets-stdin (expected {"apiKey":"...","hubToken":"..."}).')
      return 1
    }
  } else if (flags['--api-key-stdin']) {
    stdinApiKey = (await readAllStdin(stdin)).trim()
  }

  const explicitHubUrl = typeof flags['--hub-url'] === 'string' ? flags['--hub-url'].trim().replace(/\/+$/, '') : ''
  const targetHubUrl = explicitHubUrl || info.activeHubUrl
  if (!targetHubUrl) {
    stderr('❌ No running local Hub or configured Cloud Hub found. Run `npx pocketagents` first or pass --hub-url https://<your-hub>.')
    return 1
  }

  // Prevent accidentally writing to an unused local Hub when Cloud Hub is configured
  const isTargetingLocal = Boolean(
    info.localHub.alive &&
    (targetHubUrl === `http://127.0.0.1:${info.localHub.port}` || targetHubUrl === `http://localhost:${info.localHub.port}`),
  )

  let hubToken = ''
  if (typeof flags['--hub-token-env'] === 'string' && env[flags['--hub-token-env']]) {
    hubToken = String(env[flags['--hub-token-env']]).trim()
  } else if (typeof stdinSecrets.hubToken === 'string' && stdinSecrets.hubToken.trim()) {
    hubToken = stdinSecrets.hubToken.trim()
  } else if (env.HUB_TOKEN && String(env.HUB_TOKEN).trim()) {
    hubToken = String(env.HUB_TOKEN).trim()
  } else if (isTargetingLocal && info.localHub.tokenFile) {
    hubToken = await readLocalHubAdminToken(info.localHub.tokenFile)
  }

  if (!hubToken && info.cloudHubUrl && targetHubUrl === info.cloudHubUrl && info.isHostScopedToken) {
    stderr(
      `❌ Detected Cloud Hub (${targetHubUrl}), but this machine only holds a host-scoped token (hst_...).\n` +
      `   Cloud /api/voice/* requires the Control Hub Admin HUB_TOKEN.\n` +
      `   Recommended: open ${targetHubUrl} → Settings → AI Models & Providers and paste your key directly in the browser,\n` +
      `   OR supply HUB_TOKEN via env / --hub-token-env / --secrets-stdin.`,
    )
    return 1
  }
  if (hubToken.startsWith('hst_')) {
    stderr('❌ Host-scoped tokens (hst_...) cannot modify Hub voice credentials. Supply the Admin HUB_TOKEN instead.')
    return 1
  }
  if (!hubToken) {
    stderr('❌ Missing Hub admin token. Start local Hub (`npx pocketagents`) or provide HUB_TOKEN via env / --hub-token-env / --secrets-stdin.')
    return 1
  }

  const authHeader = { authorization: `Bearer ${hubToken}` }

  if (action === 'status') {
    const res = await fetchJsonSafe(fetchImpl, `${targetHubUrl}/api/voice/config`, { headers: authHeader }, 6000)
    if (!res.ok || !res.json?.ok) {
      stderr(`❌ Failed to read voice config from ${targetHubUrl} (HTTP ${res.status}): ${res.json?.error || res.error || 'unknown error'}`)
      return 1
    }
    const summary = summarizeVoiceConfig(res.json)
    if (asJson) {
      stdout(JSON.stringify({ ok: true, hubUrl: targetHubUrl, ...summary }, null, 2))
      return 0
    }
    stdout(`Voice Configuration (${targetHubUrl})`)
    stdout(`  Providers (${summary.credentialsCount}):`)
    for (const c of summary.credentials) {
      stdout(`    - ${c.label} [${c.provider}] ${c.keyPreview}${c.active ? ' (active)' : ''}${c.defaultModel ? ` · ${c.defaultModel}` : ''}`)
    }
    stdout(`  Chat Hold-to-Talk (STT): ${summary.chatSttTarget}`)
    stdout(`  Chat Listen (TTS):       ${summary.chatTtsTarget}`)
    stdout(`  Walk Mode:               ${summary.voiceMode} · profile=${summary.activeProfileName}`)
    return 0
  }

  if (action !== 'setup') {
    stderr(`❌ Unknown voice subcommand: ${action}. Use \`voice status\` or \`voice setup\`.`)
    return 1
  }

  const preset = resolveVoiceProviderPreset(typeof flags['--provider'] === 'string' ? flags['--provider'] : '')
  if (!preset) {
    stderr('❌ Missing or unsupported --provider. Run `npx pocketagents voice --help` to see supported providers.')
    return 1
  }

  const apiKey =
    (typeof flags['--api-key-env'] === 'string' ? String(env[flags['--api-key-env']] || '').trim() : '') ||
    (typeof stdinSecrets.apiKey === 'string' ? stdinSecrets.apiKey.trim() : '') ||
    stdinApiKey
  const appId =
    (typeof flags['--app-id'] === 'string' ? flags['--app-id'].trim() : '') ||
    (typeof stdinSecrets.appId === 'string' ? stdinSecrets.appId.trim() : '')
  const accessToken =
    (typeof flags['--access-token-env'] === 'string' ? String(env[flags['--access-token-env']] || '').trim() : '') ||
    (typeof stdinSecrets.accessToken === 'string' ? stdinSecrets.accessToken.trim() : '')

  const isVolc = preset.provider.startsWith('volcengine_')
  if (!apiKey && !(isVolc && appId && accessToken)) {
    stderr(
      `❌ Missing API key for ${preset.provider}. Pass --api-key-env <VAR>, --api-key-stdin, or --secrets-stdin` +
      (isVolc ? ' (or --app-id + --access-token-env).' : '.'),
    )
    return 1
  }

  const { models, sttModel, brainModel, ttsModel, realtimeModel, voice } = buildCredentialModels(preset, flags)
  const label = typeof flags['--label'] === 'string' && flags['--label'].trim() ? flags['--label'].trim() : preset.label
  const baseUrl = typeof flags['--base-url'] === 'string' && flags['--base-url'].trim() ? flags['--base-url'].trim() : preset.baseUrl
  const resourceId = typeof flags['--resource-id'] === 'string' && flags['--resource-id'].trim()
    ? flags['--resource-id'].trim()
    : (preset.resourceId || sttModel || ttsModel || '')

  // Step 1: Upsert credential into Hub's encrypted VoiceVault
  const credPayload = {
    provider: preset.provider,
    label,
    baseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(appId ? { appId } : {}),
    ...(accessToken ? { accessToken } : {}),
    ...(resourceId ? { resourceId } : {}),
    defaultModel: sttModel || brainModel || ttsModel || realtimeModel || '',
    defaultVoice: voice || '',
    models,
    active: true,
    enabled: true,
  }
  const upsertRes = await fetchJsonSafe(
    fetchImpl,
    `${targetHubUrl}/api/voice/credentials`,
    {
      method: 'POST',
      headers: { ...authHeader, 'content-type': 'application/json' },
      body: JSON.stringify(credPayload),
    },
    10_000,
  )
  if (!upsertRes.ok || !upsertRes.json?.ok) {
    stderr(`❌ Failed to save voice credential (HTTP ${upsertRes.status}): ${upsertRes.json?.error || upsertRes.error || 'unknown error'}`)
    return 1
  }
  const savedCred = upsertRes.json.credential
  const currentConfig = upsertRes.json.config || {}

  // Step 2: Live probe credential unless --no-test
  let testResult = { skipped: true, ok: true }
  if (!flags['--no-test']) {
    const tRes = await fetchJsonSafe(
      fetchImpl,
      `${targetHubUrl}/api/voice/test`,
      {
        method: 'POST',
        headers: { ...authHeader, 'content-type': 'application/json' },
        body: JSON.stringify({ credId: savedCred.id }),
      },
      18_000,
    )
    testResult = {
      skipped: false,
      ok: Boolean(tRes.ok && tRes.json?.ok),
      latencyMs: tRes.json?.latencyMs ?? null,
      summary: tRes.json?.summary || tRes.json?.error || tRes.error || `HTTP ${tRes.status}`,
    }
    if (!testResult.ok && !flags['--force-bind']) {
      if (asJson) {
        stdout(JSON.stringify({ ok: false, stage: 'test', hubUrl: targetHubUrl, credential: savedCred, test: testResult }, null, 2))
      } else {
        stderr(`⚠️ Saved credential "${savedCred.label}" (${savedCred.id}), but live connectivity test failed: ${testResult.summary}`)
        stderr(`   Skipped auto-binding so existing voice settings stay intact. Re-run with --force-bind to bind anyway, or check your key/model.`)
      }
      return 1
    }
  }

  // Step 3: Bind Chat STT / Chat TTS / Walk Mode cleanly
  const bindMode = String(typeof flags['--bind'] === 'string' ? flags['--bind'] : 'auto').trim().toLowerCase()
  const prefsPatch = {}
  let boundProfile = null
  const wantsChatStt = bindMode === 'auto' || bindMode === 'chat' || bindMode === 'chat-stt'
  const wantsChatTts = bindMode === 'auto' || bindMode === 'chat' || bindMode === 'chat-tts'
  const activeWalkProf = (currentConfig?.profiles || []).find(p => p.id === (currentConfig?.prefs?.activeProfileId || 'native')) || null
  const fillsNativeWalkStage = Boolean(
    activeWalkProf && !activeWalkProf.builtin && (
      (sttModel && preset.capabilities.includes('stt') && activeWalkProf.stt?.provider === 'native') ||
      (brainModel && preset.capabilities.includes('brain') && activeWalkProf.brain?.provider === 'native') ||
      (ttsModel && preset.capabilities.includes('tts') && activeWalkProf.tts?.provider === 'native')
    ),
  )
  const wantsWalk = bindMode === 'walk' || (
    bindMode === 'auto' && (
      (currentConfig?.prefs?.activeProfileId || 'native') === 'native' ||
      fillsNativeWalkStage
    )
  )
  const wantsRealtime = bindMode === 'realtime'

  if (bindMode !== 'none') {
    if (wantsChatStt && preset.capabilities.includes('stt') && sttModel) {
      prefsPatch.chatSttTarget = `cred:${savedCred.id}::${sttModel}`
    }
    if (wantsChatTts && preset.capabilities.includes('tts') && ttsModel) {
      prefsPatch.chatTtsTarget = `cred:${savedCred.id}::${ttsModel}`
    }
    if (wantsRealtime && preset.capabilities.includes('realtime') && realtimeModel) {
      prefsPatch.voiceMode = 'realtime'
      prefsPatch.realtimeCredId = savedCred.id
      prefsPatch.realtimeModel = realtimeModel
      if (voice) prefsPatch.realtimeVoice = voice
    }
    if (wantsWalk && (sttModel || brainModel || ttsModel)) {
      const existingCustom = (currentConfig?.profiles || []).find(p => !p.builtin)
      const baseStt = existingCustom?.stt || { provider: 'native', credId: '', model: 'browser-web-speech', language: 'zh-CN' }
      const baseBrain = existingCustom?.brain || { provider: 'native', credId: '', model: 'rule-router' }
      const baseTts = existingCustom?.tts || { provider: 'native', credId: '', model: 'browser-speech-synthesis', voice: 'system-default' }
      const profilePayload = {
        ...(existingCustom?.id ? { id: existingCustom.id } : {}),
        name: existingCustom?.name || `${label} 随行方案`,
        activate: true,
        stt: sttModel && preset.capabilities.includes('stt')
          ? { provider: preset.provider, credId: savedCred.id, model: sttModel, language: 'zh-CN' }
          : baseStt,
        brain: brainModel && preset.capabilities.includes('brain')
          ? { provider: preset.provider, credId: savedCred.id, model: brainModel }
          : baseBrain,
        tts: ttsModel && preset.capabilities.includes('tts')
          ? { provider: preset.provider, credId: savedCred.id, model: ttsModel, voice: voice || 'system-default' }
          : baseTts,
      }
      const pRes = await fetchJsonSafe(
        fetchImpl,
        `${targetHubUrl}/api/voice/profiles`,
        {
          method: 'POST',
          headers: { ...authHeader, 'content-type': 'application/json' },
          body: JSON.stringify(profilePayload),
        },
        8000,
      )
      if (pRes.ok && pRes.json?.ok) {
        boundProfile = pRes.json.profile
      }
    }

    if (Object.keys(prefsPatch).length > 0) {
      const prefRes = await fetchJsonSafe(
        fetchImpl,
        `${targetHubUrl}/api/voice/prefs`,
        {
          method: 'POST',
          headers: { ...authHeader, 'content-type': 'application/json' },
          body: JSON.stringify(prefsPatch),
        },
        8000,
      )
      if (!prefRes.ok || !prefRes.json?.ok) {
        stderr(`⚠️ Saved credential, but failed to bind voice prefs (HTTP ${prefRes.status}): ${prefRes.json?.error || prefRes.error || 'unknown error'}`)
        return 1
      }
    }
  }

  const httpsTip = isPlainHttpLanUrl(targetHubUrl) || (isTargetingLocal && info.localHub.lanOrigins.some(u => isPlainHttpLanUrl(u)))
  const output = {
    ok: true,
    hubUrl: targetHubUrl,
    credential: {
      id: savedCred.id,
      provider: savedCred.provider,
      label: savedCred.label,
      keyPreview: savedCred.maskedApiKey || savedCred.maskedAccessToken || savedCred.apiKeyMasked || savedCred.accessTokenMasked || 'configured',
    },
    test: testResult,
    bound: {
      chatSttTarget: prefsPatch.chatSttTarget || null,
      chatTtsTarget: prefsPatch.chatTtsTarget || null,
      walkProfile: boundProfile ? { id: boundProfile.id, name: boundProfile.name } : null,
      voiceMode: prefsPatch.voiceMode || null,
    },
    httpsWarning: httpsTip,
  }

  if (asJson) {
    stdout(JSON.stringify(output, null, 2))
    return 0
  }

  stdout(`✅ Voice configured on ${targetHubUrl}`)
  stdout(`   Provider:   ${output.credential.label} (${output.credential.provider}) · ${output.credential.keyPreview}`)
  stdout(`   Live Test:  ${testResult.skipped ? 'skipped (--no-test)' : `OK (${testResult.latencyMs ?? 0}ms)`}`)
  if (output.bound.chatSttTarget) stdout(`   Chat STT:   ${output.bound.chatSttTarget}`)
  if (output.bound.chatTtsTarget) stdout(`   Chat TTS:   ${output.bound.chatTtsTarget}`)
  if (output.bound.walkProfile) stdout(`   Walk Mode:  ${output.bound.walkProfile.name} (${output.bound.walkProfile.id})`)
  if (output.bound.voiceMode === 'realtime') stdout(`   Walk Mode:  realtime (${prefsPatch.realtimeModel})`)
  if (httpsTip) {
    stdout(`   ⚠️ Note: Phone browsers block microphone on plain http:// LAN IPs. Use HTTPS (Railway / Cloudflare Tunnel / reverse proxy) for mobile Hold-to-Talk & Walk Mode.`)
  }
  return 0
}

export async function runSetupCommand(subArgs = [], deps = {}) {
  const {
    env = process.env,
    fetchImpl = fetch,
    stdin = process.stdin,
    stdout = msg => console.log(msg),
    stderr = msg => console.error(msg),
    dshHome,
    claudeHome,
    platform = process.platform,
    execImpl = execFileAsync,
    spawnImpl = spawn,
    registerDshBridgeImpl = null,
    installClaudeHookImpl = installClaudePermissionHook,
  } = deps

  const { flags, forbiddenHit } = parseFlagArgs(subArgs, {
    forbiddenSecretFlags: ['--token', '--hub-token'],
  })

  if (flags['-h'] || flags['--help']) {
    stdout(`
PocketAgents All-in-One Setup CLI (Windows / macOS / Linux)

Usage:
  npx pocketagents setup [--json]                                  # Environment preflight + mode guide (LAN vs Railway)
  npx pocketagents setup --railway                                 # Check Railway CLI & guide 1-command HTTPS cloud deploy
  npx pocketagents setup --url <https://hub> --code <ABCD-1234>    # 1-command host enrollment + hooks + background daemon
  npx pocketagents setup --url <https://hub> --token-env HUB_TOKEN # Enroll using existing host/admin token from env

Options:
  --url <url>            Target Control Hub URL (e.g. https://xxx.up.railway.app)
  --code <XXXX-XXXX>     15-minute host enrollment code from Hub Settings -> Add Computer
  --token-env <VAR>      Read host/hub token from environment variable (raw --token is blocked)
  --token-stdin          Read host/hub token from stdin
  --name <hostName>      Friendly computer name (default: system hostname)
  --id <hostId>          Custom host ID (default: sanitized hostname)
  --no-start             Save config & hooks without starting background daemon
  --no-dsh-bridge        Skip DSH Desktop approval bridge registration
  --no-claude-hook       Skip Claude Code mobile approval hook installation
  --railway              Inspect Railway CLI readiness for 1-command fixed HTTPS deployment
  --json                 Machine-readable JSON output (secret-free)
`.trim())
    return 0
  }

  if (forbiddenHit.length > 0) {
    stderr(
      `❌ Security block: refused raw token flag (${forbiddenHit.join(', ')}) on argv.\n` +
      `   Use --code <ABCD-1234> (15-min enrollment code), --token-env <ENV_VAR>, or --token-stdin instead.`,
    )
    return 2
  }

  const asJson = Boolean(flags['--json'])
  const resolvedDshHome = expandHome(
    (typeof flags['--dsh-home'] === 'string' ? flags['--dsh-home'] : dshHome) ||
    env.FEISHU_DSH_HOME ||
    env.DSH_HOME ||
    join(homedir(), '.dsh'),
  )
  const resolvedClaudeHome = expandHome(claudeHome || env.CLAUDE_HOME || join(homedir(), '.claude'))
  const info = detectPocketAgentsEnvironment({ dshHome: resolvedDshHome, claudeHome: resolvedClaudeHome, env })

  const checkCmdExists = async bin => {
    try {
      const lookup = platform === 'win32' ? 'where' : 'which'
      await execImpl(lookup, [bin], { timeout: 3000 })
      return true
    } catch {
      return false
    }
  }

  const rawUrl = typeof flags['--url'] === 'string' ? flags['--url'].trim().replace(/\/+$/, '') : ''
  const joinCode = typeof flags['--code'] === 'string' ? flags['--code'].trim().toUpperCase() : ''
  const tokenFromEnv = typeof flags['--token-env'] === 'string' ? String(env[flags['--token-env']] || '').trim() : ''
  const tokenFromStdin = flags['--token-stdin'] ? (await readAllStdin(stdin)).trim() : ''
  const explicitToken = tokenFromEnv || tokenFromStdin

  if (flags['--railway']) {
    const hasRailway = await checkCmdExists('railway')
    const hasGit = await checkCmdExists('git')
    const out = {
      ok: true,
      platform,
      hasRailwayCli: hasRailway,
      hasGit,
      deployTemplateUrl: 'https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p',
      recommendedCommand: hasRailway
        ? 'railway up -y'
        : 'npm install -g @railway/cli && railway up -y',
      pricingNote: 'New Railway accounts get $5 trial credit (~1 month free). Always-on Hobby plan is $5/month flat (PocketAgents uses ~$1.5-$2.5/mo inside the $5 credit).',
    }
    if (asJson) {
      stdout(JSON.stringify(out, null, 2))
      return 0
    }
    stdout('☁️ Railway 固定公网 HTTPS 部署向导（首选推荐）')
    stdout(`   Railway CLI:  ${hasRailway ? '✅ 已安装' : '⚪ 未安装（运行 npm install -g @railway/cli 安装）'}`)
    stdout(`   一键命令行:   ${out.recommendedCommand}`)
    stdout(`   网页一键模板: ${out.deployTemplateUrl}`)
    stdout('   费用透明说明: 新号送 $5 试用额度（够白嫖约 1 个月）；长期 24h 在线 Hobby 档固定 $5/月（约 ¥35，实际用量 ~$1.5~$2.5 全含在 $5 内不超额）。')
    stdout('   部署完成后运行：npx pocketagents setup --url https://<你的Railway域名> --code <网页配对码>')
    return 0
  }

  if (!rawUrl) {
    const [hasRailway, hasGit, hasDshBin] = await Promise.all([
      checkCmdExists('railway'),
      checkCmdExists('git'),
      checkCmdExists('dsh'),
    ])
    const { detectLanOrigins } = await import('../../hub/server.js')
    const lanOrigins = detectLanOrigins(info.localHub.port || 8788, { interfaces: networkInterfaces() })
    const summary = {
      ok: true,
      platform,
      nodeVersion: process.version,
      mode: info.mode,
      activeHubUrl: info.activeHubUrl,
      httpsReady: Boolean(info.activeHubUrl && info.activeHubUrl.startsWith('https://')),
      daemonAlive: info.daemon.alive,
      feishuConfigured: info.feishuConfigured,
      claudeHookInstalled: info.claudeHookInstalled,
      hasRailwayCli: hasRailway,
      hasGit,
      hasDshCli: hasDshBin || existsSync(join(resolvedDshHome, 'profiles', 'desktop')),
      lanOrigins,
      recommendations: {
        modeChoice: [
          {
            id: 'local',
            label: '仅局域网试玩（5 秒，0 费用）',
            command: 'npx pocketagents',
            limits: ['仅限同一 Wi-Fi', '纯 http:// 下华为/iPhone 浏览器禁用麦克风语音与锁屏推送', '后续切公网需在云端重新配置模型密钥'],
          },
          {
            id: 'railway',
            label: 'Railway 固定公网 HTTPS（推荐 · 4G/5G + 语音 + 飞书全功能）',
            command: hasRailway ? 'railway up -y' : 'https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p',
            pricing: '新号送 $5 试用约 1 个月；长期 Hobby 固定 $5/月（含 $5 额度）',
          },
        ],
        voiceProviders: [
          { id: 'dashscope', label: '国内最省心 · 阿里云百炼', url: 'https://bailian.console.aliyun.com/' },
          { id: 'gemini', label: '海外/Railway 免翻墙 · Google Gemini', url: 'https://aistudio.google.com/apikey' },
          { id: 'volcengine_voice', label: '国内音质顶配 · 火山新版单 Key（勿去旧版 AppID/方舟）', url: 'https://console.volcengine.com/speech/new' },
        ],
        feishuCommand: 'npx pocketagents feishu bootstrap',
      },
    }
    if (asJson) {
      stdout(JSON.stringify(summary, null, 2))
      return 0
    }
    stdout('PocketAgents 环境体检 & 模式选择')
    stdout(`  系统平台:     ${platform} · Node ${process.version}`)
    stdout(`  当前模式:     ${info.mode}${info.activeHubUrl ? ` (${info.activeHubUrl})` : ''}`)
    stdout(`  HTTPS 就绪:   ${summary.httpsReady ? '✅ 是（支持手机语音与外网 4G/5G）' : '⚠️ 否（局域网 http:// 不支持手机网页麦克风与锁屏推送）'}`)
    stdout(`  后台守护:     ${info.daemon.alive ? `✅ 运行中 (PID ${info.daemon.pid})` : '⚪ 未运行'}`)
    stdout(`  飞书机器人:   ${info.feishuConfigured ? '✅ 已配置' : '⚪ 未配置（华为/安卓强烈推荐：npx pocketagents feishu bootstrap）'}`)
    stdout(`  Railway CLI:  ${hasRailway ? '✅ 已安装（可直接 railway up -y）' : '⚪ 未安装'}`)
    if (lanOrigins.length > 0) {
      stdout(`  局域网地址:   ${lanOrigins[0]}${lanOrigins.length > 1 ? ` (共 ${lanOrigins.length} 个物理网卡地址)` : ''}`)
    }
    stdout('')
    stdout('👉 请选择模式：')
    stdout('  1) 仅局域网试玩（5 秒）：npx pocketagents')
    stdout('  2) 固定公网全功能（推荐 Railway）：npx pocketagents setup --railway')
    stdout('  3) 已有公网地址一键接入本机：npx pocketagents setup --url https://<你的域名> --code <配对码>')
    return 0
  }

  if (!/^https?:\/\//i.test(rawUrl)) {
    stderr('❌ --url must start with https:// or http://')
    return 1
  }

  const hostName = (typeof flags['--name'] === 'string' && flags['--name'].trim()) || hostname() || 'My-PC'
  const rawHostId = (typeof flags['--id'] === 'string' && flags['--id'].trim()) || hostName
  const hostId = rawHostId.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '') || `host-${Date.now().toString(36)}`

  let hostToken = explicitToken
  if (joinCode) {
    const joinRes = await fetchJsonSafe(
      fetchImpl,
      `${rawUrl}/api/hosts/join`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: joinCode,
          hostId,
          hostName,
          platform,
          arch: process.arch,
        }),
      },
      15_000,
    )
    const minted = String(joinRes.json?.hostToken || '').trim()
    if (!joinRes.ok || !/^hst_[0-9a-f]{48}$/.test(minted)) {
      stderr(`❌ 配对码接入失败：${joinRes.json?.error || joinRes.error || `HTTP ${joinRes.status}`}`)
      return 1
    }
    hostToken = minted
  }

  if (!hostToken) {
    stderr('❌ 请提供网页上的电脑配对码 (--code ABCD-1234) 或通过 --token-env / --token-stdin 提供令牌。')
    return 1
  }

  const envFile = expandHome(env.FEISHU_APP_SECRET_FILE || join(resolvedDshHome, 'feishu.env'))
  const existingText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''
  const existingParsed = parseEnvFile(existingText)
  const mergedEnv = serializeEnvMerged(existingText, {
    FEISHU_HOST_ID: hostId,
    FEISHU_HOST_NAME: hostName,
    FEISHU_HUB_URL: rawUrl,
    FEISHU_HUB_TOKEN: hostToken,
    FEISHU_ENABLED_HARNESSES:
      existingParsed.FEISHU_ENABLED_HARNESSES || 'dsh,antigravity-ide,codex,workbuddy,claude,doubao',
  })
  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 })
  await chmod(dirname(envFile), 0o700).catch(() => { })
  await writeFile(envFile, mergedEnv, { mode: 0o600 })
  await chmod(envFile, 0o600).catch(() => { })
  if (platform === 'win32') {
    const userName = env.USERNAME || env.USER || ''
    if (userName) {
      const principal = env.USERDOMAIN ? `${env.USERDOMAIN}\\${userName}` : userName
      await execImpl('icacls', [envFile, '/inheritance:r', '/grant:r', `${principal}:(R,W)`], { timeout: 4000 }).catch(() => { })
    }
  }

  let claudeHookOk = false
  if (!flags['--no-claude-hook'] && existsSync(resolvedClaudeHome)) {
    try {
      const hookRes = installClaudeHookImpl({ claudeHome: resolvedClaudeHome })
      claudeHookOk = Boolean(hookRes?.ok)
    } catch { }
  }

  let dshBridgeOk = false
  const pluginDir = join(CLI_REPO_ROOT, 'dsh-feishu')
  if (!flags['--no-dsh-bridge'] && existsSync(join(pluginDir, 'package.json'))) {
    try {
      let regFn = registerDshBridgeImpl
      if (!regFn) {
        const mod = await import(new URL('../../scripts/register-dsh-desktop-bridge.mjs', import.meta.url))
        regFn = mod.registerDshDesktopBridge
      }
      const { findDshBinary } = await import('./harnesses/dsh-headless-adapter.js')
      if (existsSync(join(resolvedDshHome, 'profiles', 'desktop')) || Boolean(findDshBinary())) {
        const regRes = regFn({ dshHome: resolvedDshHome, pluginDir })
        dshBridgeOk = Boolean(regRes?.ok)
      }
    } catch { }
  }

  let daemonStarted = false
  let daemonPid = 0
  let daemonFromEphemeralNpx = false
  let daemonLogFile = ''
  if (!flags['--no-start']) {
    const persistentDaemon = join(resolvedDshHome, 'remotecontrol', 'dsh-feishu', 'daemon.mjs')
    const currentDaemon = join(CLI_REPO_ROOT, 'dsh-feishu', 'daemon.mjs')
    const isEphemeralNpx = /[\\/]_npx[\\/]/i.test(currentDaemon)
    const daemonEntry = isEphemeralNpx && existsSync(persistentDaemon)
      ? persistentDaemon
      : currentDaemon
    const daemonCwd = daemonEntry === persistentDaemon
      ? join(resolvedDshHome, 'remotecontrol')
      : CLI_REPO_ROOT
    daemonFromEphemeralNpx = /[\\/]_npx[\\/]/i.test(daemonEntry)
    if (existsSync(daemonEntry)) {
      let logFd = null
      try {
        daemonLogFile = join(resolvedDshHome, 'hub-daemon.log')
        try {
          logFd = openSync(daemonLogFile, 'a')
        } catch {
          logFd = null
        }
        // Strip stale terminal FEISHU_* overrides so newly saved feishu.env takes effect cleanly
        const childEnv = { ...env }
        for (const staleKey of [
          'FEISHU_HUB_URL',
          'FEISHU_HUB_TOKEN',
          'FEISHU_HOST_ID',
          'FEISHU_HOST_NAME',
          'FEISHU_JOIN_CODE',
        ]) {
          delete childEnv[staleKey]
        }
        childEnv.DSH_HOME = resolvedDshHome
        childEnv.FEISHU_APP_SECRET_FILE = envFile

        const child = spawnImpl(process.execPath, [daemonEntry, '--replace'], {
          cwd: daemonCwd,
          detached: true,
          stdio: logFd !== null ? ['ignore', logFd, logFd] : 'ignore',
          ...(platform === 'win32' ? { windowsHide: true } : {}),
          env: childEnv,
        })
        child.unref?.()
        daemonStarted = true
        daemonPid = Number(child.pid || 0)
      } catch {
      } finally {
        if (logFd !== null) {
          try { closeSync(logFd) } catch {}
        }
      }
    }
  }

  const result = {
    ok: true,
    platform,
    hubUrl: rawUrl,
    httpsReady: rawUrl.startsWith('https://'),
    hostId,
    hostName,
    envFile,
    claudeHookOk,
    dshBridgeOk,
    daemonStarted,
    daemonPid,
    daemonFromEphemeralNpx,
    daemonLogFile,
    tokenPreview: `${hostToken.slice(0, 10)}…`,
  }

  if (asJson) {
    stdout(JSON.stringify(result, null, 2))
    return 0
  }

  stdout(`✅ PocketAgents 一键配置完成！`)
  stdout(`   电脑名称:     ${hostName} (${hostId})`)
  stdout(`   总控台地址:   ${rawUrl}${result.httpsReady ? ' (HTTPS 就绪)' : ' (⚠️ 局域网 HTTP，语音与推送受限)'}`)
  stdout(`   配置文件:     ${envFile}`)
  stdout(`   独立凭证:     ${result.tokenPreview}`)
  if (claudeHookOk) stdout('   Claude 审批:  ✅ 已自动启用')
  if (dshBridgeOk) stdout('   DSH 桌面桥接: ✅ 已自动注册（若 DSH 桌面端正开着，重启一次生效）')
  stdout(`   后台守护:     ${daemonStarted ? `✅ 已在后台启动 (PID ${daemonPid || 'running'})` : 'ℹ️ 已按 --no-start 跳过启动'}`)
  if (daemonLogFile && daemonStarted) stdout(`   运行日志:     ${daemonLogFile}`)
  if (daemonFromEphemeralNpx) {
    stdout('   ⚠️ 提示：当前守护进程运行在 npx 临时目录中且未配置开机自启；如需长期稳定常驻，推荐在网页「添加电脑」复制一键安装脚本运行一次。')
  }
  stdout(`   下一步:       打开 ${rawUrl} 点「📱 手机扫码登录」（华为手机请用系统相机或浏览器扫码，勿用微信扫一扫）`)
  return 0
}

export async function runFeishuCommand(subArgs = [], deps = {}) {
  const {
    env = process.env,
    stdin = process.stdin,
    stdout = msg => console.log(msg),
    stderr = msg => console.error(msg),
    dshHome,
    fetchImpl = fetch,
    transportFactory = null,
    playwrightLoader = null,
    browserStepRunner = null,
  } = deps

  const action = String(subArgs[0] || '').trim().toLowerCase()
  if (!action || action === '-h' || action === '--help' || action === 'help') {
    stdout(`
PocketAgents Feishu Bot CLI (Bidirectional Approvals & Huawei/Android Push)

Usage:
  npx pocketagents feishu bootstrap [--app-name "PocketAgents 助手"] [--no-wait]
  npx pocketagents feishu verify [--no-ws] [--json]
  npx pocketagents feishu permissions [--app-id <cli_xxx>]
  npx pocketagents feishu setup --app-id <cli_xxx> (--secret-env <ENV_VAR> | --secret-stdin) [--open-id <ou_xxx>]

Subcommands:
  bootstrap    1-scan automated Feishu Bot creator (creates app, enables bot, batch-imports permissions,
               starts WebSocket long-connection BEFORE saving event subscription, publishes & locks open_id)
  verify       Test saved FEISHU_APP_ID / FEISHU_APP_SECRET against Feishu OpenAPI & live WebSocket handshake
  permissions  Print ready-to-paste Feishu Batch Import permissions JSON & direct console URLs
  setup        Secret-safe manual write into ~/.dsh/feishu.env (preserves existing Hub URL/token)
`.trim())
    return 0
  }

  const { flags, forbiddenHit } = parseFlagArgs(subArgs.slice(1), {
    forbiddenSecretFlags: ['--app-secret', '--secret'],
  })
  if (forbiddenHit.length > 0) {
    stderr(`❌ Security block: refused raw secret flag (${forbiddenHit.join(', ')}) on argv. Use --secret-env <ENV_VAR> or --secret-stdin.`)
    return 2
  }

  const resolvedHome = expandHome(
    (typeof flags['--dsh-home'] === 'string' ? flags['--dsh-home'] : dshHome) ||
    env.FEISHU_DSH_HOME ||
    env.DSH_HOME ||
    join(homedir(), '.dsh'),
  )
  const envFile = expandHome(env.FEISHU_APP_SECRET_FILE || join(resolvedHome, 'feishu.env'))
  const existingEnv = readEnvSafe(envFile)

  if (action === 'permissions') {
    const appId = typeof flags['--app-id'] === 'string'
      ? flags['--app-id'].trim()
      : String(env.FEISHU_APP_ID || existingEnv.FEISHU_APP_ID || '').trim()
    const urls = buildFeishuAppConsoleUrls(appId)
    if (flags['--json']) {
      stdout(JSON.stringify({ permissions: FEISHU_REQUIRED_PERMISSIONS, urls }, null, 2))
      return 0
    }
    stdout('📋 飞书开放平台 → 权限管理 → 点击「批量导入权限」直接粘贴以下 JSON：')
    stdout(JSON.stringify(FEISHU_REQUIRED_PERMISSIONS, null, 2))
    stdout('')
    stdout(`🔗 权限管理直达: ${urls.auth}`)
    stdout(`🔗 长连接事件直达: ${urls.event}`)
    stdout(`🔗 版本发布直达: ${urls.version}`)
    return 0
  }

  if (action === 'verify') {
    const appId = String(
      (typeof flags['--app-id'] === 'string' ? flags['--app-id'] : '') ||
      env.FEISHU_APP_ID ||
      existingEnv.FEISHU_APP_ID ||
      '',
    ).trim()
    const appSecret = String(
      (typeof flags['--secret-env'] === 'string' ? env[flags['--secret-env']] : '') ||
      env.FEISHU_APP_SECRET ||
      existingEnv.FEISHU_APP_SECRET ||
      '',
    ).trim()
    const res = await verifyFeishuCredentials({
      appId,
      appSecret,
      checkWebSocket: !flags['--no-ws'],
      fetchImpl,
      transportFactory,
    })
    if (flags['--json']) {
      stdout(JSON.stringify(res, null, 2))
      return res.ok ? 0 : 1
    }
    if (!res.ok) {
      stderr(`❌ 飞书机器人体检未通过：${res.error || res.wsError || '未知错误'}`)
      return 1
    }
    stdout('✅ 飞书机器人体检通过！')
    stdout(`   App ID:     ${appId}${res.botName ? ` (${res.botName})` : ''}`)
    stdout(`   机器人能力: ${res.botOk ? '✅ 已开启' : `⚠️ ${res.botWarning || '未检测到机器人'}`}`)
    if (!flags['--no-ws']) {
      stdout(`   WebSocket:  ${res.wsReady ? '✅ 长连接握手正常' : `❌ ${res.wsError || '未连上'}`}`)
    }
    return 0
  }

  if (action === 'bootstrap') {
    const appName = typeof flags['--app-name'] === 'string' && flags['--app-name'].trim()
      ? flags['--app-name'].trim()
      : 'PocketAgents 助手'
    const waitWhoamiSec = flags['--wait-sec'] !== undefined ? Number(flags['--wait-sec']) || 0 : 90
    const asJsonBoot = Boolean(flags['--json'])
    const res = await runFeishuBootstrap({
      appName,
      dshHome: resolvedHome,
      env,
      stdout: asJsonBoot ? () => {} : stdout,
      stderr: asJsonBoot ? () => {} : stderr,
      headless: Boolean(flags['--headless']),
      noWait: Boolean(flags['--no-wait']),
      waitWhoamiSec,
      existingAppId: flags['--new'] ? '' : String(existingEnv.FEISHU_APP_ID || ''),
      existingAppSecret: flags['--new'] ? '' : String(existingEnv.FEISHU_APP_SECRET || ''),
      playwrightLoader,
      transportFactory,
      fetchImpl,
      browserStepRunner,
    })
    if (asJsonBoot) {
      stdout(JSON.stringify(res, null, 2))
    }
    return res.ok ? 0 : 1
  }

  if (action !== 'setup') {
    stderr(`❌ Unknown feishu subcommand: ${action}. Use \`feishu bootstrap\`, \`feishu verify\`, \`feishu permissions\`, or \`feishu setup\`.`)
    return 1
  }

  const appId = typeof flags['--app-id'] === 'string' ? flags['--app-id'].trim() : ''
  const appSecret =
    (typeof flags['--secret-env'] === 'string' ? String(env[flags['--secret-env']] || '').trim() : '') ||
    (flags['--secret-stdin'] ? (await readAllStdin(stdin)).trim() : '')
  const openId = typeof flags['--open-id'] === 'string' ? flags['--open-id'].trim() : ''

  if (!appId || !appSecret) {
    stderr('❌ Both --app-id <cli_xxx> and App Secret (--secret-env <VAR> or --secret-stdin) are required.')
    return 1
  }

  await saveFeishuEnvCredentials({ dshHome: resolvedHome, env, appId, appSecret, openId })

  stdout(`✅ Saved Feishu Bot credentials to ${envFile} (chmod 0600, existing Hub settings preserved).`)
  stdout(`   App ID: ${appId}${openId ? ` · Allowed Open ID: ${openId}` : ''}`)
  stdout(`   Run \`npx pocketagents feishu verify\` or restart your daemon to activate the Feishu WebSocket bridge.`)
  return 0
}
