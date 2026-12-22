// Pure, zero-DOM Voice Provider presets, stage routing, and summary helpers.
// Shared by VoiceProviderSheet.tsx, settings-panel.js, and Node unit tests.

export const PROTOCOL_LABELS = {
  native: '手机自带免费',
  openai_compat: 'OpenAI 兼容',
  gemini: 'Gemini 原生',
  volcengine_voice: '火山豆包语音',
  volcengine_asr: '火山听写',
  volcengine_tts: '火山播报',
  dashscope: '阿里云百炼',
  deepgram: 'Deepgram',
};

export const STAGE_CAPABILITIES = {
  openai_compat: ['stt', 'brain', 'tts', 'realtime'],
  gemini: ['stt', 'brain', 'tts'],
  volcengine_voice: ['stt', 'tts', 'realtime'],
  volcengine_asr: ['stt'],
  volcengine_tts: ['tts'],
  dashscope: ['stt', 'brain', 'tts', 'realtime'],
  deepgram: ['stt'],
};

export const BUILTIN_PROVIDER_DIRECTORY = [
  {
    key: 'dashscope',
    name: '阿里云百炼（国内最省心 · 1 把 Key 全包听/想/说/实时）',
    label: '阿里云百炼',
    provider: 'dashscope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    consoleUrl: 'https://bailian.console.aliyun.com/',
    keyPlaceholder: '粘贴阿里云百炼 API Key（sk-...）',
    keyHelp: '国内新手首选：访问 bailian.console.aliyun.com（右上角选「华北2(北京)」）→ API-KEY 管理创建 1 把 sk- 密钥，同时包圆实时听写、语音播报、大脑与 Omni 通话。',
    defaultModels: [
      { id: 'm_qwen_stt', model: 'qwen3-asr-flash-realtime', label: '千问实时听写', kind: 'stt', voice: '' },
      { id: 'm_qwen_tts', model: 'qwen3-tts-flash', label: '千问语音播报', kind: 'tts', voice: 'Cherry' },
      { id: 'm_qwen_llm', model: 'qwen-flash', label: '千问 Flash', kind: 'brain', voice: '' },
      { id: 'm_qwen_rt', model: 'qwen3.8-omni-flash-realtime', label: '千问 Omni 实时', kind: 'realtime', voice: 'Cherry' },
    ],
    presetHints: [
      { label: '+ 千问实时听写', model: 'qwen3-asr-flash-realtime', displayName: '千问实时听写', kind: 'stt', voice: '' },
      { label: '+ 千问语音播报', model: 'qwen3-tts-flash', displayName: '千问语音播报', kind: 'tts', voice: 'Cherry' },
      { label: '+ 千问 Omni 实时', model: 'qwen3.8-omni-flash-realtime', displayName: '千问 Omni 实时', kind: 'realtime', voice: 'Cherry' },
      { label: '+ 千问 Flash', model: 'qwen-flash', displayName: '千问 Flash', kind: 'brain', voice: '' },
    ],
  },
  {
    key: 'volcengine_voice',
    name: '火山新版豆包语音（识别 2.0 + 合成 3.0 · 单 API Key）',
    label: '火山豆包语音',
    provider: 'volcengine_voice',
    baseUrl: 'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
    consoleUrl: 'https://console.volcengine.com/speech/new',
    keyPlaceholder: '粘贴火山新版「豆包语音」单 API Key（不要填方舟 Key）',
    keyHelp: '务必进入新版控制台 console.volcengine.com/speech/new（不是旧版 AppID，也不是火山方舟）：左侧「开通管理」勾开流式识别 2.0 + 语音合成 3.0，再点左侧「API Key」复制 1 把密钥即可。',
    defaultModels: [
      { id: 'm_volc_asr2', model: 'volc.seedasr.sauc.duration', label: '豆包流式识别 2.0', kind: 'stt', voice: '' },
      { id: 'm_volc_auc2', model: 'volc.seedasr.auc', label: '豆包录音识别 2.0', kind: 'stt', voice: '' },
      { id: 'm_volc_tts3', model: 'doubao-seed-tts-3.0', label: '豆包团子 3.0', kind: 'tts', voice: 'multi_female_tuanzi_v3_uranus_bigtts' },
    ],
    presetHints: [
      { label: '+ 流式识别 2.0', model: 'volc.seedasr.sauc.duration', displayName: '豆包流式识别 2.0', kind: 'stt', voice: '' },
      { label: '+ 豆包合成 3.0', model: 'doubao-seed-tts-3.0', displayName: '豆包团子 3.0', kind: 'tts', voice: 'multi_female_tuanzi_v3_uranus_bigtts' },
      { label: '+ 豆包合成 2.0', model: 'seed-tts-2.0', displayName: '豆包合成 2.0', kind: 'tts', voice: 'zh_female_vv_uranus_bigtts' },
      { label: '+ 录音识别 2.0', model: 'volc.seedasr.auc', displayName: '豆包录音识别 2.0', kind: 'stt', voice: '' },
      { label: '+ Seeduplex (预留)', model: 'doubao-seeduplex', displayName: '豆包 Seeduplex', kind: 'realtime', voice: '' },
    ],
  },
  {
    key: 'gemini',
    name: 'Google Gemini（海外/Railway 免翻墙 · 1 把 Key 全包）',
    label: 'Google Gemini',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    consoleUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: '粘贴 Gemini API Key（AIza...）',
    keyHelp: '访问 aistudio.google.com/apikey 点一下 Create API Key 即可获取免费额度。Hub 部署在 Railway 时由海外服务器直连，国内华为手机免翻墙直接用。',
    defaultModels: [
      { id: 'm_gem_llm', model: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', kind: 'brain', voice: '' },
      { id: 'm_gem_stt', model: 'gemini-2.5-flash', label: 'Gemini 录音听写', kind: 'stt', voice: '' },
      { id: 'm_gem_tts', model: 'gemini-2.5-flash-preview-tts', label: 'Gemini 语音合成', kind: 'tts', voice: 'Kore' },
    ],
    presetHints: [
      { label: '+ gemini-2.5-flash', model: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', kind: 'brain', voice: '' },
      { label: '+ gemini-2.5-tts', model: 'gemini-2.5-flash-preview-tts', displayName: 'Gemini 语音合成', kind: 'tts', voice: 'Kore' },
    ],
  },
  {
    key: 'ark',
    name: '火山方舟 Ark（DeepSeek / 豆包语言模型）',
    label: '火山方舟 Ark',
    provider: 'openai_compat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: '粘贴火山方舟 API Key',
    keyHelp: '在火山方舟控制台创建 API Key，适合充当「组合模式」里的极速大脑（Flash / Lite）。',
    defaultModels: [
      { id: 'm_ark_flash', model: 'deepseek-v4-1-flash-261017', label: 'DeepSeek Flash', kind: 'brain', voice: '' },
    ],
    presetHints: [
      { label: '+ DeepSeek Flash', model: 'deepseek-v4-1-flash-261017', displayName: 'DeepSeek Flash', kind: 'brain', voice: '' },
      { label: '+ 豆包 2.0 Lite', model: 'doubao-seed-2-0-lite-260215', displayName: '豆包 2.0 Lite', kind: 'brain', voice: '' },
      { label: '+ DeepSeek V3', model: 'deepseek-v3-250324', displayName: 'DeepSeek V3', kind: 'brain', voice: '' },
    ],
  },
  {
    key: 'deepseek',
    name: 'DeepSeek 官方（语言模型）',
    label: 'DeepSeek 官方',
    provider: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: '粘贴 DeepSeek API Key（sk-...）',
    keyHelp: '从 platform.deepseek.com 获取，性价比极高的语音大脑。',
    defaultModels: [
      { id: 'm_ds_chat', model: 'deepseek-chat', label: 'DeepSeek Chat', kind: 'brain', voice: '' },
    ],
    presetHints: [
      { label: '+ deepseek-chat', model: 'deepseek-chat', displayName: 'DeepSeek Chat', kind: 'brain', voice: '' },
      { label: '+ deepseek-reasoner', model: 'deepseek-reasoner', displayName: 'DeepSeek Reasoner', kind: 'brain', voice: '' },
    ],
  },
  {
    key: 'openai',
    name: 'OpenAI 官方（语言 / 识别 / 合成 / Realtime）',
    label: 'OpenAI 官方',
    provider: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: '粘贴 OpenAI API Key（sk-proj-...）',
    keyHelp: '1 把 OpenAI 官方 Key 即可按需用于组合模式（听/想/说）或端到端 Realtime 极速通话。',
    defaultModels: [
      { id: 'm_oai_brain', model: 'gpt-4o-mini', label: 'GPT-4o Mini', kind: 'brain', voice: '' },
      { id: 'm_oai_stt', model: 'gpt-4o-mini-transcribe', label: 'OpenAI 实时听写', kind: 'stt', voice: '' },
      { id: 'm_oai_tts', model: 'gpt-4o-mini-tts', label: 'OpenAI 语音合成', kind: 'tts', voice: 'shimmer' },
      { id: 'm_oai_rt', model: 'gpt-realtime-mini', label: 'OpenAI Realtime', kind: 'realtime', voice: 'shimmer' },
    ],
    presetHints: [
      { label: '+ gpt-4o-mini', model: 'gpt-4o-mini', displayName: 'GPT-4o Mini', kind: 'brain', voice: '' },
      { label: '+ 实时听写', model: 'gpt-4o-mini-transcribe', displayName: 'OpenAI 实时听写', kind: 'stt', voice: '' },
      { label: '+ 语音合成', model: 'gpt-4o-mini-tts', displayName: 'OpenAI 语音合成', kind: 'tts', voice: 'shimmer' },
      { label: '+ Realtime 实时', model: 'gpt-realtime-mini', displayName: 'OpenAI Realtime', kind: 'realtime', voice: 'shimmer' },
    ],
  },
  {
    key: 'deepgram',
    name: 'Deepgram（全球流式听写 · Nova-3）',
    label: 'Deepgram',
    provider: 'deepgram',
    baseUrl: 'https://api.deepgram.com/v1',
    keyPlaceholder: '粘贴 Deepgram API Key',
    keyHelp: '全球首选流式实时听写，新账号送 $200 额度，中英混杂与编程术语极准。',
    defaultModels: [
      { id: 'm_dg_nova3', model: 'nova-3', label: 'Nova-3 多语种流式', kind: 'stt', voice: '' },
    ],
    presetHints: [
      { label: '+ nova-3', model: 'nova-3', displayName: 'Nova-3 多语种流式', kind: 'stt', voice: '' },
      { label: '+ nova-2', model: 'nova-2', displayName: 'Nova-2 流式', kind: 'stt', voice: '' },
    ],
  },
  {
    key: 'siliconflow',
    name: '硅基流动（OpenAI 兼容）',
    label: '硅基流动',
    provider: 'openai_compat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyPlaceholder: '粘贴 SiliconFlow API Key（sk-...）',
    keyHelp: '国内高速聚合接口，支持点「获取可用模型」自动拉取。',
    defaultModels: [
      { id: 'm_sf_ds', model: 'deepseek-ai/DeepSeek-V3', label: 'DeepSeek-V3', kind: 'brain', voice: '' },
    ],
    presetHints: [
      { label: '+ DeepSeek-V3', model: 'deepseek-ai/DeepSeek-V3', displayName: 'DeepSeek-V3', kind: 'brain', voice: '' },
      { label: '+ Qwen2.5-72B', model: 'Qwen/Qwen2.5-72B-Instruct', displayName: 'Qwen2.5-72B', kind: 'brain', voice: '' },
    ],
  },
  {
    key: 'openrouter',
    name: 'OpenRouter（全球多模型聚合）',
    label: 'OpenRouter',
    provider: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: '粘贴 OpenRouter API Key（sk-or-...）',
    keyHelp: '一把 Key 路由 Claude / GPT / DeepSeek / Gemini 等主流大脑。',
    defaultModels: [
      { id: 'm_or_mini', model: 'openai/gpt-4o-mini', label: 'GPT-4o Mini', kind: 'brain', voice: '' },
    ],
    presetHints: [
      { label: '+ openai/gpt-4o-mini', model: 'openai/gpt-4o-mini', displayName: 'GPT-4o Mini', kind: 'brain', voice: '' },
      { label: '+ anthropic/claude-3.5-haiku', model: 'anthropic/claude-3.5-haiku', displayName: 'Claude 3.5 Haiku', kind: 'brain', voice: '' },
    ],
  },
];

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
    sub: '千问听写 + 播报 + Omni 1-Key 全包',
    provider: 'dashscope',
    label: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen3-asr-flash-realtime',
    defaultVoice: 'Cherry',
    resourceId: '',
    modelChips: [
      { label: '千问纯实时听写 (qwen3-asr-flash-realtime)', value: 'qwen3-asr-flash-realtime' },
      { label: '千问语音播报 (qwen3-tts-flash)', value: 'qwen3-tts-flash' },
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
  volcengine_voice: [
    { label: '团子 3.0 女声', value: 'multi_female_tuanzi_v3_uranus_bigtts' },
    { label: 'vv 自然女声 (2.0)', value: 'zh_female_vv_uranus_bigtts' },
    { label: '小荷 温柔女声 (2.0)', value: 'zh_female_xiaohe_uranus_bigtts' },
    { label: '阳光男声 (2.0)', value: 'zh_male_m191_uranus_bigtts' },
  ],
  volcengine_tts: [
    { label: 'vv 自然女声', value: 'zh_female_vv_uranus_bigtts' },
    { label: '小荷 温柔女声', value: 'zh_female_xiaohe_uranus_bigtts' },
    { label: '阳光男声', value: 'zh_male_m191_uranus_bigtts' },
    { label: '涛诚 稳重男声', value: 'zh_male_taocheng_uranus_bigtts' },
  ],
  dashscope: [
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

export const REALTIME_VOICE_OPTIONS = {
  dashscope: [
    { label: 'Tina (千问 Omni 拟真女声)', value: 'Tina' },
    { label: 'Cherry (清甜女声)', value: 'Cherry' },
    { label: 'Serena (知性女声)', value: 'Serena' },
    { label: 'Ethan (温和男声)', value: 'Ethan' },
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

/**
 * Returns the effective editable model entries for a credential.
 * Honors explicit `cred.models` if present, otherwise synthesizes clean entries from legacy fields.
 */
export function getCredentialModels(cred) {
  if (!cred) return [];
  if (Array.isArray(cred.models) && cred.models.length > 0) {
    return cred.models
      .filter(m => m && m.model)
      .map((m, idx) => ({
        id: String(m.id || `m_${idx + 1}`),
        model: String(m.model).trim(),
        label: String(m.label || m.model).trim(),
        kind: String(m.kind || 'brain').toLowerCase(),
        voice: String(m.voice || '').trim(),
      }));
  }
  const p = String(cred.provider || '').toLowerCase();
  if (p === 'volcengine_voice') {
    const res = String(cred.resourceId || 'volc.seedasr.sauc.duration').trim();
    const list = [
      { id: 'legacy_stt', model: res, label: res.includes('.sauc') ? '豆包流式识别 2.0' : res, kind: 'stt', voice: '' },
    ];
    if (cred.defaultVoice || /3\.0|seed-tts/i.test(String(cred.defaultModel || ''))) {
      const tm = String(cred.defaultModel || 'doubao-seed-tts-3.0').trim();
      list.push({
        id: 'legacy_tts',
        model: tm,
        label: /3\.0/i.test(tm) ? '豆包合成 3.0' : '豆包合成 2.0',
        kind: 'tts',
        voice: String(cred.defaultVoice || 'multi_female_tuanzi_v3_uranus_bigtts'),
      });
    }
    return list;
  }
  if (p === 'volcengine_asr') {
    const res = String(cred.resourceId || 'volc.bigasr.auc_turbo').trim();
    return [{ id: 'legacy_asr', model: res, label: res.includes('.sauc') ? '豆包流式识别 2.0' : res, kind: 'stt', voice: '' }];
  }
  if (p === 'volcengine_tts') {
    const res = String(cred.resourceId || 'seed-tts-2.0').trim();
    return [{
      id: 'legacy_tts',
      model: res,
      label: /3\.0/i.test(res) ? '豆包合成 3.0' : res,
      kind: 'tts',
      voice: String(cred.defaultVoice || (/3\.0/i.test(res) ? 'multi_female_tuanzi_v3_uranus_bigtts' : 'zh_female_vv_uranus_bigtts')),
    }];
  }
  if (p === 'deepgram') {
    const m = String(cred.defaultModel || 'nova-3').trim();
    return [{ id: 'legacy_dg', model: m, label: m, kind: 'stt', voice: '' }];
  }
  if (p === 'dashscope') {
    const m = String(cred.defaultModel || 'qwen3-asr-flash-realtime').trim();
    const list = [
      { id: 'legacy_ds_stt', model: /asr/i.test(m) ? m : 'qwen3-asr-flash-realtime', label: '千问实时听写', kind: 'stt', voice: '' },
      { id: 'legacy_ds_tts', model: 'qwen3-tts-flash', label: '千问语音播报', kind: 'tts', voice: 'Cherry' },
      { id: 'legacy_ds_rt', model: /omni/i.test(m) ? m : 'qwen3.8-omni-flash-realtime', label: '千问 Omni 实时', kind: 'realtime', voice: String(cred.defaultVoice || 'Tina') },
      { id: 'legacy_ds_llm', model: !/asr|omni|realtime|tts/i.test(m) ? m : 'qwen-flash', label: '千问 Flash', kind: 'brain', voice: '' },
    ];
    return list;
  }
  if (p === 'gemini') {
    const m = String(cred.defaultModel || 'gemini-2.5-flash').trim();
    return [
      { id: 'legacy_gem_llm', model: m, label: m, kind: 'brain', voice: '' },
      { id: 'legacy_gem_stt', model: m, label: `${m} (听写)`, kind: 'stt', voice: '' },
      { id: 'legacy_gem_tts', model: /tts/i.test(m) ? m : 'gemini-2.5-flash-preview-tts', label: 'Gemini 合成', kind: 'tts', voice: String(cred.defaultVoice || 'Kore') },
    ];
  }
  // openai_compat
  const host = extractHostFromUrl(cred.baseUrl).toLowerCase();
  const m = String(cred.defaultModel || '').trim();
  if (host === 'api.openai.com') {
    return [
      { id: 'legacy_oai_llm', model: m || 'gpt-4o-mini', label: m || 'gpt-4o-mini', kind: 'brain', voice: '' },
      { id: 'legacy_oai_stt', model: 'gpt-4o-mini-transcribe', label: 'OpenAI 实时听写', kind: 'stt', voice: '' },
      { id: 'legacy_oai_tts', model: 'gpt-4o-mini-tts', label: 'OpenAI 合成', kind: 'tts', voice: String(cred.defaultVoice || 'shimmer') },
      { id: 'legacy_oai_rt', model: 'gpt-realtime-mini', label: 'OpenAI Realtime', kind: 'realtime', voice: String(cred.defaultVoice || 'shimmer') },
    ];
  }
  const inferredKind = /whisper|transcribe|\basr\b|sensevoice/i.test(m)
    ? 'stt'
    : /\btts\b|speech|cosyvoice/i.test(m)
      ? 'tts'
      : /realtime|omni/i.test(m)
        ? 'realtime'
        : 'brain';
  return [{
    id: 'legacy_oai_single',
    model: m || inferDefaultBrainModel(cred),
    label: m || inferDefaultBrainModel(cred),
    kind: inferredKind,
    voice: inferredKind === 'tts' ? String(cred.defaultVoice || 'alloy') : '',
  }];
}

/**
 * Returns the distinct capability kinds supported by a concrete credential: subset of ['brain', 'stt', 'tts', 'realtime'].
 */
export function getCredentialCapabilities(cred) {
  if (!cred) return [];
  const models = getCredentialModels(cred);
  const kinds = new Set(models.map(m => m.kind));
  const order = ['brain', 'stt', 'tts', 'realtime'];
  return order.filter(k => kinds.has(k));
}

export function credentialSupportsStage(cred, stage) {
  if (!cred) return false;
  if (Array.isArray(cred.models) && cred.models.length > 0) {
    return cred.models.some(m => m && String(m.kind || '').toLowerCase() === stage);
  }
  const caps = getCredentialCapabilities(cred);
  if (caps.includes(stage)) return true;
  // Keep legacy openai_compat custom relays usable as stt/tts if explicitly configured that way
  return false;
}

export function findBuiltinPresetForCredential(cred) {
  if (!cred) return null;
  const p = String(cred.provider || '').toLowerCase();
  const host = extractHostFromUrl(cred.baseUrl).toLowerCase();
  if (p === 'volcengine_voice') return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'volcengine_voice') || null;
  if (p === 'dashscope') return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'dashscope') || null;
  if (p === 'deepgram') return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'deepgram') || null;
  if (p === 'gemini') return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'gemini') || null;
  if (p === 'openai_compat') {
    if (host === 'api.openai.com') return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'openai') || null;
    if (host.includes('deepseek.com')) return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'deepseek') || null;
    if (host.includes('volces.com') || host.includes('ark.')) return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'ark') || null;
    if (host.includes('siliconflow')) return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'siliconflow') || null;
    if (host.includes('openrouter.ai')) return BUILTIN_PROVIDER_DIRECTORY.find(d => d.key === 'openrouter') || null;
  }
  return null;
}

