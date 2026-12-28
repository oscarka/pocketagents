// Lazy-loaded PocketAgents Plugin Studio & Zero-Trust GitHub Plugin Installer.
// Dynamically imported on demand so the main chat bundle stays well under budget.
// 100% schema-driven and business-agnostic: all UI fields, upload targets, and actions
// come declaratively from each installed plugin's `pocketagents-plugin.json`.

import { esc, escJsStr, safeExternalHref } from '../utils/format.ts';
import { applyLangToDom, registerExactZhToEn, registerPatternZhToEn } from '../utils/i18n.js';
import { isHostLiveOnline } from '../utils/session-labels.js';

registerExactZhToEn({
  '↻ 检查更新': '↻ Check Updates',
  '⏳ 检查中…': '⏳ Checking…',
  '⬆️ 预检并升级': '⬆️ Preview & Update',
  '🎛️ 参数与选图面板': '🎛️ Params & Assets Studio',
  '💰 先算费用与查余额': '💰 Estimate Cost & Balance',
  '✅ 确认参数并执行': '✅ Confirm & Execute',
  '⏳ 发送中…': '⏳ Sending…',
  '💰 当前可用余额': '💰 Available Balance',
  '🧾 本次预估消耗': '🧾 Estimated Cost',
  '尚未查询': 'Not queried yet',
  '点下方核价': 'Tap Quote below',
  '⚠️ 余额不足': '⚠️ Insufficient Balance',
  '✅ 余额充足': '✅ Balance Sufficient',
  '🎬 已出片': '🎬 Output Ready',
  '📡 实时状态': '📡 Live Status',
  '🎬 查看原片 ↗': '🎬 Open Media ↗',
  '查看原片 ↗': 'Open Media ↗',
  '💳 去充值 ↗': '💳 Top Up ↗',
  '💳 前往充值 ↗': '💳 Top Up ↗',
  '📤 手机直传素材（同步到电脑并交由 AI 调用对应上传组件）': '📤 Upload Media from Phone (Syncs to Host AI Uploader)',
  '📎 选择文件上传': '📎 Choose File to Upload',
  '⏳ 上传中…': '⏳ Uploading…',
  '✍️ 提示词 / 任务说明（可微调）': '✍️ Prompt / Task Instructions',
  '目标电脑': 'Target Computer',
  'GitHub 插件仓库地址': 'GitHub Plugin Repo URL',
  '分支（可选，留空为默认分支）': 'Branch (optional, defaults to repo default)',
  '🔍 第一步：安全预检（不安装）': '🔍 Step 1: Security Preview (Read-Only)',
  '⏳ 电脑端正在安全预检…': '⏳ Running security preview on host…',
  'L2 含本机组件': 'L2 Host Components',
  'L1 低风险': 'L1 Low Risk',
  '← 返回修改': '← Back',
  '✅ 确认安全安装': '✅ Confirm Secure Install',
  '✅ 确认安全升级': '✅ Confirm Secure Update',
  '⏳ 校验哈希并同步安装中…': '⏳ Verifying commit & installing…',
  '▶️ 立即启用插件': '▶️ Enable Plugin Now',
  '卸载': 'Uninstall',
  '完成': 'Done',
  '安装后先保持停用（可审查后再一键启用）': 'Keep disabled after install (enable after review)',
  '插件已停用或未同步配置。': 'Plugin disabled or configuration not synced.',
  '💡 请先打开一个对话会话，再从面板直接发送指令执行。': '💡 Open a chat session first to dispatch commands from this studio.',
  '✓ 已选': '✓ Selected',
  '视频': 'Video',
  '图片': 'Image',
  '素材': 'Asset',
  '云端素材（无缩略图）': 'Cloud Asset (No Thumb)',
  '⚠️ 来源仓库已变更，请谨慎核对！': '⚠️ Source Repository Changed — Verify Carefully!',
  '🧩 插件工具箱': '🧩 Plugin Toolbox',
  '✓ 同对话可同时用多个': '✓ Multi-plugin compatible',
  '未在当前对话使用': 'Not used in this chat',
  '本对话生效中': 'Active here',
  '去使用': 'Use',
  '管理插件 ›': 'Manage ›',
  '打开面板': 'Open',
  '暂无可用插件': 'No plugins available',
  '未找到匹配的插件': 'No matching plugins',
  '本对话已用': 'Used here',
  '✅ 已通过': '✅ Approved',
  '🛑 熔断待拍板': '🛑 Escalated · Review Needed',
  '📋 待确认范围': '📋 Confirm Scope',
  '🎛️ 打开控制面板': '🎛️ Open Control Panel',
  '🟢 外部服务已连接': '🟢 External service connected',
  '🟡 外部服务暂未连通（将回退对话指令）': '🟡 External service offline (falls back to chat prompt)',
  '🎬 已录屏': '🎬 Recording Ready',
  '📡 召回控制面板': '📡 Recall Panel',
  '（当前无匹配会话）': '(No matching sessions)',
  '🚀 已下发给外部插件执行': '🚀 Dispatched to external plugin',
  '外部插件执行失败': 'External plugin action failed',
  '该电脑的 PocketAgents 客户端版本偏旧，请先在「设置 → 已接入电脑」升级该电脑端后再重试': 'This computer runs an older PocketAgents daemon. Upgrade it under Settings → Connected Computers first.',
  '已启用': 'Enabled',
  '已停用': 'Disabled',
  '启用': 'Enable',
  '停用': 'Disable',
  '未安装': 'Not installed',
  '⚡ 一键同步': '⚡ Sync',
  '🟢 已启用': '🟢 Enabled',
  '⏸ 已停用': '⏸ Disabled',
  '⚪ 离线': '⚪ Offline',
});

registerPatternZhToEn([
  [/^已装 (\d+)\/(\d+) 台$/, '$1/$2 Macs'],
  [/^💻 还有 (\d+) 台电脑未装此插件，点此一键同步：$/, '💻 Not installed on $1 other computer(s) — sync in 1 tap:'],
  [/^⚡ 同步到 (.+)$/, '⚡ Sync to $1'],
]);

const MAX_STUDIO_UPLOAD_BYTES = 20 * 1024 * 1024;

function applyLangSafe(el, lang) {
  if (el && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    applyLangToDom(el, lang);
  }
}

function formatPluginBytes(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function matchesPluginToolSubscription(subscriptions, server = '', tool = '', rawMcpName = '') {
  const subs = Array.isArray(subscriptions) ? subscriptions : [];
  if (subs.length === 0) return false;
  const s = String(server || '').trim().toLowerCase();
  const t = String(tool || '').trim().toLowerCase();
  const raw = String(rawMcpName || '').trim().toLowerCase();
  const colon = s && t ? `${s}:${t}` : (t || s);
  const slash = s && t ? `${s}/${t}` : colon;
  const underscored = s && t ? `${s}_${t}` : colon;
  const candidates = [s, t, colon, slash, underscored, raw].filter(Boolean);
  for (const rawRule of subs) {
    const rule = String(rawRule || '').trim().toLowerCase();
    if (!rule) continue;
    if (rule === '*') return true;
    if (rule.endsWith('*')) {
      const prefix = rule.slice(0, -1);
      const prefixUnderscored = prefix.replace(/[:/]/g, '_');
      if (prefix && candidates.some(c => c.startsWith(prefix) || (prefixUnderscored && c.startsWith(prefixUnderscored)))) {
        return true;
      }
    } else {
      const ruleUnderscored = rule.replace(/[:/]/g, '_');
      if (
        candidates.includes(rule)
        || (ruleUnderscored && candidates.includes(ruleUnderscored))
        || (raw && (raw.startsWith(`${rule}_`) || (ruleUnderscored && raw.startsWith(`${ruleUnderscored}_`))))
        || (underscored && (underscored.startsWith(`${rule}_`) || (ruleUnderscored && underscored.startsWith(`${ruleUnderscored}_`))))
      ) {
        return true;
      }
    }
  }
  return false;
}

export function renderStudioTemplate(template = '', vars = {}) {
  return String(template || '').replace(/\{([a-zA-Z0-9_.-]+)\}/g, (_, key) => {
    const val = vars[key];
    if (val === undefined || val === null) return '';
    if (typeof val === 'boolean') return val ? 'true' : 'false';
    return String(val);
  });
}

function pickNumericMetric(obj, exactKeys, prefixRe) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of exactKeys) {
    if (typeof obj[k] === 'number' && Number.isFinite(obj[k])) {
      return { key: k, value: obj[k], inferredUnit: '' };
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isFinite(v) && prefixRe.test(k)) {
      const m = k.match(prefixRe);
      const suffix = m?.[1] || '';
      const inferredUnit = suffix && !/^(cost|amount|balance|price|fee)$/i.test(suffix)
        ? suffix.charAt(0).toUpperCase() + suffix.slice(1)
        : '';
      return { key: k, value: v, inferredUnit };
    }
  }
  return null;
}

export function extractStudioTelemetry(plugin, session) {
  const events = Array.isArray(session?.pluginToolEvents) ? session.pluginToolEvents : [];
  const subs = Array.isArray(plugin?.toolSubscriptions) ? plugin.toolSubscriptions : [];
  const defaultUnit = String(plugin?.studioPanel?.currencyUnit || '').trim() || 'Credits';
  const matched = subs.length > 0
    ? events.filter(ev => ev && matchesPluginToolSubscription(subs, ev.server, ev.tool, ev.rawMcpName))
    : [];

  let balance = null;
  let quote = null;
  let latestArgs = null;
  const assetMap = new Map();
  const mediaList = [];
  let latestProjectUrl = '';
  let latestStatus = '';
  let latestTaskId = '';
  let latestNextAction = '';
  let latestTool = '';
  let latestSummary = '';
  let latestTopicTitle = '';
  let latestTopicStatus = '';
  let latestProgress = '';
  let latestNextRole = '';
  let latestVerdict = '';
  let latestVideoOk = false;
  let latestScreenshotCount = 0;

  for (const ev of matched) {
    const r = ev.result && typeof ev.result === 'object' ? ev.result : {};
    const a = ev.args && typeof ev.args === 'object' ? ev.args : {};

    const walletAvail = typeof r.wallet?.available === 'number'
      ? { key: 'available', value: r.wallet.available, inferredUnit: '' }
      : pickNumericMetric(r, ['available', 'balance', 'credits', 'points'], /^spendable_([a-z0-9]+)$/i);
    if (walletAvail) {
      balance = {
        available: walletAvail.value,
        onHold: typeof r.wallet?.on_hold === 'number' ? r.wallet.on_hold : null,
        unit: r.unit || walletAvail.inferredUnit || balance?.unit || defaultUnit,
        planName: r.planName || '',
        topUpUrl: r.top_up_url || balance?.topUpUrl || '',
        at: ev.at || 0,
      };
    }

    const estMetric = pickNumericMetric(r, ['estimated_cost', 'cost'], /^estimated_([a-z0-9]+)$/i);
    if (estMetric) {
      quote = {
        estimatedCost: estMetric.value,
        unit: r.unit || estMetric.inferredUnit || balance?.unit || defaultUnit,
        balanceCovers: typeof r.balance_covers === 'boolean' ? r.balance_covers : (balance ? balance.available >= estMetric.value : null),
        spendable: walletAvail ? walletAvail.value : (balance?.available ?? null),
        params: { ...(a || {}), ...(r.applied_params || {}) },
        tool: r.tool || a.tool || ev.tool || '',
        at: ev.at || 0,
      };
    }

    if (a && (a.model || a.prompt || a.resolution || a.aspect_ratio || a.duration !== undefined)) {
      latestArgs = { ...(latestArgs || {}), ...a };
    }

    if (r.image_id) {
      assetMap.set(r.image_id, {
        id: r.image_id,
        name: a.title || r.image_id,
        type: 'image',
        thumb: '',
      });
    }

    if (r.project_url) latestProjectUrl = r.project_url;
    if (r.status) latestStatus = r.status;
    if (r.task_id) latestTaskId = r.task_id;
    if (r.next_action) latestNextAction = r.next_action;
    if (ev.tool || r.tool) latestTool = String(ev.tool || r.tool || '');
    const candSummary = r.notice || r.summary || r.message || '';
    if (typeof candSummary === 'string' && candSummary.trim()) latestSummary = candSummary.trim();
    if (r.verdict) latestVerdict = String(r.verdict);
    if (r.video && typeof r.video === 'object' && r.video.ok) latestVideoOk = true;
    if (typeof r.screenshot_count === 'number' && r.screenshot_count > 0) {
      latestScreenshotCount = Math.round(r.screenshot_count);
    }
    if (r.topic && typeof r.topic === 'object') {
      if (r.topic.title) latestTopicTitle = String(r.topic.title);
      if (r.topic.status) latestTopicStatus = String(r.topic.status);
      if (r.topic.next_turn_role) latestNextRole = String(r.topic.next_turn_role);
      if (typeof r.topic.current_round === 'number' && typeof r.topic.max_rounds === 'number' && r.topic.max_rounds > 0) {
        latestProgress = `${r.topic.current_round}/${r.topic.max_rounds}`;
      }
    } else {
      if (r.title) latestTopicTitle = String(r.title);
      if (r.next_turn_role) latestNextRole = String(r.next_turn_role);
      if (typeof r.current_round === 'number' && typeof r.max_rounds === 'number' && r.max_rounds > 0) {
        latestProgress = `${r.current_round}/${r.max_rounds}`;
      }
    }

    if (Array.isArray(r.items)) {
      for (const it of r.items) {
        if (!it || typeof it !== 'object') continue;
        const pluralUrls = Array.isArray(it.media_urls) ? it.media_urls.filter(Boolean) : [];
        const urls = pluralUrls.length > 0
          ? pluralUrls
          : [it.media_url || it.image_url || ''].filter(Boolean);
        const thumb = it.thumbnail_url || it.thumb_url || it.cover_url || it.poster_url || it.preview_url || it.first_frame_url || it.image_url || '';
        const width = typeof it.width === 'number' && Number.isFinite(it.width) && it.width > 0 ? Math.round(it.width) : 0;
        const height = typeof it.height === 'number' && Number.isFinite(it.height) && it.height > 0 ? Math.round(it.height) : 0;
        const isGeneratedMedia = urls.length > 0 && (
          it.node_id
          || it.status === 'succeeded'
          || it.status === 'completed'
          || /get_production|create_/i.test(ev.tool || '')
        );
        if (isGeneratedMedia) {
          urls.forEach((url, idx) => {
            const mediaType = it.type || it.media_type || (/\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ? 'video' : 'image');
            mediaList.push({
              nodeId: it.node_id || it.asset_id || '',
              name: urls.length > 1
                ? `${it.name || it.title || it.node_id || '生成产物'} #${idx + 1}`
                : (it.name || it.title || it.node_id || '生成产物'),
              type: mediaType,
              status: it.status || r.status || 'done',
              mediaUrl: url,
              thumbUrl: thumb || (mediaType !== 'video' && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) ? url : ''),
              width,
              height,
              projectId: r.project_id || a.project_id || '',
              taskId: r.task_id || latestTaskId || '',
              at: ev.at || 0,
            });
          });
        } else {
          const aid = it.asset_id || it.node_id || '';
          if (aid) {
            assetMap.set(aid, {
              id: aid,
              name: it.name || it.title || aid,
              type: it.type || it.media_type || 'asset',
              thumb,
              width,
              height,
              path: it.path || '',
            });
          }
        }
      }
    }
  }

  const mediaByUrl = new Map();
  for (const m of mediaList) {
    mediaByUrl.set(m.mediaUrl, m);
  }

  return {
    matchedCount: matched.length,
    balance,
    quote,
    latestArgs: quote?.params && Object.keys(quote.params).length > 0 ? quote.params : latestArgs,
    assets: [...assetMap.values()].slice(-16).reverse(),
    media: [...mediaByUrl.values()].slice(-8).reverse(),
    latestProjectUrl,
    latestStatus,
    latestTaskId,
    latestNextAction,
    latestTool,
    latestSummary,
    latestTopicTitle,
    latestTopicStatus,
    latestProgress,
    latestNextRole,
    latestVerdict,
    latestVideoOk,
    latestScreenshotCount,
  };
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

function isImageFileLike(file) {
  if (!file) return false;
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp|avif)$/i.test(String(file.name || ''));
}

