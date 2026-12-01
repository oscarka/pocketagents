import { HubCore } from '../hub/hub-core.js'
import { createHubServer } from '../hub/server.js'

const TOKEN = process.env.E2E_TOKEN || 'e2e-refactor-token-123456'
const now = Date.now()

const FULL_5200_TEXT =
  '### 2400字截断自愈完整诊断报告\n\n' +
  '1. **根因确认**：置顶会话因数组靠后被误判为冷会话截断至 2400 字。\n' +
  '2. **自愈链路**：手机打开会话后检测到 `maybeTruncated` 并自动走快速通道拉取宿主机完整原文。\n\n' +
  '详细日志与验证记录：\n' +
  '这是一段完整的端到端验证正文，确保前端展示超过五千字且不被冷心跳覆盖。'.repeat(160)

const TRUNC_2400_TEXT = FULL_5200_TEXT.slice(0, 2400)

const longReportBlocks = Array.from({ length: 14 }, (_, i) => ({
  role: i % 2 === 0 ? 'user' : 'assistant',
  text:
    i % 2 === 0
      ? `第 ${Math.floor(i / 2) + 1} 步：请分析一下第 ${i + 1} 阶段的架构变更和潜在回归风险？`
      : `### 第 ${Math.floor(i / 2) + 1} 阶段深度排查结论\n\n1. **音频会话生命周期**：已定位 iOS 原生壳在后台切前台时的竞争条件，并改为带单调版本号的串行保护。\n2. **缓存与吞吐**：提前缓存 80 帧 PCM（8 秒缓冲），避免弱网建连阶段丢掉第一句话。\n3. **验证结果**：35/35 项语音单元测试全部通过，首字识别延迟从 3.8 秒压降到 0.3 秒以内。`,
  time: now - (20 - i) * 60_000,
}))

const hub = new HubCore({ stateFile: '' })
await hub.init()

// Seed authoritative pin & read states
hub.sessionPinState.set('sess-pin-1', { pinned: true, updatedAt: now - 10_000 })
hub.sessionPinState.set('sess-pin-2', { pinned: true, updatedAt: now - 20_000 })
hub.sessionPinState.set('sess-pin-3', { pinned: true, updatedAt: now - 30_000 })
hub.sessionReadState.set('sess-long-report', { unread: true, sig: 'conc_long_v1', at: now })

