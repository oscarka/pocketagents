import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { HubAgent } from '../lib/hub-agent.js'
import { loadTruncatedStepContents } from '../lib/antigravity/transcript-parser.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'
import { createSessionListRenderer } from '../../hub/web/src/features/session-list-renderer.js'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function makeUniqueText(len, tag) {
  let out = `[${tag}] `
  let i = 0
  while (out.length < len) {
    out += `chunk${i++}_${tag}_`
  }
  return out.slice(0, len)
}

function makeTask(id, { now, ageMs = 60_000, replyLen = 2800, status = 'idle', pinned = false, rev = 'r1', approval = null } = {}) {
  const ts = now - ageMs
  return {
    id,
    harness: 'antigravity-ide',
    title: `Session ${id}`,
    status,
    pinned,
    updatedAt: ts,
    lastActivity: ts,
    sessionRev: rev,
    lastOutput: makeUniqueText(300, `${id}-lo`),
    pendingApproval: approval,
    messageCount: 6,
    totalTranscriptCount: 6,
    transcript: [
      { role: 'user', text: `User q1 for ${id}`, time: ts - 5000 },
      { role: 'assistant', text: makeUniqueText(800, `${id}-a1`), time: ts - 4000 },
      { role: 'user', text: `User q2 for ${id}`, time: ts - 3000 },
      { role: 'assistant', text: makeUniqueText(replyLen, `${id}-a2`), time: ts - 1000 },
    ],
    changedFiles: [{ name: 'app.js', path: `/repo/${id}/app.js`, status: 'M' }],
    artifacts: [{ name: 'plan.md', path: `/brain/${id}/plan.md`, kind: 'artifact', title: 'Plan' }],
  }
}

