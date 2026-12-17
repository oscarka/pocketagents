import { esc } from './format.ts';

export const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|ico|avif|heic|heif)$/i;
export const AUDIO_FILE_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|weba)$/i;
export const PDF_FILE_EXT_RE = /\.pdf$/i;
export const DOCX_FILE_EXT_RE = /\.docx$/i;
export const PPTX_FILE_EXT_RE = /\.pptx$/i;
export const LEGACY_DOC_FILE_EXT_RE = /\.doc$/i;
export const LEGACY_PPT_FILE_EXT_RE = /\.ppt$/i;
export const OFFICE_PREVIEW_EXT_RE = /\.(docx?|pptx?)$/i;

function stripUrlQueryHash(nameOrPath: string): string {
  return String(nameOrPath || '').trim().split('?')[0].split('#')[0];
}

export function isImageFileName(nameOrPath: string): boolean {
  return IMAGE_FILE_EXT_RE.test(String(nameOrPath || '').trim());
}

export function isAudioFileName(nameOrPath: string): boolean {
  return AUDIO_FILE_EXT_RE.test(String(nameOrPath || '').trim());
}

export function isPdfFileName(nameOrPath: string): boolean {
  return PDF_FILE_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export function isDocxFileName(nameOrPath: string): boolean {
  return DOCX_FILE_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export function isPptxFileName(nameOrPath: string): boolean {
  return PPTX_FILE_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export function isLegacyDocFileName(nameOrPath: string): boolean {
  return LEGACY_DOC_FILE_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export function isLegacyPptFileName(nameOrPath: string): boolean {
  return LEGACY_PPT_FILE_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export function isLegacyOfficeFileName(nameOrPath: string): boolean {
  const clean = stripUrlQueryHash(nameOrPath);
  return LEGACY_DOC_FILE_EXT_RE.test(clean) || LEGACY_PPT_FILE_EXT_RE.test(clean);
}

export function isOfficePreviewFileName(nameOrPath: string): boolean {
  return OFFICE_PREVIEW_EXT_RE.test(stripUrlQueryHash(nameOrPath));
}

export interface FilePreviewRetryContext {
  hostId: string;
  agentId?: string;
  cwd?: string;
  relPath: string;
  inDrawer?: boolean;
  size?: number;
  backupRelPath?: string;
}

export type VideoQualityPref = 'auto' | '480p' | '720p' | 'raw';

const VIDEO_QUALITY_STORAGE_KEY = 'dsh_video_quality_v1';

export function normalizeVideoQualityPref(val: unknown): VideoQualityPref {
  const s = String(val || '').trim().toLowerCase();
  if (s === '480p' || s === 'compact') return '480p';
  if (s === '720p' || s === 'hd') return '720p';
  if (s === 'raw' || s === 'orig' || s === 'original') return 'raw';
  return 'auto';
}

export function getSavedVideoQualityPref(): VideoQualityPref {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(VIDEO_QUALITY_STORAGE_KEY);
      if (saved) return normalizeVideoQualityPref(saved);
    }
  } catch { }
  return 'auto';
}

export function saveVideoQualityPref(quality: VideoQualityPref): VideoQualityPref {
  const clean = normalizeVideoQualityPref(quality);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VIDEO_QUALITY_STORAGE_KEY, clean);
    }
  } catch { }
  return clean;
}

export function estimateInitialAbrStartQuality(): '480p' | '720p' {
  try {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    const conn = nav?.connection || nav?.mozConnection || nav?.webkitConnection || null;
    if (conn) {
      if (conn.saveData) return '480p';
      const downlink = Number(conn.downlink || 0);
      const rtt = Number(conn.rtt || 0);
      const eff = String(conn.effectiveType || '').toLowerCase();
      if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return '480p';
      if (downlink >= 6 && (rtt === 0 || rtt <= 80)) {
        const ua = String(nav?.userAgent || '');
        const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
        if (!isMobile || downlink >= 10) return '720p';
      }
    }
  } catch { }
  return '480p';
}

export interface FilePreviewData {
  at?: number;
  name?: string;
  ext?: string;
  relPath?: string;
  size?: number;
  kind?: string;
  mime?: string;
  dataBase64?: string;
  content?: string;
  hasBlob?: boolean;
  previewUrl?: string;
  streamUrl?: string;
  backupStreamUrl?: string;
  hlsAvailable?: boolean;
  videoProbe?: {
    strategy?: string;
    codec?: string;
    avcProfile?: number | null;
    durationSec?: number;
    faststart?: boolean;
    universalDirectPlay?: boolean;
    reason?: string;
  } | null;
  _origImage?: boolean;
  _transcodeVideo?: boolean;
  _rawVideo?: boolean;
  _videoQuality?: VideoQualityPref;
  _showInDrawer?: boolean;
  _showInMain?: boolean;
  _reloadNonce?: number;
  _imgStatus?: 'loading' | 'loaded' | 'error';
  _imgDims?: string;
  _loadError?: string;
  _retryContext?: FilePreviewRetryContext | null;
}

