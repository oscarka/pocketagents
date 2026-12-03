import test from 'node:test'
import assert from 'node:assert/strict'
import { compactOutboundBridgeStateForHeartbeat } from '../lib/hub-agent.js'
import { HubCore } from '../../hub/hub-core.js'
import {
  getLastAssistantTextLen,
  isLikelyTruncatedReplyText,
  preferRicherMessage,
  findTranscriptOverlapIndex,
  mergeRicherTranscript,
  shouldKeepHydratedTranscript,
} from '../../hub/web/src/state/transcript-merge.js'

const longReply = (len, tag = 'FULL') =>
  `[${tag}] 详细排查报告：\n` + '这是一段完整的AI分析正文内容，包含根因定位与修复步骤。'.repeat(Math.ceil(len / 26)).slice(0, len - (`[${tag}] 详细排查报告：\n`).length)

function makeOldDshTasks(count, now) {
  return Array.from({ length: count }, (_, i) => ({
    id: `session-dsh-old-${i}`,
    harness: 'dsh',
    title: `Old DSH ${i}`,
    status: 'idle',
    pinned: false,
    updatedAt: now - (48 + i) * 3600_000,
    lastActivity: now - (48 + i) * 3600_000,
    transcript: [
      { role: 'user', text: `old prompt ${i}` },
      { role: 'assistant', text: longReply(5000, `DSH-${i}`) },
    ],
  }))
}

test('hub-agent compactOutboundBridgeStateForHeartbeat preserves full 48k reply for pinned & top-8 sessions past idx 6', () => {
  const now = 1_796_200_000_000
  const full8000 = longReply(8000, 'PINNED-AGY')
  const recent8000 = longReply(8000, 'RECENT-AGY')
  const cold8000 = longReply(8000, 'COLD-AGY')

  const tasks = [
    ...makeOldDshTasks(10, now),
    // idx 10: unpinned cold session (>60 min old, older than top-8? Let's make 8 newer ones)
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `agy-ide:recent-${i}`,
      harness: 'antigravity-ide',
      title: `Recent AGY ${i}`,
      status: 'idle',
      pinned: false,
      updatedAt: now - (2 + i) * 3600_000, // 2h..9h ago (>60 min, but top-8 most recent!)
      lastActivity: now - (2 + i) * 3600_000,
      transcript: [
        { role: 'user', text: `recent question ${i}` },
        { role: 'assistant', text: i === 0 ? recent8000 : longReply(3500, `REC-${i}`) },
      ],
    })),
    // idx 18: pinned idle session (20h old, outside top-8, way past idx 6)
    {
      id: 'agy-ide:pinned-minihealth',
      harness: 'antigravity-ide',
      title: 'minihealth邀请码测试平台',
      status: 'idle',
      pinned: true,
      updatedAt: now - 20 * 3600_000,
      lastActivity: now - 20 * 3600_000,
      transcript: [
        { role: 'user', text: '排查一下' },
        { role: 'assistant', text: full8000 },
      ],
    },
    // idx 19: genuinely cold unpinned session (72h old, outside top-8)
    {
      id: 'agy-ide:cold-unpinned',
      harness: 'antigravity-ide',
      title: 'Old Unpinned',
      status: 'idle',
      pinned: false,
      updatedAt: now - 72 * 3600_000,
      lastActivity: now - 72 * 3600_000,
      transcript: [
        { role: 'user', text: '历史对话' },
        { role: 'assistant', text: cold8000 },
      ],
    },
  ]

  const out = compactOutboundBridgeStateForHeartbeat({ tasks }, now)
  const pinnedOut = out.tasks.find(t => t.id === 'agy-ide:pinned-minihealth')
  const recentOut = out.tasks.find(t => t.id === 'agy-ide:recent-0')
  const coldOut = out.tasks.find(t => t.id === 'agy-ide:cold-unpinned')

  assert.equal(pinnedOut.transcript.at(-1).text.length, 8000, 'pinned session at idx 18 must NOT truncate to 2400')
  assert.equal(Boolean(pinnedOut.wireTruncated), false)

  assert.equal(recentOut.transcript.at(-1).text.length, 8000, 'top-8 recent session behind old DSH tasks must NOT truncate')
  assert.equal(Boolean(recentOut.wireTruncated), false)

  assert.equal(coldOut.transcript.at(-1).text.length, 2400, 'cold unpinned session outside top-8 still compacts to 2400')
  assert.equal(coldOut.wireTruncated, true, 'cold truncated outbound task must stamp wireTruncated=true')
})

