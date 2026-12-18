import assert from 'node:assert/strict'
import http from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { createFilePreviewController } from '../../hub/web/src/media/file-preview-controller.js'
import { createHtmlSandboxController } from '../../hub/web/src/media/html-sandbox-controller.js'
import { buildSandboxedHtmlSrcdoc } from '../../hub/web/src/utils/html-sandbox.js'

function httpRequestRaw(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          buffer: Buffer.concat(chunks),
        })
      })
    })
    req.on('error', reject)
    if (body !== null && body !== undefined) req.write(body)
    req.end()
  })
}

test('fs-tunnel accepts >256 KiB JSON fast-fs responses (4 MiB cap) without 413/502 truncation cliff', async () => {
  const hub = new HubCore({ tokenSecret: 'html-fast-test-secret' })
  const { server } = createHubServer({
    hub,
    token: 'html-fast-test-secret',
    requireToken: true,
    logger: { info() {}, warn() {}, error() {} },
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    hub.handleHeartbeat({
      hostId: 'mac-large-read',
      hostName: 'Mac Large Read',
      bridgeState: { tasks: [], approvals: [], workspaces: [] },
    })

    // Simulate a 256 KiB preview whose JSON-escaped payload is ~340 KiB (exceeded old 256 KiB route cap!)
    const bigContent = `${'"quote"\n'.repeat(32_000)}END_MARKER`
    let tunnelPostStatus = 0
    const unsub = hub.onHostFsRequest((_hid, fsReq) => {
      const jsonPayload = JSON.stringify({
        ok: true,
        hostId: 'mac-large-read',
        relPath: fsReq.path,
        name: 'big.txt',
        kind: 'text',
        size: bigContent.length,
        content: bigContent,
      })
      assert.ok(Buffer.byteLength(jsonPayload, 'utf8') > 300 * 1024, 'payload must exceed old 256 KiB cap')
      void httpRequestRaw(`${baseUrl}/api/fs-tunnel/${fsReq.reqId}`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer html-fast-test-secret',
          'content-type': 'application/json; charset=utf-8',
        },
        body: jsonPayload,
      }).then(r => {
        tunnelPostStatus = r.status
      })
    })

    const readRes = await httpRequestRaw(
      `${baseUrl}/api/hosts/mac-large-read/fs/read?path=big.txt`,
      { headers: { authorization: 'Bearer html-fast-test-secret' } },
    )
    unsub()

    assert.equal(tunnelPostStatus, 200, 'POST /api/fs-tunnel/:reqId must succeed for >256 KiB JSON payloads')
    assert.equal(readRes.status, 200)
    const parsed = JSON.parse(readRes.buffer.toString('utf8'))
    assert.equal(parsed.ok, true)
    assert.equal(parsed.content, bigContent)
  } finally {
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
  }
})

