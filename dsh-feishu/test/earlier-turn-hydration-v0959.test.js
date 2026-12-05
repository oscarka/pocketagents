import assert from 'node:assert/strict'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'
import {
  getTotalTranscriptTextLen,
  hasTruncatedEarlierTurnText,
  isLikelyTruncatedReplyText,
  mergeRicherTranscript,
  shouldKeepHydratedTranscript,
} from '../../hub/web/src/state/transcript-merge.js'

const makeReply = (len, tag) => {
  const head = `[${tag}] 完整分析结果：**5 套线上全链路实测全部通过**。\n`
  const unit = '这是一段不会被莫名其妙砍断的详细诊断内容与结论说明。'
  const tail = `【${tag}-END】`
  const middleLen = Math.max(0, len - head.length - tail.length)
  return head + unit.repeat(Math.ceil(middleLen / unit.length) + 1).slice(0, middleLen) + tail
}

test('v0.9.59 Hub wire-compactor flags historyTextTruncated without touching wireTruncated or /api/state size, and /transcript?compact=1 returns full earlier turns from RAM', () => {
  const now = 1_796_482_000_000
  const hub = new HubCore({ now: () => now })

  const prevTurnFull = makeReply(5200, 'PREV-TURN')
  const latestTurnFull = makeReply(2100, 'LATEST-TURN')
  assert.equal(prevTurnFull.length, 5200)
  assert.equal(latestTurnFull.length, 2100)

  hub.handleHeartbeat({
    hostId: 'cua-laptop',
    hostName: 'cua-laptop',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:doctor-chat-1',
          title: 'Doctor-Chat And Llmwiki',
          status: 'idle',
          sessionRev: 'rev-10',
          updatedAt: now - 3 * 60_000,
          messageCount: 6,
          transcript: [
            { role: 'user', text: '跑一下全部测试并汇总结果' },
            { role: 'assistant', text: prevTurnFull },
            { role: 'user', text: 'b里写的不清楚重新写' },
            { role: 'assistant', text: latestTurnFull },
          ],
        },
      ],
      approvals: [],
      workspaces: ['/repo'],
    },
  })

  // 1) Home list /api/state stays lean (1400-char wire cap on previous turn), keeps wireTruncated=false,
  //    and stamps historyTextTruncated=true so opening the chat knows to hydrate silently.
  const state = hub.getFullState()
  const task = state.hosts[0].bridgeState.tasks[0]
  assert.equal(task.transcript[1].text.length, 1400, 'home /api/state keeps compact 1400-char earlier turn (zero home-list bloat)')
  assert.equal(task.transcript[3].text.length, 2100, 'latest reply stays 100% intact')
  assert.equal(task.wireTruncated, false, 'wireTruncated must stay false so latest reply never flashes 全文同步中')
  assert.equal(task.historyTextTruncated, true, 'must flag historyTextTruncated when earlier turn was sliced to 1400')

  // 2) Cloud Hub RAM /transcript?compact=1 serves the FULL 5200-char previous turn with ZERO Mac fallback!
  const full = hub.getSessionFullTranscript('cua-laptop', 'agy-ide:doctor-chat-1', { compact: true })
  assert.equal(full.ok, true)
  assert.equal(full.transcript[1].text, prevTurnFull)
  assert.equal(full.transcript[3].text, latestTurnFull)
  assert.equal(full.maybeTruncated, false, '5200-char earlier turn is intact in Hub RAM; no Mac fallback needed')

  // 3) If Mac outbound heartbeat had itself truncated an older turn at 8000 or 2400 chars,
  //    getSessionFullTranscript reports maybeTruncated=true so mobile fetches 100% full text from Mac once,
  //    and once cached in fullTranscriptCache it serves the fuller earlier turn with maybeTruncated=false!
  const macChopped8000 = makeReply(11000, 'HUGE-PREV').slice(0, 8000)
  const macFull11000 = makeReply(11000, 'HUGE-PREV')
  hub.handleHeartbeat({
    hostId: 'cua-laptop',
    hostName: 'cua-laptop',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:doctor-chat-2',
          title: 'Huge Earlier Turn',
          status: 'idle',
          sessionRev: 'rev-20',
          updatedAt: now - 2 * 60_000,
          messageCount: 4,
          transcript: [
            { role: 'user', text: '写一份超长分析' },
            { role: 'assistant', text: macChopped8000 },
            { role: 'user', text: '总结一下 B' },
            { role: 'assistant', text: latestTurnFull },
          ],
        },
      ],
      approvals: [],
      workspaces: ['/repo'],
    },
  })
  const beforeCache = hub.getSessionFullTranscript('cua-laptop', 'agy-ide:doctor-chat-2', { compact: true })
  assert.equal(beforeCache.maybeTruncated, true, 'exact 8000-char earlier turn must flag maybeTruncated for 1-shot Mac load')

  // Simulate Mac returning load_full_transcript -> Hub stores in fullTranscriptCache
  hub.onCommandResult('cua-laptop', {
    type: 'load_full_transcript',
    ok: true,
    agentId: 'agy-ide:doctor-chat-2',
    totalCount: 4,
    transcript: [
      { role: 'user', text: '写一份超长分析' },
      { role: 'assistant', text: macFull11000 },
      { role: 'user', text: '总结一下 B' },
      { role: 'assistant', text: latestTurnFull },
    ],
  })
  const afterCache = hub.getSessionFullTranscript('cua-laptop', 'agy-ide:doctor-chat-2', { compact: true })
  assert.equal(afterCache.fromCache, true)
  assert.equal(afterCache.maybeTruncated, false, 'once Hub cache holds fuller earlier turn, no further Mac fallback needed')
  assert.equal(afterCache.transcript[1].text.length, 11000)
})