test('HubCore.compactBridgeStateForWire keeps full reply for pinned/top-8 and flags legacy 2400-char daemon payloads', () => {
  const now = 1_796_200_000_000
  const hub = new HubCore({ now: () => now })
  hub.sessionPinState.set('agy-ide:hub-pinned', { pinned: true, updatedAt: now })

  const full8000 = longReply(8000, 'HUB-PIN')
  const legacy2400 = longReply(8000, 'LEGACY').slice(0, 2400)

  const bridgeState = {
    tasks: [
      ...makeOldDshTasks(10, now),
      {
        id: 'agy-ide:hub-pinned',
        harness: 'antigravity-ide',
        title: 'Hub Pinned',
        status: 'idle',
        pinned: false, // only pinned in Hub sessionPinState
        updatedAt: now - 20 * 3600_000,
        transcript: [
          { role: 'user', text: 'hello' },
          { role: 'assistant', text: full8000 },
        ],
      },
      {
        id: 'agy-ide:legacy-daemon-2400',
        harness: 'antigravity-ide',
        title: 'Legacy Unupdated Daemon',
        status: 'idle',
        pinned: true,
        updatedAt: now - 5 * 60_000,
        // Notice: NO wireTruncated flag from old daemon, yet text is chopped at exact 2400!
        transcript: [
          { role: 'user', text: 'check bug' },
          { role: 'assistant', text: legacy2400 },
        ],
      },
    ],
  }

  const out = hub.compactBridgeStateForWire(bridgeState, now, { lite: false })
  const hubPinnedOut = out.tasks.find(t => t.id === 'agy-ide:hub-pinned')
  const legacyOut = out.tasks.find(t => t.id === 'agy-ide:legacy-daemon-2400')

  assert.equal(hubPinnedOut.transcript.at(-1).text.length, 8000, 'Hub sessionPinState pinned session must preserve 8000-char reply')
  assert.equal(hubPinnedOut.wireTruncated, false)
  assert.equal(legacyOut.wireTruncated, true, 'exact 2400-char latest assistant reply from unupdated daemon must be flagged wireTruncated=true')
})

test('HubCore.getSessionFullTranscript preserves richer cache on equal length & overlapping merge, and flags maybeTruncated accurately', () => {
  const now = 1_796_200_000_000
  const hub = new HubCore({ now: () => now })
  const hostId = 'mac-air'
  const full8000 = longReply(8000, 'FULL-CACHE')
  const trunc2400 = full8000.slice(0, 2400)

  // Case 1: Empty cache + unupdated daemon's 2400-char reply -> maybeTruncated=true
  hub.hosts.set(hostId, {
    hostId,
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:s1',
          sessionRev: 'rev-1',
          transcript: [
            { role: 'user', text: '继续' },
            { role: 'assistant', text: '上一轮回答' },
            { role: 'user', text: '继续' },
            { role: 'assistant', text: trunc2400 },
          ],
        },
      ],
    },
  })

  const resCold = hub.getSessionFullTranscript(hostId, 'agy-ide:s1', { compact: true })
  assert.equal(resCold.ok, true)
  assert.equal(resCold.maybeTruncated, true, 'empty cache with 2400-char live reply must report maybeTruncated=true')

  // Case 2: Cache has EQUAL message count (4 === 4) with full 8000-char reply
  hub.fullTranscriptCache.set(`${hostId}:agy-ide:s1`, {
    at: now,
    sessionRev: 'rev-1',
    totalCount: 4,
    transcript: [
      { role: 'user', text: '继续' },
      { role: 'assistant', text: '上一轮回答' },
      { role: 'user', text: '继续' },
      { role: 'assistant', text: full8000 },
    ],
  })
  const resEqual = hub.getSessionFullTranscript(hostId, 'agy-ide:s1', { compact: true })
  assert.equal(resEqual.fromCache, true)
  assert.equal(resEqual.maybeTruncated, false)
  assert.equal(resEqual.transcript.at(-1).text.length, 8000, 'equal-length fuller cache must win over 2400-char live reply')

  // Case 3: Longer cache (10 msgs, repeated "继续" early in history) + 4-msg overlapping truncated liveTr (different rev)
  const longerCache = [
    { role: 'user', text: '继续' },
    { role: 'assistant', text: '很早以前的回答A' },
    { role: 'user', text: '步骤2' },
    { role: 'assistant', text: '中间回答B' },
    { role: 'user', text: '步骤3' },
    { role: 'assistant', text: '中间回答C' },
    { role: 'user', text: '继续' },
    { role: 'assistant', text: '上一轮回答' },
    { role: 'user', text: '继续' },
    { role: 'assistant', text: full8000 },
  ]
  hub.fullTranscriptCache.set(`${hostId}:agy-ide:s1`, {
    at: now,
    sessionRev: 'rev-0', // force overlap merge path
    totalCount: 10,
    transcript: longerCache,
  })
  const resOverlap = hub.getSessionFullTranscript(hostId, 'agy-ide:s1', { compact: true })
  assert.equal(resOverlap.transcript.length, 10, 'backward overlap match must align on tail "继续", not index 0')
  assert.equal(resOverlap.transcript.at(-1).text.length, 8000, 'overlap merge must NOT overwrite 8000-char cached reply with 2400-char prefix')
  assert.equal(resOverlap.maybeTruncated, false)

  // Case 4: Cache has older history (#1..#10), liveTr brings BRAND NEW #12 truncated at 2400 -> maybeTruncated=true!
  const newReply2400 = longReply(5000, 'BRAND-NEW').slice(0, 2400)
  hub.hosts.get(hostId).bridgeState.tasks[0] = {
    id: 'agy-ide:s1',
    sessionRev: 'rev-2',
    transcript: [
      { role: 'user', text: '继续' },
      { role: 'assistant', text: trunc2400 },
      { role: 'user', text: '再查一个新问题' },
      { role: 'assistant', text: newReply2400 },
    ],
  }
  const resNewTrunc = hub.getSessionFullTranscript(hostId, 'agy-ide:s1', { compact: true })
  assert.equal(resNewTrunc.transcript.length, 12)
  assert.equal(resNewTrunc.transcript[9].text.length, 8000, 'older cached reply #10 still kept untruncated')
  assert.equal(resNewTrunc.transcript[11].text.length, 2400, 'new reply #12 appended')
  assert.equal(resNewTrunc.maybeTruncated, true, 'when new tail #12 is still truncated at 2400, maybeTruncated must be true')
})