export function refreshMediaUrlAuth(rawUrl: string, mediaTicket = ''): string {
  if (!rawUrl) return '';
  if (/^(?:data:|blob:)/i.test(rawUrl)) return rawUrl;
  const mt =
    mediaTicket ||
    (typeof window !== 'undefined' && (window as any).getHubState?.()?.mediaTicket) ||
    '';
  let tk = '';
  if (!mt) {
    try {
      tk = localStorage.getItem('dsh_hub_token') || '';
    } catch { }
  }
  const authKey = mt ? 'mt' : tk ? 'token' : '';
  const authVal = mt || tk;
  if (!authKey || !authVal) return rawUrl;
  try {
    const isAbs = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl);
    const u = new URL(rawUrl, isAbs ? undefined : 'http://dsh.local');
    u.searchParams.delete('mt');
    u.searchParams.delete('token');
    u.searchParams.set(authKey, authVal);
    return isAbs ? u.toString() : `${u.pathname}${u.search}${u.hash}`;
  } catch {
    const stripped = rawUrl
      .replace(/([?&])(?:mt|token)=[^&#]*/g, '$1')
      .replace(/\?&/, '?')
      .replace(/&&+/g, '&')
      .replace(/[?&]$/, '');
    const sep = stripped.includes('?') ? '&' : '?';
    return `${stripped}${sep}${authKey}=${encodeURIComponent(authVal)}`;
  }
}

export function appendMediaAuth(rawUrl: string, mediaTicket = ''): string {
  return refreshMediaUrlAuth(rawUrl, mediaTicket);
}

export function buildFastStreamUrl(
  hostId: string,
  relPath: string,
  opts: {
    cwd?: string;
    agentId?: string;
    thumb?: boolean;
    transcode?: boolean;
    preview?: boolean;
    download?: boolean;
    raw?: boolean;
    mediaTicket?: string;
  } = {}
): string {
  const qp = new URLSearchParams({ path: String(relPath || '') });
  if (opts.cwd) qp.set('cwd', opts.cwd);
  if (opts.agentId) qp.set('agentId', opts.agentId);
  if (opts.thumb) qp.set('thumb', '1');
  if (opts.transcode) qp.set('transcode', '1');
  if (opts.preview) qp.set('preview', '1');
  if (opts.download) qp.set('download', '1');
  if (opts.raw) qp.set('raw', '1');
  const raw = `/api/hosts/${encodeURIComponent(hostId)}/fs/stream?${qp.toString()}`;
  return appendMediaAuth(raw, opts.mediaTicket || '');
}

// 文件预览统一按 kind 分流：错误给原位重试，图片走 <img>，视频走 <video>，音频走 <audio>，PDF 走多页 Canvas，Word/PPT 走纯前端按需解析，文本才逐行编号，二进制给提示
export function previewKind(
  preview: FilePreviewData | null | undefined
): 'none' | 'error' | 'image' | 'video' | 'audio' | 'pdf' | 'docx' | 'pptx' | 'office_legacy' | 'binary' | 'text' {
  if (!preview) return 'none';
  if (preview._loadError || preview.kind === 'error') return 'error';
  if (
    preview.kind === 'video' ||
    /\.(mp4|m4v|mov|webm|ogv|mkv|avi)$/i.test(preview.name || preview.relPath || '')
  ) {
    return 'video';
  }
  if (
    preview.kind === 'audio' ||
    isAudioFileName(preview.name || preview.relPath || '')
  ) {
    return 'audio';
  }
  if (
    preview.kind === 'pdf' ||
    isPdfFileName(preview.name || preview.relPath || '') ||
    /^application\/pdf\b/i.test(String(preview.mime || ''))
  ) {
    return 'pdf';
  }
  if (
    preview.kind === 'docx' ||
    isDocxFileName(preview.name || preview.relPath || '') ||
    /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document\b/i.test(String(preview.mime || ''))
  ) {
    return 'docx';
  }
  if (
    preview.kind === 'pptx' ||
    isPptxFileName(preview.name || preview.relPath || '') ||
    /^application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation\b/i.test(String(preview.mime || ''))
  ) {
    return 'pptx';
  }
  if (
    preview.kind === 'office_legacy' ||
    isLegacyOfficeFileName(preview.name || preview.relPath || '') ||
    /^(?:application\/msword|application\/vnd\.ms-powerpoint)\b/i.test(String(preview.mime || ''))
  ) {
    return 'office_legacy';
  }
  if (
    preview.kind === 'image' &&
    (preview.dataBase64 || preview.streamUrl || preview.previewUrl || preview.hasBlob)
  ) {
    return 'image';
  }
  if (preview.kind === 'binary') return 'binary';
  return 'text';
}

function buildPreviewImageStreamHref(rawStreamUrl: string, preview: FilePreviewData, mediaTicket = ''): string {
  const extLower = String(preview.ext || preview.name || preview.relPath || '').toLowerCase();
  const canThumb = !preview._origImage && !/\.(svg|gif)$/i.test(extLower);
  let url = rawStreamUrl;
  if (canThumb) {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}thumb=1`;
  }
  if (preview._reloadNonce) {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}_r=${encodeURIComponent(String(preview._reloadNonce))}`;
  }
  return appendMediaAuth(url, mediaTicket);
}

