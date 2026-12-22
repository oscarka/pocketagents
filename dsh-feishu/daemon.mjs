#!/usr/bin/env node
for (const k of [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
  'RPC_PROXY_DEST_OVERRIDE',
  'RPC_PROXY_HEADER_AS_EXTENSION',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
]) {
  delete process.env[k]
}
// Ensure UTF-8 locale under macOS LaunchAgent / Linux systemd so pbcopy, osascript, and CLI tools never corrupt CJK text
if (!process.env.LANG || !/utf-?8/i.test(process.env.LANG)) {
  process.env.LANG = 'en_US.UTF-8'
}
if (!process.env.LC_CTYPE || !/utf-?8/i.test(process.env.LC_CTYPE)) {
  process.env.LC_CTYPE = 'UTF-8'
}
import { setDefaultResultOrder } from 'node:dns'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
try {
  // Prefer IPv4 over lossy cross-border IPv6 routes and fail over Happy Eyeballs quickly
  // so macOS proxy toggles never stall heartbeat sockets for minutes.
  setDefaultResultOrder?.('ipv4first')
} catch {}
try {
  setDefaultAutoSelectFamilyAttemptTimeout?.(1500)
} catch {}
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig, loadSettings } from './lib/config.js'
import { acquireDaemonLock } from './lib/daemon-lock.js'
import { FeishuBridge } from './lib/bridge.js'
import { HubAgent } from './lib/hub-agent.js'
import { listWorkspaceFiles, readWorkspaceFile } from './lib/workspace-ops.js'
import { findDshBinary } from './lib/harnesses/dsh-headless-adapter.js'
import { WorkBuddyAdapter } from './lib/harnesses/workbuddy-adapter.js'

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url))

const once = process.argv.includes('--once')
const replace = process.argv.includes('--replace')
const workbuddyLogin = process.argv.includes('--workbuddy-login')
const baseConfig = resolveConfig()
let config = baseConfig
try {
  const loadedSettings = await loadSettings(baseConfig)
  config = { ...baseConfig, ...loadedSettings }
} catch (cfgErr) {
  if (!workbuddyLogin || replace) {
    throw cfgErr
  }
}

const runStandaloneWorkBuddyLogin = async () => {
  const wbAdapter = new WorkBuddyAdapter({
    workbuddyHome: config.workbuddyHome || undefined,
    acpEndpoint: config.workbuddyAcpEndpoint || undefined,
    logger: console,
  })
  if (!wbAdapter.isAvailable()) {
    console.error('❌ 未检测到本机安装的 WorkBuddy / codebuddy CLI')
    return false
  }
  console.log('🔐 正在拉起 WorkBuddy CLI 浏览器授权登录，请在电脑弹出的浏览器页面点击确认授权...')
  const authRes = await wbAdapter.authenticate()
  wbAdapter.shutdown()
  if (authRes?.ok) {
    const who = authRes.userInfo?.userName || authRes.userInfo?.userId || '已授权账号'
    console.log(`✅ WorkBuddy CLI 浏览器授权成功 (${who})！后台守护进程将自动使用该独立凭证。`)
    return true
  }
  console.warn(`⚠️ WorkBuddy CLI 浏览器授权未完成: ${authRes?.error || 'unknown error'}`)
  return false
}

// 单独执行 `node dsh-feishu/daemon.mjs --workbuddy-login`（未带 --replace）时作为纯一次性 CLI 授权命令立即退出，
// 无论后台守护进程当前是否在运行、是否已配置 FEISHU_HUB_URL 均不会卡住终端。
if (workbuddyLogin && !replace) {
  const ok = await runStandaloneWorkBuddyLogin()
  process.exit(ok ? 0 : 1)
}

if (!config.hubUrl) {
  console.error('❌ 缺少 FEISHU_HUB_URL 配置，请先在 ~/.dsh/feishu.env 中设置 FEISHU_HUB_URL 和 FEISHU_HUB_TOKEN')
  process.exit(1)
}

