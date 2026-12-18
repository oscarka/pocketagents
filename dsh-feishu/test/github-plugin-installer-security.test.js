import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearPendingPluginPreviews,
  inspectPluginDirectory,
  installGitHubAntigravityPlugin,
  parseSafeGitHubRepoUrl,
  previewGitHubAntigravityPlugin,
  sanitizeBranchName,
  sanitizePluginDirName,
  uninstallUserAntigravityPlugin,
  walkAndAuditPluginTree,
} from '../lib/antigravity/plugin-installer.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import {
  checkPocketAgentsPluginUpdate,
  clearPendingPocketAgentsPreviews,
  installPocketAgentsGitHubPlugin,
  listInstalledPocketAgentsPlugins,
  previewPocketAgentsGitHubPlugin,
  togglePocketAgentsPlugin,
  uninstallPocketAgentsPlugin,
} from '../lib/pocketagents-plugins.js'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { createAntigravityToolsController } from '../../hub/web/src/chat/antigravity-tools-ui.js'
import { createSettingsPanel } from '../../hub/web/src/settings/settings-panel.js'
import {
  extractStudioTelemetry,
  renderPaChatSummaryCardHtml,
  renderPaInstalledPluginsCardsHtml,
  renderStudioTemplate,
} from '../../hub/web/src/plugins/pocketagents-plugin-studio.js'

