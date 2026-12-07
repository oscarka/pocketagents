import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as zlib from 'node:zlib'
import {
  extractDshTurnErrorDetail,
  invalidateDshSessionParseCache,
  loadDiskSessionsFromDshHome,
  mergeTurnAssistantMessages,
} from '../lib/workspace-ops.js'
import { HubAgent } from '../lib/hub-agent.js'
import { discoverDshModels } from '../lib/harnesses/dsh-headless-adapter.js'

function writeZstdEvents(events) {
  const payload = `${events.map(e => JSON.stringify(e)).join('\n')}\n`
  return zlib.zstdCompressSync(Buffer.from(payload, 'utf8'))
}

test('v0.9.64 extractDshTurnErrorDetail categorizes HTTP/API/network errors and ignores completed turns', () => {
  assert.equal(
    extractDshTurnErrorDetail({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }),
    '',
  )

  const authErr = extractDshTurnErrorDetail({
    type: 'turn/end',
    data: {
      turn: 1,
      reason: {
        kind: 'error',
        error: {
          message: 'Authentication Fails, Your api key: ****bd85 is invalid',
          code: 'AUTH',
          status: 401,
        },
      },
    },
  })
  assert.match(authErr, /模型认证失败（HTTP 401）/)
  assert.match(authErr, /Authentication Fails/)

  const quotaErr = extractDshTurnErrorDetail({
    type: 'turn/end',
    data: {
      turn: 1,
      reason: { kind: 'error', error: { message: 'Insufficient balance', status: 402 } },
    },
  })
  assert.match(quotaErr, /模型余额或额度不足（HTTP 402）/)

  const notFoundErr = extractDshTurnErrorDetail({
    type: 'turn/end',
    data: {
      turn: 1,
      reason: { kind: 'error', error: { message: 'The model deepseek-v4-1-flash does not exist', status: 404 } },
    },
  })
  assert.match(notFoundErr, /模型或接口不可用（HTTP 404）/)

  const netErr = extractDshTurnErrorDetail({
    type: 'turn/error',
    data: { error: { message: 'fetch failed: ECONNREFUSED' } },
  })
  assert.match(netErr, /网络连接异常/)
})

test('v0.9.64 loadDiskSessionsFromDshHome surfaces turn/end errors across cold & warm cache and clears once a follow-up succeeds', async () => {
  invalidateDshSessionParseCache()
  const root = await mkdtemp(join(tmpdir(), 'dsh-err-surface-'))
  const sessDir = join(root, 'sessions', 'proj-a', 'session-err-1')
  await mkdir(sessDir, { recursive: true })
  const zstdPath = join(sessDir, 'session.v4.jsonl.zstd')

  try {
    const t0 = Date.now() - 10_000
    const failedEvents = [
      { type: 'session', seq: 1, time: t0, data: { id: 'session-err-1', cwd: '/Users/test/agent-mini' } },
      { type: 'request/header', seq: 2, time: t0 + 100, data: { header: { config: { provider: 'openai', model: 'deepseek-v4-1-flash-261017' } } } },
      { type: 'user/message', seq: 3, time: t0 + 200, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '你看看我github上有一套系统' }] } },
      {
        type: 'turn/end',
        seq: 4,
        time: t0 + 5000,
        data: {
          turn: 1,
          reason: {
            kind: 'error',
            error: { message: 'Authentication Fails, Your api key is invalid', code: 'AUTH', status: 401 },
          },
        },
      },
    ]
    await writeFile(zstdPath, writeZstdEvents(failedEvents))

    // Cold parse
    const cold = await loadDiskSessionsFromDshHome(root, { syncWorkspaceStorage: false })
    assert.equal(cold.length, 1)
    assert.equal(cold[0].turnState, 'interrupted')
    assert.equal(cold[0].statusLabel, '⚠️ 执行中断')
    assert.equal(cold[0].isMidTurn, false)
    assert.match(cold[0].lastError, /HTTP 401/)
    assert.equal(cold[0].transcript.length, 2)
    assert.equal(cold[0].transcript[1].role, 'assistant')
    assert.equal(cold[0].transcript[1].isErrorNotice, true)
    assert.match(cold[0].transcript[1].text, /模型认证失败（HTTP 401）/)

    // Warm cached read MUST preserve interrupted state & isMidTurn=false
    const warm = await loadDiskSessionsFromDshHome(root, { syncWorkspaceStorage: false })
    assert.equal(warm[0].turnState, 'interrupted')
    assert.equal(warm[0].statusLabel, '⚠️ 执行中断')
    assert.equal(warm[0].isMidTurn, false)
    assert.equal(warm[0].transcript[1].isErrorNotice, true)

    // Follow-up turn succeeds -> clears interrupted state and moves to conclusion
    const recoveredEvents = [
      ...failedEvents,
      { type: 'user/message', seq: 5, time: t0 + 12_000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '再试一次' }] } },
      { type: 'assistant/message', seq: 6, time: t0 + 14_000, data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: '找到了，是 health-docker-stack！' }] } } },
      { type: 'turn/end', seq: 7, time: t0 + 14_100, data: { turn: 2, reason: { kind: 'completed' } } },
    ]
    await writeFile(zstdPath, writeZstdEvents(recoveredEvents))
    invalidateDshSessionParseCache()

    const recovered = await loadDiskSessionsFromDshHome(root, { syncWorkspaceStorage: false })
    assert.equal(recovered[0].turnState, 'conclusion')
    assert.equal(recovered[0].statusLabel, '🔵 已出结论')
    assert.equal(recovered[0].lastError, undefined)
    assert.match(recovered[0].lastOutput, /health-docker-stack/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.64 mergeTurnAssistantMessages keeps isErrorNotice standalone', () => {
  const merged = mergeTurnAssistantMessages([
    { role: 'user', text: 'hi', time: 1 },
    { role: 'assistant', text: 'partial reply', tools: [{ name: 'bash', id: '1', summary: 'ls' }], time: 2 },
    { role: 'assistant', text: '⚠️ 网络连接异常：ECONNRESET', isErrorNotice: true, tools: [], time: 3 },
  ])
  assert.equal(merged.length, 3)
  assert.equal(merged[1].text, 'partial reply')
  assert.equal(merged[2].isErrorNotice, true)
  assert.match(merged[2].text, /网络连接异常/)
})

