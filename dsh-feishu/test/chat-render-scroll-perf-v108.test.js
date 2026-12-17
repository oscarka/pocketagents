import test from 'node:test'
import assert from 'node:assert/strict'

import { createChatReadingAndNavController } from '../../hub/web/src/chat/chat-reading-and-nav.js'
import { createChatStageRenderer } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { createSessionStore } from '../../hub/web/src/state/session-store.js'
import { createSyncEngine } from '../../hub/web/src/state/sync-engine.js'
import { createInlineMediaController } from '../../hub/web/src/media/inline-media.js'

function createMemStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

function makeMiniEl(tagName = 'div') {
  const attrs = new Map()
  const classSet = new Set()
  const el = {
    tagName: String(tagName).toUpperCase(),
    id: '',
    style: {},
    dataset: {},
    children: [],
    parentNode: null,
    isConnected: true,
    _innerHTML: '',
    scrollTop: 0,
    scrollHeight: 2000,
    clientHeight: 600,
    get className() {
      return [...classSet].join(' ')
    },
    set className(v) {
      classSet.clear()
      for (const tok of String(v || '').split(/\s+/).filter(Boolean)) classSet.add(tok)
    },
    classList: {
      add: (...cs) => cs.forEach(c => classSet.add(c)),
      remove: (...cs) => cs.forEach(c => classSet.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classSet.has(c)) classSet.delete(c)
          else classSet.add(c)
        } else if (force) classSet.add(c)
        else classSet.delete(c)
      },
      contains: c => classSet.has(c),
    },
    setAttribute(k, v) {
      attrs.set(String(k), String(v))
      if (k === 'class') el.className = v
      if (k === 'id') el.id = String(v)
      if (String(k).startsWith('data-')) {
        const camel = String(k).slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
        el.dataset[camel] = String(v)
      }
    },
    getAttribute(k) {
      if (k === 'class') return el.className
      if (k === 'id') return el.id
      return attrs.has(String(k)) ? attrs.get(String(k)) : null
    },
    appendChild(child) {
      child.parentNode = el
      el.children.push(child)
      return child
    },
    removeChild(child) {
      const idx = el.children.indexOf(child)
      if (idx >= 0) el.children.splice(idx, 1)
      child.parentNode = null
      return child
    },
    replaceChild(nextEl, oldEl) {
      const idx = el.children.indexOf(oldEl)
      if (idx >= 0) {
        oldEl.parentNode = null
        nextEl.parentNode = el
        el.children[idx] = nextEl
      }
      return oldEl
    },
    get firstElementChild() {
      return el.children[0] || null
    },
    closest(sel) {
      let cur = el
      while (cur) {
        if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur
        if (sel.startsWith('.') && cur.classList.contains(sel.slice(1))) return cur
        cur = cur.parentNode
      }
      return null
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      const out = []
      const match = node => {
        const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel)
        if (attrMatch) {
          const val = node.getAttribute(attrMatch[1])
          if (val === null) return false
          return attrMatch[2] === undefined ? true : val === attrMatch[2]
        }
        if (sel.startsWith('.')) {
          const parts = sel.split('[').map(s => s.trim())
          const cls = parts[0].slice(1)
          if (!node.classList.contains(cls)) return false
          if (parts[1]) {
            const attrName = parts[1].replace(/\]$/, '')
            return node.getAttribute(attrName) !== null
          }
          return true
        }
        return false
      }
      const walk = node => {
        for (const ch of node.children) {
          if (match(ch)) out.push(ch)
          walk(ch)
        }
      }
      walk(el)
      return out
    },
    get innerHTML() {
      return el._innerHTML
    },
    set innerHTML(val) {
      el._innerHTML = String(val || '')
      el.children = []
      const trimmed = el._innerHTML.trim()
      if (!trimmed) return
      // Minimal single-root wrapper parser sufficient for chat bubble roots
      const openMatch = /^<([a-z0-9-]+)([^>]*)>/i.exec(trimmed)
      if (openMatch && (el.tagName === 'DIV' || el.tagName === 'TEMPLATE')) {
        const child = makeMiniEl(openMatch[1])
        const attrStr = openMatch[2] || ''
        const attrRe = /([a-z0-9_-]+)="([^"]*)"/gi
        let m
        while ((m = attrRe.exec(attrStr)) !== null) {
          child.setAttribute(m[1], m[2])
        }
        child._innerHTML = trimmed
        child.parentNode = el
        el.children.push(child)
      }
    },
  }
  return el
}

