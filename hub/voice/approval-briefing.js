import { basename } from 'node:path'
import { normalizeVoiceLang } from '../voice-harness.js'

export const FOCUS_APPROVAL_TTL_MS = 120_000
const SLOT_ZH_MAP = {
  一: 1, 幺: 1,
  二: 2, 两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}
const OPTION_LETTER_MAP = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }

const SLOT_EN_MAP = { first: 1, one: 1, second: 2, two: 2, third: 3, three: 3, fourth: 4, four: 4, fifth: 5, five: 5 }

function parseSmallZhOrDigit(token = '') {
  const t = String(token || '').trim().toLowerCase()
  if (!t) return 0
  if (/^[1-9]$/.test(t)) return Number(t)
  return SLOT_ZH_MAP[t] || SLOT_EN_MAP[t] || 0
}

/**
 * Extract an explicit approval queue slot number (1..9) from spoken text,
 * e.g. "放行1号", "拒绝二号", "第一条允许", "#2 批准", "approve number 2", "reject #1" -> 1/2/1/2/2/1.
 * Carefully avoids matching option choices like "选第二个" or "选项2" or "option 2".
 */
export function extractSpokenSlotNumber(text = '') {
  const raw = String(text ?? '').trim()
  if (!raw) return 0
  const m1 = /(?:第\s*([1-9一二两三四五六七八九])\s*(?:条|号)|([1-9一二两三四五六七八九])\s*号|#([1-9])\b|\b(?:slot|number|approval)\s*#?([1-9])\b)/i.exec(raw)
  if (m1) {
    return parseSmallZhOrDigit(m1[1] || m1[2] || m1[3] || m1[4])
  }
  const m2 = /(?:批准|放行|放心|拒绝|取消|同意|允许|跳过|驳回)\s*(?:第\s*)?([1-9一二两三四五六七八九])(?:\s*(?:号|条|个))?(?!\s*(?:项|选项|方案))/i.exec(raw)
  if (m2) {
    return parseSmallZhOrDigit(m2[1])
  }
  const m3 = /\b(?:approve|allow|reject|deny|cancel|skip)\s+(?:number\s+|#)?([1-9]|one|two|three|four|five)\b(?!\s*option)/i.exec(raw)
  if (m3) {
    return parseSmallZhOrDigit(m3[1])
  }
  return 0
}

/**
 * Extract an explicit spoken choice/option index (1..9) from text,
 * e.g. "选第二个", "选项2", "选B", "方案三", "option 2", "pick the second option" -> 2/2/2/3/2/2.
 */
export function extractSpokenOptionIndex(text = '') {
  const raw = String(text ?? '').trim()
  if (!raw) return 0
  const mNum = /(?:选择?|选项|方案)\s*(?:第\s*)?([1-9一二两三四五六七八九])(?:\s*(?:个|项))?|第\s*([1-9一二两三四五六七八九])\s*(?:个选项|项|个方案)|\boption\s*([1-9]|one|two|three|four|five)\b|\b(?:choose|pick|select)\s+(?:the\s+)?(first|second|third|fourth|fifth)(?:\s+(?:one|option))?\b|\b(first|second|third|fourth|fifth)\s+option\b/i.exec(raw)
  if (mNum) {
    return parseSmallZhOrDigit(mNum[1] || mNum[2] || mNum[3] || mNum[4] || mNum[5])
  }
  const mLetter = /(?:选择?|选项|方案|\boption)\s*([a-fA-F])(?![a-zA-Z0-9])/i.exec(raw)
  if (mLetter) {
    return OPTION_LETTER_MAP[mLetter[1].toLowerCase()] || 0
  }
  return 0
}

export function sanitizeTextForVoiceBriefing(rawText = '', maxChars = 120) {
  let s = String(rawText ?? '')
  if (!s.trim()) return ''
  // Strip fenced code blocks and inline code
  s = s.replace(/```[\s\S]*?```/g, ' ')
  s = s.replace(/`([^`]{1,40})`/g, '$1').replace(/`[^`]+`/g, ' ')
  // Replace markdown links with display text only
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  // Strip URLs, absolute paths, and long hex hashes
  s = s.replace(/https?:\/\/[^\s)]+/gi, ' ')
  s = s.replace(/(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|\/opt\/|[A-Za-z]:\\)[^\s,，。;；)]+/g, ' ')
  s = s.replace(/\b[0-9a-f]{12,64}\b/gi, ' ')
  // Strip markdown formatting symbols
  s = s.replace(/[#>*_~|]+/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length <= maxChars) return s
  // Prefer stopping cleanly at sentence boundary
  const head = s.slice(0, maxChars)
  const stopIdx = Math.max(
    head.lastIndexOf('。'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？'),
    head.lastIndexOf('；'),
    head.lastIndexOf('. '),
    head.lastIndexOf('! '),
    head.lastIndexOf('? '),
  )
  if (stopIdx >= Math.floor(maxChars * 0.45)) {
    return head.slice(0, stopIdx + 1).trim()
  }
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(head)
  return hasCjk ? `${head.trim()}。` : `${head.trim()}.`
}

export function computeDenyOptionIndex(approval = {}) {
  const opts = Array.isArray(approval?.options) ? approval.options : []
  for (let i = 0; i < opts.length; i += 1) {
    const o = opts[i]
    const label = String(typeof o === 'string' ? o : (o?.label || '')).trim().toLowerCase()
    if (/^(no\b|deny\b|reject\b|skip\b|拒绝|取消)/.test(label)) {
      return Number(o?.index) || (i + 1)
    }
  }
  return opts.length === 2 ? 2 : 4
}

function extractCleanFileBasename(raw = '') {
  const s = String(raw || '').trim().replace(/^["'`]|["'`]$/g, '')
  if (!s) return ''
  // Match paths like ../../foo/bar.html, /Users/.../app.ts, or "File foo/bar.js"
  const pathMatch = /(?:^|[\s:'"`])((?:\/|\.{1,2}\/|~\/)?(?:[A-Za-z0-9._@-]+\/)*[A-Za-z0-9._@-]+\.[A-Za-z0-9]{1,10})(?:$|[\s:'"`,?)])/.exec(s)
  if (!pathMatch) return ''
  const base = basename(pathMatch[1])
  return base && base.length <= 48 ? base : ''
}

function describeFileKind(fileName = '') {
  const lower = String(fileName || '').toLowerCase()
  if (/\.(html?|htm)$/.test(lower)) return '网页文件'
  if (/\.(css|scss|less)$/.test(lower)) return '样式文件'
  if (/\.(json|ya?ml|toml|ini|env|plist|conf)$/.test(lower)) return '配置文件'
  if (/\.(md|txt|rst)$/.test(lower)) return '文档'
  if (/\.(png|jpe?g|webp|gif|svg|mp4|mov|mp3|wav)$/.test(lower)) return '媒体文件'
  if (/\.(m?js|cjs|tsx?|py|swift|go|rs|java|kt|rb|php|sh|sql)$/.test(lower)) return '代码文件'
  return '文件'
}

/**
 * Deterministically inspect the FULL command + metadata to extract ground-truth side effects.
 * Used BOTH to guard fast-path rules (never simplifying chained/dangerous commands) AND to
 * post-validate LLM explanations so an AI can NEVER downplay or hide destructive actions.
 */
export function detectApprovalCommandEffects(approval = {}) {
  const toolName = String(approval?.toolName || approval?.tool || '').trim().toLowerCase()
  const promptTitle = String(approval?.promptTitle || approval?.title || '').trim()
  const rawCmd = String(approval?.fullCommand || approval?.commandLine || approval?.command || '').trim()
  const collapsedCmd = rawCmd.replace(/\\\r?\n\s*/g, ' ').trim()
  const fullBlob = `${toolName} ${promptTitle} ${collapsedCmd}`.replace(/\s+/g, ' ')

  // Strip single/double quoted strings when checking shell chaining operators (`&&`, `||`, `;`, `|`, `>`, `$(`, `` ` ``)
  const unquotedCmd = collapsedCmd
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
  const isCompound =
    /\r|\n/.test(rawCmd)
    || /&&|\|\||;|`|\$\(/.test(unquotedCmd)
    || /(?:^|[^|])\|(?:[^|]|$)/.test(unquotedCmd)
    || /(?:^|[^2>])>{1,2}\s*\S/.test(unquotedCmd)

  const hasDelete =
    /\b(?:rm|rmdir|unlink|shred|truncate)\b/i.test(fullBlob)
    || /\bdrop\s+(?:table|database|schema|index|view|user|role)\b/i.test(fullBlob)
    || /\balter\s+table\b[^\n]*\bdrop\b/i.test(fullBlob)
    || /\bdelete\s+from\b/i.test(fullBlob)
    || /\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*f|branch\s+-D|checkout\s+--\s+\.)\b/i.test(fullBlob)
    || /--delete\b|-delete\b/i.test(fullBlob)
    || /\b(?:os\.remove|os\.unlink|shutil\.rmtree|rmSync|unlinkSync)\b/i.test(fullBlob)

  const hasSudoOrSystem =
    /\b(?:sudo|chmod|chown|launchctl|systemctl|service\s+\S+\s+(?:restart|stop)|kill\b|pkill\b|killall\b|shutdown|reboot|halt|mkfs|dd\s+if=)\b/i.test(fullBlob)

  const hasRemoteOrDeploy =
    /\b(?:git\s+push|(?:npm|yarn|pnpm)\s+publish|gcloud\s+(?:compute\s+ssh|run\s+deploy|app\s+deploy|functions\s+deploy|storage\s+rm)|kubectl\s+(?:apply|delete|exec|rollout)|helm\s+(?:install|upgrade|uninstall)|terraform\s+(?:apply|destroy)|docker\s+push|vercel\b|fly\s+deploy|wrangler\s+deploy|railway\s+up|ssh\b|scp\b|rsync\b)\b/i.test(fullBlob)
    || /deploy[-_a-z0-9]*\.sh\b/i.test(fullBlob)
    || /\bdeploy\b[^\n]*(?:prod|production|live|main|vm|server)\b/i.test(fullBlob)

  const hasForce =
    /(?:--force(?:-with-lease)?|\b-rf\b|\b-fr\b|--hard\b)/i.test(fullBlob)
    || (/\b(?:rm|git\s+(?:push|clean|branch|checkout))\b/i.test(fullBlob) && /\s-[a-z]*f\b/i.test(fullBlob))

  const hasInlineScript =
    /\b(?:sh|bash|zsh|ruby|perl)\s+-[ce]\b|\bpython(?:\d+(?:\.\d+)*)?\s+-c\b|\bnode\s+-e\b|\bbase64\s+(?:-d|--decode)\s*\|/i.test(fullBlob)

  const hasWriteOrModify =
    /^(?:edit|edit_file|write|write_file|write_to_file|replace_file_content|multi_replace_file_content|patch)$/i.test(toolName)
    || /\b(?:sed\s+-i|mv\b|cp\b|mkdir\b|touch\b|git\s+(?:commit|add|checkout|merge|rebase|stash|revert|tag)|(?:npm|pnpm|yarn|pip3?|brew)\s+(?:install|add|uninstall|remove|upgrade)|os\.replace|os\.rename|writeFile)/i.test(fullBlob)
    || /(?:^|[^2>])>{1,2}\s*\S/.test(unquotedCmd)

  const isReadOnlyTool = /^(?:read|read_file|view_file|list_dir|list_files|grep|grep_search|find_by_name|search|glob|get_status)$/i.test(toolName)
  const isReadOnlySafe =
    approval?.riskLevel !== 'L2'
    && !hasDelete
    && !hasSudoOrSystem
    && !hasRemoteOrDeploy
    && !hasForce
    && !hasInlineScript
    && !hasWriteOrModify
    && (isReadOnlyTool || (!isCompound && /^(?:git\s+(?:status|diff|log|branch(?:\s+-[av])?|show)\b|ls\b|cat\b|head\b|tail\b|grep\b|rg\b|ps\b|lsof\b|pwd\b|which\b|whoami\b|uname\b|df\b|du\b|wc\b)/i.test(collapsedCmd)))

  return {
    isCompound,
    hasDelete,
    hasSudoOrSystem,
    hasRemoteOrDeploy,
    hasForce,
    hasInlineScript,
    hasWriteOrModify,
    isReadOnlySafe,
  }
}

/**
 * Layer 1 deterministic safe translator:
 * - Produces instant 0ms plain-Chinese explanations ONLY for unambiguous single actions (confident: true).
 * - For compound, inline-script, or high-risk commands, produces a strictly conservative truthful fallback
 *   with `confident: false` so Layer 2 (DeepSeek Flash) can explain details while bounded by safety guards.
 */
export function translateApprovalDeterministic(approval = {}, lang = 'zh') {
  const isEn = normalizeVoiceLang(lang) === 'en'
  const effects = detectApprovalCommandEffects(approval)
  const toolName = String(approval?.toolName || approval?.tool || '').trim().toLowerCase()
  const promptTitle = String(approval?.promptTitle || approval?.title || '').trim()
  const rawCmd = String(approval?.fullCommand || approval?.commandLine || approval?.command || '').trim()
  const collapsedCmd = rawCmd.replace(/\\\r?\n\s*/g, ' ').trim()
  const isL2 = approval?.riskLevel === 'L2'

  // 1. Browser file upload prompts: e.g. `Allow upload "lumo.png" to https://studio.tripo3d.ai?`
  const uploadMatch = /upload\s+["']?([^"'\s?]+)["']?\s+to\s+https?:\/\/([^/\s?]+)/i.exec(promptTitle)
  if (uploadMatch) {
    return {
      summary: isEn
        ? `wants to upload file "${uploadMatch[1]}" to ${uploadMatch[2]}`
        : `想把文件「${uploadMatch[1]}」上传到网站 ${uploadMatch[2]}`,
      confident: true,
      effects,
    }
  }

  // 2. Explicit file read/edit/write tool calls (e.g. `edit` / `read_file` / `File ../../index.html`)
  const isFileReadTool = /^(?:read|read_file|view_file|view_file_outline|view_code_item)$/i.test(toolName)
  const isFileWriteTool = /^(?:edit|edit_file|write|write_file|write_to_file|replace_file_content|multi_replace_file_content|patch)$/i.test(toolName)
  const isFilePrompt = /^file\s+/i.test(promptTitle)
  if ((isFileReadTool || isFileWriteTool || isFilePrompt) && !effects.hasDelete && !effects.hasSudoOrSystem && !effects.hasRemoteOrDeploy) {
    const fileName = extractCleanFileBasename(collapsedCmd) || extractCleanFileBasename(promptTitle)
    if (fileName) {
      const kind = describeFileKind(fileName)
      if (isFileReadTool) {
        return {
          summary: isEn
            ? `wants to read file "${fileName}" (read-only)`
            : `想查看${kind}「${fileName}」（只读，不改文件）`,
          confident: true,
          effects,
        }
      }
      return {
        summary: isEn
          ? `wants to edit file "${fileName}"`
          : `想修改${kind}「${fileName}」`,
        confident: true,
        effects,
      }
    }
  }

  // 3. Single, non-compound, non-L2 everyday dev commands -> 0ms instant plain Chinese/English!
  if (!effects.isCompound && !isL2 && collapsedCmd) {
    if (/^git\s+(?:status|diff|log|show)\b/i.test(collapsedCmd)) {
      return {
        summary: isEn
          ? 'wants to check git status and commit history (read-only)'
          : '想查看当前代码改动和提交记录（只读，不改文件）',
        confident: true,
        effects,
      }
    }
    if (/^(?:ls|cat|head|tail|grep|rg|ps|lsof|pwd|which|df|du)\b/i.test(collapsedCmd) && effects.isReadOnlySafe) {
      return {
        summary: isEn
          ? 'wants to inspect local files or processes (read-only)'
          : '想查看本地文件或进程状态（只读，不改文件）',
        confident: true,
        effects,
      }
    }
    if (/^(?:npm\s+(?:run\s+)?test|pnpm\s+test|yarn\s+test|node\s+--test|pytest|vitest|jest|cargo\s+test|go\s+test)\b/i.test(collapsedCmd)) {
      return {
        summary: isEn ? 'wants to run automated project tests' : '想运行项目自动化测试',
        confident: true,
        effects,
      }
    }
    if (/^(?:npm\s+run\s+build|pnpm\s+build|yarn\s+build|vite\s+build|tsc\b|cargo\s+build|go\s+build|xcodebuild\b)/i.test(collapsedCmd)) {
      return {
        summary: isEn ? 'wants to build and compile the project' : '想构建编译当前项目代码',
        confident: true,
        effects,
      }
    }
    if (/^git\s+(?:add|commit)\b/i.test(collapsedCmd)) {
      return {
        summary: isEn ? 'wants to commit local changes to Git' : '想把本地代码改动提交到 Git 仓库',
        confident: true,
        effects,
      }
    }
    if (/^git\s+push\b/i.test(collapsedCmd) && !effects.hasForce) {
      return {
        summary: isEn ? 'wants to push local commits to the remote repository' : '想把本地提交推送到远程代码仓库',
        confident: true,
        effects,
      }
    }
    if (/^(?:npm|pnpm|yarn|pip3?|brew)\s+(?:install|add)\b/i.test(collapsedCmd)) {
      return {
        summary: isEn ? 'wants to install project dependencies' : '想安装项目所需的依赖包',
        confident: true,
        effects,
      }
    }
  }

  // 4. Conservative truthful fallback for complex / chained / high-risk commands (`confident: false` -> Layer 2 LLM)
  if (effects.hasDelete && effects.hasForce) {
    return {
      summary: isEn
        ? 'wants to run a terminal command with forced deletion or irreversible overwrite — please confirm carefully'
        : '想执行包含强制删除或不可逆覆盖的终端命令，请谨慎确认',
      confident: false,
      effects,
    }
  }
  if (effects.hasDelete) {
    return {
      summary: isEn
        ? 'wants to run a command that deletes or clears data — please confirm carefully'
        : '想执行包含删除或清空操作的终端命令，请谨慎确认',
      confident: false,
      effects,
    }
  }
  if (effects.hasRemoteOrDeploy && effects.hasSudoOrSystem) {
    return {
      summary: isEn
        ? 'wants to use admin privileges for a remote server or production deployment — please confirm carefully'
        : '想用管理员权限操作远程服务器或部署线上服务，请谨慎确认',
      confident: false,
      effects,
    }
  }
  if (effects.hasRemoteOrDeploy) {
    if (isEn) {
      const suffix = effects.hasForce ? ' (with force overwrite)' : ''
      return { summary: `wants to push, connect remotely, or deploy${suffix}`, confident: false, effects }
    }
    const suffix = effects.hasForce ? '（含强制覆盖参数）' : ''
    return { summary: `想执行远程推送、连接或部署上线的终端命令${suffix}`, confident: false, effects }
  }
  if (effects.hasSudoOrSystem) {
    return {
      summary: isEn
        ? 'wants to run a command with admin or system-level privileges — please confirm carefully'
        : '想使用管理员或系统级权限执行终端命令，请谨慎确认',
      confident: false,
      effects,
    }
  }
  if (effects.hasInlineScript) {
    return {
      summary: isEn
        ? 'wants to execute an inline script — consider checking details before approving'
        : '想运行一段内联脚本命令，建议确认具体内容后再放行',
      confident: false,
      effects,
    }
  }
  if (effects.isCompound) {
    return {
      summary: isEn ? 'wants to run multiple chained terminal commands' : '想连续执行多条组合终端命令',
      confident: false,
      effects,
    }
  }

  // Fallback cleanup for remaining human/tool prompts
  const fallbackRaw = promptTitle || collapsedCmd || toolName || (isEn ? 'tool confirmation' : '工具执行确认')
  const cleaned = sanitizeTextForVoiceBriefing(
    fallbackRaw
      .replace(/^Allow\s+/i, isEn ? 'wants to allow ' : '请求允许 ')
      .replace(/\bBypassSandbox\b/gi, '')
      .replace(/Antigravity ACP permission request/gi, '')
      .trim(),
    68,
  )
  return {
    summary: cleaned || (isEn ? 'wants to run a local development action' : '请求执行一项本地开发操作'),
    confident: false,
    effects,
  }
}

const DOWNPLAY_SAFETY_RE = /(只读|无风险|没有风险|零风险|很安全|完全安全|安全无害|不会修改|不改文件|不影响任何|\b(?:read-?only|no\s+risk|zero\s+risk|completely\s+safe|harmless|won't\s+modify)\b)/i
const DELETE_MENTION_RE = /(删|清|移除|重置|覆盖|破坏|销毁|清空|丢弃|\b(?:delete|deletes|deleting|remove|removes|wipe|clear|reset|drop|truncate|destroy|overwrite)\b)/i
const FORCE_MENTION_RE = /(强|覆盖|不可逆|硬重置|清空|\b(?:force|forced|overwrite|irreversible|hard\s+reset|destructive)\b)/i
const SYSTEM_PRIV_MENTION_RE = /(管理员|系统|重启|权限|停止|终止|关闭|提权|后台进程|守护进程|杀掉|\b(?:sudo|admin|administrator|root|system|privilege|restart|kill|terminate|service|daemon)\b)/i
const REMOTE_DEPLOY_MENTION_RE = /(远|云|服务器|线上|上线|部署|推送|发布|GitHub|上传|同步|连接|远程|\b(?:remote|cloud|server|prod|production|deploy|deployment|push|publish|github|upload|sync|ssh|live)\b)/i

/**
 * Post-validator for LLM-generated approval explanations.
 * Guarantees an LLM can NEVER downplay a risky command as "只读/无风险" / "read-only/safe"
 * or silently omit deletion, force-overwrite, sudo/system privileges, or remote/production deployment!
 */
export function validateHumanApprovalExplanation(rawCandidate = '', approval = {}, effectsArg = null) {
  const effects = effectsArg || detectApprovalCommandEffects(approval)
  const rawStr = String(rawCandidate || '').trim()
  // Reject raw shell / path leakage BEFORE sanitization masks it
  if (/\/Users\/|\/var\/lib\/|&&|--[a-z]+=/i.test(rawStr)) {
    return { ok: false, text: '', rejectReason: 'raw_cli_leak' }
  }
  const cleaned = sanitizeTextForVoiceBriefing(
    rawStr
      .replace(/^(?:第?\d+号(?:高危)?待审批[，,：:\s]*)/, '')
      .replace(/^(?:(?:high-?risk\s+)?approval\s*#?\d+[,:\s]*)/i, '')
      .replace(/[。！!?\s]*(?:如需放行)?请(?:直接)?说[^。！？!?]*[。！？!?]?$/g, '')
      .replace(/[.!?\s]*(?:say\s+approve|say\s+reject)[^.!?]*[.!?]?$/gi, '')
      .trim(),
    110,
  )

  if (!cleaned || cleaned.length < 6) {
    return { ok: false, text: '', rejectReason: 'too_short' }
  }

  const hasAnyRiskOrMutation =
    approval?.riskLevel === 'L2'
    || effects.hasDelete
    || effects.hasSudoOrSystem
    || effects.hasRemoteOrDeploy
    || effects.hasForce
    || effects.hasInlineScript
    || effects.hasWriteOrModify

  if (hasAnyRiskOrMutation && DOWNPLAY_SAFETY_RE.test(cleaned)) {
    return { ok: false, text: '', rejectReason: 'downplayed_risk' }
  }
  if (effects.hasDelete && !DELETE_MENTION_RE.test(cleaned)) {
    return { ok: false, text: '', rejectReason: 'omitted_delete' }
  }
  if (effects.hasForce && (effects.hasDelete || effects.hasRemoteOrDeploy) && !FORCE_MENTION_RE.test(cleaned)) {
    return { ok: false, text: '', rejectReason: 'omitted_force' }
  }
  if (effects.hasSudoOrSystem && !SYSTEM_PRIV_MENTION_RE.test(cleaned)) {
    return { ok: false, text: '', rejectReason: 'omitted_system_priv' }
  }
  if (effects.hasRemoteOrDeploy && !REMOTE_DEPLOY_MENTION_RE.test(cleaned)) {
    return { ok: false, text: '', rejectReason: 'omitted_remote_deploy' }
  }

  return { ok: true, text: cleaned }
}

export function formatApprovalBriefingSpeech(approval = {}, { totalCount = 1, humanSummary = '', lang = 'zh', replyMode = 'live' } = {}) {
  if (!approval) return ''
  const isEn = normalizeVoiceLang(lang) === 'en'
  const cleanReplyMode = ['siri_announce', 'siri_wake', 'live'].includes(String(replyMode || '').trim().toLowerCase())
    ? String(replyMode).trim().toLowerCase()
    : 'live'
  const slot = Number(approval.slot) || 1
  const host = String(approval.hostName || approval.hostId || (isEn ? 'your computer' : '电脑')).trim()
  const sess = String(approval.sessionTitle || '').trim()
  const who = isEn
    ? (sess && sess !== approval.title ? `${host} (${sess})` : host)
    : (sess && sess !== approval.title ? `${host}的${sess}` : host)
  const slotTag = isEn ? `#${slot}` : `${slot}号`

  if (approval.kind === 'question' && Array.isArray(approval.questions) && approval.questions.length > 0) {
    const q = approval.questions[0] || {}
    const qText = sanitizeTextForVoiceBriefing(q.question || approval.promptTitle || approval.title || (isEn ? 'needs your choice' : '需要你选择'), 84)
    const opts = Array.isArray(q.options) ? q.options.slice(0, 4) : []
    if (isEn) {
      const optStr = opts
        .map((o, i) => `Option ${i + 1}, ${sanitizeTextForVoiceBriefing(typeof o === 'string' ? o : (o?.label || ''), 32)}`)
        .filter(Boolean)
        .join('; ')
      if (cleanReplyMode === 'siri_announce') {
        const prefix = totalCount > 1 ? `${slotTag} · ${host}: ` : `${host}: `
        return `${prefix}${qText}${optStr ? `. ${optStr}` : ''}`
      }
      const suffix = cleanReplyMode === 'siri_wake'
        ? 'Mic is off in background. Say Hey Siri reply in PocketAgents, or tap the notification.'
        : (totalCount > 1 ? `Say #${slot} and which option to pick.` : 'Say which option to pick.')
      return `Question ${slotTag} from ${who}: ${qText}${optStr ? `. ${optStr}. ` : '. '}${suffix}`
    }
    const optStr = opts
      .map((o, i) => `选项${i + 1}，${sanitizeTextForVoiceBriefing(typeof o === 'string' ? o : (o?.label || ''), 24)}`)
      .filter(Boolean)
      .join('；')
    if (cleanReplyMode === 'siri_announce') {
      const prefix = totalCount > 1 ? `${slotTag} · ${host}：` : `${host}：`
      return `${prefix}${qText}${optStr ? `。${optStr}` : ''}`
    }
    const suffix = cleanReplyMode === 'siri_wake'
      ? '当前后台未开麦，可喊 Siri 回复审批，或点通知选择。'
      : (totalCount > 1 ? `请说${slotTag}选第几个。` : '请直接说选第几个。')
    return `${slotTag}提问，${who}问你：${qText}${optStr ? `。${optStr}。` : '。'}${suffix}`
  }

  const cleanSummary = (String(humanSummary || '').trim() || translateApprovalDeterministic(approval, lang).summary)
    .replace(/[。！？.!?]+$/g, '')
    .trim()
  const opts = Array.isArray(approval.options) ? approval.options : []

  if (isEn) {
    let optHint = ''
    if (opts.length > 2 && opts.length <= 4 && approval.kind !== 'approval') {
      optHint = `${opts
        .slice(0, 3)
        .map((o, i) => `Option ${i + 1} ${sanitizeTextForVoiceBriefing(typeof o === 'string' ? o : (o?.label || ''), 20)}`)
        .join(', ')}. `
    }
    if (cleanReplyMode === 'siri_announce') {
      const multiPrefix = totalCount > 1 ? `${slotTag} · ` : ''
      if (approval.riskLevel === 'L2') {
        return `${multiPrefix}High-risk (${host}): ${cleanSummary} (PIN required)`
      }
      return `${multiPrefix}${host}: ${cleanSummary}${optHint ? `. ${optHint.trim()}` : ''}`
    }
    if (approval.riskLevel === 'L2') {
      if (cleanReplyMode === 'siri_wake') {
        return `High-risk approval ${slotTag} on ${who}: ${cleanSummary}. Tap the notification to confirm, or unlock for voice PIN.`
      }
      return `High-risk approval ${slotTag} on ${who}: ${cleanSummary}. Say approve ${slotTag} for a confirmation PIN, or say reject.`
    }
    const replyCue = cleanReplyMode === 'siri_wake'
      ? 'Mic is off in background. Say Hey Siri approve in PocketAgents, or tap the notification.'
      : (totalCount > 1 ? `Say approve ${slotTag} or reject ${slotTag}.` : 'Say approve or reject.')
    return `Approval ${slotTag} on ${who}: ${cleanSummary}. ${optHint}${replyCue}`
  }

  let optHint = ''
  if (opts.length === 2) {
    optHint = '选项1允许，选项2拒绝。'
  } else if (opts.length > 2 && opts.length <= 4 && approval.kind !== 'approval') {
    optHint = `${opts
      .slice(0, 3)
      .map((o, i) => `选项${i + 1}${sanitizeTextForVoiceBriefing(typeof o === 'string' ? o : (o?.label || ''), 16)}`)
      .join('，')}。`
  }

  if (cleanReplyMode === 'siri_announce') {
    const multiPrefix = totalCount > 1 ? `${slotTag} · ` : ''
    if (approval.riskLevel === 'L2') {
      return `${multiPrefix}⚠️ 高危（${host}）：${cleanSummary}（需确认码）`
    }
    const extraChoiceHint = opts.length > 2 && opts.length <= 4 && approval.kind !== 'approval' ? `。${optHint.replace(/。$/, '')}` : ''
    return `${multiPrefix}${host}：${cleanSummary}${extraChoiceHint}`
  }

  if (approval.riskLevel === 'L2') {
    if (cleanReplyMode === 'siri_wake') {
      return `${slotTag}高危待审批，${who}：${cleanSummary}。高危操作请点通知确认，或亮屏语音核对确认码。`
    }
    return `${slotTag}高危待审批，${who}：${cleanSummary}。如需放行请说放行${slotTag}触发确认码，或说拒绝。`
  }
  const replyCue = cleanReplyMode === 'siri_wake'
    ? '当前后台未开麦，可喊 Siri 同意审批，或点通知确认。'
    : (totalCount > 1 ? `请说放行${slotTag}或拒绝${slotTag}。` : '请说放行或拒绝。')
  return `${slotTag}待审批，${who}：${cleanSummary}。${optHint}${replyCue}`
}

export function buildAmbiguousApprovalsReply(approvals = [], lang = 'zh') {
  const isEn = normalizeVoiceLang(lang) === 'en'
  if (isEn) {
    const list = approvals
      .slice(0, 4)
      .map(a => {
        const who = a.sessionTitle ? `${a.hostName} (${a.sessionTitle})` : a.hostName
        const desc = sanitizeTextForVoiceBriefing(a.promptTitle || a.title || a.toolName || 'pending action', 36)
        return `#${a.slot} on ${who}${desc ? `: ${desc}` : ''}`
      })
      .join('; ')
    return `There are ${approvals.length} pending approvals. Please specify the number so I don't mix them up: ${list}. Say approve or reject with the number.`
  }
  const list = approvals
    .slice(0, 4)
    .map(a => {
      const who = a.sessionTitle ? `${a.hostName}的${a.sessionTitle}` : a.hostName
      const desc = sanitizeTextForVoiceBriefing(a.promptTitle || a.title || a.toolName || '待确认', 28)
      return `${a.slot}号，${who}${desc ? `：${desc}` : ''}`
    })
    .join('；')
  return `当前有 ${approvals.length} 条待审批，为防批错请说编号：${list}。请说放行几号或拒绝几号。`
}

export function resolveApprovalTarget(userText = '', approvals = [], { focusedApproval = null, now = Date.now() } = {}) {
  const list = Array.isArray(approvals) ? approvals : []
  if (list.length === 0) return { status: 'empty', approval: null }
  const text = String(userText || '').trim()
  const upper = text.toUpperCase()

  // 1. Exact approval code match
  const byCode = list.find(a => a.code && upper.includes(a.code))
  if (byCode) return { status: 'matched', approval: byCode, reason: 'code' }

  // 2. Explicit spoken slot number ("1号", "第二条")
  const slot = extractSpokenSlotNumber(text)
  if (slot > 0) {
    const bySlot = list.find(a => Number(a.slot) === slot) || list[slot - 1] || null
    if (bySlot) return { status: 'matched', approval: bySlot, reason: 'slot' }
    return { status: 'not_found', slot, approval: null }
  }

  // 3. Unique session title / host name keyword match
  if (text.length >= 2) {
    const lower = text.toLowerCase()
    const matchedByName = list.filter(a => {
      const sess = String(a.sessionTitle || '').trim().toLowerCase()
      const host = String(a.hostName || '').trim().toLowerCase()
      const title = String(a.title || '').trim().toLowerCase()
      const hitSess = sess.length >= 2 && (lower.includes(sess) || (sess.length >= 4 && lower.includes(sess.slice(0, 3))))
      const hitHost = host.length >= 3 && lower.includes(host)
      const hitTitle = title.length >= 4 && lower.includes(title.slice(0, 6))
      return hitSess || hitHost || hitTitle
    })
    if (matchedByName.length === 1) {
      return { status: 'matched', approval: matchedByName[0], reason: 'name' }
    }
  }

  // 4. Single pending approval -> unambiguous!
  if (list.length === 1) {
    return { status: 'matched', approval: list[0], reason: 'sole' }
  }

  // 5. Multiple pending approvals -> ONLY use a fresh focusedApproval announced within 45s
  if (focusedApproval && focusedApproval.code) {
    const announcedAt = Number(focusedApproval.announcedAt) || 0
    const isFresh = announcedAt === 0 || (now - announcedAt <= FOCUS_APPROVAL_TTL_MS)
    if (isFresh) {
      const focused = list.find(
        a => a.code === String(focusedApproval.code).toUpperCase()
          && (!focusedApproval.hostId || a.hostId === focusedApproval.hostId),
      )
      if (focused) {
        return { status: 'matched', approval: focused, reason: 'focus' }
      }
    }
  }

  // 6. Ambiguous multi-approval -> NEVER guess!
  return { status: 'ambiguous', approval: null, approvals: list }
}

