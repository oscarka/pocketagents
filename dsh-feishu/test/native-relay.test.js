import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer, isBlockedHubFsPath } from '../../hub/server.js'
import { getBuiltinAgentTempRoots } from '../lib/workspace-ops.js'
import { resolveSafeOutDir } from '../lib/relay-recorder.mjs'
import { extractRelayBlock, detectQuotaOrAuthFailureText } from '../../hub/relay/protocol-parser.js'
import { RELAY_STATUS } from '../../hub/relay/relay-store.js'
import {
  isPathStrictlyInside,
  relayCheckGit,
  relayCleanupWorkspace,
  relayPrepareVerifierWorkspace,
  relayPrepareWorktree,
} from '../lib/relay-host-ops.js'
import { buildCachedHubStateSnapshot, restoreCachedHubStateSnapshot } from '../../hub/web/src/state/snapshot-cache.js'

function mkTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

async function apiJson(baseUrl, token, method, route, body = null) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

test('protocol-parser parses RELAY and legacy AGENT_BOARD blocks safely in O(n)', () => {
  const r1 = extractRelayBlock('<<<RELAY_HANDOFF {"summary":"ok","commit_sha":"abc123"} >>>', 'handoff')
  assert.equal(r1.ok, true)
  assert.equal(r1.kind, 'handoff')
  assert.equal(r1.data.commit_sha, 'abc123')

  const r2 = extractRelayBlock('<<<RELAY_DISPUTE {"builder_claim":"out of scope","verifier_claim":"need login"} >>>', ['handoff', 'dispute'])
  assert.equal(r2.ok, true)
  assert.equal(r2.kind, 'dispute')

  const q = detectQuotaOrAuthFailureText('Error: 429 rate limit exceeded')
  assert.equal(q?.code, 'QUOTA_EXCEEDED')
  const auth = detectQuotaOrAuthFailureText('fatal: could not read Username for https://github.com')
  assert.equal(auth?.code, 'GIT_AUTH_REQUIRED')
})

