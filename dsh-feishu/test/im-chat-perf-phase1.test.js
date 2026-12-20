import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import { PersistentTranscriptStore } from '../../hub/core/transcript-store.js'
import { createLocalTranscriptStore } from '../../hub/web/src/state/local-transcript-db.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { buildCachedHubStateSnapshot } from '../../hub/web/src/state/snapshot-cache.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'

function makeMsgText(len, tag) {
  let out = `[${tag}] `
  let idx = 0
  while (out.length < len) {
    out += `seg${idx++}_${tag}_`
  }
  return out.slice(0, len)
}

/**
 * Minimal async in-memory IndexedDB mock supporting objectStore, byAccessedAt index,
 * reverse cursor traversal, put/get/delete/clear, and persistence across store instances.
 */
function createMockIndexedDB() {
  const dbs = new Map() // dbName -> Map<storeName, Map<key, record>>

  function ensureStoreMap(dbName, storeName) {
    if (!dbs.has(dbName)) dbs.set(dbName, new Map())
    const dbMap = dbs.get(dbName)
    if (!dbMap.has(storeName)) dbMap.set(storeName, new Map())
    return dbMap.get(storeName)
  }

  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null }
    queueMicrotask(() => {
      try {
        req.result = executor()
        req.onsuccess?.({ target: req })
      } catch (err) {
        req.error = err
        req.onerror?.({ target: req })
      }
    })
    return req
  }

  function makeCursorReq(storeMap, direction = 'prev', onDone = null) {
    const req = { result: null, error: null, onsuccess: null, onerror: null }
    const entries = [...storeMap.entries()].sort((a, b) => {
      const ta = Number(a[1]?.accessedAt) || 0
      const tb = Number(b[1]?.accessedAt) || 0
      return direction === 'prev' ? tb - ta : ta - tb
    })
    let idx = 0
    const emit = () => {
      queueMicrotask(() => {
        if (idx >= entries.length) {
          req.result = null
          req.onsuccess?.({ target: req })
          onDone?.()
          return
        }
        const [key, value] = entries[idx]
        idx += 1
        req.result = {
          key,
          value: structuredClone(value),
          delete: () => {
            storeMap.delete(key)
          },
          continue: () => emit(),
        }
        req.onsuccess?.({ target: req })
      })
    }
    emit()
    return req
  }

  return {
    _dbs: dbs,
    open(dbName) {
      const openReq = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
        transaction: null,
      }
      queueMicrotask(() => {
        const createdStores = dbs.has(dbName) ? dbs.get(dbName) : new Map()
        const needsUpgrade = !dbs.has(dbName)
        if (needsUpgrade) dbs.set(dbName, createdStores)

        const db = {
          objectStoreNames: {
            contains: name => createdStores.has(name),
          },
          createObjectStore: name => {
            const storeMap = ensureStoreMap(dbName, name)
            return {
              indexNames: { contains: () => false },
              createIndex: () => {},
              _map: storeMap,
            }
          },
          transaction: storeName => {
            const storeMap = ensureStoreMap(dbName, storeName)
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              _pending: 0,
              _scheduledComplete: false,
              _scheduleComplete() {
                if (this._scheduledComplete) return
                this._scheduledComplete = true
                queueMicrotask(() => {
                  queueMicrotask(() => {
                    this.oncomplete?.({ target: this })
                  })
                })
              },
              objectStore: () => ({
                indexNames: { contains: () => true },
                createIndex: () => {},
                get: key => {
                  const r = makeReq(() => {
                    const v = storeMap.get(key)
                    return v ? structuredClone(v) : undefined
                  })
                  tx._scheduleComplete()
                  return r
                },
                put: rec => {
                  const r = makeReq(() => {
                    storeMap.set(rec.key, structuredClone(rec))
                    return rec.key
                  })
                  tx._scheduleComplete()
                  return r
                },
                delete: key => {
                  const r = makeReq(() => {
                    storeMap.delete(key)
                    return undefined
                  })
                  tx._scheduleComplete()
                  return r
                },
                clear: () => {
                  const r = makeReq(() => {
                    storeMap.clear()
                    return undefined
                  })
                  tx._scheduleComplete()
                  return r
                },
                index: () => ({
                  openCursor: (_range, dir = 'prev') => makeCursorReq(storeMap, dir, () => tx._scheduleComplete()),
                }),
              }),
            }
            return tx
          },
        }
        openReq.result = db
        if (needsUpgrade) {
          openReq.onupgradeneeded?.({ target: openReq })
        }
        openReq.onsuccess?.({ target: openReq })
      })
      return openReq
    },
  }
}

