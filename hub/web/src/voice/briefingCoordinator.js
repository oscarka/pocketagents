// Re-export shared server/client intelligent briefing coordinator from `hub/voice-briefing-coordinator.js`
// so `deploy-vm.sh` (`hub/*.js`) and Vite frontend bundle share one single source of truth.
export {
  VoiceBriefingCoordinator,
  formatTriagePrompt,
  normalizeVoiceLang,
  parseTriageDecision,
} from '../../../voice-briefing-coordinator.js'
