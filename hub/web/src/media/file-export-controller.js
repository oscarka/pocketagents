// Unified file export, iOS 2-tap Share Sheet caching, WebRTC P2P / 2MiB Range chunk download,
// Markdown -> standalone HTML/PDF export, and clipboard copy controller.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc, escJsStr, formatBytes, isIosDevice, isStandaloneApp } from '../utils/format.ts';
import { formatAssistantText } from '../utils/markdown.ts';
import { appendMediaAuth, buildFastStreamUrl, imagePreviewSrc, previewKind } from '../utils/filePreview.ts';
import {
  buildExportHtmlFileName,
  buildExportPdfFileName,
  buildStandaloneMarkdownHtml,
  describeFileKindLabel,
  guessExportMimeByName,
  isMarkdownFileName,
  isTextLikeMime,
  stripMarkdownToPlainText,
} from '../utils/fileExport.ts';
import { fetchMediaViaWebRtc, parseStreamUrlDescriptor } from '../utils/webrtcMedia.js';
import {
  buildCanonicalStreamFetchUrl,
  buildFileBlobCacheKey,
  fetchOrJoinCachedFileBlob,
  getCachedFileBlob,
} from '../utils/fileBlobCache.js';

export const EXPORT_TRAY_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.2v7.6M5 7l3 3 3-3M2.8 11.4v1.4A1.2 1.2 0 0 0 4 14h8a1.2 1.2 0 0 0 1.2-1.2v-1.4"/></svg>';