test('Phase 1 Hub Store: PersistentTranscriptStore persists gzip files across restarts, protects deeper history, deletes on revert, and prunes by LRU caps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p1-store-'))
  try {
    const stateFile = join(dir, 'hub-state.json')
    let clock = 1_800_000_000_000
    const store1 = new PersistentTranscriptStore({
      stateFile,
      maxDiskEntries: 10,
      maxDiskBytes: 256 * 1024,
      now: () => clock,
    })

    const deepTranscript = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: makeMsgText(i === 19 ? 4200 : 350, `m-${i}`),
    }))
    store1.put('mac-air', 'agy-ide:deep-1', {
      transcript: deepTranscript,
      sessionRev: 'rev-20',
      totalCount: 20,
      at: clock,
      force: true,
    })
    await store1.flush()

    const files = await readdir(join(dir, 'transcripts'))
    assert.equal(files.filter(f => f.endsWith('.json.gz')).length, 1, 'must write compressed .json.gz file')

    // Simulated Hub restart: fresh PersistentTranscriptStore reading from disk
    const store2 = new PersistentTranscriptStore({
      stateFile,
      maxDiskEntries: 10,
      maxDiskBytes: 256 * 1024,
      now: () => clock,
    })
    // A partial 14-msg heartbeat arriving before disk load must NOT overwrite the 20-msg disk file
    const partial14 = deepTranscript.slice(-14)
    store2.put('mac-air', 'agy-ide:deep-1', {
      transcript: partial14,
      sessionRev: 'rev-21',
      totalCount: 21,
      at: clock + 1000,
    })
    await store2.flush()

    const loaded = await store2.getAsync('mac-air', 'agy-ide:deep-1')
    assert.ok(loaded)
    assert.equal(loaded.transcript.length, 20, 'protectDeeperDisk must preserve 20-msg disk history over partial 14-msg heartbeat')
    assert.equal(loaded.transcript[19].text.length, 4200)

    // Delete removes both RAM & disk file
    store2.delete('mac-air', 'agy-ide:deep-1')
    await store2.flush()
    const afterDel = await store2.getAsync('mac-air', 'agy-ide:deep-1')
    assert.equal(afterDel, null)

    // Disk LRU cap eviction (maxDiskEntries = 10 -> write 14 entries -> prune must leave 10 newest)
    const txDir = join(dir, 'transcripts')
    for (let i = 0; i < 14; i += 1) {
      clock += 1000
      store2.put('mac-air', `sess-${i}`, {
        transcript: [{ role: 'assistant', text: makeMsgText(600, `s-${i}`) }],
        sessionRev: `r-${i}`,
        totalCount: 1,
        at: clock,
        force: true,
      })
    }
    await store2.flush()
    // Ensure distinct deterministic mtimes on filesystem for older vs newer files
    const createdFiles = (await readdir(txDir)).filter(f => f.endsWith('.json.gz'))
    assert.equal(createdFiles.length, 14)
    for (let i = 0; i < createdFiles.length; i += 1) {
      const sec = Math.floor(clock / 1000) - (14 - i) * 10
      await utimes(join(txDir, createdFiles[i]), sec, sec)
    }
    const pruneRes = await store2.pruneDisk()
    assert.equal(pruneRes.removed, 4, 'pruneDisk must evict 4 oldest files beyond maxDiskEntries=10')
    assert.equal(pruneRes.remaining, 10)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Phase 1 Hub API: /transcript survives janitor & restart, returns unchanged:true on matching rev, and /api/commands/:id?waitMs= wakes immediately', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-im-p1-hub-'))
  const stateFile = join(dir, 'hub-state.json')
  let clock = 1_800_100_000_000
  const token = 'test-im-p1-token-abcdef123456'

  const fullReply = makeMsgText(5200, 'PERSISTED-FULL-REPLY')
  const coldStub = fullReply.slice(0, 500)

  const hub1 = new HubCore({ stateFile, now: () => clock, persistDebounceMs: 0 })
  hub1.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: {
      tasks: [
        {
          id: 'agy-ide:cold-42',
          title: 'Cold Chat 42',
          status: 'idle',
          sessionRev: 'rev-42',
          wireTruncated: true,
          totalTranscriptCount: 4,
          transcript: [
            { role: 'user', text: '旧消息' },
            { role: 'assistant', text: coldStub },
          ],
        },
      ],
    },
    commandResults: [
      {
        id: 'cmd-load-42',
        type: 'load_full_transcript',
        ok: true,
        agentId: 'agy-ide:cold-42',
        totalCount: 4,
        transcript: [
          { role: 'user', text: '第一轮问题' },
          { role: 'assistant', text: makeMsgText(1800, 'FIRST-ANS') },
          { role: 'user', text: '第二轮问题' },
          { role: 'assistant', text: fullReply },
        ],
      },
    ],
  })
  await hub1.flushPersist()

  // Run janitor 40 minutes later -> volatile fullTranscriptCache MUST be swept (existing contract),
  // yet disk-backed transcriptStore STILL serves the complete reply!
  clock += 40 * 60_000
  hub1.runMemoryJanitor(clock)
  assert.equal(hub1.fullTranscriptCache.has('mac-air:agy-ide:cold-42'), false, 'RAM janitor must still sweep fullTranscriptCache after 30 min')

  const { fetchAdapter } = createHubServer({ hub: hub1, token, requireToken: true })
  const apiGet = async path => {
    const res = await fetchAdapter(`http://hub.local${path}`, {
      headers: { authorization: `Bearer ${token}` },
    })
    return { status: res.status, json: await res.json() }
  }

  try {
    // 1. After RAM janitor expiry, GET /transcript?compact=1 restores full reply from disk store
    const afterJanitor = await apiGet('/api/hosts/mac-air/sessions/agy-ide%3Acold-42/transcript?compact=1')
    assert.equal(afterJanitor.status, 200)
    assert.equal(afterJanitor.json.ok, true)
    assert.equal(afterJanitor.json.fromDiskStore, true)
    assert.equal(afterJanitor.json.maybeTruncated, false)
    assert.equal(afterJanitor.json.transcript.length, 4)
    assert.equal(afterJanitor.json.transcript[3].text, fullReply)

    // 2. Conditional rev+count check returns tiny unchanged:true payload
    const unchangedRes = await apiGet('/api/hosts/mac-air/sessions/agy-ide%3Acold-42/transcript?compact=1&rev=rev-42&count=4')
    assert.equal(unchangedRes.status, 200)
    assert.equal(unchangedRes.json.ok, true)
    assert.equal(unchangedRes.json.unchanged, true)
    assert.equal(unchangedRes.json.transcript, undefined, 'unchanged response must omit transcript body')

    // 3. Stale rev or lower count still returns full transcript
    const staleRevRes = await apiGet('/api/hosts/mac-air/sessions/agy-ide%3Acold-42/transcript?compact=1&rev=rev-old&count=4')
    assert.equal(staleRevRes.json.unchanged, undefined)
    assert.equal(staleRevRes.json.transcript.length, 4)

    // 4. Long-poll /api/commands/:id?waitMs=5000 wakes immediately when host delivers commandResults
    const t0 = Date.now()
    const longPollPromise = apiGet('/api/commands/cmd-lp-instant?compact=1&waitMs=5000')
    setTimeout(() => {
      hub1.handleHeartbeat({
        hostId: 'mac-air',
        hostName: 'MacBook Air',
        liteHeartbeat: true,
        commandResults: [
          {
            id: 'cmd-lp-instant',
            type: 'load_full_transcript',
            ok: true,
            agentId: 'agy-ide:lp-99',
            totalCount: 2,
            transcript: [
              { role: 'user', text: 'long-poll q' },
              { role: 'assistant', text: makeMsgText(1200, 'LP-ANS') },
            ],
          },
        ],
      })
    }, 60)
    const lpRes = await longPollPromise
    const elapsedMs = Date.now() - t0
    assert.equal(lpRes.status, 200)
    assert.equal(lpRes.json.ready, true)
    assert.equal(lpRes.json.result.transcript[1].text.length, 1200)
    assert.ok(elapsedMs < 1500, `Long-poll must wake immediately on command result (took ${elapsedMs}ms)`)

    // 5. Long-poll timeout cleans up waiter cleanly without hanging
    const timeoutRes = await apiGet('/api/commands/cmd-never-arrives?waitMs=120')
    assert.equal(timeoutRes.status, 200)
    assert.equal(timeoutRes.json.ready, false)
    assert.equal(hub1.commandResultWaiters.has('cmd-never-arrives'), false, 'timed-out waiter must be removed')

    // 6. Full Hub restart (brand new HubCore reading same stateFile) STILL serves persisted full transcript from disk
    await hub1.flushPersist()
    const hub2 = new HubCore({ stateFile, now: () => clock })
    await hub2.init()
    const restarted = await hub2.getSessionFullTranscriptAsync('mac-air', 'agy-ide:cold-42', { compact: true })
    assert.ok(restarted)
    assert.equal(restarted.fromDiskStore, true)
    assert.equal(restarted.transcript.length, 4)
    assert.equal(restarted.transcript[1].text.length, 1800, 'earlier turn must survive disk compaction via PersistentTranscriptStore')
    assert.equal(restarted.transcript[3].text, fullReply)

    // 7. revert_to_step clears disk-persisted transcript so reverted history cannot resurface
    hub2.onCommandResult('mac-air', { type: 'revert_to_step', ok: true, agentId: 'agy-ide:cold-42' })
    await hub2.flushPersist()
    const afterRevertDisk = await hub2.transcriptStore.getAsync('mac-air', 'agy-ide:cold-42')
    assert.equal(afterRevertDisk, null, 'revert_to_step must wipe disk transcript')
  } finally {
    await hub1.flushPersist()
    await rm(dir, { recursive: true, force: true })
  }
})

