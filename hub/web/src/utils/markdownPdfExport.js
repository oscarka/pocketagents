// Zero-dependency client-side Markdown -> multi-page A4 PDF 1.4 generator.
// Lazy-loaded when exporting Markdown documents so the main bundle stays lean,
// and works reliably on iOS Home-Screen Standalone PWAs (where window.print() is a no-op),
// iOS Safari, Android, and desktop browsers with full native CJK / emoji / table / code / image support.

const PAGE_W_PT = 595.28;
const PAGE_H_PT = 841.89;
const MARGIN_X = 40;
const MARGIN_TOP = 42;
const MARGIN_BOTTOM = 42;
const CONTENT_W = PAGE_W_PT - MARGIN_X * 2;
const FOOTER_Y = PAGE_H_PT - 22;
const MAX_CONTENT_Y = PAGE_H_PT - MARGIN_BOTTOM;
const MAX_PDF_PAGES = 80;

const SANS_FONT =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const MONO_FONT =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", "Noto Sans CJK SC", monospace';

const CALLOUT_THEMES = {
  NOTE: { label: 'NOTE', accent: '#2563eb', bg: '#eff6ff', border: '#bfdbfe', title: '#1d4ed8' },
  TIP: { label: 'TIP', accent: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0', title: '#15803d' },
  IMPORTANT: { label: 'IMPORTANT', accent: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', title: '#6d28d9' },
  WARNING: { label: 'WARNING', accent: '#d97706', bg: '#fffbeb', border: '#fde68a', title: '#b45309' },
  CAUTION: { label: 'CAUTION', accent: '#dc2626', bg: '#fef2f2', border: '#fecaca', title: '#b91c1c' },
};

const LEADING_PUNCT_RE = /^[，。！？；：、）】》」』”’.,!?;:)\]}]/;
const CJK_CHAR_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

function asciiBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function encodePdfUtf16Hex(str) {
  const s = String(str || '');
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i += 1) {
    hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

function formatPdfDate(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function decodeBase64ToBytes(b64) {
  const raw = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Assemble a standards-compliant PDF 1.4 binary from one or more JPEG page images.
 * Each page item: { bytes: Uint8Array, width: number, height: number, widthPt?: number, heightPt?: number }.
 */
export function buildPdfFromJpegPages(pages, { title = 'Document', creator = 'PocketAgents' } = {}) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('No PDF pages to assemble');
  }

  const parts = [];
  let offset = 0;
  const pushBytes = arr => {
    parts.push(arr);
    offset += arr.length;
  };
  const pushAscii = str => pushBytes(asciiBytes(str));

  // Header + binary marker bytes (> 0x80) per PDF 1.4 spec
  pushAscii('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalPageObjs = pages.length * 3;
  const infoObjId = 3 + totalPageObjs;
  const totalObjs = infoObjId;
  const offsets = new Array(totalObjs + 1).fill(0);

  const beginObj = id => {
    offsets[id] = offset;
    pushAscii(`${id} 0 obj\n`);
  };

  // 1: Catalog
  beginObj(1);
  pushAscii('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages tree
  const kidRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
  beginObj(2);
  pushAscii(`<< /Type /Pages /Kids [${kidRefs}] /Count ${pages.length} >>\nendobj\n`);

  // 3..: Page + Image XObject + Content stream per page
  for (let i = 0; i < pages.length; i += 1) {
    const p = pages[i];
    const pageObjId = 3 + i * 3;
    const imgObjId = pageObjId + 1;
    const contentObjId = pageObjId + 2;
    const wPt = Number(p.widthPt || PAGE_W_PT).toFixed(2);
    const hPt = Number(p.heightPt || PAGE_H_PT).toFixed(2);
    const pxW = Math.max(1, Math.round(Number(p.width) || 1));
    const pxH = Math.max(1, Math.round(Number(p.height) || 1));
    const jpegBytes = p.bytes instanceof Uint8Array ? p.bytes : new Uint8Array(p.bytes);

    beginObj(pageObjId);
    pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] ` +
      `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> /ProcSet [/PDF /ImageC] >> ` +
      `/Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    beginObj(imgObjId);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushAscii('\nendstream\nendobj\n');

    const drawStream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
    beginObj(contentObjId);
    pushAscii(`<< /Length ${drawStream.length} >>\nstream\n${drawStream}endstream\nendobj\n`);
  }

  // Info dictionary
  beginObj(infoObjId);
  pushAscii(
    `<< /Title ${encodePdfUtf16Hex(title)} /Creator ${encodePdfUtf16Hex(creator)} ` +
    `/Producer ${encodePdfUtf16Hex(creator)} /CreationDate (${formatPdfDate()}) >>\nendobj\n`
  );

  // Cross-reference table (strictly 20-byte entries)
  const xrefOffset = offset;
  pushAscii(`xref\n0 ${totalObjs + 1}\n`);
  pushAscii('0000000000 65535 f \r\n');
  for (let id = 1; id <= totalObjs; id += 1) {
    pushAscii(`${String(offsets[id]).padStart(10, '0')} 00000 n \r\n`);
  }
  pushAscii(
    `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R /Info ${infoObjId} 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  );

  const pdfBytes = new Uint8Array(offset);
  let pos = 0;
  for (const chunk of parts) {
    pdfBytes.set(chunk, pos);
    pos += chunk.length;
  }
  return pdfBytes;
}

function splitTableRowCells(line) {
  let inner = String(line || '').trim();
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|')) inner = inner.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line) {
  const t = String(line || '').trim();
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(t);
}

function parseTableAlignments(sepLine, colCount) {
  const cells = splitTableRowCells(sepLine);
  const aligns = [];
  for (let i = 0; i < colCount; i += 1) {
    const raw = (cells[i] || '').trim();
    const left = raw.startsWith(':');
    const right = raw.endsWith(':');
    if (left && right) aligns.push('center');
    else if (right) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function parseStandaloneImageLine(trimmedLine) {
  const m = /^!\[([^\]]*)\]\((?:<([^>\n]+)>|([^)\n]+))\)\s*$/.exec(trimmedLine);
  if (!m) return null;
  let src = String(m[2] || m[3] || '').trim();
  // Strip optional markdown title: path "title"
  const titleMatch = /^(.*?)\s+(?:"[^"]*"|'[^']*')\s*$/.exec(src);
  if (titleMatch) src = titleMatch[1].trim();
  return { alt: String(m[1] || '').trim(), src };
}

/**
 * Parse Markdown (including Antigravity ````carousel blocks, GitHub callouts, tables,
 * fenced code blocks, task/bullet/ordered lists, and standalone images) into layout blocks.
 */
export function parseMarkdownForPdf(rawMarkdown) {
  let text = String(rawMarkdown || '').replace(/\r\n?/g, '\n');
  // Remove plugin-card tags
  text = text.replace(/<plugin-card\b[^>]*>[\s\S]*?<\/plugin-card>/gi, '');
  // Expand Antigravity ````carousel blocks into clean sequential slides
  text = text.replace(/````carousel\s*\n([\s\S]*?)````/g, (_m, inner) => {
    return `\n${String(inner || '').replace(/<!--\s*slide\s*-->/gi, '\n')}\n`;
  });

  const lines = text.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed || /^<!--[\s\S]*?-->$/.test(trimmed)) {
      i += 1;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`~]*)/.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = (fenceMatch[2] || '').trim();
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, lines: codeLines });
      continue;
    }

    // Horizontal rule
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].replace(/\s+#+$/, '').trim(),
      });
      i += 1;
      continue;
    }

    // Standalone image
    const imgBlock = parseStandaloneImageLine(trimmed);
    if (imgBlock) {
      blocks.push({ type: 'image', alt: imgBlock.alt, src: imgBlock.src });
      i += 1;
      continue;
    }

    // Table (header + separator row)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRowCells(trimmed);
      const aligns = parseTableAlignments(lines[i + 1], headers.length);
      const rows = [];
      i += 2;
      while (i < lines.length) {
        const rowTrim = lines[i].trim();
        if (!rowTrim || !rowTrim.includes('|')) break;
        const cells = splitTableRowCells(rowTrim);
        while (cells.length < headers.length) cells.push('');
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ type: 'table', headers, aligns, rows });
      continue;
    }

    // Blockquote / GitHub Callout (> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION])
    if (/^>\s?/.test(trimmed)) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const firstLine = (qLines[0] || '').trim();
      const calloutMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(firstLine);
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase();
        const restFirst = calloutMatch[2].trim();
        const bodyLines = restFirst ? [restFirst, ...qLines.slice(1)] : qLines.slice(1);
        blocks.push({
          type: 'callout',
          kind,
          lines: bodyLines.filter((l, idx) => l.trim() || idx > 0),
        });
      } else {
        blocks.push({ type: 'quote', lines: qLines });
      }
      continue;
    }

    // List (task / unordered / ordered)
    const listCheck = /^(\s*)(?:([-*+])(?:\s+\[([ xX])\])?|(\d+[.)]))\s+(.*)$/.exec(rawLine);
    if (listCheck) {
      const items = [];
      while (i < lines.length) {
        const lm = /^(\s*)(?:([-*+])(?:\s+\[([ xX])\])?|(\d+[.)]))\s+(.*)$/.exec(lines[i]);
        if (!lm) break;
        const indentSpaces = lm[1].replace(/\t/g, '  ').length;
        const indent = Math.min(3, Math.floor(indentSpaces / 2));
        const isTask = typeof lm[3] === 'string';
        const checked = isTask ? lm[3].toLowerCase() === 'x' : null;
        const marker = isTask ? (checked ? '☑' : '☐') : (lm[4] ? lm[4] : '•');
        const textParts = [lm[5].trim()];
        i += 1;
        // Collect indented continuation lines that aren't new list items or headings
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]) &&
          !/^\s*```/.test(lines[i])
        ) {
          textParts.push(lines[i].trim());
          i += 1;
        }
        items.push({ indent, marker, checked, text: textParts.join(' ') });
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    // Paragraph (stop before structural markers)
    const paraLines = [];
    while (i < lines.length) {
      const curRaw = lines[i];
      const curTrim = curRaw.trim();
      if (!curTrim) break;
      if (
        /^(`{3,}|~{3,})/.test(curTrim) ||
        /^#{1,6}\s+/.test(curTrim) ||
        /^([-*_])(\s*\1){2,}$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        parseStandaloneImageLine(curTrim) ||
        /^\s*(?:[-*+]|\d+[.)])\s+/.test(curRaw) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    } else {
      i += 1;
    }
  }

  return blocks;
}

/**
 * Tokenize inline Markdown formatting into styled runs for Canvas typesetting.
 */
