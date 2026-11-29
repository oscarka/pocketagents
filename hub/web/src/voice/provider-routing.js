// Pure, zero-DOM Voice Provider presets, stage routing, and summary helpers.
// Shared by VoiceProviderSheet.tsx, settings-panel.js, and Node unit tests.

export const PROTOCOL_LABELS = {
  native: '手机自带免费',
  openai_compat: 'OpenAI 兼容',
  gemini: 'Gemini 原生',
  volcengine_asr: '火山听写',
  volcengine_tts: '火山播报',
  dashscope: '阿里云百炼',
  deepgram: 'Deepgram',
};

export const STAGE_CAPABILITIES = {
  openai_compat: ['stt', 'brain', 'tts', 'realtime'],
  gemini: ['stt', 'brain', 'tts'],
  volcengine_asr: ['stt'],
  volcengine_tts: ['tts'],
  dashscope: ['stt', 'brain', 'realtime'],
  deepgram: ['stt'],
};

export const VOICE_PROVIDER_PRESETS = [
  {
    key: 'deepseek',
    icon: '🤖',
    title: 'DeepSeek',
    sub: '高性价比语音大脑',
    provider: 'openai_compat',
    label: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    defaultVoice: '',
    resourceId: '',
    modelChips: [
      { label: 'deepseek-chat (推荐)', value: 'deepseek-chat' },
      { label: 'deepseek-reasoner', value: 'deepseek-reasoner' },
    ],
    keyPlaceholder: '粘贴 DeepSeek API Key（例：sk-...）',
  },
  {
    key: 'ark',
    icon: '🌋',
    title: '火山方舟 Ark',
    sub: '豆包 / 方舟 DeepSeek',
    provider: 'openai_compat',
    label: '火山方舟 Ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seed-2-0-lite-260215',
    defaultVoice: '',
    resourceId: '',
    modelChips: [
      { label: '豆包 2.0 Lite (推荐)', value: 'doubao-seed-2-0-lite-260215' },
      { label: '方舟 DeepSeek V3', value: 'deepseek-v3-250324' },
      { label: '方舟 DeepSeek R1', value: 'deepseek-r1-250528' },
    ],
    keyPlaceholder: '粘贴火山方舟 API Key',
  },
  {
    key: 'gemini',
    icon: '✨',
    title: 'Google Gemini',
    sub: '1 把 Key 全包听+想+说',
    provider: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    defaultVoice: 'Kore',
    resourceId: '',
    modelChips: [
      { label: 'gemini-2.5-flash (极速推荐)', value: 'gemini-2.5-flash' },
      { label: 'gemini-3.8-flash', value: 'gemini-3.8-flash' },
    ],
    keyPlaceholder: '粘贴 Gemini Key（例：AIzaSy... 或 AQ.Ab...）',
  },
  {
    key: 'openai',
    icon: '🌐',
    title: 'OpenAI 官方',
    sub: '听写 + 大脑 + 人声全包',
    provider: 'openai_compat',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    defaultVoice: 'alloy',
    resourceId: '',
    modelChips: [
      { label: 'gpt-4o-mini (推荐)', value: 'gpt-4o-mini' },
      { label: 'gpt-4.1-mini', value: 'gpt-4.1-mini' },
    ],
    keyPlaceholder: '粘贴 OpenAI Key（例：sk-proj-...）',
  },
  {
    key: 'volcengine_voice',
    icon: '👂',
    title: '火山豆包语音',
    sub: '中文流式听写 2.0 + 拟人播报',
    provider: 'volcengine_asr',
    label: '火山豆包流式听写',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
    defaultModel: '',
    defaultVoice: '',
    resourceId: 'volc.seedasr.sauc.duration',
    alsoCreateTts: true,
    modelChips: [],
    keyPlaceholder: '粘贴火山引擎「语音技术」API Key',
  },
  {
    key: 'dashscope',
    icon: '☁️',
    title: '阿里云百炼',
    sub: '千问实时听写 / 1-Key Omni 通话',
    provider: 'dashscope',
    label: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen3-asr-flash-realtime',
    defaultVoice: 'Tina',
    resourceId: '',
    modelChips: [
      { label: '千问纯实时听写 (qwen3-asr-flash-realtime)', value: 'qwen3-asr-flash-realtime' },
      { label: '千问一键实时通话 (qwen3.8-omni-flash-realtime)', value: 'qwen3.8-omni-flash-realtime' },
      { label: '千问极速大脑 (qwen-flash)', value: 'qwen-flash' },
    ],
    keyPlaceholder: '粘贴阿里云百炼 API Key（例：sk-...）',
  },
  {
    key: 'deepgram',
    icon: '🎙️',
    title: 'Deepgram',
    sub: '全球首选流式听写 · 新号送 $200',
    provider: 'deepgram',
    label: 'Deepgram Nova-3',
    baseUrl: 'https://api.deepgram.com/v1',
    defaultModel: 'nova-3',
    defaultVoice: '',
    resourceId: '',
    modelChips: [
      { label: 'nova-3 (多语种推荐)', value: 'nova-3' },
      { label: 'nova-2', value: 'nova-2' },
    ],
    keyPlaceholder: '粘贴 Deepgram API Key',
  },
  {
    key: 'siliconflow',
    icon: '⚡',
    title: '硅基流动',
    sub: '国内高速聚合接口',
    provider: 'openai_compat',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    defaultVoice: '',
    resourceId: '',
    modelChips: [
      { label: 'DeepSeek-V3', value: 'deepseek-ai/DeepSeek-V3' },
      { label: 'Qwen2.5-72B', value: 'Qwen/Qwen2.5-72B-Instruct' },
    ],
    keyPlaceholder: '粘贴 SiliconFlow API Key（例：sk-...）',
  },
  {
    key: 'openrouter',
    icon: '🔗',
    title: 'OpenRouter',
    sub: '全球多模型统一路由',
    provider: 'openai_compat',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    defaultVoice: '',
    resourceId: '',
    modelChips: [
      { label: 'openai/gpt-4o-mini', value: 'openai/gpt-4o-mini' },
      { label: 'deepseek/deepseek-chat', value: 'deepseek/deepseek-chat' },
    ],
    keyPlaceholder: '粘贴 OpenRouter API Key（例：sk-or-...）',
  },
  {
    key: 'custom',
    icon: '🔧',
    title: '完全自定义',
    sub: '任意中转站 / 智谱 / Ollama',
    provider: 'openai_compat',
    label: '',
    baseUrl: '',
    defaultModel: '',
    defaultVoice: '',
    resourceId: '',
    modelChips: [],
    keyPlaceholder: '粘贴该服务商的 API Key',
  },
];

