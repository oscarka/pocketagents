import { execFile } from 'node:child_process'
import { accessSync, constants, watch } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_NATIVE_BIN = join(__dirname, 'bin', 'dsh-turbo-native')

/**
 * Check if the pre-compiled Rust native accelerator binary is available and executable.
 */
export function getTurboNativeBinaryPath(customBinPath = DEFAULT_NATIVE_BIN) {
  if (process.platform !== 'darwin') return ''
  try {
    accessSync(customBinPath, constants.X_OK)
    return customBinPath
  } catch {
    return ''
  }
}

/**
 * Check or prompt for macOS Accessibility permission (`AXIsProcessTrusted`) using the Rust native binary.
 */
export async function checkAccessibilityPermission({
  prompt = false,
  execImpl = execFileAsync,
  nativeBin = getTurboNativeBinaryPath(),
} = {}) {
  if (process.platform !== 'darwin') {
    return { ok: true, trusted: true, engine: 'non-macos' }
  }
  if (nativeBin) {
    try {
      const subcmd = prompt ? 'prompt-ax' : 'check-ax'
      const { stdout } = await execImpl(nativeBin, [subcmd], { timeout: 3000 })
      const parsed = JSON.parse(String(stdout || '{}').trim())
      if (typeof parsed.trusted === 'boolean') {
        return {
          ok: true,
          trusted: parsed.trusted,
          prompted: Boolean(parsed.prompted),
          engine: parsed.engine || 'rust-native',
        }
      }
    } catch {
      // fallback below
    }
  }

  // Fallback via osascript System Events check
  try {
    await execImpl(
      'osascript',
      ['-e', 'tell application "System Events" to get name of first process whose frontmost is true'],
      { timeout: 3000 },
    )
    return { ok: true, trusted: true, engine: 'osascript-fallback' }
  } catch {
    if (prompt) {
      try {
        await execImpl(
          'open',
          ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'],
          { timeout: 3000 },
        )
      } catch {}
    }
    return { ok: true, trusted: false, prompted: Boolean(prompt), engine: 'osascript-fallback' }
  }
}

/**
 * Inject keystrokes into Antigravity IDE using the Rust CoreGraphics (`CGEventPost`) accelerator (<1ms).
 */
export async function sendNativeKeystroke(
  action,
  { execImpl = execFileAsync, nativeBin = getTurboNativeBinaryPath() } = {},
) {
  if (!nativeBin || process.platform !== 'darwin') {
    return { ok: false, reason: 'NATIVE_BIN_UNAVAILABLE' }
  }
  try {
    const { stdout } = await execImpl(nativeBin, ['send-key', action], { timeout: 3000 })
    const parsed = JSON.parse(String(stdout || '{}').trim())
    return {
      ok: Boolean(parsed.ok),
      engine: 'rust-native',
      action,
    }
  } catch (err) {
    return {
      ok: false,
      engine: 'rust-native',
      error: err?.message || String(err),
    }
  }
}

const fastScanCache = new Map()
const activeWatchedBrainDirs = new Map()
const activeWatchedConvLogs = new Map()

export function invalidateFastScanCache() {
  fastScanCache.clear()
}

export function isConversationLogsWatched(brainDirs = [], convId = '') {
  const cleanId = String(convId || '').trim()
  if (!cleanId) return false
  for (const d of brainDirs || []) {
    if (!d) continue
    const logsPath = join(resolve(d), cleanId, '.system_generated', 'logs')
    if ((activeWatchedConvLogs.get(logsPath) || 0) > 0) return true
  }
  return false
}

/**
 * Sub-millisecond directory scan using the Rust native accelerator (with short 2.5s cache
 * strictly when every requested directory is actively FSEvents-watched by TurboController
 * and no active priority conversation is outside the watched logs set).
 */
