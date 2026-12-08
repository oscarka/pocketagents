import test from 'node:test'
import assert from 'node:assert/strict'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import {
  backupPdfPreviewSrc,
  isPdfFileName,
  pdfPreviewSrc,
  previewKind,
} from '../../hub/web/src/utils/filePreview.ts'
import { describeFileKindLabel } from '../../hub/web/src/utils/fileExport.ts'
import { teardownMediaElementsIn } from '../../hub/web/src/utils/hlsPlayer.js'
import { buildPreviewPdfBodyHtml } from '../../hub/web/src/media/file-preview-controller.js'

test('v0.9.70 PDF preview utilities: detects .pdf files, routes previewKind to pdf, builds auth URLs & labels', () => {
  assert.equal(isPdfFileName('样张1-孙僮-1年期总册.pdf'), true)
  assert.equal(isPdfFileName('docs/Report.PDF?v=1'), true)
  assert.equal(isPdfFileName('notes.md'), false)

  assert.equal(previewKind({ name: '样张1-孙僮-1年期总册.pdf', kind: 'binary', size: 2200000 }), 'pdf')
  assert.equal(previewKind({ name: 'report.bin', mime: 'application/pdf' }), 'pdf')
  assert.equal(previewKind({ name: 'a.pdf', _loadError: 'timeout' }), 'error')

  assert.equal(describeFileKindLabel('样张1-孙僮-1年期总册.pdf', 'pdf'), 'PDF 文档')

  const src = pdfPreviewSrc(
    { streamUrl: '/api/hosts/h1/fs/stream?path=report.pdf', _reloadNonce: 2 },
    'mt1.9999999999999.sig',
  )
  assert.match(src, /_r=2/)
  assert.match(src, /mt=mt1\.9999999999999\.sig/)

  const backup = backupPdfPreviewSrc(
    { backupStreamUrl: '/api/hosts/h1/fs/stream?path=sub/report.pdf' },
    'mt1.9999999999999.sig',
  )
  assert.match(backup, /sub%2Freport\.pdf|sub\/report\.pdf/)
  assert.match(backup, /mt=mt1\.9999999999999\.sig/)

  const html = buildPreviewPdfBodyHtml(
    { name: '样张1-孙僮-1年期总册.pdf', size: 2_200_000, streamUrl: '/api/hosts/h1/fs/stream?path=a.pdf' },
    'h1',
    'mt1.9999999999999.sig',
    '/api/hosts/h1/fs/stream?path=a.pdf&download=1',
    true,
  )
  assert.match(html, /data-dsh-pdf-viewer="1"/)
  assert.match(html, /data-pdf-zoom-in="1"/)
  assert.match(html, /data-pdf-zoom-out="1"/)
  assert.match(html, /data-pdf-zoom-fit="1"/)
  assert.match(html, /data-pdf-progress-bar="1"/)
  assert.match(html, /retryFilePreview\('h1', true\)/)

  // teardownMediaElementsIn MUST invoke _dshPdfCleanup on mounted PDF containers
  let cleaned = 0
  const fakePdfEl = { _dshPdfCleanup: () => { cleaned += 1 } }
  const fakeContainer = {
    tagName: 'DIV',
    querySelectorAll: sel => (sel.includes('data-dsh-pdf-viewer') ? [fakePdfEl] : []),
  }
  teardownMediaElementsIn(fakeContainer)
  assert.equal(cleaned, 1)
  assert.equal(fakePdfEl._dshPdfCleanup, undefined)
})

test('v0.9.70 Hub server serves PDF.js .mjs worker as JS, serves /pdfjs/cmaps safely, and caches >2MB PDFs in Hub RAM', async () => {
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
    token: 'pdf-test-token-123',
    requireToken: true,
    voiceVaultFile: '',
  })
  const headers = { 'x-hub-token': 'pdf-test-token-123' }

  // 1. /pdfjs/cmaps/UniGB-UTF16-H.bcmap must serve cleanly while traversal is blocked
  const cmapRes = await dispatchRequest({ method: 'GET', url: '/pdfjs/cmaps/UniGB-UTF16-H.bcmap' })
  assert.equal(cmapRes.status, 200)
  assert.ok(cmapRes.buffer && cmapRes.buffer.length > 100)

  const badTraversal = await dispatchRequest({ method: 'GET', url: '/pdfjs/cmaps/../../server.js' })
  assert.equal(badTraversal.status, 404)

  // 2. Built pdf.worker.min-*.mjs asset must serve with application/javascript MIME type (required by Module Worker)
  const { readdirSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const workerFile = readdirSync(resolve(process.cwd(), 'hub/public/assets')).find(f => f.startsWith('pdf.worker.min-') && f.endsWith('.mjs'))
  assert.ok(workerFile, 'built pdf.worker.min-*.mjs must exist in hub/public/assets')
  const workerRes = await dispatchRequest({ method: 'GET', url: `/assets/${workerFile}` })
  assert.equal(workerRes.status, 200)
  assert.match(String(workerRes.headers['content-type'] || ''), /application\/javascript/i)

  // 3. Streaming a 2.4 MB PDF through /fs/stream must serve application/pdf AND populate Hub RAM cache (>2MB!)
  const fakePdfBuf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2.4 * 1024 * 1024, 0x20)])
  let tunnelCalls = 0
  hub.dispatchFastFsRequest = async () => {
    tunnelCalls += 1
    return {
      ok: true,
      status: 200,
      meta: {
        ok: true,
        name: '样张1-孙僮-1年期总册.pdf',
        relPath: '样张1-孙僮-1年期总册.pdf',
        mime: 'application/octet-stream', // verify server coerces .pdf -> application/pdf
        byteLength: fakePdfBuf.length,
        etag: '"pdf-etag-1"',
      },
      buffer: fakePdfBuf,
    }
  }

  const pdfUrl = `/api/hosts/mac-air/fs/stream?path=${encodeURIComponent('样张1-孙僮-1年期总册.pdf')}`
  const r1 = await dispatchRequest({ method: 'GET', url: pdfUrl, headers })
  assert.equal(r1.status, 200)
  assert.equal(r1.headers['content-type'], 'application/pdf')
  assert.equal(r1.buffer.length, fakePdfBuf.length)
  assert.equal(tunnelCalls, 1)

  // Second request MUST hit Hub RAM cache (tunnelCalls stays 1, x-dsh-hub-cache: 1)
  const r2 = await dispatchRequest({ method: 'GET', url: pdfUrl, headers })
  assert.equal(r2.status, 200)
  assert.equal(r2.headers['content-type'], 'application/pdf')
  assert.equal(r2.headers['x-dsh-hub-cache'], '1')
  assert.equal(r2.buffer.length, fakePdfBuf.length)
  assert.equal(tunnelCalls, 1)
})
