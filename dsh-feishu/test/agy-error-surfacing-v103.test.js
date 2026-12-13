import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import {
  AntigravityAcpClient,
  formatAcpRpcError,
  formatAntigravityTurnErrorNotice,
} from '../lib/antigravity-acp.js'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { HubAgent } from '../lib/hub-agent.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

function createFakeAcpProcess(onRequest) {
  const proc = new EventEmitter()
  proc.killed = false
  proc.exitCode = null
  proc.stdin = new PassThrough()
  proc.stdout = new PassThrough()
  proc.stderr = new PassThrough()
  const received = []
  let buf = ''
  proc.stdin.setEncoding('utf8')
  proc.stdin.on('data', chunk => {
    buf += chunk
    let idx
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      received.push(msg)
      onRequest?.(msg, proc)
    }
  })
  proc.kill = () => {
    proc.killed = true
    proc.exitCode = 0
    proc.emit('exit', 0)
  }
  proc.pushStdout = obj => {
    proc.stdout.write(`${JSON.stringify(obj)}\n`)
  }
  return { proc, received }
}

test('v1.0.3 formatAcpRpcError extracts structured data, drops generic wrapper, and redacts secrets', () => {
  assert.equal(
    formatAcpRpcError({
      code: -32603,
      message: 'Internal error',
      data: 'Quota exhausted for Claude Opus 5.5 (High). Resets in 2h 15m.',
    }),
    'Quota exhausted for Claude Opus 5.5 (High). Resets in 2h 15m.',
  )

  const structured = formatAcpRpcError({
    code: -32000,
    message: 'RPC failed',
    data: {
      reason: 'RESOURCE_EXHAUSTED',
      userErrorMessage: 'Weekly usage limit reached',
      resetTime: '3h 40m',
    },
  })
  assert.match(structured, /Weekly usage limit reached/)
  assert.match(structured, /RESOURCE_EXHAUSTED/)
  assert.match(structured, /reset: 3h 40m/)

  const redacted = formatAcpRpcError({
    message: 'Auth error with Bearer sk-1234567890abcdef1234567890abcdef',
  })
  assert.doesNotMatch(redacted, /sk-1234567890abcdef/)
})

test('v1.0.3 formatAntigravityTurnErrorNotice classifies quota, rate-limit, auth, context, and generic errors', () => {
  const quota = formatAntigravityTurnErrorNotice(
    'RESOURCE_EXHAUSTED: model quota limit reached (resets in 4h)',
    'Claude Opus 5.5 (High)',
  )
  assert.match(quota, /^⚠️ 当前模型额度已用完（请切换底部模型后重试）：\[Claude Opus 5\.5 \(High\)\] RESOURCE_EXHAUSTED/)

  const rateLimit = formatAntigravityTurnErrorNotice('HTTP 429 Too Many Requests', 'Gemini 4 Neon')
  assert.match(rateLimit, /^⚠️ 模型当前限流或繁忙（可稍候或切换模型重试）：\[Gemini 4 Neon\] HTTP 429/)

  const auth = formatAntigravityTurnErrorNotice('UNAUTHENTICATED: please sign in again')
  assert.match(auth, /^🔑 Antigravity 登录态已失效（请在电脑重新登录 agy CLI）：UNAUTHENTICATED/)

  const ctx = formatAntigravityTurnErrorNotice('Prompt too large: context length exceeded')
  assert.match(ctx, /^⚠️ 对话上下文超长（建议新建对话继续）：Prompt too large/)

  const generic = formatAntigravityTurnErrorNotice('The stream was interrupted', 'Claude Opus 5.5', {
    genericPrefix: '⚠️ 执行中断',
    repeatCount: 3,
  })
  assert.equal(generic, '⚠️ 执行中断（连续发生 3 次）：The stream was interrupted')
})