test('Phase 1 Phone Store: createLocalTranscriptStore persists across reload, preloads MRU, enforces caps, and wipes on clearAll', async () => {
  const mockIdb = createMockIndexedDB()
  let clock = 1_800_200_000_000

  const mem1 = new Map()
  const store1 = createLocalTranscriptStore({
    indexedDBImpl: mockIdb,
    memoryMirrorMap: mem1,
    maxItems: 4,
    maxBytes: 128 * 1024,
    maxMessagesPerSession: 10,
    pruneEveryWrites: 2,
    now: () => clock,
  })

  // Write 5 sessions (cap = 4 -> oldest s-0 should be pruned on LRU)
  for (let i = 0; i < 5; i += 1) {
    clock += 1000
    const msgs = Array.from({ length: i === 4 ? 15 : 4 }, (_, k) => ({
      role: k % 2 === 0 ? 'user' : 'assistant',
      text: makeMsgText(300, `s${i}-m${k}`),
    }))
    await store1.put(`s-${i}`, {
      hostId: 'mac-air',
      sessionRev: `rev-${i}`,
      totalCount: msgs.length,
      transcript: msgs,
      complete: true,
    })
  }
  await store1.flush()
  await store1.prune()

  // Richness guard: must NOT overwrite complete s-4 with a shorter incomplete stub on same rev
  const rejected = await store1.put('s-4', {
    hostId: 'mac-air',
    sessionRev: 'rev-4',
    transcript: [{ role: 'assistant', text: 'short stub' }],
    complete: false,
  })
  assert.equal(rejected, false, 'must refuse to downgrade complete local entry on same rev')
  assert.equal(mem1.get('s-4').transcript.length, 10, 'maxMessagesPerSession=10 must cap stored tail messages')

  // Simulate iOS PWA cold reload: fresh memoryMirrorMap + fresh store instance reading same IDB
  const mem2 = new Map()
  const store2 = createLocalTranscriptStore({
    indexedDBImpl: mockIdb,
    memoryMirrorMap: mem2,
    maxItems: 4,
    now: () => clock,
  })
  const preloaded = await store2.preloadRecent(3)
  assert.equal(preloaded.loaded, 3, 'preloadRecent(3) must warm top 3 MRU sessions')
  assert.deepEqual(preloaded.sessionIds, ['s-4', 's-3', 's-2'])
  assert.equal(mem2.get('s-4').fromLocalDb, true)
  assert.equal(mem2.get('s-4').complete, true)

  // Session s-1 is still on disk (4th of 4 kept), while s-0 was evicted
  const hit1 = await store2.get('s-1', { hostId: 'mac-air' })
  assert.ok(hit1)
  assert.equal(hit1.sessionRev, 'rev-1')
  const evicted0 = await store2.get('s-0', { hostId: 'mac-air' })
  assert.equal(evicted0, null, 'oldest session beyond maxItems=4 must be evicted')

  // remove() deletes single session; clearAll() wipes everything on logout/lock/401
  await store2.remove('s-1')
  await store2.flush()
  assert.equal(mem2.has('s-1'), false)
  assert.equal(await store2.get('s-1'), null)

  await store2.clearAll()
  await store2.flush()
  assert.equal(mem2.size, 0)
  assert.equal(await store2.get('s-4'), null, 'clearAll must wipe IndexedDB on logout/lock')

  // Graceful fallback when IndexedDB is unavailable
  const fallbackMem = new Map()
  const fallbackStore = createLocalTranscriptStore({
    indexedDBImpl: null,
    memoryMirrorMap: fallbackMem,
    now: () => clock,
  })
  assert.equal(fallbackStore.isAvailable(), false)
  await fallbackStore.put('s-mem', { transcript: [{ role: 'assistant', text: 'ok' }], sessionRev: 'r1', complete: true })
  assert.equal((await fallbackStore.get('s-mem')).sessionRev, 'r1')
})

