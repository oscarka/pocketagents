import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  capSessionsPreservingImportant,
  DEFAULT_SESSION_SYNC_POLICY,
  filterTasksBySessionSyncPolicy,
  normalizeSessionSyncPolicy,
} from '../../hub/shared/session-policy.js'
import { HubCore } from '../../hub/hub-core.js'
import { HubAgent } from '../lib/hub-agent.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'
import { createSettingsPanel } from '../../hub/web/src/settings/settings-panel.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

test('SessionSyncPolicy: pinned/active sessions do not steal normal slots when importantExempt is true', () => {
  const now = 1_800_000_000_000
  const items = []
  // 14 old pinned Antigravity sessions
  for (let i = 0; i < 14; i += 1) {
    items.push({ id: `pin-${i}`, pinned: true, status: 'idle', lastActivity: now - (60 + i) * 86_400_000 })
  }
  // 30 recent unpinned sessions (including one from 2 days ago that previously vanished when unpinned)
  for (let i = 0; i < 30; i += 1) {
    items.push({ id: `norm-${i}`, pinned: false, status: 'idle', lastActivity: now - (i + 1) * 3_600_000 })
  }

  // Legacy mode (importantExempt: false, cap 20) squeezed normal down to 6!
  const legacy = capSessionsPreservingImportant(items, 20, { importantExempt: false, now })
  assert.equal(legacy.length, 20)
  assert.equal(legacy.filter(x => !x.pinned).length, 6)

  // New default (importantExempt: true, cap 25) preserves ALL 14 pinned + 25 normal = 39!
  const next = capSessionsPreservingImportant(items, 25, { importantExempt: true, now })
  assert.equal(next.filter(x => x.pinned).length, 14)
  assert.equal(next.filter(x => !x.pinned).length, 25)
  assert.equal(next.length, 39)
  assert.ok(next.some(x => x.id === 'norm-6'), '7th unpinned session must no longer be evicted')

  // Limit 0 with importantExempt: true keeps ONLY important sessions
  const zeroCap = capSessionsPreservingImportant(items, 0, { importantExempt: true, now })
  assert.equal(zeroCap.length, 14)
  assert.ok(zeroCap.every(x => x.pinned))

  // Limit 0 with importantExempt: false keeps backward compat ([])
  assert.deepEqual(capSessionsPreservingImportant(items, 0, { importantExempt: false, now }), [])
})

test('SessionSyncPolicy: hideInactiveDays hides old unpinned chats while keeping old pinned/running ones', () => {
  const now = 1_800_000_000_000
  const DAY = 86_400_000
  const tasks = [
    { id: 'agy-pin-old', harness: 'antigravity-ide', pinned: true, status: 'idle', lastActivity: now - 90 * DAY },
    { id: 'agy-run-old', harness: 'antigravity-ide', pinned: false, status: 'running', lastActivity: now - 50 * DAY },
    { id: 'agy-fresh', harness: 'antigravity-ide', pinned: false, status: 'idle', lastActivity: now - 2 * DAY },
    { id: 'dsh-old-49d', harness: 'dsh', pinned: false, status: 'idle', lastActivity: now - 49 * DAY },
    { id: 'dsh-fresh-5d', harness: 'dsh', pinned: false, status: 'idle', lastActivity: now - 5 * DAY },
    { id: 'codex-old-200d', harness: 'codex', pinned: false, status: 'idle', lastActivity: now - 200 * DAY },
  ]
  const filtered = filterTasksBySessionSyncPolicy(
    tasks,
    {
      pinnedExemptFromLimit: true,
      hideInactiveDays: 30,
      harnessLimits: { 'antigravity-ide': 25, dsh: 25, codex: 10 },
    },
    { now },
  )
  const ids = filtered.map(t => t.id)
  assert.ok(ids.includes('agy-pin-old'), 'old pinned session must survive hideInactiveDays')
  assert.ok(ids.includes('agy-run-old'), 'running session must survive hideInactiveDays')
  assert.ok(ids.includes('agy-fresh'))
  assert.ok(ids.includes('dsh-fresh-5d'))
  assert.ok(!ids.includes('dsh-old-49d'), '49-day inactive unpinned DSH must be hidden at 30d')
  assert.ok(!ids.includes('codex-old-200d'), '200-day inactive unpinned Codex must be hidden at 30d')
})

