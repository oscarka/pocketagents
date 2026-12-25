// Smart HLS + WebRTC P2P + adaptive transcode fallback video playback controller.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import {
  attachSmartHlsPlayer,
  destroyHlsPlayer,
  teardownMediaElement,
  teardownMediaElementsIn,
} from '../utils/hlsPlayer.js';
import {
  getSavedVideoQualityPref,
  normalizeVideoQualityPref,
  refreshMediaUrlAuth,
  saveVideoQualityPref,
} from '../utils/filePreview.ts';
import { fetchMediaViaWebRtc } from '../utils/webrtcMedia.js';
import { applyLangToDom } from '../utils/i18n.js';
import { buildMediaDownloadKey } from './file-export-controller.js';

export function resolveEffectiveVideoQuality(preview) {
  if (preview?._rawVideo) return 'raw';
  if (preview?._videoQuality) return normalizeVideoQualityPref(preview._videoQuality);
  return getSavedVideoQualityPref();
}

export function describeVideoPreviewStatus(preview) {
  const strategy = preview?.videoProbe?.strategy || '';
  const canHls = preview?.hlsAvailable !== false && !preview?._transcodeVideo;
  const activeQuality = resolveEffectiveVideoQuality(preview);
  if (preview?._rawVideo || (canHls && activeQuality === 'raw')) {
    return {
      badge: canHls ? '无损原画 HLS 切片流' : '原始视频字节直出流',
      toggleLabel: '✨ 切回自适应秒播流',
      activeQuality: 'raw',
      canHls,
    };
  }
  if (preview?._transcodeVideo) {
    return {
      badge: '智能 H.264 兼容流 · 拖动秒播',
      toggleLabel: '🎞️ 切换无损原画流',
      activeQuality: 'transcode',
      canHls: false,
    };
  }
  if (canHls) {
    if (activeQuality === '480p') {
      return {
        badge: '⚡ HLS 切片秒播 · 480p 极速省流',
        toggleLabel: '🎞️ 切换无损原画流',
        activeQuality: '480p',
        canHls: true,
      };
    }
    if (activeQuality === '720p') {
      return {
        badge: '⚡ HLS 切片秒播 · 720p 高清流畅',
        toggleLabel: '🎞️ 切换无损原画流',
        activeQuality: '720p',
        canHls: true,
      };
    }
    return {
      badge: '⚡ HLS 切片秒播 · 自动匹配网速',
      toggleLabel: '🎞️ 切换无损原画流',
      activeQuality: 'auto',
      canHls: true,
    };
  }
  if (strategy === 'remux') {
    return {
      badge: '无损快启重封装 · 拖动秒播',
      toggleLabel: '🔄 强制重编码兼容流',
      activeQuality: 'remux',
      canHls: false,
    };
  }
  return {
    badge: '支持拖动进度条分片秒播',
    toggleLabel: '🔄 播不出？转码兼容播放',
    activeQuality: 'direct',
    canHls: false,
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
    windowRef = typeof window !== 'undefined' ? window : null,
    locationRef = typeof location !== 'undefined' ? location : null,
    now = () => Date.now(),
  } = deps;

  const p2pVideoBlobCache = new Map();
  let yieldedWalkKeepAliveForVideo = false;
  let lastNativeVideoSessionResetAt = 0;

  function isNativeIosApp() {
    return Boolean(
      windowRef?.__dshNativeShell?.platform === 'ios-native' ||
      windowRef?.__dshNativeAudio?.platform === 'ios-native'
    );
  }

  function isVideoAliveInUi(videoEl) {
    if (!videoEl || videoEl.__dshAborted || videoEl.isConnected === false) return false;
    const sheet = videoEl.closest?.('#inChatFileSheet');
    if (sheet && sheet.classList && !sheet.classList.contains('open')) return false;
    return true;
  }

  function hasAnyPlayingVideo(excludeEl = null) {
    try {
      const list = documentRef?.querySelectorAll?.('video') || [];
      for (const v of list) {
        if (v === excludeEl || v.__dshAborted) continue;
        if (!v.paused && !v.ended) return true;
      }
    } catch { }
    return false;
  }

  function restoreWalkAudioAfterVideoIfIdle(excludeEl = null) {
    if (hasAnyPlayingVideo(excludeEl)) return;
    if (!yieldedWalkKeepAliveForVideo) return;
    yieldedWalkKeepAliveForVideo = false;
    try {
      if (windowRef && typeof windowRef.dispatchEvent === 'function' && typeof Event === 'function') {
        windowRef.dispatchEvent(new Event('dsh-video-playback-ended'));
      }
    } catch { }
  }

  async function prepareAudioSessionForVideoPlayback(activeVideoEl = null) {
    // 1. Pause any other playing video so two media decoders never fight on iOS WKWebView
    try {
      const list = documentRef?.querySelectorAll?.('video') || [];
      for (const v of list) {
        if (v && v !== activeVideoEl && !v.paused) {
          try { v.pause(); } catch { }
        }
      }
    } catch { }

    // 2. Immediately release any warm dictation microphone stream (`getUserMedia`) so iOS exits
    //    `.playAndRecord` voice-call volume routing and hardware volume keys control video volume!
    try {
      windowRef?.__dshVoiceByokStt?.releaseWarmMic?.();
    } catch { }

    // 3. On non-native iOS Safari / WebKit, switch W3C AudioSession to standard media playback
    try {
      if (!isNativeIosApp() && typeof navigator !== 'undefined' && navigator?.audioSession) {
        if (navigator.audioSession.type !== 'playback') {
          navigator.audioSession.type = 'playback';
        }
      }
    } catch { }

    // 4. On native iOS PocketAgentsShell, reset any leftover `.playAndRecord` / `.voiceChat`
    //    AVAudioSession category to `.playback` + inactive BEFORE/WHEN video plays so hardware
    //    Volume Up/Down buttons directly control media volume (0%..100%) instead of voice-call floor!
    if (isNativeIosApp()) {
      const bridge = windowRef?.__dshNativeAudio;
      const walkBusy = Boolean(windowRef?.__dshWalkActiveTurn);
      const tNow = now();
      if (bridge?.setBackgroundKeepAlive && !walkBusy && tNow - lastNativeVideoSessionResetAt > 1500) {
        lastNativeVideoSessionResetAt = tNow;
        const wasWalkKeepAlive = Boolean(windowRef?.__dshWalkKeepAliveActive);
        const modeTag = wasWalkKeepAlive ? 'approvals' : 'manual';
        if (wasWalkKeepAlive) {
          yieldedWalkKeepAliveForVideo = true;
        }
        try {
          // Step 1 switches AVAudioSession category from `.playAndRecord`/`.voiceChat` to `.playback`/`.default`
          // Step 2 stops keepalive player and deactivates native session so WKWebView <video> takes clean ownership
          await bridge.setBackgroundKeepAlive(true, true, false, modeTag, false);
          await bridge.setBackgroundKeepAlive(false, true, false, modeTag, false);
        } catch { }
      }
    }
  }

  function buildMasterToIndexFallbackUrl(rawUrl) {
    try {
      const u = new URL(rawUrl, locationRef ? locationRef.origin : 'http://localhost');
      u.pathname = u.pathname.replace('/fs/hls/master.m3u8', '/fs/hls/index.m3u8');
      const startQ = String(u.searchParams.get('start') || '').trim().toLowerCase();
      u.searchParams.delete('start');
      if (startQ === 'raw') {
        u.searchParams.set('raw', '1');
      } else if (startQ === '480p' || startQ === '720p') {
        u.searchParams.set('q', startQ);
      } else {
        u.searchParams.set('q', '480p');
      }
      return `${u.pathname}?${u.searchParams.toString()}`;
    } catch {
      return rawUrl.replace('/fs/hls/master.m3u8', '/fs/hls/index.m3u8');
    }
  }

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

  function buildRetryFreshHlsSrc(rawSrc) {
    if (!rawSrc || !rawSrc.includes('/fs/hls/index.m3u8')) return '';
    try {
      const u = new URL(rawSrc, locationRef ? locationRef.origin : 'http://localhost');
      const freshMt = getHubState()?.mediaTicket || '';
      if (freshMt) {
        u.searchParams.set('mt', freshMt);
      }
      // Use `_hr` (client retry cache-buster) instead of `_rt` so Safari drops any stale negative
      // error entry while Hub still serves any warm RAM-cached playlist/segment instantaneously.
      u.searchParams.set('_hr', String(now()));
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
    if (!isVideoAliveInUi(videoEl) || !blobUrl) return;
    const wasPaused = videoEl.paused;
    const savedTime = Number(videoEl.currentTime) || 0;
    const savedRate = Number(videoEl.playbackRate) || 1;
    destroyHlsPlayer(videoEl);
    delete videoEl.dataset.dshHlsActive;
    clearSmartVideoErrorBanner(videoEl);
    videoEl.dataset.dshP2pUpgraded = '1';
    videoEl.src = blobUrl;
    const restoreState = () => {
      if (!isVideoAliveInUi(videoEl)) {
        teardownMediaElement(videoEl);
        return;
      }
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
    if (!isVideoAliveInUi(videoEl)) return false;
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
        if (!p2pRes?.ok || !p2pRes.blob || !isVideoAliveInUi(videoEl)) {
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

  async function mountSmartVideoElement(videoEl, { initiatedByPlay = false } = {}) {
    if (!isVideoAliveInUi(videoEl) || videoEl.dataset?.dshMounted === '1') return;
    videoEl.dataset.dshMounted = '1';
    if (!initiatedByPlay) {
      // Prepare standard media audio session before user taps play so hardware volume keys work cleanly on iOS
      void prepareAudioSessionForVideoPlayback(videoEl);
    }
    const freshMt = getHubState()?.mediaTicket || '';
    const existingSrc = videoEl.getAttribute('src') || '';
    const hlsSrc = videoEl.dataset?.hlsSrc ? refreshMediaUrlAuth(videoEl.dataset.hlsSrc, freshMt) : '';
    const rawFallback = videoEl.dataset?.fallbackSrc || existingSrc || '';
    const fallbackSrc = rawFallback ? refreshMediaUrlAuth(rawFallback, freshMt) : '';
    if (hlsSrc) videoEl.dataset.hlsSrc = hlsSrc;
    if (fallbackSrc) videoEl.dataset.fallbackSrc = fallbackSrc;
    const videoBytes = Number(videoEl.dataset?.videoBytes || 0);
    const qualityMode = String(videoEl.dataset?.videoQuality || '');
    const resumeAtSec = Number(videoEl.dataset?.resumeAtSec || 0);
    const resumeAutoPlay = videoEl.dataset?.resumeAutoPlay === '1';

    // When an inline MD <video> already pointed natively at `/fs/hls/` and the user just tapped Play,
    // keep its active native HLS src instead of clobbering `videoEl.src` mid-play just because `mt` refreshed!
    const alreadyLoadingSameHls =
      initiatedByPlay &&
      Boolean(existingSrc && existingSrc.includes('/fs/hls/')) &&
      Boolean(hlsSrc && existingSrc.split('&mt=')[0] === hlsSrc.split('&mt=')[0]);

    if (alreadyLoadingSameHls) {
      videoEl.dataset.dshHlsActive = 'native';
    } else {
      const beforeSrc = videoEl.getAttribute('src') || '';
      await attachSmartHlsPlayer(videoEl, {
        hlsUrl: hlsSrc,
        fallbackSrc,
      });
      if (!isVideoAliveInUi(videoEl)) {
        teardownMediaElement(videoEl);
        return;
      }
      if (initiatedByPlay && videoEl.getAttribute('src') !== beforeSrc && videoEl.paused) {
        void videoEl.play()?.catch?.(() => { });
      }
    }

    if (resumeAtSec > 0.5 || resumeAutoPlay) {
      delete videoEl.dataset.resumeAtSec;
      delete videoEl.dataset.resumeAutoPlay;
      const restorePlayPos = () => {
        if (!isVideoAliveInUi(videoEl)) {
          teardownMediaElement(videoEl);
          return;
        }
        try {
          if (resumeAtSec > 0.5 && Number.isFinite(videoEl.duration) && resumeAtSec < videoEl.duration) {
            videoEl.currentTime = resumeAtSec;
          }
          if (resumeAutoPlay) {
            void videoEl.play()?.catch?.(() => { });
          }
        } catch { }
      };
      if (videoEl.readyState >= 1) {
        restorePlayPos();
      } else {
        videoEl.addEventListener('loadedmetadata', restorePlayPos, { once: true });
      }
    }

    // For compact clips (<= 24 MiB) when user didn't explicitly lock ultra-low 480p, optionally race
    // same-LAN WebRTC P2P zero-buffer upgrade in background; large videos (> 24 MiB) stay 100% on HLS chunks.
    if (qualityMode !== '480p' && videoBytes > 0 && videoBytes <= 24 * 1024 * 1024 && fallbackSrc) {
      void maybeAccelerateVideoViaP2p(videoEl);
    }
  }

  function onSmartVideoPlay(videoEl) {
    if (!isVideoAliveInUi(videoEl)) {
      teardownMediaElement(videoEl);
      return;
    }
    void prepareAudioSessionForVideoPlayback(videoEl);
    if (videoEl.dataset?.dshMounted !== '1') {
      void mountSmartVideoElement(videoEl, { initiatedByPlay: true });
    }
  }

  function onSmartVideoPauseOrEnd(videoEl) {
    restoreWalkAudioAfterVideoIfIdle(videoEl);
  }

  function onVideoContainerClosed(containerEl = null) {
    if (containerEl) {
      teardownMediaElementsIn(containerEl);
    }
    restoreWalkAudioAfterVideoIfIdle(null);
  }

  function onSmartVideoLoadedMeta(videoEl) {
    if (!isVideoAliveInUi(videoEl)) {
      teardownMediaElement(videoEl);
      return;
    }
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
    if (!isVideoAliveInUi(videoEl)) {
      teardownMediaElement(videoEl);
      return;
    }
    if (videoEl.error?.code === 1) return;
    if (videoEl.__dshHlsInstance) return;
    const currentSrc = videoEl.getAttribute('src') || videoEl.currentSrc || '';
    if (!currentSrc || currentSrc.startsWith('blob:') || videoEl.dataset?.dshP2pUpgraded === '1') return;

    if (currentSrc.includes('/fs/hls/master.m3u8') && videoEl.dataset?.dshMasterFallbackTried !== '1') {
      destroyHlsPlayer(videoEl);
      videoEl.dataset.dshMasterFallbackTried = '1';
      const singleIdxUrl = buildMasterToIndexFallbackUrl(currentSrc);
      videoEl.src = singleIdxUrl;
      try { videoEl.load(); } catch { }
      return;
    }

    if (currentSrc.includes('/fs/hls/index.m3u8') && videoEl.dataset?.dshHlsRetryTried !== '1') {
      const retryHlsUrl = buildRetryFreshHlsSrc(currentSrc);
      if (retryHlsUrl) {
        destroyHlsPlayer(videoEl);
        videoEl.dataset.dshHlsRetryTried = '1';
        videoEl.src = retryHlsUrl;
        try { videoEl.load(); } catch { }
        return;
      }
    }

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
      if (!isVideoAliveInUi(videoEl)) {
        teardownMediaElement(videoEl);
        return;
      }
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
    const hasExistingDlBtn = Boolean(parent.querySelector?.('[data-dsh-dl-key]'));
    const tip = documentRef.createElement('div');
    tip.dataset.dshErrorTip = '1';
    tip.style.cssText = 'font-size:12px;color:#fca5a5;text-align:center;padding:6px 10px;line-height:1.5;';
    tip.textContent = hasExistingDlBtn
      ? (getLangPref() === 'en'
        ? '⚠️ Streaming interrupted by network — tap Save/Share Video above to download locally'
        : '⚠️ 当前网络波动未能完成在线加载，可点上方「保存/分享视频」高速分片下载到本地观看')
      : (getLangPref() === 'en'
        ? '⚠️ Streaming interrupted by network — download below for local playback'
        : '⚠️ 当前网络波动未能完成在线加载，可点下方高速分片下载到本地观看');
    parent.appendChild(tip);
    if (dlHref && !hasExistingDlBtn && !parent.querySelector('[data-dsh-fallback-dl]')) {
      const btn = documentRef.createElement('button');
      btn.type = 'button';
      btn.className = 'media-toolbar-pill';
      btn.dataset.dshFallbackDl = '1';
      const fallbackKey = buildMediaDownloadKey(dlHref);
      if (fallbackKey) btn.setAttribute('data-dsh-dl-key', fallbackKey);
      const vidBytes = Number(videoEl.dataset?.videoBytes || 0);
      if (vidBytes > 0) btn.dataset.dlBytes = String(vidBytes);
      btn.textContent = getLangPref() === 'en' ? '⬇️ Save Original Video' : '⬇️ 保存原视频到本地播放';
      btn.onclick = ev => {
        ev.stopPropagation();
        void downloadPreviewMedia(dlHref, dlName, btn);
      };
      parent.appendChild(btn);
    }
  }

  function setVideoQualityMode(hostId, quality, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    const cleanQ = saveVideoQualityPref(quality);
    if (!preview) return;
    try {
      const containerId = inDrawer ? 'inChatFileBody' : 'filePreviewBody';
      const activeVid = documentRef?.getElementById?.(containerId)?.querySelector?.('video.file-preview-video')
        || documentRef?.querySelector?.('video.file-preview-video');
      if (activeVid) {
        const curT = Number(activeVid.currentTime) || 0;
        preview._resumeAtSec = curT > 0.5 ? curT : 0;
        preview._resumeAutoPlay = !activeVid.paused;
      }
    } catch { }
    preview._videoQuality = cleanQ;
    preview._rawVideo = cleanQ === 'raw';
    preview._transcodeVideo = false;
    const toastMsg =
      cleanQ === '480p'
        ? '⚡ 已切为 480p 极速省流（体积小 3-4 倍）'
        : cleanQ === '720p'
          ? '📺 已切为 720p 高清流畅'
          : cleanQ === 'raw'
            ? '🎞️ 已切为无损原画 HLS 切片流'
            : '✨ 已切为自动画质（弱网 480p，快网自动升 720p/原画）';
    showToast(toastMsg);
    renderAll();
    renderFilePanes();
  }

  function switchVideoTranscodeMode(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    const canHls = preview?.hlsAvailable !== false;
    if (canHls) {
      const nextQ = resolveEffectiveVideoQuality(preview) === 'raw' ? 'auto' : 'raw';
      setVideoQualityMode(hostId, nextQ, inDrawer);
      return;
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
    prepareAudioSessionForVideoPlayback,
    mountSmartVideoElement,
    onSmartVideoPlay,
    onSmartVideoPauseOrEnd,
    onVideoContainerClosed,
    maybeAccelerateVideoViaP2p,
    swapVideoElementToBlobUrl,
    onSmartVideoLoadedMeta,
    onSmartVideoError,
    setVideoQualityMode,
    switchVideoTranscodeMode,
  };
}
