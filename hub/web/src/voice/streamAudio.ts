// Unified WebSocket Streaming Voice Client for PocketAgents Voice AI Hub.
// Captures continuous 16kHz mono PCM16 via AudioWorklet (with ScriptProcessorNode fallback),
// streams raw binary frames over single-port `/api/voice/stream`, renders live subtitles,
// and plays BOTH 24kHz streaming PCM16 (Route A: Qwen Omni / OpenAI Realtime)
// AND decoded MP3/WAV TTS chunks (Route B: Streaming ASR + ANY Brain + ANY TTS)
// inside Web Audio API so iOS WKWebView stays 100% full-duplex with hardware AEC & <1ms barge-in.

import { evaluateStreamingBargeIn } from './bargeInGate.js';
import { LOCAL_STANDBY_PREROLL_FRAMES, LocalVoiceWakeDetector } from './localVoiceWake.js';
import { isNativeIosShell, setWalkStreamAudioActive, type WalkSpeechPlayer } from './walkAudio';

export { LOCAL_STANDBY_PREROLL_FRAMES, LocalVoiceWakeDetector };

const PCM16_WORKLET_CODE = `
class PocketAgentsPcm16Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pending = [];
    this.cursor = 0;
    this.output = [];
    this.ratio = sampleRate / 16000;
    this.notifiedReady = false;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) return true;
    if (!this.notifiedReady) {
      this.notifiedReady = true;
      this.port.postMessage({ micReady: true });
    }
    for (let i = 0; i < channel.length; i += 1) {
      this.pending.push(channel[i]);
    }
    while (this.cursor + this.ratio <= this.pending.length) {
      let value;
      if (this.ratio >= 1) {
        const start = Math.floor(this.cursor);
        const end = Math.max(start + 1, Math.floor(this.cursor + this.ratio));
        let sum = 0;
        for (let i = start; i < end; i += 1) sum += this.pending[i];
        value = sum / (end - start);
      } else {
        const start = Math.floor(this.cursor);
        const frac = this.cursor - start;
        const next = Math.min(start + 1, this.pending.length - 1);
        value = this.pending[start] * (1 - frac) + this.pending[next] * frac;
      }
      this.output.push(Math.max(-1, Math.min(1, value)));
      this.cursor += this.ratio;

      // 800 samples = 50ms @ 16kHz = 1600 bytes PCM16 (halves initial worklet buffering latency)
      if (this.output.length >= 800) {
        const pcm = new Int16Array(800);
        let peak = 0;
        for (let i = 0; i < 800; i += 1) {
          const s = this.output[i];
          const a = Math.abs(s);
          if (a > peak) peak = a;
          pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
        }
        this.output.splice(0, 800);
        this.port.postMessage({ level: peak, pcm16: pcm.buffer }, [pcm.buffer]);
      }
    }
    const consumed = Math.floor(this.cursor);
    if (consumed > 0) {
      this.pending.splice(0, consumed);
      this.cursor -= consumed;
    }
    return true;
  }
}
registerProcessor('pocketagents-pcm16-input', PocketAgentsPcm16Processor);
`;

// Cache worklet Blob URL across streaming sessions to avoid repeated Blob allocation on reconnect
let cachedWorkletBlobUrl = '';
function getWorkletBlobUrl(): string {
  if (!cachedWorkletBlobUrl && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([PCM16_WORKLET_CODE], { type: 'application/javascript' });
    cachedWorkletBlobUrl = URL.createObjectURL(blob);
  }
  return cachedWorkletBlobUrl;
}

const MAX_PRE_READY_PCM_FRAMES = 80; // ~8.0 seconds @ 100ms per frame so early speech while WS shakes hands is never dropped
const MAX_DICTATION_PRE_READY_FRAMES = 200; // ~8.4s @ 42ms/frame (iOS) or ~10s @ 50ms/frame (worklet) so Sentence 1 is never dropped on slow connects
const PREWARM_WS_IDLE_TTL_MS = 45_000;
const PREWARM_WS_PING_INTERVAL_MS = 15_000;
const PREWARM_WS_PONG_MAX_AGE_MS = 24_000;
export const WARM_DICTATION_MIC_TTL_MS = 90_000;

// Reusable warm AudioContext + compiled AudioWorklet for Chat/Triage dictation so iOS WKWebView
// avoids ~250-400ms repeated `addModule()` compilation and unlocks inside the original user gesture.
let sharedDictationCtx: AudioContext | null = null;
const sharedDictationWorkletMap = new WeakMap<AudioContext, Promise<boolean>>();

// Standby WebSocket pre-warm pool (consumes 0 upstream Volcengine sessions until `start` is sent,
// cutting cross-ocean TLS/WSS cold-start from ~3.5s down to ~1.0s on button press!).
let prewarmedWs: WebSocket | null = null;
let prewarmedWsUrl = '';
let prewarmedWsLastPongAt = 0;
let prewarmedWsIdleTimer: any = null;
let prewarmedWsPingTimer: any = null;

// 90s warm microphone hold between consecutive chat voice turns so follow-up replies
// hit micMs ≈ 0ms (bypassing iOS ~1s AirPods HFP / CoreAudio cold start), while immediately
// releasing on app background, chat close, video playback, Walk Mode, or 90s idle so Hi-Fi A2DP music is preserved!
let warmDictationStream: MediaStream | null = null;
let warmDictationMicPending: { promise: Promise<MediaStream | null>; claimed: boolean } | null = null;
let warmDictationMicGen = 0;
let warmDictationReleaseTimer: any = null;
let warmDictationReleaseHook: (() => void) | null = null;
let streamLifecycleBound = false;

async function openFastDictationMicStream(): Promise<MediaStream> {
  // Disable iOS WebKit VPIO DSP (`echoCancellation`, `noiseSuppression`, `autoGainControl`) for one-way
  // push-to-talk dictation so CoreAudio uses lightweight RemoteIO instead of ~1s VPIO cold-start;
  // server-side SeedASR / Qwen ASR already performs neural denoising & gain normalization.
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (err: any) {
    const errName = String(err?.name || '');
    if (errName === 'OverconstrainedError' || errName === 'NotSupportedError' || errName === 'TypeError') {
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

function buildVoiceStreamWsUrl(authToken: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const tok = encodeURIComponent(String(authToken || '').trim());
  return `${proto}//${window.location.host}/api/voice/stream${tok ? `?token=${tok}` : ''}`;
}

function clearPrewarmWsTimers(): void {
  if (prewarmedWsIdleTimer) {
    clearTimeout(prewarmedWsIdleTimer);
    prewarmedWsIdleTimer = null;
  }
  if (prewarmedWsPingTimer) {
    clearInterval(prewarmedWsPingTimer);
    prewarmedWsPingTimer = null;
  }
}

export function closePrewarmedVoiceStreamSocket(): void {
  clearPrewarmWsTimers();
  const ws = prewarmedWs;
  prewarmedWs = null;
  prewarmedWsUrl = '';
  prewarmedWsLastPongAt = 0;
  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'prewarm_close');
      }
    } catch {}
  }
}

export function disposeSharedDictationContext(): void {
  const ctx = sharedDictationCtx;
  sharedDictationCtx = null;
  if (ctx) {
    try {
      sharedDictationWorkletMap.delete(ctx);
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    } catch {}
  }
}

export function releaseWarmDictationMic(): void {
  warmDictationMicGen += 1;
  warmDictationMicPending = null;
  if (warmDictationReleaseTimer) {
    clearTimeout(warmDictationReleaseTimer);
    warmDictationReleaseTimer = null;
  }
  const stream = warmDictationStream;
  warmDictationStream = null;
  const hook = warmDictationReleaseHook;
  warmDictationReleaseHook = null;
  if (stream) {
    for (const t of stream.getTracks()) {
      try {
        t.onended = null;
        t.stop();
      } catch {}
    }
  }
  disposeSharedDictationContext();
  if (hook) {
    try { hook(); } catch {}
  }
}

export function hasWarmDictationMic(): boolean {
  if (!warmDictationStream) return false;
  return warmDictationStream.getAudioTracks().some(t => t.readyState === 'live');
}

export function prewarmDictationMic(onRelease?: (() => void) | null): void {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (hasWarmDictationMic() || warmDictationMicPending) return;
  ensureStreamLifecycleListeners();
  const gen = ++warmDictationMicGen;
  const entry: { promise: Promise<MediaStream | null>; claimed: boolean } = {
    promise: openFastDictationMicStream().catch(() => null),
    claimed: false,
  };
  warmDictationMicPending = entry;
  void entry.promise.then(stream => {
    if (warmDictationMicPending === entry) {
      warmDictationMicPending = null;
    }
    if (!stream) return;
    if (entry.claimed) return;
    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (warmDictationMicGen !== gen || isHidden) {
      for (const t of stream.getTracks()) {
        try { t.onended = null; t.stop(); } catch {}
      }
      return;
    }
    stashWarmDictationMic(stream, onRelease || null);
  });
}

function ensureStreamLifecycleListeners(): void {
  if (streamLifecycleBound || typeof document === 'undefined' || typeof window === 'undefined') return;
  streamLifecycleBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      releaseWarmDictationMic();
      disposeSharedDictationContext();
      closePrewarmedVoiceStreamSocket();
    }
  });
  window.addEventListener('pagehide', () => {
    releaseWarmDictationMic();
    disposeSharedDictationContext();
    closePrewarmedVoiceStreamSocket();
  });
}

export function prewarmVoiceStreamSocket(authToken: string): void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  ensureStreamLifecycleListeners();

  const wsUrl = buildVoiceStreamWsUrl(authToken);
  if (
    prewarmedWs
    && prewarmedWsUrl === wsUrl
    && (prewarmedWs.readyState === WebSocket.OPEN || prewarmedWs.readyState === WebSocket.CONNECTING)
  ) {
    if (prewarmedWsIdleTimer) clearTimeout(prewarmedWsIdleTimer);
    prewarmedWsIdleTimer = setTimeout(() => closePrewarmedVoiceStreamSocket(), PREWARM_WS_IDLE_TTL_MS);
    return;
  }

  closePrewarmedVoiceStreamSocket();
  let ws: WebSocket;
  try {
    ws = new WebSocket(wsUrl);
  } catch {
    return;
  }
  ws.binaryType = 'arraybuffer';
  prewarmedWs = ws;
  prewarmedWsUrl = wsUrl;

  ws.onopen = () => {
    if (prewarmedWs !== ws) return;
    prewarmedWsLastPongAt = Date.now();
    if (prewarmedWsPingTimer) clearInterval(prewarmedWsPingTimer);
    prewarmedWsPingTimer = setInterval(() => {
      if (prewarmedWs !== ws || ws.readyState !== WebSocket.OPEN) {
        clearPrewarmWsTimers();
        return;
      }
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
    }, PREWARM_WS_PING_INTERVAL_MS);
  };
  ws.onmessage = ev => {
    if (prewarmedWs !== ws || typeof ev.data !== 'string') return;
    if (ev.data.includes('"pong"')) {
      prewarmedWsLastPongAt = Date.now();
    }
  };
  ws.onerror = () => {
    if (prewarmedWs === ws) closePrewarmedVoiceStreamSocket();
  };
  ws.onclose = () => {
    if (prewarmedWs === ws) closePrewarmedVoiceStreamSocket();
  };
  prewarmedWsIdleTimer = setTimeout(() => {
    if (prewarmedWs === ws) closePrewarmedVoiceStreamSocket();
  }, PREWARM_WS_IDLE_TTL_MS);
}

