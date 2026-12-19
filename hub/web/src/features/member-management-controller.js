import { esc, escJsStr, escUriJsStr, formatTime } from '../utils/format.ts';
import { renderQrCodeSvg } from '../utils/qrcode.js';
import { isHostLiveOnline } from '../utils/session-labels.js';
import { applyLangToDom } from '../utils/i18n.js';

const HARNESS_CHOICES = [
  { id: 'dsh', label: 'DeepSeek Harness (DSH)', short: 'DSH' },
  { id: 'claude', label: 'Claude Code', short: 'Claude' },
  { id: 'codex', label: 'Codex', short: 'Codex' },
  { id: 'workbuddy', label: 'WorkBuddy', short: 'WorkBuddy' },
];

const PERM_CHOICES = [
  { id: 'strict', label: '🛡️ 严格确认', short: '严格确认', desc: '每次操作前弹出确认框' },
  { id: 'sandbox_auto', label: '⚡ 安全自动（推荐）', short: '安全自动', desc: '工作区内读写与查资料自动放行，高危操作仍拦住' },
  { id: 'turbo', label: '🚀 极速放行', short: '极速放行', desc: '基本不弹确认框（仅适合无重要资料的专用机）' },
];

export function getMemberPermLabel(mode = 'sandbox_auto') {
  return PERM_CHOICES.find(p => p.id === mode)?.short || '安全自动';
}

