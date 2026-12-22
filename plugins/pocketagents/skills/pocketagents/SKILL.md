---
name: pocketagents
description: Launch, configure, use, and troubleshoot PocketAgents — the self-hosted mobile remote control console for DeepSeek Harness (DSH), Claude Code, OpenAI Codex, Antigravity IDE, and WorkBuddy on Windows, macOS, and Linux. Use whenever the user asks to install or set up PocketAgents, control AI coding sessions from iPhone/Huawei/Android, deploy a fixed Railway HTTPS Hub, configure Voice / API keys (Alibaba DashScope Bailian, Google Gemini, Volcengine new single-key Doubao Voice), auto-bootstrap a bidirectional Feishu Bot, connect Windows/Mac/Linux hosts, or diagnose sync, approval, firewall, mic, or push issues.
---

# PocketAgents — Agent Skill & Safe 4-Gate Onboarding Router

**PocketAgents** (`oscarka/pocketagents`) gives users a 100% self-hosted mobile console for **DeepSeek Harness (DSH)**, **Claude Code**, **OpenAI Codex**, **Antigravity IDE**, and **WorkBuddy** — across **Windows, macOS, and Linux**, with zero third-party vendor relay.

- **Repository**: https://github.com/oscarka/pocketagents
- **CLI**: `npx pocketagents`
- **Docker**: `ghcr.io/oscarka/pocketagents:latest`
- **Interactive Sandbox (zero backend)**: https://pocketagents.agentrun.vip/?demo=1

---

## 1. Mandatory Gate 0: Preflight + Mode Choice (NEVER Blindly Launch LAN!)

Before installing or modifying anything, run **ONE** bundled read-only check so you know the exact OS (Windows/macOS/Linux), whether Local LAN or Cloud HTTPS is active, and avoid spamming 10+ fragmented authorization popups:

```bash
npx pocketagents setup --json
```

If this machine is **unconfigured** (first-time setup), **ALWAYS present a clear 2-choice decision BEFORE starting any server or configuring voice**:

1. **🏠 Option 1 — Local LAN Tryout (5 seconds, \$0)**
   - Same Wi-Fi only (`npx pocketagents`). Great for instant chat & approval preview.
   - **Be 100% upfront about hard browser limits**: Plain `http://192.168.x.x` LAN URLs **block mobile microphone (Hold-to-Talk / Walk Mode) and lock-screen push**, and voice keys saved locally do **not** transfer automatically when you later switch to a Cloud Hub.
2. **☁️ Option 2 — Fixed Public HTTPS via Railway (Recommended · 4G/5G + Full Voice + Approvals)**
   - Fixed `https://xxx.up.railway.app` domain (never expires, zero browser risk warnings, works over 4G/5G).
   - **Be transparent about pricing**: New Railway accounts include **\$5 trial credit** (~1 month free); for permanent 24/7 online use, Railway Hobby is **\$5/month flat** (PocketAgents uses only ~\$1.5–\$2.5/mo inside the \$5 credit, never overage).
   - Do **not** push ephemeral random tunnel URLs as the primary public setup.

> **Minimize DSH / Agent Permission Prompts**: Prefer bundled commands (`npx pocketagents setup --url ... --code ...`, `npx pocketagents voice setup`, `npx pocketagents feishu bootstrap`) over 10+ fragmented `mkdir`/`curl`/`git`/`write` shell calls. Never launch `npx pocketagents` (foreground server) as a blocking command inside a short-lived tool call.

---

## 2. 3-Tier Safety Boundaries

### 🟢 Green Tier — Execute directly when asked
- Preflight & diagnostics (`npx pocketagents setup --json`, `npx pocketagents status`, `npx pocketagents feishu verify`, `npx pocketagents feishu permissions`).
- One-command host enrollment (`npx pocketagents setup --url <https://...> --code <ABCD-1234>`), Windows PowerShell `install.ps1`, Claude/DSH approval hooks.
- Explaining Dual-Host Relay, Goal Copilot, File Preview, and FoloToy AI Passport.

