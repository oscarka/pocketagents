import { randomInt, randomUUID } from 'node:crypto'
import { normalizeVoiceLang } from '../voice-harness.js'

export function resolveVoiceLang(reqLang = '', userText = '') {
  return normalizeVoiceLang(reqLang, userText)
}

export const DEFAULT_HTTP_TIMEOUT_MS = 25_000
const PIN_DEFAULT_TTL_MS = 30_000
const PIN_MAX_ATTEMPTS = 3
const PIN_LOCKOUT_TTL_MS = 10 * 60_000
export const MAX_TTS_AUDIO_BYTES = 15 * 1024 * 1024

const L2_HIGH_RISK_PATTERNS = [
  /\brm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-rf|-r\s+-f|-f\s+-r|--recursive\b[^\n]*--force|--force\b[^\n]*--recursive|-r\b)/i,
  /\bgit\s+push\b[^\n]*(--force(?:-with-lease)?|-f\b|\s\+[^\s]+)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
  /\bgit\s+(?:branch\s+-D|checkout\s+--\s+\.)/i,
  /\bdrop\s+(?:table|database|schema|index|view|user|role)\b/i,
  /\balter\s+table\b[^\n]*\bdrop\b/i,
  /\btruncate\s+table\b/i,
  /\bdelete\s+from\b(?:\s+\S+\s+where\s+1\s*=\s*1\b|(?![^\n]*\bwhere\b))/i,
  /\bsudo\b/i,
  /\bchmod\s+(?:-R\s+)?(?:0?777|\+s)\b|\bchown\s+-R\b/i,
  /\bmkfs\b|\bdd\s+if=/i,
  /\b(shutdown|reboot|halt)\b/i,
  /\bkill\s+-9\b|\bpkill\s+-9\b/i,
  /\bkubectl\s+(?:delete|apply|exec)\b|\bhelm\s+uninstall\b/i,
  /\b(?:gcloud|aws|az)\b[^\n]*\bdelete\b/i,
  /\bterraform\s+(?:apply|destroy)\b/i,
  /\bdocker\s+(?:system\s+prune|rm\s+-f|push)\b/i,
  /\brsync\b[^\n]*--delete\b/i,
  /\bfind\b[^\n]*-delete\b|\bxargs\s+rm\b/i,
  /\b(npm|yarn|pnpm)\s+publish\b/i,
  /\bdeploy\b[^\n]*(prod|production|live|main)\b/i,
  /\b(?:curl|wget)\b[^\n]*\|\s*(?:ba|z)?sh\b|\b(?:curl|wget)\b[^\n]*\|\s*(?:python3?|node)\b|\bbash\s+<\(/i,
  /\b(?:sh|bash|zsh)\s+-c\b|\bpython(?:\d+(?:\.\d+)*)?\s+-c\b|\bnode\s+-e\b|\bbase64\s+(?:-d|--decode)\s*\|/i,
  /\bwipe_host\b/i,
]

const L0_SAFE_TOOLS = new Set([
  'read_file',
  'view_file',
  'list_dir',
  'list_files',
  'grep',
  'grep_search',
  'find_by_name',
  'search',
  'glob',
  'get_status',
])

export function encodePcm16ToWav(pcmBuffer, sampleRate = 24000, channels = 1) {
  const pcm = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer || [])
  const bitsPerSample = 16
  const byteRate = sampleRate * channels * (bitsPerSample / 8)
  const blockAlign = channels * (bitsPerSample / 8)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

export function resamplePcm16Mono(pcmBuffer, fromRate = 24000, toRate = 16000) {
  const src = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer || [])
  const srcSamples = Math.floor(src.length / 2)
  const inRate = Math.max(4000, Math.min(96000, Math.round(Number(fromRate) || 24000)))
  const outRate = Math.max(4000, Math.min(96000, Math.round(Number(toRate) || 16000)))
  if (srcSamples === 0) return Buffer.alloc(0)
  if (inRate === outRate) return src.subarray(0, srcSamples * 2)
  const outSamples = Math.max(1, Math.round((srcSamples * outRate) / inRate))
  const out = Buffer.allocUnsafe(outSamples * 2)
  const ratio = inRate / outRate
  for (let i = 0; i < outSamples; i += 1) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const s0 = src.readInt16LE(Math.min(idx, srcSamples - 1) * 2)
    const s1 = src.readInt16LE(Math.min(idx + 1, srcSamples - 1) * 2)
    const val = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)))
    out.writeInt16LE(val, i * 2)
  }
  return out
}

