import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  clearLocalAntigravityRevertCeilings,
  discoverAntigravityHubInstances,
  previewAntigravityRevert,
  revertAntigravityToStep,
  shutdownEphemeralRevertHub,
} from '../lib/antigravity-ide.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..', '..')

function makeMockPsExec({ port = 43220, csrf = 'csrf_stale_ide', pid = 88001, extraHubs = [] } = {}) {
  const hubs = [{ port, csrf, pid }, ...extraHubs]
  return async (cmd, args) => {
    const joined = `${cmd} ${(args || []).join(' ')}`
    if (cmd === 'ps' || joined.includes('ps ')) {
      return {
        stdout: hubs
          .map(h => `${h.pid} /Applications/Antigravity.app/Contents/Resources/bin/language_server --csrf_token ${h.csrf} --workspace_id ws_${h.pid}`)
          .join('\n') + '\n',
        stderr: '',
      }
    }
    if (cmd === 'lsof' || joined.includes('lsof')) {
      return {
        stdout: hubs.map(h => `p${h.pid}\nn127.0.0.1:${h.port}`).join('\n') + '\n',
        stderr: '',
      }
    }
    return { stdout: '', stderr: '' }
  }
}

function makeFakeSpawnTracker() {
  const spawned = []
  const spawnImpl = (bin, args, opts = {}) => {
    const idx = spawned.length
    const child = new EventEmitter()
    child.pid = 79000 + idx
    child.killed = false
    child.exitCode = null
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {
      child.killed = true
      child.exitCode = 0
      child.emit('exit', 0)
    }
    spawned.push({ bin, args, env: opts?.env || {}, child })
    return child
  }
  return { spawned, spawnImpl }
}

test('stale IDE hub with targetSummary.stepCount <= stepIndex proactively calls LoadTrajectory and succeeds', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const convId = '11111111-aaaa-bbbb-cccc-000000000001'
  const execImpl = makeMockPsExec({ port: 43221, csrf: 'csrf_reload_ok' })
  let loaded = false
  const calls = []
  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ url, body })
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: {
            [convId]: { stepCount: loaded ? 31820 : 31818 },
          },
        }),
      }
    }
    if (url.endsWith('/LoadTrajectory')) {
      loaded = true
      return { ok: true, status: 200, json: async () => ({}) }
    }
    if (url.endsWith('/GetRevertPreview')) {
      if (!loaded && body.stepIndex >= 31818) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'invalid_argument', message: `step_index out of bounds: ${body.stepIndex}` }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          codeEditPreviews: [{ fileUri: 'file:///Users/cc/app/src/main.js', actionType: 'CODE_REVERT_ACTION_TYPE_MODIFY' }],
        }),
      }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const res = await previewAntigravityRevert(`agy-ide:${convId}`, 31818, {
    preferredCwd: '/Users/cc/app',
    targetText: '现在可以听得到吗？我是12345。',
    execImpl,
    fetchImpl,
    allowEphemeralHub: false,
  })
  assert.equal(res.ok, true)
  assert.equal(res.engine, 'connect-rpc')
  assert.equal(res.stepIndex, 31818)
  assert.equal(res.fileCount, 1)
  assert.ok(calls.some(c => c.url.endsWith('/LoadTrajectory')), 'must call LoadTrajectory when summary.stepCount <= stepIndex')
})

