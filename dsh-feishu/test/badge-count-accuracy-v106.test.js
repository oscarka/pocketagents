import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'

test('badge count excludes running/approval tasks, auto-clears desktop-resumed and >24h stale unread, deduplicates approval+unread, and aggregates across online hosts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-badge-accuracy-'))
  let hub = null
  const logs = []
  const origLog = console.log
  const prevSilence = process.env.DSH_SILENCE_PUSH_LOG
  delete process.env.DSH_SILENCE_PUSH_LOG
  console.log = (...args) => logs.push(args.join(' '))
  try {
    let nowMs = Date.parse('2026-12-14T10:00:00Z')
    const apnsPayloads = []
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      now: () => nowMs,
      apnsSender: async (_dev, payload) => {
        apnsPayloads.push(payload)
        return { ok: true, statusCode: 200 }
      },
      apnsConfig: { configured: true, bundleId: 'vip.agentrun.pocketagents.shell' },
    })
    await hub.init()
    hub.addApnsDevice({ deviceToken: 'b'.repeat(64), deviceName: 'iPhone 15', apnsEnv: 'sandbox' })

    // Seed stale 17-day-old unread, running session with leftover unread, recent idle unread, and approval+unread overlap
    hub.sessionReadState.set('agy-ide:old-17d', { unread: true, sig: '', at: nowMs - 17 * 24 * 3600_000 })
    hub.sessionReadState.set('agy-ide:resumed-on-mac', { unread: true, sig: '', at: nowMs - 30 * 60_000 })
    hub.sessionReadState.set('agy-ide:recent-idle', { unread: true, sig: '', at: nowMs - 10 * 60_000 })
    hub.sessionReadState.set('agy-ide:approval-overlap', { unread: true, sig: '', at: nowMs - 5 * 60_000 })

    // Host 1 (MacBook Air): 1 old 17d idle, 1 resumed running task, 1 recent unread idle, 1 task with active approval
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:old-17d',
            title: '17天前旧会话',
            status: 'idle',
            turnState: 'conclusion',
            updatedAt: nowMs - 17 * 24 * 3600_000,
            transcript: [{ role: 'user', text: 'old' }],
          },
          {
            id: 'agy-ide:resumed-on-mac',
            title: '无限画布',
            status: 'running',
            turnState: 'running',
            isMidTurn: true,
            lastUserInputAt: nowMs - 60_000,
            updatedAt: nowMs - 2_000,
            transcript: [{ role: 'user', text: '继续画' }],
          },
          {
            id: 'agy-ide:recent-idle',
            title: '劳动合同',
            status: 'idle',
            turnState: 'conclusion',
            lastConclusionAt: nowMs - 10 * 60_000,
            updatedAt: nowMs - 10 * 60_000,
            transcript: [{ role: 'user', text: '看合同' }],
          },
          {
            id: 'agy-ide:approval-overlap',
            title: '重叠审批会话',
            status: 'approval',
            turnState: 'approval',
            updatedAt: nowMs - 1_000,
            transcript: [{ role: 'user', text: '执行' }],
          },
        ],
        approvals: [
          {
            code: 'AGY-OVL-1',
            agentId: 'agy-ide:approval-overlap',
            title: '重叠审批会话',
            toolName: 'run_command',
            reason: 'npm test',
          },
        ],
      },
    })

    // Host 2 (Mac mini, online): 1 extra pending approval on a separate machine
    hub.handleHeartbeat({
      hostId: 'mini',
      hostName: 'Mac mini',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:mini-app-task',
            title: 'Blender 渲染',
            status: 'approval',
            turnState: 'approval',
            updatedAt: nowMs - 1_000,
            transcript: [{ role: 'user', text: '渲染' }],
          },
        ],
        approvals: [
          {
            code: 'AGY-MINI-1',
            agentId: 'agy-ide:mini-app-task',
            title: 'Blender 渲染',
            toolName: 'run_command',
            reason: 'blender --background',
          },
        ],
      },
    })

    // Stale >24h and desktop-resumed sessions MUST have been auto-cleared in sessionReadState!
    assert.equal(hub.sessionReadState.get('agy-ide:old-17d')?.unread, false, '>24h stale unread must auto-clear')
    assert.equal(hub.sessionReadState.get('agy-ide:resumed-on-mac')?.unread, false, 'resumed running session must auto-clear prior unread')
    assert.equal(hub.sessionReadState.get('agy-ide:approval-overlap')?.unread, false, 'session now in approval must auto-clear prior unread')
    assert.equal(hub.sessionReadState.get('agy-ide:recent-idle')?.unread, true, 'recent <24h unread conclusion stays unread')

    // Actionable badge count = 2 online approvals (Air + Mini) + 1 recent idle unread (劳动合同) = 3 (NOT 6!)
    assert.equal(hub.computeActionableBadgeCount(0), 3, 'cross-host approvals (2) + recent idle unread (1) = 3')

    // When resumed-on-mac finishes its NEW turn 5 seconds later, it MUST cleanly become unread again (no timestamp race)
    nowMs += 5_000
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:old-17d',
            title: '17天前旧会话',
            status: 'idle',
            turnState: 'conclusion',
            updatedAt: nowMs - 17 * 24 * 3600_000,
            transcript: [{ role: 'user', text: 'old' }],
          },
          {
            id: 'agy-ide:resumed-on-mac',
            title: '无限画布',
            status: 'idle',
            turnState: 'conclusion',
            isMidTurn: false,
            lastStepIndex: 42,
            lastUserInputAt: nowMs - 65_000,
            lastConclusionAt: nowMs - 1_000,
            updatedAt: nowMs - 1_000,
            lastOutput: '画布已完成调整。',
            transcript: [{ role: 'user', text: '继续画' }],
          },
          {
            id: 'agy-ide:recent-idle',
            title: '劳动合同',
            status: 'idle',
            turnState: 'conclusion',
            lastConclusionAt: nowMs - 10 * 60_000,
            updatedAt: nowMs - 10 * 60_000,
            transcript: [{ role: 'user', text: '看合同' }],
          },
          {
            id: 'agy-ide:approval-overlap',
            title: '重叠审批会话',
            status: 'approval',
            turnState: 'approval',
            updatedAt: nowMs - 6_000,
            transcript: [{ role: 'user', text: '执行' }],
          },
        ],
        approvals: [
          {
            code: 'AGY-OVL-1',
            agentId: 'agy-ide:approval-overlap',
            title: '重叠审批会话',
            toolName: 'run_command',
            reason: 'npm test',
          },
        ],
      },
    })

    // Give async broadcastWebPush microtask a tick to complete
    await new Promise(r => setImmediate(r))
    assert.equal(hub.sessionReadState.get('agy-ide:resumed-on-mac')?.unread, true, 'newly concluded turn must mark unread=true')
    const latestPayload = apnsPayloads.at(-1)
    assert.ok(latestPayload, 'completion push should have been dispatched')
    assert.equal(latestPayload.badgeCount, 4, 'badgeCount should equal 2 approvals + 2 recent unread conclusions = 4')
    const pushLine = logs.filter(l => l.startsWith('[push] ')).at(-1)
    assert.match(pushLine || '', /badge=4/, 'push audit log must record emitted badge count')
  } finally {
    await hub?.flushPersist?.()
    console.log = origLog
    if (prevSilence !== undefined) process.env.DSH_SILENCE_PUSH_LOG = prevSilence
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})