function takePrewarmedVoiceStreamSocket(wsUrl: string): { ws: WebSocket; reused: boolean } {
  ensureStreamLifecycleListeners();
  const isStaleOpen = Boolean(
    prewarmedWs
    && prewarmedWs.readyState === WebSocket.OPEN
    && prewarmedWsLastPongAt > 0
    && Date.now() - prewarmedWsLastPongAt > PREWARM_WS_PONG_MAX_AGE_MS,
  );
  if (
    prewarmedWs
    && !isStaleOpen
    && prewarmedWsUrl === wsUrl
    && (prewarmedWs.readyState === WebSocket.OPEN || prewarmedWs.readyState === WebSocket.CONNECTING)
  ) {
    const ws = prewarmedWs;
    prewarmedWs = null;
    prewarmedWsUrl = '';
    prewarmedWsLastPongAt = 0;
    clearPrewarmWsTimers();
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    ws.binaryType = 'arraybuffer';
    return { ws, reused: true };
  }
  closePrewarmedVoiceStreamSocket();
  const ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';
  return { ws, reused: false };
}

function takeWarmDictationMic(): MediaStream | null {
  if (warmDictationReleaseTimer) {
    clearTimeout(warmDictationReleaseTimer);
    warmDictationReleaseTimer = null;
  }
  const stream = warmDictationStream;
  warmDictationStream = null;
  warmDictationReleaseHook = null;
  if (!stream) return null;
  const tracks = stream.getAudioTracks();
  if (tracks.length === 0 || tracks.every(t => t.readyState !== 'live')) {
    for (const t of stream.getTracks()) {
      try { t.onended = null; t.stop(); } catch {}
    }
    return null;
  }
  for (const t of tracks) {
    try {
      t.onended = null;
      t.enabled = true;
    } catch {}
  }
  return stream;
}

async function takePendingPrewarmDictationMic(): Promise<MediaStream | null> {
  const entry = warmDictationMicPending;
  if (!entry) return null;
  entry.claimed = true;
  warmDictationMicPending = null;
  const stream = await entry.promise.catch(() => null);
  if (!stream) return takeWarmDictationMic();
  const liveTracks = stream.getAudioTracks().filter(t => t.readyState === 'live');
  if (liveTracks.length === 0) return null;
  for (const t of liveTracks) {
    try {
      t.onended = null;
      t.enabled = true;
    } catch {}
  }
  return stream;
}

function stashWarmDictationMic(stream: MediaStream | null, onRelease?: (() => void) | null): void {
  if (!stream) return;
  const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const liveTracks = stream.getAudioTracks().filter(t => t.readyState === 'live');
  if (isHidden || liveTracks.length === 0) {
    for (const t of stream.getTracks()) {
      try { t.onended = null; t.stop(); } catch {}
    }
    if (onRelease) {
      try { onRelease(); } catch {}
    }
    return;
  }
  if (warmDictationStream && warmDictationStream !== stream) {
    releaseWarmDictationMic();
  }
  ensureStreamLifecycleListeners();
  for (const t of liveTracks) {
    try {
      t.enabled = false;
      t.onended = () => {
        if (warmDictationStream === stream) {
          releaseWarmDictationMic();
        }
      };
    } catch {}
  }
  warmDictationStream = stream;
  warmDictationReleaseHook = onRelease || null;
  if (warmDictationReleaseTimer) clearTimeout(warmDictationReleaseTimer);
  warmDictationReleaseTimer = setTimeout(() => {
    if (warmDictationStream === stream) {
      releaseWarmDictationMic();
    }
  }, WARM_DICTATION_MIC_TTL_MS);
}

function acquireWarmDictationContext(): AudioContext | null {
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  const st = sharedDictationCtx ? String(sharedDictationCtx.state || '') : '';
  if (!sharedDictationCtx || st === 'closed' || st === 'interrupted') {
    if (sharedDictationCtx && st !== 'closed') {
      try { void sharedDictationCtx.close(); } catch {}
    }
    sharedDictationCtx = new Ctor();
  }
  return sharedDictationCtx;
}

function ensureDictationWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
    return Promise.resolve(false);
  }
  const existing = sharedDictationWorkletMap.get(ctx);
  if (existing) return existing;
  const p = ctx.audioWorklet
    .addModule(getWorkletBlobUrl())
    .then(() => true)
    .catch(() => {
      sharedDictationWorkletMap.delete(ctx);
      return false;
    });
  sharedDictationWorkletMap.set(ctx, p);
  return p;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/i, '').trim();
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function downsampleFloat32ToPcm16(input: Float32Array, inRate: number, outRate = 16000): { pcm: Int16Array; level: number } {
  if (input.length === 0) return { pcm: new Int16Array(0), level: 0 };
  const ratio = Math.max(0.25, inRate / outRate);
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const pcm = new Int16Array(outLen);
  let peak = 0;
  for (let i = 0; i < outLen; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += input[j];
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    const a = Math.abs(sample);
    if (a > peak) peak = a;
    pcm[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return { pcm, level: peak };
}

/**
 * Unified full-duplex Web Audio output queue for BOTH:
 * - Route A: raw 24kHz PCM16 frames (Qwen Omni / OpenAI Realtime)
 * - Route B: encoded MP3/WAV TTS chunks decoded via `AudioContext.decodeAudioData`
 *
 * Playing exclusively inside WebKit's Web Audio `AudioContext` avoids calling Swift's
 * `nativeBridge.playBase64Audio` (which switches `AVAudioSession` to `.playback` and kills
 * WKWebView's live `getUserMedia` mic stream), preserving hardware AEC and <1ms synchronous barge-in!
 */
class StreamAudioOutputPlayer {
  private ctx: AudioContext | null = null;
  private nextTime = 0;
  private activeNodes: Set<AudioBufferSourceNode> = new Set();
  private encodedQueue: Array<{ audioBase64: string; mimeType: string; gen: number }> = [];
  private drainingEncoded = false;
  private fallbackAudio: HTMLAudioElement | null = null;
  private fallbackUrl = '';
  private playGen = 0;
  private playbackRate = 1.0;
  private speaking = false;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  private emitSpeaking(next: boolean): void {
    if (this.speaking === next) return;
    this.speaking = next;
    this.onSpeakingChange?.(next);
  }

  isSpeaking(): boolean {
    return this.speaking || this.activeNodes.size > 0 || this.drainingEncoded || this.encodedQueue.length > 0 || Boolean(this.fallbackAudio);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const ctx: AudioContext = new Ctor();
      ctx.onstatechange = () => {
        if (this.ctx === ctx && ctx.state === 'suspended' && this.activeNodes.size > 0) {
          void ctx.resume().catch(() => {});
        }
      };
      this.ctx = ctx;
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Call synchronously inside user tap handler so iOS Safari / WKWebView unlocks audio output.
   */
  unlock(): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore unlock errors
    }
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.75, Math.min(3.0, Number(rate) || 1.0));
    for (const node of this.activeNodes) {
      try { node.playbackRate.value = this.playbackRate; } catch {}
    }
    if (this.fallbackAudio) {
      try { (this.fallbackAudio as any).preservesPitch = true; } catch {}
      try { (this.fallbackAudio as any).webkitPreservesPitch = true; } catch {}
      try { this.fallbackAudio.defaultPlaybackRate = this.playbackRate; } catch {}
      try { this.fallbackAudio.playbackRate = this.playbackRate; } catch {}
    }
  }

  private scheduleAudioBuffer(ctx: AudioContext, audioBuf: AudioBuffer, gen: number): void {
    if (gen !== this.playGen) return;
    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    try { src.playbackRate.value = this.playbackRate; } catch {}
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextTime);
    const dur = audioBuf.duration / this.playbackRate;
    this.nextTime = startAt + dur;

    this.activeNodes.add(src);
    this.emitSpeaking(true);

    src.onended = () => {
      this.activeNodes.delete(src);
      if (this.activeNodes.size === 0 && !this.drainingEncoded && this.encodedQueue.length === 0 && !this.fallbackAudio) {
        this.emitSpeaking(false);
      }
    };
    try {
      src.start(startAt);
    } catch {
      this.activeNodes.delete(src);
      if (this.activeNodes.size === 0 && !this.drainingEncoded && this.encodedQueue.length === 0 && !this.fallbackAudio) {
        this.emitSpeaking(false);
      }
    }
  }

  enqueuePcm16Base64(b64: string, sampleRate = 24000): void {
    const ctx = this.ensureContext();
    if (!ctx || !b64) return;
    const bytes = decodeBase64ToBytes(b64);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount <= 0) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
    const floats = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      floats[i] = view.getInt16(i * 2, true) / 32768;
    }
    const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
    audioBuf.copyToChannel(floats, 0);
    this.scheduleAudioBuffer(ctx, audioBuf, this.playGen);
  }

  enqueueEncodedBase64(b64: string, mimeType = 'audio/mpeg'): void {
    if (!b64) return;
    this.encodedQueue.push({ audioBase64: b64, mimeType, gen: this.playGen });
    this.emitSpeaking(true);
    void this._drainEncodedQueue();
  }

  private async _playHtmlAudioFallback(bytes: Uint8Array, mimeType: string, gen: number): Promise<void> {
    if (gen !== this.playGen) return;
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: mimeType || 'audio/mpeg',
    });
    const url = URL.createObjectURL(blob);
    if (gen !== this.playGen) {
      URL.revokeObjectURL(url);
      return;
    }
    this.fallbackUrl = url;
    const audio = new Audio(url);
    (audio as any).playsInline = true;
    try { (audio as any).preservesPitch = true; } catch {}
    try { (audio as any).webkitPreservesPitch = true; } catch {}
    try { audio.defaultPlaybackRate = this.playbackRate; } catch {}
    try { audio.playbackRate = this.playbackRate; } catch {}
    this.fallbackAudio = audio;
    await new Promise<void>(resolve => {
      const done = () => {
        if (this.fallbackAudio === audio) this.fallbackAudio = null;
        if (this.fallbackUrl === url) {
          URL.revokeObjectURL(url);
          this.fallbackUrl = '';
        }
        resolve();
      };
      audio.onended = done;
      audio.onerror = done;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(done);
    });
  }

  private async _drainEncodedQueue(): Promise<void> {
    if (this.drainingEncoded) return;
    this.drainingEncoded = true;
    try {
      while (this.encodedQueue.length > 0) {
        const item = this.encodedQueue.shift()!;
        if (item.gen !== this.playGen) continue;
        const bytes = decodeBase64ToBytes(item.audioBase64);
        if (!bytes.byteLength) continue;

        const ctx = this.ensureContext();
        let scheduled = false;
        if (ctx && ctx.state !== 'closed') {
          try {
            if (ctx.state === 'suspended') {
              await ctx.resume().catch(() => {});
            }
            const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
              const maybePromise = ctx.decodeAudioData(
                arrayBuf,
                b => resolve(b),
                err => reject(err || new Error('decode failed')),
              );
              if (maybePromise && typeof (maybePromise as any).then === 'function') {
                (maybePromise as Promise<AudioBuffer>).then(resolve, reject);
              }
            });
            if (item.gen !== this.playGen) continue;
            this.scheduleAudioBuffer(ctx, decoded, item.gen);
            scheduled = true;
          } catch {
            // Codec decode failed; fall through to in-WebView HTMLAudioElement (never Swift AVAudioSession!)
          }
        }
        if (!scheduled && item.gen === this.playGen) {
          await this._playHtmlAudioFallback(bytes, item.mimeType, item.gen);
        }
      }
    } finally {
      this.drainingEncoded = false;
      if (this.activeNodes.size === 0 && this.encodedQueue.length === 0 && !this.fallbackAudio) {
        this.emitSpeaking(false);
      }
    }
  }

  clear(): void {
    this.playGen += 1;
    this.encodedQueue = [];
    for (const node of this.activeNodes) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {}
    }
    this.activeNodes.clear();
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.onended = null;
        this.fallbackAudio.onerror = null;
        this.fallbackAudio.pause();
        this.fallbackAudio.src = '';
      } catch {}
      this.fallbackAudio = null;
    }
    if (this.fallbackUrl) {
      try { URL.revokeObjectURL(this.fallbackUrl); } catch {}
      this.fallbackUrl = '';
    }
    if (this.ctx) {
      this.nextTime = this.ctx.currentTime;
    } else {
      this.nextTime = 0;
    }
    this.emitSpeaking(false);
  }

  dispose(): void {
    this.clear();
    if (this.ctx) {
      try { void this.ctx.close(); } catch {}
      this.ctx = null;
    }
  }
}

