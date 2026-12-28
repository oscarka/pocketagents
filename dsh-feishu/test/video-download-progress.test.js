import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMediaDownloadKey,
  createFileExportController,
  formatDownloadEta,
} from '../../hub/web/src/media/file-export-controller.js'

function makeMockClassList(initial = []) {
  const set = new Set(initial)
  return {
    add: (...cls) => cls.forEach(c => set.add(c)),
    remove: (...cls) => cls.forEach(c => set.delete(c)),
    contains: c => set.has(c),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) set.delete(c)
        else set.add(c)
      } else if (force) set.add(c)
      else set.delete(c)
    },
    toArray: () => [...set],
  }
}

function makeMockEl(tag, { classes = [], attrs = {}, innerHTML = '', textContent = '' } = {}) {
  const attrMap = new Map(Object.entries(attrs))
  const el = {
    tagName: tag.toUpperCase(),
    dataset: {},
    disabled: false,
    style: {},
    classList: makeMockClassList(classes),
    innerHTML,
    textContent,
    _children: {},
    getAttribute(k) {
      return attrMap.has(k) ? attrMap.get(k) : null
    },
    setAttribute(k, v) {
      attrMap.set(k, String(v))
    },
    querySelector(sel) {
      return el._children[sel] || null
    },
  }
  return el
}

function makeMockSlot(dlKey) {
  const slot = makeMockEl('div', {
    classes: ['media-download-progress-slot'],
    attrs: { 'data-dsh-download-slot': dlKey },
  })
  const titleEl = makeMockEl('span', { classes: ['mdlp-title'] })
  const pctEl = makeMockEl('span', { classes: ['mdlp-pct'] })
  const trackEl = makeMockEl('div', { classes: ['mdlp-track'] })
  const fillEl = makeMockEl('div', { classes: ['mdlp-fill'] })
  const metaEl = makeMockEl('div', { classes: ['mdlp-meta'] })
  slot._children = {
    '.mdlp-title': titleEl,
    '.mdlp-pct': pctEl,
    '.mdlp-track': trackEl,
    '.mdlp-fill': fillEl,
    '.mdlp-meta': metaEl,
  }
  return { slot, titleEl, pctEl, trackEl, fillEl, metaEl }
}

function makeReadableStreamFromChunks(chunks, onBeforeChunk = null) {
  let idx = 0
  return {
    getReader() {
      return {
        async read() {
          if (idx >= chunks.length) return { done: true, value: undefined }
          const chunk = chunks[idx++]
          if (onBeforeChunk) await onBeforeChunk(idx - 1, chunk)
          return { done: false, value: chunk }
        },
        async cancel() {
          idx = chunks.length
        },
      }
    },
  }
}

test('buildMediaDownloadKey normalizes transient params and formatDownloadEta formats zh/en cleanly', () => {
  const k1 = buildMediaDownloadKey('/api/hosts/mac-1/fs/stream?path=Videos%2Fdemo.mp4&cwd=%2Frepo&download=1&mt=ticketA&_r=111')
  const k2 = buildMediaDownloadKey('/api/hosts/mac-1/fs/stream?path=Videos%2Fdemo.mp4&cwd=%2Frepo&mt=ticketB')
  const k3 = buildMediaDownloadKey('/api/hosts/mac-1/fs/stream?path=Videos%2Fother.mp4&cwd=%2Frepo&download=1&mt=ticketA')
  assert.ok(k1.length > 0)
  assert.equal(k1, k2, 'same video with different mt/download/_r must share identical key')
  assert.notEqual(k1, k3, 'different files must produce distinct keys')
  assert.ok(!k1.includes('\u0000'), 'DOM attribute key must not contain raw null bytes')

  assert.equal(formatDownloadEta(9, false), '剩余约 9 秒')
  assert.equal(formatDownloadEta(9, true), '~9s left')
  assert.equal(formatDownloadEta(125, false), '剩余约 2 分 5 秒')
  assert.equal(formatDownloadEta(125, true), '~2m 5s left')

  const ctrl = createFileExportController()
  assert.equal(
    ctrl.buildHeaderExportBtnHtml('mac-1', { name: 'demo.mp4', size: 1024 }, 'video', '/api/hosts/mac-1/fs/stream?path=demo.mp4', 'm1', true),
    '',
    'video preview must omit duplicate top header download icon so only one download entry exists',
  )
  assert.match(
    ctrl.buildHeaderExportBtnHtml('mac-1', { name: 'report.pdf', size: 1024 }, 'pdf', '/api/hosts/mac-1/fs/stream?path=report.pdf', 'm1', true),
    /file-export-trigger-btn/,
    'non-video previews like PDF must keep header export button',
  )
})

