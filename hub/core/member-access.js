import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { PAIRING_ALPHABET } from './constants.js'

export const SUPPORTED_MEMBER_HARNESSES = Object.freeze(['dsh', 'claude', 'codex', 'antigravity-ide', 'workbuddy'])
export const VALID_MEMBER_PERMISSION_MODES = new Set(['strict', 'sandbox_auto'])

export const MEMBER_ALLOWED_COMMANDS = new Set([
  'new_session',
  'prompt',
  'steer',
  'stop',
  'approve',
  'deny',
  'approval',
  'load_full_transcript',
  'rename_session',
  'delete_session',
  'pin_session',
  'list_files',
  'read_file',
])

const MEMBER_HARNESS_SET = new Set(SUPPORTED_MEMBER_HARNESSES)

export function generateMemberPassword() {
  const groups = []
  for (let g = 0; g < 3; g += 1) {
    let chunk = ''
    for (let i = 0; i < 4; i += 1) {
      chunk += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)]
    }
    groups.push(chunk)
  }
  return groups.join('-')
}

export function sanitizeMemberSlug(raw = '', fallbackId = '') {
  const ascii = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 32)
  const fallback = String(fallbackId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32)
  if (ascii && ascii.length >= 2) {
    const suffix = fallback ? fallback.slice(-4) : ''
    return suffix && !ascii.endsWith(suffix) ? `${ascii}-${suffix}`.slice(0, 40) : ascii
  }
  return fallback || `member-${randomBytes(3).toString('hex')}`
}

export function canonicalizeMemberHarness(raw = '') {
  const clean = String(raw ?? '').trim().toLowerCase()
  if (clean === 'claude-code' || clean === 'claudecode') return 'claude'
  if (clean === 'codex-cli') return 'codex'
  if (clean === 'deepseek-harness' || clean === 'dsh-acp') return 'dsh'
  if (clean === 'antigravity' || clean === 'antigravity-ide' || clean === 'agy' || clean === 'ide') return 'antigravity-ide'
  if (clean === 'workbuddy' || clean === 'codebuddy') return 'workbuddy'
  return clean
}

export function normalizeMemberHarnesses(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  const out = []
  const seen = new Set()
  for (const item of list) {
    const mapped = canonicalizeMemberHarness(item)
    if (!MEMBER_HARNESS_SET.has(mapped) || seen.has(mapped)) continue
    seen.add(mapped)
    out.push(mapped)
  }
  return out.length > 0 ? out : ['dsh']
}

function normalizeMemberScopePath(rawPath = '') {
  const s = String(rawPath ?? '').replace(/\\/g, '/').trim()
  if (!s) return ''
  const isAbs = s.startsWith('/')
  const parts = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') return null
    parts.push(seg)
  }
  return (isAbs ? '/' : '') + parts.join('/')
}

export function normalizeMemberPermissionMode(raw, fallback = 'sandbox_auto') {
  const clean = String(raw ?? '').trim().toLowerCase()
  if (VALID_MEMBER_PERMISSION_MODES.has(clean)) return clean
  if (clean === 'auto' || clean === 'sandbox' || clean === 'sandbox-auto' || clean === 'full' || clean === 'allow_all') return 'sandbox_auto'
  if (clean === 'strict' || clean === 'ask') return 'strict'
  return VALID_MEMBER_PERMISSION_MODES.has(fallback) ? fallback : 'sandbox_auto'
}

