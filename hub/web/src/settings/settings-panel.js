// Standalone modular Settings Tab controller (Apple Native Minimalist — Design A).
// Clean single-line iOS grouped rows, crisp inline vector SVG icons, zero emoji clutter,
// compact top host strip, and smooth drill-down sub-pages — fully isolated from controller.js core.

import {
  formatChatVoiceCompactValue,
  formatModelsCompactValue,
  formatVoiceCompactValue,
} from '../voice/provider-routing.js';
import {
  getHostPolicyHarnesses,
  getPermissionModeMeta,
  normalizeWebPermissionMode,
} from '../utils/permission-policy-ui.js';
import {
  DEFAULT_SESSION_SYNC_POLICY,
  normalizeSessionSyncPolicy,
  SESSION_SYNC_LIMIT_MAX,
  SESSION_SYNC_LIMIT_MIN,
} from '../../../shared/session-policy.js';

export const SETTINGS_SUBPAGE_TITLES = {
  hosts_list: '已接入电脑',
  host_detail: '电脑详情与控制',
  add_host: '添加电脑与手机扫码',
  members: '共享与成员管理',
  push: '锁屏通知',
  session_sync: '对话同步与显示',
  security: '审批与安全防护',
  password: '密码与配对登录',
  shares: '加密分享记录',
  capabilities: '各 AI 工具能力说明',
  copilot: '扩展插件',
};

const SESSION_SYNC_HARNESS_META = [
  { id: 'antigravity-ide', label: 'Antigravity' },
  { id: 'dsh', label: 'DSH' },
  { id: 'workbuddy', label: 'WorkBuddy' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'doubao', label: '豆包' },
];

const SESSION_SYNC_DAY_OPTIONS = [
  { days: 0, label: '不限' },
  { days: 30, label: '近 30 天' },
  { days: 14, label: '近 14 天' },
  { days: 7, label: '近 7 天' },
];

const SVG_ICONS = {
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  laptop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>',
  headphones: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>',
  models: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v5"/><path d="M9 22h6"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2l-9.6 9.6M15.5 7.5l3 3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  transfer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l-4 4 4 4"/><path d="M3 14h14"/><path d="M17 14l4-4-4-4"/><path d="M21 10H7"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>',
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
};

export function computePushBadgeMeta(statusText = '') {
  const s = String(statusText || '');
  if (!s || s.includes('正在检测')) {
    return { text: '检测中', tone: 'muted' };
  }
  if (s.includes('已开启')) {
    return { text: '已开启', tone: 'green' };
  }
  if (s.includes('被拒绝')) {
    return { text: '权限被拒', tone: 'red' };
  }
  if (s.includes('局域网')) {
    return { text: '需公网', tone: 'amber' };
  }
  if (s.includes('飞书')) {
    return { text: '飞书提醒', tone: 'amber' };
  }
  if (s.includes('不支持') && (s.includes('华为') || s.includes('安卓'))) {
    return { text: '暂不支持', tone: 'amber' };
  }
  if (s.includes('不支持')) {
    return { text: '需主屏幕', tone: 'amber' };
  }
  if (s.includes('未开启')) {
    return { text: '未开启', tone: 'amber' };
  }
  if (s.includes('失败')) {
    return { text: '状态异常', tone: 'red' };
  }
  return { text: '查看', tone: 'muted' };
}

