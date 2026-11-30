import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HubCore } from '../../hub/hub-core.js'
import { createHubServer, isBlockedHubFsPath } from '../../hub/server.js'
import { inferWorkspaceFromPath } from '../lib/antigravity-ide.js'
import { resolveConfig } from '../lib/config.js'
import {
  parseLiveM3u8ToVod,
  prepareWorkspaceHlsPlaylist,
  prepareWorkspaceHlsSegment,
  stopAllHlsEncoders,
} from '../lib/hls-streamer.js'
import { HubAgent } from '../lib/hub-agent.js'
import {
  extractLocalFilePathsFromText,
  isOverbroadWorkspaceRoot,
  normalizeComparableFilePath,
} from '../lib/workspace-ops.js'
import { appendMediaAuth, refreshMediaUrlAuth } from '../../hub/web/src/utils/filePreview.ts'
import { renderInlineMarkdown } from '../../hub/web/src/utils/markdown.ts'

test('Cross-platform path helpers: overbroad root guard, Antigravity playground/scratch inference, and balanced-paren path extraction', () => {
  const home = homedir()
  assert.equal(isOverbroadWorkspaceRoot('/', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot('~', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot(home, { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot('/Users', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot('/home', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot('C:\\', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot('C:\\Users', { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot(tmpdir(), { homeRoot: home }), true)
  assert.equal(isOverbroadWorkspaceRoot(join(home, 'my-project'), { homeRoot: home }), false)
  assert.equal(isOverbroadWorkspaceRoot(join(tmpdir(), 'dsh-test-subdir'), { homeRoot: home }), false)

  // Antigravity workspace-less Playground & Scratch inference (POSIX + Windows)
  assert.deepEqual(
    inferWorkspaceFromPath('file:///Users/alice/.gemini/antigravity/playground/golden-comet/demo.py'),
    { cwd: '/Users/alice/.gemini/antigravity/playground/golden-comet', project: 'golden-comet' },
  )
  assert.deepEqual(
    inferWorkspaceFromPath('C:\\Users\\alice\\.gemini\\antigravity\\playground\\silver-orbit\\main.py'),
    { cwd: 'C:/Users/alice/.gemini/antigravity/playground/silver-orbit', project: 'silver-orbit' },
  )
  assert.deepEqual(
    inferWorkspaceFromPath('/Users/alice/.gemini/antigravity/scratch/prototype/index.html'),
    { cwd: '/Users/alice/.gemini/antigravity/scratch/prototype', project: 'prototype' },
  )
  // Internal brain paths still return null so they never pollute project names
  assert.equal(inferWorkspaceFromPath('/Users/alice/.gemini/antigravity/brain/conv-123/walkthrough.md'), null)

  // Balanced-paren & percent-encoded path extraction
  const sampleText =
    '导出成功：[精剪版](file:///Users/alice/openmotion-data/exports/f5a/PocketAgents%20%C2%B7%20Glean%20%E7%B2%BE%E5%89%AA%E7%89%88%20(39s).mp4) 以及 `/Users/alice/other/report.pptx`'
  const extracted = extractLocalFilePathsFromText(sampleText, '/Users/alice')
  assert.ok(
    extracted.includes('/Users/alice/openmotion-data/exports/f5a/PocketAgents · Glean 精剪版 (39s).mp4'),
    `Expected decoded balanced-paren mp4 path, got: ${JSON.stringify(extracted)}`,
  )
  assert.ok(extracted.includes('/Users/alice/other/report.pptx'))

  // Double-encoded path normalization
  assert.equal(
    normalizeComparableFilePath(
      '/Users/alice/exports/PocketAgents%2520%25C2%25B7%2520%252839s%2529.mp4',
      '/Users/alice',
    ),
    '/Users/alice/exports/PocketAgents · (39s).mp4',
  )

  // Non-admin mediaTicket blocked at Hub edge when cwd=~ or cwd=/ with relative path
  assert.equal(isBlockedHubFsPath({ cwd: '~', path: 'Desktop/private.png', op: 'stream', isAdmin: false }), true)
  assert.equal(isBlockedHubFsPath({ cwd: '/', path: 'Users/alice/secret.png', op: 'stream', isAdmin: false }), true)
  // Admin directory listing of ~ remains allowed for new-task folder picker
  assert.equal(isBlockedHubFsPath({ cwd: '~', path: '', op: 'list', isAdmin: true }), false)

  // Config extraMediaDirs parses comma/semicolon lists without breaking Windows C:\ drive letters
  const cfg = resolveConfig({
    extraMediaDirs: 'D:\\Renders;~/Exports, /mnt/media ',
  })
  assert.deepEqual(cfg.extraMediaDirs, ['D:\\Renders', join(home, 'Exports'), '/mnt/media'])
})

test('4-Zone Security & Plan A E2E: closes untrusted cwd hole, allows cross-workspace + session-referenced media + HEAD, blocks unmentioned & sensitive files', async () => {
  // Place test fixture outside os.tmpdir() so Zone 2 temp-media rules cannot mask Zone 3 provenance checks!
  const root = await mkdtemp(join(process.cwd(), '.tmp-4zone-e2e-'))
  try {
    const wsA = join(root, 'ws-a')
    const wsB = join(root, 'ws-b')
    const extExport = join(root, 'external-exports')
    const untrustedDocs = join(root, 'private-docs')
    const brainDir = join(root, 'brain')
    const convId = '6bf04f18-f98e-42f5-b8c5-98aba4f2042e'
    const convLogDir = join(brainDir, convId, '.system_generated', 'logs')
    const dshHome = join(root, 'dsh')
    const extraDir = join(root, 'configured-media')

    await Promise.all([
      mkdir(wsA, { recursive: true }),
      mkdir(wsB, { recursive: true }),
      mkdir(extExport, { recursive: true }),
      mkdir(untrustedDocs, { recursive: true }),
      mkdir(convLogDir, { recursive: true }),
      mkdir(dshHome, { recursive: true }),
      mkdir(extraDir, { recursive: true }),
    ])

    const mp4Header = Buffer.from('00000018667479706d703432', 'hex')
    const pngHeader = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    )
    const mentionedMp4 = join(extExport, 'PocketAgents · Glean 浅色科技风 16_9 精剪版 (39s).mp4')
    const unmentionedMp4 = join(extExport, 'private_unmentioned.mp4')
    const mentionedEnv = join(extExport, 'leak.env')
    const mentionedHiddenImg = join(extExport, '.secret_shot.png')
    const wsBImg = join(wsB, 'cross_project.png')
    const privateDoc = join(untrustedDocs, 'tax_secret.pdf')
    const extraDirImg = join(extraDir, 'shared_banner.png')

    await Promise.all([
      writeFile(mentionedMp4, mp4Header),
      writeFile(unmentionedMp4, mp4Header),
      writeFile(mentionedEnv, 'SECRET=123\n'),
      writeFile(mentionedHiddenImg, pngHeader),
      writeFile(wsBImg, pngHeader),
      writeFile(privateDoc, '%PDF-1.4 secret'),
      writeFile(extraDirImg, pngHeader),
    ])

    // Write authentic Antigravity transcript.jsonl referencing mentionedMp4, mentionedEnv, and mentionedHiddenImg
    const transcriptLine = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      content: `导出完成：[精剪版](file://${encodeURI(mentionedMp4)})，也提到了 \`${mentionedEnv}\` 和 \`${mentionedHiddenImg}\``,
    })
    await writeFile(join(convLogDir, 'transcript.jsonl'), `${transcriptLine}\n`, 'utf8')

    const hub = new HubCore({ tokenSecret: 'zone-sec-token' })
    const { fetchAdapter } = createHubServer({
      hub,
      token: 'zone-sec-token',
      requireToken: true,
    })

    const cfg = resolveConfig({
      hubUrl: 'http://hub.local',
      hubToken: 'zone-sec-token',
      hostId: 'host-4zone',
      hostName: 'Cross Platform Host',
      dshHome,
      defaultWorkspace: wsA,
      antigravityBrainDirs: [brainDir],
      extraMediaDirs: [extraDir],
      enableAntigravityIde: false,
      enableExternalHarnesses: false,
    })

    const agent = new HubAgent({
      config: cfg,
      bridge: {
        setHubAgent() {},
        getSnapshotState: () => ({
          tasks: [
            { id: `agy-ide:${convId}`, cwd: wsA, status: 'idle', transcript: [] },
            { id: 'codex:no-proj', cwd: homedir(), status: 'idle', transcript: [] },
          ],
          approvals: [],
          workspaces: [wsA, wsB, homedir(), '/'],
        }),
        agents: { list: () => [], get: () => undefined },
      },
      fetchImpl: fetchAdapter,
      execImpl: async () => ({ stdout: '', stderr: '' }),
      logger: { info() {}, warn() {}, error() {} },
    })

    // Overbroad ~ and / MUST NEVER leak into trusted workspace roots!
    const trusted = agent.collectTrustedWorkspaceRoots()
    assert.equal(trusted.includes(homedir()), false)
    assert.equal(trusted.includes('/'), false)
    assert.equal(trusted.includes(wsA), true)
    assert.equal(trusted.includes(wsB), true)
    assert.equal(trusted.includes(extraDir), true)

    hub.handleHeartbeat({
      hostId: 'host-4zone',
      hostName: 'Cross Platform Host',
      bridgeState: { tasks: [], approvals: [], workspaces: [wsA, wsB] },
    })
    const unsubFs = hub.onHostFsRequest((hid, fsReq) => {
      if (hid === 'host-4zone') void agent.handleFastFsRequest(fsReq)
    })

    try {
      const mt = hub.getFullState().mediaTicket
      const adminHeaders = { authorization: 'Bearer zone-sec-token' }

      // 1. SECURITY HOLE CLOSED: attacker passing untrusted cwd=private-docs with mediaTicket is BLOCKED 403!
      const untrustedCwdRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(untrustedDocs)}&path=tax_secret.pdf&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(untrustedCwdRes.status, 403, 'Untrusted client-supplied cwd must be rejected with 403')

      const untrustedAbsRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&path=${encodeURIComponent(privateDoc)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(untrustedAbsRes.status, 403, 'Unmentioned external file must be rejected with 403')

      // 2. ZONE 1: cross-workspace image in wsB accessed from wsA session succeeds (200) + HEAD returns 200 with 0 body
      const crossWsRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&path=${encodeURIComponent(wsBImg)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(crossWsRes.status, 200)
      assert.equal(Buffer.from(await crossWsRes.arrayBuffer()).equals(pngHeader), true)

      const headRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&path=${encodeURIComponent(wsBImg)}&mt=${encodeURIComponent(mt)}`,
        { method: 'HEAD' },
      )
      assert.equal(headRes.status, 200)
      assert.equal(headRes.headers.get('content-type'), 'image/png')
      assert.equal((await headRes.arrayBuffer()).byteLength, 0)

      // 3. ZONE 4: optional configured extraMediaDirs works seamlessly
      const extraDirRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&path=${encodeURIComponent(extraDirImg)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(extraDirRes.status, 200)

      // 4. ZONE 3 (Plan A): session-referenced external MP4 with double-encoded spaces & parens succeeds on /fs/read & /fs/stream!
      const doubleEncodedMp4Path = encodeURIComponent(encodeURI(mentionedMp4))
      const refReadRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/read?cwd=${encodeURIComponent(wsA)}&agentId=${encodeURIComponent(`agy-ide:${convId}`)}&path=${doubleEncodedMp4Path}`,
        { headers: adminHeaders },
      )
      assert.equal(refReadRes.status, 200)
      const refReadJson = await refReadRes.json()
      assert.equal(refReadJson.ok, true)
      assert.equal(refReadJson.kind, 'video')

      const refStreamRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&agentId=${encodeURIComponent(`agy-ide:${convId}`)}&path=${doubleEncodedMp4Path}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(refStreamRes.status, 200)
      assert.equal(Buffer.from(await refStreamRes.arrayBuffer()).equals(mp4Header), true)

      // 5. ZONE 3 NEGATIVE CHECKS:
      // 5a) Unmentioned file in the SAME external folder is still BLOCKED 403
      const unmentionedRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&agentId=${encodeURIComponent(`agy-ide:${convId}`)}&path=${encodeURIComponent(unmentionedMp4)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(unmentionedRes.status, 403)

      // 5b) Same mentioned file WITHOUT agentId is BLOCKED 403 (cannot bypass via bare mediaTicket)
      const noAgentRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&path=${encodeURIComponent(mentionedMp4)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(noAgentRes.status, 403)

      // 5c) Sensitive .env or hidden dotfile even if mentioned in transcript is STILL BLOCKED 403
      const envRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&agentId=${encodeURIComponent(`agy-ide:${convId}`)}&path=${encodeURIComponent(mentionedEnv)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(envRes.status, 403)

      const hiddenRes = await fetchAdapter(
        `http://hub.local/api/hosts/host-4zone/fs/stream?cwd=${encodeURIComponent(wsA)}&agentId=${encodeURIComponent(`agy-ide:${convId}`)}&path=${encodeURIComponent(mentionedHiddenImg)}&mt=${encodeURIComponent(mt)}`,
      )
      assert.equal(hiddenRes.status, 403)
    } finally {
      unsubFs()
      agent.stop()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('HLS copy-mode keyframe 504 fix: uses real ffmpeg live.m3u8 segments and exits immediately on clean ffmpeg EOF instead of hanging 18s', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-hls-copy-fix-'))
  try {
    const dshHome = join(root, 'dsh')
    const vidPath = join(root, 'clip_26s.mp4')
    await mkdir(dshHome, { recursive: true })
    // 5 MiB clip (~1.5 Mbps for 26s -> eligible for copy mode!)
    const size = 5 * 1024 * 1024
    await writeFile(vidPath, Buffer.alloc(size, 0x11))

    // Mock ffmpeg copy mode: produces ONLY 5 keyframe segments (0..4) for a 26s video and writes live.m3u8 with #EXT-X-ENDLIST
    const mockSpawn = (_cmd, args = []) => {
      const proc = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.kill = () => {}
      const liveM3u8Path = args[args.length - 1]
      const segDir = join(liveM3u8Path, '..')
      setTimeout(async () => {
        for (let i = 0; i < 5; i += 1) {
          await writeFile(join(segDir, `seg_${String(i).padStart(5, '0')}.ts`), Buffer.alloc(188 * 4, 0x47))
        }
        const liveContent = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:7',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXTINF:4.000000,',
          'seg_00000.ts',
          '#EXTINF:4.833333,',
          'seg_00001.ts',
          '#EXTINF:6.666667,',
          'seg_00002.ts',
          '#EXTINF:5.266667,',
          'seg_00003.ts',
          '#EXTINF:5.233333,',
          'seg_00004.ts',
          '#EXT-X-ENDLIST',
          '',
        ].join('\n')
        await writeFile(liveM3u8Path, liveContent, 'utf8')
        proc.emit('exit', 0)
      }, 25)
      return proc
    }
    const mockExec = async (cmd, args = []) => {
      if (cmd === 'ffmpeg' && args[0] === '-version') return { stdout: 'ffmpeg 8.0', stderr: '' }
      if (cmd === 'ffprobe') return { stdout: '26.000\n', stderr: '' }
      return { stdout: '', stderr: '' }
    }

    const resolvedFile = { realFile: vidPath, info: { size, mtimeMs: Date.now() }, ext: '.mp4' }
    const videoProbe = { codec: 'avc1', universalDirectPlay: true, durationSec: 26.0 }

    const playlistRes = await prepareWorkspaceHlsPlaylist(resolvedFile, {
      videoProbe,
      dshHome,
      execImpl: mockExec,
      spawnImpl: mockSpawn,
    })
    assert.equal(playlistRes.ok, true)
    assert.equal(playlistRes.mode, 'copy')
    assert.equal(playlistRes.segCount, 5, 'Must reflect the 5 real keyframe segments instead of 7 predicted segments')
    assert.match(playlistRes.m3u8, /seg_00004\.ts/)
    assert.doesNotMatch(playlistRes.m3u8, /seg_00005\.ts/)

    // Requesting a phantom segment index beyond actual EOF fails fast with 404 (<500ms) instead of timing out 18s with 504!
    const t0 = Date.now()
    const phantomRes = await prepareWorkspaceHlsSegment(resolvedFile, 'seg_00005.ts', {
      videoProbe,
      dshHome,
      execImpl: mockExec,
      spawnImpl: mockSpawn,
    })
    const elapsedMs = Date.now() - t0
    assert.equal(phantomRes.ok, false)
    assert.equal(phantomRes.status, 404)
    assert.ok(elapsedMs < 1000, `Phantom trailing segment must fail immediately, took ${elapsedMs}ms`)

    // Standalone parser check
    const livePath = join(root, 'sample_live.m3u8')
    await writeFile(livePath, '#EXTM3U\n#EXTINF:5.5,\nseg_00000.ts\n#EXT-X-ENDLIST\n', 'utf8')
    const parsed = await parseLiveM3u8ToVod(livePath)
    assert.equal(parsed?.segCount, 1)
    assert.match(parsed?.m3u8 || '', /#EXT-X-TARGETDURATION:6/)
  } finally {
    stopAllHlsEncoders()
    await rm(root, { recursive: true, force: true })
  }
})

test('Frontend media helpers: refreshes stale mt= in-place without duplication, avoids %2520 double-encoding, and keeps cached inline <video> clickable', () => {
  // 1. refreshMediaUrlAuth / appendMediaAuth replaces stale mt= cleanly
  const oldUrl = '/api/hosts/mac/fs/stream?path=demo.png&thumb=1&mt=mt1.old.sig'
  const freshUrl = refreshMediaUrlAuth(oldUrl, 'mt1.new.sig')
  assert.equal(freshUrl.match(/[?&]mt=/g)?.length, 1, 'Must never duplicate mt= query parameter')
  assert.ok(freshUrl.includes('mt=mt1.new.sig'))
  assert.equal(freshUrl.includes('mt1.old.sig'), false)
  assert.equal(appendMediaAuth(oldUrl, 'mt1.new.sig'), freshUrl)

  // 2. renderInlineMarkdown decodes pre-encoded file:// links without %2520 double-encoding and refreshes cached media URLs
  const prevWindow = globalThis.window
  try {
    const mp4Path = '/Users/cc/exports/PocketAgents · Glean (39s).mp4'
    const pngPath = '/Users/cc/exports/shot.png'
    globalThis.window = {
      getHubState: () => ({ mediaTicket: 'mt1.fresh999.sig' }),
      __dshInlineVideoCache: {
        [mp4Path]: '/api/hosts/mac/fs/stream?path=clip.mp4&mt=mt1.expired000.sig',
      },
      __dshInlineImgCache: {
        [pngPath]: '/api/hosts/mac/fs/stream?path=shot.png&thumb=1&mt=mt1.expired000.sig',
      },
    }

    const linkHtml = renderInlineMarkdown(
      '[精剪版](file:///Users/cc/exports/PocketAgents%20%C2%B7%20Glean%20%2839s%29.mp4)',
    )
    assert.equal(linkHtml.includes('%2520'), false, 'Must not double-encode spaces into %2520')
    assert.ok(linkHtml.includes('openChatFileLink('))

    const videoHtml = renderInlineMarkdown(`![demo](file://${encodeURI(mp4Path)})`)
    assert.match(videoHtml, /<video[^>]+src="\/api\/hosts\/mac\/fs\/stream\?[^"]*mt=mt1\.fresh999\.sig"/)
    assert.equal(videoHtml.includes('mt1.expired000.sig'), false)

    const imgHtml = renderInlineMarkdown(`![shot](${pngPath})`)
    assert.match(imgHtml, /mt=mt1\.fresh999\.sig/)
    assert.match(imgHtml, /retryInlineMediaImage/)
    assert.equal(imgHtml.includes('mt1.expired000.sig'), false)
  } finally {
    globalThis.window = prevWindow
  }
})