test('when running IDE hub stays stuck with step_index out of bounds, falls back to fresh disk-reading ephemeral agy --hub', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const convId = '22222222-aaaa-bbbb-cccc-000000000002'
  const idePort = 43222
  const ephPort = 54322
  const execImpl = makeMockPsExec({ port: idePort, csrf: 'csrf_stuck_ide' })
  const { spawned, spawnImpl } = makeFakeSpawnTracker()

  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {}
    const isIde = url.includes(`127.0.0.1:${idePort}`)
    const isEph = url.includes(`127.0.0.1:${ephPort}`)
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: isIde
            ? { [convId]: { stepCount: 31818 } }
            : { [convId]: { stepCount: 31820 } },
        }),
      }
    }
    if (url.endsWith('/GetCascadeModelConfigData')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M532' } } }),
      }
    }
    if (url.endsWith('/GetCascadeTrajectorySteps')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: isIde
            ? [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: '更早之前的消息' } }]
            : [],
        }),
      }
    }
    if (url.endsWith('/GetRevertPreview')) {
      if (isIde) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'unknown', message: 'failed to get revert preview: step_index out of bounds: 31818' }),
        }
      }
      if (isEph && body.stepIndex === 31818) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ codeEditPreviews: [] }),
        }
      }
    }
    if (url.endsWith('/RevertToCascadeStep')) {
      if (isIde) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'unknown', message: 'step_index out of bounds: 31818' }),
        }
      }
      if (isEph && body.stepIndex === 31818) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ metadata: { revertedUris: [] } }),
        }
      }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  try {
    const prevRes = await previewAntigravityRevert(`agy-ide:${convId}`, 31818, {
      preferredCwd: '/Users/cc/app',
      targetText: '现在可以听得到吗？我是12345。',
      execImpl,
      fetchImpl,
      spawnImpl,
      cliPath: '/Users/tester/.gemini/bin/agy',
      home: '/Users/tester',
      portAllocator: async () => ephPort,
    })
    assert.equal(prevRes.ok, true)
    assert.equal(prevRes.engine, 'agy-ephemeral-hub')
    assert.equal(prevRes.stepIndex, 31818)
    assert.equal(spawned.length, 1, 'should boot fresh ephemeral agy --hub when IDE hub stays out of bounds')

    // Regression guard: discoverAntigravityHubInstances must filter out active ephemeral hub PID/address without throwing
    const mixedExec = async (cmd, args) => {
      if (cmd === 'ps') {
        const ideOut = (await execImpl(cmd, args)).stdout
        return {
          stdout: `${spawned[0].child.pid} /Users/tester/.gemini/bin/agy --hub --hub-port=${ephPort} --app_data_dir=antigravity --csrf_token=tok\n${ideOut}`,
          stderr: '',
        }
      }
      return execImpl(cmd, args)
    }
    const discovered = await discoverAntigravityHubInstances({ execImpl: mixedExec })
    assert.equal(discovered.length, 1, 'must keep real IDE hub while excluding active ephemeral revert hub')
    assert.equal(discovered[0].port, idePort)

    const revRes = await revertAntigravityToStep(`agy-ide:${convId}`, 31818, {
      conversationOnly: true,
      preferredCwd: '/Users/cc/app',
      targetText: '现在可以听得到吗？我是12345。',
      execImpl,
      fetchImpl,
      spawnImpl,
      cliPath: '/Users/tester/.gemini/bin/agy',
      home: '/Users/tester',
      portAllocator: async () => ephPort,
    })
    assert.equal(revRes.ok, true)
    assert.equal(revRes.engine, 'agy-ephemeral-hub')
    assert.equal(revRes.stepIndex, 31818)
    assert.equal(revRes.conversationOnly, true)
  } finally {
    shutdownEphemeralRevertHub()
    clearLocalAntigravityRevertCeilings()
  }
})

