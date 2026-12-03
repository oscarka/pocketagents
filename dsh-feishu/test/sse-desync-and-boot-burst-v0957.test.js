import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'
import { createGoalCopilotUi } from '../../hub/web/src/copilot/goal-copilot-ui.js'
import { createVideoPlaybackController } from '../../hub/web/src/media/video-playback.js'

function createRealLoopbackEventSourceClass(baseUrl, telemetry) {
  return class RealLoopbackEventSource {
    constructor(relUrl) {
      this.url = relUrl
      this.readyState = 0
      this.closed = false
      this.listeners = new Map()
      this.onopen = null
      this.onerror = null
      this._req = null
      this._res = null
      telemetry.sseConnections.push(relUrl)

      const fullUrl = new URL(relUrl, baseUrl)
      const req = http.get(fullUrl, res => {
        this._res = res
        if (this.closed) {
          res.destroy()
          return
        }
        this.readyState = 1
        if (typeof this.onopen === 'function') this.onopen({})
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', chunk => {
          if (this.closed) return
          buf += chunk
          let idx
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const rawFrame = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            let evtName = 'message'
            const dataLines = []
            for (const line of rawFrame.split('\n')) {
              if (line.startsWith('event:')) evtName = line.slice(6).trim()
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
            }
            if (dataLines.length > 0) {
              const dataStr = dataLines.join('\n')
              telemetry.sseEvents.push({ event: evtName, data: dataStr, url: relUrl })
              for (const fn of this.listeners.get(evtName) || []) {
                fn({ data: dataStr })
              }
            }
          }
        })
        res.on('end', () => {
          if (!this.closed) {
            this.readyState = 2
            if (typeof this.onerror === 'function') this.onerror(new Error('EOF'))
          }
        })
      })
      req.on('error', err => {
        if (!this.closed) {
          this.readyState = 2
          if (typeof this.onerror === 'function') this.onerror(err)
        }
      })
      this._req = req
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }

    injectEvent(type, payload) {
      const dataStr = typeof payload === 'string' ? payload : JSON.stringify(payload)
      for (const fn of this.listeners.get(type) || []) {
        fn({ data: dataStr })
      }
    }

    close() {
      this.closed = true
      this.readyState = 2
      try { this._res?.destroy() } catch { }
      try { this._req?.destroy() } catch { }
    }
  }
}

function makeTranscript(msgCount, latestText, thinkingPrefix = '思考中') {
  const arr = []
  for (let i = 0; i < msgCount; i += 1) {
    if (i % 2 === 0) {
      arr.push({ role: 'user', text: `问题 ${i}: ` + '背景详情说明。'.repeat(25) })
    } else {
      const isLast = i === msgCount - 1
      arr.push({
        role: 'assistant',
        text: isLast ? latestText : `历史回复 ${i}: ` + '分析内容段落。'.repeat(60),
        thinking: `${thinkingPrefix} #${i}: ` + '推理步骤。'.repeat(40),
        tools: Array.from({ length: isLast ? 6 : 3 }, (_, k) => ({
          name: 'run_command',
          id: `t-${i}-${k}`,
          summary: `步骤 ${k}`,
          commandLine: `node check.js --k=${k}`,
        })),
      })
    }
  }
  return arr
}

async function waitUntil(pred, timeoutMs = 4000, stepMs = 20) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (pred()) return true
    await new Promise(r => setTimeout(r, stepMs))
  }
  return pred()
}

