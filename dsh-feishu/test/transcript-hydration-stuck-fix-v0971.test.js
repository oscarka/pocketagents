import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'
import {
  findTranscriptOverlapIndex,
  mergeRicherTranscript,
} from '../../hub/web/src/state/transcript-merge.js'

const makeReply = (len, tag) => {
  const head = `[${tag}] 已完成 10 例常规体检与 50 例患者（40 例真实出院/聊天 + 10 例体检报告）临床回归测试。\n`
  const unit = '这是完整详细的临床审计与归因结论，不应在手机端被卡住截断。'
  const tail = `【${tag}-END】`
  const middleLen = Math.max(0, len - head.length - tail.length)
  return head + unit.repeat(Math.ceil(middleLen / unit.length) + 1).slice(0, middleLen) + tail
}

test('v0.9.71 Hub heals liveTask & overlays fullTranscriptCache onto /api/state even for cold sessions and across subsequent legacy truncated heartbeats', () => {
  let clock = 1_796_750_400_000
  const hub = new HubCore({ now: () => clock })

  const fullPrev = makeReply(3200, 'PREV-FULL')
  const fullLatest = makeReply(6400, 'LATEST-FULL')
  const truncPrev600 = fullPrev.slice(0, 600)
  const truncLatest2000 = fullLatest.slice(0, 2000)

  // Seed 8 newer sessions so our target cold session falls completely outside top-6 & >24h
  const fillerTasks = Array.from({ length: 8 }, (_, idx) => ({
    id: `agy-ide:recent-${idx}`,
    title: `Recent ${idx}`,
    status: 'idle',
    sessionRev: `rev-r-${idx}`,
    updatedAt: clock - (idx + 1) * 60_000,
    messageCount: 2,
    transcript: [
      { role: 'user', text: `问题 ${idx}` },
      { role: 'assistant', text: `简短回复 ${idx}` },
    ],
  }))

  const coldTruncatedTask = {
    id: 'agy-ide:c36d1f74-2805-4400-ac80-7f1bce255cfd',
    title: '家族史未更新原因排查',
    status: 'idle',
    sessionRev: 'rev-cold-42',
    updatedAt: clock - 48 * 60 * 60 * 1000,
    messageCount: 16,
    wireTruncated: true,
    transcript: [
      { role: 'user', text: '排查一下为什么家族史没有更新' },
      { role: 'assistant', text: truncPrev600 },
      { role: 'user', text: '同意在分支继续跑和修复，还要找一些体检报告' },
      { role: 'assistant', text: truncLatest2000 },
    ],
  }

  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: { tasks: [...fillerTasks, coldTruncatedTask], approvals: [], workspaces: ['/repo'] },
  })

  // Before hydration, cold session in SSE /api/state is compact (600-char cold preview cap) & marked wireTruncated=true
  const beforeState = hub.getFullState()
  const beforeTask = beforeState.hosts[0].bridgeState.tasks.find(t => t.id === coldTruncatedTask.id)
  assert.equal(beforeTask.wireTruncated, true)
  assert.equal(beforeTask.transcript.at(-1).text.length, 600)

  // Simulate Mac returning load_full_transcript with all 16 full messages
  const full16 = []
  for (let i = 0; i < 6; i += 1) {
    full16.push({ role: 'user', text: `历史追问 ${i}` })
    full16.push({ role: 'assistant', text: makeReply(900, `HIST-${i}`) })
  }
  full16.push(
    { role: 'user', text: '排查一下为什么家族史没有更新' },
    { role: 'assistant', text: fullPrev },
    { role: 'user', text: '同意在分支继续跑和修复，还要找一些体检报告' },
    { role: 'assistant', text: fullLatest },
  )
  assert.equal(full16.length, 16)

  hub.onCommandResult('ccdemacbook-air', {
    id: 'cmd-full-1',
    type: 'load_full_transcript',
    ok: true,
    agentId: coldTruncatedTask.id,
    totalCount: 16,
    transcript: full16,
  })

  // Immediately after onCommandResult, SSE /api/state (without activeSessionId!) carries the full 6400-char reply
  const afterHydrateState = hub.getFullState()
  const healedTask = afterHydrateState.hosts[0].bridgeState.tasks.find(t => t.id === coldTruncatedTask.id)
  assert.equal(healedTask.transcript.length, 14)
  assert.equal(healedTask.transcript.at(-1).text, fullLatest)
  assert.equal(healedTask.wireTruncated, false, 'healed cold session must clear wireTruncated for SSE')

  // Even when an un-restarted older Mac daemon sends another heartbeat with the truncated 2000-char copy
  // (same sessionRev), compactBridgeStateForWire overlays fullTranscriptCache so phone NEVER regresses!
  clock += 5_000
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: {
      tasks: [...fillerTasks, { ...coldTruncatedTask, transcript: coldTruncatedTask.transcript.map(m => ({ ...m })) }],
      approvals: [],
      workspaces: ['/repo'],
    },
  })

  const afterLegacyHbState = hub.getFullState()
  const stillHealedTask = afterLegacyHbState.hosts[0].bridgeState.tasks.find(t => t.id === coldTruncatedTask.id)
  assert.equal(stillHealedTask.transcript.at(-1).text, fullLatest)
  assert.equal(stillHealedTask.wireTruncated, false, 'legacy truncated heartbeat must not downgrade healed cache')

  // However, if the session genuinely advances to a brand-new turn (new sessionRev + different reply),
  // Hub MUST serve the new live reply rather than stale cached text.
  clock += 5_000
  const brandNewReply = makeReply(1500, 'BRAND-NEW-TURN')
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: {
      tasks: [
        ...fillerTasks,
        {
          ...coldTruncatedTask,
          sessionRev: 'rev-cold-43',
          updatedAt: clock,
          messageCount: 18,
          wireTruncated: false,
          transcript: [
            { role: 'user', text: '现在帮我把新需求也改完' },
            { role: 'assistant', text: brandNewReply },
          ],
        },
      ],
      approvals: [],
      workspaces: ['/repo'],
    },
  })
  const afterNewTurnState = hub.getFullState()
  const advancedTask = afterNewTurnState.hosts[0].bridgeState.tasks.find(t => t.id === coldTruncatedTask.id)
  assert.equal(advancedTask.transcript.at(-1).text, brandNewReply)
})