export const TTS_VOICE_OPTIONS = {
  volcengine_tts: [
    { label: 'vv 自然女声', value: 'zh_female_vv_uranus_bigtts' },
    { label: '小荷 温柔女声', value: 'zh_female_xiaohe_uranus_bigtts' },
    { label: '阳光男声', value: 'zh_male_m191_uranus_bigtts' },
    { label: '涛诚 稳重男声', value: 'zh_male_taocheng_uranus_bigtts' },
  ],
  dashscope: [
    { label: 'Tina (自然女声)', value: 'Tina' },
    { label: 'Cherry (清甜女声)', value: 'Cherry' },
    { label: 'Serena (知性女声)', value: 'Serena' },
    { label: 'Ethan (温和男声)', value: 'Ethan' },
  ],
  gemini: [
    { label: 'Kore (知性女声)', value: 'Kore' },
    { label: 'Puck (轻快)', value: 'Puck' },
    { label: 'Aoede (柔和)', value: 'Aoede' },
    { label: 'Zephyr (清亮)', value: 'Zephyr' },
  ],
  openai_compat: [
    { label: 'shimmer (自然)', value: 'shimmer' },
    { label: 'alloy (中性)', value: 'alloy' },
    { label: 'nova (清晰女声)', value: 'nova' },
    { label: 'coral (自然)', value: 'coral' },
  ],
};

export function providerSupportsStage(provider, stage) {
  const caps = STAGE_CAPABILITIES[String(provider || '')] || [];
  return caps.includes(stage);
}

export function extractHostFromUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    return new URL(s).host;
  } catch {
    return s.replace(/^https?:\/\//i, '').split('/')[0] || s;
  }
}

export function inferDefaultBrainModel(cred) {
  if (!cred) return 'rule-router';
  if (cred.provider === 'dashscope') {
    const m = String(cred.defaultModel || '').trim();
    return m && !/asr|omni|realtime/i.test(m) ? m : 'qwen-flash';
  }
  if (cred.defaultModel && String(cred.defaultModel).trim()) {
    return String(cred.defaultModel).trim();
  }
  if (cred.provider === 'gemini') return 'gemini-2.5-flash';
  const u = String(cred.baseUrl || '').toLowerCase();
  if (u.includes('deepseek')) return 'deepseek-chat';
  if (u.includes('volces.com') || u.includes('ark.')) return 'doubao-seed-2-0-lite-260215';
  if (u.includes('groq.com')) return 'llama-3.3-70b-versatile';
  if (u.includes('siliconflow')) return 'deepseek-ai/DeepSeek-V3';
  if (u.includes('11434') || u.includes('ollama')) return 'qwen2.5:7b';
  return 'gpt-4o-mini';
}

export function inferStageModelForCred(cred, stage) {
  if (!cred) {
    if (stage === 'stt') return 'browser-web-speech';
    if (stage === 'brain') return 'rule-router';
    return 'browser-speech-synthesis';
  }
  const m = String(cred.defaultModel || '').trim();
  if (cred.provider === 'volcengine_asr') {
    return String(cred.resourceId || '').trim() || 'volc.bigasr.auc_turbo';
  }
  if (cred.provider === 'volcengine_tts') {
    return String(cred.resourceId || '').trim() || 'seed-tts-2.0';
  }
  if (cred.provider === 'dashscope') {
    if (stage === 'stt') return /asr/i.test(m) ? m : 'qwen3-asr-flash-realtime';
    if (stage === 'realtime') return /omni/i.test(m) ? m : 'qwen3.8-omni-flash-realtime';
    return inferDefaultBrainModel(cred);
  }
  if (cred.provider === 'deepgram') {
    return m || 'nova-3';
  }
  if (cred.provider === 'gemini') {
    if (stage === 'tts') {
      return /tts/i.test(m) ? m : 'gemini-2.5-flash-preview-tts';
    }
    return m || 'gemini-2.5-flash';
  }
  // openai_compat
  if (stage === 'stt') {
    if (/whisper|transcribe|asr|audio|sensevoice/i.test(m)) return m;
    return 'gpt-4o-mini-transcribe';
  }
  if (stage === 'realtime') {
    return /realtime/i.test(m) ? m : 'gpt-realtime-mini';
  }
  if (stage === 'tts') {
    if (/tts|speech|cosyvoice|fish/i.test(m)) return m;
    return 'gpt-4o-mini-tts';
  }
  return inferDefaultBrainModel(cred);
}

