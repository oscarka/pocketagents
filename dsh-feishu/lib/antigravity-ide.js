/**
 * Antigravity IDE Integration — Compatibility Barrel
 *
 * Modularized under ./antigravity/:
 * - shared-utils.js       : ID/path/pbtxt/env helpers & shared runtime caches
 * - approval-and-tools.js : Pure user input, tool calls, artifact & approval/question parsers
 * - transcript-parser.js  : Pure JSONL transcript parser & truncated step hydrator
 * - state-hysteresis.js   : High-confidence ls-rpc hysteresis state protection
 * - hub-rpc.js            : Hub process discovery, Connect-RPC live summaries & model catalog
 * - session-loader.js     : Brain scanner, annotation reader & session loader
 * - actions.js            : Remote approve/deny/stop/prompt/new_session execution
 * - meta-and-plugins.js   : Pin/title sync & official agy plugin management
 * - revert.js             : Revert preview, code/chat rollback & ephemeral revert hub
 */
import { knownSubagentConvIds } from './antigravity/shared-utils.js'
import { isKnownLiveSubagentConvId } from './antigravity/hub-rpc.js'

export {
  AGY_IDE_PREFIX,
  isAntigravityIdeSessionId,
  toRawConversationId,
  inferWorkspaceFromPath,
  getDefaultAntigravityBrainDirs,
} from './antigravity/shared-utils.js'

export function isKnownAntigravitySubagentConvId(convId) {
  const cid = String(convId || '').trim()
  if (!cid) return false
  return knownSubagentConvIds.has(cid) || isKnownLiveSubagentConvId(cid)
}

export {
  parseAntigravityUserInput,
  buildArtifactDescriptor,
  normalizeAntigravityQuestions,
  extractLiveWaitingQuestionSpec,
  parseAntigravityToolCalls,
} from './antigravity/approval-and-tools.js'

export {
  isSubagentActivelyRunning,
  parseAntigravityTranscript,
} from './antigravity/transcript-parser.js'

export {
  applyStateHysteresis,
} from './antigravity/state-hysteresis.js'

export {
  compareTrajectoryCandidates,
  discoverAntigravityHubInstances,
  invalidateAntigravityModelCatalogCache,
  parseAgyModelsCliOutput,
  resolveAntigravityModelLabel,
  resolveAntigravityModelSlug,
  discoverAntigravityModelCatalog,
} from './antigravity/hub-rpc.js'

export {
  loadAntigravityIdeSessions,
} from './antigravity/session-loader.js'

export {
  executeAntigravityIdeAction,
} from './antigravity/actions.js'

export {
  setAntigravityConversationPinned,
  setAntigravityConversationTitle,
  invalidateAntigravityPluginsCache,
  discoverAntigravityPlugins,
  toggleAntigravityPlugin,
} from './antigravity/meta-and-plugins.js'

export {
  getDefaultAntigravityPluginsDir,
  isRemotePluginInstallDisabled,
  parseSafeGitHubRepoUrl,
  sanitizeBranchName,
  sanitizePluginDirName,
  walkAndAuditPluginTree,
  inspectPluginDirectory,
  clearPendingPluginPreviews,
  previewGitHubAntigravityPlugin,
  installGitHubAntigravityPlugin,
  uninstallUserAntigravityPlugin,
} from './antigravity/plugin-installer.js'

export {
  clearLocalAntigravityRevertCeilings,
  shutdownEphemeralRevertHub,
  previewAntigravityRevert,
  revertAntigravityToStep,
} from './antigravity/revert.js'