export interface WalkStreamReadyInfo {
  mode: string;
  adapter: string;
  providerLabel: string;
  model: string;
  voice?: string;
  micMs?: number;
  wsMs?: number;
  connectMs?: number;
  totalMs?: number;
  bufferedFrames?: number;
}

export interface WalkStreamCallbacks {
  onReady?: (info: WalkStreamReadyInfo) => void;
  onSpeechStarted?: () => void;
  onSpeechStopped?: () => void;
  onPartial?: (text: string) => void;
  onFinal?: (text: string, sttMs: number) => void;
  onThinking?: (text: string) => void;
  onTurnResult?: (turn: any, fromRealtimeTool?: boolean) => void;
  onAssistantDelta?: (delta: string) => void;
  onAssistantDone?: (text: string) => void;
  onNativeTtsNeeded?: (replyText: string, chunks: string[]) => void;
  onSpeakingChange?: (speaking: boolean) => void;
  onBargeIn?: (reason: string, text: string) => void;
  onIdleStandby?: (idleMs: number) => void;
  onLocalStandby?: (info: { idleMs: number; reason: string }) => void;
  onLocalWake?: (info: { reason: string; preRollFrames: number }) => void;
  onLevel?: (level: number) => void;
  onDiag?: (event: string, detail: string) => void;
  onError?: (msg: string, fatal: boolean) => void;
  onClose?: () => void;
}

export interface WalkStreamStartOptions {
  authToken: string;
  voiceSessionId: string;
  profileId?: string;
  mode?: 'auto' | 'pipeline' | 'realtime';
  activeHostId?: string;
  activeSessionId?: string;
  focusedApproval?: any;
  lang?: 'zh' | 'en';
  triagePending?: boolean;
  speechRate?: number;
  idleStandbyMs?: number;
  localVoiceWake?: boolean;
  wakeContextProvider?: () => {
    activeHostId?: string;
    activeSessionId?: string;
    focusedApproval?: any;
    lang?: 'zh' | 'en';
    triagePending?: boolean;
  };
  speechPlayer?: WalkSpeechPlayer | null;
  beforeMicStart?: () => Promise<boolean | void>;
  callbacks?: WalkStreamCallbacks;
}

export class WalkVoiceStreamClient {
  private ws: WebSocket | null = null;
  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private usingSharedCtx = false;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private muteGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private outputPlayer: StreamAudioOutputPlayer | null = null;
  private speechPlayer: WalkSpeechPlayer | null = null;
  private cb: WalkStreamCallbacks = {};
  private active = false;
  private ready = false;
  private currentEpoch = 1;
  private mode: 'pipeline' | 'realtime' = 'pipeline';
  private speechRate = 1.0;
  private preReadyPcmQueue: ArrayBuffer[] = [];
  private activeReplyText = '';
  private activeReplyChunks: string[] = [];
  private hasPendingApproval = false;
  private lastReportedSpeaking = false;
  private userSpeaking = false;
  private thinking = false;
  private idleStandbyMs = 0;
  private idleTimer: any = null;
  private localVoiceWake = false;
  private localStandby = false;
  private reconnectingFromStandby = false;
  private postWakeFirstFinalPending = false;
  private wakeDetector = new LocalVoiceWakeDetector();
  private standbyPreRollQueue: ArrayBuffer[] = [];
  private lastStartOpts: WalkStreamStartOptions | null = null;
  private wsConnectSeq = 0;
  private standbyWakePromise: Promise<boolean> | null = null;
  private capturedPcmFrames = 0;
  private deadMicWatchdogTimer: any = null;
  private deadMicRecoveryAttempts = 0;
  private wsStallRetryTimer: any = null;

  isActive(): boolean {
    return this.active;
  }

  isReady(): boolean {
    return this.active && this.ready && !this.localStandby;
  }

  isLocalStandby(): boolean {
    return this.active && this.localStandby;
  }

  isReconnectingFromStandby(): boolean {
    return this.active && this.reconnectingFromStandby;
  }

  isSpeaking(): boolean {
    return Boolean(this.outputPlayer?.isSpeaking());
  }

  isUserSpeaking(): boolean {
    return this.userSpeaking;
  }

  getMode(): 'pipeline' | 'realtime' {
    return this.mode;
  }

  private _clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private _clearDeadMicWatchdog(): void {
    if (this.deadMicWatchdogTimer) {
      clearTimeout(this.deadMicWatchdogTimer);
      this.deadMicWatchdogTimer = null;
    }
  }

  private _clearWsStallRetryTimer(): void {
    if (this.wsStallRetryTimer) {
      clearTimeout(this.wsStallRetryTimer);
      this.wsStallRetryTimer = null;
    }
  }