test('SessionSyncPolicy: HubCore persists policy, notifies online hosts immediately, and filters older hosts on wire', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-sync-pol-'))
  try {
    const stateFile = join(tmp, 'hub-state.json')
    let now = 1_800_000_000_000
    const DAY = 86_400_000
    const hub = new HubCore({ stateFile, now: () => now, persistDebounceMs: 0 })
    await hub.init()

    const hb = hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'Air',
      bridgeState: {
        tasks: [
          { id: 'dsh-old', harness: 'dsh', pinned: false, status: 'idle', lastActivity: now - 45 * DAY },
          { id: 'dsh-new', harness: 'dsh', pinned: false, status: 'idle', lastActivity: now - 1 * DAY },
          { id: 'agy-pin', harness: 'antigravity-ide', pinned: true, status: 'idle', lastActivity: now - 90 * DAY },
        ],
        approvals: [],
        workspaces: [],
      },
    })
    assert.equal(hb.ok, true)
    assert.deepEqual(hb.sessionSyncPolicy.harnessLimits['antigravity-ide'], 25)

    // Before user edits policy, all 3 tasks are visible (untouched default compat)
    assert.equal(hub.getFullState().hosts[0].bridgeState.tasks.length, 3)

    // User sets hideInactiveDays = 30 and Antigravity limit = 35
    let emittedCmdHost = ''
    hub.onHostCommand(hid => { emittedCmdHost = hid })
    const res = hub.setSessionSyncPolicy({
      hideInactiveDays: 30,
      harnessLimits: { 'antigravity-ide': 35 },
    })
    assert.equal(res.ok, true)
    assert.equal(res.sessionSyncPolicy.hideInactiveDays, 30)
    assert.equal(res.sessionSyncPolicy.harnessLimits['antigravity-ide'], 35)
    assert.equal(res.sessionSyncPolicy.harnessLimits.dsh, 25)
    assert.deepEqual(res.notifiedHosts, ['mac-air'])
    assert.equal(emittedCmdHost, 'mac-air')

    // Wire state immediately hides 45d old DSH even before host responds
    const wireTasks = hub.getFullState().hosts[0].bridgeState.tasks.map(t => t.id)
    assert.deepEqual(wireTasks, ['dsh-new', 'agy-pin'])

    // Second rapid update deduplicates queued command on host
    hub.setSessionSyncPolicy({ harnessLimits: { 'antigravity-ide': 40 } })
    const hostCmds = hub.hosts.get('mac-air').commands.filter(c => c.type === 'set_session_sync_policy')
    assert.equal(hostCmds.length, 1)
    assert.equal(hostCmds[0].sessionSyncPolicy.harnessLimits['antigravity-ide'], 40)

    await hub.flushPersist()

    // Reload from disk verifies persistence
    const hub2 = new HubCore({ stateFile, now: () => now, persistDebounceMs: 0 })
    await hub2.init()
    const reloaded = hub2.getSessionSyncPolicy()
    assert.equal(reloaded.hideInactiveDays, 30)
    assert.equal(reloaded.harnessLimits['antigravity-ide'], 40)

    // Reset restores defaults
    const resetRes = hub2.setSessionSyncPolicy({}, { reset: true })
    assert.equal(resetRes.sessionSyncPolicy.hideInactiveDays, DEFAULT_SESSION_SYNC_POLICY.hideInactiveDays)
    assert.equal(resetRes.sessionSyncPolicy.harnessLimits['antigravity-ide'], DEFAULT_SESSION_SYNC_POLICY.harnessLimits['antigravity-ide'])
    await hub2.flushPersist()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('SessionSyncPolicy: loadAntigravityIdeSessions preserves all pinned plus full normal budget', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-agy-pol-'))
  try {
    const brainDir = join(tmp, 'brain')
    const annDir = join(tmp, 'annotations')
    await mkdir(brainDir, { recursive: true })
    await mkdir(annDir, { recursive: true })

    const now = Date.now()
    const makeConv = async (idx, pinned) => {
      const convId = `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`
      const logsDir = join(brainDir, convId, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const tsIso = new Date(now - (pinned ? 500 + idx : idx) * 60_000).toISOString()
      const line = JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: `测试对话 ${idx}`,
        created_at: tsIso,
      })
      const reply = JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        content: `回复 ${idx}`,
        created_at: tsIso,
      })
      await writeFile(join(logsDir, 'transcript.jsonl'), `${line}\n${reply}\n`, 'utf8')
      await writeFile(join(annDir, `${convId}.pbtxt`), `title:"对话${idx}"  pinned:${pinned ? 'true' : 'false'}`, 'utf8')
    }

    // Create 8 pinned + 8 normal conversations, ask for maxSessions = 6 with importantExempt = true
    for (let i = 1; i <= 8; i += 1) await makeConv(i, true)
    for (let i = 101; i <= 108; i += 1) await makeConv(i, false)

    const loaded = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      maxSessions: 6,
      importantExempt: true,
      maxInactiveDays: 0,
      now,
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: null,
      fastScanImpl: null,
    })

    const pinnedLoaded = loaded.filter(s => s.pinned)
    const normalLoaded = loaded.filter(s => !s.pinned)
    assert.equal(pinnedLoaded.length, 8, 'all 8 pinned sessions must be preserved')
    assert.equal(normalLoaded.length, 6, 'full 6 normal sessions must be preserved alongside 8 pinned')
    assert.equal(loaded.length, 14)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('SessionSyncPolicy: Settings panel renders home entry and session_sync subpage', () => {
  const htmlState = { innerHTML: '', scrollTop: 0, querySelector: () => null }
  const panel = createSettingsPanel({
    getState: () => ({
      hubState: {
        hosts: [
          {
            hostId: 'air',
            hostName: 'cc的MacBook Air',
            online: true,
            bridgeState: {
              tasks: [
                { id: 'agy-ide:1', harness: 'antigravity-ide', pinned: true },
                { id: 'dsh-1', harness: 'dsh', pinned: false },
              ],
            },
          },
        ],
        sessionSyncPolicy: normalizeSessionSyncPolicy({
          pinnedExemptFromLimit: true,
          hideInactiveDays: 30,
          harnessLimits: { 'antigravity-ide': 30 },
        }),
      },
      sessionSyncStatusText: '✅ 已同步 1 台电脑',
      themePref: 'light',
      langPref: 'zh',
      cachedPushStatusText: '已开启',
      upgradingHostMap: {},
      tokenTail: '1234',
    }),
    getViewport: () => htmlState,
    isHostLiveOnline: () => true,
    formatHostTelemetry: () => '',
    compareSemver: () => 0,
    formatTime: () => '',
    formatBytes: () => '0 B',
    renderHarnessBadgeHtml: id => `<span class="badge-${id}"></span>`,
    renderCapabilityMatrixRowsHtml: () => '',
    renderAddHostPanelHtml: () => '',
    esc: s => String(s ?? ''),
    escJsStr: s => String(s ?? ''),
    escUriJsStr: s => String(s ?? ''),
  })

  panel.render(htmlState)
  assert.ok(htmlState.innerHTML.includes('对话同步与显示'))
  assert.ok(htmlState.innerHTML.includes('置顶不占位 · 近30天'))

  panel.openSubpage('session_sync')
  assert.ok(htmlState.innerHTML.includes('data-settings-subpage="session_sync"'))
  assert.ok(htmlState.innerHTML.includes('置顶与活跃对话不占名额'))
  assert.ok(htmlState.innerHTML.includes('隐藏超期未动对话'))
  assert.ok(htmlState.innerHTML.includes('stepSessionSyncHarnessLimit'))
  assert.ok(htmlState.innerHTML.includes('resetSessionSyncPolicy'))
  assert.ok(htmlState.innerHTML.includes('✅ 已同步 1 台电脑'))

  // Verify 100% EN i18n coverage (zero CJK leak across all visible strings & aria-labels)
  const enChecks = [
    '对话同步与显示',
    '置顶不占位 · 不限天数',
    '置顶不占位 · 近30天',
    '总上限 · 近14天',
    '恢复默认',
    '置顶与活跃对话不占名额',
    '默认推荐',
    '置顶、运行中、待审批对话永远保留，不再扣减下方普通对话名额（取消置顶也不会被挤丢）',
    '隐藏超期未动对话（仅未置顶）',
    '隐藏超期未动对话天数',
    '超过所选天数没动的旧对话自动收起，不占列表（置顶和运行中对话永远不受限制）',
    '不限',
    '近 30 天',
    '近 14 天',
    '近 7 天',
    '各工具保留的最近对话数',
    '⚡ 1 秒热生效',
    '⏳ 正在保存并同步…',
    '⏳ 正在恢复默认并同步…',
    '✅ 已同步 3 台电脑',
    '✅ 已保存',
    '⚠️ 保存失败，请重试',
    '⚠️ 网络波动，保存失败',
    '保存对话同步配置失败',
    '保存对话同步配置失败，请稍后重试',
    '每台电脑、每个工具额外保底保留的「普通未置顶」条数（步进 5，可调 0～60；设 0 则只显示置顶/活跃）',
    '每台电脑、每个工具总共保留的条数（步进 5，可调 0～60；设 0 则只显示置顶/活跃）',
    '当前无活跃会话 · 按单台限额',
    '14 置顶',
    ' · 共 40 条（额外保底 25 条普通）',
    '14 置顶 · 共 20 条（总上限 20）',
    '3 台电脑共 28 条 · 按单台限额',
    '减少 Antigravity 保留条数',
    '增加 豆包 保留条数',
    '📡 全局即时生效 & 省电保护：',
    '每次修改自动保存到云端并同步给全部在线电脑（MacBook Air / Mac mini），无需重启并自动刷新列表；超过 1 小时未动的老对话云端会自动压成极小摘要，电脑本地解析缓存也会随条数自动扩容，不会拖慢手机或额外耗电。',
  ]
  for (const zh of enChecks) {
    const en = translateZhStringToEn(zh)
    assert.ok(!/[\u4e00-\u9fff]/.test(en), `EN translation leaked CJK for "${zh}" -> "${en}"`)
  }
})

