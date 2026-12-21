import test from 'node:test'
import assert from 'node:assert/strict'

import * as barrel from '../lib/antigravity-ide.js'
import {
  AGY_IDE_PREFIX,
  buildCleanAgentApiEnv,
  decodePbtxtQuotedString,
  encodePbtxtQuotedString,
  inferWorkspaceFromPath,
  isAntigravityIdeSessionId,
  isSafeAntigravityConvId,
  isTrustedAgyBinPath,
  toRawConversationId,
} from '../lib/antigravity/shared-utils.js'
import {
  buildArtifactDescriptor,
  buildPendingApprovalFromWaitingStep,
  formatAntigravityQuestionReplyText,
  normalizeAntigravityQuestions,
  parseAntigravityUserInput,
} from '../lib/antigravity/approval-and-tools.js'
import { applyStateHysteresis } from '../lib/antigravity/state-hysteresis.js'
import {
  compareTrajectoryCandidates,
  parseAgyModelsCliOutput,
  resolveAntigravityModelLabel,
  resolveAntigravityModelSlug,
} from '../lib/antigravity/hub-rpc.js'

test('Wave 6 shared-utils: convId safety, trusted bin paths, pbtxt UTF-8 codec, workspace inference & clean env', () => {
  assert.equal(isAntigravityIdeSessionId(`${AGY_IDE_PREFIX}abc-123`), true)
  assert.equal(toRawConversationId(`${AGY_IDE_PREFIX}abc-123`), 'abc-123')
  assert.equal(isSafeAntigravityConvId('fcba452e-076a-4750-998f-0c357e11b7ad'), true)
  assert.equal(isSafeAntigravityConvId('../etc/passwd'), false)
  assert.equal(isSafeAntigravityConvId('bad id with spaces'), false)

  assert.equal(isTrustedAgyBinPath('/Users/alice/.gemini/bin/agy', '/Users/alice'), true)
  assert.equal(isTrustedAgyBinPath('/Applications/Antigravity.app/Contents/MacOS/agy', '/Users/alice'), true)
  assert.equal(isTrustedAgyBinPath('/tmp/evil/agy', '/Users/alice'), false)
  assert.equal(isTrustedAgyBinPath('/Users/alice/.gemini/../tmp/agy', '/Users/alice'), false)

  const title = '置顶同步 "v0.9.56" \\ 修复'
  const encoded = encodePbtxtQuotedString(title)
  assert.equal(decodePbtxtQuotedString(encoded), title)
  assert.equal(decodePbtxtQuotedString('\\344\\270\\255\\346\\226\\207'), '中文')

  const wsRepo = inferWorkspaceFromPath('/Users/alice/pocketagents/hub/server.js')
  assert.equal(wsRepo?.project, 'pocketagents')
  const wsPlay = inferWorkspaceFromPath('/Users/alice/.gemini/antigravity/playground/solar-orbit/index.ts')
  assert.equal(wsPlay?.project, 'solar-orbit')
  assert.equal(inferWorkspaceFromPath('/Users/alice/.gemini/antigravity/brain/conv-1/task.md'), null)

  const prevHubToken = process.env.HUB_TOKEN
  const prevFeishu = process.env.FEISHU_APP_SECRET
  try {
    process.env.HUB_TOKEN = 'secret-token'
    process.env.FEISHU_APP_SECRET = 'secret-feishu'
    const env = buildCleanAgentApiEnv({ address: '127.0.0.1:49999', csrfToken: 'csrf-xyz' })
    assert.equal(env.HUB_TOKEN, undefined)
    assert.equal(env.FEISHU_APP_SECRET, undefined)
    assert.equal(env.ANTIGRAVITY_LS_ADDRESS, '127.0.0.1:49999')
    assert.equal(env.ANTIGRAVITY_CSRF_TOKEN, 'csrf-xyz')
    assert.match(env.LANG, /utf-?8/i)
  } finally {
    if (prevHubToken === undefined) delete process.env.HUB_TOKEN
    else process.env.HUB_TOKEN = prevHubToken
    if (prevFeishu === undefined) delete process.env.FEISHU_APP_SECRET
    else process.env.FEISHU_APP_SECRET = prevFeishu
  }
})

