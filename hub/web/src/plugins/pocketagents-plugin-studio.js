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
  '创作': 'Create',
  '画布': 'Canvas',
  '作品库': 'Gallery',
  '网页画布': 'Web Canvas',
  '参考素材': 'Reference Assets',
  '上传素材': 'Upload',
  '传图 / MP4 / 音频': 'Image / MP4 / Audio',
  '画面描述 / 提示词': 'Prompt / Instructions',
  '清空': 'Clear',
  '设为参考': 'Use as Ref',
  '✓ 已作参考': '✓ Referenced',
  '复用参数去创作': 'Reuse in Create',
  '刷新完整画布': 'Refresh Canvas',
  '在官方网页打开': 'Open Web Canvas',
  '返回当前画布节点': 'Back to Canvas Nodes',
  '刷新列表': 'Refresh',
  '新建空白画布': 'New Blank Canvas',
  '创建并自动绑定到当前对话目录': 'Creates and binds to current workspace',
  '新建': 'Create',
  '切换': 'Switch',
  '全部': 'All',
  '文本/剧本': 'Text / Script',
  '音频': 'Audio',
  '未分组': 'Ungrouped',
  '原图': 'Full',
  '原片': 'Open',
  '节点 ID': 'Node ID',
  '下游已连线': 'Downstream',
  '模型与参数': 'Model & Params',
  '生成中': 'Running',
  '已完成': 'Done',
  '待执行': 'Ready',
  '失败': 'Failed',
  '暂无已同步画布节点，点下方「刷新完整画布」立即拉取。': 'No canvas nodes synced yet. Tap "Refresh Canvas" below.',
  '暂无生成作品，可在「创作」页发起生成或点下方刷新画布。': 'No generated media yet. Create one or refresh the canvas.',
  '暂无画布列表，点右上角「刷新列表」从账号同步。': 'No canvases loaded yet. Tap "Refresh" to load your canvases.',
  '核对参数': 'Check Params',
  '确认生成视频': 'Generate Video',
  '确认生成图片': 'Generate Image',
});

registerPatternZhToEn([
  [/^已装 (\d+)\/(\d+) 台$/, '$1/$2 Macs'],
  [/^已选 (\d+)$/, '$1 selected'],
  [/^(\d+) 节点$/, '$1 nodes'],
  [/^💻 还有 (\d+) 台电脑未装此插件，点此一键同步：$/, '💻 Not installed on $1 other computer(s) — sync in 1 tap:'],
  [/^⚡ 同步到 (.+)$/, '⚡ Sync to $1'],
]);

const PAS_ICONS = {
  more: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  film: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 9l5 3-5 3V9z"/></svg>',
  image: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  chevron: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
  chevronDown: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
  audio: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
  upload: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  spark: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/></svg>',
  ext: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  folder: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  doc: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
  link: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
  refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
  plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
};

