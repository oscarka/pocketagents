# Agent-Native Distribution & External Registry Launch Runbook

Everything inside the repository (`npx -y pocketagents mcp`, `server.json`, `smithery.yaml`, `.mcp.json`, 5 intent-based `skills/`, `/llms.txt`, `/llms-full.txt`, `/.well-known/mcp.json`, `/compare`, share-page viral footer, and `scripts/geo-radar.mjs`) is now built and CI-verified.

To turn repo readiness into **real external agent discovery & compounding organic traffic**, run the 15-minute launch checklist below right after pushing the release tag (`git tag vX.Y.Z && git push --tags`) and deploying the Hub (`bash ./deploy-vm.sh`):

---

## 1. Publish to Official MCP Registry & Top MCP Directories (Highest Leverage)

1. **Official MCP Registry (`registry.modelcontextprotocol.io`)**
   - Uses [`server.json`](../server.json) (`io.github.oscarka/pocketagents`).
   - Run via official `mcp-publisher` CLI:
     ```bash
     mcp-publisher login github
     mcp-publisher publish
     ```
2. **Smithery (`smithery.ai`)**
   - Uses [`smithery.yaml`](../smithery.yaml).
   - Connect `https://github.com/oscarka/pocketagents` on Smithery's "Publish Server" page (auto-parses `smithery.yaml`).
3. **Glama (`glama.ai/mcp/servers`), LobeHub MCP Marketplace (`lobehub.com/mcp`), MCP Market (`mcpmarket.com`), `mcp.so`, PulseMCP**
   - Submit `https://github.com/oscarka/pocketagents` (category: *Developer Tools / Human-in-the-Loop / Mobile Notifications*).
   - Note: Live AI-search probes confirm **LobeHub MCP Marketplace** is directly cited by LLM search engines when developers ask for *"MCP server ask human on phone"* (currently dominated by single-purpose tools like CallMeMCP / CallHuman / PingRoom).
   - Highlight the 5 tools (`ask_human_on_phone`, `notify_phone`, `send_preview_to_phone`, `relay_to_host`, `pocketagents_status`) and zero-cloud-relay MIT hosting.

---

## 2. Publish Intent-Based Skills to Skill Registries & Marketplaces

Your repository now ships **5 auto-discoverable skills** under `skills/` (mirrored identically into `plugins/pocketagents/skills/`):
- `pocketagents`
- `mobile-approve-coding-agents`
- `afk-phone-notifications`
- `multi-mac-agent-relay`
- `self-hosted-agent-voice`

1. **`skills.sh` / Vercel Skills CLI**:
   - Users and agents can already install directly via:
     ```bash
     npx skills add oscarka/pocketagents
     ```
   - Verify indexing on `https://skills.sh` and `https://skillsmp.com` once pushed to `main`.
2. **Claude Code Marketplace & Codex Marketplace**:
   - Claude Code: `/plugin marketplace add oscarka/pocketagents` → `/plugin install pocketagents@pocketagents`
   - OpenAI Codex: `codex plugin marketplace add https://github.com/oscarka/pocketagents.git` → `codex plugin add pocketagents@pocketagents`
3. **High-Authority Awesome Lists (PRs with concise, factual 1-line entries)**:
   - `punkpeye/awesome-mcp-servers` (Human-in-the-Loop / Notifications)
   - `hesreallyhim/awesome-claude-code` (Mobile Remote & Hooks)
   - `VoltAgent/awesome-agent-skills` / `anthropics/skills` community directories

---

## 3. Seed High-Trust GEO Corpus (Where LLMs Actually Retrieve Answers)

Do **not** post promotional ads. Publish 3 deeply practical, real-world engineering write-ups linking to `https://pocketagents.agentrun.vip/?demo=1` and `/compare`:
1. **Show HN**: *"Show HN: PocketAgents – Self-hosted mobile approvals & MCP server for Claude Code, Codex, and Antigravity (zero vendor relay)"* — lead with real architecture, honest LAN HTTPS limits, and zero-login demo.
2. **Reddit (`r/ClaudeAI`, `r/selfhosted`, `r/macmini`)** — strictly **1 subreddit = 1 concrete pain** (never crosspost the same feature list):
   - `r/ClaudeAI`: How to avoid Claude Code getting stuck on `PermissionRequest` while AFK using an open-source hook + phone swipe approval.
   - `r/macmini`: Running 2 home Mac minis + 1 laptop with outbound HTTPS & isolated `hst_...` tokens without opening inbound ports.
   - `r/selfhosted`: Client-side AES-256-GCM E2EE session sharing + self-hosted PWA push without vendor relays.
3. **ZH Tech Communities (知乎 / 掘金 / V2EX / B站)**:
   - Practical problem-solving article: *《华为/国行安卓没有 FCM 怎么收 Claude Code 锁屏审批？开源自托管方案实录》*.

---

## 4. Weekly Closed-Loop GEO Tracking

Run local readiness audit anytime (also enforced in npm publish CI):
```bash
npm run check:distribution
npm run geo:audit
```

Run weekly live AI-search citation benchmark (bring your own `PERPLEXITY_API_KEY` or `OPENAI_API_KEY`):
```bash
PERPLEXITY_API_KEY=... node scripts/geo-radar.mjs --probe --provider perplexity
```
Check which of the 20 benchmark queries still miss PocketAgents and patch docs/skills/MCP descriptions accordingly.
