// Sandboxed fullscreen HTML & Markdown preview mode controller.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc } from '../utils/format.ts';
import {
  buildSandboxedHtmlSrcdoc,
  escapeSrcdocAttr,
  isAntigravityGenerativeUiHtml,
} from '../utils/filePreview.ts';
import { applyLangToDom } from '../utils/i18n.js';

export function createHtmlSandboxController(deps = {}) {
  const {
    getHubState = () => ({}),
    getLangPref = () => 'zh',
    getEffectiveTheme = () => 'light',
    getActiveSessionId = () => '',
    getFileProjectCwd = () => '',
    findSessionGlobal = () => null,
    getPinnedPreviewTarget = () => null,
    ensureHtmlPreviewFullLoaded = async () => {},
    trackOverlay = () => {},
    dismissOverlay = () => {},
    showToast = () => {},
    renderAll = () => {},
    renderFilePanes = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    locationRef = typeof location !== 'undefined' ? location : null,
  } = deps;

  let activeHtmlOverlay = null;

  function toggleMdPreviewMode() {
    if (windowRef) windowRef.__dshRawMdPreview = !windowRef.__dshRawMdPreview;
    renderAll();
    renderFilePanes();
  }

  function toggleHtmlPreviewMode() {
    if (windowRef) windowRef.__dshRawHtmlPreview = !windowRef.__dshRawHtmlPreview;
    renderAll();
    renderFilePanes();
  }

  function syncHtmlFitButtons(mode) {
    if (!documentRef || typeof documentRef.querySelectorAll !== 'function') return;
    const isActual = mode === 'actual';
    const label = getLangPref() === 'en'
      ? (isActual ? '📐 Fit' : '🔍 1:1')
      : (isActual ? '📐 适配' : '🔍 1:1');
    documentRef.querySelectorAll('[data-html-fit-btn="1"]').forEach(btn => {
      btn.textContent = label;
    });
  }

  function toggleHtmlFitMode() {
    const nextMode = windowRef && windowRef.__dshHtmlFitMode === 'actual' ? 'fit' : 'actual';
    if (windowRef) windowRef.__dshHtmlFitMode = nextMode;
    syncHtmlFitButtons(nextMode);
    if (documentRef && typeof documentRef.querySelectorAll === 'function') {
      documentRef.querySelectorAll('iframe[data-dsh-html-frame="1"]').forEach(frame => {
        try {
          frame.contentWindow?.postMessage({ type: 'dsh:html-fit-mode', mode: nextMode }, '*');
        } catch { }
      });
    }
    showToast(nextMode === 'actual' ? '🔍 已切为 1:1 原尺寸（可单指拖动细看）' : '📐 已自动适配屏幕完整显示');
  }

  function rawCloseFullscreenHtmlPreview() {
    activeHtmlOverlay = null;
    const overlay = documentRef?.getElementById?.('htmlPreviewOverlay');
    const body = documentRef?.getElementById?.('htmlPreviewOverlayBody');
    if (body) body.innerHTML = '';
    if (overlay) overlay.style.display = 'none';
  }

  function renderFullscreenHtmlOverlay() {
    const overlay = documentRef?.getElementById?.('htmlPreviewOverlay');
    const body = documentRef?.getElementById?.('htmlPreviewOverlayBody');
    const titleEl = documentRef?.getElementById?.('htmlPreviewOverlayTitle');
    const modeBtn = documentRef?.getElementById?.('htmlPreviewModeBtn');
    const fitBtn = documentRef?.getElementById?.('htmlPreviewFitBtn');
    if (!overlay || !body || !activeHtmlOverlay) return;
    const htmlFitMode = (windowRef && windowRef.__dshHtmlFitMode === 'actual') ? 'actual' : 'fit';
    if (titleEl) {
      titleEl.textContent = `🌐 ${activeHtmlOverlay.title || 'HTML 交互预览'}`;
    }
    if (modeBtn) {
      modeBtn.textContent = activeHtmlOverlay.showSource ? '🌐 预览' : '</> 源码';
    }
    if (fitBtn) {
      fitBtn.style.display = activeHtmlOverlay.showSource ? 'none' : 'inline-flex';
      fitBtn.textContent = htmlFitMode === 'actual' ? '📐 适配' : '🔍 1:1';
    }
    if (activeHtmlOverlay.showSource) {
      const lines = String(activeHtmlOverlay.rawHtml || '').split('\n');
      const numbered = lines
        .map((line, idx) => {
          const displayLine = line.length > 4000
            ? line.replace(
              /(data:(?:image|font|audio|video)\/[a-z0-9.+-]+;base64,)[A-Za-z0-9+/=]{240,}/gi,
              (m, prefix) => `${prefix}...[已折叠 ${Math.max(1, Math.round((m.length - prefix.length) / 1024))} KB 内嵌资源，预览/复制/下载保留完整原文件]...`
            )
            : line;
          return `<div style="display:flex;gap:14px;"><span style="color:#64748b;user-select:none;width:32px;text-align:right;flex-shrink:0;">${idx + 1}</span><span style="white-space:pre;">${esc(displayLine)}</span></div>`;
        })
        .join('');
      body.style.background = '#0f172a';
      body.innerHTML = `<div style="padding:14px 12px;color:#f8fafc;min-height:100%;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;line-height:1.6;">${numbered}</div>`;
    } else {
      const effectiveTheme = getEffectiveTheme();
      const isAgyHtml = isAntigravityGenerativeUiHtml(activeHtmlOverlay.rawHtml || '');
      const htmlBg = isAgyHtml ? (effectiveTheme === 'dark' ? '#0f172a' : '#ffffff') : '#0f172a';
      const builtDoc = buildSandboxedHtmlSrcdoc(activeHtmlOverlay.rawHtml || '', {
        hostId: activeHtmlOverlay.isInlineSnippet ? '' : (activeHtmlOverlay.hostId || ''),
        relPath: activeHtmlOverlay.relPath || '',
        cwd: activeHtmlOverlay.cwd || '',
        agentId: activeHtmlOverlay.agentId || '',
        mediaTicket: activeHtmlOverlay.isInlineSnippet ? '' : (activeHtmlOverlay.sandboxMediaTicket || ''),
        origin: locationRef ? locationRef.origin : '',
        fitMode: htmlFitMode,
        lang: getLangPref(),
        theme: effectiveTheme,
      });
      body.style.background = htmlBg;
      if (typeof body.querySelector === 'function') {
        body.innerHTML = `<iframe data-dsh-html-frame="1" title="${esc(activeHtmlOverlay.title || 'HTML Preview')}" sandbox="allow-scripts allow-forms allow-modals allow-popups" referrerpolicy="no-referrer" style="width:100%;height:100%;min-height:100%;border:none;background:${htmlBg};display:block;"></iframe>`;
        const frame = body.querySelector('iframe[data-dsh-html-frame="1"]');
        if (frame) frame.srcdoc = builtDoc;
      } else {
        const srcdocAttr = escapeSrcdocAttr(builtDoc);
        body.innerHTML = `<iframe data-dsh-html-frame="1" title="${esc(activeHtmlOverlay.title || 'HTML Preview')}" sandbox="allow-scripts allow-forms allow-modals allow-popups" referrerpolicy="no-referrer" srcdoc="${srcdocAttr}" style="width:100%;height:100%;min-height:100%;border:none;background:${htmlBg};display:block;"></iframe>`;
      }
    }
    overlay.style.display = 'flex';
    applyLangToDom(overlay, getLangPref());
  }

  function openFullscreenHtmlOverlay(opts) {
    activeHtmlOverlay = {
      title: opts?.title || 'HTML 交互预览',
      rawHtml: String(opts?.rawHtml || ''),
      hostId: opts?.hostId || '',
      relPath: opts?.relPath || '',
      cwd: opts?.cwd || '',
      agentId: opts?.agentId || '',
      sandboxMediaTicket: String(opts?.sandboxMediaTicket || ''),
      isInlineSnippet: Boolean(opts?.isInlineSnippet),
      showSource: false,
    };
    renderFullscreenHtmlOverlay();
    trackOverlay('htmlPreviewOverlay', rawCloseFullscreenHtmlPreview);
  }

  function openInlineHtmlPreview(btnEl) {
    const preEl = btnEl?.closest?.('.code-card')?.querySelector?.('pre');
    const rawHtml = preEl ? (preEl.textContent || '') : '';
    if (!rawHtml.trim()) {
      showToast('⚠️ 未提取到 HTML 代码内容');
      return;
    }
    const found = findSessionGlobal(getActiveSessionId());
    openFullscreenHtmlOverlay({
      title: '对话内 HTML 交互预览',
      rawHtml,
      hostId: '',
      relPath: 'inline.html',
      cwd: found?.session?.cwd || getFileProjectCwd() || '',
      agentId: found?.session?.id || '',
      isInlineSnippet: true,
    });
  }

  async function openFullscreenHtmlFromPreview(hostId, inDrawer = false) {
    const preview = getPinnedPreviewTarget(hostId, inDrawer);
    if (!preview) return;
    await ensureHtmlPreviewFullLoaded(hostId, preview);
    const found = findSessionGlobal(getActiveSessionId());
    openFullscreenHtmlOverlay({
      title: preview.name || preview.relPath || 'HTML 交互预览',
      rawHtml: preview.content || '',
      hostId,
      relPath: preview.relPath || preview.name || '',
      cwd: getFileProjectCwd() || found?.session?.cwd || '',
      sandboxMediaTicket: preview._sandboxMediaTicket || preview.sandboxMediaTicket || '',
      agentId: preview.agentId || found?.session?.id || '',
    });
  }

  function closeFullscreenHtmlPreview() {
    dismissOverlay('htmlPreviewOverlay', rawCloseFullscreenHtmlPreview);
  }

  function toggleFullscreenHtmlSource() {
    if (!activeHtmlOverlay) return;
    activeHtmlOverlay.showSource = !activeHtmlOverlay.showSource;
    renderFullscreenHtmlOverlay();
  }

  function reloadFullscreenHtmlPreview() {
    if (!activeHtmlOverlay) return;
    activeHtmlOverlay.showSource = false;
    renderFullscreenHtmlOverlay();
    showToast('🔄 已重新加载 HTML 页面');
  }

  return {
    getActiveHtmlOverlay: () => activeHtmlOverlay,
    toggleMdPreviewMode,
    toggleHtmlPreviewMode,
    toggleHtmlFitMode,
    rawCloseFullscreenHtmlPreview,
    renderFullscreenHtmlOverlay,
    openFullscreenHtmlOverlay,
    openInlineHtmlPreview,
    openFullscreenHtmlFromPreview,
    closeFullscreenHtmlPreview,
    toggleFullscreenHtmlSource,
    reloadFullscreenHtmlPreview,
  };
}