let daemonLock = null
let hubAgent = null
let feishuTransport = null
if (!once) {
  daemonLock = await acquireDaemonLock({
    dshHome: config.dshHome,
    hostId: config.hostId,
    replace,
  })
  if (!daemonLock.acquired) {
    if (workbuddyLogin) {
      const ok = await runStandaloneWorkBuddyLogin()
      process.exit(ok ? 0 : 1)
    }
    console.log(
      `ℹ️ 守护进程已在运行中 (PID: ${daemonLock.existing?.pid || 'unknown'}, bootId: ${daemonLock.existing?.bootId || ''})，本次启动自动退出（如需替换请加 --replace）`,
    )
    process.exit(0)
  }
  const cleanupLock = () => {
    try {
      hubAgent?.stop?.()
    } catch {}
    try {
      void bridge?.dispose?.()
    } catch {}
    try {
      void feishuTransport?.stop?.()
    } catch {}
    try {
      daemonLock?.release?.()
    } catch {}
  }
  process.once('exit', cleanupLock)
  process.once('SIGINT', () => {
    cleanupLock()
    process.exit(0)
  })
  process.once('SIGTERM', () => {
    cleanupLock()
    process.exit(0)
  })
}

const skipDshBridgeAutoReg =
  process.argv.includes('--no-dsh-bridge') ||
  process.env.DSH_AUTO_REGISTER_BRIDGE === '0' ||
  process.env.POCKETAGENTS_NO_DSH_BRIDGE === '1'
const enabledHarnessList = Array.isArray(config.enabledHarnesses)
  ? config.enabledHarnesses.map(h => String(h || '').trim().toLowerCase()).filter(Boolean)
  : []
const dshHarnessEnabled = enabledHarnessList.length === 0 || enabledHarnessList.includes('dsh')

if (!once && !skipDshBridgeAutoReg && dshHarnessEnabled && config.dshHome && existsSync(join(DAEMON_DIR, 'package.json'))) {
  const hasLocalDsh =
    existsSync(join(config.dshHome, 'profiles', 'desktop')) || Boolean(findDshBinary())
  if (hasLocalDsh) {
    try {
      const regModulePath = join(DAEMON_DIR, '..', 'scripts', 'register-dsh-desktop-bridge.mjs')
      if (existsSync(regModulePath)) {
        const { isDshDesktopBridgeRegistered, registerDshDesktopBridge } = await import(
          new URL('../scripts/register-dsh-desktop-bridge.mjs', import.meta.url)
        )
        if (!isDshDesktopBridgeRegistered({ dshHome: config.dshHome, pluginDir: DAEMON_DIR })) {
          const regRes = registerDshDesktopBridge({
            dshHome: config.dshHome,
            pluginDir: DAEMON_DIR,
          })
          if (regRes?.ok && !regRes.alreadyProvidedByPocketAgents && !regRes.skippedEphemeralOverwrite) {
            console.log(
              `🔌 已自动注册 DeepSeek Harness 桌面审批桥接 (${regRes.profileDir})；若桌面端正在运行，重启一次桌面端即可生效。`,
            )
          }
        }
      }
    } catch {
      // non-fatal: keep daemon startup resilient
    }
  }
}

let initialControlChat = ''
let initialRemoteState = null
try {
  if (config.controlChatFile && existsSync(config.controlChatFile)) {
    initialControlChat = readFileSync(config.controlChatFile, 'utf8').trim()
  }
} catch {}
try {
  if (config.remoteStateFile && existsSync(config.remoteStateFile)) {
    initialRemoteState = JSON.parse(readFileSync(config.remoteStateFile, 'utf8'))
  }
} catch {}

let bridge = null
if (!once && config.appId && config.appSecret) {
  try {
    const { FeishuTransport } = await import('./lib/feishu-transport.js')
    feishuTransport = new FeishuTransport({
      appId: config.appId,
      appSecret: config.appSecret,
      logger: console,
      onEvent: data => bridge?.handleEvent?.(data),
      onCardAction: data => bridge?.handleCardAction?.(data),
      onStatus: (status, detail) => {
        if (status === 'ready' || status === 'reconnected') {
          console.log(`🤖 飞书机器人长连接已就绪 (${config.appId})`)
        } else if (status === 'error') {
          console.warn(`⚠️ 飞书机器人长连接异常: ${detail || 'unknown'}`)
        }
      },
    })
  } catch (err) {
    console.warn(`⚠️ 飞书长连接初始化跳过 (${err?.message || err})，继续启动云端总控台同步`)
    feishuTransport = null
  }
}

