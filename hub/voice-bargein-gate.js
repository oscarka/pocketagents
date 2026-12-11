// Verified Voice Barge-In Gate: prevents ambient noise, coughs, brief fillers ("嗯/啊/哦"),
// and TTS speaker echo from falsely interrupting an in-progress Walk Mode briefing or stream.
// Shared single source of truth deployed with `hub/*.js` and bundled into the web UI via Vite.

const PURE_VOCAL_FILLER_RE =
  /^(?:嗯+|啊+|哦+|喔+|噢+|呃+|额+|唉+|哎+|诶+|欸+|哈+|呵+|嘿+|喂+|唔+|啧+|咳+|呀+|嘛+|吧+|嗯哼|嗯嗯|啊啊|哦哦|哈哈|呵呵|那个|就是|什么|对对|是吗|uh+|um+|ah+|oh+|hmm+|huh+|mhm+)$/i

const CASUAL_NON_APPROVAL_FILLER_RE =
  /^(?:好吧|行吧|yeah|ok|okay)$/i

const SEMANTIC_APPROVAL_DECISION_RE =
  /^(?:嗯)?(?:(?:可以|行|好的|好吧|好|没问题|没啥问题|执行|跑|让它跑|过|准|放心|放行|同意|批准|允许)[呀啊吧的啦]?){1,3}$|^(?:嗯)?(?:第?[一二两三四1-4]号放心[呀啊吧啦]?|放心第?[一二两三四1-4]号[呀啊吧啦]?)$|^(?:ok|okay|yes|yep|yeah|sure|goahead|soundsgood|doit|allowit|不行|不要|算了|先别|别跑|别执行|不让|不准|no|nope|dont|nevermind)$/i

const EXPLICIT_COMMAND_RE =
  /(放行|批准|同意|允许|通过|拒绝|驳回|不同意|别执行|不要执行|取消|跳过|停止|停一下|停下来|别说了|闭嘴|暂停|先不聊了|不聊了|挂断|结束对话|停止监听|暂停监听|退下|待命|下一条|下一个|上一条|上一个|重说|再说一遍|重播|重听|加速|快一点|快点|提速|减速|慢一点|慢点|放慢|倍速|原速|继续|新建|确认码|选第|第[一二三四1234]|一号|二号|三号|四号|帮我|查看|汇报|进度|待审批|修改|改成|不要|先听审批|审批优先|先听结论|结论优先|稍后|\b(?:approve|allow|deny|reject|confirm|stop|skip|cancel|next|prev|previous|pause|resume|continue|repeat|replay|faster|slower|speed\s*up|slow\s*down|normal\s*speed|later|not\s+now|approvals?\s*first|results?\s*first|conclusions?\s*first|new\s+task|create\s+(?:a\s+)?(?:new\s+)?task|status|option\s*\d|number\s*\d|hang\s*up)\b|\d{3})/i

const STOP_ONLY_RE =
  /^(?:停|停下|停止|停一下|停下来|别说了|闭嘴|先停|暂停|跳过|下一条|不用说了|知道了|stop|skip|pause|shutup|bequiet|holdon|wait)$/i

const STREAM_INTERRUPT_CUE_RE =
  /^(?:停|停下|停止|停一下|停下来|等等|等一下|等会|等会儿|打断|打断一下|别说了|闭嘴|先停|暂停|跳过|下一条|不用说了|好了|够了|行了|换一个|不对|不是|取消|不用了|稍后|stop|wait|holdon|cancel|skip|pause|shutup|bequiet|notnow|later|nevermind|excuseme)/i

const STREAM_PURE_STOP_RE =
  /^(?:停|停下|停止|停一下|停下来|别说了|闭嘴|先停|暂停|跳过|不用说了|好了|够了|行了|不用了|打断|打断一下|stop|skip|pause|shutup|bequiet)$/i

const SHORT_COMMAND_ECHO_EXEMPT_RE =
  /^(?:(?:[一二三四1234]号)?(?:放行|批准|同意|允许|通过|拒绝|驳回|不同意|取消|继续|稍后)|(?:放行|批准|拒绝|驳回)[一二三四1234]号|先听审批|审批优先|先听结论|结论优先|先听结果|结果优先|继续播报|(?:approve|allow|deny|reject|cancel|confirm|continue|resume|later|notnow|repeat|replay|faster|slower|approvals?first|results?first|conclusions?first|approvals?|results?|conclusions?)(?:number)?[1-4]?)$/i

