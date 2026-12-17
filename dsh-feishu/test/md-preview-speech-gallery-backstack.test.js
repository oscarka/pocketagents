import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PREVIEW_SPEECH_MSG_IDX,
  createChatSpeechController,
} from '../../hub/web/src/chat/chat-speech-controller.js'
import {
  createFilePreviewController,
  resolveDocRelativePath,
  toWorkspaceRelPath,
} from '../../hub/web/src/media/file-preview-controller.js'
import { createImageLightboxController } from '../../hub/web/src/media/image-lightbox-controller.js'
import { createInlineMediaController } from '../../hub/web/src/media/inline-media.js'

function createFakeElement(tag = 'div') {
  const listeners = new Map()
  const classes = new Set()
  const attrs = new Map()
  return {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    style: {},
    dataset: {},
    disabled: false,
    src: '',
    alt: '',
    textContent: '',
    offsetWidth: 360,
    offsetHeight: 240,
    children: [],
    _innerHTML: '',
    get innerHTML() { return this._innerHTML },
    set innerHTML(v) {
      this._innerHTML = String(v || '')
      if (!this._innerHTML) this.children = []
    },
    classList: {
      add(...cs) { cs.forEach(c => classes.add(c)) },
      remove(...cs) { cs.forEach(c => classes.delete(c)) },
      contains(c) { return classes.has(c) },
      toggle(c, force) {
        const next = force === undefined ? !classes.has(c) : Boolean(force)
        if (next) classes.add(c)
        else classes.delete(c)
        return next
      },
    },
    setAttribute(k, v) { attrs.set(k, String(v)) },
    getAttribute(k) { return attrs.get(k) ?? null },
    appendChild(child) {
      this.children.push(child)
      return child
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 390, height: 700 }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type)
      if (!arr) return
      const idx = arr.indexOf(fn)
      if (idx >= 0) arr.splice(idx, 1)
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(ev)
    },
  }
}

test('1. MD doc preview renders TTS controls, speaks doc content, cycles speed, and stops on drawer teardown', async () => {
  const spokenTexts = []
  let cancelled = 0
  const fakeSynth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [{ name: 'Tingting', lang: 'zh-CN' }],
    speak(u) {
      this.speaking = true
      spokenTexts.push({ text: u.text, rate: u.rate })
    },
    cancel() {
      cancelled += 1
      this.speaking = false
    },
  }
  class FakeUtterance {
    constructor(text) {
      this.text = text
      this.rate = 1
      this.lang = 'zh-CN'
    }
  }
  const winStub = {
    speechSynthesis: fakeSynth,
    SpeechSynthesisUtterance: FakeUtterance,
  }
  const docStub = {
    querySelectorAll: () => [],
    createElement: () => createFakeElement('div'),
  }

  const speechCtrl = createChatSpeechController({
    windowRef: winStub,
    documentRef: docStub,
    navigatorRef: { userAgent: 'Mozilla/5.0 (iPhone)' },
    storage: { getItem: () => null, setItem: () => {} },
  })

  const docKey = 'doc:mac-1:notes/index.md'
  const idleHtml = speechCtrl.renderDocPreviewSpeechControlsHtml(docKey, 'mac-1', true)
  assert.match(idleHtml, /toggleSpeakFilePreview\('mac-1', true\)/)
  assert.match(idleHtml, /🔊 播报/)

  // Start speaking the MD doc
  speechCtrl.toggleSpeakDocPreview(docKey, '# 标题\n\n这是我的 Markdown 知识库第一段内容，用来测试语音朗读。')
  assert.equal(speechCtrl.activeSpeechState.playing, true)
  assert.equal(speechCtrl.activeSpeechState.msgIdx, PREVIEW_SPEECH_MSG_IDX)
  assert.equal(speechCtrl.activeSpeechState.sessionId, docKey)
  assert.ok(spokenTexts.length >= 1)
  assert.match(spokenTexts[0].text, /知识库/)

  const playingHtml = speechCtrl.renderDocPreviewSpeechControlsHtml(docKey, 'mac-1', true)
  assert.match(playingHtml, /stopAssistantSpeech\(\)/)
  assert.match(playingHtml, /⏹ 停止/)
  assert.match(playingHtml, /cycleAssistantSpeechRate\(-102\)/)

  // Cycle rate while speaking MD doc keeps speaking at 1.25x
  speechCtrl.cycleAssistantSpeechRate(PREVIEW_SPEECH_MSG_IDX)
  assert.equal(speechCtrl.activeSpeechState.rate, 1.25)
  assert.equal(speechCtrl.activeSpeechState.playing, true)

  // Stop doc speech when closing MD preview
  speechCtrl.stopDocPreviewSpeechIfActive()
  assert.equal(speechCtrl.activeSpeechState.playing, false)
  assert.ok(cancelled >= 1)
})

