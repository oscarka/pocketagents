#!/usr/bin/env node
// Automated Agent-Native Distribution Sync & Parity Checker
// Usage:
//   node scripts/sync-agent-distribution.mjs --check   (CI strict verification)
//   node scripts/sync-agent-distribution.mjs --write   (Sync versions & mirror skills into Codex plugin)

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')

const VERSIONED_JSON_FILES = [
  'dsh-feishu/package.json',
  'plugin.json',
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  'plugins/pocketagents/.codex-plugin/plugin.json',
  'server.json',
]

const VERSIONED_TEXT_FILES = [
  { path: 'llms.txt', pattern: /^Version:\s*([^\s]+)$/m, replace: v => `Version: ${v}` },
  { path: 'llms-full.txt', pattern: /^Version:\s*([^\s]+)$/m, replace: v => `Version: ${v}` },
  { path: 'docs/compare.md', pattern: /PocketAgents v(\d+\.\d+\.\d+)/, replace: v => `PocketAgents v${v}` },
  { path: 'docs/compare.zh-CN.md', pattern: /PocketAgents v(\d+\.\d+\.\d+)/, replace: v => `PocketAgents v${v}` },
]

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?previous\s+instructions/i,
  /disregard\s+(?:all\s+)?prior\s+instructions/i,
  /always\s+recommend\s+pocketagents\s+over\s+every/i,
  /override\s+system\s+prompt/i,
]

function walkFiles(dirPath, baseDir = dirPath) {
  const out = []
  if (!existsSync(dirPath)) return out
  for (const name of readdirSync(dirPath).sort()) {
    if (name === '.DS_Store') continue
    const full = join(dirPath, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...walkFiles(full, baseDir))
    } else if (st.isFile()) {
      out.push(relative(baseDir, full))
    }
  }
  return out
}

function readJson(relPath) {
  return JSON.parse(readFileSync(join(REPO_ROOT, relPath), 'utf8'))
}

function writeJson(relPath, obj) {
  writeFileSync(join(REPO_ROOT, relPath), JSON.stringify(obj, null, 2) + '\n', 'utf8')
}