test('video download updates compact header icon, bottom pill, and progress card smoothly from slice 1 headers + deduplicates double-clicks', async () => {
  const dlUrl = '/api/hosts/mac-1/fs/stream?path=18_V12_Photoreal_Masterpiece.mp4&cwd=%2Funity&download=1&mt=t1'
  const dlKey = buildMediaDownloadKey(dlUrl)
  const totalBytes = 4 * 1024 * 1024 // 4 MiB (2 slices of 2 MiB each)
  const sliceBytes = 2 * 1024 * 1024

  const headerBtn = makeMockEl('button', {
    classes: ['icon-pill-btn', 'file-export-trigger-btn', 'is-compact-icon'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '<svg></svg>',
  })
  headerBtn.dataset.dlBytes = String(totalBytes)
  const bottomBtn = makeMockEl('button', {
    classes: ['media-toolbar-pill'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '⬇️ 保存/分享视频',
  })
  bottomBtn.dataset.dlBytes = String(totalBytes)
  const { slot, pctEl, fillEl, metaEl, trackEl } = makeMockSlot(dlKey)

  const doc = {
    querySelectorAll(sel) {
      if (sel === '[data-dsh-dl-key]') return [headerBtn, bottomBtn]
      if (sel === '[data-dsh-download-slot]') return [slot]
      return []
    },
  }

  let clockMs = 1000
  const toasts = []
  const observedMidProgress = []
  let fetchCalls = 0
  let releaseSecondSlice = null
  const secondSliceGate = new Promise(resolve => { releaseSecondSlice = resolve })

  const mockFetch = async (_url, init) => {
    fetchCalls += 1
    const range = init?.headers?.Range || ''
    if (range === `bytes=0-${sliceBytes - 1}`) {
      const half = new Uint8Array(sliceBytes / 2)
      return {
        ok: true,
        status: 206,
        headers: {
          get(k) {
            const lk = k.toLowerCase()
            if (lk === 'content-range') return `bytes 0-${sliceBytes - 1}/${totalBytes}`
            if (lk === 'content-type') return 'video/mp4'
            return null
          },
        },
        body: makeReadableStreamFromChunks([half, half], async chunkIdx => {
          clockMs += 600
          if (chunkIdx === 1) {
            // After chunk 0 (1 MiB / 4 MiB = 25%), verify progress card + header icon already updated!
            observedMidProgress.push({
              headerText: headerBtn.textContent,
              bottomText: bottomBtn.textContent,
              pctText: pctEl.textContent,
              fillWidth: fillEl.style.width,
              metaText: metaEl.textContent,
              ariaNow: trackEl.getAttribute('aria-valuenow'),
            })
          }
        }),
      }
    }
    // Slice 2: wait until we test concurrent duplicate click
    await secondSliceGate
    clockMs += 800
    const rest = new Uint8Array(totalBytes - sliceBytes)
    return {
      ok: true,
      status: 206,
      headers: {
        get(k) {
          const lk = k.toLowerCase()
          if (lk === 'content-range') return `bytes ${sliceBytes}-${totalBytes - 1}/${totalBytes}`
          if (lk === 'content-type') return 'video/mp4'
          return null
        },
      },
      body: makeReadableStreamFromChunks([rest]),
    }
  }

  let shareCalls = 0
  let failShareOnce = true
  const ctrl = createFileExportController({
    getHubState: () => ({ mediaTicket: 't2' }),
    getToken: () => 'tok-1',
    fetchImpl: mockFetch,
    now: () => clockMs,
    showToast: msg => toasts.push(msg),
    documentRef: doc,
    locationRef: { origin: 'https://harness.agentrun.vip' },
    navigatorRef: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)',
      canShare: () => true,
      share: async () => {
        shareCalls += 1
        if (failShareOnce) {
          failShareOnce = false
          const err = new Error('User gesture expired')
          err.name = 'NotAllowedError'
          throw err
        }
      },
    },
  })

  // Start download from the top-right compact icon (just like IMG_6826!)
  const dlPromise = ctrl.downloadPreviewMedia(dlUrl, '18_V12_Photoreal_Masterpiece.mp4', headerBtn)

  // Wait a microtask tick for slice 1 to finish and slice 2 to block on secondSliceGate
  await new Promise(r => setTimeout(r, 20))

  assert.equal(observedMidProgress.length, 1, 'must update progress during slice 1 before slice 1 finishes')
  assert.equal(observedMidProgress[0].headerText, '25%', 'top compact icon must show live % instead of frozen hourglass')
  assert.match(observedMidProgress[0].bottomText, /25%/, 'bottom Save pill must stay in sync with top icon')
  assert.equal(observedMidProgress[0].pctText, '25%')
  assert.equal(observedMidProgress[0].fillWidth, '25%')
  assert.equal(observedMidProgress[0].ariaNow, '25')
  assert.match(observedMidProgress[0].metaText, /1\.0 MB \/ 4\.0 MB/)
  assert.ok(slot.classList.contains('is-visible'))

  // Tapping the bottom Save button mid-download must NOT launch a duplicate download!
  const fetchCountBeforeDup = fetchCalls
  await ctrl.downloadPreviewMedia(dlUrl, '18_V12_Photoreal_Masterpiece.mp4', bottomBtn)
  assert.equal(fetchCalls, fetchCountBeforeDup, 'tapping bottom pill mid-download must deduplicate')
  assert.ok(toasts.some(t => /正在下载中/.test(t)))

  // Finish slice 2 -> iOS NotAllowedError arms ready-to-save state on card + both buttons!
  releaseSecondSlice()
  await dlPromise

  assert.equal(shareCalls, 1)
  assert.equal(slot.dataset.renderPhase, 'ready', 'progress card must show 100% green Tap-2 CTA on iOS NotAllowedError')
  assert.match(slot.innerHTML, /点此保存到相册 \/ 文件/)
  assert.ok(headerBtn.classList.contains('is-ready-share'))
  assert.equal(headerBtn.textContent, '📲')
  assert.ok(bottomBtn.classList.contains('is-ready-share'))
  assert.match(bottomBtn.textContent, /已缓存/)

  // Tapping the bottom button (or ready CTA) invokes share synchronously with 0 extra network calls!
  const fetchCountBeforeTap2 = fetchCalls
  await ctrl.downloadPreviewMedia(dlUrl, '18_V12_Photoreal_Masterpiece.mp4', bottomBtn)
  assert.equal(fetchCalls, fetchCountBeforeTap2, 'Tap #2 must reuse cached File with 0 network calls')
  assert.equal(shareCalls, 2)
  assert.equal(slot.dataset.active, '0', 'progress slot must hide cleanly after Tap #2 share finishes')
  assert.equal(headerBtn.innerHTML, '<svg></svg>', 'header button must restore original SVG icon')
})

