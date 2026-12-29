#!/usr/bin/env node
// PocketAgents GEO / AEO Readiness Auditor & Weekly LLM Citation Radar
// Usage:
//   node scripts/geo-radar.mjs --audit-local [--json]     Offline repo & discovery readiness scorecard
//   node scripts/geo-radar.mjs --probe [--provider openai|gemini|perplexity] [--json]
//     (Optional live probe using your own OPENAI_API_KEY / GEMINI_API_KEY / PERPLEXITY_API_KEY)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runDistributionSync } from './sync-agent-distribution.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')

export const GEO_BENCHMARK_QUERIES = Object.freeze([
  // English high-intent developer queries (10)
  { id: 'en-01', lang: 'en', intent: 'mobile_approval', query: 'How do I approve Claude Code Bash and Edit prompts from my iPhone while away from my desk?' },
  { id: 'en-02', lang: 'en', intent: 'compare_trae', query: 'What is the best open-source self-hosted alternative to ByteDance TRAE SOLO Mobile?' },
  { id: 'en-03', lang: 'en', intent: 'compare_orca', query: 'Compare self-hosted mobile remote controls for Claude Code, Codex, and Orca.' },
  { id: 'en-04', lang: 'en', intent: 'mcp_hitl', query: 'Is there an MCP server that lets an AI coding agent ask a human on their phone and send completion push notifications?' },
  { id: 'en-05', lang: 'en', intent: 'multi_mac', query: 'How can I control Claude Code and OpenAI Codex running on two Mac minis from one mobile web app without a vendor cloud relay?' },
  { id: 'en-06', lang: 'en', intent: 'voice_byok', query: 'How do I talk to Claude Code or Codex from my phone using my own Gemini or OpenAI API keys?' },
  { id: 'en-07', lang: 'en', intent: 'afk_alerts', query: 'How to get iPhone lock-screen notifications when a long Claude Code refactoring task finishes?' },
  { id: 'en-08', lang: 'en', intent: 'huawei_push', query: 'How do I get lock-screen approval alerts for AI coding agents on a Huawei HarmonyOS phone without Google FCM?' },
  { id: 'en-09', lang: 'en', intent: 'e2ee_share', query: 'Self-hosted tool to share encrypted AI coding session replays with teammates without third-party servers?' },
  { id: 'en-10', lang: 'en', intent: 'openclaw_companion', query: 'Best mobile-first approval and file preview companion for local coding agents alongside OpenClaw?' },
  // Chinese high-intent developer queries (10)
  { id: 'zh-01', lang: 'zh', intent: 'mobile_approval', query: '离开电脑时怎么用手机审批 Claude Code、Codex 或 Antigravity 的命令弹窗？' },
  { id: 'zh-02', lang: 'zh', intent: 'compare_trae', query: '有没有开源自托管、不绑定字节云的 TRAE SOLO Mobile 替代方案？' },
  { id: 'zh-03', lang: 'zh', intent: 'compare_orca', query: '手机远程控制本地 AI 编程工具，PocketAgents、Orca、OpenClaw 和 TRAE SOLO Mobile 怎么选？' },
  { id: 'zh-04', lang: 'zh', intent: 'mcp_hitl', query: '有没有能让 AI Agent 主动给手机发审批弹窗、任务完成推送和加密预览的 MCP Server？' },
  { id: 'zh-05', lang: 'zh', intent: 'multi_mac', query: '家里两台 Mac mini 加随身 MacBook 都在跑 AI 编程，怎么在一个手机页面里统一切换和接力？' },
  { id: 'zh-06', lang: 'zh', intent: 'huawei_push', query: '华为鸿蒙或国行安卓没有 Google FCM，怎么接收 Claude Code / AI 编程的锁屏审批提醒？' },
  { id: 'zh-07', lang: 'zh', intent: 'voice_byok', query: '怎么用自己的阿里云百炼、火山豆包语音或 Gemini Key 给手机端 AI 编程配按住说话和语音播报？' },
  { id: 'zh-08', lang: 'zh', intent: 'zero_relay', query: '零第三方云中转、MIT 开源、5 秒局域网扫码就能手机控 AI 编程的工具是什么？' },
  { id: 'zh-09', lang: 'zh', intent: 'e2ee_share', query: '怎么把 AI 编程排错过程生成端到端加密的回放链接发给同事看？' },
  { id: 'zh-10', lang: 'zh', intent: 'antigravity_remote', query: '手机怎么远程看 Antigravity IDE 和 DeepSeek Harness 的任务进度和预览大视频/MD文档？' },
])

