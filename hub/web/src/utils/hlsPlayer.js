let hlsModulePromise = null;

function loadHlsConstructor() {
  if (!hlsModulePromise) {
    hlsModulePromise = import('hls.js/dist/hls.light.mjs')
      .then(mod => mod?.default || mod)
      .catch(() => null);
  }
  return hlsModulePromise;
}

function isAppleSafariOrIosWebKit() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1);
  if (isIos) return true;
  return /AppleWebKit/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|FxiOS/i.test(ua);
}

export function destroyHlsPlayer(videoEl) {
  if (!videoEl) return;
  const existing = videoEl.__dshHlsInstance;
  if (existing) {
    delete videoEl.__dshHlsInstance;
    try {
      existing.destroy();
    } catch {}
  }
}

export function teardownMediaElement(mediaEl) {
  if (!mediaEl) return;
  destroyHlsPlayer(mediaEl);
  try {
    mediaEl.__dshAborted = true;
  } catch {}
  try {
    delete mediaEl.__dshP2pPromise;
  } catch {}
  if (mediaEl.dataset) {
    try {
      delete mediaEl.dataset.dshHlsActive;
      delete mediaEl.dataset.dshMounted;
      delete mediaEl.dataset.dshP2pInflight;
    } catch {}
  }
  try {
    mediaEl.pause?.();
  } catch {}
  try {
    mediaEl.muted = true;
  } catch {}
  try {
    mediaEl.removeAttribute?.('src');
  } catch {}
  try {
    mediaEl.querySelectorAll?.('source')?.forEach?.(s => s.remove());
  } catch {}
  try {
    // Forces iOS WebKit / AVFoundation to synchronously release native AVPlayer & cancel in-flight HLS downloads.
    mediaEl.load?.();
  } catch {}
}

export function teardownMediaElementsIn(rootEl) {
  if (!rootEl) return;
  if (typeof rootEl._dshPdfCleanup === 'function') {
    try { rootEl._dshPdfCleanup(); } catch {}
    delete rootEl._dshPdfCleanup;
  }
  if (typeof rootEl._dshOfficeCleanup === 'function') {
    try { rootEl._dshOfficeCleanup(); } catch {}
    delete rootEl._dshOfficeCleanup;
  }
  const pdfList = rootEl.querySelectorAll?.('[data-dsh-pdf-viewer="1"]');
  if (pdfList && pdfList.length) {
    pdfList.forEach(el => {
      if (typeof el._dshPdfCleanup === 'function') {
        try { el._dshPdfCleanup(); } catch {}
        delete el._dshPdfCleanup;
      }
    });
  }
  const officeList = rootEl.querySelectorAll?.('[data-dsh-office-viewer="1"]');
  if (officeList && officeList.length) {
    officeList.forEach(el => {
      if (typeof el._dshOfficeCleanup === 'function') {
        try { el._dshOfficeCleanup(); } catch {}
        delete el._dshOfficeCleanup;
      }
    });
  }
  const tag = String(rootEl.tagName || '').toUpperCase();
  if (tag === 'VIDEO' || tag === 'AUDIO') {
    teardownMediaElement(rootEl);
    return;
  }
  const list = rootEl.querySelectorAll?.('video, audio');
  if (!list || !list.length) return;
  list.forEach(el => teardownMediaElement(el));
}

export async function attachSmartHlsPlayer(
  videoEl,
  { hlsUrl = '', fallbackSrc = '', onFallback = null } = {}
) {
  if (!videoEl) return false;
  destroyHlsPlayer(videoEl);

  if (!hlsUrl) {
    if (fallbackSrc && videoEl.getAttribute('src') !== fallbackSrc) {
      videoEl.src = fallbackSrc;
    }
    return false;
  }

  const canNative = Boolean(
    videoEl.canPlayType?.('application/vnd.apple.mpegurl') ||
      videoEl.canPlayType?.('application/x-mpegURL')
  );

  // 1. iPhone / iPad / macOS Safari: use Apple's zero-overhead native C++ HLS engine directly
  if (canNative && isAppleSafariOrIosWebKit()) {
    videoEl.dataset.dshHlsActive = 'native';
    if (videoEl.getAttribute('src') !== hlsUrl) {
      videoEl.src = hlsUrl;
    }
    return true;
  }

  // 2. Chrome / Edge / Firefox / Android / Feishu WebView: lazy-load hls.js light MSE engine
  const Hls = await loadHlsConstructor();
  if (!videoEl.isConnected) return false;

  if (Hls && typeof Hls.isSupported === 'function' && Hls.isSupported()) {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 30,
      maxBufferLength: 18,
      maxMaxBufferLength: 36,
      manifestLoadingMaxRetry: 2,
      manifestLoadingRetryDelay: 500,
      fragLoadingMaxRetry: 4,
      fragLoadingRetryDelay: 600,
    });
    videoEl.__dshHlsInstance = hls;
    videoEl.dataset.dshHlsActive = 'mse';
    let mediaRecoveredOnce = false;

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data?.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveredOnce) {
        mediaRecoveredOnce = true;
        try {
          hls.recoverMediaError();
          return;
        } catch {}
      }
      destroyHlsPlayer(videoEl);
      delete videoEl.dataset.dshHlsActive;
      if (fallbackSrc && videoEl.isConnected) {
        videoEl.dataset.dshHlsFailed = '1';
        videoEl.src = fallbackSrc;
        try {
          videoEl.load();
        } catch {}
        onFallback?.();
      }
    });

    hls.loadSource(hlsUrl);
    hls.attachMedia(videoEl);
    return true;
  }

  // 3. Fallback if browser lacks MSE but advertises native m3u8 support
  if (canNative) {
    videoEl.dataset.dshHlsActive = 'native';
    videoEl.src = hlsUrl;
    return true;
  }

  // 4. Ultimate fallback: direct HTTP Range stream
  if (fallbackSrc) {
    videoEl.src = fallbackSrc;
  }
  return false;
}
