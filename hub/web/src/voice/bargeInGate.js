// Re-export shared server/client barge-in gate from `hub/voice-bargein-gate.js`
// so `deploy-vm.sh` (`hub/*.js`) and Vite frontend bundle share one single source of truth.
export { evaluateBargeInUtterance, evaluateStreamingBargeIn } from '../../../voice-bargein-gate.js'
