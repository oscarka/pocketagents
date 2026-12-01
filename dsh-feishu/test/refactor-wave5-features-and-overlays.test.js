import test from 'node:test'
import assert from 'node:assert/strict'

import {
  FALLBACK_MODEL_CATALOG,
  isLegacyStaticAgyFallback,
  getHarnessModelCatalog,
  resolveModelShortLabel,
  cleanModelHumanLabel,
  createModelPickerController,
} from '../../hub/web/src/features/model-picker.js'
import { createSessionListRenderer } from '../../hub/web/src/features/session-list-renderer.js'
import {
  inferHostHomeDir,
  computeParentDirPath,
  joinRemotePath,
  createNewTaskController,
} from '../../hub/web/src/features/new-task-controller.js'
import { createSessionActionsController } from '../../hub/web/src/features/session-actions.js'
import { createHostManagementController } from '../../hub/web/src/features/host-management-controller.js'
import {
  getSubServerKeyBase64Url,
  createPushAndSecurityController,
} from '../../hub/web/src/features/push-and-security-controller.js'
import { createOverlayRouter } from '../../hub/web/src/ui/overlay-router.js'

function createMemStorage() {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)) },
    removeItem: k => { m.delete(k) },
  }
}

test('Wave 5 model-picker: 27-model fallback, legacy 13-model upgrade, label cleaning & selection persistence', () => {
  assert.equal(FALLBACK_MODEL_CATALOG['antigravity-ide'].models.length, 27)
  const legacy13 = Array.from({ length: 13 }, (_, i) => ({
    value: i === 0 ? 'MODEL_PLACEHOLDER_M417' : i === 6 ? 'MODEL_PLACEHOLDER_M402' : i === 12 ? 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM' : `M_${i}`,
    label: `Legacy ${i}`,
  }))
  const hostNoLive = { bridgeState: { tasks: [{ harness: 'antigravity-ide', hasLiveSummary: false }], modelCatalog: { 'antigravity-ide': { models: legacy13 } } } }
  assert.equal(isLegacyStaticAgyFallback({ models: legacy13 }, hostNoLive), true)
  assert.equal(getHarnessModelCatalog(hostNoLive, 'antigravity-ide').models.length, 27)

  assert.equal(resolveModelShortLabel(FALLBACK_MODEL_CATALOG['antigravity-ide'], 'gemini-4-neon-high'), 'Gemini 4 Neon (High)')
  assert.equal(cleanModelHumanLabel('Claude Sonnet (claude-sonnet-4-20250514) (High 深度思考)'), 'Claude Sonnet (High)')

  const storage = createMemStorage()
  let closed = ''
  const picker = createModelPickerController({
    getHubState: () => ({ hosts: [] }),
    getActiveSessionId: () => 's1',
    closeSheet: id => { closed = id },
    storage,
    documentRef: null,
  })
  picker.selectModelFromPicker('chat', 'MODEL_PLACEHOLDER_M532')
  assert.equal(picker.selectedSessionModels.s1, 'MODEL_PLACEHOLDER_M532')
  assert.equal(JSON.parse(storage.getItem('dsh_selected_session_models_v1')).s1, 'MODEL_PLACEHOLDER_M532')
  assert.equal(closed, 'modelPickerSheet')
})

test('Wave 5 session-list-renderer: renders pinned group, offline dimmed row, and reading filter pill', () => {
  const elements = {
    projectStrip: { innerHTML: '', children: [], scrollLeft: 0 },
    mainViewport: { innerHTML: '', scrollTop: 0, querySelector: () => null },
  }
  const sessions = [
    { id: 's1', hostId: 'h1', hostName: 'Mac', hostOnline: true, harness: 'antigravity-ide', title: '置顶会话', project: 'proj-a', status: 'running', pinned: true, lastRole: 'assistant', lastPreview: '工作中', timeLabel: '刚刚' },
    { id: 's2', hostId: 'h2', hostName: 'Win', hostOnline: false, harness: 'codex', title: '离线会话', project: 'proj-b', status: 'running', pinned: false, lastRole: 'assistant', lastPreview: '历史', timeLabel: '10m' },
  ]
  const renderer = createSessionListRenderer({
    isDemoMode: true,
    getHubState: () => ({ hosts: [{ hostId: 'h1', hostName: 'Mac', online: true }, { hostId: 'h2', hostName: 'Win', online: false }] }),
    getCurrentHostId: () => 'ALL_HOSTS',
    getCurrentProject: () => 'ALL',
    getReadingBookmarks: () => ({ s2: { mode: 'manual', percent: 50 } }),
    getNormalizedSessions: () => sessions,
    documentRef: { getElementById: id => elements[id] || null },
    windowRef: {},
  })

  renderer.renderProjectStrip(sessions)
  assert.match(elements.projectStrip.innerHTML, /SMART_READING/)
  assert.match(elements.projectStrip.innerHTML, /openTriageDeckMode\(\)/)

  renderer.renderSessionList(sessions)
  assert.match(elements.mainViewport.innerHTML, /📌 置顶对话/)
  assert.match(elements.mainViewport.innerHTML, /row-host-offline/)
  assert.match(elements.mainViewport.innerHTML, /⚪ 离线 · 上次运行中/)
})

