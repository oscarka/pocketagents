// Persistent Phone-Side Local Transcript Store (IndexedDB + Sync Memory Mirror).
//
// IM-style local cache architecture:
// - Stores viewed/settled chat transcripts asynchronously in browser IndexedDB (`dsh_local_store_v1`),
//   completely off the main thread (unlike synchronous `localStorage.setItem`).
// - Mirrors recently accessed transcripts into `hydratedWireTranscriptBySession` (`memoryMirrorMap`)
//   so opening a recent chat paints 100% full text in 0ms with zero truncation flash, even after
//   iOS kills the PWA or the Hub restarts.
// - Strictly bounded (`200` sessions / `50 MB` LRU eviction) and wiped immediately on logout/lock/401.
// - Gracefully degrades to memory-only when IndexedDB is unavailable (private mode / Node tests).

export const LOCAL_TRANSCRIPT_DB_NAME = 'dsh_local_store_v1';
export const LOCAL_TRANSCRIPT_STORE_NAME = 'transcripts';
export const LOCAL_TRANSCRIPT_MAX_ITEMS = 200;
export const LOCAL_TRANSCRIPT_MAX_BYTES = 50 * 1024 * 1024; // 50 MB hard cap
export const LOCAL_TRANSCRIPT_MAX_MSGS = 30;

function computeRichness(transcript) {
  if (!Array.isArray(transcript) || transcript.length === 0) {
    return { count: 0, totalTextLen: 0, lastAsstLen: 0, tailSig: '' };
  }
  let totalTextLen = 0;
  let lastAsstLen = 0;
  for (let i = 0; i < transcript.length; i += 1) {
    const m = transcript[i];
    if (!m || typeof m !== 'object') continue;
    if (typeof m.text === 'string') {
      totalTextLen += m.text.length;
      if (m.role === 'assistant') lastAsstLen = m.text.length;
    }
  }
  const last = transcript[transcript.length - 1];
  const tailSig = last
    ? `${last.role || ''}:${String(last.text || '').length}:${String(last.text || '').slice(-24)}`
    : '';
  return { count: transcript.length, totalTextLen, lastAsstLen, tailSig };
}

function estimateRecordBytes(transcript) {
  if (!Array.isArray(transcript) || transcript.length === 0) return 0;
  let chars = 128;
  for (let i = 0; i < transcript.length; i += 1) {
    const m = transcript[i];
    if (!m || typeof m !== 'object') continue;
    chars += 64;
    if (typeof m.text === 'string') chars += m.text.length;
    if (typeof m.thinking === 'string') chars += m.thinking.length;
    if (Array.isArray(m.tools)) chars += m.tools.length * 160;
    if (Array.isArray(m.toolCalls)) chars += m.toolCalls.length * 160;
    if (Array.isArray(m.artifacts)) chars += m.artifacts.length * 160;
  }
  return chars * 2;
}

function idbRequestToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function idbTxComplete(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export function createLocalTranscriptStore({
  indexedDBImpl = typeof indexedDB !== 'undefined' ? indexedDB : null,
  memoryMirrorMap = new Map(),
  dbName = LOCAL_TRANSCRIPT_DB_NAME,
  maxItems = LOCAL_TRANSCRIPT_MAX_ITEMS,
  maxBytes = LOCAL_TRANSCRIPT_MAX_BYTES,
  maxMessagesPerSession = LOCAL_TRANSCRIPT_MAX_MSGS,
  pruneEveryWrites = 10,
  now = () => Date.now(),
} = {}) {
  const safeMaxItems = Math.max(2, Number(maxItems) || LOCAL_TRANSCRIPT_MAX_ITEMS);
  const safeMaxBytes = Math.max(1024, Number(maxBytes) || LOCAL_TRANSCRIPT_MAX_BYTES);
  const safeMaxMsgs = Math.max(6, Number(maxMessagesPerSession) || LOCAL_TRANSCRIPT_MAX_MSGS);
  const safePruneInterval = Math.max(1, Number(pruneEveryWrites) || 10);

  let dbPromise = null;
  let dbUnavailable = !indexedDBImpl || typeof indexedDBImpl.open !== 'function';
  let writesSincePrune = 0;
  const lastPersistedSig = new Map();
  const pendingOps = new Set();

  function trackOp(promise) {
    pendingOps.add(promise);
    const cleanup = () => pendingOps.delete(promise);
    promise.then(cleanup, cleanup);
    return promise;
  }

  function openDb() {
    if (dbUnavailable) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(resolve => {
      try {
        const req = indexedDBImpl.open(dbName, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            let store;
            if (!db.objectStoreNames.contains(LOCAL_TRANSCRIPT_STORE_NAME)) {
              store = db.createObjectStore(LOCAL_TRANSCRIPT_STORE_NAME, { keyPath: 'key' });
            } else {
              store = req.transaction.objectStore(LOCAL_TRANSCRIPT_STORE_NAME);
            }
            if (!store.indexNames.contains('byAccessedAt')) {
              store.createIndex('byAccessedAt', 'accessedAt', { unique: false });
            }
          } catch {
            // ignore schema upgrade issues
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbUnavailable = true;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch {
        dbUnavailable = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  function toMirrorEntry(rec) {
    return {
      transcript: rec.transcript,
      sessionRev: rec.sessionRev || '',
      totalCount: Number(rec.totalCount) || rec.transcript.length,
      fetchedAt: Number(rec.fetchedAt) || now(),
      fromHost: Boolean(rec.fromHost),
      fromLocalDb: true,
      complete: Boolean(rec.complete),
    };
  }

  function getSync(sessionId) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return null;
    return memoryMirrorMap.get(cleanId) || null;
  }

  async function get(sessionId, { hostId = '' } = {}) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return null;
    const memHit = memoryMirrorMap.get(cleanId);
    if (memHit && Array.isArray(memHit.transcript) && memHit.transcript.length > 0) {
      return memHit;
    }
    const db = await openDb();
    if (!db) return null;
    try {
      const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readonly');
      const store = tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME);
      const rec = await idbRequestToPromise(store.get(cleanId));
      if (!rec || !Array.isArray(rec.transcript) || rec.transcript.length === 0) {
        return null;
      }
      if (hostId && rec.hostId && rec.hostId !== hostId) {
        return null;
      }
      const entry = toMirrorEntry(rec);
      // Do not overwrite if a live network fetch populated memoryMirrorMap while awaiting IDB
      if (!memoryMirrorMap.has(cleanId)) {
        memoryMirrorMap.set(cleanId, entry);
      }
      const rich = computeRichness(rec.transcript);
      lastPersistedSig.set(
        cleanId,
        `${rec.sessionRev || ''}|${rich.count}|${rich.totalTextLen}|${rec.complete ? 1 : 0}|${rich.tailSig}`
      );
      // Touch accessedAt asynchronously (best-effort)
      const touchAt = now();
      if (touchAt - (Number(rec.accessedAt) || 0) > 60_000) {
        trackOp((async () => {
          try {
            const wtx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readwrite');
            const txDone = idbTxComplete(wtx);
            wtx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME).put({ ...rec, accessedAt: touchAt });
            await txDone;
          } catch { }
        })());
      }
      return memoryMirrorMap.get(cleanId) || entry;
    } catch {
      return null;
    }
  }

  async function preloadRecent(limit = 24) {
    const cleanLimit = Math.max(1, Number(limit) || 24);
    const db = await openDb();
    if (!db) return { loaded: 0 };
    try {
      const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readonly');
      const store = tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME);
      const index = store.index('byAccessedAt');
      const loadedIds = [];
      await new Promise((resolve, reject) => {
        const req = index.openCursor(null, 'prev');
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor || loadedIds.length >= cleanLimit) {
            resolve();
            return;
          }
          const rec = cursor.value;
          if (rec?.key && Array.isArray(rec.transcript) && rec.transcript.length > 0) {
            if (!memoryMirrorMap.has(rec.key)) {
              memoryMirrorMap.set(rec.key, toMirrorEntry(rec));
              const rich = computeRichness(rec.transcript);
              lastPersistedSig.set(
                rec.key,
                `${rec.sessionRev || ''}|${rich.count}|${rich.totalTextLen}|${rec.complete ? 1 : 0}|${rich.tailSig}`
              );
              loadedIds.push(rec.key);
            }
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error || new Error('Cursor failed'));
      });
      return { loaded: loadedIds.length, sessionIds: loadedIds };
    } catch {
      return { loaded: 0, sessionIds: [] };
    }
  }

  function put(sessionId, entry = {}) {
    const cleanId = String(sessionId || '').trim();
    const rawTranscript = entry?.transcript;
    if (!cleanId || !Array.isArray(rawTranscript) || rawTranscript.length === 0) {
      return Promise.resolve(false);
    }
    const slicedTranscript =
      rawTranscript.length > safeMaxMsgs
        ? rawTranscript.slice(-safeMaxMsgs)
        : rawTranscript;
    const nextRev = String(entry.sessionRev || '');
    const nextComplete = Boolean(entry.complete);
    const nextRich = computeRichness(slicedTranscript);
    const prev = memoryMirrorMap.get(cleanId);

    if (!entry.force && prev && Array.isArray(prev.transcript) && prev.transcript.length > 0) {
      const sameRev = Boolean(prev.sessionRev && nextRev && prev.sessionRev === nextRev);
      const prevRich = computeRichness(prev.transcript);
      if (
        (sameRev || !nextRev) &&
        (prevRich.count > nextRich.count ||
          (prevRich.count === nextRich.count && prevRich.totalTextLen > nextRich.totalTextLen) ||
          (prev.complete && !nextComplete && prevRich.count >= nextRich.count && prevRich.totalTextLen >= nextRich.totalTextLen))
      ) {
        return Promise.resolve(false);
      }
    }

    const ts = now();
    const mirrorEntry = {
      transcript: slicedTranscript,
      sessionRev: nextRev,
      totalCount: Math.max(Number(entry.totalCount) || 0, rawTranscript.length),
      fetchedAt: Number(entry.fetchedAt) || ts,
      fromHost: Boolean(entry.fromHost),
      fromLocalDb: Boolean(entry.fromLocalDb),
      complete: nextComplete,
    };
    memoryMirrorMap.set(cleanId, mirrorEntry);

    const sig = `${nextRev}|${nextRich.count}|${nextRich.totalTextLen}|${nextComplete ? 1 : 0}|${nextRich.tailSig}`;
    if (!entry.force && lastPersistedSig.get(cleanId) === sig) {
      return Promise.resolve(true);
    }
    lastPersistedSig.set(cleanId, sig);

    const rec = {
      key: cleanId,
      sessionId: cleanId,
      hostId: String(entry.hostId || ''),
      sessionRev: nextRev,
      totalCount: mirrorEntry.totalCount,
      fetchedAt: mirrorEntry.fetchedAt,
      accessedAt: ts,
      fromHost: mirrorEntry.fromHost,
      complete: nextComplete,
      byteSize: estimateRecordBytes(slicedTranscript),
      transcript: slicedTranscript,
    };

    const op = (async () => {
      const db = await openDb();
      if (!db) return true;
      try {
        const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readwrite');
        const txDone = idbTxComplete(tx);
        tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME).put(rec);
        await txDone;
        writesSincePrune += 1;
        if (writesSincePrune >= safePruneInterval) {
          writesSincePrune = 0;
          await prune();
        }
        return true;
      } catch {
        return false;
      }
    })();
    return trackOp(op);
  }

  async function prune() {
    const db = await openDb();
    if (!db) return { removed: 0, remaining: 0, totalBytes: 0 };
    try {
      const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readwrite');
      const txDone = idbTxComplete(tx);
      const store = tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME);
      const index = store.index('byAccessedAt');
      let keptCount = 0;
      let keptBytes = 0;
      let removed = 0;
      await new Promise((resolve, reject) => {
        const req = index.openCursor(null, 'prev');
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const rec = cursor.value;
          const sz = Math.max(0, Number(rec?.byteSize) || estimateRecordBytes(rec?.transcript));
          if (keptCount < safeMaxItems && (keptCount === 0 || keptBytes + sz <= safeMaxBytes)) {
            keptCount += 1;
            keptBytes += sz;
          } else {
            cursor.delete();
            removed += 1;
            if (rec?.key) lastPersistedSig.delete(rec.key);
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error || new Error('Prune cursor failed'));
      });
      await txDone;
      return { removed, remaining: keptCount, totalBytes: keptBytes };
    } catch {
      return { removed: 0, remaining: 0, totalBytes: 0 };
    }
  }

  function remove(sessionId) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return Promise.resolve();
    memoryMirrorMap.delete(cleanId);
    lastPersistedSig.delete(cleanId);
    const op = (async () => {
      const db = await openDb();
      if (!db) return;
      try {
        const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readwrite');
        const txDone = idbTxComplete(tx);
        tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME).delete(cleanId);
        await txDone;
      } catch { }
    })();
    return trackOp(op);
  }

  function clearAll() {
    memoryMirrorMap.clear();
    lastPersistedSig.clear();
    writesSincePrune = 0;
    const op = (async () => {
      const db = await openDb();
      if (!db) return;
      try {
        const tx = db.transaction(LOCAL_TRANSCRIPT_STORE_NAME, 'readwrite');
        const txDone = idbTxComplete(tx);
        tx.objectStore(LOCAL_TRANSCRIPT_STORE_NAME).clear();
        await txDone;
      } catch { }
    })();
    return trackOp(op);
  }

  async function flush() {
    while (pendingOps.size > 0) {
      await Promise.allSettled([...pendingOps]);
    }
  }

  return {
    isAvailable: () => !dbUnavailable,
    getSync,
    get,
    preloadRecent,
    put,
    prune,
    remove,
    clearAll,
    flush,
  };
}
