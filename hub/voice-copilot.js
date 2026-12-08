/**
 * Voice Copilot Engine — Facade & Compatibility Barrel
 *
 * Modularized under ./voice/:
 * - audio-and-pin.js          : PCM/WAV codec, L0/L1/L2 risk, 3-digit spoken PIN challenge store
 * - approval-briefing.js      : Deterministic approval translator, anti-hallucination guard & slot resolution
 * - context-and-router.js     : Dynamic voice context, system prompt builder, prompt guard & native rule router
 * - provider-helpers.js       : HTTP timeout/error formatting, Gemini thinking config & draft credential helpers
 * - stt-and-brain-drivers.js  : Multi-provider STT & BYOK Brain LLM drivers
 * - tts-driver.js             : Multi-provider TTS synthesis driver
 * - action-executor.js        : Draft resolution & validated Hub action execution
 * - brain-turn.js             : Conversational voice turn orchestration
 * - briefing-and-device.js    : Proactive briefings & device-lite approval summarization
 * - health-and-models.js      : Credential testing, live model discovery & pipeline health check
 */
import { VoiceNewTaskDraftManager } from './voice-harness.js'
import { VoicePinChallengeStore } from './voice/audio-and-pin.js'
import { FOCUS_APPROVAL_TTL_MS } from './voice/approval-briefing.js'
import { providerHelperMethods } from './voice/provider-helpers.js'
import { sttAndBrainDriverMethods } from './voice/stt-and-brain-drivers.js'
import { ttsDriverMethods } from './voice/tts-driver.js'
import { actionExecutorMethods } from './voice/action-executor.js'
import { brainTurnMethods } from './voice/brain-turn.js'
import { briefingAndDeviceMethods } from './voice/briefing-and-device.js'
import { healthAndModelMethods } from './voice/health-and-models.js'

export {
  resolveVoiceLang,
  encodePcm16ToWav,
  resamplePcm16Mono,
  classifyApprovalRisk,
  extractSpokenPin,
  generateSafe3DigitPin,
  formatPinForSpeech,
  VoicePinChallengeStore,
  splitIntoProgressiveTtsChunks,
} from './voice/audio-and-pin.js'

export {
  extractSpokenSlotNumber,
  extractSpokenOptionIndex,
  sanitizeTextForVoiceBriefing,
  computeDenyOptionIndex,
  detectApprovalCommandEffects,
  translateApprovalDeterministic,
  validateHumanApprovalExplanation,
  formatApprovalBriefingSpeech,
  buildAmbiguousApprovalsReply,
  resolveApprovalTarget,
} from './voice/approval-briefing.js'

export {
  buildDynamicVoiceContext,
  buildCompactVoiceContextForPrompt,
  buildVoiceSystemPrompt,
  extractFaithfulSpokenInstruction,
  guardVoiceActionPrompt,
  runNativeRuleRouter,
  tryDeterministicByokFastPath,
} from './voice/context-and-router.js'

export { buildGeminiThinkingConfig } from './voice/provider-helpers.js'

export class VoiceCopilotEngine {
  constructor({
    hub,
    vault,
    fetchImpl = globalThis.fetch,
    connectWs = null,
    now = () => Date.now(),
  } = {}) {
    this.hub = hub
    this.vault = vault
    this.fetch = fetchImpl
    this.connectWs = connectWs
    this.now = now
    this.pinStore = new VoicePinChallengeStore({ now })
    this.draftManager = new VoiceNewTaskDraftManager({ now })
    this.turnHistory = new Map() // voiceSessionId -> recent messages
    this.focusedApprovals = new Map() // voiceSessionId -> { hostId, code, slot, announcedAt }
    this.approvalExplanationCache = new Map() // key -> { summary, explainedByBrain, at }
    this.ttsAudioCache = new Map() // cacheKey -> { at, payload } (bounded short-phrase LRU)
  }

  getActiveDraft(voiceSessionId = 'default') {
    const d = this.draftManager.getActive(voiceSessionId)
    return d ? this.draftManager.toPublicCard(d) : null
  }


  setFocusedApproval(voiceSessionId = 'default', approval = null) {
    const sid = String(voiceSessionId || 'default')
    if (!approval || !approval.code) {
      this.focusedApprovals.delete(sid)
      return null
    }
    const entry = {
      hostId: String(approval.hostId || ''),
      code: String(approval.code || '').trim().toUpperCase(),
      slot: Number(approval.slot) || 1,
      announcedAt: this.now(),
    }
    this.focusedApprovals.set(sid, entry)
    while (this.focusedApprovals.size > 50) {
      const oldest = this.focusedApprovals.keys().next().value
      this.focusedApprovals.delete(oldest)
    }
    return entry
  }

  getFreshFocusedApproval(voiceSessionId = 'default', clientHint = null) {
    const sid = String(voiceSessionId || 'default')
    const now = this.now()
    const stored = this.focusedApprovals.get(sid) || null
    if (stored && now - stored.announcedAt <= FOCUS_APPROVAL_TTL_MS) {
      return stored
    }
    if (clientHint && clientHint.code) {
      const announcedAt = Number(clientHint.announcedAt) || now
      if (now - announcedAt <= FOCUS_APPROVAL_TTL_MS) {
        return {
          hostId: String(clientHint.hostId || ''),
          code: String(clientHint.code || '').trim().toUpperCase(),
          slot: Number(clientHint.slot) || 0,
          announcedAt,
        }
      }
    }
    return null
  }

  getActivePinChallenge(voiceSessionId = 'default') {
    return this.pinStore.getActive(voiceSessionId)
  }

  _resolveEffectiveProfile(profileId = '', stageOverrides = null) {
    const base = this.vault.getProfileById(profileId)
    if (!stageOverrides || typeof stageOverrides !== 'object') return base
    return {
      ...base,
      stt: { ...base.stt, ...(stageOverrides.stt || {}) },
      brain: { ...base.brain, ...(stageOverrides.brain || {}) },
      tts: { ...base.tts, ...(stageOverrides.tts || {}) },
    }
  }

}

Object.assign(
  VoiceCopilotEngine.prototype,
  providerHelperMethods,
  sttAndBrainDriverMethods,
  ttsDriverMethods,
  actionExecutorMethods,
  brainTurnMethods,
  briefingAndDeviceMethods,
  healthAndModelMethods,
)
