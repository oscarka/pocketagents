#!/usr/bin/env node
// PocketAgents MCP Server CLI Entrypoint (`npx pocketagents mcp` / `npx -y pocketagents-mcp`)
// Stdio transport MUST keep stdout strictly JSON-RPC 2.0; all diagnostics go to stderr.

import { runPocketAgentsMcpServer } from '../dsh-feishu/lib/mcp-server.js'

const argv = process.argv.slice(2)
if (argv.includes('-h') || argv.includes('--help')) {
  process.stderr.write(
    [
      'PocketAgents MCP Server (stdio JSON-RPC 2.0)',
      '',
      'Usage:',
      '  npx -y pocketagents mcp',
      '  npx -y pocketagents-mcp',
      '',
      'Exposed tools:',
      '  - pocketagents_status      Read-only local/cloud Hub & host health check',
      '  - ask_human_on_phone       Mobile 1-tap approval & multiple-choice decision gate',
      '  - notify_phone             iOS/Android lock-screen push alerts on task completion',
      '  - send_preview_to_phone    Client-side AES-256-GCM E2EE mobile report link',
      '  - relay_to_host            List or dispatch prompts across enrolled computers',
      '',
      'Optional environment variables:',
      '  POCKETAGENTS_HUB_URL       Self-hosted Hub URL (auto-detected from ~/.dsh if omitted)',
      '  POCKETAGENTS_HUB_TOKEN     Hub admin or host token (auto-detected from ~/.dsh if omitted)',
      '',
    ].join('\n'),
  )
  process.exit(0)
}

runPocketAgentsMcpServer().then(code => {
  process.exit(code || 0)
})