test('v0.9.57 Real loopback multi-task SSE stress: catch-up delta eliminates 5G resync loop, ping never drifts, and seq_mismatch re-anchors cleanly', async () => {
  let nowMs = 1_796_312_000_000
  const hub = new HubCore({ now: () => nowMs })
  const token = 'test-v0957-loopback-sse-stress-token-9999'

  const pushTick = tick => {
    nowMs += 250
    const primaryTasks = Array.from({ length: 5 }, (_, idx) => ({
      id: `agy-ide:run-${idx}`,
      title: `并发任务 ${idx}`,
      status: 'running',
      turnState: 'running',
      sessionRev: `14:${tick}:running:running:`,
      runningSummary: `🔧 正在执行第 ${tick} 步`,
      updatedAt: nowMs - idx * 1000,
      lastActivity: nowMs - idx * 1000,
      messageCount: 14,
      transcript: makeTranscript(14, `任务 ${idx} 实时正文：\n` + '流式输出段落。'.repeat(12) + `\n[tick=${tick}]`),
    }))
    // Add 2 recent idle sessions + 1 cold session
    primaryTasks.push(
      {
        id: 'agy-ide:idle-recent',
        title: '近期闲置对话',
        status: 'idle',
        updatedAt: nowMs - 10 * 60_000,
        messageCount: 14,
        transcript: makeTranscript(14, `近期闲置完整回复 tick=${tick}`),
      },
      {
        id: 'agy-ide:cold-old',
        title: '三天前旧对话',
        status: 'idle',
        updatedAt: nowMs - 72 * 3600_000,
        messageCount: 20,
        transcript: makeTranscript(14, '三天前的历史正文内容。'.repeat(40)),
      },
    )
    hub.handleHeartbeat({
      hostId: 'ccdemacbook-air',
      hostName: 'cc的MacBook Air',
      bridgeState: { tasks: primaryTasks, approvals: [], workspaces: ['/tmp/ws'] },
    })
  }

  pushTick(1)

  const { server } = createHubServer({
    hub,
    token,
    requireToken: true,
    sseMinIntervalMs: 30,
    ssePingIntervalMs: 90,
    sseMaxLifetimeMs: 60_000,
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`

  const telemetry = { stateFetches: [], sseConnections: [], sseEvents: [] }
  const LiveEventSource = createRealLoopbackEventSourceClass(baseUrl, telemetry)
  const createdSources = []
  class TrackedEventSource extends LiveEventSource {
    constructor(u) {
      super(u)
      createdSources.push(this)
    }
  }

  let hubState = { hosts: [], stateSeq: 0 }
  let activeSessionId = 'agy-ide:idle-recent'

  const sync = createSyncEngine({
    getToken: () => token,
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    getActiveSessionId: () => activeSessionId,
    apiFetch: async (url, init = {}) => {
      telemetry.stateFetches.push(url)
      return fetch(`${baseUrl}${url}`, {
        ...init,
        headers: {
          ...(init.headers || {}),
          authorization: `Bearer ${token}`,
        },
      })
    },
    EventSourceImpl: TrackedEventSource,
    documentRef: { visibilityState: 'visible', getElementById: () => null, querySelectorAll: () => [] },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
  })

  try {
    // 1. Initial lite -> full state load
    await sync.fetchState()
    assert.equal(telemetry.stateFetches[0], '/api/state?lite=1')
    await sync.fetchState({ silent: true, forceFresh: true })
    assert.equal(telemetry.stateFetches[1], '/api/state', 'full /api/state must stay canonical without ?activeSession=')
    const seqAfterFullFetch = hubState.stateSeq
    assert.ok(seqAfterFullFetch > 0)

    // 2. Simulate 5G transit delay: server advances 3 ticks across 5 running tasks BEFORE SSE connects!
    pushTick(2)
    pushTick(3)
    pushTick(4)
    const seqBeforeConnect = hub.stateSeq
    assert.ok(seqBeforeConnect > seqAfterFullFetch)

    const fetchesBeforeConnect = telemetry.stateFetches.length
    sync.connectSSE()

    const caughtUp = await waitUntil(() => hubState.stateSeq === seqBeforeConnect, 3000)
    assert.equal(caughtUp, true, `Expected SSE catch-up delta to advance client from ${seqAfterFullFetch} to ${seqBeforeConnect}, got ${hubState.stateSeq}`)
    assert.equal(
      telemetry.stateFetches.length,
      fetchesBeforeConnect,
      'Catch-up delta from servedFullStateDigests must incur ZERO extra /api/state downloads or resync loops',
    )
    assert.equal(
      telemetry.sseEvents.filter(e => e.event === 'resync').length,
      0,
      'Must emit compact state_delta instead of event: resync when clientSeq is in recent served digests',
    )

    // 3. Stress test: 20 rapid concurrent multi-task heartbeats + 90ms live pings + activeSessionId switches!
    const fetchesBeforeStress = telemetry.stateFetches.length
    for (let tick = 5; tick <= 24; tick += 1) {
      if (tick === 10) activeSessionId = 'agy-ide:cold-old'
      if (tick === 15) activeSessionId = 'agy-ide:run-2'
      if (tick === 20) activeSessionId = 'agy-ide:idle-recent'
      pushTick(tick)
      await new Promise(r => setTimeout(r, 38))
    }

    const finalStressSeq = hub.stateSeq
    const syncedAll = await waitUntil(() => hubState.stateSeq === finalStressSeq, 3000)
    assert.equal(syncedAll, true, `Expected client to stay synced to seq ${finalStressSeq}, got ${hubState.stateSeq}`)
    assert.equal(
      telemetry.stateFetches.length,
      fetchesBeforeStress,
      `Expected ZERO /api/state downloads across 20 streaming ticks + live pings, got ${telemetry.stateFetches.length - fetchesBeforeStress}`,
    )
    const liveTask0 = hubState.hosts[0].bridgeState.tasks.find(t => t.id === 'agy-ide:run-0')
    assert.match(liveTask0.transcript.at(-1).text, /\[tick=24\]/, 'lossless delta reconstruction must preserve latest streamed text')
    assert.ok(
      telemetry.sseEvents.filter(e => e.event === 'ping').length >= 2,
      'Expected live keepAlive pings to run during stress window without causing any drift',
    )

    // 4. Forced mid-stream seq_mismatch -> recovers in EXACTLY 1 /api/state fetch, re-anchors SSE,
    //    and applies 10 MORE live updates via state_delta with ZERO extra /api/state loops!
    const fetchesBeforeFault = telemetry.stateFetches.length
    const sseConnsBeforeFault = telemetry.sseConnections.length
    const activeSrc = createdSources.at(-1)
    activeSrc.injectEvent('state_delta', { prevSeq: 999990, stateSeq: 999991, hosts: [] })

    const reanchored = await waitUntil(
      () => telemetry.stateFetches.length >= fetchesBeforeFault + 1 && telemetry.sseConnections.length >= sseConnsBeforeFault + 1,
      3000,
    )
    assert.equal(reanchored, true, 'seq_mismatch recovery must fetch /api/state AND re-anchor SSE to the new stateSeq')
    // Wait briefly for new SSE connection open
    await new Promise(r => setTimeout(r, 80))

    const fetchesAfterRecovery = telemetry.stateFetches.length
    assert.equal(
      fetchesAfterRecovery,
      fetchesBeforeFault + 1,
      'seq_mismatch must recover with EXACTLY ONE /api/state fetch',
    )

    // Now push 10 more live heartbeats and verify ZERO further /api/state fetches!
    for (let tick = 25; tick <= 34; tick += 1) {
      pushTick(tick)
      await new Promise(r => setTimeout(r, 38))
    }
    const finalPostRecoverySeq = hub.stateSeq
    const postRecoverySynced = await waitUntil(() => hubState.stateSeq === finalPostRecoverySeq, 3000)
    assert.equal(postRecoverySynced, true, `Expected post-recovery SSE to reach seq ${finalPostRecoverySeq}, got ${hubState.stateSeq}`)
    assert.equal(
      telemetry.stateFetches.length,
      fetchesAfterRecovery,
      'After re-anchoring SSE, subsequent 10 updates MUST incur ZERO extra /api/state downloads',
    )
    const liveTask4 = hubState.hosts[0].bridgeState.tasks.find(t => t.id === 'agy-ide:run-4')
    assert.match(liveTask4.transcript.at(-1).text, /\[tick=34\]/)
  } finally {
    sync.closeSSE()
    await new Promise(r => server.close(r))
  }
})

test('v0.9.57 Server SSE keepAlive flushes pending coalesced delta BEFORE emitting ping (never reports future stateSeq)', async () => {
  let nowMs = 1_796_312_500_000
  const hub = new HubCore({ now: () => nowMs })
  const token = 'test-v0957-ping-race-token-5555'
  const sendHb = msg => {
    nowMs += 100
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'Mac',
      bridgeState: {
        tasks: [{ id: 't1', title: 'Ping Race', status: 'running', updatedAt: nowMs, transcript: [{ role: 'assistant', text: msg }] }],
        approvals: [],
        workspaces: [],
      },
    })
  }
  sendHb('v1')
  const st1 = hub.getFullState()

  // Deliberately long sseMinIntervalMs (220ms) vs short ssePingIntervalMs (55ms) to guarantee ping fires mid-coalesce!
  const { server } = createHubServer({
    hub,
    token,
    requireToken: true,
    sseMinIntervalMs: 220,
    ssePingIntervalMs: 55,
    sseMaxLifetimeMs: 320,
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  try {
    const { port } = server.address()
    const res = await fetch(
      `http://127.0.0.1:${port}/api/events?initial=0&delta=1&tp=1&resync=1&seq=${st1.stateSeq}&token=${token}`,
      { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } },
    )
    assert.equal(res.status, 200)
    const textPromise = res.text()

    // Trigger 2 rapid updates: 1st goes out immediately, 2nd enters 220ms pendingSseTimer right before 55ms keepAlive!
    await new Promise(r => setTimeout(r, 10))
    sendHb('v2')
    await new Promise(r => setTimeout(r, 10))
    sendHb('v3-coalesced')
    const targetSeq = hub.stateSeq

    const raw = await textPromise
    const frames = raw
      .split('\n\n')
      .map(block => {
        const evt = (/^event:\s*(.+)$/m.exec(block) || [])[1]?.trim()
        const data = (/^data:\s*(.+)$/m.exec(block) || [])[1]?.trim()
        return evt && data ? { event: evt, data: JSON.parse(data) } : null
      })
      .filter(Boolean)

    // Track the highest stateSeq delivered by `state_delta` (starting from st1.stateSeq)
    let deliveredSeq = st1.stateSeq
    let sawTargetPing = false
    for (const f of frames) {
      if (f.event === 'state_delta') {
        assert.equal(f.data.prevSeq, deliveredSeq, 'state_delta chain must stay strictly contiguous')
        deliveredSeq = f.data.stateSeq
      } else if (f.event === 'ping') {
        assert.equal(
          f.data.stateSeq,
          deliveredSeq,
          `ping stateSeq (${f.data.stateSeq}) must NEVER be ahead of delivered state_delta seq (${deliveredSeq})`,
        )
        if (f.data.stateSeq === targetSeq) sawTargetPing = true
      }
    }
    assert.equal(
      deliveredSeq,
      targetSeq,
      `coalesced v3 update must be delivered via state_delta (st1=${st1.stateSeq}, frames=${JSON.stringify(frames.map(f => [f.event, f.data?.prevSeq, f.data?.stateSeq]))})`,
    )
    assert.equal(sawTargetPing, true, 'ping must report targetSeq only AFTER state_delta delivered it')
  } finally {
    await new Promise(r => server.close(r))
  }
})

