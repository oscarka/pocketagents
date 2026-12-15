import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { loadTruncatedStepContents } from '../lib/antigravity/transcript-parser.js'
import { TurboController } from '../../dsh-turbo/index.js'
import { resolveApnsConfig } from '../../hub/apns-push.js'
import { buildStateDelta, captureStateDigest } from '../../hub/delta-state.js'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { applyStateDelta } from '../../hub/web/src/state/delta-merge.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

test('v1.0.4 Host Perf: loadTruncatedStepContents caches transcript_full.jsonl by mtime/size and invalidates on update', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-v104-trunc-'))
  try {
    const compactPath = join(dir, 'transcript.jsonl')
    const fullPath = join(dir, 'transcript_full.jsonl')
    const rawCompact = JSON.stringify({
      step_index: 7,
      type: 'PLANNER_RESPONSE',
      content: 'short',
      truncated_fields: ['content'],
    }) + '\n'
    await writeFile(compactPath, rawCompact, 'utf8')
    await writeFile(
      fullPath,
      JSON.stringify({ step_index: 7, type: 'PLANNER_RESPONSE', content: 'full-version-1' }) + '\n',
      'utf8',
    )

    const map1 = await loadTruncatedStepContents(compactPath, rawCompact)
    assert.equal(map1.get(7)?.content, 'full-version-1')

    const map2 = await loadTruncatedStepContents(compactPath, rawCompact)
    assert.equal(map2.get(7)?.content, 'full-version-1')

    // Update transcript_full.jsonl -> cache must immediately invalidate and return v2
    await writeFile(
      fullPath,
      JSON.stringify({ step_index: 7, type: 'PLANNER_RESPONSE', content: 'full-version-2-updated' }) + '\n',
      'utf8',
    )
    const map3 = await loadTruncatedStepContents(compactPath, rawCompact)
    assert.equal(map3.get(7)?.content, 'full-version-2-updated')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('v1.0.4 Host Perf: TurboController evicts stale agy-logs FSWatchers beyond top-6 recent conversations', async () => {
  const brainDir = await mkdtemp(join(tmpdir(), 'pa-v104-turbo-'))
  const turbo = new TurboController({
    hostId: 'test-host',
    brainDirs: [brainDir],
    maxWatchedAgyLogs: 6,
    fetchImpl: async () => ({ ok: false }),
  })
  try {
    const baseSec = Math.floor(Date.now() / 1000) - 200
    for (let i = 0; i < 8; i += 1) {
      const logsDir = join(brainDir, `conv-${i}`, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const t = baseSec + i * 10
      await utimes(logsDir, t, t)
    }
    await turbo.refreshFileWatchers()
    const agyLogWatchers1 = [...turbo.watchers.keys()].filter(k => k.endsWith('/.system_generated/logs'))
    assert.equal(agyLogWatchers1.length, 6, 'must cap active agy-logs watchers to 6 most recent conversations')

    // Add 3 brand-new newer conversations and refresh -> old watchers must be evicted & closed (still <= 6)
    for (let i = 8; i < 11; i += 1) {
      const logsDir = join(brainDir, `conv-${i}`, '.system_generated', 'logs')
      await mkdir(logsDir, { recursive: true })
      const t = baseSec + i * 10
      await utimes(logsDir, t, t)
    }
    await turbo.refreshFileWatchers()
    const agyLogWatchers2 = [...turbo.watchers.keys()].filter(k => k.endsWith('/.system_generated/logs'))
    assert.equal(agyLogWatchers2.length, 6, 'stale agy-logs watchers must be evicted when newer conversations appear')
    assert.ok(agyLogWatchers2.some(k => k.includes('conv-10')))
    assert.ok(!agyLogWatchers2.some(k => k.includes('conv-0')))
  } finally {
    turbo.stop()
    await rm(brainDir, { recursive: true, force: true })
  }
})

test('v1.0.4 Hub Perf: resolveApnsConfig memoizes .p8 key by mtime, buildStateDelta reuses nextDigest, and badge uses host.lastSeen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-v104-apns-'))
  try {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const keyPath = join(dir, 'AuthKey_TEST123456.p8')
    await writeFile(keyPath, pem, 'utf8')

    const cfg1 = resolveApnsConfig({
      keyId: 'TESTKEY123',
      teamId: 'TEAM123456',
      bundleId: 'vip.agentrun.pocketagents.shell',
      privateKeyPath: keyPath,
    })
    const cfg2 = resolveApnsConfig({
      keyId: 'TESTKEY123',
      teamId: 'TEAM123456',
      bundleId: 'vip.agentrun.pocketagents.shell',
      privateKeyPath: keyPath,
    })
    assert.equal(cfg1.configured, true)
    assert.strictEqual(cfg1, cfg2, 'identical APNs config + unchanged .p8 mtime must return memoized config object')
    assert.ok(cfg1._keyObject, 'memoized APNs config must pre-parse KeyObject')

    // Shared nextDigest in buildStateDelta produces bit-for-bit identical merge result
    let nowMs = 1_796_500_000_000
    const hub = new HubCore({ now: () => nowMs })
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: {
        tasks: [
          { id: 't-1', title: 'Task 1', status: 'running', updatedAt: nowMs, transcript: [{ role: 'user', text: 'hi' }] },
          { id: 't-2', title: 'Task 2', status: 'idle', turnState: 'conclusion', updatedAt: nowMs, transcript: [{ role: 'user', text: 'q' }, { role: 'assistant', text: 'done' }] },
        ],
        approvals: [{ code: 'AP-1', agentId: 't-1', toolName: 'run_command', reason: 'test' }],
      },
    })
    hub.sessionReadState.set('t-2', { unread: true, at: nowMs })
    // Badge count must recognize online host via `host.lastSeen` (fixing legacy `lastSeenAt` bug where unreadCount was stuck at 0)
    assert.equal(hub.computeActionableBadgeCount(1), 2, '1 approval + 1 unread on online host = 2')
    nowMs += 10 * 60_000
    assert.equal(hub.computeActionableBadgeCount(0), 1, 'offline host unread excluded from badge (min floor 1)')
    nowMs -= 10 * 60_000

    const st1 = hub.getFullState()
    const d1 = captureStateDigest(st1)
    nowMs += 1500
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: {
        tasks: [{ id: 't-1', title: 'Task 1', status: 'running', updatedAt: nowMs, transcript: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'working' }] }],
        approvals: [{ code: 'AP-1', agentId: 't-1', toolName: 'run_command', reason: 'test' }],
      },
    })
    const st2 = hub.getFullState()
    const sharedNextDigest = captureStateDigest(st2)
    const { hasChanges, delta, nextDigest } = buildStateDelta(d1, st2, { granularTasks: true, nextDigest: sharedNextDigest })
    assert.equal(hasChanges, true)
    assert.strictEqual(nextDigest, sharedNextDigest)
    const merged = applyStateDelta(st1, delta)
    assert.equal(merged.ok, true)
    assert.deepStrictEqual(merged.state, st2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('v1.0.4 Hub Perf: externalized snapshot/share blobs, memory janitor TTL sweeps, and /api/state + /sw.js 304 ETag', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-v104-hub-'))
  try {
    let nowMs = 1_796_600_000_000
    const stateFile = join(dir, 'dsh-hub-state.json')
    const hub = new HubCore({ stateFile, now: () => nowMs })
    await hub.init()

    const bigPayload = 'S'.repeat(60_000)
    const snap = hub.addSnapshot({
      meta: { fromHost: 'mac-air' },
      dataBase64: bigPayload,
    })
    const share = hub.createShare({
      hostId: 'mac-air',
      title: 'Encrypted Replay',
      ivBase64: 'AAAAAAAAAAAAAAA=',
      ciphertextBase64: 'C'.repeat(40_000),
    })
    await hub.flushPersist()

    // Persisted dsh-hub-state.json must NOT inline the 60KB/40KB blobs (stored externally under blobs/)
    const persistedRaw = await readFile(stateFile, 'utf8')
    assert.ok(persistedRaw.length < 20_000, `Expected slim stateFile < 20KB with externalized blobs, got ${persistedRaw.length}B`)
    assert.equal(hub.getSnapshot(snap.id)?.dataBase64, bigPayload)
    assert.equal(hub.getShare(share.id)?.ciphertextBase64, 'C'.repeat(40_000))
    const blobStat = await stat(join(dir, 'blobs', 'shares', `${share.id}.bin`))
    assert.ok(blobStat.size >= 40_000)

    // Deleting share unlinks external blob cleanly
    assert.equal(hub.deleteShare(share.id).ok, true)
    await assert.rejects(() => stat(join(dir, 'blobs', 'shares', `${share.id}.bin`)))

    // Memory janitor expires stale commandResultsById, fullTranscriptCache, filePreviewHistory, fsHotCache
    hub.commandResultsById.set('old-tr', { _cachedAt: nowMs - 5 * 60_000, transcript: [{ role: 'user', text: 'x' }] })
    hub.commandResultsById.set('fresh-cmd', { _cachedAt: nowMs - 30_000, ok: true })
    hub.fullTranscriptCache.set('mac-air:old', { at: nowMs - 40 * 60_000, transcript: [] })
    hub.filePreviewHistory.set('mac-air:old', { at: nowMs - 40 * 60_000, content: 'x' })
    hub.fsHotCache.set('mac-air:old', { cachedAt: nowMs - 15 * 60_000, buffer: Buffer.from('x') })
    hub.runMemoryJanitor(nowMs)
    assert.equal(hub.commandResultsById.has('old-tr'), false)
    assert.equal(hub.commandResultsById.has('fresh-cmd'), true)
    assert.equal(hub.fullTranscriptCache.has('mac-air:old'), false)
    assert.equal(hub.filePreviewHistory.has('mac-air:old'), false)
    assert.equal(hub.fsHotCache.has('mac-air:old'), false)

    // HTTP ETag / 304 Not Modified on /api/state and /sw.js
    const token = 'test-v104-etag-token-secret-1234'
    const { fetchAdapter } = createHubServer({ hub, token, requireToken: true })
    const stRes1 = await fetchAdapter('http://localhost/api/state', {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(stRes1.status, 200)
    const etag = stRes1.headers.get('etag')
    assert.ok(etag, '/api/state must emit ETag header')

    const stRes304 = await fetchAdapter('http://localhost/api/state', {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag },
    })
    assert.equal(stRes304.status, 304, 'unchanged /api/state with matching If-None-Match must return 304')

    const swRes1 = await fetchAdapter('http://localhost/sw.js')
    assert.equal(swRes1.status, 200)
    const swEtag = swRes1.headers.get('etag')
    assert.ok(swEtag, '/sw.js must emit ETag header')
    const swRes304 = await fetchAdapter('http://localhost/sw.js', {
      headers: { 'if-none-match': swEtag },
    })
    assert.equal(swRes304.status, 304, 'unchanged /sw.js with matching If-None-Match must return 304')
    await hub.flushPersist()
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })
  }
})