const STREAM_ECHO_EXEMPT_CMD_RE = SHORT_COMMAND_ECHO_EXEMPT_RE

function normalizeForEchoCompare(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s`*_#>\-—~·.,，。！？!?：:;；、"'“”‘’()（）[\]【】]/g, '')
}

function computeBigramOverlap(candidateNorm, spokenNorm) {
  if (!candidateNorm || !spokenNorm) return 0
  if (candidateNorm.length < 2) {
    return spokenNorm.includes(candidateNorm) ? 1 : 0
  }
  const spokenBigrams = new Set()
  for (let i = 0; i < spokenNorm.length - 1; i += 1) {
    spokenBigrams.add(spokenNorm.slice(i, i + 2))
  }
  let hits = 0
  const total = candidateNorm.length - 1
  for (let i = 0; i < total; i += 1) {
    if (spokenBigrams.has(candidateNorm.slice(i, i + 2))) {
      hits += 1
    }
  }
  return total > 0 ? hits / total : 0
}

/**
 * Evaluate whether an STT transcript captured DURING Walk Mode TTS playback
 * represents a genuine, intentional user interruption rather than noise, backchannel, or TTS echo.
 *
 * Returns `{ accept: boolean, reason: string, stopOnly?: boolean, cleaned: string }`.
 */
export function evaluateBargeInUtterance(transcript = '', currentlySpokenText = '', opts = {}) {
  const cleaned = String(transcript || '').trim()
  const norm = normalizeForEchoCompare(cleaned)
  const hasPendingApproval = Boolean(opts?.hasPendingApproval)
  if (!norm) {
    return { accept: false, reason: 'empty', cleaned: '' }
  }

  // 1. Always reject pure meaningless vocal fillers ("嗯", "哦", "啊", "哈哈", "那个")
  if (PURE_VOCAL_FILLER_RE.test(norm)) {
    return { accept: false, reason: 'filler', cleaned }
  }

  // 2. When a pending approval is actively awaiting the user's decision, accept natural spoken
  //    semantic consent/refusal ("可以", "没问题", "好的", "行", "行吧", "好吧", "不要", "算了", "OK")
  //    unless it looks like a question ("可以吗", "行吗").
  if (hasPendingApproval && !/[吗呢？?]$/.test(cleaned) && SEMANTIC_APPROVAL_DECISION_RE.test(norm)) {
    return { accept: true, reason: 'semantic_approval_decision', stopOnly: false, cleaned }
  }

  // Outside active approval windows, casual backchannels ("好吧", "行吧", "ok") stay rejected.
  if (CASUAL_NON_APPROVAL_FILLER_RE.test(norm)) {
    return { accept: false, reason: 'filler', cleaned }
  }

  // 3. Direct stop/skip commands are ALWAYS accepted immediately (short and unambiguous)
  if (STOP_ONLY_RE.test(norm)) {
    return { accept: true, reason: 'stop_command', stopOnly: true, cleaned }
  }

  const isExplicitCommand = EXPLICIT_COMMAND_RE.test(cleaned)

  // 3. TTS acoustic self-echo rejection:
  //    If the speaker's own TTS text leaked into the mic, reject it!
  //    Exempt short explicit ZH/EN commands (e.g. "放行", "拒绝", "approve", "reject",
  //    "approvals first", "results first", "later") because briefings and triage prompts
  //    often end with "请说放行或拒绝" or "Say approve or reject".
  const spokenNorm = normalizeForEchoCompare(currentlySpokenText)
  const isEchoExemptCmd = SHORT_COMMAND_ECHO_EXEMPT_RE.test(norm) || (isExplicitCommand && norm.length <= 5)
  if (spokenNorm && norm.length >= 4 && !isEchoExemptCmd) {
    if (spokenNorm.includes(norm)) {
      return { accept: false, reason: 'tts_echo_substring', cleaned }
    }
    const overlap = computeBigramOverlap(norm, spokenNorm)
    if (overlap >= 0.62) {
      return { accept: false, reason: 'tts_echo_overlap', cleaned }
    }
  }

  // 4. Explicit actionable command (approval, rejection, slot, PIN, task instruction)
  if (isExplicitCommand) {
    return { accept: true, reason: 'explicit_command', stopOnly: false, cleaned }
  }

  // 5. General natural-language follow-up must be at least 4 meaningful characters
  //    so stray 1-3 char ambient murmurs ("什么", "对", "好吧", "这里") never cut off a briefing!
  if (norm.length >= 4) {
    return { accept: true, reason: 'substantive_speech', stopOnly: false, cleaned }
  }

  return { accept: false, reason: 'too_short_non_command', cleaned }
}

/**
 * Low-latency streaming barge-in evaluator shared by client (`streamAudio.ts`) and server
 * (`voice-stream-gateway.js`) during full-duplex live streaming (Route B / Route A).
 *
 * Balances two goals:
 * 1. Instant cut-off (<300ms) when user genuinely speaks or says an interrupt cue ("停", "等一下", "不对", "帮我...")
 * 2. Echo-bleed immunity when using phone speaker (rejects partials/finals that match the AI's currently spoken reply).
 *
 * Returns `{ interrupt: boolean, isEcho: boolean, stopOnly: boolean, reason: string, cleaned: string }`.
 */
export function evaluateStreamingBargeIn(transcript = '', currentlySpokenText = '', opts = {}) {
  const cleaned = String(transcript || '').trim()
  const norm = normalizeForEchoCompare(cleaned)
  const isFinal = Boolean(opts?.isFinal)
  const hasPendingApproval = Boolean(opts?.hasPendingApproval)

  if (!norm) {
    return { interrupt: false, isEcho: false, stopOnly: false, reason: 'empty', cleaned: '' }
  }

  // 1. Pure vocal fillers never trigger barge-in
  if (PURE_VOCAL_FILLER_RE.test(norm)) {
    return { interrupt: false, isEcho: false, stopOnly: false, reason: 'filler', cleaned }
  }

  // 2. Explicit interrupt / stop cues ("停", "停一下", "等等", "打断", "别说了", "换一个", "不对", "stop", "wait")
  //    trigger IMMEDIATELY even on 1-2 chars!
  if (STREAM_PURE_STOP_RE.test(norm)) {
    return { interrupt: true, isEcho: false, stopOnly: true, reason: 'stream_stop_cue', cleaned }
  }
  if (STREAM_INTERRUPT_CUE_RE.test(norm)) {
    return { interrupt: true, isEcho: false, stopOnly: false, reason: 'stream_interrupt_cue', cleaned }
  }

  // 3. Semantic approval answers when an approval is active
  if (hasPendingApproval && !/[吗呢？?]$/.test(cleaned) && SEMANTIC_APPROVAL_DECISION_RE.test(norm)) {
    return { interrupt: true, isEcho: false, stopOnly: false, reason: 'semantic_approval_decision', cleaned }
  }

  const isExplicitCommand = EXPLICIT_COMMAND_RE.test(cleaned)
  const spokenNorm = normalizeForEchoCompare(currentlySpokenText)

  // 4. Speaker echo-bleed rejection against currently spoken AI reply.
  //    Only exempt ultra-short approval/rejection verbs ("放行", "拒绝", "一号放行")
  //    because briefings often end with "请说放行或拒绝".
  if (spokenNorm && !STREAM_ECHO_EXEMPT_CMD_RE.test(norm)) {
    if (norm.length >= 2 && spokenNorm.includes(norm)) {
      return { interrupt: false, isEcho: true, stopOnly: false, reason: 'tts_echo_substring', cleaned }
    }
    if (norm.length >= 4 && computeBigramOverlap(norm, spokenNorm) >= 0.6) {
      return { interrupt: false, isEcho: true, stopOnly: false, reason: 'tts_echo_overlap', cleaned }
    }
  }

  // 5. Explicit commands interrupt immediately
  if (isExplicitCommand) {
    return { interrupt: true, isEcho: false, stopOnly: false, reason: 'explicit_command', cleaned }
  }

  // 6. Casual non-approval fillers ("好吧", "行吧", "ok") stay ignored on partial
  if (!isFinal && CASUAL_NON_APPROVAL_FILLER_RE.test(norm)) {
    return { interrupt: false, isEcho: false, stopOnly: false, reason: 'filler', cleaned }
  }

  // 7. Real non-echo user speech: >= 2 CJK chars OR >= 4 Latin/alphanumeric chars interrupts immediately!
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(norm)
  if ((hasCjk && norm.length >= 2) || norm.length >= 4) {
    return { interrupt: true, isEcho: false, stopOnly: false, reason: 'stream_user_speech', cleaned }
  }

  return { interrupt: false, isEcho: false, stopOnly: false, reason: 'too_short', cleaned }
}
