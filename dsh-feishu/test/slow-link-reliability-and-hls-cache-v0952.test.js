import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { resolveConfig } from '../lib/config.js'
import {
  prepareWorkspaceHlsPlaylist,
  prepareWorkspaceHlsSegment,
  resolveHlsCacheDir,
  stopAllHlsEncoders,
} from '../lib/hls-streamer.js'
import { compactOutboundBridgeStateForHeartbeat, HubAgent } from '../lib/hub-agent.js'

test('compactOutboundBridgeStateForHeartbeat strips duplicate toolCalls, trims cold sessions, and keeps messageCount intact', () => {
  const now = Date.now()
  const bigTools = Array.from({ length: 20 }, (_, i) => ({
    name: `run_tool_${i}`,
    id: `call_${i}`,
    summary: `Executed step ${i} `.repeat(15),
    commandLine: `node script_${i}.mjs --flag `.repeat(30),
  }))
  const makeTranscript = count =>
    Array.from({ length: count }, (_, i) =>
      i % 2 === 0
        ? { role: 'user', text: `User turn ${i}: ` + 'u'.repeat(400), time: now - 10_000 + i }
        : {
          role: 'assistant',
          text: `Assistant reply ${i}: ` + 'a'.repeat(3000),
          thinking: `Long reasoning ${i}: ` + 't'.repeat(7500),
          tools: bigTools,
          toolCalls: bigTools,
          time: now - 9_000 + i,
        },
    )

  const tasks = Array.from({ length: 24 }, (_, idx) => ({
    id: `agy-ide:task-${idx}`,
    status: idx === 0 ? 'running' : 'idle',
    updatedAt: idx < 3 ? now - 5 * 60_000 : now - 5 * 60 * 60_000,
    lastActivity: idx < 3 ? now - 5 * 60_000 : now - 5 * 60 * 60_000,
    lastOutput: 'o'.repeat(2500),
    messageCount: 25,
    transcript: makeTranscript(25),
    changedFiles: Array.from({ length: 25 }, (_, f) => ({ path: `/repo/file_${f}.js`, status: 'M' })),
    artifacts: Array.from({ length: 12 }, (_, a) => ({ name: `art_${a}.md`, path: `/brain/art_${a}.md` })),
  }))

  const rawState = { tasks, approvals: [], workspaces: ['/repo'] }
  const beforeBytes = Buffer.byteLength(JSON.stringify(rawState), 'utf8')
  const compact = compactOutboundBridgeStateForHeartbeat(rawState, now)
  const afterBytes = Buffer.byteLength(JSON.stringify(compact), 'utf8')

  assert.equal(compact.tasks.length, 24)
  assert.ok(afterBytes < beforeBytes * 0.25, `expected >75% shrink, got ${beforeBytes} -> ${afterBytes}`)

  // Every message in every task must omit duplicate `toolCalls`
  for (const t of compact.tasks) {
    assert.equal(t.messageCount, 25)
    assert.equal(t.totalTranscriptCount, 25)
    for (const m of t.transcript) {
      assert.equal('toolCalls' in m, false, 'duplicate toolCalls must be stripped')
    }
  }

  // Hot task (#0) retains rich recent context (up to 16 msgs) & latest thinking/tools
  const hot = compact.tasks[0]
  assert.equal(hot.transcript.length, 16)
  const hotLastAsst = [...hot.transcript].reverse().find(m => m.role === 'assistant')
  assert.ok(hotLastAsst.tools.length === 16)
  assert.ok(hotLastAsst.thinking.length > 100 && hotLastAsst.thinking.length <= 4050)

  // Cold task (#15) is compact (4 msgs), retains a user message, and omits thinking
  const cold = compact.tasks[15]
  assert.equal(cold.transcript.length, 4)
  assert.ok(cold.transcript.some(m => m.role === 'user'))
  for (const m of cold.transcript) {
    if (m.role === 'assistant') {
      assert.equal(Boolean(m.thinking), false)
    }
  }
})