const makeTasks = ({ pin2UpdatedAt = now - 4_000, pin2Concluded = false, approvalsActive = true } = {}) => [
  {
    id: 'sess-pin-1',
    title: 'minihealth邀请码测试平台',
    project: 'mini-health',
    cwd: '/Users/cc/mini-health',
    status: 'running',
    pinned: true,
    harness: 'antigravity-ide',
    lastUserInputAt: now - 120_000, // Newer user input -> must stay ABOVE sess-pin-2 while both running
    updatedAt: now - 5_000,
    runningSummary: '🔧 正在执行单元测试',
    transcript: [
      { role: 'user', text: '排查邀请码校验逻辑', time: now - 120_000 },
      { role: 'assistant', text: '正在检查邀请码服务端校验与缓存一致性...', time: now - 5_000 },
    ],
  },
  {
    id: 'sess-pin-2',
    title: 'PocketAgents 架构重构',
    project: 'pocketagents',
    cwd: '/Users/cc/deepseekharness-remote',
    status: pin2Concluded ? 'idle' : 'running',
    turnState: pin2Concluded ? 'conclusion' : 'running',
    lastConclusionAt: pin2Concluded ? Date.now() : 0,
    pinned: true,
    harness: 'antigravity-ide',
    lastUserInputAt: now - 300_000, // Older user input
    updatedAt: pin2UpdatedAt,
    runningSummary: pin2Concluded ? '' : '⚙️ 正在编译验证模块',
    transcript: [
      { role: 'user', text: '开始分波拆解 controller.js', time: now - 300_000 },
      {
        role: 'assistant',
        text: pin2Concluded
          ? '✅ Wave 0 回归套件全部绿灯，可以安全推进下一步拆分。'
          : '正在运行回归测试与构建核验...',
        time: pin2UpdatedAt,
      },
    ],
  },
  {
    id: 'sess-pin-3',
    title: '2400字截断自愈会话',
    project: 'mini-health',
    cwd: '/Users/cc/mini-health',
    status: 'idle',
    turnState: 'conclusion',
    pinned: true,
    harness: 'antigravity-ide',
    sessionRev: 'rev-trunc-1',
    updatedAt: now - 5 * 3600_000,
    lastConclusionAt: now - 5 * 3600_000,
    transcript: [
      { role: 'user', text: '把完整诊断报告发给我', time: now - 5 * 3600_000 - 10_000 },
      { role: 'assistant', text: TRUNC_2400_TEXT, time: now - 5 * 3600_000 },
    ],
  },
  {
    id: 'sess-long-report',
    title: '长报告架构复盘与语音延迟排查',
    project: 'pocketagents',
    cwd: '/Users/cc/deepseekharness-remote',
    status: 'idle',
    turnState: 'conclusion',
    conclusionSig: 'conc_long_v1',
    lastConclusionAt: now - 15_000,
    harness: 'antigravity-ide',
    updatedAt: now - 15_000,
    changedFiles: [
      { name: 'README.md', path: '/Users/cc/deepseekharness-remote/README.md', status: 'modified', additions: 12, deletions: 2 },
      { name: 'demo.html', path: '/Users/cc/deepseekharness-remote/demo.html', status: 'added', additions: 30, deletions: 0 },
    ],
    artifacts: [
      { name: 'walkthrough.md', path: '/Users/cc/deepseekharness-remote/README.md', kind: 'walkthrough', title: 'Architecture Walkthrough' },
    ],
    transcript: longReportBlocks,
  },
  {
    id: 'sess-approval-b',
    title: '线上回归测试流水线',
    project: 'pocketagents',
    cwd: '/Users/cc/deepseekharness-remote',
    status: approvalsActive ? 'approval' : 'idle',
    harness: 'antigravity-ide',
    updatedAt: now - 8_000,
    transcript: [
      { role: 'user', text: '跑一遍完整测试并验证部署脚本', time: now - 20_000 },
      { role: 'assistant', text: '准备执行测试套件，请确认命令。', time: now - 8_000 },
    ],
  },
  {
    id: 'sess-manual-c',
    title: '新版产品文案与发布排期',
    project: 'creator-launch',
    cwd: '/Users/cc/creator-launch',
    status: 'idle',
    pinned: false,
    harness: 'codex',
    updatedAt: now - 120_000,
    transcript: [
      { role: 'user', text: '整理一下 B 站和抖音的发布时间表', time: now - 140_000 },
      { role: 'assistant', text: '已整理完成：B 站周四 18:30，抖音精选周五 20:00。', time: now - 120_000 },
    ],
  },
]

let simState = {
  pin2UpdatedAt: now - 4_000,
  pin2Concluded: false,
  approvalsActive: true,
}

function pushHeartbeat() {
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    online: true,
    isFeishuActive: true,
    remoteActive: true,
    runningCount: simState.pin2Concluded ? 1 : 2,
    prewarmedFiles: [
      {
        relPath: 'README.md',
        name: 'README.md',
        kind: 'text',
        mime: 'text/markdown; charset=utf-8',
        ext: '.md',
        content: '# PocketAgents Architecture\n\n- Modular store\n- Zero pin jitter\n',
      },
      {
        relPath: '/Users/cc/deepseekharness-remote/README.md',
        name: 'README.md',
        kind: 'text',
        mime: 'text/markdown; charset=utf-8',
        ext: '.md',
        content: '# PocketAgents Architecture\n\n- Modular store\n- Zero pin jitter\n',
      },
      {
        relPath: 'demo.html',
        name: 'demo.html',
        kind: 'text',
        mime: 'text/html; charset=utf-8',
        ext: '.html',
        content: '<!doctype html><html><body><h1>Interactive Sandbox Demo</h1><p>Verified OK</p></body></html>',
      },
    ],
    bridgeState: {
      agentVersion: '0.9.48',
      workspaces: [
        { name: 'pocketagents', path: '/Users/cc/deepseekharness-remote' },
        { name: 'mini-health', path: '/Users/cc/mini-health' },
      ],
      availableModels: [
        { id: 'gemini-3-pro', label: 'Gemini 3 Pro', harness: 'antigravity-ide' },
        { id: 'claude-sonnet-4', label: 'Claude Sonnet 4', harness: 'antigravity-ide' },
      ],
      tasks: makeTasks(simState),
      approvals: simState.approvalsActive
        ? [
          {
            code: 'AGY-901',
            agentId: 'sess-approval-b',
            kind: 'approval',
            title: '线上回归测试流水线',
            project: 'pocketagents',
            toolName: 'run_command',
            promptTitle: 'npm test && ./deploy-vm.sh --dry-run',
            reason: '运行完整单元测试并预演部署脚本',
            createdAt: now - 4_000,
          },
          {
            code: 'AGY-902',
            agentId: 'sess-manual-c',
            kind: 'approval',
            title: '新版产品文案与发布排期',
            project: 'creator-launch',
            toolName: 'run_command',
            promptTitle: 'git status --short',
            reason: '检查仓库状态',
            createdAt: now - 2_000,
          },
        ]
        : [],
    },
  })
}