bridge = new FeishuBridge({
  config,
  agents: {
    list: () => [],
    get: () => undefined,
  },
  transport: feishuTransport,
  logger: console,
  initialControlChat,
  initialRemoteState,
  ...(!feishuTransport
    ? {
      sendText: async () => ({ messageId: 'noop' }),
      sendCard: async () => ({ messageId: 'noop' }),
    }
    : {}),
})

if (feishuTransport) {
  try {
    await feishuTransport.start()
    bridge.startNotifier()
  } catch (err) {
    console.warn(`⚠️ 飞书长连接启动失败 (${err?.message || err})，云端总控台仍正常运行`)
  }
}

hubAgent = new HubAgent({
  config,
  bridge,
  transport: feishuTransport,
  audit: null,
  logger: console,
  bootId: daemonLock?.bootId,
  bootEpochMs: daemonLock?.startedAt,
})
bridge.setHubAgent(hubAgent)

if (workbuddyLogin) {
  const wbAdapter = hubAgent.harnessRouter?.getAdapter?.('workbuddy')
  if (wbAdapter && typeof wbAdapter.authenticate === 'function') {
    console.log('🔐 正在拉起 WorkBuddy CLI 浏览器授权登录，请在电脑弹出的浏览器页面点击确认授权...')
    const authRes = await wbAdapter.authenticate()
    if (authRes?.ok) {
      const who = authRes.userInfo?.userName || authRes.userInfo?.userId || '已授权账号'
      console.log(`✅ WorkBuddy CLI 浏览器授权成功 (${who})！`)
    } else {
      console.warn(`⚠️ WorkBuddy CLI 浏览器授权未完成: ${authRes?.error || 'unknown error'}`)
    }
  } else {
    console.warn('⚠️ 未检测到可用的 WorkBuddy 适配器，跳过 --workbuddy-login')
  }
}

// Pre-populate default workspace file tree so Web UI file browser is ready immediately
try {
  const defaultDir = config.defaultWorkspace || process.cwd()
  const fsList = await listWorkspaceFiles(defaultDir, '')
  if (fsList.ok) {
    hubAgent.pendingResults.push({
      id: 'init-fs-list',
      type: 'list_files',
      at: Date.now(),
      ...fsList,
    })
    const firstDoc = fsList.entries?.find(e => !e.isDirectory && /readme|package|\.py|\.js|\.md/i.test(e.name))
    if (firstDoc) {
      const fileRead = await readWorkspaceFile(defaultDir, firstDoc.relPath)
      if (fileRead.ok) {
        hubAgent.pendingResults.push({
          id: 'init-fs-read',
          type: 'read_file',
          at: Date.now(),
          ...fileRead,
        })
      }
    }
  }
} catch {
  // ignore initial workspace preview errors
}

await hubAgent.tick()

const extSessions = Array.isArray(hubAgent.cachedExternalSessions) ? hubAgent.cachedExternalSessions : []
const wbSessionsCount = extSessions.filter(s => s?.harness === 'workbuddy').length
const codexSessionsCount = extSessions.filter(s => s?.harness === 'codex').length
console.log(`✅ 已连接总控中心: ${config.hubUrl}`)
console.log(`💻 当前电脑名称: ${config.hostName} (${config.hostId})`)
console.log(
  `📂 已同步本机 DSH 会话数: ${hubAgent.cachedDiskSessions?.length || 0} 条 | ⚡ Antigravity IDE 会话数: ${hubAgent.cachedAgySessions?.length || 0} 条 | 🐼 WorkBuddy 会话数: ${wbSessionsCount} 条 | 🧠 Codex 会话数: ${codexSessionsCount} 条`,
)

if (!once) {
  hubAgent.start()
  console.log('🟢 后台常驻心跳已启动（每 2.5 秒同步一次状态与远程指令）...')
  setInterval(() => {}, 60_000)
} else {
  hubAgent.stop()
}
