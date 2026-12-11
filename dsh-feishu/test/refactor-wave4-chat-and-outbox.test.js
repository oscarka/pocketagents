import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SPEECH_RATES,
  TRIAGE_SPEECH_MSG_IDX,
  createChatSpeechController,
} from '../../hub/web/src/chat/chat-speech-controller.js'
import {
  findHostAntigravityPlugin,
  createAntigravityToolsController,
} from '../../hub/web/src/chat/antigravity-tools-ui.js'
import {
  INFLIGHT_OUTBOX_KEY,
  createOutboxAndDraftsController,
} from '../../hub/web/src/chat/outbox-and-drafts.js'
import { createChatActionsController } from '../../hub/web/src/chat/chat-actions.js'
import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import {
  parseUserMessageAndMedia,
  createChatStageRenderer,
} from '../../hub/web/src/chat/chat-stage-renderer.js'

function createMemStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

test('Wave 4 chat-speech-controller: renders footer, switches mode/rate, and routes cloud TTS cleanly', () => {
  const storage = createMemStorage()
  let spokenText = ''
  let spokenOpts = null
  let stopCalled = 0
  const winStub = {
    speechSynthesis: { getVoices: () => [], cancel() {} },
    SpeechSynthesisUtterance: class { constructor(t) { this.text = t } },
    __dshVoiceByokCanSpeak: () => true,
    __dshVoiceByokSpeak: (txt, onDone, opts) => { spokenText = txt; spokenOpts = opts || null; return onDone },
    __dshVoiceByokStopSpeak: () => { stopCalled += 1 },
  }
  const ctrl = createChatSpeechController({
    getActiveSessionId: () => 's1',
    getLastRenderedAssistantTexts: () => ({ 0: '第一段总结内容。第二段补充说明。' }),
    windowRef: winStub,
    documentRef: null,
    navigatorRef: null,
    storage,
  })

  assert.deepEqual(SPEECH_RATES, [1, 1.25, 1.5, 2, 3])
  assert.equal(TRIAGE_SPEECH_MSG_IDX, -101)
  const idleFooter = ctrl.renderAssistantFooterHtml('s1', 0, '你好世界')
  assert.match(idleFooter, /toggleSpeakAssistantReply\(0\)/)

  ctrl.toggleSpeakAssistantReply(0)
  assert.equal(ctrl.activeSpeechState.playing, true)
  assert.match(spokenText, /第一段总结内容/)
  assert.equal(spokenOpts?.rate, 1)
  const playingFooter = ctrl.renderAssistantFooterHtml('s1', 0, '第一段总结内容。第二段补充说明。')
  assert.match(playingFooter, /stopAssistantSpeech\(\)/)
  assert.match(playingFooter, /cycleAssistantSpeechRate\(0\)/)

  ctrl.cycleAssistantSpeechRate(0)
  assert.equal(ctrl.activeSpeechState.rate, 1.25)
  assert.equal(storage.getItem('dsh_tts_rate'), '1.25')
  assert.equal(spokenOpts?.rate, 1.25)

  ctrl.stopAssistantSpeech()
  assert.equal(ctrl.activeSpeechState.playing, false)
  assert.ok(stopCalled >= 1)
})