test('v1.0.8 Guard 1: scroll listener causes ZERO forced layout while scrolling up/mid-history and caches reply bounds near bottom', () => {
  let nowTs = 10_000
  const listeners = new Map()
  let boxRectCalls = 0
  let replyRectCalls = 0
  let mdBodyQueries = 0

  const box = {
    id: 'chatMessages',
    scrollTop: 3200,
    scrollHeight: 4000,
    clientHeight: 600,
    dataset: { dshSession: 's-perf' },
    getBoundingClientRect() {
      boxRectCalls += 1
      return { top: 60, bottom: 660, height: 600 }
    },
    querySelectorAll(sel) {
      if (sel === '.bubble.assistant .md-body') {
        mdBodyQueries += 1
        return [{
          getBoundingClientRect() {
            replyRectCalls += 1
            // Reply occupies content y = [2800 .. 3650] inside scrollHeight=4000
            return {
              top: 60 + 2800 - box.scrollTop,
              bottom: 60 + 3650 - box.scrollTop,
              height: 850,
            }
          },
        }]
      }
      return []
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) || []
      list.push(fn)
      listeners.set(type, list)
    },
  }
  const emitBox = (type, evt = {}) => {
    for (const fn of listeners.get(type) || []) fn(evt)
  }
  const emitScroll = () => emitBox('scroll')

  const session = {
    id: 's-perf',
    hostId: 'm1',
    status: 'idle',
    sessionRev: 'rev-1',
    transcript: [
      { role: 'user', text: '做个长报告' },
      { role: 'assistant', text: 'x'.repeat(1200) },
    ],
  }

  const nav = createChatReadingAndNavController({
    getActiveSessionId: () => 's-perf',
    findSessionGlobal: () => ({ host: { hostId: 'm1' }, session }),
    getNormalizedSessions: () => [session],
    storage: createMemStorage(),
    documentRef: {
      body: { classList: { contains: c => c === 'mobile-chat-open', add() {}, remove() {} } },
      getElementById: id => (id === 'chatMessages' ? box : null),
      addEventListener() {},
    },
    windowRef: { innerWidth: 390, addEventListener() {} },
    now: () => nowTs,
  })

  // Pre-seed an auto 待续读 bookmark
  nav.readingBookmarks['s-perf'] = {
    mode: 'auto',
    scrollTop: 2900,
    scrollHeight: 4000,
    clientHeight: 600,
    replyOffsetTop: 100,
    savedAt: nowTs - 1000,
    sig: 'rev-1',
  }
  nav.setupChatScrollWatcher()
  nav.setLastChatScrollTop(3200)

  // 1) Scroll UP 30 consecutive frames -> MUST trigger ZERO forced layouts!
  emitBox('touchstart', { touches: [{ clientY: 500 }] })
  for (let i = 1; i <= 30; i += 1) {
    nowTs += 16
    box.scrollTop = 3200 - i * 40
    emitScroll()
  }
  assert.equal(boxRectCalls, 0, 'scrolling upward must not measure box rect')
  assert.equal(replyRectCalls, 0, 'scrolling upward must not measure reply rect')
  assert.equal(mdBodyQueries, 0, 'scrolling upward must not querySelectorAll(.bubble.assistant .md-body)')

  // 2) Scroll DOWN while still far from bottom (dist > 1400) for 20 frames -> STILL ZERO forced layouts!
  for (let i = 1; i <= 20; i += 1) {
    nowTs += 16
    box.scrollTop = 1200 + i * 30 // max 1800 -> dist = 4000 - 1800 - 600 = 1600 > 1400
    emitScroll()
  }
  assert.equal(boxRectCalls, 0, 'mid-history scroll must not measure box rect')
  assert.equal(replyRectCalls, 0, 'mid-history scroll must not measure reply rect')

  // 3) Scroll DOWN into bottom zone (dist <= 1400) across 30 consecutive frames -> measures ONCE and caches!
  for (let i = 0; i < 30; i += 1) {
    nowTs += 16
    box.scrollTop = 2100 + i * 35 // ends at 3115 -> viewport bottom = 3715 >= 3650 - 80 = 3570!
    emitScroll()
  }
  emitBox('touchend')
  assert.equal(mdBodyQueries, 1, 'must query .md-body at most ONCE per stable scrollHeight')
  assert.equal(boxRectCalls, 1, 'must measure box rect at most ONCE across 30 frames')
  assert.equal(replyRectCalls, 1, 'must measure reply rect at most ONCE across 30 frames')
  // And the synchronous bookmark clearing behavior from v1.0.7 Scenario 8 MUST still work!
  assert.equal(nav.readingBookmarks['s-perf'], undefined, 'reaching replyBottom - 80 still clears auto 待续读 immediately')

  // 4) Explicit cache invalidation refreshes measurement when DOM changes
  nav.readingBookmarks['s-perf'] = { mode: 'auto', scrollTop: 2900, scrollHeight: 4000, clientHeight: 600, savedAt: nowTs }
  nav.invalidateReplyBoundsCache()
  nowTs += 16
  emitBox('touchstart', { touches: [{ clientY: 500 }] })
  box.scrollTop = 3130
  emitScroll()
  emitBox('touchend')
  assert.equal(mdBodyQueries, 2, 'invalidateReplyBoundsCache forces fresh measurement on next near-bottom scroll')
})

