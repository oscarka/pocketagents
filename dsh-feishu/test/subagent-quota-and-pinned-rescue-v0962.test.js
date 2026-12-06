import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fastScanBrainDirs } from '../../dsh-turbo/index.js'
import { loadAntigravityIdeSessions } from '../lib/antigravity/session-loader.js'
import { sessionParseCache, subagentDetectCache } from '../lib/antigravity/shared-utils.js'

async function writeTranscript(brainDir, convId, lines, mtimeSec) {
  const logsDir = join(brainDir, convId, '.system_generated', 'logs')
  await mkdir(logsDir, { recursive: true })
  const filePath = join(logsDir, 'transcript.jsonl')
  await writeFile(filePath, `${lines.map(l => JSON.stringify(l)).join('\n')}\n`, 'utf8')
  if (mtimeSec) {
    await utimes(filePath, mtimeSec, mtimeSec)
  }
  return filePath
}

function makeMainLines(text, tsIso) {
  return [
    { step_index: 0, type: 'USER_INPUT', content: text, created_at: tsIso },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: `Reply to ${text}`, created_at: tsIso },
  ]
}

function makeSubagentLines(parentId, tsIso) {
  return [
    {
      step_index: 0,
      type: 'SYSTEM_MESSAGE',
      content: `<SYSTEM_MESSAGE>\n[Message] sender=${parentId} content=Do background research\n</SYSTEM_MESSAGE>`,
      created_at: tsIso,
    },
    { step_index: 1, type: 'PLANNER_RESPONSE', content: 'Subagent done', created_at: tsIso },
  ]
}

