import{a as e,i as t,l as n,n as r,r as i,s as a}from"./index-DQqi8uu0.js";n({"↻ 检查更新":`↻ Check Updates`,"⏳ 检查中…":`⏳ Checking…`,"⬆️ 预检并升级":`⬆️ Preview & Update`,"🎛️ 参数与选图面板":`🎛️ Params & Assets Studio`,"💰 先算费用与查余额":`💰 Estimate Cost & Balance`,"✅ 确认参数并执行":`✅ Confirm & Execute`,"⏳ 发送中…":`⏳ Sending…`,"💰 当前可用余额":`💰 Available Balance`,"🧾 本次预估消耗":`🧾 Estimated Cost`,尚未查询:`Not queried yet`,点下方核价:`Tap Quote below`,"⚠️ 余额不足":`⚠️ Insufficient Balance`,"✅ 余额充足":`✅ Balance Sufficient`,"🎬 已出片":`🎬 Output Ready`,"📡 实时状态":`📡 Live Status`,"🎬 查看原片 ↗":`🎬 Open Media ↗`,"查看原片 ↗":`Open Media ↗`,"💳 去充值 ↗":`💳 Top Up ↗`,"💳 前往充值 ↗":`💳 Top Up ↗`,"📤 手机直传素材（同步到电脑并交由 AI 调用对应上传组件）":`📤 Upload Media from Phone (Syncs to Host AI Uploader)`,"📎 选择文件上传":`📎 Choose File to Upload`,"⏳ 上传中…":`⏳ Uploading…`,"✍️ 提示词 / 任务说明（可微调）":`✍️ Prompt / Task Instructions`,目标电脑:`Target Computer`,"GitHub 插件仓库地址":`GitHub Plugin Repo URL`,"分支（可选，留空为默认分支）":`Branch (optional, defaults to repo default)`,"🔍 第一步：安全预检（不安装）":`🔍 Step 1: Security Preview (Read-Only)`,"⏳ 电脑端正在安全预检…":`⏳ Running security preview on host…`,"L2 含本机组件":`L2 Host Components`,"L1 低风险":`L1 Low Risk`,"← 返回修改":`← Back`,"✅ 确认安全安装":`✅ Confirm Secure Install`,"✅ 确认安全升级":`✅ Confirm Secure Update`,"⏳ 校验哈希并同步安装中…":`⏳ Verifying commit & installing…`,"▶️ 立即启用插件":`▶️ Enable Plugin Now`,卸载:`Uninstall`,完成:`Done`,"安装后先保持停用（可审查后再一键启用）":`Keep disabled after install (enable after review)`,"插件已停用或未同步配置。":`Plugin disabled or configuration not synced.`,"💡 请先打开一个对话会话，再从面板直接发送指令执行。":`💡 Open a chat session first to dispatch commands from this studio.`,"✓ 已选":`✓ Selected`,视频:`Video`,图片:`Image`,素材:`Asset`,"云端素材（无缩略图）":`Cloud Asset (No Thumb)`,"⚠️ 来源仓库已变更，请谨慎核对！":`⚠️ Source Repository Changed — Verify Carefully!`,"🧩 插件工具箱":`🧩 Plugin Toolbox`,"✓ 同对话可同时用多个":`✓ Multi-plugin compatible`,"管理插件 ›":`Manage ›`,打开面板:`Open`,暂无可用插件:`No plugins available`,未找到匹配的插件:`No matching plugins`,本对话已用:`Used here`});var o=20971520;function s(e,t){e&&typeof document<`u`&&typeof document.querySelectorAll==`function`&&a(e,t)}function c(e=0){let t=Number(e)||0;return t<1024?`${t} B`:t<1048576?`${(t/1024).toFixed(1)} KB`:`${(t/1048576).toFixed(2)} MB`}function l(e,t=``,n=``,r=``){let i=Array.isArray(e)?e:[];if(i.length===0)return!1;let a=String(t||``).trim().toLowerCase(),o=String(n||``).trim().toLowerCase(),s=String(r||``).trim().toLowerCase(),c=a&&o?`${a}:${o}`:o||a,l=a&&o?`${a}/${o}`:c,u=a&&o?`${a}_${o}`:c,d=[a,o,c,l,u,s].filter(Boolean);for(let e of i){let t=String(e||``).trim().toLowerCase();if(t){if(t===`*`)return!0;if(t.endsWith(`*`)){let e=t.slice(0,-1),n=e.replace(/[:/]/g,`_`);if(e&&d.some(t=>t.startsWith(e)||n&&t.startsWith(n)))return!0}else{let e=t.replace(/[:/]/g,`_`);if(d.includes(t)||e&&d.includes(e)||s&&(s.startsWith(`${t}_`)||e&&s.startsWith(`${e}_`))||u&&(u.startsWith(`${t}_`)||e&&u.startsWith(`${e}_`)))return!0}}}return!1}function u(e=``,t={}){return String(e||``).replace(/\{([a-zA-Z0-9_.-]+)\}/g,(e,n)=>{let r=t[n];return r==null?``:typeof r==`boolean`?r?`true`:`false`:String(r)})}function d(e,t,n){if(!e||typeof e!=`object`)return null;for(let n of t)if(typeof e[n]==`number`&&Number.isFinite(e[n]))return{key:n,value:e[n],inferredUnit:``};for(let[t,r]of Object.entries(e))if(typeof r==`number`&&Number.isFinite(r)&&n.test(t)){let e=t.match(n)?.[1]||``;return{key:t,value:r,inferredUnit:e&&!/^(cost|amount|balance|price|fee)$/i.test(e)?e.charAt(0).toUpperCase()+e.slice(1):``}}return null}function f(e,t){let n=Array.isArray(t?.pluginToolEvents)?t.pluginToolEvents:[],r=Array.isArray(e?.toolSubscriptions)?e.toolSubscriptions:[],i=String(e?.studioPanel?.currencyUnit||``).trim()||`Credits`,a=r.length>0?n.filter(e=>e&&l(r,e.server,e.tool,e.rawMcpName)):[],o=null,s=null,c=null,u=new Map,f=[],p=``,m=``,h=``,g=``;for(let e of a){let t=e.result&&typeof e.result==`object`?e.result:{},n=e.args&&typeof e.args==`object`?e.args:{},r=typeof t.wallet?.available==`number`?{key:`available`,value:t.wallet.available,inferredUnit:``}:d(t,[`available`,`balance`,`credits`,`points`],/^spendable_([a-z0-9]+)$/i);r&&(o={available:r.value,onHold:typeof t.wallet?.on_hold==`number`?t.wallet.on_hold:null,unit:t.unit||r.inferredUnit||o?.unit||i,planName:t.planName||``,topUpUrl:t.top_up_url||o?.topUpUrl||``,at:e.at||0});let a=d(t,[`estimated_cost`,`cost`],/^estimated_([a-z0-9]+)$/i);if(a&&(s={estimatedCost:a.value,unit:t.unit||a.inferredUnit||o?.unit||i,balanceCovers:typeof t.balance_covers==`boolean`?t.balance_covers:o?o.available>=a.value:null,spendable:r?r.value:o?.available??null,params:{...n||{},...t.applied_params||{}},tool:t.tool||n.tool||e.tool||``,at:e.at||0}),n&&(n.model||n.prompt||n.resolution||n.aspect_ratio||n.duration!==void 0)&&(c={...c||{},...n}),t.image_id&&u.set(t.image_id,{id:t.image_id,name:n.title||t.image_id,type:`image`,thumb:``}),t.project_url&&(p=t.project_url),t.status&&(m=t.status),t.task_id&&(h=t.task_id),t.next_action&&(g=t.next_action),Array.isArray(t.items))for(let r of t.items){if(!r||typeof r!=`object`)continue;let i=Array.isArray(r.media_urls)?r.media_urls.filter(Boolean):[],a=i.length>0?i:[r.media_url||r.image_url||``].filter(Boolean),o=r.thumbnail_url||r.thumb_url||r.cover_url||r.poster_url||r.preview_url||r.first_frame_url||r.image_url||``,s=typeof r.width==`number`&&Number.isFinite(r.width)&&r.width>0?Math.round(r.width):0,c=typeof r.height==`number`&&Number.isFinite(r.height)&&r.height>0?Math.round(r.height):0;if(a.length>0&&(r.node_id||r.status===`succeeded`||r.status===`completed`||/get_production|create_/i.test(e.tool||``)))a.forEach((i,l)=>{let u=r.type||r.media_type||(/\.(mp4|mov|webm|m4v)(\?|$)/i.test(i)?`video`:`image`);f.push({nodeId:r.node_id||r.asset_id||``,name:a.length>1?`${r.name||r.title||r.node_id||`生成产物`} #${l+1}`:r.name||r.title||r.node_id||`生成产物`,type:u,status:r.status||t.status||`done`,mediaUrl:i,thumbUrl:o||(u!==`video`&&/\.(png|jpe?g|webp|gif)(\?|$)/i.test(i)?i:``),width:s,height:c,projectId:t.project_id||n.project_id||``,taskId:t.task_id||h||``,at:e.at||0})});else{let e=r.asset_id||r.node_id||``;e&&u.set(e,{id:e,name:r.name||r.title||e,type:r.type||r.media_type||`asset`,thumb:o,width:s,height:c,path:r.path||``})}}}let _=new Map;for(let e of f)_.set(e.mediaUrl,e);return{matchedCount:a.length,balance:o,quote:s,latestArgs:s?.params&&Object.keys(s.params).length>0?s.params:c,assets:[...u.values()].slice(-16).reverse(),media:[..._.values()].slice(-8).reverse(),latestProjectUrl:p,latestStatus:m,latestTaskId:h,latestNextAction:g}}function p(e){return new Promise((t,n)=>{let r=new FileReader;r.onload=()=>{let e=String(r.result||``),n=e.indexOf(`,`);t(n>=0?e.slice(n+1):e)},r.onerror=()=>n(Error(`读取本地文件失败`)),r.readAsDataURL(e)})}function m(e){return e?String(e.type||``).toLowerCase().startsWith(`image/`)?!0:/\.(png|jpe?g|webp|gif|heic|heif|bmp|avif)$/i.test(String(e.name||``)):!1}function h(e=[],n={}){return!Array.isArray(e)||e.length===0?`<div class="ios-card" style="margin-bottom:14px;"><div class="settings-item" style="flex-direction:column;align-items:flex-start;gap:6px;"><div class="settings-item-title">尚未安装 GitHub 插件包</div><div class="settings-item-desc">点右上角「从 GitHub 安装」，填写插件仓库地址并通过零信任静态审查后，自动解锁手机交互面板并同步电脑端辅助小组件。</div></div></div>`:e.map(e=>{let r=t(e.hostId),a=t(e.id),o=t(e.name||e.id),s=n[`${e.hostId}:${e.id}`]||null,c=[e.studioPanel?`🎛️ 交互面板`:``,Array.isArray(e.hostComponents)&&e.hostComponents.length?`🧰 辅助组件 (${e.hostComponents.length})`:``,e.companionAntigravityPlugin?.dir?`🧩 伴生技能 (${e.companionAntigravityPlugin.dir})`:``].filter(Boolean),l=s?.hasUpdate?`<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;border-radius:8px;background:rgba(59,130,246,0.12);font-size:12px;"><span>🆕 发现新提交 <code>${i(s.remoteShortSha)}</code>（当前 <code>${i(e.shortSha||s.installedShortSha||``)}</code>）</span><button type="button" class="pill-action-btn primary" ${e.hostOnline?``:`disabled`} onclick="openGitHubPluginInstallSheet('${r}','${t(s.repoUrl||e.repoUrl||``)}','${t(s.branch||e.branch||``)}',true)">⬆️ 预检并升级</button></div>`:s?.checkedAt&&!s.checking&&!s.error?`<div class="settings-item-desc" style="color:var(--green,#16a34a);">✅ 已是最新版本（<code>${i(e.shortSha||s.installedShortSha||``)}</code>）</div>`:s?.error?`<div class="settings-item-desc" style="color:var(--red,#dc2626);">⚠️ ${i(s.error)}</div>`:``,u=e.hostOnline?``:`disabled style="opacity:0.55;"`;return`<div class="ios-card" style="margin-bottom:10px;" data-pa-installed-plugin="${i(e.id)}"><div class="settings-item" style="flex-direction:column;align-items:stretch;gap:7px;"><div class="settings-item-title">${i(e.icon||`🧩`)} ${i(e.name||e.id)} ${e.version?`<span style="font-size:11px;opacity:0.65;">v${i(e.version)}</span>`:``} <span class="settings-mini-tag ${e.enabled?`tone-green`:`tone-muted`}">${e.enabled?`已启用`:`已停用`}</span></div><div class="settings-item-desc">💻 ${i(e.hostName)} · 📦 ${i(e.repoSlug||e.id)}${e.shortSha?` · <code>${i(e.shortSha)}</code>`:``}</div>${e.description?`<div class="settings-item-desc">${i(e.description)}</div>`:``}${c.length?`<div style="display:flex;gap:5px;flex-wrap:wrap;">${c.map(e=>`<span class="settings-mini-tag tone-blue">${i(e)}</span>`).join(``)}</div>`:``}${l}<div style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="pill-action-btn" ${!e.hostOnline||s?.checking?`disabled style="opacity:0.55;"`:``} onclick="checkPocketAgentsPluginUpdate('${r}','${a}')">${s?.checking?`⏳ 检查中…`:`↻ 检查更新`}</button><button type="button" class="pill-action-btn" ${u} onclick="togglePocketAgentsPluginRemote('${r}','${a}',${!e.enabled})">${e.enabled?`停用`:`启用`}</button><button type="button" class="pill-action-btn" style="color:#f87171;" ${u} onclick="uninstallPocketAgentsPluginRemote('${r}','${a}','${o}')">卸载</button></div></div></div>`}).join(``)}function g(e,t){let n=f(e,t);return!n||n.matchedCount===0?``:`${n.matchedCount}:${n.balance?.available??``}:${n.quote?.estimatedCost??``}:${n.media.length}:${n.media[0]?.mediaUrl||``}:${n.assets.length}`}function _(n,r,a=``){let o=f(n,r);if(!o||o.matchedCount===0)return``;let s=g(n,r);if(a&&a===s)return``;let c=t(r.hostId||``),l=t(n.id),u=t(r.id||``),{balance:d,quote:p}=o,m=o.media[0]?.mediaUrl||``,h=p?.unit||d?.unit||n?.studioPanel?.currencyUnit||`Credits`,_=p?.balanceCovers===!1?`danger`:p?.balanceCovers===!0||m?`success`:`info`,v=p?.balanceCovers===!1?`⚠️ 余额不足`:p?.balanceCovers===!0?`✅ 余额充足`:m?`🎬 已出片`:`📡 实时状态`,y=[d?`💰 余额 <strong>${i(d.available.toLocaleString())}</strong> ${i(h)}`:``,p?`🧾 预估 <strong>${i(p.estimatedCost.toLocaleString())}</strong> ${i(h)}${d?`（扣后约剩 ${i(Math.max(0,d.available-p.estimatedCost).toLocaleString())}）`:``}`:``].filter(Boolean),b=p?.params?[`model`,`resolution`,`aspect_ratio`,`duration`].filter(e=>p.params[e]!==void 0&&p.params[e]!==``).map(e=>e===`duration`?`${p.params[e]}s`:String(p.params[e])):[];typeof p?.params?.generate_audio==`boolean`&&b.push(p.params.generate_audio?`🔊 含音效`:`🔇 静音`);let x=(n.studioPanel?.quickActions||[]).slice(0,2),S=e(m),C=o.media[0]||null,w=C?.thumbUrl?e(C.thumbUrl):``,T=p?.balanceCovers===!1&&d?.topUpUrl?e(d.topUpUrl):``,E=w?`<img src="${i(w)}" alt="" loading="lazy" style="width:48px;height:30px;border-radius:6px;object-fit:cover;flex-shrink:0;border:1px solid var(--hairline);" />`:``;return`<div class="copilot-card-inner tone-${_}" data-pa-plugin-card="${i(n.id)}" style="margin-bottom:6px;"><div class="copilot-card-head"><div class="copilot-card-head-left"><span class="copilot-mode-tag">${i(n.icon||`🧩`)} ${i(n.name||n.id)}</span><span class="copilot-status-badge tone-${_}">${v}</span></div><div class="copilot-card-head-right"><button type="button" class="copilot-btn ghost" onclick="dismissPluginChatCard('${l}')">✕</button></div></div>${y.length||E?`<div class="copilot-brief-line" style="display:flex;align-items:center;gap:8px;">${E}<span style="flex:1;min-width:0;">${y.join(` · `)||i(C?.name||``)}</span></div>`:``}${b.length?`<div class="copilot-rules-row">${b.map(e=>`<span class="copilot-rule-pill">${i(e)}</span>`).join(``)}</div>`:``}<div class="copilot-card-actions"><button type="button" class="copilot-btn primary" onclick="openPluginStudioSheet('${c}','${l}','${u}')">🎛️ 参数与选图面板</button>${S?`<a href="${i(S)}" target="_blank" rel="noopener" class="copilot-btn default" style="text-decoration:none;">🎬 查看原片 ↗</a>`:``}${T?`<a href="${i(T)}" target="_blank" rel="noopener" class="copilot-btn default" style="text-decoration:none;">💳 去充值 ↗</a>`:``}${x.map((e,t)=>`<button type="button" class="copilot-btn default" onclick="runPluginChatQuickAction('${c}','${l}',${t})">${i(e.label)}</button>`).join(``)}</div></div>`}function v(t,n){let r=t.balance,a=t.quote,o=a?.unit||r?.unit||n?.currencyUnit||`Credits`,s=r&&a?Math.max(0,r.available-a.estimatedCost):null,c=a?.balanceCovers,l=c===!1&&r?.topUpUrl?e(r.topUpUrl):``;return`
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
      <div style="padding:9px 11px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.10));">
        <div style="font-size:11px;color:var(--muted);">💰 当前可用余额${r?.planName?` · ${i(r.planName)}`:``}</div>
        <div style="font-size:15px;font-weight:750;color:var(--text);margin-top:2px;">${r?`${i(r.available.toLocaleString())} <span style="font-size:11px;font-weight:500;color:var(--muted);">${i(o)}</span>`:`<span style="font-size:12px;color:var(--muted);">尚未查询</span>`}</div>
        ${l?`<a href="${i(l)}" target="_blank" rel="noopener" style="display:inline-block;margin-top:3px;font-size:11px;color:var(--primary);text-decoration:none;">💳 前往充值 ↗</a>`:``}
      </div>
      <div style="padding:9px 11px;border-radius:10px;background:${c===!1?`rgba(239,68,68,0.12)`:c===!0?`rgba(34,197,94,0.10)`:`var(--surface-2,rgba(128,128,128,0.10))`};">
        <div style="font-size:11px;color:var(--muted);">🧾 本次预估消耗</div>
        <div style="font-size:15px;font-weight:750;color:${c===!1?`var(--red,#dc2626)`:`var(--text)`};margin-top:2px;">${a?`${i(a.estimatedCost.toLocaleString())} <span style="font-size:11px;font-weight:500;color:var(--muted);">${i(o)}</span>`:`<span style="font-size:12px;color:var(--muted);">点下方核价</span>`}</div>
        ${s===null?``:`<div style="font-size:10.5px;color:${c===!1?`var(--red,#dc2626)`:`var(--green,#16a34a)`};margin-top:1px;">${c===!1?`⚠️ 余额不足`:`✅ 扣费后约剩 ${i(s.toLocaleString())}`}</div>`}
      </div>
    </div>
  `}function y(e,n=[],r=!1){let a=e||{id:``,enabled:!0,name:``,shortLabel:``,pluginUrl:``,hasAuthToken:!1,authTokenPreview:``,hasInboundToken:!1,inboundTokenPreview:``,brainTarget:`none`,scope:{allowReverseDispatch:!1,allowedWorkspaces:[],defaultHostId:``,defaultAgentId:``,autoMatchWorkspace:``}},o=a.brainTarget||`none`,s=Array.isArray(a.scope?.allowedWorkspaces)?a.scope.allowedWorkspaces.join(`, `):``,c=!!a.scope?.allowReverseDispatch;return`
    <div class="ios-card" style="margin-top:10px;">
      <div class="settings-item" style="flex-direction:column;align-items:stretch;gap:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="settings-item-title">${r?`➕ 新增外部插件`:`✏️ 编辑插件 · ${i(a.id)}`}</div>
          <button type="button" class="pill-action-btn" onclick="copilotCancelEditPlugin()">取消</button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div class="settings-item-title" style="font-size:13px;">启用该插件</div>
            <div class="settings-item-desc">关闭后零请求、零界面占位</div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;font-weight:600;white-space:nowrap;">
            <input type="checkbox" id="copilotEditEnabled" ${a.enabled?`checked`:``} style="width:18px;height:18px;" />
            <span>${a.enabled?`已开启`:`已关闭`}</span>
          </label>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <div style="flex:1;min-width:130px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">插件 ID（小写字母/数字/连字符）</label>
            <input id="copilotEditId" type="text" class="copilot-goal-input" value="${i(a.id)}" placeholder="例如 default 或 my-plugin" ${r?``:`readonly style="opacity:0.7;"`} />
          </div>
          <div style="flex:1;min-width:130px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">显示名称（可选）</label>
            <input id="copilotEditName" type="text" class="copilot-goal-input" value="${i(a.name)}" placeholder="例如 复核助手" />
          </div>
          <div style="flex:0 0 120px;display:flex;flex-direction:column;gap:4px;">
            <label style="font-size:12px;color:var(--muted);">按钮短标签</label>
            <input id="copilotEditShortLabel" type="text" class="copilot-goal-input" value="${i(a.shortLabel)}" placeholder="🎯 副驾" />
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">插件服务地址（由 Hub 服务端访问，如 http://127.0.0.1:8789 或 https://...）</label>
          <input id="copilotEditUrl" type="text" class="copilot-goal-input" value="${i(a.pluginUrl)}" placeholder="http://127.0.0.1:8789" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">出向访问密钥（PocketAgents 调插件时携带 · ${a.hasAuthToken?`已保存 ${i(a.authTokenPreview)}，留空保持不变`:`远程 HTTPS 服务建议填写`}）</label>
          <input id="copilotEditAuthToken" type="password" class="copilot-goal-input" value="" placeholder="${a.hasAuthToken?`留空保持已保存密钥`:`可选 Bearer Token`}" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">工作区白名单（逗号分隔，留空表示全部项目；填项目名可将该插件隔离到指定工作区）</label>
          <input id="copilotEditWorkspaces" type="text" class="copilot-goal-input" value="${i(s)}" placeholder="留空表示全部工作区，或填项目名（逗号分隔）" />
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:10px;background:rgba(99,102,241,0.06);">
          <div style="padding-right:10px;">
            <div class="settings-item-title" style="font-size:13px;">允许外部插件反向投递消息（v1.1）</div>
            <div class="settings-item-desc">仅允许发普通消息（prompt / steer），严禁审批、文件读写或修改设置，且受工作区白名单限制</div>
          </div>
          <input type="checkbox" id="copilotEditAllowReverse" ${c?`checked`:``} style="width:18px;height:18px;flex-shrink:0;" />
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:12px;color:var(--muted);">反向通道专属密钥（外部插件调 PocketAgents 时携带 · ${a.hasInboundToken?`已配置 ${i(a.inboundTokenPreview)}`:`开启反向通道保存时自动生成`}）</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input id="copilotEditInboundToken" type="password" class="copilot-goal-input" style="flex:1;min-width:160px;" value="" placeholder="${a.hasInboundToken?`留空保持不变，或输入 ≥12 位自定义密钥`:`留空将自动生成安全随机密钥`}" />
            ${r?``:`<button type="button" class="pill-action-btn" onclick="copilotRotatePluginToken('${t(a.id)}')">🔄 重新生成密钥</button>`}
          </div>
        </div>
        <details style="font-size:12px;color:var(--muted);">
          <summary style="cursor:pointer;user-select:none;">高级选项（默认绑定会话 / 复用本机模型池）</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input id="copilotEditDefaultHost" type="text" class="copilot-goal-input" style="flex:1;min-width:120px;" value="${i(a.scope?.defaultHostId||``)}" placeholder="默认主机 ID（可选）" />
              <input id="copilotEditDefaultAgent" type="text" class="copilot-goal-input" style="flex:1;min-width:120px;" value="${i(a.scope?.defaultAgentId||``)}" placeholder="默认会话 ID（可选）" />
            </div>
            <input id="copilotEditAutoWorkspace" type="text" class="copilot-goal-input" value="${i(a.scope?.autoMatchWorkspace||``)}" placeholder="自动兜底匹配工作区关键词（可选）" />
            <select id="copilotEditBrainTarget" class="copilot-goal-input">
              <option value="none"${o===`none`?` selected`:``}>模型由插件自行管理（推荐 · 不透传密钥）</option>
              ${n.map(e=>`<option value="cred:${i(e.id)}"${o===`cred:${e.id}`?` selected`:``}>仅本机透传：${i(e.label)}${e.defaultModel?` (${i(e.defaultModel)})`:``}</option>`).join(``)}
            </select>
          </div>
        </details>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="pill-action-btn primary" onclick="copilotSubmitPluginEditor(${r?`true`:`false`})">保存并连接</button>
          <button type="button" class="pill-action-btn" onclick="copilotTestEditorUrl('${t(a.id)}')">测试连通性</button>
        </div>
      </div>
    </div>
  `}function b(n={}){let{getHubState:a=()=>({hosts:[]}),getActiveSessionId:d=()=>``,getLangPref:b=()=>`zh`,findSessionGlobal:x=()=>null,dispatchHostCommand:S=async()=>({ok:!1}),waitForHostCommandResult:C=async()=>({ok:!1}),sendPromptToSession:w=async()=>!1,compressImageFile:T=null,scheduleFallbackStateSync:E=()=>{},fetchState:D=async()=>({ok:!0}),openSheet:O=()=>{},closeSheet:k=()=>{},renderAll:A=()=>{},showToast:j=()=>{},onUpdateStatusChange:M=()=>{},getSessionToolboxItems:N=()=>[],openPluginManagement:P=()=>{},openTriggerPlugin:ee=()=>{},documentRef:F=typeof document<`u`?document:null}=n,I=null,L=null,R=null,z=``,B=``,V=``,H=!1,U=new Set;function W(e){if(!e)return!1;if(typeof e.querySelectorAll==`function`){let t=e.querySelectorAll(`video`);for(let e of t)if(e&&!e.paused&&!e.ended)return!0}if(!F)return!1;let t=F.activeElement;if(!t)return!1;let n=String(t.tagName||``).toUpperCase();return n!==`INPUT`&&n!==`TEXTAREA`&&n!==`SELECT`?!1:typeof e.contains==`function`&&e.contains(t)}function G(e=``){let t=a().hosts||[],n=String(e||``).trim();if(n){let e=t.find(e=>e.hostId===n);if(e)return e}return t.find(e=>r(e))||t[0]||null}function te(e,t,n){return`${e.hostId}:${+!!n}:${e.step}:${+!!e.loadingPreview}:${+!!e.installing}:${+!!e.overwrite}:${+!!e.startDisabled}:${e.preview?.previewToken||``}:${e.installResult?.commitSha||``}:${e.error||``}:${t?.hostName||``}`}function K(){let e=F?.getElementById(`githubPluginInstallBody`),n=F?.getElementById(`githubPluginInstallTitle`);if(!e||!I)return;let o=I,l=a().hosts||[],u=l.find(e=>e.hostId===o.hostId)||(o.step===`input`?G(o.hostId):null);o.step===`input`&&u&&u.hostId!==o.hostId&&(o.hostId=u.hostId,o.hostName=u.hostName||u.hostId);let d=u?.hostName||o.hostName||o.hostId||`电脑端`,f=!!(u&&r(u));if(z=te(o,u,f),n&&(n.textContent=o.isUpdateFlow?`⬆️ 升级插件到 ${d}`:`🛡️ 安装插件到 ${d}`,s(n,b())),o.step===`done`&&o.installResult){let n=o.installResult,r=n.companionInstalled&&n.companionDir?`<div class="plugin-detail-notice" style="margin-top:8px;">🧩 已自动同步安装伴生电脑技能/MCP 组件（<code>${i(n.companionDir)}</code>）${n.hostComponentsCount>0?` 及 ${n.hostComponentsCount} 个辅助文件/组件`:``}。</div>`:n.hostComponentsCount>0?`<div class="plugin-detail-notice" style="margin-top:8px;">🧰 已同步安装 ${n.hostComponentsCount} 个电脑端辅助文件/组件，电脑端无需额外手动配置。</div>`:``,a=n.hasRemoteMcp?`<div class="plugin-detail-notice" style="margin-top:8px;">🔐 <strong>首次授权提示</strong>：如果该插件包含 OAuth 远程 MCP，且电脑尚未登录过一次，请回到电脑完成一次浏览器登录授权；已登录过的电脑无需重复操作。</div>`:``,c=n.startDisabled?`<div class="plugin-detail-notice" style="margin-top:8px;">⏸ 插件当前处于<strong>停用状态</strong>，随时可点击下方按钮启用。</div>`:``;e.innerHTML=`
        <div class="plugin-detail-card">
          <div style="font-size:15px;font-weight:750;color:var(--green,#16a34a);">✅ PocketAgents 插件已安全${o.isUpdateFlow?`升级`:`安装`}</div>
          <div style="font-size:13px;color:var(--text);margin-top:6px;line-height:1.55;">
            已完成 <strong>${i(n.displayName||n.pluginId)}</strong>（<code>${i(n.pluginId)}</code> · 锁定提交 <code>${i(n.shortSha||``)}</code>）到 <strong>${i(d)}</strong>。
          </div>
          ${r}
          ${c}
          ${a}
          <div class="plugin-detail-actions" style="margin-top:12px;">
            ${n.startDisabled&&f?`
              <button type="button" class="pill-action-btn primary" onclick="togglePocketAgentsPluginRemote('${t(o.hostId)}', '${t(n.pluginId)}', true); closeSheet('githubPluginInstallSheet');">▶️ 立即启用插件</button>
            `:``}
            <button type="button" class="pill-action-btn" onclick="closeSheet('githubPluginInstallSheet')">完成</button>
          </div>
        </div>
      `,s(e,b());return}if(o.step===`review`&&o.preview){let t=o.preview,n=t.riskLevel===`L2`,r=t.components?.hostComponents||[],a=t.components?.stdioMcpServers||[],l=t.components?.remoteMcpServers||[],u=t.components?.hookCommands||[],p=t.components?.skills||[],m=t.components?.companionAntigravityPlugin||null,h=!n||String(o.confirmCodeInput||``).trim().toUpperCase()===String(t.confirmCode||``).trim().toUpperCase(),g=!t.alreadyInstalled||!!o.overwrite,_=f&&!o.installing&&h&&g,v=n?`background:rgba(239,68,68,0.10);border:1px solid rgba(239,68,68,0.45);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;`:`background:rgba(34,197,94,0.10);border:1px solid rgba(34,197,94,0.35);color:var(--text);padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.55;`,y=r.length>0?`<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--amber,#d97706);">🧰 供电脑端 AI 技能按需调用的辅助文件/组件 (${r.length})</div>
             ${r.map(e=>`<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${i(e.name)}</strong> (<code>${i(e.entry)}</code>)${e.purpose?`<div style="color:var(--muted);margin-top:2px;">${i(e.purpose)}</div>`:``}</div>`).join(``)}
           </div>`:``,x=a.length>0?`<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">⚠️ 本机命令行 MCP（将在电脑本机运行以下进程）</div>
             ${a.map(e=>`<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${i(e.name)}</strong>: <code>${i(e.commandPreview)}</code></div>`).join(``)}
           </div>`:``,S=u.length>0?`<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--red,#dc2626);">🪝 生命周期钩子（hooks）</div>
             ${u.map(e=>`<div style="margin-top:4px;padding:7px 9px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.12));font-size:11.5px;word-break:break-all;"><strong>${i(e.event)}</strong>: <code>${i(e.command)}</code></div>`).join(``)}
           </div>`:``,C=l.length>0?`<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--text);">🌐 远程 MCP 地址 (${l.length})</div>
             ${l.map(e=>`<div style="margin-top:4px;padding:6px 8px;border-radius:8px;background:var(--surface-2,rgba(128,128,128,0.10));font-size:11.5px;word-break:break-all;"><strong>${i(e.name)}</strong>: <code>${i(e.url)}</code></div>`).join(``)}
           </div>`:``,w=p.length>0?`<div style="margin-top:10px;">
             <div style="font-size:12px;font-weight:700;color:var(--text);">⚡ 包含技能 (${p.length})</div>
             <div class="plugin-detail-pills" style="margin-top:4px;">${p.map(e=>`<span class="plugin-detail-pill">${i(e)}</span>`).join(``)}</div>
           </div>`:``,T=[t.components?.hasStudioPanel?`🎛️ 手机可视化交互面板`:``,m?.dir?`🧩 伴生组件 (${m.dir})`:``,(t.components?.toolSubscriptions||[]).length>0?`📡 订阅 ${t.components.toolSubscriptions.length} 项工具结果`:``].filter(Boolean),E=n?`<div style="margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid rgba(239,68,68,0.45);background:rgba(239,68,68,0.06);">
             <div style="font-size:12.5px;font-weight:700;color:var(--red,#dc2626);">🔐 高风险二次确认（L2 护栏）</div>
             <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">请核对上方本机组件与提交哈希 <code>${i(t.repo?.shortSha||``)}</code>，确认信任后输入确认码 <strong style="letter-spacing:2px;font-size:14px;color:var(--text);">${i(t.confirmCode)}</strong>：</div>
             <input type="text" maxlength="8" autocomplete="off" spellcheck="false" value="${i(o.confirmCodeInput||``)}" placeholder="输入 4 位确认码 ${i(t.confirmCode)}" oninput="onGitHubPluginInstallFieldChange('confirmCodeInput', this.value)" style="margin-top:8px;width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:14px;font-weight:700;letter-spacing:2px;text-transform:uppercase;" />
           </div>`:``;e.innerHTML=`
        <div class="plugin-detail-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:15px;font-weight:750;color:var(--text);">${i(t.manifest?.icon||`🧩`)} ${i(t.manifest?.name||t.pluginId)} ${t.manifest?.version?`<span style="font-size:11.5px;color:var(--muted);">v${i(t.manifest.version)}</span>`:``}</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">📦 ${i(t.repo?.slug||``)} · 锁定提交 <code>${i(t.repo?.shortSha||``)}</code> · ${t.treeStats?.fileCount||0} 文件 (${c(t.treeStats?.totalBytes||0)})</div>
            </div>
            <span class="settings-mini-tag ${n?`tone-red`:`tone-green`}">${n?`L2 含本机组件`:`L1 低风险`}</span>
          </div>

          ${f?``:`<div style="margin-top:8px;color:var(--red,#dc2626);font-size:12.5px;">⚪ 原预检电脑 <strong>${i(d)}</strong> 当前离线，请等待该电脑重新上线后再确认安装。</div>`}
          ${T.length>0?`<div class="plugin-detail-pills" style="margin-top:8px;">${T.map(e=>`<span class="plugin-detail-pill">${i(e)}</span>`).join(``)}</div>`:``}

          <div style="${v}margin-top:10px;">
            <div style="font-weight:700;">${n?`⚠️ 检测到本机可执行组件（安装过程绝不自动运行 npm/setup 脚本）`:`🛡️ 静态预检通过：无本机可执行命令、无钩子、无符号链接`}</div>
            ${(t.riskReasons||[]).length>0?`<ul style="margin:6px 0 0 16px;padding:0;">${t.riskReasons.map(e=>`<li>${i(e)}</li>`).join(``)}</ul>`:``}
            ${t.validation?.checked?`<div style="margin-top:6px;font-size:11.5px;color:var(--muted);">✅ 伴生插件已通过官方 <code>agy plugin validate</code> 校验</div>`:``}
          </div>

          ${y}
          ${x}
          ${S}
          ${C}
          ${w}

          ${t.repoSlugChanged?`
            <div style="margin-top:10px;padding:9px 11px;border-radius:10px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.45);font-size:12px;color:var(--text);line-height:1.5;">
              <div style="font-weight:700;color:var(--amber,#d97706);">⚠️ 来源仓库已变更，请谨慎核对！</div>
              <div>已安装插件 <code>${i(t.pluginId)}</code> 原来源为 <code>${i(t.existingRepoSlug||``)}</code>，当前来自不同仓库 <code>${i(t.repo?.slug||``)}</code>。</div>
            </div>
          `:``}

          ${t.alreadyInstalled?`
            <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--amber,#d97706);cursor:pointer;">
              <input type="checkbox" ${o.overwrite?`checked`:``} onchange="onGitHubPluginInstallFieldChange('overwrite', this.checked)" />
              <span>覆盖升级电脑上已安装的插件（<code>${i(t.pluginId)}</code>${t.existingInstalledSha?` · 当前 ${i(t.existingInstalledSha.slice(0,7))}`:``}）</span>
            </label>
          `:``}

          <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;">
            <input type="checkbox" ${o.startDisabled?`checked`:``} onchange="onGitHubPluginInstallFieldChange('startDisabled', this.checked)" />
            <span>安装后先保持停用（可审查后再一键启用）</span>
          </label>

          ${E}

          ${o.error?`<div style="margin-top:10px;color:var(--red,#dc2626);font-size:12.5px;">❌ ${i(o.error)}</div>`:``}

          <div class="plugin-detail-actions" style="margin-top:14px;">
            <button type="button" class="pill-action-btn" ${o.installing?`disabled`:``} onclick="resetGitHubPluginPreview()">← 返回修改</button>
            <button type="button" class="pill-action-btn primary" ${_?``:`disabled style="opacity:0.5;"`} onclick="confirmGitHubPluginInstall()">
              ${o.installing?`⏳ 校验哈希并同步安装中…`:o.isUpdateFlow?`✅ 确认安全升级`:`✅ 确认安全安装`}
            </button>
          </div>
        </div>
      `,s(e,b());return}let p=f&&!o.loadingPreview&&!!String(o.repoUrl||``).trim();e.innerHTML=`
      <div class="plugin-detail-card">
        <div class="plugin-detail-notice" style="margin-bottom:10px;">
          🛡️ <strong>两步零信任安装</strong>：填写标准 <code>https://github.com/owner/repo</code> 地址。电脑端先在隔离临时目录静默审查（禁 Git Hook、禁符号链接、不执行任何脚本），展示手机交互面板与全部电脑端组件，确认后再锁定提交哈希同步安装。
        </div>
        ${l.length>1?`<div style="font-size:12px;font-weight:650;color:var(--text);margin-bottom:5px;">目标电脑</div>
         <select onchange="onGitHubPluginInstallFieldChange('hostId', this.value)" style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;margin-bottom:10px;">
           ${l.map(e=>`<option value="${i(e.hostId)}" ${e.hostId===o.hostId?`selected`:``}>${i(e.hostName||e.hostId)} ${r(e)?`🟢 在线`:`⚪ 离线`}</option>`).join(``)}
         </select>`:``}
        ${f?``:`<div style="margin-bottom:10px;color:var(--red,#dc2626);font-size:12.5px;">⚪ 电脑 <strong>${i(d)}</strong> 当前离线，仅在线电脑支持远程安全安装插件。</div>`}
        <div style="font-size:12px;font-weight:650;color:var(--text);margin-bottom:5px;">GitHub 插件仓库地址</div>
        <input type="url" autocomplete="off" spellcheck="false" value="${i(o.repoUrl||``)}" placeholder="https://github.com/owner/repo" oninput="onGitHubPluginInstallFieldChange('repoUrl', this.value)" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13.5px;" />

        <div style="font-size:12px;font-weight:650;color:var(--muted);margin-top:10px;margin-bottom:5px;">分支（可选，留空为默认分支）</div>
        <input type="text" autocomplete="off" spellcheck="false" value="${i(o.branch||``)}" placeholder="main" oninput="onGitHubPluginInstallFieldChange('branch', this.value)" style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;" />

        ${o.error?`<div style="margin-top:10px;color:var(--red,#dc2626);font-size:12.5px;">❌ ${i(o.error)}</div>`:``}

        <div class="plugin-detail-actions" style="margin-top:14px;">
          <button type="button" class="pill-action-btn primary" ${p?``:`disabled style="opacity:0.55;"`} onclick="submitGitHubPluginPreview()">
            ${o.loadingPreview?`⏳ 电脑端正在安全预检…`:`🔍 第一步：安全预检（不安装）`}
          </button>
        </div>
      </div>
    `,s(e,b())}function ne(e=``,t=``,n=``,i=!1){let a=G(e),o=String(t||``).trim(),s=String(n||``).trim();I={hostId:a?.hostId||String(e||``).trim(),hostName:a?.hostName||String(e||``).trim(),isUpdateFlow:!!(o&&i),step:`input`,repoUrl:o,branch:s,loadingPreview:!1,installing:!1,preview:null,confirmCodeInput:``,overwrite:!!i,startDisabled:!1,installResult:null,error:``},z=``,K(),O(`githubPluginInstallSheet`),i&&o&&a&&r(a)&&q()}function re(e,t){if(I){if(e===`hostId`){let e=G(t);I.hostId=e?.hostId||String(t||``),I.hostName=e?.hostName||I.hostId,I.error=``,K()}else if(e===`repoUrl`||e===`branch`||e===`confirmCodeInput`){I[e]=String(t??``),I.error=``;let n=F?.getElementById(`githubPluginInstallBody`),i=(a().hosts||[]).find(e=>e.hostId===I.hostId)||null,o=!!(i&&r(i));if(e===`repoUrl`&&n){let e=n.querySelector(`button.pill-action-btn.primary`);if(e){let t=o&&!!I.repoUrl.trim()&&!I.loadingPreview;e.disabled=!t,e.style.opacity=t?``:`0.55`}return}if(e===`confirmCodeInput`&&n&&I.preview){let e=I.preview,r=n.querySelector(`button.pill-action-btn.primary`);if(r){let n=String(t||``).trim().toUpperCase()===String(e.confirmCode||``).trim().toUpperCase(),i=!e.alreadyInstalled||!!I.overwrite,a=o&&n&&i&&!I.installing;r.disabled=!a,r.style.opacity=a?``:`0.5`}return}}else(e===`overwrite`||e===`startDisabled`)&&(I[e]=!!t,I.error=``,K())}}function ie(){I&&(I.step=`input`,I.preview=null,I.confirmCodeInput=``,I.error=``,K())}async function q(){let e=I;if(!e||e.loadingPreview)return;let t=String(e.repoUrl||``).trim();if(!t)e.error=`请填写 GitHub 仓库地址`,K();else{e.loadingPreview=!0,e.error=``,K();try{let n=await S(e.hostId,{type:`preview_github_plugin`,repoUrl:t,branch:String(e.branch||``).trim()});if(!n?.ok||!n?.command?.id){e.error=n?.error||`下发安全预检指令失败`;return}let r=await C(n.command.id,35e3);if(!r?.ok){e.error=r?.error||`安全预检未通过`;return}e.preview=r,e.step=`review`,e.confirmCodeInput=``,e.overwrite=!!(e.isUpdateFlow&&r.alreadyInstalled),e.startDisabled=!e.isUpdateFlow&&r.riskLevel===`L2`,e.error=``}catch(t){e.error=t&&t.message||String(t)}finally{e.loadingPreview=!1,K()}}}async function ae(){let e=I;if(!e||!e.preview||e.installing)return;let t=e.preview;e.installing=!0,e.error=``,K();try{let n=await S(e.hostId,{type:`install_github_plugin`,previewToken:t.previewToken,expectedCommitSha:t.repo?.commitSha||``,confirmCode:String(e.confirmCodeInput||``).trim().toUpperCase(),overwrite:!!e.overwrite,startDisabled:!!e.startDisabled});if(!n?.ok||!n?.command?.id){e.error=n?.error||`下发安装指令失败`;return}let r=await C(n.command.id,35e3);if(!r?.ok){e.error=r?.error||`插件安装失败`;return}e.installResult=r,e.step=`done`,M(e.hostId,r.pluginId,null),j(r.message||`✅ 插件已安全安装`),D({silent:!0,forceFresh:!0}),setTimeout(()=>{D({silent:!0,forceFresh:!0})},1e3)}catch(t){e.error=t&&t.message||String(t)}finally{e.installing=!1,K()}}async function oe(e,t){let n=String(e||``).trim(),r=String(t||``).trim();if(!n||!r)return;let i=`upd:${n}:${r}`;if(!U.has(i)){U.add(i),M(n,r,{checking:!0});try{let e=await S(n,{type:`check_plugin_update`,pluginId:r});if(!e?.ok||!e?.command?.id){M(n,r,{checking:!1,error:e?.error||`下发检查更新失败`}),j(`❌ 检查更新失败：`+(e?.error||`电脑未响应`));return}let t=await C(e.command.id,25e3);if(!t?.ok){M(n,r,{checking:!1,error:t?.error||`检查更新失败`}),j(`❌ `+(t?.error||`检查更新失败`));return}let i=!!(t.hasUpdate??t.updateAvailable);M(n,r,{checking:!1,checkedAt:Date.now(),hasUpdate:i,remoteShortSha:t.remoteShortSha||``,installedShortSha:t.installedShortSha||``,repoUrl:t.repoUrl||``,branch:t.branch||``}),j(t.message||(i?`🆕 发现新版本 ${t.remoteShortSha}`:`✅ 已是最新版本`))}catch(e){M(n,r,{checking:!1,error:e?.message||`检查更新异常`}),j(`❌ 检查更新失败：`+(e?.message||e))}finally{U.delete(i),A()}}}async function se(e,t,n){let r=String(e||``).trim(),i=String(t||``).trim();if(!r||!i)return;let a=`tog:${r}:${i}`;if(!U.has(a)){U.add(a);try{let e=await S(r,{type:`toggle_pa_plugin`,pluginId:i,enabled:!!n});if(!e?.ok||!e?.command?.id){j(`❌ 切换失败：`+(e?.error||`电脑未响应`));return}let t=await C(e.command.id,15e3);if(!t?.ok){j(`❌ `+(t?.error||`操作失败`));return}j(t.message||(n?`✅ 插件已启用`:`⏸ 插件已停用`)),D({silent:!0,forceFresh:!0}),setTimeout(()=>{D({silent:!0,forceFresh:!0})},900)}catch(e){j(`❌ 切换失败：`+(e?.message||e))}finally{U.delete(a),A()}}}async function ce(e,t,n=``){let r=String(e||``).trim(),i=String(t||``).trim();if(!r||!i||typeof confirm==`function`&&!confirm(`确定彻底卸载插件「${n||i}」吗？\n将同步移除电脑端插件包及由本插件安装的伴生组件，不影响其他插件与你已登录的账号凭证。`))return;let a=`rm:${r}:${i}`;if(!U.has(a)){U.add(a);try{let e=await S(r,{type:`uninstall_pa_plugin`,pluginId:i});if(!e?.ok||!e?.command?.id){j(`❌ 卸载失败：`+(e?.error||`电脑未响应`));return}let t=await C(e.command.id,15e3);if(!t?.ok){j(`❌ `+(t?.error||`卸载失败`));return}M(r,i,null),j(t.message||`🗑️ 已卸载插件 ${n||i}`),D({silent:!0,forceFresh:!0}),setTimeout(()=>{D({silent:!0,forceFresh:!0})},900)}catch(e){j(`❌ 卸载失败：`+(e?.message||e))}finally{U.delete(a),A()}}}function le(e,t){let n=String(t||d()||``).trim();if(!n)return null;let r=String(e||``).trim(),i=x(n);if(i?.session&&(!r||i.session.hostId===r))return i.session;if(r){let e=((a().hosts||[]).find(e=>e.hostId===r)?.bridgeState?.tasks||[]).find(e=>e&&e.id===n);return e?{...e,hostId:r}:null}return i?.session||null}function J(){if(!L)return null;let e=(a().hosts||[]).find(e=>e.hostId===L.hostId)||null;return{host:e,plugin:(e?.bridgeState?.pocketagentsPlugins||[]).find(e=>e&&e.id===L.pluginId)||null,session:le(L.hostId,L.sessionId)}}function Y(e,t=null){let n={};for(let r of e?.fields||[]){let e=t&&t[r.key]!==void 0?t[r.key]:void 0;r.type===`toggle`?n[r.key]=e===void 0?!!r.default:!!e:n[r.key]=String(e===void 0?r.default??``:e)}return n}function ue(e,t,n=``){let r=String(e||``).trim(),i=String(t||``).trim(),o=String(n||d()||``).trim(),s=r?(a().hosts||[]).find(e=>e.hostId===r)||null:G(``),c=(s?.bridgeState?.pocketagentsPlugins||[]).find(e=>e&&e.id===i)||null;if(!c||!c.studioPanel){j(`未找到该插件的交互面板配置`);return}if(c.enabled===!1){j(`该插件当前已停用，请先在「设置 → 扩展插件」中启用`);return}let l=f(c,le(s?.hostId||r,o)),u=Array.isArray(c.studioPanel.modes)?c.studioPanel.modes:[],p=u[0]||null,m=Array.isArray(c.studioPanel.uploadTargets)?c.studioPanel.uploadTargets:[],h=L&&L.hostId===(s?.hostId||r)&&L.pluginId===i&&L.sessionId===o,g=h&&u.some(e=>e.id===L.modeId)?L.modeId:p?.id||``,_=u.find(e=>e.id===g)||p,v=new Set(h?[...L.selectedAssetIds]:[]);if(!h&&Array.isArray(l.latestArgs?.image_ids))for(let e of l.latestArgs.image_ids)v.add(String(e));if(!h&&Array.isArray(l.latestArgs?.video_ids))for(let e of l.latestArgs.video_ids)v.add(String(e));L={hostId:s?.hostId||r,pluginId:i,sessionId:o,modeId:g,valuesByMode:h?{...L.valuesByMode}:{[g]:Y(_,l.latestArgs)},prompt:h?L.prompt:String(l.latestArgs?.prompt||``),selectedAssetIds:v,uploadTargetId:m[0]?.id||``,uploadFolder:m[0]?.defaultFolder||``,pickingFile:!1,uploading:!1,submitting:!1},B=``,H=!1,X(),O(`pluginStudioSheet`)}function de(){if(!H||!L)return;let e=F?.getElementById(`pluginStudioSheet`),t=F?.getElementById(`pluginStudioBody`);e?.classList?.contains(`open`)&&(W(t)||L.pickingFile||L.uploading||X())}function fe(){let e=F?.getElementById(`pluginStudioSheet`);if(!e||e.__paDeferredFocusBound||typeof e.addEventListener!=`function`)return;e.__paDeferredFocusBound=!0;let t=()=>{H&&setTimeout(de,60)};e.addEventListener(`focusout`,t),e.addEventListener(`pause`,t,!0),e.addEventListener(`ended`,t,!0)}function pe(e,t,n,r){return`${t.hostId}:${+!!n}:${e.plugin?.enabled===!1?0:1}:${t.modeId}:${+!!t.uploading}:${+!!t.submitting}:${t.uploadTargetId}:${t.selectedAssetIds.size}:${g(e.plugin,e.session)}:${r.media.length}:${r.assets.length}`}function X(){let n=F?.getElementById(`pluginStudioBody`),a=F?.getElementById(`pluginStudioTitle`);if(!n||!L)return;fe(),H=!1;let o=J();if(!o?.plugin||!o.plugin.studioPanel||o.plugin.enabled===!1){n.innerHTML=`<div class="plugin-detail-card"><div class="plugin-detail-notice">插件已停用或未同步配置。</div></div>`,s(n,b());return}let{host:c,plugin:l,session:u}=o,d=l.studioPanel,p=L,m=!!(c&&r(c)),h=f(l,u);B=pe(o,p,m,h);let g=Array.isArray(d.modes)?d.modes:[],_=g.find(e=>e.id===p.modeId)||g[0]||null;_&&!p.valuesByMode[_.id]&&(p.valuesByMode[_.id]=Y(_,h.latestArgs));let y=_&&p.valuesByMode[_.id]||{},x=d.supportsAttachmentUpload!==!1&&Array.isArray(d.uploadTargets)?d.uploadTargets:[],S=x.find(e=>e.id===p.uploadTargetId)||x[0]||null,C=Array.isArray(d.quickActions)?d.quickActions:[],w=Array.isArray(d.galleryActions)?d.galleryActions:[];a&&(a.textContent=`${l.icon||`🎛️`} ${d.title||l.name}`,s(a,b()));let T=`<div id="pluginStudioBalanceMount" style="margin-bottom:10px;">${v(h,d)}</div>`,E=d.subtitle?`<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;">${i(d.subtitle)}</div>`:``,D=g.length>1?`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
           ${g.map(e=>`<button type="button" class="pill-action-btn ${e.id===_?.id?`primary`:``}" onclick="onPluginStudioModeChange('${t(e.id)}')">${i(e.label)}</button>`).join(``)}
         </div>`:``,O=_&&_.fields.length>0?`<div style="display:flex;flex-direction:column;gap:9px;margin-bottom:10px;">
           ${_.fields.map(e=>{let n=y[e.key];if(e.type===`toggle`){let r=!!n;return`
                 <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));font-size:12.5px;cursor:pointer;">
                   <span style="font-weight:600;color:var(--text);">${i(e.label)}</span>
                   <input type="checkbox" ${r?`checked`:``} onchange="onPluginStudioFieldChange('${t(e.key)}', this.checked)" style="width:18px;height:18px;" />
                 </label>
               `}return e.type===`select`&&Array.isArray(e.options)&&e.options.length>0?e.options.length<=5?`
                   <div>
                     <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${i(e.label)}</div>
                     <div style="display:flex;flex-wrap:wrap;gap:6px;">
                       ${e.options.map(r=>`<button type="button" class="pill-action-btn ${String(n??``)===String(r.value)?`primary`:``}" style="padding:5px 10px;font-size:12px;" onclick="onPluginStudioFieldChange('${t(e.key)}', '${t(r.value)}')">${i(r.label)}</button>`).join(``)}
                     </div>
                   </div>
                 `:`
                 <div>
                   <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${i(e.label)}</div>
                   <select onchange="onPluginStudioFieldChange('${t(e.key)}', this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;">
                     ${e.options.map(e=>`<option value="${i(e.value)}" ${String(n??``)===String(e.value)?`selected`:``}>${i(e.label)}</option>`).join(``)}
                   </select>
                 </div>
               `:`
               <div>
                 <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">${i(e.label)}</div>
                 <input type="${e.type===`number`?`number`:`text`}" value="${i(n??``)}" oninput="onPluginStudioFieldChange('${t(e.key)}', this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;" />
               </div>
             `}).join(``)}
         </div>`:``,k=d.supportsAssetLibrary!==!1&&h.assets.length>0?`<div style="margin-bottom:10px;">
           <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:6px;">🖼️ 本会话已同步素材（点选附加为参考，已选 ${p.selectedAssetIds.size}）</div>
           <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
             ${h.assets.map(n=>{let r=p.selectedAssetIds.has(n.id),a=n.thumb?e(n.thumb):``,o=String(n.type||``).toLowerCase()===`video`||/\.(mp4|mov|webm|m4v)$/i.test(n.name||``),s=o?`视频`:String(n.type||``).toLowerCase()===`image`?`图片`:`素材`,c=n.width&&n.height?`${n.width}×${n.height}`:``,l=[c,n.path?n.path.split(`/`).slice(-2).join(`/`):``].filter(Boolean).join(` · `),u=a?`<img src="${i(a)}" alt="${i(n.name)}" loading="lazy" style="width:100%;height:78px;object-fit:cover;display:block;background:#0f172a;" />`:`<div style="width:100%;height:78px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;background:linear-gradient(135deg,rgba(30,41,59,0.92),rgba(15,23,42,0.96));color:#cbd5e1;padding:6px;box-sizing:border-box;">
                      <span style="font-size:22px;line-height:1;">${o?`🎞️`:`🖼️`}</span>
                      <span style="font-size:10px;opacity:0.82;">${c?i(c):`云端素材（无缩略图）`}</span>
                    </div>`;return`<button type="button" data-pa-asset-card="${i(n.id)}" onclick="togglePluginStudioAsset('${t(n.id)}')" style="position:relative;display:flex;flex-direction:column;padding:0;overflow:hidden;border-radius:10px;border:${r?`2px solid var(--primary,#2563eb)`:`1px solid var(--hairline)`};background:var(--surface-2,rgba(128,128,128,0.08));text-align:left;cursor:pointer;box-shadow:${r?`0 0 0 2px rgba(37,99,235,0.18)`:`none`};">
                 <div style="position:relative;width:100%;overflow:hidden;">
                   ${u}
                   <span style="position:absolute;top:5px;left:5px;padding:2px 6px;border-radius:999px;font-size:10px;font-weight:700;background:${r?`var(--primary,#2563eb)`:`rgba(15,23,42,0.68)`};color:#fff;">${r?`✓ 已选`:`○`}</span>
                   <span style="position:absolute;top:5px;right:5px;padding:2px 6px;border-radius:999px;font-size:10px;font-weight:650;background:rgba(15,23,42,0.72);color:#e2e8f0;">${s}</span>
                 </div>
                 <div style="padding:6px 8px;width:100%;box-sizing:border-box;">
                   <div style="font-size:11.5px;font-weight:650;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i(n.name)}</div>
                   ${l?`<div style="font-size:10px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${i(l)}</div>`:``}
                 </div>
               </button>`}).join(``)}
           </div>
         </div>`:``,A=x.length>0?`<div style="padding:10px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));margin-bottom:10px;">
           <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:6px;">📤 手机直传素材（同步到电脑并交由 AI 调用对应上传组件）</div>
           ${x.length>1?`
             <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:7px;">
               ${x.map(e=>`<button type="button" class="pill-action-btn ${e.id===S?.id?`primary`:``}" style="padding:4px 9px;font-size:11.5px;" onclick="selectPluginStudioUploadTarget('${t(e.id)}')">${i(e.label)}</button>`).join(``)}
             </div>
           `:``}
           <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
             <input type="text" value="${i(p.uploadFolder||``)}" placeholder="目标文件夹（如 Others）" oninput="onPluginStudioUploadFolderChange(this.value)" style="flex:1;min-width:120px;padding:7px 9px;border-radius:8px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:12px;" />
             <input type="file" id="pluginStudioFileInput" accept="${i(S?.accept||`image/*`)}" style="display:none;" onchange="onPluginStudioFileSelected(this)" />
             <button type="button" class="pill-action-btn primary" ${!m||!u||p.uploading||p.submitting?`disabled style="opacity:0.5;"`:``} onclick="triggerPluginStudioFilePicker()">
               ${p.uploading?`⏳ 上传中…`:`📎 选择文件上传`}
             </button>
           </div>
         </div>`:``,j=`
      <div style="margin-bottom:10px;">
        <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:4px;">✍️ 提示词 / 任务说明（可微调）</div>
        <textarea rows="3" placeholder="输入画面描述、运镜或任务要求…" oninput="onPluginStudioPromptChange(this.value)" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg);color:var(--text);font-size:13px;resize:vertical;">${i(p.prompt||``)}</textarea>
      </div>
    `,M=h.media.length>0?`<div style="margin-bottom:10px;">
           <div style="font-size:11.5px;font-weight:650;color:var(--muted);margin-bottom:6px;">🎬 最近生成结果 (${h.media.length})</div>
           <div style="display:flex;flex-direction:column;gap:9px;">
             ${h.media.slice(0,4).map((t,n)=>{let r=e(t.mediaUrl),a=t.thumbUrl?e(t.thumbUrl):``,o=String(t.type||``).toLowerCase()===`video`||/\.(mp4|mov|webm|m4v)(\?|$)/i.test(t.mediaUrl||``),s=``;if(o&&r)s=`<video controls playsinline webkit-playsinline preload="metadata" ${a?`poster="${i(a)}"`:``} src="${i(r)}" style="width:100%;aspect-ratio:16/9;max-height:220px;border-radius:8px;background:#0f172a;object-fit:contain;display:block;margin-bottom:7px;"></video>`;else if(a||r){let e=`<img src="${i(a||r)}" alt="${i(t.name)}" loading="lazy" style="width:100%;max-height:210px;border-radius:8px;object-fit:cover;display:block;background:#0f172a;margin-bottom:7px;" />`;s=r?`<a href="${i(r)}" target="_blank" rel="noopener" style="display:block;">${e}</a>`:e}return`
                 <div data-pa-media-card="${n}" style="padding:9px 10px;border-radius:11px;border:1px solid var(--hairline);background:var(--surface-2,rgba(128,128,128,0.08));">
                   ${s}
                   <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                     <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;">
                       <span style="font-size:12px;font-weight:650;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${o?`🎞️`:`🖼️`} ${i(t.name)}</span>
                     </div>
                     ${r?`<a href="${i(r)}" target="_blank" rel="noopener" class="pill-action-btn" style="padding:3px 8px;font-size:11px;text-decoration:none;flex-shrink:0;">查看原片 ↗</a>`:``}
                   </div>
                   ${w.length>0?`
                     <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:7px;">
                       ${w.map((e,t)=>`<button type="button" data-studio-submit-btn="1" class="pill-action-btn" style="padding:4px 9px;font-size:11px;" ${p.submitting?`disabled style="opacity:0.5;"`:``} onclick="runPluginStudioGalleryAction(${t}, ${n})">${i(e.label)}</button>`).join(``)}
                     </div>
                   `:``}
                 </div>
               `}).join(``)}
           </div>
         </div>`:``,N=C.length>0?`<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
           ${C.map((e,t)=>`<button type="button" data-studio-submit-btn="1" class="pill-action-btn" style="padding:5px 10px;font-size:12px;" ${!m||!u||p.submitting?`disabled style="opacity:0.5;"`:``} onclick="runPluginStudioQuickAction(${t})">${i(e.label)}</button>`).join(``)}
         </div>`:``,P=!m||!u||p.submitting||p.uploading;n.innerHTML=`
      <div class="plugin-detail-card">
        ${u?``:`<div class="plugin-detail-notice" style="margin-bottom:10px;">💡 请先打开一个对话会话，再从面板直接发送指令执行。</div>`}
        ${E}
        ${T}
        ${D}
        ${O}
        ${k}
        ${A}
        ${j}
        ${M}
        ${N}
        <div class="plugin-detail-actions" style="margin-top:6px;">
          ${_?.quotePromptTemplate?`
            <button type="button" data-studio-submit-btn="1" class="pill-action-btn" ${P?`disabled style="opacity:0.5;"`:``} onclick="runPluginStudioQuote()">${p.submitting?`⏳ 发送中…`:`💰 先算费用与查余额`}</button>
          `:``}
          ${_?.executePromptTemplate?`
            <button type="button" data-studio-submit-btn="1" class="pill-action-btn primary" ${P?`disabled style="opacity:0.5;"`:``} onclick="runPluginStudioExecute()">${p.submitting?`⏳ 发送中…`:`✅ 确认参数并执行`}</button>
          `:``}
        </div>
      </div>
    `,s(n,b())}function me(e){let t=L,n=e&&t?.valuesByMode?.[e.id]||{},r=[...t?.selectedAssetIds||[]];return{...n,mode:e?.id||``,mode_label:e?.label||``,prompt:String(t?.prompt||``).trim(),assets:r.length>0?r.join(`, `):`（无）`,folder:String(t?.uploadFolder||``).trim()||`Others`}}function he(e){if(!L)return;let t=J(),n=(t?.plugin?.studioPanel?.modes||[]).find(t=>t.id===e);if(n){if(L.modeId=n.id,!L.valuesByMode[n.id]){let e=f(t.plugin,t.session);L.valuesByMode[n.id]=Y(n,e.latestArgs)}X()}}function ge(e,t){if(!L)return;let n=L.modeId;L.valuesByMode[n]||(L.valuesByMode[n]={}),L.valuesByMode[n][e]=t;let r=((J()?.plugin?.studioPanel?.modes||[]).find(e=>e.id===n)?.fields||[]).find(t=>t.key===e);r&&r.type!==`select`&&r.type!==`toggle`||X()}function _e(e){L&&(L.prompt=String(e??``))}function ve(e){L&&e&&(L.selectedAssetIds.has(e)?L.selectedAssetIds.delete(e):L.selectedAssetIds.add(e),X())}function ye(e){if(!L)return;let t=(J()?.plugin?.studioPanel?.uploadTargets||[]).find(t=>t.id===e);t&&(L.uploadTargetId=t.id,L.uploadFolder=t.defaultFolder||``,X())}function be(e){L&&(L.uploadFolder=String(e??``))}function xe(){let e=F?.getElementById(`pluginStudioFileInput`);if(e){if(L){L.pickingFile=!0;let t=()=>{setTimeout(()=>{L&&!L.uploading&&(L.pickingFile=!1,de())},800)};typeof window<`u`&&typeof window.addEventListener==`function`&&window.addEventListener(`focus`,t,{once:!0}),typeof e.addEventListener==`function`&&e.addEventListener(`cancel`,t,{once:!0})}e.value=``,e.click()}}async function Se(e){let t=L;t&&(t.pickingFile=!1);let n=J(),r=e?.files?.[0];if(!t||!n?.session||!r||t.uploading||t.submitting)return;if(!r.size||r.size<=0){j(`❌ 所选文件为空，请重新选择`);return}if(r.size>o){j(`❌ 单个上传文件超过 20 MB 上限，请压缩后再传`);return}let i=n.plugin?.studioPanel?.uploadTargets||[],a=i.find(e=>e.id===t.uploadTargetId)||i[0];if(a){t.uploading=!0,X();try{let e=r.name||`upload.bin`,i=r.type||`application/octet-stream`,o=``;if(m(r)&&typeof T==`function`){let t=await T(r);e=t?.name||e,i=t?.mimeType||i,o=String(t?.dataBase64||``).replace(/^data:[^;]+;base64,/,``)}else o=await p(r);if(!o){j(`❌ 文件读取失败，请重试`);return}let s=u(a.promptTemplate,{filename:e,folder:String(t.uploadFolder||a.defaultFolder||`Others`).trim()});await w(n.session,s,{attachments:[{name:e,mimeType:i,dataBase64:o}],toastMessage:`📤 已将「${e}」发往电脑执行上传入库`})&&(E(),k(`pluginStudioSheet`))}catch(e){j(`❌ 上传失败：`+(e?.message||e))}finally{t.uploading=!1,F?.getElementById(`pluginStudioSheet`)?.classList.contains(`open`)&&X()}}}function Ce(e){let t=F?.getElementById(`pluginStudioBody`);t&&typeof t.querySelectorAll==`function`&&t.querySelectorAll(`[data-studio-submit-btn]`).forEach(t=>{t.disabled=!!e,t.style.opacity=e?`0.5`:``})}async function Z(e,t=`📨 已发送指令`){let n=L,r=J(),i=String(e||``).trim();if(!n||n.submitting||n.uploading)return!1;if(!r?.session||!i)return j(`请先进入一个有效对话`),!1;n.submitting=!0,Ce(!0);try{return await w(r.session,i,{toastMessage:t})?(k(`pluginStudioSheet`),!0):!1}finally{n.submitting=!1,F?.getElementById(`pluginStudioSheet`)?.classList.contains(`open`)&&X()}}async function we(){let e=(J()?.plugin?.studioPanel?.modes||[]).find(e=>e.id===L?.modeId);e?.quotePromptTemplate&&await Z(u(e.quotePromptTemplate,me(e)),`💰 已发送核价与查余额指令`)}async function Te(){let e=(J()?.plugin?.studioPanel?.modes||[]).find(e=>e.id===L?.modeId);e?.executePromptTemplate&&await Z(u(e.executePromptTemplate,me(e)),`🚀 已确认参数并下发执行`)}async function Ee(e){let t=J(),n=``;n=typeof e==`number`?(t?.plugin?.studioPanel?.quickActions||[])[e]?.prompt||``:String(e||``),n&&await Z(n,`📨 已发送快捷操作`)}async function De(e,t){let n=J();if(!n?.plugin||!n?.session)return;let r=(n.plugin.studioPanel?.galleryActions||[])[Number(e)],i=f(n.plugin,n.session).media[Number(t)];r&&i&&await Z(u(r.promptTemplate,{node_id:i.nodeId||``,media_url:i.mediaUrl||``,project_id:i.projectId||``,task_id:i.taskId||``,name:i.name||``}),`📨 已发送「${r.label}」指令`)}function Oe(){if((F?.getElementById(`githubPluginInstallSheet`))?.classList?.contains(`open`)&&I){let e=F?.getElementById(`githubPluginInstallBody`),t=I,n=(a().hosts||[]).find(e=>e.hostId===t.hostId)||null;te(t,n,!!(n&&r(n)))!==z&&!W(e)&&K()}if((F?.getElementById(`pluginStudioSheet`))?.classList?.contains(`open`)&&L){let e=F?.getElementById(`pluginStudioBody`),t=J();if(!t?.plugin||!t.plugin.studioPanel){B!==`__MISSING__`&&(B=`__MISSING__`,X());return}let n=!!(t.host&&r(t.host)),i=f(t.plugin,t.session);if(pe(t,L,n,i)===B)return;if(W(e)||L.pickingFile||L.uploading){let e=F?.getElementById(`pluginStudioBalanceMount`);e&&(e.innerHTML=v(i,t.plugin.studioPanel),s(e,b())),H=!0;return}X()}(F?.getElementById(`pluginToolboxSheet`))?.classList?.contains(`open`)&&R&&ke()!==V&&$()}function Q(){let e=String(R?.sessionId||d()||``).trim();return e&&x(e)?.session||null}function ke(){let e=Q(),t=N(e)||[],n=String(R?.query||``).trim().toLowerCase();return`${e?.id||``}:${n}:${t.map(e=>`${e.id}:${+!!e.active}:${e.lastAt||0}:${e.eventCount||0}`).join(`|`)}`}function Ae(e,t){if(!e.active)return``;if(e.kind===`pa`&&e.plugin){let n=f(e.plugin,t),r=n.balance?.unit||e.plugin.studioPanel?.currencyUnit||``;if(n.balance?.available!==null&&n.balance?.available!==void 0)return`已用 · 剩 ${n.balance.available.toLocaleString()}${r?` ${r}`:``}`;if(n.media.length>0)return`已用 · ${n.media.length} 项生成`;if(n.assets.length>0)return`已用 · ${n.assets.length} 项素材`}return`本对话已用`}function je(e,n){let r=Ae(e,n),a=e.active?` is-used`:``,o=String(e.description||``).trim()||(e.kind===`pa`?`PocketAgents 交互工作台插件`:`外部 HTTP 扩展插件`);return`
      <button type="button" class="pa-toolbox-row${a}" data-pa-toolbox-id="${i(e.id)}" onclick="openPluginFromToolbox('${t(e.id)}')">
        <span style="width:36px;height:36px;border-radius:10px;background:${e.active?`rgba(16,185,129,0.16)`:`var(--surface,rgba(128,128,128,0.12))`};display:inline-flex;align-items:center;justify-content:center;font-size:19px;flex-shrink:0;">${i(e.icon||`🧩`)}</span>
        <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;">
          <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:13.5px;color:var(--text);">${i(e.name||e.pluginId)}</strong>
            ${r?`<span style="font-size:10px;font-weight:700;padding:1.5px 6px;border-radius:999px;background:rgba(16,185,129,0.16);color:var(--green,#15803d);">${i(r)}</span>`:``}
          </span>
          <span style="font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i(o)}</span>
        </span>
        <span style="font-size:11.5px;font-weight:700;color:${e.active?`var(--primary)`:`var(--text-secondary,var(--muted))`};background:${e.active?`var(--primary-soft,rgba(37,99,235,0.12))`:`var(--surface)`};border:1px solid ${e.active?`rgba(37,99,235,0.22)`:`var(--hairline,var(--border))`};padding:4px 9px;border-radius:8px;white-space:nowrap;flex-shrink:0;">打开面板</span>
      </button>
    `}function $(){let e=F?.getElementById(`pluginToolboxListMount`);if(!e||!R)return;let t=Q(),n=N(t)||[],r=String(R.query||``).trim().toLowerCase(),i=r?n.filter(e=>`${e.name||``} ${e.label||``} ${e.description||``} ${e.pluginId||``}`.toLowerCase().includes(r)):n;if(V=ke(),n.length===0){e.innerHTML=`<div class="plugin-detail-card"><div class="plugin-detail-notice">暂无可用插件</div></div>`,s(e,b());return}if(i.length===0){e.innerHTML=`<div class="plugin-detail-card"><div class="plugin-detail-notice">未找到匹配的插件</div></div>`,s(e,b());return}let a=i.filter(e=>e.active).sort((e,t)=>(t.lastAt||0)-(e.lastAt||0)),o=i.filter(e=>!e.active);e.innerHTML=`${a.length>0?`<div style="margin-bottom:12px;">
           <div style="font-size:11.5px;font-weight:700;color:var(--green,#15803d);margin-bottom:6px;display:flex;align-items:center;gap:5px;">
             <span style="width:7px;height:7px;border-radius:999px;background:#10b981;display:inline-block;"></span>
             <span>本对话已一起用到（${a.length} 个 · 均保持活跃）</span>
           </div>
           <div style="display:flex;flex-direction:column;gap:7px;">
             ${a.map(e=>je(e,t)).join(``)}
           </div>
         </div>`:``}${o.length>0?`<div>
           <div style="font-size:11.5px;font-weight:700;color:var(--muted);margin-bottom:6px;">
             🧩 ${a.length>0?`随时继续调用其他插件（${o.length} 个）`:`可用插件（${o.length} 个 · 可同时使用多个）`}
           </div>
           <div style="display:flex;flex-direction:column;gap:7px;">
             ${o.map(e=>je(e,t)).join(``)}
           </div>
         </div>`:``}`,s(e,b())}function Me(){let e=F?.getElementById(`pluginToolboxBody`),t=F?.getElementById(`pluginToolboxTitle`);if(!e||!R)return;t&&(t.textContent=`🧩 插件工具箱`,s(t,b()));let n=Q(),r=(N(n)||[]).length,o=((a().hosts||[]).find(e=>e.hostId===n?.hostId)||null)?.hostName||n?.hostId||``;e.innerHTML=`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <span style="font-size:11px;font-weight:700;padding:2.5px 9px;border-radius:999px;background:rgba(16,185,129,0.14);color:var(--green,#15803d);">✓ 同对话可同时用多个</span>
        <button type="button" class="pill-action-btn" style="padding:3px 10px;font-size:11.5px;" onclick="openPluginManageFromToolbox()">管理插件 ›</button>
      </div>
      ${r>=3?`
        <div style="margin-bottom:10px;">
          <input id="pluginToolboxSearchInput" type="search" autocomplete="off" spellcheck="false" value="${i(R.query||``)}" placeholder="🔍 搜索插件名或用途（${i(o?`${o} · `:``)}共 ${r} 个）" oninput="onPluginToolboxSearch(this.value)" style="width:100%;box-sizing:border-box;padding:8px 11px;border-radius:10px;border:1px solid var(--hairline,var(--border));background:var(--bg);color:var(--text);font-size:13px;" />
        </div>
      `:``}
      <div id="pluginToolboxListMount"></div>
    `,s(e,b()),$()}function Ne(e=``){R={sessionId:String(e||d()||``).trim(),query:``},V=``,Me(),O(`pluginToolboxSheet`)}function Pe(e){R&&(R.query=String(e??``),$())}function Fe(e=``){k(`pluginToolboxSheet`),e&&ee(e)}function Ie(){P()}return typeof window<`u`&&Object.assign(window,{onGitHubPluginInstallFieldChange:re,resetGitHubPluginPreview:ie,submitGitHubPluginPreview:q,confirmGitHubPluginInstall:ae,onPluginStudioModeChange:he,onPluginStudioFieldChange:ge,onPluginStudioPromptChange:_e,togglePluginStudioAsset:ve,selectPluginStudioUploadTarget:ye,onPluginStudioUploadFolderChange:be,triggerPluginStudioFilePicker:xe,onPluginStudioFileSelected:Se,runPluginStudioQuote:we,runPluginStudioExecute:Te,runPluginStudioQuickAction:Ee,runPluginStudioGalleryAction:De,onPluginToolboxSearch:Pe,openPluginFromToolbox:Fe,openPluginManageFromToolbox:Ie}),{openGitHubPluginInstallSheet:ne,renderGitHubPluginInstallSheetBody:K,onGitHubPluginInstallFieldChange:re,resetGitHubPluginPreview:ie,submitGitHubPluginPreview:q,confirmGitHubPluginInstall:ae,checkPocketAgentsPluginUpdate:oe,togglePocketAgentsPluginRemote:se,uninstallPocketAgentsPluginRemote:ce,openPluginStudioSheet:ue,renderPluginStudioSheetBody:X,onPluginStudioModeChange:he,onPluginStudioFieldChange:ge,onPluginStudioPromptChange:_e,togglePluginStudioAsset:ve,selectPluginStudioUploadTarget:ye,onPluginStudioUploadFolderChange:be,triggerPluginStudioFilePicker:xe,onPluginStudioFileSelected:Se,runPluginStudioQuote:we,runPluginStudioExecute:Te,runPluginStudioQuickAction:Ee,runPluginStudioGalleryAction:De,openPluginToolboxSheet:Ne,onPluginToolboxSearch:Pe,openPluginFromToolbox:Fe,openPluginManageFromToolbox:Ie,matchesPluginToolSubscription:l,renderPaInstalledPluginsCardsHtml:h,renderPaChatSummaryCardHtml:_,renderHttpPluginEditorCardHtml:y,computePaTelemetrySig:g,onStateUpdated:Oe}}export{b as createPocketAgentsPluginStudio};