test('v1.0.8 Guard 2: findSessionGlobal is O(1) across 75 sessions and syncSessionReadToServer deduplicates bursts', async () => {
  let clock = 50_000
  const postCalls = []
  let touchedUntouchedTranscript = 0

  const hosts = ['mac-1', 'mac-2', 'mac-3'].map((hostId, hIdx) => {
    const tasks = []
    for (let i = 0; i < 25; i += 1) {
      const id = `s-${hostId}-${i}`
      const isTarget = hostId === 'mac-2' && i === 12
      const task = {
        id,
        title: `Task ${id}`,
        status: i % 4 === 0 ? 'running' : 'idle',
        cwd: `/repo/${hostId}`,
        updatedAt: clock - (hIdx * 100 + i) * 1000,
        lastMessage: `Summary for ${id}`,
        msgCount: 4,
      }
      if (!isTarget) {
        Object.defineProperty(task, 'transcript', {
          enumerable: true,
          get() {
            touchedUntouchedTranscript += 1
            return [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'ok' }]
          },
        })
      } else {
        task.transcript = [
          { role: 'user', text: 'hello' },
          { role: 'assistant', text: 'target answer' },
        ]
      }
      tasks.push(task)
    }
    return {
      hostId,
      hostName: `Host ${hIdx + 1}`,
      online: true,
      activelyConnected: true,
      lastSeen: clock,
      bridgeState: { tasks },
      pendingCommands: [],
    }
  })

  const store = createSessionStore({
    getToken: () => 'tok-test',
    storage: createMemStorage(),
    apiFetch: async (url, opts) => {
      postCalls.push({ url, body: JSON.parse(opts.body) })
      return { ok: true }
    },
    now: () => clock,
  })
  store.setHubState({ hosts, sessionReadState: {} }, { reconcilePins: false })

  // 1) O(1) findSessionGlobal must NOT touch any of the 74 sibling tasks' transcripts!
  const found = store.findSessionGlobal('s-mac-2-12')
  assert.ok(found && found.session)
  assert.equal(found.session.id, 's-mac-2-12')
  assert.equal(found.session.hostName, 'Host 2')
  assert.equal(touchedUntouchedTranscript, 0, 'findSessionGlobal must normalize ONLY the matched session (O(1))')

  // Verify parity against full getNormalizedSessions()
  const all = store.getNormalizedSessions()
  const fromAll = all.find(s => s.id === 's-mac-2-12')
  assert.equal(found.session.status, fromAll.status)
  assert.equal(found.session.hasUnreadConclusion, fromAll.hasUnreadConclusion)
  assert.equal(found.session.msgCount, fromAll.msgCount)

  // 2) Rapid duplicate syncSessionReadToServer calls within 2.5s coalesce into 1 network POST
  store.syncSessionReadToServer('s-mac-2-12', 'rev:1')
  clock += 300
  store.syncSessionReadToServer('s-mac-2-12', 'rev:1')
  clock += 500
  store.syncSessionReadToServer('s-mac-2-12', 'rev:1')
  assert.equal(postCalls.length, 1, 'identical (sessionId, sig) within 2.5s should only POST once')

  // Different sig sends immediately
  clock += 100
  store.syncSessionReadToServer('s-mac-2-12', 'rev:2')
  assert.equal(postCalls.length, 2, 'new sig must POST immediately')
})