test('Wave 6 approval-and-tools: pure approval builder, question normalization, user input & artifact descriptors', () => {
  const qs = normalizeAntigravityQuestions(JSON.stringify([
    { question: 'Choose strategy?', options: ['Fast', 'Safe'] },
  ]))
  assert.equal(qs.length, 1)
  assert.equal(qs[0].id, 'q_1')
  assert.deepEqual(qs[0].options.map(o => o.label), ['Fast', 'Safe'])
  assert.equal(formatAntigravityQuestionReplyText(qs, { q_1: 'Safe' }), 'Choose strategy?：Safe')

  const runCmdApproval = buildPendingApprovalFromWaitingStep({
    stepIndex: 7,
    step: {
      requestedInteraction: {
        runCommand: { proposedCommandLine: 'npm test' },
      },
    },
  }, { targetConvId: 'conv-1', now: 1_700_000_000_000 })
  assert.equal(runCmdApproval.harness, 'antigravity-ide')
  assert.equal(runCmdApproval.commandLine, 'npm test')
  assert.equal(runCmdApproval.stepIndex, 7)
  assert.equal(runCmdApproval.options.length, 4)

  // Parallel MCP tool waiting step without suggestedPersistPattern MUST still expose Always-allow options
  const mcpApproval = buildPendingApprovalFromWaitingStep({
    stepIndex: 12,
    step: {
      requestedInteraction: {
        permission: {
          resource: {
            action: 'mcp',
            target: 'tapnow_api/create_video',
          },
        },
      },
    },
  }, { targetConvId: 'conv-mcp', now: 1_700_000_000_000 })
  assert.equal(mcpApproval.commandLine, 'tapnow_api/create_video')
  assert.equal(mcpApproval.promptTitle, 'Allow MCP tool execution?')
  assert.equal(mcpApproval.options.length, 4)
  assert.match(mcpApproval.options[1].label, /always allow 'tapnow_api\/create_video' in this conversation/i)
  assert.match(mcpApproval.options[2].label, /always allow 'tapnow_api\/create_video'$/i)

  // Parallel tool batch where an earlier tool already wrote GENERIC output after PLANNER_RESPONSE
  const parallelLines = [
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>Generate video</USER_REQUEST>' }),
    JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      tool_calls: [
        { name: 'read_file', args: { Path: '/tmp/get_production_result.json' } },
        { name: 'call_mcp_tool', args: { ServerName: 'tapnow_api', ToolName: 'create_video' } },
      ],
    }),
    JSON.stringify({ step_index: 2, type: 'GENERIC', content: '{"ok":true}' }),
  ].join('\n')
  const parsedParallelMcp = barrel.parseAntigravityTranscript(parallelLines, {
    conversationId: 'conv-mcp-parallel',
    mtimeMs: Date.now(),
    hasLiveSummary: true,
    liveWaitingSteps: [
      {
        stepIndex: 3,
        step: {
          status: 'CORTEX_STEP_STATUS_WAITING',
          requestedInteraction: {
            permission: {
              resource: {
                action: 'mcp',
                target: 'tapnow_api/create_video',
              },
            },
          },
        },
      },
    ],
  })
  assert.ok(parsedParallelMcp.pendingApproval)
  assert.equal(parsedParallelMcp.pendingApproval.commandLine, 'tapnow_api/create_video')
  assert.equal(parsedParallelMcp.pendingApproval.options.length, 4)
  assert.match(parsedParallelMcp.pendingApproval.options[1].label, /always allow 'tapnow_api\/create_video'/i)

  const parsedUser = parseAntigravityUserInput('<USER_REQUEST>\n帮我拆 Wave 6\n</USER_REQUEST>')
  assert.equal(parsedUser.userText, '帮我拆 Wave 6')

  const desc = buildArtifactDescriptor('/Users/alice/.gemini/antigravity/brain/conv-1/implementation_plan.md')
  assert.equal(desc?.kind, 'plan')
  assert.equal(desc?.name, 'implementation_plan.md')
})