  private _stopMicStreamOnly(): void {
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) {
        try {
          t.onmute = null;
          t.onunmute = null;
          t.onended = null;
          t.stop();
        } catch {}
      }
      this.micStream = null;
    }
  }

  private _attachMicTrackListeners(stream: MediaStream): void {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    audioTrack.onmute = () => {
      this.cb.onDiag?.('stream_mic_muted', `ios=${isNativeIosShell() ? 1 : 0}`);
    };
    audioTrack.onunmute = () => {
      this.cb.onDiag?.('stream_mic_unmuted', `ios=${isNativeIosShell() ? 1 : 0}`);
      if (this.inputCtx && this.inputCtx.state === 'suspended') {
        void this.inputCtx.resume().catch(() => {});
      }
    };
    audioTrack.onended = () => {
      this.cb.onDiag?.('stream_mic_ended', `active=${this.active ? 1 : 0}`);
    };
  }

  private _closeSocketOnly(): void {
    this.wsConnectSeq += 1;
    this._clearWsStallRetryTimer();
    this.ready = false;
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  private _enterLocalStandby(idleMs: number, reason = 'idle_timeout'): void {
    if (!this.active) return;
    this._clearIdleTimer();
    this._closeSocketOnly();
    this.localStandby = true;
    this.reconnectingFromStandby = false;
    this.postWakeFirstFinalPending = false;
    this.userSpeaking = false;
    this.thinking = false;
    this.preReadyPcmQueue = [];
    this.standbyPreRollQueue = [];
    this.wakeDetector.reset(350);
    this.cb.onLevel?.(0);
    this.cb.onLocalStandby?.({ idleMs, reason });
  }

  private _armIdleTimer(): void {
    this._clearIdleTimer();
    if (!this.active || !this.ready || this.localStandby || this.idleStandbyMs < 3000) return;
    if (this.thinking || this.isSpeaking()) return;
    const ms = this.postWakeFirstFinalPending
      ? Math.min(this.idleStandbyMs, 12_000)
      : this.idleStandbyMs;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.active || this.localStandby || this.thinking || this.isSpeaking()) return;
      if (this.localVoiceWake && this.micStream) {
        this._enterLocalStandby(ms, 'idle_timeout');
        return;
      }
      const onIdle = this.cb.onIdleStandby;
      this.stop();
      onIdle?.(ms);
    }, ms);
  }

  setPlaybackRate(rate: number): void {
    this.speechRate = Math.max(0.75, Math.min(3.0, Number(rate) || 1.0));
    this.outputPlayer?.setPlaybackRate(this.speechRate);
    this.speechPlayer?.setPlaybackRate(this.speechRate);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'context', speechRate: this.speechRate }));
      } catch { }
    }
  }

  private _syncSpeakingState(speaking: boolean): void {
    if (this.lastReportedSpeaking === speaking) return;
    this.lastReportedSpeaking = speaking;
    if (speaking) {
      this._clearIdleTimer();
    } else if (this.active && this.ready && !this.thinking) {
      this._armIdleTimer();
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready) {
      try {
        this.ws.send(JSON.stringify({ type: 'speaking_state', speaking }));
      } catch {}
    }
    if (this.active) {
      this.cb.onSpeakingChange?.(speaking);
    }
  }

  private _flushPreReadyQueue(): number {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready || this.preReadyPcmQueue.length === 0) {
      return 0;
    }
    const count = this.preReadyPcmQueue.length;
    const frames = this.preReadyPcmQueue;
    this.preReadyPcmQueue = [];
    for (const buf of frames) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(buf);
      }
    }
    return count;
  }

  private _buildStartPayload(opts: WalkStreamStartOptions): string {
    const freshCtx = opts.wakeContextProvider ? opts.wakeContextProvider() : null;
    const activeHostId = freshCtx?.activeHostId !== undefined ? freshCtx.activeHostId : (opts.activeHostId || '');
    const activeSessionId = freshCtx?.activeSessionId !== undefined ? freshCtx.activeSessionId : (opts.activeSessionId || '');
    const focusedApproval = freshCtx?.focusedApproval !== undefined ? freshCtx.focusedApproval : (opts.focusedApproval || null);
    const lang = freshCtx?.lang || opts.lang || 'zh';
    const triagePending = freshCtx?.triagePending !== undefined ? Boolean(freshCtx.triagePending) : Boolean(opts.triagePending);
    this.hasPendingApproval = Boolean(focusedApproval);
    return JSON.stringify({
      type: 'start',
      voiceSessionId: opts.voiceSessionId,
      profileId: opts.profileId || '',
      mode: opts.mode || 'auto',
      activeHostId,
      activeSessionId,
      focusedApproval,
      lang,
      triagePending,
      ...(Number(opts.speechRate) > 0 ? { speechRate: Number(opts.speechRate) } : {}),
    });
  }

  private _connectStreamSocket(
    wsUrl: string,
    startPayload: string,
    startT0: number,
  ): Promise<{ readyInfo: WalkStreamReadyInfo; wsMs: number; flushedEarlyFrames: number }> {
    const seq = ++this.wsConnectSeq;
    this._clearWsStallRetryTimer();
    return new Promise((resolve, reject) => {
      let settled = false;
      let flushedEarlyFrames = 0;
      let retriedFresh = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this._clearWsStallRetryTimer();
          reject(new Error('连接实时语音通道超时，请检查网络或 Nginx WebSocket 代理'));
        }
      }, 15_000);

      const attachSocket = (ws: WebSocket, allowFreshRetry: boolean) => {
        if (seq !== this.wsConnectSeq || !this.active) {
          try { ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null; ws.close(); } catch {}
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this._clearWsStallRetryTimer();
            reject(new Error('语音会话已取消'));
          }
          return;
        }
        this.ws = ws;
        this._clearWsStallRetryTimer();
        if (allowFreshRetry && !retriedFresh) {
          this.wsStallRetryTimer = setTimeout(() => {
            this.wsStallRetryTimer = null;
            if (!settled && seq === this.wsConnectSeq && this.ws === ws && this.active) {
              retriedFresh = true;
              this.cb.onDiag?.('stream_ws_stall_retry', 'retry_fresh_ws_after_6500ms');
              retryOrFail('实时语音连接响应缓慢，自动重连');
            }
          }, 6500);
        }
        ws.onmessage = ev => {
          if (seq !== this.wsConnectSeq) return;
          if (typeof ev.data !== 'string') return;
          let msg: any;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'pong') return;

          if (msg.type === 'ready') {
            this._clearWsStallRetryTimer();
            this.ready = true;
            this.localStandby = false;
            this.reconnectingFromStandby = false;
            const wsMs = Math.max(0, Date.now() - startT0);
            this.mode = msg.mode === 'realtime' ? 'realtime' : 'pipeline';
            if (typeof msg.epoch === 'number') this.currentEpoch = msg.epoch;
            flushedEarlyFrames += this._flushPreReadyQueue();
            const readyInfo: WalkStreamReadyInfo = {
              mode: this.mode,
              adapter: String(msg.adapter || ''),
              providerLabel: String(msg.providerLabel || ''),
              model: String(msg.model || ''),
              voice: String(msg.voice || ''),
              connectMs: Number(msg.connectMs) || 0,
            };
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve({ readyInfo, wsMs, flushedEarlyFrames });
            }
            return;
          }

          if (msg.type === 'error') {
            const errText = String(msg.message || '实时语音通道异常');
            if (!settled && msg.fatal) {
              settled = true;
              clearTimeout(timer);
              this._clearWsStallRetryTimer();
              reject(new Error(errText));
              return;
            }
            this.cb.onError?.(errText, Boolean(msg.fatal));
            if (msg.fatal) this.stop();
            return;
          }

          this._handleServerEvent(msg);
        };

        const retryOrFail = (errMsg: string) => {
          this._clearWsStallRetryTimer();
          if (settled || seq !== this.wsConnectSeq) return;
          if (allowFreshRetry && this.active) {
            retriedFresh = true;
            try { ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null; ws.close(); } catch {}
            const fresh = new WebSocket(wsUrl);
            fresh.binaryType = 'arraybuffer';
            attachSocket(fresh, false);
            return;
          }
          settled = true;
          clearTimeout(timer);
          reject(new Error(errMsg));
        };

        ws.onerror = () => retryOrFail('无法建立实时语音 WebSocket 连接');
        ws.onclose = () => {
          if (seq !== this.wsConnectSeq) return;
          if (!settled) {
            retryOrFail('实时语音连接已断开');
            return;
          }
          this._clearWsStallRetryTimer();
          clearTimeout(timer);
          if (this.active && this.localVoiceWake && this.micStream && !this.localStandby) {
            // Upstream/proxy closed idle WS (e.g. Nginx timeout) — stay warmly ready in zero-traffic local standby!
            this._enterLocalStandby(0, 'ws_closed');
            return;
          }
          const wasActive = this.active;
          this._cleanupMediaAndSocket();
          if (wasActive) this.cb.onClose?.();
        };

        const sendStart = () => {
          if (seq !== this.wsConnectSeq) return;
          try {
            ws.send(startPayload);
          } catch {
            retryOrFail('实时语音连接发送初始化失败');
          }
        };
        if (ws.readyState === WebSocket.OPEN) {
          sendStart();
        } else {
          ws.onopen = sendStart;
        }
      };

      const { ws: initialWs } = takePrewarmedVoiceStreamSocket(wsUrl);
      attachSocket(initialWs, true);
    });
  }

  private _reconnectFromLocalStandby(reason = 'local_vad_speech'): Promise<boolean> {
    if (!this.active || !this.localStandby) return Promise.resolve(this.isReady());
    if (this.standbyWakePromise) return this.standbyWakePromise;
    const opts = this.lastStartOpts;
    if (!opts) return Promise.resolve(false);

    const startT0 = Date.now();
    this.reconnectingFromStandby = true;
    const preRoll = this.standbyPreRollQueue;
    this.standbyPreRollQueue = [];
    this.preReadyPcmQueue = preRoll.slice(-MAX_PRE_READY_PCM_FRAMES);
    const preRollFrames = this.preReadyPcmQueue.length;
    this.cb.onLocalWake?.({ reason, preRollFrames });

    const wsUrl = buildVoiceStreamWsUrl(opts.authToken);
    const startPayload = this._buildStartPayload(opts);

    const p = (async () => {
      try {
        const { readyInfo, wsMs, flushedEarlyFrames } = await this._connectStreamSocket(wsUrl, startPayload, startT0);
        if (!this.active) {
          this.stop();
          return false;
        }
        const extraFlushed = this._flushPreReadyQueue();
        this.postWakeFirstFinalPending = reason === 'local_vad_speech';
        this._armIdleTimer();
        this.cb.onReady?.({
          ...readyInfo,
          micMs: 0,
          wsMs,
          totalMs: Math.max(0, Date.now() - startT0),
          bufferedFrames: flushedEarlyFrames + extraFlushed,
        });
        return true;
      } catch (err: any) {
        if (!this.active) return false;
        this.cb.onDiag?.('stream_wake_reconnect_failed', `reason=${reason} err=${String(err?.message || 'unknown').slice(0, 120)}`);
        this._closeSocketOnly();
        this.localStandby = true;
        this.reconnectingFromStandby = false;
        this.postWakeFirstFinalPending = false;
        this.preReadyPcmQueue = [];
        this.standbyPreRollQueue = [];
        this.wakeDetector.reset(2500);
        this.cb.onLocalStandby?.({ idleMs: 0, reason: 'reconnect_failed' });
        return false;
      } finally {
        this.standbyWakePromise = null;
      }
    })();
    this.standbyWakePromise = p;
    return p;
  }

  async wakeFromLocalStandby(reason = 'manual_or_briefing'): Promise<boolean> {
    if (!this.active) return false;
    if (this.isReady()) return true;
    if (this.localStandby) {
      return this._reconnectFromLocalStandby(reason);
    }
    return false;
  }

  async start(opts: WalkStreamStartOptions): Promise<void> {
    this.stop();
    const startT0 = Date.now();
    this.active = true;
    this.ready = false;
    this.localStandby = false;
    this.reconnectingFromStandby = false;
    this.postWakeFirstFinalPending = false;
    this.localVoiceWake = Boolean(opts.localVoiceWake);
    this.lastStartOpts = opts;
    this.capturedPcmFrames = 0;
    this.deadMicRecoveryAttempts = 0;
    this._clearDeadMicWatchdog();
    this._clearWsStallRetryTimer();
    this.preReadyPcmQueue = [];
    this.standbyPreRollQueue = [];
    this.wakeDetector.reset(0);
    this.activeReplyText = '';
    this.hasPendingApproval = Boolean(opts.focusedApproval);
    this.lastReportedSpeaking = false;
    this.userSpeaking = false;
    this.thinking = false;
    this.idleStandbyMs = Math.max(0, Number(opts.idleStandbyMs) || 0);
    this._clearIdleTimer();
    this.cb = opts.callbacks || {};
    this.speechPlayer = opts.speechPlayer || null;
    this.speechRate = Math.max(0.75, Math.min(2.0, Number(opts.speechRate) || 1.0));

    if (!navigator?.mediaDevices?.getUserMedia) {
      this.active = false;
      throw new Error('当前浏览器不支持麦克风流式采集（需要 HTTPS）');
    }

    // Release any warm dictation mic (non-AEC) before acquiring Walk Mode's full-duplex AEC mic
    releaseWarmDictationMic();
    // Protect WebKit getUserMedia from Swift AVAudioSession .playback hijacks while streaming
    setWalkStreamAudioActive(true);

    const nativeIos = isNativeIosShell();
    // Synchronously unlock Web Audio output inside the user tap gesture on regular web browsers.
    // On native iOS WKWebView (mediaTypesRequiringUserActionForPlayback = []), DEFER unlock()
    // until AFTER `beforeMicStart()` releases Swift's AVAudioSession + `getUserMedia()` binds
    // `.playAndRecord`, so Web Audio never collides with Swift's `setActive(false)` teardown!
    this.outputPlayer = new StreamAudioOutputPlayer(speaking => {
      this._syncSpeakingState(speaking);
    });
    this.outputPlayer.setPlaybackRate(this.speechRate);
    if (!nativeIos) {
      this.outputPlayer.unlock();
    }

    // On iOS WKWebView (`isNativeIosShell()`), ALWAYS allocate a dedicated AudioContext per Walk session
    // instead of reusing `sharedDictationCtx`, because Swift AVAudioPlayer / AVAudioSession category switches
    // can silently stall a reused AudioContext render graph (`buf=0` frames -> Volcengine packet timeout!).
    const warmCtx = nativeIos ? null : acquireWarmDictationContext();
    const resumeWarmP = warmCtx
      ? (warmCtx.state === 'suspended' ? warmCtx.resume().catch(() => {}) : Promise.resolve())
      : Promise.resolve();
    const workletReadyP = warmCtx ? ensureDictationWorkletLoaded(warmCtx) : Promise.resolve(false);

    let readyInfo: WalkStreamReadyInfo | null = null;
    let wsMs = 0;
    let micMs = 0;
    let flushedEarlyFrames = 0;

    // Branch A: Open (or reuse pre-warmed) `/api/voice/stream` WebSocket & upstream handshake in parallel with mic!
    const wsUrl = buildVoiceStreamWsUrl(opts.authToken);
    const startPayload = this._buildStartPayload(opts);
    const wsReadyPromise = this._connectStreamSocket(wsUrl, startPayload, startT0).then(res => {
      readyInfo = res.readyInfo;
      wsMs = res.wsMs;
      flushedEarlyFrames += res.flushedEarlyFrames;
    });

    // Branch B: Release competing native iOS AVAudioEngine -> settle CoreAudio -> open mic -> start capture!
    const micReadyPromise = (async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.active = false;
        return;
      }
      if (opts.beforeMicStart) {
        try {
          await opts.beforeMicStart();
        } catch {}
        if (nativeIos && this.active) {
          // Give CoreAudio 140ms to finish Swift AVAudioSession deactivation before WebKit opens VPIO
          // (runs completely in parallel with ~1-3s WebSocket handshake -> 0ms perceived startup penalty!).
          await new Promise(resolve => setTimeout(resolve, 140));
        }
      }
      if (!this.active || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        this.active = false;
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.active || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
        this.active = false;
        return;
      }
      this.micStream = stream;
      this._attachMicTrackListeners(stream);

      await this._startPcmCapture(warmCtx, resumeWarmP, workletReadyP);
      if (nativeIos && this.active) {
        this.outputPlayer?.unlock();
      }
      micMs = Math.max(0, Date.now() - startT0);
      if (this.ready) {
        flushedEarlyFrames += this._flushPreReadyQueue();
      }
    })();

    try {
      await Promise.all([wsReadyPromise, micReadyPromise]);
    } catch (err) {
      this.stop();
      throw err;
    }

    if (!this.active) {
      this.stop();
      return;
    }

    flushedEarlyFrames += this._flushPreReadyQueue();
    this._armIdleTimer();
    if (readyInfo) {
      this.cb.onReady?.({
        ...(readyInfo as WalkStreamReadyInfo),
        micMs,
        wsMs,
        totalMs: Math.max(0, Date.now() - startT0),
        bufferedFrames: flushedEarlyFrames,
      });
    }
  }

  private _teardownCaptureNodesOnly(): void {
    this._clearDeadMicWatchdog();
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch {}
      this.sourceNode = null;
    }
    if (this.workletNode) {
      try { this.workletNode.port.onmessage = null; this.workletNode.disconnect(); } catch {}
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try { this.scriptNode.onaudioprocess = null; this.scriptNode.disconnect(); } catch {}
      this.scriptNode = null;
    }
    if (this.muteGain) {
      try { this.muteGain.disconnect(); } catch {}
      this.muteGain = null;
    }
    if (this.inputCtx) {
      const ctx = this.inputCtx;
      const isShared = this.usingSharedCtx;
      this.inputCtx = null;
      this.usingSharedCtx = false;
      try {
        ctx.onstatechange = null;
        if (isShared && ctx.state !== 'closed') {
          void ctx.suspend().catch(() => {});
        } else if (ctx.state !== 'closed') {
          void ctx.close().catch(() => {});
        }
      } catch {}
    }
  }

  private async _recoverStalledMicCapture(attempt: number): Promise<void> {
    if (!this.active || this.capturedPcmFrames > 0) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const nativeIos = isNativeIosShell();
    // On iOS WKWebView, a CoreAudio-wedged MediaStream STILL reports `track.readyState === 'live'`
    // and `muted === false` while delivering 0 samples forever! ALWAYS stop & re-acquire a brand-new
    // `getUserMedia` stream after ensuring Swift has released `AVAudioSession`.
    this._teardownCaptureNodesOnly();
    this._stopMicStreamOnly();
    if (this.lastStartOpts?.beforeMicStart) {
      try {
        await this.lastStartOpts.beforeMicStart();
      } catch {}
    }
    const settleMs = nativeIos ? (attempt <= 1 ? 180 : 240) : 60;
    await new Promise(resolve => setTimeout(resolve, settleMs));
    if (!this.active || this.capturedPcmFrames > 0) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    // Attempt 1 keeps full-duplex AEC (`echoCancellation: true`); if iOS VPIO is still wedged
    // right after an APNs background briefing handoff, Attempt 2 falls back to RemoteIO (`echoCancellation: false`).
    const useAec = attempt <= 1;
    try {
      const freshStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: useAec,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.active || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        freshStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
        return;
      }
      this.micStream = freshStream;
      this._attachMicTrackListeners(freshStream);
    } catch (err: any) {
      this.cb.onDiag?.(
        'stream_mic_recover_failed',
        `attempt=${attempt} aec=${useAec ? 1 : 0} err=${String(err?.message || 'unknown').slice(0, 100)}`,
      );
      return;
    }
    try {
      await this._startPcmCapture(null, Promise.resolve(), Promise.resolve(false), true);
      if (nativeIos && this.active) {
        this.outputPlayer?.unlock();
      }
      this.cb.onDiag?.(
        'stream_mic_recovered',
        `attempt=${attempt} freshMic=1 aec=${useAec ? 1 : 0} ctxState=${this.inputCtx?.state || 'none'}`,
      );
    } catch (err: any) {
      this.cb.onDiag?.(
        'stream_mic_recover_failed',
        `attempt=${attempt} aec=${useAec ? 1 : 0} err=${String(err?.message || 'unknown').slice(0, 100)}`,
      );
    }
  }

  private async _startPcmCapture(
    warmCtx: AudioContext | null,
    resumeWarmP: Promise<void>,
    workletReadyP: Promise<boolean>,
    preferScriptProcessor = false,
  ): Promise<void> {
    if (!this.micStream || !this.active) return;
    await resumeWarmP;
    let workletLoaded = preferScriptProcessor ? false : await workletReadyP;
    if (!this.micStream || !this.active) return;

    const dedicatedOnIos = isNativeIosShell() || preferScriptProcessor;
    let ctx = dedicatedOnIos ? null : warmCtx;
    let isShared = Boolean(ctx);
    const st = ctx ? String(ctx.state || '') : '';
    if (!ctx || st === 'closed' || st === 'interrupted') {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) throw new Error('浏览器不支持 Web Audio');
      ctx = new Ctor();
      if (!dedicatedOnIos) {
        sharedDictationCtx = ctx;
        isShared = true;
      } else {
        isShared = false;
      }
      workletLoaded = preferScriptProcessor ? false : await ensureDictationWorkletLoaded(ctx);
    }
    if (!this.micStream || !this.active) return;
    this.inputCtx = ctx;
    this.usingSharedCtx = isShared;
    ctx.onstatechange = () => {
      if (this.active && this.inputCtx === ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    };
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (!this.micStream || !this.active) return;
    const source = ctx.createMediaStreamSource(this.micStream);
    // Route through a zero-gain node so Safari/WKWebView keeps pulling audio frames without speaker feedback!
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    this.sourceNode = source;
    this.muteGain = muteGain;

    const sendPcmBuffer = (buf: ArrayBuffer, level: number) => {
      if (!this.active) return;
      this.capturedPcmFrames += 1;
      if (this.deadMicWatchdogTimer) {
        this._clearDeadMicWatchdog();
      }
      if (this.localStandby && !this.reconnectingFromStandby) {
        // Zero-traffic on-device voice-wake standby: 0 bytes sent to cloud, retain 1.6s pre-roll ring!
        this.cb.onLevel?.(Math.min(0.45, Math.max(0, level * 1.1)));
        this.standbyPreRollQueue.push(buf);
        if (this.standbyPreRollQueue.length > LOCAL_STANDBY_PREROLL_FRAMES) {
          this.standbyPreRollQueue.shift();
        }
        const evalRes = this.wakeDetector.pushPcm16(buf);
        if (evalRes.shouldWake) {
          void this._reconnectFromLocalStandby('local_vad_speech');
        }
        return;
      }
      this.cb.onLevel?.(Math.min(1, Math.max(0, level * 2.2)));
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready) {
        if (this.preReadyPcmQueue.length > 0) {
          this._flushPreReadyQueue();
        }
        this.ws.send(buf);
      } else {
        // Buffer early speech while upstream WS handshake completes so first words are never dropped!
        this.preReadyPcmQueue.push(buf);
        if (this.preReadyPcmQueue.length > MAX_PRE_READY_PCM_FRAMES) {
          this.preReadyPcmQueue.shift();
        }
      }
    };

    const MAX_DEAD_MIC_RECOVERIES = 2;
    const armDeadMicWatchdog = () => {
      this._clearDeadMicWatchdog();
      if (this.deadMicRecoveryAttempts >= MAX_DEAD_MIC_RECOVERIES) return;
      const delayMs = this.deadMicRecoveryAttempts === 0 ? 1100 : 1500;
      this.deadMicWatchdogTimer = setTimeout(() => {
        this.deadMicWatchdogTimer = null;
        if (!this.active || this.capturedPcmFrames > 0 || this.deadMicRecoveryAttempts >= MAX_DEAD_MIC_RECOVERIES) return;
        this.deadMicRecoveryAttempts += 1;
        const attempt = this.deadMicRecoveryAttempts;
        const tr = this.micStream?.getAudioTracks?.()[0];
        this.cb.onDiag?.(
          'stream_mic_stalled',
          `attempt=${attempt} ctxState=${this.inputCtx?.state || 'none'} worklet=${this.workletNode ? 1 : 0} track=${tr?.readyState || 'none'} muted=${tr?.muted ? 1 : 0}`,
        );
        void this._recoverStalledMicCapture(attempt);
      }, delayMs);
    };

    if (!preferScriptProcessor && workletLoaded && ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const node = new AudioWorkletNode(ctx, 'pocketagents-pcm16-input');
        this.workletNode = node;
        node.port.onmessage = ev => {
          const payload = ev.data;
          if (payload?.pcm16 instanceof ArrayBuffer) {
            sendPcmBuffer(payload.pcm16, Number(payload.level) || 0);
          }
        };
        source.connect(node);
        node.connect(muteGain);
        muteGain.connect(ctx.destination);
        armDeadMicWatchdog();
        return;
      } catch {
        // Fall through cleanly to ScriptProcessorNode on restricted WebViews
      }
    }

    const scriptNode = ctx.createScriptProcessor(4096, 1, 1);
    this.scriptNode = scriptNode;
    scriptNode.onaudioprocess = ev => {
      if (!this.active) return;
      const input = ev.inputBuffer.getChannelData(0);
      const { pcm, level } = downsampleFloat32ToPcm16(input, ctx.sampleRate, 16000);
      if (pcm.byteLength > 0) {
        sendPcmBuffer(pcm.buffer, level);
      }
    };
    source.connect(scriptNode);
    scriptNode.connect(muteGain);
    muteGain.connect(ctx.destination);
    armDeadMicWatchdog();
  }

  private _clearAudioOutput(): void {
    this.outputPlayer?.clear();
    this.speechPlayer?.stop();
    this._syncSpeakingState(false);
  }

  private _handleServerEvent(msg: any): void {
    const evEpoch = typeof msg.epoch === 'number' ? msg.epoch : this.currentEpoch;

    switch (msg.type) {
      case 'clear_output':
        if (typeof msg.epoch === 'number') {
          if (msg.reason === 'new_turn' || msg.epoch >= this.currentEpoch) {
            this.currentEpoch = msg.epoch;
          }
        }
        this._clearAudioOutput();
        if (msg.reason === 'speech_barge_in' || msg.reason === 'vad_speech_started') {
          this.cb.onBargeIn?.(String(msg.reason || 'server_barge_in'), '');
        }
        break;
      case 'speech_started':
        this.userSpeaking = true;
        this._armIdleTimer();
        this.cb.onSpeechStarted?.();
        break;
      case 'speech_stopped':
        this.userSpeaking = false;
        this._armIdleTimer();
        this.cb.onSpeechStopped?.();
        break;
      case 'transcript_partial': {
        const text = String(msg.text || '');
        if (this.isSpeaking() && text.trim()) {
          const verdict = evaluateStreamingBargeIn(text, this.activeReplyText, {
            isFinal: false,
            hasPendingApproval: this.hasPendingApproval,
          });
          if (verdict.isEcho) {
            return;
          }
          if (verdict.interrupt) {
            this.bargeIn({ auto: true, reason: verdict.reason, text: verdict.cleaned });
          }
        }
        if (text.trim()) {
          this.userSpeaking = true;
          this._armIdleTimer();
        }
        this.cb.onPartial?.(text);
        break;
      }
      case 'transcript_final':
        this.userSpeaking = false;
        this.postWakeFirstFinalPending = false;
        this._armIdleTimer();
        this.cb.onFinal?.(String(msg.text || ''), Number(msg.sttMs) || 0);
        break;
      case 'turn_thinking':
        this.thinking = true;
        this.postWakeFirstFinalPending = false;
        this._clearIdleTimer();
        this.cb.onThinking?.(String(msg.text || ''));
        break;
      case 'turn_result': {
        this.thinking = false;
        this.postWakeFirstFinalPending = false;
        const turn = msg.turn;
        const chunkList = Array.isArray(turn?.spokenChunks)
          ? turn.spokenChunks.map((c: any) => String(c || '').trim()).filter(Boolean)
          : [];
        const spoken = String(chunkList.join(' ') || turn?.spokenReply || '').trim();
        if (spoken) {
          this.activeReplyText = spoken;
          this.activeReplyChunks = chunkList.length > 0 ? chunkList : [spoken];
        } else {
          this.activeReplyChunks = [];
        }
        if (turn?.nextFocusedApproval !== undefined) {
          this.hasPendingApproval = Boolean(turn.nextFocusedApproval);
        }
        this.cb.onTurnResult?.(turn, Boolean(msg.fromRealtimeTool));
        if (!this.isSpeaking()) this._armIdleTimer();
        break;
      }
      case 'assistant_delta': {
        const delta = String(msg.delta || '');
        if (delta) this.activeReplyText += delta;
        this.cb.onAssistantDelta?.(delta);
        break;
      }
      case 'assistant_done': {
        const full = String(msg.text || '');
        if (full) {
          this.activeReplyText = full;
          if (!this.activeReplyChunks.length) this.activeReplyChunks = [full];
        }
        this.cb.onAssistantDone?.(full);
        break;
      }
      case 'audio_chunk': {
        if (evEpoch < this.currentEpoch) return;
        this.thinking = false;
        this._clearIdleTimer();
        if (msg.format === 'pcm16') {
          this.outputPlayer?.enqueuePcm16Base64(String(msg.audioBase64 || ''), Number(msg.sampleRate) || 24000);
        } else if (msg.audioBase64) {
          this.outputPlayer?.enqueueEncodedBase64(
            String(msg.audioBase64),
            String(msg.mimeType || 'audio/mpeg'),
          );
        }
        break;
      }
      case 'audio_done':
        this.thinking = false;
        if (msg.useNativeTts && evEpoch >= this.currentEpoch && this.activeReplyText && this.cb.onNativeTtsNeeded) {
          const replyText = this.activeReplyText;
          const chunks = this.activeReplyChunks.length > 0 ? [...this.activeReplyChunks] : [replyText];
          this.activeReplyChunks = [];
          this.cb.onNativeTtsNeeded(replyText, chunks);
          break;
        }
        if (msg.useNativeTts || !this.isSpeaking()) {
          this._syncSpeakingState(false);
          this._armIdleTimer();
        }
        break;
      default:
        break;
    }
  }

  bargeIn(opts?: { auto?: boolean; reason?: string; text?: string }): void {
    const prevEpoch = this.currentEpoch;
    this.currentEpoch += 1;
    this.thinking = false;
    this.activeReplyChunks = [];
    this._clearAudioOutput();
    this.speechPlayer?.stop();
    this._armIdleTimer();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        type: 'barge_in',
        epoch: prevEpoch,
        auto: Boolean(opts?.auto),
      }));
    }
    this.cb.onBargeIn?.(opts?.reason || 'manual', opts?.text || '');
  }

  sendContext(ctx: { activeHostId?: string; activeSessionId?: string; focusedApproval?: any; lang?: 'zh' | 'en'; triagePending?: boolean }): void {
    if (ctx.focusedApproval !== undefined) {
      this.hasPendingApproval = Boolean(ctx.focusedApproval);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready) {
      this.ws.send(JSON.stringify({ type: 'context', ...ctx }));
    }
  }

  speakChunks(chunks: string[], spokenReply = ''): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready) return false;
    const list = (Array.isArray(chunks) ? chunks : []).map(c => String(c || '').trim()).filter(Boolean);
    const full = String(spokenReply || list.join(' ')).trim();
    if (list.length === 0 && !full) return false;
    this.activeReplyText = full;
    this._clearIdleTimer();
    this.ws.send(JSON.stringify({
      type: 'speak_chunks',
      chunks: list.length > 0 ? list : [full],
      spokenReply: full,
    }));
    return true;
  }

  sendTextTurn(text: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready) return false;
    this.ws.send(JSON.stringify({ type: 'text_turn', text }));
    return true;
  }

  private _cleanupMediaAndSocket(): void {
    this._clearIdleTimer();
    this._clearDeadMicWatchdog();
    this._clearWsStallRetryTimer();
    this.wsConnectSeq += 1;
    this.active = false;
    this.ready = false;
    this.localStandby = false;
    this.reconnectingFromStandby = false;
    this.postWakeFirstFinalPending = false;
    this.standbyWakePromise = null;
    this.lastStartOpts = null;
    this.capturedPcmFrames = 0;
    this.deadMicRecoveryAttempts = 0;
    this.userSpeaking = false;
    this.thinking = false;
    this.preReadyPcmQueue = [];
    this.standbyPreRollQueue = [];
    this.wakeDetector.reset(0);
    this.activeReplyText = '';
    this.lastReportedSpeaking = false;
    setWalkStreamAudioActive(false);
    this.outputPlayer?.dispose();
    this.outputPlayer = null;
    this._teardownCaptureNodesOnly();
    this._stopMicStreamOnly();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  stop(): void {
    this._cleanupMediaAndSocket();
    this.cb.onLevel?.(0);
    this.cb.onSpeakingChange?.(false);
  }
}

