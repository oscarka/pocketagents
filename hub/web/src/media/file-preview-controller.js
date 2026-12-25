// Unified file tree browser, in-chat changed-files drawer, image/audio/video/markdown/HTML preview,
// request sequencing guard, and polling-safe preview state preservation.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc, escJsStr, formatBytes } from '../utils/format.ts';
import { formatAssistantText } from '../utils/markdown.ts';
import {
  audioPreviewSrc,
  backupImagePreviewSrc,
  backupOfficePreviewSrc,
  backupPdfPreviewSrc,
  buildBreadcrumbSegments,
  buildFastStreamUrl,
  buildSandboxedHtmlSrcdoc,
  escapeSrcdocAttr,
  fileLoadingSpinnerHtml,
  imagePreviewSrc,
  isAntigravityGenerativeUiHtml,
  isAudioFileName,
  isDocxFileName,
  isHtmlFileName,
  isImageFileName,
  isLegacyDocFileName,
  isLegacyOfficeFileName,
  isOfficePreviewFileName,
  isPdfFileName,
  isPptxFileName,
  officePreviewSrc,
  pdfPreviewSrc,
  previewKind,
  videoHlsSrc,
  videoPreviewSrc,
} from '../utils/filePreview.ts';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';
import { evictCachedFileBlob, warmCachedFileBlobFromBrowserCache } from '../utils/fileBlobCache.js';
import { getHostProjects } from '../state/session-store.js';
import { teardownMediaElementsIn } from '../utils/hlsPlayer.js';
import { hydrateMermaidDiagramsIn } from '../utils/mermaidRenderer.js';
import { describeVideoPreviewStatus, resolveEffectiveVideoQuality } from './video-playback.js';
import { buildMediaDownloadKey } from './file-export-controller.js';

export const FILES_CARD_STATE_KEY = 'dsh_files_card_state_v1';

function buildNumberedSourceHtml(content) {
  const lines = String(content || '').split('\n');
  return lines.map((line, i) => {
    const displayLine = line.length > 4000
      ? line.replace(
        /(data:(?:image|font|audio|video)\/[a-z0-9.+-]+;base64,)[A-Za-z0-9+/=]{240,}/gi,
        (m, prefix) => `${prefix}...[已折叠 ${Math.max(1, Math.round((m.length - prefix.length) / 1024))} KB 内嵌资源，预览/复制/下载保留完整原文件]...`
      )
      : line;
    return `<div style="display:flex;gap:14px;"><span style="color:#64748b;user-select:none;width:28px;text-align:right;flex-shrink:0;">${i + 1}</span><span style="white-space:pre;">${esc(displayLine)}</span></div>`;
  }).join('');
}

function buildVideoQualityControlsHtml(hostId, videoMetaUi, inDrawer) {
  if (!videoMetaUi?.canHls) {
    return `<button type="button" class="media-toolbar-pill" onclick="switchVideoTranscodeMode('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">${esc(videoMetaUi?.toggleLabel || '🔄 播不出？转码兼容播放')}</button>`;
  }
  const activeQ = videoMetaUi.activeQuality || 'auto';
  const items = [
    { key: 'auto', label: '✨ 自动' },
    { key: '480p', label: '⚡ 480p' },
    { key: '720p', label: '📺 720p' },
    { key: 'raw', label: '🎞️ 原画' },
  ];
  return `<div class="video-quality-group" data-video-quality-controls="1" style="display:inline-flex;align-items:center;gap:4px;padding:3px;border-radius:999px;background:rgba(148,163,184,0.14);border:1px solid rgba(148,163,184,0.22);">
    ${items.map(it => {
      const active = activeQ === it.key;
      const activeStyle = active
        ? 'background:#2563eb;color:#ffffff;border-color:#3b82f6;font-weight:600;'
        : 'background:transparent;color:#cbd5e1;border-color:transparent;';
      return `<button type="button" class="media-toolbar-pill" data-vq-opt="${it.key}" aria-pressed="${active ? 'true' : 'false'}" style="padding:4px 9px;font-size:11.5px;${activeStyle}" onclick="setVideoQualityMode('${escJsStr(hostId)}', '${it.key}', ${inDrawer ? 'true' : 'false'})">${it.label}</button>`;
    }).join('')}
  </div>`;
}

export function sleepMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

const SUBDIR_DISCOVERY_SKIP = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  'venv',
  '.venv',
  'target',
  'vendor',
  'coverage',
]);

export function isHostAnsweredNotFound(status, data) {
  if (Number(status) !== 404 || !data || typeof data !== 'object' || data.ok !== false) {
    return false;
  }
  if (data.hostId) return true;
  const err = String(data.error || '').trim();
  return Boolean(err && !/^(?:not found|cannot\s+get\b)/i.test(err));
}