test('Phase 1 Frontend Integration: hydrateColdSessionTranscript uses IndexedDB 0-network fast path, unchanged:true, and ?waitMs= long-poll', async () => {
  const mockIdb = createMockIndexedDB()
  let clock = 1_800_300_000_000
  const hydratedMap = new Map()
  const localStore = createLocalTranscriptStore({
    indexedDBImpl: mockIdb,
    memoryMirrorMap: new Map(), // simulate cold start where RAM mirror hasn't preloaded yet
    now: () => clock,
  })
  const fullText = makeMsgText(3100, 'IDB-CACHED-FULL')
  await localStore.put('sess-idb', {
    hostId: 'mac-air',
    sessionRev: 'rev-100',
    totalCount: 2,
    transcript: [
      { role: 'user', text: '问题' },
      { role: 'assistant', text: fullText },
    ],
    complete: true,
  })
  await localStore.flush()

  // Fresh store sharing `hydratedMap` (empty RAM mirror, populated IDB)
  const freshStore = createLocalTranscriptStore({
    indexedDBImpl: mockIdb,
    memoryMirrorMap: hydratedMap,
    now: () => clock,
  })

  const fetchedUrls = []
  let renderCount = 0
  let dispatchedCmds = 0
  const renderer = createChatStageRenderer({
    getHubState: () => ({
      hosts: [{ hostId: 'mac-air', online: true, activelyConnected: true, lastSeen: clock, bridgeState: { tasks: [] } }],
    }),
    getActiveSessionId: () => 'sess-idb',
    hydratedWireTranscriptBySession: hydratedMap,
    localTranscriptStore: freshStore,
    findSessionGlobal: () => ({ session: { id: 'sess-idb', hostId: 'mac-air', transcript: [] } }),
    apiFetch: async url => {
      fetchedUrls.push(url)
      if (url.includes('sess-unchanged')) {
        return { ok: true, json: async () => ({ ok: true, unchanged: true, sessionRev: 'rev-u1', totalCount: 2 }) }
      }
      if (url.includes('/transcript?')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            maybeTruncated: true,
            sessionRev: 'rev-cold',
            transcript: [{ role: 'assistant', text: 'x'.repeat(280) }],
          }),
        }
      }
      if (url.includes('/api/commands/cmd-lp-1')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            ready: true,
            result: {
              transcript: [
                { role: 'user', text: 'q' },
                { role: 'assistant', text: makeMsgText(2500, 'FROM-HOST-LP') },
              ],
              totalCount: 2,
            },
          }),
        }
      }
      return { ok: false, json: async () => ({ ok: false }) }
    },
    dispatchHostCommand: async () => {
      dispatchedCmds += 1
      return { ok: true, command: { id: 'cmd-lp-1' } }
    },
    renderAll: () => { renderCount += 1 },
    now: () => clock,
  })

  // Case 1: Exact matching sessionRev in IndexedDB -> hydrates from IDB and makes ZERO HTTP calls!
  await renderer.hydrateColdSessionTranscript('mac-air', 'sess-idb', 'rev-100')
  assert.equal(fetchedUrls.length, 0, 'matching complete IDB rev must skip HTTP completely')
  assert.equal(hydratedMap.get('sess-idb')?.transcript[1].text, fullText)
  assert.ok(renderCount >= 1)

  // Case 2: No sessionRev passed, but IDB has complete entry -> sends conditional ?rev=&count= and handles unchanged:true cleanly
  await freshStore.put('sess-unchanged', {
    hostId: 'mac-air',
    sessionRev: 'rev-u1',
    transcript: [
      { role: 'user', text: 'u' },
      { role: 'assistant', text: makeMsgText(900, 'UNCHANGED-OK') },
    ],
    complete: true,
  })
  await freshStore.flush()
  hydratedMap.delete('sess-unchanged')
  fetchedUrls.length = 0
  await renderer.hydrateColdSessionTranscript('mac-air', 'sess-unchanged', '')
  assert.equal(fetchedUrls.length, 1)
  assert.match(fetchedUrls[0], /rev=rev-u1/)
  assert.match(fetchedUrls[0], /count=2/)
  assert.equal(dispatchedCmds, 0, 'unchanged:true must never wake host')

  // Case 3: Genuine cold miss -> falls back to host with ?compact=1&waitMs= long-poll and persists to IndexedDB
  fetchedUrls.length = 0
  await renderer.hydrateColdSessionTranscript('mac-air', 'sess-cold-miss', 'rev-cold')
  assert.equal(dispatchedCmds, 1)
  assert.ok(fetchedUrls.some(u => u.includes('/api/commands/cmd-lp-1?compact=1&waitMs=')), 'host fallback must use ?waitMs= long-poll')
  await freshStore.flush()
  hydratedMap.delete('sess-cold-miss')
  const persistedCold = await freshStore.get('sess-cold-miss', { hostId: 'mac-air' })
  assert.ok(persistedCold)
  assert.equal(persistedCold.transcript[1].text.length, 2500, 'host fallback transcript must persist to IndexedDB')
})

