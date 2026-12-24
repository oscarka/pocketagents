import { esc, escJsStr, escUriJsStr, formatTime } from '../utils/format.ts';
import { renderQrCodeSvg } from '../utils/qrcode.js';
import { getHostHarnessAvailability, isHostLiveOnline } from '../utils/session-labels.js';
import { applyLangToDom, registerExactZhToEn, registerPatternZhToEn } from '../utils/i18n.js';

let memberI18nRegistered = false;
function ensureMemberI18nRegistered() {
  if (memberI18nRegistered) return;
  memberI18nRegistered = true;
  registerExactZhToEn({
    '🛡️ 共享电脑给他人 · 对话与文件严格隔离': '🛡️ Share Computers · Strict Chat & File Isolation',
    '还没有添加共享成员': 'No Shared Members Yet',
    '＋ 添加第一位共享成员': '+ Add First Member',
    '＋ 添加新的共享成员': '+ Add Another Member',
    '＋ 添加共享成员': '+ Add Shared Member',
    '📱 扫码邀请': '📱 QR Invite',
    '使用中': 'Active',
    '已暂停': 'Paused',
    '尚未登录': 'Never logged in',
    '一键升级': 'Upgrade Now',
    '专属登录密码（同网址直接登录）': 'Dedicated Member Password (Same URL)',
    '查看': 'Show',
    '隐藏': 'Hide',
    '复制': 'Copy',
    '✏️ 配置电脑/权限': '✏️ Edit Access',
    '🔄 换密码': '🔄 Rotate Password',
    '⏸ 暂停': '⏸ Pause',
    '▶️ 恢复': '▶️ Resume',
    '🗑 删除': '🗑 Delete',
    '1. 成员称呼': '1. Member Name',
    '例如：老婆、老爸、同事小王': 'e.g., Partner, Dad, Teammate',
    '2. 选择要共享哪台电脑（可多选，未勾选的电脑对方完全看不到）': '2. Select Computers to Share (Unchecked computers stay completely hidden)',
    '在线 · 可随时响应': 'Online · Ready',
    '当前离线': 'Offline',
    '✓ 已选': '✓ Selected',
    '选择': 'Select',
    '⚠️ 当前暂无已接入电脑，请先在设置页接入一台电脑后再共享。': '⚠️ No computers connected yet. Connect a computer in Settings first.',
    '3. 允许使用的 AI 工具（可多选）': '3. Allowed AI Harnesses',
    '注：DSH / Claude / Codex 为独立沙箱隔离；Antigravity IDE 与 WorkBuddy 共用本机桌面端账号，仅在手机端按成员隔离对话与默认文件夹（适合家人共享）。': 'Note: DSH, Claude, and Codex run in isolated drawers; Antigravity IDE and WorkBuddy share the host desktop account while keeping chats and default folders separated per member on mobile (ideal for family sharing).',
    '4. 默认操作审批档位': '4. Default Permission Mode',
    '🛡️ 严格确认': '🛡️ Strict Approval',
    '每次操作前弹出确认框': 'Prompt for approval before every tool action',
    '⚡ 安全自动（推荐）': '⚡ Sandbox Auto (Recommended)',
    '仅限成员专属抽屉内读写与查资料自动放行，越界与高危操作一律拦截': 'Auto-allows safe reads/edits strictly inside the member drawer; blocks outside paths & risky commands',
    '🚀 极速放行': '🚀 Turbo Auto',
    '基本不弹确认框（仅适合无重要资料的专用机，共享同一系统账号时高危操作仍建议使用严格模式）': 'Skips most prompts (best for a dedicated clean machine; keep Strict if sharing sensitive OS accounts)',
    '安全提示：若共享电脑使用同一系统账号，彻底的 OS 级隔离建议使用专用干净机器或保持「严格确认」。': 'Security note: When sharing the same OS user account, use a clean dedicated machine or keep Strict Approval for strongest isolation.',
    '5. 专属登录密码（可选）': '5. Dedicated Password (Optional)',
    '留空将自动生成高强度随机密码': 'Leave blank to auto-generate a strong password',
    '⏳ 正在保存...': '⏳ Saving...',
    '✅ 保存共享配置': '✅ Save Sharing Config',
    '✅ 创建并生成扫码邀请': '✅ Create & Generate QR Invite',
    '⏳ 正在生成专属免密邀请码...': '⏳ Generating one-time invite code...',
    '6 位一次性邀请码': '6-Digit One-Time Invite Code',
    '📋 复制免密邀请链接（请用浏览器打开）': '📋 Copy Invite Link (Open in Browser)',
    '📋 复制免密邀请链接（推荐发微信）': '📋 Copy Invite Link (Best for Chat)',
    '🔑 复制网址+密码': '🔑 Copy URL + Password',
    '🔄 换新二维码': '🔄 New QR Code',
    '扫码网址:': 'QR URL:',
    '备用方式：': 'Alternative:',
    '严格确认': 'Strict',
    '安全自动': 'Sandbox Auto',
    '极速放行': 'Turbo Auto',
    '至少保留一个允许使用的 AI 工具': 'Keep at least one allowed AI harness',
    '请先填写成员称呼': 'Please enter a member name',
    '请至少勾选一台要共享的电脑': 'Please select at least one computer to share',
    '自定义密码至少需要 6 位，或留空自动生成': 'Custom password must be at least 6 characters (or leave blank)',
    '该成员当前已暂停，请先点击「恢复」再生成邀请': 'This member is paused. Resume access before generating an invite.',
    '▶️ 已恢复该成员的共享权限': '▶️ Member access resumed',
    '⏸ 已暂停该成员权限并断开在线会话': '⏸ Member paused and active sessions disconnected',
    '⚠️ 该二维码/邀请码已过期，请点击下方重新生成': '⚠️ Invite QR expired — tap New QR Code below',
    '用手机相机或 Safari / Chrome 浏览器': 'your phone camera or Safari / Chrome',
    '扫码即可免输密码直接登录（避免微信内置浏览器拦截麦克风与推送），仅能看到分配给对方的电脑和对话。': 'to sign in without a password (avoid WeChat in-app browser which blocks mic & push); they will only see assigned computers and chats.',
    '挑选任意一台电脑（比如空余的 Mac mini）共享给家人或搭档。': 'Pick any connected computer (such as a clean Mac mini) to share with family or teammates.',
    '每个人的对话、文件和消息提醒都会自动物理隔离开，且完全看不到你其他主力电脑。': 'Chats, files, and push alerts are isolated per member, and your other computers stay completely hidden.',
    '🗑 移除': '🗑 Archive',
    '已移除': 'Archived',
    '历史遗留': 'Legacy Orphan',
    '已移除成员归档': 'Archived Members',
    '♻️ 恢复成员': '♻️ Restore',
    '📥 移交对话给我': '📥 Transfer Chats to Me',
    '📥 认领对话给我': '📥 Claim Chats to Me',
    '🗑 彻底清除': '🗑 Purge Permanently',
    '✅ 历史对话已移交管理员': '✅ Chats transferred to Admin',
    '收起 ▴': 'Hide ▴',
    '展开 ▾': 'Show ▾',
    '移除后对方立即下线，随时可恢复、把历史对话移交给你，或彻底清除不留残留。': 'Removed members lose access immediately. Restore anytime, transfer chats to Admin, or purge permanently.',
    '(未安装)': '(Not installed)',
  });
  registerPatternZhToEn([
    [/^✏️ 编辑共享配置 · (.+)$/, '✏️ Edit Sharing · $1'],
    [/^📱 邀请「(.+)」扫码直登$/, '📱 Invite "$1" via QR'],
    [/^最近活跃 (.+)$/, 'Active $1'],
    [/^(\d+) 条对话 · (\d+) 台设备 · (.+)$/, '$1 chats · $2 devices · $3'],
    [/^⚠️ 电脑「(.+)」需升级端侧程序以启用本地抽屉隔离$/, '⚠️ Upgrade PocketAgents on "$1" to enable local drawer isolation'],
    [/^✅ 已更新「(.+)」的共享配置$/, '✅ Updated sharing config for "$1"'],
    [/^✅ 已添加成员「(.+)」$/, '✅ Added member "$1"'],
    [/^🔄 已更换「(.+)」的新密码并复制到剪贴板（旧设备已全部下线）$/, '🔄 Rotated password for "$1" & copied (old devices signed out)'],
    [/^🗑 已删除成员「(.+)」并回收全部权限$/, '🗑 Deleted member "$1" and revoked access'],
    [/^🗂 已移除「(.+)」并立即下线（可在下方归档中恢复、移交对话或彻底清除）$/, '🗂 Archived "$1" & signed out (restore, transfer chats, or purge below)'],
    [/^♻️ 已恢复成员「(.+)」，原历史对话已重新可见$/, '♻️ Restored "$1" — previous chats are visible again'],
    [/^📥 已将「(.+)」的历史对话移交到管理员列表$/, '📥 Transferred "$1"\'s chats to Admin list'],
    [/^📥 已将「(.+)」的历史对话移交到管理员列表（另有 (\d+) 条命令行对话将在电脑同步后自动迁入）$/, '📥 Transferred "$1"\'s chats to Admin ($2 CLI chats will arrive once computer syncs)'],
    [/^🗑 已彻底清除「(.+)」的归档与历史对话$/, '🗑 Permanently purged "$1" and historical chats'],
    [/^🗂 已移除成员归档 \((\d+)\)$/, '🗂 Archived Members ($1)'],
    [/^已删成员 \(([^)]+)\)$/, 'Deleted member ($1)'],
    [/^(\d+) 位成员 · (\d+) 归档$/, '$1 members · $2 archived'],
    [/^(\d+) 项归档待处理$/, '$1 archived'],
    [/^(\d+) 条保留对话 · 移除于 (.+)$/, '$1 chats · Archived $2'],
    [/^(\d+) 条遗留对话 · 可认领给我或彻底清除$/, '$1 legacy orphan chats · Claim or purge'],
    [/^📋 已复制 (.+) 的专属登录密码$/, '📋 Copied password for $1'],
    [/^📋 已复制免密邀请链接，请用系统浏览器打开！$/, '📋 Copied invite link — open in Safari/Chrome!'],
    [/^📋 已复制访问网址与专属密码，请用系统浏览器打开！$/, '📋 Copied URL & password — open in Safari/Chrome!'],
    [/^📋 已复制免密邀请链接，直接发微信即可！$/, '📋 Copied passwordless invite link — ready to share!'],
    [/^📋 已复制访问网址与专属密码，直接发微信即可！$/, '📋 Copied URL & password — ready to share!'],
    [/^⏳ 有效期剩余 (\d+) 分 (\d+) 秒（一次性扫码有效）$/, '⏳ Expires in $1m $2s (one-time scan)'],
    [/^⏳ 有效期剩余 (\d+) 秒（一次性扫码有效）$/, '⏳ Expires in $1s (one-time scan)'],
    [/^每位成员使用同一个网址 \+ 专属密码\/扫码登录，仅可见你勾选的电脑与自己的对话，隐藏所有管理员设置；共 (\d+) 位成员（(\d+) 位启用中），当前可共享 (\d+) 台电脑。$/, 'Each member signs in on the same URL with their QR or password, seeing only assigned computers and their own chats ($1 members, $2 active, $3 shareable computers).'],
    [/^⚠️ 所选电脑均未安装：(.+)（成员新建任务时将自动隐藏未安装工具）$/, (_, names) => `⚠️ Not installed on any selected computer: ${String(names || '').replace(/、/g, ', ')} (hidden automatically in member New Task sheet)`],
  ]);
}

