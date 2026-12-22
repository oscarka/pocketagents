import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expandHome, parseEnvFile } from './config.js'
import { isClaudePermissionHookInstalled } from './claude-permission-hook.js'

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
    brainModel: 'qwen-flash',
    realtimeModel: 'qwen3.8-omni-flash-realtime',
    voice: 'Cherry',
    capabilities: ['stt', 'brain', 'realtime'],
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

Supported --provider values:
  volcengine_voice (alias: volc, doubao)   Volcengine Doubao Stream ASR 2.0 + Seed-TTS 3.0
  volcengine_asr / volcengine_tts          Volcengine ASR-only or TTS-only
  dashscope (alias: aliyun, qwen)          Alibaba DashScope Qwen ASR Realtime / Omni
  gemini (alias: google)                   Google Gemini API (STT + Brain + TTS)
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

function serializeEnvMerged(existingText = '', updates = {}) {
  const lines = existingText ? existingText.split(/\r?\n/) : []
  const remaining = new Map(Object.entries(updates).filter(([, v]) => v !== undefined))
  const out = []
  for (const line of lines) {
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line.trim())
    if (match && remaining.has(match[1])) {
      const nextVal = remaining.get(match[1])
      remaining.delete(match[1])
      out.push(`${match[1]}=${JSON.stringify(String(nextVal))}`)
    } else {
      out.push(line)
    }
  }
  if (out.length > 0 && out[out.length - 1] === '') out.pop()
  for (const [k, v] of remaining.entries()) {
    out.push(`${k}=${JSON.stringify(String(v))}`)
  }
  return `${out.join('\n')}\n`
}

export async function runFeishuCommand(subArgs = [], deps = {}) {
  const {
    env = process.env,
    stdin = process.stdin,
    stdout = msg => console.log(msg),
    stderr = msg => console.error(msg),
    dshHome,
  } = deps

  const action = String(subArgs[0] || '').trim().toLowerCase()
  if (!action || action === '-h' || action === '--help' || action === 'help') {
    stdout(`
PocketAgents Feishu Bot Setup (Secret-Safe)

Usage:
  npx pocketagents feishu setup --app-id <cli_xxx> (--secret-env <ENV_VAR> | --secret-stdin) [--open-id <ou_xxx>]

Notes:
  - Writes strictly to ~/.dsh/feishu.env with mode 0600 while preserving existing FEISHU_HUB_URL / FEISHU_HUB_TOKEN.
  - Raw --app-secret argv flags are blocked to avoid shell-history leakage.
`.trim())
    return 0
  }
  if (action !== 'setup') {
    stderr(`❌ Unknown feishu subcommand: ${action}. Use \`feishu setup\`.`)
    return 1
  }

  const { flags, forbiddenHit } = parseFlagArgs(subArgs.slice(1), {
    forbiddenSecretFlags: ['--app-secret', '--secret'],
  })
  if (forbiddenHit.length > 0) {
    stderr(`❌ Security block: refused raw secret flag (${forbiddenHit.join(', ')}) on argv. Use --secret-env <ENV_VAR> or --secret-stdin.`)
    return 2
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

  const resolvedHome = expandHome(
    (typeof flags['--dsh-home'] === 'string' ? flags['--dsh-home'] : dshHome) ||
    env.FEISHU_DSH_HOME ||
    env.DSH_HOME ||
    join(homedir(), '.dsh'),
  )
  const envFile = expandHome(env.FEISHU_APP_SECRET_FILE || join(resolvedHome, 'feishu.env'))
  const existing = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''
  const updates = {
    FEISHU_APP_ID: appId,
    FEISHU_APP_SECRET: appSecret,
    ...(openId ? { FEISHU_ALLOWED_OPEN_IDS: openId } : {}),
  }
  const merged = serializeEnvMerged(existing, updates)
  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 })
  await chmod(dirname(envFile), 0o700).catch(() => {})
  await writeFile(envFile, merged, { mode: 0o600 })
  await chmod(envFile, 0o600).catch(() => {})

  stdout(`✅ Saved Feishu Bot credentials to ${envFile} (chmod 0600, existing Hub settings preserved).`)
  stdout(`   App ID: ${appId}${openId ? ` · Allowed Open ID: ${openId}` : ''}`)
  stdout(`   Restart your PocketAgents daemon or DSH to activate the Feishu WebSocket bridge.`)
  return 0
}