export interface StreamDictationOptions {
  authToken: string;
  profileId?: string;
  lang?: 'zh' | 'en';
  sttOverride?: { provider: string; credId?: string; model?: string; resourceId?: string; language?: string } | null;
  keepWarmMic?: boolean;
  onWarmMicReleased?: () => void;
  beforeMicStart?: () => Promise<boolean | void>;
  onStallResetNativeSession?: () => Promise<boolean | void>;
  onMicCaptureUnavailable?: (reason: string) => void;
  onLevel?: (level: number) => void;
  onMicReady?: (info: { micMs: number }) => void;
  onPartial?: (fullText: string) => void;
  onError?: (err: string) => void;
  onDiag?: (event: string, detail: string) => void;
}

/**
 * Lightweight ASR-only streaming dictation session for Chat Hold-to-Talk & Triage voice input.
 * Reuses a pre-warmed standby `/api/voice/stream` WebSocket and a 15-second warm microphone
 * between consecutive turns (with zero earcon/chime), buffers early PCM frames while connecting
 * (up to 8s), streams live cumulative words into `onPartial`, and releases the mic immediately
 * on chat close, app background, Walk Mode, or 15s idle to preserve Hi-Fi music playback.
 */
export class WalkStreamDictationSession {
  private opts: StreamDictationOptions;
  private ws: WebSocket | null = null;
  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private usingSharedCtx = false;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private muteGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private active = false;
  private cancelled = false;
  private stopped = false;
  private ready = false;
  private cumulativeMode = false;
  private micReadyFired = false;
  private usedWarmMic = false;
  private usedWarmWs = false;
  private readyPromise: Promise<void> | null = null;
  private preReadyQueue: ArrayBuffer[] = [];
  private preBufferedPeak = 0;
  private sentAudioFrames = 0;
  private committedParts: string[] = [];
  private livePartial = '';
  private sttDoneFullText = '';
  private lastError = '';
  private finishResolver: (() => void) | null = null;
  private finishSettleTimer: any = null;
  private capturedPcmFrames = 0;
  private nonZeroPcmFrames = 0;
  private deadMicWatchdogTimer: any = null;
  private deadMicRecovered = false;
  private warmWsFallbackTimer: any = null;
  private startedAt = 0;
  private micOpenedAt = 0;
  private firstFrameAt = 0;
  private wsReadyAt = 0;
  private firstPartialAt = 0;

