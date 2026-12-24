/**
 * PocketAgents Native Multi-Host Relay Frontend Controller.
 * Powers:
 *  - Mode switcher & 1-line smart auto-pairing inside existing newTaskSheet
 *  - Home list active grouped section + folded 1-line settled rows
 *  - Fullscreen Relay Overview Stage (3-tab switch to Builder/Verifier sub-chats, live video, inline approvals, dispute ruling, extend +2/+5/+10/custom, settle/cleanup)
 *  - 1-tap "转双机闭环" from any existing session without mutating the old chat
 */
import { esc, escJsStr, formatTime } from '../utils/format.ts';
import { buildShortHostNameMap } from '../utils/session-labels.js';
import { applyLangToDom, getLangPref, registerExactZhToEn, registerPatternZhToEn } from '../utils/i18n.js';

let relayI18nRegistered = false;
function ensureRelayI18nRegistered() {
  if (relayI18nRegistered) return;
  relayI18nRegistered = true;
  registerExactZhToEn({
    '合并中…': 'Merging…',
    '已合并到主干': 'Merged to Main',
    '已通过 · 待收尾': 'Approved · Ready to Settle',
    '起草范围中': 'Drafting Scope',
    '待确认范围': 'Scope Confirmation Needed',
    '自动接力中': 'Auto Relay Active',
    '等待电脑上线': 'Waiting for Host',
    '你正在手动接管': 'Manual Takeover',
    '双机分歧待裁决': 'Dispute Needs Ruling',
    '缺权限或 .env': 'Missing Auth or .env',
    '超时/配额暂停': 'Paused (Timeout / Quota)',
    '已暂停': 'Paused',
    '已满轮待续': 'Max Rounds Reached',
    '防空转已熔断': 'Loop Guard Paused',
    '已合并归档': 'Merged & Archived',
    '已完成': 'Completed',
    '已放弃': 'Discarded',
    '就绪': 'Ready',
    '达标进度（已过项自动锁定防改坏）': 'Progress (Passed items auto-locked)',
    '⏳ 等待验收机锁定第一项达标结果': '⏳ Waiting for verifier to lock first passed check',
    '▶ 继续自动接力': '▶ Resume Auto Relay',
    '＋ 追加轮数（+2/+5/+10）': '+ Extend Rounds (+2/+5/+10)',
    '切纯代码+单测验收': 'Switch to Code + Unit Tests Only',
    '＋ 续轮': '+ Extend',
    '放弃分支': 'Discard Branch',
    '＋ 还有想改的（续轮）': '+ Request More Changes (Extend)',
    '🧹 归档并清理临时副本': '🧹 Archive & Clean Up',
    '✓ 收起归档（可在顶部「🔁 闭环」随时回看）': '✓ Archive (Reopen anytime from 🔁 Relays)',
    '🔵 看合并进度 ›': '🔵 View Merge Progress ›',
    '✅ 最终达标项': '✅ Final Passed Checks',
    '看原文 ›': 'Transcript ›',
    '收起': 'Collapse',
    '展开': 'Expand',
    '详情': 'Details',
    '🧠 黑板大管家': '🧠 Blackboard Manager',
    '🎙 语音问': '🎙 Ask by Voice',
    '💡 管家建议': '💡 Manager Advice',
    '🔍 卡在哪了？': '🔍 What’s Stuck?',
    '✨ 目前成果？': '✨ Progress So Far?',
    '🛡 护栏干了啥？': '🛡 Guard Actions?',
    '问管家': 'Ask',
    '查询中…': 'Checking…',
    '⚡ 黑匣子直答': '⚡ Black-Box Direct',
    '🧠 云端大脑总结': '🧠 Cloud Summary',
    '📋 复制完整黑匣子诊断单': '📋 Copy Black-Box Report',
    '展开排查 ▾': 'Inspect ▾',
    '收起 ▴': 'Collapse ▴',
    '管家拍板': 'Manager',
    '取消任务': 'Cancel Task',
    '⏸ 暂停': '⏸ Pause',
    '⏳ 处理中…': '⏳ Working…',
    '待确认操作': 'Approval Needed',
    '选择题待选': 'AI Question',
    '分歧待裁决': 'Dispute Ruling',
    '验完待拍板': 'Ready to Settle',
    '满轮待续': 'Max Rounds',
    '熔断待定夺': 'Loop Guard',
    '暂停待处理': 'Paused',
    '＋ 自定义续轮（+2/+5/+10）': '+ Custom Rounds (+2/+5/+10)',
    '🔄 重试本轮': '🔄 Retry Turn',
    '进总览 & 看录屏 ›': 'Overview & Video ›',
    '🔁 双机闭环中': '🔁 Active Relays',
  });
  registerPatternZhToEn([
    [/^📜 接力轨迹（共 (\d+) 条）$/, '📜 Relay Timeline ($1 turns)'],
    [/^🔍 运转黑匣子日志（(\d+) 条）$/, '🔍 Black-Box Diagnostics ($1 events)'],
    [/^🟡 管家待拍板 · 待确认操作$/, '🟡 Needs Decision · Approval Needed'],
    [/^🟡 管家待拍板 · 选择题待选$/, '🟡 Needs Decision · AI Question'],
    [/^🟡 管家待拍板 · 分歧待裁决$/, '🟡 Needs Decision · Dispute Ruling'],
    [/^🟡 管家待拍板 · 待确认范围$/, '🟡 Needs Decision · Confirm Scope'],
    [/^🟡 管家待拍板 · 验完待拍板$/, '🟡 Needs Decision · Ready to Settle'],
    [/^🟡 管家待拍板 · 满轮待续$/, '🟡 Needs Decision · Max Rounds'],
    [/^🟡 管家待拍板 · 熔断待定夺$/, '🟡 Needs Decision · Loop Guard'],
    [/^🟡 管家待拍板 · 暂停待处理$/, '🟡 Needs Decision · Paused'],
    [/^🟡 管家待拍板 · (.+)$/, '🟡 Needs Decision · $1'],
    [/^🛡 后台静默护栏已触发 (\d+) 次（不白烧轮次）$/, '🛡 Silent Guards Triggered $1x (No Rounds Wasted)'],
    [/^(\d+) \/ (\d+) 轮$/, 'Round $1 / $2'],
    [/^🎬 第 (\d+) 轮操作录屏$/, '🎬 Round $1 Operation Recording'],
    [/^核对码 (.+)$/, 'Code $1'],
    [/^上限 (\d+) → (.+)$/, 'Cap $1 → $2'],
    [/^🚀 追加 (.+) 轮并继续跑$/, '🚀 Add $1 Rounds & Resume'],
  ]);
}

function getRelayStatusLabel(status = '', cleanupStatus = null) {
  if (status === 'APPROVED') {
    if (cleanupStatus?.mergeState === 'merging') {
      return { text: '合并中…', tone: 'teal' };
    }
    if (cleanupStatus?.mergeState === 'merged' || cleanupStatus?.mergedToMain) {
      return { text: '已合并到主干', tone: 'green' };
    }
    return { text: '已通过 · 待收尾', tone: 'green' };
  }
  switch (status) {
    case 'SCOPING': return { text: '起草范围中', tone: 'teal' };
    case 'WAITING_SCOPE_CONFIRM': return { text: '待确认范围', tone: 'amber' };
    case 'ACTIVE': return { text: '自动接力中', tone: 'teal' };
    case 'WAITING_HOST_ONLINE': return { text: '等待电脑上线', tone: 'amber' };
    case 'PAUSED_USER_TAKEOVER': return { text: '你正在手动接管', tone: 'amber' };
    case 'PAUSED_DISPUTE': return { text: '双机分歧待裁决', tone: 'amber' };
    case 'PAUSED_AUTH_OR_ENV': return { text: '缺权限或 .env', tone: 'amber' };
    case 'PAUSED_TIMEOUT_OR_QUOTA': return { text: '超时/配额暂停', tone: 'amber' };
    case 'PAUSED_MANUAL': return { text: '已暂停', tone: 'amber' };
    case 'PAUSED_MAX_ROUNDS': return { text: '已满轮待续', tone: 'amber' };
    case 'ESCALATED_TO_HUMAN': return { text: '防空转已熔断', tone: 'amber' };
    case 'SETTLED': return { text: cleanupStatus?.mergedToMain ? '已合并归档' : '已完成', tone: 'green' };
    case 'CANCELLED': return { text: '已放弃', tone: 'gray' };
    default: return { text: status || '就绪', tone: 'teal' };
  }
}