test('v1.0.4 Web Perf: i18n ASCII fast-exit/cache, minified entry bundle size budget, and lazy code-split chunks', async () => {
  // 1. i18n ASCII fast-exit and cached Zh->En translation
  assert.equal(translateZhStringToEn('Already pure English 12345'), 'Already pure English 12345')
  assert.equal(translateZhStringToEn('边走边听'), 'Walk Mode')
  assert.equal(translateZhStringToEn('边走边听'), 'Walk Mode')
  assert.equal(translateZhStringToEn('3 分钟前'), '3m ago')
  assert.equal(translateZhStringToEn('3 分钟前'), '3m ago')

  // 2. vite.config.js enforces production minification
  const viteCfg = await readFile(join(process.cwd(), 'vite.config.js'), 'utf8')
  assert.match(viteCfg, /minify:\s*true/)
  assert.match(viteCfg, /cssMinify:\s*true/)

  // 3. Built entry bundle meets strict size budget (down from 1,861 kB raw / 474 kB gz) and splits lazy chunks
  const assetsDir = join(process.cwd(), 'hub/public/assets')
  const files = await readdir(assetsDir)
  const indexJs = files.find(f => f.startsWith('index-') && f.endsWith('.js'))
  const indexCss = files.find(f => f.startsWith('index-') && f.endsWith('.css'))
  assert.ok(indexJs, 'expected minified index-*.js entry chunk')
  assert.ok(indexCss, 'expected minified index-*.css entry stylesheet')

  const jsBuf = await readFile(join(assetsDir, indexJs))
  const jsGzBytes = gzipSync(jsBuf).length
  const cssBuf = await readFile(join(assetsDir, indexCss))
  assert.ok(jsBuf.length < 1_050_000, `Expected minified index.js < 1,050 KB, got ${(jsBuf.length / 1024).toFixed(1)} KB`)
  assert.ok(jsGzBytes < 340_000, `Expected gzipped index.js < 340 KB, got ${(jsGzBytes / 1024).toFixed(1)} KB`)
  assert.ok(cssBuf.length < 250_000, `Expected minified index.css < 250 KB, got ${(cssBuf.length / 1024).toFixed(1)} KB`)

  assert.ok(files.some(f => f.includes('VoiceCopilotSheets') && f.endsWith('.js')), 'VoiceCopilotSheets must be code-split into a lazy chunk')
  assert.ok(files.some(f => f.includes('VoiceProviderSheet') && f.endsWith('.js')), 'VoiceProviderSheet must be code-split into a lazy chunk')
  assert.ok(files.some(f => f.includes('demo-sandbox') && f.endsWith('.js')), 'demo-sandbox must be code-split into a lazy chunk')
})
