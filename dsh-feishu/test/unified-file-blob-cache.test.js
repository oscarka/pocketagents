import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Readable } from 'node:stream'

import {
  buildFileBlobCacheKey,
  buildCanonicalStreamFetchUrl,
  getCachedFileBlob,
  storeCachedFileBlob,
  evictCachedFileBlob,
  clearFileBlobCache,
  getFileBlobCacheStats,
  fetchOrJoinCachedFileBlob,
  warmCachedFileBlobFromBrowserCache,
} from '../../hub/web/src/utils/fileBlobCache.js'
import { createFileExportController } from '../../hub/web/src/media/file-export-controller.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'

test('fileBlobCache canonical keys unify preview & download URLs while strictly excluding videos and thumbnails', () => {
  const previewPdf = '/api/hosts/mac-1/fs/stream?path=docs%2Freport.pdf&cwd=%2Frepo&mt=t1'
  const downloadPdf = '/api/hosts/mac-1/fs/stream?path=docs%2Freport.pdf&cwd=%2Frepo&download=1&mt=t2&_r=3'
  assert.equal(buildFileBlobCacheKey(previewPdf), buildFileBlobCacheKey(downloadPdf))
  assert.ok(buildFileBlobCacheKey(previewPdf).length > 0)

  const previewImgOrig = '/api/hosts/mac-1/fs/stream?path=pic.png&cwd=%2Frepo&mt=t1'
  const downloadImgOrig = '/api/hosts/mac-1/fs/stream?path=pic.png&cwd=%2Frepo&download=1&mt=t9'
  assert.equal(buildFileBlobCacheKey(previewImgOrig), buildFileBlobCacheKey(downloadImgOrig))

  // Thumbnails, HLS, transcoded, data/blob URLs, and videos MUST NOT share the original-file cache
  assert.equal(buildFileBlobCacheKey('/api/hosts/mac-1/fs/stream?path=pic.png&thumb=1&mt=t1'), '')
  assert.equal(buildFileBlobCacheKey('/api/hosts/mac-1/fs/stream?path=clip.mp4&mt=t1'), '')
  assert.equal(buildFileBlobCacheKey('/api/hosts/mac-1/fs/stream?path=clip.MOV&download=1&mt=t1'), '')
  assert.equal(buildFileBlobCacheKey('/api/hosts/mac-1/fs/hls/index.m3u8?path=clip.mp4'), '')
  assert.equal(buildFileBlobCacheKey('data:image/png;base64,AAAA'), '')
  assert.equal(buildFileBlobCacheKey('blob:https://example.com/1234'), '')

  assert.equal(
    buildCanonicalStreamFetchUrl('/api/hosts/mac-1/fs/stream?path=a.pdf&download=1&mt=t2'),
    '/api/hosts/mac-1/fs/stream?path=a.pdf&mt=t2',
  )
})