test('/fs/stream compresses HTML with gzip, preserves anti-XSS text/plain MIME, and serves repeat loads from 2 MiB Hub RAM cache', async () => {
  const hub = new HubCore({ tokenSecret: 'html-stream-cache-secret' })
  const { server } = createHubServer({
    hub,
    token: 'html-stream-cache-secret',
    requireToken: true,
    logger: { info() {}, warn() {}, error() {} },
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    hub.handleHeartbeat({
      hostId: 'mac-html',
      hostName: 'Mac HTML',
      bridgeState: { tasks: [], approvals: [], workspaces: [] },
    })

    // 1.7 MiB HTML document (verifies new 2 MiB Hub RAM cache cap works above old 1.5 MiB ceiling!)
    const slideChunk = '<section class="slide"><h1>Lookdev Deck</h1><p>High contrast Swiss grid layout.</p></section>\n'
    const htmlDoc = `<!doctype html><html><head><title>Deck</title></head><body><div class="stage">${slideChunk.repeat(19_000)}</div></body></html>`
    const htmlBuf = Buffer.from(htmlDoc, 'utf8')
    assert.ok(htmlBuf.length > 1.6 * 1024 * 1024 && htmlBuf.length < 2 * 1024 * 1024)

    let hostRequests = 0
    const unsub = hub.onHostFsRequest((_hid, fsReq) => {
      hostRequests += 1
      const meta = {
        ok: true,
        status: 200,
        hostId: 'mac-html',
        name: 'deck.html',
        mime: 'text/html; charset=utf-8',
        byteLength: htmlBuf.length,
        etag: '"etag-deck-v1"',
      }
      const metaB64 = Buffer.from(JSON.stringify(meta), 'utf8').toString('base64url')
      const bodyStream = Readable.from([htmlBuf.subarray(0, 65536), htmlBuf.subarray(65536)])
      const req = http.request(`${baseUrl}/api/fs-tunnel/${fsReq.reqId}`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer html-stream-cache-secret',
          'content-type': 'application/octet-stream',
          'content-length': String(htmlBuf.length),
          'x-fs-meta': metaB64,
        },
      })
      req.on('error', () => {})
      bodyStream.pipe(req)
    })

    // 1st request: streams from host, tees into Hub RAM cache, and gzips over the wire
    const res1 = await httpRequestRaw(
      `${baseUrl}/api/hosts/mac-html/fs/stream?path=lookdev%2Fdeck.html`,
      {
        headers: {
          authorization: 'Bearer html-stream-cache-secret',
          'accept-encoding': 'gzip',
        },
      },
    )
    assert.equal(res1.status, 200)
    assert.equal(hostRequests, 1)
    assert.equal(res1.headers['content-encoding'], 'gzip')
    assert.equal(res1.headers['content-type'], 'text/plain; charset=utf-8', 'active HTML MIME must be neutralized to text/plain')
    assert.match(String(res1.headers['content-security-policy'] || ''), /sandbox/)
    assert.ok(res1.buffer.length < htmlBuf.length * 0.1, 'gzip should heavily compress repetitive HTML')
    assert.equal(gunzipSync(res1.buffer).toString('utf8'), htmlDoc)

    // Allow stream tee completion callback to settle into Hub RAM cache
    await new Promise(r => setTimeout(r, 40))

    // 2nd request: must hit Hub RAM cache with ZERO extra host round-trips + gzip + safe MIME
    const res2 = await httpRequestRaw(
      `${baseUrl}/api/hosts/mac-html/fs/stream?path=lookdev%2Fdeck.html`,
      {
        headers: {
          authorization: 'Bearer html-stream-cache-secret',
          'accept-encoding': 'gzip',
        },
      },
    )
    assert.equal(res2.status, 200)
    assert.equal(hostRequests, 1, 'second HTML load must be served from Hub RAM cache without hitting Mac')
    assert.equal(res2.headers['x-dsh-hub-cache'], '1')
    assert.equal(res2.headers['content-encoding'], 'gzip')
    assert.equal(res2.headers['content-type'], 'text/plain; charset=utf-8')
    assert.equal(gunzipSync(res2.buffer).toString('utf8'), htmlDoc)

    // 3rd request with ?download=1 hits Hub RAM cache (0 extra Mac reads!), skips gzip, and sends attachment + text/html header
    const res3 = await httpRequestRaw(
      `${baseUrl}/api/hosts/mac-html/fs/stream?path=lookdev%2Fdeck.html&download=1`,
      {
        headers: {
          authorization: 'Bearer html-stream-cache-secret',
          'accept-encoding': 'gzip',
        },
      },
    )
    unsub()
    assert.equal(res3.status, 200)
    assert.equal(hostRequests, 1, 'download=1 reuses Hub RAM cache without re-reading Mac')
    assert.equal(res3.headers['x-dsh-hub-cache'], '1')
    assert.equal(res3.headers['content-encoding'], undefined)
    assert.equal(res3.headers['content-type'], 'text/html; charset=utf-8')
    assert.match(String(res3.headers['content-disposition'] || ''), /attachment/)
    assert.equal(res3.buffer.toString('utf8'), htmlDoc)
  } finally {
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
  }
})