pushHeartbeat()

// Lightweight mock host daemon worker to answer fast-read & UI commands in ~80ms
const pollTimer = setInterval(() => {
  const host = hub.hosts.get('mac-air')
  if (!host || !Array.isArray(host.commands) || host.commands.length === 0) return
  const hb = hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    online: true,
    bridgeState: host.bridgeState,
  })
  const pulled = Array.isArray(hb?.commands) ? hb.commands : []
  if (pulled.length === 0) return
  const results = []
  for (const cmd of pulled) {
    if (cmd.type === 'load_full_transcript' && cmd.agentId === 'sess-pin-3') {
      results.push({
        id: cmd.id,
        type: cmd.type,
        agentId: cmd.agentId,
        ok: true,
        totalCount: 2,
        transcript: [
          { role: 'user', text: '把完整诊断报告发给我', time: now - 5 * 3600_000 - 10_000 },
          { role: 'assistant', text: FULL_5200_TEXT, time: now - 5 * 3600_000 },
        ],
      })
    } else if (cmd.type === 'list_dir') {
      results.push({
        id: cmd.id,
        type: cmd.type,
        ok: true,
        path: cmd.path || '/Users/cc/deepseekharness-remote',
        parent: '/Users/cc',
        entries: [
          { name: 'src', path: '/Users/cc/deepseekharness-remote/src', isDir: true, size: 0 },
          { name: 'README.md', path: '/Users/cc/deepseekharness-remote/README.md', isDir: false, size: 1280 },
          { name: 'demo.html', path: '/Users/cc/deepseekharness-remote/demo.html', isDir: false, size: 640 },
        ],
      })
    } else if (cmd.type === 'read_file' || cmd.type === 'preview_file') {
      const isHtml = String(cmd.path || '').endsWith('.html')
      results.push({
        id: cmd.id,
        type: cmd.type,
        ok: true,
        path: cmd.path,
        name: isHtml ? 'demo.html' : 'README.md',
        mime: isHtml ? 'text/html' : 'text/markdown',
        size: isHtml ? 640 : 1280,
        content: isHtml
          ? '<!doctype html><html><body><h1>Interactive Sandbox Demo</h1><p>Verified OK</p></body></html>'
          : '# PocketAgents Architecture\n\n- Modular store\n- Zero pin jitter\n',
      })
    } else if (cmd.type === 'approve' || cmd.type === 'deny') {
      simState.approvalsActive = false
      results.push({ id: cmd.id, type: cmd.type, code: cmd.code, agentId: cmd.agentId, ok: true })
    } else {
      results.push({ id: cmd.id, type: cmd.type, agentId: cmd.agentId, ok: true, message: 'ok' })
    }
  }
  if (results.length > 0) {
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      online: true,
      commandResults: results,
      bridgeState: hub.hosts.get('mac-air')?.bridgeState,
    })
    if (!simState.approvalsActive) pushHeartbeat()
  }
}, 80)

const { server } = createHubServer({
  hub,
  token: TOKEN,
  requireToken: true,
})

// Wrap request listener to expose test-only simulation triggers on /_e2e/*
const origListeners = server.listeners('request').slice()
server.removeAllListeners('request')
server.on('request', (req, res) => {
  if (req.url === '/_e2e/tick-running' && req.method === 'POST') {
    simState.pin2UpdatedAt = Date.now() + 60_000
    pushHeartbeat()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, pin2UpdatedAt: simState.pin2UpdatedAt }))
    return
  }
  if (req.url === '/_e2e/conclude-pin-2' && req.method === 'POST') {
    simState.pin2Concluded = true
    simState.pin2UpdatedAt = Date.now() + 120_000
    hub.sessionReadState.set('sess-pin-2', { unread: true, sig: 'conc_pin2_v1', at: Date.now() })
    pushHeartbeat()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  for (const fn of origListeners) fn.call(server, req, res)
})

process.on('SIGTERM', () => {
  clearInterval(pollTimer)
  server.close(() => process.exit(0))
})

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
console.log(`E2E_HUB_READY http://127.0.0.1:${port}`)