test('2-phase Command ACK prevents silent message loss on heartbeat timeout, dedupes recentResults, and skipCommandPull never swallows prompts', async () => {
  let clock = 1_700_000_000_000
  const hub = new HubCore({ now: () => clock, tokenSecret: 'ack-test-secret' })
  const hostId = 'mac-slow-link'

  // Register host
  hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    syncMeta: { bootId: 'boot-1', bootEpochMs: clock, seq: 1, capturedAt: clock },
    bridgeState: { tasks: [{ id: 'sess-1', status: 'idle', transcript: [] }], approvals: [], workspaces: [] },
  })

  // 1) Queue user prompt
  const q1 = hub.queueCommand(hostId, { type: 'prompt', agentId: 'sess-1', text: '别丢我的消息' })
  assert.equal(q1.ok, true)
  const cmdId = q1.command.id

  // 2) Fast flush (`skipCommandPull: true`) MUST NOT pull or touch queued prompt
  clock += 100
  const fastHb = hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    skipCommandPull: true,
    commandResults: [{ id: 'prev-read-1', type: 'read_file', ok: true, at: clock }],
  })
  assert.deepEqual(fastHb.commands, [])
  assert.equal(hub.hosts.get(hostId).commands.length, 1)

  // 3) Regular heartbeat pulls command, BUT response is lost in transit (host times out at 12s and never receives it!)
  clock += 200
  const lostHb = hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    syncMeta: { bootId: 'boot-1', bootEpochMs: clock, seq: 2, capturedAt: clock },
    liteHeartbeat: true,
  })
  assert.equal(lostHb.commands.length, 1)
  assert.equal(lostHb.commands[0].id, cmdId)
  // Command MUST still remain in host.commands awaiting ACK!
  assert.equal(hub.hosts.get(hostId).commands.length, 1)

  // 4) Next heartbeat after timeout (`afterHeartbeatError: true`) immediately re-delivers the unacked command!
  clock += 2000
  const retryHb = hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    afterHeartbeatError: true,
    syncMeta: { bootId: 'boot-1', bootEpochMs: clock, seq: 3, capturedAt: clock },
    liteHeartbeat: true,
  })
  assert.equal(retryHb.commands.length, 1)
  assert.equal(retryHb.commands[0].id, cmdId)
  assert.equal(retryHb.commands[0].deliveryCount, 2)

  // 5) Host now sends ACK + commandResult -> Hub removes command permanently & deduplicates retried commandResults
  clock += 500
  const ackHb = hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    ackedCommandIds: [cmdId],
    commandResults: [{ id: cmdId, type: 'prompt', ok: true, at: clock, message: 'delivered' }],
    syncMeta: { bootId: 'boot-1', bootEpochMs: clock, seq: 4, capturedAt: clock },
    liteHeartbeat: true,
  })
  assert.deepEqual(ackHb.commands, [])
  assert.equal(hub.hosts.get(hostId).commands.length, 0)

  // Duplicate retry of same commandResult must NOT duplicate recentResults or totalCommandsExecuted
  const beforeExecuted = hub.totalCommandsExecuted
  hub.handleHeartbeat({
    hostId,
    hostName: 'Slow Link Mac',
    supportsCommandAck: true,
    commandResults: [{ id: cmdId, type: 'prompt', ok: true, at: clock, message: 'delivered' }],
    syncMeta: { bootId: 'boot-1', bootEpochMs: clock, seq: 5, capturedAt: clock },
    liteHeartbeat: true,
  })
  assert.equal(hub.totalCommandsExecuted, beforeExecuted)
  const matchingResults = hub.hosts.get(hostId).recentResults.filter(r => r && r.id === cmdId)
  assert.equal(matchingResults.length, 1)
})