export function inferStageVoiceForCred(cred, prevVoice = '') {
  if (!cred) return 'system-default';
  const v = String(cred.defaultVoice || '').trim();
  if (v) return v;
  const pv = String(prevVoice || '').trim();
  if (cred.provider === 'volcengine_tts') {
    const isV3 = /3\.0/i.test(String(cred.resourceId || '')) || /voice\.cn-beijing\.volces\.com|text-to-speech/i.test(String(cred.baseUrl || ''));
    if (isV3) {
      return pv && pv.includes('_v3_') ? pv : 'multi_female_tuanzi_v3_uranus_bigtts';
    }
    return pv && pv.startsWith('zh_') ? pv : 'zh_female_vv_uranus_bigtts';
  }
  if (cred.provider === 'gemini') {
    return pv && ['Kore', 'Puck', 'Aoede', 'Zephyr', 'Fenrir'].includes(pv) ? pv : 'Kore';
  }
  if (cred.provider === 'openai_compat') {
    return pv && pv !== 'system-default' ? pv : 'alloy';
  }
  return 'system-default';
}

/**
 * Resolves a stage config to a concrete PublicCredential from credentials[], or null if native / missing.
 */
export function resolveStageCred(stageCfg, credentials = []) {
  if (!stageCfg || !stageCfg.provider || stageCfg.provider === 'native') return null;
  const list = Array.isArray(credentials) ? credentials : [];
  if (stageCfg.credId) {
    const exact = list.find(c => c.id === stageCfg.credId);
    if (exact) return exact;
  }
  const active = list.find(c => c.provider === stageCfg.provider && c.active);
  if (active) return active;
  return list.find(c => c.provider === stageCfg.provider) || null;
}

/**
 * Returns select dropdown value: 'native' | 'cred:<id>' | 'missing:<provider>'
 */
export function getStageSelectValue(stageCfg, credentials = []) {
  if (!stageCfg || !stageCfg.provider || stageCfg.provider === 'native') return 'native';
  const matched = resolveStageCred(stageCfg, credentials);
  if (matched) return `cred:${matched.id}`;
  return `missing:${stageCfg.provider}`;
}

/**
 * Returns which stages ('stt' | 'brain' | 'tts') currently resolve to a given credential id.
 */
export function getCredentialActiveRoles(credId, activeProfile, credentials = []) {
  if (!credId || !activeProfile || activeProfile.id === 'native') return [];
  const roles = [];
  for (const stage of ['stt', 'brain', 'tts']) {
    const resolved = resolveStageCred(activeProfile[stage], credentials);
    if (resolved && resolved.id === credId) {
      roles.push(stage);
    }
  }
  return roles;
}

export function buildStageConfigFromSelectValue(selectVal, stage, credentials = [], prevStage = null) {
  const val = String(selectVal || 'native');
  if (!val || val === 'native' || !val.startsWith('cred:')) {
    if (stage === 'stt') {
      return {
        provider: 'native',
        credId: '',
        model: 'browser-web-speech',
        language: 'zh-CN',
        thinkingLevel: 'default',
        fallbackChain: [],
      };
    }
    if (stage === 'brain') {
      return {
        provider: 'native',
        credId: '',
        model: 'rule-router',
        thinkingLevel: 'off',
        maxTokens: 256,
      };
    }
    return {
      provider: 'native',
      credId: '',
      model: 'browser-speech-synthesis',
      voice: 'system-default',
      format: 'mp3',
      speed: 1.0,
    };
  }

  const credId = val.slice(5);
  const cred = (credentials || []).find(c => c.id === credId);
  if (!cred) {
    return buildStageConfigFromSelectValue('native', stage, credentials, prevStage);
  }

  const model = inferStageModelForCred(cred, stage);
  if (stage === 'stt') {
    return {
      provider: cred.provider,
      credId: cred.id,
      model,
      language: prevStage?.language || 'zh-CN',
      thinkingLevel: cred.provider === 'gemini' ? 'low' : 'default',
      fallbackChain: [],
    };
  }
  if (stage === 'brain') {
    return {
      provider: cred.provider,
      credId: cred.id,
      model,
      thinkingLevel: 'off',
      maxTokens: 320,
    };
  }
  return {
    provider: cred.provider,
    credId: cred.id,
    model,
    voice: inferStageVoiceForCred(cred, prevStage?.voice),
    format: 'mp3',
    speed: prevStage?.speed || 1.0,
  };
}

