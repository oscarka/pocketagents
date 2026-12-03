import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'

const longText = (len, prefix = '正文') =>
  `${prefix}：` + '这是一段完整的AI诊断分析结果与实施细节说明。'.repeat(Math.ceil(len / 22)).slice(0, Math.max(0, len - prefix.length - 1))

function makeHeavyTranscript(msgCount, latestText) {
  const arr = []
  for (let i = 0; i < msgCount; i += 1) {
    if (i % 2 === 0) {
      arr.push({ role: 'user', text: `用户问题 #${i}：` + '补充背景说明。'.repeat(180) })
    } else {
      const isLast = i === msgCount - 1
      arr.push({
        role: 'assistant',
        text: isLast ? latestText : longText(4500, `历史回答#${i}`),
        thinking: '详细深度思考过程记录。'.repeat(300),
        tools: Array.from({ length: 14 }, (_, k) => ({
          name: 'run_command',
          id: `t-${i}-${k}`,
          summary: `执行命令步骤 #${k}`,
          commandLine: `node inspect.mjs --step=${k} ` + 'a'.repeat(350),
        })),
      })
    }
  }
  return arr
}

test('v0.9.56 wire-compactor clears spurious legacy wireTruncated on intact hot sessions and eliminates unnecessary Mac fallback', () => {
  const now = 1_796_305_000_000
  const hub = new HubCore({ now: () => now })
  const intact5138 = longText(5138, 'PA分功能video')
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:54f30912-304b-42fb-ba69-d166834b5d51',
          title: 'PA分功能video',
          status: 'idle',
          updatedAt: now - 5 * 60_000,
          messageCount: 88,
          // Un-restarted host daemon stamped wireTruncated: true solely because 88 > 14!
          wireTruncated: true,
          transcript: makeHeavyTranscript(14, intact5138),
        },
        {
          id: 'agy-ide:legacy-2400',
          title: '真正被截断的老回复',
          status: 'idle',
          updatedAt: now - 8 * 60_000,
          messageCount: 20,
          wireTruncated: true,
          transcript: makeHeavyTranscript(14, intact5138.slice(0, 2400)),
        },
      ],
      approvals: [],
      workspaces: [],
    },
  })

  const state = hub.getFullState()
  const intactTask = state.hosts[0].bridgeState.tasks[0]
  const legacy2400Task = state.hosts[0].bridgeState.tasks[1]

  assert.equal(intactTask.transcript.at(-1).text.length, 5138)
  assert.equal(intactTask.wireTruncated, false, 'intact 5138-char hot reply must NOT inherit spurious daemon wireTruncated=true')
  assert.equal(intactTask.hasMoreTranscript, true, 'older history availability still exposed via hasMoreTranscript')
  assert.equal(legacy2400Task.wireTruncated, true, 'genuinely 2400-char truncated reply must still flag wireTruncated=true')

  // Even with empty fullTranscriptCache, getSessionFullTranscript must NOT claim maybeTruncated=true for intact 14-msg hot task
  hub.fullTranscriptCache.clear()
  const fullResp = hub.getSessionFullTranscript('ccdemacbook-air', 'agy-ide:54f30912-304b-42fb-ba69-d166834b5d51', { compact: true })
  assert.equal(fullResp.ok, true)
  assert.equal(fullResp.maybeTruncated, false, 'intact 14-msg 5138-char hot transcript must NOT trigger pointless Mac load_full_transcript')

  const truncResp = hub.getSessionFullTranscript('ccdemacbook-air', 'agy-ide:legacy-2400', { compact: true })
  assert.equal(truncResp.maybeTruncated, true, 'exact 2400-char reply must still trigger Mac fallback')
})

