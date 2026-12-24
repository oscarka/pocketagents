import { getLangPref } from '../utils/i18n.js';
import type { VoiceConfigState } from '../components/VoiceProviderSheet.tsx';

export type WalkPhase = 'idle' | 'standby' | 'listening' | 'transcribing' | 'thinking' | 'speaking';

export interface PinChallenge {
  id: string;
  pin: string;
  hostId: string;
  code: string;
  agentId: string;
  summary: string;
  reason: string;
  expiresAt: number;
}

export interface DraftCard {
  id: string;
  status: 'collecting' | 'awaiting_confirm';
  hostId: string;
  hostName: string;
  workspaceMode: '' | 'existing' | 'new';
  cwd: string;
  workspaceLabel: string;
  newWorkspaceName: string;
  createDir: boolean;
  harness: string;
  harnessLabel: string;
  prompt: string;
  missingFields: string[];
}

export interface BroadcastQueueItem {
  id: string;
  kind: 'approval' | 'completed';
  priority: number; // 0 = approval (P0), 1 = completed (P1)
  key: string;
  hostId: string;
  hostName: string;
  code?: string;
  agentId?: string;
  title: string;
  spokenText?: string;
  spokenChunks?: string[];
  status: 'pending' | 'playing' | 'partial' | 'done' | 'skipped';
  createdAt: number;
}

export interface WalkTriageState {
  approvals: number;
  completed: number;
  total: number;
  hasInterrupted: boolean;
  prompt: string;
  paused: boolean;
}

export interface WalkReceiptItem {
  id: string;
  time: string;
  heard: string;
  badge: string;
  ok: boolean;
}

export interface WalkHubSummary {
  activeHostId: string;
  activeSessionId: string;
  approvals: Array<{ hostId: string; hostName: string; agentId: string; code: string; title: string; risk: string }>;
  activeApprovalKeys: Set<string>;
  runningSessionKeys: Set<string>;
  readSessionTimestamps: Record<string, number>;
  runningCount: number;
  activeRelayCount: number;
  yellowRelayCount: number;
  completedKeys: Array<{ key: string; hostId: string; agentId: string; title: string; hostName: string; conclusionAt: number }>;
}

export const DEFAULT_CONFIG: VoiceConfigState = {
  storageMode: 'memory',
  catalog: [],
  credentials: [],
  profiles: [
    {
      id: 'native',
      name: '系统原生语音（免 Key 免费）',
      builtin: true,
      stt: { provider: 'native', credId: '', model: 'browser-web-speech', language: 'zh-CN', thinkingLevel: 'default', fallbackChain: [] },
      brain: { provider: 'native', credId: '', model: 'rule-router', thinkingLevel: 'off', maxTokens: 256 },
      tts: { provider: 'native', credId: '', model: 'browser-speech-synthesis', voice: 'system-default', format: 'mp3', speed: 1.0 },
    },
  ],
  prefs: {
    activeProfileId: 'native',
    l2Policy: 'pin',
    proactiveBriefing: 'approvals',
    briefingDetail: 'detailed',
    autoVad: true,
    vadSilenceMs: 850,
    autoListenAfterBriefing: true,
    duckMusicMode: true,
    useByokForChatStt: false,
    useByokForChatTts: false,
    chatSttTarget: 'native',
    chatTtsTarget: 'native',
    autoPlayWalkReplies: true,
    speechRate: 1.0,
  },
  activeProfile: {
    id: 'native',
    name: '系统原生语音（免 Key 免费）',
    builtin: true,
    stt: { provider: 'native', credId: '', model: 'browser-web-speech', language: 'zh-CN', thinkingLevel: 'default', fallbackChain: [] },
    brain: { provider: 'native', credId: '', model: 'rule-router', thinkingLevel: 'off', maxTokens: 256 },
    tts: { provider: 'native', credId: '', model: 'browser-speech-synthesis', voice: 'system-default', format: 'mp3', speed: 1.0 },
  },
};

export function getVoiceAuthToken(): string {
  try {
    const fn = (window as any).__dshGetVoiceAuthToken;
    if (typeof fn === 'function') {
      const tok = String(fn() || '').trim();
      if (tok) return tok;
    }
    return String(localStorage.getItem('dsh_hub_token') || '').trim();
  } catch {
    return '';
  }
}

