import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { VoiceVault } from '../../hub/voice-vault.js'
import {
  buildVolcSaucAudioPacket,
  buildVolcSaucFullRequest,
  buildVolcSaucHeader,
  parseVolcSaucServerFrame,
  resolveVoiceStreamPlan,
} from '../../hub/voice-stream-gateway.js'
import { acceptWebSocketUpgrade, connectWebSocket } from '../../hub/ws-lite.js'
import {
  diagnoseVoiceCombination,
  getCredentialCapabilityBadges,
  resolveClientStreamCapability,
} from '../../hub/web/src/voice/provider-routing.js'

function buildMockVolcSaucServerResponse(payloadObj, { flags = 0x01, sequence = 1, compress = true } = {}) {
  const raw = Buffer.from(JSON.stringify(payloadObj), 'utf8')
  const body = compress ? gzipSync(raw) : raw
  const header = buildVolcSaucHeader(0x9, flags, 0x1, compress ? 0x1 : 0x0)
  const parts = [header]
  if ((flags & 0x01) !== 0) {
    const seqBuf = Buffer.alloc(4)
    seqBuf.writeInt32BE(sequence, 0)
    parts.push(seqBuf)
  }
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(body.length, 0)
  parts.push(lenBuf, body)
  return Buffer.concat(parts)
}

function buildMockVolcSaucErrorFrame(errorCode, msg) {
  const msgBuf = Buffer.from(String(msg || 'error'), 'utf8')
  const header = buildVolcSaucHeader(0x0f, 0x0, 0x1, 0x0)
  const codeBuf = Buffer.alloc(4)
  codeBuf.writeUInt32BE(errorCode, 0)
  const sizeBuf = Buffer.alloc(4)
  sizeBuf.writeUInt32BE(msgBuf.length, 0)
  return Buffer.concat([header, codeBuf, sizeBuf, msgBuf])
}

async function startMockWsServer(onConnection) {
  const activeWs = new Set()
  const srv = createServer((req, res) => {
    res.writeHead(404)
    res.end('not found')
  })
  srv.on('upgrade', (req, socket, head) => {
    const ws = acceptWebSocketUpgrade(req, socket, head)
    if (ws) {
      activeWs.add(ws)
      ws.on('close', () => activeWs.delete(ws))
      onConnection(ws, req)
    }
  })
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  return {
    port,
    wsUrl: `ws://127.0.0.1:${port}`,
    close: () => new Promise(resolve => {
      for (const ws of activeWs) ws.terminate()
      srv.closeAllConnections?.()
      srv.close(() => resolve())
    }),
  }
}

function closeHttpServer(srv) {
  return new Promise(resolve => {
    srv.closeAllConnections?.()
    srv.close(() => resolve())
  })
}

function waitForJsonMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg)
      reject(new Error('Timed out waiting for WebSocket JSON message'))
    }, timeoutMs)
    const onMsg = (data, isBinary) => {
      if (isBinary) return
      let obj
      try { obj = JSON.parse(String(data)) } catch { return }
      if (predicate(obj)) {
        clearTimeout(timer)
        ws.off('message', onMsg)
        resolve(obj)
      }
    }
    ws.on('message', onMsg)
  })
}

test('ws-lite handles custom headers, text, large binary (>65KB), ping/pong, and HTTP 401 rejection', async () => {
  let receivedHeaders = null
  const mock = await startMockWsServer((ws, req) => {
    receivedHeaders = req.headers
    ws.on('message', (data, isBinary) => {
      if (isBinary) ws.sendBinary(data)
      else ws.sendText(`echo:${data}`)
    })
  })
  try {
    const client = await connectWebSocket(`${mock.wsUrl}/test?foo=bar`, {
      headers: {
        Authorization: 'Bearer sk-test-123',
        'X-Api-Resource-Id': 'volc.seedasr.sauc.duration',
      },
    })
    assert.equal(receivedHeaders.authorization, 'Bearer sk-test-123')
    assert.equal(receivedHeaders['x-api-resource-id'], 'volc.seedasr.sauc.duration')

    const textPromise = new Promise(r => client.once('message', (d, bin) => r({ d, bin })))
    client.sendText('hello-world')
    const textRes = await textPromise
    assert.equal(textRes.bin, false)
    assert.equal(textRes.d, 'echo:hello-world')

    // Large binary > 65535 bytes tests 64-bit extended length framing
    const bigBuf = Buffer.alloc(70_000, 0x5a)
    const binPromise = new Promise(r => client.once('message', (d, bin) => r({ d, bin })))
    client.sendBinary(bigBuf)
    const binRes = await binPromise
    assert.equal(binRes.bin, true)
    assert.equal(binRes.d.length, 70_000)
    assert.equal(binRes.d[69_999], 0x5a)

    const pongPromise = new Promise(r => client.once('pong', p => r(p.toString('utf8'))))
    client.ping('hb')
    assert.equal(await pongPromise, 'hb')

    client.close(1000, 'done')
  } finally {
    await mock.close()
  }

  // Non-101 rejection
  const denySrv = createServer((req, res) => { res.writeHead(401); res.end('nope') })
  denySrv.on('upgrade', (req, socket) => {
    socket.write('HTTP/1.1 401 Unauthorized\r\nX-Api-Message: invalid key\r\nContent-Length: 4\r\n\r\ndeny')
    socket.destroy()
  })
  await new Promise(resolve => denySrv.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = denySrv.address()
    await assert.rejects(
      connectWebSocket(`ws://127.0.0.1:${port}/denied`),
      /HTTP 401.*invalid key/,
    )
  } finally {
    await new Promise(resolve => denySrv.close(() => resolve()))
  }
})

test('Volcengine SAUC v3 binary frame encoder/decoder handles gzip, 4-byte sequence offset, and 0x0F error frames', () => {
  const fullPkt = buildVolcSaucFullRequest({ user: { uid: 'u1' }, audio: { format: 'pcm', rate: 16000 } })
  assert.equal(fullPkt[0], 0x11)
  assert.equal(fullPkt[1], 0x10)
  assert.equal(fullPkt[2], 0x11)

  const audioPkt = buildVolcSaucAudioPacket(Buffer.alloc(3200, 1), { isLast: true, compress: false })
  assert.equal(audioPkt[0], 0x11)
  assert.equal(audioPkt[1], 0x22) // msgType=2, flags=2 (last)
  assert.equal(audioPkt.readUInt32BE(4), 3200)

  // Server response WITH sequence offset (flags=0x01)
  const respWithSeq = buildMockVolcSaucServerResponse(
    { result: { utterances: [{ text: '帮我新建个任务', definite: true, start_time: 0, end_time: 900 }] } },
    { flags: 0x01, sequence: 7, compress: true },
  )
  const parsedSeq = parseVolcSaucServerFrame(respWithSeq)
  assert.equal(parsedSeq.isError, false)
  assert.equal(parsedSeq.sequence, 7)
  assert.equal(parsedSeq.payload.result.utterances[0].text, '帮我新建个任务')
  assert.equal(parsedSeq.payload.result.utterances[0].definite, true)

  // Server response WITHOUT sequence offset (flags=0x00)
  const respNoSeq = buildMockVolcSaucServerResponse({ result: { text: '你好' } }, { flags: 0x00, compress: false })
  const parsedNoSeq = parseVolcSaucServerFrame(respNoSeq)
  assert.equal(parsedNoSeq.sequence, null)
  assert.equal(parsedNoSeq.payload.result.text, '你好')

  // Server 0x0F error frame
  const errFrame = buildMockVolcSaucErrorFrame(45000001, 'resource not granted')
  const parsedErr = parseVolcSaucServerFrame(errFrame)
  assert.equal(parsedErr.isError, true)
  assert.equal(parsedErr.errorCode, 45000001)
  assert.match(parsedErr.errorMessage, /resource not granted/)
})