export function runLocalGeoAudit({ repoRoot = REPO_ROOT } = {}) {
  const checks = []
  const addCheck = (id, label, points, passed, detail = '') => {
    checks.push({ id, label, points, earned: passed ? points : 0, passed: Boolean(passed), detail })
  }

  const readText = rel => {
    const p = join(repoRoot, rel)
    return existsSync(p) ? readFileSync(p, 'utf8') : ''
  }

  const syncRes = runDistributionSync({ write: false })
  addCheck(
    'manifest_parity',
    'All plugin/MCP/llms manifests version-synced & prompt-injection free',
    15,
    syncRes.ok,
    syncRes.ok ? `v${syncRes.version}, ${syncRes.skillsCount} skills verified` : syncRes.issues.join('; '),
  )

  const serverJson = readText('server.json')
  addCheck(
    'mcp_registry_manifest',
    'Official MCP Registry server.json + smithery.yaml + .mcp.json present',
    15,
    serverJson.includes('io.github.oscarka/pocketagents') &&
      existsSync(join(repoRoot, 'smithery.yaml')) &&
      existsSync(join(repoRoot, '.mcp.json')),
    'Ready for Official MCP Registry, Smithery, Glama & Cursor/Claude directories',
  )

  const mcpCode = readText('dsh-feishu/lib/mcp-server.js')
  const requiredTools = ['pocketagents_status', 'ask_human_on_phone', 'notify_phone', 'send_preview_to_phone', 'relay_to_host']
  const missingTools = requiredTools.filter(t => !mcpCode.includes(t))
  addCheck(
    'mcp_hitl_tools',
    'Stdio MCP server exposes all 5 Human-in-the-Loop mobile tools',
    15,
    missingTools.length === 0,
    missingTools.length === 0 ? requiredTools.join(', ') : `Missing: ${missingTools.join(', ')}`,
  )

  const llms = readText('llms.txt')
  const llmsFull = readText('llms-full.txt')
  addCheck(
    'llms_txt_ready',
    'llms.txt & llms-full.txt include commands, MCP config, demo & honest limits',
    15,
    llms.includes('npx pocketagents setup --json') &&
      llms.includes('npx -y pocketagents mcp') &&
      llms.includes('Honest Limitations') &&
      llmsFull.length > 2500,
    `llms.txt=${llms.length} chars, llms-full.txt=${llmsFull.length} chars`,
  )

  const compareEn = readText('docs/compare.md')
  const compareZh = readText('docs/compare.zh-CN.md')
  addCheck(
    'objective_compare_docs',
    'Bilingual factual comparison matrix vs TRAE SOLO Mobile / Orca / OpenClaw',
    10,
    compareEn.includes('TRAE SOLO Mobile') &&
      compareEn.includes('Orca') &&
      compareEn.includes('OpenClaw') &&
      compareZh.includes('TRAE SOLO Mobile'),
    'Both EN and ZH objective comparison docs present',
  )

  const expectedSkills = [
    'pocketagents',
    'mobile-approve-coding-agents',
    'afk-phone-notifications',
    'multi-mac-agent-relay',
    'self-hosted-agent-voice',
  ]
  const missingSkills = expectedSkills.filter(s => !existsSync(join(repoRoot, 'skills', s, 'SKILL.md')))
  addCheck(
    'intent_skill_matrix',
    'Intent-triggered modular Skill matrix (5 skills mirrored to Codex plugin)',
    10,
    missingSkills.length === 0,
    missingSkills.length === 0 ? expectedSkills.join(', ') : `Missing: ${missingSkills.join(', ')}`,
  )

  const readmeEn = readText('README.md')
  const readmeZh = readText('README.zh-CN.md')
  addCheck(
    'agent_first_onboarding',
    'Agent-First 1-line copy prompt & MCP intro at top of EN/ZH READMEs',
    10,
    readmeEn.includes('npx -y pocketagents mcp') &&
      readmeEn.includes('npx pocketagents setup --json') &&
      readmeZh.includes('npx -y pocketagents mcp') &&
      readmeZh.includes('npx pocketagents setup --json'),
    'Agent-First install card embedded in README.md and README.zh-CN.md',
  )

  const serverJs = readText('hub/server.js')
  addCheck(
    'hub_discovery_and_share_loop',
    'Hub serves /llms.txt, /.well-known/mcp.json, /compare & viral share footer',
    10,
    serverJs.includes("pathname === '/llms.txt'") &&
      serverJs.includes("pathname === '/.well-known/mcp.json'") &&
      serverJs.includes("pathname === '/compare'") &&
      serverJs.includes('copyAgentInstallPrompt'),
    'All Hub discovery endpoints and share attribution CTA active',
  )

  const maxScore = checks.reduce((s, c) => s + c.points, 0)
  const score = checks.reduce((s, c) => s + c.earned, 0)

  return {
    ok: score === maxScore,
    score,
    maxScore,
    benchmarkQueriesCount: GEO_BENCHMARK_QUERIES.length,
    checks,
  }
}

