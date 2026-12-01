// Intelligent "Chief-of-Staff" Voice Briefing Coordinator & Bilingual Triage Parser.
// Pure ESM (zero Node-only imports) so both the Hub server (`hub/*.js`) and the Vite Web UI
// share one single source of truth for:
//   1. Serial briefing lock (never overlap / never interrupt while busy, drafting, or in PIN check)
//   2. Real-time self-cleaning (`reconcile`) when approvals are manually resolved or chats read
//   3. Interrupted-item preservation (never silently dropped; carried into post-busy triage)
//   4. Polite post-busy / multi-item triage ("有 X 条待审批、Y 条新结论，先听哪个？")
//   5. Deterministic 0ms bilingual (ZH / EN) triage decision parsing

export function normalizeVoiceLang(langHint = '', sampleText = '') {
  const text = String(sampleText || '').trim()
  if (text) {
    const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(text)
    if (hasCjk) return 'zh'
    const asciiLetters = (text.match(/[A-Za-z]/g) || []).length
    // Pure English utterance (excluding short brand tokens like "OK" when hint is explicit zh)
    if (asciiLetters >= 4 && !/^(?:ok|okay|air|mini|codex|claude|dsh)$/i.test(text)) {
      return 'en'
    }
  }
  const hint = String(langHint || '').trim().toLowerCase()
  if (hint === 'en' || hint.startsWith('en-') || hint.startsWith('en_')) return 'en'
  if (hint === 'zh' || hint.startsWith('zh-') || hint.startsWith('zh_')) return 'zh'
  return 'zh'
}

const EN_ORDINAL_MAP = {
  first: 1,
  one: 1,
  second: 2,
  two: 2,
  third: 3,
  three: 3,
  fourth: 4,
  four: 4,
  fifth: 5,
  five: 5,
}

const ZH_ORDINAL_MAP = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
}

/**
 * Deterministic 0ms bilingual parser for post-busy / multi-item briefing triage replies.
 * Returns `{ kind: 'approvals_first' | 'completed_first' | 'continue_all' | 'defer' | 'pick_index', index?: number }`
 * or `null` if the user spoke an unrelated command (e.g. creating a task or checking another host).
 */
