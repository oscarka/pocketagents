import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import {
  backupOfficePreviewSrc,
  isDocxFileName,
  isLegacyDocFileName,
  isLegacyOfficeFileName,
  isLegacyPptFileName,
  isOfficePreviewFileName,
  isPptxFileName,
  officePreviewSrc,
  previewKind,
} from '../../hub/web/src/utils/filePreview.ts'
import { describeFileKindLabel } from '../../hub/web/src/utils/fileExport.ts'
import { teardownMediaElementsIn } from '../../hub/web/src/utils/hlsPlayer.js'
import {
  buildFillCss,
  hasOle2MagicHeader,
  hasZipMagicHeader,
  sanitizeOfficeHtml,
} from '../../hub/web/src/utils/officeViewer.js'
import {
  buildPreviewOfficeBodyHtml,
  createFilePreviewController,
  fileEntryIcon,
} from '../../hub/web/src/media/file-preview-controller.js'

test('Office preview utilities: detects .docx/.pptx/.doc/.ppt, routes previewKind, labels, icons & teardown cleanup', () => {
  assert.equal(isDocxFileName('年度汇报.docx'), true)
  assert.equal(isDocxFileName('docs/Spec.DOCX?v=2'), true)
  assert.equal(isDocxFileName('old.doc'), false)

  assert.equal(isPptxFileName('产品发布会.pptx'), true)
  assert.equal(isPptxFileName('slides/Deck.PPTX#p1'), true)
  assert.equal(isPptxFileName('old.ppt'), false)

  assert.equal(isLegacyDocFileName('legacy.doc'), true)
  assert.equal(isLegacyPptFileName('legacy.ppt'), true)
  assert.equal(isLegacyOfficeFileName('legacy.doc'), true)
  assert.equal(isLegacyOfficeFileName('legacy.ppt'), true)
  assert.equal(isLegacyOfficeFileName('modern.docx'), false)
  assert.equal(isOfficePreviewFileName('deck.pptx'), true)
  assert.equal(isOfficePreviewFileName('notes.md'), false)

  assert.equal(previewKind({ name: '方案.docx', kind: 'binary', size: 120_000 }), 'docx')
  assert.equal(
    previewKind({
      name: 'unknown.bin',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    'docx',
  )
  assert.equal(previewKind({ name: '演示.pptx', kind: 'binary', size: 3_200_000 }), 'pptx')
  assert.equal(
    previewKind({
      name: 'unknown.bin',
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }),
    'pptx',
  )
  assert.equal(previewKind({ name: '旧合同.doc', kind: 'binary' }), 'office_legacy')
  assert.equal(previewKind({ name: '旧汇报.ppt', kind: 'binary' }), 'office_legacy')
  assert.equal(previewKind({ name: '方案.docx', _loadError: 'timeout' }), 'error')

  assert.equal(describeFileKindLabel('方案.docx', 'docx'), 'Word 文档')
  assert.equal(describeFileKindLabel('演示.pptx', 'pptx'), 'PPT 演示文稿')
  assert.equal(describeFileKindLabel('旧合同.doc', 'office_legacy'), '旧版 Word (.doc)')
  assert.equal(describeFileKindLabel('旧汇报.ppt', 'office_legacy'), '旧版 PPT (.ppt)')

  assert.equal(fileEntryIcon({ name: '方案.docx' }), '📘')
  assert.equal(fileEntryIcon({ name: '旧合同.doc' }), '📘')
  assert.equal(fileEntryIcon({ name: '演示.pptx' }), '📊')
  assert.equal(fileEntryIcon({ name: '旧汇报.ppt' }), '📊')

  const src = officePreviewSrc(
    { streamUrl: '/api/hosts/h1/fs/stream?path=deck.pptx', _reloadNonce: 3 },
    'mt1.9999999999999.sig',
  )
  assert.match(src, /_r=3/)
  assert.match(src, /mt=mt1\.9999999999999\.sig/)

  const backup = backupOfficePreviewSrc(
    { backupStreamUrl: '/api/hosts/h1/fs/stream?path=sub/deck.pptx' },
    'mt1.9999999999999.sig',
  )
  assert.match(backup, /sub%2Fdeck\.pptx|sub\/deck\.pptx/)
  assert.match(backup, /mt=mt1\.9999999999999\.sig/)

  const docxHtml = buildPreviewOfficeBodyHtml(
    { name: '方案.docx', size: 320_000, streamUrl: '/api/hosts/h1/fs/stream?path=a.docx' },
    'h1',
    'mt1.9999999999999.sig',
    '/api/hosts/h1/fs/stream?path=a.docx&download=1',
    true,
    'docx',
  )
  assert.match(docxHtml, /data-dsh-office-viewer="1"/)
  assert.match(docxHtml, /data-office-type="docx"/)
  assert.match(docxHtml, /data-office-mode-toggle="1"/)
  assert.match(docxHtml, /data-office-zoom-in="1"/)
  assert.match(docxHtml, /data-office-progress-bar="1"/)
  assert.match(docxHtml, /retryFilePreview\('h1', true\)/)

  const pptxHtml = buildPreviewOfficeBodyHtml(
    { name: '演示.pptx', size: 1_800_000, streamUrl: '/api/hosts/h1/fs/stream?path=a.pptx' },
    'h1',
    'mt1.9999999999999.sig',
    '/api/hosts/h1/fs/stream?path=a.pptx&download=1',
    false,
    'pptx',
  )
  assert.match(pptxHtml, /data-dsh-office-viewer="1"/)
  assert.match(pptxHtml, /data-office-type="pptx"/)
  assert.match(pptxHtml, /📊 PPT/)

  const legacyHtml = buildPreviewOfficeBodyHtml(
    { name: '历史档案.ppt', size: 420_000 },
    'h1',
    'mt1.9999999999999.sig',
    '/api/hosts/h1/fs/stream?path=old.ppt&download=1',
    true,
    'office_legacy',
  )
  assert.doesNotMatch(legacyHtml, /data-dsh-office-viewer="1"/)
  assert.match(legacyHtml, /Office 97–2003/)
  assert.match(legacyHtml, /downloadPreviewMedia/)

  // teardownMediaElementsIn MUST invoke _dshOfficeCleanup on mounted Office containers
  let cleaned = 0
  const fakeOfficeEl = { _dshOfficeCleanup: () => { cleaned += 1 } }
  const fakeContainer = {
    tagName: 'DIV',
    querySelectorAll: sel => (sel.includes('data-dsh-office-viewer') ? [fakeOfficeEl] : []),
  }
  teardownMediaElementsIn(fakeContainer)
  assert.equal(cleaned, 1)
  assert.equal(fakeOfficeEl._dshOfficeCleanup, undefined)
})

test('Office viewer helpers: ZIP/OLE2 magic detection, XSS HTML sanitization, and gradient angle conversion', () => {
  assert.equal(hasZipMagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])), true)
  assert.equal(hasZipMagicHeader(new Uint8Array([0x25, 0x50, 0x44, 0x46])), false)
  assert.equal(
    hasOle2MagicHeader(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    true,
  )
  assert.equal(hasOle2MagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])), false)

  const dirty =
    '<p onclick="alert(1)">Hello<script>evil()</script><iframe src="https://evil.test"></iframe>' +
    '<a href="javascript:alert(2)">Bad</a><img src="x" onerror="alert(3)"></p>'
  const clean = sanitizeOfficeHtml(dirty)
  assert.doesNotMatch(clean, /<script/i)
  assert.doesNotMatch(clean, /<iframe/i)
  assert.doesNotMatch(clean, /onclick=/i)
  assert.doesNotMatch(clean, /onerror=/i)
  assert.doesNotMatch(clean, /javascript:/i)
  assert.match(clean, /Hello/)

  const gradCss = buildFillCss({
    type: 'gradient',
    value: {
      path: 'line',
      rot: 0,
      colors: [
        { pos: '0%', color: '#1d4ed8' },
        { pos: '100%', color: '#0f172a' },
      ],
    },
  })
  assert.equal(gradCss.backgroundImage, 'linear-gradient(90deg, #1d4ed8 0%, #0f172a 100%)')
})