export function normalizeMemberHostIds(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  const seen = new Set()
  for (const item of list) {
    const clean = String(item ?? '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

function timingSafeTextEqual(aStr = '', bStr = '') {
  const a = Buffer.from(String(aStr ?? ''), 'utf8')
  const b = Buffer.from(String(bStr ?? ''), 'utf8')
  if (a.length === 0 || a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export const memberAccessMethods = {
  _disconnectMemberSseStreams(memberId = '', reason = 'member_revoked') {
    const cleanId = String(memberId ?? '').trim()
    if (!cleanId || !this.memberSseDisconnectors) return
    const set = this.memberSseDisconnectors.get(cleanId)
    if (!set || set.size === 0) return
    for (const disconnect of [...set]) {
      try {
        disconnect(reason)
      } catch {
        // ignore stream close error
      }
    }
  },

  registerMemberSseDisconnector(memberId = '', disconnectFn) {
    const cleanId = String(memberId ?? '').trim()
    if (!cleanId || typeof disconnectFn !== 'function') return () => {}
    if (!this.memberSseDisconnectors) this.memberSseDisconnectors = new Map()
    let set = this.memberSseDisconnectors.get(cleanId)
    if (!set) {
      set = new Set()
      this.memberSseDisconnectors.set(cleanId, set)
    }
    set.add(disconnectFn)
    return () => {
      set.delete(disconnectFn)
      if (set.size === 0) this.memberSseDisconnectors.delete(cleanId)
    }
  },

  getActiveMember(memberId = '') {
    const cleanId = String(memberId ?? '').trim()
    if (!cleanId || !this.members) return null
    const m = this.members.get(cleanId)
    if (!m || m.enabled === false || Number(m.archivedAt) > 0) return null
    return m
  },

  getMember(memberId = '') {
    const cleanId = String(memberId ?? '').trim()
    if (!cleanId || !this.members) return null
    return this.members.get(cleanId) || null
  },

  touchMemberLastSeen(member, now = this.now()) {
    if (!member) return false
    const prev = Number(member.lastSeen || 0)
    const bucketedNow = Math.floor(now / 60_000) * 60_000
    if (bucketedNow > prev) {
      member.lastSeen = bucketedNow
      return true
    }
    return false
  },

  verifyMemberPassword(candidatePassword = '') {
    const candidate = String(candidatePassword ?? '').trim()
    if (!candidate || !this.members || this.members.size === 0) return { ok: false }
    for (const member of this.members.values()) {
      if (!member?.accessPassword) continue
      if (timingSafeTextEqual(candidate, member.accessPassword)) {
        if (Number(member.archivedAt) > 0) {
          return { ok: false, disabled: true, archived: true, member }
        }
        if (member.enabled === false) {
          return { ok: false, disabled: true, member }
        }
        this.touchMemberLastSeen(member)
        return { ok: true, member }
      }
    }
    return { ok: false }
  },

  setSessionOwner(hostId = '', sessionId = '', memberId = '') {
    const cleanHost = String(hostId ?? '').trim()
    const cleanSess = String(sessionId ?? '').trim()
    if (!cleanHost || !cleanSess) return
    const key = `${cleanHost}:${cleanSess}`
    const cleanMember = String(memberId ?? '').trim()
    if (!this.sessionOwners) this.sessionOwners = new Map()
    if (!cleanMember) {
      this.sessionOwners.delete(key)
      return
    }
    this.sessionOwners.set(key, cleanMember)
    while (this.sessionOwners.size > 4000) {
      const oldest = this.sessionOwners.keys().next().value
      if (!oldest) break
      this.sessionOwners.delete(oldest)
    }
  },

  getSessionOwner(hostId = '', sessionId = '') {
    const cleanHost = String(hostId ?? '').trim()
    const cleanSess = String(sessionId ?? '').trim()
    if (!cleanHost || !cleanSess) return ''
    const direct = this.sessionOwners?.get(`${cleanHost}:${cleanSess}`) || ''
    if (direct) return direct
    const host = this.hosts?.get(cleanHost)
    const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
    const matched = tasks.find(t => t && String(t.id || '') === cleanSess)
    if (matched?.ownerMemberId) return String(matched.ownerMemberId).trim()
    return ''
  },

  findSessionOwnerAcrossHosts(sessionId = '', allowedHostIds = null) {
    const cleanSess = String(sessionId ?? '').trim()
    if (!cleanSess) return { hostId: '', ownerMemberId: '' }
    const allowSet = Array.isArray(allowedHostIds) ? new Set(allowedHostIds) : null
    for (const host of this.hosts.values()) {
      if (allowSet && !allowSet.has(host.hostId)) continue
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      const matched = tasks.find(t => t && String(t.id || '') === cleanSess)
      if (matched) {
        const owner = String(matched.ownerMemberId || this.sessionOwners?.get(`${host.hostId}:${cleanSess}`) || '').trim()
        return { hostId: host.hostId, ownerMemberId: owner }
      }
    }
    if (this.sessionOwners) {
      for (const [k, owner] of this.sessionOwners.entries()) {
        const sepIdx = k.indexOf(':')
        if (sepIdx <= 0) continue
        const hId = k.slice(0, sepIdx)
        const sId = k.slice(sepIdx + 1)
        if (sId === cleanSess && (!allowSet || allowSet.has(hId))) {
          return { hostId: hId, ownerMemberId: owner }
        }
      }
    }
    return { hostId: '', ownerMemberId: '' }
  },

  isTaskOwnedByAnyMember(hostId = '', task = null) {
    if (!task) return false
    if (task.ownerMemberId && String(task.ownerMemberId).trim()) return true
    if (task.id && hostId && this.sessionOwners?.get(`${hostId}:${task.id}`)) return true
    return false
  },

  isTaskOwnedByMember(hostId = '', task = null, memberId = '') {
    const cleanMember = String(memberId ?? '').trim()
    if (!cleanMember || !task) return false
    const owner = String(task.ownerMemberId || (task.id && hostId ? this.sessionOwners?.get(`${hostId}:${task.id}`) : '') || '').trim()
    return owner === cleanMember
  },

  isSessionOwnedByMember(hostId = '', sessionId = '', memberId = '') {
    const cleanMember = String(memberId ?? '').trim()
    if (!cleanMember || !hostId || !sessionId) return false
    return this.getSessionOwner(hostId, sessionId) === cleanMember
  },

  isSessionOwnedByAnyMember(hostId = '', sessionId = '') {
    const cleanSess = String(sessionId ?? '').trim()
    if (!cleanSess) return false
    if (hostId) {
      return Boolean(this.getSessionOwner(hostId, cleanSess))
    }
    return this.isSessionIdOwnedByAnyMember(cleanSess)
  },

  isSessionIdOwnedByAnyMember(sessionId = '') {
    const cleanSess = String(sessionId ?? '').trim()
    if (!cleanSess) return false
    if (cleanSess.startsWith('m_')) return true
    if (this.sessionOwners) {
      for (const [k, owner] of this.sessionOwners.entries()) {
        if (!owner) continue
        const sepIdx = k.indexOf(':')
        if (sepIdx > 0 && k.slice(sepIdx + 1) === cleanSess) return true
      }
    }
    for (const host of this.hosts?.values() || []) {
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      const matched = tasks.find(t => t && String(t.id || '') === cleanSess)
      if (matched && String(matched.ownerMemberId || '').trim()) return true
    }
    return false
  },

  isHostMemberIsolationReady(hostId = '') {
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost) return false
    const host = this.hosts?.get(cleanHost)
    return Boolean(host?.bridgeState?.supportsMemberIsolation === true)
  },

  canMemberAccessHost(member, hostId = '') {
    if (!member || member.enabled === false || Number(member.archivedAt) > 0) return false
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost) return false
    if (!Array.isArray(member.allowedHostIds) || !member.allowedHostIds.includes(cleanHost)) return false
    const host = this.hosts?.get(cleanHost)
    if (!host) return false
    if (host.trust?.status === 'revoked' || host.trust?.status === 'pending_approval') return false
    return true
  },

  getPublicMemberProfile(member) {
    if (!member) return null
    return {
      id: member.id,
      name: member.name,
      enabled: member.enabled !== false,
      allowedHostIds: [...(member.allowedHostIds || [])],
      allowedHarnesses: [...(member.allowedHarnesses || ['dsh'])],
      permissionMode: normalizeMemberPermissionMode(member.permissionMode),
      workspaceFolderName: member.workspaceFolderName || member.id,
      allowCustomWorkspace: false,
      createdAt: Number(member.createdAt) || 0,
      lastSeen: Number(member.lastSeen) || 0,
    }
  },

  _buildMemberAdminStatsMap() {
    const deviceByMember = new Map()
    for (const dev of this.trustedDevices?.values() || []) {
      if (dev?.scope === 'member' && dev.memberId) {
        const list = deviceByMember.get(dev.memberId) || []
        list.push({
          id: dev.id,
          name: dev.name,
          ip: dev.ip,
          approvedAt: dev.approvedAt,
          lastSeen: dev.lastSeen,
        })
        deviceByMember.set(dev.memberId, list)
      }
    }
    const statsByMember = new Map()
    const seenSessionsByMember = new Map()
    const addSessionStat = (owner, hostId, taskId, t = null) => {
      if (!owner) return
      let seen = seenSessionsByMember.get(owner)
      if (!seen) {
        seen = new Set()
        seenSessionsByMember.set(owner, seen)
      }
      const key = `${hostId}:${taskId}`
      if (seen.has(key)) return
      seen.add(key)
      const cur = statsByMember.get(owner) || {
        sessionCount: 0,
        runningCount: 0,
        approvalCount: 0,
        hostIds: new Set(),
        harnesses: new Set(),
        sampleTitles: [],
      }
      cur.sessionCount += 1
      if (hostId) cur.hostIds.add(hostId)
      if (t) {
        if (t.status === 'running') cur.runningCount += 1
        if (t.status === 'approval' || t.pendingApproval) cur.approvalCount += 1
        if (t.harness) cur.harnesses.add(String(t.harness))
        const title = String(t.title || '').trim()
        if (title && cur.sampleTitles.length < 3) cur.sampleTitles.push(title.slice(0, 48))
      }
      statsByMember.set(owner, cur)
    }
    for (const host of this.hosts?.values() || []) {
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      for (const t of tasks) {
        const owner = String(t?.ownerMemberId || (t?.id ? this.sessionOwners?.get(`${host.hostId}:${t.id}`) : '') || '').trim()
        if (!owner) continue
        addSessionStat(owner, host.hostId, t.id || '', t)
      }
    }
    for (const [sessKey, owner] of this.sessionOwners?.entries() || []) {
      const cleanOwner = String(owner || '').trim()
      if (!cleanOwner) continue
      const sep = sessKey.indexOf(':')
      if (sep <= 0) continue
      const hostId = sessKey.slice(0, sep)
      const taskId = sessKey.slice(sep + 1)
      if (!taskId) continue
      // Only count sessionOwners fallback when member is archived or orphaned (live tasks already counted above)
      const mem = this.members?.get(cleanOwner)
      if (!mem || Number(mem.archivedAt) > 0) {
        addSessionStat(cleanOwner, hostId, taskId, null)
      }
    }
    return { deviceByMember, statsByMember }
  },

  listMembersForAdmin({ includeArchived = false } = {}) {
    if (!this.members || this.members.size === 0) return []
    const { deviceByMember, statsByMember } = this._buildMemberAdminStatsMap()
    return [...this.members.values()]
      .filter(m => includeArchived || !(Number(m?.archivedAt) > 0))
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .map(m => {
        const devs = deviceByMember.get(m.id) || []
        const st = statsByMember.get(m.id) || { sessionCount: 0, runningCount: 0, approvalCount: 0 }
        return {
          id: m.id,
          name: m.name,
          enabled: m.enabled !== false && !(Number(m.archivedAt) > 0),
          archivedAt: Number(m.archivedAt) || 0,
          transferredToAdminAt: Number(m.transferredToAdminAt) || 0,
          accessPassword: Number(m.archivedAt) > 0 ? '' : m.accessPassword,
          passwordUpdatedAt: Number(m.passwordUpdatedAt) || Number(m.createdAt) || 0,
          allowedHostIds: [...(m.allowedHostIds || [])],
          allowedHarnesses: [...(m.allowedHarnesses || ['dsh'])],
          permissionMode: normalizeMemberPermissionMode(m.permissionMode),
          workspaceFolderName: m.workspaceFolderName || m.id,
          allowCustomWorkspace: false,
          createdAt: Number(m.createdAt) || 0,
          updatedAt: Number(m.updatedAt) || 0,
          lastSeen: Math.max(Number(m.lastSeen) || 0, ...devs.map(d => Number(d.lastSeen) || 0)),
          deviceCount: devs.length,
          devices: devs,
          sessionCount: st.sessionCount,
          runningCount: st.runningCount,
          approvalCount: st.approvalCount,
        }
      })
  },

  listArchivedMembersForAdmin() {
    if (!this.members || this.members.size === 0) return []
    const { statsByMember } = this._buildMemberAdminStatsMap()
    return [...this.members.values()]
      .filter(m => Number(m?.archivedAt) > 0)
      .sort((a, b) => (Number(b.archivedAt) || 0) - (Number(a.archivedAt) || 0))
      .map(m => {
        const st = statsByMember.get(m.id) || { sessionCount: 0, runningCount: 0, approvalCount: 0, sampleTitles: [] }
        return {
          id: m.id,
          name: m.name,
          enabled: false,
          archivedAt: Number(m.archivedAt) || 0,
          transferredToAdminAt: Number(m.transferredToAdminAt) || 0,
          allowedHostIds: [...(m.allowedHostIds || [])],
          allowedHarnesses: [...(m.allowedHarnesses || ['dsh'])],
          permissionMode: normalizeMemberPermissionMode(m.permissionMode),
          workspaceFolderName: m.workspaceFolderName || m.id,
          createdAt: Number(m.createdAt) || 0,
          updatedAt: Number(m.updatedAt) || 0,
          lastSeen: Number(m.lastSeen) || 0,
          sessionCount: st.sessionCount,
          sampleTitles: st.sampleTitles || [],
        }
      })
  },

  listOrphanMembersForAdmin() {
    const { statsByMember } = this._buildMemberAdminStatsMap()
    const orphans = []
    for (const [ownerId, st] of statsByMember.entries()) {
      if (!ownerId || this.members?.has(ownerId)) continue
      if (this.purgedMemberIds?.has(ownerId)) continue
      if (st.sessionCount <= 0) continue
      orphans.push({
        id: ownerId,
        isOrphan: true,
        name: `已删成员 (${ownerId.slice(0, 10)})`,
        sessionCount: st.sessionCount,
        allowedHostIds: [...(st.hostIds || [])],
        allowedHarnesses: [...(st.harnesses || [])],
        sampleTitles: st.sampleTitles || [],
      })
    }
    return orphans.sort((a, b) => b.sessionCount - a.sessionCount)
  },

  getAssignedMembersForHost(hostId = '') {
    const cleanHost = String(hostId ?? '').trim()
    if (!cleanHost || !this.members || this.members.size === 0) return []
    const out = []
    for (const m of this.members.values()) {
      if (!m || Number(m.archivedAt) > 0 || !Array.isArray(m.allowedHostIds) || !m.allowedHostIds.includes(cleanHost)) continue
      out.push({
        id: m.id,
        name: m.name,
        slug: m.workspaceFolderName || m.id,
        enabled: m.enabled !== false,
        allowedHarnesses: [...(m.allowedHarnesses || ['dsh'])],
        permissionMode: normalizeMemberPermissionMode(m.permissionMode),
      })
    }
    return out
  },

  createMember({
    name = '',
    allowedHostIds = [],
    allowedHarnesses = ['dsh'],
    permissionMode = 'sandbox_auto',
    password = '',
    workspaceFolderName = '',
    allowCustomWorkspace = false,
  } = {}) {
    const cleanName = String(name ?? '').trim().slice(0, 40)
    if (!cleanName) {
      return { ok: false, statusCode: 400, error: '请填写成员名称（例如：老婆、老爸）' }
    }
    const cleanHosts = normalizeMemberHostIds(allowedHostIds)
    if (cleanHosts.length === 0) {
      return { ok: false, statusCode: 400, error: '请至少勾选一台要共享的电脑' }
    }
    const customPassword = String(password ?? '').trim()
    if (customPassword && customPassword.length < 6) {
      return { ok: false, statusCode: 400, error: '成员访问密码长度不能少于 6 位' }
    }
    const accessPassword = customPassword || generateMemberPassword()
    // Ensure member password does not collide with master HUB_TOKEN or another member's password
    if (this.tokenSecret && timingSafeTextEqual(accessPassword, this.tokenSecret)) {
      return { ok: false, statusCode: 400, error: '成员密码不能与管理员主密码相同' }
    }
    for (const existing of this.members.values()) {
      if (existing?.accessPassword && timingSafeTextEqual(accessPassword, existing.accessPassword)) {
        return { ok: false, statusCode: 400, error: '该密码与其他成员重复，请换一个密码' }
      }
    }

    const now = this.now()
    const id = `mem_${randomBytes(6).toString('hex')}`
    const slug = sanitizeMemberSlug(workspaceFolderName || cleanName, id)
    const entry = {
      id,
      name: cleanName,
      enabled: true,
      archivedAt: 0,
      transferredToAdminAt: 0,
      accessPassword,
      passwordUpdatedAt: now,
      devicesRevokedAt: 0,
      allowedHostIds: cleanHosts,
      allowedHarnesses: normalizeMemberHarnesses(allowedHarnesses),
      permissionMode: normalizeMemberPermissionMode(permissionMode),
      workspaceFolderName: slug,
      allowCustomWorkspace: false,
      createdAt: now,
      updatedAt: now,
      lastSeen: 0,
    }
    this.members.set(id, entry)
    const pairing = this.createPairingCode({
      hostId: cleanHosts[0] || '',
      ttlMs: 30 * 60_000,
      memberId: id,
    })
    void this.persist()
    for (const hId of cleanHosts) {
      if (this.hosts.has(hId)) this.emitHostCommand(hId, (this.hosts.get(hId)?.commands || []).length)
    }
    this.emitStateChange('member_created')
    return {
      ok: true,
      member: this.listMembersForAdmin().find(m => m.id === id) || entry,
      pairing,
    }
  },

  updateMember(memberId = '', patch = {}) {
    const cleanId = String(memberId ?? '').trim()
    const existing = this.members?.get(cleanId)
    if (!existing) {
      return { ok: false, statusCode: 404, error: '未找到指定成员' }
    }
    if (Number(existing.archivedAt) > 0) {
      return { ok: false, statusCode: 400, error: '该成员已移除归档，请先恢复成员后再修改配置' }
    }
    const now = this.now()
    const prevHosts = new Set(existing.allowedHostIds || [])
    if (patch.name !== undefined) {
      const cleanName = String(patch.name ?? '').trim().slice(0, 40)
      if (!cleanName) return { ok: false, statusCode: 400, error: '成员名称不能为空' }
      existing.name = cleanName
    }
    if (patch.allowedHostIds !== undefined) {
      const nextHosts = normalizeMemberHostIds(patch.allowedHostIds)
      if (nextHosts.length === 0) {
        return { ok: false, statusCode: 400, error: '请至少保留一台共享电脑' }
      }
      existing.allowedHostIds = nextHosts
    }
    if (patch.allowedHarnesses !== undefined) {
      existing.allowedHarnesses = normalizeMemberHarnesses(patch.allowedHarnesses)
    }
    if (patch.permissionMode !== undefined) {
      existing.permissionMode = normalizeMemberPermissionMode(patch.permissionMode, existing.permissionMode)
    }
    existing.allowCustomWorkspace = false
    let justDisabled = false
    if (patch.enabled !== undefined) {
      const nextEnabled = Boolean(patch.enabled)
      if (existing.enabled !== false && !nextEnabled) {
        justDisabled = true
      }
      existing.enabled = nextEnabled
    }
    existing.updatedAt = now

    if (justDisabled) {
      this._prunePendingMemberCommands(cleanId)
      this._disconnectMemberSseStreams(cleanId, 'member_disabled')
    } else if (patch.allowedHostIds !== undefined) {
      const nextHostSet = new Set(existing.allowedHostIds || [])
      const removedHosts = [...prevHosts].filter(hId => !nextHostSet.has(hId))
      if (removedHosts.length > 0) {
        this._prunePendingMemberCommands(cleanId, { onlyHostIds: removedHosts })
      }
    }
    const touchedHosts = new Set([...prevHosts, ...(existing.allowedHostIds || [])])
    for (const hId of touchedHosts) {
      if (this.hosts.has(hId)) this.emitHostCommand(hId, (this.hosts.get(hId)?.commands || []).length)
    }
    void this.persist()
    this.emitStateChange('member_updated')
    return {
      ok: true,
      member: this.listMembersForAdmin().find(m => m.id === cleanId) || existing,
    }
  },

  rotateMemberPassword(memberId = '', { password = '', revokeDevices = true } = {}) {
    const cleanId = String(memberId ?? '').trim()
    const existing = this.members?.get(cleanId)
    if (!existing) {
      return { ok: false, statusCode: 404, error: '未找到指定成员' }
    }
    if (Number(existing.archivedAt) > 0) {
      return { ok: false, statusCode: 400, error: '该成员已移除归档，请先恢复成员后再更换密码' }
    }
    const customPassword = String(password ?? '').trim()
    if (customPassword && customPassword.length < 6) {
      return { ok: false, statusCode: 400, error: '成员密码长度不能少于 6 位' }
    }
    const nextPassword = customPassword || generateMemberPassword()
    if (this.tokenSecret && timingSafeTextEqual(nextPassword, this.tokenSecret)) {
      return { ok: false, statusCode: 400, error: '成员密码不能与管理员主密码相同' }
    }
    for (const other of this.members.values()) {
      if (other.id !== cleanId && other.accessPassword && timingSafeTextEqual(nextPassword, other.accessPassword)) {
        return { ok: false, statusCode: 400, error: '该密码与其他成员重复，请换一个密码' }
      }
    }
    const now = this.now()
    existing.accessPassword = nextPassword
    existing.passwordUpdatedAt = now
    existing.updatedAt = now

    let revokedCount = 0
    if (revokeDevices !== false) {
      revokedCount = this.revokeMemberDevices(cleanId, { skipPersist: true }).revokedCount
    }
    void this.persist()
    this.emitStateChange('member_password_rotated')
    return {
      ok: true,
      accessPassword: nextPassword,
      revokedCount,
      member: this.listMembersForAdmin().find(m => m.id === cleanId) || existing,
    }
  },

  revokeMemberDevices(memberId = '', { skipPersist = false } = {}) {
    const cleanId = String(memberId ?? '').trim()
    const member = this.members?.get(cleanId)
    if (member) {
      member.devicesRevokedAt = this.now()
    }
    let revokedCount = 0
    for (const [devId, dev] of this.trustedDevices?.entries() || []) {
      if (dev?.scope === 'member' && dev.memberId === cleanId) {
        this.trustedDevices.delete(devId)
        revokedCount += 1
      }
    }
    for (const [code, entry] of this.pairingCodes?.entries() || []) {
      if (entry?.memberId === cleanId) {
        this.pairingCodes.delete(code)
      }
    }
    this._disconnectMemberSseStreams(cleanId, 'member_devices_revoked')
    if (!skipPersist) {
      void this.persist()
      this.emitStateChange('member_devices_revoked')
    }
    return { ok: true, memberId: cleanId, revokedCount }
  },

  _prunePendingMemberCommands(cleanId, { onlyHostIds = null } = {}) {
    const hostFilter = Array.isArray(onlyHostIds) && onlyHostIds.length > 0 ? new Set(onlyHostIds) : null
    let prunedCount = 0
    for (const host of this.hosts?.values() || []) {
      if (hostFilter && !hostFilter.has(host.hostId)) continue
      if (Array.isArray(host.commands) && host.commands.length > 0) {
        const before = host.commands.length
        host.commands = host.commands.filter(c => !c || String(c.ownerMemberId || '').trim() !== cleanId)
        prunedCount += before - host.commands.length
      }
    }
    for (const [key, entry] of [...(this.approvalLedger?.entries() || [])]) {
      if (String(entry?.ownerMemberId || '').trim() !== cleanId) continue
      if (hostFilter && !hostFilter.has(entry.hostId)) continue
      this.approvalLedger.delete(key)
    }
    return prunedCount
  },

  _cleanupMemberPins(cleanId) {
    const deletedSessionIds = new Set()
    for (const [sessKey, owner] of this.sessionOwners?.entries() || []) {
      if (owner === cleanId) {
        const dblIdx = sessKey.indexOf('::')
        const sglIdx = sessKey.indexOf(':')
        const rawSid = dblIdx >= 0
          ? sessKey.slice(dblIdx + 2)
          : sglIdx >= 0
            ? sessKey.slice(sglIdx + 1)
            : sessKey
        if (rawSid) deletedSessionIds.add(rawSid)
      }
    }
    for (const host of this.hosts?.values() || []) {
      for (const t of host?.bridgeState?.tasks || []) {
        if (t?.id && String(t.ownerMemberId || '').trim() === cleanId) {
          deletedSessionIds.add(String(t.id))
        }
      }
    }
    const memPrefix = `m_${cleanId}__`
    for (const sid of [...(this.sessionPinState?.keys() || [])]) {
      if (deletedSessionIds.has(sid) || String(sid).startsWith(memPrefix)) {
        this.sessionPinState.delete(sid)
      }
    }
    for (const sid of [...(this.lastObservedHarnessPin?.keys() || [])]) {
      if (deletedSessionIds.has(sid) || String(sid).startsWith(memPrefix)) {
        this.lastObservedHarnessPin.delete(sid)
      }
    }
    return deletedSessionIds
  },

  _collectAffectedHostIdsForMember(cleanId, existing = null) {
    const ids = new Set(existing?.allowedHostIds || [])
    for (const host of this.hosts?.values() || []) {
      const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
      if (tasks.some(t => t && String(t.ownerMemberId || '').trim() === cleanId)) {
        ids.add(host.hostId)
      }
    }
    for (const [sessKey, owner] of this.sessionOwners?.entries() || []) {
      if (owner === cleanId) {
        const sep = sessKey.indexOf(':')
        if (sep > 0) ids.add(sessKey.slice(0, sep))
      }
    }
    return [...ids].filter(hId => this.hosts?.has(hId))
  },

  deleteMember(memberId = '', { permanent = false, deleteWorkspaceFiles = false } = {}) {
    const cleanId = String(memberId ?? '').trim()
    if (permanent) {
      return this.purgeMember(cleanId, { deleteWorkspaceFiles })
    }
    const existing = this.members?.get(cleanId)
    if (!existing) {
      return { ok: false, statusCode: 404, error: '未找到指定成员' }
    }
    if (Number(existing.archivedAt) > 0) {
      return {
        ok: true,
        archived: true,
        deletedId: cleanId,
        member: this.listArchivedMembersForAdmin().find(m => m.id === cleanId) || existing,
      }
    }
    const now = this.now()
    const affectedHosts = this._collectAffectedHostIdsForMember(cleanId, existing)
    existing.enabled = false
    existing.archivedAt = now
    existing.updatedAt = now
    this.revokeMemberDevices(cleanId, { skipPersist: true })
    this._prunePendingMemberCommands(cleanId)
    // Remove push subscriptions belonging to this member
    for (const [ep, sub] of this.pushSubscriptions?.entries() || []) {
      if (sub?.ownerMemberId === cleanId) this.pushSubscriptions.delete(ep)
    }
    for (const [tok, dev] of this.apnsDevices?.entries() || []) {
      if (dev?.ownerMemberId === cleanId) this.apnsDevices.delete(tok)
    }
    // Clear pin states immediately while preserving sessionOwners so historical chats stay safely isolated & restorable
    this._cleanupMemberPins(cleanId)
    for (const hId of affectedHosts) {
      if (this.hosts.has(hId)) this.emitHostCommand(hId, (this.hosts.get(hId)?.commands || []).length)
    }
    void this.persist()
    this.emitStateChange('member_archived')
    return {
      ok: true,
      archived: true,
      deletedId: cleanId,
      member: this.listArchivedMembersForAdmin().find(m => m.id === cleanId) || existing,
    }
  },

  restoreMember(memberId = '') {
    const cleanId = String(memberId ?? '').trim()
    const existing = this.members?.get(cleanId)
    if (!existing) {
      return { ok: false, statusCode: 404, error: '未找到指定成员' }
    }
    if (!(Number(existing.archivedAt) > 0)) {
      return {
        ok: true,
        restored: false,
        member: this.listMembersForAdmin().find(m => m.id === cleanId) || existing,
      }
    }
    const now = this.now()
    existing.archivedAt = 0
    existing.transferredToAdminAt = 0
    existing.enabled = true
    existing.updatedAt = now
    const affectedHosts = this._collectAffectedHostIdsForMember(cleanId, existing)
    for (const hId of affectedHosts) {
      const host = this.hosts.get(hId)
      if (!host) continue
      if (Array.isArray(host.pendingTransferMemberIds)) {
        host.pendingTransferMemberIds = host.pendingTransferMemberIds.filter(id => id !== cleanId)
      }
      if (Array.isArray(host.commands)) {
        host.commands = host.commands.filter(c => !(c?.type === 'member_transfer_to_admin' && c.memberId === cleanId))
      }
      this.emitHostCommand(hId, (host.commands || []).length)
    }
    void this.persist()
    this.emitStateChange('member_restored')
    return {
      ok: true,
      restored: true,
      member: this.listMembersForAdmin().find(m => m.id === cleanId) || existing,
    }
  },

  transferMemberSessionsToAdmin(memberId = '') {
    const cleanId = String(memberId ?? '').trim()
    if (!/^mem_[a-f0-9]{6,32}$/i.test(cleanId)) {
      return { ok: false, statusCode: 400, error: '无效的成员 ID' }
    }
    const existing = this.members?.get(cleanId) || null
    if (existing && !(Number(existing.archivedAt) > 0)) {
      return { ok: false, statusCode: 400, error: '请先移除该成员进入归档，再将历史对话移交给管理员' }
    }
    const affectedHosts = this._collectAffectedHostIdsForMember(cleanId, existing)
    this._prunePendingMemberCommands(cleanId)
    let transferredCount = 0
    let pendingCliTransferCount = 0
    const cliPrefix = `m_${cleanId}__`
    for (const [sessKey, owner] of [...(this.sessionOwners?.entries() || [])]) {
      if (owner === cleanId) {
        this.sessionOwners.delete(sessKey)
        transferredCount += 1
      }
    }
    for (const host of this.hosts?.values() || []) {
      let hostMutated = false
      if (Array.isArray(host?.bridgeState?.tasks)) {
        const nextTasks = []
        for (const t of host.bridgeState.tasks) {
          if (t && String(t.ownerMemberId || '').trim() === cleanId) {
            hostMutated = true
            // Prefixed CLI sessions (`m_<memberId>__*`) cannot be operated under Admin until the host
            // moves them into Admin's home and reports their real unprefixed IDs.
            if (String(t.id || '').startsWith(cliPrefix)) {
              pendingCliTransferCount += 1
              continue
            }
            delete t.ownerMemberId
            delete t.memberWorkspaceRoot
            if (existing?.name) t.transferredFromMemberName = existing.name
            transferredCount += 1
          }
          nextTasks.push(t)
        }
        host.bridgeState.tasks = nextTasks
      }
      if (Array.isArray(host?.bridgeState?.approvals)) {
        const nextApprovals = []
        for (const a of host.bridgeState.approvals) {
          if (a && String(a.ownerMemberId || '').trim() === cleanId) {
            hostMutated = true
            if (String(a.agentId || '').startsWith(cliPrefix)) continue
            delete a.ownerMemberId
          }
          nextApprovals.push(a)
        }
        host.bridgeState.approvals = nextApprovals
      }
      if (hostMutated) {
        host._lastBridgeStateSig = ''
      }
    }
    for (const entry of this.approvalLedger?.values() || []) {
      if (entry && String(entry.ownerMemberId || '').trim() === cleanId) {
        if (!String(entry.agentId || '').startsWith(cliPrefix)) {
          delete entry.ownerMemberId
        }
      }
    }
    const now = this.now()
    if (existing) {
      existing.transferredToAdminAt = now
      existing.updatedAt = now
    }
    const queuedHostIds = []
    for (const hId of affectedHosts) {
      const host = this.hosts.get(hId)
      if (host) {
        host._lastBridgeStateSig = ''
        const set = new Set(Array.isArray(host.pendingTransferMemberIds) ? host.pendingTransferMemberIds : [])
        set.add(cleanId)
        host.pendingTransferMemberIds = [...set]
      }
      const q = this.queueCommand?.(hId, {
        type: 'member_transfer_to_admin',
        memberId: cleanId,
        memberSlug: existing?.workspaceFolderName || cleanId,
        memberName: existing?.name || '',
      })
      if (q?.ok) queuedHostIds.push(hId)
    }
    void this.persist()
    this.emitStateChange('member_sessions_transferred')
    return {
      ok: true,
      transferred: true,
      memberId: cleanId,
      transferredCount,
      pendingCliTransferCount,
      queuedHostIds,
    }
  },

  purgeMember(memberId = '', { deleteWorkspaceFiles = false } = {}) {
    const cleanId = String(memberId ?? '').trim()
    if (!/^mem_[a-f0-9]{6,32}$/i.test(cleanId)) {
      return { ok: false, statusCode: 400, error: '无效的成员 ID' }
    }
    const existing = this.members?.get(cleanId) || null
    const affectedHosts = this._collectAffectedHostIdsForMember(cleanId, existing)
    let hasOrphanSessionOwners = false
    for (const owner of this.sessionOwners?.values() || []) {
      if (owner === cleanId) {
        hasOrphanSessionOwners = true
        break
      }
    }
    if (!existing && affectedHosts.length === 0 && !hasOrphanSessionOwners) {
      return { ok: false, statusCode: 404, error: '未找到指定成员或遗留记录' }
    }
    const slug = existing?.workspaceFolderName || ''
    if (existing) {
      this.members.delete(cleanId)
    }
    if (!this.purgedMemberIds) this.purgedMemberIds = new Set()
    this.purgedMemberIds.add(cleanId)
    while (this.purgedMemberIds.size > 200) {
      const oldest = this.purgedMemberIds.values().next().value
      if (!oldest) break
      this.purgedMemberIds.delete(oldest)
    }
    this.revokeMemberDevices(cleanId, { skipPersist: true })
    this._prunePendingMemberCommands(cleanId)
    for (const [ep, sub] of this.pushSubscriptions?.entries() || []) {
      if (sub?.ownerMemberId === cleanId) this.pushSubscriptions.delete(ep)
    }
    for (const [tok, dev] of this.apnsDevices?.entries() || []) {
      if (dev?.ownerMemberId === cleanId) this.apnsDevices.delete(tok)
    }
    this._cleanupMemberPins(cleanId)
    for (const [sessKey, owner] of [...(this.sessionOwners?.entries() || [])]) {
      if (owner === cleanId) this.sessionOwners.delete(sessKey)
    }
    for (const host of this.hosts?.values() || []) {
      let hostMutated = false
      if (Array.isArray(host?.bridgeState?.tasks)) {
        const before = host.bridgeState.tasks.length
        host.bridgeState.tasks = host.bridgeState.tasks.filter(
          t => !t || String(t.ownerMemberId || '').trim() !== cleanId,
        )
        if (host.bridgeState.tasks.length !== before) hostMutated = true
      }
      if (Array.isArray(host?.bridgeState?.approvals)) {
        const before = host.bridgeState.approvals.length
        host.bridgeState.approvals = host.bridgeState.approvals.filter(
          a => !a || String(a.ownerMemberId || '').trim() !== cleanId,
        )
        if (host.bridgeState.approvals.length !== before) hostMutated = true
      }
      if (hostMutated) host._lastBridgeStateSig = ''
    }
    const queuedHostIds = []
    for (const hId of affectedHosts) {
      const host = this.hosts.get(hId)
      if (host) host._lastBridgeStateSig = ''
      const q = this.queueCommand?.(hId, {
        type: 'member_purge',
        memberId: cleanId,
        memberSlug: slug,
        deleteWorkspaceFiles: Boolean(deleteWorkspaceFiles && slug),
      })
      if (q?.ok) queuedHostIds.push(hId)
    }
    void this.persist()
    this.emitStateChange('member_purged')
    return {
      ok: true,
      purged: true,
      deletedId: cleanId,
      deleteWorkspaceFiles: Boolean(deleteWorkspaceFiles && slug),
      queuedHostIds,
    }
  },

  createMemberPairingCode(memberId = '', { hostId = '', ttlMs = 30 * 60_000 } = {}) {
    const member = this.getActiveMember(memberId)
    if (!member) {
      return { ok: false, statusCode: 404, error: '该成员不存在或已暂停使用' }
    }
    const safeTtl = Math.max(60_000, Math.min(24 * 60 * 60_000, Number(ttlMs) || 30 * 60_000))
    const targetHostId =
      hostId && member.allowedHostIds.includes(hostId) ? hostId : (member.allowedHostIds[0] || '')
    const pairing = this.createPairingCode({
      hostId: targetHostId,
      ttlMs: safeTtl,
      memberId: member.id,
    })
    return {
      ok: true,
      memberId: member.id,
      memberName: member.name,
      pairing,
      code: pairing.code,
      expiresAt: pairing.expiresAt,
    }
  },

  _getMemberTicketRev(member) {
    if (!member) return '0:0'
    return `${Number(member.passwordUpdatedAt) || 0}:${Number(member.devicesRevokedAt) || 0}`
  },

  issueMemberMediaTicket(memberId = '', now = this.now()) {
    const cleanId = String(memberId ?? '').trim()
    const member = this.getActiveMember(cleanId)
    if (!member) return ''
    const bucketMs = 15 * 60_000
    const exp = Math.ceil((now + 45 * 60_000) / bucketMs) * bucketMs
    const memB64 = Buffer.from(cleanId, 'utf8').toString('base64url')
    const payload = `mt3.${exp}.${memB64}`
    const rev = this._getMemberTicketRev(member)
    const sig = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`${payload}.${rev}`)
      .digest('base64url')
    return `${payload}.${sig}`
  },

  /**
   * Issue a host + directory-prefix + member-bound short-lived read-only media ticket (`mt4`)
   * specifically for member sandboxed HTML previews so relative CSS/JS/images load safely
   * without ever upgrading to an admin ticket or escaping the previewed directory.
   */
  issueScopedMemberMediaTicket({ memberId = '', hostId = '', pathPrefix = '', ttlMs = 15 * 60_000, now = this.now() } = {}) {
    const cleanMember = String(memberId ?? '').trim()
    const cleanHost = String(hostId ?? '').trim()
    const member = this.getActiveMember(cleanMember)
    if (!member || !cleanHost || !this.canMemberAccessHost(member, cleanHost)) return ''
    const normPrefix = normalizeMemberScopePath(pathPrefix)
    if (normPrefix === null) return ''
    const safeTtl = Math.max(60_000, Math.min(30 * 60_000, Number(ttlMs) || 15 * 60_000))
    const exp = Math.floor(now + safeTtl)
    const memB64 = Buffer.from(cleanMember, 'utf8').toString('base64url')
    const hostB64 = Buffer.from(cleanHost, 'utf8').toString('base64url')
    const prefixB64 = Buffer.from(normPrefix, 'utf8').toString('base64url')
    const payload = `mt4.${exp}.${memB64}.${hostB64}.${prefixB64}`
    const rev = this._getMemberTicketRev(member)
    const sig = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`${payload}.${rev}`)
      .digest('base64url')
    return `${payload}.${sig}`
  },

  resolveMemberFromMediaTicket(ticket = '', now = this.now(), scope = null) {
    const raw = String(ticket ?? '').trim()
    if (raw.startsWith('mt4.')) {
      const parts = raw.split('.')
      if (parts.length !== 6) return null
      const exp = Number(parts[1])
      const memB64 = parts[2]
      const hostB64 = parts[3]
      const prefixB64 = parts[4]
      const sig = parts[5]
      if (!Number.isFinite(exp) || exp <= now || exp - now > 60 * 60_000 || !memB64 || !hostB64 || !sig) {
        return null
      }
      let memberId = ''
      let ticketHost = ''
      let ticketPrefix = ''
      try {
        memberId = Buffer.from(memB64, 'base64url').toString('utf8')
        ticketHost = Buffer.from(hostB64, 'base64url').toString('utf8')
        ticketPrefix = prefixB64 ? Buffer.from(prefixB64, 'base64url').toString('utf8') : ''
      } catch {
        return null
      }
      const member = this.getActiveMember(memberId)
      if (!member || !ticketHost || !this.canMemberAccessHost(member, ticketHost)) return null
      const payload = `mt4.${parts[1]}.${memB64}.${hostB64}.${prefixB64}`
      const rev = this._getMemberTicketRev(member)
      const expected = createHmac('sha256', this.getPrimaryMediaTicketKey())
        .update(`${payload}.${rev}`)
        .digest('base64url')
      const a = Buffer.from(sig, 'utf8')
      const b = Buffer.from(expected, 'utf8')
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null
      // Scoped mt4 tickets ALWAYS require matching hostId + path within pathPrefix
      const reqHost = String(scope?.hostId ?? '').trim()
      if (!reqHost || reqHost !== ticketHost) return null
      const normReqPath = normalizeMemberScopePath(scope?.path ?? '')
      if (normReqPath === null || !normReqPath) return null
      if (!ticketPrefix) {
        if (normReqPath.startsWith('/')) return null
      } else if (ticketPrefix === '/') {
        if (!normReqPath.startsWith('/')) return null
      } else if (normReqPath !== ticketPrefix && !normReqPath.startsWith(`${ticketPrefix}/`)) {
        return null
      }
      return member
    }
    if (!raw.startsWith('mt3.')) return null
    const parts = raw.split('.')
    if (parts.length !== 4) return null
    const exp = Number(parts[1])
    const memB64 = parts[2]
    const sig = parts[3]
    if (!Number.isFinite(exp) || exp <= now || exp - now > 4 * 60 * 60_000 || !memB64 || !sig) {
      return null
    }
    let memberId = ''
    try {
      memberId = Buffer.from(memB64, 'base64url').toString('utf8')
    } catch {
      return null
    }
    const member = this.getActiveMember(memberId)
    if (!member) return null
    const payload = `mt3.${parts[1]}.${memB64}`
    const rev = this._getMemberTicketRev(member)
    const expected = createHmac('sha256', this.getPrimaryMediaTicketKey())
      .update(`${payload}.${rev}`)
      .digest('base64url')
    const a = Buffer.from(sig, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    if (scope?.hostId && !this.canMemberAccessHost(member, scope.hostId)) {
      return null
    }
    return member
  },

  canMemberUseCommand(member, hostId = '', rawPayload = {}) {
    if (!member || member.enabled === false) {
      return { ok: false, statusCode: 403, code: 'MEMBER_DISABLED', error: '该共享访问权限已暂停' }
    }
    const cleanHost = String(hostId ?? '').trim()
    if (!this.canMemberAccessHost(member, cleanHost)) {
      return { ok: false, statusCode: 403, code: 'MEMBER_HOST_FORBIDDEN', error: '无权访问该电脑' }
    }
    if (!this.isHostMemberIsolationReady(cleanHost)) {
      return {
        ok: false,
        statusCode: 409,
        code: 'HOST_ISOLATION_UNSUPPORTED',
        error: '该电脑端 PocketAgents 版本尚未启用成员隔离，请先升级并重启电脑端后再试',
      }
    }
    const payload = rawPayload && typeof rawPayload === 'object' ? { ...rawPayload } : {}
    // Never allow client-supplied raw command id to collide across tenants in queueCommand deduplication
    const rawExplicitId = String(payload.id ?? '').trim()
    delete payload.id
    const scopedCmdId = rawExplicitId
      ? `mcmd_${member.id}_${rawExplicitId.replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64)}`
      : ''
    const baseScopedFields = {
      ...(scopedCmdId ? { id: scopedCmdId } : {}),
      ownerMemberId: member.id,
      memberSlug: member.workspaceFolderName || member.id,
      memberPermissionMode: normalizeMemberPermissionMode(member.permissionMode),
    }

    const cmdType = String(payload.type ?? '').trim()
    if (!MEMBER_ALLOWED_COMMANDS.has(cmdType)) {
      return { ok: false, statusCode: 403, code: 'MEMBER_COMMAND_FORBIDDEN', error: '该操作仅限管理员执行' }
    }
    const allowedHarnesses = normalizeMemberHarnesses(member.allowedHarnesses)
    if (cmdType === 'new_session') {
      const reqHarness = String(payload.harness || allowedHarnesses[0] || 'dsh').trim().toLowerCase()
      const normHarness = canonicalizeMemberHarness(reqHarness)
      if (!allowedHarnesses.includes(normHarness)) {
        return {
          ok: false,
          statusCode: 403,
          code: 'MEMBER_HARNESS_FORBIDDEN',
          error: `管理员未开放该 AI 工具（当前允许：${allowedHarnesses.join(', ')}）`,
        }
      }
      return {
        ok: true,
        sanitizedPayload: {
          ...payload,
          harness: normHarness,
          cwd: '',
          createDir: false,
          ...baseScopedFields,
        },
      }
    }

    // Session-targeted commands: verify ownership strictly!
    if (
      cmdType === 'prompt' ||
      cmdType === 'steer' ||
      cmdType === 'stop' ||
      cmdType === 'load_full_transcript' ||
      cmdType === 'rename_session' ||
      cmdType === 'delete_session' ||
      cmdType === 'pin_session'
    ) {
      const targetAgentId = String(payload.agentId ?? '').trim()
      if (!targetAgentId || !this.isSessionOwnedByMember(cleanHost, targetAgentId, member.id)) {
        return {
          ok: false,
          statusCode: 403,
          code: 'MEMBER_SESSION_FORBIDDEN',
          error: '无权操作该对话会话',
        }
      }
      // Enforce allowedHarnesses even on existing sessions for prompt/steer when admin removes a harness
      // (inferring harness from ID prefix when host is offline or session aged out of bridgeState.tasks)
      if (cmdType === 'prompt' || cmdType === 'steer') {
        const host = this.hosts?.get(cleanHost)
        const tasks = Array.isArray(host?.bridgeState?.tasks) ? host.bridgeState.tasks : []
        const task = tasks.find(t => t && String(t.id || '') === targetAgentId)
        let inferredHarness = task?.harness ? canonicalizeMemberHarness(task.harness) : ''
        if (!inferredHarness) {
          const strippedId = targetAgentId.replace(/^m_[^_]+__/, '')
          if (strippedId.startsWith('agy-ide:')) inferredHarness = 'antigravity-ide'
          else if (strippedId.startsWith('workbuddy:')) inferredHarness = 'workbuddy'
          else if (strippedId.startsWith('codex:')) inferredHarness = 'codex'
          else if (strippedId.startsWith('claude:')) inferredHarness = 'claude'
        }
        if (inferredHarness && !allowedHarnesses.includes(inferredHarness)) {
          return {
            ok: false,
            statusCode: 403,
            code: 'MEMBER_HARNESS_FORBIDDEN',
            error: `管理员已关闭该 AI 工具（当前允许：${allowedHarnesses.join(', ')}）`,
          }
        }
      }
      return {
        ok: true,
        sanitizedPayload: {
          ...payload,
          cwd: '',
          ...baseScopedFields,
        },
      }
    }

    if (cmdType === 'approve' || cmdType === 'deny' || cmdType === 'approval') {
      const host = this.hosts?.get(cleanHost)
      const approvals = Array.isArray(host?.bridgeState?.approvals) ? host.bridgeState.approvals : []
      const cleanCode = String(payload.code ?? '').trim().toUpperCase()
      let targetAgentId = String(payload.agentId ?? '').trim()
      const liveMatch = cleanCode
        ? approvals.find(a => String(a?.code || '').trim().toUpperCase() === cleanCode)
        : targetAgentId
          ? approvals.find(a => String(a?.agentId || '') === targetAgentId)
          : null
      if (!liveMatch) {
        return {
          ok: false,
          statusCode: 404,
          code: 'MEMBER_APPROVAL_NOT_FOUND',
          error: '未找到对应的待审批请求',
        }
      }
      const liveOwner = String(liveMatch.ownerMemberId || '').trim()
      if (liveMatch.agentId) targetAgentId = String(liveMatch.agentId)
      const ownerMatches =
        (liveOwner && liveOwner === member.id) ||
        (!liveOwner && targetAgentId && this.isSessionOwnedByMember(cleanHost, targetAgentId, member.id))
      if (!ownerMatches) {
        return {
          ok: false,
          statusCode: 403,
          code: 'MEMBER_APPROVAL_FORBIDDEN',
          error: '无权处理该审批请求',
        }
      }
      return {
        ok: true,
        sanitizedPayload: {
          ...payload,
          ...(targetAgentId ? { agentId: targetAgentId } : {}),
          ...baseScopedFields,
        },
      }
    }

    // list_files / read_file
    if (cmdType === 'list_files' || cmdType === 'read_file') {
      const targetAgentId = String(payload.agentId ?? '').trim()
      if (targetAgentId && !this.isSessionOwnedByMember(cleanHost, targetAgentId, member.id)) {
        return {
          ok: false,
          statusCode: 403,
          code: 'MEMBER_SESSION_FORBIDDEN',
          error: '无权访问该对话关联的文件',
        }
      }
      return {
        ok: true,
        sanitizedPayload: {
          ...payload,
          cwd: '',
          ...baseScopedFields,
        },
      }
    }

    return { ok: false, statusCode: 403, code: 'MEMBER_COMMAND_FORBIDDEN', error: '该操作仅限管理员执行' }
  },

  isCommandOwnedByMember(cmdId = '', memberId = '') {
    const cleanCmd = String(cmdId ?? '').trim()
    const cleanMember = String(memberId ?? '').trim()
    if (!cleanCmd || !cleanMember) return false
    const meta = this.commandOwnersById?.get(cleanCmd)
    if (meta) return meta.ownerMemberId === cleanMember
    for (const host of this.hosts?.values() || []) {
      const found =
        (host.commands || []).find(c => c?.id === cleanCmd) ||
        (host.inflightCommands || []).find(c => c?.id === cleanCmd) ||
        (host.recentResults || []).find(r => r?.id === cleanCmd)
      if (found) {
        return String(found.ownerMemberId || '') === cleanMember
      }
    }
    return false
  },

  getFullStateForMember(member, { lite = false, activeSessionId = '' } = {}) {
    if (!member || member.enabled === false) {
      return null
    }
    const now = this.now()
    const memberId = member.id
    const cleanActiveSessionId = String(activeSessionId || '').trim()
    const ticketRev = this._getMemberTicketRev(member)
    const cacheKey = `${memberId}:${Number(this.stateSeq) || 0}:${lite ? '1' : '0'}:${cleanActiveSessionId}:${ticketRev}:${Number(member.updatedAt) || 0}`
    if (!this._memberStateCache) this._memberStateCache = new Map()
    const cached = this._memberStateCache.get(cacheKey)
    if (cached && now - cached.at <= 1500) {
      return cached.state
    }
    const allowedSet = new Set(member.allowedHostIds || [])
    const allowedHarnessSet = new Set(normalizeMemberHarnesses(member.allowedHarnesses))
    const hosts = []
    const visibleTaskIds = new Set()

    for (const host of this.hosts.values()) {
      if (!allowedSet.has(host.hostId)) continue
      if (host.trust?.status === 'revoked' || host.trust?.status === 'pending_approval') continue
      const online = this.isOnline(host, now)
      const activelyConnected = Boolean(host.lastSeen && now - host.lastSeen <= 60_000)
      const rawBridge = host.bridgeState ?? { tasks: [], approvals: [], workspaces: [] }
      const memberTasksRaw = (Array.isArray(rawBridge.tasks) ? rawBridge.tasks : []).filter(t =>
        this.isTaskOwnedByMember(host.hostId, t, memberId),
      )
      const memberTaskIdSet = new Set(memberTasksRaw.map(t => String(t?.id || '')).filter(Boolean))
      const memberApprovalsRaw = (Array.isArray(rawBridge.approvals) ? rawBridge.approvals : []).filter(a => {
        if (!a) return false
        if (String(a.ownerMemberId || '').trim() === memberId) return true
        if (a.agentId && (memberTaskIdSet.has(String(a.agentId)) || this.isSessionOwnedByMember(host.hostId, a.agentId, memberId))) {
          return true
        }
        return false
      })
      const memberWorkspacesMap = rawBridge.memberWorkspaces && typeof rawBridge.memberWorkspaces === 'object'
        ? rawBridge.memberWorkspaces
        : null
      const memberWorkspaces = Array.isArray(memberWorkspacesMap?.[memberId])
        ? memberWorkspacesMap[memberId]
        : []

      // Filter model catalog & harness health strictly to allowed harnesses
      const rawCatalog = rawBridge.modelCatalog && typeof rawBridge.modelCatalog === 'object'
        ? rawBridge.modelCatalog
        : null
      let filteredCatalog = null
      if (rawCatalog) {
        filteredCatalog = {}
        for (const [k, v] of Object.entries(rawCatalog)) {
          if (allowedHarnessSet.has(canonicalizeMemberHarness(k))) {
            filteredCatalog[k] = v
          }
        }
      }
      const rawHarnesses = Array.isArray(rawBridge.harnesses) ? rawBridge.harnesses : null
      const filteredHarnesses = rawHarnesses
        ? rawHarnesses.filter(item => item && allowedHarnessSet.has(canonicalizeMemberHarness(item.id || item.harness || '')))
        : null

      const filteredBridge = {
        agentVersion: rawBridge.agentVersion || '',
        supportsMemberIsolation: Boolean(rawBridge.supportsMemberIsolation),
        tasks: memberTasksRaw,
        approvals: memberApprovalsRaw,
        workspaces: memberWorkspaces,
        ...(filteredCatalog ? { modelCatalog: filteredCatalog } : {}),
        ...(filteredHarnesses ? { harnesses: filteredHarnesses } : {}),
        ...(allowedHarnessSet.has('antigravity-ide') && rawBridge.antigravityStatus
          ? {
            antigravityStatus: (() => {
              const { cliPath: _dropCliPath, ...safeAgySt } = rawBridge.antigravityStatus
              return safeAgySt
            })(),
          }
          : {}),
      }

      const reconciledBridgeState = this.compactBridgeStateForWire(
        this.reconcileBridgeStateApprovals(host.hostId, filteredBridge, now),
        now,
        { lite, activeSessionId: cleanActiveSessionId, isPrimaryHost: true, hostId: host.hostId, skipSessionSyncPolicy: true },
      )
      for (const t of reconciledBridgeState.tasks || []) {
        if (t?.id) visibleTaskIds.add(String(t.id))
      }

      const memberCommands = (host.commands ?? []).filter(c => c && String(c.ownerMemberId || '') === memberId)
      const memberInflight = this.pruneInflightCommands(host, now).filter(
        ic => ic && String(ic.ownerMemberId || '') === memberId,
      )
      const memberRecentResults = lite
        ? []
        : (host.recentResults ?? [])
          .filter(r => r && String(r.ownerMemberId || '') === memberId)
          .slice(-8)
          .reverse()
          .map(r => {
            if (
              r.dataBase64 ||
              Array.isArray(r.transcript) ||
              (typeof r.content === 'string' && r.content.length > 4000)
            ) {
              const { dataBase64, content, transcript, ...rest } = r
              return { ...rest, hasBlob: true }
            }
            return r
          })

      const runningCount = (reconciledBridgeState.tasks || []).filter(t => t?.status === 'running').length

      hosts.push({
        hostId: host.hostId,
        hostName: host.hostName || host.hostId,
        platform: host.platform || '',
        arch: host.arch || '',
        online,
        activelyConnected,
        lastSeen: host.lastSeen,
        runningCount,
        taskCount: (reconciledBridgeState.tasks || []).length,
        bridgeState: reconciledBridgeState,
        lastFsListing: null,
        lastFilePreview: null,
        lastShareResult: null,
        pendingCommandsCount: memberCommands.filter(c => !c?.deliveredAt || now - c.deliveredAt >= 6_000).length,
        pendingCommands: memberCommands.map(c => ({
          id: c.id,
          type: c.type,
          agentId: c.agentId || '',
          text: c.text || '',
          createdAt: c.createdAt || now,
          expiresAt: c.expiresAt || 0,
          queued: Boolean(c.queued),
          ...(c.deliveredAt ? { delivering: true } : {}),
        })),
        inflightCommands: memberInflight.map(ic => ({
          id: ic.id,
          type: ic.type,
          agentId: ic.agentId || '',
          text: ic.text || '',
          createdAt: ic.createdAt || now,
          pulledAt: ic.pulledAt || now,
          baselineSameCount: ic.baselineSameCount || 0,
          baselineTotalCount: ic.baselineTotalCount || 0,
        })),
        recentResults: memberRecentResults,
      })
    }

    const wireSessionReadState = {}
    for (const [k, v] of this.sessionReadState.entries()) {
      if (visibleTaskIds.has(k)) wireSessionReadState[k] = v
    }
    const wireSessionPinState = {}
    for (const [k, v] of this.sessionPinState.entries()) {
      if (visibleTaskIds.has(k)) wireSessionPinState[k] = v
    }

    const resultState = {
      now,
      stateSeq: this.stateSeq,
      serverBootId: this.serverBootId,
      ...(this.buildInfo ? { build: this.buildInfo } : {}),
      role: 'member',
      currentMember: this.getPublicMemberProfile(member),
      activeHostId: hosts[0]?.hostId || '',
      mediaTicket: this.issueMemberMediaTicket(memberId, now),
      vapidPublicKey: this.vapidKeys.publicKey,
      pushSubscriptions: this.listPushSubscriptions({ ownerMemberId: memberId }),
      apnsDevices: this.listApnsDevices({ ownerMemberId: memberId }),
      apnsConfig: { configured: Boolean(this.apnsConfig?.configured) },
      pushHistory: lite
        ? []
        : (this.pushHistory || [])
          .filter(p => p && String(p.ownerMemberId || '') === memberId)
          .slice(-10)
          .reverse(),
      securitySummary: { total24h: 0, high24h: 0, uniqueIps24h: 0, totalStored: 0, recentEvents: [] },
      accessControl: null,
      enrollment: null,
      sessionReadState: wireSessionReadState,
      sessionPinState: wireSessionPinState,
      hosts,
      snapshots: [],
      migrations: [],
      shares: [],
      relays: [],
    }
    this._memberStateCache.set(cacheKey, { at: now, state: resultState })
    while (this._memberStateCache.size > 64) {
      const oldest = this._memberStateCache.keys().next().value
      if (!oldest) break
      this._memberStateCache.delete(oldest)
    }
    return resultState
  },
}
