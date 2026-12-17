import test from 'node:test'
import assert from 'node:assert/strict'

import { createChatActionsController } from '../../hub/web/src/chat/chat-actions.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { createTriageDeckController } from '../../hub/web/src/triage-deck.js'

function makeClassList(initial = []) {
  const set = new Set(initial)
  return {
    add: (...cs) => cs.forEach(c => set.add(c)),
    remove: (...cs) => cs.forEach(c => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) set.delete(c)
        else set.add(c)
      } else if (force) set.add(c)
      else set.delete(c)
    },
    contains: c => set.has(c),
  }
}

test('Single-select dsh-question-card: typing custom answer overrides default option 1, switching back works, and IME DOM fallback is honored', async () => {
  const winStub = {}
  const dispatched = []
  const questionSpec = {
    id: 'q_1',
    multiSelect: false,
    question: '请选择方案',
    options: [
      { label: '方案 A (推荐)' },
      { label: '方案 B' },
    ],
  }

  // Minimal DOM mock for question card
  const optCheckA = { textContent: '◉' }
  const optCheckB = { textContent: '○' }
  const optBtnA = {
    classList: makeClassList(['dsh-question-opt', 'selected']),
    getAttribute: k => (k === 'data-opt-label' ? '方案 A (推荐)' : 'q_1'),
    querySelector: sel => (sel === '.dsh-question-opt-check' ? optCheckA : null),
  }
  const optBtnB = {
    classList: makeClassList(['dsh-question-opt']),
    getAttribute: k => (k === 'data-opt-label' ? '方案 B' : 'q_1'),
    querySelector: sel => (sel === '.dsh-question-opt-check' ? optCheckB : null),
  }
  const customCheck = { textContent: '○' }
  const customWrap = {
    classList: makeClassList(['dsh-question-custom-wrap']),
    querySelector: sel => (sel === '.dsh-question-custom-check' ? customCheck : null),
  }
  const customInput = { value: '' }
  const cardEl = {
    querySelectorAll: sel => (sel.includes('.dsh-question-opt') ? [optBtnA, optBtnB] : []),
    querySelector: sel => {
      if (sel.includes('.dsh-question-custom-wrap')) return customWrap
      if (sel.includes('.dsh-question-custom-input')) return customInput
      return null
    },
  }

  const actions = createChatActionsController({
    getActiveSessionId: () => 's1',
    findSessionGlobal: () => ({
      session: {
        id: 's1',
        hostId: 'mac-1',
        approvalObj: { code: 'Q-SINGLE', kind: 'question', questions: [questionSpec] },
      },
      host: { hostId: 'mac-1' },
    }),
    dispatchHostCommand: async (hostId, payload) => {
      dispatched.push({ hostId, payload })
      return { ok: true }
    },
    windowRef: winStub,
    documentRef: {
      querySelector: sel => (sel.includes('Q-SINGLE') ? cardEl : null),
    },
  })

  // 1) Typing custom answer immediately deselects default Option A and highlights custom row
  customInput.value = '直接用方案 C，先别上线'
  actions.onDshQuestionCustomInput('Q-SINGLE', 'q_1', customInput.value, false)
  assert.equal(optBtnA.classList.contains('selected'), false, 'default option A must deselect when user types custom text')
  assert.equal(optCheckA.textContent, '○')
  assert.equal(customWrap.classList.contains('is-active'), true, 'custom row highlights as active')
  assert.equal(customCheck.textContent, '◉')

  await actions.submitDshQuestionAnswers('mac-1', 'Q-SINGLE', 's1')
  assert.equal(dispatched.length, 1)
  assert.equal(dispatched[0].payload.answers.q_1, '直接用方案 C，先别上线', 'MUST send user custom text, NEVER default option A')

  // 2) Switching back to preset Option B overrides custom text cleanly
  actions.toggleDshQuestionOption('Q-SINGLE', 'q_1', '方案 B', false)
  assert.equal(optBtnB.classList.contains('selected'), true)
  assert.equal(customWrap.classList.contains('is-active'), false)
  await actions.submitDshQuestionAnswers('mac-1', 'Q-SINGLE', 's1')
  assert.equal(dispatched[1].payload.answers.q_1, '方案 B')

  // 3) Focusing back into non-empty custom input re-activates custom answer
  actions.onDshQuestionCustomInput('Q-SINGLE', 'q_1', customInput.value, false, true)
  assert.equal(optBtnB.classList.contains('selected'), false)
  assert.equal(customWrap.classList.contains('is-active'), true)

  // 4) IME fallback: user typed directly into DOM input without triggering oninput
  delete winStub.__dshQuestionDrafts['Q-SINGLE']
  customInput.value = '输入法未触发oninput的文字'
  await actions.submitDshQuestionAnswers('mac-1', 'Q-SINGLE', 's1')
  assert.equal(dispatched[2].payload.answers.q_1, '输入法未触发oninput的文字', 'live DOM value fallback catches unflushed IME text')

  // 5) Clearing custom input restores default option A cleanly
  customInput.value = ''
  actions.onDshQuestionCustomInput('Q-SINGLE', 'q_1', '', false)
  assert.equal(optBtnA.classList.contains('selected'), true)
  assert.equal(customWrap.classList.contains('is-active'), false)
})

