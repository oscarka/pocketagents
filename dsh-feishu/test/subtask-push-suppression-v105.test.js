import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'
import { HubCore } from '../../hub/hub-core.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('v1.0.5 background command NotificationTimeout ("still running after Xs") keeps task active and prevents false completion push', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v105-bg-timeout-'))
  let hub = null
  try {
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      completionPushDebounceMs: 60,
    })
    await hub.init()

    const convId = 'e5b8d936-1111-2222-3333-444455556666'
    const t0 = Date.parse('2026-12-13T09:06:34Z')
    const baseLines = [
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>跑全量测试并部署</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 2000).toISOString(),
        tool_calls: [{ name: 'run_command', args: { CommandLine: '"npm test"', toolSummary: '"Run full test suite"' } }],
      }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(t0 + 12_000).toISOString(),
        content: `Created At: 2026-12-13T17:06:46+08:00\nTool is running as a background task with task id: ${convId}/task-3\nTask Description: npm test`,
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 20_000).toISOString(),
        content: '正在等待全量 515 项测试套件跑完。',
      }),
    ]

    // Phase 1: Waiting on background task -> running
    const p1 = parseAntigravityTranscript(baseLines.join('\n'), {
      conversationId: convId,
      mtimeMs: t0 + 20_000,
      now: t0 + 25_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 20_000,
    })
    assert.equal(p1.status, 'running')
    assert.equal(p1.hasActiveBackgroundTask, true)
    assert.equal(p1.turnState, 'running')

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [p1], approvals: [] },
    })

    // Phase 2: Antigravity fires NotificationTimeoutSeconds ("Background command is still running after 210s"),
    // agent checks manage_task(status) -> RUNNING and prints interim status text.
    const afterTimeoutLines = [
      ...baseLines,
      JSON.stringify({
        step_index: 5,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(t0 + 220_000).toISOString(),
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-13T09:10:14Z sender=${convId}/task-3 priority=MESSAGE_PRIORITY_HIGH content=Background command is still running after 210s: npm test\n</SYSTEM_MESSAGE>`,
      }),
      JSON.stringify({
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 221_000).toISOString(),
        tool_calls: [{ name: 'manage_task', args: { Action: '"status"', TaskId: `"${convId}/task-3"` } }],
      }),
      JSON.stringify({
        step_index: 7,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 225_000).toISOString(),
        content: `Created At: 2026-12-13T17:10:19+08:00\nCompleted At: 2026-12-13T17:10:19+08:00\nTask: ${convId}/task-3\nStatus: RUNNING\nLog output:\nRunning tests...`,
      }),
      JSON.stringify({
        step_index: 8,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 226_000).toISOString(),
        content: '全量测试套件已跑过最重的主测试集，正在收尾最后一批用例，稍候出完整结果。',
      }),
    ]

    const p2 = parseAntigravityTranscript(afterTimeoutLines.join('\n'), {
      conversationId: convId,
      mtimeMs: t0 + 226_000,
      now: t0 + 235_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 226_000,
    })
    assert.equal(p2.status, 'running', 'still-running notification timeout must keep task running')
    assert.equal(p2.hasActiveBackgroundTask, true)
    assert.equal(p2.turnState, 'running')
    assert.equal(p2.lastConclusionAt, 0)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [p2], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 0, 'interim progress update after still-running notice MUST NOT push')

    // Phase 3: Background task genuinely finishes and parent emits real final conclusion -> pushes ONCE!
    const doneLines = [
      ...afterTimeoutLines,
      JSON.stringify({
        step_index: 9,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(t0 + 260_000).toISOString(),
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-13T09:10:54Z sender=${convId}/task-3 priority=MESSAGE_PRIORITY_HIGH content=Task id "${convId}/task-3" finished with result:\nCommand exited with code 0.\n</SYSTEM_MESSAGE>`,
      }),
      JSON.stringify({
        step_index: 10,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 265_000).toISOString(),
        content: '全量 515 项测试全部通过并已上线生效。',
      }),
    ]
    const p3 = parseAntigravityTranscript(doneLines.join('\n'), {
      conversationId: convId,
      mtimeMs: t0 + 265_000,
      now: t0 + 270_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 265_000,
    })
    assert.equal(p3.status, 'idle')
    assert.equal(p3.hasActiveBackgroundTask, false)
    assert.equal(p3.turnState, 'conclusion')
    assert.equal(p3.isMidTurn, false)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [p3], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 1, 'real final conclusion must fire exactly one completion push')
    assert.equal(hub.pushHistory[0].data.type, 'completed')
    assert.match(hub.pushHistory[0].body, /全量 515 项测试全部通过/)
  } finally {
    await hub?.flushPersist?.()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

test('v1.0.5 subagent handoff & fresh-spawn race: interim waiting reply NEVER flips to conclusion or pushes when subagent finishes or is absent from cache', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v105-sub-handoff-'))
  let hub = null
  try {
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      completionPushDebounceMs: 60,
    })
    await hub.init()

    const parentId = 'c36d1f74-1111-2222-3333-444455556666'
    const subId = '14c73c6a-aaaa-bbbb-cccc-ddddeeeeffff'
    const t0 = Date.parse('2026-12-13T11:27:30Z')
    const waitingLines = [
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>开始审计</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 3000).toISOString(),
        tool_calls: [{ name: 'invoke_subagent', args: { TypeName: '"research"', Role: '"R2 Auditor"' } }],
      }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 14_000).toISOString(),
        content: `Created At: 2026-12-13T19:27:44+08:00\nCompleted At: 2026-12-13T19:27:49+08:00\nCreated the following subagent:\n{\n  "conversationId": "${subId}"\n}`,
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 19_000).toISOString(),
        content: '当前正在由二次独立审计员做最终复核，通过后立刻为您呈现最终结果与报告。',
      }),
    ]

    // Case A: 5s after spawn, subagent is NOT yet present in liveSummariesMap (stale 2.5s cache / startup EOF retry)
    const freshSpawn = parseAntigravityTranscript(waitingLines.join('\n'), {
      conversationId: parentId,
      mtimeMs: t0 + 19_000,
      now: t0 + 24_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 19_000,
      liveSummariesMap: new Map(),
    })
    assert.equal(freshSpawn.status, 'running', 'freshly spawned subagent missing from cache must stay running')
    assert.equal(freshSpawn.hasActiveBackgroundTask, true)
    assert.equal(freshSpawn.turnState, 'running')

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [freshSpawn], approvals: [] },
    })

    // Case B: 7 min later, subagent JUST transitioned to CASCADE_RUN_STATUS_IDLE before parent writes SYSTEM_MESSAGE
    const subFinishedAt = t0 + 460_000
    const finishedSubMap = new Map([[subId, {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: new Date(subFinishedAt).toISOString(),
      stepCount: 79,
      trajectoryMetadata: { parentConversationId: parentId, rootConversationId: parentId, subagentSpec: { role: 'R2 Auditor' } },
    }]])
    const handoff = parseAntigravityTranscript(waitingLines.join('\n'), {
      conversationId: parentId,
      mtimeMs: t0 + 19_000,
      now: subFinishedAt + 5000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 19_000,
      liveSummariesMap: finishedSubMap,
    })
    assert.equal(handoff.status, 'running', 'parent must remain running during 15s subagent handoff grace')
    assert.equal(handoff.turnState, 'running')
    assert.equal(handoff.isMidTurn, true)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [handoff], approvals: [] },
    })

    // Case C: Even 30s later if parent still hasn't emitted a real conclusion, interim waiting reply MUST NOT become conclusion or push!
    const afterGrace = parseAntigravityTranscript(waitingLines.join('\n'), {
      conversationId: parentId,
      mtimeMs: t0 + 19_000,
      now: subFinishedAt + 30_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 19_000,
      liveSummariesMap: finishedSubMap,
    })
    assert.notEqual(afterGrace.turnState, 'conclusion', 'interim waiting message must never be classified as conclusion')
    assert.equal(afterGrace.isMidTurn, true)
    assert.equal(afterGrace.lastConclusionAt, 0)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [afterGrace], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 0, 'subagent finishing before parent reply MUST produce ZERO pushes')

    // Case D: Parent receives subagent report and writes true final conclusion -> pushes ONCE!
    const finalLines = [
      ...waitingLines,
      JSON.stringify({
        step_index: 5,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(subFinishedAt + 2000).toISOString(),
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-13T11:35:30Z sender=${subId} priority=MESSAGE_PRIORITY_HIGH content=Verdict: PASS\n</SYSTEM_MESSAGE>`,
      }),
      JSON.stringify({
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(subFinishedAt + 12_000).toISOString(),
        content: '二次独立审计核验通过（PASS），全部对比报告已更新。',
      }),
    ]
    const finalParsed = parseAntigravityTranscript(finalLines.join('\n'), {
      conversationId: parentId,
      mtimeMs: subFinishedAt + 12_000,
      now: subFinishedAt + 18_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: subFinishedAt + 12_000,
      liveSummariesMap: finishedSubMap,
    })
    assert.equal(finalParsed.status, 'idle')
    assert.equal(finalParsed.turnState, 'conclusion')
    assert.equal(finalParsed.isMidTurn, false)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'MacBook Air',
      bridgeState: { tasks: [finalParsed], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 1, 'true parent final conclusion must fire exactly one push')
    assert.match(hub.pushHistory[0].body, /二次独立审计核验通过/)
  } finally {
    await hub?.flushPersist?.()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

test('v1.0.5 offline subagent detection handles SessionStart hook on line 1 + sender=<parentId> on line 2', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v105-hook-sub-'))
  try {
    const brainDir = join(root, 'brain')
    const parentId = 'c36d1f74-2805-4400-ac80-7f1bce255cfd'
    const subId = '14c73c6a-6a2d-46a8-b498-e8e1476131c2'

    // Build a >5 KB SessionStart hook on line 1 (would have overflowed the old 4 KB header sniff!)
    const hookPadding = '创作者规则规范说明。'.repeat(260)
    const subTranscript = [
      JSON.stringify({
        step_index: 0,
        source: 'SYSTEM_SDK',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-12-13T11:27:49Z',
        content: `<SYSTEM_MESSAGE>\nThe following system message was injected by a SessionStart hook:\n${hookPadding}\n</SYSTEM_MESSAGE>`,
      }),
      JSON.stringify({
        step_index: 1,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: '2026-12-13T11:27:49Z',
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-13T11:27:49Z sender=${parentId} priority=MESSAGE_PRIORITY_HIGH content=Audit these commits.\n</SYSTEM_MESSAGE>`,
      }),
      JSON.stringify({
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-13T11:35:30Z',
        content: 'Audit complete: PASS.',
      }),
    ].join('\n')

    // 1. Direct parser extracts parentConversationId from line 2 and sets isSubagent: true
    const parsedSub = parseAntigravityTranscript(subTranscript, {
      conversationId: subId,
      mtimeMs: Date.parse('2026-12-13T11:35:34Z'),
      hasLiveSummary: false,
    })
    assert.equal(parsedSub.isSubagent, true)
    assert.equal(parsedSub.parentConversationId, parentId)

    // 2. Offline loadAntigravityIdeSessions (no live RPC) completely filters out the subagent while keeping main session
    const subLogs = join(brainDir, subId, '.system_generated', 'logs')
    const mainLogs = join(brainDir, parentId, '.system_generated', 'logs')
    await mkdir(subLogs, { recursive: true })
    await mkdir(mainLogs, { recursive: true })
    await writeFile(join(subLogs, 'transcript.jsonl'), `${subTranscript}\n`, 'utf8')
    await writeFile(
      join(mainLogs, 'transcript.jsonl'),
      [
        JSON.stringify({
          step_index: 0,
          type: 'SYSTEM_MESSAGE',
          status: 'DONE',
          created_at: '2026-12-13T11:00:00Z',
          content: '<SYSTEM_MESSAGE>\nSessionStart hook without sender\n</SYSTEM_MESSAGE>',
        }),
        JSON.stringify({
          step_index: 1,
          type: 'USER_INPUT',
          status: 'DONE',
          created_at: '2026-12-13T11:00:01Z',
          content: '<USER_REQUEST>主会话正常提问</USER_REQUEST>',
        }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-12-13T11:00:10Z',
          content: '主会话正常回复。',
        }),
      ].join('\n'),
      'utf8',
    )

    const sessions = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      now: Date.parse('2026-12-13T11:36:00Z'),
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: null,
      fastScanImpl: null,
    })
    assert.equal(sessions.length, 1, 'offline loader must exclude hook-prefixed subagent and keep hook-prefixed main session')
    assert.equal(sessions[0].rawId, parentId)
    assert.equal(sessions[0].isSubagent, undefined)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

