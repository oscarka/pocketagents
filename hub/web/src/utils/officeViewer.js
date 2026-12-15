// Lazy-loaded mobile-first Word (.docx) & PowerPoint (.pptx) viewer.
// Built on docx-preview (Apache-2.0) and pptxtojson (MIT), both sharing jszip.
// Zero backend dependencies, zero CDN calls, strict DOM sanitization, and full Blob URL cleanup.

const ZOOM_STEPS = [0.75, 1.0, 1.25, 1.5, 2.0, 2.5];
const REFLOW_FONT_STEPS = [0.85, 1.0, 1.15, 1.3, 1.5];
const PT_TO_PX = 96 / 72;
const DEFAULT_CHART_PALETTE = [
  '#3b82f6',
  '#f97316',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
];

const FORBIDDEN_HTML_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'noscript',
  'template',
  'svg',
  'math',
  'foreignobject',
]);

let docxPreviewPromise = null;
let pptxToJsonPromise = null;

async function loadDocxPreview() {
  if (!docxPreviewPromise) {
    docxPreviewPromise = import('docx-preview');
  }
  return docxPreviewPromise;
}

async function loadPptxToJson() {
  if (!pptxToJsonPromise) {
    pptxToJsonPromise = import('pptxtojson');
  }
  return pptxToJsonPromise;
}

