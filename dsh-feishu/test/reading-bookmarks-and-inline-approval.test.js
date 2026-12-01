import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  READING_BOOKMARKS_STORAGE_KEY,
  READING_COMPLETED_STORAGE_KEY,
  buildSessionReadingSig,
  loadReadingBookmarks,
  saveReadingBookmarks,
  loadCompletedReadingSigs,
  saveCompletedReadingSigs,
  isSessionReadingCompleted,
  markSessionReadingCompleted,
  shouldCaptureAutoReadingBookmark,
  computeReadingProgressPercent,
  captureReadingLeaveState,
  toggleManualReadingBookmark,
  clearAutoReadingBookmark,
  clearReadingBookmark,
  getReadingBookmark,
  getReadingBookmarkMode,
  pickOtherPendingApprovals,
  createApprovalReturnContext,
  markApprovalReturnSettled,
  shouldShowApprovalReturnBanner,
} from '../../hub/web/src/utils/readingBookmarks.js'

test('Feature A: pickOtherPendingApprovals selects approvals on OTHER sessions across online hosts and tracks settling', () => {
  const now = 1_700_000_000_000
  const hosts = [
    {
      hostId: 'mac-a',
      hostName: 'Air',
      online: true,
      activelyConnected: true,
      bridgeState: {
        approvals: [
          { code: 'APP-SELF', agentId: 'sess-A', title: 'Same session approval' },
          { code: 'APP-1', agentId: 'sess-B', title: '运行 npm test' },
          { code: 'APP-2', agentId: 'sess-C', title: '部署上线' },
        ],
      },
    },
    {
      hostId: 'mac-off',
      hostName: 'OfflineMac',
      online: false,
      activelyConnected: false,
      bridgeState: {
        approvals: [{ code: 'APP-OFF', agentId: 'sess-D', title: 'Should ignore offline host' }],
      },
    },
  ]

  const picked = pickOtherPendingApprovals(hosts, 'sess-A', {
    'APP-1': { at: now - 3000, decision: 'approve' },
  }, { now })

  assert.equal(picked.totalCount, 2, 'must exclude same session and offline hosts')
  assert.equal(picked.primary.app.code, 'APP-2', 'actionable non-settling approval must surface ahead of settling ones')
  assert.equal(Boolean(picked.primary.app.settling), false)
  assert.equal(picked.all[1].app.code, 'APP-1')
  assert.equal(picked.all[1].app.settling, true)
  assert.equal(picked.all[1].app.settlingDecision, 'approve')
})

test('Feature B: approval return breadcrumb captures scroll position, settles on approve, and expires cleanly', () => {
  const t0 = 1_700_000_000_000
  assert.equal(
    createApprovalReturnContext({ fromSessionId: 'sess-A', toSessionId: 'sess-A', now: t0 }),
    null,
    'self-navigation must not create a return context',
  )

  const ctx = createApprovalReturnContext({
    fromSessionId: 'sess-A',
    fromTitle: '长报告分析',
    fromScrollTop: 640,
    fromScrollHeight: 2400,
    fromClientHeight: 600,
    toSessionId: 'sess-B',
    now: t0,
  })
  assert.equal(ctx.fromSessionId, 'sess-A')
  assert.equal(ctx.fromScrollTop, 640)
  assert.equal(ctx.fromPercent, 52)
  assert.equal(ctx.approvalSettled, false)
  assert.equal(shouldShowApprovalReturnBanner(ctx, 'sess-B', t0 + 1000), true)
  assert.equal(shouldShowApprovalReturnBanner(ctx, 'sess-A', t0 + 1000), false, 'never show when already back on source session')
  assert.equal(shouldShowApprovalReturnBanner(ctx, 'sess-C', t0 + 1000), false, 'before settling, only show inside target approval session')

  const settled = markApprovalReturnSettled(ctx, 'sess-B')
  assert.equal(settled.approvalSettled, true)
  assert.equal(shouldShowApprovalReturnBanner(settled, 'sess-B', t0 + 2000), true)
  assert.equal(shouldShowApprovalReturnBanner(settled, 'sess-C', t0 + 2000), true, 'after settling, keep return CTA available until dismissed')
  assert.equal(shouldShowApprovalReturnBanner(settled, 'sess-B', t0 + 11 * 60_000), false, 'must expire after 10 minutes')
})