test('v0.9.64 HubAgent preserves non-zero DSH headless exit stderr across refreshDshStats disk reloads', async () => {
  invalidateDshSessionParseCache()
  const root = await mkdtemp(join(tmpdir(), 'dsh-agent-err-'))
  const sessDir = join(root, 'sessions', 'proj-b', 'session-crash-1')
  await mkdir(sessDir, { recursive: true })
  const zstdPath = join(sessDir, 'session.v4.jsonl.zstd')

  try {
    const t0 = Date.now() - 5000
    await writeFile(
      zstdPath,
      writeZstdEvents([
        { type: 'session', seq: 1, time: t0, data: { id: 'session-crash-1', cwd: '/Users/test/repo' } },
        { type: 'user/message', seq: 2, time: t0 + 100, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '查一下仓库' }] } },
      ]),
    )

    const agent = new HubAgent({
      bridge: { collectState: () => ({ tasks: [], approvals: [] }) },
      config: { dshHome: root, hostId: 'test-host', enableAntigravityIde: false },
      logger: { log() {}, warn() {}, error() {} },
    })

    // Simulate headless process exiting non-zero AFTER settledQuickly already resolved
    agent.dshHeadlessRunner.onTurnSettled('session-crash-1', 1, 'Error: Invalid provider config for openai::deepseek-v4')
    await agent.refreshDshStats(true)

    const sess = agent.cachedDiskSessions.find(s => s.id === 'session-crash-1')
    assert.ok(sess, 'Expected disk session to remain loaded')
    assert.equal(sess.turnState, 'interrupted')
    assert.equal(sess.statusLabel, '⚠️ 执行中断')
    assert.equal(sess.isMidTurn, false)
    assert.match(sess.lastOutput, /exit 1/)
    assert.match(sess.lastOutput, /Invalid provider config/)
    const errBubble = sess.transcript.find(m => m.isErrorNotice)
    assert.ok(errBubble, 'Expected stderr error notice bubble appended to transcript')
    assert.match(errBubble.text, /Invalid provider config/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.64 discoverDshModels ignores plugin header - id: llm-pi-ai and parses real custom provider models cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-models-parse-'))
  const desktopDir = join(root, 'profiles', 'desktop')
  await mkdir(desktopDir, { recursive: true })
  try {
    await writeFile(
      join(desktopDir, 'cordis.patch.yml'),
      [
        '- id: llm-pi-ai',
        '  name: "@deepseek-ai/dsh-llm-pi-ai"',
        '  config:',
        '    providers:',
        '      openai:',
        '        baseURL: https://ark.cn-beijing.volces.com/api/v3',
        '        models:',
        '          - id: deepseek-v4-1-flash-261017',
        '            name: deepseek-v4-1',
        '          - id: deepseek-v4-pro-260425',
        '            name: deepseek-v4-pro',
        '        apiKeyEnv: OPENAI_API_KEY',
        '- id: agent-default-model',
        '  name: "@deepseek-ai/dsh-agent-default-model"',
        '  config:',
        '    provider: openai',
        '    model: deepseek-v4-1-flash-261017',
      ].join('\n') + '\n',
      'utf8',
    )

    const cat = discoverDshModels(root)
    const vals = cat.models.map(m => m.value)
    assert.ok(!vals.includes('openai::llm-pi-ai'), 'must NEVER emit fake openai::llm-pi-ai model')
    assert.ok(vals.includes('openai::deepseek-v4-1-flash-261017'))
    assert.ok(vals.includes('openai::deepseek-v4-pro-260425'))
    const flash = cat.models.find(m => m.value === 'openai::deepseek-v4-1-flash-261017')
    assert.equal(flash.label, 'deepseek-v4-1 (deepseek-v4-1-flash-261017)')
    assert.equal(cat.defaultModel, 'openai::deepseek-v4-1-flash-261017')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
