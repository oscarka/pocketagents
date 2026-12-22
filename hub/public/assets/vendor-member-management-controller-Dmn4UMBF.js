import{_ as e,d as t,f as n,h as r,l as i,o as a,u as o,v as s}from"./index-BnmtdrLW.js";import{renderQrCodeSvg as c}from"./vendor-qrcode-BYhCBdLZ.js";var l=!1;function u(){l||(l=!0,e({"🛡️ 共享电脑给他人 · 对话与文件严格隔离":`🛡️ Share Computers · Strict Chat & File Isolation`,还没有添加共享成员:`No Shared Members Yet`,"＋ 添加第一位共享成员":`+ Add First Member`,"＋ 添加新的共享成员":`+ Add Another Member`,"＋ 添加共享成员":`+ Add Shared Member`,"📱 扫码邀请":`📱 QR Invite`,使用中:`Active`,已暂停:`Paused`,尚未登录:`Never logged in`,一键升级:`Upgrade Now`,"专属登录密码（同网址直接登录）":`Dedicated Member Password (Same URL)`,查看:`Show`,隐藏:`Hide`,复制:`Copy`,"✏️ 配置电脑/权限":`✏️ Edit Access`,"🔄 换密码":`🔄 Rotate Password`,"⏸ 暂停":`⏸ Pause`,"▶️ 恢复":`▶️ Resume`,"🗑 删除":`🗑 Delete`,"1. 成员称呼":`1. Member Name`,"例如：老婆、老爸、同事小王":`e.g., Partner, Dad, Teammate`,"2. 选择要共享哪台电脑（可多选，未勾选的电脑对方完全看不到）":`2. Select Computers to Share (Unchecked computers stay completely hidden)`,"在线 · 可随时响应":`Online · Ready`,当前离线:`Offline`,"✓ 已选":`✓ Selected`,选择:`Select`,"⚠️ 当前暂无已接入电脑，请先在设置页接入一台电脑后再共享。":`⚠️ No computers connected yet. Connect a computer in Settings first.`,"3. 允许使用的 AI 工具（可多选）":`3. Allowed AI Harnesses`,"注：DSH / Claude / Codex 为独立沙箱隔离；Antigravity IDE 与 WorkBuddy 共用本机桌面端账号，仅在手机端按成员隔离对话与默认文件夹（适合家人共享）。":`Note: DSH, Claude, and Codex run in isolated drawers; Antigravity IDE and WorkBuddy share the host desktop account while keeping chats and default folders separated per member on mobile (ideal for family sharing).`,"4. 默认操作审批档位":`4. Default Permission Mode`,"🛡️ 严格确认":`🛡️ Strict Approval`,每次操作前弹出确认框:`Prompt for approval before every tool action`,"⚡ 安全自动（推荐）":`⚡ Sandbox Auto (Recommended)`,"仅限成员专属抽屉内读写与查资料自动放行，越界与高危操作一律拦截":`Auto-allows safe reads/edits strictly inside the member drawer; blocks outside paths & risky commands`,"🚀 极速放行":`🚀 Turbo Auto`,"基本不弹确认框（仅适合无重要资料的专用机，共享同一系统账号时高危操作仍建议使用严格模式）":`Skips most prompts (best for a dedicated clean machine; keep Strict if sharing sensitive OS accounts)`,"安全提示：若共享电脑使用同一系统账号，彻底的 OS 级隔离建议使用专用干净机器或保持「严格确认」。":`Security note: When sharing the same OS user account, use a clean dedicated machine or keep Strict Approval for strongest isolation.`,"5. 专属登录密码（可选）":`5. Dedicated Password (Optional)`,留空将自动生成高强度随机密码:`Leave blank to auto-generate a strong password`,"⏳ 正在保存...":`⏳ Saving...`,"✅ 保存共享配置":`✅ Save Sharing Config`,"✅ 创建并生成扫码邀请":`✅ Create & Generate QR Invite`,"⏳ 正在生成专属免密邀请码...":`⏳ Generating one-time invite code...`,"6 位一次性邀请码":`6-Digit One-Time Invite Code`,"📋 复制免密邀请链接（请用浏览器打开）":`📋 Copy Invite Link (Open in Browser)`,"📋 复制免密邀请链接（推荐发微信）":`📋 Copy Invite Link (Best for Chat)`,"🔑 复制网址+密码":`🔑 Copy URL + Password`,"🔄 换新二维码":`🔄 New QR Code`,"扫码网址:":`QR URL:`,"备用方式：":`Alternative:`,严格确认:`Strict`,安全自动:`Sandbox Auto`,极速放行:`Turbo Auto`,"至少保留一个允许使用的 AI 工具":`Keep at least one allowed AI harness`,请先填写成员称呼:`Please enter a member name`,请至少勾选一台要共享的电脑:`Please select at least one computer to share`,"自定义密码至少需要 6 位，或留空自动生成":`Custom password must be at least 6 characters (or leave blank)`,"该成员当前已暂停，请先点击「恢复」再生成邀请":`This member is paused. Resume access before generating an invite.`,"▶️ 已恢复该成员的共享权限":`▶️ Member access resumed`,"⏸ 已暂停该成员权限并断开在线会话":`⏸ Member paused and active sessions disconnected`,"⚠️ 该二维码/邀请码已过期，请点击下方重新生成":`⚠️ Invite QR expired — tap New QR Code below`,"用手机相机或 Safari / Chrome 浏览器":`your phone camera or Safari / Chrome`,"扫码即可免输密码直接登录（避免微信内置浏览器拦截麦克风与推送），仅能看到分配给对方的电脑和对话。":`to sign in without a password (avoid WeChat in-app browser which blocks mic & push); they will only see assigned computers and chats.`,"挑选任意一台电脑（比如空余的 Mac mini）共享给家人或搭档。":`Pick any connected computer (such as a clean Mac mini) to share with family or teammates.`,"每个人的对话、文件和消息提醒都会自动物理隔离开，且完全看不到你其他主力电脑。":`Chats, files, and push alerts are isolated per member, and your other computers stay completely hidden.`}),s([[/^✏️ 编辑共享配置 · (.+)$/,`✏️ Edit Sharing · $1`],[/^📱 邀请「(.+)」扫码直登$/,`📱 Invite "$1" via QR`],[/^最近活跃 (.+)$/,`Active $1`],[/^(\d+) 条对话 · (\d+) 台设备 · (.+)$/,`$1 chats · $2 devices · $3`],[/^⚠️ 电脑「(.+)」需升级端侧程序以启用本地抽屉隔离$/,`⚠️ Upgrade PocketAgents on "$1" to enable local drawer isolation`],[/^✅ 已更新「(.+)」的共享配置$/,`✅ Updated sharing config for "$1"`],[/^✅ 已添加成员「(.+)」$/,`✅ Added member "$1"`],[/^🔄 已更换「(.+)」的新密码并复制到剪贴板（旧设备已全部下线）$/,`🔄 Rotated password for "$1" & copied (old devices signed out)`],[/^🗑 已删除成员「(.+)」并回收全部权限$/,`🗑 Deleted member "$1" and revoked access`],[/^📋 已复制 (.+) 的专属登录密码$/,`📋 Copied password for $1`],[/^📋 已复制免密邀请链接，请用系统浏览器打开！$/,`📋 Copied invite link — open in Safari/Chrome!`],[/^📋 已复制访问网址与专属密码，请用系统浏览器打开！$/,`📋 Copied URL & password — open in Safari/Chrome!`],[/^📋 已复制免密邀请链接，直接发微信即可！$/,`📋 Copied passwordless invite link — ready to share!`],[/^📋 已复制访问网址与专属密码，直接发微信即可！$/,`📋 Copied URL & password — ready to share!`],[/^⏳ 有效期剩余 (\d+) 分 (\d+) 秒（一次性扫码有效）$/,`⏳ Expires in $1m $2s (one-time scan)`],[/^⏳ 有效期剩余 (\d+) 秒（一次性扫码有效）$/,`⏳ Expires in $1s (one-time scan)`],[/^每位成员使用同一个网址 \+ 专属密码\/扫码登录，仅可见你勾选的电脑与自己的对话，隐藏所有管理员设置；共 (\d+) 位成员（(\d+) 位启用中），当前可共享 (\d+) 台电脑。$/,`Each member signs in on the same URL with their QR or password, seeing only assigned computers and their own chats ($1 members, $2 active, $3 shareable computers).`]]))}var d=[{id:`antigravity-ide`,label:`Antigravity IDE`,short:`Antigravity`},{id:`workbuddy`,label:`WorkBuddy`,short:`WorkBuddy`},{id:`dsh`,label:`DeepSeek Harness (DSH)`,short:`DSH`},{id:`claude`,label:`Claude Code`,short:`Claude`},{id:`codex`,label:`Codex`,short:`Codex`}],f=[{id:`strict`,label:`🛡️ 严格确认`,short:`严格确认`,desc:`每次操作前弹出确认框`},{id:`sandbox_auto`,label:`⚡ 安全自动（推荐）`,short:`安全自动`,desc:`仅限成员专属抽屉内读写与查资料自动放行，越界与高危操作一律拦截`}];function p(e=`sandbox_auto`){return f.find(t=>t.id===e)?.short||`安全自动`}function m(e=`员`){return Array.from(String(e||`员`).trim())[0]||`员`}function h(e={}){u();let{getHubState:s=()=>({hosts:[],members:[]}),getLangPref:l=()=>`zh`,apiFetch:h=()=>Promise.reject(Error(`apiFetch not configured`)),fetchState:g=async()=>({ok:!0}),openSheet:_=()=>{},closeSheet:v=()=>{},invalidateSettingsKey:y=()=>{},renderSettingsTab:b=()=>{},copyText:x=()=>{},showToast:S=()=>{},onMemberLogout:C=()=>{},documentRef:w=typeof document<`u`?document:null,locationRef:T=typeof location<`u`?location:{origin:``,hostname:``},confirmFn:E=typeof confirm==`function`?confirm:()=>!0}=e,D={mode:`create`,memberId:``,name:``,allowedHostIds:[],allowedHarnesses:[`dsh`],permissionMode:`sandbox_auto`,password:``,submitting:!1},O={memberId:``,memberName:``,code:``,expiresAt:0,accessPassword:``,lanOrigins:[],customOrigin:``,loading:!1},k=null,A=new Set;function j(){k&&=(clearInterval(k),null)}function M(){let e=s()?.members;return Array.isArray(e)?e:[]}function N(){let e=new Map;for(let t of s()?.hosts||[])t?.hostId&&e.set(t.hostId,t);return e}function P(){if(O.customOrigin)return String(O.customOrigin).trim().replace(/\/+$/,``);let e=String(T?.hostname||``).toLowerCase(),t=e===`localhost`||e===`127.0.0.1`||e===`[::1]`,n=Array.isArray(O.lanOrigins)&&O.lanOrigins.length>0?O.lanOrigins:Array.isArray(s()?.lanOrigins)?s().lanOrigins:[];return t&&n[0]?String(n[0]).replace(/\/+$/,``):String(T?.origin||``).replace(/\/+$/,``)}function F(){let e=M(),t=s()?.hosts||[],r=N(),c=e.filter(e=>e&&e.enabled!==!1).length,l=e.length>0?e.map(e=>{let t=e.enabled!==!1,s=(e.allowedHostIds||[]).map(e=>{let t=r.get(e),n=t?a(t):!1,i=!!(t&&n&&t.bridgeState&&t.bridgeState.supportsMemberIsolation!==!0);return{hostId:e,hostName:t?.hostName||e,live:n,missing:!t,needsUpgrade:i}}),c=s.some(e=>e.needsUpgrade),l=s.find(e=>e.needsUpgrade),u=(e.allowedHarnesses||[`dsh`]).map(e=>d.find(t=>t.id===e)?.short||e).join(` · `)||`DSH`,f=p(e.permissionMode),h=A.has(e.id),g=h?e.accessPassword:`••••-••••-••••`,_=e.lastSeen>0?`最近活跃 ${n(e.lastSeen)}`:`尚未登录`;return`
          <div class="ios-card" style="padding:14px;margin-bottom:12px;${t?``:`opacity:0.75;`}" data-member-card="${i(e.id)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
                <span style="width:32px;height:32px;border-radius:10px;background:${t?`var(--primary-soft)`:`var(--subtle)`};color:${t?`var(--primary)`:`var(--muted)`};display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;flex-shrink:0;">
                  ${i(m(e.name))}
                </span>
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong style="font-size:15px;color:var(--text);word-break:break-word;overflow-wrap:anywhere;">${i(e.name)}</strong>
                    <span class="settings-mini-tag ${t?`tone-green`:`tone-muted`}" style="flex-shrink:0;">${t?`使用中`:`已暂停`}</span>
                  </div>
                  <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                    ${Number(e.sessionCount||0)} 条对话 · ${Number(e.deviceCount||0)} 台设备 · ${i(_)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="pill-action-btn primary"
                style="padding:6px 11px;font-size:12px;flex-shrink:0;white-space:nowrap;"
                onclick="openMemberInviteSheet('${o(e.id)}')"
              >📱 扫码邀请</button>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px;">
              ${s.map(e=>`
                <span style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:600;padding:3px 8px;border-radius:999px;background:var(--subtle);border:1px solid var(--border);color:var(--text);max-width:100%;">
                  <span>${e.missing?`⚠️`:e.live?`🟢`:`⚪`}</span>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i(e.hostName)}</span>
                </span>
              `).join(``)}
              <span style="font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">
                ⚡ ${i(u)}
              </span>
              <span style="font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">
                ${i(f)}
              </span>
            </div>

            ${c&&l?`
              <div style="margin-bottom:9px;padding:8px 10px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--border);font-size:11.5px;color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span>⚠️ 电脑「${i(l.hostName)}」需升级端侧程序以启用本地抽屉隔离</span>
                <button type="button" class="pill-action-btn primary" style="padding:4px 9px;font-size:11px;flex-shrink:0;" onclick="upgradeHostTurbo('${o(l.hostId)}', '${o(l.hostName)}')">一键升级</button>
              </div>
            `:``}

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--subtle);margin-bottom:10px;">
              <div style="min-width:0;flex:1;">
                <div style="font-size:10.5px;color:var(--muted);">专属登录密码（同网址直接登录）</div>
                <div style="font-family:var(--mono);font-size:13px;font-weight:700;color:var(--text);margin-top:2px;letter-spacing:0.6px;word-break:break-all;overflow-wrap:anywhere;">${i(g)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;white-space:nowrap;" onclick="toggleMemberPasswordReveal('${o(e.id)}')">${h?`隐藏`:`查看`}</button>
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;white-space:nowrap;" onclick="copyMemberPasswordAction('${o(e.id)}')">复制</button>
              </div>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="openMemberEditorSheet('${o(e.id)}')">✏️ 配置电脑/权限</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="rotateMemberPasswordAction('${o(e.id)}', '${o(e.name)}')">🔄 换密码</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="toggleMemberEnabledAction('${o(e.id)}', ${t?`false`:`true`})">${t?`⏸ 暂停`:`▶️ 恢复`}</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;color:var(--red);" onclick="deleteMemberAction('${o(e.id)}', '${o(e.name)}')">🗑 删除</button>
            </div>
          </div>
        `}).join(``):`
        <div class="ios-card" style="padding:22px 16px;text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">👨‍👩‍👧‍👦</div>
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">还没有添加共享成员</div>
          <div style="font-size:12.5px;color:var(--muted);line-height:1.55;margin-bottom:14px;">
            <div>挑选任意一台电脑（比如空余的 Mac mini）共享给家人或搭档。</div>
            <div>每个人的对话、文件和消息提醒都会自动物理隔离开，且完全看不到你其他主力电脑。</div>
          </div>
          <button
            type="button"
            class="primary-block-btn"
            style="max-width:260px;margin:0 auto;"
            onclick="openMemberEditorSheet('')"
          >＋ 添加第一位共享成员</button>
        </div>
      `;return`
      <div class="ios-card" style="padding:12px 14px;margin-bottom:12px;background:var(--primary-soft);border:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--primary);margin-bottom:4px;">
          🛡️ 共享电脑给他人 · 对话与文件严格隔离
        </div>
        <div style="font-size:12px;color:var(--text-secondary);line-height:1.55;">
          每位成员使用同一个网址 + 专属密码/扫码登录，仅可见你勾选的电脑与自己的对话，隐藏所有管理员设置；共 ${e.length} 位成员（${c} 位启用中），当前可共享 ${t.length} 台电脑。
        </div>
      </div>

      ${l}

      ${e.length>0?`
        <button
          type="button"
          class="primary-block-btn"
          style="margin-top:4px;"
          onclick="openMemberEditorSheet('')"
        >＋ 添加新的共享成员</button>
      `:``}
    `}function I(e){e&&(A.has(e)?A.delete(e):A.add(e),y(),b())}function L(e){let t=M().find(t=>t.id===e);t?.accessPassword&&x(t.accessPassword,{successMessage:`📋 已复制 ${t.name||`成员`} 的专属登录密码`,title:`📋 复制成员专属密码`})}function R(e=``){let t=s()?.hosts||[],n=e?M().find(t=>t.id===e):null;if(n){let e=[...n.allowedHarnesses||[`dsh`]];D={mode:`edit`,memberId:n.id,name:n.name||``,allowedHostIds:[...n.allowedHostIds||[]],allowedHarnesses:e.length>0?e:[`dsh`],permissionMode:n.permissionMode===`strict`?`strict`:`sandbox_auto`,password:``,submitting:!1}}else D={mode:`create`,memberId:``,name:``,allowedHostIds:t.length===1?[t[0].hostId]:[],allowedHarnesses:[`dsh`],permissionMode:`sandbox_auto`,password:``,submitting:!1};z(),_(`memberEditorSheet`)}function z(){let e=w?.getElementById(`memberEditorBody`),t=w?.getElementById(`memberEditorTitle`);if(t&&(t.textContent=D.mode===`edit`?`✏️ 编辑共享配置 · ${D.name}`:`＋ 添加共享成员`),!e)return;let n=s()?.hosts||[];e.innerHTML=`
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div>
          <div class="form-label" style="margin-bottom:6px;">1. 成员称呼</div>
          <input
            type="text"
            id="memberNameInput"
            class="text-input"
            maxlength="40"
            value="${i(D.name)}"
            placeholder="例如：老婆、老爸、同事小王"
            oninput="onMemberEditorNameInput(this.value)"
            style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:16px;box-sizing:border-box;"
          />
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">2. 选择要共享哪台电脑（可多选，未勾选的电脑对方完全看不到）</div>
          ${n.length>0?`
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${n.map(e=>{let t=D.allowedHostIds.includes(e.hostId),n=a(e);return`
                  <button
                    type="button"
                    onclick="toggleMemberEditorHost('${o(e.hostId)}')"
                    style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;border-radius:12px;border:1.5px solid ${t?`var(--primary)`:`var(--border)`};background:${t?`var(--primary-soft)`:`var(--subtle)`};text-align:left;cursor:pointer;"
                  >
                    <div style="min-width:0;flex:1;">
                      <div style="font-size:14px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        ${n?`🟢`:`⚪`} ${i(e.hostName||e.hostId)}
                      </div>
                      <div style="font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        <span>${n?`在线 · 可随时响应`:`当前离线`}</span> · ${i(e.hostId)}
                      </div>
                    </div>
                    <span style="font-size:13px;font-weight:800;color:${t?`var(--primary)`:`var(--muted)`};flex-shrink:0;white-space:nowrap;">
                      ${t?`✓ 已选`:`选择`}
                    </span>
                  </button>
                `}).join(``)}
            </div>
          `:`
            <div style="padding:12px;border-radius:10px;background:var(--amber-soft);font-size:12.5px;color:var(--text);">
              ⚠️ 当前暂无已接入电脑，请先在设置页接入一台电脑后再共享。
            </div>
          `}
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">3. 允许使用的 AI 工具（可多选）</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${d.map(e=>{let t=D.allowedHarnesses.includes(e.id);return`
                <button
                  type="button"
                  class="context-chip ${t?`selected`:``}"
                  onclick="toggleMemberEditorHarness('${o(e.id)}')"
                >${t?`✓ `:``}${i(e.label)}</button>
              `}).join(``)}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:5px;">
            注：DSH / Claude / Codex 为独立沙箱隔离；Antigravity IDE 与 WorkBuddy 共用本机桌面端账号，仅在手机端按成员隔离对话与默认文件夹（适合家人共享）。
          </div>
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">4. 默认操作审批档位</div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${f.map(e=>{let t=D.permissionMode===e.id;return`
                <button
                  type="button"
                  onclick="selectMemberEditorPerm('${o(e.id)}')"
                  style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border-radius:10px;border:1.5px solid ${t?`var(--primary)`:`var(--border)`};background:${t?`var(--primary-soft)`:`var(--subtle)`};text-align:left;cursor:pointer;"
                >
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:13px;font-weight:700;color:var(--text);">${i(e.label)}</div>
                    <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${i(e.desc)}</div>
                  </div>
                  <span style="font-size:13px;font-weight:800;color:${t?`var(--primary)`:`transparent`};flex-shrink:0;">✓</span>
                </button>
              `}).join(``)}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:5px;">
            安全提示：若共享电脑使用同一系统账号，彻底的 OS 级隔离建议使用专用干净机器或保持「严格确认」。
          </div>
        </div>

        ${D.mode===`create`?`
          <div>
            <div class="form-label" style="margin-bottom:6px;">5. 专属登录密码（可选）</div>
            <input
              type="text"
              id="memberPwdInput"
              class="text-input"
              maxlength="64"
              value="${i(D.password)}"
              placeholder="留空将自动生成高强度随机密码"
              oninput="onMemberEditorPwdInput(this.value)"
              style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:16px;font-family:var(--mono);box-sizing:border-box;"
            />
          </div>
        `:``}

        <button
          type="button"
          class="primary-block-btn"
          ${D.submitting?`disabled`:``}
          onclick="submitMemberEditorForm()"
        >
          ${D.submitting?`⏳ 正在保存...`:D.mode===`edit`?`✅ 保存共享配置`:`✅ 创建并生成扫码邀请`}
        </button>
      </div>
    `;let c=l();c===`en`&&(t&&r(t,c),r(e,c))}function B(e){D.name=String(e||``)}function V(e){D.password=String(e||``)}function H(e){e&&(D.allowedHostIds.includes(e)?D.allowedHostIds=D.allowedHostIds.filter(t=>t!==e):D.allowedHostIds=[...D.allowedHostIds,e],z())}function U(e){if(e){if(D.allowedHarnesses.includes(e)){if(D.allowedHarnesses.length<=1){S(`至少保留一个允许使用的 AI 工具`);return}D.allowedHarnesses=D.allowedHarnesses.filter(t=>t!==e)}else D.allowedHarnesses=[...D.allowedHarnesses,e];z()}}function W(e){D.permissionMode=e,z()}async function G(){if(D.submitting)return;let e=String(D.name||``).trim();if(!e){S(`请先填写成员称呼`);return}if(!D.allowedHostIds.length){S(`请至少勾选一台要共享的电脑`);return}let t=String(D.password||``).trim();if(D.mode===`create`&&t&&t.length<6)S(`自定义密码至少需要 6 位，或留空自动生成`);else{D.submitting=!0,z();try{let n=D.mode===`edit`&&D.memberId,r=n?`/api/members/${encodeURIComponent(D.memberId)}`:`/api/members`,i=n?`PATCH`:`POST`,a={name:e,allowedHostIds:D.allowedHostIds,allowedHarnesses:D.allowedHarnesses,permissionMode:D.permissionMode,...n?{}:t?{password:t}:{}},o=await h(r,{method:i,body:JSON.stringify(a)}),s=await o.json().catch(()=>({}));if(!o.ok||!s?.ok){S(`❌ `+(s?.error||`保存失败，请重试`)),D.submitting=!1,z();return}D.submitting=!1,v(`memberEditorSheet`),y(),await g({forceFresh:!0}),b(),n?S(`✅ 已更新「${e}」的共享配置`):(S(`✅ 已添加成员「${e}」`),s.member?.id&&(O={memberId:s.member.id,memberName:s.member.name,code:s.pairing?.code||``,expiresAt:Number(s.pairing?.expiresAt||0),accessPassword:s.member.accessPassword||``,lanOrigins:Array.isArray(s.lanOrigins)?s.lanOrigins:[],customOrigin:``,loading:!1},X(),_(`memberInviteSheet`)))}catch(e){S(`❌ 操作失败：`+(e?.message||e)),D.submitting=!1,z()}}}async function K(e){let t=M().find(t=>t.id===e);t&&(t.enabled===!1?S(`该成员当前已暂停，请先点击「恢复」再生成邀请`):(j(),O={memberId:t.id,memberName:t.name,code:``,expiresAt:0,accessPassword:t.accessPassword||``,lanOrigins:Array.isArray(s()?.lanOrigins)?s().lanOrigins:[],customOrigin:``,loading:!0},X(),_(`memberInviteSheet`),await q(t.id)))}async function q(e=``){let t=e||O.memberId;if(t){j(),O.loading=!0,X();try{let e=await h(`/api/members/${encodeURIComponent(t)}/pairing`,{method:`POST`,body:JSON.stringify({ttlMs:18e5})}),n=await e.json().catch(()=>({}));if(!e.ok||!n?.ok){S(`❌ `+(n?.error||`生成邀请码失败`)),O.loading=!1,X();return}O.code=n.code||n.pairing?.code||``,O.expiresAt=Number(n.expiresAt||n.pairing?.expiresAt||0),Array.isArray(n.lanOrigins)&&n.lanOrigins.length>0&&(O.lanOrigins=n.lanOrigins),O.loading=!1,X()}catch(e){S(`❌ 生成邀请码失败：`+(e?.message||e)),O.loading=!1,X()}}}function J(e,t){let n=l()===`en`;return`${n?`URL: ${e}`:`访问网址：${e}`}\n${n?`Password: ${t}`:`专属密码：${t}`}`}function Y(e=``){O.customOrigin=String(e||``).trim();let n=P(),r=O.code?`${n}/?pair=${encodeURIComponent(O.code)}`:n,i=J(n,O.accessPassword||``),a=w?.getElementById(`memberInviteQrWrap`);a&&O.code&&(a.innerHTML=c(r,{sizePx:196,margin:2}));let o=w?.getElementById(`memberInviteCopyLinkBtn`);o&&o.setAttribute(`onclick`,`copyCodeText('${t(r)}', '📋 已复制免密邀请链接，直接发微信即可！')`);let s=w?.getElementById(`memberInviteCopyCredsBtn`);s&&s.setAttribute(`onclick`,`copyCodeText('${t(i)}', '📋 已复制访问网址与专属密码，直接发微信即可！')`);let l=w?.getElementById(`memberInviteAltOrigin`);l&&(l.textContent=n)}function X(){j();let e=w?.getElementById(`memberInviteBody`),n=w?.getElementById(`memberInviteTitle`),a=l();if(n&&(n.textContent=`📱 邀请「${O.memberName||`成员`}」扫码直登`,a===`en`&&r(n,a)),!e)return;if(O.loading){e.innerHTML=`<div style="padding:30px;text-align:center;color:var(--muted);">⏳ 正在生成专属免密邀请码...</div>`,a===`en`&&r(e,a);return}let s=P(),u=String(T?.hostname||``).toLowerCase(),d=u===`localhost`||u===`127.0.0.1`||u===`[::1]`,f=O.code?`${s}/?pair=${encodeURIComponent(O.code)}`:s,p=J(s,O.accessPassword||``),m=O.code?c(f,{sizePx:196,margin:2}):``,h=d?`<div style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
           📡 ${s===String(T?.origin||``).replace(/\/+$/,``)?`当前在 <code>${i(u)}</code> 打开，手机无法直连 localhost；请在下方填入公网域名或局域网 IP。`:`已自动将扫码地址切换为局域网地址 <code>${i(s)}</code>（避免手机扫 localhost 失败），也可在下方修改为公网域名。`}
         </div>`:``;e.innerHTML=`
      <div style="text-align:center;">
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;margin-bottom:10px;">
          让 <strong>${i(O.memberName)}</strong> 用<strong>手机相机或 Safari / Chrome 浏览器</strong>扫码即可免输密码直接登录（避免微信内置浏览器拦截麦克风与推送），仅能看到分配给对方的电脑和对话。
        </div>

        ${h}

        <div style="display:flex;align-items:center;gap:6px;margin-bottom:10px;text-align:left;">
          <span style="font-size:11.5px;font-weight:600;color:var(--muted);white-space:nowrap;">扫码网址:</span>
          <input
            id="memberInviteOriginInput"
            type="text"
            value="${i(s)}"
            oninput="updateMemberInviteOrigin(this.value)"
            style="flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:12px;outline:none;"
          />
        </div>

        ${m?`
          <div id="memberInviteQrWrap" style="display:flex;justify-content:center;margin-bottom:10px;">
            ${m}
          </div>
        `:``}

        ${O.code?`
          <div style="margin-bottom:10px;">
            <div style="font-size:11px;color:var(--muted);">6 位一次性邀请码</div>
            <div style="font-family:var(--mono);font-size:22px;font-weight:800;letter-spacing:3px;color:var(--primary);margin-top:2px;">${i(O.code)}</div>
            <div id="memberInviteCountdown" style="font-size:11.5px;font-weight:600;color:var(--primary);margin-top:4px;"></div>
          </div>
        `:``}

        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <button
            type="button"
            id="memberInviteCopyLinkBtn"
            class="primary-block-btn"
            onclick="copyCodeText('${t(f)}', '📋 已复制免密邀请链接，请用系统浏览器打开！')"
          >📋 复制免密邀请链接（请用浏览器打开）</button>
          <div style="display:flex;gap:8px;">
            <button
              type="button"
              id="memberInviteCopyCredsBtn"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="copyCodeText('${t(p)}', '📋 已复制访问网址与专属密码，请用系统浏览器打开！')"
            >🔑 复制网址+密码</button>
            <button
              type="button"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="regenerateMemberInviteCode('${o(O.memberId)}')"
            >🔄 换新二维码</button>
          </div>
        </div>

        <div style="padding:9px 11px;border-radius:10px;background:var(--subtle);text-align:left;font-size:11.5px;color:var(--muted);word-break:break-all;overflow-wrap:anywhere;">
          <div><strong>备用方式：</strong>对方可直接打开 <span id="memberInviteAltOrigin" style="font-family:var(--mono);color:var(--text);">${i(s)}</span> 输入专属密码 <span style="font-family:var(--mono);color:var(--text);font-weight:700;">${i(O.accessPassword)}</span> 登录。</div>
        </div>
      </div>
    `;let g=(e=!1)=>{let t=w?.getElementById(`memberInviteCountdown`),n=w?.getElementById(`memberInviteSheet`);if(!t||e&&n&&!n.classList.contains(`open`)){j();return}let i=Math.max(0,Math.ceil((Number(O.expiresAt||0)-Date.now())/1e3));i<=0?(t.textContent=`⚠️ 该二维码/邀请码已过期，请点击下方重新生成`,t.style.color=`var(--red)`,j()):i>=60?(t.textContent=`⏳ 有效期剩余 ${Math.floor(i/60)} 分 ${i%60} 秒（一次性扫码有效）`,t.style.color=`var(--primary)`):(t.textContent=`⏳ 有效期剩余 ${i} 秒（一次性扫码有效）`,t.style.color=`var(--amber)`),l()===`en`&&r(t,`en`)};O.code&&O.expiresAt>0&&(g(!1),k=setInterval(()=>g(!0),1e3)),a===`en`&&r(e,a)}async function Z(e,t){try{let n=await h(`/api/members/${encodeURIComponent(e)}`,{method:`PATCH`,body:JSON.stringify({enabled:!!t})}),r=await n.json().catch(()=>({}));if(!n.ok||!r?.ok){S(`❌ `+(r?.error||`操作失败`));return}S(t?`▶️ 已恢复该成员的共享权限`:`⏸ 已暂停该成员权限并断开在线会话`),y(),await g({forceFresh:!0}),b()}catch(e){S(`❌ 操作失败：`+(e?.message||e))}}async function Q(e,t){if(E(`确定要重置「${t||e}」的专属密码吗？\n重置后对方之前已登录的手机会立即下线，需要用新密码或新二维码重新登录。`))try{let n=await h(`/api/members/${encodeURIComponent(e)}/rotate-password`,{method:`POST`,body:JSON.stringify({revokeDevices:!0})}),r=await n.json().catch(()=>({}));if(!n.ok||!r?.ok){S(`❌ `+(r?.error||`重置密码失败`));return}A.add(e);let i=`🔄 已更换「${t}」的新密码并复制到剪贴板（旧设备已全部下线）`;await x(r.accessPassword||``,{successMessage:i,title:`📋 复制成员新密码`}),y(),await g({forceFresh:!0}),b()}catch(e){S(`❌ 重置密码失败：`+(e?.message||e))}}async function $(e,t){if(E(`确定要删除共享成员「${t||e}」吗？\n删除后将立即吊销对方的全部登录权限（本地隔离文件夹会保留在电脑硬盘上以便备份）。`))try{let n=await h(`/api/members/${encodeURIComponent(e)}`,{method:`DELETE`}),r=await n.json().catch(()=>({}));if(!n.ok||!r?.ok){S(`❌ `+(r?.error||`删除失败`));return}S(`🗑 已删除成员「${t}」并回收全部权限`),y(),await g({forceFresh:!0}),b()}catch(e){S(`❌ 删除失败：`+(e?.message||e))}}function ee(){E(`确定要退出当前登录吗？`)&&C()}return{renderSettingsSubpageHtml:F,toggleMemberPasswordReveal:I,copyMemberPasswordAction:L,openMemberEditorSheet:R,onMemberEditorNameInput:B,onMemberEditorPwdInput:V,toggleMemberEditorHost:H,toggleMemberEditorHarness:U,selectMemberEditorPerm:W,submitMemberEditorForm:G,openMemberInviteSheet:K,regenerateMemberInviteCode:q,updateMemberInviteOrigin:Y,toggleMemberEnabledAction:Z,rotateMemberPasswordAction:Q,deleteMemberAction:$,logoutCurrentMember:ee}}export{h as createMemberManagementController};