test('Office preview controller: 0-RTT instant streaming for .docx and .pptx without waiting for /fs/read', async () => {
  let apiFetchCalls = 0
  let rendered = 0
  const host = { hostId: 'mac-pro', lastFilePreview: null }
  const ctrl = createFilePreviewController({
    isDemoMode: false,
    getHubState: () => ({ hosts: [host], mediaTicket: 'mt1.999.sig' }),
    getCurrentHostId: () => 'mac-pro',
    apiFetch: async () => {
      apiFetchCalls += 1
      return { ok: true, preview: {} }
    },
    renderAll: () => { rendered += 1 },
    now: () => 1_700_000_000_000,
  })

  await ctrl.clickRealFileEntry('mac-pro', 'ag-1', '/Users/cc/work', 'docs/汇报.pptx', false, true, {
    size: 2_048_000,
  })
  assert.equal(apiFetchCalls, 0, '.pptx must open via 0-RTT stream without /fs/read')
  assert.equal(host.lastFilePreview.kind, 'pptx')
  assert.match(host.lastFilePreview.streamUrl, /\/api\/hosts\/mac-pro\/fs\/stream\?/)
  assert.ok(rendered >= 1)

  await ctrl.clickRealFileEntry('mac-pro', 'ag-1', '/Users/cc/work', 'docs/合同.docx', false, false, {
    size: 512_000,
  })
  assert.equal(apiFetchCalls, 0, '.docx must open via 0-RTT stream without /fs/read')
  assert.equal(host.lastFilePreview.kind, 'docx')
  assert.equal(host.lastFilePreview._showInMain, true)
})