export async function fastScanBrainDirs(
  brainDirs = [],
  { execImpl = execFileAsync, nativeBin = getTurboNativeBinaryPath(), maxItems, bypassCache = false } = {},
) {
  const validDirs = (brainDirs || []).filter(Boolean).map(d => resolve(d))
  if (!nativeBin || validDirs.length === 0 || process.platform !== 'darwin') {
    return null
  }
  const canUseWatchedCache =
    !bypassCache
    && execImpl === execFileAsync
    && validDirs.every(d => (activeWatchedBrainDirs.get(d) || 0) > 0)
  const cacheKey = `${validDirs.join('|')}#${maxItems || ''}`
  if (canUseWatchedCache) {
    const cached = fastScanCache.get(cacheKey)
    if (cached && Date.now() - cached.at < 2500) {
      return cached.result
    }
  }
  try {
    const cliArgs = Number.isFinite(Number(maxItems)) && Number(maxItems) > 0
      ? ['fast-scan', '--max', String(Math.min(2000, Math.floor(Number(maxItems)))), ...validDirs]
      : ['fast-scan', ...validDirs]
    const { stdout } = await execImpl(nativeBin, cliArgs, {
      timeout: 2500,
      maxBuffer: 4 * 1024 * 1024,
    })
    const parsed = JSON.parse(String(stdout || '{}').trim())
    if (parsed?.ok && Array.isArray(parsed.items)) {
      if (canUseWatchedCache) {
        fastScanCache.set(cacheKey, { result: parsed, at: Date.now() })
        while (fastScanCache.size > 8) {
          const oldest = fastScanCache.keys().next().value
          if (!oldest) break
          fastScanCache.delete(oldest)
        }
      }
      return parsed
    }
  } catch {
    // fallback to Node fs
  }
  return null
}

/**
 * Real-Time Event-Driven Controller (FSEvents File Watcher + Bidirectional Hub SSE Stream).
 * Eliminates the 2-10s polling lag by waking up HubAgent immediately (<150ms) when:
 * 1. Antigravity IDE or DSH writes to `transcript.jsonl` / session logs on disk (`fs-watch`)
 * 2. The mobile Web UI dispatches an approval or prompt command to Cloud Run Hub (`hub-sse`)
 */
export class TurboController {
  constructor({
    hostId = '',
    brainDirs = [],
    dshHome = '',
    claudeHome = '',
    hubUrl = '',
    hubToken = '',
    onTriggerSync = () => {},
    onFsRequest = null,
    onFsAbort = null,
    getPriorityConvIds = null,
    isExcludedConvId = null,
    maxWatchedAgyLogs = 16,
    fetchImpl = globalThis.fetch,
    execImpl = execFileAsync,
    debounceMs = 120,
  } = {}) {
    this.hostId = hostId
    this.brainDirs = brainDirs
    this.dshHome = dshHome
    this.claudeHome = claudeHome
    this.hubUrl = String(hubUrl || '').replace(/\/+$/, '')
    this.hubToken = hubToken
    this.onTriggerSync = onTriggerSync
    this.onFsRequest = onFsRequest
    this.onFsAbort = onFsAbort
    this.getPriorityConvIds = typeof getPriorityConvIds === 'function' ? getPriorityConvIds : null
    this.isExcludedConvId = typeof isExcludedConvId === 'function' ? isExcludedConvId : null
    this.maxWatchedAgyLogs = Math.max(1, Number(maxWatchedAgyLogs) || 16)
    this.fetch = fetchImpl
    this.execImpl = execImpl
    this.debounceMs = debounceMs

    this.nativeBin = getTurboNativeBinaryPath()
    this.watchers = new Map()
    this._watchedBrainDirSet = new Set()
    this._watchedConvLogsSet = new Set()
    this.debounceTimer = null
    this.refreshWatchTimer = null
    this.sseAbort = null
    this.sseReconnectTimer = null
    this.sseConnected = false
    this.axTrusted = true
    this.lastAxCheckAt = 0
    this.lastTriggerReason = 'init'
    this.lastTriggerAt = Date.now()
    this.disposed = false
  }

  async start() {
    if (this.disposed) return
    await this.refreshAccessibilityState(false)
    await this.refreshFileWatchers()
    this.refreshWatchTimer = setInterval(() => {
      void this.refreshFileWatchers()
      void this.refreshAccessibilityState(false)
    }, 15_000)
    this.refreshWatchTimer.unref?.()
    this.connectHubSse()
  }

