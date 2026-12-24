import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isIsolatedRelayWorkspacePath } from './relay-host-ops.js'

export const PERMISSION_POLICY_VERSION = 1
export const PERMISSION_POLICY_FILENAME = 'permission-policy.json'
export const RELAY_SAFE_ROOTS_FILENAME = 'relay-safe-roots.json'
export const RELAY_SAFE_ROOT_TTL_MS = 24 * 60 * 60 * 1000
export const SYNTHETIC_ALWAYS_OPTION_ID = '__pocketagents_always_family__'

export const VALID_PERMISSION_MODES = new Set(['strict', 'sandbox_auto', 'turbo'])
export const VALID_OVERRIDE_MODES = new Set(['inherit', 'strict', 'sandbox_auto', 'turbo'])

export const SUPPORTED_POLICY_HARNESSES = [
  'antigravity-ide',
  'codex',
  'claude',
  'dsh',
  'workbuddy',
]

// High-risk command prefixes/patterns that MUST NEVER be auto-allowed by `sandbox_auto`
// AND MUST NEVER be offered as "Always allow similar commands" (even in strict mode).
const HIGH_RISK_BINARIES = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'srm',
  'sudo', 'su', 'doas', 'pkexec',
  'dd', 'mkfs', 'fdisk', 'diskutil', 'parted', 'mount', 'umount',
  'shutdown', 'reboot', 'halt', 'poweroff', 'init',
  'chmod', 'chown', 'chgrp', 'chflags', 'xattr',
  'kill', 'killall', 'pkill',
  'launchctl', 'systemctl', 'service', 'crontab',
  'useradd', 'userdel', 'usermod', 'passwd', 'dscl',
  'iptables', 'pfctl', 'ufw',
  'osascript',
])

const NETWORK_OR_EXFIL_BINARIES = new Set([
  'curl', 'wget', 'http', 'httpie', 'fetch',
  'ssh', 'scp', 'sftp', 'rsync', 'ftp', 'telnet',
  'nc', 'ncat', 'netcat', 'socat',
  'dig', 'nslookup', 'whois', 'ping', 'traceroute',
])

// Generic interpreters/wrappers that must never become broad wildcard families like `bash:*` or `python3:*`
// (unless paired with a specific safe test runner like `node --test` or `python3 -m pytest`).
const UNSAFE_WILDCARD_BINARIES = new Set([
  ...HIGH_RISK_BINARIES,
  ...NETWORK_OR_EXFIL_BINARIES,
  'sh', 'bash', 'zsh', 'dash', 'fish', 'csh', 'tcsh', 'ksh',
  'python', 'python3', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'lua',
  'awk', 'sed', 'env', 'cd', 'eval', 'exec', 'source', 'xargs', 'find', 'tee',
  'open', 'pbcopy', 'pbpaste', 'security', 'defaults', 'sqlite3', 'psql', 'mysql', 'mongosh', 'redis-cli',
])

const HIGH_RISK_COMMAND_REGEXES = [
  /(?:^|\s|;|&|\|)rm\s+-[a-z]*[rf]/i,
  /\bsudo\b/i,
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bgit\s+branch\s+-D\b/,
  /\bnpm\s+publish\b/i,
  /\bpnpm\s+publish\b/i,
  /\byarn\s+publish\b/i,
  /\bcargo\s+publish\b/i,
  /\b(?:drop|truncate)\s+(?:table|database|schema|view)\b/i,
  /\bdelete\s+from\b/i,
  /\bdocker\s+(?:rm|rmi|system\s+prune|volume\s+rm|compose\s+down\s+-v)\b/i,
  /\bkubectl\s+(?:delete|apply|patch|exec)\b/i,
  /\bgcloud\s+.*\bdelete\b/i,
  /\baws\s+.*\b(?:delete|terminate|rm)\b/i,
  /\bterraform\s+(?:destroy|apply)\b/i,
  /\b(?:curl|wget)\b.*\|\s*(?:sh|bash|zsh)\b/i,
  />\s*\/(?:etc|System|Library|usr|bin|sbin|var)\//i,
]

// Safe read-only / local dev / test / build binaries allowed in `sandbox_auto`
const SANDBOX_SAFE_SINGLE_BINARIES = new Set([
  'ls', 'll', 'la', 'pwd', 'cat', 'head', 'tail', 'less', 'more', 'wc', 'stat', 'file',
  'rg', 'grep', 'egrep', 'fgrep', 'ag', 'fd', 'tree', 'which', 'where', 'type', 'whoami', 'id', 'uname', 'date', 'echo', 'printf',
  'diff', 'cmp', 'comm', 'sort', 'uniq', 'cut', 'tr', 'jq', 'yq',
  'mkdir', 'touch',
  'pytest', 'vitest', 'jest', 'mocha', 'ava', 'tap',
  'eslint', 'prettier', 'biome', 'oxlint', 'tsc', 'tsx', 'stylelint', 'ruff', 'mypy', 'flake8', 'black', 'isort',
  'xcodebuild', 'xcrun', 'swift', 'swiftc',
])

// Strictly read-only / basic file inspection binaries allowed in `sandbox_auto` when confined to a shared member workspace
// (NO unsandboxed code/script/test/build runners like node/npm/python/make/cargo/go/npx, and NO interactive pagers like less/more).
const CONFINED_SAFE_SINGLE_BINARIES = new Set([
  'ls', 'll', 'la', 'pwd', 'cat', 'head', 'tail', 'wc', 'stat', 'file',
  'rg', 'grep', 'egrep', 'fgrep', 'ag', 'fd', 'tree', 'date', 'echo', 'printf',
  'diff', 'cmp', 'comm', 'sort', 'uniq', 'cut', 'tr', 'jq',
  'mkdir', 'touch',
])

// Unsandboxed interpreters, script/build runners, and symlink/archive tools that MUST be hard-denied
// in confined shared-member sessions (cannot be self-approved on phone either).
const CONFINED_HARD_DENIED_BINARIES = new Set([
  ...UNSAFE_WILDCARD_BINARIES,
  'npm', 'pnpm', 'yarn', 'npx', 'make', 'cmake', 'cargo', 'go', 'swift', 'swiftc',
  'gcc', 'clang', 'c++', 'g++', 'java', 'javac', 'gradle', 'mvn', 'pytest', 'vitest', 'jest', 'mocha',
  'ln', 'tar', 'zip', 'unzip', 'less', 'more', 'yq',
])

const CONFINED_SAFE_TWO_TOKEN_FAMILIES = new Set([
  'git status', 'git diff', 'git log', 'git show', 'git branch', 'git rev-parse', 'git ls-files',
  'git describe', 'git tag', 'git check-ignore', 'git blame', 'git shortlog', 'git grep',
])

const SANDBOX_SAFE_TWO_TOKEN_FAMILIES = new Set([
  'git status', 'git diff', 'git log', 'git show', 'git branch', 'git rev-parse', 'git ls-files',
  'git describe', 'git tag', 'git stash', 'git check-ignore', 'git blame', 'git shortlog', 'git grep',
  'npm test', 'npm run', 'npm ls', 'npm list', 'npm outdated', 'npm explain', 'npm version',
  'pnpm test', 'pnpm run', 'pnpm ls', 'pnpm list',
  'yarn test', 'yarn run', 'yarn list',
  'bun test', 'bun run',
  'deno test', 'deno check', 'deno lint', 'deno fmt',
  'cargo test', 'cargo check', 'cargo build', 'cargo clippy', 'cargo fmt', 'cargo metadata',
  'go test', 'go vet', 'go build', 'go list', 'go fmt', 'go version',
  'swift test', 'swift build', 'swift package',
  'make test', 'make check', 'make lint', 'make build',
  'gradle test', 'mvn test',
  'node --test', 'node --check', 'node -v', 'node --version',
  'npm -v', 'npm --version', 'pnpm -v', 'yarn -v', 'python3 --version', 'python --version', 'git --version',
])

const SANDBOX_SAFE_NPX_TOOLS = new Set([
  'vitest', 'jest', 'mocha', 'tsc', 'tsx', 'eslint', 'prettier', 'biome', 'oxlint', 'vite', 'next', 'astro', 'playwright',
])

const SANDBOX_SAFE_PYTHON_MODULES = new Set([
  'pytest', 'unittest', 'py_compile', 'compileall', 'mypy', 'ruff', 'flake8', 'black', 'isort', 'json.tool',
])

const SAFE_READ_TOOLS = new Set([
  'read', 'read_file', 'view_file', 'view_file_outline', 'view_code_item', 'view_file_content',
  'list_dir', 'find_by_name', 'grep_search', 'glob', 'grep', 'ls', 'search', 'think',
  'read_terminal', 'command_status', 'list_resources', 'read_resource',
])

