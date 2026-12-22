# Gate 3: Voice & AI Model Setup (Honest 3-Provider Direct Guide + 1-Command CLI)

PocketAgents supports **WeChat-style Hold-to-Talk (Chat STT)**, **1-tap `🔊 Listen` reply playback (Chat TTS, 1x–3x)**, and **`🎧 Walk Mode (Beta)`** using a unified AES-256-GCM encrypted vault stored on the Control Hub.

> **Prerequisite Check**: Always verify `httpsReady: true` via `npx pocketagents status` BEFORE configuring voice keys!
> - Plain `http://192.168.x.x` LAN URLs are blocked by mobile browsers for microphone input (`getUserMedia`), and local keys will NOT auto-migrate when you later deploy a Railway Cloud Hub.
> - **Be honest with the user**: Real-name login and accepting billing/free-tier agreements must be done by the user in their browser to copy 1 API key. Do NOT confuse the user with unofficial workarounds — give the exact official console URL below, then let `npx pocketagents voice setup` handle writing, dual-channel live testing, and binding in 1 step.

---

## 1. The 3 Recommended Mainstream Providers (Exact Official URLs — Zero Guesswork)

Present ONLY these 3 clear choices so the user never gets lost:

| Provider (`--provider`) | Exact Official URL | What to Click (30 Seconds) | What 1 Key Covers |
| :--- | :--- | :--- | :--- |
| **🇨🇳 Alibaba Bailian / DashScope** (`dashscope`) — **Simplest in China** | https://bailian.console.aliyun.com/ | 1. Scan login with Alipay/Taobao (auto real-name)<br>2. Top-right region: **华北2 (北京)**<br>3. Left menu **API-KEY → Create API-KEY** (`sk-...`) | **All-in-1**: Streaming STT (`qwen3-asr-flash-realtime`) + Chat TTS (`qwen3-tts-flash`) + Brain (`qwen-flash`) + Omni Realtime |
| **🌍 Google Gemini** (`gemini`) — **Best Global / Free Tier** | https://aistudio.google.com/apikey | 1. Sign in with Google<br>2. Click **Create API key** (`AIza...`) | **All-in-1**: STT + Brain + TTS. **Bonus**: When Hub runs on Railway (overseas), Railway calls Google directly — Huawei/China phones need **zero VPN**! |
| **🎙️ Volcengine New Doubao Voice** (`volcengine_voice`) — **Top CN Audio Quality** | https://console.volcengine.com/speech/new | 1. **MUST use `/speech/new`** (NEVER legacy AppID console and NEVER Volcano Ark!)<br>2. Left **开通管理**: enable **流式语音识别大模型 2.0** + **语音合成大模型 3.0**<br>3. Left **API Key**: copy 1 single key | **Top CN Voice**: Streaming ASR 2.0 (`volc.seedasr.sauc.duration`) + Seed-TTS 3.0 (`doubao-seed-tts-3.0`) |

---

## 2. Secret-Safe 1-Command CLI Setup (Save → Dual Live Test → Auto-Bind)

`npx pocketagents voice setup` **blocks raw `--api-key` and `--hub-token` argv flags** so secrets never leak into shell history.

### Cloud Hub Mode (Railway / VPS)
- **Safest path**: Have the user open `<your-hub>` → **Settings → AI Models & Providers** and paste the API key directly in the browser.
- **CLI path (when user asks AI to finish setup via terminal)**:
  ```bash
  # Pass Admin HUB_TOKEN and provider API key via env vars (or --secrets-stdin JSON):
  npx pocketagents voice setup \
    --hub-url https://<your-hub> \
    --hub-token-env HUB_TOKEN \
    --provider dashscope \
    --api-key-env DASHSCOPE_API_KEY
  ```
  - For Google Gemini: `--provider gemini --api-key-env GEMINI_API_KEY`
  - For Volcengine new single-key: `--provider volcengine_voice --api-key-env VOLC_API_KEY`
  - For stdin JSON (zero env persistence): pipe `{"apiKey":"...","hubToken":"..."}` with `--secrets-stdin`.

### What `--bind auto` (default) Does Automatically
1. Saves the encrypted credential to the Hub Vault.
2. Runs a **real live test on both STT and TTS** (if a key is mismatched — e.g. Volcano Ark key pasted into Doubao Voice, or TTS 3.0 not enabled — prints a plain-Chinese fix pointing to the exact switch).
3. Auto-binds Chat Hold-to-Talk (`chatSttTarget`), Chat Listen (`chatTtsTarget`), and Walk Mode stages off `native`.

---

## 3. Common Troubleshooting

1. **Volcengine HTTP 401/403**: 90% caused by pasting a **Volcano Ark** text key instead of a **Doubao Voice `/speech/new`** key, or forgetting to toggle on **语音合成大模型 3.0** under `开通管理`.
2. **DashScope Bailian HTTP 401/403**: Ensure console region is **华北2 (北京)** and the free-tier / service agreement was accepted.
3. **Key works in test, but phone mic button fails**: Run `npx pocketagents status` and verify `httpsReady: true` (must open the `https://` Railway URL on the phone, never plain `http://192.168.x.x`).