test('v1.0.8 Guard 3: incremental bubble DOM preserves earlier bubble nodes across streaming, chrome updates, appends, and revert toggle', () => {
  const box = makeMiniEl('div')
  box.id = 'chatMessages'
  const els = {
    chatMessages: box,
    chatTitle: makeMiniEl('div'),
    chatSub: makeMiniEl('div'),
    chatOfflineBanner: makeMiniEl('div'),
    chatAgyCliBanner: makeMiniEl('div'),
    chatFullscreen: makeMiniEl('div'),
  }
  const docRef = {
    body: makeMiniEl('body'),
    getElementById: id => els[id] || null,
    createElement: tag => makeMiniEl(tag),
  }

  let clock = 100_000
  const host = {
    hostId: 'm1',
    hostName: 'Mac',
    online: true,
    activelyConnected: true,
    lastSeen: clock,
    bridgeState: {
      antigravityPlugins: [{ dir: 'p1', name: 'p1', enabled: false, installed: true }],
    },
  }
  const session = {
    id: 'agy-ide:conv-1',
    hostId: 'm1',
    hostName: 'Mac',
    harness: 'antigravity-ide',
    title: 'Report',
    project: 'yangtze',
    status: 'running',
    sessionRev: 'rev-1',
    changedFiles: [],
    artifacts: [],
    approvalObj: null,
    transcript: [
      { role: 'user', stepIndex: 0, text: '生成 9 张图' },
      { role: 'assistant', text: '第一页图：\n![slide1](/tmp/s1.jpg)\n<agent-embed src="/tmp/w1.html" />' },
      { role: 'user', stepIndex: 2, text: '继续写第二段' },
      { role: 'assistant', text: '正在输出第 1 句' },
    ],
  }

  const hydratedTargets = []
  let pluginHydrateCalls = 0
  let cacheInvalidations = 0

  const renderer = createChatStageRenderer({
    getHubState: () => ({ hosts: [host] }),
    getActiveSessionId: () => session.id,
    getLangPref: () => 'zh',
    hasLoadedFullState: () => true,
    findSessionGlobal: () => ({ host, session }),
    invalidateReplyBoundsCache: () => { cacheInvalidations += 1 },
    hydrateInlineChatImages: async (_s, target) => { hydratedTargets.push(target) },
    hydrateAntigravityPluginCards: () => { pluginHydrateCalls += 1 },
    documentRef: docRef,
    windowRef: {},
    now: () => clock,
  })

  // Initial render
  renderer.renderActiveChatStage()
  const bubblesSlot = box.querySelector('[data-chat-slot="bubbles"]')
  const bottomSlot = box.querySelector('[data-chat-slot="bottom"]')
  assert.ok(bubblesSlot && bottomSlot, 'must initialize persistent top/bubbles/bottom slots')
  assert.equal(bubblesSlot.children.length, 4)
  const [orig0, orig1, orig2, orig3] = bubblesSlot.children
  assert.equal(hydratedTargets.length, 4)

  // 3a) Streaming tail update on assistant 3 -> bubbles 0..2 untouched, bubble 3 patched in-place!
  hydratedTargets.length = 0
  session.transcript[3].text = '正在输出第 1 句，补充更多内容...'
  renderer.renderActiveChatStage()
  assert.strictEqual(bubblesSlot.children[0], orig0)
  assert.strictEqual(bubblesSlot.children[1], orig1, 'media-heavy earlier assistant bubble must NOT be rebuilt')
  assert.strictEqual(bubblesSlot.children[2], orig2)
  assert.strictEqual(bubblesSlot.children[3], orig3, 'streaming tail assistant bubble patches in-place')
  assert.equal(hydratedTargets.length, 1, 'only the single streaming tail bubble should re-hydrate media')
  assert.strictEqual(hydratedTargets[0], orig3)

  // 3b) Chrome updates (changedFiles + artifacts + approval card) -> ZERO bubble mutations!
  hydratedTargets.length = 0
  session.changedFiles = [{ path: 'src/a.js', name: 'a.js', added: 10, removed: 2 }]
  session.artifacts = [{ path: '/tmp/walkthrough.md', name: 'walkthrough.md', kind: 'walkthrough' }]
  session.approvalObj = {
    code: 'ap-1',
    harness: 'antigravity-ide',
    toolName: 'run_command',
    commandLine: 'pnpm test',
    options: [{ index: 1, label: 'Yes' }, { index: 4, label: 'No' }],
  }
  renderer.renderActiveChatStage()
  assert.strictEqual(bubblesSlot.children[0], orig0)
  assert.strictEqual(bubblesSlot.children[1], orig1)
  assert.strictEqual(bubblesSlot.children[2], orig2)
  assert.strictEqual(bubblesSlot.children[3], orig3)
  assert.equal(hydratedTargets.length, 0, 'updating changedFiles/artifacts/approval must NOT re-hydrate any message bubble')
  assert.ok(bottomSlot.innerHTML.includes('Files With Changes'))
  assert.ok(bottomSlot.innerHTML.includes('pnpm test'))

  // 3c) Appending 2 new bubbles -> earlier 4 bubbles remain strictly identical!
  hydratedTargets.length = 0
  session.approvalObj = null
  session.transcript.push(
    { role: 'user', stepIndex: 4, text: '好，再加一页' },
    { role: 'assistant', text: '已新增一页' },
  )
  renderer.renderActiveChatStage()
  assert.equal(bubblesSlot.children.length, 6)
  assert.strictEqual(bubblesSlot.children[0], orig0)
  assert.strictEqual(bubblesSlot.children[1], orig1)
  assert.strictEqual(bubblesSlot.children[2], orig2)
  assert.strictEqual(bubblesSlot.children[3], orig3)
  assert.equal(hydratedTargets.length, 2, 'only the 2 newly appended bubbles should hydrate')

  // 3d) Task finishes (status running -> idle): user bubbles gain revert button, ALL assistant bubbles stay untouched!
  const orig5 = bubblesSlot.children[5]
  hydratedTargets.length = 0
  session.status = 'idle'
  renderer.renderActiveChatStage()
  assert.strictEqual(bubblesSlot.children[1], orig1, 'assistant media bubble stays untouched when revert buttons appear on user bubbles')
  assert.strictEqual(bubblesSlot.children[3], orig3, 'assistant bubble 3 stays untouched')
  assert.strictEqual(bubblesSlot.children[5], orig5, 'assistant bubble 5 stays untouched')
  assert.ok(bubblesSlot.children[0].classList.contains('user-bubble-group'), 'user bubble gained revert wrapper')

  // 3e) Steady-state SSE heartbeats (unchanged chatKey & antigravityPlugins) skip plugin card DOM scans!
  const pluginCallsBefore = pluginHydrateCalls
  for (let i = 0; i < 10; i += 1) {
    renderer.renderActiveChatStage()
  }
  assert.equal(pluginHydrateCalls, pluginCallsBefore, 'steady-state ticks must skip hydrateAntigravityPluginCards')
  host.bridgeState.antigravityPlugins[0].enabled = true
  renderer.renderActiveChatStage()
  assert.equal(pluginHydrateCalls, pluginCallsBefore + 1, 'plugin state change re-hydrates plugin cards once')
  assert.ok(cacheInvalidations >= 4, 'DOM mutations must invalidate scroll reply bounds cache')
})