test('warm standalone ephemeral hub returning out-of-bounds respawns fresh ephemeral hub reading disk', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const prevLsAddr = process.env.ANTIGRAVITY_LS_ADDRESS
  const prevLsCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN
  delete process.env.ANTIGRAVITY_LS_ADDRESS
  delete process.env.ANTIGRAVITY_CSRF_TOKEN

  const convId = '33333333-aaaa-bbbb-cccc-000000000003'
  const emptyPsExec = async () => ({ stdout: '', stderr: '' })
  const { spawned, spawnImpl } = makeFakeSpawnTracker()
  let nextPort = 54331

  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {}
    const isFirstWarm = url.includes('127.0.0.1:54331')
    const isFreshSecond = url.includes('127.0.0.1:54332')
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: { [convId]: { stepCount: isFirstWarm ? 100 : 102 } },
        }),
      }
    }
    if (url.endsWith('/GetCascadeTrajectorySteps')) {
      return { ok: true, status: 200, json: async () => ({ steps: [] }) }
    }
    if (url.endsWith('/GetRevertPreview')) {
      if (isFirstWarm && body.stepIndex >= 100) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ code: 'unknown', message: `step_index out of bounds: ${body.stepIndex}` }),
        }
      }
      if (isFreshSecond && body.stepIndex === 100) {
        return { ok: true, status: 200, json: async () => ({ codeEditPreviews: [] }) }
      }
      return { ok: true, status: 200, json: async () => ({ codeEditPreviews: [] }) }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  try {
    // 1. First preview warms up ephemeral hub on port 54331
    const r1 = await previewAntigravityRevert(`agy-ide:${convId}`, 50, {
      execImpl: emptyPsExec,
      fetchImpl,
      spawnImpl,
      cliPath: '/Users/tester/.gemini/bin/agy',
      home: '/Users/tester',
      portAllocator: async () => nextPort++,
    })
    assert.equal(r1.ok, true)
    assert.equal(spawned.length, 1)

    // 2. Later user sends a new ACP prompt at step 100 -> warm hub 54331 is stale -> must restart fresh hub on 54332!
    const r2 = await previewAntigravityRevert(`agy-ide:${convId}`, 100, {
      targetText: '新发的消息',
      execImpl: emptyPsExec,
      fetchImpl,
      spawnImpl,
      cliPath: '/Users/tester/.gemini/bin/agy',
      home: '/Users/tester',
      portAllocator: async () => nextPort++,
    })
    assert.equal(r2.ok, true)
    assert.equal(r2.stepIndex, 100)
    assert.equal(spawned.length, 2, 'must respawn fresh ephemeral hub when warm hub returns out of bounds')
    assert.equal(spawned[0].child.killed, true, 'old stale ephemeral hub must be shut down')
  } finally {
    if (prevLsAddr === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS
    else process.env.ANTIGRAVITY_LS_ADDRESS = prevLsAddr
    if (prevLsCsrf === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN
    else process.env.ANTIGRAVITY_CSRF_TOKEN = prevLsCsrf
    shutdownEphemeralRevertHub()
    clearLocalAntigravityRevertCeilings()
  }
})

test('drifted transcript stepIndex reconciles safely to live USER_INPUT step matching targetText', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const convId = '44444444-aaaa-bbbb-cccc-000000000004'
  const execImpl = makeMockPsExec({ port: 43224, csrf: 'csrf_drift_fix' })
  const revertCalls = []

  // Live trajectory has 31817 steps (0..31816); target message actually lives at index 31815
  // while transcript.jsonl reported drifted step_index 31818.
  const tailSteps = Array.from({ length: 80 }, (_, idx) => {
    const liveIdx = 31737 + idx
    if (liveIdx === 31810) {
      return { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text: '<USER_REQUEST>前一条不相关的指令</USER_REQUEST>' }] } }
    }
    if (liveIdx === 31815) {
      return { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text: '<USER_REQUEST>现在可以听得到吗？我是12345。</USER_REQUEST>' }] } }
    }
    return { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', content: 'ok' }
  })

  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {}
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ trajectorySummaries: { [convId]: { stepCount: 31817 } } }),
      }
    }
    if (url.endsWith('/GetCascadeModelConfigData')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M532' } } }),
      }
    }
    if (url.endsWith('/GetCascadeTrajectorySteps')) {
      assert.equal(body.stepOffset, 31737, 'must only fetch lightweight 80-step tail, never stepOffset 0')
      return { ok: true, status: 200, json: async () => ({ steps: tailSteps }) }
    }
    if (url.endsWith('/GetRevertPreview')) {
      if (body.stepIndex >= 31817) {
        return { ok: false, status: 500, json: async () => ({ code: 'unknown', message: `step_index out of bounds: ${body.stepIndex}` }) }
      }
      return { ok: true, status: 200, json: async () => ({ codeEditPreviews: [] }) }
    }
    if (url.endsWith('/RevertToCascadeStep')) {
      revertCalls.push(body)
      if (body.stepIndex >= 31817) {
        return { ok: false, status: 500, json: async () => ({ code: 'unknown', message: `step_index out of bounds: ${body.stepIndex}` }) }
      }
      return { ok: true, status: 200, json: async () => ({ metadata: { revertedUris: [] } }) }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const prevRes = await previewAntigravityRevert(`agy-ide:${convId}`, 31818, {
    targetText: '现在可以听得到吗？我是12345。',
    execImpl,
    fetchImpl,
    allowEphemeralHub: false,
  })
  assert.equal(prevRes.ok, true)
  assert.equal(prevRes.stepIndex, 31815, 'preview must return reconciled live step index')

  const revRes = await revertAntigravityToStep(`agy-ide:${convId}`, 31818, {
    conversationOnly: true,
    targetText: '现在可以听得到吗？我是12345。',
    execImpl,
    fetchImpl,
    allowEphemeralHub: false,
  })
  assert.equal(revRes.ok, true)
  assert.equal(revRes.stepIndex, 31815, 'revert must use reconciled live step index')
  assert.equal(revertCalls[revertCalls.length - 1].stepIndex, 31815)
})