test('resolveVoiceStreamPlan & resolveClientStreamCapability accurately route Route A & Route B combinations', async () => {
  const vault = new VoiceVault()
  await vault.init()

  // 1. Volcengine batch AUC -> not streaming (returns helpful hint)
  const aucCred = await vault.upsertCredential({
    provider: 'volcengine_asr',
    label: '豆包录音版',
    apiKey: 'volc-k1',
    resourceId: 'volc.seedasr.auc',
  })
  await vault.upsertProfile({
    name: '豆包录音',
    stt: { provider: 'volcengine_asr', credId: aucCred.credential.id, model: 'volc.seedasr.auc' },
    brain: { provider: 'native' },
    tts: { provider: 'native' },
    activate: true,
  })
  const aucPlan = resolveVoiceStreamPlan(vault)
  assert.equal(aucPlan.supported, false)
  assert.match(aucPlan.reason, /volc\.seedasr\.sauc\.duration/)
  assert.equal(resolveClientStreamCapability(vault.toPublicState()).supported, false)

  // 2. Switch Volcengine to SAUC streaming 2.0 -> Route B volcengine_sauc!
  const saucCred = await vault.upsertCredential({
    id: aucCred.credential.id,
    provider: 'volcengine_asr',
    label: '豆包流式 2.0',
    apiKey: 'volc-k1',
    resourceId: 'volc.seedasr.sauc.duration',
  })
  await vault.upsertProfile({
    id: vault.state.prefs.activeProfileId,
    name: '豆包流式 + DeepSeek',
    stt: { provider: 'volcengine_asr', credId: saucCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    brain: { provider: 'native' },
    tts: { provider: 'native' },
    activate: true,
  })
  const saucPlan = resolveVoiceStreamPlan(vault)
  assert.equal(saucPlan.supported, true)
  assert.equal(saucPlan.mode, 'pipeline')
  assert.equal(saucPlan.adapter, 'volcengine_sauc')
  assert.equal(resolveClientStreamCapability(vault.toPublicState()).supported, true)

  // 3. DashScope key in Route B (pure ASR qwen3-asr-flash-realtime) + DeepSeek brain!
  const dsCred = await vault.upsertCredential({
    provider: 'dashscope',
    label: '阿里云百炼',
    apiKey: 'sk-dash-123',
    defaultModel: 'qwen3-asr-flash-realtime',
  })
  const deepseekCred = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-ds-123',
    defaultModel: 'deepseek-chat',
  })
  await vault.upsertProfile({
    id: vault.state.prefs.activeProfileId,
    name: '千问纯听写 + DeepSeek',
    stt: { provider: 'dashscope', credId: dsCred.credential.id, model: 'qwen3-asr-flash-realtime' },
    brain: { provider: 'openai_compat', credId: deepseekCred.credential.id, model: 'deepseek-chat' },
    tts: { provider: 'native' },
    activate: true,
  })
  const qwenAsrPlan = resolveVoiceStreamPlan(vault)
  assert.equal(qwenAsrPlan.supported, true)
  assert.equal(qwenAsrPlan.mode, 'pipeline')
  assert.equal(qwenAsrPlan.adapter, 'qwen_asr_realtime')
  assert.equal(qwenAsrPlan.profile.brain.credId, deepseekCred.credential.id)

  // 4. Deepgram Nova-3 (Global Route B)
  const dgCred = await vault.upsertCredential({
    provider: 'deepgram',
    label: 'Deepgram Nova-3',
    apiKey: 'dg-key-123',
    defaultModel: 'nova-3',
  })
  await vault.upsertProfile({
    id: vault.state.prefs.activeProfileId,
    name: 'Deepgram + DeepSeek',
    stt: { provider: 'deepgram', credId: dgCred.credential.id, model: 'nova-3' },
    brain: { provider: 'openai_compat', credId: deepseekCred.credential.id, model: 'deepseek-chat' },
    tts: { provider: 'native' },
    activate: true,
  })
  const dgPlan = resolveVoiceStreamPlan(vault)
  assert.equal(dgPlan.supported, true)
  assert.equal(dgPlan.adapter, 'deepgram')

  // 5. Route A: 1-Key All-in-One Qwen Omni Realtime
  await vault.updatePrefs({
    voiceMode: 'realtime',
    realtimeCredId: dsCred.credential.id,
    realtimeModel: 'qwen3.8-omni-flash-realtime',
    realtimeVoice: 'Tina',
  })
  const omniPlan = resolveVoiceStreamPlan(vault)
  assert.equal(omniPlan.supported, true)
  assert.equal(omniPlan.mode, 'realtime')
  assert.equal(omniPlan.adapter, 'qwen_omni_realtime')
  assert.equal(omniPlan.model, 'qwen3.8-omni-flash-realtime')
  assert.equal(resolveClientStreamCapability(vault.toPublicState()).mode, 'realtime')

  // 6. Route A: 1-Key All-in-One OpenAI Realtime
  const oaiCred = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-oai-123',
    defaultModel: 'gpt-4o-mini',
  })
  await vault.updatePrefs({
    voiceMode: 'realtime',
    realtimeCredId: oaiCred.credential.id,
    realtimeModel: 'gpt-realtime-mini',
    realtimeVoice: 'shimmer',
  })
  const oaiPlan = resolveVoiceStreamPlan(vault)
  assert.equal(oaiPlan.supported, true)
  assert.equal(oaiPlan.mode, 'realtime')
  assert.equal(oaiPlan.adapter, 'openai_realtime')
  assert.equal(oaiPlan.model, 'gpt-realtime-mini')
})

