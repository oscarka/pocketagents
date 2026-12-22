import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FeishuBridge } from '../lib/bridge.js'
import { HubAgent } from '../lib/hub-agent.js'
import { buildDshAcpPatchFile, DshAcpRunner } from '../lib/harnesses/dsh-acp-adapter.js'
import { buildDshHeadlessPatchFile, buildDshUserQuestionBridgeJs } from '../lib/harnesses/dsh-headless-adapter.js'
import {
  extractPendingDshInteractionFromEvents,
  readPendingDshInteractionResponses,
  readPendingDshInteractions,
  upsertPendingDshInteraction,
} from '../lib/workspace-ops.js'
import { parseAntigravityTranscript } from '../lib/antigravity-ide.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { buildApnsPayload } from '../../hub/apns-push.js'
import { buildSandboxedHtmlSrcdoc } from '../../hub/web/src/utils/html-sandbox.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'

function createMockAcpProc() {
  const proc = new EventEmitter()
  proc.stdin = new PassThrough()
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  proc.killed = false
  proc.kill = () => {
    if (proc.killed) return
    proc.killed = true
    proc.emit('exit', 0)
  }
  let buf = ''
  proc.stdin.on('data', chunk => {
    buf += String(chunk)
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      if (msg.method === 'initialize') {
        proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } })}\n`)
      } else if (msg.method === 'session/new') {
        proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'acp-q-sess-1', configOptions: [] } })}\n`)
      }
    }
  })
  return proc
}