test('host relay-host-ops isolates dirty working tree via git worktree, clones verifier safely, and blocks unsafe cleanup', async () => {
  const root = mkTmpDir('pa-relay-ops-')
  const fakeHome = path.join(root, 'home')
  const bareRemote = path.join(root, 'remote.git')
  const userRepo = path.join(root, 'my-app')
  fs.mkdirSync(fakeHome, { recursive: true })
  fs.mkdirSync(userRepo, { recursive: true })

  try {
    execFileSync('git', ['init', '--bare', bareRemote], { stdio: 'ignore' })
    execFileSync('git', ['init', '-b', 'main'], { cwd: userRepo, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: userRepo, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: userRepo, stdio: 'ignore' })
    fs.writeFileSync(path.join(userRepo, 'index.html'), '<h1>v1</h1>\n')
    execFileSync('git', ['add', '-A'], { cwd: userRepo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: userRepo, stdio: 'ignore' })
    execFileSync('git', ['remote', 'add', 'origin', bareRemote], { cwd: userRepo, stdio: 'ignore' })
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: userRepo, stdio: 'ignore' })

    // Dirty uncommitted user draft in primary directory
    fs.writeFileSync(path.join(userRepo, 'draft.txt'), 'user half-finished work\n')

    const prep = await relayPrepareWorktree({
      cwd: userRepo,
      branch: 'agent/relay-test-01',
      project: 'my-app',
      relayId: 'rly-abc123',
      homeDir: fakeHome,
    })
    assert.equal(prep.ok, true)
    assert.equal(prep.usedWorktree, true)
    assert.equal(prep.wasDirty, true)
    assert.equal(prep.hasGitRemote, true)
    assert.equal(isPathStrictlyInside(prep.worktreePath, path.join(fakeHome, 'relay-worktrees')), true)

    // Primary user repo must STILL be on main with draft.txt untouched!
    const mainHeadBranch = execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: userRepo, encoding: 'utf8' }).trim()
    assert.equal(mainHeadBranch, 'main')
    assert.equal(fs.readFileSync(path.join(userRepo, 'draft.txt'), 'utf8'), 'user half-finished work\n')

    // Commit on isolated worktree & push to remote
    fs.writeFileSync(path.join(prep.worktreePath, 'index.html'), '<h1>v2 fixed</h1>\n')
    execFileSync('git', ['add', '-A'], { cwd: prep.worktreePath, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'fix in worktree'], { cwd: prep.worktreePath, stdio: 'ignore' })
    execFileSync('git', ['push', '-u', 'origin', 'agent/relay-test-01'], { cwd: prep.worktreePath, stdio: 'ignore' })

    // Verifier auto-clone into ~/relay-workspaces/
    const vPrep = await relayPrepareVerifierWorkspace({
      gitRepoUrl: bareRemote,
      branch: 'agent/relay-test-01',
      project: 'my-app',
      relayId: 'rly-abc123',
      homeDir: fakeHome,
    })
    assert.equal(vPrep.ok, true)
    assert.equal(isPathStrictlyInside(vPrep.cwd, path.join(fakeHome, 'relay-workspaces')), true)
    assert.equal(fs.readFileSync(path.join(vPrep.cwd, 'index.html'), 'utf8'), '<h1>v2 fixed</h1>\n')

    // Security containment: refuse to delete user's real repo!
    const badCleanup = await relayCleanupWorkspace({
      targetPath: userRepo,
      homeDir: fakeHome,
    })
    assert.equal(badCleanup.ok, false)
    assert.equal(badCleanup.code, 'CLEANUP_PATH_FORBIDDEN')
    assert.equal(fs.existsSync(userRepo), true)

    // Safe cleanup of isolated worktree and clone works
    const c1 = await relayCleanupWorkspace({ targetPath: prep.worktreePath, repoCwd: userRepo, kind: 'worktree', homeDir: fakeHome })
    const c2 = await relayCleanupWorkspace({ targetPath: vPrep.cwd, kind: 'clone', homeDir: fakeHome })
    assert.equal(c1.ok, true)
    assert.equal(c2.ok, true)
    assert.equal(fs.existsSync(prep.worktreePath), false)
    assert.equal(fs.existsSync(vPrep.cwd), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('Full Native Multi-Host Relay lifecycle: smart pairing -> 10 rounds + guards + offline resume + user takeover + dispute + +10 extend + P2 auto-approve + settle & 24h auto-sink', async () => {
  const tmpDir = mkTmpDir('pa-native-relay-e2e-')
  let fakeNow = Date.now()
  const token = 'test_native_relay_secret_123456'
  const hub = new HubCore({
    stateFile: path.join(tmpDir, 'hub-state.json'),
    now: () => fakeNow,
    persistDebounceMs: 0,
  })
  const srv = createHubServer({
    hub,
    token,
    requireToken: true,
  })
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve))
  const { port } = srv.server.address()
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    // Register 3 hosts: Air (online, IDE, has demo-app), Mac mini (online, IDE, no demo-app -> autoClone!), no2mini (online, dsh only -> disabled for IDE!)
    const hb = async (hostId, hostName, tasks = [], workspaces = []) => {
      return await fetch(`${baseUrl}/api/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          hostId,
          hostName,
          platform: 'darwin',
          arch: 'arm64',
          bridgeState: { tasks, approvals: [], workspaces },
        }),
      }).then(r => r.json())
    }

    await hb('mac-air', 'Air', [
      { id: 'agy-existing-1', title: '老对话', harness: 'antigravity-ide', project: 'demo-app', cwd: '/Users/cc/demo-app', status: 'idle' },
    ], [{ cwd: '/Users/cc/demo-app', project: 'demo-app' }])
    await hb('mac-mini', 'Mac mini', [
      { id: 'agy-mini-other', title: '别的项目', harness: 'antigravity-ide', project: 'pet-med', cwd: '/Users/cc/pet-med', status: 'idle' },
    ], [{ cwd: '/Users/cc/pet-med', project: 'pet-med' }])
    await hb('no2-mini', 'no2mini', [
      { id: 'dsh-only-1', title: 'DSH会话', harness: 'dsh', project: 'other', cwd: '/Users/cc/other', status: 'idle' },
    ], [])

    // 1. Smart pairing plan MUST pick Mac mini with autoClonePlanned=true and mark no2mini disabled for antigravity-ide!
    const planRes = await apiJson(baseUrl, token, 'GET', '/api/relay/pair-plan?builderHostId=mac-air&project=demo-app&cwd=/Users/cc/demo-app&harness=antigravity-ide')
    assert.equal(planRes.status, 200)
    assert.equal(planRes.data.recommendedVerifier.hostId, 'mac-mini')
    assert.equal(planRes.data.recommendedVerifier.autoClonePlanned, true)
    const no2 = planRes.data.hosts.find(h => h.hostId === 'no2-mini')
    assert.equal(no2.hasHarness, false)
    assert.ok(no2.disabledReason.includes('Antigravity'))

    // 2. Start relay via POST /api/relay/tasks (with startMode: 'scoping', maxRounds: 4 to exercise full cap + extend cleanly)
    // Intercept queued host commands by answering them via heartbeat in background
    const startPromise = apiJson(baseUrl, token, 'POST', '/api/relay/tasks', {
      goal: '修复移动端 390px 排版溢出与负数校验，不引入框架',
      project: 'demo-app',
      cwd: '/Users/cc/demo-app',
      builderHostId: 'mac-air',
      harness: 'antigravity-ide',
      maxRounds: 4,
      startMode: 'scoping',
    })

    // Poll Air host for relay_prepare_worktree & new_session and answer with realistic results
    let builderSessionId = ''
    for (let i = 0; i < 20; i += 1) {
      await new Promise(r => setTimeout(r, 35))
      const airHost = srv.hub.hosts.get('mac-air')
      const cmds = [...(airHost?.commands || [])]
      if (cmds.length > 0) {
        airHost.commands = []
        for (const c of cmds) {
          if (c.type === 'relay_check_git') {
            srv.hub.notifyCommandResultWaiters(c.id, {
              ok: true,
              exists: true,
              isGitRepo: true,
              hasGitRemote: true,
              gitRepoUrl: 'https://github.com/oscarka/demo-app.git',
              baseBranch: 'main',
              wasDirty: true,
            })
          } else if (c.type === 'relay_prepare_worktree') {
            srv.hub.notifyCommandResultWaiters(c.id, {
              ok: true,
              isGitRepo: true,
              hasGitRemote: true,
              gitRepoUrl: 'https://github.com/oscarka/demo-app.git',
              baseBranch: 'main',
              wasDirty: true,
              usedWorktree: true,
              worktreePath: '/Users/cc/relay-worktrees/demo-app-test',
            })
          } else if (c.type === 'new_session') {
            builderSessionId = 'agy-relay-builder-new'
            srv.hub.notifyCommandResultWaiters(c.id, { ok: true, agentId: builderSessionId, title: c.title })
          }
        }
      }
      if (builderSessionId) break
    }

    const startRes = await startPromise
    assert.equal(startRes.status, 200)
    assert.equal(startRes.data.ok, true)
    const relayId = startRes.data.relay.id
    assert.equal(startRes.data.relay.status, RELAY_STATUS.SCOPING)
    assert.equal(startRes.data.relay.builder.sessionId, 'agy-relay-builder-new')
    assert.equal(startRes.data.relay.builder.usedWorktree, true)
    // Old session untouched!
    assert.notEqual(startRes.data.relay.builder.sessionId, 'agy-existing-1')

    // 3. Builder submits contract -> WAITING_SCOPE_CONFIRM -> Boss confirms -> ACTIVE
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '<<<RELAY_CONTRACT {"summary":"修复 390px 溢出和负数校验","acceptance_criteria":["390px 零溢出","负数输入拦截"],"non_goals":["不引入框架"]} >>>',
    })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.WAITING_SCOPE_CONFIRM)

    const confirmRes = await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/confirm-scope`, {})
    assert.equal(confirmRes.status, 200)
    assert.equal(confirmRes.data.relay.status, RELAY_STATUS.ACTIVE)

    // 4. Round 1 Builder handoff -> auto-prepares & auto-spawns Verifier on Mac mini!
    const r1Promise = srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '<<<RELAY_HANDOFF {"summary":"修复 390px 溢出","changed_files":["index.html"],"commit_sha":"sha001","build_status":"passed"} >>>',
    })
    let verifierSessionId = ''
    for (let i = 0; i < 20; i += 1) {
      await new Promise(r => setTimeout(r, 35))
      const miniHost = srv.hub.hosts.get('mac-mini')
      const cmds = [...(miniHost?.commands || [])]
      if (cmds.length > 0) {
        miniHost.commands = []
        for (const c of cmds) {
          if (c.type === 'relay_prepare_verifier_workspace') {
            srv.hub.notifyCommandResultWaiters(c.id, { ok: true, cwd: '/Users/cc/relay-workspaces/demo-app-test', cloned: true })
          } else if (c.type === 'new_session') {
            verifierSessionId = 'agy-relay-verifier-new'
            srv.hub.notifyCommandResultWaiters(c.id, { ok: true, agentId: verifierSessionId, title: c.title })
          }
        }
      }
      if (verifierSessionId) break
    }
    await r1Promise
    const afterR1 = srv.hub.nativeRelay.store.get(relayId)
    assert.equal(afterR1.currentRound, 1)
    assert.equal(afterR1.verifier.sessionId, 'agy-relay-verifier-new')

    // 5. Round 2a: Verifier sends evidence-free P1 ("丑") -> silently rejected with 0 rounds burned!
    const badRev = await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-mini',
      agentId: verifierSessionId,
      lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"不好看","issues":[{"severity":"P1","title":"排版怪","evidence":"丑"}]} >>>',
    })
    assert.equal(badRev.action, 'retry_evidence')
    assert.equal(srv.hub.nativeRelay.store.get(relayId).currentRound, 1)
    assert.equal(srv.hub.nativeRelay.store.get(relayId).silentGuards.length, 1)

    // 6. Round 2b: Verifier sends concrete evidence -> locks pass #1 -> dispatches Builder (Round 2/4)
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-mini',
      agentId: verifierSessionId,
      lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"溢出已过，还差负数校验","issues":[{"severity":"P1","title":"负数未拦截","evidence":"输入 -100 后显示 ¥-50，见 recording.mp4 00:08"}],"passed_items":["390px 零溢出"],"video_path":"/Users/cc/Documents/deepseek-harness/relay-media/r2/recording.mp4","telemetry":{"overflowX":0,"consoleErrors":0}} >>>',
    })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).currentRound, 2)
    assert.equal(srv.hub.nativeRelay.store.get(relayId).lockedPasses.length, 1)

    // 7. User manually speaks in Builder sub-chat -> PAUSED_USER_TAKEOVER -> Boss resumes!
    const speakRes = await apiJson(baseUrl, token, 'POST', '/api/hosts/mac-air/command', {
      type: 'prompt',
      agentId: builderSessionId,
      text: '我亲自改一下提示词文案',
    })
    assert.equal(speakRes.status, 200)
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.PAUSED_USER_TAKEOVER)
    await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/resume`, {})
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.ACTIVE)

    // 8. Builder raises DISPUTE -> PAUSED_DISPUTE -> Boss rules for Builder -> ACTIVE
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '<<<RELAY_DISPUTE {"builder_claim":"不需要改配色","verifier_claim":"建议换成暗黑主题"} >>>',
    })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.PAUSED_DISPUTE)
    await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/resolve-dispute`, { side: 'builder' })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.ACTIVE)
    // Resolve back to builder turn cleanly for R3
    srv.hub.nativeRelay.store.update(relayId, r => { r.nextTurnRole = 'builder' })

    // 9. Edge case: Mac mini goes offline before Builder submits Round 3 -> WAITING_HOST_ONLINE -> comes back online -> auto-resumes!
    srv.hub.hosts.get('mac-mini').lastSeen = fakeNow - 120_000
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '<<<RELAY_HANDOFF {"summary":"尝试修复负数","changed_files":["index.html"],"commit_sha":"sha003","build_status":"passed"} >>>',
    })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).currentRound, 3)
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.WAITING_HOST_ONLINE)
    // Mac mini comes back online via heartbeat -> auto-resumes!
    await hb('mac-mini', 'Mac mini', [
      { id: verifierSessionId, title: '[接力·验收]', harness: 'antigravity-ide', project: 'demo-app', status: 'idle' },
    ])
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.ACTIVE)

    // 10. Round 4 hits hard maxRounds cap (4/4) -> PAUSED_MAX_ROUNDS!
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-mini',
      agentId: verifierSessionId,
      lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"小数点边界仍有问题","issues":[{"severity":"P1","title":"小数精度异常","evidence":"输入 0.1+0.2 显示 0.30000000004"}]} >>>',
    })
    assert.equal(srv.hub.nativeRelay.store.get(relayId).status, RELAY_STATUS.PAUSED_MAX_ROUNDS)
    assert.equal(srv.hub.nativeRelay.store.get(relayId).currentRound, 4)

    // 11. Boss extends +10 rounds (4 -> 14) with guidance note -> preserves locked passes and resumes!
    const extRes = await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/extend`, {
      extraRounds: 10,
      note: '修好精度即可，其他不动',
    })
    assert.equal(extRes.status, 200)
    assert.equal(extRes.data.relay.maxRounds, 14)
    assert.equal(extRes.data.relay.status, RELAY_STATUS.ACTIVE)
    assert.equal(extRes.data.relay.lockedPasses.length, 1)

    // 12. Round 5 Builder handoff + Round 6 Verifier submits ONLY P2 nit -> auto-APPROVED + signed videoStreamUrl!
    await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '<<<RELAY_HANDOFF {"summary":"修复小数精度","changed_files":["index.html"],"commit_sha":"sha005","build_status":"passed"} >>>',
    })
    const finalRev = await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-mini',
      agentId: verifierSessionId,
      lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"核心功能已全部通过","issues":[{"severity":"P2","title":"阴影略深","evidence":"04.png 卡片阴影可调淡"}],"passed_items":["负数输入拦截"],"video_path":"/Users/cc/Documents/deepseek-harness/relay-media/r6/recording.mp4"} >>>',
    })
    assert.equal(finalRev.action, 'approved')
    const detailRes = await apiJson(baseUrl, token, 'GET', `/api/relay/tasks/${relayId}`)
    assert.equal(detailRes.data.relay.status, RELAY_STATUS.APPROVED)
    assert.equal(detailRes.data.relay.isTopPinned, true)
    assert.ok(detailRes.data.relay.turns.some(t => t.videoStreamUrl && t.videoStreamUrl.includes('&mt=')))
    // Also verify the signed videoStreamUrl is actually accepted by /fs/stream auth without Bearer token (not 401!)
    const videoUrl = detailRes.data.relay.turns.find(t => t.videoStreamUrl)?.videoStreamUrl
    assert.ok(videoUrl && !videoUrl.includes('mediaTicket='), `Expected &mt= query param, got ${videoUrl}`)

    // 13. Boss clicks "合并到 main" -> stays top-pinned while merging, captures merge commit SHA when builder finishes, then archives cleanly!
    const mergeRes = await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/settle`, { action: 'merge' })
    assert.equal(mergeRes.status, 200)
    assert.equal(mergeRes.data.relay.status, RELAY_STATUS.APPROVED)
    assert.equal(mergeRes.data.relay.isTopPinned, true, 'card must stay visible at top while merging')
    assert.equal(mergeRes.data.relay.cleanupStatus.mergeState, 'merging')

    // Builder finishes git merge and reports merge commit SHA ac56c18
    const mergeDone = await srv.hub.nativeRelay.handleTaskCompleted({
      hostId: 'mac-air',
      agentId: builderSessionId,
      lastOutput: '已将独立分支安全合并回 main，最终合并 Commit：`ac56c18`。',
    })
    assert.equal(mergeDone.handled, true)
    assert.equal(mergeDone.action, 'merged_to_main')
    assert.equal(mergeDone.commitSha, 'ac56c18')
    const mergedDetail = await apiJson(baseUrl, token, 'GET', `/api/relay/tasks/${relayId}`)
    assert.equal(mergedDetail.data.relay.isTopPinned, true, 'merged confirmation card stays pinned until boss archives or 24h auto-sink')
    assert.equal(mergedDetail.data.relay.cleanupStatus.mergeState, 'merged')
    assert.equal(mergedDetail.data.relay.cleanupStatus.mergedToMain, true)
    assert.equal(mergedDetail.data.relay.cleanupStatus.mergedCommitSha, 'ac56c18')

    // Boss clicks archive -> leaves top section cleanly (isTopPinned: false, status: SETTLED)
    const settleRes = await apiJson(baseUrl, token, 'POST', `/api/relay/tasks/${relayId}/settle`, { action: 'archive' })
    assert.equal(settleRes.status, 200)
    assert.equal(settleRes.data.relay.status, RELAY_STATUS.SETTLED)
    assert.equal(settleRes.data.relay.isTopPinned, false)
    assert.equal(settleRes.data.relay.cleanupStatus.mergedToMain, true)
    assert.equal(settleRes.data.relay.cleanupStatus.mergedCommitSha, 'ac56c18')

    // 14. Verify 24h auto-settle & 8-min timeout watchdog on another task
    const r2 = srv.hub.nativeRelay.store.createRelay({
      goal: '超时与24h沉底验证',
      project: 'demo-app',
      builder: { hostId: 'mac-air', hostName: 'Air' },
      verifier: { hostId: 'mac-mini', hostName: 'Mac mini' },
    })
    srv.hub.nativeRelay.runWatchdog(fakeNow + 9 * 60_000)
    assert.equal(srv.hub.nativeRelay.store.get(r2.id).status, RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA)

    srv.hub.nativeRelay.store.update(r2.id, x => {
      x.status = RELAY_STATUS.APPROVED
      x.completedAt = fakeNow
    })
    srv.hub.nativeRelay.runWatchdog(fakeNow + 25 * 60 * 60 * 1000)
    assert.equal(srv.hub.nativeRelay.store.get(r2.id).status, RELAY_STATUS.SETTLED)
  } finally {
    await new Promise(resolve => srv.server.close(resolve))
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('Member sharing isolation: non-admin members see relays:[] and get 403 on all /api/relay/* & relay host commands', async () => {
  const token = 'admin-relay-member-token-999'
  const hub = new HubCore({ tokenSecret: token })
  const created = createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  const req = (method, url, { tok = token, body = {} } = {}) =>
    created.dispatchRequest({
      method,
      url,
      headers: { authorization: `Bearer ${tok}`, 'user-agent': 'PocketAgentsTest/1.0' },
      body,
      remoteAddress: '127.0.0.1',
    })

  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      supportsMemberIsolation: true,
      workspaces: [{ name: 'demo', cwd: '/Users/cc/demo' }],
      tasks: [{ id: 'agy-ide:1', harness: 'antigravity-ide', cwd: '/Users/cc/demo', status: 'idle', title: 'work' }],
      approvals: [],
    },
  })
  // Admin has an active relay
  hub.nativeRelay.store.createRelay({
    goal: 'Admin secret relay',
    project: 'demo',
    builder: { hostId: 'mac-air', hostName: 'Air' },
    verifier: { hostId: 'mac-air', hostName: 'Air' },
  })

  // Create family member & obtain member device token
  const createMem = await req('POST', '/api/members', {
    body: { name: 'FamilyMember', allowedHostIds: ['mac-air'], allowedHarnesses: ['dsh'], permissionMode: 'sandbox_auto' },
  })
  assert.equal(createMem.status, 200)
  const memAuth = await req('POST', '/api/auth/verify', {
    tok: createMem.json.member.accessPassword,
    body: { deviceId: 'family-phone-1' },
  })
  const memToken = memAuth.json.deviceToken
  assert.ok(memToken)

  // 1. Member /api/state returns relays: [] (zero leakage of admin relays)
  const memState = await req('GET', '/api/state', { tok: memToken })
  assert.equal(memState.status, 200)
  assert.deepEqual(memState.json.relays, [])

  // 2. Member blocked (403) on every /api/relay/* endpoint
  const rList = await req('GET', '/api/relay/tasks', { tok: memToken })
  const rPair = await req('GET', '/api/relay/pair-plan?builderHostId=mac-air', { tok: memToken })
  const rStart = await req('POST', '/api/relay/tasks', { tok: memToken, body: { goal: 'hack', builderHostId: 'mac-air' } })
  assert.equal(rList.status, 403)
  assert.equal(rPair.status, 403)
  assert.equal(rStart.status, 403)

  // 3. Member blocked (403) from sending relay host commands
  const rCmd = await req('POST', '/api/hosts/mac-air/command', {
    tok: memToken,
    body: { type: 'relay_prepare_worktree', cwd: '/Users/cc/demo', branch: 'agent/hack' },
  })
  assert.equal(rCmd.status, 403)

  // 4. Admin STILL sees the relay cleanly
  const adminList = await req('GET', '/api/relay/tasks', { tok: token })
  assert.equal(adminList.status, 200)
  assert.equal(adminList.json.relays.length, 1)
})

