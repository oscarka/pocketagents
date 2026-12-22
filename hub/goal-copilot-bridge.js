import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { dirname } from 'node:path'
import { Readable } from 'node:stream'
import { assertSafeVoiceTargetUrl, isBlockedVoiceBaseUrl, maskSecret } from './voice-vault.js'
import { fetchWithTimeout, getPinnedHttpAgent } from './voice/provider-helpers.js'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const MAX_CACHED_PANELS = 240
const MAX_TRIGGER_CONTEXTS = 240
const TRIGGER_CONTEXT_TTL_MS = 30 * 60_000
const DISPATCH_RATE_WINDOW_MS = 60_000
const DISPATCH_RATE_MAX_PER_MIN = 20
const DISPATCH_IDEMPOTENCY_TTL_MS = 5 * 60_000
const MAX_IDEMPOTENCY_ENTRIES = 500
const ALLOWED_DISPATCH_TYPES = new Set(['prompt', 'steer'])

export function isLoopbackPluginUrl(raw = '') {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    return LOOPBACK_HOSTS.has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function normalizePluginUrl(raw = '') {
  const s = String(raw || '').trim().replace(/\/+$/, '')
  if (!s) return ''
  try {
    const u = new URL(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (u.username || u.password) return ''
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''))
  } catch {
    return ''
  }
}

export function normalizePluginId(raw = '') {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return ''
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(s)) return ''
  return s
}

function normalizeBrainTarget(raw = '') {
  const s = String(raw || '').trim()
  if (!s || s === 'none') return 'none'
  if (/^cred:[A-Za-z0-9_-]{1,80}$/.test(s)) return s
  return 'none'
}

function normalizeWorkspaceList(raw) {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,;\n]/)
      : []
  const seen = new Set()
  const out = []
  for (const item of list) {
    const clean = String(item || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').slice(0, 160)
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    out.push(clean)
    if (out.length >= 20) break
  }
  return out
}

function normalizePluginScope(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    allowReverseDispatch: Boolean(src.allowReverseDispatch),
    allowedWorkspaces: normalizeWorkspaceList(src.allowedWorkspaces),
    defaultHostId: String(src.defaultHostId || '').trim().slice(0, 120),
    defaultAgentId: String(src.defaultAgentId || '').trim().slice(0, 160),
    autoMatchWorkspace: String(src.autoMatchWorkspace || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').slice(0, 160),
  }
}

function generatePluginInboundToken(pluginId = 'plugin') {
  const slug = String(pluginId || 'plugin').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'plugin'
  return `pa_plg_${slug}_${randomBytes(18).toString('hex')}`
}

