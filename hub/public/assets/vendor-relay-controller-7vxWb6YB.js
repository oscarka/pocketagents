import{a as e,f as t,l as n,u as r}from"./index-VRufYVmW.js";function i(e=``){switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`APPROVED`:return{text:`已通过 · 待收尾`,tone:`green`};case`SETTLED`:return{text:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function a(a={}){let{getHubState:o=()=>({hosts:[],relays:[]}),apiFetch:s=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:c=async()=>({ok:!0}),openSheet:l=()=>{},closeSheet:u=()=>{},openChat:d=()=>{},closeMobileChat:f=()=>{},rawCloseChat:p=null,isDesktopSplitLayout:m=()=>!1,trackOverlay:h=null,dismissOverlay:g=null,clearOverlaysForNavigation:_=null,showToast:v=()=>{},dispatchHostCommand:y=async()=>({ok:!1}),renderAll:b=()=>{},documentRef:x=typeof document<`u`?document:null}=a,S=!1,C=!1,w=``,T=10,E=`auto`,D=!1,O=null,k=null,ee=``,A=!1,j=``,M=null,N=``,P=``,F=10,I=!1,L=!1,R=0,z=``;function te(){if(!x)return;let e=x.querySelector(`.app-shell`)||x.body;if(e){if(!x.getElementById(`relayFullscreen`)){let t=x.createElement(`section`);t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t)}if(!x.getElementById(`relayExtendSheet`)){let t=x.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&u(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}te();function ne(){return S}function re(){S=!1,C=!1,w=``,T=10,E=`auto`,O=null,U()}function B(e,t={}){S=!!e,S?H(t):C=!1,U(t)}function ie(){C=!C,U()}function ae(e){w=String(e||``).trim(),U()}function oe(e){T=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),U()}function se(e){E=e===`scoping`||e===`direct`?e:`auto`,U()}function ce(){D=!D,U()}async function V(e,t={}){let n=await s(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function H({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(!(A&&i===ee)){ee=i,A=!0;try{let i=await V(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);i?.ok&&(k=i)}catch{}finally{A=!1,U()}}}function U(t={}){let i=x?.getElementById(`newTaskModeSingleBtn`),a=x?.getElementById(`newTaskModeRelayBtn`),s=x?.getElementById(`newTaskHostLabel`),c=x?.getElementById(`newTaskRelaySmartSlot`),l=x?.getElementById(`newTaskSubmitBtn`),u=x?.getElementById(`newTaskInput`);if(i&&i.classList.toggle(`active`,!S),a&&(a.classList.toggle(`active`,S),a.classList.toggle(`is-relay`,S)),s&&(s.textContent=S?`💻 开发电脑`:`💻 执行电脑`),l&&(l.textContent=S?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,l.style.background=S?`#0d7a71`:``),u&&S&&!u.value?u.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:u&&!S&&(u.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!c)return;if(!S){c.style.display=`none`,c.innerHTML=``;return}c.style.display=`block`;let d=k,f=d?.hosts||[],p=e(Array.isArray(o()?.hosts)?o().hosts:f),m=w?f.find(e=>e.hostId===w):d?.recommendedVerifier,h=m?p[m.hostId]||m.hostName||`验收机`:`正在智能匹配验收机...`,g=m&&d?.builderHostId&&m.hostId===d.builderHostId,_=d?.gitCheck||null,v=!(!_?.checked||_.hasGitRemote||g);l&&S&&(v?(l.textContent=`⚠️ 请先换 Git 项目或改用本机双开`,l.style.background=`#d97706`):(l.textContent=g?`🚀 启动本机双开隔离闭环`:`🚀 一键自动建双机对话并开跑`,l.style.background=`#0d7a71`));let y=d?v?`项目「${d.project||`当前目录`}」${_?.isGitRepo?`还没有配置 Git 远程仓库`:`还没有初始化 Git 仓库`}，另一台电脑「${h}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`:g?`本机隔离双开（自动新建 2 个全新对话${_?.isGitRepo?` + 独立分支`:` · 纯本地目录`} · 最多 ${T} 轮）`:m?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 已有同名项目 · 仅推独立分支 · 最多 ${T} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${T} 轮`:`正在自动扫描各台电脑在线状态与项目 Git 状态...`,b=C?`
      <div class="nr-pair-adjust">
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🎬 验收电脑（已自动跳过离线或未开引擎的电脑）</div>
          <div class="nr-adjust-chips">
            ${f.map(e=>{let t=(m?.hostId||``)===e.hostId,i=!e.online||!e.hasHarness,a=e.hostId===d?.builderHostId?`${e.hostName}（本机双开）`:e.hostName,o=i?` · ${e.disabledReason||`不可用`}`:e.hasMatchingProject?` · 已有代码`:` · 自动clone`;return`
                <button
                  type="button"
                  class="nr-chip ${t?`selected`:``} ${i?`disabled`:``}"
                  ${i?`disabled`:`onclick="selectRelayVerifierHost('${r(e.hostId)}')"`}
                >${n(a)}${n(o)}</button>
              `}).join(``)||`<span style="font-size:11.5px;color:#64748b;">暂无其他在线电脑，将本机双开</span>`}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🔁 最大轮数（满轮硬锁死防烧额度，结束后可 +2/+5/+10 续轮）</div>
          <div class="nr-adjust-chips">
            ${[4,6,10,15].map(e=>`
              <button type="button" class="nr-chip ${T===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${E===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${E===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${E===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
      </div>
    `:``,D=v&&d?.builderHostId?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
           <button type="button" class="nr-chip selected" style="background:#d97706;border-color:#d97706;" onclick="selectRelayVerifierHost('${r(d.builderHostId)}')">💻 改用本机双开（免 Git）</button>
           <button type="button" class="nr-chip" onclick="openNewTaskProjectPickerSheet()">📂 换一个已上传 Git 的项目</button>
         </div>`:``;c.innerHTML=`
      <div class="nr-pair-card ${v?`is-warn`:``}" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title ${v?`is-warn`:``}">${v?`⚠️ 未检测到 Git 远程仓库，无法同步给 ${n(h)}`:`🤖 已自动配好验收机：${n(h)}`}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${C?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${n(y)}</div>
        ${D}
        ${b}
      </div>
    `}async function le({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){let o=k,s=w||o?.recommendedVerifier?.hostId||``,l=!!(s&&s===e);if(o?.gitCheck?.checked&&!o.gitCheck.hasGitRemote&&!l)return v(`⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」`),{ok:!1,code:`GIT_REMOTE_REQUIRED`};v(l?`🚀 正在启动本机双开隔离闭环...`:`🚀 正在校验 Git 并新建双机对话...`);try{let o=await V(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:w||``,harness:t,model:i,maxRounds:T,startMode:E,autoApproveSafeCommands:D,allowSameHostFallback:l,sourceChat:O})});return o?.ok?(re(),v(o.toast||`🔁 双机闭环已启动`),c(),o.relay?.id&&(j=o.relay.id,M=o.relay,Q(),Y(o.relay.id)),o):(v(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return v(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function ue(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;O={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),B(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=x?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}v(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function W(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&e.isTopPinned)}function G(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&!e.isTopPinned)}function K(e=``,t=``){if(!t)return null;let n=Array.isArray(o()?.hosts)?o().hosts:[],r=n.find(t=>t&&t.hostId===e)||null,i=r?[r]:n;for(let e of i){let n=(Array.isArray(e?.bridgeState?.tasks)?e.bridgeState.tasks:[]).find(e=>e&&String(e.id)===String(t));if(n)return n}return null}function q(e,t=``){if(!e)return t;let n=Array.isArray(e.transcript)?e.transcript:[],r=String(e.lastOutput||``).trim();if(!r||/^<<<(?:RELAY|AGENT_BOARD)_/i.test(r)){for(let e=n.length-1;e>=0;--e)if(n[e]?.role===`assistant`&&typeof n[e].text==`string`&&n[e].text.trim()){n[e].text.trim().length>r.length&&(r=n[e].text.trim());break}}if(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(r)){let e=/"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(r);if(e&&e[1]){let t=e[1].replace(/\\"/g,`"`).replace(/\\n/g,` `).trim().slice(0,52);if(t)return`${/<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(r)?`📋 已验收：`:`✅ 已交棒：`}${t}`}r=r.replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi,``).replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi,``).trim()}let i=(r.split(/\r?\n/).map(e=>e.trim()).find(Boolean)||``).replace(/\s+/g,` `).slice(0,56);return i?e.status===`running`&&!/^[⚠️✅🔧●📋]/.test(i)?`● ${i}`:i:e.status===`running`?`● 正在执行中…`:e.status===`approval`?`⏳ 等待审批确认…`:t}function de(){let t=W();if(t.length===0)return``;let a=Array.isArray(o()?.hosts)?o().hosts:[],s=e(a),c=(e,t,n)=>s[e]||t||n,l=t.map(e=>{let t=i(e.status),a=String(e.status||``).startsWith(`PAUSED_`)||e.status===`ESCALATED_TO_HUMAN`,o=t.tone===`amber`?`is-paused`:t.tone===`green`?`is-approved`:``,s=t.tone===`amber`?`amber`:t.tone===`green`?`green`:``,l=e.status===`ACTIVE`&&e.nextTurnRole===`builder`,u=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,d=K(e.builder?.hostId,e.builder?.sessionId),f=K(e.verifier?.hostId,e.verifier?.sessionId),p=l?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立开发会话`:`正在自动新建干净开发对话…`,m=u?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,h=d?q(d,p):p,g=f?q(f,m):m,_=c(e.builder?.hostId,e.builder?.hostName,`开发机`),v=c(e.verifier?.hostId,e.verifier?.hostName,`验收机`),y=e.mode===`same_host`?` · 本机双开`:``,b=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,x=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,S=e.status===`PAUSED_TIMEOUT_OR_QUOTA`||e.status===`PAUSED_MANUAL`||e.status===`PAUSED_USER_TAKEOVER`,C=a&&e.pauseReason?`<div class="nr-group-pause-strip">
             <span class="nr-group-pause-txt">⚠️ ${n(e.pauseReason)}</span>
             ${S?`<button type="button" class="nr-group-retry-btn" onclick="event.stopPropagation(); resumeRelayById('${r(e.id)}')">🔄 重试本轮</button>`:``}
           </div>`:``;return`
        <div class="nr-group-card ${o}" data-relay-id="${n(e.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${r(e.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${n(e.title)}</span>
              <span class="nr-round-badge ${s}">${e.currentRound}/${e.maxRounds} 轮 · ${n(t.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${n(e.project)}${n(y)}</span>
              <span>·</span>
              <span class="nr-group-cta">${e.pendingApprovalCount>0?`⚠️ ${e.pendingApprovalCount} 条待审批`:`进总览 & 看录屏 ›`}</span>
            </div>
          </div>
          ${C}
          <div class="nr-group-sub ${l?`is-active-turn`:``}" onclick="${b}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${n(_)} · 开发</span>
              <span class="nr-sub-summary">${n(h)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${u?`is-active-turn`:``}" onclick="${x}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${n(v)} · 验收</span>
              <span class="nr-sub-summary">${n(g)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
        </div>
      `}).join(``);return`
      <div class="nr-home-section" data-nr-home-active="1">
        <div class="session-group-header nr-home-sec-head">
          <span>🔁 双机闭环中</span>
          <span class="session-group-count">${t.length}</span>
        </div>
        <div class="nr-home-cards-wrap">${l}</div>
      </div>
    `}function fe(){let i=G().slice(0,6);if(i.length===0)return``;let a=Array.isArray(o()?.hosts)?o().hosts:[],s=e(a),c=(e,t)=>s[e]||t||``;return`
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:6px;">
        <div class="session-group-header nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="session-group-count">${i.length}</span>
        </div>
        <div class="nr-home-cards-wrap">
        ${i.map(e=>{let i=e.status===`CANCELLED`,a=e.cleanupStatus?.mergedToMain?`✓ 已合并 · ${e.currentRound}轮`:i?`已放弃 · ${e.currentRound}轮`:`✓ 已收尾 · ${e.currentRound}轮`;return`
            <div class="nr-settled-card ${i?`is-cancelled`:``}" data-relay-settled-id="${n(e.id)}" onclick="openRelayStage('${r(e.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${n(e.title)}</span>
                <span class="nr-settled-badge ${i?`gray`:``}">${n(a)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${n(c(e.builder?.hostId,e.builder?.hostName))} ⇄ ${n(c(e.verifier?.hostId,e.verifier?.hostName))}</span>
                <span>·</span>
                <span>📁 ${n(e.project)}</span>
                <span>·</span>
                <span>${n(t(e.settledAt||e.updatedAt))}</span>
              </div>
            </div>
          `}).join(``)}
        </div>
      </div>
    `}function pe(e){let t=(o()?.relays||[]).find(t=>t&&t.id===e);return t?[t.status||``,t.currentRound||0,t.maxRounds||0,t.updatedAt||0,t.pendingApprovalCount||0,t.pauseCode||``].join(`|`):``}function J(){j=``,z=``;let e=x?.getElementById(`relayFullscreen`);e&&(e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`))}async function Y(e,{skipOverlayTrack:t=!1}={}){let n=String(e||``).trim();if(!n)return;j=n,N=``,z=``,Z();let r=x?.getElementById(`relayFullscreen`);r&&(r.classList.add(`open`),r.setAttribute(`aria-hidden`,`false`)),!t&&typeof h==`function`&&h(`relay-stage`,J),Q(),await X({force:!0})}function me(){typeof g==`function`?g(`relay-stage`,J):J()}async function X({force:e=!1}={}){if(!j||L&&!e)return;L=!0;let t=j;try{let e=await V(`/api/relay/tasks/${encodeURIComponent(t)}`);e?.ok&&e.relay&&j===t&&(M=e.relay,z=pe(t),Q())}catch{}finally{R=Date.now(),L=!1}}function he(){if(!j)return;let e=pe(j),t=Date.now();L||e&&e===z&&t-R<4e3||!e&&t-R<4e3||X()}function Z(){let e=x?.getElementById(`chatReturnBanner`);if(!e)return;if(!N){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(o()?.relays||[]).find(e=>e.id===N)||M,r=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${r?` · ${n(r)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function ge(e,t){let n=(o()?.relays||[]).find(t=>t.id===e)||(M?.id===e?M:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await V(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(M=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(N=e,typeof _==`function`&&typeof p==`function`&&!m()?_(()=>{J(),d(r,{skipOverlayTrack:!0}),Z()},`chat`,p):(me(),d(r),Z())):v(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function _e(e){j&&ge(j,e)}function ve(){let e=N;N=``,Z(),e&&typeof _==`function`&&typeof p==`function`?_(()=>{p(),Y(e,{skipOverlayTrack:!0})},`relay-stage`,J):(f(),e&&Y(e))}function ye(){I=!I,Q()}function Q(){let e=M&&M.id===j?M:(o()?.relays||[]).find(e=>e.id===j)||null,t=x?.getElementById(`relayStageTitle`),a=x?.getElementById(`relayStageSub`),s=x?.getElementById(`relayStageNavActions`),c=x?.getElementById(`relayStageBody`);if(!c)return;if(!e){t&&(t.textContent=`双机自动闭环`),a&&(a.textContent=`正在加载详情...`),c.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`;return}let l=i(e.status);t&&(t.textContent=e.title),a&&(a.textContent=`🌿 ${e.gitBranch} · 第 ${e.currentRound}/${e.maxRounds} 轮 · ${l.text}`),s&&(s.innerHTML=e.status===`ACTIVE`||e.status===`SCOPING`?`<button type="button" class="icon-pill-btn" onclick="pauseActiveRelay()">⏸ 暂停</button>`:`<span class="nr-round-badge ${l.tone===`amber`?`amber`:l.tone===`green`?`green`:``}">${n(l.text)}</span>`);let u=Array.isArray(e.lockedPasses)?e.lockedPasses:[],d=Array.isArray(e.contract?.acceptanceCriteria)?e.contract.acceptanceCriteria:[],f=Array.isArray(e.silentGuards)?e.silentGuards:[],p=Array.isArray(e.turns)?e.turns:[],m=p[p.length-1]||null,h=[...p].reverse().find(e=>e.videoStreamUrl||e.videoPath)||null,g=Array.isArray(e.liveApprovals)?e.liveApprovals:[],_=Math.min(100,Math.round(e.currentRound/Math.max(1,e.maxRounds)*100)),v=[];if(g.length>0){let e=g[0],t=e.role===`verifier`?`验收机`:`开发机`;v.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${t}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${n(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}if(e.status===`WAITING_SCOPE_CONFIRM`&&v.push(`
        <div class="nr-card success">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 请确认本次改造范围（确认后开跑第 1 轮）</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${d.map(e=>`• ${n(e)}`).join(`<br>`)||`• 按目标完成并自测通过`}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(e.contract?.nonGoals||[]).map(e=>`• ${n(e)}`).join(`<br>`)||`• 严禁改动 main 主干`}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="confirmActiveRelayScope()">✅ 确认范围，自动开跑第 1 轮</button>
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">取消任务</button>
          </div>
        </div>
      `),e.status===`PAUSED_DISPUTE`&&e.dispute&&v.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${n(e.builder?.hostName||`开发机`)} 说：</strong>${n(e.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${n(e.verifier?.hostName||`验收机`)} 说：</strong>${n(e.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="resolveActiveRelayDispute('builder')">听开发机（记入不做）</button>
            <button type="button" class="nr-btn teal" onclick="resolveActiveRelayDispute('verifier')">听验收机（补修此项）</button>
          </div>
        </div>
      `),e.status===`APPROVED`||e.status===`SETTLED`){let t=Math.max(0,e.maxRounds-e.currentRound);v.push(`
        <div class="nr-card success">
          <div style="font-size:15px;font-weight:900;color:#10b981;">
            ✅ ${e.status===`SETTLED`?`闭环已收尾归档`:`全部达标${t>0?`，提前 ${t} 轮完成`:``}`}
          </div>
          <div style="font-size:12.2px;color:var(--text-secondary);line-height:1.5;">
            ${n(e.pauseReason||m?.summary||`所有 P0/P1 验收项已通过，无遗留阻塞问题。`)}
          </div>
          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${n(e.gitBranch)}</strong><br>
            🔒 主干状态：<strong>${n(e.baseBranch||`main`)} 零改动</strong>${e.cleanupStatus?.mergedToMain?`（已通知合并）`:`（等你确认再合）`}<br>
            💻 协作双机：${n(e.builder?.hostName||``)} ⇄ ${n(e.verifier?.hostName||``)}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="settleActiveRelay('merge')">🔀 合并到 ${n(e.baseBranch||`main`)} / 提 PR</button>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 再续 10 轮返工</button>
            <button type="button" class="nr-btn" onclick="settleActiveRelay('cleanup')">🧹 清理临时副本与对话</button>
          </div>
        </div>
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(e.status)){let t=e.status===`PAUSED_MAX_ROUNDS`,r=e.status===`PAUSED_AUTH_OR_ENV`;v.push(`
        <div class="nr-card warning">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${n(l.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${n(e.pauseReason||`任务已暂停，等待你决定下一步。`)}</div>
          ${e.pauseDetail?`<div style="font-size:11.5px;color:#92400e;background:#fff;padding:7px 9px;border-radius:8px;">${n(e.pauseDetail)}</div>`:``}
          <div class="nr-btn-row">
            ${t?`<button type="button" class="nr-btn primary" onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`:`<button type="button" class="nr-btn amber" onclick="resumeActiveRelay()">▶ 继续自动接力</button>`}
            ${r?`<button type="button" class="nr-btn teal" onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`:`<button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 续轮</button>`}
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `)}if(v.push(`
      <div class="nr-card">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
          <span>达标进度（已过项自动锁定防改坏）</span>
          <span style="color:#0d7a71;">${e.currentRound} / ${e.maxRounds} 轮</span>
        </div>
        <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${_}%;"></div></div>
        <div class="nr-pills">
          ${u.length>0?u.map(e=>`<span class="nr-lock-pill">✓ ${n(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
        </div>
      </div>
    `),h&&h.videoStreamUrl){let e=h.telemetry||{},t=e.overflowX===void 0?`手机端无头 Chrome 实操录屏`:`溢出 ${e.overflowX} · 报错 ${e.consoleErrors||0}`;v.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>🎬 第 ${h.round} 轮操作录屏</span>
            <span style="font-size:11px;color:#047857;">${n(t)}</span>
          </div>
          <div class="nr-video-wrap">
            <video controls playsinline preload="metadata" src="${n(h.videoStreamUrl)}"></video>
            <div class="nr-video-caption">
              <span>${n(h.summary||`录屏复核`)}</span>
            </div>
          </div>
        </div>
      `)}if(f.length>0){let e=f[f.length-1];v.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默护栏已触发 ${f.length} 次（不白烧轮次）</span>
            <span style="color:#2563eb;font-weight:700;">${I?`收起`:`详情`}</span>
          </div>
          ${I?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${f.map(e=>`<div>• ${n(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${n(e.message)}</div>`}
        </div>
      `)}p.length>0&&v.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${p.length} 条）</div>
          ${[...p].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${n(e.summary)}${e.commitSha?` (<code>${n(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `),c.innerHTML=v.join(``)}function be(e=``){P=String(e||j||``).trim(),P&&(F=10,Se(),l(`relayExtendSheet`))}function xe(e){F=e===`custom`?`custom`:Number(e)||10,Se()}function Se(){let e=x?.getElementById(`relayExtendBody`);if(!e)return;let t=M?.id===P?M:(o()?.relays||[]).find(e=>e.id===P),n=t?.currentRound||0,r=t?.maxRounds||10,i=Array.isArray(t?.lockedPasses)?t.lockedPasses.length:t?.lockedPassCount||0,a=F===`custom`?`N`:F,s=F===`custom`?`新上限`:r+F;e.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${i} 项已锁定通过</strong>，直接从第 ${n+1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[{v:2,t:`+2 轮`,s:`微调收尾`},{v:5,t:`+5 轮`,s:`常规续跑`},{v:10,t:`+10 轮`,s:`深度攻克`},{v:`custom`,t:`自定义`,s:`输入数字`}].map(e=>`
          <button type="button" class="nr-extend-opt ${F===e.v?`selected`:``}" onclick="selectRelayExtendPreset(${e.v===`custom`?`'custom'`:e.v})">
            <strong>${e.t}</strong>
            <span>${e.s}</span>
          </button>
        `).join(``)}
      </div>
      ${F===`custom`?`
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      `:``}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${r} → ${s}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${a} 轮并继续跑</button>
    `}async function Ce(){if(!P)return;let e=10;if(F===`custom`){let t=x?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(F)||10;let t=String(x?.getElementById(`relayExtendNote`)?.value||``).trim();u(`relayExtendSheet`);let n=await V(`/api/relay/tasks/${encodeURIComponent(P)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(M=n.relay),v(n.toast||`🚀 已追加 ${e} 轮`),Q(),c()):v(`❌ 续轮失败：`+(n?.error||`请重试`))}async function we(){if(!j)return;let e=await V(`/api/relay/tasks/${encodeURIComponent(j)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(M=e.relay),v(`✅ 已确认范围，开始第 1 轮开发`),Q(),c()):v(`❌ `+(e?.error||`操作失败`))}async function Te(){if(!j)return;let e=x?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){v(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=await V(`/api/relay/tasks/${encodeURIComponent(j)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});n?.ok?(n.relay&&(M=n.relay),v(n.toast||`💬 已下发老板插话`),Q(),c()):v(`❌ `+(n?.error||`发送失败`))}async function Ee(){if(!j)return;let e=await V(`/api/relay/tasks/${encodeURIComponent(j)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(M=e.relay),v(`⏸ 已暂停自动接力`),Q(),c())}async function $(e,t={}){let n=String(e||``).trim();if(!n)return;let r=await V(`/api/relay/tasks/${encodeURIComponent(n)}/resume`,{method:`POST`,body:JSON.stringify(t||{})});r?.ok?(j===n&&r.relay&&(M=r.relay),v(r.toast||`▶ 已恢复自动接力`),j===n&&Q(),c()):v(`❌ `+(r?.error||`恢复失败`))}async function De(e={}){j&&await $(j,e)}async function Oe(e){if(!j)return;let t=await V(`/api/relay/tasks/${encodeURIComponent(j)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(M=t.relay),v(t.toast||`⚖️ 裁决已下发`),Q(),c()):v(`❌ `+(t?.error||`操作失败`))}async function ke(e){if(!j)return;let t=await V(`/api/relay/tasks/${encodeURIComponent(j)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(M=t.relay),v(t.toast||`✓ 已完成收尾`),Q(),await c(),b()):v(`❌ `+(t?.error||`操作失败`))}async function Ae(e,t,n,r){if(!e||!t)return;let i=await y(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(v(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void X(),1e3)):v(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:ne,resetNewTaskRelayDraft:re,setNewTaskRelayMode:B,toggleNewTaskRelayAdjust:ie,selectRelayVerifierHost:ae,selectRelayMaxRounds:oe,selectRelayStartMode:se,toggleRelayAutoApproveSafe:ce,refreshPairPlan:H,updateNewTaskRelayDom:U,launchFromNewTask:le,startRelayFromSession:ue,getActiveRelays:W,getSettledRelays:G,renderHomeTopRelaysHtml:de,renderHomeSettledRelaysHtml:fe,openRelayStage:Y,closeRelayStage:me,refreshActiveRelay:X,onHubStateUpdated:he,openRelaySubChatById:ge,openRelaySubChat:_e,returnToRelayOverview:ve,toggleGuardDetails:ye,openRelayExtendSheet:be,selectRelayExtendPreset:xe,submitRelayExtend:Ce,confirmActiveRelayScope:we,sendRelayIntervene:Te,pauseActiveRelay:Ee,resumeActiveRelay:De,resumeRelayById:$,resolveActiveRelayDispute:Oe,settleActiveRelay:ke,approveRelayInlineCommand:Ae}}export{a as createNativeRelayController};