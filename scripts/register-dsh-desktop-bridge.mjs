#!/usr/bin/env node
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const REPO_ROOT = resolve(__dirname, '..')
const BUNDLE_NAME = '@local/dsh-feishu'
const DEFAULT_DESKTOP_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']

export function isDshDesktopBridgeRegistered({
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  pluginDir = join(REPO_ROOT, 'dsh-feishu'),
  profileName = 'desktop',
} = {}) {
  try {
    const resolvedHome = resolve(dshHome)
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
      const desiredDep = `link:${resolve(pluginDir)}`
      if (manifest?.dependencies?.[BUNDLE_NAME] && manifest.dependencies[BUNDLE_NAME] !== desiredDep) {
        return false
      }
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
  const resolvedHome = resolve(dshHome)
  const resolvedPluginDir = resolve(pluginDir)
  const pluginPkgPath = join(resolvedPluginDir, 'package.json')
  if (!existsSync(pluginPkgPath)) {
    throw new Error(`找不到插件目录或 package.json: ${resolvedPluginDir}`)
  }

  const profileDir = join(resolvedHome, 'profiles', profileName)
  mkdirSync(profileDir, { recursive: true })

  const manifestPath = join(profileDir, 'package.json')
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

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })

  // Ensure direct symlink inside profile node_modules/@local/dsh-feishu so DSH loads it immediately
  // without requiring an online pnpm install pass.
  const scopeDir = join(profileDir, 'node_modules', '@local')
  mkdirSync(scopeDir, { recursive: true })
  const linkPath = join(scopeDir, 'dsh-feishu')
  let needsLink = true
  try {
    const st = lstatSync(linkPath)
    if (st.isSymbolicLink() || st.isFile()) {
      unlinkSync(linkPath)
    } else if (st.isDirectory()) {
      needsLink = false
    }
  } catch { }
  if (needsLink) {
    symlinkSync(resolvedPluginDir, linkPath, 'dir')
  }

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
    console.log(`✅ 已为 DeepSeek Harness (${res.profileDir}) 注册并启用桌面审批桥接插件 (${BUNDLE_NAME})`)
    console.log(`📦 当前启用 bundles: ${res.bundles.join(', ')}`)
    console.log('ℹ️ 如果 DeepSeek Harness 桌面端当前正开着，请重启一次桌面端即可生效（支持手机/电脑双向审批同步）。')
  } catch (err) {
    console.error(`❌ 注册 DSH 桌面审批桥接失败: ${err?.message || err}`)
    process.exit(1)
  }
}