test('cancelPreviewMediaDownload aborts in-flight slices cleanly and restores all buttons', async () => {
  const dlUrl = '/api/hosts/mac-1/fs/stream?path=big_render.mp4&cwd=%2Funity&download=1&mt=t1'
  const dlKey = buildMediaDownloadKey(dlUrl)

  const headerBtn = makeMockEl('button', {
    classes: ['icon-pill-btn', 'file-export-trigger-btn', 'is-compact-icon'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '<svg></svg>',
  })
  const bottomBtn = makeMockEl('button', {
    classes: ['media-toolbar-pill'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '⬇️ 保存/分享视频',
  })
  const { slot } = makeMockSlot(dlKey)
  let videoPausedCount = 0
  const playingVideo = { paused: false, pause() { this.paused = true; videoPausedCount += 1 } }

  const doc = {
    querySelectorAll(sel) {
      if (sel === '[data-dsh-dl-key]') return [headerBtn, bottomBtn]
      if (sel === '[data-dsh-download-slot]') return [slot]
      if (sel === 'video.file-preview-video') return [playingVideo]
      return []
    },
  }

  let capturedSignal = null
  const toasts = []
  const mockFetch = async (_url, init) => {
    capturedSignal = init?.signal || null
    return await new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        reject(err)
      })
    })
  }

  const ctrl = createFileExportController({
    getHubState: () => ({ mediaTicket: 't2' }),
    getToken: () => 'tok-1',
    fetchImpl: mockFetch,
    showToast: msg => toasts.push(msg),
    documentRef: doc,
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  const dlPromise = ctrl.downloadPreviewMedia(dlUrl, 'big_render.mp4', headerBtn)
  await new Promise(r => setTimeout(r, 15))
  assert.equal(videoPausedCount, 1, 'starting video download must pause active preview <video> so HLS does not starve upload slots')
  assert.ok(capturedSignal, 'fetchImpl must receive AbortSignal')
  assert.equal(capturedSignal.aborted, false)

  const cancelled = ctrl.cancelPreviewMediaDownload(dlKey)
  assert.equal(cancelled, true)
  assert.equal(capturedSignal.aborted, true, 'cancelling must abort in-flight HTTP fetch immediately')

  await dlPromise
  assert.ok(toasts.some(t => t.includes('已取消下载')), 'must show clean cancel toast, not failure')
  assert.ok(!toasts.some(t => t.includes('保存失败')), 'must not show error toast on user cancel')
  assert.equal(slot.dataset.active, '0')
  assert.equal(headerBtn.innerHTML, '<svg></svg>')
  assert.equal(bottomBtn.innerHTML, '⬇️ 保存/分享视频')
})

