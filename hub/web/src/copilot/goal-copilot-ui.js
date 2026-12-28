/**
 * 独立可插拔的通用「对话下方多插件展示栏」前端控制器（协议 v1.1，与 controller.js 主逻辑完全隔离）
 *
 * 设计原则：
 * 1. 关闭或无匹配工作区插件时：对话界面 0 额外元素、0 网络请求、0 视觉打扰。
 * 2. 支持同时挂载多个外部插件，按工作区白名单自动路由、各自独立展示卡片与回调。
 * 3. 完全向后兼容 v1 单插件接口；所有展示内容与按钮 100% 由外部插件服务数据驱动。
 */

import { applyLangToDom, getLangPref, translateZhStringToEn } from '../utils/i18n.js'
import { escJsStr } from '../utils/format.ts'

function applyLangSafe(el) {
  if (el && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    applyLangToDom(el, getLangPref())
  }
}

function matchesWorkspaceRuleClient(rule = '', { cwd = '', project = '' } = {}) {
  const cleanRule = String(rule || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (!cleanRule) return true
  const cleanProject = String(project || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const cleanCwd = String(cwd || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (cleanProject && (cleanProject === cleanRule || cleanProject.endsWith(`/${cleanRule}`))) {
    return true
  }
  if (cleanCwd) {
    if (cleanCwd === cleanRule) return true
    if (cleanCwd.endsWith(`/${cleanRule}`)) return true
    if (cleanCwd.includes(`/${cleanRule}/`)) return true
  }
  return false
}

function matchesPluginWorkspaceClient(plugin, session) {
  const allowed = Array.isArray(plugin?.scope?.allowedWorkspaces) ? plugin.scope.allowedWorkspaces : []
  if (allowed.length === 0) return true
  return allowed.some(rule =>
    matchesWorkspaceRuleClient(rule, { cwd: session?.cwd || '', project: session?.project || '' }),
  )
}

export function createGoalCopilotUi(deps) {
  let pluginConfig = {
    enabled: false,
    anyEnabled: false,
    pluginUrl: '',
    hasAuthToken: false,
    authTokenPreview: '',
    brainTarget: 'none',
    connected: false,
    detail: null,
    error: '',
    loaded: false,
    plugins: [],
  }
  let healthByPluginId = {}
  let panelByKey = {}
  let streamingByKey = {}
  let thinkingCollapsedByKey = {}
  let inlineInputByKey = {} // { [pluginKey]: { optIndex, placeholder, label } }
  let activeAbortByKey = {}
  let lastSessionStatusByKey = {}
  let pendingSyncTimers = {}
  let inFlightRefreshPromise = null

  // Settings subpage UI state
  let editingPluginId = ''
  let isAddingNewPlugin = false
  let justGeneratedToken = null // { pluginId, token }
  const paUpdateStatusByKey = {}
  const DISMISSED_CARDS_KEY = 'dsh_dismissed_plugin_cards_v1'
  let dismissedPaCardSigByKey = {}
  let dismissedHttpPanelSigByKey = {}
  try {
    const saved = typeof localStorage !== 'undefined' && JSON.parse(localStorage.getItem(DISMISSED_CARDS_KEY) || 'null')
    if (saved && typeof saved === 'object') {
      if (saved.pa && typeof saved.pa === 'object') dismissedPaCardSigByKey = saved.pa
      if (saved.http && typeof saved.http === 'object') dismissedHttpPanelSigByKey = saved.http
    }
  } catch { }
  const saveDismissedCards = () => {
    try {
      if (typeof localStorage === 'undefined') return
      const pruneMap = m => {
        const ks = Object.keys(m)
        if (ks.length > 200) ks.slice(0, ks.length - 200).forEach(k => delete m[k])
      }
      pruneMap(dismissedPaCardSigByKey)
      pruneMap(dismissedHttpPanelSigByKey)
      localStorage.setItem(DISMISSED_CARDS_KEY, JSON.stringify({ pa: dismissedPaCardSigByKey, http: dismissedHttpPanelSigByKey }))
    } catch { }
  }
  const computeHttpPanelSig = pnl => {
    if (!pnl || typeof pnl !== 'object') return ''
    return `${Number(pnl.updatedAt || pnl.at || 0)}:${String(pnl.title || '').slice(0, 48)}:${String(pnl.badge || '').slice(0, 32)}:${String(pnl.body || '').slice(0, 80)}`
  }
  const selectedChatCardIdBySessionKey = {}
  const lastNewestCardSigBySessionKey = {}
  const MUTED_KEY = 'dsh_session_muted_plugins_v1'
  let mutedByKey = {}
  try {
    const p = typeof localStorage !== 'undefined' && JSON.parse(localStorage.getItem(MUTED_KEY) || 'null')
    if (p && typeof p === 'object') mutedByKey = p
  } catch { }
  const saveMuted = () => {
    try {
      if (typeof localStorage === 'undefined') return
      const ks = Object.keys(mutedByKey)
      if (ks.length > 200) ks.sort((a, b) => (mutedByKey[a]?.at || 0) - (mutedByKey[b]?.at || 0)).slice(0, ks.length - 200).forEach(k => delete mutedByKey[k])
      localStorage.setItem(MUTED_KEY, JSON.stringify(mutedByKey))
    } catch { }
  }
  const muteKey = (s, pid) => `${s?.hostId || 'local'}::${s?.id || ''}::${String(pid || '').trim()}`
  const isMutedForSession = (s, pid, evCount = 0) => {
    const k = s?.id && pid ? muteKey(s, pid) : ''
    const rec = k && mutedByKey[k]
    if (!rec) return false
    if (evCount > (rec.evCount || 0)) { delete mutedByKey[k]; saveMuted(); return false }
    return true
  }
  const unmuteForSession = (s, pid) => {
    const k = s?.id && pid ? muteKey(s, pid) : ''
    if (k && mutedByKey[k]) { delete mutedByKey[k]; saveMuted() }
  }
  const deactivateForSession = (session, triggerId = '') => {
    const s = session || deps.getActiveSession?.()
    const raw = String(triggerId || '').trim()
    if (!s?.id || !raw) return false
    const pid = raw.startsWith('pa:') ? raw.slice(3).slice(raw.slice(3).lastIndexOf(':') + 1) : raw
    if (!pid) return false
    const pa = getEnabledPocketAgentsStudioPluginsForSession(s).find(p => p.id === pid)
    mutedByKey[muteKey(s, pid)] = { evCount: pa ? getMatchingPaToolEvents(pa, s).length : 0, at: Date.now() }
    saveMuted()
    const pKey = makePluginKey(pid, s.hostId, s.id)
    try { activeAbortByKey[pKey]?.abort() } catch { }
    delete activeAbortByKey[pKey]
    panelByKey[pKey] = streamingByKey[pKey] = inlineInputByKey[pKey] = null
    const sig = pa && deps.getPluginStudioSync?.()?.computePaTelemetrySig(pa, s)
    if (sig) dismissedPaCardSigByKey[`${s.hostId || ''}:${s.id || ''}:${pa.id}`] = sig
    renderForActiveSession(s)
    deps.showToast?.(`已将「${pa?.name || getEnabledPlugins().find(p => p.id === pid)?.name || pid}」移出本对话`)
    return true
  }

  function getInstalledPocketAgentsPlugins() {
    const hosts = deps.getHubState?.()?.hosts || []
    const isLive = typeof deps.isHostLiveOnline === 'function' ? deps.isHostLiveOnline : h => Boolean(h && h.online !== false)
    const out = []
    for (const h of hosts) {
      const online = isLive(h)
      for (const p of h?.bridgeState?.pocketagentsPlugins || []) {
        if (p?.id) out.push({ ...p, hostId: h.hostId, hostName: h.hostName || h.hostId, hostOnline: online })
      }
    }
    return out
  }

  function getEnabledPocketAgentsStudioPluginsForSession(session) {
    if (!session) return []
    const host = (deps.getHubState?.()?.hosts || []).find(h => h.hostId === session.hostId)
    return (host?.bridgeState?.pocketagentsPlugins || []).filter(p => p && p.enabled && p.studioPanel)
  }

  function setPocketAgentsUpdateStatus(hostId, pluginId, status) {
    const key = `${String(hostId || '').trim()}:${String(pluginId || '').trim()}`
    if (!status) delete paUpdateStatusByKey[key]
    else paUpdateStatusByKey[key] = status
    deps.rerenderSettings?.()
  }

  function getPluginStateSig() {
    const updSig = Object.keys(paUpdateStatusByKey).sort().map(k => {
      const v = paUpdateStatusByKey[k] || {}
      return `${k}:${v.checking ? 1 : 0}:${v.hasUpdate ? 1 : 0}:${v.remoteShortSha || ''}:${v.error || ''}`
    }).join('|')
    const studioLoaded = deps.getPluginStudioSync?.() ? 1 : 0
    return `${editingPluginId}:${isAddingNewPlugin ? 1 : 0}:${justGeneratedToken?.pluginId || ''}:${studioLoaded}:${updSig}`
  }

  function makeSessionKey(hostId, agentId) {
    return `${String(hostId || 'local')}::${String(agentId || '')}`
  }

  function makePluginKey(pluginId, hostId, agentId) {
    return `${String(pluginId || 'default')}::${String(hostId || 'local')}::${String(agentId || '')}`
  }

  function getAuthHeaders(extra = {}) {
    const token = deps.getToken?.() || ''
    return {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    }
  }

  function esc(s) {
    return typeof deps.esc === 'function' ? deps.esc(s) : String(s ?? '')
  }

  function escJsArg(s) {
    return escJsStr(s)
  }

  function getEnabledPlugins() {
    return (Array.isArray(pluginConfig.plugins) ? pluginConfig.plugins : []).filter(p => p && p.enabled && p.pluginUrl)
  }

  function getMatchingPluginsForSession(session) {
    const enabled = getEnabledPlugins()
    if (!session) return []
    return enabled.filter(p => matchesPluginWorkspaceClient(p, session))
  }

  function getPluginLabel(plugin) {
    const h = healthByPluginId[plugin?.id]
    return String(plugin?.shortLabel || h?.detail?.shortLabel || plugin?.name || h?.detail?.name || '🎯 副驾')
  }

  async function refreshConfig({ probeHealth = true, force = false } = {}) {
    if (inFlightRefreshPromise && !force) {
      return inFlightRefreshPromise
    }
    const runPromise = (async () => {
      try {
        const cfgRes = await fetch('/api/copilot/config', { headers: getAuthHeaders() })
        if (!cfgRes.ok) {
          pluginConfig = { ...pluginConfig, loaded: true }
          renderForActiveSession()
          return pluginConfig
        }
        const cfgData = await cfgRes.json().catch(() => ({}))
        const base = cfgData.config || { enabled: false, pluginUrl: '', brainTarget: 'none' }
        const rawPlugins = Array.isArray(cfgData.plugins)
          ? cfgData.plugins
          : Array.isArray(base.plugins)
            ? base.plugins
            : base.pluginUrl
              ? [
                  {
                    id: 'default',
                    enabled: Boolean(base.enabled),
                    name: '',
                    shortLabel: '',
                    pluginUrl: base.pluginUrl || '',
                    hasAuthToken: Boolean(base.hasAuthToken),
                    authTokenPreview: base.authTokenPreview || '',
                    hasInboundToken: false,
                    inboundTokenPreview: '',
                    brainTarget: base.brainTarget || 'none',
                    isLoopback: Boolean(base.isLoopback),
                    scope: {
                      allowReverseDispatch: false,
                      allowedWorkspaces: [],
                      defaultHostId: '',
                      defaultAgentId: '',
                      autoMatchWorkspace: '',
                    },
                  },
                ]
              : []

        const nextHealth = { ...healthByPluginId }
        const enabledList = rawPlugins.filter(p => p && p.enabled && p.pluginUrl)
        const isLegacySingleDefault =
          !Array.isArray(cfgData.plugins) && !Array.isArray(base.plugins) && enabledList.length === 1 && enabledList[0].id === 'default'

        if (probeHealth && enabledList.length > 0) {
          await Promise.allSettled(
            enabledList.map(async p => {
              const healthUrl = isLegacySingleDefault
                ? '/api/copilot/health'
                : `/api/copilot/health?pluginId=${encodeURIComponent(p.id)}`
              const hRes = await fetch(healthUrl, { headers: getAuthHeaders() }).catch(() => null)
              const hData = hRes ? await hRes.json().catch(() => ({})) : {}
              nextHealth[p.id] = {
                connected: Boolean(hData.connected),
                detail: hData.detail || null,
                error: hData.error || '',
              }
            }),
          )
        }
        healthByPluginId = nextHealth

        const primary = rawPlugins.find(p => p.id === 'default') || rawPlugins[0] || null
        const primaryHealth = primary ? (healthByPluginId[primary.id] || {}) : {}
        const anyEnabled = enabledList.length > 0

        pluginConfig = {
          enabled: Boolean(base.enabled || anyEnabled),
          anyEnabled,
          pluginUrl: primary?.pluginUrl || base.pluginUrl || '',
          hasAuthToken: Boolean(primary?.hasAuthToken ?? base.hasAuthToken),
          authTokenPreview: primary?.authTokenPreview || base.authTokenPreview || '',
          brainTarget: primary?.brainTarget || base.brainTarget || 'none',
          connected: Boolean(primaryHealth.connected),
          detail: primaryHealth.detail || null,
          error: primaryHealth.error || '',
          loaded: true,
          plugins: rawPlugins,
        }
        renderForActiveSession()
        deps.onPluginConfigChanged?.(pluginConfig)
        if (anyEnabled) {
          const active = deps.getActiveSession?.()
          if (active) void syncSessionPanel(active)
        }
        return pluginConfig
      } catch {
        pluginConfig = { ...pluginConfig, loaded: true }
        return pluginConfig
      }
    })()
    inFlightRefreshPromise = runPromise
    try {
      return await runPromise
    } finally {
      if (inFlightRefreshPromise === runPromise) {
        inFlightRefreshPromise = null
      }
    }
  }

  function getPluginSummaryText() {
    const enabledHttp = getEnabledPlugins()
    const enabledPa = getInstalledPocketAgentsPlugins().filter(p => p.enabled)
    // Deduplicate ONLY exact same-ID pairs where the PA plugin explicitly links studioPanel.externalPluginId === p.id
    const linkedPaIds = new Set(
      enabledPa
        .filter(p => p?.id && p?.studioPanel?.externalPluginId === p.id)
        .map(p => String(p.id).trim().toLowerCase())
    )
    const distinctHttp = enabledHttp.filter(p => !linkedPaIds.has(String(p?.id || '').trim().toLowerCase()))
    if (enabledPa.length === 0) {
      if (enabledHttp.length === 0) return '未启用'
      if (enabledHttp.length === 1) {
        const p = enabledHttp[0]
        const h = healthByPluginId[p.id]
        if (h?.connected) {
          const label = h.detail?.name || p.name || p.id
          return label ? `已连接 · ${label}` : '已连接'
        }
        return p.name || '未连接'
      }
      const connectedCount = enabledHttp.filter(p => healthByPluginId[p.id]?.connected).length
      return `已启用 ${enabledHttp.length} 个（${connectedCount} 已连通）`
    }
    if (distinctHttp.length === 0) {
      return enabledPa.length === 1
        ? `已启用 · ${enabledPa[0].name || enabledPa[0].id}`
        : `已启用 ${enabledPa.length} 个插件包`
    }
    return `已启用 ${enabledPa.length + distinctHttp.length} 个`
  }

  function getPluginConfig() {
    return pluginConfig
  }

  // Backward-compatible v1 single-plugin save helper
  async function savePluginConfig({ enabled, pluginUrl, authToken, brainTarget }) {
    const body = { enabled, pluginUrl, brainTarget }
    if (authToken !== undefined) body.authToken = authToken
    const res = await fetch('/api/copilot/config', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) {
      deps.showToast?.(`⚠️ ${data.error || '保存失败'}`)
      return { ok: false, error: data.error || '保存失败' }
    }
    await refreshConfig({ probeHealth: true, force: true })
    deps.showToast?.(
      pluginConfig.enabled
        ? pluginConfig.connected
          ? `✅ 插件已连接（${pluginConfig.detail?.name || '外部服务'}）`
          : '⚠️ 已保存，但外部插件服务暂不可达'
        : '已关闭外部插件',
    )
    return { ok: true, config: pluginConfig }
  }

  async function savePluginEntry(payload) {
    const res = await fetch('/api/copilot/plugins', {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) {
      deps.showToast?.(`⚠️ ${data.error || '保存插件失败'}`)
      return { ok: false, error: data.error || '保存插件失败' }
    }
    if (data.generatedInboundToken) {
      justGeneratedToken = {
        pluginId: data.plugin?.id || payload.id,
        token: data.generatedInboundToken,
      }
    }
    editingPluginId = ''
    isAddingNewPlugin = false
    await refreshConfig({ probeHealth: true, force: true })
    const savedId = data.plugin?.id || payload.id
    const h = healthByPluginId[savedId]
    if (!data.plugin?.enabled) {
      deps.showToast?.(`已保存插件 ${savedId}（未启用）`)
    } else if (h?.connected) {
      deps.showToast?.(`✅ 插件 ${h.detail?.name || savedId} 已连接`)
    } else {
      deps.showToast?.(`⚠️ 插件 ${savedId} 已保存，但暂未连通`)
    }
    deps.rerenderSettings?.()
    return { ok: true, data }
  }

  async function deletePluginEntry(pluginId) {
    const cleanId = String(pluginId || '').trim()
    if (!cleanId) return
    const res = await fetch(`/api/copilot/plugins/${encodeURIComponent(cleanId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) {
      deps.showToast?.(`⚠️ ${data.error || '删除失败'}`)
      return
    }
    delete healthByPluginId[cleanId]
    if (editingPluginId === cleanId) editingPluginId = ''
    if (justGeneratedToken?.pluginId === cleanId) justGeneratedToken = null
    await refreshConfig({ probeHealth: false, force: true })
    deps.showToast?.(`🗑️ 已移除插件 ${cleanId}`)
    deps.rerenderSettings?.()
  }

  async function rotatePluginInboundToken(pluginId) {
    const cleanId = String(pluginId || '').trim()
    if (!cleanId) return
    const res = await fetch(`/api/copilot/plugins/${encodeURIComponent(cleanId)}/rotate-token`, {
      method: 'POST',
      headers: getAuthHeaders(),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.ok) {
      deps.showToast?.(`⚠️ ${data.error || '生成反向密钥失败'}`)
      return
    }
    justGeneratedToken = { pluginId: cleanId, token: data.inboundToken }
    await refreshConfig({ probeHealth: false, force: true })
    deps.showToast?.('🔑 已生成新反向通道密钥，请立即复制保存')
    deps.rerenderSettings?.()
  }

  async function testPluginUrl(candidateUrl, pluginId = '') {
    const q = new URLSearchParams()
    if (candidateUrl) q.set('url', String(candidateUrl).trim())
    if (pluginId) q.set('pluginId', String(pluginId).trim())
    const res = await fetch(`/api/copilot/health?${q.toString()}`, { headers: getAuthHeaders() })
    const data = await res.json().catch(() => ({}))
    if (pluginId) {
      healthByPluginId[pluginId] = {
        connected: Boolean(data.connected),
        detail: data.detail || null,
        error: data.error || '',
      }
      deps.rerenderSettings?.()
    }
    if (data.connected) {
      const name = data.detail?.name || '外部插件'
      const ver = data.detail?.version ? ` v${data.detail.version}` : ''
      const status = data.detail?.statusText ? ` · ${data.detail.statusText}` : ''
      deps.showToast?.(`✅ 已连通：${name}${ver}${status}`)
    } else {
      deps.showToast?.(`⚠️ ${data.error || '无法连接外部插件服务'}`)
    }
    return data
  }

  async function syncSessionPanel(session) {
    if (!session || getEnabledPlugins().length === 0) return
    try {
      const q = new URLSearchParams({ hostId: session.hostId || 'local', agentId: session.id })
      const res = await fetch(`/api/copilot/panel?${q.toString()}`, { headers: getAuthHeaders() })
      const data = await res.json().catch(() => ({}))
      const panels = Array.isArray(data.panels)
        ? data.panels
        : data.panel
          ? [data.panel]
          : []
      for (const pnl of panels) {
        const pid = String(pnl?.pluginId || getEnabledPlugins()[0]?.id || 'default')
        if (isMutedForSession(session, pid)) continue
        const pKey = makePluginKey(pid, session.hostId, session.id)
        const pnlSig = computeHttpPanelSig(pnl)
        if (pnlSig && dismissedHttpPanelSigByKey[pKey] && dismissedHttpPanelSigByKey[pKey] === pnlSig) continue
        if (!streamingByKey[pKey]?.active) {
          panelByKey[pKey] = { ...pnl, pluginId: pid }
        }
      }
    } catch { }
    renderForActiveSession()
  }

  function handleSessionUpdate(session) {
    if (!session || getEnabledPlugins().length === 0) return
    const sKey = makeSessionKey(session.hostId, session.id)
    const prevStatus = lastSessionStatusByKey[sKey] || ''
    const nextStatus = String(session.status || '')
    lastSessionStatusByKey[sKey] = nextStatus

    if (prevStatus === 'running' && nextStatus !== 'running' && nextStatus !== 'approval') {
      if (pendingSyncTimers[sKey]) clearTimeout(pendingSyncTimers[sKey])
      pendingSyncTimers[sKey] = setTimeout(() => {
        delete pendingSyncTimers[sKey]
        void syncSessionPanel(session)
        setTimeout(() => void syncSessionPanel(session), 2200)
      }, 900)
    }
  }

  function resolvePluginIdForSession(session, requestedPluginId = '') {
    const clean = String(requestedPluginId || '').trim()
    if (clean) return clean
    const matching = getMatchingPluginsForSession(session)
    return matching[0]?.id || getEnabledPlugins()[0]?.id || 'default'
  }

  async function requestPanel(session, event = 'manual_trigger', requestedPluginId = '') {
    if (!session) return
    const enabled = getEnabledPlugins()
    if (enabled.length === 0) {
      deps.showToast?.('请先在「设置 → 扩展插件」中开启插件')
      return
    }
    const pluginId = resolvePluginIdForSession(session, requestedPluginId)
    const pKey = makePluginKey(pluginId, session.hostId, session.id)
    if (event === 'manual_trigger') {
      unmuteForSession(session, pluginId)
      if (dismissedHttpPanelSigByKey[pKey]) {
        delete dismissedHttpPanelSigByKey[pKey]
        saveDismissedCards()
      }
    }
    if (activeAbortByKey[pKey]) {
      try { activeAbortByKey[pKey].abort() } catch { }
    }
    const ctrl = new AbortController()
    activeAbortByKey[pKey] = ctrl
    streamingByKey[pKey] = { active: true, statusText: '正在请求外部插件…', thinking: '', error: '' }
    thinkingCollapsedByKey[pKey] = false
    renderForActiveSession()

    try {
      const resp = await fetch('/api/copilot/panel/stream', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          pluginId,
          hostId: session.hostId || 'local',
          agentId: session.id,
          event,
        }),
        signal: ctrl.signal,
      })

      const ct = String(resp.headers.get('content-type') || '').toLowerCase()
      if (!resp.ok || ct.includes('application/json')) {
        const data = await resp.json().catch(() => ({}))
        if (!resp.ok || !data.ok) {
          streamingByKey[pKey] = { active: false, statusText: '', thinking: '', error: data.error || `请求失败 (${resp.status})` }
        } else {
          streamingByKey[pKey] = null
          panelByKey[pKey] = data.panel ? { ...data.panel, pluginId } : null
          if (!data.panel) {
            deps.showToast?.('插件本轮无需展示建议')
          }
        }
        renderForActiveSession()
        return
      }

      const reader = resp.body?.getReader?.()
      if (!reader) {
        streamingByKey[pKey] = { active: false, statusText: '', thinking: '', error: '浏览器不支持流式读取' }
        renderForActiveSession()
        return
      }
      const decoder = new TextDecoder('utf-8')
      let buf = ''
      let curEvent = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() || ''
        for (const rawLine of lines) {
          const line = rawLine.trimEnd()
          if (line.startsWith('event:')) {
            curEvent = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            const payloadStr = line.slice(5).trim()
            if (!payloadStr) continue
            let data = {}
            try { data = JSON.parse(payloadStr) } catch { continue }
            if (curEvent === 'status') {
              streamingByKey[pKey] = { ...(streamingByKey[pKey] || {}), active: true, statusText: data.text || '分析中…' }
              renderForActiveSession()
            } else if (curEvent === 'thinking') {
              const cur = streamingByKey[pKey] || { active: true, statusText: '思考中…', thinking: '' }
              streamingByKey[pKey] = { ...cur, active: true, thinking: (cur.thinking || '') + (data.delta || '') }
              renderForActiveSession()
            } else if (curEvent === 'result') {
              const pnl = data.panel ?? null
              panelByKey[pKey] = pnl ? { ...pnl, pluginId } : null
              if (pnl?.thinkingCollapsed) {
                thinkingCollapsedByKey[pKey] = true
              }
              streamingByKey[pKey] = null
              renderForActiveSession()
            } else if (curEvent === 'error') {
              streamingByKey[pKey] = {
                active: false,
                statusText: '',
                thinking: streamingByKey[pKey]?.thinking || '',
                error: data.error || '插件返回错误',
              }
              renderForActiveSession()
            }
          } else if (line === '') {
            curEvent = ''
          }
        }
      }
      if (streamingByKey[pKey]?.active) {
        streamingByKey[pKey] = null
        renderForActiveSession()
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        streamingByKey[pKey] = { active: false, statusText: '', thinking: '', error: err?.message || '连接插件失败' }
        renderForActiveSession()
      }
    } finally {
      if (activeAbortByKey[pKey] === ctrl) {
        delete activeAbortByKey[pKey]
      }
    }
  }

  function getComposerInputEl() {
    return document.getElementById('globalPromptInput') || document.getElementById('chatPromptInput')
  }

  function fillComposerInput(text) {
    const input = getComposerInputEl()
    if (!input) return
    input.value = String(text || '')
    try { input.dispatchEvent(new Event('input', { bubbles: true })) } catch { }
    deps.autoGrowComposer?.({ target: input })
    input.focus()
    deps.showToast?.('✏️ 已填入输入框，可直接修改后发送')
  }

  async function executeCallbackOption(session, pluginId, opt, inputText = '') {
    const pKey = makePluginKey(pluginId, session.hostId, session.id)
    inlineInputByKey[pKey] = null
    renderForActiveSession()
    try {
      const res = await fetch('/api/copilot/action', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          pluginId,
          hostId: session.hostId || 'local',
          agentId: session.id,
          actionId: opt.actionId || opt.id || 'action',
          payload: opt.payload || undefined,
          inputText: String(inputText || '').trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        deps.showToast?.(`⚠️ ${data.error || '插件执行失败'}`)
        return
      }
      if (data.toast) deps.showToast?.(data.toast)
      if (data.fillText) fillComposerInput(data.fillText)
      if ('panel' in data) {
        panelByKey[pKey] = data.panel ? { ...data.panel, pluginId } : null
        renderForActiveSession()
      }
    } catch (err) {
      deps.showToast?.(`⚠️ 插件回调失败：${err?.message || '网络异常'}`)
    }
  }

  async function handleOptionClick(pluginId, optIndex) {
    const session = deps.getActiveSession?.()
    if (!session) return
    const resolvedPid = resolvePluginIdForSession(session, pluginId)
    const pKey = makePluginKey(resolvedPid, session.hostId, session.id)
    const panel = panelByKey[pKey]
    const opt = Array.isArray(panel?.options) ? panel.options[optIndex] : null
    if (!opt) return

    if (opt.kind === 'fill') {
      fillComposerInput(opt.text)
      return
    }
    if (opt.kind === 'copy') {
      if (typeof deps.copyText === 'function') {
        await deps.copyText(opt.text, { successMessage: '📋 已复制选项内容', title: '📋 复制选项内容' })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(opt.text).catch(() => { })
        deps.showToast?.('已复制选项内容')
      }
      return
    }
    if (opt.kind === 'send') {
      const input = getComposerInputEl()
      if (!input || !opt.text) return
      input.value = opt.text
      try { input.dispatchEvent(new Event('input', { bubbles: true })) } catch { }
      deps.autoGrowComposer?.({ target: input })
      await deps.sendPromptToActiveSession?.()
      return
    }
    if (opt.kind === 'callback') {
      if (opt.inputPlaceholder) {
        inlineInputByKey[pKey] = {
          optIndex,
          placeholder: opt.inputPlaceholder,
          label: opt.label,
        }
        renderForActiveSession()
        setTimeout(() => document.getElementById(`copilotInlineActionInput_${resolvedPid}`)?.focus(), 40)
        return
      }
      await executeCallbackOption(session, resolvedPid, opt, '')
    }
  }

  function renderSingleCardHtml(plugin, session) {
    const pid = plugin.id
    const pKey = makePluginKey(pid, session.hostId, session.id)
    const panel = panelByKey[pKey] || null
    const st = streamingByKey[pKey] || null
    const inlineInput = inlineInputByKey[pKey] || null
    const shouldShow = Boolean(st?.active || st?.error || panel)
    if (!shouldShow) return ''

    const thinkingText = st?.active ? (st.thinking || '') : (panel?.thinking || st?.thinking || '')
    const collapsed = Boolean(thinkingCollapsedByKey[pKey])
    const toneClass = panel?.tone || (st?.error ? 'danger' : st?.active ? 'info' : 'neutral')
    const titleText = panel?.title || plugin.name || healthByPluginId[pid]?.detail?.name || '🎯 外部插件'
    const badgeText = st?.active ? (st.statusText || '处理中…') : (panel?.badge || '')
    const options = Array.isArray(panel?.options) ? panel.options : []
    const tags = Array.isArray(panel?.tags) ? panel.tags : []
    const safePidArg = escJsArg(pid)

    return `<div class="copilot-card-inner tone-${esc(toneClass)}" data-plugin-id="${esc(pid)}" style="margin-bottom:6px;"><div class="copilot-card-head"><div class="copilot-card-head-left"><span class="copilot-mode-tag">${esc(titleText)}</span>${badgeText ? `<span class="copilot-status-badge tone-${esc(toneClass)}">${esc(badgeText)}</span>` : ''}${panel?.subtitle ? `<span class="copilot-latency">${esc(panel.subtitle)}</span>` : ''}</div><div class="copilot-card-head-right">${thinkingText ? `<button type="button" class="copilot-link-btn" onclick="copilotToggleThinking('${safePidArg}')">${collapsed ? '展开详情 ⌄' : '收起详情 ⌃'}</button>` : ''}<button type="button" class="copilot-btn ghost" title="重新请求插件" onclick="copilotRefreshPanel('${safePidArg}')">↻</button><button type="button" class="copilot-btn ghost" title="收起" onclick="copilotDismissCard('${safePidArg}')">✕</button></div></div>${st?.error ? `<div class="copilot-error-box">${esc(st.error)}</div>` : ''}${thinkingText && !collapsed ? `<div class="copilot-thinking-box"><pre class="copilot-thinking-pre">${esc(thinkingText)}${st?.active ? ' ▌' : ''}</pre></div>` : ''}${panel?.body ? `<div class="copilot-brief-line">${esc(panel.body)}</div>` : ''}${tags.length > 0 ? `<div class="copilot-rules-row">${tags.map(t => `<span class="copilot-rule-pill">${esc(t)}</span>`).join('')}</div>` : ''}${!st?.active && options.length > 0 ? `<div class="copilot-card-actions">${options.map((opt, idx) => `<button type="button" class="copilot-btn ${esc(opt.style || 'default')}" onclick="copilotTriggerOption('${safePidArg}', ${idx})" title="${esc(opt.kind === 'fill' ? '一键填入输入框' : opt.kind === 'copy' ? '复制到剪贴板' : opt.label)}">${esc(opt.label)}</button>`).join('')}</div>` : ''}${inlineInput ? `<div class="copilot-feedback-box"><input id="copilotInlineActionInput_${esc(pid)}" type="text" class="copilot-goal-input" placeholder="${esc(inlineInput.placeholder)}" onkeydown="if(event.key==='Enter'){event.preventDefault();copilotSubmitInlineAction('${safePidArg}');}" /><div class="copilot-card-actions"><button type="button" class="copilot-btn primary" onclick="copilotSubmitInlineAction('${safePidArg}')">提交</button><button type="button" class="copilot-btn ghost" onclick="copilotCancelInlineAction('${safePidArg}')">取消</button></div></div>` : ''}</div>`
  }

  function renderPaStudioSummaryCardHtml(plugin, session) {
    if (!Array.isArray(session?.pluginToolEvents) || !session.pluginToolEvents.length) return ''
    // Quiet-by-default chat UX: opening a conversation should NOT pop up a floating Studio banner
    // above the composer — the green active dot on the `🧩 插件 (N)` button is the clean on-demand entry.
    // Only show a chat summary card when the plugin explicitly opts in (`autoShowChatCard: true`) OR
    // when its paired external HTTP control panel (`externalPluginId === plugin.id`) is actively open.
    const wantsAutoCard = plugin?.studioPanel?.autoShowChatCard === true
    const hasLinkedHttp = Boolean(plugin?.id && plugin?.studioPanel?.externalPluginId === plugin.id)
    const linkedPKey = hasLinkedHttp ? makePluginKey(plugin.id, session.hostId, session.id) : ''
    const linkedHttpOpen = Boolean(linkedPKey && (panelByKey[linkedPKey] || streamingByKey[linkedPKey]?.active))
    if (!wantsAutoCard && !linkedHttpOpen) return ''
    const matchedEvs = getMatchingPaToolEvents(plugin, session)
    if (isMutedForSession(session, plugin.id, matchedEvs.length)) return ''
    const studio = deps.getPluginStudioSync?.()
    if (!studio) {
      deps.preloadPluginStudio?.()
      return ''
    }
    const dismissKey = `${session.hostId || ''}:${session.id || ''}:${plugin.id}`
    return studio.renderPaChatSummaryCardHtml(plugin, session, dismissedPaCardSigByKey[dismissKey] || '')
  }

  function getMatchingPaToolEvents(plugin, session) {
    const evs = Array.isArray(session?.pluginToolEvents) ? session.pluginToolEvents : []
    if (!evs.length || !plugin) return []
    const subs = Array.isArray(plugin.toolSubscriptions) ? plugin.toolSubscriptions : []
    if (!subs.length) return []
    const studio = deps.getPluginStudioSync?.()
    if (typeof studio?.matchesPluginToolSubscription === 'function') {
      return evs.filter(ev => ev && studio.matchesPluginToolSubscription(subs, ev.server, ev.tool, ev.rawMcpName))
    }
    return evs.filter(ev => {
      if (!ev) return false
      const s = String(ev.server || '').toLowerCase()
      const t = String(ev.tool || '').toLowerCase()
      const raw = String(ev.rawMcpName || '').toLowerCase()
      return subs.some(r => {
        const p = String(r || '').trim().toLowerCase()
        if (!p) return false
        if (p === '*') return true
        const pre = p.endsWith('*') ? p.slice(0, -1) : p
        const preU = pre.replace(/[:/]/g, '_')
        return (
          s === pre || t === pre || raw === pre
          || (p.endsWith('*') && (s.startsWith(pre) || `${s}:${t}`.startsWith(pre) || raw.startsWith(preU)))
          || (!p.endsWith('*') && (raw.startsWith(`${preU}_`) || `${s}:${t}` === pre))
        )
      })
    })
  }

  function getSessionToolboxItems(sessionArg = null) {
    const session = sessionArg || deps.getActiveSession?.()
    if (!session) return []
    const matchingHttp = getMatchingPluginsForSession(session)
    const matchingPa = getEnabledPocketAgentsStudioPluginsForSession(session)
    // Deduplicate ONLY exact same-ID GitHub Studio + HTTP External Plugin pairs that explicitly declare
    // studioPanel.externalPluginId === p.id so a foreign plugin can never hide an unrelated HTTP plugin.
    const linkedPaIds = new Set(
      matchingPa
        .filter(p => p?.id && p?.studioPanel?.externalPluginId === p.id)
        .map(p => String(p.id).trim().toLowerCase())
    )
    const visibleHttp = matchingHttp.filter(
      p => !linkedPaIds.has(String(p?.id || '').trim().toLowerCase())
    )
    const items = [
      ...matchingPa.map(p => {
        const matchedEvs = getMatchingPaToolEvents(p, session)
        const lastEv = matchedEvs.at(-1) || null
        const hasLinkedHttp = Boolean(p?.id && p?.studioPanel?.externalPluginId === p.id)
        const pKey = hasLinkedHttp ? makePluginKey(p.id, session.hostId, session.id) : ''
        const linkedPnl = pKey ? panelByKey[pKey] : null
        const linkedSt = pKey ? streamingByKey[pKey] : null
        const linkedHttpActive = Boolean(linkedPnl || linkedSt?.active)
        const linkedAt = Number(linkedPnl?.updatedAt || linkedPnl?.at || linkedSt?.at || 0)
        const muted = isMutedForSession(session, p.id, matchedEvs.length)
        return {
          kind: 'pa',
          id: `pa:${session.hostId || ''}:${p.id}`,
          pluginId: p.id,
          hostId: session.hostId || '',
          icon: p.icon || '🧩',
          label: p.shortLabel || `${p.icon || '🧩'} ${p.name || p.id}`,
          name: p.name || p.id,
          description: p.description || p.studioPanel?.subtitle || '',
          active: !muted && (matchedEvs.length > 0 || linkedHttpActive),
          eventCount: muted ? 0 : matchedEvs.length + (linkedPnl ? 1 : 0),
          lastAt: muted ? 0 : Math.max(Number(lastEv?.at || 0), linkedAt),
          plugin: p,
        }
      }),
      ...visibleHttp.map(p => {
        const pKey = makePluginKey(p.id, session.hostId, session.id)
        const pnl = panelByKey[pKey]
        const st = streamingByKey[pKey]
        const muted = isMutedForSession(session, p.id)
        return {
          kind: 'http',
          id: p.id,
          pluginId: p.id,
          hostId: session.hostId || '',
          icon: '🎯',
          label: getPluginLabel(p),
          name: p.name || p.id,
          description: healthByPluginId[p.id]?.detail?.description || p.pluginUrl || '外部 HTTP 扩展插件',
          active: !muted && Boolean(pnl || st?.active),
          eventCount: !muted && pnl ? 1 : 0,
          lastAt: muted ? 0 : Number(pnl?.updatedAt || pnl?.at || st?.at || 0),
          plugin: p,
        }
      }),
    ]
    return items
  }

  let lastCopilotButtonsSig = ''
  let lastCopilotCardsSig = ''

  function renderForActiveSession(sessionArg = null) {
    const toggleBtn = document.getElementById('chatCopilotBtn')
    const extraBtnsEl = document.getElementById('chatCopilotExtraBtns')
    const cardEl = document.getElementById('copilotReviewCard')
    if (!toggleBtn && !cardEl) return

    const session = sessionArg || deps.getActiveSession?.()
    const matchingHttp = getMatchingPluginsForSession(session)
    const matchingPa = getEnabledPocketAgentsStudioPluginsForSession(session)
    const allTriggers = getSessionToolboxItems(session)

    if (!session || allTriggers.length === 0) {
      if (lastCopilotButtonsSig !== 'hidden') {
        lastCopilotButtonsSig = 'hidden'
        if (toggleBtn && toggleBtn.style.display !== 'none') toggleBtn.style.display = 'none'
        if (extraBtnsEl && (extraBtnsEl.style.display !== 'none' || extraBtnsEl.childElementCount > 0)) {
          extraBtnsEl.style.display = 'none'
          extraBtnsEl.innerHTML = ''
        }
      }
      if (lastCopilotCardsSig !== 'hidden') {
        lastCopilotCardsSig = 'hidden'
        if (cardEl && (cardEl.style.display !== 'none' || cardEl.childElementCount > 0)) {
          cardEl.style.display = 'none'
          cardEl.innerHTML = ''
        }
      }
      return
    }

    // Bottom toolbar ALWAYS occupies at most 1 neutral Toolbox slot (`🧩 插件`) whenever >=1 plugin is enabled.
    // Show green active dot + `(N)` ONLY for plugins actually active in THIS conversation so 0-active vs N-active is unmistakable!
    const activeCount = allTriggers.filter(t => t.active).length
    const nextButtonsSig = `toolbox:${allTriggers.length}:${activeCount}`
    if (nextButtonsSig !== lastCopilotButtonsSig) {
      lastCopilotButtonsSig = nextButtonsSig
      if (extraBtnsEl && (extraBtnsEl.style.display !== 'none' || extraBtnsEl.childElementCount > 0)) {
        extraBtnsEl.style.display = 'none'
        extraBtnsEl.innerHTML = ''
      }
      if (toggleBtn) {
        toggleBtn.style.display = 'inline-flex'
        toggleBtn.dataset.pluginId = '__toolbox__'
        toggleBtn.title = activeCount > 0
          ? `本对话已有 ${activeCount} 个插件生效中（共 ${allTriggers.length} 个可用）`
          : `打开插件工具箱（本对话暂未启用，共 ${allTriggers.length} 个待命）`
        toggleBtn.innerHTML = activeCount > 0
          ? `<span style="width:6px;height:6px;border-radius:999px;background:#10b981;display:inline-block;margin-right:4px;flex-shrink:0;"></span><span>🧩 插件</span><span style="opacity:0.85;margin-left:2px;">(${activeCount})</span>`
          : '<span>🧩 插件</span>'
        toggleBtn.classList.toggle('is-active', activeCount > 0)
        applyLangSafe(toggleBtn)
      }
    }

    if (!cardEl) return
    const cards = []
    for (const p of matchingPa) {
      const html = renderPaStudioSummaryCardHtml(p, session)
      if (!html) continue
      const evs = getMatchingPaToolEvents(p, session)
      const latestAt = evs.reduce((mx, ev) => Math.max(mx, Number(ev?.at || 0)), 0)
      cards.push({
        id: `pa:${p.id}`,
        pluginId: p.id,
        kind: 'pa',
        label: p.shortLabel || `${p.icon || '🧩'} ${p.name || p.id}`,
        html,
        latestAt,
      })
    }
    for (const p of matchingHttp) {
      const html = renderSingleCardHtml(p, session)
      if (!html) continue
      const pKey = makePluginKey(p.id, session.hostId, session.id)
      const pnl = panelByKey[pKey]
      const st = streamingByKey[pKey]
      cards.push({
        id: `http:${p.id}`,
        pluginId: p.id,
        kind: 'http',
        label: getPluginLabel(p),
        html,
        latestAt: Number(pnl?.updatedAt || pnl?.at || st?.at || 0),
      })
    }
    if (cards.length > 1) {
      const countsByPid = new Map()
      for (const c of cards) {
        const k = String(c.pluginId || '').toLowerCase()
        countsByPid.set(k, (countsByPid.get(k) || 0) + 1)
      }
      for (const c of cards) {
        if ((countsByPid.get(String(c.pluginId || '').toLowerCase()) || 0) > 1) {
          c.label = `${c.label}${c.kind === 'pa' ? ' · 状态' : ' · 面板'}`
        }
      }
    }

    if (cards.length === 0) {
      if (lastCopilotCardsSig !== 'hidden') {
        lastCopilotCardsSig = 'hidden'
        cardEl.style.display = 'none'
        cardEl.innerHTML = ''
      }
      return
    }

    let cardsHtml = ''
    if (cards.length === 1) {
      cardsHtml = cards[0].html
    } else {
      const sessKey = makeSessionKey(session.hostId, session.id)
      let newestCard = cards[0]
      for (const c of cards) {
        if (c.latestAt > newestCard.latestAt) newestCard = c
      }
      const newestSig = `${newestCard.id}:${newestCard.latestAt}`
      if (newestSig !== lastNewestCardSigBySessionKey[sessKey]) {
        lastNewestCardSigBySessionKey[sessKey] = newestSig
        selectedChatCardIdBySessionKey[sessKey] = newestCard.id
      }
      const pickedId = selectedChatCardIdBySessionKey[sessKey]
      const activeCard = cards.find(c => c.id === pickedId) || newestCard
      const tabsHtml = cards
        .map(c => {
          const isAct = c.id === activeCard.id
          const isNew = c.id === newestCard.id && newestCard.latestAt > 0
          return `<button type="button" class="pa-card-tab${isAct ? ' is-active' : ''}" data-pa-card-tab="${esc(c.id)}" onclick="selectPluginChatCardTab('${escJsStr(c.id)}')"><span>${esc(c.label)}</span>${isNew ? '<span style="opacity:0.85;font-size:10px;">· 最新</span>' : ''}</button>`
        })
        .join('')
      cardsHtml = `<div class="pa-multi-card-shell"><div class="pa-card-tabs">${tabsHtml}</div>${activeCard.html}</div>`
    }

    if (cardsHtml !== lastCopilotCardsSig) {
      lastCopilotCardsSig = cardsHtml
      cardEl.style.display = 'block'
      cardEl.innerHTML = cardsHtml
      applyLangSafe(cardEl)
    }
  }

  function renderPluginEditorCardHtml(plugin, brainCreds, isNew) {
    const studio = deps.getPluginStudioSync?.()
    if (!studio?.renderHttpPluginEditorCardHtml) {
      deps.preloadPluginStudio?.()
      return `<div class="ios-card" style="margin-top:10px;"><div class="settings-item"><div class="settings-item-desc">⏳ 正在加载插件表单…</div></div></div>`
    }
    return studio.renderHttpPluginEditorCardHtml(plugin, brainCreds, isNew)
  }

  function renderSettingsSubpageHtml() {
    const voiceCfg = typeof window !== 'undefined' ? window.__dshVoiceConfig : null
    const brainCreds = Array.isArray(voiceCfg?.credentials)
      ? voiceCfg.credentials.filter(c => c && (c.provider === 'gemini' || c.provider === 'openai_compat'))
      : []
    const plugins = Array.isArray(pluginConfig.plugins) ? pluginConfig.plugins : []
    const editingTarget = editingPluginId ? plugins.find(p => p.id === editingPluginId) || null : null
    const showEditor = isAddingNewPlugin || Boolean(editingTarget)

    const tokenBannerHtml = justGeneratedToken
      ? `<div class="ios-card" style="border:1px solid rgba(16,185,129,0.45);background:rgba(16,185,129,0.08);margin-bottom:10px;"><div class="settings-item" style="flex-direction:column;align-items:stretch;gap:8px;"><div style="display:flex;justify-content:space-between;align-items:center;"><div class="settings-item-title" style="color:#10b981;">🔑 插件「${esc(justGeneratedToken.pluginId)}」反向通道专属密钥（仅展示这一次）</div><button type="button" class="pill-action-btn" onclick="copilotDismissGeneratedToken()">知道了</button></div><div style="font-size:12px;color:var(--muted);">请复制并配置到外部插件服务端的环境变量中（请勿泄露给前端或公开仓库）：</div><code style="display:block;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,0.22);font-size:12px;word-break:break-all;user-select:all;">${esc(justGeneratedToken.token)}</code><div><button type="button" class="pill-action-btn primary" onclick="copilotCopyGeneratedToken()">📋 一键复制密钥</button></div></div></div>`
      : ''

    const listCardsHtml = plugins.length === 0
      ? `<div class="ios-card"><div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:8px;"><div class="settings-item-title">尚未添加扩展插件</div><div class="settings-item-desc">支持按协议接入 1 个或多个外部辅助服务：AI 回复下方展示建议与快捷按钮，并可按需开启受限反向投递（仅允许发消息，严禁审批）。</div></div></div>`
      : plugins
          .map(p => {
            const h = healthByPluginId[p.id] || {}
            const statusText = !p.enabled
              ? '⚪ 已关闭'
              : h.connected
                ? `🟢 已连接 · ${esc(h.detail?.name || p.name || p.id)}${h.detail?.statusText ? ` · ${esc(h.detail.statusText)}` : ''}`
                : `🟡 已启用 · ${esc(h.error || '未测通')}`
            const wsSummary = Array.isArray(p.scope?.allowedWorkspaces) && p.scope.allowedWorkspaces.length > 0
              ? `工作区：${p.scope.allowedWorkspaces.join(', ')}`
              : '工作区：全部'
            const dirBadge = p.scope?.allowReverseDispatch ? '双向（仅限发消息）' : '仅展示栏'
            const safePid = escJsArg(p.id)
            return `<div class="ios-card" style="margin-bottom:8px;"><div class="settings-item" style="flex-direction:column;align-items:stretch;gap:8px;"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div style="min-width:0;"><div class="settings-item-title">${esc(p.name || p.id)} <span style="font-size:11px;opacity:0.65;font-weight:500;">(${esc(p.id)})</span></div><div class="settings-item-desc" style="word-break:break-all;">${esc(p.pluginUrl || '未填地址')}</div><div class="settings-item-desc" style="margin-top:2px;">${statusText} · ${esc(wsSummary)} · ${esc(dirBadge)}</div></div></div><div style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="pill-action-btn primary" onclick="copilotStartEditPlugin('${safePid}')">编辑</button><button type="button" class="pill-action-btn" onclick="copilotTestExistingPlugin('${safePid}')">测连通</button><button type="button" class="pill-action-btn" onclick="copilotTogglePluginEnabled('${safePid}')">${p.enabled ? '停用' : '启用'}</button><button type="button" class="pill-action-btn" style="color:#f87171;" onclick="copilotDeletePluginConfirm('${safePid}')">删除</button></div></div></div>`
          })
          .join('')

    const paPlugins = getInstalledPocketAgentsPlugins()
    const allHosts = (deps.getHubState?.()?.hosts || []).map(h => ({
      hostId: h.hostId,
      hostName: h.hostName || h.hostId,
      online: typeof deps.isHostLiveOnline === 'function' ? deps.isHostLiveOnline(h) : h?.online !== false,
    }))
    const hasOnlineHost = allHosts.some(h => h.online)
    const studio = deps.getPluginStudioSync?.()
    if (paPlugins.length > 0 && !studio) {
      deps.preloadPluginStudio?.()
    }
    const paCardsHtml = studio
      ? studio.renderPaInstalledPluginsCardsHtml(paPlugins, paUpdateStatusByKey, allHosts)
      : paPlugins.length === 0
        ? `<div class="ios-card" style="margin-bottom:14px;"><div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:6px;"><div class="settings-item-title">尚未安装 GitHub 插件包</div><div class="settings-item-desc">点右上角从 GitHub 安全安装，自动同步手机交互面板与电脑端辅助组件。</div></div></div>`
        : `<div class="ios-card" style="margin-bottom:14px;"><div class="settings-item"><div class="settings-item-desc">⏳ 正在加载 ${new Set(paPlugins.map(p => p.id)).size} 个已安装插件…</div></div></div>`

    return `${tokenBannerHtml}<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><div style="font-size:13px;color:var(--muted);">📦 GitHub 插件包（手机界面 + 电脑组件同步）</div><button type="button" class="pill-action-btn primary" ${!hasOnlineHost ? 'disabled style="opacity:0.55;"' : ''} onclick="openGitHubPluginInstallSheet('')">➕ 从 GitHub 安装</button></div>${paCardsHtml}<div style="display:flex;justify-content:space-between;align-items:center;margin:14px 0 8px;"><div style="font-size:13px;color:var(--muted);">🔌 外部 HTTP 扩展服务（协议 v1.1 · 多插件隔离）</div><button type="button" class="pill-action-btn" onclick="copilotStartAddPlugin()">➕ 新增插件</button></div>${listCardsHtml}${showEditor ? renderPluginEditorCardHtml(editingTarget, brainCreds, isAddingNewPlugin) : ''}`
  }

  if (typeof window !== 'undefined') {
    window.copilotOpenOrReview = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      const rawId = String(pluginId || '').trim()
      if (rawId === '__toolbox__') {
        window.openPluginToolboxSheet?.(s.id)
        return
      }
      if (rawId.startsWith('pa:')) {
        const rest = rawId.slice(3)
        // Use lastIndexOf(':') so hostIds containing colons never corrupt pluginId
        const sep = rest.lastIndexOf(':')
        const targetHostId = sep >= 0 ? rest.slice(0, sep) : (s.hostId || '')
        const targetPid = sep >= 0 ? rest.slice(sep + 1) : rest
        window.openPluginStudioSheet?.(targetHostId, targetPid, s.id)
        return
      }
      unmuteForSession(s, rawId)
      void requestPanel(s, 'manual_trigger', rawId)
    }
    window.selectPluginChatCardTab = (cardId = '') => {
      const s = deps.getActiveSession?.()
      if (!s || !cardId) return
      selectedChatCardIdBySessionKey[makeSessionKey(s.hostId, s.id)] = String(cardId)
      renderForActiveSession(s)
    }
    window.dismissPluginChatCard = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      const studio = deps.getPluginStudioSync?.()
      if (!s || !studio) return
      const plugin = getEnabledPocketAgentsStudioPluginsForSession(s).find(p => p.id === pluginId)
      if (!plugin) return
      const sig = studio.computePaTelemetrySig(plugin, s)
      if (sig) {
        dismissedPaCardSigByKey[`${s.hostId || ''}:${s.id || ''}:${plugin.id}`] = sig
        saveDismissedCards()
      }
      renderForActiveSession(s)
    }
    window.runPluginChatQuickAction = (_h, pid = '', idx = 0) => {
      const s = deps.getActiveSession?.()
      const plugin = s && getEnabledPocketAgentsStudioPluginsForSession(s).find(p => p.id === pid)
      const qa = plugin?.studioPanel?.quickActions?.[Number(idx)]
      if (!qa) return
      const extId = plugin.studioPanel?.externalPluginId === plugin.id ? plugin.id : ''
      const wantsRefresh = qa.action === 'refresh_panel' || (qa.id === 'board-status' && Boolean(extId))
      const ext = extId && (pluginConfig.plugins || []).find(p => p?.id === extId)
      if (wantsRefresh && ext?.enabled && healthByPluginId[extId]?.connected !== false) {
        deps.showToast?.('🔄 正在直连刷新实时状态（不打扰 AI）…')
        void requestPanel(s, 'manual_trigger', extId)
        return
      }
      if (qa.prompt && typeof deps.sendPromptToSession === 'function') {
        void deps.sendPromptToSession(s, qa.prompt, { toastMessage: wantsRefresh ? '💬 未连外部服务，已让 AI 帮忙查询' : `📨 已发送「${qa.label}」` })
      }
    }
    window.copilotRefreshPanel = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      void requestPanel(s, 'manual_trigger', pluginId)
    }
    window.copilotToggleThinking = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      const pid = resolvePluginIdForSession(s, pluginId)
      const pKey = makePluginKey(pid, s.hostId, s.id)
      thinkingCollapsedByKey[pKey] = !thinkingCollapsedByKey[pKey]
      renderForActiveSession()
    }
    window.copilotDismissCard = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      const pid = resolvePluginIdForSession(s, pluginId)
      const pKey = makePluginKey(pid, s.hostId, s.id)
      const curPanel = panelByKey[pKey]
      const sig = computeHttpPanelSig(curPanel)
      if (sig) {
        dismissedHttpPanelSigByKey[pKey] = sig
        saveDismissedCards()
      }
      panelByKey[pKey] = null
      streamingByKey[pKey] = null
      inlineInputByKey[pKey] = null
      renderForActiveSession()
    }
    window.copilotTriggerOption = (arg1, arg2) => {
      // Supports both v1.1 `(pluginId, optIndex)` and legacy v1 `(optIndex)`
      if (arg2 === undefined) {
        void handleOptionClick('', Number(arg1))
      } else {
        void handleOptionClick(String(arg1 || ''), Number(arg2))
      }
    }
    window.copilotSubmitInlineAction = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      const pid = resolvePluginIdForSession(s, pluginId)
      const pKey = makePluginKey(pid, s.hostId, s.id)
      const pending = inlineInputByKey[pKey]
      const panel = panelByKey[pKey]
      const opt = pending && Array.isArray(panel?.options) ? panel.options[pending.optIndex] : null
      if (!opt) return
      const inputEl =
        document.getElementById(`copilotInlineActionInput_${pid}`) ||
        document.getElementById('copilotInlineActionInput')
      const inputVal = inputEl?.value || ''
      void executeCallbackOption(s, pid, opt, inputVal)
    }
    window.copilotCancelInlineAction = (pluginId = '') => {
      const s = deps.getActiveSession?.()
      if (!s) return
      const pid = resolvePluginIdForSession(s, pluginId)
      inlineInputByKey[makePluginKey(pid, s.hostId, s.id)] = null
      renderForActiveSession()
    }
    window.copilotStartAddPlugin = () => {
      editingPluginId = ''
      isAddingNewPlugin = true
      deps.preloadPluginStudio?.()
      deps.rerenderSettings?.()
    }
    window.copilotStartEditPlugin = pluginId => {
      isAddingNewPlugin = false
      editingPluginId = String(pluginId || '').trim()
      deps.preloadPluginStudio?.()
      deps.rerenderSettings?.()
    }
    window.copilotCancelEditPlugin = () => {
      isAddingNewPlugin = false
      editingPluginId = ''
      deps.rerenderSettings?.()
    }
    window.copilotSubmitPluginEditor = () => {
      const id = String(document.getElementById('copilotEditId')?.value || '').trim().toLowerCase()
      const enabled = Boolean(document.getElementById('copilotEditEnabled')?.checked)
      const name = String(document.getElementById('copilotEditName')?.value || '').trim()
      const shortLabel = String(document.getElementById('copilotEditShortLabel')?.value || '').trim()
      const pluginUrl = String(document.getElementById('copilotEditUrl')?.value || '').trim()
      const rawAuthToken = String(document.getElementById('copilotEditAuthToken')?.value || '').trim()
      const rawInboundToken = String(document.getElementById('copilotEditInboundToken')?.value || '').trim()
      const wsRaw = String(document.getElementById('copilotEditWorkspaces')?.value || '')
      const allowedWorkspaces = wsRaw.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)
      const allowReverseDispatch = Boolean(document.getElementById('copilotEditAllowReverse')?.checked)
      const defaultHostId = String(document.getElementById('copilotEditDefaultHost')?.value || '').trim()
      const defaultAgentId = String(document.getElementById('copilotEditDefaultAgent')?.value || '').trim()
      const autoMatchWorkspace = String(document.getElementById('copilotEditAutoWorkspace')?.value || '').trim()
      const brainTarget = String(document.getElementById('copilotEditBrainTarget')?.value || 'none')
      void savePluginEntry({
        id,
        enabled,
        name,
        shortLabel,
        pluginUrl,
        ...(rawAuthToken ? { authToken: rawAuthToken } : {}),
        ...(rawInboundToken ? { inboundToken: rawInboundToken } : {}),
        brainTarget,
        scope: {
          allowReverseDispatch,
          allowedWorkspaces,
          defaultHostId,
          defaultAgentId,
          autoMatchWorkspace: autoMatchWorkspace || allowedWorkspaces[0] || '',
        },
      })
    }
    window.copilotTestEditorUrl = (pluginId = '') => {
      const url = String(document.getElementById('copilotEditUrl')?.value || '').trim()
      void testPluginUrl(url, pluginId)
    }
    window.copilotTestExistingPlugin = pluginId => {
      void testPluginUrl('', pluginId)
    }
    window.copilotTogglePluginEnabled = pluginId => {
      const target = (pluginConfig.plugins || []).find(p => p.id === pluginId)
      if (!target) return
      void savePluginEntry({ id: target.id, enabled: !target.enabled })
    }
    window.copilotDeletePluginConfirm = pluginId => {
      const msg = `确定删除外部插件「${pluginId}」吗？`
      const text = getLangPref() === 'en' ? translateZhStringToEn(msg) : msg
      if (typeof confirm === 'function' && !confirm(text)) return
      void deletePluginEntry(pluginId)
    }
    window.copilotRotatePluginToken = pluginId => {
      const msg = `重新生成后，插件「${pluginId}」的旧反向密钥将立即失效，确定继续？`
      const text = getLangPref() === 'en' ? translateZhStringToEn(msg) : msg
      if (typeof confirm === 'function' && !confirm(text)) return
      void rotatePluginInboundToken(pluginId)
    }
    window.copilotCopyGeneratedToken = () => {
      if (!justGeneratedToken?.token) return
      if (typeof deps.copyText === 'function') {
        void deps.copyText(justGeneratedToken.token, {
          successMessage: '📋 已复制反向通道专属密钥',
          title: '🔑 反向通道专属密钥',
        })
      } else if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(justGeneratedToken.token).catch(() => { })
        deps.showToast?.('📋 已复制反向通道专属密钥')
      }
    }
    window.copilotDismissGeneratedToken = () => {
      justGeneratedToken = null
      deps.rerenderSettings?.()
    }
    // Keep legacy v1 window hooks functional
    window.copilotSaveSettingsFromSubpage = () => {
      const enabled = Boolean(document.getElementById('copilotEnableCheckbox')?.checked)
      const pluginUrl = document.getElementById('copilotPluginUrlInput')?.value || ''
      const rawToken = document.getElementById('copilotPluginTokenInput')?.value || ''
      const brainTarget = document.getElementById('copilotBrainTargetSelect')?.value || 'none'
      void savePluginConfig({
        enabled,
        pluginUrl,
        ...(rawToken.trim() ? { authToken: rawToken.trim() } : {}),
        brainTarget,
      }).then(() => {
        deps.rerenderSettings?.()
      })
    }
    window.copilotTestSettingsFromSubpage = () => {
      const pluginUrl = document.getElementById('copilotPluginUrlInput')?.value || ''
      void testPluginUrl(pluginUrl)
    }
  }

  return {
    refreshConfig,
    getPluginConfig,
    getPluginHealth: id => healthByPluginId[id] || null,
    refreshPanel: (pluginId = '', sessionArg = null) => {
      const s = sessionArg || deps.getActiveSession?.()
      if (!s) return Promise.resolve()
      return requestPanel(s, 'manual_trigger', pluginId)
    },
    getPluginSummaryText,
    savePluginConfig,
    savePluginEntry,
    deletePluginEntry,
    rotatePluginInboundToken,
    syncSessionPanel,
    syncSessionGoal: syncSessionPanel,
    handleSessionUpdate,
    renderForActiveSession,
    renderSettingsSubpageHtml,
    setPocketAgentsUpdateStatus,
    getPluginStateSig,
    getSessionToolboxItems,
    deactivateSessionPlugin: deactivateForSession,
    unmuteSessionPlugin: unmuteForSession,
  }
}
