// Automated Feishu Bot bootstrap, live verification, and minimum-permission export.
// Bridges the classic chicken-and-egg Feishu setup trap by starting a real WebSocket
// long-connection BEFORE saving "Long Connection" event subscription in open.feishu.cn.

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expandHome, parseEnvFile } from './config.js'

const execFileAsync = promisify(execFile)

export const FEISHU_APP_ID_RE = /^cli_[0-9a-fA-F]{16}$/

export function generateFeishuVerifyCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(6)
  let code = ''
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[bytes[i] % alphabet.length]
  }
  return code
}

/**
 * Minimal tenant permissions required by PocketAgents bidirectional Feishu bot
 * (DM messages, @bot group messages, interactive approval cards, media upload).
 * Compatible with Feishu Developer Console -> Permissions -> "Batch Import".
 */
export const FEISHU_REQUIRED_PERMISSIONS = Object.freeze({
  scopes: {
    tenant: [
      'im:message',
      'im:message:send_as_bot',
      'im:message.p2p_msg:readonly',
      'im:message.group_at_msg:readonly',
      'im:chat:readonly',
      'im:resource',
      'cardkit:card:write',
    ],
    user: [],
  },
})

export function buildFeishuAppConsoleUrls(appId = '') {
  const id = String(appId || '').trim()
  if (!id) {
    return {
      home: 'https://open.feishu.cn/app',
      baseInfo: 'https://open.feishu.cn/app',
      bot: 'https://open.feishu.cn/app',
      auth: 'https://open.feishu.cn/app',
      event: 'https://open.feishu.cn/app',
      version: 'https://open.feishu.cn/app',
    }
  }
  const base = `https://open.feishu.cn/app/${encodeURIComponent(id)}`
  return {
    home: 'https://open.feishu.cn/app',
    baseInfo: `${base}/baseinfo`,
    bot: `${base}/bot`,
    auth: `${base}/auth`,
    event: `${base}/event`,
    version: `${base}/version`,
  }
}

export function detectSystemBrowserExecutable({
  platform = process.platform,
  env = process.env,
  existsSyncImpl = existsSync,
} = {}) {
  const candidates = []
  if (env.PLAYWRIGHT_CHROME_PATH) candidates.push(env.PLAYWRIGHT_CHROME_PATH)
  if (env.CHROME_PATH) candidates.push(env.CHROME_PATH)
  if (platform === 'win32') {
    const pf = env.PROGRAMFILES || 'C:\\Program Files'
    const pf86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const local = env.LOCALAPPDATA || ''
    candidates.push(
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      local ? join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '',
    )
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    )
  }
  for (const p of candidates.filter(Boolean)) {
    try {
      if (existsSyncImpl(p)) return p
    } catch { }
  }
  return ''
}

export function serializeEnvMerged(existingText = '', updates = {}) {
  const lines = existingText ? existingText.split(/\r?\n/) : []
  const updateEntries = new Map(Object.entries(updates).filter(([, v]) => v !== undefined))
  const written = new Set()
  const out = []
  for (const line of lines) {
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line.trim())
    if (match && updateEntries.has(match[1])) {
      // Emit each updated key once and drop any subsequent duplicate lines so trailing old values cannot win.
      if (!written.has(match[1])) {
        written.add(match[1])
        out.push(`${match[1]}=${JSON.stringify(String(updateEntries.get(match[1])))}`)
      }
      continue
    }
    out.push(line)
  }
  if (out.length > 0 && out[out.length - 1] === '') out.pop()
  for (const [k, v] of updateEntries.entries()) {
    if (!written.has(k)) {
      out.push(`${k}=${JSON.stringify(String(v))}`)
    }
  }
  return `${out.join('\n')}\n`
}

export async function saveFeishuEnvCredentials({
  dshHome = '',
  env = process.env,
  appId = '',
  appSecret = '',
  openId = '',
} = {}) {
  const resolvedHome = expandHome(
    dshHome || env.FEISHU_DSH_HOME || env.DSH_HOME || join(homedir(), '.dsh'),
  )
  const envFile = expandHome(env.FEISHU_APP_SECRET_FILE || join(resolvedHome, 'feishu.env'))
  const existing = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''
  const updates = {}
  if (appId) updates.FEISHU_APP_ID = appId
  if (appSecret) updates.FEISHU_APP_SECRET = appSecret
  if (openId) {
    const parsed = parseEnvFile(existing)
    const prevList = String(parsed.FEISHU_ALLOWED_OPEN_IDS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    if (!prevList.includes(openId)) prevList.push(openId)
    updates.FEISHU_ALLOWED_OPEN_IDS = prevList.join(',')
  }
  const merged = serializeEnvMerged(existing, updates)
  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 })
  await chmod(dirname(envFile), 0o700).catch(() => { })
  await writeFile(envFile, merged, { mode: 0o600 })
  await chmod(envFile, 0o600).catch(() => { })
  if (process.platform === 'win32') {
    const userName = env.USERNAME || env.USER || ''
    if (userName) {
      const principal = env.USERDOMAIN ? `${env.USERDOMAIN}\\${userName}` : userName
      await execFileAsync('icacls', [envFile, '/inheritance:r', '/grant:r', `${principal}:(R,W)`], {
        timeout: 4000,
      }).catch(() => { })
    }
  }
  return { envFile, resolvedHome }
}

