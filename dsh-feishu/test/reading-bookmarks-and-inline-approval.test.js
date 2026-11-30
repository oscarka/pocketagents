import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  READING_BOOKMARKS_STORAGE_KEY,
  loadReadingBookmarks,
  saveReadingBookmarks,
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

test('Frontend UI contracts for A+B+C: ChatStage return banner, controller inline approval bar & SMART_READING, and Dark Mode CSS mirror', () => {
  const stageSrc = readFileSync(new URL('../../hub/web/src/components/ChatStage.tsx', import.meta.url), 'utf8')
  const ctrlSrc = readFileSync(new URL('../../hub/web/src/controller.js', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('../../hub/web/src/styles/app.css', import.meta.url), 'utf8')

  assert.match(stageSrc, /id="chatReturnBanner"/)
  assert.match(ctrlSrc, /pickOtherPendingApprovals/)
  assert.match(ctrlSrc, /jumpToApprovalSession/)
  assert.match(ctrlSrc, /returnToInterruptedReading/)
  assert.match(ctrlSrc, /SMART_READING/)
  assert.match(ctrlSrc, /toggleReadingTargetSession/)
  assert.match(ctrlSrc, /restoreChatScrollImmediate/)
  assert.match(cssSrc, /:root\[data-theme="dark"\]\s*\.chat-return-banner\.settled/)
  assert.match(cssSrc, /:root:not\(\[data-theme="light"\]\)\s*\.chat-return-banner\.settled/)
  assert.match(cssSrc, /:root:not\(\[data-theme="light"\]\)\s*\.badge-reading\.auto/)
})
