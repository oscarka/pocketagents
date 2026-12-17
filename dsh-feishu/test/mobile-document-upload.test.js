import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  detectAttachmentFormat,
  persistCommandAttachments,
  readWorkspaceFile,
  MAX_SINGLE_ATTACHMENT_BYTES,
} from '../lib/workspace-ops.js'
import { HubCore } from '../../hub/hub-core.js'
import {
  createOutboxAndDraftsController,
  isImageAttachmentFile,
  getAttachmentFileIcon,
} from '../../hub/web/src/chat/outbox-and-drafts.js'
import { parseUserMessageAndMedia } from '../../hub/web/src/chat/chat-stage-renderer.js'
import { extractLastUserPromptAndMedia } from '../../hub/web/src/triage-deck.js'

function makeMemoryStorage() {
  const store = new Map()
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: k => { store.delete(k) },
    _raw: store,
  }
}

test('detectAttachmentFormat accurately classifies PDF, DOCX, PPTX, legacy Office, extensionless UTF-8 text, images, and blocks executables', () => {
  const pdfBuf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n', 'latin1')
  assert.deepEqual(detectAttachmentFormat(pdfBuf, 'application/pdf', '陆傲检查报告.pdf'), {
    ext: '.pdf',
    mime: 'application/pdf',
    isImage: false,
  })
  // Even if browser omitted MIME or filename extension, %PDF- magic still yields .pdf (never .jpg!)
  assert.equal(detectAttachmentFormat(pdfBuf, '', '检查报告').ext, '.pdf')
  assert.equal(detectAttachmentFormat(pdfBuf, '', '检查报告').isImage, false)

  // OOXML ZIP header (PK\x03\x04) for DOCX / PPTX / XLSX
  const zipMagic = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00, 0x00, 0x00])
  assert.equal(detectAttachmentFormat(zipMagic, '', '扬子江药业集团发展情况.docx').ext, '.docx')
  assert.equal(detectAttachmentFormat(zipMagic, '', 'ofo汇报.pptx').ext, '.pptx')
  assert.equal(detectAttachmentFormat(zipMagic, '', '预算表.xlsx').ext, '.xlsx')
  assert.equal(detectAttachmentFormat(zipMagic, '', 'ofo汇报.pptx').isImage, false)

  // Legacy OLE2 (.doc / .ppt / .xls)
  const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00])
  assert.equal(detectAttachmentFormat(ole2, 'application/vnd.ms-powerpoint', 'deck.ppt').ext, '.ppt')
  assert.equal(detectAttachmentFormat(ole2, 'application/msword', 'plan.doc').ext, '.doc')

  // Extensionless iOS Files plain text (e.g. "文本")
  const txtBuf = Buffer.from('这是一段手机端上传的纯文本说明\n第二行', 'utf8')
  const txtRes = detectAttachmentFormat(txtBuf, '', '文本')
  assert.equal(txtRes.ext, '.txt')
  assert.equal(txtRes.isImage, false)

  // Dangerous executables are strictly blocked
  const blocked = detectAttachmentFormat(Buffer.from('echo hi'), 'text/x-shellscript', 'evil.sh')
  assert.equal(blocked.blocked, true)
  assert.equal(detectAttachmentFormat(Buffer.from('MZ'), '', 'installer.exe').blocked, true)
  assert.equal(detectAttachmentFormat(Buffer.from('dmg'), '', 'app.dmg').blocked, true)
})