test('DSH question reliability 1: ACP & Headless patches mount tool-ask-user + user-questions bridge, and DshAcpRunner surfaces & resolves live questions', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-q-acp-'))
  try {
    const acpPatchPath = buildDshAcpPatchFile(tmp)
    const headlessPatchPath = buildDshHeadlessPatchFile(tmp)
    const acpPatch = await readFile(acpPatchPath, 'utf8')
    const headlessPatch = await readFile(headlessPatchPath, 'utf8')

    assert.match(acpPatch, /name: "@deepseek-ai\/dsh-tool-ask-user"/)
    assert.match(acpPatch, /mode: timed[\s\S]*timeout: -1/)
    assert.match(acpPatch, /- id: user-questions[\s\S]*disabled: !!js /)
    assert.match(headlessPatch, /name: "@deepseek-ai\/dsh-tool-ask-user"/)
    assert.match(headlessPatch, /- id: user-questions[\s\S]*disabled: !!js /)

    // Verify generated bridge JS compiles cleanly and returns false (keeping user-questions enabled)
    const bridgeJs = buildDshUserQuestionBridgeJs('dsh-acp')
    let registeredHandler = null
    const fakeCtx = {
      on(evt, fn) {
        if (evt === 'user-questions/request') registeredHandler = fn
      },
    }
    const prevGuard = globalThis.__dshRemoteQuestionBridgeInstalled
    delete globalThis.__dshRemoteQuestionBridgeInstalled
    let disabledResult
    try {
      disabledResult = new Function('ctx', `return (${bridgeJs})`)(fakeCtx)
    } finally {
      if (prevGuard === undefined) delete globalThis.__dshRemoteQuestionBridgeInstalled
      else globalThis.__dshRemoteQuestionBridgeInstalled = prevGuard
    }
    assert.equal(disabledResult, false, 'user-questions entry must remain enabled')
    assert.equal(typeof registeredHandler, 'function', 'must register user-questions/request listener')

    // Verify DshAcpRunner ingests [dsh-acp-question] from stderr and writes IPC response on resolveApproval
    let mockProc = null
    const requestedApprovals = []
    const runner = new DshAcpRunner({
      dshHome: tmp,
      binaryPath: '/fake/dsh',
      spawnImpl: () => {
        mockProc = createMockAcpProc()
        return mockProc
      },
      onApprovalRequested: app => requestedApprovals.push(app),
    })

    const turnRes = await runner.runTurn({
      isNew: true,
      text: '帮我选架构方案',
      cwd: tmp,
    })
    assert.equal(turnRes.ok, true)

    const emittedQuestion = {
      code: 'DSHACP-Q-QSESS1-CALL99',
      kind: 'question',
      harness: 'dsh',
      engine: 'dsh-acp',
      bridgeLive: true,
      agentId: 'acp-q-sess-1',
      callId: 'call-99',
      toolName: 'ask_user_question',
      promptTitle: '数据库选哪个？',
      reason: '数据库选哪个？ (Postgres / SQLite)',
      questions: [
        {
          id: 'db',
          header: '数据库',
          question: '数据库选哪个？',
          multiSelect: false,
          options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }],
        },
      ],
      createdAt: Date.now(),
    }
    mockProc.stderr.write(`[dsh-acp-question]${JSON.stringify(emittedQuestion)}\n`)
    await new Promise(r => setTimeout(r, 30))

    assert.equal(requestedApprovals.length, 1)
    assert.equal(requestedApprovals[0].code, 'DSHACP-Q-QSESS1-CALL99')
    assert.equal(requestedApprovals[0].kind, 'question')
    assert.equal(runner.hasPendingApproval('DSHACP-Q-QSESS1-CALL99'), true)

    // HubAgent Channel 1 must route DSHACP question directly to DshAcpRunner.resolveApproval
    const hubAgent = new HubAgent({
      config: { dshHome: tmp, hostId: 'test-host', hostName: 'Test Host', hubUrl: 'https://hub.example' },
      bridge: { executeHubCommand: async () => ({ ok: false }), getSnapshotState: () => ({ tasks: [], approvals: [] }) },
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    hubAgent.dshAcpRunner = runner
    hubAgent.dshHeadlessRunner = runner
    hubAgent.recentDshApprovals.set('DSHACP-Q-QSESS1-CALL99', { session: null, approval: requestedApprovals[0] })

    const cmdRes = await hubAgent.handleHubCommand({
      type: 'approve',
      code: 'DSHACP-Q-QSESS1-CALL99',
      agentId: 'acp-q-sess-1',
      answers: [{ id: 'db', selected: ['Postgres'] }],
      questions: emittedQuestion.questions,
    })
    assert.equal(cmdRes.ok, true)
    assert.equal(cmdRes.engine, 'dsh-acp')
    assert.equal(runner.hasPendingApproval('DSHACP-Q-QSESS1-CALL99'), false)

    const ipcResponses = await readPendingDshInteractionResponses(tmp)
    assert.equal(ipcResponses.length, 1)
    assert.equal(ipcResponses[0].code, 'DSHACP-Q-QSESS1-CALL99')
    assert.deepEqual(ipcResponses[0].answers, [{ id: 'db', selected: ['Postgres'] }])

    runner.shutdown()
    hubAgent.stop()
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('DSH question reliability 2: bridge.onUserQuestion preserves agentId/intent.callId, keeps 24h TTL, and settles cleanly on abort/skip/desktop cancel', async () => {
  const bridge = new FeishuBridge({
    config: { hostId: 'h1', hostName: 'Mac', approvalTtlSeconds: 300 },
    agents: { list: () => [], get: () => undefined },
    transport: null,
  })

  // 1. Plan-review carries callId inside questions[0].intent.callId, and agentId may be passed directly
  const ac = new AbortController()
  const pPlan = bridge.onUserQuestion(
    {
      agentId: 'session-plan-999',
      signal: ac.signal,
      questions: [
        {
          id: 'plan-review',
          header: 'Plan review',
          question: 'Approve this plan and leave plan mode?',
          detail: '# Plan\n1. Step one',
          options: [{ label: 'Approve' }, { label: 'Keep planning' }],
          intent: { kind: 'plan-review', approve: 'Approve', callId: 'call-plan-real-42' },
        },
      ],
    },
    () => Promise.reject(Object.assign(new Error('no provider'), { name: 'UserQuestionError', code: 'NO_PROVIDER' })),
  )
  // NO_PROVIDER from desktop next() must NOT prematurely reject — card must remain open for mobile
  await new Promise(r => setTimeout(r, 20))
  const snap = bridge.getSnapshotState()
  assert.equal(snap.approvals.length, 1)
  assert.equal(snap.approvals[0].agentId, 'session-plan-999')
  assert.equal(snap.approvals[0].callId, 'call-plan-real-42')
  assert.ok(snap.approvals[0].expiresAt - snap.approvals[0].createdAt >= 3600 * 1000, 'question TTL must be >= 1h (24h default), never 5min')

  // Abort must reject with UserQuestionError(ASK_ABORTED) rather than resolving string "unavailable"
  ac.abort()
  await assert.rejects(pPlan, err => err?.name === 'UserQuestionError' && err?.code === 'ASK_ABORTED')

  // 2. Skip on ask_user_question resolves with empty selected per question (DSH spec), never [] or TypeError
  const pSkip = bridge.onUserQuestion(
    {
      agentId: 'session-skip-1',
      callId: 'call-skip-1',
      questions: [
        { id: 'q_a', question: '选A还是B？', options: [{ label: 'A' }, { label: 'B' }] },
        { id: 'q_b', question: '是否开启缓存？', options: [{ label: '是' }, { label: '否' }] },
      ],
    },
    () => new Promise(() => {}),
  )
  const skipCode = bridge.getSnapshotState().approvals[0].code
  await bridge.executeHubCommand({ type: 'approval', code: skipCode, allow: false, agentId: 'session-skip-1' })
  const skipRes = await pSkip
  assert.deepEqual(skipRes, {
    answers: [
      { id: 'q_a', selected: [] },
      { id: 'q_b', selected: [] },
    ],
  })

  // 3. Desktop UI explicit ASK_CANCELLED propagates and cleans pending card
  const pDesktopCancel = bridge.onUserQuestion(
    {
      agentId: 'session-cancel-1',
      callId: 'call-cancel-1',
      questions: [{ id: 'q1', question: '继续吗？', options: [{ label: '继续' }] }],
    },
    () => Promise.reject(Object.assign(new Error('user cancelled'), { name: 'UserQuestionError', code: 'ASK_CANCELLED' })),
  )
  await assert.rejects(pDesktopCancel, err => err?.code === 'ASK_CANCELLED')
  assert.equal(bridge.getSnapshotState().approvals.length, 0)

  await bridge.dispose()
})

test('DSH question reliability 3: disk parser supports PTC tool/ptc-dispatch*, preserves continued across normal user chat, and keeps lockless open up to 4h', () => {
  // 1. PTC open question via tool/ptc-dispatch-start
  const ptcOpenEvents = [
    { type: 'user/message', data: { content: [{ type: 'text', text: '跑一下方案' }] } },
    {
      type: 'tool/ptc-dispatch-start',
      time: 1000,
      data: {
        subCallId: 'ptc-sub-77',
        name: 'ask_user_question',
        arguments: {
          questions: [
            { id: 'env', header: '环境', question: '部署到哪个环境？', options: [{ label: 'Staging' }, { label: 'Prod' }] },
          ],
        },
      },
    },
  ]
  const openPtc = extractPendingDshInteractionFromEvents(ptcOpenEvents, {
    sessionId: 'sess-ptc-1',
    hasLock: false,
    ageMs: 30 * 60_000, // 30 minutes (> old 15m cutoff, < new 4h cutoff)
  })
  assert.ok(openPtc, 'PTC tool/ptc-dispatch-start must surface even after 30min without session.lock')
  assert.equal(openPtc.kind, 'question')
  assert.equal(openPtc.callId, 'ptc-sub-77')
  assert.equal(openPtc.questions[0].id, 'env')

  // 2. PTC continued question via tool/ptc-dispatch with {"pending":true} survives a normal user chat turn
  const ptcContinuedEvents = [
    ...ptcOpenEvents,
    {
      type: 'tool/ptc-dispatch',
      time: 2000,
      data: {
        subCallId: 'ptc-sub-77',
        name: 'ask_user_question',
        isError: false,
        arguments: ptcOpenEvents[1].data.arguments,
        content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'ptc-sub-77' }) }],
      },
    },
    {
      type: 'user/message',
      time: 3000,
      data: {
        source: { kind: 'user' },
        content: [{ type: 'text', text: '顺便先帮我看下 README' }],
      },
    },
  ]
  const stillContinued = extractPendingDshInteractionFromEvents(ptcContinuedEvents, {
    sessionId: 'sess-ptc-1',
    hasLock: false,
    ageMs: 60 * 60_000,
  })
  assert.ok(stillContinued, 'continued question must NOT be cleared by an ordinary user message')
  assert.equal(stillContinued.questionState, 'continued')

  // 3. Explicit user-question-reply clears the continued PTC question
  const afterReply = extractPendingDshInteractionFromEvents(
    [
      ...ptcContinuedEvents,
      {
        type: 'user/message',
        time: 4000,
        data: {
          source: { kind: 'user-question-reply', callId: 'ptc-sub-77', outcome: 'answered' },
          content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'env', selected: ['Staging'] }] }) }],
        },
      },
    ],
    { sessionId: 'sess-ptc-1' },
  )
  assert.equal(afterReply, null)
})