test('v0.9.62 Rust fastScanBrainDirs returns >40 dirs (default 500) and honors --max', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agy-turbo-scan-'))
  const brainDir = join(root, 'brain')
  await mkdir(brainDir, { recursive: true })
  try {
    const baseSec = Math.floor(Date.now() / 1000) - 5000
    for (let i = 0; i < 60; i += 1) {
      const id = `conv-${String(i).padStart(3, '0')}`
      await writeTranscript(brainDir, id, makeMainLines(`Task ${i}`, new Date((baseSec + i) * 1000).toISOString()), baseSec + i)
    }
    const fullScan = await fastScanBrainDirs([brainDir])
    if (fullScan) {
      assert.equal(fullScan.items.length, 60, 'default fast-scan must no longer truncate at 40')
      const cappedScan = await fastScanBrainDirs([brainDir], { maxItems: 15 })
      assert.equal(cappedScan.items.length, 15, 'explicit maxItems must cap cleanly')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.62 offline subagents take ZERO main-session slots, never pollute sessionParseCache, and archived sessions stay hidden', async () => {
  sessionParseCache.clear()
  subagentDetectCache.clear()
  const root = await mkdtemp(join(tmpdir(), 'agy-subagent-offline-'))
  const brainDir = join(root, 'brain')
  const annDir = join(root, 'annotations')
  await mkdir(brainDir, { recursive: true })
  await mkdir(annDir, { recursive: true })

  try {
    const nowSec = Math.floor(Date.now() / 1000)
    // 1) Very old pinned main session (rank ~60 by mtime)
    const oldPinnedId = 'pinned-minihealth-001'
    await writeTranscript(
      brainDir,
      oldPinnedId,
      makeMainLines('minihealth 邀请码测试平台', new Date((nowSec - 50000) * 1000).toISOString()),
      nowSec - 50000,
    )
    await writeFile(join(annDir, `${oldPinnedId}.pbtxt`), 'title:"minihealth邀请码测试平台" pinned:true\n', 'utf8')

    // 2) Recent archived session — MUST stay hidden even though it is fresh
    const archivedId = 'archived-recent-001'
    await writeTranscript(
      brainDir,
      archivedId,
      makeMainLines('旧的已归档会话', new Date((nowSec - 5) * 1000).toISOString()),
      nowSec - 5,
    )
    await writeFile(join(annDir, `${archivedId}.pbtxt`), 'title:"已归档会话" archived:true pinned:true\n', 'utf8')

    // 3) 12 older normal main sessions
    for (let i = 0; i < 12; i += 1) {
      const id = `main-session-${String(i).padStart(2, '0')}`
      const t = nowSec - 10000 + i * 10
      await writeTranscript(brainDir, id, makeMainLines(`Main session ${i}`, new Date(t * 1000).toISOString()), t)
    }

    // 4) 48 brand-new subagent directories (newer than all 12 main sessions!)
    for (let i = 0; i < 48; i += 1) {
      const id = `subagent-burst-${String(i).padStart(2, '0')}`
      const t = nowSec - 500 + i
      await writeTranscript(brainDir, id, makeSubagentLines('main-session-11', new Date(t * 1000).toISOString()), t)
    }

    const sessions = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      maxSessions: 12,
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: async () => { throw new Error('offline') },
      homeDir: root,
    })

    const rawIds = sessions.map(s => s.rawId)
    assert.equal(sessions.length, 12, `Expected full 12 main sessions despite 48 newer subagents, got ${sessions.length}`)
    assert.ok(rawIds.includes(oldPinnedId), 'Old pinned session must be rescued directly from disk')
    assert.ok(!rawIds.includes(archivedId), 'Archived session must remain hidden')
    assert.ok(rawIds.every(id => !id.startsWith('subagent-burst-')), 'No subagent may appear in main session list')

    // Subagents must be recorded in subagentDetectCache and NEVER occupy sessionParseCache
    for (const cachedKey of sessionParseCache.keys()) {
      assert.ok(!cachedKey.startsWith('subagent-burst-'), `Subagent ${cachedKey} must not pollute sessionParseCache`)
    }
    assert.ok(subagentDetectCache.size >= 40, `Expected offline subagents cached in subagentDetectCache, got ${subagentDetectCache.size}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.62 direct-ID disk rescue saves pinned sessions even when fastScanImpl only returned subagents', async () => {
  sessionParseCache.clear()
  subagentDetectCache.clear()
  const root = await mkdtemp(join(tmpdir(), 'agy-direct-rescue-'))
  const brainDir = join(root, 'brain')
  const annDir = join(root, 'annotations')
  await mkdir(brainDir, { recursive: true })
  await mkdir(annDir, { recursive: true })

  try {
    const nowSec = Math.floor(Date.now() / 1000)
    const pinnedId = '0c207017-rescue-test'
    await writeTranscript(
      brainDir,
      pinnedId,
      makeMainLines('minihealth 邀请码', new Date((nowSec - 20000) * 1000).toISOString()),
      nowSec - 20000,
    )
    await writeFile(join(annDir, `${pinnedId}.pbtxt`), 'title:"minihealth邀请码测试平台" pinned:true\n', 'utf8')

    // Create 40 subagents and simulate a truncated fastScanImpl that ONLY returned those 40 subagents
    const fakeScanItems = []
    for (let i = 0; i < 40; i += 1) {
      const subId = `sub-only-${i}`
      const t = nowSec - 100 + i
      const p = await writeTranscript(brainDir, subId, makeSubagentLines(pinnedId, new Date(t * 1000).toISOString()), t)
      fakeScanItems.push({ convId: subId, path: p, mtimeMs: t * 1000, size: 220 })
    }

    const sessions = await loadAntigravityIdeSessions({
      brainDirs: [brainDir],
      maxSessions: 20,
      fastScanImpl: async () => ({ ok: true, items: fakeScanItems }),
      execImpl: async () => ({ stdout: '' }),
      fetchImpl: async () => { throw new Error('offline') },
      homeDir: root,
    })

    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].rawId, pinnedId)
    assert.equal(sessions[0].title, 'minihealth邀请码测试平台')
    assert.equal(sessions[0].pinned, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