export function classifyApprovalRisk(approval = {}) {
  if (!approval || typeof approval !== 'object') {
    return { level: 'L1', reason: '常规工具操作' }
  }
  const explicitRisk = String(approval.risk || approval.riskLevel || '').trim().toLowerCase()
  if (explicitRisk === 'l2' || explicitRisk === 'high' || explicitRisk === 'critical' || explicitRisk === 'danger') {
    return { level: 'L2', reason: '系统标记为高危操作' }
  }
  const kind = String(approval.kind || '').trim().toLowerCase()
  const toolName = String(approval.toolName || approval.tool || '').trim().toLowerCase()
  const rawBlob = [
    approval.toolName,
    approval.tool,
    approval.title,
    approval.promptTitle,
    approval.summary,
    approval.command,
    approval.commandLine,
    approval.permissionTarget,
    approval.reason,
    approval.description,
    approval.detail,
    typeof approval.input === 'string' ? approval.input : JSON.stringify(approval.input || ''),
    typeof approval.args === 'string' ? approval.args : JSON.stringify(approval.args || ''),
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\\\r?\n\s*/g, ' ')
    .replace(/\s+/g, ' ')

  const isCuaApproval =
    toolName === 'cua_mouse_control' ||
    toolName === 'cua_system_input' ||
    toolName === 'cua_app_access' ||
    (Array.isArray(approval.questions) &&
      approval.questions.some(
        q =>
          q?.intentKind === 'approval' ||
          q?.id === 'cua-mouse-control' ||
          q?.id === 'cua-app-access' ||
          q?.id === 'cua-system-input',
      ))
  if (isCuaApproval) {
    return { level: 'L2', reason: '电脑桌面/键鼠接管高危授权' }
  }

  for (const re of L2_HIGH_RISK_PATTERNS) {
    const m = re.exec(rawBlob)
    if (m) {
      return { level: 'L2', reason: `命中高危指令特征 (${m[0].trim()})` }
    }
  }
  if (kind === 'question' || toolName === 'ask_user_question' || L0_SAFE_TOOLS.has(toolName)) {
    return { level: 'L0', reason: '只读或问答交互' }
  }
  return { level: 'L1', reason: '常规可逆开发操作' }
}

const ZH_SINGLE_DIGITS = {
  零: '0',
  〇: '0',
  洞: '0',
  一: '1',
  壹: '1',
  幺: '1',
  妖: '1',
  二: '2',
  贰: '2',
  两: '2',
  三: '3',
  叁: '3',
  四: '4',
  肆: '4',
  五: '5',
  伍: '5',
  六: '6',
  陆: '6',
  七: '7',
  柒: '7',
  拐: '7',
  八: '8',
  捌: '8',
  九: '9',
  玖: '9',
  勾: '9',
}

const EN_DIGIT_WORDS = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
}

function parseChineseHundredsTo3Digits(raw = '') {
  const s = String(raw || '')
  // Match e.g. 七百三十九, 两百零八, 二百五, 三百二十, 一百零一, 九百
  const m = /([一壹幺二贰两三叁四肆五伍六陆七柒八捌九玖])百(?:([零〇一壹二贰三叁四肆五伍六陆七柒八捌九玖])(?:十([一壹二贰三叁四肆五伍六陆七柒八捌九玖])?)?|十([一壹二贰三叁四肆五伍六陆七柒八捌九玖])?)?/.exec(s)
  if (!m) return ''
  const h = Number(ZH_SINGLE_DIGITS[m[1]] || 0)
  if (!h) return ''
  let t = 0
  let u = 0
  if (m[2]) {
    if (m[2] === '零' || m[2] === '〇') {
      // 七百零八 -> check next char after 零 in raw substring
      const afterZeroIdx = m.index + m[1].length + 2
      const nextCh = s[afterZeroIdx]
      if (nextCh && ZH_SINGLE_DIGITS[nextCh] !== undefined) {
        u = Number(ZH_SINGLE_DIGITS[nextCh])
      }
    } else if (m[0].includes('十')) {
      t = Number(ZH_SINGLE_DIGITS[m[2]] || 0)
      u = m[3] ? Number(ZH_SINGLE_DIGITS[m[3]] || 0) : 0
    } else {
      // Colloquial 二百五 -> 250
      t = Number(ZH_SINGLE_DIGITS[m[2]] || 0)
    }
  } else if (m[0].includes('十')) {
    t = 1
    u = m[4] ? Number(ZH_SINGLE_DIGITS[m[4]] || 0) : 0
  }
  const total = h * 100 + t * 10 + u
  return total >= 100 && total <= 999 ? String(total) : ''
}