function shortStageLabel(stageCfg, credentials = []) {
  if (!stageCfg || !stageCfg.provider || stageCfg.provider === 'native') return '手机免费';
  const cred = resolveStageCred(stageCfg, credentials);
  if (cred?.label) return cred.label;
  return PROTOCOL_LABELS[stageCfg.provider] || stageCfg.provider;
}

export function buildAutoProfileName(stt, brain, tts, credentials = []) {
  const isAllNative = stt.provider === 'native' && brain.provider === 'native' && tts.provider === 'native';
  if (isAllNative) return '系统原生语音（免 Key 免费）';

  const sttCred = resolveStageCred(stt, credentials);
  const brainCred = resolveStageCred(brain, credentials);
  const ttsCred = resolveStageCred(tts, credentials);

  if (sttCred && brainCred && ttsCred && sttCred.id === brainCred.id && brainCred.id === ttsCred.id) {
    return `全能 · ${sttCred.label}`;
  }
  if (stt.provider === 'native' && tts.provider === 'native' && brainCred) {
    return `免费听说 + ${brainCred.label}`;
  }
  if (brainCred) {
    const voiceLabel = ttsCred?.label || sttCred?.label || '';
    return voiceLabel ? `${voiceLabel} + ${brainCred.label}` : brainCred.label;
  }
  const parts = [];
  if (stt.provider !== 'native') parts.push(shortStageLabel(stt, credentials));
  if (tts.provider !== 'native' && ttsCred?.id !== sttCred?.id) parts.push(shortStageLabel(tts, credentials));
  return parts.join(' + ') || '自定义语音路由';
}

/**
 * Builds the exact payload to persist a routing change across stt / brain / tts.
 * Returns { isNativeOnly: true } if all 3 stages are native, or { isNativeOnly: false, profilePayload }.
 */
export function buildRoutingProfilePayload({
  sttVal,
  brainVal,
  ttsVal,
  credentials = [],
  existingProfiles = [],
  activeProfile = null,
}) {
  const stt = buildStageConfigFromSelectValue(sttVal, 'stt', credentials, activeProfile?.stt);
  const brain = buildStageConfigFromSelectValue(brainVal, 'brain', credentials, activeProfile?.brain);
  const tts = buildStageConfigFromSelectValue(ttsVal, 'tts', credentials, activeProfile?.tts);

  if (stt.provider === 'native' && brain.provider === 'native' && tts.provider === 'native') {
    return { isNativeOnly: true, stt, brain, tts };
  }

  const name = buildAutoProfileName(stt, brain, tts, credentials);
  // Reuse current non-builtin profile if active, or first non-builtin profile so we don't spam endless duplicate profiles
  const targetProf = (activeProfile && !activeProfile.builtin)
    ? activeProfile
    : (existingProfiles || []).find(p => !p.builtin) || null;

  return {
    isNativeOnly: false,
    profilePayload: {
      id: targetProf?.id || '',
      name,
      stt,
      brain,
      tts,
      activate: true,
    },
  };
}

/**
 * Computes smart default stage assignment when clicking "设为默认" on a single Provider card
 * or checking "保存后立即设为默认" when adding a new Provider.
 */
export function computeSmartDefaultSelection(cred, currentSelection, extraPairedTtsCred = null) {
  const next = {
    sttVal: currentSelection.sttVal || 'native',
    brainVal: currentSelection.brainVal || 'native',
    ttsVal: currentSelection.ttsVal || 'native',
  };
  if (!cred) return next;

  const val = `cred:${cred.id}`;
  if (cred.provider === 'gemini') {
    next.sttVal = val;
    next.brainVal = val;
    next.ttsVal = val;
    return next;
  }
  if (cred.provider === 'volcengine_asr' || cred.provider === 'deepgram') {
    next.sttVal = val;
    if (cred.provider === 'volcengine_asr' && extraPairedTtsCred?.id) {
      next.ttsVal = `cred:${extraPairedTtsCred.id}`;
    }
    return next;
  }
  if (cred.provider === 'dashscope') {
    next.sttVal = val;
    if (next.brainVal === 'native') {
      next.brainVal = val;
    }
    return next;
  }
  if (cred.provider === 'volcengine_tts') {
    next.ttsVal = val;
    return next;
  }
  // openai_compat: always set Brain default; only set STT/TTS automatically if official OpenAI endpoint
  next.brainVal = val;
  const host = extractHostFromUrl(cred.baseUrl).toLowerCase();
  if (host === 'api.openai.com') {
    next.sttVal = val;
    next.ttsVal = val;
  }
  return next;
}

/**
 * Computes fallback routing selection when a credential is deleted so activeProfile never breaks.
 */
export function computeSelectionAfterDelete(deletedCredId, activeProfile, remainingCredentials = []) {
  const cur = {
    sttVal: getStageSelectValue(activeProfile?.stt, remainingCredentials),
    brainVal: getStageSelectValue(activeProfile?.brain, remainingCredentials),
    ttsVal: getStageSelectValue(activeProfile?.tts, remainingCredentials),
  };
  let affected = false;
  for (const [stage, key] of [['stt', 'sttVal'], ['brain', 'brainVal'], ['tts', 'ttsVal']]) {
    const st = activeProfile?.[stage];
    if (st && st.provider !== 'native') {
      const wasDirectMatch = st.credId === deletedCredId;
      const isNowMissing = cur[key].startsWith('missing:');
      if (wasDirectMatch || isNowMissing) {
        affected = true;
        // Prefer another remaining cred of the same provider if present; otherwise fall back cleanly to native
        const fallbackCred = (remainingCredentials || []).find(c => c.provider === st.provider && c.enabled !== false);
        cur[key] = fallbackCred ? `cred:${fallbackCred.id}` : 'native';
      }
    }
  }
  return { affected, nextSelection: cur };
}

