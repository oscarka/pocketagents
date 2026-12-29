<div align="center">
  <img src="docs/assets/hero-banner-zh.svg" alt="PocketAgents — 手机遥控 Claude Code、OpenAI Codex、Antigravity IDE 与 DeepSeek Harness" width="100%" />

  <p align="center">
    <strong>PocketAgents</strong> —— <strong>把电脑上正在跑的 <a href="#支持的-ai-编程工具">Claude Code、OpenAI Codex、Antigravity IDE、DeepSeek Harness (DSH) 与 WorkBuddy</a> 装进手机口袋 —— 100% 开源自托管、零第三方中继。<br/>手机滑卡批阅、<code>🎧 边走边听 (Beta)</code> 随行语音总管与悬浮迷你条、统一 BYOK 模型池独立调度、文件/Markdown 增强导出，并支持零信任「手机审批门禁」。</strong>
  </p>

  <p align="center">
    <a href="https://pocketagents.agentrun.vip/?demo=1&amp;lang=zh"><img src="https://img.shields.io/badge/%E2%9C%A8_%E5%9C%A8%E7%BA%BF%E4%BA%A4%E4%BA%92%E4%BD%93%E9%AA%8C_Demo-%E5%85%8D%E5%AE%89%E8%A3%85%E7%A7%92%E5%BC%80-10b981?style=for-the-badge" alt="在线交互体验 Demo" height="32" /></a>
    &nbsp;
    <a href="https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p&amp;utm_medium=integration&amp;utm_source=template&amp;utm_campaign=generic"><img src="https://railway.com/button.svg" alt="Deploy on Railway" height="32" /></a>
  </p>

  <p align="center">
    <strong>⚡ 5 秒连上你自己的 Mac / Windows / Linux（同一 Wi-Fi · 终端直接打印二维码 · 零配置）：</strong>
  </p>

```bash
npx pocketagents
```

  <p align="center">
    <sub>自动启动本地总控台、自动发现本机 Claude Code / Codex / Antigravity / DSH 会话，并在终端打印手机扫码免密二维码。</sub>
  </p>

  <p align="center">
    <strong>🤖 更省事：直接把下面这句话发给你的 AI Agent（Claude Code / Codex / Antigravity / Cursor），让它替你装好：</strong>
  </p>

```text
帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收任务完成通知。请先只读执行 `npx pocketagents setup --json`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。
```

  <p align="center">
    <sub>🔌 <strong>原生 MCP 手机在环工具：</strong>给任何支持 MCP 的 Agent 接入 <code>npx -y pocketagents mcp</code>，即可解锁 <code>ask_human_on_phone</code>（手机拍板）、<code>notify_phone</code>（锁屏提醒）、<code>send_preview_to_phone</code>（加密报告直达手机）与 <code>relay_to_host</code>（多机接力） · <a href="./docs/compare.zh-CN.md">与 TRAE SOLO Mobile / Orca / OpenClaw 客观对比</a> · <a href="./llms.txt">llms.txt</a></sub>
  </p>

  <p align="center">
    <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" />
    <a href="https://www.npmjs.com/package/pocketagents"><img src="https://img.shields.io/badge/npm-pocketagents-cb3837?logo=npm&logoColor=white" alt="npm package" /></a>
    <img src="https://img.shields.io/badge/%E6%94%AF%E6%8C%81%E7%94%B5%E8%84%91-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20NAS%20%7C%20%E6%A0%91%E8%8E%93%E6%B4%BE-0f766e" alt="支持平台" />
    <img src="https://img.shields.io/badge/node-%3E%3D20-43853d?logo=node.js&logoColor=white" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/%E6%8E%A7%E5%88%B6%E5%8F%B0%E7%95%8C%E9%9D%A2-%E4%B8%AD%E8%8B%B1%E5%8F%8C%E8%AF%AD%E8%87%AA%E5%8A%A8%E8%AF%86%E5%88%AB-2563eb" alt="中英双语控制台" />
  </p>

  <p align="center">
    <a href="./README.md">🇺🇸 English</a> · <strong>🇨🇳 简体中文</strong> · <a href="https://pocketagents.agentrun.vip/?demo=1&amp;lang=zh">✨ 在线 Demo</a> · <a href="./docs/compare.zh-CN.md">⚖️ 竞品对比</a> · <a href="./llms.txt">🤖 llms.txt</a> · <a href="./firmware/folotoy-passport/README.zh_CN.md">🪪 FoloToy 随身硬件</a> · <a href="#三步快速上手">4G/5G 跨网部署</a> · <a href="#支持的-ai-编程工具">支持工具</a> · <a href="#ai-能力架构与-beta-功能说明">AI 与 Beta 说明</a> · <a href="#最近版本更新记录">版本更新</a> · <a href="#常见问题">常见问题</a>
  </p>
</div>

<br/>

<table align="center">
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/screen-sessions-zh.png" width="250" alt="五大 AI 工具统一会话列表与置顶对话" /><br/>
      <sub><strong>① 五大工具会话一屏总览</strong><br/>统一看管 Claude Code、Antigravity IDE、Codex、DSH 与 WorkBuddy，支持原生「📌 置顶对话」与完结未读</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/screen-triage-zh.png" width="250" alt="滑卡批阅模式：右滑批准命令、多选题与未读结论" /><br/>
      <sub><strong>② 滑卡批阅模式（Swipe Triage）</strong><br/>像刷卡片一样右滑放行命令、回答多选架构题，或长按语音告诉 AI 改怎么干</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/screen-approve-zh.png" width="250" alt="手机审批命令、微信式按住说话与语音播报" /><br/>
      <sub><strong>③ 审批 · 语音插话 · 听回复</strong><br/>手机点一下拍板执行，内置按住说话语音输入、<code>🔊 播报</code> 听结论与 HTML 沙盒交互预览</sub>
    </td>
  </tr>
</table>

<div align="center">
  <br/>
  <img src="docs/assets/live-demo-zh.gif" alt="15 秒真机流程演示：电脑卡在终端命令确认，手机点一下批准立即跑完单测并同步结论" width="100%" />
  <br/>
  <sub><strong>🎬 15 秒完整流程演示：</strong>左边电脑卡在单测命令授权 → 打开右侧手机控制台点一下 <code>Submit ↵</code> 批准 → 左边电脑瞬间继续跑完 42 项单测并把最新结论同步回手机。</sub>
</div>

---

## 为什么要做这个？

当你在电脑上用 **Claude Code**、**OpenAI Codex**、**Antigravity IDE**、**DeepSeek Harness (DSH)** 或 **腾讯 WorkBuddy** 跑一个长任务（重构代码、跑全量测试、部署服务）时，人一离开工位往往就会遇到这些痛点：

- **卡在弹窗干等**：AI 跑到一半弹出一个 *"是否允许执行 `npm run test:integration`？"* 或弹出一个多选确认框，你不点同意它就一直停在那里。
- **出门在外两眼一抹黑**：下楼买咖啡、在地铁上或躺在沙发上时，想看一眼任务跑完没有、按住语音像发微信一样说一句补充指令、传一张手机截图，或者发现跑偏了立即叫停。
- **多台电脑来回切**：公司一台 Mac、家里两台 Mac mini 都在跑任务，想在一个手机页面里统一看管。

**PocketAgents** 把你电脑上正在跑的 AI 编程会话装进手机浏览器里 —— 内置**微信同款「按住说话」语音转文字与 `🔊 播报` 听回复**（支持**聊天语音**独立选配模型）、统一的 BYOK **「AI 模型与供应商」** 全局池（自由接入火山豆包 ASR 2.0 / TTS 3.0、Gemini、DeepSeek、OpenAI 兼容接口）、可选 **`🎧 边走边听 (Beta)`**（带可收起悬浮迷你条与高危命令 1ms 3 位语音确认码护栏）与 **`🎯 目标副驾插件 (Beta)`**、**零信任手机审批门禁与入侵推送告警**，支持 iOS 16.4+ 添加到主屏幕开启原生锁屏推送与中英文自动切换。

> **🪪 随身实体硬件遥控器（可选）**：已内置开源 **FoloToy AI Passport** 专属固件（无需掏手机，抬手按三键即可看进度、审批、选中文多选题、高危 3 位码拦截与语音对讲），详细刷机与配网教程见 [firmware/folotoy-passport/README.zh_CN.md](./firmware/folotoy-passport/README.zh_CN.md)。

---

## 先花 10 秒搞懂：自托管架构（不依赖任何第三方厂商中转）

整个系统只有两个极轻量的部分，控制权完全掌握在你自己手里：

```
┌──────────────────────────┐        HTTPS / 实时 SSE         ┌─────────────────────────────────┐
│     📱 你的手机 PWA      │  ◄─────────────────────────────►  │   🏠 你自己部署的控制台 Hub     │
│  审批 · 插话 · 查代码    │                                   │  (本机 / NAS / VPS / 你的云端)  │
└──────────────────────────┘                                   └────────────────┬────────────────┘
                                                                                │ 电脑主动向外连接 (免公网 IP)
                                                       ┌────────────────────────┴────────────────────────┐
                                                       ▼                                                 ▼
                                      ┌─────────────────────────────────┐               ┌─────────────────────────────────┐
                                      │ 💻 电脑 A (公司 MacBook-Pro)    │               │ 💻 电脑 B (家里主机 Mac-Studio) │
                                      │ DSH · Antigravity · Codex       │               │ DSH · Codex · WorkBuddy         │
                                      └─────────────────────────────────┘               └─────────────────────────────────┘
```

1. **控制台 (`Control Hub`)**：一个零外部依赖的轻量级 Node.js 网页服务，由你自己选择部署位置（首选 Railway 一键上云，也可部署在你自己的 VPS + Cloudflare CDN、NAS、本机电脑或 Cloud Run 上），不需要绑定到任何第三方厂商统一托管的 SaaS 中转服务。
2. **电脑端后台服务 (`connect-host.sh`)**：在你写代码的 Mac / Linux 电脑上用一行命令装好的后台小助手。它负责读取本机正在跑的 AI 任务并主动连上你的控制台（因此**你的电脑不需要公网 IP，也不用配路由器端口映射**）。

> **透明的数据边界说明**：你自己部署的控制台 Hub 会在内存中保存近期会话元信息与活跃对话快照，以便手机端秒开查看；你的项目完整源代码、截图与演示视频留在电脑本地，仅当你在手机里点开时通过独立反向 HTTP 流式隧道按需读取（支持 `HTTP 206 Range` 视频拖动分片秒播、长截图保真智能缩略图，以及不暴露主密码的短效只读 `mediaTicket` 票据）。生成的回放分享链接 (`/share/:id#k=...`) 采用浏览器端 AES-256-GCM 端到端加密。完整边界说明见 [`SECURITY.md`](./SECURITY.md)。