const SAFE_WORKSPACE_EDIT_TOOLS = new Set([
  'edit', 'write', 'multiedit', 'notebookedit', 'edit_file', 'write_file', 'write_to_file',
  'replace_file_content', 'multi_replace_file_content', 'apply_patch', 'str_replace_editor',
  'create_file', 'patch', 'file_edit', 'file_write',
])

const QUESTION_TOOL_NAMES = new Set([
  'askuserquestion', 'ask_user_question', 'ask_question', 'request_user_input', 'exitplanmode', 'question',
])

const SENSITIVE_PATH_SEGMENTS = [
  '/.ssh/', '/.aws/', '/.gnupg/', '/.kube/', '/.dsh/', '/.config/gcloud/',
  '/etc/', '/system/', '/library/launchdaemons/', '/library/launchagents/',
  '/.env', '/.env.local', '/.env.production', '/id_rsa', '/id_ed25519', '/credentials',
]

export function normalizePermissionMode(rawMode, { allowInherit = false, fallback = 'strict' } = {}) {
  const clean = String(rawMode ?? '').trim().toLowerCase()
  if (allowInherit && (clean === 'inherit' || clean === 'default' || clean === '' || clean === 'follow')) {
    return 'inherit'
  }
  if (VALID_PERMISSION_MODES.has(clean)) return clean
  if (clean === 'auto' || clean === 'sandbox' || clean === 'sandbox-auto') return 'sandbox_auto'
  if (clean === 'full' || clean === 'full_auto' || clean === 'bypass' || clean === 'allow_all') return 'turbo'
  return allowInherit ? 'inherit' : fallback
}

export function normalizeHarnessKey(rawHarness = '') {
  const clean = String(rawHarness ?? '').trim().toLowerCase()
  if (!clean) return ''
  if (clean === 'antigravity' || clean === 'agy' || clean === 'agy-ide' || clean === 'antigravity-ide') {
    return 'antigravity-ide'
  }
  if (clean === 'claude' || clean === 'claude-code' || clean === 'claudecode') {
    return 'claude'
  }
  if (clean === 'codex' || clean === 'codex-cli') {
    return 'codex'
  }
  if (clean === 'workbuddy' || clean === 'codebuddy' || clean === 'wb') {
    return 'workbuddy'
  }
  if (clean === 'dsh' || clean === 'dsh-acp' || clean === 'deepseek-harness') {
    return 'dsh'
  }
  return clean
}

export function normalizeConversationKey(conversationId = '', harness = '') {
  const raw = String(conversationId ?? '').trim()
  if (!raw) return ''
  const normHarness = normalizeHarnessKey(harness)
  if (/^(?:agy-ide|codex|claude|workbuddy|wb|doubao):/.test(raw)) {
    return raw.startsWith('wb:') ? `workbuddy:${raw.slice(3)}` : raw
  }
  if (normHarness === 'antigravity-ide') return `agy-ide:${raw}`
  if (normHarness === 'codex') return `codex:${raw}`
  if (normHarness === 'claude') return `claude:${raw}`
  if (normHarness === 'workbuddy') return `workbuddy:${raw}`
  return raw
}

export function createEmptyPermissionPolicy(now = Date.now()) {
  return {
    version: PERMISSION_POLICY_VERSION,
    updatedAt: now,
    defaultMode: 'strict',
    harnesses: {},
    conversations: {},
  }
}

export function sanitizePermissionPolicy(raw = null, now = Date.now()) {
  const base = createEmptyPermissionPolicy(now)
  if (!raw || typeof raw !== 'object') return base
  base.updatedAt = Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now
  base.defaultMode = normalizePermissionMode(raw.defaultMode, { fallback: 'strict' })

  if (raw.harnesses && typeof raw.harnesses === 'object') {
    for (const [k, v] of Object.entries(raw.harnesses)) {
      const hk = normalizeHarnessKey(k)
      if (!hk) continue
      const mode = normalizePermissionMode(v, { allowInherit: true })
      if (mode !== 'inherit') {
        base.harnesses[hk] = mode
      }
    }
  }

  if (raw.conversations && typeof raw.conversations === 'object') {
    const entries = Object.entries(raw.conversations)
      .filter(([k, v]) => String(k || '').trim() && v && typeof v === 'object')
      .sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
      .slice(0, 120)
    for (const [convKey, entry] of entries) {
      const cleanKey = String(convKey).trim()
      const mode = entry.mode ? normalizePermissionMode(entry.mode, { allowInherit: true }) : 'inherit'
      const rawFamilies = Array.isArray(entry.alwaysAllowFamilies) ? entry.alwaysAllowFamilies : []
      const cleanFamilies = []
      const seenFam = new Set()
      for (const fam of rawFamilies) {
        const s = String(fam || '').trim()
        if (!s || s.length > 80 || seenFam.has(s)) continue
        seenFam.add(s)
        cleanFamilies.push(s)
        if (cleanFamilies.length >= 24) break
      }
      if (mode === 'inherit' && cleanFamilies.length === 0) continue
      base.conversations[cleanKey] = {
        ...(mode !== 'inherit' ? { mode } : {}),
        alwaysAllowFamilies: cleanFamilies,
        updatedAt: Number(entry.updatedAt) > 0 ? Number(entry.updatedAt) : base.updatedAt,
      }
    }
  }

  if (typeof raw.confinedWorkspaceRoot === 'string' && raw.confinedWorkspaceRoot.trim()) {
    base.confinedWorkspaceRoot = resolve(raw.confinedWorkspaceRoot.trim())
  }
  return base
}

export function getPermissionPolicyPath(dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  return join(dshHome || join(homedir(), '.dsh'), PERMISSION_POLICY_FILENAME)
}

export function loadPermissionPolicySync(dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const filePath = getPermissionPolicyPath(dshHome)
  if (!existsSync(filePath)) return createEmptyPermissionPolicy(0)
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return sanitizePermissionPolicy(parsed)
  } catch {
    return createEmptyPermissionPolicy(0)
  }
}

export function savePermissionPolicySync(policy, dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const dir = dshHome || join(homedir(), '.dsh')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dir, 0o700)
  } catch {
    // ignore on filesystems without POSIX chmod
  }
  const clean = sanitizePermissionPolicy(policy)
  const filePath = getPermissionPolicyPath(dir)
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmpPath, filePath)
  return clean
}

export function isSensitivePath(targetPath = '') {
  const raw = String(targetPath || '').trim()
  if (!raw) return false
  const normalized = `/${raw.replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '')}`
  if (normalized.endsWith('/.env') || /\/\.env\.[a-z0-9_-]+$/i.test(normalized)) return true
  for (const seg of SENSITIVE_PATH_SEGMENTS) {
    if (normalized.includes(seg)) return true
  }
  return false
}

function resolveRealAncestorSync(targetPath = '') {
  const abs = resolve(String(targetPath || ''))
  if (existsSync(abs)) {
    try {
      return realpathSync(abs)
    } catch {
      return abs
    }
  }
  const missingParts = []
  let cur = abs
  while (cur && cur !== dirname(cur) && !existsSync(cur)) {
    missingParts.unshift(basename(cur))
    cur = dirname(cur)
  }
  let realBase = cur
  try {
    if (existsSync(cur)) realBase = realpathSync(cur)
  } catch {
    // keep lexical ancestor
  }
  return missingParts.length > 0 ? resolve(realBase, ...missingParts) : realBase
}

export function isPathInsideWorkspace(targetPath = '', cwd = '') {
  const cleanTarget = String(targetPath || '').trim()
  const cleanCwd = String(cwd || '').trim()
  if (!cleanTarget || !cleanCwd) return false
  if (isSensitivePath(cleanTarget)) return false
  try {
    const resolvedCwd = resolveRealAncestorSync(cleanCwd)
    const lexicalTarget = isAbsolute(cleanTarget) ? resolve(cleanTarget) : resolve(resolvedCwd, cleanTarget)
    const resolvedTarget = resolveRealAncestorSync(lexicalTarget)
    if (isSensitivePath(resolvedTarget)) return false
    const rel = relative(resolvedCwd, resolvedTarget)
    if (!rel) return true
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false
    return true
  } catch {
    return false
  }
}

function isConfinedForbiddenPath(rawPath = '') {
  const norm = `/${String(rawPath || '').replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '')}`
  return (
    norm.includes('/.dsh/') ||
    norm.endsWith('/.dsh') ||
    norm.includes('/.codex/') ||
    norm.endsWith('/.codex') ||
    norm.includes('/.claude/') ||
    norm.endsWith('/.claude') ||
    norm.includes('/.gemini/') ||
    norm.endsWith('/.gemini') ||
    norm.includes('/.git/') ||
    norm.endsWith('/.git') ||
    norm.includes('/members/')
  )
}

