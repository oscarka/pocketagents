import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { HubCore } from '../../hub/hub-core.js'
import {
  buildApnsCollapseId,
  resetApnsJwtCache,
  resolveApnsConfig,
  sendApnsNotification,
} from '../../hub/apns-push.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

test('v1.0.6 parser pollution guard: grep/read_file output containing subagent/SYSTEM_MESSAGE/Task strings MUST NOT poison pendingBackgroundTaskIds or swallow completion push', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v106-pollution-'))
  let hub = null
  try {
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      completionPushDebounceMs: 40,
    })
    await hub.init()

    const convId = 'e5b8d936-1111-2222-3333-444455556666'
    const t0 = Date.parse('2026-12-13T13:17:43Z')

    const runningLines = [
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>好的</USER_REQUEST>',
      }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 2000).toISOString(),
        tool_calls: [
          { name: 'run_command', args: { CommandLine: '"grep -rn Created the following subagent dsh-feishu/test/"' } },
          { name: 'read_file', args: { Path: '"/repo/dsh-feishu/lib/antigravity/transcript-parser.js"' } },
        ],
      }),
      // Exact 21:18 grep output that caused the real 21:50 missed push!
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 5000).toISOString(),
        content: [
          'Created At: 2026-12-13T21:17:48+08:00',
          'Completed At: 2026-12-13T21:17:48+08:00',
          'Command exited with code 0.',
          '',
          'Command output:',
          'dsh-feishu/test/hub-and-migration.test.js:6641: content: \'Created the following subagent:\\n{\\n "conversationId": "subagent-uuid-1111"\\n}\',',
          'dsh-feishu/test/subtask-push-suppression-v105.test.js:83: <SYSTEM_MESSAGE> sender=fake-conv/task-3 content=Background command is still running after 210s </SYSTEM_MESSAGE>',
        ].join('\n'),
      }),
      // Reading source/test files with unanchored manage_task / SYSTEM_MESSAGE patterns
      JSON.stringify({
        step_index: 4,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 8000).toISOString(),
        content: [
          'Created At: 2026-12-13T21:17:51+08:00',
          'Completed At: 2026-12-13T21:17:51+08:00',
          'Showing lines 1-40 of 200',
          '10: <SYSTEM_MESSAGE>',
          '11: [Message] sender=fake-conv/task-99 content=still running after 210s',
          '12: </SYSTEM_MESSAGE>',
          '20: Task: fake-conv/task-77',
          '21: Status: RUNNING',
        ].join('\n'),
      }),
    ]

    const pRunning = parseAntigravityTranscript(runningLines.join('\n'), {
      conversationId: convId,
      mtimeMs: t0 + 8000,
      now: t0 + 10_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_RUNNING',
      liveLastModifiedMs: t0 + 8000,
    })
    assert.equal(pRunning.status, 'running')
    assert.equal(pRunning.hasActiveBackgroundTask, false, 'grep/read_file output must NEVER add fake pendingBackgroundTaskIds')

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: { tasks: [pRunning], approvals: [] },
    })

    // Final conclusion arrives -> must immediately classify as idle/conclusion and push!
    const doneLines = [
      ...runningLines,
      JSON.stringify({
        step_index: 5,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 20_000).toISOString(),
        content: '已全部改完、测试通过并发布上线为 v1.0.6。',
      }),
    ]
    const pDone = parseAntigravityTranscript(doneLines.join('\n'), {
      conversationId: convId,
      mtimeMs: t0 + 20_000,
      now: t0 + 22_000,
      hasLiveSummary: true,
      liveStatus: 'CASCADE_RUN_STATUS_IDLE',
      liveLastModifiedMs: t0 + 20_000,
    })
    assert.equal(pDone.status, 'idle')
    assert.equal(pDone.turnState, 'conclusion')
    assert.equal(pDone.isMidTurn, false)
    assert.equal(pDone.hasActiveBackgroundTask, false)
    assert.ok(pDone.lastConclusionAt >= t0 + 20_000)

    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: { tasks: [pDone], approvals: [] },
    })
    await sleep(80)
    assert.equal(hub.pushHistory.length, 1, 'clean final conclusion after grep/read_file must fire completion push')
    assert.equal(hub.pushHistory[0].data.type, 'completed')
    assert.equal(hub.pushHistory[0].data.turnKey, 'c5')
  } finally {
    await hub?.flushPersist?.()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

test('v1.0.6 stale orphaned background command (>15 min without refresh) does not deadlock later final conclusion', () => {
  const convId = 'e5b8d936-dead-beef-0000-111122223333'
  const t0 = Date.parse('2026-12-13T10:00:00Z')
  const lines = [
    JSON.stringify({
      step_index: 1,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: new Date(t0).toISOString(),
      content: '<USER_REQUEST>启动服务并验证</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 2,
      type: 'GENERIC',
      status: 'RUNNING',
      created_at: new Date(t0 + 2000).toISOString(),
      content: `Created At: 2026-12-13T18:00:02+08:00\nTool is running as a background task with task id: ${convId}/task-orphan`,
    }),
    // 20 minutes later, no completion SYSTEM_MESSAGE ever arrived for task-orphan,
    // and model writes its final answer:
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t0 + 20 * 60_000).toISOString(),
      content: '全部验证已完成。',
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(lines, {
    conversationId: convId,
    mtimeMs: t0 + 20 * 60_000,
    now: t0 + 36 * 60_000,
    hasLiveSummary: true,
    liveStatus: 'CASCADE_RUN_STATUS_IDLE',
    liveLastModifiedMs: t0 + 20 * 60_000,
  })
  assert.equal(parsed.status, 'idle')
  assert.equal(parsed.turnState, 'conclusion', 'stale >15m orphaned bg task must not lock lastResponseWasInterimWaiting forever')
  assert.equal(parsed.isMidTurn, false)
})

test('v1.0.6 transient ERROR_MESSAGE is cleared when execution resumes via silent tools (read_file) and GENERIC results', () => {
  const convId = 'c36d1f74-2805-4400-ac80-7f1bce255cfd'
  const t0 = Date.parse('2026-12-13T16:20:00Z')
  const baseWithErr = [
    JSON.stringify({
      step_index: 1,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: new Date(t0).toISOString(),
      content: '<USER_REQUEST>启动二期测试</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 2,
      type: 'ERROR_MESSAGE',
      status: 'DONE',
      created_at: new Date(t0 + 10_000).toISOString(),
      content: 'API error (attempt 2): request failed: streamGenerateContent: EOF',
    }),
  ]

  // Empty PLANNER_RESPONSE with status=ERROR must NOT erase the active error notice
  const stillErrLines = [
    ...baseWithErr,
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      status: 'ERROR',
      created_at: new Date(t0 + 12_000).toISOString(),
      content: '',
    }),
  ]
  const pStillErr = parseAntigravityTranscript(stillErrLines.join('\n'), {
    conversationId: convId,
    mtimeMs: t0 + 12_000,
    now: t0 + 35_000,
  })
  assert.equal(pStillErr.turnState, 'interrupted')
  assert.match(pStillErr.lastError || '', /EOF/)

  // Model retries and calls silent read_file + receives GENERIC result -> trailingError MUST be cleared!
  const recoveredLines = [
    ...baseWithErr,
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t0 + 20_000).toISOString(),
      thinking: 'Inspecting benchmark results.',
      tool_calls: [{ name: 'read_file', args: { Path: '"/tmp/results.json"' } }],
    }),
    JSON.stringify({
      step_index: 4,
      type: 'GENERIC',
      status: 'DONE',
      created_at: new Date(t0 + 22_000).toISOString(),
      content: 'Created At: 2026-12-14T00:20:22+08:00\nCompleted At: 2026-12-14T00:20:22+08:00\nShowing lines 1-10 of 10\n1: {"pass":true}',
    }),
  ]
  const pRecovered = parseAntigravityTranscript(recoveredLines.join('\n'), {
    conversationId: convId,
    mtimeMs: t0 + 22_000,
    now: t0 + 45_000,
  })
  assert.equal(pRecovered.lastError, undefined, 'recovered silent tool execution must clear prior transient ERROR_MESSAGE')
  assert.equal(pRecovered.status, 'running')
  assert.equal(pRecovered.turnState, 'running')
})

