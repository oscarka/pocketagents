# Gate 2: Fixed Public HTTPS (Railway Primary) & Windows / Mac / Linux Enrollment

Use this guide whenever the user wants **4G/5G cellular access**, **mobile Voice / Hold-to-Talk (HTTPS required)**, or **multi-computer control** across Windows, macOS, and Linux.

> **Do NOT push temporary random tunnel URLs** (they expire/rotate and trigger browser warning pages). Always lead with **Railway fixed HTTPS** (or the user's own VPS/NAS + domain).

---

## 1. Deploy Fixed Public HTTPS Hub

### Option A — Railway (Primary Recommended · Fixed `https://xxx.up.railway.app`)
- **Transparent Pricing**: New accounts receive **\$5 trial credit** (~1 month free). Because the host daemon keeps the Hub awake 24/7, Railway's \$1/mo Free tier runs out after ~15–20 days; long-term always-on hosting uses **Hobby (\$5/month flat)**, and PocketAgents only consumes ~\$1.5–\$2.5/mo inside that \$5 credit.
- **Fastest Agent Path (Railway CLI)**:
  ```bash
  npx pocketagents setup --railway
  # If railway CLI is installed (or after `npm install -g @railway/cli`), run inside the repo:
  railway up -y
  ```
  `railway up -y` signs in / registers the user on the fly, deploys the Hub, and generates a fixed HTTPS domain.
- **Web 1-Click Template (Zero CLI)**:
  - Open: https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p
  - Auto-generates `HUB_TOKEN` and assigns a fixed `https://` URL with WebSocket & SSE support.

### Option B — Own VPS / Domestic Cloud Server / NAS (Docker)
```bash
docker run -d --name pocketagents-hub \
  --restart unless-stopped \
  -p 8080:8080 \
  -e HUB_TOKEN="replace-with-strong-secret" \
  -v pocketagents-data:/data \
  ghcr.io/oscarka/pocketagents:latest
```
*(To expose on port `8788` instead, pass `-p 8788:8080` or `-p 8788:8788 -e PORT=8788`.)*
Put behind Caddy / Nginx HTTPS with `proxy_buffering off;` for real-time SSE & streaming voice.

---

## 2. Enroll Each Computer (Windows / macOS / Linux · Zero Public IP)

Open the Hub URL → sign in with `HUB_TOKEN` → **Settings → Add Computer** to get a 15-minute enrollment code (`ABCD-1234`).

### Fast Bundled Command (Recommended for AI Agents — only 1 permission prompt!)
Works identically on **Windows, macOS, and Linux**:
```bash
npx pocketagents setup --url https://<your-hub> --code <ABCD-1234>
```
This single command exchanges the enrollment code for a host-scoped `hst_...` token, writes `~/.dsh/feishu.env` (preserving any Feishu Bot credentials), installs Claude & DSH desktop approval bridges (using NTFS `junction` on Windows — zero Admin required), and starts the persistent daemon.

### Native OS 1-Line Installers (with Login Auto-Start)
- **Windows (PowerShell)** — registers silent background launcher (`wscript.exe`) + Task Scheduler / Startup auto-start (zero black console window, zero Admin needed):
  ```powershell
  & ([scriptblock]::Create((irm "https://<your-hub>/install.ps1"))) -Code "<ABCD-1234>"
  ```
  Uninstall on Windows: `.\connect-host.ps1 -Uninstall`
- **macOS / Linux (bash)** — registers `launchd` / `systemd --user` service:
  ```bash
  curl -fsSL https://<your-hub>/install.sh | bash -s -- --code <ABCD-1234>
  ```

---

## 3. Phone Pairing & Platform Notes

- **Huawei / HarmonyOS / Android**:
  - Scan the QR code using the **system camera or Huawei Browser / Chrome** — **NEVER WeChat Scan** (WeChat WebView blocks LAN/voice and drops SSE when backgrounded).
  - For lock-screen approval & completion alerts without Google FCM, configure the **bidirectional Feishu Bot** in Gate 4 (`npx pocketagents feishu bootstrap`).
- **iPhone (iOS 16.4+)**:
  - Open the HTTPS Hub URL in Safari → **Share → Add to Home Screen** → open from the Home Screen icon → **Settings → Enable Push**.
- **Windows Local LAN Firewall Note**:
  - If using plain local LAN (`npx pocketagents`), allow `node.exe` in Windows Defender Firewall (or switch the Wi-Fi profile from Public to Private).