test('v0.9.57 Ancient (>24h) idle pinned sessions trim history window to 4 msgs while keeping full latest reply intact', () => {
  const now = 1_796_312_000_000
  const hub = new HubCore({ now: () => now })
  const longReply6000 = '完整置顶结论：' + '详细内容。'.repeat(1200)
  hub.handleHeartbeat({
    hostId: 'mac-mini-secondary',
    hostName: 'Secondary Mac Mini',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:old-pinned-1',
          title: '5天前置顶旧任务',
          status: 'idle',
          pinned: true,
          updatedAt: now - 5 * 24 * 3600_000,
          messageCount: 30,
          transcript: makeTranscript(14, longReply6000),
        },
        {
          id: 'agy-ide:old-unpinned-1',
          title: '普通旧任务1',
          status: 'idle',
          updatedAt: now - 6 * 24 * 3600_000,
          messageCount: 10,
          transcript: makeTranscript(10, '普通回复'),
        },
        {
          id: 'agy-ide:old-unpinned-2',
          title: '普通旧任务2',
          status: 'idle',
          updatedAt: now - 7 * 24 * 3600_000,
          messageCount: 10,
          transcript: makeTranscript(10, '普通回复2'),
        },
      ],
      approvals: [],
      workspaces: [],
    },
  })

  const state = hub.getFullState()
  const oldPinned = state.hosts[0].bridgeState.tasks.find(t => t.id === 'agy-ide:old-pinned-1')
  assert.equal(oldPinned.transcript.length, 4, 'ancient (>24h) idle pinned session should trim older history to 4 msgs')
  assert.equal(oldPinned.transcript.at(-1).text, longReply6000, 'latest reply on pinned session must remain 100% untruncated')
  assert.equal(oldPinned.wireTruncated, false, 'ancient pinned session with intact latest reply must NOT flash 全文同步中')
})

