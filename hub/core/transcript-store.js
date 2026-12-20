import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export const TRANSCRIPT_STORE_MAX_DISK_ENTRIES = 200
export const TRANSCRIPT_STORE_MAX_DISK_BYTES = 25 * 1024 * 1024 // 25 MiB compressed cap
export const TRANSCRIPT_STORE_MAX_RAM_ENTRIES = 60

function hashSessionKey(hostId, agentId) {
  return createHash('sha1').update(`${hostId}\u0000${agentId}`).digest('hex')
}

function msgHeadSig(m) {
  if (!m || typeof m !== 'object') return ''
  const role = String(m.role || '')
  const text = typeof m.text === 'string' ? m.text.slice(0, 64) : ''
  return `${role}\u0000${text}`
}

function preferRicherStoreMsg(prevMsg, nextMsg) {
  if (!prevMsg || typeof prevMsg !== 'object') return nextMsg
  if (!nextMsg || typeof nextMsg !== 'object') return prevMsg
  const prevLen = typeof prevMsg.text === 'string' ? prevMsg.text.length : 0
  const nextLen = typeof nextMsg.text === 'string' ? nextMsg.text.length : 0
  if (prevLen > nextLen && typeof nextMsg.text === 'string' && prevMsg.text.startsWith(nextMsg.text.slice(0, 64))) {
    return { ...nextMsg, text: prevMsg.text }
  }
  return nextMsg
}

function mergeRicherTranscriptForStore(prevTr, nextTr, maxMessages = 60) {
  if (!Array.isArray(prevTr) || prevTr.length === 0) return nextTr
  if (!Array.isArray(nextTr) || nextTr.length === 0) return prevTr
  const richestByHead = new Map()
  for (const m of prevTr) {
    const sig = msgHeadSig(m)
    if (!sig) continue
    const existing = richestByHead.get(sig)
    if (!existing || String(m.text || '').length > String(existing.text || '').length) {
      richestByHead.set(sig, m)
    }
  }
  const enrichedNext = nextTr.map(m => {
    const sig = msgHeadSig(m)
    const match = sig ? richestByHead.get(sig) : null
    return match ? preferRicherStoreMsg(match, m) : m
  })
  const firstNextSig = msgHeadSig(enrichedNext[0])
  if (firstNextSig) {
    const overlapIdx = prevTr.findIndex(m => msgHeadSig(m) === firstNextSig)
    if (overlapIdx > 0) {
      const budget = Math.max(0, maxMessages - enrichedNext.length)
      if (budget > 0) {
        const prefix = prevTr.slice(Math.max(0, overlapIdx - budget), overlapIdx)
        return [...prefix, ...enrichedNext]
      }
    }
  }
  return enrichedNext
}

function computeTranscriptRichness(transcript = []) {
  if (!Array.isArray(transcript) || transcript.length === 0) {
    return { count: 0, totalTextLen: 0, lastAsstLen: 0, tailSig: '' }
  }
  let totalTextLen = 0
  let lastAsstLen = 0
  for (let i = 0; i < transcript.length; i += 1) {
    const m = transcript[i]
    if (!m || typeof m !== 'object') continue
    if (typeof m.text === 'string') {
      totalTextLen += m.text.length
      if (m.role === 'assistant') lastAsstLen = m.text.length
    }
  }
  const last = transcript[transcript.length - 1]
  const tailSig = last
    ? `${last.role || ''}:${typeof last.stepIndex === 'number' ? last.stepIndex : ''}:${String(last.text || '').length}:${String(last.text || '').slice(-32)}`
    : ''
  return { count: transcript.length, totalTextLen, lastAsstLen, tailSig }
}

/**
 * Persistent gzip-compressed per-session transcript store for Cloud Hub.
 *
 * Eliminates the 30-minute / restart RAM amnesia cliff with zero external DB packages:
 * - Hot RAM LRU (`60` entries) for 0ms reads on active/recent chats.
 * - Compressed `.json.gz` files under `<dirname(stateFile)>/transcripts/` for persistent
 *   survival across Hub restarts and long idle periods.
 * - Strictly bounded disk footprint (`200` sessions / `25 MiB` compressed) with automatic LRU prune.
 * - Write deduplication by content richness signature so unchanged heartbeats do zero disk I/O.
 */