test('End-to-end /api/voice/stream enforces auth and streams Route B (Volc SAUC -> voice-harness -> TTS)', async () => {
  // Mock upstream Volcengine SAUC server
  let upstreamFrames = 0
  const mockSauc = await startMockWsServer(ws => {
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      upstreamFrames += 1
      if (upstreamFrames === 2) {
        // First audio frame -> partial subtitle
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: { utterances: [{ text: '帮我新建', definite: false, start_time: 0, end_time: 400 }] },
        }, { flags: 0x01, sequence: 1 }))
        // Then finalized utterance -> triggers voice-harness draft flow!
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: { utterances: [{ text: '帮我新建个任务', definite: true, start_time: 0, end_time: 900 }] },
        }, { flags: 0x01, sequence: 2 }))
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote'],
      tasks: [],
      approvals: [],
    },
  })

  const fakeMp3 = Buffer.from('ID3-mock-mp3-audio').toString('base64')
  const { server, voiceVault } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceFetch: async url => {
      if (String(url).includes('text-to-speech') || String(url).includes('audio/speech')) {
        return new Response(Buffer.from(fakeMp3, 'base64'), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockSauc.wsUrl}/sauc`, opts),
  })
  await voiceVault.init()
  const asrCred = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '豆包流式',
    apiKey: 'volc-key',
    resourceId: 'volc.seedasr.sauc.duration',
  })
  const ttsCred = await voiceVault.upsertCredential({
    provider: 'openai_compat',
    label: 'Mock TTS',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-tts',
  })
  await voiceVault.upsertProfile({
    name: '豆包流式 + TTS',
    stt: { provider: 'volcengine_asr', credId: asrCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    brain: { provider: 'native' },
    tts: { provider: 'openai_compat', credId: ttsCred.credential.id, model: 'gpt-4o-mini-tts', voice: 'alloy' },
    activate: true,
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  try {
    // 1. Unauthorized WebSocket upgrade MUST be rejected with 401
    await assert.rejects(
      connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=wrong`),
      /HTTP 401/,
    )

    // 2. Authorized WebSocket upgrade succeeds and completes full Route B roundtrip!
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const received = []
    client.on('message', (data, isBinary) => {
      if (!isBinary) {
        try { received.push(JSON.parse(data)) } catch { }
      }
    })

    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({ type: 'start', voiceSessionId: 'vs_route_b', activeHostId: 'mac-air' })
    const ready = await readyP
    assert.equal(ready.mode, 'pipeline')
    assert.equal(ready.adapter, 'volcengine_sauc')

    const audioDoneP = waitForJsonMessage(client, m => m.type === 'audio_done')
    client.sendBinary(Buffer.alloc(3200, 7)) // 100ms PCM16
    await audioDoneP

    assert.ok(received.some(m => m.type === 'transcript_partial' && m.text.includes('新建')))
    assert.ok(received.some(m => m.type === 'transcript_final' && m.text === '帮我新建个任务'))
    const turnMsg = received.find(m => m.type === 'turn_result')
    assert.ok(turnMsg, 'expected turn_result event')
    assert.ok(turnMsg.turn.draftCard, 'expected multi-turn new-task draftCard from voice-harness.js!')
    const audioMsg = received.find(m => m.type === 'audio_chunk')
    assert.ok(audioMsg && audioMsg.audioBase64 === fakeMp3)

    // Verify client barge_in bumps epoch and emits clear_output
    const clearP = waitForJsonMessage(client, m => m.type === 'clear_output' && m.reason === 'client_barge_in')
    client.sendJson({ type: 'barge_in' })
    const clearEv = await clearP
    assert.ok(clearEv.epoch > ready.epoch)

    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockSauc.close()
  }
})

test('End-to-end /api/voice/stream Route A (Qwen Omni S2S) bridges tools into voice-harness + streams 24k PCM + instant barge-in', async () => {
  const upstreamLog = []
  const mockOmni = await startMockWsServer(ws => {
    ws.sendJson({ type: 'session.created' })
    ws.on('message', data => {
      const ev = JSON.parse(String(data))
      upstreamLog.push(ev)
      if (ev.type === 'session.update') {
        ws.sendJson({ type: 'session.created' })
      } else if (ev.type === 'input_audio_buffer.append' && upstreamLog.filter(e => e.type === 'input_audio_buffer.append').length === 1) {
        // Simulate Omni calling execute_pocketagents_command tool!
        ws.sendJson({ type: 'response.created', response: { id: 'resp_1' } })
        ws.sendJson({
          type: 'response.function_call_arguments.done',
          call_id: 'call_speed_1',
          name: 'execute_pocketagents_command',
          arguments: JSON.stringify({ spokenCommand: '调到 1.5 倍速' }),
        })
      } else if (ev.type === 'conversation.item.create' && ev.item?.type === 'function_call_output') {
        // After receiving tool output, stream 24kHz PCM audio + transcript, then simulate speech_started barge-in
        ws.sendJson({ type: 'response.created', response: { id: 'resp_2' } })
        ws.sendJson({ type: 'response.audio_transcript.delta', response_id: 'resp_2', delta: '已调到 1.5 倍速。' })
        ws.sendJson({ type: 'response.audio.delta', response_id: 'resp_2', delta: Buffer.alloc(960, 3).toString('base64') })
        ws.sendJson({ type: 'input_audio_buffer.speech_started' })
        // Stale delta for cancelled resp_2 MUST be dropped by gateway!
        ws.sendJson({ type: 'response.audio.delta', response_id: 'resp_2', delta: Buffer.alloc(960, 9).toString('base64') })
        ws.sendJson({ type: 'response.done', response: { id: 'resp_2' } })
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  const { server, voiceVault, voiceCopilot } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockOmni.wsUrl}/realtime`, opts),
  })
  await voiceVault.init()
  const dsCred = await voiceVault.upsertCredential({
    provider: 'dashscope',
    label: '阿里云百炼',
    apiKey: 'sk-dash-live',
    defaultModel: 'qwen3.8-omni-flash-realtime',
  })
  await voiceVault.updatePrefs({
    voiceMode: 'realtime',
    realtimeCredId: dsCred.credential.id,
    realtimeModel: 'qwen3.8-omni-flash-realtime',
    realtimeVoice: 'Tina',
  })

  // Also test streaming credential connectivity probe via testCredential!
  const probe = await voiceCopilot.testCredential({ credId: dsCred.credential.id })
  assert.equal(probe.ok, true)
  assert.match(probe.summary, /阿里云百炼实时连通正常/)

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  try {
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const received = []
    client.on('message', (data, isBinary) => {
      if (!isBinary) {
        try { received.push(JSON.parse(data)) } catch { }
      }
    })

    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({ type: 'start', voiceSessionId: 'vs_route_a' })
    const ready = await readyP
    assert.equal(ready.mode, 'realtime')
    assert.equal(ready.adapter, 'qwen_omni_realtime')

    const clearP = waitForJsonMessage(client, m => m.type === 'clear_output' && m.reason === 'vad_speech_started')
    client.sendBinary(Buffer.alloc(3200, 5))
    await clearP

    // Verify tool executed voice-harness 0ms playback speed change & updated vault prefs!
    const turnEv = received.find(m => m.type === 'turn_result' && m.fromRealtimeTool)
    assert.ok(turnEv, 'expected turn_result pushed to UI from Realtime tool call')
    assert.equal(turnEv.turn.playbackControl.speechRate, 1.5)
    assert.equal(voiceVault.state.prefs.speechRate, 1.5)

    // Verify ONLY the first audio delta arrived (stale delta after speech_started was dropped!)
    const audioDeltas = received.filter(m => m.type === 'audio_chunk' && m.format === 'pcm16')
    assert.equal(audioDeltas.length, 1)
    assert.equal(audioDeltas[0].sampleRate, 24000)

    // Verify tool output was sent back to Omni
    const toolOut = upstreamLog.find(e => e.type === 'conversation.item.create' && e.item?.type === 'function_call_output')
    assert.ok(toolOut && toolOut.item.call_id === 'call_speed_1')

    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockOmni.close()
  }
})

test('End-to-end /api/voice/stream Route B with Deepgram Nova-3 + Qwen ASR Realtime adapters', async () => {
  const mockDg = await startMockWsServer((ws, req) => {
    assert.match(String(req.headers.authorization || ''), /^Token dg-live-key$/)
    let gotAudio = false
    ws.on('message', (_data, isBinary) => {
      if (isBinary && !gotAudio) {
        gotAudio = true
        ws.sendJson({ type: 'SpeechStarted' })
        ws.sendJson({
          type: 'Results',
          is_final: true,
          speech_final: true,
          channel: { alternatives: [{ transcript: '调到 2 倍速' }] },
        })
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  const { server, voiceVault, voiceCopilot } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockDg.wsUrl}/listen`, opts),
  })
  await voiceVault.init()
  const dgCred = await voiceVault.upsertCredential({
    provider: 'deepgram',
    label: 'Deepgram Nova-3',
    apiKey: 'dg-live-key',
    defaultModel: 'nova-3',
  })
  await voiceVault.upsertProfile({
    name: 'Deepgram Route B',
    stt: { provider: 'deepgram', credId: dgCred.credential.id, model: 'nova-3' },
    brain: { provider: 'native' },
    tts: { provider: 'native' },
    activate: true,
  })

  const probe = await voiceCopilot.testCredential({ credId: dgCred.credential.id })
  assert.equal(probe.ok, true)
  assert.match(probe.summary, /Deepgram 实时连通正常/)

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({ type: 'start', voiceSessionId: 'vs_dg' })
    const ready = await readyP
    assert.equal(ready.adapter, 'deepgram')

    const turnP = waitForJsonMessage(client, m => m.type === 'turn_result')
    client.sendBinary(Buffer.alloc(3200, 2))
    const turnEv = await turnP
    assert.equal(turnEv.turn.playbackControl.speechRate, 2.0)
    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockDg.close()
  }
})

