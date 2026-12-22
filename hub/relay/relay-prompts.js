/**
 * Prompt builders for PocketAgents Native Multi-Host Relay.
 * Supports:
 *  - Isolated git worktree & strict feature-branch discipline (never touch main)
 *  - Auto-cloning into ~/relay-workspaces/<slug> when Verifier doesn't have the repo yet
 *  - Smart verification mode (UI Headless Chrome recording vs backend unit-test mode)
 *  - Structured DISPUTE and BLOCKER escape hatches
 */

function formatList(items = [], emptyText = '（无）') {
  if (!Array.isArray(items) || items.length === 0) return emptyText
  return items.map((item, idx) => `${idx + 1}. ${item}`).join('\n')
}

export function buildScopingPrompt(relay) {
  return `[PocketAgents 原生双机闭环 · 第 0 轮范围确认 | ${relay.builder.pendingTag}]

你是 **开发机（Builder）**。本次任务目标是：
> ${relay.goal}

项目：\`${relay.project}\` · 独立开发分支：\`${relay.gitBranch}\`（严禁改动 \`${relay.baseBranch}\`）。

请先快速浏览项目代码结构（本轮暂不修改业务代码），提出精炼、可客观核验的：
1. **3～5 条验收达标标准**（每条必须能通过录屏/截图或单测验证）
2. **明确不做清单**（防止后续越界改坏其他模块）

请在回复**第 1 行**用单行紧凑 JSON 输出以下区块：
<<<RELAY_CONTRACT
{"summary":"1句话范围概述","acceptance_criteria":["标准1","标准2"],"non_goals":["不做1","不做2"],"aesthetic_anchor":"保持原有视觉风格"}
>>>`
}

export function buildBuilderPrompt(relay, { latestReview = null, humanNote = '', worktreeNotice = '' } = {}) {
  const lockedTitles = (relay.lockedPasses || []).map(p => p.title)
  const reviewBlock = latestReview
    ? [
        `上一轮验收机结论：${latestReview.summary || '发现待修问题'}`,
        ...(latestReview.issues || [])
          .filter(i => i.severity === 'P0' || i.severity === 'P1')
          .map(
            (i, idx) =>
              `  ${idx + 1}. [${i.severity}] ${i.title}${i.location ? `（位置：${i.location}）` : ''} — 证据：${i.evidence}`,
          ),
      ].join('\n')
    : '这是第 1 轮开发：请按任务目标完成核心改动并自测通过。'

  const branchGuard = relay.builder.usedWorktree
    ? `你当前已处于独立 git worktree 目录（\`${relay.builder.worktreePath}\`）与独立分支 \`${relay.gitBranch}\`，绝不会影响用户原始目录。`
    : `请先确认当前在独立分支 \`${relay.gitBranch}\`（若尚未切分支且原目录有未提交改动，请优先使用 \`git worktree add ~/relay-worktrees/${relay.project}-${relay.id.slice(-4)} -b ${relay.gitBranch}\` 隔离开发，严禁破坏用户未提交草稿，严禁推 \`${relay.baseBranch}\`）。`

  const pushRule = relay.mode === 'dual_host'
    ? `完成真实代码修改并跑通本地测试后，必须 \`git add -A && git commit && git push -u origin ${relay.gitBranch}\`，让另一台验收机拉取最新代码。`
    : `本任务为同机双开隔离模式：完成真实代码修改并跑通本地测试后，必须 \`git add -A && git commit\`（无需推送远程）。`

  return `[PocketAgents 原生双机闭环 · 开发回合 ${relay.currentRound + 1}/${relay.maxRounds} | ${relay.builder.pendingTag}]

你是 **开发机（Builder）**。
- 目标：${relay.goal}
- 项目：\`${relay.project}\` · 独立分支：\`${relay.gitBranch}\`${relay.gitRepoUrl ? ` · 仓库：\`${relay.gitRepoUrl}\`` : ''}
${worktreeNotice ? `- 工作区说明：${worktreeNotice}\n` : ''}
## 验收标准
${formatList(relay.contract?.acceptanceCriteria, `按任务目标达标：${relay.goal}`)}

