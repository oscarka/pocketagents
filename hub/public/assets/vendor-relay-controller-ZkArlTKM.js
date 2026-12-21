import{a as e,f as t,l as n,u as r}from"./index-B8nFXe5W.js";function i(e=``){switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`APPROVED`:return{text:`已通过 · 待收尾`,tone:`green`};case`SETTLED`:return{text:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function a(a={}){let{getHubState:o=()=>({hosts:[],relays:[]}),apiFetch:s=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:c=async()=>({ok:!0}),openSheet:l=()=>{},closeSheet:u=()=>{},openChat:d=()=>{},closeMobileChat:f=()=>{},rawCloseChat:p=null,isDesktopSplitLayout:m=()=>!1,trackOverlay:h=null,dismissOverlay:g=null,clearOverlaysForNavigation:_=null,mountSmartVideoElement:v=null,onVideoContainerClosed:y=null,openImageLightbox:b=null,showToast:x=()=>{},dispatchHostCommand:S=async()=>({ok:!1}),renderAll:C=()=>{},documentRef:w=typeof document<`u`?document:null}=a,T=!1,E=!1,D=``,O=10,k=`auto`,A=!1,j=null,M=null,ee=``,N=!1,P=``,F=null,I=``,L=``,R=10,z=!1,B=!1,V=!1,H=0,U=``,W=``,G=[],K=!1;function te(){if(!w)return;let e=w.querySelector(`.app-shell`)||w.body;if(e){if(!w.getElementById(`relayFullscreen`)){let t=w.createElement(`section`);t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t)}if(!w.getElementById(`relayExtendSheet`)){let t=w.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&u(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}te();function ne(){return T}function re(){T=!1,E=!1,D=``,O=10,k=`auto`,j=null,J()}function ie(e,t={}){T=!!e,T?ue(t):E=!1,J(t)}function ae(){E=!E,J()}function oe(e){D=String(e||``).trim(),J()}function se(e){O=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),J()}function ce(e){k=e===`scoping`||e===`direct`?e:`auto`,J()}function le(){A=!A,J()}async function q(e,t={}){let n=await s(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function ue({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(!(N&&i===ee)){ee=i,N=!0;try{let i=await q(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);i?.ok&&(M=i)}catch{}finally{N=!1,J()}}}function J(t={}){let i=w?.getElementById(`newTaskModeSingleBtn`),a=w?.getElementById(`newTaskModeRelayBtn`),s=w?.getElementById(`newTaskHostLabel`),c=w?.getElementById(`newTaskRelaySmartSlot`),l=w?.getElementById(`newTaskSubmitBtn`),u=w?.getElementById(`newTaskInput`);if(i&&i.classList.toggle(`active`,!T),a&&(a.classList.toggle(`active`,T),a.classList.toggle(`is-relay`,T)),s&&(s.textContent=T?`💻 开发电脑`:`💻 执行电脑`),l&&(l.textContent=T?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,l.style.background=T?`#0d7a71`:``),u&&T&&!u.value?u.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:u&&!T&&(u.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!c)return;if(!T){c.style.display=`none`,c.innerHTML=``;return}c.style.display=`block`;let d=M,f=d?.hosts||[],p=e(Array.isArray(o()?.hosts)?o().hosts:f),m=D?f.find(e=>e.hostId===D):d?.recommendedVerifier,h=m?p[m.hostId]||m.hostName||`验收机`:`正在智能匹配验收机...`,g=m&&d?.builderHostId&&m.hostId===d.builderHostId,_=d?.gitCheck||null,v=!(!_?.checked||_.hasGitRemote||g);l&&T&&(v?(l.textContent=`⚠️ 请先换 Git 项目或改用本机双开`,l.style.background=`#d97706`):(l.textContent=g?`🚀 启动本机双开隔离闭环`:`🚀 一键自动建双机对话并开跑`,l.style.background=`#0d7a71`));let y=d?v?`项目「${d.project||`当前目录`}」${_?.isGitRepo?`还没有配置 Git 远程仓库`:`还没有初始化 Git 仓库`}，另一台电脑「${h}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`:g?`本机隔离双开（自动新建 2 个全新对话${_?.isGitRepo?` + 独立分支`:` · 纯本地目录`} · 最多 ${O} 轮）`:m?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 已有同名项目 · 仅推独立分支 · 最多 ${O} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${O} 轮`:`正在自动扫描各台电脑在线状态与项目 Git 状态...`,b=E?`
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
              <button type="button" class="nr-chip ${O===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${k===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${k===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${k===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
      </div>
    `:``,x=v&&d?.builderHostId?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
           <button type="button" class="nr-chip selected" style="background:#d97706;border-color:#d97706;" onclick="selectRelayVerifierHost('${r(d.builderHostId)}')">💻 改用本机双开（免 Git）</button>
           <button type="button" class="nr-chip" onclick="openNewTaskProjectPickerSheet()">📂 换一个已上传 Git 的项目</button>
         </div>`:``;c.innerHTML=`
      <div class="nr-pair-card ${v?`is-warn`:``}" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title ${v?`is-warn`:``}">${v?`⚠️ 未检测到 Git 远程仓库，无法同步给 ${n(h)}`:`🤖 已自动配好验收机：${n(h)}`}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${E?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${n(y)}</div>
        ${x}
        ${b}
      </div>
    `}async function de({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){let o=M,s=D||o?.recommendedVerifier?.hostId||``,l=!!(s&&s===e);if(o?.gitCheck?.checked&&!o.gitCheck.hasGitRemote&&!l)return x(`⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」`),{ok:!1,code:`GIT_REMOTE_REQUIRED`};x(l?`🚀 正在启动本机双开隔离闭环...`:`🚀 正在校验 Git 并新建双机对话...`);try{let o=await q(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:D||``,harness:t,model:i,maxRounds:O,startMode:k,autoApproveSafeCommands:A,allowSameHostFallback:l,sourceChat:j})});return o?.ok?(re(),x(o.toast||`🔁 双机闭环已启动`),c(),o.relay?.id&&(P=o.relay.id,F=o.relay,$(),X(o.relay.id)),o):(x(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return x(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function fe(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;j={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),ie(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=w?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}x(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function pe(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&e.isTopPinned)}function me(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&!e.isTopPinned)}function he(e=``,t=``){if(!t)return null;let n=Array.isArray(o()?.hosts)?o().hosts:[],r=n.find(t=>t&&t.hostId===e)||null,i=r?[r]:n;for(let e of i){let n=(Array.isArray(e?.bridgeState?.tasks)?e.bridgeState.tasks:[]).find(e=>e&&String(e.id)===String(t));if(n)return n}return null}function ge(e,t=``){if(!e)return t;let n=Array.isArray(e.transcript)?e.transcript:[],r=String(e.lastOutput||``).trim();if(!r||/^<<<(?:RELAY|AGENT_BOARD)_/i.test(r)){for(let e=n.length-1;e>=0;--e)if(n[e]?.role===`assistant`&&typeof n[e].text==`string`&&n[e].text.trim()){n[e].text.trim().length>r.length&&(r=n[e].text.trim());break}}if(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(r)){let e=/"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(r);if(e&&e[1]){let t=e[1].replace(/\\"/g,`"`).replace(/\\n/g,` `).trim().slice(0,52);if(t)return`${/<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(r)?`📋 已验收：`:`✅ 已交棒：`}${t}`}r=r.replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi,``).replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi,``).trim()}let i=(r.split(/\r?\n/).map(e=>e.trim()).find(Boolean)||``).replace(/\s+/g,` `).slice(0,56);return i?e.status===`running`&&!/^[⚠️✅🔧●📋]/.test(i)?`● ${i}`:i:e.status===`running`?`● 正在执行中…`:e.status===`approval`?`⏳ 等待审批确认…`:t}function _e(){let t=pe();if(t.length===0)return``;let a=Array.isArray(o()?.hosts)?o().hosts:[],s=e(a),c=(e,t,n)=>s[e]||t||n,l=t.map(e=>{let t=i(e.status),a=String(e.status||``).startsWith(`PAUSED_`)||e.status===`ESCALATED_TO_HUMAN`,o=t.tone===`amber`?`is-paused`:t.tone===`green`?`is-approved`:``,s=t.tone===`amber`?`amber`:t.tone===`green`?`green`:``,l=e.status===`ACTIVE`&&e.nextTurnRole===`builder`,u=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,d=he(e.builder?.hostId,e.builder?.sessionId),f=he(e.verifier?.hostId,e.verifier?.sessionId),p=l?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立开发会话`:`正在自动新建干净开发对话…`,m=u?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,h=d?ge(d,p):p,g=f?ge(f,m):m,_=c(e.builder?.hostId,e.builder?.hostName,`开发机`),v=c(e.verifier?.hostId,e.verifier?.hostName,`验收机`),y=e.mode===`same_host`?` · 本机双开`:``,b=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,x=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,S=e.status===`PAUSED_TIMEOUT_OR_QUOTA`||e.status===`PAUSED_MANUAL`||e.status===`PAUSED_USER_TAKEOVER`,C=a&&e.pauseReason?`<div class="nr-group-pause-strip">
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
    `}function ve(){let i=me().slice(0,6);if(i.length===0)return``;let a=Array.isArray(o()?.hosts)?o().hosts:[],s=e(a),c=(e,t)=>s[e]||t||``;return`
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
    `}function ye(e){let t=(o()?.relays||[]).find(t=>t&&t.id===e);return t?[t.status||``,t.currentRound||0,t.maxRounds||0,t.updatedAt||0,t.pendingApprovalCount||0,t.pauseCode||``].join(`|`):``}function Y(){P=``,U=``,W=``,K=!1;let e=w?.getElementById(`relayFullscreen`);e&&(typeof y==`function`&&y(e),e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`))}async function X(e,{skipOverlayTrack:t=!1}={}){let n=String(e||``).trim();if(!n)return;P=n,I=``,U=``,W=``,B=!1,K=!1,Q();let r=w?.getElementById(`relayFullscreen`);r&&(r.classList.add(`open`),r.setAttribute(`aria-hidden`,`false`)),!t&&typeof h==`function`&&h(`relay-stage`,Y),$({force:!0}),await Z({force:!0})}function be(){typeof g==`function`?g(`relay-stage`,Y):Y()}async function Z({force:e=!1}={}){if(!P||V&&!e)return;V=!0;let t=P;try{let e=await q(`/api/relay/tasks/${encodeURIComponent(t)}`);e?.ok&&e.relay&&P===t&&(F=e.relay,U=ye(t),$())}catch{}finally{H=Date.now(),V=!1}}function xe(){if(!P)return;let e=ye(P),t=Date.now();V||e&&e===U&&t-H<4e3||!e&&t-H<4e3||Z()}function Q(){let e=w?.getElementById(`chatReturnBanner`);if(!e)return;if(!I){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(o()?.relays||[]).find(e=>e.id===I)||F,r=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${r?` · ${n(r)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function Se(e,t){let n=(o()?.relays||[]).find(t=>t.id===e)||(F?.id===e?F:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await q(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(F=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(I=e,typeof _==`function`&&typeof p==`function`&&!m()?_(()=>{Y(),d(r,{skipOverlayTrack:!0}),Q()},`chat`,p):(be(),d(r),Q())):x(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function Ce(e){P&&Se(P,e)}function we(){let e=I;I=``,Q(),e&&typeof _==`function`&&typeof p==`function`?_(()=>{p(),X(e,{skipOverlayTrack:!0})},`relay-stage`,Y):(f(),e&&X(e))}function Te(){z=!z,$({force:!0})}function Ee(){B=!B,$({force:!0})}function De(e=0){if(!Array.isArray(G)||G.length===0)return;let t=Math.max(0,Math.min(G.length-1,Number(e)||0));typeof b==`function`?b({items:G.map(e=>({src:e.thumbUrl||e.fullUrl,origSrc:e.fullUrl||e.thumbUrl,title:e.label||e.name||`实测截图`,downloadUrl:e.fullUrl||e.thumbUrl})),index:t}):G[t]?.fullUrl&&typeof window<`u`&&window.open(G[t].fullUrl,`_blank`,`noopener`)}function Oe(e=0){let t=Math.max(0,Math.round(Number(e||0)/1e3));if(t<60)return`${t||1} 秒`;let n=Math.round(t/60);if(n<60)return`${n} 分钟`;let r=Math.floor(n/60),i=n%60;return i>0?`${r} 小时 ${i} 分`:`${r} 小时`}function ke(e,t){if(!e||!e.videoHlsUrl&&!e.videoStreamUrl)return``;let r=e.telemetry||{},i=r.overflowX===void 0?`无头 Chrome 实操录屏`:`溢出 ${r.overflowX} · 报错 ${r.consoleErrors||0}`,a=e.videoTranscodeUrl||e.videoStreamUrl||``,o=e.videoStreamUrl||a;return`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>${n(t)}</span>
          <span style="font-size:11px;color:#059669;">${n(i)}</span>
        </div>
        <div class="nr-video-wrap">
          <video
            class="nr-smart-video"
            data-video-path="${n(e.videoPath||``)}"
            data-hls-src="${n(e.videoHlsUrl||``)}"
            data-fallback-src="${n(a)}"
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
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${n(e.summary||`录屏复核`)}</span>
            ${o?`<a href="${n(o)}" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:none;font-weight:700;flex-shrink:0;margin-left:8px;">原片 ↗</a>`:``}
          </div>
        </div>
      </div>
    `}function Ae(e=[]){return!Array.isArray(e)||e.length===0?``:`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>📸 关键画面实测截图（${e.length} 张）</span>
          <span style="font-size:11px;color:var(--muted,#64748b);">点击可放大滑动</span>
        </div>
        <div class="nr-shot-strip">
          ${e.map((e,t)=>`
            <button type="button" class="nr-shot-card" onclick="openRelayScreenshot(${t})">
              <img src="${n(e.thumbUrl||e.fullUrl)}" alt="${n(e.label||e.name||`截图`)}" loading="lazy" />
              <span>${n(e.label||e.name||`截图 ${t+1}`)}</span>
            </button>
          `).join(``)}
        </div>
      </div>
    `}function $({force:e=!1}={}){let t=F&&F.id===P?F:(o()?.relays||[]).find(e=>e.id===P)||null,a=w?.getElementById(`relayStageTitle`),s=w?.getElementById(`relayStageSub`),c=w?.getElementById(`relayStageNavActions`),l=w?.getElementById(`relayStageBody`);if(!l)return;if(!t){a&&(a.textContent=`双机自动闭环`),s&&(s.textContent=`正在加载详情...`),l.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`,W=``;return}let u=i(t.status);a&&(a.textContent=t.title),s&&(s.textContent=`🌿 ${t.gitBranch} · 第 ${t.currentRound}/${t.maxRounds} 轮 · ${u.text}`),c&&(c.innerHTML=t.status===`ACTIVE`||t.status===`SCOPING`?`<button type="button" class="icon-pill-btn" onclick="pauseActiveRelay()">⏸ 暂停</button>`:`<span class="nr-round-badge ${u.tone===`amber`?`amber`:u.tone===`green`?`green`:``}">${n(u.text)}</span>`);let d=Array.isArray(t.lockedPasses)?t.lockedPasses:[],f=Array.isArray(t.contract?.acceptanceCriteria)?t.contract.acceptanceCriteria:[],p=Array.isArray(t.silentGuards)?t.silentGuards:[],m=Array.isArray(t.turns)?t.turns:[],h=m[m.length-1]||null,g=t.deliveryReport||null,_=Array.isArray(g?.screenshots)?g.screenshots:[],b=g?.latestVideo||[...m].reverse().find(e=>e.videoHlsUrl||e.videoStreamUrl||e.videoPath)||null,x=Array.isArray(t.liveApprovals)?t.liveApprovals:[],S=Math.min(100,Math.round(t.currentRound/Math.max(1,t.maxRounds)*100)),C=[t.id,t.status,t.currentRound,t.maxRounds,t.updatedAt||0,t.pauseCode||``,m.length,x.length,+!!z,+!!B,b?.videoPath||``,_.length,+!!t.cleanupStatus?.mergedToMain].join(`|`);if(!e&&C===W)return;let T=l.querySelector(`video.nr-smart-video`);if(!e&&T&&!T.paused&&!T.ended&&T.dataset?.videoPath&&T.dataset.videoPath===(b?.videoPath||``)){if(!K){K=!0;let e=()=>{K&&(K=!1,$({force:!0}))};T.addEventListener(`pause`,e,{once:!0}),T.addEventListener(`ended`,e,{once:!0})}return}W=C,G=_,K=!1,T&&typeof y==`function`&&y(l);let E=[];if(x.length>0){let e=x[0],t=e.role===`verifier`?`验收机`:`开发机`;E.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${t}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${n(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}t.status===`WAITING_SCOPE_CONFIRM`&&E.push(`
        <div class="nr-card success">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 请确认本次改造范围（确认后开跑第 1 轮）</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${f.map(e=>`• ${n(e)}`).join(`<br>`)||`• 按目标完成并自测通过`}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(t.contract?.nonGoals||[]).map(e=>`• ${n(e)}`).join(`<br>`)||`• 严禁改动 main 主干`}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="confirmActiveRelayScope()">✅ 确认范围，自动开跑第 1 轮</button>
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">取消任务</button>
          </div>
        </div>
      `),t.status===`PAUSED_DISPUTE`&&t.dispute&&E.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${n(t.builder?.hostName||`开发机`)} 说：</strong>${n(t.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${n(t.verifier?.hostName||`验收机`)} 说：</strong>${n(t.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="resolveActiveRelayDispute('builder')">听开发机（记入不做）</button>
            <button type="button" class="nr-btn teal" onclick="resolveActiveRelayDispute('verifier')">听验收机（补修此项）</button>
          </div>
        </div>
      `);let D=t.status===`APPROVED`||t.status===`SETTLED`;if(D){let e=Math.max(0,t.maxRounds-t.currentRound),r=Array.isArray(g?.fixedIssues)?g.fixedIssues:[],i=Array.isArray(g?.changedFiles)?g.changedFiles:[],a=Array.isArray(g?.passedItems)&&g.passedItems.length>0?g.passedItems:d.map(e=>e.title),o=g?.durationMs?Oe(g.durationMs):``;E.push(`
        <div class="nr-card success">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-size:15px;font-weight:900;color:#10b981;">
              📋 终验交付报告 · ${t.status===`SETTLED`?`已归档`:`全部达标${e>0?`（省 ${e} 轮）`:``}`}
            </div>
            ${o?`<span style="font-size:11px;color:var(--muted,#64748b);white-space:nowrap;">⏱ ${n(o)}</span>`:``}
          </div>

          <div class="nr-report-metrics">
            <div class="nr-metric-box">
              <strong>${t.currentRound}/${t.maxRounds} 轮</strong>
              <span>闭环轮次</span>
            </div>
            <div class="nr-metric-box">
              <strong>${r.length} 项</strong>
              <span>拦下并修复</span>
            </div>
            <div class="nr-metric-box">
              <strong>${i.length} 个</strong>
              <span>改动文件</span>
            </div>
          </div>

          <div style="font-size:12.5px;color:var(--text,#0f172a);line-height:1.55;background:var(--subtle,#f8fafc);border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:9px 11px;">
            <div style="font-weight:800;margin-bottom:3px;">✨ 最终结论</div>
            <div style="color:var(--text-secondary,#475569);">${n(t.pauseReason||g?.headline||h?.summary||`所有 P0/P1 验收项已通过，无遗留阻塞问题。`)}</div>
          </div>

          ${b?ke(b,`🎬 第 ${b.round||t.currentRound} 轮全流程实操录屏`):``}

          ${Ae(_)}

          ${r.length>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🛡 过程中帮你拦下的问题（已全部修完）</div>
              <div class="nr-fixed-list">
                ${r.map(e=>`
                  <div class="nr-fixed-item">
                    <div class="nr-fixed-head">
                      <span class="nr-fixed-badge">✓ 已修</span>
                      <strong>${n(e.title)}</strong>
                    </div>
                    ${e.evidence?`<div class="nr-fixed-ev">第 ${e.round} 轮检出：${n(e.evidence)}</div>`:``}
                  </div>
                `).join(``)}
              </div>
            </div>
          `:``}

          ${a.length>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12px;font-weight:800;margin-bottom:5px;">✅ 已通过的达标项</div>
              <div class="nr-pills">
                ${a.map(e=>`<span class="nr-lock-pill">✓ ${n(e)}</span>`).join(``)}
              </div>
            </div>
          `:``}

          ${i.length>0?`
            <div class="nr-quiet-guard" onclick="toggleRelayChangedFiles()" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📂 本次共改动 ${i.length} 个文件（分支 <code>${n(t.gitBranch)}</code>）</span>
                <span style="color:#2563eb;font-weight:700;white-space:nowrap;flex-shrink:0;">${B?`收起`:`展开`}</span>
              </div>
              ${B?`<div class="nr-files-list">${i.map(e=>`<div>• <code>${n(e)}</code></div>`).join(``)}</div>`:``}
            </div>
          `:``}

          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${n(t.gitBranch)}</strong><br>
            🔒 主干状态：<strong>${n(t.baseBranch||`main`)} 零改动</strong>${t.cleanupStatus?.mergedToMain?`（已通知合并）`:`（等你确认再合）`}<br>
            💻 协作双机：${n(t.builder?.hostName||``)} ⇄ ${n(t.verifier?.hostName||``)}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="settleActiveRelay('merge')">🔀 满意，合并到 ${n(t.baseBranch||`main`)} / 提 PR</button>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
            <button type="button" class="nr-btn" onclick="settleActiveRelay('cleanup')">🧹 归档并清理临时副本</button>
          </div>
        </div>
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(t.status)){let e=t.status===`PAUSED_MAX_ROUNDS`,r=t.status===`PAUSED_AUTH_OR_ENV`;E.push(`
        <div class="nr-card warning">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${n(u.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${n(t.pauseReason||`任务已暂停，等待你决定下一步。`)}</div>
          ${t.pauseDetail?`<div style="font-size:11.5px;color:#92400e;background:#fff;padding:7px 9px;border-radius:8px;">${n(t.pauseDetail)}</div>`:``}
          <div class="nr-btn-row">
            ${e?`<button type="button" class="nr-btn primary" onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`:`<button type="button" class="nr-btn amber" onclick="resumeActiveRelay()">▶ 继续自动接力</button>`}
            ${r?`<button type="button" class="nr-btn teal" onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`:`<button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 续轮</button>`}
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `)}if(D||(E.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>达标进度（已过项自动锁定防改坏）</span>
            <span style="color:#0d7a71;">${t.currentRound} / ${t.maxRounds} 轮</span>
          </div>
          <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${S}%;"></div></div>
          <div class="nr-pills">
            ${d.length>0?d.map(e=>`<span class="nr-lock-pill">✓ ${n(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
          </div>
        </div>
      `),b&&(b.videoHlsUrl||b.videoStreamUrl)&&E.push(`<div class="nr-card">${ke(b,`🎬 第 ${b.round||t.currentRound} 轮操作录屏`)}</div>`),_.length>0&&E.push(`<div class="nr-card">${Ae(_)}</div>`)),p.length>0){let e=p[p.length-1];E.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默护栏已触发 ${p.length} 次（不白烧轮次）</span>
            <span style="color:#2563eb;font-weight:700;">${z?`收起`:`详情`}</span>
          </div>
          ${z?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${p.map(e=>`<div>• ${n(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${n(e.message)}</div>`}
        </div>
      `)}m.length>0&&E.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${m.length} 条）</div>
          ${[...m].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${n(e.summary)}${e.commitSha?` (<code>${n(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `),l.innerHTML=E.join(``);let O=l.querySelector(`video.nr-smart-video`);O&&typeof v==`function`&&v(O)}function je(e=``){L=String(e||P||``).trim(),L&&(R=10,Ne(),l(`relayExtendSheet`))}function Me(e){R=e===`custom`?`custom`:Number(e)||10,Ne()}function Ne(){let e=w?.getElementById(`relayExtendBody`);if(!e)return;let t=F?.id===L?F:(o()?.relays||[]).find(e=>e.id===L),n=t?.currentRound||0,r=t?.maxRounds||10,i=Array.isArray(t?.lockedPasses)?t.lockedPasses.length:t?.lockedPassCount||0,a=R===`custom`?`N`:R,s=R===`custom`?`新上限`:r+R;e.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${i} 项已锁定通过</strong>，直接从第 ${n+1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[{v:2,t:`+2 轮`,s:`微调收尾`},{v:5,t:`+5 轮`,s:`常规续跑`},{v:10,t:`+10 轮`,s:`深度攻克`},{v:`custom`,t:`自定义`,s:`输入数字`}].map(e=>`
          <button type="button" class="nr-extend-opt ${R===e.v?`selected`:``}" onclick="selectRelayExtendPreset(${e.v===`custom`?`'custom'`:e.v})">
            <strong>${e.t}</strong>
            <span>${e.s}</span>
          </button>
        `).join(``)}
      </div>
      ${R===`custom`?`
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      `:``}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${r} → ${s}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${a} 轮并继续跑</button>
    `}async function Pe(){if(!L)return;let e=10;if(R===`custom`){let t=w?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(R)||10;let t=String(w?.getElementById(`relayExtendNote`)?.value||``).trim();u(`relayExtendSheet`);let n=await q(`/api/relay/tasks/${encodeURIComponent(L)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(F=n.relay),x(n.toast||`🚀 已追加 ${e} 轮`),$(),c()):x(`❌ 续轮失败：`+(n?.error||`请重试`))}async function Fe(){if(!P)return;let e=await q(`/api/relay/tasks/${encodeURIComponent(P)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(F=e.relay),x(`✅ 已确认范围，开始第 1 轮开发`),$(),c()):x(`❌ `+(e?.error||`操作失败`))}async function Ie(){if(!P)return;let e=w?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){x(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=await q(`/api/relay/tasks/${encodeURIComponent(P)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});n?.ok?(n.relay&&(F=n.relay),x(n.toast||`💬 已下发老板插话`),$(),c()):x(`❌ `+(n?.error||`发送失败`))}async function Le(){if(!P)return;let e=await q(`/api/relay/tasks/${encodeURIComponent(P)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(F=e.relay),x(`⏸ 已暂停自动接力`),$(),c())}async function Re(e,t={}){let n=String(e||``).trim();if(!n)return;let r=await q(`/api/relay/tasks/${encodeURIComponent(n)}/resume`,{method:`POST`,body:JSON.stringify(t||{})});r?.ok?(P===n&&r.relay&&(F=r.relay),x(r.toast||`▶ 已恢复自动接力`),P===n&&$(),c()):x(`❌ `+(r?.error||`恢复失败`))}async function ze(e={}){P&&await Re(P,e)}async function Be(e){if(!P)return;let t=await q(`/api/relay/tasks/${encodeURIComponent(P)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(F=t.relay),x(t.toast||`⚖️ 裁决已下发`),$(),c()):x(`❌ `+(t?.error||`操作失败`))}async function Ve(e){if(!P)return;let t=await q(`/api/relay/tasks/${encodeURIComponent(P)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(F=t.relay),x(t.toast||`✓ 已完成收尾`),$(),await c(),C()):x(`❌ `+(t?.error||`操作失败`))}async function He(e,t,n,r){if(!e||!t)return;let i=await S(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(x(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void Z(),1e3)):x(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:ne,resetNewTaskRelayDraft:re,setNewTaskRelayMode:ie,toggleNewTaskRelayAdjust:ae,selectRelayVerifierHost:oe,selectRelayMaxRounds:se,selectRelayStartMode:ce,toggleRelayAutoApproveSafe:le,refreshPairPlan:ue,updateNewTaskRelayDom:J,launchFromNewTask:de,startRelayFromSession:fe,getActiveRelays:pe,getSettledRelays:me,renderHomeTopRelaysHtml:_e,renderHomeSettledRelaysHtml:ve,openRelayStage:X,closeRelayStage:be,refreshActiveRelay:Z,onHubStateUpdated:xe,openRelaySubChatById:Se,openRelaySubChat:Ce,returnToRelayOverview:we,toggleGuardDetails:Te,toggleChangedFiles:Ee,openRelayScreenshot:De,openRelayExtendSheet:je,selectRelayExtendPreset:Me,submitRelayExtend:Pe,confirmActiveRelayScope:Fe,sendRelayIntervene:Ie,pauseActiveRelay:Le,resumeActiveRelay:ze,resumeRelayById:Re,resolveActiveRelayDispute:Be,settleActiveRelay:Ve,approveRelayInlineCommand:He}}export{a as createNativeRelayController};