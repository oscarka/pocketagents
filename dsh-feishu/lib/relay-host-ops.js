/**
 * Host-side safe isolated workspace & built-in Headless Chrome recorder operations
 * for PocketAgents Native Multi-Host Relay.
 *
 * Security invariants:
 *  - Builder NEVER switches branch or alters dirty files in user's main repo directory;
 *    always isolates inside ~/relay-worktrees/<slug>.
 *  - Verifier auto-clone ONLY writes inside ~/relay-workspaces/<slug> with non-interactive git
 *    (GIT_TERMINAL_PROMPT=0, BatchMode=yes) so missing private-repo auth fails fast & cleanly.
 *  - Cleanup strictly refuses any path outside ~/relay-worktrees/ or ~/relay-workspaces/.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { findChromeBinary, findFfmpegBinary } from './relay-recorder.mjs'

const execFileAsync = promisify(execFile)
const RECORDER_SCRIPT_PATH = fileURLToPath(new URL('./relay-recorder.mjs', import.meta.url))

export function detectRelayHostEnv() {
  let chromeBin = ''
  let ffmpegBin = ''
  try {
    chromeBin = findChromeBinary() || ''
  } catch { }
  try {
    ffmpegBin = findFfmpegBinary() || ''
  } catch { }
  return {
    chromeBin,
    ffmpegBin,
    recorderScriptPath: fs.existsSync(RECORDER_SCRIPT_PATH) ? RECORDER_SCRIPT_PATH : '',
    nodeVersion: process.version || '',
    platform: process.platform || '',
  }
}

export function isIsolatedRelayWorkspacePath(candidatePath = '', homeDir = os.homedir()) {
  const { worktreesRoot, workspacesRoot } = getAllowedRoots(homeDir)
  return isPathStrictlyInside(candidatePath, worktreesRoot) || isPathStrictlyInside(candidatePath, workspacesRoot)
}

function sanitizeSlug(raw = '', fallback = 'repo') {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return s || fallback
}

function getAllowedRoots(homeDir = os.homedir()) {
  const home = path.resolve(homeDir || os.homedir())
  return {
    worktreesRoot: path.join(home, 'relay-worktrees'),
    workspacesRoot: path.join(home, 'relay-workspaces'),
  }
}

export function isPathStrictlyInside(candidatePath, allowedRoot) {
  if (!candidatePath || !allowedRoot) return false
  const resolvedRoot = path.resolve(allowedRoot)
  const resolvedCand = path.resolve(candidatePath)
  if (resolvedCand === resolvedRoot) return false
  const rel = path.relative(resolvedRoot, resolvedCand)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false
  // Also guard symlink escapes when target exists
  try {
    if (fs.existsSync(resolvedRoot) && fs.existsSync(resolvedCand)) {
      const realRoot = fs.realpathSync(resolvedRoot)
      const realCand = fs.realpathSync(resolvedCand)
      const realRel = path.relative(realRoot, realCand)
      if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) return false
    }
  } catch {
    return false
  }
  return true
}

function isSafeBranchName(branch = '') {
  const b = String(branch || '').trim()
  if (!b || b.length > 80) return false
  if (/^(main|master|HEAD|develop|production)$/i.test(b)) return false
  return /^[a-zA-Z0-9._/-]+$/.test(b) && !b.includes('..') && !b.startsWith('-')
}

function isSafeGitUrl(url = '') {
  const u = String(url || '').trim()
  if (!u || u.length > 400 || u.startsWith('-')) return false
  return (
    /^https?:\/\/[^\s]+$/i.test(u) ||
    /^git@[a-zA-Z0-9._-]+:[^\s]+$/.test(u) ||
    /^ssh:\/\/[^\s]+$/i.test(u) ||
    (path.isAbsolute(u) && fs.existsSync(u))
  )
}

async function runGit(args, { cwd = undefined, timeoutMs = 45_000, env = {} } = {}) {
  return await execFileAsync('git', args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=10',
      ...env,
    },
  })
}

export async function relayCheckGit({ cwd = '' } = {}) {
  const cleanCwd = path.resolve(String(cwd || '').trim())
  if (!cleanCwd || !fs.existsSync(cleanCwd)) {
    return {
      ok: true,
      exists: false,
      isGitRepo: false,
      hasGitRemote: false,
      gitRepoUrl: '',
      baseBranch: '',
      wasDirty: false,
    }
  }
  let repoRoot = ''
  try {
    const { stdout } = await runGit(['rev-parse', '--show-toplevel'], { cwd: cleanCwd, timeoutMs: 5000 })
    repoRoot = String(stdout || '').trim()
  } catch {
    return {
      ok: true,
      exists: true,
      isGitRepo: false,
      hasGitRemote: false,
      gitRepoUrl: '',
      baseBranch: '',
      wasDirty: false,
    }
  }
  let gitRepoUrl = ''
  try {
    const { stdout } = await runGit(['remote', 'get-url', 'origin'], { cwd: repoRoot, timeoutMs: 5000 })
    gitRepoUrl = String(stdout || '').trim()
  } catch {
    gitRepoUrl = ''
  }
  let baseBranch = 'main'
  try {
    const { stdout } = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: repoRoot, timeoutMs: 4000 })
    const cur = String(stdout || '').trim()
    if (cur) baseBranch = cur
  } catch {
    baseBranch = 'main'
  }
  let wasDirty = false
  try {
    const { stdout } = await runGit(['status', '--porcelain'], { cwd: repoRoot, timeoutMs: 5000 })
    wasDirty = Boolean(String(stdout || '').trim())
  } catch {
    wasDirty = false
  }
  return {
    ok: true,
    exists: true,
    isGitRepo: true,
    hasGitRemote: Boolean(gitRepoUrl),
    gitRepoUrl,
    baseBranch,
    wasDirty,
    repoRoot,
  }
}

export async function relayPrepareWorktree({
  cwd = '',
  branch = '',
  project = '',
  relayId = '',
  homeDir = os.homedir(),
} = {}) {
  const cleanCwd = path.resolve(String(cwd || '').trim())
  if (!cleanCwd || !fs.existsSync(cleanCwd)) {
    return { ok: false, error: `目录不存在：${cwd}` }
  }
  if (!isSafeBranchName(branch)) {
    return { ok: false, error: `非法独立分支名：${branch}` }
  }

  let repoRoot = ''
  try {
    const { stdout } = await runGit(['rev-parse', '--show-toplevel'], { cwd: cleanCwd, timeoutMs: 8000 })
    repoRoot = String(stdout || '').trim()
  } catch {
    return {
      ok: true,
      isGitRepo: false,
      hasGitRemote: false,
      gitRepoUrl: '',
      usedWorktree: false,
      worktreePath: cleanCwd,
      wasDirty: false,
      hostEnv: detectRelayHostEnv(),
    }
  }

  let gitRepoUrl = ''
  try {
    const { stdout } = await runGit(['remote', 'get-url', 'origin'], { cwd: repoRoot, timeoutMs: 8000 })
    gitRepoUrl = String(stdout || '').trim()
  } catch {
    gitRepoUrl = ''
  }

  let baseBranch = 'main'
  try {
    const { stdout } = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: repoRoot, timeoutMs: 5000 })
    const cur = String(stdout || '').trim()
    if (cur) baseBranch = cur
  } catch {
    baseBranch = 'main'
  }

  let wasDirty = false
  try {
    const { stdout } = await runGit(['status', '--porcelain'], { cwd: repoRoot, timeoutMs: 8000 })
    wasDirty = Boolean(String(stdout || '').trim())
  } catch {
    wasDirty = false
  }

  const { worktreesRoot } = getAllowedRoots(homeDir)
  fs.mkdirSync(worktreesRoot, { recursive: true, mode: 0o700 })
  const slug = sanitizeSlug(project || path.basename(repoRoot), 'repo')
  const tail = sanitizeSlug(String(relayId || '').slice(-6), String(Date.now()).slice(-6))
  const worktreePath = path.join(worktreesRoot, `${slug}-${tail}`)

  if (!isPathStrictlyInside(worktreePath, worktreesRoot)) {
    return { ok: false, error: 'worktree 路径越界，已拒绝创建' }
  }

  try {
    if (!fs.existsSync(worktreePath)) {
      await runGit(['worktree', 'add', '-B', branch, worktreePath, 'HEAD'], {
        cwd: repoRoot,
        timeoutMs: 25_000,
      })
    }
    return {
      ok: true,
      isGitRepo: true,
      hasGitRemote: Boolean(gitRepoUrl),
      gitRepoUrl,
      baseBranch,
      wasDirty,
      usedWorktree: true,
      worktreePath,
      repoRoot,
      supportsHostGitPush: true,
      hostEnv: detectRelayHostEnv(),
    }
  } catch (err) {
    return {
      ok: false,
      isGitRepo: true,
      hasGitRemote: Boolean(gitRepoUrl),
      gitRepoUrl,
      baseBranch,
      wasDirty,
      error: `创建隔离 git worktree 失败：${err?.stderr || err?.message || String(err)}`,
    }
  }
}

export async function relayPrepareVerifierWorkspace({
  gitRepoUrl = '',
  branch = '',
  targetDir = '',
  project = '',
  relayId = '',
  homeDir = os.homedir(),
} = {}) {
  const { workspacesRoot } = getAllowedRoots(homeDir)
  fs.mkdirSync(workspacesRoot, { recursive: true, mode: 0o700 })

  const slug = sanitizeSlug(project || 'repo', 'repo')
  const tail = sanitizeSlug(String(relayId || '').slice(-6), String(Date.now()).slice(-6))
  const resolvedTarget = targetDir && isPathStrictlyInside(targetDir, workspacesRoot)
    ? path.resolve(targetDir)
    : path.join(workspacesRoot, `${slug}-${tail}`)

  if (!isPathStrictlyInside(resolvedTarget, workspacesRoot)) {
    return { ok: false, error: '验收目录超出 ~/relay-workspaces 安全边界' }
  }

  if (!isSafeGitUrl(gitRepoUrl)) {
    return { ok: false, code: 'NO_GIT_REMOTE', error: '缺少有效 Git 仓库地址，无法自动拉取代码' }
  }

  const tryCloneAndCheckout = async repoUrl => {
    const gitDir = path.join(resolvedTarget, '.git')
    if (!fs.existsSync(gitDir)) {
      fs.mkdirSync(path.dirname(resolvedTarget), { recursive: true, mode: 0o700 })
      const isRemoteUrl = /^(https?:|ssh:|git@)/i.test(repoUrl)
      const cloneArgs = isRemoteUrl
        ? ['clone', '--no-single-branch', '--depth', '50', repoUrl, resolvedTarget]
        : ['clone', repoUrl, resolvedTarget]
      await runGit(cloneArgs, { timeoutMs: 60_000 })
    }
    if (branch && isSafeBranchName(branch)) {
      await runGit(['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], {
        cwd: resolvedTarget,
        timeoutMs: 30_000,
      })
      await runGit(['checkout', '-B', branch, `origin/${branch}`], { cwd: resolvedTarget, timeoutMs: 15_000 })
    }
  }

  try {
    await tryCloneAndCheckout(gitRepoUrl)
    return {
      ok: true,
      cwd: resolvedTarget,
      cloned: true,
      hostEnv: detectRelayHostEnv(),
    }
  } catch (err) {
    const errText = `${err?.stderr || ''} ${err?.message || ''}`.trim()
    const isAuthErr = /(permission denied|authentication failed|could not read username|repository not found|host key verification failed|terminal prompts disabled)/i.test(errText)
    // Public GitHub repo fallback: if Builder remote is SSH (git@github.com:owner/repo.git) and
    // Verifier Mac doesn't have SSH keys configured, try read-only HTTPS clone once automatically.
    const ghSshMatch = /^git@github\.com:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/i.exec(String(gitRepoUrl || '').trim())
    if (isAuthErr && ghSshMatch) {
      const httpsUrl = `https://github.com/${ghSshMatch[1]}.git`
      try {
        if (fs.existsSync(resolvedTarget) && isPathStrictlyInside(resolvedTarget, workspacesRoot)) {
          fs.rmSync(resolvedTarget, { recursive: true, force: true })
        }
        await tryCloneAndCheckout(httpsUrl)
        return {
          ok: true,
          cwd: resolvedTarget,
          cloned: true,
          usedHttpsFallback: true,
          hostEnv: detectRelayHostEnv(),
        }
      } catch {
        // Fall through to structured GIT_AUTH_REQUIRED error below
      }
    }
    if (isAuthErr) {
      return {
        ok: false,
        code: 'GIT_AUTH_REQUIRED',
        error: '验收电脑无权限拉取该私有仓库（请先在验收电脑执行一次 gh auth login 或配置 SSH 密钥）',
        detail: errText.slice(0, 300),
      }
    }
    return {
      ok: false,
      code: 'GIT_CLONE_FAILED',
      error: `验收机拉取代码失败：${errText.slice(0, 260)}`,
    }
  }
}

export async function relayCleanupWorkspace({
  targetPath = '',
  repoCwd = '',
  kind = 'clone',
  homeDir = os.homedir(),
} = {}) {
  const cleanTarget = path.resolve(String(targetPath || '').trim())
  const { worktreesRoot, workspacesRoot } = getAllowedRoots(homeDir)
  const inWorktrees = isPathStrictlyInside(cleanTarget, worktreesRoot)
  const inWorkspaces = isPathStrictlyInside(cleanTarget, workspacesRoot)
  if (!inWorktrees && !inWorkspaces) {
    return {
      ok: false,
      code: 'CLEANUP_PATH_FORBIDDEN',
      error: '安全拦截：只允许清理 ~/relay-worktrees/ 或 ~/relay-workspaces/ 内的隔离副本目录',
    }
  }
  if (!fs.existsSync(cleanTarget)) {
    return { ok: true, alreadyRemoved: true }
  }
  try {
    if ((kind === 'worktree' || inWorktrees) && repoCwd && fs.existsSync(repoCwd)) {
      try {
        await runGit(['worktree', 'remove', '--force', cleanTarget], { cwd: repoCwd, timeoutMs: 15_000 })
        await runGit(['worktree', 'prune'], { cwd: repoCwd, timeoutMs: 10_000 })
        return { ok: true, removed: cleanTarget, method: 'git-worktree-remove' }
      } catch {
        // Fallback to rmSync + prune below
      }
    }
    fs.rmSync(cleanTarget, { recursive: true, force: true })
    if ((kind === 'worktree' || inWorktrees) && repoCwd && fs.existsSync(repoCwd)) {
      try {
        await runGit(['worktree', 'prune'], { cwd: repoCwd, timeoutMs: 10_000 })
      } catch {
        // ignore prune error
      }
    }
    return { ok: true, removed: cleanTarget, method: 'rm' }
  } catch (err) {
    return { ok: false, error: `清理目录失败：${err?.message || String(err)}` }
  }
}

export async function relayPushBranch({
  cwd = '',
  branch = '',
  homeDir = os.homedir(),
} = {}) {
  const cleanCwd = path.resolve(String(cwd || '').trim())
  const cleanBranch = String(branch || '').trim()
  if (!cleanCwd || !fs.existsSync(cleanCwd)) {
    return { ok: false, code: 'CWD_MISSING', error: `推送目录不存在：${cwd}` }
  }
  if (!isSafeBranchName(cleanBranch)) {
    return { ok: false, code: 'GIT_BRANCH_FORBIDDEN', error: `安全拦截：禁止后台推送主干或非法分支（${cleanBranch}）` }
  }
  // Confirm repo has origin remote and fetch HEAD sha
  let repoRoot = ''
  try {
    const { stdout } = await runGit(['rev-parse', '--show-toplevel'], { cwd: cleanCwd, timeoutMs: 8000 })
    repoRoot = String(stdout || '').trim()
  } catch {
    return { ok: false, code: 'NOT_A_GIT_REPO', error: '当前目录不是有效 Git 仓库，无法推送分支' }
  }
  // Safety: never push from outside an isolated worktree unless the checked-out branch explicitly matches cleanBranch
  let headBranch = ''
  let commitSha = ''
  try {
    const { stdout: bOut } = await runGit(['symbolic-ref', '--short', 'HEAD'], { cwd: repoRoot, timeoutMs: 5000 })
    headBranch = String(bOut || '').trim()
    const { stdout: sOut } = await runGit(['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, timeoutMs: 5000 })
    commitSha = String(sOut || '').trim()
  } catch {
    headBranch = ''
  }
  if (headBranch && headBranch !== cleanBranch) {
    return {
      ok: false,
      code: 'BRANCH_MISMATCH',
      error: `当前检出分支（${headBranch}）与预期接力分支（${cleanBranch}）不一致，已拒绝推送`,
    }
  }
  if (!isIsolatedRelayWorkspacePath(repoRoot, homeDir) && !headBranch) {
    return {
      ok: false,
      code: 'UNSAFE_PUSH_DIR',
      error: '非隔离目录且无法确认分支名，已拒绝后台推送',
    }
  }
  try {
    const { stderr } = await runGit(['push', '-u', 'origin', cleanBranch], {
      cwd: repoRoot,
      timeoutMs: 40_000,
    })
    const alreadyUpToDate = /everything up-to-date/i.test(String(stderr || ''))
    return {
      ok: true,
      branch: cleanBranch,
      commitSha,
      alreadyUpToDate,
    }
  } catch (err) {
    const errText = `${err?.stderr || ''} ${err?.message || ''}`.trim()
    const isAuth = /(permission denied|authentication failed|could not read username|repository not found|host key verification failed|terminal prompts disabled)/i.test(errText)
    return {
      ok: false,
      code: isAuth ? 'GIT_AUTH_REQUIRED' : 'GIT_PUSH_FAILED',
      error: isAuth
        ? '开发机缺少推送权限（请检查 SSH 密钥或 gh auth login）'
        : `推送分支 ${cleanBranch} 失败：${errText.slice(0, 240)}`,
    }
  }
}

export async function relayRecordUi(options = {}) {
  if (typeof globalThis.WebSocket !== 'function') {
    return {
      ok: false,
      code: 'NODE_WEBSOCKET_UNAVAILABLE',
      error: '当前主机 Node 版本不支持内置 WebSocket 录屏（建议 Node >= 22），请改用截图或单测验收',
    }
  }
  try {
    const mod = await import('./relay-recorder.mjs')
    return await mod.recordUiSession(options)
  } catch (err) {
    return {
      ok: false,
      code: 'RECORDER_FAILED',
      error: `录屏器运行失败：${err?.message || String(err)}`,
    }
  }
}