export class PersistentTranscriptStore {
  constructor({
    stateFile = '',
    baseDir = '',
    maxRamEntries = TRANSCRIPT_STORE_MAX_RAM_ENTRIES,
    maxDiskEntries = TRANSCRIPT_STORE_MAX_DISK_ENTRIES,
    maxDiskBytes = TRANSCRIPT_STORE_MAX_DISK_BYTES,
    now = () => Date.now(),
  } = {}) {
    this.dir = baseDir || (stateFile ? join(dirname(stateFile), 'transcripts') : '')
    this.maxRamEntries = Math.max(8, Number(maxRamEntries) || TRANSCRIPT_STORE_MAX_RAM_ENTRIES)
    this.maxDiskEntries = Math.max(10, Number(maxDiskEntries) || TRANSCRIPT_STORE_MAX_DISK_ENTRIES)
    this.maxDiskBytes = Math.max(256 * 1024, Number(maxDiskBytes) || TRANSCRIPT_STORE_MAX_DISK_BYTES)
    this.now = now
    this.ramCache = new Map() // `${hostId}:${agentId}` -> entry
    this.lastWrittenSig = new Map() // key -> sig
    this.pendingWrites = new Map() // key -> Promise
    this._dirReady = false
    this._lastPruneAt = this.now()
  }

  _key(hostId, agentId) {
    return `${String(hostId || '').trim()}:${String(agentId || '').trim()}`
  }

  _filePath(hostId, agentId) {
    if (!this.dir) return ''
    return join(this.dir, `${hashSessionKey(hostId, agentId)}.json.gz`)
  }

  getSync(hostId, agentId) {
    const key = this._key(hostId, agentId)
    const entry = this.ramCache.get(key)
    if (!entry) return null
    // Refresh LRU recency
    this.ramCache.delete(key)
    this.ramCache.set(key, entry)
    return entry
  }

  async getAsync(hostId, agentId) {
    const hit = this.getSync(hostId, agentId)
    if (hit) return hit
    const filePath = this._filePath(hostId, agentId)
    if (!filePath) return null
    try {
      const gz = await readFile(filePath)
      const jsonText = (await gunzipAsync(gz)).toString('utf8')
      const parsed = JSON.parse(jsonText)
      if (!parsed || !Array.isArray(parsed.transcript) || parsed.transcript.length === 0) {
        return null
      }
      const entry = {
        at: Number(parsed.at) || this.now(),
        sessionRev: String(parsed.sessionRev || ''),
        totalCount: Number(parsed.totalCount) || parsed.transcript.length,
        transcript: parsed.transcript,
        fromDisk: true,
      }
      const key = this._key(hostId, agentId)
      this._putRam(key, entry)
      const rich = computeTranscriptRichness(entry.transcript)
      this.lastWrittenSig.set(key, `${entry.sessionRev}|${entry.totalCount}|${rich.count}|${rich.totalTextLen}|${rich.tailSig}`)
      return entry
    } catch {
      return null
    }
  }

  _putRam(key, entry) {
    if (this.ramCache.has(key)) this.ramCache.delete(key)
    this.ramCache.set(key, entry)
    while (this.ramCache.size > this.maxRamEntries) {
      const oldest = this.ramCache.keys().next().value
      if (!oldest) break
      this.ramCache.delete(oldest)
    }
  }