---

## 三步快速上手

> **⚡ 5 秒本机体验（一行 `npx pocketagents` 终端出码 · 支持 Claude Code / Codex / Antigravity / DSH / WorkBuddy · 零配置）**：
> ```bash
> npx pocketagents
> ```
> 无需 `git clone`、无需云服务器、无需写配置：3 秒内自动启动本地总控台 + 扫描本机 AI 编程会话（自动装配 Claude Code 手机审批 Hook），并**直接在终端里打印手机可扫二维码**，手机连同一 Wi-Fi 扫一扫即刻免密遥控！
>
> **🔌 各端原生插件直装（基于 GitHub 仓库分发 · 无需第三方商店审核）**：
> - **Antigravity**：
>   ```bash
>   git clone --depth 1 https://github.com/oscarka/pocketagents ~/.gemini/config/plugins/pocketagents
>   ```
> - **Claude Code** *（自带零阻塞 `PermissionRequest` 手机审批 Hook 与 `pocketagents` 技能）*：
>   ```text
>   /plugin marketplace add oscarka/pocketagents
>   /plugin install pocketagents@pocketagents
>   ```
> - **OpenAI Codex** *（内置 `.agents/plugins/marketplace.json` 与 `.codex-plugin/plugin.json`）*：
>   在 Codex `/plugins` 中添加 `oscarka/pocketagents` 即可自动识别 `plugins/pocketagents`。
> - **DeepSeek Harness (DSH &gt;= 0.2.0)** *（也可直接在 **DSH 插件市场** 搜索安装）*：
>   ```bash
>   dsh plugin --profile desktop add github:oscarka/pocketagents
>   # 若使用 dsh web，可将 desktop 换成 web
>   ```
> - **🤖 装完插件可直接“动嘴让 AI 帮你配”**：内置 `pocketagents` 技能支持 DSH / Claude Code / Codex / Antigravity 直接查环境（`npx pocketagents status`）并用防泄露命令安全配置语音与飞书（`npx pocketagents voice setup --provider volcengine_voice --api-key-env VOLC_KEY`、`npx pocketagents feishu setup`），严格遵循三档安全红线（命令行明文密钥参数硬拦截；成员共享、改主密码、关闭手机审批门禁等高危操作仅指引不静默代操）。
> 想出门在外用 **4G/5G 跨网 24 小时随时遥控多台电脑**？按下面 3 步部署你自己的云端总控台：

### 第 1 步：启动你的控制台（4 种方式任选其一）

你可以根据自己的使用场景，从下面 4 种方式里选最顺手的一种启动控制台：

#### 🌟 方式 A：Railway 网页一键部署（首选推荐 · 免装命令行，1 分钟搞定 24 小时 4G/5G 跨网远控）
如果你想在地铁、咖啡馆用手机 4G/5G 随时遥控家里或公司的电脑，又不想在本地折腾云平台 CLI 或自己维护服务器，直接点击本页顶部的 **Deploy on Railway** 按钮（或[直接打开官方一键模板](https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p&utm_medium=integration&utm_source=template&utm_campaign=generic)）：
- 模板会自动预生成随机强密码 `HUB_TOKEN`（你也可以在部署页直接改成自己好记的强密码）。
- 点一下 **Deploy** 约 1 分钟即自动分配公网 `https://` 域名，原生支持 SSE 实时长连接，多台电脑 24 小时在线常驻费用固定可控（Hobby 计划约 $5/月）。

#### 🏠 方式 B：克隆代码在电脑本机直接跑（最快 30 秒体验 · 同一 Wi-Fi 下 0 成本）
不需要云服务器，也不需要装 Docker。只要电脑有 Node.js（>= 20），克隆仓库加密码参数直接启动：

```bash
git clone https://github.com/oscarka/pocketagents.git
cd pocketagents

# 把「自定义一个密码」换成你自己的密码
HUB_TOKEN="自定义一个密码" PORT=8080 npm start
```
终端会同时打印出本机地址 `http://localhost:8080` 和局域网地址 `http://192.168.1.x:8080`。

#### 🐳 方式 C：自有云服务器 / VPS / NAS / 树莓派（Docker 或搭配 Cloudflare CDN / 隧道）
如果你有自己的轻量云服务器 / VPS（推荐搭配 Nginx + Cloudflare 边缘 CDN 开启 HTTP/2 &amp; HTTP/3 加速）、群晖 NAS 或软路由，可以直接用一行 Docker 命令启动（或者本机 `npm start` 搭配 `cloudflared` / `cpolar` / `Tailscale`）：

```bash
docker run -d --name pocketagents-hub \
  --restart unless-stopped \
  -p 8080:8080 \
  -v dsh-hub-data:/data \
  -e HUB_TOKEN="自定义一个密码" \
  ghcr.io/oscarka/pocketagents:latest
```

#### ☁️ 方式 D：Google Cloud Run 云端脚本部署
如果你习惯使用 GCP `gcloud` 命令行部署，可直接运行项目自带的一键脚本（提示：由于接入的电脑守护进程会 24 小时保持 SSE 与心跳长连接，电脑在线期间 Cloud Run 实例会保持常驻计费而不会缩容到 0；多机长期在线更推荐上面的 Railway 或轻量 VPS 方案）：

```bash
git clone https://github.com/oscarka/pocketagents.git
cd pocketagents

# 把 your-gcp-project-id 换成你的 Google Cloud 项目 ID，密码换成你自己的密码
GCP_PROJECT_ID="your-gcp-project-id" \
HUB_TOKEN="自定义一个安全密码" \
./deploy-cloudrun.sh
```
脚本跑完后会直接打印出你的专属 `https://dsh-remotecontrol-hub-xxx.run.app` 控制台网址。

<div align="center">
  <img src="docs/assets/step1-login-zh.png" width="260" alt="第 1 步：打开控制台网页并输入管理密码解锁" /><br/>
  <sub><strong>第 1 步对应画面：</strong>在电脑浏览器打开你的控制台网址，输入刚才设置的 <code>HUB_TOKEN</code> 密码解锁（右上角可随时一键切换中/英文）。</sub>
</div>

---

### 第 2 步：把你的电脑连上控制台（复制一行命令回车）

在电脑浏览器解锁进入控制台后，首页会直接显示**「💻 本机未接入 · 3 步开启手机远控」**引导卡片（自带 15 分钟有效的配对码）：

1. 点击卡片上的 **「📋 复制一行安装命令」**（如果你刚才已经克隆了仓库，也可以点「📋 已克隆仓库用此条」）。
2. 打开你电脑的终端（Terminal），粘贴并回车：
   ```bash
   curl -fsSL https://你的控制台网址/install.sh | bash -s -- --code ABCD-1234
   ```
3. 脚本会自动为这台电脑申请独立凭证、注册开机后台自启服务，2 秒内网页就会自动刷新显示「电脑已接入」！

<div align="center">
  <img src="docs/assets/step2-pair-zh.png" width="260" alt="第 2 步：复制控制台上的一行接入命令" /><br/>
  <sub><strong>第 2 步对应画面：</strong>直接点击卡片上的「📋 复制一行安装命令」到电脑终端粘贴运行，无需手动改任何配置文件。</sub>
</div>

---

### 第 3 步：拿出手机扫码，免密直接遥控

1. 在电脑浏览器的控制台页面上，点击 **「📱 手机扫码登录」**。
2. 拿出手机打开相机扫一扫屏幕上的二维码 —— **不用在手机上敲长密码**，扫码即刻解锁进入！
   - *贴心防坑*：如果你在电脑上是用 `http://localhost:8080` 打开的，弹窗会自动识别并把二维码网址切换为你电脑的局域网 IP（如 `http://192.168.1.x:8080`），确保手机连同一 Wi-Fi 时一扫就能通。
3. **iPhone 锁屏通知（强烈推荐）**：在手机 Safari 点底部 **「分享 → 添加到主屏幕」**，从桌面图标打开进入 **「设备与设置 → 📲 开启推送」**，任务跑完或需要你拍板时手机锁屏就会直接弹窗提醒。

<div align="center">
  <img src="docs/assets/step3-qr-zh.png" width="260" alt="第 3 步：手机相机扫码免密登录" /><br/>
  <sub><strong>第 3 步对应画面：</strong>点击「📱 手机扫码登录」，用手机相机扫一扫即可免输密码直接登录。</sub>
</div>

---

## 支持的 AI 编程工具

电脑接入后，后台服务会自动扫描并同步你电脑上以下 6 款工具的真实会话：

| AI 编程工具 | 手机看实时进度 | 新建 / 续聊发指令 | 紧急停止 | 手机批准命令与多选题弹窗 | 运行中实时插话 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **DeepSeek Harness (DSH)** | ✅ | ✅ | ✅ | ✅ *(支持命令审批 + `ask_user_question` 多选卡 + 方案确认卡)* | ✅ |
| **Antigravity IDE** | ✅ | ✅ *(Connect-RPC + 官方 `agy` ACP 桥接)* | ✅ | ✅ *(Connect-RPC + `agy` ACP + 原生按键兜底)* | ✅ |
| **OpenAI Codex** | ✅ | ✅ *(`codex app-server` + `codex exec` 兜底)* | ✅ | ✅ *(通过 `app-server` JSON-RPC 支持命令审批与提问卡)* | ✅ |
| **Tencent WorkBuddy** | ✅ | ✅ *(ACP HTTP+SSE)* | ✅ | ✅ *(支持 ACP 权限确认弹窗)* | ✅ |
| **Claude Code** | ✅ | ✅ *(通过 `claude --resume`)* | ✅ | ✅ *(官方 `PermissionRequest` Hook：支持 Bash、Edit、Write、MCP 与 `AskUserQuestion`)* | — |
| **豆包电脑版 (`Doubao Desktop`)** | ✅ *(只读观测)* | — | — | — | — |

---

<a id="ai-能力架构与-beta-功能说明"></a>
## AI 能力架构与 Beta 功能说明

随着 AI 辅助能力持续增加，PocketAgents 在 **设置 → AI 与功能** 中将「模型凭证管理」与「具体业务功能」彻底解耦：

