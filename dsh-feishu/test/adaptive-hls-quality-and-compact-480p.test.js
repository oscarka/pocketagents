import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { HubCore } from '../../hub/hub-core.js'
import { createHubServer } from '../../hub/server.js'
import {
  isFfmpegAvailable,
  normalizeHlsQuality,
  prepareWorkspaceHlsPlaylist,
  prepareWorkspaceHlsSegment,
  pruneHlsCacheDir,
  stopAllHlsEncoders,
} from '../lib/hls-streamer.js'
import {
  buildInlineVideoHlsUrl,
  videoHlsSrc,
} from '../../hub/web/src/utils/filePreview.ts'
import {
  createVideoPlaybackController,
  describeVideoPreviewStatus,
} from '../../hub/web/src/media/video-playback.js'
import { teardownMediaElement, teardownMediaElementsIn } from '../../hub/web/src/utils/hlsPlayer.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

const execFileAsync = promisify(execFile)

test('normalizeHlsQuality normalizes 480p/compact, 720p/hd, raw, and legacy default cleanly', () => {
  assert.equal(normalizeHlsQuality('480p'), '480p')
  assert.equal(normalizeHlsQuality('compact'), '480p')
  assert.equal(normalizeHlsQuality('720p'), '720p')
  assert.equal(normalizeHlsQuality('hd'), '720p')
  assert.equal(normalizeHlsQuality('raw'), 'raw')
  assert.equal(normalizeHlsQuality('480p', true), 'raw')
  assert.equal(normalizeHlsQuality(''), '')
})

