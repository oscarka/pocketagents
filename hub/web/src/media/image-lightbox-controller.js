// Mobile pinch-to-zoom, double-tap zoom, pan, pull-to-dismiss, and fullscreen image lightbox controller.
// Pure transform math helpers are exported so Node unit tests can verify exact focal zooming & clamping without DOM.

import { applyLangToDom } from '../utils/i18n.js';

export const IMAGE_ZOOM_MIN = 1;
export const IMAGE_ZOOM_MAX = 6;
export const IMAGE_ZOOM_DOUBLE_TAP = 2.5;
export const IMAGE_ZOOM_AUTO_HD_THRESHOLD = 1.35;

export function clampZoomScale(scale, { min = IMAGE_ZOOM_MIN, max = IMAGE_ZOOM_MAX } = {}) {
  const n = Number(scale);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function clampPanOffsets(tx, ty, scale, baseW, baseH, viewW, viewH) {
  const s = Math.max(IMAGE_ZOOM_MIN, Number(scale) || IMAGE_ZOOM_MIN);
  if (s <= 1.01) {
    return { tx: 0, ty: 0 };
  }
  const scaledW = Math.max(0, Number(baseW) || 0) * s;
  const scaledH = Math.max(0, Number(baseH) || 0) * s;
  const maxTx = Math.max(0, (scaledW - Math.max(0, Number(viewW) || 0)) / 2);
  const maxTy = Math.max(0, (scaledH - Math.max(0, Number(viewH) || 0)) / 2);
  const clamp = (v, lim) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-lim, Math.min(lim, n));
  };
  return {
    tx: clamp(tx, maxTx),
    ty: clamp(ty, maxTy),
  };
}

/**
 * Compute new `{ scale, tx, ty }` keeping the image point under `(focalX0, focalY0)`
 * aligned with `(focalX1, focalY1)` (both expressed relative to the viewport center).
 */
export function computeFocalZoomState(
  prevState,
  nextScaleRaw,
  focalX0,
  focalY0,
  focalX1,
  focalY1,
  bounds = {},
) {
  const s0 = Math.max(0.5, Number(prevState?.scale) || 1);
  const tx0 = Number(prevState?.tx) || 0;
  const ty0 = Number(prevState?.ty) || 0;
  const min = Number.isFinite(bounds.minScale) ? bounds.minScale : IMAGE_ZOOM_MIN;
  const max = Number.isFinite(bounds.maxScale) ? bounds.maxScale : IMAGE_ZOOM_MAX;
  const s1 = clampZoomScale(nextScaleRaw, { min, max });

  const ix = (focalX0 - tx0) / s0;
  const iy = (focalY0 - ty0) / s0;
  const rawTx = focalX1 - ix * s1;
  const rawTy = focalY1 - iy * s1;

  if (bounds.allowRubberBand && s1 < IMAGE_ZOOM_MIN) {
    return { scale: s1, tx: rawTx * 0.35, ty: rawTy * 0.35 };
  }
  const clamped = clampPanOffsets(
    rawTx,
    rawTy,
    s1,
    bounds.baseW ?? 0,
    bounds.baseH ?? 0,
    bounds.viewW ?? 0,
    bounds.viewH ?? 0,
  );
  return { scale: s1, tx: clamped.tx, ty: clamped.ty };
}

export function deriveOriginalImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || /^(?:data:|blob:)/i.test(s)) return '';
  if (!/[?&]thumb=1(?:&|$)/i.test(s)) return '';
  return s
    .replace(/([?&])thumb=1(&|$)/i, (_m, sep, trail) => (trail === '&' ? sep : ''))
    .replace(/[?&]$/, '');
}

function getTouchDistance(t1, t2) {
  return Math.hypot((t2.clientX || 0) - (t1.clientX || 0), (t2.clientY || 0) - (t1.clientY || 0));
}

function getTouchMidpoint(t1, t2) {
  return {
    x: ((t1.clientX || 0) + (t2.clientX || 0)) / 2,
    y: ((t1.clientY || 0) + (t2.clientY || 0)) / 2,
  };
}

