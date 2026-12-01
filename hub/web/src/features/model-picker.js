import { esc, escJsStr } from '../utils/format.ts';

export const FALLBACK_MODEL_CATALOG = {
  'antigravity-ide': {
    defaultModel: 'MODEL_PLACEHOLDER_M532',
    defaultLabel: 'Gemini 4 Neon (High)',
    models: [
      { value: 'MODEL_PLACEHOLDER_M532', alias: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      { value: 'MODEL_PLACEHOLDER_M535', alias: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
      { value: 'MODEL_PLACEHOLDER_M533', alias: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M534', alias: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
      { value: 'MODEL_PLACEHOLDER_M427', alias: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
      { value: 'MODEL_PLACEHOLDER_M437', alias: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M438', alias: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
      { value: 'MODEL_PLACEHOLDER_M417', alias: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
      { value: 'MODEL_PLACEHOLDER_M418', alias: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M419', alias: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
      { value: 'MODEL_PLACEHOLDER_M525', alias: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
      { value: 'MODEL_PLACEHOLDER_M528', alias: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
      { value: 'MODEL_PLACEHOLDER_M526', alias: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M527', alias: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
      { value: 'MODEL_PLACEHOLDER_M537', alias: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
      { value: 'MODEL_PLACEHOLDER_M667', alias: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
      { value: 'MODEL_PLACEHOLDER_M681', alias: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
      { value: 'MODEL_PLACEHOLDER_M318', alias: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
      { value: 'MODEL_PLACEHOLDER_M319', alias: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M320', alias: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
      { value: 'MODEL_PLACEHOLDER_M402', alias: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
      { value: 'MODEL_PLACEHOLDER_M401', alias: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M400', alias: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
      { value: 'MODEL_PLACEHOLDER_M405', alias: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
      { value: 'MODEL_PLACEHOLDER_M404', alias: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
      { value: 'MODEL_PLACEHOLDER_M403', alias: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
      { value: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM', alias: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
    ],
  },
  dsh: {
    defaultLabel: 'DeepSeek 默认模型',
    models: [
      { value: 'deepseek-account::deepseek-flash::high', label: 'DeepSeek Flash (High 深度思考)' },
      { value: 'deepseek-account::deepseek-flash::medium', label: 'DeepSeek Flash (Medium 均衡)' },
      { value: 'deepseek-account::deepseek-flash::low', label: 'DeepSeek Flash (Low 极速)' },
      { value: 'deepseek-account::deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)' },
      { value: 'deepseek-account::deepseek-chat', label: 'DeepSeek V3 (Chat)' },
    ],
  },
  claude: {
    defaultLabel: 'Claude Sonnet (默认)',
    models: [
      { value: 'sonnet', label: 'Claude Sonnet (均衡推荐)' },
      { value: 'opus', label: 'Claude Opus (深度推理)' },
      { value: 'haiku', label: 'Claude Haiku (极速轻量)' },
    ],
  },
  codex: {
    defaultLabel: 'GPT-5.5 (默认)',
    models: [
      { value: 'gpt-5.5', label: 'GPT-5.5' },
      { value: 'gpt-5.4', label: 'GPT-5.4' },
      { value: 'gpt-5.4-mini', label: 'GPT-5.4-Mini' },
      { value: 'gpt-5.3-codex', label: 'GPT-5.3-Codex' },
      { value: 'o3', label: 'o3 (深度推理)' },
      { value: 'o4-mini', label: 'o4-mini (快速)' },
    ],
  },
  workbuddy: {
    defaultLabel: 'DeepSeek V3.1 (WorkBuddy 默认)',
    models: [
      { value: 'deepseek-v3.1', label: 'DeepSeek V3.1 (WorkBuddy)' },
      { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
      { value: 'gpt-5.4', label: 'GPT-5.4' },
      { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { value: 'hunyuan-turbos', label: 'Hunyuan TurboS' },
    ],
  },
};

export function isLegacyStaticAgyFallback(remoteCat, host) {
  const models = remoteCat?.models;
  if (!Array.isArray(models) || models.length !== 13) return false;
  if (
    models[0]?.value !== 'MODEL_PLACEHOLDER_M417' ||
    models[6]?.value !== 'MODEL_PLACEHOLDER_M402' ||
    models[12]?.value !== 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM'
  ) {
    return false;
  }
  const agyTasks = (host?.bridgeState?.tasks || []).filter(t => t.harness === 'antigravity-ide');
  return !agyTasks.some(t => Boolean(t.hasLiveSummary));
}

export function getHarnessModelCatalog(host, harness = 'dsh') {
  const hKey = harness || 'dsh';
  const remoteCat = host?.bridgeState?.modelCatalog?.[hKey];
  const fallback = FALLBACK_MODEL_CATALOG[hKey] || FALLBACK_MODEL_CATALOG.dsh;
  if (remoteCat && Array.isArray(remoteCat.models) && remoteCat.models.length > 0) {
    if (hKey === 'antigravity-ide' && isLegacyStaticAgyFallback(remoteCat, host)) {
      return fallback;
    }
    return {
      defaultModel: remoteCat.defaultModel || '',
      defaultLabel: remoteCat.defaultLabel || fallback.defaultLabel,
      models: remoteCat.models,
    };
  }
  return fallback;
}

export function resolveModelShortLabel(catalog, modelVal, sessionModel = '') {
  const raw = String(modelVal || sessionModel || '').trim();
  if (raw) {
    const lower = raw.toLowerCase();
    const hit =
      (catalog?.models || []).find(
        m =>
          m.value === raw ||
          m.label === raw ||
          (m.alias && m.alias.toLowerCase() === lower) ||
          m.value.endsWith(`::${raw}`)
      ) ||
      (FALLBACK_MODEL_CATALOG['antigravity-ide']?.models || []).find(
        m => m.value === raw || m.label === raw || (m.alias && m.alias.toLowerCase() === lower)
      );
    if (hit) return hit.label;
    const cleanParts = raw.split('::');
    if (cleanParts.length >= 2) {
      return cleanParts[1] + (cleanParts[2] ? ` (${cleanParts[2]})` : '');
    }
    if (!raw.startsWith('MODEL_PLACEHOLDER_')) return raw;
  }
  return catalog?.defaultLabel || '默认模型';
}

export function cleanModelHumanLabel(rawLabel) {
  let s = String(rawLabel || '').trim();
  if (!s) return '默认模型';
  s = s.replace(/\([^)]*-[0-9]{4,}[^)]*\)/g, '').trim();
  s = s.replace(/\(\s*\)/g, '').trim();

  let tierSuffix = '';
  const parenMatch = s.match(/\(([^)]+)\)\s*$/);
  if (parenMatch) {
    const inner = parenMatch[1].trim();
    const tierHit = inner.match(/^(High|Medium|Low|Thinking|Fast|Mini|Pro)\b/i);
    if (tierHit) {
      const rawTier = tierHit[1];
      tierSuffix = ` (${rawTier.charAt(0).toUpperCase()}${rawTier.slice(1).toLowerCase()})`;
    }
    s = s.slice(0, parenMatch.index).trim();
  }

  if (/^deepseek\s*默认模型$/i.test(s)) return 'DeepSeek';
  const combined = `${s}${tierSuffix}`.trim();
  return combined.length > 26 ? `${combined.slice(0, 24)}…` : combined;
}

export function createModelPickerController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    getNewTaskHostId = () => '',
    getNewTaskHarness = () => 'dsh',
    findSessionGlobal = () => null,
    openSheet = () => {},
    closeSheet = () => {},
    showToast = () => {},
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
  } = deps;

  const selectedSessionModels = (() => {
    try {
      const raw = storage?.getItem('dsh_selected_session_models_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch { }
    return {};
  })();
  let newTaskModel = '';

  function persistSelectedSessionModels() {
    try {
      storage?.setItem('dsh_selected_session_models_v1', JSON.stringify(selectedSessionModels));
    } catch { }
  }

  function updateChatModelPill(session, host) {
    const btn = documentRef?.getElementById('chatModelBtn');
    const labelEl = documentRef?.getElementById('chatModelBtnLabel');
    if (!btn || !labelEl || !session) return;
    const isObserveOnly = session.controlMode === 'observe-only' && session.harness !== 'dsh';
    btn.style.display = isObserveOnly ? 'none' : '';
    if (isObserveOnly) return;
    const catalog = getHarnessModelCatalog(host, session.harness);
    const overrideVal = selectedSessionModels[session.id] || '';
    const displayLabel = resolveModelShortLabel(catalog, overrideVal, session.model);
    labelEl.textContent = `🤖 ${displayLabel}`;
    btn.classList.toggle('active-override', Boolean(overrideVal));
  }

  function updateNewTaskModelPill() {
    const labelEl = documentRef?.getElementById('newTaskModelBtnLabel');
    if (!labelEl) return;
    const host = (getHubState().hosts || []).find(h => h.hostId === getNewTaskHostId());
    const catalog = getHarnessModelCatalog(host, getNewTaskHarness());
    const displayLabel = resolveModelShortLabel(catalog, newTaskModel, '');
    const cleanLabel = cleanModelHumanLabel(displayLabel);
    labelEl.textContent = newTaskModel ? `🤖 ${cleanLabel}` : `🤖 默认 · ${cleanLabel}`;
  }

  function openModelPickerSheet(target = 'chat') {
    const hubState = getHubState();
    let host = null;
    let harness = 'dsh';
    let currentSelected = '';
    let sessionDefault = '';
    if (target === 'newTask') {
      host = (hubState.hosts || []).find(h => h.hostId === getNewTaskHostId()) || (hubState.hosts || [])[0];
      harness = getNewTaskHarness() || 'antigravity-ide';
      currentSelected = newTaskModel || '';
    } else {
      const found = findSessionGlobal(getActiveSessionId());
      if (!found) return;
      host = found.host;
      harness = found.session.harness || 'dsh';
      currentSelected = selectedSessionModels[found.session.id] || '';
      sessionDefault = found.session.model || '';
    }
    const catalog = getHarnessModelCatalog(host, harness);
    const inheritedLabel = resolveModelShortLabel(catalog, '', sessionDefault);
    const titleEl = documentRef?.getElementById('modelPickerTitle');
    if (titleEl) {
      const hName = harness === 'antigravity-ide'
        ? '⚡ Antigravity IDE'
        : harness === 'claude'
          ? '✴️ Claude Code'
          : harness === 'codex'
            ? '🧠 OpenAI Codex'
            : harness === 'workbuddy'
              ? '🐼 WorkBuddy'
              : '🟣 DeepSeek Harness';
      titleEl.textContent = `🤖 选择模型 · ${hName}`;
    }
    const bodyEl = documentRef?.getElementById('modelPickerBody');
    if (!bodyEl) return;
    const allOptions = [
      {
        value: '',
        label: `✨ 跟随电脑端当前默认 (${inheritedLabel})`,
        sub: '不强制覆盖，沿用该会话在电脑端已选的模型配置',
      },
      ...(catalog.models || []).map(m => ({
        value: m.value,
        label: m.label,
        sub: m.value.includes('::') ? m.value.replace(/::/g, ' · ') : m.value,
      })),
    ];
    bodyEl.innerHTML = allOptions
      .map(opt => {
        const isSel = opt.value === currentSelected;
        return `
            <div class="host-option ${isSel ? 'selected' : ''}" onclick="selectModelFromPicker('${escJsStr(target)}', '${escJsStr(opt.value)}')">
              <div style="min-width:0;flex:1;">
                <div style="font-size:14px;font-weight:700;color:var(--text);">${esc(opt.label)}</div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(opt.sub)}</div>
              </div>
              <span style="font-size:13px;font-weight:700;color:${isSel ? 'var(--primary)' : 'var(--muted)'};margin-left:8px;flex-shrink:0;">
                ${isSel ? '当前已选 ✓' : '选择 ›'}
              </span>
            </div>
          `;
      })
      .join('');
    openSheet('modelPickerSheet');
  }

  function selectModelFromPicker(target, modelValue) {
    const val = String(modelValue || '').trim();
    if (target === 'newTask') {
      newTaskModel = val;
      updateNewTaskModelPill();
    } else {
      const activeSessionId = getActiveSessionId();
      if (activeSessionId) {
        if (val) selectedSessionModels[activeSessionId] = val;
        else delete selectedSessionModels[activeSessionId];
        persistSelectedSessionModels();
        const found = findSessionGlobal(activeSessionId);
        if (found) updateChatModelPill(found.session, found.host);
      }
    }
    closeSheet('modelPickerSheet');
    showToast(val ? '🤖 已切换模型，下条指令将立即生效' : '✨ 已恢复跟随电脑端默认模型');
  }

  return {
    selectedSessionModels,
    getNewTaskModel: () => newTaskModel,
    setNewTaskModel: val => { newTaskModel = String(val || ''); },
    persistSelectedSessionModels,
    updateChatModelPill,
    updateNewTaskModelPill,
    openModelPickerSheet,
    selectModelFromPicker,
  };
}
