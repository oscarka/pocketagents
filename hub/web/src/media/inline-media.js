// Inline chat image & video hydration, retry fallback, and optimistic image preview.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc } from '../utils/format.ts';
import {
  buildFastStreamUrl,
  buildInlineVideoHlsUrl,
  getSavedVideoQualityPref,
  refreshMediaUrlAuth,
} from '../utils/filePreview.ts';

let cachedNativeHlsSupport = null;
function supportsNativeHlsInline(documentRef) {
  if (cachedNativeHlsSupport !== null) return cachedNativeHlsSupport;
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const ua = String(nav?.userAgent || '');
    const isApple =
      /iPad|iPhone|iPod/i.test(ua) ||
      (nav?.platform === 'MacIntel' && Number(nav?.maxTouchPoints) > 1) ||
      (/AppleWebKit/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|FxiOS/i.test(ua));
    if (!isApple || !documentRef?.createElement) {
      cachedNativeHlsSupport = false;
      return false;
    }
    const v = documentRef.createElement('video');
    cachedNativeHlsSupport = Boolean(
      v?.canPlayType?.('application/vnd.apple.mpegurl') || v?.canPlayType?.('application/x-mpegURL')
    );
  } catch {
    cachedNativeHlsSupport = false;
  }
  return cachedNativeHlsSupport;
}

function inlineQualityCaptionLabel(q) {
  if (q === '480p') return '⚡ 480p 省流';
  if (q === '720p') return '📺 720p 高清';
  if (q === 'raw') return '🎞️ 无损原画';
  return '✨ 自动画质';
}

