// Smart HLS + WebRTC P2P + adaptive transcode fallback video playback controller.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { attachSmartHlsPlayer, destroyHlsPlayer } from '../utils/hlsPlayer.js';
import { refreshMediaUrlAuth } from '../utils/filePreview.ts';
import { fetchMediaViaWebRtc } from '../utils/webrtcMedia.js';
import { applyLangToDom } from '../utils/i18n.js';

export function describeVideoPreviewStatus(preview) {
  const strategy = preview?.videoProbe?.strategy || '';
  const canHls = preview?.hlsAvailable !== false && !preview?._transcodeVideo;
  if (preview?._rawVideo) {
    return {
      badge: canHls ? '无损原画 HLS 切片流' : '原始视频字节直出流',
      toggleLabel: '✨ 切回自适应秒播流',
    };
  }
  if (preview?._transcodeVideo) {
    return {
      badge: '智能 H.264 兼容流 · 拖动秒播',
      toggleLabel: '🎞️ 切换无损原画流',
    };
  }
  if (canHls) {
    return {
      badge: '⚡ HLS 切片秒播 · 抗弱网零卡死',
      toggleLabel: '🎞️ 切换无损原画流',
    };
  }
  if (strategy === 'remux') {
    return {
      badge: '无损快启重封装 · 拖动秒播',
      toggleLabel: '🔄 强制重编码兼容流',
    };
  }
  return {
    badge: '支持拖动进度条分片秒播',
    toggleLabel: '🔄 播不出？转码兼容播放',
  };
}