const PA_STUDIO_V2_CSS = `
#pluginStudioSheet .pa-studio-panel{padding:0;background:#f2f4f8;border-radius:24px 24px 0 0;max-height:min(91dvh,calc(100dvh - var(--safe-top,0px) - 12px));height:min(88dvh,780px);display:flex;flex-direction:column;overflow:hidden;position:relative}
.pa-studio-chrome{flex-shrink:0;padding:8px 15px 6px;background:rgba(242,244,248,.96);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);z-index:6}
.pa-studio-handle{margin:0 auto 9px}
.pa-studio-topbar{display:flex;align-items:center;justify-content:space-between;gap:10px}
.pa-studio-brand{display:flex;align-items:center;gap:9px;min-width:0;flex:1}
.pa-studio-brand-icon{width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 2px 6px rgba(37,99,235,.24)}
.pa-studio-title{font-size:16px;font-weight:750;color:var(--text);letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pa-studio-topbar-actions{display:inline-flex;align-items:center;gap:7px;flex-shrink:0}
.pa-studio-icon-btn{width:32px;height:32px;border-radius:999px;border:none;background:rgba(15,23,42,.075);color:var(--text-secondary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s,color .15s}
.pa-studio-icon-btn.is-active{background:var(--primary);color:#fff}
.pa-studio-body-shell{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;position:relative}
.pas-subheader{flex-shrink:0;padding:2px 15px 10px;background:rgba(242,244,248,.96);border-bottom:1px solid rgba(15,23,42,.07);display:flex;flex-direction:column;gap:8px;z-index:5}
.pas-canvas-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 7px 5px 10px;border-radius:11px;background:var(--surface);border:1px solid rgba(15,23,42,.07)}
.pas-canvas-bar.is-open{border-color:rgba(37,99,235,.42);box-shadow:0 0 0 2px rgba(37,99,235,.12)}
.pas-canvas-trigger{flex:1;min-width:0;border:none;background:transparent;padding:4px 2px;display:flex;align-items:center;gap:6px;text-align:left;cursor:pointer;color:var(--text)}
.pas-canvas-name{font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-canvas-meta{font-size:11px;color:var(--muted);flex-shrink:0}
.pas-web-link{display:inline-flex;align-items:center;gap:3px;height:28px;padding:0 9px;border-radius:7.5px;background:var(--primary-soft);color:var(--primary-hover);font-size:11.5px;font-weight:700;text-decoration:none;flex-shrink:0}
.pas-top-seg{display:grid;grid-template-columns:repeat(var(--pas-tabs,2),minmax(0,1fr));gap:3px;padding:3px;border-radius:11px;background:rgba(15,23,42,.065)}
.pas-top-seg-btn{height:32px;border:none;border-radius:8.5px;background:transparent;color:var(--muted);font-size:13px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;transition:background .15s,color .15s,box-shadow .15s}
.pas-top-seg-btn.is-active{background:var(--surface);color:var(--text);font-weight:700;box-shadow:0 1px 3px rgba(15,23,42,.1)}
.pas-count-pill{font-size:11px;font-weight:700;padding:1px 6px;border-radius:99px;background:rgba(37,99,235,.12);color:var(--primary)}
.pas-popover-mask{position:absolute;inset:0;z-index:24;background:transparent}
.pas-popover{position:absolute;top:4px;right:15px;width:210px;background:rgba(255,255,255,.97);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);border-radius:14px;border:1px solid rgba(15,23,42,.09);box-shadow:0 14px 36px rgba(15,23,42,.18);z-index:25;overflow:hidden}
.pas-popover-item{width:100%;border:none;border-top:1px solid var(--hairline);background:transparent;padding:11px 14px;display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600;color:var(--text);text-align:left;cursor:pointer}
.pas-popover-item:first-child{border-top:none}
.pas-popover-item:active{background:var(--subtle)}
.pas-popover-item:disabled{opacity:.48;cursor:not-allowed}
.pas-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding:12px 15px 18px;display:flex;flex-direction:column;gap:10px}
.pas-card{background:var(--surface);border-radius:16px;border:1px solid rgba(15,23,42,.06);box-shadow:0 1px 2px rgba(15,23,42,.03);overflow:hidden;flex-shrink:0}
.pas-row-divider{border-top:1px solid var(--hairline)}
.pas-mode-bar{display:grid;grid-template-columns:repeat(var(--pas-modes,2),minmax(0,1fr));gap:6px;padding:9px 11px;background:rgba(248,250,252,.72)}
.pas-mode-btn{height:36px;border-radius:10px;border:1px solid transparent;background:transparent;color:var(--muted);font-size:13px;font-weight:650;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}
.pas-mode-btn.is-active{background:var(--primary-soft);color:var(--primary-hover);border-color:rgba(37,99,235,.25);font-weight:700}
.pas-model-row{width:100%;border:none;background:transparent;padding:11px 13px;display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;text-align:left}
.pas-field-k{font-size:12.5px;font-weight:650;color:var(--muted);flex-shrink:0}
.pas-model-val{flex:1;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:8px}
.pas-model-stack{min-width:0;text-align:right}
.pas-model-name{font-size:14px;font-weight:700;color:var(--text);line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-model-tag{font-size:11px;font-weight:500;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-picker-list{border-top:1px solid var(--hairline)}
.pas-picker-opt{width:100%;border:none;border-top:1px solid var(--hairline);background:transparent;padding:11px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;cursor:pointer}
.pas-picker-opt:first-child{border-top:none}
.pas-picker-opt.is-selected{background:var(--primary-soft)}
.pas-picker-title{font-size:13.5px;font-weight:650;color:var(--text)}
.pas-picker-sub{font-size:11.5px;color:var(--muted);margin-top:2px}
.pas-check-dot{width:20px;height:20px;border-radius:50%;background:var(--primary);color:#fff;font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
.pas-param-block{padding:10px 13px;display:flex;flex-direction:column;gap:9px}
.pas-param-line{display:flex;align-items:center;gap:10px}
.pas-param-label{width:50px;font-size:12px;font-weight:650;color:var(--muted);flex-shrink:0}
.pas-seg-group{flex:1;min-width:0;display:grid;grid-template-columns:repeat(var(--pas-cols,4),minmax(0,1fr));gap:3px;padding:2.5px;border-radius:9px;background:var(--subtle)}
.pas-seg-item{height:31px;border:none;border-radius:7px;background:transparent;color:var(--text-secondary);font-size:12px;font-weight:600;padding:0 2px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pas-seg-item.is-active{background:var(--surface);color:var(--primary);font-weight:700;box-shadow:0 1px 2px rgba(15,23,42,.09)}
.pas-field-wrap{padding:10px 13px;display:flex;flex-direction:column;gap:5px}
.pas-input,.pas-select,.pas-textarea{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid var(--border);background:var(--surface-2);color:var(--text);font-size:13.5px;font-family:inherit;padding:9px 11px}
.pas-textarea{resize:vertical;line-height:1.5;min-height:78px}
.pas-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 13px;cursor:pointer}
.pas-toggle-label{display:inline-flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600;color:var(--text)}
.pas-switch{position:relative;display:inline-block;width:44px;height:26px;flex-shrink:0}
.pas-switch input{opacity:0;width:0;height:0;position:absolute}
.pas-switch-track{position:absolute;inset:0;border-radius:999px;background:#cbd5e1;transition:background .18s}
.pas-switch-track::after{content:"";position:absolute;top:2px;left:2px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.22);transition:transform .18s}
.pas-switch input:checked+.pas-switch-track{background:#34c759}
.pas-switch input:checked+.pas-switch-track::after{transform:translateX(18px)}
.pas-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 13px 8px}
.pas-card-title{font-size:12.5px;font-weight:700;color:var(--text-secondary)}
.pas-mini-btn{border:none;background:var(--primary-soft);color:var(--primary);font-size:12px;font-weight:650;padding:5px 10px;border-radius:99px;display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.pas-text-btn{border:none;background:transparent;color:var(--muted);font-size:12px;font-weight:600;padding:3px 6px;cursor:pointer}
.pas-asset-strip{display:flex;gap:9px;padding:0 13px 12px;overflow-x:auto;-webkit-overflow-scrolling:touch}
.pas-asset-tile{position:relative;width:116px;height:76px;border-radius:11px;overflow:hidden;border:1.5px solid var(--border);background:#0f172a;padding:0;flex-shrink:0;cursor:pointer;text-align:left}
.pas-asset-tile.is-picked{border:2px solid var(--primary);box-shadow:0 2px 8px rgba(37,99,235,.22)}
.pas-asset-tile img{width:100%;height:100%;object-fit:cover;display:block}
.pas-asset-fallback{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;color:#cbd5e1;font-size:11px;padding:6px}
.pas-asset-badge{position:absolute;top:5px;left:5px;width:18px;height:18px;border-radius:50%;background:rgba(15,23,42,.65);color:#fff;font-size:10px;font-weight:800;display:inline-flex;align-items:center;justify-content:center}
.pas-asset-tile.is-picked .pas-asset-badge{background:var(--primary)}
.pas-asset-scrim{position:absolute;left:0;right:0;bottom:0;padding:10px 6px 4px;background:linear-gradient(transparent,rgba(15,23,42,.84));color:#fff;font-size:10.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pas-asset-add{width:104px;height:76px;border-radius:11px;border:1.5px dashed var(--border);background:var(--surface-2);color:var(--muted);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-size:11px;font-weight:600;flex-shrink:0;cursor:pointer}
.pas-upload-box{padding:10px 13px 12px;border-top:1px solid var(--hairline);display:flex;flex-direction:column;gap:8px;background:var(--surface-2)}
.pas-upload-row{display:flex;gap:7px;align-items:center}
.pas-upload-submit{height:38px;padding:0 13px;border-radius:10px;border:none;background:var(--primary);color:#fff;font-size:12.5px;font-weight:700;display:inline-flex;align-items:center;gap:5px;flex-shrink:0;cursor:pointer}
.pas-upload-submit:disabled{opacity:.5;cursor:not-allowed}
.pas-filter-row{display:flex;gap:6px;overflow-x:auto;flex-shrink:0;padding-bottom:2px}
.pas-f-chip{height:29px;padding:0 11px;border-radius:99px;border:none;background:rgba(15,23,42,.075);color:var(--text-secondary);font-size:12px;font-weight:650;flex-shrink:0;cursor:pointer}
.pas-f-chip.is-active{background:var(--text);color:var(--surface)}
.pas-group-head{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;font-weight:700;color:var(--muted);padding:2px 4px 0}
.pas-node-row{width:100%;border:none;border-top:1px solid var(--hairline);background:transparent;padding:10px 12px;display:flex;align-items:center;gap:10px;text-align:left;cursor:pointer}
.pas-node-row:first-child{border-top:none}
.pas-node-row.is-open{background:var(--primary-soft)}
.pas-node-thumb{width:50px;height:50px;border-radius:10px;overflow:hidden;background:#0f172a;flex-shrink:0;display:flex;align-items:center;justify-content:center;color:#94a3b8}
.pas-node-thumb.is-doc{background:var(--primary-soft);color:var(--primary)}
.pas-node-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.pas-node-info{flex:1;min-width:0}
.pas-node-top{display:flex;align-items:center;gap:6px}
.pas-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;background:#94a3b8}
.pas-dot.is-ok{background:var(--green)}
.pas-dot.is-run{background:var(--amber)}
.pas-dot.is-err{background:var(--red)}
.pas-node-title{font-size:13px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-node-sub{font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-edge-tag{display:inline-flex;align-items:center;gap:3px;margin-top:4px;padding:2px 6px;border-radius:5px;background:var(--subtle);color:var(--text-secondary);font-size:10.5px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-node-detail{background:var(--surface-2);border-top:1px solid var(--border);padding:10px 12px 12px;display:flex;flex-direction:column;gap:8px}
.pas-kv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.pas-kv{background:var(--surface);border:1px solid var(--hairline);border-radius:9px;padding:6px 8px}
.pas-kv-k{font-size:10.5px;color:var(--muted);font-weight:600}
.pas-kv-v{font-size:12px;color:var(--text);font-weight:700;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pas-prompt-box{background:var(--surface);border:1px solid var(--hairline);border-radius:10px;padding:8px 10px;font-size:12px;line-height:1.5;color:var(--text-secondary);word-break:break-word}
.pas-action-grid{display:flex;gap:6px;flex-wrap:wrap}
.pas-sub-btn{flex:1;min-width:72px;height:34px;padding:0 9px;border-radius:9px;border:none;background:var(--subtle);color:var(--text-secondary);font-size:12px;font-weight:650;display:inline-flex;align-items:center;justify-content:center;gap:4px;text-decoration:none;cursor:pointer}
.pas-sub-btn.is-accent{background:var(--primary-soft);color:var(--primary-hover)}
.pas-sub-btn:disabled{opacity:.5;cursor:not-allowed}
.pas-media-frame{position:relative;width:100%;background:#0f172a;overflow:hidden}
.pas-media-frame img{width:100%;max-height:224px;object-fit:cover;display:block}
.pas-media-frame video{width:100%;aspect-ratio:16/9;max-height:230px;object-fit:contain;display:block;background:#0f172a}
.pas-media-badge{position:absolute;top:9px;left:9px;padding:3px 8px;border-radius:99px;background:rgba(15,23,42,.72);color:#f8fafc;font-size:11px;font-weight:650}
.pas-media-ext{position:absolute;top:9px;right:9px;width:30px;height:30px;border-radius:99px;background:rgba(15,23,42,.68);color:#fff;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.pas-media-meta{padding:10px 13px 8px}
.pas-media-actions{padding:0 11px 11px;display:flex;gap:6px;flex-wrap:wrap}
.pas-empty{padding:26px 16px;text-align:center;color:var(--muted);font-size:13px;line-height:1.55}
.pas-proj-row{display:flex;align-items:center;gap:11px;padding:11px 12px;border-top:1px solid var(--hairline)}
.pas-proj-row:first-child{border-top:none}
.pas-proj-row.is-current{background:var(--primary-soft)}
.pas-proj-cover{width:64px;height:46px;border-radius:9px;overflow:hidden;background:var(--subtle);color:var(--muted);display:flex;align-items:center;justify-content:center;flex-shrink:0}
.pas-proj-cover img{width:100%;height:100%;object-fit:cover;display:block}
.pas-footer{flex-shrink:0;background:rgba(255,255,255,.94);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border-top:1px solid rgba(15,23,42,.08);padding:10px 15px calc(14px + var(--safe-bottom,0px));display:flex;gap:9px;align-items:center;z-index:6}
.pas-btn-secondary{height:44px;padding:0 15px;border-radius:12px;border:none;background:var(--subtle);color:var(--text-secondary);font-size:13.5px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex-shrink:0;cursor:pointer}
.pas-btn-primary{flex:1;height:44px;padding:0 16px;border-radius:12px;border:none;background:linear-gradient(180deg,#2563eb,#1d4ed8);color:#fff;font-size:14.5px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:6px;box-shadow:0 4px 12px rgba(37,99,235,.28);cursor:pointer;text-decoration:none}
.pas-btn-secondary:disabled,.pas-btn-primary:disabled{opacity:.48;cursor:not-allowed;box-shadow:none}
:root[data-theme="dark"] #pluginStudioSheet .pa-studio-panel{background:#0b1120}
:root[data-theme="dark"] .pa-studio-chrome,:root[data-theme="dark"] .pas-subheader{background:rgba(11,17,32,.96);border-color:rgba(148,163,184,.14)}
:root[data-theme="dark"] .pa-studio-icon-btn{background:rgba(148,163,184,.14);color:#cbd5e1}
:root[data-theme="dark"] .pas-top-seg{background:rgba(148,163,184,.14)}
:root[data-theme="dark"] .pas-top-seg-btn.is-active{background:#1e293b;color:#f8fafc}
:root[data-theme="dark"] .pas-card{background:#131c2e;border-color:rgba(148,163,184,.13);box-shadow:none}
:root[data-theme="dark"] .pas-mode-bar{background:rgba(15,23,42,.55)}
:root[data-theme="dark"] .pas-canvas-bar{background:#131c2e;border-color:rgba(148,163,184,.15)}
:root[data-theme="dark"] .pas-popover{background:rgba(19,28,46,.97);border-color:rgba(148,163,184,.18)}
:root[data-theme="dark"] .pas-footer{background:rgba(15,23,42,.94);border-color:rgba(148,163,184,.14)}
:root[data-theme="dark"] .pas-seg-group{background:#0b1120}
:root[data-theme="dark"] .pas-seg-item.is-active{background:#1e293b;color:#60a5fa}
:root[data-theme="dark"] .pas-f-chip{background:rgba(148,163,184,.14)}
:root[data-theme="dark"] .pas-switch-track{background:#334155}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]) #pluginStudioSheet .pa-studio-panel{background:#0b1120}
  :root:not([data-theme="light"]) .pa-studio-chrome,:root:not([data-theme="light"]) .pas-subheader{background:rgba(11,17,32,.96);border-color:rgba(148,163,184,.14)}
  :root:not([data-theme="light"]) .pa-studio-icon-btn{background:rgba(148,163,184,.14);color:#cbd5e1}
  :root:not([data-theme="light"]) .pas-top-seg{background:rgba(148,163,184,.14)}
  :root:not([data-theme="light"]) .pas-top-seg-btn.is-active{background:#1e293b;color:#f8fafc}
  :root:not([data-theme="light"]) .pas-card{background:#131c2e;border-color:rgba(148,163,184,.13);box-shadow:none}
  :root:not([data-theme="light"]) .pas-mode-bar{background:rgba(15,23,42,.55)}
  :root:not([data-theme="light"]) .pas-canvas-bar{background:#131c2e;border-color:rgba(148,163,184,.15)}
  :root:not([data-theme="light"]) .pas-popover{background:rgba(19,28,46,.97);border-color:rgba(148,163,184,.18)}
  :root:not([data-theme="light"]) .pas-footer{background:rgba(15,23,42,.94);border-color:rgba(148,163,184,.14)}
  :root:not([data-theme="light"]) .pas-seg-group{background:#0b1120}
  :root:not([data-theme="light"]) .pas-seg-item.is-active{background:#1e293b;color:#60a5fa}
  :root:not([data-theme="light"]) .pas-f-chip{background:rgba(148,163,184,.14)}
  :root:not([data-theme="light"]) .pas-switch-track{background:#334155}
}
@media (pointer:coarse) and (max-width:768px){
  .pas-input,.pas-select,.pas-textarea{font-size:max(16px,1em)!important}
}
`;