- **全局统一「AI 模型与供应商」池**：所有 BYOK 密钥只需维护一份（支持 Google Gemini、火山豆包 Seed-ASR 2.0 / Seed-TTS 3.0、阿里云百炼 Qwen Omni 实时通话、Deepgram Nova-3、DeepSeek、方舟 Ark、OpenAI、OpenRouter、Ollama 等，AES-256-GCM 本地加密存储），支持页内一键连通性探测，并在每张供应商卡片上清晰标注当前已被哪些功能调用。
- **底部中控位自适应切换**：未配置可用云端 AI 语音密钥时，底部中间保留经典 **`📂 项目文件`** 入口，不给纯远控用户制造多余入口；配置并启用云端 AI 密钥后，自动升级为悬浮 **C 位 AI 指挥中枢**（顶栏 `🎧` 快捷按钮与设置页模型库随时可用）。
- **独立「聊天语音」配置**：聊天输入框的语音听写（STT）与消息朗读（`🔊 播报` TTS，支持 `1x–3x` 原地实时变速）与随行模式完全解耦，可各自独立指定模型，或任一项保持手机免费原生语音。
- **`🎧 边走边听 (Beta)`**：支持实时流式听写与一键端到端 Realtime 通话、零流量本地人声唤醒值守、Apple Music 风格可折叠**悬浮迷你条**、3 档播报详略度，以及高危命令 1ms 确定性 3 位语音确认码（`L2`）护栏。
- **`🎯 外部扩展插件（协议 v1.1）`**：支持按工作区白名单同时挂载多个外部辅助插件（关闭时零性能与界面占用），并在回复下方展示建议与受限反向发消息（严格拦截审批与文件读写）。

