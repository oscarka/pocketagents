import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPreviewImageBodyHtml } from '../../hub/web/src/media/file-preview-controller.js'
import {
  IMAGE_ZOOM_DOUBLE_TAP,
  clampPanOffsets,
  clampZoomScale,
  computeFocalZoomState,
  createImageLightboxController,
  deriveOriginalImageUrl,
} from '../../hub/web/src/media/image-lightbox-controller.js'

test('v0.9.60 pure focal-point zoom math, boundary clamping, and thumb->original URL derivation', () => {
  assert.equal(clampZoomScale(0.2), 1)
  assert.equal(clampZoomScale(12), 6)
  assert.equal(clampZoomScale(NaN), 1)
  assert.equal(clampZoomScale(2.5), 2.5)

  // At 1x zoom, pan is always centered (0, 0)
  assert.deepEqual(clampPanOffsets(120, -90, 1, 390, 460, 390, 844), { tx: 0, ty: 0 })

  // Portrait 1280x1512 image fitted at 390x460 inside 390x844 viewport, zoomed 3x -> scaled 1170x1380
  // maxTx = (1170 - 390) / 2 = 390, maxTy = (1380 - 844) / 2 = 268
  assert.deepEqual(clampPanOffsets(999, -999, 3, 390, 460, 390, 844), { tx: 390, ty: -268 })
  assert.deepEqual(clampPanOffsets(-180, 110, 3, 390, 460, 390, 844), { tx: -180, ty: 110 })

  // Focal zoom from 1x -> 2.5x centered at (fx=+100, fy=-80):
  // ix=100, iy=-80 -> rawTx = 100 - 250 = -150, rawTy = -80 - (-200) = +120
  const zoomed = computeFocalZoomState(
    { scale: 1, tx: 0, ty: 0 },
    IMAGE_ZOOM_DOUBLE_TAP,
    100,
    -80,
    100,
    -80,
    { baseW: 390, baseH: 500, viewW: 390, viewH: 600 },
  )
  assert.equal(zoomed.scale, 2.5)
  assert.equal(zoomed.tx, -150)
  assert.equal(zoomed.ty, 120)

  assert.equal(
    deriveOriginalImageUrl('/api/hosts/h1/fs/stream?path=a.png&thumb=1&mt=abc'),
    '/api/hosts/h1/fs/stream?path=a.png&mt=abc',
  )
  assert.equal(
    deriveOriginalImageUrl('/api/hosts/h1/fs/stream?path=a.png&thumb=1'),
    '/api/hosts/h1/fs/stream?path=a.png',
  )
  assert.equal(deriveOriginalImageUrl('/api/hosts/h1/fs/stream?path=a.png&mt=abc'), '')
  assert.equal(deriveOriginalImageUrl('data:image/png;base64,AAAA'), '')
})