test('Antigravity question reliability 4: parallel tool GENERIC line after ask_question does not drop question popup (with or without liveSummary)', () => {
  const jsonl = [
    JSON.stringify({
      step_index: 0,
      type: 'USER_INPUT',
      created_at: '2026-12-21T10:00:00Z',
      content: '帮我规划发布节奏',
    }),
    JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-21T10:00:05Z',
      content: '请先确认一下发布渠道：',
      tool_calls: [
        { id: 'call_focus', name: 'update_focus', arguments: { focus: 'Waiting for channel selection' } },
        {
          id: 'call_ask',
          name: 'ask_question',
          arguments: {
            questions: [
              { question: '先发哪个平台？', options: ['(Recommended) B站', 'YouTube'] },
            ],
          },
        },
      ],
    }),
    // Sibling tool `update_focus` completed immediately and wrote a trailing GENERIC step
    JSON.stringify({
      step_index: 2,
      type: 'GENERIC',
      created_at: '2026-12-21T10:00:06Z',
      content: 'OK',
    }),
  ].join('\n')

  // Case A: Live summary has a bare waitingStep (without embedded requestedInteraction.askQuestion)
  const withLive = parseAntigravityTranscript(jsonl, {
    conversationId: 'conv-par-q1',
    now: Date.parse('2026-12-21T10:25:00Z'), // 25 min later — still alive because LS confirms waiting
    hasLiveSummary: true,
    liveWaitingSteps: [{ stepIndex: 3, step: { status: 'CORTEX_STEP_STATUS_WAITING' } }],
  })
  assert.equal(withLive.pendingApproval?.kind, 'question')
  assert.equal(withLive.pendingApproval?.toolName, 'ask_question')
  assert.equal(withLive.pendingApproval?.questions?.length, 1)
  assert.equal(withLive.pendingApproval?.questions?.[0]?.question, '先发哪个平台？')

  // Case B: Offline fallback (!hasLiveSummary) when only 1 of 2 parallel tools completed
  const withoutLive = parseAntigravityTranscript(jsonl, {
    conversationId: 'conv-par-q1',
    now: Date.parse('2026-12-21T10:25:00Z'),
    hasLiveSummary: false,
  })
  assert.equal(withoutLive.pendingApproval?.kind, 'question')
  assert.equal(withoutLive.pendingApproval?.questions?.[0]?.options?.length, 2)

  // Case C: Once the 2nd parallel tool (ask_question itself) also completes, question popup clears
  const afterBothDone = parseAntigravityTranscript(
    `${jsonl}\n${JSON.stringify({ step_index: 3, type: 'GENERIC', created_at: '2026-12-21T10:01:00Z', content: 'User answered: B站' })}`,
    {
      conversationId: 'conv-par-q1',
      now: Date.parse('2026-12-21T10:02:00Z'),
      hasLiveSummary: false,
    },
  )
  assert.equal(afterBothDone.pendingApproval, null)
})

