import test from 'node:test'
import assert from 'node:assert/strict'

import {
  toWorkspaceRelPath,
  computeChangedFilesMeta,
  fileEntryIcon,
  buildPreviewAudioBodyHtml,
  buildPreviewImageBodyHtml,
  buildPreviewErrorBodyHtml,
  createFilePreviewController,
} from '../../hub/web/src/media/file-preview-controller.js'
import {
  hasCompleteMemoryText,
  createFileExportController,
} from '../../hub/web/src/media/file-export-controller.js'
import {
  describeVideoPreviewStatus,
  createVideoPlaybackController,
} from '../../hub/web/src/media/video-playback.js'
import { createHtmlSandboxController } from '../../hub/web/src/media/html-sandbox-controller.js'
import { createInlineMediaController } from '../../hub/web/src/media/inline-media.js'

test('Wave 3 file-preview helpers: workspace relPath, changed-files meta, icons, and media HTML builders', () => {
  assert.equal(
    toWorkspaceRelPath('/Users/cc/proj/', 'file:///Users/cc/proj/src/app.ts#L10-L25'),
    'src/app.ts',
  )
  assert.equal(
    toWorkspaceRelPath('/Users/cc/proj', '/other/path/readme.md#L3'),
    '/other/path/readme.md',
  )

  const meta = computeChangedFilesMeta([
    { name: 'a.js', added: 10, removed: 2 },
    { name: 'b.js', added: 5, removed: 3 },
  ])
  assert.deepEqual(meta, { totalAdd: 15, totalDel: 5, sig: '2:15:5:a.js,b.js' })
  assert.deepEqual(computeChangedFilesMeta([]), { totalAdd: 0, totalDel: 0, sig: '' })

  assert.equal(fileEntryIcon({ isDirectory: true, name: 'src' }), '📁')
  assert.equal(fileEntryIcon({ name: 'demo.mp4' }), '🎬')
  assert.equal(fileEntryIcon({ name: 'shot.png' }), '🖼️')
  assert.equal(fileEntryIcon({ name: 'index.html' }), '🌐')
  assert.equal(fileEntryIcon({ name: 'guide.md' }), '📋')
  assert.equal(fileEntryIcon({ name: 'report.pdf' }), '📕')
  assert.equal(fileEntryIcon({ name: 'notes.txt' }), '📄')

  const audioHtml = buildPreviewAudioBodyHtml(
    { name: 'memo.mp3', relPath: 'memo.mp3', streamUrl: '/api/hosts/h1/fs/stream?path=memo.mp3', size: 8192 },
    'mt1.abc',
    '/dl/memo.mp3',
    true,
  )
  assert.match(audioHtml, /<audio class="file-preview-audio" controls playsinline preload="metadata"/)
  assert.match(audioHtml, /setPreviewAudioRate\(this, 1\.5\)/)

  const imgHtml = buildPreviewImageBodyHtml(
    { name: 'photo.jpg', relPath: 'photo.jpg', streamUrl: '/api/hosts/h1/fs/stream?path=photo.jpg', size: 400_000, _imgStatus: 'loading' },
    'h1',
    true,
    'mt1.abc',
    '/dl/photo.jpg',
    true,
  )
  assert.match(imgHtml, /onload="onPreviewImageLoad\(this\)"/)
  assert.match(imgHtml, /onerror="onPreviewImageError\(this\)"/)
  assert.match(imgHtml, /toggleOriginalPreviewImage\('h1', true\)/)

  const errHtml = buildPreviewErrorBodyHtml(
    { name: 'broken.md', _loadError: 'timeout' },
    'h1',
    false,
  )
  assert.match(errHtml, /retryFilePreview\('h1', false\)/)
})

