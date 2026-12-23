/**
 * PocketAgents HubCore — Facade
 *
 * Modularized under ./core/:
 * - constants.js             : Shared TTLs, caps, and pairing constants
 * - device-auth.js           : Device trust, login approval, security log & signed host tokens
 * - host-enrollment.js       : Host fingerprint trust, enrollment/pairing codes & WebRTC signaling
 * - persistence-and-files.js : Disk persistence, preview blob cache & command/inflight pruning
 * - wire-compactor.js        : Wire compaction, full transcript cache & public state builder
 * - push-service.js          : Isolated WebPush + APNs channels, badge counter & push triggers
 * - session-sync.js          : Liveness tracking, approval reconciliation, read/pin sync & heartbeats
 * - commands-and-shares.js   : Shares, snapshots, host activation, command queue & migration
 * - fast-fs-tunnel.js        : Media tickets, FS/media/HLS hot caches & fast FS tunnel dispatch
 */
import { randomBytes } from 'node:crypto'
import { generateOrLoadVapidKeys } from './web-push.js'
import { sendApnsNotification } from './apns-push.js'
import { DEFAULT_SESSION_SYNC_POLICY, normalizeSessionSyncPolicy } from './shared/session-policy.js'
import { deviceAuthMethods } from './core/device-auth.js'
import { hostEnrollmentMethods } from './core/host-enrollment.js'
import { persistenceAndFileMethods } from './core/persistence-and-files.js'
import { wireCompactorMethods } from './core/wire-compactor.js'
import { pushServiceMethods } from './core/push-service.js'
import { sessionSyncMethods } from './core/session-sync.js'
import { commandsAndSharesMethods } from './core/commands-and-shares.js'
import { fastFsTunnelMethods } from './core/fast-fs-tunnel.js'
import { memberAccessMethods } from './core/member-access.js'
import { PersistentTranscriptStore } from './core/transcript-store.js'

export class HubCore {
  constructor({
    stateFile = '',
    now = () => Date.now(),
    pushFetch = globalThis.fetch,
    apnsSender = sendApnsNotification,
    apnsConfig = null,
    buildInfo = null,
    tokenSecret = '',
    deviceApprovalEnabled = false,
    persistDebounceMs = 4000,
    completionPushDebounceMs = 0,
  } = {}) {
    this.stateFile = stateFile
    this.now = now
    this.pushFetch = pushFetch
    this.apnsSender = apnsSender
    this.apnsConfig = apnsConfig
    this.buildInfo = buildInfo
    this.tokenSecret = String(tokenSecret ?? '').trim()
    this.persistDebounceMs = Math.max(0, Number(persistDebounceMs) || 0)
    this.completionPushDebounceMs = Math.max(0, Number(completionPushDebounceMs) || 0)
    this._persistTimer = null
    this.mediaSeed = randomBytes(32).toString('hex')
    this.activeHostId = ''
    this.hosts = new Map()
    this.snapshots = new Map()
    this.migrations = new Map()
    this.shares = new Map()
    this.pairingCodes = new Map()
    this.pairingFailBuckets = new Map()
    this.enrollment = null
    this.filePreviewBlobs = new Map()
    this.filePreviewHistory = new Map()
    this.signalingMailboxes = new Map()
    this.commandResultsById = new Map()
    this.approvalLedger = new Map()
    this.totalCommandsExecuted = 0
    this.vapidKeys = generateOrLoadVapidKeys()
    this.pushSubscriptions = new Map()
    this.apnsDevices = new Map()
    this.unsubscribedEndpoints = new Set()
    this.pushedApprovalCodes = new Set()
    this.pendingApprovalPushTimers = new Map()
    this.pendingCompletionPushTimers = new Map()
    this.pendingFailurePushTimers = new Map()
    this.pushedCompletionSigs = new Map()
    this.pushedFailureSigs = new Map()
    this.sessionReadState = new Map()
    this.sessionPinState = new Map()
    this.sessionSyncPolicy = normalizeSessionSyncPolicy(DEFAULT_SESSION_SYNC_POLICY)
    this.lastObservedHarnessPin = new Map()
    this.hostTaskStates = new Map()
    this.hostTaskTurnStates = new Map()
    this.lastObservedConclusionSigs = new Map()
    this.lastObservedInterruptedSigs = new Map()
    this.pushHistory = []
    this.securityEvents = []
    this.securityIpHits = new Map()
    this.securityAlertCooldowns = new Map()
    this.securityGlobalPushTimes = []
    this.mfaPushWindowByIp = new Map()
    this.revokedHostTokens = new Set()
    this.deviceApprovalEnabled = Boolean(deviceApprovalEnabled)
    this.trustedDevices = new Map()
    this.pendingDeviceLogins = new Map()
    this.members = new Map()
    this.sessionOwners = new Map()
    this.purgedMemberIds = new Set()
    this.commandOwnersById = new Map()
    this.memberSseDisconnectors = new Map()
    this.sseListeners = new Set()
    this.hostCommandListeners = new Set()
    this.hostFsListeners = new Set()
    this.hostFsAbortListeners = new Set()
    this.fullTranscriptCache = new Map()
    this.transcriptStore = new PersistentTranscriptStore({ stateFile, now })
    this.commandResultWaiters = new Map()
    this.pendingFsRequests = new Map()
    this.fsHotCache = new Map()
    this.mediaStreamCache = new Map()
    this.mediaStreamCacheBytes = 0
    this.mediaStreamCacheMaxBytes = Math.max(4, Number(process.env.HUB_MEDIA_CACHE_MB || 12)) * 1024 * 1024
    this.mediaStreamCacheMaxEntries = 60
    this.hlsSegmentCache = new Map()
    this.hlsSegmentCacheBytes = 0
    this.hlsSegmentCacheMaxBytes = Math.max(6, Number(process.env.HUB_HLS_CACHE_MB || 16)) * 1024 * 1024
    this.hlsSegmentCacheMaxEntries = 120
    this.hlsPlaylistCache = new Map()
    this.hlsPlaylistCacheMaxEntries = 80
    this.lastHostLivenessSig = new Map()
    this.serverBootId = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    this.stateSeq = 1
    this._persistInFlight = null
    this._persistQueued = false
    this._cachedFullStateFull = null
    this._cachedFullStateLite = null
    this._janitorTimer = setInterval(() => {
      try {
        this.runMemoryJanitor()
      } catch {
        // ignore janitor error
      }
    }, 60_000)
    this._janitorTimer.unref?.()
  }