function ensureStudioStylesInjected(docRef) {
  if (!docRef || typeof docRef.getElementById !== 'function' || typeof docRef.createElement !== 'function') return;
  if (docRef.getElementById('paStudioV2Styles')) return;
  const styleEl = docRef.createElement('style');
  styleEl.id = 'paStudioV2Styles';
  styleEl.textContent = PA_STUDIO_V2_CSS;
  (docRef.head || docRef.documentElement)?.appendChild?.(styleEl);
}

function stripLeadingEmoji(str = '') {
  return String(str || '').replace(/^(?:[\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D]+\s*)+/u, '').trim() || String(str || '').trim();
}

function parseOptionParts(opt = {}) {
  const rawLabel = String(opt?.label ?? opt?.value ?? '').trim();
  if (opt?.desc) {
    return { title: stripLeadingEmoji(rawLabel), desc: String(opt.desc).trim() };
  }
  const m = rawLabel.match(/^([^（(]+?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m) {
    return { title: stripLeadingEmoji(m[1].trim()), desc: m[2].trim() };
  }
  return { title: stripLeadingEmoji(rawLabel), desc: '' };
}

function isLongSelectField(field) {
  if (!field || field.type !== 'select' || !Array.isArray(field.options) || field.options.length === 0) return false;
  if (field.key === 'model' || field.options.length > 5) return true;
  return field.options.some(o => Boolean(o?.desc) || String(o?.label || '').length > 10);
}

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
  let latestProjectId = '';
  let latestProjectName = '';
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
  const projectMap = new Map();
  const canvasNodeMap = new Map();
  let latestGroups = [];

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
    if (r.project_id) latestProjectId = String(r.project_id);
    if (r.project_name) {
      latestProjectName = String(r.project_name);
    } else if (r.project_id && r.title && /create_project|read_project|project/i.test(String(ev.tool || r.tool || ''))) {
      latestProjectName = String(r.title);
      const pid = String(r.project_id).trim();
      if (pid && !projectMap.has(pid)) {
        projectMap.set(pid, {
          projectId: pid,
          name: String(r.title),
          coverUrl: '',
          projectUrl: String(r.project_url || ''),
          nodeCount: Number(r.count || r.total || 0) || 0,
          updatedAt: Number(ev.at || 0) || 0,
        });
      }
    }
    if (Array.isArray(r.projects)) {
      for (const pr of r.projects) {
        if (!pr || typeof pr !== 'object') continue;
        const pid = String(pr.project_id || pr.uuid || pr.id || '').trim();
        if (!pid) continue;
        projectMap.set(pid, {
          projectId: pid,
          name: String(pr.name || pr.title || pid),
          coverUrl: String(pr.cover_url || pr.coverUrl || ''),
          projectUrl: String(pr.project_url || pr.url || ''),
          nodeCount: Number(pr.node_count || 0) || 0,
          updatedAt: Number(pr.updated_at || 0) || 0,
        });
      }
    }
    if (Array.isArray(r.groups) && r.groups.length > 0) {
      latestGroups = r.groups.filter(g => g && typeof g === 'object').map(g => ({
        groupId: String(g.group_id || g.name || ''),
        name: String(g.name || g.group_id || ''),
        count: Number(g.count || 0) || 0,
      }));
    }
    if (Array.isArray(r.canvas_nodes)) {
      // Latest full canvas read replaces prior node list for the same project so deleted nodes vanish cleanly
      if (r.project_id && r.tool && /read_project/i.test(r.tool)) {
        for (const [k, existing] of canvasNodeMap.entries()) {
          if (!existing.projectId || existing.projectId === String(r.project_id)) {
            canvasNodeMap.delete(k);
          }
        }
      }
      for (const nd of r.canvas_nodes) {
        if (!nd || typeof nd !== 'object') continue;
        const nid = String(nd.node_id || nd.id || '').trim();
        if (!nid) continue;
        canvasNodeMap.set(nid, {
          nodeId: nid,
          name: String(nd.name || nd.title || nid),
          type: String(nd.type || nd.media_type || 'asset').toLowerCase(),
          status: String(nd.status || 'ready').toLowerCase(),
          group: String(nd.group || ''),
          model: String(nd.model || ''),
          prompt: String(nd.prompt || ''),
          resolution: String(nd.resolution || ''),
          aspectRatio: String(nd.aspect_ratio || ''),
          duration: Number(nd.duration || 0) || 0,
          width: Number(nd.width || 0) || 0,
          height: Number(nd.height || 0) || 0,
          mediaUrl: String(nd.media_url || ''),
          thumbUrl: String(nd.thumbnail_url || (String(nd.type || '').toLowerCase() === 'image' ? nd.media_url || '' : '')),
          projectId: String(nd.project_id || r.project_id || latestProjectId || ''),
          upstream: Array.isArray(nd.upstream) ? nd.upstream.map(String) : [],
          downstream: Array.isArray(nd.downstream) ? nd.downstream.map(String) : [],
          at: ev.at || 0,
        });
      }
    }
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
      const isProjectsListTool = /list_projects|list_visual_projects/i.test(String(ev.tool || r.tool || ''));
      for (const it of r.items) {
        if (!it || typeof it !== 'object') continue;
        const itemTypeLower = String(it.type || it.media_type || '').toLowerCase();
        // Route project-list items cleanly into projectMap (never pollute reference assets or canvas nodes!)
        if (itemTypeLower === 'project' || isProjectsListTool) {
          const pid = String(it.project_id || it.uuid || it.asset_id || it.node_id || it.id || '').trim();
          if (pid) {
            projectMap.set(pid, {
              projectId: pid,
              name: String(it.name || it.title || pid),
              coverUrl: String(it.cover_url || it.thumbnail_url || it.thumb_url || ''),
              projectUrl: String(it.project_url || (typeof it.path === 'string' && /^https?:\/\//i.test(it.path) ? it.path : '') || ''),
              nodeCount: Number(it.node_count || 0) || 0,
              updatedAt: Number(it.updated_at || ev.at || 0) || 0,
            });
          }
          continue;
        }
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
              group: String(it.group || ''),
              model: String(it.model || a.model || ''),
              prompt: String(it.prompt || a.prompt || ''),
              resolution: String(it.resolution || a.resolution || ''),
              aspectRatio: String(it.aspect_ratio || a.aspect_ratio || ''),
              duration: Number(it.duration || a.duration || 0) || 0,
              upstream: Array.isArray(it.upstream) ? it.upstream.map(String) : [],
              downstream: Array.isArray(it.downstream) ? it.downstream.map(String) : [],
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
              group: String(it.group || ''),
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
  const finalMedia = [...mediaByUrl.values()].slice(-8).reverse();
  const finalAssets = [...assetMap.values()].slice(-16).reverse();

  // Merge generated media & assets into canvasNodes if they aren't already present,
  // so the Canvas tab is populated immediately even before a dedicated full-canvas read.
  for (const m of finalMedia) {
    if (m.nodeId && !canvasNodeMap.has(m.nodeId)) {
      canvasNodeMap.set(m.nodeId, {
        nodeId: m.nodeId,
        name: m.name,
        type: String(m.type || 'asset').toLowerCase(),
        status: String(m.status || 'succeeded').toLowerCase(),
        group: m.group || '',
        model: m.model || '',
        prompt: m.prompt || '',
        resolution: m.resolution || '',
        aspectRatio: m.aspectRatio || '',
        duration: m.duration || 0,
        width: m.width || 0,
        height: m.height || 0,
        mediaUrl: m.mediaUrl || '',
        thumbUrl: m.thumbUrl || '',
        projectId: m.projectId || latestProjectId || '',
        upstream: Array.isArray(m.upstream) ? m.upstream : [],
        downstream: Array.isArray(m.downstream) ? m.downstream : [],
        at: m.at || 0,
      });
    }
  }
  for (const a of finalAssets) {
    if (a.id && !canvasNodeMap.has(a.id)) {
      canvasNodeMap.set(a.id, {
        nodeId: a.id,
        name: a.name,
        type: String(a.type || 'asset').toLowerCase(),
        status: 'succeeded',
        group: a.group || '',
        model: '',
        prompt: '',
        resolution: '',
        aspectRatio: '',
        duration: 0,
        width: a.width || 0,
        height: a.height || 0,
        mediaUrl: '',
        thumbUrl: a.thumb || '',
        projectId: latestProjectId || '',
        upstream: [],
        downstream: [],
        at: 0,
      });
    }
  }
  if (!latestProjectName && latestProjectId && projectMap.has(latestProjectId)) {
    latestProjectName = projectMap.get(latestProjectId).name;
  }

  return {
    matchedCount: matched.length,
    balance,
    quote,
    latestArgs: quote?.params && Object.keys(quote.params).length > 0 ? quote.params : latestArgs,
    assets: finalAssets,
    media: finalMedia,
    projects: [...projectMap.values()].slice(0, 12),
    canvasNodes: [...canvasNodeMap.values()].slice(0, 32),
    groups: latestGroups,
    latestProjectId,
    latestProjectName,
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
      } else if (f.type === 'select' && Array.isArray(f.options) && f.options.length > 0) {
        // Only inherit fromArgs if it actually exists in this mode's option list (prevents e.g. image
        // model "Lib Image 2.6 Pro" or "2K" from leaking into Video mode as an unmatched value).
        const candidate = fromArgs !== undefined ? String(fromArgs) : '';
        const matchedOpt = candidate
          ? f.options.find(o => String(o.value) === candidate || String(o.value).toLowerCase() === candidate.toLowerCase())
          : null;
        values[f.key] = matchedOpt ? String(matchedOpt.value) : String(f.default ?? f.options[0]?.value ?? '');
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
      activeTab: sameOpen ? (activeStudioState.activeTab || 'create') : 'create',
      menuOpen: false,
      openPickerFieldKey: '',
      uploadExpanded: false,
      canvasSwitcherOpen: false,
      canvasFilter: sameOpen ? (activeStudioState.canvasFilter || 'all') : 'all',
      expandedNodeId: sameOpen ? (activeStudioState.expandedNodeId || '') : '',
      newCanvasName: '',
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
    return [
      st.hostId,
      hostOnline ? 1 : 0,
      ctx.plugin?.enabled !== false ? 1 : 0,
      st.modeId,
      st.activeTab || 'create',
      st.menuOpen ? 1 : 0,
      st.openPickerFieldKey || '',
      st.uploadExpanded ? 1 : 0,
      st.canvasSwitcherOpen ? 1 : 0,
      st.canvasFilter || 'all',
      st.expandedNodeId || '',
      st.uploading ? 1 : 0,
      st.submitting ? 1 : 0,
      st.uploadTargetId,
      st.selectedAssetIds.size,
      computePaTelemetrySig(ctx.plugin, ctx.session),
      telemetry.media.length,
      telemetry.assets.length,
      telemetry.canvasNodes.length,
      telemetry.projects.length,
      telemetry.latestProjectId || '',
      prereqSig,
    ].join(':');
  }

  function renderPluginStudioSheetBody() {
    ensureStudioStylesInjected(documentRef);
    const bodyEl = documentRef?.getElementById('pluginStudioBody');
    const titleEl = documentRef?.getElementById('pluginStudioTitle');
    const topActionsEl = documentRef?.getElementById('pluginStudioTopActions');
    if (!bodyEl || !activeStudioState) return;
    ensureStudioFocusOutFlushBound();
    deferredStudioRender = false;
    const ctx = getActiveStudioContext();
    if (!ctx?.plugin || !ctx.plugin.studioPanel || ctx.plugin.enabled === false) {
      if (topActionsEl) topActionsEl.innerHTML = '';
      bodyEl.innerHTML = `<div class="pas-scroll"><div class="pas-card"><div class="pas-empty">插件已停用或未同步配置。</div></div></div>`;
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
    const hasCanvasFeature = Boolean(
      panel.supportsCanvas
      || telemetry.canvasNodes.length > 0
      || telemetry.projects.length > 0
      || telemetry.latestProjectUrl,
    );
    const hasGalleryTab = Boolean(
      hasCanvasFeature
      || telemetry.media.length > 0
      || galleryActions.length > 0
      || uploadTargets.length > 0,
    );
    const showTabs = hasCanvasFeature || hasGalleryTab;
    const activeTab = !showTabs
      ? 'create'
      : (st.activeTab === 'canvas' && hasCanvasFeature)
        ? 'canvas'
        : (st.activeTab === 'gallery' && hasGalleryTab)
          ? 'gallery'
          : 'create';

    if (titleEl) {
      titleEl.textContent = stripLeadingEmoji(panel.title || plugin.name);
      applyLangSafe(titleEl, getLangPref());
    }
    if (topActionsEl) {
      topActionsEl.innerHTML = quickActions.length > 0
        ? `<button type="button" class="pa-studio-icon-btn ${st.menuOpen ? 'is-active' : ''}" aria-label="More actions" onclick="togglePluginStudioMenu()">${PAS_ICONS.more}</button>`
        : '';
    }

    const safeProjectWebUrl = telemetry.latestProjectUrl ? safeExternalHref(telemetry.latestProjectUrl) : '';
    const canvasLabel = telemetry.latestProjectName
      || (telemetry.latestProjectId ? `画布 ${telemetry.latestProjectId.slice(0, 8)}` : '当前画布');
    const canvasCount = telemetry.canvasNodes.length;

    // Top sticky subheader: Active Canvas Bar (when plugin uses canvas/projects) + Segmented Tabs
    const canvasBarHtml = hasCanvasFeature
      ? `<div class="pas-canvas-bar ${st.canvasSwitcherOpen ? 'is-open' : ''}">
           <button type="button" class="pas-canvas-trigger" onclick="togglePluginStudioCanvasSwitcher()">
             ${PAS_ICONS.folder}
             <span class="pas-canvas-name">${esc(canvasLabel)}</span>
             <span class="pas-canvas-meta">${canvasCount > 0 ? `· ${canvasCount} 节点 ` : ''}${st.canvasSwitcherOpen ? '▴' : '▾'}</span>
           </button>
           ${safeProjectWebUrl ? `<a href="${esc(safeProjectWebUrl)}" target="_blank" rel="noopener noreferrer" class="pas-web-link">网页画布 ${PAS_ICONS.ext}</a>` : ''}
         </div>`
      : '';

    const tabCount = hasCanvasFeature ? 3 : 2;
    const tabsHtml = showTabs
      ? `<div class="pas-top-seg" style="--pas-tabs:${tabCount};">
           <button type="button" class="pas-top-seg-btn ${activeTab === 'create' && !st.canvasSwitcherOpen ? 'is-active' : ''}" onclick="setPluginStudioTab('create')">创作</button>
           ${hasCanvasFeature ? `<button type="button" class="pas-top-seg-btn ${activeTab === 'canvas' || st.canvasSwitcherOpen ? 'is-active' : ''}" onclick="setPluginStudioTab('canvas')">画布${canvasCount > 0 ? `<span class="pas-count-pill">${canvasCount}</span>` : ''}</button>` : ''}
           <button type="button" class="pas-top-seg-btn ${activeTab === 'gallery' && !st.canvasSwitcherOpen ? 'is-active' : ''}" onclick="setPluginStudioTab('gallery')">作品库${telemetry.media.length > 0 ? `<span class="pas-count-pill">${telemetry.media.length}</span>` : ''}</button>
         </div>`
      : '';

    const subheaderHtml = (canvasBarHtml || tabsHtml)
      ? `<div class="pas-subheader">${canvasBarHtml}${tabsHtml}</div>`
      : '';

    const popoverHtml = st.menuOpen && quickActions.length > 0
      ? `<div class="pas-popover-mask" onclick="togglePluginStudioMenu()"></div><div class="pas-popover" data-pa-studio-menu="1">
           ${quickActions.map((qa, idx) => `<button type="button" class="pas-popover-item" data-studio-submit-btn="1" ${!hostOnline || !session || st.submitting ? 'disabled' : ''} onclick="runPluginStudioQuickAction(${idx})"><span>${esc(stripLeadingEmoji(qa.label))}</span></button>`).join('')}
         </div>`
      : '';

    // Shared banners (external plugin banner, prerequisite warnings, billing balance banner)
    const showBalance = panel.showBalanceBanner !== false;
    const balanceBannerHtml = showBalance
      ? `<div id="pluginStudioBalanceMount">${renderBalanceBannerInnerHtml(telemetry, panel)}</div>`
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
        ? `<div data-pa-ext-banner="connected" class="pas-card" style="padding:9px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:rgba(16,185,129,0.10);border-color:rgba(16,185,129,0.30);">
             <span style="font-size:12px;font-weight:700;color:var(--green,#15803d);">🟢 外部服务已连接</span>
             <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
               ${canRecallPanel ? `<button type="button" class="pas-mini-btn" onclick="refreshPluginStudioExternalPanel()">📡 召回控制面板</button>` : ''}
               ${safeExtWebUrl && panel.openWebLabel ? `<a href="${esc(safeExtWebUrl)}" target="_blank" rel="noopener noreferrer" class="pas-mini-btn" style="text-decoration:none;">${esc(panel.openWebLabel)}</a>` : ''}
             </div>
           </div>`
        : `<div data-pa-ext-banner="disconnected" class="pas-card" style="padding:9px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:rgba(245,158,11,0.11);border-color:rgba(245,158,11,0.36);">
             <span style="font-size:12px;font-weight:600;color:var(--amber,#b45309);flex:1;min-width:160px;">${!extPlugin ? '⚠️ 未配置外部接力服务（当前仅单机对话模式，不会自动跨电脑切换）' : !extPlugin.enabled ? '⚠️ 外部接力服务已停用（当前仅单机对话模式，不会自动跨电脑切换）' : '🟡 外部接力服务暂未连通（当前仅单机对话模式，不会自动跨电脑切换）'}</span>
             <button type="button" class="pas-mini-btn" onclick="openPluginManageFromStudio()">⚙️ 去配置</button>
           </div>`)
      : '';
    const prereqStudioHtml = renderPrerequisiteChecksHtml(plugin.prerequisiteChecks, {
      hostId: host?.hostId || st.hostId,
      pluginId: plugin.id,
      hostOnline,
      mode: 'studio',
    });

    const canUseExternalAction = Boolean(activeMode?.actionId && extConnected && typeof executeExternalPluginAction === 'function');
    const isFallbackPromptMode = Boolean(expectsExternal && activeMode?.actionId && !extConnected);
    const disabledExec = (!canUseExternalAction && (!hostOnline || !session)) || st.submitting || st.uploading;

    // ==================== VIEW 0: CANVAS SWITCHER ====================
    let scrollInnerHtml = '';
    let footerInnerHtml = '';

    if (st.canvasSwitcherOpen && hasCanvasFeature) {
      const canListProjects = Boolean(panel.canvasListPrompt || quickActions.some(q => /list_projects|画布/i.test(q.prompt || q.label || '')));
      const canCreateCanvas = Boolean(panel.canvasCreatePromptTemplate);
      scrollInnerHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:2px 4px;">
          <span style="font-size:12px;font-weight:700;color:var(--muted);">切换画布${telemetry.projects.length > 0 ? `（共 ${telemetry.projects.length} 张）` : ''}</span>
          ${canListProjects ? `<button type="button" class="pas-mini-btn" data-studio-submit-btn="1" ${disabledExec ? 'disabled' : ''} onclick="refreshPluginStudioProjectList()">${PAS_ICONS.refresh} 刷新列表</button>` : ''}
        </div>
        <div class="pas-card">
          ${telemetry.projects.length > 0 ? telemetry.projects.map(pr => {
            const isCur = Boolean(telemetry.latestProjectId && pr.projectId === telemetry.latestProjectId);
            const safeCover = pr.coverUrl ? safeExternalHref(pr.coverUrl) : '';
            return `
              <div class="pas-proj-row ${isCur ? 'is-current' : ''}">
                <div class="pas-proj-cover">${safeCover ? `<img src="${esc(safeCover)}" alt="${esc(pr.name)}" loading="lazy" />` : PAS_ICONS.folder}</div>
                <div class="pas-node-info">
                  <div class="pas-node-title">${esc(pr.name)}</div>
                  <div class="pas-node-sub">${isCur ? '当前已绑定 · ' : ''}${esc(pr.projectId.slice(0, 8))}${pr.nodeCount > 0 ? ` · ${pr.nodeCount} 节点` : ''}</div>
                </div>
                ${isCur
                  ? `<span class="pas-check-dot">✓</span>`
                  : `<button type="button" class="pas-mini-btn" data-studio-submit-btn="1" ${disabledExec ? 'disabled' : ''} onclick="switchPluginStudioCanvas('${escJsStr(pr.projectId)}', '${escJsStr(pr.name)}')">切换</button>`}
              </div>
            `;
          }).join('') : `<div class="pas-empty">暂无画布列表，点右上角「刷新列表」从账号同步。</div>`}
        </div>
        ${canCreateCanvas ? `
          <div class="pas-card">
            <div class="pas-card-head">
              <div>
                <div class="pas-card-title">新建空白画布</div>
                <div style="font-size:11px;color:var(--muted);margin-top:2px;">创建并自动绑定到当前对话目录</div>
              </div>
            </div>
            <div class="pas-upload-box" style="border-top:none;padding-top:0;background:transparent;">
              <div class="pas-upload-row">
                <input type="text" class="pas-input" value="${esc(st.newCanvasName || '')}" placeholder="输入新画布名称" oninput="onPluginStudioNewCanvasNameChange(this.value)" />
                <button type="button" class="pas-upload-submit" data-studio-submit-btn="1" ${disabledExec ? 'disabled' : ''} onclick="createPluginStudioCanvas()">${PAS_ICONS.plus} 新建</button>
              </div>
            </div>
          </div>
        ` : ''}
      `;
      footerInnerHtml = `<button type="button" class="pas-btn-secondary" style="flex:1;" onclick="togglePluginStudioCanvasSwitcher()">返回当前画布节点</button>`;
    } else if (activeTab === 'canvas' && hasCanvasFeature) {
      // ==================== VIEW 1: FULL CANVAS INSPECTOR TAB ====================
      const allNodes = telemetry.canvasNodes;
      const countOf = fn => allNodes.filter(fn).length;
      const isTextLike = t => t === 'text' || t === 'script' || t === 'storyboard';
      const filteredNodes = allNodes.filter(n => {
        if (st.canvasFilter === 'video') return n.type === 'video';
        if (st.canvasFilter === 'image') return n.type === 'image';
        if (st.canvasFilter === 'text') return isTextLike(n.type);
        if (st.canvasFilter === 'audio') return n.type === 'audio';
        return true;
      });
      // Group nodes cleanly while preserving order
      const buckets = new Map();
      for (const n of filteredNodes) {
        const gKey = n.group || '未分组';
        if (!buckets.has(gKey)) buckets.set(gKey, []);
        buckets.get(gKey).push(n);
      }

      const filtersHtml = `
        <div class="pas-filter-row">
          <button type="button" class="pas-f-chip ${st.canvasFilter === 'all' ? 'is-active' : ''}" onclick="setPluginStudioCanvasFilter('all')">全部 ${allNodes.length}</button>
          ${countOf(n => n.type === 'video') > 0 ? `<button type="button" class="pas-f-chip ${st.canvasFilter === 'video' ? 'is-active' : ''}" onclick="setPluginStudioCanvasFilter('video')">视频 ${countOf(n => n.type === 'video')}</button>` : ''}
          ${countOf(n => n.type === 'image') > 0 ? `<button type="button" class="pas-f-chip ${st.canvasFilter === 'image' ? 'is-active' : ''}" onclick="setPluginStudioCanvasFilter('image')">图片 ${countOf(n => n.type === 'image')}</button>` : ''}
          ${countOf(n => isTextLike(n.type)) > 0 ? `<button type="button" class="pas-f-chip ${st.canvasFilter === 'text' ? 'is-active' : ''}" onclick="setPluginStudioCanvasFilter('text')">文本/剧本 ${countOf(n => isTextLike(n.type))}</button>` : ''}
          ${countOf(n => n.type === 'audio') > 0 ? `<button type="button" class="pas-f-chip ${st.canvasFilter === 'audio' ? 'is-active' : ''}" onclick="setPluginStudioCanvasFilter('audio')">音频 ${countOf(n => n.type === 'audio')}</button>` : ''}
        </div>
      `;

      const groupsHtml = filteredNodes.length > 0
        ? [...buckets.entries()].map(([gName, nodes]) => `
            <div class="pas-group-head">
              <span>${gName === '未分组' ? '未分组节点' : `分组 · ${esc(gName)}`}</span>
              <span>${nodes.length} 节点</span>
            </div>
            <div class="pas-card">
              ${nodes.map(nd => {
                const isOpen = st.expandedNodeId === nd.nodeId;
                const safeThumb = nd.thumbUrl ? safeExternalHref(nd.thumbUrl) : '';
                const safeMedia = nd.mediaUrl ? safeExternalHref(nd.mediaUrl) : '';
                const statusClass = nd.status === 'running' ? 'is-run' : nd.status === 'failed' || nd.status === 'timeout' ? 'is-err' : 'is-ok';
                const statusText = nd.status === 'running' ? '生成中' : nd.status === 'failed' ? '失败' : nd.status === 'succeeded' ? '已完成' : '待执行';
                const dims = nd.width && nd.height ? `${nd.width}×${nd.height}` : '';
                const subParts = [
                  nd.model || (isTextLike(nd.type) ? '文本/分镜节点' : nd.type === 'video' ? '视频节点' : nd.type === 'image' ? '图片节点' : '资源节点'),
                  nd.resolution || dims,
                  nd.aspectRatio,
                  nd.duration > 0 ? `${nd.duration}s` : '',
                  nd.status === 'running' ? statusText : '',
                ].filter(Boolean);
                const thumbHtml = safeThumb
                  ? `<div class="pas-node-thumb"><img src="${esc(safeThumb)}" alt="${esc(nd.name)}" loading="lazy" /></div>`
                  : `<div class="pas-node-thumb ${isTextLike(nd.type) ? 'is-doc' : ''}">${nd.type === 'video' ? PAS_ICONS.film : isTextLike(nd.type) ? PAS_ICONS.doc : nd.type === 'audio' ? PAS_ICONS.audio : PAS_ICONS.image}</div>`;
                const isRef = st.selectedAssetIds.has(nd.nodeId);
                return `
                  <button type="button" class="pas-node-row ${isOpen ? 'is-open' : ''}" data-pa-canvas-node="${esc(nd.nodeId)}" onclick="togglePluginStudioCanvasNode('${escJsStr(nd.nodeId)}')">
                    ${thumbHtml}
                    <div class="pas-node-info">
                      <div class="pas-node-top">
                        <span class="pas-dot ${statusClass}"></span>
                        <span class="pas-node-title">${esc(nd.name)}</span>
                      </div>
                      <div class="pas-node-sub">${esc(subParts.join(' · '))}</div>
                      ${nd.upstream.length > 0 ? `<div class="pas-edge-tag">${PAS_ICONS.link} 上游：${esc(nd.upstream.join('、'))}</div>` : ''}
                    </div>
                    <span style="color:var(--muted);flex-shrink:0;">${isOpen ? PAS_ICONS.chevronDown : PAS_ICONS.chevron}</span>
                  </button>
                  ${isOpen ? `
                    <div class="pas-node-detail">
                      <div class="pas-kv-grid">
                        <div class="pas-kv"><div class="pas-kv-k">节点 ID</div><div class="pas-kv-v">${esc(nd.nodeId)}</div></div>
                        <div class="pas-kv"><div class="pas-kv-k">${nd.downstream.length > 0 ? '下游已连线' : '状态'}</div><div class="pas-kv-v">${esc(nd.downstream.length > 0 ? nd.downstream.join('、') : statusText)}</div></div>
                      </div>
                      ${nd.prompt ? `<div class="pas-prompt-box"><strong style="color:var(--text);">提示词：</strong>${esc(nd.prompt)}</div>` : ''}
                      <div class="pas-action-grid">
                        ${(nd.prompt || nd.model) ? `<button type="button" class="pas-sub-btn is-accent" onclick="reusePluginStudioCanvasNode('${escJsStr(nd.nodeId)}')">复用参数去创作</button>` : ''}
                        ${(nd.type === 'image' || nd.type === 'video' || nd.type === 'audio') ? `<button type="button" class="pas-sub-btn ${isRef ? 'is-accent' : ''}" onclick="togglePluginStudioAsset('${escJsStr(nd.nodeId)}')">${isRef ? '✓ 已作参考' : '设为参考'}</button>` : ''}
                        ${safeMedia ? `<a href="${esc(safeMedia)}" target="_blank" rel="noopener noreferrer" class="pas-sub-btn">${nd.type === 'video' ? '原片' : '原图'} ${PAS_ICONS.ext}</a>` : ''}
                      </div>
                    </div>
                  ` : ''}
                `;
              }).join('')}
            </div>
          `).join('')
        : `<div class="pas-card"><div class="pas-empty">暂无已同步画布节点，点下方「刷新完整画布」立即拉取。</div></div>`;

      scrollInnerHtml = `${prereqStudioHtml}${filtersHtml}${groupsHtml}`;
      footerInnerHtml = `
        <button type="button" class="pas-btn-secondary" style="${safeProjectWebUrl ? '' : 'flex:1;'}" data-studio-submit-btn="1" ${disabledExec ? 'disabled' : ''} onclick="refreshPluginStudioCanvas()">${PAS_ICONS.refresh} 刷新完整画布</button>
        ${safeProjectWebUrl ? `<a href="${esc(safeProjectWebUrl)}" target="_blank" rel="noopener noreferrer" class="pas-btn-primary">在官方网页打开 ${PAS_ICONS.ext}</a>` : ''}
      `;
    } else if (activeTab === 'gallery' && hasGalleryTab) {
      // ==================== VIEW 2: MEDIA GALLERY TAB ====================
      const cardsHtml = telemetry.media.length > 0
        ? telemetry.media.slice(0, 8).map((m, idx) => {
            const safeUrl = safeExternalHref(m.mediaUrl);
            const safeThumb = m.thumbUrl ? safeExternalHref(m.thumbUrl) : '';
            const isVideo = String(m.type || '').toLowerCase() === 'video' || /\.(mp4|mov|webm|m4v)(\?|$)/i.test(m.mediaUrl || '');
            const mediaKind = isVideo ? 'video' : (String(m.type || '').toLowerCase() === 'audio' ? 'audio' : 'image');
            const dims = m.width && m.height ? `${m.width}×${m.height}` : '';
            const badgeText = [isVideo ? '视频' : mediaKind === 'audio' ? '音频' : '图片', m.resolution || dims, m.duration > 0 ? `${m.duration}s` : ''].filter(Boolean).join(' · ');
            const subLine = [m.model, m.aspectRatio, m.group].filter(Boolean).join(' · ');
            const isRef = Boolean(m.nodeId && st.selectedAssetIds.has(m.nodeId));
            // Filter galleryActions strictly by mediaTypes so images NEVER show video-only buttons!
            const matchingActions = galleryActions
              .map((act, aIdx) => ({ act, aIdx }))
              .filter(({ act }) => !Array.isArray(act.mediaTypes) || act.mediaTypes.length === 0 || act.mediaTypes.includes(mediaKind));

            let mediaFrameHtml = '';
            if (isVideo && safeUrl) {
              mediaFrameHtml = `
                <div class="pas-media-frame">
                  <video controls playsinline webkit-playsinline preload="metadata" ${safeThumb ? `poster="${esc(safeThumb)}"` : ''} src="${esc(safeUrl)}"></video>
                  ${badgeText ? `<span class="pas-media-badge">${esc(badgeText)}</span>` : ''}
                  <a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" class="pas-media-ext" aria-label="Open media">${PAS_ICONS.ext}</a>
                </div>`;
            } else if (safeThumb || safeUrl) {
              const imgSrc = safeThumb || safeUrl;
              const imgTag = `<img src="${esc(imgSrc)}" alt="${esc(m.name)}" loading="lazy" />`;
              mediaFrameHtml = `
                <div class="pas-media-frame">
                  ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;">${imgTag}</a>` : imgTag}
                  ${badgeText ? `<span class="pas-media-badge">${esc(badgeText)}</span>` : ''}
                  ${safeUrl ? `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" class="pas-media-ext" aria-label="Open media">${PAS_ICONS.ext}</a>` : ''}
                </div>`;
            }
            return `
              <div class="pas-card" data-pa-media-card="${idx}">
                ${mediaFrameHtml}
                <div class="pas-media-meta">
                  <div class="pas-node-title">${esc(m.name)}</div>
                  ${subLine ? `<div class="pas-node-sub">${esc(subLine)}</div>` : ''}
                </div>
                <div class="pas-media-actions">
                  ${m.nodeId ? `<button type="button" class="pas-sub-btn ${isRef ? 'is-accent' : ''}" onclick="togglePluginStudioAsset('${escJsStr(m.nodeId)}')">${isRef ? '✓ 已作参考' : '设为参考'}</button>` : ''}
                  ${matchingActions.map(({ act, aIdx }, pos) => `<button type="button" data-studio-submit-btn="1" class="pas-sub-btn ${pos === 0 && isVideo ? 'is-accent' : ''}" ${st.submitting ? 'disabled' : ''} onclick="runPluginStudioGalleryAction(${aIdx}, ${idx})">${esc(stripLeadingEmoji(act.label))}</button>`).join('')}
                </div>
              </div>
            `;
          }).join('')
        : `<div class="pas-card"><div class="pas-empty">暂无生成作品，可在「创作」页发起生成或点下方刷新画布。</div></div>`;

      scrollInnerHtml = `${prereqStudioHtml}${cardsHtml}`;
      footerInnerHtml = `<button type="button" class="pas-btn-secondary" style="flex:1;" data-studio-submit-btn="1" ${disabledExec ? 'disabled' : ''} onclick="refreshPluginStudioCanvas()">${PAS_ICONS.refresh} 刷新画布最新成片</button>`;
    } else {
      // ==================== VIEW 3: CREATE TAB (CLEAN 1-SCREEN STUDIO) ====================
      const activeFields = activeMode?.fields || [];
      const longSelectFields = activeFields.filter(isLongSelectField);
      const shortSelectFields = activeFields.filter(f => f.type === 'select' && !isLongSelectField(f));
      const toggleFields = activeFields.filter(f => f.type === 'toggle');
      const otherFields = activeFields.filter(f => f.type !== 'select' && f.type !== 'toggle');

      // Card 1: Mode Switcher + Long Selectors (e.g., Model Picker Row)
      const modeBarHtml = modes.length > 1
        ? `<div class="pas-mode-bar" style="--pas-modes:${Math.min(3, modes.length)};">
             ${modes.map(m => {
               const active = m.id === activeMode?.id;
               const mIcon = /video|视频/i.test(`${m.id} ${m.label}`) ? PAS_ICONS.film : /image|图/i.test(`${m.id} ${m.label}`) ? PAS_ICONS.image : '';
               return `<button type="button" class="pas-mode-btn ${active ? 'is-active' : ''}" onclick="onPluginStudioModeChange('${escJsStr(m.id)}')">${mIcon}<span>${esc(stripLeadingEmoji(m.label))}</span></button>`;
             }).join('')}
           </div>`
        : '';

      const longSelectHtml = longSelectFields.map((f, idx) => {
        const curVal = String(fieldValues[f.key] ?? '');
        const curOpt = (f.options || []).find(o => String(o.value) === curVal) || f.options?.[0] || { value: curVal, label: curVal };
        const parts = parseOptionParts(curOpt);
        const isPickerOpen = st.openPickerFieldKey === f.key;
        const needsDivider = modes.length > 1 || idx > 0;
        return `
          <div class="${needsDivider ? 'pas-row-divider' : ''}">
            <button type="button" class="pas-model-row" data-pa-picker-row="${esc(f.key)}" onclick="togglePluginStudioModelPicker('${escJsStr(f.key)}')">
              <span class="pas-field-k">${esc(stripLeadingEmoji(f.label))}</span>
              <span class="pas-model-val">
                <span class="pas-model-stack">
                  <div class="pas-model-name">${esc(parts.title)}</div>
                  ${parts.desc ? `<div class="pas-model-tag">${esc(parts.desc)}</div>` : ''}
                </span>
                <span style="color:var(--muted);flex-shrink:0;">${isPickerOpen ? PAS_ICONS.chevronDown : PAS_ICONS.chevron}</span>
              </span>
            </button>
            ${isPickerOpen ? `
              <div class="pas-picker-list">
                ${(f.options || []).map(opt => {
                  const optParts = parseOptionParts(opt);
                  const selected = String(opt.value) === curVal;
                  return `
                    <button type="button" class="pas-picker-opt ${selected ? 'is-selected' : ''}" onclick="selectPluginStudioPickerOption('${escJsStr(f.key)}', '${escJsStr(opt.value)}')">
                      <div style="min-width:0;flex:1;">
                        <div class="pas-picker-title">${esc(optParts.title)}</div>
                        ${optParts.desc ? `<div class="pas-picker-sub">${esc(optParts.desc)}</div>` : ''}
                      </div>
                      ${selected ? `<span class="pas-check-dot">✓</span>` : ''}
                    </button>
                  `;
                }).join('')}
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      const card1Html = (modeBarHtml || longSelectHtml)
        ? `<div class="pas-card">${modeBarHtml}${longSelectHtml}</div>`
        : '';

      // Card 2: Compact Segmented Parameters + iOS Toggle Switches + Session/Text Inputs
      const shortSelectHtml = shortSelectFields.length > 0
        ? `<div class="pas-param-block">
             ${shortSelectFields.map(f => {
               const curVal = String(fieldValues[f.key] ?? '');
               const cols = Math.max(2, Math.min(5, (f.options || []).length));
               return `
                 <div class="pas-param-line">
                   <span class="pas-param-label">${esc(stripLeadingEmoji(f.label))}</span>
                   <div class="pas-seg-group" style="--pas-cols:${cols};">
                     ${(f.options || []).map(opt => {
                       const active = String(opt.value) === curVal;
                       const shortTxt = parseOptionParts(opt).title;
                       return `<button type="button" class="pas-seg-item ${active ? 'is-active' : ''}" onclick="onPluginStudioFieldChange('${escJsStr(f.key)}', '${escJsStr(opt.value)}')">${esc(shortTxt)}</button>`;
                     }).join('')}
                   </div>
                 </div>
               `;
             }).join('')}
           </div>`
        : '';

      const otherFieldsHtml = otherFields.map((f, idx) => {
        const curVal = fieldValues[f.key];
        const divider = shortSelectFields.length > 0 || idx > 0 ? 'pas-row-divider' : '';
        if (f.type === 'session_select') {
          return `
            <div class="pas-field-wrap ${divider}">
              <span class="pas-field-k">${esc(f.label)}</span>
              <select class="pas-select" onchange="onPluginStudioFieldChange('${escJsStr(f.key)}', this.value)">
                ${selectableSessions.length > 0
                  ? selectableSessions.map(s => `<option value="${esc(s.value)}" ${String(curVal ?? '') === s.value ? 'selected' : ''}>${esc(s.label)}</option>`).join('')
                  : '<option value="">（当前无匹配会话）</option>'}
              </select>
            </div>
          `;
        }
        return `
          <div class="pas-field-wrap ${divider}">
            <span class="pas-field-k">${esc(f.label)}</span>
            <input class="pas-input" type="${f.type === 'number' ? 'number' : 'text'}" value="${esc(curVal ?? '')}" oninput="onPluginStudioFieldChange('${escJsStr(f.key)}', this.value)" />
          </div>
        `;
      }).join('');

      const togglesHtml = toggleFields.map((f, idx) => {
        const checked = Boolean(fieldValues[f.key]);
        const divider = shortSelectFields.length > 0 || otherFields.length > 0 || idx > 0 ? 'pas-row-divider' : '';
        return `
          <label class="pas-toggle-row ${divider}">
            <span class="pas-toggle-label">${/audio|sound|音/i.test(`${f.key} ${f.label}`) ? PAS_ICONS.audio : ''}<span>${esc(stripLeadingEmoji(f.label))}</span></span>
            <span class="pas-switch">
              <input type="checkbox" ${checked ? 'checked' : ''} onchange="onPluginStudioFieldChange('${escJsStr(f.key)}', this.checked)" />
              <span class="pas-switch-track"></span>
            </span>
          </label>
        `;
      }).join('');

      const card2Html = (shortSelectHtml || otherFieldsHtml || togglesHtml)
        ? `<div class="pas-card">${shortSelectHtml}${otherFieldsHtml}${togglesHtml}</div>`
        : '';

      // Card 3: Reference Assets Strip + On-Demand Upload Drawer
      const showAssetsCard = (panel.supportsAssetLibrary !== false && telemetry.assets.length > 0) || uploadTargets.length > 0;
      const assetsCardHtml = showAssetsCard
        ? `<div class="pas-card">
             <div class="pas-card-head">
               <div style="display:flex;align-items:center;gap:6px;">
                 <span class="pas-card-title">参考素材</span>
                 ${st.selectedAssetIds.size > 0 ? `<span class="pas-count-pill">已选 ${st.selectedAssetIds.size}</span>` : ''}
               </div>
               ${uploadTargets.length > 0 ? `<button type="button" class="pas-mini-btn" onclick="togglePluginStudioUploadDrawer()">${PAS_ICONS.upload} 上传素材</button>` : ''}
             </div>
             <div class="pas-asset-strip">
               ${telemetry.assets.map(a => {
                 const picked = st.selectedAssetIds.has(a.id);
                 const safeThumb = a.thumb ? safeExternalHref(a.thumb) : '';
                 const isVideoAsset = String(a.type || '').toLowerCase() === 'video' || /\.(mp4|mov|webm|m4v)$/i.test(a.name || '');
                 const dimText = a.width && a.height ? `${a.width}×${a.height}` : '';
                 return `
                   <button type="button" class="pas-asset-tile ${picked ? 'is-picked' : ''}" data-pa-asset-card="${esc(a.id)}" onclick="togglePluginStudioAsset('${escJsStr(a.id)}')">
                     ${safeThumb ? `<img src="${esc(safeThumb)}" alt="${esc(a.name)}" loading="lazy" />` : `<div class="pas-asset-fallback">${isVideoAsset ? PAS_ICONS.film : PAS_ICONS.image}<span>${dimText ? esc(dimText) : (isVideoAsset ? '视频' : '图片')}</span></div>`}
                     <span class="pas-asset-badge">${picked ? '✓' : '○'}</span>
                     <span class="pas-asset-scrim">${esc(a.name)}</span>
                   </button>
                 `;
               }).join('')}
               ${uploadTargets.length > 0 ? `
                 <button type="button" class="pas-asset-add" onclick="togglePluginStudioUploadDrawer()">
                   ${PAS_ICONS.upload}
                   <span>传图 / MP4 / 音频</span>
                 </button>
               ` : ''}
             </div>
             ${uploadTargets.length > 0 && st.uploadExpanded ? `
               <div class="pas-upload-box">
                 ${uploadTargets.length > 1 ? `
                   <div class="pas-seg-group" style="--pas-cols:${Math.min(4, uploadTargets.length)};">
                     ${uploadTargets.map(t => `<button type="button" class="pas-seg-item ${t.id === activeUploadTarget?.id ? 'is-active' : ''}" onclick="selectPluginStudioUploadTarget('${escJsStr(t.id)}')">${esc(stripLeadingEmoji(t.label))}</button>`).join('')}
                   </div>
                 ` : ''}
                 <div class="pas-upload-row">
                   <input type="text" class="pas-input" value="${esc(st.uploadFolder || '')}" placeholder="分组（如 参考素材）" oninput="onPluginStudioUploadFolderChange(this.value)" />
                   <input type="file" id="pluginStudioFileInput" accept="${esc(activeUploadTarget?.accept || 'image/*')}" style="display:none;" onchange="onPluginStudioFileSelected(this)" />
                   <button type="button" class="pas-upload-submit" ${!hostOnline || !session || st.uploading || st.submitting ? 'disabled' : ''} onclick="triggerPluginStudioFilePicker()">
                     ${st.uploading ? '⏳ 上传中…' : `${PAS_ICONS.upload} 选文件`}
                   </button>
                 </div>
               </div>
             ` : (uploadTargets.length > 0 ? `<input type="file" id="pluginStudioFileInput" accept="${esc(activeUploadTarget?.accept || 'image/*')}" style="display:none;" onchange="onPluginStudioFileSelected(this)" />` : '')}
           </div>`
        : '';

      // Card 4: Clean Prompt Editor
      const promptLabelText = stripLeadingEmoji(panel.promptLabel || '画面描述 / 提示词');
      const promptPlaceholderText = panel.promptPlaceholder || '输入画面描述、运镜或任务要求…';
      const promptCardHtml = `
        <div class="pas-card">
          <div class="pas-card-head">
            <span class="pas-card-title">${esc(promptLabelText)}</span>
            ${st.prompt ? `<button type="button" class="pas-text-btn" onclick="clearPluginStudioPrompt()">清空</button>` : ''}
          </div>
          <div style="padding:0 13px 12px;">
            <textarea class="pas-textarea" rows="3" placeholder="${esc(promptPlaceholderText)}" oninput="onPluginStudioPromptChange(this.value)">${esc(st.prompt || '')}</textarea>
          </div>
        </div>
      `;

      scrollInnerHtml = `
        ${!session && !canUseExternalAction ? `<div class="pas-card" style="padding:10px 12px;font-size:12px;color:var(--muted);">💡 请先打开一个对话会话，再从面板直接发送指令执行。</div>` : ''}
        ${openWebHtml}
        ${prereqStudioHtml}
        ${balanceBannerHtml}
        ${card1Html}
        ${card2Html}
        ${assetsCardHtml}
        ${promptCardHtml}
      `;

      const quoteBtnLabel = activeMode?.quoteLabel ? stripLeadingEmoji(activeMode.quoteLabel) : '核对参数';
      const execBtnLabel = isFallbackPromptMode
        ? '仅在当前对话发给 AI（未连跨机服务）'
        : (activeMode?.executeLabel || '确认执行');
      footerInnerHtml = `
        ${activeMode?.quotePromptTemplate ? `<button type="button" data-studio-submit-btn="1" class="pas-btn-secondary" ${disabledExec ? 'disabled' : ''} onclick="runPluginStudioQuote()">${st.submitting ? '⏳ 发送中…' : esc(quoteBtnLabel)}</button>` : ''}
        ${(activeMode?.executePromptTemplate || canUseExternalAction) ? `<button type="button" data-studio-submit-btn="1" class="pas-btn-primary" ${disabledExec ? 'disabled' : ''} onclick="runPluginStudioExecute()">${st.submitting ? '⏳ 发送中…' : `${PAS_ICONS.spark}<span>${esc(execBtnLabel)}</span>`}</button>` : ''}
      `;
    }

    bodyEl.innerHTML = `
      ${subheaderHtml}
      ${popoverHtml}
      <div class="pas-scroll">${scrollInnerHtml}</div>
      ${footerInnerHtml ? `<div class="pas-footer">${footerInnerHtml}</div>` : ''}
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
    activeStudioState.openPickerFieldKey = '';
    activeStudioState.menuOpen = false;
    if (!activeStudioState.valuesByMode[target.id]) {
      const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
      activeStudioState.valuesByMode[target.id] = initModeValues(target, telemetry.latestArgs, resolveOwnExternalPlugin(ctx.plugin), ctx.session);
    }
    renderPluginStudioSheetBody();
  }

  function setPluginStudioTab(tab) {
    if (!activeStudioState) return;
    activeStudioState.activeTab = tab === 'canvas' || tab === 'gallery' ? tab : 'create';
    activeStudioState.canvasSwitcherOpen = false;
    activeStudioState.menuOpen = false;
    activeStudioState.openPickerFieldKey = '';
    renderPluginStudioSheetBody();
  }

  function togglePluginStudioMenu() {
    if (!activeStudioState) return;
    activeStudioState.menuOpen = !activeStudioState.menuOpen;
    renderPluginStudioSheetBody();
  }

  function togglePluginStudioModelPicker(fieldKey) {
    if (!activeStudioState) return;
    activeStudioState.openPickerFieldKey = activeStudioState.openPickerFieldKey === fieldKey ? '' : String(fieldKey || '');
    activeStudioState.menuOpen = false;
    renderPluginStudioSheetBody();
  }

  function selectPluginStudioPickerOption(fieldKey, value) {
    if (!activeStudioState) return;
    const mid = activeStudioState.modeId;
    if (!activeStudioState.valuesByMode[mid]) activeStudioState.valuesByMode[mid] = {};
    activeStudioState.valuesByMode[mid][fieldKey] = value;
    activeStudioState.openPickerFieldKey = '';
    renderPluginStudioSheetBody();
  }

  function togglePluginStudioUploadDrawer() {
    if (!activeStudioState) return;
    activeStudioState.uploadExpanded = !activeStudioState.uploadExpanded;
    activeStudioState.menuOpen = false;
    renderPluginStudioSheetBody();
  }

  function clearPluginStudioPrompt() {
    if (!activeStudioState) return;
    activeStudioState.prompt = '';
    renderPluginStudioSheetBody();
  }

  function togglePluginStudioCanvasSwitcher() {
    if (!activeStudioState) return;
    activeStudioState.canvasSwitcherOpen = !activeStudioState.canvasSwitcherOpen;
    activeStudioState.menuOpen = false;
    renderPluginStudioSheetBody();
  }

  function setPluginStudioCanvasFilter(filter) {
    if (!activeStudioState) return;
    activeStudioState.canvasFilter = ['all', 'video', 'image', 'text', 'audio'].includes(filter) ? filter : 'all';
    renderPluginStudioSheetBody();
  }

  function togglePluginStudioCanvasNode(nodeId) {
    if (!activeStudioState) return;
    const clean = String(nodeId || '');
    activeStudioState.expandedNodeId = activeStudioState.expandedNodeId === clean ? '' : clean;
    renderPluginStudioSheetBody();
  }

  function reusePluginStudioCanvasNode(nodeId) {
    if (!activeStudioState) return;
    const ctx = getActiveStudioContext();
    if (!ctx?.plugin || !ctx.session) return;
    const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
    const node = telemetry.canvasNodes.find(n => n.nodeId === nodeId);
    if (!node) return;
    const modes = ctx.plugin.studioPanel?.modes || [];
    const targetMode = (node.type === 'image' && modes.find(m => /image|图/i.test(`${m.id} ${m.label}`)))
      || (node.type === 'video' && modes.find(m => /video|视频/i.test(`${m.id} ${m.label}`)))
      || modes.find(m => m.id === activeStudioState.modeId)
      || modes[0];
    if (targetMode) {
      activeStudioState.modeId = targetMode.id;
      if (!activeStudioState.valuesByMode[targetMode.id]) {
        activeStudioState.valuesByMode[targetMode.id] = initModeValues(targetMode, telemetry.latestArgs, resolveOwnExternalPlugin(ctx.plugin), ctx.session);
      }
      const vals = activeStudioState.valuesByMode[targetMode.id];
      const setIfSupported = (key, candidate) => {
        if (!candidate) return;
        const field = (targetMode.fields || []).find(f => f.key === key);
        if (!field) return;
        if (field.type === 'select' && Array.isArray(field.options) && field.options.length > 0) {
          const hit = field.options.find(o => String(o.value).toLowerCase() === String(candidate).toLowerCase() || String(o.label).toLowerCase() === String(candidate).toLowerCase());
          if (hit) vals[key] = hit.value;
        } else {
          vals[key] = String(candidate);
        }
      };
      setIfSupported('model', node.model);
      setIfSupported('resolution', node.resolution);
      setIfSupported('aspect_ratio', node.aspectRatio);
      if (node.duration > 0) setIfSupported('duration', String(node.duration));
    }
    if (node.prompt) activeStudioState.prompt = node.prompt;
    activeStudioState.activeTab = 'create';
    activeStudioState.canvasSwitcherOpen = false;
    activeStudioState.openPickerFieldKey = '';
    renderPluginStudioSheetBody();
    showToast(`已复用「${node.name}」的参数到创作台`);
  }

  function onPluginStudioNewCanvasNameChange(val) {
    if (!activeStudioState) return;
    activeStudioState.newCanvasName = String(val ?? '');
  }

  async function refreshPluginStudioCanvas() {
    const ctx = getActiveStudioContext();
    const panel = ctx?.plugin?.studioPanel;
    if (!panel) return;
    const telemetry = extractStudioTelemetry(ctx.plugin, ctx.session);
    const tpl = panel.canvasRefreshPrompt
      || (panel.quickActions || []).find(q => /read_project|画布|成片/i.test(`${q.id} ${q.label} ${q.prompt}`))?.prompt
      || '';
    if (!tpl) {
      showToast('该插件未配置画布刷新指令');
      return;
    }
    const text = renderStudioTemplate(tpl, {
      project_id: telemetry.latestProjectId || '',
      project_name: telemetry.latestProjectName || '',
    });
    await sendStudioPrompt(text, '🔄 已发送刷新完整画布指令');
  }

  async function refreshPluginStudioProjectList() {
    const ctx = getActiveStudioContext();
    const panel = ctx?.plugin?.studioPanel;
    if (!panel) return;
    const tpl = panel.canvasListPrompt
      || (panel.quickActions || []).find(q => /list_projects|账号与画布/i.test(`${q.id} ${q.label} ${q.prompt}`))?.prompt
      || '';
    if (!tpl) return;
    await sendStudioPrompt(tpl, '📂 已发送获取画布列表指令');
  }

  async function switchPluginStudioCanvas(projectId, projectName = '') {
    const ctx = getActiveStudioContext();
    const panel = ctx?.plugin?.studioPanel;
    if (!panel?.canvasSwitchPromptTemplate || !projectId) return;
    const text = renderStudioTemplate(panel.canvasSwitchPromptTemplate, {
      project_id: String(projectId),
      project_name: String(projectName || projectId),
    });
    await sendStudioPrompt(text, `📂 正在切换到画布「${projectName || projectId}」`);
  }

  async function createPluginStudioCanvas() {
    const ctx = getActiveStudioContext();
    const panel = ctx?.plugin?.studioPanel;
    const name = String(activeStudioState?.newCanvasName || '').trim() || `新画布 ${new Date().toISOString().slice(5, 16).replace('T', ' ')}`;
    if (!panel?.canvasCreatePromptTemplate) return;
    const text = renderStudioTemplate(panel.canvasCreatePromptTemplate, { name });
    await sendStudioPrompt(text, `✨ 正在新建画布「${name}」`);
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
      setPluginStudioTab,
      togglePluginStudioMenu,
      togglePluginStudioModelPicker,
      selectPluginStudioPickerOption,
      togglePluginStudioUploadDrawer,
      clearPluginStudioPrompt,
      togglePluginStudioCanvasSwitcher,
      setPluginStudioCanvasFilter,
      togglePluginStudioCanvasNode,
      reusePluginStudioCanvasNode,
      onPluginStudioNewCanvasNameChange,
      refreshPluginStudioCanvas,
      refreshPluginStudioProjectList,
      switchPluginStudioCanvas,
      createPluginStudioCanvas,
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
    setPluginStudioTab,
    togglePluginStudioMenu,
    togglePluginStudioModelPicker,
    selectPluginStudioPickerOption,
    togglePluginStudioUploadDrawer,
    clearPluginStudioPrompt,
    togglePluginStudioCanvasSwitcher,
    setPluginStudioCanvasFilter,
    togglePluginStudioCanvasNode,
    reusePluginStudioCanvasNode,
    onPluginStudioNewCanvasNameChange,
    refreshPluginStudioCanvas,
    refreshPluginStudioProjectList,
    switchPluginStudioCanvas,
    createPluginStudioCanvas,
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