test('onSmartVideoError never appends a duplicate bottom Save button when preview already has a synced download button', async () => {
  const { createVideoPlaybackController } = await import('../../hub/web/src/media/video-playback.js')
  const appended = []
  const parent = {
    querySelector(sel) {
      if (sel === '[data-dsh-dl-key]') return { tagName: 'BUTTON' }
      return null
    },
    appendChild(node) {
      appended.push(node)
    },
  }
  const fakeDoc = {
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        dataset: {},
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v },
      }
    },
  }
  const ctrl = createVideoPlaybackController({
    documentRef: fakeDoc,
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })
  const fakeVideo = {
    currentSrc: 'https://harness.agentrun.vip/api/hosts/mac-1/fs/stream?path=demo.mp4&cwd=%2Funity',
    dataset: { videoBytes: '55050240', dshHlsFailed: '1', dshFallbackTried: '1' },
    getAttribute: () => '',
    setAttribute: () => {},
    parentElement: parent,
  }
  await ctrl.onSmartVideoError(fakeVideo)
  assert.equal(appended.length, 1, 'should only append error tip, NOT a duplicate bottom download button')
  assert.equal(appended[0].dataset.dshErrorTip, '1')
  assert.match(appended[0].textContent, /保存\/分享视频/)
})

test('P2P mid-transfer drop at 75% seamlessly resumes remaining byte range over HTTP without resetting to 0%', async () => {
  const dlUrl = '/api/hosts/mac-1/fs/stream?path=hero_58mb.mp4&cwd=%2Frepo&download=1&mt=t1'
  const dlKey = buildMediaDownloadKey(dlUrl)
  const totalBytes = 4 * 1024 * 1024 // 4 MiB total
  const p2pBytes = 3 * 1024 * 1024 // P2P drops at 75% (3 MiB)
  const tailBytes = totalBytes - p2pBytes // Remaining 1 MiB fetched over HTTP Range

  // Fill prefix and tail with deterministic distinct patterns so we can assert byte-exact assembly
  const prefixChunk = new Uint8Array(p2pBytes)
  prefixChunk.fill(0xaa)
  const tailChunk = new Uint8Array(tailBytes)
  tailChunk.fill(0x55)

  const bottomBtn = makeMockEl('button', {
    classes: ['media-toolbar-pill'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '⬇️ 保存/分享视频',
  })
  bottomBtn.dataset.dlBytes = String(totalBytes)
  const { slot, pctEl } = makeMockSlot(dlKey)
  const doc = {
    querySelectorAll(sel) {
      if (sel === '[data-dsh-dl-key]') return [bottomBtn]
      if (sel === '[data-dsh-download-slot]') return [slot]
      return []
    },
  }

  const seenRanges = []
  const pctHistory = []
  const origSetText = Object.getOwnPropertyDescriptor(pctEl, 'textContent')
  let pctVal = ''
  Object.defineProperty(pctEl, 'textContent', {
    get: () => pctVal,
    set: v => {
      pctVal = String(v)
      pctHistory.push(pctVal)
    },
    configurable: true,
  })

  let sharedFile = null
  const mockP2p = async ({ onProgress }) => {
    onProgress?.(p2pBytes, totalBytes)
    return {
      ok: false,
      partial: true,
      chunks: [prefixChunk],
      received: p2pBytes,
      totalBytes,
      mime: 'video/mp4',
      name: 'hero_58mb.mp4',
    }
  }
  const mockFetch = async (_url, init) => {
    const range = init?.headers?.Range || ''
    seenRanges.push(range)
    assert.equal(range, `bytes=${p2pBytes}-${totalBytes - 1}`, 'HTTP resume must request ONLY remaining bytes, never byte 0')
    return {
      ok: true,
      status: 206,
      headers: {
        get(k) {
          const lk = k.toLowerCase()
          if (lk === 'content-range') return `bytes ${p2pBytes}-${totalBytes - 1}/${totalBytes}`
          if (lk === 'content-type') return 'video/mp4'
          return null
        },
      },
      body: makeReadableStreamFromChunks([tailChunk]),
    }
  }

  const ctrl = createFileExportController({
    getHubState: () => ({ mediaTicket: 't2' }),
    getToken: () => 'tok-1',
    fetchImpl: mockFetch,
    fetchMediaViaWebRtcImpl: mockP2p,
    documentRef: doc,
    locationRef: { origin: 'https://harness.agentrun.vip' },
    navigatorRef: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)',
      canShare: () => true,
      share: async payload => {
        sharedFile = payload?.files?.[0] || null
      },
    },
  })

  await ctrl.downloadPreviewMedia(dlUrl, 'hero_58mb.mp4', bottomBtn)

  assert.deepEqual(seenRanges, [`bytes=${p2pBytes}-${totalBytes - 1}`])
  const idx75 = pctHistory.indexOf('75%')
  assert.ok(idx75 >= 0, `must preserve 75% progress when switching from P2P to HTTP (history: ${pctHistory.join(', ')})`)
  const after75 = pctHistory.slice(idx75)
  assert.ok(
    after75.every(p => parseInt(p, 10) >= 75),
    `progress must never regress after P2P delivered 75% (after75: ${after75.join(', ')})`,
  )
  assert.ok(sharedFile, 'assembled video File must be passed to navigator.share')
  assert.equal(sharedFile.size, totalBytes, 'assembled File must equal full 4 MiB')
  const assembled = new Uint8Array(await sharedFile.arrayBuffer())
  assert.equal(assembled[0], 0xaa)
  assert.equal(assembled[p2pBytes - 1], 0xaa)
  assert.equal(assembled[p2pBytes], 0x55)
  assert.equal(assembled[totalBytes - 1], 0x55)
  if (origSetText) Object.defineProperty(pctEl, 'textContent', origSetText)
})

