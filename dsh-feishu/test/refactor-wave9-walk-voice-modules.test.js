import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  DEFAULT_CONFIG,
  buildWalkNativeExtraOpts,
  computeWalkStatusPresentation,
  summarizeHubState,
} from '../../hub/web/src/voice/walkHelpers.ts'
import {
  LOCAL_STANDBY_PREROLL_FRAMES,
  LocalVoiceWakeDetector,
} from '../../hub/web/src/voice/localVoiceWake.js'

test('Wave 9 walkHelpers: summarizeHubState collects approvals, running counts, completed conclusions & read timestamps', () => {
  const prevWin = globalThis.window
  const prevStorage = globalThis.localStorage
  try {
    globalThis.window = { __dshActiveSessionId: 'agy-ide:s1' }
    globalThis.localStorage = {
      getItem: key => (key === 'dsh_seen_v4' ? JSON.stringify({ 'agy-ide:s1': 1000 }) : null),
    }

    const summary = summarizeHubState({
      activeHostId: 'mac-air',
      sessionReadState: { 'agy-ide:s1': { unread: false, at: 2000 } },
      hosts: [
        {
          hostId: 'mac-air',
          hostName: 'MacBook Air',
          bridgeState: {
            approvals: [{ code: 'agy-1', agentId: 'agy-ide:s1', title: 'Run tests', risk: 'L1' }],
            tasks: [
              { id: 'agy-ide:s1', title: 'Active task', status: 'running' },
              { id: 'agy-ide:s2', title: 'Done task', status: 'idle', lastConclusionAt: 5000 },
            ],
          },
        },
      ],
    })

    assert.equal(summary.activeHostId, 'mac-air')
    assert.equal(summary.activeSessionId, 'agy-ide:s1')
    assert.equal(summary.runningCount, 1)
    assert.equal(summary.approvals.length, 1)
    assert.equal(summary.approvals[0].code, 'AGY-1')
    assert.equal(summary.activeApprovalKeys.has('mac-air:AGY-1'), true)
    assert.equal(summary.completedKeys.length, 1)
    assert.equal(summary.readSessionTimestamps['agy-ide:s1'], 2000)
  } finally {
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})

test('Wave 9 walkHelpers: buildWalkNativeExtraOpts & computeWalkStatusPresentation produce exact UI state', () => {
  const prevWin = globalThis.window
  const prevStorage = globalThis.localStorage
  try {
    globalThis.window = {
      location: { origin: 'https://harness.agentrun.vip' },
      __dshGetVoiceAuthToken: () => 'tok-abc',
    }
    globalThis.localStorage = { getItem: () => null }

    const extra = buildWalkNativeExtraOpts({
      ...DEFAULT_CONFIG,
      prefs: { ...DEFAULT_CONFIG.prefs, briefingDetail: 'verbatim', speechRate: 1.5 },
    })
    assert.equal(extra.apiOrigin, 'https://harness.agentrun.vip')
    assert.equal(extra.authToken, 'tok-abc')
    assert.equal(extra.briefingDetail, 'verbatim')
    assert.equal(extra.speechRate, 1.5)

    const idlePres = computeWalkStatusPresentation({
      config: {
        ...DEFAULT_CONFIG,
        prefs: { ...DEFAULT_CONFIG.prefs, proactiveBriefing: 'all', briefingDetail: 'concise', speechRate: 1.25 },
      },
      walkPhase: 'idle',
      micLevel: 0,
      nativeShell: true,
      wakeLocked: true,
      lastUserText: '',
      lastReplyText: 'A'.repeat(120),
    })
    assert.equal(idlePres.orbScale, 1)
    assert.equal(idlePres.detailMode, 'concise')
    assert.equal(idlePres.statusSubline, '就绪 · 后台常驻 · 常亮')
    assert.equal(idlePres.isLongReply, true)
    assert.equal(idlePres.currentSpeed, 1.25)

    const listenPres = computeWalkStatusPresentation({
      config: DEFAULT_CONFIG,
      walkPhase: 'listening',
      micLevel: 0.5,
      nativeShell: false,
      wakeLocked: false,
      lastUserText: '放行 1 号',
      lastReplyText: '',
    })
    assert.ok(listenPres.orbScale > 1 && listenPres.orbScale <= 1.16)
    assert.equal(listenPres.miniBarPreview, '放行 1 号')

    const standbyPres = computeWalkStatusPresentation({
      config: DEFAULT_CONFIG,
      walkPhase: 'standby',
      micLevel: 0.4,
      nativeShell: true,
      wakeLocked: true,
      lastUserText: '',
      lastReplyText: '',
    })
    assert.ok(standbyPres.orbScale > 1 && standbyPres.orbScale <= 1.08)
    assert.match(standbyPres.statusSubline, /零流量值守/)
    assert.match(standbyPres.miniBarTitle, /零流量值守/)
    assert.match(standbyPres.miniBarPreview, /退下/)
  } finally {
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prevStorage
  }
})

test('Wave 9 modular architecture: VoiceCopilotSheets slimmed under 300 lines and delegates to walk/* & voice/useWalk*', () => {
  const root = process.cwd()
  const sheetsSrc = readFileSync(resolve(root, 'hub/web/src/components/VoiceCopilotSheets.tsx'), 'utf8')
  const lineCount = sheetsSrc.split('\n').length
  assert.ok(lineCount < 300, `Expected slim VoiceCopilotSheets.tsx < 300 lines, got ${lineCount}`)
  assert.match(sheetsSrc, /useWalkSessionState/)
  assert.match(sheetsSrc, /useWalkBriefingAndQueue/)
  assert.match(sheetsSrc, /useWalkAudioPipeline/)
  assert.match(sheetsSrc, /useWalkStreamAndBench/)
  assert.match(sheetsSrc, /useWalkWindowBridge/)
  assert.match(sheetsSrc, /<WalkCanvas/)
  assert.match(sheetsSrc, /<WalkMiniBar/)
  assert.match(sheetsSrc, /import\(['"]\.\/VoiceProviderSheet['"]\)/)
  assert.match(sheetsSrc, /<ProviderSheetComp/)
})

test('LocalVoiceWakeDetector: rejects steady room noise & brief knocks, wakes reliably on sustained speech & respects cooldown', () => {
  const makeToneFrame = amp => {
    const samples = new Int16Array(1600)
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amp * 32767)
    }
    return samples
  }

  assert.ok(LOCAL_STANDBY_PREROLL_FRAMES >= 12 && LOCAL_STANDBY_PREROLL_FRAMES <= 24)
  const det = new LocalVoiceWakeDetector()
  let t = 10_000

  // Warmup (3 frames) + 40 frames of steady quiet AC hum (amp 0.01 -> rms ~0.007) must NEVER wake
  for (let i = 0; i < 43; i += 1) {
    const r = det.pushPcm16(makeToneFrame(0.01), (t += 100))
    assert.equal(r.shouldWake, false)
  }

  // Brief 2-frame desk knock / cough (200ms) must NOT wake
  assert.equal(det.pushPcm16(makeToneFrame(0.12), (t += 100)).shouldWake, false)
  assert.equal(det.pushPcm16(makeToneFrame(0.12), (t += 100)).shouldWake, false)
  assert.equal(det.pushPcm16(makeToneFrame(0.01), (t += 100)).shouldWake, false)
  assert.equal(det.pushPcm16(makeToneFrame(0.01), (t += 100)).shouldWake, false)

  // Sustained direct human voice (amp 0.14 -> rms ~0.10, >= 3 frames) MUST wake cleanly
  assert.equal(det.pushPcm16(makeToneFrame(0.14), (t += 100)).shouldWake, false)
  assert.equal(det.pushPcm16(makeToneFrame(0.14), (t += 100)).shouldWake, false)
  const woke = det.pushPcm16(makeToneFrame(0.14), (t += 100))
  assert.equal(woke.shouldWake, true)

  // Cooldown after reconnect failure suppresses re-triggering until expired
  det.reset(2000, t)
  for (let i = 0; i < 6; i += 1) {
    const r = det.pushPcm16(makeToneFrame(0.25), (t += 100))
    assert.equal(r.shouldWake, false)
  }
  t += 2000
  // Re-warmup 3 frames then sustained softer voice (4 frames @ amp 0.06 -> rms ~0.042) wakes!
  for (let i = 0; i < 3; i += 1) {
    assert.equal(det.pushPcm16(makeToneFrame(0.01), (t += 100)).shouldWake, false)
  }
  let softWoke = false
  for (let i = 0; i < 4; i += 1) {
    if (det.pushPcm16(makeToneFrame(0.06), (t += 100)).shouldWake) softWoke = true
  }
  assert.equal(softWoke, true)
})