test('HubAgent end-to-end survives dropped heartbeat response without losing prompt and never executes twice', async () => {
  const hub = new HubCore({ tokenSecret: 'agent-ack-e2e' })
  const { fetchAdapter } = createHubServer({ hub, token: 'agent-ack-e2e', requireToken: true })
  const cfg = resolveConfig({
    appId: 'cli_ack',
    allowedOpenIds: ['ou_ack'],
    hubUrl: 'http://hub.local',
    hubToken: 'agent-ack-e2e',
    hostId: 'mac-ack-e2e',
    hostName: 'Ack E2E Mac',
    enableAntigravityIde: false,
    enableExternalHarnesses: false,
  })

  let dropNextHeartbeatResponse = false
  const executedPrompts = []
  const wrappedFetch = async (url, opts) => {
    const res = await fetchAdapter(url, opts)
    if (dropNextHeartbeatResponse && String(url).includes('/api/heartbeat')) {
      dropNextHeartbeatResponse = false
      // Hub ALREADY processed this POST /api/heartbeat, now simulate TCP drop before Mac reads response!
      throw new Error('heartbeat timeout after 12000ms')
    }
    return res
  }

  const agent = new HubAgent({
    config: cfg,
    bridge: {
      setHubAgent() {},
      getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }),
      executeHubCommand: async cmd => {
        if (cmd?.type === 'prompt') executedPrompts.push(cmd.text)
        return { ok: true, message: 'ok' }
      },
      agents: { list: () => [], get: () => undefined },
    },
    fetchImpl: wrappedFetch,
    logger: { info() {}, warn() {}, error() {} },
  })

  try {
    // Initial registration tick
    await agent.tick()

    // Queue a prompt, then drop the next heartbeat response AFTER Hub handles it
    const q = hub.queueCommand('mac-ack-e2e', { type: 'prompt', agentId: 'sess-x', text: '重要消息不能丢' })
    assert.equal(q.ok, true)
    dropNextHeartbeatResponse = true

    // Tick 1: Hub receives heartbeat & delivers command, but Mac throws timeout before reading body
    await agent.tick()
    assert.equal(executedPrompts.length, 0)
    assert.equal(agent.lastHeartbeatFailed, true)
    assert.equal(hub.hosts.get('mac-ack-e2e').commands.length, 1, 'Hub must retain unacked command')

    // Tick 2: Mac reconnects with afterHeartbeatError=true -> Hub redelivers -> Mac executes!
    await agent.tick()
    assert.deepEqual(executedPrompts, ['重要消息不能丢'])
    assert.equal(agent.lastHeartbeatFailed, false)

    // Tick 3: Mac flushes ACK + commandResult -> Hub clears command queue; Mac never executes twice!
    await agent.tick()
    assert.deepEqual(executedPrompts, ['重要消息不能丢'])
    assert.equal(hub.hosts.get('mac-ack-e2e').commands.length, 0)
  } finally {
    agent.stop()
  }
})