  constructor(opts: StreamDictationOptions) {
    this.opts = opts;
  }

  private _clearDeadMicWatchdog(): void {
    if (this.deadMicWatchdogTimer) {
      clearTimeout(this.deadMicWatchdogTimer);
      this.deadMicWatchdogTimer = null;
    }
  }

  private _clearWarmWsFallbackTimer(): void {
    if (this.warmWsFallbackTimer) {
      clearTimeout(this.warmWsFallbackTimer);
      this.warmWsFallbackTimer = null;
    }
  }

  private _markMicReady(): void {
    if (this.micReadyFired || this.cancelled || !this.active) return;
    this.micReadyFired = true;
    const now = Date.now();
    if (!this.firstFrameAt) this.firstFrameAt = now;
    const micMs = Math.max(0, now - this.startedAt);
    try {
      this.opts.onMicReady?.({ micMs });
    } catch {}
  }

  private _composeText(): string {
    if (this.cumulativeMode) {
      return (this.livePartial || this.committedParts.join('')).trim();
    }
    const joined = this.committedParts.join('').trim();
    const tail = this.livePartial.trim();
    if (!joined) return tail;
    if (!tail) return joined;
    if (joined.endsWith(tail)) return joined;
    const needSpace = /[a-zA-Z0-9]$/.test(joined) && /^[a-zA-Z0-9]/.test(tail);
    return `${joined}${needSpace ? ' ' : ''}${tail}`;
  }

  private _emitLive(): void {
    if (this.cancelled) return;
    const text = this._composeText();
    if (text) {
      if (!this.firstPartialAt) this.firstPartialAt = Date.now();
      this.opts.onPartial?.(text);
    }
  }