test('Web UI & Push reliability 5: push-service ships compact questions, session-store prioritizes question + falls back to task.pendingApproval, and chat-stage-renderer re-renders on question hydration', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-q-push-'))
  try {
    // 1. HubCore push payload includes compact questions for instant 0ms mobile render
    const hub = new HubCore({ stateFile: join(tmp, 'hub-state.json') })
    await hub.init()
    const pushedPayloads = []
    hub.broadcastWebPush = async payload => {
      pushedPayloads.push(payload)
    }
    hub.handleHeartbeat({
      hostId: 'mac-1',
      hostName: 'Mac',
      bridgeState: {
        tasks: [
          {
            id: 'sess-q-push',
            title: '选型讨论',
            status: 'approval',
            turnState: 'approval',
            pendingApproval: {
              code: 'DSHQ-111',
              kind: 'question',
              agentId: 'sess-q-push',
              toolName: 'ask_user_question',
              promptTitle: '选哪个方案？',
              questions: [
                { id: 'q1', question: '选哪个方案？', options: [{ label: '方案A' }, { label: '方案B' }] },
              ],
            },
          },
        ],
        approvals: [
          {
            code: 'DSHQ-111',
            kind: 'question',
            agentId: 'sess-q-push',
            toolName: 'ask_user_question',
            promptTitle: '选哪个方案？',
            questions: [
              { id: 'q1', question: '选哪个方案？', options: [{ label: '方案A' }, { label: '方案B' }] },
            ],
          },
        ],
      },
    })
    assert.equal(pushedPayloads.length, 1)
    assert.equal(pushedPayloads[0].data.kind, 'question')
    assert.equal(pushedPayloads[0].data.questions.length, 1)
    assert.equal(pushedPayloads[0].data.questions[0].options[0].label, '方案A')

    // 2. session-store prioritizes question over concurrent command approval for same agentId AND falls back to task.pendingApproval
    const store = createSessionStore({
      now: () => 10_000,
      isHostLiveOnline: () => true,
    })
    store.setHubState({
      stateSeq: 5,
      hosts: [
        {
          hostId: 'mac-1',
          hostName: 'Mac',
          online: true,
          bridgeState: {
            tasks: [
              { id: 'sess-dual', title: '双待处理', status: 'approval', transcript: [] },
              {
                id: 'sess-fallback',
                title: '兜底任务卡',
                status: 'approval',
                transcript: [],
                pendingApproval: {
                  code: 'DSHQ-FB-1',
                  kind: 'question',
                  agentId: 'sess-fallback',
                  promptTitle: '兜底选择题',
                  questions: [{ id: 'fb1', question: '兜底选择题', options: [{ label: '好' }] }],
                },
              },
            ],
            approvals: [
              // Command approval appears FIRST in array, question appears SECOND
              { code: 'DSHA-CMD-1', kind: 'approval', agentId: 'sess-dual', toolName: 'bash', reason: 'ls' },
              {
                code: 'DSHQ-Q-2',
                kind: 'question',
                agentId: 'sess-dual',
                toolName: 'ask_user_question',
                promptTitle: '先回答问题',
                questions: [{ id: 'q1', question: '先回答问题', options: [{ label: 'A' }] }],
              },
            ],
          },
        },
      ],
    })
    const dual = store.findSessionGlobal('sess-dual')?.session
    assert.equal(dual?.approvalObj?.code, 'DSHQ-Q-2', 'question card must not be shadowed by an earlier command approval')
    const fb = store.findSessionGlobal('sess-fallback')?.session
    assert.equal(fb?.approvalObj?.code, 'DSHQ-FB-1', 'task.pendingApproval must serve as fallback when approvals array missed entry')
    assert.equal(fb?.status, 'approval')

    // 3. chat-stage-renderer re-renders when same approval code hydrates questions (chatKey includes questions signature)
    const elements = new Map()
    const mkEl = (id = '') => ({
      id,
      innerHTML: '',
      textContent: '',
      style: {},
      dataset: {},
      scrollTop: 0,
      scrollHeight: 200,
      clientHeight: 200,
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      querySelectorAll: () => [],
      querySelector: () => null,
    })
    for (const id of [
      'chatMessages',
      'chatTitle',
      'chatSub',
      'chatStatusBadge',
      'runningBarLabel',
      'chatSwitchAlert',
      'runningControlBar',
      'globalPromptInput',
      'chatSendBtn',
      'chatVoiceBtn',
      'chatImageBtn',
      'composerUnifiedCard',
      'composerAttachmentsStrip',
    ]) {
      elements.set(id, mkEl(id))
    }
    const fakeDoc = {
      getElementById: id => elements.get(id) || null,
      querySelector: () => null,
      body: mkEl('body'),
    }
    let currentSession = {
      id: 'sess-q-hyd',
      hostId: 'mac-1',
      hostName: 'Mac',
      harness: 'dsh',
      title: '测试问题刷新',
      project: 'demo',
      status: 'approval',
      sessionRev: 'rev-1',
      transcript: [{ role: 'user', text: '帮我选型' }],
      changedFiles: [],
      artifacts: [],
      approvalObj: {
        code: 'DSHQ-SAME-CODE',
        kind: 'question',
        promptTitle: '选哪个？',
        questions: [],
      },
    }
    const renderer = createChatStageRenderer({
      documentRef: fakeDoc,
      getActiveSessionId: () => 'sess-q-hyd',
      getHubState: () => ({ hosts: [{ hostId: 'mac-1', hostName: 'Mac', online: true, bridgeState: { approvals: [] } }] }),
      findSessionGlobal: () => ({ session: currentSession, host: { hostId: 'mac-1', hostName: 'Mac', online: true } }),
      isHostLiveOnline: () => true,
      getDshQuestionDraft: () => ({}),
    })
    renderer.renderActiveChatStage()
    const firstHtml = elements.get('chatMessages').innerHTML
    assert.ok(firstHtml.includes('dsh-question-card'))
    assert.ok(!firstHtml.includes('选项一'))

    // Same code, now hydrated with options
    currentSession = {
      ...currentSession,
      approvalObj: {
        ...currentSession.approvalObj,
        questions: [{ id: 'q1', question: '选哪个？', options: [{ label: '选项一' }, { label: '选项二' }] }],
      },
    }
    renderer.renderActiveChatStage()
    const secondHtml = elements.get('chatMessages').innerHTML
    assert.ok(secondHtml.includes('选项一'), 'chatKey must invalidate and re-render when questions hydrate under the same approval code')

    // 4. Heavy 3-question Chinese push payload must stay strictly under RFC 8291 / APNs 3500-byte UTF-8 ceiling
    const longZh = '深度定制化多轮交互发布方案与移动端体验优化说明文字'.repeat(5)
    hub.handleHeartbeat({
      hostId: 'mac-1',
      hostName: 'Mac',
      bridgeState: {
        tasks: [
          {
            id: 'sess-q-heavy',
            title: '长中文多题测试',
            status: 'approval',
            turnState: 'approval',
          },
        ],
        approvals: [
          {
            code: 'DSHQ-HEAVY-99',
            kind: 'question',
            agentId: 'sess-q-heavy',
            toolName: 'ask_user_question',
            promptTitle: longZh,
            reason: longZh,
            questions: [1, 2, 3].map(n => ({
              id: `q_heavy_${n}`,
              header: `第${n}步关键决策选项标题`,
              question: `${n}. ${longZh}`,
              options: [1, 2, 3, 4].map(m => ({
                label: `方案${n}-${m}：${longZh}`,
                description: `详细说明${n}-${m}：${longZh}`,
              })),
            })),
          },
        ],
      },
    })
    assert.equal(pushedPayloads.length, 2)
    const heavyBytes = Buffer.byteLength(JSON.stringify(pushedPayloads[1]), 'utf8')
    assert.ok(heavyBytes <= 3500, `push payload must stay <= 3500 UTF-8 bytes to avoid 413, got ${heavyBytes}`)

    // 5. Native iOS APNs forwards compact questions and strictly enforces <= 3850 UTF-8 byte ceiling
    const apnsSmall = buildApnsPayload(pushedPayloads[0])
    assert.equal(apnsSmall.dsh.kind, 'question')
    assert.equal(apnsSmall.dsh.questions?.length, 1)
    assert.equal(apnsSmall.dsh.questions?.[0]?.options?.[0]?.label, '方案A')
    const apnsHeavy = buildApnsPayload({
      ...pushedPayloads[1],
      data: {
        ...pushedPayloads[1].data,
        questions: [1, 2, 3].map(n => ({
          id: `q_apns_${n}`,
          header: `第${n}步标题`,
          question: `${n}. ${longZh}`,
          options: [1, 2, 3, 4].map(m => ({ label: `方案${n}-${m}：${longZh}`, description: longZh })),
        })),
      },
    })
    assert.ok(
      Buffer.byteLength(JSON.stringify(apnsHeavy), 'utf8') <= 3850,
      'APNs payload with heavy Chinese questions must stay <= 3850 UTF-8 bytes',
    )
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v1.2.17 Audit regressions: cross-channel DSH callId dedupe, plain-object answers, dead-PID IPC prune, mt2 /file-preview 403, and html-sandbox edge safety', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-v1217-audit-'))
  try {
    // 1. Dead PID pruning in readPendingDshInteractions
    await upsertPendingDshInteraction(tmp, {
      pid: 999999,
      code: 'DSHACP-Q-DEAD-1',
      kind: 'question',
      agentId: 'sess-dead',
      callId: 'call-dead',
      expiresAt: Date.now() + 3600_000,
    })
    await upsertPendingDshInteraction(tmp, {
      pid: process.pid,
      code: 'DSHACP-Q-LIVE-2',
      kind: 'question',
      agentId: 'sess-live',
      callId: 'call-live',
      expiresAt: Date.now() + 3600_000,
    })
    const aliveIpc = await readPendingDshInteractions(tmp)
    assert.deepEqual(aliveIpc.map(x => x.code), ['DSHACP-Q-LIVE-2'])

    // 2. Cross-channel code mismatch on SAME callId must NOT reject as stale, and plain-object answers must work
    let mockProc = null
    const runner = new DshAcpRunner({
      dshHome: tmp,
      binaryPath: '/fake/dsh',
      spawnImpl: () => {
        mockProc = createMockAcpProc()
        return mockProc
      },
    })
    await runner.runTurn({ isNew: true, text: 'test', cwd: tmp })
    mockProc.stderr.write(`[dsh-acp-question]${JSON.stringify({
      code: 'DSHACP-Q-QSESS1-CALL77',
      kind: 'question',
      agentId: 'acp-q-sess-1',
      callId: 'call-77',
      toolName: 'ask_user_question',
      questions: [{ id: 'q_db', question: '选库？', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }],
      createdAt: Date.now(),
    })}\n`)
    await new Promise(r => setTimeout(r, 30))

    const hubAgent = new HubAgent({
      config: { dshHome: tmp, hostId: 'test-host', hostName: 'Test Host', hubUrl: 'https://hub.example' },
      bridge: { executeHubCommand: async () => ({ ok: false }), getSnapshotState: () => ({ tasks: [], approvals: [] }) },
      fetchImpl: async () => ({ ok: true, json: async () => ({}) }),
    })
    hubAgent.dshAcpRunner = runner
    hubAgent.dshHeadlessRunner = runner
    // Simulate cachedDiskSessions holding sibling disk code DSHQ- for the SAME callId
    hubAgent.cachedDiskSessions = [{
      id: 'acp-q-sess-1',
      status: 'approval',
      pendingApproval: { code: 'DSHQ-QSESS1-CALL77', callId: 'call-77', kind: 'question' },
    }]
    const res = await hubAgent.handleHubCommand({
      type: 'approve',
      code: 'DSHACP-Q-QSESS1-CALL77',
      agentId: 'acp-q-sess-1',
      callId: 'call-77',
      // Plain object format as actually sent by mobile Web UI!
      answers: { q_db: 'Postgres' },
      questions: [{ id: 'q_db', question: '选库？', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }],
    })
    assert.equal(res.ok, true)
    assert.equal(res.stale, undefined)
    assert.equal(hubAgent.settledDshCallKeys.has('acp-q-sess-1:call-77'), true)
    assert.equal(hubAgent.settledDshApprovals.has('DSHQ-QSESS1-CALL77'), true)
    const ipcResp = await readPendingDshInteractionResponses(tmp)
    assert.equal(ipcResp[0]?.targetEngine, 'dsh-acp')
    assert.deepEqual(ipcResp[0]?.answers, [{ id: 'q_db', selected: ['Postgres'] }])
    runner.shutdown()
    hubAgent.stop()

    // 3. Directory-scoped mt2 ticket MUST be rejected with 403 on /api/hosts/:hostId/file-preview
    const hub = new HubCore({ tokenSecret: 'audit-secret', stateFile: '' })
    await hub.init()
    hub.handleHeartbeat({ hostId: 'mac-sec', hostName: 'Mac', bridgeState: { tasks: [], approvals: [] } })
    const { fetchAdapter } = createHubServer({ hub, token: 'audit-secret', requireToken: true })
    const mt2 = hub.issueScopedMediaTicket({ hostId: 'mac-sec', pathPrefix: 'public' })
    const fpRes = await fetchAdapter(
      `http://hub.local/api/hosts/mac-sec/file-preview?p=public/x&format=json&mt=${encodeURIComponent(mt2)}`,
    )
    assert.equal(fpRes.status, 403)
    const fpJson = await fpRes.json()
    assert.equal(fpJson.code, 'SCOPED_TICKET_FORBIDDEN')

    // 4. html-sandbox handles `$&` in chunk/cwd, `/index.html` root relPath (no `//assets`), and valid absolute importmap keys
    const built = buildSandboxedHtmlSrcdoc(
      '<!doctype html><html><head><script type="module" src="/assets/app.js"></script><link rel="modulepreload" href="/assets/vendor-$&-chunk.js"></head><body></body></html>',
      {
        hostId: 'mac-1',
        cwd: '/Users/cc/proj-$&-test',
        relPath: '/index.html?v=1',
        mediaTicket: 'mt2.test.sig',
        origin: 'https://hub.example',
      },
    )
    assert.ok(built.includes('proj-%24%26-test'), 'cwd containing $& must be cleanly encoded')
    assert.ok(built.includes('vendor-$&-chunk.js'), 'chunk containing $& must not trigger String.replace expansion')
    assert.ok(!built.includes('path=%2F%2Fassets'), 'root relPath must never produce //assets UNC path')
    const imMatch = built.match(/<script type="importmap" data-dsh-importmap="1">([\s\S]*?)<\/script>/)
    assert.ok(imMatch, 'importmap must be injected')
    const imJson = JSON.parse(imMatch[1])
    for (const k of Object.keys(imJson.imports)) {
      assert.ok(k.startsWith('https://hub.example/'), `importmap key must be absolute URL on about:srcdoc, got ${k}`)
    }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
