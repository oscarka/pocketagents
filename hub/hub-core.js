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
import { deviceAuthMethods } from './core/device-auth.js'
import { hostEnrollmentMethods } from './core/host-enrollment.js'
import { persistenceAndFileMethods } from './core/persistence-and-files.js'
import { wireCompactorMethods } from './core/wire-compactor.js'
import { pushServiceMethods } from './core/push-service.js'
import { sessionSyncMethods } from './core/session-sync.js'
import { commandsAndSharesMethods } from './core/commands-and-shares.js'
import { fastFsTunnelMethods } from './core/fast-fs-tunnel.js'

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
    this.pushedCompletionSigs = new Map()
    this.sessionReadState = new Map()
    this.sessionPinState = new Map()
    this.lastObservedHarnessPin = new Map()
    this.hostTaskStates = new Map()
    this.lastObservedConclusionSigs = new Map()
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
    this.sseListeners = new Set()
    this.hostCommandListeners = new Set()
    this.hostFsListeners = new Set()
    this.hostFsAbortListeners = new Set()
    this.fullTranscriptCache = new Map()
    this.pendingFsRequests = new Map()
    this.fsHotCache = new Map()
    this.mediaStreamCache = new Map()
    this.mediaStreamCacheBytes = 0
    this.mediaStreamCacheMaxBytes = 24 * 1024 * 1024
    this.mediaStreamCacheMaxEntries = 60
    this.hlsSegmentCache = new Map()
    this.hlsSegmentCacheBytes = 0
    this.hlsSegmentCacheMaxBytes = 32 * 1024 * 1024
    this.hlsSegmentCacheMaxEntries = 120
    this.hlsPlaylistCache = new Map()
    this.hlsPlaylistCacheMaxEntries = 80
    this.lastHostLivenessSig = new Map()
    this.stateSeq = 1
    this._persistInFlight = null
    this._persistQueued = false
  }

  onStateChange(listener) {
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

  emitStateChange(event = 'state') {
    this.stateSeq += 1
    if (this.sseListeners.size === 0) return
    const fullState = this.getFullState()
    for (const listener of this.sseListeners) {
      try {
        listener(event, fullState)
      } catch {
        // ignore listener error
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
)
