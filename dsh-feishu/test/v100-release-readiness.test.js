import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '../..')

test('v1.0.0 manifest version parity and clean npm packaging', () => {
  const rootPkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'))
  const expectedVer = rootPkg.version
  assert.match(expectedVer, /^1\.\d+\.\d+$/, 'root package.json must be v1.x.y')
  const manifestPaths = [
    'package.json',
    'dsh-feishu/package.json',
    'plugin.json',
    '.claude-plugin/plugin.json',
    '.codex-plugin/plugin.json',
    'plugins/pocketagents/.codex-plugin/plugin.json',
  ]
  for (const rel of manifestPaths) {
    const json = JSON.parse(readFileSync(resolve(rootDir, rel), 'utf8'))
    assert.equal(json.version, expectedVer, `${rel} must match root version ${expectedVer}`)
  }
  const mp = JSON.parse(readFileSync(resolve(rootDir, '.claude-plugin/marketplace.json'), 'utf8'))
  assert.equal(mp.metadata.version, expectedVer)
  assert.equal(mp.plugins[0].version, expectedVer)

  assert.ok(!rootPkg.files.includes('scripts/*.mjs'), 'npm files must not include wildcard scripts/*.mjs')
  assert.ok(rootPkg.files.includes('scripts/cli.mjs'))
  assert.ok(rootPkg.files.includes('scripts/register-dsh-desktop-bridge.mjs'))

  const gitignore = readFileSync(resolve(rootDir, '.gitignore'), 'utf8')
  assert.match(gitignore, /^ios-local-shell\/$/m)
  assert.match(gitignore, /^\.creator-launch\/$/m)
})

test('v1.0.0 adaptive center tab: hasReadyCloudVoiceConfig gates AI Orb vs classic Files tab', async () => {
  const { hasReadyCloudVoiceConfig } = await import('../../hub/web/src/voice/provider-routing.js')

  assert.equal(hasReadyCloudVoiceConfig(null), false)
  assert.equal(hasReadyCloudVoiceConfig({ credentials: [], activeProfile: { id: 'native' }, prefs: {} }), false)

  // Disabled or empty secret key -> still false
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', enabled: false, hasApiKey: true }],
      activeProfile: { id: 'custom', stt: { provider: 'native' }, brain: { provider: 'openai_compat', credId: 'c1' }, tts: { provider: 'native' } },
      prefs: { voiceMode: 'pipeline' },
    }),
    false,
  )
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', enabled: true, hasApiKey: false, hasAccessToken: false }],
      activeProfile: { id: 'custom', stt: { provider: 'native' }, brain: { provider: 'openai_compat', credId: 'c1' }, tts: { provider: 'native' } },
      prefs: { voiceMode: 'pipeline' },
    }),
    false,
  )

  // Native profile selected even with keys saved -> false (classic Files tab)
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', enabled: true, hasApiKey: true }],
      activeProfile: { id: 'native', stt: { provider: 'native' }, brain: { provider: 'native' }, tts: { provider: 'native' } },
      prefs: { voiceMode: 'pipeline' },
    }),
    false,
  )

  // Missing/deleted credential on one configured stage -> incomplete -> false
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', enabled: true, hasApiKey: true }],
      activeProfile: {
        id: 'custom',
        stt: { provider: 'volcengine_voice', credId: 'deleted_id' },
        brain: { provider: 'openai_compat', credId: 'c1' },
        tts: { provider: 'native' },
      },
      prefs: { voiceMode: 'pipeline' },
    }),
    false,
  )

  // Complete cloud Brain + native STT/TTS -> true (upgrades to AI Orb)
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', enabled: true, hasApiKey: true }],
      activeProfile: {
        id: 'custom',
        stt: { provider: 'native' },
        brain: { provider: 'openai_compat', credId: 'c1' },
        tts: { provider: 'native' },
      },
      prefs: { voiceMode: 'pipeline' },
    }),
    true,
  )

  // Realtime mode without realtime-capable key -> false; with DashScope key -> true
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'c1', provider: 'openai_compat', baseUrl: 'https://api.deepseek.com/v1', enabled: true, hasApiKey: true }],
      activeProfile: { id: 'native' },
      prefs: { voiceMode: 'realtime' },
    }),
    false,
  )
  assert.equal(
    hasReadyCloudVoiceConfig({
      credentials: [{ id: 'ds1', provider: 'dashscope', enabled: true, hasApiKey: true }],
      activeProfile: { id: 'native' },
      prefs: { voiceMode: 'realtime', realtimeCredId: 'ds1' },
    }),
    true,
  )
})