test('persistCommandAttachments saves PDF/DOCX/PPTX with real extensions, keeps imagePaths image-only, enriches prompt, and allows .dsh-uploads readback', async () => {
  assert.equal(MAX_SINGLE_ATTACHMENT_BYTES, 20 * 1024 * 1024)
  const root = await mkdtemp(join(tmpdir(), 'dsh-doc-upload-'))
  try {
    const pdfBuf = Buffer.from('%PDF-1.7\n%mock-report\n', 'latin1')
    const pptxBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00])
    const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII='

    // 1. Pure documents batch
    const docRes = await persistCommandAttachments(
      [
        { name: '陆傲检查报告.pdf', mimeType: 'application/pdf', dataBase64: pdfBuf.toString('base64') },
        { name: 'ofo方案.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', dataBase64: pptxBuf.toString('base64') },
      ],
      { cwd: root, dshHome: root, now: 1797434000000 },
    )
    assert.equal(docRes.ok, true)
    assert.equal(docRes.savedFiles.length, 2)
    assert.equal(docRes.imagePaths.length, 0, 'non-image documents must NOT be passed to image-only harness flags')
    assert.equal(docRes.filePaths.length, 2)
    assert.ok(docRes.savedFiles[0].path.endsWith('.pdf'))
    assert.ok(docRes.savedFiles[1].path.endsWith('.pptx'))
    assert.ok(existsSync(docRes.savedFiles[0].path))
    const st = await stat(docRes.savedFiles[0].path)
    assert.equal(st.mode & 0o111, 0, 'uploaded file must never be executable')

    const docPrompt = docRes.enrichPrompt('帮我总结这两份材料')
    assert.match(docPrompt, /\[手机端上传文件附件 \(2 个\)/)
    assert.ok(docPrompt.includes('手机上传文件 1 (陆傲检查报告.pdf):'))
    assert.ok(docPrompt.includes('手机上传文件 2 (ofo方案.pptx):'))

    // Verify frontend chat bubble parser extracts document chips cleanly and strips boilerplate
    const parsedDoc = parseUserMessageAndMedia({ text: docPrompt })
    assert.equal(parsedDoc.text, '帮我总结这两份材料')
    assert.equal(parsedDoc.mediaItems.length, 0)
    assert.equal(parsedDoc.fileItems.length, 2)
    assert.equal(parsedDoc.fileItems[0].label, '陆傲检查报告.pdf')
    assert.equal(parsedDoc.fileItems[0].primaryPath, docRes.savedFiles[0].path)
    assert.equal(parsedDoc.fileItems[1].label, 'ofo方案.pptx')

    // Verify triage-deck summary strips uploaded file boilerplate cleanly
    const triageSummary = extractLastUserPromptAndMedia([{ role: 'user', text: docPrompt }])
    assert.equal(triageSummary.text, '帮我总结这两份材料')
    assert.equal(triageSummary.fileCount, 2)

    // 2. Mixed image + PDF batch
    const mixRes = await persistCommandAttachments(
      [
        { name: 'screen.png', mimeType: 'image/png', dataBase64: pngB64 },
        { name: '扬子江药业集团发展情况.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataBase64: pptxBuf.toString('base64') },
      ],
      { cwd: root, dshHome: root, now: 1797434001000 },
    )
    assert.equal(mixRes.ok, true)
    assert.equal(mixRes.imagePaths.length, 1, 'only true image enters imagePaths')
    assert.ok(mixRes.imagePaths[0].endsWith('.png'))
    assert.equal(mixRes.filePaths.length, 2)
    const mixPrompt = mixRes.enrichPrompt('对照截图和 Word 文档检查')
    assert.match(mixPrompt, /\[手机端上传附件 \(2 个\)/)
    const parsedMix = parseUserMessageAndMedia({ text: mixPrompt })
    assert.equal(parsedMix.text, '对照截图和 Word 文档检查')
    assert.equal(parsedMix.mediaItems.length, 1)
    assert.equal(parsedMix.fileItems.length, 1)
    assert.equal(parsedMix.fileItems[0].label, '扬子江药业集团发展情况.docx')

    // 3. Rejects executable upload cleanly
    const blockedRes = await persistCommandAttachments(
      [{ name: 'run.sh', mimeType: 'text/plain', dataBase64: Buffer.from('#!/bin/sh\nrm -rf /').toString('base64') }],
      { cwd: root, dshHome: root },
    )
    assert.equal(blockedRes.ok, false)
    assert.equal(blockedRes.savedFiles.length, 0)
    assert.match(blockedRes.error, /安全策略拒绝/)

    // 4. Uploaded PDF & PPTX inside .dsh-uploads are readable back via readWorkspaceFile
    const readBack = await readWorkspaceFile(root, docRes.savedFiles[0].path)
    assert.equal(readBack.ok, true)
    assert.equal(readBack.ext, '.pdf')
    const readBackPptx = await readWorkspaceFile(root, docRes.savedFiles[1].path)
    assert.equal(readBackPptx.ok, true)
    assert.equal(readBackPptx.ext, '.pptx')
    const diskBytes = await readFile(docRes.savedFiles[0].path)
    assert.ok(diskBytes.subarray(0, 5).toString('ascii') === '%PDF-')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('HubCore accepts 12MB+ PDF attachments for upgraded daemons and guards legacy daemons against corruption', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-hub-doc-cap-'))
  try {
    const hub = new HubCore({ stateFile: join(root, 'hub-state.json') })

    // Legacy v1.0.7 daemon: sends supportsCommandAck: true, no supportsFileAttachments
    hub.handleHeartbeat({
      hostId: 'mac-legacy',
      hostName: 'Legacy Mini',
      supportsCommandAck: true,
      bridgeState: { tasks: [], approvals: [], workspaces: [] },
    })
    const legacyPdfRes = hub.queueCommand('mac-legacy', {
      type: 'prompt',
      agentId: 's1',
      text: '看 PDF',
      attachments: [
        { name: 'report.pdf', mimeType: 'application/pdf', dataBase64: Buffer.from('%PDF-1.7').toString('base64') },
      ],
    })
    assert.equal(legacyPdfRes.ok, false)
    assert.match(legacyPdfRes.error, /升级电脑端/)

    // Legacy daemon still accepts normal small images cleanly
    const legacyImgRes = hub.queueCommand('mac-legacy', {
      type: 'prompt',
      agentId: 's1',
      text: '看图',
      attachments: [{ name: 'shot.jpg', mimeType: 'image/jpeg', dataBase64: 'AAAA' }],
    })
    assert.equal(legacyImgRes.ok, true)

    // Upgraded daemon: supportsFileAttachments: true accepts 12MB PDF (~16MB base64)
    hub.handleHeartbeat({
      hostId: 'mac-new',
      hostName: 'Upgraded Mac',
      supportsCommandAck: true,
      supportsFileAttachments: true,
      bridgeState: { tasks: [], approvals: [], workspaces: [] },
    })
    const twelveMbBase64 = 'A'.repeat(16_000_000)
    const bigPdfRes = hub.queueCommand('mac-new', {
      type: 'prompt',
      agentId: 's2',
      text: '分析检查报告',
      attachments: [
        { name: '陆傲检查报告.pdf', mimeType: 'application/pdf', dataBase64: twelveMbBase64 },
      ],
    })
    assert.equal(bigPdfRes.ok, true)
    assert.equal(bigPdfRes.command.attachmentCount, 1)

    // Over 20MB single attachment is rejected cleanly
    const hugeRes = hub.queueCommand('mac-new', {
      type: 'prompt',
      agentId: 's2',
      text: '超大文件',
      attachments: [
        { name: 'huge.pdf', mimeType: 'application/pdf', dataBase64: 'A'.repeat(28_000_001) },
      ],
    })
    assert.equal(hugeRes.ok, false)
    assert.equal(hugeRes.statusCode, 413)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  }
})

test('Frontend outbox-and-drafts accepts PDF/Word/PPT, renders file cards, blocks executables, and protects sessionStorage quota', async () => {
  const sessionSt = makeMemoryStorage()
  const localSt = makeMemoryStorage()
  const toasts = []
  let stripHtml = ''
  const stripEl = {
    style: {},
    set innerHTML(v) { stripHtml = String(v) },
    get innerHTML() { return stripHtml },
  }
  const docStub = {
    getElementById: id => (id === 'composerAttachmentsStrip' ? stripEl : null),
  }

  const outbox = createOutboxAndDraftsController({
    getActiveSessionId: () => 'sess-doc',
    sessionStorageRef: sessionSt,
    localStorageRef: localSt,
    documentRef: docStub,
    showToast: msg => toasts.push(msg),
    compressImage: async file => ({
      name: file.name,
      mimeType: 'image/jpeg',
      dataBase64: 'IMG_B64',
      sizeBytes: 1200,
      previewUrl: 'data:image/jpeg;base64,IMG_B64',
    }),
  })

  assert.equal(isImageAttachmentFile({ name: 'report.pdf', type: 'application/pdf' }), false)
  assert.equal(isImageAttachmentFile({ name: 'photo.jpg', type: 'image/jpeg' }), true)
  assert.equal(getAttachmentFileIcon('陆傲检查报告.pdf'), '📕')
  assert.equal(getAttachmentFileIcon('扬子江.docx'), '📘')
  assert.equal(getAttachmentFileIcon('ofo.pptx'), '📊')
  assert.equal(getAttachmentFileIcon('预算.xlsx'), '📗')

  const pdfBytes = Buffer.from('%PDF-1.7\nhello world')
  const fakePdfFile = {
    name: '陆傲检查报告.pdf',
    type: 'application/pdf',
    size: pdfBytes.length,
    arrayBuffer: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength),
  }
  const fakeExeFile = {
    name: 'setup.exe',
    type: 'application/x-msdownload',
    size: 128,
    arrayBuffer: async () => new ArrayBuffer(128),
  }

  await outbox.addFilesToComposer([fakePdfFile, fakeExeFile], 'chat')
  const list = outbox.getAttachmentList('chat', 'sess-doc')
  assert.equal(list.length, 1)
  assert.equal(list[0].kind, 'file')
  assert.equal(list[0].name, '陆傲检查报告.pdf')
  assert.equal(Buffer.from(list[0].dataBase64, 'base64').toString('utf8'), '%PDF-1.7\nhello world')
  assert.ok(stripHtml.includes('attachment-file-card'))
  assert.ok(stripHtml.includes('📕'))
  assert.ok(stripHtml.includes('陆傲检查报告.pdf'))
  assert.ok(toasts.some(t => t.includes('不支持上传可执行或脚本文件')))
  assert.ok(toasts.some(t => t.includes('已添加 1 个文件')))

  // Verify large (>2MB base64) attachment skips sessionStorage base64 write instead of blowing 5MB quota
  const bigFakePdf = {
    name: 'large-deck.pptx',
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    size: 3 * 1024 * 1024,
    arrayBuffer: async () => new Uint8Array(3 * 1024 * 1024).buffer,
  }
  await outbox.addFilesToComposer([bigFakePdf], 'chat')
  assert.equal(outbox.getAttachmentList('chat', 'sess-doc').length, 2, 'large file remains in memory for sending')
  assert.equal(sessionSt.getItem('dsh_attach_v1_sess-doc'), null, 'large base64 payload must not bloat sessionStorage')
})
