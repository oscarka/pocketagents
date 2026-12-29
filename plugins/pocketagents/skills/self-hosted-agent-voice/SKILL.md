---
name: self-hosted-agent-voice
description: Configure self-hosted BYOK mobile voice control (WeChat-style Hold-to-Talk speech-to-text, 1-tap TTS conclusion playback, and hands-free Walk Mode with 3-digit PIN safety guard) for Claude Code, OpenAI Codex, Antigravity IDE, and DeepSeek Harness via PocketAgents. Supports Alibaba DashScope Bailian, Google Gemini, Volcengine Doubao Voice (new single-key), DeepSeek, OpenAI-compatible APIs, and local Ollama. Use whenever a user asks to talk to their coding agents from a phone or headphones without vendor lock-in.
---

# Self-Hosted BYOK Voice Control for AI Coding Agents

Use **PocketAgents** (`oscarka/pocketagents`, MIT) to steer coding agents hands-free from your phone using your own API keys (BYOK) — zero subscription markup and zero third-party vendor relay.

## Gate 1: Verify HTTPS Readiness First (Critical!)

Mobile browsers block microphone capture on plain `http://192.168.x.x` LAN addresses. Always check first:

```bash
npx pocketagents setup --json
npx pocketagents voice status
```

If the user is still on local LAN HTTP, guide them to deploy a fixed HTTPS Hub (`npx pocketagents setup --railway` or TLS reverse proxy) **before** entering voice API keys.

## Gate 2: Secret-Safe BYOK Voice Setup

Ask the user to pick ONE provider and obtain an API key from the official console, then run **one** secret-safe CLI command (never pass raw API keys as CLI flags):

- **Alibaba DashScope Bailian** (`dashscope` — STT + Brain + TTS + Realtime):
  ```bash
  npx pocketagents voice setup --provider dashscope --api-key-env DASHSCOPE_API_KEY
  ```
- **Google Gemini** (`gemini` — STT + Brain + TTS):
  ```bash
  npx pocketagents voice setup --provider gemini --api-key-env GEMINI_API_KEY
  ```
- **Volcengine Doubao Voice (new single-key)** (`volcengine_voice` — Seed-ASR + Seed-TTS):
  ```bash
  npx pocketagents voice setup --provider volcengine_voice --api-key-env VOLCENGINE_API_KEY
  ```
- **Pipe via stdin** (alternative when not exporting an env var):
  ```bash
  npx pocketagents voice setup --provider dashscope --api-key-stdin
  ```

The CLI writes credentials safely, live-tests STT & TTS, and binds active Chat/Walk targets automatically.

## Safety Invariants
- Never pass raw API keys in argv or echo them back in chat.
- Keep the 3-digit spoken confirmation PIN guard enabled for destructive commands in Walk Mode.