export function extractSpokenPin(text = '') {
  const raw = String(text ?? '').trim()
  if (!raw) return ''

  // 1. Direct 3 consecutive Arabic digits (or separated by spaces/dashes/commas/dots)
  const direct = /(?<!\d)(\d)\s*[-,，、.\s]?\s*(\d)\s*[-,，、.\s]?\s*(\d)(?!\d)/.exec(raw)
  if (direct) {
    return `${direct[1]}${direct[2]}${direct[3]}`
  }

  // 2. Spoken Chinese hundreds form ("七百三十九", "两百零八")
  const zhHundreds = parseChineseHundredsTo3Digits(raw)
  if (zhHundreds) return zhHundreds

  // 3. Spoken Chinese digit-by-digit ("七三九", "确认码 幺 洞 九", "七、三、九")
  const zhDigits = []
  for (const ch of raw) {
    if (ZH_SINGLE_DIGITS[ch] !== undefined) {
      zhDigits.push(ZH_SINGLE_DIGITS[ch])
    } else if (/\d/.test(ch)) {
      zhDigits.push(ch)
    } else if (zhDigits.length > 0 && !/[\s,，、.。·\-~]/.test(ch)) {
      if (zhDigits.length === 3) return zhDigits.join('')
      zhDigits.length = 0
    }
  }
  if (zhDigits.length === 3) return zhDigits.join('')

  // 4. Spoken English digit words ("seven three nine", "oh two five")
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const enDigits = []
  for (const w of words) {
    if (EN_DIGIT_WORDS[w] !== undefined) {
      enDigits.push(EN_DIGIT_WORDS[w])
    } else if (/^\d$/.test(w)) {
      enDigits.push(w)
    } else if (enDigits.length === 3) {
      return enDigits.join('')
    } else {
      enDigits.length = 0
    }
  }
  if (enDigits.length === 3) return enDigits.join('')

  return ''
}

export const REJECT_INTENT_RE = /(拒绝|不同意|不可以|不行|不要|不让|不准|取消|算了|先别|别执行|不要执行|别跑|驳回|跳过|停止|\breject\b|\bdeny\b|\bcancel\b|\bno\b|\bnope\b)/i
export const APPROVE_INTENT_RE = /(批准|放行|同意|允许|通过|确认执行|准了|可以执行|执行吧|跑吧|让它跑吧?|\bapprove\b|\ballow\b|\byes\b|\bconfirm\b)/i
export const NATURAL_APPROVE_UTTERANCE_RE = /^(?:嗯[，,\s]*)?(?:(?:可以|行|好的|好吧|没问题|没啥问题|过|放心|放行|同意|批准|允许)[呀啊吧的啦]?[，,\s]*){1,3}[。！!~～\s]*$|^(?:ok|okay|sure|go\s*ahead)[.!~～\s]*$/i
export const HOMOPHONE_APPROVE_WITH_SLOT_RE = /^(?:嗯[，,\s]*)?(?:第?\s*[1-9一二两三四五六七八九]\s*(?:号|条)\s*放心[呀啊吧啦]?|放心\s*(?:第\s*)?[1-9一二两三四五六七八九]\s*(?:号|条)?[呀啊吧啦]?)[。！!~～\s]*$/i

export function generateSafe3DigitPin() {
  for (let i = 0; i < 12; i += 1) {
    const n = randomInt(100, 1000)
    const s = String(n)
    if (!(s[0] === s[1] && s[1] === s[2])) {
      return s
    }
  }
  return '739'
}

export function formatPinForSpeech(pin = '', lang = 'zh') {
  const sep = normalizeVoiceLang(lang) === 'en' ? ', ' : '、'
  return String(pin || '').split('').join(sep)
}

export class VoicePinChallengeStore {
  constructor({ now = () => Date.now(), ttlMs = PIN_DEFAULT_TTL_MS, maxAttempts = PIN_MAX_ATTEMPTS } = {}) {
    this.now = now
    this.ttlMs = ttlMs
    this.maxAttempts = maxAttempts
    this.challenges = new Map()
    this.lockedApprovals = new Map()
  }

  isApprovalLocked(hostId = '', code = '') {
    const cleanCode = String(code || '').trim().toUpperCase()
    if (!cleanCode) return false
    const lockKey = `${String(hostId || '').trim()}:${cleanCode}`
    const until = this.lockedApprovals.get(lockKey)
    if (!until) return false
    if (this.now() > until) {
      this.lockedApprovals.delete(lockKey)
      return false
    }
    return true
  }

