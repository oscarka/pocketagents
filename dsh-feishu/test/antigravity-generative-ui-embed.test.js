import assert from 'node:assert/strict'
import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createInlineMediaController } from '../../hub/web/src/media/inline-media.js'
import { createHtmlSandboxController } from '../../hub/web/src/media/html-sandbox-controller.js'
import {
  buildSandboxedHtmlSrcdoc,
  hasAntigravityTailwindUrl,
  isAntigravityGenerativeUiHtml,
} from '../../hub/web/src/utils/html-sandbox.js'
import {
  formatAssistantText,
  renderInlineMarkdown,
  renderMarkdown,
} from '../../hub/web/src/utils/markdown.ts'

const SAMPLE_AGY_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
  <style>
    .box-harness { background: color-mix(in srgb, var(--primary) 9%, var(--card)); border-color: color-mix(in srgb, var(--primary) 42%, var(--border)); }
  </style>
</head>
<body class="bg-transparent text-[var(--foreground)] antialiased p-0 m-0">
  <div class="py-1.5 space-y-2 min-w-0 text-xs">
    <div class="font-semibold text-sm text-[var(--foreground)]">图 1 · Harness 结构图</div>
    <div class="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2">
      <div class="text-[var(--muted-foreground)]">内容区</div>
    </div>
  </div>
  <script>
    const docHint = 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js';
    console.log(docHint);
  </script>
</body>
</html>`

test('1. Markdown parses standalone, self-closing, multiline, and inline <agent-embed> while ignoring code blocks and non-local URLs', () => {
  const pathA = '/Users/cc/.gemini/antigravity/brain/114da586-71ef-4b4a-bf66-30eb83b33ea3/harness_structure.html'
  const encA = encodeURIComponent(pathA)

  const md = [
    '下面是结构图：',
    '',
    `<agent-embed src="file://${pathA}"></agent-embed>`,
    '',
    '支持多行写法：',
    '<agent-embed',
    `  src='file:///Users/cc/work/flow_chart.html'`,
    '></agent-embed>',
    '',
    '行内反引号示例不应该被渲染：`<agent-embed src="file:///Users/cc/work/example.html"></agent-embed>`',
    '',
    '```html',
    '<agent-embed src="file:///Users/cc/work/fenced.html"></agent-embed>',
    '```',
    '',
    '外部恶意地址不应该被渲染：',
    '<agent-embed src="https://evil.example.com/phish.html"></agent-embed>',
    '<agent-embed src="javascript:alert(1)"></agent-embed>',
    '<agent-embed src="file:///Users/cc/work/secret.txt"></agent-embed>',
  ].join('\n')

  const out = formatAssistantText(md)

  // Real local HTML embeds render as interactive .md-agent-embed-card containers
  assert.ok(out.includes(`data-agent-embed-path="${pathA}"`), 'standalone file:// .html embed must render card')
  assert.ok(out.includes(`openChatFileLink('${encA}')`), 'card header button must wire openChatFileLink')
  assert.ok(out.includes('✨ harness_structure.html'))
  assert.ok(out.includes('data-agent-embed-path="/Users/cc/work/flow_chart.html"'), 'multiline single-quoted embed must render card')

  // Backtick code span & fenced code block stay literal escaped text
  assert.doesNotMatch(out, /data-agent-embed-path="\/Users\/cc\/work\/example\.html"/)
  assert.doesNotMatch(out, /data-agent-embed-path="\/Users\/cc\/work\/fenced\.html"/)
  assert.match(out, /<code>&lt;agent-embed src=&quot;file:\/\/\/Users\/cc\/work\/example\.html&quot;&gt;&lt;\/agent-embed&gt;<\/code>/)

  // External HTTP(S), javascript:, and non-HTML files are strictly rejected (never mounted as embeds)
  assert.doesNotMatch(out, /data-agent-embed-path="https:\/\/evil\.example\.com/)
  assert.doesNotMatch(out, /data-agent-embed-path="javascript:/)
  assert.doesNotMatch(out, /data-agent-embed-path="\/Users\/cc\/work\/secret\.txt"/)

  // Inline self-closing embed inside prose also works cleanly
  const inlineOut = renderInlineMarkdown('见图 <agent-embed src="file:///Users/cc/demo/mini.html" /> 说明')
  assert.ok(inlineOut.includes('class="md-agent-embed-card md-agent-embed-pending inline"'))
  assert.ok(inlineOut.includes('data-agent-embed-path="/Users/cc/demo/mini.html"'))
  assert.doesNotMatch(renderMarkdown('<agent-embed src="file:///Users/cc/demo/a.html" />'), /&lt;agent-embed/)
})