export function createVideoPlaybackController(deps = {}) {
  const {
    getHubState = () => ({}),
    getToken = () => '',
    getLangPref = () => 'zh',
    getPinnedPreviewTarget = () => null,
    downloadPreviewMedia = async () => {},
    showToast = () => {},
    renderAll = () => {},
    renderFilePanes = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    locationRef = typeof location !== 'undefined' ? location : null,
    now = () => Date.now(),
  } = deps;

  const p2pVideoBlobCache = new Map();

  function buildTranscodeFallbackSrc(rawSrc) {
    if (!rawSrc || !rawSrc.includes('/fs/stream')) return '';
    try {
      const u = new URL(rawSrc, locationRef ? locationRef.origin : 'http://localhost');
      u.searchParams.delete('raw');
      u.searchParams.delete('preview');
      u.searchParams.set('transcode', '1');
      const freshMt = getHubState()?.mediaTicket || '';
      if (freshMt) {
        u.searchParams.set('mt', freshMt);
      }
      return `${u.pathname}?${u.searchParams.toString()}`;
    } catch {
      return '';
    }
  }

  function buildRetryFreshVideoSrc(rawSrc) {
    if (!rawSrc || !rawSrc.includes('/fs/stream')) return '';
    try {
      const u = new URL(rawSrc, locationRef ? locationRef.origin : 'http://localhost');
      const freshMt = getHubState()?.mediaTicket || '';
      if (freshMt) {
        u.searchParams.set('mt', freshMt);
      }
      u.searchParams.set('_r', String(now()));
      return `${u.pathname}?${u.searchParams.toString()}`;
    } catch {
      return '';
    }
  }

  function clearSmartVideoErrorBanner(videoEl) {
    if (!videoEl) return;
    if (videoEl.dataset) {
      delete videoEl.dataset.dshErrorBannerShown;
    }
    const parent = videoEl.parentElement;
    if (!parent) return;
    parent.querySelectorAll('[data-dsh-error-tip], [data-dsh-fallback-dl]').forEach(el => {
      try { el.remove(); } catch { }
    });
  }

  function swapVideoElementToBlobUrl(videoEl, blobUrl) {
    if (!videoEl || !blobUrl) return;
    const wasPaused = videoEl.paused;
    const savedTime = Number(videoEl.currentTime) || 0;
    const savedRate = Number(videoEl.playbackRate) || 1;
    destroyHlsPlayer(videoEl);
    delete videoEl.dataset.dshHlsActive;
    clearSmartVideoErrorBanner(videoEl);
    videoEl.dataset.dshP2pUpgraded = '1';
    videoEl.src = blobUrl;
    const restoreState = () => {
      try {
        if (savedTime > 0.1 && Number.isFinite(videoEl.duration) && savedTime < videoEl.duration) {
          videoEl.currentTime = savedTime;
        }
        if (savedRate !== 1) {
          videoEl.playbackRate = savedRate;
        }
        if (!wasPaused) {
          void videoEl.play()?.catch?.(() => { });
        }
      } catch { }
    };
    videoEl.addEventListener('loadedmetadata', restoreState, { once: true });
    const statusEl = videoEl.parentElement?.querySelector?.('[data-dsh-video-status="1"]');
    if (statusEl && statusEl.textContent) {
      const prefix = statusEl.textContent.split('·')[0].trim();
      statusEl.textContent = `${prefix} · ⚡ P2P 极速直连 · 零缓冲秒播`;
      const lang = getLangPref();
      if (lang === 'en') applyLangToDom(videoEl.parentElement, lang);
    }
  }

  async function maybeAccelerateVideoViaP2p(videoEl, { fromErrorFallback = false } = {}) {
    if (!videoEl) return false;
    if (videoEl.dataset?.dshP2pUpgraded === '1') return true;
    if (videoEl.__dshP2pPromise) {
      return videoEl.__dshP2pPromise;
    }
    const rawSrc =
      videoEl.dataset?.fallbackSrc ||
      videoEl.getAttribute('src') ||
      videoEl.currentSrc ||
      '';
    if (!rawSrc || rawSrc.startsWith('blob:') || !rawSrc.includes('/fs/stream')) {
      return false;
    }

    const cacheKey = rawSrc.replace(/([?&])_r=[^&]+/g, '').replace(/[?&]$/, '');
    const cachedBlobUrl = p2pVideoBlobCache.get(cacheKey);
    if (cachedBlobUrl) {
      swapVideoElementToBlobUrl(videoEl, cachedBlobUrl);
      return true;
    }

    videoEl.dataset.dshP2pInflight = '1';
    const runPromise = (async () => {
      try {
        const p2pRes = await fetchMediaViaWebRtc(rawSrc, {
          token: getToken(),
          mediaTicket: getHubState()?.mediaTicket || '',
          maxBytes: 24 * 1024 * 1024,
          connectTimeoutMs: fromErrorFallback ? 1800 : 1200,
        });
        if (!p2pRes?.ok || !p2pRes.blob || !videoEl.isConnected) {
          return false;
        }
        const blobUrl = URL.createObjectURL(p2pRes.blob);
        p2pVideoBlobCache.set(cacheKey, blobUrl);
        while (p2pVideoBlobCache.size > 12) {
          const oldestKey = p2pVideoBlobCache.keys().next().value;
          const oldUrl = p2pVideoBlobCache.get(oldestKey);
          p2pVideoBlobCache.delete(oldestKey);
          if (oldUrl) {
            try { URL.revokeObjectURL(oldUrl); } catch { }
          }
        }
        swapVideoElementToBlobUrl(videoEl, blobUrl);
        return true;
      } catch {
        return false;
      } finally {
        delete videoEl.__dshP2pPromise;
        if (videoEl.dataset) {
          delete videoEl.dataset.dshP2pInflight;
        }
      }
    })();
    videoEl.__dshP2pPromise = runPromise;
    return runPromise;
  }

  async function mountSmartVideoElement(videoEl) {
    if (!videoEl || videoEl.dataset?.dshMounted === '1') return;
    videoEl.dataset.dshMounted = '1';
    const freshMt = getHubState()?.mediaTicket || '';
    const hlsSrc = videoEl.dataset?.hlsSrc ? refreshMediaUrlAuth(videoEl.dataset.hlsSrc, freshMt) : '';
    const rawFallback = videoEl.dataset?.fallbackSrc || videoEl.getAttribute('src') || '';
    const fallbackSrc = rawFallback ? refreshMediaUrlAuth(rawFallback, freshMt) : '';
    if (hlsSrc) videoEl.dataset.hlsSrc = hlsSrc;
    if (fallbackSrc) videoEl.dataset.fallbackSrc = fallbackSrc;
    const videoBytes = Number(videoEl.dataset?.videoBytes || 0);

    await attachSmartHlsPlayer(videoEl, {
      hlsUrl: hlsSrc,
      fallbackSrc,
    });

    // For compact clips (<= 24 MiB), optionally race same-LAN WebRTC P2P zero-buffer upgrade in background;
    // large videos (> 24 MiB) stay 100% on 2-second HLS streaming chunks without loading giant Blobs into RAM.
    if (videoBytes > 0 && videoBytes <= 24 * 1024 * 1024 && fallbackSrc) {
      void maybeAccelerateVideoViaP2p(videoEl);
    }
  }

  function onSmartVideoLoadedMeta(videoEl) {
    if (!videoEl) return;
    if (videoEl.videoWidth > 0) {
      clearSmartVideoErrorBanner(videoEl);
    }
    if (videoEl.dataset?.dshFallbackTried === '1') return;
    if (videoEl.videoWidth === 0 && Number(videoEl.duration) > 0) {
      const nextSrc = buildTranscodeFallbackSrc(videoEl.getAttribute('src') || videoEl.currentSrc || '');
      if (!nextSrc) return;
      videoEl.dataset.dshFallbackTried = '1';
      showToast('🔄 检测到特殊视频编码，已自动切换电脑端 H.264 兼容流…');
      videoEl.src = nextSrc;
      try { videoEl.load(); } catch { }
    }
  }

  async function onSmartVideoError(videoEl) {
    if (!videoEl) return;
    if (videoEl.error?.code === 1) return;
    if (videoEl.__dshHlsInstance) return;
    const currentSrc = videoEl.getAttribute('src') || videoEl.currentSrc || '';
    if (!currentSrc || currentSrc.startsWith('blob:') || videoEl.dataset?.dshP2pUpgraded === '1') return;

    if (currentSrc.includes('/fs/hls/') && videoEl.dataset?.fallbackSrc && videoEl.dataset?.dshHlsFailed !== '1') {
      destroyHlsPlayer(videoEl);
      delete videoEl.dataset.dshHlsActive;
      videoEl.dataset.dshHlsFailed = '1';
      videoEl.src = videoEl.dataset.fallbackSrc;
      try { videoEl.load(); } catch { }
      return;
    }

    if (videoEl.dataset?.dshP2pFallbackTried !== '1' || videoEl.__dshP2pPromise) {
      videoEl.dataset.dshP2pFallbackTried = '1';
      const recoveredViaP2p = await maybeAccelerateVideoViaP2p(videoEl, { fromErrorFallback: true });
      if (recoveredViaP2p || videoEl.dataset?.dshP2pUpgraded === '1') return;
    }

    const alreadyCompatOrDirect =
      videoEl.dataset?.dshUniversalDirect === '1' ||
      currentSrc.includes('preview=1') ||
      currentSrc.includes('transcode=1');

    if (alreadyCompatOrDirect && videoEl.dataset?.dshNetRetryTried !== '1') {
      const retrySrc = buildRetryFreshVideoSrc(currentSrc);
      if (retrySrc) {
        videoEl.dataset.dshNetRetryTried = '1';
        videoEl.src = retrySrc;
        try { videoEl.load(); } catch { }
        return;
      }
    }

    if (!alreadyCompatOrDirect && videoEl.dataset?.dshFallbackTried !== '1') {
      const nextSrc = buildTranscodeFallbackSrc(currentSrc);
      if (nextSrc && nextSrc !== currentSrc) {
        videoEl.dataset.dshFallbackTried = '1';
        showToast('🔄 正在自动切换兼容转码流重试播放…');
        videoEl.src = nextSrc;
        try { videoEl.load(); } catch { }
        return;
      }
    }

    if (videoEl.dataset?.dshP2pUpgraded === '1' || videoEl.dataset?.dshErrorBannerShown === '1') return;
    videoEl.dataset.dshErrorBannerShown = '1';
    const parent = videoEl.parentElement;
    if (!parent || !documentRef) return;
    let dlHref = '';
    let dlName = 'video.mp4';
    try {
      const u = new URL(currentSrc, locationRef ? locationRef.origin : 'http://localhost');
      if (u.pathname.includes('/fs/stream')) {
        const rawPath = u.searchParams.get('path') || '';
        const base = rawPath.split('/').filter(Boolean).pop();
        if (base) dlName = base;
        u.searchParams.delete('transcode');
        u.searchParams.delete('preview');
        u.searchParams.delete('raw');
        u.searchParams.delete('_r');
        u.searchParams.set('download', '1');
        const freshMt = getHubState()?.mediaTicket || '';
        if (freshMt) u.searchParams.set('mt', freshMt);
        dlHref = `${u.pathname}?${u.searchParams.toString()}`;
      }
    } catch { }
    const tip = documentRef.createElement('div');
    tip.dataset.dshErrorTip = '1';
    tip.style.cssText = 'font-size:12px;color:#fca5a5;text-align:center;padding:6px 10px;line-height:1.5;';
    tip.textContent = '⚠️ 当前网络波动未能完成在线加载，可点下方高速分片下载到本地观看';
    parent.appendChild(tip);
    if (dlHref && !parent.querySelector('[data-dsh-fallback-dl]')) {
      const btn = documentRef.createElement('button');
      btn.type = 'button';
      btn.className = 'media-toolbar-pill';
      btn.dataset.dshFallbackDl = '1';
      btn.textContent = '⬇️ 保存原视频到本地播放';
      btn.onclick = ev => {
        ev.stopPropagation();
        void downloadPreviewMedia(dlHref, dlName, btn);
      };
      parent.appendChild(btn);
    }
  }

  function switchVideoTranscodeMode(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    const canHls = preview?.hlsAvailable !== false;
    if (canHls) {
      preview._rawVideo = !preview._rawVideo;
      preview._transcodeVideo = false;
      showToast(
        preview._rawVideo
          ? '🎞️ 已切换为无损原画 HLS 切片流'
          : '⚡ 已切回自适应抗弱网 HLS 秒播流'
      );
    } else {
      preview._rawVideo = false;
      preview._transcodeVideo = !preview._transcodeVideo;
      showToast(
        preview._transcodeVideo
          ? '🔄 正在用电脑端 H.264 兼容转码流加载…'
          : '✨ 已切回智能秒播模式'
      );
    }
    renderAll();
    renderFilePanes();
  }

  return {
    describeVideoPreviewStatus,
    buildTranscodeFallbackSrc,
    buildRetryFreshVideoSrc,
    clearSmartVideoErrorBanner,
    mountSmartVideoElement,
    maybeAccelerateVideoViaP2p,
    swapVideoElementToBlobUrl,
    onSmartVideoLoadedMeta,
    onSmartVideoError,
    switchVideoTranscodeMode,
  };
}
