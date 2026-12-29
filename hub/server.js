import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { setDefaultResultOrder } from 'node:dns'
import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { isIP, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'

// Prevent Node 20 Happy Eyeballs 250ms IPv4->IPv6 fallback from dropping cross-region HTTPS
// (e.g. US cloud VMs calling China Ark/Volcengine APIs whose IPv4 RTT is 260-400ms on IPv4-only VMs).
try { setDefaultResultOrder?.('ipv4first') } catch { }
try { setDefaultAutoSelectFamilyAttemptTimeout?.(3000) } catch { }
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import { dirname, join, posix as posixPath } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, createGzip, gunzip, gzip, constants as zlibConstants } from 'node:zlib'
import { getApnsPublicStatus } from './apns-push.js'
import { HubCore } from './hub-core.js'
import { extractParentDirPrefix } from './core/fast-fs-tunnel.js'
import { captureStateDigest, buildStateDelta } from './delta-state.js'
import { VoiceVault } from './voice-vault.js'
import { VoiceCopilotEngine } from './voice-copilot.js'
import { VoiceStreamGateway, resolveVoiceStreamPlan } from './voice-stream-gateway.js'
import { rejectUpgradeSocket } from './ws-lite.js'
import { GoalCopilotBridge } from './goal-copilot-bridge.js'
import { NativeRelayEngine } from './relay/relay-engine.js'
import { handleRelayApiRequest } from './relay/relay-routes.js'
import {
  buildDeviceDigest,
  buildDeviceSetupInfo,
  executeDeviceAction,
  handleDeviceTtsPcm,
  handleDeviceVoiceTurn,
  recordDeviceSeen,
} from './device-api.js'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const brotliAsync = promisify(brotliCompress)
const HUB_MEDIA_CACHE_MAX_ITEM_BYTES = 2 * 1024 * 1024
const HUB_PDF_CACHE_MAX_ITEM_BYTES = 8 * 1024 * 1024
const HUB_HLS_CACHE_MAX_ITEM_BYTES = 3.5 * 1024 * 1024

function normalizeFsSecurityPath(raw = '') {
  let s = String(raw ?? '').trim().replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '')
  for (let i = 0; i < 2; i += 1) {
    if (!s.includes('%')) break
    try {
      const dec = decodeURIComponent(s)
      if (dec === s) break
      s = dec
    } catch {
      break
    }
  }
  const cleaned = s.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  if (!cleaned) return ''
  let norm = posixPath.normalize(cleaned)
  // Strip macOS APFS firmlink prefix so /System/Volumes/Data/Users/... cannot bypass path rules
  norm = norm.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '') || '/'
  return norm === '/' ? '/' : norm.replace(/\/+$/, '')
}

const HOME_ROOT_RE = /^(?:~|\/(?:Users|home)\/[^/]+|\/root)$/i
const SENSITIVE_SYSTEM_ROOT_RE = /^(?:\/(?:private\/)?etc|\/proc|\/sys|\/(?:private\/)?var\/lib\/dsh-hub)(?:\/|$)/i
const SENSITIVE_DIR_SEGMENT_RE =
  /(?:^|\/)(?:\.ssh|\.aws|\.azure|\.gnupg|\.kube|Library\/Keychains|Library\/LaunchAgents|Library\/Cookies|\.config\/(?:gcloud|gh|op|1password|stripe|vercel|railway|rclone)|\.docker\/config\.json|\.cargo\/credentials\.toml|\.codex\/auth\.json|\.claude\/\.credentials\.json|\.gemini\/oauth_creds\.json|CodeBuddyExtension\/.*\/workbuddy-cli\.info)(?:\/|$)/i
const SENSITIVE_DSH_PATH_RE = /(?:^|\/)\.dsh(?:\/|$)/i
const SENSITIVE_BASENAME_RE =
  /^(?:\.credentials\.yaml|\.credentials\.json|feishu\.env|feishu-host\.json|local-hub\.token|local-hub-info\.json|hub-state\.json|dsh-hub-state\.json|voice-vault\.enc\.json|\.voice-vault\.key|\.claude\.json|oauth_creds\.json|workbuddy-cli\.info|session\.v\d+\.jsonl\.zstd|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_ecdsa(?:\.pub)?|id_dsa(?:\.pub)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.pgpass|\.my\.cnf)$/i
const HOME_DOTFILE_SECRET_RE =
  /^(?:~|\/(?:Users|home)\/[^/]+|\/root)\/\.(?:zshenv|zshrc|zprofile|zlogin|zlogout|zsh_history|bashrc|bash_profile|bash_history|profile|local\/bin\/env)$/i
const RAW_STREAM_SECRET_BASENAME_RE =
  /^(?:\.env(?:\.(?!example$|sample$|template$|dist$)[^/]+)?|\.envrc|[^/]+\.env|.*\.(?:pem|key|p8|p12|pfx|ppk|kdbx|ovpn|jks|keystore)|credentials\.json|service-account[^/]*\.json|auth\.json)$/i

export function isBlockedHubFsPath({ cwd = '', path = '', op = 'read', isAdmin = true } = {}) {
  const normCwd = normalizeFsSecurityPath(cwd)
  const normPath = normalizeFsSecurityPath(path)
  const rawCombined =
    normPath.startsWith('/') || normPath === '~' || normPath.startsWith('~/')
      ? normPath
      : normCwd && normPath
        ? `${normCwd}/${normPath.replace(/^\/+/, '')}`
        : normPath || normCwd
  let combined = rawCombined ? posixPath.normalize(rawCombined).replace(/\/+$/, '') || '/' : ''
  combined = combined.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '') || '/'

  if (
    SENSITIVE_SYSTEM_ROOT_RE.test(combined) ||
    SENSITIVE_DIR_SEGMENT_RE.test(combined) ||
    SENSITIVE_DSH_PATH_RE.test(combined)
  ) {
    return true
  }
  if (HOME_DOTFILE_SECRET_RE.test(combined)) {
    return true
  }
  const base = combined.split('/').pop() || ''
  if (base && SENSITIVE_BASENAME_RE.test(base)) {
    return true
  }
  if (base && RAW_STREAM_SECRET_BASENAME_RE.test(base)) {
    return true
  }
  if (op === 'stream') {
    // Non-admin mediaTicket requests must NEVER browse/stream relative files directly out of ~ or /
    if (!isAdmin && (HOME_ROOT_RE.test(normCwd) || normCwd === '/') && !normPath.startsWith('/')) {
      return true
    }
  }
  return false
}

function createImageCacheTransform(expectedBytes, maxBytes, onComplete) {
  const chunks = []
  let collected = 0
  let overflow = false
  return new Transform({
    transform(chunk, _encoding, callback) {
      if (!overflow) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        collected += buf.length
        if (collected <= maxBytes) {
          chunks.push(buf)
        } else {
          overflow = true
          chunks.length = 0
        }
      }
      callback(null, chunk)
    },
    flush(callback) {
      if (!overflow && collected > 0 && (!expectedBytes || collected === expectedBytes)) {
        try {
          onComplete(Buffer.concat(chunks, collected))
        } catch {
          // ignore cache populate failure
        }
      }
      callback()
    },
  })
}

const staticAssetMemCache = new Map()
const staticAssetInflight = new Map()
const STATIC_ASSET_MAX_BYTES = 16 * 1024 * 1024
let staticAssetMemBytes = 0

// Strictly allowlisted third-party runtime assets proxied & cached by Hub so
// mobile clients without VPN/proxy (e.g. China 5G) can render Antigravity
// Generative UI HTML widgets while keeping iframe CSP strictly locked to Hub origin.
const SANDBOX_VENDOR_ALLOWLIST = Object.freeze({
  'tailwindcss.min.js': Object.freeze({
    upstreamUrl: 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js',
    contentType: 'application/javascript; charset=utf-8',
    maxBytes: 2 * 1024 * 1024,
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  }),
})

async function buildPrecompressedBufferEntry(rawBuf, fetchedAt = Date.now()) {
  const [gzBuf, brBuf] = rawBuf.length > 512
    ? await Promise.all([
      gzipAsync(rawBuf, { level: 6 }),
      brotliAsync(rawBuf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }),
    ])
    : [null, null]
  return { rawBuf, gzBuf, brBuf, fetchedAt }
}

async function readStaticTextPrecompressed(filePath, { needText = false, immutable = false } = {}) {
  const existing = staticAssetMemCache.get(filePath)
  if (existing && (!needText || typeof existing.text === 'string')) {
    if (immutable) {
      // Immutable hashed `/assets/*`: skip stat() syscall and promote LRU key
      staticAssetMemCache.delete(filePath)
      staticAssetMemCache.set(filePath, existing)
      return existing
    }
    const st = await stat(filePath)
    if (existing.mtimeMs === st.mtimeMs) {
      staticAssetMemCache.delete(filePath)
      staticAssetMemCache.set(filePath, existing)
      return existing
    }
  }
  const inflightKey = `${filePath}|${needText ? 1 : 0}`
  if (staticAssetInflight.has(inflightKey)) {
    return await staticAssetInflight.get(inflightKey)
  }
  const promise = (async () => {
    const st = await stat(filePath)
    const rawBuf = await readFile(filePath)
    const text = needText ? rawBuf.toString('utf8') : undefined
    const [gzBuf, brBuf] = rawBuf.length > 512
      ? await Promise.all([
        gzipAsync(rawBuf, { level: 6 }),
        brotliAsync(rawBuf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }),
      ])
      : [null, null]
    const bytes = rawBuf.length + (gzBuf?.length || 0) + (brBuf?.length || 0) + (text ? text.length * 2 : 0)
    const entry = { mtimeMs: st.mtimeMs, rawBuf, gzBuf, brBuf, text, bytes }
    const prev = staticAssetMemCache.get(filePath)
    if (prev) {
      staticAssetMemBytes = Math.max(0, staticAssetMemBytes - (prev.bytes || 0))
      staticAssetMemCache.delete(filePath)
    }
    staticAssetMemCache.set(filePath, entry)
    staticAssetMemBytes += bytes
    while ((staticAssetMemCache.size > 48 || staticAssetMemBytes > STATIC_ASSET_MAX_BYTES) && staticAssetMemCache.size > 2) {
      const oldestKey = staticAssetMemCache.keys().next().value
      if (!oldestKey) break
      const evicted = staticAssetMemCache.get(oldestKey)
      staticAssetMemBytes = Math.max(0, staticAssetMemBytes - (evicted?.bytes || 0))
      staticAssetMemCache.delete(oldestKey)
    }
    return entry
  })().finally(() => {
    staticAssetInflight.delete(inflightKey)
  })
  staticAssetInflight.set(inflightKey, promise)
  return await promise
}

const __dirname = dirname(fileURLToPath(import.meta.url))
const INDEX_HTML_PATH = join(__dirname, 'public', 'index.html')
const DEVICE_SETUP_HTML_PATH = join(__dirname, 'device-setup.html')
const PACKAGE_JSON_PATH = join(__dirname, '..', 'package.json')
const CONNECT_SCRIPT_PATH = join(__dirname, '..', 'connect-host.sh')
const CONNECT_PS1_SCRIPT_PATH = join(__dirname, '..', 'connect-host.ps1')
const LLMS_TXT_PATH = join(__dirname, '..', 'llms.txt')
const LLMS_FULL_TXT_PATH = join(__dirname, '..', 'llms-full.txt')
const SERVER_JSON_PATH = join(__dirname, '..', 'server.json')
const COMPARE_MD_PATH = join(__dirname, '..', 'docs', 'compare.md')
const COMPARE_ZH_MD_PATH = join(__dirname, '..', 'docs', 'compare.zh-CN.md')
const MAX_BODY_BYTES = 50 * 1024 * 1024 // 50 MiB for snapshot uploads

function getRouteMaxBodyBytes(pathname = '') {
  if (pathname === '/api/device/voice-turn') {
    return 4 * 1024 * 1024 // 4 MiB cap for raw 16kHz PCM / WAV push-to-talk clips
  }
  if (/^\/api\/fs-tunnel\/[^/]+$/.test(pathname)) {
    return 4 * 1024 * 1024 // 4 MiB cap so 256 KiB+ JSON-escaped text/HTML/MD fast-fs responses never trip 256 KiB & 502
  }
  const isLargeBodyRoute =
    pathname === '/api/heartbeat'
    || pathname === '/api/snapshots'
    || pathname === '/api/shares'
    || pathname === '/api/voice/stt'
    || /^\/api\/hosts\/[^/]+\/command$/.test(pathname)
  return isLargeBodyRoute ? MAX_BODY_BYTES : 256 * 1024
}

export function resolveClientIp(
  headers = {},
  remoteAddress = '',
  {
    trustProxy = process.env.TRUST_PROXY === '1' ||
    process.env.TRUST_PROXY === 'true' ||
    Boolean(process.env.K_SERVICE) ||
    Boolean(process.env.RAILWAY_ENVIRONMENT),
    trustedHops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS) || 1),
  } = {},
) {
  const cleanSocket = String(remoteAddress || '')
    .trim()
    .replace(/^::ffff:/i, '')
  if (!trustProxy) {
    return cleanSocket || 'socket-local'
  }
  const xffRaw = String(headers['x-forwarded-for'] ?? headers['X-Forwarded-For'] ?? '').trim()
  if (xffRaw) {
    const hops = xffRaw
      .split(',')
      .map(s => s.trim().replace(/^::ffff:/i, ''))
      .filter(ip => ip && isIP(ip) !== 0)
    if (hops.length > 0) {
      const idx = Math.max(0, hops.length - trustedHops)
      return hops[idx]
    }
  }
  const realIp = String(headers['x-real-ip'] ?? headers['X-Real-IP'] ?? '')
    .trim()
    .replace(/^::ffff:/i, '')
  if (realIp && isIP(realIp) !== 0) {
    return realIp
  }
  return cleanSocket || 'socket-local'
}

export function validateHubStartupToken(token, { allowInsecureNoToken = false } = {}) {
  const clean = String(token ?? '').trim()
  if (!clean && !allowInsecureNoToken) {
    return {
      ok: false,
      error:
        '❌ 拒绝无密码启动：未设置 HUB_TOKEN 环境变量。\n' +
        '   为了防止控制台在公网裸奔，启动时必须指定管理员密码，例如：\n' +
        '   HUB_TOKEN="$(openssl rand -hex 16)" node hub/server.js\n' +
        '   docker run -d -p 8080:8080 -v dsh-data:/data -e HUB_TOKEN="你的密码" ghcr.io/oscarka/pocketagents:latest',
    }
  }
  return { ok: true, token: clean }
}

export function resolveDefaultStateFile(
  envStateFile = process.env.HUB_STATE_FILE,
  { dataDir = '/data', homeDir = homedir() } = {},
) {
  const explicit = String(envStateFile ?? '').trim()
  if (explicit) return explicit
  try {
    if (existsSync(dataDir)) {
      accessSync(dataDir, constants.W_OK)
      return join(dataDir, 'dsh-hub-state.json')
    }
  } catch {
    // /data is missing or not writable (e.g. local macOS / Linux npm start outside Docker)
  }
  return join(homeDir, '.dsh', 'hub-state.json')
}

const VIRTUAL_LAN_IFACE_RE =
  /^(?:lo\d*|docker\d*|br-|veth|utun\d*|tun\d*|tap\d*|awdl\d*|llw\d*|bridge\d*|virbr\d*|vboxnet\d*|vmnet\d*|wg\d*|zt|tailscale\d*|clash|mihomo|sing-?box|wintun|meta\b|vethernet|hyper-?v|wsl|vmware|virtualbox|loopback|npcap|bluetooth|蓝牙|本地连接\*|local area connection\*|isatap|teredo)/i

const PHYSICAL_LAN_IFACE_RE =
  /^(?:en0|en1|wlan|wi-?fi|eth0|eth1|ethernet|以太网)/i

function isVirtualOrProxyIpv4(ip = '') {
  if (!ip) return true
  if (ip.startsWith('127.') || ip.startsWith('169.254.') || ip.startsWith('0.')) return true
  // Clash / Mihomo / Fake-IP TUN pool (RFC 2544: 198.18.0.0/15)
  if (/^198\.(?:18|19)\./.test(ip)) return true
  return false
}

function scoreLanCandidate(ifName = '', ip = '') {
  let score = 0
  if (PHYSICAL_LAN_IFACE_RE.test(ifName)) score += 100
  if (ip.startsWith('192.168.')) score += 40
  else if (ip.startsWith('10.')) score += 30
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 20
  else if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) score += 5 // CGNAT / Tailscale fallback
  else score += 10
  // Penalize interfaces whose name contains virtual/VPN keywords anywhere (e.g. "vEthernet (WSL)")
  if (/(?:wsl|hyper-?v|default switch|vmware|vmnet|virtualbox|virtual|clash|mihomo|vpn|tunnel|zerotier|tailscale|wireguard|docker|hamachi|radmin|loopback)/i.test(ifName)) {
    score -= 200
  }
  return score
}

