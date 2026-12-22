# Gate 4: Automated Feishu Bot (Huawei/Android Push), Dual-Host Relay & Advanced Features

---

## 1. Automated Bidirectional Feishu Bot (🟡 Yellow Tier · Best Push Channel for Huawei / Android)

Huawei / HarmonyOS and domestic Android phones lack Google FCM, so standard browser Web Push cannot wake the lock screen. **Feishu Bot solves this completely** with instant lock-screen push **and** interactive two-way approval cards + text commands (`连接`, `!approve`, `!deny`, `!hosts`) over outbound WebSocket — **zero extra public webhook domain needed**, and now works seamlessly alongside Railway in `daemon.mjs`!

### Option A — 1-Scan Automated Bootstrap (Recommended for AI Agents)
Run **1** command (only 1 permission prompt in DSH; handles the classic Feishu trap by starting the WebSocket long-connection **before** saving event subscription):

```bash
npx pocketagents feishu bootstrap
```

What happens:
1. Opens `open.feishu.cn/app` (reusing system Edge/Chrome on Windows/macOS) — the user scans **1 QR code** in mobile Feishu.
2. Automatically creates the custom app, enables Bot capability, batch-imports the minimal permissions JSON, extracts `App ID` & `App Secret`, saves them into `~/.dsh/feishu.env` (preserving `FEISHU_HUB_URL`/`FEISHU_HUB_TOKEN`), brings up a live WebSocket long-connection, switches Event Subscription to **Long Connection**, and submits version `1.0.0` for publish.
3. Prompts the user to send `/whoami` to the bot from their phone → auto-locks `FEISHU_ALLOWED_OPEN_IDS` and sends a live test approval card!

### Option B — Helper Commands (Verify / Permissions JSON / Manual Secret-Safe Write)
```bash
# Print ready-to-paste minimal permissions JSON + direct console URLs
npx pocketagents feishu permissions

# Save App ID & Secret manually (preserves existing Hub URL/token; raw --app-secret is blocked)
npx pocketagents feishu setup --app-id cli_xxxxxxxxxxxx --secret-env FEISHU_APP_SECRET

# Live health check (verifies OpenAPI token + Bot capability + WebSocket long-connection handshake)
npx pocketagents feishu verify
```

---

## 2. Built-In Dual-Host Relay (双机闭环 / Native Relay)

Automatically loops a **Builder** AI agent and an independent **Reviewer** AI agent across 1 or 2 computers up to N rounds with a live visual stage and 1-tap Merge-to-Main.

- **Where to start**: Mobile/Web Console → **New Task (`+ 新建对话`) → toggle Dual-Host Relay** (or top filter pill **`🔁 闭环`**).
- **Requirements**: Admin account only. Best when the project has a Git remote so the Reviewer machine can `git fetch` the exact commit; single-machine dual-session mode is also supported.

---

## 3. Goal Copilot (Beta)

Optional autonomous supervisor that watches long-running tasks and nudges or answers routine follow-ups toward a user-defined goal while pausing on risky actions.
- Configure in **Settings → Goal Copilot / AI Plugins** (requires an LLM key in Gate 3).

---

## 4. Mobile File Browsing, Uploads & Previews

- **Workspace Browser**: Tap **Files** inside any chat or bottom bar to inspect code, Markdown (Mermaid + KaTeX), sandboxed HTML artifacts, PDFs, DOCX/PPTX, pinch-zoom images, and adaptive HLS video playback.
- **Send Files from Phone**: Tap `+` in the composer to upload images, PDF, DOCX, PPTX, Excel, or text files directly into `.dsh-uploads/`.

---

## 5. Session Sync Policy & FoloToy AI Passport

- **Session Sync Policy**: Adjust synced session count per tool and archive days in **Settings → Sync Policy**.
- **FoloToy AI Passport**: Open `<your-hub>/device-setup` (or see `firmware/folotoy-passport/README.md`) to pair the optional 3-button pocket hardware remote.