test('v1.0.5 broadcastWebPush emits concise audit log line when pushing to subscribed devices', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v105-pushlog-'))
  let hub = null
  const logs = []
  const origLog = console.log
  const prevSilence = process.env.DSH_SILENCE_PUSH_LOG
  delete process.env.DSH_SILENCE_PUSH_LOG
  console.log = (...args) => logs.push(args.join(' '))
  try {
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      apnsSender: async () => ({ ok: true, statusCode: 200 }),
      apnsConfig: { configured: true, bundleId: 'vip.agentrun.pocketagents.shell' },
    })
    await hub.init()
    hub.addApnsDevice({
      deviceToken: 'a'.repeat(64),
      deviceName: 'Test iPhone',
      apnsEnv: 'sandbox',
    })
    await hub.broadcastWebPush({
      title: '✅ 测试会话',
      body: '敏感正文不应打印进日志 SECRET_TOKEN_12345',
      tag: 'session-agy-ide:main-1',
      data: {
        type: 'completed',
        hostId: 'ccdemacbook-air',
        agentId: 'agy-ide:c36d1f74-2805-4400-ac80-7f1bce255cfd',
      },
    })
    const pushLine = logs.find(l => l.startsWith('[push] '))
    assert.ok(pushLine, 'should emit [push] audit log line')
    assert.match(pushLine, /type=completed/)
    assert.match(pushLine, /sent=1\/1/)
    assert.match(pushLine, /apns=1\/1/)
    assert.match(pushLine, /host=ccdemacbook-air/)
    assert.match(pushLine, /agent=agy-ide:c36d1f74-2805-/)
    assert.doesNotMatch(pushLine, /SECRET_TOKEN_12345/, 'body content must never leak into push audit logs')
  } finally {
    await hub?.flushPersist?.()
    console.log = origLog
    if (prevSilence !== undefined) process.env.DSH_SILENCE_PUSH_LOG = prevSilence
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})
