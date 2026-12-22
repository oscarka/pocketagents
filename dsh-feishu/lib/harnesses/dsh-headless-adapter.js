import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import * as zlib from 'node:zlib'
import { redactText } from '../redact.js'
import { removePendingDshInteraction, syncDshWorkspaceStorage } from '../workspace-ops.js'

function isSafeDshSessionId(id = '') {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(String(id || ''))
}

function buildCleanDshSpawnEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('FEISHU_') ||
      key === 'HUB_TOKEN' ||
      key === 'HUB_SIGNING_SECRET' ||
      key === 'DSH_HUB_TOKEN' ||
      key === 'VOICE_VAULT_SECRET' ||
      key.startsWith('VAPID_') ||
      key === 'TURN_SECRET'
    ) {
      delete env[key]
    }
  }
  return env
}

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

function decompressZstdTailText(rawBuf, maxFrames = 6) {
  if (typeof zlib.zstdDecompressSync !== 'function' || !Buffer.isBuffer(rawBuf) || rawBuf.length < 4) {
    return ''
  }
  const offsets = []
  let idx = 0
  while ((idx = rawBuf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx)
    idx += 4
  }
  if (offsets.length === 0) return ''
  const startIdx = Math.max(0, offsets.length - maxFrames)
  let out = ''
  for (let i = startIdx; i < offsets.length; i += 1) {
    const slice = rawBuf.subarray(offsets[i], offsets[i + 1] || rawBuf.length)
    try {
      out += zlib.zstdDecompressSync(slice).toString('utf8')
    } catch {
      // ignore partial frame currently being flushed
    }
  }
  return out
}

/**
 * Inspect whether a DSH session directory on disk is currently being written to
 * by an active Desktop GUI turn (as opposed to sitting idle in an open window).
 * Supports both real DSH v4 (`session.v4.jsonl.zstd`) and plain (`session.jsonl`) formats.
 */
export function isDshSessionActivelyWriting(
  sessDir,
  { now = Date.now(), activeWindowMs = 6000, midTurnWindowMs = 45000 } = {},
) {
  try {
    const zstdPath = join(sessDir, 'session.v4.jsonl.zstd')
    const jsonlPath = join(sessDir, 'session.jsonl')
    const hasZstd = existsSync(zstdPath)
    const hasJsonl = existsSync(jsonlPath)
    if (!hasZstd && !hasJsonl) return false

    const targetPath = hasZstd ? zstdPath : jsonlPath
    const st = statSync(targetPath)
    const ageMs = now - st.mtimeMs
    if (ageMs < 0 || ageMs <= activeWindowMs) {
      // Conservative mtime gate: any modification within activeWindowMs is treated as active writing
      return true
    }
    if (ageMs > midTurnWindowMs) {
      return false
    }

    // Within the mid-turn window (45s), inspect the tail events of the session log
    // before considering the session idle; beyond midTurnWindowMs, treat stale locks as reclaimable.
    const rawText = hasZstd ? decompressZstdTailText(readFileSync(zstdPath), 8) : readFileSync(jsonlPath, 'utf8')
    if (!rawText) {
      // If file is compressed/unreadable mid-flush, treat as active if session.lock exists or recently modified
      const hasLock = existsSync(join(sessDir, 'session.lock'))
      return hasLock || ageMs <= activeWindowMs * 2
    }

    const lines = rawText.trim().split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i -= 1) {
      try {
        const entry = JSON.parse(lines[i])
        const evType = String(entry?.type || '')

        // DSH v4 event schema: user/message, tool/call, tool/result, assistant/message
        if (evType === 'user/message') {
          const kind = entry?.data?.source?.kind
          if (!kind || kind === 'user') return true
          continue
        }
        if (evType === 'tool/call' || evType === 'tool/result') {
          return true
        }
        if (evType === 'assistant/message') {
          const blocks = Array.isArray(entry?.data?.message?.content) ? entry.data.message.content : []
          const hasToolCall = blocks.some(
            p => p?.type === 'tool-call' || p?.type === 'tool_use' || p?.type === 'tool_call',
          )
          const hasFinalText = blocks.some(p => p?.type === 'text' && String(p.text || '').trim().length > 0)
          return hasToolCall && !hasFinalText
        }

        // Legacy/generic JSONL message schema
        const msg = entry?.data?.message || entry?.message
        if (!msg) continue
        if (msg.role === 'user' || msg.role === 'tool') return true
        if (msg.role === 'assistant') {
          const parts = Array.isArray(msg.content) ? msg.content : []
          const hasToolCall = parts.some(
            p => p?.type === 'tool-call' || p?.type === 'tool_use' || p?.type === 'tool_call',
          )
          const hasFinalText = parts.some(p => p?.type === 'text' && String(p.text || '').trim().length > 0)
          return hasToolCall && !hasFinalText
        }
      } catch { }
    }
  } catch { }
  return false
}

/**
 * Safe profile patch IDs that can be inherited from `~/.dsh/profiles/desktop/cordis.patch.yml`
 * into `acp` / `headless` profiles without pulling Desktop-only UI/preset/deprecated rows
 * that would fail DSH v0.3.0+ Cordis 4.0 strict loader validation.
 */
export const DSH_SAFE_PROFILE_PATCH_IDS = new Set([
  'llm-pi-ai',
  'llm-deepseek',
  'llm-deepseek-account',
  'agent-default-model',
  'deepseek-account',
  'credentials',
  'authorization',
  'llm-retry',
  'web',
  'web-search-deepseek',
  'web-deepseek-api',
  'web-fetch-http',
  'tool-web',
  'shell-env',
  'bash-sandbox',
  'pwsh-sandbox',
  'mcp-resources',
  'agent-instructions',
  'agent-loop',
  'subagent',
  'ptc-runtime',
  'timeout-policy',
  'compaction-basic',
  'tool-result-pruner',
  'skill-filesystem',
  'session-log-deepseek',
  'approval',
  'permission',
  'session-persistence-jsonl',
  'session-query-sqlite',
  'attachment-local',
  'storage-json',
])

// Strictly minimal profile patch IDs inherited by confined shared members (ONLY LLM/provider/auth/loop/persistence;
// excludes approval/permission/sandbox overrides, shell-env, mcp-resources, admin instructions, and admin skills).
export const MEMBER_SAFE_DSH_PATCH_IDS = new Set([
  'llm-pi-ai',
  'llm-deepseek',
  'llm-deepseek-account',
  'agent-default-model',
  'deepseek-account',
  'credentials',
  'authorization',
  'llm-retry',
  'web',
  'web-search-deepseek',
  'web-deepseek-api',
  'web-fetch-http',
  'tool-web',
  'agent-loop',
  'subagent',
  'ptc-runtime',
  'timeout-policy',
  'compaction-basic',
  'tool-result-pruner',
  'session-log-deepseek',
  'session-persistence-jsonl',
  'session-query-sqlite',
  'attachment-local',
  'storage-json',
])

