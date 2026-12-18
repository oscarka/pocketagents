import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { resolve } from 'node:path'
import test from 'node:test'
import { brotliCompressSync, brotliDecompressSync, gzipSync } from 'node:zlib'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'

const makeUniqueText = (len, seed) => {
  const parts = []
  let cur = 0
  let step = 0
  while (cur < len) {
    const chunk = `[${seed}#${step++}:排查日志与架构方案说明${(step * 7919) % 9973}]`
    parts.push(chunk)
    cur += chunk.length
  }
  return parts.join('').slice(0, len)
}

test('wire-compactor prunes dead sessionReadState UUIDs, trims idle-hot history to 4 msgs & cold previews to 600 chars, and cuts realistic 3-Mac wire size dramatically', () => {
  const now = 1_797_075_600_000
  const hub = new HubCore({ now: () => now })
  hub.activeHostId = 'ccdemacbook-air'

  // Seed 450 historical dead sessionReadState UUIDs (simulating live Cloud Hub state growth)
  for (let i = 0; i < 450; i += 1) {
    hub.sessionReadState.set(`agy-ide:dead-historical-uuid-${String(i).padStart(4, '0')}-abcdef123456`, {
      unread: false,
      sig: `conclusion:${i}:${makeUniqueText(60, `sig-${i}`)}`,
      at: now - (i + 10) * 3600_000,
    })
  }
  // Plus 1 active task read state & 1 pinned tombstone
  hub.sessionReadState.set('agy-ide:primary-hot-0', { unread: false, sig: 'conclusion:active', at: now - 10_000 })
  hub.sessionPinState.set('agy-ide:dead-unpinned', { pinned: false, at: now - 500_000 })
  hub.sessionPinState.set('agy-ide:offline-pinned', { pinned: true, at: now - 500_000 })

  const makeTasks = (prefix, count, recentHotCount) =>
    Array.from({ length: count }, (_, i) => {
      const isHot = i < recentHotCount
      const updatedAt = isHot ? now - (i + 1) * 5 * 60_000 : now - (48 + i) * 3600_000
      return {
        id: `agy-ide:${prefix}-${isHot ? 'hot' : 'cold'}-${i}`,
        title: `会话 ${prefix} #${i}`,
        status: 'idle',
        updatedAt,
        messageCount: 30,
        lastOutput: makeUniqueText(500, `${prefix}-lo-${i}`),
        changedFiles: Array.from({ length: 20 }, (_, k) => ({
          name: `file-${k}.js`,
          path: `/repo/src/dir-${k}/file-${k}.js`,
          status: 'M',
          added: 12,
          removed: 4,
          rawDiff: makeUniqueText(300, `diff-${i}-${k}`),
        })),
        artifacts: Array.from({ length: 12 }, (_, k) => ({
          name: k === 0 ? 'walkthrough.md' : `art-${k}.png`,
          path: `/brain/${prefix}-${i}/art-${k}.png`,
          kind: k === 0 ? 'walkthrough' : 'image',
          title: `产物 ${k}`,
        })),
        transcript: Array.from({ length: 14 }, (_, mIdx) => ({
          role: mIdx % 2 === 0 ? 'user' : 'assistant',
          text:
            mIdx % 2 === 0
              ? makeUniqueText(900, `${prefix}-u-${i}-${mIdx}`)
              : makeUniqueText(mIdx === 13 ? 3200 : 2800, `${prefix}-a-${i}-${mIdx}`),
          thinking: makeUniqueText(1200, `${prefix}-th-${i}-${mIdx}`),
        })),
      }
    })

  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc-air',
    bridgeState: {
      tasks: makeTasks('primary', 42, 6),
      approvals: [],
      workspaces: ['/repo'],
      modelCatalog: { agy: Array.from({ length: 20 }, (_, i) => ({ id: `m-${i}`, label: `Model ${i}` })) },
      antigravityPlugins: Array.from({ length: 15 }, (_, i) => ({ dir: `p-${i}`, name: `Plugin ${i}`, enabled: true })),
    },
  })
  hub.handleHeartbeat({
    hostId: 'no2-mini',
    hostName: 'no2-mini',
    bridgeState: { tasks: makeTasks('sec1', 22, 2), approvals: [], workspaces: ['/repo'] },
  })
  hub.handleHeartbeat({
    hostId: 'dhl-mini',
    hostName: 'dhl-mini',
    bridgeState: { tasks: makeTasks('sec2', 12, 2), approvals: [], workspaces: ['/repo'] },
  })

  const liteState = hub.getFullState({ lite: true })
  const fullState = hub.getFullState({ lite: false })

  // 1) Dead sessionReadState UUIDs are pruned on the wire (while retained in hub RAM)
  assert.equal(hub.sessionReadState.size, 451)
  assert.deepEqual(Object.keys(fullState.sessionReadState), ['agy-ide:primary-hot-0'])
  assert.deepEqual(Object.keys(liteState.sessionReadState), ['agy-ide:primary-hot-0'])
  assert.equal(fullState.sessionPinState['agy-ide:dead-unpinned'], undefined)
  assert.equal(fullState.sessionPinState['agy-ide:offline-pinned']?.pinned, true)

  // 2) Lite bootstrap strips heavy non-list fields while keeping user markers
  assert.equal(liteState.hosts[0].bridgeState.modelCatalog, undefined)
  assert.equal(liteState.hosts[0].bridgeState.antigravityPlugins, undefined)
  assert.deepEqual(liteState.hosts[0].recentResults, [])
  assert.deepEqual(liteState.securitySummary.recentEvents, [])
  assert.ok(liteState.hosts[0].bridgeState.tasks[0].transcript.some(m => m.role === 'user'))
  assert.ok(liteState.hosts[0].bridgeState.tasks[0].transcript.at(-1).text.length <= 160)

  // 3) Full state keeps 100% full latest reply on idle hot sessions (4-msg window), trims cold to 600 chars,
  //    and caps idle hot changedFiles/artifacts while preserving walkthrough
  const primaryHot0 = fullState.hosts[0].bridgeState.tasks[0]
  assert.equal(primaryHot0.transcript.length, 4)
  assert.equal(primaryHot0.transcript.at(-1).text.length, 3200)
  assert.equal(primaryHot0.wireTruncated, false)
  assert.equal(primaryHot0.changedFiles.length, 12)
  assert.equal(primaryHot0.artifacts.length, 6)
  assert.equal(primaryHot0.artifacts[0].kind, 'walkthrough')

  const primaryCold = fullState.hosts[0].bridgeState.tasks[10]
  assert.equal(primaryCold.transcript.length, 3)
  assert.equal(primaryCold.transcript.at(-1).text.length, 600)
  assert.equal(primaryCold.wireTruncated, true)

  // 4) Even with 76 non-repeating realistic Chinese sessions across 3 Macs, wire sizes stay lean
  const liteGz = gzipSync(Buffer.from(JSON.stringify(liteState), 'utf8')).length
  const fullGz = gzipSync(Buffer.from(JSON.stringify(fullState), 'utf8')).length
  const fullBr = brotliCompressSync(Buffer.from(JSON.stringify(fullState), 'utf8')).length
  assert.ok(liteGz < 40_000, `Expected 76-task realistic lite=1 < 40KB gz, got ${liteGz}`)
  assert.ok(fullGz < 130_000, `Expected 76-task realistic full /api/state < 130KB gz, got ${fullGz}`)
  assert.ok(fullBr < fullGz, `Expected Brotli (${fullBr}) < gzip (${fullGz})`)
})