test('Feature C: auto unfinished reading bookmark captures >1.35x scroll leave, clears at bottom, and never wipes manual pins', () => {
  const now = 1_700_000_000_000
  const map = {}

  // Short single-screen chat -> should NOT capture auto bookmark
  assert.equal(shouldCaptureAutoReadingBookmark({ scrollTop: 0, scrollHeight: 700, clientHeight: 600 }), false)
  assert.equal(captureReadingLeaveState(map, 's-short', { scrollTop: 0, scrollHeight: 700, clientHeight: 600 }, { now }).mode, '')

  // Long chat (>1.35x height) left with 1200px unread below -> captures auto bookmark + percent
  assert.equal(shouldCaptureAutoReadingBookmark({ scrollTop: 300, scrollHeight: 2100, clientHeight: 600 }), true)
  const cap = captureReadingLeaveState(map, 's-long', { scrollTop: 300, scrollHeight: 2100, clientHeight: 600 }, { now })
  assert.equal(cap.changed, true)
  assert.equal(cap.mode, 'auto')
  assert.equal(getReadingBookmark(map, 's-long').scrollTop, 300)
  assert.equal(getReadingBookmark(map, 's-long').percent, computeReadingProgressPercent({ scrollTop: 300, scrollHeight: 2100, clientHeight: 600 }))

  // Scrolling to bottom clears auto bookmark
  assert.equal(clearAutoReadingBookmark(map, 's-long'), true)
  assert.equal(getReadingBookmarkMode(map, 's-long'), '')

  // Manual bookmark persists across scroll-to-bottom clears and updates scrollTop on leave
  const pinOn = toggleManualReadingBookmark(map, 's-pin', { scrollTop: 420, scrollHeight: 2000, clientHeight: 600 }, { now })
  assert.equal(pinOn.marked, true)
  assert.equal(getReadingBookmarkMode(map, 's-pin'), 'manual')
  assert.equal(clearAutoReadingBookmark(map, 's-pin'), false, 'auto-clear MUST NOT wipe manual bookmark')
  captureReadingLeaveState(map, 's-pin', { scrollTop: 1400, scrollHeight: 2000, clientHeight: 600 }, { now: now + 5000 })
  assert.equal(getReadingBookmarkMode(map, 's-pin'), 'manual', 'leaving at bottom preserves manual pin')
  assert.equal(getReadingBookmark(map, 's-pin').scrollTop, 1400)

  // Storage round-trip & pruning
  const store = new Map()
  const mockStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
  }
  saveReadingBookmarks(map, mockStorage, now + 5000)
  assert.ok(store.has(READING_BOOKMARKS_STORAGE_KEY))
  const loaded = loadReadingBookmarks(mockStorage, now + 10_000)
  assert.equal(loaded['s-pin'].mode, 'manual')
  assert.equal(loaded['s-pin'].scrollTop, 1400)

  // Manual toggle off & explicit clear
  const pinOff = toggleManualReadingBookmark(map, 's-pin', {}, { now: now + 10_000 })
  assert.equal(pinOff.marked, false)
  assert.equal(clearReadingBookmark(map, 's-pin'), false)
})