test('2. Lightbox gallery supports horizontal swipe left/right, prev/next stepping, 1/N counter, boundary guard, and keyboard arrows', () => {
  const overlay = createFakeElement('div')
  const stage = createFakeElement('div')
  const titleEl = createFakeElement('span')
  const counterEl = createFakeElement('span')
  const zoomBtn = createFakeElement('button')
  const origBtn = createFakeElement('button')
  const hintEl = createFakeElement('div')
  const prevBtn = createFakeElement('button')
  const nextBtn = createFakeElement('button')
  let createdImg = null
  const preloaded = []
  const toasts = []
  const winListeners = new Map()
  let clock = 10_000

  class FakeImage {
    set src(v) { preloaded.push(v) }
  }

  const docStub = {
    getElementById(id) {
      return {
        imageLightboxOverlay: overlay,
        imageLightboxStage: stage,
        imageLightboxTitle: titleEl,
        imageLightboxCounter: counterEl,
        imageLightboxZoomBadge: zoomBtn,
        imageLightboxOrigBtn: origBtn,
        imageLightboxHint: hintEl,
        imageLightboxPrevBtn: prevBtn,
        imageLightboxNextBtn: nextBtn,
        imageLightboxImg: createdImg,
      }[id] || null
    },
    createElement(tag) {
      const el = createFakeElement(tag)
      if (tag === 'img') createdImg = el
      return el
    },
  }
  const winStub = {
    innerWidth: 390,
    innerHeight: 844,
    location: { href: 'https://harness.agentrun.vip/' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, [])
      winListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type)
      if (arr) {
        const i = arr.indexOf(fn)
        if (i >= 0) arr.splice(i, 1)
      }
    },
  }

  const ctrl = createImageLightboxController({
    getLangPref: () => 'zh',
    trackOverlay: () => {},
    dismissOverlay: (_k, fn) => fn(),
    showToast: m => toasts.push(m),
    documentRef: docStub,
    windowRef: winStub,
    ImageCtor: FakeImage,
    now: () => clock,
  })

  const items = [
    { src: '/api/hosts/m1/fs/stream?path=a.png&thumb=1&mt=t', title: 'a.png' },
    { src: '/api/hosts/m1/fs/stream?path=b.png&thumb=1&mt=t', title: 'b.png' },
    { src: '/api/hosts/m1/fs/stream?path=c.png&thumb=1&mt=t', title: 'c.png' },
  ]
  ctrl.openImageLightbox({ items, index: 0 })

  assert.equal(counterEl.textContent, '1 / 3')
  assert.equal(counterEl.style.display, 'inline-flex')
  assert.equal(prevBtn.style.display, 'inline-flex')
  assert.equal(prevBtn.disabled, true)
  assert.equal(nextBtn.disabled, false)
  assert.equal(titleEl.textContent, 'a.png')
  assert.ok(preloaded.includes(items[1].src), 'next adjacent image should preload')

  // Swipe left (dx = -110) moves from 1/3 -> 2/3
  stage.dispatch('touchstart', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 280, clientY: 360 }] })
  clock += 90
  stage.dispatch('touchmove', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 170, clientY: 364 }] })
  stage.dispatch('touchend', { cancelable: true, preventDefault() {}, target: createdImg, touches: [], changedTouches: [{ clientX: 170, clientY: 364 }] })
  assert.equal(ctrl.getActiveLightbox().index, 1)
  assert.equal(counterEl.textContent, '2 / 3')
  assert.equal(titleEl.textContent, 'b.png')
  assert.equal(createdImg.src, items[1].src)
  assert.equal(prevBtn.disabled, false)
  assert.equal(nextBtn.disabled, false)

  // Keyboard ArrowRight moves from 2/3 -> 3/3
  for (const fn of winListeners.get('keydown') || []) fn({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(ctrl.getActiveLightbox().index, 2)
  assert.equal(counterEl.textContent, '3 / 3')
  assert.equal(nextBtn.disabled, true)

  // Stepping past last shows boundary toast and stays at 3/3
  assert.equal(ctrl.stepImageLightbox(1), false)
  assert.ok(toasts.some(t => t.includes('最后一张')))

  // Swipe right (dx = +110) moves from 3/3 -> 2/3
  clock += 300
  stage.dispatch('touchstart', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 100, clientY: 360 }] })
  clock += 90
  stage.dispatch('touchmove', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 210, clientY: 365 }] })
  stage.dispatch('touchend', { cancelable: true, preventDefault() {}, target: createdImg, touches: [], changedTouches: [{ clientX: 210, clientY: 365 }] })
  assert.equal(ctrl.getActiveLightbox().index, 1)
  assert.equal(counterEl.textContent, '2 / 3')

  // Close restores clean state and hides gallery nav controls
  ctrl.closeImageLightbox()
  assert.equal(ctrl.getActiveLightbox(), null)
  assert.equal(prevBtn.style.display, 'none')
  assert.equal(counterEl.style.display, 'none')
})