export function buildMediaDownloadKey(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (s.startsWith('data:')) {
    return `data:${s.length}:${s.slice(0, 48)}`;
  }
  const canonical = buildFileBlobCacheKey(s, { allowVideo: true });
  if (canonical) {
    return canonical.replace(/\u0000/g, '|');
  }
  try {
    const base = typeof location !== 'undefined' && location?.origin ? location.origin : 'http://localhost';
    const u = new URL(s, base);
    u.searchParams.delete('mt');
    u.searchParams.delete('token');
    u.searchParams.delete('_r');
    u.searchParams.delete('t');
    u.searchParams.delete('download');
    const qs = u.searchParams.toString();
    return `${u.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return s;
  }
}

export function formatDownloadEta(seconds, isEn = false) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) {
    return isEn ? `~${sec}s left` : `剩余约 ${sec} 秒`;
  }
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins < 60) {
    if (rem === 0) return isEn ? `~${mins}m left` : `剩余约 ${mins} 分钟`;
    return isEn ? `~${mins}m ${rem}s left` : `剩余约 ${mins} 分 ${rem} 秒`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return isEn ? `~${hrs}h ${remMins}m left` : `剩余约 ${hrs} 小时 ${remMins} 分`;
}

export function hasCompleteMemoryText(preview) {
  return Boolean(
    preview &&
    typeof preview.content === 'string' &&
    !preview.truncated &&
    preview.content !== '正在按需加载大文本预览…'
  );
}

export function createFileExportController(deps = {}) {
  const {
    isDemoMode = false,
    getHubState = () => ({}),
    getToken = () => '',
    getLangPref = () => 'zh',
    getActiveSessionId = () => '',
    getFileProjectCwd = () => '',
    findSessionGlobal = () => null,
    getPinnedPreviewTarget = () => null,
    getActiveHtmlOverlay = () => null,
    openSheet = () => {},
    closeSheet = () => {},
    copyText = async () => false,
    showToast = () => {},
    fetchImpl = (...args) => globalThis.fetch(...args),
    fetchMediaViaWebRtcImpl = fetchMediaViaWebRtc,
    now = () => Date.now(),
    documentRef = typeof document !== 'undefined' ? document : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    locationRef = typeof location !== 'undefined' ? location : null,
  } = deps;

  let activeFileExportCtx = null;
  let cachedPdfExporterMod = null;
  let pdfExporterLoadPromise = null;
  const activeDownloads = new Map(); // dlKey -> DownloadTask
  const readyShareEntries = new Map(); // dlKey -> { dlKey, file, fileName, size, mimeType }

  const isEnLang = () => String(getLangPref?.() || '').toLowerCase() === 'en';

  function prewarmMarkdownPdfExporter() {
    if (cachedPdfExporterMod) return Promise.resolve(cachedPdfExporterMod);
    if (!pdfExporterLoadPromise) {
      pdfExporterLoadPromise = import('../utils/markdownPdfExport.js')
        .then(mod => {
          cachedPdfExporterMod = mod;
          return mod;
        })
        .catch(err => {
          pdfExporterLoadPromise = null;
          throw err;
        });
    }
    return pdfExporterLoadPromise;
  }

  function resolvePreviewDownloadUrl(hostId, preview, mt = '', fallbackCwd = '', fallbackAgentId = '') {
    if (!preview) return '';
    if (preview.streamUrl) {
      return appendMediaAuth(`${preview.streamUrl}${preview.streamUrl.includes('?') ? '&' : '?'}download=1`, mt);
    }
    if (!isDemoMode && hostId && preview.relPath) {
      return buildFastStreamUrl(hostId, preview.relPath, {
        cwd: preview._retryContext?.cwd || fallbackCwd || getFileProjectCwd() || '',
        agentId: preview.agentId || preview._retryContext?.agentId || fallbackAgentId || '',
        download: true,
        mediaTicket: mt,
      });
    }
    return '';
  }

  function buildHeaderExportBtnHtml(hostId, preview, kind, dlUrl, mt, inDrawer) {
    if (!preview || kind === 'error' || kind === 'none') return '';
    // Video previews already render a dedicated bottom Save/Share button that transforms in-place
    // into the download progress bar & Tap-2 CTA, so omit the duplicate top-right download icon.
    if (kind === 'video') return '';
    if (kind === 'text') {
      const label = inDrawer ? '' : '<span>导出/保存</span>';
      const titleText = isMarkdownFileName(preview.name || preview.relPath || '')
        ? '导出、分享或复制 Markdown 文档'
        : '保存、分享或复制文件';
      return `<button type="button" class="icon-pill-btn file-export-trigger-btn${inDrawer ? ' is-compact-icon' : ''}" title="${esc(titleText)}" aria-label="${esc(titleText)}" onclick="openFileExportSheet('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">${EXPORT_TRAY_ICON_SVG}${label}</button>`;
    }
    const effectiveDl = dlUrl || (kind === 'image' ? imagePreviewSrc(preview, mt) : '');
    if (!effectiveDl) return '';
    const dlKey = buildMediaDownloadKey(effectiveDl);
    const knownBytes = Number(preview.size) > 0 ? Number(preview.size) : 0;
    const label = inDrawer ? '' : '<span>保存</span>';
    return `<button type="button" class="icon-pill-btn file-export-trigger-btn${inDrawer ? ' is-compact-icon' : ''}" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${knownBytes}" title="保存或分享原文件" aria-label="保存或分享原文件" onclick="downloadPreviewMedia('${escJsStr(effectiveDl)}', '${escJsStr(preview.name || 'download')}', this)">${EXPORT_TRAY_ICON_SVG}${label}</button>`;
  }

  function formatCompactBytesShort(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '⏳';
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)}G`;
    if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))}M`;
    if (n >= 1024) return `${Math.round(n / 1024)}K`;
    return `${n}B`;
  }

  function findDomElsByAttr(root, selector, attrName, matchValue) {
    if (!root || typeof root.querySelectorAll !== 'function' || !matchValue) return [];
    const out = [];
    try {
      const nodes = root.querySelectorAll(selector);
      for (const el of nodes) {
        if (el?.getAttribute?.(attrName) === matchValue) {
          out.push(el);
        }
      }
    } catch { }
    return out;
  }

  function collectDownloadTriggerBtns(dlKey, extraBtns = null) {
    const set = new Set();
    if (extraBtns) {
      for (const b of extraBtns) {
        if (b) set.add(b);
      }
    }
    if (dlKey && documentRef) {
      for (const b of findDomElsByAttr(documentRef, '[data-dsh-dl-key]', 'data-dsh-dl-key', dlKey)) {
        set.add(b);
      }
    }
    return [...set];
  }

  function collectOrCreateProgressSlots(dlKey, triggerBtns = []) {
    if (!dlKey || !documentRef) return [];
    const slots = findDomElsByAttr(documentRef, '[data-dsh-download-slot]', 'data-dsh-download-slot', dlKey);
    if (slots.length > 0) return slots;
    // Fallback: if triggered from a dynamic button inside `.file-preview-body` without a preset slot,
    // lazily create one inside that preview body so progress is always visible.
    for (const btn of triggerBtns) {
      const siblingBody = btn?.closest?.('.file-preview-header-bar')?.nextElementSibling;
      const host = btn?.closest?.('.file-preview-audio-card, .file-preview-body')
        || (siblingBody?.classList?.contains?.('file-preview-body') ? siblingBody : null);
      if (host && typeof documentRef.createElement === 'function') {
        const existing = findDomElsByAttr(host, '[data-dsh-download-slot]', 'data-dsh-download-slot', dlKey);
        if (existing.length > 0) return existing;
        const slot = documentRef.createElement('div');
        slot.className = 'media-download-progress-slot';
        slot.setAttribute('data-dsh-download-slot', dlKey);
        host.appendChild(slot);
        return [slot];
      }
    }
    return [];
  }

  function renderProgressSlot(slot, state) {
    if (!slot) return;
    if (!state || state.phase === 'idle') {
      slot.innerHTML = '';
      if (slot.dataset) {
        slot.dataset.renderPhase = '';
        slot.dataset.active = '0';
      }
      slot.classList?.remove?.('is-visible');
      return;
    }

    const en = isEnLang();
    const dlKey = state.dlKey || '';
    const phase = state.phase;
    if (slot.dataset) slot.dataset.active = '1';
    slot.classList?.add?.('is-visible');

    if (phase === 'active') {
      const hasTotal = state.totalBytes > 0;
      const pct = hasTotal ? Math.max(0, Math.min(99, Math.round((state.received / state.totalBytes) * 100))) : 0;
      const isPreparing = state.received <= 0;
      const routeTag = state.transport === 'p2p'
        ? (en ? '⚡ Direct P2P' : '⚡ P2P 直连')
        : '';
      const titleText = isPreparing
        ? (en ? 'Preparing download…' : '正在连接并准备下载…')
        : state.transport === 'p2p'
          ? (en ? 'Direct downloading' : '正在直连下载')
          : (en ? 'Downloading original' : '正在下载原文件');
      const pctText = hasTotal
        ? `${pct}%`
        : (state.received > 0 ? formatBytes(state.received) : '…');
      const metaParts = [];
      if (hasTotal) {
        metaParts.push(`${formatBytes(state.received)} / ${formatBytes(state.totalBytes)}`);
      } else if (state.received > 0) {
        metaParts.push(en ? `Downloaded ${formatBytes(state.received)}` : `已下载 ${formatBytes(state.received)}`);
      }
      if (state.speedBps > 1024) {
        metaParts.push(`${formatBytes(state.speedBps)}/s`);
      }
      if (state.etaSec > 0) {
        const etaLabel = formatDownloadEta(state.etaSec, en);
        if (etaLabel) metaParts.push(etaLabel);
      }
      if (routeTag) metaParts.push(routeTag);
      const metaText = metaParts.join(' · ') || (en ? 'Connecting to computer…' : '正在与电脑建立传输通道…');

      if (slot.dataset?.renderPhase !== 'active') {
        slot.innerHTML = `
          <div class="media-download-progress-card is-active" role="status" aria-live="polite">
            <div class="mdlp-head">
              <div class="mdlp-title-wrap">
                <span class="mdlp-title"></span>
                <span class="mdlp-pct"></span>
              </div>
              <button type="button" class="mdlp-cancel-btn" onclick="cancelPreviewMediaDownload('${escJsStr(dlKey)}')">${en ? 'Cancel' : '取消'}</button>
            </div>
            <div class="mdlp-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
              <div class="mdlp-fill"></div>
            </div>
            <div class="mdlp-meta"></div>
          </div>
        `;
        if (slot.dataset) slot.dataset.renderPhase = 'active';
      }
      const titleEl = slot.querySelector?.('.mdlp-title');
      const pctEl = slot.querySelector?.('.mdlp-pct');
      const trackEl = slot.querySelector?.('.mdlp-track');
      const fillEl = slot.querySelector?.('.mdlp-fill');
      const metaEl = slot.querySelector?.('.mdlp-meta');
      if (titleEl) titleEl.textContent = titleText;
      if (pctEl) pctEl.textContent = pctText;
      if (trackEl) trackEl.setAttribute('aria-valuenow', String(pct));
      if (fillEl) {
        fillEl.classList?.toggle?.('is-indeterminate', !hasTotal || isPreparing);
        fillEl.style.width = hasTotal ? `${Math.max(isPreparing ? 4 : 2, pct)}%` : '35%';
      }
      if (metaEl) metaEl.textContent = metaText;
      return;
    }

    if (phase === 'ready') {
      const sizeStr = state.size > 0 ? ` (${formatBytes(state.size)})` : '';
      const heading = en ? `Download ready${sizeStr}` : `下载完成${sizeStr}`;
      const ctaText = en ? '📲 Tap to Save / Share' : '📲 点此保存到相册 / 文件';
      if (slot.dataset?.renderPhase !== 'ready') {
        slot.innerHTML = `
          <div class="media-download-progress-card is-ready" role="status" aria-live="polite">
            <div class="mdlp-head">
              <div class="mdlp-title-wrap">
                <span class="mdlp-title">✅ ${esc(heading)}</span>
                <span class="mdlp-pct is-done">100%</span>
              </div>
              <button type="button" class="mdlp-dismiss-btn" aria-label="${en ? 'Dismiss' : '关闭'}" onclick="dismissReadyMediaShare('${escJsStr(dlKey)}')">✕</button>
            </div>
            <div class="mdlp-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
              <div class="mdlp-fill is-done" style="width:100%;"></div>
            </div>
            <button type="button" class="mdlp-ready-cta" onclick="triggerReadyMediaShare('${escJsStr(dlKey)}', this)">${esc(ctaText)}</button>
          </div>
        `;
        if (slot.dataset) slot.dataset.renderPhase = 'ready';
      }
      return;
    }

    if (phase === 'done') {
      const sizeStr = state.size > 0 ? ` · ${formatBytes(state.size)}` : '';
      const label = en ? `Download complete${sizeStr}` : `下载完成${sizeStr}`;
      if (slot.dataset?.renderPhase !== 'done') {
        slot.innerHTML = `
          <div class="media-download-progress-card is-done" role="status" aria-live="polite">
            <div class="mdlp-head">
              <div class="mdlp-title-wrap">
                <span class="mdlp-title">✅ ${esc(label)}</span>
                <span class="mdlp-pct is-done">100%</span>
              </div>
            </div>
            <div class="mdlp-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
              <div class="mdlp-fill is-done" style="width:100%;"></div>
            </div>
          </div>
        `;
        if (slot.dataset) slot.dataset.renderPhase = 'done';
      }
    }
  }

  function applyBtnDownloadState(btnEl, state) {
    if (!btnEl) return;
    const en = isEnLang();
    if (!state || state.phase === 'idle' || state.phase === 'done') {
      btnEl.classList?.remove?.('is-downloading', 'is-ready-share');
      if (!btnEl.__readyShareFile) {
        restoreExportBtn(btnEl);
      }
      return;
    }

    if (state.phase === 'ready') {
      if (state.file) btnEl.__readyShareFile = state.file;
      btnEl.classList?.remove?.('is-downloading');
      btnEl.classList?.add?.('is-ready-share');
      markExportBtnReadyForSecondTap(btnEl, state.file || btnEl.__readyShareFile);
      return;
    }

    if (state.phase === 'active') {
      if (btnEl.__origHtml === undefined) {
        btnEl.__origHtml = btnEl.innerHTML;
      }
      btnEl.dataset.downloading = '1';
      btnEl.classList?.remove?.('is-ready-share');
      btnEl.classList?.add?.('is-downloading');
      const hasTotal = state.totalBytes > 0;
      const pct = hasTotal ? Math.max(0, Math.min(99, Math.round((state.received / state.totalBytes) * 100))) : 0;
      const isActionCard = btnEl.classList?.contains?.('file-export-action-btn');
      const isCompact = btnEl.classList?.contains?.('is-compact-icon');
      const longLabel = hasTotal
        ? (state.transport === 'p2p'
          ? (en ? `⚡ Direct ${pct}%…` : `⚡ 直连 ${pct}%…`)
          : (en ? `⏳ Downloading ${pct}%…` : `⏳ 拉取中 ${pct}%…`))
        : state.received > 0
          ? (state.transport === 'p2p'
            ? (en ? `⚡ Direct ${formatBytes(state.received)}…` : `⚡ 已直连拉取 ${formatBytes(state.received)}…`)
            : (en ? `⏳ Downloaded ${formatBytes(state.received)}…` : `⏳ 已拉取 ${formatBytes(state.received)}…`))
          : (en ? '⏳ Preparing…' : '⏳ 准备中…');

      if (isActionCard) {
        btnEl.disabled = true;
        const titleEl = btnEl.querySelector?.('.file-export-action-title');
        if (titleEl) {
          if (titleEl.__origTitle === undefined) titleEl.__origTitle = titleEl.textContent || '';
          titleEl.textContent = longLabel;
        }
        return;
      }
      if (isCompact) {
        // Keep compact header pill single-line & crisp on 390px iPhone while showing live %!
        btnEl.disabled = false;
        btnEl.textContent = hasTotal
          ? (state.received > 0 ? `${pct}%` : '0%')
          : formatCompactBytesShort(state.received);
        btnEl.setAttribute?.('aria-label', longLabel);
        return;
      }
      btnEl.disabled = false;
      btnEl.textContent = longLabel;
    }
  }

  function syncDownloadKeyUi(dlKey, { force = false } = {}) {
    if (!dlKey) return;
    const task = activeDownloads.get(dlKey) || null;
    const ready = !task ? (readyShareEntries.get(dlKey) || null) : null;
    const t = now();
    if (task && !force && task.lastRenderAt > 0 && t - task.lastRenderAt < 80) {
      return;
    }
    if (task) task.lastRenderAt = t;

    const triggerBtns = collectDownloadTriggerBtns(dlKey, task?.triggerBtns || null);
    const slots = collectOrCreateProgressSlots(dlKey, triggerBtns);
    const hasVisibleSlot = slots.length > 0;
    const uiState = task
      ? {
          dlKey,
          phase: task.phase,
          received: task.received,
          totalBytes: task.totalBytes,
          speedBps: task.speedBps,
          etaSec: task.etaSec,
          transport: task.transport,
          size: task.size || task.totalBytes || task.received,
        }
      : ready
        ? {
            dlKey,
            phase: 'ready',
            file: ready.file,
            fileName: ready.fileName,
            size: ready.size,
          }
        : { dlKey, phase: 'idle' };

    const hideInlinePillForSlot = hasVisibleSlot && (uiState.phase === 'active' || uiState.phase === 'ready' || uiState.phase === 'done');
    for (const btn of triggerBtns) {
      applyBtnDownloadState(btn, uiState);
      if (btn?.classList?.contains?.('media-toolbar-pill')) {
        btn.classList?.toggle?.('is-hidden-by-progress-slot', hideInlinePillForSlot);
      }
    }
    for (const slot of slots) {
      renderProgressSlot(slot, uiState);
    }
  }

  function syncDownloadProgressInContainer(container = null) {
    const root = container || documentRef;
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const keys = new Set();
    try {
      for (const el of root.querySelectorAll('[data-dsh-download-slot]')) {
        const k = el?.getAttribute?.('data-dsh-download-slot');
        if (k) keys.add(k);
      }
      for (const el of root.querySelectorAll('[data-dsh-dl-key]')) {
        const k = el?.getAttribute?.('data-dsh-dl-key');
        if (k) keys.add(k);
      }
    } catch { }
    for (const k of keys) {
      if (activeDownloads.has(k) || readyShareEntries.has(k)) {
        syncDownloadKeyUi(k, { force: true });
      }
    }
  }

  function cancelPreviewMediaDownload(dlKey = '') {
    const key = String(dlKey || '').trim();
    const task = activeDownloads.get(key);
    if (!task) return false;
    task.cancelled = true;
    try { task.abortController?.abort?.(); } catch { }
    return true;
  }

  function dismissReadyMediaShare(dlKey = '') {
    const key = String(dlKey || '').trim();
    const ready = readyShareEntries.get(key);
    readyShareEntries.delete(key);
    const btns = collectDownloadTriggerBtns(key);
    for (const b of btns) {
      if (b && b.__readyShareFile) delete b.__readyShareFile;
    }
    syncDownloadKeyUi(key, { force: true });
    return Boolean(ready);
  }

  async function triggerReadyMediaShare(dlKey = '', btnEl = null) {
    const key = String(dlKey || '').trim();
    const ready = readyShareEntries.get(key);
    if (!ready?.file) return false;
    const targetBtn = btnEl || collectDownloadTriggerBtns(key)[0] || null;
    if (navigatorRef && typeof navigatorRef.share === 'function') {
      try {
        await navigatorRef.share({ files: [ready.file], title: ready.fileName });
        dismissReadyMediaShare(key);
        return true;
      } catch (err) {
        if (err?.name === 'AbortError') {
          dismissReadyMediaShare(key);
          return true;
        }
      }
    }
    // Fallback to direct anchor save if native share fails on tap #2
    const saved = await shareOrSaveBlob(ready.file, ready.fileName, {
      mimeType: ready.mimeType || ready.file.type,
      btnEl: targetBtn,
    });
    if (saved) dismissReadyMediaShare(key);
    return saved;
  }

  function setExportBtnBusy(btnEl, busyText) {
    if (!btnEl) return;
    if (btnEl.__origHtml === undefined) {
      btnEl.__origHtml = btnEl.innerHTML;
    }
    btnEl.dataset.downloading = '1';
    btnEl.disabled = true;
    const isActionCard = btnEl.classList.contains('file-export-action-btn');
    if (isActionCard) {
      const titleEl = btnEl.querySelector('.file-export-action-title');
      if (titleEl) {
        if (titleEl.__origTitle === undefined) titleEl.__origTitle = titleEl.textContent || '';
        titleEl.textContent = busyText;
      }
      return;
    }
    if (btnEl.classList.contains('is-compact-icon')) {
      btnEl.textContent = '⏳';
      return;
    }
    btnEl.textContent = busyText;
  }

  function restoreExportBtn(btnEl) {
    if (!btnEl) return;
    btnEl.dataset.downloading = '0';
    btnEl.disabled = false;
    btnEl.classList?.remove?.('is-downloading', 'is-ready-share');
    const isActionCard = btnEl.classList.contains('file-export-action-btn');
    if (isActionCard) {
      const titleEl = btnEl.querySelector('.file-export-action-title');
      if (titleEl && titleEl.__origTitle !== undefined) {
        titleEl.textContent = titleEl.__origTitle;
      }
      return;
    }
    if (btnEl.__origHtml !== undefined) {
      btnEl.innerHTML = btnEl.__origHtml;
    }
  }

  function markExportBtnReadyForSecondTap(btnEl, readyFile) {
    if (!btnEl) return;
    btnEl.__readyShareFile = readyFile;
    btnEl.dataset.downloading = '0';
    btnEl.disabled = false;
    const isActionCard = btnEl.classList.contains('file-export-action-btn');
    if (isActionCard) {
      const titleEl = btnEl.querySelector('.file-export-action-title');
      if (titleEl) {
        if (titleEl.__origTitle === undefined) titleEl.__origTitle = titleEl.textContent || '';
        titleEl.textContent = '📲 已就绪 · 再点存入文件/分享';
      }
      return;
    }
    btnEl.textContent = btnEl.classList.contains('is-compact-icon')
      ? '📲'
      : '📲 已缓存 · 再点存入相册/文件';
  }

  async function tryInvokeCachedShareFile(btnEl, safeName) {
    if (!btnEl?.__readyShareFile || !navigatorRef || typeof navigatorRef.share !== 'function') {
      return false;
    }
    const cachedFile = btnEl.__readyShareFile;
    try {
      await navigatorRef.share({ files: [cachedFile], title: safeName });
      delete btnEl.__readyShareFile;
      restoreExportBtn(btnEl);
      return true;
    } catch (err) {
      if (err?.name === 'AbortError') return true;
      return false;
    }
  }

  // 统一文件导出核心：移动端优先系统原生分享/存文件面板（自动兼容 iOS MIME 校验），桌面端直接触发浏览器原文件下载
  async function shareOrSaveBlob(blob, fileName = 'download', { mimeType = '', btnEl = null, successToast = '', downloadKey = '' } = {}) {
    if (!blob) return false;
    const safeName = String(fileName || 'download').split('/').filter(Boolean).pop() || 'download';
    const rawMime = String(mimeType || blob.type || guessExportMimeByName(safeName)).split(';')[0].trim() || 'application/octet-stream';
    const finalMime = rawMime === 'application/octet-stream' ? guessExportMimeByName(safeName) : rawMime;
    const typedBlob = blob.type === finalMime ? blob : new Blob([blob], { type: finalMime });

    const ua = navigatorRef ? (navigatorRef.userAgent || '') : '';
    const preferNativeShare =
      isIosDevice() || isStandaloneApp() || /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

    if (
      preferNativeShare &&
      typeof File === 'function' &&
      navigatorRef &&
      typeof navigatorRef.canShare === 'function' &&
      typeof navigatorRef.share === 'function'
    ) {
      let shareFile = new File([typedBlob], safeName, { type: finalMime });
      let canShareFile = false;
      try {
        canShareFile = navigatorRef.canShare({ files: [shareFile] });
      } catch {
        canShareFile = false;
      }
      // 部分 iOS Safari 版本对 text/markdown、application/json 等扩展 MIME 的 canShare 返回 false；
      // 保留原始后缀名（如 .md / .json）并回退为 text/plain 即可正常拉起原生分享与「存储到文件」
      if (!canShareFile && finalMime !== 'text/plain' && isTextLikeMime(finalMime)) {
        const plainFile = new File([typedBlob], safeName, { type: 'text/plain' });
        try {
          if (navigatorRef.canShare({ files: [plainFile] })) {
            shareFile = plainFile;
            canShareFile = true;
          }
        } catch { }
      }
      if (canShareFile) {
        try {
          await navigatorRef.share({ files: [shareFile], title: safeName });
          restoreExportBtn(btnEl);
          return true;
        } catch (shareErr) {
          if (shareErr?.name === 'AbortError') {
            restoreExportBtn(btnEl);
            return true;
          }
          if (shareErr?.name === 'NotAllowedError' && (btnEl || downloadKey)) {
            if (btnEl) markExportBtnReadyForSecondTap(btnEl, shareFile);
            if (downloadKey) {
              readyShareEntries.set(downloadKey, {
                dlKey: downloadKey,
                file: shareFile,
                fileName: safeName,
                size: typedBlob.size,
                mimeType: finalMime,
              });
            }
            showToast(
              isEnLang()
                ? '📲 Downloaded! Tap the button again to save or share'
                : '📲 文件已拉取完成，再点一次按钮即可存入相册或文件'
            );
            return false;
          }
        }
      }
    }

    if (/MicroMessenger/i.test(ua)) {
      showToast('💡 微信内置浏览器限制直接存盘，可点右上角 ⋯ 在系统浏览器打开保存');
      return false;
    }

    if (!documentRef) return false;
    const blobUrl = URL.createObjectURL(typedBlob);
    const anchor = documentRef.createElement('a');
    anchor.href = blobUrl;
    anchor.download = safeName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    documentRef.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    showToast(successToast || `✅ 已开始保存 ${safeName}`);
    return true;
  }

  // 原地异步拉取并弹出系统原生分享/保存面板，彻底避免 <a download> 在 iOS 主屏幕 PWA 跳进无返回键的死胡同页
  async function downloadPreviewMedia(dlUrl, fileName = 'download', btnEl = null) {
    if (!dlUrl) return;
    const safeName = String(fileName || 'download').split('/').filter(Boolean).pop() || 'download';
    const dlKey = buildMediaDownloadKey(dlUrl);

    if (await tryInvokeCachedShareFile(btnEl, safeName)) {
      if (dlKey) dismissReadyMediaShare(dlKey);
      return;
    }

    // Cross-button Tap #2 fast path: e.g. user started download from top icon, then tapped bottom Save pill
    if (dlKey && readyShareEntries.has(dlKey)) {
      const ok = await triggerReadyMediaShare(dlKey, btnEl);
      if (ok) return;
    }

    // 0ms synchronous cache hit for PDF / Word / PPT / original images / non-video files already loaded
    // by preview OR by another Save button — runs BEFORE wakeLock/network so iOS opens native Share on tap #1!
    const sharedCacheKey = buildFileBlobCacheKey(dlUrl);
    if (sharedCacheKey) {
      const cached = getCachedFileBlob(sharedCacheKey);
      if (cached?.blob) {
        const guessedMime = guessExportMimeByName(safeName);
        const effectiveMime =
          cached.mime && cached.mime !== 'application/octet-stream'
            ? cached.mime
            : guessedMime;
        await shareOrSaveBlob(cached.blob, safeName, { mimeType: effectiveMime, btnEl, downloadKey: dlKey });
        if (dlKey && readyShareEntries.has(dlKey)) syncDownloadKeyUi(dlKey, { force: true });
        return;
      }
    }

    // Deduplicate concurrent clicks across top header icon & bottom Save pill for the same file
    if (dlKey && activeDownloads.has(dlKey)) {
      const existing = activeDownloads.get(dlKey);
      if (existing.phase === 'done') {
        if (existing.hideTimer) clearTimeout(existing.hideTimer);
        activeDownloads.delete(dlKey);
      } else {
        if (btnEl) existing.triggerBtns.add(btnEl);
        syncDownloadKeyUi(dlKey, { force: true });
        const pct = existing.totalBytes > 0
          ? Math.min(99, Math.round((existing.received / existing.totalBytes) * 100))
          : 0;
        const msg = existing.totalBytes > 0
          ? (isEnLang() ? `⏳ Already downloading (${pct}%)…` : `⏳ 正在下载中（${pct}%），请稍候…`)
          : (isEnLang() ? '⏳ Download already in progress…' : '⏳ 正在下载中，请稍候…');
        showToast(msg);
        return;
      }
    }

    if (btnEl?.dataset?.downloading === '1') return;

    const abortController = typeof AbortController === 'function' ? new AbortController() : null;
    const hintedBytes = Number(btnEl?.dataset?.dlBytes || 0) || 0;
    const startTs = now();
    const task = {
      dlKey,
      fileName: safeName,
      phase: 'active',
      received: 0,
      totalBytes: hintedBytes,
      speedBps: 0,
      etaSec: 0,
      transport: 'http',
      size: hintedBytes,
      startedAt: startTs,
      lastSampleAt: startTs,
      lastSampleBytes: 0,
      lastRenderAt: 0,
      cancelled: false,
      abortController,
      triggerBtns: new Set(btnEl ? [btnEl] : []),
    };

    if (dlKey) {
      activeDownloads.set(dlKey, task);
      syncDownloadKeyUi(dlKey, { force: true });
    } else {
      setExportBtnBusy(btnEl, isEnLang() ? '⏳ Preparing…' : '⏳ 准备中…');
    }

    let wakeLockSentinel = null;
    try {
      if (navigatorRef && navigatorRef.wakeLock?.request) {
        wakeLockSentinel = await navigatorRef.wakeLock.request('screen').catch(() => null);
      }
    } catch { }

    const recordProgress = (received, totalBytes = 0, { transport = '', force = false } = {}) => {
      if (task.cancelled) return;
      if (transport) task.transport = transport;
      const cleanReceived = Math.max(0, Number(received) || 0);
      const cleanTotal = Number(totalBytes) > 0 ? Number(totalBytes) : task.totalBytes;
      task.received = cleanReceived;
      if (cleanTotal > 0) task.totalBytes = cleanTotal;

      const t = now();
      const dtMs = t - task.lastSampleAt;
      if (dtMs >= 250) {
        const dBytes = Math.max(0, cleanReceived - task.lastSampleBytes);
        const instantBps = (dBytes * 1000) / dtMs;
        task.speedBps = task.speedBps > 0
          ? (task.speedBps * 0.72 + instantBps * 0.28)
          : instantBps;
        task.lastSampleAt = t;
        task.lastSampleBytes = cleanReceived;
      }
      const elapsedMs = t - task.startedAt;
      if (task.totalBytes > cleanReceived && elapsedMs >= 1000 && task.speedBps >= 8 * 1024) {
        task.etaSec = Math.ceil((task.totalBytes - cleanReceived) / task.speedBps);
      } else if (task.totalBytes > 0 && cleanReceived >= task.totalBytes) {
        task.etaSec = 0;
      }

      if (dlKey) {
        syncDownloadKeyUi(dlKey, { force });
      } else if (btnEl) {
        const text = task.totalBytes > 0
          ? `⏳ 拉取中 ${Math.min(99, Math.round((cleanReceived / task.totalBytes) * 100))}%…`
          : `⏳ 已拉取 ${formatBytes(cleanReceived)}…`;
        if (btnEl.classList.contains('file-export-action-btn')) {
          const titleEl = btnEl.querySelector('.file-export-action-title');
          if (titleEl) titleEl.textContent = text;
        } else if (!btnEl.classList.contains('is-compact-icon')) {
          btnEl.textContent = text;
        }
      }
    };

    const isAborted = () => Boolean(task.cancelled || abortController?.signal?.aborted);
    const throwIfAborted = () => {
      if (isAborted()) {
        const err = new Error('Download cancelled');
        err.name = 'AbortError';
        throw err;
      }
    };

    let completedNormally = false;
    try {
      throwIfAborted();
      const token = getToken();
      const freshMt = getHubState()?.mediaTicket || '';
      let effectiveDlUrl = String(dlUrl || '');
      const isDataUrl = effectiveDlUrl.startsWith('data:');
      if (!isDataUrl && freshMt && effectiveDlUrl.includes('/fs/stream')) {
        try {
          const u = new URL(effectiveDlUrl, locationRef ? locationRef.origin : 'http://localhost');
          u.searchParams.set('mt', freshMt);
          effectiveDlUrl = `${u.pathname}?${u.searchParams.toString()}`;
        } catch { }
      }

      let blob = null;
      let mimeType = guessExportMimeByName(safeName);

      // Pause any active preview <video> when starting an explicit original download so
      // background HLS segment fetches (e.g. 13-20 MiB raw .ts chunks) do not compete with
      // the download for the host's 2 concurrent fs-tunnel upload slots.
      if (documentRef && typeof documentRef.querySelectorAll === 'function' && /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i.test(safeName)) {
        try {
          for (const vid of documentRef.querySelectorAll('video.file-preview-video')) {
            if (vid && !vid.paused) vid.pause();
          }
        } catch { }
      }

      // Non-video original files (PDF / Word / PPT / images / docs / archives):
      // Share & coalesce the exact same single canonical GET as preview (no duplicate download,
      // hits both client in-flight coalescer AND Hub RAM cache + browser HTTP cache).
      if (sharedCacheKey && !isDataUrl) {
        const canonicalUrl = buildCanonicalStreamFetchUrl(effectiveDlUrl);
        const baseAuthHeaders = token ? { authorization: `Bearer ${token}` } : {};
        const sharedOut = await fetchOrJoinCachedFileBlob(canonicalUrl, {
          fetchImpl,
          headers: baseAuthHeaders,
          signal: abortController?.signal || null,
          knownSize: task.totalBytes,
          onProgress: (received, totalBytes) => {
            recordProgress(received, totalBytes, { transport: 'http' });
          },
        });
        if (sharedOut?.blob) {
          blob = sharedOut.blob;
          const outMime = String(sharedOut.mime || '').split(';')[0].trim();
          if (outMime && outMime !== 'application/octet-stream') {
            mimeType = outMime;
          }
        }
      }

      throwIfAborted();
      const streamDesc = !blob && !isDataUrl ? parseStreamUrlDescriptor(effectiveDlUrl) : null;
      let resumedPrefixChunks = null;
      let resumedReceived = 0;
      let resumedTotal = 0;
      if (streamDesc) {
        const p2pOut = await fetchMediaViaWebRtcImpl(effectiveDlUrl, {
          token,
          mediaTicket: freshMt || streamDesc.mt,
          download: true,
          fastPreview: false,
          raw: true,
          transcode: false,
          connectTimeoutMs: 1500,
          stallTimeoutMs: 15_000,
          allowPartial: true,
          signal: abortController?.signal || null,
          onProgress: ({ received, totalBytes }) => {
            recordProgress(received, totalBytes, { transport: 'p2p' });
          },
        });
        throwIfAborted();
        if (p2pOut?.ok && p2pOut.blob) {
          blob = p2pOut.blob;
          const p2pMime = (p2pOut.mime || '').split(';')[0].trim();
          if (p2pMime && p2pMime !== 'application/octet-stream') {
            mimeType = p2pMime;
          }
        } else if (
          p2pOut?.partial &&
          Array.isArray(p2pOut.chunks) &&
          p2pOut.chunks.length > 0 &&
          Number(p2pOut.received) > 0 &&
          Number(p2pOut.totalBytes) > Number(p2pOut.received)
        ) {
          // Seamless P2P -> HTTP byte-offset resume! Preserve all contiguous ordered bytes already
          // received over WebRTC DataChannel (e.g. 80% / 47 MB) and fetch ONLY the remaining tail!
          resumedPrefixChunks = p2pOut.chunks;
          resumedReceived = Number(p2pOut.received);
          resumedTotal = Number(p2pOut.totalBytes);
          const p2pMime = (p2pOut.mime || '').split(';')[0].trim();
          if (p2pMime && p2pMime !== 'application/octet-stream') {
            mimeType = p2pMime;
          }
          task.transport = 'http';
          task.speedBps = 0;
          task.etaSec = 0;
          task.lastSampleAt = now();
          task.lastSampleBytes = resumedReceived;
          recordProgress(resumedReceived, resumedTotal, { transport: 'http', force: true });
        } else if (task.transport === 'p2p') {
          // Reset progress only if P2P failed before yielding a valid resumable byte prefix
          task.transport = 'http';
          task.received = 0;
          task.speedBps = 0;
          task.etaSec = 0;
          task.lastSampleAt = now();
          task.lastSampleBytes = 0;
        }
      }

      if (!blob) {
        throwIfAborted();
        const baseAuthHeaders = token ? { authorization: `Bearer ${token}` } : {};
        const DOWNLOAD_SLICE_BYTES = 2 * 1024 * 1024;
        const parseContentRangeInfo = headerVal => {
          const m = /bytes\s+(\d+)-(\d+)\/(\d+)/i.exec(String(headerVal || '').trim());
          if (!m) return null;
          return { start: Number(m[1]), end: Number(m[2]), total: Number(m[3]) };
        };
        const SLICE_STALL_TIMEOUT_MS = 28_000;
        const fetchSliceBytesWithRetry = async (extraHeaders = {}, onDelta = null, onHeaders = null) => {
          let lastErr = null;
          for (let attempt = 0; attempt < 4; attempt += 1) {
            throwIfAborted();
            let attemptAdded = 0;
            const attemptCtrl = typeof AbortController === 'function' ? new AbortController() : null;
            let timedOut = false;
            let stallTimer = null;
            const armStallTimer = () => {
              if (!attemptCtrl) return;
              if (stallTimer) clearTimeout(stallTimer);
              stallTimer = setTimeout(() => {
                timedOut = true;
                try { attemptCtrl.abort(); } catch { }
              }, SLICE_STALL_TIMEOUT_MS);
              stallTimer.unref?.();
            };
            const onOuterAbort = () => {
              try { attemptCtrl?.abort(); } catch { }
            };
            if (abortController?.signal && attemptCtrl) {
              if (abortController.signal.aborted) {
                attemptCtrl.abort();
              } else {
                abortController.signal.addEventListener('abort', onOuterAbort, { once: true });
              }
            }
            try {
              armStallTimer();
              const reqInit = isDataUrl
                ? undefined
                : {
                    headers: { ...baseAuthHeaders, ...extraHeaders },
                    ...(attemptCtrl ? { signal: attemptCtrl.signal } : (abortController ? { signal: abortController.signal } : {})),
                  };
              const resp = isDataUrl
                ? await fetchImpl(effectiveDlUrl)
                : await fetchImpl(effectiveDlUrl, reqInit);
              throwIfAborted();
              if (!resp.ok) {
                throw new Error(`HTTP ${resp.status}`);
              }
              armStallTimer();
              onHeaders?.(resp);
              const chunks = [];
              if (resp.body && typeof resp.body.getReader === 'function') {
                const reader = resp.body.getReader();
                try {
                  while (true) {
                    throwIfAborted();
                    const { done, value } = await reader.read();
                    throwIfAborted();
                    if (done) break;
                    if (value) {
                      armStallTimer();
                      chunks.push(value);
                      attemptAdded += value.byteLength;
                      onDelta?.(value.byteLength);
                    }
                  }
                } catch (readErr) {
                  if (isAborted() || timedOut) {
                    try { await reader.cancel(); } catch { }
                  }
                  throw readErr;
                }
              } else {
                const u8 = new Uint8Array(await resp.arrayBuffer());
                throwIfAborted();
                chunks.push(u8);
                attemptAdded += u8.byteLength;
                onDelta?.(u8.byteLength);
              }
              return { resp, chunks };
            } catch (err) {
              if (attemptAdded > 0) onDelta?.(-attemptAdded);
              if (isAborted() || (!timedOut && err?.name === 'AbortError')) {
                const abortErr = new Error('Download cancelled');
                abortErr.name = 'AbortError';
                throw abortErr;
              }
              lastErr = timedOut ? new Error('下载分片超时，正在重试…') : err;
              if (attempt < 3) {
                await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
              }
            } finally {
              if (stallTimer) clearTimeout(stallTimer);
              if (abortController?.signal && attemptCtrl) {
                try { abortController.signal.removeEventListener('abort', onOuterAbort); } catch { }
              }
            }
          }
          throw lastErr || new Error('分片拉取失败');
        };

        let receivedBytes = resumedReceived;
        let knownTotalBytes = resumedTotal || task.totalBytes || 0;
        const firstSliceStart = resumedPrefixChunks ? resumedReceived : 0;
        const firstSliceEnd = resumedTotal > 0
          ? Math.min(resumedTotal - 1, firstSliceStart + DOWNLOAD_SLICE_BYTES - 1)
          : (DOWNLOAD_SLICE_BYTES - 1);
        const firstExtraHeaders = !isDataUrl && streamDesc
          ? { Range: `bytes=${firstSliceStart}-${firstSliceEnd}` }
          : {};
        const firstSlice = await fetchSliceBytesWithRetry(
          firstExtraHeaders,
          delta => {
            receivedBytes = Math.max(resumedReceived, receivedBytes + delta);
            recordProgress(receivedBytes, knownTotalBytes, { transport: 'http' });
          },
          resp => {
            // Read Content-Range / Content-Length immediately on response headers so the progress bar
            // starts moving smoothly on the very first chunk of slice #1 instead of waiting for 2 MiB!
            const earlyCr = resp.status === 206 ? parseContentRangeInfo(resp.headers?.get?.('content-range')) : null;
            if (
              resumedPrefixChunks &&
              (!earlyCr || earlyCr.start !== resumedReceived || (resumedTotal > 0 && earlyCr.total !== resumedTotal))
            ) {
              // Server ignored Range (e.g. returned 200 full body) — discard partial prefix before reading body
              resumedPrefixChunks = null;
              resumedReceived = 0;
              receivedBytes = 0;
              task.lastSampleBytes = 0;
              task.lastSampleAt = now();
            }
            const earlyTotal = earlyCr?.total || Number(resp.headers?.get?.('content-length') || 0);
            if (earlyTotal > 0) {
              knownTotalBytes = earlyTotal;
              recordProgress(receivedBytes, knownTotalBytes, { transport: 'http', force: true });
            }
          }
        );
        const firstResp = firstSlice.resp;
        const firstCr = firstResp.status === 206 ? parseContentRangeInfo(firstResp.headers?.get?.('content-range')) : null;
        // Guard against server ignoring Range header (status 200 full body) when resuming from P2P prefix
        const canConcatWithPrefix = Boolean(
          resumedPrefixChunks &&
          firstCr &&
          firstCr.start === resumedReceived &&
          firstCr.total === resumedTotal
        );
        if (resumedPrefixChunks && !canConcatWithPrefix) {
          resumedPrefixChunks = null;
          resumedReceived = 0;
        }
        knownTotalBytes = firstCr?.total || Number(firstResp.headers?.get?.('content-length') || 0) || knownTotalBytes;
        const respMime = (firstResp.headers?.get?.('content-type') || '').split(';')[0].trim();
        if (respMime && respMime !== 'application/octet-stream') {
          mimeType = respMime;
        }
        recordProgress(receivedBytes, knownTotalBytes, { transport: 'http', force: true });

        if (firstCr && firstCr.end + 1 < firstCr.total) {
          const ranges = [];
          for (let s = firstCr.end + 1; s < firstCr.total; s += DOWNLOAD_SLICE_BYTES) {
            const e = Math.min(firstCr.total - 1, s + DOWNLOAD_SLICE_BYTES - 1);
            ranges.push({ start: s, end: e });
          }
          const orderedPartChunks = new Array(ranges.length + 1);
          orderedPartChunks[0] = firstSlice.chunks;
          let nextIdx = 0;
          // Align concurrency to host's maxConcurrentFsUploads (= 2) so slice #3 never sits queued burning its timeout
          const workerCount = Math.min(2, ranges.length);
          const workers = Array.from({ length: workerCount }, async () => {
            while (nextIdx < ranges.length) {
              throwIfAborted();
              const myIdx = nextIdx++;
              const { start, end } = ranges[myIdx];
              const partOut = await fetchSliceBytesWithRetry(
                { Range: `bytes=${start}-${end}` },
                delta => {
                  receivedBytes = Math.max(resumedReceived, receivedBytes + delta);
                  recordProgress(receivedBytes, knownTotalBytes, { transport: 'http' });
                }
              );
              orderedPartChunks[myIdx + 1] = partOut.chunks;
            }
          });
          await Promise.all(workers);
          const flatChunks = canConcatWithPrefix ? [...resumedPrefixChunks] : [];
          for (const group of orderedPartChunks) {
            if (Array.isArray(group)) flatChunks.push(...group);
          }
          blob = new Blob(flatChunks, { type: mimeType });
        } else {
          const finalChunks = canConcatWithPrefix
            ? [...resumedPrefixChunks, ...firstSlice.chunks]
            : firstSlice.chunks;
          blob = new Blob(finalChunks, { type: mimeType });
        }
      }

      throwIfAborted();
      if (blob) {
        task.size = blob.size || task.totalBytes || task.received;
        recordProgress(task.size, task.size, { force: true });
      }
      const savedDirectly = await shareOrSaveBlob(blob, safeName, {
        mimeType,
        btnEl,
        downloadKey: dlKey,
      });
      completedNormally = Boolean(savedDirectly);
    } catch (err) {
      if (isAborted() || err?.name === 'AbortError') {
        showToast(isEnLang() ? 'Download cancelled' : '已取消下载');
      } else {
        showToast('❌ 保存失败：' + ((err && err.message) || String(err)));
      }
    } finally {
      if (wakeLockSentinel) {
        try { await wakeLockSentinel.release(); } catch { }
      }
      if (dlKey) {
        if (completedNormally && !readyShareEntries.has(dlKey) && documentRef) {
          // Briefly show a satisfying 100% done state on the progress bar before fading out cleanly
          task.phase = 'done';
          syncDownloadKeyUi(dlKey, { force: true });
          const doneTaskRef = task;
          const hideTimer = setTimeout(() => {
            if (activeDownloads.get(dlKey) === doneTaskRef) {
              activeDownloads.delete(dlKey);
              syncDownloadKeyUi(dlKey, { force: true });
            }
          }, 1600);
          doneTaskRef.hideTimer = hideTimer;
          if (typeof hideTimer?.unref === 'function') hideTimer.unref();
        } else {
          if (activeDownloads.get(dlKey) === task) {
            activeDownloads.delete(dlKey);
          }
          syncDownloadKeyUi(dlKey, { force: true });
        }
      } else if (btnEl && !btnEl.__readyShareFile) {
        restoreExportBtn(btnEl);
      }
    }
  }

  function resolveActiveExportPreview(hostId, inDrawer) {
    return getPinnedPreviewTarget(hostId, inDrawer);
  }

  async function resolveFullExportText(ctx) {
    if (!ctx?.preview) return '';
    if (hasCompleteMemoryText(ctx.preview)) {
      return ctx.preview.content;
    }
    if (ctx.dlUrl) {
      try {
        const token = getToken();
        const resp = await fetchImpl(ctx.dlUrl, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
        if (resp.ok) {
          return await resp.text();
        }
      } catch { }
    }
    return String(ctx.preview.content || '');
  }

  async function downloadFullscreenHtmlPreview(btnEl = null) {
    const activeHtmlOverlay = getActiveHtmlOverlay();
    if (!activeHtmlOverlay) return;
    const safeName = String(activeHtmlOverlay.title || activeHtmlOverlay.relPath || 'page.html')
      .split('/')
      .filter(Boolean)
      .pop() || 'page.html';
    const finalName = /\.html?$/i.test(safeName) ? safeName : `${safeName}.html`;
    const rawHtml = String(activeHtmlOverlay.rawHtml || '');
    if (rawHtml) {
      const blob = new Blob([rawHtml], { type: 'text/html;charset=utf-8' });
      await shareOrSaveBlob(blob, finalName, { mimeType: 'text/html', btnEl });
      return;
    }
    const mt = getHubState()?.mediaTicket || '';
    if (activeHtmlOverlay.hostId && activeHtmlOverlay.relPath) {
      const dlUrl = buildFastStreamUrl(activeHtmlOverlay.hostId, activeHtmlOverlay.relPath, {
        cwd: activeHtmlOverlay.cwd || '',
        agentId: activeHtmlOverlay.agentId || '',
        download: true,
        mediaTicket: mt,
      });
      await downloadPreviewMedia(dlUrl, finalName, btnEl);
    }
  }

  function openFileExportSheet(hostId, inDrawer = false) {
    const preview = resolveActiveExportPreview(hostId, inDrawer);
    if (!preview) {
      showToast('当前没有可导出的文件');
      return;
    }
    const found = findSessionGlobal(getActiveSessionId());
    const mt = getHubState()?.mediaTicket || '';
    const safeName = String(preview.name || preview.relPath || 'file.txt').split('/').filter(Boolean).pop() || 'file.txt';
    const kind = previewKind(preview);
    const isMd = kind === 'text' && isMarkdownFileName(safeName);
    const dlUrl = resolvePreviewDownloadUrl(
      hostId,
      preview,
      mt,
      found?.session?.cwd || getFileProjectCwd() || '',
      preview.agentId || found?.session?.id || ''
    );
    activeFileExportCtx = {
      hostId,
      inDrawer: Boolean(inDrawer),
      preview,
      safeName,
      relPath: preview.relPath || safeName,
      kind,
      isMarkdown: isMd,
      dlUrl,
      htmlExportName: buildExportHtmlFileName(safeName),
      pdfExportName: buildExportPdfFileName(safeName),
    };
    if (isMd) {
      void prewarmMarkdownPdfExporter().catch(() => {});
    }

    const titleEl = documentRef?.getElementById?.('fileExportSheetTitle');
    const bodyEl = documentRef?.getElementById?.('fileExportSheetBody');
    if (titleEl) {
      titleEl.textContent = isMd ? '📄 导出与分享文档' : '⤓ 导出与分享文件';
    }
    const typeLabel = describeFileKindLabel(safeName, kind);
    const sizeBytes = Number(preview.size) > 0
      ? Number(preview.size)
      : (typeof preview.content === 'string' ? new Blob([preview.content]).size : 0);
    const metaParts = [typeLabel, sizeBytes > 0 ? formatBytes(sizeBytes) : ''].filter(Boolean);
    const truncatedNotice = preview.truncated
      ? `<div class="file-export-meta-note">ℹ️ 当前预览仅展示前 256 KB，导出或保存原文件时将自动拉取完整内容</div>`
      : '';

    const mdActionsHtml = `
      <button type="button" class="file-export-action-btn is-primary" onclick="exportCurrentFileOriginal(this)">
        <span class="file-export-action-ico">📄</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">保存 / 分享原文件</span>
          <span class="file-export-action-sub">存入手机「文件」/ 发微信、飞书、AirDrop / 导入 Obsidian（电脑端直接下载）</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
      <button type="button" class="file-export-action-btn" onclick="exportCurrentMarkdownHtml(this)">
        <span class="file-export-action-ico">🌐</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">导出排版版 HTML</span>
          <span class="file-export-action-sub">生成带清爽排版、表格与代码块样式的独立 .html，发朋友点开即看</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
      <button type="button" class="file-export-action-btn" onclick="copyCurrentFileText('raw', this)">
        <span class="file-export-action-ico">📋</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">复制 Markdown 原文</span>
          <span class="file-export-action-sub">保留标题、代码块、引用与列表原始语法</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
      <button type="button" class="file-export-action-btn" onclick="copyCurrentFileText('plain', this)">
        <span class="file-export-action-ico">📝</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">复制纯文本（去格式）</span>
          <span class="file-export-action-sub">自动清理 #、** 等符号，适合直接贴进微信、备忘录、小红书</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
      <button type="button" class="file-export-action-btn" onclick="printCurrentMarkdownToPdf(this)">
        <span class="file-export-action-ico">📕</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">导出 / 保存 PDF</span>
          <span class="file-export-action-sub">生成排版版 .pdf 文档（含配图），可存手机「文件」/ 发微信 / 打印</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
    `;

    const genericTextActionsHtml = `
      <button type="button" class="file-export-action-btn is-primary" onclick="exportCurrentFileOriginal(this)">
        <span class="file-export-action-ico">📄</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">保存 / 分享原文件</span>
          <span class="file-export-action-sub">存入手机「文件」/ 发微信、飞书、AirDrop（电脑端直接下载）</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
      <button type="button" class="file-export-action-btn" onclick="copyCurrentFileText('raw', this)">
        <span class="file-export-action-ico">📋</span>
        <span class="file-export-action-copy">
          <span class="file-export-action-title">复制完整内容</span>
          <span class="file-export-action-sub">一键将文件全文复制到系统剪贴板</span>
        </span>
        <span class="file-export-action-arrow">›</span>
      </button>
    `;

    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="file-export-meta-card">
          <div class="file-export-meta-name">${esc(safeName)}</div>
          <div class="file-export-meta-sub">${esc(metaParts.join(' · '))}${activeFileExportCtx.relPath && activeFileExportCtx.relPath !== safeName ? ` · ${esc(activeFileExportCtx.relPath)}` : ''}</div>
          ${truncatedNotice}
        </div>
        <div class="file-export-actions-list">
          ${isMd ? mdActionsHtml : genericTextActionsHtml}
        </div>
      `;
    }
    openSheet('fileExportSheet');
  }

  async function exportCurrentFileOriginal(btnEl = null) {
    const ctx = activeFileExportCtx;
    if (!ctx?.preview) return;
    const safeName = ctx.safeName || 'file.txt';
    if (await tryInvokeCachedShareFile(btnEl, safeName)) {
      closeSheet('fileExportSheet');
      return;
    }
    if (ctx.kind === 'text' && hasCompleteMemoryText(ctx.preview)) {
      const mimeType = guessExportMimeByName(safeName);
      const blob = new Blob([ctx.preview.content], {
        type: isTextLikeMime(mimeType) ? `${mimeType};charset=utf-8` : mimeType,
      });
      const ok = await shareOrSaveBlob(blob, safeName, { mimeType, btnEl });
      if (ok) closeSheet('fileExportSheet');
      return;
    }
    if (!ctx.dlUrl) {
      showToast('暂未获取到文件下载地址，请重新打开文件再试');
      return;
    }
    await downloadPreviewMedia(ctx.dlUrl, safeName, btnEl);
    if (!btnEl?.__readyShareFile) {
      closeSheet('fileExportSheet');
    }
  }

  async function exportCurrentMarkdownHtml(btnEl = null) {
    const ctx = activeFileExportCtx;
    if (!ctx?.preview) return;
    const htmlName = ctx.htmlExportName || buildExportHtmlFileName(ctx.safeName);
    if (await tryInvokeCachedShareFile(btnEl, htmlName)) {
      closeSheet('fileExportSheet');
      return;
    }
    if (btnEl?.dataset?.downloading === '1') return;
    const needsFetch = !hasCompleteMemoryText(ctx.preview);
    if (needsFetch) setExportBtnBusy(btnEl, '⏳ 正在拉取完整文档…');
    try {
      const fullText = needsFetch ? await resolveFullExportText(ctx) : ctx.preview.content;
      const renderedBody = formatAssistantText(fullText || '');
      const standaloneHtml = buildStandaloneMarkdownHtml({
        title: ctx.safeName,
        renderedBodyHtml: renderedBody,
        sourcePath: ctx.relPath,
      });
      const blob = new Blob([standaloneHtml], { type: 'text/html;charset=utf-8' });
      const ok = await shareOrSaveBlob(blob, htmlName, {
        mimeType: 'text/html',
        btnEl,
        successToast: `🌐 已导出排版版 HTML (${htmlName})`,
      });
      if (ok) closeSheet('fileExportSheet');
    } catch (err) {
      showToast('❌ 导出 HTML 失败：' + ((err && err.message) || String(err)));
    } finally {
      if (btnEl && !btnEl.__readyShareFile) {
        restoreExportBtn(btnEl);
      }
    }
  }

  async function copyCurrentFileText(mode = 'raw', btnEl = null) {
    const ctx = activeFileExportCtx;
    if (!ctx?.preview) return;
    if (btnEl?.dataset?.downloading === '1') return;
    const needsFetch = !hasCompleteMemoryText(ctx.preview);
    if (needsFetch) setExportBtnBusy(btnEl, '⏳ 正在拉取完整内容…');
    try {
      const rawText = needsFetch ? await resolveFullExportText(ctx) : ctx.preview.content;
      const targetText = mode === 'plain' ? stripMarkdownToPlainText(rawText) : String(rawText || '');
      if (!targetText) {
        showToast('文件内容为空');
        return;
      }
      const ok = await copyText(targetText, {
        successMessage: mode === 'plain' ? '📝 已复制纯文本（已去格式）' : '📋 已复制完整内容',
        title: mode === 'plain' ? '📝 复制纯文本' : `📋 复制 ${ctx.safeName}`,
      });
      if (ok) closeSheet('fileExportSheet');
    } catch (err) {
      showToast('❌ 复制失败：' + ((err && err.message) || String(err)));
    } finally {
      restoreExportBtn(btnEl);
    }
  }

  async function printCurrentMarkdownToPdf(btnEl = null) {
    const ctx = activeFileExportCtx;
    if (!ctx?.preview) return;
    const pdfName = ctx.pdfExportName || buildExportPdfFileName(ctx.safeName);

    // 0ms Tap #2 fast path when a previous async PDF generation armed the iOS Share File
    if (await tryInvokeCachedShareFile(btnEl, pdfName)) {
      closeSheet('fileExportSheet');
      return;
    }

    const ua = navigatorRef ? (navigatorRef.userAgent || '') : '';
    if (/MicroMessenger/i.test(ua)) {
      showToast('💡 微信内置浏览器限制直接存盘，可点右上角 ⋯ 在系统浏览器打开保存 PDF');
      return;
    }
    if (btnEl?.dataset?.downloading === '1') return;

    const winRef = typeof window !== 'undefined' ? window : null;
    const needsFetch = !hasCompleteMemoryText(ctx.preview);

    // True zero-await synchronous fast path: when the lazy PDF engine is already pre-warmed,
    // full text is in memory, and all embedded images are already decoded in the preview DOM,
    // build the PDF synchronously so iOS Standalone PWA opens the native Share Sheet on Tap #1!
    if (cachedPdfExporterMod && !needsFetch && documentRef) {
      try {
        const collected = cachedPdfExporterMod.collectPreviewMarkdownImages(ctx.preview.content || '', {
          documentRef,
          inDrawer: ctx.inDrawer,
          windowRef: winRef,
        });
        if (collected.allReadySync) {
          const { pdfBytes, pageCount } = cachedPdfExporterMod.renderMarkdownToPdfBytesSync({
            markdown: ctx.preview.content || '',
            blocks: collected.blocks,
            title: ctx.safeName,
            sourcePath: ctx.relPath,
            imageMap: collected.loadedMap,
            documentRef,
          });
          const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
          const ok = await shareOrSaveBlob(pdfBlob, pdfName, {
            mimeType: 'application/pdf',
            btnEl,
            successToast: `📕 已导出 PDF (${pdfName} · 共 ${pageCount} 页)`,
          });
          if (ok) closeSheet('fileExportSheet');
          return;
        }
      } catch {
        // Fall through to full async path with progress & error reporting
      }
    }

    const updateCardStatus = text => {
      if (!btnEl) return;
      const titleEl = btnEl.querySelector?.('.file-export-action-title');
      if (titleEl) titleEl.textContent = text;
    };

    setExportBtnBusy(btnEl, needsFetch ? '⏳ 正在拉取完整文档…' : '⏳ 正在生成 PDF…');
    try {
      const pdfMod = await prewarmMarkdownPdfExporter();
      const fullText = needsFetch ? await resolveFullExportText(ctx) : ctx.preview.content;
      const collected = pdfMod.collectPreviewMarkdownImages(fullText || '', {
        documentRef,
        inDrawer: ctx.inDrawer,
        windowRef: winRef,
      });

      if (collected.pendingUrls.size > 0) {
        const totalImgs = collected.pendingUrls.size;
        updateCardStatus(`⏳ 加载配图 0/${totalImgs}…`);
        await pdfMod.preloadPendingMarkdownImages(collected.pendingUrls, collected.loadedMap, {
          onProgress: (done, total) => {
            updateCardStatus(`⏳ 加载配图 ${done}/${total}…`);
          },
        });
      }

      updateCardStatus('⏳ 正在排版 PDF…');
      const { pdfBytes, pageCount } = pdfMod.renderMarkdownToPdfBytesSync({
        markdown: fullText || '',
        blocks: collected.blocks,
        title: ctx.safeName,
        sourcePath: ctx.relPath,
        imageMap: collected.loadedMap,
        documentRef,
      });

      const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      const ok = await shareOrSaveBlob(pdfBlob, pdfName, {
        mimeType: 'application/pdf',
        btnEl,
        successToast: `📕 已导出 PDF (${pdfName} · 共 ${pageCount} 页)`,
      });
      if (ok) {
        closeSheet('fileExportSheet');
      }
    } catch (err) {
      showToast('❌ 导出 PDF 失败：' + ((err && err.message) || String(err)));
    } finally {
      if (btnEl && !btnEl.__readyShareFile) {
        restoreExportBtn(btnEl);
      }
    }
  }

  return {
    getActiveFileExportCtx: () => activeFileExportCtx,
    buildMediaDownloadKey,
    resolvePreviewDownloadUrl,
    buildHeaderExportBtnHtml,
    setExportBtnBusy,
    restoreExportBtn,
    markExportBtnReadyForSecondTap,
    tryInvokeCachedShareFile,
    shareOrSaveBlob,
    downloadPreviewMedia,
    cancelPreviewMediaDownload,
    triggerReadyMediaShare,
    dismissReadyMediaShare,
    syncDownloadProgressInContainer,
    resolveActiveExportPreview,
    hasCompleteMemoryText,
    resolveFullExportText,
    downloadFullscreenHtmlPreview,
    openFileExportSheet,
    exportCurrentFileOriginal,
    exportCurrentMarkdownHtml,
    copyCurrentFileText,
    printCurrentMarkdownToPdf,
  };
}