## 明确不做清单（严禁越界）
${formatList(relay.contract?.nonGoals, '严禁修改 main 主干、严禁引入无关大重构或提交 .env 密钥')}

## 已锁定通过项（严禁破坏或回退！）
${formatList(lockedTitles, '（暂无）')}

## 本轮重点
${reviewBlock}
${humanNote ? `\n## 老板最新插话（最高优先级）\n${humanNote}\n` : ''}

## 铁律
1. ${branchGuard}
2. ${pushRule}
3. 交棒前必须现场跑通构建或测试并核验退出码，禁止猜「应该没问题」。
4. 如果你认为验收机提出的打回项明显超出契约/不做清单且存在分歧，不要瞎改，请在回复第 1 行改用 \`<<<RELAY_DISPUTE {"builder_claim":"你的理由","verifier_claim":"对方要求"} >>>\` 请老板裁决。

## 必须在回复第 1 行用单行紧凑 JSON 输出交接区块（< 500 字）
<<<RELAY_HANDOFF
{"summary":"1句话改动摘要","changed_files":["file1"],"git_branch":"${relay.gitBranch}","commit_sha":"git_short_sha","build_status":"passed","verification_hint":"如何启动预览或运行单测"}
>>>`
}

export function buildVerifierPrompt(relay, { latestHandoff = null, humanNote = '', evidenceRetry = null } = {}) {
  const lockedTitles = (relay.lockedPasses || []).map(p => p.title)
  const branch = latestHandoff?.gitBranch || relay.gitBranch
  const commitSha = latestHandoff?.commitSha || relay.lastCommitSha || ''

  const syncStep = relay.mode === 'same_host'
    ? `当前为同机隔离验收模式，代码目录为 \`${relay.builder.worktreePath || relay.builder.cwd}\`，请直接以**严格只读方式**检查该目录与分支 \`${branch}\`（禁止修改业务代码）。`
    : relay.verifier.autoClonePlanned && !relay.verifier.prepared
      ? `本机暂无此项目代码，请先在当前隔离目录执行非交互拉取：\`GIT_TERMINAL_PROMPT=0 git clone ${relay.gitRepoUrl} . && git fetch origin && git checkout ${branch}\`（如目录已有代码则直接 \`git fetch origin && git checkout ${branch} && git reset --hard origin/${branch}\`）。如果遇到私有仓权限报错，立刻输出下方 BLOCKER 区块暂停请老板授权。`
      : `请先同步最新代码：\`GIT_TERMINAL_PROMPT=0 git fetch origin && git checkout ${branch} && git pull --ff-only\`。`

  const verifyStrategy = relay.verifier.verifyMode === 'code_only'
    ? '当前已切换为「纯代码 + 单测验收模式」：无需启动完整后端/数据库服务，重点审查 diff、边界条件并运行全部自动化测试。'
    : '请自动识别项目类型：\n   - **若是网页/移动端 UI 项目**：启动本地开发预览（若默认端口被占用请自动换空闲端口，若缺依赖自动安装），先等首屏真正渲染完成（不要把白屏或 Loading 转圈录成第 1 帧），再运行无人值守无头 Chrome 录屏（`390×844` 手机视口产出 `recording.mp4` 与 3～6 张关键帧 `.png` 截图），再用 `read_file` 亲自查看视频与截图验证体验；严禁打开桌面交互 Chrome 窗口。\n   - **iOS 视频兼容硬要求**：若自建 `ffmpeg` 合成 `.mp4`，务必固定统一输出尺寸防半屏灰块/花屏，使用 `-vf "scale=780:1688:force_original_aspect_ratio=decrease,pad=780:1688:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p" -c:v libx264 -profile:v main -pix_fmt yuv420p -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -movflags +faststart`（避免 `yuvj420p` 或帧尺寸混杂导致 iPhone 黑屏/半截灰块），并把关键帧 `.png` 路径填入 `screenshots`、把 `.mp4` 路径填入 `video_path`。\n   - **若是纯后端/CLI/脚本库**：直接运行真实单测与核心命令实测，核对退出码与输出日志。'

  const retryNotice = evidenceRetry
    ? `\n## ⚠️ 上一次打回被黑板静默拒收（未扣轮次）\n原因：以下 P0/P1 问题缺少可核验的客观证据（${evidenceRetry.join('、')}）。请补齐真实截图路径、录屏时间点、控制台报错或复现步骤后重新提交！\n`
    : ''

  return `[PocketAgents 原生双机闭环 · 独立验收回合 ${relay.currentRound + 1}/${relay.maxRounds} | ${relay.verifier.pendingTag}]

你是 **独立验收机（Verifier · 严格只读业务代码）**。
- 目标：${relay.goal}
- 待验分支：\`${branch}\`${commitSha ? ` (commit \`${commitSha}\`)` : ''}
- 开发机交接摘要：${latestHandoff?.summary || '请拉取最新提交核验'}
- 验证提示：${latestHandoff?.verificationHint || '按项目类型启动预览录屏或运行测试'}
${retryNotice}
## 第一步：同步代码
${syncStep}

## 第二步：智能实测验收
${verifyStrategy}

## 验收标准（只按这几条打勾）
${formatList(relay.contract?.acceptanceCriteria, `按任务目标达标：${relay.goal}`)}

## 明确不做清单（严禁拿这些打回）
${formatList(relay.contract?.nonGoals, '禁止借机要求加新功能或做无关大重构')}

## 已锁定通过项（仅做防回归确认，严禁反复横跳）
${formatList(lockedTitles, '（暂无）')}
${humanNote ? `\n## 老板最新插话（最高优先级）\n${humanNote}\n` : ''}

## 验收铁律
1. **严禁修改业务代码**。
2. 每条 \`P0\`/\`P1\` 必须附具体客观 \`evidence\`（录屏/截图路径、报错文本或复现步骤），空口挑刺会被系统拒收。
3. **禁止因 \`P2\` 打回**：若无真实 \`P0\`/\`P1\`，必须给 \`"verdict": "approve"\`。
4. 若因**私有仓缺 GitHub 授权**或**缺少本地 \`.env\` 私密密钥**导致无法拉取/运行，请勿强行打回，直接在第 1 行输出：
   \`<<<RELAY_BLOCKER {"code":"GIT_AUTH_REQUIRED或ENV_MISSING","message":"清晰说明缺少什么"} >>>\`

## 必须在回复第 1 行用单行紧凑 JSON 输出验收区块（打回 < 600 字；通过时可含 \`boss_report\` < 1400 字）
- **重要（仅当 \`"verdict": "approve"\` 时必填 \`boss_report\`）**：用**100% 面向非技术老板的大白话中文**撰写（禁止出现变量名、函数名、文件路径、\`P1\` 等术语），包含：
  - \`headline\`：1 句人话总评（说清改成了什么样、能不能直接用）
  - \`highlights\`：3～5 条人话亮点（新做了什么、怎么方便用户）
  - \`how_to_use\`：2～3 步手机上手指引
  - \`fixed_plain\`：过程中拦下并修好的真坑对照 \`[{"title":"原本的问题(人话)","fix":"现在改好的效果(人话)"}]\`
  - \`screenshot_notes\`：每张截图文件名对应的 1 句中文解说 \`{"01_home.png":"首页：手机一句话配好整套功能"}\`
  - \`preview_html\`：若为网页/H5 项目，优先填构建后的可试玩入口 HTML 相对路径（如 Vite/React 填 \`"dist/index.html"\`，纯静态页填 \`"index.html"\`）
<<<RELAY_REVIEW
{"verdict":"approve或request_changes","summary":"1句话验收结论","issues":[{"severity":"P0/P1/P2","title":"问题","evidence":"客观证据","location":"位置"}],"screenshots":["/abs/path/01_home.png","/abs/path/02_result.png"],"video_path":"/abs/path/recording.mp4","passed_items":["已达标项"],"telemetry":{"overflowX":0,"consoleErrors":0,"httpErrors":0},"boss_report":{"headline":"人话总评","highlights":["亮点1","亮点2"],"how_to_use":["步骤1","步骤2"],"fixed_plain":[{"title":"原本问题","fix":"现在效果"}],"screenshot_notes":{"01_home.png":"中文画面说明"},"preview_html":"dist/index.html"}}
>>>`
}
