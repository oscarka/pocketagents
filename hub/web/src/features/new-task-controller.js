import { esc, escJsStr } from '../utils/format.ts';
import { fileLoadingSpinnerHtml } from '../utils/filePreview.ts';
import { applyLangToDom } from '../utils/i18n.js';
import { getHostProjects } from '../state/session-store.js';
import {
  renderHarnessBadgeHtml,
  formatCompactProjectLabel,
  buildShortHostNameMap,
  getHostHarnessAvailability,
} from '../utils/session-labels.js';

export function inferHostHomeDir(host, projects = []) {
  const candidates = [
    ...(projects || []).map(p => p.cwd).filter(Boolean),
    ...(host?.bridgeState?.workspaces || []).map(w => w?.cwd).filter(Boolean),
  ];
  for (const c of candidates) {
    const unixHome = /^(\/(?:Users|home)\/[^/]+)/.exec(c);
    if (unixHome) return unixHome[1];
    const winHome = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(c);
    if (winHome) return winHome[1];
  }
  if (candidates[0]) {
    const clean = candidates[0].replace(/[/\\]+$/, '');
    const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
    if (idx > 0) return clean.slice(0, idx);
    return clean;
  }
  return '~';
}

export function computeParentDirPath(dirPath = '') {
  const clean = String(dirPath || '').replace(/[/\\]+$/, '');
  if (!clean || clean === '/' || clean === '~' || /^[A-Za-z]:$/i.test(clean)) return '';
  const sepChar = clean.includes('\\') ? '\\' : '/';
  const idx = clean.lastIndexOf(sepChar);
  if (idx < 0) return '';
  if (idx === 0) return '/';
  const parent = clean.slice(0, idx);
  if (/^[A-Za-z]:$/i.test(parent)) return parent + '\\';
  return parent;
}

export function joinRemotePath(baseDir = '', childName = '', homeFallback = '~') {
  const rawChild = String(childName || '').trim();
  if (!rawChild) return String(baseDir || '').trim();
  if (rawChild.startsWith('/') || /^[A-Za-z]:[/\\]/.test(rawChild)) {
    return rawChild.replace(/[/\\]+$/, '') || '/';
  }
  if (rawChild === '~' || rawChild.startsWith('~/') || rawChild.startsWith('~\\')) {
    if (homeFallback && homeFallback !== '~') {
      const sepChar = homeFallback.includes('\\') ? '\\' : '/';
      const rest = rawChild.slice(2).replace(/^[/\\]+/, '');
      return rest ? `${homeFallback.replace(/[/\\]+$/, '')}${sepChar}${rest}` : homeFallback;
    }
    return rawChild;
  }
  const base = String(baseDir || homeFallback || '~').replace(/[/\\]+$/, '');
  const sepChar = base.includes('\\') ? '\\' : '/';
  return base === '/' ? `/${rawChild}` : `${base}${sepChar}${rawChild}`;
}

