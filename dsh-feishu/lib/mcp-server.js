// PocketAgents MCP Server (Zero-Dependency JSON-RPC 2.0 over Stdio)
// Exposes Human-in-the-Loop mobile tools so ANY MCP-compatible AI coding agent
// (Claude Code, OpenAI Codex, Antigravity IDE, Cursor, Windsurf, OpenClaw, etc.)
// can check PocketAgents status, ask a human on their phone, push lock-screen alerts,
// send E2EE encrypted previews to mobile, or relay tasks to another enrolled computer.

import { randomBytes, webcrypto } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandHome, parseEnvFile } from './config.js'
import {
  getClaudeApprovalDir,
  isPocketAgentsWatcherActive,
  renameSyncResilient,
} from './claude-permission-hook.js'
import { detectPocketAgentsEnvironment } from './cli-setup.js'
import { redactText } from './redact.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..')
const PKG_PATH = join(REPO_ROOT, 'package.json')

let PKG_VERSION = '1.2.31'
try {
  PKG_VERSION = JSON.parse(readFileSync(PKG_PATH, 'utf8')).version || PKG_VERSION
} catch {
  // fallback
}

export const MCP_PROTOCOL_VERSIONS = Object.freeze(['2025-03-26', '2024-11-05'])
export const MCP_SERVER_INFO = Object.freeze({
  name: 'pocketagents',
  version: PKG_VERSION,
})

const MAX_PREVIEW_BYTES = 512 * 1024
const SECRET_FILE_RE = /(?:^|[/\\])(?:\.env(?:\.[^/\\]+)?|feishu\.env|local-hub\.token|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx|jks))$/i

export const POCKETAGENTS_MCP_TOOLS = Object.freeze([
  {
    name: 'pocketagents_status',
    description:
      'Inspect local/cloud PocketAgents Hub health, connected hosts, Claude Code mobile approval hook, and Feishu lock-screen bot status (read-only, never leaks secrets). Call this first before asking the human on their phone.',
    inputSchema: {
      type: 'object',
      properties: {
        includeHosts: {
          type: 'boolean',
          description: 'When true (default), also query online host summaries from the active Hub if reachable.',
          default: true,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ask_human_on_phone',
    description:
      'Ask the human user for a 1-tap Allow/Deny approval or multiple-choice decision directly on their phone (iPhone/Android/Feishu lock-screen) via PocketAgents and wait for their reply. Ideal before destructive commands, deployments, or architecture choices while the user is away from the keyboard.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'Clear question or action description shown on the user phone card.',
        },
        title: {
          type: 'string',
          description: 'Short card title (optional, max 80 chars).',
        },
        commandLine: {
          type: 'string',
          description: 'Optional command or operation preview shown in monospace on the phone card.',
        },
        options: {
          type: 'array',
          description:
            'Optional structured choices (2-6 items). When provided, renders a multiple-choice picker on mobile instead of simple Allow/Deny.',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['label'],
              },
            ],
          },
        },
        multiSelect: {
          type: 'boolean',
          description: 'Allow selecting multiple options when `options` is provided.',
          default: false,
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory label shown on the phone card.',
        },
        timeoutSeconds: {
          type: 'integer',
          description: 'Maximum seconds to wait for the human response (5-600, default 180).',
          default: 180,
          minimum: 5,
          maximum: 600,
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'notify_phone',
    description:
      'Send an immediate lock-screen push notification (iOS Web Push / APNs via self-hosted PocketAgents Hub) to the user phone when a long build, test suite, benchmark, or background agent task completes or fails.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Notification title (max 120 chars).',
        },
        body: {
          type: 'string',
          description: 'Notification summary message (max 500 chars).',
        },
        severity: {
          type: 'string',
          enum: ['info', 'success', 'warning', 'error'],
          description: 'Severity level for badge/prefix formatting.',
          default: 'info',
        },
        url: {
          type: 'string',
          description: 'Optional relative path (e.g. `/` or `/share/...`) opened when the user taps the notification.',
        },
        tag: {
          type: 'string',
          description: 'Optional deduplication tag.',
        },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'send_preview_to_phone',
    description:
      'Encrypt a Markdown report, log summary, or local text file client-side with AES-256-GCM (the Hub server never sees the plaintext or key), publish an E2EE replay link on your self-hosted PocketAgents Hub, and optionally push the link straight to your phone.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Human-readable title for the mobile preview card (max 120 chars).',
        },
        content: {
          type: 'string',
          description: 'Markdown or plain-text content to encrypt and send to mobile. Provide either `content` or `filePath`.',
        },
        filePath: {
          type: 'string',
          description: 'Optional local UTF-8 file path to read (max 512 KB; refuses private env/key files).',
        },
        notifyPhone: {
          type: 'boolean',
          description: 'Also send a mobile push notification containing the preview title & deep link (default true).',
          default: true,
        },
        hostName: {
          type: 'string',
          description: 'Optional computer label displayed on the replay card.',
        },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'relay_to_host',
    description:
      'List enrolled computers on your self-hosted PocketAgents Hub or dispatch a prompt to another online computer (e.g. home Mac mini, office workstation, Linux/Windows host). Cross-host dispatch requires an admin Hub token.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list_hosts', 'send_prompt'],
          description: 'Use `list_hosts` to inspect online computers, or `send_prompt` to dispatch work to a target hostId.',
          default: 'list_hosts',
        },
        hostId: {
          type: 'string',
          description: 'Target hostId (required when action is `send_prompt`).',
        },
        prompt: {
          type: 'string',
          description: 'Instruction text to send to the remote host (required when action is `send_prompt`).',
        },
        agentId: {
          type: 'string',
          description: 'Optional existing remote session/agentId to continue. Omit to start a new session.',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory on the remote host when starting a new session.',
        },
        harness: {
          type: 'string',
          enum: ['auto', 'claude', 'codex', 'antigravity', 'dsh', 'workbuddy'],
          description: 'Optional target AI coding harness on the remote host.',
          default: 'auto',
        },
      },
      additionalProperties: false,
    },
  },
])

