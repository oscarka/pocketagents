# Voice & AI Model Pool Setup Guide (🟡 Yellow Tier)

PocketAgents supports **WeChat-style Hold-to-Talk (Chat STT)**, **1-tap `🔊 Listen` reply playback (Chat TTS, 1x–3x)**, and **`🎧 Walk Mode (Beta)`** using a unified BYOK **AI Models & Providers** encrypted vault stored on the Control Hub (`voice-vault.enc.json` + `.voice-vault.key`).

> **Important**: Voice keys are AES-encrypted on the **Control Hub** — NEVER try to hand-edit `voice-vault.enc.json`.

---

## 1. Check Mode First (Avoid Configuring the Wrong Hub!)

Always run:
```bash
npx pocketagents status
```

- **Local Mode (`mode: local`)**: Hub runs on `127.0.0.1:<port>` and `~/.dsh/local-hub.token` is read automatically by `npx pocketagents voice ...`.
  - **HTTPS Warning**: Plain `http://192.168.x.x` LAN URLs are blocked by mobile browsers for microphone (`getUserMedia`). Same-Wi-Fi local mode works for chat & approvals; for real mobile microphone input, deploy over **HTTPS** (Railway / Cloudflare Tunnel / reverse proxy).
- **Cloud Hub Mode (`mode: cloud`)**: Voice keys live on the **Cloud Hub server**, NOT this laptop.
  - This laptop's `~/.dsh/feishu.env` usually only holds a **host-scoped token (`hst_...`)**, which `/api/voice/*` intentionally rejects (`401/403`) because changing voice keys requires the **Admin `HUB_TOKEN`**.
  - **Best & Safest Path for Cloud Hub**: Ask the user to open their Hub URL → **Settings → AI Models & Providers** and paste the API key directly in the browser (never enters chat history!).
  - **CLI Path for Cloud Hub (only if user explicitly asks)**: Pass `HUB_TOKEN` safely via environment variable (`HUB_TOKEN=...` / `--hub-token-env`) or `--secrets-stdin` JSON.

---

## 2. Supported Providers & Presets

| `--provider` (aliases) | Capabilities | Default Models | Best For |
| :--- | :--- | :--- | :--- |
| `volcengine_voice` (`volc`, `doubao`) | STT + TTS + Realtime | `volc.seedasr.sauc.duration` + `doubao-seed-tts-3.0` | **Best all-in-one Chinese/bilingual voice** (1 key covers streaming ASR 2.0 + Seed-TTS 3.0) |
| `volcengine_asr` / `volcengine_tts` | STT only / TTS only | `volc.seedasr.sauc.duration` / `doubao-seed-tts-3.0` | Separate Volcengine ASR or TTS keys (supports API Key or AppID + Access Token) |
| `dashscope` (`aliyun`, `qwen`) | STT + Brain + Realtime | `qwen3-asr-flash-realtime` / `qwen3.8-omni-flash-realtime` | Alibaba Bailian streaming dictation or 1-key Qwen Omni realtime call |
| `gemini` (`google`) | STT + Brain + TTS | `gemini-2.5-flash` + `gemini-2.5-flash-preview-tts` | 1 key for STT + Brain + TTS (`AIza...` or `AQ.Ab...`) |
| `deepgram` | STT | `nova-3` | Top global streaming multilingual/code dictation |
| `deepseek` | Brain | `deepseek-chat` | Fast Walk Mode reasoning brain (pairs great with Volcengine or Deepgram STT) |
| `openai` / `openai_compat` | STT + Brain + TTS | `gpt-4o-mini-transcribe` / `gpt-4o-mini` / `gpt-4o-mini-tts` | OpenAI official or custom `/v1` gateways (`ark`, `openrouter`, `siliconflow`, `groq`, `ollama`) |

---

## 3. Secret-Safe CLI Setup (1 Step: Save → Live Test → Auto-Bind)

`npx pocketagents voice setup` **blocks raw `--api-key` and `--hub-token` argv flags** so secrets never leak into shell history or `ps`.

### Option A: Read key from an environment variable (recommended)
```bash
# Local Hub (auto-reads ~/.dsh/local-hub.token)
npx pocketagents voice setup --provider volcengine_voice --api-key-env VOLC_API_KEY

# Cloud Hub (Admin HUB_TOKEN in env)
npx pocketagents voice setup \
  --hub-url https://your-hub.example.com \
  --hub-token-env HUB_TOKEN \
  --provider volcengine_voice \
  --api-key-env VOLC_API_KEY
```

### Option B: Pipe secrets via stdin (when user already pasted a key in chat)
Write the JSON into stdin without echoing secrets into terminal logs or chat output:
- `--api-key-stdin`: reads just the API key from stdin (for Local Hub or when `HUB_TOKEN` is in env).
- `--secrets-stdin`: reads JSON `{"apiKey":"...","hubToken":"..."}` (for Cloud Hub + API key together; also accepts `"appId"` and `"accessToken"` for Volcengine 2.0).

> **Agent rule**: Never print back the user's raw key in your reply, and never embed the raw key as a literal argument inside a logged shell command when an env/stdin file or Web UI path can be used cleanly.

### Useful flags
- `--bind auto` (default): automatically binds Chat Hold-to-Talk (`chatSttTarget`), Chat Listen (`chatTtsTarget`), and fills any `native` Walk Mode stages — **solving the common pitfall of saving a key without switching off `native`**.
- `--bind chat` / `chat-stt` / `chat-tts` / `walk` / `realtime` / `none`: choose exact scope.
- `--stt-model`, `--tts-model`, `--brain-model`, `--realtime-model`, `--voice`, `--base-url`, `--label`: override defaults.
- `--no-test`: skip live connectivity test (`POST /api/voice/test`).
- `--force-bind`: bind even if live test returned an error.
- `npx pocketagents voice status [--json]`: verify active providers & bindings anytime (masked only).

---

## 4. Common Voice Troubleshooting

1. **Key saved, but Hold-to-Talk or Listen still uses robotic system voice**:
   Run `npx pocketagents voice status`. Check `chatSttTarget` and `chatTtsTarget` — if they say `native`, re-run setup with `--bind chat` or switch them in **Settings → Chat Voice**.
2. **Phone says mic permission denied or voice button fails**:
   Check `httpsReady` in `npx pocketagents status`. Plain `http://` LAN IPs cannot access the microphone on iOS Safari / Chrome Mobile — deploy over HTTPS.
3. **Bottom center tab still shows `📂 Files` instead of the AI Command Orb**:
   By design, the adaptive bottom tab upgrades to the AI Command Orb automatically once at least one enabled cloud AI voice credential is active on the Hub.