export function imagePreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  if (preview.dataBase64) {
    return `data:${preview.mime || 'image/png'};base64,${preview.dataBase64}`;
  }
  if (preview.streamUrl) {
    return buildPreviewImageStreamHref(preview.streamUrl, preview, mediaTicket);
  }
  if (preview.previewUrl) {
    return appendMediaAuth(preview.previewUrl, mediaTicket);
  }
  return '';
}

export function backupImagePreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  if (!preview?.backupStreamUrl) return '';
  return buildPreviewImageStreamHref(preview.backupStreamUrl, preview, mediaTicket);
}

export function videoPreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  const raw = preview.streamUrl || preview.previewUrl || '';
  if (!raw) return '';
  const sep = raw.includes('?') ? '&' : '?';
  const withMode = preview._rawVideo
    ? `${raw}${sep}raw=1`
    : preview._transcodeVideo
      ? `${raw}${sep}transcode=1`
      : raw;
  return appendMediaAuth(withMode, mediaTicket);
}

export function buildInlineVideoHlsUrl(
  rawStreamUrl: string,
  qualityPref?: VideoQualityPref,
  mediaTicket = ''
): string {
  if (!rawStreamUrl || !rawStreamUrl.includes('/fs/stream')) return '';
  const q = normalizeVideoQualityPref(qualityPref || getSavedVideoQualityPref());
  let targetUrl = '';
  if (q === 'auto') {
    const masterBase = rawStreamUrl.replace('/fs/stream', '/fs/hls/master.m3u8');
    const sep = masterBase.includes('?') ? '&' : '?';
    targetUrl = `${masterBase}${sep}start=${estimateInitialAbrStartQuality()}`;
  } else {
    const hlsBase = rawStreamUrl.replace('/fs/stream', '/fs/hls/index.m3u8');
    const sep = hlsBase.includes('?') ? '&' : '?';
    targetUrl = q === 'raw' ? `${hlsBase}${sep}raw=1` : `${hlsBase}${sep}q=${q}`;
  }
  return appendMediaAuth(targetUrl, mediaTicket);
}

export function videoHlsSrc(preview: FilePreviewData, mediaTicket = ''): string {
  if (!preview || preview.hlsAvailable === false || preview._transcodeVideo) return '';
  const raw = preview.streamUrl || '';
  if (!raw || !raw.includes('/fs/stream')) return '';
  const effectiveQ: VideoQualityPref = preview._rawVideo
    ? 'raw'
    : preview._videoQuality
      ? normalizeVideoQualityPref(preview._videoQuality)
      : getSavedVideoQualityPref();
  return buildInlineVideoHlsUrl(raw, effectiveQ, mediaTicket);
}

export function audioPreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  const raw = preview?.streamUrl || preview?.previewUrl || '';
  if (!raw) return '';
  return appendMediaAuth(raw, mediaTicket);
}

export function pdfPreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  const raw = preview?.streamUrl || preview?.previewUrl || '';
  if (!raw) return '';
  let url = raw;
  if (preview._reloadNonce) {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}_r=${encodeURIComponent(String(preview._reloadNonce))}`;
  }
  return appendMediaAuth(url, mediaTicket);
}

export function backupPdfPreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  if (!preview?.backupStreamUrl) return '';
  return appendMediaAuth(preview.backupStreamUrl, mediaTicket);
}

export function officePreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  return pdfPreviewSrc(preview, mediaTicket);
}

export function backupOfficePreviewSrc(preview: FilePreviewData, mediaTicket = ''): string {
  return backupPdfPreviewSrc(preview, mediaTicket);
}

// 把 "src/lib/a.ts" 拆成 [{name:'src',path:'src'},{name:'lib',path:'src/lib'},...]
export function buildBreadcrumbSegments(subDir: string): Array<{ name: string; path: string }> {
  const clean = String(subDir || '').replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  const parts = clean.split('/').filter(Boolean);
  return parts.map((name, index) => ({
    name,
    path: parts.slice(0, index + 1).join('/'),
  }));
}

export function fileLoadingSpinnerHtml(text: string): string {
  return `<div style="padding:40px 20px;display:flex;flex-direction:column;align-items:center;gap:10px;color:#94a3b8;font-size:13.5px;">
    <div class="file-loading-dot"></div>
    <div>${esc(text)}</div>
  </div>`;
}

export {
  isHtmlFileName,
  isAntigravityGenerativeUiHtml,
  escapeSrcdocAttr,
  resolveRelativeAssetPath,
  buildSandboxedHtmlSrcdoc,
} from './html-sandbox.js';

