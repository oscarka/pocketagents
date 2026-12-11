// Pure-JS cross-browser 16kHz WAV recorder + VAD + WebAudio Earcons + Progressive TTS Queue + Safari AudioSession Ducking + MediaSession + WakeLock

export type EarconKind = 'listen' | 'done' | 'approval' | 'pin_ok' | 'alert';
export type WalkAudioSessionMode = 'ambient' | 'transient' | 'play-and-record' | 'auto';

export interface NativeWalkKeepAliveExtraOpts {
  apiOrigin?: string;
  authToken?: string;
  profileId?: string;
  briefingDetail?: string;
  speechRate?: number;
  autoPlayWalkReplies?: boolean;
}

export interface NativeBackgroundBriefingPayload {
  kind: 'approval' | 'completed';
  hostId: string;
  hostName?: string;
  code?: string;
  agentId?: string;
  title?: string;
  body?: string;
  dedupeKey?: string;
}

export interface NativeAudioBridgeApi {
  platform?: string;
  version?: string;
  setBackgroundKeepAlive?: (
    active: boolean,
    duckMusic?: boolean,
    keepMicWarm?: boolean,
    proactiveBriefing?: string,
    useCloudTts?: boolean,
    extraOpts?: NativeWalkKeepAliveExtraOpts,
  ) => Promise<boolean>;
  claimBriefingKey?: (key: string) => Promise<boolean>;
  speakBackgroundBriefing?: (item: NativeBackgroundBriefingPayload) => Promise<boolean>;
  drainNativeSpokenBriefings?: () => Promise<any[]>;
  postDiagEvent?: (event: string, detail: string, latencyMs?: number) => Promise<boolean>;
  canAutoListenNow?: () => Promise<boolean>;
  claimBackgroundWakeForCloudTts?: () => Promise<boolean>;
  notifyBackgroundWakeDone?: () => Promise<boolean>;
  playBase64Audio?: (
    base64: string,
    mimeType?: string,
    opts?: { duckMusic?: boolean; keepSessionAfter?: boolean; rate?: number },
  ) => Promise<boolean>;
  setPlaybackRate?: (rate: number) => Promise<boolean>;
  speakSystemText?: (
    text: string,
    rate?: number,
    opts?: { duckMusic?: boolean; keepSessionAfter?: boolean },
  ) => Promise<boolean>;
  stopPlayback?: (restoreIdle?: boolean) => Promise<boolean>;
  setPlaybackVolume?: (volume: number) => Promise<boolean>;
  playEarcon?: (kind: EarconKind) => Promise<boolean>;
  startRecording?: (opts?: {
    autoVad?: boolean;
    vadSilenceMs?: number;
    noSpeechTimeoutMs?: number;
    maxDurationMs?: number;
  }) => Promise<boolean>;
  stopRecording?: () => Promise<WavRecordingResult | null>;
  startBargeInMonitor?: (opts?: {
    minSpeechMs?: number;
    vadSilenceMs?: number;
    maxDurationMs?: number;
    rmsThreshold?: number;
  }) => Promise<boolean>;
  stopBargeInMonitor?: () => Promise<boolean>;
  on?: (eventName: 'level' | 'recordingAutoStop' | 'bargeInCandidate', fn: (detail: any) => void) => () => void;
}

export function getNativeAudioBridge(): NativeAudioBridgeApi | null {
  try {
    if (typeof window === 'undefined') return null;
    const api = (window as any).__dshNativeAudio;
    return api && typeof api === 'object' ? (api as NativeAudioBridgeApi) : null;
  } catch {
    return null;
  }
}

export function isNativeIosShell(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return Boolean((window as any).__dshNativeShell?.platform === 'ios-native' || (window as any).__dshNativeAudio?.platform === 'ios-native');
  } catch {
    return false;
  }
}

export async function setWalkBackgroundKeepAlive(
  active: boolean,
  duckMusic = true,
  keepMicWarm = false,
  proactiveBriefing = 'approvals',
  useCloudTts = false,
  extraOpts?: NativeWalkKeepAliveExtraOpts,
): Promise<boolean> {
  try {
    if (typeof window !== 'undefined') {
      (window as any).__dshWalkKeepAliveActive = Boolean(active);
    }
    const bridge = getNativeAudioBridge();
    if (!bridge?.setBackgroundKeepAlive) return false;
    return Boolean(
      await bridge.setBackgroundKeepAlive(
        Boolean(active),
        Boolean(duckMusic),
        Boolean(keepMicWarm),
        String(proactiveBriefing || 'approvals'),
        Boolean(useCloudTts),
        extraOpts,
      ),
    );
  } catch {
    return false;
  }
}

export function hasNativeZeroWebViewBackgroundBriefing(): boolean {
  try {
    const bridge = getNativeAudioBridge();
    return Boolean(bridge && typeof bridge.speakBackgroundBriefing === 'function');
  } catch {
    return false;
  }
}

export async function claimNativeBriefingKey(key: string): Promise<boolean> {
  try {
    const bridge = getNativeAudioBridge();
    if (!bridge?.claimBriefingKey || !key) return true;
    return Boolean(await bridge.claimBriefingKey(key));
  } catch {
    return true;
  }
}

export async function delegateNativeBackgroundBriefing(item: NativeBackgroundBriefingPayload): Promise<boolean> {
  try {
    const bridge = getNativeAudioBridge();
    if (!bridge?.speakBackgroundBriefing) return false;
    return Boolean(await bridge.speakBackgroundBriefing(item));
  } catch {
    return false;
  }
}