export function renderPrerequisiteChecksHtml(
  checks = [],
  {
    hostId = '',
    pluginId = '',
    hostOnline = true,
    mode = 'done', // 'preview' | 'done' | 'studio' | 'compact'
  } = {},
) {
  const list = Array.isArray(checks) ? checks.filter(c => c && c.id && c.label) : [];
  if (list.length === 0) return '';
  const missing = list.filter(c => !c.ok);
  const sh = escJsStr(hostId);
  const sp = escJsStr(pluginId);

  if (mode === 'compact') {
    if (missing.length === 0) {
      return '<div style="margin-top:5px;font-size:11.5px;color:var(--green,#16a34a);">✅ 前置环境与登录态已就绪</div>';
    }
    const first = missing[0];
    const missingNames = missing.map(c => esc(c.label)).join('、');
    const fixBtn = first.fixPrompt && hostId && pluginId
      ? `<button type="button" class="pill-action-btn primary" style="padding:3px 9px;font-size:11px;flex-shrink:0;" ${!hostOnline ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginPrerequisiteFix('${sh}','${sp}','${escJsStr(first.id)}')">${esc(first.fixLabel || '⚡ 一键引导配置')}</button>`
      : '';
    return `<div data-pa-prereq-missing="${missing.length}" style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;margin-top:6px;border-radius:8px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);font-size:11.5px;">
      <span style="color:var(--amber,#b45309);flex:1;min-width:140px;">⚠️ 待完成配置：<strong>${missingNames}</strong>${first.missingHint ? `（${esc(first.missingHint)}）` : ''}</span>
      ${fixBtn}
    </div>`;
  }

  if (mode === 'studio') {
    if (missing.length === 0) return '';
    return `<div data-pa-prereq-banner="missing" style="margin-bottom:10px;padding:10px 11px;border-radius:10px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.40);font-size:12px;line-height:1.5;">
      <div style="font-weight:700;color:var(--amber,#b45309);margin-bottom:4px;">⚠️ 电脑端有 ${missing.length} 项前置条件待完成</div>
      ${list.map(c => `<div style="margin-top:3px;">${c.ok ? '✅' : '⚠️'} <strong>${esc(c.label)}</strong>${!c.ok && c.missingHint ? `：${esc(c.missingHint)}` : ''}</div>`).join('')}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        ${missing.filter(c => c.fixPrompt).map(c => `<button type="button" data-pa-prereq-fix="${esc(c.id)}" class="pill-action-btn primary" style="padding:4px 10px;font-size:11.5px;" ${!hostOnline ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginPrerequisiteFix('${sh}','${sp}','${escJsStr(c.id)}')">${esc(c.fixLabel || `⚡ 配置 ${c.label}`)}</button>`).join('')}
      </div>
    </div>`;
  }

  if (missing.length === 0) {
    const names = list.map(c => esc(c.label)).join('、');
    return `<div data-pa-prereq-banner="ready" style="margin-top:9px;padding:8px 10px;border-radius:10px;background:rgba(16,185,129,0.10);border:1px solid rgba(16,185,129,0.32);font-size:12px;color:var(--green,#15803d);line-height:1.5;">✅ <strong>电脑端只读体检通过</strong>：${names} 均已就绪${mode === 'done' ? '，现在就可以直接使用！' : '。'}</div>`;
  }

  const showButtons = mode === 'done';
  return `<div data-pa-prereq-banner="missing" style="margin-top:9px;padding:9px 11px;border-radius:10px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.40);font-size:12px;line-height:1.55;">
    <div style="font-weight:700;color:var(--amber,#b45309);">🔍 电脑端前置环境只读体检（${list.length - missing.length}/${list.length} 已就绪）</div>
    ${list.map(c => `<div style="margin-top:4px;">${c.ok ? '✅' : '⚠️'} <strong>${esc(c.label)}</strong>${!c.ok && c.missingHint ? `<span style="color:var(--text-secondary);"> — ${esc(c.missingHint)}</span>` : ''}</div>`).join('')}
    ${showButtons && missing.some(c => c.fixPrompt) ? `
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        ${missing.filter(c => c.fixPrompt).map(c => `<button type="button" data-pa-prereq-fix="${esc(c.id)}" class="pill-action-btn primary" style="padding:5px 10px;font-size:12px;" ${!hostOnline ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginPrerequisiteFix('${sh}','${sp}','${escJsStr(c.id)}')">${esc(c.fixLabel || `⚡ 配置 ${c.label}`)}</button>`).join('')}
      </div>
    ` : (mode === 'preview' ? '<div style="margin-top:5px;font-size:11.5px;color:var(--muted);">💡 安装完成后可在完成页一键引导补齐缺失项。</div>' : '')}
  </div>`;
}

export function renderPaInstalledPluginsCardsHtml(paPlugins = [], updateStatusByKey = {}, allHosts = []) {
  if (!Array.isArray(paPlugins) || paPlugins.length === 0) {
    return `<div class="ios-card" style="margin-bottom:14px;"><div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:6px;"><div class="settings-item-title">尚未安装 GitHub 插件包</div><div class="settings-item-desc">点右上角「从 GitHub 安装」，填写插件仓库地址并通过零信任静态审查后，自动解锁手机交互面板并同步电脑端辅助小组件。</div></div></div>`;
  }
  const normalizedHosts = Array.isArray(allHosts)
    ? allHosts.filter(h => h && h.hostId)
    : [];
  const groups = new Map();
  for (const p of paPlugins) {
    if (!p?.id) continue;
    if (!groups.has(p.id)) groups.set(p.id, []);
    groups.get(p.id).push(p);
  }

  return [...groups.entries()].map(([pluginId, entries]) => {
    const primary = entries.find(e => e.enabled && e.hostOnline)
      || entries.find(e => e.enabled)
      || entries.find(e => e.hostOnline)
      || entries[0];
    const installedByHostId = new Map();
    for (const e of entries) {
      if (e?.hostId && !installedByHostId.has(e.hostId)) {
        installedByHostId.set(e.hostId, e);
      }
    }
    const syncRepoUrl = String(
      primary.repoUrl
      || primary.repository
      || (primary.repoSlug ? `https://github.com/${primary.repoSlug}` : '')
      || entries.map(e => e.repoUrl || e.repository || (e.repoSlug ? `https://github.com/${e.repoSlug}` : '')).find(Boolean)
      || '',
    ).trim();
    const syncBranch = String(primary.branch || entries.map(e => e.branch).find(Boolean) || '').trim();

    const installedRows = [];
    const missingRows = [];
    const seenHostIds = new Set();
    for (const h of normalizedHosts) {
      seenHostIds.add(h.hostId);
      const inst = installedByHostId.get(h.hostId);
      if (inst) {
        installedRows.push({ installed: true, entry: inst });
      } else if (syncRepoUrl) {
        missingRows.push({ installed: false, host: h });
      }
    }
    for (const e of entries) {
      if (e?.hostId && !seenHostIds.has(e.hostId)) {
        seenHostIds.add(e.hostId);
        installedRows.push({ installed: true, entry: e });
      }
    }
    installedRows.sort((a, b) => {
      const score = x => (x.entry.enabled ? 2 : 0) + (x.entry.hostOnline ? 1 : 0);
      return score(b) - score(a);
    });
    missingRows.sort((a, b) => (b.host.online !== false ? 1 : 0) - (a.host.online !== false ? 1 : 0));
    const orderedRows = [...installedRows, ...missingRows];

    const totalHosts = Math.max(normalizedHosts.length, entries.length);
    const installedCount = entries.length;
    const enabledCount = entries.filter(e => e.enabled).length;
    const summaryBadgeHtml = totalHosts > 1
      ? `<span class="settings-mini-tag ${enabledCount > 0 ? 'tone-green' : 'tone-muted'}">已装 ${installedCount}/${totalHosts} 台</span>`
      : `<span class="settings-mini-tag ${primary.enabled ? 'tone-green' : 'tone-muted'}">${primary.enabled ? '已启用' : '已停用'}</span>`;

    const tags = [
      primary.studioPanel ? '🎛️ 交互面板' : '',
      Array.isArray(primary.hostComponents) && primary.hostComponents.length ? `🧰 辅助组件 (${primary.hostComponents.length})` : '',
      primary.companionAntigravityPlugin?.dir ? `🧩 伴生技能 (${primary.companionAntigravityPlugin.dir})` : '',
    ].filter(Boolean);

    const rowsHtml = orderedRows.map((row, idx) => {
      const borderStyle = idx > 0 ? 'border-top:1px solid var(--hairline,rgba(128,128,128,0.14));' : '';
      if (row.installed) {
        const p = row.entry;
        const sh = escJsStr(p.hostId);
        const si = escJsStr(p.id);
        const sn = escJsStr(p.name || p.id);
        const u = updateStatusByKey[`${p.hostId}:${p.id}`] || null;
        const dis = !p.hostOnline ? 'disabled style="opacity:0.55;"' : '';
        const diffBits = [];
        if (p.version && primary.version && p.version !== primary.version) diffBits.push(`v${p.version}`);
        if (p.shortSha && primary.shortSha && p.shortSha !== primary.shortSha) diffBits.push(p.shortSha);
        const diffHtml = diffBits.length
          ? ` <span style="font-size:11px;opacity:0.65;"><code>${esc(diffBits.join(' · '))}</code></span>`
          : '';
        const statusBadge = !p.hostOnline
          ? '<span class="settings-mini-tag tone-muted">⚪ 离线</span>'
          : p.enabled
            ? '<span class="settings-mini-tag tone-green">🟢 已启用</span>'
            : '<span class="settings-mini-tag tone-muted">⏸ 已停用</span>';
        const updHtml = u?.hasUpdate
          ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;margin-top:6px;border-radius:8px;background:rgba(59,130,246,0.12);font-size:12px;"><span>🆕 发现新提交 <code>${esc(u.remoteShortSha)}</code>（当前 <code>${esc(p.shortSha || u.installedShortSha || '')}</code>）</span><button type="button" class="pill-action-btn primary" ${!p.hostOnline ? 'disabled' : ''} onclick="openGitHubPluginInstallSheet('${sh}','${escJsStr(u.repoUrl || p.repoUrl || syncRepoUrl)}','${escJsStr(u.branch || p.branch || syncBranch)}',true,true)">⬆️ 预检并升级</button></div>`
          : u?.checkedAt && !u.checking && !u.error
            ? `<div class="settings-item-desc" style="color:var(--green,#16a34a);margin-top:4px;">✅ 已是最新版本（<code>${esc(p.shortSha || u.installedShortSha || '')}</code>）</div>`
            : u?.error
              ? `<div class="settings-item-desc" style="color:var(--red,#dc2626);margin-top:4px;">⚠️ ${esc(u.error)}</div>`
              : '';
        const prereqHtml = renderPrerequisiteChecksHtml(p.prerequisiteChecks, {
          hostId: p.hostId,
          pluginId: p.id,
          hostOnline: Boolean(p.hostOnline),
          mode: 'compact',
        });
        return `<div data-pa-plugin-host="${esc(p.hostId)}" style="padding:8px 10px;${borderStyle}"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;"><div style="font-size:13px;font-weight:600;min-width:0;">💻 ${esc(p.hostName || p.hostId)}${diffHtml}</div>${statusBadge}</div>${prereqHtml}${updHtml}<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;"><button type="button" class="pill-action-btn" ${!p.hostOnline || u?.checking ? 'disabled style="opacity:0.55;"' : ''} onclick="checkPocketAgentsPluginUpdate('${sh}','${si}')">${u?.checking ? '⏳ 检查中…' : '↻ 检查更新'}</button><button type="button" class="pill-action-btn${!p.enabled && p.hostOnline ? ' primary' : ''}" ${dis} onclick="togglePocketAgentsPluginRemote('${sh}','${si}',${!p.enabled})">${p.enabled ? '停用' : '启用'}</button><button type="button" class="pill-action-btn" style="color:#f87171;" ${dis} onclick="uninstallPocketAgentsPluginRemote('${sh}','${si}','${sn}')">卸载</button></div></div>`;
      }
      const h = row.host;
      const isOnline = h.online !== false;
      return `<div data-pa-plugin-host-missing="${esc(h.hostId)}" style="padding:8px 10px;${borderStyle}display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;"><span style="font-size:13px;font-weight:500;opacity:${isOnline ? '0.88' : '0.55'};">💻 ${esc(h.hostName || h.hostId)}</span><span class="settings-mini-tag tone-muted">${isOnline ? '未安装' : '⚪ 离线'}</span></div>${isOnline
        ? `<button type="button" class="pill-action-btn" onclick="openGitHubPluginInstallSheet('${escJsStr(h.hostId)}','${escJsStr(syncRepoUrl)}','${escJsStr(syncBranch)}',true,false)">⚡ 一键同步</button>`
        : `<button type="button" class="pill-action-btn" disabled style="opacity:0.5;">⚪ 离线</button>`}</div>`;
    }).join('');

    return `<div class="ios-card" style="margin-bottom:10px;" data-pa-installed-plugin="${esc(pluginId)}"><div class="settings-item" style="flex-direction:column;align-items:stretch;gap:8px;"><div class="settings-item-title">${esc(primary.icon || '🧩')} ${esc(primary.name || pluginId)} ${primary.version ? `<span style="font-size:11px;opacity:0.65;">v${esc(primary.version)}</span>` : ''} ${summaryBadgeHtml}</div><div class="settings-item-desc">📦 ${esc(primary.repoSlug || pluginId)}${primary.shortSha ? ` · <code>${esc(primary.shortSha)}</code>` : ''}</div>${primary.description ? `<div class="settings-item-desc">${esc(primary.description)}</div>` : ''}${tags.length ? `<div style="display:flex;gap:5px;flex-wrap:wrap;">${tags.map(t => `<span class="settings-mini-tag tone-blue">${esc(t)}</span>`).join('')}</div>` : ''}<div style="display:flex;flex-direction:column;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.06));border:1px solid var(--hairline,rgba(128,128,128,0.14));overflow:hidden;">${rowsHtml}</div></div></div>`;
  }).join('');
}

export function computePaTelemetrySig(plugin, session) {
  const t = extractStudioTelemetry(plugin, session);
  if (!t || t.matchedCount === 0) return '';
  return `${t.matchedCount}:${t.balance?.available ?? ''}:${t.quote?.estimatedCost ?? ''}:${t.media.length}:${t.media[0]?.mediaUrl || ''}:${t.assets.length}:${t.latestTool}:${t.latestTopicStatus}:${t.latestProgress}:${t.latestVideoOk ? 1 : 0}:${t.latestScreenshotCount}:${t.latestSummary.slice(0, 48)}`;
}

export function renderPaChatSummaryCardHtml(plugin, session, dismissedSig = '') {
  const t = extractStudioTelemetry(plugin, session);
  if (!t || t.matchedCount === 0) return '';
  const sig = computePaTelemetrySig(plugin, session);
  if (dismissedSig && dismissedSig === sig) return '';
  const sh = escJsStr(session.hostId || '');
  const sp = escJsStr(plugin.id);
  const ss = escJsStr(session.id || '');
  const { balance: bal, quote: q } = t;
  const mediaUrl = t.media[0]?.mediaUrl || '';
  const unit = q?.unit || bal?.unit || plugin?.studioPanel?.currencyUnit || 'Credits';
  const isBillingPlugin = plugin?.studioPanel?.showBalanceBanner !== false;
  const statusUpper = String(t.latestTopicStatus || t.latestStatus || '').toUpperCase();
  const tone = q?.balanceCovers === false || statusUpper === 'ESCALATED_TO_HUMAN'
    ? 'danger'
    : q?.balanceCovers === true || mediaUrl || statusUpper === 'APPROVED'
      ? 'success'
      : statusUpper === 'PAUSED_MAX_ROUNDS' || statusUpper === 'WAITING_SCOPE_CONFIRM'
        ? 'warning'
        : 'info';
  const badgeTxt = q?.balanceCovers === false
    ? '⚠️ 余额不足'
    : q?.balanceCovers === true
      ? '✅ 余额充足'
      : mediaUrl
        ? '🎬 已出片'
        : statusUpper === 'APPROVED'
          ? '✅ 已通过'
          : statusUpper === 'PAUSED_MAX_ROUNDS'
            ? `⏹ 满轮待拍板${t.latestProgress ? ` (${t.latestProgress})` : ''}`
            : statusUpper === 'ESCALATED_TO_HUMAN'
              ? '🛑 熔断待拍板'
              : statusUpper === 'WAITING_SCOPE_CONFIRM'
                ? '📋 待确认范围'
                : t.latestProgress
                  ? `🔄 ${t.latestProgress} 轮`
                  : '📡 实时状态';
  const metrics = [
    bal ? `💰 余额 <strong>${esc(bal.available.toLocaleString())}</strong> ${esc(unit)}` : '',
    q ? `🧾 预估 <strong>${esc(q.estimatedCost.toLocaleString())}</strong> ${esc(unit)}${bal ? `（扣后约剩 ${esc(Math.max(0, bal.available - q.estimatedCost).toLocaleString())}）` : ''}` : '',
  ].filter(Boolean);
  if (!metrics.length && (t.latestTopicTitle || t.latestSummary)) {
    const headline = t.latestTopicTitle && t.latestSummary && !t.latestSummary.includes(t.latestTopicTitle)
      ? `<strong>${esc(t.latestTopicTitle)}</strong> · ${esc(t.latestSummary)}`
      : esc(t.latestSummary || t.latestTopicTitle);
    metrics.push(headline);
  }
  const pills = q?.params
    ? ['model', 'resolution', 'aspect_ratio', 'duration']
        .filter(k => q.params[k] !== undefined && q.params[k] !== '')
        .map(k => (k === 'duration' ? `${q.params[k]}s` : String(q.params[k])))
    : [];
  if (typeof q?.params?.generate_audio === 'boolean') pills.push(q.params.generate_audio ? '🔊 含音效' : '🔇 静音');
  if (!pills.length) {
    if (t.latestTool) pills.push(`🔧 ${t.latestTool}`);
    if (t.latestProgress) pills.push(`进度 ${t.latestProgress}`);
    if (t.latestNextRole) pills.push(`下一棒 ${t.latestNextRole}`);
    if (t.latestVerdict) pills.push(t.latestVerdict === 'approve' ? '✅ approve' : `🔁 ${t.latestVerdict}`);
    if (t.latestVideoOk) pills.push('🎬 已录屏');
    if (t.latestScreenshotCount > 0) pills.push(`📸 ${t.latestScreenshotCount} 张截图`);
  }
  const qas = (plugin.studioPanel?.quickActions || []).slice(0, 2);
  const safeHref = safeExternalHref(mediaUrl);
  const firstMedia = t.media[0] || null;
  const safePreviewThumb = firstMedia?.thumbUrl ? safeExternalHref(firstMedia.thumbUrl) : '';
  const safeTopUp = q?.balanceCovers === false && bal?.topUpUrl ? safeExternalHref(bal.topUpUrl) : '';
  const previewThumbHtml = safePreviewThumb
    ? `<img src="${esc(safePreviewThumb)}" alt="" loading="lazy" style="width:48px;height:30px;border-radius:6px;object-fit:cover;flex-shrink:0;border:1px solid var(--hairline);" />`
    : '';
  const primaryOpenLabel = isBillingPlugin
    ? '🎛️ 参数与选图面板'
    : `🎛️ ${plugin.studioPanel?.title || '打开控制面板'}`;
  return `<div class="copilot-card-inner tone-${tone}" data-pa-plugin-card="${esc(plugin.id)}" style="margin-bottom:6px;"><div class="copilot-card-head"><div class="copilot-card-head-left"><span class="copilot-mode-tag">${esc(plugin.icon || '🧩')} ${esc(plugin.name || plugin.id)}</span><span class="copilot-status-badge tone-${tone}">${esc(badgeTxt)}</span></div><div class="copilot-card-head-right"><button type="button" class="copilot-btn ghost" onclick="dismissPluginChatCard('${sp}')">✕</button></div></div>${metrics.length || previewThumbHtml ? `<div class="copilot-brief-line" style="display:flex;align-items:center;gap:8px;">${previewThumbHtml}<span style="flex:1;min-width:0;">${metrics.join(' · ') || esc(firstMedia?.name || '')}</span></div>` : ''}${pills.length ? `<div class="copilot-rules-row">${pills.map(x => `<span class="copilot-rule-pill">${esc(x)}</span>`).join('')}</div>` : ''}<div class="copilot-card-actions"><button type="button" class="copilot-btn primary" onclick="openPluginStudioSheet('${sh}','${sp}','${ss}')">${esc(primaryOpenLabel)}</button>${safeHref ? `<a href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer" class="copilot-btn default" style="text-decoration:none;">🎬 查看原片 ↗</a>` : ''}${safeTopUp ? `<a href="${esc(safeTopUp)}" target="_blank" rel="noopener noreferrer" class="copilot-btn default" style="text-decoration:none;">💳 去充值 ↗</a>` : ''}${qas.map((qa, i) => `<button type="button" class="copilot-btn default" onclick="runPluginChatQuickAction('${sh}','${sp}',${i})">${esc(qa.label)}</button>`).join('')}</div></div>`;
}

export function buildToolboxItemBadge(item, session) {
  if (!item?.active) return '';
  if (item.kind === 'pa' && item.plugin) {
    const t = extractStudioTelemetry(item.plugin, session);
    const unit = t.balance?.unit || item.plugin.studioPanel?.currencyUnit || '';
    if (t.balance?.available !== null && t.balance?.available !== undefined) {
      return `已用 · 剩 ${t.balance.available.toLocaleString()}${unit ? ` ${unit}` : ''}`;
    }
    if (t.media.length > 0) {
      return `已用 · ${t.media.length} 项生成`;
    }
    if (t.assets.length > 0) {
      return `已用 · ${t.assets.length} 项素材`;
    }
    const stUpper = String(t.latestTopicStatus || t.latestStatus || '').toUpperCase();
    if (stUpper === 'APPROVED') return '✅ 已通过';
    if (t.latestProgress) return `已用 · ${t.latestProgress} 轮`;
    if (t.latestVideoOk) return '🎬 已录屏';
    if (t.latestScreenshotCount > 0) return `📸 ${t.latestScreenshotCount} 张截图`;
  }
  return '本对话已用';
}

function renderBalanceBannerInnerHtml(telemetry, panel) {
  const bal = telemetry.balance;
  const q = telemetry.quote;
  const unit = q?.unit || bal?.unit || panel?.currencyUnit || 'Credits';
  const postBalance = bal && q ? Math.max(0, bal.available - q.estimatedCost) : null;
  const covers = q?.balanceCovers;
  const safeTopUp = covers === false && bal?.topUpUrl ? safeExternalHref(bal.topUpUrl) : '';
  return `
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
      <div style="padding:9px 11px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.10));">
        <div style="font-size:11px;color:var(--muted);">💰 当前可用余额${bal?.planName ? ` · ${esc(bal.planName)}` : ''}</div>
        <div style="font-size:15px;font-weight:750;color:var(--text);margin-top:2px;">${bal ? `${esc(bal.available.toLocaleString())} <span style="font-size:11px;font-weight:500;color:var(--muted);">${esc(unit)}</span>` : '<span style="font-size:12px;color:var(--muted);">尚未查询</span>'}</div>
        ${safeTopUp ? `<a href="${esc(safeTopUp)}" target="_blank" rel="noopener" style="display:inline-block;margin-top:3px;font-size:11px;color:var(--primary);text-decoration:none;">💳 前往充值 ↗</a>` : ''}
      </div>
      <div style="padding:9px 11px;border-radius:10px;background:${covers === false ? 'rgba(239,68,68,0.12)' : covers === true ? 'rgba(34,197,94,0.10)' : 'var(--surface-2,rgba(128,128,128,0.10))'};">
        <div style="font-size:11px;color:var(--muted);">🧾 本次预估消耗</div>
        <div style="font-size:15px;font-weight:750;color:${covers === false ? 'var(--red,#dc2626)' : 'var(--text)'};margin-top:2px;">${q ? `${esc(q.estimatedCost.toLocaleString())} <span style="font-size:11px;font-weight:500;color:var(--muted);">${esc(unit)}</span>` : '<span style="font-size:12px;color:var(--muted);">点下方核价</span>'}</div>
        ${postBalance !== null ? `<div style="font-size:10.5px;color:${covers === false ? 'var(--red,#dc2626)' : 'var(--green,#16a34a)'};margin-top:1px;">${covers === false ? '⚠️ 余额不足' : `✅ 扣费后约剩 ${esc(postBalance.toLocaleString())}`}</div>` : ''}
      </div>
    </div>
  `;
}

export function renderHttpPluginEditorCardHtml(plugin, brainCreds = [], isNew = false) {
  const p = plugin || {
    id: '',
    enabled: true,
    name: '',
    shortLabel: '',
    pluginUrl: '',
    hasAuthToken: false,
    authTokenPreview: '',
    hasInboundToken: false,
    inboundTokenPreview: '',
    brainTarget: 'none',
    scope: {
      allowReverseDispatch: false,
      allowedWorkspaces: [],
      defaultHostId: '',
      defaultAgentId: '',
      autoMatchWorkspace: '',
    },
  };
  const curBrain = p.brainTarget || 'none';
  const wsText = Array.isArray(p.scope?.allowedWorkspaces) ? p.scope.allowedWorkspaces.join(', ') : '';
  const allowReverse = Boolean(p.scope?.allowReverseDispatch);

  return `
    <div class="ios-card" style="margin-top:10px;">
      <div class="settings-item" style="flex-direction:column;align-items:stretch;gap:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="settings-item-title">${isNew ? '➕ 新增外部插件' : `✏️ 编辑插件 · ${esc(p.id)}`}</div>
          <button type="button" class="pill-action-btn" onclick="copilotCancelEditPlugin()">取消</button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div class="settings-item-title" style="font-size:13px;">启用该插件</div>
            <div class="settings-item-desc">关闭后零请求、零界面占位</div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;font-weight:600;white-space:nowrap;">
            <input type="checkbox" id="copilotEditEnabled" ${p.enabled ? 'checked' : ''} style="width:18px;height:18px;" />
            <span>${p.enabled ? '已开启' : '已关闭'}</span>
          </label>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <div style="flex:1;min-width:130px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">插件 ID（小写字母/数字/连字符）</label>
            <input id="copilotEditId" type="text" class="copilot-goal-input" value="${esc(p.id)}" placeholder="例如 default 或 my-plugin" ${isNew ? '' : 'readonly style="opacity:0.7;"'} />
          </div>
          <div style="flex:1;min-width:130px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">显示名称（可选）</label>
            <input id="copilotEditName" type="text" class="copilot-goal-input" value="${esc(p.name)}" placeholder="例如 复核助手" />
          </div>
          <div style="flex:0 0 120px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">按钮短标签</label>
            <input id="copilotEditShortLabel" type="text" class="copilot-goal-input" value="${esc(p.shortLabel)}" placeholder="🎯 副驾" />
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">插件服务地址（由 Hub 服务端访问，如 http://127.0.0.1:8789 或 https://...）</label>
          <input id="copilotEditUrl" type="text" class="copilot-goal-input" value="${esc(p.pluginUrl)}" placeholder="http://127.0.0.1:8789" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">出向访问密钥（PocketAgents 调插件时携带 · ${p.hasAuthToken ? `已保存 ${esc(p.authTokenPreview)}，留空保持不变` : '远程 HTTPS 服务建议填写'}）</label>
          <input id="copilotEditAuthToken" type="password" class="copilot-goal-input" value="" placeholder="${p.hasAuthToken ? '留空保持已保存密钥' : '可选 Bearer Token'}" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">工作区白名单（逗号分隔，留空表示全部项目；填项目名可将该插件隔离到指定工作区）</label>
          <input id="copilotEditWorkspaces" type="text" class="copilot-goal-input" value="${esc(wsText)}" placeholder="留空表示全部工作区，或填项目名（逗号分隔）" />
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:10px;background:rgba(99,102,241,0.06);">
          <div style="padding-right:10px;">
            <div class="settings-item-title" style="font-size:13px;">允许外部插件反向投递消息（v1.1）</div>
            <div class="settings-item-desc">仅允许发普通消息（prompt / steer），严禁审批、文件读写或修改设置，且受工作区白名单限制</div>
          </div>
          <input type="checkbox" id="copilotEditAllowReverse" ${allowReverse ? 'checked' : ''} style="width:18px;height:18px;flex-shrink:0;" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">反向通道专属密钥（外部插件调 PocketAgents 时携带 · ${p.hasInboundToken ? `已配置 ${esc(p.inboundTokenPreview)}` : '开启反向通道保存时自动生成'}）</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input id="copilotEditInboundToken" type="password" class="copilot-goal-input" style="flex:1;min-width:160px;" value="" placeholder="${p.hasInboundToken ? '留空保持不变，或输入 ≥12 位自定义密钥' : '留空将自动生成安全随机密钥'}" />
            ${!isNew ? `<button type="button" class="pill-action-btn" onclick="copilotRotatePluginToken('${escJsStr(p.id)}')">🔄 重新生成密钥</button>` : ''}
          </div>
        </div>
        <details style="font-size:12px;color:var(--muted);">
          <summary style="cursor:pointer;user-select:none;">高级选项（默认绑定会话 / 复用本机模型池）</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input id="copilotEditDefaultHost" type="text" class="copilot-goal-input" style="flex:1;min-width:120px;" value="${esc(p.scope?.defaultHostId || '')}" placeholder="默认主机 ID（可选）" />
              <input id="copilotEditDefaultAgent" type="text" class="copilot-goal-input" style="flex:1;min-width:120px;" value="${esc(p.scope?.defaultAgentId || '')}" placeholder="默认会话 ID（可选）" />
            </div>
            <input id="copilotEditAutoWorkspace" type="text" class="copilot-goal-input" value="${esc(p.scope?.autoMatchWorkspace || '')}" placeholder="自动兜底匹配工作区关键词（可选）" />
            <select id="copilotEditBrainTarget" class="copilot-goal-input">
              <option value="none"${curBrain === 'none' ? ' selected' : ''}>模型由插件自行管理（推荐 · 不透传密钥）</option>
              ${brainCreds.map(c => `<option value="cred:${esc(c.id)}"${curBrain === `cred:${c.id}` ? ' selected' : ''}>仅本机透传：${esc(c.label)}${c.defaultModel ? ` (${esc(c.defaultModel)})` : ''}</option>`).join('')}
            </select>
          </div>
        </details>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="pill-action-btn primary" onclick="copilotSubmitPluginEditor(${isNew ? 'true' : 'false'})">保存并连接</button>
          <button type="button" class="pill-action-btn" onclick="copilotTestEditorUrl('${escJsStr(p.id)}')">测试连通性</button>
        </div>
      </div>
    </div>
  `;
}

export function createPocketAgentsPluginStudio(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    getLangPref = () => 'zh',
    findSessionGlobal = () => null,
    dispatchHostCommand = async () => ({ ok: false }),
    waitForHostCommandResult = async () => ({ ok: false }),
    sendPromptToSession = async () => false,
    compressImageFile = null,
    scheduleFallbackStateSync = () => {},
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    renderAll = () => {},
    showToast = () => {},
    onUpdateStatusChange = () => {},
    getExternalPluginInfo = () => null,
    refreshExternalPluginPanel = null,
    executeExternalPluginAction = null,
    getSessionToolboxItems = () => [],
    deactivateSessionPlugin = null,
    unmuteSessionPlugin = null,
    openPluginManagement = () => {},
    openTriggerPlugin = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
  } = deps;

  let activeGithubInstallState = null;
  let activeStudioState = null;
  let activeToolboxState = null;
  let lastInstallRenderSig = '';
  let lastStudioRenderSig = '';
  let lastToolboxRenderSig = '';
  let deferredStudioRender = false;
  const busyPluginKeys = new Set();

  function isUserInteractingInside(containerEl) {
    if (!containerEl) return false;
    if (typeof containerEl.querySelectorAll === 'function') {
      const videos = containerEl.querySelectorAll('video');
      for (const v of videos) {
        if (v && !v.paused && !v.ended) return true;
      }
    }
    if (!documentRef) return false;
    const active = documentRef.activeElement;
    if (!active) return false;
    const tag = String(active.tagName || '').toUpperCase();
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
    return typeof containerEl.contains === 'function' ? containerEl.contains(active) : false;
  }

  function pickDefaultHost(preferredHostId = '') {
    const hosts = getHubState().hosts || [];
    const cleanId = String(preferredHostId || '').trim();
    if (cleanId) {
      const exact = hosts.find(h => h.hostId === cleanId);
      if (exact) return exact;
    }
    return hosts.find(h => isHostLiveOnline(h)) || hosts[0] || null;
  }

  // ==================== A. Zero-Trust GitHub Plugin Installer & Updater ====================

  function computeInstallRenderSig(st, host, hostOnline) {
    return `${st.hostId}:${hostOnline ? 1 : 0}:${st.step}:${st.loadingPreview ? 1 : 0}:${st.installing ? 1 : 0}:${st.overwrite ? 1 : 0}:${st.startDisabled ? 1 : 0}:${st.preview?.previewToken || ''}:${st.installResult?.commitSha || ''}:${st.error || ''}:${host?.hostName || ''}`;
  }

  function renderGitHubPluginInstallSheetBody() {
    const bodyEl = documentRef?.getElementById('githubPluginInstallBody');
    const titleEl = documentRef?.getElementById('githubPluginInstallTitle');
    if (!bodyEl || !activeGithubInstallState) return;
    const st = activeGithubInstallState;
    const hosts = getHubState().hosts || [];
    // P1-7: NEVER silently switch target host during review/done steps if the original Mac temporarily blips offline!
    const exactHost = hosts.find(h => h.hostId === st.hostId) || null;
    const host = exactHost || (st.step === 'input' ? pickDefaultHost(st.hostId) : null);
    if (st.step === 'input' && host && host.hostId !== st.hostId) {
      st.hostId = host.hostId;
      st.hostName = host.hostName || host.hostId;
    }
    const hostName = host?.hostName || st.hostName || st.hostId || '电脑端';
    const hostOnline = Boolean(host && isHostLiveOnline(host));
    lastInstallRenderSig = computeInstallRenderSig(st, host, hostOnline);

    if (titleEl) {
      titleEl.textContent = st.isUpdateFlow ? `⬆️ 升级插件到 ${hostName}` : `🛡️ 安装插件到 ${hostName}`;
      applyLangSafe(titleEl, getLangPref());
    }

    if (st.step === 'done' && st.installResult) {
      const r = st.installResult;
      const companionHtml = r.companionInstalled && r.companionDir
        ? `<div class="plugin-detail-notice" style="margin-top:8px;">🧩 已自动同步安装伴生电脑技能/MCP 组件（<code>${esc(r.companionDir)}</code>）${r.hostComponentsCount > 0 ? ` 及 ${r.hostComponentsCount} 个辅助文件/组件` : ''}。</div>`
        : r.hostComponentsCount > 0
          ? `<div class="plugin-detail-notice" style="margin-top:8px;">🧰 已同步安装 ${r.hostComponentsCount} 个电脑端辅助文件/组件，电脑端无需额外手动配置。</div>`
          : '';
      const oauthHintHtml = r.hasRemoteMcp
        ? `<div class="plugin-detail-notice" style="margin-top:8px;">🔐 <strong>首次授权提示</strong>：如果该插件包含 OAuth 远程 MCP，且电脑尚未登录过一次，请回到电脑完成一次浏览器登录授权；已登录过的电脑无需重复操作。</div>`
        : '';
      const prereqDoneHtml = renderPrerequisiteChecksHtml(r.prerequisiteChecks, {
        hostId: st.hostId,
        pluginId: r.pluginId,
        hostOnline,
        mode: 'done',
      });
      const disabledHintHtml = r.startDisabled
        ? `<div class="plugin-detail-notice" style="margin-top:8px;">⏸ 插件当前处于<strong>停用状态</strong>，随时可点击下方按钮启用。</div>`
        : '';
      const otherMissingHosts = st.repoUrl
        ? hosts.filter(h => h && h.hostId && h.hostId !== st.hostId && !(h.bridgeState?.pocketagentsPlugins || []).some(p => p && p.id === r.pluginId))
        : [];
      const syncOtherHtml = otherMissingHosts.length > 0
        ? `<div style="margin-top:10px;padding:9px 10px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));">
             <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">💻 顺手同步到其他未安装电脑（自动带入地址直达预检）：</div>
             <div style="display:flex;gap:6px;flex-wrap:wrap;">
               ${otherMissingHosts.map(h => (isHostLiveOnline(h)
                 ? `<button type="button" class="pill-action-btn primary" onclick="openGitHubPluginInstallSheet('${escJsStr(h.hostId)}','${escJsStr(st.repoUrl)}','${escJsStr(st.branch || '')}',true,false)">⚡ 同步到 ${esc(h.hostName || h.hostId)}</button>`
                 : `<button type="button" class="pill-action-btn" disabled style="opacity:0.5;">⚪ ${esc(h.hostName || h.hostId)}（离线）</button>`)).join('')}
             </div>
           </div>`
        : '';
      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div style="font-size:15px;font-weight:750;color:var(--green,#16a34a);">✅ PocketAgents 插件已安全${st.isUpdateFlow ? '升级' : '安装'}</div>
          <div style="font-size:13px;color:var(--text);margin-top:6px;line-height:1.55;">
            已完成 <strong>${esc(r.displayName || r.pluginId)}</strong>（<code>${esc(r.pluginId)}</code> · 锁定提交 <code>${esc(r.shortSha || '')}</code>）到 <strong>${esc(hostName)}</strong>。
          </div>
          ${companionHtml}
          ${disabledHintHtml}
          ${oauthHintHtml}
          ${prereqDoneHtml}
          ${syncOtherHtml}
          <div class="plugin-detail-actions" style="margin-top:12px;">
            ${r.startDisabled && hostOnline ? `
              <button type="button" class="pill-action-btn primary" onclick="togglePocketAgentsPluginRemote('${escJsStr(st.hostId)}', '${escJsStr(r.pluginId)}', true); closeSheet('githubPluginInstallSheet');">▶️ 立即启用插件</button>
            ` : ''}
            <button type="button" class="pill-action-btn" onclick="closeSheet('githubPluginInstallSheet')">完成</button>
          </div>
        </div>
      `;
      applyLangSafe(bodyEl, getLangPref());
      return;
    }

    if (st.step === 'review' && st.preview) {
      const p = st.preview;
      const isL2 = p.riskLevel === 'L2';
      const hostComponents = p.components?.hostComponents || [];
      const stdioList = p.components?.stdioMcpServers || [];
      const remoteList = p.components?.remoteMcpServers || [];
      const hookList = p.components?.hookCommands || [];
      const skills = p.components?.skills || [];
      const companion = p.components?.companionAntigravityPlugin || null;
      const codeMatched = !isL2 || String(st.confirmCodeInput || '').trim().toUpperCase() === String(p.confirmCode || '').trim().toUpperCase();
      const overwriteReady = !p.alreadyInstalled || Boolean(st.overwrite);
      const canInstall = hostOnline && !st.installing && codeMatched && overwriteReady;

      const riskBoxStyle = isL2
        ? 'background:rgba(239,68,68,0.10);border:1px solid rgba(239,68,68,0.45);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;'
        : 'background:rgba(34,197,94,0.10);border:1px solid rgba(34,197,94,0.35);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;';

      // P2: Clear, accurate hostComponents wording (AI-invoked helper files, never auto-run by phone)
      const hostCompHtml = hostComponents.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--amber,#d97706);">🧰 供电脑端 AI 技能按需调用的辅助文件/组件 (${hostComponents.length})</div>
             ${hostComponents.map(hc => `<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${esc(hc.name)}</strong> (<code>${esc(hc.entry)}</code>)${hc.purpose ? `<div style="color:var(--muted);margin-top:2px;">${esc(hc.purpose)}</div>` : ''}</div>`).join('')}
           </div>`
        : '';
      const stdioHtml = stdioList.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">⚠️ 本机命令行 MCP（将在电脑本机运行以下进程）</div>
             ${stdioList.map(s => `<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${esc(s.name)}</strong>: <code>${esc(s.commandPreview)}</code></div>`).join('')}
           </div>`
        : '';
      const hooksHtml = hookList.length > 0
        ? `<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">🪝 生命周期钩子（hooks）</div>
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
      const featuresPills = [
        p.components?.hasStudioPanel ? '🎛️ 手机可视化交互面板' : '',
        companion?.dir ? `🧩 伴生组件 (${companion.dir})` : '',
        (p.components?.toolSubscriptions || []).length > 0 ? `📡 订阅 ${p.components.toolSubscriptions.length} 项工具结果` : '',
      ].filter(Boolean);
      const prereqPreviewHtml = renderPrerequisiteChecksHtml(p.prerequisiteChecks, {
        hostId: st.hostId,
        pluginId: p.pluginId,
        hostOnline,
        mode: 'preview',
      });
      const l2ChallengeHtml = isL2
        ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid rgba(239,68,68,0.45);background:rgba(239,68,68,0.06);">
             <div style="font-size:12.5px;font-weight:700;color:var(--red,#dc2626);">🔐 高风险二次确认（L2 护栏）</div>
             <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">请核对上方本机组件与提交哈希 <code>${esc(p.repo?.shortSha || '')}</code>，确认信任后输入确认码 <strong style="letter-spacing:2px;font-size:14px;color:var(--text);">${esc(p.confirmCode)}</strong>：</div>
             <input type="text" maxlength="8" autocomplete="off" spellcheck="false" value="${esc(st.confirmCodeInput || '')}" placeholder="输入 4 位确认码 ${esc(p.confirmCode)}" oninput="onGitHubPluginInstallFieldChange('confirmCodeInput', this.value)" style="margin-top:8px;width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:14px;font-weight:700;letter-spacing:2px;text-transform:uppercase;" />
           </div>`
        : '';

      bodyEl.innerHTML = `
        <div class="plugin-detail-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:750;color:var(--text);">${esc(p.manifest?.icon || '🧩')} ${esc(p.manifest?.name || p.pluginId)} ${p.manifest?.version ? `<span style="font-size:11.5px;color:var(--muted);">v${esc(p.manifest.version)}</span>` : ''}</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">📦 ${esc(p.repo?.slug || '')} · 锁定提交 <code>${esc(p.repo?.shortSha || '')}</code> · ${p.treeStats?.fileCount || 0} 文件 (${formatPluginBytes(p.treeStats?.totalBytes || 0)})</div>
            </div>
            <span class="settings-mini-tag ${isL2 ? 'tone-red' : 'tone-green'}">${isL2 ? 'L2 含本机组件' : 'L1 低风险'}</span>
          </div>

          ${!hostOnline ? `<div style="margin-top:8px;color:var(--red,#dc2626);font-size:12.5px;">⚪ 原预检电脑 <strong>${esc(hostName)}</strong> 当前离线，请等待该电脑重新上线后再确认安装。</div>` : ''}
          ${featuresPills.length > 0 ? `<div class="plugin-detail-pills" style="margin-top:8px;">${featuresPills.map(f => `<span class="plugin-detail-pill">${esc(f)}</span>`).join('')}</div>` : ''}

          <div style="${riskBoxStyle}margin-top:10px;">
            <div style="font-weight:700;">${isL2 ? '⚠️ 检测到本机可执行组件（安装过程绝不自动运行 npm/setup 脚本）' : '🛡️ 静态预检通过：无本机可执行命令、无钩子、无符号链接'}</div>
            ${(p.riskReasons || []).length > 0 ? `<ul style="margin:6px 0 0 16px;padding:0;">${p.riskReasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
            ${p.validation?.checked ? `<div style="margin-top:6px;font-size:11.5px;color:var(--muted);">✅ 伴生插件已通过官方 <code>agy plugin validate</code> 校验</div>` : ''}
          </div>

          ${hostCompHtml}
          ${stdioHtml}
          ${hooksHtml}
          ${remoteHtml}
          ${skillsHtml}
          ${prereqPreviewHtml}

          ${p.repoSlugChanged ? `
            <div style="margin-top:10px;padding:9px 11px;border-radius:10px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);font-size:12px;color:var(--text);line-height:1.5;">
              <div style="font-weight:700;color:var(--amber,#d97706);">⚠️ 来源仓库已变更，请谨慎核对！</div>
              <div>已安装插件 <code>${esc(p.pluginId)}</code> 原来源为 <code>${esc(p.existingRepoSlug || '')}</code>，当前来自不同仓库 <code>${esc(p.repo?.slug || '')}</code>。</div>
            </div>
          ` : ''}

          ${p.alreadyInstalled ? `
            <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--amber,#d97706);cursor:pointer;">
              <input type="checkbox" ${st.overwrite ? 'checked' : ''} onchange="onGitHubPluginInstallFieldChange('overwrite', this.checked)" />
              <span>覆盖升级电脑上已安装的插件（<code>${esc(p.pluginId)}</code>${p.existingInstalledSha ? ` · 当前 ${esc(p.existingInstalledSha.slice(0, 7))}` : ''}）</span>
            </label>
          ` : ''}

          <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;">
            <input type="checkbox" ${st.startDisabled ? 'checked' : ''} onchange="onGitHubPluginInstallFieldChange('startDisabled', this.checked)" />
            <span>安装后先保持停用（可审查后再一键启用）</span>
          </label>

          ${l2ChallengeHtml}

          ${st.error ? `<div style="margin-top:10px;color:var(--red,#dc2626);font-size:12.5px;">❌ ${esc(st.error)}</div>` : ''}

          <div class="plugin-detail-actions" style="margin-top:14px;">
            <button type="button" class="pill-action-btn" ${st.installing ? 'disabled' : ''} onclick="resetGitHubPluginPreview()">← 返回修改</button>
            <button type="button" class="pill-action-btn primary" ${canInstall ? '' : 'disabled style="opacity:0.5;"'} onclick="confirmGitHubPluginInstall()">
              ${st.installing ? '⏳ 校验哈希并同步安装中…' : (st.isUpdateFlow ? '✅ 确认安全升级' : '✅ 确认安全安装')}
            </button>
          </div>
        </div>
      `;
      applyLangSafe(bodyEl, getLangPref());
      return;
    }

    // Step 1: Host picker + GitHub URL
    const canPreview = hostOnline && !st.loadingPreview && Boolean(String(st.repoUrl || '').trim());
    const hostPickerHtml = hosts.length > 1
      ? `<div style="font-size:12px;font-weight:650;color:var(--text);margin-bottom:5px;">目标电脑</div>
         <select onchange="onGitHubPluginInstallFieldChange('hostId', this.value)" style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;margin-bottom:10px;">
           ${hosts.map(h => `<option value="${esc(h.hostId)}" ${h.hostId === st.hostId ? 'selected' : ''}>${esc(h.hostName || h.hostId)} ${isHostLiveOnline(h) ? '🟢 在线' : '⚪ 离线'}</option>`).join('')}
         </select>`
      : '';

    bodyEl.innerHTML = `
      <div class="plugin-detail-card">
        <div class="plugin-detail-notice" style="margin-bottom:10px;">
          🛡️ <strong>两步零信任安装</strong>：填写标准 <code>https://github.com/owner/repo</code> 地址。电脑端先在隔离临时目录静默审查（禁 Git Hook、禁符号链接、不执行任何脚本），展示手机交互面板与全部电脑端组件，确认后再锁定提交哈希同步安装。
        </div>
        ${hostPickerHtml}
        ${!hostOnline ? `<div style="margin-bottom:10px;color:var(--red,#dc2626);font-size:12.5px;">⚪ 电脑 <strong>${esc(hostName)}</strong> 当前离线，仅在线电脑支持远程安全安装插件。</div>` : ''}
        <div style="font-size:12px;font-weight:650;color:var(--text);margin-bottom:5px;">GitHub 插件仓库地址</div>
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
    applyLangSafe(bodyEl, getLangPref());
  }

  function openGitHubPluginInstallSheet(hostId = '', presetRepoUrl = '', presetBranch = '', autoPreview = false, isUpdateFlowArg = null) {
    const host = pickDefaultHost(hostId);
    const cleanUrl = String(presetRepoUrl || '').trim();
    const cleanBranch = String(presetBranch || '').trim();
    const isUpdateFlow = typeof isUpdateFlowArg === 'boolean' ? isUpdateFlowArg : Boolean(cleanUrl && autoPreview);
    activeGithubInstallState = {
      hostId: host?.hostId || String(hostId || '').trim(),
      hostName: host?.hostName || String(hostId || '').trim(),
      isUpdateFlow,
      step: 'input',
      repoUrl: cleanUrl,
      branch: cleanBranch,
      loadingPreview: false,
      installing: false,
      preview: null,
      confirmCodeInput: '',
      overwrite: isUpdateFlow,
      startDisabled: false,
      installResult: null,
      error: '',
    };
    lastInstallRenderSig = '';
    renderGitHubPluginInstallSheetBody();
    openSheet('githubPluginInstallSheet');
    if (autoPreview && cleanUrl && host && isHostLiveOnline(host)) {
      void submitGitHubPluginPreview();
    }
  }

  function onGitHubPluginInstallFieldChange(field, value) {
    if (!activeGithubInstallState) return;
    if (field === 'hostId') {
      const host = pickDefaultHost(value);
      activeGithubInstallState.hostId = host?.hostId || String(value || '');
      activeGithubInstallState.hostName = host?.hostName || activeGithubInstallState.hostId;
      activeGithubInstallState.error = '';
      renderGitHubPluginInstallSheetBody();
      return;
    }
    if (field === 'repoUrl' || field === 'branch' || field === 'confirmCodeInput') {
      activeGithubInstallState[field] = String(value ?? '');
      activeGithubInstallState.error = '';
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

  function formatHostPluginCommandError(rawErr, fallback) {
    const msg = String(rawErr || '').trim();
    if (/未知指令类型.*(preview_github_plugin|install_github_plugin|check_plugin_update|toggle_pa_plugin|uninstall_pa_plugin)/i.test(msg)) {
      return '该电脑的 PocketAgents 客户端版本偏旧，请先在「设置 → 已接入电脑」升级该电脑端后再重试';
    }
    return msg || fallback;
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
        st.error = formatHostPluginCommandError(queued?.error, '下发安全预检指令失败');
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 35000);
      if (!res?.ok) {
        st.error = formatHostPluginCommandError(res?.error, '安全预检未通过');
        return;
      }
      st.preview = res;
      st.step = 'review';
      st.confirmCodeInput = '';
      st.overwrite = Boolean(st.isUpdateFlow && res.alreadyInstalled);
      st.startDisabled = !st.isUpdateFlow && res.riskLevel === 'L2';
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
      onUpdateStatusChange(st.hostId, res.pluginId, null);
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

  async function checkPocketAgentsPluginUpdate(hostId, pluginId) {
    const cleanHost = String(hostId || '').trim();
    const cleanId = String(pluginId || '').trim();
    if (!cleanHost || !cleanId) return;
    const key = `upd:${cleanHost}:${cleanId}`;
    if (busyPluginKeys.has(key)) return;
    busyPluginKeys.add(key);
    onUpdateStatusChange(cleanHost, cleanId, { checking: true });
    try {
      const queued = await dispatchHostCommand(cleanHost, {
        type: 'check_plugin_update',
        pluginId: cleanId,
      });
      if (!queued?.ok || !queued?.command?.id) {
        onUpdateStatusChange(cleanHost, cleanId, { checking: false, error: queued?.error || '下发检查更新失败' });
        showToast('❌ 检查更新失败：' + (queued?.error || '电脑未响应'));
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 25000);
      if (!res?.ok) {
        onUpdateStatusChange(cleanHost, cleanId, { checking: false, error: res?.error || '检查更新失败' });
        showToast('❌ ' + (res?.error || '检查更新失败'));
        return;
      }
      const hasUpdate = Boolean(res.hasUpdate ?? res.updateAvailable);
      onUpdateStatusChange(cleanHost, cleanId, {
        checking: false,
        checkedAt: Date.now(),
        hasUpdate,
        remoteShortSha: res.remoteShortSha || '',
        installedShortSha: res.installedShortSha || '',
        repoUrl: res.repoUrl || '',
        branch: res.branch || '',
      });
      showToast(res.message || (hasUpdate ? `🆕 发现新版本 ${res.remoteShortSha}` : '✅ 已是最新版本'));
    } catch (err) {
      onUpdateStatusChange(cleanHost, cleanId, { checking: false, error: err?.message || '检查更新异常' });
      showToast('❌ 检查更新失败：' + (err?.message || err));
    } finally {
      busyPluginKeys.delete(key);
      renderAll();
    }
  }

  async function togglePocketAgentsPluginRemote(hostId, pluginId, enabled) {
    const cleanHost = String(hostId || '').trim();
    const cleanId = String(pluginId || '').trim();
    if (!cleanHost || !cleanId) return;
    const key = `tog:${cleanHost}:${cleanId}`;
    if (busyPluginKeys.has(key)) return;
    busyPluginKeys.add(key);
    try {
      const queued = await dispatchHostCommand(cleanHost, {
        type: 'toggle_pa_plugin',
        pluginId: cleanId,
        enabled: Boolean(enabled),
      });
      if (!queued?.ok || !queued?.command?.id) {
        showToast('❌ 切换失败：' + (queued?.error || '电脑未响应'));
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 15000);
      if (!res?.ok) {
        showToast('❌ ' + (res?.error || '操作失败'));
        return;
      }
      showToast(res.message || (enabled ? '✅ 插件已启用' : '⏸ 插件已停用'));
      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 900);
    } catch (err) {
      showToast('❌ 切换失败：' + (err?.message || err));
    } finally {
      busyPluginKeys.delete(key);
      renderAll();
    }
  }

  async function uninstallPocketAgentsPluginRemote(hostId, pluginId, displayName = '') {
    const cleanHost = String(hostId || '').trim();
    const cleanId = String(pluginId || '').trim();
    if (!cleanHost || !cleanId) return;
    if (typeof confirm === 'function') {
      const ok = confirm(`确定彻底卸载插件「${displayName || cleanId}」吗？\n将同步移除电脑端插件包及由本插件安装的伴生组件，不影响其他插件与你已登录的账号凭证。`);
      if (!ok) return;
    }
    const key = `rm:${cleanHost}:${cleanId}`;
    if (busyPluginKeys.has(key)) return;
    busyPluginKeys.add(key);
    try {
      const queued = await dispatchHostCommand(cleanHost, {
        type: 'uninstall_pa_plugin',
        pluginId: cleanId,
      });
      if (!queued?.ok || !queued?.command?.id) {
        showToast('❌ 卸载失败：' + (queued?.error || '电脑未响应'));
        return;
      }
      const res = await waitForHostCommandResult(queued.command.id, 15000);
      if (!res?.ok) {
        showToast('❌ ' + (res?.error || '卸载失败'));
        return;
      }
      onUpdateStatusChange(cleanHost, cleanId, null);
      showToast(res.message || `🗑️ 已卸载插件 ${displayName || cleanId}`);
      void fetchState({ silent: true, forceFresh: true });
      setTimeout(() => { void fetchState({ silent: true, forceFresh: true }); }, 900);
    } catch (err) {
      showToast('❌ 卸载失败：' + (err?.message || err));
    } finally {
      busyPluginKeys.delete(key);
      renderAll();
    }
  }

  // ==================== B. Declarative Interactive Plugin Studio Drawer ====================

  function resolveSessionOnHost(targetHostId, targetSessionId) {
    const sid = String(targetSessionId || getActiveSessionId() || '').trim();
    if (!sid) return null;
    const cleanHost = String(targetHostId || '').trim();
    const found = findSessionGlobal(sid);
    if (found?.session && (!cleanHost || found.session.hostId === cleanHost)) {
      return found.session;
    }
    if (cleanHost) {
      // Strictly isolate lookup to targetHostId — never fall back to another computer's same-ID session!
      const host = (getHubState().hosts || []).find(h => h.hostId === cleanHost);
      const task = (host?.bridgeState?.tasks || []).find(t => t && t.id === sid);
      return task ? { ...task, hostId: cleanHost } : null;
    }
    return found?.session || null;
  }

  function getActiveStudioContext() {
    if (!activeStudioState) return null;
    const host = (getHubState().hosts || []).find(h => h.hostId === activeStudioState.hostId) || null;
    const plugin = (host?.bridgeState?.pocketagentsPlugins || []).find(p => p && p.id === activeStudioState.pluginId) || null;
    const session = resolveSessionOnHost(activeStudioState.hostId, activeStudioState.sessionId);
    return { host, plugin, session };
  }

  function matchesAllowedWorkspaces(extPlugin, task) {
    const allowed = Array.isArray(extPlugin?.scope?.allowedWorkspaces)
      ? extPlugin.scope.allowedWorkspaces.map(r => String(r || '').trim()).filter(Boolean)
      : [];
    if (allowed.length === 0) return true;
    const proj = String(task?.project || '').trim().toLowerCase();
    const cwd = String(task?.cwd || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return allowed.some(rawRule => {
      const rule = rawRule.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      if (!rule || rule === '*') return false;
      if (rule.startsWith('/') || rule.includes('/')) {
        return cwd === rule || cwd.startsWith(`${rule}/`) || cwd.endsWith(`/${rule}`);
      }
      if (proj && proj === rule) return true;
      if (cwd && (cwd === rule || cwd.endsWith(`/${rule}`) || cwd.includes(`/${rule}/`))) return true;
      return false;
    });
  }

  function resolveOwnExternalPlugin(plugin) {
    const extId = plugin?.studioPanel?.externalPluginId;
    if (!extId || extId !== plugin.id) return null;
    return getExternalPluginInfo(plugin.id);
  }

  function isReachableWebUrl(urlStr = '') {
    const safe = safeExternalHref(urlStr);
    if (!safe) return false;
    try {
      const parsed = new URL(safe);
      const h = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
      if (!isLoopback) return true;
      if (typeof window === 'undefined' || !window.location?.hostname) return true;
      const pageHost = String(window.location.hostname).replace(/^\[|\]$/g, '').toLowerCase();
      return pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1';
    } catch {
      return false;
    }
  }

  function listSelectableSessions(extPlugin = null) {
    const hosts = getHubState().hosts || [];
    const items = [];
    for (const h of hosts) {
      if (!h || !h.hostId) continue;
      const online = Boolean(isHostLiveOnline(h));
      const hostName = String(h.hostName || h.hostId);
      const tasks = Array.isArray(h?.bridgeState?.tasks) ? h.bridgeState.tasks : [];
      for (const t of tasks) {
        if (!t || !t.id) continue;
        if (extPlugin && !matchesAllowedWorkspaces(extPlugin, t)) continue;
        const title = String(t.title || t.project || t.id).slice(0, 60);
        items.push({
          value: `${h.hostId}::${t.id}`,
          label: `${online ? '🟢' : '⚪'} ${hostName} · ${title}`,
          plainLabel: `${hostName} / ${title}`,
          online,
          pinned: Boolean(t.pinned),
          updatedAt: Number(t.updatedAt || t.lastActivity || 0),
          meta: {
            hostId: h.hostId,
            hostName,
            agentId: t.id,
            sessionTitle: title,
            project: String(t.project || ''),
            harness: String(t.harness || ''),
          },
        });
      }
    }
    items.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    return items;
  }

  function normSessionProject(obj) {
    const p = String(obj?.project || '').trim().toLowerCase();
    if (p) return p;
    const c = String(obj?.cwd || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    return c ? (c.split('/').pop() || '').toLowerCase() : '';
  }

  function pickDefaultSessionSelections(mode, existingValues = {}, sessions = [], latestArgs = null, currentSession = null) {
    const next = { ...existingValues };
    const usedHostIds = new Set();
    const usedValues = new Set();
    const validSet = new Set(sessions.map(s => s.value));
    const currentVal = currentSession?.hostId && currentSession?.id
      ? `${currentSession.hostId}::${currentSession.id}`
      : '';
    const currentProj = normSessionProject(currentSession);
    for (const f of mode?.fields || []) {
      if (f.type !== 'session_select') continue;
      const cur = String(next[f.key] || '');
      if (cur && validSet.has(cur)) {
        const hit = sessions.find(s => s.value === cur);
        if (hit) usedHostIds.add(hit.meta.hostId);
        usedValues.add(cur);
      }
    }
    let selectIdx = 0;
    for (const f of mode?.fields || []) {
      if (f.type !== 'session_select') continue;
      const curIdx = selectIdx++;
      const cur = String(next[f.key] || '');
      if (cur && validSet.has(cur)) continue;
      const fromArgs = latestArgs && latestArgs[f.key] !== undefined ? String(latestArgs[f.key]) : '';
      if (fromArgs && validSet.has(fromArgs)) {
        next[f.key] = fromArgs;
        const hit = sessions.find(s => s.value === fromArgs);
        if (hit) usedHostIds.add(hit.meta.hostId);
        usedValues.add(fromArgs);
        continue;
      }
      const sameProj = s => Boolean(currentProj) && normSessionProject(s.meta) === currentProj;
      const pick = curIdx === 0
        ? (
          (currentVal && validSet.has(currentVal) && !usedValues.has(currentVal)
            ? sessions.find(s => s.value === currentVal)
            : null)
          || sessions.find(s => s.online && !usedValues.has(s.value) && sameProj(s))
          || sessions.find(s => s.online && !usedHostIds.has(s.meta.hostId))
          || sessions.find(s => s.online && !usedValues.has(s.value))
          || sessions.find(s => !usedValues.has(s.value))
          || sessions[0]
        )
        : (
          sessions.find(s => s.online && !usedHostIds.has(s.meta.hostId) && sameProj(s))
          || sessions.find(s => s.online && !usedValues.has(s.value) && sameProj(s))
          || sessions.find(s => s.online && !usedHostIds.has(s.meta.hostId))
          || sessions.find(s => s.online && !usedValues.has(s.value))
          || sessions.find(s => !usedValues.has(s.value))
          || sessions[0]
        );
      if (pick) {
        next[f.key] = pick.value;
        usedHostIds.add(pick.meta.hostId);
        usedValues.add(pick.value);
      } else {
        next[f.key] = '';
      }
    }
    return next;
  }

  function initModeValues(mode, latestArgs = null, extPlugin = null, currentSession = null) {
    const values = {};
    for (const f of mode?.fields || []) {
      const fromArgs = latestArgs && latestArgs[f.key] !== undefined ? latestArgs[f.key] : undefined;
      if (f.type === 'toggle') {
        values[f.key] = fromArgs !== undefined ? Boolean(fromArgs) : Boolean(f.default);
      } else if (f.type !== 'session_select') {
        values[f.key] = fromArgs !== undefined ? String(fromArgs) : String(f.default ?? '');
      }
    }
    if (mode?.fields?.some(f => f.type === 'session_select')) {
      return pickDefaultSessionSelections(mode, values, listSelectableSessions(extPlugin), latestArgs, currentSession);
    }
    return values;
  }

  function openPluginStudioSheet(hostId, pluginId, sessionId = '') {
    const cleanHost = String(hostId || '').trim();
    const cleanPid = String(pluginId || '').trim();
    const sid = String(sessionId || getActiveSessionId() || '').trim();
    const host = cleanHost
      ? ((getHubState().hosts || []).find(h => h.hostId === cleanHost) || null)
      : pickDefaultHost('');
    const plugin = (host?.bridgeState?.pocketagentsPlugins || []).find(p => p && p.id === cleanPid) || null;
    if (!plugin || !plugin.studioPanel) {
      showToast('未找到该插件的交互面板配置');
      return;
    }
    // P1-7: Disallow opening disabled plugin studio
    if (plugin.enabled === false) {
      showToast('该插件当前已停用，请先在「设置 → 扩展插件」中启用');
      return;
    }
    const session = resolveSessionOnHost(host?.hostId || cleanHost, sid);
    const telemetry = extractStudioTelemetry(plugin, session);
    const modes = Array.isArray(plugin.studioPanel.modes) ? plugin.studioPanel.modes : [];
    const firstMode = modes[0] || null;
    const uploadTargets = Array.isArray(plugin.studioPanel.uploadTargets) ? plugin.studioPanel.uploadTargets : [];

    const sameOpen = activeStudioState
      && activeStudioState.hostId === (host?.hostId || cleanHost)
      && activeStudioState.pluginId === cleanPid
      && activeStudioState.sessionId === sid;
    const activeModeId = sameOpen && modes.some(m => m.id === activeStudioState.modeId)
      ? activeStudioState.modeId
      : (firstMode?.id || '');
    const activeMode = modes.find(m => m.id === activeModeId) || firstMode;

    const preselectedAssets = new Set(sameOpen ? [...activeStudioState.selectedAssetIds] : []);
    if (!sameOpen && Array.isArray(telemetry.latestArgs?.image_ids)) {
      for (const id of telemetry.latestArgs.image_ids) preselectedAssets.add(String(id));
    }
    if (!sameOpen && Array.isArray(telemetry.latestArgs?.video_ids)) {
      for (const id of telemetry.latestArgs.video_ids) preselectedAssets.add(String(id));
    }

    activeStudioState = {
      hostId: host?.hostId || cleanHost,
      pluginId: cleanPid,
      sessionId: sid,
      modeId: activeModeId,
      valuesByMode: sameOpen
        ? { ...activeStudioState.valuesByMode }
        : { [activeModeId]: initModeValues(activeMode, telemetry.latestArgs, resolveOwnExternalPlugin(plugin), session) },
      prompt: sameOpen ? activeStudioState.prompt : String(telemetry.latestArgs?.prompt || ''),
      selectedAssetIds: preselectedAssets,
      uploadTargetId: uploadTargets[0]?.id || '',
      uploadFolder: uploadTargets[0]?.defaultFolder || '',
      pickingFile: false,
      uploading: false,
      submitting: false,
    };

    lastStudioRenderSig = '';
    deferredStudioRender = false;
    renderPluginStudioSheetBody();
    openSheet('pluginStudioSheet');
  }

  function flushDeferredStudioRenderIfIdle() {
    if (!deferredStudioRender || !activeStudioState) return;
    const studioSheet = documentRef?.getElementById('pluginStudioSheet');
    const bodyEl = documentRef?.getElementById('pluginStudioBody');
    if (!studioSheet?.classList?.contains('open')) return;
    if (isUserInteractingInside(bodyEl) || activeStudioState.pickingFile || activeStudioState.uploading) return;
    renderPluginStudioSheetBody();
  }

  function ensureStudioFocusOutFlushBound() {
    const studioSheet = documentRef?.getElementById('pluginStudioSheet');
    if (!studioSheet || studioSheet.__paDeferredFocusBound || typeof studioSheet.addEventListener !== 'function') return;
    studioSheet.__paDeferredFocusBound = true;
    const scheduleFlush = () => {
      if (!deferredStudioRender) return;
      setTimeout(flushDeferredStudioRenderIfIdle, 60);
    };
    studioSheet.addEventListener('focusout', scheduleFlush);
    studioSheet.addEventListener('pause', scheduleFlush, true);
    studioSheet.addEventListener('ended', scheduleFlush, true);
  }

  function computeStudioRenderSig(ctx, st, hostOnline, telemetry) {
    const prereqSig = (ctx.plugin?.prerequisiteChecks || []).map(c => `${c.id}=${c.ok ? 1 : 0}`).join(',');
    return `${st.hostId}:${hostOnline ? 1 : 0}:${ctx.plugin?.enabled !== false ? 1 : 0}:${st.modeId}:${st.uploading ? 1 : 0}:${st.submitting ? 1 : 0}:${st.uploadTargetId}:${st.selectedAssetIds.size}:${computePaTelemetrySig(ctx.plugin, ctx.session)}:${telemetry.media.length}:${telemetry.assets.length}:${prereqSig}`;
  }

  function renderPluginStudioSheetBody() {
    const bodyEl = documentRef?.getElementById('pluginStudioBody');
    const titleEl = documentRef?.getElementById('pluginStudioTitle');
    if (!bodyEl || !activeStudioState) return;
    ensureStudioFocusOutFlushBound();
    deferredStudioRender = false;
    const ctx = getActiveStudioContext();
    if (!ctx?.plugin || !ctx.plugin.studioPanel || ctx.plugin.enabled === false) {
      bodyEl.innerHTML = `<div class="plugin-detail-card"><div class="plugin-detail-notice">插件已停用或未同步配置。</div></div>`;
      applyLangSafe(bodyEl, getLangPref());
      return;
    }
    const { host, plugin, session } = ctx;
    const panel = plugin.studioPanel;
    const st = activeStudioState;
    const hostOnline = Boolean(host && isHostLiveOnline(host));
    const telemetry = extractStudioTelemetry(plugin, session);
    lastStudioRenderSig = computeStudioRenderSig(ctx, st, hostOnline, telemetry);

    const extPlugin = resolveOwnExternalPlugin(plugin);
    const modes = Array.isArray(panel.modes) ? panel.modes : [];
    const activeMode = modes.find(m => m.id === st.modeId) || modes[0] || null;
    if (activeMode && !st.valuesByMode[activeMode.id]) {
      st.valuesByMode[activeMode.id] = initModeValues(activeMode, telemetry.latestArgs, extPlugin, session);
    }
    const selectableSessions = activeMode?.fields?.some(f => f.type === 'session_select')
      ? listSelectableSessions(extPlugin)
      : [];
    if (activeMode && activeMode.fields?.some(f => f.type === 'session_select')) {
      st.valuesByMode[activeMode.id] = pickDefaultSessionSelections(
        activeMode,
        st.valuesByMode[activeMode.id] || {},
        selectableSessions,
        telemetry.latestArgs,
        session,
      );
    }
    const fieldValues = activeMode ? (st.valuesByMode[activeMode.id] || {}) : {};
    const uploadTargets = panel.supportsAttachmentUpload !== false && Array.isArray(panel.uploadTargets)
      ? panel.uploadTargets
      : [];
    const activeUploadTarget = uploadTargets.find(t => t.id === st.uploadTargetId) || uploadTargets[0] || null;
    const quickActions = Array.isArray(panel.quickActions) ? panel.quickActions : [];
    const galleryActions = Array.isArray(panel.galleryActions) ? panel.galleryActions : [];

    if (titleEl) {
      titleEl.textContent = `${plugin.icon || '🎛️'} ${panel.title || plugin.name}`;
      applyLangSafe(titleEl, getLangPref());
    }

    // 1. Live Balance & Cost Comparison Mount (only when plugin uses billing/balance banner)
    const showBalance = panel.showBalanceBanner !== false;
    const balanceBannerHtml = showBalance
      ? `<div id="pluginStudioBalanceMount" style="margin-bottom:10px;">${renderBalanceBannerInnerHtml(telemetry, panel)}</div>`
      : '';
    const subtitleHtml = panel.subtitle
      ? `<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;">${esc(panel.subtitle)}</div>`
      : '';
    const expectsExternal = Boolean(panel.externalPluginId && panel.externalPluginId === plugin.id);
    const extConnected = Boolean(extPlugin?.enabled && extPlugin.connected !== false);
    const safeExtWebUrl = extConnected && extPlugin?.pluginUrl && isReachableWebUrl(extPlugin.pluginUrl)
      ? safeExternalHref(extPlugin.pluginUrl)
      : '';
    const sessionAllowedForExt = Boolean(session && extPlugin && matchesAllowedWorkspaces(extPlugin, session));
    const canRecallPanel = Boolean(extConnected && sessionAllowedForExt && typeof refreshExternalPluginPanel === 'function');
    const openWebHtml = expectsExternal
      ? (extConnected
        ? `<div data-pa-ext-banner="connected" style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:rgba(16,185,129,0.10);border:1px solid rgba(16,185,129,0.32);">
             <span style="font-size:11.5px;font-weight:650;color:var(--green,#15803d);">🟢 外部服务已连接</span>
             <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
               ${canRecallPanel ? `<button type="button" class="pill-action-btn" style="padding:4px 10px;font-size:11.5px;" onclick="refreshPluginStudioExternalPanel()">📡 召回控制面板</button>` : ''}
               ${safeExtWebUrl && panel.openWebLabel ? `<a href="${esc(safeExtWebUrl)}" target="_blank" rel="noopener noreferrer" class="pill-action-btn" style="padding:4px 10px;font-size:11.5px;text-decoration:none;">${esc(panel.openWebLabel)}</a>` : ''}
             </div>
           </div>`
        : `<div data-pa-ext-banner="disconnected" style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.40);">
             <span style="font-size:11.5px;font-weight:600;color:var(--amber,#b45309);flex:1;min-width:160px;">${!extPlugin ? '⚠️ 未配置外部接力服务（当前仅单机对话模式，不会自动跨电脑切换）' : !extPlugin.enabled ? '⚠️ 外部接力服务已停用（当前仅单机对话模式，不会自动跨电脑切换）' : '🟡 外部接力服务暂未连通（当前仅单机对话模式，不会自动跨电脑切换）'}</span>
             <button type="button" class="pill-action-btn" style="padding:4px 10px;font-size:11.5px;flex-shrink:0;" onclick="openPluginManageFromStudio()">⚙️ 去配置</button>
           </div>`)
      : '';

    const prereqStudioHtml = renderPrerequisiteChecksHtml(plugin.prerequisiteChecks, {
      hostId: host?.hostId || st.hostId,
      pluginId: plugin.id,
      hostOnline,
      mode: 'studio',
    });

    // 2. Mode Tabs
    const modeTabsHtml = modes.length > 1
      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
           ${modes.map(m => `<button type="button" class="pill-action-btn ${m.id === activeMode?.id ? 'primary' : ''}" onclick="onPluginStudioModeChange('${escJsStr(m.id)}')">${esc(m.label)}</button>`).join('')}
         </div>`
      : '';

    // 3. Dynamic Parameter Controls
    const fieldsHtml = activeMode && activeMode.fields.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:9px;margin-bottom:10px;">
           ${activeMode.fields.map(f => {
             const curVal = fieldValues[f.key];
             if (f.type === 'session_select') {
               return `
                 <div>
                   <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${esc(f.label)}</div>
                   <select onchange="onPluginStudioFieldChange('${escJsStr(f.key)}', this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;">
                     ${selectableSessions.length > 0
                       ? selectableSessions.map(s => `<option value="${esc(s.value)}" ${String(curVal ?? '') === s.value ? 'selected' : ''}>${esc(s.label)}</option>`).join('')
                       : '<option value="">（当前无匹配会话）</option>'}
                   </select>
                 </div>
               `;
             }
             if (f.type === 'toggle') {
               const checked = Boolean(curVal);
               return `
                 <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));font-size:12.5px;cursor:pointer;">
                   <span style="font-weight:600;color:var(--text);">${esc(f.label)}</span>
                   <input type="checkbox" ${checked ? 'checked' : ''} onchange="onPluginStudioFieldChange('${escJsStr(f.key)}', this.checked)" style="width:18px;height:18px;" />
                 </label>
               `;
             }
             if (f.type === 'select' && Array.isArray(f.options) && f.options.length > 0) {
               if (f.options.length <= 5) {
                 return `
                   <div>
                     <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${esc(f.label)}</div>
                     <div style="display:flex;flex-wrap:wrap;gap:6px;">
                       ${f.options.map(opt => {
                         const active = String(curVal ?? '') === String(opt.value);
                         return `<button type="button" class="pill-action-btn ${active ? 'primary' : ''}" style="padding:5px 10px;font-size:12px;" onclick="onPluginStudioFieldChange('${escJsStr(f.key)}', '${escJsStr(opt.value)}')">${esc(opt.label)}</button>`;
                       }).join('')}
                     </div>
                   </div>
                 `;
               }
               return `
                 <div>
                   <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${esc(f.label)}</div>
                   <select onchange="onPluginStudioFieldChange('${escJsStr(f.key)}', this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;">
                     ${f.options.map(opt => `<option value="${esc(opt.value)}" ${String(curVal ?? '') === String(opt.value) ? 'selected' : ''}>${esc(opt.label)}</option>`).join('')}
                   </select>
                 </div>
               `;
             }
             return `
               <div>
                 <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${esc(f.label)}</div>
                 <input type="${f.type === 'number' ? 'number' : 'text'}" value="${esc(curVal ?? '')}" oninput="onPluginStudioFieldChange('${escJsStr(f.key)}', this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;" />
               </div>
             `;
           }).join('')}
         </div>`
      : '';

    // 4. Reference Assets (2-column visual thumbnail cards; honest metadata card when upstream omits thumbs)
    const assetsHtml = panel.supportsAssetLibrary !== false && telemetry.assets.length > 0
      ? `<div style="margin-bottom:10px;">
           <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:6px;">🖼️ 本会话已同步素材（点选附加为参考，已选 ${st.selectedAssetIds.size}）</div>
           <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
             ${telemetry.assets.map(a => {
               const picked = st.selectedAssetIds.has(a.id);
               const safeThumb = a.thumb ? safeExternalHref(a.thumb) : '';
               const isVideoAsset = String(a.type || '').toLowerCase() === 'video' || /\.(mp4|mov|webm|m4v)$/i.test(a.name || '');
               const typeLabel = isVideoAsset ? '视频' : String(a.type || '').toLowerCase() === 'image' ? '图片' : '素材';
               const dimText = a.width && a.height ? `${a.width}×${a.height}` : '';
               const subLine = [dimText, a.path ? a.path.split('/').slice(-2).join('/') : ''].filter(Boolean).join(' · ');
               const mediaBox = safeThumb
                 ? `<img src="${esc(safeThumb)}" alt="${esc(a.name)}" loading="lazy" style="width:100%;height:78px;object-fit:cover;display:block;background:#0f172a;" />`
                 : `<div style="width:100%;height:78px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;background:linear-gradient(135deg,rgba(30,41,59,0.92),rgba(15,23,42,0.96));color:#cbd5e1;padding:6px;box-sizing:border-box;">
                      <span style="font-size:22px;line-height:1;">${isVideoAsset ? '🎞️' : '🖼️'}</span>
                      <span style="font-size:10px;opacity:0.82;">${dimText ? esc(dimText) : '云端素材（无缩略图）'}</span>
                    </div>`;
               return `<button type="button" data-pa-asset-card="${esc(a.id)}" onclick="togglePluginStudioAsset('${escJsStr(a.id)}')" style="position:relative;display:flex;flex-direction:column;padding:0;overflow:hidden;border-radius:10px;border:${picked ? '2px solid var(--primary,#2563eb)' : '1px solid var(--hairline)'};background:var(--surface-2,rgba(128,128,128,0.08));text-align:left;cursor:pointer;box-shadow:${picked ? '0 0 0 2px rgba(37,99,235,0.18)' : 'none'};">
                 <div style="position:relative;width:100%;overflow:hidden;">
                   ${mediaBox}
                   <span style="position:absolute;top:5px;left:5px;padding:2px 6px;border-radius:999px;font-size:10px;font-weight:700;background:${picked ? 'var(--primary,#2563eb)' : 'rgba(15,23,42,0.68)'};color:#fff;">${picked ? '✓ 已选' : '○'}</span>
                   <span style="position:absolute;top:5px;right:5px;padding:2px 6px;border-radius:999px;font-size:10px;font-weight:650;background:rgba(15,23,42,0.72);color:#e2e8f0;">${typeLabel}</span>
                 </div>
                 <div style="padding:6px 8px;width:100%;box-sizing:border-box;">
                   <div style="font-size:11.5px;font-weight:650;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.name)}</div>
                   ${subLine ? `<div style="font-size:10px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${esc(subLine)}</div>` : ''}
                 </div>
               </button>`;
             }).join('')}
           </div>
         </div>`
      : '';

    const uploadHtml = uploadTargets.length > 0
      ? `<div style="padding:10px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));margin-bottom:10px;">
           <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:6px;">📤 手机直传素材（同步到电脑并交由 AI 调用对应上传组件）</div>
           ${uploadTargets.length > 1 ? `
             <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:7px;">
               ${uploadTargets.map(t => `<button type="button" class="pill-action-btn ${t.id === activeUploadTarget?.id ? 'primary' : ''}" style="padding:4px 9px;font-size:11.5px;" onclick="selectPluginStudioUploadTarget('${escJsStr(t.id)}')">${esc(t.label)}</button>`).join('')}
             </div>
           ` : ''}
           <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
             <input type="text" value="${esc(st.uploadFolder || '')}" placeholder="目标文件夹（如 Others）" oninput="onPluginStudioUploadFolderChange(this.value)" style="flex:1;min-width:120px;padding:7px 9px;border-radius:8px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:12px;" />
             <input type="file" id="pluginStudioFileInput" accept="${esc(activeUploadTarget?.accept || 'image/*')}" style="display:none;" onchange="onPluginStudioFileSelected(this)" />
             <button type="button" class="pill-action-btn primary" ${!hostOnline || !session || st.uploading || st.submitting ? 'disabled style="opacity:0.5;"' : ''} onclick="triggerPluginStudioFilePicker()">
               ${st.uploading ? '⏳ 上传中…' : '📎 选择文件上传'}
             </button>
           </div>
         </div>`
      : '';

    // 5. Prompt Editor
    const promptLabelText = panel.promptLabel || '✍️ 提示词 / 任务说明（可微调）';
    const promptPlaceholderText = panel.promptPlaceholder || '输入画面描述、运镜或任务要求…';
    const promptHtml = `
      <div style="margin-bottom:10px;">
        <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${esc(promptLabelText)}</div>
        <textarea rows="3" placeholder="${esc(promptPlaceholderText)}" oninput="onPluginStudioPromptChange(this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;resize:vertical;">${esc(st.prompt || '')}</textarea>
      </div>
    `;

    // 6. Recent Generated Media Gallery (16:9 inline video player + full-width image previews!)
    const galleryHtml = telemetry.media.length > 0
      ? `<div style="margin-bottom:10px;">
           <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:6px;">🎬 最近生成结果 (${telemetry.media.length})</div>
           <div style="display:flex;flex-direction:column;gap:9px;">
             ${telemetry.media.slice(0, 4).map((m, idx) => {
               const safeUrl = safeExternalHref(m.mediaUrl);
               const safeThumb = m.thumbUrl ? safeExternalHref(m.thumbUrl) : '';
               const isVideo = String(m.type || '').toLowerCase() === 'video' || /\.(mp4|mov|webm|m4v)(\?|$)/i.test(m.mediaUrl || '');
               let visualPreviewHtml = '';
               if (isVideo && safeUrl) {
                 visualPreviewHtml = `<video controls playsinline webkit-playsinline preload="metadata" ${safeThumb ? `poster="${esc(safeThumb)}"` : ''} src="${esc(safeUrl)}" style="width:100%;aspect-ratio:16/9;max-height:220px;border-radius:8px;background:#0f172a;object-fit:contain;display:block;margin-bottom:7px;"></video>`;
               } else if (safeThumb || safeUrl) {
                 const imgSrc = safeThumb || safeUrl;
                 const imgTag = `<img src="${esc(imgSrc)}" alt="${esc(m.name)}" loading="lazy" style="width:100%;max-height:210px;border-radius:8px;object-fit:cover;display:block;background:#0f172a;margin-bottom:7px;" />`;
                 visualPreviewHtml = safeUrl
                   ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener" style="display:block;">${imgTag}</a>`
                   : imgTag;
               }
               return `
                 <div data-pa-media-card="${idx}" style="padding:9px 10px;border-radius:11px;border:1px solid var(--hairline);background:var(--surface-2,rgba(128,128,128,0.08));">
                   ${visualPreviewHtml}
                   <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                     <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;">
                       <span style="font-size:12px;font-weight:650;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${isVideo ? '🎞️' : '🖼️'} ${esc(m.name)}</span>
                     </div>
                     ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener" class="pill-action-btn" style="padding:3px 8px;font-size:11px;text-decoration:none;flex-shrink:0;">查看原片 ↗</a>` : ''}
                   </div>
                   ${galleryActions.length > 0 ? `
                     <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:7px;">
                       ${galleryActions.map((act, aIdx) => `<button type="button" data-studio-submit-btn="1" class="pill-action-btn" style="padding:4px 9px;font-size:11px;" ${st.submitting ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginStudioGalleryAction(${aIdx}, ${idx})">${esc(act.label)}</button>`).join('')}
                     </div>
                   ` : ''}
                 </div>
               `;
             }).join('')}
           </div>
         </div>`
      : '';

    // 7. Quick Actions & Main Footer
    const quickHtml = quickActions.length > 0
      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
           ${quickActions.map((qa, idx) => `<button type="button" data-studio-submit-btn="1" class="pill-action-btn" style="padding:5px 10px;font-size:12px;" ${!hostOnline || !session || st.submitting ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginStudioQuickAction(${idx})">${esc(qa.label)}</button>`).join('')}
         </div>`
      : '';

    const canUseExternalAction = Boolean(activeMode?.actionId && extConnected && typeof executeExternalPluginAction === 'function');
    const isFallbackPromptMode = Boolean(expectsExternal && activeMode?.actionId && !extConnected);
    const disabledExec = (!canUseExternalAction && (!hostOnline || !session)) || st.submitting || st.uploading;
    const quoteBtnLabel = activeMode?.quoteLabel || '💰 先算费用与查余额';
    const execBtnLabel = isFallbackPromptMode
      ? '💬 仅在当前对话发给 AI（未连跨机服务）'
      : (activeMode?.executeLabel || '✅ 确认参数并执行');
    bodyEl.innerHTML = `
      <div class="plugin-detail-card">
        ${!session && !canUseExternalAction ? `<div class="plugin-detail-notice" style="margin-bottom:10px;">💡 请先打开一个对话会话，再从面板直接发送指令执行。</div>` : ''}
        ${subtitleHtml}
        ${openWebHtml}
        ${prereqStudioHtml}
        ${balanceBannerHtml}
        ${modeTabsHtml}
        ${fieldsHtml}
        ${assetsHtml}
        ${uploadHtml}
        ${promptHtml}
        ${galleryHtml}
        ${quickHtml}
        <div class="plugin-detail-actions" style="margin-top:6px;">
          ${activeMode?.quotePromptTemplate ? `
            <button type="button" data-studio-submit-btn="1" class="pill-action-btn" ${disabledExec ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginStudioQuote()">${st.submitting ? '⏳ 发送中…' : esc(quoteBtnLabel)}</button>
          ` : ''}
          ${(activeMode?.executePromptTemplate || canUseExternalAction) ? `
            <button type="button" data-studio-submit-btn="1" class="pill-action-btn primary" ${disabledExec ? 'disabled style="opacity:0.5;"' : ''} onclick="runPluginStudioExecute()">${st.submitting ? '⏳ 发送中…' : esc(execBtnLabel)}</button>
          ` : ''}
        </div>
      </div>
    `;
    applyLangSafe(bodyEl, getLangPref());
  }

  function buildStudioVars(activeMode) {
    const st = activeStudioState;
    const ctx = getActiveStudioContext();
    const extPlugin = resolveOwnExternalPlugin(ctx?.plugin);
    const sessions = listSelectableSessions(extPlugin);
    const rawVals = (activeMode && st?.valuesByMode?.[activeMode.id]) || {};
    const vals = activeMode?.fields?.some(f => f.type === 'session_select')
      ? pickDefaultSessionSelections(activeMode, rawVals, sessions, null, ctx?.session)
      : rawVals;
    const sessionByVal = new Map(sessions.map(s => [s.value, s]));
    const displayVals = { ...vals };
    for (const f of activeMode?.fields || []) {
      if (f.type === 'session_select') {
        const hit = sessionByVal.get(String(vals[f.key] || ''));
        if (hit) displayVals[f.key] = hit.plainLabel;
      }
    }
    const assetsList = [...(st?.selectedAssetIds || [])];
    return {
      ...displayVals,
      mode: activeMode?.id || '',
      mode_label: activeMode?.label || '',
      prompt: String(st?.prompt || '').trim(),
      assets: assetsList.length > 0 ? assetsList.join(', ') : '（无）',
      folder: String(st?.uploadFolder || '').trim() || 'Others',
    };
  }

  function buildResolvedSessionFields(activeMode, extPlugin = null) {
    const st = activeStudioState;
    const ctx = getActiveStudioContext();
    const sessions = listSelectableSessions(extPlugin);
    const rawVals = (activeMode && st?.valuesByMode?.[activeMode.id]) || {};
    const vals = activeMode?.fields?.some(f => f.type === 'session_select')
      ? pickDefaultSessionSelections(activeMode, rawVals, sessions, null, ctx?.session)
      : rawVals;
    const sessionByVal = new Map(sessions.map(s => [s.value, s]));
    const resolvedSessions = {};
    for (const f of activeMode?.fields || []) {
      if (f.type === 'session_select') {
        const hit = sessionByVal.get(String(vals[f.key] || ''));
        if (hit) resolvedSessions[f.key] = hit.meta;
      }
    }
    return { fields: { ...vals }, resolvedSessions };
  }

  function onPluginStudioModeChange(modeId) {
    if (!activeStudioState) return;
    const ctx = getActiveStudioContext();
    const modes = ctx?.plugin?.studioPanel?.modes || [];
    const target = modes.find(m => m.id === modeId);
    if (!target) return;
    activeStudioState.modeId = target.id;
    if (!activeStudioState.valuesByMode[target.id]) {
      const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
      activeStudioState.valuesByMode[target.id] = initModeValues(target, telemetry.latestArgs, resolveOwnExternalPlugin(ctx.plugin), ctx.session);
    }
    renderPluginStudioSheetBody();
  }

  function onPluginStudioFieldChange(key, value) {
    if (!activeStudioState) return;
    const mid = activeStudioState.modeId;
    if (!activeStudioState.valuesByMode[mid]) activeStudioState.valuesByMode[mid] = {};
    activeStudioState.valuesByMode[mid][key] = value;
    const ctx = getActiveStudioContext();
    const activeMode = (ctx?.plugin?.studioPanel?.modes || []).find(m => m.id === mid);
    const field = (activeMode?.fields || []).find(f => f.key === key);
    if (!field || field.type === 'select' || field.type === 'session_select' || field.type === 'toggle') {
      renderPluginStudioSheetBody();
    }
  }

  function onPluginStudioPromptChange(value) {
    if (!activeStudioState) return;
    activeStudioState.prompt = String(value ?? '');
  }

  function togglePluginStudioAsset(assetId) {
    if (!activeStudioState || !assetId) return;
    if (activeStudioState.selectedAssetIds.has(assetId)) {
      activeStudioState.selectedAssetIds.delete(assetId);
    } else {
      activeStudioState.selectedAssetIds.add(assetId);
    }
    renderPluginStudioSheetBody();
  }

  function selectPluginStudioUploadTarget(targetId) {
    if (!activeStudioState) return;
    const ctx = getActiveStudioContext();
    const targets = ctx?.plugin?.studioPanel?.uploadTargets || [];
    const t = targets.find(x => x.id === targetId);
    if (!t) return;
    activeStudioState.uploadTargetId = t.id;
    activeStudioState.uploadFolder = t.defaultFolder || '';
    renderPluginStudioSheetBody();
  }

  function onPluginStudioUploadFolderChange(value) {
    if (!activeStudioState) return;
    activeStudioState.uploadFolder = String(value ?? '');
  }

  function triggerPluginStudioFilePicker() {
    const input = documentRef?.getElementById('pluginStudioFileInput');
    if (!input) return;
    if (activeStudioState) {
      activeStudioState.pickingFile = true;
      // Auto-release pickingFile lock if user cancels iOS/desktop file dialog without triggering onchange
      const clearPicking = () => {
        setTimeout(() => {
          if (activeStudioState && !activeStudioState.uploading) {
            activeStudioState.pickingFile = false;
            flushDeferredStudioRenderIfIdle();
          }
        }, 800);
      };
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('focus', clearPicking, { once: true });
      }
      if (typeof input.addEventListener === 'function') {
        input.addEventListener('cancel', clearPicking, { once: true });
      }
    }
    input.value = '';
    input.click();
  }

  async function onPluginStudioFileSelected(inputEl) {
    const st = activeStudioState;
    if (st) st.pickingFile = false;
    const ctx = getActiveStudioContext();
    const file = inputEl?.files?.[0];
    if (!st || !ctx?.session || !file || st.uploading || st.submitting) return;
    if (!file.size || file.size <= 0) {
      showToast('❌ 所选文件为空，请重新选择');
      return;
    }
    if (file.size > MAX_STUDIO_UPLOAD_BYTES) {
      showToast('❌ 单个上传文件超过 20 MB 上限，请压缩后再传');
      return;
    }
    const targets = ctx.plugin?.studioPanel?.uploadTargets || [];
    const target = targets.find(t => t.id === st.uploadTargetId) || targets[0];
    if (!target) return;

    st.uploading = true;
    renderPluginStudioSheetBody();
    try {
      let uploadName = file.name || 'upload.bin';
      let uploadMime = file.type || 'application/octet-stream';
      let dataBase64 = '';
      if (isImageFileLike(file) && typeof compressImageFile === 'function') {
        const compressed = await compressImageFile(file);
        uploadName = compressed?.name || uploadName;
        uploadMime = compressed?.mimeType || uploadMime;
        dataBase64 = String(compressed?.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
      } else {
        dataBase64 = await readFileAsBase64(file);
      }
      if (!dataBase64) {
        showToast('❌ 文件读取失败，请重试');
        return;
      }
      const text = renderStudioTemplate(target.promptTemplate, {
        filename: uploadName,
        folder: String(st.uploadFolder || target.defaultFolder || 'Others').trim(),
      });
      const ok = await sendPromptToSession(ctx.session, text, {
        attachments: [{ name: uploadName, mimeType: uploadMime, dataBase64 }],
        toastMessage: `📤 已将「${uploadName}」发往电脑执行上传入库`,
      });
      if (ok) {
        scheduleFallbackStateSync();
        closeSheet('pluginStudioSheet');
      }
    } catch (err) {
      showToast('❌ 上传失败：' + (err?.message || err));
    } finally {
      st.uploading = false;
      if (documentRef?.getElementById('pluginStudioSheet')?.classList.contains('open')) {
        renderPluginStudioSheetBody();
      }
    }
  }

  function setStudioSubmitButtonsDisabled(disabled) {
    const bodyEl = documentRef?.getElementById('pluginStudioBody');
    if (!bodyEl || typeof bodyEl.querySelectorAll !== 'function') return;
    bodyEl.querySelectorAll('[data-studio-submit-btn]').forEach(btn => {
      btn.disabled = Boolean(disabled);
      btn.style.opacity = disabled ? '0.5' : '';
    });
  }

  async function sendStudioPrompt(text, toastMsg = '📨 已发送指令') {
    const st = activeStudioState;
    const ctx = getActiveStudioContext();
    const clean = String(text || '').trim();
    if (!st || st.submitting || st.uploading) return false;
    if (!ctx?.session || !clean) {
      showToast('请先进入一个有效对话');
      return false;
    }
    // P0-2: Hard re-entrancy lock prevents double-tap duplicate billing!
    unmuteSessionPlugin?.(ctx?.session, ctx?.plugin?.id);
    st.submitting = true;
    setStudioSubmitButtonsDisabled(true);
    try {
      const ok = await sendPromptToSession(ctx.session, clean, { toastMessage: toastMsg });
      if (ok) {
        closeSheet('pluginStudioSheet');
        return true;
      }
      return false;
    } finally {
      st.submitting = false;
      if (documentRef?.getElementById('pluginStudioSheet')?.classList.contains('open')) {
        renderPluginStudioSheetBody();
      }
    }
  }

  async function runPluginStudioQuote() {
    const ctx = getActiveStudioContext();
    const activeMode = (ctx?.plugin?.studioPanel?.modes || []).find(m => m.id === activeStudioState?.modeId);
    if (!activeMode?.quotePromptTemplate) return;
    const text = renderStudioTemplate(activeMode.quotePromptTemplate, buildStudioVars(activeMode));
    await sendStudioPrompt(text, '💰 已发送核价与查余额指令');
  }

  async function runPluginStudioExecute() {
    const st = activeStudioState;
    const ctx = getActiveStudioContext();
    const panel = ctx?.plugin?.studioPanel;
    const activeMode = (panel?.modes || []).find(m => m.id === st?.modeId);
    if (!activeMode || !st || st.submitting || st.uploading) return;

    const extPlugin = resolveOwnExternalPlugin(ctx?.plugin);
    const expectsExternal = Boolean(panel?.externalPluginId && panel.externalPluginId === ctx?.plugin?.id);
    unmuteSessionPlugin?.(ctx?.session, ctx?.plugin?.id);
    if (activeMode.actionId && extPlugin?.enabled && extPlugin.connected !== false && typeof executeExternalPluginAction === 'function') {
      st.submitting = true;
      setStudioSubmitButtonsDisabled(true);
      try {
        const { fields, resolvedSessions } = buildResolvedSessionFields(activeMode, extPlugin);
        const promptText = String(st.prompt || '').trim();
        const res = await executeExternalPluginAction({
          pluginId: ctx.plugin.id,
          hostId: ctx.session?.hostId || st.hostId || 'local',
          agentId: ctx.session?.id || st.sessionId || '',
          actionId: activeMode.actionId,
          payload: { modeId: activeMode.id, fields, resolvedSessions, prompt: promptText },
          inputText: promptText,
        });
        if (res?.ok) {
          showToast(res.toast || '🚀 已下发给外部插件执行');
          closeSheet('pluginStudioSheet');
          return;
        }
        showToast(`⚠️ ${res?.error || '外部插件执行失败'}`);
        return;
      } catch (err) {
        showToast(`❌ 外部插件请求失败：${err?.message || err}`);
        return;
      } finally {
        st.submitting = false;
        if (documentRef?.getElementById('pluginStudioSheet')?.classList.contains('open')) {
          renderPluginStudioSheetBody();
        }
      }
    }

    if (!activeMode.executePromptTemplate) return;
    const text = renderStudioTemplate(activeMode.executePromptTemplate, buildStudioVars(activeMode));
    const fallbackToast = expectsExternal && activeMode.actionId
      ? '💬 未连外部接力服务，已退回当前对话讨论（不会自动跨机）'
      : '🚀 已确认参数并下发执行';
    await sendStudioPrompt(text, fallbackToast);
  }

  async function runPluginStudioQuickAction(idxOrPrompt) {
    const ctx = getActiveStudioContext();
    const qa = typeof idxOrPrompt === 'number'
      ? (ctx?.plugin?.studioPanel?.quickActions || [])[idxOrPrompt] || null
      : null;
    const extPlugin = resolveOwnExternalPlugin(ctx?.plugin);
    const extConnected = Boolean(extPlugin?.enabled && extPlugin.connected !== false);
    const wantsRefresh = Boolean(
      qa && (
        qa.action === 'refresh_panel'
        || (qa.id === 'board-status' && ctx?.plugin?.studioPanel?.externalPluginId === ctx?.plugin?.id)
      ),
    );
    unmuteSessionPlugin?.(ctx?.session, ctx?.plugin?.id);
    if (wantsRefresh && extConnected && typeof refreshExternalPluginPanel === 'function') {
      closeSheet('pluginStudioSheet');
      showToast('🔄 正在直连刷新实时状态（不打扰 AI）…');
      try {
        await refreshExternalPluginPanel(ctx.plugin.id, ctx.session);
      } catch (err) {
        showToast(`❌ 刷新实时状态失败：${err?.message || err}`);
      }
      return;
    }
    const promptText = qa ? (qa.prompt || '') : String(idxOrPrompt || '');
    if (!promptText) return;
    const toastMsg = wantsRefresh ? '💬 未连外部服务，已让 AI 帮忙查询' : '📨 已发送快捷操作';
    await sendStudioPrompt(promptText, toastMsg);
  }

  async function runPluginStudioGalleryAction(actionIdx, itemIdx) {
    const ctx = getActiveStudioContext();
    if (!ctx?.plugin || !ctx?.session) return;
    const act = (ctx.plugin.studioPanel?.galleryActions || [])[Number(actionIdx)];
    const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
    const item = telemetry.media[Number(itemIdx)];
    if (!act || !item) return;
    const text = renderStudioTemplate(act.promptTemplate, {
      node_id: item.nodeId || '',
      media_url: item.mediaUrl || '',
      project_id: item.projectId || '',
      task_id: item.taskId || '',
      name: item.name || '',
    });
    await sendStudioPrompt(text, `📨 已发送「${act.label}」指令`);
  }

  function onStateUpdated() {
    // P0-2: Diff-checked updates; NEVER blow away user focus or active iOS file picker!
    const installSheet = documentRef?.getElementById('githubPluginInstallSheet');
    if (installSheet?.classList?.contains('open') && activeGithubInstallState) {
      const bodyEl = documentRef?.getElementById('githubPluginInstallBody');
      const st = activeGithubInstallState;
      const host = (getHubState().hosts || []).find(h => h.hostId === st.hostId) || null;
      const hostOnline = Boolean(host && isHostLiveOnline(host));
      const nextSig = computeInstallRenderSig(st, host, hostOnline);
      if (nextSig !== lastInstallRenderSig && !isUserInteractingInside(bodyEl)) {
        renderGitHubPluginInstallSheetBody();
      }
    }

    const studioSheet = documentRef?.getElementById('pluginStudioSheet');
    if (studioSheet?.classList?.contains('open') && activeStudioState) {
      const bodyEl = documentRef?.getElementById('pluginStudioBody');
      const ctx = getActiveStudioContext();
      if (!ctx?.plugin || !ctx.plugin.studioPanel) {
        if (lastStudioRenderSig !== '__MISSING__') {
          lastStudioRenderSig = '__MISSING__';
          renderPluginStudioSheetBody();
        }
        return;
      }
      const hostOnline = Boolean(ctx.host && isHostLiveOnline(ctx.host));
      const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
      const nextSig = computeStudioRenderSig(ctx, activeStudioState, hostOnline, telemetry);
      if (nextSig === lastStudioRenderSig) return;
      if (isUserInteractingInside(bodyEl) || activeStudioState.pickingFile || activeStudioState.uploading) {
        // Surgically patch ONLY the live balance/quote banner without disturbing typing or photo picker,
        // and keep lastStudioRenderSig stale + set deferredStudioRender so newly arrived media/assets
        // render immediately once focus leaves the input!
        const balMount = documentRef?.getElementById('pluginStudioBalanceMount');
        if (balMount && ctx.plugin.studioPanel.showBalanceBanner !== false) {
          balMount.innerHTML = renderBalanceBannerInnerHtml(telemetry, ctx.plugin.studioPanel);
          applyLangSafe(balMount, getLangPref());
        }
        deferredStudioRender = true;
        return;
      }
      renderPluginStudioSheetBody();
    }

    const toolboxSheet = documentRef?.getElementById('pluginToolboxSheet');
    if (toolboxSheet?.classList?.contains('open') && activeToolboxState) {
      const nextSig = computeToolboxListSig();
      if (nextSig !== lastToolboxRenderSig) {
        renderPluginToolboxListOnly();
      }
    }
  }

  // ==================== C. Multi-Plugin Toolbox Sheet (WeChat "+" style, multi-plugin concurrent) ====================

  function getToolboxSession() {
    const sid = String(activeToolboxState?.sessionId || getActiveSessionId() || '').trim();
    if (!sid) return null;
    return findSessionGlobal(sid)?.session || null;
  }

  function computeToolboxListSig() {
    const session = getToolboxSession();
    const items = getSessionToolboxItems(session) || [];
    const q = String(activeToolboxState?.query || '').trim().toLowerCase();
    return `${session?.id || ''}:${q}:${items.map(i => `${i.id}:${i.active ? 1 : 0}:${i.lastAt || 0}:${i.eventCount || 0}`).join('|')}`;
  }

  function renderToolboxRowHtml(item, session) {
    const badgeTxt = buildToolboxItemBadge(item, session);
    const usedCls = item.active ? ' is-used' : '';
    const desc = String(item.description || '').trim() || (item.kind === 'pa' ? 'PocketAgents 交互工作台插件' : '外部 HTTP 扩展插件');
    const statusPillHtml = item.active
      ? `<span style="font-size:10px;font-weight:700;padding:1.5px 6px;border-radius:999px;background:rgba(16,185,129,0.16);color:var(--green,#15803d);">🟢 ${esc(badgeTxt || '本对话生效中')}</span>`
      : `<span style="font-size:10px;font-weight:600;padding:1.5px 6px;border-radius:999px;background:var(--surface-2,rgba(128,128,128,0.12));color:var(--muted);">未在当前对话使用</span>`;
    const safeId = escJsStr(item.id);
    const actionsHtml = item.active
      ? `<span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">
           <button type="button" data-pa-toolbox-open="${esc(item.id)}" onclick="openPluginFromToolbox('${safeId}')" style="font-size:11.5px;font-weight:700;color:var(--primary);background:var(--primary-soft,rgba(37,99,235,0.12));border:1px solid rgba(37,99,235,0.22);padding:4px 9px;border-radius:8px;white-space:nowrap;cursor:pointer;">打开面板</button>
           <button type="button" data-pa-toolbox-deactivate="${esc(item.id)}" title="移出本对话" onclick="deactivatePluginFromToolbox('${safeId}')" style="font-size:11.5px;font-weight:650;color:var(--muted);background:var(--surface);border:1px solid var(--hairline,var(--border));padding:4px 8px;border-radius:8px;white-space:nowrap;cursor:pointer;">移出</button>
         </span>`
      : `<button type="button" data-pa-toolbox-open="${esc(item.id)}" onclick="openPluginFromToolbox('${safeId}')" style="font-size:11.5px;font-weight:700;color:var(--text-secondary,var(--muted));background:var(--surface);border:1px solid var(--hairline,var(--border));padding:4px 9px;border-radius:8px;white-space:nowrap;flex-shrink:0;cursor:pointer;">去使用</button>`;
    return `
      <div class="pa-toolbox-row${usedCls}" data-pa-toolbox-id="${esc(item.id)}" style="cursor:default;">
        <div onclick="openPluginFromToolbox('${safeId}')" style="flex:1;min-width:0;display:flex;align-items:center;gap:10px;cursor:pointer;">
          <span style="width:36px;height:36px;border-radius:10px;background:${item.active ? 'rgba(16,185,129,0.16)' : 'var(--surface,rgba(128,128,128,0.12))'};display:inline-flex;align-items:center;justify-content:center;font-size:19px;flex-shrink:0;">${esc(item.icon || '🧩')}</span>
          <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;">
            <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:13.5px;color:var(--text);">${esc(item.name || item.pluginId)}</strong>
              ${statusPillHtml}
            </span>
            <span style="font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(desc)}</span>
          </span>
        </div>
        ${actionsHtml}
      </div>
    `;
  }

  function renderPluginToolboxListOnly() {
    const mount = documentRef?.getElementById('pluginToolboxListMount');
    if (!mount || !activeToolboxState) return;
    const session = getToolboxSession();
    const allItems = getSessionToolboxItems(session) || [];
    const totalActiveCount = allItems.filter(it => it.active).length;
    const statusPill = documentRef?.getElementById('pluginToolboxStatusBadge');
    if (statusPill) {
      if (totalActiveCount > 0) {
        statusPill.style.background = 'rgba(16,185,129,0.14)';
        statusPill.style.color = 'var(--green,#15803d)';
        statusPill.textContent = `🟢 本对话已生效 ${totalActiveCount} 个（共 ${allItems.length} 个可用）`;
      } else {
        statusPill.style.background = 'var(--surface-2,rgba(128,128,128,0.12))';
        statusPill.style.color = 'var(--muted)';
        statusPill.textContent = `⚪ 本对话暂未启用插件（共 ${allItems.length} 个待命）`;
      }
      applyLangSafe(statusPill, getLangPref());
    }
    const q = String(activeToolboxState.query || '').trim().toLowerCase();
    const filtered = q
      ? allItems.filter(it =>
        `${it.name || ''} ${it.label || ''} ${it.description || ''} ${it.pluginId || ''}`.toLowerCase().includes(q),
      )
      : allItems;
    lastToolboxRenderSig = computeToolboxListSig();

    if (allItems.length === 0) {
      mount.innerHTML = `<div class="plugin-detail-card"><div class="plugin-detail-notice">暂无可用插件</div></div>`;
      applyLangSafe(mount, getLangPref());
      return;
    }
    if (filtered.length === 0) {
      mount.innerHTML = `<div class="plugin-detail-card"><div class="plugin-detail-notice">未找到匹配的插件</div></div>`;
      applyLangSafe(mount, getLangPref());
      return;
    }

    const usedItems = filtered
      .filter(it => it.active)
      .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
    const otherItems = filtered.filter(it => !it.active);

    const usedSectionHtml = usedItems.length > 0
      ? `<div style="margin-bottom:12px;">
           <div style="font-size:11.5px;font-weight:700;color:var(--green,#15803d);margin-bottom:6px;display:flex;align-items:center;gap:5px;">
             <span style="width:7px;height:7px;border-radius:999px;background:#10b981;display:inline-block;"></span>
             <span>本对话生效中（${usedItems.length} 个 · 同时活跃）</span>
           </div>
           <div style="display:flex;flex-direction:column;gap:7px;">
             ${usedItems.map(it => renderToolboxRowHtml(it, session)).join('')}
           </div>
         </div>`
      : '';

    const otherSectionHtml = otherItems.length > 0
      ? `<div>
           <div style="font-size:11.5px;font-weight:700;color:var(--muted);margin-bottom:6px;">
             📦 未在本对话使用（${otherItems.length} 个 · 点右侧按需唤起）
           </div>
           <div style="display:flex;flex-direction:column;gap:7px;">
             ${otherItems.map(it => renderToolboxRowHtml(it, session)).join('')}
           </div>
         </div>`
      : '';

    mount.innerHTML = `${usedSectionHtml}${otherSectionHtml}`;
    applyLangSafe(mount, getLangPref());
  }

  function renderPluginToolboxSheetBody() {
    const bodyEl = documentRef?.getElementById('pluginToolboxBody');
    const titleEl = documentRef?.getElementById('pluginToolboxTitle');
    if (!bodyEl || !activeToolboxState) return;
    if (titleEl) {
      titleEl.textContent = '🧩 插件工具箱';
      applyLangSafe(titleEl, getLangPref());
    }
    const session = getToolboxSession();
    const total = (getSessionToolboxItems(session) || []).length;
    const host = (getHubState().hosts || []).find(h => h.hostId === session?.hostId) || null;
    const hostLabel = host?.hostName || session?.hostId || '';

    bodyEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <span id="pluginToolboxStatusBadge" style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--surface-2,rgba(128,128,128,0.12));color:var(--muted);">⚪ 本对话暂未启用插件</span>
        <button type="button" class="pill-action-btn" style="padding:3px 10px;font-size:11.5px;" onclick="openPluginManageFromToolbox()">管理插件 ›</button>
      </div>
      ${total >= 3 ? `
        <div style="margin-bottom:10px;">
          <input id="pluginToolboxSearchInput" type="search" autocomplete="off" spellcheck="false" value="${esc(activeToolboxState.query || '')}" placeholder="🔍 搜索插件名或用途（${esc(hostLabel ? `${hostLabel} · ` : '')}共 ${total} 个）" oninput="onPluginToolboxSearch(this.value)" style="width:100%;box-sizing:border-box;padding:8px 11px;border-radius:10px;border:1px solid var(--hairline,var(--border));background:var(--bg);color:var(--text);font-size:13px;" />
        </div>
      ` : ''}
      <div id="pluginToolboxListMount"></div>
    `;
    applyLangSafe(bodyEl, getLangPref());
    renderPluginToolboxListOnly();
  }

  function openPluginToolboxSheet(sessionId = '') {
    activeToolboxState = {
      sessionId: String(sessionId || getActiveSessionId() || '').trim(),
      query: '',
    };
    lastToolboxRenderSig = '';
    renderPluginToolboxSheetBody();
    openSheet('pluginToolboxSheet');
  }

  function onPluginToolboxSearch(val) {
    if (!activeToolboxState) return;
    activeToolboxState.query = String(val ?? '');
    renderPluginToolboxListOnly();
  }

  function openPluginFromToolbox(triggerId = '') {
    closeSheet('pluginToolboxSheet');
    if (triggerId) openTriggerPlugin(triggerId);
  }

  function deactivatePluginFromToolbox(triggerId = '') {
    if (!triggerId) return;
    deactivateSessionPlugin?.(getToolboxSession(), triggerId);
    renderPluginToolboxListOnly();
  }

  function openPluginManageFromToolbox() {
    openPluginManagement();
  }

  function openPluginManageFromStudio() {
    closeSheet('pluginStudioSheet');
    openPluginManagement();
  }

  async function refreshPluginStudioExternalPanel() {
    const ctx = getActiveStudioContext();
    const extPlugin = resolveOwnExternalPlugin(ctx?.plugin);
    if (!extPlugin?.enabled || typeof refreshExternalPluginPanel !== 'function') return;
    unmuteSessionPlugin?.(ctx?.session, ctx?.plugin?.id);
    closeSheet('pluginStudioSheet');
    try {
      await refreshExternalPluginPanel(ctx.plugin.id, ctx.session);
    } catch (err) {
      showToast(`❌ 召回控制面板失败：${err?.message || err}`);
    }
  }

  async function runPluginPrerequisiteFix(hostId = '', pluginId = '', checkId = '') {
    const cleanHost = String(hostId || '').trim();
    const cleanPid = String(pluginId || '').trim();
    const cleanCheck = String(checkId || '').trim();
    const hosts = getHubState().hosts || [];
    const host = cleanHost ? hosts.find(h => h && h.hostId === cleanHost) : null;
    const installedPlugin = (host?.bridgeState?.pocketagentsPlugins || []).find(p => p && p.id === cleanPid) || null;
    const checks = Array.isArray(installedPlugin?.prerequisiteChecks) && installedPlugin.prerequisiteChecks.length > 0
      ? installedPlugin.prerequisiteChecks
      : (activeGithubInstallState?.installResult?.pluginId === cleanPid
        ? (activeGithubInstallState.installResult.prerequisiteChecks || [])
        : []);
    const targetCheck = checks.find(c => c && c.id === cleanCheck) || checks.find(c => c && !c.ok && c.fixPrompt) || null;
    if (!targetCheck?.fixPrompt) {
      showToast('未找到可用的引导配置指令');
      return;
    }

    // Prefer the current active session on that host, or fall back to the most recent session on that host
    const preferredSid = (activeStudioState?.hostId === cleanHost && activeStudioState?.sessionId)
      ? activeStudioState.sessionId
      : getActiveSessionId();
    let targetSession = resolveSessionOnHost(cleanHost, preferredSid);
    if (!targetSession && host && Array.isArray(host.bridgeState?.tasks)) {
      const hostTasks = host.bridgeState.tasks
        .filter(t => t && t.id)
        .sort((a, b) => Number(b.updatedAt || b.lastActivity || 0) - Number(a.updatedAt || a.lastActivity || 0));
      if (hostTasks[0]) {
        targetSession = { ...hostTasks[0], hostId: host.hostId };
      }
    }

    if (targetSession && host && isHostLiveOnline(host)) {
      closeSheet('githubPluginInstallSheet');
      closeSheet('pluginStudioSheet');
      const ok = await sendPromptToSession(targetSession, targetCheck.fixPrompt);
      if (ok) {
        showToast(`🚀 已向「${host.hostName || host.hostId}」发送：${targetCheck.fixLabel || targetCheck.label}`);
      } else {
        showToast('❌ 发送引导指令失败，请检查电脑是否在线');
      }
      return;
    }

    // Fallback when no session exists yet on that host: copy prompt for the user to paste into a new chat
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(targetCheck.fixPrompt);
        showToast(`📋 已复制「${targetCheck.label}」引导指令：请在「${host?.hostName || cleanHost || '目标电脑'}」新建或打开任意会话粘贴发送`);
        return;
      }
    } catch {
      // ignore clipboard errors
    }
    showToast(`💡 请先在「${host?.hostName || cleanHost || '目标电脑'}」打开任意会话，再点「${targetCheck.fixLabel || targetCheck.label}」`);
  }

  // Bind internal drawer handlers directly on window so iOS input.click() stays inside
  // synchronous user-gesture context AND Wave 0 static contract verifies every handler.
  if (typeof window !== 'undefined') {
    Object.assign(window, {
      onGitHubPluginInstallFieldChange,
      resetGitHubPluginPreview,
      submitGitHubPluginPreview,
      confirmGitHubPluginInstall,
      onPluginStudioModeChange,
      onPluginStudioFieldChange,
      onPluginStudioPromptChange,
      togglePluginStudioAsset,
      selectPluginStudioUploadTarget,
      onPluginStudioUploadFolderChange,
      triggerPluginStudioFilePicker,
      onPluginStudioFileSelected,
      runPluginStudioQuote,
      runPluginStudioExecute,
      runPluginStudioQuickAction,
      runPluginStudioGalleryAction,
      runPluginPrerequisiteFix,
      refreshPluginStudioExternalPanel,
      onPluginToolboxSearch,
      openPluginFromToolbox,
      deactivatePluginFromToolbox,
      openPluginManageFromToolbox,
      openPluginManageFromStudio,
    });
  }

  return {
    openGitHubPluginInstallSheet,
    renderGitHubPluginInstallSheetBody,
    onGitHubPluginInstallFieldChange,
    resetGitHubPluginPreview,
    submitGitHubPluginPreview,
    confirmGitHubPluginInstall,
    checkPocketAgentsPluginUpdate,
    togglePocketAgentsPluginRemote,
    uninstallPocketAgentsPluginRemote,
    openPluginStudioSheet,
    renderPluginStudioSheetBody,
    onPluginStudioModeChange,
    onPluginStudioFieldChange,
    onPluginStudioPromptChange,
    togglePluginStudioAsset,
    selectPluginStudioUploadTarget,
    onPluginStudioUploadFolderChange,
    triggerPluginStudioFilePicker,
    onPluginStudioFileSelected,
    runPluginStudioQuote,
    runPluginStudioExecute,
    runPluginStudioQuickAction,
    runPluginStudioGalleryAction,
    runPluginPrerequisiteFix,
    refreshPluginStudioExternalPanel,
    openPluginToolboxSheet,
    onPluginToolboxSearch,
    openPluginFromToolbox,
    deactivatePluginFromToolbox,
    openPluginManageFromToolbox,
    openPluginManageFromStudio,
    matchesPluginToolSubscription,
    renderPaInstalledPluginsCardsHtml,
    renderPrerequisiteChecksHtml,
    renderPaChatSummaryCardHtml,
    renderHttpPluginEditorCardHtml,
    computePaTelemetrySig,
    onStateUpdated,
  };
}
