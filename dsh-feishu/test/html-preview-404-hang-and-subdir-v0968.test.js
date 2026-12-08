import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  collectSessionCandidateRelPaths,
  createFilePreviewController,
  isHostAnsweredNotFound,
} from '../../hub/web/src/media/file-preview-controller.js'
import { buildSandboxedHtmlSrcdoc } from '../../hub/web/src/utils/html-sandbox.js'
import {
  openWorkspaceFileStream,
  readWorkspaceFileFastMeta,
} from '../lib/workspace-ops.js'
import { createHubServer } from '../../hub/server.js'
import { HubAgent } from '../lib/hub-agent.js'

test('v0.9.68 collectSessionCandidateRelPaths infers sub-repo path from exact suffix and sibling mentions', () => {
  const cwd = '/Users/no2/agent-mini'

  // Case 1: Session already mentioned sibling reports under minihealth-suite/report/ (exact real bug!)
  const sessionWithSiblings = {
    cwd,
    transcript: [
      {
        role: 'assistant',
        text: '上一轮报告在 [AUDIT-REPORT-v2.md](</Users/no2/agent-mini/minihealth-suite/report/AUDIT-REPORT-v2.md>)',
      },
      {
        role: 'assistant',
        text: '复核完成，请查看 `report/audit-report-v3.html`',
      },
    ],
  }
  const cands1 = collectSessionCandidateRelPaths(sessionWithSiblings, cwd, 'report/audit-report-v3.html')
  assert.equal(cands1[0], 'minihealth-suite/report/audit-report-v3.html')

  // Case 2: Newer message mentions exact full path — Tier 1 exact suffix ranks #1 ahead of other subdirs
  const sessionWithExact = {
    cwd,
    transcript: [
      { role: 'assistant', text: '参考 `other-repo/report/old.md`' },
      {
        role: 'assistant',
        text: '- [audit-report-v3.html](</Users/no2/agent-mini/minihealth-suite/report/audit-report-v3.html>)',
      },
    ],
  }
  const cands2 = collectSessionCandidateRelPaths(sessionWithExact, cwd, 'report/audit-report-v3.html')
  assert.equal(cands2[0], 'minihealth-suite/report/audit-report-v3.html')

  // Case 3: Never emits candidates for absolute paths or traversal attempts
  assert.deepEqual(collectSessionCandidateRelPaths(sessionWithExact, cwd, '/Users/no2/agent-mini/a.html'), [])
  assert.deepEqual(collectSessionCandidateRelPaths(sessionWithExact, cwd, '../secret.html'), [])
})

test('v0.9.68 isHostAnsweredNotFound distinguishes host 404 JSON from legacy route 404', () => {
  assert.equal(
    isHostAnsweredNotFound(404, { ok: false, status: 404, error: '文件或目录不存在', hostId: 'no2demac-mini' }),
    true,
  )
  assert.equal(isHostAnsweredNotFound(404, { ok: false, error: '文件或目录不存在' }), true)
  assert.equal(isHostAnsweredNotFound(404, { ok: false, error: 'Not found' }), false)
  assert.equal(isHostAnsweredNotFound(404, null), false)
  assert.equal(isHostAnsweredNotFound(504, { ok: false, error: 'timeout' }), false)
})