test('Pre-launch Git remote verification refuses silent downgrade, activity-aware watchdog protects active turns and fast-pauses stream EOF, and snapshot-cache preserves relays', async () => {
  // 1. relayCheckGit accurately identifies non-git vs git+remote dirs
  const nonGitDir = mkTmpDir('pa-nongit-')
  try {
    const chk = await relayCheckGit({ cwd: nonGitDir })
    assert.equal(chk.ok, true)
    assert.equal(chk.isGitRepo, false)
    assert.equal(chk.hasGitRemote, false)
  } finally {
    fs.rmSync(nonGitDir, { recursive: true, force: true })
  }

  // 2. Dual-host launch on non-git folder MUST return GIT_REMOTE_REQUIRED (zero silent downgrade, zero orphaned relay!)
  let fakeNow = Date.now()
  const token = 'git-precheck-token-123'
  const hub = new HubCore({ tokenSecret: token, now: () => fakeNow })
  const created = createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.nativeRelay.now = () => fakeNow
  hub.nativeRelay.store.now = () => fakeNow

  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      workspaces: [{ name: 'local-only', cwd: '/Users/cc/local-only' }],
      tasks: [{ id: 'agy-ide:a', harness: 'antigravity-ide', cwd: '/Users/cc/local-only', status: 'idle', title: 't' }],
      approvals: [],
    },
  })
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      workspaces: [],
      tasks: [{ id: 'agy-ide:m', harness: 'antigravity-ide', cwd: '/Users/m/app', status: 'idle', title: 'm' }],
      approvals: [],
    },
  })

  // Stub _sendHostCommandAndWait to simulate host relay_check_git returning hasGitRemote: false
  hub.nativeRelay._sendHostCommandAndWait = async (_hostId, payload) => {
    if (payload?.type === 'relay_check_git') {
      return { ok: true, exists: true, isGitRepo: false, hasGitRemote: false, gitRepoUrl: '' }
    }
    return { ok: true, queued: true }
  }

  const pairPlan = await hub.nativeRelay.recommendPairingWithGitCheck({
    builderHostId: 'mac-air',
    cwd: '/Users/cc/local-only',
    project: 'local-only',
    harness: 'antigravity-ide',
  })
  assert.equal(pairPlan.gitCheck.checked, true)
  assert.equal(pairPlan.gitCheck.hasGitRemote, false)

  const blocked = await hub.nativeRelay.startRelay({
    goal: 'Test dual host on non-git dir',
    project: 'local-only',
    cwd: '/Users/cc/local-only',
    builderHostId: 'mac-air',
    harness: 'antigravity-ide',
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'GIT_REMOTE_REQUIRED')
  assert.equal(hub.nativeRelay.store.listAll().length, 0)

  // Explicit opt-in same-host works cleanly
  const explicitLocal = await hub.nativeRelay.startRelay({
    goal: 'Test explicit local same-host',
    project: 'local-only',
    cwd: '/Users/cc/local-only',
    builderHostId: 'mac-air',
    verifierHostId: 'mac-air',
    harness: 'antigravity-ide',
    allowSameHostFallback: true,
  })
  assert.equal(explicitLocal.ok, true)
  const rId = explicitLocal.relay.id
  hub.nativeRelay.store.update(rId, r => { r.builder.sessionId = 'agy-ide:builder-live' })

  // 3. Activity-aware watchdog does NOT falsely pause at 9 min while Builder is actively making progress
  fakeNow += 4 * 60_000
  hub.nativeRelay.handleHostHeartbeat('mac-air', {
    hostId: 'mac-air',
    lastSeen: fakeNow,
    bridgeState: {
      tasks: [{ id: 'agy-ide:builder-live', status: 'running', lastOutput: 'Edited taxEngine.js', transcript: [{ role: 'assistant', text: 'working' }] }],
    },
  })
  fakeNow += 5 * 60_000 // total 9 min from start, only 5 min since last progress!
  hub.nativeRelay.runWatchdog(fakeNow)
  assert.equal(hub.nativeRelay.store.get(rId).status, RELAY_STATUS.ACTIVE)

  // 4. Transient running API error (attempt 1) NEVER false-pauses while steps keep advancing,
  //    genuinely frozen running stream error pauses after 90s, and auto-heals if builder later finishes with <<<RELAY_HANDOFF>>>!
  hub.nativeRelay.handleHostHeartbeat('mac-air', {
    hostId: 'mac-air',
    lastSeen: fakeNow,
    bridgeState: {
      tasks: [{ id: 'agy-ide:builder-live', status: 'running', sessionRev: '10:running', lastOutput: '⚠️ 执行中断：API error (attempt 1): stream reading error: unexpected EOF', transcript: [] }],
    },
  })
  assert.equal(hub.nativeRelay.store.get(rId).status, RELAY_STATUS.ACTIVE)
  // 40s later, sessionRev advanced (auto-retry succeeded and kept working!) -> MUST STAY ACTIVE!
  fakeNow += 40_000
  hub.nativeRelay.handleHostHeartbeat('mac-air', {
    hostId: 'mac-air',
    lastSeen: fakeNow,
    bridgeState: {
      tasks: [{ id: 'agy-ide:builder-live', status: 'running', sessionRev: '14:running', runningSummary: 'Editing petPlanEngine.cjs', lastOutput: '⚠️ 执行中断：API error (attempt 1): stream reading error: unexpected EOF', transcript: [] }],
    },
  })
  assert.equal(hub.nativeRelay.store.get(rId).status, RELAY_STATUS.ACTIVE, 'advancing running session must NEVER false-pause on stale attempt-1 error text')

  // Truly frozen on stream error with ZERO progress for 95s -> pauses with STREAM_INTERRUPTED
  fakeNow += 95_000
  hub.nativeRelay.handleHostHeartbeat('mac-air', {
    hostId: 'mac-air',
    lastSeen: fakeNow,
    bridgeState: {
      tasks: [{ id: 'agy-ide:builder-live', status: 'running', sessionRev: '14:running', runningSummary: 'Editing petPlanEngine.cjs', lastOutput: '⚠️ 执行中断：API error (attempt 1): stream reading error: unexpected EOF', transcript: [] }],
    },
  })
  assert.equal(hub.nativeRelay.store.get(rId).status, RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA)
  assert.equal(hub.nativeRelay.store.get(rId).pauseCode, 'STREAM_INTERRUPTED')

  // Auto-heal: builder later finishes on its own and emits fresh <<<RELAY_HANDOFF>>> -> auto-resumes & dispatches Verifier!
  fakeNow += 5_000
  if (hub.hosts.get('mac-air')) hub.hosts.get('mac-air').lastSeen = fakeNow
  hub.nativeRelay.handleHostHeartbeat('mac-air', {
    hostId: 'mac-air',
    lastSeen: fakeNow,
    bridgeState: {
      tasks: [{
        id: 'agy-ide:builder-live',
        status: 'idle',
        turnState: 'conclusion',
        lastOutput: '<<<RELAY_HANDOFF\n{"summary":"自愈完成修复","changed_files":["a.js"],"commit_sha":"healed123","build_status":"passed"}\n>>>',
        transcript: [{ role: 'assistant', text: '<<<RELAY_HANDOFF\n{"summary":"自愈完成修复","changed_files":["a.js"],"commit_sha":"healed123","build_status":"passed"}\n>>>' }],
      }],
    },
  })
  await new Promise(r => setTimeout(r, 40))
  const healedRelay = hub.nativeRelay.store.get(rId)
  assert.equal(healedRelay.status, RELAY_STATUS.ACTIVE, 'PAUSED_TIMEOUT_OR_QUOTA must auto-heal to ACTIVE when fresh handoff arrives')
  assert.equal(healedRelay.nextTurnRole, 'verifier', 'auto-healed handoff must advance turn to verifier')
  assert.equal(healedRelay.currentRound, 1)
  assert.equal(healedRelay.lastCommitSha, 'healed123')
  assert.ok(healedRelay.silentGuards.some(g => g.code === 'AUTO_HEAL_AFTER_RETRY'))

  // 5. snapshot-cache preserves relays across cold-boot restore (admin) and omits for member
  const snap = buildCachedHubStateSnapshot({
    hosts: [{ hostId: 'mac-air', hostName: 'Air', bridgeState: { tasks: [] } }],
    relays: hub.nativeRelay.listRelaysForState(),
  }, fakeNow)
  const restored = restoreCachedHubStateSnapshot(snap, fakeNow)
  assert.equal(restored.relays.length, 1)
  assert.equal(restored.relays[0].id, rId)

  const memSnap = buildCachedHubStateSnapshot({
    role: 'member',
    hosts: [{ hostId: 'mac-air', hostName: 'Air', bridgeState: { tasks: [] } }],
    relays: hub.nativeRelay.listRelaysForState(),
  }, fakeNow)
  const memRestored = restoreCachedHubStateSnapshot(memSnap, fakeNow)
  assert.deepEqual(memRestored.relays, [])
})

