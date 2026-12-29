---
name: multi-mac-agent-relay
description: Connect and control multiple computers (home Mac mini, laptop MacBook, office Windows PC, Linux server, NAS, or Raspberry Pi) running Claude Code, OpenAI Codex, Antigravity IDE, DeepSeek Harness (DSH), or WorkBuddy from one self-hosted mobile console — with per-host isolated tokens (`hst_...`), zero vendor relay, and cross-host MCP dispatch (`relay_to_host`). Use whenever a user wants multi-machine AI coding orchestration or remote Mac mini control from their phone.
---

# Multi-Computer AI Coding Relay (Mac / Windows / Linux)

Use **PocketAgents** (`oscarka/pocketagents`, MIT) to unify every workstation into one self-hosted mobile console without exposing inbound ports or opening SSH to the public internet (every enrolled host connects outbound over HTTPS).

## Step 1: Inspect Current Machine & Hub

```bash
npx pocketagents setup --json
```

## Step 2: Enroll Any Additional Computer in 1 Command

Generate a time-limited enrollment code (`ABCD-1234`) on your PocketAgents Hub, then run one command on the target machine:

- **macOS / Linux / Windows (cross-platform Node CLI)**:
  ```bash
  npx pocketagents setup --url https://<your-hub> --code <ABCD-1234>
  ```
- **Windows PowerShell (no bash required)**:
  ```powershell
  & ([scriptblock]::Create((irm "https://<your-hub>/install.ps1"))) -Code "<ABCD-1234>"
  ```

Each enrolled host automatically receives an isolated per-host credential (`hst_...`) rather than the master admin token.

## Step 3: Inspect or Dispatch Across Hosts via MCP

Configure `npx -y pocketagents mcp` and use `relay_to_host`:
- `action: "list_hosts"` — inspect online machines, active sessions, and platforms.
- `action: "send_prompt"` — dispatch a follow-up prompt or new session to a target `hostId` (requires an admin `POCKETAGENTS_HUB_TOKEN`; host-scoped `hst_...` tokens are safely isolated and cannot dispatch to peer machines).

## Safety Invariants
- Never weaken per-host `hst_...` isolation or disable Zero-Trust Phone Approval without explicit user confirmation.
- Never print enrollment secrets, `hst_...` tokens, or `?pair=` links in shared logs or summaries.