test('Hub server coerces .docx/.pptx MIME types, caches up to 8MB in Hub RAM, and builds lazy Office chunks', async () => {
  // 1. Verify Vite built separate lazy chunks for officeViewer & docx-preview (never inlined in index.js)
  const assetFiles = readdirSync(resolve(process.cwd(), 'hub/public/assets'))
  assert.ok(
    assetFiles.some(f => f.startsWith('vendor-officeViewer-') && f.endsWith('.js')),
    'lazy vendor-officeViewer-*.js chunk must exist',
  )
  assert.ok(
    assetFiles.some(f => f.startsWith('vendor-docx-preview-') && f.endsWith('.js')),
    'lazy vendor-docx-preview-*.js chunk must exist',
  )

  const hub = new HubCore({ stateFile: '' })
  await hub.init()
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: "CC's MacBook Air",
    platform: 'darwin',
    arch: 'arm64',
    bridgeState: { workspaces: ['/Users/cc/work'], tasks: [], approvals: [] },
  })

  const { dispatchRequest } = createHubServer({
    hub,
    token: 'office-test-token-123',
    requireToken: true,
    voiceVaultFile: '',
  })
  const headers = { 'x-hub-token': 'office-test-token-123' }

  const fakePptxBuf = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(2.6 * 1024 * 1024, 0x41)])
  let tunnelCalls = 0
  hub.dispatchFastFsRequest = async () => {
    tunnelCalls += 1
    return {
      ok: true,
      status: 200,
      meta: {
        ok: true,
        name: '汇报材料.pptx',
        relPath: '汇报材料.pptx',
        mime: 'application/octet-stream', // verify server coerces .pptx MIME
        byteLength: fakePptxBuf.length,
        etag: '"pptx-etag-1"',
      },
      buffer: fakePptxBuf,
    }
  }

  const pptxUrl = `/api/hosts/mac-air/fs/stream?path=${encodeURIComponent('汇报材料.pptx')}`
  const r1 = await dispatchRequest({ method: 'GET', url: pptxUrl, headers })
  assert.equal(r1.status, 200)
  assert.equal(
    r1.headers['content-type'],
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  )
  assert.equal(r1.buffer.length, fakePptxBuf.length)
  assert.equal(tunnelCalls, 1)

  const r2 = await dispatchRequest({ method: 'GET', url: pptxUrl, headers })
  assert.equal(r2.status, 200)
  assert.equal(r2.headers['x-dsh-hub-cache'], '1')
  assert.equal(tunnelCalls, 1)
})