function hasLeadingEnvAssignment(command = '') {
  const first = String(command || '').trim().split(/\s+/)[0] || ''
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(first)
}

/**
 * Strict POSIX-aware tokenizer for confined shared-member commands.
 * Unquotes adjacent/paired quotes (so `""/etc/."passwd"` resolves to `/etc/.passwd`)
 * and fails closed on unbalanced quotes, shell globs, brace expansion, or backslash escapes.
 */
function tokenizeConfinedCommand(command = '') {
  const s = String(command || '').trim()
  if (!s) return { ok: false, tokens: [] }
  const tokens = []
  let cur = ''
  let inToken = false
  let quote = ''
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) {
        quote = ''
        continue
      }
      if (quote === '"' && ch === '\\') {
        return { ok: false, tokens: [] }
      }
      cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      inToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur)
        cur = ''
        inToken = false
      }
      continue
    }
    // Reject unquoted globs, brace expansions, and POSIX backslash escapes (`\/etc`, `\"`, `\.`)
    if (ch === '*' || ch === '?' || ch === '[' || ch === ']' || ch === '{' || ch === '}' || ch === '\\') {
      return { ok: false, tokens: [] }
    }
    cur += ch
    inToken = true
  }
  if (quote) return { ok: false, tokens: [] }
  if (inToken) tokens.push(cur)
  return { ok: tokens.length > 0, tokens }
}

function hasShortFlagLetter(tok, letters) {
  if (!tok.startsWith('-') || tok.startsWith('--') || tok.length < 2) return false
  const body = tok.slice(1)
  for (const ch of letters) {
    if (body.includes(ch)) return true
  }
  return false
}

function hasUnsafeConfinedFlags(bin = '', tokens = []) {
  const args = tokens.slice(1)
  for (const raw of args) {
    const tok = String(raw || '')
    const lower = tok.toLowerCase()
    if (bin === 'rg' || bin === 'ag') {
      if (
        lower === '--pre' || lower.startsWith('--pre=') ||
        lower === '--pre-glob' || lower.startsWith('--pre-glob=') ||
        lower === '--follow' || lower === '--file' || lower.startsWith('--file=') ||
        lower === '--ignore-file' || lower.startsWith('--ignore-file=') ||
        hasShortFlagLetter(tok, ['L', 'f'])
      ) return true
    } else if (bin === 'fd') {
      if (
        lower === '--exec' || lower.startsWith('--exec=') ||
        lower === '--exec-batch' || lower.startsWith('--exec-batch=') ||
        lower === '--follow' ||
        hasShortFlagLetter(tok, ['x', 'X', 'L'])
      ) return true
    } else if (bin === 'sort') {
      if (
        lower === '--compress-program' || lower.startsWith('--compress-program=') ||
        lower === '--output' || lower.startsWith('--output=') ||
        lower === '--files0-from' || lower.startsWith('--files0-from=') ||
        hasShortFlagLetter(tok, ['o'])
      ) return true
    } else if (bin === 'grep' || bin === 'egrep' || bin === 'fgrep') {
      if (
        lower === '--dereference-recursive' ||
        lower === '--file' || lower.startsWith('--file=') ||
        hasShortFlagLetter(tok, ['R', 'L', 'f'])
      ) return true
    } else if (bin === 'tree') {
      if (hasShortFlagLetter(tok, ['l'])) return true
    } else if (bin === 'jq') {
      if (
        lower === '--from-file' || lower.startsWith('--from-file=') ||
        lower === '--slurpfile' || lower.startsWith('--slurpfile=') ||
        lower === '--rawfile' || lower.startsWith('--rawfile=') ||
        hasShortFlagLetter(tok, ['f', 'L'])
      ) return true
    } else if (bin === 'git') {
      if (
        tok === '-c' || tok.startsWith('-c') ||
        tok === '-C' || tok.startsWith('-C') ||
        tok === '-p' ||
        lower === '--paginate' ||
        lower === '--config-env' || lower.startsWith('--config-env=') ||
        lower === '--git-dir' || lower.startsWith('--git-dir=') ||
        lower === '--work-tree' || lower.startsWith('--work-tree=') ||
        lower === '--exec-path' || lower.startsWith('--exec-path=') ||
        lower === '--upload-pack' || lower.startsWith('--upload-pack=') ||
        lower === '--ext-diff' || lower === '--no-index' ||
        lower === '--output' || lower.startsWith('--output=')
      ) return true
    }
  }
  return false
}

function areCommandArgsConfinedToRoot(tokens = [], cwd = '', confinedRoot = '') {
  const effectiveCwd = cwd && isPathInsideWorkspace(cwd, confinedRoot) ? cwd : confinedRoot
  for (const rawTok of tokens.slice(1)) {
    const tok = String(rawTok || '').trim().replace(/['"]/g, '')
    if (!tok) continue
    // Extract value after `--flag=value` or attached short-flag path argument (`-C/etc`, `-f../secret`, `-o~/x`)
    let cand = tok
    if (tok.startsWith('-')) {
      const eqIdx = tok.indexOf('=')
      if (eqIdx > 0) {
        cand = tok.slice(eqIdx + 1).trim()
      } else if (/^-[A-Za-z](?:[~/\\.]|.*[/\\])/.test(tok)) {
        cand = tok.slice(2).trim()
      } else {
        continue
      }
    }
    if (!cand) continue
    if (cand.startsWith('~') || cand.includes('..') || isSensitivePath(cand) || isConfinedForbiddenPath(cand)) {
      return false
    }
    const looksLikeAbsPath = cand.startsWith('/') || /^[A-Za-z]:[/\\]/.test(cand)
    if (looksLikeAbsPath) {
      if (!isPathInsideWorkspace(cand, confinedRoot)) return false
    } else if (cand.includes('/') || cand.includes('\\')) {
      if (!isPathInsideWorkspace(cand, effectiveCwd) || !isPathInsideWorkspace(resolve(effectiveCwd, cand), confinedRoot)) {
        return false
      }
    } else {
      // Single-segment filename (could be a symlink inside workspace pointing outside confinedRoot!)
      const candidateOnDisk = resolve(effectiveCwd, cand)
      if (existsSync(candidateOnDisk) && !isPathInsideWorkspace(candidateOnDisk, confinedRoot)) {
        return false
      }
    }
  }
  return true
}

function hasUnsafeShellMetachars(command = '') {
  const s = String(command || '')
  return /[;&|`$<>()\r\n]/.test(s)
}

/**
 * Safely unwrap a single leading `cd <dir> && <rest>` prefix ONLY if the target dir
 * is inside workspace (when cwd provided) and `<rest>` itself contains zero shell metacharacters.
 */
function unwrapSafeLeadingCd(command = '', cwd = '') {
  const trimmed = String(command || '').trim()
  const m = /^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|`$<>()]+))\s*&&\s*(.+)$/.exec(trimmed)
  if (!m) return { command: trimmed, unwrappedCd: false, cdUnsafe: false }
  const dirArg = m[1] || m[2] || m[3] || ''
  const rest = String(m[4] || '').trim()
  if (!rest || hasUnsafeShellMetachars(rest)) {
    return { command: trimmed, unwrappedCd: false, cdUnsafe: true }
  }
  if (isSensitivePath(dirArg) || (cwd && !isPathInsideWorkspace(dirArg, cwd))) {
    return { command: trimmed, unwrappedCd: false, cdUnsafe: true }
  }
  return { command: rest, unwrappedCd: true, cdUnsafe: false }
}

/**
 * Strip harmless leading KEY=VALUE env assignments (without shell metacharacters)
 * so commands like `NODE_ENV=test npm test` classify cleanly.
 */
function stripSimpleEnvAssignments(command = '') {
  const tokens = String(command || '').trim().split(/\s+/).filter(Boolean)
  let i = 0
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:@+-]*$/.test(tokens[i])) {
    i += 1
  }
  return tokens.slice(i)
}

export function isHighRiskCommand(command = '') {
  const cmd = String(command || '').trim()
  if (!cmd) return false
  for (const re of HIGH_RISK_COMMAND_REGEXES) {
    if (re.test(cmd)) return true
  }
  // Also inspect simple first binary token
  const { command: unwrapped } = unwrapSafeLeadingCd(cmd)
  const tokens = stripSimpleEnvAssignments(unwrapped)
  if (tokens.length > 0) {
    const bin = basename(tokens[0]).toLowerCase()
    if (HIGH_RISK_BINARIES.has(bin)) return true
  }
  return false
}