/**
 * Verify Feishu App ID & Secret against live Feishu OpenAPI + optional WebSocket handshake.
 */
export async function verifyFeishuCredentials({
  appId = '',
  appSecret = '',
  checkWebSocket = true,
  timeoutMs = 12_000,
  fetchImpl = fetch,
  transportFactory = null,
} = {}) {
  const cleanId = String(appId || '').trim()
  const cleanSecret = String(appSecret || '').trim()
  if (!FEISHU_APP_ID_RE.test(cleanId)) {
    return {
      ok: false,
      tokenOk: false,
      botOk: false,
      wsReady: false,
      error: 'App ID 格式不正确（应为 cli_ 开头的 20 位字符串）',
    }
  }
  if (!cleanSecret) {
    return {
      ok: false,
      tokenOk: false,
      botOk: false,
      wsReady: false,
      error: 'App Secret 为空',
    }
  }

  let tenantToken = ''
  try {
    const tokenRes = await fetchImpl(
      'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ app_id: cleanId, app_secret: cleanSecret }),
        signal: AbortSignal.timeout(Math.min(timeoutMs, 10_000)),
      },
    )
    const tokenJson = await tokenRes.json().catch(() => ({}))
    if (!tokenRes.ok || tokenJson?.code !== 0 || !tokenJson?.tenant_access_token) {
      return {
        ok: false,
        tokenOk: false,
        botOk: false,
        wsReady: false,
        error: `App ID 或 App Secret 校验失败：${tokenJson?.msg || `HTTP ${tokenRes.status}`}`,
      }
    }
    tenantToken = String(tokenJson.tenant_access_token)
  } catch (err) {
    return {
      ok: false,
      tokenOk: false,
      botOk: false,
      wsReady: false,
      error: `无法连接飞书开放平台：${err?.message || err}`,
    }
  }

  let botOk = false
  let botName = ''
  let botOpenId = ''
  let botWarning = ''
  try {
    const botRes = await fetchImpl('https://open.feishu.cn/open-apis/bot/v3/info', {
      method: 'GET',
      headers: { authorization: `Bearer ${tenantToken}` },
      signal: AbortSignal.timeout(Math.min(timeoutMs, 10_000)),
    })
    const botJson = await botRes.json().catch(() => ({}))
    if (botRes.ok && botJson?.code === 0 && botJson?.bot) {
      botOk = true
      botName = String(botJson.bot.app_name || '')
      botOpenId = String(botJson.bot.open_id || '')
    } else {
      botWarning = botJson?.msg || '尚未开启机器人能力或尚未发布版本'
    }
  } catch (err) {
    botWarning = String(err?.message || err)
  }

  let wsReady = false
  let wsError = ''
  if (checkWebSocket) {
    let transport = null
    try {
      const createTransport = transportFactory || (async opts => {
        const { FeishuTransport } = await import('./feishu-transport.js')
        return new FeishuTransport(opts)
      })
      wsReady = await new Promise(async resolvePromise => {
        let settled = false
        const finish = val => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolvePromise(val)
        }
        const timer = setTimeout(() => {
          wsError = `长连接握手超时 (${Math.round(timeoutMs / 1000)}s)`
          finish(false)
        }, timeoutMs)
        timer.unref?.()
        try {
          transport = await createTransport({
            appId: cleanId,
            appSecret: cleanSecret,
            logger: { info: () => { }, warn: () => { }, error: () => { } },
            onEvent: () => { },
            onCardAction: () => { },
            onStatus: (status, detail) => {
              if (status === 'ready' || status === 'reconnected') finish(true)
              else if (status === 'error') {
                wsError = String(detail || 'WebSocket handshake error')
              }
            },
          })
          await transport.start()
          if (transport.connected) finish(true)
        } catch (err) {
          wsError = String(err?.message || err)
          finish(false)
        }
      })
    } finally {
      try {
        await transport?.stop?.()
      } catch { }
    }
  }

  const ok = Boolean(tenantToken && (!checkWebSocket || wsReady))
  return {
    ok,
    tokenOk: true,
    botOk,
    botName,
    botOpenId,
    wsReady,
    ...(botWarning ? { botWarning } : {}),
    ...(wsError ? { wsError } : {}),
  }
}