test('v0.9.57 GoalCopilot UI deduplicates concurrent boot refreshConfig bursts and skips /health when disabled', async () => {
  const origFetch = globalThis.fetch
  const origDoc = globalThis.document
  globalThis.document = { getElementById: () => null }

  try {
    // Case A: disabled plugin (even with saved pluginUrl) -> 3 concurrent calls fire ONLY 1 /config and 0 /health!
    const callsA = []
    globalThis.fetch = async url => {
      callsA.push(url)
      await new Promise(r => setTimeout(r, 25))
      return {
        ok: true,
        json: async () => ({
          ok: true,
          config: { enabled: false, pluginUrl: 'http://127.0.0.1:8789', brainTarget: 'none' },
        }),
      }
    }
    const uiA = createGoalCopilotUi({ getToken: () => 'tok-1' })
    await Promise.all([
      uiA.refreshConfig({ probeHealth: true }),
      uiA.refreshConfig({ probeHealth: true }),
      uiA.refreshConfig({ probeHealth: true }),
    ])
    assert.deepEqual(callsA, ['/api/copilot/config'], '3 concurrent boot calls on disabled plugin must fire 1 config & 0 health')

    // Case B: enabled plugin -> 3 concurrent calls fire ONLY 1 /config + 1 /health (not 6!)
    const callsB = []
    globalThis.fetch = async url => {
      callsB.push(url)
      await new Promise(r => setTimeout(r, 20))
      if (url === '/api/copilot/config') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            config: { enabled: true, pluginUrl: 'http://127.0.0.1:8789', brainTarget: 'none' },
          }),
        }
      }
      if (url === '/api/copilot/health') {
        return {
          ok: true,
          json: async () => ({ ok: true, connected: true, detail: { name: 'MockPlugin' } }),
        }
      }
      throw new Error(`Unexpected fetch ${url}`)
    }
    const uiB = createGoalCopilotUi({ getToken: () => 'tok-1' })
    const results = await Promise.all([
      uiB.refreshConfig({ probeHealth: true }),
      uiB.refreshConfig({ probeHealth: true }),
      uiB.refreshConfig({ probeHealth: true }),
    ])
    assert.deepEqual(callsB, ['/api/copilot/config', '/api/copilot/health'])
    assert.equal(results[0].connected, true)
    assert.equal(results[2].connected, true)

    // Also verify useWalkWindowBridge deduplicates concurrent /api/voice/config boot requests
    const walkBridgeSrc = readFileSync(
      resolve(process.cwd(), 'hub/web/src/voice/useWalkWindowBridge.ts'),
      'utf8',
    )
    assert.match(walkBridgeSrc, /refreshConfigInFlightRef/)
  } finally {
    globalThis.fetch = origFetch
    globalThis.document = origDoc
  }
})