test('Wave 3 file-preview controller: 0-RTT image/audio preview, stale loadSeq guard, and preservePreviewUiState', async () => {
  let nowTs = 10_000
  const host = {
    hostId: 'mac-1',
    online: true,
    lastFsListing: { entries: [{ name: 'shot.png', relPath: 'shot.png', size: 250_000, isDirectory: false }] },
    lastFilePreview: null,
  }
  const hubState = { hosts: [host], mediaTicket: 'mt1.tick' }
  let renderCount = 0
  let deferredResolve = null

  const ctrl = createFilePreviewController({
    isDemoMode: false,
    getHubState: () => hubState,
    getCurrentHostId: () => 'mac-1',
    getActiveSessionId: () => 's1',
    getLangPref: () => 'zh',
    apiFetch: async url => {
      if (url.includes('slow.md')) {
        return new Promise(resolve => {
          deferredResolve = () => resolve({
            ok: true,
            json: async () => ({ ok: true, name: 'slow.md', relPath: 'slow.md', kind: 'text', content: 'OLD', size: 3 }),
          })
        })
      }
      return {
        ok: true,
        json: async () => ({ ok: true, name: 'fast.md', relPath: 'fast.md', kind: 'text', content: 'NEW', size: 3 }),
      }
    },
    fetchState: async () => ({ ok: true }),
    dispatchHostCommand: async () => ({ ok: true }),
    renderAll: () => { renderCount += 1 },
    showToast: () => {},
    now: () => nowTs,
    storage: null,
    documentRef: null,
    windowRef: null,
  })

  // 1) 0-RTT image preview pins immediately without waiting for /fs/read
  await ctrl.clickRealFileEntry('mac-1', 's1', '/repo', 'shot.png', false, true)
  const pinnedImg = ctrl.pinnedDrawerPreviewByHost['mac-1']
  assert.ok(pinnedImg)
  assert.equal(pinnedImg.kind, 'image')
  assert.equal(pinnedImg._showInDrawer, true)
  assert.match(pinnedImg.streamUrl, /\/api\/hosts\/mac-1\/fs\/stream\?/)

  // 2) preservePreviewUiState keeps pinned image preview intact across polling snapshots
  const polledState = {
    hosts: [{ hostId: 'mac-1', lastFilePreview: { at: 9000, relPath: 'other.txt', content: 'stale' } }],
  }
  ctrl.preservePreviewUiState(polledState)
  assert.equal(polledState.hosts[0].lastFilePreview.relPath, 'shot.png')
  assert.equal(ctrl.pinnedDrawerPreviewByHost['mac-1'].relPath, 'shot.png')

  // 3) 0-RTT audio preview pins immediately
  await ctrl.clickRealFileEntry('mac-1', 's1', '/repo', 'clip.mp3', false, false)
  const pinnedAudio = ctrl.pinnedMainPreviewByHost['mac-1']
  assert.ok(pinnedAudio)
  assert.equal(pinnedAudio.kind, 'audio')
  assert.equal(pinnedAudio._showInMain, true)

  // 4) Stale slow.md response cannot overwrite newer fast.md preview (loadSeq guard)
  const slowPromise = ctrl.clickRealFileEntry('mac-1', 's1', '/repo', 'slow.md', false, true)
  await ctrl.clickRealFileEntry('mac-1', 's1', '/repo', 'fast.md', false, true)
  assert.equal(ctrl.pinnedDrawerPreviewByHost['mac-1'].relPath, 'fast.md')
  assert.equal(ctrl.pinnedDrawerPreviewByHost['mac-1'].content, 'NEW')
  deferredResolve()
  await slowPromise
  assert.equal(ctrl.pinnedDrawerPreviewByHost['mac-1'].relPath, 'fast.md')
  assert.equal(ctrl.pinnedDrawerPreviewByHost['mac-1'].content, 'NEW')
  assert.ok(renderCount > 0)
})

test('Wave 3 file-export controller: complete memory detection and download URL resolution', () => {
  assert.equal(hasCompleteMemoryText(null), false)
  assert.equal(hasCompleteMemoryText({ kind: 'text', content: 'hello', truncated: false }), true)
  assert.equal(hasCompleteMemoryText({ kind: 'text', content: 'hello', truncated: true }), false)
  assert.equal(hasCompleteMemoryText({ kind: 'text', content: '正在按需加载大文本预览…', truncated: false }), false)
  assert.equal(hasCompleteMemoryText({ kind: 'image' }), false)

  const exportCtrl = createFileExportController({
    isDemoMode: false,
    getHubState: () => ({ hosts: [], mediaTicket: 'mt1.sig' }),
    getToken: () => 'tok',
    getFileProjectCwd: () => '/repo',
  })

  const url = exportCtrl.resolvePreviewDownloadUrl(
    'mac-1',
    { relPath: 'docs/report.md', name: 'report.md', agentId: 'a1' },
    'mt1.sig',
    '/repo',
    'a1',
  )
  assert.match(url, /\/api\/hosts\/mac-1\/fs\/stream\?/)
  assert.match(url, /download=1/)
  assert.match(url, /mt=mt1\.sig/)

  const btnHtml = exportCtrl.buildHeaderExportBtnHtml('mac-1', { name: 'report.md', kind: 'text' }, 'text', url, 'mt1.sig', true)
  assert.match(btnHtml, /openFileExportSheet\('mac-1', true\)/)
})