export function createMemberManagementController(deps = {}) {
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
    locationRef = typeof location !== 'undefined' ? location : { origin: '' },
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
    loading: false,
  };

  const revealedPasswordIds = new Set();

  function getMembersList() {
    const raw = getHubState()?.members;
    return Array.isArray(raw) ? raw : [];
  }

  function getHostsMap() {
    const map = new Map();
    for (const h of getHubState()?.hosts || []) {
      if (h?.hostId) map.set(h.hostId, h);
    }
    return map;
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
          .join(' · ');
        const permLabel = getMemberPermLabel(m.permissionMode);
        const isPwdShown = revealedPasswordIds.has(m.id);
        const pwdDisplay = isPwdShown ? m.accessPassword : '••••-••••-••••';
        const lastSeenText = m.lastSeen > 0 ? `最近活跃 ${formatTime(m.lastSeen)}` : '尚未登录';

        return `
          <div class="ios-card" style="padding:14px;margin-bottom:12px;${enabled ? '' : 'opacity:0.75;'}" data-member-card="${esc(m.id)}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                <span style="width:32px;height:32px;border-radius:10px;background:${enabled ? 'var(--primary-soft)' : 'var(--subtle)'};color:${enabled ? 'var(--primary)' : 'var(--muted)'};display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;flex-shrink:0;">
                  ${esc((m.name || '员').slice(0, 1))}
                </span>
                <div style="min-width:0;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong style="font-size:15px;color:var(--text);">${esc(m.name)}</strong>
                    <span class="settings-mini-tag ${enabled ? 'tone-green' : 'tone-muted'}">${enabled ? '使用中' : '已暂停'}</span>
                  </div>
                  <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                    ${Number(m.sessionCount || 0)} 条对话 · ${Number(m.deviceCount || 0)} 台设备 · ${esc(lastSeenText)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                class="pill-action-btn primary"
                style="padding:6px 11px;font-size:12px;flex-shrink:0;"
                onclick="openMemberInviteSheet('${escJsStr(m.id)}')"
              >📱 扫码邀请</button>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px;">
              ${assignedHosts.map(ah => `
                <span style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:600;padding:3px 8px;border-radius:999px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
                  <span>${ah.missing ? '⚠️' : ah.live ? '🟢' : '⚪'}</span>
                  <span>${esc(ah.hostName)}</span>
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
                <button type="button" class="pill-action-btn primary" style="padding:4px 9px;font-size:11px;" onclick="upgradeHostTurbo('${escJsStr(upgradeTarget.hostId)}', '${escJsStr(upgradeTarget.hostName)}')">一键升级</button>
              </div>
            ` : ''}

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--subtle);margin-bottom:10px;">
              <div style="min-width:0;">
                <div style="font-size:10.5px;color:var(--muted);">专属登录密码（同网址直接登录）</div>
                <div style="font-family:var(--mono);font-size:13px;font-weight:700;color:var(--text);margin-top:2px;letter-spacing:0.6px;">${esc(pwdDisplay)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;" onclick="toggleMemberPasswordReveal('${escJsStr(m.id)}')">${isPwdShown ? '隐藏' : '查看'}</button>
                <button type="button" class="pill-action-btn" style="padding:4px 8px;font-size:11.5px;" onclick="copyCodeText('${escUriJsStr(m.accessPassword || '')}', '📋 已复制 ${escJsStr(m.name)} 的专属登录密码')">复制</button>
              </div>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="openMemberEditorSheet('${escJsStr(m.id)}')">✏️ 配置电脑/权限</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="rotateMemberPasswordAction('${escJsStr(m.id)}', '${escJsStr(m.name)}')">🔄 换密码</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;" onclick="toggleMemberEnabledAction('${escJsStr(m.id)}', ${enabled ? 'false' : 'true'})">${enabled ? '⏸ 暂停' : '▶️ 恢复'}</button>
              <button type="button" class="pill-action-btn" style="font-size:12px;padding:5px 10px;color:var(--red);" onclick="deleteMemberAction('${escJsStr(m.id)}', '${escJsStr(m.name)}')">🗑 删除</button>
            </div>
          </div>
        `;
      }).join('')
      : `
        <div class="ios-card" style="padding:22px 16px;text-align:center;">
          <div style="font-size:28px;margin-bottom:8px;">👨‍👩‍👧‍👦</div>
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">还没有添加共享成员</div>
          <div style="font-size:12.5px;color:var(--muted);line-height:1.55;margin-bottom:14px;">
            挑选任意一台电脑（比如空余的 Mac mini）共享给家人或搭档。<br/>
            每个人的对话、文件和消息提醒都会自动物理隔离开，且完全看不到你其他主力电脑。
          </div>
          <button
            type="button"
            class="primary-block-btn"
            style="max-width:260px;margin:0 auto;"
            onclick="openMemberEditorSheet('')"
          >＋ 添加第一位共享成员</button>
        </div>
      `;

    return `
      <div class="ios-card" style="padding:12px 14px;margin-bottom:12px;background:var(--primary-soft);border:1px solid var(--border);">
        <div style="font-size:13px;font-weight:700;color:var(--primary);margin-bottom:4px;">
          🛡️ 共享电脑给他人 · 对话与文件严格隔离
        </div>
        <div style="font-size:12px;color:var(--text-secondary);line-height:1.55;">
          每位成员使用<strong>同一个网址</strong> + <strong>专属密码/扫码</strong>登录，仅可见你勾选的电脑与她自己的对话，隐藏所有管理员设置；共 ${members.length} 位成员（${activeCount} 位启用中），当前可共享 ${hosts.length} 台电脑。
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
    `;
  }

  function toggleMemberPasswordReveal(memberId) {
    if (!memberId) return;
    if (revealedPasswordIds.has(memberId)) revealedPasswordIds.delete(memberId);
    else revealedPasswordIds.add(memberId);
    invalidateSettingsKey();
    renderSettingsTab();
  }

  function openMemberEditorSheet(memberId = '') {
    const hosts = getHubState()?.hosts || [];
    const existing = memberId ? getMembersList().find(m => m.id === memberId) : null;
    if (existing) {
      editorState = {
        mode: 'edit',
        memberId: existing.id,
        name: existing.name || '',
        allowedHostIds: [...(existing.allowedHostIds || [])],
        allowedHarnesses: [...(existing.allowedHarnesses || ['dsh'])],
        permissionMode: existing.permissionMode || 'sandbox_auto',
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
            style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:14px;box-sizing:border-box;"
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
                    <div style="min-width:0;">
                      <div style="font-size:14px;font-weight:700;color:var(--text);">
                        ${live ? '🟢' : '⚪'} ${esc(h.hostName || h.hostId)}
                      </div>
                      <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                        ${live ? '在线 · 可随时响应' : '当前离线'} · ${esc(h.hostId)}
                      </div>
                    </div>
                    <span style="font-size:13px;font-weight:800;color:${checked ? 'var(--primary)' : 'var(--muted)'};">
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
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${HARNESS_CHOICES.map(ch => {
              const sel = editorState.allowedHarnesses.includes(ch.id);
              return `
                <button
                  type="button"
                  class="context-chip ${sel ? 'selected' : ''}"
                  onclick="toggleMemberEditorHarness('${escJsStr(ch.id)}')"
                >${sel ? '✓ ' : ''}${esc(ch.label)}</button>
              `;
            }).join('')}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:5px;">
            注：Antigravity IDE 强绑定桌面本机账号，默认仅限主账号使用，不向成员开放。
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
                  <div>
                    <div style="font-size:13px;font-weight:700;color:var(--text);">${esc(pm.label)}</div>
                    <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">${esc(pm.desc)}</div>
                  </div>
                  <span style="font-size:13px;font-weight:800;color:${sel ? 'var(--primary)' : 'transparent'};">✓</span>
                </button>
              `;
            }).join('')}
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
              style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:14px;font-family:var(--mono);box-sizing:border-box;"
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
            expiresAt: data.pairing?.expiresAt || 0,
            accessPassword: data.member.accessPassword || '',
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
    inviteState = {
      memberId: member.id,
      memberName: member.name,
      code: '',
      expiresAt: 0,
      accessPassword: member.accessPassword || '',
      loading: true,
    };
    renderMemberInviteBody();
    openSheet('memberInviteSheet');
    await regenerateMemberInviteCode(member.id);
  }

  async function regenerateMemberInviteCode(memberId = '') {
    const targetId = memberId || inviteState.memberId;
    if (!targetId) return;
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
      inviteState.loading = false;
      renderMemberInviteBody();
    } catch (err) {
      showToast('❌ 生成邀请码失败：' + (err?.message || err));
      inviteState.loading = false;
      renderMemberInviteBody();
    }
  }

  function renderMemberInviteBody() {
    const body = documentRef?.getElementById('memberInviteBody');
    const titleEl = documentRef?.getElementById('memberInviteTitle');
    if (titleEl) {
      titleEl.textContent = `📱 邀请「${inviteState.memberName || '成员'}」扫码直登`;
    }
    if (!body) return;
    if (inviteState.loading) {
      body.innerHTML = `<div style="padding:30px;text-align:center;color:var(--muted);">⏳ 正在生成专属免密邀请码...</div>`;
      return;
    }
    const baseOrigin = String(locationRef?.origin || '').replace(/\/+$/, '');
    const pairUrl = inviteState.code ? `${baseOrigin}/?pair=${encodeURIComponent(inviteState.code)}` : baseOrigin;
    const remainMin = inviteState.expiresAt > Date.now()
      ? Math.max(1, Math.ceil((inviteState.expiresAt - Date.now()) / 60_000))
      : 30;
    const qrSvg = inviteState.code ? renderQrCodeSvg(pairUrl, { size: 196, margin: 2 }) : '';

    body.innerHTML = `
      <div style="text-align:center;">
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;margin-bottom:12px;">
          让 <strong>${esc(inviteState.memberName)}</strong> 微信或手机相机扫一扫即可免输密码直接登录，并添加到手机主屏幕。<br/>
          该邀请链接<strong>一次性有效（${remainMin} 分钟内）</strong>，仅能看到分配给她的电脑和对话。
        </div>

        ${qrSvg ? `
          <div style="display:inline-block;padding:12px;border-radius:16px;background:#ffffff;border:1px solid var(--border);box-shadow:0 4px 16px rgba(15,23,42,0.06);margin-bottom:12px;">
            ${qrSvg}
          </div>
        ` : ''}

        ${inviteState.code ? `
          <div style="margin-bottom:12px;">
            <div style="font-size:11px;color:var(--muted);">6 位一次性邀请码</div>
            <div style="font-family:var(--mono);font-size:22px;font-weight:800;letter-spacing:3px;color:var(--primary);margin-top:2px;">${esc(inviteState.code)}</div>
          </div>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <button
            type="button"
            class="primary-block-btn"
            onclick="copyCodeText('${escUriJsStr(pairUrl)}', '📋 已复制免密邀请链接，直接发微信即可！')"
          >📋 复制免密邀请链接（推荐发微信）</button>
          <div style="display:flex;gap:8px;">
            <button
              type="button"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="copyCodeText('${escUriJsStr(`网址：${baseOrigin}\n专属密码：${inviteState.accessPassword}`)}', '📋 已复制网址与专属密码')"
            >🔑 复制网址+密码</button>
            <button
              type="button"
              class="pill-action-btn"
              style="flex:1;padding:8px 10px;font-size:12.5px;"
              onclick="regenerateMemberInviteCode('${escJsStr(inviteState.memberId)}')"
            >🔄 换新二维码</button>
          </div>
        </div>

        <div style="padding:9px 11px;border-radius:10px;background:var(--subtle);text-align:left;font-size:11.5px;color:var(--muted);">
          <div><strong>备用方式：</strong>对方也可以直接打开 <span style="font-family:var(--mono);color:var(--text);">${esc(baseOrigin)}</span> 输入专属密码 <span style="font-family:var(--mono);color:var(--text);font-weight:700;">${esc(inviteState.accessPassword)}</span> 登录。</div>
        </div>
      </div>
    `;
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
    if (!confirmFn(`确定要重置「${memberName || memberId}」的专属密码吗？\n重置后她之前已登录的手机会立即下线，需要用新密码或新二维码重新登录。`)) {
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
      copyText(data.accessPassword || '');
      showToast(`🔄 已更换「${memberName}」的新密码并复制到剪贴板（旧设备已全部下线）`);
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ 重置密码失败：' + (err?.message || err));
    }
  }

  async function deleteMemberAction(memberId, memberName) {
    if (!confirmFn(`确定要删除共享成员「${memberName || memberId}」吗？\n删除后将立即吊销她的全部登录权限（本地隔离文件夹会保留在电脑硬盘上以便备份）。`)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/members/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast('❌ ' + (data?.error || '删除失败'));
        return;
      }
      showToast(`🗑 已删除成员「${memberName}」并回收全部权限`);
      invalidateSettingsKey();
      await fetchState({ forceFresh: true });
      renderSettingsTab();
    } catch (err) {
      showToast('❌ 删除失败：' + (err?.message || err));
    }
  }

  function logoutCurrentMember() {
    if (!confirmFn('确定要退出当前登录吗？')) return;
    onMemberLogout();
  }

  return {
    renderSettingsSubpageHtml,
    toggleMemberPasswordReveal,
    openMemberEditorSheet,
    onMemberEditorNameInput,
    onMemberEditorPwdInput,
    toggleMemberEditorHost,
    toggleMemberEditorHarness,
    selectMemberEditorPerm,
    submitMemberEditorForm,
    openMemberInviteSheet,
    regenerateMemberInviteCode,
    toggleMemberEnabledAction,
    rotateMemberPasswordAction,
    deleteMemberAction,
    logoutCurrentMember,
  };
}