test('Multi-select dsh-question-card preserves combined selections + custom note and pure-custom submission', async () => {
  const winStub = {}
  const dispatched = []
  const actions = createChatActionsController({
    getActiveSessionId: () => 's2',
    findSessionGlobal: () => ({
      session: {
        id: 's2',
        hostId: 'mac-1',
        approvalObj: {
          code: 'Q-MULTI',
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
    windowRef: winStub,
    documentRef: null,
  })

  // Pure custom without checking presets
  actions.onDshQuestionCustomInput('Q-MULTI', 'q_1', '只要自定义项', true)
  await actions.submitDshQuestionAnswers('mac-1', 'Q-MULTI', 's2')
  assert.deepEqual(dispatched[0].payload.answers.q_1, ['只要自定义项'])

  // Checking presets + keeping custom note
  actions.toggleDshQuestionOption('Q-MULTI', 'q_1', 'A', true)
  await actions.submitDshQuestionAnswers('mac-1', 'Q-MULTI', 's2')
  assert.deepEqual(dispatched[1].payload.answers.q_1, ['A', '只要自定义项'])
})

test('Antigravity approval card auto-expands inline deny reason input and dispatches deny + follow-up instructions', async () => {
  const winStub = {}
  const dispatched = []
  const sentPrompts = []
  let failNextDispatch = false

  const opt1 = { classList: makeClassList(['agy-approval-opt', 'selected']), dataset: { optIdx: '1', isDeny: '0' } }
  const opt4 = { classList: makeClassList(['agy-approval-opt']), dataset: { optIdx: '4', isDeny: '1' } }
  const reasonTa = { value: '', focused: false, focus() { this.focused = true } }
  const reasonWrap = {
    classList: makeClassList(['agy-deny-reason-wrap']),
    querySelector: sel => (sel === '.agy-deny-reason-input' ? reasonTa : null),
  }
  const submitBtn = { disabled: false, innerHTML: 'Submit <span>↵</span>' }
  const cardEl = {
    getAttribute: k => (k === 'data-approval-code' ? 'AGY-42' : null),
    querySelectorAll: sel => (sel === '.agy-approval-opt' ? [opt1, opt4] : []),
    querySelector: sel => {
      if (sel === '.agy-approval-opt.selected') return [opt1, opt4].find(o => o.classList.contains('selected')) || null
      if (sel === '.agy-approval-opt[data-is-deny="1"]') return opt4
      if (sel === '.agy-approval-opt[data-opt-idx="4"]') return opt4
      if (sel === '.agy-approval-opt[data-opt-idx="1"]') return opt1
      if (sel === '.agy-deny-reason-wrap') return reasonWrap
      if (sel === '.agy-deny-reason-input') return reasonTa
      if (sel === '.agy-btn-submit') return submitBtn
      return null
    },
  }
  const sessionObj = { id: 'agy-ide:c1', hostId: 'mac-1', status: 'approval', cwd: '/repo' }
  const actions = createChatActionsController({
    getActiveSessionId: () => sessionObj.id,
    findSessionGlobal: () => ({ session: sessionObj, host: { hostId: 'mac-1' } }),
    dispatchHostCommand: async (hostId, payload) => {
      dispatched.push({ hostId, payload })
      if (failNextDispatch) return { ok: false, error: 'offline' }
      return { ok: true }
    },
    sendPromptToSession: async (sess, text) => {
      sentPrompts.push({ sid: sess.id, text })
    },
    windowRef: winStub,
    documentRef: {
      documentElement: { getAttribute: () => 'zh-CN' },
      querySelector: sel => (sel.includes('agy-approval-card') ? cardEl : null),
    },
  })

  // 1) Selecting option 4 auto-expands deny-reason textarea & updates submit button
  actions.selectAgyApprovalOption(4, 'AGY-42')
  assert.equal(opt4.classList.contains('selected'), true)
  assert.equal(opt1.classList.contains('selected'), false)
  assert.equal(reasonWrap.classList.contains('show'), true, 'selecting deny option expands inline input box')
  assert.match(submitBtn.innerHTML, /拒绝执行/)

  // 2) Typing reason updates submit button label to 拒绝并发送
  reasonTa.value = '别删表，改成只读查询'
  actions.onAgyApprovalReasonInput('AGY-42', reasonTa.value)
  assert.match(submitBtn.innerHTML, /拒绝并发送/)

  // 3) Switching back to option 1 collapses box and restores Submit
  actions.selectAgyApprovalOption(1, 'AGY-42')
  assert.equal(reasonWrap.classList.contains('show'), false)
  assert.equal(submitBtn.innerHTML, 'Submit <span>↵</span>')

  // 4) Switching back to option 4 and submitting sends deny + custom instructions!
  actions.selectAgyApprovalOption(4, 'AGY-42')
  await actions.submitAgyApproval('mac-1', 'AGY-42', 'agy-ide:c1')
  assert.equal(dispatched.length, 1)
  assert.equal(dispatched[0].payload.allow, false)
  assert.equal(dispatched[0].payload.optionIndex, 4)
  assert.deepEqual(sentPrompts, [{ sid: 'agy-ide:c1', text: '别删表，改成只读查询' }])

  // 5) Failed deny does NOT send follow-up prompt
  failNextDispatch = true
  reasonTa.value = '不应发送'
  actions.onAgyApprovalReasonInput('AGY-42', reasonTa.value)
  await actions.submitAgyApproval('mac-1', 'AGY-42', 'agy-ide:c1')
  assert.equal(sentPrompts.length, 1, 'follow-up prompt must not fire if deny dispatch failed')

  // 6) Renderer preserves open deny-reason box & typed value across re-renders
  const chatBox = { dataset: {}, innerHTML: '', scrollTop: 0, scrollHeight: 800, clientHeight: 600, querySelectorAll: () => [] }
  const renderer = createChatStageRenderer({
    getHubState: () => ({ hosts: [{ hostId: 'mac-1', online: true, activelyConnected: true, lastSeen: Date.now() }] }),
    getActiveSessionId: () => 'agy-ide:c1',
    getLangPref: () => 'zh',
    getAgyApprovalDraft: code => actions.getAgyApprovalDraft(code),
    findSessionGlobal: () => ({
      host: { hostId: 'mac-1', online: true, activelyConnected: true, lastSeen: Date.now() },
      session: {
        ...sessionObj,
        title: 'Test',
        project: 'demo',
        transcript: [{ role: 'user', text: '跑脚本' }],
        approvalObj: {
          code: 'AGY-42',
          harness: 'antigravity-ide',
          toolName: 'run_command',
          commandLine: 'rm -rf tmp',
          options: [
            { index: 1, label: 'Yes, allow this time' },
            { index: 4, label: 'No (tell the agent what to do instead)' },
          ],
        },
      },
    }),
    documentRef: {
      body: { classList: makeClassList() },
      getElementById: id => (id === 'chatMessages' ? chatBox : null),
    },
    windowRef: winStub,
  })
  renderer.renderActiveChatStage()
  assert.ok(chatBox.innerHTML.includes('agy-deny-reason-wrap show'), 're-render keeps deny box expanded when option 4 is selected')
  assert.ok(chatBox.innerHTML.includes('不应发送'), 're-render preserves typed deny instructions')
  assert.ok(chatBox.innerHTML.includes('拒绝并发送'), 're-render preserves 拒绝并发送 button label')
})

test('Triage Deck: typing or focusing custom textarea auto-activates custom selection over default option 0', () => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const win = {}
  const optEl0 = {
    classList: makeClassList(['dsh-triage-opt', 'sel-blue']),
    querySelector: () => ({ textContent: '✓' }),
  }
  const cDot = { textContent: '' }
  const cBox = {
    classList: makeClassList(['dsh-triage-custom']),
    querySelector: () => cDot,
  }
  const fgCard = {
    querySelectorAll: sel => (sel === '.dsh-triage-opt' ? [optEl0] : []),
  }
  const btn = { className: '', innerHTML: '' }
  globalThis.window = win
  globalThis.document = {
    getElementById: id => {
      if (id === 'triageFgCard') return fgCard
      if (id === 'triageCustomBox') return cBox
      if (id === 'triageConfirmBtn') return btn
      return null
    },
  }

  try {
    const sess = {
      id: 'agy-ide:t1',
      hostId: 'mac-1',
      hostName: 'Mac',
      hostOnline: true,
      status: 'approval',
      title: '选择部署方案',
      project: 'demo',
      approvalObj: {
        code: 'Q-TRIAGE',
        kind: 'question',
        questions: [{
          id: 'q_1',
          multiSelect: false,
          question: '选哪个？',
          options: [{ label: '默认项 A' }, { label: '备选项 B' }],
        }],
      },
      transcript: [{ role: 'user', text: '上线吧' }],
    }
    const ctrl = createTriageDeckController({
      getSessions: () => [sess],
      getLang: () => 'zh',
    })
    assert.ok(ctrl)
    // User focuses/types directly into custom textarea while option 0 was default-selected
    win.triageUpdateCustomText('改用我自定义的方案', false)
    assert.equal(optEl0.classList.contains('sel-blue'), false, 'default option 0 unhighlights immediately')
    assert.equal(cBox.classList.contains('sel'), true, 'custom box highlights as selected')
    assert.equal(cDot.textContent, '✓')
  } finally {
    globalThis.window = prevWin
    globalThis.document = prevDoc
  }
})