test('Hub HLS RAM LRU cache serves replay segments in 0ms without hitting host again', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'dsh-hls-cache-'))
  try {
    const wsDir = join(tmpDir, 'ws')
    const dshHome = join(tmpDir, 'dsh')
    await mkdir(wsDir, { recursive: true })
    await mkdir(dshHome, { recursive: true })
    await writeFile(join(wsDir, 'replay_test.mp4'), Buffer.alloc(12 * 1024 * 1024, 0x22))

    const fakeTsPayload = Buffer.alloc(188 * 128, 0x47)
    const mockExec = async (cmd, args = []) => {
      if (cmd === 'ffmpeg' && args[0] === '-version') return { stdout: 'ffmpeg version 8.0', stderr: '' }
      if (cmd === 'ffprobe') return { stdout: '12.000\n', stderr: '' }
      return { stdout: '', stderr: '' }
    }

    const hub = new HubCore({ tokenSecret: 'hls-cache-token' })
    const { fetchAdapter } = createHubServer({ hub, token: 'hls-cache-token', requireToken: true })
    const cfg = resolveConfig({
      appId: 'cli_hlsc',
      allowedOpenIds: ['ou_hlsc'],
      hubUrl: 'http://hub.local',
      hubToken: 'hls-cache-token',
      hostId: 'mac-hls-cache',
      hostName: 'Cache Mac',
      dshHome,
      defaultCwd: wsDir,
      enableAntigravityIde: false,
      enableExternalHarnesses: false,
    })
    const agent = new HubAgent({
      config: cfg,
      bridge: {
        setHubAgent() {},
        getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [wsDir] }),
        agents: { list: () => [], get: () => undefined },
      },
      fetchImpl: fetchAdapter,
      execImpl: mockExec,
      logger: { info() {}, warn() {}, error() {} },
    })
    hub.handleHeartbeat({
      hostId: 'mac-hls-cache',
      hostName: 'Cache Mac',
      bridgeState: { tasks: [], approvals: [], workspaces: [wsDir] },
    })

    let hostSegmentFetches = 0
    const unsubFs = hub.onHostFsRequest((hid, fsReq) => {
      if (hid === 'mac-hls-cache') {
        if (fsReq.op === 'hls_segment') hostSegmentFetches += 1
        void agent.handleFastFsRequest(fsReq)
      }
    })

    try {
      const mt = hub.getFullState().mediaTicket
      const m3u8Res = await fetchAdapter(
        `http://hub.local/api/hosts/mac-hls-cache/fs/hls/index.m3u8?path=replay_test.mp4&cwd=${encodeURIComponent(wsDir)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(m3u8Res.status, 200)
      const m3u8Text = await m3u8Res.text()
      const segLine = m3u8Text.split('\n').find(l => l.startsWith('/api/hosts/mac-hls-cache/fs/hls/seg_00000.ts'))
      assert.ok(segLine && segLine.includes('v='), 'playlist segment URLs must embed sessionHash v= for cache safety')

      stopAllHlsEncoders()
      const hlsRoot = resolveHlsCacheDir(dshHome)
      const sessionDirs = await readdir(hlsRoot)
      await writeFile(join(hlsRoot, sessionDirs[0], 'seg_00000.ts'), fakeTsPayload)

      // 1st play: fetches from host and populates Hub RAM LRU cache
      const play1 = await fetchAdapter(`http://hub.local${segLine}`)
      assert.equal(play1.status, 200)
      assert.equal(play1.headers.get('x-dsh-hub-cache'), null)
      assert.equal(Buffer.from(await play1.arrayBuffer()).equals(fakeTsPayload), true)
      assert.equal(hostSegmentFetches, 1)

      // 2nd play (replay!): served directly from Hub RAM cache with ZERO host round-trip!
      const play2 = await fetchAdapter(`http://hub.local${segLine}`)
      assert.equal(play2.status, 200)
      assert.equal(play2.headers.get('x-dsh-hub-cache'), '1')
      assert.equal(Buffer.from(await play2.arrayBuffer()).equals(fakeTsPayload), true)
      assert.equal(hostSegmentFetches, 1, 'replay MUST hit Hub RAM cache and never re-fetch from host')
    } finally {
      unsubFs()
      agent.stop()
    }
  } finally {
    stopAllHlsEncoders()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('HLS smart fallback switches oversized copy segments (>750 KiB) to pv720 for fast start while raw=1 keeps lossless copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-hls-oversized-'))
  try {
    const dshHome = join(root, 'dsh')
    const vidPath = join(root, 'huge_gop_39s.mp4')
    await mkdir(dshHome, { recursive: true })
    const size = 7_800_000 // ~1.6 Mbps for 39s -> initially eligible for lossless copy
    await writeFile(vidPath, Buffer.alloc(size, 0x11))

    const spawnedModes = []
    const mockSpawn = (_cmd, args = []) => {
      const proc = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.kill = () => {}
      const isCopy = args.includes('copy')
      spawnedModes.push(isCopy ? 'copy' : 'pv720')
      const liveM3u8Path = args[args.length - 1]
      const segDir = join(liveM3u8Path, '..')
      setTimeout(async () => {
        if (isCopy) {
          // Simulate 8.8s / 1.66 MB first keyframe segment!
          await writeFile(join(segDir, 'seg_00000.ts'), Buffer.alloc(1_660_000, 0x47))
          await writeFile(join(segDir, 'seg_00001.ts'), Buffer.alloc(900_000, 0x47))
          await writeFile(
            liveM3u8Path,
            '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:9\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:8.800000,\nseg_00000.ts\n#EXTINF:5.000000,\nseg_00001.ts\n#EXT-X-ENDLIST\n',
            'utf8',
          )
        } else {
          // pv720 produces compact 320 KB 4s segment!
          await writeFile(join(segDir, 'seg_00000.ts'), Buffer.alloc(320_000, 0x47))
        }
        proc.emit('exit', 0)
      }, 20)
      return proc
    }
    const mockExec = async (cmd, args = []) => {
      if (cmd === 'ffmpeg' && args[0] === '-version') return { stdout: 'ffmpeg version 8.0', stderr: '' }
      if (cmd === 'ffprobe') return { stdout: '39.000\n', stderr: '' }
      return { stdout: '', stderr: '' }
    }
    const info = { size, mtimeMs: Date.now() }
    const videoProbe = { codec: 'avc1', universalDirectPlay: true, durationSec: 39 }

    // 1) Non-raw play detects 1.66 MB seg_00000 and auto-switches to pv720!
    const pl = await prepareWorkspaceHlsPlaylist(
      { realFile: vidPath, info },
      { videoProbe, raw: false, dshHome, execImpl: mockExec, spawnImpl: mockSpawn, prewarmFirstSegmentMs: 400 },
    )
    assert.equal(pl.ok, true)
    assert.equal(pl.mode, 'pv720')
    assert.ok(pl.sessionHash)
    assert.deepEqual(spawnedModes, ['copy', 'pv720'])

    // Subsequent segment request also uses pv720 without reverting to oversized copy
    const seg0 = await prepareWorkspaceHlsSegment(
      { realFile: vidPath, info },
      'seg_00000.ts',
      { videoProbe, raw: false, dshHome, execImpl: mockExec, spawnImpl: mockSpawn },
    )
    assert.equal(seg0.ok, true)
    assert.equal(seg0.variant, 'hls-pv720')
    assert.equal(seg0.byteLength, 320_000)

    // 2) Explicit raw=true honors lossless copy mode
    const plRaw = await prepareWorkspaceHlsPlaylist(
      { realFile: vidPath, info },
      { videoProbe, raw: true, dshHome, execImpl: mockExec, spawnImpl: mockSpawn, prewarmFirstSegmentMs: 400 },
    )
    assert.equal(plRaw.ok, true)
    assert.equal(plRaw.mode, 'copy')
  } finally {
    stopAllHlsEncoders()
    await rm(root, { recursive: true, force: true })
  }
})

