<div align="center">
  <img src="docs/assets/hero-banner-en.svg" alt="PocketAgents — Control Claude Code, OpenAI Codex, Antigravity IDE &amp; DeepSeek Harness from your phone" width="100%" />

  <p align="center">
    <strong>PocketAgents</strong> — <strong>Control <a href="#supported-ai-coding-tools">Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH) &amp; WorkBuddy</a> from your phone — 100% self-hosted, zero vendor relay.<br/>Swipe-approve shell commands, talk hands-free with <code>🎧 Walk Mode (Beta)</code>, manage a unified BYOK AI Model Pool, export files/Markdown, and lock access behind Zero-Trust Phone Approval.</strong>
  </p>

  <p align="center">
    <a href="https://pocketagents.agentrun.vip/?demo=1&amp;lang=en"><img src="https://img.shields.io/badge/%E2%9C%A8_Try_Live_Interactive_Demo-Zero_Install-10b981?style=for-the-badge" alt="Try Live Interactive Demo" height="32" /></a>
    &nbsp;
    <a href="https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p&amp;utm_medium=integration&amp;utm_source=template&amp;utm_campaign=generic"><img src="https://railway.com/button.svg" alt="Deploy on Railway" height="32" /></a>
  </p>

  <p align="center">
    <strong>⚡ Try on your own Mac / Windows / Linux in 5 seconds (same Wi-Fi · terminal QR code · zero config):</strong>
  </p>

```bash
npx pocketagents
```

  <p align="center">
    <sub>Opens a local Hub, auto-discovers your Claude Code / Codex / Antigravity / DSH sessions, and prints a scannable QR code right in your terminal.</sub>
  </p>

  <p align="center">
    <strong>🤖 Or let your AI Agent install &amp; wire it for you (paste into Claude Code / Codex / Antigravity / Cursor):</strong>
  </p>

```text
Help me set up PocketAgents so I can approve commands and receive completion alerts from my phone. First run `npx pocketagents setup --json` (read-only), then explain Local LAN vs. fixed Railway HTTPS and wait for my choice before starting any server.
```

  <p align="center">
    <sub>🔌 <strong>Native MCP Server (Human-in-the-Loop Phone Tools):</strong> Add <code>npx -y pocketagents mcp</code> to any MCP client to unlock <code>ask_human_on_phone</code>, <code>notify_phone</code>, <code>send_preview_to_phone</code> &amp; <code>relay_to_host</code> · <a href="./docs/compare.md">Compare vs. TRAE SOLO Mobile / Orca / OpenClaw</a> · <a href="./llms.txt">llms.txt</a></sub>
  </p>

  <p align="center">
    <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" />
    <a href="https://www.npmjs.com/package/pocketagents"><img src="https://img.shields.io/badge/npm-pocketagents-cb3837?logo=npm&logoColor=white" alt="npm package" /></a>
    <img src="https://img.shields.io/badge/Host-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20NAS%20%7C%20Raspberry%20Pi-0f766e" alt="Supported Platforms" />
    <img src="https://img.shields.io/badge/node-%3E%3D20-43853d?logo=node.js&logoColor=white" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/Web%20Console-English%20%26%20%E4%B8%AD%E6%96%87%20Auto-2563eb" alt="Bilingual Web Console" />
  </p>

  <p align="center">
    <strong>🇺🇸 English</strong> · <a href="./README.zh-CN.md">🇨🇳 简体中文</a> · <a href="https://pocketagents.agentrun.vip/?demo=1&amp;lang=en">✨ Live Demo</a> · <a href="./docs/compare.md">⚖️ Compare</a> · <a href="./llms.txt">🤖 llms.txt</a> · <a href="./firmware/folotoy-passport/README.md">🪪 FoloToy Hardware</a> · <a href="#get-started-in-3-steps">24/7 Cloud Setup</a> · <a href="#supported-ai-coding-tools">Supported Tools</a> · <a href="#ai-capabilities-and-beta-features">AI &amp; Beta</a> · <a href="#whats-new">What's New</a> · <a href="#faq">FAQ</a>
  </p>
</div>

<br/>

<table align="center">
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/screen-sessions-en.png" width="250" alt="Unified 5-Tool Session List with Pinned Conversations" /><br/>
      <sub><strong>① Unified 5-Tool Session List</strong><br/>Live tasks across Claude Code, Antigravity IDE, Codex, DSH &amp; WorkBuddy with Pinned Conversations &amp; unread dots</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/screen-triage-en.png" width="250" alt="Swipe Triage Deck for Approvals and Conclusions" /><br/>
      <sub><strong>② Swipe Triage Deck</strong><br/>Swipe right to approve shell commands, answer multiple-choice popups, or hold-to-talk an alternative instruction</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/screen-approve-en.png" width="250" alt="Mobile Command Approval, Voice Input and Reply Playback" /><br/>
      <sub><strong>③ Approve, Voice &amp; Listen</strong><br/>1-tap approvals, WeChat-style Hold-to-Talk voice, <code>🔊 Listen</code> TTS &amp; live HTML deliverable previews</sub>
    </td>
  </tr>
</table>

<div align="center">
  <br/>
  <img src="docs/assets/live-demo-en.gif" alt="15-Second Live Demo: Approve AI coding commands from your phone and manage multiple computers" width="100%" />
  <br/>
  <sub><strong>🎬 15-Second Live Walkthrough:</strong> Computer pauses on a test command → Open mobile PWA &amp; tap <code>Submit ↵</code> → Computer immediately runs all 42 tests &amp; syncs the conclusion back to your phone.</sub>
</div>

---

## Why Mobile Remote Control for AI Coding Agents?

When you kick off a long refactoring, test suite, or deployment in **Claude Code**, **OpenAI Codex**, **Antigravity IDE**, **DeepSeek Harness (DSH)**, or **Tencent WorkBuddy**, stepping away from your desk usually means flying blind:

- **Stuck on a popup**: The agent asks *"Allow `npm run test:integration`?"* or pops up an architecture multiple-choice question — and waits for hours until you return to your keyboard.
- **No visibility on the go**: You want to check whether the task finished, hold-to-talk a quick voice instruction, attach a phone screenshot, or hit emergency stop while away from your desk.
- **Multiple computers**: You have both an office Mac and home workstations running tasks and want one unified mobile view.

**PocketAgents** puts all of your computers' AI coding sessions into a clean mobile web app — complete with **WeChat-style Hold-to-Talk voice &amp; 1-tap `🔊 Listen` reply playback** (with independent **Chat Voice** model selection), a shared BYOK **AI Models &amp; Providers** pool (Gemini / Volcengine Seed-ASR 2.0 &amp; Seed-TTS 3.0 / DeepSeek / OpenAI-compatible), an optional **`🎧 Walk Mode (Beta)`** with a collapsible Floating Mini Bar &amp; 1ms 3-digit PIN guard on destructive commands, optional **`🎯 Goal Copilot (Beta)`**, **Zero-Trust Phone-Approved device/computer access**, iOS 16.4+ lock-screen push notifications, and automatic English/Chinese UI detection.

> **🪪 Optional Pocket Hardware Remote**: PocketAgents also ships an open-source companion firmware for **FoloToy AI Passport** (1-click approvals, multi-choice, 3-digit PIN safety lock &amp; push-to-talk voice right from a badge) — see [firmware/folotoy-passport/README.md](./firmware/folotoy-passport/README.md).

---

## How It Works: Self-Hosted Architecture (No Vendor Relay Required)

Before starting, it helps to understand the two lightweight pieces and how data flows between them:

```
┌──────────────────────────┐         HTTPS / Live SSE          ┌─────────────────────────────────┐
│     📱 Your Phone PWA    │  ◄─────────────────────────────►  │   🏠 Your Self-Hosted Hub       │
│  Approve · Steer · Files │                                   │  (Your Mac / NAS / VPS / Cloud) │
└──────────────────────────┘                                   └────────────────┬────────────────┘
                                                                                │ Outbound HTTPS
                                                       ┌────────────────────────┴────────────────────────┐
                                                       ▼                                                 ▼
                                      ┌─────────────────────────────────┐               ┌─────────────────────────────────┐
                                      │ 💻 Computer A (Office MacBook)  │               │ 💻 Computer B (Home Workstation)│
                                      │ DSH · Antigravity · Codex       │               │ DSH · Codex · WorkBuddy         │
                                      └─────────────────────────────────┘               └─────────────────────────────────┘
```

1. **Control Hub (`控制台`)**: A tiny, zero-dependency Node.js web server that you deploy yourself (on Railway, your own VPS/Cloudflare CDN, NAS, computer, or Cloud Run). You never have to route your sessions through a third-party vendor's central SaaS relay.
2. **Computer Daemon (`connect-host.sh`)**: A background agent installed on each of your Mac/Linux computers via a 1-line command. It watches your local AI coding sessions and connects outbound to your Control Hub (so your computer does **not** need a public IP or port forwarding).

> **Transparent Data Boundary**: Your self-hosted Control Hub holds recent session metadata and active conversation snapshots in memory so your phone can open chats instantly. Full project source files, screenshots, and videos stay on your computers and stream directly on demand over a dedicated reverse HTTP tunnel (`HTTP 206 Range` video scrubbing, smart thumbnails, and short-lived read-only `mediaTicket` URLs that never expose `HUB_TOKEN`). Share links (`/share/:id#k=...`) use client-side AES-256-GCM end-to-end encryption. See [`SECURITY.md`](./SECURITY.md) for full details.

---

## Get Started in 3 Steps

