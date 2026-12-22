import test from 'node:test'
import assert from 'node:assert/strict'

import { HubCore } from '../../hub/hub-core.js'
import { deviceAuthMethods } from '../../hub/core/device-auth.js'
import { hostEnrollmentMethods } from '../../hub/core/host-enrollment.js'
import { persistenceAndFileMethods } from '../../hub/core/persistence-and-files.js'
import { wireCompactorMethods } from '../../hub/core/wire-compactor.js'
import { pushServiceMethods } from '../../hub/core/push-service.js'
import { sessionSyncMethods } from '../../hub/core/session-sync.js'
import { commandsAndSharesMethods } from '../../hub/core/commands-and-shares.js'
import { fastFsTunnelMethods } from '../../hub/core/fast-fs-tunnel.js'

test('Wave 8 device-auth & host-enrollment: signed host tokens, trusted devices & pairing exchange', () => {
  let nowMs = 1_700_000_000_000
  const hub = new HubCore({ tokenSecret: 'wave8-secret-token', now: () => nowMs })

  const signed = hub.issueSignedHostToken('mac-studio')
  assert.ok(signed.startsWith('hst_'))
  assert.equal(hub.verifySignedHostToken('mac-studio', signed), true)
  assert.equal(hub.verifySignedHostToken('other-host', signed), false)

  const dev = hub.registerTrustedDevice({ deviceId: 'ios-1', name: 'iPhone 16 Pro' })
  assert.ok(dev.deviceToken)
  assert.equal(hub.verifyTrustedDeviceToken(dev.deviceToken)?.id, 'ios-1')
  assert.equal(hub.revokeTrustedDevice('ios-1').ok, true)
  assert.equal(hub.verifyTrustedDeviceToken(dev.deviceToken), null)

  const pair = hub.createPairingCode({ hostId: 'mac-studio' })
  assert.ok(pair.code)
  const exchanged = hub.exchangePairingCode(pair.code, { clientKey: '127.0.0.1' })
  assert.equal(exchanged.ok, true)
  assert.equal(exchanged.hostId, 'mac-studio')
  assert.equal(hub.exchangePairingCode(pair.code, { clientKey: '127.0.0.1' }).ok, false)
})

test('Wave 8 session-sync, wire-compactor & commands-and-shares: heartbeat, pin/read sync, shares & queue', () => {
  let nowMs = 1_700_000_000_000
  const hub = new HubCore({ tokenSecret: 'wave8-secret-token', now: () => nowMs })

  const hb = hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:c1',
          harness: 'antigravity-ide',
          title: 'Wave 8 Session',
          status: 'idle',
          pinned: true,
          hasLiveSummary: true,
          updatedAt: nowMs,
          transcript: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'world' }],
          customMetaField: 'kept-through-wire',
        },
      ],
    },
  })
  assert.equal(hb.ok, true)
  assert.equal(hub.isOnline(hub.hosts.get('mac-air')), true)

  const readRes = hub.markSessionRead({ sessionId: 'agy-ide:c1', at: nowMs + 100 })
  assert.equal(readRes.ok, true)
  const pinRes = hub.setSessionPinned({ sessionId: 'agy-ide:c1', hostId: 'mac-air', pinned: true })
  assert.equal(pinRes.ok, true)

  const full = hub.getFullState()
  assert.equal(full.hosts.length, 1)
  assert.equal(full.hosts[0].bridgeState.tasks[0].customMetaField, 'kept-through-wire')

  const share = hub.createShare({
    title: 'Report',
    ivBase64: 'YWJjZGVmZ2hpamts',
    ciphertextBase64: 'ZW5jcnlwdGVkLWRhdGE=',
    ttlMs: 60_000,
  })
  assert.ok(share.id)
  assert.equal(hub.getShare(share.id)?.title, 'Report')
  assert.equal(hub.deleteShare(share.id).ok, true)

  const queued = hub.queueCommand('mac-air', { type: 'prompt', agentId: 'agy-ide:c1', text: 'ping' })
  assert.equal(queued.ok, true)
  assert.ok(queued.command?.id)
})

test('Wave 8 fast-fs-tunnel & push-service: media tickets, FS/HLS hot caches & isolated push registries', async () => {
  let nowMs = 1_700_000_000_000
  const hub = new HubCore({ tokenSecret: 'wave8-secret-token', now: () => nowMs })

  const ticket = hub.issueMediaTicket(nowMs)
  assert.equal(hub.verifyMediaTicket(ticket, nowMs), true)
  assert.equal(hub.verifyMediaTicket(ticket, nowMs + 5 * 60 * 60_000), false)

  hub.storeFsHotCache('mac-air', '/tmp/a.txt', { ok: true, data: 'cached' }, 60_000)
  assert.equal(hub.getFsHotCache('mac-air', '/tmp/a.txt')?.data, 'cached')

  const hlsKey = hub.buildHlsSegmentCacheKey('mac-air', { path: '/tmp/a.mp4', segment: 'seg_00000.ts' })
  hub.storeHlsSegmentCache(hlsKey, { buffer: Buffer.from('ts-data'), contentType: 'video/mp2t' }, 60_000)
  assert.equal(hub.getHlsSegmentCache(hlsKey)?.buffer?.toString(), 'ts-data')

  const subRes = hub.addPushSubscription({
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-1',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    },
    deviceName: 'iPhone',
  })
  assert.equal(subRes.ok, true)
  assert.equal(hub.listPushSubscriptions().length, 1)

  const apnsRes = hub.addApnsDevice({
    deviceToken: 'a'.repeat(64),
    bundleId: 'com.pocketagents.app',
  })
  assert.equal(apnsRes.ok, true)
  assert.equal(hub.listApnsDevices().length, 1)
})

test('Wave 8 HubCore prototype surface preserves every domain module method', () => {
  const allModules = [
    deviceAuthMethods,
    hostEnrollmentMethods,
    persistenceAndFileMethods,
    wireCompactorMethods,
    pushServiceMethods,
    sessionSyncMethods,
    commandsAndSharesMethods,
    fastFsTunnelMethods,
  ]
  for (const mod of allModules) {
    for (const key of Object.keys(mod)) {
      assert.equal(typeof HubCore.prototype[key], 'function', `Missing HubCore.prototype.${key}`)
    }
  }
})
