// Inline chat image & video hydration, retry fallback, and optimistic image preview.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc } from '../utils/format.ts';
import {
  buildFastStreamUrl,
  buildInlineVideoHlsUrl,
  buildSandboxedHtmlSrcdoc,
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
    getLangPref = () => 'zh',
    getEffectiveTheme = () => 'light',
    findSessionGlobal = () => null,
    apiFetch = null,
    toWorkspaceRelPath = (_cwd, p) => String(p || ''),
    resolveDocRelativePath = null,
    openChatFileLink = async () => {},
    openImageLightboxFromEl = null,
    getOptimisticPreviewImages = () => null,
    pinDrawerOptimisticPreview = () => {},
    openSheet = () => {},
    renderInChatFileDrawerBody = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    locationRef = typeof location !== 'undefined' ? location : null,
  } = deps;

  const AGENT_EMBED_CACHE_MAX = 24;
  const AGENT_EMBED_CACHE_TTL_MS = 5 * 60 * 1000;
  const agentEmbedHtmlCache = new Map();
  const agentEmbedInflight = new Map();
  const lazyAgentEmbedPayloads = new WeakMap();
  let agentEmbedObserver = null;
  let observedAgentEmbedRoot = null;
  let agentEmbedSeq = 0;
  let embedSizerBound = false;

  function getAgentEmbedObserver(rootEl) {
    const IO = windowRef?.IntersectionObserver || (typeof IntersectionObserver === 'function' ? IntersectionObserver : null);
    if (typeof IO !== 'function' || !rootEl) return null;
    if (agentEmbedObserver && observedAgentEmbedRoot === rootEl) return agentEmbedObserver;
    if (agentEmbedObserver) {
      try { agentEmbedObserver.disconnect(); } catch {}
    }
    observedAgentEmbedRoot = rootEl;
    agentEmbedObserver = new IO(entries => {
      for (const entry of entries) {
        if (!entry?.isIntersecting) continue;
        const target = entry.target;
        try { agentEmbedObserver?.unobserve?.(target); } catch {}
        if (target?.dataset) delete target.dataset.dshEmbedObserved;
        const payload = lazyAgentEmbedPayloads.get(target);
        lazyAgentEmbedPayloads.delete(target);
        if (payload) {
          void hydrateAgentEmbedNode(target, payload.session, payload.resolveLocalRelPath, false);
        }
      }
    }, { root: rootEl, rootMargin: '420px 0px', threshold: 0.01 });
    return agentEmbedObserver;
  }

  function ensureAgentEmbedSizerListener() {
    if (embedSizerBound || !windowRef || typeof windowRef.addEventListener !== 'function') return;
    embedSizerBound = true;
    windowRef.addEventListener('message', event => {
      const data = event?.data;
      if (!data || data.type !== 'dsh:embed-height') return;
      const rawId = String(data.embedId || '').trim();
      if (!rawId || !/^[a-zA-Z0-9_-]+$/.test(rawId)) return;
      const reportedH = Number(data.height);
      if (!Number.isFinite(reportedH) || reportedH < 24) return;
      const frame = documentRef?.querySelector?.(`iframe[data-dsh-embed-id="${rawId}"]`);
      if (!frame || frame.contentWindow !== event.source) return;
      const maxH = 860;
      const neededH = Math.ceil(reportedH) + 6;
      const clampedH = Math.max(80, Math.min(maxH, neededH));
      frame.style.height = `${clampedH}px`;
      const stage = frame.closest?.('.md-agent-embed-stage');
      if (stage) {
        stage.classList.remove('is-loading');
        stage.style.minHeight = '';
        stage.classList.toggle('is-clipped', neededH > maxH + 12);
      }
      const embedPath = frame.getAttribute('data-dsh-embed-path') || '';
      if (embedPath && windowRef) {
        windowRef.__dshAgentEmbedHeightCache = windowRef.__dshAgentEmbedHeightCache || {};
        windowRef.__dshAgentEmbedHeightCache[embedPath] = clampedH;
      }
    });
  }

  function cacheAgentEmbedResult(cacheKey, value) {
    if (agentEmbedHtmlCache.has(cacheKey)) {
      agentEmbedHtmlCache.delete(cacheKey);
    }
    agentEmbedHtmlCache.set(cacheKey, value);
    while (agentEmbedHtmlCache.size > AGENT_EMBED_CACHE_MAX) {
      const oldest = agentEmbedHtmlCache.keys().next().value;
      if (oldest === undefined) break;
      agentEmbedHtmlCache.delete(oldest);
    }
  }

  function mountAgentEmbedIframe(cardNode, session, embedPath, loaded) {
    if (!cardNode || !cardNode.isConnected) return;
    const stage = cardNode.querySelector?.('.md-agent-embed-stage');
    if (!stage) return;
    ensureAgentEmbedSizerListener();
    agentEmbedSeq += 1;
    const embedId = `agyemb_${agentEmbedSeq}`;
    const baseName = String(embedPath || '').split(/[/\\]/).filter(Boolean).pop() || 'widget.html';
    const cachedH = Number(windowRef?.__dshAgentEmbedHeightCache?.[embedPath] || 0);
    const initialH = Number.isFinite(cachedH) && cachedH >= 80 && cachedH <= 860 ? Math.round(cachedH) : 220;
    const builtDoc = buildSandboxedHtmlSrcdoc(loaded.html || '', {
      hostId: session.hostId || '',
      relPath: loaded.relPath || embedPath,
      cwd: session.cwd || '',
      agentId: session.id || '',
      mediaTicket: loaded.sandboxMediaTicket || '',
      origin: locationRef ? locationRef.origin : '',
      fitMode: 'fit',
      lang: getLangPref(),
      theme: getEffectiveTheme(),
      inlineEmbed: true,
      antigravityEmbed: true,
      embedId,
    });
    stage.innerHTML = `<iframe class="md-agent-embed-iframe" data-dsh-embed-id="${embedId}" data-dsh-embed-path="${esc(embedPath)}" title="${esc(baseName)}" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" style="height:${initialH}px;"></iframe>`;
    const frame = stage.querySelector?.(`iframe[data-dsh-embed-id="${embedId}"]`);
    if (frame) {
      frame.srcdoc = builtDoc;
    }
    stage.classList.remove('is-loading');
    stage.style.minHeight = '';
    cardNode.dataset.agentEmbedReady = '1';
  }

  function renderAgentEmbedError(cardNode) {
    if (!cardNode || !cardNode.isConnected) return;
    const stage = cardNode.querySelector?.('.md-agent-embed-stage');
    if (!stage) return;
    stage.classList.remove('is-loading');
    stage.style.minHeight = '';
    const isEn = getLangPref() === 'en';
    const msg = isEn
      ? 'Unable to load inline widget — tap Expand or retry'
      : '暂无法载入交互视图，可点右上角「大屏查看」或重试';
    const retryLabel = isEn ? '🔄 Retry' : '🔄 重试加载';
    stage.innerHTML = `<span class="md-agent-embed-error"><span>${msg}</span><button type="button" class="md-agent-embed-retry-btn" onclick="event.stopPropagation(); retryAgentEmbedCard(this)">${retryLabel}</button></span>`;
  }

  async function hydrateAgentEmbedNode(cardNode, session, resolveLocalRelPath, forceRefresh = false) {
    const embedPath = cardNode.getAttribute('data-agent-embed-path') || '';
    if (!embedPath) return;
    cardNode.classList.remove('md-agent-embed-pending');
    if (!session?.hostId || typeof apiFetch !== 'function') {
      renderAgentEmbedError(cardNode);
      return;
    }
    const relPath = resolveLocalRelPath(embedPath);
    const cacheKey = `${session.hostId}\0${session.cwd || ''}\0${relPath}`;
    if (forceRefresh) {
      agentEmbedHtmlCache.delete(cacheKey);
    }
    const nowMs = Date.now();
    const cached = agentEmbedHtmlCache.get(cacheKey);
    if (cached && nowMs - cached.at < AGENT_EMBED_CACHE_TTL_MS) {
      mountAgentEmbedIframe(cardNode, session, embedPath, cached);
      return;
    }
    let reqPromise = agentEmbedInflight.get(cacheKey);
    if (!reqPromise) {
      const qp = new URLSearchParams({ path: relPath });
      if (session.cwd) qp.set('cwd', session.cwd);
      if (session.id) qp.set('agentId', session.id);
      const streamUrl = `/api/hosts/${encodeURIComponent(session.hostId)}/fs/stream?${qp.toString()}`;
      reqPromise = (async () => {
        const res = await apiFetch(streamUrl);
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res?.status || 'error'}`);
        }
        const html = await res.text();
        if (!html || !html.trim()) {
          throw new Error('empty html');
        }
        let resolvedRelPath = relPath;
        const resolvedHdr = res.headers?.get?.('x-dsh-resolved-path');
        if (resolvedHdr) {
          try {
            const dec = decodeURIComponent(String(resolvedHdr)).trim();
            if (dec) resolvedRelPath = dec;
          } catch { }
        }
        const sandboxMediaTicket = String(res.headers?.get?.('x-dsh-sandbox-mt') || '').trim();
        const result = {
          html,
          relPath: resolvedRelPath,
          sandboxMediaTicket,
          at: Date.now(),
        };
        cacheAgentEmbedResult(cacheKey, result);
        return result;
      })().finally(() => {
        agentEmbedInflight.delete(cacheKey);
      });
      agentEmbedInflight.set(cacheKey, reqPromise);
    }
    try {
      const loaded = await reqPromise;
      mountAgentEmbedIframe(cardNode, session, embedPath, loaded);
    } catch {
      renderAgentEmbedError(cardNode);
    }
  }

  function retryAgentEmbedCard(btnEl) {
    const card = btnEl?.closest?.('.md-agent-embed-card[data-agent-embed-path]');
    if (!card) return;
    const found = findSessionGlobal(getActiveSessionId());
    if (!found?.session) return;
    const stage = card.querySelector?.('.md-agent-embed-stage');
    if (stage) {
      stage.classList.add('is-loading');
      stage.style.minHeight = '160px';
      const loadingLabel = getLangPref() === 'en' ? 'Loading interactive view…' : '正在载入交互视图…';
      stage.innerHTML = `<span class="md-agent-embed-loader"><span class="md-agent-embed-dot"></span><span>${loadingLabel}</span></span>`;
    }
    const session = found.session;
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
    void hydrateAgentEmbedNode(card, session, resolveLocalRelPath, true);
  }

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

  async function hydrateInlineChatImages(session, containerEl, opts = {}) {
    if (!session || !containerEl) return;
    const mt = getHubState()?.mediaTicket || '';
    const sessionArts = Array.isArray(session.artifacts) ? session.artifacts : [];
    const docBaseRelPath = String(opts?.docBaseRelPath || '').trim();
    const resolveLocalRelPath = rawLocalPath => {
      let target = String(rawLocalPath || '').trim();
      if (
        docBaseRelPath &&
        typeof resolveDocRelativePath === 'function' &&
        target &&
        !target.startsWith('/') &&
        !target.startsWith('~') &&
        !/^[A-Za-z]:[/\\]/.test(target) &&
        !/^file:\/\//i.test(target)
      ) {
        const resolved = resolveDocRelativePath(docBaseRelPath, target);
        if (resolved) target = resolved;
      }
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

    const pendingEmbeds = Array.from(containerEl.querySelectorAll('.md-agent-embed-pending[data-agent-embed-path]'));
    if (pendingEmbeds.length > 0) {
      const chatBox = documentRef?.getElementById?.('chatMessages') || null;
      const isInsideChatMessages = Boolean(
        chatBox &&
        (containerEl === chatBox || (typeof containerEl.closest === 'function' && containerEl.closest('#chatMessages') === chatBox))
      );
      const embedIo = isInsideChatMessages ? getAgentEmbedObserver(chatBox) : null;
      for (const embNode of pendingEmbeds) {
        if (embedIo) {
          if (embNode.dataset?.dshEmbedObserved === '1') continue;
          if (embNode.dataset) embNode.dataset.dshEmbedObserved = '1';
          lazyAgentEmbedPayloads.set(embNode, { session, resolveLocalRelPath });
          embedIo.observe(embNode);
        } else {
          void hydrateAgentEmbedNode(embNode, session, resolveLocalRelPath, false);
        }
      }
    }

    const pendingNodes = Array.from(containerEl.querySelectorAll('.md-local-img-pending[data-local-img-path]'));
    if (pendingNodes.length === 0) return;
    if (windowRef) windowRef.__dshInlineImgCache = windowRef.__dshInlineImgCache || {};

    for (const node of pendingNodes) {
      const imgPath = node.getAttribute('data-local-img-path') || '';
      if (!imgPath) continue;
      const relPath = resolveLocalRelPath(imgPath);
      const baseName = relPath.split(/[/\\]/).filter(Boolean).pop() || 'image';
      const encodedPath = encodeURIComponent(relPath).replace(/'/g, '%27');
      const isLosslessAnim = /\.(svg|gif)$/i.test(baseName);
      const srcUrl = buildFastStreamUrl(session.hostId, relPath, {
        cwd: session.cwd || '',
        agentId: session.id || '',
        thumb: !isLosslessAnim,
        mediaTicket: mt,
      });
      const origUrl = isLosslessAnim
        ? srcUrl
        : buildFastStreamUrl(session.hostId, relPath, {
          cwd: session.cwd || '',
          agentId: session.id || '',
          thumb: false,
          mediaTicket: mt,
        });
      if (windowRef) windowRef.__dshInlineImgCache[imgPath] = srcUrl;
      node.classList.remove('md-local-img-pending');
      node.setAttribute?.('onclick', `event.stopPropagation(); openInlineImageCard(this, '${encodedPath}')`);
      node.innerHTML = `<img class="md-inline-img" src="${srcUrl}" data-orig-src="${esc(origUrl)}" data-download-url="${esc(origUrl)}" data-file-name="${esc(baseName)}" alt="${esc(baseName)}" loading="lazy" decoding="async" onerror="retryInlineMediaImage(this)" />`;
    }
  }

  function openInlineImageCard(cardEl, encodedPath = '') {
    const imgEl = cardEl?.tagName === 'IMG' ? cardEl : cardEl?.querySelector?.('img.md-inline-img');
    const hasLoadedImg = Boolean(
      imgEl &&
      (imgEl.currentSrc || imgEl.src) &&
      !(imgEl.complete && imgEl.naturalWidth === 0)
    );
    if (hasLoadedImg && typeof openImageLightboxFromEl === 'function') {
      openImageLightboxFromEl(imgEl);
      return;
    }
    if (encodedPath) {
      void openChatFileLink(encodedPath);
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
    retryAgentEmbedCard,
    hydrateInlineChatImages,
    openInlineImageCard,
    openOptimisticImagePreview,
    openUserBubbleImage,
  };
}
