// Lazy-loaded mobile-first multi-page PDF canvas viewer built on pdfjs-dist.
// Designed specifically for iOS Safari / WKWebView, Android Chrome, and Desktop:
// - Avoids iOS <iframe src="*.pdf"> single-page freeze by rendering HiDPI Retina canvases per page.
// - Fetches the PDF in ONE single stream request with live progress (avoiding multi-RTT Range stalls).
// - Self-hosts CJK CMaps (/pdfjs/cmaps/) & standard fonts (/pdfjs/standard_fonts/) with zero external CDN.

import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let pdfjsPromise = null;

function ensurePromiseWithResolvers() {
  if (typeof Promise !== 'undefined' && typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function withResolvers() {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
}

async function loadPdfJs() {
  ensurePromiseWithResolvers();
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/build/pdf.min.mjs').then(mod => {
      const lib = mod?.getDocument ? mod : (mod?.default || mod);
      if (lib?.GlobalWorkerOptions) {
        lib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      }
      return lib;
    });
  }
  return pdfjsPromise;
}

function formatByteCount(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

function hasPdfMagicHeader(bytes) {
  if (!bytes || bytes.length < 5) return false;
  const maxScan = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= maxScan; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

async function fetchPdfBytesWithProgress(url, { signal, onProgress, knownSize = 0 } = {}) {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    signal,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    let msg = `HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error) msg = String(parsed.error);
    } catch { }
    const err = new Error(msg);
    err.status = resp.status;
    throw err;
  }

  const headerLen = Number(resp.headers.get('content-length')) || Number(knownSize) || 0;
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const ab = await resp.arrayBuffer();
    const bytes = new Uint8Array(ab);
    onProgress?.(bytes.length, headerLen || bytes.length);
    return bytes;
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmitAt = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loaded += value.byteLength;
      const nowMs = Date.now();
      if (nowMs - lastEmitAt >= 90) {
        lastEmitAt = nowMs;
        onProgress?.(loaded, headerLen);
      }
    }
  }
  onProgress?.(loaded, headerLen || loaded);

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

const ZOOM_STEPS = [0.75, 1.0, 1.25, 1.5, 2.0, 2.5];

/**
 * Mounts an interactive, Retina-sharp, lazy-rendered multi-page PDF viewer inside `rootEl`.
 * Attaches `rootEl._dshPdfCleanup` so `teardownMediaElementsIn` cleanly cancels fetches & workers.
 */
export async function mountPdfPreviewElement(rootEl, opts = {}) {
  if (!rootEl) return;
  if (typeof rootEl._dshPdfCleanup === 'function') {
    try { rootEl._dshPdfCleanup(); } catch { }
  }

  const primaryUrl = String(opts.src || rootEl.dataset.pdfSrc || '').trim();
  const backupUrl = String(opts.backupSrc || rootEl.dataset.backupSrc || '').trim();
  const knownSize = Number(opts.size ?? rootEl.dataset.pdfBytes) || 0;

  const statusEl = rootEl.querySelector('[data-pdf-status="1"]');
  const progressBarEl = rootEl.querySelector('[data-pdf-progress-bar="1"]');
  const progressTextEl = rootEl.querySelector('[data-pdf-progress-text="1"]');
  const loaderEl = rootEl.querySelector('[data-pdf-loader="1"]');
  const errorEl = rootEl.querySelector('[data-pdf-error="1"]');
  const errorTextEl = rootEl.querySelector('[data-pdf-error-text="1"]');
  const pagesHostEl = rootEl.querySelector('[data-pdf-pages="1"]');
  const pageCountEl = rootEl.querySelector('[data-pdf-page-indicator="1"]');
  const zoomLabelEl = rootEl.querySelector('[data-pdf-zoom-label="1"]');
  const zoomOutBtn = rootEl.querySelector('[data-pdf-zoom-out="1"]');
  const zoomInBtn = rootEl.querySelector('[data-pdf-zoom-in="1"]');
  const zoomFitBtn = rootEl.querySelector('[data-pdf-zoom-fit="1"]');

  const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
  let destroyed = false;
  let pdfDoc = null;
  let observer = null;
  let pageObserver = null;
  let activeRenderTasks = new Set();
  let zoomFactor = 1.0;
  let renderGeneration = 0;

  const cancelActiveRenders = () => {
    for (const task of activeRenderTasks) {
      try { task.cancel?.(); } catch { }
    }
    activeRenderTasks.clear();
  };

  const cleanup = () => {
    destroyed = true;
    try { abortCtrl?.abort?.(); } catch { }
    try { observer?.disconnect?.(); } catch { }
    try { pageObserver?.disconnect?.(); } catch { }
    observer = null;
    pageObserver = null;
    cancelActiveRenders();
    if (pdfDoc) {
      try { void pdfDoc.destroy?.(); } catch { }
      pdfDoc = null;
    }
  };
  rootEl._dshPdfCleanup = cleanup;

  const showError = msg => {
    if (destroyed) return;
    if (loaderEl) loaderEl.style.display = 'none';
    if (errorEl) errorEl.style.display = 'flex';
    if (errorTextEl) errorTextEl.textContent = msg || 'PDF 加载失败，请重试或直接下载原文件';
    if (statusEl) statusEl.textContent = '加载失败';
  };

  if (!primaryUrl) {
    showError('缺少 PDF 文件流地址');
    return;
  }

  try {
    const updateProgress = (loaded, total) => {
      if (destroyed) return;
      const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      if (progressBarEl && total > 0) {
        progressBarEl.style.width = `${pct}%`;
      }
      if (progressTextEl) {
        progressTextEl.textContent = total > 0
          ? `正在加载 PDF… ${formatByteCount(loaded)} / ${formatByteCount(total)} (${pct}%)`
          : `正在加载 PDF… ${formatByteCount(loaded)}`;
      }
    };

    const [pdfjs, pdfBytes] = await Promise.all([
      loadPdfJs(),
      (async () => {
        try {
          return await fetchPdfBytesWithProgress(primaryUrl, {
            signal: abortCtrl?.signal,
            onProgress: updateProgress,
            knownSize,
          });
        } catch (err) {
          if (destroyed || err?.name === 'AbortError') throw err;
          if (backupUrl && backupUrl !== primaryUrl && err?.status === 404) {
            return await fetchPdfBytesWithProgress(backupUrl, {
              signal: abortCtrl?.signal,
              onProgress: updateProgress,
              knownSize,
            });
          }
          throw err;
        }
      })(),
    ]);

    if (destroyed) return;

    if (!hasPdfMagicHeader(pdfBytes)) {
      showError('返回内容不是有效的 PDF 文件，请点击「保存/分享」查看原文件');
      return;
    }

    // Capture byte length BEFORE pdf.js transfers pdfBytes.buffer into the Web Worker (which detaches it to 0)
    const pdfByteLen = pdfBytes.byteLength || knownSize || 0;

    if (progressTextEl) progressTextEl.textContent = '正在解析页面…';
    if (progressBarEl) progressBarEl.style.width = '100%';

    const loadingTask = pdfjs.getDocument({
      data: pdfBytes,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      useSystemFonts: true,
      isEvalSupported: false,
    });
    pdfDoc = await loadingTask.promise;
    if (destroyed) {
      try { await pdfDoc.destroy(); } catch { }
      return;
    }

    const numPages = pdfDoc.numPages || 0;
    if (numPages <= 0) {
      showError('该 PDF 文档没有可显示的页面');
      return;
    }

    if (loaderEl) loaderEl.style.display = 'none';
    if (errorEl) errorEl.style.display = 'none';
    if (statusEl) statusEl.textContent = pdfByteLen > 0 ? formatByteCount(pdfByteLen) : '';

    // Measure first page aspect ratio so every page slot gets accurate height before rendering (zero layout jump!)
    const firstPage = await pdfDoc.getPage(1);
    if (destroyed) return;
    const baseViewport = firstPage.getViewport({ scale: 1 });
    const defaultAspect = baseViewport.width > 0 ? baseViewport.height / baseViewport.width : 1.414;

    const getFitWidth = () => {
      const hostW = pagesHostEl?.clientWidth || rootEl.clientWidth || 360;
      return Math.max(240, Math.floor(hostW - 20));
    };

    const pageSlots = [];
    const renderedState = new Map(); // pageNum -> { gen, rendering, done }
    let visiblePages = new Set([1]);

    const updatePageIndicator = () => {
      if (!pageCountEl || destroyed) return;
      const sorted = [...visiblePages].sort((a, b) => a - b);
      const cur = sorted[0] || 1;
      pageCountEl.textContent = `${cur} / ${numPages} 页`;
    };

    const updateZoomUi = () => {
      if (zoomLabelEl) zoomLabelEl.textContent = `${Math.round(zoomFactor * 100)}%`;
      if (zoomOutBtn) zoomOutBtn.disabled = zoomFactor <= ZOOM_STEPS[0];
      if (zoomInBtn) zoomInBtn.disabled = zoomFactor >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
      if (pagesHostEl) {
        pagesHostEl.classList.toggle('is-zoomed', zoomFactor > 1.01);
      }
    };

    const renderPageIntoSlot = async (pageNum, gen) => {
      if (destroyed || !pdfDoc || gen !== renderGeneration) return;
      const st = renderedState.get(pageNum);
      if (st && st.gen === gen && (st.rendering || st.done)) return;
      const slot = pageSlots[pageNum - 1];
      if (!slot) return;
      renderedState.set(pageNum, { gen, rendering: true, done: false });

      try {
        const page = pageNum === 1 ? firstPage : await pdfDoc.getPage(pageNum);
        if (destroyed || gen !== renderGeneration) return;

        const rawVp = page.getViewport({ scale: 1 });
        const fitWidth = getFitWidth();
        const cssWidth = Math.max(200, Math.round(fitWidth * zoomFactor));
        const cssScale = rawVp.width > 0 ? cssWidth / rawVp.width : 1;
        const viewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.5);
        // Cap canvas pixel area on iOS Safari (< 12M pixels per canvas) to prevent blank canvases at 2.5x zoom
        const maxPixels = 10_000_000;
        const rawPixels = viewport.width * dpr * viewport.height * dpr;
        const safeDpr = rawPixels > maxPixels ? Math.max(1, Math.sqrt(maxPixels / (viewport.width * viewport.height))) : dpr;

        const canvas = slot.canvas;
        canvas.width = Math.max(1, Math.floor(viewport.width * safeDpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * safeDpr));
        canvas.style.width = `${Math.round(viewport.width)}px`;
        canvas.style.height = `${Math.round(viewport.height)}px`;
        slot.wrap.style.width = `${Math.round(viewport.width)}px`;
        slot.wrap.style.minHeight = `${Math.round(viewport.height)}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const renderTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: safeDpr !== 1 ? [safeDpr, 0, 0, safeDpr, 0, 0] : null,
        });
        activeRenderTasks.add(renderTask);
        try {
          await renderTask.promise;
        } finally {
          activeRenderTasks.delete(renderTask);
        }

        if (destroyed || gen !== renderGeneration) return;
        slot.wrap.classList.add('is-rendered');
        renderedState.set(pageNum, { gen, rendering: false, done: true });
      } catch (err) {
        if (err?.name === 'RenderingCancelledException') return;
        renderedState.delete(pageNum);
      }
    };

    const buildOrResizeSlots = () => {
      if (!pagesHostEl) return;
      renderGeneration += 1;
      const gen = renderGeneration;
      cancelActiveRenders();
      renderedState.clear();

      const fitWidth = getFitWidth();
      const targetWidth = Math.round(fitWidth * zoomFactor);
      const estHeight = Math.round(targetWidth * defaultAspect);

      if (pageSlots.length === 0) {
        const frag = document.createDocumentFragment();
        for (let p = 1; p <= numPages; p += 1) {
          const wrap = document.createElement('div');
          wrap.className = 'pdf-page-shell';
          wrap.dataset.pdfPage = String(p);
          wrap.style.width = `${targetWidth}px`;
          wrap.style.minHeight = `${estHeight}px`;

          const canvas = document.createElement('canvas');
          canvas.className = 'pdf-page-canvas';
          wrap.appendChild(canvas);

          const badge = document.createElement('span');
          badge.className = 'pdf-page-badge';
          badge.textContent = `${p} / ${numPages}`;
          wrap.appendChild(badge);

          frag.appendChild(wrap);
          pageSlots.push({ pageNum: p, wrap, canvas });
        }
        pagesHostEl.innerHTML = '';
        pagesHostEl.appendChild(frag);
      } else {
        for (const slot of pageSlots) {
          slot.wrap.classList.remove('is-rendered');
          slot.wrap.style.width = `${targetWidth}px`;
          slot.wrap.style.minHeight = `${estHeight}px`;
        }
      }

      try { observer?.disconnect?.(); } catch { }
      try { pageObserver?.disconnect?.(); } catch { }
      if (typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver(
          entries => {
            if (destroyed || gen !== renderGeneration) return;
            for (const entry of entries) {
              const p = Number(entry.target?.dataset?.pdfPage) || 0;
              if (!p || !entry.isIntersecting) continue;
              void renderPageIntoSlot(p, gen);
              if (p + 1 <= numPages) void renderPageIntoSlot(p + 1, gen);
            }
          },
          {
            root: null,
            rootMargin: '800px 0px',
            threshold: 0.01,
          },
        );
        pageObserver = new IntersectionObserver(
          entries => {
            if (destroyed || gen !== renderGeneration) return;
            for (const entry of entries) {
              const p = Number(entry.target?.dataset?.pdfPage) || 0;
              if (!p) continue;
              if (entry.isIntersecting) visiblePages.add(p);
              else visiblePages.delete(p);
            }
            updatePageIndicator();
          },
          {
            root: null,
            rootMargin: '-8% 0px -60% 0px',
            threshold: 0.01,
          },
        );
        for (const slot of pageSlots) {
          observer.observe(slot.wrap);
          pageObserver.observe(slot.wrap);
        }
      }

      // Eagerly render first 2 pages right away so the screen populates immediately
      void renderPageIntoSlot(1, gen);
      if (numPages >= 2) void renderPageIntoSlot(2, gen);
      updatePageIndicator();
      updateZoomUi();
    };

    const setZoom = nextZoom => {
      const clamped = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Number(nextZoom) || 1.0));
      if (Math.abs(clamped - zoomFactor) < 0.01) return;
      zoomFactor = clamped;
      buildOrResizeSlots();
    };

    zoomOutBtn?.addEventListener('click', () => {
      const idx = ZOOM_STEPS.findIndex(z => z >= zoomFactor - 0.01);
      setZoom(ZOOM_STEPS[Math.max(0, (idx > 0 ? idx : 1) - 1)]);
    });
    zoomInBtn?.addEventListener('click', () => {
      const idx = ZOOM_STEPS.findIndex(z => z > zoomFactor + 0.01);
      setZoom(idx >= 0 ? ZOOM_STEPS[idx] : ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    });
    zoomFitBtn?.addEventListener('click', () => setZoom(1.0));

    buildOrResizeSlots();
  } catch (err) {
    if (destroyed || err?.name === 'AbortError') return;
    showError(err?.message ? `PDF 加载失败：${err.message}` : 'PDF 加载失败，请重试或保存原文件查看');
  }
}