  runMemoryJanitor(now = this.now()) {
    // 1. Expire old commandResultsById (>10 min; transcript-heavy results >2 min)
    for (const [cmdId, entry] of this.commandResultsById.entries()) {
      const age = now - Number(entry?._cachedAt || entry?.at || 0)
      const ttl = Array.isArray(entry?.transcript) ? 2 * 60_000 : 10 * 60_000
      if (age > ttl) this.commandResultsById.delete(cmdId)
    }
    // 2. Cap & expire fullTranscriptCache (>30 min or >30 entries)
    for (const [k, entry] of this.fullTranscriptCache.entries()) {
      if (!entry || now - Number(entry.cachedAt || entry.at || 0) > 30 * 60_000) {
        this.fullTranscriptCache.delete(k)
      }
    }
    while (this.fullTranscriptCache.size > 30) {
      const oldest = this.fullTranscriptCache.keys().next().value
      if (!oldest) break
      this.fullTranscriptCache.delete(oldest)
    }
    // 3. Expire stale filePreviewHistory (>30 min) and cap to 40 entries
    for (const [k, entry] of this.filePreviewHistory.entries()) {
      if (!entry || now - Number(entry.at || 0) > 30 * 60_000) {
        this.filePreviewHistory.delete(k)
      }
    }
    while (this.filePreviewHistory.size > 40) {
      const oldest = this.filePreviewHistory.keys().next().value
      if (!oldest) break
      this.filePreviewHistory.delete(oldest)
    }
    // 4. Expire stale fsHotCache / mediaStreamCache / hlsSegmentCache entries
    for (const [k, entry] of this.fsHotCache.entries()) {
      if (!entry || now - Number(entry.cachedAt || entry.at || 0) > 10 * 60_000) {
        this.fsHotCache.delete(k)
      }
    }
    for (const [k, entry] of this.mediaStreamCache.entries()) {
      if (!entry || (entry.expiresAt && now > entry.expiresAt)) {
        this.mediaStreamCacheBytes = Math.max(0, this.mediaStreamCacheBytes - (Number(entry?.bytes) || 0))
        this.mediaStreamCache.delete(k)
      }
    }
    for (const [k, entry] of this.hlsSegmentCache.entries()) {
      if (!entry || (entry.expiresAt && now > entry.expiresAt)) {
        this.hlsSegmentCacheBytes = Math.max(0, this.hlsSegmentCacheBytes - (Number(entry?.bytes) || 0))
        this.hlsSegmentCache.delete(k)
      }
    }
    // 5. Bound unsubscribedEndpoints & migrations
    while (this.unsubscribedEndpoints.size > 500) {
      const oldest = this.unsubscribedEndpoints.values().next().value
      if (!oldest) break
      this.unsubscribedEndpoints.delete(oldest)
    }
    while (this.migrations.size > 30) {
      const oldest = this.migrations.keys().next().value
      if (!oldest) break
      this.migrations.delete(oldest)
    }
    try {
      this.nativeRelay?.runWatchdog?.(now)
    } catch {
      // ignore relay watchdog error
    }
  }