export function isQuestionInteraction({ kind = '', toolName = '' } = {}) {
  const cleanKind = String(kind || '').trim().toLowerCase()
  if (cleanKind === 'question') return true
  const cleanTool = String(toolName || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (QUESTION_TOOL_NAMES.has(cleanTool)) return true
  return false
}

function isCommandTool({ toolName = '', acpKind = '', commandLine = '' } = {}) {
  const cleanTool = String(toolName || '').trim().toLowerCase()
  const cleanKind = String(acpKind || '').trim().toLowerCase()
  if (cleanKind === 'execute') return true
  if (
    cleanTool === 'bash'
    || cleanTool === 'execute'
    || cleanTool === 'run_command'
    || cleanTool === 'shell'
    || cleanTool === 'terminal'
    || cleanTool === 'exec'
    || cleanTool === 'command'
    || cleanTool.includes('command')
    || cleanTool.includes('bash')
    || cleanTool.includes('shell')
  ) {
    return true
  }
  // Generic 'tool' with a shell-looking commandLine (not a pure file edit)
  if ((cleanTool === 'tool' || !cleanTool) && commandLine && !SAFE_WORKSPACE_EDIT_TOOLS.has(cleanTool) && !SAFE_READ_TOOLS.has(cleanTool)) {
    return true
  }
  return false
}

const MCP_PATH_DIR_EXCLUSIONS = new Set([
  'bin', 'usr', 'etc', 'tmp', 'var', 'opt', 'home', 'users', 'src', 'scripts', 'dist', 'build', 'node_modules',
])

const DESTRUCTIVE_MCP_TOOL_RE = /(?:^|[_-])(?:delete|remove|rm|drop|destroy|truncate|purge|wipe|revoke|kill|terminate|reset|uninstall|exec|shell|bash|run_command|execute_sql)(?:$|[_-])/i

function extractSafeMcpToolCandidate({ toolName = '', commandLine = '' } = {}) {
  const cleanTool = String(toolName || '').trim()
  const cleanCmd = String(commandLine || '').trim()
  let mcpId = ''

  // Case 1: Explicit `server/tool` target (e.g. `tapnow_api/create_video`)
  if (
    cleanCmd
    && cleanCmd.length <= 72
    && /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(cleanCmd)
    && !cleanCmd.includes('://')
    && !/\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|exe|bat|cmd|bin|app|dmg|pkg)$/i.test(cleanCmd)
  ) {
    const [serverSeg, toolSeg] = cleanCmd.split('/')
    if (!MCP_PATH_DIR_EXCLUSIONS.has(serverSeg.toLowerCase()) && !DESTRUCTIVE_MCP_TOOL_RE.test(toolSeg)) {
      mcpId = cleanCmd
    }
  }

  // Case 2: `mcp (server/tool)` or `mcp_<server>_<tool>` toolName
  if (!mcpId && cleanTool) {
    const wrapped = /^mcp\s*\(\s*([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\s*\)$/i.exec(cleanTool)
    if (wrapped && wrapped[1] && wrapped[1].length <= 72) {
      const toolSeg = wrapped[1].split('/')[1] || ''
      if (!DESTRUCTIVE_MCP_TOOL_RE.test(toolSeg)) {
        mcpId = wrapped[1]
      }
    } else if (/^mcp_[A-Za-z0-9_.-]{3,68}$/i.test(cleanTool) && !DESTRUCTIVE_MCP_TOOL_RE.test(cleanTool.slice(4))) {
      mcpId = cleanTool
    }
  }

  if (!mcpId) return null
  return {
    familyKey: `mcp:${mcpId.toLowerCase()}`,
    displayLabel: mcpId,
    category: 'mcp',
  }
}

/**
 * Extract a narrow, safe command-family candidate for per-conversation "Always Allow Similar Commands".
 * Returns `null` if the operation is a question, high-risk, uses shell chaining/redirection,
 * uses a generic interpreter (`bash`, `python3`, `node` without test flags), or targets sensitive paths.
 */
export function extractAlwaysAllowCandidate({
  kind = '',
  toolName = '',
  acpKind = '',
  commandLine = '',
  targetPath = '',
  cwd = '',
} = {}) {
  if (isQuestionInteraction({ kind, toolName })) return null
  if (targetPath && isSensitivePath(targetPath)) return null

  const cleanTool = String(toolName || '').trim()
  const lowerTool = cleanTool.toLowerCase()
  const cleanKind = String(acpKind || '').trim().toLowerCase()

  const mcpCandidate = extractSafeMcpToolCandidate({ toolName: cleanTool, commandLine })
  if (mcpCandidate) return mcpCandidate

  if (!isCommandTool({ toolName: cleanTool, acpKind: cleanKind, commandLine })) {
    if (cleanKind === 'delete') return null
    if (SAFE_READ_TOOLS.has(lowerTool) || cleanKind === 'read' || cleanKind === 'search') {
      const label = cleanTool || cleanKind || 'Read'
      return { familyKey: `tool:${label.toLowerCase()}`, displayLabel: label, category: 'tool' }
    }
    if (SAFE_WORKSPACE_EDIT_TOOLS.has(lowerTool) || cleanKind === 'edit') {
      if (targetPath && cwd && !isPathInsideWorkspace(targetPath, cwd)) return null
      const label = cleanTool || 'Edit'
      return { familyKey: `tool:${label.toLowerCase()}`, displayLabel: label, category: 'tool' }
    }
    return null
  }

  const rawCmd = String(commandLine || '').trim()
  if (!rawCmd) return null
  if (isHighRiskCommand(rawCmd)) return null

  const { command: innerCmd, cdUnsafe } = unwrapSafeLeadingCd(rawCmd, cwd)
  if (cdUnsafe || hasUnsafeShellMetachars(innerCmd)) return null

  const tokens = stripSimpleEnvAssignments(innerCmd)
  if (tokens.length === 0) return null

  const bin = basename(tokens[0]).toLowerCase()
  const second = String(tokens[1] || '').toLowerCase()
  const third = String(tokens[2] || '').toLowerCase()

  // Special safe specific interpreter test runners: `node --test`, `python3 -m pytest`, `python3 -m unittest`
  if (bin === 'node' && second === '--test') {
    return { familyKey: 'cmd:node --test', displayLabel: 'node --test', category: 'command' }
  }
  if ((bin === 'python3' || bin === 'python') && second === '-m' && SANDBOX_SAFE_PYTHON_MODULES.has(third)) {
    const label = `${bin} -m ${third}`
    return { familyKey: `cmd:${label}`, displayLabel: label, category: 'command' }
  }

  if (UNSAFE_WILDCARD_BINARIES.has(bin)) return null

  // Package-runner scripts: `npm run <script>`, `pnpm run <script>`, `yarn run <script>`, `npx <tool>`
  if ((bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') && second === 'run' && third) {
    if (/^(?:publish|deploy|release|destroy|drop|reset|clean|wipe)/i.test(third)) return null
    const label = `${bin} run ${third}`
    return { familyKey: `cmd:${label}`, displayLabel: label, category: 'command' }
  }
  if (bin === 'npx' && second) {
    const npxTool = basename(second)
    if (!SANDBOX_SAFE_NPX_TOOLS.has(npxTool)) return null
    const label = `npx ${npxTool}`
    return { familyKey: `cmd:${label}`, displayLabel: label, category: 'command' }
  }

  // Two-token safe families (`npm test`, `git status`, `cargo test`, `go test`, etc.)
  const two = second && !second.startsWith('-') ? `${bin} ${second}` : ''
  if (two) {
    if (
      two === 'git push'
      || two === 'git reset'
      || two === 'git clean'
      || two === 'npm publish'
      || two === 'pnpm publish'
      || two === 'yarn publish'
      || two === 'docker run'
      || two === 'docker exec'
      || two === 'docker rm'
      || two === 'docker rmi'
    ) {
      return null
    }
    if (SANDBOX_SAFE_TWO_TOKEN_FAMILIES.has(two)) {
      return { familyKey: `cmd:${two}`, displayLabel: two, category: 'command' }
    }
    // For other non-blacklisted dev CLI subcommands (e.g. `pytest`, `vitest`, `swift test`, `flutter test`),
    // only allow safe read/test/build/lint subcommands or known safe single binaries.
    if (SANDBOX_SAFE_SINGLE_BINARIES.has(bin)) {
      return { familyKey: `cmd:${bin}`, displayLabel: bin, category: 'command' }
    }
    if (/^(?:test|check|lint|fmt|format|build|compile|typecheck|status|diff|log|list|ls|show|version|help|info|verify)$/i.test(second)) {
      return { familyKey: `cmd:${two}`, displayLabel: two, category: 'command' }
    }
    return null
  }

  if (SANDBOX_SAFE_SINGLE_BINARIES.has(bin)) {
    return { familyKey: `cmd:${bin}`, displayLabel: bin, category: 'command' }
  }
  return null
}

/**
 * Determine whether a tool call is strictly safe for automatic approval in `sandbox_auto` mode.
 */
export function isSafeForSandboxAuto({
  kind = '',
  toolName = '',
  acpKind = '',
  commandLine = '',
  targetPath = '',
  cwd = '',
  confinedWorkspaceRoot = '',
} = {}) {
  if (isQuestionInteraction({ kind, toolName })) return false
  if (targetPath && isSensitivePath(targetPath)) return false

  const cleanConfined = String(confinedWorkspaceRoot || '').trim()
  if (cleanConfined) {
    if (targetPath && (isConfinedForbiddenPath(targetPath) || !isPathInsideWorkspace(targetPath, cleanConfined))) {
      return false
    }
    if (cwd && !isPathInsideWorkspace(cwd, cleanConfined)) {
      return false
    }
  }

  const cleanTool = String(toolName || '').trim().toLowerCase()
  const cleanKind = String(acpKind || '').trim().toLowerCase()

  if (cleanKind === 'delete' || cleanKind === 'fetch') return false

  if (!isCommandTool({ toolName: cleanTool, acpKind: cleanKind, commandLine })) {
    if (SAFE_READ_TOOLS.has(cleanTool) || cleanKind === 'read' || cleanKind === 'search' || cleanKind === 'think') {
      if (cleanConfined) {
        if (cleanKind === 'think') return true
        // Fail closed when confined to a member workspace: never auto-approve read/search tools without a verified targetPath
        if (!targetPath) return false
        return isPathInsideWorkspace(targetPath, cleanConfined) && !isConfinedForbiddenPath(targetPath)
      }
      return !targetPath || !isSensitivePath(targetPath)
    }
    if (SAFE_WORKSPACE_EDIT_TOOLS.has(cleanTool) || cleanKind === 'edit') {
      if (cleanConfined) {
        // Fail closed when confined to a member workspace: never auto-approve edit tools without a verified targetPath
        if (!targetPath) return false
        return isPathInsideWorkspace(targetPath, cleanConfined) && !isConfinedForbiddenPath(targetPath)
      }
      // If targetPath is known, require workspace containment (or non-sensitive relative path)
      if (targetPath && cwd) {
        return isPathInsideWorkspace(targetPath, cwd)
      }
      return !isSensitivePath(targetPath)
    }
    return false
  }

  // Command execution check
  const rawCmd = String(commandLine || '').trim()
  if (!rawCmd || isHighRiskCommand(rawCmd)) return false

  const { command: innerCmd, cdUnsafe } = unwrapSafeLeadingCd(rawCmd, cleanConfined || cwd)
  if (cdUnsafe || hasUnsafeShellMetachars(innerCmd)) return false

  const tokens = stripSimpleEnvAssignments(innerCmd)
  if (tokens.length === 0) return false
  const bin = basename(tokens[0]).toLowerCase()
  const second = String(tokens[1] || '').toLowerCase()
  const third = String(tokens[2] || '').toLowerCase()

  if (HIGH_RISK_BINARIES.has(bin) || NETWORK_OR_EXFIL_BINARIES.has(bin)) return false

  // Reject any path argument clearly escaping to sensitive system locations
  for (const tok of tokens.slice(1)) {
    if (isSensitivePath(tok)) return false
  }
  if (cleanConfined) {
    if (hasLeadingEnvAssignment(innerCmd)) return false
    const parsedConfined = tokenizeConfinedCommand(innerCmd)
    if (!parsedConfined.ok) return false
    const cTokens = parsedConfined.tokens
    const cBin = basename(cTokens[0]).toLowerCase()
    const cSecond = String(cTokens[1] || '').toLowerCase()
    if (
      HIGH_RISK_BINARIES.has(cBin) ||
      NETWORK_OR_EXFIL_BINARIES.has(cBin) ||
      CONFINED_HARD_DENIED_BINARIES.has(cBin) ||
      hasUnsafeConfinedFlags(cBin, cTokens) ||
      !areCommandArgsConfinedToRoot(cTokens, cwd, cleanConfined)
    ) {
      return false
    }
    // In confined shared-member sessions (without OS-level sandbox), ONLY auto-approve safe read-only / basic utilities,
    // NEVER unsandboxed code/test/build runners (node/npm/python/make/cargo/go/npx).
    if (CONFINED_SAFE_SINGLE_BINARIES.has(cBin)) return true
    if (cSecond && CONFINED_SAFE_TWO_TOKEN_FAMILIES.has(`${cBin} ${cSecond}`)) return true
    return false
  }

  if (SANDBOX_SAFE_SINGLE_BINARIES.has(bin)) return true
  if (bin === 'node' && (second === '--test' || second === '--check' || second === '-v' || second === '--version')) return true
  if ((bin === 'python3' || bin === 'python') && second === '-m' && SANDBOX_SAFE_PYTHON_MODULES.has(third)) return true
  if ((bin === 'npm' || bin === 'pnpm' || bin === 'yarn' || bin === 'bun') && second === 'run' && third) {
    return !/^(?:publish|deploy|release|destroy|drop|reset|clean|wipe)/i.test(third)
  }
  if (bin === 'npx' && second && SANDBOX_SAFE_NPX_TOOLS.has(basename(second))) return true
  if (second && SANDBOX_SAFE_TWO_TOKEN_FAMILIES.has(`${bin} ${second}`)) return true

  return false
}

const RELAY_SAFE_GIT_SUBCOMMANDS = new Set([
  'status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'add', 'commit', 'fetch', 'pull', 'checkout', 'switch', 'stash',
])

const MAX_RELAY_SAFE_CHAIN_SEGMENTS = 6

function hasUnsafeMetacharsAllowingQuotedParens(cmdStr) {
  if (/[`$\r\n]/.test(cmdStr)) return true
  let quote = ''
  for (let i = 0; i < cmdStr.length; i += 1) {
    const ch = cmdStr[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cmdStr.length) {
        i += 1
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/[;&|<>()]/.test(ch)) return true
  }
  return Boolean(quote) // unclosed quote is unsafe
}

/**
 * Splits a shell command strictly on unquoted `&&` operators into bounded segments.
 * Rejects command substitution, newlines, unclosed quotes, standalone `&`, `;`, `|`, `<`, `>`, `(`, `)`,
 * empty segments, or chains longer than MAX_RELAY_SAFE_CHAIN_SEGMENTS.
 */
function splitSafeAndChain(cmdStr) {
  const s = String(cmdStr || '').trim()
  if (!s || /[`$\r\n]/.test(s)) return null
  const segments = []
  let quote = ''
  let start = 0
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < s.length) {
        i += 1
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '&') {
      if (s[i + 1] === '&') {
        const seg = s.slice(start, i).trim()
        if (!seg) return null
        segments.push(seg)
        if (segments.length >= MAX_RELAY_SAFE_CHAIN_SEGMENTS) return null
        i += 1
        start = i + 1
        continue
      }
      return null // single `&` backgrounding is unsafe
    }
    if (/[;|<>()]/.test(ch)) return null
  }
  if (quote) return null
  const tail = s.slice(start).trim()
  if (!tail) return null
  segments.push(tail)
  return segments.length <= MAX_RELAY_SAFE_CHAIN_SEGMENTS ? segments : null
}

function unquoteSimpleShellToken(tok) {
  const s = String(tok || '').trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1)
  }
  return s
}