test('P2P partial resume safely discards prefix if HTTP server ignores Range and returns 200 full body', async () => {
  const dlUrl = '/api/hosts/mac-1/fs/stream?path=fallback_200.mp4&cwd=%2Frepo&download=1&mt=t1'
  const dlKey = buildMediaDownloadKey(dlUrl)
  const totalBytes = 1024 * 1024
  const p2pBytes = 512 * 1024
  const prefixChunk = new Uint8Array(p2pBytes).fill(0x11)
  const fullBody = new Uint8Array(totalBytes).fill(0x22)

  const bottomBtn = makeMockEl('button', {
    classes: ['media-toolbar-pill'],
    attrs: { 'data-dsh-dl-key': dlKey },
    innerHTML: '⬇️ 保存/分享视频',
  })
  const { slot } = makeMockSlot(dlKey)
  const doc = {
    querySelectorAll(sel) {
      if (sel === '[data-dsh-dl-key]') return [bottomBtn]
      if (sel === '[data-dsh-download-slot]') return [slot]
      return []
    },
  }

  let sharedFile = null
  const ctrl = createFileExportController({
    getHubState: () => ({ mediaTicket: 't2' }),
    getToken: () => 'tok-1',
    fetchMediaViaWebRtcImpl: async ({ onProgress }) => {
      onProgress?.(p2pBytes, totalBytes)
      return {
        ok: false,
        partial: true,
        chunks: [prefixChunk],
        received: p2pBytes,
        totalBytes,
        mime: 'video/mp4',
      }
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: {
        get(k) {
          const lk = k.toLowerCase()
          if (lk === 'content-length') return String(totalBytes)
          if (lk === 'content-type') return 'video/mp4'
          return null
        },
      },
      body: makeReadableStreamFromChunks([fullBody]),
    }),
    documentRef: doc,
    locationRef: { origin: 'https://harness.agentrun.vip' },
    navigatorRef: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)',
      canShare: () => true,
      share: async payload => {
        sharedFile = payload?.files?.[0] || null
      },
    },
  })

  await ctrl.downloadPreviewMedia(dlUrl, 'fallback_200.mp4', bottomBtn)
  assert.ok(sharedFile)
  assert.equal(sharedFile.size, totalBytes, 'must NOT double-concatenate when server returns HTTP 200')
  const bytes = new Uint8Array(await sharedFile.arrayBuffer())
  assert.equal(bytes[0], 0x22)
  assert.equal(bytes[totalBytes - 1], 0x22)
})