test('v0.9.59 transcript-merge & session-store preserve full hydrated earlier turns across SSE/state updates without clobbering back to 1400 chars', () => {
  const prevFull = makeReply(4800, 'PREV')
  const prev1400 = prevFull.slice(0, 1400)
  const latestFull = makeReply(1900, 'LATEST')

  const wireTr = [
    { role: 'user', text: '第一轮问题' },
    { role: 'assistant', text: prev1400 },
    { role: 'user', text: 'b里写的不清楚重新写' },
    { role: 'assistant', text: latestFull },
  ]
  const hydratedTr = [
    { role: 'user', text: '第一轮问题' },
    { role: 'assistant', text: prevFull },
    { role: 'user', text: 'b里写的不清楚重新写' },
    { role: 'assistant', text: latestFull },
  ]

  assert.equal(isLikelyTruncatedReplyText(wireTr), false, 'latest reply is intact')
  assert.equal(hasTruncatedEarlierTurnText(wireTr), true, 'must detect 1400-char earlier assistant turn')
  assert.equal(hasTruncatedEarlierTurnText(hydratedTr), false)
  assert.ok(getTotalTranscriptTextLen(hydratedTr) > getTotalTranscriptTextLen(wireTr))

  const hydratedEntry = { transcript: hydratedTr, sessionRev: 'rev-10', complete: true }
  const wireTask = { id: 's1', status: 'idle', sessionRev: 'rev-10', wireTruncated: false, historyTextTruncated: true }
  assert.equal(shouldKeepHydratedTranscript(hydratedEntry, wireTr, wireTask), true)

  // Even if sessionRev ticks slightly while idle & wire still carries truncated earlier turn, keep richer earlier turn!
  const bumpedTask = { ...wireTask, sessionRev: 'rev-11' }
  assert.equal(shouldKeepHydratedTranscript(hydratedEntry, wireTr, bumpedTask), true)

  const merged = mergeRicherTranscript(hydratedTr, wireTr, { sameRev: false, isRunning: false })
  assert.equal(merged[1].text.length, 4800, 'earlier turn must stay 4800 chars, never overwritten by 1400-char wire slice')
  assert.equal(merged[3].text.length, 1900)

  // End-to-end session-store check: before hydration `_wireTruncated=false` & `_historyTextTruncated=true`;
  // after hydration both become false and normalized transcript keeps full 4800-char previous turn!
  const store = createSessionStore({ now: () => 1_796_482_000_000 })
  store.setHubState({
    now: 1_796_482_000_000,
    hosts: [
      {
        hostId: 'cua-laptop',
        hostName: 'cua-laptop',
        lastSeen: 1_796_482_000_000,
        activelyConnected: true,
        bridgeState: {
          tasks: [
            {
              ...wireTask,
              title: 'Doctor-Chat',
              updatedAt: 1_796_481_900_000,
              transcript: wireTr,
            },
          ],
          approvals: [],
          workspaces: ['/repo'],
        },
      },
    ],
  })

  const before = store.findSessionGlobal('s1').session
  assert.equal(before._wireTruncated, false)
  assert.equal(before._historyTextTruncated, true)
  assert.equal(before.transcript[1].text.length, 1400)

  store.hydratedWireTranscriptBySession.set('s1', hydratedEntry)
  const after = store.findSessionGlobal('s1').session
  assert.equal(after._wireTruncated, false)
  assert.equal(after._historyTextTruncated, false, 'complete hydration clears _historyTextTruncated')
  assert.equal(after.transcript[1].text.length, 4800, 'normalized session preserves full previous turn')
})

