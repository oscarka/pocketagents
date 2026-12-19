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
    documentRef = typeof document !== 'undefined' ? document : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    locationRef = typeof location !== 'undefined' ? location : null,
  } = deps;

  let activeFileExportCtx = null;
  let cachedPdfExporterMod = null;
  let pdfExporterLoadPromise = null;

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
    if (kind === 'text') {
      const label = inDrawer ? '' : '<span>导出/保存</span>';
      const titleText = isMarkdownFileName(preview.name || preview.relPath || '')
        ? '导出、分享或复制 Markdown 文档'
        : '保存、分享或复制文件';
      return `<button type="button" class="icon-pill-btn file-export-trigger-btn${inDrawer ? ' is-compact-icon' : ''}" title="${esc(titleText)}" aria-label="${esc(titleText)}" onclick="openFileExportSheet('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">${EXPORT_TRAY_ICON_SVG}${label}</button>`;
    }
    const effectiveDl = dlUrl || (kind === 'image' ? imagePreviewSrc(preview, mt) : '');
    if (!effectiveDl) return '';
    const label = inDrawer ? '' : '<span>保存</span>';
    return `<button type="button" class="icon-pill-btn file-export-trigger-btn${inDrawer ? ' is-compact-icon' : ''}" title="保存或分享原文件" aria-label="保存或分享原文件" onclick="downloadPreviewMedia('${escJsStr(effectiveDl)}', '${escJsStr(preview.name || 'download')}', this)">${EXPORT_TRAY_ICON_SVG}${label}</button>`;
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
  async function shareOrSaveBlob(blob, fileName = 'download', { mimeType = '', btnEl = null, successToast = '' } = {}) {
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
          if (shareErr?.name === 'NotAllowedError' && btnEl) {
            markExportBtnReadyForSecondTap(btnEl, shareFile);
            showToast('📲 文件已拉取完成，再点一次按钮即可存入相册或文件');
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

    if (await tryInvokeCachedShareFile(btnEl, safeName)) {
      return;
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
        await shareOrSaveBlob(cached.blob, safeName, { mimeType: effectiveMime, btnEl });
        return;
      }
    }

    if (btnEl?.dataset?.downloading === '1') return;
    setExportBtnBusy(btnEl, '⏳ 准备中…');

    let wakeLockSentinel = null;
    try {
      if (navigatorRef && navigatorRef.wakeLock?.request) {
        wakeLockSentinel = await navigatorRef.wakeLock.request('screen').catch(() => null);
      }
    } catch { }

    const updateProgressText = text => {
      if (!btnEl) return;
      if (btnEl.classList.contains('file-export-action-btn')) {
        const titleEl = btnEl.querySelector('.file-export-action-title');
        if (titleEl) titleEl.textContent = text;
        return;
      }
      if (!btnEl.classList.contains('is-compact-icon')) {
        btnEl.textContent = text;
      }
    };

    try {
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

      // Non-video original files (PDF / Word / PPT / images / docs / archives):
      // Share & coalesce the exact same single canonical GET as preview (no duplicate download,
      // hits both client in-flight coalescer AND Hub RAM cache + browser HTTP cache).
      if (sharedCacheKey && !isDataUrl) {
        const canonicalUrl = buildCanonicalStreamFetchUrl(effectiveDlUrl);
        const baseAuthHeaders = token ? { authorization: `Bearer ${token}` } : {};
        const sharedOut = await fetchOrJoinCachedFileBlob(canonicalUrl, {
          fetchImpl,
          headers: baseAuthHeaders,
          onProgress: (received, totalBytes) => {
            if (totalBytes > 0) {
              const pct = Math.min(99, Math.round((received / totalBytes) * 100));
              updateProgressText(`⏳ 拉取中 ${pct}%…`);
            } else if (received > 0) {
              updateProgressText(`⏳ 已拉取 ${formatBytes(received)}…`);
            }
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

      const streamDesc = !blob && !isDataUrl ? parseStreamUrlDescriptor(effectiveDlUrl) : null;
      if (streamDesc) {
        const p2pOut = await fetchMediaViaWebRtc(effectiveDlUrl, {
          token,
          mediaTicket: freshMt || streamDesc.mt,
          download: true,
          fastPreview: false,
          raw: true,
          transcode: false,
          connectTimeoutMs: 1500,
          onProgress: ({ received, totalBytes }) => {
            if (totalBytes > 0) {
              const pct = Math.min(99, Math.round((received / totalBytes) * 100));
              updateProgressText(`⚡ 直连拉取 ${pct}%…`);
            } else if (received > 0) {
              updateProgressText(`⚡ 已直连拉取 ${formatBytes(received)}…`);
            }
          },
        });
        if (p2pOut?.ok && p2pOut.blob) {
          blob = p2pOut.blob;
          const p2pMime = (p2pOut.mime || '').split(';')[0].trim();
          if (p2pMime && p2pMime !== 'application/octet-stream') {
            mimeType = p2pMime;
          }
        }
      }

      if (!blob) {
        const baseAuthHeaders = token ? { authorization: `Bearer ${token}` } : {};
        const DOWNLOAD_SLICE_BYTES = 2 * 1024 * 1024;
        const parseContentRangeInfo = headerVal => {
          const m = /bytes\s+(\d+)-(\d+)\/(\d+)/i.exec(String(headerVal || '').trim());
          if (!m) return null;
          return { start: Number(m[1]), end: Number(m[2]), total: Number(m[3]) };
        };
        const updateBtnProgress = (received, totalBytes) => {
          if (totalBytes > 0) {
            const pct = Math.min(99, Math.round((received / totalBytes) * 100));
            updateProgressText(`⏳ 拉取中 ${pct}%…`);
          } else {
            updateProgressText(`⏳ 已拉取 ${formatBytes(received)}…`);
          }
        };
        const fetchSliceBytesWithRetry = async (extraHeaders = {}, onDelta = null) => {
          let lastErr = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            let attemptAdded = 0;
            try {
              const resp = isDataUrl
                ? await fetchImpl(effectiveDlUrl)
                : await fetchImpl(effectiveDlUrl, { headers: { ...baseAuthHeaders, ...extraHeaders } });
              if (!resp.ok) {
                throw new Error(`HTTP ${resp.status}`);
              }
              const chunks = [];
              if (resp.body && typeof resp.body.getReader === 'function') {
                const reader = resp.body.getReader();
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (value) {
                    chunks.push(value);
                    attemptAdded += value.byteLength;
                    onDelta?.(value.byteLength);
                  }
                }
              } else {
                const u8 = new Uint8Array(await resp.arrayBuffer());
                chunks.push(u8);
                attemptAdded += u8.byteLength;
                onDelta?.(u8.byteLength);
              }
              return { resp, chunks };
            } catch (err) {
              if (attemptAdded > 0) onDelta?.(-attemptAdded);
              lastErr = err;
              if (attempt < 2) {
                await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
              }
            }
          }
          throw lastErr || new Error('分片拉取失败');
        };

        let receivedBytes = 0;
        let knownTotalBytes = 0;
        const firstExtraHeaders = !isDataUrl && streamDesc ? { Range: `bytes=0-${DOWNLOAD_SLICE_BYTES - 1}` } : {};
        const firstSlice = await fetchSliceBytesWithRetry(firstExtraHeaders, delta => {
          receivedBytes = Math.max(0, receivedBytes + delta);
          updateBtnProgress(receivedBytes, knownTotalBytes);
        });
        const firstResp = firstSlice.resp;
        const firstCr = firstResp.status === 206 ? parseContentRangeInfo(firstResp.headers.get('content-range')) : null;
        knownTotalBytes = firstCr?.total || Number(firstResp.headers.get('content-length') || 0);
        const respMime = (firstResp.headers.get('content-type') || '').split(';')[0].trim();
        if (respMime && respMime !== 'application/octet-stream') {
          mimeType = respMime;
        }
        updateBtnProgress(receivedBytes, knownTotalBytes);

        if (firstCr && firstCr.end + 1 < firstCr.total) {
          const ranges = [];
          for (let s = firstCr.end + 1; s < firstCr.total; s += DOWNLOAD_SLICE_BYTES) {
            const e = Math.min(firstCr.total - 1, s + DOWNLOAD_SLICE_BYTES - 1);
            ranges.push({ start: s, end: e });
          }
          const orderedPartChunks = new Array(ranges.length + 1);
          orderedPartChunks[0] = firstSlice.chunks;
          let nextIdx = 0;
          const workerCount = Math.min(3, ranges.length);
          const workers = Array.from({ length: workerCount }, async () => {
            while (nextIdx < ranges.length) {
              const myIdx = nextIdx++;
              const { start, end } = ranges[myIdx];
              const partOut = await fetchSliceBytesWithRetry(
                { Range: `bytes=${start}-${end}` },
                delta => {
                  receivedBytes = Math.max(0, receivedBytes + delta);
                  updateBtnProgress(receivedBytes, knownTotalBytes);
                }
              );
              orderedPartChunks[myIdx + 1] = partOut.chunks;
            }
          });
          await Promise.all(workers);
          const flatChunks = [];
          for (const group of orderedPartChunks) {
            if (Array.isArray(group)) flatChunks.push(...group);
          }
          blob = new Blob(flatChunks, { type: mimeType });
        } else {
          blob = new Blob(firstSlice.chunks, { type: mimeType });
        }
      }

      await shareOrSaveBlob(blob, safeName, { mimeType, btnEl });
    } catch (err) {
      showToast('❌ 保存失败：' + ((err && err.message) || String(err)));
    } finally {
      if (wakeLockSentinel) {
        try { await wakeLockSentinel.release(); } catch { }
      }
      if (btnEl && !btnEl.__readyShareFile) {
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
    resolvePreviewDownloadUrl,
    buildHeaderExportBtnHtml,
    setExportBtnBusy,
    restoreExportBtn,
    markExportBtnReadyForSecondTap,
    tryInvokeCachedShareFile,
    shareOrSaveBlob,
    downloadPreviewMedia,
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