  /**
   * Store a session's transcript in hot RAM LRU and asynchronously persist compressed to disk.
   * Never downgrades a stored complete entry to a strictly shorter/truncated one on the same rev.
   */
  put(hostId, agentId, { transcript, sessionRev = '', totalCount = 0, at = this.now(), force = false } = {}) {
    const cleanHost = String(hostId || '').trim()
    const cleanAgent = String(agentId || '').trim()
    if (!cleanHost || !cleanAgent || !Array.isArray(transcript) || transcript.length === 0) return false
    const key = this._key(cleanHost, cleanAgent)
    const nextRev = String(sessionRev || '')
    const rawNextRich = computeTranscriptRichness(transcript)
    const nextTotalCount = Math.max(Number(totalCount) || 0, transcript.length)
    const prev = this.ramCache.get(key)
    const hadRamEntry = Boolean(prev)
    let storedTranscript = transcript
    if (!force && prev && Array.isArray(prev.transcript) && prev.transcript.length > 0) {
      const sameRev = Boolean(prev.sessionRev && nextRev && prev.sessionRev === nextRev)
      const prevRich = computeTranscriptRichness(prev.transcript)
      const revAdvanced = Boolean(
        prev.sessionRev && nextRev && prev.sessionRev !== nextRev && prevRich.tailSig !== rawNextRich.tailSig,
      )
      const tailAdvanced = Boolean(!prev.sessionRev || !nextRev) && prevRich.tailSig !== rawNextRich.tailSig && rawNextRich.count >= prevRich.count
      if (!revAdvanced && !tailAdvanced) {
        const isPartialWindow = transcript.length < nextTotalCount
        if (
          (sameRev || !nextRev || isPartialWindow) &&
          (prevRich.count > rawNextRich.count ||
            (prevRich.count === rawNextRich.count && prevRich.totalTextLen > rawNextRich.totalTextLen))
        ) {
          return false
        }
      } else {
        // Brand-new turn arrived: preserve any richer earlier turns from `prev` while advancing to the new tail!
        storedTranscript = mergeRicherTranscriptForStore(prev.transcript, transcript)
      }
    }
    const nextRich = computeTranscriptRichness(storedTranscript)
    const entry = {
      at: Number(at) || this.now(),
      sessionRev: nextRev,
      totalCount: Math.max(nextTotalCount, storedTranscript.length),
      transcript: storedTranscript,
    }
    this._putRam(key, entry)

    const sig = `${entry.sessionRev}|${entry.totalCount}|${nextRich.count}|${nextRich.totalTextLen}|${nextRich.tailSig}`
    if (!force && this.lastWrittenSig.get(key) === sig) {
      return true
    }
    this.lastWrittenSig.set(key, sig)
    if (this.lastWrittenSig.size > this.maxDiskEntries * 2) {
      const oldest = this.lastWrittenSig.keys().next().value
      if (oldest) this.lastWrittenSig.delete(oldest)
    }

    if (this.dir) {
      this._enqueueDiskWrite(key, cleanHost, cleanAgent, entry, {
        force,
        protectDeeperDisk: !force && !hadRamEntry && entry.transcript.length < entry.totalCount,
      })
    }
    return true
  }

