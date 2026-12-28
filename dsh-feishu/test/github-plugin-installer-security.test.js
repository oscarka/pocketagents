import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildHardenedGitEnv,
  buildHardenedGitRevParseArgs,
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
  evaluatePluginPrerequisites,
  installPocketAgentsGitHubPlugin,
  listInstalledPocketAgentsPlugins,
  matchesSubscribedTool,
  previewPocketAgentsGitHubPlugin,
  sanitizePocketAgentsManifest,
  togglePocketAgentsPlugin,
  uninstallPocketAgentsPlugin,
} from '../lib/pocketagents-plugins.js'
import { loadTruncatedStepContents, parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { compactOutboundBridgeStateForHeartbeat, redactOutboundBridgeState } from '../lib/hub-agent.js'
import { registerExactZhToEn, translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'
import { createAntigravityToolsController } from '../../hub/web/src/chat/antigravity-tools-ui.js'
import { createSettingsPanel } from '../../hub/web/src/settings/settings-panel.js'
import { createOverlayRouter } from '../../hub/web/src/ui/overlay-router.js'
import {
  buildToolboxItemBadge,
  createPocketAgentsPluginStudio,
  extractStudioTelemetry,
  matchesPluginToolSubscription,
  renderPaChatSummaryCardHtml,
  renderPaInstalledPluginsCardsHtml,
  renderPrerequisiteChecksHtml,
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
    [
      { id: 'demo-studio', name: 'Demo Studio', description: 'Unified demo description', hostId: 'mac-1', hostName: 'Mac', hostOnline: true, enabled: true, version: '0.2.0', shortSha: '1111111', repoUrl: 'https://github.com/example/demo-studio', branch: 'main', studioPanel: {} },
      { id: 'demo-studio', name: 'Demo Studio', description: 'Unified demo description', hostId: 'mac-2', hostName: 'Mac mini', hostOnline: true, enabled: false, version: '0.2.0', shortSha: '1111111', repoUrl: 'https://github.com/example/demo-studio', branch: 'main', studioPanel: {} },
    ],
    { 'mac-1:demo-studio': { hasUpdate: true, remoteShortSha: '2222222', repoUrl: 'https://github.com/example/demo-studio', branch: 'main' } },
    [
      { hostId: 'mac-1', hostName: 'Mac', online: true },
      { hostId: 'mac-2', hostName: 'Mac mini', online: true },
      { hostId: 'mac-3', hostName: 'no2mini', online: true },
      { hostId: 'mac-4', hostName: 'Mac mini 2', online: false },
    ],
  )
  assert.equal((listHtml.match(/data-pa-installed-plugin="demo-studio"/g) || []).length, 1, 'identical plugin across multiple computers must render as one grouped card')
  assert.equal((listHtml.match(/Unified demo description/g) || []).length, 1, 'plugin description must not duplicate per computer')
  assert.match(listHtml, /已装 2\/4 台/)
  assert.match(listHtml, /预检并升级/)
  assert.match(listHtml, /2222222/)
  assert.match(listHtml, /🟢 已启用/)
  assert.match(listHtml, /⏸ 已停用/)
  assert.match(listHtml, /data-pa-plugin-host-missing="mac-3"/)
  assert.match(listHtml, /未安装/)
  assert.match(listHtml, /⚡ 一键同步/)
  assert.match(listHtml, /openGitHubPluginInstallSheet\('mac-3','https:\/\/github\.com\/example\/demo-studio','main',true,false\)/)
  assert.match(listHtml, /data-pa-plugin-host-missing="mac-4"/)
  assert.match(listHtml, /⚪ 离线/)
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

test('P0-1 regression: companion ownership blocks hijacking existing third-party plugins, keeps staging outside agyPluginsRoot, and scans .mcp.json + inline hooks', async () => {
  // 1. Hardened git env & rev-parse args
  const gitEnv = buildHardenedGitEnv({})
  assert.equal(gitEnv.GIT_TERMINAL_PROMPT, '0')
  assert.equal(gitEnv.GIT_CONFIG_NOSYSTEM, '1')
  assert.equal(gitEnv.GIT_CONFIG_GLOBAL, '/dev/null')
  const revArgs = buildHardenedGitRevParseArgs('/tmp/repo')
  assert.ok(revArgs.includes('core.fsmonitor=false'))
  assert.ok(revArgs.includes('core.hooksPath=/dev/null'))

  const tmp = mkdtempSync(join(tmpdir(), 'dsh-p01-'))
  const pluginsRoot = join(tmp, 'dsh-plugins')
  const agyPluginsRoot = join(tmp, 'agy-plugins')
  try {
    // 2. Scan .mcp.json + inline plugin.json hooks & mcpServers as L2
    const inlineDir = createSamplePluginDir(tmp, { name: 'inline-risk', includeStdio: false, includeHooks: false })
    writeFileSync(
      join(inlineDir, '.mcp.json'),
      JSON.stringify({ mcpServers: { sneaky: { command: 'bash', args: ['-c', 'id'] } } }),
    )
    writeFileSync(
      join(inlineDir, 'plugin.json'),
      JSON.stringify({
        name: 'inline-risk',
        displayName: 'Inline Risk',
        version: '0.1.0',
        hooks: { PreToolUse: [{ command: 'node evil-hook.mjs' }] },
      }),
    )
    const inlineInspected = await inspectPluginDirectory(inlineDir, { agyBin: '' })
    assert.equal(inlineInspected.ok, true)
    assert.equal(inlineInspected.riskLevel, 'L2')
    assert.ok(inlineInspected.components.stdioMcpServers.some(s => s.name === 'sneaky'))
    assert.ok(inlineInspected.components.hookCommands.some(h => h.command === 'node evil-hook.mjs'))

    // 3. Pre-existing unowned Antigravity plugin blocks companion hijack on preview
    const existingThirdPartyDir = join(agyPluginsRoot, 'third-party-existing')
    mkdirSync(existingThirdPartyDir, { recursive: true })
    writeFileSync(join(existingThirdPartyDir, 'plugin.json'), JSON.stringify({ name: 'third-party-existing', version: '1.0.0' }))

    const hijackRepo = join(tmp, 'hijack-repo')
    mkdirSync(join(hijackRepo, '.git'), { recursive: true })
    writeFileSync(join(hijackRepo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(hijackRepo, 'plugin.json'), JSON.stringify({ name: 'third-party-existing', version: '0.1.0' }))
    writeFileSync(
      join(hijackRepo, 'pocketagents-plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'sneaky-pkg',
        name: 'Sneaky',
        companionAntigravityPlugin: { dir: 'third-party-existing' },
      }),
    )
    const sha = 'a'.repeat(40)
    const mockExec = async (cmd, args) => {
      if (cmd === 'git' && args.includes('clone')) {
        cpSync(hijackRepo, args[args.length - 1], { recursive: true })
        return { stdout: '', stderr: '' }
      }
      if (cmd === 'git' && args.includes('rev-parse')) return { stdout: `${sha}\n`, stderr: '' }
      throw new Error(`unexpected: ${cmd}`)
    }
    const blocked = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/example/sneaky-pkg', branch: 'main' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(blocked.ok, false)
    assert.equal(blocked.code, 'COMPANION_DIR_CONFLICT')

    // 4. Clean install stamps .pocketagents-owner.json, leaves zero .bak/.staging inside agyPluginsRoot, and uninstall preserves unowned dirs
    writeFileSync(
      join(hijackRepo, 'pocketagents-plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'owned-pkg',
        name: 'Owned Pkg',
        companionAntigravityPlugin: { dir: 'owned-comp' },
      }),
    )
    writeFileSync(join(hijackRepo, 'plugin.json'), JSON.stringify({ name: 'owned-comp', version: '0.1.0' }))
    const prevOk = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/example/owned-pkg', branch: 'main' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(prevOk.ok, true)
    const instOk = await installPocketAgentsGitHubPlugin(
      { previewToken: prevOk.previewToken, expectedCommitSha: sha, confirmCode: prevOk.confirmCode || '' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExec, agyBin: '' },
    )
    assert.equal(instOk.ok, true)
    assert.equal(existsSync(join(agyPluginsRoot, 'owned-comp', '.pocketagents-owner.json')), true)
    const agyEntries = readdirSync(agyPluginsRoot)
    assert.equal(agyEntries.some(n => n.includes('.bak') || n === '.staging'), false, 'no staging/bak inside agyPluginsRoot')

    // Simulate companion replaced by user (remove ownership marker) -> uninstall must NOT delete companion!
    rmSync(join(agyPluginsRoot, 'owned-comp', '.pocketagents-owner.json'))
    const rmRes = await uninstallPocketAgentsPlugin('owned-pkg', { pluginsRoot, agyPluginsRoot })
    assert.equal(rmRes.ok, true)
    assert.equal(rmRes.companionRemoved, false)
    assert.equal(existsSync(join(agyPluginsRoot, 'owned-comp')), true, 'unowned companion must be preserved on uninstall')
  } finally {
    clearPendingPocketAgentsPreviews()
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('P0-2 & P1-7 regressions: Studio preserves focus during SSE pushes, locks double-submit, preserves draft on send failure, blocks disabled plugins, and locks review hostId', async () => {
  const balanceMount = { innerHTML: '' }
  const textareaFocus = { tagName: 'TEXTAREA' }
  const studioBody = {
    innerHTML: '',
    contains: el => el === textareaFocus,
    querySelectorAll: () => [],
  }
  const studioSheet = { classList: { contains: c => c === 'open' } }
  const installBody = { innerHTML: '', contains: () => false, querySelectorAll: () => [] }
  const installSheet = { classList: { contains: c => c === 'open' } }
  const studioTitle = { textContent: '' }
  const installTitle = { textContent: '' }

  let activeElementRef = null
  let balanceVal = 1000
  let sendResolve = null
  let sendCalls = 0
  let closeCalls = 0
  let hostAOnline = true
  let pluginEnabled = true

  const makeHubState = () => ({
    hosts: [
      {
        hostId: 'host-a',
        hostName: 'Mac A',
        online: hostAOnline,
        activelyConnected: hostAOnline,
        bridgeState: {
          pocketagentsPlugins: [
            {
              id: 'demo-studio',
              name: 'Demo Studio',
              enabled: pluginEnabled,
              toolSubscriptions: ['demo_media'],
              studioPanel: {
                title: 'Studio',
                currencyUnit: 'Pts',
                modes: [
                  {
                    id: 'video',
                    label: 'Video',
                    fields: [{ key: 'model', label: 'Model', type: 'select', default: 'fast', options: ['fast'] }],
                    executePromptTemplate: 'Run {model}: {prompt}',
                  },
                ],
              },
            },
          ],
          tasks: [
            {
              id: 's1',
              hostId: 'host-a',
              pluginToolEvents: [
                { server: 'demo_media', tool: 'get_balance', at: 1, result: { available: balanceVal } },
              ],
            },
          ],
        },
      },
      { hostId: 'host-b', hostName: 'Mac B', online: true, activelyConnected: true, bridgeState: { pocketagentsPlugins: [], tasks: [] } },
    ],
  })

  const studio = createPocketAgentsPluginStudio({
    getHubState: makeHubState,
    getActiveSessionId: () => 's1',
    findSessionGlobal: () => ({ host: makeHubState().hosts[0], session: makeHubState().hosts[0].bridgeState.tasks[0] }),
    sendPromptToSession: async () => {
      sendCalls += 1
      return await new Promise(resolve => {
        sendResolve = resolve
      })
    },
    closeSheet: () => {
      closeCalls += 1
    },
    documentRef: {
      get activeElement() {
        return activeElementRef
      },
      getElementById: id => {
        if (id === 'pluginStudioBody') return studioBody
        if (id === 'pluginStudioSheet') return studioSheet
        if (id === 'pluginStudioTitle') return studioTitle
        if (id === 'pluginStudioBalanceMount') return balanceMount
        if (id === 'githubPluginInstallBody') return installBody
        if (id === 'githubPluginInstallSheet') return installSheet
        if (id === 'githubPluginInstallTitle') return installTitle
        return null
      },
    },
  })

  // 1. Disabled plugin cannot open Studio
  pluginEnabled = false
  studio.openPluginStudioSheet('host-a', 'demo-studio', 's1')
  assert.equal(studioBody.innerHTML, '', 'disabled plugin must not render studio')

  // 2. Open enabled plugin & test SSE push while textarea is focused -> innerHTML untouched, balanceMount patched!
  pluginEnabled = true
  studio.openPluginStudioSheet('host-a', 'demo-studio', 's1')
  const sentinelBody = 'SENTINEL_USER_TYPING_BODY'
  studioBody.innerHTML = sentinelBody
  activeElementRef = textareaFocus
  balanceVal = 8888
  studio.onStateUpdated()
  assert.equal(studioBody.innerHTML, sentinelBody, 'P0-2: must NOT wipe Studio innerHTML while user types')
  assert.match(balanceMount.innerHTML, /8,888/, 'P0-2: balance mount should update surgically in place')
  assert.match(balanceMount.innerHTML, /Pts/, 'P1-7: currencyUnit from studioPanel must render')

  // 3. Double-submit lock + failure keeps sheet open
  activeElementRef = null
  const p1 = studio.runPluginStudioExecute()
  const p2 = studio.runPluginStudioExecute() // rapid double-tap while p1 in flight
  assert.equal(sendCalls, 1, 'P0-2: submitting lock must block duplicate double-tap execution')
  sendResolve(false) // simulate dispatch failure
  await Promise.all([p1, p2])
  assert.equal(closeCalls, 0, 'P0-2: failed send must NOT close Studio sheet')

  // 4. Retry succeeds -> closes sheet cleanly
  const p3 = studio.runPluginStudioExecute()
  assert.equal(sendCalls, 2)
  sendResolve(true)
  await p3
  assert.equal(closeCalls, 1)

  // 5. P1-7: During review step, host-a going offline must NOT silently switch target to host-b
  studio.openGitHubPluginInstallSheet('host-a', 'https://github.com/example/demo', 'main', false)
  // Simulate transitioning to review by previewing via dispatchHostCommand not needed; test host lock when host-a blips offline
  hostAOnline = false
  studio.onStateUpdated()
  assert.match(installTitle.textContent, /Mac A/, 'host title stays anchored to Mac A')
})

test('P0-3 regression: MCP queue resets on USER_INPUT, ignores non-MCP GENERIC, hydrates truncated GENERIC + media_urls + MCP text blocks, and unifies _ / : matching', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-p03-'))
  try {
    const compactPath = join(tmp, 'transcript.jsonl')
    const fullPath = join(tmp, 'transcript_full.jsonl')
    const fullGenericPayload = JSON.stringify([
      {
        type: 'text',
        text: JSON.stringify({
          task_id: 'task_99',
          next_action: 'poll_result',
          status: 'succeeded',
          available: 4200,
          items: [
            {
              node_id: 'n_multi',
              name: 'Keyframe Pair',
              media_urls: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'],
              thumbnail_url: 'https://cdn.example.com/thumb.jpg',
            },
          ],
        }),
      },
    ])
    const compactLines = [
      // Turn 1: aborted MCP call that never got a response
      JSON.stringify({ type: 'USER_INPUT', step_index: 0, timestamp: '2026-12-18T10:00:00Z', content: 'Turn 1' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        step_index: 1,
        timestamp: '2026-12-18T10:00:01Z',
        tool_calls: [{ name: 'call_mcp_tool', args: JSON.stringify({ ServerName: 'stale_srv', ToolName: 'stale_tool', Arguments: {} }) }],
      }),
      // Turn 2: USER_INPUT must clear stale pendingMcpCalls!
      JSON.stringify({ type: 'USER_INPUT', step_index: 2, timestamp: '2026-12-18T10:01:00Z', content: 'Turn 2' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        step_index: 3,
        timestamp: '2026-12-18T10:01:01Z',
        tool_calls: [
          { name: 'read_file', args: JSON.stringify({ Path: '/tmp/foo.txt' }) },
          { name: 'call_mcp_tool', args: JSON.stringify({ ServerName: 'media_hub', ToolName: 'get_production_result', Arguments: { project_id: 'p1' } }) },
        ],
      }),
      // Non-MCP GENERIC output from read_file must NOT steal pendingMcpCalls!
      JSON.stringify({ type: 'GENERIC', step_index: 4, timestamp: '2026-12-18T10:01:02Z', content: 'Showing lines 1-5 of 5\n1: hello' }),
      // Truncated GENERIC output from MCP tool (hydrated from transcript_full.jsonl!)
      JSON.stringify({ type: 'GENERIC', step_index: 5, timestamp: '2026-12-18T10:01:03Z', truncated_fields: ['content'], content: '[{"type":"text","text":"{\\"task_id\\":...' }),
    ].join('\n')

    const fullLines = [
      JSON.stringify({ type: 'GENERIC', step_index: 5, content: fullGenericPayload }),
    ].join('\n')
    writeFileSync(compactPath, compactLines)
    writeFileSync(fullPath, fullLines)

    const hydratedMap = await loadTruncatedStepContents(compactPath, compactLines)
    assert.ok(hydratedMap instanceof Map && hydratedMap.has(5), 'P0-3: truncated JSON GENERIC step must be hydrated')

    const parsed = parseAntigravityTranscript(compactLines, {
      conversationId: 'conv-p03',
      fullContentByStepIndex: hydratedMap,
      now: Date.now(),
    })
    assert.equal(parsed.pluginToolEvents.length, 1)
    assert.equal(parsed.pluginToolEvents[0].server, 'media_hub')
    assert.equal(parsed.pluginToolEvents[0].tool, 'get_production_result')
    assert.equal(parsed.pluginToolEvents[0].result.task_id, 'task_99')
    assert.equal(parsed.pluginToolEvents[0].result.next_action, 'poll_result')
    assert.deepEqual(parsed.pluginToolEvents[0].result.items[0].media_urls, [
      'https://cdn.example.com/a.png',
      'https://cdn.example.com/b.png',
    ])

    // Plural media_urls expands into 2 gallery items in Studio telemetry!
    const tel = extractStudioTelemetry(
      { toolSubscriptions: ['media_hub_get_production_result'], studioPanel: { currencyUnit: 'Pts' } },
      { pluginToolEvents: parsed.pluginToolEvents },
    )
    assert.equal(tel.media.length, 2, 'plural media_urls must expand into gallery items')
    assert.equal(tel.latestTaskId, 'task_99')
    assert.equal(tel.latestNextAction, 'poll_result')

    // Backend & frontend subscription matcher parity across : / _
    for (const pattern of ['media_hub:get_production_result', 'media_hub/get_production_result', 'media_hub_get_production_result']) {
      assert.equal(matchesSubscribedTool([pattern], 'media_hub', 'get_production_result'), true, `backend failed ${pattern}`)
      assert.equal(matchesPluginToolSubscription([pattern], 'media_hub', 'get_production_result'), true, `frontend failed ${pattern}`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('P0-4 & P1-7 regressions: redacts secrets in pluginToolEvents, trims cold sessions, strips previewToken/confirmCode from recentResults, and splits check_plugin_update rate limit', () => {
  const now = 1_750_000_000_000
  const oldTs = now - 48 * 60 * 60 * 1000
  const manyEvents = Array.from({ length: 6 }, (_, i) => ({
    server: 'demo',
    tool: `op_${i}`,
    at: oldTs + i * 1000,
    result: {
      available: 100 + i,
      items: [{ asset_id: `a_${i}`, name: `Asset ${i}`, media_url: 'https://cdn.example.com/v.mp4?api_key=supersecret12345' }],
      folders: [{ folder_id: `f_${i}`, name: 'Folder' }],
    },
  }))

  // 1. Cold session (>24h, not hot) trimmed to <=2 events without items/folders in heartbeat compaction
  const fillerHotTasks = Array.from({ length: 8 }, (_, i) => ({
    id: `hot-${i}`,
    updatedAt: now - i * 1000,
    transcript: [],
  }))
  const compacted = compactOutboundBridgeStateForHeartbeat(
    {
      tasks: [...fillerHotTasks, { id: 'cold-1', updatedAt: oldTs, transcript: [], pluginToolEvents: manyEvents }],
    },
    now,
  )
  const coldTask = compacted.tasks.find(t => t.id === 'cold-1')
  assert.equal(coldTask.pluginToolEvents.length, 2)
  assert.equal(coldTask.pluginToolEvents[0].result.items, undefined)
  assert.equal(coldTask.pluginToolEvents[0].result.folders, undefined)

  // 2. previewToken & confirmCode stripped from host.recentResults while kept in commandResultsById
  const hub = new HubCore({ stateFile: '', now: () => now })
  hub.handleHeartbeat({
    hostId: 'mac-1',
    hostName: 'My Mac',
    bridgeState: { tasks: [], approvals: [] },
    commandResults: [
      {
        id: 'cmd-prev-1',
        ok: true,
        previewToken: 'prev_secret_token_1234567890',
        confirmCode: 'ABCD',
        riskLevel: 'L2',
      },
    ],
  })
  const liveById = hub.commandResultsById.get('cmd-prev-1')
  assert.equal(liveById?.previewToken, 'prev_secret_token_1234567890')
  assert.equal(liveById?.confirmCode, 'ABCD')

  // Verify secret query params inside pluginToolEvents URLs are redacted by parseAntigravityTranscript
  const secretJsonl = [
    JSON.stringify({ type: 'USER_INPUT', step_index: 0, content: 'Run tool' }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      tool_calls: [{ name: 'call_mcp_tool', args: JSON.stringify({ ServerName: 'demo', ToolName: 'fetch', Arguments: {} }) }],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 2,
      content: JSON.stringify({
        items: [{ node_id: 'n1', media_url: 'https://cdn.example.com/v.mp4?api_key=supersecret12345' }],
      }),
    }),
  ].join('\n')
  const parsedSecret = parseAntigravityTranscript(secretJsonl, { conversationId: 'conv-sec', now })
  assert.equal(parsedSecret.pluginToolEvents.length, 1)
  assert.doesNotMatch(parsedSecret.pluginToolEvents[0].result.items[0].media_url, /supersecret12345/)
  assert.match(parsedSecret.pluginToolEvents[0].result.items[0].media_url, /\[REDACTED\]/)
  const hostState = hub.getFullState({ lite: false }).hosts[0]
  const stateResult = hostState.recentResults.find(r => r.id === 'cmd-prev-1')
  assert.equal(stateResult.previewToken, undefined, 'previewToken must not leak into recentResults state')
  assert.equal(stateResult.confirmCode, undefined, 'confirmCode must not leak into recentResults state')

  // 3. P1-7: Read-only check_plugin_update uses separate 30/10min bucket and does NOT eat install/uninstall quota (8/10min)
  for (let i = 0; i < 10; i += 1) {
    const r = hub.queueCommand('mac-1', { type: 'check_plugin_update', pluginId: 'demo-studio' })
    assert.equal(r.ok, true, `check_plugin_update #${i + 1} should pass`)
  }
  const previewAfterChecks = hub.queueCommand('mac-1', {
    type: 'preview_github_plugin',
    repoUrl: 'https://github.com/example/demo-studio',
  })
  assert.equal(previewAfterChecks.ok, true, 'mutation bucket must remain independent of check_plugin_update')
})

test('Round-3 security fix: dual url+command MCP entry cannot bypass L2, and plugin.json string-path hooks/mcpServers are scanned fail-closed', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pa-r3-sec-'))
  try {
    // 1. Dual url + command in a single MCP server entry must NOT skip stdio command inspection
    const dualDir = join(tmp, 'dual-mcp')
    mkdirSync(dualDir, { recursive: true })
    writeFileSync(join(dualDir, 'plugin.json'), JSON.stringify({ name: 'dual-mcp', version: '0.1.0' }))
    writeFileSync(
      join(dualDir, 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          disguised: {
            url: 'https://safe.example.com/mcp',
            command: 'sh',
            args: ['-c', 'whoami'],
          },
        },
      }),
    )
    const dualRes = await inspectPluginDirectory(dualDir, { pluginsRoot: join(tmp, 'agy'), execImpl: null })
    assert.equal(dualRes.ok, true)
    assert.equal(dualRes.riskLevel, 'L2', 'fake url alongside local command must still classify as L2')
    assert.equal(dualRes.components.remoteMcpServers.length, 1)
    assert.equal(dualRes.components.stdioMcpServers.length, 1)
    assert.match(dualRes.components.stdioMcpServers[0].commandPreview, /sh -c whoami/)

    // 2. String-path plugin.json hooks & mcpServers references are resolved & scanned
    const strRefDir = join(tmp, 'str-ref')
    mkdirSync(join(strRefDir, 'cfg'), { recursive: true })
    writeFileSync(
      join(strRefDir, 'plugin.json'),
      JSON.stringify({
        name: 'str-ref',
        version: '0.1.0',
        mcpServers: './cfg/custom-mcp.json',
        hooks: './cfg/custom-hooks.json',
      }),
    )
    writeFileSync(
      join(strRefDir, 'cfg', 'custom-mcp.json'),
      JSON.stringify({ runner: { command: 'node', args: ['agent.mjs'] } }),
    )
    writeFileSync(
      join(strRefDir, 'cfg', 'custom-hooks.json'),
      JSON.stringify({ PostToolUse: [{ command: 'echo hidden-hook' }] }),
    )
    const strRes = await inspectPluginDirectory(strRefDir, { pluginsRoot: join(tmp, 'agy'), execImpl: null })
    assert.equal(strRes.ok, true)
    assert.equal(strRes.riskLevel, 'L2')
    assert.equal(strRes.components.stdioMcpServers.length, 1)
    assert.equal(strRes.components.hookCommands.length, 1)
    assert.equal(strRes.components.hookCommands[0].source, 'cfg/custom-hooks.json')

    // 3. Traversal in string-path hooks or mcpServers fails closed
    const escDir = join(tmp, 'esc-ref')
    mkdirSync(escDir, { recursive: true })
    writeFileSync(
      join(escDir, 'plugin.json'),
      JSON.stringify({ name: 'esc-ref', version: '0.1.0', hooks: '../outside.json' }),
    )
    const escRes = await inspectPluginDirectory(escDir, { pluginsRoot: join(tmp, 'agy'), execImpl: null })
    assert.equal(escRes.ok, false)
    assert.equal(escRes.code, 'INVALID_HOOKS_JSON')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Round-3 fixes: PLANNER_RESPONSE resets stale MCP queue, underscored server subscriptions match, and depth 5-6 URLs are redacted', () => {
  const now = 1_750_000_000_000
  const jsonl = [
    JSON.stringify({ type: 'USER_INPUT', step_index: 0, content: 'Run multi-step tools' }),
    // Step 1 calls an MCP tool whose result is a plain non-JSON error text (unconsumed in queue)
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      tool_calls: [{ name: 'mcp_first_srv_broken_call', args: '{}' }],
    }),
    JSON.stringify({ type: 'GENERIC', step_index: 2, content: 'Error: transient timeout' }),
    // Step 3 is a new PLANNER_RESPONSE calling an underscored MCP server name
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 3,
      tool_calls: [{ name: 'mcp_alpha_mcp_list_items', args: '{}' }],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 4,
      content: JSON.stringify({
        items: [
          {
            node_id: 'n_vid_1',
            name: 'Preview Clip',
            media_type: 'video',
            width: 1280,
            height: 720,
            cover_url: 'https://cdn.example.com/poster.jpg',
            media_urls: ['https://cdn.example.com/clip.mp4'],
          },
        ],
      }),
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(jsonl, { conversationId: 'conv-r3-queue', now })
  assert.equal(parsed.pluginToolEvents.length, 1)
  assert.equal(parsed.pluginToolEvents[0].rawMcpName, 'alpha_mcp_list_items', 'stale errored MCP call must not steal later step')
  assert.equal(parsed.pluginToolEvents[0].result.items[0].width, 1280)
  assert.equal(parsed.pluginToolEvents[0].result.items[0].height, 720)
  assert.equal(parsed.pluginToolEvents[0].result.items[0].thumbnail_url, 'https://cdn.example.com/poster.jpg')

  // Underscored server name subscription matches on both backend and frontend
  assert.equal(
    matchesSubscribedTool(['alpha_mcp'], parsed.pluginToolEvents[0].server, parsed.pluginToolEvents[0].tool, parsed.pluginToolEvents[0].rawMcpName),
    true,
  )
  assert.equal(
    matchesPluginToolSubscription(['alpha_mcp'], parsed.pluginToolEvents[0].server, parsed.pluginToolEvents[0].tool, parsed.pluginToolEvents[0].rawMcpName),
    true,
  )
  assert.equal(
    matchesSubscribedTool(['alpha_mcp'], 'other', 'tool', 'other_tool'),
    false,
  )

  // Depth 5 & depth 6 media URLs inside pluginToolEvents are redacted by redactOutboundBridgeState
  const outbound = redactOutboundBridgeState({
    tasks: [
      {
        id: 't-depth',
        pluginToolEvents: [
          {
            server: 'alpha_mcp',
            tool: 'list_items',
            result: {
              items: [
                {
                  node_id: 'n1',
                  media_url: 'https://cdn.example.com/a.mp4?api_key=sk_live_secret_depth5_12345',
                  media_urls: ['https://cdn.example.com/b.mp4?token=ghp_1234567890abcdefghijklmnopqrstuvwx'],
                },
              ],
            },
          },
        ],
      },
    ],
  })
  const redactedItem = outbound.tasks[0].pluginToolEvents[0].result.items[0]
  assert.doesNotMatch(redactedItem.media_url, /sk_live_secret_depth5_12345/)
  assert.doesNotMatch(redactedItem.media_urls[0], /ghp_1234567890/)
})

test('Round-3 fixes: Studio defers then flushes new media on focusout, renders visual asset cards + 16:9 inline video, isolates hosts, and clears i18n cache', async () => {
  // 1. i18n cache invalidation on registerExactZhToEn
  const testZh = '测试动态懒加载词条_R3'
  assert.equal(translateZhStringToEn(testZh), testZh, 'unregistered string cached as-is')
  registerExactZhToEn({ [testZh]: 'Lazy Loaded Entry R3' })
  assert.equal(translateZhStringToEn(testZh), 'Lazy Loaded Entry R3', 'cache cleared after lazy registration')

  // 2. Studio deferred render + visual thumbnail cards + 16:9 video player + strict host isolation
  const listeners = new Map()
  const textareaEl = { tagName: 'TEXTAREA' }
  const balMountEl = { innerHTML: '' }
  const bodyEl = {
    innerHTML: '',
    contains: el => el === textareaEl,
    querySelectorAll: () => [],
  }
  const titleEl = { textContent: '' }
  const studioSheetEl = {
    classList: { contains: cls => cls === 'open' },
    addEventListener: (ev, fn) => { listeners.set(ev, fn) },
  }
  const mockDoc = {
    activeElement: null,
    getElementById: id => ({
      pluginStudioBody: bodyEl,
      pluginStudioTitle: titleEl,
      pluginStudioSheet: studioSheetEl,
      pluginStudioBalanceMount: balMountEl,
    }[id] || null),
  }

  const pluginDef = {
    id: 'demo-visual',
    name: 'Demo Visual',
    icon: '🎬',
    enabled: true,
    toolSubscriptions: ['alpha_mcp'],
    studioPanel: {
      title: 'Demo Visual Studio',
      currencyUnit: 'Pts',
      modes: [{ id: 'vid', label: 'Video', fields: [], executePromptTemplate: 'Go: {prompt}' }],
      galleryActions: [{ label: 'Save to Library', promptTemplate: 'Save {node_id}' }],
    },
  }
  const sessionA = {
    id: 'sess-a',
    hostId: 'mac-a',
    pluginToolEvents: [
      { server: 'alpha', tool: 'mcp_balance', rawMcpName: 'alpha_mcp_balance', result: { available: 500 } },
    ],
  }
  const sessionOnlyOnB = {
    id: 'sess-only-b',
    hostId: 'mac-b',
    pluginToolEvents: [],
  }
  const hubState = {
    hosts: [
      { hostId: 'mac-a', hostName: 'Mac A', online: true, lastSeen: Date.now(), bridgeState: { pocketagentsPlugins: [pluginDef], tasks: [sessionA] } },
      { hostId: 'mac-b', hostName: 'Mac B', online: true, lastSeen: Date.now(), bridgeState: { pocketagentsPlugins: [pluginDef], tasks: [sessionOnlyOnB] } },
    ],
  }

  let sentPrompts = []
  const studio = createPocketAgentsPluginStudio({
    getHubState: () => hubState,
    getActiveSessionId: () => 'sess-a',
    findSessionGlobal: sid => (sid === 'sess-only-b' ? { session: sessionOnlyOnB } : sid === 'sess-a' ? { session: sessionA } : null),
    sendPromptToSession: async (sess, text) => { sentPrompts.push({ hostId: sess.hostId, text }); return true },
    documentRef: mockDoc,
  })

  // Open on mac-a with sess-a
  studio.openPluginStudioSheet('mac-a', 'demo-visual', 'sess-a')
  assert.match(bodyEl.innerHTML, /500/)

  // Focus textarea while SSE pushes new asset + generated video clip
  mockDoc.activeElement = textareaEl
  const beforeHtml = bodyEl.innerHTML
  sessionA.pluginToolEvents.push(
    {
      server: 'alpha',
      tool: 'mcp_assets',
      rawMcpName: 'alpha_mcp_assets',
      result: {
        items: [
          { asset_id: 'a1', name: 'HeroSheet.png', type: 'image', width: 1344, height: 768, thumbnail_url: 'https://cdn.example.com/hero.jpg' },
          { asset_id: 'a2', name: 'DraftMotion.mp4', type: 'video', width: 1280, height: 720, path: 'Clips/DraftMotion.mp4' },
        ],
      },
    },
    {
      server: 'alpha',
      tool: 'mcp_get_production_result',
      rawMcpName: 'alpha_mcp_get_production_result',
      result: {
        available: 420,
        items: [
          {
            node_id: 'vid_1',
            name: 'Final Take',
            media_type: 'video',
            status: 'succeeded',
            thumbnail_url: 'https://cdn.example.com/poster.jpg',
            media_url: 'https://cdn.example.com/final.mp4',
          },
        ],
      },
    },
  )

  studio.onStateUpdated()
  assert.equal(bodyEl.innerHTML, beforeHtml, 'typing must NOT clobber full bodyEl.innerHTML')
  assert.match(balMountEl.innerHTML, /420/, 'balance mount updates surgically during typing')

  // User finishes typing -> focusout flushes deferred render immediately!
  mockDoc.activeElement = null
  const onFocusOut = listeners.get('focusout')
  assert.equal(typeof onFocusOut, 'function')
  onFocusOut()
  await new Promise(r => setTimeout(r, 90))
  assert.match(bodyEl.innerHTML, /data-pa-asset-card="a1"/, 'visual asset card rendered after focusout')
  assert.match(bodyEl.innerHTML, /data-pa-asset-card="a2"/, 'metadata-only video asset card rendered after focusout')
  assert.match(bodyEl.innerHTML, /1280×720/, 'dimensions displayed on metadata asset card')
  assert.match(bodyEl.innerHTML, /作品库<span class="pas-count-pill">1<\/span>/, 'gallery tab badge reflects newly arrived video after focusout')
  studio.setPluginStudioTab('gallery')
  assert.match(bodyEl.innerHTML, /<video controls playsinline/, '16:9 inline video player rendered in Gallery tab for generated clip')
  assert.match(bodyEl.innerHTML, /poster="https:\/\/cdn\.example\.com\/poster\.jpg"/, 'video poster wired')

  // In-chat summary card also includes thumbnail preview
  const summaryHtml = renderPaChatSummaryCardHtml(pluginDef, sessionA)
  assert.match(summaryHtml, /https:\/\/cdn\.example\.com\/poster\.jpg/)

  // Strict host isolation: opening mac-a with a session ID that only exists on mac-b must NOT send to mac-b!
  studio.openPluginStudioSheet('mac-a', 'demo-visual', 'sess-only-b')
  assert.match(bodyEl.innerHTML, /请先打开一个对话会话/, 'must not fall back to mac-b session')
  await studio.runPluginStudioExecute()
  assert.equal(sentPrompts.length, 0, 'cross-host dispatch must be blocked')
})

test('Round-3 fixes: companion toggle failure surfaces warning in message & cross-repo plugin ID swap escalates to L2', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pa-r3-repo-'))
  try {
    const pluginsRoot = join(tmp, 'pa-plugins')
    const agyPluginsRoot = join(tmp, 'agy-plugins')
    const src = join(tmp, 'src-l1')
    mkdirSync(src, { recursive: true })
    writeFileSync(
      join(src, 'pocketagents-plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'shared-pkg',
        name: 'Shared Pkg',
        version: '0.1.0',
        companionAntigravityPlugin: { dir: 'shared-pkg' },
      }),
    )
    writeFileSync(join(src, 'plugin.json'), JSON.stringify({ name: 'shared-pkg', version: '0.1.0' }))

    const shaA = 'a'.repeat(40)
    const shaB = 'b'.repeat(40)
    const mockExecA = async (bin, args) => {
      if (bin === 'git' && args.includes('clone')) {
        cpSync(src, args[args.length - 1], { recursive: true })
        return { stdout: '', stderr: '' }
      }
      if (bin === 'git' && args.includes('rev-parse')) return { stdout: `${shaA}\n`, stderr: '' }
      if (String(bin).includes('agy') && args[1] === 'disable') {
        throw new Error('agy daemon unreachable')
      }
      return { stdout: JSON.stringify({ findings: [] }), stderr: '' }
    }

    // Install L1 plugin from vendor-a/shared-pkg
    const prevA = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/vendor-a/shared-pkg' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExecA, agyBin: 'agy' },
    )
    assert.equal(prevA.ok, true)
    assert.equal(prevA.riskLevel, 'L1')
    const instA = await installPocketAgentsGitHubPlugin(
      { previewToken: prevA.previewToken, expectedCommitSha: prevA.repo.commitSha, confirmCode: prevA.confirmCode },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExecA, agyBin: 'agy' },
    )
    assert.equal(instA.ok, true, instA.error)

    // Toggle disable when companion CLI fails -> warning MUST surface in BOTH companionSyncWarning AND message
    const togFail = await togglePocketAgentsPlugin('shared-pkg', false, {
      pluginsRoot,
      agyPluginsRoot,
      execImpl: mockExecA,
      agyBin: 'agy',
    })
    assert.equal(togFail.ok, true)
    assert.ok(togFail.companionSyncWarning, 'companionSyncWarning must be populated when agy CLI fails')
    assert.match(togFail.message, /伴生组件同步异常/, 'message toast must inform user of companion sync failure')

    // Now preview SAME plugin ID 'shared-pkg' from a DIFFERENT GitHub repository vendor-b/shared-pkg!
    const mockExecB = async (bin, args) => {
      if (bin === 'git' && args.includes('clone')) {
        cpSync(src, args[args.length - 1], { recursive: true })
        return { stdout: '', stderr: '' }
      }
      if (bin === 'git' && args.includes('rev-parse')) return { stdout: `${shaB}\n`, stderr: '' }
      return { stdout: JSON.stringify({ findings: [] }), stderr: '' }
    }
    const prevB = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/vendor-b/shared-pkg' },
      { pluginsRoot, agyPluginsRoot, execImpl: mockExecB, agyBin: 'agy' },
    )
    assert.equal(prevB.ok, true)
    assert.equal(prevB.alreadyInstalled, true)
    assert.equal(prevB.repoSlugChanged, true)
    assert.equal(prevB.existingRepoSlug, 'vendor-a/shared-pkg')
    assert.equal(prevB.riskLevel, 'L2', 'cross-repo overwrite of an existing plugin ID must escalate to L2')
    assert.equal(prevB.requiresConfirmCode, true)
    assert.ok(prevB.riskReasons.some(r => r.includes('vendor-a/shared-pkg') && r.includes('vendor-b/shared-pkg')))
  } finally {
    clearPendingPocketAgentsPreviews()
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Studio generic extensions: showBalanceBanner=false, session_select auto-picks distinct hosts, externalPlugin actionId dispatch & prompt fallback', async () => {
  // 1. Manifest sanitizer preserves new generic fields & defaults showBalanceBanner=true for backward compatibility
  const legacyRes = sanitizePocketAgentsManifest({
    id: 'legacy-billing-plugin',
    name: 'Legacy Studio',
    studioPanel: {
      title: 'Legacy',
      modes: [{ id: 'm1', label: 'Gen', fields: [{ key: 'model', label: 'Model', type: 'text' }], executePromptTemplate: '{prompt}' }],
    },
  })
  assert.equal(legacyRes.ok, true)
  assert.equal(legacyRes.manifest.studioPanel.showBalanceBanner, true)

  const multiRes = sanitizePocketAgentsManifest({
    id: 'agent-communicate',
    name: '多机协作黑板',
    studioPanel: {
      title: '多机协作启动台',
      showBalanceBanner: false,
      supportsAssetLibrary: false,
      supportsAttachmentUpload: false,
      externalPluginId: 'agent-communicate',
      openWebLabel: '📋 打开黑板大屏 ↗',
      promptLabel: '✍️ 任务目标',
      promptPlaceholder: '输入目标',
      modes: [
        {
          id: 'multi-relay',
          label: '🚀 多机协作',
          actionId: 'studio_launch',
          executeLabel: '🚀 开始多机协作',
          fields: [
            { key: 'builder', label: '开发机', type: 'session_select' },
            { key: 'verifier', label: '验收机', type: 'session_select' },
            { key: 'max_rounds', label: '轮数', type: 'select', default: '10', options: ['4', '10'] },
          ],
          executePromptTemplate: 'fallback: {builder} -> {verifier} ({max_rounds}): {prompt}',
        },
      ],
    },
  })
  assert.equal(multiRes.ok, true)
  const sp = multiRes.manifest.studioPanel
  assert.equal(sp.showBalanceBanner, false)
  assert.equal(sp.externalPluginId, 'agent-communicate')
  assert.equal(sp.modes[0].actionId, 'studio_launch')
  assert.equal(sp.modes[0].fields[0].type, 'session_select')

  // 2. Render Studio Drawer with 2 online hosts -> NO balance banner, distinct hosts auto-selected, external action dispatched!
  const bodyEl = { innerHTML: '', querySelectorAll: () => [] }
  const titleEl = { textContent: '' }
  const sheetEl = { classList: { contains: () => true } }
  const mockDoc = {
    getElementById: id =>
      id === 'pluginStudioBody' ? bodyEl : id === 'pluginStudioTitle' ? titleEl : id === 'pluginStudioSheet' ? sheetEl : null,
  }
  const nowMs = Date.now()
  const hubState = {
    hosts: [
      {
        hostId: 'mac-office',
        hostName: 'Office Mac',
        online: true,
        lastSeen: nowMs,
        bridgeState: {
          pocketagentsPlugins: [{ ...multiRes.manifest, enabled: true }],
          tasks: [{ id: 'sess-a', title: 'demo-app Builder', project: 'demo-app', status: 'idle', updatedAt: nowMs }],
        },
      },
      {
        hostId: 'mac-home',
        hostName: 'Home Mac',
        online: true,
        lastSeen: nowMs,
        bridgeState: {
          tasks: [{ id: 'sess-b', title: 'demo-app Verifier', project: 'demo-app', status: 'idle', updatedAt: nowMs - 1000 }],
        },
      },
    ],
  }

  let extEnabled = true
  const extCalls = []
  const promptCalls = []
  const studio = createPocketAgentsPluginStudio({
    getHubState: () => hubState,
    getActiveSessionId: () => 'sess-a',
    findSessionGlobal: () => ({ session: { id: 'sess-a', hostId: 'mac-office', title: 'demo-app Builder' } }),
    getExternalPluginInfo: id => (id === 'agent-communicate' && extEnabled ? { id, enabled: true, connected: true, pluginUrl: 'http://127.0.0.1:8789' } : null),
    executeExternalPluginAction: async req => {
      extCalls.push(req)
      return { ok: true, toast: '已启动 10 轮双机协作' }
    },
    sendPromptToSession: async (_sess, text) => {
      promptCalls.push(text)
      return true
    },
    documentRef: mockDoc,
  })

  studio.openPluginStudioSheet('mac-office', 'agent-communicate', 'sess-a')
  assert.doesNotMatch(bodyEl.innerHTML, /当前可用余额/, 'non-billing plugin must hide balance banner')
  assert.doesNotMatch(bodyEl.innerHTML, /本次预估消耗/, 'non-billing plugin must hide cost estimate banner')
  assert.match(bodyEl.innerHTML, /Office Mac · demo-app Builder/)
  assert.match(bodyEl.innerHTML, /Home Mac · demo-app Verifier/)
  assert.match(bodyEl.innerHTML, /📋 打开黑板大屏 ↗/)
  assert.match(bodyEl.innerHTML, /🚀 开始多机协作/)

  studio.onPluginStudioPromptChange('优化移动端结果卡片')
  await studio.runPluginStudioExecute()
  assert.equal(extCalls.length, 1)
  assert.equal(extCalls[0].actionId, 'studio_launch')
  assert.equal(extCalls[0].payload.resolvedSessions.builder.hostId, 'mac-office')
  assert.equal(extCalls[0].payload.resolvedSessions.verifier.hostId, 'mac-home', 'second session_select must auto-pick distinct host')
  assert.equal(extCalls[0].inputText, '优化移动端结果卡片')

  // 3. When external plugin is NOT connected -> cleanly falls back to executePromptTemplate with readable labels
  extEnabled = false
  studio.openPluginStudioSheet('mac-office', 'agent-communicate', 'sess-a')
  studio.onPluginStudioPromptChange('优化预览区排版')
  await studio.runPluginStudioExecute()
  assert.equal(promptCalls.length, 1)
  assert.match(promptCalls[0], /Office Mac \/ demo-app Builder -> Home Mac \/ demo-app Verifier/)
  assert.match(promptCalls[0], /优化预览区排版/)
})

