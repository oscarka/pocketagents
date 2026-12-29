# PocketAgents vs 字节 TRAE SOLO Mobile vs Orca vs OpenClaw（2026 客观实测对比）

> 基于 **PocketAgents v1.2.32** · [免安装在线交互 Demo](https://pocketagents.agentrun.vip/?demo=1&lang=zh) · [GitHub (MIT 开源)](https://github.com/oscarka/pocketagents)

在电脑上跑长耗时 AI 编程任务（重构、全量单测、多机构建）时，市面上的远程/移动端方案各自走的是完全不同的架构路线。下面只讲可复现的硬事实和各自真实适用边界，不拉踩、不注水。

## 一句话选型指南

- **选 PocketAgents**：你已经在自己的 Mac / Windows / Linux 电脑上用 **Claude Code、OpenAI Codex、Antigravity IDE、DeepSeek Harness (DSH) 或 WorkBuddy**，想要一个 **100% MIT 开源自托管、零第三方云端中转、同时自带 MCP 手机在环工具** 的手机控制台（`npx pocketagents`）。
- **选字节 TRAE SOLO Mobile**：你主力 IDE 就是字节 TRAE，且希望直接使用大厂托管云沙盒和官方原生 App，不在意闭源与生态绑定。
- **选 Orca**：你大部分时间都在电脑桌面端工作，核心诉求是在一个桌面 GUI 里并行管理多个 git worktree 编程会话。
- **选 OpenClaw**：你希望把通用自主 Agent 网关直接挂进 Telegram / WhatsApp / Slack 等聊天工具里长期运行。

## 核心能力与架构对比矩阵

| 对比维度 | PocketAgents | 字节 TRAE SOLO Mobile | Orca | OpenClaw |
| :--- | :--- | :--- | :--- | :--- |
| **开源与托管方式** | **MIT 开源 · 100% 自托管**（局域网 / Railway / VPS / Docker / NAS） | 闭源 · 字节官方云端托管 | 开源桌面端应用 | 开源自托管网关 |
| **第三方云端代码/对话中转** | **零中转**（仅在你自己的电脑与自建 Hub 间流转） | 必须经过字节云端与账号 | 本地桌面为主 | 需经过对应 IM 平台消息通道 |
| **跨 Agent 工具中立性** | **同时管 5 大工具**：Claude Code / Codex / Antigravity / DSH / WorkBuddy | 仅限 TRAE SOLO 内部 | Claude Code / Codex / Gemini CLI | 通用 Agent 网关 |
| **手机端审批与决策体验** | 滑卡批阅、一键放行 Bash/Edit/MCP、多选架构题弹窗、高危 3 位语音码护栏 | 移动端 Diff 审阅与指令接力 | 桌面优先，移动端辅助 | 以聊天窗口指令回复为主 |
| **原生 MCP 人类在环工具** | **内置 `npx -y pocketagents mcp`**：`ask_human_on_phone`、`notify_phone`、`send_preview_to_phone`、`relay_to_host` | 无中立 MCP 暴露 | 无中立 MCP 暴露 | 需自定义插件/Webhook |
| **语音遥控（BYOK）** | **自由自带 Key**（阿里云百炼 / Gemini / 火山豆包语音 / OpenAI / Ollama）+ 边走边听模式 | 字节内置闭源语音 | 无内置语音交互 | 依赖第三方插件 |
| **华为 / 国行安卓锁屏通知** | **1 次扫码自动建飞书双向机器人**（`npx pocketagents feishu bootstrap`）+ iOS Web Push / APNs | 官方 App 原生推送 | 未针对无 FCM 手机适配 | 依赖聊天软件本身推送 |
| **多台电脑统一遥控** | **支持**（Mac mini + 笔记本 + Windows/Linux 同屏切换，每台主机独立 `hst_...` 隔离令牌） | 配对电脑 + 官方云沙盒 | 单机桌面工作树为主 | 多节点网关 |
| **手机大文件与加密分享** | **支持**（Markdown / PDF / HTML 交互沙盒 / WebRTC P2P 与 HLS 视频 / 客户端 AES-256-GCM 加密回放） | 代码 Diff 预览为主 | 桌面端文件浏览器 | 基础聊天附件 |
| **免安装真机体验** | **支持**（[3 秒免登录交互沙盒](https://pocketagents.agentrun.vip/?demo=1&lang=zh)） | 需注册账号并安装 App | 需本地安装桌面端 | 需自行部署网关 |

## PocketAgents 的坦诚边界（提前说清楚）

1. **局域网 HTTP 限制**：在同 Wi-Fi 下执行 `npx pocketagents` 5 秒即可扫码审批和发指令，但手机浏览器会拦截非 HTTPS 局域网 IP 的麦克风和 Web Push；要开启 4G/5G、按住说话和锁屏推送，需要固定 HTTPS（如 Railway 一键部署或自有 VPS 反代）。
2. **不是云端替代 IDE**：PocketAgents 是中立的手机遥控与审批控制面，不托管你的大模型、也不提供云端算力沙盒，所有代码和 Agent 始终跑在你自己的电脑上。
3. **可与 OpenClaw / 桌面编排器共生**：因为 PocketAgents 暴露了标准 stdio MCP（`npx -y pocketagents mcp`），你可以直接把它挂给任何支持 MCP 的 Agent 当“原生手机审批 + 锁屏提醒 + 加密报告预览层”。

## 直接发给你的 Agent 帮你装（10 秒上手）

把下面这句话复制发给你的 **Claude Code / Codex / Antigravity / Cursor**：

> 帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收任务完成通知。请先只读执行 `npx pocketagents setup --json`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。