export function isModelIdStreamingStt(provider = '', modelId = '', baseUrl = '') {
  const p = String(provider || '').toLowerCase();
  const m = String(modelId || '').toLowerCase();
  const u = String(baseUrl || '').toLowerCase();
  if (p === 'dashscope' || p === 'deepgram') return true;
  if (p === 'volcengine_asr' || p === 'volcengine_voice') {
    return m.includes('.sauc') || u.includes('/sauc/');
  }
  if (p === 'openai_compat') {
    return extractHostFromUrl(baseUrl).toLowerCase() === 'api.openai.com' || /realtime|stream/i.test(m);
  }
  return false;
}

export function formatChatStageOptionLabel(cred, stage) {
  if (!cred) return '手机自带免费';
  const models = getCredentialModels(cred).filter(m => m.kind === stage);
  const primary = models[0] || null;
  if (stage === 'stt') {
    const isStream = primary
      ? isModelIdStreamingStt(cred.provider, primary.model, cred.baseUrl)
      : isCredentialStreamingStt(cred);
    const tag = isStream ? '流式' : '录音';
    const base = primary?.label && primary.label !== primary.model
      ? primary.label
      : cred.label;
    return base.includes(tag) ? base : `${base} (${tag})`;
  }
  if (stage === 'tts') {
    if (primary?.label && primary.label !== primary.model) {
      return primary.label;
    }
    return cred.label;
  }
  return cred.label;
}