test('v0.9.71 mergeRicherTranscript never misaligns synthetic 2-message lite gap slices or reverts full multi-assistant replies to 280 chars', () => {
  const fullAsst3 = makeReply(5200, 'FINAL-50-PATIENTS')
  const richTr = [
    { role: 'user', text: '同意在分支继续跑和修复，然后除了出院报告你还要找一些体检报告' },
    { role: 'assistant', text: '已完成 10 例体检报告测试集，准备进入第 5 步。' },
    { role: 'assistant', text: '隔离的 50 例患者 v2.2 回归测评已在临时隔离环境启动运行。' },
    { role: 'assistant', text: fullAsst3 },
  ]
  // Synthetic lite=1 gap slice: [lastUser, lastAsst.slice(0, 280)] skipping the two intermediate assistant turns
  const syntheticLiteWire = [
    { role: 'user', text: '同意在分支继续跑和修复，然后除了出院报告你还要找一些体检报告' },
    { role: 'assistant', text: fullAsst3.slice(0, 280) },
  ]

  // findTranscriptOverlapIndex must reject the non-contiguous synthetic gap instead of returning fallbackIdx=0
  assert.equal(findTranscriptOverlapIndex(richTr, syntheticLiteWire), -1)

  // Even when sameRev=false (minor rev bump), mergeRicherTranscript keeps all 4 rich messages & full 5200-char reply!
  const merged = mergeRicherTranscript(richTr, syntheticLiteWire, { sameRev: false, isRunning: false })
  assert.equal(merged.length, 4)
  assert.equal(merged[3].text, fullAsst3)
})

