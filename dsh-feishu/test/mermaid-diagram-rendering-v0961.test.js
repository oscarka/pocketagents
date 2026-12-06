import assert from 'node:assert/strict'
import test from 'node:test'
import { renderMarkdown } from '../../hub/web/src/utils/markdown.ts'
import {
  buildMermaidSvgDataUri,
  clearMermaidSvgCache,
  detectEffectiveMermaidTheme,
  hydrateMermaidDiagramsIn,
  openMermaidLightbox,
  toggleMermaidSource,
} from '../../hub/web/src/utils/mermaidRenderer.js'

test('v0.9.61 renderMarkdown emits interactive .mermaid-card for mermaid fences without affecting normal code blocks', () => {
  const md = [
    '## 一、整体联通思路',
    '```mermaid',
    'flowchart TB',
    '  U1["点转人工"] --> S1["校验 Token"]',
    '```',
    '```js',
    'console.log("hello")',
    '```',
  ].join('\n')

  const html = renderMarkdown(md)
  assert.match(html, /class="code-card mermaid-card is-loading"/)
  assert.match(html, /📊 Mermaid 图表/)
  assert.match(html, /onclick="openMermaidLightbox\(this\)"/)
  assert.match(html, /onclick="toggleMermaidSource\(this\)"/)
  assert.match(html, /<pre class="mermaid-src">flowchart TB/)
  // Normal JS code block stays standard code-card without mermaid-card class
  assert.match(html, /<div class="code-card"><div class="code-card-header"><span>js<\/span>/)
})