function isSingleCommandSafeForRelayIsolatedAuto({
  kind = '',
  toolName = '',
  acpKind = '',
  segmentCmd = '',
  targetPath = '',
  cwd = '',
  cleanRoot = '',
} = {}) {
  const rawSeg = String(segmentCmd || '').trim()
  if (!rawSeg || isHighRiskCommand(rawSeg)) return false

  // Reuse core sandbox_auto rules (reads, workspace edits, npm test/build, node --test, git status/diff, etc.)
  if (
    isSafeForSandboxAuto({
      kind,
      toolName,
      acpKind,
      commandLine: rawSeg,
      targetPath,
      cwd: cwd || cleanRoot,
      confinedWorkspaceRoot: '',
    })
  ) {
    return true
  }

  const { command: innerCmd, cdUnsafe } = unwrapSafeLeadingCd(rawSeg, cleanRoot)
  if (cdUnsafe) return false
  const strictlySafeMeta = !hasUnsafeShellMetachars(innerCmd)
  const quotedSafeMeta = strictlySafeMeta || !hasUnsafeMetacharsAllowingQuotedParens(innerCmd)
  if (!quotedSafeMeta) return false

  const tokens = stripSimpleEnvAssignments(innerCmd)
  if (tokens.length === 0) return false
  const bin = basename(tokens[0]).toLowerCase()
  const second = String(tokens[1] || '').toLowerCase()

  if (HIGH_RISK_BINARIES.has(bin) || NETWORK_OR_EXFIL_BINARIES.has(bin)) return false
  for (const tok of tokens.slice(1)) {
    if (isSensitivePath(tok)) return false
  }

  // 1. Safe local git workflow inside isolated relay branch (never push, never force, never touch main/master!)
  if (bin === 'git' && RELAY_SAFE_GIT_SUBCOMMANDS.has(second)) {
    // Only `git commit` may carry quoted parens like `fix(i18n): ...`; all other git subcommands require strict metachar check.
    if (second !== 'commit' && !strictlySafeMeta) return false
    if (/(?:^|\s)(?:--force|-f|--hard|--delete|-D)(?:\s|$)/.test(innerCmd)) return false
    if (second === 'checkout' || second === 'switch') {
      if (/\b(?:main|master|production|develop)\b/i.test(innerCmd)) return false
    }
    return true
  }

  // All non-git-commit commands require strictly zero shell metacharacters
  if (!strictlySafeMeta) return false

  // 2. Built-in headless Chrome recorder (`node .../relay-recorder.mjs ...`)
  if (bin === 'node' && tokens[1] && /(?:^|[\\/])relay-recorder\.mjs$/i.test(tokens[1])) {
    return true
  }

  // 3. Direct local node_modules test/build binaries strictly inside relayIsolatedRoot (`./node_modules/.bin/vite|tsc|vitest|eslint|playwright`)
  if (
    /^\.\/node_modules\/\.bin\/(?:vite|tsc|vitest|eslint|playwright|tsx)$/i.test(tokens[0]) &&
    !/(?:publish|deploy|release)/i.test(innerCmd)
  ) {
    return true
  }

  return false
}