export function tokenizeInlineMarkdown(text) {
  const input = String(text || '');
  const tokens = [];
  const pushText = (str, style = {}) => {
    if (!str) return;
    const clean = str.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');
    if (!clean) return;
    tokens.push({
      text: clean,
      bold: Boolean(style.bold),
      italic: Boolean(style.italic),
      strike: Boolean(style.strike),
      code: Boolean(style.code),
      link: Boolean(style.link),
    });
  };

  // Single-pass regex for inline code, images, links, bold, strike, italic, bare http(s) URLs
  const re =
    /`([^`\n]+)`|!\[([^\]]*)\]\([^)]+\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*|(https?:\/\/[^\s)）\]】>]+)/g;
  let cursor = 0;
  let m;
  while ((m = re.exec(input)) !== null) {
    if (m.index > cursor) {
      pushText(input.slice(cursor, m.index));
    }
    if (m[1] !== undefined) {
      pushText(m[1], { code: true });
    } else if (m[2] !== undefined) {
      pushText(m[2] || '[图片]', { italic: true });
    } else if (m[3] !== undefined) {
      const label = m[3].trim();
      const href = (m[4] || '').trim();
      if (/^https?:\/\//i.test(href)) {
        pushText(label || href, { link: true });
      } else {
        // Local file:// or relative file link -> clean code chip
        pushText(label || href, { code: true });
      }
    } else if (m[5] !== undefined || m[6] !== undefined) {
      const inner = m[5] !== undefined ? m[5] : m[6];
      // Support inline `code` inside **bold**
      const subRe = /`([^`\n]+)`/g;
      let subCursor = 0;
      let sm;
      while ((sm = subRe.exec(inner)) !== null) {
        if (sm.index > subCursor) pushText(inner.slice(subCursor, sm.index), { bold: true });
        pushText(sm[1], { bold: true, code: true });
        subCursor = sm.index + sm[0].length;
      }
      if (subCursor < inner.length) pushText(inner.slice(subCursor), { bold: true });
    } else if (m[7] !== undefined) {
      pushText(m[7], { strike: true });
    } else if (m[8] !== undefined) {
      pushText(m[8], { italic: true });
    } else if (m[9] !== undefined) {
      pushText(m[9], { link: true });
    }
    cursor = m.index + m[0].length;
  }
  if (cursor < input.length) {
    pushText(input.slice(cursor));
  }
  return tokens;
}

function splitTokenIntoAtomicPieces(token, tokenIdx = 0) {
  const str = token.text;
  const codeId = token.code ? tokenIdx : -1;
  if (token.code) {
    // Keep short code pills intact; split very long code spans on separators so they never overflow
    if (str.length <= 26) return [{ ...token, text: str, codeId }];
  }
  const pieces = [];
  let buf = '';
  const flush = () => {
    if (buf) {
      pieces.push({ ...token, text: buf, codeId });
      buf = '';
    }
  };
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    // Handle surrogate pairs (emoji) as a single character
    let unit = ch;
    const code = ch.charCodeAt(0);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      unit = ch + str[i + 1];
      i += 1;
    }
    if (unit === ' ' || unit === '\t') {
      flush();
      pieces.push({ ...token, text: ' ', isSpace: true, codeId });
      continue;
    }
    if (CJK_CHAR_RE.test(unit) || unit.length > 1) {
      flush();
      pieces.push({ ...token, text: unit, codeId });
      continue;
    }
    buf += unit;
    if (unit === '/' || unit === '-' || unit === '?' || unit === '&' || unit === '=' || unit === '_') {
      flush();
    }
  }
  flush();
  return pieces;
}

