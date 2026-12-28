import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { GoalCopilotBridge } from '../../hub/goal-copilot-bridge.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createGoalCopilotUi } from '../../hub/web/src/copilot/goal-copilot-ui.js'

test('External Plugin Protocol v1.1: multi-plugin slots, restricted reverse dispatch, security boundaries & triggerMeta', async t => {
  const workDir = mkdtempSync(join(tmpdir(), 'pa-plugin-v11-test-'))
  t.after(() => {
    try { rmSync(workDir, { recursive: true, force: true }) } catch { }
  })

  await t.test('auto-migrates legacy v1 single-plugin config file into plugins[0] ("default") with full backward compatibility', async () => {
    const cfgPath = join(workDir, 'legacy-v1.json')
    writeFileSync(
      cfgPath,
      JSON.stringify({
        enabled: true,
        pluginUrl: 'http://127.0.0.1:8789',
        authToken: 'legacy-secret-1234',
        brainTarget: 'none',
      }),
      'utf8',
    )

    const bridge = new GoalCopilotBridge({
      hub: { hosts: new Map() },
      configFile: cfgPath,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, name: 'Legacy Bot', shortLabel: '🎯 副驾' }),
      }),
    })

    const cfg = bridge.getConfig()
    assert.equal(cfg.enabled, true)
    assert.equal(cfg.pluginUrl, 'http://127.0.0.1:8789')
    assert.equal(cfg.hasAuthToken, true)
    assert.equal(cfg.plugins.length, 1)
    assert.equal(cfg.plugins[0].id, 'default')
    assert.equal(cfg.plugins[0].scope.allowReverseDispatch, false)
    assert.deepEqual(cfg.plugins[0].scope.allowedWorkspaces, [])

    const health = await bridge.checkHealth()
    assert.equal(health.connected, true)
    assert.equal(health.detail.name, 'Legacy Bot')
  })

  await t.test('isolates multiple plugins by workspace, supports both /api/panel and /api/plugin/panel paths, and passes triggerMeta through task_completed -> panel -> action', async () => {
    const calledUrls = []
    const calledBodies = []
    const mockFetch = async (url, init) => {
      calledUrls.push(url)
      const parsedBody = init?.body ? JSON.parse(init.body) : null
      calledBodies.push({ url, auth: init?.headers?.Authorization || '', body: parsedBody })
      if (url === 'http://127.0.0.1:8789/api/panel') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            panel: { title: 'Default Bot', body: 'Generic tip', options: [{ label: 'Fill', kind: 'fill', text: 'ok' }] },
          }),
        }
      }
      if (url === 'https://studio.example.com/api/plugin/panel') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            panel: {
              title: 'Studio Reviewer',
              badge: '2 Options',
              tone: 'info',
              body: `Feedback ${parsedBody?.triggerMeta?.feedbackId || 'none'}`,
              options: [
                { id: 'opt_a', label: 'Apply A', kind: 'callback', style: 'primary', actionId: 'apply_option', payload: { variant: 'A' } },
              ],
            },
          }),
        }
      }
      if (url === 'https://studio.example.com/api/plugin/action') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            toast: `Applied for ${parsedBody?.triggerMeta?.feedbackId}`,
            panel: null,
          }),
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: 'Not Found' }) }
    }

    let nowMs = 1_796_320_000_000
    const hub = new HubCore({ now: () => nowMs })
    hub.handleHeartbeat({
      hostId: 'mac-pro',
      hostName: 'MacBook Pro',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141',
            title: 'Studio Session',
            project: 'workspace-alpha',
            cwd: '/Users/dev/workspace-alpha',
            status: 'idle',
            pinned: true,
            updatedAt: nowMs - 1000,
            lastOutput: 'Drafted Option A and Option B.',
            transcript: [{ role: 'assistant', text: 'Drafted Option A and Option B.' }],
          },
          {
            id: 'agy-ide:other-session-1',
            title: 'Other Repo',
            project: 'workspace-beta',
            cwd: '/Users/dev/workspace-beta',
            status: 'idle',
            updatedAt: nowMs - 500,
            lastOutput: 'Done beta.',
            transcript: [{ role: 'assistant', text: 'Done beta.' }],
          },
        ],
        approvals: [],
        workspaces: ['/Users/dev/workspace-alpha', '/Users/dev/workspace-beta'],
      },
    })

    const bridge = new GoalCopilotBridge({
      hub,
      configFile: join(workDir, 'multi.json'),
      fetchImpl: mockFetch,
      now: () => nowMs,
    })

    const p1 = bridge.upsertPlugin({
      id: 'default',
      enabled: true,
      name: 'Default Bot',
      shortLabel: '🎯 副驾',
      pluginUrl: 'http://127.0.0.1:8789',
      authToken: 'tok-default-out',
      scope: { allowReverseDispatch: false, allowedWorkspaces: [] },
    })
    assert.equal(p1.ok, true)

    const p2 = bridge.upsertPlugin({
      id: 'studio-bot',
      enabled: true,
      name: 'Studio Reviewer',
      shortLabel: '🎬 审稿',
      pluginUrl: 'https://studio.example.com/api/plugin',
      authToken: 'tok-studio-out',
      scope: {
        allowReverseDispatch: true,
        allowedWorkspaces: ['workspace-alpha'],
        autoMatchWorkspace: 'workspace-alpha',
      },
    })
    assert.equal(p2.ok, true)
    assert.match(p2.generatedInboundToken, /^pa_plg_studiobot_/, 'enabling reverse dispatch must auto-mint secure inboundToken')

    // 1. task_completed on workspace-beta -> ONLY `default` is called; `studio-bot` is completely silent!
    await bridge.handleTaskCompleted({
      hostId: 'mac-pro',
      hostName: 'MacBook Pro',
      task: { id: 'agy-ide:other-session-1', title: 'Other Repo', project: 'workspace-beta', cwd: '/Users/dev/workspace-beta' },
    })
    assert.deepEqual(calledUrls, ['http://127.0.0.1:8789/api/panel'])

    // 2. Reverse dispatch from studio-bot with meta -> queues command + caches triggerMeta
    calledUrls.length = 0
    calledBodies.length = 0
    const disp = bridge.dispatchFromPlugin('studio-bot', {
      type: 'prompt',
      text: 'Please revise title with 2 directions.',
      idempotencyKey: 'fb_42',
      target: {
        hostId: 'mac-pro',
        agentId: '29e1775c-a744-4e20-8b9a-a3efbeb1c141', // bare UUID matches `agy-ide:<uuid>`!
      },
      meta: {
        source: 'external-studio',
        feedbackId: 'fb_42',
        targetField: 'title',
      },
    })
    assert.equal(disp.status, 200)
    assert.equal(disp.json.ok, true)
    assert.equal(disp.json.agentId, 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141')
    assert.equal(disp.json.deduplicated, false)

    // 3. task_completed on workspace-alpha -> calls BOTH plugins; studio-bot hits `/api/plugin/panel` (NOT `/api/plugin/api/panel`) WITH triggerMeta!
    await bridge.handleTaskCompleted({
      hostId: 'mac-pro',
      hostName: 'MacBook Pro',
      task: {
        id: 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141',
        title: 'Studio Session',
        project: 'workspace-alpha',
        cwd: '/Users/dev/workspace-alpha',
      },
    })
    assert.ok(calledUrls.includes('http://127.0.0.1:8789/api/panel'))
    assert.ok(calledUrls.includes('https://studio.example.com/api/plugin/panel'))
    const studioPanelCall = calledBodies.find(c => c.url === 'https://studio.example.com/api/plugin/panel')
    assert.equal(studioPanelCall.auth, 'Bearer tok-studio-out')
    assert.deepEqual(studioPanelCall.body.triggerMeta, {
      source: 'external-studio',
      feedbackId: 'fb_42',
      targetField: 'title',
    })

    // 4. Cached panels include BOTH plugins cleanly
    const cached = bridge.getCachedPanel({
      hostId: 'mac-pro',
      agentId: 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141',
    })
    assert.equal(cached.panels.length, 2)
    assert.equal(cached.panels.find(p => p.pluginId === 'studio-bot').body, 'Feedback fb_42')

    // 5. Action callback hits `/api/plugin/action` with triggerMeta and clears only studio-bot's panel
    const actRes = await bridge.runAction({
      pluginId: 'studio-bot',
      hostId: 'mac-pro',
      agentId: 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141',
      actionId: 'apply_option',
      payload: { variant: 'A' },
    })
    assert.equal(actRes.ok, true)
    assert.equal(actRes.toast, 'Applied for fb_42')
    assert.equal(actRes.panel, null)
    const afterAct = bridge.getCachedPanel({
      hostId: 'mac-pro',
      agentId: 'agy-ide:29e1775c-a744-4e20-8b9a-a3efbeb1c141',
    })
    assert.equal(afterAct.panels.length, 1, 'clearing studio-bot panel must NOT disturb default plugin panel')
    assert.equal(afterAct.panels[0].pluginId, 'default')
  })

  await t.test('Hub server enforces strict auth isolation, command whitelist, workspace boundary, priority ranking, 409 offline, idempotency, rate limit & token rotation', async () => {
    let nowMs = 1_796_325_000_000
    const hub = new HubCore({ now: () => nowMs })
    const adminToken = 'hub-super-secret-admin-token-9999'
    const app = createHubServer({
      hub,
      token: adminToken,
      requireToken: true,
    })

    // Simulate production security: enable deviceApprovalEnabled + register one trusted admin device
    hub.deviceApprovalEnabled = true
    const devReg = hub.registerTrustedDevice({ name: 'Admin Phone', userAgent: 'iPhone', ip: '127.0.0.1' })
    const adminHeaders = { authorization: `Bearer ${devReg.deviceToken}` }

    // Seed online Mac with 3 workspaces (including prefix-confusion `workspace-alpha-evil`) + 1 offline Mac
    hub.handleHeartbeat({
      hostId: 'mac-online',
      hostName: 'Mac Online',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:alpha-running',
            title: 'Alpha Running',
            project: 'workspace-alpha',
            cwd: '/Users/dev/workspace-alpha',
            status: 'running',
            pinned: false,
            updatedAt: nowMs - 100,
            transcript: [{ role: 'assistant', text: 'secret transcript should never leak in /targets' }],
          },
          {
            id: 'agy-ide:alpha-idle',
            title: 'Alpha Idle',
            project: 'workspace-alpha',
            cwd: '/Users/dev/workspace-alpha',
            status: 'idle',
            pinned: false,
            updatedAt: nowMs - 200,
            transcript: [],
          },
          {
            id: 'agy-ide:alpha-pinned',
            title: 'Alpha Pinned',
            project: 'workspace-alpha',
            cwd: '/Users/dev/workspace-alpha',
            status: 'idle',
            pinned: true,
            updatedAt: nowMs - 5000,
            transcript: [],
          },
          {
            id: 'agy-ide:alpha-evil',
            title: 'Prefix Confusion Trap',
            project: 'workspace-alpha-evil',
            cwd: '/Users/dev/workspace-alpha-evil',
            status: 'idle',
            pinned: true,
            updatedAt: nowMs - 50,
            transcript: [],
          },
          {
            id: 'agy-ide:beta-secret',
            title: 'Beta Secret Repo',
            project: 'workspace-beta',
            cwd: '/Users/dev/workspace-beta',
            status: 'idle',
            updatedAt: nowMs - 50,
            transcript: [],
          },
        ],
        approvals: [],
        workspaces: ['/Users/dev/workspace-alpha', '/Users/dev/workspace-beta'],
      },
    })

    // Register restricted plugin via admin endpoint
    const createRes = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins',
      headers: adminHeaders,
      body: {
        id: 'review-bot',
        enabled: true,
        name: 'Review Bot',
        shortLabel: '🔎 复核',
        pluginUrl: 'https://review.example.com/api/plugin',
        scope: {
          allowReverseDispatch: true,
          allowedWorkspaces: ['workspace-alpha'],
          autoMatchWorkspace: 'workspace-alpha',
        },
      },
    })
    assert.equal(createRes.status, 200)
    const inboundToken = createRes.json.generatedInboundToken
    assert.ok(inboundToken && inboundToken.length >= 20)

    // Also register a read-only plugin (`allowReverseDispatch: false`)
    const roRes = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins',
      headers: adminHeaders,
      body: {
        id: 'readonly-bot',
        enabled: true,
        pluginUrl: 'http://127.0.0.1:8790',
        generateInboundToken: true,
        scope: { allowReverseDispatch: false, allowedWorkspaces: [] },
      },
    })
    assert.equal(roRes.status, 200)
    const roToken = roRes.json.generatedInboundToken

    // 1. Auth isolation checks
    const badAuth = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: 'Bearer wrong-token-xxx' },
      body: { type: 'prompt', text: 'hello' },
    })
    assert.equal(badAuth.status, 401)

    // Master admin token must NOT be accepted as plugin inboundToken
    const masterOnDispatch = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { type: 'prompt', text: 'hello' },
    })
    assert.equal(masterOnDispatch.status, 401)

    // Query-string token must NOT be accepted on plugin inbound endpoints
    const queryTokOnTargets = await app.dispatchRequest({
      method: 'GET',
      url: `/api/copilot/plugins/review-bot/targets?token=${encodeURIComponent(inboundToken)}`,
    })
    assert.equal(queryTokOnTargets.status, 401)

    // Plugin inboundToken must NEVER grant access to /api/state, /api/copilot/config, or /api/hosts/:id/command!
    for (const forbidden of [
      { method: 'GET', url: '/api/state' },
      { method: 'GET', url: '/api/copilot/config' },
      { method: 'POST', url: '/api/hosts/mac-online/command', body: { type: 'approve', code: 'A1B2' } },
    ]) {
      const escRes = await app.dispatchRequest({
        ...forbidden,
        headers: { authorization: `Bearer ${inboundToken}` },
      })
      assert.equal(escRes.status, 401, `plugin inboundToken must NEVER access ${forbidden.url}`)
    }

    // 2. Reverse dispatch disabled -> 403
    const roDispatch = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/readonly-bot/dispatch',
      headers: { authorization: `Bearer ${roToken}` },
      body: { type: 'prompt', text: 'try dispatch' },
    })
    assert.equal(roDispatch.status, 403)
    assert.equal(roDispatch.json.code, 'REVERSE_DISPATCH_DISABLED')

    // 3. Forbidden command types -> 403
    for (const badType of ['approve', 'deny', 'stop', 'approval', 'load_full_transcript', '']) {
      const res = await app.dispatchRequest({
        method: 'POST',
        url: '/api/copilot/plugins/review-bot/dispatch',
        headers: { authorization: `Bearer ${inboundToken}` },
        body: { type: badType, code: 'A1B2', text: 'nope' },
      })
      assert.equal(res.status, 403, `command type "${badType}" must be blocked with 403`)
      assert.equal(res.json.code, 'FORBIDDEN_COMMAND_TYPE')
    }

    // 4. GET /targets returns ONLY `workspace-alpha` (blocks `workspace-beta` AND `workspace-alpha-evil`!) with zero transcript leak
    const targetsRes = await app.dispatchRequest({
      method: 'GET',
      url: '/api/copilot/plugins/review-bot/targets',
      headers: { authorization: `Bearer ${inboundToken}` },
    })
    assert.equal(targetsRes.status, 200)
    assert.equal(targetsRes.json.targets.length, 3)
    assert.deepEqual(
      targetsRes.json.targets.map(t => t.agentId),
      ['agy-ide:alpha-pinned', 'agy-ide:alpha-idle', 'agy-ide:alpha-running'],
      'targets must rank pinned > idle > running and exclude other/prefix-confusion workspaces',
    )
    assert.equal(targetsRes.json.targets[0].transcript, undefined)

    // 5. Explicit cross-workspace dispatch -> 403 WORKSPACE_FORBIDDEN (never silently falls back!)
    for (const badAgentId of ['agy-ide:beta-secret', 'agy-ide:alpha-evil']) {
      const crossRes = await app.dispatchRequest({
        method: 'POST',
        url: '/api/copilot/plugins/review-bot/dispatch',
        headers: { authorization: `Bearer ${inboundToken}` },
        body: {
          type: 'prompt',
          text: 'sneaky prompt',
          target: { hostId: 'mac-online', agentId: badAgentId, fallbackToActiveInWorkspace: true },
        },
      })
      assert.equal(crossRes.status, 403, `targeting ${badAgentId} must return 403`)
      assert.equal(crossRes.json.code, 'WORKSPACE_FORBIDDEN')
    }

    // 6. Auto-match picks pinned session first, and idempotencyKey deduplicates cleanly
    const ok1 = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: `Bearer ${inboundToken}` },
      body: {
        type: 'prompt',
        text: 'Revise draft #1',
        idempotencyKey: 'idem-001',
        target: { workspaceHint: 'workspace-alpha', fallbackToActiveInWorkspace: true },
        meta: { feedbackId: 'fb_001' },
      },
    })
    assert.equal(ok1.status, 200)
    assert.equal(ok1.json.agentId, 'agy-ide:alpha-pinned')
    assert.equal(ok1.json.deduplicated, false)
    assert.equal(hub.hosts.get('mac-online').commands.length, 1)

    const ok1Dup = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: `Bearer ${inboundToken}` },
      body: {
        type: 'prompt',
        text: 'Revise draft #1',
        idempotencyKey: 'idem-001',
        target: { workspaceHint: 'workspace-alpha', fallbackToActiveInWorkspace: true },
      },
    })
    assert.equal(ok1Dup.status, 200)
    assert.equal(ok1Dup.json.deduplicated, true)
    assert.equal(ok1Dup.json.commandId, ok1.json.commandId)
    assert.equal(hub.hosts.get('mac-online').commands.length, 1, 'duplicate idempotencyKey must NOT enqueue twice')

    // 7. Rate limit (max 20/min; 2 blocked workspace probes + 1 ok1 = 3 consumed -> next 17 succeed, 21st returns 429!)
    for (let i = 0; i < 17; i += 1) {
      const r = await app.dispatchRequest({
        method: 'POST',
        url: '/api/copilot/plugins/review-bot/dispatch',
        headers: { authorization: `Bearer ${inboundToken}` },
        body: { type: 'steer', text: `steer #${i}` },
      })
      assert.equal(r.status, 200)
    }
    const overLimit = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: `Bearer ${inboundToken}` },
      body: { type: 'steer', text: '21st message in same minute' },
    })
    assert.equal(overLimit.status, 429)
    assert.equal(overLimit.json.code, 'RATE_LIMITED')

    // 8. Advance clock 6 min -> rate limit clears AND host goes offline (> ONLINE_TTL_MS) -> returns 409 NO_ONLINE_SESSION!
    nowMs += 6 * 60_000
    const offlineRes = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/dispatch',
      headers: { authorization: `Bearer ${inboundToken}` },
      body: { type: 'prompt', text: 'when mac is asleep', idempotencyKey: 'idem-001' },
    })
    assert.equal(offlineRes.status, 409)
    assert.equal(offlineRes.json.code, 'NO_ONLINE_SESSION')

    // 9. Rotate inbound token -> old token immediately returns 401, new token returns 200
    const rotRes = await app.dispatchRequest({
      method: 'POST',
      url: '/api/copilot/plugins/review-bot/rotate-token',
      headers: adminHeaders,
    })
    assert.equal(rotRes.status, 200)
    const rotatedToken = rotRes.json.inboundToken
    assert.notEqual(rotatedToken, inboundToken)

    const oldTokAfterRot = await app.dispatchRequest({
      method: 'GET',
      url: '/api/copilot/plugins/review-bot/targets',
      headers: { authorization: `Bearer ${inboundToken}` },
    })
    assert.equal(oldTokAfterRot.status, 401)

    const newTokAfterRot = await app.dispatchRequest({
      method: 'GET',
      url: '/api/copilot/plugins/review-bot/targets',
      headers: { authorization: `Bearer ${rotatedToken}` },
    })
    assert.equal(newTokAfterRot.status, 200)
  })

  await t.test('Frontend multi-plugin UI filters buttons/cards by session workspace and renders multi-plugin settings cleanly', async () => {
    const origFetch = globalThis.fetch
    const origDoc = globalThis.document
    const origWin = globalThis.window

    const els = {
      chatCopilotBtn: { style: {}, dataset: {}, textContent: '', classList: { toggle() {} } },
      chatCopilotExtraBtns: { style: {}, innerHTML: '' },
      copilotReviewCard: { style: {}, innerHTML: '' },
    }
    globalThis.document = { getElementById: id => els[id] || null }
    globalThis.window = {}

    let activeSession = {
      id: 'agy-ide:alpha-1',
      hostId: 'mac-1',
      project: 'workspace-alpha',
      cwd: '/Users/dev/workspace-alpha',
      status: 'idle',
    }

    globalThis.fetch = async url => {
      if (url === '/api/copilot/config') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            config: { enabled: true, anyEnabled: true },
            plugins: [
              {
                id: 'default',
                enabled: true,
                name: 'Default Bot',
                shortLabel: '🎯 副驾',
                pluginUrl: 'http://127.0.0.1:8789',
                scope: { allowReverseDispatch: false, allowedWorkspaces: [] },
              },
              {
                id: 'studio-bot',
                enabled: true,
                name: 'Studio Bot',
                shortLabel: '🎬 审稿',
                pluginUrl: 'https://studio.example.com/api/plugin',
                scope: { allowReverseDispatch: true, allowedWorkspaces: ['workspace-alpha'] },
              },
            ],
          }),
        }
      }
      if (url.startsWith('/api/copilot/health')) {
        return { ok: true, json: async () => ({ ok: true, connected: true, detail: { name: 'Bot', statusText: 'OK' } }) }
      }
      if (url.startsWith('/api/copilot/panel')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            enabled: true,
            panels: [
              { pluginId: 'default', title: 'Default Card', body: 'Hello 1', options: [] },
              { pluginId: 'studio-bot', title: 'Studio Card', body: 'Hello 2', options: [] },
            ],
          }),
        }
      }
      if (url === '/api/copilot/plugins') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            plugin: { id: 'studio-bot', enabled: true, pluginUrl: 'https://studio.example.com/api/plugin' },
            generatedInboundToken: 'pa_plg_studiobot_abcdef123456',
          }),
        }
      }
      throw new Error(`Unexpected fetch ${url}`)
    }

    try {
      const copiedCalls = []
      const ui = createGoalCopilotUi({
        getToken: () => 'tok-ui',
        getActiveSession: () => activeSession,
        copyText: async (text, { successMessage = 'ok', title = 'copy' } = {}) => {
          copiedCalls.push({ text, successMessage, title })
          return true
        },
      })
      await ui.refreshConfig({ probeHealth: true })
      await ui.syncSessionPanel(activeSession)

      // On workspace-alpha: BOTH plugins match -> unified single Toolbox button (no bottom-bar overflow!)
      // + tabbed multi-card shell so both plugins stay concurrently usable without stacking a tall wall!
      assert.equal(els.chatCopilotBtn.style.display, 'inline-flex')
      assert.equal(els.chatCopilotBtn.dataset.pluginId, '__toolbox__')
      assert.match(els.chatCopilotBtn.innerHTML, /🧩 插件.*\(2\)/)
      assert.equal(els.chatCopilotExtraBtns.style.display, 'none')
      assert.equal(els.chatCopilotExtraBtns.innerHTML, '')
      assert.match(els.copilotReviewCard.innerHTML, /pa-multi-card-shell/)
      assert.match(els.copilotReviewCard.innerHTML, /🎯 副驾/)
      assert.match(els.copilotReviewCard.innerHTML, /🎬 审稿/)
      assert.match(els.copilotReviewCard.innerHTML, /Default Card/)
      globalThis.window.selectPluginChatCardTab('http:studio-bot')
      assert.match(els.copilotReviewCard.innerHTML, /Studio Card/)

      // Switch to workspace-beta: ONLY `default` matches -> still unified neutral `🧩 插件` Toolbox button (no specific plugin name plastered on unrelated chats!)
      activeSession = {
        id: 'agy-ide:beta-1',
        hostId: 'mac-1',
        project: 'workspace-beta',
        cwd: '/Users/dev/workspace-beta',
        status: 'idle',
      }
      ui.renderForActiveSession()
      assert.equal(els.chatCopilotBtn.style.display, 'inline-flex')
      assert.equal(els.chatCopilotBtn.dataset.pluginId, '__toolbox__')
      assert.equal(els.chatCopilotBtn.innerHTML, '<span>🧩 插件</span>')
      assert.equal(ui.getSessionToolboxItems(activeSession).length, 1)
      assert.equal(ui.getSessionToolboxItems(activeSession)[0].id, 'default')
      assert.equal(els.chatCopilotExtraBtns.style.display, 'none')
      assert.equal(els.chatCopilotExtraBtns.innerHTML, '')

      // Settings subpage renders both plugins + multi-plugin controls cleanly
      const settingsHtml = ui.renderSettingsSubpageHtml()
      assert.match(settingsHtml, /Default Bot/)
      assert.match(settingsHtml, /Studio Bot/)
      assert.match(settingsHtml, /双向（仅限发消息）/)
      assert.match(settingsHtml, /新增插件/)

      // One-click copy generated inboundToken passes valid options object (never null!) to copyText
      await ui.savePluginEntry({ id: 'studio-bot', enabled: true, pluginUrl: 'https://studio.example.com/api/plugin' })
      globalThis.window.copilotCopyGeneratedToken()
      assert.equal(copiedCalls.length, 1)
      assert.equal(copiedCalls[0].text, 'pa_plg_studiobot_abcdef123456')
      assert.match(copiedCalls[0].successMessage, /已复制/)

      // Ensure open-source cleanliness across all modified v1.1 files
      for (const rel of [
        'hub/goal-copilot-bridge.js',
        'hub/web/src/copilot/goal-copilot-ui.js',
        'docs/EXTERNAL_PLUGIN_PROTOCOL.md',
      ]) {
        const src = readFileSync(join(process.cwd(), rel), 'utf8')
        assert.doesNotMatch(src, /creator-launch-os|creator-director|339795034470/i, `${rel} must remain generic & open-source clean`)
      }
    } finally {
      globalThis.fetch = origFetch
      globalThis.document = origDoc
      globalThis.window = origWin
    }
  })

  await t.test('Bridge passes full >600-char assistant reply (head+tail up to 6000), enforces fail-closed workspace scope, and UI deduplicates Toolbox trigger while keeping dual-card tabs distinct', async () => {
    // 1. Bridge _findTaskContext prefers full transcript assistant reply over 600-char task.lastOutput
    const longBody = `${'A'.repeat(1800)}\n<<<AGENT_BOARD_HANDOFF\n{"summary":"done","commit_sha":"abc123"}\n>>>`
    const megaBody = `${'HEAD_MARKER_'.repeat(300)}${'M'.repeat(4000)}\n<<<AGENT_BOARD_HANDOFF\n{"verdict":"approve","commit_sha":"tail999"}\n>>>`
    const mockHub = {
      hosts: new Map([
        [
          'mac-1',
          {
            hostId: 'mac-1',
            hostName: 'Mac 1',
            bridgeState: {
              tasks: [
                {
                  id: 'agy-ide:long-reply',
                  title: 'Long Reply Task',
                  project: 'workspace-alpha',
                  lastOutput: longBody.slice(0, 600),
                  transcript: [
                    { role: 'user', text: 'Fix bug' },
                    { role: 'assistant', text: longBody },
                  ],
                },
                {
                  id: 'agy-ide:mega-reply',
                  title: 'Mega Reply Task',
                  project: 'workspace-alpha',
                  lastOutput: megaBody.slice(0, 600),
                  transcript: [
                    { role: 'user', text: 'Verify release' },
                    { role: 'assistant', text: megaBody },
                  ],
                },
              ],
              approvals: [],
            },
          },
        ],
      ]),
    }
    const bridge = new GoalCopilotBridge({ hub: mockHub, configFile: '' })
    const ctx = bridge._findTaskContext('mac-1', 'agy-ide:long-reply')
    assert.ok(ctx.lastOutput.length > 1800, `Expected full reply >1800 chars, got ${ctx.lastOutput.length}`)
    assert.match(ctx.lastOutput, /<<<AGENT_BOARD_HANDOFF/)
    assert.match(ctx.lastOutput, /"commit_sha":"abc123"/)

    // Replies > 6000 chars MUST keep both head and tail (so trailing structured markers are never clipped)
    const megaCtx = bridge._findTaskContext('mac-1', 'agy-ide:mega-reply')
    assert.ok(megaCtx.lastOutput.length <= 6000)
    assert.match(megaCtx.lastOutput, /^HEAD_MARKER_/)
    assert.match(megaCtx.lastOutput, /"commit_sha":"tail999"/)

    // P1-3: Short latest turn ("已完成") MUST NOT bleed an older longer previous-turn assistant reply!
    mockHub.hosts.get('mac-1').bridgeState.tasks.push({
      id: 'agy-ide:short-new-turn',
      title: 'Short New Turn',
      project: 'workspace-alpha',
      lastOutput: '已完成',
      transcript: [
        { role: 'assistant', text: `PREVIOUS_TURN_OLD_REPLY_${'Z'.repeat(1500)}` },
        { role: 'user', text: 'Next quick task' },
        { role: 'assistant', text: '已完成' },
      ],
    })
    const shortCtx = bridge._findTaskContext('mac-1', 'agy-ide:short-new-turn')
    assert.equal(shortCtx.lastOutput, '已完成')

    // P0-2: runAction enforces allowedWorkspaces for both current session AND payload.resolvedSessions!
    bridge.plugins = [
      {
        id: 'scoped-bot',
        enabled: true,
        pluginUrl: 'http://127.0.0.1:8789',
        scope: { allowedWorkspaces: ['workspace-alpha'], allowReverseDispatch: true },
      },
    ]
    mockHub.hosts.get('mac-1').bridgeState.tasks.push({
      id: 'agy-ide:secret-beta',
      title: 'Secret Beta',
      project: 'workspace-beta',
      cwd: '/Users/dev/workspace-beta',
      lastOutput: 'TOP_SECRET_CONTEXT',
    })
    const blockedCurrent = await bridge.runAction({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: 'agy-ide:secret-beta',
      actionId: 'studio_launch',
      inputText: 'run',
    })
    assert.equal(blockedCurrent.ok, false)
    assert.equal(blockedCurrent.code, 'WORKSPACE_FORBIDDEN')

    const blockedTarget = await bridge.runAction({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: 'agy-ide:long-reply',
      actionId: 'studio_launch',
      payload: {
        resolvedSessions: {
          verifier: { hostId: 'mac-1', agentId: 'agy-ide:secret-beta', project: 'workspace-beta' },
        },
      },
      inputText: 'run',
    })
    assert.equal(blockedTarget.ok, false)
    assert.equal(blockedTarget.code, 'WORKSPACE_FORBIDDEN')

    // P0-2 (4 bypass regressions):
    // (a) streamPanel ("Recall Control Panel") MUST enforce allowedWorkspaces (403)!
    const blockedStream = await bridge.streamPanel({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: 'agy-ide:secret-beta',
      event: 'manual_trigger',
    })
    assert.equal(blockedStream.status, 403)
    assert.equal(blockedStream.json.code, 'WORKSPACE_FORBIDDEN')

    // (b) Empty agentId MUST NOT bypass allowedWorkspaces!
    const blockedEmptyAgent = await bridge.runAction({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: '',
      actionId: 'studio_launch',
      inputText: 'run',
    })
    assert.equal(blockedEmptyAgent.ok, false)
    assert.equal(blockedEmptyAgent.code, 'WORKSPACE_FORBIDDEN')

    // (c) Unknown/forged resolvedSession with client-faked project name MUST fail closed!
    const blockedForgedSession = await bridge.runAction({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: 'agy-ide:long-reply',
      actionId: 'studio_launch',
      payload: {
        resolvedSessions: {
          verifier: { hostId: 'mac-1', agentId: 'agy-ide:nonexistent', project: 'workspace-alpha' },
        },
      },
      inputText: 'run',
    })
    assert.equal(blockedForgedSession.ok, false)
    assert.equal(blockedForgedSession.code, 'WORKSPACE_FORBIDDEN')

    // (d) Raw `hostId::agentId` embedded in payload.fields MUST also be checked!
    const blockedRawField = await bridge.runAction({
      pluginId: 'scoped-bot',
      hostId: 'mac-1',
      agentId: 'agy-ide:long-reply',
      actionId: 'studio_launch',
      payload: {
        fields: { verifier: 'mac-1::agy-ide:secret-beta' },
      },
      inputText: 'run',
    })
    assert.equal(blockedRawField.ok, false)
    assert.equal(blockedRawField.code, 'WORKSPACE_FORBIDDEN')

    // 2. UI deduplicates same-ID GitHub Studio plugin + HTTP External plugin in Toolbox triggers and summary text,
    //    while keeping BOTH MCP telemetry card and HTTP panel card accessible with disambiguated tab labels!
    const origFetch = globalThis.fetch
    const origDoc = globalThis.document
    const origWin = globalThis.window
    const els = {
      chatCopilotBtn: { style: {}, dataset: {}, textContent: '', innerHTML: '', classList: { toggle() {} } },
      chatCopilotExtraBtns: { style: {}, innerHTML: '', childElementCount: 0 },
      copilotReviewCard: { style: {}, innerHTML: '', childElementCount: 0 },
    }
    globalThis.document = { getElementById: id => els[id] || null }
    globalThis.window = {}
    let returnHttpPanel = false
    globalThis.fetch = async url => {
      if (url === '/api/copilot/config') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            config: { enabled: true, anyEnabled: true },
            plugins: [
              {
                id: 'agent-communicate',
                enabled: true,
                name: '多机协作黑板',
                shortLabel: '📋 协作黑板',
                pluginUrl: 'http://127.0.0.1:8789',
                scope: { allowReverseDispatch: true, allowedWorkspaces: [] },
              },
            ],
          }),
        }
      }
      if (url.startsWith('/api/copilot/health')) {
        return { ok: true, json: async () => ({ ok: true, connected: true, detail: { name: '多机协作黑板' } }) }
      }
      if (url.startsWith('/api/copilot/panel')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            enabled: true,
            panels: returnHttpPanel
              ? [{ pluginId: 'agent-communicate', title: '协作控制面板', body: '等待放行', options: [], updatedAt: Date.now() }]
              : [],
          }),
        }
      }
      throw new Error(`Unexpected fetch ${url}`)
    }

    try {
      const session = {
        id: 's1',
        hostId: 'mac-1',
        project: 'demo',
        status: 'idle',
        pluginToolEvents: [
          {
            server: 'board',
            tool: 'submit_handoff',
            at: Date.now() - 500,
            result: { topic: { id: 't1', title: '双机协作', status: 'ACTIVE', current_round: 2, max_rounds: 6 } },
          },
        ],
      }
      const ui = createGoalCopilotUi({
        getToken: () => 'tok',
        getActiveSession: () => session,
        getPluginStudioSync: () => ({
          renderPaChatSummaryCardHtml: () => '<div data-pa-plugin-card="agent-communicate">MCP Status Card</div>',
          computePaTelemetrySig: () => 'sig-1',
          matchesPluginToolSubscription: () => true,
        }),
        getHubState: () => ({
          hosts: [
            {
              hostId: 'mac-1',
              hostName: 'Mac 1',
              online: true,
              bridgeState: {
                pocketagentsPlugins: [
                  {
                    id: 'agent-communicate',
                    name: '多机协作黑板',
                    shortLabel: '📋 协作黑板',
                    enabled: true,
                    toolSubscriptions: ['board*'],
                    studioPanel: { title: '多机协作启动台', externalPluginId: 'agent-communicate', showBalanceBanner: false, modes: [] },
                  },
                ],
              },
            },
          ],
        }),
      })
      await ui.refreshConfig({ probeHealth: true })
      await ui.syncSessionPanel(session)
      ui.renderForActiveSession(session)

      // Exactly ONE deduplicated trigger inside Toolbox (active MCP event -> green active dot + `(1)`), neutral `🧩 插件` when 0 active!
      assert.equal(els.chatCopilotBtn.style.display, 'inline-flex')
      assert.equal(els.chatCopilotBtn.dataset.pluginId, '__toolbox__')
      assert.match(els.chatCopilotBtn.innerHTML, /#10b981[\s\S]*🧩 插件[\s\S]*\(1\)/)
      assert.equal(els.chatCopilotExtraBtns.style.display, 'none')
      assert.equal(els.chatCopilotExtraBtns.innerHTML, '')
      assert.equal(ui.getSessionToolboxItems(session).length, 1)
      assert.equal(ui.getSessionToolboxItems(session)[0].id, 'pa:mac-1:agent-communicate')
      assert.equal(ui.getPluginSummaryText(), '已启用 · 多机协作黑板')
      assert.equal(ui.getPluginHealth('agent-communicate')?.connected, true)

      // When BOTH MCP telemetry card AND HTTP control panel are active on the same plugin ID ->
      // Toolbox still deduplicates to 1 trigger, while the card bar shows distinct `· 状态` & `· 面板` tabs!
      returnHttpPanel = true
      await ui.syncSessionPanel(session)
      ui.renderForActiveSession(session)
      assert.equal(ui.getSessionToolboxItems(session).length, 1)
      assert.equal(ui.getSessionToolboxItems(session)[0].active, true)
      assert.match(els.copilotReviewCard.innerHTML, /pa-multi-card-shell/)
      assert.match(els.copilotReviewCard.innerHTML, /📋 协作黑板 · 状态/)
      assert.match(els.copilotReviewCard.innerHTML, /📋 协作黑板 · 面板/)
    } finally {
      globalThis.fetch = origFetch
      globalThis.document = origDoc
      globalThis.window = origWin
    }
  })

  await t.test('supports deactivating a plugin per conversation, direct board-status refresh without interrupting AI, honest disconnected banner, and smart current-session defaults', async () => {
    const { createGoalCopilotUi } = await import('../../hub/web/src/copilot/goal-copilot-ui.js')
    const { createPocketAgentsPluginStudio } = await import('../../hub/web/src/plugins/pocketagents-plugin-studio.js')
    const origFetch = globalThis.fetch
    const origDoc = globalThis.document
    const origWin = globalThis.window
    const origLS = globalThis.localStorage
    try {
      const store = new Map()
      globalThis.localStorage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)) },
        removeItem: k => { store.delete(k) },
      }
      const makeEl = () => ({
        style: { display: 'none' },
        dataset: {},
        innerHTML: '',
        textContent: '',
        title: '',
        childElementCount: 0,
        classList: {
          set: new Set(),
          add(c) { this.set.add(c) },
          remove(c) { this.set.delete(c) },
          contains(c) { return this.set.has(c) },
          toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c) },
        },
        querySelectorAll: () => [],
      })
      const els = {
        chatCopilotBtn: makeEl(),
        chatCopilotExtraBtns: makeEl(),
        copilotReviewCard: makeEl(),
        pluginStudioSheet: makeEl(),
        pluginStudioBody: makeEl(),
        pluginStudioTitle: makeEl(),
        pluginToolboxSheet: makeEl(),
        pluginToolboxBody: makeEl(),
        pluginToolboxTitle: makeEl(),
        pluginToolboxListMount: makeEl(),
        pluginToolboxStatusBadge: makeEl(),
      }
      globalThis.document = { getElementById: id => els[id] || null }
      globalThis.window = {}

      let extConnected = true
      let streamCalls = 0
      const promptsSent = []
      const toasts = []
      globalThis.fetch = async url => {
        const u = String(url)
        if (u.startsWith('/api/copilot/config')) {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              config: {
                anyEnabled: extConnected,
                plugins: [
                  {
                    id: 'relay',
                    enabled: extConnected,
                    name: '多机接力',
                    pluginUrl: 'http://127.0.0.1:8790',
                    scope: { allowReverseDispatch: true, allowedWorkspaces: [] },
                  },
                ],
              },
            }),
          }
        }
        if (u.startsWith('/api/copilot/health')) {
          return { ok: true, json: async () => ({ ok: true, connected: extConnected, detail: { name: '多机接力' } }) }
        }
        if (u.startsWith('/api/copilot/panel/stream')) {
          streamCalls += 1
          return {
            ok: true,
            headers: { get: () => 'application/json' },
            json: async () => ({ ok: true, panel: { title: '🔁 多机接力', badge: '第 1/10 轮', body: '实时黑板状态' } }),
          }
        }
        return { ok: true, json: async () => ({ ok: true, panels: [] }) }
      }

      const relayPlugin = {
        id: 'relay',
        name: '多机接力',
        shortLabel: '🔁 多机接力',
        icon: '🔁',
        enabled: true,
        toolSubscriptions: ['board*', 'relay*'],
        studioPanel: {
          title: '多机接力台',
          externalPluginId: 'relay',
          showBalanceBanner: false,
          modes: [
            {
              id: 'multi-relay',
              label: '发起多机接力',
              actionId: 'studio_launch',
              executeLabel: '🚀 开始多机接力',
              executePromptTemplate: 'fallback {builder} {verifier} {prompt}',
              fields: [
                { key: 'builder', label: '开发机', type: 'session_select', default: '' },
                { key: 'verifier', label: '验收机', type: 'session_select', default: '' },
              ],
            },
          ],
          quickActions: [
            { id: 'board-status', label: '🔁 查看接力进度', prompt: 'ask ai board' },
          ],
        },
      }
      const petSession = {
        id: 'sess-pet',
        hostId: 'mac-air',
        title: 'pet-med',
        project: 'pet-med',
        cwd: '/Users/cc/pet-med',
        pinned: false,
        updatedAt: 1000,
        pluginToolEvents: [{ server: 'relay_board', tool: 'read_board', at: 1000, summary: '0_topics' }],
      }
      const otherPinnedAir = {
        id: 'sess-pa',
        hostId: 'mac-air',
        title: 'pocketagents优化',
        project: 'deepseekharness-remote',
        cwd: '/Users/cc/deepseekharness-remote',
        pinned: true,
        updatedAt: 9999,
      }
      const miniPet = {
        id: 'sess-mini-pet',
        hostId: 'mac-mini',
        title: 'pet-med-verify',
        project: 'pet-med',
        cwd: '/Users/mini/pet-med',
        pinned: false,
        updatedAt: 500,
      }
      const miniOtherPinned = {
        id: 'sess-mini-other',
        hostId: 'mac-mini',
        title: 'AI Agent Com',
        project: 'agent-communicate',
        cwd: '/Users/mini/agent-communicate',
        pinned: true,
        updatedAt: 9998,
      }
      const hubState = {
        hosts: [
          { hostId: 'mac-air', hostName: 'MacBook Air', online: true, bridgeState: { tasks: [otherPinnedAir, petSession], pocketagentsPlugins: [relayPlugin] } },
          { hostId: 'mac-mini', hostName: 'Mac mini', online: true, bridgeState: { tasks: [miniOtherPinned, miniPet], pocketagentsPlugins: [relayPlugin] } },
        ],
      }

      let studio = null
      const ui = createGoalCopilotUi({
        getToken: () => 'tok',
        getActiveSession: () => petSession,
        getHubState: () => hubState,
        getPluginStudioSync: () => studio,
        showToast: m => toasts.push(m),
        sendPromptToSession: async (_s, text) => { promptsSent.push(text); return true },
      })
      studio = createPocketAgentsPluginStudio({
        getHubState: () => hubState,
        getActiveSessionId: () => petSession.id,
        findSessionGlobal: id => {
          for (const h of hubState.hosts) {
            const t = h.bridgeState.tasks.find(x => x.id === id)
            if (t) return { session: { ...t, hostId: h.hostId } }
          }
          return null
        },
        getExternalPluginInfo: pId => {
          const entry = (ui.getPluginConfig()?.plugins || []).find(p => p.id === pId) || null
          if (!entry) return null
          return { ...entry, connected: ui.getPluginHealth(pId)?.connected }
        },
        refreshExternalPluginPanel: (pId, sess) => ui.refreshPanel(pId, sess),
        executeExternalPluginAction: async () => ({ ok: true, toast: 'ok' }),
        getSessionToolboxItems: s => ui.getSessionToolboxItems(s),
        deactivateSessionPlugin: (s, id) => ui.deactivateSessionPlugin(s, id),
        unmuteSessionPlugin: (s, pid) => ui.unmuteSessionPlugin(s, pid),
        showToast: m => toasts.push(m),
        sendPromptToSession: async (_s, text) => { promptsSent.push(text); return true },
        documentRef: globalThis.document,
      })

      await ui.refreshConfig({ probeHealth: true })
      ui.renderForActiveSession(petSession)
      assert.equal(ui.getSessionToolboxItems(petSession)[0].active, true)

      // 1. Deactivating plugin in toolbox moves it out of active & hides chat card
      studio.openPluginToolboxSheet(petSession.id)
      assert.match(els.pluginToolboxListMount.innerHTML, /data-pa-toolbox-deactivate="pa:mac-air:relay"/)
      studio.deactivatePluginFromToolbox('pa:mac-air:relay')
      assert.equal(ui.getSessionToolboxItems(petSession)[0].active, false)
      assert.equal(els.copilotReviewCard.style.display, 'none')
      assert.doesNotMatch(els.chatCopilotBtn.innerHTML, /\(1\)/)

      // 2. Clicking `board-status` quick action queries external blackboard directly without sending AI prompt
      globalThis.window.runPluginChatQuickAction('mac-air', 'relay', 0)
      await new Promise(r => setTimeout(r, 15))
      assert.equal(streamCalls, 1)
      assert.equal(promptsSent.length, 0)

      // 3. Smart default session selection: Builder = current pet-med session, Verifier = Mac mini pet-med (NOT unrelated pinned chats)
      studio.openPluginStudioSheet('mac-air', 'relay', petSession.id)
      assert.match(els.pluginStudioBody.innerHTML, /data-pa-ext-banner="connected"/)
      assert.match(els.pluginStudioBody.innerHTML, /<option value="mac-air::sess-pet" selected>/)
      assert.match(els.pluginStudioBody.innerHTML, /<option value="mac-mini::sess-mini-pet" selected>/)

      // 4. Disconnected external relay shows amber warning banner & honest fallback button label
      extConnected = false
      await ui.refreshConfig({ probeHealth: true, force: true })
      studio.renderPluginStudioSheetBody()
      assert.match(els.pluginStudioBody.innerHTML, /data-pa-ext-banner="disconnected"/)
      assert.match(els.pluginStudioBody.innerHTML, /未连跨机服务/)
    } finally {
      globalThis.fetch = origFetch
      globalThis.document = origDoc
      globalThis.window = origWin
      globalThis.localStorage = origLS
    }
  })

  await t.test('Quiet-on-open UX: standalone Studio plugins do not auto-pop chat card on conversation open, and HTTP card dismissal persists across reload', async () => {
    const { createGoalCopilotUi } = await import('../../hub/web/src/copilot/goal-copilot-ui.js')
    const origFetch = globalThis.fetch
    const origDoc = globalThis.document
    const origWin = globalThis.window
    const origLS = globalThis.localStorage
    try {
      const store = new Map()
      globalThis.localStorage = {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)) },
        removeItem: k => { store.delete(k) },
      }
      const makeEl = () => ({
        style: { display: 'none' },
        dataset: {},
        innerHTML: '',
        textContent: '',
        title: '',
        childElementCount: 0,
        classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c) } },
      })
      const els = {
        chatCopilotBtn: makeEl(),
        chatCopilotExtraBtns: makeEl(),
        copilotReviewCard: makeEl(),
      }
      globalThis.document = { getElementById: id => els[id] || null }
      globalThis.window = {}

      const session = {
        id: 'sess-libtv-quiet',
        hostId: 'mac-1',
        project: 'demo',
        status: 'idle',
        pluginToolEvents: [
          { server: 'libtv_libtv_cli', tool: 'libtv_create_image', at: Date.now() - 60000, result: { ok: true } },
        ],
      }
      const libtvPlugin = {
        id: 'libtv',
        name: 'LibTV Studio',
        shortLabel: '📺 LibTV',
        icon: '📺',
        enabled: true,
        toolSubscriptions: ['libtv*'],
        studioPanel: { title: 'LibTV 创作工作台', showBalanceBanner: false, supportsCanvas: true, modes: [] },
      }
      const httpPanel = { pluginId: 'review-bot', title: 'Review Card', badge: 'Ready', body: 'Check diff', updatedAt: 1700000000000 }
      globalThis.fetch = async url => {
        if (url === '/api/copilot/config') {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              config: { enabled: true, anyEnabled: true },
              plugins: [{ id: 'review-bot', enabled: true, name: 'Review Bot', pluginUrl: 'http://127.0.0.1:8789', scope: {} }],
            }),
          }
        }
        if (url.startsWith('/api/copilot/health')) {
          return { ok: true, json: async () => ({ ok: true, connected: true, detail: { name: 'Review Bot' } }) }
        }
        if (url.startsWith('/api/copilot/panel/stream')) {
          return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, panel: httpPanel }) }
        }
        if (url.startsWith('/api/copilot/panel')) {
          return { ok: true, json: async () => ({ ok: true, enabled: true, panels: [httpPanel] }) }
        }
        throw new Error(`Unexpected fetch ${url}`)
      }

      const makeUi = () => createGoalCopilotUi({
        getToken: () => 'tok',
        getActiveSession: () => session,
        getPluginStudioSync: () => ({
          renderPaChatSummaryCardHtml: () => '<div data-pa-plugin-card="libtv">LibTV Card</div>',
          computePaTelemetrySig: () => 'libtv-sig',
          matchesPluginToolSubscription: () => true,
        }),
        getHubState: () => ({
          hosts: [{ hostId: 'mac-1', hostName: 'Mac 1', online: true, bridgeState: { pocketagentsPlugins: [libtvPlugin], tasks: [session] } }],
        }),
      })

      const ui1 = makeUi()
      await ui1.refreshConfig({ probeHealth: false })
      ui1.renderForActiveSession(session)

      // 1. Opening a conversation with historical LibTV events keeps #copilotReviewCard hidden while keeping active badge on toolbar button
      assert.equal(els.copilotReviewCard.style.display, 'none')
      assert.doesNotMatch(els.copilotReviewCard.innerHTML, /LibTV Card/)
      assert.match(els.chatCopilotBtn.innerHTML, /#10b981[\s\S]*🧩 插件[\s\S]*\(1\)/)

      // 2. Dismissing an HTTP external plugin card persists across a fresh UI reload
      await ui1.syncSessionPanel(session)
      assert.match(els.copilotReviewCard.innerHTML, /Review Card/)
      globalThis.window.copilotDismissCard('review-bot')
      assert.equal(els.copilotReviewCard.style.display, 'none')

      const ui2 = makeUi()
      await ui2.refreshConfig({ probeHealth: false })
      await ui2.syncSessionPanel(session)
      assert.equal(els.copilotReviewCard.style.display, 'none', 'dismissed HTTP card must stay dismissed after page reload')

      // 3. Explicit manual trigger clears the persisted dismissal and re-opens the card
      await ui2.refreshPanel('review-bot', session)
      assert.match(els.copilotReviewCard.innerHTML, /Review Card/)
    } finally {
      globalThis.fetch = origFetch
      globalThis.document = origDoc
      globalThis.window = origWin
      globalThis.localStorage = origLS
    }
  })
})