test('v0.9.68 openChatFileLink resolves sub-repo relative HTML path via session context and /fs/list without hanging', async () => {
  const htmlDoc = '<!doctype html><html><body><h1>Audit v3</h1><img src="figs/fig1.svg"></body></html>'
  const fetched = []
  let dispatchedCmds = 0
  let statePolls = 0

  const hostObj = {
    hostId: 'no2demac-mini',
    hostName: 'no2mini',
    bridgeState: {
      tasks: [
        {
          id: 'session-15169ac4',
          cwd: '/Users/no2/agent-mini',
          project: 'agent-mini',
          hostId: 'no2demac-mini',
          hostName: 'no2mini',
          transcript: [
            {
              role: 'assistant',
              text: '已生成 `minihealth-suite/report/AUDIT-REPORT-v2.md` 和 `report/audit-report-v3.html`',
            },
          ],
        },
      ],
    },
  }

  const docStub = {
    body: { classList: { add() {}, remove() {} } },
    getElementById() {
      return { style: {}, dataset: {}, textContent: '', innerHTML: '', classList: { add() {}, remove() {}, contains: () => false } }
    },
  }

  const ctrl = createFilePreviewController({
    isDemoMode: false,
    getHubState: () => ({ hosts: [hostObj], mediaTicket: 'mt1.demo' }),
    getActiveSessionId: () => 'session-15169ac4',
    findSessionGlobal: () => ({ host: hostObj, session: hostObj.bridgeState.tasks[0] }),
    apiFetch: async url => {
      const u = String(url)
      fetched.push(u)
      if (u.includes('/fs/stream?') && u.includes('path=report%2Faudit-report-v3.html')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ ok: false, status: 404, error: '文件或目录不存在', hostId: 'no2demac-mini' }),
        }
      }
      if (u.includes('/fs/stream?') && u.includes('path=minihealth-suite%2Freport%2Faudit-report-v3.html')) {
        return {
          ok: true,
          status: 200,
          text: async () => htmlDoc,
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: '文件或目录不存在', hostId: 'no2demac-mini' }) }
    },
    dispatchHostCommand: async () => {
      dispatchedCmds += 1
      return { ok: true }
    },
    fetchState: async () => {
      statePolls += 1
      return { ok: true }
    },
    documentRef: docStub,
    windowRef: {},
    locationRef: { origin: 'https://harness.agentrun.vip' },
  })

  await ctrl.openChatFileLink(encodeURIComponent('report/audit-report-v3.html'))

  assert.equal(dispatchedCmds, 0, 'must never fall back to legacy read_file command')
  assert.equal(statePolls, 0, 'must never trigger /api/state polling storm')
  assert.equal(fetched.length, 2, 'must hit direct 404 then immediate session-inferred candidate 200')
  const preview = ctrl.getPinnedPreviewTarget('no2demac-mini', true)
  assert.equal(preview.kind, 'text')
  assert.equal(preview.relPath, 'minihealth-suite/report/audit-report-v3.html')
  assert.equal(preview.content, htmlDoc)

  // Verify rewritten SVG asset uses the resolved sub-repo path!
  const built = buildSandboxedHtmlSrcdoc(preview.content, {
    hostId: 'no2demac-mini',
    relPath: preview.relPath,
    cwd: '/Users/no2/agent-mini',
    agentId: 'session-15169ac4',
    mediaTicket: 'mt1.demo',
    origin: 'https://harness.agentrun.vip',
  })
  assert.match(built, /path=minihealth-suite%2Freport%2Ffigs%2Ffig1\.svg/)
})

test('v0.9.68 clickRealFileEntry discovers top-level subdir via /fs/list on 404 and fails fast with error card when truly missing', async () => {
  const fetched = []
  let dispatchedCmds = 0
  let statePolls = 0
  const toasts = []

  const hostObj = {
    hostId: 'no2demac-mini',
    hostName: 'no2mini',
    bridgeState: { tasks: [{ id: 's1', cwd: '/Users/no2/agent-mini', project: 'agent-mini' }] },
  }

  const ctrl = createFilePreviewController({
    isDemoMode: false,
    getHubState: () => ({ hosts: [hostObj], mediaTicket: 'mt1.demo' }),
    getActiveSessionId: () => 's1',
    findSessionGlobal: () => ({ host: hostObj, session: hostObj.bridgeState.tasks[0] }),
    showToast: msg => toasts.push(String(msg)),
    apiFetch: async url => {
      const u = String(url)
      fetched.push(u)
      if (u.includes('/fs/list?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            entries: [
              { name: '.git', isDirectory: true },
              { name: 'node_modules', isDirectory: true },
              { name: 'minihealth-suite', isDirectory: true },
            ],
          }),
        }
      }
      if (u.includes('/fs/stream?') && u.includes('path=minihealth-suite%2Freport%2Faudit-report-v3.html')) {
        return { ok: true, status: 200, text: async () => '<html><body>Found via list</body></html>' }
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ ok: false, status: 404, error: '文件或目录不存在', hostId: 'no2demac-mini' }),
      }
    },
    dispatchHostCommand: async () => {
      dispatchedCmds += 1
      return { ok: true }
    },
    fetchState: async () => {
      statePolls += 1
      return { ok: true }
    },
  })

  // 1) Missing at root -> /fs/list discovers minihealth-suite -> succeeds cleanly
  await ctrl.clickRealFileEntry('no2demac-mini', 's1', '/Users/no2/agent-mini', 'report/audit-report-v3.html', false, true)
  const foundPrev = ctrl.getPinnedPreviewTarget('no2demac-mini', true)
  assert.equal(foundPrev.kind, 'text')
  assert.equal(foundPrev.relPath, 'minihealth-suite/report/audit-report-v3.html')
  assert.equal(dispatchedCmds, 0)
  assert.equal(statePolls, 0)

  // 2) Truly nonexistent HTML -> fails fast to error card with ZERO /fs/read, ZERO read_file cmd, ZERO /api/state storm!
  fetched.length = 0
  await ctrl.clickRealFileEntry('no2demac-mini', 's1', '/Users/no2/agent-mini', 'ghost/missing.html', false, true)
  const errPrev = ctrl.getPinnedPreviewTarget('no2demac-mini', true)
  assert.equal(errPrev.kind, 'error')
  assert.match(errPrev._loadError, /文件或目录不存在/)
  assert.equal(dispatchedCmds, 0, 'real host 404 must NEVER dispatch legacy read_file command')
  assert.equal(statePolls, 0, 'real host 404 must NEVER poll /api/state')
  assert.equal(
    fetched.some(u => u.includes('/fs/read')),
    false,
    'HTML host 404 must NEVER redundantly retry /fs/read',
  )
  assert.ok(toasts.some(t => t.includes('未找到文件')))
})