export function matchesWorkspaceRule(rule = '', { cwd = '', project = '' } = {}) {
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

export function matchesPluginWorkspaceScope(plugin, ctx = {}) {
  const allowed = Array.isArray(plugin?.scope?.allowedWorkspaces) ? plugin.scope.allowedWorkspaces : []
  if (allowed.length === 0) return true
  return allowed.some(rule => matchesWorkspaceRule(rule, ctx))
}

function matchesAgentId(taskId = '', wantedId = '') {
  const cleanTask = String(taskId || '').trim()
  const cleanWant = String(wantedId || '').trim()
  if (!cleanTask || !cleanWant) return false
  if (cleanTask === cleanWant) return true
  if (!cleanWant.includes(':') && cleanTask.endsWith(`:${cleanWant}`)) return true
  return false
}

function resolvePluginEndpointCandidates(pluginUrl = '', canonicalApiPath = '/api/panel') {
  const cleanPath = String(canonicalApiPath || '').startsWith('/') ? String(canonicalApiPath) : `/${canonicalApiPath}`
  if (!cleanPath.startsWith('/api/')) {
    return [cleanPath]
  }
  const shortPath = cleanPath.slice(4) // '/api/panel' -> '/panel'
  let hasApiPrefix = false
  try {
    const pathname = new URL(pluginUrl).pathname.replace(/\/+$/, '').toLowerCase()
    hasApiPrefix = pathname === '/api' || pathname.startsWith('/api/') || pathname.endsWith('/api')
  } catch { }
  return hasApiPrefix ? [shortPath, cleanPath] : [cleanPath, shortPath]
}

export function sanitizePluginPanel(raw = null) {
  if (!raw || typeof raw !== 'object') return null
  const toneSet = new Set(['neutral', 'info', 'success', 'warning', 'danger'])
  const rawTone = String(raw.tone || 'neutral').trim().toLowerCase()
  const tone = toneSet.has(rawTone) ? rawTone : 'neutral'
  const rawOptions = Array.isArray(raw.options)
    ? raw.options
    : Array.isArray(raw.actions)
      ? raw.actions
      : []
  const options = rawOptions
    .slice(0, 8)
    .map((opt, idx) => {
      if (!opt || typeof opt !== 'object') return null
      const label = String(opt.label || '').trim().slice(0, 60)
      if (!label) return null
      const kindRaw = String(opt.kind || 'fill').trim().toLowerCase()
      const kind = ['fill', 'copy', 'send', 'callback'].includes(kindRaw) ? kindRaw : 'fill'
      const styleRaw = String(opt.style || (idx === 0 ? 'primary' : 'default')).trim().toLowerCase()
      const style = ['primary', 'default', 'ghost', 'danger'].includes(styleRaw) ? styleRaw : 'default'
      return {
        id: String(opt.id || `opt_${idx}`).slice(0, 64),
        label,
        kind,
        style,
        text: String(opt.text ?? opt.fillText ?? '').slice(0, 6000),
        actionId: String(opt.actionId || opt.id || `act_${idx}`).slice(0, 64),
        inputPlaceholder: String(opt.inputPlaceholder || '').trim().slice(0, 120),
        payload: opt.payload && typeof opt.payload === 'object' ? opt.payload : undefined,
      }
    })
    .filter(Boolean)

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map(t => String(t || '').trim().slice(0, 32)).filter(Boolean).slice(0, 8)
    : []

  const title = String(raw.title || '').trim().slice(0, 100)
  const badge = String(raw.badge || '').trim().slice(0, 40)
  const subtitle = String(raw.subtitle || '').trim().slice(0, 160)
  const thinking = String(raw.thinking || '').slice(0, 16000)
  const body = String(raw.body ?? raw.summary ?? '').slice(0, 8000)

  if (!title && !badge && !thinking && !body && options.length === 0) {
    return null
  }

  return {
    id: String(raw.id || `pnl_${Date.now()}`).slice(0, 64),
    title,
    badge,
    tone,
    subtitle,
    thinking,
    thinkingCollapsed: raw.thinkingCollapsed === true,
    body,
    tags,
    options,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  }
}

function sanitizeTriggerMeta(raw = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  try {
    const encoded = JSON.stringify(raw)
    if (!encoded || encoded.length > 4096) return null
    return JSON.parse(encoded)
  } catch {
    return null
  }
}

export class GoalCopilotBridge {
  constructor({
    hub,
    voiceVault = null,
    configFile = '',
    defaultPluginUrl = process.env.GOAL_COPILOT_PLUGIN_URL || '',
    fetchImpl = globalThis.fetch,
    logger = console,
    now = () => Date.now(),
  } = {}) {
    this.hub = hub
    this.voiceVault = voiceVault
    this.configFile = String(configFile || '').trim()
    this.fetch = fetchImpl
    this.logger = logger
    this.now = typeof now === 'function' ? now : () => Date.now()
    const normEnv = normalizePluginUrl(defaultPluginUrl)
    this.plugins = normEnv
      ? [
          {
            id: 'default',
            enabled: true,
            name: '',
            shortLabel: '',
            pluginUrl: normEnv,
            authToken: String(process.env.GOAL_COPILOT_PLUGIN_TOKEN || '').trim(),
            inboundToken: '',
            brainTarget: 'none',
            scope: normalizePluginScope(),
          },
        ]
      : []
    this._inFlightCompleted = new Set()
    this._panelCache = new Map()
    this._triggerContextCache = new Map()
    this._dispatchRateBuckets = new Map()
    this._dispatchIdempotencyCache = new Map()
    this._loadConfigSync()
  }

  _normalizeStoredPlugin(raw, fallbackIdx = 0) {
    if (!raw || typeof raw !== 'object') return null
    const id = normalizePluginId(raw.id || (fallbackIdx === 0 ? 'default' : `plugin_${fallbackIdx}`))
    if (!id) return null
    const url = normalizePluginUrl(raw.pluginUrl || '')
    return {
      id,
      enabled: Boolean(raw.enabled && url),
      name: String(raw.name || '').trim().slice(0, 60),
      shortLabel: String(raw.shortLabel || '').trim().slice(0, 24),
      pluginUrl: url,
      authToken: String(raw.authToken || '').trim().slice(0, 512),
      inboundToken: String(raw.inboundToken || '').trim().slice(0, 512),
      brainTarget: normalizeBrainTarget(raw.brainTarget),
      scope: normalizePluginScope(raw.scope),
    }
  }

  _loadConfigSync() {
    if (!this.configFile || !existsSync(this.configFile)) return
    try {
      const parsed = JSON.parse(readFileSync(this.configFile, 'utf8'))
      if (!parsed || typeof parsed !== 'object') return
      if (Array.isArray(parsed.plugins)) {
        const seen = new Set()
        const loaded = []
        parsed.plugins.forEach((entry, idx) => {
          const norm = this._normalizeStoredPlugin(entry, idx)
          if (!norm || seen.has(norm.id)) return
          seen.add(norm.id)
          loaded.push(norm)
        })
        this.plugins = loaded
        return
      }
      // Seamless automatic migration from v1 single-plugin config -> plugins[0] (id: "default")
      const url = normalizePluginUrl(parsed.pluginUrl || '')
      if (url || parsed.authToken || parsed.enabled) {
        this.plugins = [
          {
            id: 'default',
            enabled: Boolean(parsed.enabled && url),
            name: String(parsed.name || '').trim().slice(0, 60),
            shortLabel: String(parsed.shortLabel || '').trim().slice(0, 24),
            pluginUrl: url,
            authToken: String(parsed.authToken || '').trim().slice(0, 512),
            inboundToken: String(parsed.inboundToken || '').trim().slice(0, 512),
            brainTarget: normalizeBrainTarget(parsed.brainTarget),
            scope: normalizePluginScope(parsed.scope),
          },
        ]
      }
    } catch { }
  }

  _saveConfigSync() {
    if (!this.configFile) return
    try {
      mkdirSync(dirname(this.configFile), { recursive: true, mode: 0o700 })
      const tmp = `${this.configFile}.tmp.${process.pid}`
      const defaultPlugin = this._getDefaultPlugin()
      const diskPayload = {
        version: 2,
        // Keep top-level v1 compatibility mirror for smooth downgrade/inspection
        enabled: Boolean(defaultPlugin?.enabled && defaultPlugin?.pluginUrl),
        pluginUrl: defaultPlugin?.pluginUrl || '',
        authToken: defaultPlugin?.authToken || '',
        brainTarget: normalizeBrainTarget(defaultPlugin?.brainTarget),
        plugins: this.plugins,
      }
      writeFileSync(tmp, `${JSON.stringify(diskPayload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(tmp, 0o600) } catch { }
      renameSync(tmp, this.configFile)
      try { chmodSync(this.configFile, 0o600) } catch { }
    } catch { }
  }

  _getPluginById(pluginId = '') {
    const cleanId = normalizePluginId(pluginId)
    if (!cleanId) return null
    return this.plugins.find(p => p.id === cleanId) || null
  }

  _getDefaultPlugin() {
    return this.plugins.find(p => p.id === 'default') || this.plugins[0] || null
  }

  _sanitizePluginForClient(plugin) {
    const token = String(plugin?.authToken || '').trim()
    const inbound = String(plugin?.inboundToken || '').trim()
    const url = plugin?.pluginUrl || ''
    return {
      id: plugin.id,
      enabled: Boolean(plugin.enabled && url),
      name: plugin.name || '',
      shortLabel: plugin.shortLabel || '',
      pluginUrl: url,
      hasAuthToken: Boolean(token),
      authTokenPreview: token ? maskSecret(token) : '',
      hasInboundToken: Boolean(inbound),
      inboundTokenPreview: inbound ? maskSecret(inbound) : '',
      brainTarget: normalizeBrainTarget(plugin.brainTarget),
      isLoopback: isLoopbackPluginUrl(url),
      scope: normalizePluginScope(plugin.scope),
    }
  }

  listPlugins() {
    return this.plugins.map(p => this._sanitizePluginForClient(p))
  }

  getConfig() {
    const primary = this._getDefaultPlugin()
    const plugins = this.listPlugins()
    const anyEnabled = plugins.some(p => p.enabled)
    if (!primary) {
      return {
        enabled: false,
        pluginUrl: '',
        hasAuthToken: false,
        authTokenPreview: '',
        brainTarget: 'none',
        isLoopback: false,
        plugins,
        anyEnabled,
      }
    }
    const pub = this._sanitizePluginForClient(primary)
    return {
      enabled: pub.enabled,
      pluginUrl: pub.pluginUrl,
      hasAuthToken: pub.hasAuthToken,
      authTokenPreview: pub.authTokenPreview,
      brainTarget: pub.brainTarget,
      isLoopback: pub.isLoopback,
      plugins,
      anyEnabled,
    }
  }

  // Backward-compatible v1 config updater (updates `default` slot or replaces full `plugins[]` when passed)
  updateConfig(input = {}) {
    if (Array.isArray(input?.plugins)) {
      const nextPlugins = []
      const seen = new Set()
      for (let i = 0; i < input.plugins.length; i += 1) {
        const raw = input.plugins[i]
        const id = normalizePluginId(raw?.id || (i === 0 ? 'default' : ''))
        if (!id || seen.has(id)) {
          return { ok: false, error: `插件 ID 无效或重复：${String(raw?.id || '')}` }
        }
        seen.add(id)
        const existing = this._getPluginById(id)
        const built = this._buildValidatedPluginEntry(raw, existing, id)
        if (!built.ok) return built
        nextPlugins.push(built.entry)
      }
      this.plugins = nextPlugins
      this._saveConfigSync()
      return { ok: true, config: this.getConfig(), plugins: this.listPlugins() }
    }
    const res = this.upsertPlugin({
      ...input,
      id: normalizePluginId(input?.id || 'default') || 'default',
    })
    if (!res.ok) return res
    return { ok: true, config: this.getConfig(), plugin: res.plugin, plugins: this.listPlugins() }
  }

  _buildValidatedPluginEntry(input = {}, existing = null, cleanId = '') {
    const rawUrl = input.pluginUrl !== undefined ? String(input.pluginUrl || '').trim() : (existing?.pluginUrl || '')
    const nextUrl = input.pluginUrl !== undefined ? normalizePluginUrl(rawUrl) : (existing?.pluginUrl || '')
    if (input.pluginUrl !== undefined && rawUrl) {
      if (!nextUrl) {
        return { ok: false, error: '插件地址格式无效，请输入 http:// 或 https:// 开头的地址（如 http://127.0.0.1:8789）' }
      }
      if (isBlockedVoiceBaseUrl(nextUrl, { allowLocal: true })) {
        return { ok: false, error: '已拦截不安全的云元数据或保留地址（SSRF 防护）' }
      }
    }
    const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : Boolean(existing?.enabled)
    let nextAuthToken = existing?.authToken || ''
    if (input.authToken !== undefined) {
      const cleanToken = String(input.authToken || '').trim()
      if (input.authToken === null) {
        nextAuthToken = ''
      } else if (cleanToken) {
        nextAuthToken = cleanToken.slice(0, 512)
      }
    }
    let nextInboundToken = existing?.inboundToken || ''
    let generatedInboundToken = ''
    if (input.generateInboundToken === true) {
      generatedInboundToken = generatePluginInboundToken(cleanId)
      nextInboundToken = generatedInboundToken
    } else if (input.inboundToken !== undefined) {
      if (input.inboundToken === null) {
        nextInboundToken = ''
      } else {
        const cleanInbound = String(input.inboundToken || '').trim()
        if (cleanInbound) {
          if (cleanInbound.length < 12) {
            return { ok: false, error: '反向通道密钥长度至少为 12 位' }
          }
          nextInboundToken = cleanInbound.slice(0, 512)
        }
      }
    }
    const nextScope = input.scope !== undefined
      ? normalizePluginScope({ ...(existing?.scope || {}), ...(input.scope || {}) })
      : normalizePluginScope(existing?.scope)

    // Auto-mint a secure inbound token on first enablement of reverse dispatch if none exists yet
    if (nextScope.allowReverseDispatch && !nextInboundToken) {
      generatedInboundToken = generatePluginInboundToken(cleanId)
      nextInboundToken = generatedInboundToken
    }

    const entry = {
      id: cleanId,
      enabled: Boolean(nextEnabled && nextUrl),
      name: input.name !== undefined ? String(input.name || '').trim().slice(0, 60) : (existing?.name || ''),
      shortLabel: input.shortLabel !== undefined ? String(input.shortLabel || '').trim().slice(0, 24) : (existing?.shortLabel || ''),
      pluginUrl: nextUrl,
      authToken: nextAuthToken,
      inboundToken: nextInboundToken,
      brainTarget: input.brainTarget !== undefined
        ? normalizeBrainTarget(input.brainTarget)
        : normalizeBrainTarget(existing?.brainTarget),
      scope: nextScope,
    }
    return { ok: true, entry, generatedInboundToken }
  }

  upsertPlugin(input = {}) {
    const cleanId = normalizePluginId(input?.id || '')
    if (!cleanId) {
      return { ok: false, error: '插件 ID 无效：仅支持 1-48 位小写字母、数字、连字符或下划线（如 default、review-bot）' }
    }
    const existingIdx = this.plugins.findIndex(p => p.id === cleanId)
    const existing = existingIdx >= 0 ? this.plugins[existingIdx] : null
    if (!existing && this.plugins.length >= 16) {
      return { ok: false, error: '最多支持配置 16 个外部插件' }
    }
    const built = this._buildValidatedPluginEntry(input, existing, cleanId)
    if (!built.ok) return built
    if (existingIdx >= 0) {
      this.plugins[existingIdx] = built.entry
    } else {
      this.plugins.push(built.entry)
    }
    this._saveConfigSync()
    return {
      ok: true,
      plugin: this._sanitizePluginForClient(built.entry),
      plugins: this.listPlugins(),
      config: this.getConfig(),
      ...(built.generatedInboundToken ? { generatedInboundToken: built.generatedInboundToken } : {}),
    }
  }

  deletePlugin(pluginId = '') {
    const cleanId = normalizePluginId(pluginId)
    if (!cleanId) return { ok: false, error: '无效的插件 ID' }
    const idx = this.plugins.findIndex(p => p.id === cleanId)
    if (idx < 0) return { ok: false, error: '未找到指定插件' }
    this.plugins.splice(idx, 1)
    for (const key of [...this._panelCache.keys()]) {
      if (key.startsWith(`${cleanId}::`)) this._panelCache.delete(key)
    }
    for (const key of [...this._triggerContextCache.keys()]) {
      if (key.startsWith(`${cleanId}::`)) this._triggerContextCache.delete(key)
    }
    this._saveConfigSync()
    return { ok: true, deletedId: cleanId, plugins: this.listPlugins(), config: this.getConfig() }
  }

  rotateInboundToken(pluginId = '') {
    const cleanId = normalizePluginId(pluginId)
    const plugin = this._getPluginById(cleanId)
    if (!plugin) return { ok: false, error: '未找到指定插件' }
    const nextToken = generatePluginInboundToken(cleanId)
    plugin.inboundToken = nextToken
    this._saveConfigSync()
    return {
      ok: true,
      pluginId: cleanId,
      inboundToken: nextToken,
      plugin: this._sanitizePluginForClient(plugin),
      plugins: this.listPlugins(),
    }
  }

  verifyPluginInboundToken(pluginId = '', candidateToken = '') {
    const cleanId = normalizePluginId(pluginId)
    const plugin = this._getPluginById(cleanId)
    if (!plugin || !plugin.enabled || !plugin.inboundToken) {
      return { ok: false, plugin: null }
    }
    const candidate = String(candidateToken || '').trim()
    if (!candidate) return { ok: false, plugin: null }
    const a = Buffer.from(candidate)
    const b = Buffer.from(plugin.inboundToken)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { ok: false, plugin: null }
    }
    return { ok: true, plugin }
  }

  _buildPluginHeaders(plugin, extra = {}) {
    const headers = { ...extra }
    const token = String(plugin?.authToken || '').trim()
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    return headers
  }

  async _assertSafePluginUrl(url = '') {
    // Allow loopback/LAN for self-hosted local plugins, while strictly blocking cloud metadata
    // (169.254.169.254, 100.64.0.0/10, metadata.google.internal, link-local IPv6, multicast).
    await assertSafeVoiceTargetUrl(url, {
      allowLocal: true,
      resolveDns: this.fetch === globalThis.fetch,
    })
  }

  async _resolveLoopbackBrainLlmConfig(plugin) {
    // Strictly opt-in & independent from Walk Mode: ONLY forward credentials when
    // (1) user explicitly picked a `cred:<id>` for this plugin, AND (2) pluginUrl is loopback!
    if (!plugin || !isLoopbackPluginUrl(plugin.pluginUrl)) return null
    const target = normalizeBrainTarget(plugin.brainTarget)
    if (!target.startsWith('cred:') || !this.voiceVault) return null
    const credId = target.slice(5)
    try {
      await this.voiceVault.init()
      const cred = this.voiceVault.resolveCredential({ credId })
      if (!cred || !cred.apiKey) return null
      if (cred.provider !== 'gemini' && cred.provider !== 'openai_compat') return null
      return {
        provider: cred.provider,
        model: cred.defaultModel || '',
        baseUrl: cred.baseUrl || '',
        apiKey: cred.apiKey,
      }
    } catch {
      return null
    }
  }

  _makePanelCacheKey(pluginId = 'default', hostId = '', agentId = '') {
    return `${String(pluginId || 'default')}::${String(hostId || 'local')}::${String(agentId || '')}`
  }

  _cachePanel(pluginId = 'default', hostId = '', agentId = '', panel = null) {
    if (!agentId) return
    const key = this._makePanelCacheKey(pluginId, hostId, agentId)
    if (!panel) {
      this._panelCache.delete(key)
      return
    }
    const tagged = { ...panel, pluginId: String(pluginId || 'default') }
    this._panelCache.delete(key)
    this._panelCache.set(key, tagged)
    if (this._panelCache.size > MAX_CACHED_PANELS) {
      const oldestKey = this._panelCache.keys().next().value
      this._panelCache.delete(oldestKey)
    }
  }

  _rememberTriggerContext(pluginId = '', hostId = '', agentId = '', meta = null, commandId = '') {
    if (!pluginId || !agentId) return
    const cleanMeta = sanitizeTriggerMeta(meta)
    if (!cleanMeta) return
    const key = this._makePanelCacheKey(pluginId, hostId, agentId)
    this._triggerContextCache.delete(key)
    this._triggerContextCache.set(key, {
      meta: cleanMeta,
      commandId: String(commandId || ''),
      at: this.now(),
    })
    if (this._triggerContextCache.size > MAX_TRIGGER_CONTEXTS) {
      const oldestKey = this._triggerContextCache.keys().next().value
      this._triggerContextCache.delete(oldestKey)
    }
  }

  _getTriggerMeta(pluginId = '', hostId = '', agentId = '') {
    if (!pluginId || !agentId) return null
    const key = this._makePanelCacheKey(pluginId, hostId, agentId)
    const entry = this._triggerContextCache.get(key)
    if (!entry) return null
    if (this.now() - entry.at > TRIGGER_CONTEXT_TTL_MS) {
      this._triggerContextCache.delete(key)
      return null
    }
    return entry.meta
  }

  _resolvePluginForCall(pluginId = '', ctx = null) {
    const cleanId = normalizePluginId(pluginId)
    if (cleanId) {
      return this._getPluginById(cleanId)
    }
    const enabledPlugins = this.plugins.filter(p => p.enabled && p.pluginUrl)
    if (ctx && enabledPlugins.length > 0) {
      const matched = enabledPlugins.find(p => matchesPluginWorkspaceScope(p, ctx))
      if (matched) return matched
    }
    return enabledPlugins[0] || this._getDefaultPlugin()
  }

  _listMatchingEnabledPlugins(ctx = {}) {
    return this.plugins.filter(p => p.enabled && p.pluginUrl && matchesPluginWorkspaceScope(p, ctx))
  }

  getCachedPanel({ hostId = '', agentId = '', pluginId = '' } = {}) {
    const cleanPluginId = normalizePluginId(pluginId)
    if (cleanPluginId) {
      const plugin = this._getPluginById(cleanPluginId)
      if (!plugin || !plugin.enabled) {
        return { ok: true, enabled: false, pluginId: cleanPluginId, panel: null, panels: [] }
      }
      const panel = this._panelCache.get(this._makePanelCacheKey(cleanPluginId, hostId, agentId)) || null
      return {
        ok: true,
        enabled: true,
        pluginId: cleanPluginId,
        panel,
        panels: panel ? [panel] : [],
      }
    }
    const enabledPlugins = this.plugins.filter(p => p.enabled && p.pluginUrl)
    if (enabledPlugins.length === 0) {
      return { ok: true, enabled: false, panel: null }
    }
    const panels = []
    for (const p of enabledPlugins) {
      const cached = this._panelCache.get(this._makePanelCacheKey(p.id, hostId, agentId))
      if (cached) panels.push(cached)
    }
    return {
      ok: true,
      enabled: true,
      panel: panels[0] || null,
      panels,
    }
  }

  _getAdminTasks(host) {
    const raw = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
    return raw.filter(t => t && !String(t.ownerMemberId || '').trim() && !this.hub?.isTaskOwnedByAnyMember?.(host?.hostId || '', t))
  }

  _getAdminApprovals(host) {
    const raw = Array.isArray(host?.bridgeState?.approvals) ? host.bridgeState.approvals : []
    return raw.filter(a => a && !String(a.ownerMemberId || '').trim() && !this.hub?.isSessionOwnedByAnyMember?.(host?.hostId || '', a.agentId))
  }

  _findTaskContext(hostId = '', agentId = '', plugin = null) {
    const host = this.hub?.hosts?.get(hostId) || null
    const tasks = this._getAdminTasks(host)
    const task = agentId ? (tasks.find(t => t && matchesAgentId(t.id, agentId)) || null) : null
    const hasScopeFilter = Boolean(plugin && Array.isArray(plugin?.scope?.allowedWorkspaces) && plugin.scope.allowedWorkspaces.length > 0)
    const approvals = this._getAdminApprovals(host)
      .filter(a => {
        if (agentId) return matchesAgentId(a.agentId, agentId)
        if (!hasScopeFilter) return true
        const aTask = tasks.find(t => t && matchesAgentId(t.id, a.agentId)) || null
        return Boolean(aTask && matchesPluginWorkspaceScope(plugin, aTask))
      })
    const rawTr = Array.isArray(task?.transcript) ? task.transcript : []
    const conversationTurns = rawTr.filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    const recentTurns = conversationTurns
      .slice(-8)
      .map(m => ({
        role: m.role,
        text: String(m.text || m.content || '').slice(0, 1200),
      }))
    const latestTurn = conversationTurns.at(-1) || null
    const fullLastAssistantText = latestTurn?.role === 'assistant'
      ? String(latestTurn.text || latestTurn.content || '').trim()
      : ''
    const summaryLastOutput = String(task?.lastOutput || '').trim()
    // Only expand from transcript when latest turn is assistant AND matches the current turn's summary prefix
    // (never bleed a longer previous-turn reply when the latest turn is a short "Done"!).
    const sameTurnAsSummary = !summaryLastOutput
      || (fullLastAssistantText.length > summaryLastOutput.length
        && fullLastAssistantText.startsWith(summaryLastOutput.slice(0, Math.min(80, summaryLastOutput.length))))
    const resolvedLastOutput = fullLastAssistantText && sameTurnAsSummary
      ? fullLastAssistantText
      : (summaryLastOutput || fullLastAssistantText)
    const boundedLastOutput = resolvedLastOutput.length > 6000
      ? `${resolvedLastOutput.slice(0, 2800)}\n…\n${resolvedLastOutput.slice(-3150)}`
      : resolvedLastOutput
    return {
      hostName: host?.hostName || hostId,
      sessionTitle: task?.title || '',
      harness: task?.harness || '',
      project: task?.project || '',
      cwd: task?.cwd || '',
      lastOutput: boundedLastOutput,
      recentTurns,
      pendingApprovals: approvals.map(a => ({
        code: a.code,
        title: a.promptTitle || a.title || a.toolName || '',
        riskLevel: a.riskLevel || a.risk || 'L1',
      })),
    }
  }

  async _fetchPluginJson(plugin, canonicalPath, { method = 'GET', body = null, timeoutMs = 6000 } = {}) {
    if (!plugin?.pluginUrl) {
      return { ok: false, offline: true, error: '未配置外部插件地址' }
    }
    const candidates = resolvePluginEndpointCandidates(plugin.pluginUrl, canonicalPath)
    let lastFailure = null
    for (let i = 0; i < candidates.length; i += 1) {
      const targetUrl = `${plugin.pluginUrl}${candidates[i]}`
      try {
        await this._assertSafePluginUrl(targetUrl)
      } catch {
        return { ok: false, error: '已拦截不安全的插件地址（SSRF 防护）' }
      }
      try {
        const resp = await fetchWithTimeout(
          this.fetch,
          targetUrl,
          {
            method,
            allowLocal: true,
            maxBytes: 2 * 1024 * 1024,
            headers: this._buildPluginHeaders(plugin, body ? { 'Content-Type': 'application/json' } : {}),
            body: body ? JSON.stringify(body) : undefined,
          },
          timeoutMs,
        )
        const data = await resp.json().catch(() => ({}))
        if (resp.ok) {
          return { ok: true, status: resp.status, data }
        }
        lastFailure = { ok: false, status: resp.status, error: data?.error || `Plugin HTTP ${resp.status}`, data }
        // Only try alternate path (/panel <-> /api/panel) on 404/405
        if ((resp.status === 404 || resp.status === 405) && i + 1 < candidates.length) {
          continue
        }
        return lastFailure
      } catch (err) {
        return {
          ok: false,
          offline: true,
          error: err?.name === 'AbortError' ? '连接插件超时' : (err?.message || '无法连接外挂插件'),
        }
      }
    }
    return lastFailure || { ok: false, offline: true, error: '无法连接外挂插件' }
  }

  async checkHealth(overrideUrl = '', { pluginId = '' } = {}) {
    const rawCandidate = String(overrideUrl || '').trim()
    const plugin = this._resolvePluginForCall(pluginId)
    const targetUrl = rawCandidate ? normalizePluginUrl(rawCandidate) : (plugin?.pluginUrl || '')
    const isEnabled = Boolean(plugin?.enabled && plugin?.pluginUrl)
    if (rawCandidate && !targetUrl) {
      return { ok: true, pluginId: plugin?.id || '', enabled: isEnabled, connected: false, pluginUrl: '', detail: null, error: '插件地址格式无效' }
    }
    if (!targetUrl) {
      return { ok: true, pluginId: plugin?.id || '', enabled: false, connected: false, pluginUrl: '', detail: null }
    }
    try {
      await this._assertSafePluginUrl(`${targetUrl}/health`)
    } catch {
      return {
        ok: true,
        pluginId: plugin?.id || '',
        enabled: isEnabled,
        connected: false,
        pluginUrl: targetUrl,
        detail: null,
        error: '已拦截不安全的地址（SSRF 防护）',
      }
    }
    // Never transmit a stored plugin's Authorization authToken to a different origin when testing an overrideUrl
    let allowSavedAuth = !rawCandidate
    if (rawCandidate && plugin?.pluginUrl) {
      try {
        allowSavedAuth = new URL(targetUrl).origin === new URL(plugin.pluginUrl).origin
      } catch {
        allowSavedAuth = false
      }
    }
    try {
      const resp = await fetchWithTimeout(
        this.fetch,
        `${targetUrl}/health`,
        {
          method: 'GET',
          allowLocal: true,
          maxBytes: 512 * 1024,
          headers: allowSavedAuth ? this._buildPluginHeaders(plugin) : { Accept: 'application/json' },
        },
        2200,
      )
      const data = await resp.json().catch(() => ({}))
      const connected = Boolean(resp.ok && data?.ok)
      const detail = connected
        ? {
            name: String(data.name || plugin?.name || '外部插件').slice(0, 60),
            shortLabel: String(data.shortLabel || plugin?.shortLabel || '').slice(0, 24),
            version: String(data.version || '').slice(0, 32),
            statusText: String(data.statusText || '已连接').slice(0, 120),
          }
        : null
      return {
        ok: true,
        pluginId: plugin?.id || '',
        enabled: isEnabled,
        connected,
        pluginUrl: targetUrl,
        detail,
        error: connected ? '' : (data?.error || `HTTP ${resp.status}`),
      }
    } catch (err) {
      return {
        ok: true,
        pluginId: plugin?.id || '',
        enabled: isEnabled,
        connected: false,
        pluginUrl: targetUrl,
        detail: null,
        error: err?.name === 'AbortError' ? '连接超时（请确认外挂服务已启动）' : '外挂服务未启动或不可达',
      }
    }
  }

  _findAuthoritativeTask(hostId = '', agentId = '') {
    const cleanAgent = String(agentId || '').trim()
    if (!cleanAgent) return null
    const cleanHost = String(hostId || '').trim()
    if (cleanHost) {
      const h = this.hub?.hosts?.get(cleanHost) || null
      const tasks = this._getAdminTasks(h)
      return tasks.find(t => t && matchesAgentId(t.id, cleanAgent)) || null
    }
    const hosts = this.hub?.hosts instanceof Map ? [...this.hub.hosts.values()] : []
    for (const h of hosts) {
      const tasks = this._getAdminTasks(h)
      const hit = tasks.find(t => t && matchesAgentId(t.id, cleanAgent))
      if (hit) return hit
    }
    return null
  }

  _checkAllowedWorkspaceForSession(plugin, hostId = '', agentId = '') {
    const allowed = Array.isArray(plugin?.scope?.allowedWorkspaces)
      ? plugin.scope.allowedWorkspaces.filter(Boolean)
      : []
    if (allowed.length === 0) return { ok: true }
    const cleanAgent = String(agentId || '').trim()
    if (!cleanAgent) {
      return {
        ok: false,
        code: 'WORKSPACE_FORBIDDEN',
        error: '该外部插件限制了工作区白名单，必须指定有效的白名单会话',
      }
    }
    const realTask = this._findAuthoritativeTask(hostId, cleanAgent)
    if (!realTask || !matchesPluginWorkspaceScope(plugin, realTask)) {
      return {
        ok: false,
        code: 'WORKSPACE_FORBIDDEN',
        error: '目标会话不在该外部插件的工作区白名单内，已拒绝访问',
      }
    }
    return { ok: true }
  }

  async streamPanel({ pluginId = '', hostId = '', agentId = '', event = 'manual_trigger', lastOutputOverride = '', signal } = {}) {
    const prelimCtx = this._findTaskContext(hostId, agentId)
    const plugin = this._resolvePluginForCall(pluginId, prelimCtx)
    if (!plugin || !plugin.enabled || !plugin.pluginUrl) {
      return { status: 400, json: { ok: false, error: '请先在「设置 → 扩展插件」中启用并填写插件地址' } }
    }
    const scopeCheck = this._checkAllowedWorkspaceForSession(plugin, hostId, agentId)
    if (!scopeCheck.ok) {
      return { status: 403, json: scopeCheck }
    }
    const ctx = this._findTaskContext(hostId, agentId, plugin)
    const streamCandidates = resolvePluginEndpointCandidates(plugin.pluginUrl, '/api/panel/stream')
    const primaryStreamUrl = `${plugin.pluginUrl}${streamCandidates[0]}`
    try {
      await this._assertSafePluginUrl(primaryStreamUrl)
    } catch {
      return { status: 400, json: { ok: false, error: '已拦截不安全的插件地址（SSRF 防护）' } }
    }

    const llmConfig = await this._resolveLoopbackBrainLlmConfig(plugin)
    const triggerMeta = this._getTriggerMeta(plugin.id, hostId, agentId)
    const payload = {
      event: String(event || 'manual_trigger'),
      pluginId: plugin.id,
      hostId: hostId || 'local',
      agentId: agentId || '',
      ...ctx,
      ...(lastOutputOverride ? { lastOutput: String(lastOutputOverride).slice(0, 6000) } : {}),
      ...(triggerMeta ? { triggerMeta } : {}),
      ...(llmConfig ? { llmConfig } : {}),
    }

    let resp
    try {
      if (this.fetch === globalThis.fetch && /^https?:\/\//i.test(primaryStreamUrl)) {
        // Use pinned-IP agent for live SSE streams so DNS rebinding cannot redirect to metadata IPs
        resp = await new Promise((resolve, reject) => {
          const parsed = new URL(primaryStreamUrl)
          const isHttps = parsed.protocol === 'https:'
          const mod = isHttps ? https : http
          const bareHost = String(parsed.hostname || '').replace(/^\[|\]$/g, '')
          const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8')
          const reqHeaders = {
            ...this._buildPluginHeaders(plugin, { 'Content-Type': 'application/json' }),
            'Content-Length': String(bodyBuf.length),
          }
          const req = mod.request(
            {
              protocol: parsed.protocol,
              hostname: bareHost,
              port: parsed.port || (isHttps ? 443 : 80),
              path: `${parsed.pathname || '/'}${parsed.search || ''}`,
              method: 'POST',
              headers: reqHeaders,
              agent: getPinnedHttpAgent({ isHttps, allowLocal: true }),
              ...(isHttps && isIP(bareHost) === 0 ? { servername: bareHost } : {}),
            },
            res => {
              const status = Number(res.statusCode) || 0
              if (status >= 300 && status < 400 && res.headers?.location) {
                res.resume()
                reject(new Error(`Unexpected redirect (${status}) blocked by SSRF policy`))
                return
              }
              const hdrs = new Headers()
              for (const [k, v] of Object.entries(res.headers || {})) {
                if (Array.isArray(v)) v.forEach(item => hdrs.append(k, String(item)))
                else if (v !== undefined) hdrs.set(k, String(v))
              }
              resolve({
                ok: status >= 200 && status < 300,
                status,
                headers: hdrs,
                body: Readable.toWeb(res),
                async text() {
                  const chunks = []
                  for await (const c of res) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
                  return Buffer.concat(chunks).toString('utf8')
                },
              })
            },
          )
          const onAbort = () => {
            try { req.destroy(new Error('Aborted')) } catch { }
            reject(new Error('Aborted'))
          }
          if (signal) {
            if (signal.aborted) {
              onAbort()
              return
            }
            signal.addEventListener('abort', onAbort, { once: true })
            req.on('close', () => signal.removeEventListener('abort', onAbort))
          }
          req.on('error', reject)
          req.write(bodyBuf)
          req.end()
        })
      } else {
        resp = await this.fetch(primaryStreamUrl, {
          method: 'POST',
          redirect: 'error',
          headers: this._buildPluginHeaders(plugin, { 'Content-Type': 'application/json' }),
          body: JSON.stringify(payload),
          signal,
        })
      }
    } catch (err) {
      return {
        status: 502,
        json: { ok: false, error: `无法连接外挂插件服务（${plugin.pluginUrl}）：${err?.message || '连接失败'}` },
      }
    }

    // Automatic fallback to simple JSON `POST /api/panel` (or `/panel`) if plugin does not implement SSE streaming!
    if (resp.status === 404 || resp.status === 405) {
      const jsonRes = await this._fetchPluginJson(plugin, '/api/panel', {
        method: 'POST',
        body: payload,
        timeoutMs: 60_000,
      })
      if (!jsonRes.ok) {
        return { status: 502, json: { ok: false, error: jsonRes.error || '外挂服务请求失败' } }
      }
      const panel = sanitizePluginPanel(jsonRes.data?.panel ?? jsonRes.data)
      this._cachePanel(plugin.id, hostId, agentId, panel)
      return { status: 200, json: { ok: true, pluginId: plugin.id, panel: panel ? { ...panel, pluginId: plugin.id } : null } }
    }

    if (!resp.ok || !resp.body) {
      const errBody = await resp.text().catch(() => '')
      return { status: 502, json: { ok: false, error: `外挂服务返回异常 (${resp.status}): ${errBody.slice(0, 180)}` } }
    }

    const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase()
    if (ct.includes('application/json')) {
      const data = await resp.json().catch(() => ({}))
      const panel = sanitizePluginPanel(data?.panel ?? data)
      this._cachePanel(plugin.id, hostId, agentId, panel)
      return { status: 200, json: { ok: true, pluginId: plugin.id, panel: panel ? { ...panel, pluginId: plugin.id } : null } }
    }

    // Pass through SSE stream and capture final `result` panel into Hub cache seamlessly
    const bridge = this
    const nodeStream = Readable.fromWeb(resp.body)
    let sseBuf = ''
    let curEvent = ''
    const tee = new Readable({
      read() { },
    })
    nodeStream.on('data', chunk => {
      tee.push(chunk)
      try {
        sseBuf += chunk.toString('utf8')
        const lines = sseBuf.split('\n')
        sseBuf = lines.pop() || ''
        for (const rawLine of lines) {
          const line = rawLine.trimEnd()
          if (line.startsWith('event:')) {
            curEvent = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            const rawJson = line.slice(5).trim()
            if (curEvent === 'result' && rawJson) {
              const parsed = JSON.parse(rawJson)
              const panel = sanitizePluginPanel(parsed?.panel ?? parsed)
              if (panel) bridge._cachePanel(plugin.id, hostId, agentId, panel)
            }
          } else if (line === '') {
            curEvent = ''
          }
        }
      } catch { }
    })
    nodeStream.on('end', () => tee.push(null))
    nodeStream.on('error', err => tee.destroy(err))

    return {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
      stream: tee,
    }
  }

  async runAction({ pluginId = '', hostId = '', agentId = '', actionId = '', payload = null, inputText = '' } = {}) {
    const prelimCtx = this._findTaskContext(hostId, agentId)
    const plugin = this._resolvePluginForCall(pluginId, prelimCtx)
    if (!plugin || !plugin.enabled) {
      return { ok: false, error: '外部插件未启用' }
    }
    // P0 security boundary (fail-closed): strictly enforce allowedWorkspaces for:
    // (1) active session (even if agentId is omitted!),
    // (2) every payload.resolvedSessions entry (verified against authoritative Hub task, never trusting client project),
    // (3) any raw `hostId::agentId` session value embedded in payload.fields.
    const activeScope = this._checkAllowedWorkspaceForSession(plugin, hostId, agentId)
    if (!activeScope.ok) return activeScope
    if (payload && typeof payload === 'object') {
      if (payload.resolvedSessions && typeof payload.resolvedSessions === 'object') {
        for (const sess of Object.values(payload.resolvedSessions)) {
          if (!sess || typeof sess !== 'object') continue
          const targetScope = this._checkAllowedWorkspaceForSession(plugin, sess.hostId || '', sess.agentId || '')
          if (!targetScope.ok) return targetScope
        }
      }
      if (payload.fields && typeof payload.fields === 'object') {
        for (const rawVal of Object.values(payload.fields)) {
          if (typeof rawVal !== 'string' || !rawVal.includes('::')) continue
          const sepIdx = rawVal.indexOf('::')
          const fHost = rawVal.slice(0, sepIdx).trim()
          const fAgent = rawVal.slice(sepIdx + 2).trim()
          if (fHost && fAgent) {
            const fieldScope = this._checkAllowedWorkspaceForSession(plugin, fHost, fAgent)
            if (!fieldScope.ok) return fieldScope
          }
        }
      }
    }
    const ctx = this._findTaskContext(hostId, agentId, plugin)
    const llmConfig = await this._resolveLoopbackBrainLlmConfig(plugin)
    const triggerMeta = this._getTriggerMeta(plugin.id, hostId, agentId)
    const res = await this._fetchPluginJson(plugin, '/api/action', {
      method: 'POST',
      timeoutMs: 30_000,
      body: {
        pluginId: plugin.id,
        hostId: hostId || 'local',
        agentId: agentId || '',
        actionId: String(actionId || '').slice(0, 64),
        payload: payload && typeof payload === 'object' ? payload : undefined,
        inputText: String(inputText || '').slice(0, 4000),
        ...ctx,
        ...(triggerMeta ? { triggerMeta } : {}),
        ...(llmConfig ? { llmConfig } : {}),
      },
    })
    if (!res.ok) {
      return { ok: false, error: res.error }
    }
    const data = res.data || {}
    let panel = undefined
    if ('panel' in data) {
      const sanitized = data.panel === null ? null : sanitizePluginPanel(data.panel)
      this._cachePanel(plugin.id, hostId, agentId, sanitized)
      panel = sanitized ? { ...sanitized, pluginId: plugin.id } : null
    }
    return {
      ok: true,
      pluginId: plugin.id,
      toast: String(data.toast || '').trim().slice(0, 120),
      fillText: String(data.fillText || '').slice(0, 6000),
      ...(panel !== undefined ? { panel } : {}),
    }
  }

  async notifyUserSpoke({ hostId = '', agentId = '' } = {}) {
    if (!agentId) return
    const ctx = this._findTaskContext(hostId, agentId)
    const matched = this._listMatchingEnabledPlugins(ctx)
    if (matched.length === 0) return
    await Promise.allSettled(
      matched.map(plugin =>
        this._fetchPluginJson(plugin, '/api/events/user-spoke', {
          method: 'POST',
          body: { pluginId: plugin.id, hostId: hostId || 'local', agentId },
          timeoutMs: 1200,
        }).catch(() => { }),
      ),
    )
  }

  _isHostOnline(host) {
    if (!host) return false
    if (typeof this.hub?.isOnline === 'function') {
      return Boolean(this.hub.isOnline(host))
    }
    return true
  }

  _isTaskPinned(task) {
    if (!task) return false
    if (task.pinned) return true
    if (task.id && this.hub?.sessionPinState?.get(task.id)?.pinned) return true
    return false
  }

  _checkDispatchRateLimit(pluginId) {
    const nowMs = this.now()
    const prev = (this._dispatchRateBuckets.get(pluginId) || []).filter(ts => nowMs - ts < DISPATCH_RATE_WINDOW_MS)
    if (prev.length >= DISPATCH_RATE_MAX_PER_MIN) {
      this._dispatchRateBuckets.set(pluginId, prev)
      return false
    }
    prev.push(nowMs)
    this._dispatchRateBuckets.set(pluginId, prev)
    return true
  }

  listTargetsForPlugin(pluginId = '') {
    const plugin = this._getPluginById(pluginId)
    if (!plugin || !plugin.enabled) {
      return { status: 401, json: { ok: false, error: 'Unauthorized: plugin not enabled' } }
    }
    const targets = []
    const hosts = this.hub?.hosts instanceof Map ? [...this.hub.hosts.values()] : []
    for (const host of hosts) {
      const online = this._isHostOnline(host)
      const tasks = this._getAdminTasks(host)
      for (const t of tasks) {
        if (!t || !t.id) continue
        if (!matchesPluginWorkspaceScope(plugin, t)) continue
        targets.push({
          hostId: host.hostId,
          hostName: host.hostName || host.hostId,
          online,
          agentId: t.id,
          title: String(t.title || '').slice(0, 160),
          harness: String(t.harness || ''),
          project: String(t.project || ''),
          cwd: String(t.cwd || ''),
          pinned: this._isTaskPinned(t),
          status: String(t.status || 'idle'),
          updatedAt: Number(t.updatedAt || t.lastActivity || 0),
        })
      }
    }
    // Sort: online first -> pinned -> idle -> most recently active
    targets.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      const aIdle = a.status !== 'running' && a.status !== 'approval'
      const bIdle = b.status !== 'running' && b.status !== 'approval'
      if (aIdle !== bIdle) return aIdle ? -1 : 1
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
    return {
      status: 200,
      json: {
        ok: true,
        pluginId: plugin.id,
        targets: targets.map(({ updatedAt: _omit, ...rest }) => rest),
      },
    }
  }

  dispatchFromPlugin(pluginId = '', body = {}) {
    const plugin = this._getPluginById(pluginId)
    if (!plugin || !plugin.enabled) {
      return { status: 401, json: { ok: false, error: 'Unauthorized: plugin not enabled' } }
    }
    if (!plugin.scope?.allowReverseDispatch) {
      return {
        status: 403,
        json: {
          ok: false,
          code: 'REVERSE_DISPATCH_DISABLED',
          error: '该插件未开启反向投递权限（allowReverseDispatch=false）',
        },
      }
    }

    // Strict command-type whitelist: ONLY `prompt` or `steer`! NEVER approve/deny/stop/fs/settings!
    const cmdType = String(body?.type || '').trim().toLowerCase()
    if (!ALLOWED_DISPATCH_TYPES.has(cmdType)) {
      return {
        status: 403,
        json: {
          ok: false,
          code: 'FORBIDDEN_COMMAND_TYPE',
          error: '反向通道仅允许下发 prompt 或 steer 指令，禁止触发审批或系统操作',
        },
      }
    }

    const text = String(body?.text || '').trim().slice(0, 12_000)
    if (!text) {
      return { status: 400, json: { ok: false, code: 'EMPTY_TEXT', error: '缺少有效的消息内容 text' } }
    }

    // 5-minute idempotency deduplication (before rate-limit consumption so benign retries don't double-charge)
    const nowMs = this.now()
    const cleanIdemKey = String(body?.idempotencyKey || '').trim().slice(0, 128)
    const idemStoreKey = cleanIdemKey ? `${plugin.id}::${cleanIdemKey}` : ''
    if (idemStoreKey) {
      const existingIdem = this._dispatchIdempotencyCache.get(idemStoreKey)
      if (existingIdem) {
        if (nowMs - existingIdem.at <= DISPATCH_IDEMPOTENCY_TTL_MS) {
          return {
            status: 200,
            json: {
              ...existingIdem.response,
              deduplicated: true,
            },
          }
        }
        this._dispatchIdempotencyCache.delete(idemStoreKey)
      }
    }

    if (!this._checkDispatchRateLimit(plugin.id)) {
      return {
        status: 429,
        json: {
          ok: false,
          code: 'RATE_LIMITED',
          error: `反向投递频率超限（单插件每分钟最多 ${DISPATCH_RATE_MAX_PER_MIN} 次）`,
        },
      }
    }

    const target = body?.target && typeof body.target === 'object' ? body.target : {}
    const reqHostId = String(target.hostId || '').trim()
    const reqAgentId = String(target.agentId || '').trim()
    const allowFallback = target.fallbackToActiveInWorkspace !== false
    const workspaceHint = String(target.workspaceHint || plugin.scope.autoMatchWorkspace || '').trim()

    let resolvedHost = null
    let resolvedTask = null

    // Priority 1: Explicit target.hostId + target.agentId
    if (reqHostId && reqAgentId) {
      const candidateHost = this.hub?.hosts?.get(reqHostId) || null
      if (candidateHost && this._isHostOnline(candidateHost)) {
        const tasks = this._getAdminTasks(candidateHost)
        const candidateTask = tasks.find(t => t && matchesAgentId(t.id, reqAgentId)) || null
        if (candidateTask) {
          if (!matchesPluginWorkspaceScope(plugin, candidateTask)) {
            return {
              status: 403,
              json: {
                ok: false,
                code: 'WORKSPACE_FORBIDDEN',
                error: '目标会话不在该插件的工作区白名单内，已拒绝投递',
              },
            }
          }
          resolvedHost = candidateHost
          resolvedTask = candidateTask
        }
      }
    } else if (reqAgentId && !reqHostId) {
      // Allow finding an explicit agentId across online hosts while enforcing workspace whitelist
      const hosts = this.hub?.hosts instanceof Map ? [...this.hub.hosts.values()] : []
      for (const h of hosts) {
        if (!this._isHostOnline(h)) continue
        const tasks = this._getAdminTasks(h)
        const found = tasks.find(t => t && matchesAgentId(t.id, reqAgentId))
        if (found) {
          if (!matchesPluginWorkspaceScope(plugin, found)) {
            return {
              status: 403,
              json: {
                ok: false,
                code: 'WORKSPACE_FORBIDDEN',
                error: '目标会话不在该插件的工作区白名单内，已拒绝投递',
              },
            }
          }
          resolvedHost = h
          resolvedTask = found
          break
        }
      }
    }

    // Priority 2: Plugin defaultHostId + defaultAgentId (if explicit target wasn't resolved)
    if (!resolvedTask && (allowFallback || (!reqHostId && !reqAgentId))) {
      const defHostId = plugin.scope.defaultHostId
      const defAgentId = plugin.scope.defaultAgentId
      if (defHostId && defAgentId) {
        const defHost = this.hub?.hosts?.get(defHostId) || null
        if (defHost && this._isHostOnline(defHost)) {
          const tasks = this._getAdminTasks(defHost)
          const defTask = tasks.find(t => t && matchesAgentId(t.id, defAgentId)) || null
          if (defTask && matchesPluginWorkspaceScope(plugin, defTask)) {
            resolvedHost = defHost
            resolvedTask = defTask
          }
        }
      }
    }

    // Priority 3: Auto-match best online session in workspace (pinned > recent idle > recent running)
    if (!resolvedTask && allowFallback) {
      const hosts = this.hub?.hosts instanceof Map ? [...this.hub.hosts.values()] : []
      const candidates = []
      for (const h of hosts) {
        if (!this._isHostOnline(h)) continue
        const tasks = this._getAdminTasks(h)
        for (const t of tasks) {
          if (!t || !t.id) continue
          if (!matchesPluginWorkspaceScope(plugin, t)) continue
          if (workspaceHint && !matchesWorkspaceRule(workspaceHint, t)) continue
          candidates.push({
            host: h,
            task: t,
            pinned: this._isTaskPinned(t),
            idle: t.status !== 'running' && t.status !== 'approval',
            recentTs: Number(t.updatedAt || t.lastActivity || 0),
          })
        }
      }
      candidates.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        if (a.idle !== b.idle) return a.idle ? -1 : 1
        return b.recentTs - a.recentTs
      })
      if (candidates.length > 0) {
        resolvedHost = candidates[0].host
        resolvedTask = candidates[0].task
      }
    }

    if (!resolvedHost || !resolvedTask) {
      const scopeLabel = workspaceHint || plugin.scope.allowedWorkspaces[0] || '目标工作区'
      return {
        status: 409,
        json: {
          ok: false,
          code: 'NO_ONLINE_SESSION',
          error: `未找到在线的 ${scopeLabel} 会话，请求已保留待重试`,
        },
      }
    }

    if (typeof this.hub?.queueCommand !== 'function') {
      return { status: 500, json: { ok: false, error: 'Hub queueCommand unavailable' } }
    }

    const cleanMeta = sanitizeTriggerMeta(body?.meta)
    const outcome = this.hub.queueCommand(resolvedHost.hostId, {
      type: cmdType,
      agentId: resolvedTask.id,
      text,
      fromPluginId: plugin.id,
      ...(cleanMeta ? { pluginMeta: cleanMeta } : {}),
    })
    if (!outcome?.ok) {
      return {
        status: outcome?.statusCode || 400,
        json: { ok: false, error: outcome?.error || '指令入队失败' },
      }
    }

    const commandId = String(outcome.command?.id || '')
    if (cleanMeta) {
      this._rememberTriggerContext(plugin.id, resolvedHost.hostId, resolvedTask.id, cleanMeta, commandId)
    }

    const response = {
      ok: true,
      commandId,
      hostId: resolvedHost.hostId,
      hostName: resolvedHost.hostName || resolvedHost.hostId,
      agentId: resolvedTask.id,
      sessionTitle: String(resolvedTask.title || ''),
      deduplicated: false,
    }

    if (idemStoreKey) {
      this._dispatchIdempotencyCache.delete(idemStoreKey)
      this._dispatchIdempotencyCache.set(idemStoreKey, { at: nowMs, response })
      if (this._dispatchIdempotencyCache.size > MAX_IDEMPOTENCY_ENTRIES) {
        const oldest = this._dispatchIdempotencyCache.keys().next().value
        this._dispatchIdempotencyCache.delete(oldest)
      }
    }

    return { status: 200, json: response }
  }

  /**
   * 非阻塞旁路监听：AI 回合完成时异步询问命中工作区的所有启用插件是否返回展示栏与推送提醒。
   * 无论外挂在线、超时还是报错，绝不影响 PocketAgents 主服务运行。
   */
  async handleTaskCompleted({ hostId = '', hostName = '', task = null, approvals = [] } = {}) {
    try {
      if (!task?.id) return
      const ctx = this._findTaskContext(hostId, task.id)
      const matchingPlugins = this._listMatchingEnabledPlugins({
        cwd: ctx.cwd || task.cwd || '',
        project: ctx.project || task.project || '',
      })
      if (matchingPlugins.length === 0) return

      await Promise.allSettled(
        matchingPlugins.map(async plugin => {
          const inflightKey = this._makePanelCacheKey(plugin.id, hostId, task.id)
          if (this._inFlightCompleted.has(inflightKey)) return
          this._inFlightCompleted.add(inflightKey)
          try {
            const llmConfig = await this._resolveLoopbackBrainLlmConfig(plugin)
            const triggerMeta = this._getTriggerMeta(plugin.id, hostId, task.id)
            const res = await this._fetchPluginJson(plugin, '/api/panel', {
              method: 'POST',
              timeoutMs: 60_000,
              body: {
                event: 'task_completed',
                pluginId: plugin.id,
                hostId,
                agentId: task.id,
                ...ctx,
                pendingApprovals: (approvals || []).map(a => ({
                  code: a.code,
                  title: a.promptTitle || a.title || a.toolName || '',
                  riskLevel: a.riskLevel || a.risk || 'L1',
                })),
                ...(triggerMeta ? { triggerMeta } : {}),
                ...(llmConfig ? { llmConfig } : {}),
              },
            })
            if (!res.ok) return
            const panel = sanitizePluginPanel(res.data?.panel ?? res.data)
            if (panel) {
              this._cachePanel(plugin.id, hostId, task.id, panel)
            }
            const notify = res.data?.notify || res.data?.panel?.notify
            if (notify && typeof notify === 'object' && this.hub?.broadcastWebPush) {
              const title = String(notify.title || panel?.title || `🔌 插件提醒 · ${task.title || hostName}`).slice(0, 120)
              const body = String(notify.body || panel?.body || '').slice(0, 240)
              if (title || body) {
                void this.hub.broadcastWebPush({
                  title,
                  body,
                  tag: `plugin-${plugin.id}-${task.id}`,
                  data: {
                    type: 'plugin_panel',
                    pluginId: plugin.id,
                    hostId,
                    hostName,
                    agentId: task.id,
                    url: `/?host=${encodeURIComponent(hostId)}&task=${encodeURIComponent(task.id)}`,
                  },
                })
              }
            }
          } finally {
            this._inFlightCompleted.delete(inflightKey)
          }
        }),
      )
    } catch {
      // 完全静默隔离，绝不抛错影响主服务
    }
  }
}