test('v1.0.6 HubCore pushes debounced failure alerts for terminal interrupted turns, cancels on retry recovery, and skips startup history & subagents', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pa-v106-interrupted-push-'))
  let hub = null
  try {
    hub = new HubCore({
      stateFile: join(root, 'hub-state.json'),
      completionPushDebounceMs: 70,
    })
    await hub.init()

    const t0 = Date.now()

    // 1) Initial heartbeat with historical interrupted session + active running session + running subagent -> ZERO pushes
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:old-interrupted',
            harness: 'antigravity-ide',
            title: '历史中断会话',
            status: 'idle',
            turnState: 'interrupted',
            lastStepIndex: 4,
            lastInterruptedAt: t0 - 3600_000,
            lastError: '⚠️ 执行中断：旧报错',
            transcript: [{ role: 'user', text: '旧任务' }],
          },
          {
            id: 'agy-ide:main-err',
            harness: 'antigravity-ide',
            title: '模型额度测试',
            status: 'running',
            turnState: 'running',
            isMidTurn: true,
            lastStepIndex: 10,
            transcript: [{ role: 'user', text: '继续生成' }],
          },
          {
            id: 'agy-ide:sub-err',
            harness: 'antigravity-ide',
            isSubagent: true,
            parentConversationId: 'main-err',
            title: 'Subagent',
            status: 'running',
            turnState: 'running',
            transcript: [{ role: 'user', text: 'sub' }],
          },
        ],
        approvals: [],
      },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 0, 'startup historical interrupted session must never trigger push')

    // 2) Brief flicker to interrupted then recovers to running within 70ms -> failure push MUST be cancelled!
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:main-err',
            harness: 'antigravity-ide',
            title: '模型额度测试',
            status: 'idle',
            turnState: 'interrupted',
            isMidTurn: false,
            lastStepIndex: 11,
            lastInterruptedAt: t0 + 100,
            lastError: '⚠️ 执行中断：transient EOF',
            lastOutput: '⚠️ 执行中断：transient EOF',
            transcript: [{ role: 'user', text: '继续生成' }],
          },
          {
            id: 'agy-ide:sub-err',
            harness: 'antigravity-ide',
            isSubagent: true,
            parentConversationId: 'main-err',
            title: 'Subagent',
            status: 'idle',
            turnState: 'interrupted',
            lastStepIndex: 3,
            lastInterruptedAt: t0 + 100,
            lastError: '⚠️ 执行中断：subagent error',
            transcript: [{ role: 'user', text: 'sub' }],
          },
        ],
        approvals: [],
      },
    })
    assert.equal(hub.pendingFailurePushTimers.size, 1)
    await sleep(25)
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:main-err',
            harness: 'antigravity-ide',
            title: '模型额度测试',
            status: 'running',
            turnState: 'running',
            isMidTurn: true,
            lastStepIndex: 12,
            transcript: [{ role: 'user', text: '继续生成' }],
          },
        ],
        approvals: [],
      },
    })
    assert.equal(hub.pendingFailurePushTimers.size, 0, 'resuming running must cancel pending failure push')
    await sleep(100)
    assert.equal(hub.pushHistory.length, 0, 'recovered transient error & subagent error must produce ZERO pushes')

    // 3) Genuine terminal quota exhaustion -> stays interrupted past 70ms debounce -> fires EXACTLY ONE ⚠️ failed push!
    const quotaTask = {
      id: 'agy-ide:main-err',
      harness: 'antigravity-ide',
      title: '模型额度测试',
      status: 'idle',
      turnState: 'interrupted',
      isMidTurn: false,
      lastStepIndex: 13,
      lastInterruptedAt: t0 + 500,
      updatedAt: t0 + 500,
      lastError: '⚠️ 当前模型额度已用完（请切换底部模型后重试）：Quota exhausted',
      lastOutput: '⚠️ 当前模型额度已用完（请切换底部模型后重试）：Quota exhausted',
      transcript: [{ role: 'user', text: '继续生成' }],
    }
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: { tasks: [quotaTask], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 1, 'terminal interrupted turn must fire exactly one failed push')
    assert.equal(hub.pushHistory[0].data.type, 'failed')
    assert.equal(hub.pushHistory[0].data.turnKey, 'f13')
    assert.match(hub.pushHistory[0].title, /^⚠️ /)
    assert.match(hub.pushHistory[0].body, /当前模型额度已用完/)
    assert.equal(hub.getFullState().sessionReadState['agy-ide:main-err']?.unread, true)

    // Repeat identical heartbeat must NEVER duplicate failure push
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: { tasks: [quotaTask], approvals: [] },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 1)

    // 4) Fast idle (conclusion) -> idle (interrupted) transition (e.g., immediate ACP quota failure) also pushes once
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:fast-quota',
            harness: 'antigravity-ide',
            title: '食梦貘blender',
            status: 'idle',
            turnState: 'conclusion',
            isMidTurn: false,
            lastStepIndex: 20,
            lastConclusionAt: t0 - 60_000,
            lastOutput: '上一轮完成',
            transcript: [{ role: 'user', text: '旧问题' }],
          },
        ],
        approvals: [],
      },
    })
    hub.handleHeartbeat({
      hostId: 'air',
      hostName: 'ccdeMacBook-Air.local',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:fast-quota',
            harness: 'antigravity-ide',
            title: '食梦貘blender',
            status: 'idle',
            turnState: 'interrupted',
            isMidTurn: false,
            lastStepIndex: 21,
            lastInterruptedAt: t0 + 900,
            updatedAt: t0 + 900,
            lastError: '⚠️ 当前模型额度已用完（请切换底部模型后重试）：RESOURCE_EXHAUSTED',
            lastOutput: '⚠️ 当前模型额度已用完（请切换底部模型后重试）：RESOURCE_EXHAUSTED',
            transcript: [{ role: 'user', text: '继续' }],
          },
        ],
        approvals: [],
      },
    })
    await sleep(100)
    assert.equal(hub.pushHistory.length, 2, 'fast idle->interrupted quota error must fire failed push')
    assert.equal(hub.pushHistory[1].data.type, 'failed')
    assert.equal(hub.pushHistory[1].data.turnKey, 'f21')
  } finally {
    await hub?.flushPersist?.()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

test('v1.0.6 APNs collapseId stays <=64 UTF-8 bytes and separates distinct turns/approvals within the same session', async () => {
  const longTag = 'session-agy-ide:37981981-d249-4b76-832e-f711bdbf7c7c'

  const c1 = buildApnsCollapseId({ tag: longTag, data: { type: 'completed', turnKey: 'c9649' } })
  const c2 = buildApnsCollapseId({ tag: longTag, data: { type: 'completed', turnKey: 'c9680' } })
  const f1 = buildApnsCollapseId({ tag: longTag, data: { type: 'failed', turnKey: 'f9681' } })
  const a1 = buildApnsCollapseId({ tag: longTag, data: { type: 'approval', code: 'AGY-379819-9500' } })
  const a2 = buildApnsCollapseId({ tag: longTag, data: { type: 'approval', code: 'AGY-379819-9574' } })
  const legacy = buildApnsCollapseId({ tag: 't1' })

  assert.notEqual(c1, c2, 'distinct completed turns in same session must not overwrite each other')
  assert.notEqual(c2, f1, 'failed turn must not overwrite completed turn')
  assert.notEqual(a1, a2, 'distinct approvals in same session must not overwrite each other')
  assert.equal(legacy, 't1', 'legacy tag without turnKey/code stays unchanged')

  for (const id of [c1, c2, f1, a1, a2]) {
    assert.ok(Buffer.byteLength(id, 'utf8') <= 64, `collapseId exceeds 64 bytes: ${id} (${Buffer.byteLength(id, 'utf8')}B)`)
  }
  assert.ok(c1.endsWith(':c9649'))
  assert.ok(c2.endsWith(':c9680'))
  assert.ok(f1.endsWith(':f9681'))
  assert.ok(a1.endsWith(':AGY-379819-9500'))

  // Verify sendApnsNotification transmits the per-turn apns-collapse-id header over HTTP/2
  resetApnsJwtCache()
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const cfg = resolveApnsConfig({
    keyId: 'ABCD123456',
    teamId: 'TEAM123456',
    bundleId: 'vip.agentrun.pocketagents.shell',
    privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  })

  const capturedCollapseIds = []
  const mockConnect = () => {
    const client = new EventEmitter()
    client.close = () => {}
    client.request = headers => {
      capturedCollapseIds.push(headers['apns-collapse-id'])
      const req = new EventEmitter()
      req.setEncoding = () => {}
      req.end = () => {
        setImmediate(() => {
          req.emit('response', { ':status': 200, 'apns-id': 'apns-ok-1' })
          req.emit('end')
        })
      }
      return req
    }
    return client
  }

  await sendApnsNotification(
    { deviceToken: 'a'.repeat(64), apnsEnv: 'sandbox' },
    { title: '✅ Turn 1', body: 'Done 1', tag: longTag, data: { type: 'completed', turnKey: 'c101' } },
    { apnsConfig: cfg, http2Connect: mockConnect },
  )
  await sendApnsNotification(
    { deviceToken: 'a'.repeat(64), apnsEnv: 'sandbox' },
    { title: '✅ Turn 2', body: 'Done 2', tag: longTag, data: { type: 'completed', turnKey: 'c108' } },
    { apnsConfig: cfg, http2Connect: mockConnect },
  )
  assert.equal(capturedCollapseIds.length, 2)
  assert.notEqual(capturedCollapseIds[0], capturedCollapseIds[1])
  assert.ok(capturedCollapseIds[0].endsWith(':c101'))
  assert.ok(capturedCollapseIds[1].endsWith(':c108'))
})