test('fileBlobCache coalesces concurrent preview + Save fetches into 1 HTTP request and keeps Save alive if preview aborts', async () => {
  clearFileBlobCache()
  let fetchCalls = 0
  let releaseSecondChunk = null
  const chunk1 = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]) // %PDF-1.4
  const chunk2 = new Uint8Array([0x0a, 0x25, 0x45, 0x4f, 0x46, 0x0a])
  const totalLen = chunk1.length + chunk2.length

  const mockFetch = async (_url, { signal } = {}) => {
    fetchCalls += 1
    let step = 0
    return {
      ok: true,
      status: 200,
      headers: {
        get: name => {
          const n = name.toLowerCase()
          if (n === 'content-type') return 'application/pdf'
          if (n === 'content-length') return String(totalLen)
          return null
        },
      },
      body: {
        getReader() {
          return {
            async read() {
              if (signal?.aborted) {
                const e = new Error('aborted')
                e.name = 'AbortError'
                throw e
              }
              if (step === 0) {
                step = 1
                return { done: false, value: chunk1 }
              }
              if (step === 1) {
                step = 2
                await new Promise(resolve => { releaseSecondChunk = resolve })
                if (signal?.aborted) {
                  const e = new Error('aborted')
                  e.name = 'AbortError'
                  throw e
                }
                return { done: false, value: chunk2 }
              }
              return { done: true, value: undefined }
            },
          }
        },
      },
    }
  }

  const previewUrl = '/api/hosts/mac-1/fs/stream?path=crm.pdf&cwd=%2Frepo&mt=m1'
  const saveUrl = '/api/hosts/mac-1/fs/stream?path=crm.pdf&cwd=%2Frepo&download=1&mt=m2'

  const previewAbort = new AbortController()
  const previewProgress = []
  const saveProgress = []

  // 1) Preview starts downloading
  const pPreview = fetchOrJoinCachedFileBlob(previewUrl, {
    fetchImpl: mockFetch,
    signal: previewAbort.signal,
    wantBytes: true,
    onProgress: (l, t) => previewProgress.push([l, t]),
  })

  // Wait until chunk1 is read and chunk2 is pending
  for (let i = 0; i < 20 && !releaseSecondChunk; i += 1) {
    await new Promise(r => setTimeout(r, 5))
  }
  assert.equal(fetchCalls, 1)

  // 2) While preview is mid-download, Save button taps on the same PDF -> MUST join the same single fetch!
  const pSave = fetchOrJoinCachedFileBlob(saveUrl, {
    fetchImpl: mockFetch,
    onProgress: (l, t) => saveProgress.push([l, t]),
  })
  assert.equal(fetchCalls, 1, 'Save button must coalesce onto preview in-flight fetch (zero duplicate HTTP request)')
  assert.ok(saveProgress.length >= 1, 'late joiner receives immediate progress replay')

  // 3) User closes preview drawer before download finishes -> Save subscriber MUST stay alive!
  previewAbort.abort()
  await assert.rejects(pPreview, err => err?.name === 'AbortError')

  releaseSecondChunk()
  const saveRes = await pSave
  assert.equal(saveRes.blob.size, totalLen)
  assert.equal(saveRes.mime, 'application/pdf')
  assert.equal(fetchCalls, 1, 'underlying request stayed alive and completed with 1 total HTTP fetch')

  // 4) Subsequent preview or Save hits memory cache synchronously (0 HTTP requests)
  const hit = getCachedFileBlob(previewUrl)
  assert.ok(hit && hit.blob.size === totalLen)

  // 5) Worker ArrayBuffer mutation/detach safety: returned bytes are independent of cached Blob
  const reOpen = await fetchOrJoinCachedFileBlob(previewUrl, { fetchImpl: mockFetch, wantBytes: true })
  assert.equal(reOpen.fromCache, true)
  assert.equal(fetchCalls, 1)
  reOpen.bytes.fill(0)
  const freshCheck = new Uint8Array(await getCachedFileBlob(previewUrl).blob.arrayBuffer())
  assert.equal(freshCheck[0], 0x25, 'mutating returned Uint8Array must never corrupt cached Blob')
})