test('Phase 1 Main-Thread Relief: slim localStorage snapshot, scroll-deferred writes, and scoped EN applyLangToDom', () => {
  const now = 1_800_400_000_000
  const bigTasks = Array.from({ length: 40 }, (_, i) => ({
    id: `t-${i}`,
    title: `Task ${i}`,
    status: i === 0 ? 'running' : 'idle',
    pinned: i < 2,
    sessionRev: `r-${i}`,
    totalTranscriptCount: 14,
    transcript: Array.from({ length: 10 }, (_, k) => ({
      role: k % 2 === 0 ? 'user' : 'assistant',
      text: makeMsgText(5000, `t${i}-m${k}`),
      thinking: makeMsgText(4000, `think-${i}-${k}`),
      tools: [{ name: 'run', commandLine: makeMsgText(400, 'cmd') }],
    })),
  }))

  const snap = buildCachedHubStateSnapshot({
    activeHostId: 'mac-air',
    hosts: [{ hostId: 'mac-air', hostName: 'Mac', online: true, bridgeState: { tasks: bigTasks, approvals: [] } }],
  }, now)
  const serializedLen = JSON.stringify(snap).length
  assert.ok(serializedLen < 35_000, `Slim localStorage snapshot for 40 heavy chats must stay < 35 KB (got ${serializedLen} B)`)
  assert.equal(snap.hosts[0].bridgeState.tasks[0].transcript.length, 2)
  assert.equal(snap.hosts[0].bridgeState.tasks[0].wireTruncated, true, 'sliced hot task in snapshot must stay marked wireTruncated for auto-hydration')
  assert.equal(snap.hosts[0].bridgeState.tasks[20].transcript.length, 1)
  assert.ok(snap.hosts[0].bridgeState.tasks[20].transcript[0].text.length <= 220)

  // SyncEngine defers localStorage.setItem while user is actively scrolling
  let scrolling = true
  let writes = 0
  let scheduledFn = null
  const sync = createSyncEngine({
    storage: { setItem: () => { writes += 1 }, getItem: () => null },
    isUserInteracting: () => scrolling,
    windowRef: {
      setTimeout: fn => { scheduledFn = fn; return 1 },
      clearTimeout: () => {},
    },
    now: () => now + 20_000,
  })
  sync.saveCachedHubStateSnapshot({ hosts: [{ hostId: 'mac-air', bridgeState: { tasks: [] } }] })
  assert.ok(typeof scheduledFn === 'function')
  const firstCallback = scheduledFn
  scheduledFn = null
  firstCallback()
  assert.equal(writes, 0, 'must NOT block main thread with localStorage.setItem while user is scrolling')
  assert.ok(typeof scheduledFn === 'function', 'must reschedule snapshot save after scroll')
  scrolling = false
  scheduledFn()
  assert.equal(writes, 1, 'must flush snapshot once user stops scrolling')

  // Scoped EN DOM translation contract: renderAll() must NOT walk document.body on every SSE tick
  const controllerSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/controller.js'), 'utf8')
  const renderAllStart = controllerSrc.indexOf('function renderAll()')
  const renderAllEnd = controllerSrc.indexOf('// ==================== 5-11.', renderAllStart)
  assert.ok(renderAllStart > 0 && renderAllEnd > renderAllStart)
  const renderAllBody = controllerSrc.slice(renderAllStart, renderAllEnd)
  assert.equal(
    renderAllBody.includes('applyLangToDom(document.body'),
    false,
    'renderAll() must never run full-document applyLangToDom(document.body) on every SSE delta',
  )
  assert.match(renderAllBody, /applyLangToDom\(topHostNameEl/, 'renderAll() must still translate top bar in EN mode')

  const listRendererSrc = readFileSync(resolve(process.cwd(), 'hub/web/src/features/session-list-renderer.js'), 'utf8')
  assert.match(listRendererSrc, /applyLangToDom\(strip,\s*'en'\)/)
  assert.match(listRendererSrc, /applyLangToDom\(viewport,\s*'en'\)/)
})

test('Regression: long multi-turn chats never freeze Hub transcriptStore or lock mobile spinner on earlier-turn 2400-char truncation, and IndexedDB hit writes through to memory Map', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pa-long-chat-reg-'))
  const stateFile = join(dir, 'dsh-hub-state.json')
  let clock = 1_800_500_000_000
  const hub = new HubCore({ stateFile, now: () => clock })
  await hub.init()

  try {
    const oldLongFull = makeMsgText(5286, 'OLD-LONG')
    const oldLong2400 = oldLongFull.slice(0, 2400)
    const rev1Latest = makeMsgText(1508, 'REV1-LATEST')
    const rev2Latest = makeMsgText(1620, 'REV2-LATEST')

    // 1. Seed a full transcript at rev-21 (from prior load_full_transcript)
    hub.transcriptStore.put('mac-air', 'agy-ide:long-chat', {
      sessionRev: 'rev-21',
      totalCount: 14,
      at: clock,
      transcript: [
        { role: 'user', text: 'q1' },
        { role: 'assistant', text: oldLongFull },
        { role: 'user', text: 'q2' },
        { role: 'assistant', text: makeMsgText(1100, 'MID1') },
        { role: 'user', text: 'q3' },
        { role: 'assistant', text: rev1Latest },
      ],
    })
    await hub.flushPersist()

    // 2. Simulate a legacy or hot heartbeat advancing to rev-34 with 18 total messages (partial window 6 < 18)
    //    where older turn #1 is trimmed to 2400 chars (even with wireTruncated=true from older daemon!)
    //    and latest reply rev2Latest (1620 chars) is intact.
    clock += 5_000
    hub.handleHeartbeat({
      hostId: 'mac-air',
      hostName: 'MacBook Air',
      bridgeState: {
        tasks: [
          {
            id: 'agy-ide:long-chat',
            title: 'Multi-User Harness',
            status: 'idle',
            sessionRev: 'rev-34',
            updatedAt: clock,
            messageCount: 18,
            totalTranscriptCount: 18,
            wireTruncated: true,
            historyTextTruncated: true,
            transcript: [
              { role: 'user', text: 'q1' },
              { role: 'assistant', text: oldLong2400 },
              { role: 'user', text: 'q2' },
              { role: 'assistant', text: makeMsgText(1100, 'MID1') },
              { role: 'user', text: 'q3' },
              { role: 'assistant', text: rev1Latest },
              { role: 'user', text: 'q4' },
              { role: 'assistant', text: rev2Latest },
            ],
          },
        ],
        approvals: [],
        workspaces: ['/repo'],
      },
    })
    await hub.flushPersist()

    // 3. Restart Hub: disk transcriptStore MUST hold rev-34 with BOTH the full 5286-char old turn AND brand-new rev2Latest!
    const hubRestarted = new HubCore({ stateFile, now: () => clock })
    await hubRestarted.init()
    const restored = await hubRestarted.transcriptStore.getAsync('mac-air', 'agy-ide:long-chat')
    assert.ok(restored, 'Hub disk transcriptStore must persist newer turns on long chats')
    assert.equal(restored.sessionRev, 'rev-34', 'must advance to latest rev instead of freezing at rev-21')
    assert.equal(restored.transcript.at(-1).text, rev2Latest, 'must preserve brand-new latest reply across restart')
    assert.equal(restored.transcript[1].text, oldLongFull, 'must preserve richer 5286-char earlier turn when merging new heartbeat')

    // 4. Frontend: IndexedDB hit must immediately write into hydratedWireTranscriptBySession BEFORE renderAll(),
    //    and when Cloud Hub returns latestMaybeTruncated=false + maybeTruncated=true (older turn 2400 chars),
    //    hydratingWireSessionIds must clear BEFORE load_full_transcript completes!
    const hydratedMap = new Map()
    const hydratingSet = new Set()
    let renderedHydratedOnIdbHit = false
    let spinnerClearedBeforeHostDispatch = false
    let hostDispatched = false
    const mockIdbHit = {
      transcript: [
        { role: 'user', text: 'q3' },
        { role: 'assistant', text: rev1Latest },
      ],
      sessionRev: 'rev-21',
      totalCount: 14,
      complete: true,
    }
    const renderer = createChatStageRenderer({
      getHubState: () => ({
        hosts: [{ hostId: 'mac-air', hostName: 'MacBook Air', online: true, lastSeen: clock, bridgeState: { tasks: [] } }],
      }),
      getActiveSessionId: () => 'agy-ide:long-chat',
      hydratedWireTranscriptBySession: hydratedMap,
      hydratingWireSessionIds: hydratingSet,
      localTranscriptStore: {
        get: async () => mockIdbHit,
        put: async () => {},
      },
      apiFetch: async () => ({
        json: async () => ({
          ok: true,
          sessionRev: 'rev-34',
          totalCount: 18,
          maybeTruncated: true,
          latestMaybeTruncated: false,
          transcript: [
            { role: 'user', text: 'q1' },
            { role: 'assistant', text: oldLong2400 },
            { role: 'user', text: 'q4' },
            { role: 'assistant', text: rev2Latest },
          ],
        }),
      }),
      dispatchHostCommand: async () => {
        hostDispatched = true
        spinnerClearedBeforeHostDispatch = !hydratingSet.has('agy-ide:long-chat')
        return { ok: false }
      },
      renderAll: () => {
        if (hydratedMap.get('agy-ide:long-chat') === mockIdbHit) {
          renderedHydratedOnIdbHit = true
        }
      },
      now: () => clock,
    })

    await renderer.hydrateColdSessionTranscript('mac-air', 'agy-ide:long-chat', 'rev-34')
    assert.equal(renderedHydratedOnIdbHit, true, 'IndexedDB localHit must populate hydratedWireTranscriptBySession before renderAll()')
    assert.equal(hostDispatched, true, 'may still enrich older 2400-char turn in background')
    assert.equal(spinnerClearedBeforeHostDispatch, true, 'blocking spinner must clear immediately once intact latest reply arrives from Cloud Hub')
    assert.equal(hydratedMap.get('agy-ide:long-chat')?.latestComplete, true)
    assert.equal(hydratedMap.get('agy-ide:long-chat')?.transcript?.at(-1)?.text, rev2Latest)
  } finally {
    await hub.flushPersist()
    await rm(dir, { recursive: true, force: true })
  }
})
