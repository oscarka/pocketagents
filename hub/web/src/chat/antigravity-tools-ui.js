import { esc, escJsStr, safeExternalHref } from '../utils/format.ts';
import { formatPluginCatalogMeta } from '../utils/markdown.ts';
import { applyLangToDom } from '../utils/i18n.js';
import { isHostLiveOnline } from '../utils/session-labels.js';
import { sleepMs } from '../media/file-preview-controller.js';

export function findHostAntigravityPlugin(host, { catalogId = '', dir = '', sidecarId = '' } = {}) {
  const plugins = Array.isArray(host?.bridgeState?.antigravityPlugins)
    ? host.bridgeState.antigravityPlugins
    : [];
  if (plugins.length === 0) return null;
  const cleanCatalog = String(catalogId || '').trim().toLowerCase();
  const cleanDir = String(dir || '').trim().toLowerCase();
  const cleanSidecar = String(sidecarId || '').trim().toLowerCase();
  const sidecarPlugin = cleanSidecar ? cleanSidecar.split('/')[0] : '';
  const catalogSlug = cleanCatalog ? (cleanCatalog.split('/').filter(Boolean).pop() || '') : '';

  return plugins.find(p => {
    if (!p) return false;
    const pDir = String(p.dir || '').trim().toLowerCase();
    const pName = String(p.name || '').trim().toLowerCase();
    const pCat = String(p.catalogId || '').trim().toLowerCase();
    if (cleanCatalog && pCat && pCat === cleanCatalog) return true;
    if (cleanDir && (pDir === cleanDir || pName === cleanDir)) return true;
    if (sidecarPlugin && (pDir === sidecarPlugin || pName === sidecarPlugin)) return true;
    if (catalogSlug && (pDir === catalogSlug || pName === catalogSlug)) return true;
    return false;
  }) || null;
}