test('Hub /fs/hls/master.m3u8 enforces auth + path security, orders ABR startup tier cleanly, and isolates quality cache keys', async () => {
  const hub = new HubCore({ now: () => 1_700_000_000_000 })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: { tasks: [], approvals: [], workspaces: ['/tmp/ws'] },
  })
  const token = 'test-abr-hls-secret-token-9999'
  const app = createHubServer({ hub, token, requireToken: true })
  const mt = hub.issueMediaTicket()

  // 1. Rejects unauthorized access
  const unauth = await app.dispatchRequest({
    method: 'GET',
    url: '/api/hosts/mac-air/fs/hls/master.m3u8?path=demo.mp4&cwd=/tmp/ws',
  })
  assert.equal(unauth.status, 401)

  // 2. Rejects sensitive path probing
  const blocked = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/master.m3u8?path=.env&cwd=/tmp/ws&mt=${encodeURIComponent(mt)}`,
  })
  assert.equal(blocked.status, 403)

  // 3. Default mobile-safe ABR order starts with 480p -> 720p -> raw
  const res480 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/master.m3u8?path=demo.mp4&cwd=/tmp/ws&mt=${encodeURIComponent(mt)}`,
  })
  assert.equal(res480.status, 200)
  assert.match(res480.headers['content-type'], /application\/vnd\.apple\.mpegurl/)
  assert.equal(res480.headers['x-dsh-hls-mode'], 'abr-480p')
  const lines480 = String(res480.body).split('\n').filter(l => l.startsWith('/api/hosts/'))
  assert.equal(lines480.length, 3)
  assert.match(lines480[0], /index\.m3u8\?.*q=480p/)
  assert.match(lines480[1], /index\.m3u8\?.*q=720p/)
  assert.match(lines480[2], /index\.m3u8\?.*raw=1/)
  assert.ok(lines480.every(l => l.includes(`mt=${encodeURIComponent(mt)}`)), 'all master variants must carry mediaTicket')
  // RFC 8216 compliance: no illegal NAME= attribute on #EXT-X-STREAM-INF, standard CODECS present, no bogus landscape RESOLUTION
  assert.doesNotMatch(String(res480.body), /#EXT-X-STREAM-INF:.*NAME=/)
  assert.doesNotMatch(String(res480.body), /#EXT-X-STREAM-INF:.*RESOLUTION=/)
  assert.match(String(res480.body), /CODECS="avc1\.4d401f,mp4a\.40\.2"/)

  // 4. Fast-link hint (?start=720p) starts with 720p first while keeping 480p fallback & raw upgrade
  const res720 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/master.m3u8?path=demo.mp4&cwd=/tmp/ws&start=720p&mt=${encodeURIComponent(mt)}`,
  })
  assert.equal(res720.status, 200)
  assert.equal(res720.headers['x-dsh-hls-mode'], 'abr-720p')
  const lines720 = String(res720.body).split('\n').filter(l => l.startsWith('/api/hosts/'))
  assert.match(lines720[0], /q=720p/)
  assert.match(lines720[1], /q=480p/)
  assert.match(lines720[2], /raw=1/)

  // 5. Cache keys isolate 480p, 720p, and raw cleanly
  const k480 = hub.buildHlsSegmentCacheKey('mac-air', { cwd: '/tmp/ws', path: 'demo.mp4', quality: '480p', segment: 'seg_00000.ts' })
  const k720 = hub.buildHlsSegmentCacheKey('mac-air', { cwd: '/tmp/ws', path: 'demo.mp4', quality: '720p', segment: 'seg_00000.ts' })
  const kRaw = hub.buildHlsSegmentCacheKey('mac-air', { cwd: '/tmp/ws', path: 'demo.mp4', raw: true, segment: 'seg_00000.ts' })
  assert.notEqual(k480, k720)
  assert.notEqual(k720, kRaw)
  assert.notEqual(k480, kRaw)
})

test('real ffmpeg pv480 produces compact 480p HLS segments significantly smaller than 720p and prunes cleanly', async t => {
  const hasFf = await isFfmpegAvailable()
  if (!hasFf) {
    t.skip('ffmpeg not installed')
    return
  }
  const tmpDir = await mkdtemp(join(tmpdir(), 'pa-hls-480p-'))
  const dshHome = join(tmpDir, 'dsh-home')
  const mp4Path = join(tmpDir, 'high_motion_1080p.mp4')
  try {
    // Generate a 5s 1920x1080 colorful motion test clip
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      mp4Path,
    ], { timeout: 20_000 })
    const info = await stat(mp4Path)
    const resolved = { realFile: mp4Path, info, ext: '.mp4' }

    const pl480 = await prepareWorkspaceHlsPlaylist(resolved, {
      quality: '480p',
      dshHome,
      prewarmFirstSegmentMs: 6000,
    })
    assert.equal(pl480.ok, true)
    assert.equal(pl480.mode, 'pv480')

    const seg480 = await prepareWorkspaceHlsSegment(resolved, 'seg_00000.ts', {
      quality: '480p',
      dshHome,
    })
    assert.equal(seg480.ok, true)
    assert.equal(seg480.variant, 'hls-pv480')
    seg480.createBodyStream().destroy()

    const pl720 = await prepareWorkspaceHlsPlaylist(resolved, {
      quality: '720p',
      dshHome,
      prewarmFirstSegmentMs: 6000,
    })
    assert.equal(pl720.ok, true)
    assert.equal(pl720.mode, 'pv720')
    assert.notEqual(pl480.sessionHash, pl720.sessionHash, '480p and 720p must have isolated cache hashes')

    const seg720 = await prepareWorkspaceHlsSegment(resolved, 'seg_00000.ts', {
      quality: '720p',
      dshHome,
    })
    assert.equal(seg720.ok, true)
    assert.equal(seg720.variant, 'hls-pv720')
    seg720.createBodyStream().destroy()

    assert.ok(
      seg480.byteLength < seg720.byteLength,
      `Expected 480p segment (${seg480.byteLength}B) to be smaller than 720p (${seg720.byteLength}B)`,
    )
    assert.ok(
      seg480.byteLength < 350 * 1024,
      `Expected 4s 480p segment < 350 KiB for weak-link instant play, got ${seg480.byteLength}B`,
    )

    stopAllHlsEncoders()
    // Verify TTL cleanup removes both cached renditions cleanly
    const pruned = await pruneHlsCacheDir(dshHome, { ttlMs: 0, now: Date.now() + 10_000 })
    assert.ok(pruned.removedDirs >= 2, `Expected janitor to prune >=2 cached HLS dirs, got ${pruned.removedDirs}`)
  } finally {
    stopAllHlsEncoders()
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
})

test('frontend videoHlsSrc, quality switcher, resume position, and EN localization work cleanly', () => {
  const basePreview = {
    streamUrl: '/api/hosts/mac-air/fs/stream?path=clip.mp4',
    hlsAvailable: true,
  }
  assert.match(videoHlsSrc(basePreview, 'mt123'), /\/fs\/hls\/master\.m3u8\?.*start=(?:480p|720p).*mt=mt123/)
  assert.match(videoHlsSrc({ ...basePreview, _videoQuality: '480p' }, 'mt123'), /\/fs\/hls\/index\.m3u8\?.*q=480p/)
  assert.match(videoHlsSrc({ ...basePreview, _videoQuality: '720p' }, 'mt123'), /\/fs\/hls\/index\.m3u8\?.*q=720p/)
  assert.match(videoHlsSrc({ ...basePreview, _videoQuality: 'raw' }, 'mt123'), /\/fs\/hls\/index\.m3u8\?.*raw=1/)
  assert.match(buildInlineVideoHlsUrl('/api/hosts/mac-air/fs/stream?path=clip.mp4', 'auto', 'mt9'), /master\.m3u8/)

  assert.equal(describeVideoPreviewStatus({ hlsAvailable: true, _videoQuality: 'auto' }).activeQuality, 'auto')
  assert.match(describeVideoPreviewStatus({ hlsAvailable: true, _videoQuality: '480p' }).badge, /480p/)
  assert.match(describeVideoPreviewStatus({ hlsAvailable: true, _videoQuality: '720p' }).badge, /720p/)
  assert.match(describeVideoPreviewStatus({ hlsAvailable: true, _videoQuality: 'raw' }).badge, /无损原画 HLS/)

  const targetPreview = { streamUrl: '/api/hosts/mac-air/fs/stream?path=clip.mp4', hlsAvailable: true }
  const toasts = []
  let renders = 0
  const ctrl = createVideoPlaybackController({
    getPinnedPreviewTarget: () => targetPreview,
    showToast: msg => toasts.push(msg),
    renderAll: () => { renders += 1 },
    renderFilePanes: () => {},
    documentRef: {
      getElementById: () => ({
        querySelector: () => ({ currentTime: 18.5, paused: false }),
      }),
    },
  })

  ctrl.setVideoQualityMode('mac-air', '480p', true)
  assert.equal(targetPreview._videoQuality, '480p')
  assert.equal(targetPreview._rawVideo, false)
  assert.equal(targetPreview._resumeAtSec, 18.5)
  assert.equal(targetPreview._resumeAutoPlay, true)
  assert.equal(renders, 1)
  assert.match(toasts[0], /480p/)

  const zhLabels = [
    '✨ 自动',
    '⚡ 480p',
    '📺 720p',
    '🎞️ 原画',
    '🎬 12.4 MB · ⚡ HLS 切片秒播 · 自动匹配网速',
    '🎬 12.4 MB · ⚡ HLS 切片秒播 · 480p 极速省流',
    '🎬 12.4 MB · ⚡ HLS 切片秒播 · 720p 高清流畅',
    '🎬 demo.mp4 · ✨ 自动画质 · 点此大屏/切画质',
  ]
  for (const s of zhLabels) {
    const en = translateZhStringToEn(s)
    assert.equal(/[\u4e00-\u9fa5]/.test(en), false, `Leftover Chinese in EN for "${s}" -> "${en}"`)
  }
})

test('Hub forwards quality, caches index.m3u8 in RAM (re-signing mt), and serves HTTP 206 Range + no-cache on cached HLS segments', async () => {
  let fakeNow = 1_700_000_000_000
  const hub = new HubCore({ now: () => fakeNow })
  hub.handleHeartbeat({
    hostId: 'mac-air',
    hostName: 'MacBook Air',
    bridgeState: { tasks: [], approvals: [], workspaces: ['/tmp/ws'] },
  })
  const token = 'test-hls-range-cache-token-8888'
  const app = createHubServer({ hub, token, requireToken: true })
  const mt1 = hub.issueMediaTicket(fakeNow)
  const mt2 = hub.issueMediaTicket(fakeNow + 45 * 60_000)
  assert.notEqual(mt1, mt2)

  const seenHostReqs = []
  const fakeTsBuf = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')
  hub.onHostFsRequest((hostId, req) => {
    seenHostReqs.push({ hostId, ...req })
    if (req.op === 'hls_playlist') {
      hub.fulfillFastFsRequest(req.reqId, {
        ok: true,
        status: 200,
        hostId,
        mode: req.quality === '480p' ? 'pv480' : 'pv720',
        sessionHash: 'hash480abc',
        m3u8: '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.000000,\nseg_00000.ts\n#EXT-X-ENDLIST\n',
      })
    } else if (req.op === 'hls_segment') {
      hub.fulfillFastFsRequest(
        req.reqId,
        { ok: true, status: 200, hostId, variant: 'hls-pv480', sessionHash: 'hash480abc', byteLength: fakeTsBuf.length },
        fakeTsBuf,
      )
    }
  })

  // 1. First index.m3u8 forwards quality=480p to host and stores in Hub RAM cache
  const pl1 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/index.m3u8?path=clip.mp4&cwd=/tmp/ws&q=480p&mt=${encodeURIComponent(mt1)}`,
  })
  assert.equal(pl1.status, 200)
  assert.equal(seenHostReqs.length, 1)
  assert.equal(seenHostReqs[0].quality, '480p')
  assert.ok(String(pl1.body).includes(`mt=${encodeURIComponent(mt1)}`))

  // 2. Second index.m3u8 hits Hub RAM cache (0 host round-trips) and re-signs segment URLs with newer mt2
  const pl2 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/index.m3u8?path=clip.mp4&cwd=/tmp/ws&q=480p&mt=${encodeURIComponent(mt2)}`,
  })
  assert.equal(pl2.status, 200)
  assert.equal(pl2.headers['x-dsh-hub-cache'], '1')
  assert.equal(seenHostReqs.length, 1, '2nd index.m3u8 must be served from Hub RAM without contacting host')
  assert.ok(String(pl2.body).includes(`mt=${encodeURIComponent(mt2)}`))

  // 3. First seg_00000.ts populates Hub RAM cache with Accept-Ranges + private, no-cache
  const seg1 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/seg_00000.ts?path=clip.mp4&cwd=/tmp/ws&q=480p&v=hash480abc&mt=${encodeURIComponent(mt1)}`,
  })
  assert.equal(seg1.status, 200)
  assert.equal(seg1.headers['accept-ranges'], 'bytes')
  assert.equal(seg1.headers['cache-control'], 'private, no-cache')
  assert.equal(seenHostReqs.length, 2)
  assert.equal(seenHostReqs[1].quality, '480p')

  // 4. Second seg_00000.ts with Range: bytes=0-9 serves HTTP 206 Partial Content from Hub RAM cache
  const segRange = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/seg_00000.ts?path=clip.mp4&cwd=/tmp/ws&q=480p&v=hash480abc&mt=${encodeURIComponent(mt1)}`,
    headers: { range: 'bytes=0-9' },
  })
  assert.equal(segRange.status, 206)
  assert.equal(segRange.headers['x-dsh-hub-cache'], '1')
  assert.equal(segRange.headers['accept-ranges'], 'bytes')
  assert.equal(segRange.headers['cache-control'], 'private, no-cache')
  assert.equal(segRange.headers['content-range'], `bytes 0-9/${fakeTsBuf.length}`)
  assert.equal(segRange.headers['content-length'], '10')
  assert.equal(segRange.buffer.toString('utf8'), '0123456789')
  assert.equal(seenHostReqs.length, 2, 'Range request on cached segment must hit Hub RAM')

  // 5. Out-of-bounds Range returns 416 cleanly
  const seg416 = await app.dispatchRequest({
    method: 'GET',
    url: `/api/hosts/mac-air/fs/hls/seg_00000.ts?path=clip.mp4&cwd=/tmp/ws&q=480p&v=hash480abc&mt=${encodeURIComponent(mt1)}`,
    headers: { range: 'bytes=9999-10000' },
  })
  assert.equal(seg416.status, 416)
  assert.equal(seg416.headers['content-range'], `bytes */${fakeTsBuf.length}`)
})

test('teardownMediaElementsIn kills zombie <video> playback and prevents ghost autoplay after exiting MD/file drawer', async () => {
  let pausedCount = 0
  let loadedCount = 0
  let playCount = 0
  let removedSrc = false
  let srcVal = '/api/hosts/mac-air/fs/hls/master.m3u8?path=clip.mp4'
  const fakeVideo = {
    tagName: 'VIDEO',
    isConnected: true,
    paused: false,
    ended: false,
    muted: false,
    dataset: { dshMounted: '1', dshHlsActive: 'native' },
    pause: () => { pausedCount += 1; fakeVideo.paused = true },
    play: () => { playCount += 1; fakeVideo.paused = false; return Promise.resolve() },
    load: () => { loadedCount += 1 },
    getAttribute: k => (k === 'src' ? srcVal : ''),
    removeAttribute: k => { if (k === 'src') { removedSrc = true; srcVal = '' } },
    querySelectorAll: () => [],
    closest: () => ({ classList: { contains: () => false } }),
    get src() { return srcVal },
    set src(v) { srcVal = v },
  }
  const fakeContainer = {
    tagName: 'DIV',
    querySelectorAll: () => [fakeVideo],
  }

  teardownMediaElementsIn(fakeContainer)
  assert.equal(fakeVideo.__dshAborted, true)
  assert.equal(pausedCount, 1)
  assert.equal(fakeVideo.muted, true)
  assert.equal(removedSrc, true)
  assert.equal(loadedCount, 1)
  assert.equal(fakeVideo.dataset.dshMounted, undefined)

  // Attempting to play or swap a torn-down / closed-drawer video must abort immediately instead of ghost-playing
  const ctrl = createVideoPlaybackController()
  ctrl.onSmartVideoPlay(fakeVideo)
  ctrl.swapVideoElementToBlobUrl(fakeVideo, 'blob:fake')
  assert.equal(playCount, 0)
  assert.equal(srcVal, '')

  // On native iOS shell, playing a video releases warm dictation mic and resets AVAudioSession to .playback + inactive
  let warmMicReleased = 0
  const nativeKeepAliveCalls = []
  const dispatchedEvents = []
  const fakeWin = {
    __dshNativeShell: { platform: 'ios-native' },
    __dshWalkKeepAliveActive: true,
    __dshVoiceByokStt: { releaseWarmMic: () => { warmMicReleased += 1 } },
    __dshNativeAudio: {
      platform: 'ios-native',
      setBackgroundKeepAlive: async (...args) => { nativeKeepAliveCalls.push(args); return true },
    },
    dispatchEvent: ev => { dispatchedEvents.push(ev.type) },
  }
  const iosCtrl = createVideoPlaybackController({
    windowRef: fakeWin,
    documentRef: { querySelectorAll: () => [] },
    now: () => 5000,
  })
  await iosCtrl.prepareAudioSessionForVideoPlayback(null)
  assert.equal(warmMicReleased, 1)
  assert.equal(nativeKeepAliveCalls.length, 2)
  assert.equal(nativeKeepAliveCalls[0][0], true)
  assert.equal(nativeKeepAliveCalls[0][2], false)
  assert.equal(nativeKeepAliveCalls[1][0], false)
  assert.equal(nativeKeepAliveCalls[1][3], 'approvals')
  iosCtrl.onVideoContainerClosed()
  assert.deepEqual(dispatchedEvents, ['dsh-video-playback-ended'])
})