test('file-preview-controller fetches HTML in a single /fs/stream trip, assigns iframe.srcdoc property, and folds huge base64 in source view', async () => {
  const bigBase64 = 'A'.repeat(12_000)
  const sampleHtml = `<!doctype html><html><body><div class="stage"><section class="slide is-active"><img src="data:image/png;base64,${bigBase64}"></section><section class="slide">Slide 2</section></div></body></html>`

  const fetchedUrls = []
  const hostObj = {
    hostId: 'mac-1',
    hostName: 'MacBook',
    lastFsListing: {
      rootCwd: '/repo',
      subDir: 'lookdev',
      entries: [{ relPath: 'lookdev/style2.html', name: 'style2.html', isDirectory: false, size: sampleHtml.length }],
    },
    bridgeState: {
      tasks: [{ id: 'sess-1', cwd: '/repo', project: 'demo', hostId: 'mac-1', hostName: 'MacBook' }],
    },
  }

  let mountedIframe = null
  const drawerBody = {
    dataset: {},
    style: {},
    _html: '',
    get innerHTML() {
      return this._html
    },
    set innerHTML(val) {
      this._html = String(val || '')
      mountedIframe = this._html.includes('data-dsh-html-frame="1"')
        ? { srcdoc: '', contentWindow: null }
        : null
    },
    querySelector(sel) {
      if (sel === 'iframe[data-dsh-html-frame="1"]') return mountedIframe
      if (sel === '.file-preview-body') return this._html.includes('file-preview-body') ? {} : null
      return null
    },
    querySelectorAll() {
      return []
    },
  }

  const winStub = { __dshRawHtmlPreview: false, __dshHtmlFitMode: 'fit' }
  const docStub = {
    body: { classList: { add() {}, remove() {} } },
    getElementById(id) {
      if (id === 'inChatFileBody') return drawerBody
      return { style: {}, dataset: {}, textContent: '', innerHTML: '', classList: { add() {}, remove() {}, toggle() {} } }
    },
  }

  const ctrl = createFilePreviewController({
    isDemoMode: false,
    getHubState: () => ({ hosts: [hostObj], mediaTicket: 'mt1.test' }),
    getActiveSessionId: () => 'sess-1',
    findSessionGlobal: () => ({ host: hostObj, session: hostObj.bridgeState.tasks[0] }),
    renderAll: () => ctrl.renderInChatFileDrawerBody(),
    apiFetch: async url => {
      fetchedUrls.push(String(url))
      return { ok: true, status: 200, text: async () => sampleHtml }
    },
    documentRef: docStub,
    windowRef: winStub,
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  await ctrl.clickRealFileEntry('mac-1', 'sess-1', '/repo', 'lookdev/style2.html', false, true)

  assert.equal(fetchedUrls.length, 1, 'HTML preview must complete in a single request')
  assert.match(fetchedUrls[0], /\/api\/hosts\/mac-1\/fs\/stream\?/, 'must call /fs/stream directly')
  assert.doesNotMatch(fetchedUrls[0], /\/fs\/read/, 'must skip truncated /fs/read round-trip')

  // Verify iframe uses direct DOM .srcdoc property rather than giant escaped HTML attribute
  assert.doesNotMatch(drawerBody.innerHTML, /srcdoc="/, 'must not serialize full HTML into srcdoc attribute')
  assert.match(drawerBody.innerHTML, /data-html-fit-btn="1"/)
  assert.match(drawerBody.innerHTML, /🔍 1:1/)
  assert.ok(mountedIframe && mountedIframe.srcdoc.includes('data-dsh-mobile-adapter="1"'))
  assert.ok(mountedIframe.srcdoc.includes('data:image/png;base64,' + bigBase64), 'preview iframe retains full image')

  // Switch to source mode: huge inline base64 must be folded in display while raw preview.content stays intact
  winStub.__dshRawHtmlPreview = true
  ctrl.renderInChatFileDrawerBody()
  assert.match(drawerBody.innerHTML, /已折叠 \d+ KB 内嵌资源/)
  assert.doesNotMatch(drawerBody.innerHTML, new RegExp(bigBase64.slice(0, 500)))
  assert.equal(ctrl.getPinnedPreviewTarget('mac-1', true)?.content, sampleHtml)
})

test('html-sandbox preserves CSP/viewport/mt-rewrite and toggleHtmlFitMode updates live iframes via postMessage without reload', () => {
  const built = buildSandboxedHtmlSrcdoc(
    '<!doctype html><html><head></head><body><img src="./shot.png"><div class="stage"></div></body></html>',
    {
      hostId: 'mac-1',
      relPath: 'lookdev/style2.html',
      cwd: '/repo',
      agentId: 'a1',
      mediaTicket: 'mt1.abc',
      origin: 'https://harness.agentrun.vip',
      fitMode: 'fit',
    },
  )
  assert.match(built, /Content-Security-Policy/)
  assert.match(built, /connect-src 'none'/)
  assert.match(built, /form-action 'none'/)
  assert.match(built, /name="viewport"/)
  assert.match(built, /path=lookdev%2Fshot\.png/)
  assert.match(built, /mt=mt1\.abc/)
  assert.match(built, /data-dsh-mobile-adapter="1"/)
  assert.match(built, /var fitMode='fit';/)

  const posted = []
  const fitBtnA = { textContent: '🔍 1:1', style: {} }
  const fitBtnB = { textContent: '🔍 1:1', style: {} }
  const liveFrame = {
    srcdoc: '',
    contentWindow: {
      postMessage(msg, target) {
        posted.push({ msg, target })
      },
    },
  }
  const overlayBody = {
    style: {},
    innerHTML: '',
    querySelector(sel) {
      return sel === 'iframe[data-dsh-html-frame="1"]' ? liveFrame : null
    },
  }
  const elements = {
    htmlPreviewOverlay: { style: {}, querySelectorAll: () => [] },
    htmlPreviewOverlayBody: overlayBody,
    htmlPreviewOverlayTitle: { textContent: '' },
    htmlPreviewModeBtn: { textContent: '' },
    htmlPreviewFitBtn: fitBtnB,
  }
  const docStub = {
    getElementById: id => elements[id] || null,
    querySelectorAll(sel) {
      if (sel === '[data-html-fit-btn="1"]') return [fitBtnA, fitBtnB]
      if (sel === 'iframe[data-dsh-html-frame="1"]') return [liveFrame]
      return []
    },
  }
  const winStub = { __dshHtmlFitMode: 'fit' }
  const toasts = []

  const htmlCtrl = createHtmlSandboxController({
    getHubState: () => ({ hosts: [], mediaTicket: 'mt1.abc' }),
    getLangPref: () => 'zh',
    showToast: m => toasts.push(m),
    documentRef: docStub,
    windowRef: winStub,
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  const bigB64 = 'B'.repeat(8000)
  htmlCtrl.openFullscreenHtmlOverlay({
    title: 'style2.html',
    rawHtml: `<!doctype html><html><body><img src="data:image/png;base64,${bigB64}"></body></html>`,
    hostId: 'mac-1',
    relPath: 'lookdev/style2.html',
  })
  assert.ok(liveFrame.srcdoc.includes('data-dsh-mobile-adapter="1"'))
  assert.equal(fitBtnB.style.display, 'inline-flex')

  // Toggle fit -> actual (zero reload!)
  const prevSrcdoc = liveFrame.srcdoc
  htmlCtrl.toggleHtmlFitMode()
  assert.equal(winStub.__dshHtmlFitMode, 'actual')
  assert.equal(liveFrame.srcdoc, prevSrcdoc, 'toggling fit mode must not reload iframe')
  assert.equal(fitBtnA.textContent, '📐 适配')
  assert.equal(fitBtnB.textContent, '📐 适配')
  assert.deepEqual(posted[0], { msg: { type: 'dsh:html-fit-mode', mode: 'actual' }, target: '*' })

  // Toggle actual -> fit
  htmlCtrl.toggleHtmlFitMode()
  assert.equal(winStub.__dshHtmlFitMode, 'fit')
  assert.equal(fitBtnA.textContent, '🔍 1:1')
  assert.deepEqual(posted[1], { msg: { type: 'dsh:html-fit-mode', mode: 'fit' }, target: '*' })
  assert.equal(toasts.length, 2)

  // Source view folds large base64 and hides fit toggle button
  htmlCtrl.toggleFullscreenHtmlSource()
  assert.equal(fitBtnB.style.display, 'none')
  assert.match(overlayBody.innerHTML, /已折叠 \d+ KB 内嵌资源/)
})

test('html-sandbox preserves JS template literals and script/style bodies while still rewriting external script src and HTML relative assets', () => {
  const sample = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./theme.css">
  <style>.demo::after { content: 'src="not-a-file.png"'; }</style>
</head>
<body>
  <img src="./banner.png" alt="local">
  <img src="{{vueAvatar}}" alt="template">
  <iframe src="about:blank"></iframe>
  <script src="./app.js"></script>
  <script>
    const A = { hero: "data:image/webp;base64,AAA", pill: "data:image/webp;base64,BBB" };
    function render(item) {
      return \`<img src="\${A.hero}" /><img src="\${item.img}" /><a href="\${item.url}">go</a>\`;
    }
    const concat = '<img src="' + A.pill + '">';
  </script>
</body>
</html>`

  const built = buildSandboxedHtmlSrcdoc(sample, {
    hostId: 'mac-air',
    relPath: 'demos/minihealth_plus2_sliced.html',
    cwd: '/repo',
    agentId: 'agy-ide:123',
    mediaTicket: 'mt2.scoped123',
    origin: 'https://harness.agentrun.vip',
  })

  // Real relative HTML assets and opening <script src> MUST still be rewritten via mediaTicket
  assert.match(built, /href="https:\/\/harness\.agentrun\.vip\/api\/hosts\/mac-air\/fs\/stream\?path=demos%2Ftheme\.css&cwd=%2Frepo&agentId=agy-ide%3A123&mt=mt2\.scoped123"/)
  assert.match(built, /src="https:\/\/harness\.agentrun\.vip\/api\/hosts\/mac-air\/fs\/stream\?path=demos%2Fbanner\.png&cwd=%2Frepo&agentId=agy-ide%3A123&mt=mt2\.scoped123"/)
  assert.match(built, /<script src="https:\/\/harness\.agentrun\.vip\/api\/hosts\/mac-air\/fs\/stream\?path=demos%2Fapp\.js&cwd=%2Frepo&agentId=agy-ide%3A123&mt=mt2\.scoped123"><\/script>/)

  // Script & style bodies + template placeholders + about:blank MUST stay 100% untouched
  assert.ok(built.includes('`<img src="${A.hero}" /><img src="${item.img}" /><a href="${item.url}">go</a>`'), 'JS template literal img src inside <script> must stay verbatim')
  assert.ok(built.includes(`const concat = '<img src="' + A.pill + '">';`), 'JS string concatenation inside <script> must stay verbatim')
  assert.ok(built.includes(`content: 'src="not-a-file.png"'`), 'CSS body inside <style> must stay verbatim')
  assert.ok(built.includes('<img src="{{vueAvatar}}" alt="template">'), 'HTML template placeholder must stay untouched')
  assert.ok(built.includes('<iframe src="about:blank"></iframe>'), 'about:blank must stay untouched')
  assert.doesNotMatch(built, /%24%7B/, 'must NEVER URL-encode JS template interpolations into /fs/stream paths')
})
