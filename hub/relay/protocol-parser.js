/**
 * Fail-closed, linear-time O(n) parser (zero regex backtracking / ReDoS-safe)
 * for structured Native Multi-Host Relay blocks embedded in agent replies.
 *
 * Supported markers:
 *   <<<RELAY_CONTRACT { ...json... } >>>   (or <<<AGENT_BOARD_CONTRACT ... >>>)
 *   <<<RELAY_HANDOFF  { ...json... } >>>   (or <<<AGENT_BOARD_HANDOFF  ... >>>)
 *   <<<RELAY_REVIEW   { ...json... } >>>   (or <<<AGENT_BOARD_REVIEW   ... >>>)
 *   <<<RELAY_DISPUTE  { ...json... } >>>   (Builder/Verifier requests boss ruling)
 *   <<<RELAY_BLOCKER  { ...json... } >>>   (Missing GitHub auth / .env / service dep)
 */

const MAX_SCAN_CHARS = 256_000
const MARKER_PREFIXES = ['<<<RELAY_', '<<<AGENT_BOARD_']
const VALID_KINDS = new Set(['contract', 'handoff', 'review', 'dispute', 'blocker'])

function tryParseJson(raw) {
  const cleaned = String(raw || '').trim()
  if (!cleaned) return null
  try {
    const obj = JSON.parse(cleaned)
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null
  } catch {
    return null
  }
}

function findLastMarkerBlock(src) {
  const upper = src.toUpperCase()
  let last = null

  for (const prefix of MARKER_PREFIXES) {
    let cursor = 0
    while (cursor < upper.length) {
      const start = upper.indexOf(prefix, cursor)
      if (start === -1) break

      const kindStart = start + prefix.length
      let kindEnd = kindStart
      while (kindEnd < upper.length) {
        const ch = upper.charCodeAt(kindEnd)
        if (ch >= 65 && ch <= 90) {
          kindEnd += 1
        } else {
          break
        }
      }
      const kind = upper.slice(kindStart, kindEnd).toLowerCase()
      if (!VALID_KINDS.has(kind)) {
        cursor = kindStart
        continue
      }

      const end = upper.indexOf('>>>', kindEnd)
      if (end === -1) break

      if (!last || start >= last.pos) {
        last = { pos: start, kind, body: src.slice(kindEnd, end) }
      }
      cursor = end + 3
    }
  }

  return last
}

function findLastJsonFenceBlock(src) {
  let cursor = 0
  let lastFenceObj = null

  while (cursor < src.length) {
    const open = src.indexOf('```', cursor)
    if (open === -1) break
    let bodyStart = open + 3
    const afterTicks = src.slice(bodyStart, bodyStart + 4).toLowerCase()
    if (afterTicks === 'json') {
      bodyStart += 4
    }
    const close = src.indexOf('```', bodyStart)
    if (close === -1) break

    const parsed = tryParseJson(src.slice(bodyStart, close))
    if (parsed) {
      const rawKind = String(parsed.relay_event || parsed.board_event || '').trim().toLowerCase()
      if (VALID_KINDS.has(rawKind)) {
        lastFenceObj = { kind: rawKind, data: parsed }
      }
    }
    cursor = close + 3
  }

  return lastFenceObj
}

export function extractRelayBlock(text = '', expectedKinds = []) {
  const raw = String(text || '')
  if (!raw.trim()) {
    return { ok: false, reason: 'EMPTY_OUTPUT', message: 'Agent reply was empty.' }
  }
  const allowed = Array.isArray(expectedKinds)
    ? expectedKinds.map(k => String(k || '').toLowerCase()).filter(Boolean)
    : expectedKinds
      ? [String(expectedKinds).toLowerCase()]
      : []

  // Scan marker blocks directly across full output via index lookup (O(n), zero regex backtracking)
  // so blocks straddling 256 KB or followed by huge trailing logs are never missed.
  const lastMatch = findLastMarkerBlock(raw)
  const src = raw.length > MAX_SCAN_CHARS ? raw.slice(-MAX_SCAN_CHARS) : raw
  if (lastMatch) {
    const parsed = tryParseJson(lastMatch.body)
    if (!parsed) {
      return {
        ok: false,
        reason: 'INVALID_JSON',
        kind: lastMatch.kind,
        message: `找到 <<<RELAY_${lastMatch.kind.toUpperCase()}>>> 区块但 JSON 解析失败`,
      }
    }
    if (allowed.length > 0 && !allowed.includes(lastMatch.kind)) {
      return {
        ok: false,
        reason: 'WRONG_KIND',
        kind: lastMatch.kind,
        message: `期望 ${allowed.join('/')} 区块，实际收到 ${lastMatch.kind}`,
      }
    }
    return { ok: true, kind: lastMatch.kind, data: parsed }
  }

  const lastFenceObj = findLastJsonFenceBlock(src)
  if (lastFenceObj) {
    if (allowed.length > 0 && !allowed.includes(lastFenceObj.kind)) {
      return {
        ok: false,
        reason: 'WRONG_KIND',
        kind: lastFenceObj.kind,
        message: `期望 ${allowed.join('/')} 区块，实际收到 ${lastFenceObj.kind}`,
      }
    }
    return { ok: true, kind: lastFenceObj.kind, data: lastFenceObj.data }
  }

  return {
    ok: false,
    reason: 'MISSING_BLOCK',
    message: `回复中未找到 <<<RELAY_${(allowed[0] || 'HANDOFF').toUpperCase()} ...>>> 结构化区块`,
  }
}

export function detectQuotaOrAuthFailureText(text = '') {
  const sample = String(text || '').slice(-4000)
  if (!sample) return null
  if (/(rate[_\s-]?limit|429\b|quota\s+exceeded|insufficient_quota|配额不足|额度已用完|resource_exhausted)/i.test(sample)) {
    return { code: 'QUOTA_EXCEEDED', message: '检测到模型配额或频率限制（429 / Quota），已暂停等待切换模型或重试。' }
  }
  if (/(⚠️\s*执行中断|stream reading error|unexpected eof|api error \(attempt|econnreset|socket hang up)/i.test(sample)) {
    const firstLine = sample.split(/\r?\n/).find(l => /(执行中断|stream reading error|unexpected eof|api error|econnreset)/i.test(l)) || ''
    const snippet = firstLine.trim().slice(0, 96)
    return {
      code: 'STREAM_INTERRUPTED',
      message: snippet
        ? `上游模型连接中断（${snippet}），已自动暂停；点「重试本轮」即可接着刚才进度续跑。`
        : '上游模型连接中断，已自动暂停；点「重试本轮」即可接着刚才进度续跑。',
    }
  }
  if (/(permission denied \(publickey\)|authentication failed for|could not read username for|repository not found|gh auth login|git_auth_required)/i.test(sample)) {
    return { code: 'GIT_AUTH_REQUIRED', message: '验收机拉取私有 Git 仓库缺少授权（需在验收机执行一次 gh auth login 或配置 SSH 密钥）。' }
  }
  return null
}
