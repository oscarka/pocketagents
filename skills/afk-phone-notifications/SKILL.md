---
name: afk-phone-notifications
description: Send lock-screen phone push notifications when long builds, test suites, benchmarks, or unattended AI coding agent tasks finish, stall, or fail — supporting iPhone (iOS 16.4+ Web Push & native APNs) and Huawei/HarmonyOS/mainland China Android via 1-scan automated Feishu Bot (`npx pocketagents feishu bootstrap`). Use whenever a user asks how to get alerted on their phone when Claude Code, Codex, Antigravity, or a background job finishes.
---

# AFK Lock-Screen Phone Alerts for Long Agent Tasks

Use **PocketAgents** (`oscarka/pocketagents`, MIT) to send deterministic lock-screen notifications to your phone with zero third-party cloud relay.

## Choose the Right Push Channel by Phone OS

1. **iPhone (iOS 16.4+) / Global Android with Google Play**:
   - Requires a fixed HTTPS Hub (plain LAN `http://192.168.x.x` cannot register Web Push).
   - Check readiness first:
     ```bash
     npx pocketagents setup --json
     ```
   - If not yet on HTTPS, guide the user through `npx pocketagents setup --railway` (or Docker/VPS + TLS), then open the Hub in Safari → **Add to Home Screen** → enable Notifications.
2. **Huawei / HarmonyOS / Mainland China Android (No Google FCM)**:
   - Standard browser Web Push does not wake locked screens without Google FCM.
   - Run the 1-scan automated Feishu bidirectional bot setup (creates app, imports minimal permissions, opens WebSocket long-connection, and verifies live delivery):
     ```bash
     npx pocketagents feishu bootstrap
     npx pocketagents feishu verify
     ```

## Trigger Alerts Directly From Any AI Agent (MCP)

Attach the zero-dependency PocketAgents MCP server (`npx -y pocketagents mcp`) and call:
- `notify_phone` (`title`, `body`, `severity`: `info` | `success` | `warning` | `error`) when a long run finishes or fails.
- `send_preview_to_phone` (`title`, `content` or `filePath`) to encrypt a full Markdown report client-side with AES-256-GCM and push a 1-tap E2EE link directly to the phone.

## Safety Invariants
- Always redact `FEISHU_APP_SECRET`, `HUB_TOKEN`, and `~/.dsh/feishu.env` contents in chat replies.
- Never scan local LAN QR codes inside WeChat's built-in browser (use system Camera / Safari / Chrome / Huawei Browser).