test('v1.0.3 AntigravityAcpClient surfaces RPC quota error, stopReason error, stderr hint, and clears on retry', async () => {
  let promptCallCount = 0
  const warnings = []
  const stateEvents = []
  const { proc } = createFakeAcpProcess((msg, child) => {
    if (msg.method === 'initialize') {
      child.pushStdout({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } })
      return
    }
    if (msg.method === 'session/resume') {
      child.pushStdout({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId } })
      return
    }
    if (msg.method === 'session/set_model') {
      child.pushStdout({ jsonrpc: '2.0', id: msg.id, result: {} })
      return
    }
    if (msg.method === 'session/prompt') {
      promptCallCount += 1
      if (promptCallCount === 1) {
        child.pushStdout({
          jsonrpc: '2.0',
          id: msg.id,
          error: {
            code: -32603,
            message: 'Internal error',
            data: 'Quota exhausted for Claude Opus 5.5 (High). Resets in 2h 40m.',
          },
        })
      } else if (promptCallCount === 2) {
        child.pushStdout({
          jsonrpc: '2.0',
          id: msg.id,
          result: { stopReason: 'error', message: 'HTTP 429 rate limit exceeded' },
        })
      } else if (promptCallCount === 3) {
        child.stderr.write('ERROR: RESOURCE_EXHAUSTED quota exhausted on backend\n')
        setTimeout(() => {
          child.pushStdout({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32603, message: 'Internal error' },
          })
        }, 15)
      } else {
        child.pushStdout({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: msg.params.sessionId,
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '继续执行完成' } },
          },
        })
        child.pushStdout({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
      }
    }
  })

  const client = new AntigravityAcpClient({
    cliPath: process.execPath,
    spawnImpl: () => proc,
    logger: { warn: msg => warnings.push(msg), log: () => {} },
    onStateChange: (ev, payload) => stateEvents.push({ ev, payload }),
  })

  try {
    const convId = '8aa4c338-6818-479b-9199-686d572ba137'
    // 1. JSON-RPC error with msg.error.data
    const r1 = await client.sendPrompt({
      sessionId: convId,
      text: '继续',
      modelLabel: 'Claude Opus 5.5 (High)',
    })
    assert.equal(r1.ok, true)
    await new Promise(r => setTimeout(r, 40))

    const ov1 = client.getActiveOverlays()
    const err1 = ov1.errorByRawId.get(convId)
    assert.ok(err1, 'quota error must be exported via getActiveOverlays().errorByRawId')
    assert.match(err1.text, /当前模型额度已用完/)
    assert.match(err1.text, /Resets in 2h 40m/)
    assert.ok(warnings.some(w => w.includes('Quota exhausted')), 'ACP turn error must be logged via logger.warn')
    assert.ok(stateEvents.some(e => e.ev === 'turn_error'), 'turn_error event must fire')

    // 2. Resolved promptRes with stopReason='error'
    await client.sendPrompt({ sessionId: convId, text: '再试一次', modelLabel: 'Gemini 4 Neon' })
    await new Promise(r => setTimeout(r, 40))
    const err2 = client.getActiveOverlays().errorByRawId.get(convId)
    assert.ok(err2)
    assert.match(err2.text, /模型当前限流或繁忙/)
    assert.match(err2.text, /429/)

    // 3. Terse "Internal error" enriched from recent stderr
    await client.sendPrompt({ sessionId: convId, text: '第三次', modelLabel: 'Claude Opus 5.5 (High)' })
    await new Promise(r => setTimeout(r, 60))
    const err3 = client.getActiveOverlays().errorByRawId.get(convId)
    assert.ok(err3)
    assert.match(err3.text, /当前模型额度已用完/)
    assert.match(err3.text, /RESOURCE_EXHAUSTED/)

    // 4. Clean follow-up clears error immediately
    await client.sendPrompt({ sessionId: convId, text: '换模型继续', model: 'gemini-4-neon-high' })
    await new Promise(r => setTimeout(r, 40))
    assert.equal(client.getActiveOverlays().errorByRawId.has(convId), false)
  } finally {
    client.shutdown()
  }
})

test('v1.0.3 parseAntigravityTranscript handles structured CORTEX_STEP_TYPE_ERROR_MESSAGE and Connect-RPC liveError', () => {
  const now = Date.now()
  const jsonlStructuredErr = [
    JSON.stringify({
      type: 'USER_INPUT',
      step_index: 0,
      created_at: new Date(now - 60_000).toISOString(),
      content: '第一轮问题',
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      step_index: 1,
      model: 'Claude Opus 5.5 (High)',
      created_at: new Date(now - 55_000).toISOString(),
      content: '这是上一轮正常回复结论。',
    }),
    JSON.stringify({
      type: 'USER_INPUT',
      step_index: 2,
      created_at: new Date(now - 10_000).toISOString(),
      content: '继续',
    }),
    JSON.stringify({
      type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
      step_index: 3,
      status: 'CORTEX_STEP_STATUS_ERROR',
      created_at: new Date(now - 5_000).toISOString(),
      errorMessage: {
        error: {
          userErrorMessage: 'Model quota exhausted for Claude Opus 5.5 (High). Try again in 3h.',
        },
      },
    }),
  ].join('\n')

  const parsed1 = parseAntigravityTranscript(jsonlStructuredErr, {
    conversationId: 'conv-quota-1',
    mtimeMs: now - 5_000,
    now,
  })
  assert.ok(parsed1)
  assert.equal(parsed1.turnState, 'interrupted')
  assert.equal(parsed1.isMidTurn, false)
  assert.match(parsed1.lastError, /当前模型额度已用完/)
  assert.match(parsed1.lastOutput, /当前模型额度已用完/, 'lastOutput must show new error rather than stale prior conclusion')
  const tail1 = parsed1.transcript.at(-1)
  assert.equal(tail1.role, 'assistant')
  assert.equal(tail1.isErrorNotice, true)
  assert.match(tail1.text, /Try again in 3h/)

  // Live Connect-RPC error when transcript.jsonl ends on USER_INPUT without writing ERROR_MESSAGE
  const jsonlNoDiskErr = [
    JSON.stringify({
      type: 'USER_INPUT',
      step_index: 0,
      created_at: new Date(now - 60_000).toISOString(),
      content: '继续',
    }),
  ].join('\n')
  const parsed2 = parseAntigravityTranscript(jsonlNoDiskErr, {
    conversationId: 'conv-quota-2',
    mtimeMs: now - 60_000,
    now,
    liveStatus: 'CASCADE_RUN_STATUS_IDLE',
    liveModel: 'Claude Opus 5.5 (High)',
    liveError: { message: 'RESOURCE_EXHAUSTED: You have reached your quota limit', at: now - 2000 },
  })
  assert.ok(parsed2)
  assert.equal(parsed2.turnState, 'interrupted')
  assert.equal(parsed2.isMidTurn, false)
  assert.match(parsed2.lastError, /当前模型额度已用完/)
  assert.equal(parsed2.transcript.at(-1).isErrorNotice, true)
})