test('v0.9.59 chat-stage-renderer silently hydrates truncated earlier turns on open without flashing 全文同步中 or ellipsis on latest reply', async () => {
  const prevFull = makeReply(4600, 'PREV-UI')
  const prev1400 = prevFull.slice(0, 1400)
  const latestFull = makeReply(1800, 'LATEST-UI')
  const nowTs = 1_796_482_000_000

  const store = createSessionStore({ now: () => nowTs })
  store.setHubState({
    now: nowTs,
    hosts: [
      {
        hostId: 'cua-laptop',
        hostName: 'cua-laptop',
        lastSeen: nowTs,
        activelyConnected: true,
        bridgeState: {
          tasks: [
            {
              id: 's-doctor',
              title: 'Doctor-Chat',
              status: 'idle',
              sessionRev: 'rev-5',
              updatedAt: nowTs - 60_000,
              wireTruncated: false,
              historyTextTruncated: true,
              transcript: [
                { role: 'user', text: '跑测试' },
                { role: 'assistant', text: prev1400 },
                { role: 'user', text: 'b里写的不清楚重新写' },
                { role: 'assistant', text: latestFull },
              ],
            },
          ],
          approvals: [],
          workspaces: ['/repo'],
        },
      },
    ],
  })

  const fetched = []
  let resolveTranscript = null
  const transcriptPromise = new Promise(r => { resolveTranscript = r })
  let dispatchedHostCommands = 0

  const makeEl = () => ({
    style: {},
    dataset: {},
    textContent: '',
    innerHTML: '',
    scrollTop: 0,
    scrollHeight: 1000,
    clientHeight: 600,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
  })
  const chatMessagesEl = makeEl()
  const elements = {
    chatMessages: chatMessagesEl,
    chatTitle: makeEl(),
    chatSub: makeEl(),
    chatOfflineBanner: makeEl(),
    chatAgyCliBanner: makeEl(),
    chatFullscreen: makeEl(),
  }

  let renderer = null
  renderer = createChatStageRenderer({
    getHubState: () => store.getHubState(),
    getActiveSessionId: () => 's-doctor',
    getLangPref: () => 'zh',
    hasLoadedFullState: () => true,
    hydratedWireTranscriptBySession: store.hydratedWireTranscriptBySession,
    hydratingWireSessionIds: store.hydratingWireSessionIds,
    hostHydratedSessionRevBySession: store.hostHydratedSessionRevBySession,
    expandedTranscriptBySession: store.expandedTranscriptBySession,
    findSessionGlobal: sid => store.findSessionGlobal(sid),
    renderAssistantFooterHtml: (_sid, _idx, txt, opts) =>
      opts?.isTruncatedPreview ? '<span>全文同步中…</span>' : `<span>共 ${txt.length} 字</span>`,
    renderAll: () => renderer.renderActiveChatStage(),
    apiFetch: async url => {
      fetched.push(String(url))
      await transcriptPromise
      return {
        ok: true,
        json: async () => ({
          ok: true,
          sessionRev: 'rev-5',
          maybeTruncated: false,
          transcript: [
            { role: 'user', text: '跑测试' },
            { role: 'assistant', text: prevFull },
            { role: 'user', text: 'b里写的不清楚重新写' },
            { role: 'assistant', text: latestFull },
          ],
        }),
      }
    },
    dispatchHostCommand: async () => {
      dispatchedHostCommands += 1
      return { ok: true }
    },
    documentRef: {
      body: makeEl(),
      getElementById: id => elements[id] || null,
    },
    windowRef: {},
    now: () => nowTs,
  })

  // Opening/rendering active chat immediately kicks off background /transcript?compact=1
  renderer.renderActiveChatStage()
  assert.equal(fetched.length, 1)
  assert.match(fetched[0], /\/api\/hosts\/cua-laptop\/sessions\/s-doctor\/transcript\?compact=1/)
  // While silently hydrating earlier turn, latest reply MUST NOT flash 全文同步中 or append ellipsis!
  assert.doesNotMatch(chatMessagesEl.innerHTML, /全文同步中/)
  assert.ok(chatMessagesEl.innerHTML.includes('LATEST-UI-END'), 'latest reply renders completely on frame 0')

  // Resolve ~30ms cloud RAM fetch -> earlier turn expands to full 4600 chars with ZERO Mac command!
  resolveTranscript()
  await new Promise(r => setTimeout(r, 30))

  assert.equal(dispatchedHostCommands, 0, 'Hub RAM already had full earlier turn; zero Mac round-trips')
  assert.ok(chatMessagesEl.innerHTML.includes('PREV-UI-END'), 'previous turn expanded seamlessly to full 4600 chars')
  assert.ok(chatMessagesEl.innerHTML.includes('共 4600 字'), 'footer reflects full 4600-char length')
})