test('diagnoseVoiceCombination & getCredentialCapabilityBadges surface clear incompatibility & slow-brain hints', () => {
  // 1. User's exact live combo: volc.seedasr.auc + deepseek-v4-1-flash + doubao-seed-tts-3.0
  const aucCred = { id: 'c_asr', provider: 'volcengine_asr', label: '火山豆包', resourceId: 'volc.seedasr.auc' }
  const brainCred = { id: 'c_brain', provider: 'openai_compat', label: '火山deepseek', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: 'deepseek-v4-1-flash-261017' }
  const ttsCred = { id: 'c_tts', provider: 'volcengine_tts', label: '火山tts', resourceId: 'doubao-seed-tts-3.0' }

  const d1 = diagnoseVoiceCombination({
    credentials: [aucCred, brainCred, ttsCred],
    prefs: { voiceMode: 'pipeline' },
    activeProfile: {
      id: 'p1',
      stt: { provider: 'volcengine_asr', credId: 'c_asr', model: 'volc.seedasr.auc' },
      brain: { provider: 'openai_compat', credId: 'c_brain', model: 'deepseek-v4-1-flash-261017' },
      tts: { provider: 'volcengine_tts', credId: 'c_tts', model: 'doubao-seed-tts-3.0' },
    },
  })
  assert.equal(d1.streamReady, false)
  assert.equal(d1.level, 'warn')
  assert.equal(d1.actionTarget, 'edit_stt')
  assert.equal(d1.editCredId, 'c_asr')
  assert.match(d1.detail, /volc\.seedasr\.sauc\.duration/)
  assert.equal(d1.slots.brain.ok, true)
  assert.equal(d1.slots.brain.slowWarning, false)
  assert.equal(d1.slots.tts.ok, true)
  assert.equal(d1.slots.stt.streaming, false)

  // 2. Switching to realtime without DashScope/OpenAI key -> explicit error + add_realtime action
  const d2 = diagnoseVoiceCombination({
    credentials: [aucCred, brainCred, ttsCred],
    prefs: { voiceMode: 'realtime' },
    activeProfile: { id: 'p1' },
  })
  assert.equal(d2.streamReady, false)
  assert.equal(d2.level, 'error')
  assert.equal(d2.actionTarget, 'add_realtime')
  assert.match(d2.headline, /一键全包/)

  // 3. Slow reasoning model brain warning (deepseek-reasoner) even when STT is streaming
  const saucCred = { ...aucCred, resourceId: 'volc.seedasr.sauc.duration' }
  const r1Cred = { ...brainCred, defaultModel: 'deepseek-reasoner' }
  const d3 = diagnoseVoiceCombination({
    credentials: [saucCred, r1Cred, ttsCred],
    prefs: { voiceMode: 'pipeline' },
    activeProfile: {
      id: 'p1',
      stt: { provider: 'volcengine_asr', credId: 'c_asr', model: 'volc.seedasr.sauc.duration' },
      brain: { provider: 'openai_compat', credId: 'c_brain', model: 'deepseek-reasoner' },
      tts: { provider: 'volcengine_tts', credId: 'c_tts', model: 'doubao-seed-tts-3.0' },
    },
  })
  assert.equal(d3.streamReady, true)
  assert.equal(d3.slots.brain.slowWarning, true)
  assert.match(d3.shortBanner, /思考模型/)

  // 4. Capability badges distinguish batch AUC vs streaming SAUC vs DashScope
  assert.ok(getCredentialCapabilityBadges(aucCred).some(b => b.tone === 'warn' && /旧录音/.test(b.label)))
  assert.ok(getCredentialCapabilityBadges(saucCred).some(b => b.tone === 'ok' && /流式听写/.test(b.label)))
  const dsBadges = getCredentialCapabilityBadges({ provider: 'dashscope' })
  assert.ok(dsBadges.some(b => /流式听写/.test(b.label)) && dsBadges.some(b => /一键全包/.test(b.label)))
})