test('Wave 5 new-task-controller: path inference/join helpers and new_session command dispatch', async () => {
  assert.equal(inferHostHomeDir({}, [{ cwd: '/Users/cc/app/sub' }]), '/Users/cc')
  assert.equal(computeParentDirPath('/Users/cc/app/'), '/Users/cc')
  assert.equal(computeParentDirPath('/'), '')
  assert.equal(joinRemotePath('/Users/cc', 'new-app', '/Users/cc'), '/Users/cc/new-app')
  assert.equal(joinRemotePath('/Users/cc', '~/demo', '/Users/cc'), '/Users/cc/demo')

  const dispatched = []
  const inputEl = { value: '帮我新建测试任务' }
  const ctrl = createNewTaskController({
    getHubState: () => ({ hosts: [{ hostId: 'mac-1', hostName: 'Mac', bridgeState: { workspaces: [{ cwd: '/Users/cc/proj' }] } }] }),
    getCurrentHostId: () => 'mac-1',
    getNewTaskModel: () => 'MODEL_PLACEHOLDER_M532',
    dispatchHostCommand: async (hostId, payload) => {
      dispatched.push({ hostId, payload })
      return { ok: true }
    },
    documentRef: { getElementById: id => (id === 'newTaskInput' ? inputEl : null) },
    windowRef: null,
  })
  ctrl.selectNewTaskHost('mac-1')
  ctrl.selectNewTaskHarness('antigravity-ide')
  ctrl.selectNewTaskProject('/Users/cc/new-ws', true)
  await ctrl.submitNewTask()
  assert.equal(dispatched.length, 1)
  assert.equal(dispatched[0].payload.type, 'new_session')
  assert.equal(dispatched[0].payload.createDir, true)
  assert.equal(dispatched[0].payload.model, 'MODEL_PLACEHOLDER_M532')
})

test('Wave 5 session-actions, host-management, push-security, and overlay-router: core invariants', async () => {
  // 1) session-actions: jumpToSessionFiles calls openChat (never undefined openSession!)
  let openedChatId = ''
  let setCwd = ''
  const actionsCtrl = createSessionActionsController({
    setFileProjectCwd: c => { setCwd = c },
    openChat: id => { openedChatId = id },
    openInChatFileDrawer: async () => {},
  })
  await actionsCtrl.jumpToSessionFiles('mac-1', 'sess-9', '/Users/cc/repo')
  assert.equal(openedChatId, 'sess-9')
  assert.equal(setCwd, '/Users/cc/repo')

  // 2) host-management: migration wizard swaps hosts & toggles flags cleanly
  const migBody = { innerHTML: '' }
  const hostCtrl = createHostManagementController({
    getHubState: () => ({ hosts: [{ hostId: 'h1', hostName: 'Mac A' }, { hostId: 'h2', hostName: 'Mac B' }] }),
    documentRef: { getElementById: id => (id === 'migrateWizardBody' ? migBody : null) },
  })
  hostCtrl.openMigrateWizard()
  assert.match(migBody.innerHTML, /setMigSwitchFeishu\(this\.checked\)/)
  hostCtrl.swapMigrateHosts()
  assert.match(migBody.innerHTML, /Mac B[\s\S]*源电脑/)

  // 3) push-and-security: isolated APNs bridge detection & VAPID key base64url helper
  assert.equal(getSubServerKeyBase64Url({ options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer } }), 'AQID')
  const pushCtrl = createPushAndSecurityController({
    windowRef: { __dshNativePush: { supported: true } },
  })
  assert.equal(pushCtrl.isNativeIosApnsBridge(), true)

  // 4) overlay-router: tracks overlays once, pops LIFO cleanly on dismiss
  let closedCount = 0
  const router = createOverlayRouter({
    historyRef: { state: null, pushState() {}, back() {} },
    documentRef: null,
    windowRef: null,
  })
  router.trackOverlay('sheet:a', () => { closedCount += 1 })
  router.trackOverlay('sheet:a', () => { closedCount += 99 }) // deduped!
  assert.equal(router.overlayStack.length, 1)
  router.dismissOverlay('sheet:a')
  assert.equal(router.overlayStack.length, 0)
  assert.equal(closedCount, 1)
})