test('Feature C anti-false-positive: already-read session scrolled up & exited NEVER resurrects 90% unread until a brand-new reply arrives', () => {
  const now = 1_700_000_000_000
  const map = {}
  const completed = {}

  // 1. Slight scroll up near bottom (~90% viewed) MUST NOT trigger auto unread even on fresh session
  assert.equal(
    shouldCaptureAutoReadingBookmark({ scrollTop: 1200, scrollHeight: 2000, clientHeight: 600 }),
    false,
    '90% read (200px left) must NOT trigger auto 待续读',
  )

  // 2. Fresh session version v1 read to bottom -> stamped completed
  const v1Sig = buildSessionReadingSig({
    transcript: [{ role: 'user', text: 'q1' }, { role: 'assistant', text: 'a1' }],
    conclusionSig: 'c1',
    lastPreview: '第一版总结',
    updatedAt: now,
  })
  assert.equal(markSessionReadingCompleted(completed, 's-1', v1Sig, { now }), true)
  assert.equal(isSessionReadingCompleted(completed, 's-1', v1Sig), true)

  // 3. Re-opening SAME already-read session, scrolling halfway up (45%), and exiting -> ZERO false 待续读!
  const leaveAgain = captureReadingLeaveState(
    map,
    's-1',
    { scrollTop: 300, scrollHeight: 2100, clientHeight: 600 },
    { now: now + 5000, alreadyCompleted: isSessionReadingCompleted(completed, 's-1', v1Sig) },
  )
  assert.equal(leaveAgain.mode, '')
  assert.equal(getReadingBookmarkMode(map, 's-1'), '')

  // 4. Storage round-trip for completed watermarks
  const store = new Map()
  const mockStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
  }
  saveCompletedReadingSigs(completed, mockStorage, now + 5000)
  assert.ok(store.has(READING_COMPLETED_STORAGE_KEY))
  const reloaded = loadCompletedReadingSigs(mockStorage, now + 10_000)
  assert.equal(isSessionReadingCompleted(reloaded, 's-1', v1Sig), true)

  // 5. Brand-new AI reply arrives (v2Sig != v1Sig) -> auto 待续读 re-arms cleanly!
  const v2Sig = buildSessionReadingSig({
    transcript: [{ role: 'user', text: 'q1' }, { role: 'assistant', text: 'a1' }, { role: 'user', text: 'q2' }, { role: 'assistant', text: 'a2' }],
    conclusionSig: 'c2',
    lastPreview: '第二版长报告',
    updatedAt: now + 60_000,
  })
  assert.equal(isSessionReadingCompleted(reloaded, 's-1', v2Sig), false)
  const leaveV2 = captureReadingLeaveState(
    map,
    's-1',
    { scrollTop: 300, scrollHeight: 2100, clientHeight: 600 },
    { now: now + 65_000, alreadyCompleted: isSessionReadingCompleted(reloaded, 's-1', v2Sig) },
  )
  assert.equal(leaveV2.mode, 'auto')
  assert.equal(getReadingBookmarkMode(map, 's-1'), 'auto')
})

test('Frontend UI contracts for A+B+C: ChatStage return banner, controller inline approval bar & SMART_READING, and Dark Mode CSS mirror', () => {
  const stageSrc = readFileSync(new URL('../../hub/web/src/components/ChatStage.tsx', import.meta.url), 'utf8')
  const chatRendererSrc = readFileSync(new URL('../../hub/web/src/chat/chat-stage-renderer.js', import.meta.url), 'utf8')
  const chatNavSrc = readFileSync(new URL('../../hub/web/src/chat/chat-reading-and-nav.js', import.meta.url), 'utf8')
  const listSrc = readFileSync(new URL('../../hub/web/src/features/session-list-renderer.js', import.meta.url), 'utf8')
  const actionsSrc = readFileSync(new URL('../../hub/web/src/features/session-actions.js', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('../../hub/web/src/styles/app.css', import.meta.url), 'utf8')

  assert.match(stageSrc, /id="chatReturnBanner"/)
  assert.match(chatRendererSrc, /pickOtherPendingApprovals/)
  assert.match(chatNavSrc, /jumpToApprovalSession/)
  assert.match(chatNavSrc, /returnToInterruptedReading/)
  assert.match(listSrc, /SMART_READING/)
  assert.match(actionsSrc, /toggleReadingTargetSession/)
  assert.match(chatNavSrc, /restoreChatScrollImmediate/)
  assert.match(cssSrc, /:root\[data-theme="dark"\]\s*\.chat-return-banner\.settled/)
  assert.match(cssSrc, /:root:not\(\[data-theme="light"\]\)\s*\.chat-return-banner\.settled/)
  assert.match(cssSrc, /:root:not\(\[data-theme="light"\]\)\s*\.badge-reading\.auto/)
})