const HARNESS_CHOICES = [
  { id: 'antigravity-ide', label: 'Antigravity IDE', short: 'Antigravity' },
  { id: 'workbuddy', label: 'WorkBuddy', short: 'WorkBuddy' },
  { id: 'dsh', label: 'DeepSeek Harness (DSH)', short: 'DSH' },
  { id: 'claude', label: 'Claude Code', short: 'Claude' },
  { id: 'codex', label: 'Codex', short: 'Codex' },
];

const PERM_CHOICES = [
  { id: 'strict', label: '🛡️ 严格确认', short: '严格确认', desc: '每次操作前弹出确认框' },
  { id: 'sandbox_auto', label: '⚡ 安全自动（推荐）', short: '安全自动', desc: '仅限成员专属抽屉内读写与查资料自动放行，越界与高危操作一律拦截' },
];

export function getMemberPermLabel(mode = 'sandbox_auto') {
  return PERM_CHOICES.find(p => p.id === mode)?.short || '安全自动';
}

function getAvatarChar(name = '员') {
  const chars = Array.from(String(name || '员').trim());
  return chars[0] || '员';
}

export function createMemberManagementController(deps = {}) {
  ensureMemberI18nRegistered();
  const {
    getHubState = () => ({ hosts: [], members: [] }),
    getLangPref = () => 'zh',
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    fetchState = async () => ({ ok: true }),
    openSheet = () => {},
    closeSheet = () => {},
    invalidateSettingsKey = () => {},
    renderSettingsTab = () => {},
    copyText = () => {},
    showToast = () => {},
    onMemberLogout = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    locationRef = typeof location !== 'undefined' ? location : { origin: '', hostname: '' },
    confirmFn = typeof confirm === 'function' ? confirm : () => true,
  } = deps;

  let editorState = {
    mode: 'create',
    memberId: '',
    name: '',
    allowedHostIds: [],
    allowedHarnesses: ['dsh'],
    permissionMode: 'sandbox_auto',
    password: '',
    submitting: false,
  };

  let inviteState = {
    memberId: '',
    memberName: '',
    code: '',
    expiresAt: 0,
    accessPassword: '',
    lanOrigins: [],
    customOrigin: '',
    loading: false,
  };

  let inviteCountdownTimer = null;
  const revealedPasswordIds = new Set();
  let archivedSectionExpanded = true;

  function clearInviteTimer() {
    if (inviteCountdownTimer) {
      clearInterval(inviteCountdownTimer);
      inviteCountdownTimer = null;
    }
  }

  function getMembersList() {
    const raw = getHubState()?.members;
    return Array.isArray(raw) ? raw : [];
  }

  function getArchivedMembersList() {
    const raw = getHubState()?.archivedMembers;
    return Array.isArray(raw) ? raw : [];
  }

  function getOrphanMembersList() {
    const raw = getHubState()?.orphanMembers;
    return Array.isArray(raw) ? raw : [];
  }

  function toggleArchivedMembersSection() {
    archivedSectionExpanded = !archivedSectionExpanded;
    invalidateSettingsKey();
    renderSettingsTab();
  }

  function getHostsMap() {
    const map = new Map();
    for (const h of getHubState()?.hosts || []) {
      if (h?.hostId) map.set(h.hostId, h);
    }
    return map;
  }

  function resolveInviteBaseOrigin() {
    if (inviteState.customOrigin) {
      return String(inviteState.customOrigin).trim().replace(/\/+$/, '');
    }
    const hostname = String(locationRef?.hostname || '').toLowerCase();
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
    const lanCandidates = Array.isArray(inviteState.lanOrigins) && inviteState.lanOrigins.length > 0
      ? inviteState.lanOrigins
      : (Array.isArray(getHubState()?.lanOrigins) ? getHubState().lanOrigins : []);
    if (isLocalhost && lanCandidates[0]) {
      return String(lanCandidates[0]).replace(/\/+$/, '');
    }
    return String(locationRef?.origin || '').replace(/\/+$/, '');
  }

  function renderSettingsSubpageHtml() {
    const members = getMembersList();
    const hosts = getHubState()?.hosts || [];
    const hostsMap = getHostsMap();
    const activeCount = members.filter(m => m && m.enabled !== false).length;

    const memberCardsHtml = members.length > 0
      ? members.map(m => {
        const enabled = m.enabled !== false;
        const assignedHosts = (m.allowedHostIds || []).map(hid => {
          const h = hostsMap.get(hid);
          const live = h ? isHostLiveOnline(h) : false;
          const needsUpgrade = Boolean(h && live && h.bridgeState && h.bridgeState.supportsMemberIsolation !== true);
          return {
            hostId: hid,
            hostName: h?.hostName || hid,
            live,
            missing: !h,
            needsUpgrade,
          };
        });
        const anyNeedsUpgrade = assignedHosts.some(x => x.needsUpgrade);
        const upgradeTarget = assignedHosts.find(x => x.needsUpgrade);
        const harnessesLabel = (m.allowedHarnesses || ['dsh'])
          .map(hid => HARNESS_CHOICES.find(c => c.id === hid)?.short || hid)
          .join(' · ') || 'DSH';
        const permLabel = getMemberPermLabel(m.permissionMode);
        const isPwdShown = revealedPasswordIds.has(m.id);
        const pwdDisplay = isPwdShown ? m.accessPassword : '••••-••••-••••';
        const lastSeenText = m.lastSeen > 0 ? `最近活跃 ${formatTime(m.lastSeen)}` : '尚未登录';

        return `
          <div class="ios-card" style="padding:14px;margin-bottom:12px;${enabled ? '' : 'opacity:0.75;'}" data-member-card="${esc(m.id)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
                <span style="width:32px;height:32px;border-radius:10px;background:${enabled ? 'var(--primary-soft)' : 'var(--subtle)'};color:${enabled ? 'var(--primary)' : 'var(--muted)'};display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;flex-shrink:0;">
                  ${esc(getAvatarChar(m.name))}
                </span>
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong style="font-size:15px;color:var(--text);word-break:break-word;overflow-wrap:anywhere;">${esc(m.name)}</strong>
                    <span class="settings-mini-tag ${enabled ? 'tone-green' : 'tone-muted'}" style="flex-shrink:0;">${enabled ? '使用中' : '已暂停'}</span>
                  </div>
                  <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                    ${Number(m.sessionCount || 0)} 条对话 · ${Number(m.deviceCount || 0)} 台设备 · ${esc(lastSeenText)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="pill-action-btn primary"
                style="padding:6px 11px;font-size:12px;flex-shrink:0;white-space:nowrap;"
                onclick="openMemberInviteSheet('${escJsStr(m.id)}')"
              >📱 扫码邀请</button>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px;">
              ${assignedHosts.map(ah => `
                <span style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:600;padding:3px 8px;border-radius:999px;background:var(--subtle);border:1px solid var(--border);color:var(--text);max-width:100%;">
                  <span>${ah.missing ? '⚠️' : ah.live ? '🟢' : '⚪'}</span>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ah.hostName)}</span>
                </span>
              `).join('')}
              <span style="font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">
                ⚡ ${esc(harnessesLabel)}
              </span>
              <span style="font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">
                ${esc(permLabel)}
              </span>
            </div>

            ${anyNeedsUpgrade && upgradeTarget ? `
              <div style="margin-bottom:9px;padding:8px 10px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--border);font-size:11.5px;color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span>⚠️ 电脑「${esc(upgradeTarget.hostName)}」需升级端侧程序以启用本地抽屉隔离</span>
                <button type="button" class="pill-action-btn primary" style="padding:4px 9px;font-size:11px;flex-shrink:0;" onclick="upgradeHostTurbo('${escJsStr(upgradeTarget.hostId)}', '${escJsStr(upgradeTarget.hostName)}')">一键升级</button>
              </div>
            ` : ''}

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--subtle);margin-bottom:10px;">
              <div style="min-width:0;flex:1;">
                <div style="font-size:10.5px;color:var(--muted);">专属登录密码（同网址直接登录）</div>
                <div style="font-family:var(--mono);font-size:13px;font-weight:700;color:var(--text);margin-top:2px;letter-spacing:0.6px;word-break:break-all;overflow-wrap:anywhere;">${esc(pwdDisplay)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;white-space:nowrap;" onclick="toggleMemberPasswordReveal('${escJsStr(m.id)}')">${isPwdShown ? '隐藏' : '查看'}</button>
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;white-space:nowrap;" onclick="copyMemberPasswordAction('${escJsStr(m.id)}')">复制</button>
              </div>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="openMemberEditorSheet('${escJsStr(m.id)}')">✏️ 配置电脑/权限</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="rotateMemberPasswordAction('${escJsStr(m.id)}', '${escJsStr(m.name)}')">🔄 换密码</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="toggleMemberEnabledAction('${escJsStr(m.id)}', ${enabled ? 'false' : 'true'})">${enabled ? '⏸ 暂停' : '▶️ 恢复'}</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;color:var(--red);" onclick="deleteMemberAction('${escJsStr(m.id)}', '${escJsStr(m.name)}')">🗑 移除</button>
            </div>
          </div>
        `;
      }).join('')
      : `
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
      `;

    const archivedMembers = getArchivedMembersList();
    const orphanMembers = getOrphanMembersList();
    const totalArchivedCount = archivedMembers.length + orphanMembers.length;
    const archivedCardsHtml = [
      ...archivedMembers.map(am => {
        const archivedHosts = (am.allowedHostIds || []).map(hid => hostsMap.get(hid)?.hostName || hid);
        const archivedWhen = am.archivedAt > 0 ? formatTime(am.archivedAt) : '';
        const transferred = Number(am.transferredToAdminAt) > 0;
        const sampleText = Array.isArray(am.sampleTitles) && am.sampleTitles.length > 0
          ? am.sampleTitles.join(' · ')
          : '';
        return `
          <div class="ios-card" style="padding:12px 14px;margin-bottom:10px;border:1px dashed var(--border);background:var(--surface);" data-archived-member-card="${esc(am.id)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
                <span style="width:30px;height:30px;border-radius:9px;background:var(--subtle);color:var(--muted);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0;">
                  ${esc(getAvatarChar(am.name))}
                </span>
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong style="font-size:14px;color:var(--text);">${esc(am.name)}</strong>
                    <span class="settings-mini-tag tone-muted">已移除</span>
                    ${transferred ? `<span class="settings-mini-tag tone-green">✅ 历史对话已移交管理员</span>` : ''}
                  </div>
                  <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                    ${Number(am.sessionCount || 0)} 条保留对话 · 移除于 ${esc(archivedWhen || '刚刚')}
                  </div>
                </div>
              </div>
            </div>
            ${(archivedHosts.length > 0 || am.workspaceFolderName) ? `
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:7px;">
                ${archivedHosts.map(hn => `<span style="font-size:11px;padding:2px 7px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">💻 ${esc(hn)}</span>`).join('')}
                ${am.workspaceFolderName ? `<span style="font-size:11px;padding:2px 7px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">📁 PocketAgents-Shared/${esc(am.workspaceFolderName)}</span>` : ''}
              </div>
            ` : ''}
            ${sampleText ? `
              <div style="font-size:11.5px;color:var(--text-secondary);background:var(--subtle);padding:6px 9px;border-radius:8px;margin-bottom:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                💬 ${esc(sampleText)}
              </div>
            ` : ''}
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn primary" style="font-size:12px;padding:6px 11px;" onclick="restoreMemberAction('${escJsStr(am.id)}', '${escJsStr(am.name)}')">♻️ 恢复成员</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:6px 11px;" onclick="transferMemberToAdminAction('${escJsStr(am.id)}', '${escJsStr(am.name)}')">📥 移交对话给我</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:6px 11px;color:var(--red);" onclick="purgeMemberAction('${escJsStr(am.id)}', '${escJsStr(am.name)}', '${escJsStr(am.workspaceFolderName || '')}')">🗑 彻底清除</button>
            </div>
          </div>
        `;
      }),
      ...orphanMembers.map(om => {
        const orphanHosts = (om.allowedHostIds || []).map(hid => hostsMap.get(hid)?.hostName || hid);
        const sampleText = Array.isArray(om.sampleTitles) && om.sampleTitles.length > 0
          ? om.sampleTitles.join(' · ')
          : '';
        return `
          <div class="ios-card" style="padding:12px 14px;margin-bottom:10px;border:1px dashed var(--border);background:var(--surface);" data-orphan-member-card="${esc(om.id)}">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
              <span style="width:30px;height:30px;border-radius:9px;background:var(--amber-soft);color:var(--amber);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0;">🗂</span>
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size:14px;color:var(--text);">${esc(om.name)}</strong>
                  <span class="settings-mini-tag tone-muted">历史遗留</span>
                </div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                  ${Number(om.sessionCount || 0)} 条遗留对话 · 可认领给我或彻底清除
                </div>
              </div>
            </div>
            ${orphanHosts.length > 0 ? `
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:7px;">
                ${orphanHosts.map(hn => `<span style="font-size:11px;padding:2px 7px;border-radius:999px;background:var(--subtle);color:var(--text-secondary);">💻 ${esc(hn)}</span>`).join('')}
              </div>
            ` : ''}
            ${sampleText ? `
              <div style="font-size:11.5px;color:var(--text-secondary);background:var(--subtle);padding:6px 9px;border-radius:8px;margin-bottom:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                💬 ${esc(sampleText)}
              </div>
            ` : ''}
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn primary" style="font-size:12px;padding:6px 11px;" onclick="transferMemberToAdminAction('${escJsStr(om.id)}', '${escJsStr(om.name)}')">📥 认领对话给我</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:6px 11px;color:var(--red);" onclick="purgeMemberAction('${escJsStr(om.id)}', '${escJsStr(om.name)}', '')">🗑 彻底清除</button>
            </div>
          </div>
        `;
      }),
    ].join('');

    const archivedSectionHtml = totalArchivedCount > 0 ? `
      <div style="margin-top:16px;" data-archived-members-section="1">
        <button
          type="button"
          onclick="toggleArchivedMembersSection()"
          style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:13px;font-weight:700;cursor:pointer;margin-bottom:${archivedSectionExpanded ? '10px' : '0'};"
        >
          <span>🗂 已移除成员归档 (${totalArchivedCount})</span>
          <span style="font-size:12px;color:var(--muted);">${archivedSectionExpanded ? '收起 ▴' : '展开 ▾'}</span>
        </button>
        ${archivedSectionExpanded ? `
          <div style="font-size:11.5px;color:var(--muted);line-height:1.5;margin:0 4px 10px;">
            移除后对方立即下线，随时可恢复、把历史对话移交给你，或彻底清除不留残留。
          </div>
          ${archivedCardsHtml}
        ` : ''}
      </div>
    ` : '';

    return `
      <div class="ios-card" style="padding:12px 14px;margin-bottom:12px;background:var(--primary-soft);border:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--primary);margin-bottom:4px;">
          🛡️ 共享电脑给他人 · 对话与文件严格隔离
        </div>
        <div style="font-size:12px;color:var(--text-secondary);line-height:1.55;">
          每位成员使用同一个网址 + 专属密码/扫码登录，仅可见你勾选的电脑与自己的对话，隐藏所有管理员设置；共 ${members.length} 位成员（${activeCount} 位启用中），当前可共享 ${hosts.length} 台电脑。
        </div>
      </div>

      ${memberCardsHtml}

      ${members.length > 0 ? `
        <button
          type="button"
          class="primary-block-btn"
          style="margin-top:4px;"
          onclick="openMemberEditorSheet('')"
        >＋ 添加新的共享成员</button>
      ` : ''}

      ${archivedSectionHtml}
    `;
  }

  function toggleMemberPasswordReveal(memberId) {
    if (!memberId) return;
    if (revealedPasswordIds.has(memberId)) revealedPasswordIds.delete(memberId);
    else revealedPasswordIds.add(memberId);
    invalidateSettingsKey();
    renderSettingsTab();
  }

  function copyMemberPasswordAction(memberId) {
    const member = getMembersList().find(m => m.id === memberId);
    if (!member?.accessPassword) return;
    copyText(member.accessPassword, {
      successMessage: `📋 已复制 ${member.name || '成员'} 的专属登录密码`,
      title: '📋 复制成员专属密码',
    });
  }

  function openMemberEditorSheet(memberId = '') {
    const hosts = getHubState()?.hosts || [];
    const existing = memberId ? getMembersList().find(m => m.id === memberId) : null;
    if (existing) {
      const cleanHarnesses = [...(existing.allowedHarnesses || ['dsh'])];
      editorState = {
        mode: 'edit',
        memberId: existing.id,
        name: existing.name || '',
        allowedHostIds: [...(existing.allowedHostIds || [])],
        allowedHarnesses: cleanHarnesses.length > 0 ? cleanHarnesses : ['dsh'],
        permissionMode: existing.permissionMode === 'strict' ? 'strict' : 'sandbox_auto',
        password: '',
        submitting: false,
      };
    } else {
      editorState = {
        mode: 'create',
        memberId: '',
        name: '',
        allowedHostIds: hosts.length === 1 ? [hosts[0].hostId] : [],
        allowedHarnesses: ['dsh'],
        permissionMode: 'sandbox_auto',
        password: '',
        submitting: false,
      };
    }
    renderMemberEditorBody();
    openSheet('memberEditorSheet');
  }

  function renderMemberEditorBody() {
    const body = documentRef?.getElementById('memberEditorBody');
    const titleEl = documentRef?.getElementById('memberEditorTitle');
    if (titleEl) {
      titleEl.textContent = editorState.mode === 'edit'
        ? `✏️ 编辑共享配置 · ${editorState.name}`
        : '＋ 添加共享成员';
    }
    if (!body) return;
    const hosts = getHubState()?.hosts || [];

    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div>
          <div class="form-label" style="margin-bottom:6px;">1. 成员称呼</div>
          <input
            type="text"
            id="memberNameInput"
            class="text-input"
            maxlength="40"
            value="${esc(editorState.name)}"
            placeholder="例如：老婆、老爸、同事小王"
            oninput="onMemberEditorNameInput(this.value)"
            style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:16px;box-sizing:border-box;"
          />
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">2. 选择要共享哪台电脑（可多选，未勾选的电脑对方完全看不到）</div>
          ${hosts.length > 0 ? `
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${hosts.map(h => {
                const checked = editorState.allowedHostIds.includes(h.hostId);
                const live = isHostLiveOnline(h);
                return `
                  <button
                    type="button"
                    onclick="toggleMemberEditorHost('${escJsStr(h.hostId)}')"
                    style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;border-radius:12px;border:1.5px solid ${checked ? 'var(--primary)' : 'var(--border)'};background:${checked ? 'var(--primary-soft)' : 'var(--subtle)'};text-align:left;cursor:pointer;"
                  >
                    <div style="min-width:0;flex:1;">
                      <div style="font-size:14px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        ${live ? '🟢' : '⚪'} ${esc(h.hostName || h.hostId)}
                      </div>
                      <div style="font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        <span>${live ? '在线 · 可随时响应' : '当前离线'}</span> · ${esc(h.hostId)}
                      </div>
                    </div>
                    <span style="font-size:13px;font-weight:800;color:${checked ? 'var(--primary)' : 'var(--muted)'};flex-shrink:0;white-space:nowrap;">
                      ${checked ? '✓ 已选' : '选择'}
                    </span>
                  </button>
                `;
              }).join('')}
            </div>
          ` : `
            <div style="padding:12px;border-radius:10px;background:var(--amber-soft);font-size:12.5px;color:var(--text);">
              ⚠️ 当前暂无已接入电脑，请先在设置页接入一台电脑后再共享。
            </div>
          `}
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">3. 允许使用的 AI 工具（可多选）</div>
          ${(() => {
            const selectedHosts = hosts.filter(h => editorState.allowedHostIds.includes(h.hostId));
            const unavailableSelected = [];
            const chipsHtml = HARNESS_CHOICES.map(ch => {
              const sel = editorState.allowedHarnesses.includes(ch.id);
              const allUnavailable =
                selectedHosts.length > 0 &&
                selectedHosts.every(h => getHostHarnessAvailability(h, ch.id, { isMember: true }) === 'unavailable');
              if (sel && allUnavailable) unavailableSelected.push(ch.label);
              const extraStyle = allUnavailable
                ? (sel
                  ? ' style="border-color:#d97706;background:var(--amber-soft);color:var(--text);"'
                  : ' style="opacity:0.55;"')
                : '';
              const badgeHtml = allUnavailable
                ? ' <span style="font-size:10.5px;opacity:0.85;">(未安装)</span>'
                : '';
              return `
                <button
                  type="button"
                  class="context-chip ${sel ? 'selected' : ''}"${extraStyle}
                  onclick="toggleMemberEditorHarness('${escJsStr(ch.id)}')"
                >${sel ? '✓ ' : ''}${esc(ch.label)}${badgeHtml}</button>
              `;
            }).join('');
            const warnHtml = unavailableSelected.length > 0
              ? `<div style="font-size:11.5px;color:#b45309;background:var(--amber-soft);padding:6px 9px;border-radius:8px;margin-top:6px;">⚠️ 所选电脑均未安装：${esc(unavailableSelected.join('、'))}（成员新建任务时将自动隐藏未安装工具）</div>`
              : '';
            return `<div style="display:flex;flex-wrap:wrap;gap:8px;">${chipsHtml}</div>${warnHtml}`;
          })()}
          <div style="font-size:11px;color:var(--muted);margin-top:5px;">
            注：DSH / Claude / Codex 为独立沙箱隔离；Antigravity IDE 与 WorkBuddy 共用本机桌面端账号，仅在手机端按成员隔离对话与默认文件夹（适合家人共享）。
          </div>
        </div>

        <div>
          <div class="form-label" style="margin-bottom:6px;">4. 默认操作审批档位</div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${PERM_CHOICES.map(pm => {
              const sel = editorState.permissionMode === pm.id;
              return `
                <button
                  type="button"
                  onclick="selectMemberEditorPerm('${escJsStr(pm.id)}')"
                  style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border-radius:10px;border:1.5px solid ${sel ? 'var(--primary)' : 'var(--border)'};background:${sel ? 'var(--primary-soft)' : 'var(--subtle)'};text-align:left;cursor:pointer;"
                >
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:13px;font-weight:700;color:var(--text);">${esc(pm.label)}</div>
                    <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${esc(pm.desc)}</div>
                  </div>
                  <span style="font-size:13px;font-weight:800;color:${sel ? 'var(--primary)' : 'transparent'};flex-shrink:0;">✓</span>
                </button>
              `;
            }).join('')}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:5px;">
            安全提示：若共享电脑使用同一系统账号，彻底的 OS 级隔离建议使用专用干净机器或保持「严格确认」。
          </div>
        </div>

        ${editorState.mode === 'create' ? `
          <div>
            <div class="form-label" style="margin-bottom:6px;">5. 专属登录密码（可选）</div>
            <input
              type="text"
              id="memberPwdInput"
              class="text-input"
              maxlength="64"
              value="${esc(editorState.password)}"
              placeholder="留空将自动生成高强度随机密码"
              oninput="onMemberEditorPwdInput(this.value)"
              style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:16px;font-family:var(--mono);box-sizing:border-box;"
            />
          </div>
        ` : ''}

        <button
          type="button"
          class="primary-block-btn"
          ${editorState.submitting ? 'disabled' : ''}
          onclick="submitMemberEditorForm()"
        >
          ${editorState.submitting
            ? '⏳ 正在保存...'
            : editorState.mode === 'edit'
              ? '✅ 保存共享配置'
              : '✅ 创建并生成扫码邀请'}
        </button>
      </div>
    `;

    const langPref = getLangPref();
    if (langPref === 'en') {
      if (titleEl) applyLangToDom(titleEl, langPref);
      applyLangToDom(body, langPref);
    }
  }

  function onMemberEditorNameInput(val) {
    editorState.name = String(val || '');
  }

  function onMemberEditorPwdInput(val) {
    editorState.password = String(val || '');
  }

  function toggleMemberEditorHost(hostId) {
    if (!hostId) return;
    if (editorState.allowedHostIds.includes(hostId)) {
      editorState.allowedHostIds = editorState.allowedHostIds.filter(id => id !== hostId);
    } else {
      editorState.allowedHostIds = [...editorState.allowedHostIds, hostId];
    }
    renderMemberEditorBody();
  }

  function toggleMemberEditorHarness(harnessId) {
    if (!harnessId) return;
    if (editorState.allowedHarnesses.includes(harnessId)) {
      if (editorState.allowedHarnesses.length <= 1) {
        showToast('至少保留一个允许使用的 AI 工具');
        return;
      }
      editorState.allowedHarnesses = editorState.allowedHarnesses.filter(id => id !== harnessId);
    } else {
      editorState.allowedHarnesses = [...editorState.allowedHarnesses, harnessId];
    }
    renderMemberEditorBody();
  }

  function selectMemberEditorPerm(mode) {
    editorState.permissionMode = mode;
    renderMemberEditorBody();
  }

  async function submitMemberEditorForm() {
    if (editorState.submitting) return;
    const cleanName = String(editorState.name || '').trim();
    if (!cleanName) {
      showToast('请先填写成员称呼');
      return;
    }
    if (!editorState.allowedHostIds.length) {
      showToast('请至少勾选一台要共享的电脑');
      return;
    }
    const cleanPwd = String(editorState.password || '').trim();
    if (editorState.mode === 'create' && cleanPwd && cleanPwd.length < 6) {
      showToast('自定义密码至少需要 6 位，或留空自动生成');
      return;
    }
    editorState.submitting = true;
    renderMemberEditorBody();
    try {
      const isEdit = editorState.mode === 'edit' && editorState.memberId;
      const url = isEdit
        ? `/api/members/${encodeURIComponent(editorState.memberId)}`
        : '/api/members';
      const method = isEdit ? 'PATCH' : 'POST';
      const payload = {
        name: cleanName,
        allowedHostIds: editorState.allowedHostIds,
        allowedHarnesses: editorState.allowedHarnesses,
        permissionMode: editorState.permissionMode,
        ...(isEdit ? {} : cleanPwd ? { password: cleanPwd } : {}),
      };
      const res = await apiFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || '保存失败，请重试'));
        editorState.submitting = false;
        renderMemberEditorBody();
        return;
      }
      editorState.submitting = false;
      closeSheet('memberEditorSheet');
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
      if (isEdit) {
        showToast(`✅ 已更新「${cleanName}」的共享配置`);
      } else {
        showToast(`✅ 已添加成员「${cleanName}」`);
        if (data.member?.id) {
          inviteState = {
            memberId: data.member.id,
            memberName: data.member.name,
            code: data.pairing?.code || '',
            expiresAt: Number(data.pairing?.expiresAt || 0),
            accessPassword: data.member.accessPassword || '',
            lanOrigins: Array.isArray(data.lanOrigins) ? data.lanOrigins : [],
            customOrigin: '',
            loading: false,
          };
          renderMemberInviteBody();
          openSheet('memberInviteSheet');
        }
      }
    } catch (err) {
      showToast('❌ 操作失败：' + (err?.message || err));
      editorState.submitting = false;
      renderMemberEditorBody();
    }
  }

  async function openMemberInviteSheet(memberId) {
    const member = getMembersList().find(m => m.id === memberId);
    if (!member) return;
    if (member.enabled === false) {
      showToast('该成员当前已暂停，请先点击「恢复」再生成邀请');
      return;
    }
    clearInviteTimer();
    inviteState = {
      memberId: member.id,
      memberName: member.name,
      code: '',
      expiresAt: 0,
      accessPassword: member.accessPassword || '',
      lanOrigins: Array.isArray(getHubState()?.lanOrigins) ? getHubState().lanOrigins : [],
      customOrigin: '',
      loading: true,
    };
    renderMemberInviteBody();
    openSheet('memberInviteSheet');
    await regenerateMemberInviteCode(member.id);
  }

  async function regenerateMemberInviteCode(memberId = '') {
    const targetId = memberId || inviteState.memberId;
    if (!targetId) return;
    clearInviteTimer();
    inviteState.loading = true;
    renderMemberInviteBody();
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(targetId)}/pairing`, {
        method: 'POST',
        body: JSON.stringify({ ttlMs: 30 * 60_000 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || '生成邀请码失败'));
        inviteState.loading = false;
        renderMemberInviteBody();
        return;
      }
      inviteState.code = data.code || data.pairing?.code || '';
      inviteState.expiresAt = Number(data.expiresAt || data.pairing?.expiresAt || 0);
      if (Array.isArray(data.lanOrigins) && data.lanOrigins.length > 0) {
        inviteState.lanOrigins = data.lanOrigins;
      }
      inviteState.loading = false;
      renderMemberInviteBody();
    } catch (err) {
      showToast('❌ 生成邀请码失败：' + (err?.message || err));
      inviteState.loading = false;
      renderMemberInviteBody();
    }
  }

  function buildInviteCredsText(baseOrigin, accessPassword) {
    const isEn = getLangPref() === 'en';
    const urlLine = isEn ? `URL: ${baseOrigin}` : `访问网址：${baseOrigin}`;
    const pwdLine = isEn ? `Password: ${accessPassword}` : `专属密码：${accessPassword}`;
    return `${urlLine}\n${pwdLine}`;
  }

  function updateMemberInviteOrigin(nextOrigin = '') {
    inviteState.customOrigin = String(nextOrigin || '').trim();
    const baseOrigin = resolveInviteBaseOrigin();
    const pairUrl = inviteState.code ? `${baseOrigin}/?pair=${encodeURIComponent(inviteState.code)}` : baseOrigin;
    const credsText = buildInviteCredsText(baseOrigin, inviteState.accessPassword || '');
    const qrWrap = documentRef?.getElementById('memberInviteQrWrap');
    if (qrWrap && inviteState.code) {
      qrWrap.innerHTML = renderQrCodeSvg(pairUrl, { sizePx: 196, margin: 2 });
    }
    const copyLinkBtn = documentRef?.getElementById('memberInviteCopyLinkBtn');
    if (copyLinkBtn) {
      copyLinkBtn.setAttribute(
        'onclick',
        `copyCodeText('${escUriJsStr(pairUrl)}', '📋 已复制免密邀请链接，直接发微信即可！')`,
      );
    }
    const copyCredsBtn = documentRef?.getElementById('memberInviteCopyCredsBtn');
    if (copyCredsBtn) {
      copyCredsBtn.setAttribute(
        'onclick',
        `copyCodeText('${escUriJsStr(credsText)}', '📋 已复制访问网址与专属密码，直接发微信即可！')`,
      );
    }
    const altOriginEl = documentRef?.getElementById('memberInviteAltOrigin');
    if (altOriginEl) altOriginEl.textContent = baseOrigin;
  }

  function renderMemberInviteBody() {
    clearInviteTimer();
    const body = documentRef?.getElementById('memberInviteBody');
    const titleEl = documentRef?.getElementById('memberInviteTitle');
    const langPref = getLangPref();
    if (titleEl) {
      titleEl.textContent = `📱 邀请「${inviteState.memberName || '成员'}」扫码直登`;
      if (langPref === 'en') applyLangToDom(titleEl, langPref);
    }
    if (!body) return;
    if (inviteState.loading) {
      body.innerHTML = `<div style="padding:30px;text-align:center;color:var(--muted);">⏳ 正在生成专属免密邀请码...</div>`;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }
    const baseOrigin = resolveInviteBaseOrigin();
    const hostname = String(locationRef?.hostname || '').toLowerCase();
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
    const pairUrl = inviteState.code ? `${baseOrigin}/?pair=${encodeURIComponent(inviteState.code)}` : baseOrigin;
    const credsText = buildInviteCredsText(baseOrigin, inviteState.accessPassword || '');
    const qrSvg = inviteState.code ? renderQrCodeSvg(pairUrl, { sizePx: 196, margin: 2 }) : '';

    const localhostWarnHtml = isLocalhost
      ? `<div style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
           📡 ${baseOrigin !== String(locationRef?.origin || '').replace(/\/+$/, '')
             ? `已自动将扫码地址切换为局域网地址 <code>${esc(baseOrigin)}</code>（避免手机扫 localhost 失败），也可在下方修改为公网域名。`
             : `当前在 <code>${esc(hostname)}</code> 打开，手机无法直连 localhost；请在下方填入公网域名或局域网 IP。`}
         </div>`
      : '';

    body.innerHTML = `
      <div style="text-align:center;">
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;margin-bottom:10px;">
          让 <strong>${esc(inviteState.memberName)}</strong> 用<strong>手机相机或 Safari / Chrome 浏览器</strong>扫码即可免输密码直接登录（避免微信内置浏览器拦截麦克风与推送），仅能看到分配给对方的电脑和对话。
        </div>

        ${localhostWarnHtml}

        <div style="display:flex;align-items:center;gap:6px;margin-bottom:10px;text-align:left;">
          <span style="font-size:11.5px;font-weight:600;color:var(--muted);white-space:nowrap;">扫码网址:</span>
          <input
            id="memberInviteOriginInput"
            type="text"
            value="${esc(baseOrigin)}"
            oninput="updateMemberInviteOrigin(this.value)"
            style="flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:12px;outline:none;"
          />
        </div>

        ${qrSvg ? `
          <div id="memberInviteQrWrap" style="display:flex;justify-content:center;margin-bottom:10px;">
            ${qrSvg}
          </div>
        ` : ''}

        ${inviteState.code ? `
          <div style="margin-bottom:10px;">
            <div style="font-size:11px;color:var(--muted);">6 位一次性邀请码</div>
            <div style="font-family:var(--mono);font-size:22px;font-weight:800;letter-spacing:3px;color:var(--primary);margin-top:2px;">${esc(inviteState.code)}</div>
            <div id="memberInviteCountdown" style="font-size:11.5px;font-weight:600;color:var(--primary);margin-top:4px;"></div>
          </div>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <button
            type="button"
            id="memberInviteCopyLinkBtn"
            class="primary-block-btn"
            onclick="copyCodeText('${escUriJsStr(pairUrl)}', '📋 已复制免密邀请链接，请用系统浏览器打开！')"
          >📋 复制免密邀请链接（请用浏览器打开）</button>
          <div style="display:flex;gap:8px;">
            <button
              type="button"
              id="memberInviteCopyCredsBtn"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="copyCodeText('${escUriJsStr(credsText)}', '📋 已复制访问网址与专属密码，请用系统浏览器打开！')"
            >🔑 复制网址+密码</button>
            <button
              type="button"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="regenerateMemberInviteCode('${escJsStr(inviteState.memberId)}')"
            >🔄 换新二维码</button>
          </div>
        </div>

        <div style="padding:9px 11px;border-radius:10px;background:var(--subtle);text-align:left;font-size:11.5px;color:var(--muted);word-break:break-all;overflow-wrap:anywhere;">
          <div><strong>备用方式：</strong>对方可直接打开 <span id="memberInviteAltOrigin" style="font-family:var(--mono);color:var(--text);">${esc(baseOrigin)}</span> 输入专属密码 <span style="font-family:var(--mono);color:var(--text);font-weight:700;">${esc(inviteState.accessPassword)}</span> 登录。</div>
        </div>
      </div>
    `;

    const updateCountdown = (isTick = false) => {
      const el = documentRef?.getElementById('memberInviteCountdown');
      const sheet = documentRef?.getElementById('memberInviteSheet');
      if (!el || (isTick && sheet && !sheet.classList.contains('open'))) {
        clearInviteTimer();
        return;
      }
      const remainSec = Math.max(0, Math.ceil((Number(inviteState.expiresAt || 0) - Date.now()) / 1000));
      if (remainSec <= 0) {
        el.textContent = '⚠️ 该二维码/邀请码已过期，请点击下方重新生成';
        el.style.color = 'var(--red)';
        clearInviteTimer();
      } else if (remainSec >= 60) {
        const m = Math.floor(remainSec / 60);
        const s = remainSec % 60;
        el.textContent = `⏳ 有效期剩余 ${m} 分 ${s} 秒（一次性扫码有效）`;
        el.style.color = 'var(--primary)';
      } else {
        el.textContent = `⏳ 有效期剩余 ${remainSec} 秒（一次性扫码有效）`;
        el.style.color = 'var(--amber)';
      }
      if (getLangPref() === 'en') applyLangToDom(el, 'en');
    };
    if (inviteState.code && inviteState.expiresAt > 0) {
      updateCountdown(false);
      inviteCountdownTimer = setInterval(() => updateCountdown(true), 1000);
    }

    if (langPref === 'en') {
      applyLangToDom(body, langPref);
    }
  }

  async function toggleMemberEnabledAction(memberId, nextEnabled) {
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: Boolean(nextEnabled) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || '操作失败'));
        return;
      }
      showToast(nextEnabled ? '▶️ 已恢复该成员的共享权限' : '⏸ 已暂停该成员权限并断开在线会话');
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ 操作失败：' + (err?.message || err));
    }
  }

  async function rotateMemberPasswordAction(memberId, memberName) {
    const isEn = getLangPref() === 'en';
    const msg = isEn
      ? `Reset the password for "${memberName || memberId}"?\nAll signed-in devices will be signed out immediately and must re-login with the new password or QR code.`
      : `确定要重置「${memberName || memberId}」的专属密码吗？\n重置后对方之前已登录的手机会立即下线，需要用新密码或新二维码重新登录。`;
    if (!confirmFn(msg)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}/rotate-password`, {
        method: 'POST',
        body: JSON.stringify({ revokeDevices: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || '重置密码失败'));
        return;
      }
      revealedPasswordIds.add(memberId);
      const customToast = `🔄 已更换「${memberName}」的新密码并复制到剪贴板（旧设备已全部下线）`;
      await copyText(data.accessPassword || '', { successMessage: customToast, title: '📋 复制成员新密码' });
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ 重置密码失败：' + (err?.message || err));
    }
  }

  async function deleteMemberAction(memberId, memberName) {
    const isEn = getLangPref() === 'en';
    const confirmMsg = isEn
      ? `Archive shared member "${memberName || memberId}"?\n\nTheir devices will be signed out and password revoked immediately. You can still:\n• Restore the member anytime if removed by mistake\n• Transfer their chat history to your Admin list\n• Permanently purge their record and chats`
      : `确定要移除共享成员「${memberName || memberId}」吗？\n\n移除后对方设备将立即下线、密码立刻失效，账号会收进下方「已移除成员归档」：\n• 手滑误删随时可一键恢复\n• 可将 Ta 的历史对话移交给管理员接管\n• 也可选择彻底清除不留残留`;
    if (!confirmFn(confirmMsg)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || (isEn ? 'Failed to archive member' : '移除失败')));
        return;
      }
      archivedSectionExpanded = true;
      showToast(`🗂 已移除「${memberName}」并立即下线（可在下方归档中恢复、移交对话或彻底清除）`);
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ ' + (isEn ? 'Archive failed: ' : '移除失败：') + (err?.message || err));
    }
  }

  async function restoreMemberAction(memberId, memberName) {
    const isEn = getLangPref() === 'en';
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}/restore`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || (isEn ? 'Failed to restore member' : '恢复失败')));
        return;
      }
      showToast(`♻️ 已恢复成员「${memberName}」，原历史对话已重新可见`);
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ ' + (isEn ? 'Restore failed: ' : '恢复失败：') + (err?.message || err));
    }
  }

  async function transferMemberToAdminAction(memberId, memberName) {
    const isEn = getLangPref() === 'en';
    const confirmMsg = isEn
      ? `Transfer "${memberName || memberId}"'s chat history to Admin?\n\nTheir chats will move into your Admin chat list so you can view, continue, or delete them.`
      : `确定要将「${memberName || memberId}」的历史对话移交给管理员吗？\n\n移交后，Ta 之前的对话会出现在你的管理员对话列表中，你可以继续查看、对话或手动删除。`;
    if (!confirmFn(confirmMsg)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}/transfer-to-admin`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || (isEn ? 'Transfer failed' : '移交失败')));
        return;
      }
      const pendingCli = Number(data.pendingCliTransferCount || 0);
      showToast(
        pendingCli > 0
          ? `📥 已将「${memberName}」的历史对话移交到管理员列表（另有 ${pendingCli} 条命令行对话将在电脑同步后自动迁入）`
          : `📥 已将「${memberName}」的历史对话移交到管理员列表`,
      );
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ ' + (isEn ? 'Transfer failed: ' : '移交失败：') + (err?.message || err));
    }
  }

  async function purgeMemberAction(memberId, memberName, workspaceSlug = '') {
    const isEn = getLangPref() === 'en';
    const confirmMsg = isEn
      ? (workspaceSlug
          ? `Permanently purge "${memberName || memberId}"?\n\n(Note: folder PocketAgents-Shared/${workspaceSlug} stays on disk to prevent accidental data loss; archived profile and isolated chat history will be permanently removed.)`
          : `Permanently purge "${memberName || memberId}"?\n\n(Archived record and isolated chat history will be permanently removed and cannot be undone.)`)
      : (workspaceSlug
          ? `确定要彻底清除「${memberName || memberId}」吗？\n\n（注：电脑硬盘上的专属文件夹 PocketAgents-Shared/${workspaceSlug} 默认保留以防误删；对话记录和隔离抽屉将被彻底清理，不可恢复。）`
          : `确定要彻底清除「${memberName || memberId}」吗？\n\n（清理后归档记录与历史隔离对话将彻底清除，不可恢复。）`);
    if (!confirmFn(confirmMsg)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}/purge`, {
        method: 'POST',
        body: JSON.stringify({ deleteWorkspaceFiles: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || (isEn ? 'Purge failed' : '清除失败')));
        return;
      }
      showToast(`🗑 已彻底清除「${memberName}」的归档与历史对话`);
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ ' + (isEn ? 'Purge failed: ' : '清除失败：') + (err?.message || err));
    }
  }

  function logoutCurrentMember() {
    const isEn = getLangPref() === 'en';
    if (!confirmFn(isEn ? 'Sign out of this account?' : '确定要退出当前登录吗？')) return;
    onMemberLogout();
  }

  return {
    renderSettingsSubpageHtml,
    toggleMemberPasswordReveal,
    copyMemberPasswordAction,
    openMemberEditorSheet,
    onMemberEditorNameInput,
    onMemberEditorPwdInput,
    toggleMemberEditorHost,
    toggleMemberEditorHarness,
    selectMemberEditorPerm,
    submitMemberEditorForm,
    openMemberInviteSheet,
    regenerateMemberInviteCode,
    updateMemberInviteOrigin,
    toggleMemberEnabledAction,
    rotateMemberPasswordAction,
    deleteMemberAction,
    restoreMemberAction,
    transferMemberToAdminAction,
    purgeMemberAction,
    toggleArchivedMembersSection,
    logoutCurrentMember,
  };
}