test('v0.9.60 image-lightbox controller handles 2-finger pinch, pan, auto-HD original upgrade, reset, and pull-down dismiss', () => {
  const listeners = new Map()
  const makeNode = (tag = 'div', props = {}) => {
    const node = {
      tagName: tag.toUpperCase(),
      style: {},
      dataset: {},
      textContent: '',
      innerHTML: '',
      disabled: false,
      isConnected: true,
      children: [],
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c) },
        remove(c) { this._set.delete(c) },
        toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c) },
        contains(c) { return this._set.has(c) },
      },
      appendChild(child) { this.children.push(child); return child },
      contains(t) { return t === this || this.children.includes(t) },
      querySelectorAll() { return [] },
      addEventListener(type, fn) {
        if (!listeners.has(this)) listeners.set(this, new Map())
        const m = listeners.get(this)
        if (!m.has(type)) m.set(type, [])
        m.get(type).push(fn)
      },
      removeEventListener(type, fn) {
        const list = listeners.get(this)?.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type, ev) {
        for (const fn of [...(listeners.get(this)?.get(type) || [])]) fn(ev)
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 390, height: 760 }
      },
      offsetWidth: 390,
      offsetHeight: 460,
      ...props,
    }
    return node
  }

  let createdImg = null
  const elements = {
    imageLightboxOverlay: makeNode('div'),
    imageLightboxStage: makeNode('div'),
    imageLightboxTitle: makeNode('span'),
    imageLightboxZoomBadge: makeNode('button'),
    imageLightboxOrigBtn: makeNode('button'),
    imageLightboxHint: makeNode('div'),
  }
  const winStub = makeNode('window', { innerWidth: 390, innerHeight: 844 })
  const docStub = {
    getElementById: id => elements[id] || null,
    createElement(tag) {
      const el = makeNode(tag)
      if (tag === 'img') {
        createdImg = el
        elements.imageLightboxImg = el
      }
      return el
    },
  }

  const preloaded = []
  class FakeImage {
    set src(val) {
      this._src = val
      preloaded.push(val)
      if (typeof this.onload === 'function') this.onload()
    }
    get src() { return this._src }
  }

  let clock = 1000
  const tracked = []
  const toasts = []
  const ctrl = createImageLightboxController({
    getLangPref: () => 'zh',
    trackOverlay: (k, fn) => tracked.push({ k, fn }),
    dismissOverlay: (_k, fn) => fn(),
    showToast: m => toasts.push(m),
    documentRef: docStub,
    windowRef: winStub,
    ImageCtor: FakeImage,
    now: () => clock,
  })

  const thumbUrl = '/api/hosts/mac-1/fs/stream?path=calendar.png&thumb=1&mt=mt1'
  const origUrl = '/api/hosts/mac-1/fs/stream?path=calendar.png&mt=mt1'
  ctrl.openImageLightbox({ src: thumbUrl, title: 'calendar.png' })

  assert.equal(elements.imageLightboxOverlay.style.display, 'flex')
  assert.equal(elements.imageLightboxOrigBtn.textContent, '🔍 原图')
  assert.equal(createdImg.src, thumbUrl)
  assert.equal(tracked.length, 1)

  const stage = elements.imageLightboxStage
  // 1) Two-finger pinch from dist=100 -> dist=240 (scale 2.4x)
  let prevented = false
  stage.dispatch('touchstart', {
    cancelable: true,
    preventDefault() { prevented = true },
    target: createdImg,
    touches: [{ clientX: 145, clientY: 380 }, { clientX: 245, clientY: 380 }],
  })
  stage.dispatch('touchmove', {
    cancelable: true,
    preventDefault() { prevented = true },
    target: createdImg,
    touches: [{ clientX: 75, clientY: 380 }, { clientX: 315, clientY: 380 }],
  })
  stage.dispatch('touchend', { cancelable: true, preventDefault() {}, target: createdImg, touches: [], changedTouches: [] })

  assert.equal(prevented, true, 'pinch must call preventDefault to stop iOS browser bounce')
  const stAfterPinch = ctrl.getLightboxZoomState()
  assert.ok(Math.abs(stAfterPinch.scale - 2.4) < 0.02, `expected ~2.4x, got ${stAfterPinch.scale}`)
  assert.equal(createdImg.dataset.zoomActive, '1')
  assert.equal(elements.imageLightboxZoomBadge.textContent, '2.4× · 还原')
  assert.equal(elements.imageLightboxHint.style.opacity, '0')

  // Auto-HD upgrade must have silently swapped to lossless original URL without resetting zoom!
  assert.deepEqual(preloaded, [origUrl])
  assert.equal(createdImg.src, origUrl)
  assert.equal(elements.imageLightboxOrigBtn.textContent, '✨ 原图')
  assert.ok(toasts.some(t => t.includes('无损原图')))

  // 2) Single-finger pan while zoomed moves image cleanly
  stage.dispatch('touchstart', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 200, clientY: 380 }] })
  stage.dispatch('touchmove', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 120, clientY: 330 }] })
  stage.dispatch('touchend', { cancelable: true, preventDefault() {}, target: createdImg, touches: [], changedTouches: [{ clientX: 120, clientY: 330 }] })
  const stAfterPan = ctrl.getLightboxZoomState()
  assert.equal(stAfterPan.scale, stAfterPinch.scale)
  assert.equal(stAfterPan.tx, -80)
  assert.equal(stAfterPan.ty, -50)

  // 3) Reset snaps cleanly back to 1.0x
  ctrl.resetImageLightboxZoom()
  assert.deepEqual(ctrl.getLightboxZoomState(), { scale: 1, tx: 0, ty: 0 })
  assert.equal(createdImg.dataset.zoomActive, '0')
  assert.equal(elements.imageLightboxZoomBadge.textContent, '1.0×')

  // 4) Single-finger pull-down at 1x (> 95px) dismisses lightbox
  clock += 500
  stage.dispatch('touchstart', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 195, clientY: 300 }] })
  clock += 120
  stage.dispatch('touchmove', { cancelable: true, preventDefault() {}, target: createdImg, touches: [{ clientX: 198, clientY: 450 }] })
  stage.dispatch('touchend', { cancelable: true, preventDefault() {}, target: createdImg, touches: [], changedTouches: [{ clientX: 198, clientY: 450 }] })
  assert.equal(ctrl.getActiveLightbox(), null)
  assert.equal(elements.imageLightboxOverlay.style.display, 'none')
})

test('v0.9.60 buildPreviewImageBodyHtml embeds data-orig-src and fullscreen lightbox trigger button', () => {
  const html = buildPreviewImageBodyHtml(
    {
      name: 'calendar_reschedule_sheet.png',
      relPath: 'shots/calendar_reschedule_sheet.png',
      kind: 'image',
      size: 620 * 1024,
      streamUrl: '/api/hosts/mac-1/fs/stream?path=shots%2Fcalendar_reschedule_sheet.png',
      _origImage: false,
    },
    'mac-1',
    true,
    'mt1.tok',
    '/api/hosts/mac-1/fs/stream?path=shots%2Fcalendar_reschedule_sheet.png&download=1&mt=mt1.tok',
    true,
  )
  assert.match(html, /src="\/api\/hosts\/mac-1\/fs\/stream\?path=shots%2Fcalendar_reschedule_sheet\.png&amp;thumb=1&amp;mt=mt1\.tok"/)
  assert.match(html, /data-orig-src="\/api\/hosts\/mac-1\/fs\/stream\?path=shots%2Fcalendar_reschedule_sheet\.png&amp;mt=mt1\.tok"/)
  assert.match(html, /openImageLightboxFromPreview\('mac-1', true\)/)
  assert.match(html, /⛶ 全屏大图/)
  assert.match(html, /双指缩放 \/ 点图全屏 \/ 长按保存/)
})