function buildCanvasFont(sizePt, { bold = false, italic = false, mono = false } = {}) {
  const weight = bold ? '700' : '400';
  const style = italic ? 'italic ' : '';
  return `${style}${weight} ${sizePt}px ${mono ? MONO_FONT : SANS_FONT}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function isSameOriginOrLocalImageUrl(src) {
  const s = String(src || '').trim();
  if (!s) return false;
  if (s.startsWith('/') || s.startsWith('blob:') || s.startsWith('data:')) return true;
  if (typeof location !== 'undefined' && location.origin) {
    try {
      return new URL(s, location.origin).origin === location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

function isDrawableLoadedImage(img) {
  if (!img || !img.complete) return false;
  if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return false;
  const src = img.currentSrc || img.src || '';
  return isSameOriginOrLocalImageUrl(src);
}

function lookupImageEntry(imageMap, rawSrc) {
  if (!imageMap || !rawSrc) return null;
  if (imageMap.has(rawSrc)) return imageMap.get(rawSrc);
  const trimmed = String(rawSrc).trim();
  if (imageMap.has(trimmed)) return imageMap.get(trimmed);
  const noFileScheme = trimmed.replace(/^file:\/\//i, '');
  if (imageMap.has(noFileScheme)) return imageMap.get(noFileScheme);
  try {
    const decoded = decodeURIComponent(noFileScheme);
    if (imageMap.has(decoded)) return imageMap.get(decoded);
  } catch { }
  const base = noFileScheme.split('/').filter(Boolean).pop() || '';
  if (base && imageMap.has(`__base__:${base}`)) return imageMap.get(`__base__:${base}`);
  return null;
}

/**
 * Inspect the active Markdown preview container to map markdown image paths to
 * already-loaded DOM <img> elements (sync fast path) and pending same-origin URLs.
 */
export function collectPreviewMarkdownImages(markdown, { documentRef = null, inDrawer = false, windowRef = null } = {}) {
  const blocks = parseMarkdownForPdf(markdown);
  const imagePaths = [];
  const seen = new Set();
  for (const b of blocks) {
    if (b.type === 'image' && b.src && !seen.has(b.src)) {
      seen.add(b.src);
      imagePaths.push(b.src);
    }
  }

  const loadedMap = new Map();
  const pendingUrls = new Map();

  if (imagePaths.length === 0) {
    return { blocks, loadedMap, pendingUrls, allReadySync: true };
  }

  const container =
    (inDrawer
      ? documentRef?.getElementById?.('inChatFileBody')
      : documentRef?.getElementById?.('mainViewport')?.querySelector?.('.walkthrough-md-preview')) ||
    documentRef?.querySelector?.('.walkthrough-md-preview') ||
    null;

  const domPathMap = new Map();
  if (container && typeof container.querySelectorAll === 'function') {
    const wrappers = container.querySelectorAll('[data-local-img-path]');
    for (const node of wrappers) {
      const pathKey = node.getAttribute('data-local-img-path') || '';
      const imgEl = node.querySelector('img');
      if (pathKey && imgEl) {
        domPathMap.set(pathKey, imgEl);
        const base = pathKey.split('/').filter(Boolean).pop() || '';
        if (base && !domPathMap.has(`__base__:${base}`)) domPathMap.set(`__base__:${base}`, imgEl);
      }
    }
    const directImgs = container.querySelectorAll('img');
    for (const imgEl of directImgs) {
      const fName = imgEl.getAttribute('data-file-name') || '';
      if (fName && !domPathMap.has(`__base__:${fName}`)) {
        domPathMap.set(`__base__:${fName}`, imgEl);
      }
    }
  }

  const inlineCache = windowRef?.__dshInlineImgCache || {};

  for (const rawSrc of imagePaths) {
    const noFile = rawSrc.replace(/^file:\/\//i, '');
    const base = noFile.split('/').filter(Boolean).pop() || '';
    const imgEl =
      domPathMap.get(rawSrc) ||
      domPathMap.get(noFile) ||
      (base ? domPathMap.get(`__base__:${base}`) : null) ||
      null;

    if (isDrawableLoadedImage(imgEl)) {
      loadedMap.set(rawSrc, imgEl);
      if (base) loadedMap.set(`__base__:${base}`, imgEl);
      continue;
    }

    const candidateUrl =
      imgEl?.getAttribute?.('src') ||
      imgEl?.getAttribute?.('data-orig-src') ||
      inlineCache[rawSrc] ||
      inlineCache[noFile] ||
      (isSameOriginOrLocalImageUrl(rawSrc) ? rawSrc : '');

    if (candidateUrl && isSameOriginOrLocalImageUrl(candidateUrl)) {
      pendingUrls.set(rawSrc, candidateUrl);
    }
  }

  return {
    blocks,
    loadedMap,
    pendingUrls,
    allReadySync: pendingUrls.size === 0,
  };
}

function loadSingleImageWithTimeout(url, timeoutMs = 5000) {
  return new Promise(resolve => {
    if (typeof Image !== 'function' || !url) {
      resolve(null);
      return;
    }
    let settled = false;
    const img = new Image();
    img.decoding = 'async';
    const done = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    img.onload = () => done(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}

export async function preloadPendingMarkdownImages(pendingUrls, loadedMap, { onProgress = null, concurrency = 4 } = {}) {
  const entries = Array.from(pendingUrls.entries());
  if (entries.length === 0) return loadedMap;
  let completed = 0;
  let cursor = 0;
  const total = entries.length;

  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (cursor < total) {
      const idx = cursor++;
      const [rawSrc, url] = entries[idx];
      const img = await loadSingleImageWithTimeout(url, 5000);
      if (img) {
        loadedMap.set(rawSrc, img);
        const base = rawSrc.replace(/^file:\/\//i, '').split('/').filter(Boolean).pop() || '';
        if (base) loadedMap.set(`__base__:${base}`, img);
      }
      completed += 1;
      onProgress?.(completed, total);
    }
  });
  await Promise.all(workers);
  return loadedMap;
}

/**
 * Synchronously typeset Markdown blocks onto high-DPI A4 Canvas pages and pack them
 * into a standards-compliant PDF 1.4 Uint8Array.
 * Reuses a single offscreen canvas across pages so peak iOS mobile memory stays tiny (~12 MB).
 */
export function renderMarkdownToPdfBytesSync({
  markdown = '',
  blocks = null,
  title = 'document.md',
  sourcePath = '',
  exportedAt = '',
  imageMap = null,
  documentRef = typeof document !== 'undefined' ? document : null,
  jpegQuality = 0.9,
} = {}) {
  if (!documentRef || typeof documentRef.createElement !== 'function') {
    throw new Error('Canvas unavailable for PDF export');
  }

  const parsedBlocks = Array.isArray(blocks) ? blocks : parseMarkdownForPdf(markdown);
  const imageCount = parsedBlocks.filter(b => b.type === 'image').length;
  const isLargeDoc = String(markdown || '').length > 50000 || imageCount > 18;
  const scale = isLargeDoc ? 2.0 : 2.5;
  const canvasW = Math.round(PAGE_W_PT * scale);
  const canvasH = Math.round(PAGE_H_PT * scale);

  const canvas = documentRef.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('2D Canvas context unavailable');
  }

  const pages = [];
  let pageNum = 0;
  let y = MARGIN_TOP;
  let truncatedByPageCap = false;

  const shortTitle = String(title || 'document.md').replace(/\.[^.]+$/, '') || 'document';
  const dateLabel =
    exportedAt ||
    new Date().toLocaleString('zh-CN', {
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

  const resetPage = () => {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W_PT, PAGE_H_PT);
    ctx.textBaseline = 'top';
    y = MARGIN_TOP;
    pageNum += 1;
  };

  const commitPage = () => {
    // Draw subtle editorial footer
    ctx.save();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, FOOTER_Y - 6);
    ctx.lineTo(PAGE_W_PT - MARGIN_X, FOOTER_Y - 6);
    ctx.stroke();

    ctx.font = buildCanvasFont(8, {});
    ctx.fillStyle = '#94a3b8';
    ctx.textBaseline = 'top';
    const footerTitle = shortTitle.length > 52 ? `${shortTitle.slice(0, 51)}…` : shortTitle;
    ctx.fillText(footerTitle, MARGIN_X, FOOTER_Y);
    const pageLabel = `${pageNum}`;
    const labelW = ctx.measureText(pageLabel).width;
    ctx.fillText(pageLabel, PAGE_W_PT - MARGIN_X - labelW, FOOTER_Y);
    ctx.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) throw new Error('Canvas JPEG encoding failed');
    const jpegBytes = decodeBase64ToBytes(dataUrl.slice(commaIdx + 1));
    pages.push({
      bytes: jpegBytes,
      width: canvasW,
      height: canvasH,
      widthPt: PAGE_W_PT,
      heightPt: PAGE_H_PT,
    });
  };

  const ensureSpace = neededHeight => {
    if (y + neededHeight <= MAX_CONTENT_Y) return true;
    if (y <= MARGIN_TOP + 2) return true; // already at top of fresh page
    if (pages.length + 1 >= MAX_PDF_PAGES) {
      truncatedByPageCap = true;
      return false;
    }
    commitPage();
    resetPage();
    return true;
  };

  const measurePieceText = (piece, fontSize, baseBold) => {
    const isCode = piece.code;
    const fSize = isCode ? Math.max(8, fontSize * 0.88) : fontSize;
    ctx.font = buildCanvasFont(fSize, {
      bold: baseBold || piece.bold,
      italic: piece.italic,
      mono: isCode,
    });
    return ctx.measureText(piece.text).width;
  };

  const splitOversizedPiece = (piece, maxWidth, fontSize, baseBold) => {
    const availW = piece.code ? Math.max(16, maxWidth - 6) : maxWidth;
    const out = [];
    let cur = '';
    const str = piece.text;
    for (let i = 0; i < str.length; i += 1) {
      let ch = str[i];
      const code = ch.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        ch += str[i + 1];
        i += 1;
      }
      const next = cur + ch;
      if (cur && measurePieceText({ ...piece, text: next }, fontSize, baseBold) > availW) {
        out.push({ ...piece, text: cur });
        cur = ch;
      } else {
        cur = next;
      }
    }
    if (cur) out.push({ ...piece, text: cur });
    return out;
  };

  const wrapRichText = (rawText, maxWidth, fontSize, { baseBold = false } = {}) => {
    const tokens = tokenizeInlineMarkdown(rawText);
    const pieces = [];
    for (let ti = 0; ti < tokens.length; ti += 1) {
      pieces.push(...splitTokenIntoAtomicPieces(tokens[ti], ti));
    }

    const lines = [];
    let currentLine = [];
    let lineW = 0;

    const pushLine = () => {
      // Trim trailing non-code whitespace on wrapped line
      while (currentLine.length > 0 && currentLine[currentLine.length - 1].isSpace && !currentLine[currentLine.length - 1].code) {
        const popped = currentLine.pop();
        lineW -= popped.width;
      }
      // Coalesce adjacent pieces belonging to the same inline `code` span into one seamless pill
      const merged = [];
      for (const p of currentLine) {
        const prev = merged[merged.length - 1];
        if (p.code && prev && prev.code && prev.codeId === p.codeId) {
          prev.text += p.text;
          prev.textWidth += p.textWidth;
        } else {
          merged.push({ ...p });
        }
      }
      let finalW = 0;
      for (const p of merged) {
        p.width = p.code ? p.textWidth + 6 : p.textWidth;
        finalW += p.width;
      }
      lines.push({ pieces: merged, width: Math.max(0, finalW) });
      currentLine = [];
      lineW = 0;
    };

    for (const piece of pieces) {
      if (piece.isSpace && !piece.code && currentLine.length === 0) continue;
      const textW = measurePieceText(piece, fontSize, baseBold);
      const lastPiece = currentLine[currentLine.length - 1];
      const pillExtra = piece.code && !(lastPiece && lastPiece.code && lastPiece.codeId === piece.codeId) ? 6 : 0;
      const effW = textW + pillExtra;
      if (textW + (piece.code ? 6 : 0) > maxWidth && (!piece.isSpace || piece.code)) {
        if (currentLine.length > 0) pushLine();
        const slices = splitOversizedPiece(piece, maxWidth, fontSize, baseBold);
        for (const sl of slices) {
          const stw = measurePieceText(sl, fontSize, baseBold);
          const lp = currentLine[currentLine.length - 1];
          const se = sl.code && !(lp && lp.code && lp.codeId === sl.codeId) ? 6 : 0;
          if (currentLine.length > 0 && lineW + stw + se > maxWidth) pushLine();
          const lp2 = currentLine[currentLine.length - 1];
          const se2 = sl.code && !(lp2 && lp2.code && lp2.codeId === sl.codeId) ? 6 : 0;
          currentLine.push({ ...sl, textWidth: stw, width: stw + se2 });
          lineW += stw + se2;
        }
        continue;
      }
      if (currentLine.length > 0 && lineW + effW > maxWidth) {
        // Avoid starting a line with CJK closing punctuation when reasonable
        if (LEADING_PUNCT_RE.test(piece.text) && !piece.code && lineW + effW <= maxWidth + fontSize * 0.9) {
          currentLine.push({ ...piece, textWidth: textW, width: effW });
          lineW += effW;
          continue;
        }
        pushLine();
        if (piece.isSpace && !piece.code) continue;
      }
      const lpAfter = currentLine[currentLine.length - 1];
      const padAfter = piece.code && !(lpAfter && lpAfter.code && lpAfter.codeId === piece.codeId) ? 6 : 0;
      currentLine.push({ ...piece, textWidth: textW, width: textW + padAfter });
      lineW += textW + padAfter;
    }
    if (currentLine.length > 0 || lines.length === 0) {
      pushLine();
    }
    return lines;
  };

  const drawRichLine = (lineObj, x, topY, fontSize, { baseBold = false, color = '#0f172a', align = 'left', boxWidth = 0 } = {}) => {
    let drawX = x;
    if (align === 'center' && boxWidth > 0) {
      drawX = x + Math.max(0, (boxWidth - lineObj.width) / 2);
    } else if (align === 'right' && boxWidth > 0) {
      drawX = x + Math.max(0, boxWidth - lineObj.width);
    }

    ctx.textBaseline = 'top';
    for (const piece of lineObj.pieces) {
      if (piece.code) {
        const fSize = Math.max(8, fontSize * 0.88);
        const pillH = fSize + 4;
        const pillY = topY + (fontSize - fSize) * 0.45 - 1.5;
        ctx.fillStyle = '#f1f5f9';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 0.5;
        drawRoundedRect(ctx, drawX, pillY, piece.width, pillH, 3);
        ctx.fill();
        ctx.stroke();

        ctx.font = buildCanvasFont(fSize, { bold: baseBold || piece.bold, mono: true });
        ctx.fillStyle = '#0f172a';
        ctx.fillText(piece.text, drawX + 3, topY + (fontSize - fSize) * 0.55);
      } else {
        ctx.font = buildCanvasFont(fontSize, {
          bold: baseBold || piece.bold,
          italic: piece.italic,
          mono: false,
        });
        ctx.fillStyle = piece.link ? '#2563eb' : color;
        ctx.fillText(piece.text, drawX, topY);
        if (piece.strike) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 0.8;
          const midY = topY + fontSize * 0.55;
          ctx.beginPath();
          ctx.moveTo(drawX, midY);
          ctx.lineTo(drawX + piece.width, midY);
          ctx.stroke();
        }
      }
      drawX += piece.width;
    }
  };

  const wrapPlainMonoLine = (text, maxWidth, fontSize) => {
    ctx.font = buildCanvasFont(fontSize, { mono: true });
    const raw = String(text || '').replace(/\t/g, '  ');
    if (!raw) return [''];
    if (ctx.measureText(raw).width <= maxWidth) return [raw];
    const out = [];
    let cur = '';
    for (let i = 0; i < raw.length; i += 1) {
      let ch = raw[i];
      const code = ch.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
        ch += raw[i + 1];
        i += 1;
      }
      if (cur && ctx.measureText(cur + ch).width > maxWidth) {
        out.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
    return out;
  };

  // Start Page 1 + render document meta header
  resetPage();

  {
    const metaTitle = String(title || 'document.md');
    const subParts = [];
    if (sourcePath && sourcePath !== metaTitle) subParts.push(sourcePath);
    subParts.push(`导出时间 ${dateLabel}`);
    const metaSub = subParts.join(' · ');

    ctx.font = buildCanvasFont(9, { bold: true });
    ctx.fillStyle = '#2563eb';
    const titleLines = wrapPlainMonoLine(metaTitle, CONTENT_W, 9);
    for (const tl of titleLines) {
      ctx.fillText(tl, MARGIN_X, y);
      y += 12;
    }
    ctx.font = buildCanvasFont(7.8, {});
    ctx.fillStyle = '#64748b';
    const subLines = wrapPlainMonoLine(metaSub, CONTENT_W, 7.8);
    for (const sl of subLines) {
      ctx.fillText(sl, MARGIN_X, y);
      y += 10.5;
    }
    y += 4;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, y);
    ctx.lineTo(PAGE_W_PT - MARGIN_X, y);
    ctx.stroke();
    y += 12;
  }

  try {
    for (let bi = 0; bi < parsedBlocks.length; bi += 1) {
      if (truncatedByPageCap) break;
      const block = parsedBlocks[bi];

      if (block.type === 'hr') {
        if (!ensureSpace(14)) break;
        y += 5;
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(MARGIN_X, y);
        ctx.lineTo(PAGE_W_PT - MARGIN_X, y);
        ctx.stroke();
        y += 9;
        continue;
      }

      if (block.type === 'heading') {
        const sizeMap = { 1: 18, 2: 14, 3: 11.8, 4: 10.6, 5: 10, 6: 9.6 };
        const fontSize = sizeMap[block.level] || 10.5;
        const lineH = fontSize * 1.42;
        const topGap = block.level === 1 ? (y > MARGIN_TOP + 45 ? 12 : 2) : block.level === 2 ? 12 : 9;
        const lines = wrapRichText(block.text, CONTENT_W, fontSize, { baseBold: true });
        const headingH = topGap + lines.length * lineH + (block.level <= 2 ? 7 : 4);
        // Keep-with-next: avoid orphan headings at bottom of page
        if (!ensureSpace(headingH + 26)) break;
        y += topGap;
        for (const ln of lines) {
          drawRichLine(ln, MARGIN_X, y, fontSize, { baseBold: true, color: '#0f172a' });
          y += lineH;
        }
        if (block.level <= 2) {
          y += 2;
          ctx.strokeStyle = block.level === 1 ? '#cbd5e1' : '#e2e8f0';
          ctx.lineWidth = block.level === 1 ? 1.0 : 0.7;
          ctx.beginPath();
          ctx.moveTo(MARGIN_X, y);
          ctx.lineTo(PAGE_W_PT - MARGIN_X, y);
          ctx.stroke();
          y += 7;
        } else {
          y += 4;
        }
        continue;
      }

      if (block.type === 'paragraph') {
        const fontSize = 9.8;
        const lineH = 15.5;
        const lines = wrapRichText(block.text, CONTENT_W, fontSize);
        for (const ln of lines) {
          if (!ensureSpace(lineH)) break;
          drawRichLine(ln, MARGIN_X, y, fontSize, { color: '#1e293b' });
          y += lineH;
        }
        y += 6;
        continue;
      }

      if (block.type === 'list') {
        const fontSize = 9.6;
        const lineH = 15.2;
        for (const item of block.items) {
          if (truncatedByPageCap) break;
          const indentPx = item.indent * 14;
          const markerW = item.marker.length > 2 ? 22 : 14;
          const textX = MARGIN_X + indentPx + markerW;
          const availW = Math.max(80, CONTENT_W - indentPx - markerW);
          const lines = wrapRichText(item.text, availW, fontSize);
          if (!ensureSpace(Math.min(lines.length, 2) * lineH + 2)) break;

          // Draw bullet / number / checkbox marker on first line
          ctx.font = buildCanvasFont(fontSize, { bold: item.marker !== '•' });
          ctx.fillStyle = item.checked === true ? '#16a34a' : '#475569';
          ctx.fillText(item.marker, MARGIN_X + indentPx, y);

          for (let li = 0; li < lines.length; li += 1) {
            if (li > 0 && !ensureSpace(lineH)) break;
            drawRichLine(lines[li], textX, y, fontSize, { color: '#1e293b' });
            y += lineH;
          }
          y += 2.5;
        }
        y += 5;
        continue;
      }

      if (block.type === 'callout' || block.type === 'quote') {
        const isCallout = block.type === 'callout';
        const theme = isCallout
          ? CALLOUT_THEMES[block.kind] || CALLOUT_THEMES.NOTE
          : { label: '', accent: '#94a3b8', bg: '#f8fafc', border: '#e2e8f0', title: '#475569' };
        const fontSize = 9.3;
        const lineH = 14.8;
        const padX = 12;
        const padY = 8;
        const innerW = CONTENT_W - padX * 2 - 4;

        const wrappedRows = [];
        for (const rawL of block.lines) {
          const trimL = rawL.trim();
          if (!trimL) {
            wrappedRows.push({ empty: true });
            continue;
          }
          const lines = wrapRichText(trimL, innerW, fontSize);
          for (const ln of lines) wrappedRows.push(ln);
        }

        const headerH = isCallout ? 15 : 0;
        const bodyH = wrappedRows.reduce((sum, r) => sum + (r.empty ? 6 : lineH), 0);
        const totalH = padY * 2 + headerH + bodyH;

        if (totalH <= MAX_CONTENT_Y - MARGIN_TOP) {
          if (!ensureSpace(totalH + 6)) break;
          ctx.fillStyle = theme.bg;
          ctx.strokeStyle = theme.border;
          ctx.lineWidth = 0.7;
          drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, totalH, 6);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = theme.accent;
          drawRoundedRect(ctx, MARGIN_X, y, 3.2, totalH, 2);
          ctx.fill();

          let cy = y + padY;
          if (isCallout) {
            ctx.font = buildCanvasFont(8.8, { bold: true });
            ctx.fillStyle = theme.title;
            ctx.fillText(theme.label, MARGIN_X + padX + 2, cy);
            cy += headerH;
          }
          for (const r of wrappedRows) {
            if (r.empty) {
              cy += 6;
              continue;
            }
            drawRichLine(r, MARGIN_X + padX + 2, cy, fontSize, { color: '#1e293b' });
            cy += lineH;
          }
          y += totalH + 8;
        } else {
          // Very long quote/callout: split cleanly line-by-line with left accent bar
          if (isCallout) {
            if (!ensureSpace(20)) break;
            ctx.font = buildCanvasFont(8.8, { bold: true });
            ctx.fillStyle = theme.title;
            ctx.fillText(theme.label, MARGIN_X + 10, y);
            y += 15;
          }
          for (const r of wrappedRows) {
            const h = r.empty ? 6 : lineH;
            if (!ensureSpace(h)) break;
            ctx.fillStyle = theme.accent;
            ctx.fillRect(MARGIN_X, y, 2.5, h);
            if (!r.empty) {
              drawRichLine(r, MARGIN_X + 10, y, fontSize, { color: '#334155' });
            }
            y += h;
          }
          y += 7;
        }
        continue;
      }

      if (block.type === 'code') {
        const fontSize = 8.4;
        const lineH = 12.6;
        const padX = 10;
        const padY = 8;
        const innerW = CONTENT_W - padX * 2;
        const wrapped = [];
        for (const cl of block.lines) {
          wrapped.push(...wrapPlainMonoLine(cl, innerW, fontSize));
        }
        if (wrapped.length === 0) wrapped.push('');

        let rowIdx = 0;
        while (rowIdx < wrapped.length && !truncatedByPageCap) {
          const hasHeader = rowIdx === 0 && Boolean(block.lang);
          const headerH = hasHeader ? 16 : 0;
          const avail = MAX_CONTENT_Y - y;
          const minChunkH = padY * 2 + headerH + lineH * Math.min(3, wrapped.length - rowIdx);
          if (avail < minChunkH && y > MARGIN_TOP + 2) {
            if (!ensureSpace(minChunkH)) break;
          }
          const maxRowsHere = Math.max(
            1,
            Math.floor((MAX_CONTENT_Y - y - padY * 2 - headerH) / lineH)
          );
          const chunk = wrapped.slice(rowIdx, rowIdx + maxRowsHere);
          const boxH = padY * 2 + headerH + chunk.length * lineH;

          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 0.7;
          drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, boxH, 6);
          ctx.fill();
          ctx.stroke();

          let cy = y + padY;
          if (hasHeader) {
            ctx.font = buildCanvasFont(7.6, { bold: true, mono: true });
            ctx.fillStyle = '#64748b';
            ctx.fillText(block.lang.toUpperCase(), MARGIN_X + padX, cy - 1);
            cy += headerH - 2;
          }
          ctx.font = buildCanvasFont(fontSize, { mono: true });
          ctx.fillStyle = '#0f172a';
          for (const cl of chunk) {
            ctx.fillText(cl, MARGIN_X + padX, cy);
            cy += lineH;
          }
          y += boxH + 7;
          rowIdx += chunk.length;
        }
        continue;
      }

      if (block.type === 'table') {
        const colCount = Math.max(1, block.headers.length);
        const fontSize = colCount >= 5 ? 8.0 : 8.7;
        const lineH = fontSize * 1.48;
        const cellPadX = 6;
        const cellPadY = 5;

        // Estimate proportional column widths from sample content lengths
        const rawScores = new Array(colCount).fill(0);
        const allRowsForMeasure = [block.headers, ...block.rows.slice(0, 25)];
        for (const r of allRowsForMeasure) {
          for (let c = 0; c < colCount; c += 1) {
            const plain = String(r[c] || '').replace(/[`*_~]/g, '');
            // CJK chars count ~1.7x Latin chars
            let weight = 0;
            for (let k = 0; k < plain.length; k += 1) {
              weight += CJK_CHAR_RE.test(plain[k]) ? 1.7 : 1;
            }
            rawScores[c] = Math.max(rawScores[c], Math.min(48, Math.max(4, weight)));
          }
        }
        const totalScore = rawScores.reduce((a, b) => a + b, 0) || colCount;
        const minColW = Math.min(54, CONTENT_W / colCount);
        const colWidths = rawScores.map(s => Math.max(minColW, (s / totalScore) * CONTENT_W));
        const widthSum = colWidths.reduce((a, b) => a + b, 0);
        const normColW = colWidths.map(w => (w / widthSum) * CONTENT_W);

        const layoutRow = (cells, isHeader) => {
          const wrappedCells = [];
          let maxLines = 1;
          for (let c = 0; c < colCount; c += 1) {
            const innerW = Math.max(24, normColW[c] - cellPadX * 2);
            const lines = wrapRichText(cells[c] || '', innerW, fontSize, { baseBold: isHeader });
            wrappedCells.push(lines);
            if (lines.length > maxLines) maxLines = lines.length;
          }
          return {
            wrappedCells,
            height: cellPadY * 2 + maxLines * lineH,
          };
        };

        const headerLayout = layoutRow(block.headers, true);
        const drawTableRow = (rowLayout, { isHeader = false, stripe = false } = {}) => {
          const rowH = rowLayout.height;
          let cx = MARGIN_X;
          ctx.fillStyle = isHeader ? '#f1f5f9' : stripe ? '#fafcff' : '#ffffff';
          ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);

          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 0.6;
          ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

          for (let c = 0; c < colCount; c += 1) {
            const cw = normColW[c];
            if (c > 0) {
              ctx.beginPath();
              ctx.moveTo(cx, y);
              ctx.lineTo(cx, y + rowH);
              ctx.stroke();
            }
            const lines = rowLayout.wrappedCells[c];
            const align = block.aligns[c] || 'left';
            let ly = y + cellPadY;
            for (const ln of lines) {
              drawRichLine(ln, cx + cellPadX, ly, fontSize, {
                baseBold: isHeader,
                color: isHeader ? '#0f172a' : '#1e293b',
                align,
                boxWidth: cw - cellPadX * 2,
              });
              ly += lineH;
            }
            cx += cw;
          }
          y += rowH;
        };

        // Ensure header + first row fit together when starting table
        const firstBodyLayout = block.rows.length > 0 ? layoutRow(block.rows[0], false) : null;
        if (!ensureSpace(headerLayout.height + (firstBodyLayout ? firstBodyLayout.height : 0) + 4)) break;
        drawTableRow(headerLayout, { isHeader: true });

        for (let ri = 0; ri < block.rows.length; ri += 1) {
          if (truncatedByPageCap) break;
          const rLayout = ri === 0 && firstBodyLayout ? firstBodyLayout : layoutRow(block.rows[ri], false);
          if (y + rLayout.height > MAX_CONTENT_Y && y > MARGIN_TOP + 2) {
            if (!ensureSpace(headerLayout.height + rLayout.height)) break;
            drawTableRow(headerLayout, { isHeader: true });
          }
          drawTableRow(rLayout, { isHeader: false, stripe: ri % 2 === 1 });
        }
        y += 9;
        continue;
      }

      if (block.type === 'image') {
        const imgEl = lookupImageEntry(imageMap, block.src);
        const caption = block.alt || String(block.src || '').split('/').filter(Boolean).pop() || '图片';
        const capFont = 8.2;
        const capLineH = 12.2;
        const capLines = wrapRichText(caption, CONTENT_W - 16, capFont);
        const capH = capLines.length * capLineH;

        if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          const maxImgW = CONTENT_W - 8;
          const maxImgH = Math.min(370, (MAX_CONTENT_Y - MARGIN_TOP) * 0.54);
          const ratio = Math.min(maxImgW / imgEl.naturalWidth, maxImgH / imgEl.naturalHeight, 1);
          const drawW = Math.max(40, imgEl.naturalWidth * ratio);
          const drawH = Math.max(30, imgEl.naturalHeight * ratio);
          const totalH = drawH + capH + 18;

          if (!ensureSpace(totalH)) break;
          const drawX = MARGIN_X + (CONTENT_W - drawW) / 2;

          // Subtle card frame behind image
          ctx.save();
          ctx.fillStyle = '#f8fafc';
          drawRoundedRect(ctx, drawX - 2, y - 2, drawW + 4, drawH + 4, 6);
          ctx.fill();
          drawRoundedRect(ctx, drawX, y, drawW, drawH, 5);
          ctx.clip();
          try {
            ctx.drawImage(imgEl, drawX, y, drawW, drawH);
          } catch {
            // Defensive guard if image cannot be rasterized
          }
          ctx.restore();

          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 0.7;
          drawRoundedRect(ctx, drawX, y, drawW, drawH, 5);
          ctx.stroke();

          y += drawH + 5;
          for (const cl of capLines) {
            drawRichLine(cl, MARGIN_X + 8, y, capFont, {
              color: '#64748b',
              align: 'center',
              boxWidth: CONTENT_W - 16,
            });
            y += capLineH;
          }
          y += 9;
        } else {
          // Graceful fallback box when image was unreachable / external
          const boxH = capH + 14;
          if (!ensureSpace(boxH + 4)) break;
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 0.7;
          drawRoundedRect(ctx, MARGIN_X, y, CONTENT_W, boxH, 6);
          ctx.fill();
          ctx.stroke();
          let cy = y + 7;
          for (const cl of capLines) {
            drawRichLine(cl, MARGIN_X + 10, cy, capFont, {
              color: '#64748b',
              align: 'center',
              boxWidth: CONTENT_W - 20,
            });
            cy += capLineH;
          }
          y += boxH + 7;
        }
      }
    }

    if (truncatedByPageCap) {
      ctx.font = buildCanvasFont(8.5, { italic: true });
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`（文档较长，已导出前 ${MAX_PDF_PAGES} 页）`, MARGIN_X, Math.min(y + 4, MAX_CONTENT_Y - 12));
    }

    commitPage();
  } finally {
    // Release GPU canvas memory immediately (critical on iPhone Safari / PWA)
    canvas.width = 0;
    canvas.height = 0;
  }

  return {
    pdfBytes: buildPdfFromJpegPages(pages, { title: shortTitle }),
    pageCount: pages.length,
  };
}