test('v0.9.71 hydrateColdSessionTranscript short-circuits when SSE heals session mid-poll and resets state cleanly on failure', async () => {
  const fullLatest = makeReply(4800, 'SSE-HEALED')
  const trunc2000 = fullLatest.slice(0, 2000)

  let currentNow = 1_796_750_500_000
  let liveSession = {
    id: 'agy-ide:sse-race',
    hostId: 'mac-1',
    sessionRev: 'rev-1',
    _wireTruncated: true,
    _historyTextTruncated: false,
    transcript: [
      { role: 'user', text: '请给我完整报告' },
      { role: 'assistant', text: trunc2000 },
    ],
  }
  const hydratedMap = new Map()
  const hydratingSet = new Set()
  const hostAttemptMap = new Map()
  let pollCalls = 0

  const renderer = createChatStageRenderer({
    now: () => currentNow,
    getHubState: () => ({ hosts: [{ hostId: 'mac-1', activelyConnected: true, lastSeen: currentNow }] }),
    getActiveSessionId: () => 'agy-ide:sse-race',
    hydratedWireTranscriptBySession: hydratedMap,
    hydratingWireSessionIds: hydratingSet,
    hostHydratedSessionRevBySession: hostAttemptMap,
    findSessionGlobal: () => ({ session: liveSession }),
    apiFetch: async url => {
      if (url.includes('/transcript?compact=1')) {
        return {
          json: async () => ({
            ok: true,
            maybeTruncated: true,
            sessionRev: 'rev-1',
            transcript: liveSession.transcript,
          }),
        }
      }
      pollCalls += 1
      // Simulate Cloud Hub SSE healing the session before the command poll finishes
      liveSession = {
        ...liveSession,
        _wireTruncated: false,
        _historyTextTruncated: false,
        transcript: [
          { role: 'user', text: '请给我完整报告' },
          { role: 'assistant', text: fullLatest },
        ],
      }
      return { json: async () => ({ ready: false }) }
    },
    dispatchHostCommand: async () => ({ ok: true, command: { id: 'cmd-sse-1' } }),
    renderAll: () => {},
  })

  await renderer.hydrateColdSessionTranscript('mac-1', 'agy-ide:sse-race', 'rev-1')
  assert.equal(hydratingSet.has('agy-ide:sse-race'), false, 'hydrating flag must always clear in finally')
  assert.equal(pollCalls, 1, 'should short-circuit immediately on next loop tick once SSE heals session')
  assert.equal(hydratedMap.get('agy-ide:sse-race')?.complete, true)
  assert.equal(hydratedMap.get('agy-ide:sse-race')?.transcript?.at(-1)?.text, fullLatest)
  assert.equal(hostAttemptMap.get('agy-ide:sse-race')?.succeeded, true)

  // Verify failed dispatch clears hydrating flag cleanly and records succeeded=false (allowing fast 12s retry)
  let dispatchCalls = 0
  const rendererFail = createChatStageRenderer({
    now: () => currentNow,
    getHubState: () => ({ hosts: [{ hostId: 'mac-1', activelyConnected: true, lastSeen: currentNow }] }),
    getActiveSessionId: () => 'agy-ide:fail-retry',
    hydratedWireTranscriptBySession: new Map(),
    hydratingWireSessionIds: hydratingSet,
    hostHydratedSessionRevBySession: hostAttemptMap,
    findSessionGlobal: () => ({
      session: {
        id: 'agy-ide:fail-retry',
        hostId: 'mac-1',
        sessionRev: 'rev-2',
        _wireTruncated: true,
        transcript: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: trunc2000 }],
      },
    }),
    apiFetch: async () => ({
      json: async () => ({
        ok: true,
        maybeTruncated: true,
        sessionRev: 'rev-2',
        transcript: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: trunc2000 }],
      }),
    }),
    dispatchHostCommand: async () => {
      dispatchCalls += 1
      throw new Error('network_blip')
    },
    renderAll: () => {},
  })

  await rendererFail.hydrateColdSessionTranscript('mac-1', 'agy-ide:fail-retry', 'rev-2')
  assert.equal(hydratingSet.has('agy-ide:fail-retry'), false)
  assert.equal(hostAttemptMap.get('agy-ide:fail-retry')?.succeeded, false)
  assert.equal(dispatchCalls, 1)

  // Within 12s cooldown, does not spam host; after 13s, retries cleanly instead of waiting 60s
  currentNow += 5_000
  await rendererFail.hydrateColdSessionTranscript('mac-1', 'agy-ide:fail-retry', 'rev-2')
  assert.equal(dispatchCalls, 1)

  currentNow += 8_000
  await rendererFail.hydrateColdSessionTranscript('mac-1', 'agy-ide:fail-retry', 'rev-2')
  assert.equal(dispatchCalls, 2, 'failed host hydration must allow retry after 12s cooldown')
})

test('v0.9.71 loadAntigravityIdeSessions targetConversationId loads ONLY the requested conversation without full brain scan', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agy-target-fast-'))
  const brainDir = join(root, 'brain')
  try {
    const writeConv = async (convId, userText, assistantText) => {
      const logsDir = join(brainDir, convId, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const lines = [
        JSON.stringify({ type: 'USER_INPUT', timestamp: '2026-12-08T01:00:00Z', content: userText }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', timestamp: '2026-12-08T01:00:05Z', content: assistantText }),
      ]
      await writeFile(join(logsDir, 'transcript.jsonl'), `${lines.join('\n')}\n`, 'utf8')
    }

    const targetReply = makeReply(5400, 'TARGET-ONLY')
    await writeConv('conv-other-1', '其他会话 1', '回复 1')
    await writeConv('conv-target-99', '查询目标会话完整正文', targetReply)
    await writeConv('conv-other-2', '其他会话 2', '回复 2')

    let fastScanCalled = false
    const sessions = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      maxSessions: 1,
      maxMessages: 120,
      targetConversationId: 'agy-ide:conv-target-99',
      fastScanImpl: async () => {
        fastScanCalled = true
        throw new Error('fastScanImpl must NOT be called when targetConversationId is specified')
      },
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: async () => ({ ok: false }),
      homeDir: root,
    })

    assert.equal(fastScanCalled, false)
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].id, 'agy-ide:conv-target-99')
    assert.equal(sessions[0].transcript.at(-1).text, targetReply)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