test('3. Inline MD image hydration resolves relative paths against docBaseRelPath and taps open gallery lightbox directly', async () => {
  const openedEls = []
  let fallbackOpened = ''
  const imgNode1 = createFakeElement('span')
  imgNode1.classList.add('md-local-img-pending')
  imgNode1.setAttribute('data-local-img-path', './charts/fig1.png')
  const imgNode2 = createFakeElement('span')
  imgNode2.classList.add('md-local-img-pending')
  imgNode2.setAttribute('data-local-img-path', './charts/fig2.png')

  const containerEl = {
    querySelectorAll(sel) {
      if (sel === '.md-local-img-pending[data-local-img-path]') return [imgNode1, imgNode2]
      return []
    },
  }

  const inlineCtrl = createInlineMediaController({
    getHubState: () => ({ mediaTicket: 'mt1_demo' }),
    toWorkspaceRelPath,
    resolveDocRelativePath,
    openChatFileLink: async p => { fallbackOpened = p },
    openImageLightboxFromEl: el => openedEls.push(el),
    windowRef: {},
  })

  await inlineCtrl.hydrateInlineChatImages(
    { id: 'sess-1', hostId: 'mac-1', cwd: '/Users/cc/wiki', artifacts: [] },
    containerEl,
    { docBaseRelPath: 'notes/index.md' },
  )

  // Both relative paths resolved against notes/index.md -> notes/charts/fig1.png & fig2.png!
  assert.match(imgNode1.innerHTML, /path=notes%2Fcharts%2Ffig1\.png/)
  assert.match(imgNode2.innerHTML, /path=notes%2Fcharts%2Ffig2\.png/)
  assert.match(imgNode1.getAttribute('onclick') || '', /openInlineImageCard\(this,/)

  // Clicking hydrated image card opens lightbox directly (not openChatFileLink!)
  const fakeImg = { tagName: 'IMG', currentSrc: '/api/hosts/mac-1/fs/stream?path=notes%2Fcharts%2Ffig1.png', complete: true, naturalWidth: 800 }
  inlineCtrl.openInlineImageCard({ querySelector: () => fakeImg }, 'notes%2Fcharts%2Ffig1.png')
  assert.equal(openedEls.length, 1)
  assert.equal(openedEls[0], fakeImg)
  assert.equal(fallbackOpened, '')
})

test('4. Opening video/sub-file from an open MD preview pushes back-stack, renders ✕ 返回 index.md button, and restores scrollTop on return', async () => {
  const hostObj = {
    hostId: 'mac-1',
    hostName: 'MacBook',
    bridgeState: {
      tasks: [{ id: 'sess-1', cwd: '/Users/cc/wiki', project: 'wiki', hostId: 'mac-1', hostName: 'MacBook' }],
    },
    lastFsListing: { rootCwd: '/Users/cc/wiki', subDir: '', entries: [] },
  }
  const drawerSheet = createFakeElement('div')
  const drawerBody = createFakeElement('div')
  drawerBody.scrollTop = 0
  drawerBody.querySelector = sel => (sel === '.file-preview-body' && drawerBody.innerHTML.includes('file-preview-body') ? {} : null)
  drawerBody.querySelectorAll = () => []
  const drawerTitle = createFakeElement('span')

  let stoppedDocSpeech = 0
  let ctrl
  ctrl = createFilePreviewController({
    getHubState: () => ({ hosts: [hostObj], mediaTicket: 'mt1_tok' }),
    getActiveSessionId: () => 'sess-1',
    findSessionGlobal: () => ({ host: hostObj, session: hostObj.bridgeState.tasks[0] }),
    renderDocPreviewSpeechControlsHtml: (_key, hId, inD) => `<span data-md-speak-group="1"><button onclick="toggleSpeakFilePreview('${hId}', ${inD})">🔊 播报</button></span>`,
    stopDocPreviewSpeechIfActive: () => { stoppedDocSpeech += 1 },
    openSheet: () => { drawerSheet.classList.add('open') },
    renderAll: () => { ctrl?.renderInChatFileDrawerBody?.() },
    apiFetch: async url => {
      if (url.includes('fs/read') && url.includes('detail.md')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            name: 'detail.md',
            relPath: 'notes/detail.md',
            kind: 'text',
            content: '# Detail Doc\n\nSub document text',
          }),
        }
      }
      if (url.includes('fs/read') && url.includes('demo.mp4')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            name: 'demo.mp4',
            relPath: 'notes/demo.mp4',
            kind: 'video',
            size: 120000,
            streamUrl: '/api/hosts/mac-1/fs/stream?path=notes%2Fdemo.mp4',
          }),
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    },
    documentRef: {
      body: createFakeElement('body'),
      getElementById(id) {
        if (id === 'inChatFileSheet') return drawerSheet
        if (id === 'inChatFileBody') return drawerBody
        if (id === 'inChatFileTitle') return drawerTitle
        return null
      },
    },
    windowRef: {},
  })

  // Step 1: Open parent index.md in drawer with 2 embedded images & scroll down to 420px
  const parentMd = {
    at: 1001,
    agentId: 'sess-1',
    relPath: 'notes/index.md',
    name: 'index.md',
    kind: 'text',
    content: '# 我的笔记\n\n![图1](./pic1.png)\n![图2](./pic2.png)\n[视频](./demo.mp4)',
    _showInDrawer: true,
    _showInMain: false,
  }
  hostObj.lastFilePreview = parentMd
  ctrl.pinDrawerOptimisticPreview('mac-1', parentMd)
  drawerSheet.classList.add('open')
  ctrl.renderInChatFileDrawerBody()

  assert.match(drawerBody.innerHTML, /🔊 播报/, 'MD preview header must include TTS speech button')
  assert.match(drawerBody.innerHTML, /‹ 返回目录/, 'Root MD preview shows directory back button')

  // Simulate user scrolling halfway through index.md
  drawerBody.scrollTop = 420

  // Step 2: Click relative link ./demo.mp4 from inside index.md
  await ctrl.openChatFileLink(encodeURIComponent('./demo.mp4'))
  assert.equal(ctrl.getPinnedPreviewTarget('mac-1', true)?.relPath, 'notes/demo.mp4')
  assert.match(drawerBody.innerHTML, /back-to-doc-pill/, 'Child video opened from MD must render highlighted close-to-doc button')
  assert.match(drawerBody.innerHTML, /✕ 返回 index\.md/, 'Back button must clearly name parent MD document')

  // Also check parent MD image gallery extraction when viewing a linked image from index.md
  const linkedImgPreview = {
    at: 1005,
    agentId: 'sess-1',
    relPath: 'notes/pic1.png',
    name: 'pic1.png',
    kind: 'image',
    streamUrl: '/api/hosts/mac-1/fs/stream?path=notes%2Fpic1.png',
    _showInDrawer: true,
  }
  ctrl.pinDrawerOptimisticPreview('mac-1', linkedImgPreview)
  const gallery = ctrl.getPreviewImageGallery('mac-1', true)
  assert.ok(gallery && gallery.items.length === 2, 'Should extract both images from parent MD doc for gallery swipe')
  assert.equal(gallery.index, 0)

  // Step 3: Tap "✕ 返回 index.md" -> pops straight back to index.md and restores scrollTop = 420!
  ctrl.backFromDrawerPreview()
  assert.equal(ctrl.getPinnedPreviewTarget('mac-1', true)?.relPath, 'notes/index.md')
  assert.equal(drawerBody.scrollTop, 420, 'Exact scroll position in index.md must be restored on return')
  assert.match(drawerBody.innerHTML, /‹ 返回目录/, 'Now back at root MD doc')

  // Step 4: Tap "‹ 返回目录" now leaves MD preview and stops doc speech
  ctrl.backFromDrawerPreview()
  assert.equal(stoppedDocSpeech, 1)
  assert.equal(hostObj.lastFilePreview._showInDrawer, false)
})
