# Advanced Features Guide (Dual-Host Relay, Goal Copilot, Feishu Bot, Files & Hardware)

---

## 1. Built-In Dual-Host Relay (双机闭环 / Native Relay)

Automatically loops a **Builder** AI agent and an independent **Reviewer** AI agent across 1 or 2 computers (e.g., MacBook Air builds on a worktree branch, Mac mini pulls/reviews/tests/records headless Chrome verification MP4) up to N rounds with a live visual stage and 1-tap Merge-to-Main.

- **Where to start**: Mobile/Web Console → **New Task (`+ 新建对话`) → toggle Dual-Host Relay** (or top filter pill **`🔁 闭环`** to view active & completed relays).
- **Requirements**: Admin account only (hidden from shared family/team members). Best when the project has a Git remote so the Reviewer machine can `git fetch` the exact commit; single-machine dual-session mode is also supported.
- **Deliverables**: Finished relays generate a structured interactive report with screenshots and H.264 verification recordings viewable directly inside the mobile console.

---

## 2. Goal Copilot (Beta)

Optional autonomous supervisor that watches long-running tasks and nudges or answers routine follow-ups toward a user-defined goal while pausing on risky actions.

- **Where to configure**: Mobile/Web Console → **Settings → Goal Copilot / AI Plugins**.
- **Prerequisite**: Requires at least one configured LLM key in **Settings → AI Models & Providers** (see [voice-and-models.md](./voice-and-models.md)).

---

## 3. Feishu / Lark Bot Bridge (🟡 Yellow Tier)

Receive approval cards and reply to coding sessions directly in Feishu/Lark alongside the Web Console.

- **Secret-safe CLI setup** (preserves existing `FEISHU_HUB_URL` and `FEISHU_HUB_TOKEN` in `~/.dsh/feishu.env` with `chmod 0600`):
  ```bash
  npx pocketagents feishu setup \
    --app-id cli_xxxxxxxxxxxx \
    --secret-env FEISHU_APP_SECRET \
    --open-id ou_xxxxxxxxxxxx
  ```
  Or pipe the App Secret via `--secret-stdin`. Raw `--app-secret` CLI arguments are intentionally blocked.
- After saving, restart the PocketAgents host daemon (or DSH) to activate the Feishu WebSocket bridge.

---

## 4. Mobile File Browsing, Uploads & Previews

- **Workspace Browser**: Tap **Files** inside any chat or bottom bar to inspect code, Markdown (with Mermaid diagrams & KaTeX math), live sandboxed HTML artifacts, PDFs, DOCX/PPTX Office documents, images (pinch-zoom gallery), and adaptive 480p/720p HLS video playback.
- **Send Files from Phone**: Tap `+` in the chat composer to upload phone photos, PDFs, DOCX, PPTX, or text docs straight into the project's `.dsh-uploads/` directory (executables are blocked).

---

## 5. Session Sync Policy

Control how many recent sessions each computer syncs to your phone (balancing speed vs history depth):
- Adjust in **Settings → Sync Policy** (persisted per host in `~/.dsh/session-sync-policy.json`).

---

## 6. FoloToy AI Passport (Optional Pocket Hardware Remote)

Open-source companion firmware lets a 3-button pocket badge show task status, approve/deny commands, pick Chinese multi-choice answers, enforce 3-digit PIN safety lock, and push-to-talk without pulling out your phone.
- Open `<your-hub>/device-setup` (or see `firmware/folotoy-passport/README.md` in the repository).