test('unmatched out-of-bounds step refuses to guess a wrong message and returns friendly Chinese error', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const convId = '55555555-aaaa-bbbb-cccc-000000000005'
  const execImpl = makeMockPsExec({ port: 43225, csrf: 'csrf_guard' })
  const attemptedRevertIndices = []

  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {}
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ trajectorySummaries: { [convId]: { stepCount: 10 } } }),
      }
    }
    if (url.endsWith('/GetCascadeModelConfigData')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ defaultOverrideModelConfig: { modelOrAlias: { model: 'MODEL_PLACEHOLDER_M532' } } }),
      }
    }
    if (url.endsWith('/GetCascadeTrajectorySteps')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          steps: [
            // Short 1-char message must NEVER false-match "好的，帮我看看这个报错"
            { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: '好' } },
          ],
        }),
      }
    }
    if (url.endsWith('/RevertToCascadeStep')) {
      attemptedRevertIndices.push(body.stepIndex)
      return {
        ok: false,
        status: 500,
        json: async () => ({ code: 'unknown', message: `step_index out of bounds: ${body.stepIndex}` }),
      }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const res = await revertAntigravityToStep(`agy-ide:${convId}`, 31818, {
    conversationOnly: true,
    targetText: '好的，帮我看看这个报错',
    execImpl,
    fetchImpl,
    allowEphemeralHub: false,
  })
  assert.equal(res.ok, false)
  assert.deepEqual(attemptedRevertIndices, [31818], 'must NEVER retry with an unrelated step index')
  assert.match(res.error, /尚未同步到可撤回检查点|已被撤回/)
  assert.doesNotMatch(res.error, /step_index out of bounds/i, 'must replace raw protobuf error with clear Chinese explanation')
})

test('multi-hub prefers hub covering requested stepIndex and UI/host-agent forward targetText', async () => {
  shutdownEphemeralRevertHub()
  clearLocalAntigravityRevertCeilings()
  const convId = '66666666-aaaa-bbbb-cccc-000000000006'
  const execImpl = makeMockPsExec({
    port: 43226,
    csrf: 'csrf_old_hub',
    pid: 88101,
    extraHubs: [{ port: 43227, csrf: 'csrf_new_hub', pid: 88102 }],
  })
  const previewHosts = []
  const fetchImpl = async (url) => {
    const isOld = url.includes('127.0.0.1:43226')
    if (url.endsWith('/GetAllCascadeTrajectories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          trajectorySummaries: { [convId]: { stepCount: isOld ? 31818 : 31820 } },
        }),
      }
    }
    if (url.endsWith('/GetRevertPreview')) {
      previewHosts.push(isOld ? 'old' : 'new')
      return { ok: true, status: 200, json: async () => ({ codeEditPreviews: [] }) }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const res = await previewAntigravityRevert(`agy-ide:${convId}`, 31818, {
    execImpl,
    fetchImpl,
    allowEphemeralHub: false,
  })
  assert.equal(res.ok, true)
  assert.deepEqual(previewHosts, ['new'], 'must try hub with stepCount > stepIndex before stale hub')

  const uiSrc = await readFile(resolve(REPO_ROOT, 'hub/web/src/chat/antigravity-tools-ui.js'), 'utf8')
  const agentSrc = await readFile(resolve(REPO_ROOT, 'dsh-feishu/lib/hub-agent.js'), 'utf8')
  assert.match(uiSrc, /targetText:\s*activeRevertState\.msgText/)
  assert.match(uiSrc, /targetText:\s*st\.msgText/)
  assert.match(uiSrc, /activeRevertState\.stepIndex\s*=\s*result\.stepIndex/)
  assert.match(agentSrc, /targetText:\s*String\(cmd\.targetText\s*\|\|\s*''\)/)
})