export async function drainNativeSpokenBriefings(): Promise<any[]> {
  try {
    const bridge = getNativeAudioBridge();
    if (!bridge?.drainNativeSpokenBriefings) return [];
    const list = await bridge.drainNativeSpokenBriefings();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function canNativeAutoListenNow(): Promise<boolean> {
  try {
    const bridge = getNativeAudioBridge();
    if (!bridge?.canAutoListenNow) {
      return typeof document === 'undefined' ? true : document.visibilityState !== 'hidden' || isNativeIosShell();
    }
    return Boolean(await bridge.canAutoListenNow());
  } catch {
    return false;
  }
}

export function notifyNativeBackgroundWakeDone(): void {
  try {
    const bridge = getNativeAudioBridge();
    if (bridge?.notifyBackgroundWakeDone) {
      void bridge.notifyBackgroundWakeDone().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function setNativePlaybackVolume(volume: number): void {
  try {
    const bridge = getNativeAudioBridge();
    if (bridge?.setPlaybackVolume) {
      const clamped = Math.max(0.05, Math.min(1, Number(volume) || 1));
      void bridge.setPlaybackVolume(clamped).catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function postNativeVoiceDiag(event: string, detail = '', latencyMs = 0): void {
  try {
    const bridge = getNativeAudioBridge();
    if (bridge?.postDiagEvent) {
      void bridge.postDiagEvent(String(event || 'web_log'), String(detail || ''), Number(latencyMs) || 0).catch(() => {});
    }
  } catch {
    // ignore
  }
}

/**
 * Tell the native iOS shell that WKWebView is awake and actively generating cloud TTS
 * (e.g. Doubao / Volcengine Seed-TTS), cancelling the premature native Siri fallback timer.
 * Backward-compatible with PocketAgentsShell v1.1.1 via empty playBase64Audio disarm!
 */
export function claimNativeBackgroundWakeForCloudTts(): void {
  try {
    const bridge = getNativeAudioBridge();
    if (!bridge) return;
    if (bridge.claimBackgroundWakeForCloudTts) {
      void bridge.claimBackgroundWakeForCloudTts().catch(() => {});
    } else if (bridge.playBase64Audio) {
      void bridge.playBase64Audio('', 'audio/mpeg', { duckMusic: false, keepSessionAfter: false }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

/**
 * Configure the W3C / iOS Safari 16.4+ Audio Session API (`navigator.audioSession`).
 * - `'ambient'`: idle listening to Apple Music / Spotify at full stereo quality
 * - `'transient'`: short spoken prompt that ducks background music volume and auto-restores after
 * - `'play-and-record'`: full-duplex AirPods microphone + speaker voice interaction
 * - `'auto'`: release explicit audio session override when closing Walk Mode
 */
export function setWalkAudioSessionMode(mode: WalkAudioSessionMode): boolean {
  if (isNativeIosShell()) return true;
  try {
    const as = typeof navigator !== 'undefined' ? (navigator as any).audioSession : null;
    if (!as) return false;
    if (as.type !== mode) {
      as.type = mode;
    }
    return true;
  } catch {
    return false;
  }
}

export function supportsWalkAudioSession(): boolean {
  try {
    return typeof navigator !== 'undefined' && Boolean((navigator as any).audioSession);
  } catch {
    return false;
  }
}

let sharedAudioCtx: AudioContext | null = null;
let walkStreamAudioActive = false;

/**
 * Mark whether full-duplex WebSocket streaming audio (`getUserMedia` + Web Audio output)
 * is currently active. While active inside the native iOS shell, we MUST NOT call Swift's
 * `nativeBridge.playEarcon` / `stopPlayback(true)` because they reconfigure `AVAudioSession`
 * to `.playback`, which immediately mutes/interrupts WebKit's live `getUserMedia` microphone!
 */
export function setWalkStreamAudioActive(active: boolean): void {
  walkStreamAudioActive = Boolean(active);
}

export function isWalkStreamAudioActive(): boolean {
  return walkStreamAudioActive;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playEarcon(kind: EarconKind): void {
  const nativeBridge = getNativeAudioBridge();
  if (nativeBridge?.playEarcon && !walkStreamAudioActive) {
    void nativeBridge.playEarcon(kind).catch(() => {});
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const playTone = (freq: number, startOffset: number, dur: number, vol = 0.08, type: OscillatorType = 'sine') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };

    if (kind === 'listen') {
      playTone(587.33, 0, 0.09, 0.07);
      playTone(880, 0.07, 0.11, 0.07);
    } else if (kind === 'done') {
      playTone(523.25, 0, 0.11, 0.08);
      playTone(783.99, 0.1, 0.16, 0.08);
    } else if (kind === 'approval') {
      playTone(659.25, 0, 0.1, 0.085, 'triangle');
      playTone(880, 0.11, 0.12, 0.085, 'triangle');
      playTone(1046.5, 0.23, 0.16, 0.07, 'triangle');
    } else if (kind === 'pin_ok') {
      playTone(698.46, 0, 0.09, 0.08);
      playTone(1046.5, 0.09, 0.16, 0.09);
    } else if (kind === 'alert') {
      playTone(392, 0, 0.14, 0.09, 'triangle');
      playTone(311.13, 0.15, 0.18, 0.09, 'triangle');
    }
  } catch {
    // ignore audio policy block
  }
}

export function downsampleFloat32To16kInt16(input: Float32Array, inputSampleRate: number, targetRate = 16000): Int16Array {
  if (!input.length) return new Int16Array(0);
  if (inputSampleRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] || 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] || s0;
    const val = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = val < 0 ? val * 0x8000 : val * 0x7fff;
  }
  return out;
}

export function encodeInt16ToWavBytes(samples: Int16Array, sampleRate = 16000): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(offset, samples[i], true);
    offset += 2;
  }
  return new Uint8Array(buf);
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export interface WavRecordingResult {
  wavBase64: string;
  byteLength: number;
  durationMs: number;
  sampleRate: number;
  hadSpeech: boolean;
  silentTimeout?: boolean;
  stopReason?: string;
}

export interface WalkMicStats {
  frames: number;
  minLvl: number;
  maxLvl: number;
  noiseFloor: number;
  jsHadSpeech: boolean;
  jsPeakLvl: number;
  durMs: number;
  deadTap?: boolean;
}

export interface WalkRecorderOptions {
  autoVad?: boolean;
  vadSilenceMs?: number;
  noSpeechTimeoutMs?: number;
  maxDurationMs?: number;
  onLevel?: (level: number) => void;
  onMicProbe?: (stats: WalkMicStats) => void;
  onAutoStop?: (result: WavRecordingResult) => void;
}

export class AdaptiveLevelVad {
  private readonly autoVad: boolean;
  private readonly vadSilenceMs: number;
  private startedAt: number;
  frames = 0;
  minLvl = 1;
  maxLvl = 0;
  noiseFloor = 0.08;
  jsHadSpeech = false;
  jsPeakLvl = 0;
  private initSamples: number[] = [];
  private calibrated = false;
  private speechStreak = 0;
  private lastSpeechAt = 0;
  private recentWindow: Array<{ t: number; lvl: number }> = [];

  constructor({ autoVad = true, vadSilenceMs = 900, now = Date.now() } = {}) {
    this.autoVad = Boolean(autoVad);
    this.vadSilenceMs = Math.max(450, Number(vadSilenceMs) || 900);
    this.startedAt = now;
  }

  getStats(now = Date.now()): WalkMicStats {
    return {
      frames: this.frames,
      minLvl: this.frames > 0 ? Math.round(this.minLvl * 1000) / 1000 : 0,
      maxLvl: Math.round(this.maxLvl * 1000) / 1000,
      noiseFloor: Math.round(this.noiseFloor * 1000) / 1000,
      jsHadSpeech: this.jsHadSpeech,
      jsPeakLvl: Math.round(this.jsPeakLvl * 1000) / 1000,
      durMs: Math.max(0, Math.round(now - this.startedAt)),
    };
  }

  push(rawLvl: number, now = Date.now()): { shouldStop: boolean; reason: string } {
    const lvl = Math.max(0, Math.min(1, Number(rawLvl) || 0));
    this.frames += 1;
    if (lvl < this.minLvl) this.minLvl = lvl;
    if (lvl > this.maxLvl) this.maxLvl = lvl;

    const elapsed = now - this.startedAt;
    this.recentWindow.push({ t: now, lvl });
    const windowKeepMs = this.vadSilenceMs + 250;
    while (this.recentWindow.length > 0 && now - this.recentWindow[0].t > windowKeepMs) {
      this.recentWindow.shift();
    }

    // Ignore first 120ms earcon tail; calibrate ambient / Apple .voiceChat AGC noise floor over 120-280ms
    if (elapsed < 120) {
      return { shouldStop: false, reason: '' };
    }
    if (!this.calibrated && elapsed < 280) {
      this.initSamples.push(lvl);
      if (lvl >= 0.55) {
        // User started speaking immediately at high volume — don't pollute noise floor
        this.calibrated = true;
        this.jsHadSpeech = true;
        this.jsPeakLvl = Math.max(this.jsPeakLvl, lvl);
        this.lastSpeechAt = now;
      }
      return { shouldStop: false, reason: '' };
    }
    if (!this.calibrated) {
      this.calibrated = true;
      if (this.initSamples.length > 0) {
        const sorted = [...this.initSamples].sort((a, b) => a - b);
        const lowSample = sorted[Math.floor(sorted.length * 0.35)] ?? sorted[0];
        this.noiseFloor = Math.min(0.28, Math.max(0.01, lowSample));
      }
    }

    const speechStartThr = Math.min(0.45, Math.max(0.11, this.noiseFloor * 1.9 + 0.055));
    const speechKeepThr = Math.min(0.36, Math.max(0.085, this.noiseFloor * 1.45 + 0.035));

    if (!this.jsHadSpeech) {
      if (lvl < speechStartThr) {
        this.speechStreak = 0;
        this.noiseFloor = lvl < this.noiseFloor
          ? this.noiseFloor * 0.72 + lvl * 0.28
          : Math.min(0.28, this.noiseFloor * 0.94 + lvl * 0.06);
      } else {
        this.speechStreak += 1;
        this.jsPeakLvl = Math.max(this.jsPeakLvl, lvl);
        if (this.speechStreak >= 2 || lvl >= speechStartThr + 0.1) {
          this.jsHadSpeech = true;
          this.lastSpeechAt = now;
        }
      }
      return { shouldStop: false, reason: '' };
    }

    // Active speech phase: detect return to noise floor OR flat post-speech AGC plateau
    if (lvl > this.jsPeakLvl) this.jsPeakLvl = lvl;
    const activeKeepThr = Math.max(speechKeepThr, Math.min(0.22, this.jsPeakLvl * 0.24));
    if (lvl >= activeKeepThr) {
      this.lastSpeechAt = now;
    }

    if (!this.autoVad || elapsed < 650) {
      return { shouldStop: false, reason: '' };
    }

    if (now - this.lastSpeechAt >= this.vadSilenceMs) {
      return { shouldStop: true, reason: 'js_vad_silence' };
    }

    // Apple .voiceChat AGC ramp-up guard: after user finishes speaking (peak >= 0.35),
    // AGC can boost steady room noise above initial speechKeepThr, creating a flat low-variance plateau.
    if (this.jsPeakLvl >= 0.35 && this.recentWindow.length >= 8) {
      const spanMs = this.recentWindow[this.recentWindow.length - 1].t - this.recentWindow[0].t;
      if (spanMs >= this.vadSilenceMs) {
        let wMin = 1;
        let wMax = 0;
        for (const p of this.recentWindow) {
          if (p.lvl < wMin) wMin = p.lvl;
          if (p.lvl > wMax) wMax = p.lvl;
        }
        if (wMax <= this.jsPeakLvl * 0.45 && (wMax - wMin) <= 0.075) {
          return { shouldStop: true, reason: 'js_vad_agc_plateau' };
        }
      }
    }

    return { shouldStop: false, reason: '' };
  }
}

export class WalkWavRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private procNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;
  private startedAt = 0;
  private hadSpeech = false;
  private lastVoiceAt = 0;
  private active = false;
  private stoppingNative = false;
  private nativeMode = false;
  private nativeUnsubs: Array<() => void> = [];
  private nativeVad: AdaptiveLevelVad | null = null;
  private nativeProbeTimer: any = null;
  private nativeNoSpeechTimer: any = null;
  private maxTimer: any = null;
  private noSpeechTimer: any = null;
  private onAutoStop: ((res: WavRecordingResult) => void) | null = null;

  private clearNativeTimers(): void {
    if (this.nativeProbeTimer) {
      clearTimeout(this.nativeProbeTimer);
      this.nativeProbeTimer = null;
    }
    if (this.nativeNoSpeechTimer) {
      clearTimeout(this.nativeNoSpeechTimer);
      this.nativeNoSpeechTimer = null;
    }
  }

  private clearNativeListeners(): void {
    this.clearNativeTimers();
    for (const fn of this.nativeUnsubs) {
      try { fn(); } catch {}
    }
    this.nativeUnsubs = [];
  }

  isRecording(): boolean {
    return this.active;
  }

  getLastStats(): WalkMicStats {
    if (this.nativeVad) return this.nativeVad.getStats();
    return {
      frames: this.chunks.length,
      minLvl: 0,
      maxLvl: 0,
      noiseFloor: 0,
      jsHadSpeech: this.hadSpeech,
      jsPeakLvl: 0,
      durMs: this.startedAt ? Math.max(0, Date.now() - this.startedAt) : 0,
    };
  }

  async start(opts: WalkRecorderOptions = {}): Promise<void> {
    if (this.active) return;

    const nativeBridge = getNativeAudioBridge();
    if (nativeBridge?.startRecording) {
      this.active = true;
      this.stoppingNative = false;
      this.nativeMode = true;
      this.startedAt = Date.now();
      this.onAutoStop = opts.onAutoStop || null;
      this.clearNativeListeners();

      const autoVad = Boolean(opts.autoVad);
      const vadSilenceMs = Math.max(450, Number(opts.vadSilenceMs) || 900);
      const noSpeechTimeoutMs = Number(opts.noSpeechTimeoutMs) || 0;
      const vad = new AdaptiveLevelVad({ autoVad, vadSilenceMs });
      this.nativeVad = vad;

      let delivered = false;
      const deliverOnce = (res: WavRecordingResult | null, reason: string, silentTimeout = false) => {
        if (delivered) return;
        delivered = true;
        this.active = false;
        this.stoppingNative = false;
        this.nativeMode = false;
        this.clearNativeListeners();
        if (res && this.onAutoStop) {
          this.onAutoStop({
            ...res,
            hadSpeech: Boolean(res.hadSpeech || vad.jsHadSpeech),
            silentTimeout: Boolean(res.silentTimeout || silentTimeout),
            stopReason: res.stopReason || reason,
          });
        }
      };

      const triggerNativeAdaptiveStop = async (reason: string, silentTimeout = false) => {
        if (!this.active || this.stoppingNative || delivered) return;
        this.stoppingNative = true;
        this.clearNativeTimers();
        try {
          const res = nativeBridge.stopRecording ? await nativeBridge.stopRecording() : null;
          if (!delivered) {
            if (res && typeof res === 'object' && res.wavBase64) {
              deliverOnce(res as WavRecordingResult, reason, silentTimeout);
            } else {
              // If Swift returned null (e.g. already stopped), make sure UI leaves listening cleanly
              deliverOnce(
                { wavBase64: '', byteLength: 0, durationMs: vad.getStats().durMs, sampleRate: 16000, hadSpeech: false, silentTimeout: true, stopReason: reason },
                reason,
                true,
              );
            }
          }
        } catch {
          if (!delivered) {
            this.active = false;
            this.stoppingNative = false;
            this.nativeMode = false;
            this.clearNativeListeners();
          }
        }
      };

      if (nativeBridge.on) {
        this.nativeUnsubs.push(
          nativeBridge.on('level', detail => {
            if (!this.active || this.stoppingNative) return;
            const lvl = typeof detail === 'number' ? detail : Number(detail?.level || 0);
            opts.onLevel?.(lvl);
            const decision = vad.push(lvl);
            if (decision.shouldStop) {
              void triggerNativeAdaptiveStop(decision.reason, false);
            }
          }),
        );
        this.nativeUnsubs.push(
          nativeBridge.on('recordingAutoStop', detail => {
            if (delivered) return;
            deliverOnce(detail as WavRecordingResult, detail?.silentTimeout ? 'native_no_speech_timeout' : 'native_vad', Boolean(detail?.silentTimeout));
          }),
        );
      }

      // 2.5s live mic probe: reports exact iOS RMS floor/peak to diagnostics and detects dead audio taps
      this.nativeProbeTimer = setTimeout(() => {
        if (!this.active || this.stoppingNative) return;
        const st = vad.getStats();
        const deadTap = st.frames === 0;
        opts.onMicProbe?.({ ...st, deadTap });
      }, 2500);

      // JS-side no-speech safety fallback (fires even if Apple AGC caused Swift's fixed 0.011 recHadSpeech to falsely flip true!)
      if (noSpeechTimeoutMs >= 1500) {
        this.nativeNoSpeechTimer = setTimeout(() => {
          if (!this.active || this.stoppingNative) return;
          if (!vad.jsHadSpeech) {
            void triggerNativeAdaptiveStop('js_no_speech_timeout', true);
          }
        }, noSpeechTimeoutMs + 350);
      }

      try {
        await nativeBridge.startRecording({
          autoVad,
          vadSilenceMs,
          noSpeechTimeoutMs,
          maxDurationMs: Math.max(3000, Number(opts.maxDurationMs) || 25000),
        });
        return;
      } catch (err) {
        this.active = false;
        this.stoppingNative = false;
        this.nativeMode = false;
        this.clearNativeListeners();
        throw err;
      }
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风采集（需 HTTPS 或 localhost 环境）');
    }
    // iOS Safari 16.4+/18+/26+: navigator.audioSession MUST be 'play-and-record' (or 'auto')
    // BEFORE calling getUserMedia(); otherwise WebKit throws "AudioSession category is not compatible with audio capture."
    setWalkAudioSessionMode('play-and-record');
    const audioConstraints: MediaStreamConstraints = {
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
    } catch (err: any) {
      if (/audiosession|category|compatible with audio capture/i.test(String(err?.message || ''))) {
        setWalkAudioSessionMode('auto');
        stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      } else {
        throw err;
      }
    }
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) {
      stream.getTracks().forEach(t => t.stop());
      throw new Error('当前浏览器不支持 WebAudio 音频处理');
    }
    const ctx: AudioContext = new Ctor();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    this.stream = stream;
    this.audioCtx = ctx;
    this.sampleRate = ctx.sampleRate || 48000;
    this.chunks = [];
    this.startedAt = Date.now();
    this.hadSpeech = false;
    this.lastVoiceAt = this.startedAt;
    this.active = true;
    this.onAutoStop = opts.onAutoStop || null;

    const autoVad = Boolean(opts.autoVad);
    const vadSilenceMs = Math.max(400, Number(opts.vadSilenceMs) || 850);
    const maxDurationMs = Math.max(3000, Number(opts.maxDurationMs) || 25000);

    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    proc.onaudioprocess = ev => {
      if (!this.active) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.chunks.push(copy);

      let sumSq = 0;
      for (let i = 0; i < copy.length; i += 1) {
        sumSq += copy[i] * copy[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, copy.length));
      const normalizedLevel = Math.min(1, rms * 7.5);
      opts.onLevel?.(normalizedLevel);

      const now = Date.now();
      if (rms > 0.012) {
        this.hadSpeech = true;
        this.lastVoiceAt = now;
      } else if (autoVad && this.hadSpeech && now - this.startedAt > 550 && now - this.lastVoiceAt >= vadSilenceMs) {
        const res = this.stop();
        if (res && this.onAutoStop) {
          this.onAutoStop(res);
        }
      }
    };

    source.connect(proc);
    proc.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.sourceNode = source;
    this.procNode = proc;
    this.silentGain = silentGain;

    const noSpeechTimeoutMs = Number(opts.noSpeechTimeoutMs) || 0;
    if (noSpeechTimeoutMs >= 1500) {
      this.noSpeechTimer = setTimeout(() => {
        if (!this.active || this.hadSpeech) return;
        const res = this.stop();
        if (res && this.onAutoStop) {
          this.onAutoStop({ ...res, silentTimeout: true });
        }
      }, noSpeechTimeoutMs);
    }

    this.maxTimer = setTimeout(() => {
      if (!this.active) return;
      const res = this.stop();
      if (res && this.onAutoStop) {
        this.onAutoStop(res);
      }
    }, maxDurationMs);
  }

  async stopAsync(): Promise<WavRecordingResult | null> {
    if (!this.active) return null;
    if (this.nativeMode) {
      this.active = false;
      this.nativeMode = false;
      this.clearNativeListeners();
      const nativeBridge = getNativeAudioBridge();
      if (!nativeBridge?.stopRecording) return null;
      try {
        const res = await nativeBridge.stopRecording();
        return res && typeof res === 'object' && res.wavBase64 ? res : null;
      } catch {
        return null;
      }
    }
    return this.stop();
  }

  stop(): WavRecordingResult | null {
    if (!this.active) return null;
    if (this.nativeMode) {
      this.active = false;
      this.nativeMode = false;
      this.clearNativeListeners();
      const nativeBridge = getNativeAudioBridge();
      void nativeBridge?.stopRecording?.().catch(() => {});
      return null;
    }
    this.active = false;
    if (this.maxTimer) {
      clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    if (this.noSpeechTimer) {
      clearTimeout(this.noSpeechTimer);
      this.noSpeechTimer = null;
    }
    const durationMs = Math.max(0, Date.now() - this.startedAt);
    const hadSpeech = this.hadSpeech;
    const srcRate = this.sampleRate;
    const chunks = this.chunks;
    this.chunks = [];

    try {
      this.procNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {}
    try {
      this.stream?.getTracks().forEach(t => t.stop());
    } catch {}
    try {
      void this.audioCtx?.close();
    } catch {}

    this.procNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    this.stream = null;
    this.audioCtx = null;

    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    const pcm16 = downsampleFloat32To16kInt16(merged, srcRate, 16000);
    const wavBytes = encodeInt16ToWavBytes(pcm16, 16000);
    return {
      wavBase64: uint8ToBase64(wavBytes),
      byteLength: wavBytes.length,
      durationMs,
      sampleRate: 16000,
      hadSpeech,
    };
  }
}

export class WalkBargeInMonitor {
  private active = false;
  private nativeMode = false;
  private nativeUnsubs: Array<() => void> = [];
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private procNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;

  private clearNativeListeners(): void {
    for (const fn of this.nativeUnsubs) {
      try { fn(); } catch {}
    }
    this.nativeUnsubs = [];
  }

  isActive(): boolean {
    return this.active;
  }

  async start(opts: {
    minSpeechMs?: number;
    vadSilenceMs?: number;
    maxDurationMs?: number;
    rmsThreshold?: number;
    onCandidate: (result: WavRecordingResult) => void;
  }): Promise<boolean> {
    if (this.active) return true;
    const minSpeechMs = Math.max(250, Number(opts.minSpeechMs) || 420);
    const vadSilenceMs = Math.max(450, Number(opts.vadSilenceMs) || 700);
    const maxDurationMs = Math.max(3000, Number(opts.maxDurationMs) || 10000);
    const rmsThreshold = Number(opts.rmsThreshold) || 0.028;

    const nativeBridge = getNativeAudioBridge();
    if (isNativeIosShell()) {
      // Only enable full-duplex native barge-in when PocketAgentsShell v1.1.6+ exposes startBargeInMonitor
      // (never call WebKit getUserMedia inside iOS WKWebView, which conflicts with AVAudioSession).
      if (!nativeBridge?.startBargeInMonitor || !nativeBridge.on) {
        return false;
      }
      this.active = true;
      this.nativeMode = true;
      this.clearNativeListeners();
      this.nativeUnsubs.push(
        nativeBridge.on('bargeInCandidate', detail => {
          if (!this.active) return;
          if (detail && typeof detail === 'object' && detail.wavBase64) {
            opts.onCandidate(detail as WavRecordingResult);
          }
        }),
      );
      try {
        const ok = await nativeBridge.startBargeInMonitor({
          minSpeechMs,
          vadSilenceMs,
          maxDurationMs,
          rmsThreshold,
        });
        if (!ok) {
          this.active = false;
          this.nativeMode = false;
          this.clearNativeListeners();
          return false;
        }
        return true;
      } catch {
        this.active = false;
        this.nativeMode = false;
        this.clearNativeListeners();
        return false;
      }
    }

    // Standard browser path (Safari / Chrome): rely on hardware AEC (`echoCancellation: true`)
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) {
        stream.getTracks().forEach(t => t.stop());
        return false;
      }
      const ctx: AudioContext = new Ctor();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const sampleRate = ctx.sampleRate || 48000;
      const preRollMaxSamples = Math.round(sampleRate * 0.35);
      let preRoll: Float32Array[] = [];
      let preRollSamples = 0;
      let capturing = false;
      let speechStreakMs = 0;
      let captureStartedAt = 0;
      let lastVoiceAt = 0;
      let capturedChunks: Float32Array[] = [];

      const flushCaptured = () => {
        if (!capturing || !capturedChunks.length) return;
        const durationMs = Math.max(0, Date.now() - captureStartedAt);
        const chunks = capturedChunks;
        capturing = false;
        speechStreakMs = 0;
        capturedChunks = [];
        preRoll = [];
        preRollSamples = 0;
        let total = 0;
        for (const c of chunks) total += c.length;
        const merged = new Float32Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        const pcm16 = downsampleFloat32To16kInt16(merged, sampleRate, 16000);
        const wavBytes = encodeInt16ToWavBytes(pcm16, 16000);
        opts.onCandidate({
          wavBase64: uint8ToBase64(wavBytes),
          byteLength: wavBytes.length,
          durationMs,
          sampleRate: 16000,
          hadSpeech: true,
        });
      };

      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      proc.onaudioprocess = ev => {
        if (!this.active) return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        const frameMs = (copy.length / sampleRate) * 1000;

        let sumSq = 0;
        for (let i = 0; i < copy.length; i += 1) sumSq += copy[i] * copy[i];
        const rms = Math.sqrt(sumSq / Math.max(1, copy.length));
        const now = Date.now();

        if (!capturing) {
          preRoll.push(copy);
          preRollSamples += copy.length;
          while (preRollSamples > preRollMaxSamples && preRoll.length > 1) {
            const removed = preRoll.shift()!;
            preRollSamples -= removed.length;
          }
          if (rms >= rmsThreshold) {
            speechStreakMs += frameMs;
            if (speechStreakMs >= minSpeechMs) {
              capturing = true;
              captureStartedAt = now;
              lastVoiceAt = now;
              capturedChunks = preRoll.slice();
              preRoll = [];
              preRollSamples = 0;
            }
          } else {
            speechStreakMs = Math.max(0, speechStreakMs - frameMs * 1.5);
          }
        } else {
          capturedChunks.push(copy);
          if (rms >= rmsThreshold * 0.65) {
            lastVoiceAt = now;
          }
          if (now - lastVoiceAt >= vadSilenceMs || now - captureStartedAt >= maxDurationMs) {
            flushCaptured();
          }
        }
      };

      source.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.stream = stream;
      this.audioCtx = ctx;
      this.sourceNode = source;
      this.procNode = proc;
      this.silentGain = silentGain;
      this.active = true;
      this.nativeMode = false;
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.nativeMode) {
      this.nativeMode = false;
      this.clearNativeListeners();
      const nativeBridge = getNativeAudioBridge();
      void nativeBridge?.stopBargeInMonitor?.().catch(() => {});
      return;
    }
    try {
      this.procNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {}
    try {
      this.stream?.getTracks().forEach(t => t.stop());
    } catch {}
    try {
      void this.audioCtx?.close();
    } catch {}
    this.procNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    this.stream = null;
    this.audioCtx = null;
  }
}

// Minimal 1-sample silent PCM WAV for synchronous iOS Safari HTMLAudioElement gesture unlock
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export class WalkSpeechPlayer {
  private runId = 0;
  private activeAudio: HTMLAudioElement | null = null;
  private activeHtmlResolve: ((ok: boolean) => void) | null = null;
  private unlockedHtmlAudio: HTMLAudioElement | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private playbackCtx: AudioContext | null = null;
  private activeObjectUrl = '';
  private abortCtrl: AbortController | null = null;
  private playing = false;
  private currentVolume = 1.0;

  setVolume(volume: number): void {
    const v = Math.max(0.05, Math.min(1, Number(volume) || 1));
    this.currentVolume = v;
    try {
      if (this.activeAudio) this.activeAudio.volume = v;
      if (this.activeGain) this.activeGain.gain.value = v;
    } catch {}
    setNativePlaybackVolume(v);
  }

  private currentPlaybackRate = 1.0;
  private activeChunkAppliedSpeed = 1.0;
  private usingNativePlayback = false;

  computeClientRateMultiplier(appliedSpeed = this.activeChunkAppliedSpeed): number {
    const base = Number(appliedSpeed) > 0 ? Number(appliedSpeed) : 1.0;
    const target = Number(this.currentPlaybackRate) > 0 ? Number(this.currentPlaybackRate) : 1.0;
    return Math.max(0.5, Math.min(4.0, Math.round((target / base) * 100) / 100));
  }

  private applyHtmlAudioRate(audio: HTMLAudioElement, rate: number): void {
    try { (audio as any).preservesPitch = true; } catch {}
    try { (audio as any).webkitPreservesPitch = true; } catch {}
    try { (audio as any).mozPreservesPitch = true; } catch {}
    try { audio.defaultPlaybackRate = rate; } catch {}
    try { audio.playbackRate = rate; } catch {}
  }

  setPlaybackRate(rate: number): number {
    const r = Math.max(0.75, Math.min(3.0, Math.round((Number(rate) || 1.0) * 20) / 20));
    this.currentPlaybackRate = r;
    const mult = this.computeClientRateMultiplier(this.activeChunkAppliedSpeed);
    if (this.activeSource) {
      try { this.activeSource.playbackRate.value = mult; } catch {}
    }
    if (this.activeAudio) {
      this.applyHtmlAudioRate(this.activeAudio, mult);
    }
    if (this.usingNativePlayback) {
      const nativeBridge = getNativeAudioBridge();
      if (nativeBridge?.setPlaybackRate) {
        void nativeBridge.setPlaybackRate(mult).catch(() => {});
      }
    }
    return r;
  }

  canChangeRateLive(): boolean {
    if (!this.playing) return false;
    if (!this.usingNativePlayback) return true;
    return Boolean(getNativeAudioBridge()?.setPlaybackRate);
  }

  getPlaybackRate(): number {
    return this.currentPlaybackRate;
  }

  /**
   * Call synchronously inside a user tap/click handler BEFORE any async fetch()
   * so iOS Safari / Home-Screen PWA unlocks audio playback reliably across async TTS calls.
   */
  unlockAudio(): void {
    try {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (Ctor) {
        if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
          this.playbackCtx = new Ctor();
        }
        if (this.playbackCtx.state === 'suspended') {
          void this.playbackCtx.resume().catch(() => {});
        }
        // 1-sample silent buffer unlock for iOS WebKit
        const buf = this.playbackCtx.createBuffer(1, 1, 22050);
        const src = this.playbackCtx.createBufferSource();
        src.buffer = buf;
        src.connect(this.playbackCtx.destination);
        src.start(0);
      }
    } catch {
      // ignore unlock errors on unsupported browsers
    }
    // Also prime a reusable HTMLAudioElement on non-native Safari so pitch-preserved 2x/3x
    // playback succeeds even after async TTS fetch() calls.
    try {
      if (!getNativeAudioBridge()?.playBase64Audio && typeof Audio !== 'undefined') {
        if (!this.unlockedHtmlAudio) {
          const a = new Audio();
          (a as any).playsInline = true;
          a.preload = 'auto';
          this.unlockedHtmlAudio = a;
        }
        if (!this.playing && this.unlockedHtmlAudio.paused) {
          const a = this.unlockedHtmlAudio;
          a.muted = true;
          a.src = SILENT_WAV_DATA_URI;
          const p = a.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              try {
                if (!this.playing && this.unlockedHtmlAudio === a) {
                  a.pause();
                  a.muted = false;
                }
              } catch {}
            }).catch(() => {
              try { a.muted = false; } catch {}
            });
          } else {
            a.muted = false;
          }
        }
      }
    } catch {
      // ignore unlock errors
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  stop(): void {
    this.runId += 1;
    this.playing = false;
    this.usingNativePlayback = false;
    this.activeChunkAppliedSpeed = 1.0;
    if (this.abortCtrl) {
      try { this.abortCtrl.abort(); } catch {}
      this.abortCtrl = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {}
      this.activeSource = null;
    }
    if (this.activeAudio) {
      const a = this.activeAudio;
      this.activeAudio = null;
      try {
        a.onended = null;
        a.onerror = null;
        a.onloadedmetadata = null;
        a.onplay = null;
        a.pause();
        if (a !== this.unlockedHtmlAudio) {
          a.src = '';
        }
      } catch {}
    }
    if (this.activeHtmlResolve) {
      const resolvePending = this.activeHtmlResolve;
      this.activeHtmlResolve = null;
      try { resolvePending(false); } catch {}
    }
    if (this.activeObjectUrl) {
      try { URL.revokeObjectURL(this.activeObjectUrl); } catch {}
      this.activeObjectUrl = '';
    }
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    const nativeBridge = getNativeAudioBridge();
    if (nativeBridge?.stopPlayback && !walkStreamAudioActive) {
      void nativeBridge.stopPlayback(true).catch(() => {});
    }
  }

  private playViaHtmlAudio(bytes: Uint8Array, mimeType: string, myRun: number): Promise<boolean> {
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: mimeType || 'audio/mpeg',
    });
    const url = URL.createObjectURL(blob);
    if (this.runId !== myRun) {
      URL.revokeObjectURL(url);
      return Promise.resolve(false);
    }
    this.activeObjectUrl = url;
    const audio = this.unlockedHtmlAudio || new Audio();
    (audio as any).playsInline = true;
    audio.muted = false;
    audio.volume = this.currentVolume;
    audio.onended = null;
    audio.onerror = null;
    audio.onloadedmetadata = null;
    audio.onplay = null;
    audio.src = url;
    const applyCurrentRate = () => {
      if (this.activeAudio !== audio || this.runId !== myRun) return;
      this.applyHtmlAudioRate(audio, this.computeClientRateMultiplier(this.activeChunkAppliedSpeed));
    };
    this.activeAudio = audio;
    applyCurrentRate();

    return new Promise<boolean>(resolve => {
      let settled = false;
      const cleanup = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.activeHtmlResolve === cleanup) {
          this.activeHtmlResolve = null;
        }
        audio.onended = null;
        audio.onerror = null;
        audio.onloadedmetadata = null;
        audio.onplay = null;
        if (this.activeAudio === audio) this.activeAudio = null;
        if (this.activeObjectUrl === url) {
          URL.revokeObjectURL(url);
          this.activeObjectUrl = '';
        }
        resolve(ok && this.runId === myRun);
      };
      this.activeHtmlResolve = cleanup;
      audio.onloadedmetadata = applyCurrentRate;
      audio.onplay = applyCurrentRate;
      audio.onended = () => cleanup(true);
      audio.onerror = () => cleanup(false);
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.then(applyCurrentRate, () => cleanup(false));
      }
    });
  }

  async playAudioBase64(
    base64: string,
    mimeType = 'audio/mpeg',
    opts: { duckMusic?: boolean; keepSessionAfter?: boolean; appliedSpeed?: number; preferHtmlAudio?: boolean } = {},
  ): Promise<boolean> {
    const myRun = this.runId;
    this.activeChunkAppliedSpeed = Number(opts.appliedSpeed) > 0 ? Number(opts.appliedSpeed) : 1.0;
    // Always cancel any browser WebKit speechSynthesis before playing cloud MP3/WAV
    // so Apple machine voice can NEVER overlap with Doubao / cloud TTS!
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    const nativeBridge = getNativeAudioBridge();
    const clientRate = this.computeClientRateMultiplier(this.activeChunkAppliedSpeed);
    const isForeground = typeof document === 'undefined' || document.visibilityState === 'visible';
    const needsClientRate = Math.abs(clientRate - 1.0) > 0.03;
    const nativeSupportsRate = Boolean(nativeBridge?.setPlaybackRate);
    const preferHtmlForLiveOrRate = isForeground && (
      (Boolean(opts.preferHtmlAudio) && !nativeSupportsRate)
      || (needsClientRate && !nativeSupportsRate)
    );

    const tryNative = async (): Promise<boolean> => {
      if (!nativeBridge?.playBase64Audio) return false;
      this.usingNativePlayback = true;
      try {
        const ok = await nativeBridge.playBase64Audio(base64, mimeType || 'audio/mpeg', {
          duckMusic: opts.duckMusic !== false,
          keepSessionAfter: Boolean(opts.keepSessionAfter),
          rate: this.computeClientRateMultiplier(this.activeChunkAppliedSpeed),
        });
        return Boolean(ok) && this.runId === myRun;
      } catch {
        return false;
      } finally {
        if (this.runId === myRun) this.usingNativePlayback = false;
      }
    };

    if (nativeBridge?.playBase64Audio && !preferHtmlForLiveOrRate) {
      return tryNative();
    }

    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);

    // Prefer pitch-preserved HTMLAudioElement when live speed switching or client time-stretching (e.g. 3x) is active.
    if (isForeground && (Boolean(opts.preferHtmlAudio) || needsClientRate)) {
      const htmlOk = await this.playViaHtmlAudio(bytes, mimeType || 'audio/mpeg', myRun);
      if (htmlOk || this.runId !== myRun) return htmlOk;
      if (nativeBridge?.playBase64Audio) {
        return tryNative();
      }
    }

    // Prefer unlocked Web Audio API (immune to iOS Safari async HTMLAudioElement autoplay block)
    if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
      try {
        if (this.playbackCtx.state === 'suspended') {
          await this.playbackCtx.resume().catch(() => {});
        }
        const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
          const maybePromise = this.playbackCtx!.decodeAudioData(
            arrayBuf,
            b => resolve(b),
            err => reject(err || new Error('decode failed')),
          );
          if (maybePromise && typeof (maybePromise as any).then === 'function') {
            (maybePromise as Promise<AudioBuffer>).then(resolve, reject);
          }
        });
        if (this.runId !== myRun) return false;
        return await new Promise<boolean>(resolve => {
          const src = this.playbackCtx!.createBufferSource();
          const gain = this.playbackCtx!.createGain();
          gain.gain.value = this.currentVolume;
          src.buffer = decoded;
          try { src.playbackRate.value = this.computeClientRateMultiplier(this.activeChunkAppliedSpeed); } catch {}
          src.connect(gain);
          gain.connect(this.playbackCtx!.destination);
          this.activeSource = src;
          this.activeGain = gain;
          src.onended = () => {
            if (this.activeSource === src) {
              this.activeSource = null;
              this.activeGain = null;
            }
            resolve(this.runId === myRun);
          };
          src.start(0);
        });
      } catch {
        // Fallback cleanly to HTMLAudioElement if decodeAudioData fails for a codec
      }
    }

    const fallbackHtmlOk = await this.playViaHtmlAudio(bytes, mimeType || 'audio/mpeg', myRun);
    if (fallbackHtmlOk || this.runId !== myRun) return fallbackHtmlOk;
    if (nativeBridge?.playBase64Audio) {
      return tryNative();
    }
    return false;
  }

  async speakNativeBrowser(
    text: string,
    rate = 1.0,
    opts: { duckMusic?: boolean; keepSessionAfter?: boolean } = {},
  ): Promise<boolean> {
    const myRun = this.runId;
    const nativeBridge = getNativeAudioBridge();
    if (nativeBridge?.speakSystemText) {
      this.usingNativePlayback = true;
      try {
        const ok = await nativeBridge.speakSystemText(text, rate, {
          duckMusic: opts.duckMusic !== false,
          keepSessionAfter: Boolean(opts.keepSessionAfter),
        });
        return Boolean(ok) && this.runId === myRun;
      } catch {
        return false;
      } finally {
        if (this.runId === myRun) this.usingNativePlayback = false;
      }
    }
    return new Promise<boolean>(resolve => {
      if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
        resolve(false);
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = /[\u4e00-\u9fa5]/.test(text) ? 'zh-CN' : 'en-US';
        u.rate = Math.max(0.6, Math.min(3.0, Number(rate) || 1.0));
        u.onend = () => resolve(this.runId === myRun);
        u.onerror = () => resolve(false);
        window.speechSynthesis.speak(u);
      } catch {
        resolve(false);
      }
    });
  }

  async speakChunksProgressive(
    chunks: string[],
    {
      useCloudTts,
      fetchTts,
      speechRate = 1.0,
      preferHtmlAudio = false,
      duckMusicMode = false,
      keepAudioSessionAfter = false,
      allowNativeFallback = false,
      onFirstLatency,
      onStateChange,
      onCloudTtsError,
    }: {
      useCloudTts: boolean;
      fetchTts: (
        text: string,
        signal: AbortSignal,
        liveSpeechRate: number,
      ) => Promise<{
        ok: boolean;
        audioBase64?: string;
        mimeType?: string;
        appliedSpeed?: number;
        useBrowserSpeech?: boolean;
        skippedEmpty?: boolean;
        error?: string;
        latencyMs?: number;
      }>;
      speechRate?: number;
      preferHtmlAudio?: boolean;
      duckMusicMode?: boolean;
      keepAudioSessionAfter?: boolean;
      allowNativeFallback?: boolean;
      onFirstLatency?: (ms: number) => void;
      onStateChange?: (playing: boolean) => void;
      onCloudTtsError?: (msg: string) => void;
    },
  ): Promise<void> {
    this.stop();
    this.setPlaybackRate(speechRate);
    const list = (chunks || [])
      .map(c => String(c || '').trim())
      .filter(c => Boolean(c) && /[\p{L}\p{N}]/u.test(c));
    if (list.length === 0) return;

    const myRun = this.runId;
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;
    this.playing = true;
    if (duckMusicMode) {
      setWalkAudioSessionMode('transient');
    }
    onStateChange?.(true);

    const isNonRetryableTtsError = (err: unknown): boolean =>
      /401|403|404|unauthorized|forbidden|invalid.{0,20}key|api.?key|未找到|余额|quota|insufficient|开通|permission/i.test(
        String(err || ''),
      );

    const fetchChunkWithRetry = async (text: string) => {
      const delays = [0, 450, 1000];
      let lastRes: any = { ok: false, error: 'TTS failed' };
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (this.runId !== myRun || ctrl.signal.aborted) {
          return { ok: false, aborted: true };
        }
        if (delays[attempt] > 0) {
          await new Promise(resolve => setTimeout(resolve, delays[attempt]));
          if (this.runId !== myRun || ctrl.signal.aborted) {
            return { ok: false, aborted: true };
          }
        }
        try {
          const r = await fetchTts(text, ctrl.signal, this.currentPlaybackRate);
          if (r?.skippedEmpty || (r?.ok && r.audioBase64) || r?.useBrowserSpeech) {
            return r;
          }
          lastRes = r || { ok: false };
          if (isNonRetryableTtsError(lastRes?.error)) {
            return lastRes;
          }
        } catch (err: any) {
          if (ctrl.signal.aborted || err?.name === 'AbortError') {
            return { ok: false, aborted: true };
          }
          lastRes = { ok: false, error: String(err?.message || 'network error') };
          if (isNonRetryableTtsError(lastRes.error)) {
            return lastRes;
          }
        }
      }
      return lastRes;
    };

    try {
      if (!useCloudTts) {
        await this.speakNativeBrowser(list.join(' '), this.currentPlaybackRate, {
          duckMusic: duckMusicMode,
          keepSessionAfter: keepAudioSessionAfter,
        });
        return;
      }

      let anyCloudPlayed = false;
      let lockedNativeFallback = false;
      let reportedCloudErr = false;

      // Pipeline prefetch: while chunk i plays, start synthesizing chunk i+1!
      let nextPromise: Promise<any> | null = fetchChunkWithRetry(list[0]);
      for (let i = 0; i < list.length; i += 1) {
        if (this.runId !== myRun) break;
        const chunkOptsBase = {
          duckMusic: duckMusicMode,
          keepSessionAfter: keepAudioSessionAfter || i + 1 < list.length,
        };
        if (lockedNativeFallback) {
          await this.speakNativeBrowser(list[i], this.currentPlaybackRate, chunkOptsBase);
          continue;
        }
        const res = await nextPromise;
        if (this.runId !== myRun || res?.aborted) break;

        if (i === 0 && typeof res?.latencyMs === 'number') {
          onFirstLatency?.(res.latencyMs);
        }

        if (res?.skippedEmpty) {
          nextPromise = i + 1 < list.length ? fetchChunkWithRetry(list[i + 1]) : null;
          continue;
        }

        const chunkOpts = {
          ...chunkOptsBase,
          appliedSpeed: Number(res?.appliedSpeed) > 0 ? Number(res.appliedSpeed) : 1.0,
          preferHtmlAudio: Boolean(preferHtmlAudio),
        };

        if (res?.ok && res.audioBase64) {
          nextPromise = i + 1 < list.length ? fetchChunkWithRetry(list[i + 1]) : null;
          const played = await this.playAudioBase64(res.audioBase64, res.mimeType || 'audio/mpeg', chunkOpts);
          if (played) {
            anyCloudPlayed = true;
          } else if (this.runId === myRun && !anyCloudPlayed && allowNativeFallback) {
            lockedNativeFallback = true;
            nextPromise = null;
            await this.speakNativeBrowser(list[i], this.currentPlaybackRate, chunkOpts);
          }
        } else if (this.runId === myRun) {
          // NEVER mix Apple machine voice mid-sentence into a cloud TTS stream!
          // Only fall back to native voice if chunk 0 failed completely AND caller explicitly enabled fallback;
          // once locked to native, keep remaining chunks native so voices never interleave.
          if (!anyCloudPlayed && allowNativeFallback) {
            lockedNativeFallback = true;
            nextPromise = null;
            await this.speakNativeBrowser(list[i], this.currentPlaybackRate, chunkOpts);
          } else {
            if (!reportedCloudErr) {
              reportedCloudErr = true;
              onCloudTtsError?.(String(res?.error || '云端语音合成暂时失败，已跳过该段'));
            }
            if (isNonRetryableTtsError(res?.error)) {
              nextPromise = null;
              break;
            }
            nextPromise = i + 1 < list.length ? fetchChunkWithRetry(list[i + 1]) : null;
          }
        }
      }
    } finally {
      if (this.runId === myRun) {
        this.playing = false;
        this.usingNativePlayback = false;
        this.activeChunkAppliedSpeed = 1.0;
        this.abortCtrl = null;
        if (duckMusicMode && !keepAudioSessionAfter) {
          setWalkAudioSessionMode('ambient');
        }
        onStateChange?.(false);
      }
    }
  }
}