function createZoomSurfaceBinder(stageEl, imgEl, opts = {}) {
  const {
    allowPullDownDismiss = false,
    onSingleTap = null,
    onPullDismissProgress = null,
    onPullDismissCommit = null,
    onZoomChange = null,
    onRequestOriginalHd = null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = opts;

  let state = { scale: 1, tx: 0, ty: 0 };
  let mode = 'idle'; // 'idle' | 'pinch' | 'pan' | 'pull' | 'mouse-pan'
  let pinchStartDist = 0;
  let pinchStartState = { scale: 1, tx: 0, ty: 0 };
  let pinchStartFocal = { x: 0, y: 0 };
  let panStartX = 0;
  let panStartY = 0;
  let panStartTx = 0;
  let panStartTy = 0;
  let pullStartY = 0;
  let pullStartAt = 0;
  let lastPullDy = 0;
  let lastTapAt = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let lastTouchEndAt = 0;
  let singleTapTimer = null;
  let movedSinceDown = false;
  let hdRequested = false;

  function getRects() {
    const sr = stageEl.getBoundingClientRect ? stageEl.getBoundingClientRect() : { left: 0, top: 0, width: 390, height: 600 };
    const viewW = sr.width || (windowRef?.innerWidth || 390);
    const viewH = sr.height || (windowRef?.innerHeight || 600);
    // Use layout offsetWidth/offsetHeight (unaffected by CSS transform scale!)
    const baseW = imgEl.offsetWidth || (imgEl.getBoundingClientRect ? imgEl.getBoundingClientRect().width / Math.max(1, state.scale) : viewW);
    const baseH = imgEl.offsetHeight || (imgEl.getBoundingClientRect ? imgEl.getBoundingClientRect().height / Math.max(1, state.scale) : viewH);
    return {
      left: sr.left || 0,
      top: sr.top || 0,
      viewW,
      viewH,
      vcx: (sr.left || 0) + viewW / 2,
      vcy: (sr.top || 0) + viewH / 2,
      baseW,
      baseH,
    };
  }

  function applyTransform(animated = false) {
    if (!imgEl || !imgEl.style) return;
    imgEl.style.transition = animated ? 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    imgEl.style.transformOrigin = 'center center';
    if (state.scale <= 1.005 && Math.abs(state.tx) < 0.5 && Math.abs(state.ty) < 0.5) {
      imgEl.style.transform = '';
      if (imgEl.dataset) imgEl.dataset.zoomActive = '0';
      stageEl.classList?.remove?.('is-zoomed');
    } else {
      imgEl.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
      if (imgEl.dataset) imgEl.dataset.zoomActive = '1';
      stageEl.classList?.add?.('is-zoomed');
    }
    if (state.scale >= IMAGE_ZOOM_AUTO_HD_THRESHOLD && !hdRequested) {
      hdRequested = true;
      onRequestOriginalHd?.();
    }
    onZoomChange?.(state);
  }

  function reset(animated = true) {
    state = { scale: 1, tx: 0, ty: 0 };
    mode = 'idle';
    if (singleTapTimer) {
      clearTimeout(singleTapTimer);
      singleTapTimer = null;
    }
    applyTransform(animated);
  }

  function zoomToAtClientPoint(targetScale, clientX, clientY, animated = true) {
    const r = getRects();
    const fx = clientX - r.vcx;
    const fy = clientY - r.vcy;
    state = computeFocalZoomState(state, targetScale, fx, fy, fx, fy, {
      baseW: r.baseW,
      baseH: r.baseH,
      viewW: r.viewW,
      viewH: r.viewH,
    });
    applyTransform(animated);
  }

  function stepZoom(factor) {
    const r = getRects();
    const next = clampZoomScale(state.scale * factor);
    zoomToAtClientPoint(next, r.vcx, r.vcy, true);
  }

  function onTouchStart(e) {
    if (!e.touches || e.touches.length === 0) return;
    if (e.target?.closest?.('button, a, .img-zoom-hud-pill')) return;
    if (e.touches.length >= 2) {
      if (singleTapTimer) {
        clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
      if (e.cancelable) {
        try { e.preventDefault(); } catch { }
      }
      const r = getRects();
      const mid = getTouchMidpoint(e.touches[0], e.touches[1]);
      mode = 'pinch';
      movedSinceDown = true;
      pinchStartDist = Math.max(10, getTouchDistance(e.touches[0], e.touches[1]));
      pinchStartState = { ...state };
      pinchStartFocal = { x: mid.x - r.vcx, y: mid.y - r.vcy };
      return;
    }
    const t = e.touches[0];
    panStartX = t.clientX;
    panStartY = t.clientY;
    panStartTx = state.tx;
    panStartTy = state.ty;
    pullStartY = t.clientY;
    pullStartAt = now();
    lastPullDy = 0;
    movedSinceDown = false;
    mode = state.scale > 1.02 ? 'pan' : 'idle';
  }

  function onTouchMove(e) {
    if (!e.touches || e.touches.length === 0) return;
    if (e.touches.length >= 2) {
      if (e.cancelable) {
        try { e.preventDefault(); } catch { }
      }
      const r = getRects();
      if (mode !== 'pinch') {
        const mid0 = getTouchMidpoint(e.touches[0], e.touches[1]);
        mode = 'pinch';
        pinchStartDist = Math.max(10, getTouchDistance(e.touches[0], e.touches[1]));
        pinchStartState = { ...state };
        pinchStartFocal = { x: mid0.x - r.vcx, y: mid0.y - r.vcy };
      }
      const curDist = Math.max(10, getTouchDistance(e.touches[0], e.touches[1]));
      const mid1 = getTouchMidpoint(e.touches[0], e.touches[1]);
      const nextScale = pinchStartState.scale * (curDist / pinchStartDist);
      state = computeFocalZoomState(
        pinchStartState,
        nextScale,
        pinchStartFocal.x,
        pinchStartFocal.y,
        mid1.x - r.vcx,
        mid1.y - r.vcy,
        {
          minScale: 0.72,
          maxScale: IMAGE_ZOOM_MAX,
          allowRubberBand: true,
          baseW: r.baseW,
          baseH: r.baseH,
          viewW: r.viewW,
          viewH: r.viewH,
        },
      );
      movedSinceDown = true;
      applyTransform(false);
      return;
    }

    const t = e.touches[0];
    const dx = t.clientX - panStartX;
    const dy = t.clientY - panStartY;
    if (Math.hypot(dx, dy) > 8) {
      movedSinceDown = true;
    }

    if (mode === 'pan' && state.scale > 1.02) {
      if (e.cancelable) {
        try { e.preventDefault(); } catch { }
      }
      const r = getRects();
      const clamped = clampPanOffsets(panStartTx + dx, panStartTy + dy, state.scale, r.baseW, r.baseH, r.viewW, r.viewH);
      state = { scale: state.scale, tx: clamped.tx, ty: clamped.ty };
      applyTransform(false);
      return;
    }

    if (allowPullDownDismiss && state.scale <= 1.02) {
      if (mode === 'idle' && dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.25) {
        mode = 'pull';
      }
      if (mode === 'pull') {
        if (e.cancelable) {
          try { e.preventDefault(); } catch { }
        }
        lastPullDy = Math.max(0, t.clientY - pullStartY);
        const progress = Math.min(1, lastPullDy / 320);
        const pullScale = Math.max(0.76, 1 - progress * 0.22);
        imgEl.style.transition = 'none';
        imgEl.style.transform = `translate3d(${(dx * 0.45).toFixed(1)}px, ${lastPullDy.toFixed(1)}px, 0) scale(${pullScale.toFixed(4)})`;
        onPullDismissProgress?.(progress);
      }
    }
  }

  function onTouchEnd(e) {
    lastTouchEndAt = now();
    if (e.touches && e.touches.length === 1 && mode === 'pinch') {
      // Transition cleanly from 2-finger pinch to 1-finger pan without jumping
      const t = e.touches[0];
      const r = getRects();
      if (state.scale < IMAGE_ZOOM_MIN) {
        state = { scale: 1, tx: 0, ty: 0 };
        applyTransform(true);
        mode = 'idle';
      } else {
        const clamped = clampPanOffsets(state.tx, state.ty, state.scale, r.baseW, r.baseH, r.viewW, r.viewH);
        state = { scale: state.scale, tx: clamped.tx, ty: clamped.ty };
        panStartX = t.clientX;
        panStartY = t.clientY;
        panStartTx = state.tx;
        panStartTy = state.ty;
        mode = state.scale > 1.02 ? 'pan' : 'idle';
      }
      return;
    }

    if (mode === 'pinch') {
      mode = 'idle';
      if (state.scale <= 1.03) {
        reset(true);
      } else {
        const r = getRects();
        const clamped = clampPanOffsets(state.tx, state.ty, state.scale, r.baseW, r.baseH, r.viewW, r.viewH);
        state = { scale: clampZoomScale(state.scale), tx: clamped.tx, ty: clamped.ty };
        applyTransform(true);
      }
      return;
    }

    if (mode === 'pull') {
      mode = 'idle';
      const elapsed = Math.max(1, now() - pullStartAt);
      const velocity = lastPullDy / elapsed;
      if (lastPullDy > 95 || (lastPullDy > 48 && velocity > 0.45)) {
        onPullDismissCommit?.();
      } else {
        onPullDismissProgress?.(0);
        applyTransform(true);
      }
      lastPullDy = 0;
      return;
    }

    mode = 'idle';
    if (!movedSinceDown && e.changedTouches && e.changedTouches.length === 1) {
      const ct = e.changedTouches[0];
      const ts = now();
      const dt = ts - lastTapAt;
      const dist = Math.hypot((ct.clientX || 0) - lastTapX, (ct.clientY || 0) - lastTapY);
      if (dt > 0 && dt < 290 && dist < 38) {
        // Double-tap: zoom 1x <-> 2.5x right under finger!
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        lastTapAt = 0;
        if (e.cancelable) {
          try { e.preventDefault(); } catch { }
        }
        if (state.scale > 1.15) {
          reset(true);
        } else {
          zoomToAtClientPoint(IMAGE_ZOOM_DOUBLE_TAP, ct.clientX, ct.clientY, true);
        }
      } else {
        lastTapAt = ts;
        lastTapX = ct.clientX || 0;
        lastTapY = ct.clientY || 0;
        if (onSingleTap && state.scale <= 1.02) {
          if (singleTapTimer) clearTimeout(singleTapTimer);
          const tapTarget = e.target;
          singleTapTimer = setTimeout(() => {
            singleTapTimer = null;
            if (state.scale <= 1.02 && mode === 'idle') {
              onSingleTap(tapTarget);
            }
          }, 250);
        }
      }
    }
  }

  function onWheel(e) {
    if (!stageEl.contains(e.target)) return;
    if (e.cancelable) e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    const next = clampZoomScale(state.scale * factor);
    if (next <= 1.01) {
      reset(false);
    } else {
      zoomToAtClientPoint(next, e.clientX, e.clientY, false);
    }
  }

  function onMouseDown(e) {
    if (e.button !== 0 || state.scale <= 1.02) return;
    if (e.target?.closest?.('button, a')) return;
    e.preventDefault();
    mode = 'mouse-pan';
    panStartX = e.clientX;
    panStartY = e.clientY;
    panStartTx = state.tx;
    panStartTy = state.ty;
  }

  function onMouseMove(e) {
    if (mode !== 'mouse-pan') return;
    const dx = e.clientX - panStartX;
    const dy = e.clientY - panStartY;
    const r = getRects();
    const clamped = clampPanOffsets(panStartTx + dx, panStartTy + dy, state.scale, r.baseW, r.baseH, r.viewW, r.viewH);
    state = { scale: state.scale, tx: clamped.tx, ty: clamped.ty };
    applyTransform(false);
  }

  function onMouseUp() {
    if (mode === 'mouse-pan') mode = 'idle';
  }

  function onDoubleClick(e) {
    if (e.target?.closest?.('button, a, .img-zoom-hud-pill')) return;
    if (singleTapTimer) {
      clearTimeout(singleTapTimer);
      singleTapTimer = null;
    }
    if (state.scale > 1.15) {
      reset(true);
    } else {
      zoomToAtClientPoint(IMAGE_ZOOM_DOUBLE_TAP, e.clientX, e.clientY, true);
    }
  }

  function onClick(e) {
    if (!onSingleTap) return;
    if (now() - lastTouchEndAt < 500) return;
    if (state.scale > 1.02) return;
    if (e.target?.closest?.('button, a, .img-zoom-hud-pill')) return;
    if (singleTapTimer) clearTimeout(singleTapTimer);
    const tapTarget = e.target;
    singleTapTimer = setTimeout(() => {
      singleTapTimer = null;
      if (state.scale <= 1.02 && mode === 'idle') {
        onSingleTap(tapTarget);
      }
    }, 240);
  }

  function preventSafariGesture(e) {
    if (e.cancelable) {
      try { e.preventDefault(); } catch { }
    }
  }

  stageEl.addEventListener('touchstart', onTouchStart, { passive: false });
  stageEl.addEventListener('touchmove', onTouchMove, { passive: false });
  stageEl.addEventListener('touchend', onTouchEnd, { passive: false });
  stageEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
  stageEl.addEventListener('gesturestart', preventSafariGesture, { passive: false });
  stageEl.addEventListener('gesturechange', preventSafariGesture, { passive: false });
  stageEl.addEventListener('wheel', onWheel, { passive: false });
  stageEl.addEventListener('mousedown', onMouseDown);
  stageEl.addEventListener('dblclick', onDoubleClick);
  stageEl.addEventListener('click', onClick);
  windowRef?.addEventListener?.('mousemove', onMouseMove);
  windowRef?.addEventListener?.('mouseup', onMouseUp);

  return {
    getState: () => ({ ...state }),
    setHdRequested: val => { hdRequested = Boolean(val); },
    reset,
    stepZoom,
    zoomToAtClientPoint,
    destroy() {
      if (singleTapTimer) clearTimeout(singleTapTimer);
      stageEl.removeEventListener('touchstart', onTouchStart);
      stageEl.removeEventListener('touchmove', onTouchMove);
      stageEl.removeEventListener('touchend', onTouchEnd);
      stageEl.removeEventListener('touchcancel', onTouchEnd);
      stageEl.removeEventListener('gesturestart', preventSafariGesture);
      stageEl.removeEventListener('gesturechange', preventSafariGesture);
      stageEl.removeEventListener('wheel', onWheel);
      stageEl.removeEventListener('mousedown', onMouseDown);
      stageEl.removeEventListener('dblclick', onDoubleClick);
      stageEl.removeEventListener('click', onClick);
      windowRef?.removeEventListener?.('mousemove', onMouseMove);
      windowRef?.removeEventListener?.('mouseup', onMouseUp);
    },
  };
}

export function createImageLightboxController(deps = {}) {
  const {
    getLangPref = () => 'zh',
    getPinnedPreviewTarget = () => null,
    downloadPreviewMedia = () => {},
    trackOverlay = () => {},
    dismissOverlay = () => {},
    showToast = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
    now = () => Date.now(),
  } = deps;

  let activeLightbox = null;
  let lightboxBinder = null;
  let keydownHandler = null;
  const inlineBinders = new WeakMap();

  function triggerSilentOriginalUpgrade(imgEl, origSrc, { onUpgraded = null, showNotice = true } = {}) {
    const cleanOrig = String(origSrc || '').trim();
    if (!cleanOrig || !imgEl || imgEl.dataset?.origLoaded === '1' || imgEl.dataset?.origLoading === '1') return;
    if (imgEl.src === cleanOrig) {
      if (imgEl.dataset) imgEl.dataset.origLoaded = '1';
      onUpgraded?.();
      return;
    }
    if (imgEl.dataset) imgEl.dataset.origLoading = '1';
    const applyUpgrade = () => {
      if (imgEl.dataset) {
        imgEl.dataset.origLoading = '0';
        imgEl.dataset.origLoaded = '1';
      }
      if (!imgEl.isConnected && imgEl.isConnected !== undefined) return;
      imgEl.src = cleanOrig;
      onUpgraded?.();
      if (showNotice) {
        showToast('✨ 放大查看已自动切换无损原图');
      }
    };
    if (typeof ImageCtor === 'function') {
      try {
        const pre = new ImageCtor();
        pre.onload = applyUpgrade;
        pre.onerror = () => {
          if (imgEl.dataset) imgEl.dataset.origLoading = '0';
        };
        pre.src = cleanOrig;
        return;
      } catch { }
    }
    applyUpgrade();
  }

  function syncLightboxHud(scale = 1) {
    const zoomBtn = documentRef?.getElementById?.('imageLightboxZoomBadge');
    const hintEl = documentRef?.getElementById?.('imageLightboxHint');
    if (zoomBtn) {
      const pct = `${scale.toFixed(1)}×`;
      zoomBtn.textContent = scale > 1.05 ? `${pct} · 还原` : '1.0×';
      zoomBtn.classList?.toggle?.('is-active', scale > 1.05);
    }
    if (hintEl) {
      hintEl.style.opacity = scale > 1.05 ? '0' : '1';
    }
  }

  function syncLightboxOrigBtn() {
    const origBtn = documentRef?.getElementById?.('imageLightboxOrigBtn');
    if (!origBtn || !activeLightbox) return;
    const hasOrig = Boolean(activeLightbox.origSrc);
    origBtn.style.display = hasOrig ? 'inline-flex' : 'none';
    if (hasOrig) {
      origBtn.textContent = activeLightbox.isOrigLoaded ? '✨ 原图' : '🔍 原图';
      origBtn.disabled = Boolean(activeLightbox.isOrigLoaded);
    }
  }

  function rawCloseImageLightbox() {
    if (lightboxBinder) {
      lightboxBinder.destroy();
      lightboxBinder = null;
    }
    if (keydownHandler && windowRef?.removeEventListener) {
      windowRef.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
    activeLightbox = null;
    const overlay = documentRef?.getElementById?.('imageLightboxOverlay');
    const stage = documentRef?.getElementById?.('imageLightboxStage');
    if (stage) stage.innerHTML = '';
    if (overlay) {
      overlay.style.display = 'none';
      overlay.style.background = '';
    }
  }

  function closeImageLightbox() {
    dismissOverlay('imageLightboxOverlay', rawCloseImageLightbox);
  }

  function resetImageLightboxZoom() {
    lightboxBinder?.reset(true);
  }

  function upgradeLightboxToOriginal() {
    if (!activeLightbox || !activeLightbox.origSrc || activeLightbox.isOrigLoaded) return;
    const imgEl = documentRef?.getElementById?.('imageLightboxImg');
    if (!imgEl) return;
    triggerSilentOriginalUpgrade(imgEl, activeLightbox.origSrc, {
      showNotice: true,
      onUpgraded: () => {
        if (!activeLightbox) return;
        activeLightbox.isOrigLoaded = true;
        activeLightbox.src = activeLightbox.origSrc;
        syncLightboxOrigBtn();
      },
    });
  }

  function downloadActiveLightboxImage(btnEl) {
    if (!activeLightbox) return;
    const url = activeLightbox.downloadUrl || activeLightbox.origSrc || activeLightbox.src;
    if (!url) return;
    downloadPreviewMedia(url, activeLightbox.title || 'image.png', btnEl);
  }

  function openImageLightbox(opts = {}) {
    const overlay = documentRef?.getElementById?.('imageLightboxOverlay');
    const stage = documentRef?.getElementById?.('imageLightboxStage');
    const titleEl = documentRef?.getElementById?.('imageLightboxTitle');
    if (!overlay || !stage) return;

    const src = String(opts.src || '').trim();
    if (!src) return;
    const derivedOrig = deriveOriginalImageUrl(src);
    const origSrc = String(opts.origSrc || derivedOrig || '').trim();
    const sameResolvedUrl = (() => {
      if (!origSrc) return true;
      if (origSrc === src) return true;
      try {
        const base = windowRef?.location?.href || 'http://localhost/';
        return new URL(origSrc, base).href === new URL(src, base).href;
      } catch {
        return false;
      }
    })();
    const isOrigAlready = Boolean(opts.alreadyOriginal || sameResolvedUrl);
    const title = String(opts.title || '图片预览').trim();
    const downloadUrl = String(opts.downloadUrl || origSrc || src).trim();

    if (lightboxBinder) {
      lightboxBinder.destroy();
      lightboxBinder = null;
    }

    activeLightbox = {
      src,
      origSrc: isOrigAlready ? '' : origSrc,
      isOrigLoaded: isOrigAlready,
      title,
      downloadUrl,
      hostId: opts.hostId || '',
      inDrawer: Boolean(opts.inDrawer),
    };

    if (titleEl) titleEl.textContent = title;
    overlay.style.background = 'rgba(0, 0, 0, 0.96)';
    overlay.style.display = 'flex';
    stage.innerHTML = '';

    const imgEl = documentRef.createElement('img');
    imgEl.id = 'imageLightboxImg';
    imgEl.className = 'image-lightbox-img saveable-preview-img';
    imgEl.src = src;
    imgEl.alt = title;
    imgEl.draggable = false;
    if (imgEl.dataset) {
      imgEl.dataset.fileName = title;
      imgEl.dataset.downloadUrl = downloadUrl;
      imgEl.dataset.zoomActive = '0';
      if (activeLightbox.origSrc) imgEl.dataset.origSrc = activeLightbox.origSrc;
    }
    stage.appendChild(imgEl);

    lightboxBinder = createZoomSurfaceBinder(stage, imgEl, {
      allowPullDownDismiss: true,
      windowRef,
      now,
      onZoomChange: st => syncLightboxHud(st.scale),
      onRequestOriginalHd: () => upgradeLightboxToOriginal(),
      onPullDismissProgress: progress => {
        const alpha = Math.max(0.18, 0.96 * (1 - progress * 0.85));
        overlay.style.background = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
      },
      onPullDismissCommit: () => closeImageLightbox(),
      onSingleTap: target => {
        if (target === stage) {
          closeImageLightbox();
        }
      },
    });

    if (keydownHandler && windowRef?.removeEventListener) {
      windowRef.removeEventListener('keydown', keydownHandler);
    }
    keydownHandler = e => {
      if (!activeLightbox) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeImageLightbox();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        lightboxBinder?.stepZoom(1.35);
      } else if (e.key === '-') {
        e.preventDefault();
        lightboxBinder?.stepZoom(1 / 1.35);
      } else if (e.key === '0') {
        e.preventDefault();
        lightboxBinder?.reset(true);
      }
    };
    windowRef?.addEventListener?.('keydown', keydownHandler);

    syncLightboxHud(1);
    syncLightboxOrigBtn();
    applyLangToDom(overlay, getLangPref());
    trackOverlay('imageLightboxOverlay', rawCloseImageLightbox);
  }

  function openImageLightboxFromEl(imgEl) {
    if (!imgEl) return;
    const src = imgEl.currentSrc || imgEl.src || '';
    if (!src) return;
    openImageLightbox({
      src,
      origSrc: imgEl.dataset?.origSrc || deriveOriginalImageUrl(src),
      alreadyOriginal: imgEl.dataset?.origLoaded === '1',
      title: imgEl.dataset?.fileName || imgEl.alt || 'image.png',
      downloadUrl: imgEl.dataset?.downloadUrl || imgEl.dataset?.origSrc || src,
      hostId: imgEl.dataset?.hostId || '',
      inDrawer: imgEl.dataset?.inDrawer === '1',
    });
  }

  function openImageLightboxFromPreview(hostId, inDrawer = false) {
    const scope = inDrawer
      ? documentRef?.getElementById?.('inChatFileBody')
      : (documentRef?.getElementById?.('desktopStageCodePane') || documentRef?.getElementById?.('mainViewport'));
    const imgEl = scope?.querySelector?.('img.saveable-preview-img');
    if (imgEl && (imgEl.currentSrc || imgEl.src)) {
      openImageLightboxFromEl(imgEl);
      return;
    }
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    const fallbackSrc = preview.dataBase64
      ? `data:${preview.mime || 'image/png'};base64,${preview.dataBase64}`
      : (preview.streamUrl || preview.previewUrl || '');
    if (fallbackSrc) {
      openImageLightbox({
        src: fallbackSrc,
        title: preview.name || 'image.png',
        hostId,
        inDrawer,
      });
    }
  }

  function attachInlineImageZoom(stageEl) {
    if (!stageEl || typeof stageEl.querySelector !== 'function') return null;
    const existing = inlineBinders.get(stageEl);
    if (existing) return existing;
    const imgEl = stageEl.querySelector('img.saveable-preview-img');
    if (!imgEl) return null;

    let hudEl = stageEl.querySelector('.img-zoom-hud');
    if (!hudEl && documentRef?.createElement) {
      hudEl = documentRef.createElement('div');
      hudEl.className = 'img-zoom-hud';
      hudEl.style.display = 'none';
      hudEl.innerHTML =
        '<button type="button" class="img-zoom-hud-pill" data-img-zoom-reset="1">1.0× · 还原</button>' +
        '<button type="button" class="img-zoom-hud-pill" data-img-zoom-full="1">⛶ 全屏</button>';
      stageEl.appendChild(hudEl);
    }

    const binder = createZoomSurfaceBinder(stageEl, imgEl, {
      allowPullDownDismiss: false,
      windowRef,
      now,
      onSingleTap: () => openImageLightboxFromEl(imgEl),
      onRequestOriginalHd: () => {
        const origSrc = imgEl.dataset?.origSrc || deriveOriginalImageUrl(imgEl.currentSrc || imgEl.src);
        if (origSrc) {
          triggerSilentOriginalUpgrade(imgEl, origSrc, { showNotice: true });
        }
      },
      onZoomChange: st => {
        if (!hudEl) return;
        const zoomed = st.scale > 1.05;
        hudEl.style.display = zoomed ? 'inline-flex' : 'none';
        const resetBtn = hudEl.querySelector('[data-img-zoom-reset]');
        if (resetBtn) {
          resetBtn.textContent = getLangPref() === 'en'
            ? `${st.scale.toFixed(1)}× · Reset`
            : `${st.scale.toFixed(1)}× · 还原`;
        }
      },
    });

    const resetBtn = hudEl?.querySelector?.('[data-img-zoom-reset]');
    const fullBtn = hudEl?.querySelector?.('[data-img-zoom-full]');
    if (resetBtn) {
      resetBtn.addEventListener('click', e => {
        e.stopPropagation();
        binder.reset(true);
      });
    }
    if (fullBtn) {
      fullBtn.addEventListener('click', e => {
        e.stopPropagation();
        binder.reset(false);
        openImageLightboxFromEl(imgEl);
      });
    }

    inlineBinders.set(stageEl, binder);
    return binder;
  }

  return {
    getActiveLightbox: () => activeLightbox,
    getLightboxZoomState: () => lightboxBinder?.getState?.() || { scale: 1, tx: 0, ty: 0 },
    openImageLightbox,
    openImageLightboxFromEl,
    openImageLightboxFromPreview,
    closeImageLightbox,
    rawCloseImageLightbox,
    resetImageLightboxZoom,
    upgradeLightboxToOriginal,
    downloadActiveLightboxImage,
    attachInlineImageZoom,
  };
}
