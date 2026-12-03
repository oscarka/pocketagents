import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = process.cwd()
const streamSrc = readFileSync(resolve(ROOT, 'hub/web/src/voice/streamAudio.ts'), 'utf8')
const benchSrc = readFileSync(resolve(ROOT, 'hub/web/src/voice/useWalkStreamAndBench.ts'), 'utf8')
const bridgeSrc = readFileSync(resolve(ROOT, 'hub/web/src/voice/useWalkWindowBridge.ts'), 'utf8')

test('WalkVoiceStreamClient dead-mic recovery unconditionally stops & reacquires getUserMedia even when iOS reports live/unmuted track', () => {
  const recStart = streamSrc.indexOf('private async _recoverStalledMicCapture(')
  const recEnd = streamSrc.indexOf('private async _startPcmCapture(', recStart)
  assert.ok(recStart > 0 && recEnd > recStart, '_recoverStalledMicCapture block should exist')
  const recBody = streamSrc.slice(recStart, recEnd)

  assert.doesNotMatch(
    recBody,
    /track\.readyState\s*!==\s*'live'\s*\|\|\s*track\.muted/,
    'Walk mic stall recovery must NOT skip fresh getUserMedia when iOS zombie track still reports live & unmuted',
  )
  assert.match(recBody, /this\._stopMicStreamOnly\(\)/)
  assert.match(recBody, /await this\.lastStartOpts\.beforeMicStart\(\)/)
  assert.match(recBody, /const useAec = attempt <= 1/)
  assert.match(recBody, /echoCancellation:\s*useAec/)
  assert.match(recBody, /navigator\.mediaDevices\.getUserMedia/)
  assert.match(recBody, /freshMic=1 aec=\$\{useAec \? 1 : 0\}/)

  // Verify 2-stage watchdog allows Attempt 1 (1100ms) + Attempt 2 RemoteIO fallback (1500ms)
  assert.match(streamSrc, /const MAX_DEAD_MIC_RECOVERIES = 2/)
  assert.match(streamSrc, /this\.deadMicRecoveryAttempts === 0 \? 1100 : 1500/)
})

test('WalkStreamDictationSession dead-mic recovery also unconditionally reacquires getUserMedia on iOS stall', () => {
  const recStart = streamSrc.indexOf('private async _recoverStalledDictationCapture(')
  const recEnd = streamSrc.indexOf('async start(): Promise<void>', recStart)
  assert.ok(recStart > 0 && recEnd > recStart, '_recoverStalledDictationCapture block should exist')
  const recBody = streamSrc.slice(recStart, recEnd)

  assert.doesNotMatch(
    recBody,
    /track\.readyState\s*!==\s*'live'\s*\|\|\s*track\.muted/,
    'Dictation mic stall recovery must NOT skip fresh getUserMedia when iOS zombie track reports live & unmuted',
  )
  assert.match(recBody, /navigator\.mediaDevices\.getUserMedia/)
  assert.match(recBody, /freshMic=1/)
})

test('WalkVoiceStreamClient defers outputPlayer.unlock() until after beforeMicStart + CoreAudio settle + getUserMedia on native iOS shell', () => {
  const startIdx = streamSrc.indexOf('async start(opts: WalkStreamStartOptions): Promise<void>')
  const endIdx = streamSrc.indexOf('private _teardownCaptureNodesOnly(', startIdx)
  assert.ok(startIdx > 0 && endIdx > startIdx)
  const startBody = streamSrc.slice(startIdx, endIdx)

  assert.match(startBody, /if \(!nativeIos\) \{\s*this\.outputPlayer\.unlock\(\);\s*\}/)
  assert.match(startBody, /await opts\.beforeMicStart\(\)[\s\S]*setTimeout\(resolve,\s*140\)/)
  assert.match(startBody, /await this\._startPcmCapture\([\s\S]*if \(nativeIos && this\.active\) \{\s*this\.outputPlayer\?\.unlock\(\);\s*\}/)
})

test('WalkVoiceStreamClient connects with 6500ms stalled-WS fresh-socket retry and cleans up timer on stop', () => {
  assert.match(streamSrc, /stream_ws_stall_retry/)
  assert.match(streamSrc, /retry_fresh_ws_after_6500ms/)
  assert.match(streamSrc, /this\._clearWsStallRetryTimer\(\)/)
  assert.doesNotMatch(streamSrc, /playEarcon/, 'streamAudio.ts must remain earcon-free')
})

test('Walk stream start force-releases Swift native audio session and localizes upstream packet timeout error', () => {
  assert.match(benchSrc, /syncNativeWalkKeepAlive\(false,\s*'stream_start',\s*\{\s*force:\s*true\s*\}\)/)
  assert.match(benchSrc, /timed out waiting for the next audio packet/i)
  assert.match(benchSrc, /麦克风音频流未送达，请再点一次重试/)
})

test('iOS foreground resume & push-reply auto-listen wait 650ms for UIApplication + CoreAudio settle and cancel timer on hidden', () => {
  assert.match(bridgeSrc, /let fgResumeTimer: any = null/)
  assert.match(bridgeSrc, /if \(document\.visibilityState === 'hidden'\) \{\s*clearFgResumeTimer\(\)/)
  assert.match(bridgeSrc, /const settleMs = isNativeIosShell\(\) \? 650 : 260/)
  assert.match(bridgeSrc, /clearFgResumeTimer\(\);\s*if \(typeof document !== 'undefined'\)/)
})
