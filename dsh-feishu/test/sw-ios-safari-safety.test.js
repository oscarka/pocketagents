import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'

function loadSwInStrictSafariSandbox(swSource, { fetchImpl, cachesImpl } = {}) {
  const listeners = new Map()
  const selfObj = {
    location: { origin: 'https://harness.agentrun.vip' },
    skipWaiting: () => Promise.resolve(),
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => [],
      openWindow: async () => null,
    },
    registration: { showNotification: async () => {} },
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
  }
  const sandbox = {
    self: selfObj,
    URL,
    Response,
    Headers,
    Promise,
    Set,
    Map,
    fetch: fetchImpl,
    caches: cachesImpl,
    console,
  }
  vm.runInNewContext(swSource, sandbox, { filename: 'sw.js' })

  function dispatchStrictFetch(url, { mode = 'navigate', method = 'GET' } = {}) {
    const fetchHandler = listeners.get('fetch')
    assert.ok(fetchHandler, 'sw.js must register fetch listener')

    // Strict WebKit / iOS Safari simulation: calling waitUntil() AFTER synchronous
    // event dispatch throws DOMException(InvalidStateError)!
    let dispatching = true
    let respondedPromise = null
    const waitUntilPromises = []
    let asyncWaitUntilCalls = 0

    const event = {
      request: {
        url,
        method,
        mode,
        headers: new Headers(),
      },
      waitUntil(p) {
        if (!dispatching) {
          asyncWaitUntilCalls += 1
          const err = new Error('The event handler is already finished.')
          err.name = 'InvalidStateError'
          throw err
        }
        waitUntilPromises.push(Promise.resolve(p))
      },
      respondWith(p) {
        if (!dispatching) {
          const err = new Error('respondWith called after dispatch')
          err.name = 'InvalidStateError'
          throw err
        }
        respondedPromise = Promise.resolve(p)
      },
    }

    fetchHandler(event)
    dispatching = false
    return { respondedPromise, waitUntilPromises, getAsyncWaitUntilCalls: () => asyncWaitUntilCalls }
  }

  return { dispatchStrictFetch }
}

test('sw.js serves GET + HEAD 200 and passes strict iOS Safari synchronous waitUntil rules for both /?_r=... and /', async () => {
  const hub = new HubCore({ tokenSecret: 'sw-safari-test-tok' })
  const { fetchAdapter } = createHubServer({
    hub,
    token: 'sw-safari-test-tok',
    requireToken: true,
    logger: { info() {}, warn() {}, error() {} },
  })

  const headRes = await fetchAdapter('/sw.js', { method: 'HEAD' })
  assert.equal(headRes.status, 200, 'HEAD /sw.js must return 200 instead of 404')

  const getRes = await fetchAdapter('/sw.js', { method: 'GET' })
  assert.equal(getRes.status, 200)
  const swSource = await getRes.text()

  const cacheStore = new Map()
  const mockCache = {
    async match(key) {
      const k = typeof key === 'string' ? key : key?.url || ''
      const hit = cacheStore.get(k)
      return hit ? hit.clone() : undefined
    },
    async put(key, val) {
      const k = typeof key === 'string' ? key : key?.url || ''
      cacheStore.set(k, val.clone())
    },
    async keys() {
      return [...cacheStore.keys()].map(u => ({ url: u.startsWith('http') ? u : `https://harness.agentrun.vip${u}` }))
    },
    async delete(reqKey) {
      const u = typeof reqKey === 'string' ? reqKey : new URL(reqKey.url).pathname
      cacheStore.delete(u)
    },
  }
  const cachesImpl = {
    async open() { return mockCache },
    async keys() { return [] },
    async delete() { return true },
  }

  const sampleHtml = '<!doctype html><html><head><script src="/assets/index-TEST123.js"></script><link rel="stylesheet" href="/assets/index-CSS123.css"></head><body></body></html>'
  let rootFetches = 0
  let recoveryFetches = 0
  let releaseRootFetch = null
  const rootFetchGate = new Promise(r => { releaseRootFetch = r })

  const fetchImpl = async req => {
    const u = typeof req === 'string' ? req : req.url
    if (u.includes('?_r=')) {
      recoveryFetches += 1
      return new Response(sampleHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    if (u === '/' || u.endsWith('harness.agentrun.vip/')) {
      rootFetches += 1
      await rootFetchGate
      return new Response(sampleHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    return new Response('/* asset */', { status: 200, headers: { 'content-type': 'application/javascript' } })
  }

  const { dispatchStrictFetch } = loadSwInStrictSafariSandbox(swSource, { fetchImpl, cachesImpl })

  // 1) Recovery reload (/?_r=1798103075259) MUST NOT call waitUntil inside .finally() or reject respondWith!
  const rec = dispatchStrictFetch('https://harness.agentrun.vip/?_r=1798103075259')
  assert.ok(rec.respondedPromise, 'recovery reload must call respondWith synchronously')
  assert.equal(rec.waitUntilPromises.length, 1, 'recovery reload must register waitUntil synchronously')
  const recResponse = await rec.respondedPromise
  assert.equal(recResponse.status, 200)
  assert.match(await recResponse.text(), /index-TEST123\.js/)
  assert.equal(rec.getAsyncWaitUntilCalls(), 0, 'must NEVER call waitUntil asynchronously in .finally()')
  assert.equal(recoveryFetches, 1)

  // 2) Concurrent normal '/' navigations while cache is cold MUST dedupe into ONE single GET / and resolve cleanly!
  const navA = dispatchStrictFetch('https://harness.agentrun.vip/')
  const navB = dispatchStrictFetch('https://harness.agentrun.vip/')
  releaseRootFetch()
  const [resA, resB] = await Promise.all([navA.respondedPromise, navB.respondedPromise])
  await Promise.all([...rec.waitUntilPromises, ...navA.waitUntilPromises, ...navB.waitUntilPromises])

  assert.equal(resA.status, 200)
  assert.equal(resB.status, 200)
  assert.match(await resA.text(), /index-TEST123\.js/)
  assert.match(await resB.text(), /index-TEST123\.js/)
  assert.equal(navA.getAsyncWaitUntilCalls(), 0)
  assert.equal(navB.getAsyncWaitUntilCalls(), 0)
  assert.equal(rootFetches, 1, 'concurrent cold navigations + recovery revalidation must coalesce into 1 GET /')

  // 3) Warm cache hit serves cached HTML immediately without throwing async waitUntil
  const navWarm = dispatchStrictFetch('https://harness.agentrun.vip/')
  const warmRes = await navWarm.respondedPromise
  await Promise.all(navWarm.waitUntilPromises)
  assert.equal(warmRes.status, 200)
  assert.equal(navWarm.getAsyncWaitUntilCalls(), 0)
})