test('v1.0.0 VoiceVault.deleteCredential resets orphaned custom-profile stages back to native', async () => {
  const { VoiceVault } = await import('../../hub/voice-vault.js')
  const vault = new VoiceVault({ vaultFile: '', secret: 'test-v100-secret' })
  await vault.init()

  const addRes = await vault.upsertCredential({
    provider: 'openai_compat',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: 'sk-test-1234567890',
    defaultModel: 'deepseek-chat',
  })
  assert.equal(addRes.ok, true)
  const credId = addRes.credential.id

  const profRes = await vault.upsertProfile({
    name: 'My Mix',
    stt: { provider: 'native' },
    brain: { provider: 'openai_compat', credId, model: 'deepseek-chat' },
    tts: { provider: 'native' },
    activate: true,
  })
  assert.equal(profRes.ok, true)

  const delRes = await vault.deleteCredential(credId)
  assert.equal(delRes.ok, true)
  const updatedProf = vault.getActiveProfile()
  assert.equal(updatedProf.brain.provider, 'native')
  assert.equal(updatedProf.brain.credId, '')
  assert.equal(updatedProf.brain.model, 'rule-router')
})

test('v1.0.0 AI fallbacks: Siri failed turn error, Gemini jsonMode, TTS catch, and Brain degradation', async () => {
  const { VoiceVault } = await import('../../hub/voice-vault.js')
  const { VoiceCopilotEngine } = await import('../../hub/voice-copilot.js')

  const vault = new VoiceVault({ vaultFile: '', secret: 'test-v100-ai' })
  await vault.init()

  const gemCred = await vault.upsertCredential({
    provider: 'gemini',
    label: 'Gemini',
    apiKey: 'AIzaTestKey123456',
    defaultModel: 'gemini-2.5-flash',
  })
  const prof = await vault.upsertProfile({
    name: 'Gemini Test',
    stt: { provider: 'native' },
    brain: { provider: 'gemini', credId: gemCred.credential.id, model: 'gemini-2.5-flash' },
    tts: { provider: 'gemini', credId: gemCred.credential.id, model: 'gemini-2.5-flash-preview-tts', voice: 'Kore' },
    activate: true,
  })

  const capturedPayloads = []
  let failNetwork = false
  const fakeHub = {
    getStateSnapshot: () => ({ hosts: [{ hostId: 'mac1', hostName: 'Mac', online: true, bridgeState: { tasks: [], approvals: [] } }] }),
    queueHostCommand: () => ({ ok: true }),
    setSessionPinned: () => ({ ok: true }),
    renameSession: () => ({ ok: true }),
  }
  const engine = new VoiceCopilotEngine({
    vault,
    hub: fakeHub,
    fetchImpl: async (url, init) => {
      if (failNetwork) throw new Error('ECONNRESET simulated')
      capturedPayloads.push({ url, body: JSON.parse(init.body) })
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Plain text summary works.' }] } }],
        }),
      }
    },
  })

  // G8: Gemini jsonMode=false must NOT set responseMimeType='application/json'
  const plainRes = await engine._callBrainModel(prof.profile.brain, {
    systemPrompt: 'Summarize',
    userText: 'Hello',
    jsonMode: false,
  })
  assert.equal(plainRes.ok, true)
  assert.equal(capturedPayloads[0].body.generationConfig.responseMimeType, undefined)

  // G8: jsonMode=true sets responseMimeType='application/json'
  await engine._callBrainModel(prof.profile.brain, {
    systemPrompt: 'JSON please',
    userText: 'Hello',
    jsonMode: true,
  })
  assert.equal(capturedPayloads[1].body.generationConfig.responseMimeType, 'application/json')

  // G10: TTS fetch throw returns clean { ok: false, error } instead of crashing
  failNetwork = true
  const ttsErr = await engine.runTts({ text: 'Hello world', profileId: prof.profile.id })
  assert.equal(ttsErr.ok, false)
  assert.ok(ttsErr.error)

  // G2 & G3: Siri / device voice turn with failing cloud brain must NOT reply "已收到。" / "Done."
  const siriErr = await engine.handleSiriAction({
    text: '帮我分析一下今天为什么数据库变慢了',
    profileId: prof.profile.id,
    lang: 'zh',
  })
  assert.equal(siriErr.ok, false)
  assert.notEqual(siriErr.spokenReply, '已收到。')
  assert.match(siriErr.spokenReply, /不可用|密钥/)

  // G2: When cloud brain fails on a rule-routable command (e.g. "现在有什么任务进度"), rule router degrades cleanly
  const degradedRes = await engine.runBrainTurn({
    text: '汇报一下当前所有电脑的任务进度',
    voiceSessionId: 'v100-degrade',
    profileId: prof.profile.id,
  })
  assert.equal(degradedRes.ok, true)
  assert.equal(degradedRes.degraded, true)
  assert.equal(degradedRes.provider, 'native_fallback')
})