export function parseTriageDecision(utter = '', langHint = '') {
  const raw = String(utter || '').trim()
  if (!raw || raw.length > 60) return null
  const lower = raw.toLowerCase()
  const compactZh = raw.replace(/[，,。！!？?~～\s]+/g, '')

  // Guard: never hijack explicit new-task / prompt / approval execution / host-query commands
  if (
    /(?:新建|创建|发给|告诉它|帮我查|查看|修改|删除|重命名|切换模型|放行|批准|同意|允许|拒绝|驳回|确认码)/i.test(compactZh)
    || /\b(?:create\s+(?:a\s+)?(?:new\s+)?task|new\s+task|start\s+(?:a\s+)?task|tell\s+it|approve|reject|deny|delete|rename|switch\s+model|what(?:'s| is)\s+running)\b/i.test(lower)
  ) {
    return null
  }

  // 1. Defer / Still busy ("稍后", "等会儿", "还在忙", "later", "not now", "busy")
  if (
    /^(?:稍后|稍后再说|稍后再播|等会|等会儿|等一下|一会再说|一会儿再说|待会|待会儿|先别|先别播|先别念|先不用|不用了|先不听|不听|不听了|先放着|先收着|我还在忙|还在忙|忙着呢|现在不方便|不方便|先暂停|暂停|算了|不要)[吧啊呀啦呢哦]*$/.test(compactZh)
    || /^(?:later|maybe later|not now|hold on|wait|wait a bit|i(?:'m| am)?\s*(?:still\s+)?busy|busy|pause|skip for now|defer|no|nope|not yet|remind me later)[.!?\s]*$/i.test(lower)
  ) {
    return { kind: 'defer' }
  }

  // 2. Approvals first ("先听审批", "审批优先", "approvals first")
  if (
    /^(?:先听|先说|先播|先看|先处理|先念|听|说|播)?(?:待)?审批(?:优先|吧|好了|先)?[吧啊呀啦呢哦]*$/.test(compactZh)
    || /^(?:approvals?\s*first|start\s+with\s+approvals?|hear\s+approvals?|do\s+approvals?|pending\s+approvals?|approvals?\s*please|approvals?)[.!?\s]*$/i.test(lower)
  ) {
    return { kind: 'approvals_first' }
  }

  // 3. Completed results / conclusions first ("先听结论", "结果优先", "results first")
  if (
    /^(?:先听|先说|先播|先看|先念|听|说|播)?(?:任务)?(?:结论|结果|完成|已完成|总结|摘要)(?:优先|吧|好了|先)?[吧啊呀啦呢哦]*$/.test(compactZh)
    || /^(?:(?:results?|conclusions?|completed|summaries?)\s*first|start\s+with\s+(?:results?|conclusions?|completed)|hear\s+(?:results?|conclusions?)|(?:results?|conclusions?|completed)\s*please|results?|conclusions?)[.!?\s]*$/i.test(lower)
  ) {
    return { kind: 'completed_first' }
  }

  // 4. Pick specific item by index ("听第2条", "先听第一个", "number 2", "second one")
  const zhPick = /^(?:先听|听|播|说|看)?(?:第)?([1-5一二两三四五])(?:条|个|号|项)[吧啊呀啦呢哦]*$/.exec(compactZh)
  if (zhPick) {
    const idx = /^\d$/.test(zhPick[1]) ? Number(zhPick[1]) : (ZH_ORDINAL_MAP[zhPick[1]] || 0)
    if (idx >= 1 && idx <= 5) {
      return { kind: 'pick_index', index: idx }
    }
  }
  const enPick = /^(?:play\s+|hear\s+|read\s+|start\s+with\s+)?(?:number\s+|item\s+|#)?([1-5]|first|second|third|fourth|fifth)(?:\s+one)?[.!?\s]*$/i.exec(lower)
  if (enPick) {
    const token = enPick[1].toLowerCase()
    const idx = /^\d$/.test(token) ? Number(token) : (EN_ORDINAL_MAP[token] || 0)
    if (idx >= 1 && idx <= 5) {
      return { kind: 'pick_index', index: idx }
    }
  }

  // 5. Continue / Yes / All ("继续", "可以", "好的", "全部播报", "continue", "yes", "go ahead")
  if (
    /^(?:嗯|哦)?(?:继续|继续吧|继续播|继续播报|继续念|接着播|接着念|开始|开始吧|开始播|可以|可以继续|可以听|方便|方便了|有空了|不忙了|我不忙了|忙完了|没事了|行|好的|好|说吧|念吧|播吧|全部|全部继续|全部播报|都听|都播|一起听|按顺序|按顺序播)[吧啊呀啦呢哦]*$/.test(compactZh)
    || /^(?:yes|yeah|yep|sure|ok|okay|continue|go\s+ahead|go\s+on|resume|play\s+all|read\s+all|all\s+of\s+them|all|start|ready|i(?:'m| am)\s+(?:free|ready|done)|free\s+now)[.!?\s]*$/i.test(lower)
  ) {
    return { kind: 'continue_all' }
  }

  // Touch langHint to keep signature cleanly extensible
  void langHint
  return null
}

/**
 * Format a crisp, natural 1-2 sentence secretary check-in prompt in Chinese or English.
 */
export function formatTriagePrompt({
  approvalCount = 0,
  completedCount = 0,
  hasInterrupted = false,
  afterCategoryDone = '', // '' | 'approval' | 'completed'
  lang = 'zh',
} = {}) {
  const isEn = normalizeVoiceLang(lang) === 'en'
  const a = Math.max(0, Number(approvalCount) || 0)
  const c = Math.max(0, Number(completedCount) || 0)
  const total = a + c
  if (total === 0) return ''

  if (afterCategoryDone === 'approval' && c > 0) {
    if (isEn) {
      return `Approvals are all done. You still have ${c} completed result${c > 1 ? 's' : ''} — want to hear ${c > 1 ? 'them' : 'it'} now, or later?`
    }
    return `待审批都处理完了，还有 ${c} 条任务新结论，现在听还是稍后？`
  }

  if (afterCategoryDone === 'completed' && a > 0) {
    if (isEn) {
      return `Results are all done. You still have ${a} pending approval${a > 1 ? 's' : ''} — ready to review ${a > 1 ? 'them' : 'it'} now, or later?`
    }
    return `新结论都播完了，还有 ${a} 条待审批，现在处理还是稍后？`
  }

  if (a > 0 && c > 0) {
    if (isEn) {
      const prefix = hasInterrupted ? 'The interrupted item is still waiting. ' : ''
      return `Are you free now? ${prefix}You have ${a} pending approval${a > 1 ? 's' : ''} and ${c} completed result${c > 1 ? 's' : ''}. Want approvals first, results first, or later?`
    }
    const prefix = hasInterrupted ? '刚才没说完那条还在，目前共攒了' : '刚攒了'
    return `现在方便听播报吗？${prefix} ${a} 条待审批、${c} 条新结论。先听审批、先听结论，还是稍后再说？`
  }

  if (a > 0) {
    if (isEn) {
      if (a === 1 && hasInterrupted) {
        return 'Are you free now? Your interrupted approval is still pending. Continue now, or later?'
      }
      return `Are you free now? You have ${a} pending approval${a > 1 ? 's' : ''}. Should I continue now or wait until later?`
    }
    if (a === 1 && hasInterrupted) {
      return '现在有空了吗？刚才那条待审批还没决定，现在继续听还是稍后？'
    }
    return `现在方便听吗？目前有 ${a} 条待审批，现在继续播报还是稍后？`
  }

  // c > 0 only
  if (isEn) {
    if (c === 1 && hasInterrupted) {
      return 'Are you free now? Your interrupted task summary is still waiting. Continue now, or later?'
    }
    return `Are you free now? You have ${c} completed task result${c > 1 ? 's' : ''}. Should I read ${c > 1 ? 'them' : 'it'} now or later?`
  }
  if (c === 1 && hasInterrupted) {
    return '现在有空了吗？刚才那条任务结论还没说完，现在继续听还是稍后？'
  }
  return `现在方便听吗？有 ${c} 条任务出了新结论，现在播报还是稍后？`
}

function approvalIdentityKey(item) {
  if (!item || item.kind !== 'approval') return ''
  const host = String(item.hostId || '').trim()
  const code = String(item.code || '').trim().toUpperCase()
  return host && code ? `${host}:${code}` : String(item.key || '')
}

function completedAgentKey(item) {
  if (!item || item.kind !== 'completed') return ''
  const host = String(item.hostId || '').trim()
  const agent = String(item.agentId || '').trim()
  return host && agent ? `${host}:${agent}` : ''
}

export class VoiceBriefingCoordinator {
  constructor({ maxInbox = 20, now = () => Date.now() } = {}) {
    this.maxInbox = Math.max(4, Number(maxInbox) || 20)
    this.now = now
    this.mode = 'idle' // 'idle' | 'speaking' | 'busy_deferred' | 'awaiting_triage' | 'paused'
    this.inbox = []
    this.activeItem = null
    this.drainApproved = false
    this.drainCategoryOnly = '' // '' | 'approval' | 'completed'
    this.hadBusyInterruption = false
    this.triageSignature = ''
    this.lastTriagePrompt = ''
    this.lastTriageAskedAt = 0
  }

  clear() {
    this.mode = 'idle'
    this.inbox = []
    this.activeItem = null
    this.drainApproved = false
    this.drainCategoryOnly = ''
    this.hadBusyInterruption = false
    this.triageSignature = ''
    this.lastTriagePrompt = ''
    this.lastTriageAskedAt = 0
  }

  _normalizeItem(raw = {}) {
    const kind = raw.kind === 'completed' ? 'completed' : 'approval'
    const hostId = String(raw.hostId || '').trim()
    const code = String(raw.code || '').trim().toUpperCase()
    const agentId = String(raw.agentId || '').trim()
    const key = String(raw.key || (kind === 'approval' ? `${hostId}:${code}` : `${hostId}:${agentId}:${raw.conclusionAt || this.now()}`)).trim()
    return {
      id: String(raw.id || `qi_${this.now()}_${Math.random().toString(36).slice(2, 6)}`),
      kind,
      key,
      hostId,
      hostName: String(raw.hostName || hostId || '').trim(),
      code,
      agentId,
      title: String(raw.title || code || '').trim(),
      conclusionAt: Number(raw.conclusionAt) || 0,
      interrupted: Boolean(raw.interrupted),
      createdAt: Number(raw.createdAt) || this.now(),
      ...(raw.spokenText ? { spokenText: String(raw.spokenText) } : {}),
      ...(Array.isArray(raw.spokenChunks) ? { spokenChunks: raw.spokenChunks } : {}),
    }
  }

  _trimInbox() {
    while (this.inbox.length > this.maxInbox) {
      // Drop oldest non-interrupted completed item first; preserve approvals
      const dropIdx = this.inbox.findIndex(it => it.kind === 'completed' && !it.interrupted)
      if (dropIdx >= 0) {
        this.inbox.splice(dropIdx, 1)
      } else {
        this.inbox.shift()
      }
    }
  }

  enqueue(rawItem, { isUserBusy = false } = {}) {
    const item = this._normalizeItem(rawItem)
    if (!item.key) return { added: false, item: null }

    // Deduplicate against currently speaking item
    if (this.activeItem) {
      if (this.activeItem.key === item.key) return { added: false, item: this.activeItem }
      if (item.kind === 'approval' && approvalIdentityKey(this.activeItem) === approvalIdentityKey(item)) {
        return { added: false, item: this.activeItem }
      }
    }

    // Deduplicate against existing inbox items
    const existingIdx = this.inbox.findIndex(it => {
      if (it.key === item.key) return true
      if (item.kind === 'approval' && it.kind === 'approval') {
        return approvalIdentityKey(it) === approvalIdentityKey(item)
      }
      if (item.kind === 'completed' && it.kind === 'completed') {
        const ak = completedAgentKey(item)
        return Boolean(ak && completedAgentKey(it) === ak)
      }
      return false
    })

    if (existingIdx >= 0) {
      const prev = this.inbox[existingIdx]
      // For completed tasks with a newer conclusion, refresh title/key/timestamp in place
      if (item.kind === 'completed' && item.key !== prev.key) {
        this.inbox[existingIdx] = {
          ...prev,
          key: item.key,
          title: item.title || prev.title,
          conclusionAt: item.conclusionAt || prev.conclusionAt,
          createdAt: item.createdAt,
          spokenText: undefined,
          spokenChunks: undefined,
        }
        return { added: true, updated: true, item: this.inbox[existingIdx] }
      }
      return { added: false, item: prev }
    }

    // Insert approvals ahead of completed items by default while preserving FIFO within each category
    if (item.kind === 'approval') {
      const firstCompleted = this.inbox.findIndex(it => it.kind !== 'approval')
      if (firstCompleted >= 0) this.inbox.splice(firstCompleted, 0, item)
      else this.inbox.push(item)
    } else {
      this.inbox.push(item)
    }

    this._trimInbox()

    if (isUserBusy) {
      this.hadBusyInterruption = true
      if (this.mode === 'idle' || this.mode === 'awaiting_triage') {
        this.mode = 'busy_deferred'
        this.triageSignature = ''
      }
    }

    return { added: true, item }
  }

  markUserBusy() {
    this.hadBusyInterruption = true
    this.drainApproved = false
    if (this.mode === 'awaiting_triage') {
      this.mode = 'busy_deferred'
      this.triageSignature = ''
    }
  }

  markSpeaking(item) {
    this.activeItem = item || null
    this.mode = 'speaking'
  }

  finishSpeaking(itemId = '') {
    if (!itemId || !this.activeItem || this.activeItem.id === itemId) {
      this.activeItem = null
    }
    if (this.mode === 'speaking') {
      this.mode = 'idle'
    }
  }

  /**
   * Called when a briefing is interrupted mid-playback without the user resolving it
   * (e.g. user barges in to create a task, ask a question, or tap Stop).
   * Preserves the interrupted item at the front of the inbox so nothing is ever lost.
   */
  markInterruptedUnresolved(rawItem = null, { byStopOnly = false } = {}) {
    const item = rawItem || this.activeItem
    this.activeItem = null
    if (item) {
      const normalized = this._normalizeItem({ ...item, interrupted: true })
      const dupIdx = this.inbox.findIndex(it =>
        it.key === normalized.key
        || (normalized.kind === 'approval' && approvalIdentityKey(it) === approvalIdentityKey(normalized))
        || (normalized.kind === 'completed' && completedAgentKey(normalized) && completedAgentKey(it) === completedAgentKey(normalized)),
      )
      if (dupIdx >= 0) {
        this.inbox.splice(dupIdx, 1)
      }
      this.inbox.unshift(normalized)
      this._trimInbox()
    }
    this.drainApproved = false
    this.drainCategoryOnly = ''
    this.triageSignature = ''
    if (byStopOnly) {
      this.mode = 'paused'
    } else {
      this.hadBusyInterruption = true
      this.mode = 'busy_deferred'
    }
  }

  /**
   * Real-time self-cleaning: purges approvals that were manually resolved on phone/PC
   * and completed conclusions that were manually opened/read or resumed running.
   */
  reconcile({
    activeApprovalKeys = null, // Set<`${hostId}:${CODE}`> | null
    handledApprovalKeys = null, // Set<`${hostId}:${CODE}`> | null
    readSessionIds = null, // Set<agentId | `${hostId}:${agentId}`> | null
    readSessionTimestamps = null, // Map<agentId, number> | Record<string, number> | null
    runningSessionKeys = null, // Set<`${hostId}:${agentId}`> | null
  } = {}) {
    const isStale = it => {
      if (!it) return true
      if (it.kind === 'approval') {
        const ak = approvalIdentityKey(it)
        if (handledApprovalKeys && ak && handledApprovalKeys.has(ak)) return true
        if (activeApprovalKeys && ak && !activeApprovalKeys.has(ak)) return true
        return false
      }
      if (it.kind === 'completed') {
        const agentKey = completedAgentKey(it)
        if (runningSessionKeys && agentKey && runningSessionKeys.has(agentKey)) return true
        if (readSessionIds) {
          if (it.agentId && readSessionIds.has(it.agentId)) return true
          if (agentKey && readSessionIds.has(agentKey)) return true
        }
        if (readSessionTimestamps && it.agentId) {
          const readTs = readSessionTimestamps instanceof Map
            ? Number(readSessionTimestamps.get(it.agentId) || 0)
            : Number(readSessionTimestamps[it.agentId] || 0)
          const itemTs = Number(it.conclusionAt) > 0 ? Number(it.conclusionAt) : Number(it.createdAt || 0)
          if (readTs > 0 && itemTs > 0 && readTs >= itemTs) return true
        }
      }
      return false
    }

    const removed = []
    const kept = []
    for (const it of this.inbox) {
      if (isStale(it)) removed.push(it)
      else kept.push(it)
    }
    this.inbox = kept

    const activeItemStale = Boolean(this.activeItem && isStale(this.activeItem))

    if (this.inbox.length === 0) {
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.hadBusyInterruption = false
      this.triageSignature = ''
      if (this.mode === 'awaiting_triage' || this.mode === 'busy_deferred') {
        this.mode = 'idle'
      }
    } else if (removed.length > 0 && this.mode === 'awaiting_triage') {
      // Counts changed while awaiting triage -> refresh signature if user re-checks
      this.triageSignature = ''
    }

    return {
      removed,
      remainingCount: this.inbox.length,
      activeItemStale,
    }
  }

  _getCounts() {
    let approvals = 0
    let completed = 0
    let hasInterrupted = false
    for (const it of this.inbox) {
      if (it.kind === 'approval') approvals += 1
      else completed += 1
      if (it.interrupted) hasInterrupted = true
    }
    return {
      approvals,
      completed,
      total: this.inbox.length,
      hasInterrupted,
    }
  }

  /**
   * Decide the next safe action right now:
   * - `{ action: 'wait', reason }` if busy, speaking, paused, or already awaiting triage
   * - `{ action: 'idle' }` if inbox is empty
   * - `{ action: 'speak_item', item }` if smooth single idle arrival OR draining user-approved queue
   * - `{ action: 'ask_triage', spokenReply, counts, afterCategoryDone }` if user just returned from
   *   busy/interruption, OR >= 2 items accumulated, OR chosen category finished with other items left.
   */
  decideNextAction({ isUserBusy = false, lang = 'zh' } = {}) {
    if (isUserBusy) {
      if (this.inbox.length > 0) this.hadBusyInterruption = true
      return { action: 'wait', reason: 'user_busy' }
    }
    if (this.mode === 'speaking') {
      return { action: 'wait', reason: 'speaking' }
    }
    if (this.mode === 'paused') {
      return { action: 'wait', reason: 'paused' }
    }
    if (this.inbox.length === 0) {
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.hadBusyInterruption = false
      this.triageSignature = ''
      if (this.mode !== 'idle') this.mode = 'idle'
      return { action: 'idle' }
    }
    if (this.mode === 'awaiting_triage') {
      return { action: 'wait', reason: 'awaiting_triage' }
    }

    const counts = this._getCounts()

    // If user previously chose a specific category ("approvals first" / "results first")
    if (this.drainCategoryOnly) {
      const nextIdx = this.inbox.findIndex(it => it.kind === this.drainCategoryOnly)
      if (nextIdx >= 0) {
        const [item] = this.inbox.splice(nextIdx, 1)
        this.markSpeaking(item)
        return { action: 'speak_item', item }
      }
      // Chosen category finished, other category still waiting -> polite second-stage check-in!
      const finishedCategory = this.drainCategoryOnly
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.mode = 'awaiting_triage'
      const spokenReply = formatTriagePrompt({
        approvalCount: counts.approvals,
        completedCount: counts.completed,
        hasInterrupted: counts.hasInterrupted,
        afterCategoryDone: finishedCategory,
        lang,
      })
      this.lastTriagePrompt = spokenReply
      this.lastTriageAskedAt = this.now()
      this.triageSignature = `${finishedCategory}:${counts.approvals}:${counts.completed}`
      return {
        action: 'ask_triage',
        spokenReply,
        counts,
        afterCategoryDone: finishedCategory,
      }
    }

    // If user already approved continuing all queued briefings and no new busy interruption happened,
    // drain the approved batch smoothly one by one!
    if (this.drainApproved && !this.hadBusyInterruption && this.mode === 'idle') {
      const item = this.inbox.shift()
      this.markSpeaking(item)
      return { action: 'speak_item', item }
    }

    // Smooth zero-friction case: user was completely idle, no interruption, exactly 1 fresh item
    if (
      this.inbox.length === 1
      && !this.hadBusyInterruption
      && !counts.hasInterrupted
      && this.mode === 'idle'
    ) {
      const item = this.inbox.shift()
      this.markSpeaking(item)
      return { action: 'speak_item', item }
    }

    // Polite Chief-of-Staff triage ask: user just finished being busy/interrupted OR >=2 items queued
    this.mode = 'awaiting_triage'
    const spokenReply = formatTriagePrompt({
      approvalCount: counts.approvals,
      completedCount: counts.completed,
      hasInterrupted: counts.hasInterrupted,
      afterCategoryDone: '',
      lang,
    })
    this.lastTriagePrompt = spokenReply
    this.lastTriageAskedAt = this.now()
    this.triageSignature = `main:${counts.approvals}:${counts.completed}:${counts.hasInterrupted ? 1 : 0}`
    return {
      action: 'ask_triage',
      spokenReply,
      counts,
      afterCategoryDone: '',
    }
  }

  /**
   * Apply a user triage choice (either parsed object or raw spoken text).
   * Returns `{ handled: false }` if the text is NOT a triage reply (so caller runs normal Brain turn).
   */
  applyTriageDecision(decisionOrText, { lang = 'zh' } = {}) {
    const decision = typeof decisionOrText === 'string'
      ? parseTriageDecision(decisionOrText, lang)
      : decisionOrText
    if (!decision || !decision.kind) {
      return { handled: false }
    }

    const isEn = normalizeVoiceLang(lang, typeof decisionOrText === 'string' ? decisionOrText : '') === 'en'
    const counts = this._getCounts()

    if (decision.kind === 'defer') {
      this.mode = 'paused'
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.hadBusyInterruption = false
      this.triageSignature = ''
      const spokenReply = isEn
        ? (counts.total > 0
            ? `Got it. I'll hold ${counts.total === 1 ? 'this update' : `these ${counts.total} updates`} until you're ready.`
            : 'Got it. Briefings are paused.')
        : (counts.total > 0
            ? `好的，这 ${counts.total} 条先替你收着，有空时叫我继续播报就行。`
            : '好的，已暂停播报。')
      return {
        handled: true,
        decisionKind: 'defer',
        spokenReply,
        nextItem: null,
      }
    }

    if (this.inbox.length === 0) {
      this.mode = 'idle'
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.hadBusyInterruption = false
      return {
        handled: true,
        decisionKind: decision.kind,
        spokenReply: isEn ? 'Everything in the queue has already been handled.' : '队列里的条目已经都处理完了。',
        nextItem: null,
      }
    }

    if (decision.kind === 'pick_index') {
      const idx = Math.max(0, Math.min(this.inbox.length - 1, (Number(decision.index) || 1) - 1))
      const [picked] = this.inbox.splice(idx, 1)
      this.hadBusyInterruption = false
      this.drainApproved = false
      this.drainCategoryOnly = ''
      this.triageSignature = ''
      this.markSpeaking(picked)
      return {
        handled: true,
        decisionKind: 'pick_index',
        nextItem: picked,
      }
    }

    if (decision.kind === 'approvals_first') {
      const approvals = this.inbox.filter(it => it.kind === 'approval')
      const completed = this.inbox.filter(it => it.kind !== 'approval')
      this.inbox = [...approvals, ...completed]
      this.drainApproved = true
      this.drainCategoryOnly = approvals.length > 0 && completed.length > 0 ? 'approval' : ''
      this.hadBusyInterruption = false
      this.triageSignature = ''
      if (approvals.length === 0) {
        const nextItem = this.inbox.shift()
        this.markSpeaking(nextItem)
        return {
          handled: true,
          decisionKind: 'approvals_first',
          spokenPrefix: isEn ? 'There are no pending approvals left. Reading results next.' : '现在没有待审批了，我先播新结论。',
          nextItem,
        }
      }
      const nextItem = this.inbox.shift()
      this.markSpeaking(nextItem)
      return {
        handled: true,
        decisionKind: 'approvals_first',
        nextItem,
      }
    }

    if (decision.kind === 'completed_first') {
      const completed = this.inbox.filter(it => it.kind === 'completed')
      const approvals = this.inbox.filter(it => it.kind !== 'completed')
      this.inbox = [...completed, ...approvals]
      this.drainApproved = true
      this.drainCategoryOnly = completed.length > 0 && approvals.length > 0 ? 'completed' : ''
      this.hadBusyInterruption = false
      this.triageSignature = ''
      if (completed.length === 0) {
        const nextItem = this.inbox.shift()
        this.markSpeaking(nextItem)
        return {
          handled: true,
          decisionKind: 'completed_first',
          spokenPrefix: isEn ? 'There are no completed results waiting. Starting approvals.' : '现在没有待播的新结论了，我先播待审批。',
          nextItem,
        }
      }
      const nextItem = this.inbox.shift()
      this.markSpeaking(nextItem)
      return {
        handled: true,
        decisionKind: 'completed_first',
        nextItem,
      }
    }

    // continue_all (default): approvals first, then completed, draining smoothly one by one
    const approvals = this.inbox.filter(it => it.kind === 'approval')
    const completed = this.inbox.filter(it => it.kind !== 'approval')
    this.inbox = [...approvals, ...completed]
    this.drainApproved = true
    this.drainCategoryOnly = ''
    this.hadBusyInterruption = false
    this.triageSignature = ''
    const nextItem = this.inbox.shift()
    this.markSpeaking(nextItem)
    return {
      handled: true,
      decisionKind: 'continue_all',
      nextItem,
    }
  }

  pause() {
    this.mode = 'paused'
    this.drainApproved = false
    this.drainCategoryOnly = ''
    this.triageSignature = ''
  }

  resume({ lang = 'zh' } = {}) {
    if (this.mode === 'paused') {
      this.mode = 'idle'
    }
    this.hadBusyInterruption = false
    if (this.inbox.length === 0) {
      this.drainApproved = false
      return { action: 'idle' }
    }
    const counts = this._getCounts()
    if (counts.approvals > 0 && counts.completed > 0) {
      // Politely ask which category when both are waiting on manual resume
      this.drainApproved = false
      this.mode = 'awaiting_triage'
      const spokenReply = formatTriagePrompt({
        approvalCount: counts.approvals,
        completedCount: counts.completed,
        hasInterrupted: counts.hasInterrupted,
        lang,
      })
      this.lastTriagePrompt = spokenReply
      this.lastTriageAskedAt = this.now()
      return { action: 'ask_triage', spokenReply, counts }
    }
    this.drainApproved = true
    const item = this.inbox.shift()
    this.markSpeaking(item)
    return { action: 'speak_item', item }
  }

  getSnapshot() {
    const counts = this._getCounts()
    return {
      mode: this.mode,
      activeItem: this.activeItem ? { ...this.activeItem } : null,
      inbox: this.inbox.map(it => ({ ...it })),
      approvalCount: counts.approvals,
      completedCount: counts.completed,
      totalCount: counts.total,
      hasInterrupted: counts.hasInterrupted,
      awaitingTriage: this.mode === 'awaiting_triage',
      paused: this.mode === 'paused',
      lastTriagePrompt: this.lastTriagePrompt,
    }
  }
}