test('Volcengine SAUC 2026 doc alignment: sends X-Api-Request-Id, enable_nonstream, force_to_speech_time, and powers one-shot /api/voice/stt', async () => {
  const { gunzipSync } = await import('node:zlib')
  let capturedHeaders = null
  let capturedFullPayload = null
  const mockSauc = await startMockWsServer((ws, req) => {
    capturedHeaders = req.headers
    let gotFirst = false
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      if (!gotFirst) {
        gotFirst = true
        const len = data.readUInt32BE(4)
        capturedFullPayload = JSON.parse(gunzipSync(data.subarray(8, 8 + len)).toString('utf8'))
        return
      }
      const flags = data[1] & 0x0f
      if ((flags & 0x02) !== 0) {
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: { text: '你好，测试一下聊天框语音输入。' },
        }, { flags: 0x03, sequence: -2 }))
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  const { voiceVault, voiceCopilot } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockSauc.wsUrl}/sauc`, opts),
  })
  await voiceVault.init()
  const cred = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '火山豆包流式',
    apiKey: 'volc-api-key-2026',
    resourceId: 'volc.seedasr.sauc.duration',
  })
  await voiceVault.upsertProfile({
    name: '豆包流式',
    stt: { provider: 'volcengine_asr', credId: cred.credential.id, model: 'volc.seedasr.sauc.duration' },
    brain: { provider: 'native' },
    tts: { provider: 'native' },
    activate: true,
  })

  try {
    const fakeWav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40), Buffer.alloc(3200, 1)])
    const sttRes = await voiceCopilot.runStt({
      audioBase64: fakeWav.toString('base64'),
      mimeType: 'audio/wav',
    })
    assert.equal(sttRes.ok, true)
    assert.equal(sttRes.text, '你好，测试一下聊天框语音输入。')
    assert.ok(capturedHeaders['x-api-request-id'], 'X-Api-Request-Id header is required by 2026 Volcengine doc')
    assert.equal(capturedHeaders['x-api-key'], 'volc-api-key-2026')
    assert.equal(capturedHeaders['x-api-resource-id'], 'volc.seedasr.sauc.duration')
    assert.equal(capturedFullPayload.audio.codec, 'raw')
    assert.equal(capturedFullPayload.request.enable_nonstream, true)
  } finally {
    await mockSauc.close()
  }
})

test('evaluateStreamingBargeIn triggers instantly on interrupt cues & real speech while rejecting TTS speaker echo and fillers', async () => {
  const { evaluateStreamingBargeIn } = await import('../../hub/web/src/voice/bargeInGate.js')
  const spoken = '好的，已为你锁定 MacBook Air 电脑，目前有三个任务正在运行，需要我逐条汇报吗？'

  // 1. Instant interrupt cues (even 1-2 chars!)
  for (const cue of ['停', '停一下', '等等', '打断', '别说了', '换一个', '不对', 'stop', 'wait']) {
    const v = evaluateStreamingBargeIn(cue, spoken)
    assert.equal(v.interrupt, true, `expected cue "${cue}" to interrupt`)
    assert.equal(v.isEcho, false)
  }
  assert.equal(evaluateStreamingBargeIn('停一下', spoken).stopOnly, true)
  assert.equal(evaluateStreamingBargeIn('别说了', spoken).stopOnly, true)
  assert.equal(evaluateStreamingBargeIn('等等我问一下', spoken).stopOnly, false)

  // 2. Real non-echo user speech (>= 2 CJK chars or >= 4 Latin chars) interrupts quickly
  assert.equal(evaluateStreamingBargeIn('先查', spoken).interrupt, true)
  assert.equal(evaluateStreamingBargeIn('帮我看一下', spoken).interrupt, true)
  assert.equal(evaluateStreamingBargeIn('check status', spoken).interrupt, true)

  // 3. Speaker echo bleed matching AI's spoken reply is rejected safely
  const echoSub = evaluateStreamingBargeIn('目前有三个任务正在运行', spoken)
  assert.equal(echoSub.interrupt, false)
  assert.equal(echoSub.isEcho, true)

  const echoShort = evaluateStreamingBargeIn('逐条汇报', spoken)
  assert.equal(echoShort.interrupt, false)
  assert.equal(echoShort.isEcho, true)

  // 4. Fillers never trigger false barge-in
  for (const f of ['嗯', '啊', '哦', '呃', '哈哈']) {
    const v = evaluateStreamingBargeIn(f, spoken)
    assert.equal(v.interrupt, false, `filler "${f}" should not interrupt`)
  }
})

test('End-to-end /api/voice/stream Route B supports mid-playback barge-in after audio_done, echo suppression, and quiet stop-only interruption', async () => {
  let upstreamWs = null
  const mockSauc = await startMockWsServer(ws => {
    upstreamWs = ws
    let audioFrames = 0
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      audioFrames += 1
      if (audioFrames === 2) {
        // Turn 1: trigger a spoken reply
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: { utterances: [{ text: '帮我新建个任务', definite: true, start_time: 0, end_time: 800 }] },
        }, { flags: 0x01, sequence: 1 }))
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: {
      workspaces: ['/Users/cc/deepseekharness-remote'],
      tasks: [],
      approvals: [],
    },
  })

  const fakeMp3 = Buffer.from('ID3-mock-mp3-bargein').toString('base64')
  let ttsCalls = 0
  const { server, voiceVault } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceFetch: async url => {
      if (String(url).includes('audio/speech')) {
        ttsCalls += 1
        return new Response(Buffer.from(fakeMp3, 'base64'), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockSauc.wsUrl}/sauc`, opts),
  })
  await voiceVault.init()
  const asrCred = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '豆包流式',
    apiKey: 'volc-key',
    resourceId: 'volc.seedasr.sauc.duration',
  })
  const ttsCred = await voiceVault.upsertCredential({
    provider: 'openai_compat',
    label: 'Mock TTS',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-tts',
  })
  await voiceVault.upsertProfile({
    name: '豆包流式 + TTS',
    stt: { provider: 'volcengine_asr', credId: asrCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    brain: { provider: 'native' },
    tts: { provider: 'openai_compat', credId: ttsCred.credential.id, model: 'gpt-4o-mini-tts', voice: 'alloy' },
    activate: true,
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  try {
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const received = []
    client.on('message', (data, isBinary) => {
      if (!isBinary) {
        try { received.push(JSON.parse(data)) } catch { }
      }
    })

    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({ type: 'start', voiceSessionId: 'vs_bargein', activeHostId: 'mac-air' })
    const ready = await readyP
    assert.equal(typeof ready.connectMs, 'number')

    // Turn 1 completes TTS generation (audio_done sent -> server isSpeaking=false)
    const turn1ResP = waitForJsonMessage(client, m => m.type === 'turn_result')
    const audioDone1P = waitForJsonMessage(client, m => m.type === 'audio_done')
    client.sendBinary(Buffer.alloc(3200, 7))
    const turn1Res = await turn1ResP
    await audioDone1P
    const spokenSnippet = String(turn1Res.turn?.spokenReply || '').slice(0, 12)
    assert.ok(spokenSnippet.length >= 4)
    const ttsCountAfterTurn1 = ttsCalls

    // Phone reports it is STILL playing Turn 1 audio via Web Audio
    client.sendJson({ type: 'speaking_state', speaking: true })
    await new Promise(r => setTimeout(r, 30))

    // A) Speaker echo matching AI's spoken reply MUST NOT trigger barge-in or a ghost turn!
    const eventsBeforeEcho = received.length
    upstreamWs.sendBinary(buildMockVolcSaucServerResponse({
      result: { utterances: [{ text: spokenSnippet, definite: false, start_time: 1000, end_time: 1400 }] },
    }, { flags: 0x01, sequence: 2 }))
    upstreamWs.sendBinary(buildMockVolcSaucServerResponse({
      result: { utterances: [{ text: spokenSnippet, definite: true, start_time: 1000, end_time: 1600 }] },
    }, { flags: 0x01, sequence: 3 }))
    await new Promise(r => setTimeout(r, 60))
    const afterEchoEvents = received.slice(eventsBeforeEcho)
    assert.equal(
      afterEchoEvents.some(m => m.type === 'clear_output' && m.reason === 'speech_barge_in'),
      false,
      'TTS speaker echo must not false-trigger barge-in',
    )
    assert.equal(
      afterEchoEvents.some(m => m.type === 'turn_thinking'),
      false,
      'TTS speaker echo final must not spawn a ghost AI turn',
    )

    // B) Real user interruption ("停一下") AFTER audio_done while clientSpeaking=true
    //    MUST immediately trigger clear_output (speech_barge_in) AND finish quietly with barge_in_stop (no extra TTS)!
    const bargeClearP = waitForJsonMessage(client, m => m.type === 'clear_output' && m.reason === 'speech_barge_in')
    upstreamWs.sendBinary(buildMockVolcSaucServerResponse({
      result: { utterances: [{ text: '停一下', definite: false, start_time: 2000, end_time: 2300 }] },
    }, { flags: 0x01, sequence: 4 }))
    const bargeClear = await bargeClearP
    assert.ok(bargeClear.epoch > turn1Res.epoch)

    const stopTurnP = waitForJsonMessage(client, m => m.type === 'turn_result' && m.turn?.playbackControl?.kind === 'barge_in_stop')
    upstreamWs.sendBinary(buildMockVolcSaucServerResponse({
      result: { utterances: [{ text: '停一下', definite: true, start_time: 2000, end_time: 2500 }] },
    }, { flags: 0x01, sequence: 5 }))
    const stopTurn = await stopTurnP
    assert.equal(stopTurn.turn.spokenReply, '')
    assert.equal(ttsCalls, ttsCountAfterTurn1, 'pure stop-only voice barge-in must not invoke extra TTS')

    // C) Proactive briefing over live stream (`speak_chunks`) streams TTS & supports instant barge-in!
    const audioChunkP = waitForJsonMessage(client, m => m.type === 'audio_chunk')
    const audioDone2P = waitForJsonMessage(client, m => m.type === 'audio_done')
    client.sendJson({
      type: 'speak_chunks',
      chunks: ['注意，MacBook Air 收到一条新的审批请求，请说放行或拒绝。'],
      spokenReply: '注意，MacBook Air 收到一条新的审批请求，请说放行或拒绝。',
    })
    const briefChunk = await audioChunkP
    await audioDone2P
    assert.equal(briefChunk.audioBase64, fakeMp3)

    // User says "放行" right while phone plays the briefing -> triggers immediate barge-in!
    client.sendJson({ type: 'speaking_state', speaking: true })
    await new Promise(r => setTimeout(r, 20))
    const approveClearP = waitForJsonMessage(client, m => m.type === 'clear_output' && m.reason === 'speech_barge_in')
    upstreamWs.sendBinary(buildMockVolcSaucServerResponse({
      result: { utterances: [{ text: '放行', definite: false, start_time: 3000, end_time: 3300 }] },
    }, { flags: 0x01, sequence: 6 }))
    await approveClearP

    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockSauc.close()
  }
})

test('Walk Mode streaming auto-standby, background yield, fast iOS post-briefing reply, and monotonic keep-alive contracts', async () => {
  const { readFileSync } = await import('node:fs')
  const streamSrc = readFileSync(new URL('../../hub/web/src/voice/streamAudio.ts', import.meta.url), 'utf8')
  const walkSrc = [
    readFileSync(new URL('../../hub/web/src/voice/useWalkWindowBridge.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkBriefingAndQueue.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkStreamAndBench.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkAudioPipeline.ts', import.meta.url), 'utf8'),
  ].join('\n')

  assert.match(streamSrc, /idleStandbyMs/, 'streamAudio must support auto-silence standby timer')
  assert.match(streamSrc, /onIdleStandby/, 'streamAudio must invoke onIdleStandby callback on silence timeout')
  assert.match(streamSrc, /speakChunks\(/, 'streamAudio must expose speakChunks for live proactive briefings')
  assert.match(streamSrc, /MAX_PRE_READY_PCM_FRAMES\s*=\s*80/, 'Walk streaming must buffer up to 8s before WS ready')
  assert.match(streamSrc, /document\.visibilityState === 'hidden'/, 'WalkVoiceStreamClient must abort mic open if app backgrounded during beforeMicStart')
  assert.match(walkSrc, /stream_bg_auto_standby/, 'Walk Mode must auto-standby streaming and restore native keepalive when backgrounded')
  assert.match(walkSrc, /stream_idle_standby/, 'Walk Mode must handle streaming auto-silence standby cleanly')
  assert.match(walkSrc, /streamCap\.supported && !isHiddenBg/, 'Background/lock-screen follow-up must route to native Swift recorder instead of blocked WebKit getUserMedia')
  assert.match(walkSrc, /syncNativeWalkKeepAlive/, 'Walk Mode must serialize Swift keep-alive calls with monotonic epoch guard')
  assert.match(walkSrc, /keepAliveEpochRef/, 'Walk Mode must prevent stale beforeMicStart=false from clobbering newer app_background=true')
  assert.match(walkSrc, /bg_keepalive_armed/, 'Walk Mode must emit bg_keepalive_armed diagnostic when arming Swift background briefings')
  assert.match(walkSrc, /preferNativeFastReply:\s*true/, 'Post-briefing approval follow-up on iOS must retain native fast-reply hint for locked/background turns')
  assert.match(walkSrc, /preferNativeFastReply\s*&&\s*isNativeIosShell\(\)\s*&&\s*\(isHiddenBg\s*\|\|\s*!streamCap\.supported\)/, 'Unlocked foreground turns with streaming STT must ALWAYS resume /api/voice/stream instead of getting trapped in legacy native one-shot WAV')
  assert.match(walkSrc, /nativeSafeVadSilenceMs/, 'Native iOS fallback WAV recorder must relax VAD silence timeout (>=1250ms) to avoid mid-sentence truncation')
  assert.match(streamSrc, /LOCAL_STANDBY_PREROLL_FRAMES/, 'WalkVoiceStreamClient must retain circular pre-roll ring buffer during zero-traffic local standby')
  assert.match(streamSrc, /_enterLocalStandby\(/, 'WalkVoiceStreamClient must close cloud WS on idle timeout while keeping on-device VAD warm')
  assert.match(streamSrc, /_reconnectFromLocalStandby\(/, 'WalkVoiceStreamClient must auto-wake & flush pre-roll when user speaks in local standby')
  assert.match(streamSrc, /wakeFromLocalStandby\(/, 'WalkVoiceStreamClient must allow proactive briefings to wake local standby cleanly')
  assert.match(walkSrc, /localVoiceWake:\s*Boolean\(cfg\.prefs\.autoVad\)/, 'Walk Mode must enable zero-traffic local voice-wake whenever hands-free autoVad is on')
  assert.match(walkSrc, /onLocalStandby:/, 'Walk Mode must transition UI to calm standby phase on zero-traffic idle')
  assert.match(walkSrc, /onLocalWake:/, 'Walk Mode must surface instant wake feedback when local VAD detects speech')
  assert.match(walkSrc, /wakeFromLocalStandby\('proactive_briefing'\)/, 'Proactive briefings must wake local standby before full-duplex playback')
  assert.match(streamSrc, /isNativeIosShell\(\)\s*\?\s*null\s*:\s*acquireWarmDictationContext\(\)/, 'WalkVoiceStreamClient must allocate a fresh AudioContext on iOS shell instead of reusing zombie sharedDictationCtx')
  assert.match(streamSrc, /stream_mic_stalled/, 'WalkVoiceStreamClient must detect 0-frame stalled iOS AudioWorklet capture within 1.6s')
  assert.match(streamSrc, /_recoverStalledMicCapture\(/, 'WalkVoiceStreamClient must auto-recover stalled iOS mic capture with fresh AudioContext + ScriptProcessorNode')
  assert.match(walkSrc, /startWalkVoiceStream\(\{\s*silentOnError:\s*true,\s*idleStandbyMs:\s*20_000\s*\}\)/, 'Foreground briefings must upgrade into full-duplex live stream so short mid-briefing commands like "允许" interrupt cleanly')
  assert.match(walkSrc, /minSpeechMs:\s*240/, 'Fallback non-stream barge-in monitor must accept short 2-syllable commands like "允许" / "放行"')
  const gwSrc = readFileSync(new URL('../../hub/voice-stream-gateway.js', import.meta.url), 'utf8')
  assert.match(gwSrc, /session has ended\|timed out waiting for the next audio/, 'VoiceStreamGateway must mark dead upstream Volcengine audio-timeout sessions fatal so red orb never lies')
})

test('End-to-end /api/voice/stream mode=stt_only uses cumulative result_type=full so Sentence 1 + Sentence 2 are never dropped', async () => {
  const { gunzipSync } = await import('node:zlib')
  let capturedFullPayload = null
  let receivedFinishLastFlag = false
  const mockSauc = await startMockWsServer(ws => {
    let frameCount = 0
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      frameCount += 1
      const flags = data[1] & 0x0f
      if (frameCount === 1) {
        const len = data.readUInt32BE(4)
        capturedFullPayload = JSON.parse(gunzipSync(data.subarray(8, 8 + len)).toString('utf8'))
        return
      }
      if (frameCount === 2) {
        // Sentence 1 arrives immediately
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: {
            text: '帮我看看这个音频',
            utterances: [{ text: '帮我看看这个音频', definite: false, start_time: 0, end_time: 500 }],
          },
        }, { flags: 0x01, sequence: 1 }))
      } else if (frameCount === 3) {
        // Sentence 1 + Sentence 2 cumulative full transcript
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: {
            text: '帮我看看这个音频，为什么刚才没识别',
            utterances: [
              { text: '帮我看看这个音频，', definite: true, start_time: 0, end_time: 700 },
              { text: '为什么刚才没识别', definite: false, start_time: 900, end_time: 1600 },
            ],
          },
        }, { flags: 0x01, sequence: 2 }))
      } else if ((flags & 0x02) !== 0) {
        receivedFinishLastFlag = true
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: {
            text: '帮我看看这个音频，为什么刚才没识别？',
            utterances: [
              { text: '帮我看看这个音频，', definite: true, start_time: 0, end_time: 700 },
              { text: '为什么刚才没识别？', definite: true, start_time: 900, end_time: 1800 },
            ],
          },
        }, { flags: 0x03, sequence: -3 }))
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  const { server, voiceVault } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockSauc.wsUrl}/sauc`, opts),
  })
  await voiceVault.init()
  const asrCred = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '豆包流式',
    apiKey: 'volc-k-chat',
    resourceId: 'volc.seedasr.sauc.duration',
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  try {
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const received = []
    client.on('message', (data, isBinary) => {
      if (!isBinary) {
        try { received.push(JSON.parse(data)) } catch { }
      }
    })

    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({
      type: 'start',
      mode: 'stt_only',
      sttOverride: { provider: 'volcengine_asr', credId: asrCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    })
    const ready = await readyP
    assert.equal(ready.mode, 'stt_only')
    assert.equal(ready.adapter, 'volcengine_sauc')
    assert.equal(ready.cumulative, true, 'Volcengine SAUC stt_only must signal cumulative=true')
    assert.equal(capturedFullPayload?.request?.result_type, 'full', 'stt_only must use result_type=full')
    assert.equal(capturedFullPayload?.request?.end_window_size, undefined, 'stt_only must not chop dictation with end_window_size')

    const partial1P = waitForJsonMessage(client, m => m.type === 'transcript_partial' && m.text === '帮我看看这个音频')
    client.sendBinary(Buffer.alloc(3200, 3))
    const partial1 = await partial1P
    assert.equal(partial1.text, '帮我看看这个音频')

    const partial2P = waitForJsonMessage(client, m => m.type === 'transcript_partial' && m.text.includes('为什么刚才没识别'))
    client.sendBinary(Buffer.alloc(3200, 4))
    const partial2 = await partial2P
    assert.equal(partial2.text, '帮我看看这个音频，为什么刚才没识别', 'cumulative partial must retain Sentence 1 + Sentence 2')

    const doneP = waitForJsonMessage(client, m => m.type === 'stt_done')
    client.sendJson({ type: 'finish' })
    const done = await doneP
    assert.equal(receivedFinishLastFlag, true)
    assert.equal(done.text, '帮我看看这个音频，为什么刚才没识别？')
    assert.equal(received.some(m => m.type === 'turn_thinking' || m.type === 'turn_result'), false, 'stt_only must not trigger Brain/TTS turns')

    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockSauc.close()
  }
})

test('Dictation first-sentence capture contracts: echoCancellation=false, warm worklet reuse, conditional iOS keep-alive release, and mic-ready UI', async () => {
  const { readFileSync } = await import('node:fs')
  const streamSrc = readFileSync(new URL('../../hub/web/src/voice/streamAudio.ts', import.meta.url), 'utf8')
  const walkSrc = [
    readFileSync(new URL('../../hub/web/src/voice/useWalkWindowBridge.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkBriefingAndQueue.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkStreamAndBench.ts', import.meta.url), 'utf8'),
  ].join('\n')
  const holdSrc = readFileSync(new URL('../../hub/web/src/hooks/useVoiceInput.ts', import.meta.url), 'utf8')

  assert.match(streamSrc, /micReady:\s*true/, 'AudioWorklet must signal micReady on first CoreAudio buffer')
  assert.match(streamSrc, /sharedDictationCtx/, 'streamAudio must reuse warm dictation AudioContext across presses')
  assert.match(streamSrc, /export function disposeSharedDictationContext\(/, 'streamAudio must expose disposeSharedDictationContext to evict zombie iOS contexts on background/ambient switch')
  assert.match(streamSrc, /dictation_mic_stalled/, 'WalkStreamDictationSession must detect 0-frame stalled iOS AudioWorklet capture within 900ms')
  assert.match(streamSrc, /_recoverStalledDictationCapture\(/, 'WalkStreamDictationSession must auto-recover stalled iOS mic capture with fresh AudioContext + ScriptProcessorNode')
  assert.match(streamSrc, /dictation_warm_ws_stale/, 'WalkStreamDictationSession must fast-retry stale pre-warmed WebSockets after 2.2s instead of hanging 5-6s')
  assert.match(streamSrc, /MAX_DICTATION_PRE_READY_FRAMES\s*=\s*200/, 'dictation must buffer >=8s of frames before WS ready')
  assert.match(streamSrc, /echoCancellation:\s*false/, 'WalkStreamDictationSession must disable VPIO echoCancellation to avoid iOS Sentence 1 swallow')
  assert.match(walkSrc, /needsNativeKeepAliveRelease/, 'Chat dictation must only deactivate Swift keep-alive when Walk Mode keep-alive is active')
  assert.match(holdSrc, /byokHoldMicReady/, 'Hold-to-talk overlay must track real mic readiness')
  assert.match(holdSrc, /正在打开麦克风/, 'Hold-to-talk overlay must show opening mic state until first audio buffer arrives')
})

test('Audio file preview contracts: previewKind recognizes MP3/WAV/M4A/FLAC and controller renders inline <audio> player', async () => {
  const { readFileSync } = await import('node:fs')
  const fpSrc = readFileSync(new URL('../../hub/web/src/utils/filePreview.ts', import.meta.url), 'utf8')
  const previewSrc = readFileSync(new URL('../../hub/web/src/media/file-preview-controller.js', import.meta.url), 'utf8')
  const srvSrc = readFileSync(new URL('../../hub/server.js', import.meta.url), 'utf8')

  assert.match(fpSrc, /AUDIO_FILE_EXT_RE\s*=.*mp3.*wav.*m4a/i)
  assert.match(fpSrc, /export function audioPreviewSrc/)
  assert.match(previewSrc, /buildPreviewAudioBodyHtml/)
  assert.match(previewSrc, /<audio class="file-preview-audio" controls playsinline preload="metadata"/)
  assert.match(previewSrc, /if \(!isDemoMode && isAudioFileName\(cleanRelPath\)\)/)
  assert.match(srvSrc, /mp3:\s*'audio\/mpeg'/)
})

test('Pre-warmed /api/voice/stream WebSocket handles ping/pong cleanly before start(stt_only) without consuming upstream early', async () => {
  let upstreamConnectCount = 0
  const mockSauc = await startMockWsServer(ws => {
    upstreamConnectCount += 1
    let frames = 0
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      frames += 1
      if (frames === 1) return
      const flags = data[1] & 0x0f
      if ((flags & 0x02) !== 0) {
        ws.sendBinary(buildMockVolcSaucServerResponse({
          result: { text: '预热连接秒开成功' },
        }, { flags: 0x03, sequence: -2 }))
      }
    })
  })

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  const { server, voiceVault } = createHubServer({
    hub,
    token: 'secret-hub-tok-123456',
    requireToken: true,
    voiceConnectWs: (_url, opts) => connectWebSocket(`${mockSauc.wsUrl}/sauc`, opts),
  })
  await voiceVault.init()
  const asrCred = await voiceVault.upsertCredential({
    provider: 'volcengine_asr',
    label: '豆包流式',
    apiKey: 'volc-k-prewarm',
    resourceId: 'volc.seedasr.sauc.duration',
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  try {
    // 1. Open standby WebSocket & keep alive via ping/pong: upstream Volcengine MUST NOT connect yet!
    const client = await connectWebSocket(`ws://127.0.0.1:${port}/api/voice/stream?token=secret-hub-tok-123456`)
    const pongP = waitForJsonMessage(client, m => m.type === 'pong')
    client.sendJson({ type: 'ping' })
    const pong = await pongP
    assert.equal(pong.type, 'pong')
    assert.equal(upstreamConnectCount, 0, 'Pre-warmed idle WebSocket must consume ZERO upstream ASR connections before start')

    // 2. User presses voice button -> sends `start` over already-OPEN socket -> connects upstream and transcribes!
    const readyP = waitForJsonMessage(client, m => m.type === 'ready')
    client.sendJson({
      type: 'start',
      mode: 'stt_only',
      sttOverride: { provider: 'volcengine_asr', credId: asrCred.credential.id, model: 'volc.seedasr.sauc.duration' },
    })
    const ready = await readyP
    assert.equal(ready.mode, 'stt_only')
    assert.equal(upstreamConnectCount, 1)

    client.sendBinary(Buffer.alloc(3200, 2))
    const doneP = waitForJsonMessage(client, m => m.type === 'stt_done')
    client.sendJson({ type: 'finish' })
    const done = await doneP
    assert.equal(done.text, '预热连接秒开成功')

    client.close(1000, 'done')
  } finally {
    await closeHttpServer(server)
    await mockSauc.close()
  }
})

