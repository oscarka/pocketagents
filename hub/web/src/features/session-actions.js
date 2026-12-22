import { esc, escJsStr, escUriJsStr } from '../utils/format.ts';
import { applyLangToDom } from '../utils/i18n.js';

let cachedRenderQrCodeSvg = null;
async function loadRenderQrCodeSvg() {
  if (cachedRenderQrCodeSvg) return cachedRenderQrCodeSvg;
  const mod = await import('../utils/qrcode.js');
  cachedRenderQrCodeSvg = mod.renderQrCodeSvg;
  return cachedRenderQrCodeSvg;
}
import {
  getEffectiveReadingBookmark,
  toggleManualReadingBookmark,
  clearReadingBookmark,
} from '../utils/readingBookmarks.js';

export function createSessionActionsController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    clearActiveSessionId = () => {},
    setCurrentHostId = () => {},
    setFileProjectCwd = () => {},
    getLangPref = () => 'zh',
    getReadingBookmarks = () => ({}),
    getCompletedReadingSigs = () => ({}),
    persistReadingBookmarks = () => {},
    markSessionCompletedNow = () => {},
    deletePendingRestoreScroll = () => {},
    isChatStageCurrentlyOpen = () => false,
    snapshotCurrentChatMetrics = () => ({}),
    findSessionGlobal = () => null,
    syncSessionPinToServer = () => {},
    dispatchHostCommand = async () => ({ ok: false }),
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    openChat = () => {},
    openInChatFileDrawer = async () => {},
    closeMobileChat = () => {},
    copyText = async () => false,
    invalidateSettingsKey = () => {},
    renderAll = () => {},
    showToast = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    locationRef = typeof location !== 'undefined' ? location : { origin: '', hostname: '' },
    now = () => Date.now(),
  } = deps;

  let actionTargetSession = null;
  let actionTargetHostId = '';
  let confirmSheetDelete = false;
  let pairingCountdownTimer = null;
  let activePairingCodeStr = '';
  let activePairingLink = '';

  function openCurrentSessionActions() {
    const activeSessionId = getActiveSessionId();
    if (activeSessionId) openSessionActions(activeSessionId);
  }

  function openSessionActions(sessionId) {
    const found = findSessionGlobal(sessionId);
    if (!found) return;
    actionTargetSession = found.session;
    actionTargetHostId = found.session.hostId;
    confirmSheetDelete = false;
    renderActionSheet();
    openSheet('taskActionSheet');
  }

  function renderActionSheet() {
    const s = actionTargetSession;
    if (!s) return;
    const readingBookmarks = getReadingBookmarks();
    const readingBm = getEffectiveReadingBookmark(readingBookmarks, s, {
      completedMap: getCompletedReadingSigs(),
      sessionReadState: getHubState()?.sessionReadState || null,
    });
    const readingMode = readingBm?.mode || '';
    const readingToggleLabel = readingMode === 'manual'
      ? '✅ 取消「待读」标记'
      : '📖 标为待读（稍后继续看）';
    const clearAutoBtnHtml = readingMode === 'auto'
      ? `<button class="action-item" onclick="markTargetSessionReadFinished()">✓ 标记为已看完（清除「待续读${readingBm?.percent ? ` ${readingBm.percent}%` : ''}」）</button>`
      : '';
    const titleEl = documentRef?.getElementById('actionSheetTitle');
    if (titleEl) {
      titleEl.innerHTML = `
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.title)}</span>
        <button style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;" onclick="closeSheet('taskActionSheet')">✕</button>
      `;
    }
    const bodyEl = documentRef?.getElementById('actionSheetBody');
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div style="margin-bottom:10px;display:flex;gap:6px;">
          <input id="renameInlineInput" value="${esc(s.title)}" style="flex:1;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:15px;outline:none;" />
          <button style="background:var(--primary);color:#fff;border:none;border-radius:10px;padding:0 14px;font-weight:600;cursor:pointer;" onclick="saveInlineRename()">保存标题</button>
        </div>
        <button class="action-item" onclick="togglePinTargetSession()">
          ${s.pinned ? '📌 取消置顶此对话' : '📌 置顶此对话（固定在列表最顶部）'}
        </button>
        <button class="action-item" onclick="toggleReadingTargetSession()">
          ${readingToggleLabel}
        </button>
        ${clearAutoBtnHtml}
        ${getHubState()?.role === 'member' ? '' : '<button class="action-item" onclick="startRelayFromTargetSession()">🔁 转双机自动验收闭环（外部新建 2 个干净对话）</button>'}
        ${getHubState()?.role === 'member' ? '' : '<button class="action-item" onclick="shareTargetSession()">🔗 生成 AES-256 端到端加密回放链接</button>'}
        <button class="action-item" onclick="jumpToSessionFiles('${escJsStr(s.hostId)}', '${escJsStr(s.id)}', '${escJsStr(s.cwd)}')">📂 查看【${esc(s.project)}】项目文件夹</button>
        <button class="action-item danger" onclick="deleteTargetSession()">
          ${confirmSheetDelete ? '⚠️ 再次点击确认彻底删除' : '🗑️ 删除此条会话记录'}
        </button>
      `;
    }
  }

  function toggleReadingTargetSession() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    const metrics = (getActiveSessionId() === id && isChatStageCurrentlyOpen())
      ? snapshotCurrentChatMetrics()
      : {};
    const res = toggleManualReadingBookmark(getReadingBookmarks(), id, metrics);
    persistReadingBookmarks();
    closeSheet('taskActionSheet');
    showToast(res.marked ? '📖 已标为待读，可在列表「📖 待读」一键找回' : '✅ 已取消待读标记');
    renderAll();
  }

  function markTargetSessionReadFinished() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    clearReadingBookmark(getReadingBookmarks(), id);
    markSessionCompletedNow(actionTargetSession);
    deletePendingRestoreScroll(id);
    persistReadingBookmarks();
    closeSheet('taskActionSheet');
    showToast('✅ 已标记为看完');
    renderAll();
  }

  function togglePinTargetSession() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    const nextPinned = !Boolean(actionTargetSession.pinned);
    actionTargetSession.pinned = nextPinned;
    syncSessionPinToServer(id, actionTargetHostId || actionTargetSession.hostId || '', nextPinned);
    closeSheet('taskActionSheet');
    showToast(nextPinned ? '📌 已置顶并同步至多端与电脑工具' : '已取消置顶并同步');
    renderAll();
  }

  async function saveInlineRename() {
    const val = String(documentRef?.getElementById('renameInlineInput')?.value || '').trim();
    if (!val || !actionTargetSession) return;
    const targetId = actionTargetSession.id;
    const targetHostId = actionTargetHostId;
    actionTargetSession.title = val;
    const hostObj = (getHubState().hosts || []).find(h => h.hostId === targetHostId);
    const matchedTask = (hostObj?.tasks || []).find(t => t.id === targetId);
    if (matchedTask) matchedTask.title = val;
    closeSheet('taskActionSheet');
    renderAll();
    showToast('✏️ 正在同步新标题至电脑端...');
    await dispatchHostCommand(targetHostId, {
      type: 'rename_session',
      agentId: targetId,
      title: val,
    });
    setTimeout(fetchState, 600);
  }

  async function shareTargetSession() {
    if (!actionTargetSession) return;
    const targetHost = (getHubState().hosts || []).find(h => h.hostId === actionTargetHostId);
    if (!targetHost || !targetHost.online || targetHost.activelyConnected === false) {
      showToast('⚠️ 该电脑当前离线或休眠，无法生成端到端加密分享');
      return;
    }
    const targetTitle = actionTargetSession.title || '会话回放';
    closeSheet('taskActionSheet');
    showToast('🔒 正在请求电脑加密并上传回放（约 1~5 秒）...');
    const out = await dispatchHostCommand(actionTargetHostId, {
      type: 'share_session',
      agentId: actionTargetSession.id,
    });
    const cmdId = out?.command?.id;
    if (!cmdId) return;
    for (let i = 0; i < 16; i++) {
      await new Promise(r => setTimeout(r, 600));
      const res = await (await apiFetch(`/api/commands/${encodeURIComponent(cmdId)}`)).json().catch(() => ({}));
      if (res.ready && res.result) {
        if (res.result.ok === false || !res.result.shareUrl) {
          showToast('❌ 分享生成失败：' + (res.result.error || '无法读取加密载荷'));
          return;
        }
        const fullUrl = res.result.shareUrl.startsWith('http')
          ? res.result.shareUrl
          : locationRef.origin + res.result.shareUrl;
        void fetchState();
        openShareResultSheet({
          url: fullUrl,
          title: targetTitle,
          shareId: res.result.shareId || '',
        });
        return;
      }
    }
    void fetchState();
    showToast('⏳ 电脑仍在处理加密分享，稍后可在「设置 → 加密分享记录」查看');
  }

  function openShareResultSheet({ url, title = '端到端加密回放' } = {}) {
    const body = documentRef?.getElementById('shareResultBody');
    if (!body || !url) return;
    body.innerHTML = `
        <div style="font-size:13px;color:var(--text-secondary);line-height:1.55;margin-bottom:10px;">
          会话 <strong>${esc(title)}</strong> 已完成 AES-256-GCM 端到端加密。<br/>
          <span style="font-size:11.5px;color:var(--muted);">🔐 解密密钥仅保存在链接 <code>#key=</code> 锚点中，云端服务器无法解密原始内容。</span>
        </div>
        <input
          type="text"
          readonly
          value="${esc(url)}"
          onclick="this.select()"
          style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:12px;outline:none;"
        />
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button
            class="primary-block-btn"
            style="margin-top:0;flex:1;"
            onclick="copyCodeText('${escUriJsStr(url)}', '🔗 加密分享链接已复制到剪贴板！')"
          >
            📋 复制加密链接
          </button>
          <a
            href="${esc(url)}"
            target="_blank"
            rel="noopener"
            class="choice-chip"
            style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;padding:0 16px;font-weight:700;"
          >
            🌐 打开预览
          </a>
        </div>
      `;
    openSheet('shareResultSheet');
  }

  async function deleteShareRecord(shareId) {
    if (!shareId) return;
    try {
      await apiFetch(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
      showToast('🗑️ 已销毁该加密分享记录');
      invalidateSettingsKey();
      void fetchState();
    } catch (err) {
      showToast('❌ 删除失败: ' + ((err && err.message) || err));
    }
  }

  async function openPairingCodeSheet() {
    openSheet('pairingCodeSheet');
    await generateNewPairingCode();
  }

  function closePairingCodeSheet() {
    if (pairingCountdownTimer) {
      clearInterval(pairingCountdownTimer);
      pairingCountdownTimer = null;
    }
    closeSheet('pairingCodeSheet');
  }

  function updatePairingQrBaseOrigin(rawOrigin) {
    if (!activePairingCodeStr) return;
    const cleanOrigin = String(rawOrigin || '').trim().replace(/\/+$/, '') || locationRef.origin;
    activePairingLink = `${cleanOrigin}/?pair=${encodeURIComponent(activePairingCodeStr)}`;
    const qrBox = documentRef?.getElementById('pairingQrSvgWrap');
    if (qrBox) {
      if (cachedRenderQrCodeSvg) {
        qrBox.innerHTML = cachedRenderQrCodeSvg(activePairingLink, { sizePx: 184, margin: 3 });
      } else {
        void loadRenderQrCodeSvg().then(fn => {
          const box = documentRef?.getElementById('pairingQrSvgWrap');
          if (box && activePairingLink) box.innerHTML = fn(activePairingLink, { sizePx: 184, margin: 3 });
        });
      }
    }
    const previewEl = documentRef?.getElementById('pairingFullLinkPreview');
    if (previewEl) {
      previewEl.textContent = activePairingLink;
    }
  }

  function copyCurrentPairingLink() {
    if (!activePairingLink) return;
    void copyText(activePairingLink, {
      successMessage: '📋 手机免密登录链接已复制',
      title: '📋 复制手机免密登录链接',
    });
  }

  async function generateNewPairingCode() {
    if (pairingCountdownTimer) {
      clearInterval(pairingCountdownTimer);
      pairingCountdownTimer = null;
    }
    const body = documentRef?.getElementById('pairingCodeBody');
    if (!body) return;
    body.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);">正在生成 6 位免密配对码…</div>`;
    const langPref = getLangPref();
    try {
      const res = await apiFetch('/api/pairing/create', {
        method: 'POST',
        body: JSON.stringify({ ttlMs: 180000 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.code) {
        body.innerHTML = `<div style="padding:20px;text-align:center;color:var(--red);">❌ 生成失败：${esc(data.error || '请稍后重试')}</div>`;
        return;
      }
      const codeStr = String(data.code);
      activePairingCodeStr = codeStr;
      const expiresAt = Number(data.expiresAt || (now() + 180000));
      const isLocalhost =
        locationRef.hostname === 'localhost' ||
        locationRef.hostname === '127.0.0.1' ||
        locationRef.hostname === '[::1]';
      const hubState = getHubState();
      const lanCandidates = Array.isArray(data.lanOrigins) && data.lanOrigins.length > 0
        ? data.lanOrigins
        : (Array.isArray(hubState.lanOrigins) ? hubState.lanOrigins : []);
      const defaultBaseOrigin = isLocalhost && lanCandidates[0] ? lanCandidates[0] : locationRef.origin;
      activePairingLink = `${defaultBaseOrigin}/?pair=${encodeURIComponent(codeStr)}`;
      const renderQrCodeSvg = await loadRenderQrCodeSvg();
      const qrSvgHtml = renderQrCodeSvg(activePairingLink, { sizePx: 184, margin: 3 });
      const localhostNoticeHtml = isLocalhost
        ? lanCandidates[0]
          ? `<div id="pairingLocalhostNotice" style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
                 📡 <strong>局域网自动修正</strong>：你当前在电脑上用 <code>${esc(locationRef.hostname)}</code> 打开（手机扫 localhost 会连不上），已自动将二维码切换为本机局域网地址 <code>${esc(lanCandidates[0])}</code>。请确保手机与电脑连同一 Wi-Fi，或在下方改为公网/隧道地址：
               </div>`
          : `<div id="pairingLocalhostNotice" style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
                 ⚠️ <strong>注意</strong>：你当前使用 <code>${esc(locationRef.hostname)}</code> 打开，手机无法直接访问 localhost！请在下方把地址改为电脑的局域网 IP（如 <code>http://192.168.1.x:8080</code>）或公网域名后再扫码：
               </div>`
        : '';
      const renderCountdown = () => {
        const remainSec = Math.max(0, Math.ceil((expiresAt - now()) / 1000));
        const timerEl = documentRef?.getElementById('pairingCodeTimerText');
        if (timerEl) {
          timerEl.textContent = remainSec > 0
            ? `⏳ 有效期剩余 ${remainSec} 秒（扫码或输入一次后即刻生效）`
            : '⚠️ 该二维码/配对码已过期，请点击下方重新生成';
          timerEl.style.color = remainSec > 0 ? 'var(--primary)' : 'var(--red)';
        }
        if (remainSec <= 0 && pairingCountdownTimer) {
          clearInterval(pairingCountdownTimer);
          pairingCountdownTimer = null;
        }
      };
      body.innerHTML = `
          <div style="text-align:center;padding:8px 4px 14px;">
            <div style="font-size:13px;color:var(--text-secondary);margin-bottom:10px;">
              用手机自带相机或浏览器<strong>扫下方二维码</strong>即可免输密码登录（请勿用微信扫一扫，以免被拦截或切后台断线）：
            </div>
            ${localhostNoticeHtml}
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;text-align:left;">
              <span style="font-size:11.5px;font-weight:600;color:var(--muted);white-space:nowrap;">扫码网址:</span>
              <input
                id="pairingBaseOriginInput"
                type="text"
                value="${esc(defaultBaseOrigin)}"
                oninput="updatePairingQrBaseOrigin(this.value)"
                style="flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:11.5px;outline:none;"
              />
            </div>
            <div id="pairingQrSvgWrap" style="display:flex;justify-content:center;margin:8px 0 12px;">
              ${qrSvgHtml}
            </div>
            <div
              style="font-family:var(--mono);font-size:28px;font-weight:800;letter-spacing:6px;padding:10px 12px;border-radius:12px;background:var(--primary-soft);color:var(--primary);border:1px solid var(--border);user-select:all;"
            >${esc(codeStr)}</div>
            <div id="pairingFullLinkPreview" style="margin-top:6px;font-family:var(--mono);font-size:11px;color:var(--muted);word-break:break-all;">${esc(activePairingLink)}</div>
            <div id="pairingCodeTimerText" style="margin-top:8px;font-size:12.5px;font-weight:600;color:var(--primary);"></div>
            <div style="display:flex;gap:8px;margin-top:14px;">
              <button
                class="primary-block-btn"
                style="margin-top:0;flex:1;"
                onclick="copyCurrentPairingLink()"
              >
                📋 复制免密链接
              </button>
              <button
                class="choice-chip"
                style="padding:0 16px;font-weight:600;"
                onclick="generateNewPairingCode()"
              >
                🔄 重新生成
              </button>
            </div>
          </div>
        `;
      renderCountdown();
      applyLangToDom(body, langPref);
      pairingCountdownTimer = setInterval(() => {
        renderCountdown();
        if (getLangPref() === 'en') applyLangToDom(body, 'en');
      }, 1000);
    } catch (err) {
      body.innerHTML = `<div style="padding:20px;text-align:center;color:var(--red);">❌ 生成失败：${esc((err && err.message) || String(err))}</div>`;
      applyLangToDom(body, langPref);
    }
  }

  async function jumpToSessionFiles(hostId, agentId, cwd) {
    closeSheet('taskActionSheet');
    setCurrentHostId(hostId);
    setFileProjectCwd(cwd);
    if (agentId) {
      openChat(agentId);
      setTimeout(() => {
        void openInChatFileDrawer();
      }, 60);
      return;
    }
    showToast('📂 请先打开任意会话，点右上角「文件速览」浏览项目文件');
  }

  async function deleteTargetSession() {
    if (!confirmSheetDelete) {
      confirmSheetDelete = true;
      renderActionSheet();
      return;
    }
    if (!actionTargetSession) return;
    closeSheet('taskActionSheet');
    showToast('🗑️ 正在删除会话...');
    await dispatchHostCommand(actionTargetHostId, {
      type: 'delete_session',
      agentId: actionTargetSession.id,
    });
    if (getActiveSessionId() === actionTargetSession.id) {
      clearActiveSessionId();
      closeMobileChat();
    }
    setTimeout(fetchState, 600);
  }

  return {
    getActivePairingLink: () => activePairingLink,
    getActionTargetSession: () => actionTargetSession,
    openCurrentSessionActions,
    openSessionActions,
    renderActionSheet,
    toggleReadingTargetSession,
    markTargetSessionReadFinished,
    togglePinTargetSession,
    saveInlineRename,
    shareTargetSession,
    openShareResultSheet,
    deleteShareRecord,
    openPairingCodeSheet,
    closePairingCodeSheet,
    updatePairingQrBaseOrigin,
    copyCurrentPairingLink,
    generateNewPairingCode,
    jumpToSessionFiles,
    deleteTargetSession,
  };
}