test('v1.0.3 HubAgent.applyAgyAcpErrorOverlay injects error notice non-destructively and updates bridge sig', () => {
  const clearedIds = []
  const agent = new HubAgent({
    bridge: { getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }) },
    config: { hostId: 'test-host', hubUrl: '' },
    execImpl: async () => ({ stdout: '', stderr: '' }),
  })
  agent.agyAcpClient = { clearTurnError: id => clearedIds.push(id) }

  const now = Date.now()
  const baseSess = {
    id: 'agy-ide:8aa4c338-6818-479b-9199-686d572ba137',
    rawId: '8aa4c338-6818-479b-9199-686d572ba137',
    title: '食梦貘blender',
    model: 'Claude Opus 5.5 (High)',
    status: 'idle',
    turnState: 'idle',
    isMidTurn: true,
    lastUserInputAt: now - 5_000,
    lastConclusionAt: now - 60_000,
    lastActivity: now - 5_000,
    updatedAt: now - 5_000,
    sessionRev: '2:1:idle:idle:',
    transcript: [
      { index: 0, role: 'user', text: '继续', time: now - 5_000 },
    ],
  }

  const acpErr = {
    sessionId: baseSess.rawId,
    rawError: 'RESOURCE_EXHAUSTED: Quota exceeded (resets in 1h 20m)',
    text: formatAntigravityTurnErrorNotice('RESOURCE_EXHAUSTED: Quota exceeded (resets in 1h 20m)'),
    model: '',
    at: now - 2_000,
  }

  const sigBefore = agent.computeBridgeStateSig({ tasks: [baseSess], approvals: [] })
  const overlaid = agent.applyAgyAcpErrorOverlay(baseSess, acpErr, now)
  const sigAfter = agent.computeBridgeStateSig({ tasks: [overlaid], approvals: [] })

  assert.notEqual(sigBefore, sigAfter, 'bridge state signature must change when ACP error is overlaid')
  assert.equal(baseSess.transcript.length, 1, 'cached base session must NOT be mutated in place')
  assert.equal(overlaid.transcript.length, 2)
  assert.equal(overlaid.turnState, 'interrupted')
  assert.equal(overlaid.isMidTurn, false)
  assert.equal(overlaid.statusLabel, '⚠️ 执行中断')
  assert.equal(overlaid.transcript[1].isErrorNotice, true)
  assert.match(overlaid.transcript[1].text, /\[Claude Opus 5\.5 \(High\)\]/)
  assert.match(overlaid.transcript[1].text, /当前模型额度已用完/)

  // When a newer conclusion exists on disk, overlay must clear stale error and pass session through untouched
  const concludedSess = {
    ...baseSess,
    turnState: 'conclusion',
    lastConclusionAt: now - 1_000,
  }
  const untouched = agent.applyAgyAcpErrorOverlay(concludedSess, acpErr, now)
  assert.equal(untouched, concludedSess)
  assert.deepEqual(clearedIds, [baseSess.rawId])
})

test('v1.0.3 i18n translates new Antigravity error notices cleanly into English', () => {
  assert.equal(
    translateZhStringToEn('⚠️ 当前模型额度已用完（请切换底部模型后重试）：[Claude Opus 5.5 (High)] Quota exceeded'),
    '⚠️ Model quota exhausted (switch model below and retry): [Claude Opus 5.5 (High)] Quota exceeded',
  )
  assert.equal(
    translateZhStringToEn('⚠️ 模型当前限流或繁忙（可稍候或切换模型重试）：HTTP 429'),
    '⚠️ Model rate-limited or busy (retry shortly or switch model): HTTP 429',
  )
  assert.equal(
    translateZhStringToEn('🔑 Antigravity 登录态已失效（请在电脑重新登录 agy CLI）：UNAUTHENTICATED'),
    '🔑 Antigravity session expired (sign in to agy CLI on your computer): UNAUTHENTICATED',
  )
  assert.equal(
    translateZhStringToEn('⚠️ 对话上下文超长（建议新建对话继续）：context limit'),
    '⚠️ Context length limit reached (start a new chat to continue): context limit',
  )
  assert.equal(
    translateZhStringToEn('⚠️ Antigravity 执行报错：boom'),
    '⚠️ Antigravity error: boom',
  )
  assert.equal(
    translateZhStringToEn('⚠️ 执行中断（连续发生 2 次）：stream closed'),
    '⚠️ Execution interrupted (2x): stream closed',
  )
})
