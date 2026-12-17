import { esc } from './format.ts';
import { refreshMediaUrlAuth } from './filePreview.ts';

function unescapeHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseEscapedMarkdownDest(rawDest: string) {
  let trimmed = String(rawDest || '').trim();
  let angleBracketed = false;
  const angleMatch =
    /^&lt;([^\n]*?)&gt;(?:\s+(?:&quot;[^"\n]*?&quot;|&#39;[^'\n]*?&#39;))?$/.exec(trimmed) ||
    /^<([^\n]*?)>(?:\s+(?:"[^"\n]*?"|'[^'\n]*?'))?$/.exec(trimmed);
  if (angleMatch) {
    trimmed = angleMatch[1].trim();
    angleBracketed = true;
  } else {
    const bareTitleMatch =
      /^(\S+)\s+(?:&quot;[^"\n]*?&quot;|&#39;[^'\n]*?&#39;|"[^"\n]*?"|'[^'\n]*?')$/.exec(trimmed);
    if (bareTitleMatch) {
      trimmed = bareTitleMatch[1].trim();
    }
  }
  return {
    dest: unescapeHtmlEntities(trimmed).trim(),
    angleBracketed,
  };
}

function isLocalFileMarkdownDest(rawDest: string, angleBracketed = false) {
  const dest = String(rawDest || '').trim();
  if (!dest || dest.startsWith('#') || dest.startsWith('//')) return false;
  if (/^file:\/\//i.test(dest)) return true;
  if (/^[A-Za-z]:[/\\]/.test(dest)) return true;
  // Reject any URI scheme (http:, https:, mailto:, javascript:, data:, tel:, customization:, sidecar:, conversation:, etc.)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(dest)) return false;
  // Reject glob wildcards like report/findings-*.md
  if (/[*?]/.test(dest)) return false;
  // Well-known Unix absolute/home local path roots (including extensionless files like Caddyfile / Makefile)
  if (/^(?:\/Users\/|\/home\/|\/Volumes\/|\/tmp\/|\/opt\/|\/var\/|\/private\/|~\/)/.test(dest)) {
    return true;
  }
  // Bare relative paths without <...> must not contain spaces (avoids matching Chinese prose like [注](见 a.md))
  if (!angleBracketed && /\s/.test(dest)) return false;
  const pathWithoutAnchor = dest.replace(/#L\d+(?:-L?\d+)?$/i, '').trim();
  if (!pathWithoutAnchor || pathWithoutAnchor.endsWith('/')) return false;
  if (
    !pathWithoutAnchor.includes('/') &&
    !pathWithoutAnchor.includes('\\') &&
    /\.(?:com|org|net|gov|edu|vip|cn|co|uk|de|jp|xyz|site|online|store|tech)$/i.test(pathWithoutAnchor)
  ) {
    return false;
  }
  return /\.[a-zA-Z0-9]{1,10}$/.test(pathWithoutAnchor);
}

function normalizeMarkdownLocalPath(raw: string): string {
  let clean = parseEscapedMarkdownDest(raw).dest
    .replace(/^file:\/\//i, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .trim();
  for (let i = 0; i < 2; i += 1) {
    if (!/%[0-9a-fA-F]{2}/.test(clean)) break;
    try {
      const dec = decodeURIComponent(clean);
      if (dec === clean) break;
      clean = dec;
    } catch {
      break;
    }
  }
  if (/^\/[A-Za-z]:[/\\]/.test(clean)) {
    clean = clean.slice(1);
  }
  return clean;
}

const KNOWN_PLUGIN_DISPLAY_NAMES = {
  cloudflare: 'Cloudflare',
  railway: 'Railway',
  figma: 'Figma',
  canva: 'Canva',
  netlify: 'Netlify',
  auth0: 'Auth0',
  clickup: 'ClickUp',
  gdocs: 'Google Docs',
  gsheets: 'Google Sheets',
  gslides: 'Google Slides',
  'gemini-api': 'Gemini API',
  'chrome-devtools-plugin': 'Chrome DevTools',
  'android-cli-plugin': 'Android CLI',
  invideo: 'invideo',
  looker: 'Looker',
  databricks: 'Databricks',
  'arize-skills': 'Arize AX',
  'zoho-bigin': 'Zoho Bigin',
  'atlassian-twg-cli': 'Atlassian Teamwork Graph',
  genomics: 'Genomics',
  'science-overview': 'Science Overview',
};

export function formatPluginCatalogMeta(catalogId: string) {
  const cleanId = String(catalogId || '').trim();
  const parts = cleanId.split('/').filter(Boolean);
  const slug = parts[parts.length - 1] || cleanId;
  const publisher = parts.length >= 2 ? parts[0] : '';
  const publisherLabel = publisher === 'antigravity-plugins-official'
    ? 'Google 官方插件'
    : publisher === 'antigravity-plugins-partners'
      ? '官方合作插件'
      : (publisher || 'Antigravity 插件市场');
  const displayName = KNOWN_PLUGIN_DISPLAY_NAMES[slug.toLowerCase()]
    || slug
      .split(/[-_]+/)
      .filter(Boolean)
      .map(seg => seg.charAt(0).toUpperCase() + seg.slice(1))
      .join(' ')
    || cleanId;
  return { catalogId: cleanId, slug, publisher, publisherLabel, displayName };
}

export function renderPluginCardHtml(rawCatalogId: string, inline = false): string {
  const meta = formatPluginCatalogMeta(rawCatalogId);
  const safeId = esc(meta.catalogId);
  const encId = encodeURIComponent(meta.catalogId).replace(/'/g, '%27');
  const tag = inline ? 'span' : 'div';
  return `<${tag} class="md-plugin-card${inline ? ' inline' : ''}" role="button" tabindex="0" data-plugin-catalog-id="${safeId}" data-plugin-slug="${esc(meta.slug)}" onclick="event.stopPropagation(); openAntigravityPluginSheet({ catalogId: decodeURIComponent('${encId}') })">` +
    `<span class="md-plugin-card-icon">🧩</span>` +
    `<span class="md-plugin-card-main">` +
    `<span class="md-plugin-card-title-row">` +
    `<span class="md-plugin-card-name">${esc(meta.displayName)}</span>` +
    `<span class="md-plugin-card-badge" data-plugin-status-badge="1">${esc(meta.publisherLabel)}</span>` +
    `</span>` +
    `<span class="md-plugin-card-sub" data-plugin-card-sub="1">${safeId} · 点击查看本机安装状态与详情</span>` +
    `</span>` +
    `<span class="md-plugin-card-cta">详情 ›</span>` +
    `</${tag}>`;
}

export function renderAgentEmbedHtml(rawSrc: string, inline = false): string {
  const parsedDest = parseEscapedMarkdownDest(String(rawSrc || ''));
  const unwrappedDest = parsedDest.dest;
  if (!isLocalFileMarkdownDest(unwrappedDest, parsedDest.angleBracketed)) {
    return '';
  }
  const cleanPath = normalizeMarkdownLocalPath(unwrappedDest);
  if (!cleanPath || !/\.(html?|xhtml)$/i.test(cleanPath.split('?')[0] || cleanPath)) {
    return '';
  }
  const baseName = cleanPath.split(/[/\\]/).filter(Boolean).pop() || 'widget.html';
  const encodedPath = encodeURIComponent(cleanPath).replace(/'/g, '%27');
  const cachedHeightRaw =
    typeof window !== 'undefined' && (window as any).__dshAgentEmbedHeightCache
      ? Number((window as any).__dshAgentEmbedHeightCache[cleanPath] || 0)
      : 0;
  const initialHeight =
    Number.isFinite(cachedHeightRaw) && cachedHeightRaw >= 80 && cachedHeightRaw <= 860
      ? Math.round(cachedHeightRaw)
      : 200;
  const tag = inline ? 'span' : 'div';
  const stageTag = inline ? 'span' : 'div';
  return `<${tag} class="md-agent-embed-card md-agent-embed-pending${inline ? ' inline' : ''}" data-agent-embed-path="${esc(cleanPath)}">` +
    `<${stageTag} class="md-agent-embed-header">` +
      `<span class="md-agent-embed-title" title="${esc(cleanPath)}">✨ ${esc(baseName)}</span>` +
      `<button type="button" class="md-agent-embed-open-btn" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')">⛶ 大屏查看</button>` +
    `</${stageTag}>` +
    `<${stageTag} class="md-agent-embed-stage is-loading" style="min-height:${initialHeight}px;">` +
      `<span class="md-agent-embed-loader"><span class="md-agent-embed-dot"></span><span>正在载入交互视图…</span></span>` +
    `</${stageTag}>` +
  `</${tag}>`;
}

// ---- 轻量 Markdown 渲染：标题 / 列表 / 引用 / 代码 / 链接 / 本地文件胶囊 / 本地图片 ----
export function renderInlineMarkdown(rawLine: string): string {
  let safe = esc(rawLine);
  const htmlBits: string[] = [];
  const stash = (html: string) => {
    htmlBits.push(html);
    return `\u0000PH${htmlBits.length - 1}\u0000`;
  };

  // 1. Markdown 图片 / 视频：![alt](url 或 /Users/... 或 </Users/...> 或 file:///...)
  safe = safe.replace(
    /!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(((?:&lt;[^&\n]*(?:&(?!gt;|lt;)[^&\n]*)*&gt;(?:\s+(?:&quot;[^"\n]*?&quot;|&#39;[^'\n]*?&#39;))?|(?:[^()\n]|\([^()\n]*\))+))\)/g,
    (_m, alt, rawSrc) => {
      const cleanAlt = String(alt || '').trim();
      const trimmedSrc = parseEscapedMarkdownDest(String(rawSrc || '')).dest;
      const escapedSrc = esc(trimmedSrc);
      const cleanPath = normalizeMarkdownLocalPath(trimmedSrc);
      const pathNoQuery = cleanPath.split('?')[0] || cleanPath;
      const isVideoMedia = /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i.test(pathNoQuery) || /^data:video\//i.test(trimmedSrc);
      if (/^(https?:\/\/|data:(?:image|video)\/)/i.test(trimmedSrc)) {
        if (isVideoMedia) {
          return stash(
            `<span class="md-inline-video-card"><video class="md-inline-video" src="${escapedSrc}" controls playsinline webkit-playsinline preload="metadata" onloadedmetadata="window.onSmartVideoLoadedMeta && window.onSmartVideoLoadedMeta(this)" onerror="window.onSmartVideoError && window.onSmartVideoError(this)"></video>${cleanAlt ? `<span class="md-inline-img-cap">🎬 ${cleanAlt}</span>` : ''
            }</span>`
          );
        }
        return stash(
          `<span class="md-inline-img-card"><img class="md-inline-img" src="${escapedSrc}" alt="${cleanAlt}" loading="lazy" onclick="event.stopPropagation(); window.openImageLightboxFromEl && window.openImageLightboxFromEl(this)" />${cleanAlt ? `<span class="md-inline-img-cap">${cleanAlt}</span>` : ''
          }</span>`
        );
      }
      const baseName = cleanPath.split(/[/\\]/).filter(Boolean).pop() || cleanPath || (isVideoMedia ? 'video' : 'image');
      const encodedPath = encodeURIComponent(cleanPath).replace(/'/g, '%27');
      if (isVideoMedia) {
        const rawCachedVideoSrc =
          typeof window !== 'undefined' && (window as any).__dshInlineVideoCache
            ? (window as any).__dshInlineVideoCache[cleanPath]
            : '';
        if (rawCachedVideoSrc) {
          const cachedVideoSrc = refreshMediaUrlAuth(String(rawCachedVideoSrc));
          const cachedHlsSrc = cachedVideoSrc.includes('/fs/stream?')
            ? cachedVideoSrc.replace('/fs/stream?', '/fs/hls/index.m3u8?')
            : '';
          return stash(
            `<span class="md-inline-video-card"><video class="md-inline-video" src="${cachedVideoSrc}" data-hls-src="${cachedHlsSrc}" data-fallback-src="${cachedVideoSrc}" controls playsinline webkit-playsinline preload="none" onplay="window.mountSmartVideoElement && window.mountSmartVideoElement(this)" onloadedmetadata="window.onSmartVideoLoadedMeta && window.onSmartVideoLoadedMeta(this)" onerror="window.onSmartVideoError && window.onSmartVideoError(this)"></video><span class="md-inline-img-cap" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')">🎬 ${cleanAlt || esc(baseName)
            } · 点此打开大屏预览</span></span>`
          );
        }
        return stash(
          `<span class="md-inline-video-card md-local-video-pending" data-local-video-path="${esc(cleanPath)}" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')"><span class="md-local-img-loader">🎬 ${cleanAlt || esc(baseName)
          } · 正在连接视频流…（点此打开播放器）</span></span>`
        );
      }
      const rawCachedSrc =
        typeof window !== 'undefined' && (window as any).__dshInlineImgCache
          ? (window as any).__dshInlineImgCache[cleanPath]
          : '';
      if (rawCachedSrc) {
        const cachedSrc = refreshMediaUrlAuth(String(rawCachedSrc));
        return stash(
          `<span class="md-inline-img-card" onclick="event.stopPropagation(); openInlineImageCard(this, '${encodedPath}')"><img class="md-inline-img" src="${cachedSrc}" alt="${cleanAlt || esc(baseName)}" data-file-name="${esc(baseName)}" onerror="window.retryInlineMediaImage && window.retryInlineMediaImage(this)" />${cleanAlt ? `<span class="md-inline-img-cap">🖼️ ${cleanAlt}</span>` : ''
          }</span>`
        );
      }
      return stash(
        `<span class="md-inline-img-card md-local-img-pending" data-local-img-path="${esc(cleanPath)}" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')"><span class="md-local-img-loader">🖼️ ${cleanAlt || esc(baseName)
        } · 正在从电脑加载图片…（点此直接查看）</span></span>`
      );
    }
  );

  // 2. 本地文件链接：[label](file:///... 或 /Users/... 或 </Users/...> 或 C:\... 或 相对路径文件) -> 渲染为可点击文件胶囊
  safe = safe.replace(
    /\[((?:[^\[\]]|\[[^\]]*\])+)\]\(((?:&lt;[^&\n]*(?:&(?!gt;|lt;)[^&\n]*)*&gt;(?:\s+(?:&quot;[^"\n]*?&quot;|&#39;[^'\n]*?&#39;))?|(?:[^()\n]|\([^()\n]*\))+))\)/g,
    (fullMatch, rawLabel, rawUrl) => {
      const parsedDest = parseEscapedMarkdownDest(String(rawUrl || ''));
      const unwrappedDest = parsedDest.dest;
      if (!isLocalFileMarkdownDest(unwrappedDest, parsedDest.angleBracketed)) {
        return fullMatch;
      }
      let cleanLabel = String(rawLabel || '').replace(/^`+|`+$/g, '').trim();
      const lineAnchorMatch = /#(L\d+(?:-L?\d+)?)$/i.exec(unwrappedDest);
      const lineSuffix = lineAnchorMatch ? ` (${lineAnchorMatch[1]})` : '';
      const cleanPath = normalizeMarkdownLocalPath(unwrappedDest);
      const baseName = cleanPath.split(/[/\\]/).filter(Boolean).pop() || '';
      const stem = baseName.replace(/\.[a-z0-9]+$/i, '');
      // 消除旧版 "final_report: final_report.md" / "Walkthrough: walkthrough.md" 重复前缀
      const dupMatch = /^([^:：]+)[:：]\s*(.+)$/.exec(cleanLabel);
      if (dupMatch) {
        const left = dupMatch[1].trim();
        const right = dupMatch[2].trim();
        const rightStem = right.replace(/\.[a-z0-9]+$/i, '');
        if (
          left.toLowerCase() === rightStem.toLowerCase() ||
          left.toLowerCase() === stem.toLowerCase() ||
          left.toLowerCase() === baseName.toLowerCase() ||
          /^(?:artifact|交付文档|walkthrough|implementation plan|task list)$/i.test(left)
        ) {
          cleanLabel = right;
        }
      }
      const encodedPath = encodeURIComponent(cleanPath).replace(/'/g, '%27');
      const isWalkthrough = /walkthrough\.md$/i.test(cleanPath) || /^walkthrough$/i.test(cleanLabel);
      const isPlan = /implementation_plan\.md$/i.test(cleanPath);
      const isHtml = /\.(html?|xhtml)$/i.test(cleanPath);
      const isVideo = /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i.test(cleanPath);
      const isImg = /\.(png|jpe?g|webp|gif|svg|bmp|ico|avif|heic|heif)$/i.test(cleanPath);
      const icon = isWalkthrough
        ? '📋'
        : isPlan
          ? '🗺️'
          : isHtml
            ? '🌐'
            : isVideo
              ? '🎬'
              : isImg
                ? '🖼️'
                : /\.pdf$/i.test(cleanPath)
                  ? '📕'
                  : /\.docx?$/i.test(cleanPath)
                    ? '📘'
                    : /\.pptx?$/i.test(cleanPath)
                      ? '📊'
                      : /\.blend$/i.test(cleanPath)
                        ? '🧊'
                        : '📄';
      const extraClass = isWalkthrough || isPlan || isHtml ? ' md-artifact-chip' : '';
      return stash(
        `<button type="button" class="md-file-chip${extraClass}" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')" title="${esc(cleanPath)}"><span class="md-file-chip-icon">${icon}</span><span class="md-file-chip-label">${cleanLabel}${lineSuffix}</span></button>`
      );
    }
  );
  // 若胶囊外侧紧邻旧版遗留的独立 "📋 " 图标前缀（胶囊自身已带图标），自动剥除以防图标单独折行悬空
  safe = safe.replace(/(^|\s)(?:📋|📄|🗺️)\s*(?=(?:\*\*|__)?\u0000PH\d+\u0000)/g, '$1');

  // 3. 行内代码和普通网页链接先「藏起来」，避免里面的 * 或 _ 被当成加粗/斜体；若是本地 .html 文件路径则直接升级为可点预览胶囊
  safe = safe.replace(/`([^`\n]+)`/g, (_m, code) => {
    const trimmedCode = String(code || '').trim();
    if (
      /^(?:file:\/\/\/?[^\s`]+|\/Users\/[^\s`]+|\/home\/[^\s`]+|[A-Za-z]:[/\\][^\s`]+|~\/[^\s`]+|[a-zA-Z0-9_.\-]+(?:\/[a-zA-Z0-9_.\-]+)*)\.(?:html?|xhtml)$/i.test(
        trimmedCode
      )
    ) {
      const cleanPath = normalizeMarkdownLocalPath(trimmedCode);
      const encodedPath = encodeURIComponent(cleanPath).replace(/'/g, '%27');
      return stash(
        `<button type="button" class="md-file-chip md-artifact-chip" onclick="event.stopPropagation(); openChatFileLink('${encodedPath}')" title="${esc(cleanPath)}"><span class="md-file-chip-icon">🌐</span><span class="md-file-chip-label">${code}</span></button>`
      );
    }
    return stash(`<code>${code}</code>`);
  });
  safe = safe.replace(
    /\[((?:[^\[\]]|\[[^\]]*\])+)\]\(((?:&lt;https?:\/\/[^&\n]*(?:&(?!gt;|lt;)[^&\n]*)*&gt;(?:\s+(?:&quot;[^"\n]*?&quot;|&#39;[^'\n]*?&#39;))?|https?:\/\/[^\s)]+))\)/gi,
    (fullMatch, label, rawUrl) => {
      const cleanUrl = parseEscapedMarkdownDest(String(rawUrl || '')).dest;
      if (!/^https?:\/\//i.test(cleanUrl)) return fullMatch;
      return stash(`<a href="${esc(cleanUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    }
  );
  // 3b. Antigravity 插件/面板/会话专属链接与插件市场卡片（在行内代码 stash 之后匹配，确保反引号里的示例源码不被误渲染）
  safe = safe.replace(
    /&lt;plugin-card\s+[^>]*?catalog-id=(?:&quot;|&#39;)([^&"'\s]+)(?:&quot;|&#39;)[^>]*?(?:\/&gt;|&gt;\s*&lt;\/plugin-card&gt;)/gi,
    (_m, rawCatalogId) => stash(renderPluginCardHtml(rawCatalogId, true))
  );
  safe = safe.replace(
    /&lt;agent-embed\s+[^>]*?\bsrc=(?:&quot;((?:(?!&quot;)[^"\n])+)&quot;|&#39;((?:(?!&#39;)[^'\n])+)&#39;)[^>]*?(?:\/&gt;|&gt;\s*&lt;\/agent-embed&gt;)/gi,
    (fullMatch, dqSrc, sqSrc) => {
      const embedHtml = renderAgentEmbedHtml(unescapeHtmlEntities(dqSrc || sqSrc || ''), true);
      return embedHtml ? stash(embedHtml) : fullMatch;
    }
  );
  safe = safe.replace(
    /\[((?:[^\[\]]|\[[^\]]*\])+)\]\((?:&lt;)?customization:\/\/([^&\s)]+(?:&(?!gt;|lt;)[^&\s)]*)*)(?:&gt;)?\)/gi,
    (_m, rawLabel, rawDir) => {
      const cleanLabel = String(rawLabel || '').replace(/^`+|`+$/g, '').trim() || rawDir;
      const cleanDir = unescapeHtmlEntities(String(rawDir || '')).replace(/^\/+|\/+$/g, '').trim();
      const encDir = encodeURIComponent(cleanDir).replace(/'/g, '%27');
      const encLbl = encodeURIComponent(cleanLabel).replace(/'/g, '%27');
      return stash(
        `<button type="button" class="md-plugin-chip" data-plugin-dir="${esc(cleanDir)}" onclick="event.stopPropagation(); openAntigravityPluginSheet({ dir: decodeURIComponent('${encDir}'), label: decodeURIComponent('${encLbl}') })" title="customization://${esc(cleanDir)}"><span class="md-plugin-chip-icon">🧩</span><span class="md-plugin-chip-label">${cleanLabel}</span><span class="md-plugin-chip-state" data-plugin-chip-state="1"></span></button>`
      );
    }
  );
  safe = safe.replace(
    /\[((?:[^\[\]]|\[[^\]]*\])+)\]\((?:&lt;)?sidecar:\/\/([^&\s)]+(?:&(?!gt;|lt;)[^&\s)]*)*)(?:&gt;)?\)/gi,
    (_m, rawLabel, rawSidecar) => {
      const cleanLabel = String(rawLabel || '').replace(/^`+|`+$/g, '').trim() || rawSidecar;
      const cleanSidecar = unescapeHtmlEntities(String(rawSidecar || '')).replace(/^\/+/, '').trim();
      const encSc = encodeURIComponent(cleanSidecar).replace(/'/g, '%27');
      const encLbl = encodeURIComponent(cleanLabel).replace(/'/g, '%27');
      return stash(
        `<button type="button" class="md-plugin-chip md-sidecar-chip" data-sidecar-id="${esc(cleanSidecar)}" onclick="event.stopPropagation(); openAntigravityPluginSheet({ sidecarId: decodeURIComponent('${encSc}'), label: decodeURIComponent('${encLbl}') })" title="sidecar://${esc(cleanSidecar)}"><span class="md-plugin-chip-icon">🪟</span><span class="md-plugin-chip-label">${cleanLabel}</span></button>`
      );
    }
  );
  safe = safe.replace(
    /\[((?:[^\[\]]|\[[^\]]*\])+)\]\((?:&lt;)?conversation:\/\/([^&\s)]+(?:&(?!gt;|lt;)[^&\s)]*)*)(?:&gt;)?\)/gi,
    (_m, rawLabel, rawConvId) => {
      const cleanLabel = String(rawLabel || '').replace(/^`+|`+$/g, '').trim() || rawConvId;
      const cleanConvId = unescapeHtmlEntities(String(rawConvId || '')).replace(/^\/+|\/+$/g, '').trim();
      const encId = encodeURIComponent(cleanConvId).replace(/'/g, '%27');
      return stash(
        `<button type="button" class="md-plugin-chip md-conv-chip" onclick="event.stopPropagation(); openConversationDeepLink(decodeURIComponent('${encId}'))" title="跳转到对话 ${esc(cleanConvId)}"><span class="md-plugin-chip-icon">💬</span><span class="md-plugin-chip-label">${cleanLabel}</span></button>`
      );
    }
  );
  safe = safe
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '<em>$1</em>');
  return safe.replace(/\u0000PH(\d+)\u0000/g, (_m, idx) => htmlBits[Number(idx)] || '');
}

export function renderMarkdownBlocks(rawBlock: string): string {
  const normalizedBlock = String(rawBlock || '')
    .replace(/\r\n?/g, '\n')
    // 折叠跨行的独立 <agent-embed ...></agent-embed> 标签（避免含反引号的代码示例被误处理）
    .replace(/<agent-embed\b[^`\n]*\n[^`]*?(?:\/>|>\s*<\/agent-embed>)/gi, m =>
      m.replace(/\s*\n\s*/g, ' ').trim()
    );
  const lines = normalizedBlock.split('\n');
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { type: 'ul' | 'ol'; start?: number; items: string[] } | null = null;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${paragraph.map(renderInlineMarkdown).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const itemsHtml = list.items
      .map(item => `<li>${item.split('\n').map(renderInlineMarkdown).join('<br>')}</li>`)
      .join('');
    const startAttr = list.type === 'ol' && list.start && list.start > 1 ? ` start="${list.start}"` : '';
    out.push(`<${list.type}${startAttr}>${itemsHtml}</${list.type}>`);
    list = null;
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out.push(`<blockquote>${quote.map(renderInlineMarkdown).join('<br>')}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };
  const splitTableRow = (line: string) => {
    let text = line.trim();
    if (text.startsWith('|')) text = text.slice(1);
    if (text.endsWith('|')) text = text.slice(0, -1);
    return text.split('|').map(cell => cell.trim());
  };
  const isTableRow = (line: string) => Boolean(line) && line.includes('|') && line.trim() !== '';
  const isTableSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line.trim()) {
      flushAll();
      continue;
    }

    // 独立整行的 Antigravity 插件市场卡片：<plugin-card catalog-id="..."></plugin-card>
    const standalonePluginCard = /^\s*<plugin-card\s+[^>]*?catalog-id=["']([^"'\s]+)["'][^>]*?(?:\/>|>\s*<\/plugin-card>)\s*$/i.exec(line);
    if (standalonePluginCard) {
      flushAll();
      out.push(renderPluginCardHtml(standalonePluginCard[1], false));
      continue;
    }

    // 独立整行的 Antigravity Generative UI 嵌入式交互视图：<agent-embed src="file:///...html"></agent-embed>
    const standaloneAgentEmbed = /^\s*<agent-embed\s+[^>]*?\bsrc=(?:"([^"\n]+)"|'([^'\n]+)')[^>]*?(?:\/>|>\s*<\/agent-embed>)\s*$/i.exec(line);
    if (standaloneAgentEmbed) {
      const embedHtml = renderAgentEmbedHtml(standaloneAgentEmbed[1] || standaloneAgentEmbed[2] || '', false);
      if (embedHtml) {
        flushAll();
        out.push(embedHtml);
        continue;
      }
    }

    // 表格：表头 + |---|---| 分隔行
    if (isTableRow(line) && lineIndex + 1 < lines.length && isTableSep(lines[lineIndex + 1])) {
      flushAll();
      const headerCells = splitTableRow(line);
      const aligns = splitTableRow(lines[lineIndex + 1]).map(cell => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        if (left && right) return 'center';
        if (right) return 'right';
        return '';
      });
      lineIndex += 1;
      const bodyRows: string[][] = [];
      while (
        lineIndex + 1 < lines.length &&
        isTableRow(lines[lineIndex + 1]) &&
        !isTableSep(lines[lineIndex + 1])
      ) {
        lineIndex += 1;
        bodyRows.push(splitTableRow(lines[lineIndex]));
      }
      const cellHtml = (tag: 'th' | 'td', text: string, index: number) => {
        const align = aligns[index] ? ` style="text-align:${aligns[index]};"` : '';
        return `<${tag}${align}>${renderInlineMarkdown(text || '')}</${tag}>`;
      };
      out.push(
        `<div class="md-table-wrap"><table><thead><tr>${headerCells
          .map((cell, index) => cellHtml('th', cell, index))
          .join('')}</tr></thead><tbody>${bodyRows
            .map(row => `<tr>${headerCells.map((_h, index) => cellHtml('td', row[index] || '', index)).join('')}</tr>`)
            .join('')}</tbody></table></div>`
      );
      continue;
    }

    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out.push(`<div class="md-h${level}">${renderInlineMarkdown(heading[2])}</div>`);
      continue;
    }
    if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushAll();
      out.push('<hr>');
      continue;
    }

    const quoted = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
      continue;
    }

    const ulItem = /^\s{0,3}[-*+]\s+(.*)$/.exec(line);
    const olItem = /^\s{0,3}(\d+)[.)]\s+(.*)$/.exec(line);
    if (ulItem || olItem) {
      flushParagraph();
      flushQuote();
      const type = ulItem ? 'ul' : 'ol';
      let item = ulItem ? ulItem[1] : olItem![2];
      const olStart = olItem ? Number(olItem[1]) || 1 : 1;
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(item);
      if (task) item = `${task[1].toLowerCase() === 'x' ? '☑' : '☐'} ${task[2]}`;
      if (!list || list.type !== type) {
        flushList();
        list = { type, start: olStart, items: [] };
      }
      list.items.push(item);
      continue;
    }

    // 列表项的续行（缩进 2 格以上）接到上一项里
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += '\n' + line.trim();
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line);
  }
  flushAll();
  return out.join('');
}

export function renderMarkdown(rawText: string): string {
  let text = String(rawText || '');
  // 展开 Antigravity IDE 的 ````carousel 块，避免里面的图片被当成普通代码块
  text = text.replace(/````carousel\n?([\s\S]*?)````/g, (_m, inner) => {
    return String(inner || '').replace(/<!--\s*slide\s*-->/gi, '\n---\n');
  });
  // 流式输出时代码块可能还没收尾，先补一个结尾，避免整段变成纯文本
  if ((text.match(/```/g) || []).length % 2 === 1) text += '\n```';

  const chunks: string[] = [];
  const fence = /```([a-zA-Z0-9_+\-]*)\n?([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    if (match.index > cursor) chunks.push(renderMarkdownBlocks(text.slice(cursor, match.index)));
    const lang = match[1] || 'code';
    const code = match[2].replace(/\n$/, '');
    // encodeURIComponent 不转义单引号，手动替换，避免代码里的 ' 截断 onclick
    const encoded = encodeURIComponent(code).replace(/'/g, '%27');
    const isMermaid = /^mermaid$/i.test(lang.trim()) && code.trim().length > 0;
    if (isMermaid) {
      chunks.push(
        `<div class="code-card mermaid-card is-loading">` +
          `<div class="code-card-header">` +
            `<span>📊 Mermaid 图表</span>` +
            `<div style="display:inline-flex;align-items:center;gap:6px;">` +
              `<button type="button" class="code-copy-btn mermaid-zoom-btn" style="display:none;color:#60a5fa;font-weight:700;" onclick="openMermaidLightbox(this)">⛶ 放大看图</button>` +
              `<button type="button" class="code-copy-btn" onclick="toggleMermaidSource(this)">&lt;/&gt; 源码</button>` +
              `<button type="button" class="code-copy-btn" onclick="copyCodeText('${encoded}')">📋 复制</button>` +
            `</div>` +
          `</div>` +
          `<div class="mermaid-diagram-stage" title="点击全屏双指放大查看" onclick="openMermaidLightbox(this)"><div class="mermaid-loading-hint">正在绘制流程图…</div></div>` +
          `<pre class="mermaid-src">${esc(code)}</pre>` +
        `</div>`
      );
      cursor = match.index + match[0].length;
      continue;
    }
    const isPreviewableHtml =
      (/^(html?|xhtml|svg)$/i.test(lang) ||
        (lang === 'code' && /^\s*(?:<!doctype\s+html\b|<html\b)/i.test(code))) &&
      /<[a-z!][\s\S]*>/i.test(code);
    const headerBtnsHtml = isPreviewableHtml
      ? `<div style="display:inline-flex;align-items:center;gap:6px;"><button type="button" class="code-copy-btn html-preview-btn" style="color:#60a5fa;font-weight:700;" onclick="openInlineHtmlPreview(this)">🌐 交互预览</button><button type="button" class="code-copy-btn" onclick="copyCodeText('${encoded}')">📋 复制</button></div>`
      : `<button class="code-copy-btn" onclick="copyCodeText('${encoded}')">📋 复制</button>`;
    chunks.push(
      `<div class="code-card"><div class="code-card-header"><span>${esc(
        lang
      )}</span>${headerBtnsHtml}</div><pre>${esc(
        code
      )}</pre></div>`
    );
    cursor = fence.lastIndex;
  }
  if (cursor < text.length) chunks.push(renderMarkdownBlocks(text.slice(cursor)));
  return chunks.join('');
}

export function stripRedundantInjectedArtifactBlocks(
  rawText: string,
  artifacts: any = []
): string {
  const text = String(rawText || '');
  if (!text) return '';
  const list = Array.isArray(artifacts) ? artifacts : [];
  const cardPaths = new Set(
    list
      .map(a => String(a?.path || '').replace(/^file:\/\//i, '').trim())
      .filter(Boolean)
  );
  const cardNames = new Set(
    list
      .map(a => String(a?.name || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const paragraphs = text.split(/\n{2,}/);
  const injectedPattern =
    /^(?:📋\s*)?(?:\*\*)?\[[^\]]+\]\(<?file:\/\/([^)>\n]+)>?\)(?:\*\*)?(?:\r?\n>\s*[^\r\n]+)*$/;

  const filtered = paragraphs.filter((para, idx) => {
    const trimmed = para.trim();
    const m = injectedPattern.exec(trimmed);
    if (!m) return true;
    const targetPath = String(m[1] || '').replace(/^file:\/\//i, '').trim();
    const baseName = (targetPath.split('/').filter(Boolean).pop() || '').toLowerCase();
    // 1) 底部已有结构化 .agy-artifact-card 卡片展示该文档与摘要时，剔除正文中间重复注入的孤立链接块
    if (cardPaths.has(targetPath) || (baseName && cardNames.has(baseName))) {
      return false;
    }
    // 2) 同一条消息后续自然段落已引用该文件名时（如「已整理在 [report.md](...) 中」），剔除前序步骤注入的重复块
    if (baseName) {
      const mentionedElsewhere = paragraphs.some(
        (other, oIdx) => oIdx !== idx && other.toLowerCase().includes(baseName)
      );
      if (mentionedElsewhere) return false;
    }
    return true;
  });

  return filtered.join('\n\n').trim();
}

const ASSISTANT_MD_CACHE = new Map();
const MAX_ASSISTANT_MD_CACHE = 160;

export function formatAssistantText(
  rawText: string,
  artifacts: any = []
): string {
  const text = String(rawText || '');
  if (!text) return '';
  // Bypass cache when inline markdown media `![` or `<agent-embed` is present because
  // local media URLs and embed heights dynamically hydrate into cached runtime values.
  const canCache = !text.includes('![') && !text.includes('<agent-embed');
  let cacheKey = '';
  if (canCache) {
    const artifactsSig =
      Array.isArray(artifacts) && artifacts.length > 0
        ? artifacts.map(a => `${a?.path || ''}\0${a?.name || ''}`).join('\n')
        : '';
    cacheKey = `${artifactsSig}\u0001${text}`;
    const hit = ASSISTANT_MD_CACHE.get(cacheKey);
    if (hit !== undefined) {
      ASSISTANT_MD_CACHE.delete(cacheKey);
      ASSISTANT_MD_CACHE.set(cacheKey, hit);
      return hit;
    }
  }
  const html = renderMarkdown(stripRedundantInjectedArtifactBlocks(text, artifacts));
  if (canCache) {
    if (ASSISTANT_MD_CACHE.size >= MAX_ASSISTANT_MD_CACHE) {
      const oldest = ASSISTANT_MD_CACHE.keys().next().value;
      if (oldest !== undefined) ASSISTANT_MD_CACHE.delete(oldest);
    }
    ASSISTANT_MD_CACHE.set(cacheKey, html);
  }
  return html;
}

