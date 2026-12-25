import{_ as e,a as t,d as n,g as r,p as i,u as a,v as o,y as s}from"./index-BvFAAKTT.js";var c=!1;function l(){c||(c=!0,o({"合并中…":`Merging…`,已合并到主干:`Merged to Main`,"已通过 · 待收尾":`Approved · Ready to Settle`,起草范围中:`Drafting Scope`,待确认范围:`Scope Confirmation Needed`,自动接力中:`Auto Relay Active`,等待电脑上线:`Waiting for Host`,你正在手动接管:`Manual Takeover`,双机分歧待裁决:`Dispute Needs Ruling`,"缺权限或 .env":`Missing Auth or .env`,"超时/配额暂停":`Paused (Timeout / Quota)`,已暂停:`Paused`,已满轮待续:`Max Rounds Reached`,防空转已熔断:`Loop Guard Paused`,已合并归档:`Merged & Archived`,已完成:`Completed`,已放弃:`Discarded`,就绪:`Ready`,"达标进度（已过项自动锁定防改坏）":`Progress (Passed items auto-locked)`,"⏳ 等待验收机锁定第一项达标结果":`⏳ Waiting for verifier to lock first passed check`,"▶ 继续自动接力":`▶ Resume Auto Relay`,"＋ 追加轮数（+2/+5/+10）":`+ Extend Rounds (+2/+5/+10)`,"切纯代码+单测验收":`Switch to Code + Unit Tests Only`,"＋ 续轮":`+ Extend`,放弃分支:`Discard Branch`,"＋ 还有想改的（续轮）":`+ Request More Changes (Extend)`,"🧹 归档并清理临时副本":`🧹 Archive & Clean Up`,"✓ 收起归档（可在顶部「🔁 闭环」随时回看）":`✓ Archive (Reopen anytime from 🔁 Relays)`,"🔵 看合并进度 ›":`🔵 View Merge Progress ›`,"✅ 最终达标项":`✅ Final Passed Checks`,"看原文 ›":`Transcript ›`,收起:`Collapse`,展开:`Expand`,详情:`Details`,"🧠 黑板大管家":`🧠 Blackboard Manager`,"🎙 语音问":`🎙 Ask by Voice`,"💡 管家建议":`💡 Manager Advice`,"🔍 卡在哪了？":`🔍 What’s Stuck?`,"✨ 目前成果？":`✨ Progress So Far?`,"🛡 护栏干了啥？":`🛡 Guard Actions?`,问管家:`Ask`,"查询中…":`Checking…`,"⚡ 黑匣子直答":`⚡ Black-Box Direct`,"🧠 云端大脑总结":`🧠 Cloud Summary`,"📋 复制完整黑匣子诊断单":`📋 Copy Black-Box Report`,"展开排查 ▾":`Inspect ▾`,"收起 ▴":`Collapse ▴`,管家拍板:`Manager`,取消任务:`Cancel Task`,"⏸ 暂停":`⏸ Pause`,"⏳ 处理中…":`⏳ Working…`,待确认操作:`Approval Needed`,选择题待选:`AI Question`,分歧待裁决:`Dispute Ruling`,验完待拍板:`Ready to Settle`,满轮待续:`Max Rounds`,熔断待定夺:`Loop Guard`,暂停待处理:`Paused`,"＋ 自定义续轮（+2/+5/+10）":`+ Custom Rounds (+2/+5/+10)`,"🔄 重试本轮":`🔄 Retry Turn`,"进总览 & 看录屏 ›":`Overview & Video ›`,"🔁 双机闭环中":`🔁 Active Relays`}),s([[/^📜 接力轨迹（共 (\d+) 条）$/,`📜 Relay Timeline ($1 turns)`],[/^🔍 运转黑匣子日志（(\d+) 条）$/,`🔍 Black-Box Diagnostics ($1 events)`],[/^🟡 管家待拍板 · 待确认操作$/,`🟡 Needs Decision · Approval Needed`],[/^🟡 管家待拍板 · 选择题待选$/,`🟡 Needs Decision · AI Question`],[/^🟡 管家待拍板 · 分歧待裁决$/,`🟡 Needs Decision · Dispute Ruling`],[/^🟡 管家待拍板 · 待确认范围$/,`🟡 Needs Decision · Confirm Scope`],[/^🟡 管家待拍板 · 验完待拍板$/,`🟡 Needs Decision · Ready to Settle`],[/^🟡 管家待拍板 · 满轮待续$/,`🟡 Needs Decision · Max Rounds`],[/^🟡 管家待拍板 · 熔断待定夺$/,`🟡 Needs Decision · Loop Guard`],[/^🟡 管家待拍板 · 暂停待处理$/,`🟡 Needs Decision · Paused`],[/^🟡 管家待拍板 · (.+)$/,`🟡 Needs Decision · $1`],[/^🛡 后台静默护栏已触发 (\d+) 次（不白烧轮次）$/,`🛡 Silent Guards Triggered $1x (No Rounds Wasted)`],[/^(\d+) \/ (\d+) 轮$/,`Round $1 / $2`],[/^🎬 第 (\d+) 轮操作录屏$/,`🎬 Round $1 Operation Recording`],[/^核对码 (.+)$/,`Code $1`],[/^上限 (\d+) → (.+)$/,`Cap $1 → $2`],[/^🚀 追加 (.+) 轮并继续跑$/,`🚀 Add $1 Rounds & Resume`]]))}function u(e=``,t=null){if(e===`APPROVED`)return t?.mergeState===`merging`?{text:`合并中…`,tone:`teal`}:t?.mergeState===`merged`||t?.mergedToMain?{text:`已合并到主干`,tone:`green`}:{text:`已通过 · 待收尾`,tone:`green`};switch(e){case`SCOPING`:return{text:`起草范围中`,tone:`teal`};case`WAITING_SCOPE_CONFIRM`:return{text:`待确认范围`,tone:`amber`};case`ACTIVE`:return{text:`自动接力中`,tone:`teal`};case`WAITING_HOST_ONLINE`:return{text:`等待电脑上线`,tone:`amber`};case`PAUSED_USER_TAKEOVER`:return{text:`你正在手动接管`,tone:`amber`};case`PAUSED_DISPUTE`:return{text:`双机分歧待裁决`,tone:`amber`};case`PAUSED_AUTH_OR_ENV`:return{text:`缺权限或 .env`,tone:`amber`};case`PAUSED_TIMEOUT_OR_QUOTA`:return{text:`超时/配额暂停`,tone:`amber`};case`PAUSED_MANUAL`:return{text:`已暂停`,tone:`amber`};case`PAUSED_MAX_ROUNDS`:return{text:`已满轮待续`,tone:`amber`};case`ESCALATED_TO_HUMAN`:return{text:`防空转已熔断`,tone:`amber`};case`SETTLED`:return{text:t?.mergedToMain?`已合并归档`:`已完成`,tone:`green`};case`CANCELLED`:return{text:`已放弃`,tone:`gray`};default:return{text:e||`就绪`,tone:`teal`}}}function d(o={}){let{getHubState:s=()=>({hosts:[],relays:[]}),apiFetch:c=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:d=async()=>({ok:!0}),openSheet:f=()=>{},closeSheet:p=()=>{},openChat:m=()=>{},closeMobileChat:h=()=>{},rawCloseChat:g=null,isDesktopSplitLayout:_=()=>!1,trackOverlay:v=null,dismissOverlay:y=null,clearOverlaysForNavigation:b=null,mountSmartVideoElement:ee=null,onVideoContainerClosed:x=null,openImageLightbox:te=null,openFullscreenHtmlOverlay:S=null,onStageMounted:C=null,showToast:w=()=>{},dispatchHostCommand:ne=async()=>({ok:!1}),renderAll:re=()=>{},documentRef:T=typeof document<`u`?document:null}=o,E=!1,D=!1,O=``,k=10,A=`auto`,j=!0,M=null,ie=null,N=``,P=!1,F=``,I=null,L=``,R=``,z=10,ae=!1,B=!1,oe=!1,se=!1,V=null,H=!1,ce=``,U=``,W=``,G=``,K=``,le=``,ue=!1,de=0,q=``,fe=``,J=[],Y=!1;function pe(){return e()===`en`?`en`:`zh`}function X(){if(!T)return;let e=T.querySelector(`.app-shell`)||T.body;if(e){if(!T.getElementById(`relayFullscreen`)){let t=T.createElement(`section`);if(t.className=`nr-stage`,t.id=`relayFullscreen`,t.setAttribute(`aria-hidden`,`true`),t.innerHTML=`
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
      `,e.appendChild(t),typeof C==`function`)try{C(t)}catch{}}if(!T.getElementById(`relayExtendSheet`)){let t=T.createElement(`div`);t.className=`sheet-backdrop`,t.id=`relayExtendSheet`,t.onclick=e=>{e.target===t&&p(`relayExtendSheet`)},t.innerHTML=`
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:8px;">
            <span>🔁 追加轮数继续闭环</span>
            <button type="button" style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;" onclick="window.closeSheet && window.closeSheet('relayExtendSheet')">✕</button>
          </div>
          <div id="relayExtendBody"></div>
        </div>
      `,e.appendChild(t)}}}X();function me(){return E}function he(){E=!1,D=!1,O=``,k=10,A=`auto`,M=null,Q()}function ge(e,t={}){E=!!e,E?Se(t):D=!1,Q(t)}function _e(){D=!D,Q()}function ve(e){O=String(e||``).trim(),Q()}function ye(e){k=Math.max(2,Math.min(30,Number.parseInt(String(e||10),10)||10)),Q()}function be(e){A=e===`scoping`||e===`direct`?e:`auto`,Q()}function xe(){j=!j,Q()}async function Z(e,t={}){let n=await c(e,{...t,headers:{...t.body?{"Content-Type":`application/json`}:{},...t.headers||{}}});return n&&typeof n.json==`function`?await n.json().catch(()=>({ok:!1,error:`HTTP ${n.status}`})):n||{ok:!1}}async function Se({builderHostId:e=``,cwd:t=``,project:n=``,harness:r=`antigravity-ide`}={}){let i=`${e}|${t}|${n}|${r}`;if(P&&i===N)return;let a=i!==N;N=i,a&&(ie=null),P=!0,a&&Q();try{let a=await Z(`/api/relay/pair-plan?${new URLSearchParams({builderHostId:String(e||``),cwd:String(t||``),project:String(n||``),harness:String(r||`antigravity-ide`)}).toString()}`);a?.ok&&N===i&&(ie=a)}catch{}finally{N===i&&(P=!1,Q())}}function Q(e={}){let r=T?.getElementById(`newTaskModeSingleBtn`),i=T?.getElementById(`newTaskModeRelayBtn`),o=T?.getElementById(`newTaskHostLabel`),c=T?.getElementById(`newTaskRelaySmartSlot`),l=T?.getElementById(`newTaskSubmitBtn`),u=T?.getElementById(`newTaskInput`);if(r&&r.classList.toggle(`active`,!E),i&&(i.classList.toggle(`active`,E),i.classList.toggle(`is-relay`,E)),o&&(o.textContent=E?`💻 开发电脑`:`💻 执行电脑`),l&&(l.textContent=E?`🚀 一键自动建双机对话并开跑`:`🚀 立即在电脑上启动任务`,l.style.background=E?`#0d7a71`:``),u&&E&&!u.value?u.placeholder=`用大白话写清楚你想改什么、不用改什么（系统自动在两台电脑开全新对话，不碰老对话）...`:u&&!E&&(u.placeholder=`输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入...`),!c)return;if(!E){c.style.display=`none`,c.innerHTML=``;return}c.style.display=`block`;let d=ie,f=d?.hosts||[],p=t(Array.isArray(s()?.hosts)?s().hosts:f),m=O?f.find(e=>e.hostId===O):d?.recommendedVerifier,h=m?p[m.hostId]||m.hostName||`验收机`:`正在智能匹配验收机...`,g=m&&d?.builderHostId&&m.hostId===d.builderHostId,_=d?.gitCheck||null,v=!(!_?.checked||_.hasGitRemote||g);l&&E&&(v?(l.textContent=`⚠️ 请先换 Git 项目或改用本机双开`,l.style.background=`#d97706`):(l.textContent=g?`🚀 启动本机双开隔离闭环`:`🚀 一键自动建双机对话并开跑`,l.style.background=`#0d7a71`));let y=d?v?`项目「${d.project||`当前目录`}」${_?.isGitRepo?`还没有配置 Git 远程仓库`:`还没有初始化 Git 仓库`}，另一台电脑「${h}」无法自动拉取代码。请换一个已上传 Git 的项目，或点击下方明确切换为本机双开。`:g?`本机隔离双开（自动新建 2 个全新对话${_?.isGitRepo?` + 独立分支`:` · 纯本地目录`} · 最多 ${k} 轮）`:m?.hasMatchingProject?`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 已有同名项目 · 仅推独立分支 · 最多 ${k} 轮`:`自动在两台电脑各开 1 个全新对话（不碰老对话）· ${h} 缺代码将自动拉取到 ~/relay-workspaces 隔离目录 · 最多 ${k} 轮`:`正在自动扫描各台电脑在线状态与项目 Git 状态...`,b=D?`
      <div class="nr-pair-adjust">
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🎬 验收电脑（已自动跳过离线或未开引擎的电脑）</div>
          <div class="nr-adjust-chips">
            ${f.map(e=>{let t=(m?.hostId||``)===e.hostId,r=!e.online||!e.hasHarness,i=e.hostId===d?.builderHostId?`${e.hostName}（本机双开）`:e.hostName,o=r?` · ${e.disabledReason||`不可用`}`:e.hasMatchingProject?` · 已有代码`:` · 自动clone`;return`
                <button
                  type="button"
                  class="nr-chip ${t?`selected`:``} ${r?`disabled`:``}"
                  ${r?`disabled`:`onclick="selectRelayVerifierHost('${n(e.hostId)}')"`}
                >${a(i)}${a(o)}</button>
              `}).join(``)||`<span style="font-size:11.5px;color:#64748b;">暂无其他在线电脑，将本机双开</span>`}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🔁 最大轮数（满轮硬锁死防烧额度，结束后可 +2/+5/+10 续轮）</div>
          <div class="nr-adjust-chips">
            ${[4,6,10,15].map(e=>`
              <button type="button" class="nr-chip ${k===e?`selected`:``}" onclick="selectRelayMaxRounds(${e})">${e} 轮${e===10?` · 推荐`:``}</button>
            `).join(``)}
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">📋 启动节奏</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${A===`auto`?`selected`:``}" onclick="selectRelayStartMode('auto')">智能判断（小修直跑 · 大改先定范围）</button>
            <button type="button" class="nr-chip ${A===`scoping`?`selected`:``}" onclick="selectRelayStartMode('scoping')">先确认范围再开跑</button>
            <button type="button" class="nr-chip ${A===`direct`?`selected`:``}" onclick="selectRelayStartMode('direct')">直接开跑第 1 轮</button>
          </div>
        </div>
        <div class="nr-adjust-row">
          <div class="nr-adjust-label">🛡 隔离区半夜免打扰</div>
          <div class="nr-adjust-chips">
            <button type="button" class="nr-chip ${j?`selected`:``}" onclick="toggleRelayAutoApproveSafe()">${j?`✓ 已开启：隔离区常规测试免弹窗（删库/推主干仍拦截）`:`已关闭：每步命令均弹手机审批`}</button>
          </div>
        </div>
      </div>
    `:``,ee=v&&d?.builderHostId?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
           <button type="button" class="nr-chip selected" style="background:#d97706;border-color:#d97706;" onclick="selectRelayVerifierHost('${n(d.builderHostId)}')">💻 改用本机双开（免 Git）</button>
           <button type="button" class="nr-chip" onclick="openNewTaskProjectPickerSheet()">📂 换一个已上传 Git 的项目</button>
         </div>`:``;c.innerHTML=`
      <div class="nr-pair-card ${v?`is-warn`:``}" data-nr-pair-card="1">
        <div class="nr-pair-top">
          <span class="nr-pair-title ${v?`is-warn`:``}">${v?`⚠️ 未检测到 Git 远程仓库，无法同步给 ${a(h)}`:`🤖 已自动配好验收机：${a(h)}`}</span>
          <button type="button" class="nr-pair-edit-btn" onclick="toggleNewTaskRelayAdjust()">${D?`收起 ▴`:`调整 ▾`}</button>
        </div>
        <div class="nr-pair-sub">${a(y)}</div>
        ${ee}
        ${b}
      </div>
    `}async function Ce({hostId:e,harness:t,cwd:n,project:r,model:i,goal:a}){let o=ie,s=O||o?.recommendedVerifier?.hostId||``,c=!!(s&&s===e);if(o?.gitCheck?.checked&&!o.gitCheck.hasGitRemote&&!c)return w(`⚠️ 该项目尚未关联 Git 远程仓库，请先换一个 Git 项目，或点「改用本机双开」`),{ok:!1,code:`GIT_REMOTE_REQUIRED`};w(c?`🚀 正在启动本机双开隔离闭环...`:`🚀 正在校验 Git 并新建双机对话...`);try{let o=await Z(`/api/relay/tasks`,{method:`POST`,body:JSON.stringify({goal:a,project:r,cwd:n,builderHostId:e,verifierHostId:O||``,harness:t,model:i,maxRounds:k,startMode:A,autoApproveSafeCommands:j,allowSameHostFallback:c,sourceChat:M})});return o?.ok?(he(),w(o.toast||`🔁 双机闭环已启动`),d(),o.relay?.id&&(F=o.relay.id,I=o.relay,$(),Ne(o.relay.id)),o):(w(`❌ 启动双机闭环失败：`+(o?.error||`请重试`)),o)}catch(e){return w(`❌ 启动失败：`+(e?.message||`网络异常`)),{ok:!1,error:e?.message||`网络异常`}}}function we(e,{setNewTaskDraftTarget:t,openNewTaskSheet:n}={}){if(!e)return;M={hostId:e.hostId,agentId:e.id},typeof t==`function`&&t(e.hostId,e.cwd||``),typeof n==`function`&&n(),ge(!0,{builderHostId:e.hostId,cwd:e.cwd||``,project:e.project||``,harness:e.harness||`antigravity-ide`});let r=T?.getElementById(`newTaskInput`);if(r&&!r.value.trim()){let t=e.title&&!/^new\s/i.test(e.title)?`基于当前「${e.title}」的讨论，完成优化修复并由验收机录屏验收通过。`:``;t&&(r.value=t)}w(`🔁 已带入项目上下文，将在外部新建 2 个干净对话（不碰当前老对话）`)}function Te(){return(Array.isArray(s()?.relays)?s().relays:[]).filter(e=>e&&e.isTopPinned)}function Ee(){return(Array.isArray(s()?.relays)?s().relays:[]).filter(e=>e&&!e.isTopPinned)}function De(e=``,t=``){if(!t)return null;let n=Array.isArray(s()?.hosts)?s().hosts:[],r=n.find(t=>t&&t.hostId===e)||null,i=r?[r]:n;for(let e of i){let n=(Array.isArray(e?.bridgeState?.tasks)?e.bridgeState.tasks:[]).find(e=>e&&String(e.id)===String(t));if(n)return n}return null}function Oe(e,t=``){if(!e)return t;let n=Array.isArray(e.transcript)?e.transcript:[],r=String(e.lastOutput||``).trim();if(!r||/^<<<(?:RELAY|AGENT_BOARD)_/i.test(r)){for(let e=n.length-1;e>=0;--e)if(n[e]?.role===`assistant`&&typeof n[e].text==`string`&&n[e].text.trim()){n[e].text.trim().length>r.length&&(r=n[e].text.trim());break}}if(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+/i.test(r)){let e=/"summary"\s*:\s*"((?:\\.|[^"\\])+)/i.exec(r);if(e&&e[1]){let t=e[1].replace(/\\"/g,`"`).replace(/\\n/g,` `).trim().slice(0,52);if(t)return`${/<<<(?:RELAY|AGENT_BOARD)_REVIEW/i.test(r)?`📋 已验收：`:`✅ 已交棒：`}${t}`}r=r.replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*?>>>/gi,``).replace(/<<<(?:RELAY|AGENT_BOARD)_[A-Z_]+[\s\S]*$/gi,``).trim()}let i=(r.split(/\r?\n/).map(e=>e.trim()).find(Boolean)||``).replace(/\s+/g,` `).slice(0,56);return i?e.status===`running`&&!/^[⚠️✅🔧●📋]/.test(i)?`● ${i}`:i:e.status===`running`?`● 正在执行中…`:e.status===`approval`?`⏳ 等待审批确认…`:t}function ke(){let e=Te();if(e.length===0)return``;let r=Array.isArray(s()?.hosts)?s().hosts:[],i=t(r),o=(e,t,n)=>i[e]||t||n,c=e.map(e=>{let t=u(e.status,e.cleanupStatus),r=e.status===`APPROVED`&&e.cleanupStatus?.mergeState===`merging`,i=e.status===`APPROVED`&&(e.cleanupStatus?.mergeState===`merged`||e.cleanupStatus?.mergedToMain),s=String(e.status||``).startsWith(`PAUSED_`)||e.status===`ESCALATED_TO_HUMAN`,c=t.tone===`amber`?`is-paused`:t.tone===`green`?`is-approved`:``,l=t.tone===`amber`?`amber`:t.tone===`green`?`green`:``,d=e.status===`ACTIVE`&&e.nextTurnRole===`builder`||r,f=e.status===`ACTIVE`&&e.nextTurnRole===`verifier`,p=De(e.builder?.hostId,e.builder?.sessionId),m=De(e.verifier?.hostId,e.verifier?.sessionId),h=r?`● 正在合并到 ${e.baseBranch||`main`}…`:i?`✅ 已合并到 ${e.baseBranch||`main`}${e.cleanupStatus?.mergedCommitSha?` (${e.cleanupStatus.mergedCommitSha})`:``}`:d?`● 正在独立分支改代码与自测…`:e.builder?.sessionId?e.currentRound>0?`已完成第 ${e.currentRound} 轮交棒`:`已就绪 · 独立开发会话`:`正在自动新建干净开发对话…`,g=f?`● 正在拉分支并执行验收…`:e.verifier?.sessionId?e.hasVideo?`已生成操作录屏 · 点击查看`:`已就绪 · 等待开发交棒`:e.verifier?.autoClonePlanned?`待第 1 轮交棒后自动 clone 并新建验收对话`:`待第 1 轮交棒后自动唤醒`,_=d&&p?.status!==`running`&&/分歧|裁决|dispute/i.test(String(p?.lastOutput||``)),v=p&&!_?Oe(p,h):h,y=m?Oe(m,g):g,b=o(e.builder?.hostId,e.builder?.hostName,`开发机`),ee=o(e.verifier?.hostId,e.verifier?.hostName,`验收机`),x=e.mode===`same_host`?` · 本机双开`:``,te=e.builder?.sessionId?`event.stopPropagation(); openRelaySubChatById('${n(e.id)}', 'builder')`:`event.stopPropagation(); openRelayStage('${n(e.id)}')`,S=e.verifier?.sessionId?`event.stopPropagation(); openRelaySubChatById('${n(e.id)}', 'verifier')`:`event.stopPropagation(); openRelayStage('${n(e.id)}')`,C=e.status===`PAUSED_TIMEOUT_OR_QUOTA`||e.status===`PAUSED_MANUAL`||e.status===`PAUSED_USER_TAKEOVER`,w=s&&e.pauseReason?`<div class="nr-group-pause-strip">
             <span class="nr-group-pause-txt">⚠️ ${a(e.pauseReason)}</span>
             ${C?`<button type="button" class="nr-group-retry-btn" onclick="event.stopPropagation(); resumeRelayById('${n(e.id)}')">🔄 重试本轮</button>`:``}
           </div>`:``;return`
        <div class="nr-group-card ${c}" data-relay-id="${a(e.id)}">
          <div class="nr-group-main" onclick="openRelayStage('${n(e.id)}')">
            <div class="nr-group-top">
              <span class="nr-group-title">🔁 ${a(e.title)}</span>
              <span class="nr-round-badge ${l}">${e.currentRound}/${e.maxRounds} 轮 · ${a(t.text)}</span>
            </div>
            <div class="nr-group-meta">
              <span>📁 ${a(e.project)}${a(x)}</span>
              <span>·</span>
              ${e.trafficLight===`yellow`&&e.yellowTag?`<span class="nr-group-yellow-pill">🟡 管家待拍板 · ${a(e.yellowTag)}</span>`:`<span class="nr-group-cta">${e.pendingApprovalCount>0?`⚠️ ${e.pendingApprovalCount} 条待审批`:`进总览 & 看录屏 ›`}</span>`}
            </div>
          </div>
          ${w}
          <div class="nr-group-sub ${d?`is-active-turn`:``}" onclick="${te}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">├</span>
              <span class="nr-role-tag">${a(b)} · 开发</span>
              <span class="nr-sub-summary">${a(v)}</span>
            </div>
            <span class="nr-chev">›</span>
          </div>
          <div class="nr-group-sub ${f?`is-active-turn`:``}" onclick="${S}">
            <div class="nr-group-sub-left">
              <span class="nr-tree">└</span>
              <span class="nr-role-tag verifier">${a(ee)} · 验收</span>
              <span class="nr-sub-summary">${a(y)}</span>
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
    `}function Ae(e={}){let r=Math.max(1,Number(e?.limit)||6),o=Ee().slice(0,r);if(o.length===0)return``;let c=Array.isArray(s()?.hosts)?s().hosts:[],l=t(c),u=(e,t)=>l[e]||t||``;return`
      <div class="nr-home-section" data-nr-home-settled="1" style="margin-top:6px;">
        <div class="session-group-header nr-home-sec-head">
          <span>📜 已收尾的双机闭环</span>
          <span class="session-group-count">${o.length}</span>
        </div>
        <div class="nr-home-cards-wrap">
        ${o.map(e=>{let t=e.status===`CANCELLED`,r=e.cleanupStatus?.mergedCommitSha?` · ${e.cleanupStatus.mergedCommitSha}`:``,o=e.cleanupStatus?.mergedToMain?`✓ 已合并${r} · ${e.currentRound}轮`:t?`已放弃 · ${e.currentRound}轮`:`✓ 已收尾 · ${e.currentRound}轮`;return`
            <div class="nr-settled-card ${t?`is-cancelled`:``}" data-relay-settled-id="${a(e.id)}" onclick="openRelayStage('${n(e.id)}')">
              <div class="nr-group-top">
                <span class="nr-group-title">🔁 ${a(e.title)}</span>
                <span class="nr-settled-badge ${t?`gray`:``}">${a(o)}</span>
              </div>
              <div class="nr-group-meta">
                <span>${a(u(e.builder?.hostId,e.builder?.hostName))} ⇄ ${a(u(e.verifier?.hostId,e.verifier?.hostName))}</span>
                <span>·</span>
                <span>📁 ${a(e.project)}</span>
                <span>·</span>
                <span>${a(i(e.settledAt||e.updatedAt))}</span>
              </div>
            </div>
          `}).join(``)}
        </div>
      </div>
    `}function je(e){let t=(s()?.relays||[]).find(t=>t&&t.id===e);return t?[t.status||``,t.currentRound||0,t.maxRounds||0,t.updatedAt||0,t.pendingApprovalCount||0,t.pauseCode||``,t.cleanupStatus?.mergeState||``,t.cleanupStatus?.mergedCommitSha||``].join(`|`):``}function Me(){F=``,q=``,fe=``,U=``,W=``,G=``,K=``,Y=!1;let e=T?.getElementById(`relayFullscreen`);e&&(typeof x==`function`&&x(e),e.classList.remove(`open`),e.setAttribute(`aria-hidden`,`true`));let t=T?.getElementById(`relayStageBody`);t&&(t.innerHTML=``)}async function Ne(e,{skipOverlayTrack:t=!1}={}){let n=String(e||``).trim();if(!n)return;F=n,L=``,q=``,fe=``,B=!1,V=null,H=!1,ce=``,U=``,W=n,G=``,K=``,Y=!1,Le();let r=T?.getElementById(`relayFullscreen`);if(r){if(typeof C==`function`)try{C(r)}catch{}r.classList.add(`open`),r.setAttribute(`aria-hidden`,`false`)}!t&&typeof v==`function`&&v(`relay-stage`,Me),$({force:!0}),await Fe({force:!0})}function Pe(){typeof y==`function`?y(`relay-stage`,Me):Me()}async function Fe({force:e=!1}={}){if(!F||ue&&!e)return;ue=!0;let t=F,n=pe();try{let e=await Z(`/api/relay/tasks/${encodeURIComponent(t)}?lang=${encodeURIComponent(n)}`);e?.ok&&e.relay&&F===t&&(I=e.relay,le=n,q=je(t),$())}catch{}finally{de=Date.now(),ue=!1}}function Ie(){if(!F)return;let e=je(F),t=Date.now();ue||e&&e===q&&t-de<4e3||!e&&t-de<4e3||Fe()}function Le(){let e=T?.getElementById(`chatReturnBanner`);if(!e)return;if(!L){e.dataset?.nrRelayBar===`1`&&(e.style.display=`none`,e.innerHTML=``,delete e.dataset.nrRelayBar);return}let t=(s()?.relays||[]).find(e=>e.id===L)||I,n=t?`${t.currentRound}/${t.maxRounds} 轮`:``;e.dataset.nrRelayBar=`1`,e.style.display=`block`,e.innerHTML=`
      <div class="nr-chat-return-bar">
        <span>🔁 正在查看双机闭环子对话${n?` · ${a(n)}`:``}</span>
        <button type="button" class="nr-chat-return-btn" onclick="returnToRelayOverview()">‹ 回到闭环总览</button>
      </div>
    `}async function Re(e,t){let n=(s()?.relays||[]).find(t=>t.id===e)||(I?.id===e?I:null),r=t===`verifier`?n?.verifier?.sessionId:n?.builder?.sessionId;if(!r)try{let n=await Z(`/api/relay/tasks/${encodeURIComponent(e)}`);n?.ok&&n.relay&&(I=n.relay,r=t===`verifier`?n.relay.verifier?.sessionId:n.relay.builder?.sessionId)}catch{}r?(L=e,typeof b==`function`&&typeof g==`function`&&!_()?b(()=>{Me(),m(r,{skipOverlayTrack:!0}),Le()},`chat`,g):(Pe(),m(r),Le())):w(t===`verifier`?`验收对话将在第 1 轮开发交棒后自动创建`:`开发对话正在创建中，请稍候 2 秒`)}function ze(e){F&&Re(F,e)}function Be(){let e=L;L=``,Le(),e&&typeof b==`function`&&typeof g==`function`?b(()=>{g(),Ne(e,{skipOverlayTrack:!0})},`relay-stage`,Me):(h(),e&&Ne(e))}function Ve(){ae=!ae,$({force:!0})}function He(){B=!B,$({force:!0})}function Ue(){oe=!oe,oe||(se=!1),$({force:!0})}function We(){se=!se,$({force:!0})}async function Ge(e=``){if(!F||H)return;let t=pe()===`en`,n=T?.getElementById(`relaySecretaryInput`),r=String(e||n?.value||U||``).trim();if(!r)w(t?`Enter a question for the Manager or tap a quick chip above`:`请先输入想问管家的问题，或点上方快捷问题`);else{e||(U=``,n&&(n.value=``)),H=!0,$({force:!0});try{let e=await Z(`/api/relay/secretary/ask`,{method:`POST`,body:JSON.stringify({relayId:F,question:r,lang:t?`en`:`zh`})});e?.ok&&e.answer?V={question:r,answer:e.answer,mode:e.mode||`deterministic`,at:Date.now()}:w((t?`❌ Manager could not answer: `:`❌ 管家暂时没听清：`)+(e?.error||(t?`Please retry`:`请重试`)))}catch(e){w((t?`❌ Ask failed: `:`❌ 提问失败：`)+(e?.message||(t?`Network error`:`网络异常`)))}finally{H=!1,$({force:!0})}}}async function Ke(e=0){if(!F||G)return;let t=pe()===`en`,n=I?.secretary||null,r=(Array.isArray(n?.decision?.options)?n.decision.options:[])[Number(e)]||null;if(r){if(r.action===`open_subchat`)ze(r.payload?.role||`builder`);else if(r.requiresConfirm&&ce!==r.id)ce=r.id,w(t?`⚠️ High-impact action: tap once more to confirm`:`⚠️ 关键操作：请再点一次确认执行`),$({force:!0});else{ce=``,G=`sec:${r.id||r.action}`,$({force:!0});try{let e=await Z(`/api/relay/secretary/decide`,{method:`POST`,body:JSON.stringify({relayId:F,action:r.action,...r.payload||{},...r.action===`merge`?{confirmMerge:!0}:{},lang:t?`en`:`zh`,source:`secretary_ui`})});e?.ok?(V=null,e.relay&&(I=e.relay),w(e.toast||(t?`✅ Manager applied your decision`:`✅ 管家已按你的决定执行`)),await Fe({force:!0}),await d(),re()):w(`❌ `+(e?.error||(t?`Manager action failed`:`管家执行失败`)))}catch(e){w((t?`❌ Action failed: `:`❌ 执行失败：`)+(e?.message||(t?`Network error`:`网络异常`)))}finally{G=``,$({force:!0})}}}}function qe(){Pe(),typeof window<`u`&&(typeof window.openWalkMode==`function`?window.openWalkMode():typeof window.switchTab==`function`&&window.switchTab(`ai`))}function Je(e=0){let t=Math.max(0,Math.round(Number(e)||0));if(t<1e3)return`<1秒`;let n=Math.round(t/1e3),r=Math.floor(n/3600),i=Math.floor(n%3600/60),a=n%60;return r>0?i>0?`${r}小时${i}分`:`${r}小时`:i>0?a>0?`${i}分${a}秒`:`${i}分`:`${a}秒`}async function Ye(){let e=String(I?.diagnostics?.exportText||``).trim();if(!e)w(`暂无可复制的诊断日志`);else{try{if(typeof navigator<`u`&&navigator.clipboard?.writeText){await navigator.clipboard.writeText(e),w(`📋 已复制黑匣子诊断报告`);return}}catch{}try{if(T){let t=T.createElement(`textarea`);t.value=e,t.style.position=`fixed`,t.style.opacity=`0`,T.body.appendChild(t),t.select(),T.execCommand(`copy`),t.remove(),w(`📋 已复制黑匣子诊断报告`)}}catch{w(`复制失败，请手动展开查看`)}}}function Xe(e=0){if(!Array.isArray(J)||J.length===0)return;let t=Math.max(0,Math.min(J.length-1,Number(e)||0));typeof te==`function`?te({items:J.map(e=>({src:e.thumbUrl||e.fullUrl,origSrc:e.fullUrl||e.thumbUrl,title:e.label||e.name||`实测截图`,downloadUrl:e.fullUrl||e.thumbUrl})),index:t}):J[t]?.fullUrl&&typeof window<`u`&&window.open(J[t].fullUrl,`_blank`,`noopener`)}async function Ze(){let e=I?.deliveryReport?.previewHtml;if(!e||!e.hostId||!e.relPath){w(`当前项目暂无可直接预览的网页入口`);return}if(typeof S!=`function`){w(`当前环境不支持网页沙箱预览`);return}w(`🔍 正在加载手机在线试玩页面…`);let t=[{hostId:e.hostId,cwd:e.cwd||``,agentId:e.agentId||``},...e.fallbackHostId&&e.fallbackCwd?[{hostId:e.fallbackHostId,cwd:e.fallbackCwd,agentId:e.fallbackAgentId||``}]:[]],n=e=>/<script\b[^>]*\bsrc\s*=\s*["'][^"']+\.(?:tsx|ts|jsx)(?:[?#][^"']*)?["']/i.test(String(e||``)),r=e=>{let t=String(e||``).replace(/\\/g,`/`).trim(),n=[t];if(!/(?:^|\/)(?:dist|build|public)\//i.test(t)){let e=t.lastIndexOf(`/`),r=e>0?t.slice(0,e):``;for(let e of[`dist/index.html`,`build/index.html`,`public/index.html`]){let t=r?`${r}/${e}`:e;n.includes(t)||n.push(t),r&&!n.includes(e)&&n.push(e)}}return n},i=async(e,t)=>{let n=new URLSearchParams({path:t,...e.cwd?{cwd:e.cwd}:{},...e.agentId?{agentId:e.agentId}:{}}).toString(),r=await c(`/api/hosts/${encodeURIComponent(e.hostId)}/fs/stream?${n}`);if(!r.ok)return{ok:!1,error:(await r.json().catch(()=>({})))?.error||`HTTP ${r.status}`};let i=await r.text(),a=r.headers?.get?.(`x-dsh-resolved-path`)||``,o=t;if(a)try{o=decodeURIComponent(a)}catch{o=a}let s=r.headers?.get?.(`x-dsh-sandbox-mt`)||``;return{ok:!0,rawHtml:i,resolvedRelPath:o,sandboxMt:s}},a=``,o=!1,s=r(e.relPath);for(let r of s)for(let s of t)try{let t=await i(s,r);if(!t.ok){a=t.error;continue}if(n(t.rawHtml)){o=!0;continue}S({title:e.title||t.resolvedRelPath,rawHtml:t.rawHtml,hostId:s.hostId,relPath:t.resolvedRelPath,cwd:s.cwd,agentId:s.agentId,sandboxMediaTicket:t.sandboxMt});return}catch(e){a=e?.message||String(e)}w(o?`⚠️ 这是未编译的源码入口（含 .tsx/.ts），需先构建 dist/index.html 后才能在手机直接试玩`:`❌ 无法打开试玩页面：`+(a||`文件不存在或宿主机离线`))}function Qe(e,t){if(!e||!e.videoHlsUrl&&!e.videoStreamUrl)return``;let n=e.telemetry||{},r=n.overflowX===void 0?`手机实操录屏`:Number(n.overflowX)===0?`390px 零溢出`:`溢出 ${n.overflowX}`,i=e.videoStreamUrl||e.videoTranscodeUrl||``,o=e.videoTranscodeUrl||e.videoHlsUrl||i,s=e.videoStreamUrl||o,c=!!e.videoStreamUrl;return`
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
    `}function $e(e){if(!e||typeof e.querySelectorAll!=`function`)return;let t=Array.from(e.querySelectorAll(`img[data-shot-src]`));if(t.length===0)return;let n=0,r=e=>new Promise(t=>{let n=e.dataset?.shotSrc||``;if(!n||!e.isConnected){t();return}let r=0,i=()=>{if(!e.isConnected){t();return}r+=1;let a=r===1?n:`${n}${n.includes(`?`)?`&`:`?`}_rt=${r}_${Date.now()}`;e.classList.add(`is-loading`),e.classList.remove(`is-failed`);let o=()=>{e.onload=null,e.onerror=null,t()};e.onload=()=>{e.classList.remove(`is-loading`,`is-failed`),o()},e.onerror=()=>{r<3&&e.isConnected?setTimeout(i,650*r):(e.classList.remove(`is-loading`),e.classList.add(`is-failed`),o())},e.src=a};i()}),i=async()=>{for(;n<t.length;){let e=n;n+=1,await r(t[e])}},a=Math.min(2,t.length);for(let e=0;e<a;e+=1)i()}function et(e=[]){return!Array.isArray(e)||e.length===0?``:`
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
    `}function $({force:t=!1}={}){let o=I&&I.id===F?I:(s()?.relays||[]).find(e=>e.id===F)||null,c=T?.getElementById(`relayStageTitle`),d=T?.getElementById(`relayStageSub`),f=T?.getElementById(`relayStageNavActions`),p=T?.getElementById(`relayStageBody`);if(!p)return;if(!o){c&&(c.textContent=`双机自动闭环`),d&&(d.textContent=`正在加载详情...`),p.innerHTML=`<div class="nr-card">正在同步双机闭环进度...</div>`,fe=``;return}let m=pe(),h=m===`en`;F&&le&&le!==m&&!ue&&Fe({force:!0});let g=u(o.status,o.cleanupStatus);c&&(c.textContent=o.title),d&&(d.textContent=h?`🌿 ${o.gitBranch} · Round ${o.currentRound}/${o.maxRounds} · ${g.text}`:`🌿 ${o.gitBranch} · 第 ${o.currentRound}/${o.maxRounds} 轮 · ${g.text}`),f&&(f.innerHTML=o.status===`ACTIVE`||o.status===`SCOPING`?`<button type="button" class="icon-pill-btn" ${G?`disabled`:``} onclick="pauseActiveRelay()">${G===`pause`?h?`⏳ Pausing…`:`⏳ 暂停中…`:h?`⏸ Pause`:`⏸ 暂停`}</button>`:`<span class="nr-round-badge ${g.tone===`amber`?`amber`:g.tone===`green`?`green`:``}">${a(g.text)}</span>`);let _=Array.isArray(o.lockedPasses)?o.lockedPasses:[],v=Array.isArray(o.contract?.acceptanceCriteria)?o.contract.acceptanceCriteria:[],y=Array.isArray(o.silentGuards)?o.silentGuards:[],b=Array.isArray(o.turns)?o.turns:[],te=b[b.length-1]||null,S=o.deliveryReport||null,C=Array.isArray(S?.screenshots)?S.screenshots:[],w=S?.latestVideo||[...b].reverse().find(e=>e.videoHlsUrl||e.videoStreamUrl||e.videoPath)||null,ne=Array.isArray(o.liveApprovals)?o.liveApprovals:[],re=Math.min(100,Math.round(o.currentRound/Math.max(1,o.maxRounds)*100)),E=[m,o.id,o.status,o.currentRound,o.maxRounds,o.updatedAt||0,o.pauseCode||``,b.length,ne.length,+!!ae,+!!B,+!!oe,+!!se,+!!H,V?.at||0,ce||``,G||``,K||``,o.diagnostics?.summary?.totalEvents||0,w?.videoPath||``,C.length,+!!o.cleanupStatus?.mergedToMain,o.cleanupStatus?.mergeState||``,o.cleanupStatus?.mergedCommitSha||``].join(`|`);if(!t&&E===fe)return;let D=p.querySelector?.(`#relaySecretaryInput`)||null,O=!!(D&&D.dataset?.relayId===o.id),k=!!(O&&T?.activeElement===D),A=k?D.selectionStart:null,j=k?D.selectionEnd:null;if(O&&typeof D.value==`string`?(U=D.value,W=o.id):W!==o.id&&(U=``,W=o.id),!t&&k){if(o.secretary){let e=p.querySelector?.(`.nr-sec-headline`);e&&o.secretary.headline&&(e.textContent=o.secretary.headline);let t=p.querySelector?.(`.nr-sec-pill`);t&&o.secretary.badgeLabel&&(t.textContent=o.secretary.badgeLabel)}if(!Y){Y=!0;let e=o.id;D.addEventListener(`blur`,()=>{Y&&(Y=!1,F===e&&$({force:!0}))},{once:!0})}return}let M=p.querySelector?.(`video.nr-smart-video`)||null,ie=!!(M&&M.dataset?.videoPath&&M.dataset.videoPath===(w?.videoPath||``)),N=ie&&!M.error&&(!M.paused||M.readyState>0||M.networkState===2)&&M.closest?.(`.nr-video-wrap`)||null;if(!t&&M&&!M.paused&&!M.ended&&ie){if(!Y){Y=!0;let e=()=>{Y&&(Y=!1,$({force:!0}))};M.addEventListener(`pause`,e,{once:!0}),M.addEventListener(`ended`,e,{once:!0})}return}fe=E,J=C,Y=!1,N&&typeof N.remove==`function`?N.remove():M&&typeof x==`function`&&x(p);let P=[],L=o.secretary||null,R=!!G;if(L){let e=L.trafficLight===`yellow`,t=L.decision||null,r=Array.isArray(t?.options)?t.options:[],i=h?`What is stuck? Check the black-box diagnostics`:`现在卡在哪了？帮我查黑匣子`,s=h?`Summarize progress so far and fixed issues`:`帮我总结目前成果和修了哪些坑`,c=h?`What did the Blackboard guards do?`:`黑板护栏刚才都帮我干了啥？`;P.push(`
        <div class="nr-card nr-sec-card ${e?`is-yellow`:`is-green`}" data-nr-secretary-card="1">
          <div class="nr-sec-head">
            <div class="nr-sec-head-left">
              <span class="nr-sec-title">${h?`🧠 Blackboard Manager`:`🧠 黑板大管家`}</span>
              <span class="nr-sec-pill ${e?`is-yellow`:`is-green`}">${a(L.badgeLabel||(e?h?`🟡 Needs Decision`:`🟡 待拍板`:h?`🟢 Auto-Cruising`:`🟢 自动巡航中`))}</span>
            </div>
            <button type="button" class="nr-sec-voice-btn" onclick="openRelayVoiceSecretary()">${h?`🎙 Ask by Voice`:`🎙 语音问`}</button>
          </div>
          <div class="nr-sec-headline">${a(L.headline||``)}</div>
          ${t?`
            <div class="nr-sec-advice">
              ${(t.kind===`dispute`||t.kind===`live_approval`)&&t.whyPlain?`
                <div class="nr-sec-claims">${a(t.whyPlain).replace(/\n/g,`<br>`)}</div>
              `:``}
              <div class="nr-sec-advice-title">${h?`💡 Manager Advice`:`💡 管家建议`}</div>
              <div class="nr-sec-advice-body">${a(t.recommendation||t.whyPlain||``)}</div>
              ${r.length>0?`
                <div class="nr-btn-row nr-sec-dec-row">
                  ${r.map((e,n)=>{let i=e.requiresConfirm&&ce===e.id,o=G===`sec:${e.id||e.action}`,s=t.isQuestion||r.length>=3&&n===0,c=e.tone===`danger`?`danger`:e.tone===`primary`?`primary`:e.tone===`amber`?`amber`:e.tone===`teal`?`teal`:``,l=e.confirmLabel||(h?`⚠️ Tap again to confirm: ${e.label}`:`⚠️ 再点一次确认：${e.label}`),u=o?h?`⏳ Working…`:`⏳ 处理中…`:i?l:e.label;return`<button type="button" class="nr-btn nr-sec-dec-btn ${s||i?`is-full`:``} ${i?`amber`:c}" data-sec-opt="${a(e.id||String(n))}" ${R?`disabled`:``} onclick="runRelaySecretaryDecision(${n})">${a(u)}</button>`}).join(``)}
                </div>
              `:``}
            </div>
          `:``}
          <div class="nr-sec-chips">
            <button type="button" class="nr-sec-chip" ${H?`disabled`:``} onclick="askRelaySecretary('${n(i)}')">${h?`🔍 What’s Stuck?`:`🔍 卡在哪了？`}</button>
            <button type="button" class="nr-sec-chip" ${H?`disabled`:``} onclick="askRelaySecretary('${n(s)}')">${h?`✨ Progress So Far?`:`✨ 目前成果？`}</button>
            <button type="button" class="nr-sec-chip" ${H?`disabled`:``} onclick="askRelaySecretary('${n(c)}')">${h?`🛡 Guard Actions?`:`🛡 护栏干了啥？`}</button>
          </div>
          <div class="nr-sec-ask-row">
            <input id="relaySecretaryInput" data-relay-id="${a(o.id)}" class="nr-sec-input" type="text" value="${a(U)}" placeholder="${h?`Ask progress, blockers, or black-box (read-only)`:`问进度、分歧或黑匣子（只答不改代码）`}" onkeydown="if(event.key==='Enter'){event.preventDefault();askRelaySecretary();}" />
            <button type="button" class="nr-sec-send-btn" ${H?`disabled`:``} onclick="askRelaySecretary()">${H?h?`Checking…`:`查询中…`:h?`Ask`:`问管家`}</button>
          </div>
          ${V?`
            <div class="nr-sec-answer" data-nr-secretary-answer="1">
              <div class="nr-sec-answer-q">
                <span>${h?`You asked: `:`你问：`}${a(V.question)}</span>
                <span class="nr-sec-mode-tag">${V.mode===`cloud_grounded`?h?`🧠 Cloud Summary`:`🧠 云端大脑总结`:h?`⚡ Black-Box Direct`:`⚡ 黑匣子直答`}</span>
              </div>
              <div class="nr-sec-answer-body">${a(V.answer)}</div>
            </div>
          `:``}
        </div>
      `)}if(ne.length>0&&L?.decision?.kind!==`live_approval`){let e=ne[0],t=e.role===`verifier`?`验收机`:`开发机`;P.push(`
        <div class="nr-card warning">
          <div style="font-size:13px;font-weight:800;color:#92400e;">⚡ ${t}等待你授权一条操作</div>
          <div style="font-size:12px;color:#78350f;line-height:1.45;">${a(e.command||e.summary||e.promptTitle||`待确认操作`)}</div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn teal" ${R?`disabled`:``} onclick="approveRelayInlineCommand('${n(e.hostId)}','${n(e.code||``)}','${n(e.agentId||``)}',true)">✓ 允许继续</button>
            <button type="button" class="nr-btn danger" ${R?`disabled`:``} onclick="approveRelayInlineCommand('${n(e.hostId)}','${n(e.code||``)}','${n(e.agentId||``)}',false)">✕ 拒绝</button>
          </div>
        </div>
      `)}if(o.status===`WAITING_SCOPE_CONFIRM`){let e=L?.decision?.kind===`scope_confirm`;P.push(`
        <div class="nr-card success" data-nr-scope-card="1">
          <div style="font-size:14px;font-weight:800;color:#065f46;">📋 ${e?h?`Scope & Non-Goals Checklist`:`本次改造范围清单（核对后在上方点开跑）`:`请确认本次改造范围（确认后开跑第 1 轮）`}</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;">
            <strong>✅ 验收标准：</strong><br>
            ${v.map(e=>`• ${a(e)}`).join(`<br>`)||`• 按目标完成并自测通过`}
          </div>
          <div style="font-size:12px;color:#991b1b;line-height:1.5;">
            <strong>🚫 明确不做：</strong><br>
            ${(o.contract?.nonGoals||[]).map(e=>`• ${a(e)}`).join(`<br>`)||`• 严禁改动 main 主干`}
          </div>
          <div class="nr-btn-row">
            ${e?``:`<button type="button" class="nr-btn primary" ${R?`disabled`:``} onclick="confirmActiveRelayScope()">${G===`confirm_scope`?`⏳ 处理中…`:`✅ 确认范围，自动开跑第 1 轮`}</button>`}
            <button type="button" class="nr-btn danger" ${R?`disabled`:``} onclick="settleActiveRelay('discard')">${G===`settle:discard`?`⏳ 处理中…`:`取消任务`}</button>
          </div>
        </div>
      `)}o.status===`PAUSED_DISPUTE`&&o.dispute&&L?.decision?.kind!==`dispute`&&P.push(`
        <div class="nr-card dispute">
          <div style="font-size:14px;font-weight:800;color:#1e40af;">⚖️ 开发机与验收机有分歧，请你 1 秒拍板</div>
          <div style="font-size:12px;color:#0f172a;line-height:1.5;background:#fff;padding:8px 10px;border-radius:10px;">
            <div><strong>🔵 ${a(o.builder?.hostName||`开发机`)} 说：</strong>${a(o.dispute.builderClaim)}</div>
            <div style="margin-top:6px;"><strong>🟣 ${a(o.verifier?.hostName||`验收机`)} 说：</strong>${a(o.dispute.verifierClaim)}</div>
          </div>
          <div class="nr-btn-row">
            <button type="button" class="nr-btn primary" ${R?`disabled`:``} onclick="resolveActiveRelayDispute('builder')">${G===`resolve_dispute`?`⏳ 处理中…`:`听开发机（记入不做）`}</button>
            <button type="button" class="nr-btn teal" ${R?`disabled`:``} onclick="resolveActiveRelayDispute('verifier')">${G===`resolve_dispute`?`⏳ 处理中…`:`听验收机（补修此项）`}</button>
          </div>
        </div>
      `);let z=o.status===`APPROVED`||o.status===`SETTLED`,de=T?.getElementById(`relayInterveneInput`);if(de&&(de.placeholder=h?z?`💬 Want any tweaks after testing? Send a note to schedule follow-up changes...`:`Send a priority steering note to both agents...`:z?`💬 试玩后还有哪里想微调？直接说一句，自动安排修改…`:`随时插话纠偏（最高优先级发给两台电脑）...`),z){let e=Math.max(0,o.maxRounds-o.currentRound),t=Array.isArray(S?.fixedPlain)?S.fixedPlain:[],n=Array.isArray(S?.fixedIssues)?S.fixedIssues:[],r=t.length>0?t.length:n.length,s=Array.isArray(S?.highlights)?S.highlights:[],c=Array.isArray(S?.howToUse)?S.howToUse:[],l=Array.isArray(S?.changedFiles)?S.changedFiles:[],u=Array.isArray(S?.passedItems)&&S.passedItems.length>0?S.passedItems:_.map(e=>e.title),d=S?.completedAt?`完成于 ${i(S.completedAt)}`:``;P.push(`
        <div class="nr-card success">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-size:15px;font-weight:900;color:#10b981;">
              📋 终验交付报告 · ${o.status===`SETTLED`?`已归档`:`全部达标${e>0?`（省 ${e} 轮）`:``}`}
            </div>
            ${d?`<span style="font-size:11px;color:var(--muted,#64748b);white-space:nowrap;">${a(d)}</span>`:``}
          </div>

          <div class="nr-report-metrics">
            <div class="nr-metric-box">
              <strong>${o.currentRound}/${o.maxRounds} 轮</strong>
              <span>闭环轮次</span>
            </div>
            <div class="nr-metric-box">
              <strong>${r} 个</strong>
              <span>排掉的真坑</span>
            </div>
            <div class="nr-metric-box">
              <strong>${l.length} 个</strong>
              <span>改动文件</span>
            </div>
          </div>

          <div style="font-size:12.5px;color:var(--text,#0f172a);line-height:1.58;background:var(--subtle,#f8fafc);border:1px solid var(--border,#e2e8f0);border-radius:11px;padding:10px 11px;">
            <div style="font-weight:800;margin-bottom:4px;">✨ 这次帮你做成了什么</div>
            <div style="color:var(--text-secondary,#334155);">${a(o.pauseReason||S?.headline||te?.summary||`所有验收项已全部达标，可以直接体验成品。`)}</div>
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

          ${S?.previewHtml?`
            <button type="button" class="nr-preview-cta" onclick="openRelayLivePreview()">
              <span>🔍 手机在线试玩成品（直接点开体验）</span>
              <span style="font-weight:900;">试玩 ›</span>
            </button>
          `:``}

          ${w?Qe(w,`🎬 第 ${w.round||o.currentRound} 轮全流程实操录屏`):``}

          ${et(C)}

          ${r>0?`
            <div class="nr-report-subblock">
              <div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">🛡 过程中帮你排掉的真坑（已全部修完）</div>
              <div class="nr-fixed-list">
                ${t.length>0?t.map(e=>`
                      <div class="nr-fixed-item">
                        <div class="nr-fixed-head">
                          <span class="nr-fixed-badge">✓ 已修</span>
                          <strong>${a(e.title)}</strong>
                        </div>
                        ${e.fix?`<div class="nr-fixed-ev">现在效果：${a(e.fix)}</div>`:``}
                      </div>
                    `).join(``):n.map(e=>`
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
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📂 本次共改动 ${l.length} 个文件（分支 <code>${a(o.gitBranch)}</code>）</span>
                <span style="color:#2563eb;font-weight:700;white-space:nowrap;flex-shrink:0;">${B?`收起`:`展开`}</span>
              </div>
              ${B?`<div class="nr-files-list">${l.map(e=>`<div>• <code>${a(e)}</code></div>`).join(``)}</div>`:``}
            </div>
          `:``}

          <div style="background:var(--subtle);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:11.5px;color:var(--text-secondary);line-height:1.55;">
            🌿 独立分支：<strong>${a(o.gitBranch)}</strong><br>
            🔒 主干状态：${o.cleanupStatus?.mergeState===`merging`?`<strong style="color:#0d7a71;">🔀 正在合并到 ${a(o.baseBranch||`main`)}…（卡片保留在首页顶部实时跟踪）</strong>`:o.cleanupStatus?.mergeState===`merged`||o.cleanupStatus?.mergedToMain?`<strong style="color:#059669;">✅ 已安全合并到 ${a(o.baseBranch||`main`)}${o.cleanupStatus?.mergedCommitSha?`（commit <code>${a(o.cleanupStatus.mergedCommitSha)}</code>）`:``}</strong>`:`<strong>${a(o.baseBranch||`main`)} 零改动</strong>（等你确认再合）`}<br>
            💻 协作双机：${a(o.builder?.hostName||``)} ⇄ ${a(o.verifier?.hostName||``)}
          </div>
          ${o.cleanupStatus?.mergeState===`merging`?`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn primary" disabled style="opacity:0.72;cursor:wait;">⏳ 正在合并到 ${a(o.baseBranch||`main`)}…</button>
              <button type="button" class="nr-btn teal" onclick="openRelaySubChat('builder')">🔵 看合并进度 ›</button>
            </div>
          `:o.cleanupStatus?.mergeState===`merged`||o.cleanupStatus?.mergedToMain?`
            ${o.status===`SETTLED`?``:`
              <div class="nr-btn-row">
                <button type="button" class="nr-btn primary" ${R?`disabled`:``} onclick="settleActiveRelay('archive')">${G===`settle:archive`?`⏳ 处理中…`:`✓ 收起归档（可在顶部「🔁 闭环」随时回看）`}</button>
              </div>
            `}
            <div class="nr-btn-row">
              <button type="button" class="nr-btn" ${R?`disabled`:``} onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
              ${o.status===`SETTLED`?``:`<button type="button" class="nr-btn" ${R?`disabled`:``} onclick="settleActiveRelay('cleanup')">${G===`settle:cleanup`?`⏳ 处理中…`:`🧹 归档并清理临时副本`}</button>`}
            </div>
          `:L?.decision?.kind===`ready_to_merge`?`
            <div class="nr-btn-row" data-nr-report-deduped="1">
              <button type="button" class="nr-btn" ${R?`disabled`:``} onclick="openRelayExtendSheet()">＋ 自定义续轮（+2/+5/+10）</button>
            </div>
          `:`
            <div class="nr-btn-row">
              <button type="button" class="nr-btn ${K===o.id?`amber`:`primary`}" data-nr-fallback-merge="1" ${R?`disabled`:``} onclick="settleActiveRelay('merge')">${G===`settle:merge`?`⏳ 处理中…`:K===o.id?`⚠️ 再点一次，确认合并到 ${a(o.baseBranch||`main`)}`:`🔀 满意，合并到 ${a(o.baseBranch||`main`)} / 提 PR`}</button>
            </div>
            <div class="nr-btn-row">
              <button type="button" class="nr-btn" ${R?`disabled`:``} onclick="openRelayExtendSheet()">＋ 还有想改的（续轮）</button>
              ${o.status===`SETTLED`?``:`<button type="button" class="nr-btn" ${R?`disabled`:``} onclick="settleActiveRelay('cleanup')">🧹 归档并清理临时副本</button>`}
            </div>
          `}
        </div>
      `)}if([`PAUSED_MAX_ROUNDS`,`ESCALATED_TO_HUMAN`,`PAUSED_AUTH_OR_ENV`,`PAUSED_TIMEOUT_OR_QUOTA`,`PAUSED_USER_TAKEOVER`,`PAUSED_MANUAL`,`WAITING_HOST_ONLINE`].includes(o.status)){let e=o.status===`PAUSED_MAX_ROUNDS`,t=o.status===`PAUSED_AUTH_OR_ENV`,n=L?.decision?.kind===`paused_blocker`||L?.decision?.kind===`max_rounds_or_escalated`;P.push(`
        <div class="nr-card warning" data-nr-paused-card="1">
          <div style="font-size:13.5px;font-weight:800;color:#92400e;">⏸ ${a(g.text)}</div>
          <div style="font-size:12px;color:#78350f;line-height:1.5;">${a(o.pauseReason||`任务已暂停，等待你决定下一步。`)}</div>
          ${o.pauseDetail?`<div style="font-size:11.5px;color:var(--amber,#92400e);background:var(--surface,#fff);padding:7px 9px;border-radius:8px;border:1px solid var(--border);">${a(o.pauseDetail)}</div>`:``}
          <div class="nr-btn-row">
            ${n?``:e?`<button type="button" class="nr-btn primary" ${R?`disabled`:``} onclick="openRelayExtendSheet()">＋ 追加轮数（+2/+5/+10）</button>`:`<button type="button" class="nr-btn amber" ${R?`disabled`:``} onclick="resumeActiveRelay()">${G===`resume`?`⏳ 处理中…`:`▶ 继续自动接力`}</button>`}
            ${t?`<button type="button" class="nr-btn teal" ${R?`disabled`:``} onclick="resumeActiveRelay({ verifyMode: 'code_only' })">切纯代码+单测验收</button>`:`<button type="button" class="nr-btn" ${R?`disabled`:``} onclick="openRelayExtendSheet()">＋ 自定义续轮（+2/+5/+10）</button>`}
            <button type="button" class="nr-btn danger" ${R?`disabled`:``} onclick="settleActiveRelay('discard')">放弃分支</button>
          </div>
        </div>
      `)}if(z||(P.push(`
        <div class="nr-card">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;font-weight:800;">
            <span>达标进度（已过项自动锁定防改坏）</span>
            <span style="color:#0d7a71;">${o.currentRound} / ${o.maxRounds} 轮</span>
          </div>
          <div class="nr-bar-track"><div class="nr-bar-fill" style="width:${re}%;"></div></div>
          <div class="nr-pills">
            ${_.length>0?_.map(e=>`<span class="nr-lock-pill">✓ ${a(e.title)}</span>`).join(``):`<span class="nr-todo-pill">⏳ 等待验收机锁定第一项达标结果</span>`}
          </div>
        </div>
      `),w&&(w.videoHlsUrl||w.videoStreamUrl)&&P.push(`<div class="nr-card">${Qe(w,`🎬 第 ${w.round||o.currentRound} 轮操作录屏`)}</div>`),C.length>0&&P.push(`<div class="nr-card">${et(C)}</div>`)),y.length>0){let e=y[y.length-1];P.push(`
        <div class="nr-quiet-guard" onclick="toggleRelayGuardDetails()" style="cursor:pointer;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>🛡 后台静默自救 ${y.length} 次（0 轮次修复，未打扰你）</span>
            <span style="color:#2563eb;font-weight:700;">${ae?`收起`:`详情`}</span>
          </div>
          ${ae?`<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">${y.map(e=>`<div>• ${a(e.message)}</div>`).join(``)}</div>`:`<div style="margin-top:3px;font-size:11px;">最近：${a(e.message)}</div>`}
        </div>
      `)}b.length>0&&P.push(`
        <div class="nr-card">
          <div style="font-size:12.5px;font-weight:800;">📜 接力轨迹（共 ${b.length} 条）</div>
          ${[...b].reverse().slice(0,12).map(e=>{let t=e.role===`builder`?`🔵 开发`:`🟣 验收`;return`
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;font-size:12px;color:var(--text-secondary,#64748b);padding-top:6px;border-top:1px solid var(--border,#e2e8f0);">
                <span><strong style="color:var(--text);">第 ${e.round} 轮 ${t}</strong> · ${a(e.summary)}${e.commitSha?` (<code>${a(e.commitSha)}</code>)`:``}</span>
                <button type="button" style="border:none;background:transparent;color:#3b82f6;font-size:11px;font-weight:700;white-space:nowrap;cursor:pointer;" onclick="openRelaySubChat('${e.role===`verifier`?`verifier`:`builder`}')">看原文 ›</button>
              </div>
            `}).join(``)}
        </div>
      `);let q=o.diagnostics||null;if(q&&q.summary){let e=q.summary,t=Array.isArray(q.events)?q.events:[],n=(e.duplicateBlockedCount||0)+(e.autoHealCount||0)+(e.streamAutoResumeCount||0)+(e.hostGitPushCount||0)+(e.screenshotForwardCount||0)+(e.contextResetCount||0),r=e=>e===`error`?`err`:e===`warn`?`warn`:e===`guard`?`guard`:`info`,i={RELAY_CREATED:`启动闭环`,WORKTREE_PREPARED:`隔离就绪`,SCOPE_CONFIRMED:`确认范围`,DISPATCH_SENT:`派发指令`,DISPATCH_SKIPPED_RUNNING:`防重拦截`,DISPATCH_DEDUPED:`防重去重`,DISPATCH_LOCKED_RACE:`并发拦截`,INTERVENE_QUEUED_WHILE_RUNNING:`插话排队`,EXTEND_RACE_DEDUPED:`并发合并`,BOSS_NOTE_QUEUED:`记下插话`,BOSS_NOTE_CONSUMED:`落实插话`,STREAM_CRASH_AUTO_RESUME:`断流续写`,PROTOCOL_SELF_HEAL:`0轮自愈`,AUTO_HEAL_AFTER_RETRY:`重试自愈`,HOST_GIT_PUSH_OK:`后台代推`,HOST_GIT_PUSH_FAILED:`代推失败`,HOST_GIT_PUSH_SKIPPED:`跳过代推`,HOST_GIT_PUSH_LEGACY_FALLBACK:`旧端兼容`,SCREENSHOTS_FORWARDED:`跨机传图`,SCREENSHOT_FORWARDED:`跨机传图`,CONTEXT_RESET_HANDOFF:`清爽换棒`,CONTEXT_RESET:`清爽换棒`,HANDOFF_ACCEPTED:`开发交棒`,REVIEW_REJECTED:`验收打回`,REVIEW_APPROVED:`验收通过`,EVIDENCE_REQUIRED:`证据补全`,EVIDENCE_REJECTED:`证据补全`,P2_CANNOT_BLOCK:`小瑕放行`,ROUNDS_EXTENDED:`追加续轮`,EXTENDED:`追加续轮`,PAUSED:`安全暂停`,MANUAL_PAUSE:`手动暂停`,HOST_OFFLINE:`电脑离线`,USER_TAKEOVER:`人工接管`,TURN_TIMEOUT:`本轮超时`,STREAM_INTERRUPTED:`连接中断`,QUOTA_EXCEEDED:`额度受限`,GIT_AUTH_REQUIRED:`缺少授权`,MISSING_HANDOFF:`缺交棒单`,MISSING_REVIEW:`缺验收单`,DISPUTE_OPENED:`分歧待裁`,DISPUTE_RESOLVED:`分歧已裁`,MERGED_TO_MAIN:`已并主干`,SETTLED:`已归档`,SECRETARY_DECISION_APPLIED:`管家拍板`},o=e=>i[String(e||``).trim()]||String(e||`事件`),s=e=>{try{let t=new Date(e);return`${String(t.getHours()).padStart(2,`0`)}:${String(t.getMinutes()).padStart(2,`0`)}:${String(t.getSeconds()).padStart(2,`0`)}`}catch{return``}};P.push(`
        <div class="nr-card nr-diag-card" data-nr-diag-card="1">
          <button type="button" class="nr-diag-head" onclick="toggleRelayDiagnostics()">
            <span class="nr-diag-head-title">🔍 运转黑匣子日志（${t.length} 条）</span>
            <span class="nr-diag-head-toggle">${oe?`收起 ▴`:`展开排查 ▾`}</span>
          </button>
          <div class="nr-diag-strip">
            <span>总耗时 <strong>${a(Je(e.totalElapsedMs))}</strong></span>
            <span>干活 <strong>${a(Je(e.activeWorkMs))}</strong></span>
            <span>等待 <strong>${a(Je(e.waitingOrIdleMs))}</strong></span>
            <span>全程护栏 <strong>${n}次</strong></span>
          </div>
          ${oe?`
            <div class="nr-diag-metrics">
              <div class="nr-diag-pill">防重派 <strong>${e.duplicateBlockedCount||0}</strong></div>
              <div class="nr-diag-pill">0轮自愈 <strong>${e.autoHealCount||0}</strong></div>
              <div class="nr-diag-pill">断流续写 <strong>${e.streamAutoResumeCount||0}</strong></div>
              <div class="nr-diag-pill">后台代推 <strong>${e.hostGitPushCount||0}</strong></div>
              <div class="nr-diag-pill">跨机传图 <strong>${e.screenshotForwardCount||0}</strong></div>
              <div class="nr-diag-pill">清爽换棒 <strong>${e.contextResetCount||0}</strong></div>
            </div>
            <div class="nr-diag-events">
              ${[...t].reverse().slice(0,se?40:8).map(e=>`
                <div class="nr-diag-row">
                  <span class="nr-diag-time">${a(s(e.ts))}</span>
                  <span class="nr-diag-badge is-${r(e.level)}">${a(o(e.code))}</span>
                  <span class="nr-diag-msg">${a(e.message)}</span>
                </div>
              `).join(``)||`<div class="nr-diag-empty">暂无事件记录</div>`}
            </div>
            ${t.length>8?`
              <button type="button" class="nr-diag-more-btn" onclick="toggleRelayDiagnosticsAll()">
                ${se?`收起至最近 8 条 ▴`:`展开查看全部 ${t.length} 条记录 ▾`}
              </button>
            `:``}
            <div class="nr-btn-row" style="margin-top:4px;">
              <button type="button" class="nr-btn teal nr-diag-copy-btn" onclick="copyRelayDiagnostics()">📋 复制完整黑匣子诊断单</button>
            </div>
          `:``}
        </div>
      `)}p.innerHTML=P.join(``);let X=p.querySelector?.(`#relaySecretaryInput`)||null;if(X&&(X.value=W===o.id?U:``,X.addEventListener(`input`,()=>{U=String(X.value||``),W=o.id}),k))try{X.focus(),typeof A==`number`&&typeof j==`number`&&X.setSelectionRange(A,j)}catch{}let me=p.querySelector?.(`.nr-video-slot`);if(N&&me)me.innerHTML=``,me.appendChild(N);else{N&&typeof x==`function`&&x(N);let e=p.querySelector?.(`video.nr-smart-video`);e&&typeof ee==`function`&&ee(e)}if($e(p),e()===`en`){l();let e=T?.getElementById(`relayFullscreen`);e&&r(e,`en`)}}function tt(e=``){R=String(e||F||``).trim(),R&&(z=10,rt(),f(`relayExtendSheet`))}function nt(e){z=e===`custom`?`custom`:Number(e)||10,rt()}function rt(){let t=T?.getElementById(`relayExtendBody`);if(!t)return;let n=I?.id===R?I:(s()?.relays||[]).find(e=>e.id===R),i=n?.currentRound||0,a=n?.maxRounds||10,o=Array.isArray(n?.lockedPasses)?n.lockedPasses.length:n?.lockedPassCount||0,c=z===`custom`?`N`:z,u=z===`custom`?`新上限`:a+z;t.innerHTML=`
      <div style="background:rgba(16,185,129,0.13);border:1px solid rgba(16,185,129,0.38);border-radius:12px;padding:9px 11px;font-size:12px;color:var(--text);line-height:1.48;margin-bottom:10px;">
        <strong style="color:#10b981;">✓ 无缝续跑（绝不从头重来）：</strong><br>
        保留独立分支、已提交代码与 <strong>${o} 项已锁定通过</strong>，直接从第 ${i+1} 轮继续。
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
        <span>上限 ${a} → ${u}</span>
      </div>
      <button type="button" class="primary-block-btn" onclick="submitRelayExtend()">🚀 追加 ${c} 轮并继续跑</button>
    `,e()===`en`&&(l(),r(t,`en`))}async function it(){if(!R||G)return;let e=10;if(z===`custom`){let t=T?.getElementById(`relayExtendCustomNum`)?.value;e=Math.max(1,Math.min(30,Number.parseInt(String(t||`5`),10)||5))}else e=Number(z)||10;let t=String(T?.getElementById(`relayExtendNote`)?.value||``).trim();p(`relayExtendSheet`),G=`extend`,$({force:!0});try{let n=await Z(`/api/relay/tasks/${encodeURIComponent(R)}/extend`,{method:`POST`,body:JSON.stringify({extraRounds:e,note:t})});n?.ok?(n.relay&&(I=n.relay),w(n.toast||`🚀 已追加 ${e} 轮`),d()):w(`❌ 续轮失败：`+(n?.error||`请重试`))}finally{G=``,$({force:!0})}}async function at(){if(F&&!G){G=`confirm_scope`,$({force:!0});try{let e=await Z(`/api/relay/tasks/${encodeURIComponent(F)}/confirm-scope`,{method:`POST`,body:JSON.stringify({})});e?.ok?(e.relay&&(I=e.relay),w(e.toast||`✅ 已确认范围，开始第 1 轮开发`),d()):w(`❌ `+(e?.error||`操作失败`))}finally{G=``,$({force:!0})}}}async function ot(){if(!F)return;let e=T?.getElementById(`relayInterveneInput`),t=String(e?.value||``).trim();if(!t){w(`请输入你想告诉两台电脑的指示`);return}e&&(e.value=``);let n=I?.id===F?I:null;if(n&&(n.status===`APPROVED`||n.status===`SETTLED`)){let e=n.currentRound>=n.maxRounds?`/api/relay/tasks/${encodeURIComponent(F)}/extend`:`/api/relay/tasks/${encodeURIComponent(F)}/resume`,r=n.currentRound>=n.maxRounds?{extraRounds:2,note:t}:{note:t},i=await Z(e,{method:`POST`,body:JSON.stringify(r)});i?.ok?(i.relay&&(I=i.relay),w(`✨ 已按你的微调意见重新唤醒开发机`),$({force:!0}),d()):w(`❌ `+(i?.error||`发送失败`));return}let r=await Z(`/api/relay/tasks/${encodeURIComponent(F)}/intervene`,{method:`POST`,body:JSON.stringify({message:t})});r?.ok?(r.relay&&(I=r.relay),w(r.toast||`💬 已下发老板插话`),$({force:!0}),d()):w(`❌ `+(r?.error||`发送失败`))}async function st(){if(F&&!G){G=`pause`,$({force:!0});try{let e=await Z(`/api/relay/tasks/${encodeURIComponent(F)}/pause`,{method:`POST`,body:JSON.stringify({})});e?.ok&&(e.relay&&(I=e.relay),w(`⏸ 已暂停自动接力`),d())}finally{G=``,$({force:!0})}}}async function ct(e,t={}){let n=String(e||``).trim();if(n&&!G){G=`resume`,F===n&&$({force:!0});try{let e=await Z(`/api/relay/tasks/${encodeURIComponent(n)}/resume`,{method:`POST`,body:JSON.stringify(t||{})});e?.ok?(F===n&&e.relay&&(I=e.relay),w(e.toast||`▶ 已恢复自动接力`),d()):w(`❌ `+(e?.error||`恢复失败`))}finally{G=``,F===n&&$({force:!0})}}}async function lt(e={}){F&&await ct(F,e)}async function ut(e){if(F&&!G){G=`resolve_dispute`,$({force:!0});try{let t=await Z(`/api/relay/tasks/${encodeURIComponent(F)}/resolve-dispute`,{method:`POST`,body:JSON.stringify({side:e})});t?.ok?(t.relay&&(I=t.relay),w(t.toast||`⚖️ 裁决已下发`),d()):w(`❌ `+(t?.error||`操作失败`))}finally{G=``,$({force:!0})}}}async function dt(e){if(!F||G)return;let t=pe()===`en`;if(e===`merge`&&K!==F)K=F,w(t?`⚠️ High-impact action: tap Merge once more to confirm`:`⚠️ 关键操作：请再点一次确认合并到主分支`),$({force:!0});else{K=``,G=`settle:${e}`,$({force:!0});try{let t=await Z(`/api/relay/tasks/${encodeURIComponent(F)}/settle`,{method:`POST`,body:JSON.stringify({action:e,cleanupWorkspaces:e===`cleanup`})});t?.ok?(t.relay&&(I=t.relay),w(t.toast||`✓ 已完成收尾`),await d(),re()):w(`❌ `+(t?.error||`操作失败`))}finally{G=``,$({force:!0})}}}async function ft(e,t,n,r){if(!e||!t)return;let i=await ne(e,{type:r?`approve`:`deny`,code:t,agentId:n});i?.ok?(w(r?`✓ 已放行该操作，闭环继续`:`✕ 已拒绝该操作`),setTimeout(()=>void Fe(),1e3)):w(`❌ 审批下发失败：`+(i?.error||`请重试`))}return{isNewTaskRelayMode:me,resetNewTaskRelayDraft:he,setNewTaskRelayMode:ge,toggleNewTaskRelayAdjust:_e,selectRelayVerifierHost:ve,selectRelayMaxRounds:ye,selectRelayStartMode:be,toggleRelayAutoApproveSafe:xe,refreshPairPlan:Se,updateNewTaskRelayDom:Q,launchFromNewTask:Ce,startRelayFromSession:we,getActiveRelays:Te,getSettledRelays:Ee,renderHomeTopRelaysHtml:ke,renderHomeSettledRelaysHtml:Ae,openRelayStage:Ne,closeRelayStage:Pe,refreshActiveRelay:Fe,onHubStateUpdated:Ie,openRelaySubChatById:Re,openRelaySubChat:ze,returnToRelayOverview:Be,toggleGuardDetails:Ve,toggleChangedFiles:He,toggleDiagnostics:Ue,toggleDiagnosticsAll:We,copyRelayDiagnostics:Ye,askRelaySecretary:Ge,runRelaySecretaryDecision:Ke,openRelayVoiceSecretary:qe,openRelayScreenshot:Xe,openRelayLivePreview:Ze,openRelayExtendSheet:tt,selectRelayExtendPreset:nt,submitRelayExtend:it,confirmActiveRelayScope:at,sendRelayIntervene:ot,pauseActiveRelay:st,resumeActiveRelay:lt,resumeRelayById:ct,resolveActiveRelayDispute:ut,settleActiveRelay:dt,approveRelayInlineCommand:ft}}export{d as createNativeRelayController};