test('HubAgent caps concurrent binary fs-tunnel uploads to prevent starving heartbeat on slow links', async () => {
  const cfg = resolveConfig({
    appId: 'cli_cap',
    allowedOpenIds: ['ou_cap'],
    hubUrl: 'http://hub.local',
    hubToken: 'tok',
    hostId: 'mac-cap',
    hostName: 'Cap Mac',
    enableAntigravityIde: false,
    enableExternalHarnesses: false,
  })
  const agent = new HubAgent({
    config: cfg,
    bridge: { setHubAgent() {}, getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [] }), agents: { list: () => [], get: () => undefined } },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    logger: { info() {}, warn() {}, error() {} },
  })
  agent.maxConcurrentFsUploads = 2

  let active = 0
  let peak = 0
  let completed = 0
  const runFakeUpload = async id => {
    const acquired = await agent.acquireFsUploadSlot(id)
    if (!acquired) return
    active += 1
    peak = Math.max(peak, active)
    await new Promise(r => setTimeout(r, 35))
    active -= 1
    completed += 1
    agent.releaseFsUploadSlot()
  }

  // Launch 5 concurrent uploads; abort #4 while it is waiting in the queue
  const p = [
    runFakeUpload('r1'),
    runFakeUpload('r2'),
    runFakeUpload('r3'),
    runFakeUpload('r4'),
    runFakeUpload('r5'),
  ]
  agent.abortFastFsRequest('r4')
  await Promise.all(p)

  assert.equal(peak, 2, 'at most 2 concurrent binary uploads should run simultaneously')
  assert.equal(completed, 4, 'aborted queued upload must bail out cleanly without running')
  agent.stop()
})

