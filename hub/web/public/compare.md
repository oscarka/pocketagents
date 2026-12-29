# PocketAgents vs. TRAE SOLO Mobile vs. Orca vs. OpenClaw (Objective 2026 Comparison)

> Last updated for **PocketAgents v1.2.32** · [Interactive Zero-Install Demo](https://pocketagents.agentrun.vip/?demo=1) · [GitHub (MIT)](https://github.com/oscarka/pocketagents)

Developers running long-lived AI coding sessions often ask which remote-control or mobile companion fits their workflow. Every tool below makes deliberate architectural trade-offs. This comparison sticks strictly to verifiable capabilities and real limitations.

## Quick Decision Guide

- **Use PocketAgents** if you run **Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH), or WorkBuddy** on your own Mac / Windows / Linux computers and want a **100% self-hosted, zero-vendor-relay mobile console + MCP phone-approval server** (`npx pocketagents`).
- **Use ByteDance TRAE SOLO Mobile** if you already use ByteDance's TRAE IDE exclusively and want a vendor-managed cloud sandbox + official mobile app without self-hosting.
- **Use Orca** if you work mostly at a desktop monitor and want a desktop GUI for orchestrating parallel git worktrees across multiple local coding CLIs.
- **Use OpenClaw** if you want a general autonomous personal agent gateway integrated directly into Telegram, WhatsApp, or Slack channels.

## Side-by-Side Architecture Matrix

| Capability | PocketAgents | ByteDance TRAE SOLO Mobile | Orca | OpenClaw |
| :--- | :--- | :--- | :--- | :--- |
| **License & Hosting** | **MIT · 100% self-hosted** (LAN, Railway, VPS, Docker, NAS) | Closed-source · ByteDance managed cloud | Open-source desktop app | Open-source self-hosted gateway |
| **Third-Party Code Relay** | **Zero** (direct between your hosts & your Hub) | Required (TRAE cloud account) | Local desktop (optional remote) | Self-hosted gateway + IM platform servers |
| **Multi-Harness Support** | **Claude Code, Codex, Antigravity IDE, DSH, WorkBuddy** | TRAE SOLO only | Claude Code, Codex, Gemini CLI | Agent-agnostic bridges |
| **Mobile Approval UX** | Swipe Triage Deck, 1-tap Bash/Edit/MCP approvals, multi-choice popups, 3-digit PIN guard | Mobile diff review & command handoff | Basic notifications / desktop-first | Chat-command replies in IM apps |
| **MCP Human-in-the-Loop** | **Built-in (`npx -y pocketagents mcp`)**: `ask_human_on_phone`, `notify_phone`, `send_preview_to_phone`, `relay_to_host` | Not exposed as neutral MCP | Not exposed as neutral MCP | Extensible via skills/plugins |
| **Voice Input & Walk Mode** | **BYOK** (DashScope Bailian, Gemini, Volcengine Doubao Voice, OpenAI, Ollama) + Walk Mode | Proprietary built-in voice | Not built-in | Community plugins |
| **Huawei / Mainland Android Lock-Screen Push** | **Built-in 1-scan Feishu Bot** (`npx pocketagents feishu bootstrap`) + iOS Web Push / APNs | Native mobile app push | Not tailored for no-FCM phones | Relies on Telegram/Slack/Feishu app |
| **Multi-Computer Control** | **Yes** (single mobile view across macOS / Windows / Linux + scoped `hst_...` host tokens) | Paired PC + TRAE cloud sandbox | Local machine focused | Multi-node gateway |
| **Rich Mobile File & Media Preview** | **Yes** (Markdown, PDF, interactive HTML sandbox, WebRTC P2P + HLS video, E2EE `/share/:id#k=...`) | Unified diff viewer | Desktop IDE file explorer | Chat attachments |
| **Try Before Installing** | **Yes** — [zero-login live sandbox](https://pocketagents.agentrun.vip/?demo=1) | Requires account + app install | Requires desktop install | Requires gateway setup |

## Real Trade-Offs & Honest Limits of PocketAgents

1. **HTTPS requirement for mobile mic & Web Push**: Running plain `http://192.168.x.x` on local Wi-Fi works in 5 seconds for chat and approvals, but mobile browsers block microphone recording and Web Push over non-HTTPS LAN IPs. For full 4G/5G voice and push, deploy a fixed HTTPS Hub (e.g., Railway 1-click or your own VPS + TLS).
2. **Self-hosted control plane, not a cloud IDE**: PocketAgents does not host your LLMs or spin up remote cloud coding VMs for you — it connects your phone securely to the agents running on your own hardware.
3. **Pairing with Orca / OpenClaw**: Because PocketAgents exposes a neutral stdio MCP server (`npx -y pocketagents mcp`), you do not have to abandon OpenClaw or desktop orchestrators — you can attach PocketAgents as your dedicated mobile approval, voice, and E2EE preview layer.

## Tell Your Agent to Set Up PocketAgents

Copy this single prompt into Claude Code, OpenAI Codex, Antigravity IDE, or Cursor:

> Help me set up PocketAgents so I can approve commands and receive completion alerts from my phone. First run `npx pocketagents setup --json` (read-only), then explain Local LAN vs. fixed Railway HTTPS and wait for my choice before starting any server.