> **⚡ 5-Second Local Tryout via `npx` (Works with Claude Code, Codex, Antigravity IDE, DSH &amp; WorkBuddy — Zero Config)**:
> ```bash
> npx pocketagents
> ```
> Starts a local Control Hub + session watcher in 3 seconds, auto-enables Claude Code mobile approvals, and prints a **scannable QR code right in your terminal** (same Wi-Fi, 1-tap passwordless phone login — no `git clone`, no Railway, no config files).
>
> **🔌 Install as a Native Agent Plugin (GitHub direct — no store signup required)**:
> - **Antigravity**:
>   ```bash
>   git clone --depth 1 https://github.com/oscarka/pocketagents ~/.gemini/config/plugins/pocketagents
>   ```
> - **Claude Code** *(includes zero-hang `PermissionRequest` hook + `pocketagents` skill)*:
>   ```text
>   /plugin marketplace add oscarka/pocketagents
>   /plugin install pocketagents@pocketagents
>   ```
> - **OpenAI Codex** *(ships `.agents/plugins/marketplace.json` + `.codex-plugin/plugin.json`)*:
>   Add `oscarka/pocketagents` via Codex `/plugins` (auto-discovers `plugins/pocketagents`).
> - **DeepSeek Harness (DSH &gt;= 0.2.0)** *(also available in **DSH Market**)*:
>   ```bash
>   dsh plugin --profile desktop add github:oscarka/pocketagents
>   # Or use --profile web if you run `dsh web`
>   ```
> - **🤖 Ask Your AI to Configure &amp; Diagnose**: The bundled `pocketagents` skill lets DSH, Claude Code, Codex, and Antigravity run read-only diagnostics (`npx pocketagents status`) and secret-safe setup (`npx pocketagents voice setup --provider volcengine_voice --api-key-env VOLC_KEY`, `npx pocketagents feishu setup`) with strict 3-tier safety boundaries (raw secret flags are blocked, and high-risk actions like family sharing or disabling the phone approval gate stay confirmation-only).
> Ready for **24/7 cellular (4G/5G) access across multiple computers**? Follow the 3 steps below:

### Step 1: Start Your Control Hub (Pick 1 of 4 Ways)

Choose the deployment method that best fits how you use your phone:

#### 🌟 Option A: 1-Click Cloud Deploy on Railway (Recommended · Fastest 24/7 4G/5G Access, No CLI Required)
If you want to control your home/office computers from anywhere on cellular 4G/5G without installing cloud CLIs or managing servers, click the **Deploy on Railway** button at the top of this README (or [open the official template directly](https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p&utm_medium=integration&utm_source=template&utm_campaign=generic)):
- Automatically generates a strong `HUB_TOKEN` password (or customize it to your own strong password before clicking **Deploy**).
- Provisions a ready-to-use `https://...` URL in ~1 minute with native SSE streaming and predictable low monthly cost (~$5/mo Hobby plan for 24/7 connected hosts).

#### 🏠 Option B: Run Locally on Your Computer (Fastest 30s Tryout · Same Wi-Fi, $0 Cost)
No cloud account or Docker needed. Clone the repo and start the Control Hub directly on your computer (requires Node.js >= 20):

```bash
git clone https://github.com/oscarka/pocketagents.git
cd pocketagents

# Replace choose-a-password with your own password
HUB_TOKEN="choose-a-password" PORT=8080 npm start
```
The terminal will print both `http://localhost:8080` and your LAN URL (e.g. `http://192.168.1.x:8080`).

#### 🐳 Option C: VPS / NAS / Raspberry Pi (Docker or Cloudflare CDN / Tunnel)
If you have a lightweight VPS (e.g. paired with Nginx + Cloudflare HTTP/2 &amp; HTTP/3 CDN), home server, NAS, or Raspberry Pi, run the prebuilt Docker image (or `npm start` + `cloudflared tunnel --url http://localhost:8080`):

```bash
docker run -d --name pocketagents-hub \
  --restart unless-stopped \
  -p 8080:8080 \
  -v dsh-hub-data:/data \
  -e HUB_TOKEN="choose-a-password" \
  ghcr.io/oscarka/pocketagents:latest
```

#### ☁️ Option D: Google Cloud Run (CLI Script Deploy)
If you prefer deploying on GCP via `gcloud`, use the bundled helper script (note: because connected computer daemons keep persistent 24/7 SSE/heartbeat streams open, Cloud Run remains resident while hosts are online rather than scaling to zero — for always-on multi-computer setups, Railway or a lightweight VPS is usually much more cost-effective):

```bash
git clone https://github.com/oscarka/pocketagents.git
cd pocketagents

# Replace with your GCP project ID and your chosen password
GCP_PROJECT_ID="your-gcp-project-id" \
HUB_TOKEN="choose-a-strong-password" \
./deploy-cloudrun.sh
```
Once deployed, the script prints your `https://dsh-remotecontrol-hub-xxx.run.app` URL.

<div align="center">
  <img src="docs/assets/step1-login-en.png" width="260" alt="Step 1: Open Control Hub URL and unlock with HUB_TOKEN" /><br/>
  <sub><strong>Step 1 Result:</strong> Open your Control Hub URL in your computer browser and enter your <code>HUB_TOKEN</code> password (tap <code>🌐 EN / 中文</code> top-right to switch language).</sub>
</div>

---

### Step 2: Connect Your Computer (1-Line Command)

After unlocking the Control Hub on your computer browser, you will see the **Connect Your Computer in 3 Steps** card with a 15-minute enrollment code:

1. Click **`📋 Copy 1-Line Install Command`** (or **`📋 Copy Local Repo Command`** if you already cloned the repo).
2. Paste and run it in your computer's terminal:
   ```bash
   curl -fsSL https://your-hub-url/install.sh | bash -s -- --code ABCD-1234
   ```
3. The script automatically registers your computer with a dedicated revocable credential, installs the background LaunchAgent/systemd service, and connects live within 2 seconds.

<div align="center">
  <img src="docs/assets/step2-pair-en.png" width="260" alt="Step 2: Copy the 1-line enrollment command" /><br/>
  <sub><strong>Step 2 Screen:</strong> Copy the 1-line command from the onboarding card and run it in your computer terminal.</sub>
</div>

---

### Step 3: Scan QR Code on Your Phone (Passwordless Login)

1. In your computer browser, click **`📱 Phone QR Login`**.
2. Point your phone's camera at the QR code on screen — your phone logs in immediately without typing the password!
   - *Smart LAN Detection*: If you opened `http://localhost:8080` on your computer, the QR sheet automatically switches the QR code URL to your computer's LAN IP (`http://192.168.x.x:8080`) so your phone on the same Wi-Fi connects on the first try.
3. **Optional (Recommended on iPhone)**: In Safari, tap **Share → Add to Home Screen**, open the app from your Home Screen, and enable **Lock-Screen Push** in **Settings** to receive instant alerts when a task finishes or needs approval.

<div align="center">
  <img src="docs/assets/step3-qr-en.png" width="260" alt="Step 3: Scan QR code with your phone camera" /><br/>
  <sub><strong>Step 3 Screen:</strong> Scan the QR code with your phone camera for instant passwordless login.</sub>
</div>

---

## Supported AI Coding Tools

The background daemon automatically discovers local sessions across all 6 supported coding tools on your machine:

| AI Coding Tool | View Live Sessions | New / Resume Prompt | Emergency Stop | Mobile Approval & Question Popups | Live Mid-Run Steer |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **DeepSeek Harness (DSH)** | ✅ | ✅ | ✅ | ✅ *(Shell approvals + `ask_user_question` / `exit_plan_mode` cards)* | ✅ |
| **Antigravity IDE** | ✅ | ✅ *(Connect-RPC + official `agy` ACP bridge)* | ✅ | ✅ *(Connect-RPC + `agy` ACP + native keystroke fallback)* | ✅ |
| **OpenAI Codex** | ✅ | ✅ *(`codex app-server` + `codex exec` fallback)* | ✅ | ✅ *(JSON-RPC approvals & question cards via `app-server`)* | ✅ |
| **Tencent WorkBuddy** | ✅ | ✅ *(ACP HTTP+SSE)* | ✅ | ✅ *(ACP permission popups)* | ✅ |
| **Claude Code** | ✅ | ✅ *(via `claude --resume`)* | ✅ | ✅ *(Native `PermissionRequest` Hook: Bash, Edit, Write, MCP &amp; `AskUserQuestion`)* | — |
| **Doubao Desktop (`豆包电脑版`)** | ✅ *(Observe-only)* | — | — | — | — |

---

<a id="ai-capabilities-and-beta-features"></a>
## AI Capabilities &amp; Beta Features

As PocketAgents adds more AI-assisted workflows, model credentials and feature settings are cleanly decoupled under **Settings → AI &amp; Features**:

- **Global AI Model Pool (`AI Models & Providers`)**: Add your BYOK API keys once (Google Gemini, Volcengine Doubao Seed-ASR 2.0 / Seed-TTS 3.0, Alibaba DashScope Qwen Omni Realtime, Deepgram Nova-3, DeepSeek, Ark, OpenAI, OpenRouter, Ollama, or any OpenAI-compatible endpoint — encrypted at rest with AES-256-GCM) with 1-tap inline connectivity probes and clear usage badges showing which features use each provider.
- **Adaptive Bottom Navigation**: Users who haven't added cloud AI voice keys see the classic **`📂 Files`** button in the center of the bottom bar; once an enabled cloud AI voice key is configured, it automatically upgrades into the elevated C-position **AI Command Orb** (while the TopBar `🎧` shortcut and **Settings → AI Models** remain reachable anytime).
- **Independent Chat Voice (`Chat Voice`)**: Configure chat hold-to-talk dictation (STT) and reply read-aloud (`🔊 Listen` TTS with live `1x–3x` speed switching) independently from Walk Mode — or keep either on free device-native speech.
- **`🎧 Walk Mode (Beta)`**: Hands-free real-time streaming voice hub (pipeline or 1-key Realtime), zero-traffic local voice-wake standby, proactive spoken task briefings (`Detailed` / `Full Readout` / `Concise`), an Apple Music-style collapsible **Floating Mini Bar**, and a 1ms 3-digit voice PIN guard (`L2`) on destructive shell commands.
- **`🎯 External Plugins (Protocol v1.1)`**: Optional plug-and-play external companion services rendered below AI replies, with per-workspace allowlists and strictly scoped inbound prompt dispatch (approvals, file access, and settings are blocked).

