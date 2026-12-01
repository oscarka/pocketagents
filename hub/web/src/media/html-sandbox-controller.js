// Sandboxed fullscreen HTML & Markdown preview mode controller.
// Extracted from controller.js (Wave 3) with explicit dependency injection.

import { esc } from '../utils/format.ts';
import { buildSandboxedHtmlSrcdoc, escapeSrcdocAttr } from '../utils/filePreview.ts';
import { applyLangToDom } from '../utils/i18n.js';

export function createHtmlSandboxController(deps = {}) {
  const {
    getHubState = () => ({}),
    getLangPref = () => 'zh',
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
    if (!overlay || !body || !activeHtmlOverlay) return;
    if (titleEl) {
      titleEl.textContent = `🌐 ${activeHtmlOverlay.title || 'HTML 交互预览'}`;
    }
    if (modeBtn) {
      modeBtn.textContent = activeHtmlOverlay.showSource ? '🌐 预览' : '</> 源码';
    }
    if (activeHtmlOverlay.showSource) {
      const lines = String(activeHtmlOverlay.rawHtml || '').split('\n');
      const numbered = lines
        .map(
          (line, idx) =>
            `<div style="display:flex;gap:14px;"><span style="color:#64748b;user-select:none;width:32px;text-align:right;flex-shrink:0;">${idx + 1}</span><span style="white-space:pre;">${esc(line)}</span></div>`
        )
        .join('');
      body.style.background = '#0f172a';
      body.innerHTML = `<div style="padding:14px 12px;color:#f8fafc;min-height:100%;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;line-height:1.6;">${numbered}</div>`;
    } else {
      const srcdocAttr = escapeSrcdocAttr(
        buildSandboxedHtmlSrcdoc(activeHtmlOverlay.rawHtml || '', {
          hostId: activeHtmlOverlay.isInlineSnippet ? '' : (activeHtmlOverlay.hostId || ''),
          relPath: activeHtmlOverlay.relPath || '',
          cwd: activeHtmlOverlay.cwd || '',
          agentId: activeHtmlOverlay.agentId || '',
          mediaTicket: activeHtmlOverlay.isInlineSnippet ? '' : (getHubState()?.mediaTicket || ''),
          origin: locationRef ? locationRef.origin : '',
        })
      );
      body.style.background = '#ffffff';
      body.innerHTML = `<iframe title="${esc(activeHtmlOverlay.title || 'HTML Preview')}" sandbox="allow-scripts allow-forms allow-modals allow-popups" referrerpolicy="no-referrer" srcdoc="${srcdocAttr}" style="width:100%;height:100%;min-height:100%;border:none;background:#ffffff;display:block;"></iframe>`;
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