  issue(sessionKey = 'default', { hostId = '', code = '', agentId = '', summary = '', reason = '' } = {}) {
    const key = String(sessionKey || 'default').trim() || 'default'
    const now = this.now()
    for (const [k, v] of this.challenges.entries()) {
      if (now > v.expiresAt) this.challenges.delete(k)
    }
    const pin = generateSafe3DigitPin()
    const entry = {
      id: `pin_${randomUUID().slice(0, 8)}`,
      sessionKey: key,
      pin,
      hostId,
      code: String(code || '').trim().toUpperCase(),
      agentId,
      summary: String(summary || '').slice(0, 160),
      reason: String(reason || '高危操作').slice(0, 120),
      createdAt: now,
      expiresAt: now + this.ttlMs,
      attempts: 0,
      maxAttempts: this.maxAttempts,
    }
    this.challenges.set(key, entry)
    while (this.challenges.size > 100) {
      const oldest = this.challenges.keys().next().value
      this.challenges.delete(oldest)
    }
    return { ...entry }
  }

  getActive(sessionKey = 'default') {
    const key = String(sessionKey || 'default').trim() || 'default'
    const entry = this.challenges.get(key)
    if (!entry) return null
    if (this.now() > entry.expiresAt) {
      this.challenges.delete(key)
      return null
    }
    return { ...entry }
  }

  clear(sessionKey = 'default') {
    const key = String(sessionKey || 'default').trim() || 'default'
    this.challenges.delete(key)
  }

  verify(sessionKey = 'default', spokenText = '') {
    const key = String(sessionKey || 'default').trim() || 'default'
    const entry = this.challenges.get(key)
    if (!entry) return { status: 'none' }
    if (this.now() > entry.expiresAt) {
      this.challenges.delete(key)
      return { status: 'expired', challenge: { ...entry } }
    }
    const cleanText = String(spokenText || '').trim()
    if (REJECT_INTENT_RE.test(cleanText)) {
      this.challenges.delete(key)
      return { status: 'rejected', challenge: { ...entry } }
    }
    const extracted = extractSpokenPin(cleanText)
    if (extracted && extracted === entry.pin) {
      this.challenges.delete(key)
      return { status: 'matched', extractedPin: extracted, challenge: { ...entry } }
    }
    if (extracted && extracted !== entry.pin) {
      entry.attempts += 1
      if (entry.attempts >= entry.maxAttempts) {
        this.challenges.delete(key)
        if (entry.code) {
          this.lockedApprovals.set(`${entry.hostId}:${entry.code}`, this.now() + PIN_LOCKOUT_TTL_MS)
          while (this.lockedApprovals.size > 200) {
            const oldest = this.lockedApprovals.keys().next().value
            this.lockedApprovals.delete(oldest)
          }
        }
        return { status: 'locked', extractedPin: extracted, challenge: { ...entry } }
      }
      return {
        status: 'mismatch',
        extractedPin: extracted,
        remainingAttempts: entry.maxAttempts - entry.attempts,
        challenge: { ...entry },
      }
    }
    if (APPROVE_INTENT_RE.test(cleanText)) {
      return {
        status: 'missing_pin',
        remainingAttempts: entry.maxAttempts - entry.attempts,
        challenge: { ...entry },
      }
    }
    return { status: 'passthrough', challenge: { ...entry } }
  }
}

export function splitIntoProgressiveTtsChunks(text = '', { firstChunkMax = 24, nextChunkMax = 140 } = {}) {
  const clean = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[`*_#>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return []
  const sentences = clean.split(/(?<=[。！？.!?\n；;])\s*/).filter(Boolean)
  const chunks = []
  let current = ''
  const limitForIndex = idx => (idx === 0 ? firstChunkMax : nextChunkMax)

  for (const s of sentences) {
    const seg = s.trim()
    if (!seg) continue
    const limit = limitForIndex(chunks.length)
    if (!current) {
      if (seg.length <= limit) {
        current = seg
      } else {
        const subParts = seg.split(/(?<=[，,、：:])\s*/).filter(Boolean)
        for (const sp of subParts) {
          const curLim = limitForIndex(chunks.length)
          if (!current) {
            current = sp
          } else if (current.length + sp.length <= curLim) {
            current += sp
          } else {
            chunks.push(current.trim())
            current = sp
          }
        }
      }
    } else if (current.length + seg.length <= limit) {
      current += seg
    } else {
      chunks.push(current.trim())
      current = seg
    }
  }
  if (current.trim()) {
    chunks.push(current.trim())
  }
  return chunks
}