  private _flushPreReady(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready || this.preReadyQueue.length === 0) return;
    const list = this.preReadyQueue;
    this.preReadyQueue = [];
    for (const buf of list) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(buf);
        this.sentAudioFrames += 1;
      }
    }
  }

  private _teardownCaptureNodesOnly({ forceCloseCtx = false }: { forceCloseCtx?: boolean } = {}): void {
    this._clearDeadMicWatchdog();
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch {}
      this.sourceNode = null;
    }
    if (this.workletNode) {
      try { this.workletNode.port.onmessage = null; this.workletNode.disconnect(); } catch {}
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try { this.scriptNode.onaudioprocess = null; this.scriptNode.disconnect(); } catch {}
      this.scriptNode = null;
    }
    if (this.muteGain) {
      try { this.muteGain.disconnect(); } catch {}
      this.muteGain = null;
    }
    if (this.inputCtx) {
      const ctx = this.inputCtx;
      const isShared = this.usingSharedCtx;
      this.inputCtx = null;
      this.usingSharedCtx = false;
      try {
        ctx.onstatechange = null;
        if (isShared && !forceCloseCtx && ctx.state !== 'closed') {
          void ctx.suspend().catch(() => {});
        } else if (ctx.state !== 'closed') {
          if (sharedDictationCtx === ctx) {
            sharedDictationCtx = null;
            sharedDictationWorkletMap.delete(ctx);
          }
          void ctx.close().catch(() => {});
        }
      } catch {}
    }
  }

  private _stopMicOnly({ keepWarm = false }: { keepWarm?: boolean } = {}): void {
    const capturedAnyAudio = this.capturedPcmFrames > 0;
    this._teardownCaptureNodesOnly({ forceCloseCtx: !capturedAnyAudio });
    if (!capturedAnyAudio) {
      disposeSharedDictationContext();
    }
    if (this.micStream) {
      const stream = this.micStream;
      this.micStream = null;
      if (keepWarm && capturedAnyAudio && this.opts.keepWarmMic !== false && !this.cancelled) {
        stashWarmDictationMic(stream, this.opts.onWarmMicReleased || null);
      } else {
        for (const t of stream.getTracks()) {
          try { t.onended = null; t.stop(); } catch {}
        }
        try { this.opts.onWarmMicReleased?.(); } catch {}
      }
    }
  }

  private _teardownAll({ keepWarm = false }: { keepWarm?: boolean } = {}): void {
    this.active = false;
    this.ready = false;
    this._clearWarmWsFallbackTimer();
    this._clearDeadMicWatchdog();
    if (this.finishSettleTimer) {
      clearTimeout(this.finishSettleTimer);
      this.finishSettleTimer = null;
    }
    this._stopMicOnly({ keepWarm });
    this.preReadyQueue = [];
    setWalkStreamAudioActive(false);
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  private async _attachCaptureGraph(
    stream: MediaStream,
    warmCtx: AudioContext | null,
    workletAlreadyLoaded: boolean,
    preferScriptProcessor = false,
  ): Promise<void> {
    const dedicatedOnIos = isNativeIosShell();
    // On iOS WKWebView (`isNativeIosShell()`), attach `ScriptProcessorNode(2048)` directly instead of
    // awaiting `audioWorklet.addModule(blobUrl)` (which added +50~585ms after `getUserMedia()` in live logs!).
    const useDirectScriptProcessor = dedicatedOnIos || preferScriptProcessor;
    let ctx = useDirectScriptProcessor ? null : warmCtx;
    let isShared = Boolean(ctx);
    let workletLoaded = useDirectScriptProcessor ? false : workletAlreadyLoaded;
    const ctxState = ctx ? String(ctx.state || '') : '';
    if (!ctx || ctxState === 'closed' || ctxState === 'interrupted') {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) {
        this._teardownAll({ keepWarm: false });
        throw new Error('浏览器不支持 Web Audio');
      }
      ctx = new Ctor();
      if (!useDirectScriptProcessor) {
        sharedDictationCtx = ctx;
        isShared = true;
      } else {
        isShared = false;
      }
      workletLoaded = useDirectScriptProcessor ? false : await ensureDictationWorkletLoaded(ctx);
    }
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (this.cancelled || this.stopped || !this.active) {
      if (!isShared && ctx.state !== 'closed') {
        try { void ctx.close().catch(() => {}); } catch {}
      }
      return;
    }

    this.inputCtx = ctx;
    this.usingSharedCtx = isShared;
    const source = ctx.createMediaStreamSource(stream);
    const muteGain = ctx.createGain();
    muteGain.gain.value = 0;
    this.sourceNode = source;
    this.muteGain = muteGain;

    const pushFrame = (buf: ArrayBuffer, level: number) => {
      if (!this.active || this.cancelled) return;
      this.capturedPcmFrames += 1;
      if (level > 0.0002) this.nonZeroPcmFrames += 1;
      if (!this.firstFrameAt) this.firstFrameAt = Date.now();
      this._clearDeadMicWatchdog();
      this._markMicReady();
      this.opts.onLevel?.(Math.min(1, Math.max(0, level * 2.4)));
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready) {
        if (this.preReadyQueue.length > 0) this._flushPreReady();
        this.ws.send(buf);
        this.sentAudioFrames += 1;
      } else {
        this.preReadyQueue.push(buf);
        if (this.preReadyQueue.length > this.preBufferedPeak) {
          this.preBufferedPeak = this.preReadyQueue.length;
        }
        if (this.preReadyQueue.length > MAX_DICTATION_PRE_READY_FRAMES) {
          this.preReadyQueue.shift();
        }
      }
    };

    const armDeadMicWatchdog = () => {
      this._clearDeadMicWatchdog();
      if (this.deadMicRecovered) return;
      const stallMs = this.usedWarmMic ? 350 : 900;
      this.deadMicWatchdogTimer = setTimeout(() => {
        this.deadMicWatchdogTimer = null;
        if (!this.active || this.cancelled || this.stopped || this.capturedPcmFrames > 0 || this.deadMicRecovered) return;
        this.deadMicRecovered = true;
        const tr = this.micStream?.getAudioTracks?.()[0];
        this.opts.onDiag?.(
          'dictation_mic_stalled',
          `ctxState=${this.inputCtx?.state || 'none'} worklet=${this.workletNode ? 1 : 0} warm=${this.usedWarmMic ? 1 : 0} track=${tr?.readyState || 'none'} muted=${tr?.muted ? 1 : 0}`,
        );
        void this._recoverStalledDictationCapture();
      }, stallMs);
    };

    if (!useDirectScriptProcessor && workletLoaded && ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const node = new AudioWorkletNode(ctx, 'pocketagents-pcm16-input');
        this.workletNode = node;
        node.port.onmessage = ev => {
          const payload = ev.data;
          if (payload?.pcm16 instanceof ArrayBuffer) {
            pushFrame(payload.pcm16, Number(payload.level) || 0);
          }
        };
        source.connect(node);
        node.connect(muteGain);
        muteGain.connect(ctx.destination);
        armDeadMicWatchdog();
        return;
      } catch {
        // fallback cleanly to ScriptProcessorNode
      }
    }

    const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
    this.scriptNode = scriptNode;
    scriptNode.onaudioprocess = ev => {
      if (!this.active || this.cancelled) return;
      const input = ev.inputBuffer.getChannelData(0);
      const { pcm, level } = downsampleFloat32ToPcm16(input, ctx.sampleRate, 16000);
      if (pcm.byteLength > 0) pushFrame(pcm.buffer, level);
    };
    source.connect(scriptNode);
    scriptNode.connect(muteGain);
    muteGain.connect(ctx.destination);
    armDeadMicWatchdog();
  }

  private async _recoverStalledDictationCapture(): Promise<void> {
    if (!this.active || this.cancelled || this.stopped || this.capturedPcmFrames > 0) return;
    const nativeIos = isNativeIosShell();
    this._teardownCaptureNodesOnly({ forceCloseCtx: true });
    disposeSharedDictationContext();
    // ALWAYS stop and re-acquire `getUserMedia()` on dead-mic stall — on iOS WKWebView a wedged
    // audio track still reports `readyState === 'live'` and `muted === false` while sending 0 frames!
    if (this.micStream) {
      for (const t of this.micStream.getTracks()) {
        try { t.onended = null; t.stop(); } catch {}
      }
      this.micStream = null;
    }
    if (this.opts.onStallResetNativeSession) {
      try { await this.opts.onStallResetNativeSession(); } catch {}
    } else if (this.opts.beforeMicStart) {
      try { await this.opts.beforeMicStart(); } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, nativeIos ? 120 : 40));
    if (!this.active || this.cancelled || this.stopped || this.capturedPcmFrames > 0) return;
    const notifyUnavailable = (reason: string) => {
      if (!this.active || this.cancelled || this.stopped || this.capturedPcmFrames > 0) return;
      this.opts.onDiag?.('dictation_mic_still_dead', `reason=${reason} ctxState=${this.inputCtx?.state || 'none'}`);
      this._teardownAll({ keepWarm: false });
      try { this.opts.onMicCaptureUnavailable?.(reason); } catch {}
    };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      if (!this.active || this.cancelled || this.stopped) {
        stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
        return;
      }
      this.micStream = stream;
    } catch (err: any) {
      this.opts.onDiag?.('dictation_mic_recover_fail', String(err?.message || err || 'getUserMedia_failed'));
      notifyUnavailable('getUserMedia_failed');
      return;
    }
    try {
      await this._attachCaptureGraph(stream, null, false, true);
      this.opts.onDiag?.('dictation_mic_recovered', `freshMic=1 ctxState=${this.inputCtx?.state || 'none'} mode=scriptProcessor`);
      // Stage-2 final watchdog: if WKWebView WebAudio GPUProcess is truly wedged and STILL delivers
      // 0 PCM frames after fresh getUserMedia + AudioContext, hand off cleanly to native Swift AVAudioEngine
      // (or surface an actionable error) instead of freezing forever on "正在打开麦克风".
      this._clearDeadMicWatchdog();
      this.deadMicWatchdogTimer = setTimeout(() => {
        this.deadMicWatchdogTimer = null;
        if (!this.active || this.cancelled || this.stopped || this.capturedPcmFrames > 0) return;
        notifyUnavailable('webaudio_wedged');
      }, nativeIos ? 1000 : 1200);
    } catch (err: any) {
      this.opts.onDiag?.('dictation_mic_recover_fail', String(err?.message || err || 'attach_failed'));
      notifyUnavailable('attach_failed');
    }
  }

  async start(): Promise<void> {
    if (this.cancelled || this.stopped || this.active) return;
    if (!navigator?.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风流式采集（需要 HTTPS）');
    }
    this.active = true;
    this.startedAt = Date.now();
    this.micOpenedAt = 0;
    this.firstFrameAt = 0;
    this.wsReadyAt = 0;
    this.firstPartialAt = 0;
    this.micReadyFired = false;
    this.capturedPcmFrames = 0;
    this.nonZeroPcmFrames = 0;
    this.deadMicRecovered = false;
    this._clearDeadMicWatchdog();
    this._clearWarmWsFallbackTimer();
    this.usedWarmMic = false;
    this.usedWarmWs = false;
    this.cumulativeMode = false;
    this.committedParts = [];
    this.livePartial = '';
    this.sttDoneFullText = '';
    this.lastError = '';
    this.preReadyQueue = [];
    this.preBufferedPeak = 0;
    this.sentAudioFrames = 0;

    setWalkStreamAudioActive(true);

    // Branch 0: on non-iOS browsers reuse shared warm AudioContext + compiled AudioWorklet in parallel.
    // On iOS WKWebView (`isNativeIosShell()`), ALWAYS allocate a dedicated fresh AudioContext AFTER
    // `getUserMedia()` binds `.playAndRecord` so AVAudioSession switches never leave a zombie render graph!
    const warmCtx = isNativeIosShell() ? null : acquireWarmDictationContext();
    const resumeWarmP = warmCtx
      ? (warmCtx.state === 'suspended' ? warmCtx.resume().catch(() => {}) : Promise.resolve())
      : Promise.resolve();
    const workletReadyP = warmCtx ? ensureDictationWorkletLoaded(warmCtx) : Promise.resolve(false);

    const wsUrl = buildVoiceStreamWsUrl(this.opts.authToken);
    const startPayload = JSON.stringify({
      type: 'start',
      mode: 'stt_only',
      profileId: this.opts.profileId || '',
      lang: this.opts.lang || 'zh',
      sttOverride: this.opts.sttOverride || null,
    });

    // Branch A: reuse pre-warmed standby `/api/voice/stream` WebSocket (or open fresh) with 1-shot fallback
    this.readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.lastError = '连接实时语音听写超时';
          reject(new Error(this.lastError));
        }
      }, 12_000);

      const attachSocket = (ws: WebSocket, allowFreshRetry: boolean) => {
        this.ws = ws;
        ws.onmessage = ev => {
          if (typeof ev.data !== 'string') return;
          let msg: any;
          try { msg = JSON.parse(ev.data); } catch { return }
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'pong') return;

          if (msg.type === 'ready') {
            this._clearWarmWsFallbackTimer();
            this.ready = true;
            this.cumulativeMode = Boolean(msg.cumulative);
            this.wsReadyAt = Date.now();
            this._flushPreReady();
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve();
            }
            return;
          }
          if (msg.type === 'transcript_partial') {
            const t = String(msg.text || '').trim();
            if (t) {
              this.livePartial = t;
              this._emitLive();
            }
            return;
          }
          if (msg.type === 'transcript_final') {
            const t = String(msg.text || '').trim();
            if (t) {
              if (this.cumulativeMode) {
                this.livePartial = t;
              } else {
                const last = this.committedParts[this.committedParts.length - 1] || '';
                if (t !== last) this.committedParts.push(t);
                this.livePartial = '';
              }
              this._emitLive();
            }
            if (this.stopped && this.finishResolver) {
              if (this.finishSettleTimer) clearTimeout(this.finishSettleTimer);
              this.finishSettleTimer = setTimeout(() => {
                this.finishSettleTimer = null;
                const r = this.finishResolver;
                this.finishResolver = null;
                r?.();
              }, 160);
            }
            return;
          }
          if (msg.type === 'stt_done') {
            const full = String(msg.text || '').trim();
            if (full) this.sttDoneFullText = full;
            if (this.finishResolver) {
              if (this.finishSettleTimer) {
                clearTimeout(this.finishSettleTimer);
                this.finishSettleTimer = null;
              }
              const r = this.finishResolver;
              this.finishResolver = null;
              r();
            }
            return;
          }
          if (msg.type === 'error') {
            const errText = String(msg.message || '实时听写连接异常');
            this.lastError = errText;
            this.opts.onError?.(errText);
            if (!settled && msg.fatal) {
              settled = true;
              clearTimeout(timer);
              reject(new Error(errText));
            } else if (msg.fatal && this.finishResolver) {
              const r = this.finishResolver;
              this.finishResolver = null;
              r();
            }
          }
        };

        const retryOrFail = (errMsg: string) => {
          this._clearWarmWsFallbackTimer();
          if (settled) return;
          if (allowFreshRetry && this.active && !this.cancelled) {
            this.usedWarmWs = false;
            try { ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null; ws.close(); } catch {}
            const fresh = new WebSocket(wsUrl);
            fresh.binaryType = 'arraybuffer';
            attachSocket(fresh, false);
            return;
          }
          settled = true;
          clearTimeout(timer);
          this.lastError = this.lastError || errMsg;
          reject(new Error(this.lastError));
        };

        ws.onerror = () => retryOrFail('无法建立实时语音听写连接');
        ws.onclose = () => {
          if (!settled) {
            retryOrFail('实时听写连接已断开');
            return;
          }
          this._clearWarmWsFallbackTimer();
          clearTimeout(timer);
          if (this.finishResolver) {
            const r = this.finishResolver;
            this.finishResolver = null;
            r();
          }
        };

        const sendStart = () => {
          try {
            ws.send(startPayload);
            if (allowFreshRetry && !settled) {
              this._clearWarmWsFallbackTimer();
              this.warmWsFallbackTimer = setTimeout(() => {
                this.warmWsFallbackTimer = null;
                if (!settled && this.ws === ws && this.active && !this.cancelled) {
                  this.opts.onDiag?.('dictation_warm_ws_stale', 'retry_fresh_ws_after_1800ms');
                  retryOrFail('预热连接响应超时，自动重连');
                }
              }, 1800);
            }
          } catch {
            retryOrFail('实时听写连接发送初始化失败');
          }
        };
        if (ws.readyState === WebSocket.OPEN) {
          sendStart();
        } else {
          ws.onopen = sendStart;
        }
      };

      const { ws: initialWs, reused } = takePrewarmedVoiceStreamSocket(wsUrl);
      this.usedWarmWs = reused;
      attachSocket(initialWs, reused);
    });
    // Prevent unhandled rejection if WS fails while user cancels early
    this.readyPromise.catch(() => {});

    // Branch B: reuse 90s warm dictation mic (0ms!) or adopt an in-flight pre-warm promise when Walk
    // keep-alive isn't competing; otherwise yield keep-alive and open lightweight RemoteIO mic.
    let stream: MediaStream | null = null;
    if (this.opts.beforeMicStart) {
      releaseWarmDictationMic();
      let yieldedKeepAlive = false;
      try {
        yieldedKeepAlive = Boolean(await this.opts.beforeMicStart());
      } catch {}
      if (yieldedKeepAlive && isNativeIosShell() && !this.cancelled && !this.stopped) {
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    } else {
      stream = takeWarmDictationMic();
      if (stream) {
        this.usedWarmMic = true;
        this.micOpenedAt = Date.now();
      } else if (warmDictationMicPending) {
        stream = await takePendingPrewarmDictationMic();
        if (stream) {
          this.usedWarmMic = true;
          this.micOpenedAt = Date.now();
        }
      }
    }
    if (this.cancelled || this.stopped) {
      if (stream) {
        if (!this.cancelled && this.opts.keepWarmMic !== false) {
          stashWarmDictationMic(stream, this.opts.onWarmMicReleased || null);
        } else {
          stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
        }
      }
      this._teardownAll({ keepWarm: false });
      return;
    }

    if (!stream) {
      stream = await openFastDictationMicStream();
      this.micOpenedAt = Date.now();
    }
    if (this.cancelled || this.stopped) {
      // If user released right before cold getUserMedia resolved (e.g. AirPods 1s HFP wake),
      // stash the newly warmed stream so their immediate retry starts in 0ms!
      if (!this.cancelled && this.opts.keepWarmMic !== false) {
        stashWarmDictationMic(stream, this.opts.onWarmMicReleased || null);
      } else {
        stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      }
      this._teardownAll({ keepWarm: false });
      return;
    }
    this.micStream = stream;

    await resumeWarmP;
    const workletLoaded = await workletReadyP;
    if (this.cancelled || this.stopped) {
      if (!this.cancelled && this.opts.keepWarmMic !== false) {
        this.micStream = null;
        stashWarmDictationMic(stream, this.opts.onWarmMicReleased || null);
      }
      this._teardownAll({ keepWarm: false });
      return;
    }

    await this._attachCaptureGraph(stream, warmCtx, workletLoaded, false);
  }

  cancel(): void {
    this.cancelled = true;
    this.stopped = true;
    if (this.finishResolver) {
      const r = this.finishResolver;
      this.finishResolver = null;
      r();
    }
    this._teardownAll({ keepWarm: false });
  }

  async stopAndTranscribe({ tailGraceMs = 180 }: { tailGraceMs?: number } = {}): Promise<{
    ok: boolean;
    text?: string;
    silence?: boolean;
    micNeverOpened?: boolean;
    cancelled?: boolean;
    error?: string;
    latencyMs?: number;
    streaming?: boolean;
  }> {
    if (this.cancelled) {
      this._teardownAll({ keepWarm: false });
      return { ok: true, text: '', silence: true, cancelled: true, streaming: true };
    }
    if (this.stopped) {
      return { ok: true, text: this._composeText(), silence: !this._composeText(), streaming: true };
    }
    this.stopped = true;
    const stopT0 = Date.now();

    if (tailGraceMs > 0) {
      await new Promise(resolve => setTimeout(resolve, tailGraceMs));
    }
    if (this.cancelled) {
      this._teardownAll({ keepWarm: false });
      return { ok: true, text: '', silence: true, cancelled: true, streaming: true };
    }

    // Pause & stash mic for 90s warm reuse right after tail grace
    this._stopMicOnly({ keepWarm: true });

    // If user spoke very quickly while WS handshake was still finishing, wait up to 2.5s for ready + flush!
    if (!this.ready && this.readyPromise) {
      await Promise.race([
        this.readyPromise.catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 2500)),
      ]);
    }
    this._flushPreReady();

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready && this.sentAudioFrames > 0) {
      await new Promise<void>(resolve => {
        const hardTimer = setTimeout(() => {
          this.finishResolver = null;
          resolve();
        }, 2400);
        this.finishResolver = () => {
          clearTimeout(hardTimer);
          resolve();
        };
        try {
          this.ws!.send(JSON.stringify({ type: 'finish' }));
        } catch {
          clearTimeout(hardTimer);
          this.finishResolver = null;
          resolve();
        }
      });
    }

    const composed = this._composeText();
    const finalText = (
      this.cumulativeMode
        ? (this.sttDoneFullText || composed)
        : (this.sttDoneFullText.length >= composed.length ? this.sttDoneFullText : composed)
    ).trim();
    const err = this.lastError;
    const micNeverOpened = !this.micReadyFired && this.sentAudioFrames === 0;
    const micMs = this.micOpenedAt > 0 ? Math.max(0, this.micOpenedAt - this.startedAt) : -1;
    const firstFrameMs = this.firstFrameAt > 0 ? Math.max(0, this.firstFrameAt - this.startedAt) : -1;
    const wsMs = this.wsReadyAt > 0 ? Math.max(0, this.wsReadyAt - this.startedAt) : -1;
    const firstPartialMs = this.firstPartialAt > 0 ? Math.max(0, this.firstPartialAt - this.startedAt) : -1;
    try {
      this.opts.onDiag?.(
        'dictation_metrics',
        `micMs=${micMs} firstFrameMs=${firstFrameMs} wsMs=${wsMs} warmMic=${this.usedWarmMic ? 1 : 0} warmWs=${this.usedWarmWs ? 1 : 0} preBuf=${this.preBufferedPeak} sentFrames=${this.sentAudioFrames} nzFrames=${this.nonZeroPcmFrames} firstPartialMs=${firstPartialMs} finalLen=${finalText.length} cum=${this.cumulativeMode ? 1 : 0}`,
      );
    } catch {}
    this._teardownAll({ keepWarm: true });

    // Pre-warm the next standby WebSocket in background so the follow-up message connects with 0ms TCP/TLS wait!
    if (!this.cancelled && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
      prewarmVoiceStreamSocket(this.opts.authToken);
    }

    if (!finalText && err) {
      return { ok: false, error: err, streaming: true };
    }
    return {
      ok: true,
      text: finalText,
      silence: !finalText,
      micNeverOpened,
      latencyMs: Math.max(0, Date.now() - stopT0),
      streaming: true,
    };
  }
}
