/**
 * Express-free HTTP route handler for PocketAgents Native Relay APIs (/api/relay/*).
 * Strictly invoked behind Hub's Owner/Admin authentication gate in hub/server.js.
 */
import {
  answerBlackboardQuestion,
  buildBlackboardSecretaryBrief,
  executeSecretaryDecision,
} from './relay-secretary.js'

export async function handleRelayApiRequest({ method, pathname, urlObj, body = {}, relayEngine, voiceCopilot = null, hub = null }) {
  if (!relayEngine) {
    return { status: 503, json: { ok: false, error: 'Native relay engine not initialized' } }
  }

  const queryLang = urlObj?.searchParams?.get('lang') || body?.lang || 'zh'

  // Super-Agent Blackboard Secretary endpoints (strictly behind Admin HUB_TOKEN)
  if (method === 'GET' && pathname === '/api/relay/secretary/brief') {
    const relayId = urlObj?.searchParams?.get('relayId') || ''
    return {
      status: 200,
      json: buildBlackboardSecretaryBrief(relayEngine, { relayId, lang: queryLang }),
    }
  }
  if (method === 'POST' && pathname === '/api/relay/secretary/ask') {
    const out = await answerBlackboardQuestion({
      relayEngine,
      relayId: body?.relayId || '',
      question: body?.question || body?.text || '',
      voiceCopilot,
      profileId: body?.profileId || '',
      lang: body?.lang || queryLang || 'zh',
    })
    return { status: out?.ok ? 200 : 400, json: out }
  }
  if (method === 'POST' && pathname === '/api/relay/secretary/decide') {
    const out = await executeSecretaryDecision({
      relayEngine,
      hub: hub || relayEngine.hub,
      relayId: body?.relayId || '',
      action: body?.action || '',
      side: body?.side || '',
      note: body?.note || '',
      extraRounds: body?.extraRounds,
      confirmMerge: body?.confirmMerge === true,
      approvalHostId: body?.approvalHostId || '',
      approvalCode: body?.approvalCode || '',
      approvalAgentId: body?.approvalAgentId || '',
      answers: body?.answers || null,
      questions: body?.questions || null,
      optionIndex: body?.optionIndex,
      optionLabel: body?.optionLabel || '',
      lang: body?.lang || queryLang || 'zh',
      source: body?.source || 'secretary_ui',
    })
    return { status: out?.ok ? 200 : 400, json: out }
  }

  if (method === 'GET' && pathname === '/api/relay/pair-plan') {
    const plan = await relayEngine.recommendPairingWithGitCheck({
      builderHostId: urlObj.searchParams.get('builderHostId') || '',
      cwd: urlObj.searchParams.get('cwd') || '',
      project: urlObj.searchParams.get('project') || '',
      harness: urlObj.searchParams.get('harness') || 'antigravity-ide',
    })
    return { status: 200, json: plan }
  }

  if (method === 'GET' && pathname === '/api/relay/tasks') {
    return {
      status: 200,
      json: { ok: true, relays: relayEngine.listRelaysForState({ lang: queryLang }) },
    }
  }

  if (method === 'POST' && pathname === '/api/relay/tasks') {
    const out = await relayEngine.startRelay(body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }

  const taskMatch = /^\/api\/relay\/tasks\/([^/]+)(?:\/([a-z-]+))?$/.exec(pathname)
  if (!taskMatch) {
    return { status: 404, json: { ok: false, error: `Unknown relay endpoint: ${method} ${pathname}` } }
  }

  const relayId = decodeURIComponent(taskMatch[1])
  const subAction = taskMatch[2] || ''

  if (method === 'GET' && !subAction) {
    const detail = relayEngine.getRelayDetail(relayId, { lang: queryLang })
    if (!detail) return { status: 404, json: { ok: false, error: '找不到该双机闭环任务' } }
    return { status: 200, json: { ok: true, relay: detail } }
  }

  if (method === 'GET' && subAction === 'diagnostics') {
    const diag = relayEngine.getRelayDiagnostics(relayId)
    if (!diag) return { status: 404, json: { ok: false, error: '找不到该双机闭环任务' } }
    return { status: 200, json: { ok: true, diagnostics: diag } }
  }

  if (method !== 'POST') {
    return { status: 405, json: { ok: false, error: 'Method not allowed' } }
  }

  if (subAction === 'confirm-scope') {
    const out = await relayEngine.confirmScope(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }
  if (subAction === 'intervene') {
    const out = await relayEngine.intervene(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }
  if (subAction === 'extend') {
    const out = await relayEngine.extend(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }
  if (subAction === 'pause') {
    const out = relayEngine.pauseRelay(relayId, body?.reason)
    return { status: out.ok ? 200 : 404, json: out }
  }
  if (subAction === 'resume') {
    const out = await relayEngine.resumeRelay(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }
  if (subAction === 'resolve-dispute') {
    const out = await relayEngine.resolveDispute(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }
  if (subAction === 'settle') {
    const out = await relayEngine.settleRelay(relayId, body || {})
    return { status: out.ok ? 200 : 400, json: out }
  }

  return { status: 404, json: { ok: false, error: `Unknown relay action: ${subAction}` } }
}