export function createNewTaskController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getCurrentHostId = () => 'ALL_HOSTS',
    getLangPref = () => 'zh',
    getNewTaskModel = () => '',
    setNewTaskModel = () => {},
    updateNewTaskModelPill = () => {},
    composerAttachments = { newTask: [] },
    renderAttachmentStrip = () => {},
    openSheet = () => {},
    closeSheet = () => {},
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    dispatchHostCommand = async () => ({ ok: false }),
    fetchState = async () => ({ ok: true }),
    isDictationActiveFor = () => false,
    flushVoiceInputBeforeSend = async () => {},
    stopVoiceInput = () => {},
    showToast = () => {},
    getRelayCtrl = () => null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
  } = deps;

  let newTaskHostId = '';
  let newTaskCwd = '';
  let newTaskHarness = 'dsh';
  let newTaskHarnessUserPicked = false;
  let newTaskProjectSearchQuery = '';
  let newTaskPickerMode = 'recent';
  let newTaskBrowseDir = '';
  let newTaskBrowseLoading = false;
  let newTaskBrowseError = '';
  let newTaskBrowseEntries = [];
  let newTaskBrowseReqSeq = 0;
  let newTaskCreateParentDir = '';
  let newTaskCreateFolderName = '';
  let newTaskCustomIsNew = false;

  function getMemberHarnessScope() {
    const hubState = getHubState();
    const isMemberMode = hubState?.role === 'member';
    const memberInfo = isMemberMode ? (hubState.currentMember || {}) : null;
    const allowedHarnesses = isMemberMode && Array.isArray(memberInfo?.allowedHarnesses) && memberInfo.allowedHarnesses.length > 0
      ? memberInfo.allowedHarnesses
      : isMemberMode
        ? ['dsh']
        : null;
    return { isMemberMode, allowedHarnesses };
  }

  function inferPreferredHarnessForHost(host, opts = null) {
    const scope = opts || getMemberHarnessScope();
    const isMember = Boolean(scope?.isMemberMode ?? scope?.isMember);
    const allowedHarnesses = Array.isArray(scope?.allowedHarnesses) ? scope.allowedHarnesses : null;
    const prefOrder = ['antigravity-ide', 'codex', 'workbuddy', 'claude', 'dsh'];
    const candidates = allowedHarnesses
      ? prefOrder.filter(h => allowedHarnesses.includes(h))
      : prefOrder;
    const pool = candidates.length > 0 ? candidates : (allowedHarnesses || prefOrder);
    if (!host) return pool[0] || 'dsh';
    // Pass 1: strictly prefer harnesses confirmed ready/installed on this host
    for (const pref of pool) {
      if (getHostHarnessAvailability(host, pref, { isMember }) === 'ready') {
        return pref;
      }
    }
    // Pass 2: fall back to harnesses whose status is unknown (never pick a confirmed-unavailable harness)
    for (const pref of pool) {
      if (getHostHarnessAvailability(host, pref, { isMember }) !== 'unavailable') {
        return pref;
      }
    }
    return pool[0] || 'dsh';
  }

  function openNewTaskSheet() {
    getRelayCtrl()?.resetNewTaskRelayDraft?.();
    newTaskHarnessUserPicked = false;
    const hosts = getHubState().hosts || [];
    const currentHostId = getCurrentHostId();
    if (!newTaskHostId || !hosts.some(h => h.hostId === newTaskHostId)) {
      newTaskHostId = currentHostId !== 'ALL_HOSTS' ? currentHostId : (hosts[0]?.hostId || '');
    }
    const host = hosts.find(h => h.hostId === newTaskHostId);
    newTaskHarness = inferPreferredHarnessForHost(host);
    const projects = getHostProjects(host);
    if (!newTaskCwd && projects[0]) newTaskCwd = projects[0].cwd;
    renderNewTaskForm();
    renderAttachmentStrip('newTask');
    openSheet('newTaskSheet');
    try {
      if (windowRef?.__dshVoiceByokStt?.isStreaming?.()) {
        windowRef.__dshVoiceByokStt.prewarm?.();
      }
    } catch { }
    if (!windowRef?.matchMedia?.('(max-width: 768px)')?.matches) {
      setTimeout(() => documentRef?.getElementById('newTaskInput')?.focus?.(), 100);
    }
  }

  function renderNewTaskForm() {
    const hosts = getHubState().hosts || [];
    const hostChips = documentRef?.getElementById('newTaskHostChips');
    if (hosts.length === 0) {
      if (hostChips) {
        hostChips.innerHTML = `
            <div style="font-size:12px;color:#b45309;background:var(--amber-soft);padding:4px 8px;border-radius:6px;width:100%;">
              ⚠️ 暂无在线电脑
            </div>
          `;
      }
    } else if (hostChips) {
      const shortHostMap = buildShortHostNameMap(hosts);
      hostChips.innerHTML = hosts.map(h => {
        const shortName = shortHostMap[h.hostId] || h.hostName;
        const isSel = h.hostId === newTaskHostId;
        return `
            <button type="button" class="context-chip ${isSel ? 'selected' : ''}" title="${esc(h.hostName)}" onclick="selectNewTaskHost('${escJsStr(h.hostId)}')">
              🟢 ${esc(shortName)}
            </button>
          `;
      }).join('');
    }

    const host = hosts.find(h => h.hostId === newTaskHostId);
    const { isMemberMode, allowedHarnesses } = getMemberHarnessScope();
    const harnessChips = documentRef?.getElementById('newTaskHarnessChips');
    if (harnessChips) {
      const allHarnessOpts = [
        { id: 'antigravity-ide', label: 'IDE' },
        { id: 'codex', label: 'Codex' },
        { id: 'workbuddy', label: 'WorkBuddy' },
        { id: 'claude', label: 'Claude' },
        { id: 'dsh', label: 'DSH' },
      ];
      const baseOpts = allowedHarnesses
        ? allHarnessOpts.filter(opt => allowedHarnesses.includes(opt.id))
        : allHarnessOpts;
      const withAvail = baseOpts.map(opt => ({
        ...opt,
        availability: getHostHarnessAvailability(host, opt.id, { isMember: isMemberMode }),
      }));
      const usableOpts = withAvail.filter(opt => opt.availability !== 'unavailable');
      const allUnavailableForMember = isMemberMode && withAvail.length > 0 && usableOpts.length === 0;
      // For shared members, hide uninstalled tools whenever at least one allowed tool is usable
      const harnessOpts = isMemberMode && usableOpts.length > 0 ? usableOpts : withAvail;
      const curOpt = harnessOpts.find(opt => opt.id === newTaskHarness);
      if (
        harnessOpts.length > 0 &&
        (!curOpt || (!newTaskHarnessUserPicked && curOpt.availability === 'unavailable' && usableOpts.length > 0))
      ) {
        newTaskHarness = inferPreferredHarnessForHost(host, { isMemberMode, allowedHarnesses });
        if (!harnessOpts.some(opt => opt.id === newTaskHarness)) {
          newTaskHarness = harnessOpts[0].id;
        }
      }
      harnessChips.innerHTML = harnessOpts.map(opt => {
        const isUnavailable = opt.availability === 'unavailable';
        const isSel = opt.id === newTaskHarness;
        const dimStyle = isUnavailable ? ' style="opacity:0.52;"' : '';
        const titleAttr = isUnavailable ? ' title="当前电脑未检测到此工具"' : '';
        const badgeSuffix = isUnavailable ? ' <span style="font-size:10.5px;opacity:0.85;">(未装)</span>' : '';
        return `
          <button type="button" class="context-chip ${isSel ? 'selected' : ''}"${dimStyle}${titleAttr} onclick="selectNewTaskHarness('${opt.id}')">
            ${renderHarnessBadgeHtml(opt.id, 'chip')} ${esc(opt.label)}${badgeSuffix}
          </button>
        `;
      }).join('');
      const harnessWarnEl = documentRef?.getElementById('newTaskHarnessWarn');
      if (harnessWarnEl) {
        if (allUnavailableForMember) {
          harnessWarnEl.textContent = '⚠️ 所选电脑暂未安装你被授权的 AI 工具，请联系管理员调整共享配置';
          harnessWarnEl.style.display = 'block';
        } else {
          harnessWarnEl.textContent = '';
          harnessWarnEl.style.display = 'none';
        }
      }
    }

    const projects = getHostProjects(host);
    if (!newTaskCwd && projects[0]) {
      newTaskCwd = projects[0].cwd;
      newTaskCustomIsNew = false;
    }

    const sandboxedMember = Boolean(isMemberMode);
    const modeSeg = documentRef?.getElementById('newTaskModeSeg');
    const relaySlot = documentRef?.getElementById('newTaskRelaySmartSlot');
    if (modeSeg) modeSeg.style.display = sandboxedMember ? 'none' : '';
    if (sandboxedMember && relaySlot) relaySlot.style.display = 'none';
    if (sandboxedMember && getRelayCtrl()?.isNewTaskRelayMode?.()) {
      getRelayCtrl()?.resetNewTaskRelayDraft?.();
    }
    const browseBtn = documentRef?.getElementById('newTaskBrowseDirBtn');
    const createBtn = documentRef?.getElementById('newTaskCreateWsBtn');
    const moreBtn = documentRef?.getElementById('newTaskProjMoreBtn');
    if (browseBtn) browseBtn.style.display = sandboxedMember ? 'none' : '';
    if (createBtn) createBtn.style.display = sandboxedMember ? 'none' : '';
    if (moreBtn) {
      moreBtn.style.display = sandboxedMember ? 'none' : '';
      moreBtn.textContent = `全部 (${projects.length}) ▾`;
    }

    const projChips = documentRef?.getElementById('newTaskProjectChips');
    if (projChips) {
      const isKnownProj = projects.some(p => p.cwd === newTaskCwd);
      const customChipHtml =
        newTaskCwd && !isKnownProj
          ? (() => {
            const folderLabel = newTaskCwd.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || newTaskCwd;
            const prefix = newTaskCustomIsNew ? `✨ 新建：${folderLabel}` : `📂 ${folderLabel}`;
            return `<button type="button" class="new-task-proj-pill selected" title="${esc(newTaskCwd)}" onclick="selectNewTaskProject('${escJsStr(newTaskCwd)}', ${newTaskCustomIsNew ? 'true' : 'false'})">${esc(prefix)}</button>`;
          })()
          : '';
      projChips.innerHTML =
        customChipHtml +
        projects
          .map(
            p => `
          <button type="button" class="new-task-proj-pill ${p.cwd === newTaskCwd ? 'selected' : ''}" title="${esc(p.name)} (${esc(p.cwd)})" onclick="selectNewTaskProject('${escJsStr(p.cwd)}', false)">
            📁 ${esc(formatCompactProjectLabel(p.name))}
          </button>
        `
          )
          .join('');
      const selBtn = projChips.querySelector?.('.new-task-proj-pill.selected');
      if (selBtn) {
        setTimeout(() => selBtn.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }), 50);
      }
    }
    const pathBar = documentRef?.getElementById('newTaskSelectedPathBar');
    if (pathBar) {
      pathBar.textContent = newTaskCwd
        ? newTaskCustomIsNew
          ? `📍 将创建新工作区：${newTaskCwd}`
          : `📍 当前工作区：${newTaskCwd}`
        : '';
    }
    updateNewTaskModelPill();
    const langPref = getLangPref();
    if (langPref === 'en') {
      applyLangToDom(documentRef?.getElementById('newTaskSheet'), langPref);
    }
  }

  async function browseNewTaskDir(targetDir) {
    const hosts = getHubState().hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    if (!host) return;
    const projects = getHostProjects(host);
    const dirToLoad = String(targetDir || '').trim() || newTaskBrowseDir || inferHostHomeDir(host, projects);
    newTaskBrowseDir = dirToLoad;
    newTaskBrowseLoading = true;
    newTaskBrowseError = '';
    const seq = ++newTaskBrowseReqSeq;
    renderNewTaskProjectPickerList();
    try {
      const qp = new URLSearchParams({ cwd: dirToLoad, path: '' });
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(host.hostId)}/fs/list?${qp.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (seq !== newTaskBrowseReqSeq) return;
      if (!res.ok || data?.ok === false) {
        newTaskBrowseError = data?.error || `读取目录失败 (HTTP ${res.status})`;
        newTaskBrowseEntries = [];
      } else {
        if (data.rootCwd) newTaskBrowseDir = data.rootCwd;
        newTaskCreateParentDir = newTaskBrowseDir;
        newTaskBrowseEntries = Array.isArray(data.entries) ? data.entries.filter(e => e && e.isDirectory) : [];
      }
    } catch (err) {
      if (seq !== newTaskBrowseReqSeq) return;
      newTaskBrowseError = err?.message || '读取目录失败';
      newTaskBrowseEntries = [];
    } finally {
      if (seq === newTaskBrowseReqSeq) {
        newTaskBrowseLoading = false;
        renderNewTaskProjectPickerList();
      }
    }
  }

  function switchNewTaskPickerMode(mode = 'recent') {
    newTaskPickerMode = mode === 'browse' || mode === 'create' ? mode : 'recent';
    const hosts = getHubState().hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    const homeGuess = inferHostHomeDir(host, projects);
    if (!newTaskBrowseDir) newTaskBrowseDir = homeGuess;
    if (!newTaskCreateParentDir) newTaskCreateParentDir = newTaskBrowseDir || homeGuess;

    documentRef?.getElementById('newTaskTabRecent')?.classList.toggle('active', newTaskPickerMode === 'recent');
    documentRef?.getElementById('newTaskTabBrowse')?.classList.toggle('active', newTaskPickerMode === 'browse');
    documentRef?.getElementById('newTaskTabCreate')?.classList.toggle('active', newTaskPickerMode === 'create');
    const searchWrap = documentRef?.getElementById('newTaskPickerSearchWrap');
    if (searchWrap) searchWrap.style.display = newTaskPickerMode === 'recent' ? 'block' : 'none';

    if (newTaskPickerMode === 'browse') {
      void browseNewTaskDir(newTaskBrowseDir);
      return;
    }
    renderNewTaskProjectPickerList();
    if (newTaskPickerMode === 'create') {
      setTimeout(() => documentRef?.getElementById('newTaskNewWsNameInput')?.focus(), 100);
    }
  }

  function openNewTaskProjectPickerSheet(initialMode = 'recent') {
    newTaskProjectSearchQuery = '';
    const input = documentRef?.getElementById('newTaskProjectSearchInput');
    if (input) input.value = '';
    openSheet('newTaskProjectPickerSheet');
    switchNewTaskPickerMode(initialMode);
    if (initialMode === 'recent' && input && !windowRef?.matchMedia?.('(max-width: 768px)')?.matches) {
      setTimeout(() => input.focus(), 150);
    }
  }

  function filterNewTaskProjects(query) {
    newTaskProjectSearchQuery = String(query || '').trim().toLowerCase();
    renderNewTaskProjectPickerList();
  }

  function selectBrowsedNewTaskDir(dirPath) {
    const clean = String(dirPath || newTaskBrowseDir || '').trim();
    if (!clean) return;
    newTaskCwd = clean;
    newTaskCustomIsNew = false;
    renderNewTaskForm();
    closeSheet('newTaskProjectPickerSheet');
    syncRelayPairIfActive();
  }

  function openCreateUnderCurrentBrowseDir() {
    if (newTaskBrowseDir) newTaskCreateParentDir = newTaskBrowseDir;
    switchNewTaskPickerMode('create');
  }

  function onNewWorkspaceInput(val) {
    newTaskCreateFolderName = String(val || '');
    const hosts = getHubState().hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const homeGuess = inferHostHomeDir(host, getHostProjects(host));
    const targetPath = joinRemotePath(newTaskCreateParentDir || homeGuess, newTaskCreateFolderName, homeGuess);
    const previewEl = documentRef?.getElementById('newTaskCreateResolvedPreview');
    const langPref = getLangPref();
    if (previewEl) {
      previewEl.textContent = newTaskCreateFolderName.trim()
        ? (langPref === 'en' ? `📍 Will create workspace: ${targetPath}` : `📍 将创建新工作区：${targetPath}`)
        : (langPref === 'en' ? `📍 Parent: ${newTaskCreateParentDir || homeGuess}` : `📍 父目录：${newTaskCreateParentDir || homeGuess}`);
    }
  }

  function confirmCreateNewWorkspace() {
    const raw = String(newTaskCreateFolderName || documentRef?.getElementById('newTaskNewWsNameInput')?.value || '').trim();
    const langPref = getLangPref();
    if (!raw) {
      showToast(langPref === 'en' ? '⚠️ Please enter a new folder name or path' : '⚠️ 请输入新工作区文件夹名称或路径');
      documentRef?.getElementById('newTaskNewWsNameInput')?.focus();
      return;
    }
    const hosts = getHubState().hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const homeGuess = inferHostHomeDir(host, getHostProjects(host));
    const resolved = joinRemotePath(newTaskCreateParentDir || homeGuess, raw, homeGuess);
    newTaskCwd = resolved;
    newTaskCustomIsNew = true;
    newTaskCreateFolderName = '';
    renderNewTaskForm();
    closeSheet('newTaskProjectPickerSheet');
    syncRelayPairIfActive();
  }

  function renderNewTaskProjectPickerList() {
    const body = documentRef?.getElementById('newTaskProjectPickerBody');
    if (!body) return;
    const hosts = getHubState().hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    const homeGuess = inferHostHomeDir(host, projects);
    const langPref = getLangPref();

    if (newTaskPickerMode === 'browse') {
      const curDir = newTaskBrowseDir || homeGuess;
      const parentDir = computeParentDirPath(curDir);
      body.innerHTML = `
        <div style="padding:10px 12px;background:var(--subtle);border:1px solid var(--border);border-radius:12px;margin-bottom:10px;">
          <div style="font-size:11.5px;color:var(--muted);word-break:break-all;margin-bottom:8px;">📂 ${esc(curDir)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;padding:7px 12px;font-size:12.5px;" onclick="selectBrowsedNewTaskDir('${escJsStr(curDir)}')">✓ 选定此目录作为工作区</button>
            <button type="button" class="pill-action-btn" style="padding:7px 10px;font-size:12.5px;" onclick="openCreateUnderCurrentBrowseDir()">＋ 新工作区</button>
          </div>
        </div>
        ${parentDir ? `
          <div class="host-option" onclick="browseNewTaskDir('${escJsStr(parentDir)}')">
            <div style="font-size:13px;font-weight:600;color:var(--primary);">⬆️ 返回上一级目录</div>
            <span style="font-size:11px;color:var(--muted);margin-left:auto;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(parentDir)}</span>
          </div>
        ` : ''}
        ${newTaskBrowseLoading ? fileLoadingSpinnerHtml('正在读取电脑目录…') : newTaskBrowseError ? `
          <div style="padding:18px 12px;text-align:center;color:#dc2626;font-size:12.5px;">⚠️ ${esc(newTaskBrowseError)}</div>
        ` : newTaskBrowseEntries.length === 0 ? `
          <div style="padding:20px 12px;text-align:center;color:var(--muted);font-size:12.5px;">此目录下暂无子文件夹</div>
        ` : newTaskBrowseEntries.map(dir => {
        const childFull = joinRemotePath(curDir, dir.name, homeGuess);
        return `
            <div class="host-option" onclick="browseNewTaskDir('${escJsStr(childFull)}')">
              <div style="min-width:0;flex:1;display:flex;align-items:center;gap:8px;">
                <span>📁</span>
                <span style="font-size:13.5px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(dir.name)}</span>
              </div>
              <span style="font-size:12px;color:var(--muted);">›</span>
            </div>
          `;
      }).join('')}
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    if (newTaskPickerMode === 'create') {
      const parentDir = newTaskCreateParentDir || homeGuess;
      const previewTarget = newTaskCreateFolderName.trim()
        ? `📍 将创建新工作区：${joinRemotePath(parentDir, newTaskCreateFolderName, homeGuess)}`
        : `📍 父目录：${parentDir}`;
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;padding:4px 2px 8px;">
          <div style="padding:10px 12px;background:var(--subtle);border:1px solid var(--border);border-radius:12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">📂 父级目录（新文件夹将建在此目录下）</span>
              <button type="button" class="proj-header-more-btn" onclick="switchNewTaskPickerMode('browse')">更改父目录…</button>
            </div>
            <div style="font-size:12px;color:var(--text);word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${esc(parentDir)}</div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">📝 新项目文件夹名称（或直接填完整路径）</div>
            <input
              type="text"
              class="auth-input"
              id="newTaskNewWsNameInput"
              value="${esc(newTaskCreateFolderName)}"
              placeholder="例如：my-new-app 或 ~/projects/demo"
              style="margin:0;"
              oninput="onNewWorkspaceInput(this.value)"
              onkeydown="if(event.key==='Enter'){event.preventDefault();confirmCreateNewWorkspace();}"
            />
            <div id="newTaskCreateResolvedPreview" style="margin-top:8px;font-size:11.5px;color:var(--primary);word-break:break-all;">${esc(previewTarget)}</div>
          </div>
          <button type="button" class="primary-block-btn" onclick="confirmCreateNewWorkspace()">✨ 创建并选定新工作区</button>
        </div>
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    const q = newTaskProjectSearchQuery;
    const filtered = projects.filter(p => !q || p.name.toLowerCase().includes(q) || p.cwd.toLowerCase().includes(q));

    if (filtered.length === 0) {
      body.innerHTML = `
        <div style="padding:20px 12px;text-align:center;color:var(--muted);font-size:13px;">
          <div style="margin-bottom:12px;">未找到匹配的项目文件夹</div>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button type="button" class="pill-action-btn" onclick="switchNewTaskPickerMode('browse')">📂 选择目录</button>
            <button type="button" class="pill-action-btn primary" onclick="switchNewTaskPickerMode('create')">＋ 新工作区</button>
          </div>
        </div>
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    body.innerHTML = filtered.map(p => {
      const isSel = p.cwd === newTaskCwd;
      return `
        <div class="host-option ${isSel ? 'selected' : ''}" onclick="selectNewTaskProject('${escJsStr(p.cwd)}', false); closeSheet('newTaskProjectPickerSheet');">
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:700;color:var(--text);">📁 ${esc(p.name)}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.cwd)}</div>
          </div>
          ${isSel ? '<span style="color:var(--primary);font-weight:700;margin-left:8px;">✓</span>' : ''}
        </div>
      `;
    }).join('');
    if (langPref === 'en') applyLangToDom(body, langPref);
  }

  function syncRelayPairIfActive() {
    const relayCtrl = getRelayCtrl();
    if (relayCtrl?.isNewTaskRelayMode?.()) {
      void relayCtrl.refreshPairPlan({
        builderHostId: newTaskHostId,
        cwd: newTaskCwd,
        project: newTaskCwd ? newTaskCwd.split(/[/\\]/).filter(Boolean).pop() || '' : '',
        harness: newTaskHarness,
      });
    }
  }

  function selectNewTaskHost(id) {
    newTaskHostId = id;
    newTaskCwd = '';
    newTaskCustomIsNew = false;
    newTaskBrowseDir = '';
    newTaskCreateParentDir = '';
    const host = (getHubState().hosts || []).find(h => h.hostId === id);
    const { isMemberMode } = getMemberHarnessScope();
    if (
      !newTaskHarnessUserPicked ||
      (host && getHostHarnessAvailability(host, newTaskHarness, { isMember: isMemberMode }) === 'unavailable')
    ) {
      newTaskHarness = inferPreferredHarnessForHost(host);
      newTaskHarnessUserPicked = false;
      setNewTaskModel('');
    }
    renderNewTaskForm();
    syncRelayPairIfActive();
  }

  function selectNewTaskHarness(h) {
    newTaskHarness = h;
    newTaskHarnessUserPicked = true;
    setNewTaskModel('');
    renderNewTaskForm();
    const hosts = getHubState().hosts || [];
    const host = hosts.find(item => item.hostId === newTaskHostId);
    const { isMemberMode } = getMemberHarnessScope();
    if (host && getHostHarnessAvailability(host, h, { isMember: isMemberMode }) === 'unavailable') {
      const label = h === 'antigravity-ide'
        ? 'Antigravity IDE'
        : h === 'codex'
          ? 'Codex'
          : h === 'workbuddy'
            ? 'WorkBuddy'
            : h === 'claude'
              ? 'Claude'
              : 'DSH';
      showToast(`⚠️ 当前电脑未检测到 ${label}，发起任务可能会失败`);
    }
    syncRelayPairIfActive();
  }

  function selectNewTaskProject(cwd, isNew = false) {
    newTaskCwd = cwd;
    newTaskCustomIsNew = Boolean(isNew);
    renderNewTaskForm();
    const relayCtrl = getRelayCtrl();
    if (relayCtrl?.isNewTaskRelayMode?.()) {
      void relayCtrl.refreshPairPlan({
        builderHostId: newTaskHostId,
        cwd: newTaskCwd,
        project: newTaskCwd ? newTaskCwd.split(/[/\\]/).filter(Boolean).pop() || '' : '',
        harness: newTaskHarness,
      });
    }
  }

  function fillQuickPrompt(text) {
    const box = documentRef?.getElementById('newTaskInput');
    if (box) {
      box.value = text;
      box.focus();
    }
  }

  function restoreNewTaskDraftOnError(rawText, pendingAttachments) {
    const inputEl = documentRef?.getElementById('newTaskInput');
    if (inputEl && !inputEl.value.trim() && rawText) {
      inputEl.value = rawText;
    }
    if (Array.isArray(pendingAttachments) && pendingAttachments.length > 0 && composerAttachments.newTask.length === 0) {
      composerAttachments.newTask = pendingAttachments;
      renderAttachmentStrip('newTask');
    }
    if (!documentRef?.body?.classList?.contains?.('mobile-chat-open')) {
      renderNewTaskForm();
      openSheet('newTaskSheet');
    }
  }

  async function watchNewSessionResult({ cmdId, rawText, pendingAttachments } = {}) {
    const cleanCmdId = String(cmdId || '').trim();
    if (!cleanCmdId) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let data = null;
      try {
        const res = await apiFetch(`/api/commands/${encodeURIComponent(cleanCmdId)}?waitMs=10000`);
        if (!res || !res.ok) return;
        data = await res.json().catch(() => null);
      } catch {
        return;
      }
      if (!data?.ready || !data.result) continue;
      if (data.result.ok === false) {
        restoreNewTaskDraftOnError(rawText, pendingAttachments);
        showToast('❌ 创建任务失败：' + (data.result.error || '电脑端执行失败，请切换其他 AI 工具重试'));
        return;
      }
      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => void fetchState({ silent: true, forceFresh: true }), 1200);
      return;
    }
    void fetchState({ silent: true, forceFresh: true });
  }

  async function submitNewTask() {
    if (isDictationActiveFor('newTaskInput')) {
      await flushVoiceInputBeforeSend('newTaskInput');
    } else {
      stopVoiceInput();
    }
    const inputEl = documentRef?.getElementById('newTaskInput');
    const rawText = inputEl ? inputEl.value.trim() : '';
    const pendingAttachments = composerAttachments.newTask.slice();
    const hubState = getHubState();
    const targetHost = (hubState.hosts || []).find(h => h.hostId === newTaskHostId) || null;
    if (!newTaskHostId || (hubState.hosts || []).length === 0) {
      showToast('⚠️ 请先接入一台电脑后再创建远程任务');
      return;
    }
    const { isMemberMode } = getMemberHarnessScope();
    if (isMemberMode && targetHost && getHostHarnessAvailability(targetHost, newTaskHarness, { isMember: true }) === 'unavailable') {
      showToast('⚠️ 当前电脑未安装该 AI 工具，请切换其他可用工具再试');
      return;
    }
    if (!rawText && pendingAttachments.length === 0) {
      showToast('请输入任务指令或上传文件/图片');
      return;
    }
    const isImgAtt = a => {
      if (!a) return false;
      if (a.kind === 'image') return true;
      if (a.kind === 'file') return false;
      const m = String(a.mimeType || a.type || '').toLowerCase();
      return m.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|avif)$/i.test(String(a.name || ''));
    };
    const allImages = pendingAttachments.length > 0 && pendingAttachments.every(isImgAtt);
    const allFiles = pendingAttachments.length > 0 && pendingAttachments.every(a => !isImgAtt(a));
    const text = rawText || (
      allImages
        ? '请查看我上传的截图并帮我分析处理。'
        : allFiles
          ? '请查看我上传的文件并帮我分析处理。'
          : '请查看我上传的附件并帮我分析处理。'
    );
    if (inputEl) inputEl.value = '';
    composerAttachments.newTask = [];
    renderAttachmentStrip('newTask');
    closeSheet('newTaskSheet');
    const relayCtrl = getRelayCtrl();
    if (relayCtrl?.isNewTaskRelayMode?.()) {
      const chosenModel = getNewTaskModel();
      const projName = newTaskCwd ? newTaskCwd.split(/[/\\]/).filter(Boolean).pop() || '' : '';
      const relayRes = await relayCtrl.launchFromNewTask({
        hostId: newTaskHostId,
        harness: newTaskHarness,
        cwd: newTaskCwd,
        project: projName,
        model: chosenModel,
        goal: text,
      });
      if (!relayRes || relayRes.ok === false) {
        if (inputEl && !inputEl.value.trim() && rawText) inputEl.value = rawText;
        openSheet('newTaskSheet');
      }
      return;
    }
    const engineName = newTaskHarness === 'antigravity-ide'
      ? 'Antigravity IDE'
      : newTaskHarness === 'codex'
        ? 'OpenAI Codex'
        : newTaskHarness === 'workbuddy'
          ? 'WorkBuddy'
          : newTaskHarness === 'claude'
            ? 'Claude Code'
            : 'DeepSeek Harness';
    showToast(`🚀 正在远程电脑 (${engineName}) 创建新任务...`);
    const chosenModel = getNewTaskModel();
    let dispatchRes = null;
    try {
      dispatchRes = await dispatchHostCommand(newTaskHostId, {
        type: 'new_session',
        harness: newTaskHarness,
        cwd: newTaskCwd,
        ...(newTaskCustomIsNew ? { createDir: true } : {}),
        title: text.slice(0, 28),
        prompt: text,
        ...(chosenModel ? { model: chosenModel } : {}),
        ...(pendingAttachments.length > 0
          ? {
            attachments: pendingAttachments.map(a => ({
              name: a.name,
              mimeType: a.mimeType,
              dataBase64: a.dataBase64,
            })),
          }
          : {}),
      });
    } catch (err) {
      dispatchRes = { ok: false, error: err?.message || '网络请求失败' };
    }
    if (!dispatchRes || dispatchRes.ok === false) {
      restoreNewTaskDraftOnError(rawText, pendingAttachments);
      showToast('❌ 创建任务失败：' + (dispatchRes?.error || '请重试'));
      return;
    }
    if (dispatchRes.queued) {
      showToast('⏳ 电脑当前离线，新任务已排队，上线后自动创建');
      setTimeout(() => void fetchState({ silent: true }), 800);
      return;
    }
    const dispatchedCmdId = String(dispatchRes?.command?.id || '').trim();
    if (dispatchedCmdId) {
      void watchNewSessionResult({
        cmdId: dispatchedCmdId,
        rawText,
        pendingAttachments,
      });
    } else {
      setTimeout(() => void fetchState({ silent: true }), 800);
    }
  }

  return {
    getNewTaskHostId: () => newTaskHostId,
    getNewTaskHarness: () => newTaskHarness,
    getNewTaskCwd: () => newTaskCwd,
    setNewTaskDraftTarget: (hostId, cwd) => {
      newTaskHostId = hostId;
      newTaskCwd = cwd;
    },
    openNewTaskSheet,
    renderNewTaskForm,
    browseNewTaskDir,
    switchNewTaskPickerMode,
    openNewTaskProjectPickerSheet,
    filterNewTaskProjects,
    selectBrowsedNewTaskDir,
    openCreateUnderCurrentBrowseDir,
    onNewWorkspaceInput,
    confirmCreateNewWorkspace,
    renderNewTaskProjectPickerList,
    selectNewTaskHost,
    selectNewTaskHarness,
    selectNewTaskProject,
    fillQuickPrompt,
    submitNewTask,
  };
}