test('v0.9.56 multi-host /api/state stays compact by cooling ancient idle secondary Mac sessions & stripping collapsed idle thinking/tools', () => {
  const now = 1_796_305_000_000
  const hub = new HubCore({ now: () => now })
  hub.activeHostId = 'ccdemacbook-air'

  // Primary Mac: 2 running + 4 recent idle + 14 ancient idle
  const primaryTasks = [
    {
      id: 'agy-ide:active-run',
      title: 'pocketagents优化',
      status: 'running',
      updatedAt: now - 10_000,
      messageCount: 50,
      transcript: makeHeavyTranscript(14, longText(1800, '运行中')),
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `agy-ide:recent-${i}`,
      title: `近期对话 ${i}`,
      status: 'idle',
      updatedAt: now - (i + 1) * 15 * 60_000,
      messageCount: 30,
      transcript: makeHeavyTranscript(14, longText(4200, `近期正文${i}`)),
    })),
    ...Array.from({ length: 14 }, (_, i) => ({
      id: `session-old-primary-${i}`,
      title: `三天前对话 ${i}`,
      status: 'idle',
      updatedAt: now - (72 + i) * 3600_000,
      messageCount: 24,
      transcript: makeHeavyTranscript(14, longText(4200, `旧正文${i}`)),
    })),
  ]
  hub.handleHeartbeat({
    hostId: 'ccdemacbook-air',
    hostName: 'cc的MacBook Air',
    bridgeState: { tasks: primaryTasks, approvals: [], workspaces: [] },
  })

  // Two idle secondary Mac Minis with 12 ancient (>48h) idle sessions each
  for (const secHost of ['mac-mini-1', 'mac-mini-2']) {
    const secTasks = Array.from({ length: 12 }, (_, i) => ({
      id: `${secHost}:old-${i}`,
      title: `闲置电脑对话 ${i}`,
      status: 'idle',
      updatedAt: now - (48 + i) * 3600_000,
      messageCount: 20,
      transcript: makeHeavyTranscript(14, longText(3800, `闲置正文${i}`)),
    }))
    hub.handleHeartbeat({
      hostId: secHost,
      hostName: secHost,
      bridgeState: { tasks: secTasks, approvals: [], workspaces: [] },
    })
  }

  const state = hub.getFullState()
  const sec1 = state.hosts.find(h => h.hostId === 'mac-mini-1')
  const sec1Old0 = sec1.bridgeState.tasks[0]
  assert.equal(sec1Old0.transcript.length, 3, 'ancient (>24h) unpinned idle session on secondary Mac must stay cold (3 msgs)')
  assert.equal(sec1Old0.wireTruncated, true)

  const recentIdle0 = state.hosts[0].bridgeState.tasks[1]
  assert.equal(recentIdle0.transcript.at(-1).text.length, 4200, 'recent idle session keeps 100% full latest reply text')
  assert.equal(recentIdle0.transcript.at(-1).thinking, undefined, 'recent idle session strips collapsed thinking from /api/state')
  assert.ok((recentIdle0.transcript.at(-1).tools || []).length <= 4, 'recent idle session trims collapsed tools')

  // Passing activeSessionId promotes even an ancient secondary-Mac session to full rich hot mode!
  const withActive = hub.getFullState({ activeSessionId: 'mac-mini-1:old-5' })
  const activeColdTask = withActive.hosts.find(h => h.hostId === 'mac-mini-1').bridgeState.tasks[5]
  assert.equal(activeColdTask.transcript.length, 14, 'currently opened activeSessionId must receive full 14-msg rich transcript')
  assert.equal(activeColdTask.transcript.at(-1).text.length, 3800)
  assert.equal(activeColdTask.wireTruncated, false)

  // Total 3-Mac 43-heavy-session gzipped /api/state must stay lean (<80KB gzipped)
  const gzBytes = gzipSync(Buffer.from(JSON.stringify(state), 'utf8')).length
  assert.ok(gzBytes < 80_000, `Expected compact 3-Mac /api/state < 80KB gzip, got ${gzBytes} bytes`)
})

test('v0.9.56 sync-engine keeps canonical /api/state wire shape (matching SSE delta) and skips redundant followup when already caught up', async () => {
  const fetchedUrls = []
  let activeId = ''
  let hubState = { hosts: [], stateSeq: 0 }
  let resolveSlowFetch = null

  const sync = createSyncEngine({
    getToken: () => 'tok-sync-fast',
    getHubState: () => hubState,
    setHubState: next => { hubState = next },
    getActiveSessionId: () => activeId,
    apiFetch: url => {
      fetchedUrls.push(url)
      if (fetchedUrls.length === 1) {
        return Promise.resolve({ ok: true, json: async () => ({ ok: true, stateSeq: 10, hosts: [] }) })
      }
      return new Promise(resolve => {
        resolveSlowFetch = () => resolve({ ok: true, json: async () => ({ ok: true, stateSeq: 15, hosts: [] }) })
      })
    },
    documentRef: { visibilityState: 'visible', querySelectorAll: () => [], getElementById: () => null },
    windowRef: { dispatchEvent: () => {} },
    storage: null,
    sessionStoreRef: null,
  })

  // 1. First fetch (no active session) -> /api/state?lite=1
  await sync.fetchState()
  assert.equal(fetchedUrls[0], '/api/state?lite=1')

  // 2. Even with a chat open, full fetch MUST stay canonical `/api/state` (so SSE `taskPatches` never
  //    drift from wire-shape mismatch!), and mid-flight resync for seq=14 is skipped since seq=15 >= 14.
  activeId = 'agy-ide:54f30912-304b-42fb-ba69-d166834b5d51'
  const p2 = sync.fetchState({ silent: true, forceFresh: true })
  // While p2 is in flight, SSE reports seq mismatch at stateSeq=14
  sync.scheduleSeqMismatchResync(14)
  resolveSlowFetch()
  await p2

  assert.equal(fetchedUrls.length, 2, 'must NOT fire a redundant 3rd /api/state when in-flight response already reached seq 15 >= 14')
  assert.equal(
    fetchedUrls[1],
    '/api/state',
  )

  // Verify cold Mac fallback in chat-stage-renderer uses slim maxMessages: 14 (not 40)
  const rendererSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/chat/chat-stage-renderer.js'), 'utf8')
  assert.match(rendererSrc, /type:\s*'load_full_transcript',\s*agentId:\s*sessionId,\s*maxMessages:\s*14/)
})