> [!IMPORTANT]
> **关于「边走边听 (Beta)」—— Web 端权限限制与完整 iOS 客户端说明**
>
> 受限于手机浏览器沙盒与 iOS 系统后台挂起策略，**纯 Web / Safari 添加到主屏幕端**在锁屏状态、或切去其他 App 刷视频/听歌时，系统可能会暂停后台音频会话、限制压低其他 App 音量混音，或拦截后台麦克风唤醒权限。
>
> **「边走边听 (Beta)」的完整免手操体验**（锁屏/后台静默唤醒播报、看视频时自动压低混音并恢复、点推送直达语音回复）目前运行在我们私有的**原生 iOS 伴侣 App** 上（本开源仓库仅包含 Web / 控制台 / 电脑端代码，未上传 iOS 客户端工程）。
>
> 👉 **如果你需要体验完整版原生 iOS 客户端（TestFlight / 内测）**，欢迎直接在 [GitHub Issues](https://github.com/oscarka/pocketagents/issues) 或 [Discussions](https://github.com/oscarka/pocketagents/discussions) 留言告诉我们！

### 使用与部署注意事项

- **语音与推送需 HTTPS**：手机浏览器在局域网明文 `http://192.168.x.x` 下会拦截麦克风授权（`getUserMedia`）与 iOS 主屏幕 Web Push 推送。同一 Wi-Fi 下 `npx pocketagents` 可直接体验审批与对话；如需完整语音输入和锁屏推送，请通过 HTTPS 部署（如 Railway 一键部署、Cloudflare Tunnel 或自有反向代理）。
- **Antigravity IDE 2.0（`agy` ACP 协议）**：已适配 Antigravity 2.0 官方 `agy` CLI 的 ACP 桥接，并在手机设置中支持一键安装 `agy CLI`。若电脑端 IDE 已提前打开了某个旧标签页，在手机远程回复后回到电脑只需切换一下标签或刷新窗口即可同步最新内容。
- **安全与电量/费用建议**：公网部署请务必设置高强度 `HUB_TOKEN` 并在手机设置中开启 **「新设备 / 新电脑接入需我手机审批」**；语音审批建议保持 **L2 高危 3 位语音确认码**开启；长时间开启「边走边听 (Beta)」持续收音与云端播报会产生额外耗电与模型 API 调用费用，不用时点结束即可彻底释放。

---

## 🧩 官方插件目录（手机端一键安全安装）

打开手机端 **设置 → 扩展插件 → ➕ 从 GitHub 安装** 粘贴仓库地址即可零信任预检安装；装好一台电脑后，直接在合并卡片里点 **⚡ 一键同步** 就能同步到其他在线电脑。也可通过 GitHub 话题 [`#pocketagents-plugin`](https://github.com/topics/pocketagents-plugin) 发现更多生态插件：

| 分类 | 插件名（手机端） | GitHub 仓库 | 核心能力 |
| :--- | :--- | :--- | :--- |
| 🎨 **创作与媒体** | **🎬 TapNow Studio** | [`oscarka/pocketagents-plugin-tapnow`](https://github.com/oscarka/pocketagents-plugin-tapnow) | 手机端 Tapies 余额与核价对比、视频/出图参数选型、图片与 MP4 素材直传入库，同步电脑端官方 MCP 与隔离 Chrome 上传器 |
| 🎨 **创作与媒体** | **🎥 LibTV Studio** | [`oscarka/pocketagents-plugin-libtv`](https://github.com/oscarka/pocketagents-plugin-libtv) | 手机端 LibTV Studio 模型/参数/素材/图库抽屉、零依赖 LibTV CLI MCP 桥接、原生图片/MP4/音频直传与 Seedance 2.6/2.5 + Kling 4.5 创作流 |
| 🤝 **多机协作与编排** | **🔁 多机接力** | [`oscarka/pocketagents-plugin-relay`](https://github.com/oscarka/pocketagents-plugin-relay) | 跨电脑 Builder ↔ Verifier 自动接力闭环、6 道防空转硬边界、SQLite 协作黑板 MCP 与无人值守无头 Chrome 录屏审校 |

---

<a id="最近版本更新记录"></a>
## 📅 最近版本更新记录

> 💡 按**自然日**折叠汇总，每条内保留完整子版本号；逐版本详细变更请见 [`CHANGELOG.md`](CHANGELOG.md)。

<details open>
<summary><strong><code>2026-12-22 – 2026-12-28 · v1.2.22 – v1.2.31</code> — WebRTC P2P 稳流与断流无缝 HTTP 续传、黑板大管家、插件零信任前置检查 + LibTV Studio、5G 点推送秒醒与家人共享全能力闭环</strong></summary>

- **WebRTC P2P 大视频稳流、断流无缝 HTTP 断点续传与统一下载体验（`v1.2.31`）**：
  - 宿主机 SCTP 拥塞窗口收敛至 `64–256 KiB` 并完整实现 RFC 4960 Gap Ack Block 标记、快速重传与 `16 KiB` 微节流，手机端增加 4 秒 iOS ICE 断闪宽限期，大幅降低大视频中途断流概率；
  - 新增 **P2P 断流 → HTTP `Range` 无缝断点续传**（保留已收前缀字节不再回零重下）、统一视频下载进度卡与随时取消/防重点击体验、宿主机下载槽位优先与 `20s` 小分片卡死快败自愈，并将前端并发与宿主机槽位 1:1 对齐。
- **黑板超级管家、插件前置依赖一键修复、LibTV Studio 与共享成员体验完善（`v1.2.31`）**：
  - 上线 **双机闭环 Wave 1–2 超级黑板管家**并接入随行语音（Walk Mode），闭环修复 8 项审计缺陷（工具隔离、断流竞态、语音多选护栏、完整英文 i18n 等）；
  - 新增 **GitHub 插件安装期零信任前置检查与一键修复**，推出全新官方创作插件 **[`oscarka/pocketagents-plugin-libtv`](https://github.com/oscarka/pocketagents-plugin-libtv)**；支持共享成员安全查看本人 Antigravity brain `.md` 文档产物并豁免管理员同步条数限制。
- **5G 点推送秒醒破黑洞与零丢态同步（`v1.2.23`, `v1.2.29 – v1.2.30`）**：
  - 唤醒请求切换 `[4s, 7s, 15s]` 阶梯短超时（实测 5G 半开黑洞恢复从 `20.36s` 降至 `4.36s`），新增 iOS 后台态点推送宽限期、`serverBootId` 重启防吞机制与 Hub 重启后长回复秒级全量自愈。
- **家人/团队共享全面覆盖 Antigravity / WorkBuddy / 云端 AI 语音与归档回收站（`v1.2.22`, `v1.2.24 – v1.2.28`）**：
  - 共享成员现已支持勾选开放 **Antigravity IDE**、**WorkBuddy**、管理员云端 AI 语音 / 底部 AI 语音球及 iOS 锁屏/Siri 快捷审批，全链路严格按成员命名空间与工作区隔离；
  - 新增 **已移除成员软删除归档回收站**（一键恢复、无损移交历史对话给管理员、彻底清除与历史孤儿会话认领），并完成两轮纵深安全审计封堵（POSIX 命令解析隔离、Windows `.cmd` 防注入、实时语音毫秒强断与清除墓碑防诈尸）。

</details>

<details>
<summary><strong><code>2026-12-21 – 2026-12-22 · v1.2.16 – v1.2.21</code> — Windows 10/11 与华为丝滑上手、阿里云百炼 Qwen 语音全家桶、飞书一键引导、DSH v0.3 审批与全仓安全/瘦身大加固</strong></summary>

- **全仓安全隔离、语音听写、Windows 适配与包体积大瘦身（`v1.2.21`）**：
  - 纵深加固共享成员隔离（`targetPath` fail-closed、移除成员 `turbo`、宿主机 `hardDenied` 禁自批越界、白名单净化 `cordis.patch.yml`）；修复 WebRTC DTLS 证书指纹 + `CertificateVerify` 签名 + STUN HMAC 认证；封堵 Web Push SSRF；给 `mt2` 绑定 `cwd` 并封堵 `mt4` 无限续期。
  - 修复阿里云百炼（Qwen ASR）/ Deepgram / OpenAI Realtime 按住说话松手报错，消除 TTS 预取与黑板 `RelayGuardError` 未捕获崩溃，修复 Antigravity 负缓存失效狂扫进程表问题，补齐 Windows 端 Claude / Codex / WorkBuddy CLI 探测与无头录屏适配，修复 EN→ZH 切回中文失效并精简首屏包体积（主 JS `-32.5 KB` / 主 CSS `-11.5 KB`），`.dockerignore` 剔除本地截图与 iOS 工程目录。
- **Windows / 华为上手闭环、阿里云百炼 Qwen-TTS &amp; 飞书自动引导（`v1.2.20`）**：
  - 上线 PowerShell 无黑框一键安装（`/install.ps1` + 开机自启 + 免管理员 NTFS Junction DSH 桥接）、局域网真网卡 QR 识别（自动过滤 WSL/Clash/VMware）、国内直连的阿里云百炼 Qwen-TTS/ASR 与 `npx pocketagents feishu bootstrap` 飞书机器人向导。
- **DSH v0.2/v0.3 审批、CUA 与黑板手势（`v1.2.16 – v1.2.19`）**：
  - 完整适配 DSH v0.3 CUA 与 L2 高危语音拦截、多端 `ask_user_question` 提问卡、保留 Antigravity 原生 Always-Allow 选项，并补齐黑板左缘右滑返回与流畅录屏预览。

</details>

<details>
<summary><strong><code>2026-12-20 – 2026-12-21 · v1.2.0 – v1.2.15</code> — 原生内置双机闭环（开发↔验收自动接力）、家人/团队成员安全共享隔离、iOS 列表零重载顺滑修复，以及防泄露语音/状态 CLI 与分层 AI 技能</strong></summary>

- **原生内置「双机闭环」与可视化验收报告（`v1.2.0 – v1.2.12`）**：
  - 无需手动拼黑板插件，在新建任务页一键发起、顶部 **`🔁 闭环`** 筛选胶囊集中追踪：自动调度单机双会话或双机「开发 ↔ 验收」接力循环，内置防空转护栏、无头 Chrome 真实 H.264 录屏验收报告，以及一键合并回 `main`。
- **家人 / 团队共享成员与严格沙箱隔离（`v1.2.0 – v1.2.4`）**：
  - 在 **设置 → 共享成员管理** 一键生成免密邀请链接或网址+密码，按成员严格隔离可用电脑、可用 AI 工具与独立工作区目录（`strictWorkspaceOnly` + `mt4.` 隔离预览票据），成员完全看不到管理员对话、文件、双机闭环与语音密钥配置。
- **iOS Safari / 主屏幕 PWA 零重载滑屏与语音恢复加固（`v1.2.11 – v1.2.14`）**：
  - 根治 iOS Safari 与添加到主屏幕 PWA 退回列表时触发 `history.back` 撞车导致的反复整页重刷，退回 260ms 立即释放隐藏聊天页显存，消除发消息后 `#authOverlay` 空操作抖动，新增顺畅零流量的 `/api/perf/diag` 异常诊断，并加固 iOS 按住说话静音卡死自愈。
- **防泄露配置 CLI 与三档安全 AI 技能手册（`v1.2.15`）**：
  - 新增 `npx pocketagents status`、`npx pocketagents voice status|setup` 与 `npx pocketagents feishu setup`（硬拦截命令行明文密钥参数，仅支持环境变量 / `stdin` 管道与 `0600` 合并写入，自动识别本机与云端 Hub，一步完成写入、实测与聊天/随行自动绑定）。
  - 升级全端共享的 `pocketagents` 技能（`SKILL.md` + 4 份按需读取 `references/*.md` 手册并同步至 Codex），明确绿/黄/红三档权限边界，让 DSH、Claude Code、Codex、Antigravity 装完就能安全帮你配环境。

</details>

<details>
<summary><strong><code>2026-12-19 – 2026-12-20 · v1.1.0</code> — IM 级增量同步与 iOS 顺滑列表、零信任 GitHub 插件包与多机一键同步、统一多插件工具箱/标签页，以及 iOS 真 Markdown 转 PDF 导出</strong></summary>

- **IM 级聊天流畅度与 iOS 列表顺滑升级（`v1.1.0`）**：
  - **一阶段持久化秒开**：云端新增持久化 Gzip 对话库（`hub/core/transcript-store.js`），手机端新增 IndexedDB 本地热缓存（`local-transcript-db.js`）与 `?waitMs=` 指令长轮询，重进历史对话秒开不卡顿。
  - **二阶段增量心跳与瘦身**：宿主机与云端协商 `deltaHeartbeat`，空闲周期零压缩零脱敏，单会话变动仅发增量包，大幅压低云端流量与硬盘占用。
  - **iOS 列表滑动与退出聊天顺滑化**：90 行 Keyed DOM 原地复用、消除无效样式写入、滑动期间延后列表刷新、退出动画后再安全释放聊天 DOM，彻底告别退回列表上下滑卡顿。
- **零信任 GitHub 插件包、统一「🧩 插件工具箱」与多机协作工作台（`v1.1.0`）**：
  - **两步零信任远程装插件 + 多电脑一键同步**：在 **设置 → 扩展插件** 填入 GitHub 仓库即可在隔离目录静态预检（禁 Git Hook、禁符号链接、L2 含本机组件强制 4 位确认码并锁定 Commit SHA），支持伴生电脑组件同步、远程检查更新/启停/卸载，并在插件卡片与安装完成页提供 **「⚡ 同步到其他电脑」** 一键直达预检。
  - **统一「🧩 插件」工具箱与多卡片标签页**：底栏永不挤爆，本对话未用时安静显示 `🧩 插件`，生效后亮绿点计数 `🟢 🧩 插件 (N)`；工具箱内明确区分 **`⚪ 未在当前对话使用` 与 `🟢 本对话生效中`**，多张结果卡片自动合成为顶部标签页不挡聊天，手机全屏聊天点「管理插件 ›」平滑直达设置页。
  - **通用多机协作工作台**：懒加载交互工作台同时支持计费/创作类（余额核价、素材库、16:9 预览、手机上传图片/MP4）与通用非计费协作类（隐藏余额条、跨电脑选会话、外部 HTTP `actionId` 派发、严格工作区白名单隔离与 6,000 字完整长回复透传）。
- **iOS 主屏幕 PWA 真正的 Markdown → PDF 离线导出（`v1.1.0`）**：
  - 新增零依赖懒加载 PDF 1.4 生成器（`markdownPdfExport.js`），彻底修复 iOS 主屏幕 PWA 点「导出 PDF」无反应的问题，完整支持中文/Emoji、提示块、跨页重复表头表格、代码块与内嵌预览截图，首次点击直呼系统原生分享/存储面板。

</details>

<details>
<summary><strong><code>2026-12-18 · v1.0.9</code> — 非视频文件预览与保存统一缓存合流 + 全局「对话同步与显示」设置（置顶不占名额、超期自动隐藏与分工具条数热调）</strong></summary>

- **全局「对话同步与显示」设置页（`v1.0.9`）**：
  - 在 **设置 → 通知与通用 → 对话同步与显示**（完整适配中英文与浅/深色主题）新增免重启实时配置，修改后自动保存至云端并 1 秒内下发全部在线电脑刷新：
    - **置顶与活跃对话不占名额（默认开启）**：置顶、运行中、待审批对话永远保留，不再扣减普通未置顶名额，彻底根治置顶较多时取消置顶立刻消失的问题；
    - **隐藏超期未动对话（仅未置顶）**：支持 `不限` / `近 30 天` / `近 14 天` / `近 7 天` 自动收起陈旧闲置对话（置顶与运行中对话不受天数限制）；
    - **各工具保底条数自由调（`0–60`，步进 5）**：Antigravity、DSH、WorkBuddy、Codex、Claude Code、豆包各自独立调节（设 `0` 仅留置顶/活跃），电脑本地解析缓存同步动态扩容不费电。
- **非视频文件预览与保存统一缓存 + 并发合并下载（`v1.0.9`）**：
  - PDF、Word（`.docx`）、PPT（`.pptx`）、无损原图及其他非视频文件在预览加载与各处保存按钮间共用同一份下载字节（内置 `40 MB / 12 文件 / 10 分钟` LRU 内存上限；视频仍保持边下边播与下载原片分离）；
  - 边加载边点保存自动合并为单次下载并共享进度（关预览不断保存），看完点保存 0ms 命中缓存，iPhone 首次点击直接弹出系统分享/存储面板；云端内存缓存同步支持 `download=1` 与分段 `Range` 命中，不再重复回电脑读盘。

</details>

<details>
<summary><strong><code>2026-12-16 – 2026-12-17 · v1.0.8</code> — Antigravity 交互视图直出、手机多格式文档上传、MD 播报与相册返回栈、长对话零重排增量渲染与审批自定义输入修复</strong></summary>

- **Antigravity Generative UI 内联交互卡片（`<agent-embed>`）（`v1.0.8`）**：
  - 聊天流与 Markdown 文档内直接渲染隔离沙箱交互 HTML 视图，自适应浅色/深色语义主题、自动测量高度并由云端 Hub 代理缓存 Tailwind 静态资源（`/sandbox-vendor/tailwindcss.min.js`），手机弱网也能稳出图。
- **手机端多格式文档上传（最高 20 MB）（`v1.0.8`）**：
  - 发指令时支持从手机直接选传 PDF、Word（`.docx`/`.doc`）、PPT（`.pptx`/`.ppt`）、Excel（`.xlsx`/`.xls`/`.csv`）、TXT、MD 与 ZIP 文件（自动拦截可执行脚本），宿主机按真实扩展名落盘至 `.dsh-uploads` 并自动告知 AI 路径，同时对旧版守护进程做好兼容防错。
- **Markdown 文档预览三大体验升级（`v1.0.8`）**：
  - 打开 MD 文档支持一键全文语音播报（1x–3x 实时调速）、点开大图后支持左右滑动浏览整篇文档相册、点开子文档/图片/视频时自动记录返回栈并提供独立的「✕ 返回原文档」按钮，返回后精准回到原阅读位置。
- **长对话与多图滑动零重排 + 按条增量渲染（`v1.0.8`）**：
  - 消除聊天滑动监听器每帧触发的 `getBoundingClientRect()` 强制重排；将聊天区拆分为顶部/气泡/底部三槽位按条增量更新，AI 流式输出、追加消息、弹出审批或展开改动文件时不再重建前面已画好的大图、视频、Mermaid 与交互卡片；`findSessionGlobal` 升级为 O(1) 单条计算，手机全屏聊天时跳过隐藏列表重算，历史 `<agent-embed>` 改为视口懒加载，并配套 5 项防退化性能护栏测试。
- **审批与选择卡自定义输入修复 + 拒绝时自动展开小输入框（`v1.0.8`）**：
  - 修复单选决策卡手写自定义内容仍误发默认第 1 项的问题（一打字自动取消默认项高亮并优先发送手写内容，兜底直读 DOM 防中文输入法漏字）；加固滑卡批阅自定义框聚焦与打字自动切换；聊天页普通命令审批卡选中拒绝项时自动展开小输入框，填完一键「拒绝并发送 ↵」直接告诉 AI 改做什么。

</details>

<details>
<summary><strong><code>2026-12-12 – 2026-12-15 · v1.0.2–v1.0.7</code> — 手机端 Word/PPT 直接预览、零耗电审批极速通道、待续读防误标重构、三层跨工具权限策略与推送/红点精准化</strong></summary>

- **手机端 Word（`.docx`）与 PPT（`.pptx`）在线直接预览（`v1.0.7`）**：
  - 新增纯前端按需懒加载文档预览器（`docx-preview` + `pptxtojson`，不增加首屏体积、零后端依赖）：支持双指缩放、手机重排阅读、PPT 翻页、严格 HTML/DOM 安全净化、云端 Hub 8 MB 内存缓存直出，并对旧版 `.doc` / `.ppt` 给出友好下载提示。
- **全链路“零耗电损失”审批提速与宿主机轻量化（`v1.0.7`）**：
  - **电脑端守护进程**：文件实时监听改按真实 `transcript.jsonl` 修改时间排序、上限扩至 16 个主会话槽位并自动跳过已结束的子任务；修复跨洋慢网定时轮询叠加“双心跳”自堵（同时完整保留空闲 5 秒省电休眠）；Antigravity 本地模型/报错查询改为仅拉取尾部 6 步，避免单轮大上下文搬运十几 MB。
  - **云端 Hub 与手机端**：新审批跳过节流先走 `<1.5 KB` 的 `approval_fast` 优先快包再发增量状态；APNs 推送携带紧凑命令与选项摘要，点推送 0ms 先出审批卡；合并 iOS 点推送与切前台并发拉取（3 次合 1 次），并在打开待审批会话且最新回复完整时顺延非紧急的历史上文补全。
- **「📖 待续读」书签跨功能抗冲突重构（`v1.0.7`）**：
  - 用单一归属 `scrollMode` 统一管理聊天视口滚动；阅读进度仅针对最新一条 AI 长回复计算（不被 30 轮历史撑偏）；杜绝冷会话补全、运行中、审批中误标待续读，电脑端续聊或新出结论自动清理旧自动书签，同时保护手动 `📌 待读` 不被覆盖。
- **推送准确度、跨主机角标红点与子任务静默（`v1.0.5–v1.0.6`）**：
  - 修正 App 图标红点统计（排除运行中与超过 24 小时陈旧未读、准确汇总多台在线主机审批与未读结论）；防止工具输出内容污染解析器吞掉完成推送；为终端中断异常补充防抖失败提醒；按轮次/审批码隔离 APNs `collapseId`，并屏蔽后台子任务/子智能体完成误推。
- **三层跨工具权限策略、Antigravity 额度报错提示与全端性能优化（`v1.0.2–v1.0.4`）**：
  - 上线 **主机默认 → 工具级 → 单会话级** 三层权限策略与通用「本对话始终允许」（自带高危/联网/越界命令安全防火墙，覆盖 Antigravity / Codex / Claude Code / DSH / WorkBuddy）；清晰透出 Antigravity 模型额度与接口报错；全面优化宿主机内存/CPU、云端 Brotli 压缩瘦身与前端分包体积。

</details>

<details>
<summary><strong><code>2026-12-11 · v1.0.0</code> — 实时语音 AI 中枢、底部自适应入口、PDF / Mermaid / HTML 预览、待读续读、DSH 桌面审批桥接与 1.0 安全加固</strong></summary>

- **实时语音 AI 中枢与底部自适应导航（`v1.0.0`）**：
  - 全新上线全双工 WebSocket 实时语音通道（`/api/voice/stream`），支持 **火山豆包流式识别 2.0 / 合成 3.0**、**阿里云百炼 Qwen Omni 实时通话**、**Deepgram Nova-3**、**OpenAI Realtime** 与 **Google Gemini**；内置零流量本地人声唤醒值守、抗回声随时插嘴打断、0ms 确定性快通道口令与多轮新建任务核对单。
  - 底部中间按钮实现**按密钥状态自适应**：未填或未启用云端 AI 语音密钥时自动显示经典 **`📂 项目文件`**，配置好可用云端密钥后无缝升级为 **C 位 AI 指挥中枢**。
  - 会话内 `🔊 播报` 与随行模式倍速扩展至 **`1x / 1.25x / 1.5x / 2x / 3x`**（支持播报中零重启实时切速与保音调变速）；全链路补齐缺 Key / 鉴权失败 / 断网时的原生兜底与明确语音/界面提示。
- **富媒体文档预览与长报告阅读体验升级**：
  - 新增内置 **PDF 高清分页预览器**（`pdfjs-dist` 支持双指缩放与翻页）、聊天内 **Mermaid 流程图渲染与全屏灯箱**、**HTML 沙盒预览移动端自适应缩放与翻页导航**，以及 **HLS / 206 Range** 智能多清晰度视频切换（`自动 / 480p / 720p / 原画`）。
  - 新增 **「📖 待读」书签与自动续读进度**、跳去处理审批后的 **「↩ 立即返回上次阅读位置」提示条**，并彻底修复长结论上翻被后台拉回底部的滚动跳变问题。
- **多引擎深度集成（DSH 桌面双向审批、Antigravity 2.8+ 与外部插件 v1.1）**：
  - 新增 **DeepSeek Harness 桌面端双向审批桥接**（`scripts/register-dsh-desktop-bridge.mjs`）、Antigravity **步骤撤回（Revert）**、无项目会话目录防漂移锁定、`hub_<PORT>.json` 服务发现，以及 **外部扩展插件协议 v1.1**（多插件工作区白名单与受限反向发消息）。
- **1.0.0 安全与可靠性纵深加固**：
  - 新增**目录级作用域 `mt2` HTML 沙盒票据**（彻底收紧沙盒 iframe 权限并移除全局 `mt1` 宽泛 CORS）、**过期/错会话审批码硬拦截（`409 STALE_APPROVAL`）**、**硬件/Siri 专属令牌权限隔离（`scope: 'device'`，禁止访问管理接口返回 `403`）**、配对码防抢占已绑定主机保护（`409`）、密钥库解密失败只读保护，以及全量中英文双语界面核验。

</details>

<details>
<summary><strong><code>2026-11-25 – 2026-11-26 · v0.9.15–v0.9.41</code> — 模型池与功能彻底解耦、边走边听 (Beta) 悬浮迷你条、Antigravity 2.0 <code>agy</code> ACP 桥接与火山 3.0</strong></summary>

- **全局模型池与功能解耦、聊天语音独立配置 &amp; `(Beta)` 标识（`v0.9.41`）**：
  - 设置页重构为 **「AI 与功能」**（`AI 模型与供应商`、`边走边听 (Beta)`、`聊天语音`、`目标副驾插件 (Beta)`）与 **「通知与通用」**（`锁屏通知`、`外观`、`语言`）两大分组；
  - 将所有 API 密钥收归单一全局 **「AI 模型与供应商」** 池（卡片直观展示 `随行·听/想/说` 与 `聊天·听/说` 使用角标），彻底移除聊天语音对随行模式的隐式绑定，新增独立 **「试听聊天朗读」**。
- **边走边听 (Beta) 悬浮迷你条、豆包 TTS 后台优先播报与 3 档播报详略度（`v0.9.39–v0.9.40`）**：
  - 将随行模式拆分为「模式运行态」与「全屏展开态」：点击左上角可收起为 Apple Music 风格**悬浮迷你条**（`#walkMiniBar`）并配合顶栏耳机快捷图标，开启后照常浏览聊天列表、代码与文件，后台播报不断流；
  - 新增 3 档 **「播报详略度」**（`详细播报` 默认 140–280 字 / `原文直读` 不做二次浓缩 / `极简播报` 1–2 句）并将上下文窗口提升至 3200 字，同时支持云端 TTS 后台唤醒优先抢占与点推送直达语音回复。
- **Antigravity IDE 2.0 官方 `agy` ACP 桥接、一键装 CLI 与极简自适应语音台（`v0.9.34–v0.9.38`）**：
  - 接入 Antigravity IDE 2.0 官方 **`agy` ACP** 协议，支持手机端一键安装 `agy CLI`、能力协商、代理兼容、会话关闭防卡死及缺失降级提示横幅；
  - 「边走边听」全新改版为自适应 **浅色 / 深色 / 跟随系统** 极简留白语音台（`v0.9.37`），并在不改动 Safari W3C Web Push 的前提下新增隔离推送通道（`v0.9.35`）。
- **Apple 原生极简设置页、火山豆包 ASR 2.0 / TTS 3.0 与全英文覆盖（`v0.9.20–v0.9.33`）**：
  - 设置页全面切换为 Apple 原生极简风（内联矢量 SVG 图标、协议优先统一供应商表单与页内连通性探测）；
  - 接入 **火山豆包 Seed-ASR 2.0** 异步 `/submit + /query` 与 **Seed-TTS 3.0** HTTP 流式接口（`X-Api-Key`），修复 Node 20 Happy Eyeballs 导致方舟接口偶发超时、iOS Safari `AudioSession` 顺序、macOS LaunchAgent UTF-8 中文乱码、`run_workflow` 子会话隐藏及设置/语音全量英文翻译。
- **`/api/state` 瘦身 ~60% 与断线秒连（`v0.9.15–v0.9.19`）**：
  - 精简状态载荷约 60%，新增紧凑对话增量接口（`/transcript?compact=1`），强化 Service Worker 点击通知聚焦重试与 5 秒 SSE 极速重连。

</details>

<details>
<summary><strong><code>2026-11-24 · v0.9.9–v0.9.14</code> — 随行模式听歌压低混音、多条审批防串台队列、主动摘要与选项播报</strong></summary>

- **随行模式 `audioSession` 听歌混音、多条审批防串台队列与主动念摘要/选项（`v0.9.14`）**：
  - **Safari 听歌压低混音**：接入 `navigator.audioSession` API —— 随行模式空闲保持 `ambient` 立体声听歌，来消息播报切 `transient` 自动压低音乐音量并自动恢复，收音切 `play-and-record` 锁定 AirPods 双向麦克风；
  - **多条审批序号防串台 + 逐条过队列**：待审批按 FIFO 稳定编号（`1号 / 2号 / 3号`）并播报会话名；多条并行且未指明编号且无 45 秒焦点锁定时严禁盲批，直接念编号请指定；批完 1 号自动顺嘴播报 2 号并支持直接说「选第二个」「1 号拒绝」；
  - **主动口语摘要与选项播报（`POST /api/voice/briefing`）+ 播完自动开麦**：新多选题直接念出各选项、任务完成自动由 BYOK 大脑浓缩成 1–2 句大白话摘要，播完自动开麦 5.5 秒等你说决定（不说话自动静默收麦还回音乐）。
- **手机端 3 步引导式随行语音 &amp; BYOK 配置升级（`v0.9.13`）**：
  - 语音配置抽屉重排为 **`① 密钥` → `② 方案` → `③ 测一测`** 引导流：新增 2×2 厂商选卡、火山鉴权二选一切换、备注留空自动命名，并将接口地址 / 资源 ID / 音色等非必填项折叠进 `⚙️ 高级参数（已填好）`；
  - 存入任意 Key 后立刻给出 **「⚡ 一键推荐方案」**（如 1 把 Gemini Key 全包、免费原生听/说 + Gemini/DeepSeek 大脑、豆包+Gemini 旗舰混搭），免手填 12 格；自定义混搭页为每个输入框补齐清晰中文标签、快捷模型/音色胶囊与缺 Key 一键跳转添加按钮。
- **Antigravity 子智能体「运行中」实时冒泡、防误判护栏与联动停止（`v0.9.12`）**：
  - 手机端批准浏览器/研究子智能体弹窗后，即使父会话自身仍处于 `IDLE` 等待子智能体汇报，只要任一子智能体在后台 `CASCADE_RUN_STATUS_RUNNING`，父会话列表卡片与聊天底部绿色运行条都会持续显示 **`🟢 运行中`** 与子智能体实时步数进度（如 `🌐 子智能体「...」正在后台执行 (第 N 步)...`）。
  - 严格防误判护栏（`isSubagentActivelyRunning`）仅采信 LanguageServer RPC 实时状态（`CASCADE_RUN_STATUS_RUNNING`、`!killed`、无等待弹窗且最近 15 分钟内有步数推进），空闲常驻浏览器标签、已完成或僵死子会话绝不误报；点击父会话「⏹ 立即停止」时同步取消活跃运行中的子智能体。
- **Antigravity 子智能体审批冒泡与第二轮全栈安全加固（`v0.9.11`）**：
  - **子智能体审批冒泡与手机直达批准**：当父会话已处于 `IDLE`、但后台浏览器/研究子智能体（如文件上传或权限确认）卡在 `WAITING_FOR_USER` 时，自动将子智能体待审批弹窗冒泡到父会话与手机锁屏推送，并在手机点击允许/拒绝时自动将 `HandleCascadeUserInteraction` 精准路由至被阻塞的子智能体 `cascadeId`（兼容 2 选项浏览器弹窗与 4 选项终端弹窗）。
  - **第二轮全栈纵深安全加固**：`mediaTicket` 与零信任 `hst_` 令牌绑定持久化 `mediaSeed` 防离线伪造、新增已删除主机令牌墓碑集、`POST /api/heartbeat` 彻底封堵裸 `HUB_TOKEN`（`403`）、全部跨主机共享接口按 `authHostId` 严格隔离、`/fs/rtc-offer` 收紧为管理员鉴权并核验 DTLS SHA-256 指纹、全局 `/api/*` 防爆破与防预认证 gzip 炸弹、Voice SSRF 升级 IPv4/IPv6/DNS 全拦截与 L2 高危 `commandLine` 识别 + 3 次 PIN 失败持久化锁定、宿主机 `Range:` 脱敏与路径遍历修复、无 shell 剪贴板、前端 `escJsStr` 与沙箱 CSP 加固、只读部署目录与最小权限拆分 CI/OIDC 发布。
- **零信任「手机审批接入保护」与实时入侵告警监控（`v0.9.10`）**：设置页新增一键开关 **「新设备 / 新电脑接入需我手机审批」**——开启后每个已批准浏览器持有独立 `dev_...` 凭证，就算管理密码 `HUB_TOKEN` 泄露，陌生浏览器输密码也会卡在 6 位核对码等待页，你手机锁屏立刻收到推送与顶部审批横幅（`✓ 允许登录` / `🚫 拒绝`），直接持裸密码调接口将被 `403 DEVICE_APPROVAL_REQUIRED` 拦截并报警；新电脑配对接入也强制进入 `pending_approval` 隔离态，需你手机点头才放行（支持随时踢出旧设备与 `HUB_RESET_TRUSTED_DEVICES=1` 紧急逃生）。同步上线实时入侵监控告警（伪造 `hst_` 令牌、敏感凭证路径探测、密码爆破、高频扫描，支持 `TRUST_PROXY=1` 真实公网 IP 与 `[REDACTED]` 自动脱敏）、`voice-vault.js` 云内网元数据 SSRF 拦截、原子化状态落盘（`tmp + rename`）、`/api/health` 公网去敏与 CORS 收紧。
- **BYOK 随行耳机语音总管、全屏 OLED 步行模式（`🎧`）与高危 3 位语音确认码（`v0.9.9`）**：开源中立零硬编码 Key，支持 AES-256-GCM 加密自填密钥池（`0600`），可三段独立混搭 Google Gemini、火山豆包 Flash ASR / Seed-TTS 2.0 及任意 OpenAI 兼容接口（DeepSeek / 方舟 Ark / OpenAI / OpenRouter / SiliconFlow / Groq / Ollama）并独立调优思考档位；内置纯黑省电 **OLED 步行盲操模式**（AirPods 硬件键联动、Auto-VAD 自动停顿收音、随时打断插话、屏幕常亮）、**1ms 确定性高危 3 位语音确认码护栏（L2）**（拦截 `rm -rf` / `git push --force` / `DROP TABLE` / `sudo` 等危险审批）与 **Voice Lab** 试跑延迟打点台；同步强化宿主机 HMAC 签名 `hst_...` 令牌校验与工作区敏感目录黑名单。

</details>

<details>
<summary><strong><code>2026-11-20 · v0.9.1–v0.9.8</code> — 全文件与 Markdown 增强导出、Antigravity 插件卡片、离线 1 分钟感知、0-RTT 图片缓存与三端原生插件</strong></summary>

- **全文件统一导出/分享引擎与 Markdown 5 项增强动作表（`v0.9.8`）**：手机与桌面文件预览顶栏新增防换行 `⤓` 导出入口；图片/视频/二进制一键直达原生保存分享，Markdown 文档支持 5 项高频动作——**保存/分享原文件**、**导出排版版独立 HTML**、**复制原文**、**复制去格式纯文本**与**打印/另存 PDF**，并采用 0ms 同步打包杜绝 iOS 分享手势超时。
- **手机端原生渲染 Antigravity 插件卡片与远程一键启停（`v0.9.7`）**：聊天中 `<plugin-card>`、`customization://`、`sidecar://`、`conversation://` 全部渲染为原生交互卡片与胶囊，实时同步电脑端插件安装状态（`GetAllPlugins` RPC + `agy plugin list` 兜底），点开抽屉可查看完整组件清单并通过 `agy plugin enable/disable` 一键远程启停。
- **电脑离线 1 分钟快速感知与 10 分钟排队发送（`v0.9.6`）**：离线判定收紧至 `60s` 并由 Hub 主动推送 `host_liveness` SSE 增量；离线会话原位变淡且降级灰态徽章，进入离线对话仍支持琥珀色 **`⏳ 排队发送`**（10 分钟内电脑上线自动执行）。
- **0-RTT 图片直出流与 Hub 内存热缓存（`v0.9.5`）**：移除打开图片前的阻塞型 `/fs/read` 往返，新增 Hub `24 MiB` LRU / `90s` TTL / `304` 热缓存与单飞缩略图去重，彻底根治弱网加载慢或误跳回项目目录的问题。
- **滑卡批阅「🔊 播报全文」&amp; 多电脑启动自动迁移旧改名（`v0.9.4`）**：在滑卡批阅结论卡与展开全文弹窗补齐一键 `🔊 播报全文` / `⏹ 停止` / `⚡ 重点 / 📖 全文` / `1x–1.5x` 变速与 `📋 复制全文`（自动后台拉满全文、滑走或长按说话自动静音）；守护进程启动新增 `migrateLegacyCustomTitles()`，其他电脑只需在手机点一下「⚡ 更新电脑端」，重启时即自动把本机 `~/.dsh/session-titles.json` 历史手机改名写回 Antigravity / Claude Code / DSH 并清理旧锁死覆写。
- **全引擎手机 ↔ 电脑双向会话重命名同步（`v0.9.3`）**：新增 Antigravity IDE 原生 `setAntigravityConversationTitle`（直连 `UpdateConversationAnnotations` 更新 `annotations.title` 并提供保留 `pinned:true` 的 `.pbtxt` 离线回写，读取侧优先取实时 `annotations.title`）、Claude Code `.jsonl` `custom-title` 双向读写，以及 DSH 离线会话原生 zstd `session/title` 帧追加；原生改名成功后自动清理 `~/.dsh/session-titles.json` 旧覆写，彻底解决此前“手机改名不同步电脑、改过一次后电脑改名也不再同步手机”的问题，并补齐手机端乐观刷新。
- **三端原生 Agent 插件配置 &amp; Claude Code 审批 Hook 零阻塞守卫（`v0.9.2`）**：新增 **Antigravity**（`plugin.json` + `skills/pocketagents/SKILL.md` + `assets/logo.svg`）、**Claude Code**（`.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + 隔离 `.claude-plugin/hooks.json`）与 **OpenAI Codex**（`.codex-plugin/plugin.json` + `.agents/plugins/marketplace.json` → `plugins/pocketagents`）原生 GitHub 插件清单，全量通过 `agy plugin validate` 与 `claude plugin validate` 校验；`claude-permission-hook.js` 新增本机监听心跳/锁文件活性校验与 `--from-plugin` 防重复弹窗，未启动 PocketAgents 时 `<5ms` 无感退回终端审批绝不卡死。
- **全线统一 `pocketagents` &amp; 核心体验打磨（`v0.9.1`）**：GitHub 仓库（`oscarka/pocketagents`）、npm 包（`npx pocketagents` + OIDC Provenance）、Docker 镜像（`ghcr.io/oscarka/pocketagents:latest`）与在线体验域名（`https://pocketagents.agentrun.vip/?demo=1`）四合一对齐；对话页滑动返回收紧为仅限屏幕左侧边缘带（约 14%、48–72px）向右滑，并全链路根治 Antigravity `lastConclusionAt` 早于真实完结时间、极速 `idle → idle` 回复漏标未读、非结论已读回执覆盖以及后台锁屏静默已读等 4 类「已出结论」漏显问题。

</details>

<details>
<summary><strong><code>2026-11-19 · v0.8.9–v0.9.0</code> — 正式更名 PocketAgents（<code>npx pocketagents</code>）、Claude Code 审批、Antigravity 多选题 &amp; <code>?demo=1</code> 沙盒</strong></summary>

- **品牌升级为 PocketAgents（`v0.9.0`）**：GitHub 仓库原地更名为 `oscarka/pocketagents`（原 `deepseekharness-remotecontrol` 链接永久 301 自动跳转兼容 DSH 插件市场），主命令与容器镜像全面切换为 `npx pocketagents` 与 `ghcr.io/oscarka/pocketagents:latest`。

- **修复 Antigravity `ask_question` 多选题渲染与提交续跑（`v0.8.20–v0.8.21`）**：完整解析 `ask_question` 的单选/多选题目并支持从 `transcript_full.jsonl` 回补被截断的 `tool_calls`，将 `kind: 'question'` 与完整选项数组透传至手机审批卡与滑卡批阅；提交时先通过 `CancelCascadeInvocation` 解除等待态，再通过 `SendUserCascadeMessage` 直接发送勾选结果，根治此前提交被误判为「跳过弹窗」并停跑的问题。
- **Claude Code 原生手机审批与滑卡批阅全面打通（`v0.8.19`）**：新增官方 `PermissionRequest` Hook 桥接脚本（`claude-permission-hook.js` + `--install-claude-hook` / `npx` 启动自动装配）与 `<120ms` FSEvents 瞬时监听，支持手机端一键放行、`本对话始终允许`（`updatedPermissions`）、拒绝与 `AskUserQuestion` 多选题回传，自此五大主力引擎（Claude Code、Codex、Antigravity IDE、DSH、WorkBuddy）全部满血支持手机审批。
- **一行 `npx` 终端出码 &amp; 零后端交互体验沙盒 `?demo=1`（`v0.8.18`）**：新增 `npx deepseekharness-remotecontrol`（`dsh-remote`）零配置命令行入口，3 秒拉起本地总控台 + 自动发现多引擎会话并在终端打印 ISO/IEC 18004 高对比度手机扫码二维码；上线纯浏览器内存隔离、零 API 请求零隐私泄露的 `?demo=1` 在线交互体验沙盒（双机 5 引擎、滑卡批阅、HTML 实时预览、自由发消息），全面焕新中英首屏定位与实机高清截图。
- **断流显式提示与列表预览严格对齐（`v0.8.16–v0.8.17`）**：修复新提问到来时未重置 `lastOutput` 导致旧回复串入列表预览的问题，改为严格对齐最新一条消息；自动提取并折叠展示 Antigravity `ERROR_MESSAGE` 连续断流报错（`⚠️ 执行中断` + `⚠️ 中断待继续`），并在聊天页停在工具步骤无最终总结时直接显示琥珀色续跑提示条。
- **零延迟结论同步（`v0.8.15`）**：移除 `/api/events` SSE 流的 `gzip` 压缩缓冲（消除 Cloudflare / 移动代理对微小增量帧的数秒缓冲，结论与审批事件 `<=30ms` 直推），打通 Service Worker `PUSH_RECEIVED` / `NOTIFICATION_CLICK` 与 `1.2s` 切回前台即刻强刷，任务出结论瞬间自动清理 `inflightCommands`，并将 Antigravity `RUNNING` RPC 缓存从 `2.5s` 压至 `350ms`。
- **多端与各 Harness 会话置顶（Pin）双向实时互通 &amp; 零误报 CI（`v0.8.13–v0.8.14`）**：升级为云端 Hub 持久化的 `sessionPinState`（`POST /api/sessions/pin` + SSE 增量广播），手机列表新增 **「📌 置顶对话」** 独立分组栏与 `📌 置顶` 角标，双向打通 **Antigravity IDE**（`annotations/<convId>.pbtxt` + Connect-RPC `UpdateConversationAnnotations` + FSEvents 监听）、**DSH 桌面版**（`workspace.json`）、**Codex 桌面版**（`.codex-global-state.json` 含 Electron Atom 状态）、**WorkBuddy**（`workbuddy.db` + `pinned-sessions.json`）与 **豆包**（LevelDB `pinned`）；全量补齐 `sqlite3` `.timeout 5000` + WAL 与 CI `--test-concurrency=4` 根治偶发锁库邮件。
- **用户已发截图缩略图预览 &amp; 根治消息流突变跳回旧对话（`v0.8.12`）**：用户气泡内裸露的本地图片路径改为固定比例可点击高清缩略图（支持 `.dsh-uploads` / `.user_uploaded` 双路径兜底、放大与长按保存）；升级为手势驱动 `chatPinnedToBottom` + 捕获阶段 `<img>` `load` 与 `ResizeObserver` 贴底锁，彻底根治加载图片或补齐正文时突然往上跳回旧对话的 Bug。
- **交付文档 / 改动文件卡片重构与文件抽屉上拉近全屏（`v0.8.9–v0.8.11`）**：移除硬编码纯黑底色与整行等宽字，改为浅/深色自适应主题卡片且默认单行缩略收起不占屏；补齐「AI 交付文档」`展开 ⌄ / 收起 ⌃` 与「Files With Changes」折叠、「查看改动」专页及「确认已阅」点后自动消失闭环；`#inChatFileSheet` 支持原生双挡位上拉展开至近全屏（`80dvh` ↔ `97dvh`）。

</details>

<details>
<summary><strong><code>2026-11-18 · v0.7.8–v0.8.8</code> — 滑卡批阅模式、HLS + WebRTC P2P 视频流、PWA 全屏手势 / 防丢 WAL &amp; 升级秒开</strong></summary>

- **发前防丢 WAL、零跳变直出全文 &amp; PWA 全屏手势打磨（`v0.8.4–v0.8.8`）**：新增 `dsh_inflight_outbox_v1` 发前预写发件箱并将带图上传超时延至 `45s`，严禁选图/上传或会话打开中触发后台重载；首屏 `lite=1` 后后台静默升级 48,000 字完整正文并修复底部卡片被 Flexbox 压扁；为 iOS 主屏幕 PWA 打造全区域双向跟手左滑/右滑返回（流式输出防断触）以及重阻尼二段式下拉刷新（`32px` 死区、`155px` 静默同步、`285px` 带百分比清缓存强更新）。
- **行业标准 HLS 切片视频流、零依赖 WebRTC P2P 与 Cloud Run 小分片流水线（`v0.7.8`, `v0.8.2–v0.8.3`）**：全面升级 RFC 8216 HLS（`index.m3u8` + `4s .ts` / `30fps` 限帧 + `hls.js` 跨平台按需加载 + `~/.dsh/cache/hls` 自动 GC），叠加纯 Node.js 零依赖 WebRTC `RTCDataChannel` 局域网/NAT 直连与 `1 MiB / 2 MiB` 小分片 `720p` 秒看流及 `fs_abort` 断流秒停；新建任务新增远程 `📂 选择目录` 与 `＋ 新工作区` 创建，并修复 SW 升级锁旧包与 iOS 空白瓦片问题。
- **滑卡批阅模式（`Triage Deck`）、升级后 `<100ms` 秒开 &amp; iOS 原生高清图标（`v0.8.0–v0.8.1`）**：新增四宫格沉浸式手势滑卡批阅审批/多选题/未读结论（含全英文模式）；引入 SW 本地应用壳缓存（`Stale-While-Revalidate`）、`<head>` 并行预拉 `?lite=1`（体量直降 ~75%）、Brotli/Gzip 内存预压、启动自动暖 CDN 与无白屏静默热升级；内置全尺寸光栅 PNG 图标修复 iOS 主屏幕灰字 `D` 问题。
- **AI 回复语音播报防断停修复（`v0.7.9`）**：强引用防 GC 回收 + CommonMark §4.5 代码围栏精准配对 + `WakeLock` 防息屏，默认 **`📖 全文`** 从头到尾不断流播报带代码长回复。

</details>

<details>
<summary><strong><code>2026-11-17 · v0.7.5–v0.7.7</code> — 原生语音精度跃升、双端推送提纯、长按存图、图片按会话隔离 &amp; 清除已发草稿残影</strong></summary>

- **已送达消息草稿自愈清理（`v0.7.7`）**：新增 `lastSentComposerGuard` 与 `reconcileDeliveredComposerDraft`，拦截 iOS 键盘延迟回写与 5G `Load failed` 误回填，彻底消除已发消息残留在输入框的问题。
- **交付文档胶囊去重、主屏幕长按存图 &amp; 图片附件按会话隔离（`v0.7.6`）**：去重 Antigravity 自定义 `.md` 报告重复摘要块并修复长胶囊省略号；主屏幕 PWA 支持长按 `450ms` 唤起系统保存/分享面板并杜绝误选 `📎 引用`；未发送截图按 `sessionId` 独立持久化隔离绝不串台。
- **手机原生语音识别跃升 &amp; iPhone / 飞书推送高信噪比提纯（`v0.7.5`）**：移除 `380ms` 提前截断改等 `isFinal` 同音修正定稿、LCS 去重合并与 `25ms` 换气极速续接；共享零模型 `push-formatter.js` 剥除 Markdown/路径/客套话、屏蔽 Subagent 噪声并补齐 `1.5s` 瞬态审批防闪断。

</details>

<details>
<summary><strong><code>2026-11-16 · v0.7.4</code> — AI 回复一键语音播报（<code>🔊 播报</code>）、Cloud Run 流式加固 &amp; 多实例同步</strong></summary>

- **零配置纯算法 AI 回复语音播报（`v0.7.4`）**：每条回复内置 **`🔊 播报`**（`< 5ms` 纯算法 Markdown 清洗、**`⚡ 重点`** / **`📖 全文`** 切换、原地无损 `1x / 1.25x / 1.5x` 变速与录音自动静音）。
- **Cloud Run 隧道断连自愈、多 `language_server` 仲裁 &amp; 流水线串行锁（`v0.7.4`）**：透传客户端断连 `AbortController` 及时释放隧道、按时间戳仲裁多 Antigravity 实例防止旧摘要覆盖，并为发布工作流增加并发串行锁。

</details>

<details>
<summary><strong><code>2026-11-15 · v0.7.3</code> — 正式收录官方插件市场 &amp; OIDC 免密溯源发布</strong></summary>

- **正式收录 `awesome-dsh-plugin` 官方列表 &amp; OIDC 可信发布（`v0.7.3`）**：补齐 `screenshots.json` 规范并入官方目录，切换为 GitHub Actions OIDC 免密可信发布（`npm publish --provenance` + SLSA v1 溯源签名）。

</details>

<details>
<summary><strong><code>2026-11-14 · v0.7.2</code> — OpenAI Codex 全功能深度远控引擎（<code>app-server</code> + <code>codex exec</code>）</strong></summary>

- **Codex 多轮续聊稳定化、推理档位与 MCP 审批（`v0.7.2`）**：轮次结束自动 `thread/unsubscribe` 释放单写者锁并支持残留锁自愈、`mergeCodexTranscripts` 无损合并历史与流式吐字；支持手机切换推理强度（`High` / `xHigh`）、实时 `📋 执行计划`、修改文件 Diff 卡片与 MCP 工具调用审批。

</details>

<details>
<summary><strong><code>2026-11-13 · v0.7.1</code> — 子智能体（Subagent）自动归并父对话 &amp; ChatGPT 无边框排版</strong></summary>

- **Subagent 自动归并父会话 &amp; 无边框文档流排版（`v0.7.1`）**：全链路识别 Antigravity / DSH / Claude Code 子智能体并折叠入父对话工具块，剔除独立僵尸子会话；移除 AI 回复外层气泡框释放约 `15%` 手机有效阅读宽度。

</details>

<details>
<summary><strong><code>2026-11-12 · v0.6.8–v0.7.0</code> — 上架 DSH Market 零配置插件、全格式自适应视频引擎、HTML 交互预览 &amp; 豆包观测</strong></summary>

- **DSH Market 一键安装与零配置嵌入式本地总控（`v0.7.0`）**：完整适配 DSH `>= 0.2.0` Bundle 插件规范，未配云端时自动启动 `8788` 本地总控与 Wi-Fi 扫码地址，配置 `FEISHU_HUB_URL` 后无缝切换跨网云端模式。
- **三档自适应视频兼容引擎与零缓冲流式隧道（`v0.6.9`）**：纯 Node.js `< 2ms` 解析 MP4/MOV 自动分流原画直出、`faststart` 无损重封装与硬解 H.264 转码，反向隧道 TTFB `< 100ms` 且支持大视频多段无损拼接下载。
- **手机端 HTML 隔离沙盒交互预览、iOS 原地保存视频、豆包观测 &amp; 微信式语音（`v0.6.3–v0.6.8`）**：支持代码块/产物 `.html` 直接在零权限沙盒内全屏交互体验；修复 iOS 视频下载死胡同改为原地流式拉取唤起系统分享；新增豆包电脑版观测适配器、微信同款「按住说话」与 `state_delta` 增量同步（省流 98%+）。

</details>

<details>
<summary><strong><code>2026-11-11 · v0.5.6–v0.5.8</code> — 反向流式文件隧道、<code>206 Range</code> 视频秒播、WorkBuddy 自愈 &amp; 手机语音</strong></summary>

- **腾讯 WorkBuddy 进程自愈、手机原生语音 &amp; 审批防误敲（`v0.5.7–v0.5.8`, `v0.6.2`）**：隔离 `workbuddy-cli` OAuth 凭证、按 `cwd` 维护 ACP 进程池断连自愈并双向同步 `workbuddy.db`；新增直调手机原生语音识别，并强化电脑已点审批的幂等 `alreadySettled` 防误敲保护。
- **反向流式文件隧道、`206 Range` 视频秒播 &amp; Codex/WorkBuddy 深度接入（`v0.5.3–v0.5.6`）**：新增 `/fs/list|read|stream` 与 `/api/fs-tunnel` 二进制通道、`240s` 优雅 SSE 轮转防 Cloud Run 截断、`inflightCommands` 发送零闪烁，以及 Codex `app-server` / WorkBuddy `ACP` 实时流式接入。

</details>

<details>
<summary><strong><code>2026-11-09 · v0.5.0</code> — 中英双语控制台、聊天内嵌本地图片 &amp; 文件速览胶囊</strong></summary>

- **控制台支持中英双语 (`中文` / `English`)**：自动根据浏览器语言识别中英文，并在登录框、顶栏与设置页提供 `🌐 EN / 中文` 一键切换按钮。
- **聊天直接渲染本地生成图 + 可点击文件胶囊**：DSH 与 Antigravity IDE 在本机生成的渲染对比图（含 `.gemini/antigravity/brain/` 产物与 `carousel` 轮播图）直接在手机聊天气泡内加载显示；对话中的 `[file.py](file:///...)` 路径自动渲染为可点击胶囊，配合 Hub 6 小时缓存与电脑端毫秒级 Fast-Flush 立即回传，点开代码和图片速度提升约 3–5 倍。
- **DSH 选择题与方案审批弹窗**：完整支持在手机端直接点选回答 DSH 的 `ask_user_question`（单选/多选/自定义输入）与 `exit_plan_mode` 方案确认弹窗。
- **新用户首次部署防坑闭环与 Cloud Run 自动重连**：非 Docker 直接运行 `npm start` 时自动回退持久化状态至 `~/.dsh/hub-state.json`；电脑用 `localhost` 打开生成手机二维码时自动修正为本机局域网 IP；Cloud Run 容器重部署或缩容重启后自动恢复已配对电脑的 `hst_...` 凭证。
- **多电脑电量与网络延迟监控**：在「设备与设置」卡片中实时展示笔记本电池百分比、充电/电源直供状态、低电量预警与 Wi-Fi/局域网延迟 (`rttMs`)。

</details>

<details>
<summary><strong><code>2026-11-07 · v0.4.0</code> — 一行命令配对接入、单机独立凭证吊销 &amp; 手机传截图</strong></summary>

- 新增 15 分钟有效的多机配对码与 `/install.sh` 一键接入流程；每台电脑分配独立可吊销的访问凭证与 Ed25519 设备指纹；支持在手机对话与新建任务时直接上传相册截图并自动压缩。

</details>

<details>
<summary><strong><code>2026-11-06 · v0.3.0</code> — 四大 AI 编程工具统一接入 &amp; Rust 极速实时引擎</strong></summary>

- 在 DSH 基础上新增对 Antigravity IDE、OpenAI Codex 与 Claude Code 的统一会话发现与远程控制，内置 `dsh-turbo` 原生加速模块与 SSE 双向实时流。

</details>

<details>
<summary><strong><code>2026-11-05 · v0.2.0</code> — iOS 16.4+ 锁屏 Web Push 推送、跨电脑迁移 &amp; 加密分享</strong></summary>

- 支持零外部依赖的 iPhone 主屏幕 Web Push 锁屏通知、跨电脑一键打包迁移 `~/.dsh` 会话，以及 AES-256-GCM 端到端加密会话回放分享链接 (`#k=`)。

</details>

---

## 安全与隐私设计

- **零信任「手机审批门禁」（`v0.9.10`）**：在手机设置页一键开启 **「新设备 / 新电脑接入需我手机审批」** 后，即便管理密码 `HUB_TOKEN` 泄露，任何陌生浏览器或新配对电脑都必须在你已信任的手机上核对 6 位码并点击「允许」才能放行，支持随时踢出旧设备与 `HUB_RESET_TRUSTED_DEVICES=1` 紧急逃生。
- **实时入侵检测与锁屏告警**：自动识别并拦截伪造 `hst_` 令牌、敏感路径探测、密码爆破与高频扫描，按真实公网 IP（`TRUST_PROXY=1`）脱敏记录并推送至手机锁屏。
- **强制密码保护与 HMAC 签名一机一证**：未设置 `HUB_TOKEN` 时服务端拒绝裸奔启动；每台接入电脑签发绑定 `hostId` 与 Ed25519 指纹的独立签名凭证 (`hst_...`)，单独吊销某台电脑或轮换主密码均可立即失效旧凭证。
- **加密语音密钥库与工作区敏感路径隔离**：可选 BYOK 语音 API Key 采用 AES-256-GCM 加密落盘（`0600`）并内置云元数据 SSRF 拦截；电脑端文件隧道强制 `realpath` 前缀校验并屏蔽敏感家目录凭证（`~/.ssh`、`~/.aws`、`~/.dsh`、`.env` 等）。
- **端到端加密回放分享**：生成的会话分享链接在你的电脑本地完成 AES-256-GCM 加密，解密密钥只存在于链接末尾的 `#k=` 锚点中，不经过服务端。
- **插件本地权限透明披露**：作为 DSH 插件运行时，仅读取本机已安装 AI 编程工具的本地会话状态（如 `~/.dsh`、Antigravity、Codex、Claude Code、WorkBuddy、豆包会话目录）及你在手机端主动点开的工作区文件；**内置零第三方遥测与零外部厂商中转**，默认仅在本机局域网监听（需本机随机强密码或一次性配对码鉴权），仅在你主动配置 `FEISHU_HUB_URL` 或飞书自建应用凭证时才会向你指定的地址发起连接。

---

## 常见问题

<details>
<summary><strong>1. 手机上点了「允许」，为什么 Mac 上的 Antigravity IDE 没自动点确认？</strong></summary>
<br/>
首次在 macOS 使用时，打开电脑的<strong>「系统设置 → 隐私与安全性 → 辅助功能」</strong>，把你的终端（Terminal / iTerm）或 Node 勾上即可（也可以在手机控制台顶部点 <strong>「⚡ 极速 → 🔓 在电脑弹出辅助功能授权框」</strong> 一键唤起）。
</details>

<details>
<summary><strong>2. 为什么我的 iPhone 没收到锁屏推送通知？</strong></summary>
<br/>
苹果 iOS 规定只有「添加到主屏幕」的网页应用才能发锁屏推送。请用 iPhone 的 <strong>Safari</strong> 打开控制台网址，点底部 <strong>「分享 → 添加到主屏幕」</strong>，然后从手机桌面上的新图标点进去，在「设备与设置」里点「📲 开启推送」即可。
</details>

<details>
<summary><strong>3. 怎么在电脑上停止或卸载后台服务？</strong></summary>
<br/>
在项目目录执行 <code>./connect-host.sh --uninstall</code>，或者在终端运行：<br/>
<code>launchctl unload ~/Library/LaunchAgents/com.dsh.remotecontrol.plist</code>
</details>

<details>
<summary><strong>4. 手机给腾讯 WorkBuddy 发消息提示登录授权，或电脑上已打开的会话没实时刷出新消息？</strong></summary>
<br/>
• <strong>首次一次浏览器授权</strong>：WorkBuddy 桌面端通过系统钥匙串加密保存 GUI 登录态，因此守护进程为独立 CLI 隔离了专用 OAuth 凭证（<code>workbuddy-cli.info</code>），与桌面端互不顶号。首次从手机发消息时电脑会自动弹出浏览器授权页（也可在电脑运行 <code>node dsh-feishu/daemon.mjs --workbuddy-login</code> 提前完成），点一次「确认授权」即永久生效。<br/>
• <strong>桌面端缓存刷新</strong>：手机收发的消息均实时写入 <code>~/.workbuddy/projects/</code> 与 <code>workbuddy.db</code>；若某个会话此前已在电脑 WorkBuddy 窗口点开过（受桌面端内存缓存机制影响），回到电脑前按 <code>Cmd + Q</code> 重开一次 WorkBuddy 桌面端即可完整加载手机期间的全部记录。
</details>

<details>
<summary><strong>5. 为什么「边走边听 (Beta)」在 iPhone Web / Safari 锁屏或切去其他 App 看视频时会中断？怎么获取完整 iOS 端？</strong></summary>
<br/>
受限于 iOS 对移动浏览器及主屏幕 PWA 的后台沙盒与电源策略，纯 Web 端在锁屏或切换至其他视频/音频 App 时会被系统挂起后台音频与麦克风权限，无法稳定实现后台静默唤醒播报和跨 App 压低混音。完整的锁屏/后台随行体验目前由我们的私有原生 iOS 伴侣 App 提供（未开源上传至本仓库）。如果你需要完整版原生 iOS 客户端（TestFlight / 内测），欢迎在 <a href="https://github.com/oscarka/pocketagents/issues">GitHub Issues</a> 或 <a href="https://github.com/oscarka/pocketagents/discussions">Discussions</a> 留言反馈！
</details>

<details>
<summary><strong>6. 为什么局域网 <code>http://192.168.x.x</code> 下用不了麦克风语音或锁屏推送？</strong></summary>
<br/>
现代手机浏览器对非 <code>localhost</code> 的明文 <code>http://</code> 网址强制禁用了麦克风权限（<code>getUserMedia</code>）和 Web Push 推送注册。同一 Wi-Fi 下用 <code>npx pocketagents</code> 可零配置秒开文字对话与审批；如需语音听写、边走边听 (Beta) 与锁屏推送，请通过 HTTPS 域名部署（如 Railway 一键部署、Cloudflare Tunnel 或自有 Nginx + TLS 证书）。
</details>

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