export function buildFeishuTestApprovalCard(botName = 'PocketAgents 助手') {
  return {
    config: { wide_screen_mode: true },
    header: {
      template: 'green',
      title: { tag: 'plain_text', content: `✅ ${botName} · 双向飞书通道已打通` },
    },
    elements: [
      {
        tag: 'markdown',
        content: [
          '华为/安卓/iPhone 手机现已接入 **PocketAgents 双向飞书提醒与审批**！',
          '',
          '- 当电脑上的 DSH / Claude Code / Codex / Antigravity 需要你拍板或任务完成时，这里会立即弹窗提醒',
          '- 随时回复 **`连接`** 查看运行中任务，或回复 **`!help`** 查看全部快捷指令',
        ].join('\n'),
      },
    ],
  }
}

function extractFeishuMessageText(msg = {}) {
  const raw = msg?.content
  if (typeof raw !== 'string') return ''
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed?.text === 'string') return parsed.text.trim()
  } catch { }
  return raw.trim()
}

export function isAuthorizedWhoamiEvent(data = {}, verifyCode = '') {
  const sender = data?.sender || data?.event?.sender || {}
  const msg = data?.message || data?.event?.message || {}
  const senderType = String(sender?.sender_type || '').trim().toLowerCase()
  if (senderType === 'app' || senderType === 'bot') return { ok: false }
  const openId = String(sender?.sender_id?.open_id || '').trim()
  const chatId = String(msg?.chat_id || '').trim()
  const chatType = String(msg?.chat_type || '').trim().toLowerCase()
  // Strictly allow only 1-on-1 private DM (`p2p`) to prevent enterprise group hijacking
  if (!openId || !chatId || chatType !== 'p2p') return { ok: false }
  const text = extractFeishuMessageText(msg).replace(/\s+/g, ' ').trim()
  const cleanCode = String(verifyCode || '').trim().toUpperCase()
  if (!cleanCode) return { ok: false }
  const match = /^\/whoami(?:\s+([A-Za-z0-9_-]{4,24}))?$/i.exec(text)
  if (!match || String(match[1] || '').toUpperCase() !== cleanCode) {
    return { ok: false }
  }
  return { ok: true, openId, chatId }
}

async function tryStartLiveFeishuConnection({
  appId,
  appSecret,
  transportFactory = null,
  onIncomingWhoami = null,
  verifyCode = '',
  timeoutMs = 15_000,
} = {}) {
  const createTransport = transportFactory || (async opts => {
    const { FeishuTransport } = await import('./feishu-transport.js')
    return new FeishuTransport(opts)
  })
  let transport = null
  const ready = await new Promise(async resolvePromise => {
    let settled = false
    const finish = val => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(val)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref?.()
    try {
      transport = await createTransport({
        appId,
        appSecret,
        logger: { info: () => { }, warn: () => { }, error: () => { } },
        onEvent: async data => {
          try {
            const authCheck = isAuthorizedWhoamiEvent(data, verifyCode)
            if (authCheck.ok && onIncomingWhoami) {
              await onIncomingWhoami({ openId: authCheck.openId, chatId: authCheck.chatId, transport })
            }
          } catch { }
        },
        onCardAction: () => { },
        onStatus: status => {
          if (status === 'ready' || status === 'reconnected') finish(true)
        },
      })
      await transport.start()
      if (transport.connected) finish(true)
    } catch {
      finish(false)
    }
  })
  return { ready, transport }
}

export async function loadPlaywrightDriver(playwrightLoader = null, { env = process.env, execImpl = execFileAsync, existsSyncImpl = existsSync } = {}) {
  if (typeof playwrightLoader === 'function') {
    return await playwrightLoader()
  }
  for (const modName of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(modName)
      if (mod?.chromium) return mod
    } catch { }
  }
  // Resolve globally installed playwright-core / playwright (ESM import() does not search npm global root)
  const searchRoots = []
  if (env.NODE_PATH) {
    for (const part of String(env.NODE_PATH).split(delimiter).filter(Boolean)) {
      searchRoots.push(part)
    }
  }
  try {
    const isWin = process.platform === 'win32'
    const { stdout } = isWin
      ? await execImpl(env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm', 'root', '-g'], { timeout: 4000 })
      : await execImpl('npm', ['root', '-g'], { timeout: 4000 })
    const globalRoot = String(stdout || '').trim()
    if (globalRoot) searchRoots.push(globalRoot)
  } catch { }
  if (process.platform === 'win32' && env.APPDATA) {
    searchRoots.push(join(env.APPDATA, 'npm', 'node_modules'))
  } else {
    searchRoots.push('/opt/homebrew/lib/node_modules', '/usr/local/lib/node_modules')
  }
  for (const rootDir of [...new Set(searchRoots.filter(Boolean))]) {
    for (const pkgName of ['playwright', 'playwright-core']) {
      for (const entryName of ['index.mjs', 'index.js']) {
        const entryPath = join(rootDir, pkgName, entryName)
        if (!existsSyncImpl(entryPath)) continue
        try {
          const mod = await import(pathToFileURL(entryPath).href)
          const resolved = mod?.chromium ? mod : mod?.default
          if (resolved?.chromium) return resolved
        } catch { }
      }
    }
  }
  return null
}

