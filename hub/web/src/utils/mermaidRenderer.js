// Lazy-loaded, theme-aware, cached Mermaid diagram renderer with fullscreen pinch-zoom lightbox bridge.
// Never loaded on startup — `mermaid` chunks are dynamically imported ONLY when a page actually contains `.mermaid-card`.

const MAX_SVG_CACHE = 60;
const renderedSvgCache = new Map();
let mermaidModulePromise = null;
let lastInitializedTheme = '';
let renderSeq = 0;

export function detectEffectiveMermaidTheme(documentRef = typeof document !== 'undefined' ? document : null, windowRef = typeof window !== 'undefined' ? window : null) {
  const attrTheme = documentRef?.documentElement?.getAttribute?.('data-theme') || '';
  if (attrTheme === 'dark') return 'dark';
  if (attrTheme === 'light') return 'light';
  try {
    if (windowRef?.matchMedia?.('(prefers-color-scheme: dark)')?.matches) {
      return 'dark';
    }
  } catch { }
  return 'light';
}

export function normalizeMermaidSource(rawCode = '') {
  return String(rawCode || '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function sanitizeSvgStyleForXml(svgText) {
  return svgText.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (full, attrs, css) => {
    if (css.includes('<![CDATA[')) return full;
    // Escape XML-unsafe characters inside <style> so strict XML SVG-in-<img> parsers never fail
    const safeCss = css.replace(/]]>/g, ']]&gt;');
    return `<style${attrs}><![CDATA[${safeCss}]]></style>`;
  });
}

export function buildMermaidSvgDataUri(svgMarkup, { theme = 'light' } = {}) {
  const raw = String(svgMarkup || '').trim();
  if (!raw || !/<svg\b/i.test(raw)) return '';
  let svg = sanitizeSvgStyleForXml(raw);

  // Extract viewBox strictly from the root <svg ...> opening tag
  const openTagMatch = /<svg\b([^>]*)>/i.exec(svg);
  if (!openTagMatch) return '';
  const origAttrs = openTagMatch[1] || '';

  const vbMatch = /\bviewBox\s*=\s*["']\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(origAttrs);
  let cleanAttrs = origAttrs;
  // Strip root width/height/style so explicit viewBox + pixel dimensions govern <img> lightbox cleanly
  cleanAttrs = cleanAttrs.replace(/\s+\b(?:width|height|style)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  if (!/\bxmlns\s*=/i.test(cleanAttrs)) {
    cleanAttrs = ` xmlns="http://www.w3.org/2000/svg"${cleanAttrs}`;
  }
  if (/\bxlink:/i.test(svg) && !/\bxmlns:xlink\s*=/i.test(cleanAttrs)) {
    cleanAttrs = `${cleanAttrs} xmlns:xlink="http://www.w3.org/1999/xlink"`;
  }

  let backdropRect = '';
  if (vbMatch) {
    const vbX = Number(vbMatch[1]) || 0;
    const vbY = Number(vbMatch[2]) || 0;
    const vbW = Math.max(120, Math.ceil(Number(vbMatch[3]) || 800));
    const vbH = Math.max(120, Math.ceil(Number(vbMatch[4]) || 600));
    const pad = 24;
    const fullW = vbW + pad * 2;
    const fullH = vbH + pad * 2;
    const bgFill = theme === 'dark' ? '#0f172a' : '#ffffff';
    cleanAttrs = cleanAttrs.replace(/\s+\bviewBox\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    cleanAttrs = `${cleanAttrs} viewBox="${vbX - pad} ${vbY - pad} ${fullW} ${fullH}" width="${fullW}" height="${fullH}"`;
    backdropRect = `<rect x="${vbX - pad}" y="${vbY - pad}" width="${fullW}" height="${fullH}" rx="14" fill="${bgFill}" />`;
  }

  svg = svg.replace(/<svg\b[^>]*>/i, `<svg${cleanAttrs}>${backdropRect}`);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function loadMermaidEngine() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid/dist/mermaid.esm.min.mjs')
      .then(mod => mod?.default || mod)
      .catch(() => null);
  }
  return mermaidModulePromise;
}

function ensureMermaidInitialized(mermaid, theme) {
  if (!mermaid || lastInitializedTheme === theme) return;
  const isDark = theme === 'dark';
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    flowchart: {
      htmlLabels: false,
      useMaxWidth: true,
      curve: 'basis',
      padding: 18,
      wrappingWidth: 360,
      nodeSpacing: 36,
      rankSpacing: 46,
    },
    sequence: {
      useMaxWidth: true,
      wrap: true,
      actorMargin: 44,
      messageMargin: 36,
    },
    themeVariables: isDark
      ? {
        darkMode: true,
        background: '#0f172a',
        mainBkg: '#1e293b',
        primaryColor: '#1e293b',
        primaryTextColor: '#f8fafc',
        primaryBorderColor: '#60a5fa',
        lineColor: '#94a3b8',
        textColor: '#f1f5f9',
        secondaryColor: '#1e293b',
        tertiaryColor: '#162033',
        clusterBkg: '#131c31',
        clusterBorder: '#475569',
        edgeLabelBackground: '#0f172a',
        actorBkg: '#1e293b',
        actorBorder: '#60a5fa',
        actorTextColor: '#f8fafc',
        signalColor: '#cbd5e1',
        signalTextColor: '#f1f5f9',
        noteBkgColor: '#1e3a5f',
        noteTextColor: '#f8fafc',
        noteBorderColor: '#60a5fa',
        fontSize: '15px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif',
      }
      : {
        darkMode: false,
        background: '#ffffff',
        mainBkg: '#eff6ff',
        primaryColor: '#eff6ff',
        primaryTextColor: '#0f172a',
        primaryBorderColor: '#3b82f6',
        lineColor: '#475569',
        textColor: '#0f172a',
        secondaryColor: '#f8fafc',
        tertiaryColor: '#f1f5f9',
        clusterBkg: '#f8fafc',
        clusterBorder: '#94a3b8',
        edgeLabelBackground: '#ffffff',
        actorBkg: '#eff6ff',
        actorBorder: '#3b82f6',
        actorTextColor: '#0f172a',
        signalColor: '#334155',
        signalTextColor: '#0f172a',
        noteBkgColor: '#fefce8',
        noteTextColor: '#1e293b',
        noteBorderColor: '#eab308',
        fontSize: '15px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif',
      },
  });
  lastInitializedTheme = theme;
}

