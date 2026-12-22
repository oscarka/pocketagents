import { h, Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { applyLangToDom, getLangPref, translateZhStringToEn } from '../utils/i18n.js';
import {
  BUILTIN_PROVIDER_DIRECTORY,
  PROTOCOL_LABELS,
  REALTIME_VOICE_OPTIONS,
  TTS_VOICE_OPTIONS,
  buildRoutingProfilePayload,
  computeSelectionAfterDelete,
  computeSmartDefaultSelection,
  diagnoseVoiceCombination,
  extractHostFromUrl,
  findBuiltinPresetForCredential,
  formatChatStageOptionLabel,
  getCredentialActiveRoles,
  getCredentialCapabilities,
  getCredentialModels,
  getStageModelOptions,
  getStageModelSelectValue,
  getStageSelectValue,
  isCredentialRealtimeCapable,
  isCredentialStreamingStt,
  isModelIdStreamingStt,
  resolveFeatureStageConfig,
} from '../voice/provider-routing.js';

export interface ModelCatalogEntry {
  id: string;
  model: string;
  label: string;
  kind: 'brain' | 'stt' | 'tts' | 'realtime';
  voice: string;
}

export interface PublicCredential {
  id: string;
  provider: string;
  label: string;
  baseUrl: string;
  resourceId: string;
  defaultModel: string;
  defaultVoice: string;
  models?: ModelCatalogEntry[];
  enabled: boolean;
  active: boolean;
  hasApiKey?: boolean;
  hasAppId?: boolean;
  hasAccessToken?: boolean;
  authSummary: string;
}

export interface StageConfig {
  provider: string;
  credId: string;
  model: string;
  language?: string;
  thinkingLevel?: string;
  maxTokens?: number;
  voice?: string;
  format?: string;
  speed?: number;
  fallbackChain?: Array<{ provider: string; credId: string; model: string; thinkingLevel?: string }>;
}

export interface VoiceProfile {
  id: string;
  name: string;
  builtin?: boolean;
  stt: StageConfig;
  brain: StageConfig;
  tts: StageConfig;
}

export interface VoicePrefs {
  activeProfileId: string;
  voiceMode?: 'pipeline' | 'realtime';
  realtimeCredId?: string;
  realtimeModel?: string;
  realtimeVoice?: string;
  streamingSttEnabled?: boolean;
  l2Policy: 'pin' | 'screen_only';
  proactiveBriefing: 'approvals' | 'all' | 'manual';
  briefingDetail?: 'detailed' | 'verbatim' | 'concise';
  autoVad: boolean;
  vadSilenceMs: number;
  autoListenAfterBriefing: boolean;
  duckMusicMode: boolean;
  useByokForChatStt: boolean;
  useByokForChatTts: boolean;
  chatSttTarget?: string;
  chatTtsTarget?: string;
  autoPlayWalkReplies: boolean;
  speechRate: number;
}

export interface VoiceConfigState {
  storageMode: string;
  catalog: any[];
  credentials: PublicCredential[];
  profiles: VoiceProfile[];
  prefs: VoicePrefs;
  activeProfile: VoiceProfile;
  streamCapability?: {
    supported: boolean;
    mode: string;
    adapter: string;
    providerLabel: string;
    model: string;
    voice?: string;
    reason?: string;
  };
  activePin?: any;
}

type ProviderKind =
  | 'openai_compat'
  | 'gemini'
  | 'volcengine_voice'
  | 'volcengine_asr'
  | 'volcengine_tts'
  | 'dashscope'
  | 'deepgram';

interface ProviderDraft {
  id: string;
  entryTab: 'builtin' | 'custom';
  presetKey: string;
  provider: ProviderKind;
  label: string;
  baseUrl: string;
  volcAuthMode: 'apiKey' | 'appToken';
  apiKey: string;
  appId: string;
  accessToken: string;
  models: ModelCatalogEntry[];
  setAsDefault: boolean;
}

interface HealthCheckStep {
  key: string;
  title: string;
  ok: boolean;
  warn?: boolean;
  latencyMs?: number;
  badgeText?: string;
  detail?: string;
  credId?: string;
}

export interface VoiceProviderSheetProps {
  open: boolean;
  onClose: () => void;
  config: VoiceConfigState;
  loadingCfg: boolean;
  initialView?: 'models' | 'walk' | 'chat' | 'list' | 'add' | 'bench';
  initialEditCredId?: string;
  onConfigChange: (next: VoiceConfigState) => void;
  onUpdatePrefs: (patch: Partial<VoicePrefs>) => Promise<void>;
  onSoundCheck: () => Promise<void>;
  onUnlockAudio?: () => void;
  onPlayTestAudio?: (base64: string, mimeType?: string) => Promise<boolean>;
  soundChecking: boolean;
  soundCheckMsg: { ok: boolean; text: string } | null;
  onClearSoundCheckMsg: () => void;
  onRunBenchTurn: () => Promise<void>;
  onToggleBenchVoice: () => Promise<void>;
  benchDryRun: boolean;
  onSetBenchDryRun: (v: boolean) => void;
  benchText: string;
  onSetBenchText: (v: string) => void;
  benchRunning: boolean;
  benchRecording: boolean;
  benchReport: any;
  apiCall: (path: string, options?: RequestInit) => Promise<Response>;
  toast: (msg: string) => void;
}

// ── Crisp inline Apple/Lucide-style SVG icons (zero emoji rendering variance) ──

const BackChevronSvg = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M15 18l-6-6 6-6" />
  </svg>
);

const CloseSvg = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
    <path d="M18 6L6 18M6 6l12 12" />
  </svg>
);

const PlusSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const MicSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" y1="19" x2="12" y2="22" />
  </svg>
);

const BrainSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4L12 3z" />
    <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
  </svg>
);

const SpeakerSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

const BoltSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </svg>
);

const PulseSvg = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
  </svg>
);

const CheckCircleSvg = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9.5" />
    <path d="M8.5 12.2l2.4 2.4 4.8-5" />
  </svg>
);

const AlertCircleSvg = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9.5" />
    <line x1="12" y1="8" x2="12" y2="12.5" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);

const ShieldSvg = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);

const InfoSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);

const TrashSvg = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </svg>
);

const StarRowSvg = ({ filled }: { filled: number }) => (
  <span class="vp-star-row">
    {[1, 2, 3, 4, 5].map(idx => (
      <svg
        key={idx}
        width="11"
        height="11"
        viewBox="0 0 24 24"
        fill={idx <= filled ? '#f59e0b' : 'none'}
        stroke={idx <= filled ? '#f59e0b' : '#cbd5e1'}
        stroke-width="2"
      >
        <polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2" />
      </svg>
    ))}
  </span>
);

function renderCapIcon(kind: string, size = 13) {
  if (kind === 'stt') return <span class="vp-cap-glyph asr"><MicSvg size={size} /></span>;
  if (kind === 'tts') return <span class="vp-cap-glyph tts"><SpeakerSvg size={size} /></span>;
  if (kind === 'realtime') return <span class="vp-cap-glyph rt"><BoltSvg size={size} /></span>;
  return <span class="vp-cap-glyph llm"><BrainSvg size={size} /></span>;
}

function getKindMeta(kind: string): { text: string; cls: string } {
  if (kind === 'stt') return { text: '识别', cls: 'asr' };
  if (kind === 'tts') return { text: '合成', cls: 'tts' };
  if (kind === 'realtime') return { text: '端到端', cls: 'rt' };
  return { text: '语言', cls: 'llm' };
}

interface ProviderBrandMeta {
  code: string;
  tone: string;
  shortDesc: string;
}

const PROVIDER_BRAND_MAP: Record<string, ProviderBrandMeta> = {
  volcengine_voice: { code: '豆', tone: 'blue', shortDesc: '流式识别 · 语音合成' },
  volcengine_asr: { code: '豆', tone: 'blue', shortDesc: '流式 / 录音识别' },
  volcengine_tts: { code: '豆', tone: 'sky', shortDesc: '豆包人声合成' },
  ark: { code: '方', tone: 'indigo', shortDesc: 'DeepSeek · 豆包大脑' },
  deepseek: { code: 'DS', tone: 'navy', shortDesc: '高性价比语言大脑' },
  openai: { code: 'OA', tone: 'emerald', shortDesc: '全能 · Realtime 实时' },
  dashscope: { code: '千', tone: 'violet', shortDesc: '国内最省心 · 1 Key 全包' },
  deepgram: { code: 'DG', tone: 'cyan', shortDesc: '全球流式 · Nova-3' },
  gemini: { code: 'G', tone: 'purple', shortDesc: 'Railway 免翻墙 · 全包' },
  siliconflow: { code: '硅', tone: 'sky', shortDesc: '国内多模型聚合' },
  openrouter: { code: 'OR', tone: 'slate', shortDesc: '全球多模型聚合' },
};

function getProviderBrandMeta(presetOrProvider: string, baseUrl = ''): ProviderBrandMeta {
  const key = String(presetOrProvider || '').toLowerCase();
  if (PROVIDER_BRAND_MAP[key]) return PROVIDER_BRAND_MAP[key];
  const url = String(baseUrl || '').toLowerCase();
  if (url.includes('volces.com') || url.includes('bytedance.com')) return PROVIDER_BRAND_MAP.ark;
  if (url.includes('deepseek.com')) return PROVIDER_BRAND_MAP.deepseek;
  if (url.includes('openai.com')) return PROVIDER_BRAND_MAP.openai;
  if (url.includes('dashscope') || url.includes('aliyuncs.com')) return PROVIDER_BRAND_MAP.dashscope;
  if (url.includes('deepgram.com')) return PROVIDER_BRAND_MAP.deepgram;
  if (url.includes('generativelanguage.googleapis.com')) return PROVIDER_BRAND_MAP.gemini;
  if (url.includes('siliconflow')) return PROVIDER_BRAND_MAP.siliconflow;
  if (url.includes('openrouter.ai')) return PROVIDER_BRAND_MAP.openrouter;
  return { code: 'API', tone: 'slate', shortDesc: 'OpenAI 兼容接口' };
}

function cloneModels(models: ModelCatalogEntry[] = []): ModelCatalogEntry[] {
  return models.map((m, idx) => ({
    id: String(m.id || `m_${Date.now()}_${idx}`),
    model: String(m.model || ''),
    label: String(m.label || m.model || ''),
    kind: (['brain', 'stt', 'tts', 'realtime'].includes(m.kind) ? m.kind : 'brain') as ModelCatalogEntry['kind'],
    voice: String(m.voice || ''),
  }));
}

function makeDraftFromBuiltinPreset(presetKey = 'dashscope', apiKey = ''): ProviderDraft {
  const preset = BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === presetKey) || BUILTIN_PROVIDER_DIRECTORY[0];
  const isEn = getLangPref() === 'en';
  const baseModels = cloneModels(preset.defaultModels as ModelCatalogEntry[]);
  return {
    id: '',
    entryTab: 'builtin',
    presetKey: preset.key,
    provider: preset.provider as ProviderKind,
    label: isEn ? translateZhStringToEn(preset.label) : preset.label,
    baseUrl: preset.baseUrl,
    volcAuthMode: 'apiKey',
    apiKey,
    appId: '',
    accessToken: '',
    models: isEn ? baseModels.map(m => ({ ...m, label: translateZhStringToEn(m.label) })) : baseModels,
    setAsDefault: true,
  };
}

function makeCustomBlankDraft(apiKey = '', baseUrl = '', label = ''): ProviderDraft {
  return {
    id: '',
    entryTab: 'custom',
    presetKey: '',
    provider: 'openai_compat',
    label,
    baseUrl,
    volcAuthMode: 'apiKey',
    apiKey,
    appId: '',
    accessToken: '',
    models: [{ id: `m_custom_${Date.now()}`, model: '', label: '', kind: 'brain', voice: '' }],
    setAsDefault: true,
  };
}

function makeDraftFromCredential(cred: PublicCredential): ProviderDraft {
  const preset = findBuiltinPresetForCredential(cred);
  const existingModels = getCredentialModels(cred) as ModelCatalogEntry[];
  return {
    id: cred.id,
    entryTab: preset ? 'builtin' : 'custom',
    presetKey: preset?.key || '',
    provider: (cred.provider as ProviderKind) || 'openai_compat',
    label: cred.label || '',
    baseUrl: cred.baseUrl || '',
    volcAuthMode: (!cred.hasApiKey && (cred.hasAppId || cred.hasAccessToken)) ? 'appToken' : 'apiKey',
    apiKey: '',
    appId: '',
    accessToken: '',
    models: cloneModels(existingModels),
    setAsDefault: false,
  };
}