  _enqueueDiskWrite(key, hostId, agentId, entry, { protectDeeperDisk = false } = {}) {
    const prev = this.pendingWrites.get(key) || Promise.resolve()
    const nextPromise = prev
      .catch(() => {})
      .then(async () => {
        const filePath = this._filePath(hostId, agentId)
        if (!filePath) return
        if (!this._dirReady) {
          await mkdir(this.dir, { recursive: true })
          this._dirReady = true
        }
        let diskEntry = entry
        if (protectDeeperDisk) {
          try {
            const existingGz = await readFile(filePath)
            const existingParsed = JSON.parse((await gunzipAsync(existingGz)).toString('utf8'))
            if (
              existingParsed &&
              Array.isArray(existingParsed.transcript) &&
              existingParsed.transcript.length > 0
            ) {
              const existingRev = String(existingParsed.sessionRev || '')
              const sameRev = Boolean(existingRev && entry.sessionRev && existingRev === entry.sessionRev)
              const existingRich = computeTranscriptRichness(existingParsed.transcript)
              const incomingRich = computeTranscriptRichness(entry.transcript)
              const revAdvanced = Boolean(
                existingRev && entry.sessionRev && existingRev !== entry.sessionRev && existingRich.tailSig !== incomingRich.tailSig,
              )
              if (
                !revAdvanced &&
                (existingParsed.transcript.length > entry.transcript.length ||
                  (sameRev && existingParsed.transcript.length === entry.transcript.length && existingRich.totalTextLen > incomingRich.totalTextLen))
              ) {
                // Keep the deeper/richer on-disk transcript on same rev
                this._putRam(key, {
                  at: Number(existingParsed.at) || entry.at,
                  sessionRev: existingRev,
                  totalCount: Number(existingParsed.totalCount) || existingParsed.transcript.length,
                  transcript: existingParsed.transcript,
                  fromDisk: true,
                })
                return
              }
              if (revAdvanced) {
                const mergedDiskTr = mergeRicherTranscriptForStore(existingParsed.transcript, entry.transcript)
                diskEntry = {
                  ...entry,
                  totalCount: Math.max(entry.totalCount, Number(existingParsed.totalCount) || 0, mergedDiskTr.length),
                  transcript: mergedDiskTr,
                }
                this._putRam(key, diskEntry)
              }
            }
          } catch {
            // no readable existing disk file; safe to write
          }
        }
        const payload = JSON.stringify({
          hostId,
          agentId,
          at: diskEntry.at,
          sessionRev: diskEntry.sessionRev,
          totalCount: diskEntry.totalCount,
          transcript: diskEntry.transcript,
        })
        const gz = await gzipAsync(Buffer.from(payload, 'utf8'), { level: 5 })
        const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 6)}`
        await writeFile(tmpPath, gz, { mode: 0o600 })
        await rename(tmpPath, filePath)
        const nowMs = this.now()
        if (nowMs - this._lastPruneAt >= 5 * 60_000) {
          this._lastPruneAt = nowMs
          void this.pruneDisk()
        }
      })
      .catch(() => {
        // best effort disk write
      })
      .finally(() => {
        if (this.pendingWrites.get(key) === nextPromise) {
          this.pendingWrites.delete(key)
        }
      })
    this.pendingWrites.set(key, nextPromise)
  }

  delete(hostId, agentId) {
    const cleanHost = String(hostId || '').trim()
    const cleanAgent = String(agentId || '').trim()
    if (!cleanHost || !cleanAgent) return
    const key = this._key(cleanHost, cleanAgent)
    this.ramCache.delete(key)
    this.lastWrittenSig.delete(key)
    const filePath = this._filePath(cleanHost, cleanAgent)
    if (filePath) {
      const prev = this.pendingWrites.get(key) || Promise.resolve()
      const delP = prev
        .catch(() => {})
        .then(() => unlink(filePath).catch(() => {}))
        .finally(() => {
          if (this.pendingWrites.get(key) === delP) this.pendingWrites.delete(key)
        })
      this.pendingWrites.set(key, delP)
    }
  }

  async flush() {
    if (this.pendingWrites.size === 0) return
    await Promise.allSettled([...this.pendingWrites.values()])
  }

  async pruneDisk() {
    if (!this.dir) return { removed: 0, remaining: 0, totalBytes: 0 }
    let names = []
    try {
      names = await readdir(this.dir)
    } catch {
      return { removed: 0, remaining: 0, totalBytes: 0 }
    }
    const items = []
    let totalBytes = 0
    for (const name of names) {
      if (!name.endsWith('.json.gz')) continue
      const full = join(this.dir, name)
      try {
        const st = await stat(full)
        if (!st.isFile()) continue
        totalBytes += st.size
        items.push({ full, mtimeMs: st.mtimeMs, size: st.size })
      } catch {
        // ignore vanished file
      }
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs) // newest first
    let removed = 0
    while (items.length > 0 && (items.length > this.maxDiskEntries || totalBytes > this.maxDiskBytes)) {
      const oldest = items.pop()
      if (!oldest) break
      totalBytes = Math.max(0, totalBytes - oldest.size)
      await unlink(oldest.full).catch(() => {})
      removed += 1
    }
    return { removed, remaining: items.length, totalBytes }
  }
}