/**
 * Builds clean dropdown options for a given Control Center stage ('stt' | 'brain' | 'tts' | 'realtime').
 * Value is `'cred:<id>'` when a provider has 1 model of that kind, or `'cred:<id>::<model>'` when multiple exist.
 */
export function getStageModelOptions(stage, credentials = []) {
  const options = [];
  for (const cred of (credentials || [])) {
    if (!cred || cred.enabled === false) continue;
    const matchedModels = getCredentialModels(cred).filter(m => m.kind === stage);
    if (matchedModels.length === 0) continue;
    const decorateStt = (text, modelId) => {
      if (stage !== 'stt') return text;
      const tag = isModelIdStreamingStt(cred.provider, modelId, cred.baseUrl) ? '流式' : '录音';
      return text.includes(tag) ? text : `${text} (${tag})`;
    };
    if (matchedModels.length === 1) {
      const m = matchedModels[0];
      const rawDisplay = m.label && m.label !== m.model
        ? m.label
        : cred.label;
      const display = decorateStt(rawDisplay, m.model);
      options.push({
        value: `cred:${cred.id}`,
        credId: cred.id,
        model: m.model,
        voice: m.voice || cred.defaultVoice || '',
        streaming: stage === 'stt' ? isModelIdStreamingStt(cred.provider, m.model, cred.baseUrl) : false,
        label: display,
        shortLabel: m.label || cred.label,
        cred,
      });
    } else {
      for (const m of matchedModels) {
        const rawDisplay = m.label && m.label !== m.model ? m.label : `${cred.label} · ${m.model}`;
        options.push({
          value: `cred:${cred.id}::${m.model}`,
          credId: cred.id,
          model: m.model,
          voice: m.voice || cred.defaultVoice || '',
          streaming: stage === 'stt' ? isModelIdStreamingStt(cred.provider, m.model, cred.baseUrl) : false,
          label: decorateStt(rawDisplay, m.model),
          shortLabel: m.label || m.model,
          cred,
        });
      }
    }
  }
  return options;
}

