import{a as e,i as t,r as n}from"./index-BTKOkXe4.js";function r(e=``){switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`APPROVED`:return{text:`已通过 · 待收尾`,tone:`green`};case`SETTLED`:return{text:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function i(i={}){let{getHubState:a=()=>({hosts:[],relays:[]}),apiFetch:o=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:s=async()=>({ok:!0}),openSheet:c=()=>{},closeSheet:l=()=>{},openChat:u=()=>{},closeMobileChat:d=()=>{},showToast:f=()=>{},dispatchHostCommand:p=async()=>({ok:!1}),renderAll:m=()=>{},documentRef:h=typeof document<`u`?document:null}=i,g=!1,_=!1,v=``,y=10,b=`auto`,x=!1,S=null,C=null,w=``,T=!1,E=``,D=null,O=``,k=``,A=10,j=!1;function M(){if(!h)return;let e=h.querySelector(`.app-shell`)||h.body;if(e){if(!h.getElementById(`relayFullscreen`)){let t=h.createElement(`section`);t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t)}if(!h.getElementById(`relayExtendSheet`)){let t=h.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&l(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}M();function ee(){return g}function N(){g=!1,_=!1,v=``,y=10,b=`auto`,S=null,B()}function P(e,t={}){g=!!e,g?z(t):_=!1,B(t)}function te(){_=!_,B()}function ne(e){v=String(e||``).trim(),B()}function F(e){y=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),B()}function I(e){b=e===`scoping`||e===`direct`?e:`auto`,B()}function L(){x=!x,B()}async function R(e,t={}){let n=await o(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function z({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(!(T&&i===w)){w=i,T=!0;try{let i=await R(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);i?.ok&&(C=i)}catch{}finally{T=!1,B()}}}function B(e={}){let r=h?.getElementById(`newTaskModeSingleBtn`),i=h?.getElementById(`newTaskModeRelayBtn`),a=h?.getElementById(`newTaskHostLabel`),o=h?.getElementById(`newTaskRelaySmartSlot`),s=h?.getElementById(`newTaskSubmitBtn`),c=h?.getElementById(`newTaskInput`);if(r&&r.classList.toggle(`active`,!g),i&&(i.classList.toggle(`active`,g),i.classList.toggle(`is-relay`,g)),a&&(a.textContent=g?`💻 开发电脑`:`💻 执行电脑`),s&&(s.textContent=g?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,s.style.background=g?`#0d7a71`:``),c&&g&&!c.value?c.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:c&&!g&&(c.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!o)return;if(!g){o.style.display=`none`,o.innerHTML=``;return}o.style.display=`block`;let l=C,u=l?.hosts||[],d=v?u.find(e=>e.hostId===v):l?.recommendedVerifier,f=d?.hostName||`正在智能匹配验收机...`,p=d&&l?.builderHostId&&d.hostId===l.builderHostId,m=l?p?`本机隔离双开（自动新建 2 个全新对话 + 独立分支 · 最多 ${y} 轮）`:d?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${f} 已有同名项目 · 仅推独立分支 · 最多 ${y} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${f} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${y} 轮`:`正在自动扫描各台电脑在线状态与已有项目...`,x=_?`
      <div class="nr-pair-adjust">
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🎬 验收电脑（已自动跳过离线或未开引擎的电脑）</div>
          <div class="nr-adjust-chips">
            ${u.map(e=>{let r=(d?.hostId||``)===e.hostId,i=!e.online||!e.hasHarness,a=e.hostId===l?.builderHostId?`${e.hostName}（本机双开）`:e.hostName,o=i?` · ${e.disabledReason||`不可用`}`:e.hasMatchingProject?` · 已有代码`:` · 自动clone`;return`
                <button
                  type="button"
                  class="nr-chip ${r?`selected`:``} ${i?`disabled`:``}"
                  ${i?`disabled`:`onclick="selectRelayVerifierHost('${t(e.hostId)}')"`}
                >${n(a)}${n(o)}</button>
              `}).join(``)||`<span style="font-size:11.5px;color:#64748b;">暂无其他在线电脑，将本机双开</span>`}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🔁 最大轮数（满轮硬锁死防烧额度，结束后可 +2/+5/+10 续轮）</div>
          <div class="nr-adjust-chips">
            ${[4,6,10,15].map(e=>`
              <button type="button" class="nr-chip ${y===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${b===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${b===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${b===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
      </div>
    `:``;o.innerHTML=`
      <div class="nr-pair-card" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title">🤖 已自动配好验收机：${n(f)}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${_?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${n(m)}</div>
        ${x}
      </div>
    `}async function re({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){f(`🚀 正在准备隔离 worktree 并在电脑上新建双机对话...`);try{let o=await R(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:v||``,harness:t,model:i,maxRounds:y,startMode:b,autoApproveSafeCommands:x,sourceChat:S})});return o?.ok?(N(),f(o.toast||`🔁 双机闭环已启动`),s(),o.relay?.id&&(E=o.relay.id,D=o.relay,Z(),G(o.relay.id)),o):(f(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return f(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function ie(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;S={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),P(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=h?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}f(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function V(){return(Array.isArray(a()?.relays)?a().relays:[]).filter(e=>e&&e.isTopPinned)}function H(){return(Array.isArray(a()?.relays)?a().relays:[]).filter(e=>e&&!e.isTopPinned)}function U(){let e=V();if(e.length===0)return``;let i=e.map(e=>{let i=r(e.status),a=i.tone===`amber`?`is-paused`:i.tone===`green`?`is-approved`:``,o=i.tone===`amber`?`amber`:i.tone===`green`?`green`:``,s=e.status===`ACTIVE`&&e.nextTurnRole===`builder`,c=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,l=s?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立分支隔离`:`正在自动新建干净开发对话…`,u=c?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,d=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${t(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${t(e.id)}')`,f=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${t(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${t(e.id)}')`;return`
        <div class="nr-group-card ${a}" data-relay-id="${n(e.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${t(e.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${n(e.title)}</span>
              <span class="nr-round-badge ${o}">${e.currentRound}/${e.maxRounds} 轮 · ${n(i.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${n(e.project)}</span>
              <span>·</span>
              <span style="color:#0f766e;font-weight:700;">${e.pendingApprovalCount>0?`⚠️ ${e.pendingApprovalCount} 条待审批`:`点此进总览 & 看录屏 ›`}</span>
            </div>
          </div>
          <div class="nr-group-sub ${s?`is-active-turn`:``}" onclick="${d}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${n(e.builder?.hostName||`开发机`)} · 开发</span>
              <span class="nr-sub-summary">${n(l)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${c?`is-active-turn`:``}" onclick="${f}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${n(e.verifier?.hostName||`验收机`)} · 验收</span>
              <span class="nr-sub-summary">${n(u)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
        </div>
      `}).join(``);return`
      <div class="nr-home-section" data-nr-home-active="1">
        <div class="nr-home-sec-head">
          <span>🔁 双机闭环中</span>
          <span class="nr-home-count">${e.length}</span>
        </div>
        ${i}
      </div>
    `}function W(){let r=H().slice(0,6);return r.length===0?``:`
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:10px;">
        <div class="nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="nr-home-count">${r.length}</span>
        </div>
        ${r.map(r=>{let i=r.status===`CANCELLED`,a=r.cleanupStatus?.mergedToMain?`✓ 已合并 · ${r.currentRound}轮`:i?`已放弃 · ${r.currentRound}轮`:`✓ 已收尾 · ${r.currentRound}轮`;return`
            <div class="nr-settled-card ${i?`is-cancelled`:``}" data-relay-settled-id="${n(r.id)}" onclick="openRelayStage('${t(r.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${n(r.title)}</span>
                <span class="nr-settled-badge ${i?`gray`:``}">${n(a)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${n(r.builder?.hostName||``)} ⇄ ${n(r.verifier?.hostName||``)}</span>
                <span>·</span>
                <span>📁 ${n(r.project)}</span>
                <span>·</span>
                <span>${n(e(r.settledAt||r.updatedAt))}</span>
              </div>
            </div>
          `}).join(``)}
      </div>
    `}async function G(e){let t=String(e||``).trim();if(!t)return;E=t,O=``,Y();let n=h?.getElementById(`relayFullscreen`);n&&(n.classList.add(`open`),n.setAttribute(`aria-hidden`,`false`)),Z(),await q()}function K(){E=``;let e=h?.getElementById(`relayFullscreen`);e&&(e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`))}async function q(){if(E)try{let e=await R(`/api/relay/tasks/${encodeURIComponent(E)}`);e?.ok&&e.relay&&(D=e.relay,Z())}catch{}}function J(){E&&q()}function Y(){let e=h?.getElementById(`chatReturnBanner`);if(!e)return;if(!O){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(a()?.relays||[]).find(e=>e.id===O)||D,r=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${r?` · ${n(r)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function X(e,t){let n=(a()?.relays||[]).find(t=>t.id===e)||(D?.id===e?D:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await R(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(D=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(O=e,K(),u(r),Y()):f(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function ae(e){E&&X(E,e)}function oe(){let e=O;O=``,Y(),d(),e&&G(e)}function se(){j=!j,Z()}function Z(){let e=D&&D.id===E?D:(a()?.relays||[]).find(e=>e.id===E)||null,i=h?.getElementById(`relayStageTitle`),o=h?.getElementById(`relayStageSub`),s=h?.getElementById(`relayStageNavActions`),c=h?.getElementById(`relayStageBody`);if(!c)return;if(!e){i&&(i.textContent=`双机自动闭环`),o&&(o.textContent=`正在加载详情...`),c.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`;return}let l=r(e.status);i&&(i.textContent=e.title),o&&(o.textContent=`🌿 ${e.gitBranch} · 第 ${e.currentRound}/${e.maxRounds} 轮 · ${l.text}`),s&&(s.innerHTML=e.status===`ACTIVE`||e.status===`SCOPING`?`<button type="button" class="icon-pill-btn" onclick="pauseActiveRelay()">⏸ 暂停</button>`:`<span class="nr-round-badge ${l.tone===`amber`?`amber`:l.tone===`green`?`green`:``}">${n(l.text)}</span>`);let u=Array.isArray(e.lockedPasses)?e.lockedPasses:[],d=Array.isArray(e.contract?.acceptanceCriteria)?e.contract.acceptanceCriteria:[],f=Array.isArray(e.silentGuards)?e.silentGuards:[],p=Array.isArray(e.turns)?e.turns:[],m=p[p.length-1]||null,g=[...p].reverse().find(e=>e.videoStreamUrl||e.videoPath)||null,_=Array.isArray(e.liveApprovals)?e.liveApprovals:[],v=Math.min(100,Math.round(e.currentRound/Math.max(1,e.maxRounds)*100)),y=[];if(_.length>0){let e=_[0],r=e.role===`verifier`?`验收机`:`开发机`;y.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${r}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${n(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" onclick="approveRelayInlineCommand('${t(e.hostId)}','${t(e.code||``)}','${t(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" onclick="approveRelayInlineCommand('${t(e.hostId)}','${t(e.code||``)}','${t(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}if(e.status===`WAITING_SCOPE_CONFIRM`&&y.push(`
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
      `),e.status===`PAUSED_DISPUTE`&&e.dispute&&y.push(`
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
      `),e.status===`APPROVED`||e.status===`SETTLED`){let t=Math.max(0,e.maxRounds-e.currentRound);y.push(`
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
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(e.status)){let t=e.status===`PAUSED_MAX_ROUNDS`,r=e.status===`PAUSED_AUTH_OR_ENV`;y.push(`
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
      `)}if(y.push(`
      <div class="nr-card">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
          <span>达标进度（已过项自动锁定防改坏）</span>
          <span style="color:#0d7a71;">${e.currentRound} / ${e.maxRounds} 轮</span>
        </div>
        <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${v}%;"></div></div>
        <div class="nr-pills">
          ${u.length>0?u.map(e=>`<span class="nr-lock-pill">✓ ${n(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
        </div>
      </div>
    `),g&&g.videoStreamUrl){let e=g.telemetry||{},t=e.overflowX===void 0?`手机端无头 Chrome 实操录屏`:`溢出 ${e.overflowX} · 报错 ${e.consoleErrors||0}`;y.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>🎬 第 ${g.round} 轮操作录屏</span>
            <span style="font-size:11px;color:#047857;">${n(t)}</span>
          </div>
          <div class="nr-video-wrap">
            <video controls playsinline preload="metadata" src="${n(g.videoStreamUrl)}"></video>
            <div class="nr-video-caption">
              <span>${n(g.summary||`录屏复核`)}</span>
            </div>
          </div>
        </div>
      `)}if(f.length>0){let e=f[f.length-1];y.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默护栏已触发 ${f.length} 次（不白烧轮次）</span>
            <span style="color:#2563eb;font-weight:700;">${j?`收起`:`详情`}</span>
          </div>
          ${j?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${f.map(e=>`<div>• ${n(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${n(e.message)}</div>`}
        </div>
      `)}p.length>0&&y.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${p.length} 条）</div>
          ${[...p].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${n(e.summary)}${e.commitSha?` (<code>${n(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `),c.innerHTML=y.join(``)}function Q(e=``){k=String(e||E||``).trim(),k&&(A=10,$(),c(`relayExtendSheet`))}function ce(e){A=e===`custom`?`custom`:Number(e)||10,$()}function $(){let e=h?.getElementById(`relayExtendBody`);if(!e)return;let t=D?.id===k?D:(a()?.relays||[]).find(e=>e.id===k),n=t?.currentRound||0,r=t?.maxRounds||10,i=Array.isArray(t?.lockedPasses)?t.lockedPasses.length:t?.lockedPassCount||0,o=A===`custom`?`N`:A,s=A===`custom`?`新上限`:r+A;e.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${i} 项已锁定通过</strong>，直接从第 ${n+1} 轮继续。
      </div>
      <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:4px;">选择本次追加轮数</div>
      <div class="nr-extend-grid">
        ${[{v:2,t:`+2 轮`,s:`微调收尾`},{v:5,t:`+5 轮`,s:`常规续跑`},{v:10,t:`+10 轮`,s:`深度攻克`},{v:`custom`,t:`自定义`,s:`输入数字`}].map(e=>`
          <button type="button" class="nr-extend-opt ${A===e.v?`selected`:``}" onclick="selectRelayExtendPreset(${e.v===`custom`?`'custom'`:e.v})">
            <strong>${e.t}</strong>
            <span>${e.s}</span>
          </button>
        `).join(``)}
      </div>
      ${A===`custom`?`
        <input id="relayExtendCustomNum" type="number" min="1" max="30" value="8" placeholder="输入追加轮数 (1-30)" style="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;font-size:14px;" />
      `:``}
      <textarea id="relayExtendNote" rows="2" placeholder="顺手给下一轮带句话（可选，例如：重点修性能，别动样式）..." style="width:100%;padding:9px 11px;border-radius:11px;border:1px solid var(--border);font-size:13px;font-family:inherit;margin-bottom:10px;"></textarea>
      <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-bottom:10px;">
        <span>🛡 仍受「连续 3 轮无进展熔断」保护</span>
        <span>上限 ${r} → ${s}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${o} 轮并继续跑</button>
    `}async function le(){if(!k)return;let e=10;if(A===`custom`){let t=h?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(A)||10;let t=String(h?.getElementById(`relayExtendNote`)?.value||``).trim();l(`relayExtendSheet`);let n=await R(`/api/relay/tasks/${encodeURIComponent(k)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(D=n.relay),f(n.toast||`🚀 已追加 ${e} 轮`),Z(),s()):f(`❌ 续轮失败：`+(n?.error||`请重试`))}async function ue(){if(!E)return;let e=await R(`/api/relay/tasks/${encodeURIComponent(E)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(D=e.relay),f(`✅ 已确认范围，开始第 1 轮开发`),Z(),s()):f(`❌ `+(e?.error||`操作失败`))}async function de(){if(!E)return;let e=h?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){f(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=await R(`/api/relay/tasks/${encodeURIComponent(E)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});n?.ok?(n.relay&&(D=n.relay),f(n.toast||`💬 已下发老板插话`),Z(),s()):f(`❌ `+(n?.error||`发送失败`))}async function fe(){if(!E)return;let e=await R(`/api/relay/tasks/${encodeURIComponent(E)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(D=e.relay),f(`⏸ 已暂停自动接力`),Z(),s())}async function pe(e={}){if(!E)return;let t=await R(`/api/relay/tasks/${encodeURIComponent(E)}/resume`,{method:`POST`,body:JSON.stringify(e||{})});t?.ok?(t.relay&&(D=t.relay),f(t.toast||`▶ 已恢复自动接力`),Z(),s()):f(`❌ `+(t?.error||`恢复失败`))}async function me(e){if(!E)return;let t=await R(`/api/relay/tasks/${encodeURIComponent(E)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(D=t.relay),f(t.toast||`⚖️ 裁决已下发`),Z(),s()):f(`❌ `+(t?.error||`操作失败`))}async function he(e){if(!E)return;let t=await R(`/api/relay/tasks/${encodeURIComponent(E)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(D=t.relay),f(t.toast||`✓ 已完成收尾`),Z(),await s(),m()):f(`❌ `+(t?.error||`操作失败`))}async function ge(e,t,n,r){if(!e||!t)return;let i=await p(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(f(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void q(),1e3)):f(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:ee,resetNewTaskRelayDraft:N,setNewTaskRelayMode:P,toggleNewTaskRelayAdjust:te,selectRelayVerifierHost:ne,selectRelayMaxRounds:F,selectRelayStartMode:I,toggleRelayAutoApproveSafe:L,refreshPairPlan:z,updateNewTaskRelayDom:B,launchFromNewTask:re,startRelayFromSession:ie,getActiveRelays:V,getSettledRelays:H,renderHomeTopRelaysHtml:U,renderHomeSettledRelaysHtml:W,openRelayStage:G,closeRelayStage:K,refreshActiveRelay:q,onHubStateUpdated:J,openRelaySubChatById:X,openRelaySubChat:ae,returnToRelayOverview:oe,toggleGuardDetails:se,openRelayExtendSheet:Q,selectRelayExtendPreset:ce,submitRelayExtend:le,confirmActiveRelayScope:ue,sendRelayIntervene:de,pauseActiveRelay:fe,resumeActiveRelay:pe,resolveActiveRelayDispute:me,settleActiveRelay:he,approveRelayInlineCommand:ge}}export{i as createNativeRelayController};