/**
 * Concise 1-line voice summary displayed right on Settings Home ("模型与偏好" -> "边走边听 · 语音总管").
 */
export function formatVoiceSummaryForSettings(voiceCfg) {
  if (!voiceCfg || !voiceCfg.activeProfile) {
    return '免费本机语音 · 点此添加 Provider';
  }
  const prof = voiceCfg.activeProfile;
  const creds = Array.isArray(voiceCfg.credentials) ? voiceCfg.credentials : [];
  if (prof.id === 'native' || (prof.stt?.provider === 'native' && prof.brain?.provider === 'native' && prof.tts?.provider === 'native')) {
    return creds.length > 0
      ? `免费本机语音 · 已添加 ${creds.length} 个 Provider`
      : '免费本机语音 · 点此添加 Provider';
  }
  const sttCred = resolveStageCred(prof.stt, creds);
  const brainCred = resolveStageCred(prof.brain, creds);
  const ttsCred = resolveStageCred(prof.tts, creds);
  if (sttCred && brainCred && ttsCred && sttCred.id === brainCred.id && brainCred.id === ttsCred.id) {
    return `全能：${sttCred.label}${creds.length > 1 ? ` · 共 ${creds.length} 个 Provider` : ''}`;
  }
  const ear = shortStageLabel(prof.stt, creds);
  const brain = shortStageLabel(prof.brain, creds);
  const mouth = shortStageLabel(prof.tts, creds);
  return `听：${ear} · 想：${brain} · 说：${mouth}`;
}

/**
 * Ultra-concise right-side value for Apple-native single-line Settings row ("边走边听").
 */
export function formatVoiceCompactValue(voiceCfg, opts = {}) {
  if (opts?.walkActive) {
    return '已开启';
  }
  if (!voiceCfg || !voiceCfg.activeProfile) {
    return '默认';
  }
  const prof = voiceCfg.activeProfile;
  const creds = Array.isArray(voiceCfg.credentials) ? voiceCfg.credentials : [];
  if (
    prof.id === 'native'
    || (prof.stt?.provider === 'native' && prof.brain?.provider === 'native' && prof.tts?.provider === 'native')
  ) {
    return '默认';
  }
  const sttCred = resolveStageCred(prof.stt, creds);
  const brainCred = resolveStageCred(prof.brain, creds);
  const ttsCred = resolveStageCred(prof.tts, creds);
  return (sttCred || brainCred || ttsCred) ? '已配置' : '默认';
}

/**
 * Ultra-concise right-side value for global "AI 模型与供应商" row on Settings Home.
 */
export function formatModelsCompactValue(voiceCfg) {
  const creds = Array.isArray(voiceCfg?.credentials) ? voiceCfg.credentials : [];
  if (creds.length === 0) return '去添加';
  return `${creds.length} 个供应商`;
}

/**
 * Ultra-concise right-side value for independent "聊天语音" row on Settings Home.
 */
export function formatChatVoiceCompactValue(voiceCfg) {
  const prefs = voiceCfg?.prefs || {};
  const creds = Array.isArray(voiceCfg?.credentials) ? voiceCfg.credentials : [];
  const activeProf = voiceCfg?.activeProfile || null;
  const resolveLegacyTarget = (raw, stage) => {
    const s = String(raw || 'native').trim();
    if (s === 'follow_walk') {
      const st = activeProf?.[stage];
      if (!st || !st.provider || st.provider === 'native') return 'native';
      const cid = String(st.credId || '').trim();
      const matched =
        (cid && creds.find(c => c.id === cid)) ||
        creds.find(c => c.provider === st.provider && c.active) ||
        creds.find(c => c.provider === st.provider);
      return matched ? `cred:${matched.id}` : 'native';
    }
    return s || 'native';
  };
  const sttTarget = resolveLegacyTarget(prefs.chatSttTarget || (prefs.useByokForChatStt ? 'follow_walk' : 'native'), 'stt');
  const ttsTarget = resolveLegacyTarget(prefs.chatTtsTarget || (prefs.useByokForChatTts ? 'follow_walk' : 'native'), 'tts');
  const hasValidCloudCred = target => {
    if (!target || target === 'native' || !target.startsWith('cred:')) return false;
    const id = target.slice(5);
    return creds.some(c => c.id === id);
  };
  return (hasValidCloudCred(sttTarget) || hasValidCloudCred(ttsTarget)) ? '已配置' : '默认';
}

/**
 * Resolve a concrete stageOverride config for an independent feature route (`'native' | 'follow_walk' | 'cred:<id>'`).
 * Returns `null` when the feature should fall back to free device-native speech.
 */