export function getStageModelSelectValue(stageCfg, stage, credentials = []) {
  if (!stageCfg || !stageCfg.provider || stageCfg.provider === 'native') return 'native';
  const matched = resolveStageCred(stageCfg, credentials);
  if (!matched) return `missing:${stageCfg.provider}`;
  const kindModels = getCredentialModels(matched).filter(m => m.kind === stage);
  if (kindModels.length > 1) {
    const exact = kindModels.find(m => m.model === stageCfg.model);
    return `cred:${matched.id}::${(exact || kindModels[0]).model}`;
  }
  return `cred:${matched.id}`;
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
  if (Array.isArray(cred.models) && cred.models.length > 0) {
    const exact = cred.models.find(item => item && item.kind === stage && item.model);
    if (exact) return String(exact.model).trim();
  }
  const m = String(cred.defaultModel || '').trim();
  if (cred.provider === 'volcengine_voice') {
    if (stage === 'tts') return String(cred.defaultModel || 'doubao-seed-tts-3.0').trim() || 'doubao-seed-tts-3.0';
    if (stage === 'realtime') return 'doubao-seeduplex';
    return String(cred.resourceId || '').trim() || 'volc.seedasr.sauc.duration';
  }
  if (cred.provider === 'volcengine_asr') {
    return String(cred.resourceId || '').trim() || 'volc.bigasr.auc_turbo';
  }
  if (cred.provider === 'volcengine_tts') {
    return String(cred.resourceId || '').trim() || 'seed-tts-2.0';
  }
  if (cred.provider === 'dashscope') {
    if (stage === 'stt') return /asr/i.test(m) ? m : 'qwen3-asr-flash-realtime';
    if (stage === 'tts') return /tts/i.test(m) ? m : 'qwen3-tts-flash';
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

export function inferStageVoiceForCred(cred, prevVoice = '', modelId = '') {
  if (!cred) return 'system-default';
  if (Array.isArray(cred.models) && cred.models.length > 0) {
    const match = (modelId && cred.models.find(item => item && item.kind === 'tts' && item.model === modelId && item.voice))
      || cred.models.find(item => item && item.kind === 'tts' && item.voice);
    if (match?.voice) return String(match.voice).trim();
  }
  const v = String(cred.defaultVoice || '').trim();
  if (v && !(cred.provider === 'dashscope' && /^(?:tina|alloy|system-default)$/i.test(v))) return v;
  const pv = String(prevVoice || '').trim();
  if (cred.provider === 'dashscope') {
    return pv && !/^(?:tina|alloy|system-default)$/i.test(pv) ? pv : 'Cherry';
  }
  if (cred.provider === 'volcengine_tts' || cred.provider === 'volcengine_voice') {
    const isV3 = /3\.0/i.test(String(modelId || cred.resourceId || cred.defaultModel || '')) || /voice\.cn-beijing\.volces\.com|text-to-speech/i.test(String(cred.baseUrl || ''));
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

  const rawRest = val.slice(5);
  const sepIdx = rawRest.indexOf('::');
  const credId = sepIdx >= 0 ? rawRest.slice(0, sepIdx) : rawRest;
  const explicitModel = sepIdx >= 0 ? rawRest.slice(sepIdx + 2).trim() : '';
  const cred = (credentials || []).find(c => c.id === credId);
  if (!cred) {
    return buildStageConfigFromSelectValue('native', stage, credentials, prevStage);
  }

  const matchedEntry = explicitModel
    ? getCredentialModels(cred).find(m => m.kind === stage && m.model === explicitModel) || null
    : null;
  const model = explicitModel || inferStageModelForCred(cred, stage);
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
    voice: matchedEntry?.voice || inferStageVoiceForCred(cred, prevStage?.voice, model),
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
  if (cred.provider === 'volcengine_voice') {
    const caps = getCredentialCapabilities(cred);
    if (caps.includes('stt')) next.sttVal = val;
    if (caps.includes('tts')) next.ttsVal = val;
    return next;
  }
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
    const caps = getCredentialCapabilities(cred);
    if (caps.includes('stt')) next.sttVal = val;
    if (caps.includes('tts')) next.ttsVal = val;
    if (next.brainVal === 'native' && caps.includes('brain')) {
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
    const raw = target.slice(5);
    const id = raw.includes('::') ? raw.slice(0, raw.indexOf('::')) : raw;
    return creds.some(c => c.id === id);
  };
  return (hasValidCloudCred(sttTarget) || hasValidCloudCred(ttsTarget)) ? '已配置' : '默认';
}

/**
 * Resolve a concrete stageOverride config for an independent feature route (`'native' | 'follow_walk' | 'cred:<id>' | 'cred:<id>::<model>'`).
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
    const rawRest = clean.slice(5);
    const sepIdx = rawRest.indexOf('::');
    const cid = sepIdx >= 0 ? rawRest.slice(0, sepIdx) : rawRest;
    const explicitModel = sepIdx >= 0 ? rawRest.slice(sepIdx + 2).trim() : '';
    const cred = (credentials || []).find(c => c.id === cid);
    if (!cred || !providerSupportsStage(cred.provider, stage)) return null;
    const matchedEntry = explicitModel
      ? getCredentialModels(cred).find(m => m.kind === stage && m.model === explicitModel) || null
      : null;
    if (stage === 'stt') {
      return {
        provider: cred.provider,
        credId: cred.id,
        model: explicitModel || inferStageModelForCred(cred, 'stt'),
        language: 'zh-CN',
        thinkingLevel: 'low',
        fallbackChain: [],
      };
    }
    if (stage === 'tts') {
      const model = explicitModel || inferStageModelForCred(cred, 'tts');
      return {
        provider: cred.provider,
        credId: cred.id,
        model,
        voice: matchedEntry?.voice || inferStageVoiceForCred(cred, '', model),
        format: 'mp3',
        speed: 1.0,
      };
    }
    return {
      provider: cred.provider,
      credId: cred.id,
      model: explicitModel || inferDefaultBrainModel(cred),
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
  const chatStt = String(prefs?.chatSttTarget || '');
  const chatTts = String(prefs?.chatTtsTarget || '');
  if (chatStt === `cred:${credId}` || chatStt.startsWith(`cred:${credId}::`)) {
    tags.push({ key: 'chat_stt', label: '聊天·听', tone: 'stt' });
  }
  if (chatTts === `cred:${credId}` || chatTts.startsWith(`cred:${credId}::`)) {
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
    if (extractHostFromUrl(cred.baseUrl).toLowerCase() === 'api.openai.com') return true;
    return Array.isArray(cred.models) && cred.models.some(m => m && m.kind === 'realtime');
  }
  return false;
}

export function isCredentialStreamingStt(cred, stageCfg = null) {
  if (!cred) return false;
  if (cred.provider === 'dashscope' || cred.provider === 'deepgram') return true;
  if (cred.provider === 'volcengine_asr' || cred.provider === 'volcengine_voice') {
    const catalogStt = Array.isArray(cred.models) ? cred.models.find(m => m && m.kind === 'stt')?.model || '' : '';
    const resId = String(stageCfg?.model || catalogStt || cred.resourceId || '').toLowerCase();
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
      reason: (sttCred?.provider === 'volcengine_asr' || sttCred?.provider === 'volcengine_voice')
        ? '当前为火山录音版（auc），把模型 ID 切为 volc.seedasr.sauc.duration 即可开启实时流式免提'
        : '配置豆包流式 2.0 / 阿里云百炼 / Deepgram / OpenAI 即可开启实时流式免提',
    };
  }
  const earLabel = (sttCred.provider === 'volcengine_asr' || sttCred.provider === 'volcengine_voice')
    ? '豆包流式 2.0'
    : sttCred.provider === 'dashscope'
      ? '千问实时听写'
      : sttCred.provider === 'deepgram'
        ? 'Deepgram 流式'
        : 'OpenAI 实时听写';
  return { supported: true, mode: 'pipeline', label: `实时流式 · ${earLabel}`, credId: sttCred.id, reason: '' };
}

/**
 * Plain-language capability tags for each Provider card in "AI 模型库".
 */
export function getCredentialCapabilityBadges(cred) {
  if (!cred) return [];
  const badges = [];
  if (cred.provider === 'volcengine_voice') {
    const caps = getCredentialCapabilities(cred);
    if (caps.includes('stt')) {
      badges.push(isCredentialStreamingStt(cred)
        ? { key: 'stream_stt', label: '⚡ 流式听写', tone: 'ok' }
        : { key: 'batch_stt', label: '🎙️ 录音听写', tone: 'warn' });
    }
    if (caps.includes('tts')) {
      badges.push({ key: 'tts', label: '🔊 播报', tone: 'ok' });
    }
    if (caps.includes('realtime')) {
      badges.push({ key: 'realtime', label: '⚡ 端到端', tone: 'ok' });
    }
    return badges;
  }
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
    badges.push({ key: 'tts', label: '🔊 播报', tone: 'ok' });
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
    const earLabel = (sttCred.provider === 'volcengine_asr' || sttCred.provider === 'volcengine_voice')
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
  if (sttCred.provider === 'volcengine_asr' || sttCred.provider === 'volcengine_voice') {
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

function hasUsableCredentialSecret(cred) {
  if (!cred || cred.enabled === false) return false;
  if (cred.hasApiKey === false && cred.hasAccessToken === false) return false;
  if (cred.hasApiKey || (cred.hasAppId && cred.hasAccessToken) || cred.hasAccessToken) return true;
  if (cred.apiKey || cred.accessToken) return true;
  const hasExplicitFlags = 'hasApiKey' in cred || 'hasAccessToken' in cred || 'apiKey' in cred || 'accessToken' in cred;
  return !hasExplicitFlags;
}

/**
 * Returns true only when the user has a complete, enabled cloud AI voice setup backing the
 * active mode/profile (so bottom center tab upgrades from classic "Files" to the AI Command Orb).
 */
export function hasReadyCloudVoiceConfig(voiceCfg) {
  if (!voiceCfg || typeof voiceCfg !== 'object') return false;
  const creds = (Array.isArray(voiceCfg.credentials) ? voiceCfg.credentials : []).filter(hasUsableCredentialSecret);
  if (creds.length === 0) return false;

  const prefs = voiceCfg.prefs || {};
  const mode = String(prefs.voiceMode || 'pipeline').toLowerCase();
  if (mode === 'realtime') {
    const rtCred = (prefs.realtimeCredId && creds.find(c => c.id === prefs.realtimeCredId && isCredentialRealtimeCapable(c)))
      || creds.find(c => isCredentialRealtimeCapable(c))
      || null;
    return Boolean(rtCred);
  }

  const prof = voiceCfg.activeProfile || null;
  if (!prof || prof.id === 'native') return false;
  let hasResolvedCloudStage = false;
  for (const st of [prof.stt, prof.brain, prof.tts]) {
    if (!st || !st.provider || st.provider === 'native') continue;
    const resolved = resolveStageCred(st, creds);
    if (!resolved) {
      return false;
    }
    hasResolvedCloudStage = true;
  }
  return hasResolvedCloudStage;
}
