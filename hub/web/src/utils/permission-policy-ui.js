export const WEB_PERMISSION_MODES = ['strict', 'sandbox_auto', 'turbo'];

export const PERMISSION_MODE_META = {
  strict: {
    mode: 'strict',
    icon: '🛡️',
    shortLabel: '严格',
    label: '严格审批',
    pillText: '🛡️ 严格',
    fullLabel: '🛡️ 严格审批',
    toneClass: 'tone-strict',
    desc: '所有需要授权的命令与敏感改写都会弹手机确认，最安全。',
  },
  sandbox_auto: {
    mode: 'sandbox_auto',
    icon: '⚡',
    shortLabel: '沙箱自动',
    label: '沙箱自动',
    pillText: '⚡ 沙箱自动',
    fullLabel: '⚡ 沙箱自动',
    toneClass: 'tone-auto',
    desc: '项目内读文件、改代码与跑测试自动放行；联网、越出项目目录或高危命令仍弹手机确认。',
  },
  turbo: {
    mode: 'turbo',
    icon: '🚀',
    shortLabel: '全自动',
    label: '全自动',
    pillText: '🚀 全自动',
    fullLabel: '🚀 全自动',
    toneClass: 'tone-turbo',
    desc: '该范围下的工具操作全部免审批自动执行（多选题/人工决策弹窗仍会问你）。',
  },
};

export function normalizeWebPermissionMode(raw, { allowInherit = false, fallback = 'strict' } = {}) {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (allowInherit && (clean === '' || clean === 'inherit' || clean === 'default' || clean === 'follow')) {
    return 'inherit';
  }
  if (clean === 'strict' || clean === 'sandbox_auto' || clean === 'turbo') return clean;
  return allowInherit ? 'inherit' : fallback;
}

export function normalizeWebHarnessKey(raw = '') {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'antigravity' || clean === 'agy' || clean === 'agy-ide' || clean === 'antigravity-ide') {
    return 'antigravity-ide';
  }
  if (clean === 'claude' || clean === 'claude-code') return 'claude';
  if (clean === 'codex' || clean === 'codex-cli') return 'codex';
  if (clean === 'workbuddy' || clean === 'codebuddy' || clean === 'wb') return 'workbuddy';
  if (clean === 'dsh' || clean === 'dsh-acp') return 'dsh';
  return clean;
}

export function normalizeWebConversationKey(conversationId = '', harness = '') {
  const raw = String(conversationId ?? '').trim();
  if (!raw) return '';
  const hk = normalizeWebHarnessKey(harness);
  if (/^(?:agy-ide|codex|claude|workbuddy|wb|doubao):/.test(raw)) {
    return raw.startsWith('wb:') ? `workbuddy:${raw.slice(3)}` : raw;
  }
  if (hk === 'antigravity-ide') return `agy-ide:${raw}`;
  if (hk === 'codex') return `codex:${raw}`;
  if (hk === 'claude') return `claude:${raw}`;
  if (hk === 'workbuddy') return `workbuddy:${raw}`;
  return raw;
}

export function getPermissionModeMeta(mode = 'strict') {
  const clean = normalizeWebPermissionMode(mode, { fallback: 'strict' });
  return PERMISSION_MODE_META[clean] || PERMISSION_MODE_META.strict;
}

export function getHarnessDisplayName(harness = '') {
  const hk = normalizeWebHarnessKey(harness);
  if (hk === 'antigravity-ide') return 'Antigravity';
  if (hk === 'codex') return 'Codex';
  if (hk === 'claude') return 'Claude Code';
  if (hk === 'workbuddy') return 'WorkBuddy';
  if (hk === 'dsh') return 'DSH';
  return String(harness || 'AI');
}

export function formatAlwaysAllowFamilyLabel(familyKey = '') {
  const raw = String(familyKey || '').trim();
  if (raw.startsWith('cmd:')) return raw.slice(4);
  if (raw.startsWith('tool:')) return raw.slice(5);
  if (raw.startsWith('mcp:')) return raw.slice(4);
  return raw;
}

export function resolveWebEffectivePermissionPolicy(policy = null, { harness = '', conversationId = '' } = {}) {
  const safe = policy && typeof policy === 'object' ? policy : {};
  const hk = normalizeWebHarnessKey(harness);
  const convKey = normalizeWebConversationKey(conversationId, hk);
  const rawKey = String(conversationId || '').trim();
  const hostDefault = normalizeWebPermissionMode(safe.defaultMode, { fallback: 'strict' });
  const harnesses = safe.harnesses && typeof safe.harnesses === 'object' ? safe.harnesses : {};
  const conversations = safe.conversations && typeof safe.conversations === 'object' ? safe.conversations : {};

  const harnessModeRaw = hk && harnesses[hk] ? normalizeWebPermissionMode(harnesses[hk], { allowInherit: true }) : 'inherit';
  const harnessMode = harnessModeRaw !== 'inherit' ? harnessModeRaw : null;

  const convEntry = (convKey && conversations[convKey]) || (rawKey && conversations[rawKey]) || null;
  const convModeRaw = convEntry?.mode ? normalizeWebPermissionMode(convEntry.mode, { allowInherit: true }) : 'inherit';
  const conversationMode = convModeRaw !== 'inherit' ? convModeRaw : null;
  const alwaysAllowFamilies = Array.isArray(convEntry?.alwaysAllowFamilies) ? [...convEntry.alwaysAllowFamilies] : [];

  let mode = hostDefault;
  let source = 'default';
  if (harnessMode) {
    mode = harnessMode;
    source = 'harness';
  }
  if (conversationMode) {
    mode = conversationMode;
    source = 'conversation';
  }

  return {
    mode,
    source,
    hostDefault,
    harnessMode,
    conversationMode,
    inheritedMode: harnessMode || hostDefault,
    inheritedSource: harnessMode ? 'harness' : 'default',
    alwaysAllowFamilies,
    harnessKey: hk,
    conversationKey: convKey || rawKey,
    meta: getPermissionModeMeta(mode),
  };
}