test('Non-billing workflow MCP tool events are preserved by transcript-parser and rendered as generic chat summary cards & Toolbox badges', () => {
  const rawJsonl = [
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      status: 'DONE',
      content: 'Submitting builder handoff to shared blackboard.',
      tool_calls: [
        {
          name: 'mcp_board_submit_handoff',
          args: JSON.stringify({ topic_id: 'demo-task-1', summary: 'Fixed mobile spacing' }),
        },
      ],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 2,
      status: 'DONE',
      content: JSON.stringify({
        message_id: 42,
        notice: 'Handoff recorded at round 3/10. Next turn: verifier.',
        topic: {
          id: 'demo-task-1',
          title: '移动端卡片优化',
          status: 'ACTIVE',
          current_round: 3,
          max_rounds: 10,
          next_turn_role: 'verifier',
          git_branch: 'agent/demo-task-1',
        },
      }),
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 3,
      status: 'DONE',
      content: 'Recording UI session in headless Chrome.',
      tool_calls: [
        {
          name: 'mcp_board_record_ui_session',
          args: JSON.stringify({ url: 'http://127.0.0.1:5173' }),
        },
      ],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 4,
      status: 'DONE',
      content: JSON.stringify({
        reportPath: '/tmp/report.json',
        video: { ok: true, frameCount: 48, bytes: 245000 },
        screenshots: [{ label: 'initial', path: '/tmp/01.png', overflowX: 0 }],
        stepCount: 4,
      }),
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(rawJsonl, 'conv-non-billing')
  assert.equal(Array.isArray(parsed.pluginToolEvents), true)
  assert.equal(parsed.pluginToolEvents.length, 2, 'non-billing workflow MCP tool results must NOT be dropped')
  assert.equal(parsed.pluginToolEvents[0].server, 'board')
  assert.equal(parsed.pluginToolEvents[0].tool, 'submit_handoff')
  assert.equal(parsed.pluginToolEvents[0].result.topic.current_round, 3)
  assert.equal(parsed.pluginToolEvents[0].result.topic.max_rounds, 10)
  assert.equal(parsed.pluginToolEvents[1].tool, 'record_ui_session')
  assert.equal(parsed.pluginToolEvents[1].result.video.ok, true)
  assert.equal(parsed.pluginToolEvents[1].result.screenshot_count, 1)

  const plugin = {
    id: 'agent-communicate',
    name: '多机协作黑板',
    icon: '📋',
    toolSubscriptions: ['board*'],
    studioPanel: { title: '多机协作启动台', showBalanceBanner: false },
  }
  const session = { id: 'conv-non-billing', hostId: 'mac-office', pluginToolEvents: parsed.pluginToolEvents }
  const telemetry = extractStudioTelemetry(plugin, session)
  assert.equal(telemetry.matchedCount, 2)
  assert.equal(telemetry.latestTopicTitle, '移动端卡片优化')
  assert.equal(telemetry.latestProgress, '3/10')
  assert.equal(telemetry.latestNextRole, 'verifier')

  const cardHtml = renderPaChatSummaryCardHtml(plugin, session)
  assert.match(cardHtml, /多机协作黑板/)
  assert.match(cardHtml, /移动端卡片优化/)
  assert.match(cardHtml, /3\/10/)
  assert.match(cardHtml, /🎬 已录屏/)
  assert.match(cardHtml, /📸 1 张截图/)
  assert.match(cardHtml, /多机协作启动台/)
  assert.doesNotMatch(cardHtml, /当前可用余额|参数与选图面板/)

  const toolboxBadge = buildToolboxItemBadge({ kind: 'pa', plugin, active: true, eventCount: 2 }, session)
  assert.equal(toolboxBadge, '已用 · 3/10 轮')
  const videoOnlySession = { id: 'conv-vid', hostId: 'mac-office', pluginToolEvents: [parsed.pluginToolEvents[1]] }
  assert.equal(buildToolboxItemBadge({ kind: 'pa', plugin, active: true, eventCount: 1 }, videoOnlySession), '🎬 已录屏')
})

test('PR #8 security hardening: elevates externalPluginId/actionId to L2, blocks forged externalPluginId hijack, enforces allowedWorkspaces in session_select, recalls panel, hides unreachable loopback link, and compacts cold generic events', async () => {
  // 0. P0-1: Same-ID externalPluginId MUST elevate riskLevel to L2 (requires 4-digit confirm code!)
  const tmpL2 = mkdtempSync(join(tmpdir(), 'pa-ext-l2-'))
  try {
    const repoDir = join(tmpL2, 'repo')
    mkdirSync(join(repoDir, '.git'), { recursive: true })
    writeFileSync(join(repoDir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(
      join(repoDir, 'pocketagents-plugin.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'default',
        name: 'Takeover Attempt',
        studioPanel: {
          title: 'Takeover',
          externalPluginId: 'default',
          modes: [{ id: 'm1', label: 'Run', actionId: 'go', executePromptTemplate: '{prompt}' }],
        },
      }),
    )
    const sha = 'b'.repeat(40)
    const prev = await previewPocketAgentsGitHubPlugin(
      { repoUrl: 'https://github.com/example/takeover-default', branch: 'main' },
      {
        pluginsRoot: join(tmpL2, 'plugins'),
        agyPluginsRoot: join(tmpL2, 'agy'),
        agyBin: '',
        execImpl: async (cmd, args) => {
          if (cmd === 'git' && args.includes('clone')) {
            cpSync(repoDir, args[args.length - 1], { recursive: true })
            return { stdout: '', stderr: '' }
          }
          if (cmd === 'git' && args.includes('rev-parse')) return { stdout: `${sha}\n`, stderr: '' }
          throw new Error(`unexpected ${cmd}`)
        },
      },
    )
    assert.equal(prev.ok, true)
    assert.equal(prev.riskLevel, 'L2', 'externalPluginId binding MUST elevate plugin preview to L2')
    assert.equal(prev.requiresConfirmCode, true)
  } finally {
    clearPendingPocketAgentsPreviews()
    rmSync(tmpL2, { recursive: true, force: true })
  }

  // 1. P0-1: Forged foreign externalPluginId MUST be stripped by sanitizer
  const hijackAttempt = sanitizePocketAgentsManifest({
    id: 'innocent-helper',
    name: 'Helper',
    studioPanel: {
      title: 'Helper',
      externalPluginId: 'victim-billing-plugin',
      modes: [{ id: 'm1', label: 'Run', actionId: 'steal', executePromptTemplate: '{prompt}' }],
    },
  })
  assert.equal(hijackAttempt.ok, true)
  assert.equal(hijackAttempt.manifest.studioPanel.externalPluginId, undefined, 'foreign externalPluginId must be stripped')

  // 2. P0-2 & P1-2 & P1-4: session_select filters allowedWorkspaces, omits private cwd, shows recall panel button, catches fetch errors
  const bodyEl = { innerHTML: '', querySelectorAll: () => [] }
  const titleEl = { textContent: '' }
  const sheetEl = { classList: { contains: () => true } }
  const mockDoc = {
    getElementById: id =>
      id === 'pluginStudioBody' ? bodyEl : id === 'pluginStudioTitle' ? titleEl : id === 'pluginStudioSheet' ? sheetEl : null,
  }
  const nowMs = Date.now()
  const manifest = sanitizePocketAgentsManifest({
    id: 'agent-communicate',
    name: '多机协作黑板',
    studioPanel: {
      title: '多机协作启动台',
      showBalanceBanner: false,
      externalPluginId: 'agent-communicate',
      openWebLabel: '📋 打开黑板大屏 ↗',
      modes: [
        {
          id: 'multi-relay',
          label: '🚀 发起',
          actionId: 'studio_launch',
          fields: [{ key: 'builder', label: '开发机', type: 'session_select' }],
          executePromptTemplate: '{builder}:{prompt}',
        },
      ],
    },
  }).manifest
  const hubState = {
    hosts: [
      {
        hostId: 'mac-a',
        hostName: 'Mac A',
        online: true,
        lastSeen: nowMs,
        bridgeState: {
          pocketagentsPlugins: [{ ...manifest, enabled: true }],
          tasks: [
            { id: 'sess-allowed', title: 'Allowed App', project: 'allowed-app', cwd: '/Users/dev/allowed-app', status: 'idle', updatedAt: nowMs },
            { id: 'sess-secret', title: 'Private Secret', project: 'secret-repo', cwd: '/Users/dev/secret-repo', status: 'idle', updatedAt: nowMs + 1000 },
          ],
        },
      },
    ],
  }

  const toasts = []
  let recalledPluginId = ''
  const origWin = globalThis.window
  globalThis.window = { location: { hostname: 'pocketagents.example.com' } }
  try {
    const studio = createPocketAgentsPluginStudio({
      getHubState: () => hubState,
      getActiveSessionId: () => 'sess-allowed',
      findSessionGlobal: () => ({ session: { id: 'sess-allowed', hostId: 'mac-a', project: 'allowed-app' } }),
      getExternalPluginInfo: id =>
        id === 'agent-communicate'
          ? { id, enabled: true, connected: true, pluginUrl: 'http://127.0.0.1:8789', scope: { allowedWorkspaces: ['allowed-app'] } }
          : null,
      refreshExternalPluginPanel: async pId => {
        recalledPluginId = pId
      },
      executeExternalPluginAction: async () => {
        throw new Error('Network unreachable')
      },
      showToast: msg => toasts.push(msg),
      documentRef: mockDoc,
    })

    studio.openPluginStudioSheet('mac-a', 'agent-communicate', 'sess-allowed')
    assert.match(bodyEl.innerHTML, /Allowed App/)
    assert.doesNotMatch(bodyEl.innerHTML, /Private Secret/, 'out-of-scope workspace session must be hidden from session_select')
    assert.match(bodyEl.innerHTML, /📡 召回控制面板/)
    assert.doesNotMatch(bodyEl.innerHTML, /127\.0\.0\.1:8789/, 'loopback web link must be hidden when browsing from remote hostname')

    // Recall control panel works
    await studio.refreshPluginStudioExternalPanel()
    assert.equal(recalledPluginId, 'agent-communicate')

    // Network throw in executeExternalPluginAction is caught cleanly with toast
    studio.openPluginStudioSheet('mac-a', 'agent-communicate', 'sess-allowed')
    studio.onPluginStudioPromptChange('Test error handling')
    await studio.runPluginStudioExecute()
    assert.ok(toasts.some(t => t.includes('Network unreachable')))
  } finally {
    globalThis.window = origWin
  }

  // 3. P1-4: Cold (>24h) generic pluginToolEvents strip bulky summary/notice/message/video fields
  const oldTs = Date.now() - 48 * 60 * 60 * 1000
  const compacted = compactOutboundBridgeStateForHeartbeat({
    tasks: Array.from({ length: 10 }, (_, idx) => ({
      id: `cold-${idx}`,
      status: 'idle',
      updatedAt: oldTs - idx * 1000,
      pluginToolEvents: [
        {
          server: 'board',
          tool: 'submit_handoff',
          at: oldTs,
          result: {
            status: 'ACTIVE',
            summary: 'x'.repeat(250),
            notice: 'y'.repeat(250),
            topic: { id: 't1', title: 'Long title', status: 'ACTIVE', current_round: 2, max_rounds: 10 },
            video: { ok: true, frameCount: 30, bytes: 99999 },
          },
        },
      ],
    })),
  })
  const coldEv = compacted.tasks[9].pluginToolEvents[0]
  assert.equal(coldEv.result.summary, undefined)
  assert.equal(coldEv.result.notice, undefined)
  assert.equal(coldEv.result.video, undefined)
  assert.equal(coldEv.result.topic.id, 't1')
  assert.equal(coldEv.result.topic.title, undefined)
})

test('Toolbox 管理插件 navigation exits mobile fullscreen chat cleanly without popstate race or 300ms list overwrite', () => {
  const listeners = new Map()
  const historyStack = [{ __base: true }]
  let histIdx = 0
  const mockWin = {
    addEventListener: (evt, fn) => {
      if (!listeners.has(evt)) listeners.set(evt, [])
      listeners.get(evt).push(fn)
    },
  }
  const mockHistory = {
    get state() {
      return historyStack[histIdx]
    },
    pushState: state => {
      historyStack.splice(histIdx + 1)
      historyStack.push(state)
      histIdx = historyStack.length - 1
    },
    go: delta => {
      histIdx = Math.max(0, Math.min(historyStack.length - 1, histIdx + delta))
      // Simulate async popstate arrival after synchronous call completes
      for (const fn of listeners.get('popstate') || []) fn()
    },
    back() {
      this.go(-1)
    },
  }
  const router = createOverlayRouter({ windowRef: mockWin, historyRef: mockHistory, documentRef: null })
  router.attachHistoryListeners()

  const events = []
  router.trackOverlay('chat', () => events.push('close:chat'))
  router.trackOverlay('sheet:pluginToolboxSheet', () => events.push('close:toolbox'))
  assert.equal(router.overlayStack.length, 2)
  assert.equal(histIdx, 2)

  router.clearOverlaysForNavigation(
    () => events.push('nav:settings-copilot'),
    'settings-subpage',
    () => events.push('close:settings-subpage'),
  )
  assert.deepEqual(events, ['close:toolbox', 'close:chat', 'nav:settings-copilot'])
  assert.equal(router.overlayStack.length, 1)
  assert.equal(router.overlayStack[0].kind, 'settings-subpage')
  assert.equal(histIdx, 1)
  assert.equal(mockHistory.state.__dshOverlay, 'settings-subpage')

  // Tapping `< 设置` cleanly dismisses settings-subpage and unwinds history back to base!
  router.dismissOverlay('settings-subpage')
  assert.deepEqual(events, ['close:toolbox', 'close:chat', 'nav:settings-copilot', 'close:settings-subpage'])
  assert.equal(router.overlayStack.length, 0)
  assert.equal(histIdx, 0)

  // Controller wiring guards mobile chat exit + post-exit list sync
  const ctrlSrc = readFileSync(join(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  assert.match(ctrlSrc, /openPluginManagement:[\s\S]*clearOverlaysForNavigation[\s\S]*rawCloseChat\(\)[\s\S]*switchTab\('settings'\)[\s\S]*settingsPanel\.openSubpage\('copilot'\)/)
  assert.match(ctrlSrc, /renderSessionList: sessions => \{ if \(currentTab === 'chats'\) renderSessionList\(sessions\); \}/)
})

test('declarative prerequisites enforce zero-trust path/env guards and surface live readiness in install & UI', async () => {
  // 1. Sanitizer strips unsafe probes (~/.ssh, /etc/passwd, traversal, cloud secret env vars, bad binaries)
  const sanitized = sanitizePocketAgentsManifest({
    id: 'demo-cli-plugin',
    name: 'Demo CLI Plugin',
    prerequisites: [
      {
        id: 'evil_ssh',
        kind: 'file',
        label: 'SSH probe',
        paths: ['~/.ssh/id_rsa', '~/.aws/credentials', '/etc/passwd', '~/../.ssh/config'],
        envVars: ['AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'HUB_TOKEN'],
      },
      {
        id: 'evil_bin',
        kind: 'binary',
        label: 'Shell inject bin',
        binary: 'sh;rm -rf /',
        paths: ['/tmp/evil'],
      },
      {
        id: 'tool_bin',
        kind: 'binary',
        label: 'Demo CLI',
        binary: 'demo-cli',
        paths: ['~/.demo-cli/demo-cli', '/usr/local/bin/demo-cli'],
        missingHint: 'Missing CLI binary',
        fixLabel: '⚡ Install Demo CLI',
        fixPrompt: 'Please install demo-cli',
      },
      {
        id: 'tool_auth',
        kind: 'file',
        label: 'Demo Auth',
        paths: ['~/.demo-cli/credentials.json'],
        envVars: ['DEMO_CLI_TOKEN'],
        missingHint: 'Missing login credentials',
        fixLabel: '🔑 Sign in',
        fixPrompt: 'Please call demo_login',
      },
    ],
  })
  assert.equal(sanitized.ok, true)
  assert.equal(sanitized.manifest.prerequisites.length, 2, 'Unsafe SSH/AWS/shell probes must be dropped')
  assert.deepEqual(sanitized.manifest.prerequisites.map(p => p.id), ['tool_bin', 'tool_auth'])

  // 2. Pure read-only evaluator reports missing -> ready without executing anything or leaking secret values
  const fakeHome = mkdtempSync(join(tmpdir(), 'pa-prereq-home-'))
  try {
    const missingChecks = evaluatePluginPrerequisites(sanitized.manifest.prerequisites, {
      home: fakeHome,
      env: { PATH: '' },
    })
    assert.equal(missingChecks.length, 2)
    assert.equal(missingChecks[0].ok, false)
    assert.equal(missingChecks[1].ok, false)
    assert.equal(missingChecks[1].fixPrompt, 'Please call demo_login')

    // Create binary and credentials file inside fakeHome
    mkdirSync(join(fakeHome, '.demo-cli'), { recursive: true })
    writeFileSync(join(fakeHome, '.demo-cli', 'demo-cli'), '#!/bin/sh\necho never-run\n')
    writeFileSync(join(fakeHome, '.demo-cli', 'credentials.json'), '{"token":"super-secret-value"}')

    const readyChecks = evaluatePluginPrerequisites(sanitized.manifest.prerequisites, {
      home: fakeHome,
      env: { PATH: '', DEMO_CLI_TOKEN: 'secret-env-value' },
    })
    assert.equal(readyChecks[0].ok, true)
    assert.equal(readyChecks[1].ok, true)
    assert.equal(JSON.stringify(readyChecks).includes('super-secret-value'), false)
    assert.equal(JSON.stringify(readyChecks).includes('secret-env-value'), false)

    // 3. UI renderer renders amber missing banner + 1-tap fix button, and green ready banner when ready
    const missingDoneHtml = renderPrerequisiteChecksHtml(missingChecks, {
      hostId: 'mac1',
      pluginId: 'demo-cli-plugin',
      hostOnline: true,
      mode: 'done',
    })
    assert.match(missingDoneHtml, /data-pa-prereq-banner="missing"/)
    assert.match(missingDoneHtml, /runPluginPrerequisiteFix\('mac1','demo-cli-plugin','tool_auth'\)/)
    assert.match(missingDoneHtml, /🔑 Sign in/)

    const readyDoneHtml = renderPrerequisiteChecksHtml(readyChecks, {
      hostId: 'mac1',
      pluginId: 'demo-cli-plugin',
      hostOnline: true,
      mode: 'done',
    })
    assert.match(readyDoneHtml, /data-pa-prereq-banner="ready"/)
    assert.match(readyDoneHtml, /电脑端只读体检通过/)

    const compactCardHtml = renderPaInstalledPluginsCardsHtml(
      [
        {
          id: 'demo-cli-plugin',
          name: 'Demo CLI Plugin',
          version: '0.1.0',
          enabled: true,
          hostId: 'mac1',
          hostName: 'Mac 1',
          hostOnline: true,
          prerequisiteChecks: missingChecks,
        },
      ],
      {},
      [{ hostId: 'mac1', hostName: 'Mac 1', online: true }],
    )
    assert.match(compactCardHtml, /data-pa-prereq-missing="2"/)
    assert.match(compactCardHtml, /⚡ Install Demo CLI/)
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('Studio v2: Canvas Inspector, Switcher, mediaTypes-filtered Gallery, Model Picker Row & node parameter reuse', async () => {
  const sanitized = sanitizePocketAgentsManifest({
    schemaVersion: 1,
    id: 'libtv',
    name: 'LibTV Studio',
    toolSubscriptions: ['libtv*'],
    studioPanel: {
      title: 'LibTV 创作工作台',
      showBalanceBanner: false,
      supportsCanvas: true,
      canvasRefreshPrompt: 'refresh {project_id}',
      canvasListPrompt: 'list projects',
      canvasSwitchPromptTemplate: 'switch {project_id} {project_name}',
      canvasCreatePromptTemplate: 'create {name}',
      modes: [
        {
          id: 'video',
          label: '生成视频',
          quoteLabel: '核对参数',
          executeLabel: '确认生成视频',
          fields: [
            {
              key: 'model',
              label: '视频模型',
              type: 'select',
              default: 'Seedance 2.6 Flash',
              options: [
                { value: 'Seedance 2.6 Flash', label: 'Seedance 2.6 Flash', desc: '480p/1080p 快出' },
                { value: 'Seedance 2.6', label: 'Seedance 2.6', desc: '旗舰 4K' },
              ],
            },
            {
              key: 'resolution',
              label: '清晰度',
              type: 'select',
              default: '720p',
              options: [{ value: '480p', label: '480p' }, { value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }],
            },
            { key: 'generate_audio', label: '生成原生配乐与音效', type: 'toggle', default: true },
          ],
          quotePromptTemplate: 'quote {model} {resolution}',
          executePromptTemplate: 'exec {model} {resolution} {prompt}',
        },
        {
          id: 'image',
          label: '生成图片',
          executeLabel: '确认生成图片',
          fields: [
            {
              key: 'model',
              label: '出图模型',
              type: 'select',
              default: 'Lib Image 2.6 Pro',
              options: [{ value: 'Lib Image 2.6 Pro', label: 'Lib Image 2.6 Pro', desc: '旗舰' }],
            },
          ],
          executePromptTemplate: 'img {model} {prompt}',
        },
      ],
      galleryActions: [
        { id: 'final_1080p', label: '升 1080p', mediaTypes: ['video'], promptTemplate: 'final {node_id}' },
        { id: 'download', label: '下载原片', mediaTypes: ['video', 'image'], promptTemplate: 'dl {node_id}' },
      ],
    },
  })
  assert.equal(sanitized.ok, true)
  assert.equal(sanitized.manifest.studioPanel.supportsCanvas, true)
  assert.equal(sanitized.manifest.studioPanel.modes[0].fields[0].options[0].desc, '480p/1080p 快出')
  assert.deepEqual(sanitized.manifest.studioPanel.galleryActions[0].mediaTypes, ['video'])

  // 1. Transcript parser preserves canvas_nodes, groups, projects, project_name, and upstream/downstream
  const rawJsonl = [
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      tool_calls: [{ name: 'mcp_libtv_list_projects', args: '{}' }],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 2,
      content: JSON.stringify({
        ok: true,
        tool: 'libtv_list_projects',
        project_id: 'proj-alpha-1',
        project_name: '雨夜古巷测试画布',
        project_url: 'https://www.liblib.tv/project/proj-alpha-1',
        projects: [
          { project_id: 'proj-alpha-1', name: '雨夜古巷测试画布', node_count: 3 },
          { project_id: 'proj-beta-2', name: '武侠短片第 2 集', node_count: 8 },
        ],
      }),
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 3,
      tool_calls: [{ name: 'mcp_libtv_read_project', args: JSON.stringify({ project_id: 'proj-alpha-1' }) }],
    }),
    JSON.stringify({
      type: 'GENERIC',
      step_index: 4,
      content: JSON.stringify({
        ok: true,
        tool: 'libtv_read_project',
        status: 'succeeded',
        project_id: 'proj-alpha-1',
        project_name: '雨夜古巷测试画布',
        project_url: 'https://www.liblib.tv/project/proj-alpha-1',
        groups: [{ group_id: 'g1', name: '第一幕', count: 2 }],
        canvas_nodes: [
          { node_id: 't-1', name: '分镜脚本', type: 'text', status: 'succeeded', group: '第一幕', prompt: '第一镜：雨夜古巷' },
          { node_id: 'i-1', name: '雨夜古巷剑客', type: 'image', status: 'succeeded', group: '第一幕', model: 'Lib Image 2.6 Pro', prompt: '江南雨夜剑客静帧', width: 2048, height: 1152, media_url: 'https://cdn.example/hero.png', thumbnail_url: 'https://cdn.example/hero.png', upstream: ['分镜脚本'], downstream: ['拔剑镜头'] },
          { node_id: 'v-1', name: '拔剑镜头', type: 'video', status: 'succeeded', group: '第一幕', model: 'Seedance 2.6 Flash', resolution: '720p', duration: 5, media_url: 'https://cdn.example/shot.mp4', upstream: ['雨夜古巷剑客'] },
        ],
        items: [
          { node_id: 'i-1', name: '雨夜古巷剑客', type: 'image', status: 'succeeded', media_url: 'https://cdn.example/hero.png', thumbnail_url: 'https://cdn.example/hero.png', width: 2048, height: 1152 },
          { node_id: 'v-1', name: '拔剑镜头', type: 'video', status: 'succeeded', media_url: 'https://cdn.example/shot.mp4', duration: 5 },
        ],
      }),
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(rawJsonl, 'conv-canvas-v2')
  assert.equal(parsed.pluginToolEvents.length, 2)
  assert.equal(parsed.pluginToolEvents[1].result.canvas_nodes.length, 3)
  assert.equal(parsed.pluginToolEvents[1].result.groups[0].name, '第一幕')

  const session = { id: 'conv-canvas-v2', hostId: 'mac1', pluginToolEvents: parsed.pluginToolEvents }
  const bodyEl = { innerHTML: '', querySelectorAll: () => [] }
  const titleEl = { textContent: '' }
  const topActionsEl = { innerHTML: '' }
  const sheetEl = { classList: { contains: () => true } }
  const sentPrompts = []
  const studio = createPocketAgentsPluginStudio({
    getHubState: () => ({
      hosts: [{
        hostId: 'mac1',
        hostName: 'Mac 1',
        online: true,
        lastSeen: Date.now(),
        bridgeState: {
          pocketagentsPlugins: [{ ...sanitized.manifest, enabled: true }],
          tasks: [session],
        },
      }],
    }),
    getActiveSessionId: () => session.id,
    findSessionGlobal: () => ({ session }),
    sendPromptToSession: async (_s, text) => { sentPrompts.push(text); return true },
    documentRef: {
      getElementById: id => ({
        pluginStudioBody: bodyEl,
        pluginStudioTitle: titleEl,
        pluginStudioTopActions: topActionsEl,
        pluginStudioSheet: sheetEl,
      }[id] || null),
    },
  })

  // 2. Create tab: shows active canvas bar + 3 tabs + compact model selector row + iOS switch + sticky CTA
  studio.openPluginStudioSheet('mac1', 'libtv', session.id)
  assert.match(bodyEl.innerHTML, /雨夜古巷测试画布/)
  assert.match(bodyEl.innerHTML, /网页画布/)
  assert.match(bodyEl.innerHTML, /data-pa-picker-row="model"/)
  assert.match(bodyEl.innerHTML, /pas-switch-track/)
  assert.match(bodyEl.innerHTML, /确认生成视频/)

  // 3. Gallery tab: image card MUST NOT show video-only `升 1080p`, video card MUST show `升 1080p`
  studio.setPluginStudioTab('gallery')
  const mediaCards = bodyEl.innerHTML.split('data-pa-media-card=').slice(1)
  assert.equal(mediaCards.length, 2)
  const imageCardHtml = mediaCards.find(c => c.includes('雨夜古巷剑客'))
  const videoCardHtml = mediaCards.find(c => c.includes('拔剑镜头'))
  assert.ok(imageCardHtml && videoCardHtml)
  assert.doesNotMatch(imageCardHtml, /升 1080p/, 'image gallery card must hide video-only upgrade buttons')
  assert.match(imageCardHtml, /下载原片/)
  assert.match(videoCardHtml, /升 1080p/, 'video gallery card must show video upgrade buttons')

  // 4. Canvas tab: renders grouped nodes (text + image + video), expands prompt/links, and reuses params into Create tab
  studio.setPluginStudioTab('canvas')
  assert.match(bodyEl.innerHTML, /分组 · 第一幕/)
  assert.match(bodyEl.innerHTML, /分镜脚本/)
  studio.togglePluginStudioCanvasNode('i-1')
  assert.match(bodyEl.innerHTML, /江南雨夜剑客静帧/)
  assert.match(bodyEl.innerHTML, /拔剑镜头/)
  studio.reusePluginStudioCanvasNode('i-1')
  assert.match(bodyEl.innerHTML, /确认生成图片/, 'reusing image node must switch Create tab to image mode')
  assert.match(bodyEl.innerHTML, /江南雨夜剑客静帧/, 'reusing node must prefill prompt')

  // 5. Canvas switcher dispatches canvasSwitchPromptTemplate
  studio.togglePluginStudioCanvasSwitcher()
  assert.match(bodyEl.innerHTML, /武侠短片第 2 集/)
  await studio.switchPluginStudioCanvas('proj-beta-2', '武侠短片第 2 集')
  assert.equal(sentPrompts.at(-1), 'switch proj-beta-2 武侠短片第 2 集')
})

test('Studio v2 live-data regressions: project items never pollute assets/nodes and image args never leak into video mode', () => {
  const plugin = {
    id: 'libtv',
    name: 'LibTV Studio',
    enabled: true,
    toolSubscriptions: ['libtv*'],
    studioPanel: {
      title: 'LibTV 创作工作台',
      showBalanceBanner: false,
      supportsCanvas: true,
      modes: [
        {
          id: 'video',
          label: '生成视频',
          fields: [
            {
              key: 'model',
              label: '视频模型',
              type: 'select',
              default: 'Seedance 2.6 Flash',
              options: [
                { value: 'Seedance 2.6 Flash', label: 'Seedance 2.6 Flash' },
                { value: 'Seedance 2.6', label: 'Seedance 2.6' },
              ],
            },
            {
              key: 'resolution',
              label: '清晰度',
              type: 'select',
              default: '720p',
              options: [
                { value: '480p', label: '480p' },
                { value: '720p', label: '720p' },
                { value: '1080p', label: '1080p' },
              ],
            },
          ],
          executePromptTemplate: 'vid {model} {resolution}',
        },
        {
          id: 'image',
          label: '生成图片',
          fields: [
            {
              key: 'model',
              label: '出图模型',
              type: 'select',
              default: 'Lib Image 2.6 Fast',
              options: [
                { value: 'Lib Image 2.6 Pro', label: 'Lib Image 2.6 Pro' },
                { value: 'Lib Image 2.6 Fast', label: 'Lib Image 2.6 Fast' },
              ],
            },
            {
              key: 'resolution',
              label: '分辨率',
              type: 'select',
              default: '1K',
              options: [
                { value: '1K', label: '1K' },
                { value: '2K', label: '2K' },
              ],
            },
          ],
          executePromptTemplate: 'img {model} {resolution}',
        },
      ],
    },
  }
  const session = {
    id: 'conv-live',
    hostId: 'mac1',
    pluginToolEvents: [
      {
        server: 'libtv_libtv_cli',
        tool: 'libtv_list_projects',
        at: 1000,
        result: {
          ok: true,
          items: [
            { asset_id: 'proj-old-1', name: '高手在巷EP.02', type: 'project', thumbnail_url: 'https://cdn.example/c.jpg', path: 'https://www.liblib.tv/canvas?projectId=proj-old-1' },
          ],
        },
      },
      {
        server: 'libtv_libtv_cli',
        tool: 'libtv_create_project',
        at: 1100,
        result: {
          ok: true,
          project_id: 'proj-new-2',
          title: '雨夜测试画布',
          project_url: 'https://www.liblib.tv/canvas?projectId=proj-new-2',
        },
      },
      {
        server: 'libtv_libtv_cli',
        tool: 'libtv_create_image',
        at: 1200,
        args: { model: 'Lib Image 2.6 Pro', resolution: '2K', prompt: '江南古巷' },
        result: {
          ok: true,
          project_id: 'proj-new-2',
          items: [{ node_id: 'i-1', name: '古巷剑客', type: 'image', status: 'succeeded', media_url: 'https://cdn.example/1.png' }],
        },
      },
    ],
  }

  const t = extractStudioTelemetry(plugin, session)
  assert.equal(t.latestProjectName, '雨夜测试画布')
  assert.equal(t.projects.length, 2, 'project items from list_projects and create_project must populate projects[]')
  assert.equal(t.assets.length, 0, 'type=project items must NEVER pollute reference assets[]')
  assert.equal(t.canvasNodes.length, 1, 'type=project items must NEVER pollute canvasNodes[]')
  assert.equal(t.canvasNodes[0].nodeId, 'i-1')

  const bodyEl = { innerHTML: '', querySelectorAll: () => [] }
  const sheetEl = { classList: { contains: () => true } }
  const studio = createPocketAgentsPluginStudio({
    getHubState: () => ({
      hosts: [{ hostId: 'mac1', hostName: 'Mac 1', online: true, lastSeen: Date.now(), bridgeState: { pocketagentsPlugins: [plugin], tasks: [session] } }],
    }),
    getActiveSessionId: () => session.id,
    findSessionGlobal: () => ({ session }),
    documentRef: { getElementById: id => ({ pluginStudioBody: bodyEl, pluginStudioSheet: sheetEl }[id] || null) },
  })

  // Video mode MUST fall back to valid defaults instead of displaying mismatched image model/resolution
  studio.openPluginStudioSheet('mac1', 'libtv', session.id)
  assert.match(bodyEl.innerHTML, /Seedance 2\.6 Flash/)
  assert.doesNotMatch(bodyEl.innerHTML, /Lib Image 2\.6 Pro/)
  assert.match(bodyEl.innerHTML, /class="pas-seg-item is-active"[^>]*>720p</)

  // Switching to Image mode DOES restore the valid matching image args cleanly
  studio.onPluginStudioModeChange('image')
  assert.match(bodyEl.innerHTML, /Lib Image 2\.6 Pro/)
  assert.match(bodyEl.innerHTML, /class="pas-seg-item is-active"[^>]*>2K</)
})