export function createNativeRelayController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [], relays: [] }),
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    openChat = () => {},
    closeMobileChat = () => {},
    rawCloseChat = null,
    isDesktopSplitLayout = () => false,
    trackOverlay = null,
    dismissOverlay = null,
    clearOverlaysForNavigation = null,
    mountSmartVideoElement = null,
    onVideoContainerClosed = null,
    openImageLightbox = null,
    openFullscreenHtmlOverlay = null,
    onStageMounted = null,
    showToast = () => {},
    dispatchHostCommand = async () => ({ ok: false }),
    renderAll = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
  } = deps;

  // New-task modal relay state
  let newTaskRelayMode = false;
  let newTaskRelayAdjustOpen = false;
  let selectedVerifierHostId = '';
  let selectedMaxRounds = 10;
  let selectedStartMode = 'auto';
  let autoApproveSafe = true;
  let draftSourceChat = null;
  let lastPairPlan = null;
  let lastPairPlanKey = '';
  let pairPlanLoading = false;

  // Active fullscreen relay detail state
  let activeRelayId = '';
  let activeRelayDetail = null;
  let activeSubChatRelayId = '';
  let extendTargetRelayId = '';
  let extendPreset = 10;
  let showGuardDetails = false;
  let showChangedFiles = false;
  let showDiagnostics = false;
  let showAllDiagEvents = false;
  let secretaryAnswer = null; // { question, answer, mode, at }
  let secretaryAsking = false;
  let secretaryPendingConfirmId = '';
  let secretaryInputDraft = '';
  let secretaryInputDraftRelayId = '';
  let relayActionInFlight = '';
  let mergeConfirmPendingRelayId = '';
  let lastFetchedLang = '';
  let refreshInFlight = false;
  let lastRefreshAt = 0;
  let lastRefreshedSig = '';
  let lastRenderedStageSig = '';
  let lastStageShots = [];
  let deferredStageRefresh = false;

  function getCurrentLang() {
    return getLangPref() === 'en' ? 'en' : 'zh';
  }

  function ensureRelayStageDom() {
    if (!documentRef) return;
    const hostRoot = documentRef.querySelector('.app-shell') || documentRef.body;
    if (!hostRoot) return;
    if (!documentRef.getElementById('relayFullscreen')) {
      const stage = documentRef.createElement('section');
      stage.className = 'nr-stage';
      stage.id = 'relayFullscreen';
      stage.setAttribute('aria-hidden', 'true');
      stage.innerHTML = `
        <div class="nr-stage-nav">
          <button type="button" class="back-btn" onclick="window.closeRelayStage && window.closeRelayStage()">‹ 返回</button>
          <div class="nr-stage-nav-mid">
            <div class="nr-stage-title" id="relayStageTitle">双机自动闭环</div>
            <div class="nr-stage-sub" id="relayStageSub">加载中...</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;" id="relayStageNavActions"></div>
        </div>
        <div class="nr-view-tabs" id="relayStageTabs">
          <button type="button" class="nr-vtab active" data-nr-tab="overview">📊 总览进度</button>
          <button type="button" class="nr-vtab" data-nr-tab="builder" onclick="window.openRelaySubChat && window.openRelaySubChat('builder')">🔵 开发原文</button>
          <button type="button" class="nr-vtab" data-nr-tab="verifier" onclick="window.openRelaySubChat && window.openRelaySubChat('verifier')">🟣 验收原文</button>
        </div>
        <div class="nr-stage-body" id="relayStageBody"></div>
        <div class="nr-stage-composer">
          <div class="nr-composer-inner">
            <textarea class="nr-composer-input" id="relayInterveneInput" rows="2" placeholder="随时插话纠偏（最高优先级发给两台电脑）..."></textarea>
            <div class="nr-composer-bar">
              <div style="display:flex;gap:6px;align-items:center;">
                <button type="button" class="new-task-tool-btn" id="relayVoiceBtn" onclick="event.preventDefault();event.stopPropagation();window.toggleVoiceInput && window.toggleVoiceInput('relayInterveneInput','relayVoiceBtn')">🎤 语音</button>
                <button type="button" class="new-task-tool-btn" onclick="window.openRelayExtendSheet && window.openRelayExtendSheet()">＋ 续轮</button>
              </div>
              <button type="button" class="send-btn composer-send-btn" onclick="window.sendRelayIntervene && window.sendRelayIntervene()">发送</button>
            </div>
          </div>
        </div>
      `;
      hostRoot.appendChild(stage);
      if (typeof onStageMounted === 'function') {
        try { onStageMounted(stage); } catch { }
      }
    }
    if (!documentRef.getElementById('relayExtendSheet')) {
      const sheet = documentRef.createElement('div');
      sheet.className = 'sheet-backdrop';
      sheet.id = 'relayExtendSheet';
      sheet.onclick = e => {
        if (e.target === sheet) closeSheet('relayExtendSheet');
      };
      sheet.innerHTML = `
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `;
      hostRoot.appendChild(sheet);
    }
  }

  ensureRelayStageDom();

  function isNewTaskRelayMode() {
    return newTaskRelayMode;
  }

  function resetNewTaskRelayDraft() {
    newTaskRelayMode = false;
    newTaskRelayAdjustOpen = false;
    selectedVerifierHostId = '';
    selectedMaxRounds = 10;
    selectedStartMode = 'auto';
    draftSourceChat = null;
    updateNewTaskRelayDom();
  }

  function setNewTaskRelayMode(enabled, ctx = {}) {
    newTaskRelayMode = Boolean(enabled);
    if (!newTaskRelayMode) {
      newTaskRelayAdjustOpen = false;
    } else {
      void refreshPairPlan(ctx);
    }
    updateNewTaskRelayDom(ctx);
  }

  function toggleNewTaskRelayAdjust() {
    newTaskRelayAdjustOpen = !newTaskRelayAdjustOpen;
    updateNewTaskRelayDom();
  }

  function selectRelayVerifierHost(hostId) {
    selectedVerifierHostId = String(hostId || '').trim();
    updateNewTaskRelayDom();
  }

  function selectRelayMaxRounds(rounds) {
    selectedMaxRounds = Math.max(2, Math.min(30, Number.parseInt(String(rounds || 10), 10) || 10));
    updateNewTaskRelayDom();
  }

  function selectRelayStartMode(mode) {
    selectedStartMode = mode === 'scoping' || mode === 'direct' ? mode : 'auto';
    updateNewTaskRelayDom();
  }

  function toggleRelayAutoApproveSafe() {
    autoApproveSafe = !autoApproveSafe;
    updateNewTaskRelayDom();
  }

  async function apiJson(url, opts = {}) {
    const resp = await apiFetch(url, {
      ...opts,
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
    if (resp && typeof resp.json === 'function') {
      return await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
    }
    return resp || { ok: false };
  }

  async function refreshPairPlan({ builderHostId = '', cwd = '', project = '', harness = 'antigravity-ide' } = {}) {
    const key = `${builderHostId}|${cwd}|${project}|${harness}`;
    if (pairPlanLoading && key === lastPairPlanKey) return;
    const keyChanged = key !== lastPairPlanKey;
    lastPairPlanKey = key;
    if (keyChanged) {
      lastPairPlan = null;
    }
    pairPlanLoading = true;
    if (keyChanged) {
      updateNewTaskRelayDom();
    }
    try {
      const qs = new URLSearchParams({
        builderHostId: String(builderHostId || ''),
        cwd: String(cwd || ''),
        project: String(project || ''),
        harness: String(harness || 'antigravity-ide'),
      });
      const res = await apiJson(`/api/relay/pair-plan?${qs.toString()}`);
      if (res?.ok && lastPairPlanKey === key) {
        lastPairPlan = res;
      }
    } catch {
      // ignore
    } finally {
      if (lastPairPlanKey === key) {
        pairPlanLoading = false;
        updateNewTaskRelayDom();
      }
    }
  }

  function updateNewTaskRelayDom(ctx = {}) {
    const segSingle = documentRef?.getElementById('newTaskModeSingleBtn');
    const segRelay = documentRef?.getElementById('newTaskModeRelayBtn');
    const hostLabel = documentRef?.getElementById('newTaskHostLabel');
    const slot = documentRef?.getElementById('newTaskRelaySmartSlot');
    const submitBtn = documentRef?.getElementById('newTaskSubmitBtn');
    const inputEl = documentRef?.getElementById('newTaskInput');

    if (segSingle) segSingle.classList.toggle('active', !newTaskRelayMode);
    if (segRelay) {
      segRelay.classList.toggle('active', newTaskRelayMode);
      segRelay.classList.toggle('is-relay', newTaskRelayMode);
    }
    if (hostLabel) {
      hostLabel.textContent = newTaskRelayMode ? '💻 开发电脑' : '💻 执行电脑';
    }
    if (submitBtn) {
      submitBtn.textContent = newTaskRelayMode
        ? '🚀 一键自动建双机对话并开跑'
        : '🚀 立即在电脑上启动任务';
      submitBtn.style.background = newTaskRelayMode ? '#0d7a71' : '';
    }
    if (inputEl && newTaskRelayMode && !inputEl.value) {
      inputEl.placeholder = '用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...';
    } else if (inputEl && !newTaskRelayMode) {
      inputEl.placeholder = '输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...';
    }

    if (!slot) return;
    if (!newTaskRelayMode) {
      slot.style.display = 'none';
      slot.innerHTML = '';
      return;
    }

    slot.style.display = 'block';
    const plan = lastPairPlan;
    const hosts = plan?.hosts || [];
    const shortHostMap = buildShortHostNameMap(Array.isArray(getHubState()?.hosts) ? getHubState().hosts : hosts);
    const chosenV = selectedVerifierHostId
      ? hosts.find(h => h.hostId === selectedVerifierHostId)
      : plan?.recommendedVerifier;
    const vName = chosenV ? (shortHostMap[chosenV.hostId] || chosenV.hostName || '验收机') : '正在智能匹配验收机...';
    const isSameHost = chosenV && plan?.builderHostId && chosenV.hostId === plan.builderHostId;
    const gitCheck = plan?.gitCheck || null;
    const missingGitRemoteForDual = Boolean(gitCheck?.checked && !gitCheck.hasGitRemote && !isSameHost);

    if (submitBtn && newTaskRelayMode) {
      if (missingGitRemoteForDual) {
        submitBtn.textContent = '⚠️ 请先换 Git 项目或改用本机双开';
        submitBtn.style.background = '#d97706';
      } else {
        submitBtn.textContent = isSameHost
          ? '🚀 启动本机双开隔离闭环'
          : '🚀 一键自动建双机对话并开跑';
        submitBtn.style.background = '#0d7a71';
      }
    }

    const summaryLine = !plan
      ? '正在自动扫描各台电脑在线状态与项目 Git 状态...'
      : missingGitRemoteForDual
        ? `项目「${plan.project || '当前目录'}」${gitCheck?.isGitRepo ? '还没有配置 Git 远程仓库' : '还没有初始化 Git 仓库'}，另一台电脑「${vName}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`
        : isSameHost
          ? `本机隔离双开（自动新建 2 个全新对话${gitCheck?.isGitRepo ? ' + 独立分支' : ' · 纯本地目录'} · 最多 ${selectedMaxRounds} 轮）`
          : chosenV?.hasMatchingProject
            ? `自动在两台电脑各开 1 个全新对话（不碰老对话）· ${vName} 已有同名项目 · 仅推独立分支 · 最多 ${selectedMaxRounds} 轮`
            : `自动在两台电脑各开 1 个全新对话（不碰老对话）· ${vName} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${selectedMaxRounds} 轮`;

    const adjustHtml = newTaskRelayAdjustOpen ? `
      <div class="nr-pair-adjust">
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🎬 验收电脑（已自动跳过离线或未开引擎的电脑）</div>
          <div class="nr-adjust-chips">
            ${hosts.map(h => {
              const isSel = (chosenV?.hostId || '') === h.hostId;
              const isDisabled = !h.online || !h.hasHarness;
              const label = h.hostId === plan?.builderHostId
                ? `${h.hostName}（本机双开）`
                : h.hostName;
              const tag = isDisabled
                ? ` · ${h.disabledReason || '不可用'}`
                : h.hasMatchingProject
                  ? ' · 已有代码'
                  : ' · 自动clone';
              return `
                <button
                  type="button"
                  class="nr-chip ${isSel ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}"
                  ${isDisabled ? 'disabled' : `onclick="selectRelayVerifierHost('${escJsStr(h.hostId)}')"`}
                >${esc(label)}${esc(tag)}</button>
              `;
            }).join('') || '<span style="font-size:11.5px;color:#64748b;">暂无其他在线电脑，将本机双开</span>'}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🔁 最大轮数（满轮硬锁死防烧额度，结束后可 +2/+5/+10 续轮）</div>
          <div class="nr-adjust-chips">
            ${[4, 6, 10, 15].map(n => `
              <button type="button" class="nr-chip ${selectedMaxRounds === n ? 'selected' : ''}" onclick="selectRelayMaxRounds(${n})">${n} 轮${n === 10 ? ' · 推荐' : ''}</button>
            `).join('')}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${selectedStartMode === 'auto' ? 'selected' : ''}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${selectedStartMode === 'scoping' ? 'selected' : ''}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${selectedStartMode === 'direct' ? 'selected' : ''}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🛡 隔离区半夜免打扰</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${autoApproveSafe ? 'selected' : ''}" onclick="toggleRelayAutoApproveSafe()">${autoApproveSafe ? '✓ 已开启：隔离区常规测试免弹窗（删库/推主干仍拦截）' : '已关闭：每步命令均弹手机审批'}</button>
          </div>
        </div>
      </div>
    ` : '';

    const gitWarnActionHtml = missingGitRemoteForDual && plan?.builderHostId
      ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
           <button type="button" class="nr-chip selected" style="background:#d97706;border-color:#d97706;" onclick="selectRelayVerifierHost('${escJsStr(plan.builderHostId)}')">💻 改用本机双开（免 Git）</button>
           <button type="button" class="nr-chip" onclick="openNewTaskProjectPickerSheet()">📂 换一个已上传 Git 的项目</button>
         </div>`
      : '';

    slot.innerHTML = `
      <div class="nr-pair-card ${missingGitRemoteForDual ? 'is-warn' : ''}" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title ${missingGitRemoteForDual ? 'is-warn' : ''}">${missingGitRemoteForDual ? `⚠️ 未检测到 Git 远程仓库，无法同步给 ${esc(vName)}` : `🤖 已自动配好验收机：${esc(vName)}`}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${newTaskRelayAdjustOpen ? '收起 ▴' : '调整 ▾'}</button>
        </div>
        <div class="nr-pair-sub">${esc(summaryLine)}</div>
        ${gitWarnActionHtml}
        ${adjustHtml}
      </div>
    `;
  }

  async function launchFromNewTask({ hostId, harness, cwd, project, model, goal }) {
    const plan = lastPairPlan;
    const chosenVId = selectedVerifierHostId || plan?.recommendedVerifier?.hostId || '';
    const isSameHostExplicit = Boolean(chosenVId && chosenVId === hostId);
    if (plan?.gitCheck?.checked && !plan.gitCheck.hasGitRemote && !isSameHostExplicit) {
      showToast('⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」');
      return { ok: false, code: 'GIT_REMOTE_REQUIRED' };
    }
    showToast(isSameHostExplicit ? '🚀 正在启动本机双开隔离闭环...' : '🚀 正在校验 Git 并新建双机对话...');
    try {
      const res = await apiJson('/api/relay/tasks', {
        method: 'POST',
        body: JSON.stringify({
          goal,
          project,
          cwd,
          builderHostId: hostId,
          verifierHostId: selectedVerifierHostId || '',
          harness,
          model,
          maxRounds: selectedMaxRounds,
          startMode: selectedStartMode,
          autoApproveSafeCommands: autoApproveSafe,
          allowSameHostFallback: isSameHostExplicit,
          sourceChat: draftSourceChat,
        }),
      });
      if (!res?.ok) {
        showToast('❌ 启动双机闭环失败：' + (res?.error || '请重试'));
        return res;
      }
      resetNewTaskRelayDraft();
      showToast(res.toast || '🔁 双机闭环已启动');
      void fetchState();
      if (res.relay?.id) {
        activeRelayId = res.relay.id;
        activeRelayDetail = res.relay;
        renderRelayStage();
        openRelayStage(res.relay.id);
      }
      return res;
    } catch (err) {
      showToast('❌ 启动失败：' + (err?.message || '网络异常'));
      return { ok: false, error: err?.message || '网络异常' };
    }
  }

  function startRelayFromSession(session, { setNewTaskDraftTarget, openNewTaskSheet } = {}) {
    if (!session) return;
    draftSourceChat = { hostId: session.hostId, agentId: session.id };
    if (typeof setNewTaskDraftTarget === 'function') {
      setNewTaskDraftTarget(session.hostId, session.cwd || '');
    }
    if (typeof openNewTaskSheet === 'function') {
      openNewTaskSheet();
    }
    setNewTaskRelayMode(true, {
      builderHostId: session.hostId,
      cwd: session.cwd || '',
      project: session.project || '',
      harness: session.harness || 'antigravity-ide',
    });
    const box = documentRef?.getElementById('newTaskInput');
    if (box && !box.value.trim()) {
      const seed = session.title && !/^new\s/i.test(session.title)
        ? `基于当前「${session.title}」的讨论，完成优化修复并由验收机录屏验收通过。`
        : '';
      if (seed) box.value = seed;
    }
    showToast('🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）');
  }

  // ---------- Home List Rendering ----------

  function getActiveRelays() {
    const relays = Array.isArray(getHubState()?.relays) ? getHubState().relays : [];
    return relays.filter(r => r && r.isTopPinned);
  }

  function getSettledRelays() {
    const relays = Array.isArray(getHubState()?.relays) ? getHubState().relays : [];
    return relays.filter(r => r && !r.isTopPinned);
  }

  function findBoundLiveTask(hostId = '', sessionId = '') {
    if (!sessionId) return null;
    const hosts = Array.isArray(getHubState()?.hosts) ? getHubState().hosts : [];
    const host = hosts.find(h => h && h.hostId === hostId) || null;
    const searchHosts = host ? [host] : hosts;
    for (const h of searchHosts) {
      const tasks = Array.isArray(h?.bridgeState?.tasks) ? h.bridgeState.tasks : [];
      const hit = tasks.find(t => t && String(t.id) === String(sessionId));
      if (hit) return hit;
    }
    return null;
  }

  function formatLiveSubSnippet(task, fallback = '') {
    if (!task) return fallback;
    const tr = Array.isArray(task.transcript) ? task.transcript : [];
    let raw = String(task.lastOutput || '').trim();
    if (!raw || /^<<<(?:RELAY|AGENT_BOARD)_/i.test(raw)) {
      for (let i = tr.length - 1; i >= 0; i -= 1) {
        if (tr[i]?.role === 'assistant' && typeof tr[i].text === 'string' && tr[i].text.trim()) {
          if (tr[i].text.trim().length > raw.length) raw = tr[i].text.trim();
          break;
        }
      }
    }
    // Extract human-readable summary if the reply contains a (possibly 240-char truncated) protocol block
    if (/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(raw)) {
      const sumMatch = /"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(raw);
      if (sumMatch && sumMatch[1]) {
        const cleanSum = sumMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim().slice(0, 52);
        if (cleanSum) {
          const isRev = /<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(raw);
          return `${isRev ? '📋 已验收：' : '✅ 已交棒：'}${cleanSum}`;
        }
      }
      raw = raw
        .replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi, '')
        .replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi, '')
        .trim();
    }
    const firstLine = raw.split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
    const clean = firstLine.replace(/\s+/g, ' ').slice(0, 56);
    if (clean) {
      if (task.status === 'running' && !/^[⚠️✅🔧●📋]/.test(clean)) return `● ${clean}`;
      return clean;
    }
    if (task.status === 'running') return '● 正在执行中…';
    if (task.status === 'approval') return '⏳ 等待审批确认…';
    return fallback;
  }

  function renderHomeTopRelaysHtml() {
    const active = getActiveRelays();
    if (active.length === 0) return '';
    const hosts = Array.isArray(getHubState()?.hosts) ? getHubState().hosts : [];
    const shortHostMap = buildShortHostNameMap(hosts);
    const shortOf = (hostId, hostName, fb) => shortHostMap[hostId] || hostName || fb;

    const cardsHtml = active.map(r => {
      const st = getRelayStatusLabel(r.status, r.cleanupStatus);
      const isMerging = r.status === 'APPROVED' && r.cleanupStatus?.mergeState === 'merging';
      const isMergedTop = r.status === 'APPROVED' && (r.cleanupStatus?.mergeState === 'merged' || r.cleanupStatus?.mergedToMain);
      const isPaused = String(r.status || '').startsWith('PAUSED_') || r.status === 'ESCALATED_TO_HUMAN';
      const cardStateCls = st.tone === 'amber' ? 'is-paused' : st.tone === 'green' ? 'is-approved' : '';
      const badgeCls = st.tone === 'amber' ? 'amber' : st.tone === 'green' ? 'green' : '';
      const bActive = (r.status === 'ACTIVE' && r.nextTurnRole === 'builder') || isMerging;
      const vActive = r.status === 'ACTIVE' && r.nextTurnRole === 'verifier';
      const bTask = findBoundLiveTask(r.builder?.hostId, r.builder?.sessionId);
      const vTask = findBoundLiveTask(r.verifier?.hostId, r.verifier?.sessionId);

      const bFallback = isMerging
        ? `● 正在合并到 ${r.baseBranch || 'main'}…`
        : isMergedTop
          ? `✅ 已合并到 ${r.baseBranch || 'main'}${r.cleanupStatus?.mergedCommitSha ? ` (${r.cleanupStatus.mergedCommitSha})` : ''}`
          : bActive
            ? '● 正在独立分支改代码与自测…'
            : r.builder?.sessionId
              ? (r.currentRound > 0 ? `已完成第 ${r.currentRound} 轮交棒` : '已就绪 · 独立开发会话')
              : '正在自动新建干净开发对话…';
      const vFallback = vActive
        ? '● 正在拉分支并执行验收…'
        : r.verifier?.sessionId
          ? (r.hasVideo ? '已生成操作录屏 · 点击查看' : '已就绪 · 等待开发交棒')
          : r.verifier?.autoClonePlanned
            ? '待第 1 轮交棒后自动 clone 并新建验收对话'
            : '待第 1 轮交棒后自动唤醒';

      const staleDisputeBuilderOutput = bActive && bTask?.status !== 'running' && /分歧|裁决|dispute/i.test(String(bTask?.lastOutput || ''));
      const bSummary = (bTask && !staleDisputeBuilderOutput) ? formatLiveSubSnippet(bTask, bFallback) : bFallback;
      const vSummary = vTask ? formatLiveSubSnippet(vTask, vFallback) : vFallback;

      const bHostLabel = shortOf(r.builder?.hostId, r.builder?.hostName, '开发机');
      const vHostLabel = shortOf(r.verifier?.hostId, r.verifier?.hostName, '验收机');
      const modeTag = r.mode === 'same_host' ? ' · 本机双开' : '';

      const bClick = r.builder?.sessionId
        ? `event.stopPropagation(); openRelaySubChatById('${escJsStr(r.id)}', 'builder')`
        : `event.stopPropagation(); openRelayStage('${escJsStr(r.id)}')`;
      const vClick = r.verifier?.sessionId
        ? `event.stopPropagation(); openRelaySubChatById('${escJsStr(r.id)}', 'verifier')`
        : `event.stopPropagation(); openRelayStage('${escJsStr(r.id)}')`;

      const canQuickRetry = r.status === 'PAUSED_TIMEOUT_OR_QUOTA' || r.status === 'PAUSED_MANUAL' || r.status === 'PAUSED_USER_TAKEOVER';
      const pauseStripHtml = isPaused && r.pauseReason
        ? `<div class="nr-group-pause-strip">
             <span class="nr-group-pause-txt">⚠️ ${esc(r.pauseReason)}</span>
             ${canQuickRetry ? `<button type="button" class="nr-group-retry-btn" onclick="event.stopPropagation(); resumeRelayById('${escJsStr(r.id)}')">🔄 重试本轮</button>` : ''}
           </div>`
        : '';

      return `
        <div class="nr-group-card ${cardStateCls}" data-relay-id="${esc(r.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${escJsStr(r.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${esc(r.title)}</span>
              <span class="nr-round-badge ${badgeCls}">${r.currentRound}/${r.maxRounds} 轮 · ${esc(st.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${esc(r.project)}${esc(modeTag)}</span>
              <span>·</span>
              ${r.trafficLight === 'yellow' && r.yellowTag
                ? `<span class="nr-group-yellow-pill">🟡 管家待拍板 · ${esc(r.yellowTag)}</span>`
                : `<span class="nr-group-cta">${r.pendingApprovalCount > 0 ? `⚠️ ${r.pendingApprovalCount} 条待审批` : '进总览 & 看录屏 ›'}</span>`}
            </div>
          </div>
          ${pauseStripHtml}
          <div class="nr-group-sub ${bActive ? 'is-active-turn' : ''}" onclick="${bClick}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${esc(bHostLabel)} · 开发</span>
              <span class="nr-sub-summary">${esc(bSummary)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${vActive ? 'is-active-turn' : ''}" onclick="${vClick}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${esc(vHostLabel)} · 验收</span>
              <span class="nr-sub-summary">${esc(vSummary)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="nr-home-section" data-nr-home-active="1">
        <div class="session-group-header nr-home-sec-head">
          <span>🔁 双机闭环中</span>
          <span class="session-group-count">${active.length}</span>
        </div>
        <div class="nr-home-cards-wrap">${cardsHtml}</div>
      </div>
    `;
  }

  function renderHomeSettledRelaysHtml(opts = {}) {
    const limit = Math.max(1, Number(opts?.limit) || 6);
    const settled = getSettledRelays().slice(0, limit);
    if (settled.length === 0) return '';
    const hosts = Array.isArray(getHubState()?.hosts) ? getHubState().hosts : [];
    const shortHostMap = buildShortHostNameMap(hosts);
    const shortOf = (hostId, hostName) => shortHostMap[hostId] || hostName || '';
    return `
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:6px;">
        <div class="session-group-header nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="session-group-count">${settled.length}</span>
        </div>
        <div class="nr-home-cards-wrap">
        ${settled.map(r => {
          const isCancelled = r.status === 'CANCELLED';
          const shaSuffix = r.cleanupStatus?.mergedCommitSha ? ` · ${r.cleanupStatus.mergedCommitSha}` : '';
          const badgeText = r.cleanupStatus?.mergedToMain
            ? `✓ 已合并${shaSuffix} · ${r.currentRound}轮`
            : isCancelled
              ? `已放弃 · ${r.currentRound}轮`
              : `✓ 已收尾 · ${r.currentRound}轮`;
          return `
            <div class="nr-settled-card ${isCancelled ? 'is-cancelled' : ''}" data-relay-settled-id="${esc(r.id)}" onclick="openRelayStage('${escJsStr(r.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${esc(r.title)}</span>
                <span class="nr-settled-badge ${isCancelled ? 'gray' : ''}">${esc(badgeText)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${esc(shortOf(r.builder?.hostId, r.builder?.hostName))} ⇄ ${esc(shortOf(r.verifier?.hostId, r.verifier?.hostName))}</span>
                <span>·</span>
                <span>📁 ${esc(r.project)}</span>
                <span>·</span>
                <span>${esc(formatTime(r.settledAt || r.updatedAt))}</span>
              </div>
            </div>
          `;
        }).join('')}
        </div>
      </div>
    `;
  }

  // ---------- Fullscreen Relay Stage ----------

  function getRelayRefreshSig(relayId) {
    const r = (getHubState()?.relays || []).find(x => x && x.id === relayId);
    if (!r) return '';
    return [
      r.status || '',
      r.currentRound || 0,
      r.maxRounds || 0,
      r.updatedAt || 0,
      r.pendingApprovalCount || 0,
      r.pauseCode || '',
      r.cleanupStatus?.mergeState || '',
      r.cleanupStatus?.mergedCommitSha || '',
    ].join('|');
  }

  function rawCloseRelayStage() {
    activeRelayId = '';
    lastRefreshedSig = '';
    lastRenderedStageSig = '';
    secretaryInputDraft = '';
    secretaryInputDraftRelayId = '';
    relayActionInFlight = '';
    mergeConfirmPendingRelayId = '';
    deferredStageRefresh = false;
    const stage = documentRef?.getElementById('relayFullscreen');
    if (stage) {
      if (typeof onVideoContainerClosed === 'function') {
        onVideoContainerClosed(stage);
      }
      stage.classList.remove('open');
      stage.setAttribute('aria-hidden', 'true');
    }
    const bodyEl = documentRef?.getElementById('relayStageBody');
    if (bodyEl) bodyEl.innerHTML = '';
  }

  async function openRelayStage(relayId, { skipOverlayTrack = false } = {}) {
    const cleanId = String(relayId || '').trim();
    if (!cleanId) return;
    activeRelayId = cleanId;
    activeSubChatRelayId = '';
    lastRefreshedSig = '';
    lastRenderedStageSig = '';
    showChangedFiles = false;
    secretaryAnswer = null;
    secretaryAsking = false;
    secretaryPendingConfirmId = '';
    secretaryInputDraft = '';
    secretaryInputDraftRelayId = cleanId;
    relayActionInFlight = '';
    mergeConfirmPendingRelayId = '';
    deferredStageRefresh = false;
    updateChatReturnBanner();
    const stage = documentRef?.getElementById('relayFullscreen');
    if (stage) {
      if (typeof onStageMounted === 'function') {
        try { onStageMounted(stage); } catch { }
      }
      stage.classList.add('open');
      stage.setAttribute('aria-hidden', 'false');
    }
    if (!skipOverlayTrack && typeof trackOverlay === 'function') {
      trackOverlay('relay-stage', rawCloseRelayStage);
    }
    renderRelayStage({ force: true });
    await refreshActiveRelay({ force: true });
  }

  function closeRelayStage() {
    if (typeof dismissOverlay === 'function') {
      dismissOverlay('relay-stage', rawCloseRelayStage);
    } else {
      rawCloseRelayStage();
    }
  }

  async function refreshActiveRelay({ force = false } = {}) {
    if (!activeRelayId) return;
    if (refreshInFlight && !force) return;
    refreshInFlight = true;
    const targetId = activeRelayId;
    const reqLang = getCurrentLang();
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(targetId)}?lang=${encodeURIComponent(reqLang)}`);
      if (res?.ok && res.relay && activeRelayId === targetId) {
        activeRelayDetail = res.relay;
        lastFetchedLang = reqLang;
        lastRefreshedSig = getRelayRefreshSig(targetId);
        renderRelayStage();
      }
    } catch {
      // ignore transient error
    } finally {
      lastRefreshAt = Date.now();
      refreshInFlight = false;
    }
  }

  function onHubStateUpdated() {
    if (!activeRelayId) return;
    const sig = getRelayRefreshSig(activeRelayId);
    const now = Date.now();
    if (refreshInFlight) return;
    if (sig && sig === lastRefreshedSig && now - lastRefreshAt < 4000) return;
    if (!sig && now - lastRefreshAt < 4000) return;
    void refreshActiveRelay();
  }

  function updateChatReturnBanner() {
    const bar = documentRef?.getElementById('chatReturnBanner');
    if (!bar) return;
    if (!activeSubChatRelayId) {
      if (bar.dataset?.nrRelayBar === '1') {
        bar.style.display = 'none';
        bar.innerHTML = '';
        delete bar.dataset.nrRelayBar;
      }
      return;
    }
    const r = (getHubState()?.relays || []).find(x => x.id === activeSubChatRelayId) || activeRelayDetail;
    const roundStr = r ? `${r.currentRound}/${r.maxRounds} 轮` : '';
    bar.dataset.nrRelayBar = '1';
    bar.style.display = 'block';
    bar.innerHTML = `
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${roundStr ? ` · ${esc(roundStr)}` : ''}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `;
  }

  async function openRelaySubChatById(relayId, role) {
    const rSummary = (getHubState()?.relays || []).find(x => x.id === relayId) || (activeRelayDetail?.id === relayId ? activeRelayDetail : null);
    let targetSid = role === 'verifier' ? rSummary?.verifier?.sessionId : rSummary?.builder?.sessionId;
    if (!targetSid) {
      try {
        const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(relayId)}`);
        if (res?.ok && res.relay) {
          activeRelayDetail = res.relay;
          targetSid = role === 'verifier' ? res.relay.verifier?.sessionId : res.relay.builder?.sessionId;
        }
      } catch { }
    }
    if (!targetSid) {
      showToast(role === 'verifier' ? '验收对话将在第 1 轮开发交棒后自动创建' : '开发对话正在创建中，请稍候 2 秒');
      return;
    }
    activeSubChatRelayId = relayId;
    if (typeof clearOverlaysForNavigation === 'function' && typeof rawCloseChat === 'function' && !isDesktopSplitLayout()) {
      clearOverlaysForNavigation(() => {
        rawCloseRelayStage();
        openChat(targetSid, { skipOverlayTrack: true });
        updateChatReturnBanner();
      }, 'chat', rawCloseChat);
    } else {
      closeRelayStage();
      openChat(targetSid);
      updateChatReturnBanner();
    }
  }

  function openRelaySubChat(role) {
    if (!activeRelayId) return;
    void openRelaySubChatById(activeRelayId, role);
  }

  function returnToRelayOverview() {
    const rid = activeSubChatRelayId;
    activeSubChatRelayId = '';
    updateChatReturnBanner();
    if (rid && typeof clearOverlaysForNavigation === 'function' && typeof rawCloseChat === 'function') {
      clearOverlaysForNavigation(() => {
        rawCloseChat();
        void openRelayStage(rid, { skipOverlayTrack: true });
      }, 'relay-stage', rawCloseRelayStage);
    } else {
      closeMobileChat();
      if (rid) void openRelayStage(rid);
    }
  }

  function toggleGuardDetails() {
    showGuardDetails = !showGuardDetails;
    renderRelayStage({ force: true });
  }

  function toggleChangedFiles() {
    showChangedFiles = !showChangedFiles;
    renderRelayStage({ force: true });
  }

  function toggleDiagnostics() {
    showDiagnostics = !showDiagnostics;
    if (!showDiagnostics) showAllDiagEvents = false;
    renderRelayStage({ force: true });
  }

  function toggleDiagnosticsAll() {
    showAllDiagEvents = !showAllDiagEvents;
    renderRelayStage({ force: true });
  }

  async function askRelaySecretary(presetQuestion = '') {
    if (!activeRelayId || secretaryAsking) return;
    const isEn = getCurrentLang() === 'en';
    const inputEl = documentRef?.getElementById('relaySecretaryInput');
    const q = String(presetQuestion || inputEl?.value || secretaryInputDraft || '').trim();
    if (!q) {
      showToast(isEn ? 'Enter a question for the Manager or tap a quick chip above' : '请先输入想问管家的问题，或点上方快捷问题');
      return;
    }
    if (!presetQuestion) {
      secretaryInputDraft = '';
      if (inputEl) inputEl.value = '';
    }
    secretaryAsking = true;
    renderRelayStage({ force: true });
    try {
      const res = await apiJson('/api/relay/secretary/ask', {
        method: 'POST',
        body: JSON.stringify({
          relayId: activeRelayId,
          question: q,
          lang: isEn ? 'en' : 'zh',
        }),
      });
      if (res?.ok && res.answer) {
        secretaryAnswer = {
          question: q,
          answer: res.answer,
          mode: res.mode || 'deterministic',
          at: Date.now(),
        };
      } else {
        showToast((isEn ? '❌ Manager could not answer: ' : '❌ 管家暂时没听清：') + (res?.error || (isEn ? 'Please retry' : '请重试')));
      }
    } catch (err) {
      showToast((isEn ? '❌ Ask failed: ' : '❌ 提问失败：') + (err?.message || (isEn ? 'Network error' : '网络异常')));
    } finally {
      secretaryAsking = false;
      renderRelayStage({ force: true });
    }
  }

  async function runRelaySecretaryDecision(optionIndex = 0) {
    if (!activeRelayId || relayActionInFlight) return;
    const isEn = getCurrentLang() === 'en';
    const sec = activeRelayDetail?.secretary || null;
    const opts = Array.isArray(sec?.decision?.options) ? sec.decision.options : [];
    const opt = opts[Number(optionIndex)] || null;
    if (!opt) return;
    if (opt.action === 'open_subchat') {
      openRelaySubChat(opt.payload?.role || 'builder');
      return;
    }
    if (opt.requiresConfirm && secretaryPendingConfirmId !== opt.id) {
      secretaryPendingConfirmId = opt.id;
      showToast(isEn ? '⚠️ High-impact action: tap once more to confirm' : '⚠️ 关键操作：请再点一次确认执行');
      renderRelayStage({ force: true });
      return;
    }
    secretaryPendingConfirmId = '';
    relayActionInFlight = `sec:${opt.id || opt.action}`;
    renderRelayStage({ force: true });
    try {
      const res = await apiJson('/api/relay/secretary/decide', {
        method: 'POST',
        body: JSON.stringify({
          relayId: activeRelayId,
          action: opt.action,
          ...(opt.payload || {}),
          ...(opt.action === 'merge' ? { confirmMerge: true } : {}),
          lang: isEn ? 'en' : 'zh',
          source: 'secretary_ui',
        }),
      });
      if (res?.ok) {
        secretaryAnswer = null;
        if (res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || (isEn ? '✅ Manager applied your decision' : '✅ 管家已按你的决定执行'));
        await refreshActiveRelay({ force: true });
        await fetchState();
        renderAll();
      } else {
        showToast('❌ ' + (res?.error || (isEn ? 'Manager action failed' : '管家执行失败')));
      }
    } catch (err) {
      showToast((isEn ? '❌ Action failed: ' : '❌ 执行失败：') + (err?.message || (isEn ? 'Network error' : '网络异常')));
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  function openRelayVoiceSecretary() {
    closeRelayStage();
    if (typeof window !== 'undefined') {
      if (typeof window.openWalkMode === 'function') {
        window.openWalkMode();
      } else if (typeof window.switchTab === 'function') {
        window.switchTab('ai');
      }
    }
  }

  function formatDurationShort(ms = 0) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    if (safe < 1000) return '<1秒';
    const sec = Math.round(safe / 1000);
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const remSec = sec % 60;
    if (hrs > 0) return mins > 0 ? `${hrs}小时${mins}分` : `${hrs}小时`;
    if (mins > 0) return remSec > 0 ? `${mins}分${remSec}秒` : `${mins}分`;
    return `${remSec}秒`;
  }

  async function copyRelayDiagnostics() {
    const r = activeRelayDetail;
    const text = String(r?.diagnostics?.exportText || '').trim();
    if (!text) {
      showToast('暂无可复制的诊断日志');
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('📋 已复制黑匣子诊断报告');
        return;
      }
    } catch { }
    try {
      if (documentRef) {
        const ta = documentRef.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        documentRef.body.appendChild(ta);
        ta.select();
        documentRef.execCommand('copy');
        ta.remove();
        showToast('📋 已复制黑匣子诊断报告');
      }
    } catch {
      showToast('复制失败，请手动展开查看');
    }
  }

  function openRelayScreenshot(index = 0) {
    if (!Array.isArray(lastStageShots) || lastStageShots.length === 0) return;
    const safeIdx = Math.max(0, Math.min(lastStageShots.length - 1, Number(index) || 0));
    if (typeof openImageLightbox === 'function') {
      openImageLightbox({
        items: lastStageShots.map(s => ({
          src: s.thumbUrl || s.fullUrl,
          origSrc: s.fullUrl || s.thumbUrl,
          title: s.label || s.name || '实测截图',
          downloadUrl: s.fullUrl || s.thumbUrl,
        })),
        index: safeIdx,
      });
    } else if (lastStageShots[safeIdx]?.fullUrl && typeof window !== 'undefined') {
      window.open(lastStageShots[safeIdx].fullUrl, '_blank', 'noopener');
    }
  }

  async function openRelayLivePreview() {
    const pv = activeRelayDetail?.deliveryReport?.previewHtml;
    if (!pv || !pv.hostId || !pv.relPath) {
      showToast('当前项目暂无可直接预览的网页入口');
      return;
    }
    if (typeof openFullscreenHtmlOverlay !== 'function') {
      showToast('当前环境不支持网页沙箱预览');
      return;
    }
    showToast('🔍 正在加载手机在线试玩页面…');
    const tryTargets = [
      { hostId: pv.hostId, cwd: pv.cwd || '', agentId: pv.agentId || '' },
      ...(pv.fallbackHostId && pv.fallbackCwd
        ? [{ hostId: pv.fallbackHostId, cwd: pv.fallbackCwd, agentId: pv.fallbackAgentId || '' }]
        : []),
    ];
    const isUncompiledHtml = raw =>
      /<script\b[^>]*\bsrc\s*=\s*["'][^"']+\.(?:tsx|ts|jsx)(?:[?#][^"']*)?["']/i.test(String(raw || ''));
    const buildProbePaths = origPath => {
      const norm = String(origPath || '').replace(/\\/g, '/').trim();
      const out = [norm];
      if (!/(?:^|\/)(?:dist|build|public)\//i.test(norm)) {
        const idx = norm.lastIndexOf('/');
        const parentDir = idx > 0 ? norm.slice(0, idx) : '';
        for (const sub of ['dist/index.html', 'build/index.html', 'public/index.html']) {
          const cand = parentDir ? `${parentDir}/${sub}` : sub;
          if (!out.includes(cand)) out.push(cand);
          if (parentDir && !out.includes(sub)) out.push(sub);
        }
      }
      return out;
    };
    const fetchBuiltPreview = async (target, relPath) => {
      const qs = new URLSearchParams({
        path: relPath,
        ...(target.cwd ? { cwd: target.cwd } : {}),
        ...(target.agentId ? { agentId: target.agentId } : {}),
      }).toString();
      const resp = await apiFetch(`/api/hosts/${encodeURIComponent(target.hostId)}/fs/stream?${qs}`);
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        return { ok: false, error: errData?.error || `HTTP ${resp.status}` };
      }
      const rawHtml = await resp.text();
      const rawResolved = resp.headers?.get?.('x-dsh-resolved-path') || '';
      let resolvedRelPath = relPath;
      if (rawResolved) {
        try { resolvedRelPath = decodeURIComponent(rawResolved); } catch { resolvedRelPath = rawResolved; }
      }
      const sandboxMt = resp.headers?.get?.('x-dsh-sandbox-mt') || '';
      return { ok: true, rawHtml, resolvedRelPath, sandboxMt };
    };
    let lastErr = '';
    let sawUncompiledSource = false;
    const probePaths = buildProbePaths(pv.relPath);
    for (const relCandidate of probePaths) {
      for (const target of tryTargets) {
        try {
          const res = await fetchBuiltPreview(target, relCandidate);
          if (!res.ok) {
            lastErr = res.error;
            continue;
          }
          if (isUncompiledHtml(res.rawHtml)) {
            sawUncompiledSource = true;
            continue;
          }
          openFullscreenHtmlOverlay({
            title: pv.title || res.resolvedRelPath,
            rawHtml: res.rawHtml,
            hostId: target.hostId,
            relPath: res.resolvedRelPath,
            cwd: target.cwd,
            agentId: target.agentId,
            sandboxMediaTicket: res.sandboxMt,
          });
          return;
        } catch (err) {
          lastErr = err?.message || String(err);
        }
      }
    }
    if (sawUncompiledSource) {
      showToast('⚠️ 这是未编译的源码入口（含 .tsx/.ts），需先构建 dist/index.html 后才能在手机直接试玩');
      return;
    }
    showToast('❌ 无法打开试玩页面：' + (lastErr || '文件不存在或宿主机离线'));
  }

  function renderSmartVideoSectionHtml(vid, headingText) {
    if (!vid || (!vid.videoHlsUrl && !vid.videoStreamUrl)) return '';
    const tel = vid.telemetry || {};
    const telText = tel.overflowX !== undefined
      ? (Number(tel.overflowX) === 0 ? '390px 零溢出' : `溢出 ${tel.overflowX}`)
      : '手机实操录屏';
    // Relay recordings are compact faststart H.264 MP4s (typically <2 MB): stream directly via HTTP Range
    // so iOS plays immediately without firing heavy ffmpeg HLS transcoding while screenshots are loading,
    // keeping transcode/HLS cleanly as fallback on playback error.
    const primaryStreamUrl = vid.videoStreamUrl || vid.videoTranscodeUrl || '';
    const fallbackUrl = vid.videoTranscodeUrl || vid.videoHlsUrl || primaryStreamUrl;
    const downloadUrl = vid.videoStreamUrl || fallbackUrl;
    const useDirectFirst = Boolean(vid.videoStreamUrl);
    return `
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>${esc(headingText)}</span>
          <span style="font-size:11px;color:#059669;">${esc(telText)}</span>
        </div>
        <div class="nr-video-slot" data-nr-video-slot="${esc(vid.videoPath || '')}">
          <div class="nr-video-wrap">
            <video
              class="nr-smart-video"
              data-video-path="${esc(vid.videoPath || '')}"
              data-hls-src="${useDirectFirst ? '' : esc(vid.videoHlsUrl || '')}"
              data-fallback-src="${esc(useDirectFirst ? primaryStreamUrl : fallbackUrl)}"
              data-video-quality="480p"
              controls
              playsinline
              webkit-playsinline
              preload="metadata"
              onplay="onSmartVideoPlay(this)"
              onpause="onSmartVideoPauseOrEnd(this)"
              onended="onSmartVideoPauseOrEnd(this)"
              onloadedmetadata="onSmartVideoLoadedMeta(this)"
              onerror="onSmartVideoError(this)"
            ></video>
            <div class="nr-video-caption">
              <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(vid.summary || '点击播放完整实操录屏')}</span>
              ${downloadUrl ? `<a href="${esc(downloadUrl)}" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:none;font-weight:700;flex-shrink:0;margin-left:8px;">原片 ↗</a>` : ''}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function hydrateRelayThumbnailsStaggered(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
    const imgs = Array.from(rootEl.querySelectorAll('img[data-shot-src]'));
    if (imgs.length === 0) return;
    let cursor = 0;
    const MAX_CONCURRENT = 2;

    const loadOne = img => new Promise(resolve => {
      const baseUrl = img.dataset?.shotSrc || '';
      if (!baseUrl || !img.isConnected) {
        resolve();
        return;
      }
      let attempt = 0;
      const runAttempt = () => {
        if (!img.isConnected) {
          resolve();
          return;
        }
        attempt += 1;
        const url = attempt === 1
          ? baseUrl
          : `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}_rt=${attempt}_${Date.now()}`;
        img.classList.add('is-loading');
        img.classList.remove('is-failed');
        const done = () => {
          img.onload = null;
          img.onerror = null;
          resolve();
        };
        img.onload = () => {
          img.classList.remove('is-loading', 'is-failed');
          done();
        };
        img.onerror = () => {
          if (attempt < 3 && img.isConnected) {
            setTimeout(runAttempt, 650 * attempt);
            return;
          }
          img.classList.remove('is-loading');
          img.classList.add('is-failed');
          done();
        };
        img.src = url;
      };
      runAttempt();
    });

    const worker = async () => {
      while (cursor < imgs.length) {
        const idx = cursor;
        cursor += 1;
        await loadOne(imgs[idx]);
      }
    };
    const count = Math.min(MAX_CONCURRENT, imgs.length);
    for (let i = 0; i < count; i += 1) {
      void worker();
    }
  }

  function renderScreenshotsGalleryHtml(shots = []) {
    if (!Array.isArray(shots) || shots.length === 0) return '';
    return `
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>📸 关键画面图文走查（${shots.length} 张）</span>
          <span style="font-size:11px;color:var(--muted,#64748b);">点击可放大滑看</span>
        </div>
        <div class="nr-shot-strip">
          ${shots.map((s, idx) => `
            <button type="button" class="nr-shot-card" onclick="openRelayScreenshot(${idx})">
              <img class="is-loading" data-shot-src="${esc(s.thumbUrl || s.fullUrl)}" alt="${esc(s.label || s.name || '截图')}" decoding="async" />
              <span>${esc(s.label || s.name || `截图 ${idx + 1}`)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderRelayStage({ force = false } = {}) {
    const r = activeRelayDetail && activeRelayDetail.id === activeRelayId
      ? activeRelayDetail
      : (getHubState()?.relays || []).find(x => x.id === activeRelayId) || null;
    const titleEl = documentRef?.getElementById('relayStageTitle');
    const subEl = documentRef?.getElementById('relayStageSub');
    const navActEl = documentRef?.getElementById('relayStageNavActions');
    const bodyEl = documentRef?.getElementById('relayStageBody');
    if (!bodyEl) return;

    if (!r) {
      if (titleEl) titleEl.textContent = '双机自动闭环';
      if (subEl) subEl.textContent = '正在加载详情...';
      bodyEl.innerHTML = `<div class="nr-card">正在同步双机闭环进度...</div>`;
      lastRenderedStageSig = '';
      return;
    }

    const curLang = getCurrentLang();
    const isEn = curLang === 'en';
    if (activeRelayId && lastFetchedLang && lastFetchedLang !== curLang && !refreshInFlight) {
      void refreshActiveRelay({ force: true });
    }

    const st = getRelayStatusLabel(r.status, r.cleanupStatus);
    if (titleEl) titleEl.textContent = r.title;
    if (subEl) {
      subEl.textContent = isEn
        ? `🌿 ${r.gitBranch} · Round ${r.currentRound}/${r.maxRounds} · ${st.text}`
        : `🌿 ${r.gitBranch} · 第 ${r.currentRound}/${r.maxRounds} 轮 · ${st.text}`;
    }
    if (navActEl) {
      const isRunning = r.status === 'ACTIVE' || r.status === 'SCOPING';
      const isPausing = relayActionInFlight === 'pause';
      navActEl.innerHTML = isRunning
        ? `<button type="button" class="icon-pill-btn" ${relayActionInFlight ? 'disabled' : ''} onclick="pauseActiveRelay()">${isPausing ? (isEn ? '⏳ Pausing…' : '⏳ 暂停中…') : (isEn ? '⏸ Pause' : '⏸ 暂停')}</button>`
        : `<span class="nr-round-badge ${st.tone === 'amber' ? 'amber' : st.tone === 'green' ? 'green' : ''}">${esc(st.text)}</span>`;
    }

    const lockedPasses = Array.isArray(r.lockedPasses) ? r.lockedPasses : [];
    const criteria = Array.isArray(r.contract?.acceptanceCriteria) ? r.contract.acceptanceCriteria : [];
    const silentGuards = Array.isArray(r.silentGuards) ? r.silentGuards : [];
    const turns = Array.isArray(r.turns) ? r.turns : [];
    const latestTurn = turns[turns.length - 1] || null;
    const report = r.deliveryReport || null;
    const reportShots = Array.isArray(report?.screenshots) ? report.screenshots : [];
    const latestVideoObj = report?.latestVideo || [...turns].reverse().find(t => t.videoHlsUrl || t.videoStreamUrl || t.videoPath) || null;
    const liveApprovals = Array.isArray(r.liveApprovals) ? r.liveApprovals : [];
    const pct = Math.min(100, Math.round((r.currentRound / Math.max(1, r.maxRounds)) * 100));

    const stageSig = [
      curLang,
      r.id,
      r.status,
      r.currentRound,
      r.maxRounds,
      r.updatedAt || 0,
      r.pauseCode || '',
      turns.length,
      liveApprovals.length,
      showGuardDetails ? 1 : 0,
      showChangedFiles ? 1 : 0,
      showDiagnostics ? 1 : 0,
      showAllDiagEvents ? 1 : 0,
      secretaryAsking ? 1 : 0,
      secretaryAnswer?.at || 0,
      secretaryPendingConfirmId || '',
      relayActionInFlight || '',
      mergeConfirmPendingRelayId || '',
      r.diagnostics?.summary?.totalEvents || 0,
      latestVideoObj?.videoPath || '',
      reportShots.length,
      r.cleanupStatus?.mergedToMain ? 1 : 0,
      r.cleanupStatus?.mergeState || '',
      r.cleanupStatus?.mergedCommitSha || '',
    ].join('|');

    // Never wipe & recreate DOM (and destroy active <video> playback or input typing!) when nothing changed
    if (!force && stageSig === lastRenderedStageSig) {
      return;
    }

    // Preserve active typing inside #relaySecretaryInput across background SSE refreshes so mobile keyboard
    // NEVER collapses and typed characters NEVER vanish! Strictly scoped to the SAME relayId so switching
    // to another relay NEVER bleeds the previous relay's unsent draft!
    const existingSecInput = bodyEl.querySelector?.('#relaySecretaryInput') || null;
    const sameRelayInput = Boolean(existingSecInput && existingSecInput.dataset?.relayId === r.id);
    const secInputFocused = Boolean(sameRelayInput && documentRef?.activeElement === existingSecInput);
    const secSelStart = secInputFocused ? existingSecInput.selectionStart : null;
    const secSelEnd = secInputFocused ? existingSecInput.selectionEnd : null;
    if (sameRelayInput && typeof existingSecInput.value === 'string') {
      secretaryInputDraft = existingSecInput.value;
      secretaryInputDraftRelayId = r.id;
    } else if (secretaryInputDraftRelayId !== r.id) {
      secretaryInputDraft = '';
      secretaryInputDraftRelayId = r.id;
    }
    if (!force && secInputFocused) {
      // Gently update non-input status text in-place while keeping the live <input> untouched
      if (r.secretary) {
        const headlineEl = bodyEl.querySelector?.('.nr-sec-headline');
        if (headlineEl && r.secretary.headline) headlineEl.textContent = r.secretary.headline;
        const pillEl = bodyEl.querySelector?.('.nr-sec-pill');
        if (pillEl && r.secretary.badgeLabel) pillEl.textContent = r.secretary.badgeLabel;
      }
      if (!deferredStageRefresh) {
        deferredStageRefresh = true;
        const boundRelayId = r.id;
        const flushAfterBlur = () => {
          if (!deferredStageRefresh) return;
          deferredStageRefresh = false;
          if (activeRelayId === boundRelayId) {
            renderRelayStage({ force: true });
          }
        };
        existingSecInput.addEventListener('blur', flushAfterBlur, { once: true });
      }
      return;
    }

    // Preserve live/loading <video> node across status refreshes when videoPath is unchanged,
    // preventing HTTP 499 mid-buffer aborts and playback restarts!
    const existingVid = bodyEl.querySelector?.('video.nr-smart-video') || null;
    const sameVideoPath = Boolean(
      existingVid &&
      existingVid.dataset?.videoPath &&
      existingVid.dataset.videoPath === (latestVideoObj?.videoPath || '')
    );
    const existingVideoWrap = sameVideoPath && !existingVid.error && (
      !existingVid.paused ||
      existingVid.readyState > 0 ||
      existingVid.networkState === 2
    )
      ? existingVid.closest?.('.nr-video-wrap') || null
      : null;

    if (
      !force &&
      existingVid &&
      !existingVid.paused &&
      !existingVid.ended &&
      sameVideoPath
    ) {
      if (!deferredStageRefresh) {
        deferredStageRefresh = true;
        const flushDeferred = () => {
          if (!deferredStageRefresh) return;
          deferredStageRefresh = false;
          renderRelayStage({ force: true });
        };
        existingVid.addEventListener('pause', flushDeferred, { once: true });
        existingVid.addEventListener('ended', flushDeferred, { once: true });
      }
      return;
    }

    lastRenderedStageSig = stageSig;
    lastStageShots = reportShots;
    deferredStageRefresh = false;
    if (existingVideoWrap && typeof existingVideoWrap.remove === 'function') {
      existingVideoWrap.remove();
    } else if (existingVid && typeof onVideoContainerClosed === 'function') {
      onVideoContainerClosed(bodyEl);
    }

    const blocks = [];

    // 0. Super-Agent Blackboard Manager Card (plain-language digest + Yellow-Light 1-tap decision + instant Q&A)
    const sec = r.secretary || null;
    const isActionBusy = Boolean(relayActionInFlight);
    if (sec) {
      const isYellowSec = sec.trafficLight === 'yellow';
      const dec = sec.decision || null;
      const decOpts = Array.isArray(dec?.options) ? dec.options : [];
      const chipQ1 = isEn ? 'What is stuck? Check the black-box diagnostics' : '现在卡在哪了？帮我查黑匣子';
      const chipQ2 = isEn ? 'Summarize progress so far and fixed issues' : '帮我总结目前成果和修了哪些坑';
      const chipQ3 = isEn ? 'What did the Blackboard guards do?' : '黑板护栏刚才都帮我干了啥？';
      blocks.push(`
        <div class="nr-card nr-sec-card ${isYellowSec ? 'is-yellow' : 'is-green'}" data-nr-secretary-card="1">
          <div class="nr-sec-head">
            <div class="nr-sec-head-left">
              <span class="nr-sec-title">${isEn ? '🧠 Blackboard Manager' : '🧠 黑板大管家'}</span>
              <span class="nr-sec-pill ${isYellowSec ? 'is-yellow' : 'is-green'}">${esc(sec.badgeLabel || (isYellowSec ? (isEn ? '🟡 Needs Decision' : '🟡 待拍板') : (isEn ? '🟢 Auto-Cruising' : '🟢 自动巡航中')))}</span>
            </div>
            <button type="button" class="nr-sec-voice-btn" onclick="openRelayVoiceSecretary()">${isEn ? '🎙 Ask by Voice' : '🎙 语音问'}</button>
          </div>
          <div class="nr-sec-headline">${esc(sec.headline || '')}</div>
          ${dec ? `
            <div class="nr-sec-advice">
              ${(dec.kind === 'dispute' || dec.kind === 'live_approval') && dec.whyPlain ? `
                <div class="nr-sec-claims">${esc(dec.whyPlain).replace(/\n/g, '<br>')}</div>
              ` : ''}
              <div class="nr-sec-advice-title">${isEn ? '💡 Manager Advice' : '💡 管家建议'}</div>
              <div class="nr-sec-advice-body">${esc(dec.recommendation || dec.whyPlain || '')}</div>
              ${decOpts.length > 0 ? `
                <div class="nr-btn-row nr-sec-dec-row">
                  ${decOpts.map((opt, idx) => {
                    const isArmed = opt.requiresConfirm && secretaryPendingConfirmId === opt.id;
                    const isThisBusy = relayActionInFlight === `sec:${opt.id || opt.action}`;
                    const isPrimaryFull = dec.isQuestion || (decOpts.length >= 3 && idx === 0);
                    const cls = opt.tone === 'danger'
                      ? 'danger'
                      : opt.tone === 'primary'
                        ? 'primary'
                        : opt.tone === 'amber'
                          ? 'amber'
                          : opt.tone === 'teal'
                            ? 'teal'
                            : '';
                    const armedLabel = opt.confirmLabel || (isEn ? `⚠️ Tap again to confirm: ${opt.label}` : `⚠️ 再点一次确认：${opt.label}`);
                    const btnText = isThisBusy ? (isEn ? '⏳ Working…' : '⏳ 处理中…') : (isArmed ? armedLabel : opt.label);
                    return `<button type="button" class="nr-btn nr-sec-dec-btn ${isPrimaryFull || isArmed ? 'is-full' : ''} ${isArmed ? 'amber' : cls}" data-sec-opt="${esc(opt.id || String(idx))}" ${isActionBusy ? 'disabled' : ''} onclick="runRelaySecretaryDecision(${idx})">${esc(btnText)}</button>`;
                  }).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}
          <div class="nr-sec-chips">
            <button type="button" class="nr-sec-chip" ${secretaryAsking ? 'disabled' : ''} onclick="askRelaySecretary('${escJsStr(chipQ1)}')">${isEn ? '🔍 What’s Stuck?' : '🔍 卡在哪了？'}</button>
            <button type="button" class="nr-sec-chip" ${secretaryAsking ? 'disabled' : ''} onclick="askRelaySecretary('${escJsStr(chipQ2)}')">${isEn ? '✨ Progress So Far?' : '✨ 目前成果？'}</button>
            <button type="button" class="nr-sec-chip" ${secretaryAsking ? 'disabled' : ''} onclick="askRelaySecretary('${escJsStr(chipQ3)}')">${isEn ? '🛡 Guard Actions?' : '🛡 护栏干了啥？'}</button>
          </div>
          <div class="nr-sec-ask-row">
            <input id="relaySecretaryInput" data-relay-id="${esc(r.id)}" class="nr-sec-input" type="text" value="${esc(secretaryInputDraft)}" placeholder="${isEn ? 'Ask progress, blockers, or black-box (read-only)' : '问进度、分歧或黑匣子（只答不改代码）'}" onkeydown="if(event.key==='Enter'){event.preventDefault();askRelaySecretary();}" />
            <button type="button" class="nr-sec-send-btn" ${secretaryAsking ? 'disabled' : ''} onclick="askRelaySecretary()">${secretaryAsking ? (isEn ? 'Checking…' : '查询中…') : (isEn ? 'Ask' : '问管家')}</button>
          </div>
          ${secretaryAnswer ? `
            <div class="nr-sec-answer" data-nr-secretary-answer="1">
              <div class="nr-sec-answer-q">
                <span>${isEn ? 'You asked: ' : '你问：'}${esc(secretaryAnswer.question)}</span>
                <span class="nr-sec-mode-tag">${secretaryAnswer.mode === 'cloud_grounded' ? (isEn ? '🧠 Cloud Summary' : '🧠 云端大脑总结') : (isEn ? '⚡ Black-Box Direct' : '⚡ 黑匣子直答')}</span>
              </div>
              <div class="nr-sec-answer-body">${esc(secretaryAnswer.answer)}</div>
            </div>
          ` : ''}
        </div>
      `);
    }

    // 1. Live inline approval card (fallback only when Secretary card isn't already gating it)
    if (liveApprovals.length > 0 && sec?.decision?.kind !== 'live_approval') {
      const ap = liveApprovals[0];
      const who = ap.role === 'verifier' ? '验收机' : '开发机';
      blocks.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${who}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${esc(ap.command || ap.summary || ap.promptTitle || '待确认操作')}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" ${isActionBusy ? 'disabled' : ''} onclick="approveRelayInlineCommand('${escJsStr(ap.hostId)}','${escJsStr(ap.code || '')}','${escJsStr(ap.agentId || '')}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" ${isActionBusy ? 'disabled' : ''} onclick="approveRelayInlineCommand('${escJsStr(ap.hostId)}','${escJsStr(ap.code || '')}','${escJsStr(ap.agentId || '')}',false)">✕ 拒绝</button>
          </div>
        </div>
      `);
    }

    // 2. Scope checklist card (deduplicate primary confirm button when Secretary card already owns it!)
    if (r.status === 'WAITING_SCOPE_CONFIRM') {
      const secOwnsScope = sec?.decision?.kind === 'scope_confirm';
      blocks.push(`
        <div class="nr-card success" data-nr-scope-card="1">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 ${secOwnsScope ? (isEn ? 'Scope & Non-Goals Checklist' : '本次改造范围清单（核对后在上方点开跑）') : '请确认本次改造范围（确认后开跑第 1 轮）'}</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${criteria.map(c => `• ${esc(c)}`).join('<br>') || '• 按目标完成并自测通过'}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(r.contract?.nonGoals || []).map(n => `• ${esc(n)}`).join('<br>') || '• 严禁改动 main 主干'}
          </div>
          <div class="nr-btn-row">
            ${secOwnsScope ? '' : `<button type="button" class="nr-btn primary" ${isActionBusy ? 'disabled' : ''} onclick="confirmActiveRelayScope()">${relayActionInFlight === 'confirm_scope' ? '⏳ 处理中…' : '✅ 确认范围，自动开跑第 1 轮'}</button>`}
            <button type="button" class="nr-btn danger" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('discard')">${relayActionInFlight === 'settle:discard' ? '⏳ 处理中…' : '取消任务'}</button>
          </div>
        </div>
      `);
    }

    // 3. Dispute ruling card (rendered as fallback only when Secretary card isn't already showing the dispute ruling)
    if (r.status === 'PAUSED_DISPUTE' && r.dispute && sec?.decision?.kind !== 'dispute') {
      blocks.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${esc(r.builder?.hostName || '开发机')} 说：</strong>${esc(r.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${esc(r.verifier?.hostName || '验收机')} 说：</strong>${esc(r.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" ${isActionBusy ? 'disabled' : ''} onclick="resolveActiveRelayDispute('builder')">${relayActionInFlight === 'resolve_dispute' ? '⏳ 处理中…' : '听开发机（记入不做）'}</button>
            <button type="button" class="nr-btn teal" ${isActionBusy ? 'disabled' : ''} onclick="resolveActiveRelayDispute('verifier')">${relayActionInFlight === 'resolve_dispute' ? '⏳ 处理中…' : '听验收机（补修此项）'}</button>
          </div>
        </div>
      `);
    }

    const isFinished = r.status === 'APPROVED' || r.status === 'SETTLED';
    const interveneInput = documentRef?.getElementById('relayInterveneInput');
    if (interveneInput) {
      interveneInput.placeholder = isEn
        ? (isFinished
            ? '💬 Want any tweaks after testing? Send a note to schedule follow-up changes...'
            : 'Send a priority steering note to both agents...')
        : (isFinished
            ? '💬 试玩后还有哪里想微调？直接说一句，自动安排修改…'
            : '随时插话纠偏（最高优先级发给两台电脑）...');
    }

    // 4. Boss Final Delivery Report Card (100% plain-Chinese summary + live web preview + poster video + annotated shots + plain fixed bugs)
    if (isFinished) {
      const savedRounds = Math.max(0, r.maxRounds - r.currentRound);
      const fixedPlain = Array.isArray(report?.fixedPlain) ? report.fixedPlain : [];
      const fixedIssues = Array.isArray(report?.fixedIssues) ? report.fixedIssues : [];
      const fixedCount = fixedPlain.length > 0 ? fixedPlain.length : fixedIssues.length;
      const highlights = Array.isArray(report?.highlights) ? report.highlights : [];
      const howToUse = Array.isArray(report?.howToUse) ? report.howToUse : [];
      const changedFiles = Array.isArray(report?.changedFiles) ? report.changedFiles : [];
      const passedList = Array.isArray(report?.passedItems) && report.passedItems.length > 0
        ? report.passedItems
        : lockedPasses.map(p => p.title);
      const completedLabel = report?.completedAt ? `完成于 ${formatTime(report.completedAt)}` : '';

      blocks.push(`
        <div class="nr-card success">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-size:15px;font-weight:900;color:#10b981;">
              📋 终验交付报告 · ${r.status === 'SETTLED' ? '已归档' : `全部达标${savedRounds > 0 ? `（省 ${savedRounds} 轮）` : ''}`}
            </div>
            ${completedLabel ? `<span style="font-size:11px;color:var(--muted,#64748b);white-space:nowrap;">${esc(completedLabel)}</span>` : ''}
          </div>

          <div class="nr-report-metrics">
            <div class="nr-metric-box">
              <strong>${r.currentRound}/${r.maxRounds} 轮</strong>
              <span>闭环轮次</span>
            </div>
            <div class="nr-metric-box">
              <strong>${fixedCount} 个</strong>
              <span>排掉的真坑</span>
            </div>
            <div class="nr-metric-box">
              <strong>${changedFiles.length} 个</strong>
              <span>改动文件</span>
            </div>
          </div>

          <div style="font-size:12.5px;color:var(--text,#0f172a);line-height:1.58;background:var(--subtle,#f8fafc);border:1px solid var(--border,#e2e8f0);border-radius:11px;padding:10px 11px;">
            <div style="font-weight:800;margin-bottom:4px;">✨ 这次帮你做成了什么</div>
            <div style="color:var(--text-secondary,#334155);">${esc(r.pauseReason || report?.headline || latestTurn?.summary || '所有验收项已全部达标，可以直接体验成品。')}</div>
            ${highlights.length > 0 ? `
              <ul class="nr-highlights-list">
                ${highlights.map(item => `<li>${esc(item)}</li>`).join('')}
              </ul>
            ` : ''}
            ${howToUse.length > 0 ? `
              <div class="nr-howto-box">
                <div style="font-weight:800;margin-bottom:3px;color:var(--text,#0f172a);">📱 手机上怎么用</div>
                ${howToUse.map((step, i) => `<div>${i + 1}. ${esc(step)}</div>`).join('')}
              </div>
            ` : ''}
          </div>

          ${report?.previewHtml ? `
            <button type="button" class="nr-preview-cta" onclick="openRelayLivePreview()">
              <span>🔍 手机在线试玩成品（直接点开体验）</span>
              <span style="font-weight:900;">试玩 ›</span>
            </button>
          ` : ''}

          ${latestVideoObj ? renderSmartVideoSectionHtml(latestVideoObj, `🎬 第 ${latestVideoObj.round || r.currentRound} 轮全流程实操录屏`) : ''}

          ${renderScreenshotsGalleryHtml(reportShots)}

          ${fixedCount > 0 ? `
            <div class="nr-report-subblock">
              <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🛡 过程中帮你排掉的真坑（已全部修完）</div>
              <div class="nr-fixed-list">
                ${fixedPlain.length > 0
                  ? fixedPlain.map(item => `
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${esc(item.title)}</strong>
                        </div>
                        ${item.fix ? `<div class="nr-fixed-ev">现在效果：${esc(item.fix)}</div>` : ''}
                      </div>
                    `).join('')
                  : fixedIssues.map(iss => `
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${esc(iss.title)}</strong>
                        </div>
                        ${iss.evidence ? `<div class="nr-fixed-ev">第 ${iss.round} 轮检出：${esc(iss.evidence)}</div>` : ''}
                      </div>
                    `).join('')}
              </div>
            </div>
          ` : ''}

          ${passedList.length > 0 ? `
            <div class="nr-report-subblock">
              <div style="font-size:12px;font-weight:800;margin-bottom:5px;">✅ 最终达标项</div>
              <div class="nr-pills">
                ${passedList.map(title => `<span class="nr-lock-pill">✓ ${esc(title)}</span>`).join('')}
              </div>
            </div>
          ` : ''}

          ${changedFiles.length > 0 ? `
            <div class="nr-quiet-guard" onclick="toggleRelayChangedFiles()" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📂 本次共改动 ${changedFiles.length} 个文件（分支 <code>${esc(r.gitBranch)}</code>）</span>
                <span style="color:#2563eb;font-weight:700;white-space:nowrap;flex-shrink:0;">${showChangedFiles ? '收起' : '展开'}</span>
              </div>
              ${showChangedFiles
                ? `<div class="nr-files-list">${changedFiles.map(f => `<div>• <code>${esc(f)}</code></div>`).join('')}</div>`
                : ''}
            </div>
          ` : ''}

          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${esc(r.gitBranch)}</strong><br>
            🔒 主干状态：${
              r.cleanupStatus?.mergeState === 'merging'
                ? `<strong style="color:#0d7a71;">🔀 正在合并到 ${esc(r.baseBranch || 'main')}…（卡片保留在首页顶部实时跟踪）</strong>`
                : (r.cleanupStatus?.mergeState === 'merged' || r.cleanupStatus?.mergedToMain)
                  ? `<strong style="color:#059669;">✅ 已安全合并到 ${esc(r.baseBranch || 'main')}${r.cleanupStatus?.mergedCommitSha ? `（commit <code>${esc(r.cleanupStatus.mergedCommitSha)}</code>）` : ''}</strong>`
                  : `<strong>${esc(r.baseBranch || 'main')} 零改动</strong>（等你确认再合）`
            }<br>
            💻 协作双机：${esc(r.builder?.hostName || '')} ⇄ ${esc(r.verifier?.hostName || '')}
          </div>
          ${r.cleanupStatus?.mergeState === 'merging' ? `
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" disabled style="opacity:0.72;cursor:wait;">⏳ 正在合并到 ${esc(r.baseBranch || 'main')}…</button>
              <button type="button" class="nr-btn teal" onclick="openRelaySubChat('builder')">🔵 看合并进度 ›</button>
            </div>
          ` : (r.cleanupStatus?.mergeState === 'merged' || r.cleanupStatus?.mergedToMain) ? `
            ${r.status !== 'SETTLED' ? `
              <div class="nr-btn-row">
                <button type="button" class="nr-btn primary" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('archive')">${relayActionInFlight === 'settle:archive' ? '⏳ 处理中…' : '✓ 收起归档（可在顶部「🔁 闭环」随时回看）'}</button>
              </div>
            ` : ''}
            <div class="nr-btn-row">
              <button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
              ${r.status !== 'SETTLED'
                ? `<button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('cleanup')">${relayActionInFlight === 'settle:cleanup' ? '⏳ 处理中…' : '🧹 归档并清理临时副本'}</button>`
                : ''}
            </div>
          ` : sec?.decision?.kind === 'ready_to_merge' ? `
            <div class="nr-btn-row" data-nr-report-deduped="1">
              <button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="openRelayExtendSheet()">＋ 自定义续轮（+2/+5/+10）</button>
            </div>
          ` : `
            <div class="nr-btn-row">
              <button type="button" class="nr-btn ${mergeConfirmPendingRelayId === r.id ? 'amber' : 'primary'}" data-nr-fallback-merge="1" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('merge')">${
                relayActionInFlight === 'settle:merge'
                  ? '⏳ 处理中…'
                  : mergeConfirmPendingRelayId === r.id
                    ? `⚠️ 再点一次，确认合并到 ${esc(r.baseBranch || 'main')}`
                    : `🔀 满意，合并到 ${esc(r.baseBranch || 'main')} / 提 PR`
              }</button>
            </div>
            <div class="nr-btn-row">
              <button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
              ${r.status !== 'SETTLED'
                ? `<button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('cleanup')">🧹 归档并清理临时副本</button>`
                : ''}
            </div>
          `}
        </div>
      `);
    }

    // 5. Paused / Max Rounds / Escalated / Auth-or-Env / Offline / Timeout card
    // Deduplicate primary Resume / Extend buttons when the top Secretary card already presents them!
    if ([
      'PAUSED_MAX_ROUNDS',
      'ESCALATED_TO_HUMAN',
      'PAUSED_AUTH_OR_ENV',
      'PAUSED_TIMEOUT_OR_QUOTA',
      'PAUSED_USER_TAKEOVER',
      'PAUSED_MANUAL',
      'WAITING_HOST_ONLINE',
    ].includes(r.status)) {
      const isMax = r.status === 'PAUSED_MAX_ROUNDS';
      const isAuthOrEnv = r.status === 'PAUSED_AUTH_OR_ENV';
      const secOwnsPause = sec?.decision?.kind === 'paused_blocker' || sec?.decision?.kind === 'max_rounds_or_escalated';
      blocks.push(`
        <div class="nr-card warning" data-nr-paused-card="1">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${esc(st.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${esc(r.pauseReason || '任务已暂停，等待你决定下一步。')}</div>
          ${r.pauseDetail ? `<div style="font-size:11.5px;color:var(--amber,#92400e);background:var(--surface,#fff);padding:7px 9px;border-radius:8px;border:1px solid var(--border);">${esc(r.pauseDetail)}</div>` : ''}
          <div class="nr-btn-row">
            ${secOwnsPause ? '' : (isMax
              ? `<button type="button" class="nr-btn primary" ${isActionBusy ? 'disabled' : ''} onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`
              : `<button type="button" class="nr-btn amber" ${isActionBusy ? 'disabled' : ''} onclick="resumeActiveRelay()">${relayActionInFlight === 'resume' ? '⏳ 处理中…' : '▶ 继续自动接力'}</button>`)}
            ${isAuthOrEnv
              ? `<button type="button" class="nr-btn teal" ${isActionBusy ? 'disabled' : ''} onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`
              : `<button type="button" class="nr-btn" ${isActionBusy ? 'disabled' : ''} onclick="openRelayExtendSheet()">＋ 自定义续轮（+2/+5/+10）</button>`}
            <button type="button" class="nr-btn danger" ${isActionBusy ? 'disabled' : ''} onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `);
    }

    // 6. Progress & locked passes card (shown while in progress / paused; already folded cleanly into Delivery Report when finished)
    if (!isFinished) {
      blocks.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>达标进度（已过项自动锁定防改坏）</span>
            <span style="color:#0d7a71;">${r.currentRound} / ${r.maxRounds} 轮</span>
          </div>
          <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${pct}%;"></div></div>
          <div class="nr-pills">
            ${lockedPasses.length > 0
              ? lockedPasses.map(p => `<span class="nr-lock-pill">✓ ${esc(p.title)}</span>`).join('')
              : '<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>'}
          </div>
        </div>
      `);

      // 7. Embedded smart video + screenshots while running/paused
      if (latestVideoObj && (latestVideoObj.videoHlsUrl || latestVideoObj.videoStreamUrl)) {
        blocks.push(`<div class="nr-card">${renderSmartVideoSectionHtml(latestVideoObj, `🎬 第 ${latestVideoObj.round || r.currentRound} 轮操作录屏`)}</div>`);
      }
      if (reportShots.length > 0) {
        blocks.push(`<div class="nr-card">${renderScreenshotsGalleryHtml(reportShots)}</div>`);
      }
    }

    // 8. Quiet collapsible guard log (0-round silent rescues)
    if (silentGuards.length > 0) {
      const lastG = silentGuards[silentGuards.length - 1];
      blocks.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默自救 ${silentGuards.length} 次（0 轮次修复，未打扰你）</span>
            <span style="color:#2563eb;font-weight:700;">${showGuardDetails ? '收起' : '详情'}</span>
          </div>
          ${showGuardDetails
            ? `<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${silentGuards.map(g => `<div>• ${esc(g.message)}</div>`).join('')}</div>`
            : `<div style="margin-top:3px;font-size:11px;">最近：${esc(lastG.message)}</div>`}
        </div>
      `);
    }

    // 9. Compact turn history timeline
    if (turns.length > 0) {
      blocks.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${turns.length} 条）</div>
          ${[...turns].reverse().slice(0, 12).map(t => {
            const roleBadge = t.role === 'builder' ? '🔵 开发' : '🟣 验收';
            return `
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${t.round} 轮 ${roleBadge}</strong> · ${esc(t.summary)}${t.commitSha ? ` (<code>${esc(t.commitSha)}</code>)` : ''}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${t.role === 'verifier' ? 'verifier' : 'builder'}')">看原文 ›</button>
              </div>
            `;
          }).join('')}
        </div>
      `);
    }

    // 10. Black-Box Diagnostics Drawer (always available for post-mortem inspection & one-tap copy)
    const diag = r.diagnostics || null;
    if (diag && diag.summary) {
      const ds = diag.summary;
      const diagEvents = Array.isArray(diag.events) ? diag.events : [];
      const shieldCount =
        (ds.duplicateBlockedCount || 0) +
        (ds.autoHealCount || 0) +
        (ds.streamAutoResumeCount || 0) +
        (ds.hostGitPushCount || 0) +
        (ds.screenshotForwardCount || 0) +
        (ds.contextResetCount || 0);
      const levelTone = lvl =>
        lvl === 'error' ? 'err' : lvl === 'warn' ? 'warn' : lvl === 'guard' ? 'guard' : 'info';
      const diagCodeLabelMap = {
        RELAY_CREATED: '启动闭环',
        WORKTREE_PREPARED: '隔离就绪',
        SCOPE_CONFIRMED: '确认范围',
        DISPATCH_SENT: '派发指令',
        DISPATCH_SKIPPED_RUNNING: '防重拦截',
        DISPATCH_DEDUPED: '防重去重',
        DISPATCH_LOCKED_RACE: '并发拦截',
        INTERVENE_QUEUED_WHILE_RUNNING: '插话排队',
        EXTEND_RACE_DEDUPED: '并发合并',
        BOSS_NOTE_QUEUED: '记下插话',
        BOSS_NOTE_CONSUMED: '落实插话',
        STREAM_CRASH_AUTO_RESUME: '断流续写',
        PROTOCOL_SELF_HEAL: '0轮自愈',
        AUTO_HEAL_AFTER_RETRY: '重试自愈',
        HOST_GIT_PUSH_OK: '后台代推',
        HOST_GIT_PUSH_FAILED: '代推失败',
        HOST_GIT_PUSH_SKIPPED: '跳过代推',
        HOST_GIT_PUSH_LEGACY_FALLBACK: '旧端兼容',
        SCREENSHOTS_FORWARDED: '跨机传图',
        SCREENSHOT_FORWARDED: '跨机传图',
        CONTEXT_RESET_HANDOFF: '清爽换棒',
        CONTEXT_RESET: '清爽换棒',
        HANDOFF_ACCEPTED: '开发交棒',
        REVIEW_REJECTED: '验收打回',
        REVIEW_APPROVED: '验收通过',
        EVIDENCE_REQUIRED: '证据补全',
        EVIDENCE_REJECTED: '证据补全',
        P2_CANNOT_BLOCK: '小瑕放行',
        ROUNDS_EXTENDED: '追加续轮',
        EXTENDED: '追加续轮',
        PAUSED: '安全暂停',
        MANUAL_PAUSE: '手动暂停',
        HOST_OFFLINE: '电脑离线',
        USER_TAKEOVER: '人工接管',
        TURN_TIMEOUT: '本轮超时',
        STREAM_INTERRUPTED: '连接中断',
        QUOTA_EXCEEDED: '额度受限',
        GIT_AUTH_REQUIRED: '缺少授权',
        MISSING_HANDOFF: '缺交棒单',
        MISSING_REVIEW: '缺验收单',
        DISPUTE_OPENED: '分歧待裁',
        DISPUTE_RESOLVED: '分歧已裁',
        MERGED_TO_MAIN: '已并主干',
        SETTLED: '已归档',
        SECRETARY_DECISION_APPLIED: '管家拍板',
      };
      const formatDiagCode = code => diagCodeLabelMap[String(code || '').trim()] || String(code || '事件');
      const fmtClock = ts => {
        try {
          const d = new Date(ts);
          return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
        } catch {
          return '';
        }
      };
      blocks.push(`
        <div class="nr-card nr-diag-card" data-nr-diag-card="1">
          <button type="button" class="nr-diag-head" onclick="toggleRelayDiagnostics()">
            <span class="nr-diag-head-title">🔍 运转黑匣子日志（${diagEvents.length} 条）</span>
            <span class="nr-diag-head-toggle">${showDiagnostics ? '收起 ▴' : '展开排查 ▾'}</span>
          </button>
          <div class="nr-diag-strip">
            <span>总耗时 <strong>${esc(formatDurationShort(ds.totalElapsedMs))}</strong></span>
            <span>干活 <strong>${esc(formatDurationShort(ds.activeWorkMs))}</strong></span>
            <span>等待 <strong>${esc(formatDurationShort(ds.waitingOrIdleMs))}</strong></span>
            <span>全程护栏 <strong>${shieldCount}次</strong></span>
          </div>
          ${showDiagnostics ? `
            <div class="nr-diag-metrics">
              <div class="nr-diag-pill">防重派 <strong>${ds.duplicateBlockedCount || 0}</strong></div>
              <div class="nr-diag-pill">0轮自愈 <strong>${ds.autoHealCount || 0}</strong></div>
              <div class="nr-diag-pill">断流续写 <strong>${ds.streamAutoResumeCount || 0}</strong></div>
              <div class="nr-diag-pill">后台代推 <strong>${ds.hostGitPushCount || 0}</strong></div>
              <div class="nr-diag-pill">跨机传图 <strong>${ds.screenshotForwardCount || 0}</strong></div>
              <div class="nr-diag-pill">清爽换棒 <strong>${ds.contextResetCount || 0}</strong></div>
            </div>
            <div class="nr-diag-events">
              ${[...diagEvents].reverse().slice(0, showAllDiagEvents ? 40 : 8).map(ev => `
                <div class="nr-diag-row">
                  <span class="nr-diag-time">${esc(fmtClock(ev.ts))}</span>
                  <span class="nr-diag-badge is-${levelTone(ev.level)}">${esc(formatDiagCode(ev.code))}</span>
                  <span class="nr-diag-msg">${esc(ev.message)}</span>
                </div>
              `).join('') || '<div class="nr-diag-empty">暂无事件记录</div>'}
            </div>
            ${diagEvents.length > 8 ? `
              <button type="button" class="nr-diag-more-btn" onclick="toggleRelayDiagnosticsAll()">
                ${showAllDiagEvents ? '收起至最近 8 条 ▴' : `展开查看全部 ${diagEvents.length} 条记录 ▾`}
              </button>
            ` : ''}
            <div class="nr-btn-row" style="margin-top:4px;">
              <button type="button" class="nr-btn teal nr-diag-copy-btn" onclick="copyRelayDiagnostics()">📋 复制完整黑匣子诊断单</button>
            </div>
          ` : ''}
        </div>
      `);
    }

    bodyEl.innerHTML = blocks.join('');

    // Re-bind Secretary input draft preservation so typed text survives forced renders too!
    const mountedSecInput = bodyEl.querySelector?.('#relaySecretaryInput') || null;
    if (mountedSecInput) {
      mountedSecInput.value = secretaryInputDraftRelayId === r.id ? secretaryInputDraft : '';
      mountedSecInput.addEventListener('input', () => {
        secretaryInputDraft = String(mountedSecInput.value || '');
        secretaryInputDraftRelayId = r.id;
      });
      if (secInputFocused) {
        try {
          mountedSecInput.focus();
          if (typeof secSelStart === 'number' && typeof secSelEnd === 'number') {
            mountedSecInput.setSelectionRange(secSelStart, secSelEnd);
          }
        } catch { }
      }
    }

    // Re-attach preserved video wrap seamlessly (zero HTTP 499 abort!) or mount fresh video element
    const vidSlot = bodyEl.querySelector?.('.nr-video-slot');
    if (existingVideoWrap && vidSlot) {
      vidSlot.innerHTML = '';
      vidSlot.appendChild(existingVideoWrap);
    } else {
      if (existingVideoWrap && typeof onVideoContainerClosed === 'function') {
        onVideoContainerClosed(existingVideoWrap);
      }
      const vidEl = bodyEl.querySelector?.('video.nr-smart-video');
      if (vidEl && typeof mountSmartVideoElement === 'function') {
        void mountSmartVideoElement(vidEl);
      }
    }

    // Stagger thumbnail fetches (2 at a time + auto-retry) to eliminate 504 dark boxes
    hydrateRelayThumbnailsStaggered(bodyEl);

    if (getLangPref() === 'en') {
      ensureRelayI18nRegistered();
      const stageRoot = documentRef?.getElementById('relayFullscreen');
      if (stageRoot) applyLangToDom(stageRoot, 'en');
    }
  }

  // ---------- Extend (+2 / +5 / +10 / custom) Sheet ----------

  function openRelayExtendSheet(relayId = '') {
    extendTargetRelayId = String(relayId || activeRelayId || '').trim();
    if (!extendTargetRelayId) return;
    extendPreset = 10;
    renderRelayExtendSheet();
    openSheet('relayExtendSheet');
  }

  function selectRelayExtendPreset(val) {
    extendPreset = val === 'custom' ? 'custom' : Number(val) || 10;
    renderRelayExtendSheet();
  }

  function renderRelayExtendSheet() {
    const el = documentRef?.getElementById('relayExtendBody');
    if (!el) return;
    const r = activeRelayDetail?.id === extendTargetRelayId
      ? activeRelayDetail
      : (getHubState()?.relays || []).find(x => x.id === extendTargetRelayId);
    const curRound = r?.currentRound || 0;
    const curMax = r?.maxRounds || 10;
    const lockCount = Array.isArray(r?.lockedPasses) ? r.lockedPasses.length : (r?.lockedPassCount || 0);
    const addPreview = extendPreset === 'custom' ? 'N' : extendPreset;
    const nextMaxPreview = extendPreset === 'custom' ? '新上限' : curMax + extendPreset;

    el.innerHTML = `
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${lockCount} 项已锁定通过</strong>，直接从第 ${curRound + 1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[
          { v: 2, t: '+2 轮', s: '微调收尾' },
          { v: 5, t: '+5 轮', s: '常规续跑' },
          { v: 10, t: '+10 轮', s: '深度攻克' },
          { v: 'custom', t: '自定义', s: '输入数字' },
        ].map(opt => `
          <button type="button" class="nr-extend-opt ${extendPreset === opt.v ? 'selected' : ''}" onclick="selectRelayExtendPreset(${opt.v === 'custom' ? "'custom'" : opt.v})">
            <strong>${opt.t}</strong>
            <span>${opt.s}</span>
          </button>
        `).join('')}
      </div>
      ${extendPreset === 'custom' ? `
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      ` : ''}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${curMax} → ${nextMaxPreview}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${addPreview} 轮并继续跑</button>
    `;
    if (getLangPref() === 'en') {
      ensureRelayI18nRegistered();
      applyLangToDom(el, 'en');
    }
  }

  async function submitRelayExtend() {
    if (!extendTargetRelayId || relayActionInFlight) return;
    let extra = 10;
    if (extendPreset === 'custom') {
      const raw = documentRef?.getElementById('relayExtendCustomNum')?.value;
      extra = Math.max(1, Math.min(30, Number.parseInt(String(raw || '5'), 10) || 5));
    } else {
      extra = Number(extendPreset) || 10;
    }
    const note = String(documentRef?.getElementById('relayExtendNote')?.value || '').trim();
    closeSheet('relayExtendSheet');
    relayActionInFlight = 'extend';
    renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(extendTargetRelayId)}/extend`, {
        method: 'POST',
        body: JSON.stringify({ extraRounds: extra, note }),
      });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || `🚀 已追加 ${extra} 轮`);
        void fetchState();
      } else {
        showToast('❌ 续轮失败：' + (res?.error || '请重试'));
      }
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  // ---------- Stage Actions ----------

  async function confirmActiveRelayScope() {
    if (!activeRelayId || relayActionInFlight) return;
    relayActionInFlight = 'confirm_scope';
    renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(activeRelayId)}/confirm-scope`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || '✅ 已确认范围，开始第 1 轮开发');
        void fetchState();
      } else {
        showToast('❌ ' + (res?.error || '操作失败'));
      }
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  async function sendRelayIntervene() {
    if (!activeRelayId) return;
    const input = documentRef?.getElementById('relayInterveneInput');
    const message = String(input?.value || '').trim();
    if (!message) {
      showToast('请输入你想告诉两台电脑的指示');
      return;
    }
    if (input) input.value = '';
    const cur = activeRelayDetail?.id === activeRelayId ? activeRelayDetail : null;
    const isFinished = cur && (cur.status === 'APPROVED' || cur.status === 'SETTLED');
    if (isFinished) {
      const endpoint = (cur.currentRound >= cur.maxRounds)
        ? `/api/relay/tasks/${encodeURIComponent(activeRelayId)}/extend`
        : `/api/relay/tasks/${encodeURIComponent(activeRelayId)}/resume`;
      const payload = (cur.currentRound >= cur.maxRounds)
        ? { extraRounds: 2, note: message }
        : { note: message };
      const res = await apiJson(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast('✨ 已按你的微调意见重新唤醒开发机');
        renderRelayStage({ force: true });
        void fetchState();
      } else {
        showToast('❌ ' + (res?.error || '发送失败'));
      }
      return;
    }
    const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(activeRelayId)}/intervene`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
    if (res?.ok) {
      if (res.relay) activeRelayDetail = res.relay;
      showToast(res.toast || '💬 已下发老板插话');
      renderRelayStage({ force: true });
      void fetchState();
    } else {
      showToast('❌ ' + (res?.error || '发送失败'));
    }
  }

  async function pauseActiveRelay() {
    if (!activeRelayId || relayActionInFlight) return;
    relayActionInFlight = 'pause';
    renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(activeRelayId)}/pause`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast('⏸ 已暂停自动接力');
        void fetchState();
      }
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  async function resumeRelayById(relayId, opts = {}) {
    const cleanId = String(relayId || '').trim();
    if (!cleanId || relayActionInFlight) return;
    relayActionInFlight = 'resume';
    if (activeRelayId === cleanId) renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(cleanId)}/resume`, {
        method: 'POST',
        body: JSON.stringify(opts || {}),
      });
      if (res?.ok) {
        if (activeRelayId === cleanId && res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || '▶ 已恢复自动接力');
        void fetchState();
      } else {
        showToast('❌ ' + (res?.error || '恢复失败'));
      }
    } finally {
      relayActionInFlight = '';
      if (activeRelayId === cleanId) renderRelayStage({ force: true });
    }
  }

  async function resumeActiveRelay(opts = {}) {
    if (!activeRelayId) return;
    await resumeRelayById(activeRelayId, opts);
  }

  async function resolveActiveRelayDispute(side) {
    if (!activeRelayId || relayActionInFlight) return;
    relayActionInFlight = 'resolve_dispute';
    renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(activeRelayId)}/resolve-dispute`, {
        method: 'POST',
        body: JSON.stringify({ side }),
      });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || '⚖️ 裁决已下发');
        void fetchState();
      } else {
        showToast('❌ ' + (res?.error || '操作失败'));
      }
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  async function settleActiveRelay(action) {
    if (!activeRelayId || relayActionInFlight) return;
    const isEn = getCurrentLang() === 'en';
    // Unified 2-step safety guard for merge from ANY entry point (prevents single-tap accidental merge!)
    if (action === 'merge' && mergeConfirmPendingRelayId !== activeRelayId) {
      mergeConfirmPendingRelayId = activeRelayId;
      showToast(isEn ? '⚠️ High-impact action: tap Merge once more to confirm' : '⚠️ 关键操作：请再点一次确认合并到主分支');
      renderRelayStage({ force: true });
      return;
    }
    mergeConfirmPendingRelayId = '';
    relayActionInFlight = `settle:${action}`;
    renderRelayStage({ force: true });
    try {
      const res = await apiJson(`/api/relay/tasks/${encodeURIComponent(activeRelayId)}/settle`, {
        method: 'POST',
        body: JSON.stringify({ action, cleanupWorkspaces: action === 'cleanup' }),
      });
      if (res?.ok) {
        if (res.relay) activeRelayDetail = res.relay;
        showToast(res.toast || '✓ 已完成收尾');
        await fetchState();
        renderAll();
      } else {
        showToast('❌ ' + (res?.error || '操作失败'));
      }
    } finally {
      relayActionInFlight = '';
      renderRelayStage({ force: true });
    }
  }

  async function approveRelayInlineCommand(hostId, code, agentId, allow) {
    if (!hostId || !code) return;
    const res = await dispatchHostCommand(hostId, {
      type: allow ? 'approve' : 'deny',
      code,
      agentId,
    });
    if (res?.ok) {
      showToast(allow ? '✓ 已放行该操作，闭环继续' : '✕ 已拒绝该操作');
      setTimeout(() => void refreshActiveRelay(), 1000);
    } else {
      showToast('❌ 审批下发失败：' + (res?.error || '请重试'));
    }
  }

  return {
    isNewTaskRelayMode,
    resetNewTaskRelayDraft,
    setNewTaskRelayMode,
    toggleNewTaskRelayAdjust,
    selectRelayVerifierHost,
    selectRelayMaxRounds,
    selectRelayStartMode,
    toggleRelayAutoApproveSafe,
    refreshPairPlan,
    updateNewTaskRelayDom,
    launchFromNewTask,
    startRelayFromSession,
    getActiveRelays,
    getSettledRelays,
    renderHomeTopRelaysHtml,
    renderHomeSettledRelaysHtml,
    openRelayStage,
    closeRelayStage,
    refreshActiveRelay,
    onHubStateUpdated,
    openRelaySubChatById,
    openRelaySubChat,
    returnToRelayOverview,
    toggleGuardDetails,
    toggleChangedFiles,
    toggleDiagnostics,
    toggleDiagnosticsAll,
    copyRelayDiagnostics,
    askRelaySecretary,
    runRelaySecretaryDecision,
    openRelayVoiceSecretary,
    openRelayScreenshot,
    openRelayLivePreview,
    openRelayExtendSheet,
    selectRelayExtendPreset,
    submitRelayExtend,
    confirmActiveRelayScope,
    sendRelayIntervene,
    pauseActiveRelay,
    resumeActiveRelay,
    resumeRelayById,
    resolveActiveRelayDispute,
    settleActiveRelay,
    approveRelayInlineCommand,
  };
}