test('v1.0.0 privacy defaults: APNs bundleId empty by default and TURN uses ephemeral random secret', async () => {
  const { resolveApnsConfig } = await import('../../hub/apns-push.js')
  const prevBundle = process.env.APNS_BUNDLE_ID
  delete process.env.APNS_BUNDLE_ID
  try {
    const cfg = resolveApnsConfig({})
    assert.equal(cfg.bundleId, '')
    assert.equal(cfg.configured, false)
  } finally {
    if (prevBundle !== undefined) process.env.APNS_BUNDLE_ID = prevBundle
  }

  const { HubCore } = await import('../../hub/hub-core.js')
  const prevTurn = process.env.TURN_SECRET
  delete process.env.TURN_SECRET
  try {
    const hubA = new HubCore({ stateFile: '' })
    const hubB = new HubCore({ stateFile: '' })
    const credA = hubA.getTurnCredentials({ turnUrls: ['turn:turn.example.com:3478'] })
    const credB = hubB.getTurnCredentials({ turnUrls: ['turn:turn.example.com:3478'] })
    assert.ok(credA.iceServers[1].credential)
    assert.notEqual(credA.iceServers[1].credential, credB.iceServers[1].credential)
  } finally {
    if (prevTurn !== undefined) process.env.TURN_SECRET = prevTurn
  }
})

test('v1.0.0 EN i18n coverage and bilingual HTML sandbox slide buttons', async () => {
  const { translateZhStringToEn } = await import('../../hub/web/src/utils/i18n.js')
  const { buildSandboxedHtmlSrcdoc } = await import('../../hub/web/src/utils/html-sandbox.js')

  const samples = [
    '刚才的会话',
    '↩ 立即返回',
    '↩ 返回原位',
    '审批已提交 · 回到刚才在看的「长报告架构复盘」（上次看到 42%）',
    '↩ 已回到「长报告架构复盘」上次阅读位置',
    '📖 待读',
    '📌 待读',
    '📖 待续读',
    '✅ 取消「待读」标记',
    '📖 标为待读（稍后继续看）',
    '🎙️ 麦克风刚热身完成，现在再按住直接说就能秒录',
    '⚡ 豆包正在收尾…',
    '连接实时语音通道超时，请检查网络或 Nginx WebSocket 代理',
    '听：豆包流式识别 · 想：DeepSeek / 方舟 Flash · 说：豆包音色（同 1 把豆包 Key 管听和说）',
    'PDF 加载失败，请重试或直接下载原文件',
    '⚡ HLS 切片秒播 · 720p 高清流畅',
    '⚠️ 已保存，但外部插件服务暂不可达',
    '确定删除外部插件「review-bot」吗？',
    '🎧 Siri 已播报待审批 AGY-101',
  ]
  for (const zh of samples) {
    const en = translateZhStringToEn(zh)
    assert.notEqual(en, zh, `expected EN translation for: ${zh}`)
    // Allow user-provided quoted Chinese session title inside template tests; strip quoted titles before checking CJK
    const stripped = en.replace(/"[^"]*"/g, '')
    assert.doesNotMatch(stripped, /[\u4e00-\u9fff]/, `leaked CJK in EN output for "${zh}": ${en}`)
  }

  const htmlEn = buildSandboxedHtmlSrcdoc('<html><body><div class="slide">1</div></body></html>', { lang: 'en' })
  assert.match(htmlEn, /‹ Prev/)
  assert.match(htmlEn, /Next ›/)
  assert.doesNotMatch(htmlEn, /上一页|下一页/)
})

test('v1.0.0 Mobile/Web separation contracts in CSS, triage-deck, and chat-reading-and-nav', () => {
  const css = readFileSync(resolve(rootDir, 'hub/web/src/styles/app.css'), 'utf8')
  assert.match(css, /@media \(min-width: 769px\) and \(hover: hover\) and \(pointer: fine\)/)
  assert.match(css, /body\.PhoneFrameMode:not\(\.native-ios-shell\) \.app-shell/)

  const triage = readFileSync(resolve(rootDir, 'hub/web/src/triage-deck.js'), 'utf8')
  assert.match(triage, /lastTouchEventAt/)
  assert.match(triage, /ontouchcancel="triageConfirmBtnCancel\(\)"/)

  const readingNav = readFileSync(resolve(rootDir, 'hub/web/src/chat/chat-reading-and-nav.js'), 'utf8')
  assert.match(readingNav, /const chatOpen = isChatStageCurrentlyOpen\(\);/)
  assert.match(readingNav, /if \(!isDesktopSplitLayout\(\)\) \{\s*documentRef\?\.body\?\.classList\?\.add\('mobile-chat-open'\);/)
  assert.match(readingNav, /addEventListener\('pointerdown'/)
})