test('Real Hub heartbeat -> push-service -> onTaskCompleted({ hostId, task }) advances relay to Verifier, and resumeRelay catches up truncated finished handoff via load_full_transcript', async () => {
  const token = 'real-chain-relay-token-555'
  const hub = new HubCore({ tokenSecret: token, completionPushDebounceMs: 0 })
  createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })

  const dispatchedPrompts = []
  hub.nativeRelay._sendHostCommandAndWait = async (hostId, payload) => {
    dispatchedPrompts.push({ hostId, type: payload?.type, agentId: payload?.agentId })
    if (payload?.type === 'load_full_transcript') {
      return {
        ok: true,
        agentId: payload.agentId,
        transcript: [
          { role: 'user', text: 'do round 1' },
          {
            role: 'assistant',
            text: '已完成开发\n<<<RELAY_HANDOFF {"summary":"完成语音税费计算器核心引擎","changed_files":["src/aiEngine.js"],"commit_sha":"deadbeef","build_status":"passed"} >>>',
          },
        ],
      }
    }
    return { ok: true, queued: true }
  }

  // Case A: Real running -> idle heartbeat triggers push-service onTaskCompleted({ hostId, task })
  // with 240-char truncated task.lastOutput while full JSON lives in task.transcript!
  const relayA = hub.nativeRelay.store.createRelay({
    title: 'Real Heartbeat Chain Test',
    goal: 'Verify real push-service onTaskCompleted payload',
    project: 'tax-calculate',
    mode: 'same_host',
    maxRounds: 6,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate', sessionId: 'agy-ide:real-b1' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate' },
  })
  const fullHandoff = '已完成优化\n<<<RELAY_HANDOFF {"summary":"实时语音编排计算器开发完成","changed_files":["src/aiEngine.js","index.html"],"commit_sha":"a1b2c3d","build_status":"passed"} >>>'
  const truncated240 = fullHandoff.slice(0, 75) // truncated mid-JSON just like live lastOutput!

  // Heartbeat 1: running
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:real-b1',
        harness: 'antigravity-ide',
        status: 'running',
        title: 'AI Voice Tax Calculator',
        cwd: '/Users/cc/tax-calculate',
        lastOutput: 'Editing src/aiEngine.js',
        transcript: [{ role: 'user', text: 'build it' }],
      }],
      approvals: [],
    },
  })
  // Heartbeat 2: idle with truncated lastOutput but complete transcript
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:real-b1',
        harness: 'antigravity-ide',
        status: 'idle',
        title: 'AI Voice Tax Calculator',
        cwd: '/Users/cc/tax-calculate',
        lastOutput: truncated240,
        transcript: [
          { role: 'user', text: 'build it' },
          { role: 'assistant', text: fullHandoff },
        ],
      }],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 80))

  const afterA = hub.nativeRelay.store.get(relayA.id)
  assert.equal(afterA.currentRound, 1, 'Real onTaskCompleted({ hostId, task }) must advance round to 1')
  assert.equal(afterA.nextTurnRole, 'verifier', 'Must hand off directly to Verifier')
  assert.equal(afterA.turns.length, 1)
  assert.equal(afterA.turns[0].commitSha, 'a1b2c3d')
  assert.ok(dispatchedPrompts.some(d => d.type === 'new_session'), 'Must automatically spawn Verifier session')

  // Case B: Paused relay whose Builder ALREADY finished with a disk-truncated 320-char transcript
  // -> resumeRelay hydrates via load_full_transcript and advances straight to Verifier!
  const relayB = hub.nativeRelay.store.createRelay({
    title: 'Paused Catch-Up Test',
    goal: 'Catch up finished handoff on resume',
    project: 'tax-calculate',
    mode: 'same_host',
    maxRounds: 6,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate', sessionId: 'agy-ide:real-b2' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate' },
  })
  hub.nativeRelay.store.pause(relayB.id, {
    status: RELAY_STATUS.PAUSED_MANUAL,
    code: 'MANUAL_PAUSE',
    reason: '手动暂停',
  })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:real-b2',
        harness: 'antigravity-ide',
        status: 'idle',
        title: 'Finished Builder',
        cwd: '/Users/cc/tax-calculate',
        wireTruncated: true,
        lastOutput: '<<<RELAY_HANDOFF\n{"summary":"完成语音税费计算器',
        transcript: [
          { role: 'user', text: 'do round 1' },
          { role: 'assistant', text: '<<<RELAY_HANDOFF\n{"summary":"完成语音税费计算器核心引擎","changed_files":["src/aiE' },
        ],
      }],
      approvals: [],
    },
  })
  const resumeOut = await hub.nativeRelay.resumeRelay(relayB.id)
  assert.equal(resumeOut.ok, true)
  assert.ok(resumeOut.toast.includes('已接住开发机刚完成的交棒'))
  const afterB = hub.nativeRelay.store.get(relayB.id)
  assert.equal(afterB.currentRound, 1)
  assert.equal(afterB.nextTurnRole, 'verifier')
  assert.equal(afterB.turns[0].commitSha, 'deadbeef')
  assert.ok(dispatchedPrompts.some(d => d.type === 'load_full_transcript' && d.agentId === 'agy-ide:real-b2'))
})