test('downloadPreviewMedia serves 0ms synchronous share across DIFFERENT buttons without re-downloading, and excludes videos', async () => {
  clearFileBlobCache()
  const pdfUrl = '/api/hosts/mac-1/fs/stream?path=deck.pdf&cwd=%2Frepo&mt=m1'
  const pdfDlUrl = '/api/hosts/mac-1/fs/stream?path=deck.pdf&cwd=%2Frepo&download=1&mt=m2'
  storeCachedFileBlob(pdfUrl, new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'application/pdf' }), 'application/pdf')

  let networkCalls = 0
  const sharedFiles = []
  const exportCtrl = createFileExportController({
    getHubState: () => ({ mediaTicket: 'm3' }),
    getToken: () => 'tok-1',
    fetchImpl: async () => {
      networkCalls += 1
      return { ok: true, status: 200, headers: { get: () => 'video/mp4' }, arrayBuffer: async () => new Uint8Array([9, 9]).buffer }
    },
    navigatorRef: {
      userAgent: 'iPhone',
      canShare: () => true,
      share: async ({ files, title }) => { sharedFiles.push({ count: files.length, name: files[0]?.name, size: files[0]?.size, title }) },
    },
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  const makeBtn = () => ({ dataset: {}, classList: { contains: () => false }, innerHTML: 'save', disabled: false })
  const topBtn = makeBtn()
  const bottomBtn = makeBtn()

  // Tap top button -> 0 network calls!
  await exportCtrl.downloadPreviewMedia(pdfDlUrl, 'deck.pdf', topBtn)
  // Tap DIFFERENT bottom button -> STILL 0 network calls!
  await exportCtrl.downloadPreviewMedia(pdfDlUrl, 'deck.pdf', bottomBtn)
  assert.equal(networkCalls, 0, 'both save buttons must hit shared fileBlobCache with 0 HTTP requests')
  assert.equal(sharedFiles.length, 2)
  assert.equal(sharedFiles[0].size, 4)
  assert.equal(sharedFiles[1].size, 4)

  // Video file is NOT cached in fileBlobCache (keeps its dedicated download path)
  await exportCtrl.downloadPreviewMedia('/api/hosts/mac-1/fs/stream?path=demo.mp4&cwd=%2Frepo&download=1&mt=m1', 'demo.mp4', makeBtn())
  assert.equal(networkCalls, 1, 'video downloads stay on their dedicated path')
  assert.equal(getCachedFileBlob('/api/hosts/mac-1/fs/stream?path=demo.mp4&cwd=%2Frepo'), null)

  // Warm from browser cache works cleanly when fetchImpl returns 200
  const imgUrl = '/api/hosts/mac-1/fs/stream?path=hero.png&cwd=%2Frepo&mt=m1'
  let seenCacheMode = ''
  const warmed = await warmCachedFileBlobFromBrowserCache(imgUrl, {
    fetchImpl: async (_u, init) => {
      seenCacheMode = init?.cache || ''
      return {
        ok: true,
        headers: { get: () => 'image/png' },
        blob: async () => new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }),
      }
    },
  })
  assert.equal(seenCacheMode, 'force-cache')
  assert.ok(warmed && getCachedFileBlob(imgUrl)?.size === 3)

  // Explicit eviction works (used by retryFilePreview)
  assert.equal(evictCachedFileBlob(pdfUrl), true)
  assert.equal(getCachedFileBlob(pdfUrl), null)

  // LRU budget check: adding >12 items keeps count <= 12
  clearFileBlobCache()
  for (let i = 0; i < 16; i += 1) {
    storeCachedFileBlob(`/api/hosts/mac-1/fs/stream?path=f${i}.pdf`, new Blob([new Uint8Array(64)]), 'application/pdf')
  }
  assert.ok(getFileBlobCacheStats().count <= 12, 'LRU must cap cached items at <= 12')
})