test('frontend transcript-merge helpers detect truncation, preserve richer replies, and handle rev changes safely', () => {
  const full8000 = longReply(8000, 'FE-FULL')
  const trunc2400 = full8000.slice(0, 2400)

  assert.equal(isLikelyTruncatedReplyText([{ role: 'assistant', text: trunc2400 }]), true)
  assert.equal(isLikelyTruncatedReplyText([{ role: 'assistant', text: full8000.slice(0, 2000) }]), true)
  assert.equal(isLikelyTruncatedReplyText([{ role: 'assistant', text: full8000.slice(0, 280) }]), true)
  assert.equal(isLikelyTruncatedReplyText([{ role: 'assistant', text: full8000 }]), false)
  assert.equal(getLastAssistantTextLen([{ role: 'assistant', text: full8000 }, { role: 'user', text: 'ok' }]), 8000)

  // preferRicherMessage keeps fuller text + thinking + tools when prefix matches
  const kept = preferRicherMessage(
    { role: 'assistant', text: full8000, thinking: 'deep thoughts', tools: [{ name: 'read_file' }] },
    { role: 'assistant', text: trunc2400, thinking: '', tools: [] },
  )
  assert.equal(kept.text.length, 8000)
  assert.equal(kept.thinking, 'deep thoughts')
  assert.equal(kept.tools.length, 1)

  // shouldKeepHydratedTranscript allows equal-length richer hydration even without wireTruncated flag
  const hydrated = {
    transcript: [
      { role: 'user', text: 'q1' },
      { role: 'assistant', text: full8000 },
    ],
    sessionRev: 'rev-1',
    complete: true,
  }
  const rawWire = [
    { role: 'user', text: 'q1' },
    { role: 'assistant', text: trunc2400 },
  ]
  assert.equal(shouldKeepHydratedTranscript(hydrated, rawWire, { status: 'idle', sessionRev: 'rev-1' }), true)
  assert.equal(shouldKeepHydratedTranscript(hydrated, rawWire, { status: 'running', sessionRev: 'rev-1' }), true)

  // Overlapping merge while running must NOT clobber 8000-char reply with 2400-char wire copy
  const richHistory = [
    { role: 'user', text: '继续' },
    { role: 'assistant', text: 'old-a1' },
    { role: 'user', text: '继续' },
    { role: 'assistant', text: full8000 },
  ]
  const wireTail = [
    { role: 'user', text: '继续' },
    { role: 'assistant', text: trunc2400 },
  ]
  assert.equal(findTranscriptOverlapIndex(richHistory, wireTail), 2)
  const mergedRunning = mergeRicherTranscript(richHistory, wireTail, { sameRev: true, isRunning: true })
  assert.equal(mergedRunning.length, 4)
  assert.equal(mergedRunning[3].text.length, 8000)

  // Same-rev lite 2-message synthetic preview preserves intermediate messages
  const liteWire = [
    { role: 'user', text: '继续' },
    { role: 'assistant', text: full8000.slice(0, 280) },
  ]
  const mergedLite = mergeRicherTranscript(richHistory, liteWire, { sameRev: true, isRunning: false })
  assert.equal(mergedLite.length, 4)
  assert.equal(mergedLite[3].text.length, 8000)

  // New rev with completely disjoint brand-new messages does NOT get masked by old cache
  const brandNewWire = [
    { role: 'user', text: '一个全新主题的问题' },
    { role: 'assistant', text: longReply(5000, 'NEW-TOPIC').slice(0, 2400) },
  ]
  const mergedDisjoint = mergeRicherTranscript(richHistory, brandNewWire, { sameRev: false, isRunning: false })
  assert.equal(mergedDisjoint.length, 2)
  assert.equal(mergedDisjoint[0].text, '一个全新主题的问题')

  // Even if a stale cache had a longer old reply (3969 > 1160) AND sameRev, disjoint tails must NEVER overwrite newer wire!
  const staleLongOld = [
    { role: 'user', text: '旧需求 C16/C17/C19' },
    { role: 'assistant', text: longReply(3969, 'OLD-3969') },
  ]
  const newerShorterWire = [
    { role: 'user', text: 'A，但是需要更加精巧' },
    { role: 'assistant', text: longReply(1160, 'NEW-1160') },
  ]
  assert.equal(
    shouldKeepHydratedTranscript(
      { transcript: staleLongOld, sessionRev: 'rev-new', complete: true },
      newerShorterWire,
      { status: 'idle', sessionRev: 'rev-new' },
    ),
    false,
    'disjoint stale hydrated cache must NEVER be kept over newer live wire even if old reply was longer',
  )
  const mergedGuard = mergeRicherTranscript(staleLongOld, newerShorterWire, { sameRev: true, isRunning: false })
  assert.equal(mergedGuard.at(-1).text.startsWith('[NEW-1160]'), true)
})

