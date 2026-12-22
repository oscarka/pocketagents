import { esc, escJsStr, escUriJsStr, formatTime } from '../utils/format.ts';
import { compareSemver } from '../utils/semver.js';
import { isHostLiveOnline } from '../utils/session-labels.js';
import {
  applyOptimisticPermissionPolicy,
  formatAlwaysAllowFamilyLabel,
  getHarnessDisplayName,
  getPermissionModeMeta,
  normalizeWebPermissionMode,
  resolveWebEffectivePermissionPolicy,
} from '../utils/permission-policy-ui.js';

export function createHostManagementController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getCurrentHostId = () => 'ALL_HOSTS',
    getCurrentTab = () => 'chats',
    getActiveSessionId = () => '',
    getLangPref = () => 'zh',
    applyLangToDom = null,
    findSessionGlobal = () => null,
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    dispatchHostCommand = async () => ({ ok: false }),
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    invalidateSettingsKey = () => {},
    invalidateSessionList = () => {},
    renderSettingsTab = () => {},
    renderActiveChatStage = () => {},
    renderAll = () => {},
    showToast = () => {},
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    locationRef = typeof location !== 'undefined' ? location : { origin: '' },
    confirmFn = typeof confirm === 'function' ? confirm : () => true,
    promptFn = typeof prompt === 'function' ? prompt : () => '',
    now = () => Date.now(),
  } = deps;

  let addHostPanelExpanded = false;
  let addHostOsTab = (typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '')) ? 'win' : 'unix';
  const expandedHostCardIds = {};
  const upgradingHostMap = {};
  const installingAgyCliMap = {};
  const dismissedAgyCliBannerHosts = new Set();

  let migSource = '';
  let migTarget = '';
  let migSwitchFeishu = true;
  let migWipeSource = false;

  function setAddHostOsTab(tab) {
    addHostOsTab = tab === 'win' ? 'win' : 'unix';
    invalidateSettingsKey();
    invalidateSessionList();
    if (getCurrentTab() === 'settings') {
      renderSettingsTab();
    } else if ((getHubState().hosts || []).length === 0) {
      renderAll();
    }
  }

  function toggleAddHostPanel() {
    addHostPanelExpanded = !addHostPanelExpanded;
    invalidateSettingsKey();
    renderSettingsTab();
  }

  function toggleHostSettingsCard(hostId) {
    if (!hostId) return;
    expandedHostCardIds[hostId] = !expandedHostCardIds[hostId];
    invalidateSettingsKey();
    renderSettingsTab();
  }

  function renderAddHostPanelHtml({ isEmptyState = false, forceExpanded = false } = {}) {
    const hubState = getHubState();
    const enrollment = hubState.enrollment || {};
    const code = enrollment.code || '正在生成...';
    const expiresAt = Number(enrollment.expiresAt || 0);
    const remainMin = expiresAt > now() ? Math.max(1, Math.ceil((expiresAt - now()) / 60000)) : 15;
    const joinedCount = Number(enrollment.joinedCount || 0);
    const originUrl = locationRef.origin;
    const isWinTab = addHostOsTab === 'win';
    const unixOneLineCmd = `curl -fsSL ${originUrl}/install.sh | bash -s -- --code ${code}`;
    const winOneLineCmd = `& ([scriptblock]::Create((irm '${originUrl}/install.ps1'))) -Code '${code}'`;
    const oneLineCmd = isWinTab ? winOneLineCmd : unixOneLineCmd;
    const npxSetupCmd = `npx pocketagents setup --url ${originUrl} --code ${code}`;
    const localRepoCmd = isWinTab
      ? `powershell -ExecutionPolicy Bypass -File .\\connect-host.ps1 -Url "${originUrl}" -Code "${code}"`
      : `./connect-host.sh --url ${originUrl} --code ${code}`;
    const hasHosts = (hubState.hosts || []).length > 0;
    const isExpanded = forceExpanded || isEmptyState || !hasHosts || addHostPanelExpanded;

    if (!isExpanded) {
      return `
          <div class="settings-card" style="padding:11px 13px;cursor:pointer;" onclick="toggleAddHostPanel()">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;">
                  <span style="font-size:13.5px;font-weight:700;color:var(--text);">➕ 添加电脑</span>
                  <span style="font-family:var(--mono);font-size:11.5px;font-weight:700;padding:2px 6px;border-radius:6px;background:var(--primary-soft);color:var(--primary);">${esc(code)}</span>
                </div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ⏳ ${remainMin}m有效 · 已连 ${joinedCount} 台 · 点此展开命令
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                <button class="pill-action-btn primary" style="padding:5px 9px;font-size:11.5px;" onclick="event.stopPropagation(); copyCodeText('${escUriJsStr(oneLineCmd)}', '📋 一行接入命令已复制！到电脑终端粘贴回车即可')">
                  📋 复制命令
                </button>
                <button class="pill-action-btn" style="padding:5px 8px;font-size:11.5px;" onclick="event.stopPropagation(); openPairingCodeSheet()">
                  📱 扫码
                </button>
                <span style="font-size:12px;color:var(--muted);padding-left:2px;">▾</span>
              </div>
            </div>
          </div>
        `;
    }

    const firstTimeStepsHtml = isEmptyState || !hasHosts ? `
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:12px;font-size:11.5px;line-height:1.4;">
          <div style="padding:7px 8px;border-radius:9px;background:var(--primary-soft);border:1px solid var(--border);color:var(--primary);font-weight:700;">
            ① 终端执行命令<br/><span style="font-weight:500;font-size:11px;color:var(--text-secondary);">复制下方一行命令</span>
          </div>
          <div style="padding:7px 8px;border-radius:9px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>② 自动连上刷新</strong><br/><span style="font-size:11px;color:var(--muted);">无需重启或手填</span>
          </div>
          <div style="padding:7px 8px;border-radius:9px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>③ 手机扫码遥控</strong><br/><span style="font-size:11px;color:var(--muted);">免输密码直接进</span>
          </div>
        </div>
      ` : '';

    return `
        <div class="settings-card" style="padding:15px;${isEmptyState ? 'max-width:440px;margin:20px auto;text-align:left;border:1.5px solid var(--primary);' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div style="font-size:14.5px;font-weight:800;color:var(--text);">
                ${isEmptyState ? '💻 本机未接入 · 3 步开启手机远控' : '➕ 添加电脑（凭配对码加入，无需主密码）'}
              </div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                每台电脑独立凭证可单机吊销；有效期内可连加多台电脑
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="pill-action-btn" style="font-size:11.5px;padding:4px 9px;" onclick="refreshEnrollmentCode()">
                🔄 换码
              </button>
              ${!forceExpanded && !isEmptyState && hasHosts ? `
                <button class="pill-action-btn" style="font-size:11.5px;padding:4px 9px;" onclick="toggleAddHostPanel()">
                  ▴ 收起
                </button>
              ` : ''}
            </div>
          </div>

          ${firstTimeStepsHtml}

          <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <div style="flex:1;min-width:110px;padding:7px 10px;border-radius:10px;background:var(--primary-soft);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">当前电脑配对码</div>
              <div style="font-family:var(--mono);font-size:16px;font-weight:800;color:var(--primary);letter-spacing:1.2px;margin-top:2px;">${esc(code)}</div>
            </div>
            <div style="padding:7px 10px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">剩余有效期</div>
              <div style="font-size:13px;font-weight:700;color:var(--text);margin-top:3px;">⏳ ${remainMin} 分钟</div>
            </div>
            <div style="padding:7px 10px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">本码已加入</div>
              <div style="font-size:13px;font-weight:700;color:var(--green);margin-top:3px;">💻 ${joinedCount} 台</div>
            </div>
          </div>

          <div style="display:flex;gap:6px;margin-bottom:8px;">
            <button
              type="button"
              class="pill-action-btn ${!isWinTab ? 'primary' : ''}"
              style="font-size:11.5px;padding:4px 10px;"
              onclick="setAddHostOsTab('unix')"
            >🍎 Mac / Linux</button>
            <button
              type="button"
              class="pill-action-btn ${isWinTab ? 'primary' : ''}"
              style="font-size:11.5px;padding:4px 10px;"
              onclick="setAddHostOsTab('win')"
            >🪟 Windows (PowerShell)</button>
          </div>

          <div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">
            ${isWinTab
              ? '在 Windows PowerShell 粘贴执行这一行（自动安装、无黑窗后台常驻、开机自启）：'
              : '在电脑终端执行这一行命令（自动安装、自动连上、开机自启）：'}
          </div>
          <div
            style="font-family:var(--mono);font-size:11.5px;line-height:1.45;padding:9px 11px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);word-break:break-all;margin-bottom:10px;user-select:all;"
          >${esc(oneLineCmd)}</div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="pill-action-btn primary" onclick="copyCodeText('${escUriJsStr(oneLineCmd)}', '📋 一行接入命令已复制！到电脑终端粘贴回车即可')">
              📋 复制${isWinTab ? ' Windows ' : ''}一行安装命令
            </button>
            <button class="pill-action-btn" onclick="copyCodeText('${escUriJsStr(npxSetupCmd)}', '📋 跨平台 npx setup 命令已复制')">
              ⚡ 复制 npx setup 命令
            </button>
            <button class="pill-action-btn" onclick="copyCodeText('${escUriJsStr(localRepoCmd)}', '📋 本地仓库接入命令已复制')">
              📋 已克隆仓库用此条
            </button>
            <button class="pill-action-btn" onclick="openPairingCodeSheet()">
              📱 手机扫码登录
            </button>
          </div>
        </div>
      `;
  }

  async function refreshEnrollmentCode() {
    try {
      const res = await apiFetch('/api/hosts/enrollment', {
        method: 'POST',
        body: JSON.stringify({ forceNew: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok && data.enrollment) {
        getHubState().enrollment = data.enrollment;
        invalidateSettingsKey();
        renderAll();
        showToast('🔄 已生成新的电脑配对码（15 分钟有效）');
      }
    } catch (err) {
      showToast('❌ 刷新配对码失败：' + ((err && err.message) || err));
    }
  }

  async function revokeHostCredential(hostId, hostName) {
    if (!hostId) return;
    if (!confirmFn(`确定要吊销电脑「${hostName || hostId}」的独立访问凭证吗？\n吊销后该电脑将立即无法上报或拉取指令（其他电脑不受影响）。`)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/trust`, {
        method: 'POST',
        body: JSON.stringify({ action: 'revoke' }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        showToast(`🚫 已吊销「${hostName || hostId}」的独立凭证`);
        invalidateSettingsKey();
        void fetchState();
      } else {
        showToast('❌ 吊销失败：' + (data?.error || '请重试'));
      }
    } catch (err) {
      showToast('❌ 吊销失败：' + ((err && err.message) || err));
    }
  }

  async function unrevokeHostCredential(hostId, hostName) {
    if (!hostId) return;
    try {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/trust`, {
        method: 'POST',
        body: JSON.stringify({ action: 'unrevoke' }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        showToast(`✅ 已解除「${hostName || hostId}」的吊销状态`);
        invalidateSettingsKey();
        void fetchState();
      }
    } catch (err) {
      showToast('❌ 操作失败：' + ((err && err.message) || err));
    }
  }

  async function activateFeishuHost(hostId) {
    await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/activate`, { method: 'POST' });
    showToast('🎯 已切换飞书主控电脑');
    setTimeout(fetchState, 400);
  }

  async function toggleHostRemoteMode(hostId, enable) {
    const host = (getHubState().hosts || []).find(h => h.hostId === hostId);
    if (host && host.online === false) {
      showToast('❌ 该电脑当前离线，无法切换通知');
      return;
    }
    try {
      const res = await dispatchHostCommand(hostId, { type: 'remote_mode', active: enable });
      if (res && res.ok === false) {
        showToast('❌ ' + (res.error || '切换失败'));
        return;
      }
      if (host) host.remoteActive = enable;
      renderSettingsTab();
      showToast(enable ? '🔔 已开启飞书通知（2 小时无操作会自动关闭）' : '🔕 已关闭飞书通知');
      setTimeout(fetchState, 2500);
    } catch (err) {
      showToast('❌ 切换失败: ' + (err.message || err));
    }
  }

  async function promptChangePassword() {
    const next = promptFn('请输入新的总控台访问密码（至少 6 位）：');
    if (!next || next.trim().length < 6) return;
    const clean = next.trim();
    const res = await apiFetch('/api/auth/change-token', {
      method: 'POST',
      body: JSON.stringify({ newToken: clean }),
    });
    const data = await res.json();
    if (data.ok) {
      try { storage?.setItem('dsh_hub_token', clean); } catch { }
      showToast('✅ 访问密码已更新！请同步更新各电脑 ~/.dsh/feishu.env');
      renderSettingsTab();
    } else {
      showToast('❌ ' + (data.error || '修改失败'));
    }
  }

  function openMigrateWizard() {
    const hosts = getHubState().hosts || [];
    if (hosts.length < 2) {
      showToast('需要至少 2 台已接入的电脑才能互相迁移');
      return;
    }
    migSource = hosts[0].hostId;
    migTarget = hosts[1].hostId;
    renderMigrateWizard();
    openSheet('mobileSettingsSheet');
  }

  function renderMigrateWizard() {
    const hosts = getHubState().hosts || [];
    const srcObj = hosts.find(h => h.hostId === migSource) || hosts[0];
    const dstObj = hosts.find(h => h.hostId === migTarget) || hosts[1] || hosts[0];
    const body = documentRef?.getElementById('migrateWizardBody');
    if (!body) return;

    body.innerHTML = `
        <div class="form-label">1. 选择迁移方向</div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;">
          <div style="flex:1;padding:10px 12px;border-radius:12px;background:var(--subtle);border:1px solid var(--border);text-align:center;font-weight:700;font-size:14px;color:var(--text);">
            💻 ${esc(srcObj?.hostName || migSource)}
            <div style="font-size:11px;color:var(--muted);font-weight:400;margin-top:2px;">源电脑</div>
          </div>
          <button class="pill-action-btn" onclick="swapMigrateHosts()">⇄ 互换</button>
          <div style="flex:1;padding:10px 12px;border-radius:12px;background:var(--primary-soft);border:1px solid var(--border);text-align:center;font-weight:700;font-size:14px;color:var(--primary);">
            💻 ${esc(dstObj?.hostName || migTarget)}
            <div style="font-size:11px;color:var(--primary);font-weight:400;margin-top:2px;">目标电脑</div>
          </div>
        </div>

        <div class="form-label">2. 迁移选项</div>
        <label style="display:flex;align-items:center;gap:8px;padding:9px 0;font-size:14px;cursor:pointer;">
          <input type="checkbox" ${migSwitchFeishu ? 'checked' : ''} onchange="setMigSwitchFeishu(this.checked)" />
          <span>迁移完成后自动把飞书机器人切到目标电脑</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;padding:9px 0;font-size:14px;cursor:pointer;">
          <input type="checkbox" ${migWipeSource ? 'checked' : ''} onchange="setMigWipeSource(this.checked)" />
          <span>迁移后清空源电脑上的会话历史（保留飞书凭证）</span>
        </label>

        <button class="primary-block-btn" onclick="submitRealMigration()">🚀 开始一键加密迁移</button>
      `;
  }

  function swapMigrateHosts() {
    const tmp = migSource;
    migSource = migTarget;
    migTarget = tmp;
    renderMigrateWizard();
  }

  function setMigSwitchFeishu(val) {
    migSwitchFeishu = Boolean(val);
  }

  function setMigWipeSource(val) {
    migWipeSource = Boolean(val);
  }

  async function submitRealMigration() {
    closeSheet('mobileSettingsSheet');
    showToast('📦 已启动跨电脑加密迁移任务...');
    await apiFetch('/api/migrate', {
      method: 'POST',
      body: JSON.stringify({
        sourceHostId: migSource,
        targetHostId: migTarget,
        switchFeishu: migSwitchFeishu,
        wipeSource: migWipeSource,
      }),
    });
    setTimeout(fetchState, 1000);
  }

  function renderHostSheetList() {
    const hosts = getHubState().hosts || [];
    const currentHostId = getCurrentHostId();
    const totalCount = hosts.reduce((acc, h) => acc + ((h.bridgeState?.tasks || []).length), 0);
    const onlineCount = hosts.filter(h => isHostLiveOnline(h)).length;
    const countEl = documentRef?.getElementById('hostSheetCountLabel');
    if (countEl) {
      countEl.textContent = `${onlineCount}/${hosts.length} 台设备在线`;
    }
    const list = documentRef?.getElementById('hostOptionList');
    if (!list) return;
    list.innerHTML = [
      `<div class="host-option ${currentHostId === 'ALL_HOSTS' ? 'selected' : ''}" onclick="selectHost('ALL_HOSTS')">
          <div>
            <div style="font-weight:700;font-size:15px;color:var(--text);">🌐 全部电脑汇总</div>
            <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">一屏混排查看 ${hosts.length} 台电脑共 ${totalCount} 条会话</div>
          </div>
          <span style="font-size:13px;font-weight:600;color:var(--primary);">${currentHostId === 'ALL_HOSTS' ? '当前视图 ✓' : '切换 ›'}</span>
        </div>`,
      ...hosts.map(h => {
        const live = isHostLiveOnline(h);
        const statusDesc = live
          ? '在线待命'
          : `已离线 (${formatTime(h.lastSeen)})`;
        const feishuTag = h.isFeishuActive ? ' · 🎯 飞书主控' : '';
        return `
          <div class="host-option ${h.hostId === currentHostId ? 'selected' : ''}" style="${live ? '' : 'opacity:0.78;'}" onclick="selectHost('${escJsStr(h.hostId)}')">
            <div>
              <div style="font-weight:700;font-size:15px;color:var(--text);">${live ? '🟢' : '⚪'} ${esc(h.hostName)}</div>
              <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">${(h.bridgeState?.tasks || []).length} 条会话 · ${esc(statusDesc)}${feishuTag}</div>
            </div>
            <span style="font-size:13px;font-weight:600;color:var(--primary);">${h.hostId === currentHostId ? '当前设备 ✓' : '切换 ›'}</span>
          </div>
        `;
      }),
    ].join('');
  }

  function openHostSheet() {
    renderHostSheetList();
    openSheet('hostSheet');
  }

  function openTurboGuideSheet() {
    const hubState = getHubState();
    const hosts = hubState.hosts || [];
    const enrollCode = hubState.enrollment?.code || '配对码';
    const body = documentRef?.getElementById('turboGuideBody');
    if (!body) return;
    const oneStepCmd = `curl -fsSL ${locationRef.origin}/install.sh | bash -s -- --code ${enrollCode}`;

    body.innerHTML = `
        <div style="background:var(--green-soft);border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:14px;font-size:13px;color:var(--text);line-height:1.5;">
          <strong>🦀 Rust 原生极速引擎 + 双向 SSE 实时流 (dsh-turbo)</strong><br/>
          对 DeepSeek Harness / Antigravity IDE / Codex 本体 <strong>100% 零改动</strong>，通过只读监听日志文件末尾字节与 macOS 原生 CGEvent 按键注入，将延迟从 3~10 秒压至 <strong>&lt;200ms</strong>。
        </div>

        <div class="form-label">1. 已连接电脑极速引擎与权限状态</div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          ${hosts.map(h => {
      const tb = h.bridgeState?.turbo;
      const isTurbo = Boolean(tb?.enabled);
      const axOk = tb ? tb.accessibilityGranted !== false : false;
      return `
              <div style="border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--subtle);">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <strong style="font-size:14px;color:var(--text);">${h.online ? '🟢' : '⚪'} ${esc(h.hostName)}</strong>
                  <span style="font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:${isTurbo ? 'var(--green-soft)' : 'var(--amber-soft)'};color:${isTurbo ? 'var(--green)' : 'var(--amber)'};">
                    ${esc(tb?.engineLabel || '🐢 标准轮询模式')}
                  </span>
                </div>
                ${h.platform === 'win32'
                  ? `<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">Windows 模式：无需 macOS 辅助功能权限，通过原生协议与后台服务运行。</div>`
                  : `<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
                  辅助功能遥控权限：${axOk ? '<span style="color:var(--green);font-weight:600;">✅ 已授权 (支持 1ms 审批点击)</span>' : '<span style="color:var(--amber);font-weight:600;">⚠️ 待开启或待升级</span>'}
                </div>`}
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button class="pill-action-btn primary" style="font-size:12px;padding:5px 11px;" onclick="upgradeHostTurbo('${escJsStr(h.hostId)}')">
                    🚀 远程一键升级/刷新极速引擎
                  </button>
                  ${h.platform === 'win32' ? '' : `<button class="pill-action-btn" style="font-size:12px;padding:5px 11px;" onclick="requestHostAxPermission('${escJsStr(h.hostId)}')">
                    🔓 在电脑弹出辅助功能授权框
                  </button>`}
                </div>
              </div>
            `;
    }).join('') || `<div style="padding:14px;text-align:center;color:var(--muted);font-size:13px;">暂未检测到已接入的电脑</div>`}
        </div>

        <div class="form-label">2. 如何让手机遥控最流畅最快（3 步指南）</div>
        <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:var(--text-secondary);line-height:1.55;margin-bottom:14px;">
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>① 一步命令接入（支持 macOS / Linux / Windows）</strong><br/>
            macOS / Linux 运行一键脚本自动挂载 <code>dsh-turbo</code> 预编译 Rust 加速模块；Windows 可在 PowerShell 运行 <code>irm ${esc(locationRef.origin)}/install.ps1 | iex</code> 或跨平台 <code>npx pocketagents setup --url ${esc(locationRef.origin)} --code ${esc(enrollCode)}</code>。<br/>
            <button class="pill-action-btn" style="margin-top:6px;font-size:11.5px;padding:4px 10px;" onclick="copyCodeText('${escUriJsStr(oneStepCmd)}')">📋 复制 macOS/Linux 接入命令</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>② macOS 勾选「辅助功能」权限（Windows 无需此步骤）</strong><br/>
            若 macOS 手机点审批时电脑未自动响应，点上方「🔓 在电脑弹出辅助功能授权框」打开开关；Windows 直接通过原生协议与后台服务运行，无需额外授权。
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>③ iPhone Safari 添加到主屏幕 + 开启锁屏推送</strong><br/>
            在 Safari 点底部「分享 → 添加到主屏幕」，从桌面独立图标打开并开启锁屏推送，获得原生 App 级全屏帧率与锁屏秒级提醒。
          </div>
        </div>
      `;
    openSheet('turboGuideSheet');
  }

  async function requestHostAxPermission(hostId) {
    showToast('🔓 正在电脑端弹出 macOS 辅助功能授权窗口...');
    await dispatchHostCommand(hostId, { type: 'request_ax_permission' });
    setTimeout(fetchState, 400);
    setTimeout(() => {
      if (documentRef?.getElementById('turboGuideSheet')?.classList.contains('open')) openTurboGuideSheet();
    }, 900);
  }

  function dismissChatAgyCliBanner(hostId) {
    if (hostId) dismissedAgyCliBannerHosts.add(hostId);
    const el = documentRef?.getElementById('chatAgyCliBanner');
    if (el) {
      el.style.display = 'none';
      el.dataset.agySig = '';
    }
  }

  async function installHostAgyCli(hostId, hostName = '') {
    const label = hostName || hostId;
    const prevHost = (getHubState().hosts || []).find(h => h.hostId === hostId);
    const prevInstallError = String(prevHost?.bridgeState?.antigravityStatus?.installError || '').trim();
    const prevStatusUpdatedAt = Number(prevHost?.bridgeState?.antigravityStatus?.updatedAt || 0);
    installingAgyCliMap[hostId] = now();
    invalidateSettingsKey();
    if (getCurrentTab() === 'settings') renderSettingsTab();
    if (getActiveSessionId()) renderActiveChatStage();
    showToast(`⚡ 正在向「${label}」下发官方 agy CLI 安装指令...`);
    let dispatchOk = false;
    try {
      const cmdRes = await dispatchHostCommand(hostId, { type: 'install_agy_cli' });
      if (cmdRes && cmdRes.ok === false) {
        delete installingAgyCliMap[hostId];
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (getActiveSessionId()) renderActiveChatStage();
        showToast(`⚠️ 下发安装指令失败：${cmdRes.error || '请刷新重试'}`);
        return;
      }
      dispatchOk = true;
    } catch (err) {
      delete installingAgyCliMap[hostId];
      invalidateSettingsKey();
      if (getCurrentTab() === 'settings') renderSettingsTab();
      if (getActiveSessionId()) renderActiveChatStage();
      showToast(`⚠️ 下发安装指令异常：${(err && err.message) || '网络异常，请重试'}`);
      return;
    }
    if (!dispatchOk) return;
    const startWait = now();
    let seenInstalling = false;
    const pollInstall = async () => {
      await fetchState({ silent: true, forceFresh: true });
      const updatedHost = (getHubState().hosts || []).find(h => h.hostId === hostId);
      const st = updatedHost?.bridgeState?.antigravityStatus;
      if (st?.installing) seenInstalling = true;
      const doneResult = (updatedHost?.recentResults || []).find(
        r => (r.type === 'install_agy_cli' || r.type === 'install_agy_cli_done') && Number(r.at || 0) >= startWait - 5000
      );
      if (st && !st.installing) {
        if (st.hasCli) {
          delete installingAgyCliMap[hostId];
          invalidateSettingsKey();
          if (getCurrentTab() === 'settings') renderSettingsTab();
          if (getActiveSessionId()) renderActiveChatStage();
          showToast(
            st.needsCliLogin
              ? `✅ 「${label}」已装好 agy CLI！请在电脑浏览器点一次 Google 登录确认`
              : `✅ 「${label}」已安装官方 agy CLI，ACP 直连通道已启用！`
          );
          return;
        }
        const curErr = String(st.installError || '').trim();
        const isFreshError = Boolean(
          (doneResult && doneResult.ok === false)
          || (curErr && (seenInstalling || Number(st.updatedAt || 0) > prevStatusUpdatedAt || curErr !== prevInstallError))
        );
        if (isFreshError) {
          delete installingAgyCliMap[hostId];
          invalidateSettingsKey();
          if (getCurrentTab() === 'settings') renderSettingsTab();
          if (getActiveSessionId()) renderActiveChatStage();
          showToast(`⚠️ 「${label}」安装失败：${curErr || doneResult?.error || '请检查网络或代理'}`);
          return;
        }
      }
      if (now() - startWait < 180000) {
        setTimeout(pollInstall, 2500);
      } else {
        delete installingAgyCliMap[hostId];
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (getActiveSessionId()) renderActiveChatStage();
        showToast(`⏳ 「${label}」后台安装耗时较长，请稍后刷新查看结果`);
      }
    };
    setTimeout(pollInstall, 3000);
  }

  async function loginHostAgyCli(hostId, hostName = '') {
    const label = hostName || hostId;
    showToast(`🔑 正在「${label}」打开官方 agy 登录授权页，请在电脑确认 Google 登录...`);
    try {
      await dispatchHostCommand(hostId, { type: 'login_agy_cli' });
    } catch { }
    setTimeout(() => fetchState({ silent: true, forceFresh: true }), 2500);
    setTimeout(() => fetchState({ silent: true, forceFresh: true }), 8000);
  }

  async function upgradeHostTurbo(hostId, hostName = '') {
    const label = hostName || hostId;
    upgradingHostMap[hostId] = now();
    invalidateSettingsKey();
    if (getCurrentTab() === 'settings') renderSettingsTab();
    if (getActiveSessionId()) renderActiveChatStage();
    showToast(`🚀 正在为「${label}」拉取最新代码并自动热重启守护进程...`);
    let dispatchErr = '';
    try {
      const dispatchRes = await dispatchHostCommand(hostId, { type: 'upgrade_turbo' });
      if (dispatchRes && dispatchRes.ok === false) {
        dispatchErr = String(dispatchRes.error || '电脑暂未响应');
      }
    } catch (err) {
      dispatchErr = String(err?.message || err || '请求发送失败');
    }
    if (dispatchErr) {
      delete upgradingHostMap[hostId];
      invalidateSettingsKey();
      if (getCurrentTab() === 'settings') renderSettingsTab();
      if (getActiveSessionId()) renderActiveChatStage();
      showToast(`⚠️ 电脑「${label}」升级失败：${dispatchErr}`);
      return;
    }
    const startWait = now();
    const pollUpgrade = async () => {
      await fetchState({ silent: true, forceFresh: true });
      const hubState = getHubState();
      const targetVer = String(hubState.build?.version || hubState.version || '0.5.1').trim();
      const updatedHost = (hubState.hosts || []).find(h => h.hostId === hostId);
      const curVer = String(updatedHost?.bridgeState?.agentVersion || '').trim();
      if (curVer && compareSemver(curVer, targetVer) >= 0) {
        delete upgradingHostMap[hostId];
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (getActiveSessionId()) renderActiveChatStage();
        if (documentRef?.getElementById('turboGuideSheet')?.classList.contains('open')) openTurboGuideSheet();
        showToast(`✅ 电脑「${label}」已升级至最新版本 v${targetVer}！`);
        return;
      }
      const failedResult = (updatedHost?.recentResults || []).find(
        r => (r?.type === 'upgrade_turbo' || r?.type === 'upgrade_agent') && r?.ok === false && Number(r?.at || 0) >= startWait - 2000,
      );
      if (failedResult) {
        delete upgradingHostMap[hostId];
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (getActiveSessionId()) renderActiveChatStage();
        showToast(`⚠️ 电脑「${label}」升级失败：${failedResult.error || failedResult.message || '请稍后重试'}`);
        return;
      }
      if (now() - startWait < 95000) {
        setTimeout(pollUpgrade, 2000);
      } else {
        delete upgradingHostMap[hostId];
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (getActiveSessionId()) renderActiveChatStage();
        if (documentRef?.getElementById('turboGuideSheet')?.classList.contains('open')) openTurboGuideSheet();
        showToast(`⏳ 电脑「${label}」仍在后台拉取更新，稍后下拉刷新即可查看最新版本号`);
      }
    };
    setTimeout(pollUpgrade, 2000);
  }

  async function _dispatchPermissionPolicyChange(hostId, cmdPayload, { confirmTurboMsg = '', successMsg = '' } = {}) {
    const hubState = getHubState();
    const host = (hubState.hosts || []).find(h => h.hostId === hostId);
    if (!host) {
      showToast('⚠️ 未找到目标电脑，请刷新后重试');
      return { ok: false };
    }
    const isEn = getLangPref() === 'en';
    if (cmdPayload.mode === 'turbo') {
      const msg = confirmTurboMsg || (isEn
        ? 'Enable Full Auto (Turbo)? AI tool commands under this scope will execute automatically without asking for approval. Continue?'
        : '确认开启「🚀 全自动」？开启后该范围内的 AI 工具命令将直接自动放行、不再弹手机确认（仍保留多选/人工决策弹窗）。是否继续？');
      if (!confirmFn(msg)) {
        invalidateSettingsKey();
        if (getCurrentTab() === 'settings') renderSettingsTab();
        if (documentRef?.getElementById('conversationPermSheet')?.classList.contains('open')) {
          renderConversationPermissionSheet();
        }
        return { ok: false, cancelled: true };
      }
    }

    host.bridgeState = host.bridgeState && typeof host.bridgeState === 'object'
      ? host.bridgeState
      : { tasks: [], approvals: [], workspaces: [] };
    const prevPolicy = host.bridgeState.permissionPolicy
      ? JSON.parse(JSON.stringify(host.bridgeState.permissionPolicy))
      : null;

    host.bridgeState.permissionPolicy = applyOptimisticPermissionPolicy(prevPolicy, cmdPayload, now());
    const rerenderAllTargets = () => {
      invalidateSettingsKey();
      if (getCurrentTab() === 'settings') renderSettingsTab();
      if (getActiveSessionId()) renderActiveChatStage();
      if (documentRef?.getElementById('conversationPermSheet')?.classList.contains('open')) {
        renderConversationPermissionSheet();
      }
    };
    rerenderAllTargets();

    let res = null;
    try {
      res = await dispatchHostCommand(hostId, {
        type: 'set_permission_policy',
        ...cmdPayload,
      });
    } catch (err) {
      host.bridgeState.permissionPolicy = prevPolicy;
      rerenderAllTargets();
      showToast(`❌ 同步审批档位失败：${err?.message || err}`);
      return { ok: false };
    }

    if (!res || res.ok === false) {
      host.bridgeState.permissionPolicy = prevPolicy;
      rerenderAllTargets();
      showToast(`❌ 同步审批档位失败：${res?.error || '电脑端未响应'}`);
      return { ok: false };
    }

    showToast(successMsg || '✅ 已同步到电脑端并即时生效');
    const cmdId = res?.command?.id;
    if (cmdId) {
      void (async () => {
        for (let i = 0; i < 16; i += 1) {
          await new Promise(r => setTimeout(r, i < 8 ? 220 : 600));
          try {
            const pollResp = await apiFetch(`/api/commands/${encodeURIComponent(cmdId)}`);
            const data = await pollResp.json();
            if (data?.ready || data?.command?.status === 'completed') {
              const liveHost = (getHubState().hosts || []).find(h => h.hostId === hostId);
              if (data.result?.ok === false) {
                if (liveHost?.bridgeState) liveHost.bridgeState.permissionPolicy = prevPolicy;
                rerenderAllTargets();
                showToast(`⚠️ 电脑端保存档位失败：${data.result.error || '请升级客户端后重试'}`);
              } else if (data.result?.permissionPolicy && liveHost?.bridgeState) {
                liveHost.bridgeState.permissionPolicy = data.result.permissionPolicy;
                rerenderAllTargets();
              }
              return;
            }
          } catch { }
        }
        await fetchState({ silent: true, forceFresh: true }).catch(() => {});
        rerenderAllTargets();
      })();
    } else {
      void fetchState({ silent: true, forceFresh: true }).catch(() => {});
    }
    return { ok: true };
  }

  async function setHostPermissionMode(hostId, mode, hostName = '') {
    const cleanMode = normalizeWebPermissionMode(mode, { fallback: 'strict' });
    const meta = getPermissionModeMeta(cleanMode);
    const label = hostName || hostId;
    return await _dispatchPermissionPolicyChange(
      hostId,
      { scope: 'host', mode: cleanMode },
      {
        confirmTurboMsg: `确认把「${label}」默认审批档位设为「🚀 全自动」？\n\n这台电脑上未单独设置的工具将全部免审批自动执行命令，请确认仅在可信开发环境使用。`,
        successMsg: `✅ 「${label}」默认档已切换为 ${meta.fullLabel}`,
      },
    );
  }

  async function setHarnessPermissionMode(hostId, harness, mode, harnessLabel = '') {
    const cleanMode = normalizeWebPermissionMode(mode, { allowInherit: true });
    const label = harnessLabel || getHarnessDisplayName(harness);
    const meta = cleanMode === 'inherit' ? null : getPermissionModeMeta(cleanMode);
    return await _dispatchPermissionPolicyChange(
      hostId,
      { scope: 'harness', harness, mode: cleanMode },
      {
        confirmTurboMsg: `确认把本机「${label}」设为「🚀 全自动」？\n\n此后这台电脑上 ${label} 的命令与文件修改将免审批自动执行（仍可在具体某条敏感对话里单独拧紧为严格）。`,
        successMsg: cleanMode === 'inherit'
          ? `✅ 「${label}」已恢复跟随本机默认档`
          : `✅ 「${label}」已单独设为 ${meta.fullLabel}`,
      },
    );
  }

  async function setConversationPermissionMode(hostId, conversationId, harness, mode) {
    const cleanMode = normalizeWebPermissionMode(mode, { allowInherit: true });
    const meta = cleanMode === 'inherit' ? null : getPermissionModeMeta(cleanMode);
    return await _dispatchPermissionPolicyChange(
      hostId,
      { scope: 'conversation', conversationId, harness, mode: cleanMode },
      {
        confirmTurboMsg: '确认仅对当前这一条对话开启「🚀 全自动」？\n\n只影响本条对话，不影响本机其他对话；后续该对话中的工具命令将自动放行。',
        successMsg: cleanMode === 'inherit'
          ? '✅ 本对话已恢复跟随工具/本机设置'
          : `✅ 当前对话已单独设为 ${meta.fullLabel}`,
      },
    );
  }

  async function clearConversationAlwaysAllow(hostId, conversationId, harness, familyKey = '') {
    const famLabel = familyKey ? formatAlwaysAllowFamilyLabel(familyKey) : '';
    return await _dispatchPermissionPolicyChange(
      hostId,
      { scope: 'clear_always_allow', conversationId, harness, ...(familyKey ? { familyKey } : {}) },
      {
        successMsg: famLabel
          ? `✅ 已撤销本对话「${famLabel}」自动放行规则`
          : '✅ 已清空本对话所有「始终允许」命令白名单',
      },
    );
  }

  function renderConversationPermissionSheet(explicitSessionId = '') {
    const bodyEl = documentRef?.getElementById('conversationPermBody');
    if (!bodyEl) return false;
    const targetSid = explicitSessionId || getActiveSessionId();
    const found = targetSid ? findSessionGlobal(targetSid) : null;
    if (!found || !found.session || !found.host) {
      bodyEl.innerHTML = `<div style="padding:16px;text-align:center;color:var(--muted);font-size:13px;">当前未选中有效会话</div>`;
      return false;
    }
    const { session: s, host: h } = found;
    const isHostLive = isHostLiveOnline(h);
    const eff = resolveWebEffectivePermissionPolicy(h.bridgeState?.permissionPolicy, {
      harness: s.harness,
      conversationId: s.id,
    });
    const harnessLabel = getHarnessDisplayName(s.harness);
    const inheritedMeta = getPermissionModeMeta(eff.inheritedMode);
    const inheritedSourceText = eff.inheritedSource === 'harness'
      ? `当前 ${harnessLabel} 设为「${inheritedMeta.fullLabel}」`
      : `当前本机默认设为「${inheritedMeta.fullLabel}」`;
    const activeChoice = eff.conversationMode || 'inherit';
    const disabledAttr = !isHostLive ? 'disabled' : '';

    const options = [
      {
        value: 'inherit',
        title: '🔗 跟随工具 / 本机设置',
        desc: inheritedSourceText,
      },
      {
        value: 'strict',
        title: '🛡️ 本对话严格审批（临时拧紧）',
        desc: '哪怕本机或工具开了全自动，这条敏感对话依然每条命令都发手机确认',
      },
      {
        value: 'sandbox_auto',
        title: '⚡ 本对话沙箱自动',
        desc: '项目内读写、单测与构建自动放行；联网、越界或高危命令仍弹手机确认',
      },
      {
        value: 'turbo',
        title: '🚀 本对话全自动（临时放开）',
        desc: '本机保持严格时，也可只给这一条测试对话放开自动执行',
      },
    ];

    const familiesHtml = eff.alwaysAllowFamilies.length > 0
      ? `
        <div class="perm-sheet-families">
          <div class="perm-sheet-families-head">
            <span>✅ 本对话已记住的「始终允许」命令 (${eff.alwaysAllowFamilies.length})</span>
            <button type="button" class="perm-sheet-clear-btn" onclick="clearConversationAlwaysAllow('${escJsStr(h.hostId)}', '${escJsStr(s.id)}', '${escJsStr(s.harness)}', '')" ${disabledAttr}>全部撤销</button>
          </div>
          <div class="perm-sheet-family-chips">
            ${eff.alwaysAllowFamilies.map(fam => `
              <button type="button" class="perm-family-chip" onclick="clearConversationAlwaysAllow('${escJsStr(h.hostId)}', '${escJsStr(s.id)}', '${escJsStr(s.harness)}', '${escJsStr(fam)}')" ${disabledAttr}>
                <code>${esc(formatAlwaysAllowFamilyLabel(fam))}</code>
                <span class="perm-family-x">×</span>
              </button>
            `).join('')}
          </div>
        </div>
      `
      : '';

    bodyEl.innerHTML = `
      <div class="perm-sheet-sub">
        仅对「<strong>${esc(s.title || s.id)}</strong>」这一条对话生效，不影响「${esc(h.hostName)}」上的其他对话
        ${!isHostLive ? '<div style="color:var(--red);margin-top:4px;">⚪ 该电脑当前离线，恢复在线后可切换</div>' : ''}
      </div>
      <div class="perm-sheet-options">
        ${options.map(opt => {
          const isSelected = activeChoice === opt.value;
          return `
            <button
              type="button"
              class="perm-sheet-opt ${isSelected ? 'selected' : ''}"
              onclick="setConversationPermissionMode('${escJsStr(h.hostId)}', '${escJsStr(s.id)}', '${escJsStr(s.harness)}', '${opt.value}')"
              ${disabledAttr}
            >
              <div class="perm-sheet-opt-main">
                <div class="perm-sheet-opt-title">${esc(opt.title)}</div>
                <div class="perm-sheet-opt-desc">${esc(opt.desc)}</div>
              </div>
              <span class="${isSelected ? 'perm-sheet-check' : 'perm-sheet-radio'}">${isSelected ? '✓' : ''}</span>
            </button>
          `;
        }).join('')}
      </div>
      ${familiesHtml}
      <div class="perm-sheet-note">
        <strong>🎯 生效优先级：</strong>单条对话 &gt; 按工具设置 &gt; 本机默认。切换后免重启、立即生效。
      </div>
    `;
    if (getLangPref() === 'en' && typeof applyLangToDom === 'function') {
      applyLangToDom(bodyEl, 'en');
    }
    return true;
  }

  function openConversationPermissionSheet(explicitSessionId = '') {
    if (renderConversationPermissionSheet(explicitSessionId)) {
      openSheet('conversationPermSheet');
    }
  }

  return {
    upgradingHostMap,
    installingAgyCliMap,
    dismissedAgyCliBannerHosts,
    toggleAddHostPanel,
    setAddHostOsTab,
    toggleHostSettingsCard,
    renderAddHostPanelHtml,
    refreshEnrollmentCode,
    revokeHostCredential,
    unrevokeHostCredential,
    activateFeishuHost,
    toggleHostRemoteMode,
    promptChangePassword,
    openMigrateWizard,
    renderMigrateWizard,
    swapMigrateHosts,
    setMigSwitchFeishu,
    setMigWipeSource,
    submitRealMigration,
    renderHostSheetList,
    openHostSheet,
    openTurboGuideSheet,
    requestHostAxPermission,
    dismissChatAgyCliBanner,
    installHostAgyCli,
    loginHostAgyCli,
    upgradeHostTurbo,
    setHostPermissionMode,
    setHarnessPermissionMode,
    setConversationPermissionMode,
    clearConversationAlwaysAllow,
    renderConversationPermissionSheet,
    openConversationPermissionSheet,
  };
}