/**
 * Strictly scoped auto-approval evaluator for Owner/Admin Native Relay sessions
 * running inside an isolated worktree (`~/relay-worktrees/...` or `~/relay-workspaces/...`).
 * NEVER applies to shared-member confined workspaces or normal non-relay sessions.
 * Allows local tests/builds, workspace-scoped edits, local git add/commit/fetch (including safe `&&`
 * chains where EVERY segment is individually verified safe), and built-in `relay-recorder.mjs` —
 * while strictly blocking questions, high-risk commands, `git push`, sensitive paths, and any path
 * escaping `relayIsolatedRoot`.
 */
export function isSafeForRelayIsolatedAuto({
  kind = '',
  toolName = '',
  acpKind = '',
  commandLine = '',
  targetPath = '',
  cwd = '',
  relayIsolatedRoot = '',
  confinedWorkspaceRoot = '',
} = {}) {
  const cleanRoot = String(relayIsolatedRoot || '').trim()
  if (!cleanRoot || confinedWorkspaceRoot) return false
  if (isQuestionInteraction({ kind, toolName })) return false
  if (targetPath && isSensitivePath(targetPath)) return false
  if (targetPath && !isPathInsideWorkspace(targetPath, cleanRoot)) return false
  if (cwd && !isPathInsideWorkspace(cwd, cleanRoot)) return false

  // Reuse core sandbox_auto rules directly for non-command tools (e.g., workspace file reads/edits) and single commands
  if (
    isSafeForSandboxAuto({
      kind,
      toolName,
      acpKind,
      commandLine,
      targetPath,
      cwd: cwd || cleanRoot,
      confinedWorkspaceRoot: '',
    })
  ) {
    return true
  }

  // Additional strictly safe command checks ONLY inside isolated relay worktrees
  if (!isCommandTool({ toolName, acpKind, commandLine })) return false
  const rawCmd = String(commandLine || '').trim()
  if (!rawCmd || isHighRiskCommand(rawCmd)) return false

  // Split safely on unquoted `&&` so standard relay commands like
  // `git add -A && git commit -m "..."` or `GIT_TERMINAL_PROMPT=0 git fetch origin && git checkout relay/x && git pull --ff-only`
  // are evaluated segment-by-segment, rejecting the entire chain if ANY single segment is unsafe.
  const segments = splitSafeAndChain(rawCmd)
  if (!segments || segments.length === 0) return false

  let currentCwd = cwd || cleanRoot
  for (const seg of segments) {
    const cdMatch = /^cd\s+(.+)$/i.exec(seg)
    if (cdMatch) {
      const rawDir = unquoteSimpleShellToken(cdMatch[1])
      if (!rawDir || isSensitivePath(rawDir) || hasUnsafeShellMetachars(rawDir)) return false
      const resolvedDir = isAbsolute(rawDir) ? resolve(rawDir) : resolve(currentCwd, rawDir)
      if (!isPathInsideWorkspace(resolvedDir, cleanRoot)) return false
      currentCwd = resolvedDir
      continue
    }
    if (
      !isSingleCommandSafeForRelayIsolatedAuto({
        kind,
        toolName,
        acpKind,
        segmentCmd: seg,
        targetPath,
        cwd: currentCwd,
        cleanRoot,
      })
    ) {
      return false
    }
  }

  return true
}

export function loadRelaySafeRootsSync(dshHome = '', { now = Date.now(), homeDir = undefined } = {}) {
  const dir = String(dshHome || '').trim()
  if (!dir) return []
  const filePath = join(resolve(dir), RELAY_SAFE_ROOTS_FILENAME)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    return items
      .filter(it => {
        if (!it || typeof it !== 'object') return false
        const root = String(it.relayIsolatedRoot || '').trim()
        const regAt = Number(it.registeredAt || 0)
        if (!root || !isIsolatedRelayWorkspacePath(root, homeDir)) return false
        if (regAt > 0 && now - regAt > RELAY_SAFE_ROOT_TTL_MS) return false
        return true
      })
      .map(it => ({
        relayIsolatedRoot: resolve(String(it.relayIsolatedRoot).trim()),
        relayId: String(it.relayId || ''),
        registeredAt: Number(it.registeredAt || now),
      }))
  } catch {
    return []
  }
}

export function saveRelaySafeRootsSync(dshHome = '', entries = [], { now = Date.now(), homeDir = undefined } = {}) {
  const dir = String(dshHome || '').trim()
  if (!dir) return false
  try {
    const resolvedDir = resolve(dir)
    mkdirSync(resolvedDir, { recursive: true })
    const cleanItems = []
    const seen = new Set()
    for (const it of Array.isArray(entries) ? entries : []) {
      const root = String(it?.relayIsolatedRoot || '').trim()
      if (!root || !isIsolatedRelayWorkspacePath(root, homeDir)) continue
      const regAt = Number(it?.registeredAt || now)
      if (now - regAt > RELAY_SAFE_ROOT_TTL_MS) continue
      const norm = resolve(root)
      if (seen.has(norm)) continue
      seen.add(norm)
      cleanItems.push({
        relayIsolatedRoot: norm,
        relayId: String(it?.relayId || ''),
        registeredAt: regAt,
      })
    }
    const targetPath = join(resolvedDir, RELAY_SAFE_ROOTS_FILENAME)
    const tmpPath = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
    writeFileSync(tmpPath, JSON.stringify({ updatedAt: now, items: cleanItems.slice(-64) }, null, 2), { mode: 0o600 })
    renameSync(tmpPath, targetPath)
    try { chmodSync(targetPath, 0o600) } catch { }
    return true
  } catch {
    return false
  }
}

export function matchRelaySafeRootForCwd(entries = [], cwd = '', { homeDir = undefined } = {}) {
  const cleanCwd = String(cwd || '').trim()
  if (!cleanCwd || !Array.isArray(entries) || entries.length === 0) return ''
  for (const it of entries) {
    const root = String(it?.relayIsolatedRoot || '').trim()
    if (!root || !isIsolatedRelayWorkspacePath(root, homeDir)) continue
    if (isPathInsideWorkspace(cleanCwd, root)) {
      return root
    }
  }
  return ''
}