export function createSettingsPanel(deps) {
  let activeSubpage = 'home';
  let activeHostId = '';
  let lastRenderedKey = '';
  let savedHomeScrollTop = 0;
  const expandedPolicyHosts = new Set();

  function toggleHostHarnessPolicyExpand(hostId) {
    if (!hostId) return;
    if (expandedPolicyHosts.has(hostId)) expandedPolicyHosts.delete(hostId);
    else expandedPolicyHosts.add(hostId);
    lastRenderedKey = '';
    const viewport = deps.getViewport?.();
    if (viewport) render(viewport);
  }

  function getVoiceConfig() {
    if (typeof deps.getVoiceConfig === 'function') {
      return deps.getVoiceConfig();
    }
    return typeof window !== 'undefined' ? window.__dshVoiceConfig || null : null;
  }

  function invalidate() {
    lastRenderedKey = '';
  }

  function getActiveSubpage() {
    return activeSubpage;
  }

  function openSubpage(page, param = '') {
    const validPages = new Set(Object.keys(SETTINGS_SUBPAGE_TITLES));
    if (!validPages.has(page)) {
      closeSubpage();
      return;
    }
    const viewport = deps.getViewport?.();
    if (activeSubpage === 'home' && viewport) {
      savedHomeScrollTop = viewport.scrollTop || 0;
    }
    activeSubpage = page;
    activeHostId = page === 'host_detail' ? String(param || '') : '';
    lastRenderedKey = '';
    if (viewport) {
      render(viewport, { scrollToTop: true });
    }
  }

  function closeSubpage() {
    if (activeSubpage === 'home') return;
    activeSubpage = 'home';
    activeHostId = '';
    lastRenderedKey = '';
    const viewport = deps.getViewport?.();
    if (viewport) {
      render(viewport, { restoreHomeScroll: true });
    }
  }

  function syncPushSummaryBadge(statusText = '') {
    if (typeof document === 'undefined') return;
    const badge = document.getElementById('settingsPushSummaryBadge');
    if (!badge) return;
    const meta = computePushBadgeMeta(statusText);
    badge.textContent = meta.text;
    badge.className = `ios-row-val tone-${meta.tone}`;
    const langPref = deps.getState?.()?.langPref;
    if (langPref === 'en' && typeof deps.applyLangToDom === 'function') {
      deps.applyLangToDom(badge, langPref);
    }
  }

  function computeHostAgyCliMeta(h, installingAgyCliMap = {}) {
    const st = h?.bridgeState?.antigravityStatus || null;
    const localInstalling = Boolean(
      installingAgyCliMap[h?.hostId] && Date.now() - installingAgyCliMap[h?.hostId] < 180_000
    );
    const hostVer = String(h?.bridgeState?.agentVersion || '').trim();
    if (st && typeof st === 'object') {
      return {
        mode: String(st.mode || 'not-installed'),
        hasCli: Boolean(st.hasCli),
        hasLiveRpc: Boolean(st.hasLiveRpc),
        hasDesktopApp: Boolean(st.hasDesktopApp),
        cliVersion: String(st.cliVersion || '').trim(),
        needsCliInstall: Boolean(st.needsCliInstall),
        needsCliLogin: Boolean(st.needsCliLogin),
        installing: Boolean(st.installing || localInstalling),
        installError: String(st.installError || '').trim(),
        needsAgentUpgradeFirst: false,
      };
    }
    const agyTasks = (h?.bridgeState?.tasks || []).filter(t => t.harness === 'antigravity-ide');
    const hasLiveAgy = agyTasks.some(t => Boolean(t.hasLiveSummary));
    const hasPlugins = Array.isArray(h?.bridgeState?.antigravityPlugins) && h.bridgeState.antigravityPlugins.length > 0;
    const isLegacyDegraded = agyTasks.length > 0 && !hasLiveAgy && !hasPlugins;
    return {
      mode: hasLiveAgy ? 'connect-rpc' : isLegacyDegraded ? 'desktop-only' : 'not-installed',
      hasCli: hasPlugins,
      hasLiveRpc: hasLiveAgy,
      hasDesktopApp: agyTasks.length > 0,
      cliVersion: '',
      needsCliInstall: isLegacyDegraded,
      needsCliLogin: false,
      installing: localInstalling,
      installError: '',
      needsAgentUpgradeFirst: Boolean(isLegacyDegraded && (!hostVer || deps.compareSemver(hostVer, '0.9.34') < 0)),
    };
  }

  function buildSignature(state, voiceSummaries) {
    const {
      hubState,
      themePref,
      langPref,
      cachedPushStatusText,
      upgradingHostMap,
      installingAgyCliMap = {},
      tokenTail,
    } = state;
    const hosts = hubState.hosts || [];
    const shares = hubState.shares || [];
    const buildInfo = hubState.build || {};
    const secSum = hubState.securitySummary || { total24h: 0, high24h: 0, uniqueIps24h: 0, recentEvents: [] };
    const ac = hubState.accessControl || { deviceApprovalEnabled: false, trustedDevices: [], pendingDeviceLogins: [], pendingHosts: [] };

    return JSON.stringify({
      role: hubState.role || 'admin',
      currentMember: hubState.currentMember || null,
      membersSig: Array.isArray(hubState.members)
        ? hubState.members.map(m => `${m.id}:${m.name}:${m.enabled ? 1 : 0}:${(m.allowedHostIds || []).join(',')}:${(m.allowedHarnesses || []).join(',')}:${m.permissionMode}:${m.deviceCount}:${m.sessionCount}:${m.passwordUpdatedAt || 0}`).join('|')
        : '',
      archivedMembersSig: Array.isArray(hubState.archivedMembers)
        ? hubState.archivedMembers.map(m => `${m.id}:${m.archivedAt || 0}:${m.transferredToAdminAt || 0}:${m.sessionCount || 0}`).join('|')
        : '',
      orphanMembersSig: Array.isArray(hubState.orphanMembers)
        ? hubState.orphanMembers.map(m => `${m.id}:${m.sessionCount || 0}`).join('|')
        : '',
      subpage: activeSubpage,
      activeHostId,
      themePref,
      langPref,
      voiceSummaries,
      copilotSummary: typeof deps.getCopilotSummaryText === 'function' ? deps.getCopilotSummaryText() : '',
      pluginStateSig: typeof deps.getPluginStateSig === 'function' ? deps.getPluginStateSig() : '',
      pushBadge: computePushBadgeMeta(cachedPushStatusText).text,
      sessionSyncSig: JSON.stringify(normalizeSessionSyncPolicy(state.sessionSyncPolicyOverride || hubState.sessionSyncPolicy)),
      sessionSyncStatusText: state.sessionSyncStatusText || '',
      tokenTail,
      enrollmentCode: hubState.enrollment?.code || '',
      joinedCount: hubState.enrollment?.joinedCount || 0,
      pushCount: (hubState.pushSubscriptions || []).length + (hubState.apnsDevices || []).length,
      apnsConfigured: Boolean(hubState.apnsConfig?.configured),
      secSig: `${secSum.total24h}:${secSum.high24h}:${(secSum.recentEvents || []).length}:${secSum.recentEvents?.[0]?.id || ''}`,
      acSig: `${ac.deviceApprovalEnabled ? 1 : 0}:${(ac.trustedDevices || []).length}:${(ac.pendingDeviceLogins || []).map(x => x.id).join(',')}:${(ac.pendingHosts || []).map(x => x.hostId).join(',')}`,
      build: buildInfo.uiBuild || buildInfo.version || '',
      hosts: hosts.map(h => ({
        id: h.hostId,
        name: h.hostName,
        online: deps.isHostLiveOnline(h),
        trustStatus: h.trustStatus || h.trust?.status || '',
        hasDedicatedToken: Boolean(h.hasDedicatedToken),
        isFeishuActive: h.isFeishuActive,
        remoteActive: h.remoteActive,
        taskCount: (h.bridgeState?.tasks || []).length,
        runningCount: h.runningCount || 0,
        totalBytesBucket: activeSubpage === 'host_detail' && activeHostId === h.hostId
          ? Math.round((h.totalBytes || 0) / 10240)
          : 0,
        agentVersion: h.bridgeState?.agentVersion || '',
        upgrading: Boolean(upgradingHostMap[h.hostId] && Date.now() - upgradingHostMap[h.hostId] < 95000),
        agyCli: (() => {
          const m = computeHostAgyCliMeta(h, installingAgyCliMap);
          return `${m.mode}:${m.needsCliInstall ? 1 : 0}:${m.needsCliLogin ? 1 : 0}:${m.installing ? 1 : 0}:${m.installError}`;
        })(),
        turbo: h.bridgeState?.turbo?.engineLabel || '',
        permPol: (() => {
          const pp = h.bridgeState?.permissionPolicy;
          const expanded = expandedPolicyHosts.has(h.hostId) ? 1 : 0;
          if (!pp) return `strict:0:${expanded}`;
          const hEntries = Object.entries(pp.harnesses || {}).sort().map(([k, v]) => `${k}=${v}`).join(',');
          return `${pp.defaultMode || 'strict'}:${pp.updatedAt || 0}:${hEntries}:${(pp.recentAutoApproved || []).length}:${expanded}`;
        })(),
        power: activeSubpage === 'host_detail'
          ? (h.bridgeState?.systemTelemetry?.power?.label || h.bridgeState?.systemTelemetry?.power?.shortLabel || '')
          : (h.bridgeState?.systemTelemetry?.power?.shortLabel || ''),
        net: h.bridgeState?.systemTelemetry?.network?.kindLabel || '',
        shareUrl: h.lastShareResult?.shareUrl || '',
        paPluginsSig: Array.isArray(h.bridgeState?.pocketagentsPlugins)
          ? h.bridgeState.pocketagentsPlugins.map(p => `${p.id}:${p.enabled ? 1 : 0}:${p.installedSha || ''}:${p.version || ''}`).join('|')
          : '',
        agyPluginsSig: Array.isArray(h.bridgeState?.antigravityPlugins)
          ? h.bridgeState.antigravityPlugins.map(p => `${p.dir}:${p.enabled ? 1 : 0}:${p.version || ''}`).join('|')
          : '',
      })),
      shares: shares.map(s => ({ id: s.id || s.shareId, at: s.createdAt })),
    });
  }

  function renderSubpageHeaderHtml(title, rightActionHtml = '', { backLabel = '设置' } = {}) {
    return `
      <div class="ios-sub-header">
        <button
          type="button"
          class="ios-sub-back"
          id="settingsSubBackBtn"
          onclick="closeSettingsSubpage()"
        >
          <span class="ios-back-ico">${SVG_ICONS.back}</span>
          <span>${deps.esc(backLabel)}</span>
        </button>
        <div class="ios-sub-title">${deps.esc(title)}</div>
        ${rightActionHtml || '<div class="ios-sub-spacer"></div>'}
      </div>
    `;
  }

  function formatSessionSyncCompact(rawPolicy) {
    const pol = normalizeSessionSyncPolicy(rawPolicy);
    const pinPart = pol.pinnedExemptFromLimit ? '置顶不占位' : '总上限';
    const dayPart = pol.hideInactiveDays > 0 ? `近${pol.hideInactiveDays}天` : '不限天数';
    return `${pinPart} · ${dayPart}`;
  }

  function renderSessionSyncSubpageHtml(state) {
    const { hubState, sessionSyncStatusText = '', sessionSyncPolicyOverride = null } = state;
    const pol = normalizeSessionSyncPolicy(sessionSyncPolicyOverride || hubState.sessionSyncPolicy);
    const hosts = hubState.hosts || [];
    const onlineHostNames = hosts
      .filter(h => deps.isHostLiveOnline(h) && (h.trustStatus || h.trust?.status) !== 'revoked')
      .map(h => h.hostName || h.hostId);

    const statsByHarness = new Map();
    for (const h of hosts) {
      const tasks = h.bridgeState?.tasks || [];
      for (const t of tasks) {
        const rawH = String(t?.harness || 'dsh').trim().toLowerCase();
        const key = rawH === 'antigravity' ? 'antigravity-ide' : rawH;
        const cur = statsByHarness.get(key) || { total: 0, pinned: 0, hostIds: new Set() };
        cur.total += 1;
        if (t?.pinned || hubState.sessionPinState?.[t?.id]?.pinned) cur.pinned += 1;
        cur.hostIds.add(h.hostId);
        statsByHarness.set(key, cur);
      }
    }

    const statusPillText = sessionSyncStatusText || '⚡ 1 秒热生效';
    const statusPillTone = sessionSyncStatusText.includes('✅')
      ? 'tone-green'
      : sessionSyncStatusText.includes('⏳')
        ? 'tone-amber'
        : 'tone-blue';
    const onlineScopeDesc = onlineHostNames.length > 0
      ? `全部在线电脑（${onlineHostNames.join(' / ')}）`
      : '全部在线电脑';

    const toolRowsHtml = SESSION_SYNC_HARNESS_META.map(tool => {
      const val = Number(pol.harnessLimits?.[tool.id] ?? DEFAULT_SESSION_SYNC_POLICY.harnessLimits[tool.id] ?? 20);
      const defVal = Number(DEFAULT_SESSION_SYNC_POLICY.harnessLimits[tool.id] ?? 20);
      const isModified = val !== defVal;
      const st = statsByHarness.get(tool.id);
      let metaText = '当前无活跃会话 · 按单台限额';
      if (st && st.total > 0) {
        if (st.pinned > 0 && pol.pinnedExemptFromLimit) {
          metaText = `<strong>${st.pinned} 置顶</strong> · 共 ${st.total} 条（额外保底 ${val} 条普通）`;
        } else if (st.pinned > 0) {
          metaText = `${st.pinned} 置顶 · 共 ${st.total} 条（总上限 ${val}）`;
        } else {
          metaText = `${st.hostIds.size} 台电脑共 ${st.total} 条 · 按单台限额`;
        }
      }
      const minusDisabled = val <= SESSION_SYNC_LIMIT_MIN ? 'disabled' : '';
      const plusDisabled = val >= SESSION_SYNC_LIMIT_MAX ? 'disabled' : '';
      return `
        <div class="ss-tool-row" data-ss-harness="${deps.esc(tool.id)}">
          <div class="ss-tool-left">
            ${deps.renderHarnessBadgeHtml(tool.id, 'inline')}
            <div class="ss-tool-text">
              <div class="ss-tool-name">${deps.esc(tool.label)}</div>
              <div class="ss-tool-meta">${metaText}</div>
            </div>
          </div>
          <div class="ss-stepper ${isModified ? 'is-modified' : ''}">
            <button
              type="button"
              class="ss-step-btn"
              aria-label="减少 ${deps.esc(tool.label)} 保留条数"
              onclick="stepSessionSyncHarnessLimit('${deps.escJsStr(tool.id)}', -5)"
              ${minusDisabled}
            >−</button>
            <span class="ss-step-val">${val}</span>
            <button
              type="button"
              class="ss-step-btn"
              aria-label="增加 ${deps.esc(tool.label)} 保留条数"
              onclick="stepSessionSyncHarnessLimit('${deps.escJsStr(tool.id)}', 5)"
              ${plusDisabled}
            >＋</button>
          </div>
        </div>
      `;
    }).join('');

    const resetBtnHtml = `
      <button
        type="button"
        class="ios-sub-action-btn"
        onclick="resetSessionSyncPolicy()"
      >恢复默认</button>
    `;

    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="session_sync">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.session_sync, resetBtnHtml)}

        <div class="ios-card ss-card">
          <div class="ss-toggle-row">
            <div class="ss-toggle-copy">
              <div class="ss-title">
                <span>置顶与活跃对话不占名额</span>
                <span class="settings-mini-tag tone-green">默认推荐</span>
              </div>
              <div class="ss-desc">置顶、运行中、待审批对话永远保留，不再扣减下方普通对话名额（取消置顶也不会被挤丢）</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked="${pol.pinnedExemptFromLimit ? 'true' : 'false'}"
              aria-label="置顶与活跃对话不占名额"
              class="ios-toggle-switch ${pol.pinnedExemptFromLimit ? 'is-on' : ''}"
              onclick="toggleSessionSyncPinnedExempt()"
            ><span class="ios-toggle-knob"></span></button>
          </div>

          <div class="ss-divider"></div>

          <div class="ss-days-block">
            <div class="ss-title">隐藏超期未动对话（仅未置顶）</div>
            <div class="ss-desc">超过所选天数没动的旧对话自动收起，不占列表（置顶和运行中对话永远不受限制）</div>
            <div class="ss-seg-control" role="radiogroup" aria-label="隐藏超期未动对话天数">
              ${SESSION_SYNC_DAY_OPTIONS.map(opt => {
                const active = pol.hideInactiveDays === opt.days;
                return `
                  <button
                    type="button"
                    class="ss-seg-btn ${active ? 'active' : ''}"
                    aria-pressed="${active ? 'true' : 'false'}"
                    onclick="setSessionSyncHideDays(${opt.days})"
                  >${deps.esc(opt.label)}</button>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <div class="ios-card ss-card">
          <div class="ss-quota-head">
            <div class="ss-title">各工具保留的最近对话数</div>
            <span class="settings-mini-tag ${statusPillTone}" id="sessionSyncStatusPill">${deps.esc(statusPillText)}</span>
          </div>
          <div class="ss-desc">每台电脑、每个工具${pol.pinnedExemptFromLimit ? '额外保底保留的「普通未置顶」' : '总共保留的'}条数（步进 5，可调 0～60；设 0 则只显示置顶/活跃）</div>
          <div class="ss-tool-list">
            ${toolRowsHtml}
          </div>
        </div>

        <div class="ss-hint-card">
          <strong>📡 全局即时生效 &amp; 省电保护：</strong>
          <span>每次修改自动保存到云端并同步给${deps.esc(onlineScopeDesc)}，无需重启并自动刷新列表；超过 1 小时未动的老对话云端会自动压成极小摘要，电脑本地解析缓存也会随条数自动扩容，不会拖慢手机或额外耗电。</span>
        </div>
      </div>
    `;
  }

  function renderHomeHtml(state, voiceSummaries) {
    const { modelsCompact, voiceCompact, chatVoiceCompact } = voiceSummaries;
    const {
      hubState,
      themePref,
      langPref,
      cachedPushStatusText,
      upgradingHostMap,
      installingAgyCliMap = {},
    } = state;
    const hosts = hubState.hosts || [];
    const shares = hubState.shares || [];
    const buildInfo = hubState.build || {};
    const hubVer = String(buildInfo.version || '0.9.21');
    const secSum = hubState.securitySummary || { total24h: 0, high24h: 0, uniqueIps24h: 0, recentEvents: [] };
    const ac = hubState.accessControl || { deviceApprovalEnabled: false, trustedDevices: [], pendingDeviceLogins: [], pendingHosts: [] };
    const pendingCount = (ac.pendingDeviceLogins || []).length + (ac.pendingHosts || []).length;
    const pushBadge = computePushBadgeMeta(cachedPushStatusText);

    const securityMeta = secSum.total24h > 0
      ? { text: `${secSum.total24h} 次拦截`, tone: 'red' }
      : pendingCount > 0
        ? { text: `${pendingCount} 待审批`, tone: 'amber' }
        : ac.deviceApprovalEnabled
          ? { text: '已开启', tone: 'green' }
          : { text: '未开启', tone: 'amber' };

    const nextThemePref = themePref === 'system' ? 'light' : themePref === 'light' ? 'dark' : 'system';
    const themeLabel = themePref === 'light' ? '浅色' : themePref === 'dark' ? '深色' : '跟随系统';
    const nextLangPref = langPref === 'en' ? 'zh' : 'en';
    const langLabel = langPref === 'en' ? 'English' : '简体中文';

    const hostStripHtml = hosts.length > 0
      ? `
        <div class="ios-host-strip" data-settings-group="hosts">
          <div class="ios-host-chips">
            ${hosts.map(h => {
              const isRevoked = (h.trustStatus || h.trust?.status) === 'revoked';
              const isHostLive = deps.isHostLiveOnline(h);
              const sessCount = (h.bridgeState?.tasks || []).length;
              const runCount = h.runningCount || 0;
              const hostVer = String(h.bridgeState?.agentVersion || '');
              const isUpgrading = Boolean(upgradingHostMap[h.hostId] && Date.now() - upgradingHostMap[h.hostId] < 95000);
              const isOutdated = Boolean(isHostLive && !isRevoked && (!hostVer || deps.compareSemver(hostVer, hubVer) < 0));
              const agyCliMeta = computeHostAgyCliMeta(h, installingAgyCliMap);

              const dotClass = isRevoked ? 'revoked' : isHostLive ? 'online' : 'offline';
              const metaParts = [];
              if (isRevoked) {
                metaParts.push('已吊销');
              } else if (!isHostLive) {
                metaParts.push('已离线');
              } else {
                if (h.isFeishuActive) metaParts.push('主控');
                if (isUpgrading) metaParts.push('升级中');
                else if (isOutdated) metaParts.push('可升级');
                else if (agyCliMeta.installing) metaParts.push('装 CLI 中');
                else if (agyCliMeta.needsCliInstall) metaParts.push('缺 agy CLI');
                else if (agyCliMeta.needsCliLogin) metaParts.push('待登 CLI');
                if (runCount > 0) metaParts.push(`${runCount} 运行中`);
                else metaParts.push(`${sessCount} 会话`);
              }

              return `
                <button
                  type="button"
                  class="ios-host-chip"
                  data-settings-host="${deps.esc(h.hostId)}"
                  onclick="openSettingsSubpage('host_detail', '${deps.escJsStr(h.hostId)}')"
                >
                  <div class="ios-host-top">
                    <span class="ios-host-dot ${dotClass}"></span>
                    <span class="ios-host-name">${deps.esc(h.hostName)}</span>
                  </div>
                  <div class="ios-host-meta ${(isOutdated && !isUpgrading) || agyCliMeta.needsCliInstall || agyCliMeta.needsCliLogin ? 'has-update' : ''}">${deps.esc(metaParts.slice(0, 2).join(' · '))}</div>
                </button>
              `;
            }).join('')}
          </div>
          <button
            type="button"
            class="ios-host-all-btn"
            aria-label="查看全部电脑"
            data-settings-row="hosts_list"
            onclick="openSettingsSubpage('hosts_list')"
          >
            <span class="ios-chev">${SVG_ICONS.chev}</span>
          </button>
        </div>
      `
      : `
        <div class="ios-card" data-settings-group="hosts">
          <button
            type="button"
            class="ios-row"
            data-settings-row="add_host_empty"
            onclick="openSettingsSubpage('add_host')"
          >
            <span class="ios-ico blue">${SVG_ICONS.laptop}</span>
            <span class="ios-row-title">暂未接入电脑</span>
            <span class="ios-row-val tone-blue">去添加</span>
            <span class="ios-chev">${SVG_ICONS.chev}</span>
          </button>
        </div>
      `;

    const buildCopyPayload = `PocketAgents v${hubVer} (${buildInfo.uiBuild || 'dev'}) · started ${buildInfo.startedAt ? new Date(buildInfo.startedAt).toISOString() : ''}`;

    return `
      <div class="settings-wrap ios-settings-wrap settings-grouped-home">
        <div class="ios-header">
          <h1 class="ios-h1">设置</h1>
          <button
            type="button"
            class="ios-add-btn"
            data-settings-row="add_host"
            onclick="openSettingsSubpage('add_host')"
          >
            <span class="ios-add-ico">${SVG_ICONS.plus}</span>
            <span>添加电脑</span>
          </button>
        </div>

        ${hostStripHtml}

        <!-- 分组：AI 与功能（底层模型池与上层 AI 功能彻底解耦） -->
        <section class="ios-section" data-settings-group="ai-features">
          <div class="ios-group-label settings-group-title">AI 与功能</div>
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="ai_models"
              onclick="openVoiceLab('models')"
            >
              <span class="ios-ico violet">${SVG_ICONS.models}</span>
              <span class="ios-row-title">AI 模型库</span>
              <span class="ios-row-val" id="settingsModelsSummaryText">${deps.esc(modelsCompact)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="voice"
              onclick="openVoiceLab('walk')"
            >
              <span class="ios-ico indigo">${SVG_ICONS.headphones}</span>
              <span class="ios-row-title">AI 语音中控台</span>
              <span class="ios-row-val${voiceCompact === '已开启' ? ' tone-green' : ''}" id="settingsVoiceSummaryText">${deps.esc(voiceCompact)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="chat_voice"
              onclick="openVoiceLab('chat')"
            >
              <span class="ios-ico emerald">${SVG_ICONS.mic}</span>
              <span class="ios-row-title">聊天语音</span>
              <span class="ios-row-val" id="settingsChatVoiceSummaryText">${deps.esc(chatVoiceCompact)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="copilot"
              onclick="openSettingsSubpage('copilot')"
            >
              <span class="ios-ico blue">${SVG_ICONS.target}</span>
              <span class="ios-row-title">扩展插件</span>
              <span class="ios-row-val" id="settingsCopilotSummaryText">${deps.esc(typeof deps.getCopilotSummaryText === 'function' ? deps.getCopilotSummaryText() : '未启用')}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <!-- 分组：通知与通用 -->
        <section class="ios-section" data-settings-group="general">
          <div class="ios-group-label settings-group-title">通知与通用</div>
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="push"
              onclick="openSettingsSubpage('push')"
            >
              <span class="ios-ico red">${SVG_ICONS.bell}</span>
              <span class="ios-row-title">锁屏通知</span>
              <span class="ios-row-val tone-${pushBadge.tone}" id="settingsPushSummaryBadge">${deps.esc(pushBadge.text)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="session_sync"
              onclick="openSettingsSubpage('session_sync')"
            >
              <span class="ios-ico blue">${SVG_ICONS.sliders}</span>
              <span class="ios-row-title">对话同步与显示</span>
              <span class="ios-row-val tone-blue" id="settingsSessionSyncSummary">${deps.esc(formatSessionSyncCompact(state.sessionSyncPolicyOverride || hubState.sessionSyncPolicy))}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="theme"
              onclick="setThemePreference('${nextThemePref}')"
            >
              <span class="ios-ico blue">${SVG_ICONS.sun}</span>
              <span class="ios-row-title">外观</span>
              <span class="ios-row-val" id="settingsThemeVal">${deps.esc(themeLabel)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="language"
              onclick="setLangPreference('${nextLangPref}')"
            >
              <span class="ios-ico teal">${SVG_ICONS.globe}</span>
              <span class="ios-row-title">语言</span>
              <span class="ios-row-val" id="settingsLangVal">${deps.esc(langLabel)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <!-- 分组：安全与隐私 -->
        <section class="ios-section" data-settings-group="security">
          <div class="ios-group-label settings-group-title">共享与安全</div>
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="members"
              onclick="openSettingsSubpage('members')"
            >
              <span class="ios-ico blue">${SVG_ICONS.users}</span>
              <span class="ios-row-title">共享电脑给他人</span>
              <span class="ios-row-val ${(hubState.members || []).length > 0 ? 'tone-green' : ((hubState.archivedMembers || []).length + (hubState.orphanMembers || []).length) > 0 ? 'tone-amber' : 'tone-blue'}">${(() => {
                const activeN = (hubState.members || []).length;
                const archN = (hubState.archivedMembers || []).length + (hubState.orphanMembers || []).length;
                if (activeN > 0 && archN > 0) return `${activeN} 位成员 · ${archN} 归档`;
                if (activeN > 0) return `${activeN} 位成员`;
                if (archN > 0) return `${archN} 项归档待处理`;
                return '去开启';
              })()}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="security"
              onclick="openSettingsSubpage('security')"
            >
              <span class="ios-ico emerald">${SVG_ICONS.shield}</span>
              <span class="ios-row-title">审批与安全防护</span>
              <span class="ios-row-val tone-${securityMeta.tone}">${deps.esc(securityMeta.text)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="password"
              onclick="openSettingsSubpage('password')"
            >
              <span class="ios-ico amber">${SVG_ICONS.key}</span>
              <span class="ios-row-title">密码与配对登录</span>
              <span class="ios-row-val"></span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="shares"
              onclick="openSettingsSubpage('shares')"
            >
              <span class="ios-ico violet">${SVG_ICONS.lock}</span>
              <span class="ios-row-title">加密分享记录</span>
              <span class="ios-row-val">${shares.length} 条</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <!-- 分组：更多 -->
        <section class="ios-section" data-settings-group="more">
          <div class="ios-group-label settings-group-title">更多</div>
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="migrate"
              onclick="openMigrateWizard()"
            >
              <span class="ios-ico slate">${SVG_ICONS.transfer}</span>
              <span class="ios-row-title">跨电脑会话迁移</span>
              <span class="ios-row-val">${hosts.length >= 2 ? `${hosts.length} 台可用` : '需 ≥2 台'}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="capabilities"
              onclick="openSettingsSubpage('capabilities')"
            >
              <span class="ios-ico slate">${SVG_ICONS.grid}</span>
              <span class="ios-row-title">各 AI 工具能力说明</span>
              <span class="ios-row-val"></span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <div class="ios-footer">
          <span
            class="ios-footer-ver"
            onclick="copyCodeText('${deps.escUriJsStr(buildCopyPayload)}', '📋 版本信息已复制')"
          >PocketAgents v${deps.esc(hubVer)} (${deps.esc(buildInfo.uiBuild || 'dev')})</span>
          <span class="ios-footer-sep">·</span>
          <button
            type="button"
            class="ios-footer-link"
            data-settings-row="reload"
            onclick="forceHardUpgradeReload()"
          >刷新版本</button>
        </div>
      </div>
    `;
  }

  function renderHostsListSubpageHtml(state) {
    const { hubState, upgradingHostMap, installingAgyCliMap = {} } = state;
    const hosts = hubState.hosts || [];
    const buildInfo = hubState.build || {};
    const hubVer = String(buildInfo.version || '0.9.21');

    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="hosts_list">
        ${renderSubpageHeaderHtml(`${SETTINGS_SUBPAGE_TITLES.hosts_list} (${hosts.length})`)}
        <div class="ios-card">
          ${hosts.length ? hosts.map(h => {
            const isRevoked = (h.trustStatus || h.trust?.status) === 'revoked';
            const isHostLive = deps.isHostLiveOnline(h);
            const tm = deps.formatHostTelemetry(h);
            const sessCount = (h.bridgeState?.tasks || []).length;
            const runCount = h.runningCount || 0;
            const hostVer = String(h.bridgeState?.agentVersion || '');
            const isUpgrading = Boolean(upgradingHostMap[h.hostId] && Date.now() - upgradingHostMap[h.hostId] < 95000);
            const isOutdated = Boolean(isHostLive && !isRevoked && (!hostVer || deps.compareSemver(hostVer, hubVer) < 0));
            const agyCliMeta = computeHostAgyCliMeta(h, installingAgyCliMap);
            const dotClass = isRevoked ? 'revoked' : isHostLive ? 'online' : 'offline';
            const sub = isHostLive
              ? `${tm.powerShort} · ${tm.netShort} · ${sessCount} 会话${runCount > 0 ? ` · ${runCount} 运行中` : ''}`
              : `已离线 (${deps.formatTime(h.lastSeen)}) · ${sessCount} 会话`;

            return `
              <div
                class="ios-host-list-row"
                onclick="openSettingsSubpage('host_detail', '${deps.escJsStr(h.hostId)}')"
              >
                <div class="ios-host-list-main">
                  <div class="ios-host-list-top">
                    <span class="ios-host-dot ${dotClass}"></span>
                    <span class="ios-host-list-name">${deps.esc(h.hostName)}</span>
                    ${h.isFeishuActive ? `<span class="settings-mini-tag tone-blue">主控</span>` : ''}
                    ${(() => {
                      const pp = h.bridgeState?.permissionPolicy;
                      const defMeta = getPermissionModeMeta(pp?.defaultMode || 'strict');
                      const customCount = Object.keys(pp?.harnesses || {}).length;
                      const tagCls = defMeta.mode === 'turbo' ? 'tone-amber' : defMeta.mode === 'sandbox_auto' ? 'tone-blue' : 'tone-muted';
                      return `<span class="settings-mini-tag ${tagCls}">${deps.esc(defMeta.pillText)}${customCount > 0 ? ` · +${customCount}` : ''}</span>`;
                    })()}
                    ${isRevoked ? `<span class="settings-mini-tag tone-red">已吊销</span>` : ''}
                    ${isHostLive && !isRevoked && agyCliMeta.needsCliInstall ? `<span class="settings-mini-tag tone-amber">缺 agy CLI</span>` : ''}
                    ${isHostLive && !isRevoked && agyCliMeta.needsCliLogin ? `<span class="settings-mini-tag tone-amber">待登 CLI</span>` : ''}
                  </div>
                  <div class="ios-host-list-sub">${deps.esc(sub)}</div>
                </div>
                <div class="ios-host-list-right">
                  ${isOutdated && !isUpgrading ? `
                    <button
                      type="button"
                      class="pill-action-btn primary"
                      style="padding:4px 10px;font-size:11.5px;"
                      onclick="event.stopPropagation(); upgradeHostTurbo('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')"
                    >升级</button>
                  ` : isUpgrading ? `<span class="ios-row-val tone-amber">升级中</span>` : ''}
                  <span class="ios-chev">${SVG_ICONS.chev}</span>
                </div>
              </div>
            `;
          }).join('') : `
            <div class="settings-item">
              <div class="settings-item-desc">暂未接入在线电脑</div>
            </div>
          `}
        </div>

        <div class="ios-card">
          <button type="button" class="ios-row" onclick="openSettingsSubpage('add_host')">
            <span class="ios-ico blue">${SVG_ICONS.plus}</span>
            <span class="ios-row-title" style="color:var(--primary);">添加新电脑 / 手机扫码登录</span>
            <span class="ios-chev">${SVG_ICONS.chev}</span>
          </button>
        </div>
      </div>
    `;
  }

  function renderHostDetailSubpageHtml(state) {
    const { hubState, upgradingHostMap, installingAgyCliMap = {} } = state;
    const hosts = hubState.hosts || [];
    const buildInfo = hubState.build || {};
    const hubVer = String(buildInfo.version || '0.9.21');
    const h = hosts.find(item => item.hostId === activeHostId) || hosts[0];
    if (!h) {
      return `
        <div class="settings-wrap ios-settings-wrap ios-subpage-wrap">
          ${renderSubpageHeaderHtml('电脑详情')}
          <div class="ios-card" style="padding:20px;text-align:center;color:var(--muted);">
            该电脑当前已不在列表中，请返回设置首页查看。
          </div>
        </div>
      `;
    }

    const isRevoked = (h.trustStatus || h.trust?.status) === 'revoked';
    const isHostLive = deps.isHostLiveOnline(h);
    const tm = deps.formatHostTelemetry(h);
    const sessCount = (h.bridgeState?.tasks || []).length;
    const runCount = h.runningCount || 0;
    const turboShort = h.bridgeState?.turbo?.enabled ? '极速同步' : '轮询模式';
    const shortFp = (h.fingerprint || (state.langPref === 'en' ? 'Pinned' : '已锁定')).slice(0, 14);
    const hostVer = String(h.bridgeState?.agentVersion || '');
    const isUpgradingHost = Boolean(upgradingHostMap[h.hostId] && Date.now() - upgradingHostMap[h.hostId] < 95000);
    const isHostOutdated = Boolean(isHostLive && !isRevoked && (!hostVer || deps.compareSemver(hostVer, hubVer) < 0));
    const agyCliMeta = computeHostAgyCliMeta(h, installingAgyCliMap);
    const agyPillStatus = agyCliMeta.mode === 'connect-rpc'
      ? 'RPC直连'
      : agyCliMeta.mode === 'acp'
        ? 'ACP直连'
        : agyCliMeta.mode === 'acp-needs-login'
          ? '待登录CLI'
          : agyCliMeta.mode === 'desktop-only'
            ? '受限模式 (缺CLI)'
            : '远控+审批';
    const agyCliCalloutHtml = (agyCliMeta.needsCliInstall || agyCliMeta.needsCliLogin)
      ? `
        <div class="ios-agy-cli-callout" data-agy-cli-card="${deps.esc(h.hostId)}">
          <div style="font-weight:700;margin-bottom:4px;color:var(--amber);">
            ${agyCliMeta.needsCliLogin ? '🔑 官方 agy CLI 尚未完成登录' : '⚠️ 建议安装官方 agy CLI 以解锁完整遥控'}
          </div>
          <div style="color:var(--text-secondary);margin-bottom:9px;">
            ${agyCliMeta.needsCliLogin
              ? '当前电脑已安装 agy CLI，但尚未登录 Google 账号。完成一次登录后即可解锁锁屏发消息、模型切换与手机审批。'
              : '当前仅检测到 Antigravity 桌面端，发消息只能依赖窗口模拟粘贴：锁屏或关窗口发不出、易串到当前桌面窗口、切模型不生效且无手机审批弹窗。装好官方 agy CLI 即可自动切回直连模式。'}
          </div>
          ${agyCliMeta.installError ? `<div style="color:var(--red);margin-bottom:8px;font-size:11.5px;">上次安装提示：${deps.esc(agyCliMeta.installError)}</div>` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            ${agyCliMeta.needsCliLogin ? `
              <button
                type="button"
                class="pill-action-btn primary"
                onclick="loginHostAgyCli('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')"
                ${!isHostLive ? 'disabled' : ''}
              >🔑 在电脑打开登录授权</button>
            ` : agyCliMeta.needsAgentUpgradeFirst ? `
              <button
                type="button"
                class="pill-action-btn primary"
                onclick="upgradeHostTurbo('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')"
                ${!isHostLive || isUpgradingHost ? 'disabled' : ''}
              >${isUpgradingHost ? '升级中…' : `🚀 先升级客户端 (v${deps.esc(hubVer)}) 再一键装 CLI`}</button>
            ` : `
              <button
                type="button"
                class="pill-action-btn primary"
                onclick="installHostAgyCli('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')"
                ${!isHostLive || agyCliMeta.installing ? 'disabled' : ''}
              >${agyCliMeta.installing ? '⏳ 正在电脑端安装 agy CLI…' : '⚡ 一键为此电脑安装 agy CLI'}</button>
            `}
          </div>
        </div>
      `
      : (agyCliMeta.mode === 'connect-rpc' || agyCliMeta.mode === 'acp')
        ? `
          <div class="ios-agy-cli-callout ready" data-agy-cli-card="${deps.esc(h.hostId)}">
            <span style="font-weight:650;color:var(--green);">✅ Antigravity 完整遥控已就绪</span>
            <span style="color:var(--text-secondary);"> · ${agyCliMeta.mode === 'connect-rpc' ? 'Connect-RPC 实时直连' : '官方 agy ACP 协议直连'}${agyCliMeta.cliVersion ? ` (${deps.esc(agyCliMeta.cliVersion)})` : ''}</span>
          </div>
        `
        : '';
    const versionBadgeHtml = isUpgradingHost
      ? `<span class="settings-status-pill tone-amber">升级重启中…</span>`
      : isHostOutdated
        ? `<span class="settings-status-pill tone-amber">可升 v${deps.esc(hubVer)}</span>`
        : hostVer
          ? `<span class="settings-status-pill tone-green">v${deps.esc(hostVer)} 最新</span>`
          : '';

    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="host_detail">
        ${renderSubpageHeaderHtml(h.hostName || '电脑详情')}

        <div class="ios-card" style="padding:14px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <span class="ios-host-dot ${isRevoked ? 'revoked' : isHostLive ? 'online' : 'offline'}"></span>
            <span style="font-size:16px;font-weight:750;color:var(--text);">${deps.esc(h.hostName)}</span>
            ${h.isFeishuActive ? `<span class="settings-mini-tag tone-blue">飞书主控</span>` : ''}
            ${isRevoked ? `<span class="settings-mini-tag tone-red">已吊销</span>` : ''}
            ${versionBadgeHtml}
          </div>

          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;font-size:12px;">
            <div class="ios-metric-tile ${tm.lowBattery ? 'warn' : ''}">
              <div class="ios-metric-k">供电与电量</div>
              <div class="ios-metric-v">${deps.esc(tm.powerDetail)}</div>
            </div>
            <div class="ios-metric-tile">
              <div class="ios-metric-k">网络与延迟</div>
              <div class="ios-metric-v">${deps.esc(tm.netDetail)}</div>
            </div>
            <div class="ios-metric-tile">
              <div class="ios-metric-k">会话与存储</div>
              <div class="ios-metric-v">${sessCount} 条 · ${runCount} 运行 · ${deps.formatBytes(h.totalBytes)}</div>
            </div>
            <div class="ios-metric-tile">
              <div class="ios-metric-k">同步与系统</div>
              <div class="ios-metric-v">${deps.esc(h.platform || 'macOS')} ${deps.esc(h.arch || '')} · ${turboShort}</div>
            </div>
          </div>

          <div style="margin-top:12px;">
            <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:6px;">已检测到的 AI 工具</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;font-size:11.5px;">
              <span class="ios-harness-pill">${deps.renderHarnessBadgeHtml('dsh', 'inline')} DSH · 远控+审批</span>
              <span class="ios-harness-pill" ${agyCliMeta.needsCliInstall || agyCliMeta.needsCliLogin ? 'style="border-color:rgba(245,158,11,0.5);color:var(--amber);"' : ''}>${deps.renderHarnessBadgeHtml('antigravity-ide', 'inline')} Antigravity · ${agyPillStatus}</span>
              ${(h.bridgeState?.harnesses || []).map(ad => {
                const canApproveNow = Boolean(ad.capabilities?.canApprove || ad.id === 'codex' || ad.id === 'workbuddy');
                const isObserveAdapter = ad.capabilities?.canPrompt === false || ad.id === 'doubao';
                const statusTag = !ad.installed && !ad.hasBinary
                  ? '未安装'
                  : isObserveAdapter
                    ? '仅观测'
                    : ad.hasBinary
                      ? (canApproveNow ? '远控+审批' : '看会话/发指令')
                      : '观察模式';
                return `
                  <span class="ios-harness-pill">
                    ${deps.renderHarnessBadgeHtml(ad.id, 'inline')} ${deps.esc(ad.label || ad.id)} · ${statusTag}
                  </span>
                `;
              }).join('')}
            </div>
            ${agyCliCalloutHtml}
          </div>

          <div style="margin-top:12px;padding-top:10px;border-top:0.5px solid var(--hairline);font-size:11.5px;color:var(--muted);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
            <span>指纹 <code>${deps.esc(shortFp)}</code> · ${h.hasDedicatedToken ? `独立凭证 (${deps.esc(h.hostTokenPreview)})` : '管理员凭证'}</span>
            <span>${h.syncMeta?.seq ? `同步 #${h.syncMeta.seq}` : ''}</span>
          </div>
        </div>

        ${(() => {
          const pp = h.bridgeState?.permissionPolicy || { defaultMode: 'strict', harnesses: {}, recentAutoApproved: [] };
          const defaultMode = normalizeWebPermissionMode(pp.defaultMode, { fallback: 'strict' });
          const defMeta = getPermissionModeMeta(defaultMode);
          const harnessOverrides = pp.harnesses || {};
          const overrideCount = Object.keys(harnessOverrides).length;
          const isExpanded = expandedPolicyHosts.has(h.hostId);
          const policyHarnesses = getHostPolicyHarnesses(h);
          const autoApprovedCount = Array.isArray(pp.recentAutoApproved) ? pp.recentAutoApproved.length : 0;
          const badgeTone = defaultMode === 'turbo' ? 'tone-amber' : defaultMode === 'sandbox_auto' ? 'tone-blue' : 'tone-muted';
          const disabledAttr = !isHostLive || isRevoked ? 'disabled' : '';
          return `
            <div class="ios-card perm-policy-card" data-host-perm-card="${deps.esc(h.hostId)}">
              <div class="perm-policy-head">
                <div class="perm-policy-title">AI 自动审批档位</div>
                <span class="settings-mini-tag ${badgeTone}">默认：${deps.esc(defMeta.label)}</span>
              </div>
              <div class="perm-policy-desc">先定一个本机默认档，切换后 1 秒内远程生效、无需重启工具；想让某个工具更严或更松，展开下方单独调即可</div>
              <div class="perm-seg-control" role="radiogroup" aria-label="AI 自动审批档位">
                <button type="button" class="perm-seg-btn ${defaultMode === 'strict' ? 'active active-strict' : ''}" onclick="setHostPermissionMode('${deps.escJsStr(h.hostId)}', 'strict', '${deps.escJsStr(h.hostName)}')" ${disabledAttr}>🛡️ 严格审批</button>
                <button type="button" class="perm-seg-btn ${defaultMode === 'sandbox_auto' ? 'active active-auto' : ''}" onclick="setHostPermissionMode('${deps.escJsStr(h.hostId)}', 'sandbox_auto', '${deps.escJsStr(h.hostName)}')" ${disabledAttr}>⚡ 沙箱自动</button>
                <button type="button" class="perm-seg-btn ${defaultMode === 'turbo' ? 'active active-turbo' : 'turbo-hint'}" onclick="setHostPermissionMode('${deps.escJsStr(h.hostId)}', 'turbo', '${deps.escJsStr(h.hostName)}')" ${disabledAttr}>🚀 全自动</button>
              </div>
              <div class="perm-policy-footnote ${defMeta.toneClass}">
                <strong>${deps.esc(defMeta.fullLabel)}：</strong>${deps.esc(defMeta.desc)}
              </div>

              <div class="perm-override-section">
                <button type="button" class="perm-override-toggle" onclick="toggleHostHarnessPolicyExpand('${deps.escJsStr(h.hostId)}')">
                  <span class="perm-override-toggle-left">
                    <span>🎛️ 按工具单独设置 ${isExpanded ? '▾' : '▸'}</span>
                    ${overrideCount > 0 ? `<span class="settings-mini-tag tone-blue">已改 ${overrideCount} 项</span>` : ''}
                  </span>
                  <span class="perm-override-toggle-right">${isExpanded ? '收起' : '展开微调'}</span>
                </button>
                ${isExpanded ? `
                  <div class="perm-harness-list">
                    ${policyHarnesses.map(item => {
                      const rawOv = harnessOverrides[item.id] ? normalizeWebPermissionMode(harnessOverrides[item.id], { allowInherit: true }) : 'inherit';
                      const isCustom = rawOv !== 'inherit';
                      const selectTone = !isCustom ? 'follow' : rawOv === 'turbo' ? 'turbo' : rawOv === 'sandbox_auto' ? 'auto' : 'strict';
                      const subText = isCustom
                        ? `${item.hint} · 已单独覆盖`
                        : `跟随本机默认（${defMeta.pillText}）`;
                      return `
                        <div class="perm-harness-row ${isCustom ? 'is-custom' : ''}">
                          <div class="perm-harness-meta">
                            <div class="perm-harness-name">
                              ${isCustom ? '<span class="perm-custom-dot"></span>' : ''}
                              ${deps.renderHarnessBadgeHtml(item.id, 'inline')}
                              <span>${deps.esc(item.label)}</span>
                            </div>
                            <div class="perm-harness-sub">${deps.esc(subText)}</div>
                          </div>
                          <select
                            class="perm-harness-select ${selectTone}"
                            aria-label="${deps.esc(item.label)} 审批档位"
                            onchange="setHarnessPermissionMode('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(item.id)}', this.value, '${deps.escJsStr(item.label)}')"
                            ${disabledAttr}
                          >
                            <option value="inherit" ${!isCustom ? 'selected' : ''}>跟随默认 (${deps.esc(defMeta.shortLabel)})</option>
                            <option value="strict" ${rawOv === 'strict' ? 'selected' : ''}>🛡️ 严格审批</option>
                            <option value="sandbox_auto" ${rawOv === 'sandbox_auto' ? 'selected' : ''}>⚡ 沙箱自动</option>
                            <option value="turbo" ${rawOv === 'turbo' ? 'selected' : ''}>🚀 全自动</option>
                          </select>
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
              ${autoApprovedCount > 0 ? `
                <div class="perm-audit-hint">⚡ 本机近期已按策略自动放行 ${autoApprovedCount} 次安全操作 · 优先级：单条对话 &gt; 按工具设置 &gt; 本机默认</div>
              ` : `
                <div class="perm-audit-hint">💡 优先级：单条对话 &gt; 按工具设置 &gt; 本机默认（聊天页右上角还可对单条对话临时拧紧或放开）</div>
              `}
            </div>
          `;
        })()}

        <div class="ios-card">
          <div class="settings-item">
            <div>
              <div class="settings-item-title">飞书主控电脑</div>
              <div class="settings-item-desc">指定飞书机器人指令默认发送到哪台电脑</div>
            </div>
            <button type="button" class="pill-action-btn ${h.isFeishuActive ? 'primary' : ''}" onclick="activateFeishuHost('${deps.escJsStr(h.hostId)}')">
              ${h.isFeishuActive ? '当前主控' : '设为主控'}
            </button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">飞书实时通知</div>
              <div class="settings-item-desc">开启后 2 小时无操作自动关闭</div>
            </div>
            <button type="button" class="pill-action-btn ${h.remoteActive ? 'primary' : ''}" onclick="toggleHostRemoteMode('${deps.escJsStr(h.hostId)}', ${!h.remoteActive})">
              ${h.remoteActive ? '已开启' : '已关闭'}
            </button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">极速同步引擎</div>
              <div class="settings-item-desc">查看 Rust 极速同步状态或一键开启提速</div>
            </div>
            <button type="button" class="pill-action-btn" onclick="openTurboGuideSheet()">
              ${h.bridgeState?.turbo?.enabled ? '极速详情' : '一键提速'}
            </button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">客户端版本更新</div>
              <div class="settings-item-desc">${hostVer ? `当前 v${deps.esc(hostVer)} · 云端 v${deps.esc(hubVer)}` : `云端最新 v${deps.esc(hubVer)}`}</div>
            </div>
            <button type="button" class="pill-action-btn ${isHostOutdated ? 'primary' : ''}" onclick="upgradeHostTurbo('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')" ${isUpgradingHost ? 'disabled' : ''}>
              ${isUpgradingHost ? '升级中…' : (isHostOutdated ? `升级 v${deps.esc(hubVer)}` : '检查/重装')}
            </button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">独立访问凭证</div>
              <div class="settings-item-desc">吊销后该电脑将立即断开连接，不影响其他电脑</div>
            </div>
            ${isRevoked ? `
              <button type="button" class="pill-action-btn primary" onclick="unrevokeHostCredential('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')">恢复接入</button>
            ` : `
              <button type="button" class="pill-action-btn" style="color:var(--red);" onclick="revokeHostCredential('${deps.escJsStr(h.hostId)}', '${deps.escJsStr(h.hostName)}')">吊销凭证</button>
            `}
          </div>
        </div>
      </div>
    `;
  }

  function renderAddHostSubpageHtml() {
    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="add_host">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.add_host)}
        ${deps.renderAddHostPanelHtml({ isEmptyState: false, forceExpanded: true })}
      </div>
    `;
  }

  function renderPushSubpageHtml(state) {
    const { cachedPushStatusText, cachedPushStatusColor, cachedPushDeviceListText, hubState } = state;
    const isMember = hubState?.role === 'member';
    const backLabel = isMember ? '我的' : '设置';
    const isHuaweiOrAndroid =
      typeof navigator !== 'undefined' &&
      /OpenHarmony|HarmonyOS|HUAWEI|HONOR|HuaweiBrowser|Android/i.test(navigator.userAgent || '');
    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="push">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.push, '', { backLabel })}
        <div class="ios-card">
          <div class="settings-item" style="display:block;">
            <div class="settings-item-title">启用手机锁屏实时推送</div>
            <div class="settings-item-desc">当任意电脑有待审批、任务完成或异常时直接弹窗提醒</div>
            <div id="pushLocalStatus" style="margin-top:10px;font-size:13px;font-weight:700;color:${deps.esc(cachedPushStatusColor || 'var(--primary)')};">
              ${deps.esc(cachedPushStatusText || '正在检测本机推送状态…')}
            </div>
            <div id="pushDeviceList" style="margin-top:5px;font-size:12px;color:var(--muted);line-height:1.55;">
              ${deps.esc(cachedPushDeviceListText || '')}
            </div>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn primary" onclick="subscribeIphonePush()">开启推送</button>
              <button type="button" class="pill-action-btn" onclick="sendTestPush()">发送测试</button>
              <button type="button" class="pill-action-btn" style="color:var(--red);" onclick="disableIphonePush()">关闭本机推送</button>
            </div>
            <div class="settings-item-desc" style="margin-top:10px;">
              ${typeof window !== 'undefined' && window.__dshNativePush?.supported
                ? '当前运行在 PocketAgents iOS 原生 App 中，使用独立 Apple APNs 通道，与 Safari 网页推送完全隔离互不影响。'
                : isHuaweiOrAndroid
                  ? (isMember
                    ? '华为 / 鸿蒙 / 安卓浏览器暂不支持标准网页锁屏推送，可保持浏览器前台查看或联系管理员了解推送配置。'
                    : '华为 / 鸿蒙 / 安卓手机无需依赖 Google 推送：在电脑终端运行 npx pocketagents feishu bootstrap（扫码 1 次自动建好双向飞书机器人），锁屏弹窗秒达并可直接审批回复。')
                  : (isMember
                    ? 'iPhone 需先在 Safari 点击「分享 → 添加到主屏幕」，再从桌面图标打开本页并开启推送，才能收到锁屏通知。'
                    : 'iPhone 需先在 Safari 点击「分享 → 添加到主屏幕」，再从桌面图标打开本页并开启推送；华为 / 安卓手机推荐在电脑运行 npx pocketagents feishu bootstrap 接入双向飞书锁屏提醒。')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderSecuritySubpageHtml(state) {
    const { hubState, currentDeviceId } = state;
    const secSum = hubState.securitySummary || { total24h: 0, high24h: 0, uniqueIps24h: 0, recentEvents: [] };
    const ac = hubState.accessControl || { deviceApprovalEnabled: false, trustedDevices: [], pendingDeviceLogins: [], pendingHosts: [] };

    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="security">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.security)}

        <div class="ios-card">
          <div class="settings-item">
            <div>
              <div class="settings-item-title">
                新设备 / 新电脑接入需我手机审批
                <span class="settings-status-pill tone-${ac.deviceApprovalEnabled ? 'green' : 'amber'}" style="margin-left:6px;">
                  ${ac.deviceApprovalEnabled ? '已开启' : '未开启'}
                </span>
              </div>
              <div class="settings-item-desc">
                开启后，即使有人拿到管理密码，新浏览器登录或新电脑接入都必须先经你这台手机点击「允许」，否则一律拦截。
              </div>
            </div>
            <button
              type="button"
              class="pill-action-btn ${ac.deviceApprovalEnabled ? '' : 'primary'}"
              onclick="toggleDeviceApprovalGuard(${ac.deviceApprovalEnabled ? 'false' : 'true'})"
            >
              ${ac.deviceApprovalEnabled ? '关闭保护' : '立即开启'}
            </button>
          </div>

          ${(ac.trustedDevices || []).length > 0 ? `
            <div class="settings-item" style="display:block;">
              <div class="settings-item-title">已信任的手机 / 浏览器 (${(ac.trustedDevices || []).length})</div>
              <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">
                ${(ac.trustedDevices || []).map(dev => `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--subtle);font-size:12px;">
                    <div style="min-width:0;flex:1;">
                      <div style="font-weight:650;color:var(--text);">
                        ${deps.esc(dev.name || '已信任设备')}
                        ${(dev.isCurrent || dev.id === hubState.currentDeviceId || dev.id === currentDeviceId)
                          ? `<span class="settings-mini-tag tone-blue" style="margin-left:4px;">本机</span>`
                          : ''}
                      </div>
                      <div style="font-size:11px;color:var(--muted);margin-top:2px;">
                        IP: <code>${deps.esc(dev.ip || '-')}</code> · 最近活跃 ${deps.formatTime(dev.lastSeen || dev.approvedAt)}
                      </div>
                    </div>
                    <button type="button" class="pill-action-btn" style="color:var(--red);padding:4px 8px;font-size:11px;" onclick="revokeTrustedDeviceById('${deps.escJsStr(dev.id)}')">踢出</button>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="settings-item" style="display:block;">
            <div class="settings-item-title">
              ${secSum.total24h > 0
                ? `<span style="color:var(--red);">近 24 小时已拦截 ${secSum.total24h} 次异常探测（${secSum.uniqueIps24h} 个来源 IP）</span>`
                : `<span style="color:var(--green);">运行安全 · 近 24 小时 0 次攻击探测</span>`}
            </div>
            <div class="settings-item-desc" style="margin-top:4px;">
              监测伪造令牌、敏感路径探测（403）、密码爆破（429）与未审批设备直连，命中后立即推送到你的手机锁屏。
            </div>
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn" onclick="sendTestSecurityAlert()">演练告警</button>
              ${(secSum.recentEvents || []).length > 0
                ? `<button type="button" class="pill-action-btn" onclick="clearSecurityAlerts()">清空日志</button>`
                : ''}
            </div>
            ${(secSum.recentEvents || []).length > 0 ? `
              <div style="margin-top:10px;display:flex;flex-direction:column;gap:6px;max-height:300px;overflow-y:auto;">
                ${(secSum.recentEvents || []).slice(0, 12).map(ev => {
                  const kindLabelMap = {
                    forged_host_token: '伪造令牌',
                    sensitive_path_probe: '敏感路径',
                    auth_bruteforce: '密码爆破',
                    unauth_api_scan: '异常直连',
                  };
                  const badge = kindLabelMap[ev.kind] || ev.kind || '异常';
                  return `
                    <div style="padding:8px 10px;border-radius:10px;background:var(--subtle);font-size:11.5px;line-height:1.45;">
                      <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;flex-wrap:wrap;">
                        <span>
                          <strong style="color:${ev.severity === 'high' ? 'var(--red)' : '#d97706'};">[${deps.esc(badge)} · ${deps.esc(String(ev.status || 401))}]</strong>
                          <code style="margin-left:4px;">${deps.esc(ev.ip || 'unknown')}</code>
                        </span>
                        <span style="color:var(--muted);">${deps.formatTime(ev.at)}</span>
                      </div>
                      <div style="color:var(--text-secondary);font-family:var(--mono);font-size:11px;margin-top:3px;word-break:break-all;">
                        ${deps.esc(ev.method || 'GET')} ${deps.esc(ev.path || '')}
                      </div>
                      ${ev.detail ? `<div style="color:var(--muted);margin-top:2px;">${deps.esc(ev.detail)}</div>` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderPasswordSubpageHtml() {
    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="password">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.password)}
        <div class="ios-card">
          <div class="settings-item">
            <div>
              <div class="settings-item-title">添加新手机（6 位免密配对码）</div>
              <div class="settings-item-desc">生成 3 分钟有效的一次性 6 位字母/数字配对码，新手机免输长密码直接解锁</div>
            </div>
            <button type="button" class="pill-action-btn primary" onclick="openPairingCodeSheet()">生成配对码</button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">修改总控台访问密码</div>
              <div class="settings-item-desc">随时更换访问密钥，防止未授权访问</div>
            </div>
            <button type="button" class="pill-action-btn" onclick="promptChangePassword()">修改密码</button>
          </div>
          <div class="settings-item">
            <div>
              <div class="settings-item-title">锁定当前浏览器</div>
              <div class="settings-item-desc">清除本机浏览器缓存的登录凭证</div>
            </div>
            <button type="button" class="pill-action-btn" style="color:var(--red);" onclick="lockAndLogout()">立即锁定</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderSharesSubpageHtml(state) {
    const { hubState } = state;
    const hosts = hubState.hosts || [];
    const shares = hubState.shares || [];
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const latestShareResults = hosts
      .filter(h => h.lastShareResult && h.lastShareResult.shareUrl)
      .map(h => {
        const rawUrl = h.lastShareResult.shareUrl;
        const fullUrl = rawUrl.startsWith('http') ? rawUrl : origin + rawUrl;
        return {
          hostName: h.hostName,
          shareId: h.lastShareResult.shareId || '',
          fullUrl,
          at: h.lastShareResult.at || 0,
        };
      });

    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="shares">
        ${renderSubpageHeaderHtml(`${SETTINGS_SUBPAGE_TITLES.shares} (${shares.length})`)}
        <div class="ios-card">
          ${latestShareResults.map(item => `
            <div class="settings-item" style="flex-direction:column;align-items:stretch;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div class="settings-item-title">最近生成（来自 ${deps.esc(item.hostName)}）</div>
                <span style="font-size:11.5px;color:var(--muted);">${deps.formatTime(item.at)}</span>
              </div>
              <div style="font-size:11.5px;color:var(--muted);font-family:var(--mono);word-break:break-all;background:var(--subtle);padding:6px 8px;border-radius:8px;">
                ${deps.esc(item.fullUrl)}
              </div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="pill-action-btn primary" onclick="copyCodeText('${deps.escUriJsStr(item.fullUrl)}', '🔗 加密分享链接已复制')">复制完整链接</button>
                <a href="${deps.esc(item.fullUrl)}" target="_blank" rel="noopener" class="pill-action-btn" style="text-decoration:none;display:inline-flex;align-items:center;">打开</a>
              </div>
            </div>
          `).join('')}
          ${shares.length ? shares.slice(0, 20).map(s => `
            <div class="settings-item">
              <div>
                <div class="settings-item-title">${deps.esc(s.title || '加密会话回放')}</div>
                <div class="settings-item-desc">来自 ${deps.esc(s.hostName || s.hostId || '远端电脑')} · ${deps.formatTime(s.createdAt)} · ${deps.formatBytes(s.sizeBytes || 0)}</div>
              </div>
              <button type="button" class="pill-action-btn" style="color:var(--red);" onclick="deleteShareRecord('${deps.escJsStr(s.id || s.shareId)}')">销毁</button>
            </div>
          `).join('') : `
            <div class="settings-item">
              <div class="settings-item-desc">暂无加密分享记录。可在任意会话右上角「⋯ → 生成 AES-256 端到端加密回放链接」创建。</div>
            </div>
          `}
        </div>
      </div>
    `;
  }

  function renderCapabilitiesSubpageHtml() {
    return `
      <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="capabilities">
        ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.capabilities)}
        <div class="ios-card" style="padding:12px 14px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;text-align:center;">
            <thead>
              <tr style="border-bottom:1px solid var(--border);color:var(--muted);">
                <th style="text-align:left;padding:6px 4px;">后端</th>
                <th style="padding:6px 3px;">看会话</th>
                <th style="padding:6px 3px;">发指令</th>
                <th style="padding:6px 3px;">停止</th>
                <th style="padding:6px 3px;">手机审批</th>
                <th style="padding:6px 3px;">实时插话</th>
              </tr>
            </thead>
            <tbody>
              ${deps.renderCapabilityMatrixRowsHtml()}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderMemberHomeHtml(state) {
    const { hubState, themePref, langPref, cachedPushStatusText } = state;
    const member = hubState.currentMember || { name: '共享成员', allowedHarnesses: ['dsh'] };
    const hosts = hubState.hosts || [];
    const buildInfo = hubState.build || {};
    const hubVer = String(buildInfo.version || '1.1.0');
    const pushBadge = computePushBadgeMeta(cachedPushStatusText);
    const nextThemePref = themePref === 'system' ? 'light' : themePref === 'light' ? 'dark' : 'system';
    const themeLabel = themePref === 'light' ? '浅色' : themePref === 'dark' ? '深色' : '跟随系统';
    const nextLangPref = langPref === 'en' ? 'zh' : 'en';
    const langLabel = langPref === 'en' ? 'English' : '简体中文';
    const harnessLabels = (member.allowedHarnesses || ['dsh'])
      .map(id => (
        id === 'antigravity-ide' ? 'Antigravity IDE'
          : id === 'workbuddy' ? 'WorkBuddy'
            : id === 'dsh' ? 'DeepSeek Harness'
              : id === 'claude' ? 'Claude Code'
                : id === 'codex' ? 'Codex'
                  : id
      ))
      .join(' · ') || 'DeepSeek Harness';
    const memberAvatarChar = Array.from(String(member.name || '员').trim())[0] || '员';

    return `
      <div class="settings-wrap ios-settings-wrap settings-grouped-home" data-member-settings="1">
        <div class="ios-header">
          <h1 class="ios-h1">我的</h1>
        </div>

        <div class="ios-card" style="padding:15px;margin-bottom:14px;">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
            <span style="width:42px;height:42px;border-radius:12px;background:var(--primary-soft);color:var(--primary);display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;flex-shrink:0;">
              ${deps.esc(memberAvatarChar)}
            </span>
            <div style="min-width:0;flex:1;">
              <div style="font-size:16px;font-weight:800;color:var(--text);">${deps.esc(member.name || '共享成员')}</div>
              <div style="font-size:12px;color:var(--muted);margin-top:2px;">独立对话与文件空间 · 仅本人可见</div>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${hosts.map(h => `
              <span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;padding:4px 9px;border-radius:999px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
                <span>${deps.isHostLiveOnline(h) ? '🟢' : '⚪'}</span>
                <span>${deps.esc(h.hostName || h.hostId)}</span>
              </span>
            `).join('') || `<span style="font-size:12px;color:var(--muted);">暂无可用电脑</span>`}
            <span style="font-size:12px;padding:4px 9px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">⚡ ${deps.esc(harnessLabels)}</span>
          </div>
        </div>

        <section class="ios-section" data-settings-group="general">
          <div class="ios-group-label settings-group-title">空间与偏好</div>
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="files"
              onclick="switchTab('files')"
            >
              <span class="ios-ico blue">📂</span>
              <span class="ios-row-title">我的文件空间</span>
              <span class="ios-row-val">浏览与预览</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="push"
              onclick="openSettingsSubpage('push')"
            >
              <span class="ios-ico red">${SVG_ICONS.bell}</span>
              <span class="ios-row-title">锁屏通知</span>
              <span class="ios-row-val tone-${pushBadge.tone}" id="settingsPushSummaryBadge">${deps.esc(pushBadge.text)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="theme"
              onclick="setThemePreference('${nextThemePref}')"
            >
              <span class="ios-ico blue">${SVG_ICONS.sun}</span>
              <span class="ios-row-title">外观</span>
              <span class="ios-row-val" id="settingsThemeVal">${deps.esc(themeLabel)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>

            <button
              type="button"
              class="ios-row"
              data-settings-row="language"
              onclick="setLangPreference('${nextLangPref}')"
            >
              <span class="ios-ico teal">${SVG_ICONS.globe}</span>
              <span class="ios-row-title">语言</span>
              <span class="ios-row-val" id="settingsLangVal">${deps.esc(langLabel)}</span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <section class="ios-section" data-settings-group="account">
          <div class="ios-card">
            <button
              type="button"
              class="ios-row"
              data-settings-row="logout"
              onclick="logoutCurrentMember()"
            >
              <span class="ios-ico red">${SVG_ICONS.logout}</span>
              <span class="ios-row-title" style="color:var(--red);">退出登录</span>
              <span class="ios-row-val"></span>
              <span class="ios-chev">${SVG_ICONS.chev}</span>
            </button>
          </div>
        </section>

        <div class="ios-footer">
          <span class="ios-footer-ver">PocketAgents v${deps.esc(hubVer)}</span>
        </div>
      </div>
    `;
  }

  function render(viewport, opts = {}) {
    if (!viewport) return;
    const state = deps.getState();
    const isMemberMode = state?.hubState?.role === 'member';
    const voiceCfg = getVoiceConfig();
    const walkActive = Boolean(state.walkActive ?? (typeof window !== 'undefined' && window.__dshWalkModeOpen));
    const voiceSummaries = {
      modelsCompact: formatModelsCompactValue(voiceCfg),
      voiceCompact: formatVoiceCompactValue(voiceCfg, { walkActive }),
      chatVoiceCompact: formatChatVoiceCompactValue(voiceCfg),
    };
    const signature = buildSignature(state, voiceSummaries);

    if (signature === lastRenderedKey && viewport.querySelector('.settings-wrap')) {
      syncPushSummaryBadge(state.cachedPushStatusText);
      void deps.refreshPushStatus?.();
      return;
    }

    const prevScrollTop = viewport.scrollTop || 0;
    lastRenderedKey = signature;

    let html = '';
    if (isMemberMode) {
      if (activeSubpage === 'push') {
        html = renderPushSubpageHtml(state);
      } else {
        activeSubpage = 'home';
        html = renderMemberHomeHtml(state);
      }
    } else if (activeSubpage === 'hosts_list') {
      html = renderHostsListSubpageHtml(state);
    } else if (activeSubpage === 'host_detail') {
      html = renderHostDetailSubpageHtml(state);
    } else if (activeSubpage === 'add_host') {
      html = renderAddHostSubpageHtml();
    } else if (activeSubpage === 'members') {
      const addMemberBtnHtml = `
        <button
          type="button"
          class="ios-sub-action-btn"
          onclick="openMemberEditorSheet('')"
        >＋ 添加</button>
      `;
      html = `
        <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="members">
          ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.members, addMemberBtnHtml)}
          ${typeof deps.renderMembersSettingsSubpageHtml === 'function' ? deps.renderMembersSettingsSubpageHtml() : ''}
        </div>
      `;
    } else if (activeSubpage === 'push') {
      html = renderPushSubpageHtml(state);
    } else if (activeSubpage === 'session_sync') {
      html = renderSessionSyncSubpageHtml(state);
    } else if (activeSubpage === 'security') {
      html = renderSecuritySubpageHtml(state);
    } else if (activeSubpage === 'password') {
      html = renderPasswordSubpageHtml();
    } else if (activeSubpage === 'shares') {
      html = renderSharesSubpageHtml(state);
    } else if (activeSubpage === 'capabilities') {
      html = renderCapabilitiesSubpageHtml();
    } else if (activeSubpage === 'copilot') {
      html = `
        <div class="settings-wrap ios-settings-wrap ios-subpage-wrap" data-settings-subpage="copilot">
          ${renderSubpageHeaderHtml(SETTINGS_SUBPAGE_TITLES.copilot)}
          ${typeof deps.renderCopilotSettingsSubpageHtml === 'function' ? deps.renderCopilotSettingsSubpageHtml() : ''}
        </div>
      `;
    } else {
      html = renderHomeHtml(state, voiceSummaries);
    }

    viewport.innerHTML = html;

    if (opts.scrollToTop) {
      viewport.scrollTop = 0;
    } else if (opts.restoreHomeScroll) {
      viewport.scrollTop = savedHomeScrollTop;
    } else if (prevScrollTop > 0) {
      viewport.scrollTop = prevScrollTop;
    }

    if (state.langPref === 'en' && typeof deps.applyLangToDom === 'function') {
      deps.applyLangToDom(viewport, state.langPref);
    }

    void deps.refreshPushStatus?.();
  }

  return {
    render,
    invalidate,
    openSubpage,
    closeSubpage,
    getActiveSubpage,
    syncPushSummaryBadge,
    toggleHostHarnessPolicyExpand,
  };
}