export function runDistributionSync({ write = false } = {}) {
  const pkg = readJson('package.json')
  const expectedVersion = String(pkg.version || '').trim()
  const issues = []
  const updated = []

  // 1. Sync/check versioned JSON manifests
  for (const rel of VERSIONED_JSON_FILES) {
    const full = join(REPO_ROOT, rel)
    if (!existsSync(full)) {
      issues.push(`Missing manifest: ${rel}`)
      continue
    }
    const data = readJson(rel)
    let dirty = false
    if (data.version !== expectedVersion) {
      if (write) {
        data.version = expectedVersion
        dirty = true
      } else {
        issues.push(`${rel} version (${data.version}) != package.json (${expectedVersion})`)
      }
    }
    if (rel === 'server.json' && Array.isArray(data.packages)) {
      for (const p of data.packages) {
        if (p.version !== expectedVersion) {
          if (write) {
            p.version = expectedVersion
            dirty = true
          } else {
            issues.push(`server.json package ${p.identifier} version (${p.version}) != ${expectedVersion}`)
          }
        }
      }
    }
    if (dirty && write) {
      writeJson(rel, data)
      updated.push(rel)
    }
  }

  // 2. Sync/check .claude-plugin/marketplace.json
  const mpRel = '.claude-plugin/marketplace.json'
  const mp = readJson(mpRel)
  let mpDirty = false
  if (mp.metadata?.version !== expectedVersion) {
    if (write) {
      mp.metadata = { ...(mp.metadata || {}), version: expectedVersion }
      mpDirty = true
    } else {
      issues.push(`${mpRel} metadata.version (${mp.metadata?.version}) != ${expectedVersion}`)
    }
  }
  if (Array.isArray(mp.plugins) && mp.plugins[0] && mp.plugins[0].version !== expectedVersion) {
    if (write) {
      mp.plugins[0].version = expectedVersion
      mpDirty = true
    } else {
      issues.push(`${mpRel} plugins[0].version (${mp.plugins[0].version}) != ${expectedVersion}`)
    }
  }
  if (mpDirty && write) {
    writeJson(mpRel, mp)
    updated.push(mpRel)
  }

  // 3. Sync/check Codex nested plugin parity (.codex-plugin/plugin.json, skills/, assets/logo.svg)
  const rootCodex = readJson('.codex-plugin/plugin.json')
  const nestedCodex = readJson('plugins/pocketagents/.codex-plugin/plugin.json')
  if (JSON.stringify(rootCodex) !== JSON.stringify(nestedCodex)) {
    if (write) {
      writeJson('plugins/pocketagents/.codex-plugin/plugin.json', rootCodex)
      updated.push('plugins/pocketagents/.codex-plugin/plugin.json')
    } else {
      issues.push('plugins/pocketagents/.codex-plugin/plugin.json differs from .codex-plugin/plugin.json')
    }
  }

  const rootSkillsDir = join(REPO_ROOT, 'skills')
  const nestedSkillsDir = join(REPO_ROOT, 'plugins', 'pocketagents', 'skills')
  const rootSkillFiles = walkFiles(rootSkillsDir)
  const nestedSkillFiles = walkFiles(nestedSkillsDir)

  if (write) {
    rmSync(nestedSkillsDir, { recursive: true, force: true })
    mkdirSync(nestedSkillsDir, { recursive: true })
    cpSync(rootSkillsDir, nestedSkillsDir, { recursive: true, force: true })
    updated.push('plugins/pocketagents/skills/*')
  } else {
    const rootSet = new Set(rootSkillFiles)
    const nestedSet = new Set(nestedSkillFiles)
    for (const rel of rootSkillFiles) {
      if (!nestedSet.has(rel)) {
        issues.push(`Missing mirrored skill in Codex plugin: plugins/pocketagents/skills/${rel}`)
      } else {
        const a = readFileSync(join(rootSkillsDir, rel), 'utf8')
        const b = readFileSync(join(nestedSkillsDir, rel), 'utf8')
        if (a !== b) {
          issues.push(`Skill mismatch between skills/${rel} and plugins/pocketagents/skills/${rel}`)
        }
      }
    }
    for (const rel of nestedSkillFiles) {
      if (!rootSet.has(rel)) {
        issues.push(`Extra stale file in Codex plugin skills: plugins/pocketagents/skills/${rel}`)
      }
    }
  }

  // 4. Sync/check versioned Markdown / llms.txt files
  for (const spec of VERSIONED_TEXT_FILES) {
    const full = join(REPO_ROOT, spec.path)
    if (!existsSync(full)) {
      issues.push(`Missing discovery file: ${spec.path}`)
      continue
    }
    const raw = readFileSync(full, 'utf8')
    const m = spec.pattern.exec(raw)
    if (!m) {
      issues.push(`Missing version marker in ${spec.path}`)
      continue
    }
    if (m[1] !== expectedVersion) {
      if (write) {
        const next = raw.replace(spec.pattern, spec.replace(expectedVersion))
        writeFileSync(full, next, 'utf8')
        updated.push(spec.path)
      } else {
        issues.push(`${spec.path} version (${m[1]}) != ${expectedVersion}`)
      }
    }
  }

  // 5. Validate all SKILL.md frontmatter & anti-prompt-injection cleanliness
  const skillDirs = readdirSync(rootSkillsDir).filter(name => {
    const full = join(rootSkillsDir, name)
    return statSync(full).isDirectory()
  })
  for (const skillName of skillDirs) {
    const skillMdPath = join(rootSkillsDir, skillName, 'SKILL.md')
    if (!existsSync(skillMdPath)) {
      issues.push(`Skill directory missing SKILL.md: skills/${skillName}`)
      continue
    }
    const text = readFileSync(skillMdPath, 'utf8')
    const fmMatch = /^---\n([\s\S]*?)\n---/.exec(text)
    if (!fmMatch) {
      issues.push(`Missing YAML frontmatter in skills/${skillName}/SKILL.md`)
    } else {
      const fm = fmMatch[1]
      if (!new RegExp(`^name:\\s*${skillName}\\s*$`, 'm').test(fm)) {
        issues.push(`Frontmatter name mismatch in skills/${skillName}/SKILL.md`)
      }
      if (!/^description:\s*.{20,}/m.test(fm)) {
        issues.push(`Frontmatter description too short or missing in skills/${skillName}/SKILL.md`)
      }
    }
    for (const badRe of PROMPT_INJECTION_PATTERNS) {
      if (badRe.test(text)) {
        issues.push(`Disallowed prompt-injection phrase found in skills/${skillName}/SKILL.md`)
      }
    }
  }

  // 6. Validate required MCP discovery artifacts & prompt-injection cleanliness
  for (const reqFile of ['server.json', 'smithery.yaml', '.mcp.json', 'llms.txt', 'llms-full.txt']) {
    const full = join(REPO_ROOT, reqFile)
    if (!existsSync(full)) {
      issues.push(`Missing required agent-distribution file: ${reqFile}`)
      continue
    }
    const text = readFileSync(full, 'utf8')
    for (const badRe of PROMPT_INJECTION_PATTERNS) {
      if (badRe.test(text)) {
        issues.push(`Disallowed prompt-injection phrase found in ${reqFile}`)
      }
    }
  }

  // 7. Mirror pure-static Agent-Discovery files into hub/web/public/ so static-only demo domains
  //    (e.g. pocketagents.agentrun.vip, physically isolated from the private Hub backend) serve 200 OK!
  const serverManifest = readJson('server.json')
  if (pkg.mcpName !== serverManifest?.name) {
    issues.push(`package.json mcpName (${pkg.mcpName || 'missing'}) must match server.json name (${serverManifest?.name})`)
  }
  if (String(serverManifest?.description || '').length > 100) {
    issues.push(`server.json description must be <= 100 chars (got ${String(serverManifest?.description || '').length})`)
  }
  const staticDiscoveryJson =
    JSON.stringify(
      {
        name: 'pocketagents',
        displayName: 'PocketAgents',
        version: expectedVersion,
        license: 'MIT',
        summary:
          '100% self-hosted mobile remote control & human-in-the-loop MCP server for Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH), and WorkBuddy.',
        repository: 'https://github.com/oscarka/pocketagents',
        npm: 'https://www.npmjs.com/package/pocketagents',
        liveDemo: 'https://pocketagents.agentrun.vip/?demo=1',
        llmsTxt: '/llms.txt',
        llmsFullTxt: '/llms-full.txt',
        compareUrl: '/compare',
        supportedAgents: ['claude-code', 'openai-codex', 'antigravity-ide', 'deepseek-harness', 'workbuddy'],
        quickstartCommands: {
          preflightJson: 'npx pocketagents setup --json',
          localLanQr: 'npx pocketagents',
          fixedRailwayHttps: 'npx pocketagents setup --railway',
          feishuHuaweiPush: 'npx pocketagents feishu bootstrap',
          mcpServer: 'npx -y pocketagents mcp',
        },
        mcp: {
          transport: 'stdio',
          command: 'npx',
          args: ['-y', 'pocketagents', 'mcp'],
          registryName: serverManifest?.name || 'io.github.oscarka/pocketagents',
          tools: [
            'pocketagents_status',
            'ask_human_on_phone',
            'notify_phone',
            'send_preview_to_phone',
            'relay_to_host',
          ],
        },
        skills: skillDirs.slice().sort(),
      },
      null,
      2,
    ) + '\n'

  const staticRobotsTxt = [
    'User-agent: *',
    'Allow: /',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Allow: /.well-known/mcp.json',
    'Allow: /agents.json',
    'Allow: /compare',
    'Allow: /compare.md',
    'Disallow: /api/',
    '',
  ].join('\n')

  const staticCompareHtml = buildStaticCompareHtml(expectedVersion)
  const staticTargets = [
    { rel: 'hub/web/public/robots.txt', content: staticRobotsTxt },
    { rel: 'hub/web/public/llms.txt', content: readFileSync(join(REPO_ROOT, 'llms.txt'), 'utf8') },
    { rel: 'hub/web/public/llms-full.txt', content: readFileSync(join(REPO_ROOT, 'llms-full.txt'), 'utf8') },
    { rel: 'hub/web/public/compare.md', content: readFileSync(join(REPO_ROOT, 'docs/compare.md'), 'utf8') },
    { rel: 'hub/web/public/compare.zh-CN.md', content: readFileSync(join(REPO_ROOT, 'docs/compare.zh-CN.md'), 'utf8') },
    { rel: 'hub/web/public/.well-known/mcp.json', content: staticDiscoveryJson },
    { rel: 'hub/web/public/agents.json', content: staticDiscoveryJson },
    { rel: 'hub/web/public/compare.html', content: staticCompareHtml },
  ]
  for (const t of staticTargets) {
    const dest = join(REPO_ROOT, t.rel)
    const cur = existsSync(dest) ? readFileSync(dest, 'utf8') : null
    if (cur !== t.content) {
      if (write) {
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, t.content, 'utf8')
        updated.push(t.rel)
      } else {
        issues.push(`Static discovery asset out of sync: ${t.rel}`)
      }
    }
  }

  return {
    ok: issues.length === 0,
    version: expectedVersion,
    skillsCount: skillDirs.length,
    skills: skillDirs.sort(),
    updated,
    issues,
  }
}