  onStateChange(listener, { isMember = false } = {}) {
    if (isMember) {
      if (!this.memberSseListeners) this.memberSseListeners = new Set()
      this.memberSseListeners.add(listener)
      return () => this.memberSseListeners.delete(listener)
    }
    this.sseListeners.add(listener)
    return () => this.sseListeners.delete(listener)
  }

  onHostCommand(listener) {
    this.hostCommandListeners.add(listener)
    return () => this.hostCommandListeners.delete(listener)
  }

  onHostFsRequest(listener) {
    this.hostFsListeners.add(listener)
    return () => this.hostFsListeners.delete(listener)
  }

  onHostFsAbort(listener) {
    this.hostFsAbortListeners.add(listener)
    return () => this.hostFsAbortListeners.delete(listener)
  }

  emitHostFsRequest(hostId, fsReq) {
    if (this.hostFsListeners.size === 0) return
    for (const listener of this.hostFsListeners) {
      try {
        listener(hostId, fsReq)
      } catch {
        // ignore listener error
      }
    }
  }

  emitHostFsAbort(hostId, reqId) {
    if (this.hostFsAbortListeners.size === 0) return
    for (const listener of this.hostFsAbortListeners) {
      try {
        listener(hostId, { hostId, reqId })
      } catch {
        // ignore listener error
      }
    }
  }

  emitHostCommand(hostId, pendingCommandsCount) {
    if (this.hostCommandListeners.size === 0) return
    for (const listener of this.hostCommandListeners) {
      try {
        listener(hostId, pendingCommandsCount)
      } catch {
        // ignore listener error
      }
    }
  }

  notifyCommandResultWaiters(cmdId, result) {
    const id = String(cmdId || '').trim()
    if (!id) return
    const waiters = this.commandResultWaiters.get(id)
    if (!waiters || waiters.size === 0) return
    this.commandResultWaiters.delete(id)
    for (const resolve of waiters) {
      try {
        resolve(result)
      } catch {
        // ignore waiter error
      }
    }
  }

  waitForCommandResult(cmdId, timeoutMs = 10_000, { signal = null } = {}) {
    const id = String(cmdId || '').trim()
    if (!id) return Promise.resolve(null)
    const existing = this.getCommandResult(id)
    if (existing) return Promise.resolve(existing)
    const wait = Math.min(15_000, Math.max(0, Number(timeoutMs) || 0))
    if (wait <= 0 || signal?.aborted) return Promise.resolve(null)
    return new Promise(resolve => {
      let done = false
      const onAbort = () => finish(null)
      const finish = val => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (signal) signal.removeEventListener('abort', onAbort)
        const set = this.commandResultWaiters.get(id)
        if (set) {
          set.delete(finish)
          if (set.size === 0) this.commandResultWaiters.delete(id)
        }
        resolve(val || this.getCommandResult(id) || null)
      }
      const timer = setTimeout(() => finish(null), wait)
      timer.unref?.()
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      let set = this.commandResultWaiters.get(id)
      if (!set) {
        set = new Set()
        this.commandResultWaiters.set(id, set)
      }
      set.add(finish)
    })
  }

  emitStateChange(event = 'state') {
    this.stateSeq += 1
    this._cachedFullStateFull = null
    this._cachedFullStateLite = null
    this._memberStateCache?.clear?.()
    const hasAdminListeners = this.sseListeners.size > 0
    const hasMemberListeners = Boolean(this.memberSseListeners && this.memberSseListeners.size > 0)
    if (!hasAdminListeners && !hasMemberListeners) return
    if (hasAdminListeners) {
      const fullState = this.getFullState()
      for (const listener of this.sseListeners) {
        try {
          listener(event, fullState)
        } catch {
          // ignore listener error
        }
      }
    }
    if (hasMemberListeners) {
      for (const listener of this.memberSseListeners) {
        try {
          listener(event, null)
        } catch {
          // ignore listener error
        }
      }
    }
  }
}

Object.assign(
  HubCore.prototype,
  deviceAuthMethods,
  hostEnrollmentMethods,
  persistenceAndFileMethods,
  wireCompactorMethods,
  pushServiceMethods,
  sessionSyncMethods,
  commandsAndSharesMethods,
  fastFsTunnelMethods,
  memberAccessMethods,
)