  stop() {
    this.disposed = true
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.refreshWatchTimer) {
      clearInterval(this.refreshWatchTimer)
      this.refreshWatchTimer = null
    }
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer)
      this.sseReconnectTimer = null
    }
    if (this.sseAbort) {
      try {
        this.sseAbort.abort()
      } catch {}
      this.sseAbort = null
    }
    this.sseConnected = false
    for (const w of this.watchers.values()) {
      try {
        w.close()
      } catch {}
    }
    this.watchers.clear()
    for (const dirPath of this._watchedBrainDirSet) {
      const nextCount = (activeWatchedBrainDirs.get(dirPath) || 1) - 1
      if (nextCount <= 0) activeWatchedBrainDirs.delete(dirPath)
      else activeWatchedBrainDirs.set(dirPath, nextCount)
    }
    this._watchedBrainDirSet.clear()
    for (const logsPath of this._watchedConvLogsSet) {
      const nextCount = (activeWatchedConvLogs.get(logsPath) || 1) - 1
      if (nextCount <= 0) activeWatchedConvLogs.delete(logsPath)
      else activeWatchedConvLogs.set(logsPath, nextCount)
    }
    this._watchedConvLogsSet.clear()
    invalidateFastScanCache()
  }

  async refreshAccessibilityState(prompt = false) {
    const now = Date.now()
    const axTtlMs = this.axTrusted ? 5 * 60_000 : 30_000
    if (!prompt && this.lastAxCheckAt > 0 && now - this.lastAxCheckAt < axTtlMs) {
      return this.axTrusted
    }
    this.lastAxCheckAt = now
    const res = await checkAccessibilityPermission({
      prompt,
      execImpl: this.execImpl,
      nativeBin: this.nativeBin,
    })
    this.axTrusted = Boolean(res.trusted)
    return this.axTrusted
  }

  triggerSync(reason = 'event') {
    if (this.disposed) return
    if (String(reason).startsWith('fs:agy')) {
      invalidateFastScanCache()
    }
    this.lastTriggerReason = reason
    this.lastTriggerAt = Date.now()
    if (this.debounceTimer) return
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (!this.disposed) {
        this.onTriggerSync(reason)
      }
    }, this.debounceMs)
    this.debounceTimer.unref?.()
  }

  watchDirOnce(dirPath, label = 'dir', { recursive = false, filenameFilter = null } = {}) {
    if (!dirPath || this.watchers.has(dirPath) || this.disposed) return
    try {
      const watchOpts = recursive ? { persistent: false, recursive: true } : { persistent: false }
      const onWatchEvent = (_eventType, filename) => {
        if (!filename) {
          if (typeof filenameFilter !== 'function') this.triggerSync(`fs:${label}`)
          return
        }
        const fname = String(filename)
        if (fname.endsWith('.lock') || fname.startsWith('.')) return
        if (typeof filenameFilter === 'function' && !filenameFilter(fname)) return
        this.triggerSync(`fs:${label}`)
      }
      let watcher
      try {
        watcher = watch(dirPath, watchOpts, onWatchEvent)
      } catch {
        if (!recursive) return
        watcher = watch(dirPath, { persistent: false }, onWatchEvent)
      }
      watcher.on('error', () => {
        try {
          watcher.close()
        } catch {}
        this.watchers.delete(dirPath)
        if (this._watchedBrainDirSet.delete(dirPath)) {
          const nextCount = (activeWatchedBrainDirs.get(dirPath) || 1) - 1
          if (nextCount <= 0) activeWatchedBrainDirs.delete(dirPath)
          else activeWatchedBrainDirs.set(dirPath, nextCount)
        }
        if (this._watchedConvLogsSet.delete(dirPath)) {
          const nextCount = (activeWatchedConvLogs.get(dirPath) || 1) - 1
          if (nextCount <= 0) activeWatchedConvLogs.delete(dirPath)
          else activeWatchedConvLogs.set(dirPath, nextCount)
        }
      })
      this.watchers.set(dirPath, watcher)
      if (label === 'agy-brain' && !this._watchedBrainDirSet.has(dirPath)) {
        this._watchedBrainDirSet.add(dirPath)
        activeWatchedBrainDirs.set(dirPath, (activeWatchedBrainDirs.get(dirPath) || 0) + 1)
      }
      if (String(label).startsWith('agy-logs:') && !this._watchedConvLogsSet.has(dirPath)) {
        this._watchedConvLogsSet.add(dirPath)
        activeWatchedConvLogs.set(dirPath, (activeWatchedConvLogs.get(dirPath) || 0) + 1)
      }
    } catch {
      // directory may not exist yet
    }
  }

  ensureConvLogsWatched(convId) {
    const cleanId = String(convId || '').trim()
    if (!cleanId || this.disposed) return false
    let added = false
    for (const brainDir of this.brainDirs || []) {
      if (!brainDir) continue
      const logsDir = join(resolve(brainDir), cleanId, '.system_generated', 'logs')
      if (this.watchers.has(logsDir)) return true
      try {
        this.watchDirOnce(logsDir, `agy-logs:${cleanId.slice(0, 12)}`)
        if (this.watchers.has(logsDir)) added = true
      } catch {
        // ignore missing dir
      }
    }
    return added
  }

  async refreshFileWatchers() {
    if (this.disposed) return
    if (this.dshHome) {
      const resolvedDsh = resolve(this.dshHome)
      this.watchDirOnce(resolvedDsh, 'dsh-ipc', {
        filenameFilter: fname => {
          const base = String(fname || '').split(/[/\\]/).pop() || ''
          return base === 'pending-interactions.json' || base.startsWith('pending-interactions.json.')
        },
      })
      this.watchDirOnce(join(resolvedDsh, 'sessions'), 'dsh-sessions', {
        recursive: true,
      })
      this.watchDirOnce(join(resolvedDsh, 'storages'), 'dsh-storages')
    }
    if (this.claudeHome) {
      this.watchDirOnce(join(resolve(this.claudeHome), '.dsh-remote-approvals'), 'claude-approvals')
    }
    for (const brainDir of this.brainDirs || []) {
      if (!brainDir) continue
      const resolvedBrain = resolve(brainDir)
      this.watchDirOnce(resolvedBrain, 'agy-brain')
      this.watchDirOnce(join(dirname(resolvedBrain), 'annotations'), 'agy-annotations')
      try {
        const priorityIds = new Set(
          (this.getPriorityConvIds ? (this.getPriorityConvIds() || []) : [])
            .map(id => String(id || '').trim())
            .filter(Boolean),
        )
        const entries = await readdir(resolvedBrain, { withFileTypes: true })
        const subDirsWithMtime = []
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'tempmediaStorage') continue
          const isPriority = priorityIds.has(entry.name)
          if (!isPriority && this.isExcludedConvId && this.isExcludedConvId(entry.name)) continue
          const logsDir = join(resolvedBrain, entry.name, '.system_generated', 'logs')
          try {
            // Rank by actual transcript file mtime (on macOS APFS, appending to an existing
            // transcript.jsonl does NOT update its parent logs/ directory mtime, which previously
            // evicted long-running active main conversations from FSEvents watching!).
            let activityMtimeMs = 0
            for (const fname of ['transcript.jsonl', 'transcript_full.jsonl']) {
              try {
                const fst = await stat(join(logsDir, fname))
                if (fst.isFile() && fst.mtimeMs > activityMtimeMs) {
                  activityMtimeMs = fst.mtimeMs
                }
              } catch {}
            }
            if (activityMtimeMs <= 0) {
              const st = await stat(logsDir)
              if (!st.isDirectory()) continue
              activityMtimeMs = st.mtimeMs
            }
            subDirsWithMtime.push({
              convId: entry.name,
              logsDir,
              mtimeMs: activityMtimeMs,
              priority: isPriority,
            })
          } catch {}
        }
        subDirsWithMtime.sort((a, b) => (Number(b.priority) - Number(a.priority)) || (b.mtimeMs - a.mtimeMs))
        const desiredLogsDirs = new Set(subDirsWithMtime.slice(0, this.maxWatchedAgyLogs).map(item => item.logsDir))
        // Evict & close stale `agy-logs` FSWatchers so long-running daemons never leak file descriptors
        // Normalize separators so eviction works identically on Windows (`\`) and macOS/Linux (`/`).
        const normBrainPrefix = `${resolvedBrain.replace(/\\/g, '/').replace(/\/+$/, '')}/`
        for (const [watchedPath, watcher] of this.watchers.entries()) {
          const normWatched = String(watchedPath || '').replace(/\\/g, '/')
          if (
            normWatched.startsWith(normBrainPrefix)
            && normWatched.endsWith('/.system_generated/logs')
            && !desiredLogsDirs.has(watchedPath)
          ) {
            try { watcher.close() } catch {}
            this.watchers.delete(watchedPath)
            if (this._watchedConvLogsSet.delete(watchedPath)) {
              const nextCount = (activeWatchedConvLogs.get(watchedPath) || 1) - 1
              if (nextCount <= 0) activeWatchedConvLogs.delete(watchedPath)
              else activeWatchedConvLogs.set(watchedPath, nextCount)
            }
          }
        }
        for (const logsDir of desiredLogsDirs) {
          this.watchDirOnce(logsDir, `agy-logs:${logsDir.slice(-12)}`)
        }
      } catch {}
    }
  }

  connectHubSse() {
    if (this.disposed || !this.hubUrl || typeof this.fetch !== 'function') return
    // Only connect SSE to real HTTP(S) servers (skip unit-test mock fetch adapters that return one-shot JSON)
    if (this.fetch !== globalThis.fetch) return

    if (this.sseAbort) {
      try {
        this.sseAbort.abort()
      } catch {}
    }
    const abortController = new AbortController()
    this.sseAbort = abortController
    const qp = new URLSearchParams({ mode: 'host', hostId: this.hostId || '' })
    const url = `${this.hubUrl}/api/events?${qp.toString()}`

    ;(async () => {
      let sseWatchdog = null
      const armSseWatchdog = (ms, reason) => {
        if (sseWatchdog) clearTimeout(sseWatchdog)
        sseWatchdog = setTimeout(() => {
          try {
            abortController.abort(new Error(reason))
          } catch {}
        }, ms)
        sseWatchdog.unref?.()
      }
      try {
        armSseWatchdog(15_000, 'host SSE connect timeout')
        const res = await this.fetch(url, {
          method: 'GET',
          headers: this.hubToken
            ? {
                authorization: `Bearer ${this.hubToken}`,
                'x-hub-token': this.hubToken,
                accept: 'text/event-stream',
              }
            : { accept: 'text/event-stream' },
          signal: abortController.signal,
        })
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`)
        }
        this.sseConnected = true
        let rotatedGracefully = false
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        while (!this.disposed && !rotatedGracefully) {
          // Hub emits `event: ping` every 20s; 55s of silence indicates a half-open socket after a proxy/Wi-Fi switch
          armSseWatchdog(55_000, 'host SSE idle read timeout')
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const parts = buf.split('\n\n')
          buf = parts.pop() || ''
          for (const chunk of parts) {
            if (!chunk.includes('data:')) continue
            const lines = chunk.split('\n')
            const eventLine = lines.find(l => l.startsWith('event:'))
            const eventName = eventLine ? eventLine.slice(6).trim() : 'message'
            if (eventName === 'rotate') {
              rotatedGracefully = true
              break
            }
            const dataLine = lines.find(l => l.startsWith('data:'))
            if (!dataLine) continue
            try {
              const payload = JSON.parse(dataLine.slice(5).trim())
              if (eventName === 'fs_req') {
                if (!payload.hostId || payload.hostId === this.hostId) {
                  void this.onFsRequest?.(payload)
                }
                continue
              }
              if (eventName === 'fs_abort') {
                if (!payload.hostId || payload.hostId === this.hostId) {
                  this.onFsAbort?.(payload)
                }
                continue
              }
              const myHost = (payload.hosts || []).find(h => h.hostId === this.hostId)
              if (myHost && Number(myHost.pendingCommandsCount) > 0) {
                this.triggerSync('hub-sse-cmd')
              }
            } catch {}
          }
        }
        this._lastSseRotated = rotatedGracefully
      } catch {
        // Reconnect on disconnect
        this._lastSseRotated = false
      } finally {
        if (sseWatchdog) {
          clearTimeout(sseWatchdog)
          sseWatchdog = null
        }
        this.sseConnected = false
        if (!this.disposed) {
          const delayMs = this._lastSseRotated ? 150 : 3000
          this._lastSseRotated = false
          this.sseReconnectTimer = setTimeout(() => this.connectHubSse(), delayMs)
          this.sseReconnectTimer.unref?.()
        }
      }
    })()
  }

  getTelemetry() {
    const hasRust = Boolean(this.nativeBin)
    return {
      enabled: true,
      version: '2.0.0',
      engine: hasRust ? 'rust-native' : 'node-fsevents',
      engineLabel: hasRust ? '🦀 Rust 原生极速引擎 + 实时流' : '⚡ FSEvents 实时事件流',
      accessibilityGranted: this.axTrusted,
      sseConnected: this.sseConnected,
      watcherActive: this.watchers.size > 0,
      watchedDirsCount: this.watchers.size,
      lastTriggerReason: this.lastTriggerReason,
      lastTriggerAt: this.lastTriggerAt,
    }
  }
}

