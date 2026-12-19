import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  isMarkdownFileName,
  guessExportMimeByName,
  isTextLikeMime,
  buildExportHtmlFileName,
  buildExportPdfFileName,
  describeFileKindLabel,
  stripMarkdownToPlainText,
  sanitizeExportedBodyHtml,
  buildStandaloneMarkdownHtml,
} from '../../hub/web/src/utils/fileExport.ts'
import {
  buildPdfFromJpegPages,
  parseMarkdownForPdf,
  tokenizeInlineMarkdown,
} from '../../hub/web/src/utils/markdownPdfExport.js'
import { createFileExportController } from '../../hub/web/src/media/file-export-controller.js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { renderMarkdown } from '../../hub/web/src/utils/markdown.ts'
import { prepareWorkspaceFileStream } from '../lib/workspace-ops.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

test('fileExport MIME & filename helpers cover documents, code, office, and media cleanly', () => {
  assert.equal(isMarkdownFileName('algo_voice_transcripts.md'), true)
  assert.equal(isMarkdownFileName('docs/README.MDX'), true)
  assert.equal(isMarkdownFileName('server.mjs'), false)

  assert.equal(guessExportMimeByName('algo_voice_transcripts.md'), 'text/markdown')
  assert.equal(guessExportMimeByName('report.html?mt=abc'), 'text/html')
  assert.equal(guessExportMimeByName('config.json'), 'application/json')
  assert.equal(guessExportMimeByName('metrics.csv'), 'text/csv')
  assert.equal(guessExportMimeByName('spec.pdf'), 'application/pdf')
  assert.equal(guessExportMimeByName('deck.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  assert.equal(guessExportMimeByName('script.ts'), 'text/plain')
  assert.equal(guessExportMimeByName('shot.png'), 'image/png')
  assert.equal(guessExportMimeByName('demo.mp4'), 'video/mp4')
  assert.equal(guessExportMimeByName('noext'), 'application/octet-stream')

  assert.equal(isTextLikeMime('text/markdown'), true)
  assert.equal(isTextLikeMime('application/json; charset=utf-8'), true)
  assert.equal(isTextLikeMime('application/pdf'), false)

  assert.equal(buildExportHtmlFileName('algo_voice_transcripts.md'), 'algo_voice_transcripts.html')
  assert.equal(buildExportHtmlFileName('/tmp/notes/plan.markdown'), 'plan.html')
  assert.equal(buildExportHtmlFileName('README'), 'README.html')

  assert.equal(buildExportPdfFileName('cloud_run_deployment_report.md'), 'cloud_run_deployment_report.pdf')
  assert.equal(buildExportPdfFileName('/tmp/notes/plan.markdown'), 'plan.pdf')
  assert.equal(buildExportPdfFileName('README'), 'README.pdf')
  assert.equal(buildExportPdfFileName('already.pdf'), 'already.pdf')

  assert.equal(describeFileKindLabel('algo_voice_transcripts.md', 'text'), 'Markdown 文档')
  assert.equal(describeFileKindLabel('index.html', 'text'), 'HTML 网页')
  assert.equal(describeFileKindLabel('controller.js', 'text'), '源码文件')
})

test('stripMarkdownToPlainText converts Markdown into clean paste-ready plain text', () => {
  const sample = [
    '# 纯算法语音清洗对照稿',
    '',
    '测试脚本：[algo_speech_pipeline.mjs](file:///Users/cc/repo/algo_speech_pipeline.mjs)',
    '官网文档：[PocketAgents](https://pocketagents.agentrun.vip/?demo=1) 与 **核心指标** `6.7ms`',
    '',
    '> [!NOTE] 这是一段引用说明',
    '> 第二行引用内容',
    '',
    '| 项目 | 耗时 |',
    '| :--- | ---: |',
    '| 语音清洗 | `6.7ms` |',
    '',
    '- [x] 已完成本地验证',
    '- 普通列表项 *斜体* 和 ~~删除线~~',
    '',
    '```js',
    'const ms = 6.7',
    '```',
    '',
    '<plugin-card catalog-id="antigravity-plugins-partners/plugin/cloudflare"></plugin-card>',
  ].join('\n')

  const plain = stripMarkdownToPlainText(sample)
  assert.match(plain, /^纯算法语音清洗对照稿/m)
  assert.match(plain, /测试脚本：algo_speech_pipeline\.mjs/)
  assert.doesNotMatch(plain, /file:\/\//)
  assert.match(plain, /PocketAgents \(https:\/\/pocketagents\.agentrun\.vip\/\?demo=1\)/)
  assert.match(plain, /核心指标 6\.7ms/)
  assert.doesNotMatch(plain, /\*\*|`|~~|plugin-card/)
  assert.match(plain, /这是一段引用说明/)
  assert.doesNotMatch(plain, /\[!NOTE\]/)
  assert.match(plain, /项目 \| 耗时/)
  assert.match(plain, /语音清洗 \| 6\.7ms/)
  assert.doesNotMatch(plain, /:---/)
  assert.match(plain, /☑ 已完成本地验证/)
  assert.match(plain, /• 普通列表项 斜体 和 删除线/)
  assert.match(plain, /const ms = 6\.7/)
})

test('buildStandaloneMarkdownHtml produces self-contained print-safe HTML with zero PocketAgents onclick leaks', () => {
  const md = [
    '# 测试文档 <demo>',
    '',
    '点击查看 [CHANGELOG.md](file:///Users/cc/deepseekharness-remote/CHANGELOG.md) 或 `hub/server.js`。',
    '',
    '```bash',
    'echo "hello"',
    '```',
  ].join('\n')
  const rendered = renderMarkdown(md) + '<script>alert(1)</script>'
  const cleanBody = sanitizeExportedBodyHtml(rendered)
  assert.doesNotMatch(cleanBody, /<script/i)
  assert.doesNotMatch(cleanBody, /\sonclick=/i)
  assert.doesNotMatch(cleanBody, /md-code-copy/)

  const doc = buildStandaloneMarkdownHtml({
    title: 'algo_voice_transcripts.md',
    renderedBodyHtml: rendered,
    sourcePath: 'docs/algo_voice_transcripts.md',
    exportedAt: '2026-11-20 18:50',
  })
  assert.match(doc, /^<!DOCTYPE html>/i)
  assert.match(doc, /<meta charset="UTF-8"/i)
  assert.match(doc, /@media print/)
  assert.match(doc, /algo_voice_transcripts\.md/)
  assert.match(doc, /docs\/algo_voice_transcripts\.md/)
  assert.doesNotMatch(doc, /<script/i)
  assert.doesNotMatch(doc, /openChatFileLink\(/i)
})

test('prepareWorkspaceFileStream emits document MIME types safely (redacted text + XSS-safe inline HTML)', async () => {
  const wsDir = await mkdtemp(join(tmpdir(), 'dsh-doc-mime-'))
  try {
    await writeFile(join(wsDir, 'notes.md'), '# Title\n\nOPENAI_API_KEY=sk-1234567890abcdef1234567890abcdef\n', 'utf8')
    await writeFile(join(wsDir, 'data.json'), '{"ok":true}\n', 'utf8')
    await writeFile(join(wsDir, 'preview.html'), '<h1>Hello</h1>', 'utf8')
    await writeFile(join(wsDir, 'manual.pdf'), Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x00, 0x0a]))

    const mdStream = await prepareWorkspaceFileStream(wsDir, 'notes.md', { download: true })
    assert.equal(mdStream.ok, true)
    assert.equal(mdStream.mime, 'text/markdown; charset=utf-8')
    assert.doesNotMatch(mdStream.buffer.toString('utf8'), /sk-1234567890/)

    const jsonStream = await prepareWorkspaceFileStream(wsDir, 'data.json', { download: true })
    assert.equal(jsonStream.ok, true)
    assert.equal(jsonStream.mime, 'application/json; charset=utf-8')

    // Inline .html stream stays text/plain to prevent same-origin HTML execution; download=true emits text/html
    const htmlInline = await prepareWorkspaceFileStream(wsDir, 'preview.html', { download: false })
    assert.equal(htmlInline.ok, true)
    assert.equal(htmlInline.mime, 'text/plain; charset=utf-8')

    const htmlDownload = await prepareWorkspaceFileStream(wsDir, 'preview.html', { download: true })
    assert.equal(htmlDownload.ok, true)
    assert.equal(htmlDownload.mime, 'text/html; charset=utf-8')

    const pdfStream = await prepareWorkspaceFileStream(wsDir, 'manual.pdf', { download: true })
    assert.equal(pdfStream.ok, true)
    assert.equal(pdfStream.mime, 'application/pdf')
  } finally {
    await rm(wsDir, { recursive: true, force: true })
  }
})

test('Unified file export UI wiring, iOS canShare fallback, sheet layering, and EN translations', async () => {
  const exportSrc = await readFile(new URL('../../hub/web/src/media/file-export-controller.js', import.meta.url), 'utf8')
  const previewSrc = await readFile(new URL('../../hub/web/src/media/file-preview-controller.js', import.meta.url), 'utf8')
  const controllerSrc = await readFile(new URL('../../hub/web/src/controller.js', import.meta.url), 'utf8')
  const sheetsSrc = await readFile(new URL('../../hub/web/src/components/Sheets.tsx', import.meta.url), 'utf8')
  const cssSrc = await readFile(new URL('../../hub/web/src/styles/app.css', import.meta.url), 'utf8')

  assert.match(sheetsSrc, /id="fileExportSheet"/)
  assert.match(sheetsSrc, /id="fileExportSheetBody"/)
  assert.match(sheetsSrc, /downloadFullscreenHtmlPreview/)

  assert.match(cssSrc, /#fileExportSheet\s*\{[^}]*z-index:\s*110/)
  assert.match(cssSrc, /#copyFallbackSheet\s*\{[^}]*z-index:\s*120/)

  assert.match(exportSrc, /function shareOrSaveBlob\(/)
  assert.match(exportSrc, /type:\s*'text\/plain'/)
  assert.match(exportSrc, /function openFileExportSheet\(/)
  assert.match(exportSrc, /function exportCurrentFileOriginal\(/)
  assert.match(exportSrc, /function exportCurrentMarkdownHtml\(/)
  assert.match(exportSrc, /function copyCurrentFileText\(/)
  assert.match(exportSrc, /function printCurrentMarkdownToPdf\(/)
  assert.match(previewSrc, /buildHeaderExportBtnHtml\(host\.hostId,\s*preview,\s*kind,\s*dlUrl,\s*mt,\s*true\)/)
  assert.match(previewSrc, /buildHeaderExportBtnHtml\(host\.hostId,\s*preview,\s*kind,\s*dlUrl,\s*mt,\s*false\)/)
  assert.match(controllerSrc, /createFileExportController\(/)

  assert.equal(translateZhStringToEn('📄 导出与分享文档'), '📄 Export & Share Document')
  assert.equal(translateZhStringToEn('复制纯文本（去格式）'), 'Copy Plain Text')
  assert.equal(translateZhStringToEn('打印 / 另存为 PDF'), 'Print / Save as PDF')
  assert.equal(translateZhStringToEn('导出 / 保存 PDF'), 'Export / Save as PDF')
})

test('parseMarkdownForPdf & tokenizeInlineMarkdown handle callouts, tables, carousel images, code, and rich inline runs', () => {
  const md = [
    '# 部署验收报告',
    '',
    '> [!IMPORTANT]',
    '> 全链路通过率 **100%**（接入 `tr_window`）',
    '',
    '---',
    '',
    '| 验收项 | 结果 | 状态 |',
    '| :--- | :--- | :---: |',
    '| 首页加载 | `HTTP 200` | PASS |',
    '',
    '````carousel',
    '![首页实拍](/tmp/hero.png)',
    '<!-- slide -->',
    '![移动端实拍](/tmp/mobile.png)',
    '````',
    '',
    '- [x] 检查 **安全项** 与 [deploy.sh](file:///Users/cc/deploy.sh)',
    '- 官网 https://pocketagents.agentrun.vip/?demo=1',
    '',
    '```bash',
    'npm run build',
    '```',
  ].join('\n')

  const blocks = parseMarkdownForPdf(md)
  assert.equal(blocks.some(b => b.type === 'heading' && b.level === 1 && b.text === '部署验收报告'), true)
  const callout = blocks.find(b => b.type === 'callout')
  assert.ok(callout)
  assert.equal(callout.kind, 'IMPORTANT')
  const table = blocks.find(b => b.type === 'table')
  assert.ok(table)
  assert.deepEqual(table.headers, ['验收项', '结果', '状态'])
  assert.deepEqual(table.aligns, ['left', 'left', 'center'])
  assert.equal(table.rows.length, 1)
  const images = blocks.filter(b => b.type === 'image')
  assert.equal(images.length, 2)
  assert.equal(images[0].src, '/tmp/hero.png')
  assert.equal(images[1].src, '/tmp/mobile.png')
  const list = blocks.find(b => b.type === 'list')
  assert.ok(list)
  assert.equal(list.items[0].checked, true)
  assert.equal(list.items[0].marker, '☑')
  const code = blocks.find(b => b.type === 'code')
  assert.ok(code)
  assert.equal(code.lang, 'bash')

  const runs = tokenizeInlineMarkdown('通过 **核心 `HTTP 200`** 见 [deploy.sh](file:///tmp/deploy.sh) 与 https://example.com')
  assert.equal(runs.some(r => r.bold && r.code && r.text === 'HTTP 200'), true)
  assert.equal(runs.some(r => r.code && r.text === 'deploy.sh'), true)
  assert.equal(runs.some(r => r.link && r.text === 'https://example.com'), true)
})

test('buildPdfFromJpegPages creates a standards-compliant multi-page PDF 1.4 readable by pdfjs-dist', async () => {
  // Minimal valid 1x1 JPEG image bytes (SOI..EOI)
  const tinyJpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
    'base64'
  )
  const pdfBytes = buildPdfFromJpegPages(
    [
      { bytes: new Uint8Array(tinyJpeg), width: 1, height: 1 },
      { bytes: new Uint8Array(tinyJpeg), width: 1, height: 1 },
    ],
    { title: '云端部署验收报告' }
  )

  assert.equal(Buffer.from(pdfBytes.slice(0, 8)).toString('ascii'), '%PDF-1.4')
  const tail = Buffer.from(pdfBytes.slice(pdfBytes.length - 16)).toString('ascii')
  assert.match(tail, /%%EOF/)

  const loadingTask = getDocument({ data: pdfBytes, verbosity: 0 })
  const pdfDoc = await loadingTask.promise
  try {
    assert.equal(pdfDoc.numPages, 2)
    const meta = await pdfDoc.getMetadata()
    assert.equal(meta?.info?.Title, '云端部署验收报告')
    assert.equal(meta?.info?.Creator, 'PocketAgents')
    const page1 = await pdfDoc.getPage(1)
    const vp = page1.getViewport({ scale: 1 })
    assert.ok(Math.abs(vp.width - 595.28) < 0.1)
    assert.ok(Math.abs(vp.height - 841.89) < 0.1)
  } finally {
    await pdfDoc.destroy()
  }
})

test('printCurrentMarkdownToPdf invokes native iOS Share Sheet with real application/pdf File and supports Tap #2 recovery', async () => {
  const sharedFiles = []
  let shareShouldFailFirst = true
  const toasts = []
  const closedSheets = []

  const tinyJpegDataUrl =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=='

  const fakeCtx = {
    setTransform() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    clip() {},
    drawImage() {},
    measureText(str) {
      return { width: String(str || '').length * 6 }
    },
  }
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext() {
      return fakeCtx
    },
    toDataURL() {
      return tinyJpegDataUrl
    },
  }
  const fakeDoc = {
    getElementById() {
      return null
    },
    querySelector() {
      return null
    },
    createElement(tag) {
      if (tag === 'canvas') return fakeCanvas
      return { style: {}, click() {}, remove() {} }
    },
    body: { appendChild() {} },
  }
  const fakeNav = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    canShare: ({ files }) => Array.isArray(files) && files.length === 1 && files[0].type === 'application/pdf',
    share: async ({ files }) => {
      if (shareShouldFailFirst) {
        shareShouldFailFirst = false
        const err = new Error('Gesture expired')
        err.name = 'NotAllowedError'
        throw err
      }
      sharedFiles.push(...files)
    },
  }

  const ctrl = createFileExportController({
    getPinnedPreviewTarget: () => ({
      name: 'cloud_run_deployment_report.md',
      relPath: 'docs/cloud_run_deployment_report.md',
      kind: 'text',
      content: '# 验收报告\n\n> [!TIP]\n> 部署成功 `HTTP 200`\n',
      truncated: false,
    }),
    openSheet() {},
    closeSheet: id => closedSheets.push(id),
    showToast: msg => toasts.push(msg),
    documentRef: fakeDoc,
    navigatorRef: fakeNav,
  })

  ctrl.openFileExportSheet('host-1', true)

  const titleEl = { textContent: '导出 / 保存 PDF' }
  const fakeBtn = {
    dataset: {},
    disabled: false,
    classList: { contains: cls => cls === 'file-export-action-btn' },
    querySelector: () => titleEl,
  }

  // Tap #1 triggers NotAllowedError -> arms Tap #2 without closing sheet
  await ctrl.printCurrentMarkdownToPdf(fakeBtn)
  assert.ok(fakeBtn.__readyShareFile, 'Tap #1 NotAllowedError should cache generated PDF File for Tap #2')
  assert.equal(fakeBtn.__readyShareFile.name, 'cloud_run_deployment_report.pdf')
  assert.equal(fakeBtn.__readyShareFile.type, 'application/pdf')
  assert.equal(closedSheets.length, 0)
  assert.match(titleEl.textContent, /已就绪/)

  // Tap #2 invokes navigator.share synchronously with cached PDF File and closes sheet
  await ctrl.printCurrentMarkdownToPdf(fakeBtn)
  assert.equal(sharedFiles.length, 1)
  assert.equal(sharedFiles[0].name, 'cloud_run_deployment_report.pdf')
  assert.equal(sharedFiles[0].type, 'application/pdf')
  assert.equal(closedSheets[0], 'fileExportSheet')
})