test('HubCore.getSessionFullTranscript evicts stale non-overlapping fullTranscriptCache instead of rolling chat back to older messages', () => {
  const now = 1_796_270_000_000
  const hub = new HubCore({ now: () => now })
  const hostId = 'ccdemacbook-air'
  const sid = 'agy-ide:114da586-71ef-4b4a-bf66-30eb83b33ea3'

  const staleOldReply3969 = longReply(3969, 'OLD-C16-C19')
  const staleCached40 = Array.from({ length: 38 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `old-turn-${i} historical content`,
  }))
  staleCached40.push(
    { role: 'user', text: '检查穿模' },
    { role: 'assistant', text: staleOldReply3969 },
  )

  // Live heartbeat has scrolled >16 messages past the stale cache (zero overlap) and ends with shorter 1160-char new reply
  const freshReply1160 = longReply(1160, 'NEW-STORMBOT-V2')
  const live16 = Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `newer-turn-${i + 100} fresh stormbot lookdev content`,
  }))
  live16.push(
    { role: 'user', text: 'A，但是需要更加精巧' },
    { role: 'assistant', text: freshReply1160 },
  )

  hub.hosts.set(hostId, {
    hostId,
    bridgeState: {
      tasks: [
        {
          id: sid,
          title: '暴风2026',
          status: 'idle',
          sessionRev: '1003:3634:idle:conclusion:',
          messageCount: 184,
          totalTranscriptCount: 184,
          transcript: live16,
        },
      ],
    },
  })
  hub.fullTranscriptCache.set(`${hostId}:${sid}`, {
    at: now - 3600_000,
    sessionRev: '800:2500:idle:conclusion:',
    totalCount: 140,
    transcript: staleCached40,
  })

  const res = hub.getSessionFullTranscript(hostId, sid, { compact: true })
  assert.equal(res.ok, true)
  assert.equal(res.fromCache, false, 'stale disjoint cache must NOT be served as fromCache=true')
  assert.equal(res.hasMore, true, 'older history beyond live16 remains loadable on demand')
  assert.equal(res.transcript.at(-1).text, freshReply1160, 'must return brand-new 1160-char reply, never old 3969-char cache')
  assert.equal(hub.fullTranscriptCache.has(`${hostId}:${sid}`), false, 'obsolete cache entry must be evicted')

  // Hot session with >16 messages whose latest reply is intact must NOT stamp wireTruncated=true in outbound compaction
  const raw25 = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `hot-turn-${i}`,
  }))
  raw25.push({ role: 'assistant', text: freshReply1160 })
  const out = compactOutboundBridgeStateForHeartbeat({
    tasks: [
      {
        id: sid,
        title: '暴风2026',
        status: 'idle',
        pinned: true,
        updatedAt: now - 60_000,
        lastActivity: now - 60_000,
        messageCount: 184,
        transcript: raw25,
      },
    ],
  }, now)
  assert.equal(out.tasks[0].transcript.length, 16)
  assert.equal(out.tasks[0].totalTranscriptCount, 184)
  assert.equal(Boolean(out.tasks[0].wireTruncated), false, 'hot session with intact 16-msg tail must not trigger spurious wireTruncated')
})