test('v0.9.57 Smart video HLS error retries compact index.m3u8 once (preserving Hub RAM cache via _hr) before raw /fs/stream fallback', async () => {
  let fakeNow = 1_796_312_900_000
  const ctrl = createVideoPlaybackController({
    getHubState: () => ({ mediaTicket: 'mt-fresh-99' }),
    locationRef: { origin: 'https://harness.agentrun.vip' },
    now: () => fakeNow,
  })

  let curSrc = '/api/hosts/mac-air/fs/hls/master.m3u8?path=clip.mp4&start=480p&mt=mt-old'
  let loadCalls = 0
  const videoEl = {
    isConnected: true,
    error: { code: 2 },
    dataset: {
      fallbackSrc: '/api/hosts/mac-air/fs/stream?path=clip.mp4&mt=mt-old',
      dshHlsActive: 'native',
    },
    getAttribute: k => (k === 'src' ? curSrc : ''),
    load: () => { loadCalls += 1 },
    closest: () => null,
    get src() { return curSrc },
    set src(v) { curSrc = v },
  }

  // Error #1 on master.m3u8 -> switches to compact single-tier index.m3u8?q=480p
  await ctrl.onSmartVideoError(videoEl)
  assert.match(curSrc, /\/fs\/hls\/index\.m3u8\?.*q=480p/)
  assert.equal(videoEl.dataset.dshHlsFailed, undefined)
  assert.equal(loadCalls, 1)

  // Error #2 on index.m3u8 -> retries HLS index.m3u8 ONCE with _hr= and fresh mt (NOT raw /fs/stream, NOT _rt cache bypass!)
  fakeNow += 500
  await ctrl.onSmartVideoError(videoEl)
  assert.match(curSrc, /\/fs\/hls\/index\.m3u8\?/)
  assert.match(curSrc, /mt=mt-fresh-99/)
  assert.match(curSrc, /_hr=1796312900500/)
  assert.doesNotMatch(curSrc, /[?&]_rt=/)
  assert.equal(videoEl.dataset.dshHlsRetryTried, '1')
  assert.equal(videoEl.dataset.dshHlsFailed, undefined, '1-strike HLS hiccup must NOT fall back to raw /fs/stream yet')
  assert.equal(loadCalls, 2)

  // Error #3 on retried index.m3u8 -> NOW falls back cleanly to raw /fs/stream
  await ctrl.onSmartVideoError(videoEl)
  assert.equal(curSrc, '/api/hosts/mac-air/fs/stream?path=clip.mp4&mt=mt-old')
  assert.equal(videoEl.dataset.dshHlsFailed, '1')
  assert.equal(loadCalls, 3)
})