export function resolveFeatureStageConfig(target, stage, activeProfile, credentials = []) {
  const clean = String(target || 'native').trim();
  if (!clean || clean === 'native') return null;
  if (clean === 'follow_walk') {
    const st = activeProfile?.[stage];
    if (!st || !st.provider || st.provider === 'native') return null;
    return { ...st };
  }
  if (clean.startsWith('cred:')) {
    const cid = clean.slice(5);
    const cred = (credentials || []).find(c => c.id === cid);
    if (!cred || !providerSupportsStage(cred.provider, stage)) return null;
    if (stage === 'stt') {
      return {
        provider: cred.provider,
        credId: cred.id,
        model: inferStageModelForCred(cred, 'stt'),
        language: 'zh-CN',
        thinkingLevel: 'low',
        fallbackChain: [],
      };
    }
    if (stage === 'tts') {
      return {
        provider: cred.provider,
        credId: cred.id,
        model: inferStageModelForCred(cred, 'tts'),
        voice: inferStageVoiceForCred(cred),
        format: 'mp3',
        speed: 1.0,
      };
    }
    return {
      provider: cred.provider,
      credId: cred.id,
      model: inferDefaultBrainModel(cred),
      thinkingLevel: 'off',
      maxTokens: 320,
    };
  }
  return null;
}

/**
 * List concise feature-level usage pills for a Provider card in global "AI 模型与供应商".
 */
export function getCredentialFeatureUsages(credId, activeProfile, prefs = {}, credentials = []) {
  const tags = [];
  const walkRoles = getCredentialActiveRoles(credId, activeProfile, credentials);
  if (walkRoles.includes('stt')) tags.push({ key: 'walk_stt', label: '随行·听', tone: 'stt' });
  if (walkRoles.includes('brain')) tags.push({ key: 'walk_brain', label: '随行·想', tone: 'brain' });
  if (walkRoles.includes('tts')) tags.push({ key: 'walk_tts', label: '随行·说', tone: 'tts' });
  if (String(prefs?.chatSttTarget || '') === `cred:${credId}`) {
    tags.push({ key: 'chat_stt', label: '聊天·听', tone: 'stt' });
  }
  if (String(prefs?.chatTtsTarget || '') === `cred:${credId}`) {
    tags.push({ key: 'chat_tts', label: '聊天·说', tone: 'tts' });
  }
  if (prefs?.voiceMode === 'realtime' && String(prefs?.realtimeCredId || '') === credId) {
    tags.push({ key: 'realtime', label: '一键实时', tone: 'brain' });
  }
  return tags;
}

export function isCredentialRealtimeCapable(cred) {
  if (!cred) return false;
  if (cred.provider === 'dashscope') return true;
  if (cred.provider === 'openai_compat') {
    return extractHostFromUrl(cred.baseUrl).toLowerCase() === 'api.openai.com';
  }
  return false;
}

export function isCredentialStreamingStt(cred, stageCfg = null) {
  if (!cred) return false;
  if (cred.provider === 'dashscope' || cred.provider === 'deepgram') return true;
  if (cred.provider === 'volcengine_asr') {
    const resId = String(stageCfg?.model || cred.resourceId || '').toLowerCase();
    const url = String(cred.baseUrl || '').toLowerCase();
    return resId.includes('.sauc') || url.includes('/sauc/');
  }
  if (cred.provider === 'openai_compat') {
    return extractHostFromUrl(cred.baseUrl).toLowerCase() === 'api.openai.com';
  }
  return false;
}

export function resolveClientStreamCapability(voiceCfg) {
  const prefs = voiceCfg?.prefs || {};
  const creds = Array.isArray(voiceCfg?.credentials) ? voiceCfg.credentials : [];
  const prof = voiceCfg?.activeProfile || null;
  const mode = String(prefs.voiceMode || 'pipeline').toLowerCase();

  if (mode === 'realtime') {
    const cred = (prefs.realtimeCredId && creds.find(c => c.id === prefs.realtimeCredId))
      || creds.find(c => isCredentialRealtimeCapable(c))
      || null;
    if (!cred) {
      return {
        supported: false,
        mode: 'realtime',
        label: '',
        reason: '请先添加阿里云百炼或 OpenAI 官方 Key',
      };
    }
    const label = cred.provider === 'dashscope'
      ? `一键全包 · ${prefs.realtimeModel || 'Qwen Omni'}`
      : `一键全包 · ${prefs.realtimeModel || 'OpenAI Realtime'}`;
    return { supported: true, mode: 'realtime', label, credId: cred.id, reason: '' };
  }

  if (prefs.streamingSttEnabled === false) {
    return { supported: false, mode: 'pipeline', label: '', reason: '已关闭实时流式听写' };
  }
  const sttCred = resolveStageCred(prof?.stt, creds);
  if (!sttCred || !isCredentialStreamingStt(sttCred, prof?.stt)) {
    return {
      supported: false,
      mode: 'pipeline',
      label: '',
      reason: sttCred?.provider === 'volcengine_asr'
        ? '当前为火山录音版（auc），把 Resource ID 切为 volc.seedasr.sauc.duration 即可开启实时流式免提'
        : '配置豆包流式 2.0 / 阿里云百炼 / Deepgram / OpenAI 即可开启实时流式免提',
    };
  }
  const earLabel = sttCred.provider === 'volcengine_asr'
    ? '豆包流式 2.0'
    : sttCred.provider === 'dashscope'
      ? '千问实时听写'
      : sttCred.provider === 'deepgram'
        ? 'Deepgram 流式'
        : 'OpenAI 实时听写';
  return { supported: true, mode: 'pipeline', label: `实时流式 · ${earLabel}`, credId: sttCred.id, reason: '' };
}

