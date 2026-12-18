// Unified client-side original-file Blob cache & in-flight download coalescer.
// Shares exact original file bytes across PDF / Word / PPT previews, original HD images,
// and all Save / Export buttons (top bar, bottom toolbar, fullscreen lightbox) so a file
// is downloaded AT MOST ONCE. Videos stay intentionally excluded (HLS playback vs full MP4 save).

export const FILE_BLOB_CACHE_MAX_BYTES = 40 * 1024 * 1024; // 40 MB total LRU cap
export const FILE_BLOB_CACHE_MAX_ITEM_BYTES = 24 * 1024 * 1024; // 24 MB per-item cap
export const FILE_BLOB_CACHE_MAX_ITEMS = 12;
export const FILE_BLOB_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const VIDEO_EXT_RE = /\.(?:mp4|m4v|mov|webm|ogv|mkv|avi|ts|m3u8)$/i;

const blobCache = new Map(); // canonicalKey -> { key, blob, mime, size, storedAt }
const inflightDownloads = new Map(); // canonicalKey -> InflightEntry
let totalCachedBytes = 0;

/**
 * Normalize a `/api/hosts/<hostId>/fs/stream?...` URL into a stable canonical cache key
 * independent of transient auth (`mt`, `token`), delivery (`download=1`), or cache-bust (`_r`, `t`) params.
 * Returns `''` for thumbnails (`thumb=1`), transcoded/fastPreview variants, HLS URLs, data/blob URLs,
 * and videos (videos intentionally keep streaming playback separate from full-file download).
 */
export function buildFileBlobCacheKey(rawUrl, { allowVideo = false } = {}) {
  const s = String(rawUrl || '').trim();
  if (!s || /^(?:data:|blob:)/i.test(s)) return '';
  let parsed;
  try {
    parsed = new URL(s, typeof location !== 'undefined' && location?.origin ? location.origin : 'http://localhost');
  } catch {
    return '';
  }
  const pathname = parsed.pathname || '';
  if (!pathname.includes('/fs/stream')) return '';
  if (parsed.searchParams.get('thumb') === '1') return '';
  if (parsed.searchParams.get('transcode') === '1') return '';
  if (parsed.searchParams.get('fastPreview') === '1') return '';
  const relPath = String(parsed.searchParams.get('path') || '').trim();
  if (!relPath) return '';
  if (!allowVideo && VIDEO_EXT_RE.test(relPath)) return '';
  const cwd = String(parsed.searchParams.get('cwd') || '').trim();
  return `${pathname}\u0000${cwd}\u0000${relPath}`;
}

/**
 * Strip `download=1` from a `/fs/stream` URL so preview & save fetch the exact same canonical
 * HTTP URL (maximizing browser HTTP cache + Hub RAM cache reuse).
 */
export function buildCanonicalStreamFetchUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || /^(?:data:|blob:)/i.test(s)) return s;
  try {
    const u = new URL(s, typeof location !== 'undefined' && location?.origin ? location.origin : 'http://localhost');
    u.searchParams.delete('download');
    const qs = u.searchParams.toString();
    return `${u.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return s;
  }
}

function purgeExpiredEntries(nowMs) {
  for (const [k, entry] of blobCache.entries()) {
    if (nowMs - entry.storedAt > FILE_BLOB_CACHE_TTL_MS) {
      totalCachedBytes = Math.max(0, totalCachedBytes - (entry.size || 0));
      blobCache.delete(k);
    }
  }
}

function evictToFit(incomingBytes) {
  while (
    blobCache.size > 0 &&
    (blobCache.size >= FILE_BLOB_CACHE_MAX_ITEMS || totalCachedBytes + incomingBytes > FILE_BLOB_CACHE_MAX_BYTES)
  ) {
    const oldestKey = blobCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = blobCache.get(oldestKey);
    totalCachedBytes = Math.max(0, totalCachedBytes - (oldest?.size || 0));
    blobCache.delete(oldestKey);
  }
}

export function getCachedFileBlob(urlOrKey, nowMs = Date.now()) {
  const key = urlOrKey && urlOrKey.includes('\u0000') ? urlOrKey : buildFileBlobCacheKey(urlOrKey);
  if (!key) return null;
  purgeExpiredEntries(nowMs);
  const entry = blobCache.get(key);
  if (!entry) return null;
  // Refresh LRU recency
  blobCache.delete(key);
  blobCache.set(key, entry);
  return entry;
}

export function storeCachedFileBlob(urlOrKey, blob, mime = '', nowMs = Date.now()) {
  const key = urlOrKey && urlOrKey.includes('\u0000') ? urlOrKey : buildFileBlobCacheKey(urlOrKey);
  if (!key || !blob) return null;
  const size = Number(blob.size) || 0;
  if (size <= 0 || size > FILE_BLOB_CACHE_MAX_ITEM_BYTES) return null;
  purgeExpiredEntries(nowMs);
  const existing = blobCache.get(key);
  if (existing) {
    totalCachedBytes = Math.max(0, totalCachedBytes - (existing.size || 0));
    blobCache.delete(key);
  }
  evictToFit(size);
  const cleanMime = String(mime || blob.type || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
  const entry = { key, blob, mime: cleanMime, size, storedAt: nowMs };
  blobCache.set(key, entry);
  totalCachedBytes += size;
  return entry;
}

export function evictCachedFileBlob(urlOrKey) {
  const key = urlOrKey && urlOrKey.includes('\u0000') ? urlOrKey : buildFileBlobCacheKey(urlOrKey);
  if (!key) return false;
  const existing = blobCache.get(key);
  if (!existing) return false;
  totalCachedBytes = Math.max(0, totalCachedBytes - (existing.size || 0));
  blobCache.delete(key);
  return true;
}

export function clearFileBlobCache() {
  blobCache.clear();
  inflightDownloads.clear();
  totalCachedBytes = 0;
}

export function getFileBlobCacheStats() {
  return {
    count: blobCache.size,
    totalBytes: totalCachedBytes,
    inflightCount: inflightDownloads.size,
  };
}

function makeAbortError() {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

async function streamUrlToBytes(url, { fetchImpl, headers, signal, knownSize = 0, onProgress } = {}) {
  const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fn) throw new Error('fetch unavailable');
  const init = {
    credentials: 'same-origin',
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    ...(signal ? { signal } : {}),
  };
  const resp = await fn(url, init);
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

  const mime = String(resp.headers?.get?.('content-type') || '').split(';')[0].trim() || 'application/octet-stream';
  const headerLen = Number(resp.headers?.get?.('content-length')) || Number(knownSize) || 0;
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const ab = await resp.arrayBuffer();
    const bytes = new Uint8Array(ab);
    onProgress?.(bytes.length, headerLen || bytes.length);
    return { bytes, mime };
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
  return { bytes: merged, mime };
}

/**
 * Fetch an original file once and return `{ blob, mime, bytes?, fromCache }`.
 * - If already in `blobCache`, returns immediately (`fromCache: true`).
 * - If another caller (e.g. PDF preview vs Save button) is already downloading the same file,
 *   joins that single in-flight HTTP request and replays live progress without a duplicate transfer.
 * - Uses ref-counted cancellation so aborting the preview never kills an active Save button (and vice versa).
 */
export async function fetchOrJoinCachedFileBlob(
  rawUrl,
  {
    fetchImpl = null,
    headers = null,
    signal = null,
    knownSize = 0,
    onProgress = null,
    forceRefresh = false,
    wantBytes = false,
  } = {},
) {
  const cacheKey = buildFileBlobCacheKey(rawUrl);
  const fetchUrl = cacheKey ? buildCanonicalStreamFetchUrl(rawUrl) : String(rawUrl || '');

  if (signal?.aborted) {
    throw makeAbortError();
  }

  if (cacheKey && !forceRefresh) {
    const hit = getCachedFileBlob(cacheKey);
    if (hit) {
      onProgress?.(hit.size, hit.size);
      const bytes = wantBytes ? new Uint8Array(await hit.blob.arrayBuffer()) : null;
      return { blob: hit.blob, mime: hit.mime, bytes, fromCache: true };
    }
  }

  if (!cacheKey) {
    const { bytes, mime } = await streamUrlToBytes(fetchUrl, {
      fetchImpl,
      headers,
      signal,
      knownSize,
      onProgress,
    });
    const blob = new Blob([bytes], { type: mime });
    return { blob, mime, bytes: wantBytes ? bytes : null, fromCache: false };
  }

  let entry = !forceRefresh ? inflightDownloads.get(cacheKey) : null;
  if (!entry) {
    const sharedAbort = typeof AbortController === 'function' ? new AbortController() : null;
    entry = {
      key: cacheKey,
      subscribers: 0,
      progressListeners: new Set(),
      lastLoaded: 0,
      lastTotal: Number(knownSize) || 0,
      abortCtrl: sharedAbort,
      promise: null,
    };
    entry.promise = (async () => {
      try {
        const { bytes, mime } = await streamUrlToBytes(fetchUrl, {
          fetchImpl,
          headers,
          signal: sharedAbort?.signal,
          knownSize,
          onProgress: (loaded, total) => {
            entry.lastLoaded = loaded;
            entry.lastTotal = total;
            for (const fn of entry.progressListeners) {
              try { fn(loaded, total); } catch { }
            }
          },
        });
        // Wrap in Blob BEFORE returning bytes so pdf.js worker transfer cannot detach the cached Blob copy.
        const blob = new Blob([bytes], { type: mime });
        storeCachedFileBlob(cacheKey, blob, mime);
        return { blob, mime, bytes };
      } finally {
        if (inflightDownloads.get(cacheKey) === entry) {
          inflightDownloads.delete(cacheKey);
        }
      }
    })();
    inflightDownloads.set(cacheKey, entry);
  }

  entry.subscribers += 1;
  if (typeof onProgress === 'function') {
    entry.progressListeners.add(onProgress);
    if (entry.lastLoaded > 0 || entry.lastTotal > 0) {
      try { onProgress(entry.lastLoaded, entry.lastTotal); } catch { }
    }
  }

  let unsubscribed = false;
  const unsubscribe = (cancelIfLast = false) => {
    if (unsubscribed) return;
    unsubscribed = true;
    if (typeof onProgress === 'function') {
      entry.progressListeners.delete(onProgress);
    }
    entry.subscribers = Math.max(0, entry.subscribers - 1);
    if (cancelIfLast && entry.subscribers === 0 && entry.abortCtrl) {
      try { entry.abortCtrl.abort(); } catch { }
    }
  };

  try {
    const result = await new Promise((resolve, reject) => {
      const onCallerAbort = () => {
        unsubscribe(true);
        reject(makeAbortError());
      };
      if (signal) {
        if (signal.aborted) {
          onCallerAbort();
          return;
        }
        signal.addEventListener('abort', onCallerAbort, { once: true });
      }
      entry.promise.then(
        val => {
          if (signal) signal.removeEventListener('abort', onCallerAbort);
          unsubscribe(false);
          resolve(val);
        },
        err => {
          if (signal) signal.removeEventListener('abort', onCallerAbort);
          unsubscribe(false);
          reject(err);
        },
      );
    });

    if (wantBytes) {
      // Return a fresh Uint8Array view from the Blob if another caller could transfer/detach `result.bytes.buffer`
      const safeBytes = result.bytes && result.bytes.byteLength > 0
        ? new Uint8Array(result.bytes)
        : new Uint8Array(await result.blob.arrayBuffer());
      return { blob: result.blob, mime: result.mime, bytes: safeBytes, fromCache: false };
    }
    return { blob: result.blob, mime: result.mime, bytes: null, fromCache: false };
  } finally {
    unsubscribe(false);
  }
}

/**
 * Silently populate the shared Blob cache from the browser's own HTTP cache (`cache: 'force-cache'`)
 * right after an original lossless `<img>` finishes loading — 0 network requests!
 */
export async function warmCachedFileBlobFromBrowserCache(rawUrl, { fetchImpl = null } = {}) {
  const key = buildFileBlobCacheKey(rawUrl);
  if (!key || getCachedFileBlob(key) || inflightDownloads.has(key)) return null;
  const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fn) return null;
  // Skip in Node/unit tests where there is no real browser origin / HTTP cache
  if (!fetchImpl && (typeof window === 'undefined' || !window?.location?.origin || !/^https?:/i.test(window.location.origin))) {
    return null;
  }
  try {
    const resp = await fn(buildCanonicalStreamFetchUrl(rawUrl), {
      credentials: 'same-origin',
      cache: 'force-cache',
    });
    if (!resp || !resp.ok) return null;
    const blob = await resp.blob();
    if (!blob || blob.size <= 0) return null;
    const mime = String(resp.headers?.get?.('content-type') || blob.type || '').split(';')[0].trim();
    return storeCachedFileBlob(key, blob, mime);
  } catch {
    return null;
  }
}