function isExecutableBinaryFile(filePath) {
  try {
    const st = statSync(filePath)
    if (!st.isFile()) return false
    if (process.platform !== 'win32') {
      accessSync(filePath, fsConstants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

function quoteWindowsSegment(seg = '') {
  if (!seg) return ''
  // Escape backslashes preceding `"` and double `"` (MSVC CommandLineToArgvW + cmd.exe safe),
  // and double trailing backslashes so the closing quote is never escaped.
  const escaped = seg
    .replace(/(\\*)"/g, '$1$1""')
    .replace(/(\\+)$/, '$1$1')
  return `"${escaped}"`
}

export function quoteWindowsCmdArg(arg = '') {
  const s = String(arg ?? '').replace(/[\r\n]+/g, ' ')
  if (!s) return '""'
  // Neutralize `%` outside double quotes using `^%` so `cmd.exe /d /s /c` NEVER expands `%ENVVAR%`
  // and never corrupts literal `50%` into `50%%`.
  if (s.includes('%')) {
    return s
      .split('%')
      .map(part => quoteWindowsSegment(part))
      .join('^%')
  }
  if (/[ \t"&|<>^()!]/.test(s)) {
    return quoteWindowsSegment(s)
  }
  return s
}

/**
 * Terminate a spawned child process cleanly across platforms.
 * On Windows, `.cmd`/`.bat` invocations run under `cmd.exe`, so `proc.kill()` only kills
 * the wrapper shell and leaves the nested `node.exe` holding `session.lock` and burning API tokens.
 * Use `taskkill /F /T /PID` on win32 to terminate the full process tree cleanly.
 */
export function killProcessTree(proc, { platform = process.platform, spawnSyncImpl = spawnSync } = {}) {
  if (!proc) return false
  const pid = Number(proc.pid)
  if (platform === 'win32' && Number.isInteger(pid) && pid > 0) {
    try {
      const res = spawnSyncImpl('taskkill', ['/F', '/T', '/PID', String(pid)], {
        stdio: 'ignore',
        timeout: 4000,
        windowsHide: true,
      })
      if (!res?.error && res?.status === 0) {
        return true
      }
    } catch { }
  }
  try {
    proc.kill('SIGTERM')
    return true
  } catch {
    return false
  }
}

/**
 * Build a cross-platform `child_process.spawn` specification.
 * On Windows (Node >= 20.12.2 / CVE-2024-27980), spawning `.cmd`/`.bat` wrappers directly
 * without a shell throws `EINVAL`. Route `.cmd`/`.bat` safely through `cmd.exe /d /s /c`
 * with explicit quoting while keeping non-batch executables direct (`shell: false`).
 */
export function buildPlatformSpawnSpec(
  binPath,
  args = [],
  { platform = process.platform, comspec = process.env.ComSpec } = {},
) {
  const cleanBin = String(binPath || '')
  const cleanArgs = Array.isArray(args) ? args.map(a => String(a ?? '')) : []
  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(cleanBin)) {
    const cmdExe = comspec || 'cmd.exe'
    const cmdLine = [quoteWindowsCmdArg(cleanBin), ...cleanArgs.map(quoteWindowsCmdArg)].join(' ')
    return {
      command: cmdExe,
      args: ['/d', '/s', '/c', `"${cmdLine}"`],
      spawnOptions: { windowsVerbatimArguments: true, windowsHide: true },
      isWindowsBatch: true,
    }
  }
  return {
    command: cleanBin,
    args: cleanArgs,
    spawnOptions: platform === 'win32' ? { windowsHide: true } : {},
    isWindowsBatch: false,
  }
}

export function findDshBinary() {
  const home = homedir()
  const isWin = process.platform === 'win32'
  const candidates = [
    process.env.DSH_BIN,
    '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'),
    ...(isWin
      ? [
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.exe'),
        process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
        process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.exe'),
      ]
      : [
        '/opt/homebrew/bin/dsh',
        '/usr/local/bin/dsh',
        join(home, '.local', 'bin', 'dsh'),
      ]),
  ].filter(Boolean)

  for (const c of candidates) {
    if (isExecutableBinaryFile(c)) return c
  }

  // Fallback: search system PATH (supports npm global `dsh`, Linux AppImage/CLI, nvm/volta, Windows PATH)
  // Skip `/usr/bin/dsh` and `/bin/dsh` which on Linux/Unix typically belong to Dancer's Shell.
  const pathDirs = String(process.env.PATH || '').split(delimiter).filter(Boolean)
  const binNames = isWin ? ['dsh.cmd', 'dsh.exe', 'dsh'] : ['dsh']
  for (const dir of pathDirs) {
    for (const binName of binNames) {
      const candidate = join(dir, binName)
      if (!isWin && (candidate === '/usr/bin/dsh' || candidate === '/bin/dsh')) continue
      if (isExecutableBinaryFile(candidate)) return candidate
    }
  }
  return ''
}

const dshModelsCache = new Map()

export function discoverDshModels(dshHome) {
  const resolvedHome = resolve(dshHome || join(homedir(), '.dsh'))
  const now = Date.now()
  const cached = dshModelsCache.get(resolvedHome)
  if (cached && now - cached.at < 30_000) {
    return cached.catalog
  }
  const models = []
  const seen = new Set()
  let defaultProvider = ''
  let defaultModel = ''
  let defaultEffort = ''

  const addModel = (value, label) => {
    const v = String(value || '').trim()
    if (!v || seen.has(v)) return
    seen.add(v)
    models.push({ value: v, label: String(label || v).trim() })
  }

  for (const profileName of ['desktop', 'web']) {
    const pFile = join(resolvedHome, 'profiles', profileName, 'cordis.patch.yml')
    try {
      if (!existsSync(pFile)) continue
      const raw = readFileSync(pFile, 'utf8')
      const blocks = raw.split(/\n(?=- id:\s*)/)
      for (const block of blocks) {
        const idMatch = block.match(/^- id:\s*(\S+)/m)
        const blockId = idMatch ? idMatch[1].replace(/['"]/g, '') : ''
        if (blockId === 'agent-default-model' && !defaultModel) {
          const provM = block.match(/^\s*provider:\s*(\S+)/m)
          const modM = block.match(/^\s*model:\s*(\S+)/m)
          const effM = block.match(/^\s*reasoningEffort:\s*(\S+)/m)
          if (provM) defaultProvider = provM[1].replace(/['"]/g, '')
          if (modM) defaultModel = modM[1].replace(/['"]/g, '')
          if (effM) defaultEffort = effM[1].replace(/['"]/g, '')
        }
        if (blockId === 'llm-pi-ai') {
          let currentProvider = 'openai'
          let inProviders = false
          let providersIndent = -1
          let providerEntryIndent = -1
          let inModels = false
          let lastAddedModel = null
          for (const line of block.split('\n')) {
            if (!line.trim() || /^\s*#/.test(line)) continue
            const indent = (line.match(/^(\s*)/)?.[1] || '').length
            if (indent === 0 && /^-\s*id:\s*/.test(line)) continue
            if (/^\s*providers:\s*$/.test(line)) {
              inProviders = true
              providersIndent = indent
              providerEntryIndent = -1
              inModels = false
              lastAddedModel = null
              continue
            }
            if (inProviders && indent <= providersIndent) {
              inProviders = false
              inModels = false
              lastAddedModel = null
            }
            if (!inProviders) continue
            const keyMatch = line.match(/^\s*([a-zA-Z0-9_-]+):\s*$/)
            if (keyMatch) {
              const keyName = keyMatch[1]
              if (keyName === 'models') {
                inModels = true
                lastAddedModel = null
                continue
              }
              if (providerEntryIndent === -1 || indent === providerEntryIndent) {
                providerEntryIndent = indent
                currentProvider = keyName
                inModels = false
                lastAddedModel = null
                continue
              }
            }
            if (inModels) {
              const idLine = line.match(/^\s{4,}-\s*id:\s*(\S+)/)
              if (idLine) {
                const mid = idLine[1].replace(/^['"]|['"]$/g, '')
                if (mid && mid !== 'llm-pi-ai') {
                  const prevLen = models.length
                  addModel(`${currentProvider}::${mid}`, mid)
                  lastAddedModel = models.length > prevLen ? models[models.length - 1] : null
                }
                continue
              }
              const nameLine = line.match(/^\s{6,}name:\s*(.+)$/)
              if (nameLine && lastAddedModel) {
                const mname = nameLine[1].trim().replace(/^['"]|['"]$/g, '')
                if (mname && mname !== lastAddedModel.label && !mname.startsWith('@deepseek-ai/')) {
                  lastAddedModel.label = `${mname} (${lastAddedModel.label})`
                }
              }
            }
          }
        }
      }
    } catch { }
  }

  addModel('deepseek-account::deepseek-flash::high', 'DeepSeek Flash (High 深度思考)')
  addModel('deepseek-account::deepseek-flash::medium', 'DeepSeek Flash (Medium 均衡)')
  addModel('deepseek-account::deepseek-flash::low', 'DeepSeek Flash (Low 极速)')
  addModel('deepseek-account::deepseek-reasoner', 'DeepSeek R1 (Reasoner)')
  addModel('deepseek-account::deepseek-chat', 'DeepSeek V3 (Chat)')

  let defaultValue = ''
  let defaultLabel = 'DeepSeek 默认模型'
  if (defaultModel) {
    defaultValue = defaultProvider
      ? `${defaultProvider}::${defaultModel}${defaultEffort ? `::${defaultEffort}` : ''}`
      : defaultModel
    const matched = models.find(
      m => m.value === defaultValue || m.value === `${defaultProvider}::${defaultModel}` || m.value.endsWith(`::${defaultModel}`),
    )
    defaultLabel = matched ? matched.label : `${defaultModel}${defaultEffort ? ` (${defaultEffort})` : ''}`
  }
  const catalog = {
    defaultModel: defaultValue,
    defaultLabel,
    models,
  }
  dshModelsCache.set(resolvedHome, { at: now, catalog })
  return catalog
}

/**
 * Build a self-contained Cordis `!!js` hook expression that bridges DSH's `user-questions/request`
 * waterfall (`ask_user_question` & `exit_plan_mode`) over `~/.dsh/pending-interactions.json` +
 * stderr signaling (`[dsh-acp-question]...`) so phone-launched ACP and Headless DSH sessions
 * natively surface interactive question popups on mobile Web UI.
 *
 * Returns `false` so `- id: user-questions` remains enabled while registering the listener once.
 */
export function buildDshUserQuestionBridgeJs(engineTag = 'dsh-acp') {
  const safeEngine = JSON.stringify(String(engineTag || 'dsh-acp'))
  return `(globalThis.__dshRemoteQuestionBridgeInstalled ? false : (globalThis.__dshRemoteQuestionBridgeInstalled = true, (() => {
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const os = process.getBuiltinModule("node:os");
  const engineTag = ${safeEngine};
  const resolveHome = () => path.resolve(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"));
  const readItems = (file) => {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(raw?.items) ? raw.items : [];
    } catch { return []; }
  };
  const writeItems = (file, items) => {
    const body = JSON.stringify({ updatedAt: Date.now(), items }, null, 2);
    const tmp = file + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 7);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, body, { mode: 0o600 });
      try {
        fs.renameSync(tmp, file);
      } catch (renameErr) {
        if (renameErr && (renameErr.code === "EPERM" || renameErr.code === "EBUSY" || renameErr.code === "EACCES")) {
          fs.writeFileSync(file, body, { mode: 0o600 });
          try { fs.unlinkSync(tmp); } catch {}
        } else {
          try { fs.unlinkSync(tmp); } catch {}
          throw renameErr;
        }
      }
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
  };
  const resolveLocalized = (val) => {
    if (typeof val === "string") return val.trim();
    if (val && typeof val === "object") {
      for (const k of ["zh", "zh-CN", "en"]) {
        if (typeof val[k] === "string" && val[k].trim()) return val[k].trim();
      }
      for (const v of Object.values(val)) {
        if (typeof v === "string" && v.trim()) return v.trim();
      }
    }
    return "";
  };
  const normalizeQs = (raw) => {
    if (!Array.isArray(raw)) return [];
    return raw.map((q, idx) => {
      if (!q || typeof q !== "object") return null;
      const id = String(q.id || ("q-" + (idx + 1))).trim();
      const intent = q.intent && typeof q.intent === "object" ? q.intent : null;
      const isCuaApproval = intent?.kind === "approval" || id === "cua-app-access" || id === "cua-mouse-control" || id === "cua-system-input";
      const isMouseOrSystemCua = id === "cua-mouse-control" || id === "cua-system-input";
      const subjectName = isCuaApproval ? String(intent?.subject?.name || "").trim() : "";
      const localizedQ = isCuaApproval ? resolveLocalized(intent?.display?.question) : "";
      const rawQuestion = String(q.question || q.title || "").trim();
      const question = localizedQ
        ? (subjectName && !localizedQ.includes(subjectName) ? ("【" + subjectName + "】" + localizedQ) : localizedQ)
        : rawQuestion;
      if (!question) return null;
      const header = String(q.header || (isCuaApproval ? (isMouseOrSystemCua ? "系统键鼠授权" : "应用操作授权") : "")).trim();
      const localizedDetail = isCuaApproval ? resolveLocalized(intent?.display?.detail) : "";
      const detail = String(localizedDetail || q.detail || "").trim();
      const multiSelect = Boolean(q.multiSelect ?? q.multi_select);
      const approveVal = isCuaApproval ? String(intent?.approve || "").trim() : "";
      const rejectVal = isCuaApproval ? (String(intent?.reject || "").trim() || "Deny") : "";
      const remApproveVal = isCuaApproval ? String(intent?.always || intent?.remember?.approve || "").trim() : "";
      const remRejectVal = isCuaApproval ? String(intent?.remember?.reject || "").trim() : "";
      const localizedApproveHint = isCuaApproval ? resolveLocalized(intent?.display?.approve) : "";
      const localizedAlwaysHint = isCuaApproval ? resolveLocalized(intent?.display?.always) : "";
      const localizedRejectHint = isCuaApproval ? resolveLocalized(intent?.display?.reject) : "";
      const options = Array.isArray(q.options) ? q.options.map((o) => {
        if (typeof o === "string") { const lbl = o.trim(); return lbl ? { label: lbl, description: "" } : null; }
        if (!o || typeof o !== "object") return null;
        const label = String(o.label || o.title || "").trim();
        if (!label) return null;
        let description = String(o.description || o.desc || "").trim();
        if (isCuaApproval && !description) {
          if (approveVal && label === approveVal) description = localizedApproveHint && localizedApproveHint !== label ? localizedApproveHint : "允许本次/本会话操作";
          else if (remApproveVal && label === remApproveVal) description = localizedAlwaysHint && localizedAlwaysHint !== label ? localizedAlwaysHint : (subjectName ? ("记住选择，以后自动允许 " + subjectName) : "记住选择，以后自动允许此应用");
          else if (rejectVal && label === rejectVal) description = localizedRejectHint && localizedRejectHint !== label ? localizedRejectHint : "拒绝本次操作";
          else if (remRejectVal && label === remRejectVal) description = "记住选择，以后自动拒绝此应用";
        }
        return { label, description };
      }).filter(Boolean) : [];
      if (isCuaApproval) {
        const seenLabels = new Set(options.map((o) => o.label));
        const ensureOpt = (val, desc) => { if (val && !seenLabels.has(val)) { seenLabels.add(val); options.push({ label: val, description: desc }); } };
        ensureOpt(approveVal, localizedApproveHint && localizedApproveHint !== approveVal ? localizedApproveHint : "允许本次/本会话操作");
        ensureOpt(remApproveVal, localizedAlwaysHint && localizedAlwaysHint !== remApproveVal ? localizedAlwaysHint : (subjectName ? ("记住选择，以后自动允许 " + subjectName) : "记住选择，以后自动允许此应用"));
        ensureOpt(rejectVal, localizedRejectHint && localizedRejectHint !== rejectVal ? localizedRejectHint : "拒绝本次操作");
        ensureOpt(remRejectVal, "记住选择，以后自动拒绝此应用");
      }
      return {
        id, header, question, ...(detail ? { detail } : {}), multiSelect, options,
        ...(isCuaApproval ? {
          intentKind: "approval",
          allowCustom: false,
          ...(subjectName ? { subjectName } : {}),
          ...(approveVal ? { approveValue: approveVal } : {}),
          ...(rejectVal ? { rejectValue: rejectVal } : {}),
          ...(remApproveVal ? { rememberApproveValue: remApproveVal } : {}),
          ...(remRejectVal ? { rememberRejectValue: remRejectVal } : {}),
        } : {}),
      };
    }).filter(Boolean);
  };
  const normalizeAnswers = (questions, rawAnswers, optionIndex) => {
    const byId = new Map();
    if (Array.isArray(rawAnswers)) {
      for (const item of rawAnswers) {
        if (!item || typeof item !== "object") continue;
        const id = String(item.id || "").trim();
        if (!id) continue;
        const selected = Array.isArray(item.selected)
          ? item.selected.map((s) => String(s || "").trim()).filter(Boolean)
          : (typeof item.selected === "string" && item.selected.trim() ? [item.selected.trim()] : []);
        const custom = String(item.custom || item.customText || "").trim();
        byId.set(id, { id, selected, ...(custom ? { custom } : {}) });
      }
    } else if (rawAnswers && typeof rawAnswers === "object") {
      for (const [rawId, val] of Object.entries(rawAnswers)) {
        const id = String(rawId || "").trim();
        if (!id) continue;
        if (Array.isArray(val)) {
          const selected = val.map((s) => String(s || "").trim()).filter(Boolean);
          if (selected.length > 0) byId.set(id, { id, selected });
        } else if (typeof val === "string" && val.trim()) {
          byId.set(id, { id, selected: [val.trim()] });
        } else if (val && typeof val === "object") {
          const selected = Array.isArray(val.selected)
            ? val.selected.map((s) => String(s || "").trim()).filter(Boolean)
            : (typeof val.selected === "string" && val.selected.trim() ? [val.selected.trim()] : []);
          const custom = String(val.custom || val.customText || "").trim();
          if (selected.length > 0 || custom) byId.set(id, { id, selected, ...(custom ? { custom } : {}) });
        }
      }
    }
    return questions.map((q, idx) => {
      const qId = String(q.id || ("q-" + (idx + 1))).trim();
      const provided = byId.get(qId) || (questions.length === 1 ? [...byId.values()][0] : null);
      if (provided && (provided.selected.length > 0 || provided.custom)) {
        return { id: qId, selected: provided.selected, ...(provided.custom ? { custom: provided.custom } : {}) };
      }
      const opts = Array.isArray(q.options) ? q.options : [];
      const pick = opts[Math.max(0, (Number(optionIndex) || 1) - 1)] || opts[0];
      return { id: qId, selected: pick?.label ? [String(pick.label)] : [] };
    });
  };
  const makeQuestionError = (code, msg) => {
    const err = new Error(msg);
    err.name = "UserQuestionError";
    err.code = code;
    return err;
  };
  ctx.on("user-questions/request", (request, next) => {
    const questions = normalizeQs(request?.questions);
    if (questions.length === 0) return typeof next === "function" ? next() : undefined;
    const dshHome = resolveHome();
    const pendingFile = path.join(dshHome, "pending-interactions.json");
    const respFile = path.join(dshHome, "pending-interaction-responses.json");
    const ackFile = path.join(dshHome, "pending-interaction-acks.json");
    const agentId = String(request?.agent?.id || request?.agentId || "").trim();
    const callId = String(request?.wait?.callId || request?.questions?.[0]?.intent?.callId || request?.callId || ("q-" + Date.now())).trim();
    const cwd = String(request?.agent?.session?.header?.cwd || request?.agent?.cwd || process.cwd()).trim();
    const firstQ = questions[0];
    const isPlanReview = firstQ?.id === "plan-review" || request?.questions?.[0]?.intent?.kind === "plan-review";
    const isCuaApproval = firstQ?.intentKind === "approval" || firstQ?.id === "cua-app-access" || firstQ?.id === "cua-mouse-control" || firstQ?.id === "cua-system-input";
    const isMouseOrSystemCua = firstQ?.id === "cua-mouse-control" || firstQ?.id === "cua-system-input";
    const toolName = isPlanReview ? "exit_plan_mode" : isCuaApproval ? (isMouseOrSystemCua ? "cua_mouse_control" : "cua_app_access") : "ask_user_question";
    const cleanSid = agentId.replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase() || "SESS";
    const cleanCid = callId.replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase() || String(Date.now()).slice(-6);
    const codePrefix = engineTag === "dsh-headless" ? "DSHHL-Q-" : "DSHACP-Q-";
    const code = codePrefix + cleanSid + "-" + cleanCid;
    const promptTitle = isPlanReview
      ? "📋 计划审批：是否批准该方案并退出计划模式？"
      : isCuaApproval
        ? ("🖥 电脑操作授权：" + (firstQ?.question || "请确认操作权限"))
        : (firstQ?.question || "请做出选择以继续");
    const reason = questions.map((q) => (q.header ? "[" + q.header + "] " : "") + q.question + (q.options?.length ? " (" + q.options.map((o) => o.label).join(" / ") + ")" : "")).join("；").slice(0, 400);
    const now = Date.now();
    const ttlMs = 24 * 60 * 60 * 1000;
    const proj = path.basename(cwd) || "dsh";
    const entry = {
      pid: process.pid,
      code,
      kind: "question",
      harness: "dsh",
      engine: engineTag,
      bridgeLive: true,
      agentId,
      callId,
      toolName,
      title: proj,
      project: proj,
      cwd,
      promptTitle,
      reason,
      questions,
      createdAt: now,
      expiresAt: now + ttlMs,
    };
    const removePending = () => {
      const cur = readItems(pendingFile).filter((it) => it && it.code !== code && !(callId && it.callId === callId && it.agentId === agentId));
      writeItems(pendingFile, cur);
    };
    const existing = readItems(pendingFile).filter((it) => it && (!it.expiresAt || it.expiresAt > now) && it.code !== code && !(callId && it.callId === callId && it.agentId === agentId));
    existing.push(entry);
    writeItems(pendingFile, existing);
    const signalPrefix = engineTag === "dsh-headless" ? "[dsh-headless-question]" : "[dsh-acp-question]";
    const settledPrefix = engineTag === "dsh-headless" ? "[dsh-headless-question-settled]" : "[dsh-acp-question-settled]";
    try { process.stderr.write(signalPrefix + JSON.stringify(entry) + "\\n"); } catch {}

    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false;
      let pollTimer = null;
      let ttlTimer = null;
      let abortHandler = null;
      const cleanup = () => {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
        if (abortHandler && request?.signal) { try { request.signal.removeEventListener("abort", abortHandler); } catch {} }
        removePending();
        try { process.stderr.write(settledPrefix + JSON.stringify({ code, agentId, callId }) + "\\n"); } catch {}
      };
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolvePromise(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectPromise(err);
      };
      if (request?.signal) {
        abortHandler = () => finishReject(makeQuestionError("ASK_ABORTED", "ask_user_question was aborted before the user answered"));
        if (request.signal.aborted) { abortHandler(); return; }
        request.signal.addEventListener("abort", abortHandler, { once: true });
      }
      ttlTimer = setTimeout(() => {
        finishReject(makeQuestionError("ASK_TIMED_OUT", "ask_user_question timed out before the user answered"));
      }, ttlMs);
      ttlTimer.unref?.();
      pollTimer = setInterval(() => {
        if (settled) return;
        const tsNow = Date.now();
        const resps = readItems(respFile).filter((it) => it && tsNow - (it.at || 0) <= 120000);
        let matched = null;
        const remaining = [];
        for (const it of resps) {
          if (it.targetEngine && String(it.targetEngine).trim() !== engineTag) {
            remaining.push(it);
            continue;
          }
          const cMatch = String(it.code || "").trim().toUpperCase() === code;
          const callMatch = Boolean(callId && it.callId && it.callId === callId) && (!agentId || !it.agentId || it.agentId === agentId);
          if (!matched && (cMatch || callMatch)) matched = it;
          else remaining.push(it);
        }
        if (!matched) return;
        writeItems(respFile, remaining);
        const isRejected = matched.allow === false || matched.decision === "rejected";
        const acks = readItems(ackFile).filter((it) => it && tsNow - (it.at || 0) <= 60000 && String(it.code || "").toUpperCase() !== code);
        acks.push({
          code: String(matched.code || code).toUpperCase(),
          bridgeCode: code,
          callId,
          agentId,
          decision: isRejected ? "rejected" : "answered",
          appliedBy: engineTag,
          at: tsNow,
        });
        writeItems(ackFile, acks.slice(-40));
        if (isRejected) {
          if (isPlanReview) {
            finishReject(makeQuestionError("ASK_CANCELLED", "the user cancelled ask_user_question"));
          } else if (isCuaApproval) {
            finishResolve({ answers: [{ id: firstQ.id, selected: [firstQ?.rejectValue || "Deny"] }] });
          } else {
            finishResolve({ answers: questions.map((q) => ({ id: q.id, selected: [] })) });
          }
        } else {
          finishResolve({ answers: normalizeAnswers(questions, matched.answers, matched.optionIndex) });
        }
      }, 120);
      pollTimer.unref?.();
    });
  }, { prepend: true });
})(), false))`
}

/**
 * Build a self-contained Cordis `!!js` hook expression that bridges DSH's `approval/request`
 * waterfall over `~/.dsh/pending-interactions.json` + stderr signaling so:
 * - `dsh --profile headless` fallback turns NEVER fail closed with `'unavailable'` on tool approvals, and
 * - `dsh --profile acp` turns ALSO surface approvals that omit `callId` (which native `dsh-acp` skips).
 *
 * Returns `false` so `- id: approval` remains enabled with its existing `config.policy` intact.
 */
export function buildDshApprovalBridgeJs(engineTag = 'dsh-headless', { onlyWhenCallIdMissing = false } = {}) {
  const safeEngine = JSON.stringify(String(engineTag || 'dsh-headless'))
  const skipWhenHasCallId = onlyWhenCallIdMissing ? 'true' : 'false'
  const prependFlag = onlyWhenCallIdMissing ? 'false' : 'true'
  return `(globalThis.__dshRemoteApprovalBridgeInstalled ? false : (globalThis.__dshRemoteApprovalBridgeInstalled = true, (() => {
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const os = process.getBuiltinModule("node:os");
  const engineTag = ${safeEngine};
  const onlyWhenCallIdMissing = ${skipWhenHasCallId};
  const resolveHome = () => path.resolve(process.env.DSH_HOME || path.join(os.homedir(), ".dsh"));
  const readItems = (file) => {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(raw?.items) ? raw.items : [];
    } catch { return []; }
  };
  const writeItems = (file, items) => {
    const body = JSON.stringify({ updatedAt: Date.now(), items }, null, 2);
    const tmp = file + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 7);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, body, { mode: 0o600 });
      try {
        fs.renameSync(tmp, file);
      } catch (renameErr) {
        if (renameErr && (renameErr.code === "EPERM" || renameErr.code === "EBUSY" || renameErr.code === "EACCES")) {
          fs.writeFileSync(file, body, { mode: 0o600 });
          try { fs.unlinkSync(tmp); } catch {}
        } else {
          try { fs.unlinkSync(tmp); } catch {}
          throw renameErr;
        }
      }
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
  };
  const extractReason = (req) => {
    const val = req?.displayReason || req?.reason;
    if (typeof val === "string") return val.trim();
    if (val && typeof val === "object") {
      for (const k of ["zh", "zh-CN", "en", "reason", "message", "text"]) {
        if (typeof val[k] === "string" && val[k].trim()) return val[k].trim();
      }
      try { return JSON.stringify(val); } catch {}
    }
    return "请求执行越权工具操作";
  };
  ctx.on("approval/request", (request, next) => {
    if (onlyWhenCallIdMissing && request?.callId !== undefined && request?.callId !== null && String(request.callId).trim() !== "") {
      return typeof next === "function" ? next() : "unavailable";
    }
    const dshHome = resolveHome();
    const pendingFile = path.join(dshHome, "pending-interactions.json");
    const respFile = path.join(dshHome, "pending-interaction-responses.json");
    const ackFile = path.join(dshHome, "pending-interaction-acks.json");
    const agentId = String(request?.agent?.id || request?.agent?.session?.id || request?.agentId || "").trim();
    const callId = String(request?.callId || ("appr-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6))).trim();
    const toolName = String(request?.toolName || "tool").trim();
    const cwd = String(request?.agent?.session?.header?.cwd || request?.agent?.cwd || process.cwd()).trim();
    const cleanSid = agentId.replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase() || "SESS";
    const cleanCid = callId.replace(/[^A-Za-z0-9]/g, "").slice(-6).toUpperCase() || String(Date.now()).slice(-6);
    const codePrefix = engineTag === "dsh-headless" ? "DSHHL-A-" : "DSHACP-A-";
    const code = codePrefix + cleanSid + "-" + cleanCid;
    const reason = extractReason(request).slice(0, 400);
    const reqArgs = request?.args || request?.input || request?.params || {};
    const commandLine = typeof reqArgs?.command === "string"
      ? reqArgs.command
      : (typeof reqArgs?.cmd === "string" ? reqArgs.cmd : (typeof request?.command === "string" ? request.command : ""));
    const targetPath = typeof reqArgs?.path === "string"
      ? reqArgs.path
      : (typeof reqArgs?.file_path === "string"
        ? reqArgs.file_path
        : (typeof reqArgs?.filePath === "string" ? reqArgs.filePath : (typeof request?.targetPath === "string" ? request.targetPath : "")));
    const now = Date.now();
    const ttlMs = 24 * 60 * 60 * 1000;
    const proj = path.basename(cwd) || "dsh";
    const entry = {
      pid: process.pid,
      code,
      kind: "approval",
      harness: "dsh",
      engine: engineTag,
      ipcOnly: true,
      bridgeLive: true,
      agentId,
      callId,
      toolName,
      ...(commandLine ? { commandLine: String(commandLine).slice(0, 600) } : {}),
      ...(targetPath ? { targetPath: String(targetPath).slice(0, 600) } : {}),
      title: proj,
      project: proj,
      cwd,
      promptTitle: "等待你确认工具调用：" + toolName,
      reason,
      createdAt: now,
      expiresAt: now + ttlMs,
    };
    const removePending = () => {
      const cur = readItems(pendingFile).filter((it) => it && it.code !== code && !(callId && it.callId === callId && it.agentId === agentId));
      writeItems(pendingFile, cur);
    };
    const existing = readItems(pendingFile).filter((it) => it && (!it.expiresAt || it.expiresAt > now) && it.code !== code && !(callId && it.callId === callId && it.agentId === agentId));
    existing.push(entry);
    writeItems(pendingFile, existing);
    const signalPrefix = engineTag === "dsh-headless" ? "[dsh-headless-approval]" : "[dsh-acp-approval]";
    const settledPrefix = engineTag === "dsh-headless" ? "[dsh-headless-approval-settled]" : "[dsh-acp-approval-settled]";
    try { process.stderr.write(signalPrefix + JSON.stringify(entry) + "\\n"); } catch {}

    return new Promise((resolvePromise) => {
      let settled = false;
      let pollTimer = null;
      let abortHandler = null;
      let ttlTimer = null;
      const cleanup = () => {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (ttlTimer) { clearTimeout(ttlTimer); ttlTimer = null; }
        if (abortHandler && request?.signal) { try { request.signal.removeEventListener("abort", abortHandler); } catch {} }
        removePending();
        try { process.stderr.write(settledPrefix + JSON.stringify({ code, agentId, callId }) + "\\n"); } catch {}
      };
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolvePromise(outcome);
      };
      if (request?.signal) {
        abortHandler = () => finish("cancelled");
        if (request.signal.aborted) { abortHandler(); return; }
        request.signal.addEventListener("abort", abortHandler, { once: true });
      }
      ttlTimer = setTimeout(() => finish("rejected"), ttlMs);
      ttlTimer.unref?.();
      pollTimer = setInterval(() => {
        if (settled) return;
        const tsNow = Date.now();
        const resps = readItems(respFile).filter((it) => it && tsNow - (it.at || 0) <= 120000);
        let matched = null;
        const remaining = [];
        for (const it of resps) {
          if (it.targetEngine && String(it.targetEngine).trim() !== engineTag) {
            remaining.push(it);
            continue;
          }
          const cMatch = String(it.code || "").trim().toUpperCase() === code;
          const callMatch = Boolean(callId && it.callId && it.callId === callId) && (!agentId || !it.agentId || it.agentId === agentId);
          const agentToolMatch = !it.callId && Boolean(agentId && it.agentId === agentId && (!it.toolName || it.toolName === toolName));
          if (!matched && (cMatch || callMatch || agentToolMatch)) matched = it;
          else remaining.push(it);
        }
        if (!matched) return;
        writeItems(respFile, remaining);
        const decision = (matched.allow === false || matched.decision === "rejected") ? "rejected" : "allowed-once";
        const acks = readItems(ackFile).filter((it) => it && tsNow - (it.at || 0) <= 60000 && String(it.code || "").toUpperCase() !== code);
        acks.push({
          code: String(matched.code || code).toUpperCase(),
          bridgeCode: code,
          callId,
          agentId,
          decision,
          appliedBy: engineTag,
          at: tsNow,
        });
        writeItems(ackFile, acks.slice(-40));
        finish(decision);
      }, 120);
      pollTimer.unref?.();
    });
  }, { prepend: ${prependFlag} });
})(), false))`
}

export function buildDshHeadlessPatchFile(dshHome) {
  const resolvedHome = resolve(dshHome || join(homedir(), '.dsh'))
  mkdirSync(resolvedHome, { recursive: true })
  const patchPath = join(resolvedHome, 'headless-remote-patch.yml')

  const extraBlocks = []
  for (const profileName of ['desktop', 'web']) {
    const pFile = join(resolvedHome, 'profiles', profileName, 'cordis.patch.yml')
    try {
      if (!existsSync(pFile)) continue
      const raw = readFileSync(pFile, 'utf8')
      const blocks = raw.split(/\n(?=- (?:id|insert|delete|remove|update):\s*)/)
      for (const block of blocks) {
        const m = block.match(/^- id:\s*(\S+)/m)
        if (!m) continue
        const id = m[1].replace(/['"]/g, '')
        if (!DSH_SAFE_PROFILE_PATCH_IDS.has(id)) continue
        extraBlocks.push(block.trim())
      }
      if (extraBlocks.length > 0) break
    } catch { }
  }

  const runnerJs = `(globalThis.__dshRemoteStarted ? true : (globalThis.__dshRemoteStarted = true, ctx.inject(["agents", "agentDefaultModel", "sessions"], async (c) => {
  const exitFn = c.get("appExit") || ((code) => process.exit(code));
  try {
    await c.get("loader")?.await?.();
    const baseSel = c.agentDefaultModel.currentSelection() || {};
    const rawModelOverride = String(process.env.DSH_REMOTE_MODEL || "").trim();
    let sel = { ...baseSel };
    if (rawModelOverride) {
      const parts = rawModelOverride.split("::");
      if (parts.length >= 2) {
        sel.provider = parts[0] || baseSel.provider;
        sel.model = parts[1] || baseSel.model;
        if (parts[2]) sel.reasoningEffort = parts[2];
        else delete sel.reasoningEffort;
      } else {
        sel.model = rawModelOverride;
      }
    }
    const agentOptions = { provider: sel.provider, model: sel.model };
    const setup = (agentCtx) => {
      agentCtx.on("system-prompt/assemble", async (_a, _ctx, next) => {
        const assembled = await next();
        return {
          ...assembled,
          variables: { ...(assembled?.variables || {}), provider: sel.provider, model: sel.model }
        };
      });
      agentCtx.on("agent/request", async (_p, next) => {
        const resolved = await next();
        const { reasoningEffort: _e, ...rest } = resolved || {};
        return {
          ...rest,
          provider: sel.provider,
          model: sel.model,
          ...(sel.reasoningEffort ? { reasoningEffort: sel.reasoningEffort } : {})
        };
      });
    };
    const sid = String(process.env.DSH_REMOTE_SESSION_ID || "").trim();
    const isNew = process.env.DSH_REMOTE_IS_NEW === "1";
    const task = String(process.env.DSH_REMOTE_TASK || "").trim();
    const title = String(process.env.DSH_REMOTE_TITLE || "").trim();
    const cwd = String(process.env.DSH_REMOTE_CWD || process.cwd()).trim();
    let agent;
    if (!isNew && sid) {
      let resumed;
      try {
        resumed = await c.agents.resume({
          resumeSessionId: sid,
          agentOptions,
          setup
        });
      } catch (resumeErr) {
        if (
          process.env.DSH_ALLOW_IDLE_LOCK_TAKEOVER !== "0" &&
          (resumeErr?.name === "SessionAlreadyOwnedError" ||
            String(resumeErr?.message || "").includes("active write handle"))
        ) {
          const fs = await import("node:fs");
          const path = await import("node:path");
          const os = await import("node:os");
          const dshRoot = process.env.DSH_HOME || path.join(os.homedir() || process.env.HOME || "", ".dsh");
          const sessRoot = path.join(dshRoot, "sessions");
          if (fs.existsSync(sessRoot)) {
            for (const proj of fs.readdirSync(sessRoot)) {
              const lockCandidate = path.join(sessRoot, proj, sid, "session.lock");
              if (fs.existsSync(lockCandidate)) {
                try {
                  fs.unlinkSync(lockCandidate);
                } catch {}
              }
            }
          }
          resumed = await c.agents.resume({
            resumeSessionId: sid,
            agentOptions,
            setup
          });
        } else {
          throw resumeErr;
        }
      }
      agent = resumed.agent || resumed;
    } else {
      const created = await c.agents.create({
        sessionId: sid || ("session-" + "${randomUUID()}"),
        meta: { cwd },
        agentOptions,
        setup
      });
      agent = created.agent || created;
      if (title) {
        try {
          c.get("sessionTitle")?.rename?.(agent.session, title);
        } catch {}
      }
    }
    await agent.whenIdle();
    const qReplyRaw = String(process.env.DSH_REMOTE_QUESTION_REPLY_JSON || "").trim();
    if (qReplyRaw || task) {
      let msg;
      if (qReplyRaw) {
        let qReplyObj = {};
        try { qReplyObj = JSON.parse(qReplyRaw); } catch {}
        msg = Object.freeze({
          id: "msg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
          role: "user",
          source: Object.freeze({
            kind: "user-question-reply",
            callId: String(qReplyObj.callId || ""),
            outcome: "answered"
          }),
          content: Object.freeze([Object.freeze({ type: "text", text: qReplyRaw })])
        });
      } else {
        msg = Object.freeze({
          id: "msg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
          role: "user",
          content: Object.freeze([Object.freeze({ type: "text", text: task })]),
          source: Object.freeze({ kind: "user" })
        });
      }
      agent.followup(msg);
      console.log("[dsh-headless-remote]READY:" + (agent.session?.id || sid));
      const subagents = c.get("subagents");
      while (true) {
        await agent.whenIdle();
        const idleSeq = agent.session.seq;
        if (!(await subagents?.waitForChildren?.(agent)) && agent.status === "idle" && agent.session.seq === idleSeq) break;
      }
    } else {
      console.log("[dsh-headless-remote]READY:" + (agent.session?.id || sid));
    }
    await c.sessions.flush(agent.session);
    exitFn(0);
  } catch (err) {
    console.error("[dsh-headless-remote]", err?.message || err);
    exitFn(1);
  }
}), true))`

  const questionBridgeJs = buildDshUserQuestionBridgeJs('dsh-headless')
  const approvalBridgeJs = buildDshApprovalBridgeJs('dsh-headless', { onlyWhenCallIdMissing: false })
  const yamlLines = [
    '- id: credentials',
    '  disabled: false',
    '- id: authorization',
    '  disabled: false',
    '- id: deepseek-account',
    '  disabled: false',
    '  config:',
    `    desktopPlatform: ${process.platform}`,
    ...extraBlocks,
    '- id: approval',
    `  disabled: !!js ${JSON.stringify(approvalBridgeJs)}`,
    '- id: user-questions',
    `  disabled: !!js ${JSON.stringify(questionBridgeJs)}`,
    '- insert:',
    '    - id: tool-ask-user',
    '      name: "@deepseek-ai/dsh-tool-ask-user"',
    '      disabled: false',
    '      config:',
    '        mode: timed',
    '        timeout: -1',
    '- id: headless-runner',
    `  disabled: !!js ${JSON.stringify(runnerJs)}`,
  ]
  writeFileSync(patchPath, `${yamlLines.join('\n')}\n`, { mode: 0o600 })
  return patchPath
}

export class DshHeadlessRunner {
  constructor({ dshHome = '', binaryPath = '', onTurnSettled = null, onApprovalRequested = null } = {}) {
    this.dshHome = dshHome || join(homedir(), '.dsh')
    this.binaryPath = binaryPath || findDshBinary()
    this.onTurnSettled = onTurnSettled
    this.onApprovalRequested = onApprovalRequested
    this.activeProcs = new Map()
  }

  isRunning(sessionId) {
    return this.activeProcs.has(String(sessionId || ''))
  }

  stop(sessionId) {
    const id = String(sessionId || '')
    const entry = this.activeProcs.get(id)
    if (!entry) return { ok: false, error: '该 DSH 会话当前没有正在运行的后台进程' }
    killProcessTree(entry.proc)
    this.activeProcs.delete(id)
    void removePendingDshInteraction(this.dshHome, { agentId: id }).catch(() => {})
    return {
      ok: true,
      agentId: id,
      message: `⏹ 已停止 DSH 会话 (${id.slice(0, 14)})`,
    }
  }

  async runTurn({
    sessionId = '',
    text = '',
    cwd = '',
    isNew = false,
    title = '',
    model = '',
    desktopBusy = false,
    questionReply = null,
  } = {}) {
    const cleanText = String(text || '').trim()
    const questionReplyJson =
      questionReply && typeof questionReply === 'object' ? JSON.stringify(questionReply) : ''
    if (!isNew && !cleanText && !questionReplyJson) {
      return { ok: false, error: '发送内容不能为空' }
    }
    const bin = this.binaryPath || findDshBinary()
    if (!bin) {
      return {
        ok: false,
        error: '本机未找到 DeepSeek Harness CLI，请打开 DeepSeek Harness 桌面端后再试',
      }
    }
    const id = String(sessionId || `session-${randomUUID()}`).trim()
    if (!isSafeDshSessionId(id)) {
      return { ok: false, error: '无效的 DSH 会话 ID' }
    }
    if (this.activeProcs.has(id)) {
      return {
        ok: false,
        busy: true,
        error: '该 DSH 会话正在后台执行上一条指令，请等待完成或点击停止后再发',
      }
    }
    if (desktopBusy) {
      return {
        ok: false,
        busy: true,
        error: '该 DSH 会话当前正在电脑桌面端运行中，请等待当前回合完成后再从手机发送',
      }
    }
    const targetCwd = cwd && existsSync(cwd) ? cwd : process.cwd()
    const patchFile = buildDshHeadlessPatchFile(this.dshHome)

    // Preemptively unlink any existing POSIX session.lock ONLY when the Desktop GUI window is idle
    // (never when the Desktop GUI is actively writing to session.v4.jsonl.zstd or session.jsonl).
    let verifiedIdleSessionOnDisk = false
    if (!isNew && id) {
      try {
        const sessRoot = resolve(this.dshHome, 'sessions')
        if (existsSync(sessRoot)) {
          for (const proj of readdirSync(sessRoot)) {
            const projDir = resolve(sessRoot, proj)
            if (!projDir.startsWith(`${sessRoot}${sep}`)) continue
            const sessDir = resolve(projDir, id)
            if (!sessDir.startsWith(`${projDir}${sep}`)) continue
            if (!existsSync(sessDir)) continue
            if (isDshSessionActivelyWriting(sessDir)) {
              return {
                ok: false,
                busy: true,
                error: '该 DSH 会话当前正在电脑桌面端运行中，请等待当前回合完成后再从手机发送',
              }
            }
            verifiedIdleSessionOnDisk = true
            const lockCandidate = join(sessDir, 'session.lock')
            if (existsSync(lockCandidate)) {
              try {
                unlinkSync(lockCandidate)
              } catch { }
            }
          }
        }
      } catch { }
    }

    return await new Promise(resolvePromise => {
      let settledQuickly = false
      let stdoutBuf = ''
      let stderrBuf = ''
      // The headless runner reads the actual prompt from DSH_REMOTE_TASK; avoid passing
      // a leading `-` positional argument (or arbitrary user text to Windows cmd.exe `.cmd` wrappers).
      const isWinBatch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(bin)
      const safePositionalArg = !isWinBatch && cleanText && !cleanText.startsWith('-') ? cleanText : 'noop'
      const spawnSpec = buildPlatformSpawnSpec(bin, ['--profile', 'headless', '--patch', patchFile, safePositionalArg])
      const proc = spawn(
        spawnSpec.command,
        spawnSpec.args,
        {
          cwd: targetCwd,
          env: {
            ...buildCleanDshSpawnEnv(),
            DSH_HOME: this.dshHome,
            DSH_REMOTE_SESSION_ID: id,
            DSH_REMOTE_IS_NEW: isNew ? '1' : '0',
            DSH_REMOTE_TASK: cleanText,
            DSH_REMOTE_QUESTION_REPLY_JSON: questionReplyJson,
            DSH_REMOTE_TITLE: String(title || '').trim(),
            DSH_REMOTE_MODEL: String(model || '').trim(),
            DSH_REMOTE_CWD: targetCwd,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          ...spawnSpec.spawnOptions,
        },
      )

      this.activeProcs.set(id, { proc, startedAt: Date.now(), cwd: targetCwd })

      proc.stdout?.setEncoding?.('utf8')
      proc.stdout?.on('data', chunk => {
        stdoutBuf = (stdoutBuf + String(chunk)).slice(-1500)
        if (!settledQuickly && stdoutBuf.includes('[dsh-headless-remote]READY:')) {
          settledQuickly = true
          void syncDshWorkspaceStorage(this.dshHome, [{ id, cwd: targetCwd, lastActivity: Date.now() }]).catch(
            () => { },
          )
          resolvePromise({
            ok: true,
            agentId: id,
            title: title || cleanText.slice(0, 36) || id,
            cwd: targetCwd,
            message: isNew
              ? `🚀 已启动 DSH 新会话「${(title || cleanText).slice(0, 28)}」，正在后台思考与执行...`
              : `🚀 已唤醒 DSH 会话并注入指令，正在后台执行...`,
          })
        }
      })

      let stderrLineBuf = ''
      const handleStderrSignalLine = line => {
        const trimmed = String(line || '').trim()
        if (!trimmed) return
        if (trimmed.startsWith('[dsh-headless-approval]') || trimmed.startsWith('[dsh-headless-question]')) {
          const isApproval = trimmed.startsWith('[dsh-headless-approval]')
          const prefix = isApproval ? '[dsh-headless-approval]' : '[dsh-headless-question]'
          try {
            const parsed = JSON.parse(trimmed.slice(prefix.length))
            this.onApprovalRequested?.({
              ...parsed,
              kind: parsed?.kind || (isApproval ? 'approval' : 'question'),
              harness: 'dsh',
              engine: 'dsh-headless',
              bridgeLive: true,
            })
          } catch { }
          return
        }
        if (trimmed.startsWith('[dsh-headless-approval-settled]') || trimmed.startsWith('[dsh-headless-question-settled]')) {
          return
        }
        stderrBuf = `${stderrBuf}${trimmed}\n`.slice(-1500)
      }

      proc.stderr?.setEncoding?.('utf8')
      proc.stderr?.on('data', chunk => {
        stderrLineBuf += String(chunk)
        let nlIdx
        while ((nlIdx = stderrLineBuf.indexOf('\n')) !== -1) {
          const line = stderrLineBuf.slice(0, nlIdx)
          stderrLineBuf = stderrLineBuf.slice(nlIdx + 1)
          handleStderrSignalLine(line)
        }
      })
      proc.stderr?.on('end', () => {
        if (stderrLineBuf) {
          handleStderrSignalLine(stderrLineBuf)
          stderrLineBuf = ''
        }
      })

      proc.on('error', err => {
        this.activeProcs.delete(id)
        void removePendingDshInteraction(this.dshHome, { agentId: id }).catch(() => {})
        if (!settledQuickly) {
          settledQuickly = true
          resolvePromise({
            ok: false,
            error: `启动 DSH 失败: ${err?.message || 'spawn error'}`,
          })
        }
      })

      proc.on('exit', code => {
        this.activeProcs.delete(id)
        void removePendingDshInteraction(this.dshHome, { agentId: id }).catch(() => {})
        if (code === 0) {
          void syncDshWorkspaceStorage(this.dshHome, [{ id, cwd: targetCwd, lastActivity: Date.now() }]).catch(
            () => { },
          )
        }
        const safeStderr = redactText(stderrBuf)
        try {
          this.onTurnSettled?.(id, code, safeStderr)
        } catch { }
        if (!settledQuickly) {
          settledQuickly = true
          if (code === 0) {
            resolvePromise({
              ok: true,
              agentId: id,
              title: title || cleanText.slice(0, 36) || id,
              cwd: targetCwd,
              message: isNew
                ? `🚀 已创建并完成 DSH 会话「${(title || cleanText).slice(0, 28)}」`
                : `✅ DSH 已完成回复`,
            })
          } else {
            const isOwned = safeStderr.includes('SessionAlreadyOwnedError')
            resolvePromise({
              ok: false,
              error: isOwned
                ? '该会话当前已在 DeepSeek Harness 桌面端运行或占用，请等待桌面端完成后再试'
                : `DSH 执行异常 (exit ${code}): ${safeStderr.trim().slice(-240) || '请检查模型或 API Key 配置'}`,
            })
          }
        }
      })

      setTimeout(() => {
        if (!settledQuickly) {
          settledQuickly = true
          resolvePromise({
            ok: true,
            agentId: id,
            title: title || cleanText.slice(0, 36) || id,
            cwd: targetCwd,
            message: isNew
              ? `🚀 已启动 DSH 新会话「${(title || cleanText).slice(0, 28)}」，正在后台思考与执行...`
              : `🚀 已唤醒 DSH 会话并注入指令，正在后台执行...`,
          })
        }
      }, 650)
    })
  }

  shutdown() {
    for (const [id, entry] of this.activeProcs.entries()) {
      const proc = entry?.proc || entry
      try { killProcessTree(proc) } catch { }
      this.activeProcs.delete(id)
    }
  }
}