function getCachedSvg(cacheKey) {
  const hit = renderedSvgCache.get(cacheKey);
  if (!hit) return '';
  renderedSvgCache.delete(cacheKey);
  renderedSvgCache.set(cacheKey, hit);
  return hit;
}

function setCachedSvg(cacheKey, svgHtml) {
  if (!cacheKey || !svgHtml) return;
  if (renderedSvgCache.has(cacheKey)) renderedSvgCache.delete(cacheKey);
  renderedSvgCache.set(cacheKey, svgHtml);
  while (renderedSvgCache.size > MAX_SVG_CACHE) {
    const oldest = renderedSvgCache.keys().next().value;
    if (!oldest) break;
    renderedSvgCache.delete(oldest);
  }
}

function applyRenderedSvgToCard(cardEl, svgHtml, theme) {
  const stage = cardEl.querySelector('.mermaid-diagram-stage');
  if (!stage) return;
  stage.innerHTML = svgHtml;
  const svgEl = stage.querySelector('svg');
  if (svgEl) {
    svgEl.removeAttribute('height');
    svgEl.style.maxWidth = '100%';
    svgEl.style.height = 'auto';
    svgEl.style.display = 'block';
    svgEl.style.margin = '0 auto';
  }
  cardEl.dataset.mermaidState = 'rendered';
  cardEl.dataset.mermaidTheme = theme;
  cardEl.classList.remove('is-loading', 'is-error');
  cardEl.classList.add('is-rendered');
  const zoomBtn = cardEl.querySelector('.mermaid-zoom-btn');
  if (zoomBtn) zoomBtn.style.display = 'inline-flex';
}