export function getActiveVoiceLang(): 'zh' | 'en' {
  return getLangPref() === 'en' ? 'en' : 'zh';
}

export function buildWalkNativeExtraOpts(cfg: VoiceConfigState | null | undefined) {
  const origin = (() => {
    try { return typeof window !== 'undefined' && window.location ? String(window.location.origin || '') : ''; } catch { return ''; }
  })();
  return {
    apiOrigin: origin,
    authToken: getVoiceAuthToken(),
    profileId: String(cfg?.activeProfile?.id || ''),
    briefingDetail: String(cfg?.prefs?.briefingDetail || 'detailed'),
    speechRate: Number(cfg?.prefs?.speechRate) || 1.0,
    autoPlayWalkReplies: cfg?.prefs?.autoPlayWalkReplies !== false,
    lang: getActiveVoiceLang(),
  };
}

export function apiCall(path: string, options: RequestInit = {}) {
  const bridge = (window as any).__dshVoiceApiFetch;
  if (typeof bridge === 'function') {
    return bridge(path, options);
  }
  const token = (() => {
    try { return localStorage.getItem('dsh_hub_token') || ''; } catch { return ''; }
  })();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> || {}),
  };
  if (token) headers['x-hub-token'] = token;
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
  return fetch(path, { ...options, headers });
}

export function toast(msg: string) {
  try {
    (window as any).showToast?.(msg);
  } catch {}
}

export function summarizeHubState(state: any): WalkHubSummary {
  const hosts = Array.isArray(state?.hosts) ? state.hosts : [];
  const approvals: Array<{ hostId: string; hostName: string; agentId: string; code: string; title: string; risk: string }> = [];
  const activeApprovalKeys = new Set<string>();
  const runningSessionKeys = new Set<string>();
  const readSessionTimestamps: Record<string, number> = {};
  let runningCount = 0;
  const completedKeys: Array<{ key: string; hostId: string; agentId: string; title: string; hostName: string; conclusionAt: number }> = [];

  // Gather local & cross-device read timestamps so manually opened sessions self-clean immediately
  try {
    const rawSeen = typeof localStorage !== 'undefined' ? localStorage.getItem('dsh_seen_v4') : null;
    if (rawSeen) {
      const parsed = JSON.parse(rawSeen);
      if (parsed && typeof parsed === 'object') {
        for (const [sid, ts] of Object.entries(parsed)) {
          const n = Number(ts) || 0;
          if (n > 0) readSessionTimestamps[sid] = Math.max(readSessionTimestamps[sid] || 0, n);
        }
      }
    }
  } catch {}
  const srvReadMap = state?.sessionReadState;
  if (srvReadMap && typeof srvReadMap === 'object') {
    for (const [sid, rec] of Object.entries(srvReadMap as Record<string, any>)) {
      if (rec && !rec.unread) {
        const n = Number(rec.at) || 0;
        if (n > 0) readSessionTimestamps[sid] = Math.max(readSessionTimestamps[sid] || 0, n);
      }
    }
  }

  for (const h of hosts) {
    const hostName = h?.hostName || h?.hostId || '';
    const bridge = h?.bridgeState || {};
    for (const a of bridge.approvals || []) {
      if (!a) continue;
      const code = String(a.code || '').trim().toUpperCase();
      if (code) activeApprovalKeys.add(`${h.hostId}:${code}`);
      approvals.push({
        hostId: h.hostId,
        hostName,
        agentId: String(a.agentId || ''),
        code,
        title: String(a.promptTitle || a.title || a.summary || a.toolName || '工具审批'),
        risk: String(a.risk || ''),
      });
    }
    for (const t of bridge.tasks || []) {
      if (!t) continue;
      if (t.status === 'running') {
        runningCount += 1;
        runningSessionKeys.add(`${h.hostId}:${t.id}`);
      }
      if (t.status === 'idle' && t.lastConclusionAt) {
        const conclusionAt = Number(t.lastConclusionAt) || 0;
        completedKeys.push({
          key: `${h.hostId}:${t.id}:${t.lastConclusionAt}`,
          hostId: h.hostId,
          agentId: String(t.id),
          title: String(t.title || t.id),
          hostName,
          conclusionAt,
        });
      }
    }
  }
  const activeSessionId = typeof window !== 'undefined' ? String((window as any).__dshActiveSessionId || '') : '';
  const relays = Array.isArray(state?.relays) ? state.relays : [];
  const activeRelays = relays.filter((r: any) => r && r.status !== 'SETTLED' && r.status !== 'CANCELLED');
  const yellowRelayCount = activeRelays.filter((r: any) => r.trafficLight === 'yellow').length;
  return {
    activeHostId: String(state?.activeHostId || hosts[0]?.hostId || ''),
    activeSessionId,
    approvals,
    activeApprovalKeys,
    runningSessionKeys,
    readSessionTimestamps,
    runningCount,
    activeRelayCount: activeRelays.length,
    yellowRelayCount,
    completedKeys,
  };
}

