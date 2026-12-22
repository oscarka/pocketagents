#!/usr/bin/env node
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const REPO_ROOT = resolve(__dirname, '..')
const BUNDLE_NAME = '@local/dsh-feishu'
const DEFAULT_DESKTOP_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']

function expandHomePath(p = '') {
  const raw = String(p || '').trim()
  if (!raw) return raw
  if (raw === '~') return homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return join(homedir(), raw.slice(2))
  }
  return raw
}

function safeRealpath(p) {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

export function isEphemeralPluginPath(targetPath = '') {
  const normalized = String(targetPath || '').replace(/\\/g, '/')
  return /(?:^|\/)(?:_npx|_cacache|\.pnpm-store|pnpm\/dlx|yarn\/dlx|dlx-[^/]+|bunx-[^/]+)(?:\/|$)/i.test(
    normalized,
  )
}

export function findPermanentPluginDir(dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  const resolvedHome = resolve(expandHomePath(dshHome))
  const candidates = [
    join(resolvedHome, 'remotecontrol', 'dsh-feishu'),
    join(resolvedHome, 'pocketagents', 'dsh-feishu'),
    join(resolvedHome, 'deepseekharness-remote', 'dsh-feishu'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'package.json')) && !isEphemeralPluginPath(dir)) {
      return dir
    }
  }
  return ''
}

export function isDshDesktopBridgeRegistered({
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  pluginDir = join(REPO_ROOT, 'dsh-feishu'),
  profileName = 'desktop',
} = {}) {
  try {
    const resolvedHome = resolve(expandHomePath(dshHome))
    const profileDir = join(resolvedHome, 'profiles', profileName)
    const manifestPath = join(profileDir, 'package.json')
    if (!existsSync(manifestPath)) return false
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
    if (bundles.includes('pocketagents')) return true
    if (!bundles.includes(BUNDLE_NAME)) return false
    const linkPath = join(profileDir, 'node_modules', '@local', 'dsh-feishu')
    if (!existsSync(linkPath)) return false
    if (pluginDir) {
      const resolvedPluginDir = resolve(expandHomePath(pluginDir))
      // Never treat an existing valid permanent registration as invalid just because the caller
      // is running transiently from an ephemeral npx/dlx cache directory.
      if (isEphemeralPluginPath(resolvedPluginDir)) {
        return true
      }
      const currentDep = String(manifest?.dependencies?.[BUNDLE_NAME] || '').trim()
      if (!currentDep) return false
      const currentReal = safeRealpath(linkPath)
      const desiredReal = safeRealpath(resolvedPluginDir)
      if (currentReal !== desiredReal) return false
      const depTarget = currentDep.startsWith('link:') ? currentDep.slice(5) : currentDep
      if (safeRealpath(depTarget) !== desiredReal) return false
    }
    return true
  } catch {
    return false
  }
}