test('Phase 2 Delta Heartbeat: Host negotiates deltaHeartbeat, skips compaction on idle ticks, sends 1-task delta on change, and self-heals on Hub restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-delta-'))
  let activeHub = null
  try {
    const stateFile = join(dir, 'hub-state.json')
    const dshHome = join(dir, 'dsh-home')
    await mkdir(dshHome, { recursive: true })
    let clock = 1_800_500_000_000
    const token = 'test-im-p2-delta-secret-123456'

    activeHub = new HubCore({ stateFile, now: () => clock, persistDebounceMs: 0 })
    let hubServer = createHubServer({ hub: activeHub, token, requireToken: true })

    // 30 tasks on the simulated host
    let liveTasks = Array.from({ length: 30 }, (_, i) =>
      makeTask(`agy-ide:t-${i}`, {
        now: clock,
        ageMs: i < 5 ? (i + 1) * 60_000 : (48 + i) * 3600_000,
        replyLen: i < 5 ? 3600 : 1200,
        rev: `rev-${i}-v1`,
      }),
    )
    let liveApprovals = []

    const postedBodies = []
    const recordingFetch = async (url, init = {}) => {
      if (String(url).includes('/api/heartbeat') && typeof init.body === 'string') {
        postedBodies.push(JSON.parse(init.body))
      }
      return hubServer.fetchAdapter(url, init)
    }

    const agent = new HubAgent({
      config: {
        hubUrl: 'http://hub.local',
        hubToken: token,
        hostId: 'mac-air-p2',
        hostName: 'MacBook Air P2',
        dshHome,
        enableAntigravityIde: false,
      },
      bridge: {
        getSnapshotState: () => ({
          agentVersion: '1.0.9',
          remoteActive: true,
          feishuConnected: false,
          workspaces: [{ name: 'repo', cwd: '/repo' }],
          tasks: liveTasks,
          approvals: liveApprovals,
          taskCount: liveTasks.length,
        }),
      },
      fetchImpl: recordingFetch,
      execImpl: async () => ({ stdout: '', stderr: '' }),
    })
    agent.refreshDshStats = async () => {}

    // 1. Initial tick sends full bridgeState and negotiates supportsDeltaHeartbeat=true
    await agent.tick()
    assert.equal(postedBodies.length, 1)
    assert.ok(postedBodies[0].bridgeState, 'initial heartbeat must send full bridgeState')
    assert.equal(postedBodies[0].deltaHeartbeat, undefined)
    assert.equal(agent.hubSupportsDeltaHeartbeat, true)
    const fullBytes = Buffer.byteLength(JSON.stringify(postedBodies[0]), 'utf8')
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 30)

    // 2. Unchanged 2nd tick takes zero-compaction fast liteHeartbeat path
    let compactCalls = 0
    const origBuild = agent.buildCompactedRedactedBridgeStateCached.bind(agent)
    agent.buildCompactedRedactedBridgeStateCached = (...args) => {
      compactCalls += 1
      return origBuild(...args)
    }
    clock += 2000
    await agent.tick()
    assert.equal(postedBodies.length, 2)
    assert.equal(postedBodies[1].liteHeartbeat, true)
    assert.equal(compactCalls, 0, 'unchanged idle tick must skip compaction & 19-regex redaction completely')

    // 3. Mutate ONLY 1 of 30 tasks + add 1 approval -> sends deltaHeartbeat with 1 upserted task (>85% smaller!)
    clock += 2000
    const updatedReply = makeUniqueText(4200, 'STREAMED-NEW-REPLY')
    liveTasks = liveTasks.map(t =>
      t.id === 'agy-ide:t-0'
        ? {
          ...t,
          status: 'approval',
          sessionRev: 'rev-0-v2',
          updatedAt: clock,
          lastActivity: clock,
          transcript: [...t.transcript, { role: 'user', text: '继续' }, { role: 'assistant', text: updatedReply }],
          messageCount: 8,
          totalTranscriptCount: 8,
        }
        : t,
    )
    liveApprovals = [{ code: 'AP-DELTA-1', agentId: 'agy-ide:t-0', promptTitle: 'Allow bash', reason: 'run tests' }]
    await agent.tick()
    assert.equal(postedBodies.length, 3)
    const deltaBody = postedBodies[2]
    assert.equal(deltaBody.deltaHeartbeat, true, 'single-task mutation must send deltaHeartbeat')
    assert.equal(deltaBody.bridgeState, undefined, 'deltaHeartbeat must omit full bridgeState')
    assert.equal(deltaBody.bridgeStateDelta.upsertedTasks.length, 1)
    assert.equal(deltaBody.bridgeStateDelta.upsertedTasks[0].id, 'agy-ide:t-0')
    assert.equal(deltaBody.bridgeStateDelta.removedTaskIds.length, 0)
    assert.equal(deltaBody.bridgeStateDelta.taskOrder.length, 30)
    const deltaBytes = Buffer.byteLength(JSON.stringify(deltaBody), 'utf8')
    assert.ok(deltaBytes < fullBytes * 0.25, `1-task delta (${deltaBytes}B) must be < 25% of full heartbeat (${fullBytes}B)`)

    // Verify Cloud Hub reconstructed all 30 tasks losslessly + persisted updated reply to PersistentTranscriptStore + updated approvals
    const hubHost = activeHub.hosts.get('mac-air-p2')
    assert.equal(hubHost.bridgeState.tasks.length, 30)
    assert.equal(hubHost.bridgeState.tasks[0].transcript.at(-1).text, updatedReply)
    assert.equal(hubHost.bridgeState.approvals.length, 1)
    assert.equal(hubHost.bridgeState.approvals[0].code, 'AP-DELTA-1')
    await activeHub.flushPersist()
    const persisted = await activeHub.transcriptStore.getAsync('mac-air-p2', 'agy-ide:t-0')
    assert.ok(persisted)
    assert.equal(persisted.transcript.at(-1).text, updatedReply)

    // 4. Per-task memoization: unchanged tasks keep identical object references in outboundTaskCache
    const cachedT5Before = agent.outboundTaskCache.get('agy-ide:t-5')?.task
    clock += 2000
    liveTasks = liveTasks.filter(t => t.id !== 'agy-ide:t-29')
    await agent.tick()
    assert.equal(postedBodies.length, 4)
    assert.equal(postedBodies[3].deltaHeartbeat, true)
    assert.deepEqual(postedBodies[3].bridgeStateDelta.removedTaskIds, ['agy-ide:t-29'])
    assert.equal(postedBodies[3].bridgeStateDelta.upsertedTasks.length, 0)
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 29)
    assert.strictEqual(agent.outboundTaskCache.get('agy-ide:t-5')?.task, cachedT5Before, 'unchanged task must reuse cached redacted object')

    // 5. Self-healing on Cloud Hub restart (baseSig mismatch -> needFullSync=true -> host auto-heals with full heartbeat)
    await activeHub.flushPersist()
    activeHub = new HubCore({ stateFile: '', now: () => clock })
    hubServer = createHubServer({ hub: activeHub, token, requireToken: true })
    clock += 2000
    liveTasks = liveTasks.map(t => (t.id === 'agy-ide:t-1' ? { ...t, sessionRev: 'rev-1-v2', updatedAt: clock } : t))
    await agent.tick()
    assert.equal(postedBodies[4].deltaHeartbeat, true, 'host attempts delta before knowing Hub restarted')
    assert.equal(agent.lastAckedBridgeStateSig, '', 'needFullSync from restarted Hub must reset anchor')
    assert.equal(agent.pendingRetick, true)
    // Next tick sends full snapshot and heals Hub completely
    await agent.tick()
    assert.ok(postedBodies[5].bridgeState, 'retick after needFullSync must send full bridgeState')
    assert.equal(activeHub.hosts.get('mac-air-p2').bridgeState.tasks.length, 29)

    // 6. Backward compatibility: legacy Hub without supportsDeltaHeartbeat=true never receives deltaHeartbeat
    const legacyBodies = []
    const legacyAgent = new HubAgent({
      config: {
        hubUrl: 'http://legacy.local',
        hubToken: token,
        hostId: 'mac-legacy',
        hostName: 'Mac Legacy',
        dshHome,
        enableAntigravityIde: false,
      },
      bridge: {
        getSnapshotState: () => ({ tasks: liveTasks.slice(0, 6), approvals: [], workspaces: [], taskCount: 6 }),
      },
      fetchImpl: async (_url, init = {}) => {
        if (typeof init.body === 'string') legacyBodies.push(JSON.parse(init.body))
        return { ok: true, json: async () => ({ ok: true, commands: [] }) }
      },
      execImpl: async () => ({ stdout: '', stderr: '' }),
    })
    legacyAgent.refreshDshStats = async () => {}
    await legacyAgent.tick()
    liveTasks = liveTasks.map((t, i) => (i === 0 ? { ...t, sessionRev: 'rev-legacy-2' } : t))
    await legacyAgent.tick()
    assert.equal(legacyAgent.hubSupportsDeltaHeartbeat, false)
    assert.ok(legacyBodies[1].bridgeState, 'legacy Hub must receive standard full bridgeState instead of deltaHeartbeat')
    assert.equal(legacyBodies[1].deltaHeartbeat, undefined)
  } finally {
    if (activeHub) await activeHub.flushPersist().catch(() => {})
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('Phase 2 Host RAM Diet: loadTruncatedStepContents filters strictly to truncated step indices & cold >24h scans stay light until targeted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-ram-'))
  try {
    // 1. Selective step_index filtering in loadTruncatedStepContents
    const convLogsDir = join(dir, 'single-conv', '.system_generated', 'logs')
    await mkdir(convLogsDir, { recursive: true })
    const compactPath = join(convLogsDir, 'transcript.jsonl')
    const fullPath = join(convLogsDir, 'transcript_full.jsonl')
    const compactText = [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'hi' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'short ok' }),
      JSON.stringify({ step_index: 42, type: 'PLANNER_RESPONSE', content: 'cut...', truncated_fields: ['content'] }),
    ].join('\n') + '\n'
    const fullLines = []
    for (let s = 2; s <= 50; s += 2) {
      fullLines.push(JSON.stringify({ step_index: s, type: 'PLANNER_RESPONSE', content: makeUniqueText(500, `step-${s}`) }))
    }
    await writeFile(compactPath, compactText, 'utf8')
    await writeFile(fullPath, fullLines.join('\n') + '\n', 'utf8')

    const map = await loadTruncatedStepContents(compactPath, compactText)
    assert.ok(map)
    assert.equal(map.size, 1, 'must retain ONLY the 1 truncated step_index (42), ignoring 24 untruncated steps')
    assert.ok(map.get(42)?.content.startsWith('[step-42]'))
    assert.equal(map.has(2), false)
    assert.equal(map.has(40), false)

    // 2. Cold >24h non-top-10 directory scans skip transcript_full.jsonl & cap at 6 msgs,
    //    while targeted load_full_transcript bypasses the cold cache entry and returns full hydrated content!
    const brainDir = join(dir, 'brain')
    await mkdir(brainDir, { recursive: true })
    const now = 1_800_600_000_000
    const DAY = 86_400_000
    for (let i = 0; i < 14; i += 1) {
      const cid = `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`
      const ldir = join(brainDir, cid, '.system_generated', 'logs')
      await mkdir(ldir, { recursive: true })
      const steps = []
      const fullSteps = []
      for (let t = 0; t < 10; t += 1) {
        const ui = t * 2 + 1
        const ai = t * 2 + 2
        steps.push(JSON.stringify({ step_index: ui, type: 'USER_INPUT', content: `Turn ${t} user` }))
        steps.push(JSON.stringify({
          step_index: ai,
          type: 'PLANNER_RESPONSE',
          content: t === 9 ? 'stub-only...' : `Turn ${t} reply`,
          ...(t === 9 ? { truncated_fields: ['content'] } : {}),
        }))
        if (t === 9) {
          fullSteps.push(JSON.stringify({
            step_index: ai,
            type: 'PLANNER_RESPONSE',
            content: makeUniqueText(3200, `HYDRATED-FULL-${i}`),
          }))
        }
      }
      const cPath = join(ldir, 'transcript.jsonl')
      const fPath = join(ldir, 'transcript_full.jsonl')
      await writeFile(cPath, steps.join('\n') + '\n', 'utf8')
      await writeFile(fPath, fullSteps.join('\n') + '\n', 'utf8')
      // Make all 14 older than 48h, with i=0 newest and i=13 oldest
      const sec = Math.floor((now - (3 + i) * DAY) / 1000)
      await utimes(cPath, sec, sec)
    }

    const dirList = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      dshHome: dir,
      maxSessions: 20,
      maxMessages: 16,
      now,
      execImpl: async () => ({ stdout: '', stderr: '' }),
      fetchImpl: async () => ({ ok: false }),
    })
    assert.equal(dirList.length, 14)

    const newestCold = dirList.find(s => s.rawId.endsWith('000000000000'))
    const deepCold = dirList.find(s => s.rawId.endsWith('000000000013'))
    assert.ok(newestCold && deepCold)
    assert.equal(newestCold.transcript.at(-1).text.length, 3200, 'top-10 normal session still hydrates transcript_full.jsonl')
    assert.ok(deepCold.transcript.length <= 6, `cold #14 directory scan must cap transcript to <= 6 msgs (got ${deepCold.transcript.length})`)
    assert.equal(deepCold.wireTruncated, true, 'cold #14 directory scan must stamp wireTruncated=true')
    assert.equal(deepCold.transcript.at(-1).text, 'stub-only...', 'cold #14 directory scan skips 8MB transcript_full.jsonl')

    // Now simulate on-demand load_full_transcript targeting deepCold -> MUST bypass cold cache and return full 3200-char text!
    const targeted = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      dshHome: dir,
      maxSessions: 1,
      maxMessages: 20,
      targetConversationId: deepCold.id,
      now,
      execImpl: async () => ({ stdout: '', stderr: '' }),
      fetchImpl: async () => ({ ok: false }),
    })
    assert.equal(targeted.length, 1)
    assert.equal(targeted[0].transcript.at(-1).text.length, 3200, 'targeted load_full_transcript must hydrate full text')
    assert.ok(targeted[0].transcript.length > 6)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('Phase 2 Hub Wire & Disk Diet: stale >24h pinned chats slim on /api/state while keeping full disk transcript, and hub-state.json shrinks dramatically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p2-diet-'))
  try {
    const stateFile = join(dir, 'hub-state.json')
    const now = 1_800_700_000_000
    const HOUR = 3600_000
    const hub = new HubCore({ stateFile, now: () => now, persistDebounceMs: 0 })

    // 14 stale pinned chats (>72h old) + 1 fresh pinned chat (5h old) + 35 cold idle chats = 50 tasks
    const tasks = [
      makeTask('agy-ide:pin-fresh', { now, ageMs: 5 * HOUR, replyLen: 6000, pinned: true, rev: 'pf-1' }),
      ...Array.from({ length: 14 }, (_, i) =>
        makeTask(`agy-ide:pin-stale-${i}`, { now, ageMs: (72 + i) * HOUR, replyLen: 12_000, pinned: true, rev: `ps-${i}` }),
      ),
      ...Array.from({ length: 35 }, (_, i) =>
        makeTask(`agy-ide:cold-${i}`, { now, ageMs: (96 + i) * HOUR, replyLen: 4000, pinned: false, rev: `c-${i}` }),
      ),
    ]

    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: { tasks, approvals: [], workspaces: ['/repo'] },
    })
    await hub.flushPersist()

    // 1. Wire compaction: fresh pinned keeps full 6000-char reply & full earlier turns; stale >24h pinned keeps full latest reply
    //    (zero flash on new phones!) while trimming earlier assistant turns to 600 chars and capping changedFiles/artifacts
    const state = hub.getFullState({ lite: false })
    const wireTasks = state.hosts[0].bridgeState.tasks
    const freshPinWire = wireTasks.find(t => t.id === 'agy-ide:pin-fresh')
    const stalePinWire = wireTasks.find(t => t.id === 'agy-ide:pin-stale-5')
    assert.equal(freshPinWire.transcript.at(-1).text.length, 6000, 'fresh <24h pinned chat keeps full reply on wire')
    assert.equal(freshPinWire.transcript[1].text.length, 800, 'fresh <24h pinned chat keeps earlier assistant turn up to 1400 chars')
    assert.equal(freshPinWire.wireTruncated, false)
    assert.equal(stalePinWire.transcript.length, 4, 'stale >24h pinned chat trims history window to 4 msgs')
    assert.equal(stalePinWire.transcript.at(-1).text.length, 12_000, 'stale >24h pinned chat keeps latest reply untruncated')
    assert.equal(stalePinWire.transcript[1].text.length, 600, 'stale >24h pinned chat trims earlier assistant turn to 600 chars')
    assert.equal(stalePinWire.wireTruncated, false)
    assert.equal(stalePinWire.historyTextTruncated, true)

    // And full earlier history is still instantly available via getSessionFullTranscriptAsync!
    const fullStale = await hub.getSessionFullTranscriptAsync('mac-air', 'agy-ide:pin-stale-5', { compact: true })
    assert.equal(fullStale.transcript[1].text.length, 800)
    assert.equal(fullStale.transcript.at(-1).text.length, 12_000)
    assert.equal(fullStale.maybeTruncated, false)

    // 2. hub-state.json disk diet: 50 heavy chats persist to < 85 KB (cold idle chats trimmed to <= 2 msgs / 320 chars)
    const rawDisk = await readFile(stateFile, 'utf8')
    assert.ok(rawDisk.length < 85_000, `50-task hub-state.json must stay < 85 KB (got ${rawDisk.length} B)`)
    const parsedDisk = JSON.parse(rawDisk)
    const diskTasks = parsedDisk.hosts[0].bridgeState.tasks
    assert.equal(diskTasks[0].transcript.length, 4, 'top-4 disk tasks preserve 4-msg snapshot')
    assert.equal(diskTasks[20].transcript.length, 2, 'cold idle disk tasks slim to 2-msg preview')
    assert.ok(diskTasks[20].transcript.at(-1).text.length <= 320)
    assert.equal(diskTasks[20].wireTruncated, true)

    // 3. Cold pluginToolEvents disk & delta diet: cold tasks keep <= 2 stripped pluginToolEvents on disk,
    //    and workflow topic.current_round updates always trigger a Phase-2 delta heartbeat!
    const oldEventTs = now - 72 * HOUR
    const tasksWithEvents = tasks.map((t, idx) =>
      idx === 20
        ? {
          ...t,
          pluginToolEvents: Array.from({ length: 6 }, (_, ei) => ({
            server: 'board',
            tool: 'submit_handoff',
            at: oldEventTs + ei * 1000,
            result: {
              status: 'ACTIVE',
              summary: 'S'.repeat(240),
              notice: 'N'.repeat(240),
              topic: { id: 't1', title: 'Huge Title', status: 'ACTIVE', current_round: ei + 1, max_rounds: 10 },
              video: { ok: true, frameCount: 30, bytes: 99999 },
            },
          })),
        }
        : t,
    )
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: tasksWithEvents, approvals: [], workspaces: ['/repo'] },
    })
    await hub.flushPersist()
    const rawDiskWithEvents = await readFile(stateFile, 'utf8')
    assert.ok(rawDiskWithEvents.length < 85_000, `50-task hub-state.json with cold pluginToolEvents must stay < 85 KB (got ${rawDiskWithEvents.length} B)`)
    const coldDiskTask = JSON.parse(rawDiskWithEvents).hosts[0].bridgeState.tasks[20]
    assert.equal(coldDiskTask.pluginToolEvents.length, 2)
    assert.equal(coldDiskTask.pluginToolEvents[0].result.summary, undefined)
    assert.equal(coldDiskTask.pluginToolEvents[0].result.video, undefined)
    assert.equal(coldDiskTask.pluginToolEvents[0].result.topic.id, 't1')
    assert.equal(coldDiskTask.pluginToolEvents[0].result.topic.title, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('List Scroll & Exit-Chat Smoothness: preserves DOM across mobile-chat-open, defers while scrolling, patches 1 changed row in place, and skips closed-chat renders', () => {
  let clock = 1_800_800_000_000
  let mobileChatOpen = false
  let innerHtmlWrites = 0
  let rowReplaceCalls = 0
  const listeners = {}

  const makeRowNode = id => ({
    id,
    replaceWith(nextEl) {
      rowReplaceCalls += 1
      const idx = listEl.rows.indexOf(this)
      if (idx >= 0) listEl.rows[idx] = nextEl
    },
  })
  const listEl = {
    rows: [],
    querySelectorAll: sel => (sel === '.session-row' ? listEl.rows : []),
  }
  const viewport = {
    scrollTop: 420,
    _html: '',
    get innerHTML() { return this._html },
    set innerHTML(val) {
      innerHtmlWrites += 1
      this._html = val
      const matches = [...String(val).matchAll(/data-session-id="([^"]+)"/g)]
      listEl.rows = matches.map(m => makeRowNode(m[1]))
    },
    querySelector(sel) {
      return sel === '.session-list' && viewport._html.includes('session-list') ? listEl : null
    },
    addEventListener: (type, fn) => {
      if (!listeners[type]) listeners[type] = []
      listeners[type].push(fn)
    },
  }
  const stripEl = { scrollLeft: 0, innerHTML: '', children: [] }
  const hostObj = { hostId: 'mac-air', hostName: 'Air', online: true, activelyConnected: true, lastSeen: clock - 5000 }
  const sessions = [
    { id: 's-1', hostId: 'mac-air', hostName: 'Air', hostOnline: true, harness: 'antigravity-ide', harnessLabel: 'AGY', status: 'idle', pinned: false, title: 'Chat 1', project: 'p1', lastRole: 'assistant', lastPreview: 'hello 1', timeLabel: '1m' },
    { id: 's-2', hostId: 'mac-air', hostName: 'Air', hostOnline: true, harness: 'antigravity-ide', harnessLabel: 'AGY', status: 'running', pinned: false, title: 'Chat 2', project: 'p1', lastRole: 'assistant', lastPreview: 'working v1', timeLabel: 'now' },
  ]
  const doc = {
    body: { classList: { contains: c => c === 'mobile-chat-open' && mobileChatOpen } },
    getElementById: id => (id === 'mainViewport' ? viewport : id === 'projectStrip' ? stripEl : null),
    createElement: tag => {
      if (tag === 'template') {
        const tpl = {
          _h: '',
          content: { firstElementChild: null },
          set innerHTML(v) {
            this._h = v
            const m = /data-session-id="([^"]+)"/.exec(String(v))
            this.content.firstElementChild = makeRowNode(m ? m[1] : '')
          },
        }
        return tpl
      }
      return {}
    },
  }
  let deferredCb = null
  const renderer = createSessionListRenderer({
    getHubState: () => ({ hosts: [hostObj], sessionReadState: {} }),
    getNormalizedSessions: () => sessions,
    documentRef: doc,
    windowRef: { setTimeout: fn => { deferredCb = fn; return 1 } },
    now: () => clock,
  })

  // 1. Initial render writes innerHTML once
  renderer.renderSessionList(sessions)
  assert.equal(innerHtmlWrites, 1)
  assert.equal(listEl.rows.length, 2)

  // 2. Online host lastSeen ticks by 2 minutes -> MUST NOT rewrite innerHTML!
  hostObj.lastSeen = clock + 120_000
  renderer.renderSessionList(sessions)
  assert.equal(innerHtmlWrites, 1, 'online host lastSeen tick must not rebuild list')

  // 3. Open chat (mobile-chat-open=true) and close chat with unchanged list -> ZERO innerHTML rewrite on exit!
  mobileChatOpen = true
  renderer.renderSessionList(sessions)
  mobileChatOpen = false
  renderer.renderSessionList(sessions)
  assert.equal(innerHtmlWrites, 1, 'exiting chat back to unchanged list must not rebuild all rows')

  // 4. Single row preview updates while NOT scrolling -> incremental 1-row replaceWith, ZERO viewport.innerHTML write!
  sessions[1] = { ...sessions[1], lastPreview: 'working v2' }
  renderer.renderSessionList(sessions)
  assert.equal(innerHtmlWrites, 1, 'single-row update must NOT wipe viewport.innerHTML')
  assert.equal(rowReplaceCalls, 1, 'must patch ONLY the 1 changed row in place')

  // 5. While user is touching/scrolling #mainViewport, SSE update defers cleanly until scroll settles
  listeners.touchstart.forEach(fn => fn())
  assert.equal(renderer.isListUserScrolling(), true)
  sessions[1] = { ...sessions[1], lastPreview: 'working v3 during scroll' }
  renderer.renderSessionList(sessions)
  assert.equal(rowReplaceCalls, 1, 'must defer DOM mutation while user is touching/scrolling list')
  assert.equal(innerHtmlWrites, 1)
  listeners.touchend.forEach(fn => fn())
  clock += 350
  assert.equal(renderer.isListUserScrolling(), true, 'must stay protected across 350ms gap between consecutive thumb flicks')
  clock += 300
  assert.equal(renderer.isListUserScrolling(), false)
  assert.ok(typeof deferredCb === 'function')
  deferredCb()
  assert.equal(rowReplaceCalls, 2, 'deferred update flushes via 1-row patch once scroll settles')
  assert.equal(innerHtmlWrites, 1)

  // 5b. True keyed DOM reorder: swapping session order reuses existing DOM nodes with ZERO viewport.innerHTML rebuild!
  let keyedRebuilds = 0
  let keyedInserts = 0
  let keyedListEl = null
  const makeKeyedNode = (tag, attrs = {}) => {
    const node = {
      tagName: tag,
      _attrs: { ...attrs },
      children: [],
      parentNode: null,
      textContent: '',
      getAttribute(k) { return this._attrs[k] || '' },
      setAttribute(k, v) { this._attrs[k] = String(v) },
      replaceWith(next) {
        const idx = this.parentNode ? this.parentNode.children.indexOf(this) : -1
        if (idx >= 0) {
          next.parentNode = this.parentNode
          this.parentNode.children[idx] = next
          this.parentNode = null
        }
      },
      querySelector(sel) {
        if (sel === '.session-group-count') return this.children.find(c => c._cls?.includes('session-group-count')) || null
        if (sel === '.session-group-header.pinned-group-header') return this.children.find(c => c._cls?.includes('pinned-group-header')) || null
        return null
      },
      querySelectorAll(sel) {
        if (sel === '.session-row') return this.children.filter(c => c._cls?.includes('session-row'))
        if (sel === '.session-group-header') return this.children.filter(c => c._cls?.includes('session-group-header'))
        return []
      },
      insertBefore(newNode, refNode) {
        keyedInserts += 1
        if (newNode.parentNode === this) {
          const oldIdx = this.children.indexOf(newNode)
          if (oldIdx >= 0) this.children.splice(oldIdx, 1)
        }
        newNode.parentNode = this
        if (!refNode) {
          this.children.push(newNode)
        } else {
          const refIdx = this.children.indexOf(refNode)
          if (refIdx >= 0) this.children.splice(refIdx, 0, newNode)
          else this.children.push(newNode)
        }
        return newNode
      },
      removeChild(oldNode) {
        const idx = this.children.indexOf(oldNode)
        if (idx >= 0) this.children.splice(idx, 1)
        oldNode.parentNode = null
        return oldNode
      },
    }
    return node
  }
  const parseRowStub = html => {
    const mId = /data-session-id="([^"]+)"/.exec(html)
    const isRow = html.includes('class="session-row')
    const n = makeKeyedNode('DIV', mId ? { 'data-session-id': mId[1] } : {})
    n._cls = isRow ? 'session-row' : (html.includes('pinned-group-header') ? 'session-group-header pinned-group-header' : 'session-group-header')
    return n
  }
  const keyedBannersEl = { innerHTML: '' }
  const keyedVp = {
    scrollTop: 120,
    set innerHTML(v) {
      keyedRebuilds += 1
      keyedListEl = makeKeyedNode('DIV')
      const matches = [...String(v).matchAll(/<div class="session-row[\s\S]*?data-session-id="([^"]+)"/g)]
      for (const m of matches) {
        const n = makeKeyedNode('DIV', { 'data-session-id': m[1] })
        n._cls = 'session-row'
        n.parentNode = keyedListEl
        keyedListEl.children.push(n)
      }
    },
    get innerHTML() { return '' },
    addEventListener() {},
    querySelector(sel) {
      if (sel === '.session-list') return keyedListEl
      if (sel === '.list-banners-slot') return keyedBannersEl
      return null
    },
  }
  const keyedDoc = {
    body: { classList: { contains: () => false } },
    getElementById: id => (id === 'mainViewport' ? keyedVp : null),
    createElement: () => ({
      set innerHTML(v) { this.content = { firstElementChild: parseRowStub(String(v)) } },
    }),
  }
  const keyedSessions = [
    { ...sessions[0], id: 'k-1', pinned: false },
    { ...sessions[1], id: 'k-2', pinned: false },
  ]
  const keyedRenderer = createSessionListRenderer({
    getHubState: () => ({ hosts: [hostObj], sessionReadState: {} }),
    getNormalizedSessions: () => keyedSessions,
    documentRef: keyedDoc,
    windowRef: { setTimeout: fn => { fn(); return 1 } },
    now: () => clock,
  })
  keyedRenderer.renderSessionList(keyedSessions)
  assert.equal(keyedRebuilds, 1)
  const firstNodeRef = keyedListEl.children[0]
  const secondNodeRef = keyedListEl.children[1]
  // Swap order of unchanged rows -> MUST reuse exact DOM nodes with 0 viewport.innerHTML rebuilds!
  const swapped = [keyedSessions[1], keyedSessions[0]]
  keyedRenderer.renderSessionList(swapped)
  assert.equal(keyedRebuilds, 1, 'keyed reorder must NEVER wipe viewport.innerHTML')
  assert.equal(keyedListEl.children[0], secondNodeRef, 'moved row must reuse exact existing DOM element')
  assert.equal(keyedListEl.children[1], firstNodeRef, 'shifted row must reuse exact existing DOM element')
  assert.ok(keyedInserts >= 1, 'keyed reorder must reposition via insertBefore')

  // 6. Source contracts: controller skips hidden mobile chat & defers list normalization during scroll,
  // overlay-router cancels swipe-back on chat exit and keeps #mainViewport pull-refresh strictly passive,
  // triage-deck detaches window touchmove on idle, and .session-row avoids iOS content-visibility jumps.
  const controllerSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  assert.match(controllerSrc, /const isChatStageVisible = Boolean/)
  assert.match(controllerSrc, /if \(activeSessionId && isChatStageVisible\)/)
  assert.match(controllerSrc, /sessionListRenderer\.deferRenderWhileScrolling/)
  assert.match(controllerSrc, /onBeforeCloseChat:\s*\(\)\s*=>\s*overlayRouter\?\.cancelActiveSwipes\?\.\(\)/)
  assert.match(controllerSrc, /nextTurboSig !== lastTurboSig/)

  const overlaySrc = readFileSync(resolve(process.cwd(), 'hub/web/src/ui/overlay-router.js'), 'utf8')
  assert.match(overlaySrc, /if \(dy < -2 \|\| vp\.scrollTop > 0\.5\)/)
  assert.match(overlaySrc, /vp\.addEventListener\('touchmove', onPullMove, \{ passive: true \}\)/)
  assert.match(overlaySrc, /function cancelActiveSwipes\(\)/)
  assert.match(overlaySrc, /!tracking \|\| !documentRef\.body\.classList\.contains\('mobile-chat-open'\)/)
  assert.match(overlaySrc, /\.back-btn, \.chat-navbar button/)

  const triageSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/triage-deck.js'), 'utf8')
  assert.match(triageSrc, /detachHdrTouchMove\(\)/)
  assert.match(triageSrc, /detachCardTouchMove\(\)/)

  const navSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/chat/chat-reading-and-nav.js'), 'utf8')
  assert.match(navSrc, /chatDomReleaseTimer/)
  assert.match(navSrc, /if \(isListUserScrolling\(\)\)/)
  assert.match(navSrc, /chat-dormant/)
  assert.match(navSrc, /onBeforeCloseChat\?\.\(\)/)

  const appTsxSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/App.tsx'), 'utf8')
  assert.doesNotMatch(appTsxSrc, /<mask\b/i, 'harness SVG sprite must NOT use <mask> (causes iOS WKWebView offscreen alpha-mask jank)')
  assert.doesNotMatch(appTsxSrc, /<radialGradient\b/i, 'harness SVG sprite must NOT use <radialGradient>')

  const swiftPath = resolve(process.cwd(), 'ios-local-shell/PocketAgentsShell/WebShellView.swift')
  if (existsSync(swiftPath)) {
    const swiftSrc = readFileSync(swiftPath, 'utf8')
    assert.doesNotMatch(swiftSrc, /mo\.observe\(document\.body\b/, 'iOS WebShellView must NEVER observe entire document.body subtree')
    assert.doesNotMatch(swiftSrc, /getComputedStyle\(htmlOverlay\)/, 'iOS WebShellView must NOT call getComputedStyle inside MutationObserver')
  }

  const cssSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/styles/app.css'), 'utf8')
  const sessionRowCss = cssSrc.slice(cssSrc.indexOf('.session-row {'), cssSrc.indexOf('.session-row.pinned-row'))
  assert.doesNotMatch(sessionRowCss, /content-visibility:\s*auto/, '.session-row must NOT use content-visibility: auto (causes 25+ scrollHeight jumps on iOS)')
  assert.match(cssSrc, /\.session-list\s*\{[\s\S]*?touch-action:\s*pan-y;/)
  assert.doesNotMatch(cssSrc, /html:has\(body\.native-ios-shell\)/, 'must use html.native-ios-shell instead of root :has()')
  assert.match(cssSrc, /\.chat-fullscreen\.chat-dormant:not\(\.open\)\s*\{\s*display:\s*none;/)
})

test('Phase 2 Delta Heartbeat + Plugin Merge Alignment: pocketagentsPlugins, pluginToolEvents, underscored MCP patterns & video playback guard', async () => {
  const { computeBridgeMetaSig, computeSingleTaskSig } = await import('../lib/hub-agent.js')
  const { matchesSubscribedTool } = await import('../lib/pocketagents-plugins.js')
  const { matchesPluginToolSubscription } = await import('../../hub/web/src/plugins/pocketagents-plugin-studio.js')

  // 1. computeBridgeMetaSig reacts to plugin install/toggle/uninstall (including empty [])
  const metaEmpty = computeBridgeMetaSig({ pocketagentsPlugins: [] })
  const metaInstalled = computeBridgeMetaSig({
    pocketagentsPlugins: [{ id: 'tapnow-studio', enabled: true, installedSha: 'abc123', version: '1.0.0' }],
  })
  const metaDisabled = computeBridgeMetaSig({
    pocketagentsPlugins: [{ id: 'tapnow-studio', enabled: false, installedSha: 'abc123', version: '1.0.0' }],
  })
  assert.notEqual(metaEmpty, metaInstalled, 'installing plugin must change meta sig')
  assert.notEqual(metaInstalled, metaDisabled, 'toggling plugin must change meta sig')

  // 2. computeSingleTaskSig reacts to pluginToolEvents arrival & same-second item updates
  const baseTask = { id: 'agy-ide:t1', title: 'TapNow', status: 'done', transcript: [] }
  const sig0 = computeSingleTaskSig(baseTask)
  const sig1 = computeSingleTaskSig({
    ...baseTask,
    pluginToolEvents: [{ at: 1700000000000, server: 'tapnow', tool: 'get_production_result', result: { status: 'running', items: [] } }],
  })
  const sig2 = computeSingleTaskSig({
    ...baseTask,
    pluginToolEvents: [{ at: 1700000000000, server: 'tapnow', tool: 'get_production_result', result: { status: 'succeeded', items: [{ media_url: 'https://cdn.example/v.mp4' }] } }],
  })
  assert.notEqual(sig0, sig1, 'pluginToolEvents arrival must trigger task delta')
  assert.notEqual(sig1, sig2, 'same-second status/items update must trigger task delta')

  // 3. HubCore delta heartbeat propagates pocketagentsPlugins install AND [] uninstall clear
  const hub = new HubCore({ tokenSecret: 'pa-delta-test' })
  const t1 = { id: 'agy-ide:1', title: 'One', status: 'done', transcript: [{ role: 'assistant', text: 'hi' }] }
  const t2 = { id: 'agy-ide:2', title: 'Two', status: 'done', transcript: [{ role: 'assistant', text: 'yo' }] }
  hub.handleHeartbeat({
    hostId: 'mac-a',
    hostName: 'Mac A',
    bridgeStateSig: 'sig-1',
    bridgeState: {
      tasks: [t1, t2],
      approvals: [],
      pocketagentsPlugins: [{ id: 'tapnow-studio', enabled: true }],
    },
  })
  assert.equal(hub.getFullState().hosts[0].bridgeState.pocketagentsPlugins.length, 1)
  hub.handleHeartbeat({
    hostId: 'mac-a',
    hostName: 'Mac A',
    deltaHeartbeat: true,
    bridgeStateSig: 'sig-2',
    bridgeStateDelta: {
      baseSig: 'sig-1',
      nextSig: 'sig-2',
      taskCount: 2,
      taskOrder: ['agy-ide:1', 'agy-ide:2'],
      upsertedTasks: [],
      removedTaskIds: [],
      approvals: [],
      meta: { pocketagentsPlugins: [] },
    },
  })
  assert.deepEqual(
    hub.getFullState().hosts[0].bridgeState.pocketagentsPlugins,
    [],
    'uninstalling last plugin over deltaHeartbeat must clear pocketagentsPlugins to []',
  )

  // 4. Underscored MCP server patterns normalize : and / consistently on backend & frontend
  for (const pat of ['supabase_mcp', 'supabase_mcp:*', 'supabase_mcp/*', 'supabase_mcp:execute_sql', 'supabase_mcp/execute_sql']) {
    assert.equal(
      matchesSubscribedTool([pat], 'supabase', 'mcp_execute_sql', 'supabase_mcp_execute_sql'),
      true,
      `backend matchesSubscribedTool must match ${pat}`,
    )
    assert.equal(
      matchesPluginToolSubscription([pat], 'supabase', 'mcp_execute_sql', 'supabase_mcp_execute_sql'),
      true,
      `frontend matchesPluginToolSubscription must match ${pat}`,
    )
  }

  // 5. Studio guards active inline video playback & controller suppresses list renders behind Studio/Installer sheets
  const studioSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/plugins/pocketagents-plugin-studio.js'), 'utf8')
  assert.match(studioSrc, /querySelectorAll\('video'\)/)
  assert.match(studioSrc, /addEventListener\('pause',\s*scheduleFlush,\s*true\)/)
  const controllerSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  assert.match(controllerSrc, /pluginStudioSheet.*classList\?\.contains\('open'\)/)
  assert.match(controllerSrc, /githubPluginInstallSheet.*classList\?\.contains\('open'\)/)
})