test('GET /api/commands/:id?compact=1 trims thinking/tools bloat while preserving 100% full reply text and sendJson serves Brotli when accepted', async () => {
  const hub = new HubCore({ stateFile: null })
  const fullReply = makeUniqueText(5400, 'CMD-FULL-REPLY')
  const hugeThinking = makeUniqueText(18_000, 'HUGE-THINKING')
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'Mac',
    bridgeState: { tasks: [] },
    commandResults: [
      {
        id: 'cmd-compact-test-1',
        type: 'load_full_transcript',
        ok: true,
        agentId: 'agy-ide:s-1',
        totalCount: 4,
        transcript: [
          { role: 'user', text: '第一轮问题' },
          {
            role: 'assistant',
            text: makeUniqueText(2400, 'EARLIER-TURN'),
            thinking: hugeThinking,
            tools: Array.from({ length: 14 }, (_, k) => ({ name: 'run', commandLine: makeUniqueText(400, `c-${k}`) })),
          },
          { role: 'user', text: '最新问题' },
          {
            role: 'assistant',
            text: fullReply,
            thinking: hugeThinking,
            tools: Array.from({ length: 24 }, (_, k) => ({ name: 'run', commandLine: makeUniqueText(600, `l-${k}`) })),
          },
        ],
      },
    ],
  })

  const token = 'test-compact-cmd-token-123456'
  const { server } = createHubServer({ hub, token, requireToken: true })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  const rawHttpGet = path =>
    new Promise((resolveReq, rejectReq) => {
      const req = http.get(
        `${baseUrl}${path}`,
        { headers: { authorization: `Bearer ${token}`, 'accept-encoding': 'br, gzip' } },
        res => {
          const chunks = []
          res.on('data', c => chunks.push(c))
          res.on('end', () => resolveReq({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
        },
      )
      req.on('error', rejectReq)
    })
  try {
    const rawWire = await rawHttpGet('/api/commands/cmd-compact-test-1')
    assert.equal(rawWire.status, 200)
    assert.equal(rawWire.headers['content-encoding'], 'br', 'sendJson should serve Brotli for large JSON when br is accepted')
    const rawJson = JSON.parse(brotliDecompressSync(rawWire.body).toString('utf8'))
    assert.equal(rawJson.ready, true)

    const compactWire = await rawHttpGet('/api/commands/cmd-compact-test-1?compact=1')
    assert.equal(compactWire.status, 200)
    assert.equal(compactWire.headers['content-encoding'], 'br')
    const compactJson = JSON.parse(brotliDecompressSync(compactWire.body).toString('utf8'))

    assert.equal(compactJson.result.transcript[3].text, fullReply, 'compact=1 must keep 100% full reply text')
    assert.equal(compactJson.result.transcript[1].text.length, 2400, 'compact=1 must keep earlier turn text intact')
    assert.ok(compactJson.result.transcript[1].thinking.length < 400, 'compact=1 trims earlier thinking')
    assert.ok(compactJson.result.transcript[1].tools.length <= 4, 'compact=1 trims earlier tools')
    assert.ok(compactJson.result.transcript[3].tools.length <= 16, 'compact=1 caps latest tools')
    assert.ok(
      compactWire.body.length < rawWire.body.length * 0.65,
      `compact=1 Brotli wire (${compactWire.body.length}B) must be < 65% of raw (${rawWire.body.length}B)`,
    )
  } finally {
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
  }
})

test('client timeouts, SSE health window, and hydration banner prevent cross-ocean abort loops', async () => {
  const rendererSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/chat/chat-stage-renderer.js'), 'utf8')
  const syncSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/state/sync-engine.js'), 'utf8')

  // Never abort /transcript?compact=1 at 6s or /api/commands at 4s on cross-ocean cellular links
  assert.match(rendererSrc, /fetchJsonWithTimeout\(url,\s*18000\)/)
  assert.match(rendererSrc, /\/api\/commands\/\$\{encodeURIComponent\(cmdId\)\}\?compact=1&waitMs=\$\{remainingMs\}`,\s*\n\s*remainingMs \+ 6000/)
  assert.match(syncSrc, /fetchStateOnceWithTimeout\(timeoutMs = 20000/)
  assert.match(syncSrc, /now\(\) - activeFetchStartedAt >= 6000/)

  // Healthy SSE (last event 10s ago, well inside 12s server ping interval) MUST report isSseHealthy() === true
  let clock = 100_000
  const created = []
  class StubES {
    constructor(u) {
      this.url = u
      this.readyState = 1
      this.listeners = new Map()
      created.push(this)
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }
    close() {}
  }
  let hubState = { hosts: [], stateSeq: 1 }
  const sync = createSyncEngine({
    getToken: () => 'tok-sse-health',
    getHubState: () => hubState,
    setHubState: s => { hubState = s },
    apiFetch: async () => ({ json: async () => ({ ok: true, stateSeq: 1, hosts: [] }) }),
    EventSourceImpl: StubES,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
    now: () => clock,
  })
  sync.connectSSE()
  created[0].onopen()
  clock += 10_500 // 10.5s since open, still before 12s server ping!
  assert.equal(sync.isSseHealthy(), true, 'SSE must stay healthy across the 12s server ping interval')
  clock += 8_000 // 18.5s without any ping -> genuinely stale
  assert.equal(sync.isSseHealthy(), false, 'SSE must report unhealthy after STALE_SSE_TIMEOUT_MS (18s)')

  // Hydration banner must NOT show "正在同步完整对话内容" when latest reply is already intact
  const hydratingSet = new Set(['s-intact'])
  const chatMessagesEl = {
    style: {},
    dataset: {},
    innerHTML: '',
    scrollTop: 0,
    scrollHeight: 1000,
    clientHeight: 600,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  const renderer = createChatStageRenderer({
    getHubState: () => ({ hosts: [{ hostId: 'm1', activelyConnected: true, lastSeen: clock }] }),
    getActiveSessionId: () => 's-intact',
    hasLoadedFullState: () => true,
    hydratingWireSessionIds: hydratingSet,
    findSessionGlobal: () => ({
      host: { hostId: 'm1', activelyConnected: true, lastSeen: clock, bridgeState: { tasks: [] } },
      session: {
        id: 's-intact',
        hostId: 'm1',
        hostName: 'Mac',
        title: 'Test',
        status: 'idle',
        _wireTruncated: false,
        _historyTextTruncated: true,
        omittedTranscriptCount: 10,
        transcript: [
          { role: 'user', text: '问题' },
          { role: 'assistant', text: makeUniqueText(1500, 'INTACT-REPLY') },
        ],
      },
    }),
    documentRef: {
      body: { classList: { contains: () => false } },
      getElementById: id => (id === 'chatMessages' ? chatMessagesEl : null),
    },
    windowRef: {},
    now: () => clock,
  })
  renderer.renderActiveChatStage()
  assert.doesNotMatch(chatMessagesEl.innerHTML, /正在同步完整对话内容/)
})