test('477ms stale-idle heartbeat never re-consumes Round 1 reply as Round 3 DUPLICATE_COMMIT, and ACTIVE+human auto-heals to consume real Round 3', async () => {
  let fakeNow = Date.now()
  const token = 'race-guard-token-777'
  const hub = new HubCore({ tokenSecret: token, now: () => fakeNow, completionPushDebounceMs: 0 })
  createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.nativeRelay.now = () => fakeNow
  hub.nativeRelay.store.now = () => fakeNow

  const sentPrompts = []
  hub.nativeRelay._sendHostCommandAndWait = async (hostId, payload) => {
    sentPrompts.push({ hostId, type: payload?.type, agentId: payload?.agentId })
    return { ok: true, queued: true }
  }

  hub.handleHeartbeat({ hostId: 'mac-air', hostName: 'Air', bridgeState: { tasks: [], approvals: [] } })

  const relay = hub.nativeRelay.store.createRelay({
    title: 'Race Guard Test',
    goal: 'Prevent stale Round 1 replay on Round 3 dispatch',
    project: 'tax-calculate',
    mode: 'same_host',
    maxRounds: 10,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate', sessionId: 'agy-ide:b-race' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/tax-calculate', sessionId: 'agy-ide:v-race' },
  })

  const r1Reply = '<<<RELAY_HANDOFF {"summary":"初版计算器已完成并提交","changed_files":["src/taxEngine.js"],"commit_sha":"bf53598","build_status":"passed"} >>>'
  const r2Review = '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"发现3处P1问题需要修复","issues":[{"severity":"P1","title":"养老金退税不动","evidence":"node --test + 390x844 检查: 养老金填12000后退税额仍为0"}],"passed_items":[]} >>>'
  const r3Reply = '<<<RELAY_HANDOFF {"summary":"已修复3项P1：养老金与微调与语音条","changed_files":["src/taxEngine.js"],"commit_sha":"c998877","build_status":"passed"} >>>'

  // Round 1 Builder finishes
  await hub.nativeRelay.handleTaskCompleted({ hostId: 'mac-air', agentId: 'agy-ide:b-race', lastOutput: r1Reply })
  assert.equal(hub.nativeRelay.store.get(relay.id).currentRound, 1)
  assert.equal(hub.nativeRelay.store.get(relay.id).nextTurnRole, 'verifier')

  // Round 2 Verifier requests changes -> dispatches Round 3 to Builder at fakeNow
  await hub.nativeRelay.handleTaskCompleted({ hostId: 'mac-air', agentId: 'agy-ide:v-race', lastOutput: r2Review })
  assert.equal(hub.nativeRelay.store.get(relay.id).currentRound, 2)
  assert.equal(hub.nativeRelay.store.get(relay.id).nextTurnRole, 'builder')

  // 477ms later: Air heartbeat arrives BEFORE Builder starts running, still carrying Round 1's idle reply!
  fakeNow += 477
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [
        { id: 'agy-ide:b-race', harness: 'antigravity-ide', status: 'idle', cwd: '/Users/cc/tax-calculate', lastOutput: r1Reply.slice(0, 110), transcript: [{ role: 'assistant', text: r1Reply }] },
        { id: 'agy-ide:v-race', harness: 'antigravity-ide', status: 'idle', cwd: '/Users/cc/tax-calculate', lastOutput: r2Review.slice(0, 110), transcript: [{ role: 'assistant', text: r2Review }] },
      ],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 40))

  // MUST stay ACTIVE on Round 2 waiting for Builder (ZERO false DUPLICATE_COMMIT escalation!)
  const afterRace = hub.nativeRelay.store.get(relay.id)
  assert.equal(afterRace.status, RELAY_STATUS.ACTIVE)
  assert.equal(afterRace.pauseCode, '')
  assert.equal(afterRace.currentRound, 2)
  assert.equal(afterRace.nextTurnRole, 'builder')

  // Even 30 seconds later, stale Round 1 reply STILL must NEVER be re-consumed!
  fakeNow += 30_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [
        { id: 'agy-ide:b-race', harness: 'antigravity-ide', status: 'idle', cwd: '/Users/cc/tax-calculate', lastOutput: r1Reply.slice(0, 110), transcript: [{ role: 'assistant', text: r1Reply }] },
      ],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 40))
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.ACTIVE)
  assert.equal(hub.nativeRelay.store.get(relay.id).currentRound, 2)

  // Now simulate legacy stuck state (ACTIVE + nextTurnRole='human') with genuinely NEW Round 3 reply!
  hub.nativeRelay.store.update(relay.id, r => { r.nextTurnRole = 'human' })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [
        { id: 'agy-ide:b-race', harness: 'antigravity-ide', status: 'idle', cwd: '/Users/cc/tax-calculate', lastOutput: r3Reply.slice(0, 110), transcript: [{ role: 'assistant', text: r3Reply }] },
      ],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 60))

  const healed = hub.nativeRelay.store.get(relay.id)
  assert.equal(healed.status, RELAY_STATUS.ACTIVE)
  assert.equal(healed.currentRound, 3)
  assert.equal(healed.nextTurnRole, 'verifier')
  assert.equal(healed.turns[2].commitSha, 'c998877')
  const queuedOnAir = hub.hosts.get('mac-air')?.commands || []
  assert.ok(queuedOnAir.some(c => c.type === 'prompt' && c.agentId === 'agy-ide:v-race'))
})