export function isRelativeWorkspacePath(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').trim();
  if (!clean) return false;
  if (clean.startsWith('/') || clean.startsWith('~') || /^[A-Za-z]:\//.test(clean)) return false;
  if (clean === '..' || clean.startsWith('../') || clean.includes('/../') || clean.endsWith('/..')) return false;
  return true;
}

export function collectSessionCandidateRelPaths(session, cwd, targetRelPath, maxCandidates = 8) {
  const cleanTarget = String(targetRelPath || '')
    .replace(/^file:\/\//i, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .trim();
  if (!isRelativeWorkspacePath(cleanTarget)) return [];

  const cleanCwd = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').trim();
  const seenPaths = [];
  const seenPathSet = new Set();

  const recordRawPath = raw => {
    let s = String(raw || '')
      .trim()
      .replace(/^[<("'`]+/, '')
      .replace(/[>)"'`,.;:!?）】，。；]+$/, '')
      .replace(/^file:\/\//i, '')
      .replace(/#L\d+(?:-L?\d+)?$/i, '')
      .replace(/\\/g, '/')
      .trim();
    if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return;
    const rel = toWorkspaceRelPath(cleanCwd, s).replace(/^\.\//, '').replace(/\/+/g, '/');
    if (!isRelativeWorkspacePath(rel) || !rel.includes('/')) return;
    if (seenPathSet.has(rel)) return;
    seenPathSet.add(rel);
    seenPaths.push(rel);
  };

  const scanText = text => {
    const src = String(text || '');
    if (!src) return;
    if (cleanCwd) {
      const escapedCwd = cleanCwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const absRe = new RegExp(`${escapedCwd}/[^\\s<>)"'\`\\]）】，。；]+`, 'g');
      let m;
      while ((m = absRe.exec(src)) !== null) {
        recordRawPath(m[0]);
      }
    }
    const relRe = /(?:^|[\s(`"'<\[（【])((?:\.\/)?[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-]+)+\.[A-Za-z0-9]{1,10})(?=$|[\s)`"'>\]）】，。；:#?])/g;
    let rm;
    while ((rm = relRe.exec(src)) !== null) {
      recordRawPath(rm[1]);
    }
  };

  if (session && typeof session === 'object') {
    if (Array.isArray(session.artifacts)) {
      for (const a of session.artifacts) {
        if (a?.path) recordRawPath(a.path);
      }
    }
    if (Array.isArray(session.changedFiles)) {
      for (const cf of session.changedFiles) {
        if (cf?.path) recordRawPath(cf.path);
        if (cf?.relPath) recordRawPath(cf.relPath);
      }
    }
    if (typeof session.lastOutput === 'string') {
      scanText(session.lastOutput);
    }
    if (Array.isArray(session.transcript)) {
      for (let i = session.transcript.length - 1; i >= 0; i -= 1) {
        const msg = session.transcript[i];
        if (!msg || typeof msg !== 'object') continue;
        if (typeof msg.text === 'string') scanText(msg.text);
        if (typeof msg.content === 'string') scanText(msg.content);
        if (Array.isArray(msg.artifacts)) {
          for (const a of msg.artifacts) {
            if (a?.path) recordRawPath(a.path);
          }
        }
        if (Array.isArray(msg.tools)) {
          for (const tl of msg.tools) {
            if (tl?.commandLine) scanText(tl.commandLine);
            if (tl?.summary) scanText(tl.summary);
          }
        }
      }
    }
  }

  const targetLower = cleanTarget.toLowerCase();
  const targetSegs = cleanTarget.split('/').filter(Boolean);
  const firstSeg = targetSegs.length > 1 ? targetSegs[0] : '';
  const firstSegNeedle = firstSeg ? `/${firstSeg.toLowerCase()}/` : '';

  const tier1ExactSuffix = [];
  const tier2PrefixInfer = [];
  const tier3RootPrefix = [];
  const added = new Set([cleanTarget]);

  const pushCandidate = (bucket, cand) => {
    const norm = String(cand || '').replace(/\/+/g, '/').replace(/^\.\//, '').trim();
    if (!isRelativeWorkspacePath(norm) || added.has(norm)) return;
    added.add(norm);
    bucket.push(norm);
  };

  for (const p of seenPaths) {
    const pLower = p.toLowerCase();
    if (pLower.endsWith('/' + targetLower)) {
      pushCandidate(tier1ExactSuffix, p);
      continue;
    }
    if (firstSegNeedle) {
      const idx = pLower.indexOf(firstSegNeedle);
      if (idx > 0) {
        const prefix = p.slice(0, idx);
        pushCandidate(tier2PrefixInfer, `${prefix}/${cleanTarget}`);
      }
    } else {
      const slashIdx = p.lastIndexOf('/');
      if (slashIdx > 0) {
        pushCandidate(tier2PrefixInfer, `${p.slice(0, slashIdx)}/${cleanTarget}`);
      }
    }
    const parts = p.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const topDir = parts[0];
      if (topDir && topDir.toLowerCase() !== firstSeg.toLowerCase() && !SUBDIR_DISCOVERY_SKIP.has(topDir.toLowerCase())) {
        pushCandidate(tier3RootPrefix, `${topDir}/${cleanTarget}`);
      }
    }
  }

  return [...tier1ExactSuffix, ...tier2PrefixInfer, ...tier3RootPrefix].slice(0, Math.max(1, maxCandidates));
}

export function toWorkspaceRelPath(cwd, rawPath) {
  let clean = String(rawPath || '').replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim();
  const cleanCwd = String(cwd || '').replace(/\/+$/, '').trim();
  if (cleanCwd && clean.startsWith(cleanCwd + '/')) {
    return clean.slice(cleanCwd.length + 1);
  }
  return clean;
}

export function resolveDocRelativePath(currentRelPath, rawTarget) {
  const cleanTarget = String(rawTarget || '')
    .replace(/^file:\/\//i, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .trim();
  if (!cleanTarget) return '';
  if (
    cleanTarget.startsWith('/') ||
    cleanTarget.startsWith('~') ||
    /^[A-Za-z]:[/\\]/.test(cleanTarget)
  ) {
    return cleanTarget;
  }
  const cleanCurrent = String(currentRelPath || '').replace(/\\/g, '/').trim();
  const slashIdx = cleanCurrent.lastIndexOf('/');
  if (slashIdx <= 0) return cleanTarget;
  const isExplicitRelative = cleanTarget.startsWith('./') || cleanTarget.startsWith('../');
  const isBareFilename = !cleanTarget.includes('/');
  if (!isExplicitRelative && !isBareFilename) {
    return cleanTarget;
  }
  const leadingSlash = cleanCurrent.startsWith('/') ? '/' : '';
  const baseParts = cleanCurrent.slice(0, slashIdx).split('/').filter(Boolean);
  const relParts = cleanTarget.replace(/\\/g, '/').split('/');
  const out = [...baseParts];
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0) out.pop();
    } else {
      out.push(part);
    }
  }
  return leadingSlash + out.join('/');
}

export function computeChangedFilesMeta(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) {
    return { totalAdd: 0, totalDel: 0, sig: '' };
  }
  let totalAdd = 0;
  let totalDel = 0;
  const names = [];
  for (const fc of changedFiles) {
    totalAdd += Number(fc?.added || 0);
    totalDel += Number(fc?.removed || 0);
    if (fc?.name) names.push(fc.name);
  }
  return {
    totalAdd,
    totalDel,
    sig: `${changedFiles.length}:${totalAdd}:${totalDel}:${names.slice(-3).join(',')}`,
  };
}

export function fileEntryIcon(entry) {
  if (entry?.isDirectory) return '📁';
  const name = String(entry?.name || entry?.relPath || '').toLowerCase();
  if (/\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/.test(name)) return '🎬';
  if (/\.(png|jpe?g|webp|gif|svg|bmp|ico|avif|heic|heif)$/.test(name)) return '🖼️';
  if (/\.pdf$/.test(name)) return '📕';
  if (/\.docx?$/.test(name)) return '📘';
  if (/\.pptx?$/.test(name)) return '📊';
  if (/\.(html?|xhtml)$/.test(name)) return '🌐';
  if (/\.(md|markdown|mdx)$/.test(name)) return '📋';
  return '📄';
}

export function buildPreviewPdfBodyHtml(preview, hostId, mt, dlUrl, inDrawer) {
  const pdfSrc = pdfPreviewSrc(preview, mt);
  const backupSrc = backupPdfPreviewSrc(preview, mt);
  const bodyMinHeight = inDrawer ? 'min-height:360px;' : 'min-height:calc(100% - 44px);';
  const sizeBadge = preview.size > 0 ? formatBytes(preview.size) : '准备中…';
  return `<div class="file-preview-body pdf-preview-body" data-dsh-pdf-viewer="1" data-pdf-src="${esc(pdfSrc)}" data-backup-src="${esc(backupSrc)}" data-pdf-bytes="${Number(preview.size || 0)}" style="${bodyMinHeight}">
        <div class="pdf-preview-toolbar">
          <div class="pdf-toolbar-group">
            <span class="pdf-page-indicator" data-pdf-page-indicator="1">📕 PDF</span>
            <span class="pdf-status-meta" data-pdf-status="1">${esc(sizeBadge)}</span>
          </div>
          <div class="pdf-toolbar-group">
            <button type="button" class="pdf-zoom-btn" data-pdf-zoom-out="1" aria-label="缩小">−</button>
            <span class="pdf-zoom-label" data-pdf-zoom-label="1">100%</span>
            <button type="button" class="pdf-zoom-btn" data-pdf-zoom-in="1" aria-label="放大">+</button>
            <button type="button" class="pdf-zoom-btn is-fit" data-pdf-zoom-fit="1">适配</button>
          </div>
        </div>
        <div class="pdf-loader-box" data-pdf-loader="1">
          <div class="file-loading-dot"></div>
          <div class="pdf-progress-track"><div class="pdf-progress-fill" data-pdf-progress-bar="1"></div></div>
          <div class="pdf-progress-text" data-pdf-progress-text="1">正在加载 PDF 文档…</div>
        </div>
        <div class="pdf-error-box" data-pdf-error="1" style="display:none;">
          <div style="font-size:30px;">📕</div>
          <div class="pdf-error-text" data-pdf-error-text="1">PDF 加载失败</div>
          <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;">
            <button type="button" class="media-toolbar-pill" onclick="retryFilePreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔄 重新加载</button>
            ${dlUrl ? `<button type="button" class="media-toolbar-pill" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'document.pdf')}', this)">⬇️ 保存/分享原文件</button>` : ''}
          </div>
        </div>
        <div class="pdf-pages-scroll" data-pdf-pages="1"></div>
      </div>`;
}

async function mountPreviewPdfViewer(container) {
  const pdfEl = container?.querySelector?.('[data-dsh-pdf-viewer="1"]');
  if (!pdfEl) return;
  try {
    const mod = await import('../utils/pdfViewer.js');
    if (typeof mod?.mountPdfPreviewElement === 'function') {
      await mod.mountPdfPreviewElement(pdfEl);
    }
  } catch (err) {
    const loaderEl = pdfEl.querySelector?.('[data-pdf-loader="1"]');
    const errEl = pdfEl.querySelector?.('[data-pdf-error="1"]');
    const errTxt = pdfEl.querySelector?.('[data-pdf-error-text="1"]');
    if (loaderEl) loaderEl.style.display = 'none';
    if (errEl) errEl.style.display = 'flex';
    if (errTxt) errTxt.textContent = `PDF 预览引擎加载失败：${err?.message || err}`;
  }
}

export function buildPreviewOfficeBodyHtml(preview, hostId, mt, dlUrl, inDrawer, officeKind) {
  const bodyMinHeight = 'min-height:calc(100% - 44px);';
  const fileName = preview?.name || preview?.relPath || (officeKind === 'pptx' ? 'presentation.pptx' : 'document.docx');
  if (officeKind === 'office_legacy') {
    const isOldDoc = isLegacyDocFileName(fileName) || /^application\/msword\b/i.test(String(preview?.mime || ''));
    const icon = isOldDoc ? '📘' : '📊';
    const label = isOldDoc ? '旧版 Word (.doc)' : '旧版 PPT (.ppt)';
    const modernExt = isOldDoc ? '.docx' : '.pptx';
    const sizeText = preview?.size > 0 ? `（${formatBytes(preview.size)}）` : '';
    return `<div class="file-preview-body" style="padding:32px 18px;background:#0f172a;color:#cbd5e1;${bodyMinHeight}display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;">
          <div style="font-size:36px;">${icon}</div>
          <div style="font-size:14.5px;font-weight:600;color:#f1f5f9;">${esc(fileName)}</div>
          <div style="font-size:12.5px;color:#94a3b8;max-width:340px;line-height:1.6;">
            ${esc(label)}${esc(sizeText)}属于 Office 97–2003 二进制旧格式，暂不支持浏览器端直接解析。建议在电脑上另存为 <code>${modernExt}</code>，或直接下载原文件用本机应用打开。
          </div>
          ${dlUrl ? `<button type="button" class="media-toolbar-pill" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(fileName)}', this)">⬇️ 保存/分享原文件</button>` : ''}
        </div>`;
  }

  const isPptx = officeKind === 'pptx';
  const officeSrc = officePreviewSrc(preview, mt);
  const backupSrc = backupOfficePreviewSrc(preview, mt);
  const sizeBadge = preview?.size > 0 ? formatBytes(preview.size) : '准备中…';
  const icon = isPptx ? '📊' : '📘';
  const badgeText = isPptx ? '📊 PPT' : '📘 Word';
  const loadingText = isPptx ? '正在加载 PPT 演示文稿…' : '正在加载 Word 文档…';
  const errFallbackTitle = isPptx ? 'PPT 加载失败' : 'Word 加载失败';
  const modeDefaultLabel = isPptx ? '🎞️ 翻页' : '📄 原版';

  return `<div class="file-preview-body office-preview-body office-type-${isPptx ? 'pptx' : 'docx'}" data-dsh-office-viewer="1" data-office-type="${isPptx ? 'pptx' : 'docx'}" data-office-src="${esc(officeSrc)}" data-backup-src="${esc(backupSrc)}" data-office-bytes="${Number(preview?.size || 0)}" style="${bodyMinHeight}">
        <div class="pdf-preview-toolbar office-preview-toolbar">
          <div class="pdf-toolbar-group">
            <span class="pdf-page-indicator office-page-indicator is-${isPptx ? 'pptx' : 'docx'}" data-office-indicator="1">${badgeText}</span>
            <span class="pdf-status-meta" data-office-status="1">${esc(sizeBadge)}</span>
          </div>
          <div class="pdf-toolbar-group">
            <button type="button" class="pdf-zoom-btn is-fit" data-office-mode-toggle="1" style="display:none;">${modeDefaultLabel}</button>
            <button type="button" class="pdf-zoom-btn" data-office-zoom-out="1" aria-label="缩小">−</button>
            <span class="pdf-zoom-label" data-office-zoom-label="1">100%</span>
            <button type="button" class="pdf-zoom-btn" data-office-zoom-in="1" aria-label="放大">+</button>
            <button type="button" class="pdf-zoom-btn is-fit" data-office-zoom-fit="1">适配</button>
          </div>
        </div>
        <div class="pdf-loader-box" data-office-loader="1">
          <div class="file-loading-dot"></div>
          <div class="pdf-progress-track"><div class="pdf-progress-fill office-progress-fill is-${isPptx ? 'pptx' : 'docx'}" data-office-progress-bar="1"></div></div>
          <div class="pdf-progress-text" data-office-progress-text="1">${loadingText}</div>
        </div>
        <div class="pdf-error-box" data-office-error="1" style="display:none;">
          <div style="font-size:30px;">${icon}</div>
          <div class="pdf-error-text" data-office-error-text="1">${errFallbackTitle}</div>
          <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;">
            <button type="button" class="media-toolbar-pill" onclick="retryFilePreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔄 重新加载</button>
            ${dlUrl ? `<button type="button" class="media-toolbar-pill" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(fileName)}', this)">⬇️ 保存/分享原文件</button>` : ''}
          </div>
        </div>
        <div class="office-stage-scroll" data-office-stage="1"></div>
      </div>`;
}

async function mountPreviewOfficeViewer(container) {
  const officeEl = container?.querySelector?.('[data-dsh-office-viewer="1"]');
  if (!officeEl) return;
  try {
    const mod = await import('../utils/officeViewer.js');
    if (typeof mod?.mountOfficePreviewElement === 'function') {
      await mod.mountOfficePreviewElement(officeEl);
    }
  } catch (err) {
    const loaderEl = officeEl.querySelector?.('[data-office-loader="1"]');
    const errEl = officeEl.querySelector?.('[data-office-error="1"]');
    const errTxt = officeEl.querySelector?.('[data-office-error-text="1"]');
    if (loaderEl) loaderEl.style.display = 'none';
    if (errEl) errEl.style.display = 'flex';
    if (errTxt) errTxt.textContent = `Office 文档预览引擎加载失败：${err?.message || err}`;
  }
}

export function buildPreviewAudioBodyHtml(preview, mt, dlUrl, inDrawer) {
  const audioSrc = audioPreviewSrc(preview, mt);
  const bodyMinHeight = inDrawer ? 'min-height:300px;' : 'min-height:calc(100% - 44px);';
  const extBadge = String(preview.ext || (preview.name || '').split('.').pop() || 'AUDIO').replace(/^\./, '').toUpperCase();
  const sizeText = preview.size > 0 ? `${extBadge} · ${formatBytes(preview.size)} · 流式在线播放` : `${extBadge} · 流式在线播放`;
  const dlKey = dlUrl ? buildMediaDownloadKey(dlUrl) : '';
  const dlBytes = Number(preview?.size || 0);
  return `<div class="file-preview-body" style="padding:24px 16px;background:#0f172a;color:#cbd5e1;${bodyMinHeight}display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;">
        <div class="file-preview-audio-card">
          <div class="file-preview-audio-art" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 18V5l12-2v13"></path>
              <circle cx="6" cy="18" r="3"></circle>
              <circle cx="18" cy="16" r="3"></circle>
            </svg>
          </div>
          <div class="file-preview-audio-name">${esc(preview.name || 'audio.mp3')}</div>
          <div class="file-preview-audio-meta">${esc(sizeText)}</div>
          <audio class="file-preview-audio" controls playsinline preload="metadata" src="${esc(audioSrc)}"></audio>
          <div class="audio-speed-row">
            <button type="button" class="audio-speed-btn active" onclick="setPreviewAudioRate(this, 1)">1.0x</button>
            <button type="button" class="audio-speed-btn" onclick="setPreviewAudioRate(this, 1.25)">1.25x</button>
            <button type="button" class="audio-speed-btn" onclick="setPreviewAudioRate(this, 1.5)">1.5x</button>
            <button type="button" class="audio-speed-btn" onclick="setPreviewAudioRate(this, 2)">2.0x</button>
          </div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;">
            ${dlUrl ? `<button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${dlBytes}" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'audio.mp3')}', this)">⬇️ 保存/分享音频</button>` : ''}
          </div>
          ${dlKey ? `<div class="media-download-progress-slot" data-dsh-download-slot="${esc(dlKey)}"></div>` : ''}
        </div>
      </div>`;
}

export function setPreviewAudioRate(btn, rate) {
  const card = btn?.closest?.('.file-preview-audio-card');
  const audioEl = card?.querySelector?.('audio.file-preview-audio');
  if (audioEl) {
    try { audioEl.playbackRate = Number(rate) || 1; } catch {}
  }
  if (card) {
    card.querySelectorAll('.audio-speed-btn').forEach(b => b.classList.remove('active'));
  }
  btn?.classList?.add('active');
}

export function buildPreviewImageBodyHtml(preview, hostId, inDrawer, mt, dlUrl, canToggleOrigImg) {
  const imgSrc = imagePreviewSrc(preview, mt);
  const backupSrc = backupImagePreviewSrc(preview, mt);
  const origImgSrc =
    canToggleOrigImg && !preview._origImage
      ? imagePreviewSrc({ ...preview, _origImage: true }, mt)
      : '';
  const initialState = preview.dataBase64
    ? 'is-loaded'
    : preview._imgStatus === 'loaded'
      ? 'is-loaded'
      : preview._imgStatus === 'error'
        ? 'is-error'
        : 'is-loading';
  const sizeText = preview.size > 0
    ? formatBytes(preview.size)
    : (preview._imgDims || (preview._origImage ? '无损原图' : '智能高清图'));
  const bodyMinHeight = inDrawer ? 'min-height:300px;' : 'min-height:calc(100% - 44px);';
  const imgInlineStyle = inDrawer
    ? ''
    : ' style="max-width:100%;max-height:62vh;object-fit:contain;border-radius:8px;transition:opacity 0.18s ease;"';
  return `<div class="file-preview-body" style="padding:16px;background:#0f172a;${bodyMinHeight}display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;">
        <div class="img-preview-stage ${initialState}">
          <div class="img-preview-loader">
            <div class="file-loading-dot"></div>
            <div class="img-preview-loader-text">正在加载图片…</div>
          </div>
          <img class="saveable-preview-img${inDrawer ? ' drawer-preview-img' : ''}" src="${esc(imgSrc)}" data-orig-src="${esc(origImgSrc)}" data-backup-src="${esc(backupSrc)}" data-host-id="${esc(hostId)}" data-in-drawer="${inDrawer ? '1' : '0'}" data-download-url="${esc(dlUrl || imgSrc)}" data-file-name="${esc(preview.name || 'image.png')}" alt="${esc(preview.name || 'image')}" decoding="async"${imgInlineStyle} onload="onPreviewImageLoad(this)" onerror="onPreviewImageError(this)" />
          <div class="img-preview-error-box">
            <div style="font-size:28px;">🖼️</div>
            <div class="img-preview-error-text" style="font-size:13px;line-height:1.5;">图片加载超时或连接中断</div>
            <div class="img-preview-error-actions">
              <button type="button" class="media-toolbar-pill" onclick="retryFilePreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔄 重新加载</button>
              ${canToggleOrigImg && !preview._origImage ? `<button type="button" class="media-toolbar-pill" onclick="toggleOriginalPreviewImage('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔍 尝试加载原图</button>` : ''}
            </div>
          </div>
        </div>
        <div class="file-preview-meta-bar" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;font-size:12px;color:#94a3b8;">
          <span class="img-preview-size-label">${esc(sizeText)} · 双指缩放 / 点图全屏 / 长按保存</span>
          <button type="button" class="media-toolbar-pill" onclick="openImageLightboxFromPreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">⛶ 全屏大图</button>
          <button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(buildMediaDownloadKey(dlUrl || imgSrc))}" data-dl-bytes="${Number(preview?.size || 0)}" onclick="downloadPreviewMedia('${escJsStr(dlUrl || imgSrc)}', '${escJsStr(preview.name || 'image.png')}', this)">⬇️ 保存图片</button>
          ${canToggleOrigImg ? `<button type="button" class="media-toolbar-pill" onclick="toggleOriginalPreviewImage('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">${preview._origImage ? '⚡ 切回智能省流图' : '🔍 查看无损原图'}</button>` : ''}
        </div>
        <div class="media-download-progress-slot" data-dsh-download-slot="${esc(buildMediaDownloadKey(dlUrl || imgSrc))}"></div>
      </div>`;
}

export function buildPreviewErrorBodyHtml(preview, hostId, inDrawer) {
  const bodyMinHeight = inDrawer ? 'min-height:300px;' : 'min-height:calc(100% - 44px);';
  const reason = String(preview._loadError || '文件加载超时或电脑暂未响应');
  return `<div class="file-preview-body" style="padding:32px 16px;background:#0f172a;color:#cbd5e1;${bodyMinHeight}display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;">
        <div style="font-size:32px;">⚠️</div>
        <div style="font-size:14px;font-weight:600;color:#f1f5f9;">${esc(preview.name || '文件加载失败')}</div>
        <div style="font-size:12.5px;color:#94a3b8;max-width:320px;line-height:1.5;">${esc(reason)}</div>
        <button type="button" class="media-toolbar-pill" onclick="retryFilePreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔄 重新加载</button>
      </div>`;
}

export function createFilePreviewController(deps = {}) {
  const {
    isDemoMode = false,
    getHubState = () => ({ hosts: [] }),
    getCurrentHostId = () => 'ALL_HOSTS',
    getCurrentTab = () => 'chats',
    getActiveSessionId = () => '',
    getLangPref = () => 'zh',
    getEffectiveTheme = () => 'light',
    getTriageCtrl = () => null,
    findSessionGlobal = () => null,
    apiFetch = async () => ({ ok: false }),
    fetchState = async () => ({ ok: false }),
    dispatchHostCommand = async () => ({ ok: false }),
    resolvePreviewDownloadUrl = () => '',
    buildHeaderExportBtnHtml = () => '',
    syncDownloadProgressInContainer = () => {},
    renderDocPreviewSpeechControlsHtml = () => '',
    toggleSpeakDocPreview = () => {},
    stopDocPreviewSpeechIfActive = () => {},
    hydrateInlineChatImages = async () => {},
    mountSmartVideoElement = async () => {},
    attachInlineImageZoom = () => {},
    openSheet = () => {},
    closeMobileFile = () => {},
    switchTab = () => {},
    setNewTaskDraftTarget = () => {},
    openNewTaskSheet = () => {},
    onComposerInput = () => {},
    renderAttachmentStrip = () => {},
    invalidateChatKey = () => {},
    renderActiveChatStage = () => {},
    renderAll = () => {},
    showToast = () => {},
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    locationRef = typeof location !== 'undefined' ? location : null,
    now = () => Date.now(),
  } = deps;

  let desktopStageMode = 'chat';
  let fileProjectCwd = '';
  let fileSubDir = '';
  let fileLoading = null;
  let filePreviewLoading = null;
  let filePreviewLoadSeq = 0;
  const pinnedDrawerPreviewByHost = {};
  const pinnedMainPreviewByHost = {};
  const drawerPreviewStackByHost = {};
  const mainPreviewStackByHost = {};
  let pendingDrawerScrollRestore = null;
  let pendingMainScrollRestore = null;
  const previewTextCache = new Map();

  function getPreviewStack(hostId, inDrawer = false) {
    const map = inDrawer ? drawerPreviewStackByHost : mainPreviewStackByHost;
    if (!map[hostId]) map[hostId] = [];
    return map[hostId];
  }

  function peekPreviewParent(hostId, inDrawer = false) {
    const stack = getPreviewStack(hostId, inDrawer);
    return stack.length > 0 ? stack[stack.length - 1] : null;
  }

  function pushPreviewParent(hostId, inDrawer, prevPreview, scrollEl) {
    if (!hostId || !prevPreview || !prevPreview.relPath) return;
    const stack = getPreviewStack(hostId, inDrawer);
    const top = stack[stack.length - 1];
    if (top?.preview?.relPath === prevPreview.relPath) {
      top.scrollTop = Number(scrollEl?.scrollTop || 0);
      return;
    }
    stack.push({
      preview: prevPreview,
      scrollTop: Number(scrollEl?.scrollTop || 0),
      title: prevPreview.name || String(prevPreview.relPath).split('/').filter(Boolean).pop() || '文档',
    });
    if (stack.length > 12) stack.shift();
  }

  function clearPreviewStack(hostId, inDrawer = false) {
    const map = inDrawer ? drawerPreviewStackByHost : mainPreviewStackByHost;
    if (hostId) {
      delete map[hostId];
    } else {
      for (const k of Object.keys(map)) delete map[k];
    }
  }

  function formatBackToParentLabel(parentEntry) {
    const raw = String(parentEntry?.title || parentEntry?.preview?.name || '文档').trim() || '文档';
    const shortName = raw.length > 14 ? `${raw.slice(0, 13)}…` : raw;
    return `✕ 返回 ${shortName}`;
  }

  async function toggleSpeakFilePreview(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    await ensureTextPreviewLoaded(hostId, preview);
    const docKey = `doc:${hostId}:${preview.relPath || preview.name || ''}`;
    toggleSpeakDocPreview(docKey, preview.content || '');
  }

  function extractMarkdownImageTargets(mdContent = '') {
    const src = String(mdContent || '');
    if (!src) return [];
    const found = [];
    const seen = new Set();
    const pushTarget = raw => {
      const clean = String(raw || '')
        .trim()
        .replace(/^<|>$/g, '')
        .replace(/\s+(?:"[^"\n]*"|'[^'\n]*')$/, '')
        .trim();
      if (!clean || /^javascript:/i.test(clean) || seen.has(clean)) return;
      if (/^https?:\/\//i.test(clean) || /^data:image\//i.test(clean) || isImageFileName(clean)) {
        seen.add(clean);
        found.push(clean);
      }
    };
    const imgRe = /!\[(?:[^\[\]]|\[[^\]]*\])*\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g;
    let m;
    while ((m = imgRe.exec(src)) !== null) pushTarget(m[1]);
    const linkRe = /(?<!!)\[(?:[^\[\]]|\[[^\]]*\])+\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g;
    while ((m = linkRe.exec(src)) !== null) {
      const cand = String(m[1] || '').trim().replace(/^<|>$/g, '').trim();
      if (isImageFileName(cand)) pushTarget(cand);
    }
    return found;
  }

  function getPreviewImageGallery(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview || !hostId) return null;
    const mt = getHubState()?.mediaTicket || '';
    const host = (getHubState()?.hosts || []).find(h => h.hostId === hostId);
    const found = findSessionGlobal(getActiveSessionId());
    const cwd = fileProjectCwd || found?.session?.cwd || '';
    const agentId = preview.agentId || found?.session?.id || '';
    const curRel = String(preview.relPath || preview.name || '').trim();
    const curBase = curRel.split('/').filter(Boolean).pop() || curRel;

    const buildItemForRelPath = rel => {
      const base = rel.split('/').filter(Boolean).pop() || 'image.png';
      const isAnim = /\.(svg|gif)$/i.test(base);
      const thumbSrc = buildFastStreamUrl(hostId, rel, { cwd, agentId, thumb: !isAnim, mediaTicket: mt });
      const origSrc = isAnim
        ? thumbSrc
        : buildFastStreamUrl(hostId, rel, { cwd, agentId, thumb: false, mediaTicket: mt });
      const dlUrl = buildFastStreamUrl(hostId, rel, { cwd, agentId, download: true, mediaTicket: mt });
      return {
        relPath: rel,
        src: thumbSrc,
        origSrc: isAnim ? '' : origSrc,
        alreadyOriginal: isAnim,
        title: base,
        downloadUrl: dlUrl || origSrc,
      };
    };

    const parentPreview = peekPreviewParent(hostId, inDrawer)?.preview;
    if (parentPreview?.content && /\.(md|markdown|mdx)$/i.test(parentPreview.name || parentPreview.relPath || '')) {
      const mdTargets = extractMarkdownImageTargets(parentPreview.content);
      if (mdTargets.length > 1) {
        const items = [];
        let matchIdx = -1;
        for (const rawTarget of mdTargets) {
          if (/^(?:https?:\/\/|data:image\/)/i.test(rawTarget)) {
            const title = rawTarget.split('/').pop()?.split('?')[0] || 'image';
            items.push({ src: rawTarget, origSrc: '', alreadyOriginal: true, title, downloadUrl: rawTarget });
            continue;
          }
          const resolved = resolveDocRelativePath(parentPreview.relPath || '', rawTarget);
          const rel = toWorkspaceRelPath(cwd, resolved);
          if (!rel) continue;
          const item = buildItemForRelPath(rel);
          if (rel === curRel || (curBase && item.title === curBase && matchIdx < 0)) {
            matchIdx = items.length;
          }
          items.push(item);
        }
        if (items.length > 1 && matchIdx >= 0) {
          return { items, index: matchIdx };
        }
      }
    }

    const entries = Array.isArray(host?.lastFsListing?.entries) ? host.lastFsListing.entries : [];
    const imgEntries = entries.filter(e => !e?.isDirectory && isImageFileName(e?.name || e?.relPath || ''));
    if (imgEntries.length > 1) {
      const items = imgEntries.map(e => buildItemForRelPath(String(e.relPath || e.name || '')));
      const matchIdx = items.findIndex(it => it.relPath === curRel || it.title === curBase);
      if (matchIdx >= 0) {
        return { items, index: matchIdx };
      }
    }
    return null;
  }

  const artifactsExpandedSessionIds = new Set();
  const filesExpandedSessionIds = new Set();
  const filesCardReviewedSigBySession = new Map();
  let drawerChangedFilesSessionId = null;

  (function restoreFilesCardState() {
    try {
      const raw = JSON.parse((storage ? storage.getItem(FILES_CARD_STATE_KEY) : null) || '{}');
      if (raw && typeof raw === 'object' && raw.reviewed && typeof raw.reviewed === 'object') {
        for (const [k, v] of Object.entries(raw.reviewed)) {
          if (typeof v === 'string' && v) filesCardReviewedSigBySession.set(k, v);
        }
      }
    } catch { }
  })();

  function persistFilesCardState() {
    if (!storage) return;
    try {
      const reviewed = {};
      Array.from(filesCardReviewedSigBySession.entries()).slice(-60).forEach(([k, v]) => { reviewed[k] = v; });
      storage.setItem(FILES_CARD_STATE_KEY, JSON.stringify({ reviewed }));
    } catch { }
  }

  function toggleSessionArtifactsCard(sessionId) {
    const sid = String(sessionId || getActiveSessionId() || '');
    if (!sid) return;
    if (artifactsExpandedSessionIds.has(sid)) {
      artifactsExpandedSessionIds.delete(sid);
    } else {
      artifactsExpandedSessionIds.add(sid);
    }
    invalidateChatKey();
    renderActiveChatStage();
  }

  function toggleFilesChangedCard(sessionId) {
    const sid = String(sessionId || getActiveSessionId() || '');
    if (!sid) return;
    if (filesExpandedSessionIds.has(sid)) {
      filesExpandedSessionIds.delete(sid);
    } else {
      filesExpandedSessionIds.add(sid);
    }
    invalidateChatKey();
    renderActiveChatStage();
  }

  function reviewFilesChangedCard(sessionId, sig) {
    const sid = String(sessionId || getActiveSessionId() || '');
    if (!sid) return;
    const found = findSessionGlobal(sid);
    const files = Array.isArray(found?.session?.changedFiles) ? found.session.changedFiles : [];
    const effectiveSig = String(sig || computeChangedFilesMeta(files).sig || '');
    if (!effectiveSig) return;
    filesCardReviewedSigBySession.set(sid, effectiveSig);
    filesExpandedSessionIds.delete(sid);
    persistFilesCardState();
    invalidateChatKey();
    renderActiveChatStage();
    showToast(`✅ 已确认 ${files.length} 个文件改动`);
  }

  function getPinnedPreviewTarget(hostId, inDrawer = false) {
    const pinned = inDrawer ? pinnedDrawerPreviewByHost[hostId] : pinnedMainPreviewByHost[hostId];
    if (pinned) return pinned;
    const host = (getHubState()?.hosts || []).find(h => h.hostId === hostId);
    return host?.lastFilePreview || null;
  }

  function pinDrawerOptimisticPreview(hostId, previewBox) {
    drawerChangedFilesSessionId = null;
    filePreviewLoading = null;
    pinnedDrawerPreviewByHost[hostId] = previewBox;
  }

  function openChangedFilesDrawer(sessionId) {
    const sid = String(sessionId || getActiveSessionId() || '');
    const found = findSessionGlobal(sid);
    if (!found) return;
    if (found.host) {
      clearPreviewStack(found.host.hostId, true);
      delete pinnedDrawerPreviewByHost[found.host.hostId];
      if (found.host.lastFilePreview) {
        found.host.lastFilePreview._showInDrawer = false;
      }
    }
    filePreviewLoading = null;
    fileProjectCwd = found.session.cwd || '';
    drawerChangedFilesSessionId = found.session.id;
    openSheet('inChatFileSheet');
    documentRef?.body?.classList?.add('mobile-file-open');
    const titleEl = documentRef?.getElementById?.('inChatFileTitle');
    if (titleEl) {
      titleEl.textContent = `📝 ${found.session.project} · 改动文件 (${(found.session.changedFiles || []).length})`;
    }
    renderInChatFileDrawerBody();
  }

  async function openInChatFileDrawer() {
    const found = findSessionGlobal(getActiveSessionId());
    if (!found) return;
    drawerChangedFilesSessionId = null;
    if (found.host) {
      clearPreviewStack(found.host.hostId, true);
      delete pinnedDrawerPreviewByHost[found.host.hostId];
      if (found.host.lastFilePreview) {
        found.host.lastFilePreview._showInDrawer = false;
      }
    }
    filePreviewLoading = null;
    fileProjectCwd = found.session.cwd || '';
    fileSubDir = '';
    openSheet('inChatFileSheet');
    documentRef?.body?.classList?.add('mobile-file-open');
    const titleEl = documentRef?.getElementById?.('inChatFileTitle');
    if (titleEl) titleEl.textContent = `📂 ${found.session.project} (${found.session.hostName})`;
    await requestDirList(found.session.hostId, found.session.id, fileProjectCwd, '', true);
  }

  async function openChatFileLink(encodedPath, opts = {}) {
    let rawPath = String(encodedPath || '').trim();
    for (let i = 0; i < 2; i += 1) {
      if (!/%[0-9a-fA-F]{2}/.test(rawPath)) break;
      try {
        const dec = decodeURIComponent(rawPath);
        if (dec === rawPath) break;
        rawPath = dec;
      } catch {
        break;
      }
    }
    if (!rawPath) return;
    const drawerAlreadyOpen = Boolean(documentRef?.getElementById?.('inChatFileSheet')?.classList?.contains('open'));
    const isMainFilesContext =
      !drawerAlreadyOpen &&
      (getCurrentTab() === 'files' || desktopStageMode === 'code');
    const triageCtrl = getTriageCtrl();
    const effectiveSid =
      (!documentRef?.getElementById?.('chatFullscreen')?.classList?.contains('open') &&
        triageCtrl?.isOpen() &&
        triageCtrl?.getTopSessionId?.()) ||
      getActiveSessionId();
    let found = findSessionGlobal(effectiveSid);
    if (isMainFilesContext) {
      const hosts = getHubState()?.hosts || [];
      const curHId = getCurrentHostId();
      const mainHost = curHId === 'ALL_HOSTS'
        ? (hosts.find(h => pinnedMainPreviewByHost[h.hostId]?._showInMain) || hosts[0])
        : hosts.find(h => h.hostId === curHId);
      const mainPrev = mainHost
        ? (pinnedMainPreviewByHost[mainHost.hostId] || (mainHost.lastFilePreview?._showInMain ? mainHost.lastFilePreview : null))
        : null;
      if (mainHost && mainPrev?._showInMain) {
        const hostTask = (mainHost.bridgeState?.tasks || []).find(t => t.cwd === fileProjectCwd) || (mainHost.bridgeState?.tasks || [])[0];
        found = {
          host: mainHost,
          session: {
            id: mainPrev.agentId || hostTask?.id || '',
            cwd: fileProjectCwd || hostTask?.cwd || '',
            hostId: mainHost.hostId,
            hostName: mainHost.hostName || mainHost.hostId,
            project: hostTask?.project || (fileProjectCwd.split('/').filter(Boolean).pop() || mainHost.hostName || ''),
            artifacts: hostTask?.artifacts || [],
          },
        };
      }
    }
    if (!found) return;
    drawerChangedFilesSessionId = null;
    const sessionArts = Array.isArray(found.session.artifacts) ? found.session.artifacts : [];
    const cleanLookup = rawPath.replace(/^file:\/\//i, '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim();
    if (!cleanLookup.startsWith('/') && sessionArts.length > 0) {
      const matchedArt = sessionArts.find(
        a => a?.path && (a.name?.toLowerCase() === cleanLookup.toLowerCase() || a.path.endsWith('/' + cleanLookup))
      );
      if (matchedArt?.path) {
        rawPath = matchedArt.path;
      }
    }
    if (!isMainFilesContext || !fileProjectCwd) {
      fileProjectCwd = found.session.cwd || '';
    }
    const activeDrawerPreview = drawerAlreadyOpen
      ? (pinnedDrawerPreviewByHost[found.host.hostId] ||
          (found.host.lastFilePreview?._showInDrawer ? found.host.lastFilePreview : null))
      : null;
    const activeMainPreview = isMainFilesContext
      ? (pinnedMainPreviewByHost[found.host.hostId] ||
          (found.host.lastFilePreview?._showInMain ? found.host.lastFilePreview : null))
      : null;
    const openInMainFiles = Boolean(isMainFilesContext && activeMainPreview?._showInMain);
    const originPreview = openInMainFiles ? activeMainPreview : activeDrawerPreview;
    const effectiveRawPath =
      originPreview?.relPath && !rawPath.startsWith('/') && !/^file:\/\//i.test(rawPath)
        ? resolveDocRelativePath(originPreview.relPath, rawPath)
        : rawPath;
    const relPath = toWorkspaceRelPath(fileProjectCwd, effectiveRawPath);
    const backupRelPath = opts?.backupRelPath
      ? toWorkspaceRelPath(fileProjectCwd, String(opts.backupRelPath))
      : '';
    const sessionFallbacks = collectSessionCandidateRelPaths(found.session, fileProjectCwd, relPath);
    const fallbackRelPaths = [];
    if (backupRelPath && backupRelPath !== relPath) fallbackRelPaths.push(backupRelPath);
    for (const fb of sessionFallbacks) {
      if (fb !== relPath && !fallbackRelPaths.includes(fb)) fallbackRelPaths.push(fb);
    }
    const baseName = relPath.split('/').filter(Boolean).pop() || relPath || 'file';

    if (originPreview && originPreview.relPath && originPreview.relPath !== relPath) {
      const originScrollEl = openInMainFiles
        ? (desktopStageMode === 'code'
          ? documentRef?.getElementById?.('desktopStageCodePane')
          : documentRef?.getElementById?.('mainViewport'))
        : documentRef?.getElementById?.('inChatFileBody');
      pushPreviewParent(found.host.hostId, !openInMainFiles, originPreview, originScrollEl);
    }

    if (!openInMainFiles) {
      openSheet('inChatFileSheet');
      documentRef?.body?.classList?.add('mobile-file-open');
      const titleEl = documentRef?.getElementById?.('inChatFileTitle');
      if (titleEl) {
        titleEl.textContent = `📂 ${found.session.project} (${found.session.hostName})`;
      }
    }
    if (/\.(blend|blend1|fbx|obj|glb|gltf|dae|abc|usd|usdz|zip|tar|gz|dmg|pkg)$/i.test(baseName)) {
      const ext = '.' + (baseName.split('.').pop() || '').toLowerCase();
      found.host.lastFilePreview = {
        at: now(),
        agentId: found.session.id,
        relPath,
        name: baseName,
        ext,
        size: 0,
        kind: 'binary',
        mime: 'application/octet-stream',
        _showInDrawer: !openInMainFiles,
        _showInMain: openInMainFiles,
      };
      if (openInMainFiles) {
        pinnedMainPreviewByHost[found.host.hostId] = found.host.lastFilePreview;
      } else {
        pinnedDrawerPreviewByHost[found.host.hostId] = found.host.lastFilePreview;
      }
      filePreviewLoading = null;
      if (openInMainFiles) {
        renderAll();
        renderFilePanes();
      } else {
        renderInChatFileDrawerBody();
      }
      return;
    }
    await clickRealFileEntry(found.session.hostId, found.session.id, fileProjectCwd, relPath, false, !openInMainFiles, {
      ...(backupRelPath ? { backupRelPath } : {}),
      ...(fallbackRelPaths.length > 0 ? { fallbackRelPaths } : {}),
    });
  }

  async function ensureTextPreviewLoaded(hostId, preview) {
    if (!preview || preview.content !== undefined || !preview.hasBlob || previewKind(preview) !== 'text') return;
    const cacheKey = `${hostId}:${preview.at}`;
    if (previewTextCache.has(cacheKey)) {
      preview.content = previewTextCache.get(cacheKey);
      return;
    }
    previewTextCache.set(cacheKey, '正在按需加载大文本预览…');
    try {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/file-preview?at=${encodeURIComponent(preview.at || 0)}&format=json`);
      const data = await res.json().catch(() => ({}));
      const content = data?.preview?.content ?? '（预览已过期，请重新点击文件加载）';
      previewTextCache.set(cacheKey, content);
      preview.content = content;
      renderAll();
      renderFilePanes();
    } catch {
      previewTextCache.delete(cacheKey);
    }
  }

  async function ensureHtmlPreviewFullLoaded(hostId, preview) {
    if (!preview || preview.kind === 'error' || preview._loadError || !isHtmlFileName(preview.name || preview.relPath || '')) return;
    await ensureTextPreviewLoaded(hostId, preview);
    if (preview._fullHtmlFetched) return;
    const rawContent = String(preview.content || '');
    const utf8ByteLen =
      rawContent && typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(rawContent).length
        : rawContent.length;
    const needsFullStream =
      Boolean(preview.streamUrl) &&
      (!preview.size || preview.size <= 5 * 1024 * 1024) &&
      (Boolean(preview.truncated) ||
        !rawContent ||
        rawContent.includes('文件过大已截断') ||
        (typeof preview.size === 'number' && preview.size > utf8ByteLen + 64));
    if (!needsFullStream) return;
    preview._fullHtmlFetched = true;
    try {
      const res = await apiFetch(preview.streamUrl);
      if (res.ok) {
        const fullText = await res.text();
        if (fullText) {
          preview.content = fullText;
          preview.kind = 'text';
          preview.truncated = false;
          renderAll();
          renderFilePanes();
        }
      }
    } catch {
      preview._fullHtmlFetched = false;
    }
  }

  function syncMountedPreviewImage(containerEl) {
    if (!containerEl) return;
    const stageEl = containerEl.querySelector?.('.img-preview-stage');
    if (stageEl) attachInlineImageZoom(stageEl);
    const imgEl = containerEl.querySelector('.img-preview-stage img.saveable-preview-img');
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      onPreviewImageLoad(imgEl);
    }
  }

  function onPreviewImageLoad(imgEl) {
    if (!imgEl) return;
    const stage = imgEl.closest('.img-preview-stage');
    if (stage) {
      stage.classList.remove('is-loading', 'is-error');
      stage.classList.add('is-loaded');
      attachInlineImageZoom(stage);
    }
    const loadedSrc = String(imgEl.currentSrc || imgEl.src || '').trim();
    if (loadedSrc && !/[?&]thumb=1(?:&|$)/i.test(loadedSrc)) {
      void warmCachedFileBlobFromBrowserCache(loadedSrc);
    }
    const hostId = imgEl.dataset?.hostId || '';
    const inDrawer = imgEl.dataset?.inDrawer === '1';
    const preview = hostId ? getPinnedPreviewTarget(hostId, inDrawer) : null;
    if (preview) {
      preview._imgStatus = 'loaded';
      if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
        preview._imgDims = `${imgEl.naturalWidth}×${imgEl.naturalHeight}`;
      }
      if (!preview.size && preview._imgDims) {
        const sizeLabel = imgEl.closest('.file-preview-body')?.querySelector('.img-preview-size-label');
        if (sizeLabel) {
          sizeLabel.textContent = `${preview._imgDims} · 双指缩放 / 点图全屏 / 长按保存`;
        }
      }
    }
  }

  function onPreviewImageError(imgEl) {
    if (!imgEl) return;
    const stage = imgEl.closest('.img-preview-stage');
    const loaderText = stage?.querySelector('.img-preview-loader-text');
    const backupSrc = imgEl.dataset?.backupSrc || '';
    if (backupSrc && imgEl.dataset.usedBackup !== '1') {
      imgEl.dataset.usedBackup = '1';
      if (loaderText) loaderText.textContent = '正在切换备用路径加载…';
      imgEl.src = backupSrc;
      return;
    }
    const retryCount = Number(imgEl.dataset?.autoRetry || '0');
    if (retryCount < 1 && imgEl.src && !imgEl.src.startsWith('data:')) {
      imgEl.dataset.autoRetry = String(retryCount + 1);
      if (loaderText) loaderText.textContent = '网络稍慢，正在自动重试加载…';
      const curSrc = imgEl.src;
      setTimeout(() => {
        if (!imgEl.isConnected) return;
        try {
          const u = new URL(curSrc, locationRef ? locationRef.origin : 'http://localhost');
          const mt = getHubState()?.mediaTicket;
          if (mt) u.searchParams.set('mt', mt);
          u.searchParams.set('_rt', String(retryCount + 1));
          imgEl.src = `${u.pathname}?${u.searchParams.toString()}`;
        } catch {
          const sep = curSrc.includes('?') ? '&' : '?';
          imgEl.src = `${curSrc}${sep}_rt=${retryCount + 1}`;
        }
      }, 650);
      return;
    }
    if (stage) {
      stage.classList.remove('is-loading', 'is-loaded');
      stage.classList.add('is-error');
    }
    const hostId = imgEl.dataset?.hostId || '';
    const inDrawer = imgEl.dataset?.inDrawer === '1';
    const preview = hostId ? getPinnedPreviewTarget(hostId, inDrawer) : null;
    if (preview) {
      preview._imgStatus = 'error';
    }
  }

  function retryFilePreview(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    if (preview.streamUrl) evictCachedFileBlob(preview.streamUrl);
    if (preview.backupStreamUrl) evictCachedFileBlob(preview.backupStreamUrl);
    if (preview.streamUrl && (preview.kind === 'image' || isImageFileName(preview.name || preview.relPath || ''))) {
      preview.kind = 'image';
      preview._loadError = '';
      preview._imgStatus = 'loading';
      preview._reloadNonce = (Number(preview._reloadNonce) || 0) + 1;
      renderAll();
      renderFilePanes();
      return;
    }
    if (preview.streamUrl && (preview.kind === 'pdf' || isPdfFileName(preview.name || preview.relPath || ''))) {
      preview.kind = 'pdf';
      preview._loadError = '';
      preview._reloadNonce = (Number(preview._reloadNonce) || 0) + 1;
      renderAll();
      renderFilePanes();
      return;
    }
    if (
      preview.streamUrl &&
      (preview.kind === 'docx' ||
        preview.kind === 'pptx' ||
        isDocxFileName(preview.name || preview.relPath || '') ||
        isPptxFileName(preview.name || preview.relPath || ''))
    ) {
      preview.kind = isPptxFileName(preview.name || preview.relPath || '') || preview.kind === 'pptx' ? 'pptx' : 'docx';
      preview._loadError = '';
      preview._reloadNonce = (Number(preview._reloadNonce) || 0) + 1;
      renderAll();
      renderFilePanes();
      return;
    }
    const ctx = preview._retryContext;
    if (ctx && ctx.relPath) {
      void clickRealFileEntry(ctx.hostId || hostId, ctx.agentId || '', ctx.cwd || '', ctx.relPath, false, Boolean(inDrawer), {
        size: ctx.size,
        backupRelPath: ctx.backupRelPath,
        ...(Array.isArray(ctx.fallbackRelPaths) && ctx.fallbackRelPaths.length > 0
          ? { fallbackRelPaths: ctx.fallbackRelPaths }
          : {}),
      });
    }
  }

  function toggleOriginalPreviewImage(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    preview._origImage = !preview._origImage;
    preview._imgStatus = 'loading';
    showToast(preview._origImage ? '🔍 已切换为无损原图模式' : '⚡ 已切换为智能省流高清模式');
    renderAll();
    renderFilePanes();
  }

  function reconcileFileLoading(host) {
    if (!host) return;
    if (fileLoading && fileLoading.hostId === host.hostId) {
      const listing = host.lastFsListing;
      const sameDir = listing
        && (listing.rootCwd || '') === fileLoading.cwd
        && (listing.subDir || '') === (fileLoading.subDir || '');
      if (sameDir && listing.at !== fileLoading.prevAt) {
        fileLoading = null;
      } else if (now() - fileLoading.at > 15000) {
        fileLoading = null;
      }
    }
    if (filePreviewLoading && filePreviewLoading.hostId === host.hostId) {
      const box = host.lastFilePreview;
      const expectedBase = String(filePreviewLoading.relPath || '').split('/').filter(Boolean).pop() || '';
      if (
        box &&
        box.at !== filePreviewLoading.prevAt &&
        (box.relPath === filePreviewLoading.relPath || (expectedBase && box.name === expectedBase))
      ) {
        box._showInDrawer = Boolean(filePreviewLoading.drawer);
        box._showInMain = !filePreviewLoading.drawer;
        if (filePreviewLoading.drawer) {
          pinnedDrawerPreviewByHost[host.hostId] = box;
        } else {
          pinnedMainPreviewByHost[host.hostId] = box;
        }
        filePreviewLoading = null;
      } else if (now() - filePreviewLoading.at > 35000) {
        filePreviewLoading = null;
      }
    }
  }

  function renderInChatFileDrawerBody() {
    const found = findSessionGlobal(getActiveSessionId());
    if (!found) return;
    const host = found.host;
    if (!host) return;
    const body = documentRef?.getElementById?.('inChatFileBody');
    if (!body) return;
    reconcileFileLoading(host);
    const preview = pinnedDrawerPreviewByHost[host.hostId] || (host.lastFilePreview?._showInDrawer ? host.lastFilePreview : null);
    const listing = host.lastFsListing;
    const previewLoading = filePreviewLoading
      && filePreviewLoading.hostId === host.hostId
      && filePreviewLoading.drawer;

    if (previewLoading) {
      teardownMediaElementsIn(body);
      body.dataset.dshPreviewKey = '';
      body.dataset.dshDrawerListKey = '';
      const loadingName = String(filePreviewLoading.relPath || '').split('/').filter(Boolean).pop() || '文件';
      const loadingParent = peekPreviewParent(host.hostId, true);
      const loadingBackLabel = loadingParent ? formatBackToParentLabel(loadingParent) : '‹ 返回目录';
      const loadingBackCls = loadingParent ? 'back-btn back-to-doc-pill' : 'back-btn';
      body.innerHTML = `
          <div class="breadcrumbs-bar" style="justify-content:space-between;">
            <button class="${loadingBackCls}" style="font-size:13px;" onclick="cancelFilePreviewLoading()">${esc(loadingBackLabel)}</button>
            <span style="font-weight:700;color:var(--text);">${esc(loadingName)}</span>
            <span style="width:56px;"></span>
          </div>
          <div style="flex:1;padding:16px 12px;background:#0f172a;min-height:320px;display:flex;align-items:center;justify-content:center;">
            ${fileLoadingSpinnerHtml('正在读取文件内容…')}
          </div>
        `;
      return;
    }

    if (preview && preview._showInDrawer) {
      body.dataset.dshDrawerListKey = '';
      void ensureTextPreviewLoaded(host.hostId, preview);
      if (isHtmlFileName(preview.name || preview.relPath || '')) {
        void ensureHtmlPreviewFullLoaded(host.hostId, preview);
      }
      const kind = previewKind(preview);
      const mt = getHubState()?.mediaTicket || '';
      const isMarkdown = kind === 'text' && /\.(md|markdown|mdx)$/i.test(preview.name || preview.relPath || '');
      const isHtml = kind === 'text' && isHtmlFileName(preview.name || preview.relPath || '');
      const rawMdMode = Boolean(windowRef && windowRef.__dshRawMdPreview);
      const rawHtmlMode = Boolean(windowRef && windowRef.__dshRawHtmlPreview);
      const stableStamp = (kind === 'image' || kind === 'pdf' || kind === 'docx' || kind === 'pptx') && preview.streamUrl
        ? `r${preview._reloadNonce || 0}`
        : `${preview.at || 0}:r${preview._reloadNonce || 0}`;
      const activeVideoQ = kind === 'video' ? resolveEffectiveVideoQuality(preview) : '';
      const effectiveTheme = getEffectiveTheme();
      const isAgyHtml = isHtml && isAntigravityGenerativeUiHtml(preview.content || '');
      const drawerParentEntry = peekPreviewParent(host.hostId, true);
      const drawerParentSig = drawerParentEntry ? (drawerParentEntry.title || drawerParentEntry.preview?.relPath || '1') : '';
      const previewKey = `${stableStamp}:${preview.relPath || ''}:${kind}:${preview._origImage ? 1 : 0}:${preview._transcodeVideo ? 1 : 0}:${preview._rawVideo ? 1 : 0}:${activeVideoQ}:${isMarkdown ? (rawMdMode ? 'raw' : 'md') : ''}:${isHtml ? (rawHtmlMode ? 'raw-html' : 'html') : ''}:${isAgyHtml ? effectiveTheme : ''}:${drawerParentSig}:${(preview.content || '').length}:${preview._loadError || ''}`;
      if (body.dataset.dshPreviewKey === previewKey && body.querySelector('.file-preview-body')) return;
      body.dataset.dshPreviewKey = previewKey;
      const needNumberedSource = kind === 'text' && !(isHtml && !rawHtmlMode) && !(isMarkdown && !rawMdMode);
      const numberedHtml = needNumberedSource ? buildNumberedSourceHtml(preview.content || '') : '';
      const canToggleOrigImg =
        kind === 'image' &&
        Boolean(preview.streamUrl) &&
        !/\.(svg|gif)$/i.test(preview.name || '') &&
        (!preview.size || preview.size > 120 * 1024);
      const dlUrl = resolvePreviewDownloadUrl(host.hostId, preview, mt, found.session?.cwd || '', found.session?.id || '');
      const dlKey = dlUrl ? buildMediaDownloadKey(dlUrl) : '';
      const dlBytes = Number(preview.size || 0);
      const headerExportBtnHtml = buildHeaderExportBtnHtml(host.hostId, preview, kind, dlUrl, mt, true);
      const videoMetaUi = kind === 'video' ? describeVideoPreviewStatus(preview) : null;
      const htmlFitMode = (windowRef && windowRef.__dshHtmlFitMode === 'actual') ? 'actual' : 'fit';
      const htmlBg = isAgyHtml ? (effectiveTheme === 'dark' ? '#0f172a' : '#ffffff') : '#0f172a';
      const builtHtmlDoc = isHtml && !rawHtmlMode
        ? buildSandboxedHtmlSrcdoc(preview.content || '', {
          hostId: host.hostId,
          relPath: preview.relPath || preview.name || '',
          cwd: preview.cwd || found.session?.cwd || fileProjectCwd || '',
          agentId: preview.agentId || found.session?.id || '',
          mediaTicket: preview._sandboxMediaTicket || preview.sandboxMediaTicket || '',
          origin: locationRef ? locationRef.origin : '',
          fitMode: htmlFitMode,
          lang: getLangPref(),
          theme: effectiveTheme,
        })
        : '';
      const previewBodyHtml = kind === 'error'
        ? buildPreviewErrorBodyHtml(preview, host.hostId, true)
        : kind === 'video'
        ? `<div class="file-preview-body" style="padding:16px 12px;background:#0f172a;min-height:320px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;">
               <video class="file-preview-video" data-hls-src="${esc(videoHlsSrc(preview, mt))}" data-fallback-src="${esc(videoPreviewSrc(preview, mt))}" data-video-bytes="${Number(preview.size || 0)}" data-video-quality="${esc(activeVideoQ)}" ${preview._resumeAtSec ? `data-resume-at-sec="${Number(preview._resumeAtSec)}"` : ''} ${preview._resumeAutoPlay ? 'data-resume-auto-play="1"' : ''} data-dsh-universal-direct="${preview.videoProbe?.universalDirectPlay ? '1' : '0'}" controls playsinline webkit-playsinline preload="metadata" onplay="onSmartVideoPlay(this)" onpause="onSmartVideoPauseOrEnd(this)" onended="onSmartVideoPauseOrEnd(this)" onloadedmetadata="onSmartVideoLoadedMeta(this)" onerror="onSmartVideoError(this)"></video>
               <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;">
                 <span data-dsh-video-status="1" style="font-size:12px;color:#94a3b8;">🎬 ${esc(formatBytes(preview.size))} · ${esc(videoMetaUi.badge)}</span>
                 ${buildVideoQualityControlsHtml(host.hostId, videoMetaUi, true)}
                 ${dlUrl ? `<button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${dlBytes}" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'video.mp4')}', this)">⬇️ 保存/分享视频</button>` : ''}
               </div>
               ${dlKey ? `<div class="media-download-progress-slot" data-dsh-download-slot="${esc(dlKey)}"></div>` : ''}
             </div>`
        : kind === 'image'
          ? buildPreviewImageBodyHtml(preview, host.hostId, true, mt, dlUrl, canToggleOrigImg)
          : kind === 'audio'
            ? buildPreviewAudioBodyHtml(preview, mt, dlUrl, true)
            : kind === 'pdf'
              ? buildPreviewPdfBodyHtml(preview, host.hostId, mt, dlUrl, true)
              : (kind === 'docx' || kind === 'pptx' || kind === 'office_legacy')
                ? buildPreviewOfficeBodyHtml(preview, host.hostId, mt, dlUrl, true, kind)
                : kind === 'binary'
            ? `<div class="file-preview-body" style="padding:32px 16px;background:#0f172a;color:#94a3b8;min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;">
                   <div style="font-size:32px;">📦</div>
                   <div style="font-size:14px;font-weight:600;color:#e2e8f0;">${esc(preview.name)}</div>
                   <div style="font-size:12.5px;">二进制文件（${esc(formatBytes(preview.size))}），不支持直接文本预览</div>
                   ${dlUrl ? `<button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${dlBytes}" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'file')}', this)">⬇️ 保存/分享文件</button>` : ''}
                   ${dlKey ? `<div class="media-download-progress-slot" data-dsh-download-slot="${esc(dlKey)}"></div>` : ''}
                 </div>`
            : (isHtml && !rawHtmlMode)
              ? `<div class="file-preview-body html-sandbox-preview${isAgyHtml ? ' is-agy-ui' : ''}" style="padding:0;background:${htmlBg};">
                   <iframe class="drawer-preview-iframe" data-dsh-html-frame="1" title="${esc(preview.name || 'HTML Preview')}" sandbox="allow-scripts allow-forms allow-modals allow-popups" referrerpolicy="no-referrer" style="background:${htmlBg};"></iframe>
                 </div>`
              : (isMarkdown && !rawMdMode)
                ? `<div class="file-preview-body walkthrough-md-preview md-body" style="flex:1;padding:16px 14px;background:var(--surface, #ffffff);color:var(--text, #0f172a);min-height:340px;overflow-x:auto;">
                     ${formatAssistantText(preview.content || '')}
                   </div>`
                : `<div class="file-preview-body" style="padding:14px 12px;background:#0f172a;color:#f8fafc;min-height:340px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;line-height:1.6;">
                     ${numberedHtml}
                   </div>`;
      teardownMediaElementsIn(body);
      const drawerBackLabel = drawerParentEntry ? formatBackToParentLabel(drawerParentEntry) : '‹ 返回目录';
      const drawerBackCls = drawerParentEntry ? 'back-btn back-to-doc-pill' : 'back-btn';
      const mdDocKey = isMarkdown ? `doc:${host.hostId}:${preview.relPath || preview.name || ''}` : '';
      const mdSpeakControlsHtml = isMarkdown ? renderDocPreviewSpeechControlsHtml(mdDocKey, host.hostId, true) : '';
      body.innerHTML = `
          <div class="breadcrumbs-bar file-preview-header-bar">
            <button class="${drawerBackCls}" style="font-size:13px;flex-shrink:0;" onclick="backFromDrawerPreview()">${esc(drawerBackLabel)}</button>
            <span class="file-preview-header-name" title="${esc(preview.name)}">${esc(preview.name)}</span>
            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              ${isHtml && !rawHtmlMode ? `<button class="icon-pill-btn" data-html-fit-btn="1" title="切换适配屏幕或 1:1 拖动" onclick="toggleHtmlFitMode()">${htmlFitMode === 'actual' ? '📐 适配' : '🔍 1:1'}</button>` : ''}
              ${isHtml ? `<button class="icon-pill-btn" style="color:var(--primary);border-color:#bfdbfe;background:var(--primary-soft);" onclick="openFullscreenHtmlFromPreview('${escJsStr(host.hostId)}', true)">⛶ 全屏</button><button class="icon-pill-btn" onclick="toggleHtmlPreviewMode()">${rawHtmlMode ? '🌐 预览' : '</> 源码'}</button>` : ''}
              ${mdSpeakControlsHtml}
              ${isMarkdown ? `<button class="icon-pill-btn" onclick="toggleMdPreviewMode()">${rawMdMode ? '📖 渲染' : '</> 源码'}</button>` : ''}
              ${headerExportBtnHtml}
              <button class="icon-pill-btn" style="color:var(--primary);border-color:#bfdbfe;background:var(--primary-soft);" onclick="quoteFileIntoChat('${escJsStr(preview.relPath || preview.name)}')">📎 引用</button>
            </div>
          </div>
          ${previewBodyHtml}
        `;
      if (isHtml && !rawHtmlMode) {
        const htmlFrame = body.querySelector?.('iframe[data-dsh-html-frame="1"]');
        if (htmlFrame) htmlFrame.srcdoc = builtHtmlDoc;
      } else if (isMarkdown && !rawMdMode) {
        void hydrateInlineChatImages(found.session, body, { docBaseRelPath: preview.relPath || '' });
        void hydrateMermaidDiagramsIn(body);
      } else if (kind === 'video') {
        delete preview._resumeAtSec;
        delete preview._resumeAutoPlay;
        const vidEl = body.querySelector('video.file-preview-video');
        if (vidEl) void mountSmartVideoElement(vidEl);
      } else if (kind === 'image') {
        syncMountedPreviewImage(body);
      } else if (kind === 'pdf') {
        void mountPreviewPdfViewer(body);
      } else if (kind === 'docx' || kind === 'pptx') {
        void mountPreviewOfficeViewer(body);
      }
      syncDownloadProgressInContainer(body);
      if (pendingDrawerScrollRestore && pendingDrawerScrollRestore.relPath === preview.relPath) {
        const targetTop = pendingDrawerScrollRestore.scrollTop;
        pendingDrawerScrollRestore = null;
        if (typeof body.scrollTop === 'number') body.scrollTop = targetTop;
      }
      return;
    }

    body.dataset.dshPreviewKey = '';
    if (drawerChangedFilesSessionId && drawerChangedFilesSessionId === found.session.id) {
      const files = Array.isArray(found.session.changedFiles) ? found.session.changedFiles : [];
      const changedKey = `changed:${found.session.id}:${files.length}:${computeChangedFilesMeta(files).sig}`;
      if (body.dataset.dshDrawerListKey === changedKey && body.querySelector('.breadcrumbs-bar')) return;
      body.dataset.dshDrawerListKey = changedKey;
      const meta = computeChangedFilesMeta(files);
      teardownMediaElementsIn(body);
      body.innerHTML = `
        <div class="breadcrumbs-bar" style="justify-content:space-between;gap:8px;">
          <span style="font-weight:700;color:var(--text);">📝 本会话改动文件 (${files.length}) <span class="agy-file-diff" style="margin-left:6px;"><span class="add">+${meta.totalAdd}</span><span class="del">-${meta.totalDel}</span></span></span>
          <button type="button" class="icon-pill-btn" onclick="openInChatFileDrawer()">📂 浏览全部目录</button>
        </div>
        <div>
          ${files.map(fc => {
        const encFcPath = encodeURIComponent(fc.path || fc.name || '').replace(/'/g, '%27');
        return `
              <div class="file-row" onclick="openChatFileLink('${encFcPath}')">
                <div class="file-row-left" style="min-width:0;flex:1;">
                  <span class="agy-file-diff" style="min-width:56px;"><span class="add">+${Number(fc.added || 0)}</span><span class="del">-${Number(fc.removed || 0)}</span></span>
                  <div style="min-width:0;overflow:hidden;">
                    <div style="font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(fc.name || '')}</div>
                    <div style="font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(fc.displayPath || fc.path || '')}</div>
                  </div>
                </div>
                <span style="font-size:12px;color:var(--primary);font-weight:600;flex-shrink:0;">打开 ›</span>
              </div>
            `;
      }).join('') || `<div style="padding:36px;text-align:center;color:var(--muted);">暂无文件改动记录</div>`}
        </div>
      `;
      applyLangToDom(body, getLangPref());
      return;
    }

    const entries = listing?.entries || [];
    const loadingDir = fileLoading && fileLoading.hostId === host.hostId && fileLoading.drawer;
    const rootCwd = listing?.rootCwd || fileProjectCwd;
    const activeSubDir = loadingDir ? (fileLoading.subDir || '') : (listing?.subDir || '');
    const drawerListKey = `${host.hostId}:${rootCwd}:${activeSubDir}:${loadingDir ? 1 : 0}:${listing?.at || 0}:${entries.length}`;
    if (body.dataset.dshDrawerListKey === drawerListKey && body.querySelector('.breadcrumbs-bar')) return;
    body.dataset.dshDrawerListKey = drawerListKey;
    const prevScrollTop = body.scrollTop;
    const crumbs = buildBreadcrumbSegments(activeSubDir);
    const hostId = escJsStr(host.hostId);
    const sessionId = escJsStr(found.session.id);

    teardownMediaElementsIn(body);
    body.innerHTML = `
        <div class="breadcrumbs-bar">
          <span class="crumb-link" onclick="requestDirList('${hostId}', '${sessionId}', '${escJsStr(rootCwd)}', '', true)">🏠 ${esc(found.session.project)}</span>
          ${crumbs.map((c, index) => {
      const isLast = index === crumbs.length - 1;
      const sep = '<span style="color:#94a3b8;">/</span>';
      return sep + (isLast
        ? `<span style="font-weight:600;color:var(--text);">${esc(c.name)}</span>`
        : `<span class="crumb-link" onclick="requestDirList('${hostId}', '${sessionId}', '${escJsStr(rootCwd)}', '${escJsStr(c.path)}', true)">${esc(c.name)}</span>`);
    }).join('')}
          ${crumbs.length === 0 ? `<span style="color:#94a3b8;margin-left:auto;font-family:monospace;">${esc(rootCwd)}</span>` : ''}
        </div>
        <div>
          ${loadingDir ? fileLoadingSpinnerHtml(activeSubDir ? `正在读取 ${activeSubDir} …` : '正在读取目录…') : (entries.map(e => `
            <div class="file-row" onclick="clickRealFileEntry('${hostId}', '${sessionId}', '${escJsStr(rootCwd)}', '${escJsStr(e.relPath)}', ${Boolean(e.isDirectory)}, true)">
              <div class="file-row-left">
                <span style="font-size:18px;">${fileEntryIcon(e)}</span>
                <span style="font-weight:500;">${esc(e.name)}</span>
              </div>
              <span style="font-size:12px;color:#94a3b8;">${e.isDirectory ? '目录' : formatBytes(e.size)} ›</span>
            </div>
          `).join('') || `<div style="padding:36px;text-align:center;color:#94a3b8;">正在同步目录文件列表...</div>`)}
        </div>
      `;
    body.scrollTop = prevScrollTop;
  }

  function backFromDrawerPreview() {
    const body = documentRef?.getElementById?.('inChatFileBody');
    teardownMediaElementsIn(body);
    const found = findSessionGlobal(getActiveSessionId());
    if (found?.host) {
      const stack = getPreviewStack(found.host.hostId, true);
      if (stack.length > 0) {
        const parentEntry = stack.pop();
        if (parentEntry?.preview) {
          parentEntry.preview._showInDrawer = true;
          pinnedDrawerPreviewByHost[found.host.hostId] = parentEntry.preview;
          found.host.lastFilePreview = parentEntry.preview;
          pendingDrawerScrollRestore = {
            relPath: parentEntry.preview.relPath || '',
            scrollTop: Number(parentEntry.scrollTop || 0),
          };
          if (body?.dataset) body.dataset.dshPreviewKey = '';
          renderInChatFileDrawerBody();
          return;
        }
      }
      stopDocPreviewSpeechIfActive();
      delete pinnedDrawerPreviewByHost[found.host.hostId];
      if (found.host.lastFilePreview) {
        found.host.lastFilePreview._showInDrawer = false;
      }
    }
    renderInChatFileDrawerBody();
  }

  function teardownDrawerMedia() {
    filePreviewLoadSeq += 1;
    stopDocPreviewSpeechIfActive();
    clearPreviewStack('', true);
    pendingDrawerScrollRestore = null;
    if (filePreviewLoading?.drawer) {
      filePreviewLoading = null;
    }
    const body = documentRef?.getElementById?.('inChatFileBody');
    if (body) {
      teardownMediaElementsIn(body);
      body.dataset.dshPreviewKey = '';
      body.dataset.dshDrawerListKey = '';
      body.innerHTML = '';
    }
    for (const k of Object.keys(pinnedDrawerPreviewByHost)) {
      delete pinnedDrawerPreviewByHost[k];
    }
    for (const h of getHubState()?.hosts || []) {
      if (h?.lastFilePreview) {
        h.lastFilePreview._showInDrawer = false;
      }
    }
  }

  function quoteFileIntoChat(relPath) {
    closeMobileFile();
    const input = documentRef?.getElementById?.('globalPromptInput');
    if (input) {
      input.value = `请查看文件 @${relPath} 并帮我分析：${input.value}`;
      input.focus();
      onComposerInput();
    }
    showToast(`📎 已插入 @${relPath}`);
  }

  async function requestDirList(hostId, agentId, cwd, subDir, inDrawer = false) {
    fileProjectCwd = cwd;
    fileSubDir = subDir;
    const host = (getHubState()?.hosts || []).find(h => h.hostId === hostId);
    if (inDrawer) {
      clearPreviewStack(hostId, true);
      delete pinnedDrawerPreviewByHost[hostId];
    } else {
      clearPreviewStack(hostId, false);
      delete pinnedMainPreviewByHost[hostId];
    }
    if (host?.lastFilePreview) {
      if (inDrawer) host.lastFilePreview._showInDrawer = false;
      else host.lastFilePreview._showInMain = false;
    }
    fileLoading = {
      hostId,
      cwd,
      subDir: subDir || '',
      prevAt: host?.lastFsListing?.at || 0,
      at: now(),
      drawer: inDrawer,
    };
    renderAll();

    try {
      const qp = new URLSearchParams({
        cwd: String(cwd || ''),
        path: String(subDir || ''),
        agentId: String(agentId || ''),
      });
      const fastRes = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/fs/list?${qp.toString()}`);
      const fastData = await fastRes.json().catch(() => null);
      if (fastRes.ok && fastData?.ok) {
        if (host) {
          host.lastFsListing = {
            at: now(),
            agentId: agentId || '',
            rootCwd: fastData.rootCwd || cwd || '',
            subDir: fastData.subDir ?? (subDir || ''),
            entries: fastData.entries || [],
          };
        }
        fileLoading = null;
        renderAll();
        renderFilePanes();
        return;
      }
      if (fastRes.status !== 404 && fastData?.error) {
        fileLoading = null;
        showToast('❌ 读取目录失败：' + fastData.error);
        renderAll();
        return;
      }
    } catch { }

    let failure = '';
    try {
      const out = await dispatchHostCommand(hostId, { type: 'list_files', agentId, cwd, subDir });
      if (out && out.ok === false) failure = out.error || '电脑未接受该指令';
    } catch (err) {
      failure = (err && err.message) || String(err);
    }
    if (failure) {
      fileLoading = null;
      showToast('❌ 读取目录失败：' + failure);
      renderAll();
      return;
    }
    for (let i = 0; i < 22 && fileLoading; i++) {
      await sleepMs(180);
      if (!fileLoading) break;
      const state = await fetchState();
      if (!state.ok) break;
    }
    if (fileLoading) {
      fileLoading = null;
      showToast('⚠️ 读取目录超时：电脑可能离线，请重新点一下目录');
    }
    renderAll();
    renderFilePanes();
  }

  async function clickRealFileEntry(hostId, agentId, cwd, relPath, isDir, inDrawer = false, opts = {}) {
    if (isDir) {
      await requestDirList(hostId, agentId, cwd, relPath, inDrawer);
      return;
    }
    const loadSeq = ++filePreviewLoadSeq;
    const host = (getHubState()?.hosts || []).find(h => h.hostId === hostId);
    const cleanRelPath = String(relPath || '');
    const baseName = cleanRelPath.split('/').filter(Boolean).pop() || cleanRelPath || 'file';
    const listedEntry = (host?.lastFsListing?.entries || []).find(
      e => !e?.isDirectory && (e.relPath === cleanRelPath || e.name === baseName)
    );
    const knownSize = Number(opts?.size ?? listedEntry?.size) || 0;
    const backupRelPath = String(opts?.backupRelPath || '').trim();
    const initialFallbacks = Array.isArray(opts?.fallbackRelPaths)
      ? opts.fallbackRelPaths.map(p => String(p || '').trim()).filter(Boolean)
      : [];
    const retryContext = {
      hostId,
      agentId: agentId || '',
      cwd: cwd || '',
      relPath: cleanRelPath,
      inDrawer: Boolean(inDrawer),
      size: knownSize,
      ...(backupRelPath ? { backupRelPath } : {}),
      ...(initialFallbacks.length > 0 ? { fallbackRelPaths: initialFallbacks } : {}),
    };
    const pinPreviewBox = box => {
      if (host) {
        host.lastFilePreview = box;
      }
      if (inDrawer) {
        pinnedDrawerPreviewByHost[hostId] = box;
      } else {
        pinnedMainPreviewByHost[hostId] = box;
      }
      filePreviewLoading = null;
      renderAll();
      renderFilePanes();
    };
    const pinErrorPreview = errorMessage => {
      const ext = baseName.includes('.') ? '.' + (baseName.split('.').pop() || '').toLowerCase() : '';
      pinPreviewBox({
        at: now(),
        agentId: agentId || '',
        relPath: cleanRelPath,
        name: baseName,
        ext,
        size: knownSize,
        kind: 'error',
        _loadError: String(errorMessage || '读取文件超时，请点击重新加载'),
        _retryContext: retryContext,
        _showInDrawer: Boolean(inDrawer),
        _showInMain: !inDrawer,
      });
    };

    if (!isDemoMode && isImageFileName(cleanRelPath)) {
      const buildRawStream = targetPath => {
        const sq = new URLSearchParams({
          path: String(targetPath || ''),
          ...(cwd ? { cwd: String(cwd) } : {}),
          ...(agentId ? { agentId: String(agentId) } : {}),
        }).toString();
        return `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${sq}`;
      };
      const ext = baseName.includes('.') ? '.' + (baseName.split('.').pop() || '').toLowerCase() : '';
      pinPreviewBox({
        at: now(),
        agentId: agentId || '',
        relPath: cleanRelPath,
        name: baseName,
        ext,
        kind: 'image',
        size: knownSize,
        streamUrl: buildRawStream(cleanRelPath),
        ...(backupRelPath ? { backupStreamUrl: buildRawStream(backupRelPath) } : {}),
        _imgStatus: 'loading',
        _retryContext: retryContext,
        _showInDrawer: Boolean(inDrawer),
        _showInMain: !inDrawer,
      });
      return;
    }

    if (!isDemoMode && isAudioFileName(cleanRelPath)) {
      const sq = new URLSearchParams({
        path: String(cleanRelPath || ''),
        ...(cwd ? { cwd: String(cwd) } : {}),
        ...(agentId ? { agentId: String(agentId) } : {}),
      }).toString();
      const ext = baseName.includes('.') ? '.' + (baseName.split('.').pop() || '').toLowerCase() : '';
      pinPreviewBox({
        at: now(),
        agentId: agentId || '',
        relPath: cleanRelPath,
        name: baseName,
        ext,
        kind: 'audio',
        size: knownSize,
        streamUrl: `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${sq}`,
        _retryContext: retryContext,
        _showInDrawer: Boolean(inDrawer),
        _showInMain: !inDrawer,
      });
      return;
    }

    if (!isDemoMode && isPdfFileName(cleanRelPath)) {
      const buildRawStream = targetPath => {
        const sq = new URLSearchParams({
          path: String(targetPath || ''),
          ...(cwd ? { cwd: String(cwd) } : {}),
          ...(agentId ? { agentId: String(agentId) } : {}),
        }).toString();
        return `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${sq}`;
      };
      pinPreviewBox({
        at: now(),
        agentId: agentId || '',
        relPath: cleanRelPath,
        name: baseName,
        ext: '.pdf',
        mime: 'application/pdf',
        kind: 'pdf',
        size: knownSize,
        streamUrl: buildRawStream(cleanRelPath),
        ...(backupRelPath ? { backupStreamUrl: buildRawStream(backupRelPath) } : {}),
        _retryContext: retryContext,
        _showInDrawer: Boolean(inDrawer),
        _showInMain: !inDrawer,
      });
      return;
    }

    if (!isDemoMode && isOfficePreviewFileName(cleanRelPath)) {
      const buildRawStream = targetPath => {
        const sq = new URLSearchParams({
          path: String(targetPath || ''),
          ...(cwd ? { cwd: String(cwd) } : {}),
          ...(agentId ? { agentId: String(agentId) } : {}),
        }).toString();
        return `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${sq}`;
      };
      const isDocx = isDocxFileName(cleanRelPath);
      const isPptx = isPptxFileName(cleanRelPath);
      const isOldDoc = isLegacyDocFileName(cleanRelPath);
      const officeKind = isDocx ? 'docx' : isPptx ? 'pptx' : 'office_legacy';
      const officeExt = isDocx ? '.docx' : isPptx ? '.pptx' : (isOldDoc ? '.doc' : '.ppt');
      const officeMime = isDocx
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : isPptx
          ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
          : isOldDoc
            ? 'application/msword'
            : 'application/vnd.ms-powerpoint';
      pinPreviewBox({
        at: now(),
        agentId: agentId || '',
        relPath: cleanRelPath,
        name: baseName,
        ext: officeExt,
        mime: officeMime,
        kind: officeKind,
        size: knownSize,
        streamUrl: buildRawStream(cleanRelPath),
        ...(backupRelPath ? { backupStreamUrl: buildRawStream(backupRelPath) } : {}),
        _retryContext: retryContext,
        _showInDrawer: Boolean(inDrawer),
        _showInMain: !inDrawer,
      });
      return;
    }

    filePreviewLoading = {
      hostId,
      relPath: cleanRelPath,
      prevAt: host?.lastFilePreview?.at || 0,
      at: now(),
      drawer: inDrawer,
      seq: loadSeq,
    };
    renderAll();

    const fetchWithTimeout = async (url, timeoutMs = 25000) => {
      const canAbort = typeof AbortController === 'function';
      const ctrl = canAbort ? new AbortController() : null;
      const timer = ctrl
        ? setTimeout(() => {
            try { ctrl.abort(); } catch { }
          }, timeoutMs)
        : null;
      timer?.unref?.();
      try {
        return await apiFetch(url, ctrl ? { signal: ctrl.signal } : {});
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const buildStreamUrlFor = targetPath => {
      const sq = new URLSearchParams({
        path: String(targetPath || ''),
        ...(cwd ? { cwd: String(cwd) } : {}),
        ...(agentId ? { agentId: String(agentId) } : {}),
      }).toString();
      return `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${sq}`;
    };

    let didDiscoverSubdirs = false;
    const discoverSubdirCandidates = async (triedSet, queue) => {
      if (didDiscoverSubdirs || isDemoMode || !cwd || !isRelativeWorkspacePath(cleanRelPath)) {
        return false;
      }
      didDiscoverSubdirs = true;
      try {
        const listQp = new URLSearchParams({
          cwd: String(cwd || ''),
          path: '',
          agentId: String(agentId || ''),
        });
        const listRes = await fetchWithTimeout(`/api/hosts/${encodeURIComponent(hostId)}/fs/list?${listQp.toString()}`, 10000);
        if (loadSeq !== filePreviewLoadSeq || !listRes.ok) return false;
        const listData = await listRes.json().catch(() => null);
        if (loadSeq !== filePreviewLoadSeq || !listData?.ok || !Array.isArray(listData.entries)) return false;
        const firstSegLower = cleanRelPath.includes('/') ? cleanRelPath.split('/')[0].toLowerCase() : '';
        let addedCount = 0;
        for (const entry of listData.entries) {
          if (addedCount >= 6) break;
          if (!entry?.isDirectory || !entry.name) continue;
          const dirName = String(entry.name).trim();
          if (!dirName || dirName.startsWith('.') || SUBDIR_DISCOVERY_SKIP.has(dirName.toLowerCase())) continue;
          if (firstSegLower && dirName.toLowerCase() === firstSegLower) continue;
          const cand = `${dirName}/${cleanRelPath}`;
          if (triedSet.has(cand) || queue.includes(cand)) continue;
          queue.push(cand);
          addedCount += 1;
        }
        return addedCount > 0;
      } catch {
        return false;
      }
    };

    const makeCandidateQueue = () => {
      const queue = [];
      const pushUnique = p => {
        const norm = String(p || '').trim();
        if (norm && !queue.includes(norm)) queue.push(norm);
      };
      pushUnique(cleanRelPath);
      if (backupRelPath) pushUnique(backupRelPath);
      for (const fb of initialFallbacks) pushUnique(fb);
      return queue;
    };

    // Fast single-trip path for HTML files (<= 8 MiB): download the complete gzipped document
    // ONCE via `/fs/stream` (backed by Hub RAM cache), skipping the 256 KiB truncated `/fs/read`
    // round-trip and double-render completely!
    if (!isDemoMode && isHtmlFileName(cleanRelPath) && (!knownSize || knownSize <= 8 * 1024 * 1024)) {
      const htmlQueue = makeCandidateQueue();
      const htmlTried = new Set();
      let lastHostNotFoundErr = '';
      try {
        while (htmlQueue.length > 0) {
          const candPath = htmlQueue.shift();
          htmlTried.add(candPath);
          const streamUrl = buildStreamUrlFor(candPath);
          const streamRes = await fetchWithTimeout(streamUrl, 32000);
          if (loadSeq !== filePreviewLoadSeq) return;
          if (streamRes.ok) {
            const fullHtml = await streamRes.text();
            if (loadSeq !== filePreviewLoadSeq) return;
            let resolvedRelPath = candPath;
            const resolvedHdr = streamRes?.headers?.get?.('x-dsh-resolved-path');
            if (resolvedHdr) {
              try {
                const decoded = decodeURIComponent(String(resolvedHdr)).trim();
                if (decoded) resolvedRelPath = decoded;
              } catch { }
            }
            const sandboxMtHdr = String(streamRes?.headers?.get?.('x-dsh-sandbox-mt') || '').trim();
            const resolvedName = resolvedRelPath.split('/').filter(Boolean).pop() || baseName;
            const ext = resolvedName.includes('.') ? '.' + (resolvedName.split('.').pop() || '').toLowerCase() : '.html';
            const byteLen =
              typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(fullHtml).length : fullHtml.length;
            const canonicalStreamUrl = resolvedRelPath === candPath ? streamUrl : buildStreamUrlFor(resolvedRelPath);
            pinPreviewBox({
              ok: true,
              at: now(),
              agentId: agentId || '',
              relPath: resolvedRelPath,
              name: resolvedName,
              ext,
              kind: 'text',
              size: (resolvedRelPath === cleanRelPath ? knownSize : 0) || byteLen,
              truncated: false,
              _fullHtmlFetched: true,
              _sandboxMediaTicket: sandboxMtHdr,
              content: fullHtml,
              streamUrl: canonicalStreamUrl,
              _retryContext: retryContext,
              _showInDrawer: Boolean(inDrawer),
              _showInMain: !inDrawer,
            });
            return;
          }
          const errJson = await streamRes.json().catch(() => null);
          if (loadSeq !== filePreviewLoadSeq) return;
          if (isHostAnsweredNotFound(streamRes.status, errJson)) {
            lastHostNotFoundErr = String(errJson?.error || '文件或目录不存在');
            if (htmlQueue.length === 0) {
              await discoverSubdirCandidates(htmlTried, htmlQueue);
              if (loadSeq !== filePreviewLoadSeq) return;
            }
            if (htmlQueue.length > 0) continue;
            const notFoundMsg = `${lastHostNotFoundErr}（${cleanRelPath}）`;
            showToast('❌ 未找到文件：' + baseName);
            pinErrorPreview(notFoundMsg);
            return;
          }
          if (streamRes.status !== 404) {
            const errMsg =
              errJson?.error ||
              (streamRes.status === 504
                ? '读取网页超时，电脑响应较慢，请点击重新加载'
                : `读取网页失败（HTTP ${streamRes.status}）`);
            showToast('❌ 读取网页失败：' + errMsg);
            pinErrorPreview(errMsg);
            return;
          }
          // Legacy Hub route-not-found 404 (no host error payload): break to `/fs/read` fallback
          break;
        }
      } catch (err) {
        if (loadSeq !== filePreviewLoadSeq) return;
        if (err && err.name === 'AbortError') {
          const timeoutMsg = '读取网页超时（超过 32 秒未响应），请检查网络或点击重新加载';
          showToast('⚠️ ' + timeoutMsg);
          pinErrorPreview(timeoutMsg);
          return;
        }
      }
    }

    try {
      const readQueue = makeCandidateQueue();
      const readTried = new Set();
      let lastHostNotFoundErr = '';
      while (readQueue.length > 0) {
        const candPath = readQueue.shift();
        readTried.add(candPath);
        const qp = new URLSearchParams({
          cwd: String(cwd || ''),
          path: candPath,
          agentId: String(agentId || ''),
        });
        const fastRes = await fetchWithTimeout(`/api/hosts/${encodeURIComponent(hostId)}/fs/read?${qp.toString()}`, 22000);
        if (loadSeq !== filePreviewLoadSeq) return;
        const fastData = await fastRes.json().catch(() => null);
        if (fastRes.ok && fastData?.ok) {
          const resolvedRel = String(fastData.relPath || candPath);
          const resolvedName = fastData.name || resolvedRel.split('/').filter(Boolean).pop() || baseName;
          pinPreviewBox({
            ...fastData,
            at: now(),
            agentId: agentId || '',
            relPath: resolvedRel,
            name: resolvedName,
            streamUrl: fastData.streamUrl || buildStreamUrlFor(resolvedRel),
            _retryContext: retryContext,
            _showInDrawer: Boolean(inDrawer),
            _showInMain: !inDrawer,
          });
          return;
        }
        if (isHostAnsweredNotFound(fastRes.status, fastData)) {
          lastHostNotFoundErr = String(fastData?.error || '文件或目录不存在');
          if (readQueue.length === 0) {
            await discoverSubdirCandidates(readTried, readQueue);
            if (loadSeq !== filePreviewLoadSeq) return;
          }
          if (readQueue.length > 0) continue;
          const notFoundMsg = `${lastHostNotFoundErr}（${cleanRelPath}）`;
          showToast('❌ 未找到文件：' + baseName);
          pinErrorPreview(notFoundMsg);
          return;
        }
        if (fastRes.status !== 404) {
          const errMsg =
            fastData?.error ||
            (fastRes.status === 504
              ? '读取文件超时，电脑响应较慢，请点击重新加载'
              : `读取文件失败（HTTP ${fastRes.status}）`);
          showToast('❌ 读取文件失败：' + errMsg);
          pinErrorPreview(errMsg);
          return;
        }
        // Legacy Hub route-not-found 404: fall through to legacy `read_file` command
        break;
      }
    } catch (err) {
      if (loadSeq !== filePreviewLoadSeq) return;
      if (err && err.name === 'AbortError') {
        const timeoutMsg = '读取文件超时（超过 22 秒未响应），请检查网络或点击重新加载';
        showToast('⚠️ ' + timeoutMsg);
        pinErrorPreview(timeoutMsg);
        return;
      }
    }

    let failure = '';
    try {
      const out = await dispatchHostCommand(hostId, { type: 'read_file', agentId, cwd, relPath: cleanRelPath });
      if (loadSeq !== filePreviewLoadSeq) return;
      if (out && out.ok === false) failure = out.error || '电脑未接受该指令';
    } catch (err) {
      if (loadSeq !== filePreviewLoadSeq) return;
      failure = (err && err.message) || String(err);
    }
    if (failure) {
      showToast('❌ 读取文件失败：' + failure);
      pinErrorPreview(failure);
      return;
    }
    const legacyDeadline = now() + 15000;
    for (let i = 0; i < 30 && now() < legacyDeadline && filePreviewLoading && loadSeq === filePreviewLoadSeq; i++) {
      await sleepMs(250);
      if (!filePreviewLoading || loadSeq !== filePreviewLoadSeq) break;
      const state = await fetchState({ silent: true });
      if (loadSeq !== filePreviewLoadSeq) return;
      if (!state.ok) continue;
    }
    if (loadSeq !== filePreviewLoadSeq) return;
    if (filePreviewLoading) {
      showToast('⚠️ 读取文件超时，可在当前页点重新加载');
      pinErrorPreview('等待电脑响应超时（可能网络较慢或电脑暂时忙碌），请点击下方按钮重试');
      return;
    }
    renderAll();
    renderFilePanes();
  }

  function renderFilePanes() {
    if (desktopStageMode !== 'code') return;
    const pane = documentRef?.getElementById?.('desktopStageCodePane');
    if (!pane || pane.style.display === 'none') return;
    renderFilesTab(pane);
  }

  function cancelFilePreviewLoading() {
    const prevLoading = filePreviewLoading;
    filePreviewLoadSeq += 1;
    filePreviewLoading = null;
    if (prevLoading?.hostId) {
      const inDrawer = Boolean(prevLoading.drawer);
      const stack = getPreviewStack(prevLoading.hostId, inDrawer);
      if (stack.length > 0) {
        const parentEntry = stack.pop();
        if (parentEntry?.preview) {
          const host = (getHubState()?.hosts || []).find(h => h.hostId === prevLoading.hostId);
          if (inDrawer) {
            parentEntry.preview._showInDrawer = true;
            pinnedDrawerPreviewByHost[prevLoading.hostId] = parentEntry.preview;
            pendingDrawerScrollRestore = {
              relPath: parentEntry.preview.relPath || '',
              scrollTop: Number(parentEntry.scrollTop || 0),
            };
          } else {
            parentEntry.preview._showInMain = true;
            pinnedMainPreviewByHost[prevLoading.hostId] = parentEntry.preview;
            pendingMainScrollRestore = {
              relPath: parentEntry.preview.relPath || '',
              scrollTop: Number(parentEntry.scrollTop || 0),
            };
          }
          if (host) host.lastFilePreview = parentEntry.preview;
        }
      }
    }
    renderAll();
    renderFilePanes();
  }

  function renderFilesTab(container = documentRef?.getElementById?.('mainViewport')) {
    if (!container) return;
    const hosts = getHubState()?.hosts || [];
    const currentHostId = getCurrentHostId();
    const host = currentHostId === 'ALL_HOSTS'
      ? (
        (filePreviewLoading && !filePreviewLoading.drawer && hosts.find(h => h.hostId === filePreviewLoading.hostId)) ||
        hosts.find(h => pinnedMainPreviewByHost[h.hostId]?._showInMain) ||
        hosts[0]
      )
      : hosts.find(h => h.hostId === currentHostId);
    if (!host) {
      if (getHubState()?.role === 'member') {
        container.innerHTML = `
          <div style="padding:48px 20px;text-align:center;">
            <div style="font-size:32px;margin-bottom:8px;">📂</div>
            <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">暂无可浏览的共享电脑</div>
            <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;">请确认管理员分配的电脑在线后刷新重试</div>
          </div>
        `;
      } else {
        container.innerHTML = `
          <div style="padding:48px 20px;text-align:center;">
            <div style="font-size:32px;margin-bottom:8px;">💻</div>
            <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">还没有接入电脑</div>
            <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;">请先在电脑终端执行一行安装命令接入本机，即可远程浏览项目代码与文件</div>
            <button class="pill-action-btn primary" onclick="switchTab('chats')">👉 去查看一行接入命令</button>
          </div>
        `;
      }
      return;
    }
    reconcileFileLoading(host);
    const projects = getHostProjects(host);
    if (!fileProjectCwd && projects[0]) {
      fileProjectCwd = projects[0].cwd;
    }
    const firstSession = (host.bridgeState?.tasks || []).find(t => t.cwd === fileProjectCwd) || (host.bridgeState?.tasks || [])[0];
    const agentId = firstSession?.id || '';

    const preview = pinnedMainPreviewByHost[host.hostId] || (host.lastFilePreview?._showInMain ? host.lastFilePreview : null);
    const previewLoading = filePreviewLoading
      && filePreviewLoading.hostId === host.hostId
      && !filePreviewLoading.drawer;
    if (previewLoading) {
      teardownMediaElementsIn(container);
      container.dataset.dshPreviewKey = '';
      const loadingName = String(filePreviewLoading.relPath || '').split('/').filter(Boolean).pop() || '文件';
      const loadingParent = peekPreviewParent(host.hostId, false);
      const loadingBackLabel = loadingParent ? formatBackToParentLabel(loadingParent) : '‹ 返回文件列表';
      const loadingBackCls = loadingParent ? 'back-btn back-to-doc-pill' : 'back-btn';
      container.innerHTML = `
          <div class="breadcrumbs-bar" style="justify-content:space-between;">
            <button class="${loadingBackCls}" style="font-size:13.5px;display:inline-flex !important;" onclick="cancelFilePreviewLoading()">${esc(loadingBackLabel)}</button>
            <span style="font-weight:700;color:var(--text);">${esc(loadingName)}</span>
            <span style="width:72px;"></span>
          </div>
          <div style="padding:16px 12px;background:#0f172a;min-height:calc(100% - 44px);">
            ${fileLoadingSpinnerHtml('正在读取文件内容…')}
          </div>
        `;
      return;
    }

    if (preview && preview._showInMain) {
      container.dataset.dshFilesListKey = '';
      void ensureTextPreviewLoaded(host.hostId, preview);
      if (isHtmlFileName(preview.name || preview.relPath || '')) {
        void ensureHtmlPreviewFullLoaded(host.hostId, preview);
      }
      const kind = previewKind(preview);
      const mt = getHubState()?.mediaTicket || '';
      const isMarkdown = kind === 'text' && /\.(md|markdown|mdx)$/i.test(preview.name || preview.relPath || '');
      const isHtml = kind === 'text' && isHtmlFileName(preview.name || preview.relPath || '');
      const rawMdMode = Boolean(windowRef && windowRef.__dshRawMdPreview);
      const rawHtmlMode = Boolean(windowRef && windowRef.__dshRawHtmlPreview);
      const stableStamp = (kind === 'image' || kind === 'pdf' || kind === 'docx' || kind === 'pptx') && preview.streamUrl
        ? `r${preview._reloadNonce || 0}`
        : `${preview.at || 0}:r${preview._reloadNonce || 0}`;
      const activeVideoQ = kind === 'video' ? resolveEffectiveVideoQuality(preview) : '';
      const effectiveTheme = getEffectiveTheme();
      const isAgyHtml = isHtml && isAntigravityGenerativeUiHtml(preview.content || '');
      const mainParentEntry = peekPreviewParent(host.hostId, false);
      const mainParentSig = mainParentEntry ? (mainParentEntry.title || mainParentEntry.preview?.relPath || '1') : '';
      const previewKey = `${stableStamp}:${preview.relPath || ''}:${kind}:${preview._origImage ? 1 : 0}:${preview._transcodeVideo ? 1 : 0}:${preview._rawVideo ? 1 : 0}:${activeVideoQ}:${isMarkdown ? (rawMdMode ? 'raw' : 'md') : ''}:${isHtml ? (rawHtmlMode ? 'raw-html' : 'html') : ''}:${isAgyHtml ? effectiveTheme : ''}:${mainParentSig}:${(preview.content || '').length}:${preview._loadError || ''}`;
      if (container.dataset.dshPreviewKey === previewKey && container.querySelector('.file-preview-body')) return;
      container.dataset.dshPreviewKey = previewKey;
      const needNumberedSource = kind === 'text' && !(isHtml && !rawHtmlMode) && !(isMarkdown && !rawMdMode);
      const numberedHtml = needNumberedSource ? buildNumberedSourceHtml(preview.content || '') : '';
      const canToggleOrigImg =
        kind === 'image' &&
        Boolean(preview.streamUrl) &&
        !/\.(svg|gif)$/i.test(preview.name || '') &&
        (!preview.size || preview.size > 120 * 1024);
      const dlUrl = resolvePreviewDownloadUrl(host.hostId, preview, mt, fileProjectCwd || firstSession?.cwd || '', agentId || '');
      const dlKey = dlUrl ? buildMediaDownloadKey(dlUrl) : '';
      const dlBytes = Number(preview.size || 0);
      const headerExportBtnHtml = buildHeaderExportBtnHtml(host.hostId, preview, kind, dlUrl, mt, false);
      const videoMetaUi = kind === 'video' ? describeVideoPreviewStatus(preview) : null;
      const htmlFitMode = (windowRef && windowRef.__dshHtmlFitMode === 'actual') ? 'actual' : 'fit';
      const htmlBg = isAgyHtml ? (effectiveTheme === 'dark' ? '#0f172a' : '#ffffff') : '#0f172a';
      const builtHtmlDoc = isHtml && !rawHtmlMode
        ? buildSandboxedHtmlSrcdoc(preview.content || '', {
          hostId: host.hostId,
          relPath: preview.relPath || preview.name || '',
          cwd: fileProjectCwd || firstSession?.cwd || '',
          agentId: preview.agentId || agentId || '',
          mediaTicket: preview._sandboxMediaTicket || preview.sandboxMediaTicket || '',
          origin: locationRef ? locationRef.origin : '',
          fitMode: htmlFitMode,
          lang: getLangPref(),
          theme: effectiveTheme,
        })
        : '';
      const previewBodyHtml = kind === 'error'
        ? buildPreviewErrorBodyHtml(preview, host.hostId, false)
        : kind === 'video'
        ? `<div class="file-preview-body" style="padding:18px 14px;background:#0f172a;min-height:calc(100% - 44px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;">
               <video class="file-preview-video" data-hls-src="${esc(videoHlsSrc(preview, mt))}" data-fallback-src="${esc(videoPreviewSrc(preview, mt))}" data-video-bytes="${Number(preview.size || 0)}" data-video-quality="${esc(activeVideoQ)}" ${preview._resumeAtSec ? `data-resume-at-sec="${Number(preview._resumeAtSec)}"` : ''} ${preview._resumeAutoPlay ? 'data-resume-auto-play="1"' : ''} data-dsh-universal-direct="${preview.videoProbe?.universalDirectPlay ? '1' : '0'}" controls playsinline webkit-playsinline preload="metadata" onplay="onSmartVideoPlay(this)" onpause="onSmartVideoPauseOrEnd(this)" onended="onSmartVideoPauseOrEnd(this)" onloadedmetadata="onSmartVideoLoadedMeta(this)" onerror="onSmartVideoError(this)"></video>
               <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;">
                 <span data-dsh-video-status="1" style="font-size:12px;color:#94a3b8;">🎬 ${esc(formatBytes(preview.size))} · ${esc(videoMetaUi.badge)}</span>
                 ${buildVideoQualityControlsHtml(host.hostId, videoMetaUi, false)}
                 ${dlUrl ? `<button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${dlBytes}" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'video.mp4')}', this)">⬇️ 保存/分享视频</button>` : ''}
               </div>
               ${dlKey ? `<div class="media-download-progress-slot" data-dsh-download-slot="${esc(dlKey)}"></div>` : ''}
             </div>`
        : kind === 'image'
          ? buildPreviewImageBodyHtml(preview, host.hostId, false, mt, dlUrl, canToggleOrigImg)
          : kind === 'audio'
            ? buildPreviewAudioBodyHtml(preview, mt, dlUrl, false)
            : kind === 'pdf'
              ? buildPreviewPdfBodyHtml(preview, host.hostId, mt, dlUrl, false)
              : (kind === 'docx' || kind === 'pptx' || kind === 'office_legacy')
                ? buildPreviewOfficeBodyHtml(preview, host.hostId, mt, dlUrl, false, kind)
                : kind === 'binary'
            ? `<div class="file-preview-body" style="padding:36px 16px;background:#0f172a;color:#94a3b8;min-height:calc(100% - 44px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;">
                   <div style="font-size:36px;">📦</div>
                   <div style="font-size:14.5px;font-weight:600;color:#e2e8f0;">${esc(preview.name)}</div>
                   <div style="font-size:13px;">二进制文件（${esc(formatBytes(preview.size))}），不支持直接文本预览</div>
                   ${dlUrl ? `<button type="button" class="media-toolbar-pill" data-dsh-dl-key="${esc(dlKey)}" data-dl-bytes="${dlBytes}" onclick="downloadPreviewMedia('${escJsStr(dlUrl)}', '${escJsStr(preview.name || 'file')}', this)">⬇️ 保存/分享文件</button>` : ''}
                   ${dlKey ? `<div class="media-download-progress-slot" data-dsh-download-slot="${esc(dlKey)}"></div>` : ''}
                 </div>`
            : (isHtml && !rawHtmlMode)
              ? `<div class="file-preview-body html-sandbox-preview${isAgyHtml ? ' is-agy-ui' : ''}" style="padding:0;background:${htmlBg};min-height:calc(100% - 44px);">
                   <iframe data-dsh-html-frame="1" title="${esc(preview.name || 'HTML Preview')}" sandbox="allow-scripts allow-forms allow-modals allow-popups" referrerpolicy="no-referrer" style="width:100%;height:calc(100dvh - 140px);min-height:460px;border:none;background:${htmlBg};display:block;"></iframe>
                 </div>`
              : (isMarkdown && !rawMdMode)
                ? `<div class="file-preview-body walkthrough-md-preview md-body" style="padding:16px 14px;background:var(--surface, #ffffff);color:var(--text, #0f172a);min-height:calc(100% - 44px);overflow-x:auto;">
                     ${formatAssistantText(preview.content || '')}
                   </div>`
                : `<div class="file-preview-body" style="padding:14px 12px;background:#0f172a;color:#f8fafc;min-height:calc(100% - 44px);overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;line-height:1.65;">
                     ${numberedHtml}
                   </div>`;
      teardownMediaElementsIn(container);
      const mainBackLabel = mainParentEntry ? formatBackToParentLabel(mainParentEntry) : '‹ 返回文件列表';
      const mainBackCls = mainParentEntry ? 'back-btn back-to-doc-pill' : 'back-btn';
      const mainMdDocKey = isMarkdown ? `doc:${host.hostId}:${preview.relPath || preview.name || ''}` : '';
      const mainMdSpeakControlsHtml = isMarkdown ? renderDocPreviewSpeechControlsHtml(mainMdDocKey, host.hostId, false) : '';
      container.innerHTML = `
          <div class="breadcrumbs-bar file-preview-header-bar">
            <button class="${mainBackCls}" style="font-size:13.5px;display:inline-flex !important;flex-shrink:0;" onclick="closeMainFilePreview('${escJsStr(host.hostId)}')">${esc(mainBackLabel)}</button>
            <span class="file-preview-header-name" title="${esc(preview.name)}">${esc(preview.name)}</span>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              ${isHtml && !rawHtmlMode ? `<button class="icon-pill-btn" data-html-fit-btn="1" title="切换适配屏幕或 1:1 拖动" onclick="toggleHtmlFitMode()">${htmlFitMode === 'actual' ? '📐 适配' : '🔍 1:1'}</button>` : ''}
              ${isHtml ? `<button class="icon-pill-btn" style="color:var(--primary);border-color:#bfdbfe;background:var(--primary-soft);" onclick="openFullscreenHtmlFromPreview('${escJsStr(host.hostId)}', false)">⛶ 全屏体验</button><button class="icon-pill-btn" onclick="toggleHtmlPreviewMode()">${rawHtmlMode ? '🌐 预览' : '</> 源码'}</button>` : ''}
              ${mainMdSpeakControlsHtml}
              ${isMarkdown ? `<button class="icon-pill-btn" onclick="toggleMdPreviewMode()">${rawMdMode ? '📖 渲染' : '</> 源码'}</button>` : ''}
              ${headerExportBtnHtml}
              ${kind !== 'text' ? '' : `<button class="icon-pill-btn" onclick="copyMainFilePreviewContent('${escJsStr(host.hostId)}')">📋 复制</button>`}
              <button class="icon-pill-btn" style="color:var(--primary);border-color:#bfdbfe;background:var(--primary-soft);" onclick="askAiAboutFile('${escJsStr(host.hostId)}', '${escJsStr(fileProjectCwd)}', '${escJsStr(preview.relPath || preview.name)}')">💬 让 AI 分析</button>
            </div>
          </div>
          ${previewBodyHtml}
        `;
      if (isHtml && !rawHtmlMode) {
        const htmlFrame = container.querySelector?.('iframe[data-dsh-html-frame="1"]');
        if (htmlFrame) htmlFrame.srcdoc = builtHtmlDoc;
      } else if (isMarkdown && !rawMdMode) {
        if (firstSession) {
          void hydrateInlineChatImages({ ...firstSession, hostId: host.hostId }, container, { docBaseRelPath: preview.relPath || '' });
        }
        void hydrateMermaidDiagramsIn(container);
      } else if (kind === 'video') {
        delete preview._resumeAtSec;
        delete preview._resumeAutoPlay;
        const vidEl = container.querySelector('video.file-preview-video');
        if (vidEl) void mountSmartVideoElement(vidEl);
      } else if (kind === 'image') {
        syncMountedPreviewImage(container);
      } else if (kind === 'pdf') {
        void mountPreviewPdfViewer(container);
      } else if (kind === 'docx' || kind === 'pptx') {
        void mountPreviewOfficeViewer(container);
      }
      syncDownloadProgressInContainer(container);
      if (pendingMainScrollRestore && pendingMainScrollRestore.relPath === preview.relPath) {
        const targetTop = pendingMainScrollRestore.scrollTop;
        pendingMainScrollRestore = null;
        if (typeof container.scrollTop === 'number') container.scrollTop = targetTop;
      }
      return;
    }

    container.dataset.dshPreviewKey = '';
    const listing = host.lastFsListing;
    const entries = listing?.entries || [];
    const loadingDir = fileLoading && fileLoading.hostId === host.hostId && !fileLoading.drawer;
    const rootCwd = listing?.rootCwd || fileProjectCwd;
    const activeSubDir = loadingDir ? (fileLoading.subDir || '') : (listing?.subDir || '');
    const filesListKey = `${host.hostId}:${fileProjectCwd}:${rootCwd}:${activeSubDir}:${loadingDir ? 1 : 0}:${listing?.at || 0}:${entries.length}:${projects.map(p => p.cwd).join(',')}`;
    if (container.dataset.dshFilesListKey === filesListKey && container.querySelector('.breadcrumbs-bar')) return;
    container.dataset.dshFilesListKey = filesListKey;
    const dirNavKey = `${host.hostId}:${rootCwd}:${activeSubDir}`;
    const sameDirAsBefore = container.dataset.dshDirNavKey === dirNavKey;
    container.dataset.dshDirNavKey = dirNavKey;
    const prevScrollTop = sameDirAsBefore ? container.scrollTop : 0;
    const crumbs = buildBreadcrumbSegments(activeSubDir);

    const projectPillsHtml = `
        <div class="filter-strip" style="border-bottom:1px solid var(--hairline);">
          ${projects.map(p => `
            <button class="filter-pill ${p.cwd === fileProjectCwd ? 'active' : ''}" onclick="requestDirList('${escJsStr(host.hostId)}', '${escJsStr(agentId)}', '${escJsStr(p.cwd)}', '')">📁 ${esc(p.name)}</button>
          `).join('')}
        </div>
      `;

    const breadcrumbHtml = `
        <div class="breadcrumbs-bar">
          <span class="crumb-link" onclick="requestDirList('${escJsStr(host.hostId)}', '${escJsStr(agentId)}', '${escJsStr(rootCwd)}', '')">🏠 根目录</span>
          ${crumbs.map((c, index) => {
      const isLast = index === crumbs.length - 1;
      const sep = '<span style="color:#94a3b8;">/</span>';
      return sep + (isLast
        ? `<span style="font-weight:600;color:var(--text);">${esc(c.name)}</span>`
        : `<span class="crumb-link" onclick="requestDirList('${escJsStr(host.hostId)}', '${escJsStr(agentId)}', '${escJsStr(rootCwd)}', '${escJsStr(c.path)}')">${esc(c.name)}</span>`);
    }).join('')}
          ${crumbs.length === 0 ? `<span style="color:#94a3b8;margin-left:auto;font-family:monospace;">${esc(rootCwd)}</span>` : ''}
        </div>
      `;

    const listHtml = loadingDir
      ? fileLoadingSpinnerHtml(activeSubDir ? `正在读取 ${activeSubDir} …` : '正在读取目录…')
      : (entries.map(e => `
        <div class="file-row" onclick="clickRealFileEntry('${escJsStr(host.hostId)}', '${escJsStr(agentId)}', '${escJsStr(listing?.rootCwd || fileProjectCwd)}', '${escJsStr(e.relPath)}', ${Boolean(e.isDirectory)}, false)">
          <div class="file-row-left">
            <span style="font-size:18px;">${fileEntryIcon(e)}</span>
            <span style="font-weight:500;">${esc(e.name)}</span>
          </div>
          <span style="font-size:12px;color:#94a3b8;">${e.isDirectory ? '目录' : formatBytes(e.size)} ›</span>
        </div>
      `).join('') || `<div style="padding:36px;text-align:center;color:#94a3b8;">点击上方项目胶囊加载远程目录...</div>`);

    teardownMediaElementsIn(container);
    container.innerHTML = projectPillsHtml + breadcrumbHtml + `<div>${listHtml}</div>`;
    container.scrollTop = prevScrollTop;
  }

  function closeMainFilePreview(hostId) {
    const mainVp = documentRef?.getElementById?.('mainViewport');
    const codePane = documentRef?.getElementById?.('desktopStageCodePane');
    teardownMediaElementsIn(mainVp);
    teardownMediaElementsIn(codePane);
    const stack = getPreviewStack(hostId, false);
    const host = (getHubState()?.hosts || []).find(h => h.hostId === hostId);
    if (stack.length > 0) {
      const parentEntry = stack.pop();
      if (parentEntry?.preview) {
        parentEntry.preview._showInMain = true;
        pinnedMainPreviewByHost[hostId] = parentEntry.preview;
        if (host) host.lastFilePreview = parentEntry.preview;
        pendingMainScrollRestore = {
          relPath: parentEntry.preview.relPath || '',
          scrollTop: Number(parentEntry.scrollTop || 0),
        };
        if (mainVp?.dataset) mainVp.dataset.dshPreviewKey = '';
        if (codePane?.dataset) codePane.dataset.dshPreviewKey = '';
        renderAll();
        renderFilePanes();
        return;
      }
    }
    stopDocPreviewSpeechIfActive();
    delete pinnedMainPreviewByHost[hostId];
    if (host?.lastFilePreview) host.lastFilePreview._showInMain = false;
    renderAll();
    renderFilePanes();
  }

  function askAiAboutFile(hostId, cwd, fileName) {
    if (desktopStageMode === 'code') switchDesktopStage('chat');
    switchTab('chats');
    setNewTaskDraftTarget(hostId, cwd);
    openNewTaskSheet();
    const input = documentRef?.getElementById?.('newTaskInput');
    if (input) input.value = `请帮我阅读并分析 @${fileName} 文件，看看有没有可以优化的地方：`;
  }

  function switchDesktopStage(mode) {
    desktopStageMode = mode;
    documentRef?.getElementById?.('stageBtnChat')?.classList?.toggle('active', mode === 'chat');
    documentRef?.getElementById?.('stageBtnCode')?.classList?.toggle('active', mode === 'code');

    const chatBox = documentRef?.getElementById?.('chatMessages');
    const composer = documentRef?.getElementById?.('chatComposerBar');
    const codePane = documentRef?.getElementById?.('desktopStageCodePane');

    if (mode === 'code') {
      if (chatBox) chatBox.style.display = 'none';
      if (composer) composer.style.display = 'none';
      renderAttachmentStrip('chat');
      if (codePane) codePane.style.display = 'block';
      const found = findSessionGlobal(getActiveSessionId());
      if (found) {
        fileProjectCwd = found.session.cwd;
        void requestDirList(found.session.hostId, found.session.id, found.session.cwd, '');
      }
      if (codePane) renderFilesTab(codePane);
    } else {
      if (chatBox) chatBox.style.display = 'flex';
      if (composer) composer.style.display = 'flex';
      if (codePane) codePane.style.display = 'none';
      renderAttachmentStrip('chat');
    }
  }

  function preservePreviewUiState(nextState) {
    const prevHosts = getHubState()?.hosts || [];
    for (const host of nextState?.hosts || []) {
      const prevHostObj = prevHosts.find(h => h.hostId === host.hostId);
      const prevListing = prevHostObj?.lastFsListing;
      if (prevListing && (!host.lastFsListing || (prevListing.at || 0) >= (host.lastFsListing.at || 0))) {
        host.lastFsListing = prevListing;
      }
      const prev = prevHostObj?.lastFilePreview;
      const next = host.lastFilePreview;
      if (prev && (!next || (prev.at || 0) > (next.at || 0))) {
        host.lastFilePreview = prev;
      } else if (prev && next && prev.at === next.at && prev.relPath === next.relPath) {
        next._showInMain = Boolean(prev._showInMain);
        next._showInDrawer = Boolean(prev._showInDrawer);
        next._origImage = Boolean(prev._origImage);
        next._transcodeVideo = Boolean(prev._transcodeVideo);
        next._rawVideo = Boolean(prev._rawVideo);
        if (prev._videoQuality) next._videoQuality = prev._videoQuality;
        if (!next.videoProbe && prev.videoProbe) next.videoProbe = prev.videoProbe;
        if (!next.streamUrl && prev.streamUrl) next.streamUrl = prev.streamUrl;
        if ((next.content === undefined || prev._fullHtmlFetched) && prev.content !== undefined) {
          next.content = prev.content;
          if (prev._fullHtmlFetched) {
            next._fullHtmlFetched = true;
            next.kind = 'text';
            next.truncated = false;
          }
        }
      }
      const syncPinned = (pinnedMapObj, flagKey) => {
        const pinned = pinnedMapObj[host.hostId];
        if (
          pinned &&
          !pinned._loadError &&
          !(
            (pinned.kind === 'image' || pinned.kind === 'pdf' || pinned.kind === 'docx' || pinned.kind === 'pptx') &&
            pinned.streamUrl
          ) &&
          next &&
          next.relPath === pinned.relPath &&
          next.at >= (pinned.at || 0)
        ) {
          if ((next.content === undefined || pinned._fullHtmlFetched) && pinned.content !== undefined) {
            next.content = pinned.content;
            if (pinned._fullHtmlFetched) {
              next._fullHtmlFetched = true;
              next.kind = 'text';
              next.truncated = false;
            }
          }
          if (!next.streamUrl && pinned.streamUrl) next.streamUrl = pinned.streamUrl;
          if (!next.backupStreamUrl && pinned.backupStreamUrl) next.backupStreamUrl = pinned.backupStreamUrl;
          if (!next.videoProbe && pinned.videoProbe) next.videoProbe = pinned.videoProbe;
          if (pinned._retryContext) next._retryContext = pinned._retryContext;
          if (pinned._reloadNonce) next._reloadNonce = pinned._reloadNonce;
          if (pinned._imgStatus) next._imgStatus = pinned._imgStatus;
          if (pinned._imgDims) next._imgDims = pinned._imgDims;
          next._origImage = Boolean(pinned._origImage);
          next._transcodeVideo = Boolean(pinned._transcodeVideo);
          next._rawVideo = Boolean(pinned._rawVideo);
          if (pinned._videoQuality) next._videoQuality = pinned._videoQuality;
          next[flagKey] = true;
          pinnedMapObj[host.hostId] = next;
        }
      };
      syncPinned(pinnedDrawerPreviewByHost, '_showInDrawer');
      syncPinned(pinnedMainPreviewByHost, '_showInMain');
    }
  }

  return {
    artifactsExpandedSessionIds,
    filesExpandedSessionIds,
    filesCardReviewedSigBySession,
    pinnedDrawerPreviewByHost,
    pinnedMainPreviewByHost,
    getDesktopStageMode: () => desktopStageMode,
    getFileProjectCwd: () => fileProjectCwd,
    setFileProjectCwd: cwd => { fileProjectCwd = String(cwd || ''); },
    clearDrawerChangedFiles: () => { drawerChangedFilesSessionId = null; },
    teardownDrawerMedia,
    getPinnedPreviewTarget,
    getPreviewImageGallery,
    pinDrawerOptimisticPreview,
    toggleSpeakFilePreview,
    toggleSessionArtifactsCard,
    toggleFilesChangedCard,
    reviewFilesChangedCard,
    openChangedFilesDrawer,
    openInChatFileDrawer,
    openChatFileLink,
    ensureTextPreviewLoaded,
    ensureHtmlPreviewFullLoaded,
    syncMountedPreviewImage,
    onPreviewImageLoad,
    onPreviewImageError,
    retryFilePreview,
    toggleOriginalPreviewImage,
    reconcileFileLoading,
    renderInChatFileDrawerBody,
    backFromDrawerPreview,
    quoteFileIntoChat,
    requestDirList,
    clickRealFileEntry,
    renderFilePanes,
    cancelFilePreviewLoading,
    renderFilesTab,
    closeMainFilePreview,
    askAiAboutFile,
    switchDesktopStage,
    preservePreviewUiState,
  };
}
