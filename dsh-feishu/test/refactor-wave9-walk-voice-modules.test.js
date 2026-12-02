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
  assert.match(sheetsSrc, /<VoiceProviderSheet/)
})
