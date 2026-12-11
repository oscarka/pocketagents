import test from 'node:test'
import assert from 'node:assert/strict'
import { tryDeterministicByokFastPath, runNativeRuleRouter } from '../../hub/voice/context-and-router.js'
import { evaluateBargeInUtterance, evaluateStreamingBargeIn } from '../../hub/voice-bargein-gate.js'
import { HubAgent } from '../lib/hub-agent.js'
import { translateZhStringToEn } from '../../hub/web/src/utils/i18n.js'

const ONE_APPROVAL = [
  {
    slot: 1,
    hostId: 'mac1',
    agentId: 'sess-1',
    code: 'APPR-001',
    title: '运行 npm test',
    riskLevel: 'L1',
    kind: 'approval',
    options: ['Allow', 'Deny'],
  },
]

const TWO_APPROVALS = [
  ...ONE_APPROVAL,
  {
    slot: 2,
    hostId: 'mac2',
    agentId: 'sess-2',
    code: 'APPR-002',
    title: '修改 package.json',
    riskLevel: 'L1',
    kind: 'approval',
    options: ['Allow', 'Deny'],
  },
]

test('v1.0.1 approval ASR homophone tolerance: accepts 放心 variants ONLY with pending approvals', () => {
  const ctxOne = { lang: 'zh', pendingApprovals: ONE_APPROVAL, tasks: [], now: 1_700_000_000_000 }
  for (const phrase of ['放心', '放心吧。', '放心放心', '放行放行', '嗯，放心吧', '放心1号', '1号放心']) {
    const fast = tryDeterministicByokFastPath(phrase, ctxOne)
    assert.ok(fast, `fast-path should match "${phrase}" when 1 approval is pending`)
    assert.equal(fast.parsed.action.type, 'approve', `"${phrase}" must trigger approve`)
    assert.equal(fast.parsed.action.code, 'APPR-001')

    const native = runNativeRuleRouter(phrase, ctxOne)
    assert.equal(native.action.type, 'approve', `native router must approve "${phrase}"`)
    assert.equal(native.action.code, 'APPR-001')
  }

  // Slot-specific homophone works cleanly even when 2 approvals are pending
  const ctxTwo = { lang: 'zh', pendingApprovals: TWO_APPROVALS, tasks: [], now: 1_700_000_000_000 }
  const slotHit = tryDeterministicByokFastPath('放心2号', ctxTwo)
  assert.ok(slotHit, 'fast-path should match slot-specific "放心2号"')
  assert.equal(slotHit.parsed.action.type, 'approve')
  assert.equal(slotHit.parsed.action.code, 'APPR-002')
  assert.equal(slotHit.parsed.action.slot, 2)

  // Negative guards: hesitation, negation, questions, chained requests, or no pending approvals
  for (const blocked of ['不放心', '别放心', '我不放心', '放心吗？', '放心，你帮我查一下日志']) {
    const fast = tryDeterministicByokFastPath(blocked, ctxOne)
    assert.notEqual(
      fast?.parsed?.action?.type,
      'approve',
      `fast-path must NEVER approve "${blocked}"`,
    )
    const native = runNativeRuleRouter(blocked, ctxOne)
    assert.notEqual(
      native.action?.type,
      'approve',
      `native router must NEVER approve "${blocked}"`,
    )
  }

  // With zero pending approvals, "放心" must NOT trigger approval fast-path
  const ctxEmpty = { lang: 'zh', pendingApprovals: [], tasks: [], now: 1_700_000_000_000 }
  assert.equal(tryDeterministicByokFastPath('放心', ctxEmpty), null)
  assert.equal(tryDeterministicByokFastPath('放心放心', ctxEmpty), null)
  assert.notEqual(runNativeRuleRouter('放心', ctxEmpty).action?.type, 'approve')
})