> [!IMPORTANT]
> **Walk Mode `(Beta)` — Web vs. Full Native iOS Companion App**
>
> Due to mobile browser sandbox and OS power restrictions, **pure Web / Safari PWA** cannot reliably hold background audio sessions, duck foreground video/music apps, or silently wake the microphone while your screen is locked or while you switch to another app.
>
> The **complete hands-free Walk Mode experience** (background APNs silent wake, cross-app audio ducking while watching videos/listening to music, and lock-screen tap-to-reply voice focus) runs on our **private native iOS companion app** (not uploaded to this public web repository).
>
> 👉 **Want early access / TestFlight to the full native iOS companion app?** Leave a comment in [GitHub Issues](https://github.com/oscarka/pocketagents/issues) or [Discussions](https://github.com/oscarka/pocketagents/discussions) so we know there is demand!

### Important Setup &amp; Usage Notes

- **HTTPS Required for Mic &amp; Push**: Browsers block `getUserMedia` (hold-to-talk / Walk Mode mic) and iOS Home-Screen Web Push on plain `http://` LAN IPs. Same-Wi-Fi `npx pocketagents` works right away for approvals &amp; chat; for full voice and push notifications, deploy over HTTPS (Railway 1-click, Cloudflare Tunnel, or your own reverse proxy).
- **Antigravity IDE 2.0 (`agy` ACP Bridge)**: PocketAgents integrates Antigravity IDE 2.0's official `agy` CLI ACP protocol (with 1-tap CLI installation from mobile Settings) alongside Connect-RPC. If a conversation tab was already open on your Mac while you sent replies from your phone, switch tabs or refresh the desktop window to reflect the latest remote messages.
- **Security &amp; Cost Hygiene**: Always use a strong `HUB_TOKEN`, enable **Settings → Require Phone Approval** on public Hubs, keep the **L2 3-digit PIN** guard active for voice approvals, and remember that leaving Walk Mode running continuously with cloud ASR/TTS consumes extra battery and API quota.

---

## 🧩 Official Plugins (1-Tap GitHub Install)

Install any official plugin right from your phone under **Settings → Extensions → ➕ Install from GitHub**, then tap **⚡ Sync** inside the unified plugin card to mirror it across all your other online computers. Browse all ecosystem plugins on GitHub via topic [`#pocketagents-plugin`](https://github.com/topics/pocketagents-plugin).

| Category | Plugin | Repository | What It Adds |
| :--- | :--- | :--- | :--- |
| 🎨 **Creative &amp; Media** | **🎬 TapNow Studio** | [`oscarka/pocketagents-plugin-tapnow`](https://github.com/oscarka/pocketagents-plugin-tapnow) | Real-time Tapies balance vs. cost drawer, video/image model selectors, mobile photo &amp; MP4 library upload, official TapNow MCP, and isolated Chrome MP4 uploader |
| 🎨 **Creative &amp; Media** | **🎥 LibTV Studio** | [`oscarka/pocketagents-plugin-libtv`](https://github.com/oscarka/pocketagents-plugin-libtv) | Mobile LibTV Studio parameter/asset/gallery drawer, zero-dependency LibTV CLI MCP bridge, native image/MP4/audio upload, and Seedance 2.6/2.5 + Kling 4.5 workflows |
| 🤝 **Multi-Host Workflow** | **🔁 Multi-Host Relay** | [`oscarka/pocketagents-plugin-relay`](https://github.com/oscarka/pocketagents-plugin-relay) | Cross-computer Builder ↔ Verifier auto-relay loop with 6 hard anti-spin boundaries, SQLite blackboard MCP, and unattended Headless Chrome `recording.mp4` UI review |

---

<a id="whats-new"></a>
## 📅 What's New (Recent Releases)

> 💡 Grouped **one drawer per day** with every exact version tag preserved inside; see [`CHANGELOG.md`](CHANGELOG.md) for granular per-release notes.

<details open>
<summary><strong><code>2026-12-22 – 2026-12-28 · v1.2.22 – v1.2.31</code> — WebRTC P2P SCTP Stabilization &amp; Seamless HTTP Resume, Super-Agent Blackboard Manager, Zero-Trust Plugin Prerequisite Checks + LibTV Studio, 5G Push-Tap Wake Recovery &amp; Full Shared-Member Antigravity/Voice Archive</strong></summary>

- **WebRTC P2P Stabilization, Seamless P2P → HTTP Byte-Offset Resume &amp; Download UX (`v1.2.31`)**:
  - Stabilized large-file P2P transfers with bounded SCTP congestion control (`64–256 KiB`), RFC 4960 SACK Gap Ack Block tracking &amp; fast retransmit, `16 KiB` paced frames, and a 4s iOS ICE recovery grace period.
  - Added **seamless P2P → HTTP `Range` resume** (keeping received prefix bytes instead of restarting at 0%), unified video download progress/cancel UX, `fs-tunnel` download slot priority + `20s` slice stall fast-fail, and 2-worker HTTP concurrency aligned with host upload slots.
- **Blackboard Manager, Plugin Prerequisite Checks, LibTV Studio &amp; Shared-Member Fixes (`v1.2.31`)**:
  - Shipped **Super-Agent Blackboard Manager** (Wave 1–2 hardening + Walk Mode voice integration + 8 audit fixes including harness isolation, stream-resume race, and EN i18n).
  - Added **zero-trust install-time plugin prerequisite checks &amp; 1-tap fix UX**, launched the official **[`oscarka/pocketagents-plugin-libtv`](https://github.com/oscarka/pocketagents-plugin-libtv)** plugin, and allowed shared members to preview their own Antigravity brain `.md` artifacts safely while exempting member chats from admin sync caps.
- **5G Push-Tap Wake Recovery &amp; Zero-Stall Resync (`v1.2.23`, `v1.2.29 – v1.2.30`)**:
  - Added `[4s, 7s, 15s]` wake timeout ladders to break 5G half-open blackhole sockets (`20.36s` → `4.36s`), iOS hidden-state push-tap wake grace, `serverBootId` Hub-restart sync guards, and instant post-restart full-reply recovery.
- **Family/Team Sharing for Antigravity, WorkBuddy &amp; Cloud AI Voice + Soft-Delete Archive (`v1.2.22`, `v1.2.24 – v1.2.28`)**:
  - Extended shared members to **Antigravity IDE**, **WorkBuddy**, shared cloud AI Voice / AI Command Orb, and iOS Siri/lock-screen quick approvals with strict workspace &amp; session isolation.
  - Added soft-delete **Member Archive** (1-tap Restore / Transfer History to Admin / Permanent Purge + orphan session claim) and closed two deep security &amp; isolation audit rounds (POSIX command confinement, Windows `.cmd` escaping, real-time WS revocation, and race-free purge tombstones).

</details>

<details>
<summary><strong><code>2026-12-21 – 2026-12-22 · v1.2.16 – v1.2.21</code> — Full Windows 10/11 &amp; Huawei Onboarding, Alibaba DashScope Qwen-TTS/ASR, Automated Feishu Bot Bootstrap, DSH v0.3 Approvals &amp; Full-Repo Security/Bundle Hardening</strong></summary>

- **Full-Repo Security, Voice, Windows &amp; Bundle Hardening (`v1.2.21`)**:
  - Hardened shared-member workspace isolation (`targetPath` fail-closed checks, removed member `turbo`, host-side `hardDenied` anti-self-approval, allowlisted `cordis.patch.yml`), fixed WebRTC DTLS fingerprint + `CertificateVerify` + STUN HMAC auth, blocked Web Push SSRF via provider allowlist + DNS validation, bound `cwd` into `mt2` HTML sandbox tickets and stopped `mt4` self-renewal.
  - Fixed Hold-to-Talk (`stt_only`) completion on **Alibaba DashScope Qwen ASR**, **Deepgram**, and **OpenAI Realtime STT**, guarded TTS lookahead &amp; Relay `RelayGuardError` against crashes, fixed Antigravity negative-cache process-scan churn, added Windows binary discovery &amp; `.cmd` spawn handling across Claude Code / Codex / WorkBuddy / headless Chrome recorder, fixed EN→ZH switch &amp; pruned cold-boot JS/CSS bundles (`-32.5 KB` JS / `-11.5 KB` CSS), and excluded local upload/iOS dirs from `.dockerignore`.
- **Windows &amp; Huawei Onboarding, DashScope Voice &amp; Automated Feishu Bootstrap (`v1.2.20`)**:
  - Added silent PowerShell 1-line enrollment (`/install.ps1` with Task Scheduler auto-start &amp; zero-Admin NTFS junction DSH bridge), physical LAN QR filtering (auto-skipping WSL/Clash/VMware virtual adapters), Alibaba DashScope **Qwen-TTS &amp; Qwen-ASR** voice support, and guided Feishu bot setup (`npx pocketagents feishu bootstrap`).
- **DSH v0.2/v0.3 Approvals, CUA &amp; Relay UX (`v1.2.16 – v1.2.19`)**:
  - Aligned DSH v0.3 CUA schema &amp; L2 voice guard, mounted `ask_user_question` across ACP/headless/member flows, preserved Antigravity native Always-Allow options, and added Relay left-edge swipe-back + reliable video/thumbnail/live preview.

</details>

<details>
<summary><strong><code>2026-12-20 – 2026-12-21 · v1.2.0 – v1.2.15</code> — Built-In Dual-Host Relay (Builder ↔ Verifier Auto-Loop), Family/Team Member Sharing &amp; Strict Workspace Isolation, iOS Safari/PWA Zero-Reload Scroll Fix &amp; Secret-Safe CLI / AI Skill</strong></summary>

- **Built-In Dual-Host Auto-Relay &amp; Visual Verification Stage (`v1.2.0 – v1.2.12`)**:
  - Replaced manual blackboard setup with native **Dual-Host Relay** right inside New Task and the top **`🔁 Relays`** filter pill: automatically pairs Builder + Verifier sessions across 1 or 2 computers with git branch/worktree sync, anti-spin guards, interactive summary reports + real H.264 headless Chrome verification recordings, and 1-tap Merge-to-Main.
- **Family &amp; Team Member Sharing with Strict Sandbox Isolation (`v1.2.0 – v1.2.4`)**:
  - Invite family or teammates from **Settings → Shared Members** with 1-tap passwordless links or URL + password, scoped strictly to selected computers, allowed harnesses, and isolated member workspaces (`strictWorkspaceOnly` + `mt4.` HTML sandbox tickets; zero visibility into admin sessions, files, relays, or voice settings).
- **iOS Safari / PWA Zero-Reload Scroll &amp; Voice Reliability (`v1.2.11 – v1.2.14`)**:
  - Eliminated iOS Safari &amp; Add-to-Home-Screen PWA swipe-back double-pop `GET /` reloads (`overlay-router.js` in-memory iOS overlay stack), released hidden chat GPU layers at `260ms` while keeping DOM teardown staggered past scroll settle, removed no-op `#authOverlay` poll mutations, added anomaly-only `/api/perf/diag`, and hardened iOS hold-to-talk audio session stall recovery.
- **Secret-Safe Setup CLI &amp; Tiered AI Agent Skill (`v1.2.15`)**:
  - Added `npx pocketagents status`, `npx pocketagents voice status|setup`, and `npx pocketagents feishu setup` (strictly blocking raw secret argv flags; supporting `--api-key-env` / `--secrets-stdin` / `0600` file merge, auto-detecting local vs Cloud Hub, live testing, and auto-binding Chat Voice &amp; Walk Mode).
  - Upgraded the shared `pocketagents` skill (`skills/pocketagents/SKILL.md` + 4 on-demand `references/*.md` guides mirrored to Codex) with explicit Green/Yellow/Red security boundaries for DSH, Claude Code, Codex, and Antigravity.

</details>

<details>
<summary><strong><code>2026-12-19 – 2026-12-20 · v1.1.0</code> — IM-Grade Delta Sync &amp; Butter-Smooth iOS Scroll, Zero-Trust GitHub Plugin Packages, Unified Multi-Plugin Toolbox &amp; Real iOS PWA Markdown-to-PDF Export</strong></summary>

- **IM-Grade Chat Performance &amp; Butter-Smooth iOS Scrolling (`v1.1.0`)**:
  - **Phase 1 Persistent Stores &amp; Instant Open**: Added gzip-compressed Hub transcript storage (`hub/core/transcript-store.js`), phone IndexedDB MRU transcript cache (`local-transcript-db.js`), and `?waitMs=` command long-polling so reopening conversations loads instantly without blocking reloads.
  - **Phase 2 Host-to-Hub Delta Heartbeats &amp; Disk Diet**: Hosts negotiate `deltaHeartbeat`, skip compaction/redaction completely on idle ticks, send only mutated tasks with SHA-1 per-task memoization, and keep Hub state &amp; cold plugin events slim on wire and disk.
  - **iOS List Scroll &amp; Exit-Chat Smoothness**: Keyed 90-row list DOM reuse, zero no-op DOM/style writes, scroll-deferred list mutations, scroll-safe post-exit chat DOM release, and mask-free SVG icons.
- **Zero-Trust GitHub Plugin Packages, Multi-Plugin Toolbox &amp; Multi-Session Studio (`v1.1.0`)**:
  - **Two-Phase Zero-Trust GitHub Installer**: Safely preview any GitHub plugin repo in an isolated staging dir (hooks/symlinks disabled, size capped, L2 escalation with 4-digit confirmation code &amp; commit-SHA pinning), sync companion Antigravity skills/MCP with ownership protection, remotely check updates/toggle/uninstall, and **1-tap sync installed plugins across all your other online computers**.
  - **Unified `🧩 Plugins` Toolbox &amp; Tabbed Summary Cards**: Composer toolbar always stays clean (`🧩 Plugins` when idle; green dot + active count `🟢 🧩 Plugins (N)` when active in the current chat); Toolbox clearly separates active vs standby plugins per chat, merges multiple chat cards into a single tabbed shell (with `· Status` / `· Panel` disambiguation), and cleanly exits mobile fullscreen chat when tapping `Manage ›`.
  - **Multi-Session Workflow Studio**: Lazy-loaded Studio (`pocketagents-plugin-studio.js`) supports both billing/media plugins (quotes, balance, gallery, 16:9 inline video, mobile uploads) and non-billing multi-host workflows (`showBalanceBanner: false`, cross-host `session_select`, external HTTP `actionId` dispatch, fail-closed workspace scope guards, and 6,000-char head+tail reply forwarding).
- **Real Client-Side Markdown-to-PDF Export for iOS PWA (`v1.1.0`)**:
  - Replaced broken hidden `iframe.print()` on iOS Home-Screen PWAs with a zero-dependency lazy PDF 1.4 generator (`markdownPdfExport.js`) supporting CJK/emoji, callouts, multi-page repeating-header tables, code blocks, embedded preview screenshots, and Tap #1 native iOS Share Sheet export.

</details>

<details>
<summary><strong><code>2026-12-18 · v1.0.9</code> — Unified Non-Video Preview/Save Cache &amp; Coalesced Downloads + Global Session Sync &amp; Display Settings (Pinned-Exempt Quotas &amp; Inactive Auto-Hide)</strong></summary>

- **Global Session Sync &amp; Display Settings (`v1.0.9`)**:
  - Added **Settings → Session Sync &amp; Display** (full EN/ZH + Light/Dark support) with zero-restart live sync to all online computers (`POST /api/session-sync-policy`):
    - **Pinned &amp; Active Exempt from Limits** (ON by default): pinned, running, and approval-waiting chats always stay visible without stealing normal unpinned slots (permanently fixing recent chats disappearing upon unpinning when many chats are pinned).
    - **Auto-Hide Inactive Chats (Unpinned Only)**: filter idle unpinned chats by `All` / `30d` / `14d` / `7d` while keeping pinned and running chats forever.
    - **Per-Tool Recent Chat Quotas (`0–60`, step 5)**: tune Antigravity, DSH, WorkBuddy, Codex, Claude Code, and Doubao independently (`0` = pinned/active only), with automatic host parse-cache scaling to avoid extra disk I/O or battery drain.
- **Unified Non-Video File Cache &amp; Coalesced Preview/Save Downloads (`v1.0.9`)**:
  - Previewing and Saving PDF, Word (`.docx`), PowerPoint (`.pptx`), lossless original images, and other non-video files now share a single bounded client cache (`40 MB / 12 items / 10 min` LRU; videos stay intentionally separated for HLS streaming vs full MP4 download).
  - Concurrent preview + Save taps coalesce into **1 HTTP fetch** with shared progress and ref-counted abort safety; already-loaded files trigger iOS native Share/Save in 0ms on the first tap without a second-tap prompt, and Cloud Hub RAM cache now serves `download=1` &amp; `Range` requests without re-reading the host computer.

</details>

<details>
<summary><strong><code>2026-12-16 – 2026-12-17 · v1.0.8</code> — Antigravity Generative UI Embeds, Mobile Document Upload (PDF/Word/PPT up to 20 MB), Markdown Audio &amp; Gallery UX, Zero-Reflow Chat Scroll &amp; Inline Custom Approval Input</strong></summary>

- **Antigravity Generative UI Inline Widgets (`<agent-embed>`) (`v1.0.8`)**:
  - Directly renders sandboxed interactive HTML embeds inline in chat &amp; Markdown previews with light/dark semantic theme tokens, auto-height postMessage sizing, strict CSP isolation, and a Hub-cached Tailwind proxy (`/sandbox-vendor/tailwindcss.min.js`) for reliable mobile loading.
- **Mobile Multi-Format Document Upload (`v1.0.8`)**:
  - Upload PDF, Word (`.docx`/`.doc`), PowerPoint (`.pptx`/`.ppt`), Excel (`.xlsx`/`.xls`/`.csv`), TXT, Markdown, and ZIP files up to **20 MB** straight from your phone; persisted cleanly with real extensions under `.dsh-uploads` on your Mac and guarded against corrupting legacy daemons.
- **Markdown Preview Suite: TTS Playback, Swipeable Lightbox Gallery &amp; Return Back-Stack (`v1.0.8`)**:
  - Listen to long Markdown reports with 1x–3x live speed controls, swipe horizontally across every image inside a document lightbox, and jump into nested images, videos, or sub-documents with a dedicated `✕ Return to <file>.md` back-stack restoring your exact scroll position.
- **Zero-Reflow Long-Chat Scrolling &amp; Incremental Bubble DOM (`v1.0.8`)**:
  - Eliminated per-frame `getBoundingClientRect()` forced layouts in the chat scroll hot path, rebuilt `#chatMessages` into 3 persistent slots with per-bubble incremental patching (keeping earlier inline images, videos, Mermaid diagrams, and embeds untouched across streaming and approval/file-card updates), upgraded `findSessionGlobal` to O(1), skipped hidden mobile list re-normalization during fullscreen chat, added `IntersectionObserver` lazy mounting for off-screen `<agent-embed>` cards, and locked all 5 invariants with automated regression tests.
- **Approval &amp; Question Card Custom Input Fixes + Auto-Expanding Deny Reason Box (`v1.0.8`)**:
  - Fixed single-select decision cards silently sending Option 1 instead of typed custom answers (now auto-deselects presets on input, highlights the custom row, and reads live DOM values for IME safety), hardened Triage Deck custom focus/input activation, and added an auto-expanding inline instruction box when selecting the deny option (`No (tell the agent what to do instead)`) to deny + steer in one tap.

</details>

<details>
<summary><strong><code>2026-12-12 – 2026-12-15 · v1.0.2–v1.0.7</code> — Mobile Word/PPT Preview, Zero-Battery-Loss Approval Fast-Path, Reading Bookmark Hardening, 3-Layer Permission Presets &amp; Push/Badge Accuracy</strong></summary>

- **Mobile-First Word (`.docx`) &amp; PowerPoint (`.pptx`) Inline Preview (`v1.0.7`)**:
  - Added a lazy-loaded, zero-backend inline document viewer (`docx-preview` + `pptxtojson`) supporting pinch-zoom, mobile reflow reading mode, slide navigation, strict HTML/DOM sanitization, 0-RTT Hub RAM caching (up to 8 MB), and friendly download hints for legacy `.doc` / `.ppt` files — adding 0 KB to initial app load.
- **Zero-Battery-Loss Approval Fast-Path &amp; Host Sync Optimization (`v1.0.7`)**:
  - **Host Daemon**: Ranked Antigravity FSEvents watchers by live `transcript.jsonl` modification time (up to 16 main slots, automatically skipping completed subagents), eliminated slow-RTT periodic double-heartbeat storms while keeping 5s low-power idle backoff intact, and bounded Antigravity Connect-RPC model/error lookups to the trailing 6 steps (cutting heavy multi-tool step payloads from >10 MB to tens of KB).
  - **Cloud Hub &amp; Mobile**: Added a zero-throttle `<1.5 KB` `event: approval_fast` SSE fast lane emitted ahead of `state_delta`, enriched APNs approval pushes with compact command/option previews for 0ms instant approval cards on tap, coalesced iOS push-tap + foreground wake bursts (`2–3` fetches → `1`), and deferred non-urgent earlier-history hydration when opening an active approval.
- **Reading Bookmarks (`📖 To Read`) Cross-Feature Hardening (`v1.0.7`)**:
  - Unified chat viewport positioning under a single-owner `scrollMode` state machine, anchored reading progress strictly to the latest AI reply (not entire 30-turn history), eliminated false-positive auto bookmarks during cold hydration / running / approval states, and auto-cleared stale mobile bookmarks upon desktop continuation or fresh conclusions while keeping manual `📌 To Read` pins immune.
- **Push Accuracy, Cross-Host Badge Counts &amp; Subtask Silence (`v1.0.5–v1.0.6`)**:
  - Fixed iOS app icon badge counts to aggregate cross-host approvals and fresh unread conclusions accurately (excluding running/approval tasks and >24h stale unread), guarded transcript parsers against regex pollution from tool outputs, pushed debounced alerts for terminal interrupted turns, isolated APNs `collapseId` per turn/approval, and suppressed noisy background subagent/subtask completion pushes.
- **3-Layer Cross-Harness Permission Presets, Antigravity Quota Errors &amp; Performance (`v1.0.2–v1.0.4`)**:
  - Shipped 3-layer permission policies (**Host Default → Harness → Per-Conversation**) with universal Always-Allow + destructive/network safety firewall across Antigravity, Codex, Claude Code, DSH, and WorkBuddy; surfaced structured Antigravity quota/model errors cleanly; and cut Host RSS/CPU, Cloud Hub memory (with Brotli wire compaction), and Web entry bundle size.

</details>

<details>
<summary><strong><code>2026-12-11 · v1.0.0</code> — Voice AI Hub, Adaptive Center Tab, PDF / Mermaid / HTML Previews, Reading Bookmarks, DSH Desktop Bridge &amp; Release Security Hardening</strong></summary>

- **Real-Time Voice AI Hub &amp; Adaptive Navigation (`v1.0.0`)**:
  - Shipped full-duplex WebSocket streaming voice (`/api/voice/stream`) supporting **Volcengine Doubao Stream ASR 2.0 / TTS 3.0**, **Alibaba DashScope Qwen Omni Realtime**, **Deepgram Nova-3**, **OpenAI Realtime**, and **Google Gemini**, with zero-traffic local voice-wake standby, barge-in echo cancellation, 0ms deterministic fast-path commands, and multi-turn new-task draft confirmation.
  - Added **adaptive bottom-bar navigation**: fresh installs without cloud AI keys keep the classic **`📂 Files`** center tab; once a valid cloud AI voice key is active, the center tab upgrades automatically into the **AI Command Orb**.
  - Expanded in-chat `🔊 Listen` &amp; Walk Mode playback speed to **`1x / 1.25x / 1.5x / 2x / 3x`** with zero-restart live rate switching and pitch-preserved residual scaling; hardened every cloud AI failure path with clean native/rule-router fallbacks.
- **Rich Mobile Media, Document Previews &amp; Reading Flow**:
  - Added built-in **PDF canvas viewer** (`pdfjs-dist` with pinch-zoom &amp; page navigation), inline **Mermaid diagram rendering** with fullscreen lightbox, mobile auto-fit &amp; paged slide navigation for **sandboxed HTML previews**, and smart **HLS / 206 Range** video quality switching (`Auto / 480p / 720p / Original`).
  - Added **Reading Bookmarks (`📖 To Read`)**, automatic scroll-position resume, an **Approval-Jump Return Banner** (`↩ Return Now`), and gesture-locked scroll anchoring so scrolling upward never snaps back to the bottom.
- **Deep Harness Integrations (DSH Desktop, Antigravity IDE 2.8+ &amp; External Plugins v1.1)**:
  - Added **DSH Desktop bidirectional approval bridge** (`scripts/register-dsh-desktop-bridge.mjs`), Antigravity **step revert**, no-workspace (`无项目`) stability lock, `hub_<PORT>.json` discovery, and **External Plugin Protocol v1.1** (multi-plugin workspace allowlists + scoped inbound prompt dispatch).
- **1.0.0 Security &amp; Reliability Hardening**:
  - Enforced **directory-scoped `mt2` HTML sandbox tickets** (removing global `mt1` access &amp; wildcard CORS from sandboxed iframes), **stale approval code rejection (`409 STALE_APPROVAL`)** with cross-session binding checks, **`scope: 'device'` token isolation** (`403 DEVICE_SCOPE_FORBIDDEN` on admin routes), unconditional enrollment host-takeover protection (`409`), read-only vault lock on decrypt failure, and full English/Chinese UI parity.

</details>

<details>
<summary><strong><code>2026-11-25 – 2026-11-26 · v0.9.15–v0.9.41</code> — Decoupled AI Model Pool &amp; Chat Voice, Walk Mode (Beta) Floating Mini Bar, Antigravity 2.0 <code>agy</code> ACP Bridge &amp; Volcengine 3.0</strong></summary>

- **Decoupled AI Model Pool, Independent Chat Voice &amp; `(Beta)` Feature Labels (`v0.9.41`)**:
  - Split **Settings** into **AI &amp; Features** (`AI Models & Providers`, `Walk Mode (Beta)`, `Chat Voice`, `Goal Copilot (Beta)`) and **Notifications &amp; General** (`Lock-Screen Push`, `Appearance`, `Language`).
  - Promoted API keys into a single shared **AI Models &amp; Providers** pool with per-feature usage pills (`Walk·STT/Brain/TTS`, `Chat·STT/TTS`), and made **Chat Voice** 100% independent from Walk Mode (removing implicit `Follow Walk Mode` coupling and adding an inline `Test Chat TTS` button).
- **Walk Mode `(Beta)` Floating Mini Bar, Doubao TTS Priority &amp; 3-Tier Briefing Detail (`v0.9.39–v0.9.40`)**:
  - Split Walk Mode into active mode vs. expanded canvas: tapping collapse minimizes Walk Mode into an Apple Music-style **Floating Mini Bar** (`#walkMiniBar`) with a TopBar headphone shortcut so you can browse sessions, code, and files while background briefings keep playing.
  - Added 3 configurable **`Briefing Detail`** levels (`Detailed` default 140–280 chars / `Full Readout` direct verbatim read / `Concise` 1–2 sentences) with 3200-char transcript context, plus cloud TTS wake priority and lock-screen tap-to-reply voice focus hooks.
- **Antigravity IDE 2.0 Official `agy` ACP Bridge, 1-Tap CLI Installer &amp; Adaptive Walk Mode UI (`v0.9.34–v0.9.38`)**:
  - Added native support for Antigravity IDE 2.0's official **`agy` ACP** protocol with 1-tap mobile `agy CLI` installation, capability negotiation, proxy resilience, clean session-close handling, and a degraded-mode diagnostic banner when `agy` is missing.
  - Redesigned Walk Mode into a clean adaptive **Light / Dark / System** minimalist voice canvas (`v0.9.37`) and added an isolated APNs push channel (`v0.9.35`) alongside Safari W3C Web Push (zero impact on existing Web Push).
- **Apple-Native Settings Redesign, Volcengine Seed-ASR 2.0 / Seed-TTS 3.0 &amp; Full EN Localization (`v0.9.20–v0.9.33`)**:
  - Rebuilt Settings in Apple-native minimalist style with inline vector SVG icons, protocol-first unified Provider forms, and inline connectivity probes.
  - Added **Volcengine Seed-ASR 2.0** async `/submit + /query` transcription, **Volcengine Seed-TTS 3.0** HTTP streaming (`X-Api-Key`), Node 20 Happy Eyeballs IPv4/IPv6 fix for Ark APIs, iOS Safari `AudioSession` ordering fix before `getUserMedia`, LaunchAgent UTF-8 locale pinning (fixing CJK mojibake), `run_workflow` worker session hiding, and complete English UI coverage across Settings, Voice, and Walk Mode.
- **60% Slimmer State Sync &amp; Faster Resume (`v0.9.15–v0.9.19`)**:
  - Trimmed `/api/state` payloads by ~60%, added compact transcript polling (`/transcript?compact=1`), tightened Service Worker `notificationclick` focus retry, and sped up SSE reconnect to 5 seconds.

</details>

<details>
<summary><strong><code>2026-11-24 · v0.9.9–v0.9.14</code> — Safari AudioSession Music-Ducking, Numbered Multi-Approval Voice Queue, Spoken Summaries &amp; Guided BYOK Setup</strong></summary>

- **Walk Mode Music-Ducking, Anti-Mixup Numbered Voice Queue &amp; Proactive Spoken Summaries (`v0.9.14`)**:
  - **iOS Safari `navigator.audioSession` Music-Ducking**: Keeps background music playing in crisp stereo (`ambient`) while Walk Mode idles, switches to `transient` to duck music volume during spoken briefings (auto-restoring afterward), and locks AirPods hands-free mic routing (`play-and-record`) after `getUserMedia`.
  - **Numbered Multi-Approval Anti-Mixup Queue &amp; Sequential Triage**: Every pending approval gets a stable FIFO slot (`#1`, `#2`, `#3`) with session name; when multiple approvals exist, vague `"approve"` without a slot/code/session or fresh 45s briefing focus is strictly blocked and prompts by slot number; finishing `#1` automatically reads `#2` next. Supports dynamic 2-option browser deny (`optionIndex = 2`) and spoken option selection (`"pick option 2"`, `"slot 1 pick B"`).
  - **Rich Proactive Briefings (`POST /api/voice/briefing`) &amp; Hands-Free Auto-Listen**: Reads multiple-choice questions with options aloud, summarizes completed tasks into 1–2 spoken sentences via your BYOK brain, and auto-opens the mic for a 5.5s reply window (silently closing and restoring music if you don't speak).
- **Guided 3-Step Mobile Voice &amp; BYOK Configuration UX (`v0.9.13`)**:
  - Reordered the mobile Voice Copilot setup drawer into a true **`① Keys` → `② Profiles` → `③ Test`** flow with a 2×2 visual provider picker (`Google Gemini`, `DeepSeek / Ark / OpenAI`, `Volcengine ASR`, `Volcengine TTS`), auto-naming blank key labels, Volcengine API Key vs AppID+Token auth toggle, and collapsible `⚙️ Advanced` parameters so first-time setup requires pasting only 1 key.
  - Added **1-Tap Recommended Profiles** right after saving a key (e.g. *All-Gemini 1-Key Setup*, *Free Native Speech + Gemini/DeepSeek Brain*, or *Volcengine + Gemini Flagship Mix*), clear human labels &amp; quick model/voice chips for every field in custom mixing, plain-language `👂 Ear / 🧠 Brain / 🗣️ Mouth` summary pills, and inline missing-key jump buttons.
- **Antigravity Subagent Live Running-State Bubbling &amp; Coordinated Stop (`v0.9.12`)**:
  - After approving a child subagent popup on mobile, parent sessions whose own trajectory is `IDLE` now accurately stay **`🟢 Running`** with live step progress (`🌐 Subagent "..." running in background (step N)...`) in both the session list and the bottom green control bar while any child subagent is actively `CASCADE_RUN_STATUS_RUNNING`.
  - Strict anti-false-positive guards (`isSubagentActivelyRunning`) rely exclusively on live LanguageServer RPC (`status === CASCADE_RUN_STATUS_RUNNING`, `!killed`, no pending `waitingSteps`, and `lastModifiedTime` freshness `< 15 min`), ensuring idle browser subagent tabs, completed subagents, and stale/zombie trajectories never falsely show as running. Tapping **Stop** on the parent also cancels actively running child subagents via `CancelCascadeInvocation`.
- **Antigravity Subagent Approval Bubbling &amp; Round-2 Deep Security Hardening (`v0.9.11`)**:
  - **Subagent Approval Bubbling &amp; Remote Approval**: Automatically detects Antigravity IDE child subagents (such as browser upload/permission subagents) blocked in `WAITING_FOR_USER` even when the parent chat is `IDLE`, surfaces their 2-option or 4-option approval popup directly onto the parent chat &amp; lock-screen push, and routes mobile `Approve` / `Deny` (`HandleCascadeUserInteraction`) straight to the blocked subagent's `cascadeId`.
  - **Round-2 Defensive Security Hardening**: Seed-bound `mediaTicket` &amp; Zero-Trust `hst_` signing keys (`mediaSeed` + optional `HUB_SIGNING_SECRET`), `revokedHostTokens` tombstones, bare `HUB_TOKEN` heartbeat block (`403 DEVICE_APPROVAL_REQUIRED`), strict per-host isolation across shared endpoints, `/fs/rtc-offer` admin-only auth + DTLS fingerprint verification, global API auth-failure rate limiting, pre-auth gzip-bomb &amp; per-route body caps, IPv4/IPv6/DNS Voice SSRF protection, Voice L2 `commandLine` risk classification &amp; 3-strike PIN lockout, host `Range:` redaction &amp; firmlink/traversal fixes, shell-free `pbcopy`, frontend `escJsStr`/CSP sandbox hardening, immutable `root:root` deployments, and least-privilege split CI/OIDC publishing.
- **Zero-Trust Phone-Approved Access Gate &amp; Real-Time Intrusion Push Alerts (`v0.9.10`)**: Added a 1-tap **"Require Phone Approval for New Devices / Computers"** switch in Settings — once enabled, every approved browser holds its own `dev_...` credential, and even with `HUB_TOKEN`, any unknown browser lands on a 6-digit verification waiting screen while your trusted phone receives an instant lock-screen push &amp; top approval banner (`✓ Allow` / `🚫 Deny`), and bare master-token API calls are hard-blocked (`403 DEVICE_APPROVAL_REQUIRED`). New computers enrolling via `/api/hosts/join` enter a `pending_approval` quarantine until approved on your phone (with `HUB_RESET_TRUSTED_DEVICES=1` break-glass recovery). Added real-time intrusion detection &amp; push alerts (forged `hst_` tokens, sensitive path probes, brute force, unauthorized scans with real client IP via `TRUST_PROXY=1`), cloud-metadata SSRF blocking in `voice-vault.js`, atomic state persistence (`tmp + rename`), tightened CORS &amp; `/api/health` privacy, and expanded secret redaction (`ark-`, `hst_`, `AIza`, `AQ.Ab`, `ghp_`, `mt1.`).
- **BYOK Multi-Provider Voice Copilot, OLED Walk Mode (`🎧`) &amp; 3-Digit L2 PIN Guard (`v0.9.9`)**: Shipped an open-source, zero-hardcoded-key voice copilot with AES-256-GCM encrypted credential storage (`0600`) supporting Google Gemini, Volcengine Doubao Flash ASR / Seed-TTS 2.0, and any OpenAI-compatible provider (DeepSeek, Ark, OpenAI, OpenRouter, SiliconFlow, Groq, Ollama) with independent STT / Brain / TTS mix-and-match and per-model thinking controls. Includes a full-screen pure-black **OLED Walk Mode** (AirPods MediaSession, Auto-VAD, barge-in interruption, Wake Lock), a **1ms deterministic 3-digit voice PIN guard (L2)** before approving destructive commands (`rm -rf`, `git push --force`, `DROP TABLE`, `sudo`), and a **Voice Lab** dry-run latency bench — plus HMAC-signed `hst_...` host token verification and workspace sensitive-directory denylist hardening.

</details>

<details>
<summary><strong><code>2026-11-20 · v0.9.1–v0.9.8</code> — Unified File/Markdown Export, Native Antigravity Plugin Cards, 1-Min Offline UX, 0-RTT Images &amp; Native Multi-Platform Plugins</strong></summary>

- **Unified All-File Export/Share Engine &amp; Markdown 5-Action Sheet (`v0.9.8`)**: Added a single-line top-bar `⤓` export action across mobile &amp; desktop file previews; media/binary files trigger native Save/Share immediately while Markdown files offer 5 enhanced actions — **Save/Share Original**, **Export Styled Standalone HTML**, **Copy Raw Markdown**, **Copy Plain Text**, and **Print / Save as PDF** — with 0ms sync `File` packaging to prevent iOS gesture timeouts.
- **Native Antigravity Plugin Cards, Protocol Pills &amp; Remote Enable/Disable (`v0.9.7`)**: Rendered `<plugin-card>`, `customization://`, `sidecar://`, and `conversation://` links as native interactive mobile cards/pills synced live with installed host plugins (`GetAllPlugins` RPC + `agy plugin list` fallback), with an in-app Plugin Detail drawer and 1-tap remote enable/disable via `agy plugin enable/disable`.
- **1-Min Offline Detection, SSE Liveness Push &amp; 10-Min Queue Send (`v0.9.6`)**: Tightened offline detection to `60s` with active `host_liveness` SSE pushes, dimmed offline rows in-place, downgraded stale running/approval badges to gray offline states, and kept offline chat composers active in amber **`⏳ Queue Send`** mode (auto-executes if the computer reconnects within 10 minutes).
- **0-RTT Image Stream &amp; Hub RAM Hot-Cache (`v0.9.5`)**: Eliminated the blocking `/fs/read` round-trip before opening images, added a `24 MiB` LRU / `90s` TTL / `304` Hub RAM hot-cache with single-flight thumbnail deduplication, and prevented slow image loads from ever jumping back to the directory listing.
- **Swipe Triage `🔊 Listen` TTS &amp; Automatic Multi-Computer Legacy Rename Migration (`v0.9.4`)**: Added 1-tap `🔊 Listen` / `⏹ Stop` / `⚡ Summary | 📖 Full` / `1x–1.5x` playback directly on Swipe Triage conclusion cards and expanded full-reply modals (with silent cold-hydration upgrade and auto-mute on swipe/mic); added `HubAgent.migrateLegacyCustomTitles()` on daemon boot so every enrolled computer automatically migrates its own legacy `~/.dsh/session-titles.json` titles into Antigravity IDE, Claude Code &amp; DSH after clicking 1-tap Host Upgrade.
- **Bidirectional Session Rename Sync Across All 5 Harnesses (`v0.9.3`)**: Added native `setAntigravityConversationTitle` (Connect-RPC `UpdateConversationAnnotations` `annotations.title` + atomic `.pbtxt` fallback preserving `pinned:true`), Claude Code `.jsonl` `custom-title` read/write, and offline DSH zstd `session/title` frame append; automatically clears stale `~/.dsh/session-titles.json` overrides so desktop renames never get permanently shadowed, with optimistic mobile title updates.
- **Native Multi-Platform Agent Plugins &amp; Zero-Hang Claude Hook (`v0.9.2`)**: Added native GitHub-installable plugin manifests for **Antigravity** (`plugin.json` + `skills/pocketagents/SKILL.md` + `assets/logo.svg`), **Claude Code** (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, isolated `.claude-plugin/hooks.json`), and **OpenAI Codex** (`.codex-plugin/plugin.json` + `.agents/plugins/marketplace.json` → `plugins/pocketagents`), validated with `agy plugin validate` and `claude plugin validate`; added live watcher heartbeat/lock checks and `--from-plugin` deduplication to `claude-permission-hook.js` so stopped daemons never block Claude Code terminals.
- **Unified `pocketagents` Launch (`v0.9.1`)**: Aligned GitHub repo (`oscarka/pocketagents`), npm CLI (`npx pocketagents` with OIDC provenance), multi-arch GHCR image (`ghcr.io/oscarka/pocketagents:latest`), and live sandbox (`https://pocketagents.agentrun.vip/?demo=1`); tightened mobile chat swipe-back strictly to rightward drags from the left edge (`14%`, `48–72px`) and fixed 4 conclusion unread bugs (stale Antigravity `created_at` timestamps, fast `idle -> idle` turn detection, non-conclusion read receipt overwrites, and background `visibilityState === 'hidden'` auto-reads).

</details>

<details>
<summary><strong><code>2026-11-19 · v0.8.9–v0.9.0</code> — PocketAgents Rebrand (<code>npx pocketagents</code>), Claude Code Approvals, Antigravity <code>ask_question</code> &amp; <code>?demo=1</code> Sandbox</strong></summary>

- **PocketAgents Launch (`v0.9.0`)**: Rebranded repository and primary CLI package to **PocketAgents** (`github.com/oscarka/pocketagents`, `npx pocketagents`, `ghcr.io/oscarka/pocketagents:latest`) with automatic 301 redirect from legacy `deepseekharness-remotecontrol` links and full DSH Market compatibility.

- **Antigravity `ask_question` Interactive Options &amp; Reliable Resume (`v0.8.20–v0.8.21`)**: Parsed `ask_question` `questions` &amp; hydrated truncated `tool_calls` from `transcript_full.jsonl` into structured `kind: 'question'` cards (fixing the generic `Yes, allow this time` fallback), and cleanly cancelled the waiting step before delivering the user's selected choices via `SendUserCascadeMessage` so Antigravity resumes running immediately instead of treating it as a skipped popup.
- **Native Claude Code Mobile Approvals (`v0.8.19`)**: Added official Claude Code `PermissionRequest` Hook bridge (`claude-permission-hook.js` + `--install-claude-hook` / auto-install in `npx`), real-time `<120ms` FSEvents approval watcher, 1-tap `Allow` / `Always allow in this chat` (`updatedPermissions`) / `Deny` and `AskUserQuestion` structured answers — bringing full mobile &amp; Swipe Triage approvals to all 5 coding harnesses (Claude Code, Codex, Antigravity IDE, DSH &amp; WorkBuddy).
- **1-Command `npx` Terminal QR &amp; Zero-Backend Interactive Demo (`v0.8.18`)**: Added executable `npx deepseekharness-remotecontrol` (`dsh-remote`) CLI that boots an embedded local Hub + local session watcher and prints a scannable ISO/IEC 18004 Unicode QR code right in the terminal; shipped a completely isolated, zero-backend `?demo=1` interactive sandbox (2 hosts, 5 AI engines, Swipe Triage, HTML live preview) and repositioned README &amp; visuals for Claude Code, Codex, Antigravity IDE &amp; DSH.
- **Explicit Interruption Notices &amp; Latest-Turn Previews (`v0.8.16–v0.8.17`)**: Reset `lastOutput` on each new `USER_INPUT` and aligned list previews strictly to the newest transcript message so stalled turns never leak older replies; collapsed repeated Antigravity `ERROR_MESSAGE` stream drops (`⚠️ Interrupted (×N)`) into standalone notices with `⚠️ Interrupted` status and added an inline resume banner when a turn pauses after tool steps.
- **Zero-Lag Conclusion State Sync (`v0.8.15`)**: Removed CDN-buffered `gzip` encoding on `/api/events` SSE (`80ms` default / `30ms` urgent conclusion flush), wired Service Worker `PUSH_RECEIVED` + `NOTIFICATION_CLICK` + `1.2s` foreground resume to force immediate `/api/state` refresh, pruned `inflightCommands` immediately on conclusion, and cut Antigravity `RUNNING` RPC cache TTL from `2.5s` to `350ms`.
- **Bidirectional Multi-Harness Session Pinning &amp; Zero-Flake CI (`v0.8.13–v0.8.14`)**: Added Hub-persisted `sessionPinState` (`POST /api/sessions/pin` + SSE), mobile **`📌 Pinned Conversations`** section headers, and 2-way native sync across **Antigravity IDE** (`annotations/<convId>.pbtxt` + Connect-RPC `UpdateConversationAnnotations` + FSEvents watch), **DSH Desktop** (`workspace.json`), **Codex Desktop** (`.codex-global-state.json` incl. Electron atom state), **WorkBuddy** (`workbuddy.db` + `pinned-sessions.json`), and **Doubao** (LevelDB `pinned`); enforced `sqlite3` `.timeout 5000` + WAL and `--test-concurrency=4` to eliminate CI `SQLITE_BUSY` flakes.
- **Clickable User-Bubble Image Thumbnails &amp; Sticky-Bottom Scroll Lock (`v0.8.12`)**: Replaced raw upload path text inside user bubbles with clickable fixed-aspect image thumbnails (`.dsh-uploads` / `.user_uploaded` fallback, zoom &amp; save); upgraded chat scrolling to a gesture-driven `chatPinnedToBottom` state machine + capture-phase `<img>` `load` &amp; `ResizeObserver` anchoring to prevent sudden upward jumps.
- **Theme-Aware Artifact/Diff Cards &amp; Drag-Up Expandable Preview Drawer (`v0.8.9–v0.8.11`)**: Replaced hardcoded dark monospace cards with adaptive light/dark default-collapsed single-line bars, added Artifact `Expand ⌄ / Collapse ⌃`, Files-Changed collapse/View-Diff drawer &amp; auto-hiding **Mark Reviewed**, and upgraded `#inChatFileSheet` with native two-detent drag-up expansion (`80dvh` ↔ `97dvh`).

</details>

<details>
<summary><strong><code>2026-11-18 · v0.7.8–v0.8.8</code> — Swipe Triage Deck, HLS + WebRTC P2P Video, PWA Gestures / Outbox WAL &amp; Instant Launch</strong></summary>

- **Zero-Loss Outbox WAL, Zero-Jump Session Open &amp; PWA Gestures (`v0.8.4–v0.8.8`)**: Added `dsh_inflight_outbox_v1` write-ahead outbox with `45s` upload timeout and strict anti-mid-upload reload guards; upgraded `lite=1` bootstrap to silent full 48k-char background hydration + `flex-shrink: 0` uncrushed cards; shipped full-width bidirectional iOS PWA swipe-back (touch-safe during SSE streams) and heavy-damped 2-stage pull-to-refresh (`32px` deadzone, `155px` sync, `285px` cache-clearing reload).
- **Standard HLS Streaming, Zero-Dep WebRTC P2P &amp; Cloud Run Small-Chunk Pipeline (`v0.7.8`, `v0.8.2–v0.8.3`)**: Upgraded video playback to RFC 8216 HLS (`index.m3u8` + `4s .ts` / `30fps` + lazy `hls.js` + automatic `~/.dsh/cache/hls` GC), paired with pure-Node.js WebRTC `RTCDataChannel` P2P direct streaming, `1 MiB / 2 MiB` `720p` fast-preview slices, and `fs_abort` cancellation; added remote `📂 Browse Folder` &amp; `＋ New Workspace` creation plus SW dynamic build rollover.
- **Swipe Triage Deck, `<100ms` Post-Upgrade Launch &amp; Native iOS PNG Icons (`v0.8.0–v0.8.1`)**: Added gesture-driven card-stack triage for approvals, questions &amp; unread conclusions (full zh/en); introduced SW Stale-While-Revalidate App-Shell cache, parallel `<head>` `?lite=1` preload (~75% smaller), in-memory Brotli/Gzip, CDN edge self-warming, zero-white-screen deferred upgrades, and full-bleed raster PNG Home Screen icons.
- **Uninterrupted Code-Reply Voice Playback (`v0.7.9`)**: Added anti-GC utterance pinning, CommonMark §4.5 code-fence parsing, and `WakeLock` with **`📖 Full`** default mode for uninterrupted long-reply listening.

</details>

<details>
<summary><strong><code>2026-11-17 · v0.7.5–v0.7.7</code> — Voice Accuracy Overhaul, High-Signal Push De-Noising, Long-Press Image Save &amp; Draft Isolation</strong></summary>

- **Self-Healing Sent Draft Cleanup (`v0.7.7`)**: Added `lastSentComposerGuard` and `reconcileDeliveredComposerDraft` to prevent iOS IME ghost commits and 5G `Load failed` drops from restoring already-sent text into the input box.
- **Clean Artifact Chips, Long-Press Image Save &amp; Per-Session Image Drafts (`v0.7.6`)**: Deduplicated custom Antigravity `.md` deliverable blocks and fixed flex ellipsis; enabled `450ms` long-press native Save/Share in iOS Standalone PWAs without highlighting `📎 Quote`; scoped unsent image attachments strictly per `sessionId`.
- **Native Voice Accuracy &amp; iPhone / Feishu Push De-Noising (`v0.7.5`)**: Waited for neural `isFinal` homophone rescoring instead of cutting off at `380ms`, added LCS de-duplication &amp; `25ms` pause restart; introduced shared zero-LLM `push-formatter.js` stripping Markdown/paths/filler, suppressing subagents, and debouncing `1.5s` transient approvals.

</details>

<details>
<summary><strong><code>2026-11-16 · v0.7.4</code> — 1-Tap Reply Voice Playback (<code>🔊 Listen</code>), Cloud Run Stream Hardening &amp; Multi-Hub Sync</strong></summary>

- **Zero-Config Algorithmic Reply Voice Playback (`v0.7.4`)**: Added **`🔊 Listen`** beside **`📋 Copy Reply`** with `< 5ms` Markdown-to-speech cleaning, **`⚡ Summary`** / **`📖 Full`** toggle, in-place `1x / 1.25x / 1.5x` speed switching, and auto-mute on mic tap.
- **Cloud Run Tunnel Abort Resilience &amp; Multi-LanguageServer Arbitration (`v0.7.4`)**: Propagated `AbortController` disconnects across `/api/fs-tunnel`, ranked concurrent Antigravity hubs deterministically by `lastModifiedTime`, and serialized CI release workflows.

</details>

<details>
<summary><strong><code>2026-11-15 · v0.7.3</code> — Official Marketplace Listing &amp; OIDC Provenance Publishing</strong></summary>

- **Official `awesome-dsh-plugin` Listing &amp; OIDC Trusted Publishing (`v0.7.3`)**: Listed in the official marketplace catalog with `screenshots.json` and switched npm publishing to tokenless GitHub Actions OIDC (`npm publish --provenance` + SLSA v1 attestation).

</details>

<details>
<summary><strong><code>2026-11-14 · v0.7.2</code> — Full-Featured OpenAI Codex Remote Engine (<code>app-server</code> + <code>codex exec</code>)</strong></summary>

- **Reliable Multi-Turn Codex Messaging, Reasoning Effort &amp; MCP Approvals (`v0.7.2`)**: Added automatic `thread/unsubscribe` + stale writer-lock recovery, lossless `mergeCodexTranscripts`, reasoning-effort switching (`High` / `xHigh`), live `📋 Plan` checklists, `Files With Changes` diff cards, and mobile MCP tool approvals.

</details>

<details>
<summary><strong><code>2026-11-13 · v0.7.1</code> — Subagent Lifecycle Folding &amp; ChatGPT-Style Unboxed Chat Flow</strong></summary>

- **Subagent Folding &amp; Unboxed Document Flow (`v0.7.1`)**: Folded Antigravity / DSH / Claude Code subagents inline into parent conversations while filtering orphan subagent chats; removed outer assistant bubble borders for `~15%` wider mobile reading width.

</details>

<details>
<summary><strong><code>2026-11-12 · v0.6.8–v0.7.0</code> — DSH Market Bundle, Adaptive Video Engine, Mobile HTML Live Preview &amp; Doubao Adapter</strong></summary>

- **1-Click DSH Market Install &amp; Embedded Local Hub (`v0.7.0`)**: Full DSH `>= 0.2.0` bundle manifest that auto-starts an embedded local Control Hub on port `8788` with Wi-Fi QR pairing when no cloud Hub is configured.
- **3-Tier Adaptive Video Engine &amp; Zero-Buffering Tunnel (`v0.6.9`)**: `< 2ms` MP4/MOV parser routing direct play, lossless `faststart` remux, and hardware H.264 transcode over a `TTFB < 100ms` streaming tunnel with multi-Range lossless download.
- **Mobile Interactive HTML Preview, In-Place iOS Video Save &amp; Doubao Adapter (`v0.6.3–v0.6.8`)**: Isolated `null`-origin sandbox preview for HTML code blocks/files, in-place Share-Sheet video save, Doubao Desktop observe-only adapter, WeChat-style hold-to-talk voice, and `state_delta` incremental SSE (`98%+` bandwidth savings).

</details>

<details>
<summary><strong><code>2026-11-11 · v0.5.6–v0.5.8</code> — Streaming File Tunnel, <code>206 Range</code> Video Player, WorkBuddy Auto-Recovery &amp; Mobile Speech</strong></summary>

- **WorkBuddy Auto-Recovery, Mobile Speech &amp; Zero-Keystroke Approval Idempotency (`v0.5.7–v0.5.8`, `v0.6.2`)**: Isolated `workbuddy-cli` OAuth credentials, added per-`cwd` ACP process pool auto-recovery + bidirectional `workbuddy.db` sync, direct mobile speech recognition, and idempotent `alreadySettled` approval protection.
- **Reverse Streaming File Tunnel, `206 Range` Video &amp; Deep Codex/WorkBuddy Streaming (`v0.5.3–v0.5.6`)**: Added `/fs/list|read|stream` + `/api/fs-tunnel`, 240s graceful SSE rotation for Cloud Run, `inflightCommands` zero-flicker sends, and Codex `app-server` / WorkBuddy `ACP` live streaming.

</details>

<details>
<summary><strong><code>2026-11-09 · v0.5.0</code> — Bilingual Console (<code>EN</code> / <code>中文</code>), Inline Images &amp; File Preview Chips</strong></summary>

- **Bilingual Web Console**: Added automatic browser language detection (`en` / `zh`) plus a 1-tap `🌐 EN / 中文` switcher in the Login screen, Top Bar, and Settings.
- **Inline Chat Images & Clickable File Chips**: Local images generated by DSH or Antigravity IDE (including `.gemini/antigravity/brain/` artifacts and `carousel` blocks) render directly inside mobile chat bubbles, and local `[file.py](file:///...)` links render as 1-tap code/asset preview chips with instant Hub blob caching and daemon fast-flush (`<200ms`).
- **DSH Multiple-Choice & Plan Popups**: Full mobile support for DSH `ask_user_question` (single/multi-select + custom note) and `exit_plan_mode` plan confirmation cards.
- **First-Time Onboarding & Cloud Run Resilience**: Automatic `~/.dsh/hub-state.json` fallback when running without Docker, automatic LAN IP substitution for `localhost` QR codes, and stateless `hst_...` host token auto-recovery across Cloud Run container scaling.
- **Host Power & Network Telemetry**: Settings cards display real-time laptop battery percentage, charging/AC status, low-battery warnings, and Wi-Fi/LAN latency (`rttMs`).

</details>

<details>
<summary><strong><code>2026-11-07 · v0.4.0</code> — 1-Line Enrollment, Revocable Host Tokens &amp; Screenshot Upload</strong></summary>

- Added 15-minute multi-host enrollment codes (`/install.sh`), per-host Ed25519 fingerprint pinning & independent token revocation, and mobile camera/photo-library screenshot attachments with client-side Canvas compression.

</details>

<details>
<summary><strong><code>2026-11-06 · v0.3.0</code> — Multi-Harness Support (Antigravity, Codex, Claude) &amp; Rust Turbo</strong></summary>

- Added unified session discovery and remote control for Antigravity IDE, OpenAI Codex, and Claude Code alongside DSH, powered by the `dsh-turbo` native accelerator and bidirectional SSE streaming.

</details>

<details>
<summary><strong><code>2026-11-05 · v0.2.0</code> — iOS 16.4+ Lock-Screen Web Push, Host Migration &amp; E2EE Sharing</strong></summary>

- Added RFC 8291/8292 zero-dependency Web Push lock-screen notifications, 1-click cross-computer session migration, and AES-256-GCM end-to-end encrypted shareable replay links (`#k=`).

</details>

---

## Security & Privacy

- **Zero-Trust Phone-Approved Access Gate (`v0.9.10`)**: Enable **"Require Phone Approval"** in Settings so every new browser login (even with the correct `HUB_TOKEN`) and every newly enrolled computer must be explicitly approved on your trusted phone (with a 6-digit verification code and instant lock-screen push notification), plus 1-tap device revocation and `HUB_RESET_TRUSTED_DEVICES=1` break-glass recovery.
- **Real-Time Intrusion Push Alerts**: Automatically logs and pushes high-signal alerts to your phone on forged `hst_` host tokens, sensitive credential path probes, password brute-force, and unauthorized API scans (with automatic token redaction and `TRUST_PROXY=1` real-IP resolution).
- **Mandatory Password Gate &amp; HMAC-Signed Host Tokens**: The Control Hub refuses to start unless `HUB_TOKEN` is set. Each enrolled computer receives an HMAC-signed, host-bound `hst_...` token pinned to its Ed25519 device fingerprint; revoking one machine or rotating `HUB_TOKEN` immediately invalidates compromised credentials.
- **Encrypted BYOK Voice Vault &amp; Workspace Confinement**: Optional BYOK voice API keys are encrypted at rest with AES-256-GCM (`0600`) with cloud-metadata SSRF blocking; host file tunnels enforce `realpath` prefix checks and block sensitive home credential directories (`~/.ssh`, `~/.aws`, `~/.dsh`, `.env`, etc.).
- **End-to-End Encrypted Sharing**: When you generate a session replay link, encryption happens on your computer using AES-256-GCM; the decryption key stays in the URL `#k=` fragment and is never sent to the server.
- **Transparent Plugin Permissions Disclosure**: When installed as a DSH plugin, this package reads local AI coding session directories on your machine (`~/.dsh`, Antigravity, Codex, Claude Code, WorkBuddy, Doubao) and streams workspace files only on explicit user preview requests. It contains **zero third-party telemetry and zero vendor relay calls** — listening locally with token/pairing authentication by default, and connecting outbound only if you explicitly configure your own `FEISHU_HUB_URL` or Feishu self-built app credentials.

---

## FAQ

<details>
<summary><strong>1. I clicked "Approve" on my phone, why didn't Antigravity IDE press confirm on my Mac?</strong></summary>
<br/>
On macOS, open <strong>System Settings → Privacy &amp; Security → Accessibility</strong> and enable the switch for Terminal / Node (or tap <strong>🚀 Boost Speed → Unlock Accessibility Permission</strong> inside the mobile console to pop up the macOS authorization dialog remotely).
</details>

<details>
<summary><strong>2. Why didn't my iPhone receive lock-screen push notifications?</strong></summary>
<br/>
iOS only allows Web Push for web apps added to the Home Screen. Open your Control Hub URL in <strong>Safari</strong>, tap <strong>Share → Add to Home Screen</strong>, launch it from your Home Screen icon, and tap <strong>Settings → Enable Push</strong>.
</details>

<details>
<summary><strong>3. How do I uninstall or stop the background agent on my computer?</strong></summary>
<br/>
Run <code>./connect-host.sh --uninstall</code> in the repo directory, or unload the LaunchAgent with:<br/>
<code>launchctl unload ~/Library/LaunchAgents/com.dsh.remotecontrol.plist</code>
</details>

<details>
<summary><strong>4. Why did Tencent WorkBuddy ask for a one-time browser login, or why didn't an already-open Desktop tab refresh live?</strong></summary>
<br/>
• <strong>One-time CLI OAuth</strong>: WorkBuddy Desktop encrypts its GUI token via OS Keychain, so the daemon isolates a dedicated <code>workbuddy-cli</code> OAuth credential (<code>workbuddy-cli.info</code>) so neither side logs the other out. On your first mobile prompt (or via <code>node dsh-feishu/daemon.mjs --workbuddy-login</code>), click <strong>Authorize</strong> once in the browser window opened on your computer.<br/>
• <strong>Desktop session cache</strong>: Mobile turns sync directly to <code>~/.workbuddy/projects/*.jsonl</code> and <code>workbuddy.db</code>. Because WorkBuddy Desktop caches already-opened conversations in memory without watching external file appends, quit and reopen WorkBuddy Desktop (<code>Cmd + Q</code>) when back at your Mac to view mobile turns inside previously opened tabs.
</details>

<details>
<summary><strong>5. Why does Walk Mode (Beta) pause on lock screen or while switching to other apps on iOS Web/Safari? How can I get the full native iOS experience?</strong></summary>
<br/>
Mobile Safari and Home-Screen PWAs are restricted by iOS sandbox &amp; background power policies, which suspend background audio sessions, block cross-app audio ducking while watching videos in other apps, and restrict background microphone activation. The full hands-free lock-screen &amp; background audio-ducking experience runs on our private native iOS companion app (not uploaded to this public repository). If you would like early access / TestFlight to the full native iOS app, please leave a comment in <a href="https://github.com/oscarka/pocketagents/issues">GitHub Issues</a> or <a href="https://github.com/oscarka/pocketagents/discussions">Discussions</a>!
</details>

<details>
<summary><strong>6. Why doesn't voice input or Web Push work on <code>http://192.168.x.x</code>?</strong></summary>
<br/>
Modern mobile browsers treat non-localhost <code>http://</code> origins as insecure contexts and block microphone permissions (<code>getUserMedia</code>) and Web Push subscriptions. Use <code>npx pocketagents</code> on same Wi-Fi for instant approvals &amp; chat, and deploy behind HTTPS (Railway 1-click, Cloudflare Tunnel, or Nginx + TLS) when you want mobile voice input, Walk Mode (Beta), and lock-screen push notifications.
</details>

---

## License

Released under the [MIT License](./LICENSE).