export function resolveEffectivePolicy(policy = null, { harness = '', conversationId = '' } = {}) {
  const safe = sanitizePermissionPolicy(policy)
  const normHarness = normalizeHarnessKey(harness)
  const convKey = normalizeConversationKey(conversationId, normHarness)
  const rawConvKey = String(conversationId || '').trim()

  const convEntry = (convKey && safe.conversations[convKey])
    || (rawConvKey && safe.conversations[rawConvKey])
    || null

  const hostDefault = safe.defaultMode || 'strict'
  const harnessMode = normHarness && safe.harnesses[normHarness] ? safe.harnesses[normHarness] : null
  const conversationMode = convEntry?.mode && VALID_PERMISSION_MODES.has(convEntry.mode) ? convEntry.mode : null
  const alwaysAllowFamilies = Array.isArray(convEntry?.alwaysAllowFamilies) ? [...convEntry.alwaysAllowFamilies] : []

  let mode = hostDefault
  let source = 'default'
  if (harnessMode) {
    mode = harnessMode
    source = 'harness'
  }
  if (conversationMode) {
    mode = conversationMode
    source = 'conversation'
  }

  return {
    mode,
    source,
    hostDefault,
    harnessMode,
    conversationMode,
    alwaysAllowFamilies,
    harness: normHarness,
    conversationKey: convKey || rawConvKey,
  }
}

export function evaluateApprovalWithPolicy(policy = null, request = {}) {
  const safePolicy = sanitizePermissionPolicy(policy)
  const confinedWorkspaceRoot = String(request.confinedWorkspaceRoot || safePolicy.confinedWorkspaceRoot || '').trim()
  const effective = resolveEffectivePolicy(safePolicy, {
    harness: request.harness,
    conversationId: request.conversationId || request.agentId || '',
  })
  // Shared-member confined policies NEVER allow `turbo` bypass
  const effectiveMode = confinedWorkspaceRoot && effective.mode === 'turbo' ? 'sandbox_auto' : effective.mode
  const isQuestion = isQuestionInteraction(request)
  const rawCmdLine = String(request.commandLine || request.command || '').trim()
  const highRisk = !isQuestion && (isHighRiskCommand(rawCmdLine) || isSensitivePath(request.targetPath || ''))
  const confinedRequest = confinedWorkspaceRoot ? { ...request, confinedWorkspaceRoot } : request

  let commandEscapesConfined = false
  if (confinedWorkspaceRoot && !isQuestion && isCommandTool({
    toolName: request.toolName,
    acpKind: request.acpKind,
    commandLine: rawCmdLine,
  })) {
    if (rawCmdLine) {
      const { command: innerCmd, cdUnsafe } = unwrapSafeLeadingCd(rawCmdLine, confinedWorkspaceRoot)
      const parsedConfined = tokenizeConfinedCommand(innerCmd)
      const tokens = parsedConfined.ok ? parsedConfined.tokens : []
      const bin = tokens.length > 0 ? basename(tokens[0]).toLowerCase() : ''
      if (
        cdUnsafe ||
        hasUnsafeShellMetachars(innerCmd) ||
        hasLeadingEnvAssignment(innerCmd) ||
        !parsedConfined.ok ||
        HIGH_RISK_BINARIES.has(bin) ||
        NETWORK_OR_EXFIL_BINARIES.has(bin) ||
        CONFINED_HARD_DENIED_BINARIES.has(bin) ||
        hasUnsafeConfinedFlags(bin, tokens) ||
        !areCommandArgsConfinedToRoot(tokens, request.cwd || confinedWorkspaceRoot, confinedWorkspaceRoot)
      ) {
        commandEscapesConfined = true
      }
    }
  }

  const escapesConfinedRoot = Boolean(
    confinedWorkspaceRoot &&
    !isQuestion &&
    (commandEscapesConfined ||
      (request.targetPath && (isConfinedForbiddenPath(request.targetPath) || !isPathInsideWorkspace(request.targetPath, confinedWorkspaceRoot))) ||
      (request.cwd && !isPathInsideWorkspace(request.cwd, confinedWorkspaceRoot))),
  )
  const hardDenied = Boolean(confinedWorkspaceRoot && !isQuestion && (highRisk || escapesConfinedRoot))
  const candidate = isQuestion || highRisk || escapesConfinedRoot ? null : extractAlwaysAllowCandidate(request)

  if (isQuestion) {
    return {
      autoApprove: false,
      autoReason: '',
      effectiveMode,
      source: effective.source,
      isQuestion: true,
      isHighRisk: false,
      hardDenied: false,
      alwaysAllowCandidate: null,
    }
  }

  if (hardDenied) {
    return {
      autoApprove: false,
      autoReason: '',
      effectiveMode,
      source: 'confined_hard_deny',
      isQuestion: false,
      isHighRisk: true,
      hardDenied: true,
      alwaysAllowCandidate: null,
    }
  }

  if (effectiveMode === 'turbo') {
    return {
      autoApprove: true,
      autoReason: 'turbo',
      effectiveMode,
      source: effective.source,
      isQuestion: false,
      isHighRisk: highRisk,
      hardDenied: false,
      alwaysAllowCandidate: candidate,
    }
  }

  if (candidate && effective.alwaysAllowFamilies.includes(candidate.familyKey)) {
    return {
      autoApprove: true,
      autoReason: 'conversation_always_allow',
      effectiveMode,
      source: 'conversation_always_allow',
      isQuestion: false,
      isHighRisk: false,
      hardDenied: false,
      alwaysAllowCandidate: candidate,
    }
  }

  if (effectiveMode === 'sandbox_auto' && isSafeForSandboxAuto(confinedRequest)) {
    return {
      autoApprove: true,
      autoReason: 'sandbox_auto',
      effectiveMode,
      source: effective.source,
      isQuestion: false,
      isHighRisk: false,
      hardDenied: false,
      alwaysAllowCandidate: candidate,
    }
  }

  if (!confinedWorkspaceRoot && request.relayIsolatedRoot && isSafeForRelayIsolatedAuto(request)) {
    return {
      autoApprove: true,
      autoReason: 'relay_isolated_safe',
      effectiveMode: 'relay_isolated_safe',
      source: 'relay_isolated_safe',
      isQuestion: false,
      isHighRisk: false,
      hardDenied: false,
      alwaysAllowCandidate: candidate,
    }
  }

  return {
    autoApprove: false,
    autoReason: '',
    effectiveMode,
    source: effective.source,
    isQuestion: false,
    isHighRisk: highRisk,
    hardDenied: false,
    alwaysAllowCandidate: candidate,
  }
}

export function hasNativeAlwaysAllowOption(options = []) {
  if (!Array.isArray(options) || options.length === 0) return false
  return options.some(opt => {
    const kind = String(opt?.kind || '').toLowerCase()
    const id = String(opt?.optionId || opt?.id || '').toLowerCase()
    const label = String(opt?.label || opt?.name || (typeof opt === 'string' ? opt : '')).toLowerCase()
    return (
      kind.includes('allow_always')
      || id.includes('allow_always')
      || id.includes('always')
      || id.includes('session')
      || label.includes('always')
      || label.includes('始终允许')
      || label.includes('本会话')
      || label.includes('本对话')
    )
  })
}

/**
 * Inject PocketAgents' universal "本对话始终允许「...」同类命令" option at index 2 (right before Deny)
 * when the native adapter did not provide an Always-Allow option and the candidate passed the safety firewall.
 */
export function buildEnhancedApprovalOptions(rawOptions = [], alwaysAllowCandidate = null) {
  const normalized = (Array.isArray(rawOptions) ? rawOptions : []).map((opt, idx) => ({
    index: idx + 1,
    optionId: String(opt?.optionId || opt?.id || `opt_${idx + 1}`),
    kind: String(opt?.kind || '').trim(),
    label: String(opt?.label || opt?.name || opt?.optionId || `选项 ${idx + 1}`).trim(),
    ...(opt?.isSyntheticAlways ? { isSyntheticAlways: true } : {}),
    ...(opt?.familyKey ? { familyKey: opt.familyKey } : {}),
    ...(opt?.displayLabel ? { displayLabel: opt.displayLabel } : {}),
  }))

  if (!alwaysAllowCandidate || hasNativeAlwaysAllowOption(normalized)) {
    return {
      rawOptions: normalized,
      displayOptions: normalized.map(({ index, label, isSyntheticAlways, familyKey, displayLabel }) => ({
        index,
        label,
        ...(isSyntheticAlways ? { isSyntheticAlways: true, familyKey, displayLabel } : {}),
      })),
      injectedAlwaysOption: false,
    }
  }

  const syntheticOpt = {
    index: 2,
    optionId: SYNTHETIC_ALWAYS_OPTION_ID,
    kind: 'pocketagents_always_family',
    label: `本对话始终允许「${alwaysAllowCandidate.displayLabel}」同类命令`,
    isSyntheticAlways: true,
    familyKey: alwaysAllowCandidate.familyKey,
    displayLabel: alwaysAllowCandidate.displayLabel,
  }

  // Insert directly after the first allow option (index 1) so Deny cleanly shifts to index 3
  const nextRaw = normalized.length >= 1
    ? [normalized[0], syntheticOpt, ...normalized.slice(1)]
    : [syntheticOpt]
  const reindexed = nextRaw.map((opt, idx) => ({ ...opt, index: idx + 1 }))

  return {
    rawOptions: reindexed,
    displayOptions: reindexed.map(({ index, label, isSyntheticAlways, familyKey, displayLabel }) => ({
      index,
      label,
      ...(isSyntheticAlways ? { isSyntheticAlways: true, familyKey, displayLabel } : {}),
    })),
    injectedAlwaysOption: true,
  }
}