test('2. buildSandboxedHtmlSrcdoc rewrites allowlisted Antigravity Tailwind URL to Hub vendor proxy, injects semantic theme tokens, and preserves strict CSP', () => {
  assert.equal(hasAntigravityTailwindUrl(SAMPLE_AGY_HTML), true)
  assert.equal(isAntigravityGenerativeUiHtml(SAMPLE_AGY_HTML), true)
  assert.equal(isAntigravityGenerativeUiHtml('<html><body><h1>Plain Page</h1></body></html>'), false)

  // Light theme standalone preview
  const lightDoc = buildSandboxedHtmlSrcdoc(SAMPLE_AGY_HTML, {
    origin: 'https://harness.agentrun.vip',
    theme: 'light',
    lang: 'zh',
  })

  // Opening <script src="..."> rewritten to Hub same-origin vendor proxy
  assert.match(
    lightDoc,
    /<script\s+src="https:\/\/harness\.agentrun\.vip\/sandbox-vendor\/tailwindcss\.min\.js"><\/script>/,
  )
  // Inline <script> body mentioning gstatic string must NOT be corrupted
  assert.ok(
    lightDoc.includes("const docHint = 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js';"),
    'inline script body must stay verbatim',
  )
  // Strict CSP stays locked to Hub origin with zero external CDN loosening and zero exfiltration
  assert.match(
    lightDoc,
    /default-src 'self' https:\/\/harness\.agentrun\.vip 'unsafe-inline' 'unsafe-eval' data: blob:;/,
  )
  assert.doesNotMatch(lightDoc, /gstatic\.com[^']*Content-Security-Policy/i)
  assert.match(lightDoc, /connect-src 'none'; form-action 'none';/)

  // Antigravity theme stylesheet & light/standalone classes injected
  assert.match(lightDoc, /<style data-dsh-agy-theme="1">/)
  assert.match(lightDoc, /--foreground:\s*#0f172a;/)
  assert.match(lightDoc, /--muted-foreground:\s*#475569;/)
  assert.match(lightDoc, /--card-border:\s*#e2e8f0;/)
  assert.match(lightDoc, /--chart-1:\s*#2563eb;/)
  assert.match(lightDoc, /--chart-6:\s*#db2777;/)
  assert.match(lightDoc, /<html[^>]*class="[^"]*\blight\b[^"]*\bdsh-agy-standalone-flush\b/)
  assert.match(lightDoc, /data-dsh-agy-theme-sync="1"/)

  // Dark theme inline embed mode adds dsh-agy-inline + height reporter
  const darkInlineDoc = buildSandboxedHtmlSrcdoc(SAMPLE_AGY_HTML, {
    origin: 'https://harness.agentrun.vip',
    theme: 'dark',
    inlineEmbed: true,
    embedId: 'agyemb_7',
  })
  assert.match(darkInlineDoc, /<html[^>]*class="[^"]*\bdark\b[^"]*\bdsh-agy-inline\b/)
  assert.doesNotMatch(darkInlineDoc, /<html[^>]*class="[^"]*\bdsh-agy-standalone-flush\b/)
  assert.match(darkInlineDoc, /data-dsh-embed-sizer="1"/)
  assert.match(darkInlineDoc, /dsh:embed-height/)
  assert.match(darkInlineDoc, /embedId='agyemb_7'/)

  // Non-Antigravity regular HTML must NOT get Antigravity theme injection or loosened origin CSP
  const plainDoc = buildSandboxedHtmlSrcdoc('<!doctype html><html><head><script src="https://cdn.evil.com/x.js"></script></head><body>Hi</body></html>', {
    origin: 'https://harness.agentrun.vip',
    theme: 'light',
  })
  assert.doesNotMatch(plainDoc, /data-dsh-agy-theme/)
  assert.doesNotMatch(plainDoc, /sandbox-vendor/)
  assert.match(plainDoc, /default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:;/)
})

test('3. Hub /sandbox-vendor/tailwindcss.min.js caches upstream in RAM + disk, precompresses, falls back to stale disk, and blocks non-allowlisted paths', async () => {
  const tempCacheDir = await mkdtemp(join(tmpdir(), 'dsh-vendor-test-'))
  try {
    let fetchCount = 0
    const fakeTailwindJs = `/* tailwind mock runtime */\nwindow.__twLoaded = true;\n${'// padding\n'.repeat(200)}`
    const hub = new HubCore()
    const { dispatchRequest } = createHubServer({
      hub,
      token: 'vendor-test-secret-token-1234',
      requireToken: true,
      sandboxVendorCacheDir: tempCacheDir,
      sandboxVendorFetch: async url => {
        fetchCount += 1
        assert.equal(url, 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js')
        return new Response(fakeTailwindJs, { status: 200 })
      },
      logger: { info() {}, warn() {}, error() {} },
    })

    // Non-allowlisted / traversal paths strictly 404
    const bad1 = await dispatchRequest({ method: 'GET', url: '/sandbox-vendor/evil.js', headers: {} })
    const bad2 = await dispatchRequest({ method: 'GET', url: '/sandbox-vendor/../package.json', headers: {} })
    assert.equal(bad1.status, 404)
    assert.equal(bad2.status, 404)
    assert.equal(fetchCount, 0)

    // Concurrent first requests coalesce into ONE upstream fetch and serve without admin auth (for srcdoc Origin: null)
    const [r1, r2] = await Promise.all([
      dispatchRequest({ method: 'GET', url: '/sandbox-vendor/tailwindcss.min.js', headers: {} }),
      dispatchRequest({ method: 'GET', url: '/sandbox-vendor/tailwindcss.min.js', headers: {} }),
    ])
    assert.equal(r1.status, 200)
    assert.equal(r2.status, 200)
    assert.equal(fetchCount, 1, 'concurrent requests must coalesce into one upstream fetch')
    assert.equal(r1.headers['content-type'], 'application/javascript; charset=utf-8')
    assert.equal(r1.headers['cross-origin-resource-policy'], 'cross-origin')
    assert.ok(r1.precompressed?.gzBuf?.length > 0 && r1.precompressed?.brBuf?.length > 0)
    assert.equal(r1.buffer.toString('utf8'), fakeTailwindJs)

    // Repeat request hits RAM cache with 0 upstream calls
    const r3 = await dispatchRequest({ method: 'GET', url: '/sandbox-vendor/tailwindcss.min.js', headers: {} })
    assert.equal(r3.status, 200)
    assert.equal(fetchCount, 1)

    // Simulate Hub restart with stale disk cache + offline upstream -> still serves disk fallback!
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    await utimes(join(tempCacheDir, 'tailwindcss.min.js'), oldDate, oldDate)
    const { dispatchRequest: dispatchAfterRestart } = createHubServer({
      hub: new HubCore(),
      token: 'vendor-test-secret-token-1234',
      requireToken: true,
      sandboxVendorCacheDir: tempCacheDir,
      sandboxVendorFetch: async () => {
        throw new Error('network unreachable')
      },
      logger: { info() {}, warn() {}, error() {} },
    })
    const r4 = await dispatchAfterRestart({ method: 'GET', url: '/sandbox-vendor/tailwindcss.min.js', headers: {} })
    assert.equal(r4.status, 200, 'stale disk cache must serve gracefully when upstream is offline')
    assert.equal(r4.buffer.toString('utf8'), fakeTailwindJs)
  } finally {
    await rm(tempCacheDir, { recursive: true, force: true })
  }
})

test('4. Inline media controller hydrates <agent-embed> cards via /fs/stream, caches HTML, validates embed-height source, and handles errors', async () => {
  const fetched = []
  const messageListeners = []
  let mountedFrame = null

  const stageEl = {
    style: { minHeight: '200px' },
    _classes: new Set(['is-loading']),
    classList: {
      remove(c) { stageEl._classes.delete(c) },
      add(c) { stageEl._classes.add(c) },
      contains(c) { return stageEl._classes.has(c) },
      toggle(c, force) {
        const next = force === undefined ? !stageEl._classes.has(c) : Boolean(force)
        if (next) stageEl._classes.add(c)
        else stageEl._classes.delete(c)
        return next
      },
    },
    _html: '',
    get innerHTML() { return this._html },
    set innerHTML(val) {
      this._html = String(val || '')
      const idMatch = /data-dsh-embed-id="([^"]+)"/.exec(this._html)
      const pathMatch = /data-dsh-embed-path="([^"]+)"/.exec(this._html)
      if (idMatch) {
        mountedFrame = {
          embedId: idMatch[1],
          embedPath: pathMatch?.[1] || '',
          srcdoc: '',
          style: { height: '220px' },
          contentWindow: { __tag: 'legit-frame-win' },
          getAttribute(k) { return k === 'data-dsh-embed-path' ? this.embedPath : '' },
          closest(sel) { return sel === '.md-agent-embed-stage' ? stageEl : null },
        }
      } else {
        mountedFrame = null
      }
    },
    querySelector(sel) {
      if (mountedFrame && sel === `iframe[data-dsh-embed-id="${mountedFrame.embedId}"]`) return mountedFrame
      return null
    },
  }

  const cardNode = {
    isConnected: true,
    dataset: {},
    _classes: new Set(['md-agent-embed-card', 'md-agent-embed-pending']),
    classList: {
      remove(c) { cardNode._classes.delete(c) },
      add(c) { cardNode._classes.add(c) },
      contains(c) { return cardNode._classes.has(c) },
    },
    getAttribute(k) {
      if (k === 'data-agent-embed-path') return '/Users/cc/brain/harness_structure.html'
      return ''
    },
    querySelector(sel) {
      if (sel === '.md-agent-embed-stage') return stageEl
      return null
    },
  }

  const containerEl = {
    querySelectorAll(sel) {
      if (sel === '.md-agent-embed-pending[data-agent-embed-path]') {
        return cardNode._classes.has('md-agent-embed-pending') ? [cardNode] : []
      }
      return []
    },
  }

  const fakeWin = {
    innerWidth: 390,
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn)
    },
  }
  const fakeDoc = {
    querySelector(sel) {
      if (mountedFrame && sel === `iframe[data-dsh-embed-id="${mountedFrame.embedId}"]`) return mountedFrame
      return null
    },
  }

  const ctrl = createInlineMediaController({
    getHubState: () => ({ mediaTicket: 'mt_global' }),
    getLangPref: () => 'zh',
    getEffectiveTheme: () => 'dark',
    apiFetch: async url => {
      fetched.push(url)
      return {
        ok: true,
        status: 200,
        headers: {
          get(k) {
            if (k.toLowerCase() === 'x-dsh-sandbox-mt') return 'mt2.scoped_embed_ticket'
            if (k.toLowerCase() === 'x-dsh-resolved-path') return encodeURIComponent('/Users/cc/brain/harness_structure.html')
            return ''
          },
        },
        text: async () => SAMPLE_AGY_HTML,
      }
    },
    documentRef: fakeDoc,
    windowRef: fakeWin,
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  await ctrl.hydrateInlineChatImages(
    { id: 'agy-ide:conv1', hostId: 'mac-air', cwd: '/Users/cc/ws', artifacts: [] },
    containerEl,
  )
  // Wait for async hydration microtasks
  await new Promise(r => setTimeout(r, 20))

  assert.equal(fetched.length, 1)
  assert.match(fetched[0], /^\/api\/hosts\/mac-air\/fs\/stream\?/)
  assert.ok(mountedFrame, 'iframe must be mounted inside .md-agent-embed-stage')
  assert.match(mountedFrame.srcdoc, /https:\/\/harness\.agentrun\.vip\/sandbox-vendor\/tailwindcss\.min\.js/)
  assert.match(mountedFrame.srcdoc, /class="[^"]*\bdark\b[^"]*\bdsh-agy-inline\b/)
  assert.match(stageEl.innerHTML, /sandbox="allow-scripts allow-forms"/)
  assert.equal(stageEl._classes.has('is-loading'), false)

  // Spoofed postMessage from another source must be ignored
  assert.equal(messageListeners.length, 1)
  messageListeners[0]({
    source: { __tag: 'evil-window' },
    data: { type: 'dsh:embed-height', embedId: mountedFrame.embedId, height: 9999 },
  })
  assert.equal(mountedFrame.style.height, '220px', 'spoofed source must not resize iframe')

  // Legitimate frame postMessage resizes cleanly and clamps at mobile max (540px)
  messageListeners[0]({
    source: mountedFrame.contentWindow,
    data: { type: 'dsh:embed-height', embedId: mountedFrame.embedId, height: 412 },
  })
  assert.equal(mountedFrame.style.height, '418px')
  assert.equal(fakeWin.__dshAgentEmbedHeightCache['/Users/cc/brain/harness_structure.html'], 418)

  // Repeat hydration on re-render hits cache with ZERO extra fetches
  cardNode._classes.add('md-agent-embed-pending')
  await ctrl.hydrateInlineChatImages(
    { id: 'agy-ide:conv1', hostId: 'mac-air', cwd: '/Users/cc/ws', artifacts: [] },
    containerEl,
  )
  assert.equal(fetched.length, 1, 'cached embed HTML must not re-fetch on chat re-render')
})

test('5. html-sandbox-controller adapts overlay background to light/dark for Antigravity Generative UI while keeping dark default for regular HTML', () => {
  let theme = 'light'
  const overlayBody = { style: {}, _html: '', _frame: null, set innerHTML(v) { this._html = v; this._frame = { srcdoc: '' } }, get innerHTML() { return this._html }, querySelector() { return this._frame } }
  const overlay = { style: {} }
  const ctrl = createHtmlSandboxController({
    getLangPref: () => 'zh',
    getEffectiveTheme: () => theme,
    documentRef: {
      getElementById(id) {
        if (id === 'htmlPreviewOverlay') return overlay
        if (id === 'htmlPreviewOverlayBody') return overlayBody
        return null
      },
    },
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  ctrl.openFullscreenHtmlOverlay({ title: 'harness_structure.html', rawHtml: SAMPLE_AGY_HTML })
  assert.equal(overlayBody.style.background, '#ffffff', 'light theme Generative UI must use white surface')
  assert.match(overlayBody._frame.srcdoc, /class="[^"]*\blight\b/)

  theme = 'dark'
  ctrl.openFullscreenHtmlOverlay({ title: 'harness_structure.html', rawHtml: SAMPLE_AGY_HTML })
  assert.equal(overlayBody.style.background, '#0f172a', 'dark theme Generative UI must use dark surface')
  assert.match(overlayBody._frame.srcdoc, /class="[^"]*\bdark\b/)

  theme = 'light'
  ctrl.openFullscreenHtmlOverlay({ title: 'deck.html', rawHtml: '<html><body><h1>Slide</h1></body></html>' })
  assert.equal(overlayBody.style.background, '#0f172a', 'non-Antigravity HTML keeps dark canvas default')
})