/**
 * Full guided / automated Feishu Bot bootstrap workflow:
 * 1. Opens open.feishu.cn in a browser (reusing system Edge/Chrome on Windows/macOS) for 1-scan login.
 * 2. Automatically creates an enterprise custom app, enables Bot capability, batch-imports minimal
 *    permissions JSON, extracts App ID & App Secret, and saves them safely to ~/.dsh/feishu.env.
 * 3. Starts a REAL outbound WebSocket long-connection FIRST so Feishu accepts "Long Connection" event mode!
 * 4. Configures event subscription (Long Connection + im.message.receive_v1) and submits version publish.
 * 5. Optionally waits for first `/whoami` DM from user's phone to lock FEISHU_ALLOWED_OPEN_IDS and send a test card.
 *
 * Gracefully degrades with exact deep-links & copy-ready permission JSON if Playwright or selectors are unavailable.
 */
export async function runFeishuBootstrap({
  appName = 'PocketAgents 助手',
  appDesc = 'PocketAgents 手机双向远控与审批助手',
  dshHome = '',
  env = process.env,
  stdout = msg => console.log(msg),
  stderr = msg => console.error(msg),
  headless = false,
  waitWhoamiSec = 90,
  noWait = false,
  existingAppId = '',
  existingAppSecret = '',
  playwrightLoader = null,
  transportFactory = null,
  fetchImpl = fetch,
  browserStepRunner = null,
} = {}) {
  let appId = String(existingAppId || '').trim()
  let appSecret = String(existingAppSecret || '').trim()
  let liveTransport = null
  let autoConfiguredStages = []
  let manualFallbackSteps = []
  const whoamiVerifyCode = generateFeishuVerifyCode()
  let incomingWhoamiHandler = null
  let bufferedWhoamiPayload = null
  const dispatchIncomingWhoami = async payload => {
    if (incomingWhoamiHandler) {
      await incomingWhoamiHandler(payload)
    } else if (!bufferedWhoamiPayload && payload?.openId) {
      bufferedWhoamiPayload = payload
    }
  }

  const cleanupTransport = async () => {
    try {
      await liveTransport?.stop?.()
    } catch { }
    liveTransport = null
  }

  try {
    // Path 1: Custom browser runner (used by tests or external driver) OR Playwright + system browser
    if (typeof browserStepRunner === 'function') {
      const res = await browserStepRunner({
        appName,
        appDesc,
        verifyCode: whoamiVerifyCode,
        permissionsJson: JSON.stringify(FEISHU_REQUIRED_PERMISSIONS, null, 2),
        onCredentialsReady: async ({ appId: cid, appSecret: csec }) => {
          appId = String(cid || '').trim()
          appSecret = String(csec || '').trim()
          await saveFeishuEnvCredentials({ dshHome, env, appId, appSecret })
          const conn = await tryStartLiveFeishuConnection({
            appId,
            appSecret,
            transportFactory,
            verifyCode: whoamiVerifyCode,
            onIncomingWhoami: dispatchIncomingWhoami,
          })
          liveTransport = conn.transport
          return { wsReady: conn.ready }
        },
      })
      if (res?.appId) appId = String(res.appId).trim()
      if (res?.appSecret) appSecret = String(res.appSecret).trim()
      if (Array.isArray(res?.completedStages)) autoConfiguredStages = res.completedStages
      if (Array.isArray(res?.manualSteps)) manualFallbackSteps = res.manualSteps
    } else if (!appId || !appSecret) {
      const pw = await loadPlaywrightDriver(playwrightLoader, { env })
      const sysBrowser = detectSystemBrowserExecutable({ env })
      if (!pw) {
        stdout('ℹ️ 未检测到本地 Playwright 浏览器驱动，切换到「精准直达 + 一键权限 JSON」极速引导模式。')
        stdout('   （若希望完全自动点击飞书后台，可先安装：npm install -g playwright-core）')
        stdout('')
        stdout('👉 请按以下 5 步极速完成（约 60 秒）：')
        stdout('   1. 打开飞书开放平台并手机飞书扫码登录：https://open.feishu.cn/app')
        stdout(`   2. 点「创建企业自建应用」(名称填：${appName}) → 添加「机器人」能力 → 在「凭证与基础信息」复制 App ID 和 App Secret`)
        stdout('   3. 回到终端执行（安全写入并自动拉起长连接）：')
        stdout('      npx pocketagents feishu setup --app-id <cli_xxx> --secret-stdin')
        stdout('   4. 在「权限管理 → 批量导入权限」粘贴以下 JSON，并到「事件与回调」完成两项长连接配置：')
        stdout('      • 事件配置：选「使用长连接接收事件」→ 保存 → 点「添加事件」勾选 im.message.receive_v1')
        stdout('      • 回调配置：选「使用长连接接收回调」→ 保存 → 点「添加回调」勾选 card.action.trigger')
        stdout('   5. 到「版本管理与发布」创建 1.0.0 版本并确认发布，然后手机飞书私聊机器人发 /whoami 即可！')
        stdout(JSON.stringify(FEISHU_REQUIRED_PERMISSIONS, null, 2))
        return {
          ok: false,
          mode: 'manual_guide',
          needsPlaywright: true,
          permissions: FEISHU_REQUIRED_PERMISSIONS,
          urls: buildFeishuAppConsoleUrls(''),
        }
      }

      stdout('🚀 正在启动飞书机器人一键自动配置流程...')
      stdout('📱 浏览器即将打开飞书开放平台，请用华为/手机飞书【扫 1 次码登录】，之后脚本将自动完成建应用、导权限、拉起长连接、订阅事件/回调与发布！')

      const launchOpts = {
        headless: Boolean(headless),
        ...(sysBrowser ? { executablePath: sysBrowser } : {}),
      }
      const browser = await pw.chromium.launch(launchOpts)
      const context = await browser.newContext({ viewport: { width: 1360, height: 860 } })
      const page = await context.newPage()

      try {
        await page.goto('https://open.feishu.cn/app', { waitUntil: 'domcontentloaded', timeout: 30_000 })
        // Give Feishu SPA time to perform its client-side redirect to accounts.feishu.cn / passport
        await page.waitForTimeout(2500)

        // Wait up to 3 minutes for the user to scan QR code and reach an authenticated developer console DOM
        stdout('⏳ 等待手机飞书扫码登录（最多等待 180 秒）...')
        const createBtn = page.locator('button:has-text("创建企业自建应用"), button:has-text("Create Custom App")').first()
        await createBtn.waitFor({ state: 'visible', timeout: 180_000 })
        await page.waitForTimeout(600)
        autoConfiguredStages.push('login')
        stdout('✅ 飞书扫码登录成功！正在自动创建企业自建应用...')

        // Step A: Create enterprise custom app
        if (await createBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await createBtn.click()
          await page.waitForTimeout(800)
          const nameInput = page.locator('input[placeholder*="名称"], input[placeholder*="name" i]').first()
          if (await nameInput.isVisible({ timeout: 5000 }).catch(() => false)) {
            await nameInput.fill(appName)
          }
          const descInput = page.locator('textarea, input[placeholder*="描述"], input[placeholder*="description" i]').first()
          if (await descInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            await descInput.fill(appDesc)
          }
          const submitCreate = page.locator('.ud__modal button:has-text("创建"), [role="dialog"] button:has-text("创建"), button:has-text("确定")').last()
          if (await submitCreate.isVisible({ timeout: 5000 }).catch(() => false)) {
            await submitCreate.click()
          }
          await page.waitForFunction(
            () => /\/app\/cli_[0-9a-fA-F]{16}/.test(location.pathname),
            null,
            { timeout: 25_000 },
          )
          const m = /\/app\/(cli_[0-9a-fA-F]{16})/.exec(page.url())
          if (m) {
            appId = m[1]
            autoConfiguredStages.push('create_app')
            stdout(`✅ 已自动创建应用：${appName} (${appId})`)
          }
        }

        if (!appId) {
          throw new Error('未能自动捕获新应用的 App ID（可能需要在页面中点击一次「创建企业自建应用」）')
        }
        const urls = buildFeishuAppConsoleUrls(appId)

        // Step B: Read App ID & App Secret from baseinfo
        await page.goto(urls.baseInfo, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        await page.waitForTimeout(1500)
        const revealBtn = page.locator('button[aria-label*="eye" i], span:has-text("查看"), [data-testid*="secret"] button').first()
        if (await revealBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await revealBtn.click().catch(() => { })
          await page.waitForTimeout(500)
        }
        const pageText = await page.evaluate(() => document.body.innerText || '')
        const secMatch = /App Secret[\s\S]{0,80}?([A-Za-z0-9]{24,48})/.exec(pageText)
        if (secMatch) {
          appSecret = secMatch[1].trim()
          autoConfiguredStages.push('read_credentials')
        }

        // Step C: Enable Bot capability
        await page.goto(urls.bot, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        await page.waitForTimeout(1200)
        const addBotBtn = page.locator('button:has-text("添加机器人"), button:has-text("添加应用能力"), button:has-text("开启")').first()
        if (await addBotBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
          await addBotBtn.click().catch(() => { })
          await page.waitForTimeout(1200)
          autoConfiguredStages.push('enable_bot')
          stdout('✅ 已开启「机器人」能力')
        }

        // Step D: Batch import minimal permissions JSON
        await page.goto(urls.auth, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        await page.waitForTimeout(1200)
        const batchImportBtn = page.locator('button:has-text("批量导入"), button:has-text("Batch import")').first()
        if (await batchImportBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await batchImportBtn.click()
          await page.waitForTimeout(700)
          const jsonBox = page.locator('textarea').first()
          if (await jsonBox.isVisible({ timeout: 4000 }).catch(() => false)) {
            await jsonBox.fill(JSON.stringify(FEISHU_REQUIRED_PERMISSIONS, null, 2))
            const nextConfirm = page.locator('[role="dialog"] button:has-text("下一步"), [role="dialog"] button:has-text("确认"), [role="dialog"] button:has-text("导入")').last()
            if (await nextConfirm.isVisible({ timeout: 3000 }).catch(() => false)) {
              await nextConfirm.click()
              await page.waitForTimeout(800)
              const finalApply = page.locator('[role="dialog"] button:has-text("申请开通"), [role="dialog"] button:has-text("确认开通"), [role="dialog"] button:has-text("确定")').last()
              if (await finalApply.isVisible({ timeout: 4000 }).catch(() => false)) {
                await finalApply.click()
                await page.waitForTimeout(1000)
              }
            }
            autoConfiguredStages.push('import_permissions')
            stdout('✅ 已批量导入 PocketAgents 最小必需权限')
          }
        }

        // Step E: Save credentials & establish REAL WebSocket long connection BEFORE saving event mode!
        if (appId && appSecret) {
          await saveFeishuEnvCredentials({ dshHome, env, appId, appSecret })
          stdout('🔗 正在提前建立本机飞书 WebSocket 长连接（确保后台一次保存成功）...')
          const conn = await tryStartLiveFeishuConnection({
            appId,
            appSecret,
            transportFactory,
            verifyCode: whoamiVerifyCode,
            onIncomingWhoami: dispatchIncomingWhoami,
          })
          liveTransport = conn.transport
          if (conn.ready) {
            autoConfiguredStages.push('long_connection_online')
            stdout('✅ 飞书长连接握手成功！正在后台保存「使用长连接接收事件/回调」并订阅消息与审批卡片...')
          }
        }

        // Step F: Switch Event Subscription to Long Connection + subscribe `im.message.receive_v1`
        // AND Callback Configuration to Long Connection + subscribe `card.action.trigger`
        await page.goto(urls.event, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        await page.waitForTimeout(1500)
        const editSubBtn = page.locator('button:has-text("编辑"), span:has-text("使用长连接接收事件")').first()
        if (await editSubBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await editSubBtn.click().catch(() => { })
          await page.waitForTimeout(600)
          const wsOption = page.locator('text=使用长连接接收事件').first()
          if (await wsOption.isVisible({ timeout: 4000 }).catch(() => false)) {
            await wsOption.click().catch(() => { })
            const saveWsBtn = page.locator('button:has-text("保存")').first()
            if (await saveWsBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
              await saveWsBtn.click().catch(() => { })
              await page.waitForTimeout(1200)
              autoConfiguredStages.push('event_long_connection')
            }
          }
        }
        // Subscribe `im.message.receive_v1`
        const addEventBtn = page.locator('button:has-text("添加事件"), button:has-text("Add Events")').first()
        if (await addEventBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await addEventBtn.click().catch(() => { })
          await page.waitForTimeout(800)
          const searchEvent = page.locator('[role="dialog"] input[placeholder*="搜索"], [role="dialog"] input[type="text"]').first()
          if (await searchEvent.isVisible({ timeout: 4000 }).catch(() => false)) {
            await searchEvent.fill('im.message.receive_v1')
            await page.waitForTimeout(900)
            const evCheck = page.locator('[role="dialog"] tr:has-text("im.message.receive_v1") input[type="checkbox"], [role="dialog"] label:has-text("im.message.receive_v1")').first()
            if (await evCheck.isVisible({ timeout: 4000 }).catch(() => false)) {
              await evCheck.click().catch(() => { })
              await page.waitForTimeout(400)
              const confirmEvBtn = page.locator('[role="dialog"] button:has-text("确认添加"), [role="dialog"] button:has-text("确认"), [role="dialog"] button:has-text("Confirm")').last()
              if (await confirmEvBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
                await confirmEvBtn.click().catch(() => { })
                await page.waitForTimeout(1000)
                autoConfiguredStages.push('event_im_message_receive_v1')
                stdout('✅ 已自动订阅事件：im.message.receive_v1（接收消息）')
              }
            }
          }
        }
        // Configure Callback Configuration -> Long Connection + `card.action.trigger`
        const callbackTab = page.locator(
          '[role="tab"]:has-text("回调配置"), [role="tab"]:has-text("Callback"), button:has-text("回调配置"), a:has-text("回调配置"), span:text-is("回调配置"), div:text-is("回调配置")',
        ).first()
        if (await callbackTab.isVisible({ timeout: 4000 }).catch(() => false)) {
          await callbackTab.click().catch(() => { })
          await page.waitForTimeout(1000)
          const editCbBtn = page.locator('button:has-text("编辑"), span:has-text("使用长连接接收回调")').first()
          if (await editCbBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
            await editCbBtn.click().catch(() => { })
            await page.waitForTimeout(600)
            const cbWsOpt = page.locator('text=使用长连接接收回调').first()
            if (await cbWsOpt.isVisible({ timeout: 4000 }).catch(() => false)) {
              await cbWsOpt.click().catch(() => { })
              const saveCbBtn = page.locator('button:has-text("保存")').first()
              if (await saveCbBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
                await saveCbBtn.click().catch(() => { })
                await page.waitForTimeout(1000)
                autoConfiguredStages.push('callback_long_connection')
              }
            }
          }
          const addCbBtn = page.locator('button:has-text("添加回调"), button:has-text("Add Callbacks")').first()
          if (await addCbBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
            await addCbBtn.click().catch(() => { })
            await page.waitForTimeout(700)
            const searchCb = page.locator('[role="dialog"] input[placeholder*="搜索"], [role="dialog"] input[type="text"]').first()
            if (await searchCb.isVisible({ timeout: 4000 }).catch(() => false)) {
              await searchCb.fill('card.action.trigger')
              await page.waitForTimeout(800)
              const cbCheck = page.locator('[role="dialog"] tr:has-text("card.action.trigger") input[type="checkbox"], [role="dialog"] label:has-text("card.action.trigger")').first()
              if (await cbCheck.isVisible({ timeout: 4000 }).catch(() => false)) {
                await cbCheck.click().catch(() => { })
                await page.waitForTimeout(400)
                const confirmCbBtn = page.locator('[role="dialog"] button:has-text("确认添加"), [role="dialog"] button:has-text("确认"), [role="dialog"] button:has-text("Confirm")').last()
                if (await confirmCbBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
                  await confirmCbBtn.click().catch(() => { })
                  await page.waitForTimeout(1000)
                  autoConfiguredStages.push('callback_card_action_trigger')
                  stdout('✅ 已自动订阅卡片回传：card.action.trigger（点按审批按钮生效）')
                }
              }
            }
          }
        }

        // Step G: Navigate to Version Management & Publish
        await page.goto(urls.version, { waitUntil: 'domcontentloaded', timeout: 25_000 })
        await page.waitForTimeout(1200)
        const createVerBtn = page.locator('button:has-text("创建版本"), button:has-text("Create a version")').first()
        if (await createVerBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await createVerBtn.click().catch(() => { })
          await page.waitForTimeout(800)
          const verInput = page.locator('input[placeholder*="1.0.0"], input[placeholder*="版本"]').first()
          if (await verInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            await verInput.fill('1.0.0')
          }
          const noteInput = page.locator('textarea').first()
          if (await noteInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            await noteInput.fill('Initial PocketAgents bidirectional remote control & approval bot')
          }
          const saveVerBtn = page.locator('button:has-text("保存")').last()
          if (await saveVerBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
            await saveVerBtn.click().catch(() => { })
            await page.waitForTimeout(1000)
            const publishBtn = page.locator('button:has-text("确认发布"), button:has-text("申请线上发布")').last()
            if (await publishBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
              await publishBtn.click().catch(() => { })
              await page.waitForTimeout(1200)
              autoConfiguredStages.push('publish_version')
              stdout('✅ 已提交版本 1.0.0 发布！')
            }
          }
        }
      } catch (pwErr) {
        manualFallbackSteps.push(`浏览器自动步骤遇阻：${pwErr?.message || pwErr}`)
      } finally {
        await browser.close().catch(() => { })
      }
    }

    if (!appId || !appSecret) {
      const urls = buildFeishuAppConsoleUrls(appId)
      stderr('⚠️ 未能自动读取到完整的 App ID / App Secret。')
      if (appId) {
        stdout(`   👉 请打开凭证页复制 App Secret：${urls.baseInfo}`)
        stdout(`   👉 复制后运行：npx pocketagents feishu setup --app-id ${appId} --secret-stdin`)
      }
      return {
        ok: false,
        appId,
        completedStages: autoConfiguredStages,
        manualSteps: manualFallbackSteps,
        urls,
        permissions: FEISHU_REQUIRED_PERMISSIONS,
      }
    }

    const { envFile } = await saveFeishuEnvCredentials({ dshHome, env, appId, appSecret })
    const verifyRes = await verifyFeishuCredentials({
      appId,
      appSecret,
      checkWebSocket: !liveTransport,
      fetchImpl,
      transportFactory,
    })

    // Step H: Optionally wait for authenticated 1-on-1 DM `/whoami <CODE>` to prevent enterprise hijack
    let boundOpenId = ''
    let testCardSent = false
    if (!noWait && waitWhoamiSec > 0 && (liveTransport || verifyRes.tokenOk)) {
      stdout('')
      stdout(`📱 最后一步安全验收：请在华为/手机飞书里私聊「${verifyRes.botName || appName}」发送：`)
      stdout(`   /whoami ${whoamiVerifyCode}`)
      stdout(`   （6 位一次性核验码防他人抢绑，等待 ${waitWhoamiSec} 秒，按 Ctrl+C 可跳过）...`)
      let whoamiResolver = null
      const whoamiPromise = new Promise(resolvePromise => {
        whoamiResolver = resolvePromise
      })
      incomingWhoamiHandler = async ({ openId, chatId, transport }) => {
        if (!openId || boundOpenId) return
        boundOpenId = openId
        await saveFeishuEnvCredentials({ dshHome, env, openId })
        const activeTx = transport || liveTransport
        if (chatId && activeTx?.sendCard) {
          try {
            await activeTx.sendCard(chatId, buildFeishuTestApprovalCard(verifyRes.botName || appName))
            testCardSent = true
          } catch { }
        }
        whoamiResolver?.(true)
      }
      if (bufferedWhoamiPayload) {
        const early = bufferedWhoamiPayload
        bufferedWhoamiPayload = null
        await incomingWhoamiHandler(early)
      }
      if (!boundOpenId && !liveTransport) {
        const conn = await tryStartLiveFeishuConnection({
          appId,
          appSecret,
          transportFactory,
          verifyCode: whoamiVerifyCode,
          onIncomingWhoami: dispatchIncomingWhoami,
        })
        liveTransport = conn.transport
      }
      if (!boundOpenId) {
        const timeoutPromise = new Promise(resolvePromise => {
          const t = setTimeout(() => resolvePromise(false), Math.max(1, waitWhoamiSec) * 1000)
          t.unref?.()
        })
        await Promise.race([whoamiPromise, timeoutPromise])
      }
    }

    const urls = buildFeishuAppConsoleUrls(appId)
    stdout('')
    stdout(`✅ 飞书机器人配置已写入：${envFile}`)
    stdout(`   App ID:       ${appId}${verifyRes.botName ? ` (${verifyRes.botName})` : ''}`)
    stdout(`   凭据验证:     ${verifyRes.tokenOk ? '✅ 通过' : '❌ 失败'}`)
    stdout(`   机器人能力:   ${verifyRes.botOk ? '✅ 已开通' : `⚠️ ${verifyRes.botWarning || '请检查是否已添加机器人并发布版本'}`}`)
    stdout(`   长连接状态:   ${verifyRes.wsReady || Boolean(liveTransport?.connected) ? '✅ 长连接在线' : `⚠️ ${verifyRes.wsError || '待验证'}`}`)
    if (boundOpenId) {
      stdout(`   白名单绑定:   ✅ 已自动锁定你的飞书账号 (${boundOpenId})`)
      if (testCardSent) stdout('   测试卡片:     ✅ 已发送至你的手机飞书，请查收！')
    } else {
      stdout('   下一步：在手机飞书搜机器人发一句 /whoami 获取账号 ID，或直接重启 PocketAgents 后台守护进程即可开始使用。')
    }
    if (manualFallbackSteps.length > 0) {
      stdout(`   如后台有未完成项，可直达检查：权限 ${urls.auth} · 长连接 ${urls.event} · 发布 ${urls.version}`)
    }

    const wsReadyNow = Boolean(verifyRes.wsReady || liveTransport?.connected)
    return {
      ok: Boolean(verifyRes.tokenOk && wsReadyNow),
      appId,
      envFile,
      verify: { ...verifyRes, wsReady: wsReadyNow },
      boundOpenId,
      testCardSent,
      completedStages: autoConfiguredStages,
      manualSteps: manualFallbackSteps,
      urls,
    }
  } finally {
    await cleanupTransport()
  }
}