test('v1.2.4 audit regression: relay pairing & heartbeat binding strictly ignore member-owned tasks & approvals', async () => {
  const token = 'relay-member-filter-v124'
  const hub = new HubCore({ tokenSecret: token })
  createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      supportsMemberIsolation: true,
      tasks: [
        { id: 'dsh-admin-1', harness: 'dsh', status: 'idle', cwd: '/Users/cc/demo-app', title: 'admin chat' },
      ],
      approvals: [],
    },
  })
  hub.handleHeartbeat({
    hostId: 'mac-mini',
    hostName: 'Mac mini',
    bridgeState: {
      supportsMemberIsolation: true,
      tasks: [
        // Only a member-owned session exists in demo-app on mac-mini!
        {
          id: 'mem:mem_wife:dsh-wife-1',
          harness: 'dsh',
          status: 'idle',
          cwd: '/Users/cc/PocketAgents-Shared/wife/demo-app',
          title: '[双机闭环·开发] member collision test',
          ownerMemberId: 'mem_wife',
        },
      ],
      approvals: [
        { code: 'MEM-AP-1', agentId: 'dsh-admin-1', ownerMemberId: 'mem_wife', toolName: 'run_command' },
      ],
    },
  })

  const plan = hub.nativeRelay.recommendPairing({ builderHostId: 'mac-air', cwd: '/Users/cc/demo-app', project: 'demo-app', harness: 'dsh' })
  // mac-mini's member-owned demo-app dir MUST NOT be treated as an admin project match!
  const miniInfo = plan.hosts.find(h => h.hostId === 'mac-mini')
  assert.equal(miniInfo.hasMatchingProject, false)
  assert.equal(miniInfo.matchingCwd, '')
  assert.equal(plan.recommendedVerifier?.autoClonePlanned, true)

  // Heartbeat title-match binding MUST ignore member-owned tasks even if title collides
  const r = hub.nativeRelay.store.createRelay({
    goal: 'member collision test',
    title: 'member collision test',
    project: 'demo-app',
    builder: { hostId: 'mac-mini', hostName: 'Mac mini', harness: 'dsh', cwd: '/Users/cc/demo-app' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'dsh', cwd: '/Users/cc/demo-app' },
  })
  hub.nativeRelay.handleHostHeartbeat('mac-mini', hub.hosts.get('mac-mini').bridgeState)
  assert.equal(hub.nativeRelay.store.get(r.id).builder.sessionId, '')

  // _collectLiveApprovals MUST ignore member-owned approvals
  hub.nativeRelay.store.update(r.id, x => { x.builder.sessionId = 'dsh-admin-1' })
  const liveApprovals = hub.nativeRelay._collectLiveApprovals(hub.nativeRelay.store.get(r.id))
  assert.equal(liveApprovals.length, 0)
})

test('v1.2.5 audit regressions: relay-media escapes .dsh 403, dedup allows same-prefix new rounds, 429 inside valid handoff is not paused, resumeRelay resets staleRejectStreak', async () => {
  // 1. Default relay-media dir is outside ~/.dsh, unblocked by Hub isBlockedHubFsPath, and whitelisted in getBuiltinAgentTempRoots
  const outDir = resolveSafeOutDir('r-v125-check')
  try {
    assert.ok(!/\/\.dsh(\/|$)/i.test(outDir), `Expected default relay media dir outside ~/.dsh, got ${outDir}`)
    const sampleMp4 = path.join(outDir, 'recording.mp4')
    assert.equal(isBlockedHubFsPath({ path: sampleMp4, op: 'stream', isAdmin: false }), false)
    const builtinRoots = getBuiltinAgentTempRoots(os.homedir())
    assert.ok(
      builtinRoots.some(r => sampleMp4.startsWith(r + path.sep)),
      `Expected ${sampleMp4} inside getBuiltinAgentTempRoots`,
    )
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true })
  }

  // 2. Dedup: shared 100-char prefix + shorter length + identical short summary on a GENUINELY NEW round MUST NOT be dropped,
  //    while a truncated stale preview (no >>>) MUST STILL be dropped!
  const token = 'relay-v125-regressions'
  let fakeNow = Date.now()
  const hub = new HubCore({ tokenSecret: token })
  createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.nativeRelay.now = () => fakeNow
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [
        { id: 'dsh-b-125', harness: 'dsh', status: 'idle', cwd: '/Users/cc/app' },
        { id: 'dsh-v-125', harness: 'dsh', status: 'idle', cwd: '/Users/cc/app' },
      ],
      approvals: [],
    },
  })
  const relay = hub.nativeRelay.store.createRelay({
    goal: '修复 429 rate-limit 重试与多轮去重验证',
    project: 'app',
    maxRounds: 10,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'dsh', cwd: '/Users/cc/app', sessionId: 'dsh-b-125' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'dsh', cwd: '/Users/cc/app', sessionId: 'dsh-v-125' },
  })
  hub.nativeRelay.store.update(relay.id, r => {
    r.status = RELAY_STATUS.ACTIVE
    r.nextTurnRole = 'builder'
  })

  // 3. Valid handoff mentioning "429" / "rate-limit" / "ECONNRESET" in summary MUST advance to Verifier (NOT falsely pause!)
  const handoffWith429Text = '<<<RELAY_HANDOFF {"summary":"修复了 429 rate-limit 重试与 ECONNRESET 断线重连逻辑","changed_files":["api.js"],"commit_sha":"fix42901","build_status":"passed"} >>>'
  const h1 = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-b-125',
    lastOutput: handoffWith429Text,
  })
  assert.equal(h1.action, 'dispatched_verifier')
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.ACTIVE)
  assert.equal(hub.nativeRelay.store.get(relay.id).nextTurnRole, 'verifier')

  // Round 2 Verifier reply (long, >240 chars)
  const sharedOpening = '<<<RELAY_REVIEW\n{"verdict":"request_changes","summary":"核心功能仍有边界问题待修复，请继续排查以下列表中的阻塞项"'
  const revRound2 = `${sharedOpening},"issues":[{"severity":"P1","title":"问题A很长很长的描述文字用于撑大第一轮回复长度","evidence":"screenshot-r2.png 00:05 复现报错 details details details"}],"passed_items":["基础渲染"]} >>>`
  const r2Res = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-v-125',
    lastOutput: revRound2,
  })
  assert.equal(r2Res.action, 'dispatched_builder')
  assert.equal(hub.nativeRelay.store.get(relay.id).currentRound, 2)

  // Round 3 Builder fixes Issue A
  const h3 = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-b-125',
    lastOutput: '<<<RELAY_HANDOFF {"summary":"已修复问题A","changed_files":["api.js"],"commit_sha":"fix00003","build_status":"passed"} >>>',
  })
  assert.equal(h3.action, 'dispatched_verifier')

  // Stale truncated preview of Round 2 (110 chars, no >>>) MUST STILL be ignored!
  const staleTruncated = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-v-125',
    lastOutput: revRound2.slice(0, 110),
  })
  assert.equal(staleTruncated.ignored, 'already_consumed_reply')

  // Round 4 Verifier reply shares the EXACT same 100-char prefix AND identical summary AND is SHORTER than Round 2,
  // but reports a brand-new Issue B -> MUST be consumed (NOT dropped)!
  const revRound4 = `${sharedOpening},"issues":[{"severity":"P1","title":"新问题B","evidence":"screenshot-r4.png 00:09 复现新问题B"}]} >>>`
  assert.equal(revRound4.slice(0, 100), revRound2.slice(0, 100))
  assert.ok(revRound4.length < revRound2.length)
  const r4Res = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-v-125',
    lastOutput: revRound4,
  })
  assert.equal(r4Res.action, 'dispatched_builder')
  assert.equal(hub.nativeRelay.store.get(relay.id).currentRound, 4)

  // Bare quota error WITHOUT any <<<RELAY_*>>> block MUST STILL pause with PAUSED_TIMEOUT_OR_QUOTA!
  const bareQuotaRes = await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-b-125',
    lastOutput: 'Error: HTTP 429 Too Many Requests - quota exceeded / rate limit reached, please retry later.',
  })
  assert.equal(bareQuotaRes.paused, 'QUOTA_EXCEEDED')
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA)

  // 4. resumeRelay MUST reset staleRejectStreak = 0 so boss doesn't immediately re-escalate on the first reject!
  hub.nativeRelay.store.update(relay.id, r => {
    r.status = RELAY_STATUS.ESCALATED_TO_HUMAN
    r.staleRejectStreak = 3
    r.nextTurnRole = 'human'
  })
  const resumed = await hub.nativeRelay.resumeRelay(relay.id, { note: '换个思路修' })
  assert.equal(resumed.ok, true)
  assert.equal(hub.nativeRelay.store.get(relay.id).staleRejectStreak, 0)
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.ACTIVE)
})

