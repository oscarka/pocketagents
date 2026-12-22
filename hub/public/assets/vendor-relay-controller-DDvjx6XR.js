import{a as e,f as t,l as n,u as r}from"./index-YeCCUIGV.js";function i(e=``,t=null){if(e===`APPROVED`)return t?.mergeState===`merging`?{text:`合并中…`,tone:`teal`}:t?.mergeState===`merged`||t?.mergedToMain?{text:`已合并到主干`,tone:`green`}:{text:`已通过 · 待收尾`,tone:`green`};switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`SETTLED`:return{text:t?.mergedToMain?`已合并归档`:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function a(a={}){let{getHubState:o=()=>({hosts:[],relays:[]}),apiFetch:s=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:c=async()=>({ok:!0}),openSheet:l=()=>{},closeSheet:u=()=>{},openChat:d=()=>{},closeMobileChat:f=()=>{},rawCloseChat:p=null,isDesktopSplitLayout:m=()=>!1,trackOverlay:h=null,dismissOverlay:g=null,clearOverlaysForNavigation:_=null,mountSmartVideoElement:v=null,onVideoContainerClosed:y=null,openImageLightbox:b=null,openFullscreenHtmlOverlay:x=null,onStageMounted:S=null,showToast:C=()=>{},dispatchHostCommand:w=async()=>({ok:!1}),renderAll:T=()=>{},documentRef:E=typeof document<`u`?document:null}=a,D=!1,O=!1,k=``,A=10,j=`auto`,M=!1,ee=null,N=null,P=``,te=!1,F=``,I=null,L=``,R=``,z=10,B=!1,V=!1,H=!1,ne=0,U=``,W=``,G=[],K=!1;function re(){if(!E)return;let e=E.querySelector(`.app-shell`)||E.body;if(e){if(!E.getElementById(`relayFullscreen`)){let t=E.createElement(`section`);if(t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t),typeof S==`function`)try{S(t)}catch{}}if(!E.getElementById(`relayExtendSheet`)){let t=E.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&u(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}re();function ie(){return D}function ae(){D=!1,O=!1,k=``,A=10,j=`auto`,ee=null,J()}function oe(e,t={}){D=!!e,D?fe(t):O=!1,J(t)}function se(){O=!O,J()}function ce(e){k=String(e||``).trim(),J()}function le(e){A=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),J()}function ue(e){j=e===`scoping`||e===`direct`?e:`auto`,J()}function de(){M=!M,J()}async function q(e,t={}){let n=await s(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function fe({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(te&&i===P)return;let a=i!==P;P=i,a&&(N=null),te=!0,a&&J();try{let a=await q(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);a?.ok&&P===i&&(N=a)}catch{}finally{P===i&&(te=!1,J())}}function J(t={}){let i=E?.getElementById(`newTaskModeSingleBtn`),a=E?.getElementById(`newTaskModeRelayBtn`),s=E?.getElementById(`newTaskHostLabel`),c=E?.getElementById(`newTaskRelaySmartSlot`),l=E?.getElementById(`newTaskSubmitBtn`),u=E?.getElementById(`newTaskInput`);if(i&&i.classList.toggle(`active`,!D),a&&(a.classList.toggle(`active`,D),a.classList.toggle(`is-relay`,D)),s&&(s.textContent=D?`💻 开发电脑`:`💻 执行电脑`),l&&(l.textContent=D?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,l.style.background=D?`#0d7a71`:``),u&&D&&!u.value?u.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:u&&!D&&(u.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!c)return;if(!D){c.style.display=`none`,c.innerHTML=``;return}c.style.display=`block`;let d=N,f=d?.hosts||[],p=e(Array.isArray(o()?.hosts)?o().hosts:f),m=k?f.find(e=>e.hostId===k):d?.recommendedVerifier,h=m?p[m.hostId]||m.hostName||`验收机`:`正在智能匹配验收机...`,g=m&&d?.builderHostId&&m.hostId===d.builderHostId,_=d?.gitCheck||null,v=!(!_?.checked||_.hasGitRemote||g);l&&D&&(v?(l.textContent=`⚠️ 请先换 Git 项目或改用本机双开`,l.style.background=`#d97706`):(l.textContent=g?`🚀 启动本机双开隔离闭环`:`🚀 一键自动建双机对话并开跑`,l.style.background=`#0d7a71`));let y=d?v?`项目「${d.project||`当前目录`}」${_?.isGitRepo?`还没有配置 Git 远程仓库`:`还没有初始化 Git 仓库`}，另一台电脑「${h}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`:g?`本机隔离双开（自动新建 2 个全新对话${_?.isGitRepo?` + 独立分支`:` · 纯本地目录`} · 最多 ${A} 轮）`:m?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 已有同名项目 · 仅推独立分支 · 最多 ${A} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${A} 轮`:`正在自动扫描各台电脑在线状态与项目 Git 状态...`,b=O?`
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
              <button type="button" class="nr-chip ${A===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${j===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${j===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${j===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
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
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${O?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${n(y)}</div>
        ${x}
        ${b}
      </div>
    `}async function pe({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){let o=N,s=k||o?.recommendedVerifier?.hostId||``,l=!!(s&&s===e);if(o?.gitCheck?.checked&&!o.gitCheck.hasGitRemote&&!l)return C(`⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」`),{ok:!1,code:`GIT_REMOTE_REQUIRED`};C(l?`🚀 正在启动本机双开隔离闭环...`:`🚀 正在校验 Git 并新建双机对话...`);try{let o=await q(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:k||``,harness:t,model:i,maxRounds:A,startMode:j,autoApproveSafeCommands:M,allowSameHostFallback:l,sourceChat:ee})});return o?.ok?(ae(),C(o.toast||`🔁 双机闭环已启动`),c(),o.relay?.id&&(F=o.relay.id,I=o.relay,$(),X(o.relay.id)),o):(C(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return C(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function me(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;ee={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),oe(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=E?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}C(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function he(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&e.isTopPinned)}function ge(){return(Array.isArray(o()?.relays)?o().relays:[]).filter(e=>e&&!e.isTopPinned)}function _e(e=``,t=``){if(!t)return null;let n=Array.isArray(o()?.hosts)?o().hosts:[],r=n.find(t=>t&&t.hostId===e)||null,i=r?[r]:n;for(let e of i){let n=(Array.isArray(e?.bridgeState?.tasks)?e.bridgeState.tasks:[]).find(e=>e&&String(e.id)===String(t));if(n)return n}return null}function ve(e,t=``){if(!e)return t;let n=Array.isArray(e.transcript)?e.transcript:[],r=String(e.lastOutput||``).trim();if(!r||/^<<<(?:RELAY|AGENT_BOARD)_/i.test(r)){for(let e=n.length-1;e>=0;--e)if(n[e]?.role===`assistant`&&typeof n[e].text==`string`&&n[e].text.trim()){n[e].text.trim().length>r.length&&(r=n[e].text.trim());break}}if(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(r)){let e=/"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(r);if(e&&e[1]){let t=e[1].replace(/\\"/g,`"`).replace(/\\n/g,` `).trim().slice(0,52);if(t)return`${/<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(r)?`📋 已验收：`:`✅ 已交棒：`}${t}`}r=r.replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi,``).replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi,``).trim()}let i=(r.split(/\r?\n/).map(e=>e.trim()).find(Boolean)||``).replace(/\s+/g,` `).slice(0,56);return i?e.status===`running`&&!/^[⚠️✅🔧●📋]/.test(i)?`● ${i}`:i:e.status===`running`?`● 正在执行中…`:e.status===`approval`?`⏳ 等待审批确认…`:t}function ye(){let t=he();if(t.length===0)return``;let a=Array.isArray(o()?.hosts)?o().hosts:[],s=e(a),c=(e,t,n)=>s[e]||t||n,l=t.map(e=>{let t=i(e.status,e.cleanupStatus),a=e.status===`APPROVED`&&e.cleanupStatus?.mergeState===`merging`,o=e.status===`APPROVED`&&(e.cleanupStatus?.mergeState===`merged`||e.cleanupStatus?.mergedToMain),s=String(e.status||``).startsWith(`PAUSED_`)||e.status===`ESCALATED_TO_HUMAN`,l=t.tone===`amber`?`is-paused`:t.tone===`green`?`is-approved`:``,u=t.tone===`amber`?`amber`:t.tone===`green`?`green`:``,d=e.status===`ACTIVE`&&e.nextTurnRole===`builder`||a,f=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,p=_e(e.builder?.hostId,e.builder?.sessionId),m=_e(e.verifier?.hostId,e.verifier?.sessionId),h=a?`● 正在合并到 ${e.baseBranch||`main`}…`:o?`✅ 已合并到 ${e.baseBranch||`main`}${e.cleanupStatus?.mergedCommitSha?` (${e.cleanupStatus.mergedCommitSha})`:``}`:d?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立开发会话`:`正在自动新建干净开发对话…`,g=f?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,_=p?ve(p,h):h,v=m?ve(m,g):g,y=c(e.builder?.hostId,e.builder?.hostName,`开发机`),b=c(e.verifier?.hostId,e.verifier?.hostName,`验收机`),x=e.mode===`same_host`?` · 本机双开`:``,S=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,C=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${r(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${r(e.id)}')`,w=e.status===`PAUSED_TIMEOUT_OR_QUOTA`||e.status===`PAUSED_MANUAL`||e.status===`PAUSED_USER_TAKEOVER`,T=s&&e.pauseReason?`<div class="nr-group-pause-strip">
             <span class="nr-group-pause-txt">⚠️ ${n(e.pauseReason)}</span>
             ${w?`<button type="button" class="nr-group-retry-btn" onclick="event.stopPropagation(); resumeRelayById('${r(e.id)}')">🔄 重试本轮</button>`:``}
           </div>`:``;return`
        <div class="nr-group-card ${l}" data-relay-id="${n(e.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${r(e.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${n(e.title)}</span>
              <span class="nr-round-badge ${u}">${e.currentRound}/${e.maxRounds} 轮 · ${n(t.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${n(e.project)}${n(x)}</span>
              <span>·</span>
              <span class="nr-group-cta">${e.pendingApprovalCount>0?`⚠️ ${e.pendingApprovalCount} 条待审批`:`进总览 & 看录屏 ›`}</span>
            </div>
          </div>
          ${T}
          <div class="nr-group-sub ${d?`is-active-turn`:``}" onclick="${S}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${n(y)} · 开发</span>
              <span class="nr-sub-summary">${n(_)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${f?`is-active-turn`:``}" onclick="${C}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${n(b)} · 验收</span>
              <span class="nr-sub-summary">${n(v)}</span>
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
    `}function be(i={}){let a=Math.max(1,Number(i?.limit)||6),s=ge().slice(0,a);if(s.length===0)return``;let c=Array.isArray(o()?.hosts)?o().hosts:[],l=e(c),u=(e,t)=>l[e]||t||``;return`
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:6px;">
        <div class="session-group-header nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="session-group-count">${s.length}</span>
        </div>
        <div class="nr-home-cards-wrap">
        ${s.map(e=>{let i=e.status===`CANCELLED`,a=e.cleanupStatus?.mergedCommitSha?` · ${e.cleanupStatus.mergedCommitSha}`:``,o=e.cleanupStatus?.mergedToMain?`✓ 已合并${a} · ${e.currentRound}轮`:i?`已放弃 · ${e.currentRound}轮`:`✓ 已收尾 · ${e.currentRound}轮`;return`
            <div class="nr-settled-card ${i?`is-cancelled`:``}" data-relay-settled-id="${n(e.id)}" onclick="openRelayStage('${r(e.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${n(e.title)}</span>
                <span class="nr-settled-badge ${i?`gray`:``}">${n(o)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${n(u(e.builder?.hostId,e.builder?.hostName))} ⇄ ${n(u(e.verifier?.hostId,e.verifier?.hostName))}</span>
                <span>·</span>
                <span>📁 ${n(e.project)}</span>
                <span>·</span>
                <span>${n(t(e.settledAt||e.updatedAt))}</span>
              </div>
            </div>
          `}).join(``)}
        </div>
      </div>
    `}function xe(e){let t=(o()?.relays||[]).find(t=>t&&t.id===e);return t?[t.status||``,t.currentRound||0,t.maxRounds||0,t.updatedAt||0,t.pendingApprovalCount||0,t.pauseCode||``,t.cleanupStatus?.mergeState||``,t.cleanupStatus?.mergedCommitSha||``].join(`|`):``}function Y(){F=``,U=``,W=``,K=!1;let e=E?.getElementById(`relayFullscreen`);e&&(typeof y==`function`&&y(e),e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`))}async function X(e,{skipOverlayTrack:t=!1}={}){let n=String(e||``).trim();if(!n)return;F=n,L=``,U=``,W=``,V=!1,K=!1,Q();let r=E?.getElementById(`relayFullscreen`);if(r){if(typeof S==`function`)try{S(r)}catch{}r.classList.add(`open`),r.setAttribute(`aria-hidden`,`false`)}!t&&typeof h==`function`&&h(`relay-stage`,Y),$({force:!0}),await Z({force:!0})}function Se(){typeof g==`function`?g(`relay-stage`,Y):Y()}async function Z({force:e=!1}={}){if(!F||H&&!e)return;H=!0;let t=F;try{let e=await q(`/api/relay/tasks/${encodeURIComponent(t)}`);e?.ok&&e.relay&&F===t&&(I=e.relay,U=xe(t),$())}catch{}finally{ne=Date.now(),H=!1}}function Ce(){if(!F)return;let e=xe(F),t=Date.now();H||e&&e===U&&t-ne<4e3||!e&&t-ne<4e3||Z()}function Q(){let e=E?.getElementById(`chatReturnBanner`);if(!e)return;if(!L){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(o()?.relays||[]).find(e=>e.id===L)||I,r=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${r?` · ${n(r)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function we(e,t){let n=(o()?.relays||[]).find(t=>t.id===e)||(I?.id===e?I:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await q(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(I=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(L=e,typeof _==`function`&&typeof p==`function`&&!m()?_(()=>{Y(),d(r,{skipOverlayTrack:!0}),Q()},`chat`,p):(Se(),d(r),Q())):C(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function Te(e){F&&we(F,e)}function Ee(){let e=L;L=``,Q(),e&&typeof _==`function`&&typeof p==`function`?_(()=>{p(),X(e,{skipOverlayTrack:!0})},`relay-stage`,Y):(f(),e&&X(e))}function De(){B=!B,$({force:!0})}function Oe(){V=!V,$({force:!0})}function ke(e=0){if(!Array.isArray(G)||G.length===0)return;let t=Math.max(0,Math.min(G.length-1,Number(e)||0));typeof b==`function`?b({items:G.map(e=>({src:e.thumbUrl||e.fullUrl,origSrc:e.fullUrl||e.thumbUrl,title:e.label||e.name||`实测截图`,downloadUrl:e.fullUrl||e.thumbUrl})),index:t}):G[t]?.fullUrl&&typeof window<`u`&&window.open(G[t].fullUrl,`_blank`,`noopener`)}async function Ae(){let e=I?.deliveryReport?.previewHtml;if(!e||!e.hostId||!e.relPath){C(`当前项目暂无可直接预览的网页入口`);return}if(typeof x!=`function`){C(`当前环境不支持网页沙箱预览`);return}C(`🔍 正在加载手机在线试玩页面…`);let t=[{hostId:e.hostId,cwd:e.cwd||``,agentId:e.agentId||``},...e.fallbackHostId&&e.fallbackCwd?[{hostId:e.fallbackHostId,cwd:e.fallbackCwd,agentId:e.fallbackAgentId||``}]:[]],n=e=>/<script\b[^>]*\bsrc\s*=\s*["'][^"']+\.(?:tsx|ts|jsx)(?:[?#][^"']*)?["']/i.test(String(e||``)),r=e=>{let t=String(e||``).replace(/\\/g,`/`).trim(),n=[t];if(!/(?:^|\/)(?:dist|build|public)\//i.test(t)){let e=t.lastIndexOf(`/`),r=e>0?t.slice(0,e):``;for(let e of[`dist/index.html`,`build/index.html`,`public/index.html`]){let t=r?`${r}/${e}`:e;n.includes(t)||n.push(t),r&&!n.includes(e)&&n.push(e)}}return n},i=async(e,t)=>{let n=new URLSearchParams({path:t,...e.cwd?{cwd:e.cwd}:{},...e.agentId?{agentId:e.agentId}:{}}).toString(),r=await s(`/api/hosts/${encodeURIComponent(e.hostId)}/fs/stream?${n}`);if(!r.ok)return{ok:!1,error:(await r.json().catch(()=>({})))?.error||`HTTP ${r.status}`};let i=await r.text(),a=r.headers?.get?.(`x-dsh-resolved-path`)||``,o=t;if(a)try{o=decodeURIComponent(a)}catch{o=a}let c=r.headers?.get?.(`x-dsh-sandbox-mt`)||``;return{ok:!0,rawHtml:i,resolvedRelPath:o,sandboxMt:c}},a=``,o=!1,c=r(e.relPath);for(let r of c)for(let s of t)try{let t=await i(s,r);if(!t.ok){a=t.error;continue}if(n(t.rawHtml)){o=!0;continue}x({title:e.title||t.resolvedRelPath,rawHtml:t.rawHtml,hostId:s.hostId,relPath:t.resolvedRelPath,cwd:s.cwd,agentId:s.agentId,sandboxMediaTicket:t.sandboxMt});return}catch(e){a=e?.message||String(e)}C(o?`⚠️ 这是未编译的源码入口（含 .tsx/.ts），需先构建 dist/index.html 后才能在手机直接试玩`:`❌ 无法打开试玩页面：`+(a||`文件不存在或宿主机离线`))}function je(e,t){if(!e||!e.videoHlsUrl&&!e.videoStreamUrl)return``;let r=e.telemetry||{},i=r.overflowX===void 0?`手机实操录屏`:Number(r.overflowX)===0?`390px 零溢出`:`溢出 ${r.overflowX}`,a=e.videoStreamUrl||e.videoTranscodeUrl||``,o=e.videoTranscodeUrl||e.videoHlsUrl||a,s=e.videoStreamUrl||o,c=!!e.videoStreamUrl;return`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>${n(t)}</span>
          <span style="font-size:11px;color:#059669;">${n(i)}</span>
        </div>
        <div class="nr-video-slot" data-nr-video-slot="${n(e.videoPath||``)}">
          <div class="nr-video-wrap">
            <video
              class="nr-smart-video"
              data-video-path="${n(e.videoPath||``)}"
              data-hls-src="${c?``:n(e.videoHlsUrl||``)}"
              data-fallback-src="${n(c?a:o)}"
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
              <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${n(e.summary||`点击播放完整实操录屏`)}</span>
              ${s?`<a href="${n(s)}" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:none;font-weight:700;flex-shrink:0;margin-left:8px;">原片 ↗</a>`:``}
            </div>
          </div>
        </div>
      </div>
    `}function Me(e){if(!e||typeof e.querySelectorAll!=`function`)return;let t=Array.from(e.querySelectorAll(`img[data-shot-src]`));if(t.length===0)return;let n=0,r=e=>new Promise(t=>{let n=e.dataset?.shotSrc||``;if(!n||!e.isConnected){t();return}let r=0,i=()=>{if(!e.isConnected){t();return}r+=1;let a=r===1?n:`${n}${n.includes(`?`)?`&`:`?`}_rt=${r}_${Date.now()}`;e.classList.add(`is-loading`),e.classList.remove(`is-failed`);let o=()=>{e.onload=null,e.onerror=null,t()};e.onload=()=>{e.classList.remove(`is-loading`,`is-failed`),o()},e.onerror=()=>{r<3&&e.isConnected?setTimeout(i,650*r):(e.classList.remove(`is-loading`),e.classList.add(`is-failed`),o())},e.src=a};i()}),i=async()=>{for(;n<t.length;){let e=n;n+=1,await r(t[e])}},a=Math.min(2,t.length);for(let e=0;e<a;e+=1)i()}function Ne(e=[]){return!Array.isArray(e)||e.length===0?``:`
      <div class="nr-report-subblock">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;margin-bottom:6px;">
          <span>📸 关键画面图文走查（${e.length} 张）</span>
          <span style="font-size:11px;color:var(--muted,#64748b);">点击可放大滑看</span>
        </div>
        <div class="nr-shot-strip">
          ${e.map((e,t)=>`
            <button type="button" class="nr-shot-card" onclick="openRelayScreenshot(${t})">
              <img class="is-loading" data-shot-src="${n(e.thumbUrl||e.fullUrl)}" alt="${n(e.label||e.name||`截图`)}" decoding="async" />
              <span>${n(e.label||e.name||`截图 ${t+1}`)}</span>
            </button>
          `).join(``)}
        </div>
      </div>
    `}function $({force:e=!1}={}){let a=I&&I.id===F?I:(o()?.relays||[]).find(e=>e.id===F)||null,s=E?.getElementById(`relayStageTitle`),c=E?.getElementById(`relayStageSub`),l=E?.getElementById(`relayStageNavActions`),u=E?.getElementById(`relayStageBody`);if(!u)return;if(!a){s&&(s.textContent=`双机自动闭环`),c&&(c.textContent=`正在加载详情...`),u.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`,W=``;return}let d=i(a.status,a.cleanupStatus);s&&(s.textContent=a.title),c&&(c.textContent=`🌿 ${a.gitBranch} · 第 ${a.currentRound}/${a.maxRounds} 轮 · ${d.text}`),l&&(l.innerHTML=a.status===`ACTIVE`||a.status===`SCOPING`?`<button type="button" class="icon-pill-btn" onclick="pauseActiveRelay()">⏸ 暂停</button>`:`<span class="nr-round-badge ${d.tone===`amber`?`amber`:d.tone===`green`?`green`:``}">${n(d.text)}</span>`);let f=Array.isArray(a.lockedPasses)?a.lockedPasses:[],p=Array.isArray(a.contract?.acceptanceCriteria)?a.contract.acceptanceCriteria:[],m=Array.isArray(a.silentGuards)?a.silentGuards:[],h=Array.isArray(a.turns)?a.turns:[],g=h[h.length-1]||null,_=a.deliveryReport||null,b=Array.isArray(_?.screenshots)?_.screenshots:[],x=_?.latestVideo||[...h].reverse().find(e=>e.videoHlsUrl||e.videoStreamUrl||e.videoPath)||null,S=Array.isArray(a.liveApprovals)?a.liveApprovals:[],C=Math.min(100,Math.round(a.currentRound/Math.max(1,a.maxRounds)*100)),w=[a.id,a.status,a.currentRound,a.maxRounds,a.updatedAt||0,a.pauseCode||``,h.length,S.length,+!!B,+!!V,x?.videoPath||``,b.length,+!!a.cleanupStatus?.mergedToMain,a.cleanupStatus?.mergeState||``,a.cleanupStatus?.mergedCommitSha||``].join(`|`);if(!e&&w===W)return;let T=u.querySelector?.(`video.nr-smart-video`)||null,D=!!(T&&T.dataset?.videoPath&&T.dataset.videoPath===(x?.videoPath||``)),O=D&&!T.error&&(!T.paused||T.readyState>0||T.networkState===2)&&T.closest?.(`.nr-video-wrap`)||null;if(!e&&T&&!T.paused&&!T.ended&&D){if(!K){K=!0;let e=()=>{K&&(K=!1,$({force:!0}))};T.addEventListener(`pause`,e,{once:!0}),T.addEventListener(`ended`,e,{once:!0})}return}W=w,G=b,K=!1,O&&typeof O.remove==`function`?O.remove():T&&typeof y==`function`&&y(u);let k=[];if(S.length>0){let e=S[0],t=e.role===`verifier`?`验收机`:`开发机`;k.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${t}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${n(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" onclick="approveRelayInlineCommand('${r(e.hostId)}','${r(e.code||``)}','${r(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}a.status===`WAITING_SCOPE_CONFIRM`&&k.push(`
        <div class="nr-card success">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 请确认本次改造范围（确认后开跑第 1 轮）</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${p.map(e=>`• ${n(e)}`).join(`<br>`)||`• 按目标完成并自测通过`}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(a.contract?.nonGoals||[]).map(e=>`• ${n(e)}`).join(`<br>`)||`• 严禁改动 main 主干`}
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="confirmActiveRelayScope()">✅ 确认范围，自动开跑第 1 轮</button>
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">取消任务</button>
          </div>
        </div>
      `),a.status===`PAUSED_DISPUTE`&&a.dispute&&k.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${n(a.builder?.hostName||`开发机`)} 说：</strong>${n(a.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${n(a.verifier?.hostName||`验收机`)} 说：</strong>${n(a.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" onclick="resolveActiveRelayDispute('builder')">听开发机（记入不做）</button>
            <button type="button" class="nr-btn teal" onclick="resolveActiveRelayDispute('verifier')">听验收机（补修此项）</button>
          </div>
        </div>
      `);let A=a.status===`APPROVED`||a.status===`SETTLED`,j=E?.getElementById(`relayInterveneInput`);if(j&&(j.placeholder=A?`💬 试玩后还有哪里想微调？直接说一句，自动安排修改…`:`随时插话纠偏（最高优先级发给两台电脑）...`),A){let e=Math.max(0,a.maxRounds-a.currentRound),r=Array.isArray(_?.fixedPlain)?_.fixedPlain:[],i=Array.isArray(_?.fixedIssues)?_.fixedIssues:[],o=r.length>0?r.length:i.length,s=Array.isArray(_?.highlights)?_.highlights:[],c=Array.isArray(_?.howToUse)?_.howToUse:[],l=Array.isArray(_?.changedFiles)?_.changedFiles:[],u=Array.isArray(_?.passedItems)&&_.passedItems.length>0?_.passedItems:f.map(e=>e.title),d=_?.completedAt?`完成于 ${t(_.completedAt)}`:``;k.push(`
        <div class="nr-card success">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-size:15px;font-weight:900;color:#10b981;">
              📋 终验交付报告 · ${a.status===`SETTLED`?`已归档`:`全部达标${e>0?`（省 ${e} 轮）`:``}`}
            </div>
            ${d?`<span style="font-size:11px;color:var(--muted,#64748b);white-space:nowrap;">${n(d)}</span>`:``}
          </div>

          <div class="nr-report-metrics">
            <div class="nr-metric-box">
              <strong>${a.currentRound}/${a.maxRounds} 轮</strong>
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
            <div style="color:var(--text-secondary,#334155);">${n(a.pauseReason||_?.headline||g?.summary||`所有验收项已全部达标，可以直接体验成品。`)}</div>
            ${s.length>0?`
              <ul class="nr-highlights-list">
                ${s.map(e=>`<li>${n(e)}</li>`).join(``)}
              </ul>
            `:``}
            ${c.length>0?`
              <div class="nr-howto-box">
                <div style="font-weight:800;margin-bottom:3px;color:var(--text,#0f172a);">📱 手机上怎么用</div>
                ${c.map((e,t)=>`<div>${t+1}. ${n(e)}</div>`).join(``)}
              </div>
            `:``}
          </div>

          ${_?.previewHtml?`
            <button type="button" class="nr-preview-cta" onclick="openRelayLivePreview()">
              <span>🔍 手机在线试玩成品（直接点开体验）</span>
              <span style="font-weight:900;">试玩 ›</span>
            </button>
          `:``}

          ${x?je(x,`🎬 第 ${x.round||a.currentRound} 轮全流程实操录屏`):``}

          ${Ne(b)}

          ${o>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🛡 过程中帮你排掉的真坑（已全部修完）</div>
              <div class="nr-fixed-list">
                ${r.length>0?r.map(e=>`
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${n(e.title)}</strong>
                        </div>
                        ${e.fix?`<div class="nr-fixed-ev">现在效果：${n(e.fix)}</div>`:``}
                      </div>
                    `).join(``):i.map(e=>`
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

          ${u.length>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12px;font-weight:800;margin-bottom:5px;">✅ 最终达标项</div>
              <div class="nr-pills">
                ${u.map(e=>`<span class="nr-lock-pill">✓ ${n(e)}</span>`).join(``)}
              </div>
            </div>
          `:``}

          ${l.length>0?`
            <div class="nr-quiet-guard" onclick="toggleRelayChangedFiles()" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📂 本次共改动 ${l.length} 个文件（分支 <code>${n(a.gitBranch)}</code>）</span>
                <span style="color:#2563eb;font-weight:700;white-space:nowrap;flex-shrink:0;">${V?`收起`:`展开`}</span>
              </div>
              ${V?`<div class="nr-files-list">${l.map(e=>`<div>• <code>${n(e)}</code></div>`).join(``)}</div>`:``}
            </div>
          `:``}

          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${n(a.gitBranch)}</strong><br>
            🔒 主干状态：${a.cleanupStatus?.mergeState===`merging`?`<strong style="color:#0d7a71;">🔀 正在合并到 ${n(a.baseBranch||`main`)}…（卡片保留在首页顶部实时跟踪）</strong>`:a.cleanupStatus?.mergeState===`merged`||a.cleanupStatus?.mergedToMain?`<strong style="color:#059669;">✅ 已安全合并到 ${n(a.baseBranch||`main`)}${a.cleanupStatus?.mergedCommitSha?`（commit <code>${n(a.cleanupStatus.mergedCommitSha)}</code>）`:``}</strong>`:`<strong>${n(a.baseBranch||`main`)} 零改动</strong>（等你确认再合）`}<br>
            💻 协作双机：${n(a.builder?.hostName||``)} ⇄ ${n(a.verifier?.hostName||``)}
          </div>
          ${a.cleanupStatus?.mergeState===`merging`?`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" disabled style="opacity:0.72;cursor:wait;">⏳ 正在合并到 ${n(a.baseBranch||`main`)}…</button>
              <button type="button" class="nr-btn teal" onclick="openRelaySubChat('builder')">🔵 看合并进度 ›</button>
            </div>
          `:a.cleanupStatus?.mergeState===`merged`||a.cleanupStatus?.mergedToMain?`
            ${a.status===`SETTLED`?``:`
              <div class="nr-btn-row">
                <button type="button" class="nr-btn primary" onclick="settleActiveRelay('archive')">✓ 收起归档（可在顶部「🔁 闭环」随时回看）</button>
              </div>
            `}
          `:`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" onclick="settleActiveRelay('merge')">🔀 满意，合并到 ${n(a.baseBranch||`main`)} / 提 PR</button>
            </div>
          `}
          <div class="nr-btn-row">
            <button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
            ${a.status===`SETTLED`?``:`<button type="button" class="nr-btn" onclick="settleActiveRelay('cleanup')">🧹 归档并清理临时副本</button>`}
          </div>
        </div>
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(a.status)){let e=a.status===`PAUSED_MAX_ROUNDS`,t=a.status===`PAUSED_AUTH_OR_ENV`;k.push(`
        <div class="nr-card warning">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${n(d.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${n(a.pauseReason||`任务已暂停，等待你决定下一步。`)}</div>
          ${a.pauseDetail?`<div style="font-size:11.5px;color:#92400e;background:#fff;padding:7px 9px;border-radius:8px;">${n(a.pauseDetail)}</div>`:``}
          <div class="nr-btn-row">
            ${e?`<button type="button" class="nr-btn primary" onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`:`<button type="button" class="nr-btn amber" onclick="resumeActiveRelay()">▶ 继续自动接力</button>`}
            ${t?`<button type="button" class="nr-btn teal" onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`:`<button type="button" class="nr-btn" onclick="openRelayExtendSheet()">＋ 续轮</button>`}
            <button type="button" class="nr-btn danger" onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `)}if(A||(k.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>达标进度（已过项自动锁定防改坏）</span>
            <span style="color:#0d7a71;">${a.currentRound} / ${a.maxRounds} 轮</span>
          </div>
          <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${C}%;"></div></div>
          <div class="nr-pills">
            ${f.length>0?f.map(e=>`<span class="nr-lock-pill">✓ ${n(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
          </div>
        </div>
      `),x&&(x.videoHlsUrl||x.videoStreamUrl)&&k.push(`<div class="nr-card">${je(x,`🎬 第 ${x.round||a.currentRound} 轮操作录屏`)}</div>`),b.length>0&&k.push(`<div class="nr-card">${Ne(b)}</div>`)),m.length>0){let e=m[m.length-1];k.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默护栏已触发 ${m.length} 次（不白烧轮次）</span>
            <span style="color:#2563eb;font-weight:700;">${B?`收起`:`详情`}</span>
          </div>
          ${B?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${m.map(e=>`<div>• ${n(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${n(e.message)}</div>`}
        </div>
      `)}h.length>0&&k.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${h.length} 条）</div>
          ${[...h].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${n(e.summary)}${e.commitSha?` (<code>${n(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `),u.innerHTML=k.join(``);let M=u.querySelector?.(`.nr-video-slot`);if(O&&M)M.innerHTML=``,M.appendChild(O);else{O&&typeof y==`function`&&y(O);let e=u.querySelector?.(`video.nr-smart-video`);e&&typeof v==`function`&&v(e)}Me(u)}function Pe(e=``){R=String(e||F||``).trim(),R&&(z=10,Ie(),l(`relayExtendSheet`))}function Fe(e){z=e===`custom`?`custom`:Number(e)||10,Ie()}function Ie(){let e=E?.getElementById(`relayExtendBody`);if(!e)return;let t=I?.id===R?I:(o()?.relays||[]).find(e=>e.id===R),n=t?.currentRound||0,r=t?.maxRounds||10,i=Array.isArray(t?.lockedPasses)?t.lockedPasses.length:t?.lockedPassCount||0,a=z===`custom`?`N`:z,s=z===`custom`?`新上限`:r+z;e.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${i} 项已锁定通过</strong>，直接从第 ${n+1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[{v:2,t:`+2 轮`,s:`微调收尾`},{v:5,t:`+5 轮`,s:`常规续跑`},{v:10,t:`+10 轮`,s:`深度攻克`},{v:`custom`,t:`自定义`,s:`输入数字`}].map(e=>`
          <button type="button" class="nr-extend-opt ${z===e.v?`selected`:``}" onclick="selectRelayExtendPreset(${e.v===`custom`?`'custom'`:e.v})">
            <strong>${e.t}</strong>
            <span>${e.s}</span>
          </button>
        `).join(``)}
      </div>
      ${z===`custom`?`
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      `:``}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${r} → ${s}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${a} 轮并继续跑</button>
    `}async function Le(){if(!R)return;let e=10;if(z===`custom`){let t=E?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(z)||10;let t=String(E?.getElementById(`relayExtendNote`)?.value||``).trim();u(`relayExtendSheet`);let n=await q(`/api/relay/tasks/${encodeURIComponent(R)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(I=n.relay),C(n.toast||`🚀 已追加 ${e} 轮`),$(),c()):C(`❌ 续轮失败：`+(n?.error||`请重试`))}async function Re(){if(!F)return;let e=await q(`/api/relay/tasks/${encodeURIComponent(F)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(I=e.relay),C(`✅ 已确认范围，开始第 1 轮开发`),$(),c()):C(`❌ `+(e?.error||`操作失败`))}async function ze(){if(!F)return;let e=E?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){C(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=I?.id===F?I:null;if(n&&(n.status===`APPROVED`||n.status===`SETTLED`)){let e=n.currentRound>=n.maxRounds?`/api/relay/tasks/${encodeURIComponent(F)}/extend`:`/api/relay/tasks/${encodeURIComponent(F)}/resume`,r=n.currentRound>=n.maxRounds?{extraRounds:2,note:t}:{note:t},i=await q(e,{method:`POST`,body:JSON.stringify(r)});i?.ok?(i.relay&&(I=i.relay),C(`✨ 已按你的微调意见重新唤醒开发机`),$({force:!0}),c()):C(`❌ `+(i?.error||`发送失败`));return}let r=await q(`/api/relay/tasks/${encodeURIComponent(F)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});r?.ok?(r.relay&&(I=r.relay),C(r.toast||`💬 已下发老板插话`),$({force:!0}),c()):C(`❌ `+(r?.error||`发送失败`))}async function Be(){if(!F)return;let e=await q(`/api/relay/tasks/${encodeURIComponent(F)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(I=e.relay),C(`⏸ 已暂停自动接力`),$(),c())}async function Ve(e,t={}){let n=String(e||``).trim();if(!n)return;let r=await q(`/api/relay/tasks/${encodeURIComponent(n)}/resume`,{method:`POST`,body:JSON.stringify(t||{})});r?.ok?(F===n&&r.relay&&(I=r.relay),C(r.toast||`▶ 已恢复自动接力`),F===n&&$(),c()):C(`❌ `+(r?.error||`恢复失败`))}async function He(e={}){F&&await Ve(F,e)}async function Ue(e){if(!F)return;let t=await q(`/api/relay/tasks/${encodeURIComponent(F)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(I=t.relay),C(t.toast||`⚖️ 裁决已下发`),$(),c()):C(`❌ `+(t?.error||`操作失败`))}async function We(e){if(!F)return;let t=await q(`/api/relay/tasks/${encodeURIComponent(F)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(I=t.relay),C(t.toast||`✓ 已完成收尾`),$(),await c(),T()):C(`❌ `+(t?.error||`操作失败`))}async function Ge(e,t,n,r){if(!e||!t)return;let i=await w(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(C(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void Z(),1e3)):C(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:ie,resetNewTaskRelayDraft:ae,setNewTaskRelayMode:oe,toggleNewTaskRelayAdjust:se,selectRelayVerifierHost:ce,selectRelayMaxRounds:le,selectRelayStartMode:ue,toggleRelayAutoApproveSafe:de,refreshPairPlan:fe,updateNewTaskRelayDom:J,launchFromNewTask:pe,startRelayFromSession:me,getActiveRelays:he,getSettledRelays:ge,renderHomeTopRelaysHtml:ye,renderHomeSettledRelaysHtml:be,openRelayStage:X,closeRelayStage:Se,refreshActiveRelay:Z,onHubStateUpdated:Ce,openRelaySubChatById:we,openRelaySubChat:Te,returnToRelayOverview:Ee,toggleGuardDetails:De,toggleChangedFiles:Oe,openRelayScreenshot:ke,openRelayLivePreview:Ae,openRelayExtendSheet:Pe,selectRelayExtendPreset:Fe,submitRelayExtend:Le,confirmActiveRelayScope:Re,sendRelayIntervene:ze,pauseActiveRelay:Be,resumeActiveRelay:He,resumeRelayById:Ve,resolveActiveRelayDispute:Ue,settleActiveRelay:We,approveRelayInlineCommand:Ge}}export{a as createNativeRelayController};