function formatByteCount(n) {
  const v = Number(n) || 0;
  if (v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function hasZipMagicHeader(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

export function hasOle2MagicHeader(bytes) {
  if (!bytes || bytes.length < 8) return false;
  return (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function sanitizeCssText(rawCss) {
  let css = String(rawCss || '');
  if (!css) return '';
  css = css.replace(/@import\b[^;]*(?:;|$)/gi, '');
  css = css.replace(/expression\s*\([^)]*\)/gi, '');
  css = css.replace(/behavior\s*:[^;]*(?:;|$)/gi, '');
  css = css.replace(/-moz-binding\s*:[^;]*(?:;|$)/gi, '');
  css = css.replace(/url\s*\(\s*(['"]?)\s*(?!blob:|data:image\/)[^)]*\1\s*\)/gi, 'none');
  return css;
}

function sanitizeInlineStyleAttr(rawStyle) {
  const cleaned = sanitizeCssText(rawStyle);
  return cleaned.trim();
}

function isSafeHref(rawHref) {
  const s = String(rawHref || '').trim();
  if (!s) return false;
  if (s.startsWith('#')) return true;
  return /^(?:https?:|mailto:)/i.test(s);
}

function isSafeMediaSrc(rawSrc) {
  const s = String(rawSrc || '').trim();
  if (!s) return false;
  if (s.startsWith('blob:')) return true;
  return /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon|svg\+xml);base64,/i.test(s);
}

function sanitizeDomTree(rootNode, { allowStyleTags = false, allowSvg = false } = {}) {
  if (!rootNode || typeof rootNode.querySelectorAll !== 'function') return;
  const allEls = Array.from(rootNode.querySelectorAll('*'));
  for (const el of allEls) {
    const tag = String(el.tagName || '').toLowerCase();
    if (tag === 'style') {
      if (!allowStyleTags) {
        el.remove();
      } else {
        el.textContent = sanitizeCssText(el.textContent || '');
      }
      continue;
    }
    if (FORBIDDEN_HTML_TAGS.has(tag) && !(allowSvg && tag === 'svg')) {
      el.remove();
      continue;
    }
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      const name = String(attr.name || '').toLowerCase();
      const val = String(attr.value || '');
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style') {
        const cleanStyle = sanitizeInlineStyleAttr(val);
        if (cleanStyle) el.setAttribute('style', cleanStyle);
        else el.removeAttribute('style');
        continue;
      }
      if (name === 'href' || name === 'xlink:href') {
        if (isSafeHref(val)) {
          if (tag === 'a' && /^https?:/i.test(val.trim())) {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
        } else {
          el.removeAttribute(attr.name);
        }
        continue;
      }
      if (name === 'src') {
        if (!isSafeMediaSrc(val)) {
          el.removeAttribute(attr.name);
        }
        continue;
      }
      if (/^\s*(?:javascript|vbscript):/i.test(val)) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

export function sanitizeOfficeHtml(rawHtml) {
  const input = String(rawHtml || '');
  if (!input) return '';
  if (typeof DOMParser === 'function') {
    try {
      const doc = new DOMParser().parseFromString(`<div>${input}</div>`, 'text/html');
      const wrap = doc.body?.firstElementChild;
      if (wrap) {
        sanitizeDomTree(wrap, { allowStyleTags: false, allowSvg: false });
        return wrap.innerHTML;
      }
    } catch { }
  }
  // Safe fallback for non-DOM environments (unit tests / SSR)
  return input
    .replace(/<(script|iframe|object|embed|style|link|meta|base|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|style|link|meta|base|form|input)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '');
}

async function fetchBinaryBytesWithProgress(url, { signal, onProgress, knownSize = 0 } = {}) {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    signal,
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    let msg = `HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error) msg = String(parsed.error);
    } catch { }
    const err = new Error(msg);
    err.status = resp.status;
    throw err;
  }

  const headerLen = Number(resp.headers.get('content-length')) || Number(knownSize) || 0;
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const ab = await resp.arrayBuffer();
    const bytes = new Uint8Array(ab);
    onProgress?.(bytes.length, headerLen || bytes.length);
    return bytes;
  }

  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastEmitAt = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loaded += value.byteLength;
      const nowMs = Date.now();
      if (nowMs - lastEmitAt >= 90) {
        lastEmitAt = nowMs;
        onProgress?.(loaded, headerLen);
      }
    }
  }
  onProgress?.(loaded, headerLen || loaded);

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged;
}

async function fetchWithBackup(primaryUrl, backupUrl, opts) {
  try {
    return await fetchBinaryBytesWithProgress(primaryUrl, opts);
  } catch (err) {
    if (opts?.signal?.aborted || err?.name === 'AbortError') throw err;
    if (backupUrl && backupUrl !== primaryUrl && err?.status === 404) {
      return await fetchBinaryBytesWithProgress(backupUrl, opts);
    }
    throw err;
  }
}

function collectBlobUrlsFromDom(rootEl, targetSet) {
  if (!rootEl || !targetSet) return;
  const imgs = rootEl.querySelectorAll?.('img[src^="blob:"]') || [];
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src && src.startsWith('blob:')) targetSet.add(src);
  }
  const styled = rootEl.querySelectorAll?.('[style*="blob:"]') || [];
  for (const el of styled) {
    const m = String(el.getAttribute('style') || '').match(/blob:[^"')\s]+/g);
    if (m) m.forEach(u => targetSet.add(u));
  }
}

function collectBlobUrlsFromPptxResult(value, targetSet) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectBlobUrlsFromPptxResult(item, targetSet);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if ((key === 'blob' || key === 'picBlob') && typeof item === 'string' && item.startsWith('blob:')) {
      targetSet.add(item);
    } else if (item && typeof item === 'object') {
      collectBlobUrlsFromPptxResult(item, targetSet);
    }
  }
}

function revokeBlobUrlSet(urlSet) {
  if (!urlSet || urlSet.size === 0) return;
  for (const u of urlSet) {
    try {
      URL.revokeObjectURL(u);
    } catch { }
  }
  urlSet.clear();
}

// ============================================================================
// Word (.docx) Viewer
// ============================================================================

export async function mountDocxPreviewElement(rootEl, opts = {}) {
  if (!rootEl) return;
  if (typeof rootEl._dshOfficeCleanup === 'function') {
    try { rootEl._dshOfficeCleanup(); } catch { }
  }

  const primaryUrl = String(opts.src || rootEl.dataset.officeSrc || '').trim();
  const backupUrl = String(opts.backupSrc || rootEl.dataset.backupSrc || '').trim();
  const knownSize = Number(opts.size ?? rootEl.dataset.officeBytes) || 0;

  const indicatorEl = rootEl.querySelector('[data-office-indicator="1"]');
  const statusEl = rootEl.querySelector('[data-office-status="1"]');
  const progressBarEl = rootEl.querySelector('[data-office-progress-bar="1"]');
  const progressTextEl = rootEl.querySelector('[data-office-progress-text="1"]');
  const loaderEl = rootEl.querySelector('[data-office-loader="1"]');
  const errorEl = rootEl.querySelector('[data-office-error="1"]');
  const errorTextEl = rootEl.querySelector('[data-office-error-text="1"]');
  const stageEl = rootEl.querySelector('[data-office-stage="1"]');
  const modeToggleBtn = rootEl.querySelector('[data-office-mode-toggle="1"]');
  const zoomOutBtn = rootEl.querySelector('[data-office-zoom-out="1"]');
  const zoomInBtn = rootEl.querySelector('[data-office-zoom-in="1"]');
  const zoomFitBtn = rootEl.querySelector('[data-office-zoom-fit="1"]');
  const zoomLabelEl = rootEl.querySelector('[data-office-zoom-label="1"]');

  const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
  const blobUrls = new Set();
  let destroyed = false;
  let resizeObserver = null;
  let layoutMode = 'reflow'; // 'reflow' (mobile readable) | 'page' (exact A4 scaled)
  let pageZoom = 1.0;
  let reflowScale = 1.0;
  let styleHostEl = null;
  let contentHostEl = null;

  const cleanup = () => {
    destroyed = true;
    try { abortCtrl?.abort?.(); } catch { }
    try { resizeObserver?.disconnect?.(); } catch { }
    resizeObserver = null;
    revokeBlobUrlSet(blobUrls);
    if (stageEl) stageEl.innerHTML = '';
  };
  rootEl._dshOfficeCleanup = cleanup;

  const showError = msg => {
    if (destroyed) return;
    if (loaderEl) loaderEl.style.display = 'none';
    if (errorEl) errorEl.style.display = 'flex';
    if (errorTextEl) errorTextEl.textContent = msg || 'Word 文档加载失败，请重试或保存原文件查看';
    if (statusEl) statusEl.textContent = '加载失败';
  };

  if (!primaryUrl) {
    showError('缺少 Word 文件流地址');
    return;
  }

  try {
    const updateProgress = (loaded, total) => {
      if (destroyed) return;
      const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      if (progressBarEl && total > 0) progressBarEl.style.width = `${pct}%`;
      if (progressTextEl) {
        progressTextEl.textContent = total > 0
          ? `正在加载 Word 文档… ${formatByteCount(loaded)} / ${formatByteCount(total)} (${pct}%)`
          : `正在加载 Word 文档… ${formatByteCount(loaded)}`;
      }
    };

    const [docxLib, rawBytes] = await Promise.all([
      loadDocxPreview(),
      fetchWithBackup(primaryUrl, backupUrl, {
        signal: abortCtrl?.signal,
        onProgress: updateProgress,
        knownSize,
      }),
    ]);

    if (destroyed) return;

    if (hasOle2MagicHeader(rawBytes)) {
      showError('该文件为旧版 .doc 二进制格式或已加密保护，浏览器暂无法直接解密渲染，请点击「保存/分享原文件」打开。');
      return;
    }
    if (!hasZipMagicHeader(rawBytes)) {
      showError('返回内容不是有效的 .docx 文档，请点击「保存/分享原文件」查看。');
      return;
    }

    if (progressBarEl) progressBarEl.style.width = '100%';
    if (progressTextEl) progressTextEl.textContent = '正在解析 Word 排版…';

    const byteLen = rawBytes.byteLength || knownSize || 0;
    const arrayBuffer = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);

    styleHostEl = document.createElement('div');
    styleHostEl.className = 'dsh-docx-styles';
    contentHostEl = document.createElement('div');
    contentHostEl.className = 'dsh-docx-content';

    if (stageEl) {
      stageEl.innerHTML = '';
      stageEl.appendChild(styleHostEl);
      stageEl.appendChild(contentHostEl);
    }

    const renderAsyncFn = docxLib?.renderAsync || docxLib?.default?.renderAsync;
    if (typeof renderAsyncFn !== 'function') {
      throw new Error('docx-preview 引擎不可用');
    }

    await renderAsyncFn(arrayBuffer, contentHostEl, styleHostEl, {
      className: 'dsh-docx',
      inWrapper: true,
      hideWrapperOnPrint: false,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: true,
      experimental: false,
      trimXmlDeclaration: true,
      useBase64URL: false,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
    });

    if (destroyed) {
      collectBlobUrlsFromDom(contentHostEl, blobUrls);
      revokeBlobUrlSet(blobUrls);
      return;
    }

    sanitizeDomTree(styleHostEl, { allowStyleTags: true, allowSvg: false });
    sanitizeDomTree(contentHostEl, { allowStyleTags: true, allowSvg: true });
    collectBlobUrlsFromDom(contentHostEl, blobUrls);

    // Wrap wide tables in horizontally scrollable wrappers so mobile reflow never overflows horizontally.
    const tables = Array.from(contentHostEl.querySelectorAll('table'));
    for (const tbl of tables) {
      if (tbl.closest('.dsh-docx-table-scroll')) continue;
      if (tbl.parentElement?.closest('table')) continue;
      const scrollWrap = document.createElement('div');
      scrollWrap.className = 'dsh-docx-table-scroll';
      tbl.parentNode?.insertBefore(scrollWrap, tbl);
      scrollWrap.appendChild(tbl);
    }

    const sections = Array.from(contentHostEl.querySelectorAll('section.dsh-docx'));
    const sectionCount = sections.length;

    // Cache natural page dimensions once before applying responsive transforms
    const sectionMetrics = sections.map(sec => {
      const rect = sec.getBoundingClientRect();
      const natW = Math.max(240, sec.offsetWidth || rect.width || 794);
      const natH = Math.max(120, sec.offsetHeight || rect.height || 1123);
      return { sec, natW, natH, frame: null };
    });

    // Default to mobile reflow on narrow screens (< 620px), exact page layout on wider screens
    const initialWidth = stageEl?.clientWidth || rootEl.clientWidth || 375;
    layoutMode = initialWidth < 620 ? 'reflow' : 'page';

    const updateToolbarUi = () => {
      if (modeToggleBtn) {
        modeToggleBtn.textContent = layoutMode === 'reflow' ? '📄 原版' : '📱 重排';
        modeToggleBtn.title = layoutMode === 'reflow' ? '切换为 Word 原版页面排版' : '切换为手机适配阅读排版';
      }
      const activeScale = layoutMode === 'reflow' ? reflowScale : pageZoom;
      const steps = layoutMode === 'reflow' ? REFLOW_FONT_STEPS : ZOOM_STEPS;
      if (zoomLabelEl) zoomLabelEl.textContent = `${Math.round(activeScale * 100)}%`;
      if (zoomOutBtn) zoomOutBtn.disabled = activeScale <= steps[0] + 0.001;
      if (zoomInBtn) zoomInBtn.disabled = activeScale >= steps[steps.length - 1] - 0.001;
    };

    const unwrapPageFrames = () => {
      for (const m of sectionMetrics) {
        if (m.frame && m.frame.parentNode) {
          m.sec.style.transform = '';
          m.sec.style.transformOrigin = '';
          m.sec.style.margin = '';
          m.frame.parentNode.insertBefore(m.sec, m.frame);
          m.frame.remove();
          m.frame = null;
        }
      }
    };

    const applyDocxLayout = () => {
      if (destroyed || !stageEl || !contentHostEl) return;
      stageEl.classList.toggle('is-docx-reflow', layoutMode === 'reflow');
      stageEl.classList.toggle('is-docx-page', layoutMode === 'page');

      if (layoutMode === 'reflow') {
        unwrapPageFrames();
        stageEl.classList.remove('is-zoomed');
        contentHostEl.style.setProperty('--docx-reflow-scale', String(reflowScale));
        updateToolbarUi();
        return;
      }

      // Page mode: wrap each section in a sized frame and scale cleanly to fit container width
      contentHostEl.style.removeProperty('--docx-reflow-scale');
      const availWidth = Math.max(260, (stageEl.clientWidth || rootEl.clientWidth || 360) - 20);
      stageEl.classList.toggle('is-zoomed', pageZoom > 1.01);

      for (const m of sectionMetrics) {
        if (!m.frame) {
          const frame = document.createElement('div');
          frame.className = 'dsh-docx-page-frame';
          m.sec.parentNode?.insertBefore(frame, m.sec);
          frame.appendChild(m.sec);
          m.frame = frame;
        }
        // Re-measure natural height in unscaled state once if needed
        m.sec.style.transform = 'none';
        m.sec.style.transformOrigin = 'top left';
        const natW = Math.max(240, m.sec.offsetWidth || m.natW);
        const natH = Math.max(120, m.sec.offsetHeight || m.natH);
        m.natW = natW;
        m.natH = natH;
        const baseScale = Math.min(1, availWidth / natW);
        const finalScale = baseScale * pageZoom;
        m.sec.style.transform = `scale(${finalScale})`;
        m.sec.style.margin = '0';
        m.frame.style.width = `${Math.ceil(natW * finalScale)}px`;
        m.frame.style.height = `${Math.ceil(natH * finalScale)}px`;
      }
      updateToolbarUi();
    };

    if (modeToggleBtn) {
      modeToggleBtn.style.display = 'inline-flex';
      modeToggleBtn.onclick = () => {
        layoutMode = layoutMode === 'reflow' ? 'page' : 'reflow';
        applyDocxLayout();
      };
    }
    if (zoomOutBtn) {
      zoomOutBtn.onclick = () => {
        if (layoutMode === 'reflow') {
          const next = [...REFLOW_FONT_STEPS].reverse().find(z => z < reflowScale - 0.01);
          if (next) {
            reflowScale = next;
            applyDocxLayout();
          }
        } else {
          const next = [...ZOOM_STEPS].reverse().find(z => z < pageZoom - 0.01);
          if (next) {
            pageZoom = next;
            applyDocxLayout();
          }
        }
      };
    }
    if (zoomInBtn) {
      zoomInBtn.onclick = () => {
        if (layoutMode === 'reflow') {
          const next = REFLOW_FONT_STEPS.find(z => z > reflowScale + 0.01);
          if (next) {
            reflowScale = next;
            applyDocxLayout();
          }
        } else {
          const next = ZOOM_STEPS.find(z => z > pageZoom + 0.01);
          if (next) {
            pageZoom = next;
            applyDocxLayout();
          }
        }
      };
    }
    if (zoomFitBtn) {
      zoomFitBtn.onclick = () => {
        if (layoutMode === 'reflow') reflowScale = 1.0;
        else pageZoom = 1.0;
        applyDocxLayout();
      };
    }

    if (loaderEl) loaderEl.style.display = 'none';
    if (indicatorEl) {
      indicatorEl.textContent = sectionCount > 1 ? `📘 Word · ${sectionCount} 节` : '📘 Word';
    }
    if (statusEl) {
      statusEl.textContent = byteLen > 0 ? formatByteCount(byteLen) : '已就绪';
    }

    applyDocxLayout();

    if (typeof ResizeObserver === 'function' && stageEl) {
      let lastW = stageEl.clientWidth;
      resizeObserver = new ResizeObserver(() => {
        if (destroyed || !stageEl) return;
        const nextW = stageEl.clientWidth;
        if (Math.abs(nextW - lastW) >= 12) {
          lastW = nextW;
          if (layoutMode === 'page') applyDocxLayout();
        }
      });
      resizeObserver.observe(stageEl);
    }
  } catch (err) {
    if (destroyed || err?.name === 'AbortError') return;
    showError(`Word 文档渲染失败：${err?.message || '文件损坏或格式不兼容'}`);
  }
}

// ============================================================================
// PowerPoint (.pptx) Renderer & Viewer
// ============================================================================

export function buildFillCss(fill) {
  if (!fill || typeof fill !== 'object') return null;
  if (fill.type === 'color' && fill.value) {
    return { backgroundColor: String(fill.value) };
  }
  if (fill.type === 'gradient' && fill.value) {
    const { path = 'line', rot = 0, colors = [] } = fill.value;
    const validStops = (Array.isArray(colors) ? colors : [])
      .filter(c => c && c.color)
      .map(c => (c.pos ? `${c.color} ${c.pos}` : c.color));
    if (validStops.length === 0) return null;
    if (validStops.length === 1) return { backgroundColor: validStops[0].split(' ')[0] };
    if (path === 'line') {
      // OOXML linear gradient rot=0 means left->right; CSS 90deg is left->right.
      const cssAngle = Math.round(((Number(rot) || 0) + 90) % 360);
      return { backgroundImage: `linear-gradient(${cssAngle}deg, ${validStops.join(', ')})` };
    }
    return { backgroundImage: `radial-gradient(circle, ${validStops.join(', ')})` };
  }
  if (fill.type === 'image' && fill.value) {
    const imgUrl = fill.value.blob || fill.value.base64 || '';
    if (!imgUrl || !isSafeMediaSrc(imgUrl)) return null;
    return {
      imageUrl: imgUrl,
      imageOpacity: Number.isFinite(Number(fill.value.opacity)) ? Number(fill.value.opacity) : 1,
    };
  }
  if (fill.type === 'pattern' && fill.value) {
    const fg = fill.value.foregroundColor || '#94a3b8';
    const bg = fill.value.backgroundColor || 'transparent';
    return {
      backgroundColor: bg,
      backgroundImage: `repeating-linear-gradient(45deg, ${fg}26 0px, ${fg}26 2px, transparent 2px, transparent 6px)`,
    };
  }
  return null;
}

function buildBorderCssValue(borderObj) {
  if (!borderObj) return '';
  const w = Number(borderObj.borderWidth) || 0;
  if (w <= 0) return '';
  const style = borderObj.borderType === 'dashed'
    ? 'dashed'
    : borderObj.borderType === 'dotted'
      ? 'dotted'
      : 'solid';
  const color = borderObj.borderColor || '#cbd5e1';
  return `${Math.max(0.5, w)}pt ${style} ${color}`;
}

function buildElementTransform(el) {
  const parts = [];
  const rot = Number(el?.rotate) || 0;
  if (rot) parts.push(`rotate(${rot}deg)`);
  if (el?.isFlipH) parts.push('scaleX(-1)');
  if (el?.isFlipV) parts.push('scaleY(-1)');
  return parts.join(' ');
}

function buildShadowCss(shadow) {
  if (!shadow || typeof shadow !== 'object') return '';
  const h = Number(shadow.h) || 0;
  const v = Number(shadow.v) || 0;
  const blur = Math.max(0, Number(shadow.blur) || 0);
  const color = shadow.color || 'rgba(15,23,42,0.22)';
  if (h === 0 && v === 0 && blur === 0) return '';
  return `${h}pt ${v}pt ${blur}pt ${color}`;
}

function vAlignToFlex(vAlign) {
  if (vAlign === 'mid' || vAlign === 'middle' || vAlign === 'ctr') return 'center';
  if (vAlign === 'down' || vAlign === 'bottom' || vAlign === 'b') return 'flex-end';
  return 'flex-start';
}

function applyTextDirectionStyles(el, textBox) {
  const dir = el?.textDirection || (el?.isVertical ? 'eaVert' : '');
  if (!dir || dir === 'horz') return;
  if (dir === 'eaVert' || dir === 'wordArtVert' || dir === 'wordArtVertRtl') {
    textBox.style.writingMode = 'vertical-rl';
  } else if (dir === 'vert') {
    textBox.style.writingMode = 'vertical-rl';
  } else if (dir === 'vert270') {
    textBox.style.writingMode = 'vertical-lr';
    textBox.style.transform = 'rotate(180deg)';
  }
}

function createTextContentLayer(el) {
  const rawHtml = String(el?.content || '');
  if (!rawHtml.trim()) return null;
  const cleanHtml = sanitizeOfficeHtml(rawHtml);
  if (!cleanHtml.trim()) return null;

  const textBox = document.createElement('div');
  textBox.className = 'pptx-el-text-content';
  textBox.style.justifyContent = vAlignToFlex(el.vAlign);

  const inset = el.textInset;
  if (inset && typeof inset === 'object') {
    const l = Number.isFinite(Number(inset.l)) ? Number(inset.l) : 5;
    const t = Number.isFinite(Number(inset.t)) ? Number(inset.t) : 3;
    const r = Number.isFinite(Number(inset.r)) ? Number(inset.r) : 5;
    const b = Number.isFinite(Number(inset.b)) ? Number(inset.b) : 3;
    textBox.style.padding = `${t}pt ${r}pt ${b}pt ${l}pt`;
  } else {
    textBox.style.padding = '3.6pt 7.2pt';
  }

  if (el.wrap === false) {
    textBox.style.whiteSpace = 'nowrap';
  }
  applyTextDirectionStyles(el, textBox);

  const inner = document.createElement('div');
  inner.className = 'pptx-el-text-inner';
  inner.innerHTML = cleanHtml;

  const fontScale = el.autoFit?.type === 'text'
    ? Math.max(0.35, Math.min(1.5, (Number(el.autoFit.fontScale) || 100) / 100))
    : 1;
  if (Math.abs(fontScale - 1) > 0.01) {
    // Apply fontScale safely without double-scaling
    inner.style.zoom = String(fontScale);
  }

  textBox.appendChild(inner);
  return textBox;
}

function createImageFillBackdrop(fillInfo) {
  if (!fillInfo || !fillInfo.imageUrl) return null;
  const img = document.createElement('img');
  img.className = 'pptx-fill-bg-img';
  img.src = fillInfo.imageUrl;
  img.alt = '';
  img.draggable = false;
  if (fillInfo.imageOpacity < 1) {
    img.style.opacity = String(Math.max(0, Math.min(1, fillInfo.imageOpacity)));
  }
  return img;
}

function presetShapeSvgGeometry(shapType, w, h, keypoints) {
  const type = String(shapType || 'rect');
  const hw = w / 2;
  const hh = h / 2;
  switch (type) {
    case 'ellipse':
      return `<ellipse cx="${hw}" cy="${hh}" rx="${hw}" ry="${hh}" />`;
    case 'triangle':
      return `<polygon points="${hw},0 ${w},${h} 0,${h}" />`;
    case 'rtTriangle':
      return `<polygon points="0,0 ${w},${h} 0,${h}" />`;
    case 'diamond':
      return `<polygon points="${hw},0 ${w},${hh} ${hw},${h} 0,${hh}" />`;
    case 'parallelogram': {
      const dx = w * Math.min(0.45, Math.max(0.05, Number(keypoints?.adj) || 0.2));
      return `<polygon points="${dx},0 ${w},0 ${w - dx},${h} 0,${h}" />`;
    }
    case 'trapezoid': {
      const dx = w * Math.min(0.45, Math.max(0.05, Number(keypoints?.adj) || 0.2));
      return `<polygon points="${dx},0 ${w - dx},0 ${w},${h} 0,${h}" />`;
    }
    case 'pentagon':
      return `<polygon points="${hw},0 ${w},${h * 0.38} ${w * 0.81},${h} ${w * 0.19},${h} 0,${h * 0.38}" />`;
    case 'hexagon':
      return `<polygon points="${w * 0.25},0 ${w * 0.75},0 ${w},${hh} ${w * 0.75},${h} ${w * 0.25},${h} 0,${hh}" />`;
    case 'rightArrow': {
      const headW = Math.min(w * 0.45, h * 0.65);
      const bodyTop = h * 0.25;
      const bodyBot = h * 0.75;
      return `<polygon points="0,${bodyTop} ${w - headW},${bodyTop} ${w - headW},0 ${w},${hh} ${w - headW},${h} ${w - headW},${bodyBot} 0,${bodyBot}" />`;
    }
    case 'leftArrow': {
      const headW = Math.min(w * 0.45, h * 0.65);
      const bodyTop = h * 0.25;
      const bodyBot = h * 0.75;
      return `<polygon points="${w},${bodyTop} ${headW},${bodyTop} ${headW},0 0,${hh} ${headW},${h} ${headW},${bodyBot} ${w},${bodyBot}" />`;
    }
    case 'upArrow': {
      const headH = Math.min(h * 0.45, w * 0.65);
      return `<polygon points="${hw},0 ${w},${headH} ${w * 0.75},${headH} ${w * 0.75},${h} ${w * 0.25},${h} ${w * 0.25},${headH} 0,${headH}" />`;
    }
    case 'downArrow': {
      const headH = Math.min(h * 0.45, w * 0.65);
      return `<polygon points="${w * 0.25},0 ${w * 0.75},0 ${w * 0.75},${h - headH} ${w},${h - headH} ${hw},${h} 0,${h - headH} ${w * 0.25},${h - headH}" />`;
    }
    case 'chevron': {
      const tip = Math.min(w * 0.35, h * 0.5);
      return `<polygon points="0,0 ${w - tip},0 ${w},${hh} ${w - tip},${h} 0,${h} ${tip},${hh}" />`;
    }
    case 'homePlate': {
      const tip = Math.min(w * 0.35, h * 0.5);
      return `<polygon points="0,0 ${w - tip},0 ${w},${hh} ${w - tip},${h} 0,${h}" />`;
    }
    case 'plus':
    case 'mathPlus': {
      const a = Math.min(w, h) * 0.28;
      return `<polygon points="${a},0 ${w - a},0 ${w - a},${a} ${w},${a} ${w},${h - a} ${w - a},${h - a} ${w - a},${h} ${a},${h} ${a},${h - a} 0,${h - a} 0,${a} ${a},${a}" />`;
    }
    case 'star5': {
      const pts = [];
      const rOuter = Math.min(hw, hh);
      const rInner = rOuter * 0.4;
      for (let i = 0; i < 10; i += 1) {
        const ang = (-90 + i * 36) * (Math.PI / 180);
        const r = i % 2 === 0 ? rOuter : rInner;
        pts.push(`${(hw + r * Math.cos(ang)).toFixed(1)},${(hh + r * Math.sin(ang)).toFixed(1)}`);
      }
      return `<polygon points="${pts.join(' ')}" />`;
    }
    case 'line':
    case 'straightConnector1':
      return `<line x1="0" y1="0" x2="${w}" y2="${h}" />`;
    default:
      return '';
  }
}

let svgUidSeq = 1;

function createSvgShapeElement(el, w, h, fillInfo) {
  const uid = `pptxsvg_${svgUidSeq++}`;
  const isCustomPath = Boolean(el.path && String(el.path).trim());
  const isLine = el.strokeOnly || el.shapType === 'line' || /^straightConnector/i.test(String(el.shapType || ''));
  const vb = isCustomPath && el.pathViewBox && el.pathViewBox.width > 0 && el.pathViewBox.height > 0
    ? el.pathViewBox
    : { x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h) };

  const defs = [];
  let svgFill = 'none';
  if (!isLine && fillInfo) {
    if (fillInfo.backgroundColor && !fillInfo.backgroundImage) {
      svgFill = fillInfo.backgroundColor;
    } else if (el.fill?.type === 'gradient' && Array.isArray(el.fill.value?.colors)) {
      const stops = el.fill.value.colors
        .filter(c => c && c.color)
        .map((c, idx, arr) => `<stop offset="${escHtml(c.pos || `${Math.round((idx / Math.max(1, arr.length - 1)) * 100)}%`)}" stop-color="${escHtml(c.color)}" />`)
        .join('');
      if (el.fill.value.path === 'line') {
        const deg = Number(el.fill.value.rot) || 0;
        const rad = (deg * Math.PI) / 180;
        const x1 = (50 - Math.cos(rad) * 50).toFixed(1);
        const y1 = (50 - Math.sin(rad) * 50).toFixed(1);
        const x2 = (50 + Math.cos(rad) * 50).toFixed(1);
        const y2 = (50 + Math.sin(rad) * 50).toFixed(1);
        defs.push(`<linearGradient id="${uid}_grad" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stops}</linearGradient>`);
      } else {
        defs.push(`<radialGradient id="${uid}_grad">${stops}</radialGradient>`);
      }
      svgFill = `url(#${uid}_grad)`;
    } else if (fillInfo.imageUrl) {
      defs.push(
        `<pattern id="${uid}_img" patternUnits="userSpaceOnUse" width="${vb.width}" height="${vb.height}">` +
        `<image href="${escHtml(fillInfo.imageUrl)}" x="${vb.x}" y="${vb.y}" width="${vb.width}" height="${vb.height}" preserveAspectRatio="xMidYMid slice" opacity="${fillInfo.imageOpacity}" />` +
        `</pattern>`
      );
      svgFill = `url(#${uid}_img)`;
    }
  }

  const strokeW = Number(el.borderWidth) || 0;
  const strokeColor = strokeW > 0 ? (el.borderColor || '#334155') : 'none';
  const strokeDash = el.borderStrokeDasharray && el.borderStrokeDasharray !== '0'
    ? el.borderStrokeDasharray
    : el.borderType === 'dashed'
      ? '6,4'
      : el.borderType === 'dotted'
        ? '2,3'
        : '';

  const markerAttrs = [];
  const addMarker = (endSpec, isHead) => {
    if (!endSpec || !endSpec.type || endSpec.type === 'none' || strokeW <= 0) return;
    const mid = `${uid}_${isHead ? 'head' : 'tail'}`;
    const size = endSpec.width === 'lg' ? 10 : endSpec.width === 'sm' ? 6 : 8;
    let shape = `<path d="M0,0 L${size},${size / 2} L0,${size} Z" fill="${escHtml(strokeColor)}" />`;
    if (endSpec.type === 'oval') {
      shape = `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2.2}" fill="${escHtml(strokeColor)}" />`;
    } else if (endSpec.type === 'diamond') {
      shape = `<polygon points="0,${size / 2} ${size / 2},0 ${size},${size / 2} ${size / 2},${size}" fill="${escHtml(strokeColor)}" />`;
    }
    const orient = isHead ? 'auto-start-reverse' : 'auto';
    defs.push(
      `<marker id="${mid}" markerWidth="${size}" markerHeight="${size}" refX="${size * 0.8}" refY="${size / 2}" orient="${orient}" markerUnits="strokeWidth">${shape}</marker>`
    );
    markerAttrs.push(`${isHead ? 'marker-start' : 'marker-end'}="url(#${mid})"`);
  };
  addMarker(el.headEnd, true);
  addMarker(el.tailEnd, false);

  let bodySvg = '';
  if (isCustomPath) {
    bodySvg = `<path d="${escHtml(el.path)}" />`;
  } else {
    bodySvg = presetShapeSvgGeometry(el.shapType, vb.width, vb.height, el.keypoints);
  }
  if (!bodySvg) return null;

  const scaleFactor = vb.width > 0 && w > 0 ? vb.width / Math.max(1, w) : 1;
  const scaledStroke = strokeW > 0 ? Math.max(0.6, strokeW * scaleFactor) : 0;

  const svgWrap = document.createElement('div');
  svgWrap.className = 'pptx-shape-svg-wrap';
  svgWrap.innerHTML =
    `<svg viewBox="${vb.x} ${vb.y} ${vb.width} ${vb.height}" preserveAspectRatio="none" width="100%" height="100%" style="overflow:visible;display:block;">` +
    (defs.length ? `<defs>${defs.join('')}</defs>` : '') +
    `<g fill="${escHtml(svgFill)}" stroke="${escHtml(strokeColor)}" stroke-width="${scaledStroke.toFixed(2)}"` +
    (strokeDash ? ` stroke-dasharray="${escHtml(strokeDash)}"` : '') +
    (markerAttrs.length ? ` ${markerAttrs.join(' ')}` : '') +
    `>${bodySvg}</g></svg>`;
  return svgWrap;
}

function renderPptxTableElement(el) {
  const wrap = document.createElement('div');
  wrap.className = 'pptx-el pptx-el-table';
  wrap.style.left = `${Number(el.left) || 0}pt`;
  wrap.style.top = `${Number(el.top) || 0}pt`;
  wrap.style.width = `${Math.max(1, Number(el.width) || 0)}pt`;
  if (Number(el.height) > 0) wrap.style.minHeight = `${Number(el.height)}pt`;

  const table = document.createElement('table');
  table.className = 'pptx-table';
  table.style.width = '100%';
  table.style.borderCollapse = 'collapse';
  table.style.tableLayout = 'fixed';

  const colWidths = Array.isArray(el.colWidths) ? el.colWidths : [];
  const totalColW = colWidths.reduce((acc, v) => acc + (Number(v) || 0), 0);
  if (colWidths.length > 0 && totalColW > 0) {
    const colgroup = document.createElement('colgroup');
    for (const cw of colWidths) {
      const col = document.createElement('col');
      col.style.width = `${((Number(cw) || 0) / totalColW) * 100}%`;
      colgroup.appendChild(col);
    }
    table.appendChild(colgroup);
  }

  const tbody = document.createElement('tbody');
  const rows = Array.isArray(el.data) ? el.data : [];
  const rowHeights = Array.isArray(el.rowHeights) ? el.rowHeights : [];

  rows.forEach((row, rIdx) => {
    if (!Array.isArray(row)) return;
    const tr = document.createElement('tr');
    if (Number(rowHeights[rIdx]) > 0) {
      tr.style.height = `${Number(rowHeights[rIdx])}pt`;
    }
    for (const cell of row) {
      if (!cell || cell.hMerge || cell.vMerge) continue;
      const td = document.createElement('td');
      if (cell.rowSpan && cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
      if (cell.colSpan && cell.colSpan > 1) td.colSpan = cell.colSpan;
      if (cell.fillColor) td.style.backgroundColor = cell.fillColor;
      if (cell.fontColor) td.style.color = cell.fontColor;
      if (cell.fontBold) td.style.fontWeight = '700';
      td.style.verticalAlign = cell.vAlign === 'mid' ? 'middle' : cell.vAlign === 'down' ? 'bottom' : 'top';

      const b = cell.borders || {};
      const tb = el.borders || {};
      const topCss = buildBorderCssValue(b.top || tb.top) || '0.5pt solid rgba(148,163,184,0.45)';
      const botCss = buildBorderCssValue(b.bottom || tb.bottom) || '0.5pt solid rgba(148,163,184,0.45)';
      const leftCss = buildBorderCssValue(b.left || tb.left) || '0.5pt solid rgba(148,163,184,0.45)';
      const rightCss = buildBorderCssValue(b.right || tb.right) || '0.5pt solid rgba(148,163,184,0.45)';
      td.style.borderTop = topCss;
      td.style.borderBottom = botCss;
      td.style.borderLeft = leftCss;
      td.style.borderRight = rightCss;
      td.style.padding = '3pt 5pt';
      td.style.overflowWrap = 'break-word';
      td.innerHTML = sanitizeOfficeHtml(cell.text || '');
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function pickChartColor(colors, themeColors, idx) {
  const fromChart = Array.isArray(colors) ? colors[idx] : null;
  if (fromChart && typeof fromChart === 'string') return fromChart;
  const fromTheme = Array.isArray(themeColors) ? themeColors[idx % Math.max(1, themeColors.length)] : null;
  if (fromTheme && typeof fromTheme === 'string') return fromTheme;
  return DEFAULT_CHART_PALETTE[idx % DEFAULT_CHART_PALETTE.length];
}

function buildPptxChartSvg(chart, themeColors) {
  const w = Math.max(160, Math.round((Number(chart.width) || 320) * PT_TO_PX));
  const h = Math.max(110, Math.round((Number(chart.height) || 200) * PT_TO_PX));
  const chartType = String(chart.chartType || 'barChart');
  const groups = chartType === 'comboChart' && Array.isArray(chart.groups)
    ? chart.groups
    : [chart];
  const primary = groups[0] || chart;
  const seriesList = Array.isArray(primary?.data) ? primary.data : [];

  if (seriesList.length === 0) {
    return `<div class="pptx-chart-fallback">📊 图表 (${escHtml(chartType)})</div>`;
  }

  // Pie / Doughnut chart
  if (primary.chartType === 'pieChart' || primary.chartType === 'pie3DChart' || primary.chartType === 'doughnutChart') {
    const firstSeries = seriesList[0] || {};
    const vals = (Array.isArray(firstSeries.values) ? firstSeries.values : [])
      .map(v => ({ label: firstSeries.xlabels?.[v.x] ?? String(v.x ?? ''), value: Math.max(0, Number(v.y) || 0) }))
      .filter(v => v.value > 0);
    const sum = vals.reduce((a, b) => a + b.value, 0);
    if (sum <= 0) return `<div class="pptx-chart-fallback">🥧 饼图</div>`;
    const cx = w * 0.34;
    const cy = h * 0.5;
    const r = Math.max(24, Math.min(cx - 14, cy - 14));
    const isDoughnut = primary.chartType === 'doughnutChart';
    const innerR = isDoughnut ? r * (Math.min(75, Math.max(25, Number(primary.holeSize) || 50)) / 100) : 0;
    let angle = -Math.PI / 2;
    const paths = [];
    const legendItems = [];
    vals.forEach((pt, idx) => {
      const frac = pt.value / sum;
      const sweep = frac * Math.PI * 2;
      const endAngle = angle + sweep;
      const color = pickChartColor(primary.colors || chart.colors, themeColors, idx);
      if (frac >= 0.999) {
        paths.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${escHtml(color)}" />`);
      } else {
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(endAngle);
        const y2 = cy + r * Math.sin(endAngle);
        const large = sweep > Math.PI ? 1 : 0;
        paths.push(`<path d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 ${large},1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${escHtml(color)}" stroke="#ffffff" stroke-width="1" />`);
      }
      if (idx < 7) {
        const ly = 18 + idx * 17;
        const pctText = `${Math.round(frac * 100)}%`;
        const shortLabel = pt.label.length > 10 ? `${pt.label.slice(0, 9)}…` : pt.label;
        legendItems.push(
          `<rect x="${(w * 0.63).toFixed(1)}" y="${ly - 11}" width="12" height="12" rx="2" fill="${escHtml(color)}" />` +
          `<text x="${(w * 0.63 + 17).toFixed(1)}" y="${ly}" font-size="14" fill="#334155">${escHtml(shortLabel)} ${pctText}</text>`
        );
      }
      angle = endAngle;
    });
    if (innerR > 0) {
      paths.push(`<circle cx="${cx}" cy="${cy}" r="${innerR.toFixed(1)}" fill="#ffffff" />`);
    }
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" style="display:block;background:#ffffff;border-radius:4px;">${paths.join('')}${legendItems.join('')}</svg>`;
  }

  // Scatter / Bubble chart
  if (primary.chartType === 'scatterChart' || primary.chartType === 'bubbleChart') {
    const padL = 36;
    const padR = 14;
    const padT = 18;
    const padB = 26;
    const plotW = Math.max(40, w - padL - padR);
    const plotH = Math.max(40, h - padT - padB);
    const allPts = seriesList.flatMap(s => (Array.isArray(s.values) ? s.values : []));
    const xs = allPts.map(p => Number(p.x)).filter(Number.isFinite);
    const ys = allPts.map(p => Number(p.y)).filter(Number.isFinite);
    if (!xs.length || !ys.length) return `<div class="pptx-chart-fallback">📈 散点图</div>`;
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) === minX ? minX + 1 : Math.max(...xs);
    const minY = Math.min(0, ...ys);
    const maxY = Math.max(...ys) === minY ? minY + 1 : Math.max(...ys);
    const dots = [];
    seriesList.forEach((s, sIdx) => {
      const color = pickChartColor(primary.colors || chart.colors, themeColors, sIdx);
      for (const p of s.values || []) {
        const px = padL + ((Number(p.x) - minX) / (maxX - minX)) * plotW;
        const py = padT + plotH - ((Number(p.y) - minY) / (maxY - minY)) * plotH;
        const rad = primary.chartType === 'bubbleChart' ? Math.max(4, Math.min(16, Math.sqrt(Math.abs(Number(p.size) || 4)) * 2.5)) : 4;
        dots.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${rad.toFixed(1)}" fill="${escHtml(color)}" fill-opacity="0.78" />`);
      }
    });
    return (
      `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" style="display:block;background:#ffffff;border-radius:4px;">` +
      `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#cbd5e1" />` +
      `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#cbd5e1" />` +
      dots.join('') +
      `</svg>`
    );
  }

  // Bar / Column / Line / Area / Combo cartesian charts
  const allGroups = groups.filter(g => Array.isArray(g?.data) && g.data.length > 0);
  const firstS = allGroups[0]?.data?.[0];
  const catOrder = [];
  const catLabels = new Map();
  for (const g of allGroups) {
    for (const s of g.data) {
      for (const v of s.values || []) {
        const k = String(v.x ?? '');
        if (!catLabels.has(k)) {
          catOrder.push(k);
          catLabels.set(k, s.xlabels?.[k] ?? k);
        }
      }
    }
  }
  if (catOrder.length === 0) {
    return `<div class="pptx-chart-fallback">📊 图表 (${escHtml(chartType)})</div>`;
  }

  const isHorizontalBar = (primary.chartType === 'barChart' || primary.chartType === 'bar3DChart') && primary.barDir === 'bar';
  const isStacked = /stacked/i.test(String(primary.grouping || ''));
  let maxVal = 0;
  let minVal = 0;
  if (isStacked) {
    for (const k of catOrder) {
      let posSum = 0;
      let negSum = 0;
      for (const s of primary.data) {
        const pt = (s.values || []).find(v => String(v.x ?? '') === k);
        const y = Number(pt?.y) || 0;
        if (y >= 0) posSum += y;
        else negSum += y;
      }
      if (posSum > maxVal) maxVal = posSum;
      if (negSum < minVal) minVal = negSum;
    }
  } else {
    for (const g of allGroups) {
      for (const s of g.data) {
        for (const v of s.values || []) {
          const y = Number(v.y) || 0;
          if (y > maxVal) maxVal = y;
          if (y < minVal) minVal = y;
        }
      }
    }
  }
  if (maxVal === minVal) maxVal = minVal + 1;

  const padL = isHorizontalBar ? 82 : 52;
  const padR = 16;
  const padT = 34;
  const padB = 36;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(40, h - padT - padB);
  const range = maxVal - minVal;

  const gridSvg = [];
  const shapesSvg = [];
  const labelsSvg = [];
  const legendSvg = [];

  // Legend row at top
  let legendX = padL;
  let globalSeriesIdx = 0;
  for (const g of allGroups) {
    for (const s of g.data) {
      const color = pickChartColor(g.colors || chart.colors, themeColors, globalSeriesIdx);
      const name = String(s.key ?? `系列${globalSeriesIdx + 1}`).slice(0, 10);
      if (legendX + 80 < w) {
        legendSvg.push(
          `<rect x="${legendX}" y="8" width="12" height="12" rx="2" fill="${escHtml(color)}" />` +
          `<text x="${legendX + 16}" y="19" font-size="14" font-weight="600" fill="#334155">${escHtml(name)}</text>`
        );
        legendX += 28 + name.length * 13;
      }
      globalSeriesIdx += 1;
    }
  }

  if (isHorizontalBar) {
    const slotH = plotH / Math.max(1, catOrder.length);
    const barCount = isStacked ? 1 : Math.max(1, primary.data.length);
    const barH = Math.max(4, Math.min(26, (slotH * 0.72) / barCount));
    const zeroX = padL + ((0 - minVal) / range) * plotW;
    gridSvg.push(`<line x1="${zeroX.toFixed(1)}" y1="${padT}" x2="${zeroX.toFixed(1)}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1" />`);
    catOrder.forEach((k, cIdx) => {
      const baseY = padT + cIdx * slotH;
      const lbl = String(catLabels.get(k) || '').slice(0, 8);
      labelsSvg.push(`<text x="${padL - 7}" y="${(baseY + slotH / 2 + 5).toFixed(1)}" text-anchor="end" font-size="13.5" fill="#475569">${escHtml(lbl)}</text>`);
      let stackOffset = 0;
      primary.data.forEach((s, sIdx) => {
        const color = pickChartColor(primary.colors || chart.colors, themeColors, sIdx);
        const pt = (s.values || []).find(v => String(v.x ?? '') === k);
        const y = Number(pt?.y) || 0;
        const segW = (Math.abs(y) / range) * plotW;
        const bx = isStacked ? zeroX + stackOffset : (y >= 0 ? zeroX : zeroX - segW);
        const by = isStacked ? baseY + (slotH - barH) / 2 : baseY + slotH * 0.14 + sIdx * barH;
        shapesSvg.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(1, segW).toFixed(1)}" height="${Math.max(2, barH - 1).toFixed(1)}" rx="2" fill="${escHtml(color)}" />`);
        if (isStacked && y > 0) stackOffset += segW;
      });
    });
  } else {
    // Vertical gridlines & axis
    for (let i = 0; i <= 4; i += 1) {
      const val = minVal + (range * i) / 4;
      const gy = padT + plotH - (plotH * i) / 4;
      gridSvg.push(`<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${padL + plotW}" y2="${gy.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`);
      const numText = Math.abs(val) >= 1000 ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val * 10) / 10);
      gridSvg.push(`<text x="${padL - 6}" y="${(gy + 4.5).toFixed(1)}" text-anchor="end" font-size="13" fill="#64748b">${escHtml(numText)}</text>`);
    }
    const zeroY = padT + plotH - ((0 - minVal) / range) * plotH;
    const slotW = plotW / Math.max(1, catOrder.length);
    const labelStep = Math.max(1, Math.ceil(catOrder.length / Math.max(2, Math.floor(plotW / 56))));
    catOrder.forEach((k, cIdx) => {
      if (cIdx % labelStep !== 0 && cIdx !== catOrder.length - 1) return;
      const cx = padL + (cIdx + 0.5) * slotW;
      const lbl = String(catLabels.get(k) || '').slice(0, 8);
      labelsSvg.push(`<text x="${cx.toFixed(1)}" y="${padT + plotH + 22}" text-anchor="middle" font-size="14" font-weight="500" fill="#334155">${escHtml(lbl)}</text>`);
    });

    let gSeriesOffset = 0;
    for (const g of allGroups) {
      const gType = String(g.chartType || 'barChart');
      const isLineOrArea = /line|area/i.test(gType);
      const gStacked = /stacked/i.test(String(g.grouping || ''));
      if (isLineOrArea) {
        g.data.forEach((s, sIdx) => {
          const color = pickChartColor(g.colors || chart.colors, themeColors, gSeriesOffset + sIdx);
          const pts = [];
          catOrder.forEach((k, cIdx) => {
            const pt = (s.values || []).find(v => String(v.x ?? '') === k);
            if (!pt || !Number.isFinite(Number(pt.y))) return;
            const px = padL + (cIdx + 0.5) * slotW;
            const py = padT + plotH - ((Number(pt.y) - minVal) / range) * plotH;
            pts.push([px, py]);
          });
          if (pts.length > 0) {
            const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
            if (/area/i.test(gType) && pts.length > 1) {
              const areaPts = `${pts[0][0].toFixed(1)},${zeroY.toFixed(1)} ${poly} ${pts[pts.length - 1][0].toFixed(1)},${zeroY.toFixed(1)}`;
              shapesSvg.push(`<polygon points="${areaPts}" fill="${escHtml(color)}" fill-opacity="0.22" />`);
            }
            shapesSvg.push(`<polyline points="${poly}" fill="none" stroke="${escHtml(color)}" stroke-width="2" stroke-linejoin="round" />`);
            for (const [px, py] of pts) {
              shapesSvg.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.8" fill="${escHtml(color)}" />`);
            }
          }
        });
      } else {
        const barCount = gStacked ? 1 : Math.max(1, g.data.length);
        const barW = Math.max(4, Math.min(28, (slotW * 0.72) / barCount));
        catOrder.forEach((k, cIdx) => {
          const groupStartX = padL + cIdx * slotW + (slotW - barW * barCount) / 2;
          let stackY = zeroY;
          g.data.forEach((s, sIdx) => {
            const color = pickChartColor(g.colors || chart.colors, themeColors, gSeriesOffset + sIdx);
            const pt = (s.values || []).find(v => String(v.x ?? '') === k);
            const y = Number(pt?.y) || 0;
            const bh = (Math.abs(y) / range) * plotH;
            const bx = gStacked ? groupStartX : groupStartX + sIdx * barW;
            const by = gStacked ? (y >= 0 ? stackY - bh : stackY) : (y >= 0 ? zeroY - bh : zeroY);
            shapesSvg.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(2, barW - 1.5).toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" rx="1.5" fill="${escHtml(color)}" />`);
            if (gStacked && y >= 0) stackY -= bh;
          });
        });
      }
      gSeriesOffset += g.data.length;
    }
  }

  return (
    `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" style="display:block;background:#ffffff;border-radius:4px;">` +
    gridSvg.join('') +
    shapesSvg.join('') +
    labelsSvg.join('') +
    legendSvg.join('') +
    `</svg>`
  );
}

function renderPptxElement(el, themeColors, depth = 0) {
  if (!el || typeof el !== 'object' || depth > 8) return null;
  const type = String(el.type || '');
  const left = Number(el.left) || 0;
  const top = Number(el.top) || 0;
  const width = Math.max(0, Number(el.width) || 0);
  const height = Math.max(0, Number(el.height) || 0);

  if (type === 'group') {
    const grp = document.createElement('div');
    grp.className = 'pptx-el pptx-el-group';
    grp.style.left = `${left}pt`;
    grp.style.top = `${top}pt`;
    grp.style.width = `${width}pt`;
    grp.style.height = `${height}pt`;
    const tf = buildElementTransform(el);
    if (tf) grp.style.transform = tf;
    const children = [...(Array.isArray(el.elements) ? el.elements : [])]
      .sort((a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0));
    for (const child of children) {
      const node = renderPptxElement(child, themeColors, depth + 1);
      if (node) grp.appendChild(node);
    }
    return grp;
  }

  if (type === 'table') {
    return renderPptxTableElement(el);
  }

  if (type === 'image') {
    const src = el.blob || el.base64 || '';
    if (!src || !isSafeMediaSrc(src)) return null;
    const box = document.createElement('div');
    box.className = 'pptx-el pptx-el-image';
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${width}pt`;
    box.style.height = `${height}pt`;
    const tf = buildElementTransform(el);
    if (tf) box.style.transform = tf;
    const borderCss = buildBorderCssValue(el);
    if (borderCss) box.style.border = borderCss;
    if (el.geom === 'ellipse') box.style.borderRadius = '50%';
    else if (el.geom === 'roundRect') box.style.borderRadius = '8pt';

    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.style.display = 'block';

    // Handle OOXML crop percentages (l/t/r/b in 0-100)
    const rect = el.rect;
    if (rect && (rect.l || rect.t || rect.r || rect.b)) {
      const l = Number(rect.l) || 0;
      const r = Number(rect.r) || 0;
      const t = Number(rect.t) || 0;
      const b = Number(rect.b) || 0;
      const visW = Math.max(5, 100 - l - r);
      const visH = Math.max(5, 100 - t - b);
      img.style.position = 'absolute';
      img.style.width = `${(10000 / visW).toFixed(2)}%`;
      img.style.height = `${(10000 / visH).toFixed(2)}%`;
      img.style.left = `${((-l / visW) * 100).toFixed(2)}%`;
      img.style.top = `${((-t / visH) * 100).toFixed(2)}%`;
      img.style.maxWidth = 'none';
    } else {
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'fill';
    }
    box.appendChild(img);
    return box;
  }

  if (type === 'chart') {
    const box = document.createElement('div');
    box.className = 'pptx-el pptx-el-chart';
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${Math.max(10, width)}pt`;
    box.style.height = `${Math.max(10, height)}pt`;
    box.innerHTML = buildPptxChartSvg(el, themeColors);
    return box;
  }

  if (type === 'diagram') {
    const box = document.createElement('div');
    box.className = 'pptx-el pptx-el-diagram';
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${Math.max(10, width)}pt`;
    box.style.height = `${Math.max(10, height)}pt`;
    if (Array.isArray(el.elements) && el.elements.length > 0) {
      // Fit cached diagram drawing coordinates cleanly into the diagram bounding box
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const ch of el.elements) {
        const cx = Number(ch.left) || 0;
        const cy = Number(ch.top) || 0;
        const cw = Number(ch.width) || 0;
        const chh = Number(ch.height) || 0;
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx + cw > maxX) maxX = cx + cw;
        if (cy + chh > maxY) maxY = cy + chh;
      }
      const spanW = Math.max(1, maxX - minX);
      const spanH = Math.max(1, maxY - minY);
      const inner = document.createElement('div');
      inner.style.position = 'relative';
      inner.style.width = `${spanW}pt`;
      inner.style.height = `${spanH}pt`;
      inner.style.transformOrigin = 'top left';
      const scale = Math.min(width / spanW, height / spanH);
      if (Number.isFinite(scale) && scale > 0 && Math.abs(scale - 1) > 0.02) {
        inner.style.transform = `scale(${scale})`;
      }
      const sorted = [...el.elements].sort((a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0));
      for (const ch of sorted) {
        const normalized = { ...ch, left: (Number(ch.left) || 0) - minX, top: (Number(ch.top) || 0) - minY };
        const node = renderPptxElement(normalized, themeColors, depth + 1);
        if (node) inner.appendChild(node);
      }
      box.appendChild(inner);
    } else if (Array.isArray(el.textList) && el.textList.length > 0) {
      const list = document.createElement('div');
      list.className = 'pptx-smartart-fallback';
      el.textList.forEach(item => {
        const chip = document.createElement('div');
        chip.className = 'pptx-smartart-chip';
        chip.textContent = String(item || '');
        list.appendChild(chip);
      });
      box.appendChild(list);
    }
    return box;
  }

  if (type === 'math') {
    const box = document.createElement('div');
    box.className = 'pptx-el pptx-el-math';
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${Math.max(10, width)}pt`;
    box.style.height = `${Math.max(10, height)}pt`;
    const pic = el.picBlob || el.picBase64 || '';
    if (pic && isSafeMediaSrc(pic)) {
      const img = document.createElement('img');
      img.src = pic;
      img.alt = el.latex || 'Formula';
      img.style.maxWidth = '100%';
      img.style.maxHeight = '100%';
      img.style.objectFit = 'contain';
      box.appendChild(img);
    } else {
      const code = document.createElement('div');
      code.className = 'pptx-math-fallback';
      code.textContent = el.latex || el.text || '∑ Formula';
      box.appendChild(code);
    }
    return box;
  }

  if (type === 'video' || type === 'audio') {
    const box = document.createElement('div');
    box.className = 'pptx-el pptx-el-media-placeholder';
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${Math.max(40, width)}pt`;
    box.style.height = `${Math.max(24, height)}pt`;
    box.textContent = type === 'video' ? '🎬 内嵌视频（下载原文件播放）' : '🔊 内嵌音频（下载原文件播放）';
    return box;
  }

  // Text & Shape elements
  if (type === 'text' || type === 'shape') {
    const box = document.createElement('div');
    box.className = `pptx-el pptx-el-${type}`;
    box.style.left = `${left}pt`;
    box.style.top = `${top}pt`;
    box.style.width = `${Math.max(1, width)}pt`;
    box.style.height = `${Math.max(1, height)}pt`;
    const tf = buildElementTransform(el);
    if (tf) box.style.transform = tf;

    const fillInfo = buildFillCss(el.fill);
    const shapType = String(el.shapType || 'rect');
    const needsSvgShape = type === 'shape' && (
      Boolean(el.path && String(el.path).trim()) ||
      Boolean(el.strokeOnly) ||
      (shapType !== 'rect' && shapType !== 'roundRect' && Boolean(presetShapeSvgGeometry(shapType, 100, 100, el.keypoints)))
    );

    if (needsSvgShape) {
      const svgNode = createSvgShapeElement(el, width, height, fillInfo);
      if (svgNode) box.appendChild(svgNode);
      const shadowCss = buildShadowCss(el.shadow);
      if (shadowCss) box.style.filter = `drop-shadow(${shadowCss})`;
    } else {
      if (fillInfo) {
        if (fillInfo.backgroundColor) box.style.backgroundColor = fillInfo.backgroundColor;
        if (fillInfo.backgroundImage) box.style.backgroundImage = fillInfo.backgroundImage;
        const imgBg = createImageFillBackdrop(fillInfo);
        if (imgBg) box.appendChild(imgBg);
      }
      if (shapType === 'roundRect') {
        const adj = Number(el.keypoints?.adj);
        const radius = Number.isFinite(adj)
          ? `${Math.min(width, height) * Math.max(0.02, Math.min(0.5, adj * 0.5))}pt`
          : `${Math.min(12, Math.min(width, height) * 0.16)}pt`;
        box.style.borderRadius = radius;
      } else if (shapType === 'ellipse') {
        box.style.borderRadius = '50%';
      }
      const borderCss = buildBorderCssValue(el);
      if (borderCss) box.style.border = borderCss;
      const shadowCss = buildShadowCss(el.shadow);
      if (shadowCss) box.style.boxShadow = shadowCss;
    }

    const textLayer = createTextContentLayer(el);
    if (textLayer) box.appendChild(textLayer);
    return box;
  }

  return null;
}

function renderSlideStageDom(slide, slideSize, themeColors) {
  const slideW = Math.max(100, Number(slideSize?.width) || 720);
  const slideH = Math.max(60, Number(slideSize?.height) || 405);
  const stage = document.createElement('div');
  stage.className = 'pptx-slide-canvas';
  stage.style.width = `${slideW}pt`;
  stage.style.height = `${slideH}pt`;

  const bgFill = buildFillCss(slide?.fill);
  if (bgFill) {
    if (bgFill.backgroundColor) stage.style.backgroundColor = bgFill.backgroundColor;
    if (bgFill.backgroundImage) stage.style.backgroundImage = bgFill.backgroundImage;
    const bgImg = createImageFillBackdrop(bgFill);
    if (bgImg) stage.appendChild(bgImg);
  } else {
    stage.style.backgroundColor = '#ffffff';
  }

  const paintList = [
    ...(Array.isArray(slide?.layoutElements) ? slide.layoutElements : []),
    ...(Array.isArray(slide?.elements) ? slide.elements : []),
  ].sort((a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0));

  for (const el of paintList) {
    const node = renderPptxElement(el, themeColors, 0);
    if (node) stage.appendChild(node);
  }
  return stage;
}

export async function mountPptxPreviewElement(rootEl, opts = {}) {
  if (!rootEl) return;
  if (typeof rootEl._dshOfficeCleanup === 'function') {
    try { rootEl._dshOfficeCleanup(); } catch { }
  }

  const primaryUrl = String(opts.src || rootEl.dataset.officeSrc || '').trim();
  const backupUrl = String(opts.backupSrc || rootEl.dataset.backupSrc || '').trim();
  const knownSize = Number(opts.size ?? rootEl.dataset.officeBytes) || 0;

  const indicatorEl = rootEl.querySelector('[data-office-indicator="1"]');
  const statusEl = rootEl.querySelector('[data-office-status="1"]');
  const progressBarEl = rootEl.querySelector('[data-office-progress-bar="1"]');
  const progressTextEl = rootEl.querySelector('[data-office-progress-text="1"]');
  const loaderEl = rootEl.querySelector('[data-office-loader="1"]');
  const errorEl = rootEl.querySelector('[data-office-error="1"]');
  const errorTextEl = rootEl.querySelector('[data-office-error-text="1"]');
  const stageEl = rootEl.querySelector('[data-office-stage="1"]');
  const modeToggleBtn = rootEl.querySelector('[data-office-mode-toggle="1"]');
  const zoomOutBtn = rootEl.querySelector('[data-office-zoom-out="1"]');
  const zoomInBtn = rootEl.querySelector('[data-office-zoom-in="1"]');
  const zoomFitBtn = rootEl.querySelector('[data-office-zoom-fit="1"]');
  const zoomLabelEl = rootEl.querySelector('[data-office-zoom-label="1"]');

  const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
  const blobUrls = new Set();
  let destroyed = false;
  let lazyObserver = null;
  let visibleObserver = null;
  let resizeObserver = null;
  let zoomFactor = 1.0;
  let viewMode = 'scroll'; // 'scroll' (vertical stream) | 'deck' (single-slide pager)
  let activeSlideIdx = 0;

  const disconnectObservers = () => {
    try { lazyObserver?.disconnect?.(); } catch { }
    try { visibleObserver?.disconnect?.(); } catch { }
    try { resizeObserver?.disconnect?.(); } catch { }
    lazyObserver = null;
    visibleObserver = null;
    resizeObserver = null;
  };

  const cleanup = () => {
    destroyed = true;
    try { abortCtrl?.abort?.(); } catch { }
    disconnectObservers();
    revokeBlobUrlSet(blobUrls);
    if (stageEl) stageEl.innerHTML = '';
  };
  rootEl._dshOfficeCleanup = cleanup;

  const showError = msg => {
    if (destroyed) return;
    if (loaderEl) loaderEl.style.display = 'none';
    if (errorEl) errorEl.style.display = 'flex';
    if (errorTextEl) errorTextEl.textContent = msg || 'PPT 演示文稿加载失败，请重试或保存原文件查看';
    if (statusEl) statusEl.textContent = '加载失败';
  };

  if (!primaryUrl) {
    showError('缺少 PPT 文件流地址');
    return;
  }

  try {
    const updateProgress = (loaded, total) => {
      if (destroyed) return;
      const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      if (progressBarEl && total > 0) progressBarEl.style.width = `${pct}%`;
      if (progressTextEl) {
        progressTextEl.textContent = total > 0
          ? `正在加载 PPT… ${formatByteCount(loaded)} / ${formatByteCount(total)} (${pct}%)`
          : `正在加载 PPT… ${formatByteCount(loaded)}`;
      }
    };

    const [pptxLib, rawBytes] = await Promise.all([
      loadPptxToJson(),
      fetchWithBackup(primaryUrl, backupUrl, {
        signal: abortCtrl?.signal,
        onProgress: updateProgress,
        knownSize,
      }),
    ]);

    if (destroyed) return;

    if (hasOle2MagicHeader(rawBytes)) {
      showError('该文件为旧版 .ppt 二进制格式或已加密保护，浏览器暂无法直接解析，请点击「保存/分享原文件」打开。');
      return;
    }
    if (!hasZipMagicHeader(rawBytes)) {
      showError('返回内容不是有效的 .pptx 演示文稿，请点击「保存/分享原文件」查看。');
      return;
    }

    if (progressBarEl) progressBarEl.style.width = '100%';
    if (progressTextEl) progressTextEl.textContent = '正在解析幻灯片结构…';

    const byteLen = rawBytes.byteLength || knownSize || 0;
    const arrayBuffer = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);
    const parseFn = pptxLib?.parse || pptxLib?.default?.parse;
    if (typeof parseFn !== 'function') {
      throw new Error('pptxtojson 引擎不可用');
    }

    const parsed = await parseFn(arrayBuffer, {
      imageMode: 'blob',
      videoMode: 'none',
      audioMode: 'none',
      singleLineSpacingFactor: 1.15,
    });
    collectBlobUrlsFromPptxResult(parsed, blobUrls);

    if (destroyed) {
      revokeBlobUrlSet(blobUrls);
      return;
    }

    const slides = Array.isArray(parsed?.slides) ? parsed.slides : [];
    if (slides.length === 0) {
      showError('该 PPT 演示文稿没有可显示的幻灯片');
      return;
    }

    const slideSize = {
      width: Math.max(100, Number(parsed?.size?.width) || 720),
      height: Math.max(60, Number(parsed?.size?.height) || 405),
    };
    const slidePxW = slideSize.width * PT_TO_PX;
    const slidePxH = slideSize.height * PT_TO_PX;
    const themeColors = Array.isArray(parsed?.themeColors) ? parsed.themeColors : [];

    if (loaderEl) loaderEl.style.display = 'none';
    if (statusEl) statusEl.textContent = byteLen > 0 ? formatByteCount(byteLen) : `${slides.length} 页`;

    const updateToolbarUi = () => {
      if (indicatorEl) indicatorEl.textContent = `📊 ${activeSlideIdx + 1} / ${slides.length}`;
      if (modeToggleBtn) {
        modeToggleBtn.textContent = viewMode === 'scroll' ? '🎞️ 翻页' : '📜 列表';
        modeToggleBtn.title = viewMode === 'scroll' ? '切换为单页翻页模式' : '切换为纵向滚动列表模式';
      }
      if (zoomLabelEl) zoomLabelEl.textContent = `${Math.round(zoomFactor * 100)}%`;
      if (zoomOutBtn) zoomOutBtn.disabled = zoomFactor <= ZOOM_STEPS[0] + 0.001;
      if (zoomInBtn) zoomInBtn.disabled = zoomFactor >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001;
    };

    const computeSlideBoxDims = () => {
      const containerW = stageEl?.clientWidth || rootEl.clientWidth || 360;
      const baseW = Math.max(240, containerW - 20);
      const targetW = Math.round(baseW * zoomFactor);
      const scale = targetW / slidePxW;
      const targetH = Math.round(slidePxH * scale);
      return { targetW, targetH, scale };
    };

    const buildSlideCard = idx => {
      const slide = slides[idx];
      const { targetW, targetH, scale } = computeSlideBoxDims();
      const card = document.createElement('div');
      card.className = 'pptx-slide-card';
      card.dataset.slideIndex = String(idx);

      const frame = document.createElement('div');
      frame.className = 'pptx-slide-frame';
      frame.style.width = `${targetW}px`;
      frame.style.height = `${targetH}px`;

      const badge = document.createElement('div');
      badge.className = 'pptx-slide-badge';
      badge.textContent = `${idx + 1} / ${slides.length}`;
      frame.appendChild(badge);
      card.appendChild(frame);

      const mountSlideDom = () => {
        if (frame.dataset.rendered === '1' || destroyed) return;
        frame.dataset.rendered = '1';
        const dims = computeSlideBoxDims();
        frame.style.width = `${dims.targetW}px`;
        frame.style.height = `${dims.targetH}px`;
        const stage = renderSlideStageDom(slide, slideSize, themeColors);
        stage.style.transform = `scale(${dims.scale})`;
        stage.style.transformOrigin = 'top left';
        frame.insertBefore(stage, badge);
        frame.classList.add('is-rendered');
      };

      const rawNote = String(slide?.note || '').trim();
      if (rawNote) {
        const cleanNoteHtml = sanitizeOfficeHtml(rawNote);
        const body = document.createElement('div');
        body.className = 'pptx-slide-note-body';
        body.innerHTML = cleanNoteHtml;
        if ((body.textContent || '').trim()) {
          const noteWrap = document.createElement('details');
          noteWrap.className = 'pptx-slide-note';
          const summary = document.createElement('summary');
          summary.textContent = '📝 演讲者备注';
          noteWrap.appendChild(summary);
          noteWrap.appendChild(body);
          card.appendChild(noteWrap);
        }
      }

      card._mountSlideDom = mountSlideDom;
      card._rescaleSlide = () => {
        const dims = computeSlideBoxDims();
        frame.style.width = `${dims.targetW}px`;
        frame.style.height = `${dims.targetH}px`;
        const stage = frame.querySelector('.pptx-slide-canvas');
        if (stage) {
          stage.style.transform = `scale(${dims.scale})`;
        }
      };
      return card;
    };

    const renderView = () => {
      if (destroyed || !stageEl) return;
      disconnectObservers();
      stageEl.innerHTML = '';
      stageEl.classList.toggle('is-zoomed', zoomFactor > 1.01);
      stageEl.classList.toggle('is-pptx-deck', viewMode === 'deck');
      stageEl.classList.toggle('is-pptx-scroll', viewMode === 'scroll');

      if (viewMode === 'deck') {
        activeSlideIdx = Math.max(0, Math.min(slides.length - 1, activeSlideIdx));
        const card = buildSlideCard(activeSlideIdx);
        card._mountSlideDom();
        stageEl.appendChild(card);

        const navBar = document.createElement('div');
        navBar.className = 'pptx-deck-nav';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'media-toolbar-pill';
        prevBtn.textContent = '‹ 上一页';
        prevBtn.disabled = activeSlideIdx <= 0;
        prevBtn.onclick = () => {
          if (activeSlideIdx > 0) {
            activeSlideIdx -= 1;
            renderView();
          }
        };

        const counter = document.createElement('span');
        counter.className = 'pptx-deck-counter';
        counter.textContent = `第 ${activeSlideIdx + 1} / ${slides.length} 页`;

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'media-toolbar-pill';
        nextBtn.textContent = '下一页 ›';
        nextBtn.disabled = activeSlideIdx >= slides.length - 1;
        nextBtn.onclick = () => {
          if (activeSlideIdx < slides.length - 1) {
            activeSlideIdx += 1;
            renderView();
          }
        };

        navBar.appendChild(prevBtn);
        navBar.appendChild(counter);
        navBar.appendChild(nextBtn);
        stageEl.appendChild(navBar);

        // Touch horizontal swipe in deck mode (when not zoomed)
        let swipeStartX = 0;
        let swipeStartY = 0;
        card.addEventListener('touchstart', ev => {
          if (zoomFactor > 1.01 || ev.touches.length !== 1) return;
          swipeStartX = ev.touches[0].clientX;
          swipeStartY = ev.touches[0].clientY;
        }, { passive: true });
        card.addEventListener('touchend', ev => {
          if (zoomFactor > 1.01 || ev.changedTouches.length !== 1) return;
          const dx = ev.changedTouches[0].clientX - swipeStartX;
          const dy = ev.changedTouches[0].clientY - swipeStartY;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            if (dx < 0 && activeSlideIdx < slides.length - 1) {
              activeSlideIdx += 1;
              renderView();
            } else if (dx > 0 && activeSlideIdx > 0) {
              activeSlideIdx -= 1;
              renderView();
            }
          }
        }, { passive: true });

        updateToolbarUi();
      } else {
        const cards = slides.map((_, idx) => {
          const card = buildSlideCard(idx);
          stageEl.appendChild(card);
          return card;
        });

        // Immediately render first 3 slides so initial paint is instant
        for (let i = 0; i < Math.min(3, cards.length); i += 1) {
          cards[i]._mountSlideDom();
        }

        if (typeof IntersectionObserver === 'function') {
          lazyObserver = new IntersectionObserver(entries => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                entry.target._mountSlideDom?.();
                lazyObserver?.unobserve(entry.target);
              }
            }
          }, { rootMargin: '500px 0px' });

          visibleObserver = new IntersectionObserver(entries => {
            let bestIdx = -1;
            let bestRatio = 0;
            for (const entry of entries) {
              if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
                bestRatio = entry.intersectionRatio;
                bestIdx = Number(entry.target.dataset.slideIndex);
              }
            }
            if (bestIdx >= 0 && bestIdx !== activeSlideIdx) {
              activeSlideIdx = bestIdx;
              if (indicatorEl) indicatorEl.textContent = `📊 ${activeSlideIdx + 1} / ${slides.length}`;
            }
          }, { threshold: [0.25, 0.55] });

          for (const card of cards) {
            lazyObserver.observe(card);
            visibleObserver.observe(card);
          }
        } else {
          cards.forEach(c => c._mountSlideDom());
        }

        updateToolbarUi();
      }

      if (typeof ResizeObserver === 'function' && stageEl) {
        let lastW = stageEl.clientWidth;
        resizeObserver = new ResizeObserver(() => {
          if (destroyed || !stageEl) return;
          const nextW = stageEl.clientWidth;
          if (Math.abs(nextW - lastW) >= 12) {
            lastW = nextW;
            const allCards = stageEl.querySelectorAll('.pptx-slide-card');
            allCards.forEach(c => c._rescaleSlide?.());
          }
        });
        resizeObserver.observe(stageEl);
      }
    };

    const rescaleAll = () => {
      if (!stageEl) return;
      stageEl.classList.toggle('is-zoomed', zoomFactor > 1.01);
      stageEl.querySelectorAll('.pptx-slide-card').forEach(c => c._rescaleSlide?.());
      updateToolbarUi();
    };

    if (modeToggleBtn) {
      modeToggleBtn.style.display = 'inline-flex';
      modeToggleBtn.onclick = () => {
        viewMode = viewMode === 'scroll' ? 'deck' : 'scroll';
        renderView();
      };
    }
    if (zoomOutBtn) {
      zoomOutBtn.onclick = () => {
        const next = [...ZOOM_STEPS].reverse().find(z => z < zoomFactor - 0.01);
        if (next) {
          zoomFactor = next;
          rescaleAll();
        }
      };
    }
    if (zoomInBtn) {
      zoomInBtn.onclick = () => {
        const next = ZOOM_STEPS.find(z => z > zoomFactor + 0.01);
        if (next) {
          zoomFactor = next;
          rescaleAll();
        }
      };
    }
    if (zoomFitBtn) {
      zoomFitBtn.onclick = () => {
        zoomFactor = 1.0;
        rescaleAll();
      };
    }

    renderView();
  } catch (err) {
    if (destroyed || err?.name === 'AbortError') return;
    showError(`PPT 演示文稿渲染失败：${err?.message || '文件损坏或格式不兼容'}`);
  }
}

export async function mountOfficePreviewElement(rootEl, opts = {}) {
  if (!rootEl) return;
  const officeType = String(opts.officeType || rootEl.dataset.officeType || '').toLowerCase();
  if (officeType === 'docx') {
    return mountDocxPreviewElement(rootEl, opts);
  }
  if (officeType === 'pptx') {
    return mountPptxPreviewElement(rootEl, opts);
  }
}