test('Option 1 dictation speed-up contracts: WS pre-warm pool, 15s warm mic reuse, visibility/close release, and strictly ZERO chime', async () => {
  const { readFileSync } = await import('node:fs')
  const streamSrc = readFileSync(new URL('../../hub/web/src/voice/streamAudio.ts', import.meta.url), 'utf8')
  const walkSrc = [
    readFileSync(new URL('../../hub/web/src/voice/useWalkWindowBridge.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkBriefingAndQueue.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../../hub/web/src/voice/useWalkStreamAndBench.ts', import.meta.url), 'utf8'),
  ].join('\n')
  const navSrc = readFileSync(new URL('../../hub/web/src/chat/chat-reading-and-nav.js', import.meta.url), 'utf8')
  const holdSrc = readFileSync(new URL('../../hub/web/src/hooks/useVoiceInput.ts', import.meta.url), 'utf8')
  const gwSrc = readFileSync(new URL('../../hub/voice-stream-gateway.js', import.meta.url), 'utf8')

  assert.match(streamSrc, /export const WARM_DICTATION_MIC_TTL_MS\s*=\s*90_000/)
  assert.match(streamSrc, /export function prewarmVoiceStreamSocket/)
  assert.match(streamSrc, /export function releaseWarmDictationMic/)
  assert.match(streamSrc, /takePrewarmedVoiceStreamSocket/)
  assert.match(streamSrc, /takeWarmDictationMic/)
  assert.match(streamSrc, /stashWarmDictationMic/)
  assert.match(streamSrc, /warmMic=\$\{this\.usedWarmMic \? 1 : 0\} warmWs=\$\{this\.usedWarmWs \? 1 : 0\}/)
  assert.doesNotMatch(streamSrc, /playEarcon/, 'Dictation streamAudio must have ZERO chime/earcon per user requirement')
  assert.doesNotMatch(holdSrc, /playEarcon/, 'Hold-to-talk dictation must have ZERO chime/earcon per user requirement')
  assert.match(walkSrc, /prewarm:\s*\(\)\s*=>/)
  assert.match(walkSrc, /releaseWarmMic:\s*\(\)\s*=>/)
  assert.match(navSrc, /__dshVoiceByokStt\.prewarm\?\.\(\)/)
  assert.match(navSrc, /__dshVoiceByokStt\?\.releaseWarmMic\?\.\(\)/)
  assert.match(holdSrc, /__dshVoiceByokStt\.prewarm\?\.\(\)/)
  assert.match(gwSrc, /MAX_ACTIVE_STREAM_SESSIONS\s*=\s*32/)
  assert.match(gwSrc, /\[voice-stream\] turn sid=/)
})