export class WalkWakeLockManager {
  private sentinel: any = null;
  private wanted = false;
  private visHandler: (() => void) | null = null;

  isActive(): boolean {
    return Boolean(this.sentinel);
  }

  async enable(): Promise<boolean> {
    this.wanted = true;
    if (!this.visHandler && typeof document !== 'undefined') {
      this.visHandler = () => {
        if (this.wanted && document.visibilityState === 'visible') {
          void this._acquire();
        }
      };
      document.addEventListener('visibilitychange', this.visHandler);
    }
    return this._acquire();
  }

  private async _acquire(): Promise<boolean> {
    try {
      const wl = (navigator as any)?.wakeLock;
      if (!wl || typeof wl.request !== 'function') return false;
      this.sentinel = await wl.request('screen');
      this.sentinel?.addEventListener?.('release', () => {
        this.sentinel = null;
      });
      return true;
    } catch {
      this.sentinel = null;
      return false;
    }
  }

  async disable(): Promise<void> {
    this.wanted = false;
    if (this.visHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visHandler);
      this.visHandler = null;
    }
    if (this.sentinel) {
      try { await this.sentinel.release(); } catch {}
      this.sentinel = null;
    }
  }
}

export function bindWalkMediaSession(handlers: {
  onToggleListen: () => void;
  onNextBriefing: () => void;
  onStopSpeaking: () => void;
}): () => void {
  // Inside the native iOS shell, keep Lock Screen Now Playing owned by Apple Music / NetEase Music
  if (isNativeIosShell()) return () => {};
  const ms = typeof navigator !== 'undefined' ? (navigator as any).mediaSession : null;
  if (!ms || typeof ms.setActionHandler !== 'function') return () => {};
  try {
    if (typeof (window as any).MediaMetadata === 'function') {
      ms.metadata = new (window as any).MediaMetadata({
        title: 'PocketAgents 随行语音总管',
        artist: 'Walk Mode · AirPods Ready',
        album: 'Hands-Free AI Copilot',
      });
    }
    ms.setActionHandler('play', () => handlers.onToggleListen());
    ms.setActionHandler('pause', () => handlers.onStopSpeaking());
    ms.setActionHandler('nexttrack', () => handlers.onNextBriefing());
    ms.setActionHandler('previoustrack', () => handlers.onToggleListen());
  } catch {
    // unsupported media session action
  }
  return () => {
    try {
      ms.setActionHandler('play', null);
      ms.setActionHandler('pause', null);
      ms.setActionHandler('nexttrack', null);
      ms.setActionHandler('previoustrack', null);
    } catch {}
  };
}
