---
name: pocketagents
description: Launch, configure, use, and troubleshoot PocketAgents — the self-hosted mobile remote control console for DeepSeek Harness (DSH), Claude Code, OpenAI Codex, Antigravity IDE, and WorkBuddy. Use whenever the user asks to control AI coding sessions from their phone, print a QR code, configure Voice / API keys (Volcengine Doubao, DashScope Qwen, Gemini, DeepSeek, OpenAI, Deepgram), deploy a 24/7 Cloud Hub or HTTPS, connect multiple computers, set up Feishu bot, use Dual-Host Relay or Goal Copilot, share access with family/team members, or diagnose sync, approval, mic, or push issues.
---

# PocketAgents — Agent Skill & Safe Operations Router

**PocketAgents** (`oscarka/pocketagents`) gives users a 100% self-hosted mobile console for **DeepSeek Harness (DSH)**, **Claude Code**, **OpenAI Codex**, **Antigravity IDE**, and **WorkBuddy** — with zero third-party vendor relay.

- **Repository**: https://github.com/oscarka/pocketagents
- **CLI**: `npx pocketagents`
- **Docker**: `ghcr.io/oscarka/pocketagents:latest`
- **Interactive Sandbox (zero backend)**: https://pocketagents.agentrun.vip/?demo=1

---

## 1. Mandatory First Check & 3-Tier Safety Boundaries

Before modifying any configuration, ALWAYS run the read-only environment check first so you know whether this machine is using **Local Mode** or a **24/7 Cloud Hub** (never silently configure an unused local Hub when the user's phone connects to a Cloud Hub):

```bash
npx pocketagents status
```

Strictly follow these 3 permission tiers:

### 🟢 Green Tier — Execute directly when asked
- Check status & diagnose issues (`npx pocketagents status`, `/api/health`, daemon liveness, HTTPS mic check, push & Accessibility troubleshooting).
- Launch 5-second local LAN Hub + QR (`npx pocketagents`), manage the Claude Code `PermissionRequest` hook (`--install-claude-hook` / `--uninstall-claude-hook`).
- Explain and guide usage of **Dual-Host Relay (双机闭环)**, **Goal Copilot (Beta)**, **Workspace File Preview / Mobile Uploads**, and **FoloToy AI Passport**.

### 🟡 Yellow Tier — Use secret-safe CLI or Web UI (NEVER leak secrets!)
- **Voice & AI Model Pool (BYOK)**: Prefer guiding the user to paste keys directly in the browser (**Settings → AI Models & Providers**). Only if the user explicitly asks you to configure a key via terminal (or already provided one in chat), use `npx pocketagents voice setup` with `--api-key-env <VAR>` or `--secrets-stdin` / `--api-key-stdin`. **NEVER pass raw API keys or `HUB_TOKEN` in CLI argv flags, `curl -H` commands, or chat summaries.**
- **Cloud Hub / Multi-Host Enrollment / Feishu Bot / Sync Policy**: Guide or use `npx pocketagents feishu setup` (`--secret-env` / `--secret-stdin`, writes `chmod 0600` to `~/.dsh/feishu.env` preserving existing Hub config).

### 🔴 Red Tier — Guide ONLY; NEVER silently execute without explicit user confirmation
- **Family / Team Member Sharing** (creating/editing shared members, changing allowed computers or permission modes): guide the user to **Settings → Shared Members** in the mobile/web UI so boundaries stay transparent.
- **Rotating/resetting `HUB_TOKEN`**, **disabling the Zero-Trust Phone Approval gate**, **installing unaudited third-party GitHub plugins**, or **deleting history / reverting commits**.

---

## 2. Task Router (Load Reference Guides On Demand)

Read only the reference file matching the user's current request:

| User Intent | Immediate Action / On-Demand Reference |
| :--- | :--- |
| **Start locally on same Wi-Fi & show QR** | Run `npx pocketagents` (long-running foreground server; start in background or let user run in terminal to scan QR) |
| **Check which Hub / daemon / hooks / voice are active** | Run `npx pocketagents status` (add `--json` for structured check) |
| **Configure Voice / API Keys (聊天按住说话 / 播报 / 边走边听)** | Read [references/voice-and-models.md](./references/voice-and-models.md) |
| **24/7 4G/5G Cloud Hub, HTTPS (mic/push), add 2nd computer, Claude/DSH/Agy hooks** | Read [references/cloud-and-multihost.md](./references/cloud-and-multihost.md) |
| **Dual-Host Relay (双机闭环), Goal Copilot, Feishu Bot, File Preview, AI Passport** | Read [references/advanced-features.md](./references/advanced-features.md) |
| **Family/Team Member Sharing, Zero-Trust Gate, PIN lock, Plugin & Secret Security** | Read [references/security-and-sharing.md](./references/security-and-sharing.md) |

---

## 3. Core Quick Commands

```bash
# 1. Read-only status check (local vs cloud Hub, daemon PID, HTTPS readiness, voice summary)
npx pocketagents status

# 2. 5-second local LAN Hub + QR code (same Wi-Fi, zero config)
npx pocketagents

# 3. Manage Claude Code mobile permission approvals standalone
npx pocketagents --install-claude-hook
npx pocketagents --uninstall-claude-hook

# 4. Inspect or configure Voice & AI Models safely (no raw keys on argv!)
npx pocketagents voice status
npx pocketagents voice setup --provider volcengine_voice --api-key-env VOLC_API_KEY

# 5. Configure Feishu Bot safely into ~/.dsh/feishu.env (chmod 0600)
npx pocketagents feishu setup --app-id cli_xxx --secret-env FEISHU_APP_SECRET
```

---

## 4. Rapid Diagnostics Checklist

1. **Daemon & Hub liveness**: Run `npx pocketagents status`. On macOS also check `launchctl list | grep dsh` and `tail -n 60 ~/.dsh/hub-daemon.log`.
2. **Mobile microphone blocked / Hold-to-Talk fails on LAN IP**: Browsers block `getUserMedia` on plain `http://192.168.x.x`. Point the user to HTTPS deployment (Railway 1-click, Cloudflare Tunnel, or reverse proxy) in [references/cloud-and-multihost.md](./references/cloud-and-multihost.md).
3. **Antigravity IDE click approval didn't fire on macOS**: Enable **macOS System Settings → Privacy & Security → Accessibility** for the terminal/Node runtime running PocketAgents.
4. **iPhone not receiving lock-screen push**: Open the HTTPS Hub URL in Safari → **Share → Add to Home Screen** → open from the Home Screen icon → **Settings → Enable Push**.
5. **Never leak secrets**: Always redact `HUB_TOKEN`, `FEISHU_HUB_TOKEN`, `hst_...`, API keys, `?pair=...` links, and `~/.dsh/feishu.env` / `~/.dsh/local-hub.token` contents in all responses.
