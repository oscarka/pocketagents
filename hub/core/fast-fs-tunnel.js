import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

function hashScopeCwd(rawCwd = '') {
  const norm = normalizeScopePath(rawCwd)
  if (!norm) return ''
  return createHash('sha256').update(norm).digest('base64url').slice(0, 22)
}

function normalizeScopePath(rawPath = '') {
  const s = String(rawPath ?? '').replace(/\\/g, '/').trim()
  if (!s) return ''
  const isAbs = s.startsWith('/')
  const parts = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') return null // reject traversal attempts outright
    parts.push(seg)
  }
  return (isAbs ? '/' : '') + parts.join('/')
}

export function extractParentDirPrefix(rawPath = '') {
  const norm = normalizeScopePath(rawPath)
  if (!norm) return ''
  const idx = norm.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return norm.slice(0, idx)
}

export const fastFsTunnelMethods = {
  issueMediaTicket(now = this.now()) {
    const bucketMs = 15 * 60_000
    const exp = Math.ceil((now + 45 * 60_000) / bucketMs) * bucketMs
    const sig = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`mt1.${exp}`)
      .digest('base64url')
    return `mt1.${exp}.${sig}`
  },

  /**
   * Issue a short-lived, host + directory-prefix scoped read-only media ticket (`mt2`)
   * specifically for sandboxed HTML previews so a leaked iframe ticket can NEVER read
   * files outside the previewed HTML file's directory or on any other host.
   */
  issueScopedMediaTicket({ hostId = '', pathPrefix = '', cwd = '', ttlMs = 15 * 60_000, now = this.now() } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost) return ''
    const normPrefix = normalizeScopePath(pathPrefix)
    if (normPrefix === null) return ''
    const normCwd = normalizeScopePath(cwd)
    if (normCwd === null) return ''
    const safeTtl = Math.max(60_000, Math.min(30 * 60_000, Number(ttlMs) || 15 * 60_000))
    const exp = Math.floor(now + safeTtl)
    const hostB64 = Buffer.from(cleanHost, 'utf8').toString('base64url')
    const prefixB64 = Buffer.from(normPrefix, 'utf8').toString('base64url')
    const cwdHash = hashScopeCwd(normCwd)
    const payload = cwdHash
      ? `mt2.${exp}.${hostB64}.${prefixB64}.${cwdHash}`
      : `mt2.${exp}.${hostB64}.${prefixB64}`
    const sig = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(payload)
      .digest('base64url')
    return `${payload}.${sig}`
  },

  verifyMediaTicket(ticket, now = this.now(), scope = null) {
    const raw = String(ticket ?? '').trim()
    if (raw.startsWith('mt2.')) {
      const parts = raw.split('.')
      if (parts.length !== 5 && parts.length !== 6) return false
      const exp = Number(parts[1])
      const hostB64 = parts[2]
      const prefixB64 = parts[3]
      const cwdHash = parts.length === 6 ? parts[4] : ''
      const sig = parts.length === 6 ? parts[5] : parts[4]
      if (!Number.isFinite(exp) || exp <= now || exp - now > 60 * 60_000 || !hostB64 || !sig) return false
      const payload = cwdHash
        ? `mt2.${parts[1]}.${hostB64}.${prefixB64}.${cwdHash}`
        : `mt2.${parts[1]}.${hostB64}.${prefixB64}`
      const expected = createHmac('sha256', this.getPrimaryMediaTicketKey())
        .update(payload)
        .digest('base64url')
      const a = Buffer.from(sig, 'utf8')
      const b = Buffer.from(expected, 'utf8')
      if (a.length !== b.length || !timingSafeEqual(a, b)) return false
      // Scoped tickets ALWAYS require a matching hostId + path within pathPrefix + matching bound cwd
      const reqHost = String(scope?.hostId ?? '').trim()
      if (!reqHost) return false
      let ticketHost = ''
      let ticketPrefix = ''
      try {
        ticketHost = Buffer.from(hostB64, 'base64url').toString('utf8')
        ticketPrefix = prefixB64 ? Buffer.from(prefixB64, 'base64url').toString('utf8') : ''
      } catch {
        return false
      }
      if (!ticketHost || ticketHost !== reqHost) return false
      const reqCwdNorm = normalizeScopePath(scope?.cwd ?? '')
      if (reqCwdNorm === null) return false
      const actualCwdHash = hashScopeCwd(reqCwdNorm)
      if (cwdHash) {
        const ca = Buffer.from(actualCwdHash, 'utf8')
        const cb = Buffer.from(cwdHash, 'utf8')
        if (ca.length !== cb.length || !timingSafeEqual(ca, cb)) return false
      } else if (actualCwdHash) {
        // Ticket issued without cwd MUST NOT be replayed with a caller-supplied cwd
        return false
      }
      const normReqPath = normalizeScopePath(scope?.path ?? '')
      if (normReqPath === null || !normReqPath) return false
      if (!ticketPrefix) {
        // Workspace root relative preview: allow ONLY clean relative paths under workspace root
        // (reject leading `/`, `~`, `file:`, or Windows drive prefixes like `C:`)
        return !/^(?:\/|~|file:|[a-z]:)/i.test(normReqPath)
      }
      if (ticketPrefix === '/') {
        return normReqPath.startsWith('/')
      }
      return normReqPath === ticketPrefix || normReqPath.startsWith(`${ticketPrefix}/`)
    }
    if (raw.startsWith('mt3.') || raw.startsWith('mt4.')) {
      return Boolean(this.resolveMemberFromMediaTicket?.(raw, now, scope))
    }
    if (!raw.startsWith('mt1.')) return false
    const parts = raw.split('.')
    if (parts.length !== 3) return false
    const exp = Number(parts[1])
    const sig = parts[2]
    if (!Number.isFinite(exp) || exp <= now || exp - now > 4 * 60 * 60_000 || !sig) return false
    const expected = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`mt1.${exp}`)
      .digest('base64url')
    const a = Buffer.from(sig, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  },

  storeFsHotCache(hostId, relPath, value, ttlMs = 10 * 60_000, ownerMemberId = '', cwd = '') {
    const cleanHost = String(hostId ?? '').trim()
    const cleanPath = String(relPath ?? '').trim()
    const cleanOwner = String(ownerMemberId ?? '').trim()
    const isAbs = cleanPath.startsWith('/') || /^[A-Za-z]:[/\\]/.test(cleanPath)
    const cleanCwd = isAbs ? '' : (normalizeScopePath(cwd) || '')
    if (!cleanHost || !cleanPath || !value) return
    const cwdPart = cleanCwd ? `::c:${cleanCwd}` : ''
    const key = cleanOwner
      ? `${cleanHost}::m:${cleanOwner}${cwdPart}::${cleanPath}`
      : `${cleanHost}${cwdPart}::${cleanPath}`
    this.fsHotCache.delete(key)
    this.fsHotCache.set(key, {
      value,
      expiresAt: this.now() + ttlMs,
    })
    while (this.fsHotCache.size > 80) {
      const oldestKey = this.fsHotCache.keys().next().value
      this.fsHotCache.delete(oldestKey)
    }
  },

  getFsHotCache(hostId, relPath, ownerMemberId = '', cwd = '') {
    const cleanHost = String(hostId ?? '').trim()
    const cleanPath = String(relPath ?? '').trim()
    const cleanOwner = String(ownerMemberId ?? '').trim()
    const isAbs = cleanPath.startsWith('/') || /^[A-Za-z]:[/\\]/.test(cleanPath)
    const cleanCwd = isAbs ? '' : (normalizeScopePath(cwd) || '')
    if (!cleanHost || !cleanPath) return null
    const cwdPart = cleanCwd ? `::c:${cleanCwd}` : ''
    const key = cleanOwner
      ? `${cleanHost}::m:${cleanOwner}${cwdPart}::${cleanPath}`
      : `${cleanHost}${cwdPart}::${cleanPath}`
    const hit = this.fsHotCache.get(key)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.fsHotCache.delete(key)
      return null
    }
    this.fsHotCache.delete(key)
    this.fsHotCache.set(key, hit)
    return hit.value
  },

  buildMediaStreamCacheKey(hostId, { cwd = '', path = '', thumb = false, raw = false, ownerMemberId = '', scopedTicket = false } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanCwd = String(cwd ?? '').trim().replace(/\/+$/, '')
    const cleanPath = String(path ?? '').trim()
    const cleanOwner = String(ownerMemberId ?? '').trim()
    if (!cleanHost || !cleanPath) return ''
    const variant = raw ? 'raw' : thumb ? 'th' : 'orig'
    const scopePart = cleanOwner ? `m:${cleanOwner}::` : ''
    const ticketPart = scopedTicket ? 'sc::' : ''
    return `${cleanHost}::${scopePart}${ticketPart}${cleanCwd}::${cleanPath}::${variant}`
  },

  storeMediaStreamCache(key, entry, ttlMs = 90_000, maxItemBytes = 2 * 1024 * 1024) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !entry || !Buffer.isBuffer(entry.buffer)) return
    const byteLen = entry.buffer.length
    const capBytes = Math.max(1, Number(maxItemBytes) || 2 * 1024 * 1024)
    if (byteLen === 0 || byteLen > capBytes) return
    const existing = this.mediaStreamCache.get(cleanKey)
    if (existing) {
      this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - existing.buffer.length)
      this.mediaStreamCache.delete(cleanKey)
    }
    this.mediaStreamCache.set(cleanKey, {
      buffer: entry.buffer,
      mime: String(entry.mime || 'application/octet-stream'),
      rawMime: String(entry.rawMime || entry.mime || 'application/octet-stream'),
      isSvg: Boolean(entry.isSvg),
      relPath: String(entry.relPath || ''),
      etag: String(entry.etag || ''),
      name: String(entry.name || ''),
      variant: String(entry.variant || ''),
      isThumb: Boolean(entry.isThumb),
      origSize: Number(entry.origSize) || 0,
      expiresAt: this.now() + ttlMs,
    })
    this.mediaStreamCacheBytes += byteLen
    while (
      this.mediaStreamCache.size > this.mediaStreamCacheMaxEntries ||
      this.mediaStreamCacheBytes > this.mediaStreamCacheMaxBytes
    ) {
      const oldestKey = this.mediaStreamCache.keys().next().value
      if (!oldestKey) break
      const oldest = this.mediaStreamCache.get(oldestKey)
      this.mediaStreamCache.delete(oldestKey)
      if (oldest) {
        this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - oldest.buffer.length)
      }
    }
  },

  getMediaStreamCache(key) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey) return null
    const hit = this.mediaStreamCache.get(cleanKey)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.mediaStreamCache.delete(cleanKey)
      this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - hit.buffer.length)
      return null
    }
    this.mediaStreamCache.delete(cleanKey)
    this.mediaStreamCache.set(cleanKey, hit)
    return hit
  },

  buildHlsMasterPlaylist({
    hostId,
    path: reqPath,
    cwd = '',
    agentId = '',
    mediaTicket = '',
    token = '',
    startQuality = '480p',
  } = {}) {
    const buildVariantUrl = extraParams => {
      const qp = new URLSearchParams({
        path: String(reqPath || ''),
        ...(cwd ? { cwd: String(cwd) } : {}),
        ...(agentId ? { agentId: String(agentId) } : {}),
        ...extraParams,
        ...(mediaTicket ? { mt: String(mediaTicket) } : token ? { token: String(token) } : {}),
      }).toString()
      return `/api/hosts/${encodeURIComponent(String(hostId || ''))}/fs/hls/index.m3u8?${qp}`
    }
    // Strictly RFC 8216 / Apple AVPlayer compliant variant declarations:
    // - No non-standard attributes on #EXT-X-STREAM-INF (NAME is only valid on #EXT-X-MEDIA)
    // - Include standard H.264 Main + AAC-LC CODECS; omit hardcoded landscape RESOLUTION so
    //   vertical 9:16 and 360p/480p clips never mismatch declared dimensions on iOS AVPlayer.
    const variants = {
      '480p': {
        inf: '#EXT-X-STREAM-INF:BANDWIDTH=600000,AVERAGE-BANDWIDTH=450000,CODECS="avc1.4d401f,mp4a.40.2"',
        url: buildVariantUrl({ q: '480p' }),
      },
      '720p': {
        inf: '#EXT-X-STREAM-INF:BANDWIDTH=1400000,AVERAGE-BANDWIDTH=1050000,CODECS="avc1.4d401f,mp4a.40.2"',
        url: buildVariantUrl({ q: '720p' }),
      },
      raw: {
        inf: '#EXT-X-STREAM-INF:BANDWIDTH=3200000,AVERAGE-BANDWIDTH=2400000,CODECS="avc1.4d401f,mp4a.40.2"',
        url: buildVariantUrl({ raw: '1' }),
      },
    }
    const start = String(startQuality || '').trim().toLowerCase()
    const order =
      start === '720p'
        ? ['720p', '480p', 'raw']
        : start === 'raw'
          ? ['raw', '720p', '480p']
          : ['480p', '720p', 'raw']
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS']
    for (const key of order) {
      lines.push(variants[key].inf)
      lines.push(variants[key].url)
    }
    return `${lines.join('\n')}\n`
  },

  buildHlsPlaylistCacheKey(hostId, { cwd = '', path = '', raw = false, quality = '', ownerMemberId = '' } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanPath = String(path ?? '').trim()
    if (!cleanHost || !cleanPath) return ''
    const cleanCwd = String(cwd ?? '').trim().replace(/\/+$/, '')
    const cleanQ = raw ? 'raw' : (String(quality || '').trim().toLowerCase() || 'std')
    const scopePart = ownerMemberId ? `m:${String(ownerMemberId).trim()}::` : ''
    return `${cleanHost}::${scopePart}${cleanCwd}::${cleanPath}::${cleanQ}`
  },

  storeHlsPlaylistCache(key, entry, ttlMs = 60_000) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !entry || !entry.m3u8) return
    if (!this.hlsPlaylistCache) {
      this.hlsPlaylistCache = new Map()
    }
    this.hlsPlaylistCache.delete(cleanKey)
    this.hlsPlaylistCache.set(cleanKey, {
      m3u8: String(entry.m3u8),
      sessionHash: String(entry.sessionHash || ''),
      mode: String(entry.mode || ''),
      expiresAt: this.now() + ttlMs,
    })
    const maxEntries = Number(this.hlsPlaylistCacheMaxEntries) || 80
    while (this.hlsPlaylistCache.size > maxEntries) {
      const oldestKey = this.hlsPlaylistCache.keys().next().value
      if (!oldestKey) break
      this.hlsPlaylistCache.delete(oldestKey)
    }
  },

  getHlsPlaylistCache(key) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !this.hlsPlaylistCache) return null
    const hit = this.hlsPlaylistCache.get(cleanKey)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.hlsPlaylistCache.delete(cleanKey)
      return null
    }
    this.hlsPlaylistCache.delete(cleanKey)
    this.hlsPlaylistCache.set(cleanKey, hit)
    return hit
  },

  buildHlsSegmentCacheKey(hostId, { sessionHash = '', cwd = '', path = '', raw = false, quality = '', segment = '', ownerMemberId = '' } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const cleanSeg = String(segment ?? '').trim()
    const cleanHash = String(sessionHash ?? '').trim()
    const cleanPath = String(path ?? '').trim()
    if (!cleanHost || !cleanSeg) return ''
    const scopePart = ownerMemberId ? `m:${String(ownerMemberId).trim()}::` : ''
    if (cleanHash) {
      return `${cleanHost}::${scopePart}h:${cleanHash}::${cleanSeg}`
    }
    if (!cleanPath) return ''
    const cleanCwd = String(cwd ?? '').trim().replace(/\/+$/, '')
    const cleanQ = raw ? 'raw' : (String(quality || '').trim().toLowerCase() || 'std')
    return `${cleanHost}::${scopePart}${cleanCwd}::${cleanPath}::${cleanQ}::${cleanSeg}`
  },

  storeHlsSegmentCache(key, entry, ttlMs = 10 * 60_000) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey || !entry || !Buffer.isBuffer(entry.buffer)) return
    const byteLen = entry.buffer.length
    if (byteLen === 0 || byteLen > 3.5 * 1024 * 1024) return
    const existing = this.hlsSegmentCache.get(cleanKey)
    if (existing) {
      this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - existing.buffer.length)
      this.hlsSegmentCache.delete(cleanKey)
    }
    this.hlsSegmentCache.set(cleanKey, {
      buffer: entry.buffer,
      variant: String(entry.variant || ''),
      expiresAt: this.now() + ttlMs,
    })
    this.hlsSegmentCacheBytes += byteLen
    while (
      this.hlsSegmentCache.size > this.hlsSegmentCacheMaxEntries ||
      this.hlsSegmentCacheBytes > this.hlsSegmentCacheMaxBytes
    ) {
      const oldestKey = this.hlsSegmentCache.keys().next().value
      if (!oldestKey) break
      const oldest = this.hlsSegmentCache.get(oldestKey)
      this.hlsSegmentCache.delete(oldestKey)
      if (oldest) {
        this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - oldest.buffer.length)
      }
    }
  },

  getHlsSegmentCache(key) {
    const cleanKey = String(key ?? '').trim()
    if (!cleanKey) return null
    const hit = this.hlsSegmentCache.get(cleanKey)
    if (!hit) return null
    if (this.now() > hit.expiresAt) {
      this.hlsSegmentCache.delete(cleanKey)
      this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - hit.buffer.length)
      return null
    }
    this.hlsSegmentCache.delete(cleanKey)
    this.hlsSegmentCache.set(cleanKey, hit)
    return hit
  },

  drainPendingFsRequests(hostId) {
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost || this.pendingFsRequests.size === 0) return []
    const now = this.now()
    const out = []
    for (const [reqId, entry] of this.pendingFsRequests.entries()) {
      if (now > entry.expiresAt) {
        clearTimeout(entry.timer)
        this.pendingFsRequests.delete(reqId)
        entry.resolve({ ok: false, status: 504, meta: { ok: false, status: 504, error: 'FS request expired' }, buffer: null })
        continue
      }
      if (entry.hostId === cleanHost && !entry.dispatchedViaHb) {
        entry.dispatchedViaHb = true
        out.push(entry.fsReq)
      }
    }
    return out
  },

  dispatchFastFsRequest(hostId, reqSpec = {}, { timeoutMs = 12_000, signal = null } = {}) {
    const cleanHost = String(hostId ?? '').trim()
    const host = this.hosts.get(cleanHost)
    if (!cleanHost || !host) {
      return Promise.resolve({
        ok: false,
        status: 404,
        meta: { ok: false, status: 404, error: `Unknown host: ${cleanHost}` },
        buffer: null,
      })
    }
    if (host.trust?.status === 'revoked' || host.trust?.status === 'pending_approval') {
      return Promise.resolve({
        ok: false,
        status: 403,
        meta: { ok: false, status: 403, error: `Host access blocked: ${cleanHost}` },
        buffer: null,
      })
    }
    if (this.pendingFsRequests.size >= 32) {
      return Promise.resolve({
        ok: false,
        status: 429,
        meta: { ok: false, status: 429, error: 'Too many concurrent file tunnel requests' },
        buffer: null,
      })
    }
    if (!this.isOnline(host)) {
      return Promise.resolve({
        ok: false,
        status: 503,
        meta: { ok: false, status: 503, error: `Host offline: ${cleanHost}` },
        buffer: null,
      })
    }
    if (signal?.aborted) {
      return Promise.resolve({
        ok: false,
        status: 499,
        meta: { ok: false, status: 499, error: 'Client closed connection' },
        buffer: null,
      })
    }
    const now = this.now()
    const reqId = `fsr-${randomBytes(8).toString('hex')}`
    const fsReq = {
      reqId,
      hostId: cleanHost,
      op: String(reqSpec.op || 'read'),
      path: String(reqSpec.path || ''),
      cwd: String(reqSpec.cwd || ''),
      agentId: String(reqSpec.agentId || ''),
      rangeHeader: String(reqSpec.rangeHeader || ''),
      ifNoneMatch: String(reqSpec.ifNoneMatch || ''),
      thumb: Boolean(reqSpec.thumb),
      transcode: Boolean(reqSpec.transcode),
      fastPreview: Boolean(reqSpec.fastPreview),
      download: Boolean(reqSpec.download),
      raw: Boolean(reqSpec.raw),
      ...(reqSpec.quality ? { quality: String(reqSpec.quality) } : {}),
      ...(reqSpec.segment ? { segment: String(reqSpec.segment) } : {}),
      ...(reqSpec.sdp ? { sdp: String(reqSpec.sdp) } : {}),
      ...(reqSpec.ownerMemberId ? { ownerMemberId: String(reqSpec.ownerMemberId).trim() } : {}),
      ...(reqSpec.memberSlug ? { memberSlug: String(reqSpec.memberSlug).trim() } : {}),
      ...(reqSpec.scopedTicket ? { scopedTicket: true } : {}),
      createdAt: now,
    }
    return new Promise(resolve => {
      let settled = false
      let onAbort = null
      const finish = (payload, { notifyHostAbort = false } = {}) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (signal && onAbort) {
          try {
            signal.removeEventListener('abort', onAbort)
          } catch { }
        }
        const hadPending = this.pendingFsRequests.delete(reqId)
        if (notifyHostAbort && hadPending) {
          this.emitHostFsAbort(cleanHost, reqId)
        }
        resolve(payload)
      }
      const timer = setTimeout(() => {
        finish(
          {
            ok: false,
            status: 504,
            meta: { ok: false, status: 504, error: `等待电脑端响应文件流超时（${Math.round(timeoutMs / 1000)}s）` },
            buffer: null,
          },
          { notifyHostAbort: true },
        )
      }, timeoutMs)
      timer.unref?.()
      if (signal && typeof signal.addEventListener === 'function') {
        onAbort = () => {
          finish(
            {
              ok: false,
              status: 499,
              meta: { ok: false, status: 499, error: 'Client closed connection' },
              buffer: null,
            },
            { notifyHostAbort: true },
          )
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.pendingFsRequests.set(reqId, {
        reqId,
        hostId: cleanHost,
        fsReq,
        createdAt: now,
        expiresAt: now + timeoutMs,
        dispatchedViaHb: false,
        timer,
        resolve: finish,
      })
      this.emitHostFsRequest(cleanHost, fsReq)
    })
  },

  fulfillFastFsRequest(reqId, meta = {}, buffer = null, stream = null) {
    const cleanId = String(reqId ?? '').trim()
    const entry = this.pendingFsRequests.get(cleanId)
    if (!entry) {
      return { ok: false, status: 404, error: 'Unknown or expired fs request' }
    }
    const claimedHostId = String(meta?.hostId ?? '').trim()
    if (claimedHostId && entry.hostId && claimedHostId !== entry.hostId) {
      return { ok: false, status: 403, error: 'Host mismatch for fs tunnel request' }
    }
    clearTimeout(entry.timer)
    this.pendingFsRequests.delete(cleanId)
    let onStreamDone = null
    let streamDone = null
    const hasStream = Boolean(stream && (typeof stream.pipe === 'function' || Symbol.asyncIterator in stream))
    if (hasStream) {
      // Guard against unhandled 'error' events on raw HTTP streams before/after pipeline attaches
      if (typeof stream.on === 'function') {
        stream.on('error', () => { })
      }
      streamDone = new Promise(resolveDone => {
        let settled = false
        onStreamDone = () => {
          if (settled) return
          settled = true
          resolveDone()
        }
      })
      if (typeof stream.once === 'function') {
        stream.once('error', () => onStreamDone?.())
        stream.once('aborted', () => onStreamDone?.())
      }
    }
    entry.resolve({
      ok: meta?.ok !== false,
      status: Number(meta?.status) || (meta?.ok === false ? 400 : 200),
      meta: meta || {},
      buffer: Buffer.isBuffer(buffer) ? buffer : null,
      stream: hasStream ? stream : null,
      onStreamDone,
    })
    return { ok: true, reqId: cleanId, hostId: entry.hostId, streamDone, onStreamDone }
  },
}