test('Wave 4 antigravity-tools-ui: matches plugins by catalog/dir/sidecar and guards revert preview flow', async () => {
  const host = {
    hostId: 'mac-1',
    online: true,
    bridgeState: {
      antigravityPlugins: [
        { dir: 'creator-launch-os', name: 'creator-launch-os', displayName: 'Creator Launch OS', catalogId: 'official/plugin/creator-launch-os', enabled: true },
      ],
    },
  }
  assert.equal(findHostAntigravityPlugin(host, { catalogId: 'official/plugin/creator-launch-os' })?.dir, 'creator-launch-os')
  assert.equal(findHostAntigravityPlugin(host, { sidecarId: 'creator-launch-os/panel' })?.dir, 'creator-launch-os')
  assert.equal(findHostAntigravityPlugin(host, { dir: 'unknown' }), null)

  let openedSheet = ''
  const toasts = []
  const toolsCtrl = createAntigravityToolsController({
    getHubState: () => ({ hosts: [host] }),
    getActiveSessionId: () => 'agy-ide:c1',
    getLastRenderedUserMessages: () => ({
      2: { stepIndex: 4, text: '重构这一层', sessionId: 'agy-ide:c1', hostId: 'mac-1', cwd: '/repo' },
    }),
    findSessionGlobal: () => ({ host, session: { id: 'agy-ide:c1', status: 'idle', cwd: '/repo' } }),
    dispatchHostCommand: async () => ({ ok: true, command: { id: 'cmd-rev-1' } }),
    apiFetch: async () => ({
      json: async () => ({ ready: true, result: { ok: true, files: [{ basename: 'a.js', actionType: 'modify' }] } }),
    }),
    openSheet: id => { openedSheet = id },
    showToast: m => toasts.push(m),
    documentRef: null,
  })

  await toolsCtrl.openAntigravityRevertSheet(2)
  assert.equal(openedSheet, 'revertConfirmSheet')
  assert.equal(toolsCtrl.getActiveRevertState()?.previewFiles?.length, 1)
  assert.equal(toolsCtrl.getActiveRevertState()?.loadingPreview, false)
})

test('Wave 4 outbox-and-drafts: per-session draft/attachment isolation, delivered reconciliation & interrupted outbox recovery', () => {
  const localSt = createMemStorage()
  const sessionSt = createMemStorage()
  const inputEl = { value: '', style: {}, tagName: 'TEXTAREA', scrollHeight: 40 }
  const sessionA = {
    id: 'sess-a',
    hostId: 'mac-1',
    _wireTranscript: [{ role: 'user', text: '已经发出去的消息' }],
    _wireTotalCount: 1,
  }
  const sessionB = {
    id: 'sess-b',
    hostId: 'mac-1',
    _wireTranscript: [],
    _wireTotalCount: 0,
  }
  const toasts = []
  const outbox = createOutboxAndDraftsController({
    getActiveSessionId: () => 'sess-a',
    hasLoadedInitialState: () => true,
    findSessionGlobal: sid => {
      if (sid === 'sess-a') return { session: sessionA, host: { hostId: 'mac-1', pendingCommands: [] } }
      if (sid === 'sess-b') return { session: sessionB, host: { hostId: 'mac-1', pendingCommands: [] } }
      return null
    },
    localStorageRef: localSt,
    sessionStorageRef: sessionSt,
    documentRef: { getElementById: id => (id === 'globalPromptInput' ? inputEl : null), activeElement: null },
    showToast: m => toasts.push(m),
    now: () => 10_000,
  })

  // 1) Draft & attachments isolate per session
  outbox.writeComposerDraftValue('sess-a', 'A 草稿')
  outbox.writeComposerDraftValue('sess-b', 'B 草稿')
  assert.equal(outbox.readComposerDraft('sess-a'), 'A 草稿')
  assert.equal(outbox.readComposerDraft('sess-b'), 'B 草稿')

  const listA = outbox.getAttachmentList('chat', 'sess-a')
  listA.push({ name: 'a.jpg', mimeType: 'image/jpeg', dataBase64: 'AAAA', sizeBytes: 10, previewUrl: 'data:image/jpeg;base64,AAAA' })
  outbox.persistChatAttachmentsDraft('sess-a')
  assert.equal(outbox.getAttachmentList('chat', 'sess-b').length, 0)

  // 2) Reconcile clears delivered draft automatically
  outbox.writeComposerDraftValue('sess-a', '已经发出去的消息', {
    wireSameCount: 0,
    wireTotalCount: 0,
    savedAt: 9000,
    fromErrorRestore: true,
    cmdId: 'cmd-1',
  })
  outbox.reconcileDeliveredComposerDraft(sessionA, { pendingCommands: [] })
  assert.equal(outbox.readComposerDraft('sess-a'), '')

  // 3) Interrupted outbox entry restores text + attachment if NOT delivered on server
  outbox.saveInflightOutboxEntry({
    cmdId: 'cmd-lost-1',
    hostId: 'mac-1',
    sessionId: 'sess-b',
    rawText: '断网未送达消息',
    text: '断网未送达消息',
    baselineSameUserCount: 0,
    baselineTotalCount: 0,
    savedAt: 5000,
    attachments: [{ name: 'shot.jpg', mimeType: 'image/jpeg', dataBase64: 'BBBB', sizeBytes: 12 }],
  })
  outbox.recoverInterruptedOutboxEntries()
  assert.equal(outbox.readComposerDraft('sess-b'), '断网未送达消息')
  assert.equal(outbox.getAttachmentList('chat', 'sess-b').length, 1)
  assert.deepEqual(JSON.parse(sessionSt.getItem(INFLIGHT_OUTBOX_KEY)), {})
  assert.ok(toasts.some(t => t.includes('自动恢复')))
})

