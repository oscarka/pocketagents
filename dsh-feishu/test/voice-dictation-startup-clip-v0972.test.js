import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const ROOT = process.cwd()
const streamSrc = readFileSync(resolve(ROOT, 'hub/web/src/voice/streamAudio.ts'), 'utf8')
const bridgeSrc = readFileSync(resolve(ROOT, 'hub/web/src/voice/useWalkWindowBridge.ts'), 'utf8')
const holdSrc = readFileSync(resolve(ROOT, 'hub/web/src/hooks/useVoiceInput.ts'), 'utf8')
const cssSrc = readFileSync(resolve(ROOT, 'hub/web/src/styles/app.css'), 'utf8')

test('v0.9.72 dictation bypasses heavy iOS VPIO DSP constraints, extends warm mic TTL to 90s, and removes iOS AudioWorklet compile stall', () => {
  assert.match(streamSrc, /export const WARM_DICTATION_MIC_TTL_MS\s*=\s*90_000/)
  assert.match(streamSrc, /const MAX_DICTATION_PRE_READY_FRAMES\s*=\s*200/)
  assert.match(streamSrc, /const PREWARM_WS_PING_INTERVAL_MS\s*=\s*15_000/)
  assert.match(streamSrc, /prewarmedWsLastPongAt/)

  // Lightweight RemoteIO constraints (all 3 VPIO DSP flags disabled for 1-way push-to-talk)
  const fastMicStart = streamSrc.indexOf('async function openFastDictationMicStream(')
  const fastMicEnd = streamSrc.indexOf('function buildVoiceStreamWsUrl(', fastMicStart)
  assert.ok(fastMicStart > 0 && fastMicEnd > fastMicStart)
  const fastMicBody = streamSrc.slice(fastMicStart, fastMicEnd)
  assert.match(fastMicBody, /echoCancellation:\s*false/)
  assert.match(fastMicBody, /noiseSuppression:\s*false/)
  assert.match(fastMicBody, /autoGainControl:\s*false/)

  // Direct ScriptProcessorNode(2048) on iOS WKWebView skips +50~585ms audioWorklet.addModule() stall
  // while keeping dead-mic watchdog active (350ms warm / 900ms cold)
  const attachStart = streamSrc.indexOf('private async _attachCaptureGraph(')
  const attachEnd = streamSrc.indexOf('private async _recoverStalledDictationCapture(', attachStart)
  assert.ok(attachStart > 0 && attachEnd > attachStart)
  const attachBody = streamSrc.slice(attachStart, attachEnd)
  assert.match(attachBody, /const useDirectScriptProcessor = dedicatedOnIos \|\| preferScriptProcessor/)
  assert.match(attachBody, /const stallMs = this\.usedWarmMic \? 350 : 900/)
  assert.match(attachBody, /ctx\.createScriptProcessor\(2048,\s*1,\s*1\)/)
  assert.doesNotMatch(attachBody, /if \(preferScriptProcessor \|\| this\.deadMicRecovered\) return/)

  // Early release during cold getUserMedia stashes the resolved stream for 0ms immediate retry
  assert.match(streamSrc, /if \(!this\.cancelled && this\.opts\.keepWarmMic !== false\)\s*\{\s*stashWarmDictationMic\(stream/)
  assert.match(streamSrc, /const micNeverOpened = !this\.micReadyFired && this\.sentAudioFrames === 0/)
  assert.match(streamSrc, /nzFrames=\$\{this\.nonZeroPcmFrames\}/)
})

test('v0.9.72 in-flight prewarmDictationMic hands off cleanly without duplicate getUserMedia or leaks', () => {
  const prewarmStart = streamSrc.indexOf('export function prewarmDictationMic(')
  const prewarmEnd = streamSrc.indexOf('function ensureStreamLifecycleListeners(', prewarmStart)
  assert.ok(prewarmStart > 0 && prewarmEnd > prewarmStart)
  const prewarmBody = streamSrc.slice(prewarmStart, prewarmEnd)
  assert.match(prewarmBody, /claimed:\s*false/)
  assert.match(prewarmBody, /if \(entry\.claimed\) return/)
  assert.match(prewarmBody, /if \(warmDictationMicGen !== gen \|\| isHidden\)/)

  assert.match(streamSrc, /async function takePendingPrewarmDictationMic\(/)
  assert.match(streamSrc, /entry\.claimed = true/)
  assert.match(streamSrc, /else if \(warmDictationMicPending\)/)
})

test('v0.9.72 Chat dictation avoids repeated 2.7s Walk-Mode keep-alive teardowns and defers re-arm until warm mic releases', () => {
  const byokStart = bridgeSrc.indexOf('(window as any).__dshVoiceByokStt = {')
  const byokEnd = bridgeSrc.indexOf('let chatDictRecorder:', byokStart)
  assert.ok(byokStart > 0 && byokEnd > byokStart)
  const byokBody = bridgeSrc.slice(byokStart, byokEnd)

  assert.match(byokBody, /prewarmMic:\s*\(\)\s*=>/)
  assert.match(byokBody, /hasWarmMic:\s*\(\)\s*=>\s*hasWarmDictationMic\(\)/)
  assert.match(
    byokBody,
    /const needsNativeKeepAliveRelease = isNativeIosShell\(\)\s*&& Boolean\(lastKeepAliveSigRef\.current\)/,
    'must only tear down native keep-alive when actually armed, not merely because Walk Mode is open',
  )
  assert.match(
    byokBody,
    /const keepWarmMicAfterTurn = !aiTabActiveRef\.current/,
    'must keep warm dictation mic across consecutive chat turns even when Walk Mode is open in background tab',
  )
  assert.match(byokBody, /rearmWalkKeepAliveIfIdle\('chat_warm_mic_released'\)/)
})

test('v0.9.72 Hold-to-talk overlay distinguishes mic-preparing from live green capture, drives real audio level bars, and pre-warms mic on explicit voice-mode toggle', () => {
  // Explicit tap on 「🎙️ 语音」 pre-warms mic (NOT automatic page init or session open)
  const toggleStart = holdSrc.indexOf('export function toggleWechatVoiceMode(')
  const toggleEnd = holdSrc.indexOf('export function initWechatVoiceMode(', toggleStart)
  assert.ok(toggleStart > 0 && toggleEnd > toggleStart)
  assert.match(holdSrc.slice(toggleStart, toggleEnd), /__dshVoiceByokStt\.prewarmMic\?\.\(\)/)

  // Honest mic-preparing -> live green transition + real volume level bars + zero chime
  assert.match(holdSrc, /overlay\.classList\.toggle\('mic-preparing',\s*isPreparingMic\)/)
  assert.match(holdSrc, /overlay\.classList\.toggle\('mic-live-level',\s*isLiveByokAudio\)/)
  assert.match(holdSrc, /正在打开麦克风，亮绿后说话/)
  assert.match(holdSrc, /onLevel:\s*\(lvl:\s*any\)\s*=>/)
  assert.match(holdSrc, /updateWechatVoiceWaveLevel\(lvl\)/)
  assert.match(holdSrc, /res\?\.micNeverOpened/)
  assert.doesNotMatch(holdSrc, /playEarcon/, 'must keep zero chime/earcon in chat dictation')

  // Matching CSS rules for honest calm preparing bubble & real-time wave height transitions
  assert.match(cssSrc, /\.wechat-voice-overlay\.mic-preparing\.zone-send \.wechat-voice-bubble/)
  assert.match(cssSrc, /\.wechat-voice-overlay\.mic-preparing \.wechat-voice-wave span/)
  assert.match(cssSrc, /\.wechat-voice-overlay\.mic-live-level \.wechat-voice-wave span/)
  assert.match(cssSrc, /\.wechat-hold-talk-btn\.holding\.mic-preparing/)
})