export async function hydrateMermaidDiagramsIn(containerEl, opts = {}) {
  if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
  const cards = Array.from(containerEl.querySelectorAll('.mermaid-card'));
  if (cards.length === 0) return;

  const documentRef = opts.documentRef || (typeof document !== 'undefined' ? document : null);
  const windowRef = opts.windowRef || (typeof window !== 'undefined' ? window : null);
  const theme = opts.theme || detectEffectiveMermaidTheme(documentRef, windowRef);

  const pendingCards = [];
  for (const card of cards) {
    const srcEl = card.querySelector('pre.mermaid-src');
    const code = normalizeMermaidSource(srcEl ? srcEl.textContent : '');
    if (!code) continue;
    const cacheKey = `${theme}::${code}`;
    if (card.dataset.mermaidRenderedKey === cacheKey && card.classList.contains('is-rendered')) {
      continue;
    }
    const cached = getCachedSvg(cacheKey);
    if (cached) {
      card.dataset.mermaidRenderedKey = cacheKey;
      applyRenderedSvgToCard(card, cached, theme);
      continue;
    }
    pendingCards.push({ card, code, cacheKey });
  }

  if (pendingCards.length === 0) return;

  const mermaid = opts.mermaidEngine || (await loadMermaidEngine());
  if (!mermaid || typeof mermaid.render !== 'function') {
    for (const item of pendingCards) {
      item.card.classList.remove('is-loading');
      item.card.classList.add('is-error');
    }
    return;
  }

  ensureMermaidInitialized(mermaid, theme);

  for (const { card, code, cacheKey } of pendingCards) {
    if (!card.isConnected && card.isConnected !== undefined) continue;
    const renderId = `dsh_mmd_${++renderSeq}`;
    try {
      const result = await mermaid.render(renderId, code);
      const svg = typeof result === 'string' ? result : String(result?.svg || '');
      if (!svg || !/<svg\b/i.test(svg)) {
        throw new Error('empty svg');
      }
      setCachedSvg(cacheKey, svg);
      if (!card.isConnected && card.isConnected !== undefined) continue;
      const scroller = typeof card.closest === 'function' ? card.closest('#chatMessages') : null;
      let prevH = 0;
      let wasAboveViewport = false;
      if (
        scroller &&
        typeof card.getBoundingClientRect === 'function' &&
        typeof scroller.getBoundingClientRect === 'function'
      ) {
        const cardRect = card.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        prevH = Number(cardRect?.height) || 0;
        wasAboveViewport = Number.isFinite(cardRect?.top) && Number.isFinite(scrollerRect?.top) && cardRect.top < scrollerRect.top + 8;
      }
      card.dataset.mermaidRenderedKey = cacheKey;
      applyRenderedSvgToCard(card, svg, theme);
      if (scroller) {
        if (wasAboveViewport && typeof card.getBoundingClientRect === 'function') {
          const nextH = Number(card.getBoundingClientRect()?.height) || 0;
          const delta = nextH - prevH;
          if (delta > 0 && (scroller.scrollTop || 0) > 0) {
            scroller.scrollTop = Math.max(0, Math.round((scroller.scrollTop || 0) + delta));
          }
        }
        try {
          if (typeof scroller.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            scroller.dispatchEvent(new CustomEvent('dsh:chat-layout-settled', { bubbles: false }));
          }
        } catch { }
      }
    } catch {
      // Clean up any stray error container Mermaid might have appended to document.body
      try {
        documentRef?.getElementById?.(`d${renderId}`)?.remove?.();
        documentRef?.getElementById?.(renderId)?.remove?.();
      } catch { }
      if (card.isConnected || card.isConnected === undefined) {
        card.dataset.mermaidState = 'error';
        card.classList.remove('is-loading', 'is-rendered');
        card.classList.add('is-error');
        const zoomBtn = card.querySelector('.mermaid-zoom-btn');
        if (zoomBtn) zoomBtn.style.display = 'none';
      }
    }
  }
}

export function toggleMermaidSource(btnEl) {
  const card = btnEl?.closest?.('.mermaid-card');
  if (!card) return;
  const showingSource = card.classList.toggle('show-source');
  btnEl.textContent = showingSource ? '📊 看图' : '</> 源码';
}

export function openMermaidLightbox(triggerEl, openImageLightboxFn) {
  const card = triggerEl?.closest?.('.mermaid-card');
  if (!card) return false;
  const svgEl = card.querySelector('.mermaid-diagram-stage svg');
  if (!svgEl) return false;
  const theme = card.dataset.mermaidTheme || detectEffectiveMermaidTheme();
  let serializedSvg = '';
  try {
    if (typeof XMLSerializer !== 'undefined' && typeof svgEl.nodeType === 'number') {
      serializedSvg = new XMLSerializer().serializeToString(svgEl);
    }
  } catch { }
  if (!serializedSvg) serializedSvg = svgEl.outerHTML || '';
  const dataUri = buildMermaidSvgDataUri(serializedSvg, { theme });
  if (!dataUri) return false;
  const opener =
    typeof openImageLightboxFn === 'function'
      ? openImageLightboxFn
      : (typeof window !== 'undefined' ? window.openImageLightbox : null);
  if (typeof opener !== 'function') return false;
  opener({
    src: dataUri,
    alreadyOriginal: true,
    title: 'Mermaid 图表.svg',
    downloadUrl: dataUri,
  });
  return true;
}

export function clearMermaidSvgCache() {
  renderedSvgCache.clear();
  lastInitializedTheme = '';
}