export function registerDshDesktopBridge({
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  pluginDir = join(REPO_ROOT, 'dsh-feishu'),
  profileName = 'desktop',
  forceLocal = false,
} = {}) {
  const resolvedHome = resolve(expandHomePath(dshHome))
  let resolvedPluginDir = resolve(expandHomePath(pluginDir))
  const profileDir = join(resolvedHome, 'profiles', profileName)
  const manifestPath = join(profileDir, 'package.json')
  const scopeDir = join(profileDir, 'node_modules', '@local')
  const linkPath = join(scopeDir, 'dsh-feishu')

  if (!forceLocal && isEphemeralPluginPath(resolvedPluginDir)) {
    const permanentCandidate = findPermanentPluginDir(resolvedHome)
    if (permanentCandidate) {
      resolvedPluginDir = resolve(permanentCandidate)
    } else {
      if (isDshDesktopBridgeRegistered({ dshHome: resolvedHome, pluginDir: '', profileName })) {
        return {
          ok: true,
          profileDir,
          manifestPath,
          linkPath,
          pluginDir: safeRealpath(linkPath),
          bundleAdded: false,
          depUpdated: false,
          skippedEphemeralOverwrite: true,
          alreadyRegistered: true,
          bundles: [],
        }
      }
      return {
        ok: false,
        profileDir,
        manifestPath,
        linkPath,
        pluginDir: resolvedPluginDir,
        bundleAdded: false,
        depUpdated: false,
        skippedEphemeralPath: true,
        reason: 'ephemeral_npx_path',
        bundles: [],
      }
    }
  }

  const pluginPkgPath = join(resolvedPluginDir, 'package.json')
  if (!existsSync(pluginPkgPath)) {
    throw new Error(`找不到插件目录或 package.json: ${resolvedPluginDir}`)
  }

  mkdirSync(profileDir, { recursive: true })

  let manifest
  if (existsSync(manifestPath)) {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } else {
    manifest = {
      name: `dsh-profile-${profileName}`,
      private: true,
      dsh: {
        profile: {
          bundles: [...DEFAULT_DESKTOP_BUNDLES],
        },
      },
      dependencies: {},
    }
  }

  if (!manifest.dsh || typeof manifest.dsh !== 'object') manifest.dsh = {}
  if (!manifest.dsh.profile || typeof manifest.dsh.profile !== 'object') manifest.dsh.profile = {}
  const existingBundles = Array.isArray(manifest.dsh.profile.bundles)
    ? [...manifest.dsh.profile.bundles]
    : [...DEFAULT_DESKTOP_BUNDLES]
  if (!forceLocal && existingBundles.includes('pocketagents')) {
    return {
      ok: true,
      profileDir,
      manifestPath,
      linkPath: '',
      pluginDir: resolvedPluginDir,
      bundleAdded: false,
      depUpdated: false,
      alreadyProvidedByPocketAgents: true,
      bundles: existingBundles,
    }
  }
  const hadBundle = existingBundles.includes(BUNDLE_NAME)
  if (!hadBundle) {
    existingBundles.push(BUNDLE_NAME)
  }
  manifest.dsh.profile.bundles = existingBundles

  if (!manifest.dependencies || typeof manifest.dependencies !== 'object') {
    manifest.dependencies = {}
  }
  const desiredDep = `link:${resolvedPluginDir}`
  const depChanged = manifest.dependencies[BUNDLE_NAME] !== desiredDep
  manifest.dependencies[BUNDLE_NAME] = desiredDep

  // Create/update the symlink BEFORE writing package.json so a symlink error (e.g. Windows EPERM)
  // never leaves profiles/desktop/package.json referencing a missing bundle.
  // Use 'junction' on Windows so registration succeeds without Administrator or Developer Mode.
  mkdirSync(scopeDir, { recursive: true })
  const desiredReal = safeRealpath(resolvedPluginDir)
  let needsLink = true
  try {
    const st = lstatSync(linkPath)
    if (st.isSymbolicLink()) {
      if (safeRealpath(linkPath) === desiredReal) {
        needsLink = false
      } else {
        try {
          unlinkSync(linkPath)
        } catch {
          rmdirSync(linkPath)
        }
      }
    } else if (st.isFile()) {
      unlinkSync(linkPath)
    } else if (st.isDirectory()) {
      if (safeRealpath(linkPath) === desiredReal) {
        needsLink = false
      } else {
        rmSync(linkPath, { recursive: true, force: true })
      }
    }
  } catch { }
  if (needsLink) {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(resolvedPluginDir, linkPath, linkType)
  }

  const tmpManifest = `${manifestPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 7)}`
  writeFileSync(tmpManifest, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmpManifest, manifestPath)

  // Ensure cordis.patch.yml exists (empty array template) if this profile was just initialized
  const patchPath = join(profileDir, 'cordis.patch.yml')
  if (!existsSync(patchPath)) {
    writeFileSync(patchPath, '[]\n', { mode: 0o600 })
  }

  return {
    ok: true,
    profileDir,
    manifestPath,
    linkPath,
    pluginDir: resolvedPluginDir,
    bundleAdded: !hadBundle,
    depUpdated: depChanged,
    bundles: manifest.dsh.profile.bundles,
  }
}

function parseCliArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dsh-home' && argv[i + 1]) {
      opts.dshHome = argv[++i]
    } else if (arg === '--plugin-dir' && argv[i + 1]) {
      opts.pluginDir = argv[++i]
    } else if (arg === '--profile' && argv[i + 1]) {
      opts.profileName = argv[++i]
    }
  }
  return opts
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  try {
    const res = registerDshDesktopBridge(parseCliArgs(process.argv.slice(2)))
    if (res.skippedEphemeralPath || !res.ok) {
      console.log('ℹ️ 当前在临时 npx/dlx 缓存目录中运行，已跳过写入易失效的临时软链。')
      console.log('   请先永久安装（如 `npm i -g pocketagents` 或使用 Hub `/install.sh` 脚本）后再执行注册。')
      process.exit(0)
    }
    if (res.skippedEphemeralOverwrite) {
      console.log(`✅ DeepSeek Harness 桌面审批桥接已处于永久注册状态 (${res.pluginDir})，无需覆盖。`)
      process.exit(0)
    }
    console.log(`✅ 已为 DeepSeek Harness (${res.profileDir}) 注册并启用桌面审批桥接插件 (${BUNDLE_NAME})`)
    if (Array.isArray(res.bundles) && res.bundles.length > 0) {
      console.log(`📦 当前启用 bundles: ${res.bundles.join(', ')}`)
    }
    console.log('ℹ️ 如果 DeepSeek Harness 桌面端当前正开着，请重启一次桌面端即可生效（支持手机/电脑双向审批同步）。')
  } catch (err) {
    console.error(`❌ 注册 DSH 桌面审批桥接失败: ${err?.message || err}`)
    process.exit(1)
  }
}