test('v1.0.8 Guard 4: <agent-embed> inside #chatMessages lazy-loads via IntersectionObserver, outside #chatMessages loads immediately', async () => {
  const chatBox = makeMiniEl('div')
  chatBox.id = 'chatMessages'
  const bubbleEl = makeMiniEl('div')
  const embedInChat = makeMiniEl('div')
  embedInChat.className = 'md-agent-embed-card md-agent-embed-pending'
  embedInChat.setAttribute('data-agent-embed-path', '/tmp/chart.html')
  const stageInChat = makeMiniEl('div')
  stageInChat.className = 'md-agent-embed-stage is-loading'
  embedInChat.appendChild(stageInChat)
  bubbleEl.appendChild(embedInChat)
  chatBox.appendChild(bubbleEl)

  const drawerBody = makeMiniEl('div')
  drawerBody.id = 'inChatFileBody'
  const embedInDrawer = makeMiniEl('div')
  embedInDrawer.className = 'md-agent-embed-card md-agent-embed-pending'
  embedInDrawer.setAttribute('data-agent-embed-path', '/tmp/drawer-chart.html')
  const stageInDrawer = makeMiniEl('div')
  stageInDrawer.className = 'md-agent-embed-stage is-loading'
  embedInDrawer.appendChild(stageInDrawer)
  drawerBody.appendChild(embedInDrawer)

  const observed = []
  let observerCb = null
  class FakeIO {
    constructor(cb) { observerCb = cb }
    observe(node) { observed.push(node) }
    unobserve() {}
    disconnect() {}
  }

  const fetchedUrls = []
  const mediaCtrl = createInlineMediaController({
    getHubState: () => ({ mediaTicket: 'mt-1' }),
    apiFetch: async url => {
      fetchedUrls.push(String(url))
      return {
        ok: true,
        text: async () => '<div>Chart</div>',
        headers: { get: () => '' },
      }
    },
    documentRef: {
      getElementById: id => (id === 'chatMessages' ? chatBox : id === 'inChatFileBody' ? drawerBody : null),
      querySelector: () => null,
    },
    windowRef: {
      IntersectionObserver: FakeIO,
      addEventListener() {},
    },
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  const session = { id: 's1', hostId: 'm1', cwd: '/tmp' }
  await mediaCtrl.hydrateInlineChatImages(session, bubbleEl)
  assert.equal(observed.length, 1, 'off-screen embed inside #chatMessages should register with IntersectionObserver')
  assert.equal(fetchedUrls.length, 0, 'off-screen embed inside #chatMessages must NOT fetch until intersecting')

  // Simulate scrolling into view
  observerCb([{ isIntersecting: true, target: embedInChat }])
  await new Promise(r => setTimeout(r, 10))
  assert.equal(fetchedUrls.length, 1, 'intersecting embed fetches and mounts')
  assert.equal(embedInChat.dataset.agentEmbedReady, '1')

  // Standalone MD drawer outside #chatMessages must hydrate immediately
  await mediaCtrl.hydrateInlineChatImages(session, drawerBody)
  await new Promise(r => setTimeout(r, 10))
  assert.equal(fetchedUrls.length, 2, 'embed outside #chatMessages hydrates immediately')
  assert.equal(embedInDrawer.dataset.agentEmbedReady, '1')
})

test('v1.0.8 Guard 5: syncEngine coalesces in-flight forceFresh /api/state bursts within 2.5s window', async () => {
  let clock = 200_000
  let fetchCount = 0
  let resolveFetch = null
  const sync = createSyncEngine({
    getToken: () => 'tok-1',
    isDemoMode: false,
    apiFetch: async () => {
      fetchCount += 1
      await new Promise(r => { resolveFetch = r })
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, stateSeq: 10, hosts: [] }),
      }
    },
    applyHubState: () => {},
    renderAll: () => {},
    now: () => clock,
  })

  // 1) Start first fetch; 1.5s later while still downloading over cross-ocean RTT, a second forceFresh arrives -> coalesced!
  const p1 = sync.fetchState({ preferFull: true })
  await new Promise(r => setTimeout(r, 5))
  assert.equal(fetchCount, 1)
  clock += 1500
  const p2 = sync.fetchState({ forceFresh: true, preferFull: true })
  resolveFetch()
  await Promise.all([p1, p2])
  assert.equal(fetchCount, 1, 'forceFresh arriving 1.5s into an in-flight /api/state fetch must coalesce into 1 download')

  // 2) After >2.5s elapsed while in-flight, a forceFresh DOES schedule a follow-up fetch
  clock += 500
  const p3 = sync.fetchState({ preferFull: true })
  await new Promise(r => setTimeout(r, 5))
  assert.equal(fetchCount, 2)
  clock += 2600
  const p4 = sync.fetchState({ forceFresh: true, preferFull: true })
  const firstResolver = resolveFetch
  firstResolver()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(fetchCount, 3, 'forceFresh arriving after >2.5s into an in-flight fetch schedules a follow-up')
  resolveFetch()
  await Promise.all([p3, p4])
})