export function computeWalkStatusPresentation({
  config,
  walkPhase,
  micLevel,
  nativeShell,
  wakeLocked,
  lastUserText,
  lastReplyText,
}: {
  config: VoiceConfigState;
  walkPhase: WalkPhase;
  micLevel: number;
  nativeShell: boolean;
  wakeLocked: boolean;
  lastUserText: string;
  lastReplyText: string;
}) {
  const orbScale = walkPhase === 'listening'
    ? 1 + Math.min(0.16, micLevel * 0.22)
    : walkPhase === 'standby'
      ? 1 + Math.min(0.08, micLevel * 0.14)
      : 1;
  const briefingLabel =
    config.prefs.proactiveBriefing === 'approvals'
      ? '仅审批播报'
      : config.prefs.proactiveBriefing === 'all'
        ? '审批与完成播报'
        : '手动播报';
  const detailMode = (config.prefs.briefingDetail || 'detailed') as 'detailed' | 'verbatim' | 'concise';
  const detailLabel =
    detailMode === 'verbatim'
      ? '原文精读'
      : detailMode === 'concise'
        ? '极简一句'
        : '详细要点';
  const prefsSummaryParts: string[] = [briefingLabel, detailLabel];
  if (config.prefs.autoListenAfterBriefing) prefsSummaryParts.push('自动开麦');
  if (config.prefs.duckMusicMode) prefsSummaryParts.push('听歌混音');
  const prefsSummaryText = prefsSummaryParts.slice(0, 3).join(' · ');

  const miniBarTitle =
    walkPhase === 'speaking'
      ? '边走边听 · 正在播报'
      : walkPhase === 'listening'
        ? '边走边听 · 正在聆听…'
        : walkPhase === 'standby'
          ? '边走边听 · 零流量值守'
          : walkPhase === 'thinking' || walkPhase === 'transcribing'
            ? '边走边听 · 处理中…'
            : '边走边听 · 待命';
  const miniBarPreview =
    walkPhase === 'listening'
      ? (lastUserText || '说完自动发送 · 点右侧方块停止')
      : walkPhase === 'standby'
        ? '开口自动唤醒 · 说「退下」关闭麦克风'
        : (lastReplyText || '轻点展开语音台');

  const statusMetaParts: string[] = [];
  if (walkPhase === 'idle') {
    statusMetaParts.push('就绪');
    if (nativeShell) statusMetaParts.push('后台常驻');
    if (wakeLocked) statusMetaParts.push('常亮');
  } else if (walkPhase === 'standby') {
    statusMetaParts.push('零流量值守 · 开口自动唤醒');
  } else if (walkPhase === 'listening') {
    statusMetaParts.push('正在聆听…');
  } else if (walkPhase === 'transcribing') {
    statusMetaParts.push('正在转写…');
  } else if (walkPhase === 'thinking') {
    statusMetaParts.push('思考中…');
  } else if (walkPhase === 'speaking') {
    statusMetaParts.push('正在播报 · 点字幕静音');
  }
  const statusSubline = statusMetaParts.join(' · ');
  const isLongReply = (lastReplyText || '').length > 96;
  const currentSpeed = Math.round((Number(config.prefs.speechRate) || 1.0) * 100) / 100;

  return {
    orbScale,
    detailMode,
    prefsSummaryText,
    miniBarTitle,
    miniBarPreview,
    statusSubline,
    isLongReply,
    currentSpeed,
  };
}