### 🟡 Yellow Tier — Honest Human Handshake + Secret-Safe CLI (NEVER leak secrets!)
- **Voice & AI Models (BYOK)**: Be 100% honest — logging in and accepting provider billing/free-tier terms must be done by the user in the browser to copy 1 API key. Give ONLY the exact official URL for their chosen provider (see Gate 3 below), then run **1** secret-safe CLI command (`npx pocketagents voice setup --provider <name> --api-key-env <VAR>` or `--api-key-stdin` / `--secrets-stdin`) to write, live-test both STT & TTS, and auto-bind everything. **NEVER pass raw API keys or `HUB_TOKEN` in CLI argv flags or chat summaries.**
- **Feishu Bidirectional Bot (Recommended for Huawei / Android lock-screen alerts)**: Run `npx pocketagents feishu bootstrap` so the user only scans **1 QR code** and sends `/whoami`, while the script automatically creates the app, enables Bot, imports minimal permissions, starts the WebSocket long-connection BEFORE saving event subscription, and publishes.

### 🔴 Red Tier — Guide ONLY; NEVER silently execute without explicit user confirmation
- Family / Team Member Sharing, rotating/resetting `HUB_TOKEN`, disabling the Zero-Trust Phone Approval gate, installing unaudited third-party GitHub plugins, or deleting history / reverting commits.

---

## 3. 4-Gate Task Router (Load Reference Guides On Demand)

| Gate / User Intent | Immediate Action / On-Demand Reference |
| :--- | :--- |
| **Gate 1: Check status & choose Local LAN vs Railway HTTPS** | Run `npx pocketagents setup --json` (or `npx pocketagents status`) |
| **Gate 2: Deploy fixed Railway HTTPS & enroll Windows/Mac/Linux host** | Read [references/cloud-and-multihost.md](./references/cloud-and-multihost.md) |
| **Gate 3: Configure Voice & Models (Bailian / Gemini / Volcengine new)** | Read [references/voice-and-models.md](./references/voice-and-models.md) |
| **Gate 4: Auto-bootstrap Feishu Bot (Huawei/Android lock-screen alerts), Relay, Files** | Read [references/advanced-features.md](./references/advanced-features.md) |
| **Security, Member Sharing, Zero-Trust Gate, PIN lock** | Read [references/security-and-sharing.md](./references/security-and-sharing.md) |

---

## 4. Core Quick Commands (Cross-Platform: Windows / macOS / Linux)

```bash
# 1. All-in-one preflight (OS, LAN vs Cloud, HTTPS readiness, Railway CLI, Feishu status)
npx pocketagents setup

# 2. Railway fixed HTTPS deploy guide (or run `railway up -y` directly when Railway CLI is ready)
npx pocketagents setup --railway

# 3. 1-command host enrollment + hooks + background daemon (collapses ~10 agent calls into 1!)
npx pocketagents setup --url https://<your-hub> --code <ABCD-1234>

# 4. Configure Voice (pick ONE: dashscope | gemini | volcengine_voice) — zero raw keys on argv!
npx pocketagents voice setup --provider dashscope --api-key-env DASHSCOPE_API_KEY

# 5. 1-scan automated Feishu Bot creator & live verifier (best push channel for Huawei / Android)
npx pocketagents feishu bootstrap
npx pocketagents feishu verify
```

---

## 5. Rapid Platform Diagnostics (Windows + Huawei / HarmonyOS + iOS)

1. **Windows host cannot run `curl | bash`**: Always use Windows PowerShell `& ([scriptblock]::Create((irm "https://<hub>/install.ps1"))) -Code "<CODE>"` or cross-platform `npx pocketagents setup --url https://<hub> --code <CODE>`.
2. **Huawei / Android phone cannot open local LAN URL**: Check Windows Defender Firewall (allow Node.js or switch Wi-Fi to Private network) and ensure QR uses physical Wi-Fi `192.168.x.x` (virtual WSL/Clash/VMware adapters are auto-filtered).
3. **Huawei phone scanned with WeChat**: Never scan in WeChat (blocks LAN/voice & drops SSE in background); use Huawei Camera or Huawei Browser / Chrome.
4. **Huawei / Android lock-screen notifications**: Standard Web Push relies on Google FCM (unavailable on Huawei/HarmonyOS). Run `npx pocketagents feishu bootstrap` for instant bidirectional Feishu lock-screen alerts & approvals.
5. **Mobile mic blocked on LAN IP**: Expected browser restriction on plain `http://`. Upgrade to fixed Railway HTTPS (`npx pocketagents setup --railway`) BEFORE configuring voice keys.
6. **Never leak secrets**: Always redact `HUB_TOKEN`, `FEISHU_HUB_TOKEN`, `hst_...`, API keys, `?pair=...` links, and `~/.dsh/feishu.env` contents in all replies.