export function getHostPolicyHarnesses(host = null) {
  const bridge = host?.bridgeState || {};
  const detected = Array.isArray(bridge.harnesses) ? bridge.harnesses : [];
  const agySt = bridge.antigravityStatus || null;
  const hasWorkBuddy = detected.some(
    ad => normalizeWebHarnessKey(ad?.id) === 'workbuddy' && (ad.installed || ad.hasBinary),
  );
  const list = [
    {
      id: 'antigravity-ide',
      label: 'Antigravity',
      hint: agySt?.mode === 'connect-rpc'
        ? 'Connect-RPC 实时直连'
        : agySt?.mode === 'acp'
          ? '官方 agy ACP 直连'
          : '桌面端 / ACP',
    },
    {
      id: 'codex',
      label: 'Codex',
      hint: 'app-server 审批联动',
    },
    {
      id: 'claude',
      label: 'Claude Code',
      hint: 'Permission Hook + CLI',
    },
    {
      id: 'dsh',
      label: 'DSH',
      hint: 'DSH ACP 审批联动',
    },
  ];
  if (hasWorkBuddy) {
    list.push({
      id: 'workbuddy',
      label: 'WorkBuddy',
      hint: 'ACP 审批联动',
    });
  }
  return list;
}

export function applyOptimisticPermissionPolicy(prevPolicy = null, cmd = {}, now = Date.now()) {
  const base = prevPolicy && typeof prevPolicy === 'object'
    ? {
      version: prevPolicy.version || 1,
      updatedAt: now,
      defaultMode: normalizeWebPermissionMode(prevPolicy.defaultMode, { fallback: 'strict' }),
      harnesses: { ...(prevPolicy.harnesses || {}) },
      conversations: Object.fromEntries(
        Object.entries(prevPolicy.conversations || {}).map(([k, v]) => [
          k,
          {
            ...(v?.mode ? { mode: v.mode } : {}),
            alwaysAllowFamilies: Array.isArray(v?.alwaysAllowFamilies) ? [...v.alwaysAllowFamilies] : [],
            updatedAt: Number(v?.updatedAt || now),
          },
        ]),
      ),
      recentAutoApproved: Array.isArray(prevPolicy.recentAutoApproved) ? [...prevPolicy.recentAutoApproved] : [],
    }
    : {
      version: 1,
      updatedAt: now,
      defaultMode: 'strict',
      harnesses: {},
      conversations: {},
      recentAutoApproved: [],
    };

  const scope = String(cmd?.scope || '').trim().toLowerCase();
  if (scope === 'host' || scope === 'default') {
    base.defaultMode = normalizeWebPermissionMode(cmd.mode, { fallback: base.defaultMode });
  } else if (scope === 'harness' || scope === 'tool') {
    const hk = normalizeWebHarnessKey(cmd.harness);
    const mode = normalizeWebPermissionMode(cmd.mode, { allowInherit: true });
    if (hk) {
      if (mode === 'inherit') delete base.harnesses[hk];
      else base.harnesses[hk] = mode;
    }
  } else if (scope === 'conversation' || scope === 'session') {
    const ck = normalizeWebConversationKey(cmd.conversationId || cmd.agentId, cmd.harness);
    const mode = normalizeWebPermissionMode(cmd.mode, { allowInherit: true });
    if (ck) {
      const cur = base.conversations[ck] || { alwaysAllowFamilies: [] };
      if (mode === 'inherit') {
        delete cur.mode;
        if (!cur.alwaysAllowFamilies || cur.alwaysAllowFamilies.length === 0) {
          delete base.conversations[ck];
        } else {
          cur.updatedAt = now;
          base.conversations[ck] = cur;
        }
      } else {
        base.conversations[ck] = {
          ...cur,
          mode,
          alwaysAllowFamilies: Array.isArray(cur.alwaysAllowFamilies) ? cur.alwaysAllowFamilies : [],
          updatedAt: now,
        };
      }
    }
  } else if (scope === 'clear_always_allow') {
    const ck = normalizeWebConversationKey(cmd.conversationId || cmd.agentId, cmd.harness);
    const fam = String(cmd.familyKey || '').trim();
    if (ck && base.conversations[ck]) {
      const cur = base.conversations[ck];
      cur.alwaysAllowFamilies = fam
        ? (cur.alwaysAllowFamilies || []).filter(x => x !== fam)
        : [];
      if (!cur.mode && cur.alwaysAllowFamilies.length === 0) {
        delete base.conversations[ck];
      } else {
        cur.updatedAt = now;
      }
    }
  }
  return base;
}