export function createAntigravityToolsController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    getLangPref = () => 'zh',
    getLastRenderedUserMessages = () => ({}),
    getNormalizedSessions = () => [],
    findSessionGlobal = () => null,
    hydratedWireTranscriptBySession = new Map(),
    expandedTranscriptBySession = new Map(),
    hostHydratedSessionRevBySession = new Map(),
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    dispatchHostCommand = async () => ({ ok: false }),
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    openChat = () => {},
    writeComposerDraftValue = () => {},
    autoGrowComposer = () => {},
    invalidateChatKey = () => {},
    renderAll = () => {},
    showToast = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    now = () => Date.now(),
  } = deps;

  let activePluginDetailSpec = null;
  let togglingPluginKey = '';
  let uninstallingPluginKey = '';
  let activeGithubInstallState = null;
  let activeRevertState = null;

  function hydrateAntigravityPluginCards(host, containerEl) {
    if (!containerEl) return;
    const plugins = Array.isArray(host?.bridgeState?.antigravityPlugins)
      ? host.bridgeState.antigravityPlugins
      : null;
    const hasSyncedList = Array.isArray(plugins) && plugins.length > 0;

    containerEl.querySelectorAll('.md-plugin-card[data-plugin-catalog-id]').forEach(cardEl => {
      const catId = cardEl.getAttribute('data-plugin-catalog-id') || '';
      if (!catId) return;
      const matched = hasSyncedList ? findHostAntigravityPlugin(host, { catalogId: catId }) : null;
      const nameEl = cardEl.querySelector('.md-plugin-card-name');
      const badgeEl = cardEl.querySelector('[data-plugin-status-badge]');
      const subEl = cardEl.querySelector('[data-plugin-card-sub]');
      if (matched) {
        if (nameEl && matched.displayName) nameEl.textContent = matched.displayName;
        if (badgeEl) {
          badgeEl.classList.remove('installed-on', 'installed-off', 'not-installed');
          badgeEl.classList.add(matched.enabled ? 'installed-on' : 'installed-off');
          const verTag = matched.version ? ` v${matched.version}` : '';
          badgeEl.textContent = matched.enabled ? `✅ 已安装 · 已启用${verTag}` : `⏸ 已安装 · 已停用${verTag}`;
        }
        if (subEl) {
          subEl.textContent = matched.description || `${matched.dir} · 点此查看详情或远程开关`;
        }
      } else if (hasSyncedList) {
        if (badgeEl) {
          badgeEl.classList.remove('installed-on', 'installed-off', 'not-installed');
          badgeEl.classList.add('not-installed');
          badgeEl.textContent = '未安装 · 电脑端添加';
        }
        if (subEl) {
          subEl.textContent = `${catId} · 需在电脑端 Antigravity IDE 添加并授权登录`;
        }
      }
    });

    containerEl.querySelectorAll('.md-plugin-chip[data-plugin-dir]').forEach(chipEl => {
      const dir = chipEl.getAttribute('data-plugin-dir') || '';
      const stateEl = chipEl.querySelector('[data-plugin-chip-state]');
      if (!dir || !stateEl) return;
      const matched = hasSyncedList ? findHostAntigravityPlugin(host, { dir }) : null;
      if (matched) {
        stateEl.classList.remove('on', 'off');
        stateEl.classList.add(matched.enabled ? 'on' : 'off');
        stateEl.textContent = matched.enabled ? '已启用' : '已停用';
      } else {
        stateEl.classList.remove('on', 'off');
        stateEl.textContent = '';
      }
    });
  }

  function renderAntigravityPluginSheetBody() {
    const bodyEl = documentRef?.getElementById('pluginDetailBody');
    const titleEl = documentRef?.getElementById('pluginDetailSheetTitle');
    if (!bodyEl || !activePluginDetailSpec) return;

    const hubState = getHubState();
    const spec = activePluginDetailSpec;
    const found = findSessionGlobal(spec.sessionId || getActiveSessionId());
    const host = found?.host || (hubState.hosts || []).find(h => h.hostId === spec.hostId) || (hubState.hosts || [])[0] || null;
    const hostId = host?.hostId || spec.hostId || '';
    const hostName = host?.hostName || hostId || '电脑端';
    const hostOnline = Boolean(host && isHostLiveOnline(host));
    const matched = findHostAntigravityPlugin(host, spec);
    const catalogMeta = spec.catalogId ? formatPluginCatalogMeta(spec.catalogId) : null;
    const sidecarPath = String(spec.sidecarId || '').trim();
    const fallbackName = matched?.displayName || catalogMeta?.displayName || spec.label || spec.dir || sidecarPath || 'Antigravity 插件';

    if (titleEl) {
      titleEl.textContent = `🧩 ${fallbackName}`;
    }

    const busyKey = matched ? `${hostId}:${matched.dir}` : '';
    const isToggling = Boolean(busyKey && togglingPluginKey === busyKey);
    const isUninstalling = Boolean(busyKey && uninstallingPluginKey === busyKey);
    const hasPluginInventory = Array.isArray(host?.bridgeState?.antigravityPlugins);

    if (matched) {
      const statusBadge = matched.enabled
        ? `<span class="md-plugin-card-badge installed-on">🟢 已启用</span>`
        : `<span class="md-plugin-card-badge installed-off">⚪ 已停用</span>`;
      const sourceText = matched.isBuiltin
        ? '内置插件'
        : matched.marketplace
          ? `${matched.marketplace}`
          : '本机已安装插件';
      const skillsHtml = Array.isArray(matched.skills) && matched.skills.length > 0
        ? `<div style="font-size:12px;font-weight:700;color:var(--text);">⚡ 包含技能 (${matched.skills.length})</div>
           <div class="plugin-detail-pills">${matched.skills.map(sk => `<span class="plugin-detail-pill">${esc(sk)}</span>`).join('')}</div>`
        : '';
      const mcpHtml = Array.isArray(matched.mcpServers) && matched.mcpServers.length > 0
        ? `<div style="font-size:12px;font-weight:700;color:var(--text);">🔌 MCP 服务 (${matched.mcpServers.length})</div>
           <div class="plugin-detail-pills">${matched.mcpServers.map(m => `<span class="plugin-detail-pill">${esc(m)}</span>`).join('')}</div>`
        : '';
      const extraBadges = [];
      if (matched.rulesCount > 0) extraBadges.push(`📜 规则 (${matched.rulesCount})`);
      if (matched.hooksCount > 0) extraBadges.push(`🪝 Hooks (${matched.hooksCount})`);
      if (Array.isArray(matched.sidecars) && matched.sidecars.length > 0) {
        extraBadges.push(`🪟 Sidecar UI (${matched.sidecars.map(sc => sc.name || sc.id).join(', ')})`);
      }
      const extraHtml = extraBadges.length > 0
        ? `<div class="plugin-detail-pills">${extraBadges.map(b => `<span class="plugin-detail-pill">${esc(b)}</span>`).join('')}</div>`
        : '';
      const sidecarNoteHtml = sidecarPath
        ? `<div class="plugin-detail-notice">🪟 <strong>桌面端侧边栏面板</strong>（<code>sidecar://${esc(sidecarPath)}</code>）：Sidecar 面板运行在电脑端 Antigravity IDE 侧栏中，请回到电脑 IDE 点击对应胶囊打开交互面板。</div>`
        : '';
      const safeHomepage = safeExternalHref(matched.homepage);
      const safeRepository = safeExternalHref(matched.repository);
      const toggleBtnHtml = matched.isBuiltin
        ? `<div class="plugin-detail-notice">🔒 这是 Antigravity 内置插件，启停请在电脑端 Antigravity IDE 插件管理页操作。</div>`
        : !hostOnline
          ? `<div class="plugin-detail-notice">⚪ 电脑 <strong>${esc(hostName)}</strong> 当前离线，恢复在线后可在此远程启停该插件。</div>`
          : `<div class="plugin-detail-actions">
               <button type="button" class="pill-action-btn ${matched.enabled ? '' : 'primary'}" ${isToggling || isUninstalling ? 'disabled style="opacity:0.6;"' : ''} onclick="toggleRemoteAntigravityPlugin('${escJsStr(hostId)}', '${escJsStr(matched.dir || matched.name)}', ${matched.enabled ? 'false' : 'true'})">
                 ${isToggling ? '⏳ 正在同步到电脑端…' : (matched.enabled ? '⏸ 停用此插件' : '▶️ 启用此插件')}
               </button>
               <button type="button" class="pill-action-btn" style="color:var(--red);${isToggling || isUninstalling ? 'opacity:0.6;' : ''}" ${isToggling || isUninstalling ? 'disabled' : ''} onclick="uninstallRemoteAntigravityPlugin('${escJsStr(hostId)}', '${escJsStr(matched.dir || matched.name)}')">
                 ${isUninstalling ? '⏳ 卸载中…' : '🗑️ 卸载插件'}
               </button>
               ${safeHomepage ? `<a class="pill-action-btn" href="${esc(safeHomepage)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">🌐 文档主页</a>` : ''}
               ${safeRepository ? `<a class="pill-action-btn" href="${esc(safeRepository)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">📦 源码仓库</a>` : ''}
             </div>`;
      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div class="plugin-detail-header">
            <div class="plugin-detail-icon">🧩</div>
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:15.5px;font-weight:700;color:var(--text);">${esc(matched.displayName)}</span>
                ${matched.version ? `<span style="font-size:11.5px;color:var(--muted);">v${esc(matched.version)}</span>` : ''}
                ${statusBadge}
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:3px;">💻 ${esc(hostName)} · ${esc(sourceText)} · <code>${esc(matched.dir)}</code></div>
            </div>
          </div>
          ${matched.description ? `<div style="font-size:13px;color:var(--text-secondary);line-height:1.55;">${esc(matched.description)}</div>` : ''}
          ${extraHtml}
          ${skillsHtml}
          ${mcpHtml}
          ${sidecarNoteHtml}
          ${toggleBtnHtml}
        </div>
      `;
    } else {
      const targetId = spec.catalogId || spec.dir || sidecarPath || fallbackName;
      const encTarget = encodeURIComponent(targetId).replace(/'/g, '%27');
      const notSyncedHint = !hasPluginInventory
        ? `当前电脑（${esc(hostName)}）尚未同步插件清单（升级电脑端到 v0.9.7+ 后即可实时显示已装插件状态并支持手机远程开关）。`
        : spec.catalogId
          ? `电脑 <strong>${esc(hostName)}</strong> 上尚未安装该插件。Antigravity 官方插件市场的安装及 OAuth 账号登录授权需要在电脑端 Antigravity IDE 中点击卡片完成。`
          : sidecarPath
            ? `电脑 <strong>${esc(hostName)}</strong> 上未检测到已启用的 Sidecar 面板（<code>sidecar://${esc(sidecarPath)}</code>），请在电脑端 Antigravity IDE 的插件设置页开启。`
            : `电脑 <strong>${esc(hostName)}</strong> 上未找到目录名为 <code>${esc(spec.dir || fallbackName)}</code> 的插件。`;
      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div class="plugin-detail-header">
            <div class="plugin-detail-icon">${sidecarPath ? '🪟' : '🧩'}</div>
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:15.5px;font-weight:700;color:var(--text);">${esc(fallbackName)}</span>
                <span class="md-plugin-card-badge not-installed">${hasPluginInventory ? '未安装' : '需升级电脑端'}</span>
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:3px;">${esc(catalogMeta?.publisherLabel || hostName)} · <code>${esc(targetId)}</code></div>
            </div>
          </div>
          <div class="plugin-detail-notice">${notSyncedHint}</div>
          <div class="plugin-detail-actions">
            <button type="button" class="pill-action-btn" onclick="copyText(decodeURIComponent('${encTarget}'), { successMessage: '📋 已复制插件 ID' })">📋 复制插件 ID</button>
          </div>
        </div>
      `;
    }
    applyLangToDom(bodyEl, getLangPref());
  }

  function openAntigravityPluginSheet(spec = {}) {
    const activeSessionId = getActiveSessionId();
    const found = findSessionGlobal(activeSessionId);
    activePluginDetailSpec = {
      catalogId: String(spec.catalogId || '').trim(),
      dir: String(spec.dir || '').trim(),
      sidecarId: String(spec.sidecarId || '').trim(),
      label: String(spec.label || '').trim(),
      sessionId: spec.hostId ? '' : (activeSessionId || ''),
      hostId: String(spec.hostId || found?.host?.hostId || '').trim(),
    };
    renderAntigravityPluginSheetBody();
    openSheet('pluginDetailSheet');
  }

  async function toggleRemoteAntigravityPlugin(hostId, pluginName, nextEnabled) {
    const cleanHostId = String(hostId || '').trim();
    const cleanName = String(pluginName || '').trim();
    if (!cleanHostId || !cleanName) return;
    const busyKey = `${cleanHostId}:${cleanName}`;
    if (togglingPluginKey === busyKey) return;
    togglingPluginKey = busyKey;
    renderAntigravityPluginSheetBody();
    showToast(nextEnabled ? `⏳ 正在电脑端启用 ${cleanName}…` : `⏳ 正在电脑端停用 ${cleanName}…`);
    try {
      const res = await dispatchHostCommand(cleanHostId, {
        type: 'toggle_plugin',
        pluginName: cleanName,
        enabled: Boolean(nextEnabled),
      });
      if (!res?.ok) {
        showToast('❌ 操作失败：' + (res?.error || '电脑未响应'));
        return;
      }
      const host = (getHubState().hosts || []).find(h => h.hostId === cleanHostId);
      const targetPlugin = (host?.bridgeState?.antigravityPlugins || []).find(
        p => p && (p.dir === cleanName || p.name === cleanName)
      );
      if (targetPlugin) {
        targetPlugin.enabled = Boolean(nextEnabled);
      }
      showToast(nextEnabled ? `✅ 已发送启用 ${cleanName} 指令` : `⏸ 已发送停用 ${cleanName} 指令`);
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 700);
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 1800);
    } catch (err) {
      showToast('❌ 操作失败：' + ((err && err.message) || err));
    } finally {
      togglingPluginKey = '';
      renderAll();
      if (documentRef?.getElementById('pluginDetailSheet')?.classList.contains('open')) {
        renderAntigravityPluginSheetBody();
      }
    }
  }

  async function waitForHostCommandResult(cmdId, timeoutMs = 10000) {
    const cleanId = String(cmdId || '').trim();
    if (!cleanId) return { ok: false, error: '无效的指令编号' };
    const deadline = now() + Math.max(1000, Number(timeoutMs) || 10000);
    while (now() < deadline) {
      await sleepMs(220);
      try {
        const res = await apiFetch(`/api/commands/${encodeURIComponent(cleanId)}`);
        const data = await res.json().catch(() => null);
        if (data?.ready || data?.command?.status === 'completed') {
          return data?.result || { ok: false, error: '电脑端未返回结果' };
        }
      } catch {
        // retry until timeout
      }
    }
    return { ok: false, error: '等待电脑端响应超时，请确认电脑在线且已更新至最新版' };
  }

  function renderAntigravityRevertSheetBody() {
    const bodyEl = documentRef?.getElementById('revertConfirmSheetBody');
    if (!bodyEl) return;
    const st = activeRevertState;
    if (!st) {
      bodyEl.innerHTML = '';
      return;
    }
    const quoteText = st.msgText ? st.msgText : '(媒体消息)';
    let previewBoxHtml = '';
    if (st.loadingPreview) {
      previewBoxHtml = `
        <div class="revert-files-box">
          <div class="revert-preview-status">⏳ 正在查询受影响的代码文件…</div>
        </div>
      `;
    } else if (st.previewError) {
      previewBoxHtml = `
        <div class="revert-files-box">
          <div class="revert-preview-status warn">⚠️ 暂未获取到代码改动预览（${esc(st.previewError)}）。你仍可选择下方操作，或点击取消。</div>
        </div>
      `;
    } else if (Array.isArray(st.previewFiles) && st.previewFiles.length > 0) {
      const actionLabelMap = {
        modify: '还原修改',
        delete: '删除新建',
        create: '恢复已删',
      };
      const rowsHtml = st.previewFiles.map(file => {
        const kind = file?.actionType === 'delete' || file?.actionType === 'create' ? file.actionType : 'modify';
        const label = actionLabelMap[kind] || '还原修改';
        const fileName = file?.basename || file?.path || file?.fileUri || 'unknown';
        const displayPath = file?.relPath || file?.path || '';
        return `
          <div class="revert-file-row">
            <div class="revert-file-meta">
              <div class="revert-file-name">${esc(fileName)}</div>
              ${displayPath && displayPath !== fileName ? `<div class="revert-file-path">${esc(displayPath)}</div>` : ''}
            </div>
            <span class="revert-action-chip ${kind}">${label}</span>
          </div>
        `;
      }).join('');
      previewBoxHtml = `
        <div class="revert-files-box">
          <div class="revert-files-header">
            <span>📁 受影响的代码文件（共 ${st.previewFiles.length} 个）</span>
          </div>
          <div class="revert-files-list">${rowsHtml}</div>
        </div>
      `;
    } else {
      previewBoxHtml = `
        <div class="revert-files-box">
          <div class="revert-preview-status clean">✨ 此位置之后没有涉及代码文件改动</div>
        </div>
      `;
    }

    const errorHtml = st.revertError
      ? `<div class="revert-error-banner">❌ 撤回失败：${esc(st.revertError)}</div>`
      : '';

    const affectedCount = Array.isArray(st.previewFiles) ? st.previewFiles.length : 0;
    const revertWithCodeLabel = st.reverting && st.revertingMode === 'with_code'
      ? '⏳ 正在撤回…'
      : (affectedCount > 0 ? `↩ 撤回对话并还原代码（${affectedCount} 个文件）` : '↩ 撤回对话并还原代码');
    const revertChatOnlyLabel = st.reverting && st.revertingMode === 'chat_only'
      ? '⏳ 正在撤回…'
      : '💬 仅撤回对话，保留已改代码';

    bodyEl.innerHTML = `
      <div class="revert-quote-box">
        <div class="revert-quote-label">目标消息</div>
        <div class="revert-quote-text">${esc(quoteText)}</div>
        <div class="revert-hint-line">撤回后，此消息及之后的对话内容将被移除，原消息文本会自动回填到输入框方便你修改重发。</div>
      </div>
      ${previewBoxHtml}
      ${errorHtml}
      <div class="revert-actions-stack">
        <button
          type="button"
          class="revert-action-btn danger"
          id="revertWithCodeBtn"
          ${st.reverting ? 'disabled' : ''}
          onclick="confirmAntigravityRevert(false)"
        >${revertWithCodeLabel}</button>
        <button
          type="button"
          class="revert-action-btn secondary"
          id="revertChatOnlyBtn"
          ${st.reverting ? 'disabled' : ''}
          onclick="confirmAntigravityRevert(true)"
        >${revertChatOnlyLabel}</button>
        <button
          type="button"
          class="revert-action-btn cancel"
          id="revertCancelBtn"
          onclick="cancelAntigravityRevertSheet()"
        >取消</button>
      </div>
    `;
    applyLangToDom(bodyEl, getLangPref());
  }

  function cancelAntigravityRevertSheet() {
    activeRevertState = null;
    closeSheet('revertConfirmSheet');
  }

  async function openAntigravityRevertSheet(msgIdx) {
    const userMessages = getLastRenderedUserMessages() || {};
    const meta = userMessages[msgIdx];
    if (!meta || typeof meta.stepIndex !== 'number') {
      showToast('⚠️ 当前消息不支持撤回');
      return;
    }
    const activeSessionId = getActiveSessionId();
    const found = findSessionGlobal(meta.sessionId || activeSessionId);
    const hostId = meta.hostId || found?.host?.hostId || '';
    const sessionId = meta.sessionId || found?.session?.id || activeSessionId || '';
    if (!hostId || !sessionId) {
      showToast('⚠️ 找不到所属会话或电脑');
      return;
    }
    if (found?.session?.status === 'running') {
      showToast('⚠️ 任务正在执行中，请先停止后再撤回');
      return;
    }

    const previewToken = `rev_${now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeRevertState = {
      previewToken,
      sessionId,
      hostId,
      cwd: meta.cwd || found?.session?.cwd || '',
      stepIndex: meta.stepIndex,
      msgText: meta.text || '',
      loadingPreview: true,
      previewFiles: [],
      previewError: '',
      reverting: false,
      revertingMode: '',
      revertError: '',
    };
    renderAntigravityRevertSheetBody();
    openSheet('revertConfirmSheet');

    try {
      const dispatchRes = await dispatchHostCommand(hostId, {
        type: 'revert_preview',
        agentId: sessionId,
        cwd: activeRevertState.cwd,
        stepIndex: meta.stepIndex,
        targetText: activeRevertState.msgText,
      });
      if (!activeRevertState || activeRevertState.previewToken !== previewToken) return;
      if (!dispatchRes || dispatchRes.ok === false) {
        activeRevertState.loadingPreview = false;
        activeRevertState.previewError = dispatchRes?.error || '无法联系电脑端';
        renderAntigravityRevertSheetBody();
        return;
      }
      const cmdId = dispatchRes?.command?.id;
      const result = await waitForHostCommandResult(cmdId, 14000);
      if (!activeRevertState || activeRevertState.previewToken !== previewToken) return;
      activeRevertState.loadingPreview = false;
      if (result && result.ok !== false) {
        if (typeof result.stepIndex === 'number' && Number.isInteger(result.stepIndex) && result.stepIndex >= 0) {
          activeRevertState.stepIndex = result.stepIndex;
        }
        activeRevertState.previewFiles = Array.isArray(result.files) ? result.files : [];
        activeRevertState.previewError = '';
      } else {
        activeRevertState.previewFiles = [];
        activeRevertState.previewError = result?.error || '预览请求失败';
      }
      renderAntigravityRevertSheetBody();
    } catch (err) {
      if (!activeRevertState || activeRevertState.previewToken !== previewToken) return;
      activeRevertState.loadingPreview = false;
      activeRevertState.previewError = (err && err.message) || String(err);
      renderAntigravityRevertSheetBody();
    }
  }

  async function confirmAntigravityRevert(conversationOnly = false) {
    const st = activeRevertState;
    if (!st || st.reverting) return;
    const token = st.previewToken;
    st.reverting = true;
    st.revertingMode = conversationOnly ? 'chat_only' : 'with_code';
    st.revertError = '';
    renderAntigravityRevertSheetBody();

    try {
      const dispatchRes = await dispatchHostCommand(st.hostId, {
        type: 'revert_to_step',
        agentId: st.sessionId,
        cwd: st.cwd,
        stepIndex: st.stepIndex,
        targetText: st.msgText,
        conversationOnly: Boolean(conversationOnly),
      });
      if (!activeRevertState || activeRevertState.previewToken !== token) return;
      if (!dispatchRes || dispatchRes.ok === false) {
        st.reverting = false;
        st.revertingMode = '';
        st.revertError = dispatchRes?.error || '指令发送失败';
        renderAntigravityRevertSheetBody();
        return;
      }
      const cmdId = dispatchRes?.command?.id;
      const result = await waitForHostCommandResult(cmdId, 20000);
      if (!activeRevertState || activeRevertState.previewToken !== token) return;
      if (!result || result.ok === false) {
        st.reverting = false;
        st.revertingMode = '';
        st.revertError = result?.error || result?.message || '电脑端执行撤回失败';
        renderAntigravityRevertSheetBody();
        return;
      }

      const restoredText = String(st.msgText || '').trim();
      const targetSessionId = st.sessionId;
      const revertedCount = Number(result.revertedCount) || (Array.isArray(result.revertedFiles) ? result.revertedFiles.length : 0);

      hydratedWireTranscriptBySession.delete(targetSessionId);
      expandedTranscriptBySession.delete(targetSessionId);
      hostHydratedSessionRevBySession.delete(targetSessionId);
      invalidateChatKey();

      activeRevertState = null;
      closeSheet('revertConfirmSheet');

      let filledIntoComposer = false;
      const input = documentRef?.getElementById('globalPromptInput');
      if (restoredText && input && !String(input.value || '').trim()) {
        input.value = restoredText;
        writeComposerDraftValue(targetSessionId, restoredText, { savedAt: now() });
        autoGrowComposer();
        try {
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        } catch { }
        filledIntoComposer = true;
      }

      if (conversationOnly) {
        showToast(
          filledIntoComposer
            ? '✅ 已仅撤回对话（保留已改代码），原消息已回填至输入框'
            : '✅ 已仅撤回对话（保留已改代码）'
        );
      } else if (revertedCount > 0) {
        showToast(
          filledIntoComposer
            ? `✅ 已撤回对话并还原 ${revertedCount} 个代码文件，原消息已回填至输入框`
            : `✅ 已撤回对话并还原 ${revertedCount} 个代码文件`
        );
      } else {
        showToast(
          filledIntoComposer
            ? '✅ 已撤回对话并还原代码，原消息已回填至输入框'
            : '✅ 已撤回对话并还原代码'
        );
      }

      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 650);
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 1600);
    } catch (err) {
      if (!activeRevertState || activeRevertState.previewToken !== token) return;
      st.reverting = false;
      st.revertingMode = '';
      st.revertError = (err && err.message) || String(err);
      renderAntigravityRevertSheetBody();
    }
  }

  async function uninstallRemoteAntigravityPlugin(hostId, pluginDir) {
    const cleanHostId = String(hostId || '').trim();
    const cleanDir = String(pluginDir || '').trim();
    if (!cleanHostId || !cleanDir) return;
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const ok = window.confirm(`确认从电脑端卸载用户插件「${cleanDir}」？卸载后可随时重新从 GitHub 安装。`);
      if (!ok) return;
    }
    const busyKey = `${cleanHostId}:${cleanDir}`;
    if (uninstallingPluginKey === busyKey) return;
    uninstallingPluginKey = busyKey;
    renderAntigravityPluginSheetBody();
    showToast(`⏳ 正在从电脑端卸载 ${cleanDir}…`);
    try {
      const queued = await dispatchHostCommand(cleanHostId, {
        type: 'uninstall_plugin',
        pluginDir: cleanDir,
      });
      if (!queued?.ok || !queued?.command?.id) {
        showToast('❌ 卸载失败：' + (queued?.error || '电脑未响应'));
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 15000);
      if (!res?.ok) {
        showToast('❌ 卸载失败：' + (res?.error || '操作未成功'));
        return;
      }
      showToast(res.message || `🗑️ 已卸载插件 ${cleanDir}`);
      closeSheet('pluginDetailSheet');
      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 900);
    } catch (err) {
      showToast('❌ 卸载失败：' + ((err && err.message) || err));
    } finally {
      uninstallingPluginKey = '';
      renderAll();
    }
  }

  function formatPluginBytes(bytes = 0) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function renderGitHubPluginInstallSheetBody() {
    const bodyEl = documentRef?.getElementById('githubPluginInstallBody');
    const titleEl = documentRef?.getElementById('githubPluginInstallTitle');
    if (!bodyEl || !activeGithubInstallState) return;
    const st = activeGithubInstallState;
    const host = (getHubState().hosts || []).find(h => h.hostId === st.hostId) || null;
    const hostName = host?.hostName || st.hostName || st.hostId || '电脑端';
    const hostOnline = Boolean(host && isHostLiveOnline(host));

    if (titleEl) {
      titleEl.textContent = `🛡️ 安装插件到 ${hostName}`;
    }

    if (st.step === 'done' && st.installResult) {
      const r = st.installResult;
      const oauthHintHtml = r.hasRemoteMcp
        ? `<div class="plugin-detail-notice" style="margin-top:8px;">🔐 <strong>下一步（如有 OAuth 远程 MCP）</strong>：请在电脑端 Antigravity 的 <strong>Plugins → Installed</strong> 中对新插件完成一次浏览器 OAuth 登录授权即可使用。</div>`
        : '';
      const disabledHintHtml = r.startDisabled
        ? `<div class="plugin-detail-notice" style="margin-top:8px;">⏸ 插件当前已按你的选择处于<strong>停用状态</strong>，随时可点下方按钮或去电脑端启用。</div>`
        : '';
      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div style="font-size:15px;font-weight:750;color:var(--green,#16a34a);">✅ 插件已安全安装</div>
          <div style="font-size:13px;color:var(--text);margin-top:6px;line-height:1.55;">
            已安装 <strong>${esc(r.displayName || r.pluginDir)}</strong>（目录 <code>${esc(r.pluginDir)}</code> · 锁定提交 <code>${esc(r.shortSha || '')}</code>）到 <strong>${esc(hostName)}</strong>。
          </div>
          ${disabledHintHtml}
          ${oauthHintHtml}
          <div class="plugin-detail-actions" style="margin-top:12px;">
            ${r.startDisabled && hostOnline ? `
              <button type="button" class="pill-action-btn primary" onclick="toggleRemoteAntigravityPlugin('${escJsStr(st.hostId)}', '${escJsStr(r.pluginDir)}', true); closeSheet('githubPluginInstallSheet');">▶️ 立即启用插件</button>
            ` : ''}
            <button type="button" class="pill-action-btn" onclick="closeSheet('githubPluginInstallSheet')">完成</button>
          </div>
        </div>
      `;
      applyLangToDom(bodyEl, getLangPref());
      return;
    }

    if (st.step === 'review' && st.preview) {
      const p = st.preview;
      const isL2 = p.riskLevel === 'L2';
      const stdioList = p.components?.stdioMcpServers || [];
      const remoteList = p.components?.remoteMcpServers || [];
      const hookList = p.components?.hookCommands || [];
      const skills = p.components?.skills || [];
      const codeMatched = !isL2 || String(st.confirmCodeInput || '').trim().toUpperCase() === String(p.confirmCode || '').trim().toUpperCase();
      const overwriteReady = !p.alreadyInstalled || Boolean(st.overwrite);
      const canInstall = hostOnline && !st.installing && codeMatched && overwriteReady;

      const riskBoxStyle = isL2
        ? 'background:rgba(239,68,68,0.10);border:1px solid rgba(239,68,68,0.45);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;'
        : 'background:rgba(34,197,94,0.10);border:1px solid rgba(34,197,94,0.35);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;';

      const stdioHtml = stdioList.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">⚠️ 本机命令行 MCP（将在电脑本机运行以下进程）</div>
             ${stdioList.map(s => `<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${esc(s.name)}</strong>: <code>${esc(s.commandPreview)}</code></div>`).join('')}
           </div>`
        : '';
      const hooksHtml = hookList.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">🪝 生命周期钩子（hooks.json）</div>
             ${hookList.map(h => `<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${esc(h.event)}</strong>: <code>${esc(h.command)}</code></div>`).join('')}
           </div>`
        : '';
      const remoteHtml = remoteList.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--text);">🌐 远程 MCP 地址 (${remoteList.length})</div>
             ${remoteList.map(r => `<div style="margin-top:4px;padding:6px 8px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.10));font-size:11.5px;word-break:break-all;"><strong>${esc(r.name)}</strong>: <code>${esc(r.url)}</code></div>`).join('')}
           </div>`
        : '';
      const skillsHtml = skills.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--text);">⚡ 包含技能 (${skills.length})</div>
             <div class="plugin-detail-pills" style="margin-top:4px;">${skills.map(sk => `<span class="plugin-detail-pill">${esc(sk)}</span>`).join('')}</div>
           </div>`
        : '';
      const l2ChallengeHtml = isL2
        ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid rgba(239,68,68,0.45);background:rgba(239,68,68,0.06);">
             <div style="font-size:12.5px;font-weight:700;color:var(--red,#dc2626);">🔐 高风险二次确认（L2 护栏）</div>
             <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">请核对上方本机命令与提交哈希 <code>${esc(p.repo?.shortSha || '')}</code>，确认信任后输入确认码 <strong style="letter-spacing:2px;font-size:14px;color:var(--text);">${esc(p.confirmCode)}</strong>：</div>
             <input type="text" maxlength="8" autocomplete="off" spellcheck="false" value="${esc(st.confirmCodeInput || '')}" placeholder="输入 4 位确认码 ${esc(p.confirmCode)}" oninput="onGitHubPluginInstallFieldChange('confirmCodeInput', this.value)" style="margin-top:8px;width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:14px;font-weight:700;letter-spacing:2px;text-transform:uppercase;" />
           </div>`
        : '';

      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:750;color:var(--text);">🧩 ${esc(p.manifest?.displayName || p.installDir)} ${p.manifest?.version ? `<span style="font-size:11.5px;color:var(--muted);">v${esc(p.manifest.version)}</span>` : ''}</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">📦 ${esc(p.repo?.slug || '')} · 锁定提交 <code>${esc(p.repo?.shortSha || '')}</code> · ${p.treeStats?.fileCount || 0} 文件 (${formatPluginBytes(p.treeStats?.totalBytes || 0)})</div>
            </div>
            <span class="settings-mini-tag ${isL2 ? 'tone-red' : 'tone-green'}">${isL2 ? 'L2 高风险' : 'L1 低风险'}</span>
          </div>

          <div style="${riskBoxStyle}margin-top:10px;">
            <div style="font-weight:700;">${isL2 ? '⚠️ 检测到本机可执行组件（安装不会自动运行 npm/setup 脚本）' : '🛡️ 静态预检通过：无本机命令行 MCP、无生命周期钩子、无符号链接'}</div>
            ${(p.riskReasons || []).length > 0 ? `<ul style="margin:6px 0 0 16px;padding:0;">${p.riskReasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
            ${p.validation?.checked ? `<div style="margin-top:6px;font-size:11.5px;color:var(--muted);">✅ 已通过官方 <code>agy plugin validate</code> 校验</div>` : ''}
          </div>

          ${stdioHtml}
          ${hooksHtml}
          ${remoteHtml}
          ${skillsHtml}

          ${p.alreadyInstalled ? `
            <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--amber,#d97706);cursor:pointer;">
              <input type="checkbox" ${st.overwrite ? 'checked' : ''} onchange="onGitHubPluginInstallFieldChange('overwrite', this.checked)" />
              <span>覆盖更新电脑上已存在的同名插件目录（<code>${esc(p.installDir)}</code>）</span>
            </label>
          ` : ''}

          <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;">
            <input type="checkbox" ${st.startDisabled ? 'checked' : ''} onchange="onGitHubPluginInstallFieldChange('startDisabled', this.checked)" />
            <span>安装后先保持停用（推荐高风险插件先审查再启用）</span>
          </label>

          ${l2ChallengeHtml}

          ${st.error ? `<div style="margin-top:10px;color:var(--red,#dc2626);font-size:12.5px;">❌ ${esc(st.error)}</div>` : ''}

          <div class="plugin-detail-actions" style="margin-top:14px;">
            <button type="button" class="pill-action-btn" ${st.installing ? 'disabled' : ''} onclick="resetGitHubPluginPreview()">← 返回修改</button>
            <button type="button" class="pill-action-btn primary" ${canInstall ? '' : 'disabled style="opacity:0.5;"'} onclick="confirmGitHubPluginInstall()">
              ${st.installing ? '⏳ 校验哈希并安装中…' : '✅ 确认安全安装'}
            </button>
          </div>
        </div>
      `;
      applyLangToDom(bodyEl, getLangPref());
      return;
    }

    // Step 1: Input GitHub repo URL
    const canPreview = hostOnline && !st.loadingPreview && Boolean(String(st.repoUrl || '').trim());
    bodyEl.innerHTML = `
      <div class="plugin-detail-card">
        <div class="plugin-detail-notice" style="margin-bottom:10px;">
          🛡️ <strong>两步零信任安装</strong>：仅接受标准 <code>https://github.com/owner/repo</code> 地址。第一步先由电脑端在隔离临时目录静默做静态安全审查（禁 Git Hook、禁符号链接、不执行任何脚本），列出全部 MCP 与本机命令经你确认后才锁定提交哈希安装。
        </div>
        ${!hostOnline ? `<div style="margin-bottom:10px;color:var(--red,#dc2626);font-size:12.5px;">⚪ 电脑 <strong>${esc(hostName)}</strong> 当前离线，仅在线电脑支持远程安全安装插件。</div>` : ''}
        <div style="font-size:12px;font-weight:650;color:var(--text);margin-bottom:5px;">GitHub 仓库地址</div>
        <input type="url" autocomplete="off" spellcheck="false" value="${esc(st.repoUrl || '')}" placeholder="https://github.com/owner/repo" oninput="onGitHubPluginInstallFieldChange('repoUrl', this.value)" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13.5px;" />

        <div style="font-size:12px;font-weight:650;color:var(--muted);margin-top:10px;margin-bottom:5px;">分支（可选，留空为默认分支）</div>
        <input type="text" autocomplete="off" spellcheck="false" value="${esc(st.branch || '')}" placeholder="main" oninput="onGitHubPluginInstallFieldChange('branch', this.value)" style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;" />

        ${st.error ? `<div style="margin-top:10px;color:var(--red,#dc2626);font-size:12.5px;">❌ ${esc(st.error)}</div>` : ''}

        <div class="plugin-detail-actions" style="margin-top:14px;">
          <button type="button" class="pill-action-btn primary" ${canPreview ? '' : 'disabled style="opacity:0.55;"'} onclick="submitGitHubPluginPreview()">
            ${st.loadingPreview ? '⏳ 电脑端正在安全预检…' : '🔍 第一步：安全预检（不安装）'}
          </button>
        </div>
      </div>
    `;
    applyLangToDom(bodyEl, getLangPref());
  }

  function openGitHubPluginInstallSheet(hostId) {
    const cleanHostId = String(hostId || '').trim();
    const host = (getHubState().hosts || []).find(h => h.hostId === cleanHostId) || (getHubState().hosts || [])[0] || null;
    activeGithubInstallState = {
      hostId: host?.hostId || cleanHostId,
      hostName: host?.hostName || cleanHostId,
      step: 'input',
      repoUrl: '',
      branch: '',
      loadingPreview: false,
      installing: false,
      preview: null,
      confirmCodeInput: '',
      overwrite: false,
      startDisabled: false,
      installResult: null,
      error: '',
    };
    renderGitHubPluginInstallSheetBody();
    openSheet('githubPluginInstallSheet');
  }

  function onGitHubPluginInstallFieldChange(field, value) {
    if (!activeGithubInstallState) return;
    if (field === 'repoUrl' || field === 'branch' || field === 'confirmCodeInput') {
      activeGithubInstallState[field] = String(value ?? '');
      activeGithubInstallState.error = '';
      // Only re-render button disabled states without losing input focus: update buttons directly where needed
      const sheet = documentRef?.getElementById('githubPluginInstallBody');
      const host = (getHubState().hosts || []).find(h => h.hostId === activeGithubInstallState.hostId) || null;
      const hostOnline = Boolean(host && isHostLiveOnline(host));
      if (field === 'repoUrl' && sheet) {
        const btn = sheet.querySelector('button.pill-action-btn.primary');
        if (btn) {
          const ok = hostOnline && Boolean(activeGithubInstallState.repoUrl.trim()) && !activeGithubInstallState.loadingPreview;
          btn.disabled = !ok;
          btn.style.opacity = ok ? '' : '0.55';
        }
        return;
      }
      if (field === 'confirmCodeInput' && sheet && activeGithubInstallState.preview) {
        const p = activeGithubInstallState.preview;
        const btn = sheet.querySelector('button.pill-action-btn.primary');
        if (btn) {
          const codeOk = String(value || '').trim().toUpperCase() === String(p.confirmCode || '').trim().toUpperCase();
          const overwriteOk = !p.alreadyInstalled || Boolean(activeGithubInstallState.overwrite);
          const ok = hostOnline && codeOk && overwriteOk && !activeGithubInstallState.installing;
          btn.disabled = !ok;
          btn.style.opacity = ok ? '' : '0.5';
        }
        return;
      }
      return;
    }
    if (field === 'overwrite' || field === 'startDisabled') {
      activeGithubInstallState[field] = Boolean(value);
      activeGithubInstallState.error = '';
      renderGitHubPluginInstallSheetBody();
    }
  }

  function resetGitHubPluginPreview() {
    if (!activeGithubInstallState) return;
    activeGithubInstallState.step = 'input';
    activeGithubInstallState.preview = null;
    activeGithubInstallState.confirmCodeInput = '';
    activeGithubInstallState.error = '';
    renderGitHubPluginInstallSheetBody();
  }

  async function submitGitHubPluginPreview() {
    const st = activeGithubInstallState;
    if (!st || st.loadingPreview) return;
    const repoUrl = String(st.repoUrl || '').trim();
    if (!repoUrl) {
      st.error = '请填写 GitHub 仓库地址';
      renderGitHubPluginInstallSheetBody();
      return;
    }
    st.loadingPreview = true;
    st.error = '';
    renderGitHubPluginInstallSheetBody();
    try {
      const queued = await dispatchHostCommand(st.hostId, {
        type: 'preview_github_plugin',
        repoUrl,
        branch: String(st.branch || '').trim(),
      });
      if (!queued?.ok || !queued?.command?.id) {
        st.error = queued?.error || '下发安全预检指令失败';
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 35000);
      if (!res?.ok) {
        st.error = res?.error || '安全预检未通过';
        return;
      }
      st.preview = res;
      st.step = 'review';
      st.confirmCodeInput = '';
      st.overwrite = false;
      st.startDisabled = res.riskLevel === 'L2';
      st.error = '';
    } catch (err) {
      st.error = (err && err.message) || String(err);
    } finally {
      st.loadingPreview = false;
      renderGitHubPluginInstallSheetBody();
    }
  }

  async function confirmGitHubPluginInstall() {
    const st = activeGithubInstallState;
    if (!st || !st.preview || st.installing) return;
    const p = st.preview;
    st.installing = true;
    st.error = '';
    renderGitHubPluginInstallSheetBody();
    try {
      const queued = await dispatchHostCommand(st.hostId, {
        type: 'install_github_plugin',
        previewToken: p.previewToken,
        expectedCommitSha: p.repo?.commitSha || '',
        confirmCode: String(st.confirmCodeInput || '').trim().toUpperCase(),
        overwrite: Boolean(st.overwrite),
        startDisabled: Boolean(st.startDisabled),
      });
      if (!queued?.ok || !queued?.command?.id) {
        st.error = queued?.error || '下发安装指令失败';
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 35000);
      if (!res?.ok) {
        st.error = res?.error || '插件安装失败';
        return;
      }
      st.installResult = res;
      st.step = 'done';
      showToast(res.message || '✅ 插件已安全安装');
      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 1000);
    } catch (err) {
      st.error = (err && err.message) || String(err);
    } finally {
      st.installing = false;
      renderGitHubPluginInstallSheetBody();
    }
  }

  function openConversationDeepLink(rawConvId) {
    const cleanId = String(rawConvId || '').trim();
    if (!cleanId) return;
    const sessions = getNormalizedSessions();
    const matched = sessions.find(s =>
      s.id === cleanId ||
      s.id === `agy-ide:${cleanId}` ||
      s.id.endsWith(`:${cleanId}`)
    );
    if (matched) {
      openChat(matched.id);
      return;
    }
    showToast(`💬 未在当前在线列表中找到对话 (${cleanId.slice(0, 8)}…)`);
  }

  return {
    getActiveRevertState: () => activeRevertState,
    findHostAntigravityPlugin,
    hydrateAntigravityPluginCards,
    renderAntigravityPluginSheetBody,
    openAntigravityPluginSheet,
    toggleRemoteAntigravityPlugin,
    uninstallRemoteAntigravityPlugin,
    openGitHubPluginInstallSheet,
    renderGitHubPluginInstallSheetBody,
    onGitHubPluginInstallFieldChange,
    resetGitHubPluginPreview,
    submitGitHubPluginPreview,
    confirmGitHubPluginInstall,
    waitForHostCommandResult,
    renderAntigravityRevertSheetBody,
    cancelAntigravityRevertSheet,
    openAntigravityRevertSheet,
    confirmAntigravityRevert,
    openConversationDeepLink,
  };
}