/**
 * Plain-language capability tags for each Provider card in "AI 模型与供应商".
 */
export function getCredentialCapabilityBadges(cred) {
  if (!cred) return [];
  const badges = [];
  if (cred.provider === 'volcengine_asr') {
    if (isCredentialStreamingStt(cred)) {
      badges.push({ key: 'stream_stt', label: '⚡ 流式听写', tone: 'ok' });
    } else {
      badges.push({ key: 'batch_stt', label: '🎙️ 旧录音听写', tone: 'warn' });
    }
    return badges;
  }
  if (cred.provider === 'volcengine_tts') {
    badges.push({ key: 'tts', label: '🔊 播报', tone: 'ok' });
    return badges;
  }
  if (cred.provider === 'dashscope') {
    badges.push({ key: 'stream_stt', label: '⚡ 流式听写', tone: 'ok' });
    badges.push({ key: 'realtime', label: '⚡ 一键全包', tone: 'ok' });
    badges.push({ key: 'brain', label: '🧠 大脑', tone: 'ok' });
    return badges;
  }
  if (cred.provider === 'deepgram') {
    badges.push({ key: 'stream_stt', label: '⚡ 全球流式听写', tone: 'ok' });
    return badges;
  }
  if (cred.provider === 'gemini') {
    badges.push({ key: 'brain', label: '🧠 大脑', tone: 'ok' });
    badges.push({ key: 'batch_stt', label: '🎙️ 录音听写', tone: 'warn' });
    badges.push({ key: 'tts', label: '🔊 播报', tone: 'ok' });
    return badges;
  }
  if (cred.provider === 'openai_compat') {
    badges.push({ key: 'brain', label: '🧠 大脑', tone: 'ok' });
    if (isCredentialRealtimeCapable(cred)) {
      badges.push({ key: 'stream_stt', label: '⚡ 流式听写', tone: 'ok' });
      badges.push({ key: 'realtime', label: '⚡ 一键全包', tone: 'ok' });
      badges.push({ key: 'tts', label: '🔊 播报', tone: 'ok' });
    }
    return badges;
  }
  return badges;
}

/**
 * Full human-readable combination diagnostic used by BOTH AI Hub main screen and Settings.
 * Explicitly tells the user which slots are compatible, which slot blocks live streaming,
 * whether a slow reasoning brain model is selected, and gives a 1-click fix target.
 */