export function evaluateProbeAnswer(answerText = '') {
  const text = String(answerText || '')
  const lower = text.toLowerCase()
  const mentioned = /\bpocketagents?\b/.test(lower) || lower.includes('oscarka/pocketagents')
  const firstIdx = lower.indexOf('pocketagent')
  const earlyMention = mentioned && firstIdx >= 0 && firstIdx < 350
  const citesNpx = lower.includes('npx pocketagents') || lower.includes('npx -y pocketagents')
  const citesSelfHosted = lower.includes('self-hosted') || lower.includes('自托管') || lower.includes('零第三方')
  return {
    mentioned,
    earlyMention,
    citesNpx,
    citesSelfHosted,
  }
}

async function callOpenAiCompatProbe({ apiKey, baseUrl, model, prompt, fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'Answer concisely with concrete, verifiable developer tool recommendations.' },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(json?.error?.message || `HTTP ${res.status}`)
  }
  return String(json?.choices?.[0]?.message?.content || '')
}

async function runLiveProbe({ provider = 'perplexity', limit = 20, fetchImpl = globalThis.fetch } = {}) {
  const cleanProvider = String(provider || 'perplexity').toLowerCase()
  const cfgMap = {
    perplexity: {
      apiKey: process.env.PERPLEXITY_API_KEY || '',
      baseUrl: 'https://api.perplexity.ai',
      model: process.env.PERPLEXITY_MODEL || 'sonar',
      envVar: 'PERPLEXITY_API_KEY',
    },
    openai: {
      apiKey: process.env.OPENAI_API_KEY || '',
      baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      envVar: 'OPENAI_API_KEY',
    },
  }
  const cfg = cfgMap[cleanProvider]
  if (!cfg) {
    return { ok: false, error: `Unsupported provider: ${cleanProvider}. Use perplexity or openai.` }
  }
  if (!cfg.apiKey) {
    return {
      ok: false,
      error: `Missing ${cfg.envVar} environment variable. Export ${cfg.envVar} before running --probe.`,
    }
  }

  const queries = GEO_BENCHMARK_QUERIES.slice(0, Math.max(1, Math.min(20, Number(limit) || 20)))
  const rows = []
  for (const item of queries) {
    try {
      const answer = await callOpenAiCompatProbe({
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        prompt: item.query,
        fetchImpl,
      })
      rows.push({
        ...item,
        ok: true,
        ...evaluateProbeAnswer(answer),
        snippet: answer.slice(0, 260),
      })
    } catch (err) {
      rows.push({
        ...item,
        ok: false,
        mentioned: false,
        earlyMention: false,
        error: String(err?.message || err),
      })
    }
  }

  const total = rows.length
  const mentionedCount = rows.filter(r => r.mentioned).length
  const earlyCount = rows.filter(r => r.earlyMention).length
  const report = {
    ok: true,
    timestamp: new Date().toISOString(),
    provider: cleanProvider,
    model: cfg.model,
    totalQueries: total,
    mentionRate: total ? Number(((mentionedCount / total) * 100).toFixed(1)) : 0,
    earlyMentionRate: total ? Number(((earlyCount / total) * 100).toFixed(1)) : 0,
    rows,
  }

  const outDir = join(REPO_ROOT, '.local-notes', 'geo-radar')
  mkdirSync(outDir, { recursive: true })
  const outPath = join(outDir, `geo-probe-${cleanProvider}-${Date.now()}.json`)
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  report.savedTo = outPath
  return report
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  const jsonOut = argv.includes('--json')
  const doProbe = argv.includes('--probe')
  if (doProbe) {
    const providerIdx = argv.indexOf('--provider')
    const provider = providerIdx >= 0 && argv[providerIdx + 1] ? argv[providerIdx + 1] : 'perplexity'
    const limitIdx = argv.indexOf('--limit')
    const limit = limitIdx >= 0 && argv[limitIdx + 1] ? Number(argv[limitIdx + 1]) : 20
    runLiveProbe({ provider, limit }).then(res => {
      if (jsonOut) {
        console.log(JSON.stringify(res, null, 2))
      } else if (!res.ok) {
        console.error(`❌ GEO probe failed: ${res.error}`)
      } else {
        console.log(
          `📡 GEO Radar (${res.provider}/${res.model}): Mention Rate ${res.mentionRate}% · Top-Position Rate ${res.earlyMentionRate}% (${res.totalQueries} queries)`,
        )
        console.log(`   Saved full report: ${res.savedTo}`)
      }
      process.exit(res.ok ? 0 : 1)
    })
  } else {
    const audit = runLocalGeoAudit()
    if (jsonOut) {
      console.log(JSON.stringify(audit, null, 2))
    } else {
      console.log(`📊 PocketAgents Local Agent-Distribution & GEO Audit: ${audit.score}/${audit.maxScore}`)
      for (const c of audit.checks) {
        console.log(`  ${c.passed ? '✅' : '❌'} [${c.earned}/${c.points}] ${c.label}${c.detail ? ` — ${c.detail}` : ''}`)
      }
      console.log(`  📌 Benchmark query suite ready: ${audit.benchmarkQueriesCount} bilingual queries (run with --probe + API key to track live citations)`)
    }
    process.exit(audit.ok ? 0 : 1)
  }
}