test('v1.0.1 barge-in gate accepts 放心 homophones only during active approval windows', () => {
  for (const phrase of ['放心', '放心吧', '放心放心', '放心1号', '1号放心']) {
    const u = evaluateBargeInUtterance(phrase, '电脑请求运行测试，请说放行或拒绝', { hasPendingApproval: true })
    assert.equal(u.accept, true, `barge-in should accept "${phrase}" during pending approval`)
    assert.equal(u.reason, 'semantic_approval_decision')

    const s = evaluateStreamingBargeIn(phrase, '电脑请求运行测试，请说放行或拒绝', { hasPendingApproval: true })
    assert.equal(s.interrupt, true, `streaming barge-in should interrupt on "${phrase}" during pending approval`)
    assert.equal(s.reason, 'semantic_approval_decision')
  }

  // Negation / questions must NOT be classified as semantic_approval_decision
  const neg = evaluateBargeInUtterance('不放心', '请说放行或拒绝', { hasPendingApproval: true })
  assert.notEqual(neg.reason, 'semantic_approval_decision')
  const q = evaluateStreamingBargeIn('放心吗？', '请说放行或拒绝', { hasPendingApproval: true })
  assert.notEqual(q.reason, 'semantic_approval_decision')

  // Outside approval window, short 2-char "放心" is NOT a semantic_approval_decision
  const idle = evaluateBargeInUtterance('放心', '任务已经完成了', { hasPendingApproval: false })
  assert.equal(idle.accept, false)
})

test('v1.0.1 HubAgent upgrade_turbo uses 90s shallow fetch and returns error instead of swallowing failure', async () => {
  const calls = []
  const fakeHarnessRouter = { registerAdapter() {}, listSessions: async () => [] }
  const agentOk = new HubAgent({
    config: { hostId: 'mac-mini', hostName: 'no2mini', hubUrl: 'https://hub.example' },
    bridge: { executeHubCommand: async () => ({ ok: true }) },
    logger: { info() {}, warn() {}, error() {} },
    harnessRouter: fakeHarnessRouter,
    execImpl: async (file, args, opts) => {
      calls.push({ file, args, opts })
      return { stdout: '', stderr: '' }
    },
  })

  const okRes = await agentOk.handleHubCommand({ type: 'upgrade_turbo' })
  assert.equal(okRes.ok, true)
  assert.match(String(okRes.version || ''), /^1\.\d+\.\d+$/)
  assert.equal(calls[0].file, 'git')
  assert.ok(calls[0].args.includes('--depth'), 'first git fetch must use shallow --depth 1')
  assert.ok(calls[0].args.includes('+refs/heads/main:refs/remotes/origin/main'))
  assert.equal(calls[0].opts.timeout, 90_000)
  assert.equal(calls[1].file, 'git')
  assert.deepEqual(calls[1].args.slice(2), ['checkout', '-f', '-B', 'main', 'origin/main'])

  // Failure path: when both shallow and full git fetches time out, return { ok: false, error }
  const agentFail = new HubAgent({
    config: { hostId: 'mac-mini', hostName: 'no2mini', hubUrl: 'https://hub.example' },
    bridge: { executeHubCommand: async () => ({ ok: true }) },
    logger: { info() {}, warn() {}, error() {} },
    harnessRouter: fakeHarnessRouter,
    execImpl: async () => {
      throw new Error('Command failed: git fetch timed out')
    },
  })

  const failRes = await agentFail.handleHubCommand({ type: 'upgrade_turbo' })
  assert.equal(failRes.ok, false)
  assert.match(String(failRes.error || ''), /拉取最新代码失败/)
})

test('v1.0.1 i18n translates remote upgrade failure & slow-background toasts to EN', () => {
  const enErr = translateZhStringToEn('⚠️ 电脑「no2mini」升级失败：Git timeout')
  assert.equal(enErr, '⚠️ Computer "no2mini" upgrade failed: Git timeout')

  const enSlow = translateZhStringToEn('⏳ 电脑「no2mini」仍在后台拉取更新，稍后下拉刷新即可查看最新版本号')
  assert.equal(enSlow, '⏳ Computer "no2mini" is still updating in the background — pull to refresh shortly')
})