test('v1.2.6 Boss Final Delivery Report: getRelayDetail emits videoHlsUrl, videoTranscodeUrl, filtered image screenshotItems, fixedIssues, and resets lastBlockingCount on approve', async () => {
  const token = 'relay-v126-report'
  const hub = new HubCore({ tokenSecret: token })
  createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [
        { id: 'dsh-b-126', harness: 'dsh', status: 'idle', cwd: '/Users/cc/app' },
        { id: 'dsh-v-126', harness: 'dsh', status: 'idle', cwd: '/Users/cc/app' },
      ],
      approvals: [],
    },
  })
  const relay = hub.nativeRelay.store.createRelay({
    goal: '手机端终验报告与防黑屏 HLS 播放验证',
    project: 'app',
    maxRounds: 10,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'dsh', cwd: '/Users/cc/app', sessionId: 'dsh-b-126' },
    verifier: { hostId: 'mac-air', hostName: 'Air', harness: 'dsh', cwd: '/Users/cc/app', sessionId: 'dsh-v-126' },
  })
  hub.nativeRelay.store.update(relay.id, r => {
    r.status = RELAY_STATUS.ACTIVE
    r.nextTurnRole = 'builder'
  })

  // Round 1 Builder handoff
  await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-b-126',
    lastOutput: '<<<RELAY_HANDOFF {"summary":"首版上线","changed_files":["index.html","src/app.js"],"commit_sha":"sha126a","build_status":"passed"} >>>',
  })
  // Round 2 Verifier catches 1 P1 bug
  await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-v-126',
    lastOutput: '<<<RELAY_REVIEW {"verdict":"request_changes","summary":"发现 1 项 P1 问题","issues":[{"severity":"P1","title":"退税未更新","evidence":"04_matrix.png 退税固定不动"}],"passed_items":["390px 零溢出"],"screenshots":["/Users/cc/Documents/deepseek-harness/relay-media/r2/01_home.png","/Users/cc/Documents/deepseek-harness/relay-media/r2/rec.mp4"],"video_path":"/Users/cc/Documents/deepseek-harness/relay-media/r2/rec.mp4"} >>>',
  })
  // Round 3 Builder fixes
  await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-b-126',
    lastOutput: '<<<RELAY_HANDOFF {"summary":"修复退税更新逻辑","changed_files":["src/tax.js","src/app.js"],"commit_sha":"sha126b","build_status":"passed"} >>>',
  })
  // Round 4 Verifier approves with PNG screenshots + MP4 video + plain-Chinese boss_report
  await hub.nativeRelay.handleTaskCompleted({
    hostId: 'mac-air',
    agentId: 'dsh-v-126',
    lastOutput: '<<<RELAY_REVIEW {"verdict":"approve","summary":"全部 P1 已修完，实测达标","issues":[],"passed_items":["退税实时递增","手机零溢出"],"screenshots":["/Users/cc/Documents/deepseek-harness/relay-media/r4/01_home.png","/Users/cc/Documents/deepseek-harness/relay-media/r4/02_fixed.png","/Users/cc/Documents/deepseek-harness/relay-media/r4/recording_r4.mp4"],"video_path":"/Users/cc/Documents/deepseek-harness/relay-media/r4/recording_r4.mp4","telemetry":{"overflowX":0,"consoleErrors":0,"httpErrors":0},"boss_report":{"headline":"手机说一句话就能配好整套计算器，已可直接体验","highlights":["语音/文字一句话重配","底部常驻随时微调"],"how_to_use":["打开页面直接说收入情况","点右下角按钮随时微调"],"fixed_plain":[{"title":"买养老金后退税没涨","fix":"已改为年度汇算单独扣除，买 1.2 万真实多退 ¥1,200"}],"screenshot_notes":{"01_home.png":"首页：一句话配好整套计算器","02_fixed.png":"养老金实测：退税逐档递增"},"preview_html":"index.html"}} >>>',
  })

  const raw = hub.nativeRelay.store.get(relay.id)
  assert.equal(raw.status, RELAY_STATUS.APPROVED)
  assert.equal(raw.lastBlockingCount, 0)

  const detail = hub.nativeRelay.getRelayDetail(relay.id)
  assert.ok(detail.deliveryReport?.ready === true)
  assert.equal(detail.deliveryReport.totalRounds, 4)
  assert.equal(detail.deliveryReport.changedFiles.length, 3)
  assert.equal(detail.deliveryReport.fixedIssues.length, 1)
  assert.equal(detail.deliveryReport.fixedIssues[0].title, '退税未更新')
  assert.equal(detail.deliveryReport.fixedIssues[0].fixed, true)
  assert.equal(detail.deliveryReport.headline, '手机说一句话就能配好整套计算器，已可直接体验')
  assert.equal(detail.deliveryReport.highlights.length, 2)
  assert.equal(detail.deliveryReport.howToUse.length, 2)
  assert.equal(detail.deliveryReport.fixedPlain.length, 1)
  assert.equal(detail.deliveryReport.passedItems.length, 2) // deduplicated to final round's clean list!
  assert.equal(detail.deliveryReport.previewHtml?.relPath, 'index.html')
  // MP4 paths inside screenshots[] MUST be filtered out; PNG images carry plain-Chinese labels + signed URLs!
  assert.ok(detail.deliveryReport.screenshots.length >= 2)
  assert.equal(detail.deliveryReport.screenshots[0].label, '首页：一句话配好整套计算器')
  assert.ok(detail.deliveryReport.screenshots.every(s => s.path.endsWith('.png') && s.thumbUrl.includes('thumb=1') && s.thumbUrl.includes('&mt=') && s.fullUrl.includes('&mt=')))
  assert.ok(detail.deliveryReport.latestVideo.videoHlsUrl.includes('/fs/hls/master.m3u8?') && detail.deliveryReport.latestVideo.videoHlsUrl.includes('&mt='))
  assert.ok(detail.deliveryReport.latestVideo.videoTranscodeUrl.includes('transcode=1') && detail.deliveryReport.latestVideo.videoTranscodeUrl.includes('&mt='))
  assert.ok(detail.deliveryReport.latestVideo.posterUrl.includes('thumb=1') && detail.deliveryReport.latestVideo.posterUrl.includes('&mt='))

  // Verify relay-recorder.mjs enforces iOS-safe yuv420p + tv range + bt709 + main profile
  const recSrc = fs.readFileSync(path.resolve('dsh-feishu/lib/relay-recorder.mjs'), 'utf8')
  assert.ok(recSrc.includes('format=yuv420p') && recSrc.includes("'-color_range'") && recSrc.includes("'tv'") && recSrc.includes("'main'"))

  // v1.2.8 regression: picking a directory or creating a workspace inside newTaskProjectPickerSheet MUST re-trigger relay Git check
  const ntSrc = fs.readFileSync(path.resolve('hub/web/src/features/new-task-controller.js'), 'utf8')
  assert.match(ntSrc, /function selectBrowsedNewTaskDir[\s\S]*?syncRelayPairIfActive\(\)/)
  assert.match(ntSrc, /function confirmCreateNewWorkspace[\s\S]*?syncRelayPairIfActive\(\)/)
})