test('Hub server /fs/stream RAM cache serves download=1 and Range requests at 0-RTT without re-fetching Mac, preserving HTML XSS safety', async () => {
  const hub = new HubCore({ tokenSecret: 'tok-cache-v108' })
  const token = 'tok-cache-v108'
  const hostId = 'mac-air'
  hub.handleHeartbeat({ hostId, hostName: 'MacAir', bridgeState: { tasks: [], approvals: [], workspaces: [] } })

  const pdfPayload = Buffer.from('%PDF-1.4\n0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ\n%%EOF\n', 'utf8')
  const htmlPayload = Buffer.from('<!doctype html><html><body><h1>Demo</h1></body></html>', 'utf8')
  let macPdfReads = 0
  let macHtmlReads = 0

  const { server } = createHubServer({ hub, token, requireToken: true, logger: { info() {}, warn() {}, error() {} } })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`
  const auth = { authorization: `Bearer ${token}` }

  const unsub = hub.onHostFsRequest((_hId, fsReq) => {
    const p = String(fsReq?.path || '')
    const isPdf = p.endsWith('.pdf')
    const isHtml = p.endsWith('.html')
    if (!isPdf && !isHtml) return
    if (isPdf) macPdfReads += 1
    if (isHtml) macHtmlReads += 1
    const payload = isPdf ? pdfPayload : htmlPayload
    const meta = {
      ok: true,
      status: 200,
      hostId,
      name: isPdf ? 'report.pdf' : 'page.html',
      relPath: isPdf ? 'docs/report.pdf' : 'docs/page.html',
      mime: isPdf ? 'application/pdf' : 'text/html; charset=utf-8',
      byteLength: payload.length,
      etag: isPdf ? '"pdf-1"' : '"html-1"',
    }
    const metaB64 = Buffer.from(JSON.stringify(meta), 'utf8').toString('base64url')
    const req = http.request(`${baseUrl}/api/fs-tunnel/${fsReq.reqId}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/octet-stream',
        'content-length': String(payload.length),
        'x-fs-meta': metaB64,
      },
    })
    req.on('error', () => {})
    Readable.from([payload]).pipe(req)
  })

  try {
    // 1) Preview fetches PDF -> populates Hub RAM cache (1 Mac read)
    const r1 = await fetch(`${baseUrl}/api/hosts/${hostId}/fs/stream?path=docs%2Freport.pdf`, { headers: auth })
    assert.equal(r1.status, 200)
    assert.equal(Buffer.from(await r1.arrayBuffer()).equals(pdfPayload), true)
    assert.equal(macPdfReads, 1)

    // 2) Download button with download=1 -> hits Hub RAM cache (0 additional Mac reads!)
    const r2 = await fetch(`${baseUrl}/api/hosts/${hostId}/fs/stream?path=docs%2Freport.pdf&download=1`, { headers: auth })
    assert.equal(r2.status, 200)
    assert.equal(r2.headers.get('x-dsh-hub-cache'), '1')
    assert.match(String(r2.headers.get('content-disposition') || ''), /attachment;.*report\.pdf/)
    assert.equal(Buffer.from(await r2.arrayBuffer()).equals(pdfPayload), true)
    assert.equal(macPdfReads, 1, 'download=1 must serve from Hub RAM cache without re-reading Mac')

    // 3) Range slice request with download=1 -> 206 Partial Content from Hub RAM cache (0 additional Mac reads!)
    const r3 = await fetch(`${baseUrl}/api/hosts/${hostId}/fs/stream?path=docs%2Freport.pdf&download=1`, {
      headers: { ...auth, range: 'bytes=0-9' },
    })
    assert.equal(r3.status, 206)
    assert.equal(r3.headers.get('x-dsh-hub-cache'), '1')
    assert.equal(r3.headers.get('content-range'), `bytes 0-9/${pdfPayload.length}`)
    assert.equal(Buffer.from(await r3.arrayBuffer()).equals(pdfPayload.subarray(0, 10)), true)
    assert.equal(macPdfReads, 1, 'Range request must serve 206 directly from Hub RAM cache')

    // 4) HTML XSS invariant: download=1 populates cache with text/html rawMime, inline preview STILL gets text/plain!
    const hDl = await fetch(`${baseUrl}/api/hosts/${hostId}/fs/stream?path=docs%2Fpage.html&download=1`, { headers: auth })
    assert.equal(hDl.status, 200)
    assert.match(String(hDl.headers.get('content-type') || ''), /^text\/html/i)
    assert.equal(macHtmlReads, 1)

    const hInline = await fetch(`${baseUrl}/api/hosts/${hostId}/fs/stream?path=docs%2Fpage.html`, { headers: auth })
    assert.equal(hInline.status, 200)
    assert.equal(hInline.headers.get('x-dsh-hub-cache'), '1')
    assert.match(String(hInline.headers.get('content-type') || ''), /^text\/plain/i, 'cached HTML must remain text/plain for inline requests')
    assert.equal(macHtmlReads, 1)
  } finally {
    unsub()
    server.close()
  }
})
