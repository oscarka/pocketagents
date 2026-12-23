import{_ as e,a as t,f as n,g as r,h as i,l as a,u as o,v as s}from"./index-CiMk0vJP.js";var c=!1;function l(){c||(c=!0,e({"合并中…":`Merging…`,已合并到主干:`Merged to Main`,"已通过 · 待收尾":`Approved · Ready to Settle`,起草范围中:`Drafting Scope`,待确认范围:`Scope Confirmation Needed`,自动接力中:`Auto Relay Active`,等待电脑上线:`Waiting for Host`,你正在手动接管:`Manual Takeover`,双机分歧待裁决:`Dispute Needs Ruling`,"缺权限或 .env":`Missing Auth or .env`,"超时/配额暂停":`Paused (Timeout / Quota)`,已暂停:`Paused`,已满轮待续:`Max Rounds Reached`,防空转已熔断:`Loop Guard Paused`,已合并归档:`Merged & Archived`,已完成:`Completed`,已放弃:`Discarded`,就绪:`Ready`,"达标进度（已过项自动锁定防改坏）":`Progress (Passed items auto-locked)`,"⏳ 等待验收机锁定第一项达标结果":`⏳ Waiting for verifier to lock first passed check`,"▶ 继续自动接力":`▶ Resume Auto Relay`,"＋ 追加轮数（+2/+5/+10）":`+ Extend Rounds (+2/+5/+10)`,"切纯代码+单测验收":`Switch to Code + Unit Tests Only`,"＋ 续轮":`+ Extend`,放弃分支:`Discard Branch`,"＋ 还有想改的（续轮）":`+ Request More Changes (Extend)`,"🧹 归档并清理临时副本":`🧹 Archive & Clean Up`,"✓ 收起归档（可在顶部「🔁 闭环」随时回看）":`✓ Archive (Reopen anytime from 🔁 Relays)`,"🔵 看合并进度 ›":`🔵 View Merge Progress ›`,"✅ 最终达标项":`✅ Final Passed Checks`,"看原文 ›":`Transcript ›`,收起:`Collapse`,展开:`Expand`,详情:`Details`}),s([[/^📜 接力轨迹（共 (\d+) 条）$/,`📜 Relay Timeline ($1 turns)`],[/^🛡 后台静默护栏已触发 (\d+) 次（不白烧轮次）$/,`🛡 Silent Guards Triggered $1x (No Rounds Wasted)`],[/^(\d+) \/ (\d+) 轮$/,`Round $1 / $2`],[/^🎬 第 (\d+) 轮操作录屏$/,`🎬 Round $1 Operation Recording`],[/^核对码 (.+)$/,`Code $1`],[/^上限 (\d+) → (.+)$/,`Cap $1 → $2`],[/^🚀 追加 (.+) 轮并继续跑$/,`🚀 Add $1 Rounds & Resume`]]))}function u(e=``,t=null){if(e===`APPROVED`)return t?.mergeState===`merging`?{text:`合并中…`,tone:`teal`}:t?.mergeState===`merged`||t?.mergedToMain?{text:`已合并到主干`,tone:`green`}:{text:`已通过 · 待收尾`,tone:`green`};switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`SETTLED`:return{text:t?.mergedToMain?`已合并归档`:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function d(e={}){let{getHubState:s=()=>({hosts:[],relays:[]}),apiFetch:c=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:d=async()=>({ok:!0}),openSheet:f=()=>{},closeSheet:p=()=>{},openChat:m=()=>{},closeMobileChat:h=()=>{},rawCloseChat:g=null,isDesktopSplitLayout:_=()=>!1,trackOverlay:v=null,dismissOverlay:y=null,clearOverlaysForNavigation:b=null,mountSmartVideoElement:ee=null,onVideoContainerClosed:x=null,openImageLightbox:S=null,openFullscreenHtmlOverlay:C=null,onStageMounted:w=null,showToast:T=()=>{},dispatchHostCommand:te=async()=>({ok:!1}),renderAll:E=()=>{},documentRef:D=typeof document<`u`?document:null}=e,O=!1,k=!1,A=``,j=10,M=`auto`,N=!0,P=null,F=null,I=``,ne=!1,L=``,R=null,z=``,B=``,V=10,H=!1,U=!1,W=!1,G=!1,re=!1,ie=0,ae=``,K=``,q=[],J=!1;function oe(){if(!D)return;let e=D.querySelector(`.app-shell`)||D.body;if(e){if(!D.getElementById(`relayFullscreen`)){let t=D.createElement(`section`);if(t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t),typeof w==`function`)try{w(t)}catch{}}if(!D.getElementById(`relayExtendSheet`)){let t=D.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&p(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}oe();function se(){return O}function ce(){O=!1,k=!1,A=``,j=10,M=`auto`,P=null,X()}function le(e,t={}){O=!!e,O?he(t):k=!1,X(t)}function ue(){k=!k,X()}function de(e){A=String(e||``).trim(),X()}function fe(e){j=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),X()}function pe(e){M=e===`scoping`||e===`direct`?e:`auto`,X()}function me(){N=!N,X()}async function Y(e,t={}){let n=await c(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function he({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(ne&&i===I)return;let a=i!==I;I=i,a&&(F=null),ne=!0,a&&X();try{let a=await Y(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);a?.ok&&I===i&&(F=a)}catch{}finally{I===i&&(ne=!1,X())}}function X(e={}){let n=D?.getElementById(`newTaskModeSingleBtn`),r=D?.getElementById(`newTaskModeRelayBtn`),i=D?.getElementById(`newTaskHostLabel`),c=D?.getElementById(`newTaskRelaySmartSlot`),l=D?.getElementById(`newTaskSubmitBtn`),u=D?.getElementById(`newTaskInput`);if(n&&n.classList.toggle(`active`,!O),r&&(r.classList.toggle(`active`,O),r.classList.toggle(`is-relay`,O)),i&&(i.textContent=O?`💻 开发电脑`:`💻 执行电脑`),l&&(l.textContent=O?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,l.style.background=O?`#0d7a71`:``),u&&O&&!u.value?u.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:u&&!O&&(u.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!c)return;if(!O){c.style.display=`none`,c.innerHTML=``;return}c.style.display=`block`;let d=F,f=d?.hosts||[],p=t(Array.isArray(s()?.hosts)?s().hosts:f),m=A?f.find(e=>e.hostId===A):d?.recommendedVerifier,h=m?p[m.hostId]||m.hostName||`验收机`:`正在智能匹配验收机...`,g=m&&d?.builderHostId&&m.hostId===d.builderHostId,_=d?.gitCheck||null,v=!(!_?.checked||_.hasGitRemote||g);l&&O&&(v?(l.textContent=`⚠️ 请先换 Git 项目或改用本机双开`,l.style.background=`#d97706`):(l.textContent=g?`🚀 启动本机双开隔离闭环`:`🚀 一键自动建双机对话并开跑`,l.style.background=`#0d7a71`));let y=d?v?`项目「${d.project||`当前目录`}」${_?.isGitRepo?`还没有配置 Git 远程仓库`:`还没有初始化 Git 仓库`}，另一台电脑「${h}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`:g?`本机隔离双开（自动新建 2 个全新对话${_?.isGitRepo?` + 独立分支`:` · 纯本地目录`} · 最多 ${j} 轮）`:m?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 已有同名项目 · 仅推独立分支 · 最多 ${j} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${j} 轮`:`正在自动扫描各台电脑在线状态与项目 Git 状态...`,b=k?`
      <div class="nr-pair-adjust">
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🎬 验收电脑（已自动跳过离线或未开引擎的电脑）</div>
          <div class="nr-adjust-chips">
            ${f.map(e=>{let t=(m?.hostId||``)===e.hostId,n=!e.online||!e.hasHarness,r=e.hostId===d?.builderHostId?`${e.hostName}（本机双开）`:e.hostName,i=n?` · ${e.disabledReason||`不可用`}`:e.hasMatchingProject?` · 已有代码`:` · 自动clone`;return`
                <button
                  type="button"
                  class="nr-chip ${t?`selected`:``} ${n?`disabled`:``}"
                  ${n?`disabled`:`onclick="selectRelayVerifierHost('${o(e.hostId)}')"`}
                >${a(r)}${a(i)}</button>
              `}).join(``)||`<span style="font-size:11.5px;color:#64748b;">暂无其他在线电脑，将本机双开</span>`}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🔁 最大轮数（满轮硬锁死防烧额度，结束后可 +2/+5/+10 续轮）</div>
          <div class="nr-adjust-chips">
            ${[4,6,10,15].map(e=>`
              <button type="button" class="nr-chip ${j===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${M===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${M===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${M===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🛡 隔离区半夜免打扰</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${N?`selected`:``}" onclick="toggleRelayAutoApproveSafe()">${N?`✓ 已开启：隔离区常规测试免弹窗（删库/推主干仍拦截）`:`已关闭：每步命令均弹手机审批`}</button>
          </div>
        </div>
      </div>
    `:``,ee=v&&d?.builderHostId?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
           <button type="button" class="nr-chip selected" style="background:#d97706;border-color:#d97706;" onclick="selectRelayVerifierHost('${o(d.builderHostId)}')">💻 改用本机双开（免 Git）</button>
           <button type="button" class="nr-chip" onclick="openNewTaskProjectPickerSheet()">📂 换一个已上传 Git 的项目</button>
         </div>`:``;c.innerHTML=`
      <div class="nr-pair-card ${v?`is-warn`:``}" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title ${v?`is-warn`:``}">${v?`⚠️ 未检测到 Git 远程仓库，无法同步给 ${a(h)}`:`🤖 已自动配好验收机：${a(h)}`}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${k?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${a(y)}</div>
        ${ee}
        ${b}
      </div>
    `}async function ge({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){let o=F,s=A||o?.recommendedVerifier?.hostId||``,c=!!(s&&s===e);if(o?.gitCheck?.checked&&!o.gitCheck.hasGitRemote&&!c)return T(`⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」`),{ok:!1,code:`GIT_REMOTE_REQUIRED`};T(c?`🚀 正在启动本机双开隔离闭环...`:`🚀 正在校验 Git 并新建双机对话...`);try{let o=await Y(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:A||``,harness:t,model:i,maxRounds:j,startMode:M,autoApproveSafeCommands:N,allowSameHostFallback:c,sourceChat:P})});return o?.ok?(ce(),T(o.toast||`🔁 双机闭环已启动`),d(),o.relay?.id&&(L=o.relay.id,R=o.relay,$(),Q(o.relay.id)),o):(T(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return T(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function _e(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;P={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),le(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=D?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}T(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function ve(){return(Array.isArray(s()?.relays)?s().relays:[]).filter(e=>e&&e.isTopPinned)}function ye(){return(Array.isArray(s()?.relays)?s().relays:[]).filter(e=>e&&!e.isTopPinned)}function be(e=``,t=``){if(!t)return null;let n=Array.isArray(s()?.hosts)?s().hosts:[],r=n.find(t=>t&&t.hostId===e)||null,i=r?[r]:n;for(let e of i){let n=(Array.isArray(e?.bridgeState?.tasks)?e.bridgeState.tasks:[]).find(e=>e&&String(e.id)===String(t));if(n)return n}return null}function xe(e,t=``){if(!e)return t;let n=Array.isArray(e.transcript)?e.transcript:[],r=String(e.lastOutput||``).trim();if(!r||/^<<<(?:RELAY|AGENT_BOARD)_/i.test(r)){for(let e=n.length-1;e>=0;--e)if(n[e]?.role===`assistant`&&typeof n[e].text==`string`&&n[e].text.trim()){n[e].text.trim().length>r.length&&(r=n[e].text.trim());break}}if(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(r)){let e=/"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(r);if(e&&e[1]){let t=e[1].replace(/\\"/g,`"`).replace(/\\n/g,` `).trim().slice(0,52);if(t)return`${/<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(r)?`📋 已验收：`:`✅ 已交棒：`}${t}`}r=r.replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi,``).replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi,``).trim()}let i=(r.split(/\r?\n/).map(e=>e.trim()).find(Boolean)||``).replace(/\s+/g,` `).slice(0,56);return i?e.status===`running`&&!/^[⚠️✅🔧●📋]/.test(i)?`● ${i}`:i:e.status===`running`?`● 正在执行中…`:e.status===`approval`?`⏳ 等待审批确认…`:t}function Se(){let e=ve();if(e.length===0)return``;let n=Array.isArray(s()?.hosts)?s().hosts:[],r=t(n),i=(e,t,n)=>r[e]||t||n,c=e.map(e=>{let t=u(e.status,e.cleanupStatus),n=e.status===`APPROVED`&&e.cleanupStatus?.mergeState===`merging`,r=e.status===`APPROVED`&&(e.cleanupStatus?.mergeState===`merged`||e.cleanupStatus?.mergedToMain),s=String(e.status||``).startsWith(`PAUSED_`)||e.status===`ESCALATED_TO_HUMAN`,c=t.tone===`amber`?`is-paused`:t.tone===`green`?`is-approved`:``,l=t.tone===`amber`?`amber`:t.tone===`green`?`green`:``,d=e.status===`ACTIVE`&&e.nextTurnRole===`builder`||n,f=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,p=be(e.builder?.hostId,e.builder?.sessionId),m=be(e.verifier?.hostId,e.verifier?.sessionId),h=n?`● 正在合并到 ${e.baseBranch||`main`}…`:r?`✅ 已合并到 ${e.baseBranch||`main`}${e.cleanupStatus?.mergedCommitSha?` (${e.cleanupStatus.mergedCommitSha})`:``}`:d?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立开发会话`:`正在自动新建干净开发对话…`,g=f?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,_=p?xe(p,h):h,v=m?xe(m,g):g,y=i(e.builder?.hostId,e.builder?.hostName,`开发机`),b=i(e.verifier?.hostId,e.verifier?.hostName,`验收机`),ee=e.mode===`same_host`?` · 本机双开`:``,x=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${o(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${o(e.id)}')`,S=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${o(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${o(e.id)}')`,C=e.status===`PAUSED_TIMEOUT_OR_QUOTA`||e.status===`PAUSED_MANUAL`||e.status===`PAUSED_USER_TAKEOVER`,w=s&&e.pauseReason?`<div class="nr-group-pause-strip">
             <span class="nr-group-pause-txt">⚠️ ${a(e.pauseReason)}</span>
             ${C?`<button type="button" class="nr-group-retry-btn" onclick="event.stopPropagation(); resumeRelayById('${o(e.id)}')">🔄 重试本轮</button>`:``}
           </div>`:``;return`
        <div class="nr-group-card ${c}" data-relay-id="${a(e.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${o(e.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${a(e.title)}</span>
              <span class="nr-round-badge ${l}">${e.currentRound}/${e.maxRounds} 轮 · ${a(t.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${a(e.project)}${a(ee)}</span>
              <span>·</span>
              <span class="nr-group-cta">${e.pendingApprovalCount>0?`⚠️ ${e.pendingApprovalCount} 条待审批`:`进总览 & 看录屏 ›`}</span>
            </div>
          </div>
          ${w}
          <div class="nr-group-sub ${d?`is-active-turn`:``}" onclick="${x}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${a(y)} · 开发</span>
              <span class="nr-sub-summary">${a(_)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${f?`is-active-turn`:``}" onclick="${S}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${a(b)} · 验收</span>
              <span class="nr-sub-summary">${a(v)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
        </div>
      `}).join(``);return`
      <div class="nr-home-section" data-nr-home-active="1">
        <div class="session-group-header nr-home-sec-head">
          <span>🔁 双机闭环中</span>
          <span class="session-group-count">${e.length}</span>
        </div>
        <div class="nr-home-cards-wrap">${c}</div>
      </div>
    `}function Ce(e={}){let r=Math.max(1,Number(e?.limit)||6),i=ye().slice(0,r);if(i.length===0)return``;let c=Array.isArray(s()?.hosts)?s().hosts:[],l=t(c),u=(e,t)=>l[e]||t||``;return`
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:6px;">
        <div class="session-group-header nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="session-group-count">${i.length}</span>
        </div>
        <div class="nr-home-cards-wrap">
        ${i.map(e=>{let t=e.status===`CANCELLED`,r=e.cleanupStatus?.mergedCommitSha?` · ${e.cleanupStatus.mergedCommitSha}`:``,i=e.cleanupStatus?.mergedToMain?`✓ 已合并${r} · ${e.currentRound}轮`:t?`已放弃 · ${e.currentRound}轮`:`✓ 已收尾 · ${e.currentRound}轮`;return`
            <div class="nr-settled-card ${t?`is-cancelled`:``}" data-relay-settled-id="${a(e.id)}" onclick="openRelayStage('${o(e.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${a(e.title)}</span>
                <span class="nr-settled-badge ${t?`gray`:``}">${a(i)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${a(u(e.builder?.hostId,e.builder?.hostName))} ⇄ ${a(u(e.verifier?.hostId,e.verifier?.hostName))}</span>
                <span>·</span>
                <span>📁 ${a(e.project)}</span>
                <span>·</span>
                <span>${a(n(e.settledAt||e.updatedAt))}</span>
              </div>
            </div>
          `}).join(``)}
        </div>
      </div>
    `}function we(e){let t=(s()?.relays||[]).find(t=>t&&t.id===e);return t?[t.status||``,t.currentRound||0,t.maxRounds||0,t.updatedAt||0,t.pendingApprovalCount||0,t.pauseCode||``,t.cleanupStatus?.mergeState||``,t.cleanupStatus?.mergedCommitSha||``].join(`|`):``}function Z(){L=``,ae=``,K=``,J=!1;let e=D?.getElementById(`relayFullscreen`);e&&(typeof x==`function`&&x(e),e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`))}async function Q(e,{skipOverlayTrack:t=!1}={}){let n=String(e||``).trim();if(!n)return;L=n,z=``,ae=``,K=``,U=!1,J=!1,Oe();let r=D?.getElementById(`relayFullscreen`);if(r){if(typeof w==`function`)try{w(r)}catch{}r.classList.add(`open`),r.setAttribute(`aria-hidden`,`false`)}!t&&typeof v==`function`&&v(`relay-stage`,Z),$({force:!0}),await Ee({force:!0})}function Te(){typeof y==`function`?y(`relay-stage`,Z):Z()}async function Ee({force:e=!1}={}){if(!L||re&&!e)return;re=!0;let t=L;try{let e=await Y(`/api/relay/tasks/${encodeURIComponent(t)}`);e?.ok&&e.relay&&L===t&&(R=e.relay,ae=we(t),$())}catch{}finally{ie=Date.now(),re=!1}}function De(){if(!L)return;let e=we(L),t=Date.now();re||e&&e===ae&&t-ie<4e3||!e&&t-ie<4e3||Ee()}function Oe(){let e=D?.getElementById(`chatReturnBanner`);if(!e)return;if(!z){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(s()?.relays||[]).find(e=>e.id===z)||R,n=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${n?` · ${a(n)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function ke(e,t){let n=(s()?.relays||[]).find(t=>t.id===e)||(R?.id===e?R:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await Y(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(R=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(z=e,typeof b==`function`&&typeof g==`function`&&!_()?b(()=>{Z(),m(r,{skipOverlayTrack:!0}),Oe()},`chat`,g):(Te(),m(r),Oe())):T(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function Ae(e){L&&ke(L,e)}function je(){let e=z;z=``,Oe(),e&&typeof b==`function`&&typeof g==`function`?b(()=>{g(),Q(e,{skipOverlayTrack:!0})},`relay-stage`,Z):(h(),e&&Q(e))}function Me(){H=!H,$({force:!0})}function Ne(){U=!U,$({force:!0})}function Pe(){W=!W,W||(G=!1),$({force:!0})}function Fe(){G=!G,$({force:!0})}function Ie(e=0){let t=Math.max(0,Math.round(Number(e)||0));if(t<1e3)return`<1秒`;let n=Math.round(t/1e3),r=Math.floor(n/3600),i=Math.floor(n%3600/60),a=n%60;return r>0?i>0?`${r}小时${i}分`:`${r}小时`:i>0?a>0?`${i}分${a}秒`:`${i}分`:`${a}秒`}async function Le(){let e=String(R?.diagnostics?.exportText||``).trim();if(!e)T(`暂无可复制的诊断日志`);else{try{if(typeof navigator<`u`&&navigator.clipboard?.writeText){await navigator.clipboard.writeText(e),T(`📋 已复制黑匣子诊断报告`);return}}catch{}try{if(D){let t=D.createElement(`textarea`);t.value=e,t.style.position=`fixed`,t.style.opacity=`0`,D.body.appendChild(t),t.select(),D.execCommand(`copy`),t.remove(),T(`📋 已复制黑匣子诊断报告`)}}catch{T(`复制失败，请手动展开查看`)}}}function Re(e=0){if(!Array.isArray(q)||q.length===0)return;let t=Math.max(0,Math.min(q.length-1,Number(e)||0));typeof S==`function`?S({items:q.map(e=>({src:e.thumbUrl||e.fullUrl,origSrc:e.fullUrl||e.thumbUrl,title:e.label||e.name||`实测截图`,downloadUrl:e.fullUrl||e.thumbUrl})),index:t}):q[t]?.fullUrl&&typeof window<`u`&&window.open(q[t].fullUrl,`_blank`,`noopener`)}async function ze(){let e=R?.deliveryReport?.previewHtml;if(!e||!e.hostId||!e.relPath){T(`当前项目暂无可直接预览的网页入口`);return}if(typeof C!=`function`){T(`当前环境不支持网页沙箱预览`);return}T(`🔍 正在加载手机在线试玩页面…`);let t=[{hostId:e.hostId,cwd:e.cwd||``,agentId:e.agentId||``},...e.fallbackHostId&&e.fallbackCwd?[{hostId:e.fallbackHostId,cwd:e.fallbackCwd,agentId:e.fallbackAgentId||``}]:[]],n=e=>/<script\b[^>]*\bsrc\s*=\s*["'][^"']+\.(?:tsx|ts|jsx)(?:[?#][^"']*)?["']/i.test(String(e||``)),r=e=>{let t=String(e||``).replace(/\\/g,`/`).trim(),n=[t];if(!/(?:^|\/)(?:dist|build|public)\//i.test(t)){let e=t.lastIndexOf(`/`),r=e>0?t.slice(0,e):``;for(let e of[`dist/index.html`,`build/index.html`,`public/index.html`]){let t=r?`${r}/${e}`:e;n.includes(t)||n.push(t),r&&!n.includes(e)&&n.push(e)}}return n},i=async(e,t)=>{let n=new URLSearchParams({path:t,...e.cwd?{cwd:e.cwd}:{},...e.agentId?{agentId:e.agentId}:{}}).toString(),r=await c(`/api/hosts/${encodeURIComponent(e.hostId)}/fs/stream?${n}`);if(!r.ok)return{ok:!1,error:(await r.json().catch(()=>({})))?.error||`HTTP ${r.status}`};let i=await r.text(),a=r.headers?.get?.(`x-dsh-resolved-path`)||``,o=t;if(a)try{o=decodeURIComponent(a)}catch{o=a}let s=r.headers?.get?.(`x-dsh-sandbox-mt`)||``;return{ok:!0,rawHtml:i,resolvedRelPath:o,sandboxMt:s}},a=``,o=!1,s=r(e.relPath);for(let r of s)for(let s of t)try{let t=await i(s,r);if(!t.ok){a=t.error;continue}if(n(t.rawHtml)){o=!0;continue}C({title:e.title||t.resolvedRelPath,rawHtml:t.rawHtml,hostId:s.hostId,relPath:t.resolvedRelPath,cwd:s.cwd,agentId:s.agentId,sandboxMediaTicket:t.sandboxMt});return}catch(e){a=e?.message||String(e)}T(o?`⚠️ 这是未编译的源码入口（含 .tsx/.ts），需先构建 dist/index.html 后才能在手机直接试玩`:`❌ 无法打开试玩页面：`+(a||`文件不存在或宿主机离线`))}function Be(e,t){if(!e||!e.videoHlsUrl&&!e.videoStreamUrl)return``;let n=e.telemetry||{},r=n.overflowX===void 0?`手机实操录屏`:Number(n.overflowX)===0?`390px 零溢出`:`溢出 ${n.overflowX}`,i=e.videoStreamUrl||e.videoTranscodeUrl||``,o=e.videoTranscodeUrl||e.videoHlsUrl||i,s=e.videoStreamUrl||o,c=!!e.videoStreamUrl;return`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>${a(t)}</span>
          <span style="font-size:11px;color:#059669;">${a(r)}</span>
        </div>
        <div class="nr-video-slot" data-nr-video-slot="${a(e.videoPath||``)}">
          <div class="nr-video-wrap">
            <video
              class="nr-smart-video"
              data-video-path="${a(e.videoPath||``)}"
              data-hls-src="${c?``:a(e.videoHlsUrl||``)}"
              data-fallback-src="${a(c?i:o)}"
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
              <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${a(e.summary||`点击播放完整实操录屏`)}</span>
              ${s?`<a href="${a(s)}" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:none;font-weight:700;flex-shrink:0;margin-left:8px;">原片 ↗</a>`:``}
            </div>
          </div>
        </div>
      </div>
    `}function Ve(e){if(!e||typeof e.querySelectorAll!=`function`)return;let t=Array.from(e.querySelectorAll(`img[data-shot-src]`));if(t.length===0)return;let n=0,r=e=>new Promise(t=>{let n=e.dataset?.shotSrc||``;if(!n||!e.isConnected){t();return}let r=0,i=()=>{if(!e.isConnected){t();return}r+=1;let a=r===1?n:`${n}${n.includes(`?`)?`&`:`?`}_rt=${r}_${Date.now()}`;e.classList.add(`is-loading`),e.classList.remove(`is-failed`);let o=()=>{e.onload=null,e.onerror=null,t()};e.onload=()=>{e.classList.remove(`is-loading`,`is-failed`),o()},e.onerror=()=>{r<3&&e.isConnected?setTimeout(i,650*r):(e.classList.remove(`is-loading`),e.classList.add(`is-failed`),o())},e.src=a};i()}),i=async()=>{for(;n<t.length;){let e=n;n+=1,await r(t[e])}},a=Math.min(2,t.length);for(let e=0;e<a;e+=1)i()}function He(e=[]){return!Array.isArray(e)||e.length===0?``:`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>📸 关键画面图文走查（${e.length} 张）</span>
          <span style="font-size:11px;color:var(--muted,#64748b);">点击可放大滑看</span>
        </div>
        <div class="nr-shot-strip">
          ${e.map((e,t)=>`
            <button type="button" class="nr-shot-card" onclick="openRelayScreenshot(${t})">
              <img class="is-loading" data-shot-src="${a(e.thumbUrl||e.fullUrl)}" alt="${a(e.label||e.name||`截图`)}" decoding="async" />
              <span>${a(e.label||e.name||`截图 ${t+1}`)}</span>
            </button>
          `).join(``)}
        </div>
      </div>
    `}function $({force:e=!1}={}){let t=R&&R.id===L?R:(s()?.relays||[]).find(e=>e.id===L)||null,c=D?.getElementById(`relayStageTitle`),d=D?.getElementById(`relayStageSub`),f=D?.getElementById(`relayStageNavActions`),p=D?.getElementById(`relayStageBody`);if(!p)return;if(!t){c&&(c.textContent=`双机自动闭环`),d&&(d.textContent=`正在加载详情...`),p.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`,K=``;return}let m=u(t.status,t.cleanupStatus);c&&(c.textContent=t.title),d&&(d.textContent=`🌿 ${t.gitBranch} · 第 ${t.currentRound}/${t.maxRounds} 轮 · ${m.text}`),f&&(f.innerHTML=t.status===`ACTIVE`||t.status===`SCOPING`?`<button type="button" class="icon-pill-btn" onclick="pauseActiveRelay()">⏸ 暂停</button>`:`<span class="nr-round-badge ${m.tone===`amber`?`amber`:m.tone===`green`?`green`:``}">${a(m.text)}</span>`);let h=Array.isArray(t.lockedPasses)?t.lockedPasses:[],g=Array.isArray(t.contract?.acceptanceCriteria)?t.contract.acceptanceCriteria:[],_=Array.isArray(t.silentGuards)?t.silentGuards:[],v=Array.isArray(t.turns)?t.turns:[],y=v[v.length-1]||null,b=t.deliveryReport||null,S=Array.isArray(b?.screenshots)?b.screenshots:[],C=b?.latestVideo||[...v].reverse().find(e=>e.videoHlsUrl||e.videoStreamUrl||e.videoPath)||null,w=Array.isArray(t.liveApprovals)?t.liveApprovals:[],T=Math.min(100,Math.round(t.currentRound/Math.max(1,t.maxRounds)*100)),te=[t.id,t.status,t.currentRound,t.maxRounds,t.updatedAt||0,t.pauseCode||``,v.length,w.length,+!!H,+!!U,+!!W,+!!G,t.diagnostics?.summary?.totalEvents||0,C?.videoPath||``,S.length,+!!t.cleanupStatus?.mergedToMain,t.cleanupStatus?.mergeState||``,t.cleanupStatus?.mergedCommitSha||``].join(`|`);if(!e&&te===K)return;let E=p.querySelector?.(`video.nr-smart-video`)||null,O=!!(E&&E.dataset?.videoPath&&E.dataset.videoPath===(C?.videoPath||``)),k=O&&!E.error&&(!E.paused||E.readyState>0||E.networkState===2)&&E.closest?.(`.nr-video-wrap`)||null;if(!e&&E&&!E.paused&&!E.ended&&O){if(!J){J=!0;let e=()=>{J&&(J=!1,$({force:!0}))};E.addEventListener(`pause`,e,{once:!0}),E.addEventListener(`ended`,e,{once:!0})}return}K=te,q=S,J=!1,k&&typeof k.remove==`function`?k.remove():E&&typeof x==`function`&&x(p);let A=[];if(w.length>0){let e=w[0],t=e.role===`verifier`?`验收机`:`开发机`;A.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${t}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${a(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" onclick="approveRelayInlineCommand('${o(e.hostId)}','${o(e.code||``)}','${o(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" onclick="approveRelayInlineCommand('${o(e.hostId)}','${o(e.code||``)}','${o(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}t.status===`WAITING_SCOPE_CONFIRM`&&A.push(`
        <div class="nr-card success">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 请确认本次改造范围（确认后开跑第 1 轮）</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${g.map(e=>`• ${a(e)}`).join(`<br>`)||`• 按目标完成并自测通过`}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(t.contract?.nonGoals||[]).map(e=>`• ${a(e)}`).join(`<br>`)||`• 严禁改动 main 主干`}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="confirmActiveRelayScope()">✅ 确认范围，自动开跑第 1 轮</button>
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">取消任务</button>
          </div>
        </div>
      `),t.status===`PAUSED_DISPUTE`&&t.dispute&&A.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${a(t.builder?.hostName||`开发机`)} 说：</strong>${a(t.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${a(t.verifier?.hostName||`验收机`)} 说：</strong>${a(t.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="resolveActiveRelayDispute('builder')">听开发机（记入不做）</button>
            <button type="button" class="nr-btn teal" onclick="resolveActiveRelayDispute('verifier')">听验收机（补修此项）</button>
          </div>
        </div>
      `);let j=t.status===`APPROVED`||t.status===`SETTLED`,M=D?.getElementById(`relayInterveneInput`);if(M&&(M.placeholder=j?`💬 试玩后还有哪里想微调？直接说一句，自动安排修改…`:`随时插话纠偏（最高优先级发给两台电脑）...`),j){let e=Math.max(0,t.maxRounds-t.currentRound),r=Array.isArray(b?.fixedPlain)?b.fixedPlain:[],i=Array.isArray(b?.fixedIssues)?b.fixedIssues:[],o=r.length>0?r.length:i.length,s=Array.isArray(b?.highlights)?b.highlights:[],c=Array.isArray(b?.howToUse)?b.howToUse:[],l=Array.isArray(b?.changedFiles)?b.changedFiles:[],u=Array.isArray(b?.passedItems)&&b.passedItems.length>0?b.passedItems:h.map(e=>e.title),d=b?.completedAt?`完成于 ${n(b.completedAt)}`:``;A.push(`
        <div class="nr-card success">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-size:15px;font-weight:900;color:#10b981;">
              📋 终验交付报告 · ${t.status===`SETTLED`?`已归档`:`全部达标${e>0?`（省 ${e} 轮）`:``}`}
            </div>
            ${d?`<span style="font-size:11px;color:var(--muted,#64748b);white-space:nowrap;">${a(d)}</span>`:``}
          </div>

          <div class="nr-report-metrics">
            <div class="nr-metric-box">
              <strong>${t.currentRound}/${t.maxRounds} 轮</strong>
              <span>闭环轮次</span>
            </div>
            <div class="nr-metric-box">
              <strong>${o} 个</strong>
              <span>排掉的真坑</span>
            </div>
            <div class="nr-metric-box">
              <strong>${l.length} 个</strong>
              <span>改动文件</span>
            </div>
          </div>

          <div style="font-size:12.5px;color:var(--text,#0f172a);line-height:1.58;background:var(--subtle,#f8fafc);border:1px solid var(--border,#e2e8f0);border-radius:11px;padding:10px 11px;">
            <div style="font-weight:800;margin-bottom:4px;">✨ 这次帮你做成了什么</div>
            <div style="color:var(--text-secondary,#334155);">${a(t.pauseReason||b?.headline||y?.summary||`所有验收项已全部达标，可以直接体验成品。`)}</div>
            ${s.length>0?`
              <ul class="nr-highlights-list">
                ${s.map(e=>`<li>${a(e)}</li>`).join(``)}
              </ul>
            `:``}
            ${c.length>0?`
              <div class="nr-howto-box">
                <div style="font-weight:800;margin-bottom:3px;color:var(--text,#0f172a);">📱 手机上怎么用</div>
                ${c.map((e,t)=>`<div>${t+1}. ${a(e)}</div>`).join(``)}
              </div>
            `:``}
          </div>

          ${b?.previewHtml?`
            <button type="button" class="nr-preview-cta" onclick="openRelayLivePreview()">
              <span>🔍 手机在线试玩成品（直接点开体验）</span>
              <span style="font-weight:900;">试玩 ›</span>
            </button>
          `:``}

          ${C?Be(C,`🎬 第 ${C.round||t.currentRound} 轮全流程实操录屏`):``}

          ${He(S)}

          ${o>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🛡 过程中帮你排掉的真坑（已全部修完）</div>
              <div class="nr-fixed-list">
                ${r.length>0?r.map(e=>`
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${a(e.title)}</strong>
                        </div>
                        ${e.fix?`<div class="nr-fixed-ev">现在效果：${a(e.fix)}</div>`:``}
                      </div>
                    `).join(``):i.map(e=>`
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${a(e.title)}</strong>
                        </div>
                        ${e.evidence?`<div class="nr-fixed-ev">第 ${e.round} 轮检出：${a(e.evidence)}</div>`:``}
                      </div>
                    `).join(``)}
              </div>
            </div>
          `:``}

          ${u.length>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12px;font-weight:800;margin-bottom:5px;">✅ 最终达标项</div>
              <div class="nr-pills">
                ${u.map(e=>`<span class="nr-lock-pill">✓ ${a(e)}</span>`).join(``)}
              </div>
            </div>
          `:``}

          ${l.length>0?`
            <div class="nr-quiet-guard" onclick="toggleRelayChangedFiles()" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📂 本次共改动 ${l.length} 个文件（分支 <code>${a(t.gitBranch)}</code>）</span>
                <span style="color:#2563eb;font-weight:700;white-space:nowrap;flex-shrink:0;">${U?`收起`:`展开`}</span>
              </div>
              ${U?`<div class="nr-files-list">${l.map(e=>`<div>• <code>${a(e)}</code></div>`).join(``)}</div>`:``}
            </div>
          `:``}

          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${a(t.gitBranch)}</strong><br>
            🔒 主干状态：${t.cleanupStatus?.mergeState===`merging`?`<strong style="color:#0d7a71;">🔀 正在合并到 ${a(t.baseBranch||`main`)}…（卡片保留在首页顶部实时跟踪）</strong>`:t.cleanupStatus?.mergeState===`merged`||t.cleanupStatus?.mergedToMain?`<strong style="color:#059669;">✅ 已安全合并到 ${a(t.baseBranch||`main`)}${t.cleanupStatus?.mergedCommitSha?`（commit <code>${a(t.cleanupStatus.mergedCommitSha)}</code>）`:``}</strong>`:`<strong>${a(t.baseBranch||`main`)} 零改动</strong>（等你确认再合）`}<br>
            💻 协作双机：${a(t.builder?.hostName||``)} ⇄ ${a(t.verifier?.hostName||``)}
          </div>
          ${t.cleanupStatus?.mergeState===`merging`?`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" disabled style="opacity:0.72;cursor:wait;">⏳ 正在合并到 ${a(t.baseBranch||`main`)}…</button>
              <button type="button" class="nr-btn teal" onclick="openRelaySubChat('builder')">🔵 看合并进度 ›</button>
            </div>
          `:t.cleanupStatus?.mergeState===`merged`||t.cleanupStatus?.mergedToMain?`
            ${t.status===`SETTLED`?``:`
              <div class="nr-btn-row">
                <button type="button" class="nr-btn primary" onclick="settleActiveRelay('archive')">✓ 收起归档（可在顶部「🔁 闭环」随时回看）</button>
              </div>
            `}
          `:`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" onclick="settleActiveRelay('merge')">🔀 满意，合并到 ${a(t.baseBranch||`main`)} / 提 PR</button>
            </div>
          `}
          <div class="nr-btn-row">
            <button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
            ${t.status===`SETTLED`?``:`<button type="button" class="nr-btn" onclick="settleActiveRelay('cleanup')">🧹 归档并清理临时副本</button>`}
          </div>
        </div>
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(t.status)){let e=t.status===`PAUSED_MAX_ROUNDS`,n=t.status===`PAUSED_AUTH_OR_ENV`;A.push(`
        <div class="nr-card warning">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${a(m.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${a(t.pauseReason||`任务已暂停，等待你决定下一步。`)}</div>
          ${t.pauseDetail?`<div style="font-size:11.5px;color:var(--amber,#92400e);background:var(--surface,#fff);padding:7px 9px;border-radius:8px;border:1px solid var(--border);">${a(t.pauseDetail)}</div>`:``}
          <div class="nr-btn-row">
            ${e?`<button type="button" class="nr-btn primary" onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`:`<button type="button" class="nr-btn amber" onclick="resumeActiveRelay()">▶ 继续自动接力</button>`}
            ${n?`<button type="button" class="nr-btn teal" onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`:`<button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 续轮</button>`}
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `)}if(j||(A.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>达标进度（已过项自动锁定防改坏）</span>
            <span style="color:#0d7a71;">${t.currentRound} / ${t.maxRounds} 轮</span>
          </div>
          <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${T}%;"></div></div>
          <div class="nr-pills">
            ${h.length>0?h.map(e=>`<span class="nr-lock-pill">✓ ${a(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
          </div>
        </div>
      `),C&&(C.videoHlsUrl||C.videoStreamUrl)&&A.push(`<div class="nr-card">${Be(C,`🎬 第 ${C.round||t.currentRound} 轮操作录屏`)}</div>`),S.length>0&&A.push(`<div class="nr-card">${He(S)}</div>`)),_.length>0){let e=_[_.length-1];A.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默自救 ${_.length} 次（0 轮次修复，未打扰你）</span>
            <span style="color:#2563eb;font-weight:700;">${H?`收起`:`详情`}</span>
          </div>
          ${H?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${_.map(e=>`<div>• ${a(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${a(e.message)}</div>`}
        </div>
      `)}v.length>0&&A.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${v.length} 条）</div>
          ${[...v].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${a(e.summary)}${e.commitSha?` (<code>${a(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `);let N=t.diagnostics||null;if(N&&N.summary){let e=N.summary,t=Array.isArray(N.events)?N.events:[],n=(e.duplicateBlockedCount||0)+(e.autoHealCount||0)+(e.streamAutoResumeCount||0)+(e.contextResetCount||0),r=e=>e===`error`?`err`:e===`warn`?`warn`:e===`guard`?`guard`:`info`,i={RELAY_CREATED:`启动闭环`,WORKTREE_PREPARED:`隔离就绪`,SCOPE_CONFIRMED:`确认范围`,DISPATCH_SENT:`派发指令`,DISPATCH_SKIPPED_RUNNING:`防重拦截`,DISPATCH_DEDUPED:`防重去重`,DISPATCH_LOCKED_RACE:`并发拦截`,INTERVENE_QUEUED_WHILE_RUNNING:`插话排队`,EXTEND_RACE_DEDUPED:`并发合并`,BOSS_NOTE_QUEUED:`记下插话`,BOSS_NOTE_CONSUMED:`落实插话`,STREAM_CRASH_AUTO_RESUME:`断流续写`,PROTOCOL_SELF_HEAL:`0轮自愈`,AUTO_HEAL_AFTER_RETRY:`重试自愈`,HOST_GIT_PUSH_OK:`后台代推`,HOST_GIT_PUSH_FAILED:`代推失败`,HOST_GIT_PUSH_SKIPPED:`跳过代推`,HOST_GIT_PUSH_LEGACY_FALLBACK:`旧端兼容`,SCREENSHOTS_FORWARDED:`跨机传图`,SCREENSHOT_FORWARDED:`跨机传图`,CONTEXT_RESET_HANDOFF:`清爽换棒`,CONTEXT_RESET:`清爽换棒`,HANDOFF_ACCEPTED:`开发交棒`,REVIEW_REJECTED:`验收打回`,REVIEW_APPROVED:`验收通过`,EVIDENCE_REQUIRED:`证据补全`,EVIDENCE_REJECTED:`证据补全`,P2_CANNOT_BLOCK:`小瑕放行`,ROUNDS_EXTENDED:`追加续轮`,EXTENDED:`追加续轮`,PAUSED:`安全暂停`,MANUAL_PAUSE:`手动暂停`,HOST_OFFLINE:`电脑离线`,USER_TAKEOVER:`人工接管`,TURN_TIMEOUT:`本轮超时`,STREAM_INTERRUPTED:`连接中断`,QUOTA_EXCEEDED:`额度受限`,GIT_AUTH_REQUIRED:`缺少授权`,MISSING_HANDOFF:`缺交棒单`,MISSING_REVIEW:`缺验收单`,DISPUTE_OPENED:`分歧待裁`,DISPUTE_RESOLVED:`分歧已裁`,MERGED_TO_MAIN:`已并主干`,SETTLED:`已归档`},o=e=>i[String(e||``).trim()]||String(e||`事件`),s=e=>{try{let t=new Date(e);return`${String(t.getHours()).padStart(2,`0`)}:${String(t.getMinutes()).padStart(2,`0`)}:${String(t.getSeconds()).padStart(2,`0`)}`}catch{return``}};A.push(`
        <div class="nr-card nr-diag-card" data-nr-diag-card="1">
          <button type="button" class="nr-diag-head" onclick="toggleRelayDiagnostics()">
            <span class="nr-diag-head-title">🔍 运转黑匣子日志（${t.length} 条）</span>
            <span class="nr-diag-head-toggle">${W?`收起 ▴`:`展开排查 ▾`}</span>
          </button>
          <div class="nr-diag-strip">
            <span>总耗时 <strong>${a(Ie(e.totalElapsedMs))}</strong></span>
            <span>干活 <strong>${a(Ie(e.activeWorkMs))}</strong></span>
            <span>等待 <strong>${a(Ie(e.waitingOrIdleMs))}</strong></span>
            <span>全程护栏 <strong>${n}次</strong></span>
          </div>
          ${W?`
            <div class="nr-diag-metrics">
              <div class="nr-diag-pill">防重派 <strong>${e.duplicateBlockedCount||0}</strong></div>
              <div class="nr-diag-pill">0轮自愈 <strong>${e.autoHealCount||0}</strong></div>
              <div class="nr-diag-pill">断流续写 <strong>${e.streamAutoResumeCount||0}</strong></div>
              <div class="nr-diag-pill">后台代推 <strong>${e.hostGitPushCount||0}</strong></div>
              <div class="nr-diag-pill">跨机传图 <strong>${e.screenshotForwardCount||0}</strong></div>
              <div class="nr-diag-pill">清爽换棒 <strong>${e.contextResetCount||0}</strong></div>
            </div>
            <div class="nr-diag-events">
              ${[...t].reverse().slice(0,G?40:8).map(e=>`
                <div class="nr-diag-row">
                  <span class="nr-diag-time">${a(s(e.ts))}</span>
                  <span class="nr-diag-badge is-${r(e.level)}">${a(o(e.code))}</span>
                  <span class="nr-diag-msg">${a(e.message)}</span>
                </div>
              `).join(``)||`<div class="nr-diag-empty">暂无事件记录</div>`}
            </div>
            ${t.length>8?`
              <button type="button" class="nr-diag-more-btn" onclick="toggleRelayDiagnosticsAll()">
                ${G?`收起至最近 8 条 ▴`:`展开查看全部 ${t.length} 条记录 ▾`}
              </button>
            `:``}
            <div class="nr-btn-row" style="margin-top:4px;">
              <button type="button" class="nr-btn teal nr-diag-copy-btn" onclick="copyRelayDiagnostics()">📋 复制完整黑匣子诊断单</button>
            </div>
          `:``}
        </div>
      `)}p.innerHTML=A.join(``);let P=p.querySelector?.(`.nr-video-slot`);if(k&&P)P.innerHTML=``,P.appendChild(k);else{k&&typeof x==`function`&&x(k);let e=p.querySelector?.(`video.nr-smart-video`);e&&typeof ee==`function`&&ee(e)}if(Ve(p),r()===`en`){l();let e=D?.getElementById(`relayFullscreen`);e&&i(e,`en`)}}function Ue(e=``){B=String(e||L||``).trim(),B&&(V=10,Ge(),f(`relayExtendSheet`))}function We(e){V=e===`custom`?`custom`:Number(e)||10,Ge()}function Ge(){let e=D?.getElementById(`relayExtendBody`);if(!e)return;let t=R?.id===B?R:(s()?.relays||[]).find(e=>e.id===B),n=t?.currentRound||0,a=t?.maxRounds||10,o=Array.isArray(t?.lockedPasses)?t.lockedPasses.length:t?.lockedPassCount||0,c=V===`custom`?`N`:V,u=V===`custom`?`新上限`:a+V;e.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${o} 项已锁定通过</strong>，直接从第 ${n+1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[{v:2,t:`+2 轮`,s:`微调收尾`},{v:5,t:`+5 轮`,s:`常规续跑`},{v:10,t:`+10 轮`,s:`深度攻克`},{v:`custom`,t:`自定义`,s:`输入数字`}].map(e=>`
          <button type="button" class="nr-extend-opt ${V===e.v?`selected`:``}" onclick="selectRelayExtendPreset(${e.v===`custom`?`'custom'`:e.v})">
            <strong>${e.t}</strong>
            <span>${e.s}</span>
          </button>
        `).join(``)}
      </div>
      ${V===`custom`?`
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      `:``}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${a} → ${u}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${c} 轮并继续跑</button>
    `,r()===`en`&&(l(),i(e,`en`))}async function Ke(){if(!B)return;let e=10;if(V===`custom`){let t=D?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(V)||10;let t=String(D?.getElementById(`relayExtendNote`)?.value||``).trim();p(`relayExtendSheet`);let n=await Y(`/api/relay/tasks/${encodeURIComponent(B)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(R=n.relay),T(n.toast||`🚀 已追加 ${e} 轮`),$(),d()):T(`❌ 续轮失败：`+(n?.error||`请重试`))}async function qe(){if(!L)return;let e=await Y(`/api/relay/tasks/${encodeURIComponent(L)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(R=e.relay),T(`✅ 已确认范围，开始第 1 轮开发`),$(),d()):T(`❌ `+(e?.error||`操作失败`))}async function Je(){if(!L)return;let e=D?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){T(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=R?.id===L?R:null;if(n&&(n.status===`APPROVED`||n.status===`SETTLED`)){let e=n.currentRound>=n.maxRounds?`/api/relay/tasks/${encodeURIComponent(L)}/extend`:`/api/relay/tasks/${encodeURIComponent(L)}/resume`,r=n.currentRound>=n.maxRounds?{extraRounds:2,note:t}:{note:t},i=await Y(e,{method:`POST`,body:JSON.stringify(r)});i?.ok?(i.relay&&(R=i.relay),T(`✨ 已按你的微调意见重新唤醒开发机`),$({force:!0}),d()):T(`❌ `+(i?.error||`发送失败`));return}let r=await Y(`/api/relay/tasks/${encodeURIComponent(L)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});r?.ok?(r.relay&&(R=r.relay),T(r.toast||`💬 已下发老板插话`),$({force:!0}),d()):T(`❌ `+(r?.error||`发送失败`))}async function Ye(){if(!L)return;let e=await Y(`/api/relay/tasks/${encodeURIComponent(L)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(R=e.relay),T(`⏸ 已暂停自动接力`),$(),d())}async function Xe(e,t={}){let n=String(e||``).trim();if(!n)return;let r=await Y(`/api/relay/tasks/${encodeURIComponent(n)}/resume`,{method:`POST`,body:JSON.stringify(t||{})});r?.ok?(L===n&&r.relay&&(R=r.relay),T(r.toast||`▶ 已恢复自动接力`),L===n&&$(),d()):T(`❌ `+(r?.error||`恢复失败`))}async function Ze(e={}){L&&await Xe(L,e)}async function Qe(e){if(!L)return;let t=await Y(`/api/relay/tasks/${encodeURIComponent(L)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(R=t.relay),T(t.toast||`⚖️ 裁决已下发`),$(),d()):T(`❌ `+(t?.error||`操作失败`))}async function $e(e){if(!L)return;let t=await Y(`/api/relay/tasks/${encodeURIComponent(L)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(R=t.relay),T(t.toast||`✓ 已完成收尾`),$(),await d(),E()):T(`❌ `+(t?.error||`操作失败`))}async function et(e,t,n,r){if(!e||!t)return;let i=await te(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(T(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void Ee(),1e3)):T(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:se,resetNewTaskRelayDraft:ce,setNewTaskRelayMode:le,toggleNewTaskRelayAdjust:ue,selectRelayVerifierHost:de,selectRelayMaxRounds:fe,selectRelayStartMode:pe,toggleRelayAutoApproveSafe:me,refreshPairPlan:he,updateNewTaskRelayDom:X,launchFromNewTask:ge,startRelayFromSession:_e,getActiveRelays:ve,getSettledRelays:ye,renderHomeTopRelaysHtml:Se,renderHomeSettledRelaysHtml:Ce,openRelayStage:Q,closeRelayStage:Te,refreshActiveRelay:Ee,onHubStateUpdated:De,openRelaySubChatById:ke,openRelaySubChat:Ae,returnToRelayOverview:je,toggleGuardDetails:Me,toggleChangedFiles:Ne,toggleDiagnostics:Pe,toggleDiagnosticsAll:Fe,copyRelayDiagnostics:Le,openRelayScreenshot:Re,openRelayLivePreview:ze,openRelayExtendSheet:Ue,selectRelayExtendPreset:We,submitRelayExtend:Ke,confirmActiveRelayScope:qe,sendRelayIntervene:Je,pauseActiveRelay:Ye,resumeActiveRelay:Ze,resumeRelayById:Xe,resolveActiveRelayDispute:Qe,settleActiveRelay:$e,approveRelayInlineCommand:et}}export{d as createNativeRelayController};