// Pure on-device adaptive voice-activity wake detector used during Zero-Traffic Local Standby.
// Keeps cloud WebSocket & ASR billing at 0 bytes/sec after idle timeout while monitoring the
// already-warm local microphone and preserving a 1.6s circular PCM pre-roll so speaking again
// reconnects in ~1s with zero clipped first syllables, while rejecting steady noise & brief knocks.

export const LOCAL_STANDBY_PREROLL_FRAMES = 16 // ~1.6s @ 100ms per frame

export class LocalVoiceWakeDetector {
  constructor() {
    this.noiseFloor = 0.01
    this.warmupFrames = 0
    this.speechStreak = 0
    this.peakStreakRms = 0
    this.cooldownUntil = 0
  }

  reset(cooldownMs = 0, now = Date.now()) {
    this.noiseFloor = 0.01
    this.warmupFrames = 0
    this.speechStreak = 0
    this.peakStreakRms = 0
    this.cooldownUntil = cooldownMs > 0 ? now + cooldownMs : 0
  }

  pushPcm16(pcmBuf, now = Date.now()) {
    const samples = pcmBuf instanceof Int16Array ? pcmBuf : new Int16Array(pcmBuf || new ArrayBuffer(0))
    let sumSq = 0
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i] / 32768
      sumSq += s * s
    }
    const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0

    if (this.cooldownUntil > 0 && now < this.cooldownUntil) {
      const thr = Math.min(0.18, Math.max(0.018, this.noiseFloor * 2.6 + 0.012))
      return { rms, noiseFloor: this.noiseFloor, threshold: thr, speechStreak: 0, shouldWake: false }
    }

    // First 3 frames (~300ms): seed ambient noise floor without waking on residual audio tail
    if (this.warmupFrames < 3) {
      this.warmupFrames += 1
      const clamped = Math.min(0.08, Math.max(0.003, rms))
      this.noiseFloor = this.warmupFrames === 1 ? clamped : this.noiseFloor * 0.6 + clamped * 0.4
      const thr = Math.min(0.18, Math.max(0.018, this.noiseFloor * 2.6 + 0.012))
      return { rms, noiseFloor: this.noiseFloor, threshold: thr, speechStreak: 0, shouldWake: false }
    }

    const threshold = Math.min(0.18, Math.max(0.018, this.noiseFloor * 2.6 + 0.012))
    if (rms >= threshold) {
      this.speechStreak += 1
      if (rms > this.peakStreakRms) this.peakStreakRms = rms
    } else {
      // Track steady ambient noise floor only when below active speech threshold
      this.noiseFloor = rms < this.noiseFloor
        ? this.noiseFloor * 0.78 + rms * 0.22
        : Math.min(0.10, this.noiseFloor * 0.96 + rms * 0.04)
      // Tolerate a single brief inter-syllable dip, reset cleanly on >=2 quiet frames
      if (this.speechStreak > 0) {
        this.speechStreak = Math.max(0, this.speechStreak - 0.6)
        if (this.speechStreak < 0.5) {
          this.speechStreak = 0
          this.peakStreakRms = 0
        }
      }
    }

    // Wake on >=400ms sustained speech (4 frames) OR >=300ms strong direct speech
    const shouldWake =
      this.speechStreak >= 4
      || (this.speechStreak >= 3 && this.peakStreakRms >= threshold * 1.8)
    if (shouldWake) {
      this.speechStreak = 0
      this.peakStreakRms = 0
    }
    return { rms, noiseFloor: this.noiseFloor, threshold, speechStreak: this.speechStreak, shouldWake }
  }
}
