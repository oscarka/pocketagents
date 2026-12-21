# 24/7 Cloud Hub, HTTPS & Multi-Host Enrollment Guide

Use this guide when the user wants 4G/5G cellular access away from home Wi-Fi, HTTPS for mobile Voice & iOS Push, or unified control of multiple computers (Mac + Linux + NAS).

---

## 1. Deploy a Self-Hosted Control Hub (HTTPS Ready)

### Option A — Railway 1-Click Template (~1 min, fastest HTTPS)
- Open: https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p
- Uses `ghcr.io/oscarka/pocketagents:latest`, auto-generates `HUB_TOKEN`, and gives an instant HTTPS domain with WebSocket & SSE support (works immediately for Hold-to-Talk mic, Walk Mode, and iOS Web Push).

### Option B — Docker on VPS / NAS / Home Server
```bash
docker run -d --name pocketagents-hub \
  --restart unless-stopped \
  -p 8788:8788 \
  -e HUB_TOKEN="replace-with-strong-secret" \
  -v pocketagents-data:/data \
  ghcr.io/oscarka/pocketagents:latest
```
Put behind an HTTPS reverse proxy (Caddy / Nginx / Cloudflare Tunnel) with SSE buffering disabled (`proxy_buffering off;` in Nginx) so real-time updates, streaming voice, and iOS Push work smoothly.

---

## 2. Enroll Each Computer (Zero Public IP Needed)

Computers connect **outbound** over HTTPS to the Control Hub and run as a persistent background daemon (`launchd` on macOS, `systemd` on Linux):

1. Open your Hub URL in a browser and sign in with `HUB_TOKEN`.
2. Go to **Settings → Add Computer** to generate a 15-minute enrollment code and one-line install command:
   ```bash
   curl -fsSL https://<your-hub>/install.sh | bash -s -- <CODE>
   ```
   (Or run `./connect-host.sh` from a local git checkout.)
3. Enrollment issues a **host-scoped token (`hst_...`)** stored in `~/.dsh/feishu.env` (`chmod 0600`) — even if a laptop is lost, its `hst_` token cannot access admin Hub APIs or other computers.

### Uninstall / Stop the Background Daemon
- `./connect-host.sh --uninstall`
- macOS manual unload: `launchctl unload ~/Library/LaunchAgents/com.dsh.remotecontrol.plist`

---

## 3. Harness-Specific Setup Tips

- **Claude Code**: Run `npx pocketagents --install-claude-hook` (auto-run by `npx pocketagents`). Hook checks `~/.claude/.dsh-remote-approvals/.watcher-alive.json` / `~/.dsh/daemon.lock` and exits in `<5ms` when PocketAgents isn't running so terminal usage is never blocked.
- **DeepSeek Harness (DSH)**: Install PocketAgents as a DSH bundle (`pocketagents` / `@local/dsh-feishu`) or run `node scripts/register-dsh-desktop-bridge.mjs` inside a checkout so live DSH approvals & multi-choice `ask_user_question` cards sync directly.
- **Antigravity IDE (macOS)**:
  - Ensure **macOS System Settings → Privacy & Security → Accessibility** permits the terminal / Node runtime running PocketAgents so remote approval clicks succeed.
  - Install official `agy` CLI if prompted for degraded-mode model discovery / headless turns.
- **OpenAI Codex & WorkBuddy**: Auto-discovered automatically when local session files are present; no extra hook required.

---

## 4. iPhone Lock-Screen Push Checklist

1. Open your **HTTPS** Hub URL in iOS Safari.
2. Tap **Share → Add to Home Screen**, then launch PocketAgents from the Home Screen icon.
3. Open **Settings → Enable Push** and allow notifications.
4. Use **Settings → Test Push** to verify instant delivery.