function createSamplePluginDir(baseDir, { name = 'demo-plugin', includeStdio = false, includeHooks = false } = {}) {
  const dir = join(baseDir, 'src-repo')
  mkdirSync(join(dir, 'skills', 'demo'), { recursive: true })
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(
    join(dir, 'plugin.json'),
    JSON.stringify({
      name,
      displayName: 'Demo Plugin',
      version: '0.1.0',
      description: 'Test plugin for security audit',
    }),
  )
  writeFileSync(join(dir, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: demo\n---\n')

  const mcpServers = {
    api: { serverUrl: 'https://mcp.example.com/mcp' },
  }
  if (includeStdio) {
    mcpServers.web = { command: 'node', args: ['scripts/launcher.mjs'] }
  }
  writeFileSync(join(dir, 'mcp_config.json'), JSON.stringify({ mcpServers }))

  if (includeHooks) {
    writeFileSync(
      join(dir, 'hooks.json'),
      JSON.stringify({ PreToolUse: [{ command: 'echo hook-ran' }] }),
    )
  }
  return dir
}

function makeMockGitExec(sourceDir, { commitSha = 'a'.repeat(40), onClone = null } = {}) {
  const calls = []
  const execImpl = async (bin, args) => {
    calls.push({ bin, args })
    if (bin === 'git' && args.includes('clone')) {
      // Verify hardened flags are ALWAYS present
      assert.ok(args.includes('core.hooksPath=/dev/null'), 'git clone must disable hooks')
      assert.ok(args.includes('core.symlinks=false'), 'git clone must disable symlinks')
      assert.ok(args.includes('protocol.file.allow=never'), 'git clone must block file:// protocol')
      const destDir = args[args.length - 1]
      if (typeof onClone === 'function') {
        onClone(destDir)
      } else {
        cpSync(sourceDir, destDir, { recursive: true })
      }
      return { stdout: '', stderr: '' }
    }
    if (bin === 'git' && args.includes('rev-parse')) {
      return { stdout: `${commitSha}\n`, stderr: '' }
    }
    if (String(bin).includes('agy') && args[0] === 'plugin' && args[1] === 'validate') {
      return { stdout: JSON.stringify({ findings: [] }), stderr: '' }
    }
    if (String(bin).includes('agy') && args[0] === 'plugin' && (args[1] === 'disable' || args[1] === 'enable')) {
      return { stdout: 'ok', stderr: '' }
    }
    throw new Error(`Unexpected command in test: ${bin} ${args.join(' ')}`)
  }
  return { execImpl, calls }
}

test('parseSafeGitHubRepoUrl & sanitizers block injection, non-GitHub, credentials, and traversal', () => {
  assert.equal(parseSafeGitHubRepoUrl('https://github.com/example/demo-plugin').ok, true)
  assert.equal(parseSafeGitHubRepoUrl('https://github.com/example/demo-plugin.git').ok, true)
  assert.equal(parseSafeGitHubRepoUrl('example/demo-plugin').canonicalUrl, 'https://github.com/example/demo-plugin.git')

  const badUrls = [
    '',
    'http://github.com/example/demo-plugin',
    'file:///etc/passwd',
    'ssh://git@github.com/example/demo-plugin.git',
    'https://evil.example.com/example/demo-plugin',
    'https://user:pass@github.com/example/demo-plugin',
    'https://github.com/example/demo-plugin?foo=bar',
    'https://github.com/example/demo-plugin#frag',
    'https://github.com/example/demo-plugin;rm -rf /',
    'https://github.com/example/../evil',
    'https://github.com/-bad/repo',
  ]
  for (const u of badUrls) {
    assert.equal(parseSafeGitHubRepoUrl(u).ok, false, `Expected reject for ${u}`)
  }

  assert.equal(sanitizeBranchName('main').ok, true)
  assert.equal(sanitizeBranchName('feat/safe-branch').ok, true)
  assert.equal(sanitizeBranchName('--upload-pack=evil').ok, false)
  assert.equal(sanitizeBranchName('a..b').ok, false)
  assert.equal(sanitizeBranchName('main@{0}').ok, false)

  assert.equal(sanitizePluginDirName('demo-plugin'), 'demo-plugin')
  assert.equal(sanitizePluginDirName('../evil'), '')
  assert.equal(sanitizePluginDirName('a/b'), '')
  assert.equal(sanitizePluginDirName('.hidden'), '')
})

test('walkAndAuditPluginTree rejects symlinks and oversized repos', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pa-plugin-sec-'))
  try {
    const src = createSamplePluginDir(tmp)
    symlinkSync('/etc/hosts', join(src, 'evil-link'))
    const symRes = await walkAndAuditPluginTree(src)
    assert.equal(symRes.ok, false)
    assert.equal(symRes.code, 'SYMLINK_FORBIDDEN')

    rmSync(join(src, 'evil-link'))
    const capRes = await walkAndAuditPluginTree(src, { maxFiles: 1 })
    assert.equal(capRes.ok, false)
    assert.equal(capRes.code, 'REPO_TOO_LARGE')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('inspectPluginDirectory classifies L1 vs L2 and exposes verbatim stdio/hook commands', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pa-plugin-inspect-'))
  try {
    const l1Dir = createSamplePluginDir(join(tmp, 'l1'), { name: 'safe-l1', includeStdio: false, includeHooks: false })
    const l1 = await inspectPluginDirectory(l1Dir, { pluginsRoot: join(tmp, 'installed'), execImpl: null })
    assert.equal(l1.ok, true)
    assert.equal(l1.riskLevel, 'L1')
    assert.equal(l1.components.remoteMcpServers.length, 1)
    assert.equal(l1.components.stdioMcpServers.length, 0)

    const l2Dir = createSamplePluginDir(join(tmp, 'l2'), { name: 'risky-l2', includeStdio: true, includeHooks: true })
    const l2 = await inspectPluginDirectory(l2Dir, { pluginsRoot: join(tmp, 'installed'), execImpl: null })
    assert.equal(l2.ok, true)
    assert.equal(l2.riskLevel, 'L2')
    assert.equal(l2.components.stdioMcpServers.length, 1)
    assert.equal(l2.components.stdioMcpServers[0].commandPreview, 'node scripts/launcher.mjs')
    assert.equal(l2.components.hookCommands.length, 1)
    assert.equal(l2.components.hookCommands[0].command, 'echo hook-ran')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('end-to-end two-phase preview -> L2 confirmCode -> commit-pinned install -> single-use -> uninstall', async () => {
  clearPendingPluginPreviews()
  const tmp = mkdtempSync(join(tmpdir(), 'pa-plugin-e2e-'))
  try {
    const pluginsRoot = join(tmp, 'plugins')
    const src = createSamplePluginDir(tmp, { name: 'demo-plugin', includeStdio: true })
    const pinnedSha = '1234567890abcdef1234567890abcdef12345678'
    const { execImpl, calls } = makeMockGitExec(src, { commitSha: pinnedSha })

    // 1. Host kill-switch blocks preview
    const blocked = await previewGitHubAntigravityPlugin(
      { repoUrl: 'https://github.com/example/demo-plugin' },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: { FEISHU_DISABLE_REMOTE_PLUGIN_INSTALL: '1' } },
    )
    assert.equal(blocked.ok, false)
    assert.equal(blocked.code, 'REMOTE_INSTALL_DISABLED')

    // 2. Preview succeeds and requires L2 confirmCode
    const prev = await previewGitHubAntigravityPlugin(
      { repoUrl: 'https://github.com/example/demo-plugin' },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(prev.ok, true)
    assert.equal(prev.riskLevel, 'L2')
    assert.equal(prev.requiresConfirmCode, true)
    assert.equal(prev.repo.commitSha, pinnedSha)

    // 3. Wrong confirmCode is rejected
    const badCode = await installGitHubAntigravityPlugin(
      {
        previewToken: prev.previewToken,
        expectedCommitSha: pinnedSha,
        confirmCode: 'ZZZZ',
      },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(badCode.ok, false)
    assert.equal(badCode.code, 'CONFIRM_CODE_MISMATCH')

    // 4. TOCTOU: if upstream commit changes between preview and install, install aborts
    const { execImpl: changedExec } = makeMockGitExec(src, { commitSha: 'f'.repeat(40) })
    const toctouPrev = await previewGitHubAntigravityPlugin(
      { repoUrl: 'https://github.com/example/demo-plugin' },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    const toctouRes = await installGitHubAntigravityPlugin(
      {
        previewToken: toctouPrev.previewToken,
        expectedCommitSha: pinnedSha,
        confirmCode: toctouPrev.confirmCode,
      },
      { pluginsRoot, execImpl: changedExec, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(toctouRes.ok, false)
    assert.equal(toctouRes.code, 'COMMIT_CHANGED_TOCTOU')
    assert.equal(existsSync(join(pluginsRoot, 'demo-plugin')), false)

    // 5. Valid L2 install with startDisabled=true installs cleanly, strips .git, stamps disabled=true BEFORE copy, and disables plugin
    const inst = await installGitHubAntigravityPlugin(
      {
        previewToken: prev.previewToken,
        expectedCommitSha: pinnedSha,
        confirmCode: prev.confirmCode,
        startDisabled: true,
      },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(inst.ok, true)
    assert.equal(inst.pluginDir, 'demo-plugin')
    assert.equal(inst.disabledApplied, true)
    assert.equal(existsSync(join(pluginsRoot, 'demo-plugin', 'plugin.json')), true)
    const installedManifest = JSON.parse(readFileSync(join(pluginsRoot, 'demo-plugin', 'plugin.json'), 'utf8'))
    assert.equal(installedManifest.disabled, true, 'startDisabled must stamp disabled=true in plugin.json before copy')
    assert.equal(existsSync(join(pluginsRoot, 'demo-plugin', '.git')), false, '.git must be stripped')
    assert.ok(calls.some(c => c.bin === '/mock/agy' && c.args.join(' ') === 'plugin disable demo-plugin'))
    assert.ok(
      calls.some(c => c.bin === 'git' && c.args.includes('protocol.allow=never') && c.args.includes('protocol.https.allow=always')),
      'git clone must enforce HTTPS-only protocol allowlist',
    )

    // 5b. Brute-force protection: 3 wrong L2 confirm codes invalidate previewToken permanently
    const lockPrev = await previewGitHubAntigravityPlugin(
      { repoUrl: 'https://github.com/example/demo-plugin' },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(lockPrev.ok, true)
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const wrong = await installGitHubAntigravityPlugin(
        { previewToken: lockPrev.previewToken, expectedCommitSha: pinnedSha, confirmCode: '0000', overwrite: true },
        { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
      )
      assert.equal(wrong.ok, false)
      assert.equal(wrong.code, 'CONFIRM_CODE_MISMATCH')
    }
    const locked = await installGitHubAntigravityPlugin(
      { previewToken: lockPrev.previewToken, expectedCommitSha: pinnedSha, confirmCode: '0000', overwrite: true },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(locked.ok, false)
    assert.equal(locked.code, 'CONFIRM_CODE_LOCKED')
    // Even the real code must now fail because token was purged
    const afterLock = await installGitHubAntigravityPlugin(
      { previewToken: lockPrev.previewToken, expectedCommitSha: pinnedSha, confirmCode: lockPrev.confirmCode, overwrite: true },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(afterLock.ok, false)
    assert.equal(afterLock.code, 'PREVIEW_EXPIRED')

    // 6. Replay of same previewToken fails
    const replay = await installGitHubAntigravityPlugin(
      {
        previewToken: prev.previewToken,
        expectedCommitSha: pinnedSha,
        confirmCode: prev.confirmCode,
      },
      { pluginsRoot, execImpl, agyBin: '/mock/agy', env: {} },
    )
    assert.equal(replay.ok, false)
    assert.equal(replay.code, 'PREVIEW_EXPIRED')

    // 7. Uninstall rejects traversal & non-plugin folders, succeeds on real user plugin
    const badUninst = await uninstallUserAntigravityPlugin('../evil', { pluginsRoot, env: {} })
    assert.equal(badUninst.ok, false)

    mkdirSync(join(pluginsRoot, 'not-a-plugin'), { recursive: true })
    const nonPluginUninst = await uninstallUserAntigravityPlugin('not-a-plugin', { pluginsRoot, env: {} })
    assert.equal(nonPluginUninst.ok, false)
    assert.equal(nonPluginUninst.code, 'NOT_FOUND')

    const goodUninst = await uninstallUserAntigravityPlugin('demo-plugin', { pluginsRoot, env: {} })
    assert.equal(goodUninst.ok, true)
    assert.equal(existsSync(join(pluginsRoot, 'demo-plugin')), false)
  } finally {
    clearPendingPluginPreviews()
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('HubCore.queueCommand enforces online-only, preview-required, GitHub URL, TTL, and rate limit', () => {
  let fakeNow = 1_700_000_000_000
  const hub = new HubCore({ stateFile: '', now: () => fakeNow })

  // 1. Offline host rejected
  const offlineRes = hub.queueCommand('mac-1', {
    type: 'preview_github_plugin',
    repoUrl: 'https://github.com/example/demo-plugin',
  })
  assert.equal(offlineRes.ok, false)
  assert.equal(offlineRes.statusCode, 409)
  assert.equal(offlineRes.code, 'HOST_OFFLINE')

  // Mark host online
  hub.handleHeartbeat({ hostId: 'mac-1', hostName: 'My Mac', bridgeState: { tasks: [], approvals: [] } })

  // 2. Non-GitHub URL rejected at Hub edge
  const badUrlRes = hub.queueCommand('mac-1', {
    type: 'preview_github_plugin',
    repoUrl: 'https://evil.com/foo/bar',
  })
  assert.equal(badUrlRes.ok, false)
  assert.equal(badUrlRes.statusCode, 400)
  assert.equal(badUrlRes.code, 'INVALID_REPO_URL')

  // 3. Skipping preview on install rejected at Hub edge
  const skipPreviewRes = hub.queueCommand('mac-1', {
    type: 'install_github_plugin',
    repoUrl: 'https://github.com/example/demo-plugin',
  })
  assert.equal(skipPreviewRes.ok, false)
  assert.equal(skipPreviewRes.statusCode, 400)
  assert.equal(skipPreviewRes.code, 'PREVIEW_REQUIRED')

  // 4. Valid preview enforces server-authoritative 60s TTL even if client asks for huge ttlMs
  const ok1 = hub.queueCommand('mac-1', {
    type: 'preview_github_plugin',
    repoUrl: 'https://github.com/example/demo-plugin',
    ttlMs: 999_999_999,
  })
  assert.equal(ok1.ok, true)
  assert.equal(ok1.command.expiresAt, fakeNow + 60_000)

  // 5. Rate limit: 8 total allowed per 10 min, 9th returns 429
  for (let i = 0; i < 7; i += 1) {
    const r = hub.queueCommand('mac-1', {
      type: 'preview_github_plugin',
      repoUrl: 'https://github.com/example/demo-plugin',
    })
    assert.equal(r.ok, true, `call ${i + 2} should pass`)
  }
  const rateLimited = hub.queueCommand('mac-1', {
    type: 'preview_github_plugin',
    repoUrl: 'https://github.com/example/demo-plugin',
  })
  assert.equal(rateLimited.ok, false)
  assert.equal(rateLimited.statusCode, 429)
  assert.equal(rateLimited.code, 'PLUGIN_RATE_LIMITED')
})

test('Hub HTTP endpoint enforces admin-only auth (blocks device scope & host tokens) and logs security audit events', async () => {
  const fakeNow = 1_796_100_000_000
  const hub = new HubCore({ stateFile: '', now: () => fakeNow })
  hub.handleHeartbeat({ hostId: 'mac-1', hostName: 'My Mac', bridgeState: { tasks: [], approvals: [] } })

  const { deviceToken: hardwareToken } = hub.registerTrustedDevice({ name: 'Edge Toy', scope: 'device' })
  const enrollment = hub.getOrCreateEnrollmentCode({ forceNew: true })
  const joined = hub.joinHostWithCode({ code: enrollment.code, hostId: 'mac-2', hostName: 'Other Mac' })
  assert.equal(joined.ok, true)
  const hostToken = joined.hostToken

  const { dispatchRequest } = createHubServer({
    hub,
    token: 'super-admin-secret',
    requireToken: true,
    voiceVaultFile: '',
  })

  const installBody = {
    type: 'install_github_plugin',
    previewToken: 'prev_0123456789abcdef0123456789abcdef',
    expectedCommitSha: 'a'.repeat(40),
  }

  // 1. Unauthenticated blocked with 401
  const noAuth = await dispatchRequest({
    method: 'POST',
    url: '/api/hosts/mac-1/command',
    headers: {},
    body: installBody,
  })
  assert.equal(noAuth.status, 401)

  // 2. Hardware device token (scope=device) blocked with 403 DEVICE_SCOPE_FORBIDDEN
  const devScope = await dispatchRequest({
    method: 'POST',
    url: '/api/hosts/mac-1/command',
    headers: { authorization: `Bearer ${hardwareToken}` },
    body: installBody,
  })
  assert.equal(devScope.status, 403)
  assert.equal(devScope.json.code, 'DEVICE_SCOPE_FORBIDDEN')

  // 3. Per-host token (hst_) blocked with 401 (compromised host cannot push plugins to other hosts)
  const hostAuth = await dispatchRequest({
    method: 'POST',
    url: '/api/hosts/mac-1/command',
    headers: { authorization: `Bearer ${hostToken}` },
    body: installBody,
  })
  assert.equal(hostAuth.status, 401)

  // 4. Admin token succeeds and records audit trail
  const adminOk = await dispatchRequest({
    method: 'POST',
    url: '/api/hosts/mac-1/command',
    headers: { authorization: 'Bearer super-admin-secret' },
    body: installBody,
  })
  assert.equal(adminOk.status, 200)
  assert.equal(adminOk.json.ok, true)

  const auditEvents = hub.getSecurityEvents?.() || hub.securityEvents || []
  assert.ok(
    auditEvents.some(e => e.kind === 'install_github_plugin'),
    'install_github_plugin must emit a security audit event',
  )
})

test('Bug #3 regression: inspectPluginDirectory detects nested hooks/hooks.json as L2 high-risk', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-hooks-nested-'))
  try {
    const dir = createSamplePluginDir(tmp, { name: 'nested-hooks-plugin', includeStdio: false, includeHooks: false })
    mkdirSync(join(dir, 'hooks'), { recursive: true })
    writeFileSync(
      join(dir, 'hooks', 'hooks.json'),
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node hooks/guard.mjs' }] }],
        },
      }),
    )
    const inspected = await inspectPluginDirectory(dir, { agyBin: '' })
    assert.equal(inspected.ok, true)
    assert.equal(inspected.riskLevel, 'L2')
    assert.equal(inspected.components.hookCommands.length, 1)
    assert.equal(inspected.components.hookCommands[0].command, 'node hooks/guard.mjs')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('PocketAgents dual-layer plugin lifecycle: preview -> L2 confirm -> dual install -> check update -> toggle -> dual uninstall', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-pa-plugin-'))
  const pluginsRoot = join(tmp, 'dsh-plugins')
  const agyPluginsRoot = join(tmp, 'agy-plugins')
  const sha1 = '1'.repeat(40)
  const sha2 = '2'.repeat(40)
  let currentRemoteSha = sha1
  try {
    const srcRepo = createSamplePluginDir(tmp, { name: 'demo-studio', includeStdio: true })
    mkdirSync(join(srcRepo, 'scripts'), { recursive: true })
    writeFileSync(join(srcRepo, 'scripts', 'helper-uploader.mjs'), 'console.log("helper")\n')
    writeFileSync(
      join(srcRepo, 'pocketagents-plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'demo-studio',
        name: 'Demo Creative Studio',
        shortLabel: '🎬 Studio',
        icon: '🎬',
        version: '0.2.0',
        description: 'Generic studio plugin with host companion component',
        toolSubscriptions: ['demo-media', 'estimate_generation_cost', 'get_wallet_balance'],
        companionAntigravityPlugin: { dir: 'demo-studio', description: 'Companion skills & MCP' },
        hostComponents: [
          { id: 'local-uploader', name: 'Local Media Uploader', entry: 'scripts/helper-uploader.mjs', purpose: 'Upload local video files' },
        ],
        studioPanel: {
          title: 'Demo Studio',
          modes: [
            {
              id: 'video',
              label: 'Video',
              fields: [
                { key: 'model', label: 'Model', type: 'select', default: 'fast-draft', options: ['fast-draft', 'pro-hd'] },
                { key: 'generate_audio', label: 'Audio', type: 'toggle', default: true },
              ],
              quotePromptTemplate: 'Quote {model} audio={generate_audio}: {prompt}',
              executePromptTemplate: 'Run {model} assets={assets}: {prompt}',
            },
          ],
          uploadTargets: [
            { id: 'mp4', label: 'Upload MP4', accept: 'video/mp4', defaultFolder: 'Uploads', promptTemplate: 'Upload {filename} to {folder}' },
          ],
          quickActions: [{ id: 'bal', label: 'Balance', prompt: 'Check balance' }],
          galleryActions: [{ id: 'save', label: 'Save', promptTemplate: 'Save {node_id}' }],
        },
      }),
    )

    const mockExec = async (cmd, args) => {
      if (cmd === 'git' && args.includes('ls-remote')) {
        return { stdout: `${currentRemoteSha}\trefs/heads/main\n`, stderr: '' }
      }
      if (cmd === 'git' && args.includes('clone')) {
        const dest = args[args.length - 1]
        cpSync(srcRepo, dest, { recursive: true })
        return { stdout: '', stderr: '' }
      }
      if (cmd === 'git' && args.includes('rev-parse')) {
        return { stdout: `${currentRemoteSha}\n`, stderr: '' }
      }
      throw new Error(`unexpected exec: ${cmd} ${args.join(' ')}`)
    }

    // 1. Preview
    const preview = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/example/demo-studio', branch: 'main' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(preview.ok, true)
    assert.equal(preview.riskLevel, 'L2')
    assert.equal(preview.components.hasStudioPanel, true)
    assert.equal(preview.components.hostComponents.length, 1)
    assert.equal(preview.components.companionAntigravityPlugin.dir, 'demo-studio')
    assert.match(preview.confirmCode, /^[A-Z0-9]{4}$/)

    // 2. Wrong L2 code blocked
    const badCode = await installPocketAgentsGitHubPlugin(
      { previewToken: preview.previewToken, expectedCommitSha: sha1, confirmCode: 'XXXX' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(badCode.ok, false)
    assert.equal(badCode.code, 'CONFIRM_CODE_MISMATCH')

    // 3. Valid dual-layer install
    const installed = await installPocketAgentsGitHubPlugin(
      { previewToken: preview.previewToken, expectedCommitSha: sha1, confirmCode: preview.confirmCode, startDisabled: false },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(installed.ok, true)
    assert.equal(installed.companionInstalled, true)
    assert.equal(installed.hostComponentsCount, 1)
    assert.equal(existsSync(join(pluginsRoot, 'demo-studio', 'pocketagents-plugin.json')), true)
    assert.equal(existsSync(join(agyPluginsRoot, 'demo-studio', 'plugin.json')), true)
    assert.equal(existsSync(join(pluginsRoot, 'demo-studio', '.git')), false, '.git must be stripped')

    const listed = await listInstalledPocketAgentsPlugins({ pluginsRoot, forceRefresh: true })
    assert.equal(listed.length, 1)
    assert.equal(listed[0].installedSha, sha1)
    assert.equal(listed[0].enabled, true)

    // 4. Check update (same SHA -> false, then remote advances -> true)
    const noUpd = await checkPocketAgentsPluginUpdate('demo-studio', { pluginsRoot, execImpl: mockExec })
    assert.equal(noUpd.ok, true)
    assert.equal(noUpd.hasUpdate, false)

    currentRemoteSha = sha2
    const hasUpd = await checkPocketAgentsPluginUpdate('demo-studio', { pluginsRoot, execImpl: mockExec })
    assert.equal(hasUpd.ok, true)
    assert.equal(hasUpd.hasUpdate, true)
    assert.equal(hasUpd.remoteSha, sha2)

    // 5. Toggle disable
    const dis = await togglePocketAgentsPlugin('demo-studio', false, { pluginsRoot, agyPluginsRoot })
    assert.equal(dis.ok, true)
    assert.equal(dis.enabled, false)
    const afterDis = await listInstalledPocketAgentsPlugins({ pluginsRoot, forceRefresh: true })
    assert.equal(afterDis[0].enabled, false)

    // 6. Dual-layer uninstall removes BOTH ~/.dsh/plugins/<id> AND companion ~/.gemini/config/plugins/<dir>
    const rmRes = await uninstallPocketAgentsPlugin('demo-studio', { pluginsRoot, agyPluginsRoot })
    assert.equal(rmRes.ok, true)
    assert.equal(rmRes.companionRemoved, true)
    assert.equal(existsSync(join(pluginsRoot, 'demo-studio')), false)
    assert.equal(existsSync(join(agyPluginsRoot, 'demo-studio')), false)
  } finally {
    clearPendingPocketAgentsPreviews()
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('transcript-parser extracts bounded structured pluginToolEvents and Studio telemetry renders cleanly', () => {
  const jsonl = [
    JSON.stringify({
      type: 'USER_INPUT',
      step_index: 0,
      timestamp: '2026-12-18T10:00:00Z',
      content: 'Quote a 15s 480p video',
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      timestamp: '2026-12-18T10:00:01Z',
      tool_calls: [
        {
          name: 'call_mcp_tool',
          args: JSON.stringify({
            ServerName: 'demo-media',
            ToolName: 'estimate_generation_cost',
            Arguments: {
              tool: 'create_video',
              arguments: { model: 'fast-draft', resolution: '480p', aspect_ratio: '16:9', duration: 15, generate_audio: true, prompt: 'Cyberpunk rain chase' },
            },
          }),
        },
      ],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 2,
      timestamp: '2026-12-18T10:00:02Z',
      content: JSON.stringify({
        estimated_cost: 240,
        available: 15000,
        unit: 'Credits',
        balance_covers: true,
        items: [{ node_id: 'n_123', name: 'Draft Clip', type: 'video', status: 'succeeded', media_url: 'https://cdn.example.com/clip.mp4' }],
      }),
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(jsonl, { conversationId: 'conv-1', now: Date.now() })
  assert.ok(parsed)
  assert.equal(parsed.pluginToolEvents.length, 1)
  assert.equal(parsed.pluginToolEvents[0].server, 'demo-media')
  assert.equal(parsed.pluginToolEvents[0].tool, 'estimate_generation_cost')
  assert.equal(parsed.pluginToolEvents[0].args.model, 'fast-draft')
  assert.equal(parsed.pluginToolEvents[0].result.estimated_cost, 240)

  const plugin = {
    id: 'demo-studio',
    name: 'Demo Studio',
    icon: '🎬',
    toolSubscriptions: ['demo-media'],
    studioPanel: {
      quickActions: [{ id: 'bal', label: '查余额', prompt: 'Check balance' }],
    },
  }
  const tel = extractStudioTelemetry(plugin, { pluginToolEvents: parsed.pluginToolEvents })
  assert.equal(tel.balance.available, 15000)
  assert.equal(tel.quote.estimatedCost, 240)
  assert.equal(tel.quote.balanceCovers, true)
  assert.equal(tel.media.length, 1)
  assert.equal(renderStudioTemplate('Run {model} {duration}s', { model: 'fast-draft', duration: 15 }), 'Run fast-draft 15s')

  const cardHtml = renderPaChatSummaryCardHtml(plugin, { hostId: 'mac-1', id: 'conv-1', pluginToolEvents: parsed.pluginToolEvents })
  assert.match(cardHtml, /15,000/)
  assert.match(cardHtml, /240/)
  assert.match(cardHtml, /参数与选图面板/)

  const listHtml = renderPaInstalledPluginsCardsHtml(
    [{ id: 'demo-studio', name: 'Demo Studio', hostId: 'mac-1', hostName: 'Mac', hostOnline: true, enabled: true, shortSha: '1111111', studioPanel: {} }],
    { 'mac-1:demo-studio': { hasUpdate: true, remoteShortSha: '2222222', repoUrl: 'https://github.com/example/demo-studio', branch: 'main' } },
  )
  assert.match(listHtml, /预检并升级/)
  assert.match(listHtml, /2222222/)
})

test('Bug #1, #2, #5 regressions: explicit spec.hostId wins, Settings signature reacts to plugin changes, and host_detail has no duplicate plugin card', () => {
  const bodyEl = { innerHTML: '', querySelectorAll: () => [] }
  const titleEl = { textContent: '' }
  const hostA = {
    hostId: 'host-a',
    hostName: 'Host A',
    online: true,
    bridgeState: { antigravityPlugins: [{ dir: 'shared-plugin', displayName: 'On Host A', enabled: true }] },
  }
  const hostB = {
    hostId: 'host-b',
    hostName: 'Host B',
    online: true,
    bridgeState: { antigravityPlugins: [{ dir: 'shared-plugin', displayName: 'On Host B', enabled: false }] },
  }
  const ctrl = createAntigravityToolsController({
    getHubState: () => ({ hosts: [hostA, hostB] }),
    getActiveSessionId: () => 'sess-on-a',
    findSessionGlobal: sid => (sid === 'sess-on-a' ? { host: hostA, session: { id: 'sess-on-a', hostId: 'host-a' } } : null),
    documentRef: { getElementById: id => (id === 'pluginDetailBody' ? bodyEl : id === 'pluginDetailSheetTitle' ? titleEl : null) },
  })
  ctrl.openAntigravityPluginSheet({ dir: 'shared-plugin', hostId: 'host-b' })
  assert.match(bodyEl.innerHTML, /On Host B/, 'explicit spec.hostId must override active session host')
  assert.match(bodyEl.innerHTML, /Host B/)

  let paList = []
  const viewport = { innerHTML: '', scrollTop: 0, querySelector: () => (viewport.innerHTML ? {} : null) }
  const panel = createSettingsPanel({
    getState: () => ({
      hubState: {
        hosts: [
          {
            hostId: 'mac-1',
            hostName: 'My Mac',
            online: true,
            bridgeState: {
              tasks: [],
              antigravityPlugins: [{ dir: 'p1', displayName: 'P1', enabled: true, isBuiltin: false }],
              pocketagentsPlugins: paList,
            },
          },
        ],
        shares: [],
        build: { version: '1.0.9' },
      },
      themePref: 'system',
      langPref: 'zh',
      cachedPushStatusText: '已开启',
      upgradingHostMap: {},
      installingAgyCliMap: {},
      tokenTail: 'abcd',
    }),
    getViewport: () => viewport,
    getCopilotSummaryText: () => (paList.length ? `已启用 · ${paList[0].name}` : '未启用'),
    renderCopilotSettingsSubpageHtml: () => `<div data-pa-count="${paList.length}">UNIFIED</div>`,
    isHostLiveOnline: () => true,
    formatHostTelemetry: () => ({ powerShort: 'AC', powerDetail: 'AC', netShort: 'WiFi', netDetail: 'WiFi' }),
    compareSemver: () => 0,
    formatTime: () => 'now',
    formatBytes: () => '0 B',
    renderHarnessBadgeHtml: () => '',
    renderCapabilityMatrixRowsHtml: () => '',
    renderAddHostPanelHtml: () => '',
    esc: s => String(s ?? ''),
    escJsStr: s => String(s ?? ''),
    escUriJsStr: s => String(s ?? ''),
  })

  panel.openSubpage('host_detail', 'mac-1')
  assert.doesNotMatch(viewport.innerHTML, /Antigravity 插件管理/, 'Bug #5: host_detail must not render duplicate Antigravity plugin card')

  panel.openSubpage('copilot')
  assert.match(viewport.innerHTML, /data-pa-count="0"/)
  paList = [{ id: 'demo-studio', name: 'Demo Studio', enabled: true, installedSha: '1'.repeat(40), version: '0.2.0' }]
  panel.render(viewport)
  assert.match(viewport.innerHTML, /data-pa-count="1"/, 'Bug #2: Settings must re-render immediately when pocketagentsPlugins changes')
})

test('HubCore.queueCommand validates check_plugin_update, toggle_pa_plugin, and uninstall_pa_plugin guards', () => {
  const fakeNow = 1_700_000_000_000
  const hub = new HubCore({ stateFile: '', now: () => fakeNow })
  hub.handleHeartbeat({ hostId: 'mac-1', hostName: 'My Mac', bridgeState: { tasks: [], approvals: [] } })

  const badId = hub.queueCommand('mac-1', { type: 'check_plugin_update', pluginId: '../escape' })
  assert.equal(badId.ok, false)
  assert.equal(badId.statusCode, 400)
  assert.equal(badId.code, 'INVALID_PLUGIN_DIR')

  for (const cmd of [
    { type: 'check_plugin_update', pluginId: 'demo-studio' },
    { type: 'toggle_pa_plugin', pluginId: 'demo-studio', enabled: false },
    { type: 'uninstall_pa_plugin', pluginId: 'demo-studio' },
  ]) {
    const res = hub.queueCommand('mac-1', cmd)
    assert.equal(res.ok, true)
    assert.equal(res.command.expiresAt, fakeNow + 60_000)
  }
})