test('Wave 3 video-playback controller: status badge & transcode fallback URL builder', () => {
  assert.match(describeVideoPreviewStatus({ _transcodeVideo: true }).badge, /H\.264 兼容流/)
  assert.match(describeVideoPreviewStatus({ _rawVideo: true, hlsAvailable: true }).badge, /无损原画 HLS/)
  assert.match(describeVideoPreviewStatus({ hlsAvailable: true }).badge, /HLS 切片秒播/)
  assert.match(describeVideoPreviewStatus({ hlsAvailable: false, videoProbe: { strategy: 'remux' } }).badge, /无损快启重封装/)

  const videoCtrl = createVideoPlaybackController({
    getHubState: () => ({ hosts: [], mediaTicket: 'mt1.xyz' }),
    getToken: () => 'tok',
    getLangPref: () => 'zh',
  })
  const fallback = videoCtrl.buildTranscodeFallbackSrc('https://example.com/api/hosts/h1/fs/stream?path=a.mov&raw=1&mt=old')
  assert.match(fallback, /transcode=1/)
  assert.doesNotMatch(fallback, /raw=1/)
  assert.match(fallback, /mt=mt1\.xyz/)
})

test('Wave 3 html-sandbox & inline-media controllers: overlay toggle & fallback retry guard', () => {
  let rendered = 0
  const overlays = []
  const docStub = {
    getElementById: () => ({
      classList: { toggle() {}, add() {}, remove() {} },
      style: {},
      textContent: '',
      innerHTML: '',
    }),
  }
  const htmlCtrl = createHtmlSandboxController({
    getHubState: () => ({ hosts: [], mediaTicket: 'mt1' }),
    getLangPref: () => 'zh',
    getFileProjectCwd: () => '/repo',
    trackOverlay: (k, fn) => overlays.push({ k, fn }),
    dismissOverlay: (k, fn) => fn(),
    renderAll: () => { rendered += 1 },
    renderFilePanes: () => { rendered += 1 },
    documentRef: docStub,
    windowRef: { __dshRawMdPreview: false, __dshRawHtmlPreview: false },
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  htmlCtrl.openFullscreenHtmlOverlay({ title: 'demo.html', rawHtml: '<h1>hi</h1>', hostId: 'h1', relPath: 'demo.html' })
  assert.equal(htmlCtrl.getActiveHtmlOverlay()?.title, 'demo.html')
  assert.equal(htmlCtrl.getActiveHtmlOverlay()?.showSource, false)
  htmlCtrl.toggleFullscreenHtmlSource()
  assert.equal(htmlCtrl.getActiveHtmlOverlay()?.showSource, true)
  htmlCtrl.closeFullscreenHtmlPreview()
  assert.equal(htmlCtrl.getActiveHtmlOverlay(), null)
  assert.equal(overlays.length, 1)

  const inlineCtrl = createInlineMediaController({
    getHubState: () => ({ hosts: [], mediaTicket: 'mt1.fresh' }),
  })
  const card = { dataset: {} }
  const imgEl = {
    isConnected: true,
    src: '/api/hosts/h1/fs/stream?path=primary.png&mt=stale',
    dataset: { fallbackSrc: '/api/hosts/h1/fs/stream?path=backup.png&mt=stale', backupPath: 'backup.png' },
    closest: () => card,
  }
  inlineCtrl.retryInlineMediaImage(imgEl)
  assert.equal(imgEl.dataset.usedFallback, '1')
  assert.equal(card.dataset.activeImgPath, 'backup.png')
  assert.match(imgEl.src, /path=backup\.png/)
  assert.match(imgEl.src, /mt=mt1\.fresh/)
  assert.equal(rendered, 0)
})
