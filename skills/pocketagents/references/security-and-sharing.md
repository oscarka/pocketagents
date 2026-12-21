# Security, Family/Team Sharing & Hard Red-Tier Rules (🔴 Red Tier)

PocketAgents controls live shells and codebases on the user's computers. Treat every permission and credential boundary as high-stakes.

---

## 1. Red-Tier Actions — NEVER Execute Silently

Do **NOT** run API calls or scripts to perform any of the following without first explaining the exact impact and receiving explicit user confirmation (and prefer guiding the user to perform them directly in the mobile/web UI):

1. **Family / Team Member Sharing (`POST/PATCH/DELETE /api/members`)**:
   - Guide the user to **Settings → Shared Members** on their phone/browser.
   - Explain clearly how isolation works so they configure it safely:
     - Each member is restricted strictly to explicitly selected **allowed computers**, **allowed harnesses** (e.g. `dsh`), and an **isolated workspace folder** (`strictWorkspaceOnly`).
     - Members CANNOT access the admin's sessions, admin files, `.dsh-uploads`, Dual-Host Relay (`/api/relay/*`), voice admin settings, or other hosts.
     - Use the UI's 1-tap **passwordless invite link** (30-min expiry) or **URL + password** copy button.
2. **Rotating or Changing Admin `HUB_TOKEN` (`/api/auth/change-token`)**:
   - Guide the user to **Settings → Security** or their server's `HUB_TOKEN` env config. Never print or echo the new/old token.
3. **Disabling the Zero-Trust Phone Approval Gate**:
   - Keep **Settings → Require Phone Approval for New Devices / Computers** enabled on any internet-facing Hub. Never disable it automatically.
4. **Installing Third-Party GitHub Plugins**:
   - Only install plugins explicitly requested and verified by the user (and never bypass commit-SHA pinning or manifest safety checks).
5. **Destructive Git / Workspace Actions**:
   - Never force-push, revert commits, or delete user data/history unless explicitly instructed.

---

## 2. Credential Hygiene Rules

- **Never print secrets** in chat replies, tool summaries, or logs:
  - `HUB_TOKEN`
  - `FEISHU_HUB_TOKEN` / `hst_...` host tokens
  - `FEISHU_APP_SECRET`
  - `~/.dsh/local-hub.token`
  - `?pair=...` or `?token=...` login URLs (only show local QR/pairing URL when the user explicitly asked to start/pair their own phone!)
  - Any BYOK Voice / LLM API keys (`sk-...`, `AIza...`, Volcengine keys, DashScope keys, Deepgram keys)
- **Prefer Browser Settings UI over Chat for Keys**:
  - When a user asks how to add an API key, recommend pasting it directly in **Settings → AI Models & Providers** first so the key never enters LLM conversation history.
  - If the user prefers CLI or already pasted a key, use `npx pocketagents voice setup` with `--api-key-env` or `--secrets-stdin` / `--api-key-stdin` (never raw argv flags).
- **Keep L2 Voice Safety Enabled**:
  - Recommend keeping the **3-digit Voice PIN guard (`l2Policy: 'pin'`)** enabled so destructive shell commands cannot be approved accidentally by background noise in Walk Mode.