export const POCKETAGENTS_MCP_RESOURCES = Object.freeze([
  {
    uri: 'pocketagents://llms',
    name: 'PocketAgents LLMs.txt Overview',
    description: 'Concise machine-readable overview of PocketAgents capabilities, CLI commands, and architecture.',
    mimeType: 'text/plain',
  },
  {
    uri: 'pocketagents://compare',
    name: 'PocketAgents Objective Comparison Matrix',
    description: 'Verifiable feature and architecture comparison vs ByteDance TRAE SOLO Mobile, Orca, and OpenClaw.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'pocketagents://quickstart',
    name: 'PocketAgents 1-Minute Setup Guide',
    description: 'Safe 4-gate onboarding commands for LAN tryout, Railway fixed HTTPS, Voice BYOK, and Feishu bot.',
    mimeType: 'text/markdown',
  },
])

export const POCKETAGENTS_MCP_PROMPTS = Object.freeze([
  {
    name: 'setup_mobile_approval',
    description: 'Walk the user through setting up PocketAgents mobile approvals (Local LAN vs 24/7 Railway HTTPS).',
    arguments: [
      {
        name: 'phonePlatform',
        description: 'Optional phone type: ios, android, or huawei',
        required: false,
      },
    ],
  },
  {
    name: 'afk_watch_and_notify',
    description: 'Template for running a long task unattended while asking the human on phone only on risky operations and notifying on completion.',
    arguments: [
      {
        name: 'taskSummary',
        description: 'Short description of the unattended task',
        required: true,
      },
    ],
  },
])

function readSafeRepoText(relPath, fallback = '') {
  try {
    const p = join(REPO_ROOT, relPath)
    if (existsSync(p)) return readFileSync(p, 'utf8')
  } catch {
    // ignore
  }
  return fallback
}

function readEnvSafe(filePath) {
  try {
    if (!filePath || !existsSync(filePath)) return {}
    return parseEnvFile(readFileSync(filePath, 'utf8'))
  } catch {
    return {}
  }
}

export function resolveMcpHubCredentials({
  dshHome = process.env.FEISHU_DSH_HOME || process.env.DSH_HOME || join(homedir(), '.dsh'),
  claudeHome = process.env.CLAUDE_HOME || join(homedir(), '.claude'),
  env = process.env,
} = {}) {
  const envInfo = detectPocketAgentsEnvironment({ dshHome, claudeHome, env })
  const feishuEnv = readEnvSafe(envInfo.feishuEnvPath)

  const explicitUrl = String(
    env.POCKETAGENTS_HUB_URL || env.FEISHU_HUB_URL || feishuEnv.FEISHU_HUB_URL || '',
  )
    .trim()
    .replace(/\/+$/, '')

  const explicitToken = String(
    env.POCKETAGENTS_HUB_TOKEN || env.FEISHU_HUB_TOKEN || feishuEnv.FEISHU_HUB_TOKEN || '',
  ).trim()

  let hubUrl = explicitUrl
  let hubToken = explicitToken
  let source = explicitUrl ? 'cloud_or_env' : 'none'

  if (!hubUrl && envInfo.localHub?.alive && envInfo.localHub?.port) {
    hubUrl = `http://127.0.0.1:${envInfo.localHub.port}`
    source = 'local_hub'
    if (!hubToken && envInfo.localHub.tokenFile && existsSync(envInfo.localHub.tokenFile)) {
      try {
        hubToken = readFileSync(envInfo.localHub.tokenFile, 'utf8').trim()
      } catch {
        // ignore unreadable token file
      }
    }
  }

  return {
    envInfo,
    hubUrl,
    hubToken,
    hasToken: Boolean(hubToken),
    isHostScopedToken: hubToken.startsWith('hst_'),
    hostId: String(
      env.POCKETAGENTS_HOST_ID ||
        env.FEISHU_HOST_ID ||
        feishuEnv.FEISHU_HOST_ID ||
        envInfo.daemon?.hostId ||
        hostname() ||
        'local-host',
    ).trim(),
    source,
  }
}

function generateMcpApprovalCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(6)
  let suffix = ''
  for (let i = 0; i < 6; i += 1) {
    suffix += alphabet[bytes[i] % alphabet.length]
  }
  return `MCP-${suffix}`
}

function ensurePrivateDir(dirPath) {
  mkdirSync(dirPath, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dirPath, 0o700)
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

function safeUnlink(filePath) {
  try {
    unlinkSync(filePath)
  } catch {
    // ignore missing file
  }
}

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export async function encryptSharePayloadAesGcm(payloadObj) {
  const rawKeyBytes = randomBytes(32)
  const ivBytes = randomBytes(12)
  const cryptoKey = await webcrypto.subtle.importKey(
    'raw',
    rawKeyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  )
  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8')
  const cipherBuf = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes },
    cryptoKey,
    plaintext,
  )
  return {
    keyBase64Url: toBase64Url(rawKeyBytes),
    ivBase64: Buffer.from(ivBytes).toString('base64'),
    ciphertextBase64: Buffer.from(cipherBuf).toString('base64'),
  }
}

async function fetchJson(fetchImpl, url, opts = {}, timeoutMs = 8000) {
  try {
    const res = await fetchImpl(url, {
      ...opts,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { ok: res.ok, status: res.status, json, text }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      json: null,
      error: String(err?.message || err || 'Network request failed'),
    }
  }
}

function makeToolResult(payload, { isError = false } = {}) {
  return {
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  }
}

function buildSetupGuidance(reason) {
  return {
    ok: false,
    setupRequired: true,
    error: reason,
    quickStart: {
      localLan5Seconds: 'npx pocketagents',
      preflightJson: 'npx pocketagents setup --json',
      fixedPublicHttps: 'npx pocketagents setup --railway',
      feishuHuaweiPush: 'npx pocketagents feishu bootstrap',
      liveSandboxDemo: 'https://pocketagents.agentrun.vip/?demo=1',
      docs: 'https://github.com/oscarka/pocketagents',
    },
  }
}

export function createPocketAgentsMcpHandler({
  dshHome = process.env.FEISHU_DSH_HOME || process.env.DSH_HOME || join(homedir(), '.dsh'),
  claudeHome = process.env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_HOME || join(homedir(), '.claude'),
  env = process.env,
  fetchImpl = globalThis.fetch,
  isWatcherActiveImpl = isPocketAgentsWatcherActive,
  approvalPollIntervalMs = 180,
} = {}) {
  async function handleStatus(args = {}) {
    const creds = resolveMcpHubCredentials({ dshHome, claudeHome, env })
    const { envInfo, hubUrl, hubToken, isHostScopedToken } = creds
    const includeHosts = args.includeHosts !== false

    const summary = {
      ok: true,
      version: PKG_VERSION,
      mode: envInfo.mode,
      hubReachable: false,
      hubUrl: hubUrl || '',
      hasAuthToken: creds.hasToken,
      tokenScope: !creds.hasToken ? 'none' : isHostScopedToken ? 'host' : 'admin',
      daemonAlive: Boolean(envInfo.daemon?.alive),
      localHubAlive: Boolean(envInfo.localHub?.alive),
      watcherActive: Boolean(isWatcherActiveImpl({ claudeHome, dshHome })),
      claudeHookInstalled: Boolean(envInfo.claudeHookInstalled),
      feishuConfigured: Boolean(envInfo.feishuConfigured),
      interactiveDemoUrl: 'https://pocketagents.agentrun.vip/?demo=1',
    }

    if (hubUrl && typeof fetchImpl === 'function') {
      const health = await fetchJson(fetchImpl, `${hubUrl}/api/health`)
      if (health.ok && health.json?.ok) {
        summary.hubReachable = true
        summary.hubVersion = health.json?.build?.version || ''
      }
      if (includeHosts && hubToken && !isHostScopedToken) {
        const state = await fetchJson(fetchImpl, `${hubUrl}/api/state?lite=1`, {
          headers: {
            authorization: `Bearer ${hubToken}`,
            'x-hub-token': hubToken,
          },
        })
        if (state.ok && state.json?.ok) {
          const hosts = Array.isArray(state.json.hosts) ? state.json.hosts : []
          summary.hosts = hosts.map(h => ({
            hostId: h.hostId,
            hostName: h.hostName || h.hostId,
            online: Boolean(h.online),
            platform: h.platform || '',
            pendingApprovalsCount: Array.isArray(h.pendingApprovals) ? h.pendingApprovals.length : 0,
            activeSessionsCount: Array.isArray(h.sessions) ? h.sessions.length : 0,
          }))
          summary.activeHostId = state.json.activeHostId || ''
        }
      }
    }

    if (envInfo.mode === 'unconfigured' && !summary.hubReachable) {
      summary.nextSteps = [
        'Run `npx pocketagents` for a 5-second local LAN QR console (zero config).',
        'Run `npx pocketagents setup --railway` for 24/7 4G/5G HTTPS + iOS push + mobile voice.',
        'Or try the zero-install sandbox at https://pocketagents.agentrun.vip/?demo=1',
      ]
    }

    return makeToolResult(summary)
  }

  async function handleAskHumanOnPhone(args = {}) {
    const question = redactText(String(args.question || '').trim())
    if (!question) {
      return makeToolResult({ ok: false, error: '`question` is required' }, { isError: true })
    }

    const watcherAlive = Boolean(isWatcherActiveImpl({ claudeHome, dshHome }))
    if (!watcherAlive) {
      return makeToolResult(
        buildSetupGuidance(
          'No live PocketAgents host daemon or local watcher is running on this machine, so phone approvals cannot be delivered yet. Start PocketAgents first.',
        ),
        { isError: true },
      )
    }

    const timeoutSeconds = Math.min(600, Math.max(5, Number.parseInt(String(args.timeoutSeconds ?? 180), 10) || 180))
    const timeoutMs = timeoutSeconds * 1000
    const cwd = String(args.cwd || process.cwd() || '').trim()
    const project = cwd ? basename(cwd) : 'mcp'
    const code = generateMcpApprovalCode()
    const now = Date.now()
    const rawOptions = Array.isArray(args.options) ? args.options.filter(Boolean).slice(0, 6) : []
    const isChoiceQuestion = rawOptions.length >= 2

    const title = redactText(String(args.title || '').trim()).slice(0, 80) ||
      (isChoiceQuestion ? `Agent 需要你决策 (${project})` : `Agent 请求手机确认 (${project})`)
    const commandLine = redactText(String(args.commandLine || '').trim()).slice(0, 400)

    const descriptor = isChoiceQuestion
      ? {
          code,
          agentId: `mcp:${process.pid}`,
          rawSessionId: `mcp-${process.pid}`,
          harness: 'claude',
          project,
          cwd,
          title,
          promptTitle: title,
          kind: 'question',
          toolName: 'AskUserQuestion',
          command: commandLine,
          commandLine,
          reason: question.slice(0, 500),
          questions: [
            {
              id: 'q_1',
              header: title.slice(0, 32),
              question: question.slice(0, 500),
              multiSelect: Boolean(args.multiSelect),
              options: rawOptions.map(opt =>
                typeof opt === 'string'
                  ? { label: opt.slice(0, 120), description: '' }
                  : {
                      label: String(opt.label || '').slice(0, 120),
                      description: String(opt.description || '').slice(0, 200),
                    },
              ),
            },
          ],
          toolInput: {},
          ruleHint: 'MCP',
          allowWildcard: false,
          createdAt: now,
          pid: process.pid,
        }
      : {
          code,
          agentId: `mcp:${process.pid}`,
          rawSessionId: `mcp-${process.pid}`,
          harness: 'claude',
          project,
          cwd,
          title,
          kind: 'command',
          toolName: 'MCPApproval',
          command: commandLine || question.slice(0, 240),
          commandLine: commandLine || question.slice(0, 240),
          reason: question.slice(0, 500),
          options: [{ index: 1, label: '1. 同意执行' }],
          toolInput: {},
          ruleHint: 'MCPApproval',
          allowWildcard: false,
          createdAt: now,
          pid: process.pid,
        }

    const dir = getClaudeApprovalDir(claudeHome)
    ensurePrivateDir(dir)
    const reqPath = join(dir, `req-${code}.json`)
    const resPath = join(dir, `res-${code}.json`)
    const reqTmp = `${reqPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
    writeFileSync(reqTmp, JSON.stringify(descriptor, null, 2), { mode: 0o600 })
    renameSyncResilient(reqTmp, reqPath)

    const startedAt = Date.now()
    const decision = await new Promise(resolveWait => {
      let settled = false
      let watcher = null
      let pollTimer = null
      let timeoutTimer = null

      const finish = outcome => {
        if (settled) return
        settled = true
        try {
          watcher?.close()
        } catch {
          // ignore
        }
        if (pollTimer) clearInterval(pollTimer)
        if (timeoutTimer) clearTimeout(timeoutTimer)
        safeUnlink(reqPath)
        safeUnlink(resPath)
        resolveWait(outcome)
      }

      const checkReady = () => {
        if (!existsSync(resPath)) return
        try {
          const parsed = JSON.parse(readFileSync(resPath, 'utf8'))
          if (parsed && typeof parsed === 'object') {
            finish({ timedOut: false, decision: parsed })
          }
        } catch {
          // wait for rename completion
        }
      }

      try {
        watcher = watch(dir, () => checkReady())
      } catch {
        // poll fallback handles filesystems without fs.watch
      }
      pollTimer = setInterval(checkReady, approvalPollIntervalMs)
      timeoutTimer = setTimeout(() => finish({ timedOut: true, decision: null }), timeoutMs)
      checkReady()
    })

    const elapsedMs = Date.now() - startedAt
    if (decision.timedOut) {
      return makeToolResult({
        ok: false,
        timedOut: true,
        code,
        elapsedMs,
        error: `Human did not respond on phone within ${timeoutSeconds}s.`,
      })
    }

    const d = decision.decision || {}
    return makeToolResult({
      ok: true,
      code,
      approved: d.allow !== false,
      optionIndex: Number(d.optionIndex || (d.allow === false ? 0 : 1)),
      ...(d.answers && typeof d.answers === 'object' ? { answers: d.answers } : {}),
      ...(d.message ? { message: String(d.message) } : {}),
      elapsedMs,
    })
  }

  async function handleNotifyPhone(args = {}) {
    const title = redactText(String(args.title || '').trim()).slice(0, 120)
    const body = redactText(String(args.body || '').trim()).slice(0, 500)
    if (!title || !body) {
      return makeToolResult({ ok: false, error: '`title` and `body` are required' }, { isError: true })
    }

    const creds = resolveMcpHubCredentials({ dshHome, claudeHome, env })
    if (!creds.hubUrl || !creds.hubToken) {
      return makeToolResult(
        buildSetupGuidance(
          'No active PocketAgents Hub URL/token found. Start `npx pocketagents` locally or configure a fixed Railway Hub with `npx pocketagents setup --railway`.',
        ),
        { isError: true },
      )
    }

    const severity = ['info', 'success', 'warning', 'error'].includes(String(args.severity || ''))
      ? String(args.severity)
      : 'info'
    const safeUrl = typeof args.url === 'string' && args.url.startsWith('/') ? args.url.slice(0, 260) : '/'
    const res = await fetchJson(fetchImpl, `${creds.hubUrl}/api/mcp/notify`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${creds.hubToken}`,
        'x-hub-token': creds.hubToken,
      },
      body: JSON.stringify({
        hostId: creds.hostId,
        title,
        body,
        severity,
        url: safeUrl,
        ...(args.tag ? { tag: String(args.tag).slice(0, 64) } : {}),
      }),
    })

    if (!res.ok) {
      return makeToolResult(
        {
          ok: false,
          status: res.status,
          error: res.json?.error || res.error || `Hub rejected notification (HTTP ${res.status})`,
        },
        { isError: true },
      )
    }

    return makeToolResult({
      ok: true,
      hubUrl: creds.hubUrl,
      sentCount: Number(res.json?.sentCount || 0),
      totalSubscriptions: Number(res.json?.totalSubscriptions || 0),
      webPushSent: Number(res.json?.webPushSent || 0),
      apnsSent: Number(res.json?.apnsSent || 0),
      note:
        Number(res.json?.totalSubscriptions || 0) === 0
          ? 'Notification reached the Hub, but no phone has enabled Web Push / iOS APNs on this Hub yet. Open the Hub on iPhone Safari -> Add to Home Screen -> enable notifications (or run `npx pocketagents feishu bootstrap` on Huawei/Android).'
          : 'Push delivered to subscribed phone devices.',
    })
  }

  async function handleSendPreviewToPhone(args = {}) {
    const title = redactText(String(args.title || '').trim()).slice(0, 120)
    if (!title) {
      return makeToolResult({ ok: false, error: '`title` is required' }, { isError: true })
    }

    let bodyText = typeof args.content === 'string' ? args.content : ''
    let sourcePath = ''
    if (!bodyText && args.filePath) {
      const resolvedPath = resolve(expandHome(String(args.filePath).trim()))
      if (SECRET_FILE_RE.test(resolvedPath)) {
        return makeToolResult(
          { ok: false, error: 'Refused to share a private env/key/secret file for safety.' },
          { isError: true },
        )
      }
      if (!existsSync(resolvedPath)) {
        return makeToolResult({ ok: false, error: `File not found: ${resolvedPath}` }, { isError: true })
      }
      const st = statSync(resolvedPath)
      if (!st.isFile() || st.size > MAX_PREVIEW_BYTES) {
        return makeToolResult(
          { ok: false, error: `Preview file must be a regular file <= ${MAX_PREVIEW_BYTES} bytes.` },
          { isError: true },
        )
      }
      bodyText = readFileSync(resolvedPath, 'utf8')
      sourcePath = resolvedPath
    }

    if (!bodyText.trim()) {
      return makeToolResult(
        { ok: false, error: 'Provide either non-empty `content` or a readable `filePath`.' },
        { isError: true },
      )
    }

    const creds = resolveMcpHubCredentials({ dshHome, claudeHome, env })
    if (!creds.hubUrl || !creds.hubToken) {
      return makeToolResult(
        buildSetupGuidance('No active PocketAgents Hub URL/token found to publish the E2EE mobile preview.'),
        { isError: true },
      )
    }

    const hostName = String(args.hostName || hostname() || creds.hostId).slice(0, 64)
    const encrypted = await encryptSharePayloadAesGcm({
      title,
      hostName,
      cwd: sourcePath ? dirname(sourcePath) : process.cwd(),
      transcript: [
        {
          role: 'assistant',
          text: redactText(bodyText),
          tools: sourcePath ? [{ name: `file:${basename(sourcePath)}` }] : [{ name: 'pocketagents-mcp' }],
        },
      ],
    })

    const shareRes = await fetchJson(fetchImpl, `${creds.hubUrl}/api/shares`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${creds.hubToken}`,
        'x-hub-token': creds.hubToken,
      },
      body: JSON.stringify({
        title,
        hostId: creds.hostId,
        hostName,
        agentId: 'pocketagents-mcp',
        messageCount: 1,
        ivBase64: encrypted.ivBase64,
        ciphertextBase64: encrypted.ciphertextBase64,
      }),
    })

    if (!shareRes.ok || !shareRes.json?.share?.id) {
      return makeToolResult(
        {
          ok: false,
          status: shareRes.status,
          error: shareRes.json?.error || shareRes.error || `Failed to create encrypted share (HTTP ${shareRes.status})`,
        },
        { isError: true },
      )
    }

    const shareId = shareRes.json.share.id
    const sharePath = `/share/${encodeURIComponent(shareId)}`
    const shareUrl = `${creds.hubUrl}${sharePath}#k=${encrypted.keyBase64Url}`

    let pushResult = null
    if (args.notifyPhone !== false) {
      const pushRes = await fetchJson(fetchImpl, `${creds.hubUrl}/api/mcp/notify`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${creds.hubToken}`,
          'x-hub-token': creds.hubToken,
        },
        body: JSON.stringify({
          hostId: creds.hostId,
          title: `📄 ${title}`,
          body: redactText(bodyText).replace(/\s+/g, ' ').slice(0, 180),
          severity: 'info',
          url: `${sharePath}#k=${encrypted.keyBase64Url}`,
          tag: `mcp-share-${shareId}`,
        }),
      })
      pushResult = {
        attempted: true,
        ok: pushRes.ok,
        sentCount: Number(pushRes.json?.sentCount || 0),
      }
    }

    return makeToolResult({
      ok: true,
      encrypted: true,
      algorithm: 'AES-256-GCM (client-side; server never sees plaintext or #k= key)',
      shareId,
      shareUrl,
      ...(pushResult ? { push: pushResult } : {}),
    })
  }

  async function handleRelayToHost(args = {}) {
    const action = String(args.action || 'list_hosts').trim()
    const creds = resolveMcpHubCredentials({ dshHome, claudeHome, env })
    if (!creds.hubUrl || !creds.hubToken) {
      return makeToolResult(
        buildSetupGuidance('No active PocketAgents Hub URL/token found for multi-host relay.'),
        { isError: true },
      )
    }
    if (creds.isHostScopedToken) {
      return makeToolResult(
        {
          ok: false,
          hostTokenLimited: true,
          error:
            'This machine uses a host-scoped token (`hst_...`), which is isolated to its own host for security. Set an admin `POCKETAGENTS_HUB_TOKEN` in your MCP client config to list or dispatch to other hosts.',
        },
        { isError: true },
      )
    }

    if (action === 'list_hosts') {
      const state = await fetchJson(fetchImpl, `${creds.hubUrl}/api/state?lite=1`, {
        headers: {
          authorization: `Bearer ${creds.hubToken}`,
          'x-hub-token': creds.hubToken,
        },
      })
      if (!state.ok || !state.json?.ok) {
        return makeToolResult(
          { ok: false, status: state.status, error: state.json?.error || state.error || 'Failed to read Hub state' },
          { isError: true },
        )
      }
      const hosts = (Array.isArray(state.json.hosts) ? state.json.hosts : []).map(h => ({
        hostId: h.hostId,
        hostName: h.hostName || h.hostId,
        online: Boolean(h.online),
        platform: h.platform || '',
        activeSessions: (Array.isArray(h.sessions) ? h.sessions : []).slice(0, 8).map(s => ({
          id: s.id,
          title: s.title || s.name || s.id,
          harness: s.harness || '',
          status: s.status || '',
        })),
      }))
      return makeToolResult({
        ok: true,
        hubUrl: creds.hubUrl,
        activeHostId: state.json.activeHostId || '',
        hosts,
      })
    }

    if (action === 'send_prompt') {
      const hostId = String(args.hostId || '').trim()
      const prompt = String(args.prompt || '').trim()
      if (!hostId || !prompt) {
        return makeToolResult(
          { ok: false, error: '`hostId` and `prompt` are required when action is `send_prompt`.' },
          { isError: true },
        )
      }
      const payload = args.agentId
        ? {
            type: 'prompt',
            agentId: String(args.agentId).trim(),
            text: prompt,
          }
        : {
            type: 'new_session',
            prompt,
            ...(args.cwd ? { cwd: String(args.cwd).trim() } : {}),
            ...(args.harness && args.harness !== 'auto' ? { harness: String(args.harness) } : {}),
          }

      const cmdRes = await fetchJson(
        fetchImpl,
        `${creds.hubUrl}/api/hosts/${encodeURIComponent(hostId)}/command`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${creds.hubToken}`,
            'x-hub-token': creds.hubToken,
          },
          body: JSON.stringify(payload),
        },
      )

      if (!cmdRes.ok || !cmdRes.json?.ok) {
        return makeToolResult(
          {
            ok: false,
            status: cmdRes.status,
            error: cmdRes.json?.error || cmdRes.error || `Failed to dispatch command to host ${hostId}`,
          },
          { isError: true },
        )
      }
      return makeToolResult({
        ok: true,
        hostId,
        dispatchedType: payload.type,
        commandId: cmdRes.json.command?.id || cmdRes.json.id || '',
      })
    }

    return makeToolResult({ ok: false, error: `Unknown action: ${action}` }, { isError: true })
  }

  async function handleJsonRpcMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      }
    }

    const { id, method, params = {} } = msg
    const isNotification = id === undefined || id === null

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null
    }

    if (method === 'initialize') {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL_VERSIONS[0]
      const negotiated = MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0]
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
          instructions:
            'PocketAgents connects AI coding agents to the user phone with 100% self-hosted zero-vendor-relay control. Call pocketagents_status first, use ask_human_on_phone before risky or ambiguous actions when the user is AFK, use notify_phone when long tasks complete, and send_preview_to_phone for E2EE mobile reports.',
        },
      }
    }

    if (method === 'ping') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} }
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: POCKETAGENTS_MCP_TOOLS },
      }
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '').trim()
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      try {
        let result
        switch (toolName) {
          case 'pocketagents_status':
            result = await handleStatus(toolArgs)
            break
          case 'ask_human_on_phone':
            result = await handleAskHumanOnPhone(toolArgs)
            break
          case 'notify_phone':
            result = await handleNotifyPhone(toolArgs)
            break
          case 'send_preview_to_phone':
            result = await handleSendPreviewToPhone(toolArgs)
            break
          case 'relay_to_host':
            result = await handleRelayToHost(toolArgs)
            break
          default:
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: `Unknown tool: ${toolName}` },
            }
        }
        return { jsonrpc: '2.0', id, result }
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: makeToolResult(
            { ok: false, error: redactText(String(err?.message || err || 'Tool execution error')) },
            { isError: true },
          ),
        }
      }
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: POCKETAGENTS_MCP_RESOURCES },
      }
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '').trim()
      if (uri === 'pocketagents://llms') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'text/plain',
                text: readSafeRepoText('llms.txt', '# PocketAgents\nRun `npx pocketagents` for mobile remote control.'),
              },
            ],
          },
        }
      }
      if (uri === 'pocketagents://compare') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: readSafeRepoText('docs/compare.md', '# PocketAgents Comparison\nSee https://github.com/oscarka/pocketagents'),
              },
            ],
          },
        }
      }
      if (uri === 'pocketagents://quickstart') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: readSafeRepoText('skills/pocketagents/SKILL.md', '# PocketAgents Quickstart\nRun `npx pocketagents setup --json`.'),
              },
            ],
          },
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      }
    }

    if (method === 'prompts/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { prompts: POCKETAGENTS_MCP_PROMPTS },
      }
    }

    if (method === 'prompts/get') {
      const promptName = String(params?.name || '').trim()
      const pArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      if (promptName === 'setup_mobile_approval') {
        const phoneHint = pArgs.phonePlatform ? ` (user phone: ${String(pArgs.phonePlatform)})` : ''
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: 'Safe PocketAgents mobile approval onboarding',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Help me configure PocketAgents mobile approvals${phoneHint}. First call pocketagents_status (or run \`npx pocketagents setup --json\`), then clearly compare Local LAN (5s, free, same Wi-Fi, no mic/push) vs Railway Fixed HTTPS (4G/5G + voice + push) and let me pick before starting any service.`,
                },
              },
            ],
          },
        }
      }
      if (promptName === 'afk_watch_and_notify') {
        const taskSummary = String(pArgs.taskSummary || 'long-running engineering task')
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: 'AFK workflow with phone approval gate and completion push',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `I am stepping away while you work on: ${taskSummary}. Before running destructive commands, production deploys, or major architectural choices, call ask_human_on_phone. When done (or if blocked), call send_preview_to_phone with a concise report and call notify_phone.`,
                },
              },
            ],
          },
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown prompt: ${promptName}` },
      }
    }

    if (isNotification) return null
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    }
  }

  return {
    handleJsonRpcMessage,
  }
}

export function runPocketAgentsMcpServer({
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  handlerOptions = {},
} = {}) {
  const { handleJsonRpcMessage } = createPocketAgentsMcpHandler(handlerOptions)
  let buffer = Buffer.alloc(0)
  let useContentLengthFraming = false
  let pendingQueue = Promise.resolve()

  function writeMessage(response) {
    if (!response) return
    const serialized = JSON.stringify(response)
    if (useContentLengthFraming) {
      const byteLen = Buffer.byteLength(serialized, 'utf8')
      stdout.write(`Content-Length: ${byteLen}\r\n\r\n${serialized}`)
    } else {
      stdout.write(`${serialized}\n`)
    }
  }

  function enqueuePayload(rawJson) {
    pendingQueue = pendingQueue
      .then(async () => {
        let parsed
        try {
          parsed = JSON.parse(rawJson)
        } catch {
          writeMessage({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          })
          return
        }
        const reply = await handleJsonRpcMessage(parsed)
        if (reply) writeMessage(reply)
      })
      .catch(err => {
        try {
          stderr.write(`[pocketagents-mcp] internal error: ${err?.message || err}\n`)
        } catch {
          // ignore
        }
      })
  }

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading CR/LF between frames
      let startIdx = 0
      while (startIdx < buffer.length && (buffer[startIdx] === 0x0d || buffer[startIdx] === 0x0a)) {
        startIdx += 1
      }
      if (startIdx > 0) {
        buffer = buffer.subarray(startIdx)
        if (buffer.length === 0) return
      }

      // Support optional Content-Length LSP-style framing
      const headPreview = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii')
      if (/^Content-Length:/i.test(headPreview)) {
        useContentLengthFraming = true
        const headerEnd = buffer.indexOf('\r\n\r\n')
        const altHeaderEnd = headerEnd === -1 ? buffer.indexOf('\n\n') : -1
        const sepIdx = headerEnd !== -1 ? headerEnd : altHeaderEnd
        const sepLen = headerEnd !== -1 ? 4 : 2
        if (sepIdx === -1) return
        const headerText = buffer.subarray(0, sepIdx).toString('ascii')
        const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText)
        if (!lenMatch) {
          buffer = buffer.subarray(sepIdx + sepLen)
          continue
        }
        const bodyLen = Number.parseInt(lenMatch[1], 10)
        const totalNeed = sepIdx + sepLen + bodyLen
        if (buffer.length < totalNeed) return
        const payload = buffer.subarray(sepIdx + sepLen, totalNeed).toString('utf8')
        buffer = buffer.subarray(totalNeed)
        enqueuePayload(payload)
        continue
      }

      // Standard MCP stdio newline-delimited JSON-RPC
      const nlIdx = buffer.indexOf(0x0a)
      if (nlIdx === -1) return
      const line = buffer.subarray(0, nlIdx).toString('utf8').trim()
      buffer = buffer.subarray(nlIdx + 1)
      if (line) enqueuePayload(line)
    }
  }

  return new Promise(resolveDone => {
    const onData = chunk => {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      buffer = Buffer.concat([buffer, piece])
      drainBuffer()
    }
    const onEnd = () => {
      // Flush any trailing unterminated single-line JSON frame on EOF
      const trailing = buffer.toString('utf8').trim()
      buffer = Buffer.alloc(0)
      if (trailing && trailing.startsWith('{')) {
        enqueuePayload(trailing)
      }
      void pendingQueue.finally(() => resolveDone(0))
    }
    stdin.on('data', onData)
    stdin.on('end', onEnd)
    stdin.resume?.()
  })
}