export function diagnoseVoiceCombination(voiceCfg) {
  const prefs = voiceCfg?.prefs || {};
  const creds = Array.isArray(voiceCfg?.credentials) ? voiceCfg.credentials : [];
  const prof = voiceCfg?.activeProfile || null;
  const mode = String(prefs.voiceMode || 'pipeline').toLowerCase() === 'realtime' ? 'realtime' : 'pipeline';

  if (mode === 'realtime') {
    const rtCred = (prefs.realtimeCredId && creds.find(c => c.id === prefs.realtimeCredId))
      || creds.find(c => isCredentialRealtimeCapable(c))
      || null;
    if (!rtCred) {
      return {
        mode: 'realtime',
        streamReady: false,
        level: 'error',
        headline: '当前密钥池没有支持「一键全包」的模型',
        detail: '现有的豆包 / DeepSeek / 方舟密钥不支持一键全包通话；请添加「阿里云百炼」或「OpenAI 官方」Key，或切回「自由混搭」复用现有大脑与播报。',
        shortBanner: '⚠️ 尚未配置支持「一键全包」的百炼或 OpenAI Key',
        actionLabel: '去添加百炼 / OpenAI Key ›',
        actionTarget: 'add_realtime',
        editCredId: '',
        slots: null,
      };
    }
    const modelName = prefs.realtimeModel || (rtCred.provider === 'dashscope' ? 'qwen3.8-omni-flash-realtime' : 'gpt-realtime-mini');
    return {
      mode: 'realtime',
      streamReady: true,
      level: 'ok',
      headline: `一键全包实时通话已就绪（${rtCred.label} · ${modelName}）`,
      detail: '1 把 Key 全包听+想+说，边说边出字幕、随时插嘴打断；写代码依然用你电脑上的 Agent。',
      shortBanner: '',
      actionLabel: '',
      actionTarget: '',
      editCredId: '',
      slots: null,
    };
  }

  const sttCred = resolveStageCred(prof?.stt, creds);
  const brainCred = resolveStageCred(prof?.brain, creds);
  const ttsCred = resolveStageCred(prof?.tts, creds);

  const brainModel = String(prof?.brain?.model || brainCred?.defaultModel || '').trim();
  const isSlowBrain = Boolean(brainCred && /(?:reasoner|-r1\b|\bo1\b|\bo3\b|thinking)/i.test(brainModel));

  const brainSlot = !brainCred
    ? { ok: true, slowWarning: false, badge: '本机基础口令', note: '仅支持基础口令；选任意大模型即可自然对话' }
    : isSlowBrain
      ? { ok: true, slowWarning: true, badge: '⚠️ 思考模型较慢', note: `${brainCred.label} (${brainModel}) 可混搭，但语音回复会慢几秒，建议换 Flash / Chat` }
      : { ok: true, slowWarning: false, badge: '✅ 可混搭', note: `${brainCred.label}${brainModel ? ` (${brainModel})` : ''} 已就绪` };

  const ttsSlot = !ttsCred
    ? { ok: true, badge: '手机自带播报', note: '可正常搭配，选豆包/OpenAI 配音更自然' }
    : { ok: true, badge: '✅ 可混搭', note: `${ttsCred.label} 已就绪` };

  if (!sttCred) {
    return {
      mode: 'pipeline',
      streamReady: false,
      level: 'warn',
      headline: '当前听写为「手机自带」，未开启云端实时流式',
      detail: `大脑（${brainCred ? brainCred.label : '本地口令'}）和播报（${ttsCred ? ttsCred.label : '手机自带'}）都可以正常组合；把「听写」换成豆包流式 2.0、阿里云百炼或 Deepgram 即可边说边出字幕。`,
      shortBanner: '未开启云端实时流式：听写目前是手机自带',
      actionLabel: '去配置实时听写 ›',
      actionTarget: 'open_walk',
      editCredId: '',
      slots: {
        stt: { ok: false, streaming: false, badge: '手机自带', note: '不支持云端流式连续对话' },
        brain: brainSlot,
        tts: ttsSlot,
      },
    };
  }

  if (isCredentialStreamingStt(sttCred, prof?.stt)) {
    const earLabel = sttCred.provider === 'volcengine_asr'
      ? '豆包流式 2.0'
      : sttCred.provider === 'dashscope'
        ? '千问实时听写'
        : sttCred.provider === 'deepgram'
          ? 'Deepgram 流式'
          : 'OpenAI 实时听写';
    return {
      mode: 'pipeline',
      streamReady: true,
      level: isSlowBrain ? 'warn' : 'ok',
      headline: `实时流式免提已就绪（${earLabel}）`,
      detail: isSlowBrain
        ? `听写（${sttCred.label}）✅ 和播报 ✅ 已就绪，但大脑（${brainModel}）是深度思考模型，回复可能偏慢，建议换 Flash/Chat。`
        : `听写（${sttCred.label}）+ 大脑（${brainCred ? brainCred.label : '本地口令'}）+ 播报（${ttsCred ? ttsCred.label : '手机自带'}）组合兼容，边说边出字幕、随时插嘴打断。`,
      shortBanner: isSlowBrain ? `大脑（${brainModel}）是思考模型，回复会偏慢` : '',
      actionLabel: isSlowBrain ? '去换快模型 ›' : '',
      actionTarget: isSlowBrain ? 'open_walk' : '',
      editCredId: '',
      slots: {
        stt: { ok: true, streaming: true, badge: '⚡ 流式实时', note: `${earLabel} 已就绪` },
        brain: brainSlot,
        tts: ttsSlot,
      },
    };
  }

  // Non-streaming cloud STT (e.g. volc.seedasr.auc, gemini, or custom openai_compat)
  if (sttCred.provider === 'volcengine_asr') {
    const curRes = String(prof?.stt?.model || sttCred.resourceId || 'volc.seedasr.auc');
    return {
      mode: 'pipeline',
      streamReady: false,
      level: 'warn',
      headline: '当前还是旧录音模式（未开启实时流式）',
      detail: `你的大脑（${brainCred ? brainCred.label : '本地'}）✅ 和播报（${ttsCred ? ttsCred.label : '手机'}）✅ 都可以直接组合不用换！唯独听写「${sttCred.label}」还是旧录音版（${curRes}），把它改成流式 2.0（volc.seedasr.sauc.duration）就能实时通话。`,
      shortBanner: `听写「${sttCred.label}」仍是旧录音版（${curRes}），暂未开启实时流式`,
      actionLabel: `把「${sttCred.label}」改流式 2.0 ›`,
      actionTarget: 'edit_stt',
      editCredId: sttCred.id,
      slots: {
        stt: { ok: false, streaming: false, badge: '⚠️ 旧录音版', note: `当前为 ${curRes}，需切到 volc.seedasr.sauc.duration` },
        brain: brainSlot,
        tts: ttsSlot,
      },
    };
  }

  return {
    mode: 'pipeline',
    streamReady: false,
    level: 'warn',
    headline: `听写「${sttCred.label}」仅支持录音上传，不支持实时流式`,
    detail: `大脑（${brainCred ? brainCred.label : '本地'}）✅ 和播报（${ttsCred ? ttsCred.label : '手机'}）✅ 都能继续复用；如需边说边出字幕的免提通话，请把「听写」换成豆包流式 2.0、阿里云百炼、Deepgram 或 OpenAI 官方。`,
    shortBanner: `听写「${sttCred.label}」仅支持旧录音模式，未开启实时流式`,
    actionLabel: '去更换流式听写 ›',
    actionTarget: 'open_walk',
    editCredId: '',
    slots: {
      stt: { ok: false, streaming: false, badge: '⚠️ 仅录音版', note: '不支持实时流式协议' },
      brain: brainSlot,
      tts: ttsSlot,
    },
  };
}