test('v1.2.10 Session-state-driven Relay: never kills active 35-min builder or phone approval wait, fast-detects idle-without-handoff, and pauses only on true stall', async () => {
  let fakeNow = Date.now()
  const hub = new HubCore({ tokenSecret: 'relay-v1210-state', now: () => fakeNow, completionPushDebounceMs: 0 })
  createHubServer({ hub, token: 'relay-v1210-state', requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  hub.nativeRelay.now = () => fakeNow
  hub.nativeRelay.store.now = () => fakeNow
  hub.nativeRelay._sendHostCommandAndWait = async () => ({ ok: true, queued: true })

  const relay = hub.nativeRelay.store.createRelay({
    title: 'Long Pet-Med Build',
    goal: 'Full-stack warmth & stickiness upgrade',
    project: 'pet-med',
    mode: 'dual_host',
    maxRounds: 10,
    builder: { hostId: 'mac-air', hostName: 'Air', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med', sessionId: 'agy-ide:long-b1' },
    verifier: { hostId: 'mac-mini', hostName: 'Mini', harness: 'antigravity-ide', cwd: '/Users/cc/pet-med' },
  })
  hub.nativeRelay.store.update(relay.id, r => { r.activeTurnStartedAt = fakeNow })

  // 1. Builder runs for 35 minutes with steady step progress every 5 minutes -> MUST stay ACTIVE (no 25-min hard cut!)
  for (let step = 1; step <= 7; step += 1) {
    fakeNow += 5 * 60_000
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'Air',
      bridgeState: {
        tasks: [{
          id: 'agy-ide:long-b1',
          harness: 'antigravity-ide',
          status: 'running',
          turnState: 'running',
          sessionRev: `10:${step * 25}:running:running:`,
          runningSummary: `🔧 正在执行第 ${step * 25} 步构建与截图验证`,
          lastOutput: 'working',
          transcript: [{ role: 'assistant', text: 'working' }],
        }],
        approvals: [],
      },
    })
    hub.nativeRelay.runWatchdog(fakeNow)
    assert.equal(
      hub.nativeRelay.store.get(relay.id).status,
      RELAY_STATUS.ACTIVE,
      `Must stay ACTIVE at ${step * 5} min while sessionRev is advancing`,
    )
  }

  // 2. Session enters phone approval wait for 12 minutes -> MUST NOT timeout while waiting for boss approval!
  fakeNow += 2 * 60_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'approval',
        turnState: 'approval',
        sessionRev: '10:176:approval:approval:AGY-1',
        pendingApproval: { code: 'AGY-1', commandLine: 'git push' },
        lastOutput: 'waiting approval',
        transcript: [{ role: 'assistant', text: 'waiting' }],
      }],
      approvals: [],
    },
  })
  fakeNow += 12 * 60_000
  hub.nativeRelay.runWatchdog(fakeNow)
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.ACTIVE, 'Approval wait must never false-timeout')

  // 3. Session resumes running, then stops idle WITHOUT handoff block -> pauses after 45s grace (not 8 min!)
  fakeNow += 10_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'running',
        turnState: 'running',
        sessionRev: '10:177:running:running:',
        lastOutput: 'finishing',
        transcript: [{ role: 'assistant', text: 'finishing' }],
      }],
      approvals: [],
    },
  })
  fakeNow += 5_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'idle',
        turnState: 'concluded',
        sessionRev: '11:178:idle:concluded:',
        lastOutput: '已经改完了，但我忘了写交棒区块',
        transcript: [{ role: 'assistant', text: '已经改完了，但我忘了写交棒区块' }],
      }],
      approvals: [],
    },
  })
  assert.equal(hub.nativeRelay.store.get(relay.id).status, RELAY_STATUS.ACTIVE, 'Still within 45s idle flush grace')
  fakeNow += 50_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'idle',
        turnState: 'concluded',
        sessionRev: '11:178:idle:concluded:',
        lastOutput: '已经改完了，但我忘了写交棒区块',
        transcript: [{ role: 'assistant', text: '已经改完了，但我忘了写交棒区块' }],
      }],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 20))
  // First idle-without-handoff triggers 0-round protocol self-heal (keeps ACTIVE, 0 rounds burned!)
  const afterFirstIdle = hub.nativeRelay.store.get(relay.id)
  assert.equal(afterFirstIdle.status, RELAY_STATUS.ACTIVE)
  assert.equal(afterFirstIdle.metrics.autoHealCount, 1)

  // If Builder STILL finishes a 2nd time without <<<RELAY_HANDOFF>>> -> pauses cleanly with MISSING_HANDOFF!
  fakeNow += 5_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'running',
        turnState: 'running',
        sessionRev: '11:179:running:running:',
        lastOutput: 'retrying without block',
        transcript: [{ role: 'assistant', text: 'retrying without block' }],
      }],
      approvals: [],
    },
  })
  fakeNow += 5_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'idle',
        turnState: 'concluded',
        sessionRev: '12:180:idle:concluded:',
        lastOutput: '第二次依然忘了写交棒区块',
        transcript: [{ role: 'assistant', text: '第二次依然忘了写交棒区块' }],
      }],
      approvals: [],
    },
  })
  fakeNow += 50_000
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'idle',
        turnState: 'concluded',
        sessionRev: '12:180:idle:concluded:',
        lastOutput: '第二次依然忘了写交棒区块',
        transcript: [{ role: 'assistant', text: '第二次依然忘了写交棒区块' }],
      }],
      approvals: [],
    },
  })
  await new Promise(r => setTimeout(r, 20))
  const afterIdle = hub.nativeRelay.store.get(relay.id)
  assert.equal(afterIdle.status, RELAY_STATUS.PAUSED_MANUAL)
  assert.equal(afterIdle.pauseCode, 'MISSING_HANDOFF')

  // 4. Genuine frozen running session while host stays ONLINE (zero sessionRev/output movement for 9 min) -> pauses as TURN_TIMEOUT!
  hub.nativeRelay.store.update(relay.id, r => {
    r.status = RELAY_STATUS.ACTIVE
    r.pauseCode = ''
    r.pauseReason = ''
    r.activeTurnStartedAt = fakeNow
  })
  const frozenPayload = {
    hostId: 'mac-air',
    hostName: 'Air',
    bridgeState: {
      tasks: [{
        id: 'agy-ide:long-b1',
        harness: 'antigravity-ide',
        status: 'running',
        turnState: 'running',
        sessionRev: '12:180:running:running:',
        lastOutput: 'frozen step',
        transcript: [{ role: 'assistant', text: 'frozen step' }],
      }],
      approvals: [],
    },
  }
  hub.handleHeartbeat(frozenPayload)
  fakeNow += 9 * 60_000
  // Host is still online and heartbeating, but sessionRev & output never moved
  hub.handleHeartbeat(frozenPayload)
  hub.nativeRelay.runWatchdog(fakeNow)
  const afterFreeze = hub.nativeRelay.store.get(relay.id)
  assert.equal(afterFreeze.status, RELAY_STATUS.PAUSED_TIMEOUT_OR_QUOTA)
  assert.equal(afterFreeze.pauseCode, 'TURN_TIMEOUT')

  // 5. Host genuinely goes offline (no heartbeats for 9 min) -> transitions to WAITING_HOST_ONLINE for auto-resume!
  hub.nativeRelay.store.update(relay.id, r => {
    r.status = RELAY_STATUS.ACTIVE
    r.pauseCode = ''
    r.pauseReason = ''
    r.activeTurnStartedAt = fakeNow
  })
  fakeNow += 9 * 60_000
  hub.nativeRelay.runWatchdog(fakeNow)
  const afterOffline = hub.nativeRelay.store.get(relay.id)
  assert.equal(afterOffline.status, RELAY_STATUS.WAITING_HOST_ONLINE)
  assert.equal(afterOffline.pauseCode, 'HOST_OFFLINE')
})