test('v0.9.68 workspace-ops resolves sub-repo relative paths safely while preserving symlink/sensitive-file blocks', async () => {
  const wsDir = await mkdtemp(join(tmpdir(), 'dsh-subdir-fallback-'))
  const outsideDir = await mkdtemp(join(tmpdir(), 'dsh-subdir-outside-'))
  try {
    await mkdir(join(wsDir, 'minihealth-suite', 'report', 'figs'), { recursive: true })
    await writeFile(
      join(wsDir, 'minihealth-suite', 'report', 'audit-report-v3.html'),
      '<html><body><h1>Report V3</h1><img src="figs/chart.svg"></body></html>',
      'utf8',
    )
    await writeFile(
      join(wsDir, 'minihealth-suite', 'report', 'figs', 'chart.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#2563eb"/></svg>',
      'utf8',
    )
    await writeFile(join(wsDir, 'minihealth-suite', '.env'), 'SECRET=123', 'utf8')
    await writeFile(join(outsideDir, 'escape.html'), '<html>escaped</html>', 'utf8')
    await symlink(join(outsideDir, 'escape.html'), join(wsDir, 'minihealth-suite', 'escape.html'))

    // 1) Fast meta read resolves `report/audit-report-v3.html` -> `minihealth-suite/report/audit-report-v3.html`
    const meta = await readWorkspaceFileFastMeta(wsDir, 'report/audit-report-v3.html')
    assert.equal(meta.ok, true)
    assert.equal(meta.relPath, 'minihealth-suite/report/audit-report-v3.html')
    assert.match(meta.content, /Report V3/)

    // 2) Stream resolves `report/audit-report-v3.html` and carries canonical relPath
    const stream = await openWorkspaceFileStream(wsDir, 'report/audit-report-v3.html')
    assert.equal(stream.ok, true)
    assert.equal(stream.relPath, 'minihealth-suite/report/audit-report-v3.html')
    assert.match(stream.buffer.toString('utf8'), /Report V3/)

    // 3) Hidden dotfiles and symlink escapes outside workspace MUST still be rejected!
    const envRead = await readWorkspaceFileFastMeta(wsDir, '.env')
    assert.equal(envRead.ok, false)
    const symRead = await readWorkspaceFileFastMeta(wsDir, 'escape.html')
    assert.equal(symRead.ok, false)
  } finally {
    await rm(wsDir, { recursive: true, force: true })
    await rm(outsideDir, { recursive: true, force: true })
  }
})

test('v0.9.68 Hub /fs/stream serves SVG as image/svg+xml ONLY for Sec-Fetch-Dest: image, keeps direct nav text/plain, and returns x-dsh-resolved-path', async () => {
  const wsDir = await mkdtemp(join(tmpdir(), 'dsh-svg-stream-'))
  const hubDir = await mkdtemp(join(tmpdir(), 'dsh-svg-hub-'))
  const svgBody = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="#0ea5e9"/></svg>'
  const htmlBody = '<!doctype html><html><body><h1>V3</h1><img src="figs/c1.svg"></body></html>'
  let agent = null
  try {
    await mkdir(join(wsDir, 'minihealth-suite', 'report', 'figs'), { recursive: true })
    await writeFile(join(wsDir, 'minihealth-suite', 'report', 'audit-report-v3.html'), htmlBody, 'utf8')
    await writeFile(join(wsDir, 'minihealth-suite', 'report', 'figs', 'c1.svg'), svgBody, 'utf8')

    const { hub, fetchAdapter } = createHubServer({
      token: 'secret-svg-token',
      requireToken: true,
      stateFile: join(hubDir, 'state.json'),
      logger: { log() {}, warn() {} },
    })

    const tasks = [
      {
        id: 'sess-svg',
        title: 'Audit',
        cwd: wsDir,
        project: 'agent-mini',
        status: 'idle',
        harness: 'dsh',
        updatedAt: Date.now(),
      },
    ]
    const bridge = {
      agents: { list: () => [], get: () => null },
      getSnapshotState: () => ({
        hostId: 'mac-svg',
        hostName: 'MacSVG',
        workspaces: [wsDir],
        tasks,
        approvals: [],
      }),
      executeHubCommand: async () => ({ ok: true }),
      dispose: () => {},
    }

    agent = new HubAgent({
      bridge,
      fetchImpl: fetchAdapter,
      config: {
        hubUrl: 'http://hub.local',
        hubToken: 'secret-svg-token',
        hostId: 'mac-svg',
        hostName: 'MacSVG',
        intervalMs: 60_000,
        dshHome: hubDir,
      },
      logger: { log() {}, warn() {} },
    })
    await agent.tick()

    const pumpFs = async reqPromise => {
      for (let i = 0; i < 6; i += 1) {
        const done = await Promise.race([
          reqPromise.then(r => ({ done: true, r })),
          new Promise(res => setTimeout(() => res({ done: false }), 20)),
        ])
        if (done.done) return done.r
        await agent.tick()
      }
      return reqPromise
    }

    const mt = hub.issueMediaTicket()

    // 1) HTML sub-repo fallback exposes x-dsh-resolved-path and STILL neutralizes Content-Type to text/plain!
    const htmlRes = await pumpFs(
      fetchAdapter(
        `http://hub.local/api/hosts/mac-svg/fs/stream?cwd=${encodeURIComponent(wsDir)}&path=${encodeURIComponent('report/audit-report-v3.html')}&agentId=sess-svg`,
        { headers: { authorization: 'Bearer secret-svg-token' } },
      ),
    )
    assert.equal(htmlRes.status, 200)
    assert.equal(htmlRes.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(
      decodeURIComponent(htmlRes.headers.get('x-dsh-resolved-path') || ''),
      'minihealth-suite/report/audit-report-v3.html',
    )
    assert.equal(await htmlRes.text(), htmlBody)

    // 2) SVG requested by <img src> (Sec-Fetch-Dest: image) gets image/svg+xml + sandbox CSP + Vary: Sec-Fetch-Dest
    const svgImgRes = await pumpFs(
      fetchAdapter(
        `http://hub.local/api/hosts/mac-svg/fs/stream?cwd=${encodeURIComponent(wsDir)}&path=${encodeURIComponent('minihealth-suite/report/figs/c1.svg')}&agentId=sess-svg&mt=${encodeURIComponent(mt)}`,
        { headers: { 'sec-fetch-dest': 'image' } },
      ),
    )
    assert.equal(svgImgRes.status, 200)
    assert.equal(svgImgRes.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
    assert.match(String(svgImgRes.headers.get('content-security-policy') || ''), /sandbox/)
    assert.equal(svgImgRes.headers.get('vary'), 'Sec-Fetch-Dest')
    assert.equal(await svgImgRes.text(), svgBody)

    // 3) Same SVG hit from Hub RAM cache via direct tab navigation (Sec-Fetch-Dest: document) MUST still serve text/plain!
    const svgNavRes = await fetchAdapter(
      `http://hub.local/api/hosts/mac-svg/fs/stream?cwd=${encodeURIComponent(wsDir)}&path=${encodeURIComponent('minihealth-suite/report/figs/c1.svg')}&agentId=sess-svg&mt=${encodeURIComponent(mt)}`,
      { headers: { 'sec-fetch-dest': 'document' } },
    )
    assert.equal(svgNavRes.status, 200)
    assert.equal(svgNavRes.headers.get('x-dsh-hub-cache'), '1')
    assert.equal(svgNavRes.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(svgNavRes.headers.get('vary'), 'Sec-Fetch-Dest')

    // 4) Same SVG hit from Hub RAM cache via <img> (Sec-Fetch-Dest: image) serves image/svg+xml!
    const svgImgCachedRes = await fetchAdapter(
      `http://hub.local/api/hosts/mac-svg/fs/stream?cwd=${encodeURIComponent(wsDir)}&path=${encodeURIComponent('minihealth-suite/report/figs/c1.svg')}&agentId=sess-svg&mt=${encodeURIComponent(mt)}`,
      { headers: { 'sec-fetch-dest': 'image' } },
    )
    assert.equal(svgImgCachedRes.status, 200)
    assert.equal(svgImgCachedRes.headers.get('x-dsh-hub-cache'), '1')
    assert.equal(svgImgCachedRes.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
  } finally {
    agent?.stop?.()
    await rm(wsDir, { recursive: true, force: true })
    await rm(hubDir, { recursive: true, force: true })
  }
})