test('v0.9.61 buildMermaidSvgDataUri adds xmlns, padded viewBox, explicit dimensions, CDATA style, and preserves inner attrs', () => {
  const sampleSvg = '<svg id="m1" viewBox="0 0 600 400" width="100%" style="max-width:100%"><style>#m1 > g { fill: #111; }</style><g><rect width="100" height="40"/></g></svg>'
  const lightUri = buildMermaidSvgDataUri(sampleSvg, { theme: 'light' })
  assert.ok(lightUri.startsWith('data:image/svg+xml;charset=utf-8,'))
  const decodedLight = decodeURIComponent(lightUri.slice('data:image/svg+xml;charset=utf-8,'.length))
  assert.match(decodedLight, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(decodedLight, /width="648" height="448"/)
  assert.match(decodedLight, /fill="#ffffff"/)
  assert.match(decodedLight, /<rect width="100" height="40"\/>/, 'must never strip width/height from inner SVG shapes')
  assert.match(decodedLight, /<style><!\[CDATA\[#m1 > g \{ fill: #111; }\]\]><\/style>/)

  const darkUri = buildMermaidSvgDataUri(sampleSvg, { theme: 'dark' })
  const decodedDark = decodeURIComponent(darkUri.slice('data:image/svg+xml;charset=utf-8,'.length))
  assert.match(decodedDark, /fill="#0f172a"/)
})

test('v0.9.61 hydrateMermaidDiagramsIn caches rendered SVG, handles syntax error fallback cleanly, and bridges toggle/lightbox', async () => {
  clearMermaidSvgCache()

  const makeCard = code => {
    const classSet = new Set(['code-card', 'mermaid-card', 'is-loading'])
    const zoomBtn = { style: { display: 'none' } }
    const stage = {
      _html: '',
      _svg: null,
      get innerHTML() { return this._html },
      set innerHTML(val) {
        this._html = String(val || '')
        this._svg = this._html.includes('<svg')
          ? {
            outerHTML: this._html,
            style: {},
            removeAttribute() {},
          }
          : null
      },
      querySelector(sel) {
        return sel === 'svg' ? this._svg : null
      },
    }
    const srcEl = { textContent: code }
    const card = {
      isConnected: true,
      dataset: {},
      classList: {
        add(...cs) { cs.forEach(c => classSet.add(c)) },
        remove(...cs) { cs.forEach(c => classSet.delete(c)) },
        contains(c) { return classSet.has(c) },
        toggle(c) {
          if (classSet.has(c)) { classSet.delete(c); return false }
          classSet.add(c); return true
        },
      },
      querySelector(sel) {
        if (sel === 'pre.mermaid-src') return srcEl
        if (sel === '.mermaid-diagram-stage') return stage
        if (sel === '.mermaid-diagram-stage svg') return stage._svg
        if (sel === '.mermaid-zoom-btn') return zoomBtn
        return null
      },
    }
    stage.closest = sel => (sel === '.mermaid-card' ? card : null)
    zoomBtn.closest = sel => (sel === '.mermaid-card' ? card : null)
    return { card, stage, zoomBtn }
  }

  let initCalls = 0
  let renderCalls = 0
  const fakeMermaid = {
    initialize() { initCalls += 1 },
    async render(id, code) {
      renderCalls += 1
      if (code.includes('INVALID_SYNTAX')) throw new Error('syntax error')
      return { svg: `<svg id="${id}" viewBox="0 0 400 240"><text>OK</text></svg>` }
    },
  }

  const good1 = makeCard('flowchart TB\nA --> B')
  const container1 = { querySelectorAll: sel => (sel === '.mermaid-card' ? [good1.card] : []) }
  await hydrateMermaidDiagramsIn(container1, { theme: 'light', mermaidEngine: fakeMermaid })
  assert.equal(initCalls, 1)
  assert.equal(renderCalls, 1)
  assert.equal(good1.card.classList.contains('is-rendered'), true)
  assert.equal(good1.zoomBtn.style.display, 'inline-flex')

  // Second card with identical code & theme hits in-memory SVG cache with ZERO extra mermaid.render() calls!
  const good2 = makeCard('flowchart TB\nA --> B')
  const container2 = { querySelectorAll: sel => (sel === '.mermaid-card' ? [good2.card] : []) }
  await hydrateMermaidDiagramsIn(container2, { theme: 'light', mermaidEngine: fakeMermaid })
  assert.equal(renderCalls, 1, 'identical diagram must serve from SVG cache without re-rendering')
  assert.equal(good2.card.classList.contains('is-rendered'), true)

  // Toggle source button switches show-source & label
  const toggleBtn = { textContent: '</> 源码', closest: () => good2.card }
  toggleMermaidSource(toggleBtn)
  assert.equal(good2.card.classList.contains('show-source'), true)
  assert.equal(toggleBtn.textContent, '📊 看图')
  toggleMermaidSource(toggleBtn)
  assert.equal(good2.card.classList.contains('show-source'), false)
  assert.equal(toggleBtn.textContent, '</> 源码')

  // Opening lightbox passes crisp SVG data URI to openImageLightbox
  const opened = []
  const okOpen = openMermaidLightbox(good2.stage, opts => opened.push(opts))
  assert.equal(okOpen, true)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].alreadyOriginal, true)
  assert.ok(opened[0].src.startsWith('data:image/svg+xml;charset=utf-8,'))

  // Broken/streaming syntax falls back gracefully to source view (is-error) and removes stray error node
  let removedStray = 0
  const bad = makeCard('flowchart TB\nINVALID_SYNTAX')
  const containerBad = { querySelectorAll: sel => (sel === '.mermaid-card' ? [bad.card] : []) }
  await hydrateMermaidDiagramsIn(containerBad, {
    theme: 'dark',
    mermaidEngine: fakeMermaid,
    documentRef: {
      getElementById: () => ({ remove() { removedStray += 1 } }),
    },
  })
  assert.equal(bad.card.classList.contains('is-error'), true)
  assert.equal(bad.zoomBtn.style.display, 'none')
  assert.ok(removedStray >= 1, 'must clean up stray mermaid error container')

  // Theme detection checks data-theme first, then prefers-color-scheme
  assert.equal(
    detectEffectiveMermaidTheme({ documentElement: { getAttribute: () => 'dark' } }, {}),
    'dark',
  )
  assert.equal(
    detectEffectiveMermaidTheme({ documentElement: { getAttribute: () => 'light' } }, { matchMedia: () => ({ matches: true }) }),
    'light',
  )
  assert.equal(
    detectEffectiveMermaidTheme({ documentElement: { getAttribute: () => '' } }, { matchMedia: () => ({ matches: true }) }),
    'dark',
  )
})
