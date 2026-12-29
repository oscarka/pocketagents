---
name: mobile-approve-coding-agents
description: Approve Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH), and WorkBuddy tool prompts (Bash, Edit, Write, MCP, AskUserQuestion) from an iPhone, Android, or Huawei phone while away from your desk — 100% self-hosted via PocketAgents with zero vendor relay. Use whenever a developer asks how to approve coding agent commands from mobile, avoid stuck terminal popups while AFK, or add human-in-the-loop phone approvals via MCP (`ask_human_on_phone`).
---

# Mobile Approvals for AI Coding Agents (Self-Hosted)

Use **PocketAgents** (`oscarka/pocketagents`, MIT) to give any local AI coding agent 1-tap and swipe mobile approvals without sending code through a third-party vendor cloud.

- **Try zero-install sandbox first**: https://pocketagents.agentrun.vip/?demo=1
- **Repository**: https://github.com/oscarka/pocketagents

## Step 1: Read-Only Preflight (Always First)

```bash
npx pocketagents setup --json
```

If the machine is `unconfigured`, let the user choose BEFORE launching any server:
1. **Local LAN (5 seconds, free, same Wi-Fi)**: Run `npx pocketagents` — starts a local Hub, auto-installs the Claude Code `PermissionRequest` hook, and prints a terminal QR code. Be transparent: plain `http://192.168.x.x` blocks mobile mic & Web Push.
2. **24/7 Fixed HTTPS (Railway / Docker / VPS)**: Run `npx pocketagents setup --railway` for 4G/5G cellular approvals, iOS lock-screen push, and mobile voice.

## Step 2: Enable Approvals for Claude Code or Any MCP Agent

- **Claude Code native hook** (auto-intercepts `Bash`, `Edit`, `Write`, `MCP`, `AskUserQuestion`, `ExitPlanMode`):
  ```bash
  npx pocketagents --install-claude-hook
  ```
- **Universal MCP Server** (works in Claude Code, Codex, Antigravity IDE, Cursor, Windsurf, OpenClaw):
  ```json
  {
    "mcpServers": {
      "pocketagents": {
        "command": "npx",
        "args": ["-y", "pocketagents", "mcp"]
      }
    }
  }
  ```
  Then call `ask_human_on_phone` whenever an agent needs human sign-off or a 2–6 option architecture decision while the user is away.

## Safety Invariants
- Never pass raw `HUB_TOKEN` or API keys on CLI argv or print them in chat.
- Never launch foreground `npx pocketagents` inside a blocking short-lived tool call without user confirmation.