test('SessionSyncPolicy: HubAgent applies set_session_sync_policy command, persists locally, and updates adapter caps', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-agent-sync-pol-'))
  try {
    const fakeAdapter = { id: 'codex', maxSessions: 10, listSessions: async () => [] }
    const fakeRouter = {
      adapters: new Map([['codex', fakeAdapter]]),
      listExternalSessions: async () => [],
    }
    const agent = new HubAgent({
      bridge: {
        agents: new Map(),
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }),
      },
      config: {
        hubUrl: 'http://127.0.0.1:8080',
        hostId: 'test-air',
        hostName: 'Test Air',
        dshHome: tmp,
        enableAntigravityIde: false,
      },
      harnessRouter: fakeRouter,
      execImpl: async () => ({ stdout: '' }),
    })

    const out = await agent.handleHubCommand({
      id: 'cmd-pol-1',
      type: 'set_session_sync_policy',
      sessionSyncPolicy: {
        pinnedExemptFromLimit: true,
        hideInactiveDays: 14,
        harnessLimits: { 'antigravity-ide': 35, codex: 20, dsh: 30 },
        updatedAt: 1_800_000_001_000,
      },
    })
    assert.equal(out.ok, true)
    assert.equal(agent.sessionSyncPolicy.hideInactiveDays, 14)
    assert.equal(agent.sessionSyncPolicy.harnessLimits['antigravity-ide'], 35)
    assert.equal(fakeAdapter.maxSessions, 20)

    const saved = JSON.parse(await readFile(join(tmp, 'session-sync-policy.json'), 'utf8'))
    assert.equal(saved.hideInactiveDays, 14)
    assert.equal(saved.harnessLimits.codex, 20)
    assert.equal(saved.harnessLimits['antigravity-ide'], 35)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

