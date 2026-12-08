import test from 'node:test'
import assert from 'node:assert/strict'
import { extractAntigravitySummaryProtoEntry } from '../lib/antigravity/session-loader.js'
import { parseAntigravityTranscript } from '../lib/antigravity/transcript-parser.js'
import { parseAntigravityUserInput } from '../lib/antigravity/approval-and-tools.js'

function encodeVarint(n) {
  const bytes = []
  let v = n >>> 0
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  bytes.push(v)
  return Buffer.from(bytes)
}

function encodePbString(fieldTag, str) {
  const b = Buffer.from(str, 'utf8')
  return Buffer.concat([Buffer.from([fieldTag]), encodeVarint(b.length), b])
}

function buildMapEntry(convId, valueBytes) {
  const keyPart = encodePbString(0x0a, convId)
  const valPart = Buffer.concat([Buffer.from([0x12]), encodeVarint(valueBytes.length), valueBytes])
  const entry = Buffer.concat([keyPart, valPart])
  return Buffer.concat([Buffer.from([0x0a]), encodeVarint(entry.length), entry])
}

test('v0967 1: extractAntigravitySummaryProtoEntry respects exact protobuf value boundaries and marks outside-of-project as 无项目 without stealing neighbor workspace', () => {
  const noWsId = '2af61c09-ebc2-40ea-ab2a-e7b9af218abf'
  const neighborId = '737825f2-7d41-4e22-96da-499285fcf044'
  const parentId = 'e5b8d936-c3cb-4634-bfac-83fed58c8f1b'
  const subagentId = '3400ab59-4d95-4a29-83a6-a7401131e954'

  // 1. Subagent record appearing earlier referencing parentId via field 5 (0x2a <len> <parentId>)
  const subVal = Buffer.concat([
    encodePbString(0x0a, 'Subagent Audit'),
    encodePbString(0x2a, parentId),
    encodePbString(0x32, 'file:///Users/cc/wrong-subagent-ws'),
  ])
  // 2. outside-of-project conversation (short record, no file:/// URI)
  const noWsVal = Buffer.concat([
    encodePbString(0x0a, 'Legacy OA System File Upload'),
    encodePbString(0x3a, 'outside-of-project'),
  ])
  // 3. Neighbor conversation right after it with file:///Users/cc/productprice
  const neighborVal = Buffer.concat([
    encodePbString(0x0a, 'Product Price Analysis'),
    encodePbString(0x32, 'file:///Users/cc/productprice'),
  ])
  // 4. Parent conversation itself
  const parentVal = Buffer.concat([
    encodePbString(0x0a, 'PocketAgents Main'),
    encodePbString(0x32, 'file:///Users/cc/deepseekharness-remote'),
  ])

  const pbBuf = Buffer.concat([
    buildMapEntry(subagentId, subVal),
    buildMapEntry(noWsId, noWsVal),
    buildMapEntry(neighborId, neighborVal),
    buildMapEntry(parentId, parentVal),
  ])

  const noWsRes = extractAntigravitySummaryProtoEntry(pbBuf, noWsId)
  assert.ok(noWsRes)
  assert.equal(noWsRes.title, 'Legacy OA System File Upload')
  assert.equal(noWsRes.outsideProject, true)
  assert.deepEqual(noWsRes.workspace, { cwd: '', project: '无项目', noWorkspace: true })

  const neighborRes = extractAntigravitySummaryProtoEntry(pbBuf, neighborId)
  assert.ok(neighborRes)
  assert.equal(neighborRes.title, 'Product Price Analysis')
  assert.equal(neighborRes.outsideProject, false)
  assert.deepEqual(neighborRes.workspace, { cwd: '/Users/cc/productprice', project: 'productprice' })

  // Must match parentId's OWN map entry, NOT the earlier subagent's parent_conversation_id reference
  const parentRes = extractAntigravitySummaryProtoEntry(pbBuf, parentId)
  assert.ok(parentRes)
  assert.equal(parentRes.title, 'PocketAgents Main')
  assert.deepEqual(parentRes.workspace, {
    cwd: '/Users/cc/deepseekharness-remote',
    project: 'deepseekharness-remote',
  })
})

test('v0967 2: parseAntigravityUserInput ignores unrelated Active Document tabs and transcript keeps 无项目 locked across tool calls and tab switches', () => {
  const userInputWithActiveDoc = [
    '<USER_REQUEST>',
    '帮我看一下这个上传接口',
    '</USER_REQUEST>',
    '<ADDITIONAL_METADATA>',
    'The user\'s current state is as follows:',
    'Active Document: /Users/cc/doctor-chat/README.md (LANGUAGE_MARKDOWN)',
    '</ADDITIONAL_METADATA>',
  ].join('\n')

  const parsedInput = parseAntigravityUserInput(userInputWithActiveDoc)
  assert.equal(parsedInput.boundWs, null)
  assert.equal(parsedInput.inferredWs, null, 'Active Document tab must NOT hijack workspace inference')

  const nowIso = new Date().toISOString()
  const jsonl = [
    JSON.stringify({
      step_index: 1,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: nowIso,
      content: userInputWithActiveDoc,
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: nowIso,
      content: '正在核查',
      tool_calls: [
        {
          id: 'tc-1',
          name: 'read_file',
          arguments: JSON.stringify({ Path: '/Users/cc/productprice/index.js' }),
        },
      ],
    }),
    JSON.stringify({
      step_index: 3,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: nowIso,
      content: [
        '<USER_REQUEST>',
        '再看看另一个文件',
        '</USER_REQUEST>',
        '<ADDITIONAL_METADATA>',
        'Active Document: /Users/cc/bme688/main.c (LANGUAGE_C)',
        '</ADDITIONAL_METADATA>',
      ].join('\n'),
    }),
  ].join('\n')

  const parsed = parseAntigravityTranscript(jsonl, {
    conversationId: '2af61c09-ebc2-40ea-ab2a-e7b9af218abf',
    nativeTitle: 'Legacy OA System File Upload',
    nativeWorkspace: { cwd: '', project: '无项目', noWorkspace: true },
  })
  assert.ok(parsed)
  assert.equal(parsed.project, '无项目', 'No-workspace conversation must stay stably labeled 无项目')
  assert.equal(parsed.cwd, '', 'No-workspace conversation must not fall back to daemon process.cwd()')
})