test('HubAgent prioritizes download=true ahead of background HLS segments and recovers from stalled fs-tunnel uploads with 502 fast-fail', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-fs-tunnel-prio-'))
  const sampleFile = join(root, 'clip.mp4')
  await writeFile(sampleFile, Buffer.alloc(128 * 1024, 0x42))
  const postedStatuses = []
  let stallFirstUpload = true

  try {
    const cfg = resolveConfig({
      appId: 'cli_prio',
      allowedOpenIds: ['ou_prio'],
      hubUrl: 'http://hub.local',
      hubToken: 'tok',
      hostId: 'mac-prio',
      hostName: 'Prio Mac',
      defaultWorkspace: root,
      enableAntigravityIde: false,
      enableExternalHarnesses: false,
    })
    const agent = new HubAgent({
      config: cfg,
      bridge: { setHubAgent() {}, getSnapshotState: () => ({ tasks: [], approvals: [], workspaces: [root] }), agents: { list: () => [], get: () => undefined } },
      fetchImpl: async (url, init = {}) => {
        const u = String(url)
        if (u.includes('/api/fs-tunnel/') && init.headers?.['x-fs-meta']) {
          if (stallFirstUpload) {
            stallFirstUpload = false
            // Simulate a hung TCP socket that never consumes body until aborted by stall watchdog
            return new Promise((_, reject) => {
              init.signal?.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true })
            })
          }
          // Drain stream cleanly on healthy upload
          if (init.body && typeof init.body.getReader === 'function') {
            const reader = init.body.getReader()
            while (true) {
              const { done } = await reader.read()
              if (done) break
            }
          }
          postedStatuses.push({ kind: 'binary', url: u })
          return { ok: true, status: 200, json: async () => ({ ok: true }) }
        }
        if (u.includes('/api/fs-tunnel/') && typeof init.body === 'string') {
          const parsed = JSON.parse(init.body)
          postedStatuses.push({ kind: 'meta', status: parsed?.meta?.status, error: parsed?.meta?.error })
          return { ok: true, status: 200, json: async () => ({ ok: true }) }
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      },
      logger: { info() {}, warn() {}, error() {} },
    })
    agent.maxConcurrentFsUploads = 1
    agent.fsUploadStallTimeoutMs = 550
    agent.fsUploadTimeoutMs = 1500

    // 1. Verify priority ordering: download (prio 2) jumps ahead of queued HLS (prio 0)
    const order = []
    const hold1 = await agent.acquireFsUploadSlot('hold', { priority: 0 })
    assert.equal(hold1, true)
    const pHls = agent.acquireFsUploadSlot('hls-q', { priority: 0 }).then(ok => {
      if (ok) {
        order.push('hls-q')
        agent.releaseFsUploadSlot()
      }
    })
    const pDl = agent.acquireFsUploadSlot('dl-q', { priority: 2 }).then(ok => {
      if (ok) {
        order.push('dl-q')
        agent.releaseFsUploadSlot()
      }
    })
    agent.releaseFsUploadSlot()
    await Promise.all([pHls, pDl])
    assert.deepEqual(order, ['dl-q', 'hls-q'], 'explicit download must jump ahead of queued HLS segment')

    // 2. Verify stalled upload times out via stall watchdog, reports 502 to Hub, and releases slot cleanly
    await agent.handleFastFsRequest({
      reqId: 'req-stall-1',
      op: 'stream',
      path: 'clip.mp4',
      cwd: root,
      download: true,
      rangeHeader: 'bytes=0-65535',
    })
    assert.equal(agent.activeFsUploadSlots, 0, 'upload slot MUST be released after stalled upload aborts')
    assert.ok(
      postedStatuses.some(p => p.kind === 'meta' && p.status === 502),
      'stalled binary upload must fast-fail with 502 meta back to Hub instead of hanging 60s silently',
    )

    // 3. Subsequent download succeeds immediately because slot was not leaked
    await agent.handleFastFsRequest({
      reqId: 'req-ok-2',
      op: 'stream',
      path: 'clip.mp4',
      cwd: root,
      download: true,
      rangeHeader: 'bytes=0-65535',
    })
    assert.equal(agent.activeFsUploadSlots, 0)
    assert.ok(postedStatuses.some(p => p.kind === 'binary' && p.url.includes('req-ok-2')))
    agent.stop()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