export function detectLanOrigins(
  port = 8080,
  { scheme = 'http', interfaces = networkInterfaces() } = {},
) {
  const cleanPort = Number(port) || 8080
  const portSuffix =
    (scheme === 'http' && cleanPort === 80) || (scheme === 'https' && cleanPort === 443)
      ? ''
      : `:${cleanPort}`
  const scored = []
  const seenUrls = new Set()
  try {
    for (const [ifName, list] of Object.entries(interfaces || {})) {
      if (VIRTUAL_LAN_IFACE_RE.test(String(ifName || '').trim())) continue
      for (const addr of list || []) {
        const family = addr?.family === 4 ? 'IPv4' : String(addr?.family || '')
        if (family !== 'IPv4' || addr?.internal) continue
        const ip = String(addr?.address || '').trim()
        if (isVirtualOrProxyIpv4(ip)) continue
        const score = scoreLanCandidate(ifName, ip)
        if (score < 0) continue
        const url = `${scheme}://${ip}${portSuffix}`
        if (seenUrls.has(url)) continue
        seenUrls.add(url)
        scored.push({ url, score })
      }
    }
  } catch {
    // ignore networkInterfaces errors in restricted sandboxes
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.map(item => item.url)
}

export function formatStartupBanner({
  host = '0.0.0.0',
  port = 8080,
  publicUrl = process.env.PUBLIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '',
  token = '',
  stateFile = resolveDefaultStateFile(),
  lanOrigins = detectLanOrigins(port),
} = {}) {
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host
  const normalizedPublic = publicUrl
    ? publicUrl.startsWith('http')
      ? publicUrl
      : `https://${publicUrl}`
    : `http://${displayHost}:${port}`
  const lines = [
    '============================================================',
    '🚀 DSH Remote Control 控制台已启动',
    `🌐 本机访问: ${normalizedPublic}`,
  ]
  if (!publicUrl && Array.isArray(lanOrigins) && lanOrigins.length > 0) {
    lines.push(`📡 局域网地址: ${lanOrigins.join(' / ')} （手机连同一 Wi-Fi 可直接访问/扫码）`)
  }
  const isProdLog = process.env.NODE_ENV === 'production'
  const displayToken = !token
    ? '(未设置)'
    : isProdLog
      ? `${String(token).slice(0, 4)}••••${String(token).slice(-4)} (已脱敏)`
      : token
  lines.push(
    `🔑 管理密码: ${displayToken}`,
    `💾 数据存储: ${stateFile}`,
    '------------------------------------------------------------',
    '👉 首次使用 3 步闭环：',
    `   ① 在电脑浏览器打开 ${normalizedPublic} ，输入上方管理密码登录`,
    '   ② 复制页面上的「添加电脑」一行安装命令到终端执行（自动接入并刷新）',
    '   ③ 点页面上的「📱 手机扫码登录」，用手机相机扫码即可免输密码遥控',
    '============================================================',
  )
  return lines.join('\n')
}

function resolveBuildInfo(startedAt = Date.now()) {
  let version = '0.2.0'
  let uiBuild = 'dev'
  try {
    const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'))
    if (pkg?.version) version = String(pkg.version)
  } catch {
    // ignore missing package.json
  }
  try {
    const html = readFileSync(INDEX_HTML_PATH, 'utf8')
    const m = /assets\/index-([A-Za-z0-9_-]+)\.js/.exec(html)
    if (m?.[1]) uiBuild = m[1]
  } catch {
    // ignore missing index.html
  }
  return { version, uiBuild, startedAt }
}

function resolveCompletionPushDebounceMs() {
  const raw = process.env.COMPLETION_PUSH_DEBOUNCE_MS
  if (raw !== undefined && raw !== '') {
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return 4500
}

export function createHubServer({
  hub = new HubCore({
    stateFile: process.env.HUB_STATE_FILE || '',
    completionPushDebounceMs: resolveCompletionPushDebounceMs(),
  }),
  token = process.env.HUB_TOKEN || process.env.FEISHU_HUB_TOKEN || '',
  requireToken = false,
  trustProxy,
  logger = console,
  voiceVaultFile,
  voiceVaultSecret = process.env.VOICE_VAULT_SECRET || '',
  voiceFetch = globalThis.fetch,
  voiceConnectWs = null,
  sandboxVendorFetch = globalThis.fetch,
  sandboxVendorCacheDir = join(tmpdir(), 'pocketagents-sandbox-vendor'),
  sseMaxLifetimeMs = Number(process.env.HUB_SSE_MAX_LIFETIME_MS) || 240_000,
  sseMinIntervalMs = Number.isFinite(Number(process.env.HUB_SSE_MIN_INTERVAL_MS))
    ? Number(process.env.HUB_SSE_MIN_INTERVAL_MS)
    : 80,
  ssePingIntervalMs = Number.isFinite(Number(process.env.HUB_SSE_PING_INTERVAL_MS))
    ? Number(process.env.HUB_SSE_PING_INTERVAL_MS)
    : 12_000,
} = {}) {
  let expectedToken = String(token ?? '').trim()
  if (requireToken) {
    const check = validateHubStartupToken(expectedToken)
    if (!check.ok) {
      throw new Error(check.error)
    }
  }
  const buildInfo = resolveBuildInfo(hub.now ? hub.now() : Date.now())
  hub.buildInfo = buildInfo
  hub.setTokenSecret?.(expectedToken)

  const resolvedVoiceVaultFile =
    voiceVaultFile !== undefined
      ? String(voiceVaultFile || '').trim()
      : String(process.env.VOICE_VAULT_FILE || '').trim() ||
      (hub.stateFile ? join(dirname(hub.stateFile), 'voice-vault.enc.json') : '')
  const voiceVault = new VoiceVault({
    vaultFile: resolvedVoiceVaultFile,
    secret: voiceVaultSecret,
    now: hub.now,
  })
  void voiceVault.init()
  const voiceCopilot = new VoiceCopilotEngine({
    hub,
    vault: voiceVault,
    fetchImpl: voiceFetch,
    connectWs: voiceConnectWs,
    now: hub.now,
  })
  const voiceStreamGateway = new VoiceStreamGateway({
    hub,
    vault: voiceVault,
    voiceCopilot,
    logger,
    ...(voiceConnectWs ? { connectWs: voiceConnectWs } : {}),
    now: hub.now,
  })
  const resolvedCopilotConfigFile = hub.stateFile
    ? join(dirname(hub.stateFile), 'copilot-plugin.json')
    : ''
  const goalCopilot = new GoalCopilotBridge({
    hub,
    voiceVault,
    configFile: resolvedCopilotConfigFile,
    fetchImpl: voiceFetch,
    logger,
    now: hub.now,
  })
  const nativeRelay = new NativeRelayEngine({
    hub,
    stateFile: hub.stateFile,
    now: hub.now,
  })
  hub.nativeRelay = nativeRelay

  const sandboxVendorMemCache = new Map()
  const sandboxVendorInflight = new Map()

  async function resolveSandboxVendorAsset(vendorName) {
    const spec = SANDBOX_VENDOR_ALLOWLIST[vendorName]
    if (!spec) return null
    const nowMs = Date.now()
    const memHit = sandboxVendorMemCache.get(vendorName)
    if (memHit && nowMs - memHit.fetchedAt < spec.ttlMs) {
      return memHit
    }
    if (sandboxVendorInflight.has(vendorName)) {
      return await sandboxVendorInflight.get(vendorName)
    }
    const loadPromise = (async () => {
      const diskPath = sandboxVendorCacheDir ? join(sandboxVendorCacheDir, vendorName) : ''
      let staleDiskBuf = null
      if (diskPath) {
        try {
          const st = await stat(diskPath)
          if (st.isFile() && st.size >= 16 && st.size <= spec.maxBytes) {
            const diskBuf = await readFile(diskPath)
            if (nowMs - st.mtimeMs < spec.ttlMs) {
              const entry = await buildPrecompressedBufferEntry(diskBuf, st.mtimeMs)
              sandboxVendorMemCache.set(vendorName, entry)
              return entry
            }
            staleDiskBuf = diskBuf
          }
        } catch {
          // cache miss on disk
        }
      }

      try {
        const res = await sandboxVendorFetch(spec.upstreamUrl, {
          method: 'GET',
          redirect: 'follow',
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(12_000) : undefined,
        })
        if (!res || !res.ok) {
          throw new Error(`upstream status ${res?.status || 'unknown'}`)
        }
        const ab = await res.arrayBuffer()
        const rawBuf = Buffer.from(ab)
        if (rawBuf.length < 16 || rawBuf.length > spec.maxBytes) {
          throw new Error(`unexpected vendor asset size ${rawBuf.length}`)
        }
        const entry = await buildPrecompressedBufferEntry(rawBuf, Date.now())
        sandboxVendorMemCache.set(vendorName, entry)
        if (diskPath) {
          try {
            await mkdir(sandboxVendorCacheDir, { recursive: true })
            const tmpPath = `${diskPath}.${process.pid}.${Date.now()}.tmp`
            await writeFile(tmpPath, rawBuf)
            await rename(tmpPath, diskPath)
          } catch {
            // read-only / ephemeral filesystem: RAM cache still succeeds
          }
        }
        return entry
      } catch (err) {
        if (staleDiskBuf) {
          const fallbackEntry = await buildPrecompressedBufferEntry(staleDiskBuf, Date.now())
          sandboxVendorMemCache.set(vendorName, fallbackEntry)
          return fallbackEntry
        }
        throw err
      }
    })().finally(() => {
      sandboxVendorInflight.delete(vendorName)
    })
    sandboxVendorInflight.set(vendorName, loadPromise)
    return await loadPromise
  }
  const prevOnTaskCompleted = hub.onTaskCompleted
  hub.onTaskCompleted = payload => {
    try { prevOnTaskCompleted?.(payload) } catch { }
    void goalCopilot.handleTaskCompleted(payload)
    void nativeRelay.handleTaskCompleted(payload)
  }

  const authVerifyFailBuckets = new Map()
  const AUTH_VERIFY_WINDOW_MS = 60_000
  const AUTH_VERIFY_MAX_FAILS = 10
  const apiAuthFailBuckets = new Map()
  const API_AUTH_FAIL_WINDOW_MS = 60_000
  const API_AUTH_MAX_FAILS = 30
  const mcpNotifyRateBuckets = new Map()
  let activeAdminSseCount = 0
  let activeTotalMemberSseCount = 0
  const activeMemberSseCounts = new Map()
  const activeHostSseCounts = new Map()
  const voiceDiagEvents = []
  const VOICE_DIAG_MAX_EVENTS = 120
  const perfDiagEvents = []
  const PERF_DIAG_MAX_EVENTS = 120

  // Short-lived bounded ring of recently served canonical state digests (keyed by stateSeq).
  // Allows mobile SSE reconnects (`?seq=N`) to catch up via a single ~2KB `state_delta` even when
  // 5+ tasks advance `hub.stateSeq` during a 1-3s 5G `/api/state` download or 240s SSE rotate,
  // breaking the `resync -> /api/state -> seq_gap -> resync` infinite download loop.
  const servedFullStateDigests = new Map()
  const servedLiteStateDigests = new Map()
  const servedMemberStateDigests = new Map()
  const MAX_SERVED_FULL_DIGESTS = 20
  const MAX_SERVED_LITE_DIGESTS = 8
  const MAX_SERVED_MEMBER_DIGESTS = 32
  const SERVED_DIGEST_TTL_MS = 60_000
  const MAX_ADMIN_SSE_STREAMS = Math.max(8, Number(process.env.HUB_MAX_ADMIN_SSE || 32))
  const MAX_MEMBER_SSE_PER_MEMBER = Math.max(2, Number(process.env.HUB_MAX_MEMBER_SSE_PER_USER || 4))
  const MAX_TOTAL_MEMBER_SSE_STREAMS = Math.max(8, Number(process.env.HUB_MAX_MEMBER_SSE_TOTAL || 32))
  let cachedLanOrigins = null
  let cachedLanOriginsAt = 0
  let cachedLanOriginsKey = ''
  function detectLanOriginsCached(port, opts = {}) {
    const key = `${port}:${opts?.scheme || ''}`
    const nowMs = Date.now()
    if (cachedLanOrigins && cachedLanOriginsKey === key && nowMs - cachedLanOriginsAt < 300_000) {
      return cachedLanOrigins
    }
    cachedLanOrigins = detectLanOrigins(port, opts)
    cachedLanOriginsKey = key
    cachedLanOriginsAt = nowMs
    return cachedLanOrigins
  }

  function getOrComputeStateDigest(stateData, { lite = false } = {}) {
    if (!stateData) return null
    const seq = Number(stateData.stateSeq || 0)
    if (seq > 0) {
      const existing = lookupServedStateDigest(seq, { lite })
      if (existing) return existing
    }
    const digest = captureStateDigest(stateData)
    rememberServedStateDigest(digest, { lite, isDigest: true })
    return digest
  }

  // Single Hub-level host liveness check interval (instead of repeating inside every SSE client's keepAlive)
  const hubLivenessTimer = setInterval(() => {
    try {
      hub.checkHostLivenessTransitions()
    } catch {}
  }, 12_000)
  hubLivenessTimer.unref?.()

  function rememberServedStateDigest(stateOrDigest, { lite = false, isDigest = false } = {}) {
    if (!stateOrDigest) return
    const seq = Number(stateOrDigest.stateSeq || 0)
    if (!seq) return
    const store = lite ? servedLiteStateDigests : servedFullStateDigests
    const maxEntries = lite ? MAX_SERVED_LITE_DIGESTS : MAX_SERVED_FULL_DIGESTS
    const nowMs = Date.now()
    for (const [k, entry] of store.entries()) {
      if (nowMs - entry.ts > SERVED_DIGEST_TTL_MS) store.delete(k)
    }
    const digest = isDigest ? stateOrDigest : captureStateDigest(stateOrDigest)
    if (store.has(seq)) store.delete(seq)
    store.set(seq, { digest, ts: nowMs })
    while (store.size > maxEntries) {
      const oldestKey = store.keys().next().value
      store.delete(oldestKey)
    }
  }

  function lookupServedStateDigest(seq, { lite = false } = {}) {
    const numSeq = Number(seq || 0)
    if (!numSeq) return null
    const store = lite ? servedLiteStateDigests : servedFullStateDigests
    const entry = store.get(numSeq)
    if (!entry) return null
    if (Date.now() - entry.ts > SERVED_DIGEST_TTL_MS) {
      store.delete(numSeq)
      return null
    }
    return entry.digest
  }

  function rememberMemberServedStateDigest(memberId = '', stateOrDigest, { lite = false, isDigest = false } = {}) {
    const cleanMember = String(memberId || '').trim()
    if (!cleanMember || !stateOrDigest) return
    const seq = Number(stateOrDigest.stateSeq || 0)
    if (!seq) return
    const nowMs = Date.now()
    for (const [k, entry] of servedMemberStateDigests.entries()) {
      if (nowMs - entry.ts > SERVED_DIGEST_TTL_MS) servedMemberStateDigests.delete(k)
    }
    const key = `${cleanMember}:${lite ? '1' : '0'}:${seq}`
    const digest = isDigest ? stateOrDigest : captureStateDigest(stateOrDigest)
    if (servedMemberStateDigests.has(key)) servedMemberStateDigests.delete(key)
    servedMemberStateDigests.set(key, { digest, ts: nowMs })
    while (servedMemberStateDigests.size > MAX_SERVED_MEMBER_DIGESTS) {
      const oldestKey = servedMemberStateDigests.keys().next().value
      servedMemberStateDigests.delete(oldestKey)
    }
  }

  function lookupMemberServedStateDigest(memberId = '', seq = 0, { lite = false } = {}) {
    const cleanMember = String(memberId || '').trim()
    const numSeq = Number(seq || 0)
    if (!cleanMember || !numSeq) return null
    const key = `${cleanMember}:${lite ? '1' : '0'}:${numSeq}`
    const entry = servedMemberStateDigests.get(key)
    if (!entry) return null
    if (Date.now() - entry.ts > SERVED_DIGEST_TTL_MS) {
      servedMemberStateDigests.delete(key)
      return null
    }
    return entry.digest
  }

  function checkApiAuthRateLimited(clientIp, nowMs = hub.now ? hub.now() : Date.now()) {
    const key = String(clientIp || 'unknown')
    const prev = (apiAuthFailBuckets.get(key) || []).filter(ts => nowMs - ts < API_AUTH_FAIL_WINDOW_MS)
    if (prev.length >= API_AUTH_MAX_FAILS) {
      apiAuthFailBuckets.set(key, prev)
      return true
    }
    return false
  }

  function recordApiAuthFailure(clientIp, nowMs = hub.now ? hub.now() : Date.now()) {
    const key = String(clientIp || 'unknown')
    const prev = (apiAuthFailBuckets.get(key) || []).filter(ts => nowMs - ts < API_AUTH_FAIL_WINDOW_MS)
    prev.push(nowMs)
    apiAuthFailBuckets.set(key, prev)
    if (apiAuthFailBuckets.size > 2000) {
      const oldestKey = apiAuthFailBuckets.keys().next().value
      apiAuthFailBuckets.delete(oldestKey)
    }
    return prev.length
  }

  function resolveHostOrAdminIdentity(headers = {}, urlObj, hostId = '', { allowPending = false } = {}) {
    if (checkAuth(headers, urlObj)) {
      return { ok: true, isAdmin: true, authHostId: String(hostId || '').trim() }
    }
    const candidate = extractCandidateToken(headers, urlObj)
    if (!candidate) return { ok: false, isAdmin: false, authHostId: '' }
    const cleanClaimed = String(hostId || '').trim()
    if (cleanClaimed) {
      if (hub.verifyHostCredential(cleanClaimed, candidate, { allowPending })) {
        return { ok: true, isAdmin: false, authHostId: cleanClaimed }
      }
      return { ok: false, isAdmin: false, authHostId: '' }
    }
    const resolvedId = hub.resolveAuthenticatedHostId(candidate, '')
    if (resolvedId) {
      return { ok: true, isAdmin: false, authHostId: resolvedId }
    }
    return { ok: false, isAdmin: false, authHostId: '' }
  }

  function extractCandidateToken(headers = {}, urlObj) {
    const authHeader = String(headers.authorization ?? headers.Authorization ?? '').trim()
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
    const headerToken = String(headers['x-hub-token'] ?? headers['X-Hub-Token'] ?? '').trim()
    const queryToken = urlObj ? String(urlObj.searchParams.get('token') ?? '').trim() : ''
    return bearer || headerToken || queryToken
  }

  function checkMasterToken(headers = {}, urlObj) {
    if (!expectedToken) return !requireToken
    const candidate = extractCandidateToken(headers, urlObj)
    if (!candidate) return false
    const a = Buffer.from(candidate)
    const b = Buffer.from(expectedToken)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  }

  function getAuthenticatedDevice(headers = {}, urlObj) {
    const candidate = extractCandidateToken(headers, urlObj)
    if (!candidate || !candidate.startsWith('dev_')) return null
    return hub.verifyTrustedDeviceToken?.(candidate) || null
  }

  function hasAdminTrustedDevices() {
    if (!hub.trustedDevices || hub.trustedDevices.size === 0) return false
    for (const dev of hub.trustedDevices.values()) {
      if (dev?.scope !== 'device' && dev?.scope !== 'member') return true
    }
    return false
  }

  function checkAuth(headers = {}, urlObj) {
    if (!expectedToken) return !requireToken
    const dev = getAuthenticatedDevice(headers, urlObj)
    if (dev) {
      // Hardware (`device`) and shared (`member`) tokens NEVER have Admin privileges
      return dev.scope !== 'device' && dev.scope !== 'member'
    }
    if (hub.deviceApprovalEnabled && hasAdminTrustedDevices()) {
      return false
    }
    return checkMasterToken(headers, urlObj)
  }

  function getAuthenticatedMember(headers = {}, urlObj) {
    // Members MUST authenticate with a revocable per-device `dev_` token minted via /api/auth/verify
    // or /api/pairing/exchange; raw accessPassword is never accepted as a persistent Bearer token so
    // `revoke-devices` immediately terminates every active session.
    const dev = getAuthenticatedDevice(headers, urlObj)
    if (dev && dev.scope === 'member' && dev.memberId) {
      const active = hub.getActiveMember?.(dev.memberId) || null
      if (active) hub.touchMemberLastSeen?.(active)
      return active
    }
    return null
  }

  function resolveCallerAuth(headers = {}, urlObj) {
    if (checkAuth(headers, urlObj)) {
      return {
        ok: true,
        role: 'admin',
        isAdmin: true,
        isMember: false,
        memberId: '',
        member: null,
        device: getAuthenticatedDevice(headers, urlObj),
      }
    }
    const member = getAuthenticatedMember(headers, urlObj)
    if (member) {
      return {
        ok: true,
        role: 'member',
        isAdmin: false,
        isMember: true,
        memberId: member.id,
        member,
        device: getAuthenticatedDevice(headers, urlObj),
      }
    }
    return {
      ok: false,
      role: 'none',
      isAdmin: false,
      isMember: false,
      memberId: '',
      member: null,
      device: null,
    }
  }

  function isMemberAllowedApiRoute(method = 'GET', pathname = '') {
    if (method === 'GET' && (pathname === '/api/state' || pathname === '/api/events')) return true
    if (method === 'POST' && /^\/api\/hosts\/[^/]+\/command$/.test(pathname)) return true
    if (method === 'GET' && /^\/api\/hosts\/[^/]+\/sessions\/[^/]+\/transcript$/.test(pathname)) return true
    if ((method === 'GET' || method === 'HEAD') && /^\/api\/hosts\/[^/]+\/fs\/(list|read|stream)$/.test(pathname)) return true
    if ((method === 'GET' || method === 'HEAD') && /^\/api\/hosts\/[^/]+\/fs\/hls\/(?:master\.m3u8|index\.m3u8|seg_\d{5}\.ts)$/.test(pathname)) return true
    if (method === 'POST' && /^\/api\/hosts\/[^/]+\/fs\/rtc-offer$/.test(pathname)) return true
    if ((method === 'GET' || method === 'HEAD') && /^\/api\/hosts\/[^/]+\/file-preview$/.test(pathname)) return true
    if ((method === 'GET' || method === 'DELETE') && /^\/api\/commands\/[^/]+$/.test(pathname)) return true
    if (method === 'POST' && /^\/api\/commands\/[^/]+\/cancel$/.test(pathname)) return true
    if (method === 'POST' && (pathname === '/api/sessions/read' || pathname === '/api/sessions/pin')) return true
    if (method === 'GET' && (pathname === '/api/push/vapid-public-key' || pathname === '/api/push/apns/status')) return true
    if (method === 'POST' && (
      pathname === '/api/push/subscribe' ||
      pathname === '/api/push/unsubscribe' ||
      pathname === '/api/push/test' ||
      pathname === '/api/push/apns/subscribe' ||
      pathname === '/api/push/apns/unsubscribe' ||
      pathname === '/api/push/apns/test'
    )) return true
    if (method === 'GET' && pathname === '/api/voice/config') return true
    if (method === 'POST' && (
      pathname === '/api/voice/stt' ||
      pathname === '/api/voice/tts' ||
      pathname === '/api/voice/turn' ||
      pathname === '/api/voice/briefing' ||
      pathname === '/api/voice/siri-action' ||
      pathname === '/api/voice/pin/clear' ||
      pathname === '/api/voice/draft/action'
    )) return true
    return false
  }

  function checkDeviceApiAuth(headers = {}, urlObj) {
    if (checkAuth(headers, urlObj)) return true
    const dev = getAuthenticatedDevice(headers, urlObj)
    return Boolean(dev && dev.scope === 'device')
  }

  function checkHostOrAdminAuth(headers = {}, urlObj, hostId = '', { allowPending = false } = {}) {
    const dev = getAuthenticatedDevice(headers, urlObj)
    const isAdminAllowed = hub.deviceApprovalEnabled
      ? Boolean(dev && dev.scope !== 'device' && dev.scope !== 'member')
      : checkAuth(headers, urlObj)
    if (isAdminAllowed) return true
    const candidate = extractCandidateToken(headers, urlObj)
    if (!candidate) return false
    if (hostId) {
      return hub.verifyHostCredential(hostId, candidate, { allowPending })
    }
    for (const h of hub.hosts.values()) {
      if (hub.verifyHostCredential(h.hostId, candidate, { allowPending })) {
        return true
      }
    }
    return false
  }

  function checkMediaOrAdminAuth(headers = {}, urlObj, scope = null) {
    if (checkAuth(headers, urlObj)) return true
    const member = getAuthenticatedMember(headers, urlObj)
    if (member && (!scope?.hostId || hub.canMemberAccessHost(member, scope.hostId))) {
      return true
    }
    const mt = urlObj ? String(urlObj.searchParams.get('mt') ?? '').trim() : ''
    if (mt && hub.verifyMediaTicket(mt, undefined, scope)) return true
    return false
  }

  const effectiveTrustProxy = trustProxy !== undefined
    ? Boolean(trustProxy)
    : (
      process.env.TRUST_PROXY === '1'
      || process.env.TRUST_PROXY === 'true'
      || Boolean(process.env.K_SERVICE)
      || Boolean(process.env.RAILWAY_ENVIRONMENT)
    )

  async function dispatchRequest({
    method = 'GET',
    url = '/',
    headers = {},
    body = {},
    rawBuffer = null,
    rawStream = null,
    remoteAddress = '',
    signal = null,
  }) {
    const protoHeader = effectiveTrustProxy
      ? String(headers['x-forwarded-proto'] ?? headers['X-Forwarded-Proto'] ?? '')
        .split(',')[0]
        .trim()
        .toLowerCase()
      : ''
    const scheme = protoHeader === 'https' ? 'https' : 'http'
    const urlObj = new URL(url || '/', `${scheme}://${headers.host || 'localhost'}`)
    const pathname = urlObj.pathname

    const readMethod = method === 'HEAD' ? 'GET' : method

    if (method === 'OPTIONS') {
      return { status: 204, headers: { 'cache-control': 'no-store' }, body: '' }
    }

    if (readMethod === 'GET' && (pathname === '/healthz' || pathname === '/ready' || pathname === '/api/health')) {
      const cleanClient = resolveClientIp(headers, remoteAddress, {
        ...(trustProxy !== undefined ? { trustProxy } : {}),
      })
      const hasProxyHeaders = Boolean(headers['x-forwarded-for'] || headers['x-real-ip'] || headers['cf-connecting-ip'])
      const isLocalProbe = !hasProxyHeaders && (cleanClient === '127.0.0.1' || cleanClient === '::1')
      const showExtended = isLocalProbe || checkAuth(headers, urlObj)
      return {
        status: 200,
        json: showExtended
          ? {
            ok: true,
            status: 'ok',
            build: buildInfo,
            activeHostId: hub.activeHostId,
            hostsCount: hub.hosts.size,
            snapshotsCount: hub.snapshots.size,
            sharesCount: hub.shares.size,
          }
          : {
            ok: true,
            status: 'ok',
            build: buildInfo,
          },
      }
    }

    if (readMethod === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const entry = await readStaticTextPrecompressed(INDEX_HTML_PATH, { needText: true })
      const m = /assets\/index-([A-Za-z0-9_-]+)\.js/.exec(entry.text)
      if (m?.[1]) buildInfo.uiBuild = m[1]
      return {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          vary: 'Accept-Encoding',
        },
        body: entry.text,
        precompressed: entry,
      }
    }

    if (readMethod === 'GET' && pathname.startsWith('/sandbox-vendor/')) {
      const vendorName = pathname.slice('/sandbox-vendor/'.length)
      const spec =
        vendorName && !vendorName.includes('/') && !vendorName.includes('..')
          ? SANDBOX_VENDOR_ALLOWLIST[vendorName]
          : null
      if (!spec) {
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'Sandbox vendor asset not found',
        }
      }
      try {
        const entry = await resolveSandboxVendorAsset(vendorName)
        return {
          status: 200,
          headers: {
            'content-type': spec.contentType,
            'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
            'cross-origin-resource-policy': 'cross-origin',
            vary: 'Accept-Encoding',
          },
          buffer: method === 'HEAD' ? Buffer.alloc(0) : entry.rawBuf,
          precompressed: entry,
        }
      } catch (err) {
        logger?.warn?.(`[hub] sandbox vendor fetch failed (${vendorName}): ${err?.message || err}`)
        return {
          status: 502,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'Sandbox vendor asset temporarily unavailable',
        }
      }
    }

    if (readMethod === 'GET' && pathname.startsWith('/pdfjs/')) {
      const pdfMatch = /^\/pdfjs\/(cmaps|standard_fonts)\/([A-Za-z0-9._-]+)$/.exec(pathname)
      if (!pdfMatch) {
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'Not found',
        }
      }
      const [, subDir, fileName] = pdfMatch
      const filePath = join(__dirname, 'public', 'pdfjs', subDir, fileName)
      const ct = fileName.endsWith('.pfb') || fileName.endsWith('.ttf') || fileName.endsWith('.otf')
        ? 'application/octet-stream'
        : fileName.endsWith('.bcmap')
          ? 'application/octet-stream'
          : 'text/plain; charset=utf-8'
      try {
        const buf = await readFile(filePath)
        return {
          status: 200,
          headers: {
            'content-type': ct,
            'content-length': String(buf.length),
            'cache-control': 'public, max-age=31536000, immutable',
          },
          buffer: method === 'HEAD' ? Buffer.alloc(0) : buf,
        }
      } catch {
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'PDF asset not found',
        }
      }
    }

    if (readMethod === 'GET' && pathname.startsWith('/assets/')) {
      const rel = pathname.slice('/assets/'.length)
      if (!rel || rel.includes('..') || rel.includes('/')) {
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'Not found',
        }
      }
      const assetsDir = join(__dirname, 'public', 'assets')
      const contentType = rel.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : rel.endsWith('.js') || rel.endsWith('.mjs')
          ? 'application/javascript; charset=utf-8'
          : rel.endsWith('.svg')
            ? 'image/svg+xml; charset=utf-8'
            : rel.endsWith('.png')
              ? 'image/png'
              : rel.endsWith('.ico')
                ? 'image/x-icon'
                : rel.endsWith('.woff2')
                  ? 'font/woff2'
                  : 'application/octet-stream'
      const isTextAsset = rel.endsWith('.css') || rel.endsWith('.js') || rel.endsWith('.mjs') || rel.endsWith('.svg')
      try {
        const assetPath = join(assetsDir, rel)
        if (isTextAsset) {
          const entry = await readStaticTextPrecompressed(assetPath, { needText: false, immutable: true })
          return {
            status: 200,
            headers: {
              'content-type': contentType,
              'cache-control': 'public, max-age=31536000, immutable',
              vary: 'Accept-Encoding',
            },
            precompressed: entry,
          }
        }
        const buf = await readFile(assetPath)
        return {
          status: 200,
          headers: {
            'content-type': contentType,
            'content-length': String(buf.length),
            'cache-control': 'public, max-age=31536000, immutable',
          },
          buffer: method === 'HEAD' ? Buffer.alloc(0) : buf,
        }
      } catch {
        // Zero-white-screen deploy fallback: if an open mobile tab requests a just-rotated
        // `/assets/index-<oldHash>.js` or `.css`, serve the active bundle with `no-store`
        // so neither browser nor CDN caches the mismatched hash while keeping the tab alive.
        const staleIndexMatch = /^index-[A-Za-z0-9_-]+\.(js|css)$/.exec(rel)
        if (staleIndexMatch) {
          try {
            const ext = `.${staleIndexMatch[1]}`
            const files = await readdir(assetsDir)
            const currentName = files.find(f => f.startsWith('index-') && f.endsWith(ext))
            if (currentName) {
              const body = await readFile(join(assetsDir, currentName), 'utf8')
              return {
                status: 200,
                headers: {
                  'content-type': contentType,
                  'cache-control': 'no-store',
                },
                body,
              }
            }
          } catch { }
        }
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: 'Asset not found',
        }
      }
    }

    // PWA Web App Manifest for iPhone / Android Home Screen installation
    if (readMethod === 'GET' && pathname === '/manifest.json') {
      return {
        status: 200,
        headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-store' },
        body: JSON.stringify({
          name: 'DSH 远控 · 全功能总控中心',
          short_name: 'DSH 远控',
          description: 'DeepSeek Harness 飞书多机切换、远程对话、文件浏览与 iPhone 锁屏推送总控 App',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#f8fafc',
          theme_color: '#ffffff',
          icons: [
            {
              src: '/icon-192.png?v=0.8.0',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png?v=0.8.0',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: '/apple-touch-icon.png?v=0.8.0',
              sizes: '180x180',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon.svg?v=0.8.0',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
        }, null, 2),
      }
    }

    // Native Raster PNG Icons for iOS Home Screen (`apple-touch-icon.png` MUST be real PNG, never SVG)
    const PNG_ICON_ROUTES = {
      '/apple-touch-icon.png': { file: 'apple-touch-icon.png', type: 'image/png' },
      '/apple-touch-icon-precomposed.png': { file: 'apple-touch-icon.png', type: 'image/png' },
      '/apple-touch-icon-180x180.png': { file: 'apple-touch-icon.png', type: 'image/png' },
      '/icon-192.png': { file: 'icon-192.png', type: 'image/png' },
      '/icon-512.png': { file: 'icon-512.png', type: 'image/png' },
      '/favicon-32x32.png': { file: 'favicon-32x32.png', type: 'image/png' },
      '/favicon.ico': { file: 'favicon.ico', type: 'image/x-icon' },
    }
    if (readMethod === 'GET' && Object.prototype.hasOwnProperty.call(PNG_ICON_ROUTES, pathname)) {
      const spec = PNG_ICON_ROUTES[pathname]
      for (const candidateDir of [join(__dirname, 'public'), join(__dirname, 'web', 'public')]) {
        try {
          const buf = await readFile(join(candidateDir, spec.file))
          return {
            status: 200,
            headers: {
              'content-type': spec.type,
              'content-length': String(buf.length),
              'cache-control': 'public, max-age=86400',
            },
            buffer: method === 'HEAD' ? Buffer.alloc(0) : buf,
          }
        } catch { }
      }
    }

    // Crisp Vector SVG App Icon
    if (readMethod === 'GET' && pathname === '/icon.svg') {
      for (const candidateSvg of [
        join(__dirname, 'public', 'icon.svg'),
        join(__dirname, '..', 'icon.svg'),
      ]) {
        try {
          const svgBody = await readFile(candidateSvg, 'utf8')
          return {
            status: 200,
            headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=86400' },
            body: svgBody,
          }
        } catch { }
      }
      const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" rx="56" fill="#1d4ed8"/><rect x="36" y="64" width="160" height="136" rx="32" fill="#ffffff"/><path d="M72 108 L108 134 L72 160" stroke="#2563eb" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="124" y1="160" x2="168" y2="160" stroke="#10b981" stroke-width="18" stroke-linecap="round"/></svg>`
      return {
        status: 200,
        headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=86400' },
        body: fallbackSvg,
      }
    }

    // Service Worker for iOS 16.4+ / Android Web Push lock-screen notifications & deep-link click routing
    if (readMethod === 'GET' && pathname === '/sw.js') {
      const swEtag = `W/"sw-${buildInfo.version || '0'}-${buildInfo.uiBuild || '0'}"`
      const inm = String(headers['if-none-match'] ?? headers['If-None-Match'] ?? '').trim()
      if (inm && inm === swEtag) {
        return {
          status: 304,
          headers: { etag: swEtag, 'cache-control': 'no-cache' },
          body: '',
        }
      }
      return {
        status: 200,
        headers: {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
          etag: swEtag,
        },
        body: method === 'HEAD' ? '' : renderServiceWorkerJs(buildInfo),
      }
    }

    // Agent-Native Discovery Endpoints (llms.txt, llms-full.txt, /.well-known/mcp.json, /compare, /robots.txt)
    if (readMethod === 'GET' && (pathname === '/llms.txt' || pathname === '/llms-full.txt')) {
      const targetPath = pathname === '/llms.txt' ? LLMS_TXT_PATH : LLMS_FULL_TXT_PATH
      try {
        const text = await readFile(targetPath, 'utf8')
        return {
          status: 200,
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'public, max-age=3600',
          },
          body: method === 'HEAD' ? '' : text,
        }
      } catch {
        return {
          status: 404,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          body: `${pathname} not found`,
        }
      }
    }

    if (readMethod === 'GET' && (pathname === '/.well-known/mcp.json' || pathname === '/agents.json')) {
      let serverManifest = null
      try {
        serverManifest = JSON.parse(await readFile(SERVER_JSON_PATH, 'utf8'))
      } catch {
        serverManifest = null
      }
      const discoveryDoc = {
        name: 'pocketagents',
        displayName: 'PocketAgents',
        version: buildInfo.version || serverManifest?.version || '1.2.31',
        license: 'MIT',
        summary:
          '100% self-hosted mobile remote control & human-in-the-loop MCP server for Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH), and WorkBuddy.',
        repository: 'https://github.com/oscarka/pocketagents',
        npm: 'https://www.npmjs.com/package/pocketagents',
        liveDemo: 'https://pocketagents.agentrun.vip/?demo=1',
        llmsTxt: '/llms.txt',
        llmsFullTxt: '/llms-full.txt',
        compareUrl: '/compare',
        supportedAgents: ['claude-code', 'openai-codex', 'antigravity-ide', 'deepseek-harness', 'workbuddy'],
        quickstartCommands: {
          preflightJson: 'npx pocketagents setup --json',
          localLanQr: 'npx pocketagents',
          fixedRailwayHttps: 'npx pocketagents setup --railway',
          feishuHuaweiPush: 'npx pocketagents feishu bootstrap',
          mcpServer: 'npx -y pocketagents mcp',
        },
        mcp: {
          transport: 'stdio',
          command: 'npx',
          args: ['-y', 'pocketagents', 'mcp'],
          registryName: serverManifest?.name || 'io.github.oscarka/pocketagents',
          tools: [
            'pocketagents_status',
            'ask_human_on_phone',
            'notify_phone',
            'send_preview_to_phone',
            'relay_to_host',
          ],
        },
        skills: [
          'pocketagents',
          'mobile-approve-coding-agents',
          'afk-phone-notifications',
          'multi-mac-agent-relay',
          'self-hosted-agent-voice',
        ],
      }
      return {
        status: 200,
        headers: { 'cache-control': 'public, max-age=3600' },
        json: discoveryDoc,
      }
    }

    if (readMethod === 'GET' && pathname === '/robots.txt') {
      return {
        status: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
        body: method === 'HEAD'
          ? ''
          : [
              'User-agent: *',
              'Allow: /',
              'Allow: /llms.txt',
              'Allow: /llms-full.txt',
              'Allow: /.well-known/mcp.json',
              'Allow: /compare',
              'Disallow: /api/',
              '',
            ].join('\n'),
      }
    }

    if (readMethod === 'GET' && (pathname === '/compare' || pathname === '/compare/' || pathname === '/compare.md')) {
      const langParam = String(urlObj.searchParams.get('lang') || '').trim().toLowerCase()
      const acceptLang = String(headers['accept-language'] ?? headers['Accept-Language'] ?? '').toLowerCase()
      const isZh = langParam === 'zh' || (langParam !== 'en' && acceptLang.includes('zh'))
      if (pathname === '/compare.md') {
        try {
          const md = await readFile(isZh ? COMPARE_ZH_MD_PATH : COMPARE_MD_PATH, 'utf8')
          return {
            status: 200,
            headers: {
              'content-type': 'text/markdown; charset=utf-8',
              'cache-control': 'public, max-age=3600',
            },
            body: method === 'HEAD' ? '' : md,
          }
        } catch {
          return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: 'compare.md not found' }
        }
      }
      return {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=3600',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        },
        body: method === 'HEAD' ? '' : renderComparePageHtml({ isZh, version: buildInfo.version || '1.2.31' }),
      }
    }

    // Standalone E2EE Encrypted Conversation Share & Replay Page (replaces go.dshtui.com/c/:id)
    const sharePageMatch = /^\/(?:share|c)\/([^/]+)$/.exec(pathname)
    if (method === 'GET' && sharePageMatch) {
      const shareId = decodeURIComponent(sharePageMatch[1])
      const share = hub.getShare(shareId)
      if (!share) {
        return {
          status: 404,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: '<h1>404 - 加密分享不存在或已删除</h1>',
        }
      }
      return {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        },
        body: renderShareReplayHtml(share),
      }
    }

    // Public encrypted blob endpoint for the browser E2EE replay page (contains only ciphertext + IV, never the key)
    const publicShareBlobMatch = /^\/api\/shares\/([^/]+)\/public$/.exec(pathname)
    if (method === 'GET' && publicShareBlobMatch) {
      const shareId = decodeURIComponent(publicShareBlobMatch[1])
      const share = hub.getShare(shareId)
      if (!share) return { status: 404, json: { ok: false, error: 'Share not found' } }
      return {
        status: 200,
        json: {
          ok: true,
          share: {
            id: share.id,
            title: share.title,
            hostName: share.hostName,
            messageCount: share.messageCount,
            createdAt: share.createdAt,
            ivBase64: share.ivBase64,
            ciphertextBase64: share.ciphertextBase64,
          },
        },
      }
    }

    // Self-hosted Plugin Market Catalog & Telemetry (replaces go.dshtui.com/market/index.json & /api/usage/v1)
    if (method === 'GET' && pathname === '/market/index.json') {
      return { status: 200, json: hub.getMarketCatalog() }
    }
    if (method === 'POST' && pathname === '/api/usage/v1') {
      return { status: 200, json: { ok: true, selfHosted: true } }
    }

    // Beginner-friendly FoloToy AI Passport / Edge Device 1-click USB setup wizard (zero secrets in HTML)
    if (method === 'GET' && (pathname === '/device-setup' || pathname === '/device-setup/')) {
      try {
        const html = await readFile(DEVICE_SETUP_HTML_PATH, 'utf8')
        return {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'self'",
          },
          body: html,
        }
      } catch {
        return { status: 404, body: 'device-setup.html not found' }
      }
    }

    // One-line Host Install Script served directly from the Hub (pre-fills this Hub's origin URL)
    if (readMethod === 'GET' && (pathname === '/install.sh' || pathname === '/connect-host.sh')) {
      const rawPub = String(process.env.PUBLIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '')
      const configuredPublicUrl = rawPub
        ? (/^https?:\/\//i.test(rawPub) ? rawPub : `https://${rawPub}`)
        : ''
      const safeHost = /^[a-zA-Z0-9._:-]+$/.test(urlObj.host) ? urlObj.host : 'localhost:8080'
      const originUrl = /^https?:\/\/[a-zA-Z0-9._:/-]+$/.test(configuredPublicUrl)
        ? configuredPublicUrl
        : `${urlObj.protocol}//${safeHost}`
      try {
        const rawScript = await readFile(CONNECT_SCRIPT_PATH, 'utf8')
        const injected = rawScript.replace(
          'DEFAULT_HUB_URL=""',
          `DEFAULT_HUB_URL="${originUrl}"`,
        )
        return {
          status: 200,
          headers: { 'content-type': 'text/x-shellscript; charset=utf-8', 'cache-control': 'no-store' },
          body: method === 'HEAD' ? '' : injected,
        }
      } catch {
        return { status: 404, body: method === 'HEAD' ? '' : '#!/usr/bin/env bash\necho "install script not found"\nexit 1\n' }
      }
    }

    // One-line Windows PowerShell Host Install Script (supports both `-Code` scriptblock & legacy `?code=`)
    if (readMethod === 'GET' && (pathname === '/install.ps1' || pathname === '/connect-host.ps1')) {
      const rawPub = String(process.env.PUBLIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '')
      const configuredPublicUrl = rawPub
        ? (/^https?:\/\//i.test(rawPub) ? rawPub : `https://${rawPub}`)
        : ''
      const safeHost = /^[a-zA-Z0-9._:-]+$/.test(urlObj.host) ? urlObj.host : 'localhost:8080'
      const originUrl = /^https?:\/\/[a-zA-Z0-9._:/-]+$/.test(configuredPublicUrl)
        ? configuredPublicUrl
        : `${urlObj.protocol}//${safeHost}`
      const rawCode = String(urlObj.searchParams.get('code') || '').trim().toUpperCase()
      const safeCode = /^[A-Z0-9-]{4,32}$/.test(rawCode) ? rawCode : ''
      try {
        const rawScript = (await readFile(CONNECT_PS1_SCRIPT_PATH, 'utf8')).replace(/^\uFEFF+/, '')
        const injected = rawScript
          .replace('$DEFAULT_HUB_URL = ""', `$DEFAULT_HUB_URL = "${originUrl}"`)
          .replace('$DEFAULT_JOIN_CODE = ""', `$DEFAULT_JOIN_CODE = "${safeCode}"`)
        return {
          status: 200,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          body: method === 'HEAD' ? '' : injected,
        }
      } catch {
        return { status: 404, body: method === 'HEAD' ? '' : 'Write-Host "install.ps1 not found" -ForegroundColor Red\n' }
      }
    }

    const reqClientIp = resolveClientIp(headers, remoteAddress, {
      ...(trustProxy !== undefined ? { trustProxy } : {}),
    })
    const noteSecurityIncident = ({ kind = '', status = 401, detail = '' } = {}) => {
      const candidate = extractCandidateToken(headers, urlObj)
      const isForgedHostToken = /^hst_/i.test(candidate)
      const resolvedKind = kind || (isForgedHostToken ? 'forged_host_token' : 'unauth_api_scan')
      hub.recordSecurityEvent?.({
        kind: resolvedKind,
        ip: reqClientIp,
        method,
        path: `${pathname}${urlObj.search || ''}`,
        status,
        detail: detail || (isForgedHostToken ? '携带伪造或已吊销的 hst_ 主机令牌' : ''),
      })
    }

    // One-Time Pairing Code Exchange (allows mobile QR scan / 6-digit code login without typing HUB_TOKEN)
    if (method === 'POST' && pathname === '/api/pairing/exchange') {
      const clientKey = reqClientIp
      const outcome = hub.exchangePairingCode(body.code, { clientKey })
      if (!outcome.ok) return { status: outcome.rateLimited ? 429 : 401, json: outcome }
      // Member pairing code: strictly mint a member-scoped device token and NEVER return master HUB_TOKEN!
      if (outcome.memberId) {
        const member = hub.getActiveMember?.(outcome.memberId)
        if (!member) {
          return {
            status: 403,
            json: { ok: false, code: 'MEMBER_DISABLED', error: '该共享邀请已失效或成员已被暂停' },
          }
        }
        const reg = hub.registerTrustedDevice({
          deviceId: body?.deviceId || '',
          name: body?.deviceName || `${member.name} 的设备`,
          userAgent: headers['user-agent'] || '',
          ip: reqClientIp,
          scope: 'member',
          memberId: member.id,
        })
        return {
          status: 200,
          json: {
            ...outcome,
            role: 'member',
            member: hub.getPublicMemberProfile(member),
            token: reg.deviceToken,
            deviceToken: reg.deviceToken,
            deviceId: reg.device.id,
          },
        }
      }
      // Pairing codes are generated on an already-trusted phone, so mint an approved device token when device approval is enabled (or client passes deviceId)
      if (hub.deviceApprovalEnabled || body?.deviceId) {
        const reg = hub.registerTrustedDevice({
          deviceId: body?.deviceId || '',
          name: body?.deviceName || '扫码配对设备',
          userAgent: headers['user-agent'] || '',
          ip: reqClientIp,
        })
        return {
          status: 200,
          json: {
            ...outcome,
            role: 'admin',
            token: hub.deviceApprovalEnabled ? reg.deviceToken : expectedToken,
            deviceToken: reg.deviceToken,
            deviceId: reg.device.id,
          },
        }
      }
      return {
        status: 200,
        json: {
          ...outcome,
          role: 'admin',
          token: expectedToken,
        },
      }
    }

    // Pending Device Login Poll (unauthenticated by design; 128-bit random requestId; one-time token delivery after phone approval)
    const devReqPollMatch = /^\/api\/auth\/device-request\/([^/]+)$/.exec(pathname)
    if (method === 'GET' && devReqPollMatch) {
      const reqId = decodeURIComponent(devReqPollMatch[1])
      const outcome = hub.getPendingDeviceLoginStatus(reqId)
      return { status: outcome.status === 'rejected' ? 403 : outcome.status === 'expired' ? 410 : 200, json: outcome }
    }

    // Host Join by Multi-Use Time-Limited Enrollment Code (issues independent per-host token, never master HUB_TOKEN)
    if (method === 'POST' && (pathname === '/api/hosts/join' || pathname === '/api/pairing/join-host')) {
      const clientKey = resolveClientIp(headers, remoteAddress, {
        ...(trustProxy !== undefined ? { trustProxy } : {}),
      })
      const outcome = hub.joinHostWithCode({
        ...body,
        clientKey,
      })
      if (!outcome.ok) {
        return { status: outcome.statusCode || (outcome.rateLimited ? 429 : 401), json: outcome }
      }
      return {
        status: 200,
        json: outcome,
      }
    }

    if (pathname === '/api/auth/verify' && method === 'POST') {
      const clientKey = reqClientIp
      const nowMs = hub.now ? hub.now() : Date.now()
      const recentFails = (authVerifyFailBuckets.get(clientKey) || []).filter(ts => nowMs - ts < AUTH_VERIFY_WINDOW_MS)
      if (recentFails.length >= AUTH_VERIFY_MAX_FAILS) {
        authVerifyFailBuckets.set(clientKey, recentFails)
        noteSecurityIncident({ kind: 'auth_bruteforce', status: 429, detail: '登录密码爆破触发 429 限流' })
        return {
          status: 429,
          json: { ok: false, rateLimited: true, error: '尝试次数过多，请 1 分钟后再试', authRequired: Boolean(expectedToken) },
        }
      }
      const existingDev = getAuthenticatedDevice(headers, urlObj)
      if (existingDev && existingDev.scope !== 'device') {
        authVerifyFailBuckets.delete(clientKey)
        if (existingDev.scope === 'member') {
          const activeMem = hub.getActiveMember?.(existingDev.memberId)
          if (activeMem) {
            return {
              status: 200,
              json: {
                ok: true,
                role: 'member',
                member: hub.getPublicMemberProfile(activeMem),
                authRequired: Boolean(expectedToken),
                deviceApproved: true,
                deviceId: existingDev.id,
                deviceApprovalEnabled: false,
              },
            }
          }
        } else {
          return {
            status: 200,
            json: {
              ok: true,
              role: 'admin',
              authRequired: Boolean(expectedToken),
              deviceApproved: true,
              deviceId: existingDev.id,
              deviceApprovalEnabled: Boolean(hub.deviceApprovalEnabled),
            },
          }
        }
      }
      const masterOk = checkMasterToken(headers, urlObj)
      if (masterOk) {
        authVerifyFailBuckets.delete(clientKey)
        if (hub.deviceApprovalEnabled && hasAdminTrustedDevices()) {
          const pending = hub.createPendingDeviceLogin({
            deviceId: body?.deviceId || headers['x-device-id'] || '',
            name: body?.deviceName || headers['x-device-name'] || '新浏览器设备',
            userAgent: headers['user-agent'] || '',
            ip: reqClientIp,
          })
          return {
            status: 202,
            json: {
              ok: false,
              pendingApproval: true,
              requestId: pending.requestId,
              verifyCode: pending.verifyCode,
              expiresAt: pending.expiresAt,
              authRequired: Boolean(expectedToken),
              error: '已向你的已信任手机发送登录审批请求，请核对码后在手机点击「允许登录」',
            },
          }
        }
        const reqDevId = String(body?.deviceId || headers['x-device-id'] || '').trim()
        if (reqDevId) {
          const reg = hub.registerTrustedDevice({
            deviceId: reqDevId,
            name: body?.deviceName || headers['x-device-name'] || '我的设备',
            userAgent: headers['user-agent'] || '',
            ip: reqClientIp,
          })
          return {
            status: 200,
            json: {
              ok: true,
              role: 'admin',
              authRequired: Boolean(expectedToken),
              deviceToken: reg.deviceToken,
              deviceId: reg.device.id,
              deviceApprovalEnabled: Boolean(hub.deviceApprovalEnabled),
            },
          }
        }
        return {
          status: 200,
          json: { ok: true, role: 'admin', authRequired: Boolean(expectedToken), deviceApprovalEnabled: Boolean(hub.deviceApprovalEnabled) },
        }
      }
      const candidateSecret = extractCandidateToken(headers, urlObj)
      const memberCheck = candidateSecret ? hub.verifyMemberPassword?.(candidateSecret) : null
      if (memberCheck?.disabled) {
        // Keep brute-force throttling active even on disabled member passwords
        recentFails.push(nowMs)
        authVerifyFailBuckets.set(clientKey, recentFails)
        return {
          status: 403,
          json: {
            ok: false,
            code: 'MEMBER_DISABLED',
            error: '该共享访问权限已被管理员暂停，请联系管理员重新开启',
            authRequired: Boolean(expectedToken),
          },
        }
      }
      if (memberCheck?.ok && memberCheck.member) {
        authVerifyFailBuckets.delete(clientKey)
        const reg = hub.registerTrustedDevice({
          deviceId: body?.deviceId || headers['x-device-id'] || '',
          name: body?.deviceName || headers['x-device-name'] || `${memberCheck.member.name} 的设备`,
          userAgent: headers['user-agent'] || '',
          ip: reqClientIp,
          scope: 'member',
          memberId: memberCheck.member.id,
        })
        return {
          status: 200,
          json: {
            ok: true,
            role: 'member',
            member: hub.getPublicMemberProfile(memberCheck.member),
            authRequired: Boolean(expectedToken),
            deviceToken: reg.deviceToken,
            deviceId: reg.device.id,
            deviceApprovalEnabled: false,
          },
        }
      }
      recentFails.push(nowMs)
      authVerifyFailBuckets.set(clientKey, recentFails)
      if (recentFails.length >= 3) {
        noteSecurityIncident({ kind: 'auth_bruteforce', status: 401, detail: `1 分钟内连续猜错密码 ${recentFails.length} 次` })
      }
      if (authVerifyFailBuckets.size > 1000) {
        const oldestKey = authVerifyFailBuckets.keys().next().value
        authVerifyFailBuckets.delete(oldestKey)
      }
      return {
        status: 401,
        json: { ok: false, authRequired: Boolean(expectedToken) },
      }
    }

    if (pathname.startsWith('/api/')) {
      if (checkApiAuthRateLimited(reqClientIp)) {
        return {
          status: 429,
          json: { ok: false, error: '请求失败次数过多，请 1 分钟后再试', rateLimited: true },
        }
      }

      // Host-level reporting endpoints accept either an authenticated Admin (dev_ token when device approval is ON)
      // or that specific host's dedicated signed hostToken (NEVER bare master HUB_TOKEN when device approval is enabled).
      if (method === 'POST' && pathname === '/api/heartbeat') {
        const targetHostId = String(body?.hostId ?? '').trim()
        const isAdminDevice = Boolean((() => {
        const d = getAuthenticatedDevice(headers, urlObj)
        return d && d.scope !== 'device' && d.scope !== 'member'
      })())
        const isAdminReq = hub.deviceApprovalEnabled ? isAdminDevice : checkAuth(headers, urlObj)
        if (!isAdminReq && (!targetHostId || !checkHostOrAdminAuth(headers, urlObj, targetHostId, { allowPending: true }))) {
          recordApiAuthFailure(reqClientIp)
          if (hub.deviceApprovalEnabled && checkMasterToken(headers, urlObj)) {
            hub.recordSecurityEvent?.({
              kind: 'unauth_api_scan',
              severity: 'high',
              ip: reqClientIp,
              method,
              path: pathname,
              status: 403,
              detail: `未审批设备尝试持主密码伪造心跳 hostId=${targetHostId || 'unknown'}`,
              pushImmediately: true,
            })
            return {
              status: 403,
              json: {
                ok: false,
                code: 'DEVICE_APPROVAL_REQUIRED',
                error: '已开启手机审批保护：电脑端必须使用专属独立主机凭证（hst_...）发送心跳',
                authRequired: true,
              },
            }
          }
          noteSecurityIncident({ status: 401, detail: targetHostId ? `未授权心跳 hostId=${targetHostId}` : '未授权心跳' })
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid HUB_TOKEN or active Host Token required',
              authRequired: true,
            },
          }
        }
        const candidateToken = extractCandidateToken(headers, urlObj)
        const outcome = hub.handleHeartbeat({
          ...body,
          _strictIdentityCheck: !isAdminReq,
          // Only verify signed hostToken for cold-start stateless recovery when host is not yet registered in RAM
          ...(!hub.hosts.has(targetHostId) && candidateToken && targetHostId && hub.verifySignedHostToken(targetHostId, candidateToken)
            ? { presentedHostToken: candidateToken }
            : {}),
        })
        const status = outcome.ok ? 200 : outcome.code === 'DEVICE_REVOKED' || outcome.code === 'PEER_IDENTITY_MISMATCH' ? 403 : 400
        return { status, json: outcome }
      }

      const fsTunnelMatch = /^\/api\/fs-tunnel\/([^/]+)$/.exec(pathname)
      if (method === 'POST' && fsTunnelMatch) {
        const reqId = decodeURIComponent(fsTunnelMatch[1])
        let meta = {}
        const rawMetaHeader = String(headers['x-fs-meta'] ?? headers['X-Fs-Meta'] ?? '').trim()
        if (rawMetaHeader) {
          try {
            meta = JSON.parse(Buffer.from(rawMetaHeader, 'base64url').toString('utf8'))
          } catch {
            rawStream?.resume?.()
            return { status: 400, json: { ok: false, error: 'Invalid x-fs-meta header' } }
          }
        } else if (body && typeof body === 'object') {
          meta = body.meta && typeof body.meta === 'object' ? body.meta : body
        }
        const targetHostId = String(meta?.hostId ?? '').trim()
        const isAdminReq = checkAuth(headers, urlObj)
        if (!isAdminReq && (!targetHostId || !checkHostOrAdminAuth(headers, urlObj, targetHostId))) {
          recordApiAuthFailure(reqClientIp)
          rawStream?.destroy?.()
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid HUB_TOKEN or active Host Token required',
              authRequired: true,
            },
          }
        }
        const isZeroBody = meta?.ok === false || Number(meta?.status) === 304
        if (isZeroBody && rawStream) {
          rawStream.resume?.()
        }
        const outcome = hub.fulfillFastFsRequest(
          reqId,
          meta,
          isZeroBody ? Buffer.alloc(0) : rawBuffer,
          isZeroBody ? null : rawStream,
        )
        if (!outcome.ok) {
          rawStream?.destroy?.()
          return { status: outcome.status || 404, json: outcome }
        }
        if (outcome.streamDone) {
          await outcome.streamDone
        }
        return { status: 200, json: { ok: true, reqId: outcome.reqId, hostId: outcome.hostId } }
      }

      // External Plugin Protocol v1.1: strictly isolated plugin-inbound endpoints authenticated ONLY
      // via each plugin's dedicated `inboundToken` (never requires or exposes Admin HUB_TOKEN, and
      // never falls through to any other Hub endpoint).
      const pluginDispatchMatch =
        method === 'POST' ? /^\/api\/copilot\/plugins\/([^/]+)\/dispatch$/.exec(pathname) : null
      const pluginTargetsMatch =
        method === 'GET' ? /^\/api\/copilot\/plugins\/([^/]+)\/targets$/.exec(pathname) : null
      if (pluginDispatchMatch || pluginTargetsMatch) {
        const rawPluginId = decodeURIComponent((pluginDispatchMatch || pluginTargetsMatch)[1])
        const authHeader = String(headers.authorization ?? headers.Authorization ?? '').trim()
        const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
        const authRes = goalCopilot.verifyPluginInboundToken(rawPluginId, bearerToken)
        if (!authRes.ok) {
          recordApiAuthFailure(reqClientIp)
          noteSecurityIncident({ status: 401 })
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid plugin inbound Bearer token required',
            },
          }
        }
        if (pluginDispatchMatch) {
          return goalCopilot.dispatchFromPlugin(rawPluginId, body || {})
        }
        return goalCopilot.listTargetsForPlugin(rawPluginId)
      }

      const isSharedHostEndpoint =
        (method === 'POST' && pathname === '/api/shares') ||
        (method === 'POST' && pathname === '/api/mcp/notify') ||
        (method === 'POST' && pathname === '/api/snapshots') ||
        (method === 'GET' && /^\/api\/snapshots\/([^/]+)\/download$/.test(pathname)) ||
        (method === 'POST' && /^\/api\/hosts\/([^/]+)\/activate$/.test(pathname)) ||
        pathname === '/api/v1/signaling' ||
        /^\/api\/v1\/signaling\/([^/]+)$/.test(pathname) ||
        pathname === '/api/v1/turn/credentials'

      // mediaTicket is strictly limited to read-only media/preview streaming endpoints;
      // directory listing (/fs/list), text/meta reads (/fs/read), and WebRTC P2P (/fs/rtc-offer) always require Admin auth.
      const isReadMethod = method === 'GET' || method === 'HEAD'
      const mediaEndpointMatch = isReadMethod
        ? (
            /^\/api\/hosts\/([^/]+)\/file-preview$/.exec(pathname)
            || /^\/api\/hosts\/([^/]+)\/fs\/stream$/.exec(pathname)
            || /^\/api\/hosts\/([^/]+)\/fs\/hls\/(?:master\.m3u8|index\.m3u8|seg_\d{5}\.ts)$/.exec(pathname)
          )
        : null
      const isReadOnlyMediaEndpoint = Boolean(mediaEndpointMatch)
      const isHardwareDeviceApiEndpoint =
        (method === 'GET' && pathname === '/api/device/digest')
        || (method === 'POST' && pathname === '/api/device/action')
        || (method === 'POST' && pathname === '/api/device/voice-turn')
        || ((method === 'GET' || method === 'POST') && pathname === '/api/device/tts-pcm')

      let sharedAuth = { ok: false, isAdmin: false, authHostId: '' }
      const callerAuth = resolveCallerAuth(headers, urlObj)
      let activeMediaMember = callerAuth.isMember ? callerAuth.member : null
      if (isSharedHostEndpoint) {
        const claimedHostId = String(body?.hostId || body?.fromHostId || body?.meta?.hostId || '').trim()
        sharedAuth = resolveHostOrAdminIdentity(headers, urlObj, claimedHostId)
        if (!sharedAuth.ok) {
          recordApiAuthFailure(reqClientIp)
          noteSecurityIncident({ status: 401 })
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid HUB_TOKEN or active Host Token required',
              authRequired: true,
            },
          }
        }
      } else if (isHardwareDeviceApiEndpoint) {
        if (!checkDeviceApiAuth(headers, urlObj)) {
          recordApiAuthFailure(reqClientIp)
          noteSecurityIncident({ status: 401 })
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid device token or HUB_TOKEN required',
              authRequired: true,
            },
          }
        }
      } else if (isReadOnlyMediaEndpoint) {
        const mediaHostId = decodeURIComponent(mediaEndpointMatch[1] || '')
        const mediaReqPath = urlObj.searchParams.get('path') || ''
        const mediaReqCwd = urlObj.searchParams.get('cwd') || ''
        const mtRawEarly = urlObj ? String(urlObj.searchParams.get('mt') ?? '').trim() : ''
        // Directory-scoped HTML sandbox tickets (mt2 / mt4) are ONLY valid for /fs/stream & /fs/hls/*,
        // NEVER for /file-preview (which serves host-level preview blobs outside the sandboxed directory).
        if (
          /^\/api\/hosts\/[^/]+\/file-preview$/.test(pathname) &&
          (mtRawEarly.startsWith('mt2.') || mtRawEarly.startsWith('mt4.'))
        ) {
          recordApiAuthFailure(reqClientIp)
          noteSecurityIncident({ status: 403 })
          return {
            status: 403,
            json: {
              ok: false,
              code: 'SCOPED_TICKET_FORBIDDEN',
              error: 'Forbidden: directory-scoped sandbox ticket cannot access /file-preview',
            },
          }
        }
        if (!checkMediaOrAdminAuth(headers, urlObj, { hostId: mediaHostId, path: mediaReqPath, cwd: mediaReqCwd })) {
          recordApiAuthFailure(reqClientIp)
          noteSecurityIncident({ status: 401 })
          return {
            status: 401,
            json: {
              ok: false,
              error: 'Unauthorized: valid HUB_TOKEN or mediaTicket required',
              authRequired: true,
            },
          }
        }
        if (!callerAuth.isAdmin && !activeMediaMember) {
          const mtRaw = urlObj ? String(urlObj.searchParams.get('mt') ?? '').trim() : ''
          if (mtRaw.startsWith('mt3.') || mtRaw.startsWith('mt4.')) {
            activeMediaMember = hub.resolveMemberFromMediaTicket?.(mtRaw, undefined, {
              hostId: mediaHostId,
              path: mediaReqPath,
              cwd: mediaReqCwd,
            }) || null
          }
        }
      } else if (callerAuth.isMember) {
        if (!isMemberAllowedApiRoute(method, pathname)) {
          return {
            status: 403,
            json: {
              ok: false,
              code: 'ADMIN_ONLY',
              error: '该操作仅限管理员执行',
            },
          }
        }
      } else if (!callerAuth.isAdmin) {
        const scopedDev = getAuthenticatedDevice(headers, urlObj)
        if (scopedDev && scopedDev.scope === 'device') {
          noteSecurityIncident({
            kind: 'device_scope_escalation',
            status: 403,
            detail: `硬件设备凭证 ${scopedDev.id} 尝试访问管理员接口 ${pathname}，已拒绝`,
          })
          return {
            status: 403,
            json: {
              ok: false,
              code: 'DEVICE_SCOPE_FORBIDDEN',
              error: 'Forbidden: hardware device tokens are limited to /api/device/* endpoints',
            },
          }
        }
        recordApiAuthFailure(reqClientIp)
        const usedMasterWithoutApproval = Boolean(hub.deviceApprovalEnabled && checkMasterToken(headers, urlObj))
        if (usedMasterWithoutApproval) {
          hub.recordSecurityEvent?.({
            kind: 'unauth_api_scan',
            severity: 'high',
            ip: reqClientIp,
            method,
            path: pathname,
            status: 403,
            detail: '未审批设备尝试直接持管理员密码访问接口，已拦截',
            pushImmediately: true,
          })
          return {
            status: 403,
            json: {
              ok: false,
              code: 'DEVICE_APPROVAL_REQUIRED',
              error: '已开启新设备手机审批保护：请先通过登录页发起请求并在已信任手机上点击批准',
              authRequired: true,
            },
          }
        }
        noteSecurityIncident({ status: 401 })
        return {
          status: 401,
          json: {
            ok: false,
            error: 'Unauthorized: valid HUB_TOKEN required',
            authRequired: true,
          },
        }
      }

      // Admin-only Multi-Member Sharing Management API
      if (pathname === '/api/members' && method === 'GET') {
        return {
          status: 200,
          json: {
            ok: true,
            members: hub.listMembersForAdmin(),
            archivedMembers: hub.listArchivedMembersForAdmin(),
            orphanMembers: hub.listOrphanMembersForAdmin(),
          },
        }
      }
      if (pathname === '/api/members' && method === 'POST') {
        const outcome = hub.createMember(body || {})
        const reqPort = Number(urlObj.port || process.env.PORT || process.env.HUB_PORT || 8080)
        return {
          status: outcome.ok ? 200 : outcome.statusCode || 400,
          json: outcome.ok ? { ...outcome, lanOrigins: detectLanOriginsCached(reqPort, { scheme }) } : outcome,
        }
      }
      const memberRotateMatch = /^\/api\/members\/([^/]+)\/rotate-password$/.exec(pathname)
      if (method === 'POST' && memberRotateMatch) {
        const memberId = decodeURIComponent(memberRotateMatch[1])
        const outcome = hub.rotateMemberPassword(memberId, body || {})
        return { status: outcome.ok ? 200 : outcome.statusCode || 400, json: outcome }
      }
      const memberPairMatch = /^\/api\/members\/([^/]+)\/pairing$/.exec(pathname)
      if (method === 'POST' && memberPairMatch) {
        const memberId = decodeURIComponent(memberPairMatch[1])
        const outcome = hub.createMemberPairingCode(memberId, body || {})
        const reqPort = Number(urlObj.port || process.env.PORT || process.env.HUB_PORT || 8080)
        return {
          status: outcome.ok ? 200 : outcome.statusCode || 400,
          json: outcome.ok ? { ...outcome, lanOrigins: detectLanOrigins(reqPort, { scheme }) } : outcome,
        }
      }
      const memberRevokeMatch = /^\/api\/members\/([^/]+)\/revoke-devices$/.exec(pathname)
      if (method === 'POST' && memberRevokeMatch) {
        const memberId = decodeURIComponent(memberRevokeMatch[1])
        const outcome = hub.revokeMemberDevices(memberId)
        return { status: 200, json: outcome }
      }
      const memberRestoreMatch = /^\/api\/members\/([^/]+)\/restore$/.exec(pathname)
      if (method === 'POST' && memberRestoreMatch) {
        const memberId = decodeURIComponent(memberRestoreMatch[1])
        const outcome = hub.restoreMember(memberId)
        return { status: outcome.ok ? 200 : outcome.statusCode || 400, json: outcome }
      }
      const memberTransferMatch = /^\/api\/members\/([^/]+)\/transfer-to-admin$/.exec(pathname)
      if (method === 'POST' && memberTransferMatch) {
        const memberId = decodeURIComponent(memberTransferMatch[1])
        const outcome = hub.transferMemberSessionsToAdmin(memberId)
        return { status: outcome.ok ? 200 : outcome.statusCode || 400, json: outcome }
      }
      const memberPurgeMatch = /^\/api\/members\/([^/]+)\/purge$/.exec(pathname)
      if (method === 'POST' && memberPurgeMatch) {
        const memberId = decodeURIComponent(memberPurgeMatch[1])
        const outcome = hub.purgeMember(memberId, {
          deleteWorkspaceFiles: Boolean(body?.deleteWorkspaceFiles),
        })
        return { status: outcome.ok ? 200 : outcome.statusCode || 400, json: outcome }
      }
      const memberItemMatch = /^\/api\/members\/([^/]+)$/.exec(pathname)
      if (memberItemMatch) {
        const memberId = decodeURIComponent(memberItemMatch[1])
        if (method === 'PATCH' || method === 'POST') {
          const outcome = hub.updateMember(memberId, body || {})
          return { status: outcome.ok ? 200 : outcome.statusCode || 400, json: outcome }
        }
        if (method === 'DELETE') {
          const permanent = urlObj.searchParams.get('permanent') === '1' || body?.permanent === true
          const deleteWorkspaceFiles = urlObj.searchParams.get('deleteWorkspaceFiles') === '1' || body?.deleteWorkspaceFiles === true
          const outcome = hub.deleteMember(memberId, { permanent, deleteWorkspaceFiles })
          return { status: outcome.ok ? 200 : outcome.statusCode || 404, json: outcome }
        }
      }

      if ((method === 'GET' || method === 'POST') && pathname === '/api/hosts/enrollment') {
        const forceNew = method === 'POST' && Boolean(body?.forceNew ?? true)
        const enrollment = hub.getOrCreateEnrollmentCode({
          forceNew,
          ...(Number(body?.ttlMs) > 0 ? { ttlMs: Number(body.ttlMs) } : {}),
        })
        return { status: 200, json: { ok: true, enrollment } }
      }

      if (method === 'POST' && pathname === '/api/auth/change-token') {
        const nextToken = String(body.newToken ?? '').trim()
        if (!nextToken || nextToken.length < 6) {
          return { status: 400, json: { ok: false, error: '新密码长度不能少于 6 位' } }
        }
        expectedToken = nextToken
        hub.setTokenSecret?.(expectedToken, { rotateSeed: true })
        return { status: 200, json: { ok: true } }
      }

      if (method === 'POST' && pathname === '/api/sessions/read') {
        if (callerAuth.isMember) {
          const sid = String(body?.sessionId ?? '').trim()
          const found = hub.findSessionOwnerAcrossHosts(sid, callerAuth.member.allowedHostIds)
          if (!found.ownerMemberId || found.ownerMemberId !== callerAuth.memberId) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权操作该会话' } }
          }
        }
        const outcome = hub.markSessionRead(body || {})
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/sessions/pin') {
        if (callerAuth.isMember) {
          const sid = String(body?.sessionId ?? '').trim()
          const reqHostId = String(body?.hostId ?? '').trim()
          const found = reqHostId
            ? {
                hostId: reqHostId,
                ownerMemberId: hub.canMemberAccessHost(callerAuth.member, reqHostId)
                  ? hub.getSessionOwner(reqHostId, sid)
                  : '',
              }
            : hub.findSessionOwnerAcrossHosts(sid, callerAuth.member.allowedHostIds)
          if (!found.ownerMemberId || found.ownerMemberId !== callerAuth.memberId) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权置顶该会话' } }
          }
          if (!hub.isHostMemberIsolationReady(found.hostId)) {
            return {
              status: 409,
              json: { ok: false, code: 'HOST_ISOLATION_UNSUPPORTED', error: '该电脑端尚未启用成员隔离，请先升级并重启电脑端' },
            }
          }
          const outcome = hub.setSessionPinned({
            ...(body || {}),
            hostId: found.hostId,
            ownerMemberId: callerAuth.memberId,
            memberSlug: callerAuth.member.workspaceFolderName || callerAuth.memberId,
          })
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }
        const outcome = hub.setSessionPinned(body || {})
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'GET' && pathname === '/api/session-sync-policy') {
        return {
          status: 200,
          json: { ok: true, sessionSyncPolicy: hub.getSessionSyncPolicy() },
        }
      }

      if (method === 'POST' && pathname === '/api/session-sync-policy') {
        const outcome = hub.setSessionSyncPolicy(body || {}, { reset: Boolean(body?.reset) })
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'GET' && pathname === '/api/state') {
        const reqPort = Number(urlObj.port || process.env.PORT || process.env.HUB_PORT || 8080)
        const lite = urlObj.searchParams.get('lite') === '1'
        const activeSessionId = String(urlObj.searchParams.get('activeSession') || '').trim()
        const curDev = getAuthenticatedDevice(headers, urlObj)
        if (callerAuth.isMember) {
          const memberState = hub.getFullStateForMember(callerAuth.member, { lite, activeSessionId })
          if (!memberState) {
            return { status: 401, json: { ok: false, error: 'Unauthorized', authRequired: true } }
          }
          if (!activeSessionId) {
            rememberMemberServedStateDigest(callerAuth.memberId, memberState, { lite })
          }
          return {
            status: 200,
            headers: { 'cache-control': 'no-store' },
            json: {
              ok: true,
              authRequired: Boolean(expectedToken),
              currentDeviceId: curDev?.id || '',
              ...memberState,
            },
          }
        }
        const stateEtag = !activeSessionId
          ? `W/"st-${hub.serverBootId || '0'}-${hub.stateSeq}-${lite ? 'L' : 'F'}-${buildInfo.uiBuild || '0'}-${curDev?.id || 'adm'}"`
          : ''
        const inm = String(headers['if-none-match'] ?? headers['If-None-Match'] ?? '').trim()
        if (stateEtag && inm && inm === stateEtag) {
          return {
            status: 304,
            headers: { etag: stateEtag, 'cache-control': 'no-cache' },
            body: '',
          }
        }
        const fullState = hub.getFullState({ lite, activeSessionId })
        if (!activeSessionId) {
          getOrComputeStateDigest(fullState, { lite })
        }
        return {
          status: 200,
          headers: stateEtag ? { etag: stateEtag } : undefined,
          json: {
            ok: true,
            authRequired: Boolean(expectedToken),
            currentDeviceId: curDev?.id || '',
            lanOrigins: detectLanOriginsCached(reqPort, { scheme }),
            ...fullState,
            accessControl: curDev?.id ? hub.getAccessControlState(curDev.id) : fullState.accessControl,
          },
        }
      }

      if (method === 'GET' && pathname === '/api/stats') {
        return {
          status: 200,
          json: {
            ok: true,
            stats: hub.getUsageStats(),
          },
        }
      }

      const activateMatch = /^\/api\/hosts\/([^/]+)\/activate$/.exec(pathname)
      if (method === 'POST' && activateMatch) {
        const hostId = decodeURIComponent(activateMatch[1])
        if (!sharedAuth.isAdmin) {
          const fromHostId = String(body?.fromHostId ?? '').trim()
          const isSelfActivate = sharedAuth.authHostId === hostId
          const isActiveHostHandoff =
            Boolean(fromHostId && fromHostId === sharedAuth.authHostId) &&
            (!hub.activeHostId || hub.activeHostId === sharedAuth.authHostId)
          if (!isSelfActivate && !isActiveHostHandoff) {
            return {
              status: 403,
              json: { ok: false, error: 'Forbidden: host can only activate itself or hand off active Feishu ownership' },
            }
          }
        }
        const outcome = hub.activateHost(hostId)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }

      const hostTrustMatch = /^\/api\/hosts\/([^/]+)\/trust$/.exec(pathname)
      if (method === 'POST' && hostTrustMatch) {
        const hostId = decodeURIComponent(hostTrustMatch[1])
        const outcome = hub.manageHostTrust(hostId, body)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }

      const hostCommandMatch = /^\/api\/hosts\/([^/]+)\/command$/.exec(pathname)
      if (method === 'POST' && hostCommandMatch) {
        const hostId = decodeURIComponent(hostCommandMatch[1])
        let effectiveBody = body
        if (callerAuth.isMember) {
          const check = hub.canMemberUseCommand(callerAuth.member, hostId, body)
          if (!check.ok) {
            return { status: check.statusCode || 403, json: check }
          }
          effectiveBody = check.sanitizedPayload
        }
        const outcome = hub.queueCommand(hostId, effectiveBody)
        if (!callerAuth.isMember && outcome.ok && (effectiveBody?.type === 'install_github_plugin' || effectiveBody?.type === 'uninstall_pa_plugin' || effectiveBody?.type === 'uninstall_plugin' || effectiveBody?.type === 'toggle_pa_plugin')) {
          const actionLabel = effectiveBody.type === 'install_github_plugin'
            ? `远程安装 GitHub 插件（commit ${String(effectiveBody.expectedCommitSha || '').slice(0, 7)}）`
            : effectiveBody.type === 'toggle_pa_plugin'
              ? `${effectiveBody.enabled !== false ? '启用' : '停用'} PocketAgents 插件（${String(effectiveBody.pluginId || effectiveBody.id || '').slice(0, 48)}）`
              : `远程卸载插件（${String(effectiveBody.pluginId || effectiveBody.id || effectiveBody.pluginDir || effectiveBody.dir || effectiveBody.pluginName || '').slice(0, 48)}）`
          hub.recordSecurityEvent?.({
            kind: effectiveBody.type,
            severity: 'medium',
            ip: reqClientIp,
            method,
            path: pathname,
            status: 200,
            detail: `管理员向主机 ${hostId} 下发：${actionLabel}`,
          })
        }
        if (!callerAuth.isMember && outcome.ok && (effectiveBody?.type === 'prompt' || effectiveBody?.type === 'steer') && !effectiveBody?.fromCopilot && !effectiveBody?.fromRelay && effectiveBody?.agentId) {
          void goalCopilot.notifyUserSpoke({ hostId, agentId: effectiveBody.agentId })
          nativeRelay.handleUserSpoke({ hostId, agentId: effectiveBody.agentId })
        }
        const status = outcome.ok ? 200 : outcome.statusCode || 404
        return { status, json: outcome }
      }

      const hostPreviewMatch = /^\/api\/hosts\/([^/]+)\/file-preview$/.exec(pathname)
      if (hostPreviewMatch) {
        const hostId = decodeURIComponent(hostPreviewMatch[1])
        if (activeMediaMember && !hub.canMemberAccessHost(activeMediaMember, hostId)) {
          return { status: 403, json: { ok: false, code: 'MEMBER_HOST_FORBIDDEN', error: '无权访问该电脑' } }
        }
        if (method === 'DELETE') {
          if (callerAuth.isMember) {
            return { status: 403, json: { ok: false, code: 'ADMIN_ONLY', error: '该操作仅限管理员执行' } }
          }
          return { status: 200, json: hub.clearFilePreview(hostId) }
        }
        if (isReadMethod) {
          const expectedAt = urlObj.searchParams.get('at')
          const expectedPath = urlObj.searchParams.get('path')
          const format = urlObj.searchParams.get('format')
          const blob = hub.getFilePreviewBlob(hostId, expectedAt, expectedPath, {
            ownerMemberId: activeMediaMember ? activeMediaMember.id : '',
          })
          if (!blob) {
            return { status: 404, json: { ok: false, error: '文件预览已过期或不存在，请重新点击文件加载' } }
          }
          if (activeMediaMember && String(blob.ownerMemberId || '') !== activeMediaMember.id) {
            return { status: 403, json: { ok: false, code: 'MEMBER_FILE_FORBIDDEN', error: '无权访问该文件预览' } }
          }
          if (format === 'json') {
            return { status: 200, json: { ok: true, preview: blob } }
          }
          if (blob.dataBase64) {
            const fpEtag = `W/"fp-${blob.at || 0}-${blob.dataBase64.length}"`
            const inm = String(headers['if-none-match'] ?? headers['If-None-Match'] ?? '').trim()
            if (inm && inm === fpEtag) {
              return { status: 304, headers: { etag: fpEtag, 'cache-control': 'private, max-age=300' }, body: '' }
            }
            const buf = Buffer.from(blob.dataBase64, 'base64')
            const rawPreviewMime = String(blob.mime || 'application/octet-stream').toLowerCase()
            const safePreviewMime = /^(?:text\/html|application\/xhtml\+xml|text\/javascript|application\/javascript)\b/.test(rawPreviewMime)
              ? 'text/plain; charset=utf-8'
              : (blob.mime || 'application/octet-stream')
            return {
              status: 200,
              headers: {
                'content-type': safePreviewMime,
                'content-length': String(buf.length),
                'cache-control': 'private, max-age=300',
                etag: fpEtag,
                'x-content-type-options': 'nosniff',
                'content-security-policy': "default-src 'none'; sandbox",
              },
              buffer: buf,
            }
          }
          return {
            status: 200,
            headers: {
              'content-type': 'text/plain; charset=utf-8',
              'cache-control': 'private, max-age=300',
              'x-content-type-options': 'nosniff',
              'content-security-policy': "default-src 'none'; sandbox",
            },
            body: String(blob.content ?? ''),
          }
        }
      }

      const hostRtcOfferMatch = /^\/api\/hosts\/([^/]+)\/fs\/rtc-offer$/.exec(pathname)
      if (method === 'POST' && hostRtcOfferMatch) {
        const hostId = decodeURIComponent(hostRtcOfferMatch[1])
        if (callerAuth.isMember) {
          if (!hub.canMemberAccessHost(callerAuth.member, hostId)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_HOST_FORBIDDEN', error: '无权访问该电脑' } }
          }
          if (!hub.isHostMemberIsolationReady(hostId)) {
            return {
              status: 409,
              json: { ok: false, code: 'HOST_ISOLATION_UNSUPPORTED', error: '该电脑端尚未启用成员隔离，请先升级并重启电脑端' },
            }
          }
          const reqAgentId = String(body?.agentId || urlObj.searchParams.get('agentId') || '').trim()
          if (reqAgentId && !hub.isSessionOwnedByMember(hostId, reqAgentId, callerAuth.memberId)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权访问该会话文件' } }
          }
        }
        const sdp = String(body?.sdp ?? '').trim()
        if (!sdp) {
          return { status: 400, json: { ok: false, error: 'Missing SDP offer' } }
        }
        const out = await hub.dispatchFastFsRequest(
          hostId,
          {
            op: 'rtc_offer',
            sdp,
            cwd: callerAuth.isMember ? '' : String(body?.cwd || urlObj.searchParams.get('cwd') || ''),
            agentId: String(body?.agentId || urlObj.searchParams.get('agentId') || ''),
            ...(callerAuth.isMember ? { ownerMemberId: callerAuth.memberId, memberSlug: callerAuth.member.workspaceFolderName || callerAuth.memberId } : {}),
          },
          { timeoutMs: 8_000, signal },
        )
        return {
          status: out.ok ? 200 : out.status || 502,
          json: out.meta || { ok: false, error: 'WebRTC signaling failed' },
        }
      }

      const hostHlsMatch = /^\/api\/hosts\/([^/]+)\/fs\/hls\/(master\.m3u8|index\.m3u8|seg_\d{5}\.ts)$/.exec(pathname)
      if (isReadMethod && hostHlsMatch) {
        const hostId = decodeURIComponent(hostHlsMatch[1])
        const hlsItem = hostHlsMatch[2]
        const reqPath = urlObj.searchParams.get('path') || ''
        const rawCwd = urlObj.searchParams.get('cwd') || ''
        const agentId = urlObj.searchParams.get('agentId') || ''
        if (activeMediaMember) {
          if (!hub.canMemberAccessHost(activeMediaMember, hostId)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_HOST_FORBIDDEN', error: '无权访问该电脑' } }
          }
          if (!hub.isHostMemberIsolationReady(hostId)) {
            return {
              status: 409,
              json: { ok: false, code: 'HOST_ISOLATION_UNSUPPORTED', error: '该电脑端尚未启用成员隔离，请先升级并重启电脑端' },
            }
          }
          if (agentId && !hub.isSessionOwnedByMember(hostId, agentId, activeMediaMember.id)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权访问该会话媒体' } }
          }
        }
        const cwd = activeMediaMember ? '' : rawCwd
        const hlsOwnerMemberId = activeMediaMember ? activeMediaMember.id : ''
        const hlsMemberSlug = activeMediaMember ? (activeMediaMember.workspaceFolderName || activeMediaMember.id) : ''
        const rawQueryQuality = String(urlObj.searchParams.get('q') || urlObj.searchParams.get('quality') || '').trim().toLowerCase()
        const raw = urlObj.searchParams.get('raw') === '1' || rawQueryQuality === 'raw'
        const quality = raw
          ? 'raw'
          : (rawQueryQuality === '480p' || rawQueryQuality === 'compact'
            ? '480p'
            : (rawQueryQuality === '720p' || rawQueryQuality === 'hd' ? '720p' : ''))
        const isAdminReq = checkAuth(headers, urlObj)
        if (isBlockedHubFsPath({ cwd, path: reqPath, op: 'stream', isAdmin: isAdminReq })) {
          noteSecurityIncident({ kind: 'sensitive_path_probe', status: 403, detail: `HLS 探测敏感路径 ${cwd}/${reqPath}` })
          return {
            status: 403,
            json: { ok: false, error: '安全策略拦截：禁止远程读取敏感凭证或系统密钥路径' },
          }
        }
        const mtParam = String(urlObj.searchParams.get('mt') ?? '').trim()
        const tokenParam = String(urlObj.searchParams.get('token') ?? '').trim()
        // Never upgrade a directory-scoped `mt2.` or `mt4.` ticket to a global admin `mt1.` ticket!
        let effectiveMt = ''
        let isScopedHlsTicket = false
        if (activeMediaMember) {
          if (
            mtParam &&
            (mtParam.startsWith('mt3.') || mtParam.startsWith('mt4.')) &&
            hub.verifyMediaTicket(mtParam, undefined, { hostId, path: reqPath, cwd })
          ) {
            effectiveMt = mtParam
            isScopedHlsTicket = mtParam.startsWith('mt4.')
          } else {
            effectiveMt = hub.issueMemberMediaTicket(activeMediaMember.id)
          }
        } else if (mtParam && mtParam.startsWith('mt2.') && hub.verifyMediaTicket(mtParam, undefined, { hostId, path: reqPath, cwd })) {
          effectiveMt = mtParam
          isScopedHlsTicket = true
        } else if (mtParam && mtParam.startsWith('mt1.') && hub.verifyMediaTicket(mtParam)) {
          effectiveMt = mtParam
        } else if (isAdminReq) {
          effectiveMt = hub.issueMediaTicket()
        }

        if (hlsItem === 'master.m3u8') {
          if (!reqPath) {
            return { status: 400, json: { ok: false, error: 'Missing video path' } }
          }
          if (!hub.hosts.has(hostId)) {
            return { status: 404, json: { ok: false, error: 'Host not found' } }
          }
          const startQuality = String(urlObj.searchParams.get('start') || '480p').trim().toLowerCase()
          const masterBody = hub.buildHlsMasterPlaylist({
            hostId,
            path: reqPath,
            cwd,
            agentId,
            mediaTicket: effectiveMt,
            token: tokenParam,
            startQuality,
          })
          return {
            status: 200,
            headers: {
              'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'cache-control': 'no-store',
              'x-accel-buffering': 'no',
              'x-dsh-hls-mode': `abr-${startQuality === '720p' || startQuality === 'raw' ? startQuality : '480p'}`,
            },
            body: masterBody,
          }
        }

        if (hlsItem === 'index.m3u8') {
          const bypassPlaylistCache = Boolean(urlObj.searchParams.get('_r') || urlObj.searchParams.get('_rt'))
          const playlistCacheKey = hub.buildHlsPlaylistCacheKey(hostId, {
            cwd,
            path: reqPath,
            raw,
            quality,
            ownerMemberId: hlsOwnerMemberId,
          })
          const rewritePlaylistBody = (rawM3u8, sessionHash) => {
            const segQuery = new URLSearchParams({
              path: reqPath,
              ...(cwd ? { cwd } : {}),
              ...(agentId ? { agentId } : {}),
              ...(raw ? { raw: '1' } : {}),
              ...(quality && quality !== 'raw' ? { q: quality } : {}),
              ...(sessionHash ? { v: String(sessionHash) } : {}),
              ...(effectiveMt ? { mt: effectiveMt } : tokenParam ? { token: tokenParam } : {}),
            }).toString()
            return String(rawM3u8).replace(
              /^(seg_\d{5}\.ts)[ \t\r]*$/gm,
              `/api/hosts/${encodeURIComponent(hostId)}/fs/hls/$1?${segQuery}`,
            )
          }
          if (playlistCacheKey && !bypassPlaylistCache) {
            const cachedPl = hub.getHlsPlaylistCache(playlistCacheKey)
            if (cachedPl) {
              return {
                status: 200,
                headers: {
                  'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
                  'cache-control': 'no-store',
                  'x-accel-buffering': 'no',
                  'x-dsh-hub-cache': '1',
                  ...(cachedPl.mode ? { 'x-dsh-hls-mode': String(cachedPl.mode) } : {}),
                },
                body: rewritePlaylistBody(cachedPl.m3u8, cachedPl.sessionHash),
              }
            }
          }
          const out = await hub.dispatchFastFsRequest(
            hostId,
            {
              op: 'hls_playlist',
              path: reqPath,
              cwd,
              agentId,
              raw,
              ...(quality ? { quality } : {}),
              ...(isScopedHlsTicket && !isAdminReq ? { scopedTicket: true } : {}),
              ...(hlsOwnerMemberId ? { ownerMemberId: hlsOwnerMemberId, memberSlug: hlsMemberSlug } : {}),
            },
            { timeoutMs: 18_000, signal },
          )
          if (!out.ok || !out.meta?.m3u8) {
            return {
              status: out.status || 404,
              json: out.meta || { ok: false, error: 'HLS playlist unavailable' },
            }
          }
          if (playlistCacheKey && !out.meta.provisional) {
            hub.storeHlsPlaylistCache(playlistCacheKey, {
              m3u8: out.meta.m3u8,
              sessionHash: out.meta.sessionHash || '',
              mode: out.meta.mode || '',
            })
          }
          return {
            status: 200,
            headers: {
              'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'cache-control': 'no-store',
              'x-accel-buffering': 'no',
              ...(out.meta.mode ? { 'x-dsh-hls-mode': String(out.meta.mode) } : {}),
            },
            body: rewritePlaylistBody(out.meta.m3u8, out.meta.sessionHash),
          }
        }

        const buildHlsBufferResponse = (buf, baseHeaders, reqRangeHeader) => {
          const total = buf.length
          const cleanRange = String(reqRangeHeader || '').trim()
          if (cleanRange.startsWith('bytes=') && !cleanRange.includes(',')) {
            const spec = cleanRange.slice('bytes='.length).trim()
            const dashIdx = spec.indexOf('-')
            if (dashIdx >= 0) {
              const startStr = spec.slice(0, dashIdx).trim()
              const endStr = spec.slice(dashIdx + 1).trim()
              let start = 0
              let end = total - 1
              let valid = total > 0
              if (startStr === '' && endStr !== '') {
                const suffix = Number.parseInt(endStr, 10)
                if (Number.isFinite(suffix) && suffix > 0) {
                  start = Math.max(0, total - suffix)
                  end = total - 1
                } else {
                  valid = false
                }
              } else {
                const parsedStart = Number.parseInt(startStr, 10)
                const parsedEnd = endStr === '' ? total - 1 : Number.parseInt(endStr, 10)
                if (
                  Number.isFinite(parsedStart) &&
                  Number.isFinite(parsedEnd) &&
                  parsedStart >= 0 &&
                  parsedStart < total &&
                  parsedEnd >= parsedStart
                ) {
                  start = parsedStart
                  end = Math.min(total - 1, parsedEnd)
                } else {
                  valid = false
                }
              }
              if (!valid) {
                return {
                  status: 416,
                  headers: {
                    ...baseHeaders,
                    'content-range': `bytes */${total}`,
                    'content-length': '0',
                  },
                  buffer: Buffer.alloc(0),
                }
              }
              const slice = buf.subarray(start, end + 1)
              return {
                status: 206,
                headers: {
                  ...baseHeaders,
                  'content-range': `bytes ${start}-${end}/${total}`,
                  'content-length': String(slice.length),
                },
                buffer: slice,
              }
            }
          }
          return {
            status: 200,
            headers: {
              ...baseHeaders,
              'content-length': String(total),
            },
            buffer: buf,
          }
        }

        const segRangeHeader = String(headers.range ?? headers.Range ?? '').trim()
        const hlsSessionHash = String(urlObj.searchParams.get('v') ?? '').trim()
        const bypassHlsCache = Boolean(urlObj.searchParams.get('_r') || urlObj.searchParams.get('_rt'))
        const hlsCacheKey = hub.buildHlsSegmentCacheKey(hostId, {
          sessionHash: hlsSessionHash,
          cwd,
          path: reqPath,
          raw,
          quality,
          segment: hlsItem,
          ownerMemberId: hlsOwnerMemberId,
        })
        if (hlsCacheKey && !bypassHlsCache) {
          const cachedSeg = hub.getHlsSegmentCache(hlsCacheKey)
          if (cachedSeg) {
            return buildHlsBufferResponse(
              cachedSeg.buffer,
              {
                'content-type': 'video/mp2t',
                'accept-ranges': 'bytes',
                'cache-control': 'private, no-cache',
                'x-accel-buffering': 'no',
                'x-dsh-hub-cache': '1',
                ...(cachedSeg.variant ? { 'x-dsh-media-variant': String(cachedSeg.variant) } : {}),
              },
              segRangeHeader,
            )
          }
        }

        const out = await hub.dispatchFastFsRequest(
          hostId,
          {
            op: 'hls_segment',
            segment: hlsItem,
            path: reqPath,
            cwd,
            agentId,
            raw,
            ...(quality ? { quality } : {}),
            ...(hlsOwnerMemberId ? { ownerMemberId: hlsOwnerMemberId, memberSlug: hlsMemberSlug } : {}),
          },
          { timeoutMs: 25_000, signal },
        )
        if (!out.ok) {
          out.stream?.resume?.()
          out.onStreamDone?.()
          return {
            status: out.status || 404,
            json: out.meta || { ok: false, error: 'HLS segment failed' },
          }
        }
        const effectiveHlsCacheKey =
          hlsCacheKey ||
          hub.buildHlsSegmentCacheKey(hostId, {
            sessionHash: String(out.meta?.sessionHash || ''),
            cwd,
            path: reqPath,
            raw,
            quality,
            segment: hlsItem,
            ownerMemberId: hlsOwnerMemberId,
          })
        const segHeaders = {
          'content-type': 'video/mp2t',
          'accept-ranges': 'bytes',
          'cache-control': 'private, no-cache',
          'x-accel-buffering': 'no',
          ...(out.meta?.variant ? { 'x-dsh-media-variant': String(out.meta.variant) } : {}),
        }
        if (out.stream) {
          const declaredByteLen = Number(out.meta?.byteLength)
          const canTeeCacheHls =
            Boolean(effectiveHlsCacheKey) &&
            Number.isFinite(declaredByteLen) &&
            declaredByteLen > 0 &&
            declaredByteLen <= HUB_HLS_CACHE_MAX_ITEM_BYTES
          return {
            status: 200,
            headers: {
              ...segHeaders,
              ...(Number.isFinite(declaredByteLen) && declaredByteLen >= 0
                ? { 'content-length': String(declaredByteLen) }
                : {}),
            },
            stream: out.stream,
            onStreamDone: out.onStreamDone,
            ...(canTeeCacheHls
              ? {
                expectedBytes: declaredByteLen,
                cacheMaxBytes: HUB_HLS_CACHE_MAX_ITEM_BYTES,
                onCompleteBuffer: fullBuf => {
                  hub.storeHlsSegmentCache(effectiveHlsCacheKey, {
                    buffer: fullBuf,
                    variant: out.meta?.variant || '',
                  })
                },
              }
              : {}),
          }
        }
        const buf = out.buffer ?? Buffer.alloc(0)
        if (effectiveHlsCacheKey && buf.length > 0 && buf.length <= HUB_HLS_CACHE_MAX_ITEM_BYTES) {
          hub.storeHlsSegmentCache(effectiveHlsCacheKey, {
            buffer: buf,
            variant: out.meta?.variant || '',
          })
        }
        return buildHlsBufferResponse(buf, segHeaders, segRangeHeader)
      }

      const hostFsMatch = /^\/api\/hosts\/([^/]+)\/fs\/(list|read|stream)$/.exec(pathname)
      if ((method === 'GET' || (method === 'HEAD' && hostFsMatch?.[2] === 'stream')) && hostFsMatch) {
        const hostId = decodeURIComponent(hostFsMatch[1])
        const fsOp = hostFsMatch[2]
        const reqPath = urlObj.searchParams.get('path') || ''
        const rawCwd = urlObj.searchParams.get('cwd') || ''
        const agentId = urlObj.searchParams.get('agentId') || ''
        const fsMember = callerAuth.isMember ? callerAuth.member : activeMediaMember
        if (fsMember) {
          if (!hub.canMemberAccessHost(fsMember, hostId)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_HOST_FORBIDDEN', error: '无权访问该电脑' } }
          }
          if (!hub.isHostMemberIsolationReady(hostId)) {
            return {
              status: 409,
              json: { ok: false, code: 'HOST_ISOLATION_UNSUPPORTED', error: '该电脑端尚未启用成员隔离，请先升级并重启电脑端' },
            }
          }
          if (agentId && !hub.isSessionOwnedByMember(hostId, agentId, fsMember.id)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权访问该会话文件' } }
          }
        }
        const cwd = fsMember ? '' : rawCwd
        const fsOwnerMemberId = fsMember ? fsMember.id : ''
        const fsMemberSlug = fsMember ? (fsMember.workspaceFolderName || fsMember.id) : ''
        const isAdminReq = checkAuth(headers, urlObj)
        if (isBlockedHubFsPath({ cwd, path: reqPath, op: fsOp, isAdmin: isAdminReq })) {
          noteSecurityIncident({ kind: 'sensitive_path_probe', status: 403, detail: `FS/${fsOp} 探测敏感路径 ${cwd}/${reqPath}` })
          return {
            status: 403,
            json: { ok: false, error: '安全策略拦截：禁止远程读取敏感凭证或系统密钥路径' },
          }
        }
        const streamQuery = new URLSearchParams({
          path: reqPath,
          ...(cwd ? { cwd } : {}),
          ...(agentId ? { agentId } : {}),
        }).toString()
        const baseStreamUrl = `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${streamQuery}`

        if (fsOp === 'list') {
          const out = await hub.dispatchFastFsRequest(
            hostId,
            {
              op: 'list',
              path: reqPath,
              cwd,
              agentId,
              ...(fsOwnerMemberId ? { ownerMemberId: fsOwnerMemberId, memberSlug: fsMemberSlug } : {}),
            },
            { signal },
          )
          return {
            status: out.ok ? 200 : out.status || 502,
            json: out.meta || { ok: false, error: 'Directory list failed' },
          }
        }

        if (fsOp === 'read') {
          const isHtmlRead = /\.(html?|xhtml)$/i.test(reqPath)
          const makeReadSandboxMt = resolvedP => {
            if (!isHtmlRead) return ''
            const prefix = extractParentDirPrefix(resolvedP || reqPath)
            if (isAdminReq) {
              return hub.issueScopedMediaTicket({ hostId, pathPrefix: prefix, cwd })
            }
            if (callerAuth.isMember && fsMember) {
              return hub.issueScopedMemberMediaTicket({
                memberId: fsMember.id,
                hostId,
                pathPrefix: prefix,
              })
            }
            return ''
          }
          const cached = hub.getFsHotCache(hostId, reqPath, fsOwnerMemberId, cwd)
          if (cached) {
            const sandboxMt = makeReadSandboxMt(cached.relPath || reqPath)
            return {
              status: 200,
              json: {
                ...cached,
                hotCache: true,
                streamUrl: baseStreamUrl,
                ...(sandboxMt ? { sandboxMediaTicket: sandboxMt } : {}),
              },
            }
          }
          const out = await hub.dispatchFastFsRequest(
            hostId,
            {
              op: 'read',
              path: reqPath,
              cwd,
              agentId,
              ...(fsOwnerMemberId ? { ownerMemberId: fsOwnerMemberId, memberSlug: fsMemberSlug } : {}),
            },
            { timeoutMs: 20_000, signal },
          )
          if (
            out.ok &&
            out.meta?.kind === 'text' &&
            typeof out.meta.content === 'string' &&
            Buffer.byteLength(out.meta.content, 'utf8') <= 256 * 1024
          ) {
            hub.storeFsHotCache(hostId, reqPath, out.meta, 10 * 60_000, fsOwnerMemberId, cwd)
          }
          const sandboxMt = out.ok ? makeReadSandboxMt(out.meta?.relPath || reqPath) : ''
          return {
            status: out.ok ? 200 : out.status || 404,
            json: out.meta
              ? {
                  ...out.meta,
                  ...(out.ok ? { streamUrl: baseStreamUrl } : {}),
                  ...(sandboxMt ? { sandboxMediaTicket: sandboxMt } : {}),
                }
              : { ok: false, error: 'File read failed' },
          }
        }

        const thumb = urlObj.searchParams.get('thumb') === '1'
        const transcode = urlObj.searchParams.get('transcode') === '1'
        const fastPreview = urlObj.searchParams.get('preview') === '1'
        const download = urlObj.searchParams.get('download') === '1'
        const raw = urlObj.searchParams.get('raw') === '1'
        const bypassCache = Boolean(urlObj.searchParams.get('_r') || urlObj.searchParams.get('_rt'))
        const rangeHeader = String(headers.range ?? headers.Range ?? '').trim()
        const ifNoneMatch = String(headers['if-none-match'] ?? headers['If-None-Match'] ?? '').trim()
        const isVideoPath = /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i.test(reqPath)
        const isAudioPath = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|weba)$/i.test(reqPath)
        const isImagePath = /\.(png|jpe?g|webp|gif|svg|bmp|ico|avif|heic|heif)$/i.test(reqPath)
        const isHtmlPath = /\.(html?|xhtml)$/i.test(reqPath)
        const isPdfPath = /\.pdf$/i.test(reqPath)
        const isOfficeDocPath = /\.(docx?|pptx?)$/i.test(reqPath)
        const mtParam = String(urlObj.searchParams.get('mt') ?? '').trim()
        const isScopedMt = mtParam.startsWith('mt2.') || mtParam.startsWith('mt4.')
        const hasValidScopedMt = Boolean(
          isScopedMt && hub.verifyMediaTicket(mtParam, undefined, { hostId, path: reqPath, cwd }),
        )
        const hasValidMediaTicket = Boolean(
          hasValidScopedMt || (mtParam && !isScopedMt && hub.verifyMediaTicket(mtParam, undefined, { hostId, path: reqPath, cwd })),
        )
        const makeStreamSandboxMt = resolvedP => {
          if (!isHtmlPath || download) return ''
          const prefix = extractParentDirPrefix(resolvedP || reqPath)
          if (isAdminReq) {
            return hub.issueScopedMediaTicket({ hostId, pathPrefix: prefix, cwd })
          }
          // Only directly authenticated member sessions (NEVER mt4/mt3 media tickets) may mint fresh mt4 tickets
          if (callerAuth.isMember && fsMember) {
            return hub.issueScopedMemberMediaTicket({
              memberId: fsMember.id,
              hostId,
              pathPrefix: prefix,
            })
          }
          return ''
        }
        const reqOrigin = String(headers.origin ?? headers.Origin ?? '').trim()
        // Never emit wildcard `*` CORS or `Origin: null` for global `mt1`/`mt3` tickets; ONLY directory-scoped
        // `mt2`/`mt4` sandbox tickets used by `srcdoc` iframes receive `Access-Control-Allow-Origin: null`.
        const sandboxCorsOrigin = !download && hasValidScopedMt
          ? (reqOrigin === 'null' || !reqOrigin ? 'null' : '')
          : ''
        const secFetchDest = String(headers['sec-fetch-dest'] ?? headers['Sec-Fetch-Dest'] ?? '')
          .trim()
          .toLowerCase()
        const exposeHeaders =
          'content-range, content-length, accept-ranges, etag, x-dsh-resolved-path, x-dsh-sandbox-mt, x-dsh-media-variant, x-dsh-thumb, x-dsh-orig-size, x-dsh-hub-cache, x-dsh-remuxed, x-dsh-transcoded, x-dsh-transcode-unavailable'
        const mediaCacheEligible = (isImagePath || isHtmlPath || isPdfPath || isOfficeDocPath) && !transcode && !fastPreview
        const htmlCompressible = isHtmlPath && !rangeHeader && !download
        const isScopedStreamReq = Boolean(hasValidScopedMt && !isAdminReq)
        const mediaCacheKey = mediaCacheEligible
          ? hub.buildMediaStreamCacheKey(hostId, { cwd, path: reqPath, thumb, raw, ownerMemberId: fsOwnerMemberId, scopedTicket: isScopedStreamReq })
          : ''
        if (mediaCacheKey && !bypassCache) {
          const cachedMedia = hub.getMediaStreamCache(mediaCacheKey)
          if (cachedMedia) {
            if (!rangeHeader && !download && ifNoneMatch && cachedMedia.etag && ifNoneMatch === cachedMedia.etag) {
              return {
                status: 304,
                headers: {
                  etag: cachedMedia.etag,
                  'accept-ranges': 'bytes',
                  'cache-control': 'private, max-age=300',
                  'x-dsh-hub-cache': '1',
                  ...(cachedMedia.isSvg ? { vary: 'Sec-Fetch-Dest' } : {}),
                },
                body: '',
              }
            }
            const isCachedSvg = Boolean(cachedMedia.isSvg)
            const serveCachedSvgAsImage = !download && isCachedSvg && secFetchDest === 'image'
            const cachedMime = serveCachedSvgAsImage
              ? 'image/svg+xml; charset=utf-8'
              : download
                ? (cachedMedia.rawMime || cachedMedia.mime || 'application/octet-stream')
                : (cachedMedia.mime || 'application/octet-stream')
            const totalLen = cachedMedia.buffer.length
            const cachedDispName = cachedMedia.name || String(cachedMedia.relPath || reqPath || '').split('/').filter(Boolean).pop() || ''
            const cachedSandboxMt = makeStreamSandboxMt(cachedMedia.relPath || reqPath)
            const cachedBaseHeaders = {
              'content-type': cachedMime,
              'accept-ranges': 'bytes',
              'cache-control': 'private, max-age=300',
              'access-control-expose-headers': exposeHeaders,
              ...(sandboxCorsOrigin ? { 'access-control-allow-origin': sandboxCorsOrigin } : {}),
              ...(cachedSandboxMt ? { 'x-dsh-sandbox-mt': cachedSandboxMt } : {}),
              'x-dsh-hub-cache': '1',
              'x-content-type-options': 'nosniff',
              'content-security-policy': serveCachedSvgAsImage
                ? "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
                : "default-src 'none'; sandbox",
              ...(isCachedSvg ? { vary: 'Sec-Fetch-Dest' } : {}),
              ...(cachedMedia.relPath
                ? { 'x-dsh-resolved-path': encodeURIComponent(String(cachedMedia.relPath)) }
                : {}),
              ...(cachedMedia.etag ? { etag: cachedMedia.etag } : {}),
              ...(cachedMedia.variant ? { 'x-dsh-media-variant': cachedMedia.variant } : {}),
              ...(cachedMedia.isThumb ? { 'x-dsh-thumb': '1' } : {}),
              ...(cachedMedia.origSize > 0 ? { 'x-dsh-orig-size': String(cachedMedia.origSize) } : {}),
              ...(download && cachedDispName
                ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(cachedDispName)}` }
                : {}),
            }
            if (rangeHeader) {
              const rm = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim())
              if (rm && (rm[1] !== '' || rm[2] !== '')) {
                let start = 0
                let end = totalLen - 1
                if (rm[1] === '') {
                  const suffixLen = Math.max(0, Number(rm[2]) || 0)
                  start = Math.max(0, totalLen - suffixLen)
                } else {
                  start = Number(rm[1]) || 0
                  if (rm[2] !== '') end = Math.min(totalLen - 1, Number(rm[2]) || 0)
                }
                if (totalLen === 0 || start >= totalLen || end < start) {
                  return {
                    status: 416,
                    headers: {
                      ...cachedBaseHeaders,
                      'content-range': `bytes */${totalLen}`,
                      'content-length': '0',
                    },
                    body: '',
                  }
                }
                const sliceBuf = cachedMedia.buffer.subarray(start, end + 1)
                return {
                  status: 206,
                  headers: {
                    ...cachedBaseHeaders,
                    'content-range': `bytes ${start}-${end}/${totalLen}`,
                    'content-length': String(sliceBuf.length),
                  },
                  buffer: sliceBuf,
                }
              }
            }
            return {
              status: 200,
              headers: {
                ...cachedBaseHeaders,
                'content-length': String(totalLen),
              },
              buffer: cachedMedia.buffer,
              ...(htmlCompressible ? { compressible: true } : {}),
            }
          }
        }
        const out = await hub.dispatchFastFsRequest(
          hostId,
          {
            op: 'stream',
            path: reqPath,
            cwd,
            agentId,
            rangeHeader,
            ifNoneMatch,
            thumb,
            transcode,
            fastPreview,
            download,
            raw,
            ...(hasValidScopedMt && !isAdminReq ? { scopedTicket: true } : {}),
            ...(fsOwnerMemberId ? { ownerMemberId: fsOwnerMemberId, memberSlug: fsMemberSlug } : {}),
          },
          { timeoutMs: transcode || fastPreview || download || isVideoPath || isAudioPath || isPdfPath || isOfficeDocPath ? 60_000 : 30_000, signal },
        )
        if (out.status === 304) {
          out.stream?.resume?.()
          out.onStreamDone?.()
          return {
            status: 304,
            headers: {
              ...(out.meta?.etag ? { etag: out.meta.etag } : {}),
              'accept-ranges': 'bytes',
              'cache-control': 'private, max-age=300',
            },
            body: '',
          }
        }
        if (!out.ok) {
          out.stream?.resume?.()
          out.onStreamDone?.()
          return {
            status: out.status || 404,
            headers: {
              ...(out.meta?.contentRange ? { 'content-range': out.meta.contentRange } : {}),
              'accept-ranges': 'bytes',
            },
            json: out.meta || { ok: false, error: 'File stream failed' },
          }
        }
        let rawStreamMime = String(out.meta?.mime || 'application/octet-stream')
        if (isAudioPath && (!rawStreamMime || rawStreamMime === 'application/octet-stream')) {
          const extMatch = /\.([a-z0-9]+)$/i.exec(reqPath)
          const extKey = extMatch ? extMatch[1].toLowerCase() : ''
          const audioMimeMap = {
            mp3: 'audio/mpeg',
            wav: 'audio/wav',
            m4a: 'audio/mp4',
            aac: 'audio/aac',
            ogg: 'audio/ogg',
            oga: 'audio/ogg',
            flac: 'audio/flac',
            opus: 'audio/opus',
            weba: 'audio/webm',
          }
          if (audioMimeMap[extKey]) rawStreamMime = audioMimeMap[extKey]
        }
        if (isPdfPath && (!rawStreamMime || rawStreamMime === 'application/octet-stream')) {
          rawStreamMime = 'application/pdf'
        }
        if (isOfficeDocPath && (!rawStreamMime || rawStreamMime === 'application/octet-stream')) {
          if (/\.docx$/i.test(reqPath)) {
            rawStreamMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          } else if (/\.pptx$/i.test(reqPath)) {
            rawStreamMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
          } else if (/\.doc$/i.test(reqPath)) {
            rawStreamMime = 'application/msword'
          } else if (/\.ppt$/i.test(reqPath)) {
            rawStreamMime = 'application/vnd.ms-powerpoint'
          }
        }
        const isSvgMime = /^image\/svg\+xml\b/i.test(rawStreamMime)
        const isActiveHtmlMime = /^(?:text\/html|application\/xhtml\+xml)\b/i.test(rawStreamMime)
        const serveSvgAsImage = !download && isSvgMime && secFetchDest === 'image'
        const cachedDefaultMime =
          !download && (isActiveHtmlMime || isSvgMime) ? 'text/plain; charset=utf-8' : rawStreamMime
        const safeStreamMime = serveSvgAsImage ? 'image/svg+xml; charset=utf-8' : cachedDefaultMime
        const streamSandboxMt = makeStreamSandboxMt(out.meta?.relPath || reqPath)
        const commonMediaHeaders = {
          'content-type': safeStreamMime,
          'accept-ranges': 'bytes',
          'cache-control': 'private, max-age=300',
          'x-accel-buffering': 'no',
          'x-content-type-options': 'nosniff',
          'content-security-policy': serveSvgAsImage
            ? "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
            : "default-src 'none'; sandbox",
          ...(isSvgMime ? { vary: 'Sec-Fetch-Dest' } : {}),
          'access-control-expose-headers': exposeHeaders,
          ...(sandboxCorsOrigin ? { 'access-control-allow-origin': sandboxCorsOrigin } : {}),
          ...(streamSandboxMt ? { 'x-dsh-sandbox-mt': streamSandboxMt } : {}),
          ...(out.meta?.relPath
            ? { 'x-dsh-resolved-path': encodeURIComponent(String(out.meta.relPath)) }
            : {}),
          ...(out.meta?.etag ? { etag: out.meta.etag } : {}),
          ...(out.meta?.contentRange ? { 'content-range': out.meta.contentRange } : {}),
          ...(out.meta?.variant ? { 'x-dsh-media-variant': String(out.meta.variant) } : {}),
          ...(out.meta?.isThumb ? { 'x-dsh-thumb': '1' } : {}),
          ...(Number(out.meta?.origSize) > 0 ? { 'x-dsh-orig-size': String(Number(out.meta.origSize)) } : {}),
          ...(out.meta?.remuxed ? { 'x-dsh-remuxed': '1' } : {}),
          ...(out.meta?.transcoded ? { 'x-dsh-transcoded': '1' } : {}),
          ...(out.meta?.transcodeUnavailable ? { 'x-dsh-transcode-unavailable': '1' } : {}),
          ...(download && out.meta?.name
            ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.meta.name)}` }
            : {}),
        }
        const cachedInlineSafeMime =
          (isActiveHtmlMime || isSvgMime) ? 'text/plain; charset=utf-8' : rawStreamMime
        const itemCacheMaxBytes = (isPdfPath || isOfficeDocPath) ? HUB_PDF_CACHE_MAX_ITEM_BYTES : HUB_MEDIA_CACHE_MAX_ITEM_BYTES
        const shouldCacheStreamResponse =
          Boolean(mediaCacheKey) &&
          !rangeHeader &&
          (out.status || 200) === 200 &&
          (String(out.meta?.mime || '').toLowerCase().startsWith('image/') || isHtmlPath || isPdfPath || isOfficeDocPath)
        if (out.stream) {
          const declaredByteLen = Number(out.meta?.byteLength)
          const canTeeCache =
            shouldCacheStreamResponse &&
            Number.isFinite(declaredByteLen) &&
            declaredByteLen > 0 &&
            declaredByteLen <= itemCacheMaxBytes
          return {
            status: out.status || 200,
            headers: {
              ...commonMediaHeaders,
              ...(Number.isFinite(declaredByteLen) && declaredByteLen >= 0
                ? { 'content-length': String(declaredByteLen) }
                : {}),
            },
            stream: out.stream,
            onStreamDone: out.onStreamDone,
            ...(htmlCompressible ? { compressible: true } : {}),
            ...(canTeeCache
              ? {
                expectedBytes: declaredByteLen,
                cacheMaxBytes: itemCacheMaxBytes,
                onCompleteBuffer: fullBuf => {
                  hub.storeMediaStreamCache(mediaCacheKey, {
                    buffer: fullBuf,
                    mime: cachedInlineSafeMime,
                    rawMime: rawStreamMime,
                    isSvg: isSvgMime,
                    relPath: out.meta?.relPath || '',
                    etag: out.meta?.etag || '',
                    name: out.meta?.name || '',
                    variant: out.meta?.variant || '',
                    isThumb: Boolean(out.meta?.isThumb),
                    origSize: Number(out.meta?.origSize) || 0,
                  }, 180_000, itemCacheMaxBytes)
                },
              }
              : {}),
          }
        }
        const buf = out.buffer ?? Buffer.from(out.meta?.content ?? '', 'utf8')
        if (shouldCacheStreamResponse && buf.length > 0 && buf.length <= itemCacheMaxBytes) {
          hub.storeMediaStreamCache(mediaCacheKey, {
            buffer: buf,
            mime: cachedInlineSafeMime,
            rawMime: rawStreamMime,
            isSvg: isSvgMime,
            relPath: out.meta?.relPath || '',
            etag: out.meta?.etag || '',
            name: out.meta?.name || '',
            variant: out.meta?.variant || '',
            isThumb: Boolean(out.meta?.isThumb),
            origSize: Number(out.meta?.origSize) || 0,
          }, 180_000, itemCacheMaxBytes)
        }
        return {
          status: out.status || 200,
          headers: {
            ...commonMediaHeaders,
            'content-length': String(buf.length),
          },
          buffer: buf,
          ...(htmlCompressible ? { compressible: true } : {}),
        }
      }

      const sessTranscriptMatch = /^\/api\/hosts\/([^/]+)\/sessions\/([^/]+)\/transcript$/.exec(pathname)
      if (method === 'GET' && sessTranscriptMatch) {
        const hostId = decodeURIComponent(sessTranscriptMatch[1])
        const agentId = decodeURIComponent(sessTranscriptMatch[2])
        if (callerAuth.isMember) {
          if (!hub.canMemberAccessHost(callerAuth.member, hostId) || !hub.isSessionOwnedByMember(hostId, agentId, callerAuth.memberId)) {
            return { status: 403, json: { ok: false, code: 'MEMBER_SESSION_FORBIDDEN', error: '无权查看该会话记录' } }
          }
        }
        const compact = urlObj.searchParams.get('compact') === '1'
        const ifRev = urlObj.searchParams.get('rev') || ''
        const ifCount = Number(urlObj.searchParams.get('count')) || 0
        const full = await hub.getSessionFullTranscriptAsync(hostId, agentId, { compact, ifRev, ifCount })
        if (!full) {
          return { status: 404, json: { ok: false, error: 'Session transcript not found' } }
        }
        return { status: 200, json: full }
      }

      const cmdCancelMatch = /^\/api\/commands\/([^/]+)\/cancel$/.exec(pathname)
      if (method === 'POST' && cmdCancelMatch) {
        const cmdId = decodeURIComponent(cmdCancelMatch[1])
        if (callerAuth.isMember && !hub.isCommandOwnedByMember(cmdId, callerAuth.memberId)) {
          return { status: 403, json: { ok: false, code: 'MEMBER_COMMAND_FORBIDDEN', error: '无权取消该指令' } }
        }
        const outcome = hub.cancelCommand(cmdId)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }

      const cmdResultMatch = /^\/api\/commands\/([^/]+)$/.exec(pathname)
      if (method === 'DELETE' && cmdResultMatch) {
        const cmdId = decodeURIComponent(cmdResultMatch[1])
        if (callerAuth.isMember && !hub.isCommandOwnedByMember(cmdId, callerAuth.memberId)) {
          return { status: 403, json: { ok: false, code: 'MEMBER_COMMAND_FORBIDDEN', error: '无权取消该指令' } }
        }
        const outcome = hub.cancelCommand(cmdId)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }
      if (method === 'GET' && cmdResultMatch) {
        const cmdId = decodeURIComponent(cmdResultMatch[1])
        if (callerAuth.isMember && !hub.isCommandOwnedByMember(cmdId, callerAuth.memberId)) {
          return { status: 403, json: { ok: false, code: 'MEMBER_COMMAND_FORBIDDEN', error: '无权查看该指令结果' } }
        }
        const compact = urlObj.searchParams.get('compact') === '1'
        const waitMs = Math.min(15_000, Math.max(0, Number(urlObj.searchParams.get('waitMs')) || 0))
        let rawResult = hub.getCommandResult(cmdId)
        if (!rawResult && waitMs > 0) {
          rawResult = await hub.waitForCommandResult(cmdId, waitMs, { signal })
        }
        const result =
          compact && rawResult && Array.isArray(rawResult.transcript)
            ? {
              ...rawResult,
              transcript: hub.compactTranscriptForCompactWire(rawResult.transcript, { maxMessages: 0 }),
            }
            : rawResult
        return { status: 200, json: { ok: true, ready: Boolean(result), result } }
      }

      const hostDeleteMatch = /^\/api\/hosts\/([^/]+)$/.exec(pathname)
      if (method === 'DELETE' && hostDeleteMatch) {
        const hostId = decodeURIComponent(hostDeleteMatch[1])
        const outcome = hub.removeHost(hostId)
        return { status: 200, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/pairing/create') {
        const pairing = hub.createPairingCode(body)
        const reqPort = Number(urlObj.port || process.env.PORT || process.env.HUB_PORT || 8080)
        return {
          status: 200,
          json: {
            ok: true,
            pairing,
            code: pairing.code,
            expiresAt: pairing.expiresAt,
            lanOrigins: detectLanOrigins(reqPort, { scheme }),
          },
        }
      }

      // W3C Web Push + VAPID Endpoints for iPhone (iOS 16.4+) / Android Home Screen App
      if (method === 'GET' && pathname === '/api/push/vapid-public-key') {
        return {
          status: 200,
          json: {
            ok: true,
            publicKey: hub.getVapidPublicKey(),
          },
        }
      }

      if (method === 'POST' && pathname === '/api/push/subscribe') {
        const outcome = hub.addPushSubscription({
          subscription: body.subscription || body,
          deviceName: body.deviceName || 'iPhone 主屏幕 App',
          userAgent: headers['user-agent'] || '',
          ownerMemberId: callerAuth.isMember ? callerAuth.memberId : '',
        })
        return { status: outcome.ok ? 200 : outcome.forbidden ? 403 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/push/unsubscribe') {
        const outcome = hub.removePushSubscription(body.id || body.endpoint, {
          ownerMemberId: callerAuth.isMember ? callerAuth.memberId : '',
        })
        return { status: outcome.forbidden ? 403 : 200, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/push/test') {
        const outcome = await hub.broadcastWebPush({
          title: body.title || '🔔 DSH iPhone 锁屏推送已激活！',
          body: body.body || '当你的电脑任务有待确认、完成或异常时，你会立即收到这样的系统级锁屏通知。',
          tag: 'dsh-push-test',
          badgeCount: 1,
          data: {
            type: 'test',
            hostId: callerAuth.isMember ? (callerAuth.member.allowedHostIds[0] || '') : (hub.activeHostId || ''),
            url: '/',
          },
        }, { targetMemberId: callerAuth.isMember ? callerAuth.memberId : '' })
        return { status: 200, json: outcome }
      }

      // Isolated Native iOS App APNs Endpoints (completely separate from Safari Web Push VAPID)
      if (method === 'GET' && pathname === '/api/push/apns/status') {
        return {
          status: 200,
          json: {
            ok: true,
            apnsConfig: getApnsPublicStatus(hub.apnsConfig),
            devices: hub.listApnsDevices({ ownerMemberId: callerAuth.isMember ? callerAuth.memberId : '' }),
          },
        }
      }

      if (method === 'POST' && pathname === '/api/push/apns/subscribe') {
        const outcome = hub.addApnsDevice({
          deviceToken: body.deviceToken || body.token || '',
          deviceName: body.deviceName || 'iPhone 原生 App',
          apnsEnv: body.apnsEnv || body.env || 'sandbox',
          bundleId: body.bundleId || '',
          appVersion: body.appVersion || '',
          userAgent: headers['user-agent'] || '',
          ownerMemberId: callerAuth.isMember ? callerAuth.memberId : '',
        })
        return { status: outcome.ok ? 200 : outcome.forbidden ? 403 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/push/apns/unsubscribe') {
        const outcome = hub.removeApnsDevice(body.deviceToken || body.token || body.id, {
          ownerMemberId: callerAuth.isMember ? callerAuth.memberId : '',
        })
        return { status: outcome.forbidden ? 403 : 200, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/push/apns/test') {
        const outcome = await hub.broadcastApnsPush({
          title: body.title || '🔔 PocketAgents 原生 App 推送已激活！',
          body: body.body || '当你的任务有待确认、完成或异常时，你会立即收到 Apple 原生锁屏推送。',
          tag: 'dsh-apns-test',
          badgeCount: 1,
          data: {
            type: 'test',
            hostId: callerAuth.isMember ? (callerAuth.member.allowedHostIds[0] || '') : (hub.activeHostId || ''),
            url: '/',
          },
        }, { targetMemberId: callerAuth.isMember ? callerAuth.memberId : '' })
        return { status: 200, json: outcome }
      }

      // BYOK Voice Copilot & Walking Headphones Mode APIs (Admin full control; shared members use read-only capability + member-scoped voice turns)
      if (pathname.startsWith('/api/voice/')) {
        await voiceVault.init()
        const voiceMember = callerAuth.isMember ? callerAuth.member : null
        const sanitizeMemberStageOverride = rawOverride => {
          if (!voiceMember) return rawOverride
          if (!rawOverride || typeof rawOverride !== 'object') return null
          return {
            ...(rawOverride.provider ? { provider: String(rawOverride.provider) } : {}),
            ...(rawOverride.credId ? { credId: String(rawOverride.credId) } : {}),
            ...(rawOverride.model ? { model: String(rawOverride.model) } : {}),
            ...(rawOverride.resourceId ? { resourceId: String(rawOverride.resourceId) } : {}),
            ...(rawOverride.voice ? { voice: String(rawOverride.voice) } : {}),
            ...(rawOverride.language ? { language: String(rawOverride.language) } : {}),
            ...(Array.isArray(rawOverride.fallbackChain) ? { fallbackChain: [] } : {}),
          }
        }

        if (method === 'GET' && pathname === '/api/voice/config') {
          const voiceSessionId = urlObj.searchParams.get('sessionId') || 'default'
          const plan = resolveVoiceStreamPlan(voiceVault)
          return {
            status: 200,
            json: {
              ok: true,
              ...(voiceMember ? voiceVault.toMemberPublicState() : voiceVault.toPublicState()),
              streamCapability: {
                supported: Boolean(plan.supported),
                mode: plan.mode || 'pipeline',
                adapter: plan.adapter || '',
                providerLabel: plan.providerLabel || '',
                model: plan.model || '',
                voice: plan.voice || '',
                reason: plan.supported ? '' : (plan.reason || ''),
              },
              activePin: voiceCopilot.getActivePinChallenge(voiceSessionId, { member: voiceMember }),
              activeDraft: voiceCopilot.getActiveDraft(voiceSessionId, { member: voiceMember }),
            },
          }
        }

        if (method === 'POST' && pathname === '/api/voice/credentials') {
          const outcome = await voiceVault.upsertCredential(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }

        const voiceCredDeleteMatch = /^\/api\/voice\/credentials\/([^/]+)$/.exec(pathname)
        if (method === 'DELETE' && (pathname === '/api/voice/credentials' || voiceCredDeleteMatch)) {
          const targetId = voiceCredDeleteMatch
            ? decodeURIComponent(voiceCredDeleteMatch[1])
            : String(body?.id || urlObj.searchParams.get('id') || '').trim()
          const outcome = await voiceVault.deleteCredential(targetId)
          return { status: outcome.ok ? 200 : 404, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/credentials/activate') {
          const outcome = await voiceVault.activateCredential(body?.id || '')
          return { status: outcome.ok ? 200 : 404, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/profiles') {
          const outcome = await voiceVault.upsertProfile(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }

        const voiceProfileDeleteMatch = /^\/api\/voice\/profiles\/([^/]+)$/.exec(pathname)
        if (method === 'DELETE' && (pathname === '/api/voice/profiles' || voiceProfileDeleteMatch)) {
          const targetId = voiceProfileDeleteMatch
            ? decodeURIComponent(voiceProfileDeleteMatch[1])
            : String(body?.id || urlObj.searchParams.get('id') || '').trim()
          const outcome = await voiceVault.deleteProfile(targetId)
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/prefs') {
          const outcome = await voiceVault.updatePrefs(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/test') {
          const outcome = await voiceCopilot.testCredential(body || {})
          if (!outcome.ok) {
            const authHint = body?.draft?.authMode || (body?.draft?.appId ? 'appToken' : body?.credId ? 'saved' : 'apiKey')
            logger?.warn?.(
              `[voice] test failed provider=${outcome.provider || body?.draft?.provider || '?'} model=${outcome.model || ''} auth=${authHint} latency=${outcome.latencyMs ?? 0}ms err=${String(outcome.error || outcome.summary || '').slice(0, 260)}`,
            )
          }
          return { status: outcome.ok ? 200 : 502, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/models/fetch') {
          const outcome = await voiceCopilot.fetchProviderModels(body || {})
          return { status: outcome.ok ? 200 : 502, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/health-check') {
          const outcome = await voiceCopilot.runPipelineHealthCheck(body || {})
          return { status: 200, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/stt') {
          const sttBody = voiceMember
            ? { ...(body || {}), stageOverride: sanitizeMemberStageOverride(body?.stageOverride), member: voiceMember }
            : (body || {})
          const outcome = await voiceCopilot.runStt(sttBody)
          if (!outcome.ok) {
            logger?.warn?.(
              `[voice] stt failed provider=${outcome.provider || '?'} model=${outcome.model || ''} latency=${outcome.latencyMs ?? 0}ms err=${String(outcome.error || '').slice(0, 260)}`,
            )
          } else {
            logger?.info?.(
              `[voice] stt ok provider=${outcome.provider || '?'} silence=${outcome.silence ? 1 : 0} len=${String(outcome.text || '').length} text=${JSON.stringify(String(outcome.text || '').slice(0, 40))} ms=${outcome.latencyMs ?? 0}`,
            )
          }
          return { status: outcome.ok ? 200 : 502, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/turn') {
          const { stageOverride: _dropMemberStage, credOverride: _dropMemberCred, ...safeBaseTurn } = body || {}
          const turnBody = voiceMember
            ? { ...safeBaseTurn, stageOverride: null, skipTaskConfirm: false, member: voiceMember }
            : (body || {})
          const outcome = await voiceCopilot.runBrainTurn(turnBody)
          if (!outcome.ok) {
            logger?.warn?.(
              `[voice] turn failed provider=${outcome.provider || '?'} model=${outcome.model || ''} latency=${outcome.latencyMs ?? 0}ms err=${String(outcome.error || '').slice(0, 260)}`,
            )
          } else {
            logger?.info?.(
              `[voice] turn ok text=${JSON.stringify(String(outcome.userText || '').slice(0, 48))} action=${outcome.action?.type || 'none'} exec=${outcome.execution?.executed ? 1 : 0} pin=${outcome.execution?.requiresPin ? 1 : 0} code=${outcome.action?.code || outcome.execution?.approval?.code || '-'} ms=${outcome.latencyMs ?? 0}`,
            )
          }
          return { status: outcome.ok ? 200 : 502, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/tts') {
          // Never allow HTTP callers to bypass VoiceVault via internal `credOverride` (SSRF protection)
          const { credOverride: _dropCredOverride, ...cleanTtsReq } = body || {}
          const ttsBody = voiceMember
            ? { ...cleanTtsReq, stageOverride: sanitizeMemberStageOverride(cleanTtsReq.stageOverride) }
            : cleanTtsReq
          const outcome = await voiceCopilot.runTts(ttsBody)
          if (!outcome.ok) {
            logger?.warn?.(
              `[voice] tts failed provider=${outcome.provider || '?'} model=${outcome.model || ''} latency=${outcome.latencyMs ?? 0}ms err=${String(outcome.error || '').slice(0, 260)}`,
            )
          }
          return { status: outcome.ok ? 200 : 502, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/briefing') {
          const briefBody = voiceMember ? { ...(body || {}), member: voiceMember } : (body || {})
          const outcome = await voiceCopilot.buildProactiveBriefing(briefBody)
          return { status: outcome.ok ? 200 : 404, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/siri-action') {
          const siriBody = voiceMember ? { ...(body || {}), member: voiceMember } : (body || {})
          const outcome = await voiceCopilot.handleSiriAction(siriBody)
          logger?.info?.(
            `[voice-siri] action=${String(body?.action || 'reply')} text=${JSON.stringify(String(body?.text || '').slice(0, 60))} code=${outcome?.code || String(body?.code || '-')} exec=${outcome?.executed ? 1 : 0} ok=${outcome?.ok ? 1 : 0} ms=${outcome?.latencyMs ?? 0}`,
          )
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }

        if (method === 'POST' && pathname === '/api/voice/diag') {
          const nowMs = hub.now ? hub.now() : Date.now()
          const rawEvents = Array.isArray(body?.events) ? body.events.slice(-20) : [body || {}]
          let recorded = 0
          for (const item of rawEvents) {
            if (!item || typeof item !== 'object') continue
            const entry = {
              at: Number(item.at) || nowMs,
              receivedAt: nowMs,
              source: String(item.source || 'ios-native').slice(0, 32),
              event: String(item.event || 'log').slice(0, 64),
              appState: String(item.appState || '').slice(0, 24),
              detail: String(item.detail || '').slice(0, 320),
              ...(item.osStatus !== undefined && item.osStatus !== null ? { osStatus: Number(item.osStatus) || 0 } : {}),
              ...(item.latencyMs !== undefined && item.latencyMs !== null ? { latencyMs: Math.max(0, Math.round(Number(item.latencyMs) || 0)) } : {}),
              ...(item.version ? { version: String(item.version).slice(0, 24) } : {}),
            }
            voiceDiagEvents.push(entry)
            recorded += 1
            logger?.info?.(
              `[voice-diag] src=${entry.source} ev=${entry.event} state=${entry.appState || '-'} osStatus=${entry.osStatus ?? '-'} ms=${entry.latencyMs ?? '-'} ${entry.detail}`,
            )
          }
          while (voiceDiagEvents.length > VOICE_DIAG_MAX_EVENTS) {
            voiceDiagEvents.shift()
          }
          return { status: 200, json: { ok: true, recorded, total: voiceDiagEvents.length } }
        }

        if (method === 'GET' && pathname === '/api/voice/diag') {
          const limit = Math.max(1, Math.min(VOICE_DIAG_MAX_EVENTS, Number(urlObj.searchParams.get('limit')) || 60))
          return {
            status: 200,
            json: {
              ok: true,
              total: voiceDiagEvents.length,
              events: voiceDiagEvents.slice(-limit),
            },
          }
        }

        if (method === 'POST' && pathname === '/api/voice/pin/clear') {
          const scopedPinSid = voiceCopilot._scopeVoiceSessionId(body?.sessionId || 'default', voiceMember)
          voiceCopilot.pinStore.clear(scopedPinSid)
          return { status: 200, json: { ok: true } }
        }

        if (method === 'POST' && pathname === '/api/voice/draft/action') {
          const draftBody = voiceMember ? { ...(body || {}), member: voiceMember } : (body || {})
          const outcome = voiceCopilot.resolveDraftAction(draftBody)
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }
      }

      // Lightweight anomaly-only mobile performance & unexpected reload telemetry (Admin only; zero traffic when smooth)
      if (pathname === '/api/perf/diag') {
        if (callerAuth.isMember) {
          return { status: 403, json: { ok: false, code: 'ADMIN_ONLY', error: '该操作仅限管理员执行' } }
        }
        if (method === 'POST') {
          const nowMs = hub.now ? hub.now() : Date.now()
          const rawEvents = Array.isArray(body?.events) ? body.events.slice(-10) : [body || {}]
          let recorded = 0
          for (const item of rawEvents) {
            if (!item || typeof item !== 'object') continue
            const entry = {
              at: Number(item.at) || nowMs,
              receivedAt: nowMs,
              source: String(item.source || 'web').slice(0, 32),
              event: String(item.event || 'perf').slice(0, 64),
              detail: String(item.detail || '').slice(0, 320),
              ...(item.navType ? { navType: String(item.navType).slice(0, 24) } : {}),
              ...(item.maxFrameMs !== undefined && item.maxFrameMs !== null ? { maxFrameMs: Math.max(0, Math.round(Number(item.maxFrameMs) || 0)) } : {}),
              ...(item.drops50 !== undefined && item.drops50 !== null ? { drops50: Math.max(0, Math.round(Number(item.drops50) || 0)) } : {}),
              ...(item.drops80 !== undefined && item.drops80 !== null ? { drops80: Math.max(0, Math.round(Number(item.drops80) || 0)) } : {}),
              ...(item.version ? { version: String(item.version).slice(0, 24) } : {}),
            }
            perfDiagEvents.push(entry)
            recorded += 1
            logger?.info?.(
              `[perf-diag] src=${entry.source} ev=${entry.event} maxMs=${entry.maxFrameMs ?? '-'} d50=${entry.drops50 ?? '-'} d80=${entry.drops80 ?? '-'} build=${entry.version || '-'} ${entry.detail}`,
            )
          }
          while (perfDiagEvents.length > PERF_DIAG_MAX_EVENTS) {
            perfDiagEvents.shift()
          }
          return { status: 200, json: { ok: true, recorded, total: perfDiagEvents.length } }
        }
        if (method === 'GET') {
          const limit = Math.max(1, Math.min(PERF_DIAG_MAX_EVENTS, Number(urlObj.searchParams.get('limit')) || 60))
          return {
            status: 200,
            json: {
              ok: true,
              total: perfDiagEvents.length,
              events: perfDiagEvents.slice(-limit),
            },
          }
        }
      }

      // Built-in Native Multi-Host Relay APIs (strictly behind Owner/Admin HUB_TOKEN; zero impact when idle)
      if (pathname.startsWith('/api/relay/')) {
        if (callerAuth.isMember) {
          return { status: 403, json: { ok: false, code: 'ADMIN_ONLY', error: '该操作仅限管理员执行' } }
        }
        return await handleRelayApiRequest({
          method,
          pathname,
          urlObj,
          body,
          relayEngine: nativeRelay,
          voiceCopilot,
          hub,
        })
      }

      // Optional plug-and-play External Reply-Slot Plugin APIs (strictly behind admin HUB_TOKEN; zero impact when off)
      if (pathname.startsWith('/api/copilot/')) {
        if (method === 'GET' && pathname === '/api/copilot/config') {
          return {
            status: 200,
            json: {
              ok: true,
              config: goalCopilot.getConfig(),
              plugins: goalCopilot.listPlugins(),
            },
          }
        }
        if (method === 'POST' && pathname === '/api/copilot/config') {
          const outcome = goalCopilot.updateConfig(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }
        if (method === 'GET' && pathname === '/api/copilot/plugins') {
          return { status: 200, json: { ok: true, plugins: goalCopilot.listPlugins() } }
        }
        if (method === 'POST' && pathname === '/api/copilot/plugins') {
          const outcome = goalCopilot.upsertPlugin(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }
        const pluginRotateMatch =
          method === 'POST' ? /^\/api\/copilot\/plugins\/([^/]+)\/rotate-token$/.exec(pathname) : null
        if (pluginRotateMatch) {
          const outcome = goalCopilot.rotateInboundToken(decodeURIComponent(pluginRotateMatch[1]))
          return { status: outcome.ok ? 200 : 404, json: outcome }
        }
        const pluginDeleteMatch =
          method === 'DELETE' ? /^\/api\/copilot\/plugins\/([^/]+)$/.exec(pathname) : null
        if (pluginDeleteMatch) {
          const outcome = goalCopilot.deletePlugin(decodeURIComponent(pluginDeleteMatch[1]))
          return { status: outcome.ok ? 200 : 404, json: outcome }
        }
        if (method === 'GET' && pathname === '/api/copilot/health') {
          const overrideUrl = urlObj.searchParams.get('url') || ''
          const pluginId = urlObj.searchParams.get('pluginId') || ''
          const outcome = await goalCopilot.checkHealth(overrideUrl, { pluginId })
          return { status: 200, json: outcome }
        }
        if (method === 'GET' && pathname === '/api/copilot/panel') {
          const outcome = goalCopilot.getCachedPanel({
            hostId: urlObj.searchParams.get('hostId') || 'local',
            agentId: urlObj.searchParams.get('agentId') || '',
            pluginId: urlObj.searchParams.get('pluginId') || '',
          })
          return { status: 200, json: outcome }
        }
        if (method === 'POST' && pathname === '/api/copilot/panel/stream') {
          return await goalCopilot.streamPanel({ ...(body || {}), signal })
        }
        if (method === 'POST' && pathname === '/api/copilot/action') {
          const outcome = await goalCopilot.runAction(body || {})
          return { status: outcome.ok ? 200 : 400, json: outcome }
        }
      }

      // Generic Edge / Lite Device API (FoloToy AI Passport, ESP32 badges, Watch/Shortcuts, Stream Deck)
      if (pathname.startsWith('/api/device/')) {
        const curDevice = getAuthenticatedDevice(headers, urlObj)
        const deviceSessionId = `device:${String(body?.sessionId || urlObj.searchParams.get('sessionId') || curDevice?.id || 'default').slice(0, 48)}`

        if (method === 'GET' && pathname === '/api/device/setup-info') {
          const safeHost = /^[a-zA-Z0-9._:-]+$/.test(urlObj.host) ? urlObj.host : ''
          const reqOrigin = safeHost ? `${urlObj.protocol}//${safeHost}` : ''
          const addrInfo = typeof server?.address === 'function' ? server.address() : null
          const listenPort = addrInfo && typeof addrInfo === 'object' ? Number(addrInfo.port) || 0 : 0
          return {
            status: 200,
            json: buildDeviceSetupInfo(hub, {
              reqOrigin,
              listenPort,
              nowMs: hub.now ? hub.now() : Date.now(),
            }),
          }
        }

        if (method === 'POST' && pathname === '/api/device/mint-token') {
          if (!expectedToken) {
            return {
              status: 200,
              json: {
                ok: true,
                token: '',
                noAuthRequired: true,
                deviceName: String(body?.deviceName || 'FoloToy AI Passport').slice(0, 40),
              },
            }
          }
          const reg = hub.registerTrustedDevice({
            deviceId: String(body?.deviceId || '').trim(),
            name: String(body?.deviceName || 'FoloToy AI Passport').trim().slice(0, 40) || 'FoloToy AI Passport',
            userAgent: 'FoloToy-AI-Passport/1.0',
            ip: reqClientIp,
            scope: 'device',
          })
          return {
            status: 200,
            json: {
              ok: true,
              token: reg.deviceToken,
              deviceId: reg.device.id,
              deviceName: reg.device.name,
            },
          }
        }

        if (method === 'GET' && pathname === '/api/device/digest') {
          const nowMs = hub.now ? hub.now() : Date.now()
          recordDeviceSeen({
            ip: reqClientIp,
            deviceId: curDevice?.id || '',
            deviceName: curDevice?.name || 'FoloToy AI Passport',
            nowMs,
          })
          await voiceVault.init()
          const digest = buildDeviceDigest(hub, {
            maxApprovals: urlObj.searchParams.get('maxApprovals'),
            maxTasks: urlObj.searchParams.get('maxTasks'),
            since: urlObj.searchParams.get('since') || '',
            activeHostId: urlObj.searchParams.get('hostId') || '',
            activeSessionId: urlObj.searchParams.get('agentId') || '',
            lang: urlObj.searchParams.get('lang') || 'zh',
            voiceCopilot,
            nowMs,
          })
          return { status: 200, json: digest }
        }

        if (method === 'POST' && pathname === '/api/device/action') {
          await voiceVault.init()
          return executeDeviceAction(hub, voiceCopilot, body || {}, { deviceSessionId })
        }

        if (method === 'POST' && pathname === '/api/device/voice-turn') {
          await voiceVault.init()
          const ct = String(headers?.['content-type'] ?? headers?.['Content-Type'] ?? '')
          return await handleDeviceVoiceTurn(hub, voiceCopilot, {
            rawBuffer,
            contentType: ct,
            body: body || {},
            query: urlObj.searchParams,
            deviceSessionId,
          })
        }

        if ((method === 'GET' || method === 'POST') && pathname === '/api/device/tts-pcm') {
          await voiceVault.init()
          const text = method === 'POST' ? body?.text : urlObj.searchParams.get('text')
          const briefingSlot = method === 'POST' ? body?.briefingSlot : urlObj.searchParams.get('slot')
          const sampleRate = method === 'POST' ? body?.sampleRate : urlObj.searchParams.get('rate')
          const profileId = method === 'POST' ? body?.profileId : urlObj.searchParams.get('profileId')
          const lang = method === 'POST' ? body?.lang : urlObj.searchParams.get('lang')
          return await handleDeviceTtsPcm(hub, voiceCopilot, {
            text: text || '',
            briefingSlot: Number(briefingSlot) || 0,
            sampleRate: Number(sampleRate) || 16000,
            profileId: profileId || '',
            lang: lang || 'zh',
          })
        }
      }

      // Real-time Security & Intrusion Monitor endpoints (strictly behind admin HUB_TOKEN)
      if (method === 'GET' && pathname === '/api/security/events') {
        return {
          status: 200,
          json: {
            ok: true,
            securitySummary: hub.getSecuritySummary(),
          },
        }
      }

      if (method === 'POST' && pathname === '/api/security/clear') {
        return {
          status: 200,
          json: hub.clearSecurityEvents(),
        }
      }

      if (method === 'POST' && pathname === '/api/security/test-alert') {
        const out = hub.recordSecurityEvent({
          kind: 'forged_host_token',
          severity: 'high',
          ip: reqClientIp,
          method: 'POST',
          path: '/api/security/test-alert',
          status: 401,
          detail: '手动触发的安全入侵告警演练',
          pushImmediately: true,
        })
        return {
          status: 200,
          json: { ok: true, ...out, securitySummary: hub.getSecuritySummary() },
        }
      }

      if (method === 'POST' && pathname === '/api/security/device-approval') {
        const curDev = getAuthenticatedDevice(headers, urlObj)
        const outcome = hub.setDeviceApprovalEnabled(Boolean(body?.enabled), {
          deviceId: curDev?.id || body?.deviceId || headers['x-device-id'] || '',
          name: body?.deviceName || headers['x-device-name'] || curDev?.name || '我的信任手机',
          userAgent: headers['user-agent'] || '',
          ip: reqClientIp,
        })
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/security/device-login/decide') {
        const outcome = hub.decidePendingDeviceLogin(body?.requestId || '', body?.allow !== false)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/security/devices/revoke') {
        const outcome = hub.revokeTrustedDevice(body?.deviceId || '')
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/security/host-join/decide') {
        const outcome = hub.decidePendingHostJoin(body?.hostId || '', body?.allow !== false)
        return { status: outcome.ok ? 200 : 404, json: outcome }
      }

      // SSE fallback for in-memory fetchAdapter testing
      if (method === 'GET' && pathname === '/api/events') {
        const sseState = callerAuth.isMember
          ? hub.getFullStateForMember(callerAuth.member)
          : hub.getFullState()
        return {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
          body: `event: state\ndata: ${JSON.stringify({ ok: true, ...sseState })}\n\n`,
        }
      }

      // Self-hosted WebRTC Signaling & TURN Credentials (strictly scoped by authenticated host identity)
      if (method === 'POST' && pathname === '/api/v1/signaling') {
        const safePayload = sharedAuth.isAdmin
          ? body
          : { ...body, fromId: sharedAuth.authHostId }
        const outcome = hub.postSignalingMessage(safePayload)
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      const sigPullMatch = /^\/api\/v1\/signaling\/([^/]+)$/.exec(pathname)
      if (method === 'GET' && sigPullMatch) {
        const targetId = decodeURIComponent(sigPullMatch[1])
        if (!sharedAuth.isAdmin && targetId !== sharedAuth.authHostId) {
          return { status: 403, json: { ok: false, error: 'Forbidden: host can only read its own signaling mailbox' } }
        }
        return { status: 200, json: hub.pullSignalingMessages(targetId) }
      }

      if ((method === 'GET' || method === 'POST') && pathname === '/api/v1/turn/credentials') {
        const ttlOverride = body && typeof body === 'object' && body.ttlSeconds !== undefined
          ? { ttlSeconds: body.ttlSeconds }
          : {}
        return { status: 200, json: hub.getTurnCredentials(ttlOverride) }
      }

      // Host/Admin-authenticated MCP phone notification endpoint (never callable by members or unauthenticated callers)
      if (method === 'POST' && pathname === '/api/mcp/notify') {
        const callerKey = sharedAuth.isAdmin ? 'admin' : `host:${sharedAuth.authHostId}`
        const nowMs = Date.now()
        const bucket = mcpNotifyRateBuckets.get(callerKey) || []
        const recent = bucket.filter(ts => nowMs - ts < 60_000)
        if (recent.length >= 20) {
          mcpNotifyRateBuckets.set(callerKey, recent)
          return {
            status: 429,
            json: { ok: false, error: 'MCP notification rate limit exceeded (max 20/min)' },
          }
        }
        recent.push(nowMs)
        mcpNotifyRateBuckets.set(callerKey, recent)

        const rawTitle = String(body?.title || '').trim().slice(0, 120)
        const rawBody = String(body?.body || '').trim().slice(0, 500)
        if (!rawTitle || !rawBody) {
          return { status: 400, json: { ok: false, error: 'title and body are required' } }
        }
        const severity = String(body?.severity || 'info').trim().toLowerCase()
        const prefixMap = { success: '✅ ', warning: '⚠️ ', error: '🚨 ', info: '' }
        const prefix = prefixMap[severity] || ''
        const title = prefix && !rawTitle.startsWith(prefix.trim()) ? `${prefix}${rawTitle}`.slice(0, 120) : rawTitle
        const rawUrl = String(body?.url || '/').trim()
        const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl.slice(0, 260) : '/'
        const targetHostId = sharedAuth.isAdmin
          ? String(body?.hostId || hub.activeHostId || '').trim().slice(0, 64)
          : sharedAuth.authHostId
        const outcome = await hub.broadcastWebPush({
          title,
          body: rawBody,
          tag: String(body?.tag || `mcp-notify-${targetHostId || 'hub'}`).slice(0, 64),
          badgeCount: 1,
          data: {
            type: 'mcp_notify',
            severity,
            hostId: targetHostId,
            url: safeUrl,
          },
        })
        return { status: 200, json: outcome }
      }

      // Self-hosted E2EE Conversation Share API (replaces go.dshtui.com/api/shares)
      if (method === 'POST' && pathname === '/api/shares') {
        const safeShareBody = sharedAuth.isAdmin
          ? body
          : { ...body, hostId: sharedAuth.authHostId }
        const share = hub.createShare(safeShareBody)
        return { status: 200, json: { ok: true, share } }
      }

      if (method === 'GET' && pathname === '/api/shares') {
        return { status: 200, json: { ok: true, shares: hub.listShares() } }
      }

      const shareItemMatch = /^\/api\/shares\/([^/]+)$/.exec(pathname)
      if (method === 'GET' && shareItemMatch) {
        const shareId = decodeURIComponent(shareItemMatch[1])
        const share = hub.getShare(shareId)
        if (!share) return { status: 404, json: { ok: false, error: 'Share not found' } }
        return { status: 200, json: { ok: true, share } }
      }
      if (method === 'DELETE' && shareItemMatch) {
        const shareId = decodeURIComponent(shareItemMatch[1])
        return { status: 200, json: hub.deleteShare(shareId) }
      }

      if (method === 'POST' && pathname === '/api/migrate') {
        const outcome = hub.startMigration(body)
        return { status: outcome.ok ? 200 : 400, json: outcome }
      }

      if (method === 'POST' && pathname === '/api/snapshots') {
        const snapshot = hub.addSnapshot({
          ...body,
          authHostId: sharedAuth.isAdmin ? '' : sharedAuth.authHostId,
        })
        return { status: 200, json: { ok: true, snapshot } }
      }

      const snapDownloadMatch = /^\/api\/snapshots\/([^/]+)\/download$/.exec(pathname)
      if (method === 'GET' && snapDownloadMatch) {
        const snapshotId = decodeURIComponent(snapDownloadMatch[1])
        const snap = hub.getSnapshot(snapshotId)
        if (!snap) return { status: 404, json: { ok: false, error: 'Snapshot not found' } }
        if (!sharedAuth.isAdmin) {
          const isOwner = snap.meta?.hostId && snap.meta.hostId === sharedAuth.authHostId
          const isMigrationTarget = [...(hub.migrations?.values?.() || [])].some(
            job => job?.snapshotId === snapshotId && job?.targetHostId === sharedAuth.authHostId,
          )
          if (!isOwner && !isMigrationTarget) {
            return { status: 403, json: { ok: false, error: 'Forbidden: snapshot belongs to another host' } }
          }
        }
        const buf = Buffer.from(snap.dataBase64, 'base64')
        return {
          status: 200,
          headers: {
            'content-type': 'application/gzip',
            'content-length': String(buf.length),
            'content-disposition': `attachment; filename="${snapshotId}.dshsnap.gz"`,
            'x-content-type-options': 'nosniff',
          },
          buffer: buf,
        }
      }

      const snapDeleteMatch = /^\/api\/snapshots\/([^/]+)$/.exec(pathname)
      if (method === 'DELETE' && snapDeleteMatch) {
        const snapshotId = decodeURIComponent(snapDeleteMatch[1])
        return { status: 200, json: hub.deleteSnapshot(snapshotId) }
      }

      return { status: 404, json: { ok: false, error: 'Not found' } }
    }

    return { status: 404, json: { ok: false, error: 'Not found' } }
  }

  const server = createServer(async (req, res) => {
    req.on('error', () => { })
    res.on('error', () => { })
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
      if (req.method === 'GET' && urlObj.pathname === '/api/events') {
        const sseCaller = resolveCallerAuth(req.headers, urlObj)
        const isAdminReq = sseCaller.isAdmin
        const isMemberReq = sseCaller.isMember
        const sseMemberId = sseCaller.memberId
        const requestedHostId = String(urlObj.searchParams.get('hostId') || '').trim()
        const isHostModeRequested =
          !isMemberReq &&
          (
            urlObj.searchParams.get('mode') === 'host' ||
            /^node\b/i.test(String(req.headers['user-agent'] || ''))
          )

        let isHostMode = isHostModeRequested
        let watchHostId = requestedHostId
        if (!isAdminReq && !isMemberReq) {
          const candidateToken = extractCandidateToken(req.headers, urlObj)
          const authHostId = hub.resolveAuthenticatedHostId(candidateToken, requestedHostId)
          // Host tokens may NEVER subscribe to the admin full-state SSE stream (which includes
          // mediaTicket, enrollment code, and all connected hosts). They may ONLY open mode=host
          // strictly scoped to their own hostId.
          if (!isHostModeRequested || !authHostId) {
            const sseClientIp = resolveClientIp(req.headers, req.socket?.remoteAddress || '', {
              ...(trustProxy !== undefined ? { trustProxy } : {}),
            })
            if (checkApiAuthRateLimited(sseClientIp)) {
              await sendJson(
                res,
                429,
                { ok: false, error: '请求失败次数过多，请 1 分钟后再试', rateLimited: true },
                req.headers,
              )
              return
            }
            recordApiAuthFailure(sseClientIp)
            const isForgedHost = /^hst_/i.test(candidateToken)
            hub.recordSecurityEvent?.({
              kind: isForgedHost ? 'forged_host_token' : 'unauth_api_scan',
              ip: sseClientIp,
              method: 'GET',
              path: `${urlObj.pathname}${urlObj.search || ''}`,
              status: 401,
              detail: isForgedHost ? 'SSE 事件流收到伪造或已吊销的 hst_ 令牌' : '未授权订阅 /api/events',
            })
            await sendJson(
              res,
              401,
              {
                ok: false,
                error: 'Unauthorized: valid HUB_TOKEN required (or mode=host with matching Host Token)',
                authRequired: true,
              },
              req.headers,
            )
            return
          }
          isHostMode = true
          watchHostId = authHostId
        }

        if (isHostMode) {
          req.socket?.setNoDelay?.(true)
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            'x-accel-buffering': 'no',
            connection: 'keep-alive',
          })
          res.flushHeaders?.()
          let closed = false
          const safeWrite = chunk => {
            if (closed || res.writableEnded || res.destroyed) return
            try {
              res.write(chunk)
            } catch { }
          }
          safeWrite('retry: 1000\n\n')
          const sendHostWake = (targetHostId = '') => {
            const nowMs = Date.now()
            const hostsLite = [...hub.hosts.values()]
              .filter(h => !targetHostId || h.hostId === targetHostId)
              .map(h => ({
                hostId: h.hostId,
                pendingCommandsCount: (h.commands || []).filter(
                  c => !c?.deliveredAt || nowMs - c.deliveredAt >= 6_000,
                ).length,
              }))
            safeWrite(`event: state\ndata: ${JSON.stringify({ ok: true, mode: 'host', hosts: hostsLite })}\n\n`)
          }
          sendHostWake(watchHostId)
          const unsubscribe = hub.onHostCommand(cmdHostId => {
            if (!watchHostId || cmdHostId === watchHostId) {
              sendHostWake(cmdHostId)
            }
          })
          const unsubFs = hub.onHostFsRequest((fsHostId, fsReq) => {
            if (!watchHostId || fsHostId === watchHostId) {
              safeWrite(`event: fs_req\ndata: ${JSON.stringify(fsReq)}\n\n`)
            }
          })
          const unsubFsAbort = hub.onHostFsAbort((fsHostId, abortInfo) => {
            if (!watchHostId || fsHostId === watchHostId) {
              safeWrite(`event: fs_abort\ndata: ${JSON.stringify(abortInfo)}\n\n`)
            }
          })
          const keepAlive = setInterval(() => {
            safeWrite(`event: ping\ndata: {"ts":${Date.now()}}\n\n`)
          }, 20_000)
          keepAlive.unref?.()
          const cleanupHostSse = () => {
            if (closed) return
            closed = true
            clearInterval(keepAlive)
            if (rotateTimer) clearTimeout(rotateTimer)
            unsubscribe()
            unsubFs()
            unsubFsAbort()
          }
          const rotateTimer =
            sseMaxLifetimeMs > 0
              ? setTimeout(() => {
                safeWrite(`event: rotate\ndata: {"reason":"max_lifetime","ts":${Date.now()}}\n\n`)
                cleanupHostSse()
                try {
                  res.end()
                } catch { }
              }, sseMaxLifetimeMs)
              : null
          rotateTimer?.unref?.()
          req.on('close', cleanupHostSse)
          return
        }

        // Enforce SSE connection pool quotas BEFORE sending 200 headers (never causes ERR_HTTP_HEADERS_SENT),
        // keeping member quotas strictly isolated from Admin SSE capacity.
        if (isMemberReq) {
          const curMemberStreams = activeMemberSseCounts.get(sseMemberId) || 0
          if (curMemberStreams >= MAX_MEMBER_SSE_PER_MEMBER || activeTotalMemberSseCount >= MAX_TOTAL_MEMBER_SSE_STREAMS) {
            await sendJson(res, 503, { ok: false, error: 'Too many active member SSE connections' }, req.headers)
            return
          }
          activeMemberSseCounts.set(sseMemberId, curMemberStreams + 1)
          activeTotalMemberSseCount += 1
        } else {
          if (activeAdminSseCount >= MAX_ADMIN_SSE_STREAMS) {
            await sendJson(res, 503, { ok: false, error: 'Too many active SSE connections' }, req.headers)
            return
          }
          activeAdminSseCount += 1
        }

        req.socket?.setNoDelay?.(true)
        // Never apply content-encoding: gzip on text/event-stream: CDN / mobile HTTP/2 proxies buffer
        // small gzip-compressed SSE frames (~200B state_delta) for several seconds until more bytes arrive!
        const outStream = res
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-store, no-transform',
          'x-accel-buffering': 'no',
          connection: 'keep-alive',
        })
        res.flushHeaders?.()
        let closed = false
        let lastSsePushAt = 0
        let pendingSseTimer = null
        const safeWrite = chunk => {
          if (closed || res.writableEnded || res.destroyed) return
          try {
            outStream.write(chunk)
          } catch { }
        }
        safeWrite('retry: 1000\n\n')
        const wantDelta = urlObj.searchParams.get('delta') === '1'
        const wantGranularTasks = wantDelta && urlObj.searchParams.get('tp') === '1'
        const wantResyncSignal = wantDelta && urlObj.searchParams.get('resync') === '1'
        const useLite = urlObj.searchParams.get('lite') === '1'
        const clientSeq = Number(urlObj.searchParams.get('seq') || 0)
        const clientBootId = String(urlObj.searchParams.get('boot') || '').trim()
        const serverBootId = String(hub.serverBootId || '').trim()
        const bootJsonSuffix = serverBootId ? `,"serverBootId":${JSON.stringify(serverBootId)}` : ''
        const getEventState = () => {
          if (isMemberReq) {
            const freshMem = hub.getActiveMember?.(sseMemberId)
            if (!freshMem) return null
            return hub.getFullStateForMember(freshMem, { lite: useLite })
          }
          return hub.getFullState({ lite: useLite })
        }
        const computeDigestForConn = st => {
          if (isMemberReq) {
            const d = captureStateDigest(st)
            rememberMemberServedStateDigest(sseMemberId, d, { lite: useLite, isDigest: true })
            return d
          }
          return getOrComputeStateDigest(st, { lite: useLite })
        }
        let prevDigest = null
        let cleanupClientSse = () => {}
        const disconnectRevokedMember = (reason = 'member_revoked') => {
          if (closed) return
          safeWrite(`event: auth_revoked\ndata: ${JSON.stringify({ reason, ts: Date.now() })}\n\n`)
          cleanupClientSse()
          try { res.end() } catch { }
        }
        const sendEvent = stateData => {
          if (!stateData) {
            if (isMemberReq) disconnectRevokedMember('member_revoked')
            return
          }
          lastSsePushAt = Date.now()
          if (wantDelta) {
            prevDigest = computeDigestForConn(stateData)
          }
          safeWrite(`event: state\ndata: ${JSON.stringify({ ok: true, ...stateData })}\n\n`)
        }
        const sendStateOrDelta = stateData => {
          if (!stateData) {
            if (isMemberReq) disconnectRevokedMember('member_revoked')
            return
          }
          if (!wantDelta || !prevDigest) {
            sendEvent(stateData)
            return
          }
          const sharedNextDigest = computeDigestForConn(stateData)
          const { hasChanges, hasStructuralChanges, delta, nextDigest } = buildStateDelta(prevDigest, stateData, {
            granularTasks: wantGranularTasks,
            nextDigest: sharedNextDigest,
          })
          // For members, ignore global stateSeq bumps caused solely by Admin/other-member activity:
          // do NOT ship empty deltas and keep prevDigest anchored so keepAlive ping matches client seq.
          if (isMemberReq && !hasStructuralChanges) return
          prevDigest = nextDigest
          if (!hasChanges || !delta) return
          lastSsePushAt = Date.now()
          safeWrite(`event: state_delta\ndata: ${JSON.stringify({ ok: true, ...delta })}\n\n`)
        }
        if (urlObj.searchParams.get('initial') === '0') {
          if (wantDelta) {
            const curState = getEventState()
            if (!curState) {
              disconnectRevokedMember('member_revoked')
              return
            }
            const bootMismatch = Boolean(clientBootId && serverBootId && clientBootId !== serverBootId)
            if (bootMismatch) {
              if (isMemberReq) {
                sendEvent(curState)
              } else if (wantResyncSignal) {
                prevDigest = computeDigestForConn(curState)
                safeWrite(
                  `event: resync\ndata: {"reason":"boot_mismatch","clientSeq":${clientSeq},"stateSeq":${Number(curState.stateSeq) || 0}${bootJsonSuffix},"ts":${Date.now()}}\n\n`,
                )
              } else {
                sendEvent(curState)
              }
            } else if (clientSeq > 0 && clientSeq !== curState.stateSeq) {
              const cachedClientDigest = isMemberReq
                ? lookupMemberServedStateDigest(sseMemberId, clientSeq, { lite: useLite })
                : lookupServedStateDigest(clientSeq, { lite: useLite })
              let sentCatchupDelta = false
              if (cachedClientDigest) {
                const sharedNextDigest = computeDigestForConn(curState)
                const catchup = buildStateDelta(cachedClientDigest, curState, {
                  granularTasks: wantGranularTasks,
                  nextDigest: sharedNextDigest,
                })
                if (isMemberReq && !catchup.hasStructuralChanges) {
                  // Only admin/other-tenant seq advanced since member fetched /api/state; anchor without resync!
                  prevDigest = cachedClientDigest
                  safeWrite(
                    `event: ping\ndata: {"ts":${Date.now()},"stateSeq":${Number(cachedClientDigest.stateSeq) || clientSeq}${bootJsonSuffix}}\n\n`,
                  )
                  sentCatchupDelta = true
                } else if (catchup.hasChanges && catchup.delta) {
                  const catchupPayload = JSON.stringify({ ok: true, ...catchup.delta })
                  if (!wantResyncSignal || Buffer.byteLength(catchupPayload, 'utf8') <= 65_536) {
                    prevDigest = catchup.nextDigest
                    lastSsePushAt = Date.now()
                    safeWrite(`event: state_delta\ndata: ${catchupPayload}\n\n`)
                    sentCatchupDelta = true
                  }
                }
              }
              if (!sentCatchupDelta) {
                if (isMemberReq) {
                  // Push a single member state frame in-place instead of emitting `resync` so admin host
                  // heartbeats can NEVER trap member clients in a resync -> fetchState -> reconnect loop.
                  sendEvent(curState)
                } else if (wantResyncSignal) {
                  prevDigest = computeDigestForConn(curState)
                  safeWrite(
                    `event: resync\ndata: {"reason":"seq_gap","clientSeq":${clientSeq},"stateSeq":${Number(curState.stateSeq) || 0}${bootJsonSuffix},"ts":${Date.now()}}\n\n`,
                  )
                } else {
                  sendEvent(curState)
                }
              }
            } else {
              prevDigest = computeDigestForConn(curState)
              safeWrite(
                `event: ping\ndata: {"ts":${Date.now()},"stateSeq":${Number(curState.stateSeq) || 0}${bootJsonSuffix}}\n\n`,
              )
            }
          } else {
            safeWrite(`event: ping\ndata: {"ts":${Date.now()}}\n\n`)
          }
        } else {
          sendEvent(getEventState())
        }
        const flushLatestState = () => {
          pendingSseTimer = null
          if (closed || res.writableEnded || res.destroyed) return
          sendStateOrDelta(getEventState())
        }
        const unregMemberDisconnect = isMemberReq
          ? hub.registerMemberSseDisconnector(sseMemberId, disconnectRevokedMember)
          : () => {}
        const unsubscribe = hub.onStateChange((evt, stateData) => {
          if (closed || res.writableEnded || res.destroyed) return
          const evtName = typeof evt === 'string' ? evt : String(evt?.type || '')
          const isApprovalUrgent = evtName === 'approval_urgent'
          const minGap = isApprovalUrgent
            ? 0
            : evtName === 'command_queued' ||
                evtName === 'command_cancelled' ||
                evtName === 'task_concluded' ||
                evtName === 'session_pinned'
              ? Math.min(30, sseMinIntervalMs)
              : sseMinIntervalMs
          if (isApprovalUrgent) {
            const targetState = (isMemberReq || useLite) ? getEventState() : (stateData || getEventState())
            if (!targetState) {
              if (isMemberReq) disconnectRevokedMember('member_revoked')
              return
            }
            const fastHosts = Array.isArray(targetState?.hosts)
              ? targetState.hosts.map(h => ({
                hostId: h?.hostId || '',
                approvals: Array.isArray(h?.bridgeState?.approvals) ? h.bridgeState.approvals : [],
              }))
              : []
            if (!isMemberReq || fastHosts.some(h => h.approvals.length > 0)) {
              safeWrite(
                `event: approval_fast\ndata: ${JSON.stringify({
                  ok: true,
                  stateSeq: Number(targetState?.stateSeq || hub.stateSeq || 0),
                  ts: Date.now(),
                  hosts: fastHosts,
                })}\n\n`,
              )
            }
          }
          const elapsed = Date.now() - lastSsePushAt
          if (minGap <= 0 || (elapsed >= minGap && !pendingSseTimer)) {
            if (pendingSseTimer) {
              clearTimeout(pendingSseTimer)
              pendingSseTimer = null
            }
            sendStateOrDelta((isMemberReq || useLite) ? getEventState() : (stateData || getEventState()))
            return
          }
          if (!pendingSseTimer) {
            const waitMs = Math.max(16, minGap - elapsed)
            pendingSseTimer = setTimeout(flushLatestState, waitMs)
            pendingSseTimer.unref?.()
          }
        }, { isMember: isMemberReq })
        const keepAlive = setInterval(() => {
          if (isMemberReq && !hub.getActiveMember?.(sseMemberId)) {
            disconnectRevokedMember('member_revoked')
            return
          }
          if (pendingSseTimer) {
            clearTimeout(pendingSseTimer)
            pendingSseTimer = null
            flushLatestState()
          } else if (!isMemberReq && wantDelta && prevDigest && Number(hub.stateSeq || 0) !== Number(prevDigest.stateSeq || 0)) {
            flushLatestState()
          }
          const pingSeq = wantDelta && prevDigest
            ? (Number(prevDigest.stateSeq) || 0)
            : (Number(hub.stateSeq) || 0)
          safeWrite(`event: ping\ndata: {"ts":${Date.now()},"stateSeq":${pingSeq}${bootJsonSuffix}}\n\n`)
        }, ssePingIntervalMs)
        keepAlive.unref?.()
        cleanupClientSse = () => {
          if (closed) return
          closed = true
          if (isMemberReq) {
            const prevCnt = activeMemberSseCounts.get(sseMemberId) || 0
            if (prevCnt <= 1) activeMemberSseCounts.delete(sseMemberId)
            else activeMemberSseCounts.set(sseMemberId, prevCnt - 1)
            activeTotalMemberSseCount = Math.max(0, activeTotalMemberSseCount - 1)
          } else {
            activeAdminSseCount = Math.max(0, activeAdminSseCount - 1)
          }
          clearInterval(keepAlive)
          if (pendingSseTimer) {
            clearTimeout(pendingSseTimer)
            pendingSseTimer = null
          }
          if (rotateTimer) clearTimeout(rotateTimer)
          unregMemberDisconnect()
          unsubscribe()
          if (outStream !== res) {
            try { outStream.end() } catch { }
          }
        }
        const rotateTimer =
          sseMaxLifetimeMs > 0
            ? setTimeout(() => {
              if (pendingSseTimer) {
                clearTimeout(pendingSseTimer)
                pendingSseTimer = null
              }
              if (wantDelta && prevDigest) {
                if (isMemberReq) {
                  rememberMemberServedStateDigest(sseMemberId, prevDigest, { lite: useLite, isDigest: true })
                } else {
                  rememberServedStateDigest(prevDigest, { lite: useLite, isDigest: true })
                }
              }
              safeWrite(`event: rotate\ndata: {"reason":"max_lifetime","ts":${Date.now()}}\n\n`)
              cleanupClientSse()
              try {
                outStream.end()
              } catch { }
            }, sseMaxLifetimeMs)
            : null
        rotateTimer?.unref?.()
        req.on('close', cleanupClientSse)
        return
      }

      const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
      const fsTunnelPathMatch =
        req.method === 'POST' ? /^\/api\/fs-tunnel\/([^/]+)$/.exec(urlObj.pathname) : null
      const isBinaryFsTunnel =
        Boolean(fsTunnelPathMatch) &&
        (contentType.includes('application/octet-stream') || Boolean(req.headers['x-fs-meta']))
      if (isBinaryFsTunnel) {
        const reqId = decodeURIComponent(fsTunnelPathMatch[1])
        const rawMetaHeader = String(req.headers['x-fs-meta'] ?? '').trim()
        let meta = {}
        if (rawMetaHeader) {
          try {
            meta = JSON.parse(Buffer.from(rawMetaHeader, 'base64url').toString('utf8'))
          } catch {
            req.resume()
            await sendJson(res, 400, { ok: false, error: 'Invalid x-fs-meta header' }, req.headers)
            return
          }
        }
        const targetHostId = String(meta?.hostId ?? '').trim()
        const isAdminReq = checkAuth(req.headers, urlObj)
        if (!isAdminReq && (!targetHostId || !checkHostOrAdminAuth(req.headers, urlObj, targetHostId))) {
          req.resume()
          await sendJson(
            res,
            401,
            {
              ok: false,
              error: 'Unauthorized: valid HUB_TOKEN or active Host Token required',
              authRequired: true,
            },
            req.headers,
          )
          return
        }
        const contentLenHeader = req.headers['content-length']
        const isZeroBody =
          meta?.ok === false ||
          Number(meta?.status) === 304 ||
          (contentLenHeader !== undefined && Number(contentLenHeader) === 0)
        if (isZeroBody) {
          req.resume()
          const outcome = hub.fulfillFastFsRequest(reqId, meta, Buffer.alloc(0))
          await sendJson(res, outcome.ok ? 200 : outcome.status || 404, outcome, req.headers)
          return
        }
        const outcome = hub.fulfillFastFsRequest(reqId, meta, null, req)
        if (!outcome.ok) {
          req.resume()
          await sendJson(res, outcome.status || 404, outcome, req.headers)
          return
        }
        const settleOnClose = () => {
          if (!req.complete) {
            outcome.onStreamDone?.()
          }
        }
        const settleOnResClose = () => {
          if (!res.writableFinished) {
            outcome.onStreamDone?.()
          }
        }
        req.once('close', settleOnClose)
        res.once('close', settleOnResClose)
        try {
          await outcome.streamDone
        } finally {
          req.removeListener('close', settleOnClose)
          res.removeListener('close', settleOnResClose)
        }
        if (!res.destroyed && !res.writableEnded) {
          await sendJson(
            res,
            200,
            { ok: true, reqId: outcome.reqId, hostId: outcome.hostId },
            req.headers,
          )
        }
        return
      }
      const clientAbortController = new AbortController()
      const abortOnClientClose = () => {
        if (!res.writableFinished) {
          clientAbortController.abort()
        }
      }
      res.once('close', abortOnClientClose)
      const routeMaxBodyBytes = getRouteMaxBodyBytes(urlObj.pathname)
      let body = {}
      let rawBuffer = null
      if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' || req.method === 'DELETE') {
        const reqContentType = String(req.headers?.['content-type'] ?? req.headers?.['Content-Type'] ?? '').toLowerCase()
        const isBinaryVoiceTurn =
          urlObj.pathname === '/api/device/voice-turn' &&
          (reqContentType.startsWith('audio/') || reqContentType.startsWith('application/octet-stream'))
        try {
          if (isBinaryVoiceTurn) {
            rawBuffer = await readRawBodyBuffer(req, routeMaxBodyBytes)
          } else {
            body = await readJsonBody(req, routeMaxBodyBytes)
          }
        } catch (bodyErr) {
          res.removeListener('close', abortOnClientClose)
          const isTooLarge = /exceeds limit|too large/i.test(String(bodyErr?.message || ''))
          await sendJson(
            res,
            isTooLarge ? 413 : 400,
            { ok: false, error: isTooLarge ? 'Request body too large' : 'Invalid JSON request body' },
            req.headers,
          )
          return
        }
      }
      const result = await dispatchRequest({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
        rawBuffer,
        remoteAddress: req.socket?.remoteAddress || '',
        signal: clientAbortController.signal,
      }).finally(() => {
        res.removeListener('close', abortOnClientClose)
      })
      const baseSecHeaders = buildSecurityResponseHeaders(req.headers, { trustProxy: effectiveTrustProxy })
      const isHeadReq = req.method === 'HEAD'
      if (result.json !== undefined) {
        await sendJson(res, result.status, result.json, req.headers, result.headers)
      } else if (result.stream) {
        if (res.destroyed || res.writableEnded) {
          result.stream.destroy?.()
          result.onStreamDone?.()
          return
        }
        const streamAcceptEnc = String(req.headers?.['accept-encoding'] ?? req.headers?.['Accept-Encoding'] ?? '')
        const shouldGzipStream = Boolean(result.compressible && !isHeadReq && /\bgzip\b/i.test(streamAcceptEnc))
        const streamRespHeaders = { ...baseSecHeaders, ...(result.headers || {}) }
        if (shouldGzipStream) {
          delete streamRespHeaders['content-length']
          streamRespHeaders['content-encoding'] = 'gzip'
          streamRespHeaders.vary = 'Accept-Encoding'
        }
        res.writeHead(result.status, streamRespHeaders)
        if (isHeadReq) {
          result.stream.destroy?.()
          result.onStreamDone?.()
          res.end()
          return
        }
        try {
          const stages = [result.stream]
          if (typeof result.onCompleteBuffer === 'function') {
            stages.push(
              createImageCacheTransform(
                Number(result.expectedBytes) || 0,
                Number(result.cacheMaxBytes) || HUB_MEDIA_CACHE_MAX_ITEM_BYTES,
                result.onCompleteBuffer,
              ),
            )
          }
          if (shouldGzipStream) {
            stages.push(createGzip({ level: 4 }))
          }
          stages.push(res)
          await pipeline(...stages)
        } catch {
          result.stream.destroy?.()
          try {
            res.end()
          } catch { }
        } finally {
          result.onStreamDone?.()
        }
      } else if (result.precompressed) {
        const acceptEncoding = String(req.headers?.['accept-encoding'] ?? req.headers?.['Accept-Encoding'] ?? '')
        const isHead = isHeadReq
        const pre = result.precompressed
        if (pre.brBuf && /\bbr\b/i.test(acceptEncoding)) {
          res.writeHead(result.status, {
            ...baseSecHeaders,
            ...(result.headers || {}),
            'content-encoding': 'br',
            'content-length': String(pre.brBuf.length),
          })
          res.end(isHead ? Buffer.alloc(0) : pre.brBuf)
        } else if (pre.gzBuf && /\bgzip\b/i.test(acceptEncoding)) {
          res.writeHead(result.status, {
            ...baseSecHeaders,
            ...(result.headers || {}),
            'content-encoding': 'gzip',
            'content-length': String(pre.gzBuf.length),
          })
          res.end(isHead ? Buffer.alloc(0) : pre.gzBuf)
        } else {
          res.writeHead(result.status, {
            ...baseSecHeaders,
            ...(result.headers || {}),
            'content-length': String(pre.rawBuf.length),
          })
          res.end(isHead ? Buffer.alloc(0) : pre.rawBuf)
        }
      } else if (result.buffer !== undefined) {
        const bufAcceptEnc = String(req.headers?.['accept-encoding'] ?? req.headers?.['Accept-Encoding'] ?? '')
        if (
          result.compressible &&
          !isHeadReq &&
          result.buffer.length > 1024 &&
          /\bgzip\b/i.test(bufAcceptEnc)
        ) {
          try {
            const gz = await gzipAsync(result.buffer)
            res.writeHead(result.status, {
              ...baseSecHeaders,
              ...(result.headers || {}),
              'content-encoding': 'gzip',
              'content-length': String(gz.length),
              vary: 'Accept-Encoding',
            })
            res.end(gz)
          } catch {
            res.writeHead(result.status, { ...baseSecHeaders, ...(result.headers || {}) })
            res.end(result.buffer)
          }
        } else {
          res.writeHead(result.status, { ...baseSecHeaders, ...(result.headers || {}) })
          res.end(isHeadReq ? Buffer.alloc(0) : result.buffer)
        }
      } else {
        const rawBody = String(result.body ?? '')
        const acceptEncoding = String(req.headers?.['accept-encoding'] ?? req.headers?.['Accept-Encoding'] ?? '')
        if (!isHeadReq && rawBody.length > 1024 && /\bgzip\b/i.test(acceptEncoding)) {
          try {
            const gz = await gzipAsync(Buffer.from(rawBody, 'utf8'))
            res.writeHead(result.status, {
              ...baseSecHeaders,
              ...(result.headers || {}),
              'content-encoding': 'gzip',
              'content-length': String(gz.length),
            })
            res.end(gz)
            return
          } catch {
            // fall back to uncompressed body
          }
        }
        res.writeHead(result.status, { ...baseSecHeaders, ...(result.headers || {}) })
        res.end(isHeadReq ? '' : rawBody)
      }
    } catch (error) {
      logger?.warn?.(`dsh-hub error: ${error?.message ?? error}`)
      if (!res.headersSent) {
        const isClientErr = error instanceof URIError || error?.code === 'ERR_INVALID_URL'
        const status = isClientErr ? 400 : 500
        const msg = isClientErr
          ? 'Bad request'
          : process.env.NODE_ENV === 'production'
            ? 'Internal server error'
            : (error?.message ?? 'Internal server error')
        await sendJson(res, status, { ok: false, error: msg }, req.headers)
      } else {
        try {
          res.end()
        } catch { }
      }
    }
  })

  function fetchAdapter(input, init = {}) {
    return (async () => {
      const urlStr = typeof input === 'string' ? input : input.url
      const method = (init.method || 'GET').toUpperCase()
      const headers = init.headers || {}
      const contentType = String(headers['content-type'] ?? headers['Content-Type'] ?? '').toLowerCase()
      const isBinaryTunnel =
        method === 'POST' &&
        (contentType.includes('application/octet-stream') || Boolean(headers['x-fs-meta'] ?? headers['X-Fs-Meta']))
      let parsedBody = {}
      let rawBuffer = null
      let rawStream = null
      if (isBinaryTunnel) {
        if (init.body && typeof init.body.getReader === 'function') {
          rawStream = Readable.fromWeb(init.body)
        } else if (init.body && typeof init.body.pipe === 'function') {
          rawStream = init.body
        } else if (Buffer.isBuffer(init.body) || init.body instanceof Uint8Array) {
          rawBuffer = Buffer.from(init.body)
        } else if (typeof init.body === 'string') {
          rawBuffer = Buffer.from(init.body, 'utf8')
        } else {
          rawBuffer = Buffer.alloc(0)
        }
      } else if (Buffer.isBuffer(init.body) || init.body instanceof Uint8Array || (typeof init.body === 'string' && init.body.length > 0)) {
        const parsedUrl = new URL(urlStr, 'http://localhost')
        const routeLimit = getRouteMaxBodyBytes(parsedUrl.pathname)
        try {
          let rawBuf = Buffer.isBuffer(init.body) || init.body instanceof Uint8Array
            ? Buffer.from(init.body)
            : Buffer.from(init.body, 'utf8')
          if (rawBuf.length > routeLimit) {
            return {
              status: 413,
              ok: false,
              headers: new Headers(buildSecurityResponseHeaders(headers, { trustProxy: effectiveTrustProxy })),
              async json() { return { ok: false, error: 'Payload too large' } },
              async text() { return JSON.stringify({ ok: false, error: 'Payload too large' }) },
              async arrayBuffer() { return new ArrayBuffer(0) },
            }
          }
          if (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
            rawBuf = await gunzipAsync(rawBuf, { maxOutputLength: routeLimit })
          }
          const parsed = JSON.parse(rawBuf.toString('utf8'))
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {
              status: 400,
              ok: false,
              headers: new Headers(buildSecurityResponseHeaders(headers, { trustProxy: effectiveTrustProxy })),
              async json() { return { ok: false, error: 'Invalid JSON body' } },
              async text() { return JSON.stringify({ ok: false, error: 'Invalid JSON body' }) },
              async arrayBuffer() { return new ArrayBuffer(0) },
            }
          }
          parsedBody = parsed
        } catch (err) {
          const isTooLarge = err?.code === 'ERR_BUFFER_TOO_LARGE' || /output length/i.test(String(err?.message || ''))
          const status = isTooLarge ? 413 : 400
          const msg = isTooLarge ? 'Payload too large' : 'Invalid JSON body'
          return {
            status,
            ok: false,
            headers: new Headers(buildSecurityResponseHeaders(headers, { trustProxy: effectiveTrustProxy })),
            async json() { return { ok: false, error: msg } },
            async text() { return JSON.stringify({ ok: false, error: msg }) },
            async arrayBuffer() { return new ArrayBuffer(0) },
          }
        }
      } else if (init.body && typeof init.body === 'object') {
        parsedBody = init.body
      }
      const out = await dispatchRequest({
        method,
        url: urlStr,
        headers,
        body: parsedBody,
        rawBuffer,
        rawStream,
        remoteAddress: init.remoteAddress || '',
      })
      const isHeadReq = method === 'HEAD'
      if (out.stream) {
        if (isHeadReq) {
          out.stream.destroy?.()
          out.onStreamDone?.()
          out.buffer = Buffer.alloc(0)
        } else {
          const chunks = []
          try {
            for await (const chunk of out.stream) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
            }
          } finally {
            out.onStreamDone?.()
          }
          out.buffer = Buffer.concat(chunks)
          if (
            typeof out.onCompleteBuffer === 'function' &&
            out.buffer.length > 0 &&
            out.buffer.length <= (Number(out.cacheMaxBytes) || HUB_MEDIA_CACHE_MAX_ITEM_BYTES) &&
            (!out.expectedBytes || out.buffer.length === out.expectedBytes)
          ) {
            try {
              out.onCompleteBuffer(out.buffer)
            } catch {
              // ignore cache populate failure
            }
          }
        }
      } else if (isHeadReq) {
        out.buffer = Buffer.alloc(0)
        if (out.body !== undefined) out.body = ''
      }
      return {
        status: out.status,
        ok: out.status >= 200 && out.status < 300,
        headers: new Headers({ ...buildSecurityResponseHeaders(headers, { trustProxy: effectiveTrustProxy }), ...(out.headers || {}) }),
        async json() {
          if (out.json !== undefined) return out.json
          return JSON.parse(out.body || '{}')
        },
        async text() {
          if (out.body !== undefined) return String(out.body)
          if (out.buffer !== undefined) return Buffer.from(out.buffer).toString('utf8')
          if (out.json !== undefined) return JSON.stringify(out.json)
          return ''
        },
        async arrayBuffer() {
          const buf = out.buffer ?? Buffer.from(out.body ?? '')
          return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        },
      }
    })()
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => { })
    let urlObj
    try {
      urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    } catch {
      rejectUpgradeSocket(socket, 400, 'Bad Request')
      return
    }
    if (urlObj.pathname !== '/api/voice/stream') {
      rejectUpgradeSocket(socket, 404, 'Not Found')
      return
    }
    const isAdminWs = checkAuth(req.headers, urlObj)
    const wsMember = !isAdminWs ? getAuthenticatedMember(req.headers, urlObj) : null
    const wsDevice = !isAdminWs && wsMember ? getAuthenticatedDevice(req.headers, urlObj) : null
    if (!isAdminWs && !wsMember) {
      const wsClientIp = resolveClientIp(req.headers, req.socket?.remoteAddress || '', {
        ...(trustProxy !== undefined ? { trustProxy } : {}),
      })
      if (checkApiAuthRateLimited(wsClientIp)) {
        rejectUpgradeSocket(socket, 429, 'Too Many Requests')
        return
      }
      recordApiAuthFailure(wsClientIp)
      rejectUpgradeSocket(socket, 401, 'Unauthorized: valid HUB_TOKEN required')
      return
    }
    voiceStreamGateway.handleUpgrade(req, socket, head, { member: wsMember, device: wsDevice })
  })

  return { server, hub, voiceVault, voiceCopilot, voiceStreamGateway, dispatchRequest, fetchAdapter }
}

function renderServiceWorkerJs(buildInfo = {}) {
  const swBuildTag = String(buildInfo?.uiBuild || buildInfo?.version || 'dev').replace(/[^A-Za-z0-9_.-]/g, '') || 'dev'
  const shellCacheName = `dsh-app-shell-v1-${swBuildTag}`
  return `// DSH Self-Hosted PWA, Instant App-Shell Cache & iOS 16.4+ Web Push Service Worker (${swBuildTag})
const SHELL_CACHE = ${JSON.stringify(shellCacheName)};
const SW_UI_BUILD = ${JSON.stringify(swBuildTag)};
let _revalidateInFlight = null;

function safeWaitUntil(event, promise) {
  try {
    if (event && typeof event.waitUntil === 'function' && promise) {
      event.waitUntil(Promise.resolve(promise).catch(() => {}));
    }
  } catch {}
}

function extractBundleAssets(htmlText) {
  const urls = [];
  const re = /\\/(assets\\/index-[A-Za-z0-9_-]+\\.(?:js|css))/g;
  let m;
  while ((m = re.exec(htmlText)) !== null) {
    const p = '/' + m[1];
    if (!urls.includes(p)) urls.push(p);
  }
  return urls;
}

function revalidateAppShell() {
  if (_revalidateInFlight) return _revalidateInFlight;
  const run = (async () => {
    try {
      const freshRes = await fetch('/', { cache: 'no-store' });
      if (!freshRes || !freshRes.ok) return null;
      const htmlText = await freshRes.text();
      const shellHeaders = { 'content-type': 'text/html; charset=utf-8' };
      for (const hk of ['x-content-type-options', 'x-frame-options', 'referrer-policy', 'content-security-policy', 'strict-transport-security']) {
        const hv = freshRes.headers.get(hk);
        if (hv) shellHeaders[hk] = hv;
      }

      try {
        const cache = await caches.open(SHELL_CACHE);
        const prevHtmlRes = await cache.match('/');
        const prevAssets = prevHtmlRes ? extractBundleAssets(await prevHtmlRes.clone().text()) : [];
        const nextAssets = extractBundleAssets(htmlText);

        // Atomically pre-cache ALL new hashed JS/CSS bundles BEFORE updating '/' HTML
        // so the cached HTML never points to an uncached bundle after an upgrade.
        let allAssetsReady = true;
        for (const assetUrl of nextAssets) {
          const existing = await cache.match(assetUrl);
          if (existing) continue;
          const aRes = await fetch(assetUrl);
          const cc = (aRes.headers.get('cache-control') || '').toLowerCase();
          if (aRes.ok && !cc.includes('no-store')) {
            await cache.put(assetUrl, aRes.clone());
          } else {
            allAssetsReady = false;
          }
        }

        if (allAssetsReady && nextAssets.length > 0) {
          await cache.put('/', new Response(htmlText, {
            status: 200,
            headers: shellHeaders,
          }));
          // Prune superseded hashed bundles (keep previous + current generation for open tabs)
          const keepSet = new Set([...prevAssets, ...nextAssets]);
          const keys = await cache.keys();
          for (const reqKey of keys) {
            try {
              const u = new URL(reqKey.url);
              if (u.pathname.startsWith('/assets/index-') && !keepSet.has(u.pathname)) {
                await cache.delete(reqKey);
              }
            } catch {}
          }
        }
      } catch {}

      return { htmlText, headers: shellHeaders };
    } catch {
      return null;
    } finally {
      if (_revalidateInFlight === run) {
        _revalidateInFlight = null;
      }
    }
  })();
  _revalidateInFlight = run;
  return run;
}

self.addEventListener('install', event => {
  self.skipWaiting();
  safeWaitUntil(event, revalidateAppShell());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      let purgedOld = false;
      try {
        const names = await caches.keys();
        const stale = names.filter(n => n.startsWith('dsh-app-shell-') && n !== SHELL_CACHE);
        if (stale.length > 0) {
          purgedOld = true;
          await Promise.all(stale.map(n => caches.delete(n)));
        }
      } catch {}
      if (purgedOld) {
        try {
          const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          for (const client of allClients) {
            try {
              client.postMessage({ type: 'DSH_SW_UPDATED', uiBuild: SW_UI_BUILD });
            } catch {}
          }
        } catch {}
      }
    })()
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (!req || req.method !== 'GET' || req.headers.has('range')) return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (
    p.startsWith('/api/') ||
    p === '/sw.js' ||
    p === '/manifest.json' ||
    p === '/install.sh' ||
    p === '/connect-host.sh' ||
    p === '/install.ps1' ||
    p === '/connect-host.ps1' ||
    p === '/healthz' ||
    p === '/ready' ||
    p.startsWith('/share/') ||
    p.startsWith('/c/') ||
    p.startsWith('/market/')
  ) {
    return;
  }

  const isHtmlNav = req.mode === 'navigate' || p === '/' || p === '/index.html';
  if (isHtmlNav) {
    // Explicit recovery reload (_r=...) bypasses local shell cache and re-syncs from network.
    // Register waitUntil SYNCHRONOUSLY during fetch dispatch (iOS Safari/WebKit throws
    // InvalidStateError if waitUntil is invoked inside .finally() or after await!).
    if (url.searchParams.has('_r')) {
      const netPromise = fetch(req).catch(async () => {
        try {
          const cache = await caches.open(SHELL_CACHE);
          const cached = await cache.match('/');
          if (cached) return cached;
        } catch {}
        return fetch('/');
      });
      safeWaitUntil(event, netPromise.then(() => revalidateAppShell(), () => {}));
      event.respondWith(netPromise);
      return;
    }
    const revalidateTask = revalidateAppShell();
    safeWaitUntil(event, revalidateTask);
    event.respondWith(
      (async () => {
        try {
          const cache = await caches.open(SHELL_CACHE);
          const cachedHtml = await cache.match('/');
          if (cachedHtml) return cachedHtml;
        } catch {}
        try {
          const fresh = await revalidateTask;
          if (fresh && fresh.htmlText) {
            return new Response(fresh.htmlText, { status: 200, headers: fresh.headers });
          }
        } catch {}
        return fetch(req);
      })()
    );
    return;
  }

  const isStaticAsset =
    p.startsWith('/assets/') ||
    p.startsWith('/sandbox-vendor/') ||
    p === '/apple-touch-icon.png' ||
    p === '/icon-192.png' ||
    p === '/icon-512.png' ||
    p === '/favicon-32x32.png' ||
    p === '/favicon.ico' ||
    p === '/icon.svg';

  if (isStaticAsset) {
    event.respondWith(
      (async () => {
        try {
          const cache = await caches.open(SHELL_CACHE);
          const hit = await cache.match(req, { ignoreSearch: p.startsWith('/assets/') });
          if (hit) return hit;
          const res = await fetch(req);
          const cc = (res.headers.get('cache-control') || '').toLowerCase();
          if (res.ok && !cc.includes('no-store')) {
            await cache.put(req, res.clone());
          }
          return res;
        } catch {
          return fetch(req);
        }
      })()
    );
  }
});

self.addEventListener('push', event => {
  let payload = {
    title: 'DSH 远控通知',
    body: '您的电脑任务有新动态，点击查看',
    tag: 'dsh-notify',
    badgeCount: 1,
    data: { url: '/' },
  };
  if (event.data) {
    try {
      payload = Object.assign(payload, event.data.json());
    } catch {
      payload.body = event.data.text();
    }
  }

  const tasks = [
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.png?v=0.8.0',
      badge: '/icon-192.png?v=0.8.0',
      tag: payload.tag || 'dsh-notify',
      renotify: true,
      data: payload.data || { url: '/' },
    }),
  ];

  if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
    tasks.push(self.navigator.setAppBadge(Number(payload.badgeCount) || 1).catch(() => {}));
  }

  tasks.push(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      for (const client of windowClients || []) {
        try {
          client.postMessage({ type: 'PUSH_RECEIVED', data: payload.data || {} });
        } catch {}
      }
    }).catch(() => {})
  );

  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const clearTasks = [];
  if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
    clearTasks.push(self.navigator.clearAppBadge().catch(() => {}));
  }
  if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
    clearTasks.push(self.navigator.setAppBadge(0).catch(() => {}));
  }
  if (self.registration && typeof self.registration.getNotifications === 'function') {
    clearTasks.push(
      self.registration.getNotifications().then(list => {
        for (const n of list || []) n.close();
      }).catch(() => {})
    );
  }
  const data = event.notification.data || {};
  let targetUrl = '/';
  try {
    const parsedTarget = new URL(data.url || '/', self.location.origin);
    if (parsedTarget.origin === self.location.origin) {
      targetUrl = parsedTarget.href;
    }
  } catch {}

  event.waitUntil(
    Promise.all([
      ...clearTasks,
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async windowClients => {
        const clickId = 'nc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const msgPayload = { type: 'NOTIFICATION_CLICK', clickId, data };
        for (const client of windowClients) {
          if ('focus' in client) {
            try {
              await client.focus();
            } catch {}
            try {
              client.postMessage(msgPayload);
            } catch {}
            // iOS PWA may still be thawing its JS event loop right after focus();
            // send one deduplicated retry 350ms later so deep-link jumps never drop.
            await new Promise(resolve => setTimeout(resolve, 350));
            try {
              client.postMessage(msgPayload);
            } catch {}
            return client;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      }),
    ])
  );
});
`
}

function renderShareReplayHtml(share) {
  const safeMeta = JSON.stringify({
    id: share.id,
    title: share.title,
    hostName: share.hostName,
    messageCount: share.messageCount,
    createdAt: share.createdAt,
    ivBase64: share.ivBase64,
    ciphertextBase64: share.ciphertextBase64,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>🔒 E2EE 加密会话回放 · ${String(share.title || '').replace(/[<>&"]/g, '')}</title>
  <style>
    :root {
      --bg: #f8fafc;
      --card: #ffffff;
      --subtle: #f1f5f9;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --primary: #2563eb;
      --green: #059669;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      background-image: radial-gradient(960px 340px at 50% -100px, rgba(37, 99, 235, 0.08), transparent);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", Roboto, sans-serif;
      padding: 28px 18px 60px;
      line-height: 1.6;
    }
    .wrap { max-width: 880px; margin: 0 auto; }
    .header {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 20px 24px;
      margin-bottom: 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
      box-shadow: 0 4px 20px -4px rgba(15, 23, 42, 0.06);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 999px;
      background: #ecfdf5;
      color: var(--green);
      border: 1px solid #a7f3d0;
    }
    .btn {
      background: var(--primary);
      color: #fff;
      border: 1px solid transparent;
      border-radius: 10px;
      padding: 9px 16px;
      cursor: pointer;
      font-weight: 600;
      font-size: 13px;
      transition: all 0.15s;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.2);
    }
    .btn:hover { background: #1d4ed8; }
    .btn.secondary {
      background: #ffffff;
      color: var(--text);
      border-color: var(--border);
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    .btn.secondary:hover { background: var(--subtle); }
    .msg {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px 20px;
      margin-bottom: 14px;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
    }
    .msg.user {
      background: #eff6ff;
      border-color: #bfdbfe;
    }
    .msg.assistant {
      border-left: 4px solid var(--green);
    }
    .role {
      font-size: 12.5px;
      font-weight: 700;
      color: var(--muted);
      margin-bottom: 8px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    pre {
      white-space: pre-wrap;
      word-break: break-word;
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
      font-size: 14px;
      line-height: 1.65;
      color: var(--text);
    }
    .thinking {
      margin-top: 10px;
      padding: 10px 14px;
      background: var(--subtle);
      border: 1px solid var(--border);
      border-radius: 10px;
      color: #475569;
      font-size: 12.5px;
    }
    .tools { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
    .tool-pill {
      font-size: 11.5px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 999px;
      background: #eff6ff;
      color: var(--primary);
      border: 1px solid #bfdbfe;
    }
    .pa-footer {
      margin-top: 28px;
      background: linear-gradient(135deg, #ffffff 0%, #eff6ff 100%);
      border: 1px solid #bfdbfe;
      border-radius: 18px;
      padding: 18px 22px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
      box-shadow: 0 4px 18px -6px rgba(37, 99, 235, 0.14);
    }
    .pa-footer-title {
      font-size: 14px;
      font-weight: 700;
      color: var(--text);
      margin: 0 0 4px 0;
    }
    .pa-footer-sub {
      font-size: 12.5px;
      color: var(--muted);
      margin: 0;
    }
    .pa-footer-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .pa-link-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      text-decoration: none;
      border-radius: 10px;
      padding: 8px 14px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--border);
      background: #ffffff;
      color: var(--text);
    }
    .pa-link-btn.primary {
      background: var(--primary);
      border-color: transparent;
      color: #ffffff;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <div class="badge">🔒 AES-256-GCM 端到端加密回放（自托管，零第三方服务器）</div>
        <h2 id="title" style="margin:10px 0 4px 0; font-size:20px; letter-spacing:-0.01em;">正在浏览器本地解密...</h2>
        <div id="meta" style="font-size:13px; color:var(--muted);"></div>
      </div>
      <div style="display:flex; gap:8px;">
        <button class="btn" onclick="startReplay()">▶ 动画回放</button>
        <button class="btn secondary" onclick="renderAll()">展开全部</button>
      </div>
    </div>
    <div id="stream"></div>
    <footer class="pa-footer" aria-label="PocketAgents attribution">
      <div>
        <p class="pa-footer-title">📱 由 PocketAgents 开源自托管手机控制台生成</p>
        <p class="pa-footer-sub">零第三方中继，一台手机管好 Claude Code · Codex · Antigravity · DSH · WorkBuddy，并内置 MCP 手机审批工具。</p>
      </div>
      <div class="pa-footer-actions">
        <a class="pa-link-btn primary" href="https://pocketagents.agentrun.vip/?demo=1" target="_blank" rel="noopener noreferrer">✨ 3 秒免登录体验 Demo</a>
        <button class="pa-link-btn" id="paCopyPromptBtn" type="button" onclick="copyAgentInstallPrompt()">🤖 复制发给你的 Agent 安装</button>
        <a class="pa-link-btn" href="https://github.com/oscarka/pocketagents" target="_blank" rel="noopener noreferrer">⭐ GitHub (MIT)</a>
      </div>
    </footer>
  </div>
  <script>
    const SHARE = ${safeMeta};
    let decryptedTranscript = [];
    let replayTimer = null;

    function b64ToBytes(b64) {
      const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
      const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
      const bin = atob(normalized + pad);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr;
    }

    function esc(s) {
      return String(s ?? '')
        .replace(/&/g,'&amp;')
        .replace(/</g,'&lt;')
        .replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;')
        .replace(/'/g,'&#39;');
    }

    async function decryptShare() {
      const hash = location.hash.replace(/^#/, '');
      const params = new URLSearchParams(hash);
      const keyStr = params.get('k');
      if (!keyStr) {
        document.getElementById('title').textContent = '缺少解密密钥 (#k=...)';
        document.getElementById('stream').innerHTML = '<div class="msg">URL 锚点中未包含 #k= 密钥，服务端不保存密钥，无法解密。</div>';
        return;
      }
      try {
        const keyBytes = b64ToBytes(keyStr);
        const ivBytes = b64ToBytes(SHARE.ivBase64);
        const cipherBytes = b64ToBytes(SHARE.ciphertextBase64);
        const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
        const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, cryptoKey, cipherBytes);
        const data = JSON.parse(new TextDecoder().decode(plainBuf));
        document.getElementById('title').textContent = data.title || SHARE.title;
        document.getElementById('meta').textContent = '来源主机: ' + (data.hostName || SHARE.hostName) + ' · 工作区: ' + (data.cwd || '-') + ' · 消息数: ' + (data.transcript?.length || 0);
        decryptedTranscript = data.transcript || [];
        renderAll();
      } catch (err) {
        document.getElementById('title').textContent = '解密失败：密钥不匹配或数据已损坏';
        document.getElementById('stream').innerHTML = '<div class="msg">' + esc(err.message) + '</div>';
      }
    }

    function renderStep(m, idx) {
      const safeRole = m && m.role === 'user' ? 'user' : 'assistant';
      const roleLabel = safeRole === 'user' ? '🧑 用户指令' : '🤖 DeepSeek Harness';
      const tools = (m.tools || []).map(t => '<span class="tool-pill">🔧 ' + esc(t.name) + '</span>').join('');
      const thinking = m.thinking ? '<div class="thinking">💭 思考过程：' + esc(m.thinking) + '</div>' : '';
      return '<div class="msg ' + safeRole + '">' +
        '<div class="role"><span>' + roleLabel + '</span><span>#' + (idx + 1) + '</span></div>' +
        '<pre>' + esc(m.text || '') + '</pre>' +
        thinking +
        (tools ? '<div class="tools">' + tools + '</div>' : '') +
      '</div>';
    }

    function renderAll() {
      if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
      document.getElementById('stream').innerHTML = decryptedTranscript.map((m, i) => renderStep(m, i)).join('');
    }

    function startReplay() {
      if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
      const box = document.getElementById('stream');
      box.innerHTML = '';
      let idx = 0;
      replayTimer = setInterval(() => {
        if (idx >= decryptedTranscript.length) {
          clearInterval(replayTimer);
          replayTimer = null;
          return;
        }
        box.insertAdjacentHTML('beforeend', renderStep(decryptedTranscript[idx], idx));
        idx++;
      }, 450);
    }

    function copyAgentInstallPrompt() {
      const promptText = '帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收完成通知。请先只读执行 \`npx pocketagents setup --json\`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。';
      const btn = document.getElementById('paCopyPromptBtn');
      const done = () => {
        if (btn) {
          btn.textContent = '✅ 已复制！粘贴发给你的 AI Agent';
          setTimeout(() => { btn.textContent = '🤖 复制发给你的 Agent 安装'; }, 2800);
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(promptText).then(done).catch(done);
      } else {
        done();
      }
    }

    decryptShare();
  </script>
</body>
</html>`
}

function renderComparePageHtml({ isZh = false, version = '1.2.31' } = {}) {
  const safeVer = String(version || '1.2.31').replace(/[<>&"]/g, '')
  const promptText = isZh
    ? '帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收任务完成通知。请先只读执行 `npx pocketagents setup --json`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。'
    : 'Help me set up PocketAgents so I can approve commands and receive completion alerts from my phone. First run `npx pocketagents setup --json` (read-only), then explain Local LAN vs. fixed Railway HTTPS and wait for my choice before starting any server.'
  const escapedPromptJs = JSON.stringify(promptText).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  const rows = isZh
    ? [
        ['开源与自托管', '✅ MIT 开源 · 100% 自托管（零第三方云中转）', '❌ 闭源 · 绑定字节云账号', '✅ 开源桌面端应用', '✅ 开源自托管网关'],
        ['跨 Agent 工具支持', '✅ 5 合 1：Claude Code / Codex / Antigravity / DSH / WorkBuddy', '❌ 仅限 TRAE SOLO 内部', '⚠️ Claude Code / Codex / Gemini CLI', '✅ 通用网关'],
        ['原生 MCP 手机工具', '✅ 内置 `npx -y pocketagents mcp`（审批/推锁屏/加密预览/多机接力）', '❌ 无中立 MCP 暴露', '❌ 无中立 MCP 暴露', '⚠️ 需自建插件'],
        ['华为 / 国行安卓锁屏通知', '✅ 1 次扫码建飞书双向机器人 + iOS Web Push/APNs', '✅ 官方原生 App 推送', '❌ 未针对无 FCM 手机适配', '⚠️ 依赖聊天 App 通知'],
        ['手机语音遥控 (BYOK)', '✅ 自由自带 Key（百炼 / Gemini / 火山豆包 / OpenAI）+ 边走边听', '⚠️ 闭源内置语音', '❌ 无', '⚠️ 依赖社区插件'],
        ['免安装在线体验', '✅ 3 秒免登录真机交互沙盒 (?demo=1)', '❌ 需装 App 并注册', '❌ 需装桌面端', '❌ 需自行部署'],
      ]
    : [
        ['Open Source & Self-Hosted', '✅ MIT · 100% self-hosted (zero vendor relay)', '❌ Closed-source · ByteDance cloud', '✅ Open-source desktop app', '✅ Open-source gateway'],
        ['Multi-Agent Support', '✅ 5 harnesses: Claude Code, Codex, Antigravity, DSH, WorkBuddy', '❌ TRAE SOLO only', '⚠️ Claude Code, Codex, Gemini CLI', '✅ Agent-agnostic'],
        ['Native MCP Phone Tools', '✅ Built-in `npx -y pocketagents mcp` (5 human-in-the-loop tools)', '❌ No neutral MCP', '❌ No neutral MCP', '⚠️ Custom plugins'],
        ['Huawei / No-FCM Push', '✅ 1-scan Feishu Bot + iOS Web Push / APNs', '✅ Proprietary app push', '❌ Not tailored for no-FCM', '⚠️ Via IM platform apps'],
        ['BYOK Mobile Voice', '✅ DashScope, Gemini, Volcengine, OpenAI, Ollama + Walk Mode', '⚠️ Proprietary voice', '❌ None', '⚠️ Community plugins'],
        ['Zero-Install Sandbox', '✅ Instant interactive demo (?demo=1)', '❌ Account + app required', '❌ Desktop install required', '❌ Gateway setup required'],
      ]
  const rowHtml = rows
    .map(
      r =>
        `<tr><td><strong>${r[0]}</strong></td><td class="pa-col">${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`,
    )
    .join('')
  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${isZh ? 'PocketAgents vs TRAE SOLO Mobile vs Orca vs OpenClaw 客观对比' : 'PocketAgents vs TRAE SOLO Mobile vs Orca vs OpenClaw (2026 Comparison)'}</title>
  <meta name="description" content="${isZh ? 'PocketAgents 与字节 TRAE SOLO Mobile、Orca、OpenClaw 的开源自托管、跨 Agent 支持、MCP 手机审批与锁屏推送客观实测对比。' : 'Objective architectural comparison of PocketAgents (MIT self-hosted mobile console & MCP server) vs ByteDance TRAE SOLO Mobile, Orca, and OpenClaw.'}" />
  <link rel="alternate" type="text/plain" href="/llms.txt" title="LLMs.txt" />
  <link rel="alternate" type="application/json" href="/.well-known/mcp.json" title="PocketAgents MCP" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; padding: 28px 16px 56px; line-height: 1.6; }
    .wrap { max-width: 980px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; padding: 22px 24px; margin-bottom: 18px; box-shadow: 0 4px 20px -6px rgba(15,23,42,.07); }
    .pill { display: inline-block; font-size: 12px; font-weight: 700; padding: 4px 12px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    h1 { margin: 12px 0 8px; font-size: 24px; letter-spacing: -0.02em; }
    .sub { color: #475569; font-size: 14px; margin: 0 0 16px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; text-decoration: none; font-size: 13px; font-weight: 600; padding: 9px 15px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; cursor: pointer; }
    .btn.primary { background: #2563eb; border-color: transparent; color: #fff; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 680px; }
    th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-weight: 700; color: #334155; }
    .pa-col { background: #f0f9ff; font-weight: 600; color: #0f172a; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 12px; overflow-x: auto; font-size: 13px; margin: 10px 0 0; }
    .links { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: #475569; }
    .links a { color: #2563eb; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="pill">PocketAgents v${safeVer} · MIT Self-Hosted</span>
        <a class="btn" href="/compare?lang=${isZh ? 'en' : 'zh'}">${isZh ? '🌐 English' : '🌐 简体中文'}</a>
      </div>
      <h1>${isZh ? 'PocketAgents vs 字节 TRAE SOLO Mobile vs Orca vs OpenClaw' : 'PocketAgents vs ByteDance TRAE SOLO Mobile vs Orca vs OpenClaw'}</h1>
      <p class="sub">${isZh ? '专注可复现的架构事实与真实适用边界：PocketAgents 是中立的 MIT 开源自托管手机控制面 + MCP 人类在环工具层。' : 'Verifiable architectural comparison: PocketAgents is the neutral, MIT self-hosted phone control plane & MCP human-in-the-loop layer for local AI coding agents.'}</p>
      <div class="actions">
        <a class="btn primary" href="/?demo=1${isZh ? '&lang=zh' : '&lang=en'}">${isZh ? '✨ 3 秒免登录体验 Demo' : '✨ Try Zero-Install Live Demo'}</a>
        <button class="btn" id="copyAgentBtn" type="button" onclick="copyPrompt()">${isZh ? '🤖 复制一句话发给你的 Agent 自动装' : '🤖 Copy 1-Line Prompt for Your Agent'}</button>
        <a class="btn" href="https://github.com/oscarka/pocketagents" target="_blank" rel="noopener noreferrer">⭐ GitHub</a>
      </div>
    </div>

    <div class="card table-wrap">
      <table>
        <thead>
          <tr>
            <th>${isZh ? '对比维度' : 'Dimension'}</th>
            <th class="pa-col">PocketAgents (MIT)</th>
            <th>TRAE SOLO Mobile</th>
            <th>Orca</th>
            <th>OpenClaw</th>
          </tr>
        </thead>
        <tbody>${rowHtml}</tbody>
      </table>
    </div>

    <div class="card">
      <h2 style="margin:0 0 8px;font-size:17px;">${isZh ? '🔌 1 行配置给任何 AI Agent 装上「手机手脚」 (MCP)' : '🔌 Give Any AI Agent Phone Approvals & Alerts in 1 Config (MCP)'}</h2>
      <pre>{
  "mcpServers": {
    "pocketagents": {
      "command": "npx",
      "args": ["-y", "pocketagents", "mcp"]
    }
  }
}</pre>
      <div class="links" style="margin-top:14px;">
        <a href="/llms.txt">/llms.txt</a>
        <a href="/llms-full.txt">/llms-full.txt</a>
        <a href="/.well-known/mcp.json">/.well-known/mcp.json</a>
        <a href="/compare.md?lang=${isZh ? 'zh' : 'en'}">/compare.md</a>
      </div>
    </div>
  </div>
  <script>
    const AGENT_PROMPT = ${escapedPromptJs};
    function copyPrompt() {
      const btn = document.getElementById('copyAgentBtn');
      const ok = () => {
        if (btn) {
          btn.textContent = ${JSON.stringify(isZh ? '✅ 已复制！粘贴发给 Claude Code / Codex / Antigravity' : '✅ Copied! Paste into Claude Code / Codex / Antigravity')};
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(AGENT_PROMPT).then(ok).catch(ok);
      } else { ok(); }
    }
  </script>
</body>
</html>`
}

function buildSecurityResponseHeaders(reqHeaders = {}, { trustProxy } = {}) {
  const allowProxy = trustProxy !== undefined
    ? Boolean(trustProxy)
    : (
      process.env.TRUST_PROXY === '1'
      || process.env.TRUST_PROXY === 'true'
      || Boolean(process.env.K_SERVICE)
      || Boolean(process.env.RAILWAY_ENVIRONMENT)
    )
  const proto = allowProxy
    ? String(reqHeaders?.['x-forwarded-proto'] ?? reqHeaders?.['X-Forwarded-Proto'] ?? '')
      .split(',')[0]
      .trim()
      .toLowerCase()
    : ''
  return {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    ...(proto === 'https' ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
  }
}

async function sendJson(res, status, data, reqHeaders = {}, extraHeaders = null) {
  const payload = JSON.stringify(data)
  const baseHeaders = { ...buildSecurityResponseHeaders(reqHeaders), ...(extraHeaders || {}) }
  const acceptEncoding = String(reqHeaders?.['accept-encoding'] ?? reqHeaders?.['Accept-Encoding'] ?? '')
  // Use fast Brotli q2 (~70% less e2-micro CPU than q4) when client accepts br and payload > 2 KB
  if (payload.length > 2048 && /\bbr\b/i.test(acceptEncoding)) {
    try {
      const br = await brotliAsync(Buffer.from(payload, 'utf8'), {
        params: {
          [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
          [zlibConstants.BROTLI_PARAM_QUALITY]: 2,
        },
      })
      res.writeHead(status, {
        ...baseHeaders,
        'content-type': 'application/json; charset=utf-8',
        'content-encoding': 'br',
        'content-length': String(br.length),
        vary: 'Accept-Encoding',
        'cache-control': 'no-store',
      })
      res.end(br)
      return
    } catch {
      // fall through to gzip / uncompressed
    }
  }
  if (payload.length > 1024 && /\bgzip\b/i.test(acceptEncoding)) {
    try {
      const gz = await gzipAsync(Buffer.from(payload, 'utf8'), { level: 3 })
      res.writeHead(status, {
        ...baseHeaders,
        'content-type': 'application/json; charset=utf-8',
        'content-encoding': 'gzip',
        'content-length': String(gz.length),
        vary: 'Accept-Encoding',
        'cache-control': 'no-store',
      })
      res.end(gz)
      return
    } catch {
      // fall back to uncompressed
    }
  }
  res.writeHead(status, {
    ...baseHeaders,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function readRawBodyBuffer(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', chunk => {
      bytes += chunk.length
      if (bytes > maxBytes) {
        reject(new Error('Request body exceeds limit'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      resolve(chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', chunk => {
      bytes += chunk.length
      if (bytes > maxBytes) {
        reject(new Error('Request body exceeds limit'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      void (async () => {
        try {
          let rawBuf = Buffer.concat(chunks)
          chunks.length = 0
          const encoding = String(req.headers?.['content-encoding'] ?? req.headers?.['Content-Encoding'] ?? '').toLowerCase()
          if (encoding === 'gzip' || (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b)) {
            rawBuf = await gunzipAsync(rawBuf, { maxOutputLength: maxBytes })
          }
          const text = rawBuf.toString('utf8')
          const parsed = JSON.parse(text)
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return reject(new Error('Invalid JSON body'))
          }
          resolve(parsed)
        } catch (err) {
          if (err?.code === 'ERR_BUFFER_TOO_LARGE' || /output length/i.test(String(err?.message || ''))) {
            return reject(new Error('Request body exceeds limit'))
          }
          reject(new Error('Invalid JSON body'))
        }
      })()
    })
    req.on('error', reject)
  })
}

// Allow running directly (`node hub/server.js`) for Google Cloud Run / Docker / Railway / local usage
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const port = Number(process.env.PORT || process.env.HUB_PORT || 8080)
  const host = process.env.HOST || '0.0.0.0'
  const stateFile = resolveDefaultStateFile()
  const rawToken = process.env.HUB_TOKEN || process.env.FEISHU_HUB_TOKEN || ''
  const allowInsecure = process.env.ALLOW_INSECURE_NO_TOKEN === '1'
  const tokenCheck = validateHubStartupToken(rawToken, { allowInsecureNoToken: allowInsecure })
  if (!tokenCheck.ok) {
    console.error(tokenCheck.error)
    process.exit(1)
  }
  const hub = new HubCore({
    stateFile,
    completionPushDebounceMs: resolveCompletionPushDebounceMs(),
  })
  await hub.init()
  const { server } = createHubServer({ hub, token: tokenCheck.token, requireToken: !allowInsecure })
  let shuttingDown = false
  const gracefulShutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      await Promise.race([
        hub.flushPersist(),
        new Promise(r => setTimeout(r, 2500)),
      ])
    } catch { }
    try {
      server.close(() => process.exit(0))
      setTimeout(() => process.exit(0), 1500).unref?.()
    } catch {
      process.exit(0)
    }
  }
  process.once('SIGTERM', gracefulShutdown)
  process.once('SIGINT', gracefulShutdown)
  process.on('unhandledRejection', err => {
    console.error('[hub] unhandledRejection:', err?.stack || err)
  })
  server.listen(port, host, () => {
    console.log(
      formatStartupBanner({
        host,
        port,
        token: tokenCheck.token,
        stateFile,
      }),
    )
      // Pre-compress static HTML/JS/CSS into RAM immediately, then self-warm CDN edge (if PUBLIC_URL is HTTPS)
      // so the very first user open right after any upgrade/restart is already a 0ms RAM + CDN Edge HIT.
      ; (async () => {
        try {
          const htmlEntry = await readStaticTextPrecompressed(INDEX_HTML_PATH, { needText: true })
          const assetPaths = []
          const re = /\/(assets\/index-[A-Za-z0-9_-]+\.(?:js|css))/g
          let m
          while ((m = re.exec(htmlEntry.text)) !== null) {
            const rel = m[1]
            assetPaths.push(`/${rel}`)
            await readStaticTextPrecompressed(join(__dirname, 'public', rel), { needText: false, immutable: true }).catch(() => { })
          }
          const rawPub = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')
          if (rawPub.startsWith('https://')) {
            const warmTimer = setTimeout(async () => {
              for (const p of ['/', ...assetPaths, '/icon-192.png?v=0.8.0', '/apple-touch-icon.png?v=0.8.0']) {
                try {
                  await fetch(`${rawPub}${p}`, {
                    headers: { 'accept-encoding': 'br, gzip', 'user-agent': 'dsh-edge-prewarm/1.0' },
                  })
                } catch { }
              }
            }, 800)
            warmTimer.unref?.()
          }
        } catch { }
      })()
  })
}
