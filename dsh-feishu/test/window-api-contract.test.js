import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const WEB_SRC = path.join(ROOT, 'hub', 'web', 'src')

function walkSourceFiles(dir) {
  const out = []
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkSourceFiles(full))
    else if (/\.(js|ts|tsx)$/.test(ent.name)) out.push(full)
  }
  return out.sort()
}

function extractObjectAssignWindowKeys(src) {
  const keys = new Set()
  const marker = 'Object.assign(window,'
  let searchFrom = 0
  while (true) {
    const idx = src.indexOf(marker, searchFrom)
    if (idx < 0) break
    const braceStart = src.indexOf('{', idx + marker.length)
    if (braceStart < 0) break
    let depth = 0
    let inSingle = false
    let inDouble = false
    let inTemplate = false
    let inLineComment = false
    let inBlockComment = false
    let escape = false
    let i = braceStart
    let lineStart = true
    let tokenBuf = ''
    for (; i < src.length; i += 1) {
      const ch = src[i]
      const next = src[i + 1]
      if (inLineComment) {
        if (ch === '\n') {
          inLineComment = false
          lineStart = true
          tokenBuf = ''
        }
        continue
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false
          i += 1
        }
        continue
      }
      if (escape) {
        escape = false
        continue
      }
      if (inSingle) {
        if (ch === '\\') escape = true
        else if (ch === "'") inSingle = false
        continue
      }
      if (inDouble) {
        if (ch === '\\') escape = true
        else if (ch === '"') inDouble = false
        continue
      }
      if (inTemplate) {
        if (ch === '\\') escape = true
        else if (ch === '`') inTemplate = false
        continue
      }
      if (ch === '/' && next === '/') {
        inLineComment = true
        continue
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true
        i += 1
        continue
      }
      if (ch === "'") { inSingle = true; continue }
      if (ch === '"') { inDouble = true; continue }
      if (ch === '`') { inTemplate = true; continue }
      if (ch === '{') {
        depth += 1
        continue
      }
      if (ch === '}') {
        depth -= 1
        if (depth === 0) break
        continue
      }
      if (depth === 1) {
        if (ch === '\n') {
          const m = tokenBuf.match(/^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*[,:(]/)
          if (m) keys.add(m[1])
          tokenBuf = ''
          lineStart = true
        } else if (lineStart) {
          tokenBuf += ch
        }
      }
    }
    if (tokenBuf) {
      const m = tokenBuf.match(/^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*[,:(]/)
      if (m) keys.add(m[1])
    }
    searchFrom = i + 1
  }
  return keys
}

function collectExportedWindowApis(files) {
  const exported = new Set()
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8')
    for (const k of extractObjectAssignWindowKeys(src)) {
      exported.add(k)
    }
    for (const m of src.matchAll(/\bwindow\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
      exported.add(m[1])
    }
    for (const m of src.matchAll(/\(window\s+as\s+any\)\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
      exported.add(m[1])
    }
  }
  return exported
}

function collectInlineDomHandlerCalls(files) {
  const builtins = new Set([
    'event', 'this', 'window', 'document', 'navigator', 'location', 'history',
    'console', 'Math', 'Date', 'JSON', 'Number', 'String', 'Boolean', 'Array',
    'Object', 'setTimeout', 'clearTimeout', 'encodeURIComponent', 'decodeURIComponent',
    'alert', 'confirm', 'prompt', 'void', 'return', 'if', 'else', 'try', 'catch',
    'const', 'let', 'var', 'true', 'false', 'null', 'undefined', 'new',
  ])
  const calls = new Map() // fnName -> Set<relPath>
  for (const file of files) {
    const rawSrc = fs.readFileSync(file, 'utf8')
    // Strip block comments and standalone line comments (preserving http:// URLs inside strings)
    const src = rawSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    const rel = path.relative(ROOT, file)
    for (const m of src.matchAll(/\bon(?:click|input|change|keydown|keyup|submit|load|error|loadedmetadata|paste|focus|blur|touchstart|touchend)="([^"]+)"/gi)) {
      const expr = m[1]
      // Strip template interpolations ${...} before parsing JS identifiers
      const stripped = expr.replace(/\$\{[^}]*\}/g, ' 0 ')
      for (const c of stripped.matchAll(/(?:^|[;\s!(&|,?:])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
        const fn = c[1]
        if (builtins.has(fn)) continue
        if (!calls.has(fn)) calls.set(fn, new Set())
        calls.get(fn).add(rel)
      }
    }
  }
  return calls
}

const REQUIRED_CRITICAL_WINDOW_APIS = [
  // Auth & Sync
  'getToken', 'authHeaders', 'apiFetch', 'submitAuthLogin', 'lockAndLogout',
  'applyHubState', 'getHubState', 'fetchState', 'connectSSE', 'manualReconnectNow',
  'forceHardUpgradeReload', '__dshVoiceApiFetch', '__dshGetVoiceAuthToken',
  // Session List & Navigation
  'getNormalizedSessions', 'findSessionGlobal', 'renderAll', 'renderSessionList',
  'renderProjectStrip', 'resetSessionFilters', 'switchTab', 'selectHost', 'selectProject',
  'openChat', 'rawCloseChat', 'closeMobileChat', 'openSessionActions', 'togglePinTargetSession',
  'toggleReadingTargetSession', 'markTargetSessionReadFinished', 'jumpToApprovalSession',
  'returnToInterruptedReading', 'dismissApprovalReturnBanner', 'saveInlineRename',
  'deleteTargetSession', 'shareTargetSession',
  // Chat, Composer, Approvals, Hydration & Speech
  'renderActiveChatStage', 'hydrateColdSessionTranscript', 'loadEarlierTranscript',
  'dispatchHostCommand', 'sendPromptToActiveSession', 'sendQuickFollowup', 'stopActiveSession',
  'sendApprovalDecision', 'selectAgyApprovalOption', 'submitAgyApproval',
  'toggleDshQuestionOption', 'submitDshQuestionAnswers', 'copyAssistantReply',
  'copyLatestAssistantReply', 'toggleSpeakAssistantReply', 'stopAssistantSpeech',
  'openAntigravityPluginSheet', 'openAntigravityRevertSheet', 'confirmAntigravityRevert',
  // Files, Media & Export
  'openInChatFileDrawer', 'openChangedFilesDrawer', 'openChatFileLink',
  'requestDirList', 'clickRealFileEntry', 'renderFilesTab', 'closeMainFilePreview',
  'openFileExportSheet', 'exportCurrentFileOriginal', 'exportCurrentMarkdownHtml',
  'openFullscreenHtmlFromPreview', 'closeFullscreenHtmlPreview', 'retryFilePreview',
  // New Task, Models, Settings, Voice, Push, Overlays
  'openNewTaskSheet', 'submitNewTask', 'openModelPickerSheet', 'selectModelFromPicker',
  'renderSettingsTab', 'openSettingsSubpage', 'closeSettingsSubpage',
  'openVoiceLab', 'openTriageDeckMode', 'closeTriageDeckMode',
  'subscribeIphonePush', 'disableIphonePush', '__dshHandleNativePushTap',
  'openSheet', 'closeSheet', 'dismissOverlay', 'setLangPreference', 'setThemePreference',
]

test('Wave 0 contract: every inline HTML handler in hub/web/src resolves to an exported window API', () => {
  const files = walkSourceFiles(WEB_SRC)
  const exported = collectExportedWindowApis(files)
  const inlineCalls = collectInlineDomHandlerCalls(files)

  assert.ok(exported.size >= 295, `expected >= 295 exported window APIs, got ${exported.size}`)

  const missingInline = []
  for (const [fn, where] of inlineCalls.entries()) {
    if (!exported.has(fn)) {
      missingInline.push(`${fn} (referenced in ${[...where].join(', ')})`)
    }
  }
  assert.deepEqual(
    missingInline,
    [],
    `Missing window exports for inline DOM handlers:\n  ${missingInline.join('\n  ')}`,
  )

  const missingCritical = REQUIRED_CRITICAL_WINDOW_APIS.filter(name => !exported.has(name))
  assert.deepEqual(
    missingCritical,
    [],
    `Missing critical window API exports: ${missingCritical.join(', ')}`,
  )

  // Every shorthand identifier in controller.js Object.assign(window, {...}) must be declared above it
  const ctrlSrc = fs.readFileSync(path.join(WEB_SRC, 'controller.js'), 'utf8')
  const assignMatch = ctrlSrc.match(/Object\.assign\(window,\s*\{([\s\S]*?)\n  \}\);/)
  assert.ok(assignMatch, 'controller.js must export APIs via Object.assign(window, {...})')
  const ctrlPrefix = ctrlSrc.slice(0, assignMatch.index)
  const undeclaredWindowShorthands = []
  for (const line of assignMatch[1].split('\n')) {
    const s = line.trim()
    if (!s || s.startsWith('//') || s.includes(':')) continue
    const id = s.replace(/,$/, '').trim()
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) continue
    if (!new RegExp(`\\b${id}\\b`).test(ctrlPrefix)) {
      undeclaredWindowShorthands.push(id)
    }
  }
  assert.deepEqual(
    undeclaredWindowShorthands,
    [],
    `Undeclared shorthand identifiers in controller.js Object.assign(window): ${undeclaredWindowShorthands.join(', ')}`,
  )
})

test('Wave 0 contract: package.json and deploy-vm.sh cover modular hub subdirectories', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const filesList = Array.isArray(pkg.files) ? pkg.files : []
  for (const requiredGlob of ['hub/*.js', 'hub/shared/**/*.js', 'hub/core/**/*.js', 'hub/voice/**/*.js']) {
    assert.ok(filesList.includes(requiredGlob), `package.json files missing "${requiredGlob}"`)
  }
  const deploySh = fs.readFileSync(path.join(ROOT, 'deploy-vm.sh'), 'utf8')
  for (const sub of ['hub/shared', 'hub/core', 'hub/voice']) {
    assert.ok(deploySh.includes(sub), `deploy-vm.sh missing "${sub}" packaging rule`)
  }
  assert.ok(deploySh.includes('Extracted tarball ESM graph verified OK'), 'deploy-vm.sh --dry-run must verify extracted tarball ESM imports')
})