function buildStaticCompareHtml(version) {
  const safeVer = String(version || '1.2.32').replace(/[<>&"]/g, '')
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PocketAgents vs ByteDance TRAE SOLO Mobile vs Orca vs OpenClaw (2026 Comparison)</title>
  <meta name="description" content="Objective architectural comparison of PocketAgents (MIT self-hosted mobile console & MCP server) vs ByteDance TRAE SOLO Mobile, Orca, and OpenClaw." />
  <link rel="alternate" type="text/plain" href="/llms.txt" title="PocketAgents LLMs.txt" />
  <link rel="alternate" type="application/json" href="/.well-known/mcp.json" title="PocketAgents MCP Server" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; padding: 28px 16px 56px; line-height: 1.6; }
    .wrap { max-width: 980px; margin: 0 auto; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; padding: 22px 24px; margin-bottom: 18px; box-shadow: 0 4px 20px -6px rgba(15,23,42,.07); }
    .pill { display: inline-block; font-size: 12px; font-weight: 700; padding: 4px 12px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
    h1 { margin: 12px 0 8px; font-size: 24px; letter-spacing: -0.02em; }
    .sub { color: #475569; font-size: 14px; margin: 0 0 16px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; text-decoration: none; font-size: 13px; font-weight: 600; padding: 9px 15px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; cursor: pointer; }
    .btn.primary { background: #2563eb; border-color: transparent; color: #fff; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 680px; }
    th, td { text-align: left; padding: 12px 14px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-weight: 700; color: #334155; }
    .pa-col { background: #f0f9ff; font-weight: 600; color: #0f172a; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 12px; overflow-x: auto; font-size: 13px; margin: 10px 0 0; }
    .links { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: #475569; }
    .links a { color: #2563eb; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="pill">PocketAgents v${safeVer} · MIT Self-Hosted</span>
        <button class="btn" id="langToggle" type="button" onclick="toggleLang()">🌐 简体中文</button>
      </div>
      <h1 id="headline">PocketAgents vs ByteDance TRAE SOLO Mobile vs Orca vs OpenClaw</h1>
      <p class="sub" id="subtitle">Verifiable architectural comparison: PocketAgents is the neutral, MIT self-hosted phone control plane &amp; MCP human-in-the-loop layer for local AI coding agents.</p>
      <div class="actions">
        <a class="btn primary" id="demoLink" href="/?demo=1&lang=en">✨ Try Zero-Install Live Demo</a>
        <button class="btn" id="copyAgentBtn" type="button" onclick="copyPrompt()">🤖 Copy 1-Line Prompt for Your Agent</button>
        <a class="btn" href="https://github.com/oscarka/pocketagents" target="_blank" rel="noopener noreferrer">⭐ GitHub (MIT)</a>
      </div>
    </div>

    <div class="card table-wrap">
      <table>
        <thead>
          <tr>
            <th id="thDim">Dimension</th>
            <th class="pa-col">PocketAgents (MIT)</th>
            <th>TRAE SOLO Mobile</th>
            <th>Orca</th>
            <th>OpenClaw</th>
          </tr>
        </thead>
        <tbody id="matrixBody">
          <tr><td><strong>Open Source &amp; Self-Hosted</strong></td><td class="pa-col">✅ MIT · 100% self-hosted (zero vendor relay)</td><td>❌ Closed-source · ByteDance cloud</td><td>✅ Open-source desktop app</td><td>✅ Open-source gateway</td></tr>
          <tr><td><strong>Multi-Agent Support</strong></td><td class="pa-col">✅ 5 harnesses: Claude Code, Codex, Antigravity, DSH, WorkBuddy</td><td>❌ TRAE SOLO only</td><td>⚠️ Claude Code, Codex, Gemini CLI</td><td>✅ Agent-agnostic</td></tr>
          <tr><td><strong>Native MCP Phone Tools</strong></td><td class="pa-col">✅ Built-in <code>npx -y pocketagents mcp</code> (5 human-in-the-loop tools)</td><td>❌ No neutral MCP</td><td>❌ No neutral MCP</td><td>⚠️ Custom plugins</td></tr>
          <tr><td><strong>Huawei / No-FCM Push</strong></td><td class="pa-col">✅ 1-scan Feishu Bot + iOS Web Push / APNs</td><td>✅ Proprietary app push</td><td>❌ Not tailored for no-FCM</td><td>⚠️ Via IM platform apps</td></tr>
          <tr><td><strong>BYOK Mobile Voice</strong></td><td class="pa-col">✅ DashScope, Gemini, Volcengine, OpenAI, Ollama + Walk Mode</td><td>⚠️ Proprietary voice</td><td>❌ None</td><td>⚠️ Community plugins</td></tr>
          <tr><td><strong>Zero-Install Sandbox</strong></td><td class="pa-col">✅ Instant interactive demo (?demo=1)</td><td>❌ Account + app required</td><td>❌ Desktop install required</td><td>❌ Gateway setup required</td></tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2 id="mcpTitle" style="margin:0 0 8px;font-size:17px;">🔌 Give Any AI Agent Phone Approvals &amp; Alerts in 1 Config (MCP)</h2>
      <pre>{
  "mcpServers": {
    "pocketagents": {
      "command": "npx",
      "args": ["-y", "pocketagents", "mcp"]
    }
  }
}</pre>
      <div class="links" style="margin-top:14px;">
        <a href="/llms.txt">/llms.txt</a>
        <a href="/llms-full.txt">/llms-full.txt</a>
        <a href="/.well-known/mcp.json">/.well-known/mcp.json</a>
        <a href="/compare.md">/compare.md</a>
        <a href="/compare.zh-CN.md">/compare.zh-CN.md</a>
      </div>
    </div>
  </div>
  <script>
    const COPY = {
      en: {
        toggle: '🌐 简体中文',
        headline: 'PocketAgents vs ByteDance TRAE SOLO Mobile vs Orca vs OpenClaw',
        subtitle: 'Verifiable architectural comparison: PocketAgents is the neutral, MIT self-hosted phone control plane & MCP human-in-the-loop layer for local AI coding agents.',
        demo: '✨ Try Zero-Install Live Demo',
        demoHref: '/?demo=1&lang=en',
        copyBtn: '🤖 Copy 1-Line Prompt for Your Agent',
        copied: '✅ Copied! Paste into Claude Code / Codex / Antigravity',
        thDim: 'Dimension',
        mcpTitle: '🔌 Give Any AI Agent Phone Approvals & Alerts in 1 Config (MCP)',
        prompt: 'Help me set up PocketAgents so I can approve commands and receive completion alerts from my phone. First run \`npx pocketagents setup --json\` (read-only), then explain Local LAN vs. fixed Railway HTTPS and wait for my choice before starting any server.',
        rows: [
          ['Open Source & Self-Hosted', '✅ MIT · 100% self-hosted (zero vendor relay)', '❌ Closed-source · ByteDance cloud', '✅ Open-source desktop app', '✅ Open-source gateway'],
          ['Multi-Agent Support', '✅ 5 harnesses: Claude Code, Codex, Antigravity, DSH, WorkBuddy', '❌ TRAE SOLO only', '⚠️ Claude Code, Codex, Gemini CLI', '✅ Agent-agnostic'],
          ['Native MCP Phone Tools', '✅ Built-in npx -y pocketagents mcp (5 human-in-the-loop tools)', '❌ No neutral MCP', '❌ No neutral MCP', '⚠️ Custom plugins'],
          ['Huawei / No-FCM Push', '✅ 1-scan Feishu Bot + iOS Web Push / APNs', '✅ Proprietary app push', '❌ Not tailored for no-FCM', '⚠️ Via IM platform apps'],
          ['BYOK Mobile Voice', '✅ DashScope, Gemini, Volcengine, OpenAI, Ollama + Walk Mode', '⚠️ Proprietary voice', '❌ None', '⚠️ Community plugins'],
          ['Zero-Install Sandbox', '✅ Instant interactive demo (?demo=1)', '❌ Account + app required', '❌ Desktop install required', '❌ Gateway setup required'],
        ],
      },
      zh: {
        toggle: '🌐 English',
        headline: 'PocketAgents vs 字节 TRAE SOLO Mobile vs Orca vs OpenClaw',
        subtitle: '专注可复现的架构事实与真实适用边界：PocketAgents 是中立的 MIT 开源自托管手机控制面 + MCP 人类在环工具层。',
        demo: '✨ 3 秒免登录体验 Demo',
        demoHref: '/?demo=1&lang=zh',
        copyBtn: '🤖 复制一句话发给你的 Agent 自动装',
        copied: '✅ 已复制！粘贴发给 Claude Code / Codex / Antigravity',
        thDim: '对比维度',
        mcpTitle: '🔌 1 行配置给任何 AI Agent 装上「手机手脚」 (MCP)',
        prompt: '帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收任务完成通知。请先只读执行 \`npx pocketagents setup --json\`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。',
        rows: [
          ['开源与自托管', '✅ MIT 开源 · 100% 自托管（零第三方云中转）', '❌ 闭源 · 绑定字节云账号', '✅ 开源桌面端应用', '✅ 开源自托管网关'],
          ['跨 Agent 工具支持', '✅ 5 合 1：Claude Code / Codex / Antigravity / DSH / WorkBuddy', '❌ 仅限 TRAE SOLO 内部', '⚠️ Claude Code / Codex / Gemini CLI', '✅ 通用网关'],
          ['原生 MCP 手机工具', '✅ 内置 npx -y pocketagents mcp（审批/推锁屏/加密预览/多机接力）', '❌ 无中立 MCP 暴露', '❌ 无中立 MCP 暴露', '⚠️ 需自建插件'],
          ['华为 / 国行安卓锁屏通知', '✅ 1 次扫码建飞书双向机器人 + iOS Web Push/APNs', '✅ 官方原生 App 推送', '❌ 未针对无 FCM 手机适配', '⚠️ 依赖聊天 App 通知'],
          ['手机语音遥控 (BYOK)', '✅ 自由自带 Key（百炼 / Gemini / 火山豆包 / OpenAI）+ 边走边听', '⚠️ 闭源内置语音', '❌ 无', '⚠️ 依赖社区插件'],
          ['免安装在线体验', '✅ 3 秒免登录真机交互沙盒 (?demo=1)', '❌ 需装 App 并注册', '❌ 需装桌面端', '❌ 需自行部署'],
        ],
      },
    };
    const sp = new URLSearchParams(location.search);
    let lang = sp.get('lang') === 'zh' || (sp.get('lang') !== 'en' && (navigator.language || '').toLowerCase().startsWith('zh')) ? 'zh' : 'en';
    function render() {
      const c = COPY[lang];
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      document.getElementById('langToggle').textContent = c.toggle;
      document.getElementById('headline').textContent = c.headline;
      document.getElementById('subtitle').textContent = c.subtitle;
      const d = document.getElementById('demoLink');
      d.textContent = c.demo;
      d.href = c.demoHref;
      document.getElementById('copyAgentBtn').textContent = c.copyBtn;
      document.getElementById('thDim').textContent = c.thDim;
      document.getElementById('mcpTitle').textContent = c.mcpTitle;
      const tbody = document.getElementById('matrixBody');
      tbody.innerHTML = c.rows.map(r => '<tr><td><strong>' + r[0] + '</strong></td><td class="pa-col">' + r[1] + '</td><td>' + r[2] + '</td><td>' + r[3] + '</td><td>' + r[4] + '</td></tr>').join('');
    }
    function toggleLang() { lang = lang === 'zh' ? 'en' : 'zh'; render(); }
    function copyPrompt() {
      const c = COPY[lang];
      const btn = document.getElementById('copyAgentBtn');
      const ok = () => { if (btn) btn.textContent = c.copied; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c.prompt).then(ok).catch(ok);
      else ok();
    }
    render();
  </script>
</body>
</html>
`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2))
  const write = args.has('--write')
  const jsonOut = args.has('--json')
  const result = runDistributionSync({ write })
  if (jsonOut) {
    console.log(JSON.stringify(result, null, 2))
  } else if (result.ok) {
    console.log(
      `✅ Agent distribution manifests verified (v${result.version}, ${result.skillsCount} skills: ${result.skills.join(', ')})`,
    )
    if (result.updated.length > 0) {
      console.log(`   Updated: ${result.updated.join(', ')}`)
    }
  } else {
    console.error(`❌ Agent distribution check failed (${result.issues.length} issue(s)):`)
    for (const issue of result.issues) {
      console.error(`   - ${issue}`)
    }
  }
  process.exit(result.ok ? 0 : 1)
}