test('Wave 6 state-hysteresis: protects active ls-rpc state & pin on transient dropout and expires after window', () => {
  const cache = new Map()
  const t0 = 1_700_000_000_000
  const live = {
    id: 'agy-ide:c1',
    status: 'running',
    turnState: 'running',
    pinned: true,
    hasLiveSummary: true,
    stateMeta: { source: 'ls-rpc', confidence: 'high', observedAt: t0 },
    transcript: [{ role: 'user', text: 'go' }],
    lastStepIndex: 3,
  }
  applyStateHysteresis(live, cache, t0, 5000)

  const transientDrop = {
    id: 'agy-ide:c1',
    status: 'idle',
    turnState: 'idle',
    pinned: false,
    hasLiveSummary: false,
    stateMeta: { source: 'jsonl-tail', confidence: 'medium', observedAt: t0 + 2000 },
    transcript: [{ role: 'user', text: 'go' }],
    lastStepIndex: 3,
  }
  const guarded = applyStateHysteresis(transientDrop, cache, t0 + 2000, 5000)
  assert.equal(guarded.status, 'running')
  assert.equal(guarded.pinned, true)
  assert.equal(guarded.stateMeta.hysteresisProtected, true)

  const expired = applyStateHysteresis(transientDrop, cache, t0 + 8000, 5000)
  assert.equal(expired.status, 'idle')
  assert.equal(expired.pinned, false)
})

test('Wave 6 hub-rpc & compatibility barrel: candidate ranking, agy models parsing & 31-export contract', () => {
  const active = { sum: { status: 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: '2026-12-01T10:00:00Z' } }
  const idleNewer = { sum: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: '2026-12-01T10:05:00Z' } }
  assert.ok(compareTrajectoryCandidates(active, idleNewer) > 0)

  const parsedModels = parseAgyModelsCliOutput('\r\x1b[32mgemini-4-neon-high   Gemini 4 Neon (High)\x1b[0m\nUsage: agy models\n')
  assert.equal(parsedModels.length, 1)
  assert.equal(parsedModels[0].value, 'MODEL_PLACEHOLDER_M532')
  assert.equal(resolveAntigravityModelLabel('MODEL_PLACEHOLDER_M532'), 'Gemini 4 Neon (High)')
  assert.equal(resolveAntigravityModelSlug('MODEL_PLACEHOLDER_M532'), 'gemini-4-neon-high')

  const expectedExports = [
    'AGY_IDE_PREFIX',
    'applyStateHysteresis',
    'buildArtifactDescriptor',
    'clearLocalAntigravityRevertCeilings',
    'compareTrajectoryCandidates',
    'discoverAntigravityHubInstances',
    'discoverAntigravityModelCatalog',
    'discoverAntigravityPlugins',
    'executeAntigravityIdeAction',
    'extractLiveWaitingQuestionSpec',
    'getDefaultAntigravityBrainDirs',
    'inferWorkspaceFromPath',
    'invalidateAntigravityModelCatalogCache',
    'invalidateAntigravityPluginsCache',
    'isAntigravityIdeSessionId',
    'isSubagentActivelyRunning',
    'loadAntigravityIdeSessions',
    'normalizeAntigravityQuestions',
    'parseAgyModelsCliOutput',
    'parseAntigravityToolCalls',
    'parseAntigravityTranscript',
    'parseAntigravityUserInput',
    'previewAntigravityRevert',
    'resolveAntigravityModelLabel',
    'resolveAntigravityModelSlug',
    'revertAntigravityToStep',
    'setAntigravityConversationPinned',
    'setAntigravityConversationTitle',
    'shutdownEphemeralRevertHub',
    'toRawConversationId',
    'toggleAntigravityPlugin',
  ]
  for (const name of expectedExports) {
    assert.notEqual(barrel[name], undefined, `Missing barrel export: ${name}`)
  }
})