test('Wave 4 chat-actions + reading-nav + stage-renderer: parses mobile uploads, handles question drafts, and tracks approval return', async () => {
  const parsed = parseUserMessageAndMedia({
    text: '<USER_REQUEST>帮我看图\n\n[手机端上传图片附件 (1 张) — 已保存至本机]:\n- 📎 手机上传图片 1 (IMG_1.jpg): /repo/.dsh-uploads/IMG_1.jpg (备用路径: /backup/IMG_1.jpg)</USER_REQUEST>',
  })
  assert.equal(parsed.text, '帮我看图')
  assert.equal(parsed.mediaItems.length, 1)
  assert.equal(parsed.mediaItems[0].primaryPath, '/repo/.dsh-uploads/IMG_1.jpg')
  assert.equal(parsed.mediaItems[0].backupPath, '/backup/IMG_1.jpg')

  const dispatched = []
  let settledTarget = ''
  const winStub = {}
  const actions = createChatActionsController({
    getActiveSessionId: () => 's1',
    findSessionGlobal: () => ({
      session: {
        id: 's1',
        hostId: 'mac-1',
        approvalObj: {
          code: 'Q-1',
          kind: 'question',
          questions: [{ id: 'q_1', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }],
        },
      },
      host: { hostId: 'mac-1' },
    }),
    dispatchHostCommand: async (hostId, payload) => {
      dispatched.push({ hostId, payload })
      return { ok: true }
    },
    markApprovalReturnSettledAndRender: sid => { settledTarget = sid },
    windowRef: winStub,
    documentRef: null,
  })

  actions.toggleDshQuestionOption('Q-1', 'q_1', 'A', true)
  actions.toggleDshQuestionOption('Q-1', 'q_1', 'B', true)
  actions.onDshQuestionCustomInput('Q-1', 'q_1', '补充意见')
  await actions.submitDshQuestionAnswers('mac-1', 'Q-1', 's1')
  assert.equal(dispatched.length, 1)
  assert.deepEqual(dispatched[0].payload.answers.q_1, ['A', 'B', '补充意见'])
  assert.equal(settledTarget, 's1')

  // Reading-nav + stage renderer instantiate cleanly without DOM
  let curSid = ''
  const nav = createChatReadingAndNavController({
    isDemoMode: true,
    getActiveSessionId: () => curSid,
    setActiveSession: sid => { curSid = sid },
    findSessionGlobal: sid => ({
      host: { hostId: 'mac-1', online: true },
      session: { id: sid, hostId: 'mac-1', title: 'Test', project: 'proj', status: 'idle', transcript: [] },
    }),
    documentRef: null,
    windowRef: null,
  })
  nav.openChat('s-demo')
  assert.equal(curSid, 's-demo')

  const renderer = createChatStageRenderer({
    getActiveSessionId: () => 's-demo',
    documentRef: null,
    windowRef: null,
  })
  assert.deepEqual(renderer.getLastRenderedAssistantTexts(), {})
})