export function createInlineMediaController(deps = {}) {
  const {
    getHubState = () => ({}),
    getActiveSessionId = () => '',
    findSessionGlobal = () => null,
    toWorkspaceRelPath = (_cwd, p) => String(p || ''),
    openChatFileLink = async () => {},
    getOptimisticPreviewImages = () => null,
    pinDrawerOptimisticPreview = () => {},
    openSheet = () => {},
    renderInChatFileDrawerBody = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
  } = deps;

  function retryInlineMediaImage(imgEl, { hideOnFail = false } = {}) {
    if (!imgEl || !imgEl.isConnected) return;
    const freshMt = getHubState()?.mediaTicket || '';
    const rawFallback = imgEl.dataset?.fallbackSrc || '';
    if (rawFallback && imgEl.dataset.usedFallback !== '1') {
      imgEl.dataset.usedFallback = '1';
      const card = imgEl.closest('.user-msg-img-card');
      if (card && imgEl.dataset.backupPath) {
        card.dataset.activeImgPath = imgEl.dataset.backupPath;
      }
      imgEl.src = refreshMediaUrlAuth(rawFallback, freshMt);
      return;
    }
    const rtCount = Number(imgEl.dataset?.rtTried || '0');
    if (rtCount < 1 && imgEl.src && !imgEl.src.startsWith('data:')) {
      imgEl.dataset.rtTried = String(rtCount + 1);
      const curSrc = imgEl.src;
      setTimeout(() => {
        if (!imgEl.isConnected) return;
        const latestMt = getHubState()?.mediaTicket || '';
        const refreshed = refreshMediaUrlAuth(curSrc, latestMt);
        const sep = refreshed.includes('?') ? '&' : '?';
        imgEl.src = `${refreshed}${sep}_rt=${rtCount + 1}`;
      }, 800);
      return;
    }
    if (hideOnFail) {
      imgEl.style.display = 'none';
    }
  }

  async function hydrateInlineChatImages(session, containerEl) {
    if (!session || !containerEl) return;
    const mt = getHubState()?.mediaTicket || '';
    const sessionArts = Array.isArray(session.artifacts) ? session.artifacts : [];
    const resolveLocalRelPath = rawLocalPath => {
      let target = String(rawLocalPath || '').trim();
      if (!target.startsWith('/') && !/^[A-Za-z]:[/\\]/.test(target) && sessionArts.length > 0) {
        const matched = sessionArts.find(
          a => a?.path && (a.name?.toLowerCase() === target.toLowerCase() || a.path.endsWith('/' + target))
        );
        if (matched?.path) target = matched.path;
      }
      return toWorkspaceRelPath(session.cwd || '', target);
    };

    const pendingVideos = Array.from(containerEl.querySelectorAll('.md-local-video-pending[data-local-video-path]'));
    if (pendingVideos.length > 0) {
      if (windowRef) windowRef.__dshInlineVideoCache = windowRef.__dshInlineVideoCache || {};
      const qPref = getSavedVideoQualityPref();
      const useNativeHlsSrc = supportsNativeHlsInline(documentRef);
      const qLabel = inlineQualityCaptionLabel(qPref);
      for (const vNode of pendingVideos) {
        const vPath = vNode.getAttribute('data-local-video-path') || '';
        if (!vPath) continue;
        const relPath = resolveLocalRelPath(vPath);
        const baseName = relPath.split(/[/\\]/).filter(Boolean).pop() || 'video.mp4';
        const encodedPath = encodeURIComponent(vPath).replace(/'/g, '%27');
        const vFallbackSrc = buildFastStreamUrl(session.hostId, relPath, {
          cwd: session.cwd || '',
          agentId: session.id || '',
          mediaTicket: mt,
        });
        const vHlsSrc = buildInlineVideoHlsUrl(vFallbackSrc, qPref, mt);
        const initialSrc = useNativeHlsSrc && vHlsSrc ? vHlsSrc : vFallbackSrc;
        if (windowRef) windowRef.__dshInlineVideoCache[vPath] = vFallbackSrc;
        vNode.classList.remove('md-local-video-pending');
        vNode.removeAttribute('onclick');
        // On iOS/Safari, point `src` directly to the adaptive HLS playlist (still `preload="none"` so 0 bytes load
        // until tapped) to avoid wasting bandwidth fetching the raw uncompressed MP4 before `onplay` switches to HLS.
        vNode.innerHTML = `<video class="md-inline-video" src="${initialSrc}" data-hls-src="${vHlsSrc}" data-fallback-src="${vFallbackSrc}" data-video-quality="${esc(qPref)}" controls playsinline webkit-playsinline preload="none" onplay="onSmartVideoPlay(this)" onpause="onSmartVideoPauseOrEnd(this)" onended="onSmartVideoPauseOrEnd(this)" onloadedmetadata="onSmartVideoLoadedMeta(this)" onerror="onSmartVideoError(this)"></video><span class="md-inline-img-cap" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')">🎬 ${esc(baseName)} · ${esc(qLabel)} · 点此大屏/切画质</span>`;
      }
      if (typeof windowRef?.prepareAudioSessionForVideoPlayback === 'function') {
        void windowRef.prepareAudioSessionForVideoPlayback(null);
      }
    }

    const pendingUserNodes = Array.from(containerEl.querySelectorAll('.md-user-img-pending[data-local-img-path]'));
    for (const uNode of pendingUserNodes) {
      const primaryPath = uNode.getAttribute('data-local-img-path') || '';
      const backupPath = uNode.getAttribute('data-backup-img-path') || '';
      const label = uNode.getAttribute('data-img-label') || 'image';
      if (!primaryPath) continue;
      const relPrimary = resolveLocalRelPath(primaryPath);
      const isLosslessAnim = /\.(svg|gif)$/i.test(label);
      const primarySrc = buildFastStreamUrl(session.hostId, relPrimary, {
        cwd: session.cwd || '',
        agentId: session.id || '',
        thumb: !isLosslessAnim,
        mediaTicket: mt,
      });
      const backupSrc = backupPath
        ? buildFastStreamUrl(session.hostId, resolveLocalRelPath(backupPath), {
          cwd: session.cwd || '',
          agentId: session.id || '',
          thumb: !isLosslessAnim,
          mediaTicket: mt,
        })
        : '';
      uNode.classList.remove('md-user-img-pending');
      uNode.dataset.activeImgPath = primaryPath;
      uNode.innerHTML = `<img class="user-msg-thumb saveable-preview-img" src="${primarySrc}" data-fallback-src="${backupSrc}" data-backup-path="${esc(backupPath)}" alt="${esc(label)}" loading="lazy" decoding="async" onerror="retryInlineMediaImage(this, { hideOnFail: true })" /><span class="user-msg-img-badge">🔍 ${esc(label)}</span>`;
    }

    const pendingNodes = Array.from(containerEl.querySelectorAll('.md-local-img-pending[data-local-img-path]'));
    if (pendingNodes.length === 0) return;
    if (windowRef) windowRef.__dshInlineImgCache = windowRef.__dshInlineImgCache || {};

    for (const node of pendingNodes) {
      const imgPath = node.getAttribute('data-local-img-path') || '';
      if (!imgPath) continue;
      const relPath = resolveLocalRelPath(imgPath);
      const baseName = relPath.split(/[/\\]/).filter(Boolean).pop() || 'image';
      const isLosslessAnim = /\.(svg|gif)$/i.test(baseName);
      const srcUrl = buildFastStreamUrl(session.hostId, relPath, {
        cwd: session.cwd || '',
        agentId: session.id || '',
        thumb: !isLosslessAnim,
        mediaTicket: mt,
      });
      if (windowRef) windowRef.__dshInlineImgCache[imgPath] = srcUrl;
      node.classList.remove('md-local-img-pending');
      node.innerHTML = `<img class="md-inline-img" src="${srcUrl}" alt="${esc(baseName)}" loading="lazy" decoding="async" onerror="retryInlineMediaImage(this)" />`;
    }
  }

  function openOptimisticImagePreview(optId, idx = 0) {
    const list = getOptimisticPreviewImages(String(optId || ''));
    const item = Array.isArray(list) ? list[Number(idx) || 0] : null;
    const found = findSessionGlobal(getActiveSessionId());
    if (!item || !found?.host) return;
    const previewBox = {
      at: Date.now(),
      agentId: found.session.id,
      relPath: item.name,
      name: item.name,
      kind: 'image',
      mime: item.mime || 'image/jpeg',
      size: item.size || 0,
      dataBase64: item.dataBase64,
      _showInDrawer: true,
      _showInMain: false,
    };
    found.host.lastFilePreview = previewBox;
    pinDrawerOptimisticPreview(found.host.hostId, previewBox);
    openSheet('inChatFileSheet');
    documentRef?.body?.classList?.add('mobile-file-open');
    const titleEl = documentRef?.getElementById?.('inChatFileTitle');
    if (titleEl) titleEl.textContent = `🖼️ ${item.name}`;
    renderInChatFileDrawerBody();
  }

  async function openUserBubbleImage(cardEl, encodedPrimary, encodedBackup = '') {
    const activeRaw = cardEl?.dataset?.activeImgPath || '';
    let primary = '';
    let backup = '';
    try { primary = decodeURIComponent(String(encodedPrimary || '')); } catch { primary = String(encodedPrimary || ''); }
    try { backup = decodeURIComponent(String(encodedBackup || '')); } catch { backup = String(encodedBackup || ''); }
    const firstChoice = activeRaw || primary || backup;
    const secondChoice = firstChoice === primary && backup ? backup : (firstChoice === backup && primary ? primary : '');
    if (!firstChoice) return;
    await openChatFileLink(encodeURIComponent(firstChoice), {
      ...(secondChoice ? { backupRelPath: secondChoice } : {}),
    });
  }

  return {
    retryInlineMediaImage,
    hydrateInlineChatImages,
    openOptimisticImagePreview,
    openUserBubbleImage,
  };
}