/**
 * Stateful, disk-persisted Host Permission Policy Store shared across HubAgent & all local harness adapters.
 */
export class HostPermissionPolicyStore {
  constructor({
    dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
    persist = true,
    logger = null,
    confinedWorkspaceRoot = '',
  } = {}) {
    this.dshHome = dshHome
    this.persist = persist
    this.logger = logger
    this.confinedWorkspaceRoot = confinedWorkspaceRoot ? resolve(confinedWorkspaceRoot) : ''
    this.policy = persist ? loadPermissionPolicySync(dshHome) : createEmptyPermissionPolicy(Date.now())
    if (this.confinedWorkspaceRoot && this.policy.confinedWorkspaceRoot !== this.confinedWorkspaceRoot) {
      this.policy.confinedWorkspaceRoot = this.confinedWorkspaceRoot
      if (this.persist && this.dshHome) this._save()
    }
    this.recentAutoApproved = []
  }

  getPolicy() {
    return this.policy
  }

  reloadFromDisk() {
    if (!this.persist) return this.policy
    this.policy = loadPermissionPolicySync(this.dshHome)
    if (this.confinedWorkspaceRoot) {
      this.policy.confinedWorkspaceRoot = this.confinedWorkspaceRoot
    }
    return this.policy
  }

  _save() {
    this.policy.updatedAt = Date.now()
    if (this.persist && this.dshHome) {
      try {
        this.policy = savePermissionPolicySync(this.policy, this.dshHome)
      } catch (err) {
        this.logger?.warn?.(`[dsh-feishu] Failed to persist permission-policy.json: ${err?.message || err}`)
      }
    }
    return this.policy
  }

  setHostDefaultMode(mode) {
    const clean = normalizePermissionMode(mode, { fallback: '' })
    if (!clean) return { ok: false, error: `无效的审批档位: ${mode}` }
    this.policy.defaultMode = clean
    this._save()
    return { ok: true, permissionPolicy: this.getPublicSnapshot() }
  }

  setHarnessMode(harness, mode) {
    const hk = normalizeHarnessKey(harness)
    if (!hk) return { ok: false, error: '缺少工具标识 (harness)' }
    const clean = normalizePermissionMode(mode, { allowInherit: true })
    if (clean === 'inherit') {
      delete this.policy.harnesses[hk]
    } else {
      this.policy.harnesses[hk] = clean
    }
    this._save()
    return { ok: true, permissionPolicy: this.getPublicSnapshot() }
  }

  setConversationMode(conversationId, mode, { harness = '' } = {}) {
    const key = normalizeConversationKey(conversationId, harness)
    if (!key) return { ok: false, error: '缺少对话标识 (conversationId)' }
    const clean = normalizePermissionMode(mode, { allowInherit: true })
    const existing = this.policy.conversations[key] || { alwaysAllowFamilies: [] }
    if (clean === 'inherit') {
      delete existing.mode
      if (!Array.isArray(existing.alwaysAllowFamilies) || existing.alwaysAllowFamilies.length === 0) {
        delete this.policy.conversations[key]
      } else {
        existing.updatedAt = Date.now()
        this.policy.conversations[key] = existing
      }
    } else {
      this.policy.conversations[key] = {
        ...existing,
        mode: clean,
        alwaysAllowFamilies: Array.isArray(existing.alwaysAllowFamilies) ? existing.alwaysAllowFamilies : [],
        updatedAt: Date.now(),
      }
    }
    this._save()
    return { ok: true, permissionPolicy: this.getPublicSnapshot() }
  }

  addConversationAlwaysAllow({ conversationId = '', harness = '', familyKey = '' } = {}) {
    const key = normalizeConversationKey(conversationId, harness)
    const cleanFam = String(familyKey || '').trim()
    if (!key || !cleanFam || cleanFam.length > 80) {
      return { ok: false, error: '无效的同类命令白名单标识' }
    }
    // Defense-in-depth: never persist high-risk families even if called directly
    if (cleanFam.startsWith('cmd:') && isHighRiskCommand(cleanFam.slice(4))) {
      return { ok: false, error: '高危命令禁止加入始终允许白名单' }
    }
    const existing = this.policy.conversations[key] || { alwaysAllowFamilies: [] }
    const list = Array.isArray(existing.alwaysAllowFamilies) ? [...existing.alwaysAllowFamilies] : []
    if (!list.includes(cleanFam)) {
      list.push(cleanFam)
      if (list.length > 24) list.shift()
    }
    this.policy.conversations[key] = {
      ...existing,
      alwaysAllowFamilies: list,
      updatedAt: Date.now(),
    }
    this._save()
    return { ok: true, familyKey: cleanFam, permissionPolicy: this.getPublicSnapshot() }
  }

  clearConversationAlwaysAllow({ conversationId = '', harness = '', familyKey = '' } = {}) {
    const key = normalizeConversationKey(conversationId, harness)
    if (!key) return { ok: false, error: '缺少对话标识' }
    const existing = this.policy.conversations[key]
    if (!existing) return { ok: true, permissionPolicy: this.getPublicSnapshot() }
    const cleanFam = String(familyKey || '').trim()
    if (cleanFam) {
      existing.alwaysAllowFamilies = (existing.alwaysAllowFamilies || []).filter(f => f !== cleanFam)
    } else {
      existing.alwaysAllowFamilies = []
    }
    if (!existing.mode && existing.alwaysAllowFamilies.length === 0) {
      delete this.policy.conversations[key]
    } else {
      existing.updatedAt = Date.now()
    }
    this._save()
    return { ok: true, permissionPolicy: this.getPublicSnapshot() }
  }

  applyCommand(cmd = {}) {
    const scope = String(cmd.scope || '').trim().toLowerCase()
    if (scope === 'host' || scope === 'default') {
      return this.setHostDefaultMode(cmd.mode)
    }
    if (scope === 'harness' || scope === 'tool') {
      return this.setHarnessMode(cmd.harness, cmd.mode)
    }
    if (scope === 'conversation' || scope === 'session') {
      return this.setConversationMode(cmd.conversationId || cmd.agentId, cmd.mode, { harness: cmd.harness })
    }
    if (scope === 'clear_always_allow') {
      return this.clearConversationAlwaysAllow({
        conversationId: cmd.conversationId || cmd.agentId,
        harness: cmd.harness,
        familyKey: cmd.familyKey,
      })
    }
    return { ok: false, error: `未知的权限设置范围: ${scope || 'empty'}` }
  }

  resolveEffectivePolicy({ harness = '', conversationId = '' } = {}) {
    return resolveEffectivePolicy(this.policy, { harness, conversationId })
  }

  evaluateApproval(request = {}) {
    return evaluateApprovalWithPolicy(this.policy, request)
  }

  recordAutoApproval({ harness = '', conversationId = '', toolName = '', commandLine = '', reason = '', mode = '' } = {}) {
    this.recentAutoApproved.unshift({
      at: Date.now(),
      harness: normalizeHarnessKey(harness),
      conversationId: String(conversationId || ''),
      toolName: String(toolName || '').slice(0, 48),
      summary: String(commandLine || toolName || '').slice(0, 120),
      reason: String(reason || ''),
      mode: String(mode || ''),
    })
    if (this.recentAutoApproved.length > 20) {
      this.recentAutoApproved.length = 20
    }
  }

  getPublicSnapshot() {
    return {
      version: PERMISSION_POLICY_VERSION,
      updatedAt: Number(this.policy.updatedAt || 0),
      defaultMode: this.policy.defaultMode || 'strict',
      harnesses: { ...(this.policy.harnesses || {}) },
      conversations: Object.fromEntries(
        Object.entries(this.policy.conversations || {}).map(([k, v]) => [
          k,
          {
            ...(v.mode ? { mode: v.mode } : {}),
            alwaysAllowFamilies: Array.isArray(v.alwaysAllowFamilies) ? [...v.alwaysAllowFamilies] : [],
            updatedAt: Number(v.updatedAt || 0),
          },
        ]),
      ),
      recentAutoApproved: this.recentAutoApproved.slice(0, 10),
    }
  }
}