function getPresetHintsForDraft(draft: ProviderDraft) {
  if (draft.presetKey) {
    const preset = BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === draft.presetKey);
    if (preset?.presetHints) return preset.presetHints;
  }
  if (draft.provider === 'volcengine_voice') {
    return BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === 'volcengine_voice')?.presetHints || [];
  }
  if (draft.provider === 'volcengine_asr') {
    return [
      { label: '+ 流式识别 2.0 (推荐)', model: 'volc.seedasr.sauc.duration', displayName: '豆包流式识别 2.0', kind: 'stt', voice: '' },
      { label: '+ 录音识别 2.0', model: 'volc.seedasr.auc', displayName: '豆包录音识别 2.0', kind: 'stt', voice: '' },
      { label: '+ 极速录音版', model: 'volc.bigasr.auc_turbo', displayName: '豆包极速录音', kind: 'stt', voice: '' },
    ];
  }
  if (draft.provider === 'volcengine_tts') {
    return [
      { label: '+ 豆包合成 3.0 (团子)', model: 'doubao-seed-tts-3.0', displayName: '豆包团子 3.0', kind: 'tts', voice: 'multi_female_tuanzi_v3_uranus_bigtts' },
      { label: '+ 豆包合成 2.0 (vv)', model: 'seed-tts-2.0', displayName: '豆包合成 2.0', kind: 'tts', voice: 'zh_female_vv_uranus_bigtts' },
    ];
  }
  if (draft.provider === 'dashscope') {
    return BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === 'dashscope')?.presetHints || [];
  }
  if (draft.provider === 'deepgram') {
    return BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === 'deepgram')?.presetHints || [];
  }
  if (draft.provider === 'gemini') {
    return BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === 'gemini')?.presetHints || [];
  }
  return [];
}

function deriveLegacyFieldsFromModels(draft: ProviderDraft) {
  const cleanModels = draft.models
    .map(m => ({
      ...m,
      model: String(m.model || '').trim(),
      label: String(m.label || '').trim() || String(m.model || '').trim(),
      voice: (m.kind === 'tts' || m.kind === 'realtime') ? String(m.voice || '').trim() : '',
    }))
    .filter(m => m.model);

  const firstBrain = cleanModels.find(m => m.kind === 'brain');
  const firstStt = cleanModels.find(m => m.kind === 'stt');
  const firstTts = cleanModels.find(m => m.kind === 'tts');
  const firstRt = cleanModels.find(m => m.kind === 'realtime');

  let resourceId = '';
  let defaultModel = '';
  let defaultVoice = '';

  if (draft.provider === 'volcengine_asr') {
    resourceId = firstStt?.model || cleanModels[0]?.model || 'volc.seedasr.sauc.duration';
  } else if (draft.provider === 'volcengine_tts') {
    resourceId = firstTts?.model || cleanModels[0]?.model || 'doubao-seed-tts-3.0';
    defaultVoice = firstTts?.voice || '';
  } else if (draft.provider === 'volcengine_voice') {
    resourceId = firstStt?.model || 'volc.seedasr.sauc.duration';
    defaultModel = firstTts?.model || 'doubao-seed-tts-3.0';
    defaultVoice = firstTts?.voice || 'multi_female_tuanzi_v3_uranus_bigtts';
  } else if (draft.provider === 'deepgram') {
    defaultModel = firstStt?.model || cleanModels[0]?.model || 'nova-3';
  } else if (draft.provider === 'dashscope') {
    defaultModel = firstStt?.model || firstRt?.model || firstBrain?.model || 'qwen3-asr-flash-realtime';
    defaultVoice = (firstTts?.voice && !/^tina$/i.test(firstTts.voice)) ? firstTts.voice : 'Cherry';
  } else {
    defaultModel = firstBrain?.model || firstStt?.model || firstTts?.model || firstRt?.model || '';
    defaultVoice = firstTts?.voice || firstRt?.voice || '';
  }

  return { cleanModels, resourceId, defaultModel, defaultVoice };
}

export function VoiceProviderSheet(props: VoiceProviderSheetProps) {
  const {
    open,
    onClose,
    config,
    loadingCfg,
    initialView = 'list',
    initialEditCredId = '',
    onConfigChange,
    onUpdatePrefs,
    onUnlockAudio,
    onPlayTestAudio,
    soundCheckMsg,
    onClearSoundCheckMsg,
    onRunBenchTurn,
    onToggleBenchVoice,
    benchDryRun,
    onSetBenchDryRun,
    benchText,
    onSetBenchText,
    benchRunning,
    benchRecording,
    benchReport,
    apiCall,
    toast,
  } = props;

  const [viewMode, setViewMode] = useState<'models' | 'walk' | 'chat' | 'editor'>('walk');
  const [returnView, setReturnView] = useState<'models' | 'walk' | 'chat'>('models');
  const [capFilter, setCapFilter] = useState<'all' | 'brain' | 'stt' | 'tts' | 'realtime'>('all');

  // Quick-add inline panel state on Model Library home
  const [quickTab, setQuickTab] = useState<'builtin' | 'custom'>('builtin');
  const [quickPresetKey, setQuickPresetKey] = useState('dashscope');
  const [quickPickerOpen, setQuickPickerOpen] = useState(false);
  const [quickApiKey, setQuickApiKey] = useState('');
  const [quickCustomUrl, setQuickCustomUrl] = useState('');
  const [quickCustomLabel, setQuickCustomLabel] = useState('');
  const [quickHelpOpen, setQuickHelpOpen] = useState(false);

  // Editor state
  const [draft, setDraft] = useState<ProviderDraft>(() => makeDraftFromBuiltinPreset('dashscope'));
  const [editingCredSummary, setEditingCredSummary] = useState('');
  const [expandedModelId, setExpandedModelId] = useState('');
  const [editorHelpOpen, setEditorHelpOpen] = useState(false);
  const [customSettingsOpen, setCustomSettingsOpen] = useState(false);
  const [savingEditor, setSavingEditor] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [testingDraft, setTestingDraft] = useState(false);
  const [draftTestRes, setDraftTestRes] = useState<{ ok: boolean; partialOk?: boolean; text: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelsMsg, setFetchModelsMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Control Center state
  const [routingSaving, setRoutingSaving] = useState(false);
  const [routingMsg, setRoutingMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [healthRunning, setHealthRunning] = useState(false);
  const [healthResult, setHealthResult] = useState<{
    ok: boolean;
    mode: string;
    steps: HealthCheckStep[];
  } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [geekOpen, setGeekOpen] = useState(false);

  // Chat Voice state
  const [chatTestingTts, setChatTestingTts] = useState(false);
  const [chatTtsMsg, setChatTtsMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [, setLangTick] = useState(() => getLangPref());

  useEffect(() => {
    const onLang = (ev: any) => setLangTick(String(ev?.detail || getLangPref()));
    window.addEventListener('dsh:lang-change', onLang);
    return () => window.removeEventListener('dsh:lang-change', onLang);
  }, []);

  useEffect(() => {
    if (!open) return;
    const el = document.getElementById('voiceLabSheet');
    if (el) applyLangToDom(el, getLangPref());
  }, [
    open,
    viewMode,
    langTick,
    capFilter,
    quickTab,
    quickPresetKey,
    quickPickerOpen,
    quickHelpOpen,
    config.prefs?.voiceMode,
    draft.provider,
    draft.authMode,
    draft.models,
    expandedModelId,
    customSettingsOpen,
    guideOpen,
    editorHelpOpen,
    geekOpen,
    savingEditor,
    editorError,
    testingDraft,
    draftTestRes,
    fetchingModels,
    fetchModelsMsg,
    routingSaving,
    routingMsg,
    healthRunning,
    healthResult,
    chatTestingTts,
    chatTtsMsg,
    benchRunning,
    benchReport,
  ]);

  useEffect(() => {
    if (!open) return;
    setRoutingMsg(null);
    setChatTtsMsg(null);
    setEditorError('');
    setFetchModelsMsg(null);
    setGuideOpen(false);
    setQuickHelpOpen(false);
    setEditorHelpOpen(false);

    if (initialEditCredId) {
      const targetCred = (config.credentials || []).find(c => c.id === initialEditCredId);
      if (targetCred) {
        const nextDraft = makeDraftFromCredential(targetCred);
        setDraft(nextDraft);
        setEditingCredSummary(targetCred.authSummary || '');
        setExpandedModelId(nextDraft.models[0]?.id || '');
        setCustomSettingsOpen(nextDraft.entryTab === 'custom' || nextDraft.volcAuthMode === 'appToken');
        setDraftTestRes(null);
        setReturnView('walk');
        setViewMode('editor');
        return;
      }
    }
    if (initialView === 'add') {
      const nextDraft = makeDraftFromBuiltinPreset('volcengine_voice');
      setDraft(nextDraft);
      setEditingCredSummary('');
      setExpandedModelId(nextDraft.models[1]?.id || nextDraft.models[0]?.id || '');
      setCustomSettingsOpen(false);
      setReturnView('models');
      setViewMode('editor');
    } else if (initialView === 'models') {
      setReturnView('models');
      setViewMode('models');
      setCapFilter('all');
      setGeekOpen(false);
    } else if (initialView === 'chat') {
      setReturnView('chat');
      setViewMode('chat');
      setGeekOpen(false);
    } else {
      setReturnView('walk');
      setViewMode('walk');
      setGeekOpen(initialView === 'bench');
    }
  }, [open, initialView, initialEditCredId]);

  if (!open) return null;

  const activeProf = config.activeProfile;
  const creds = config.credentials || [];
  const sttVal = getStageModelSelectValue(activeProf?.stt, 'stt', creds);
  const brainVal = getStageModelSelectValue(activeProf?.brain, 'brain', creds);
  const ttsVal = getStageModelSelectValue(activeProf?.tts, 'tts', creds);

  const sttOptions = getStageModelOptions('stt', creds);
  const brainOptions = getStageModelOptions('brain', creds);
  const ttsOptions = getStageModelOptions('tts', creds);
  const realtimeCreds = creds.filter(c => isCredentialRealtimeCapable(c));
  const voiceMode: 'pipeline' | 'realtime' = config.prefs.voiceMode === 'realtime' ? 'realtime' : 'pipeline';
  const comboDiag = diagnoseVoiceCombination(config);
  const activeRealtimeCred = (config.prefs.realtimeCredId && realtimeCreds.find(c => c.id === config.prefs.realtimeCredId))
    || realtimeCreds[0]
    || null;

  const filteredCreds = capFilter === 'all'
    ? creds
    : creds.filter(c => getCredentialCapabilities(c).includes(capFilter));

  const persistRouting = async (
    nextSttVal: string,
    nextBrainVal: string,
    nextTtsVal: string,
    latestCfg: VoiceConfigState = config,
    successNotice?: string,
  ) => {
    setRoutingSaving(true);
    setRoutingMsg(null);
    setHealthResult(null);
    try {
      const plan = buildRoutingProfilePayload({
        sttVal: nextSttVal,
        brainVal: nextBrainVal,
        ttsVal: nextTtsVal,
        credentials: latestCfg.credentials,
        existingProfiles: latestCfg.profiles,
        activeProfile: latestCfg.activeProfile,
      });

      if (plan.isNativeOnly) {
        await onUpdatePrefs({ activeProfileId: 'native' });
        setRoutingMsg({ ok: true, text: successNotice || '已切换为免费本机语音' });
        return;
      }

      const res = await apiCall('/api/voice/profiles', {
        method: 'POST',
        body: JSON.stringify(plan.profilePayload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.config) {
        const errText = data?.error || '保存分配失败';
        setRoutingMsg({ ok: false, text: errText });
        toast(errText);
        return;
      }
      onConfigChange({ ...latestCfg, ...data.config });
      setRoutingMsg({ ok: true, text: successNotice || `已生效：${plan.profilePayload.name}` });
    } catch (err: any) {
      setRoutingMsg({ ok: false, text: err?.message || '保存失败' });
    } finally {
      setRoutingSaving(false);
    }
  };

  const handleStageChange = (stage: 'stt' | 'brain' | 'tts', nextVal: string) => {
    const nextStt = stage === 'stt' ? nextVal : sttVal;
    const nextBrain = stage === 'brain' ? nextVal : brainVal;
    const nextTts = stage === 'tts' ? nextVal : ttsVal;
    void persistRouting(nextStt, nextBrain, nextTts);
  };

  const handleRunHealthCheck = async () => {
    onUnlockAudio?.();
    setHealthRunning(true);
    setRoutingMsg(null);
    try {
      const res = await apiCall('/api/voice/health-check', {
        method: 'POST',
        body: JSON.stringify({ profileId: activeProf?.id || '', lang: getLangPref() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !Array.isArray(data.steps)) {
        setRoutingMsg({ ok: false, text: data?.error || '体检请求失败，请检查网络连接' });
        return;
      }
      setHealthResult({
        ok: Boolean(data.ok),
        mode: String(data.mode || voiceMode),
        steps: data.steps,
      });
      if (data.audioBase64) {
        void onPlayTestAudio?.(data.audioBase64, data.mimeType || 'audio/mpeg');
      }
    } catch (err: any) {
      setRoutingMsg({ ok: false, text: `链路体检异常：${err?.message || '网络失败'}` });
    } finally {
      setHealthRunning(false);
    }
  };

  const openAddEditor = (presetKey = quickPresetKey, tab: 'builtin' | 'custom' = 'builtin') => {
    const nextDraft = tab === 'custom'
      ? makeCustomBlankDraft(quickApiKey.trim(), quickCustomUrl.trim(), quickCustomLabel.trim())
      : makeDraftFromBuiltinPreset(presetKey || 'volcengine_voice', quickApiKey.trim());
    setDraft(nextDraft);
    setEditingCredSummary('');
    setExpandedModelId(nextDraft.models[1]?.id || nextDraft.models[0]?.id || '');
    setCustomSettingsOpen(tab === 'custom');
    setEditorError('');
    setDraftTestRes(null);
    setFetchModelsMsg(null);
    setEditorHelpOpen(false);
    if (viewMode !== 'editor') setReturnView(viewMode);
    setViewMode('editor');
  };

  const openEditEditor = (cred: PublicCredential) => {
    const nextDraft = makeDraftFromCredential(cred);
    setDraft(nextDraft);
    setEditingCredSummary(cred.authSummary || '');
    setExpandedModelId(nextDraft.models[0]?.id || '');
    setCustomSettingsOpen(nextDraft.entryTab === 'custom' || nextDraft.volcAuthMode === 'appToken');
    setEditorError('');
    setDraftTestRes(null);
    setFetchModelsMsg(null);
    setEditorHelpOpen(false);
    if (viewMode !== 'editor') setReturnView(viewMode);
    setViewMode('editor');
  };

  const openModelsPoolFromFeature = (fromView: 'walk' | 'chat') => {
    setReturnView(fromView);
    setViewMode('models');
  };

  const handleSwitchDraftTab = (tab: 'builtin' | 'custom') => {
    if (draft.id) return;
    setEditorError('');
    setDraftTestRes(null);
    setFetchModelsMsg(null);
    if (tab === 'custom') {
      setDraft(prev => ({
        ...makeCustomBlankDraft(prev.apiKey, '', ''),
        setAsDefault: prev.setAsDefault,
      }));
      setCustomSettingsOpen(true);
    } else {
      const next = makeDraftFromBuiltinPreset(draft.presetKey || 'volcengine_voice', draft.apiKey);
      setDraft({ ...next, setAsDefault: draft.setAsDefault });
      setExpandedModelId(next.models[0]?.id || '');
      setCustomSettingsOpen(false);
    }
  };

  const handleSelectBuiltinPreset = (presetKey: string) => {
    setEditorError('');
    setDraftTestRes(null);
    setFetchModelsMsg(null);
    const next = makeDraftFromBuiltinPreset(presetKey, draft.apiKey);
    setDraft({ ...next, setAsDefault: draft.setAsDefault });
    setExpandedModelId(next.models[1]?.id || next.models[0]?.id || '');
  };

  const handleRestoreDefaultModels = () => {
    const isEn = getLangPref() === 'en';
    const preset = draft.presetKey
      ? BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === draft.presetKey)
      : null;
    if (preset) {
      const cloned = cloneModels(preset.defaultModels as ModelCatalogEntry[]);
      const restored = isEn ? cloned.map(m => ({ ...m, label: translateZhStringToEn(m.label) })) : cloned;
      setDraft(prev => ({ ...prev, models: restored }));
      setExpandedModelId(restored[0]?.id || '');
      setFetchModelsMsg({ ok: true, text: '已恢复推荐默认模型（仍可自由修改）' });
      return;
    }
    const hints = getPresetHintsForDraft(draft);
    if (hints.length > 0) {
      const restored: ModelCatalogEntry[] = hints.slice(0, 2).map((h, i) => ({
        id: `m_def_${Date.now()}_${i}`,
        model: h.model,
        label: isEn ? translateZhStringToEn(h.displayName) : h.displayName,
        kind: h.kind as ModelCatalogEntry['kind'],
        voice: h.voice || '',
      }));
      setDraft(prev => ({ ...prev, models: restored }));
      setExpandedModelId(restored[0]?.id || '');
      setFetchModelsMsg({ ok: true, text: '已恢复推荐默认模型' });
    }
  };

  const handleFetchRemoteModels = async () => {
    setEditorError('');
    setFetchModelsMsg(null);
    setFetchingModels(true);
    try {
      const isVolc = draft.provider === 'volcengine_voice' || draft.provider === 'volcengine_asr' || draft.provider === 'volcengine_tts';
      const { cleanModels, resourceId, defaultModel, defaultVoice } = deriveLegacyFieldsFromModels(draft);
      const res = await apiCall('/api/voice/models/fetch', {
        method: 'POST',
        body: JSON.stringify({
          draft: {
            id: draft.id || '',
            provider: draft.provider,
            baseUrl: draft.baseUrl.trim(),
            authMode: isVolc ? draft.volcAuthMode : 'apiKey',
            apiKey: isVolc && draft.volcAuthMode === 'appToken' ? '' : draft.apiKey.trim(),
            appId: isVolc && draft.volcAuthMode === 'appToken' ? draft.appId.trim() : '',
            accessToken: isVolc && draft.volcAuthMode === 'appToken' ? draft.accessToken.trim() : '',
            resourceId,
            defaultModel,
            defaultVoice,
            models: cleanModels,
          },
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data?.ok || !Array.isArray(data.models)) {
        setFetchModelsMsg({ ok: false, text: data?.error || '拉取模型列表失败，请手动点「+ 添加模型」' });
        return;
      }
      if (data.models.length === 0) {
        setFetchModelsMsg({ ok: false, text: '服务端未返回模型列表，请点「+ 添加模型」手动填写' });
        return;
      }
      // Merge newly fetched models without erasing user's existing custom rows (cap to 12 added at once for clarity)
      setDraft(prev => {
        const existingKeys = new Set(prev.models.filter(m => m.model.trim()).map(m => `${m.kind}:${m.model.trim().toLowerCase()}`));
        const base = prev.models.filter(m => m.model.trim());
        const toAppend: ModelCatalogEntry[] = [];
        for (const item of data.models.slice(0, 12)) {
          const k = `${item.kind || 'brain'}:${String(item.model || '').trim().toLowerCase()}`;
          if (!existingKeys.has(k) && item.model) {
            existingKeys.add(k);
            const rawLbl = String(item.label || item.model).trim();
            toAppend.push({
              id: `m_fetch_${Date.now()}_${toAppend.length}`,
              model: String(item.model).trim(),
              label: getLangPref() === 'en' ? translateZhStringToEn(rawLbl) : rawLbl,
              kind: (['brain', 'stt', 'tts', 'realtime'].includes(item.kind) ? item.kind : 'brain') as ModelCatalogEntry['kind'],
              voice: String(item.voice || ''),
            });
          }
        }
        return { ...prev, models: [...base, ...toAppend] };
      });
      setFetchModelsMsg({ ok: true, text: data.note || `已拉取 ${data.models.length} 个模型` });
    } catch (err: any) {
      setFetchModelsMsg({ ok: false, text: `拉取异常：${err?.message || '网络失败'}` });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleApplyPresetHint = (hint: { model: string; displayName: string; kind: string; voice?: string }) => {
    setDraftTestRes(null);
    setDraft(prev => {
      const exists = prev.models.find(m => m.model.trim().toLowerCase() === hint.model.toLowerCase() && m.kind === hint.kind);
      if (exists) {
        setExpandedModelId(exists.id);
        return prev;
      }
      const rawDisplay = hint.displayName || hint.model;
      const nextEntry: ModelCatalogEntry = {
        id: `m_hint_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        model: hint.model,
        label: getLangPref() === 'en' ? translateZhStringToEn(rawDisplay) : rawDisplay,
        kind: (['brain', 'stt', 'tts', 'realtime'].includes(hint.kind) ? hint.kind : 'brain') as ModelCatalogEntry['kind'],
        voice: hint.voice || '',
      };
      setExpandedModelId(nextEntry.id);
      const nonEmpty = prev.models.filter(m => m.model.trim() || prev.models.length > 1);
      return { ...prev, models: [...nonEmpty, nextEntry] };
    });
  };

  const handleAddBlankModelRow = () => {
    const defaultKind: ModelCatalogEntry['kind'] =
      draft.provider === 'volcengine_asr' || draft.provider === 'deepgram'
        ? 'stt'
        : draft.provider === 'volcengine_tts'
          ? 'tts'
          : 'brain';
    const nextEntry: ModelCatalogEntry = {
      id: `m_new_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      model: '',
      label: '',
      kind: defaultKind,
      voice: '',
    };
    setDraft(prev => ({ ...prev, models: [...prev.models, nextEntry] }));
    setExpandedModelId(nextEntry.id);
  };

  const handleUpdateModelRow = (rowId: string, patch: Partial<ModelCatalogEntry>) => {
    setDraftTestRes(null);
    setDraft(prev => ({
      ...prev,
      models: prev.models.map(m => (m.id === rowId ? { ...m, ...patch } : m)),
    }));
  };

  const handleRemoveModelRow = (rowId: string) => {
    setDraft(prev => ({
      ...prev,
      models: prev.models.filter(m => m.id !== rowId),
    }));
  };

  const handleTestDraft = async () => {
    onUnlockAudio?.();
    setEditorError('');
    setDraftTestRes(null);
    const isEdit = Boolean(draft.id);
    const isVolc = draft.provider === 'volcengine_voice' || draft.provider === 'volcengine_asr' || draft.provider === 'volcengine_tts';
    if (draft.provider === 'openai_compat' && !draft.baseUrl.trim()) {
      setEditorError('请先在「自定义设置」填写接口地址（Base URL）');
      setCustomSettingsOpen(true);
      return;
    }
    if (!isEdit) {
      if (isVolc && draft.volcAuthMode === 'appToken') {
        if (!draft.appId.trim() || !draft.accessToken.trim()) {
          setEditorError('请先填写 AppID 和 Access Token');
          return;
        }
      } else if (!draft.apiKey.trim()) {
        setEditorError('请先填写 API 密钥再测试');
        return;
      }
    }
    const { cleanModels, resourceId, defaultModel, defaultVoice } = deriveLegacyFieldsFromModels(draft);
    setTestingDraft(true);
    try {
      const res = await apiCall('/api/voice/test', {
        method: 'POST',
        body: JSON.stringify({
          draft: {
            id: draft.id || '',
            provider: draft.provider,
            label: draft.label.trim(),
            baseUrl: draft.baseUrl.trim(),
            authMode: isVolc ? draft.volcAuthMode : 'apiKey',
            apiKey: isVolc && draft.volcAuthMode === 'appToken' ? '' : draft.apiKey.trim(),
            appId: isVolc && draft.volcAuthMode === 'appToken' ? draft.appId.trim() : '',
            accessToken: isVolc && draft.volcAuthMode === 'appToken' ? draft.accessToken.trim() : '',
            defaultModel,
            defaultVoice,
            resourceId,
            models: cleanModels,
          },
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (data?.ok && data.audioBase64) {
        void onPlayTestAudio?.(data.audioBase64, data.mimeType);
      }
      setDraftTestRes({
        ok: Boolean(data?.ok),
        partialOk: Boolean(data?.partialOk),
        text: data?.summary || (data?.ok ? `连通正常 (${data.latencyMs ?? 0}ms)` : (data?.error || '测试失败，请检查配置')),
      });
    } catch (err: any) {
      setDraftTestRes({ ok: false, text: err?.message || '网络异常，请重试' });
    } finally {
      setTestingDraft(false);
    }
  };

  const handleSaveProvider = async () => {
    setEditorError('');
    const isEdit = Boolean(draft.id);
    const isVolc = draft.provider === 'volcengine_voice' || draft.provider === 'volcengine_asr' || draft.provider === 'volcengine_tts';
    const cleanLabel = draft.label.trim()
      || (draft.baseUrl.trim() ? extractHostFromUrl(draft.baseUrl.trim()) : '')
      || PROTOCOL_LABELS[draft.provider as keyof typeof PROTOCOL_LABELS]
      || '自定义提供商';

    if (draft.provider === 'openai_compat' && !draft.baseUrl.trim()) {
      setEditorError('请填写接口地址（Base URL），例如 https://ark.cn-beijing.volces.com/api/v3');
      setCustomSettingsOpen(true);
      return;
    }

    if (!isEdit) {
      if (isVolc && draft.volcAuthMode === 'appToken') {
        if (!draft.appId.trim() || !draft.accessToken.trim()) {
          setEditorError('请同时填写 AppID 和 Access Token');
          return;
        }
      } else if (!draft.apiKey.trim()) {
        setEditorError('请填写 API 密钥（加密保存，不会明文返回）');
        return;
      }
    }

    const { cleanModels, resourceId, defaultModel, defaultVoice } = deriveLegacyFieldsFromModels(draft);
    if (cleanModels.length === 0) {
      setEditorError('模型目录里至少保留 1 个有效模型 ID（可直接点上方参考预填或手动输入）');
      return;
    }

    setSavingEditor(true);
    try {
      const payload: Record<string, any> = {
        id: draft.id || '',
        provider: draft.provider,
        label: cleanLabel,
        baseUrl: draft.baseUrl.trim(),
        defaultModel,
        defaultVoice,
        resourceId,
        models: cleanModels,
        active: true,
      };
      if (isVolc && draft.volcAuthMode === 'appToken') {
        payload.apiKey = '';
        if (draft.appId.trim()) payload.appId = draft.appId.trim();
        if (draft.accessToken.trim()) payload.accessToken = draft.accessToken.trim();
      } else if (isVolc) {
        if (draft.apiKey.trim()) {
          payload.apiKey = draft.apiKey.trim();
          payload.appId = '';
          payload.accessToken = '';
        }
      } else if (draft.apiKey.trim()) {
        payload.apiKey = draft.apiKey.trim();
      }

      const res = await apiCall('/api/voice/credentials', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.credential) {
        setEditorError(data?.error || '保存失败，请检查地址和密钥');
        return;
      }

      const latestCfg: VoiceConfigState = data.config ? { ...config, ...data.config } : config;
      const savedCred: PublicCredential = data.credential;
      onConfigChange(latestCfg);
      setQuickApiKey('');
      setViewMode(returnView);

      const curRoles = getCredentialActiveRoles(savedCred.id, latestCfg.activeProfile, latestCfg.credentials);
      if (draft.setAsDefault) {
        const nextSel = computeSmartDefaultSelection(
          savedCred,
          {
            sttVal: getStageSelectValue(latestCfg.activeProfile?.stt, latestCfg.credentials),
            brainVal: getStageSelectValue(latestCfg.activeProfile?.brain, latestCfg.credentials),
            ttsVal: getStageSelectValue(latestCfg.activeProfile?.tts, latestCfg.credentials),
          },
        );
        await persistRouting(
          nextSel.sttVal,
          nextSel.brainVal,
          nextSel.ttsVal,
          latestCfg,
          `已保存「${savedCred.label}」并自动分配`,
        );
      } else if (isEdit && curRoles.length > 0) {
        await persistRouting(
          getStageModelSelectValue(latestCfg.activeProfile?.stt, 'stt', latestCfg.credentials),
          getStageModelSelectValue(latestCfg.activeProfile?.brain, 'brain', latestCfg.credentials),
          getStageModelSelectValue(latestCfg.activeProfile?.tts, 'tts', latestCfg.credentials),
          latestCfg,
          `已更新「${savedCred.label}」`,
        );
      }

      toast(isEdit ? `已更新「${savedCred.label}」` : `已添加「${savedCred.label}」`);
    } catch (err: any) {
      setEditorError(err?.message || '网络异常，请重试');
    } finally {
      setSavingEditor(false);
    }
  };

  const handleDeleteProvider = async (cred: PublicCredential) => {
    const zhConfirm = `确定删除提供商「${cred.label}」吗？\n删除后如果中控台正在使用它，对应环节会自动回退。`;
    const confirmMsg = getLangPref() === 'en' ? translateZhStringToEn(zhConfirm) : zhConfirm;
    if (!confirm(confirmMsg)) return;
    try {
      const res = await apiCall(`/api/voice/credentials/${encodeURIComponent(cred.id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.config) {
        toast(data?.error || '删除失败');
        return;
      }
      const nextCfg: VoiceConfigState = { ...config, ...data.config };
      onConfigChange(nextCfg);
      setViewMode('models');
      toast(`已删除「${cred.label}」`);

      const fallback = computeSelectionAfterDelete(cred.id, config.activeProfile, nextCfg.credentials);
      if (fallback.affected) {
        await persistRouting(
          fallback.nextSelection.sttVal,
          fallback.nextSelection.brainVal,
          fallback.nextSelection.ttsVal,
          nextCfg,
          `已删除「${cred.label}」，对应环节已回退`,
        );
      }
    } catch (err: any) {
      toast(`删除失败：${err?.message || '网络异常'}`);
    }
  };

  const handleTestChatTts = async () => {
    onUnlockAudio?.();
    const isEn = getLangPref() === 'en';
    const target = String(config.prefs.chatTtsTarget || (config.prefs.useByokForChatTts ? 'follow_walk' : 'native'));
    const stageOverride = resolveFeatureStageConfig(target, 'tts', activeProf, creds);
    const sample = isEn ? 'Hello, this is a chat read-aloud test.' : '你好，这是聊天页消息朗读试听。';
    setChatTestingTts(true);
    setChatTtsMsg(null);
    try {
      if (!stageOverride) {
        if (typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(sample);
          u.lang = isEn ? 'en-US' : 'zh-CN';
          window.speechSynthesis.speak(u);
        }
        setChatTtsMsg({ ok: true, text: '免费本机播报已开始（请确保手机未静音）' });
        return;
      }
      const res = await apiCall('/api/voice/tts', {
        method: 'POST',
        body: JSON.stringify({ text: sample, profileId: activeProf.id, stageOverride }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data?.ok || !data.audioBase64) {
        setChatTtsMsg({ ok: false, text: `播报失败：${data?.error || '请检查密钥与模型'}` });
        return;
      }
      const played = onPlayTestAudio ? await onPlayTestAudio(data.audioBase64, data.mimeType) : true;
      setChatTtsMsg({
        ok: Boolean(played),
        text: played ? `云端人声正常 (${data.latencyMs ?? 0}ms)` : '音频已返回，但手机拦截了播放，请再点一次',
      });
    } catch (err: any) {
      setChatTtsMsg({ ok: false, text: `试听异常：${err?.message || '网络失败'}` });
    } finally {
      setChatTestingTts(false);
    }
  };

  const resolveChatOptionValue = (rawTarget: string, fallbackWalkVal: string, opts: Array<{ value: string; credId: string }>) => {
    const clean = rawTarget === 'follow_walk' ? fallbackWalkVal : rawTarget;
    if (!clean || clean === 'native' || !clean.startsWith('cred:')) return 'native';
    if (opts.some(o => o.value === clean)) return clean;
    const baseCredId = clean.slice(5).split('::')[0];
    const firstForCred = opts.find(o => o.credId === baseCredId);
    return firstForCred ? firstForCred.value : 'native';
  };
  const rawChatSttTarget = String(config.prefs.chatSttTarget || 'native');
  const rawChatTtsTarget = String(config.prefs.chatTtsTarget || 'native');
  const chatSttTargetVal = resolveChatOptionValue(rawChatSttTarget, sttVal, sttOptions);
  const chatTtsTargetVal = resolveChatOptionValue(rawChatTtsTarget, ttsVal, ttsOptions);

  const navTitle =
    viewMode === 'editor'
      ? (draft.id ? `编辑 · ${draft.label || '提供商'}` : '添加提供商')
      : viewMode === 'models'
        ? 'AI 模型库'
        : viewMode === 'chat'
          ? '聊天语音'
          : 'AI 语音中控台';
  const showBackBtn = viewMode === 'editor' || (viewMode === 'models' && returnView !== 'models');

  const sheetPanelRef = useRef<HTMLDivElement | null>(null);
  const swipeRef = useRef<{
    tracking: boolean;
    decided: boolean | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startedAt: number;
    width: number;
  }>({ tracking: false, decided: null, startX: 0, startY: 0, lastX: 0, lastY: 0, startedAt: 0, width: 375 });

  const handleVoiceSheetBackAction = () => {
    if (guideOpen) {
      setGuideOpen(false);
      return;
    }
    if (showBackBtn) {
      setEditorError('');
      if (viewMode === 'editor') {
        setViewMode(returnView);
      } else {
        const target = returnView;
        setReturnView(target);
        setViewMode(target);
      }
      return;
    }
    onClose();
  };

  const resetVoiceSheetTransform = () => {
    const el = sheetPanelRef.current;
    if (!el) return;
    el.style.transition = '';
    el.style.transform = '';
    el.style.willChange = '';
  };

  const onVoiceSheetTouchStart = (event: any) => {
    if (!event?.touches || event.touches.length !== 1) return;
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('textarea, input, select, [data-no-back-swipe]')) {
      return;
    }
    const el = sheetPanelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = el.offsetWidth || rect.width || window.innerWidth || 375;
    const touch = event.touches[0];
    const startRelX = touch.clientX - rect.left;
    const maxZone = Math.min(Math.max(56, width * 0.24), 104);
    if (startRelX < 0 || startRelX > maxZone) return;
    swipeRef.current = {
      tracking: true,
      decided: null,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastY: touch.clientY,
      startedAt: Date.now(),
      width,
    };
  };

  const onVoiceSheetTouchMove = (event: any) => {
    const sw = swipeRef.current;
    if (!sw.tracking) return;
    if (!event?.touches || event.touches.length !== 1) {
      sw.tracking = false;
      sw.decided = null;
      resetVoiceSheetTransform();
      return;
    }
    const touch = event.touches[0];
    const dx = touch.clientX - sw.startX;
    const dy = touch.clientY - sw.startY;
    sw.lastX = touch.clientX;
    sw.lastY = touch.clientY;
    if (sw.decided === null) {
      if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
      if (Date.now() - sw.startedAt > 400 || dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
        sw.tracking = false;
        return;
      }
      if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
        sw.decided = true;
        if (sheetPanelRef.current) {
          sheetPanelRef.current.style.transition = 'none';
          sheetPanelRef.current.style.willChange = 'transform';
        }
      } else if (Math.hypot(dx, dy) > 26) {
        sw.tracking = false;
        return;
      } else {
        return;
      }
    }
    const clampedX = Math.max(0, Math.min(dx, sw.width));
    if (event.cancelable) event.preventDefault();
    if (sheetPanelRef.current) {
      sheetPanelRef.current.style.transform = `translate3d(${clampedX}px, 0, 0)`;
    }
  };

  const onVoiceSheetTouchEnd = () => {
    const sw = swipeRef.current;
    if (!sw.tracking) return;
    sw.tracking = false;
    const wasDecided = sw.decided === true;
    sw.decided = null;
    if (!wasDecided) return;
    const effDx = Math.max(0, sw.lastX - sw.startX);
    const absDy = Math.abs(sw.lastY - sw.startY);
    const durationMs = Math.max(1, Date.now() - sw.startedAt);
    const velocity = effDx / durationMs;
    const distThreshold = Math.min(Math.max(60, sw.width * 0.17), 115);
    const dismiss = absDy <= effDx * 1.15 && (effDx >= distThreshold || (effDx >= 30 && velocity >= 0.3));
    const el = sheetPanelRef.current;
    if (dismiss) {
      if (el) {
        el.style.transition = 'transform 0.14s cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = `translate3d(${sw.width}px, 0, 0)`;
      }
      setTimeout(() => {
        resetVoiceSheetTransform();
        handleVoiceSheetBackAction();
      }, 145);
    } else if (el) {
      el.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0px, 0, 0)';
      setTimeout(resetVoiceSheetTransform, 230);
    }
  };

  const isVolcDraft =
    draft.provider === 'volcengine_voice' || draft.provider === 'volcengine_asr' || draft.provider === 'volcengine_tts';
  const activePresetMeta = BUILTIN_PROVIDER_DIRECTORY.find(p => p.key === (viewMode === 'models' ? quickPresetKey : draft.presetKey))
    || BUILTIN_PROVIDER_DIRECTORY[0];
  const presetHints = getPresetHintsForDraft(draft);

  // Realtime model dropdown choices from active realtime credential's open catalog + standard defaults
  const activeRtModels = activeRealtimeCred
    ? (() => {
        const fromCat = getCredentialModels(activeRealtimeCred).filter(m => m.kind === 'realtime');
        if (fromCat.length > 0) return fromCat;
        return activeRealtimeCred.provider === 'dashscope'
          ? [
              { id: 'def_rt_1', model: 'qwen3.8-omni-flash-realtime', label: 'qwen3.8-omni-flash-realtime', kind: 'realtime' as const, voice: 'Tina' },
              { id: 'def_rt_2', model: 'qwen-omni-turbo-realtime', label: 'qwen-omni-turbo-realtime', kind: 'realtime' as const, voice: 'Tina' },
            ]
          : [
              { id: 'def_rt_1', model: 'gpt-realtime-mini', label: 'gpt-realtime-mini', kind: 'realtime' as const, voice: 'shimmer' },
              { id: 'def_rt_2', model: 'gpt-4o-realtime-preview', label: 'gpt-4o-realtime-preview', kind: 'realtime' as const, voice: 'shimmer' },
            ];
      })()
    : [];

  const chatSttCreds = creds.filter(c => getCredentialCapabilities(c).includes('stt'));
  const chatTtsCreds = creds.filter(c => getCredentialCapabilities(c).includes('tts'));

  return (
    <div
      id="voiceLabSheet"
      class="sheet-backdrop open voice-lab-backdrop"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetPanelRef}
        class="sheet-panel voice-lab-panel vp-ios-sheet"
        onTouchStart={onVoiceSheetTouchStart}
        onTouchMove={onVoiceSheetTouchMove}
        onTouchEnd={onVoiceSheetTouchEnd}
        onTouchCancel={onVoiceSheetTouchEnd}
      >
        <div class="sheet-handle"></div>

        {/* 顶部栏：极简导航栏 */}
        <div class="vp-sheet-nav">
          <div class="vp-sheet-nav-left">
            {showBackBtn && (
              <button
                type="button"
                class="vp-nav-back"
                id="vpBackToListBtn"
                onClick={handleVoiceSheetBackAction}
              >
                <BackChevronSvg />
                <span>返回</span>
              </button>
            )}
          </div>
          <div class="vp-sheet-nav-title">{navTitle}</div>
          <div class="vp-sheet-nav-right">
            {viewMode === 'models' && (
              <button
                type="button"
                id="voiceAddProviderBtn"
                class="vp-nav-text-act"
                onClick={() => openAddEditor(quickPresetKey, quickTab)}
              >
                + 添加
              </button>
            )}
            {viewMode === 'walk' && (
              <button
                type="button"
                id="walkManageModelsPoolBtn"
                class="vp-nav-text-act"
                onClick={() => openModelsPoolFromFeature('walk')}
              >
                模型库 ›
              </button>
            )}
            <button
              type="button"
              class="vp-nav-close"
              aria-label="关闭语音配置"
              onClick={onClose}
            >
              <CloseSvg />
            </button>
          </div>
        </div>

        {viewMode === 'models' ? (
          /* ══════════════════════════════════════════════════════════════════
             设计稿 1 · 视图 A：AI 模型库（DSH 极简分层 + 按能力筛选 + 快速添加）
             ══════════════════════════════════════════════════════════════════ */
          <div class="voice-lab-body vp-ios-body" id="aiModelsPoolView">
            {loadingCfg && <div class="vp-subtle-note">正在读取配置…</div>}
            <div class="vp-subtle-note" style="margin-bottom:8px;">
              填入各提供商的 API 密钥即可按需分配给中控台与聊天页，同一把 Key 无需重复录入。
            </div>

            {routingMsg && (
              <div
                id="vpHeroStatusBanner"
                class={`vp-inline-notice ${routingMsg.ok ? 'ok' : 'err'}`}
                style="margin-bottom:10px;"
                onClick={() => setRoutingMsg(null)}
              >
                {routingMsg.text}
              </div>
            )}

            {/* 顶部 4 能力筛选胶囊：一眼区分语言模型和语音模型 */}
            <div class="vp-filter-pills" id="voiceModelFilterBar" data-no-back-swipe="1">
              <button
                type="button"
                class={`vp-fpill ${capFilter === 'all' ? 'active' : ''}`}
                onClick={() => setCapFilter('all')}
              >
                {`全部 (${creds.length})`}
              </button>
              <button
                type="button"
                class={`vp-fpill ${capFilter === 'brain' ? 'active' : ''}`}
                onClick={() => setCapFilter('brain')}
              >
                {renderCapIcon('brain', 12)}
                <span>语言</span>
              </button>
              <button
                type="button"
                class={`vp-fpill ${capFilter === 'stt' ? 'active' : ''}`}
                onClick={() => setCapFilter('stt')}
              >
                {renderCapIcon('stt', 12)}
                <span>识别</span>
              </button>
              <button
                type="button"
                class={`vp-fpill ${capFilter === 'tts' ? 'active' : ''}`}
                onClick={() => setCapFilter('tts')}
              >
                {renderCapIcon('tts', 12)}
                <span>合成</span>
              </button>
              <button
                type="button"
                class={`vp-fpill ${capFilter === 'realtime' ? 'active' : ''}`}
                onClick={() => setCapFilter('realtime')}
              >
                {renderCapIcon('realtime', 12)}
                <span>端到端</span>
              </button>
            </div>

            {typeof location !== 'undefined'
              && location.protocol === 'http:'
              && !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname || '')
              && new URLSearchParams(location.search || '').get('demo') !== '1'
              && (window as any).__dshLastHubState?.role !== 'member' && (
              <div class="vp-inline-notice warn" id="vpLanHttpWarning" style="margin-bottom:12px;font-size:12px;line-height:1.5;">
                <strong>⚠️ 当前为局域网 http:// 地址：</strong>
                手机浏览器会拦截麦克风导致无法按住说话，且本地密钥不会自动同步到云端。建议先通过{' '}
                <a
                  href="https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p"
                  target="_blank"
                  rel="noopener noreferrer"
                  style="color:inherit;text-decoration:underline;font-weight:700;"
                >
                  Railway 固定公网 HTTPS
                </a>{' '}
                部署后再配模型，一次配好不白忙活。
              </div>
            )}

            <div class="vp-sec-head" id="voiceProviderListHeader">
              <span class="vp-sec-label">已配置提供商</span>
            </div>

            <div class="vp-ios-card" id="voiceProviderListSection">
              {filteredCreds.length === 0 ? (
                <div class="vp-ios-empty">
                  <div class="vp-empty-title">
                    {creds.length === 0 ? '暂未配置任何提供商' : '该能力分类下暂无提供商'}
                  </div>
                  <div class="vp-empty-desc">
                    {creds.length === 0
                      ? '在下方选择常用厂商或自定义 API，填入密钥即可复用给全部功能。'
                      : '可切回「全部」查看，或在下方快速添加具备该能力的提供商。'}
                  </div>
                </div>
              ) : (
                filteredCreds.map(cred => {
                  const credModels = getCredentialModels(cred);
                  const caps = getCredentialCapabilities(cred);
                  const sttModels = credModels.filter(m => m.kind === 'stt');
                  const hasStreamStt = sttModels.some(m => isModelIdStreamingStt(cred.provider, m.model, cred.baseUrl));
                  const hasBatchStt = sttModels.some(m => !isModelIdStreamingStt(cred.provider, m.model, cred.baseUrl));
                  const brand = getProviderBrandMeta(cred.provider, cred.baseUrl);
                  const subLeft = credModels.length > 1
                    ? `${credModels.length} 个模型`
                    : (credModels[0]?.model || cred.defaultModel || cred.resourceId || PROTOCOL_LABELS[cred.provider as keyof typeof PROTOCOL_LABELS] || cred.provider);
                  return (
                    <div
                      key={cred.id}
                      class="vp-dsh-prov-row"
                      onClick={() => openEditEditor(cred)}
                    >
                      <div class="vp-dsh-prov-left">
                        <span class={`vp-brand-avatar tone-${brand.tone}`}>
                          {brand.code}
                          <span class={`vp-avatar-dot ${cred.enabled !== false ? 'ok' : 'off'}`} />
                        </span>
                        <div class="vp-dsh-prov-text">
                          <div class="vp-dsh-prov-name">
                            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">{cred.label}</span>
                            {hasStreamStt && <span class="vp-stream-tag stream">流式</span>}
                            {hasBatchStt && <span class="vp-stream-tag batch">录音</span>}
                          </div>
                          <div class="vp-dsh-prov-sub">{`${subLeft} · ${cred.authSummary}`}</div>
                        </div>
                      </div>
                      <div class="vp-dsh-prov-right">
                        {caps.length > 0 && (
                          <span class="vp-dsh-cap-pill">
                            {caps.map(k => (
                              <span key={k} class="vp-dsh-cap-ico">{renderCapIcon(k, 12)}</span>
                            ))}
                          </span>
                        )}
                        <button
                          type="button"
                          class="vp-dsh-edit-btn"
                          onClick={e => {
                            e.stopPropagation();
                            openEditEditor(cred);
                          }}
                        >
                          编辑
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* DSH 风格：快速添加新提供商（内置目录 / 自定义 API 双 Tab） */}
            <div class="vp-sec-head" style="margin-top:14px;">
              <span class="vp-sec-label">快速添加新提供商</span>
            </div>
            <div class="vp-ios-card vp-form-card" id="voiceQuickAddCard">
              <div class="vp-seg-tabs" style="margin-top:6px;">
                <button
                  type="button"
                  class={`vp-seg-tab ${quickTab === 'builtin' ? 'active' : ''}`}
                  onClick={() => {
                    setQuickTab('builtin');
                    setQuickHelpOpen(false);
                  }}
                >
                  内置提供商目录
                </button>
                <button
                  type="button"
                  class={`vp-seg-tab ${quickTab === 'custom' ? 'active' : ''}`}
                  onClick={() => {
                    setQuickTab('custom');
                    setQuickPickerOpen(false);
                    setQuickHelpOpen(false);
                  }}
                >
                  自定义模型 API
                </button>
              </div>

              <div class="vp-field-hint" style="margin-top:8px;">
                {quickTab === 'builtin'
                  ? '选择常用厂商自动预填地址与推荐模型（仍可随时修改或新增），或切右侧接任意兼容接口。'
                  : '接入任意 OpenAI 兼容中转站、智谱、Ollama 或私有模型网关，完全自由填写模型 ID。'}
              </div>

              {quickTab === 'builtin' ? (
                <Fragment>
                  <div class="vp-field">
                    <label class="vp-field-label">提供商</label>
                    {(() => {
                      const activeBrand = getProviderBrandMeta(activePresetMeta.key, activePresetMeta.baseUrl);
                      return (
                        <Fragment>
                          <button
                            type="button"
                            id="vpQuickPresetSelect"
                            class={`vp-preset-trigger ${quickPickerOpen ? 'open' : ''}`}
                            aria-expanded={quickPickerOpen}
                            onClick={() => {
                              setQuickPickerOpen(v => !v);
                              setQuickHelpOpen(false);
                            }}
                          >
                            <span class="vp-preset-trigger-left">
                              <span class={`vp-brand-avatar sm tone-${activeBrand.tone}`}>{activeBrand.code}</span>
                              <span class="vp-preset-trigger-copy">
                                <div class="vp-preset-trigger-name">{activePresetMeta.label}</div>
                                <div class="vp-preset-trigger-sub">{activeBrand.shortDesc}</div>
                              </span>
                            </span>
                            <span class="vp-preset-trigger-chev">
                              <span>{getLangPref() === 'en' ? (quickPickerOpen ? 'Collapse' : 'Change') : (quickPickerOpen ? '收起' : '切换')}</span>
                              <span style={`display:inline-block;transition:transform 0.16s ease;transform:rotate(${quickPickerOpen ? 180 : 0}deg);`}>▾</span>
                            </span>
                          </button>

                          {quickPickerOpen && (
                            <div class="vp-preset-grid" id="vpQuickPresetGrid" role="listbox" aria-label="选择内置提供商">
                              {BUILTIN_PROVIDER_DIRECTORY.map(item => {
                                const b = getProviderBrandMeta(item.key, item.baseUrl);
                                const selected = item.key === quickPresetKey;
                                return (
                                  <button
                                    key={item.key}
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    class={`vp-preset-tile ${selected ? 'active' : ''}`}
                                    onClick={() => {
                                      setQuickPresetKey(item.key);
                                      setQuickPickerOpen(false);
                                      setQuickHelpOpen(false);
                                    }}
                                  >
                                    <div class="vp-preset-tile-head">
                                      <span class={`vp-brand-avatar sm tone-${b.tone}`}>{b.code}</span>
                                      {selected && <span class="vp-preset-tile-check">✓</span>}
                                    </div>
                                    <div class="vp-preset-tile-name">{item.label}</div>
                                    <div class="vp-preset-tile-sub">{b.shortDesc}</div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </Fragment>
                      );
                    })()}
                  </div>
                  <div class="vp-field">
                    <label class="vp-field-label" for="vpQuickApiKeyInput">
                      <span>API 密钥</span>
                      <button
                        type="button"
                        class="vp-qmark-btn"
                        aria-label="获取密钥说明"
                        onClick={() => setQuickHelpOpen(v => !v)}
                      >
                        ?
                      </button>
                    </label>
                    {(activePresetMeta as any).consoleUrl && (
                      <div style="margin-bottom:6px;font-size:12px;">
                        <a
                          href={(activePresetMeta as any).consoleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style="color:var(--primary);font-weight:700;text-decoration:underline;"
                        >
                          {`👉 直达官方获取页面：${(activePresetMeta as any).consoleUrl}`}
                        </a>
                      </div>
                    )}
                    {quickHelpOpen && (
                      <div class="vp-inline-notice ok" style="margin-bottom:6px;font-size:12px;line-height:1.45;">
                        {activePresetMeta.keyHelp}
                      </div>
                    )}
                    <input
                      id="vpQuickApiKeyInput"
                      type="password"
                      class="vp-input"
                      value={quickApiKey}
                      placeholder={activePresetMeta.keyPlaceholder}
                      onInput={(e: any) => setQuickApiKey(e.target.value)}
                    />
                  </div>
                </Fragment>
              ) : (
                <Fragment>
                  <div class="vp-field">
                    <label class="vp-field-label" for="vpQuickCustomLabel">名称</label>
                    <input
                      id="vpQuickCustomLabel"
                      class="vp-input"
                      value={quickCustomLabel}
                      placeholder="如：我的中转站 / 本地 Ollama"
                      onInput={(e: any) => setQuickCustomLabel(e.target.value)}
                    />
                  </div>
                  <div class="vp-field">
                    <label class="vp-field-label" for="vpQuickCustomUrl">API 地址 (Base URL)</label>
                    <input
                      id="vpQuickCustomUrl"
                      class="vp-input"
                      value={quickCustomUrl}
                      placeholder="https://api.example.com/v1"
                      onInput={(e: any) => setQuickCustomUrl(e.target.value)}
                    />
                  </div>
                  <div class="vp-field">
                    <label class="vp-field-label" for="vpQuickCustomKey">API 密钥</label>
                    <input
                      id="vpQuickCustomKey"
                      type="password"
                      class="vp-input"
                      value={quickApiKey}
                      placeholder="粘贴 API Key"
                      onInput={(e: any) => setQuickApiKey(e.target.value)}
                    />
                  </div>
                </Fragment>
              )}

              <button
                type="button"
                id="vpQuickContinueBtn"
                class="vp-submit-btn"
                style="margin-top:12px;"
                onClick={() => openAddEditor(quickPresetKey, quickTab)}
              >
                下一步：确认模型目录与连通性 ›
              </button>
            </div>
          </div>
        ) : viewMode === 'chat' ? (
          /* ══════════════════════════════════════════════════════════════════
             视图 B：聊天语音独立配置（按需从模型库选，也支持一键同步中控台）
             ══════════════════════════════════════════════════════════════════ */
          <div class="voice-lab-body vp-ios-body" id="chatVoiceSettingsView">
            {loadingCfg && <div class="vp-subtle-note">正在读取配置…</div>}
            <div class="vp-subtle-note" style="margin-bottom:8px;">
              聊天输入框「按住说话」与「消息朗读」可从同一个模型库自由选择，也可一键同步中控台配置。
            </div>

            <div class="vp-sec-head">
              <span class="vp-sec-label">本功能调用的模型</span>
              <button
                type="button"
                class="vp-sec-link"
                onClick={() => openModelsPoolFromFeature('chat')}
              >
                打开模型库 ›
              </button>
            </div>
            <div class="vp-ios-card">
              <div class="vp-select-row">
                <div class="vp-slot-l">
                  <span class="vp-slot-ico asr"><MicSvg size={15} /></span>
                  <span class="vp-select-label">
                    语音输入（听写）
                    {chatSttTargetVal.startsWith('cred:') && (() => {
                      const picked = sttOptions.find(opt => opt.value === chatSttTargetVal);
                      if (!picked) return null;
                      return (
                        <span class={`vp-stream-tag ${picked.streaming ? 'stream' : 'batch'}`}>
                          {picked.streaming ? '流式' : '录音'}
                        </span>
                      );
                    })()}
                  </span>
                </div>
                <select
                  id="chatVoiceSttSelect"
                  class="vp-select-ctrl"
                  value={chatSttTargetVal}
                  onChange={(e: any) => void onUpdatePrefs({ chatSttTarget: e.target.value })}
                >
                  <option value="native">手机自带免费</option>
                  {sttOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div class="vp-select-row">
                <div class="vp-slot-l">
                  <span class="vp-slot-ico tts"><SpeakerSvg size={15} /></span>
                  <span class="vp-select-label">消息朗读（播报）</span>
                </div>
                <select
                  id="chatVoiceTtsSelect"
                  class="vp-select-ctrl"
                  value={chatTtsTargetVal}
                  onChange={(e: any) => void onUpdatePrefs({ chatTtsTarget: e.target.value })}
                >
                  <option value="native">手机自带免费</option>
                  {ttsOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div class="vp-field-hint" style="padding:8px 14px 11px;margin:0;border-top:0.5px solid rgba(15,23,42,0.06);">
                聊天页「按住说话」同时支持流式与录音识别模型（同一厂商模型目录里添加多个后，此处与中控台均可分别挑选）。
              </div>
            </div>

            <div class="vp-ios-card" style="padding:12px 14px;margin-top:12px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <button
                  type="button"
                  class="vp-btn-ghost"
                  onClick={() => {
                    const walkStt = sttVal.startsWith('cred:') ? sttVal : 'native';
                    const walkTts = ttsVal.startsWith('cred:') ? ttsVal : 'native';
                    void onUpdatePrefs({ chatSttTarget: walkStt, chatTtsTarget: walkTts });
                    toast('已同步中控台的听写与播报模型');
                  }}
                >
                  同步中控台听/说
                </button>
                <button
                  type="button"
                  id="chatVoiceTestTtsBtn"
                  class="vp-btn-primary"
                  disabled={chatTestingTts}
                  onClick={() => void handleTestChatTts()}
                >
                  {chatTestingTts ? '试音中…' : '试听聊天朗读'}
                </button>
              </div>
              {chatTtsMsg && (
                <div
                  class={`vp-inline-notice ${chatTtsMsg.ok ? 'ok' : 'err'}`}
                  style="margin-top:8px;"
                  onClick={() => setChatTtsMsg(null)}
                >
                  {chatTtsMsg.text}
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'walk' ? (
          /* ══════════════════════════════════════════════════════════════════
             设计稿 2 · 视图 C：AI 语音中控台（双图示模式卡 · 固定体检 · ⓘ 轻弹窗）
             ══════════════════════════════════════════════════════════════════ */
          <div class="voice-lab-body vp-ios-body" id="walkModeSettingsView">
            {loadingCfg && <div class="vp-subtle-note">正在读取配置…</div>}

            {(soundCheckMsg || routingMsg) && (
              <div
                id="vpHeroStatusBanner"
                class={`vp-inline-notice ${(soundCheckMsg || routingMsg)!.ok ? 'ok' : 'err'}`}
                style="margin-bottom:10px;"
                onClick={() => {
                  setRoutingMsg(null);
                  onClearSoundCheckMsg();
                }}
              >
                {(soundCheckMsg || routingMsg)!.text}
              </div>
            )}

            {/* 1. 选择对话引擎架构 + 点开式 ⓘ 区别与示例 */}
            <div class="vp-sec-head" style="margin-top:0;">
              <span class="vp-sec-label">选择对话引擎架构</span>
              <button
                type="button"
                id="voiceModeGuideBtn"
                class="vp-info-link"
                onClick={() => setGuideOpen(true)}
              >
                <InfoSvg size={13} />
                <span>区别与示例</span>
              </button>
            </div>

            <div class="vp-mode-grid" id="walkVoiceModeToggle">
              <button
                type="button"
                id="walkModePipelineBtn"
                class={`vp-mode-card ${voiceMode === 'pipeline' ? 'active' : ''}`}
                onClick={() => {
                  setHealthResult(null);
                  void onUpdatePrefs({ voiceMode: 'pipeline' });
                }}
              >
                <div class="vp-mode-top">
                  <span class="vp-mode-name">组合模式</span>
                  <span class="vp-radio" />
                </div>
                <div class="vp-mode-diagram">
                  <div class="vp-diag-pipe">
                    <div class="vp-diag-node asr"><MicSvg size={14} /><span>听</span></div>
                    <span class="vp-diag-arr">→</span>
                    <div class="vp-diag-node llm"><BrainSvg size={14} /><span>想</span></div>
                    <span class="vp-diag-arr">→</span>
                    <div class="vp-diag-node tts"><SpeakerSvg size={14} /><span>说</span></div>
                  </div>
                </div>
                <div class="vp-mode-desc">
                  <strong>聪明可控 · 省钱</strong>
                  <span>大脑随便换 DeepSeek/Claude</span>
                </div>
              </button>

              <button
                type="button"
                id="walkModeRealtimeBtn"
                class={`vp-mode-card rt ${voiceMode === 'realtime' ? 'active' : ''}`}
                onClick={() => {
                  setHealthResult(null);
                  const patch: Partial<VoicePrefs> = { voiceMode: 'realtime' };
                  if (!config.prefs.realtimeCredId && realtimeCreds[0]) {
                    patch.realtimeCredId = realtimeCreds[0].id;
                    patch.realtimeModel = realtimeCreds[0].provider === 'dashscope'
                      ? 'qwen3.8-omni-flash-realtime'
                      : 'gpt-realtime-mini';
                    patch.realtimeVoice = realtimeCreds[0].provider === 'dashscope' ? 'Tina' : 'shimmer';
                  }
                  void onUpdatePrefs(patch);
                }}
              >
                <div class="vp-mode-top">
                  <span class="vp-mode-name">端到端模式</span>
                  <span class="vp-radio" />
                </div>
                <div class="vp-mode-diagram">
                  <div class="vp-diag-e2e">
                    <BoltSvg size={14} />
                    <span>听说思考一体</span>
                  </div>
                </div>
                <div class="vp-mode-desc">
                  <strong>极速通话 · 1 Key</strong>
                  <span>0.6秒响应 · 拟真打断</span>
                </div>
              </button>
            </div>

            {/* 2. 当前模式的模型槽位 */}
            {voiceMode === 'realtime' ? (
              <div class="vp-ios-card" id="walkRealtimeConfigCard" style="margin-top:12px;">
                <div class="vp-select-row">
                  <div class="vp-slot-l">
                    <span class="vp-slot-ico rt"><BoltSvg size={15} /></span>
                    <span class="vp-select-label">端到端实时模型</span>
                  </div>
                  <select
                    id="voiceRealtimeCredSelect"
                    class="vp-select-ctrl rt"
                    value={activeRealtimeCred ? activeRealtimeCred.id : ''}
                    onChange={(e: any) => {
                      const cid = String(e.target.value || '');
                      const picked = realtimeCreds.find(c => c.id === cid);
                      setHealthResult(null);
                      void onUpdatePrefs({
                        voiceMode: 'realtime',
                        realtimeCredId: cid,
                        realtimeModel: picked?.provider === 'dashscope'
                          ? 'qwen3.8-omni-flash-realtime'
                          : 'gpt-realtime-mini',
                        realtimeVoice: picked?.provider === 'dashscope' ? 'Tina' : 'shimmer',
                      });
                    }}
                  >
                    {realtimeCreds.length === 0 && (
                      <option value="">去模型库添加百炼 / OpenAI</option>
                    )}
                    {realtimeCreds.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {activeRealtimeCred && (
                  <Fragment>
                    <div class="vp-select-row">
                      <span class="vp-select-label" style="padding-left:36px;">模型版本</span>
                      <select
                        id="voiceRealtimeModelSelect"
                        class="vp-select-ctrl rt"
                        value={config.prefs.realtimeModel || activeRtModels[0]?.model || ''}
                        onChange={(e: any) => {
                          setHealthResult(null);
                          void onUpdatePrefs({ realtimeModel: e.target.value });
                        }}
                      >
                        {activeRtModels.map(m => (
                          <option key={m.model} value={m.model}>{m.label || m.model}</option>
                        ))}
                      </select>
                    </div>
                    <div class="vp-select-row">
                      <span class="vp-select-label" style="padding-left:36px;">通话音色</span>
                      <select
                        id="voiceRealtimeVoiceSelect"
                        class="vp-select-ctrl rt"
                        value={config.prefs.realtimeVoice || (activeRealtimeCred.provider === 'dashscope' ? 'Tina' : 'shimmer')}
                        onChange={(e: any) => void onUpdatePrefs({ realtimeVoice: e.target.value })}
                      >
                        {(activeRealtimeCred.provider === 'dashscope'
                          ? REALTIME_VOICE_OPTIONS.dashscope
                          : REALTIME_VOICE_OPTIONS.openai_compat
                        ).map(v => (
                          <option key={v.value} value={v.value}>{v.label}</option>
                        ))}
                      </select>
                    </div>
                  </Fragment>
                )}

                <div class="vp-field-hint" style="padding:8px 14px 12px;margin:0;">
                  支持 OpenAI Realtime / 豆包 Seeduplex / 千问 Omni。只管极速语音对话，写代码依然是你电脑上的 Agent，所有操控均经后端安全护栏校验。
                </div>

                {comboDiag.level === 'error' && (
                  <div style="padding:0 14px 12px;">
                    <button
                      type="button"
                      id="walkCompatFixBtn"
                      class="vp-inline-fix-btn"
                      onClick={() => openAddEditor('dashscope', 'builtin')}
                    >
                      去模型库添加百炼 / OpenAI Key ›
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div class="vp-ios-card" style="margin-top:12px;">
                <div class="vp-select-row">
                  <div class="vp-slot-l">
                    <span class="vp-slot-ico asr"><MicSvg size={15} /></span>
                    <span class="vp-select-label">
                      听（语音识别）
                      {sttVal.startsWith('cred:') && (() => {
                        const matched = sttOptions.find(opt => opt.value === sttVal);
                        if (!matched) return null;
                        return (
                          <span class={`vp-stream-tag ${matched.streaming ? 'stream' : 'batch'}`}>
                            {matched.streaming ? '流式' : '录音'}
                          </span>
                        );
                      })()}
                    </span>
                  </div>
                  <select
                    id="voiceStageSttSelect"
                    class="vp-select-ctrl"
                    disabled={routingSaving}
                    value={sttVal}
                    onChange={(e: any) => handleStageChange('stt', e.target.value)}
                  >
                    <option value="native">手机自带免费</option>
                    {sttVal.startsWith('missing:') && <option value={sttVal}>密钥缺失</option>}
                    {sttOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <div class="vp-select-row">
                  <div class="vp-slot-l">
                    <span class="vp-slot-ico llm"><BrainSvg size={15} /></span>
                    <span class="vp-select-label">想（语言模型）</span>
                  </div>
                  <select
                    id="voiceStageBrainSelect"
                    class="vp-select-ctrl"
                    disabled={routingSaving}
                    value={brainVal}
                    onChange={(e: any) => handleStageChange('brain', e.target.value)}
                  >
                    <option value="native">本地基础口令</option>
                    {brainVal.startsWith('missing:') && <option value={brainVal}>密钥缺失</option>}
                    {brainOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <div class="vp-select-row">
                  <div class="vp-slot-l">
                    <span class="vp-slot-ico tts"><SpeakerSvg size={15} /></span>
                    <span class="vp-select-label">说（语音合成）</span>
                  </div>
                  <select
                    id="voiceStageTtsSelect"
                    class="vp-select-ctrl"
                    disabled={routingSaving}
                    value={ttsVal}
                    onChange={(e: any) => handleStageChange('tts', e.target.value)}
                  >
                    <option value="native">手机自带免费</option>
                    {ttsVal.startsWith('missing:') && <option value={ttsVal}>密钥缺失</option>}
                    {ttsOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                {comboDiag.level !== 'ok' && (
                  <div id="walkStreamCapabilityNotice" class="vp-slot-warn-strip">
                    <div class="vp-slot-warn-text">{comboDiag.shortBanner || comboDiag.headline}</div>
                    {comboDiag.actionLabel && (
                      <button
                        type="button"
                        id="walkCompatFixBtn"
                        class="vp-slot-warn-act"
                        onClick={() => {
                          if (comboDiag.actionTarget === 'edit_stt' && comboDiag.editCredId) {
                            const targetCred = creds.find(c => c.id === comboDiag.editCredId);
                            if (targetCred) {
                              openEditEditor(targetCred);
                              return;
                            }
                          }
                          openModelsPoolFromFeature('walk');
                        }}
                      >
                        {comboDiag.actionLabel}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 3. 固定链路体检（一键亮灯测延迟，不操控任何电脑） */}
            <div class="vp-health-card" id="voiceHealthCheckCard">
              <div class="vp-health-head">
                <span class="vp-health-title">
                  <PulseSvg size={15} />
                  <span>固定链路体检</span>
                </span>
                <button
                  type="button"
                  id="voiceHealthCheckBtn"
                  class="vp-health-btn"
                  disabled={healthRunning}
                  onClick={() => void handleRunHealthCheck()}
                >
                  {healthRunning ? '体检中…' : '一键测试'}
                </button>
              </div>

              <div class="vp-health-steps">
                {healthResult && healthResult.mode === voiceMode ? (
                  healthResult.steps.map(step => {
                    const toneCls = !step.ok
                      ? 'err'
                      : step.warn
                        ? 'warn'
                        : voiceMode === 'realtime'
                          ? 'rt-ok'
                          : 'ok';
                    return (
                      <div key={step.key} class={`vp-h-step ${toneCls}`}>
                        <div class="vp-h-step-main">
                          <span class="vp-h-step-ico">
                            {step.key === 'guard'
                              ? <ShieldSvg size={14} />
                              : step.ok
                                ? <CheckCircleSvg size={14} />
                                : <AlertCircleSvg size={14} />}
                          </span>
                          <div class="vp-h-step-txt">
                            <div class="vp-h-step-title">{step.title}</div>
                            {step.detail && <div class="vp-h-step-sub">{step.detail}</div>}
                          </div>
                        </div>
                        <div class="vp-h-step-right">
                          <span class="vp-h-ms">
                            {step.badgeText || (step.latencyMs ? `${step.latencyMs}ms` : (step.ok ? '正常' : '失败'))}
                          </span>
                          {!step.ok && step.credId && (
                            <button
                              type="button"
                              class="vp-h-fix-link"
                              onClick={() => {
                                const c = creds.find(item => item.id === step.credId);
                                if (c) openEditEditor(c);
                              }}
                            >
                              修改 ›
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : voiceMode === 'realtime' ? (
                  <Fragment>
                    <div class="vp-h-step idle">
                      <span class="vp-h-step-main"><BoltSvg size={14} /><span>全双工实时通道握手（待测）</span></span>
                      <span class="vp-h-ms">—</span>
                    </div>
                    <div class="vp-h-step idle">
                      <span class="vp-h-step-main"><ShieldSvg size={14} /><span>电脑操控与 3 位确认码护栏</span></span>
                      <span class="vp-h-ms">已保护</span>
                    </div>
                  </Fragment>
                ) : (
                  <Fragment>
                    <div class="vp-h-step idle">
                      <span class="vp-h-step-main"><MicSvg size={14} /><span>听：实时听写 / 识别握手</span></span>
                      <span class="vp-h-ms">待测</span>
                    </div>
                    <div class="vp-h-step idle">
                      <span class="vp-h-step-main"><BrainSvg size={14} /><span>想：大脑安全试答（不操作电脑）</span></span>
                      <span class="vp-h-ms">待测</span>
                    </div>
                    <div class="vp-h-step idle">
                      <span class="vp-h-step-main"><SpeakerSvg size={14} /><span>说：合成音色真实试听</span></span>
                      <span class="vp-h-ms">待测</span>
                    </div>
                  </Fragment>
                )}
              </div>
            </div>

            {/* 4. 中控台规则 */}
            <div class="vp-sec-head">
              <span class="vp-sec-label">中控台规则</span>
            </div>
            <div class="vp-ios-card">
              <div class="vp-select-row">
                <span class="vp-select-label">主动播报</span>
                <select
                  class="vp-select-ctrl"
                  value={config.prefs.proactiveBriefing}
                  onChange={(e: any) => void onUpdatePrefs({ proactiveBriefing: e.target.value })}
                >
                  <option value="approvals">仅审批提醒</option>
                  <option value="all">审批与完成</option>
                  <option value="manual">仅手动播报</option>
                </select>
              </div>

              <div class="vp-select-row">
                <span class="vp-select-label">播报详略</span>
                <select
                  class="vp-select-ctrl"
                  value={config.prefs.briefingDetail || 'detailed'}
                  onChange={(e: any) => void onUpdatePrefs({ briefingDetail: e.target.value })}
                >
                  <option value="detailed">详细要点</option>
                  <option value="verbatim">原文精读</option>
                  <option value="concise">极简一句</option>
                </select>
              </div>

              <div class="vp-select-row">
                <span class="vp-select-label">高危操作确认</span>
                <select
                  class="vp-select-ctrl"
                  value={config.prefs.l2Policy}
                  onChange={(e: any) => void onUpdatePrefs({ l2Policy: e.target.value })}
                >
                  <option value="pin">念 3 位确认码</option>
                  <option value="screen_only">仅点手机屏幕</option>
                </select>
              </div>

              <div class="vp-switch-row">
                <div>
                  <div class="vp-switch-title">播报后自动开麦</div>
                  <div class="vp-switch-sub">念完选项后自动继续聆听</div>
                </div>
                <input
                  type="checkbox"
                  class="voice-switch"
                  checked={config.prefs.autoListenAfterBriefing}
                  onChange={(e: any) => void onUpdatePrefs({ autoListenAfterBriefing: e.target.checked })}
                />
              </div>

              <div class="vp-switch-row">
                <div>
                  <div class="vp-switch-title">听歌时压低背景音乐</div>
                  <div class="vp-switch-sub">播报时自动降低音量，说完恢复</div>
                </div>
                <input
                  type="checkbox"
                  class="voice-switch"
                  checked={config.prefs.duckMusicMode}
                  onChange={(e: any) => void onUpdatePrefs({ duckMusicMode: e.target.checked })}
                />
              </div>
            </div>

            <button
              type="button"
              class="vp-submit-btn"
              id="vpOpenWalkModeBtn"
              onClick={() => {
                onClose();
                (window as any).openWalkMode?.();
              }}
            >
              进入 AI 语音中控台
            </button>

            {/* 5. 高级口令压测（默认收起） */}
            <details
              class="vp-ios-details"
              open={geekOpen}
              onToggle={(e: any) => setGeekOpen(Boolean(e.currentTarget?.open))}
            >
              <summary>高级选项与手动口令压测</summary>
              <div class="vp-ios-card" style="margin-top:8px;">
                <div class="vp-bench-block">
                  <div class="vp-switch-row" style="padding:0 0 8px;border:none;">
                    <div>
                      <div class="vp-switch-title">安全试跑压测（不操作电脑）</div>
                    </div>
                    <input
                      type="checkbox"
                      class="voice-switch"
                      checked={benchDryRun}
                      onChange={(e: any) => onSetBenchDryRun(e.target.checked)}
                    />
                  </div>
                  <input
                    class="vp-input"
                    value={benchText}
                    onInput={(e: any) => onSetBenchText(e.target.value)}
                    placeholder="输入一句测试口令…"
                  />
                  <div style="display:flex;gap:8px;margin-top:8px;">
                    <button
                      type="button"
                      class="vp-btn-primary"
                      style="flex:1;"
                      disabled={benchRunning}
                      onClick={() => void onRunBenchTurn()}
                    >
                      {benchRunning ? '测速中…' : '跑一轮压测'}
                    </button>
                    <button
                      type="button"
                      class={`vp-btn-ghost ${benchRecording ? 'danger' : ''}`}
                      disabled={benchRunning}
                      onClick={() => void onToggleBenchVoice()}
                    >
                      {benchRecording ? '停止' : '录真声'}
                    </button>
                  </div>
                  {benchReport && (
                    <div style="margin-top:10px;">
                      <div class="voice-metrics-grid">
                        {benchReport.stt && (
                          <div class="voice-metric-box">
                            <div class="voice-metric-k">听写</div>
                            <div class="voice-metric-v">{benchReport.stt.latencyMs ?? 0}ms</div>
                          </div>
                        )}
                        {benchReport.turn && (
                          <div class="voice-metric-box">
                            <div class="voice-metric-k">大脑</div>
                            <div class="voice-metric-v">{benchReport.turn.latencyMs ?? 0}ms</div>
                          </div>
                        )}
                        {benchReport.tts && (
                          <div class="voice-metric-box">
                            <div class="voice-metric-k">播报</div>
                            <div class="voice-metric-v">{benchReport.tts.latencyMs ?? 0}ms</div>
                          </div>
                        )}
                      </div>
                      {(benchReport.stt?.error || benchReport.turn?.error || benchReport.tts?.error) && (
                        <div class="vp-inline-notice err" style="margin-top:6px;">
                          {benchReport.stt?.error || benchReport.turn?.error || benchReport.tts?.error}
                        </div>
                      )}
                      {benchReport.turn?.spokenReply && (
                        <div class="voice-bench-reply" style="margin-top:6px;">
                          {benchReport.turn.spokenReply}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </details>
          </div>
        ) : (
          /* ══════════════════════════════════════════════════════════════════
             设计稿 1 · 手机 2：编辑 / 添加提供商（1 把 Key + 开放可编辑模型目录）
             ══════════════════════════════════════════════════════════════════ */
          <div class="voice-lab-body vp-ios-body" id="voiceProviderEditor">
            <div class="vp-ios-card vp-form-card">
              {!draft.id && (
                <div class="vp-seg-tabs" style="margin-top:6px;">
                  <button
                    type="button"
                    class={`vp-seg-tab ${draft.entryTab === 'builtin' ? 'active' : ''}`}
                    onClick={() => handleSwitchDraftTab('builtin')}
                  >
                    内置提供商目录
                  </button>
                  <button
                    type="button"
                    class={`vp-seg-tab ${draft.entryTab === 'custom' ? 'active' : ''}`}
                    onClick={() => handleSwitchDraftTab('custom')}
                  >
                    自定义模型 API
                  </button>
                </div>
              )}

              {!draft.id && draft.entryTab === 'builtin' && (
                <div class="vp-field">
                  <label class="vp-field-label" for="vpProviderTypeSelect">提供商</label>
                  <select
                    id="vpProviderTypeSelect"
                    class="vp-input"
                    value={draft.presetKey || 'volcengine_voice'}
                    onChange={(e: any) => handleSelectBuiltinPreset(e.target.value)}
                  >
                    {BUILTIN_PROVIDER_DIRECTORY.map(item => (
                      <option key={item.key} value={item.key}>{item.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {!draft.id && draft.entryTab === 'custom' && (
                <div class="vp-field">
                  <label class="vp-field-label" for="vpProviderTypeSelect">对接协议</label>
                  <select
                    id="vpProviderTypeSelect"
                    class="vp-input"
                    value={draft.provider}
                    onChange={(e: any) => {
                      const nextP = e.target.value as ProviderKind;
                      setDraft(prev => ({ ...prev, provider: nextP }));
                    }}
                  >
                    <option value="openai_compat">OpenAI 兼容接口（中转站 / 智谱 / Ollama）</option>
                    <option value="volcengine_voice">火山豆包语音（识别 + 合成）</option>
                    <option value="dashscope">阿里云百炼（千问兼容 / 实时）</option>
                    <option value="deepgram">Deepgram 流式协议</option>
                    <option value="gemini">Google Gemini 原生协议</option>
                  </select>
                </div>
              )}

              <div class="vp-field">
                <label class="vp-field-label" for="vpLabelInput">名称</label>
                <input
                  id="vpLabelInput"
                  class="vp-input"
                  value={draft.label}
                  placeholder="如：火山豆包语音 / 火山方舟 Ark / OpenAI 官方"
                  onInput={(e: any) => setDraft({ ...draft, label: e.target.value })}
                />
              </div>

              <div class="vp-field">
                <label class="vp-field-label" for="vpApiKeyInput">
                  <span>API 密钥</span>
                  <button
                    type="button"
                    class="vp-qmark-btn"
                    aria-label="密钥说明"
                    onClick={() => setEditorHelpOpen(v => !v)}
                  >
                    ?
                  </button>
                </label>

                {draft.entryTab === 'builtin' && (activePresetMeta as any).consoleUrl && (
                  <div style="margin-bottom:6px;font-size:12px;">
                    <a
                      href={(activePresetMeta as any).consoleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style="color:var(--primary);font-weight:700;text-decoration:underline;"
                    >
                      {`👉 直达官方获取页面：${(activePresetMeta as any).consoleUrl}`}
                    </a>
                  </div>
                )}
                {editorHelpOpen && (
                  <div class="vp-inline-notice ok" style="margin-bottom:6px;font-size:12px;">
                    {draft.entryTab === 'builtin'
                      ? activePresetMeta.keyHelp
                      : '所有密钥采用 AES-256-GCM 加密保存在服务端，绝不向前端明文回传。同一把 Key 共用于下方模型目录中的全部模型。'}
                  </div>
                )}

                {draft.id && editingCredSummary && (
                  <div class="vp-saved-key-note">
                    {`已加密保存 (${editingCredSummary}) · 留空保持原密钥`}
                  </div>
                )}

                {(!isVolcDraft || draft.volcAuthMode !== 'appToken') && (
                  <input
                    id="vpApiKeyInput"
                    type="password"
                    class="vp-input"
                    value={draft.apiKey}
                    placeholder={draft.id ? '留空保持不变，或粘贴新 Key 替换' : '粘贴 API Key（同一把 Key 共用于下方全部模型）'}
                    onInput={(e: any) => setDraft({ ...draft, apiKey: e.target.value })}
                  />
                )}
              </div>

              {/* 折叠高级项：自定义设置（接口地址 / 旧版 AppID+Token 鉴权） */}
              <details
                class="vp-custom-details"
                open={customSettingsOpen}
                onToggle={(e: any) => setCustomSettingsOpen(Boolean(e.currentTarget?.open))}
              >
                <summary>自定义设置（接口地址 / 旧版鉴权）</summary>
                <div class="vp-custom-details-body">
                  <div class="vp-field" style="margin-top:8px;">
                    <label class="vp-field-label" for="vpBaseUrlInput">API 地址 (Base URL)</label>
                    <input
                      id="vpBaseUrlInput"
                      class="vp-input"
                      value={draft.baseUrl}
                      placeholder="https://api.example.com/v1"
                      onInput={(e: any) => {
                        setDraftTestRes(null);
                        setDraft({ ...draft, baseUrl: e.target.value });
                      }}
                    />
                    {draft.baseUrl.trim() && !/^https?:\/\//i.test(draft.baseUrl.trim()) && (
                      <div class="vp-field-warn">接口地址请以 https:// 或 http:// 开头</div>
                    )}
                  </div>

                  {isVolcDraft && (
                    <div class="vp-field">
                      <label class="vp-field-label">火山鉴权方式（新版默认 API Key）</label>
                      <div class="vp-seg-pair">
                        <button
                          type="button"
                          class={`vp-seg-opt ${draft.volcAuthMode === 'apiKey' ? 'active' : ''}`}
                          onClick={() => setDraft({ ...draft, volcAuthMode: 'apiKey' })}
                        >
                          新版 API Key（推荐）
                        </button>
                        <button
                          type="button"
                          class={`vp-seg-opt ${draft.volcAuthMode === 'appToken' ? 'active' : ''}`}
                          onClick={() => setDraft({ ...draft, volcAuthMode: 'appToken' })}
                        >
                          旧版 AppID + Token
                        </button>
                      </div>
                      {draft.volcAuthMode === 'appToken' && (
                        <div class="voice-two-col" style="margin-top:6px;">
                          <input
                            class="vp-input"
                            value={draft.appId}
                            placeholder="AppID"
                            onInput={(e: any) => setDraft({ ...draft, appId: e.target.value })}
                          />
                          <input
                            type="password"
                            class="vp-input"
                            value={draft.accessToken}
                            placeholder={draft.id ? '留空沿用原 Token' : 'Access Token'}
                            onInput={(e: any) => setDraft({ ...draft, accessToken: e.target.value })}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </details>
            </div>

            {/* DSH 风格：开放可编辑模型目录（绝不写死未来版本！） */}
            <div class="vp-ios-card vp-form-card" id="vpModelCatalogCard" style="margin-top:12px;">
              <div class="vp-catalog-head">
                <div>
                  <div class="vp-catalog-title">模型目录</div>
                  <div class="vp-field-hint" style="margin-top:2px;">全部开放可改 · 以后升级直接改 ID 或新增</div>
                </div>
                <div class="vp-catalog-actions">
                  <button
                    type="button"
                    class="vp-catalog-link"
                    onClick={handleRestoreDefaultModels}
                  >
                    恢复默认
                  </button>
                  <button
                    type="button"
                    id="vpFetchModelsBtn"
                    class="vp-catalog-link"
                    disabled={fetchingModels}
                    onClick={() => void handleFetchRemoteModels()}
                  >
                    {fetchingModels ? '获取中…' : '获取可用模型'}
                  </button>
                </div>
              </div>

              {fetchModelsMsg && (
                <div
                  class={`vp-inline-notice ${fetchModelsMsg.ok ? 'ok' : 'err'}`}
                  style="margin-bottom:8px;"
                  onClick={() => setFetchModelsMsg(null)}
                >
                  {fetchModelsMsg.text}
                </div>
              )}

              {presetHints.length > 0 && (
                <div class="vp-preset-bar">
                  <span class="vp-preset-lbl">参考预填：</span>
                  {presetHints.map(hint => (
                    <button
                      key={`${hint.kind}:${hint.model}`}
                      type="button"
                      class="vp-preset-chip"
                      onClick={() => handleApplyPresetHint(hint)}
                    >
                      {hint.label}
                    </button>
                  ))}
                </div>
              )}

              <div class="vp-model-list">
                {draft.models.map(entry => {
                  const isExp = expandedModelId === entry.id;
                  const meta = getKindMeta(entry.kind);
                  const isSttStream = entry.kind === 'stt' && isModelIdStreamingStt(draft.provider, entry.model, draft.baseUrl);
                  const badgeLabel = entry.kind === 'stt' ? (isSttStream ? '流式识别' : '录音识别') : meta.text;
                  const badgeCls = entry.kind === 'stt' ? (isSttStream ? 'asr' : 'asr-batch') : meta.cls;
                  const voiceOptions = entry.kind === 'realtime'
                    ? (draft.provider === 'dashscope' ? REALTIME_VOICE_OPTIONS.dashscope : REALTIME_VOICE_OPTIONS.openai_compat)
                    : (draft.provider === 'volcengine_voice' || draft.provider === 'volcengine_tts')
                      ? TTS_VOICE_OPTIONS.volcengine_voice
                      : (TTS_VOICE_OPTIONS[draft.provider as keyof typeof TTS_VOICE_OPTIONS] || TTS_VOICE_OPTIONS.openai_compat);

                  return (
                    <div key={entry.id} class={`vp-model-entry ${isExp ? 'expanded' : ''}`}>
                      <div class="vp-model-row-top">
                        <span class={`vp-m-type ${badgeCls}`}>
                          {renderCapIcon(entry.kind, 11)}
                          <span>{badgeLabel}</span>
                        </span>
                        <input
                          class="vp-m-id-input"
                          value={entry.model}
                          placeholder="输入模型 ID / Resource ID"
                          onInput={(e: any) => handleUpdateModelRow(entry.id, { model: e.target.value })}
                          onFocus={() => setExpandedModelId(entry.id)}
                        />
                        <button
                          type="button"
                          class="vp-m-icon-btn"
                          aria-label={isExp ? '收起模型详情' : '展开模型详情'}
                          onClick={() => setExpandedModelId(isExp ? '' : entry.id)}
                        >
                          {isExp ? '⌄' : '›'}
                        </button>
                        <button
                          type="button"
                          class="vp-m-icon-btn danger"
                          aria-label="删除模型"
                          onClick={() => handleRemoveModelRow(entry.id)}
                        >
                          <TrashSvg size={13} />
                        </button>
                      </div>

                      {!isExp && (
                        <div class="vp-m-collapsed-sub">
                          {`显示名：${entry.label || entry.model || '未命名'}${entry.kind === 'stt' ? (isSttStream ? ' · 实时流式 WS' : ' · 录音文件上传') : ''}${entry.voice ? ` · 音色：${entry.voice}` : ''}`}
                        </div>
                      )}

                      {isExp && (
                        <div class="vp-m-sub-grid">
                          <div>
                            <div class="vp-m-sub-lbl">显示名称</div>
                            <input
                              class="vp-m-mini-in"
                              value={entry.label}
                              placeholder={entry.model || '例如：豆包流式识别 2.0'}
                              onInput={(e: any) => handleUpdateModelRow(entry.id, { label: e.target.value })}
                            />
                          </div>
                          <div>
                            <div class="vp-m-sub-lbl">能力类型</div>
                            <select
                              class="vp-m-mini-in"
                              value={entry.kind}
                              onChange={(e: any) => handleUpdateModelRow(entry.id, { kind: e.target.value })}
                            >
                              <option value="brain">语言模型（想）</option>
                              <option value="stt">语音识别（听）</option>
                              <option value="tts">语音合成（说）</option>
                              <option value="realtime">端到端实时</option>
                            </select>
                          </div>
                          {(entry.kind === 'tts' || entry.kind === 'realtime') && (
                            <div style="grid-column:1 / -1;">
                              <div class="vp-m-sub-lbl">音色 ID（自由填写官方任意新音色）</div>
                              <input
                                class="vp-m-mini-in mono"
                                value={entry.voice}
                                placeholder="例如：multi_female_tuanzi_v3_uranus_bigtts / shimmer / Tina"
                                onInput={(e: any) => handleUpdateModelRow(entry.id, { voice: e.target.value })}
                              />
                              <div class="voice-chip-row" style="margin-top:5px;">
                                {voiceOptions.map(v => (
                                  <button
                                    key={v.value}
                                    type="button"
                                    class={`voice-quick-chip ${entry.voice === v.value ? 'active' : ''}`}
                                    onClick={() => handleUpdateModelRow(entry.id, { voice: v.value })}
                                  >
                                    {v.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                id="vpAddModelRowBtn"
                class="vp-add-model-btn"
                onClick={handleAddBlankModelRow}
              >
                <PlusSvg />
                <span>添加模型（不限未来新版本）</span>
              </button>

              {!draft.id && (
                <div class="vp-switch-row" style="padding:10px 2px 2px;margin-top:8px;border-top:0.5px solid rgba(15,23,42,0.08);">
                  <div>
                    <div class="vp-switch-title">保存后自动分配到中控台</div>
                    <div class="vp-switch-sub">按模型能力自动填入对应「听 / 想 / 说」槽位</div>
                  </div>
                  <input
                    type="checkbox"
                    class="voice-switch"
                    checked={draft.setAsDefault}
                    onChange={(e: any) => setDraft({ ...draft, setAsDefault: Boolean(e.target.checked) })}
                  />
                </div>
              )}

              {editorError && (
                <div class="vp-inline-notice err" style="margin-top:10px;">
                  {editorError}
                </div>
              )}

              {draftTestRes && (
                <div
                  id="vpDraftTestNotice"
                  class={`vp-inline-notice ${draftTestRes.ok ? 'ok' : draftTestRes.partialOk ? 'warn' : 'err'}`}
                  style="margin-top:10px;"
                >
                  {draftTestRes.text}
                </div>
              )}

              <div class="vp-form-actions">
                <button
                  type="button"
                  id="vpTestDraftBtn"
                  class="vp-test-draft-btn"
                  disabled={testingDraft || savingEditor}
                  onClick={() => void handleTestDraft()}
                >
                  {testingDraft ? '测试中…' : '测试密钥连通'}
                </button>
                <button
                  type="button"
                  id="vpSaveProviderBtn"
                  class="vp-submit-btn"
                  style="margin-top:0;flex:1;"
                  disabled={savingEditor || testingDraft}
                  onClick={() => void handleSaveProvider()}
                >
                  {savingEditor ? '保存中…' : '保存提供商'}
                </button>
              </div>
            </div>

            {draft.id && (
              <button
                type="button"
                id="vpDeleteProviderBtn"
                class="vp-delete-danger-btn"
                onClick={() => {
                  const target = creds.find(c => c.id === draft.id);
                  if (target) void handleDeleteProvider(target);
                }}
              >
                删除此提供商
              </button>
            )}
          </div>
        )}

        {/* 点开式 ⓘ 区别与示例轻弹窗（不占主页面空间） */}
        {guideOpen && (
          <div
            id="voiceModeGuideModal"
            class="vp-guide-scrim"
            onClick={e => {
              if (e.target === e.currentTarget) setGuideOpen(false);
            }}
          >
            <div class="vp-guide-sheet" data-no-back-swipe="1">
              <div class="vp-guide-handle" />
              <div class="vp-guide-head">
                <span class="vp-guide-title">两种语音模式怎么选？</span>
                <button
                  type="button"
                  class="vp-guide-close"
                  aria-label="关闭说明"
                  onClick={() => setGuideOpen(false)}
                >
                  <CloseSvg />
                </button>
              </div>

              <table class="vp-cmp-table">
                <thead>
                  <tr>
                    <th>对比项</th>
                    <th>听→想→说 组合</th>
                    <th>端到端实时</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>智能可控</td>
                    <td>
                      <StarRowSvg filled={5} />
                      <div>任意强模型 + 严格状态机</div>
                    </td>
                    <td>
                      <StarRowSvg filled={4} />
                      <div>内置大脑 + 工具回流护栏</div>
                    </td>
                  </tr>
                  <tr>
                    <td>开口速度</td>
                    <td>约 1 ~ 1.5 秒（流式）</td>
                    <td><strong>约 0.5 ~ 0.8 秒（最快）</strong></td>
                  </tr>
                  <tr>
                    <td>费用门槛</td>
                    <td><strong>最省钱</strong>，复用现有大脑</td>
                    <td>按音频计费略贵，1 Key 省事</td>
                  </tr>
                </tbody>
              </table>

              <div class="vp-guide-subhead">常见搭配示例（模型库里自由增改）</div>

              <div class="vp-ex-card">
                <div class="vp-ex-t">
                  <span class="vp-ex-badge cn">国内省钱</span>
                  <span>主力高智商推荐（组合模式）</span>
                </div>
                <div class="vp-ex-d">
                  听：豆包流式识别 · 想：DeepSeek / 方舟 Flash · 说：豆包音色（同 1 把豆包 Key 管听和说）
                </div>
              </div>

              <div class="vp-ex-card">
                <div class="vp-ex-t">
                  <span class="vp-ex-badge cn">国内极速</span>
                  <span>1 把 Key 拟真通话（端到端模式）</span>
                </div>
                <div class="vp-ex-d">
                  豆包 Seeduplex 或 阿里云百炼 Qwen Omni，说话打断最自然，一样能安全调用你电脑上的工具
                </div>
              </div>

              <div class="vp-ex-card">
                <div class="vp-ex-t">
                  <span class="vp-ex-badge gl">全球通用</span>
                  <span>OpenAI / Deepgram / Claude 混搭</span>
                </div>
                <div class="vp-ex-d">
                  组合：Deepgram + Claude/GPT + OpenAI TTS
                  <br />
                  端到端：OpenAI Realtime（1 把 OpenAI Key 全包）
                </div>
              </div>

              <button
                type="button"
                class="vp-submit-btn"
                style="margin-top:6px;"
                onClick={() => setGuideOpen(false)}
              >
                明白了，去配置
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
