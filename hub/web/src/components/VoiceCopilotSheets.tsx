import { h, Fragment } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';
import {
  WalkBargeInMonitor,
  WalkWavRecorder,
  WalkSpeechPlayer,
  WalkWakeLockManager,
  bindWalkMediaSession,
  canNativeAutoListenNow,
  claimNativeBackgroundWakeForCloudTts,
  claimNativeBriefingKey,
  delegateNativeBackgroundBriefing,
  drainNativeSpokenBriefings,
  hasNativeZeroWebViewBackgroundBriefing,
  isNativeIosShell,
  notifyNativeBackgroundWakeDone,
  playEarcon,
  postNativeVoiceDiag,
  setWalkAudioSessionMode,
  setWalkBackgroundKeepAlive,
} from '../voice/walkAudio';
import { evaluateBargeInUtterance } from '../voice/bargeInGate.js';
import { VoiceBriefingCoordinator, parseTriageDecision } from '../voice/briefingCoordinator.js';
import {
  WalkStreamDictationSession,
  WalkVoiceStreamClient,
  closePrewarmedVoiceStreamSocket,
  prewarmVoiceStreamSocket,
  releaseWarmDictationMic,
} from '../voice/streamAudio';
import {
  VoiceProviderSheet,
  type VoiceConfigState,
  type VoicePrefs,
} from './VoiceProviderSheet';
import {
  diagnoseVoiceCombination,
  isModelIdStreamingStt,
  resolveClientStreamCapability,
  resolveFeatureStageConfig,
} from '../voice/provider-routing.js';

interface PinChallenge {
  id: string;
  pin: string;
  hostId: string;
  code: string;
  agentId: string;
  summary: string;
  reason: string;
  expiresAt: number;
}

interface DraftCard {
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

interface BroadcastQueueItem {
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

const DEFAULT_CONFIG: VoiceConfigState = {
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

function getVoiceAuthToken(): string {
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

function getActiveVoiceLang(): 'zh' | 'en' {
  return getLangPref() === 'en' ? 'en' : 'zh';
}

function buildWalkNativeExtraOpts(cfg: VoiceConfigState | null | undefined) {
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

function apiCall(path: string, options: RequestInit = {}) {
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

function toast(msg: string) {
  try {
    (window as any).showToast?.(msg);
  } catch {}
}

function summarizeHubState(state: any) {
  const hosts = Array.isArray(state?.hosts) ? state.hosts : [];
  const approvals: Array<{ hostId: string; hostName: string; agentId: string; code: string; title: string; risk: string }> = [];
  const activeApprovalKeys = new Set<string>();
  const runningSessionKeys = new Set<string>();
  const readSessionTimestamps: Record<string, number> = {};
  let runningCount = 0;
  const completedKeys: Array<{ key: string; hostId: string; agentId: string; title: string; hostName: string; conclusionAt: number }> = [];

  // Gather local & cross-device read timestamps so manually opened sessions self-clean immediately
  try {
    const rawSeen = localStorage.getItem('dsh_seen_v4');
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
  return {
    activeHostId: String(state?.activeHostId || hosts[0]?.hostId || ''),
    activeSessionId: String((window as any).__dshActiveSessionId || ''),
    approvals,
    activeApprovalKeys,
    runningSessionKeys,
    readSessionTimestamps,
    runningCount,
    completedKeys,
  };
}

export function VoiceCopilotSheets() {
  const [walkOpen, setWalkOpenState] = useState(false); // Mode active (engine + background audio + briefings)
  const [walkExpanded, setWalkExpanded] = useState(false); // Full-screen canvas vs minimized Apple Music-style Mini Bar
  const [aiTabActive, setAiTabActive] = useState(false); // Docked inside bottom center AI Tab
  const [chatScreenOpen, setChatScreenOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [labInitialView, setLabInitialView] = useState<'models' | 'walk' | 'chat' | 'add' | 'bench'>('walk');
  const [labEditCredId, setLabEditCredId] = useState('');
  const [config, setConfig] = useState<VoiceConfigState>(DEFAULT_CONFIG);
  const [loadingCfg, setLoadingCfg] = useState(false);
  const [soundChecking, setSoundChecking] = useState(false);
  const [soundCheckMsg, setSoundCheckMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Walk mode live state
  const [walkPhase, setWalkPhaseState] = useState<'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [wakeLocked, setWakeLocked] = useState(false);
  const [lastUserText, setLastUserText] = useState('');
  const [livePartialText, setLivePartialText] = useState('');
  const [streamActiveLabel, setStreamActiveLabel] = useState('');
  const [streamConnecting, setStreamConnecting] = useState(false);
  const [lastReplyText, setLastReplyText] = useState(() =>
    getLangPref() === 'en'
      ? "I'm listening. Speak naturally to approve tasks, check progress, or create a new task on any computer."
      : '我在听，直接说话就行：可核对新建任务、审批放行、查进度或操控任意电脑会话。',
  );
  const [lastActionBadge, setLastActionBadge] = useState('');
  const [lastLatencyBadge, setLastLatencyBadge] = useState('');
  const [walkReceipts, setWalkReceipts] = useState<Array<{ id: string; time: string; heard: string; badge: string; ok: boolean }>>([]);
  const [activeDraft, setActiveDraftState] = useState<DraftCard | null>(null);
  const [draftSubmitting, setDraftSubmitting] = useState(false);
  const [queueItems, setQueueItems] = useState<BroadcastQueueItem[]>([]);
  const [queueCursor, setQueueCursor] = useState(-1);
  const [queuePaused, setQueuePaused] = useState(false);
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [triageState, setTriageState] = useState<{
    approvals: number;
    completed: number;
    total: number;
    hasInterrupted: boolean;
    prompt: string;
    paused: boolean;
  } | null>(null);
  const [activePin, setActivePinState] = useState<PinChallenge | null>(null);
  const [pinSecLeft, setPinSecLeft] = useState(0);
  const [walkTextInputOpen, setWalkTextInputOpen] = useState(false);
  const [walkTextDraft, setWalkTextDraft] = useState('');
  const [walkPrefsOpen, setWalkPrefsOpen] = useState(false);
  const [hubSummary, setHubSummary] = useState(() => summarizeHubState((window as any).__dshLastHubState));

  // Bench / Dry-Run Lab state
  const [benchDryRun, setBenchDryRun] = useState(true);
  const [benchText, setBenchText] = useState(() =>
    getLangPref() === 'en'
      ? 'What pending approvals and running tasks do I have?'
      : '现在有哪些待审批和运行中的任务？',
  );
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchRecording, setBenchRecording] = useState(false);
  const [benchReport, setBenchReport] = useState<any>(null);
  const [, setLangTick] = useState(() => getLangPref());

  useEffect(() => {
    const onLang = (ev: any) => {
      const next = String(ev?.detail || getLangPref());
      setLangTick(next);
      streamClientRef.current?.sendContext({ lang: next === 'en' ? 'en' : 'zh' });
      setLastReplyText(prev => {
        if (next === 'en' && prev === '我在听，直接说话就行：可核对新建任务、审批放行、查进度或操控任意电脑会话。') {
          return "I'm listening. Speak naturally to approve tasks, check progress, or create a new task on any computer.";
        }
        if (next === 'zh' && prev === "I'm listening. Speak naturally to approve tasks, check progress, or create a new task on any computer.") {
          return '我在听，直接说话就行：可核对新建任务、审批放行、查进度或操控任意电脑会话。';
        }
        return prev;
      });
      setBenchText(prev => {
        if (next === 'en' && prev === '现在有哪些待审批和运行中的任务？') {
          return 'What pending approvals and running tasks do I have?';
        }
        if (next === 'zh' && prev === 'What pending approvals and running tasks do I have?') {
          return '现在有哪些待审批和运行中的任务？';
        }
        return prev;
      });
    };
    window.addEventListener('dsh:lang-change', onLang);
    return () => window.removeEventListener('dsh:lang-change', onLang);
  }, []);

  // Re-apply English DOM translation after every Preact commit while Walk Mode (full or mini bar) is visible
  useEffect(() => {
    if (!walkOpen) return;
    const overlayEl = document.getElementById('walkModeOverlay');
    if (overlayEl) applyLangToDom(overlayEl, getLangPref());
    const miniEl = document.getElementById('walkMiniBar');
    if (miniEl) applyLangToDom(miniEl, getLangPref());
  });

  // Track whether mobile fullscreen chat view is open so the minimized Mini Bar moves cleanly below chat navbar
  useEffect(() => {
    const syncChatOpen = () => {
      const chatEl = document.getElementById('chatFullscreen');
      setChatScreenOpen(Boolean(chatEl && chatEl.classList.contains('open')));
    };
    syncChatOpen();
    const chatEl = document.getElementById('chatFullscreen');
    if (!chatEl || typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(syncChatOpen);
    mo.observe(chatEl, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  // Broadcast Walk Mode live state so TopBar headphone icon reflects active / speaking / listening status
  useEffect(() => {
    document.body.classList.toggle('walk-minibar-active', Boolean(walkOpen && !walkExpanded));
    window.dispatchEvent(
      new CustomEvent('dsh:walk-state', {
        detail: { active: walkOpen, expanded: walkExpanded, phase: walkPhase },
      }),
    );
    return () => {
      document.body.classList.remove('walk-minibar-active');
    };
  }, [walkOpen, walkExpanded, walkPhase]);

  const recorderRef = useRef<WalkWavRecorder | null>(null);
  const streamClientRef = useRef<WalkVoiceStreamClient | null>(null);
  const assistantStreamBufRef = useRef('');
  const bargeInMonitorRef = useRef<WalkBargeInMonitor | null>(null);
  const playerRef = useRef<WalkSpeechPlayer | null>(null);
  const wakeRef = useRef<WalkWakeLockManager | null>(null);
  const nativeRecRef = useRef<any>(null);
  const activeSpeakingTextRef = useRef('');
  const bargeInTriggeredRef = useRef(false);
  const bargeInVerifyingRef = useRef(false);
  const voiceSessionIdRef = useRef(`walk_${Math.random().toString(36).slice(2, 10)}`);
  const seenApprovalsRef = useRef<Set<string>>(new Set());
  const seenCompletedRef = useRef<Set<string>>(new Set());
  const recentPushAgentsRef = useRef<Map<string, number>>(new Map());
  const focusedApprovalRef = useRef<{ hostId: string; code: string; slot?: number; announcedAt?: number } | null>(null);
  const focusedSessionRef = useRef<{ hostId: string; agentId: string; title?: string; announcedAt: number } | null>(null);
  const coordinatorRef = useRef<VoiceBriefingCoordinator | null>(null);
  if (!coordinatorRef.current) coordinatorRef.current = new VoiceBriefingCoordinator();
  const coordinatorTickTimerRef = useRef<any>(null);
  const activeBriefingItemRef = useRef<any>(null);
  const queueItemsRef = useRef<BroadcastQueueItem[]>([]);
  const queueCursorRef = useRef(-1);
  const queuePausedRef = useRef(false);
  const activeQueueItemIdRef = useRef('');
  const drainingBriefingRef = useRef(false);
  const activeDraftRef = useRef<DraftCard | null>(null);
  const activePinRef = useRef<PinChallenge | null>(null);
  const walkOpenRef = useRef(false);
  const walkPhaseRef = useRef(walkPhase);
  const aiTabActiveRef = useRef(false);
  const walkTextInputOpenRef = useRef(false);
  const userPausedHandsFreeRef = useRef(false);
  const lastKeepAliveSigRef = useRef('');
  const keepAliveEpochRef = useRef(0);
  const keepAlivePromiseRef = useRef<Promise<any> | null>(null);
  const configRef = useRef(config);
  const configLoadedRef = useRef(false);

  // Synchronous ref + state updaters so async post-TTS transitions (e.g. speakWalkReply -> startWalkListening)
  // NEVER observe a stale 'speaking' phase, stale walkOpen flag, or stale draft/PIN lock!
  const setWalkOpen = (next: boolean) => {
    walkOpenRef.current = next;
    setWalkOpenState(next);
  };
  const setWalkPhase = (next: 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking') => {
    walkPhaseRef.current = next;
    setWalkPhaseState(next);
  };
  const setActiveDraft = (next: DraftCard | null) => {
    activeDraftRef.current = next;
    setActiveDraftState(next);
  };
  const setActivePin = (next: PinChallenge | null) => {
    activePinRef.current = next;
    setActivePinState(next);
  };

  useEffect(() => { walkOpenRef.current = walkOpen; }, [walkOpen]);
  useEffect(() => { walkPhaseRef.current = walkPhase; }, [walkPhase]);
  useEffect(() => { aiTabActiveRef.current = aiTabActive; }, [aiTabActive]);
  useEffect(() => { walkTextInputOpenRef.current = walkTextInputOpen; }, [walkTextInputOpen]);
  useEffect(() => { configRef.current = config; }, [config]);

  if (!recorderRef.current) recorderRef.current = new WalkWavRecorder();
  if (!streamClientRef.current) streamClientRef.current = new WalkVoiceStreamClient();
  if (!bargeInMonitorRef.current) bargeInMonitorRef.current = new WalkBargeInMonitor();
  if (!playerRef.current) playerRef.current = new WalkSpeechPlayer();
  if (!wakeRef.current) wakeRef.current = new WalkWakeLockManager();

  const refreshConfig = async (silent = false) => {
    if (!silent) setLoadingCfg(true);
    try {
      const res = await apiCall(`/api/voice/config?sessionId=${encodeURIComponent(voiceSessionIdRef.current)}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        const next: VoiceConfigState = {
          storageMode: data.storageMode || 'memory',
          catalog: Array.isArray(data.catalog) ? data.catalog : [],
          credentials: Array.isArray(data.credentials) ? data.credentials : [],
          profiles: Array.isArray(data.profiles) && data.profiles.length ? data.profiles : DEFAULT_CONFIG.profiles,
          prefs: { ...DEFAULT_CONFIG.prefs, ...(data.prefs || {}) },
          activeProfile: data.activeProfile || DEFAULT_CONFIG.activeProfile,
          streamCapability: data.streamCapability || undefined,
          activePin: data.activePin || null,
        };
        configLoadedRef.current = true;
        configRef.current = next;
        setConfig(next);
        if (data.activePin) setActivePin(data.activePin);
        if (data.activeDraft !== undefined) setActiveDraft(data.activeDraft || null);
        playerRef.current?.setPlaybackRate(next.prefs.speechRate || 1.0);
        (window as any).__dshVoiceConfig = next;
        window.dispatchEvent(new CustomEvent('dsh:voice-config', { detail: next }));
      }
    } catch {
      // keep fallback native config when offline / unauthenticated
    } finally {
      if (!silent) setLoadingCfg(false);
    }
  };

  // Single serialized monotonic gate for Swift `setWalkBackgroundKeepAlive`:
  // prevents an in-flight `beforeMicStart` `false` call from clobbering a newer `app_background` `true` call,
  // and guarantees Swift proactive background briefings stay armed whenever streaming ends or app backgrounds!
  const syncNativeWalkKeepAlive = (
    active: boolean,
    reason: string,
    { force = false }: { force?: boolean } = {},
  ): Promise<boolean> => {
    if (!isNativeIosShell()) return Promise.resolve(false);
    const epoch = ++keepAliveEpochRef.current;

    if (!active) {
      if (!force && walkOpenRef.current && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return Promise.resolve(false);
      }
      if (!force && !lastKeepAliveSigRef.current) {
        return Promise.resolve(false);
      }
      const prev = keepAlivePromiseRef.current;
      const p = (async () => {
        if (prev) await prev.catch(() => {});
        if (keepAliveEpochRef.current !== epoch) return false;
        if (!force && walkOpenRef.current && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return false;
        }
        lastKeepAliveSigRef.current = '';
        await setWalkBackgroundKeepAlive(false, false, false, 'manual').catch(() => {});
        return true;
      })();
      keepAlivePromiseRef.current = p;
      return p;
    }

    if (!walkOpenRef.current) return Promise.resolve(false);
    if (
      !force
      && (
        streamClientRef.current?.isActive()
        || walkPhaseRef.current === 'listening'
        || walkPhaseRef.current === 'speaking'
      )
    ) {
      return Promise.resolve(false);
    }

    const cfg = configRef.current;
    const duckMusic = cfg?.prefs?.duckMusicMode !== false;
    const keepMicWarm = Boolean(cfg?.prefs?.autoListenAfterBriefing);
    const proactiveBriefing = cfg?.prefs?.proactiveBriefing || 'approvals';
    const walkUsesCloudTts = (cfg?.activeProfile?.tts?.provider || 'native') !== 'native';
    const extraOpts = buildWalkNativeExtraOpts(cfg);
    const sig = JSON.stringify([true, duckMusic, keepMicWarm, proactiveBriefing, walkUsesCloudTts, extraOpts]);
    if (!force && sig === lastKeepAliveSigRef.current) {
      return Promise.resolve(true);
    }
    lastKeepAliveSigRef.current = sig;
    if (reason === 'app_background' || reason.startsWith('stop_') || reason.startsWith('stream_')) {
      postNativeVoiceDiag('bg_keepalive_armed', `reason=${reason} mode=${proactiveBriefing} warm=${keepMicWarm ? 1 : 0}`);
    }
    const p = setWalkBackgroundKeepAlive(
      true,
      duckMusic,
      keepMicWarm,
      proactiveBriefing,
      walkUsesCloudTts,
      extraOpts,
    ).catch(() => false);
    keepAlivePromiseRef.current = p;
    return p;
  };

  // Sync with bottom center AI tab (`switchTab('ai')`)
  // Doubao-style hands-free UX: tapping the center AI icon unlocks audio, waits for config + native
  // keepalive session setup to settle (so iOS setBackgroundKeepAlive NEVER collides with live recording!),
  // and immediately begins listening when `autoVad` is enabled.
  useEffect(() => {
    const onTabChange = (ev: any) => {
      const nextTab = String(ev?.detail?.tab || '');
      if (nextTab === 'ai') {
        aiTabActiveRef.current = true;
        userPausedHandsFreeRef.current = false;
        releaseWarmDictationMic();
        playerRef.current?.unlockAudio();
        setAiTabActive(true);
        setWalkOpen(true);
        setWalkExpanded(true);
        void (async () => {
          const alreadyHydrated = Boolean(configRef.current?.credentials?.length);
          const preStreamCap = alreadyHydrated ? resolveClientStreamCapability(configRef.current) : { supported: false };
          if (preStreamCap.supported && configRef.current?.prefs?.autoVad) {
            // Fast path for live streaming: kick off WebSocket + mic immediately in parallel
            // without stalling on HTTP config refresh or Swift AVAudioEngine warm-up!
            void refreshConfig(true);
            if (
              aiTabActiveRef.current
              && walkOpenRef.current
              && walkPhaseRef.current === 'idle'
              && !userPausedHandsFreeRef.current
              && !walkTextInputOpenRef.current
            ) {
              void startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
            }
            return;
          }
          await refreshConfig(true);
          const postStreamCap = resolveClientStreamCapability(configRef.current);
          if (!postStreamCap.supported) {
            // Let React commit `[walkOpen]` keepalive effect, then await its native bridge promise
            await new Promise(resolve => setTimeout(resolve, 120));
            if (keepAlivePromiseRef.current) {
              await keepAlivePromiseRef.current.catch(() => {});
            }
            await new Promise(resolve => setTimeout(resolve, 60));
          }
          if (
            aiTabActiveRef.current
            && walkOpenRef.current
            && walkPhaseRef.current === 'idle'
            && configRef.current?.prefs?.autoVad
            && !userPausedHandsFreeRef.current
            && !walkTextInputOpenRef.current
          ) {
            void startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
          }
        })();
      } else {
        aiTabActiveRef.current = false;
        setAiTabActive(false);
        setWalkExpanded(false);
        if (walkPhaseRef.current === 'listening' || streamClientRef.current?.isActive()) {
          stopAllListening('tab_leave');
        }
      }
    };
    window.addEventListener('dsh:tab-change', onTabChange);
    return () => window.removeEventListener('dsh:tab-change', onTabChange);
  }, []);

  // Expose global openers & chat BYOK helpers on window
  useEffect(() => {
    (window as any).openWalkMode = (opts?: { minimized?: boolean }) => {
      setWalkOpen(true);
      if (opts?.minimized) {
        setWalkExpanded(false);
      } else if (typeof (window as any).switchTab === 'function') {
        (window as any).switchTab('ai');
      } else {
        setWalkExpanded(true);
      }
      void refreshConfig(true);
    };
    (window as any).minimizeWalkMode = () => {
      setWalkPrefsOpen(false);
      setWalkExpanded(false);
      if (aiTabActive && typeof (window as any).switchTab === 'function') {
        (window as any).switchTab('chats');
      }
    };
    (window as any).closeWalkMode = () => {
      setWalkPrefsOpen(false);
      setWalkExpanded(false);
      setWalkOpen(false);
    };
    (window as any).openVoiceLab = (tab?: 'models' | 'walk' | 'chat' | 'simple' | 'profiles' | 'keys' | 'bench' | 'add' | 'list') => {
      setSoundCheckMsg(null);
      setLabEditCredId('');
      const nextView =
        tab === 'models' || tab === 'keys'
          ? 'models'
          : tab === 'chat'
            ? 'chat'
            : tab === 'bench'
              ? 'bench'
              : tab === 'add'
                ? 'add'
                : 'walk';
      setLabInitialView(nextView);
      setLabOpen(true);
      void refreshConfig(false);
    };
    (window as any).closeVoiceLab = () => {
      setLabOpen(false);
    };
    (window as any).__dshRefreshVoiceConfig = () => refreshConfig(true);
    const applyNativeSpokenBriefings = (items: any[], { triggerAutoListen = false } = {}) => {
      if (!Array.isArray(items) || items.length === 0) return true;
      let latestFreshSpokenKind = '';
      let latestFreshSpokenAt = 0;
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const kind = String(item.kind || '');
        const hostId = String(item.hostId || '');
        const code = String(item.code || '').trim().toUpperCase();
        const agentId = String(item.agentId || '');
        const spokenReply = String(item.spokenReply || '').trim();
        const spokenAt = Number(item.spokenAt) || Date.now();
        if (kind === 'approval' && hostId && code) {
          const k = `${hostId}:${code}`;
          seenApprovalsRef.current.add(k);
          coordinatorRef.current?.reconcile({ handledApprovalKeys: new Set([k]) });
        } else if (hostId && agentId) {
          recentPushAgentsRef.current.set(`${hostId}:${agentId}`, spokenAt);
          coordinatorRef.current?.reconcile({ readSessionIds: new Set([`${hostId}:${agentId}`]) });
        }
        if (item.focusedApproval && typeof item.focusedApproval === 'object') {
          focusedApprovalRef.current = item.focusedApproval;
        }
        if (item.focusedSession?.hostId && item.focusedSession?.agentId) {
          focusedSessionRef.current = {
            hostId: String(item.focusedSession.hostId),
            agentId: String(item.focusedSession.agentId),
            title: String(item.focusedSession.title || ''),
            announcedAt: spokenAt,
          };
        } else if (kind === 'completed' && hostId && agentId) {
          focusedSessionRef.current = {
            hostId,
            agentId,
            announcedAt: spokenAt,
          };
        }
        if (spokenReply) {
          setLastReplyText(spokenReply);
          setLastActionBadge(
            kind === 'approval'
              ? `🔔 ${item.approval?.slot ? `${item.approval.slot}号` : '后台已播'}待审批 ${code}`
              : `✅ 后台已播报${item.summarizedByBrain ? ' · AI 摘要' : ''}`,
          );
        }
        if (spokenAt > latestFreshSpokenAt && (kind === 'approval' || kind === 'completed')) {
          latestFreshSpokenAt = spokenAt;
          latestFreshSpokenKind = kind;
        }
      }
      // If Native Swift zero-WebView briefing JUST finished speaking (e.g. locked-screen AirPods)
      // and user has `autoListenAfterBriefing` enabled, open the mic immediately for hands-free reply!
      const isFresh = latestFreshSpokenAt > 0 && Math.abs(Date.now() - latestFreshSpokenAt) < 4500;
      if (
        triggerAutoListen
        && isFresh
        && latestFreshSpokenKind
        && walkOpenRef.current
        && walkPhaseRef.current === 'idle'
        && configRef.current?.prefs?.autoListenAfterBriefing
      ) {
        void startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
      }
      return true;
    };
    (window as any).__dshOnNativeBackgroundBriefingsSynced = (items: any[]) =>
      applyNativeSpokenBriefings(items, { triggerAutoListen: true });
    const onVisSyncNative = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        // User swiped to another app / Lock Screen:
        // 1) If live streaming is open, release WebKit getUserMedia so Bluetooth stays Hi-Fi A2DP stereo.
        // 2) UNCONDITIONALLY arm native Swift background keep-alive whenever Walk Mode is open — even if
        //    streaming had already entered standby or paused on tab_leave — so APNs background voice briefings
        //    ALWAYS fire instead of silently falling through to banner-only!
        if (walkOpenRef.current) {
          if (streamClientRef.current?.isActive()) {
            postNativeVoiceDiag('stream_bg_auto_standby', `phase=${walkPhaseRef.current}`);
            stopAllListening('app_background', { skipRearmKeepAlive: true });
            setLastActionBadge('⏸️ 切后台已自动静音待命');
          }
          if (configRef.current?.prefs?.duckMusicMode !== false) {
            setWalkAudioSessionMode('ambient');
          }
          void syncNativeWalkKeepAlive(true, 'app_background', { force: true });
        }
        return;
      }
      if (document.visibilityState === 'visible') {
        void drainNativeSpokenBriefings().then(items => {
          if (items.length > 0) applyNativeSpokenBriefings(items, { triggerAutoListen: false });
        });
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisSyncNative);
    }
    (window as any).__dshOnBackgroundPushWake = (payload?: any) => {
      if (!walkOpenRef.current) {
        notifyNativeBackgroundWakeDone();
        return false;
      }
      // Immediately disarm native Siri fallback whenever cloud TTS is configured (or config hasn't
      // finished hydrating yet), so Doubao / cloud voice ALWAYS wins instead of Apple machine voice!
      const ttsProv = configRef.current?.activeProfile?.tts?.provider || 'native';
      if (!configLoadedRef.current || ttsProv !== 'native') {
        claimNativeBackgroundWakeForCloudTts();
      }

      const mode = configRef.current?.prefs?.proactiveBriefing || 'approvals';
      const evType = String(payload?.type || '').trim();
      const hostId = String(payload?.hostId || '').trim();
      const agentId = String(payload?.agentId || '').trim();
      const code = String(payload?.code || '').trim().toUpperCase();

      // Fast-path: enqueue directly from APNs payload without waiting ~1.5s for full 390KB /api/state!
      let directEnqueued = false;
      if (mode !== 'manual' && hostId) {
        const snap = summarizeHubState((window as any).__dshLastHubState);
        const matchedHost = (Array.isArray((window as any).__dshLastHubState?.hosts)
          ? (window as any).__dshLastHubState.hosts.find((h: any) => h?.hostId === hostId)
          : null);
        const hostName = String(matchedHost?.hostName || hostId);
        if (evType === 'approval' && code) {
          const k = `${hostId}:${code}`;
          if (!seenApprovalsRef.current.has(k)) {
            seenApprovalsRef.current.add(k);
            coordinatorRef.current?.enqueue(
              {
                kind: 'approval',
                key: k,
                hostId,
                hostName,
                code,
                agentId,
                title: code,
              },
              { isUserBusy: isUserBusyForBriefing() },
            );
            directEnqueued = true;
          }
        } else if ((evType === 'completed' || evType === 'failed') && mode === 'all' && agentId) {
          const agentKey = `${hostId}:${agentId}`;
          const prevPushAt = recentPushAgentsRef.current.get(agentKey) || 0;
          if (Date.now() - prevPushAt > 12_000) {
            recentPushAgentsRef.current.set(agentKey, Date.now());
            const matchedTask = snap.completedKeys.find(c => c.hostId === hostId && c.agentId === agentId);
            coordinatorRef.current?.enqueue(
              {
                kind: 'completed',
                key: `push:${agentKey}:${Date.now()}`,
                hostId,
                hostName,
                agentId,
                title: matchedTask?.title || '',
                conclusionAt: matchedTask?.conclusionAt || Date.now(),
              },
              { isUserBusy: isUserBusyForBriefing() },
            );
            directEnqueued = true;
          }
        }
      }

      if (directEnqueued) {
        syncCoordinatorUi();
        scheduleCoordinatorTick(60);
      }

      const fetchFn = (window as any).fetchState;
      if (typeof fetchFn === 'function') {
        void Promise.resolve(fetchFn({ silent: true, forceFresh: true }))
          .catch(() => null)
          .finally(() => {
            setTimeout(() => {
              const snapCoord = coordinatorRef.current?.getSnapshot();
              if (
                !drainingBriefingRef.current
                && (!snapCoord || snapCoord.totalCount === 0)
                && walkPhaseRef.current === 'idle'
              ) {
                notifyNativeBackgroundWakeDone();
              }
            }, 1400);
          });
        return true;
      }
      if (!directEnqueued) {
        notifyNativeBackgroundWakeDone();
      }
      return directEnqueued;
    };
    (window as any).__dshWalkStartReplyForPush = (payload?: any) => {
      if (!walkOpenRef.current) return false;
      const hostId = String(payload?.hostId || '').trim();
      const agentId = String(payload?.agentId || '').trim();
      const code = String(payload?.code || '').trim().toUpperCase();
      if (hostId && agentId) {
        focusedSessionRef.current = { hostId, agentId, announcedAt: Date.now() };
      }
      if (hostId && code) {
        focusedApprovalRef.current = { hostId, code, announcedAt: Date.now() };
      }
      if (walkPhaseRef.current === 'speaking') {
        playerRef.current?.stop();
        setWalkPhase('idle');
      }
      setTimeout(() => {
        if (walkOpenRef.current && walkPhaseRef.current === 'idle') {
          void startWalkListening({ isAutoFollowUp: false });
        }
      }, 260);
      return true;
    };

    // Independent Chat Read-Aloud TTS helpers: ALWAYS check `chatTtsTarget` (independent of Walk Mode!)
    const resolveChatTtsStageOverride = () => {
      const cfg = configRef.current;
      const ttsTarget = String(cfg?.prefs?.chatTtsTarget || (cfg?.prefs?.useByokForChatTts ? 'follow_walk' : 'native'));
      return resolveFeatureStageConfig(ttsTarget, 'tts', cfg?.activeProfile, cfg?.credentials || []);
    };
    (window as any).__dshVoiceByokCanSpeak = () => Boolean(resolveChatTtsStageOverride());
    (window as any).__dshVoiceByokSpeak = async (text: string, onDone?: () => void) => {
      if (!configLoadedRef.current) {
        await refreshConfig(true);
      }
      const cfg = configRef.current;
      const stageOverride = resolveChatTtsStageOverride();
      if (!stageOverride) {
        return false;
      }
      const chunks = String(text || '')
        .split(/(?<=[。！？.!?\n])\s*/)
        .map(s => s.trim())
        .filter(s => Boolean(s) && /[\p{L}\p{N}]/u.test(s))
        .reduce<string[]>((acc, s) => {
          const lim = acc.length === 0 ? 48 : 160;
          if (!acc.length || acc[acc.length - 1].length + s.length > lim) acc.push(s);
          else acc[acc.length - 1] += s;
          return acc;
        }, []);
      if (!chunks.length) return false;
      await playerRef.current!.speakChunksProgressive(chunks, {
        useCloudTts: true,
        allowNativeFallback: false,
        speechRate: cfg.prefs.speechRate || 1.0,
        fetchTts: async (chunk, signal) => {
          const r = await apiCall('/api/voice/tts', {
            method: 'POST',
            signal,
            body: JSON.stringify({
              text: chunk,
              profileId: cfg.activeProfile.id,
              stageOverride,
            }),
          });
          return r.json().catch(() => ({ ok: false }));
        },
        onCloudTtsError: () => {
          toast('⚠️ 云端语音合成偶发波动，已自动跳过该句（未混入机器音）');
        },
        onStateChange: playing => {
          if (!playing) onDone?.();
        },
      });
      return true;
    };
    (window as any).__dshVoiceByokStopSpeak = () => {
      playerRef.current?.stop();
    };

    // Independent Chat Voice Dictation & Hold-to-Talk helper: routes via `chatSttTarget` ('native' | 'follow_walk' | 'cred:<id>')
    const resolveChatSttStageOverride = () => {
      const cfg = configRef.current;
      const sttTarget = String(cfg?.prefs?.chatSttTarget || (cfg?.prefs?.useByokForChatStt ? 'follow_walk' : 'native'));
      return resolveFeatureStageConfig(sttTarget, 'stt', cfg?.activeProfile, cfg?.credentials || []);
    };
    const postCloudSttWithRetry = async (wavBase64: string, stageOverride: any) => {
      const cfg = configRef.current;
      let lastRes: any = { ok: false, error: '网络异常' };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) {
          await new Promise(resolve => setTimeout(resolve, 350));
        }
        try {
          const r = await apiCall('/api/voice/stt', {
            method: 'POST',
            body: JSON.stringify({
              audioBase64: wavBase64,
              mimeType: 'audio/wav',
              profileId: cfg.activeProfile.id,
              lang: getActiveVoiceLang(),
              ...(stageOverride ? { stageOverride } : {}),
            }),
          });
          const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
          if (r.ok && data?.ok) return data;
          lastRes = data || { ok: false, error: `HTTP ${r.status}` };
          if (r.status >= 500 || r.status === 429) continue;
          return lastRes;
        } catch (err: any) {
          lastRes = { ok: false, error: err?.message || '网络异常' };
        }
      }
      return lastRes;
    };

    const isChatSttStreamingModel = (stageOverride: any) => {
      if (!stageOverride || !stageOverride.provider) return false;
      const cfg = configRef.current;
      const cred = (cfg?.credentials || []).find((c: any) => c.id === stageOverride.credId)
        || (cfg?.credentials || []).find((c: any) => c.provider === stageOverride.provider);
      const modelId = String(stageOverride.model || stageOverride.resourceId || cred?.resourceId || cred?.defaultModel || '').trim();
      return isModelIdStreamingStt(stageOverride.provider, modelId, cred?.baseUrl || '');
    };

    (window as any).__dshVoiceByokStt = {
      canUse: () => Boolean(resolveChatSttStageOverride()),
      isStreaming: () => {
        const st = resolveChatSttStageOverride();
        if (!st) return false;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
        return isChatSttStreamingModel(st);
      },
      prewarm: () => {
        const st = resolveChatSttStageOverride();
        if (!st || !isChatSttStreamingModel(st)) return;
        prewarmVoiceStreamSocket(getVoiceAuthToken());
      },
      releaseWarmMic: () => {
        releaseWarmDictationMic();
      },
      getProviderLabel: () => {
        const st = resolveChatSttStageOverride();
        if (!st) return '';
        if (st.provider === 'volcengine_asr' || st.provider === 'volcengine_voice') return '豆包';
        if (st.provider === 'dashscope') return '千问';
        if (st.provider === 'deepgram') return 'Deepgram';
        if (st.provider === 'gemini') return 'Gemini';
        return '云端';
      },
      createSession: ({
        onLevel,
        onMicReady,
        onPartial,
      }: {
        onLevel?: (lvl: number) => void;
        onMicReady?: (info: { micMs: number }) => void;
        onPartial?: (text: string) => void;
      } = {}) => {
        const stageOverride = resolveChatSttStageOverride();
        const useStreaming = Boolean(
          stageOverride
          && isChatSttStreamingModel(stageOverride)
          && (typeof document === 'undefined' || document.visibilityState !== 'hidden'),
        );

        if (useStreaming && stageOverride) {
          const cfg = configRef.current;
          const needsNativeKeepAliveRelease = isNativeIosShell()
            && Boolean(walkOpenRef.current || lastKeepAliveSigRef.current);
          const keepWarmMicAfterTurn = !walkOpenRef.current;
          const restoreAmbient = () => {
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
          };
          const restoreAmbientAndKeepAlive = (deferredAmbient = false) => {
            if (!deferredAmbient) {
              restoreAmbient();
            }
            if (walkOpenRef.current && walkPhaseRef.current === 'idle' && isNativeIosShell()) {
              void syncNativeWalkKeepAlive(true, 'chat_stt_done', { force: true });
            }
          };
          const streamSess = new WalkStreamDictationSession({
            authToken: getVoiceAuthToken(),
            profileId: cfg?.activeProfile?.id || '',
            lang: getActiveVoiceLang(),
            sttOverride: stageOverride,
            keepWarmMic: keepWarmMicAfterTurn,
            onWarmMicReleased: restoreAmbient,
            // Only tear down native Swift keep-alive when Walk Mode keep-alive is actually active;
            // calling `setWalkBackgroundKeepAlive(false)` unconditionally executes `AVAudioSession.setActive(false)`
            // right before `getUserMedia()`, forcing iOS to cold-boot the mic and swallow Sentence 1!
            beforeMicStart: needsNativeKeepAliveRelease
              ? async () => {
                  await syncNativeWalkKeepAlive(false, 'chat_stt_start');
                }
              : undefined,
            onLevel,
            onMicReady,
            onPartial,
            onDiag: (ev, detail) => postNativeVoiceDiag(ev, detail),
          });
          return {
            isStreaming: true,
            start: async () => {
              setWalkAudioSessionMode('play-and-record');
              await streamSess.start();
            },
            cancel: () => {
              streamSess.cancel();
              restoreAmbientAndKeepAlive(false);
            },
            stopAndTranscribe: async ({ tailGraceMs = 180 }: { tailGraceMs?: number } = {}) => {
              const res = await streamSess.stopAndTranscribe({ tailGraceMs });
              restoreAmbientAndKeepAlive(keepWarmMicAfterTurn);
              return res;
            },
          };
        }

        const rec = new WalkWavRecorder();
        let cancelled = false;
        let started = false;
        let stopped = false;
        return {
          isStreaming: false,
          start: async () => {
            if (!stageOverride) throw new Error('未配置云端语音听写');
            if (cancelled || stopped) return;
            const t0 = Date.now();
            setWalkAudioSessionMode('play-and-record');
            started = true;
            await rec.start({ autoVad: false, maxDurationMs: 60000, onLevel });
            if (!cancelled && !stopped) {
              try { onMicReady?.({ micMs: Math.max(0, Date.now() - t0) }); } catch {}
            }
          },
          cancel: () => {
            cancelled = true;
            stopped = true;
            try { rec.stop(); } catch {}
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
          },
          stopAndTranscribe: async ({ tailGraceMs = 150 }: { tailGraceMs?: number } = {}) => {
            if (cancelled || stopped || !started) {
              return { ok: true, text: '', silence: true, cancelled: true };
            }
            stopped = true;
            if (tailGraceMs > 0) {
              await new Promise(resolve => setTimeout(resolve, tailGraceMs));
            }
            if (cancelled) {
              try { rec.stop(); } catch {}
              return { ok: true, text: '', silence: true, cancelled: true };
            }
            const wav = await rec.stopAsync().catch(() => null);
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
            if (!wav || wav.byteLength < 1200) {
              return { ok: true, text: '', silence: true, tooShort: true };
            }
            return postCloudSttWithRetry(wav.wavBase64, stageOverride);
          },
        };
      },
    };

    let chatDictRecorder: WalkWavRecorder | null = null;
    let chatDictStreamSess: any = null;
    let chatDictBaseDraft = '';
    let chatDictBtnId = '';
    (window as any).__dshVoiceByokToggleDictation = (
      targetInputId: string,
      btnId: string,
      showToastFn: (m: string) => void,
      onComposerInputFn: () => void,
    ) => {
      const stageOverride = resolveChatSttStageOverride();
      if (!stageOverride) {
        return false;
      }
      const btn = document.getElementById(btnId);
      const input = document.getElementById(targetInputId) as HTMLTextAreaElement | HTMLInputElement | null;
      if (!input) return false;

      if (chatDictStreamSess) {
        const prevBtn = document.getElementById(chatDictBtnId || btnId);
        prevBtn?.classList.remove('recording');
        const activeSess = chatDictStreamSess;
        const baseVal = chatDictBaseDraft;
        chatDictStreamSess = null;
        chatDictBtnId = '';
        void activeSess
          .stopAndTranscribe({ tailGraceMs: 160 })
          .then((data: any) => {
            if (data?.ok && String(data.text || '').trim()) {
              const sep = baseVal && !/\s$/.test(baseVal) ? ' ' : '';
              input.value = `${baseVal}${sep}${String(data.text).trim()}`;
              onComposerInputFn();
              showToastFn(`⚡ 实时识别完成`);
            } else if (data?.silence) {
              showToastFn('未检测到清晰人声');
            } else if (data?.error) {
              showToastFn(`⚠️ 实时识别失败：${data.error}`);
            }
          })
          .catch(() => showToastFn('⚠️ 网络异常，实时识别失败'));
        return true;
      }

      if (chatDictRecorder?.isRecording()) {
        const prevBtn = document.getElementById(chatDictBtnId || btnId);
        prevBtn?.classList.remove('recording');
        const activeRec = chatDictRecorder;
        chatDictRecorder = null;
        chatDictBtnId = '';
        void new Promise(resolve => setTimeout(resolve, 150))
          .then(() => activeRec.stopAsync())
          .then(rec => {
            if (!rec || rec.byteLength < 1200) {
              showToastFn('⏹ 录音太短，已取消');
              return;
            }
            showToastFn('👂 云端语音识别中…');
            return postCloudSttWithRetry(rec.wavBase64, stageOverride).then(data => {
              if (data?.ok && String(data.text || '').trim()) {
                const sep = input.value && !/\s$/.test(input.value) ? ' ' : '';
                input.value = `${input.value}${sep}${String(data.text).trim()}`;
                onComposerInputFn();
                showToastFn(`✅ 识别完成 (${data.latencyMs ?? 0}ms)`);
              } else if (data?.silence) {
                showToastFn('未检测到清晰人声');
              } else {
                showToastFn(`⚠️ 云端识别失败：${data?.error || '请检查密钥'}`);
              }
            });
          })
          .catch(() => showToastFn('⚠️ 网络异常，云端识别失败'));
        return true;
      }

      if (isChatSttStreamingModel(stageOverride)) {
        chatDictBaseDraft = String(input.value || '');
        chatDictBtnId = btnId;
        btn?.classList.add('recording');
        const sess = (window as any).__dshVoiceByokStt.createSession({
          onMicReady: () => {
            if (chatDictStreamSess !== sess) return;
            try { navigator?.vibrate?.(10); } catch {}
            showToastFn('⚡ 请说话 · 实时出字中（再点结束）');
          },
          onPartial: (liveText: string) => {
            if (chatDictStreamSess !== sess) return;
            const sep = chatDictBaseDraft && !/\s$/.test(chatDictBaseDraft) ? ' ' : '';
            input.value = `${chatDictBaseDraft}${sep}${liveText}`;
            onComposerInputFn();
          },
        });
        chatDictStreamSess = sess;
        showToastFn('⏳ 正在打开麦克风…');
        void sess.start().catch((err: any) => {
          if (chatDictStreamSess !== sess) return;
          btn?.classList.remove('recording');
          chatDictStreamSess = null;
          chatDictBtnId = '';
          showToastFn(err?.message || '无法打开麦克风');
        });
        return true;
      }

      chatDictRecorder = new WalkWavRecorder();
      chatDictBtnId = btnId;
      btn?.classList.add('recording');
      showToastFn('🎙️ 云端录音中…说完再点一次发送转写');
      void chatDictRecorder.start({ autoVad: false }).catch((err: any) => {
        btn?.classList.remove('recording');
        chatDictRecorder = null;
        chatDictBtnId = '';
        showToastFn(err?.message || '无法打开麦克风');
      });
      return true;
    };

    // Initial background sync once authenticated (fast hydration so Chat 🔊 Listen always uses cloud TTS)
    const initTimer = setTimeout(() => {
      void refreshConfig(true);
    }, 120);

    return () => {
      clearTimeout(initTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisSyncNative);
      }
      playerRef.current?.stop();
      streamClientRef.current?.stop();
      bargeInMonitorRef.current?.stop();
      releaseWarmDictationMic();
      closePrewarmedVoiceStreamSocket();
      recorderRef.current?.stop();
      void setWalkBackgroundKeepAlive(false, false, false);
      void wakeRef.current?.disable();
    };
  }, []);

  // Track PIN countdown timer
  useEffect(() => {
    if (!activePin) {
      setPinSecLeft(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((activePin.expiresAt - Date.now()) / 1000));
      setPinSecLeft(left);
      if (left <= 0) setActivePin(null);
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [activePin]);

  // WakeLock + AirPods MediaSession + Safari AudioSession + Native iOS Background Keepalive lifecycle
  useEffect(() => {
    (window as any).__dshWalkModeOpen = walkOpen;
    if (!walkOpen) {
      playerRef.current?.stop();
      stopAllListening('walk_close', { skipRearmKeepAlive: true });
      if (coordinatorTickTimerRef.current) {
        clearTimeout(coordinatorTickTimerRef.current);
        coordinatorTickTimerRef.current = null;
      }
      coordinatorRef.current?.clear();
      activeBriefingItemRef.current = null;
      setTriageState(null);
      drainingBriefingRef.current = false;
      focusedApprovalRef.current = null;
      focusedSessionRef.current = null;
      void syncNativeWalkKeepAlive(false, 'walk_close', { force: true });
      setWalkAudioSessionMode('auto');
      void wakeRef.current?.disable();
      setWakeLocked(false);
      setWalkPhase('idle');
      return;
    }
    // Seed seen approvals/completions so opening Walk Mode doesn't spam old items
    const snap = summarizeHubState((window as any).__dshLastHubState);
    setHubSummary(snap);
    seenApprovalsRef.current = new Set(snap.approvals.map(a => `${a.hostId}:${a.code}`));
    seenCompletedRef.current = new Set(snap.completedKeys.map(c => c.key));

    // Keep background music playing at full stereo quality while Walk Mode is idle
    const duckMusic = configRef.current?.prefs?.duckMusicMode !== false;
    if (duckMusic) {
      setWalkAudioSessionMode('ambient');
    }
    const willAutoStreamNow = Boolean(
      aiTabActiveRef.current
      && configRef.current?.prefs?.autoVad
      && !userPausedHandsFreeRef.current
      && resolveClientStreamCapability(configRef.current).supported,
    );
    if (!willAutoStreamNow) {
      void syncNativeWalkKeepAlive(true, 'walk_open');
    }
    void drainNativeSpokenBriefings().then(items => {
      if (items.length > 0 && typeof (window as any).__dshOnNativeBackgroundBriefingsSynced === 'function') {
        (window as any).__dshOnNativeBackgroundBriefingsSynced(items);
      }
    });

    void wakeRef.current?.enable().then(ok => setWakeLocked(ok));
    const unbindMedia = bindWalkMediaSession({
      onToggleListen: () => { void toggleWalkMic(); },
      onNextBriefing: () => { void runBriefingTurn(); },
      onStopSpeaking: () => {
        playerRef.current?.stop();
        if (configRef.current?.prefs?.duckMusicMode !== false) {
          setWalkAudioSessionMode('ambient');
        }
        if (walkPhaseRef.current === 'speaking') setWalkPhase('idle');
      },
    });
    return () => {
      unbindMedia();
    };
  }, [walkOpen]);

  // Keep native iOS background keepalive options in sync when user toggles footer switches or config hydrates.
  // CRITICAL: NEVER invoke setBackgroundKeepAlive while `listening`, `speaking`, or live streaming is active —
  // on iOS PocketAgentsShell, setBackgroundKeepAlive resets AVAudioSession and freezes active mic capture!
  useEffect(() => {
    if (!walkOpen) return;
    if (
      streamClientRef.current?.isActive()
      || walkPhase === 'listening'
      || walkPhase === 'speaking'
      || walkPhaseRef.current === 'listening'
      || walkPhaseRef.current === 'speaking'
    ) {
      return;
    }
    void syncNativeWalkKeepAlive(true, 'pref_sync');
  }, [
    walkOpen,
    walkPhase,
    config.prefs.duckMusicMode,
    config.prefs.autoListenAfterBriefing,
    config.prefs.proactiveBriefing,
    config.prefs.briefingDetail,
    config.prefs.speechRate,
    config.prefs.autoPlayWalkReplies,
    config.activeProfile?.id,
    config.activeProfile?.tts?.provider,
  ]);

  const syncQueueState = (nextList: BroadcastQueueItem[], nextCursor = queueCursorRef.current) => {
    const trimmed = nextList.slice(-20);
    queueItemsRef.current = trimmed;
    const clampedCursor = trimmed.length === 0 ? -1 : Math.max(0, Math.min(trimmed.length - 1, nextCursor));
    queueCursorRef.current = clampedCursor;
    setQueueItems(trimmed);
    setQueueCursor(clampedCursor);
  };

  const updateQueueItemStatus = (itemId: string, patch: Partial<BroadcastQueueItem>) => {
    if (!itemId) return;
    const next = queueItemsRef.current.map(it => (it.id === itemId ? { ...it, ...patch } : it));
    syncQueueState(next);
  };

  const replayQueueItemAt = async (idx: number, { prefixResume = false } = {}) => {
    const list = queueItemsRef.current;
    if (idx < 0 || idx >= list.length) {
      toast('📋 队列里没有更多条目了');
      return;
    }
    const item = list[idx];
    syncQueueState(
      list.map((it, i) => (i === idx ? { ...it, status: 'playing' } : it)),
      idx,
    );
    activeQueueItemIdRef.current = item.id;
    let text = String(item.spokenText || '').trim();
    let chunks = Array.isArray(item.spokenChunks) && item.spokenChunks.length > 0 ? item.spokenChunks : [];
    if (!text) {
      try {
        const res = await apiCall('/api/voice/briefing', {
          method: 'POST',
          body: JSON.stringify({
            kind: item.kind,
            hostId: item.hostId,
            code: item.code || '',
            agentId: item.agentId || '',
            profileId: configRef.current.activeProfile.id,
            voiceSessionId: voiceSessionIdRef.current,
            detailLevel: configRef.current.prefs.briefingDetail || 'detailed',
            lang: getActiveVoiceLang(),
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || data?.stale) {
          updateQueueItemStatus(item.id, { status: 'skipped' });
          toast(getActiveVoiceLang() === 'en' ? '📋 This item was already handled' : '📋 该条目已处理完毕');
          return;
        }
        text = String(data?.spokenReply || `${item.hostName}：${item.title}`).trim();
        chunks = Array.isArray(data?.spokenChunks) && data.spokenChunks.length > 0 ? data.spokenChunks : [text];
        if (data?.focusedApproval) focusedApprovalRef.current = data.focusedApproval;
      } catch {
        text = `${item.hostName}：${item.title}`;
        chunks = [text];
      }
      updateQueueItemStatus(item.id, { spokenText: text, spokenChunks: chunks });
    }
    const spoken = prefixResume && item.status === 'partial'
      ? (getActiveVoiceLang() === 'en' ? `Picking up where we left off: ${text}` : `刚才没说完，补充一下：${text}`)
      : text;
    const playChunks = prefixResume && item.status === 'partial' ? [spoken] : chunks;
    setLastReplyText(spoken);
    setLastActionBadge(
      item.kind === 'approval'
        ? `🔔 第 ${idx + 1}/${list.length} 条 · 待审批 ${item.code || ''}`
        : `✅ 第 ${idx + 1}/${list.length} 条 · 任务完成`,
    );
    await speakWalkReply(playChunks, undefined, { allowNativeFallback: item.kind === 'approval' });
    if (bargeInTriggeredRef.current) {
      updateQueueItemStatus(item.id, { status: 'partial' });
    } else {
      updateQueueItemStatus(item.id, { status: 'done' });
    }
  };

  const applyPlaybackControl = async (ctrl: { kind: string; speechRate?: number; spokenReply?: string }) => {
    if (!ctrl || !ctrl.kind) return;
    if (ctrl.kind === 'set_speed' && typeof ctrl.speechRate === 'number') {
      const rate = playerRef.current?.setPlaybackRate(ctrl.speechRate) ?? ctrl.speechRate;
      streamClientRef.current?.setPlaybackRate(rate);
      setConfig(prev => {
        const next = { ...prev, prefs: { ...prev.prefs, speechRate: rate } };
        configRef.current = next;
        return next;
      });
      toast(`⏩ 播报语速已调至 ${rate}x`);
      return;
    }
    if (ctrl.kind === 'handsfree_pause') {
      playerRef.current?.stop();
      stopAllListening('handsfree_pause');
      setWalkPhase('idle');
      toast('⏸️ 已静音待命，轻点圆麦可继续对话');
      return;
    }
    if (ctrl.kind === 'queue_pause') {
      coordinatorRef.current?.pause();
      queuePausedRef.current = true;
      setQueuePaused(true);
      playerRef.current?.stop();
      if (activeQueueItemIdRef.current) {
        updateQueueItemStatus(activeQueueItemIdRef.current, { status: 'partial' });
      }
      syncCoordinatorUi();
      setWalkPhase('idle');
      toast('⏸️ 已暂停播报队列');
      return;
    }
    if (ctrl.kind === 'queue_resume') {
      queuePausedRef.current = false;
      setQueuePaused(false);
      reconcileBriefingInbox();
      const coord = coordinatorRef.current;
      const resumed = coord ? coord.resume({ lang: getActiveVoiceLang() }) : { action: 'idle' };
      syncCoordinatorUi();
      if (resumed.action === 'ask_triage' && resumed.spokenReply) {
        void speakTriagePrompt(resumed.spokenReply, resumed.counts || { approvals: 0, completed: 0, total: 0, hasInterrupted: false });
        return;
      }
      if (resumed.action === 'speak_item' && resumed.item) {
        void speakBriefingItem(resumed.item);
        return;
      }
      const list = queueItemsRef.current;
      const nextIdx = list.findIndex(it => it.status === 'partial' || it.status === 'pending');
      if (nextIdx >= 0) {
        void replayQueueItemAt(nextIdx, { prefixResume: true });
      } else {
        toast('📋 当前没有待播报条目');
      }
      return;
    }
    if (ctrl.kind === 'queue_next') {
      playerRef.current?.stop();
      if (activeQueueItemIdRef.current) {
        updateQueueItemStatus(activeQueueItemIdRef.current, { status: 'skipped' });
      }
      queuePausedRef.current = false;
      setQueuePaused(false);
      const coordSnap = coordinatorRef.current?.getSnapshot();
      if (coordSnap && coordSnap.totalCount > 0) {
        coordinatorRef.current?.finishSpeaking();
        const resumed = coordinatorRef.current!.resume({ lang: getActiveVoiceLang() });
        syncCoordinatorUi();
        if (resumed.action === 'speak_item' && resumed.item) {
          void speakBriefingItem(resumed.item);
          return;
        }
        if (resumed.action === 'ask_triage' && resumed.spokenReply) {
          void speakTriagePrompt(resumed.spokenReply, resumed.counts || { approvals: 0, completed: 0, total: 0, hasInterrupted: false });
          return;
        }
      }
      const list = queueItemsRef.current;
      const cur = queueCursorRef.current;
      const nextIdx = list.findIndex((it, i) => i > cur && it.status !== 'done' && it.status !== 'skipped');
      if (nextIdx >= 0) {
        void replayQueueItemAt(nextIdx);
      } else if (cur + 1 < list.length) {
        void replayQueueItemAt(cur + 1);
      } else {
        setWalkPhase('idle');
        toast('📋 已经是最后一条了');
      }
      return;
    }
    if (ctrl.kind === 'queue_prev') {
      playerRef.current?.stop();
      queuePausedRef.current = false;
      setQueuePaused(false);
      const prevIdx = Math.max(0, queueCursorRef.current - 1);
      if (queueItemsRef.current.length > 0) {
        void replayQueueItemAt(prevIdx);
      } else {
        toast('📋 暂无上一条记录');
      }
      return;
    }
    if (ctrl.kind === 'queue_repeat') {
      playerRef.current?.stop();
      queuePausedRef.current = false;
      setQueuePaused(false);
      const cur = queueCursorRef.current >= 0 ? queueCursorRef.current : queueItemsRef.current.length - 1;
      if (cur >= 0 && queueItemsRef.current[cur]) {
        void replayQueueItemAt(cur);
      } else if (lastReplyText) {
        void speakWalkReply([lastReplyText]);
      }
    }
  };

  const handleDraftCardAction = async (action: 'confirm' | 'cancel') => {
    if (draftSubmitting) return;
    if (walkPhaseRef.current === 'listening') {
      stopAllListening();
    }
    setDraftSubmitting(true);
    try {
      const res = await apiCall('/api/voice/draft/action', {
        method: 'POST',
        body: JSON.stringify({
          voiceSessionId: voiceSessionIdRef.current,
          action,
          dryRun: false,
          lang: getActiveVoiceLang(),
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data?.ok) {
        toast(`⚠️ ${data?.error || '操作失败'}`);
        return;
      }
      setActiveDraft(data.draftCard || null);
      const reply = String(
        data.spokenReply
        || (getActiveVoiceLang() === 'en'
            ? (action === 'confirm' ? 'Task created.' : 'Cancelled new task draft.')
            : (action === 'confirm' ? '已创建任务。' : '已取消新建任务。')),
      );
      setLastReplyText(reply);
      const badge = action === 'confirm' ? '✨ 已确认创建任务' : '🚫 已取消新建草稿';
      setLastActionBadge(badge);
      playEarcon(action === 'confirm' ? 'pin_ok' : 'done');
      const d = new Date();
      const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      setWalkReceipts(prev => [
        { id: `${Date.now()}_card`, time: timeStr, heard: action === 'confirm' ? '点击确认创建' : '点击取消草稿', badge, ok: action === 'confirm' },
        ...prev,
      ].slice(0, 3));
      const chunks = Array.isArray(data.spokenChunks) && data.spokenChunks.length > 0 ? data.spokenChunks : [reply];
      await speakWalkReply(chunks);
      if (!data.draftCard) {
        scheduleCoordinatorTick(450);
      }
    } finally {
      setDraftSubmitting(false);
    }
  };

  const syncCoordinatorUi = () => {
    const coord = coordinatorRef.current;
    if (!coord) return;
    const snap = coord.getSnapshot();
    queuePausedRef.current = snap.paused;
    setQueuePaused(snap.paused);
    if (snap.awaitingTriage || (snap.paused && snap.totalCount > 0)) {
      setTriageState({
        approvals: snap.approvalCount,
        completed: snap.completedCount,
        total: snap.totalCount,
        hasInterrupted: snap.hasInterrupted,
        prompt: snap.lastTriagePrompt || '',
        paused: snap.paused,
      });
    } else {
      setTriageState(null);
    }
    if (streamClientRef.current?.isReady()) {
      streamClientRef.current.sendContext({
        triagePending: snap.awaitingTriage,
        lang: getActiveVoiceLang(),
      });
    }
  };

  const isUserBusyForBriefing = () => {
    if (drainingBriefingRef.current) return true;
    if (activeDraftRef.current || activePinRef.current) return true;
    const phase = walkPhaseRef.current;
    if (phase === 'thinking' || phase === 'transcribing' || phase === 'speaking') return true;
    if (phase === 'listening') {
      const streamReadyQuiet = Boolean(
        streamClientRef.current?.isReady()
        && !streamClientRef.current?.isSpeaking()
        && !streamClientRef.current?.isUserSpeaking(),
      );
      return !streamReadyQuiet;
    }
    return false;
  };

  const reconcileBriefingInbox = (extra: {
    handledApprovalKeys?: Set<string>;
    readSessionIds?: Set<string>;
    readSessionTimestamps?: Record<string, number>;
    stateSnapshot?: ReturnType<typeof summarizeHubState>;
  } = {}) => {
    const coord = coordinatorRef.current;
    if (!coord) return { removed: [], remainingCount: 0, activeItemStale: false };
    const hubSnap = extra.stateSnapshot || summarizeHubState((window as any).__dshLastHubState);
    const mergedReadTs = {
      ...hubSnap.readSessionTimestamps,
      ...(extra.readSessionTimestamps || {}),
    };
    const res = coord.reconcile({
      activeApprovalKeys: hubSnap.activeApprovalKeys,
      handledApprovalKeys: extra.handledApprovalKeys || null,
      readSessionIds: extra.readSessionIds || null,
      readSessionTimestamps: mergedReadTs,
      runningSessionKeys: hubSnap.runningSessionKeys,
    });
    if (res.removed.length > 0) {
      const removedKeys = new Set(res.removed.map((it: any) => it.key));
      const removedIds = new Set(res.removed.map((it: any) => it.id));
      const filtered = queueItemsRef.current.filter(
        qi => !((qi.status === 'pending' || qi.status === 'partial') && (removedIds.has(qi.id) || removedKeys.has(qi.key))),
      );
      if (filtered.length !== queueItemsRef.current.length) {
        syncQueueState(filtered);
      }
    }
    syncCoordinatorUi();
    return res;
  };

  const scheduleCoordinatorTick = (delayMs = 180) => {
    if (coordinatorTickTimerRef.current) {
      clearTimeout(coordinatorTickTimerRef.current);
    }
    coordinatorTickTimerRef.current = setTimeout(() => {
      coordinatorTickTimerRef.current = null;
      void runBriefingCoordinatorTick();
    }, Math.max(20, delayMs));
  };

  const speakTriagePrompt = async (
    spokenText: string,
    counts: { approvals: number; completed: number; total: number; hasInterrupted: boolean },
  ) => {
    if (!walkOpenRef.current || !spokenText) return;
    drainingBriefingRef.current = true;
    let startedAutoListen = false;
    try {
      const cfg = configRef.current;
      const duckMusic = cfg.prefs.duckMusicMode !== false;
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const isEn = getActiveVoiceLang() === 'en';
      const badge = isEn
        ? `📋 Waiting · ${counts.approvals} approval · ${counts.completed} result`
        : `📋 待播报请示 · ${counts.approvals} 审批 · ${counts.completed} 结论`;

      const useCloudTts = Boolean(cfg.activeProfile?.tts?.provider && cfg.activeProfile.tts.provider !== 'native');
      if (
        !isHidden
        && streamClientRef.current?.isReady()
        && streamClientRef.current.getMode() === 'pipeline'
        && useCloudTts
        && cfg.prefs.autoPlayWalkReplies !== false
      ) {
        streamClientRef.current.sendContext({
          triagePending: true,
          lang: getActiveVoiceLang(),
        });
        playEarcon('listen');
        setLastReplyText(spokenText);
        setLastActionBadge(badge);
        streamClientRef.current.speakChunks([spokenText], spokenText);
        startedAutoListen = true;
        return;
      }

      if (duckMusic) setWalkAudioSessionMode('transient');
      playEarcon('listen');
      setLastReplyText(spokenText);
      setLastActionBadge(badge);

      const wantsAutoListen = Boolean(cfg.prefs.autoListenAfterBriefing && walkOpenRef.current);
      const micReadyForAutoListen = wantsAutoListen ? await canNativeAutoListenNow() : false;
      await speakWalkReply([spokenText], undefined, {
        keepAudioSessionAfter: micReadyForAutoListen,
        allowNativeFallback: true,
      });

      if (bargeInTriggeredRef.current) {
        startedAutoListen = true;
        return;
      }

      const canListenAfterSpeak = wantsAutoListen
        ? (micReadyForAutoListen || await canNativeAutoListenNow())
        : false;
      if (canListenAfterSpeak && walkOpenRef.current && walkPhaseRef.current === 'idle') {
        startedAutoListen = true;
        void startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
      }
    } catch {
      if (configRef.current?.prefs?.duckMusicMode !== false && walkOpenRef.current) {
        setWalkAudioSessionMode('ambient');
      }
    } finally {
      drainingBriefingRef.current = false;
      syncCoordinatorUi();
      if (!startedAutoListen && coordinatorRef.current?.getSnapshot().totalCount === 0) {
        notifyNativeBackgroundWakeDone();
      }
    }
  };

  const speakBriefingItem = async (nextItem: any, { spokenPrefix = '' }: { spokenPrefix?: string } = {}) => {
    if (!nextItem || !walkOpenRef.current) return;
    drainingBriefingRef.current = true;
    activeBriefingItemRef.current = nextItem;
    let startedAutoListen = false;
    let handedToLiveStream = false;
    let wasStaleSkip = false;
    const qId = nextItem.id || '';
    if (qId) {
      activeQueueItemIdRef.current = qId;
      const idx = queueItemsRef.current.findIndex(it => it.id === qId);
      if (idx >= 0) {
        syncQueueState(
          queueItemsRef.current.map(it => (it.id === qId ? { ...it, status: 'playing' } : it)),
          idx,
        );
      }
    }
    try {
      const cfg = configRef.current;
      const duckMusic = cfg.prefs.duckMusicMode !== false;
      const dedupeKey = nextItem.kind === 'approval' && nextItem.code
        ? `approval:${nextItem.hostId}:${String(nextItem.code).toUpperCase()}`
        : `completed:${nextItem.hostId}:${nextItem.agentId || ''}`;

      // When backgrounded inside PocketAgentsShell v1.1.5+, hand off directly to Native Swift
      // URLSession + AVAudioPlayer so iOS WKWebView suspension can NEVER freeze mid-briefing!
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (isHidden && hasNativeZeroWebViewBackgroundBriefing()) {
        const delegated = await delegateNativeBackgroundBriefing({
          kind: nextItem.kind,
          hostId: nextItem.hostId,
          hostName: nextItem.hostName,
          code: nextItem.code || '',
          agentId: nextItem.agentId || '',
          title: nextItem.title || '',
          dedupeKey,
        });
        if (delegated) {
          coordinatorRef.current?.finishSpeaking(qId);
          if (qId) updateQueueItemStatus(qId, { status: 'done' });
          return;
        }
      }

      // Atomic cross-layer dedupe: skip if Native Swift already spoke this exact approval/task while backgrounded
      const claimed = await claimNativeBriefingKey(dedupeKey);
      if (!claimed) {
        wasStaleSkip = true;
        coordinatorRef.current?.finishSpeaking(qId);
        if (qId) updateQueueItemStatus(qId, { status: 'done' });
        return;
      }

      const activeLang = getActiveVoiceLang();
      const res = await apiCall('/api/voice/briefing', {
        method: 'POST',
        body: JSON.stringify({
          kind: nextItem.kind,
          hostId: nextItem.hostId,
          code: nextItem.code || '',
          agentId: nextItem.agentId || '',
          profileId: cfg.activeProfile.id,
          voiceSessionId: voiceSessionIdRef.current,
          detailLevel: cfg.prefs.briefingDetail || 'detailed',
          lang: activeLang,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!walkOpenRef.current) return;

      // CRITICAL SELF-CLEANING FIX: if the approval was manually resolved or task vanished,
      // silently skip it — NEVER speak a stale fallbackText!
      if (!res.ok || !data?.ok || data?.stale) {
        wasStaleSkip = true;
        coordinatorRef.current?.finishSpeaking(qId);
        if (qId) {
          syncQueueState(queueItemsRef.current.filter(it => it.id !== qId));
        }
        return;
      }

      const rawReply = String(data.spokenReply || '').trim();
      if (!rawReply) {
        wasStaleSkip = true;
        coordinatorRef.current?.finishSpeaking(qId);
        return;
      }
      const spokenText = spokenPrefix ? `${spokenPrefix} ${rawReply}` : rawReply;
      const baseChunks = Array.isArray(data.spokenChunks) && data.spokenChunks.length > 0 ? data.spokenChunks : [rawReply];
      const chunks = spokenPrefix ? [spokenPrefix, ...baseChunks] : baseChunks;

      if (qId) {
        updateQueueItemStatus(qId, { spokenText, spokenChunks: chunks });
      }
      if (data?.focusedApproval) {
        focusedApprovalRef.current = data.focusedApproval;
      }
      if (data?.focusedSession?.hostId && data?.focusedSession?.agentId) {
        focusedSessionRef.current = {
          hostId: String(data.focusedSession.hostId),
          agentId: String(data.focusedSession.agentId),
          title: String(data.focusedSession.title || nextItem.title || ''),
          announcedAt: Date.now(),
        };
      } else if (nextItem.kind === 'completed' && nextItem.hostId && nextItem.agentId) {
        focusedSessionRef.current = {
          hostId: nextItem.hostId,
          agentId: nextItem.agentId,
          title: nextItem.title || '',
          announcedAt: Date.now(),
        };
      }

      const useCloudTts = Boolean(cfg.activeProfile?.tts?.provider && cfg.activeProfile.tts.provider !== 'native');
      if (
        !isHidden
        && streamClientRef.current?.isReady()
        && streamClientRef.current.getMode() === 'pipeline'
        && useCloudTts
        && cfg.prefs.autoPlayWalkReplies !== false
      ) {
        streamClientRef.current.sendContext({
          activeHostId: focusedSessionRef.current?.hostId || nextItem.hostId,
          activeSessionId: focusedSessionRef.current?.agentId || nextItem.agentId || '',
          focusedApproval: focusedApprovalRef.current,
          lang: activeLang,
          triagePending: false,
        });
        playEarcon(nextItem.kind === 'approval' ? 'approval' : 'done');
        setLastReplyText(spokenText);
        setLastActionBadge(
          nextItem.kind === 'approval'
            ? `🔔 ${data?.approval?.slot ? `${data.approval.slot}号` : '新'}待审批 ${nextItem.code || ''}`
            : `✅ 任务完成${data?.summarizedByBrain ? ' · AI 摘要' : ''}`,
        );
        streamClientRef.current.speakChunks(chunks, spokenText);
        handedToLiveStream = true;
        startedAutoListen = true;
        return;
      }

      if (duckMusic) {
        setWalkAudioSessionMode('transient');
      }
      playEarcon(nextItem.kind === 'approval' ? 'approval' : 'done');
      setLastReplyText(spokenText);
      setLastActionBadge(
        nextItem.kind === 'approval'
          ? `🔔 ${data?.approval?.slot ? `${data.approval.slot}号` : '新'}待审批 ${nextItem.code || ''}`
          : `✅ 任务完成${data?.summarizedByBrain ? ' · AI 摘要' : ''}`,
      );

      const wantsAutoListen = Boolean(
        cfg.prefs.autoListenAfterBriefing
        && walkOpenRef.current
        && (nextItem.kind === 'approval' || nextItem.kind === 'completed' || Boolean(data?.expectReply)),
      );
      const micReadyForAutoListen = wantsAutoListen ? await canNativeAutoListenNow() : false;

      await speakWalkReply(chunks, undefined, {
        keepAudioSessionAfter: micReadyForAutoListen,
        allowNativeFallback: nextItem.kind === 'approval',
      });

      if (bargeInTriggeredRef.current) {
        if (qId) updateQueueItemStatus(qId, { status: 'partial' });
        startedAutoListen = true;
        return;
      }

      coordinatorRef.current?.finishSpeaking(qId);
      activeBriefingItemRef.current = null;
      if (qId) updateQueueItemStatus(qId, { status: 'done' });

      const canListenAfterSpeak = wantsAutoListen
        ? (micReadyForAutoListen || await canNativeAutoListenNow())
        : false;
      if (canListenAfterSpeak && walkOpenRef.current && walkPhaseRef.current === 'idle') {
        startedAutoListen = true;
        postNativeVoiceDiag('auto_listen_after_briefing', `kind=${nextItem.kind} phase=${walkPhaseRef.current}`);
        void startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
      } else if (wantsAutoListen) {
        postNativeVoiceDiag(
          'auto_listen_skipped',
          `kind=${nextItem.kind} can=${canListenAfterSpeak ? 1 : 0} open=${walkOpenRef.current ? 1 : 0} phase=${walkPhaseRef.current}`,
        );
      }
    } catch {
      coordinatorRef.current?.finishSpeaking(qId);
      activeBriefingItemRef.current = null;
      if (configRef.current?.prefs?.duckMusicMode !== false && walkOpenRef.current) {
        setWalkAudioSessionMode('ambient');
      }
    } finally {
      drainingBriefingRef.current = false;
      if (!handedToLiveStream && !bargeInTriggeredRef.current) {
        activeBriefingItemRef.current = null;
      }
      syncCoordinatorUi();
      const remaining = coordinatorRef.current?.getSnapshot().totalCount || 0;
      if (wasStaleSkip && walkOpenRef.current && remaining > 0) {
        scheduleCoordinatorTick(80);
      } else if (!handedToLiveStream && !startedAutoListen && walkOpenRef.current && walkPhaseRef.current === 'idle' && remaining > 0) {
        scheduleCoordinatorTick(280);
      } else if (!startedAutoListen && remaining === 0) {
        notifyNativeBackgroundWakeDone();
      }
    }
  };

  const runBriefingCoordinatorTick = async () => {
    if (!walkOpenRef.current || drainingBriefingRef.current) return;
    reconcileBriefingInbox();
    const coord = coordinatorRef.current;
    if (!coord) return;
    const next = coord.decideNextAction({
      isUserBusy: isUserBusyForBriefing(),
      lang: getActiveVoiceLang(),
    });
    syncCoordinatorUi();
    if (next.action === 'ask_triage' && next.spokenReply) {
      await speakTriagePrompt(next.spokenReply, next.counts || { approvals: 0, completed: 0, total: 0, hasInterrupted: false });
      return;
    }
    if (next.action === 'speak_item' && next.item) {
      await speakBriefingItem(next.item);
    }
  };

  const handleTriageDecision = async (
    decisionOrText: string | { kind: string; index?: number },
    { fromButton = false, heardLabel = '' }: { fromButton?: boolean; heardLabel?: string } = {},
  ) => {
    const coord = coordinatorRef.current;
    if (!coord) return false;
    reconcileBriefingInbox();
    const lang = getActiveVoiceLang();
    const res = coord.applyTriageDecision(decisionOrText, { lang });
    if (!res.handled) return false;

    syncCoordinatorUi();
    const badgeMap: Record<string, string> = lang === 'en'
      ? {
          approvals_first: '🔔 Approvals First',
          completed_first: '✅ Results First',
          continue_all: '▶️ Continuing All',
          defer: '⏸️ Deferred for Later',
          pick_index: '▶️ Playing Picked Item',
        }
      : {
          approvals_first: '🔔 先听待审批',
          completed_first: '✅ 先听任务结论',
          continue_all: '▶️ 顺序继续播报',
          defer: '⏸️ 已暂存稍后再播',
          pick_index: '▶️ 播报指定条目',
        };
    const badge = badgeMap[res.decisionKind || 'continue_all'] || '▶️ 播报调度';
    setLastActionBadge(badge);
    if (heardLabel || typeof decisionOrText === 'string') {
      const d = new Date();
      const tStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      setWalkReceipts(prev => [
        {
          id: `${Date.now()}_tr`,
          time: tStr,
          heard: (heardLabel || String(decisionOrText)).slice(0, 28),
          badge,
          ok: true,
        },
        ...prev,
      ].slice(0, 3));
    }
    playEarcon('done');

    if (res.decisionKind === 'defer' || !res.nextItem) {
      const reply = String(res.spokenReply || '').trim();
      if (reply) {
        setLastReplyText(reply);
        if (streamClientRef.current?.isReady() && streamClientRef.current.getMode() === 'pipeline') {
          streamClientRef.current.speakChunks([reply], reply);
        } else if (!fromButton || configRef.current?.prefs?.autoPlayWalkReplies !== false) {
          void speakWalkReply([reply]);
        }
      }
      return true;
    }

    if (walkPhaseRef.current === 'listening' && !streamClientRef.current?.isActive()) {
      stopAllListening('triage_choice');
    }
    void speakBriefingItem(res.nextItem, { spokenPrefix: res.spokenPrefix || '' });
    return true;
  };

  // Subscribe to live Hub SSE state updates & instant session-read events for self-cleaning briefings
  useEffect(() => {
    const onSessionRead = (ev: any) => {
      const sid = String(ev?.detail?.sessionId || '').trim();
      const readTs = Number(ev?.detail?.readTs) || Date.now();
      if (!sid) return;
      reconcileBriefingInbox({
        readSessionIds: new Set([sid]),
        readSessionTimestamps: { [sid]: readTs },
      });
    };

    const onHubState = (ev: any) => {
      if (!configLoadedRef.current) {
        void refreshConfig(true);
      }
      const snap = summarizeHubState(ev?.detail || (window as any).__dshLastHubState);
      setHubSummary(snap);
      if (!walkOpenRef.current) return;

      // Always reconcile live state first so manually approved items & manually read chats vanish instantly!
      reconcileBriefingInbox({ stateSnapshot: snap });

      const mode = configRef.current?.prefs?.proactiveBriefing || 'approvals';
      if (mode === 'manual') return;

      const busyNow = isUserBusyForBriefing();
      let enqueued = false;
      const addedQueueItems: BroadcastQueueItem[] = [];
      for (const a of snap.approvals) {
        const k = `${a.hostId}:${a.code}`;
        if (seenApprovalsRef.current.has(k)) continue;
        seenApprovalsRef.current.add(k);
        const qItemId = `qi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const enqRes = coordinatorRef.current?.enqueue(
          {
            id: qItemId,
            kind: 'approval',
            key: k,
            hostId: a.hostId,
            hostName: a.hostName,
            code: a.code,
            agentId: a.agentId,
            title: a.title || a.code,
          },
          { isUserBusy: busyNow },
        );
        if (enqRes?.added) {
          addedQueueItems.push({
            id: enqRes.item.id,
            kind: 'approval',
            priority: 0,
            key: k,
            hostId: a.hostId,
            hostName: a.hostName,
            code: a.code,
            agentId: a.agentId,
            title: a.title || a.code,
            status: 'pending',
            createdAt: Date.now(),
          });
          enqueued = true;
        }
      }

      if (mode === 'all') {
        const nowTs = Date.now();
        for (const c of snap.completedKeys) {
          if (seenCompletedRef.current.has(c.key)) continue;
          seenCompletedRef.current.add(c.key);
          // Skip tasks already read on this or another device
          const alreadyReadAt = Number(snap.readSessionTimestamps[c.agentId] || 0);
          if (alreadyReadAt > 0 && c.conclusionAt > 0 && alreadyReadAt >= c.conclusionAt) continue;
          // Avoid duplicate briefing if APNs fast-path just enqueued this exact task seconds ago
          const pushedAt = recentPushAgentsRef.current.get(`${c.hostId}:${c.agentId}`) || 0;
          if (nowTs - pushedAt < 18_000) continue;
          const qItemId = `qi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const enqRes = coordinatorRef.current?.enqueue(
            {
              id: qItemId,
              kind: 'completed',
              key: c.key,
              hostId: c.hostId,
              hostName: c.hostName,
              agentId: c.agentId,
              title: c.title || '任务完成',
              conclusionAt: c.conclusionAt,
            },
            { isUserBusy: busyNow },
          );
          if (enqRes?.added) {
            addedQueueItems.push({
              id: enqRes.item.id,
              kind: 'completed',
              priority: 1,
              key: c.key,
              hostId: c.hostId,
              hostName: c.hostName,
              agentId: c.agentId,
              title: c.title || '任务完成',
              status: 'pending',
              createdAt: Date.now(),
            });
            enqueued = true;
          }
        }
      }

      if (addedQueueItems.length > 0) {
        syncQueueState([...queueItemsRef.current, ...addedQueueItems]);
      }

      syncCoordinatorUi();
      if (enqueued && !isUserBusyForBriefing()) {
        // Coalesce burst arrivals cleanly (160ms) so multi-item bursts ask one concise triage check-in
        scheduleCoordinatorTick(160);
      }
    };
    window.addEventListener('dsh:hub-state', onHubState);
    window.addEventListener('dsh:session-read', onSessionRead);
    return () => {
      window.removeEventListener('dsh:hub-state', onHubState);
      window.removeEventListener('dsh:session-read', onSessionRead);
    };
  }, []);

  const stopAllListening = (reason = 'abort', { skipRearmKeepAlive = false }: { skipRearmKeepAlive?: boolean } = {}) => {
    bargeInMonitorRef.current?.stop();
    let stoppedStream = false;
    if (streamClientRef.current?.isActive()) {
      stoppedStream = true;
      postNativeVoiceDiag('stream_stopped', `reason=${reason}`);
      streamClientRef.current.stop();
      setStreamConnecting(false);
      setStreamActiveLabel('');
      setLivePartialText('');
      lastKeepAliveSigRef.current = '';
    } else {
      setStreamConnecting(false);
    }
    if (recorderRef.current?.isRecording()) {
      const st = recorderRef.current.getLastStats();
      postNativeVoiceDiag(
        'listen_aborted',
        `reason=${reason} dur=${st.durMs} frames=${st.frames} min=${st.minLvl} max=${st.maxLvl} floor=${st.noiseFloor} jsSpeech=${st.jsHadSpeech ? 1 : 0}`,
      );
      recorderRef.current.stop();
    }
    if (nativeRecRef.current) {
      try { nativeRecRef.current.stop(); } catch {}
      nativeRecRef.current = null;
    }
    setMicLevel(0);
    if (walkPhaseRef.current === 'listening' || walkPhaseRef.current === 'speaking') setWalkPhase('idle');
    // Immediately re-arm Swift background keep-alive when a live stream ends (even if walkPhase was
    // already 'idle' during connect/tab_leave, where React's `[walkPhase]` effect would NOT re-run!).
    if (stoppedStream && !skipRearmKeepAlive && walkOpenRef.current) {
      void syncNativeWalkKeepAlive(true, `stop_${reason}`, { force: true });
    }
  };

  const handleVerifiedBargeInCandidate = async (rec: { wavBase64: string; byteLength: number }) => {
    if (
      !walkOpenRef.current
      || walkPhaseRef.current !== 'speaking'
      || bargeInTriggeredRef.current
      || bargeInVerifyingRef.current
    ) {
      return;
    }
    if (!rec?.wavBase64 || rec.byteLength < 2000) return;
    bargeInVerifyingRef.current = true;
    // Softly lower TTS volume while Doubao verifies the utterance — NEVER hard-stop until verified!
    playerRef.current?.setVolume(0.25);
    try {
      const cfg = configRef.current;
      const res = await apiCall('/api/voice/stt', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: rec.wavBase64,
          mimeType: 'audio/wav',
          profileId: cfg.activeProfile.id,
          lang: getActiveVoiceLang(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!walkOpenRef.current || walkPhaseRef.current !== 'speaking' || bargeInTriggeredRef.current) {
        return;
      }
      const rawText = res.ok && data?.ok && !data?.silence ? String(data.text || '').trim() : '';
      const hasPendingApproval = Boolean(
        focusedApprovalRef.current
        || summarizeHubState((window as any).__dshLastHubState).approvals.length > 0,
      );
      const verdict = evaluateBargeInUtterance(rawText, activeSpeakingTextRef.current, { hasPendingApproval });
      if (!verdict.accept) {
        postNativeVoiceDiag('barge_in_rejected', `reason=${verdict.reason} app=${hasPendingApproval ? 1 : 0} txt=${rawText.slice(0, 32)}`);
        playerRef.current?.setVolume(1.0);
        return;
      }

      // Verified real user speech! Stop TTS cleanly and execute immediately.
      bargeInTriggeredRef.current = true;
      bargeInMonitorRef.current?.stop();
      playerRef.current?.stop();
      playerRef.current?.setVolume(1.0);
      postNativeVoiceDiag('barge_in_accepted', `reason=${verdict.reason} stopOnly=${verdict.stopOnly ? 1 : 0} len=${verdict.cleaned.length}`);

      if (verdict.stopOnly) {
        if (activeBriefingItemRef.current) {
          coordinatorRef.current?.markInterruptedUnresolved(activeBriefingItemRef.current, { byStopOnly: true });
          activeBriefingItemRef.current = null;
          syncCoordinatorUi();
        }
        setLastUserText(verdict.cleaned);
        setLastActionBadge('🔇 已语音打断播报');
        setWalkPhase('idle');
        playEarcon('done');
        if (cfg.prefs.duckMusicMode !== false) {
          setWalkAudioSessionMode('ambient');
        }
        return;
      }

      playEarcon('pin_ok');
      const wavKb = Math.max(1, Math.round(rec.byteLength / 1024));
      void handleWalkUserText(verdict.cleaned, data?.latencyMs ?? 0, wavKb);
    } catch {
      if (walkPhaseRef.current === 'speaking' && !bargeInTriggeredRef.current) {
        playerRef.current?.setVolume(1.0);
      }
    } finally {
      bargeInVerifyingRef.current = false;
    }
  };

  const speakWalkReply = async (
    chunks: string[],
    onFirstTtsMs?: (ms: number) => void,
    opts: { keepAudioSessionAfter?: boolean; allowNativeFallback?: boolean; enableBargeIn?: boolean } = {},
  ) => {
    const cfg = configRef.current;
    const duckMusic = cfg.prefs.duckMusicMode !== false;
    if (!cfg.prefs.autoPlayWalkReplies) {
      setWalkPhase('idle');
      if (duckMusic && !opts.keepAudioSessionAfter) {
        setWalkAudioSessionMode('ambient');
      }
      return;
    }
    const useCloud = cfg.activeProfile?.tts?.provider && cfg.activeProfile.tts.provider !== 'native';
    const hasCloudStt = Boolean(cfg.activeProfile?.stt?.provider && cfg.activeProfile.stt.provider !== 'native');
    activeSpeakingTextRef.current = (chunks || []).join(' ');
    bargeInTriggeredRef.current = false;
    bargeInVerifyingRef.current = false;
    playerRef.current?.setVolume(1.0);
    setWalkPhase('speaking');

    // Start verified voice barge-in monitor while speaking (only stops playback after Doubao confirms
    // a real command or >=4-char non-echo utterance — ignores coughs, fillers, and speaker echo!)
    const shouldMonitorBargeIn = Boolean(
      opts.enableBargeIn !== false
      && walkOpenRef.current
      && cfg.prefs.autoListenAfterBriefing
      && hasCloudStt,
    );
    if (shouldMonitorBargeIn) {
      void canNativeAutoListenNow().then(canNow => {
        if (!canNow || !walkOpenRef.current || walkPhaseRef.current !== 'speaking' || bargeInTriggeredRef.current) {
          return;
        }
        void bargeInMonitorRef.current?.start({
          minSpeechMs: 420,
          vadSilenceMs: 700,
          maxDurationMs: 10000,
          rmsThreshold: 0.028,
          onCandidate: rec => {
            void handleVerifiedBargeInCandidate(rec);
          },
        });
      });
    }

    try {
      await playerRef.current!.speakChunksProgressive(chunks, {
        useCloudTts: Boolean(useCloud),
        allowNativeFallback: Boolean(opts.allowNativeFallback),
        speechRate: cfg.prefs.speechRate || 1.0,
        duckMusicMode: duckMusic,
        keepAudioSessionAfter: Boolean(opts.keepAudioSessionAfter),
        fetchTts: async (text, signal) => {
          const r = await apiCall('/api/voice/tts', {
            method: 'POST',
            signal,
            body: JSON.stringify({ text, profileId: cfg.activeProfile.id }),
          });
          return r.json().catch(() => ({ ok: false }));
        },
        onFirstLatency: onFirstTtsMs,
        onCloudTtsError: () => {
          toast('⚠️ 豆包语音偶发波动，已跳过该段（未混入机器音）');
        },
        onStateChange: playing => {
          if (!playing && walkPhaseRef.current === 'speaking') {
            setWalkPhase('idle');
          }
        },
      });
    } finally {
      bargeInMonitorRef.current?.stop();
      playerRef.current?.setVolume(1.0);
      if (walkPhaseRef.current === 'speaking') {
        setWalkPhase('idle');
      }
    }
  };

  const handleWalkUserText = async (
    spokenText: string,
    sttMs: number | null = null,
    wavKb: number | null = null,
    fromTextInput = false,
  ) => {
    const clean = String(spokenText || '').trim();
    const duckMusic = configRef.current?.prefs?.duckMusicMode !== false;
    const activeLang = getActiveVoiceLang();
    if (!clean) {
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
      setLastReplyText(
        activeLang === 'en'
          ? 'I did not hear clear speech. Tap the mic orb and try again.'
          : '刚才没有听到清晰人声，轻点圆球再说一次。',
      );
      return;
    }
    setLastUserText(clean);

    // 0ms Chief-of-Staff Triage Decision fast-path when awaiting user's briefing choice
    const coord = coordinatorRef.current;
    const coordSnap = coord?.getSnapshot();
    if (coord && coordSnap && (coordSnap.awaitingTriage || (coordSnap.paused && coordSnap.totalCount > 0))) {
      const decision = parseTriageDecision(clean, activeLang);
      if (decision) {
        setWalkPhase('idle');
        await handleTriageDecision(decision, { heardLabel: clean });
        return;
      }
    }

    // Preserve any active interrupted briefing item until we know whether this turn resolves it
    const interruptedItem = activeBriefingItemRef.current;
    activeBriefingItemRef.current = null;
    if (coord && !activeDraftRef.current && !activePinRef.current) {
      coord.markUserBusy();
      syncCoordinatorUi();
    }

    setWalkPhase('thinking');
    setLastActionBadge('');

    try {
      const snap = summarizeHubState((window as any).__dshLastHubState);
      const recentFocused =
        focusedSessionRef.current && Date.now() - focusedSessionRef.current.announcedAt < 180_000
          ? focusedSessionRef.current
          : null;
      const res = await apiCall('/api/voice/turn', {
        method: 'POST',
        body: JSON.stringify({
          text: clean,
          voiceSessionId: voiceSessionIdRef.current,
          activeHostId: recentFocused?.hostId || snap.activeHostId,
          activeSessionId: recentFocused?.agentId || snap.activeSessionId,
          focusedApproval: focusedApprovalRef.current,
          profileId: configRef.current.activeProfile.id,
          lang: activeLang,
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data?.ok) {
        if (interruptedItem && coord) {
          coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
          syncCoordinatorUi();
        }
        playEarcon('alert');
        setWalkPhase('idle');
        if (duckMusic) setWalkAudioSessionMode('ambient');
        const errMsg = data?.error || (activeLang === 'en' ? 'Voice brain request failed. Check API key and network.' : '语音大脑调用失败，请检查密钥与网络');
        setLastReplyText(errMsg);
        setLastActionBadge('❌ 调用失败');
        return;
      }

      // Self-clean any approval resolved by this voice turn, and preserve interrupted item if unresolved!
      if (data.execution?.executed && ['approve', 'reject', 'answer_question'].includes(String(data.execution.type || ''))) {
        const handledHost = String(data.execution?.approval?.hostId || data.execution?.hostId || data.action?.hostId || '');
        const handledCode = String(data.execution?.approval?.code || data.action?.code || '').toUpperCase();
        if (handledHost && handledCode) {
          reconcileBriefingInbox({ handledApprovalKeys: new Set([`${handledHost}:${handledCode}`]) });
        }
        const resolvedInterrupted = Boolean(
          interruptedItem
          && interruptedItem.kind === 'approval'
          && (!handledCode || String(interruptedItem.code || '').toUpperCase() === handledCode),
        );
        if (interruptedItem && !resolvedInterrupted && coord) {
          coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
          syncCoordinatorUi();
        }
      } else if (interruptedItem && coord) {
        coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
        syncCoordinatorUi();
      }

      const reply = String(data.spokenReply || (activeLang === 'en' ? 'Done.' : '已处理。'));
      const chunks = Array.isArray(data.spokenChunks) && data.spokenChunks.length ? data.spokenChunks : [reply];
      setLastReplyText(reply);
      setActivePin(data.pinChallenge || null);
      if (data.draftCard !== undefined) {
        setActiveDraft(data.draftCard || null);
      }
      if (data.focusedSession?.hostId && data.focusedSession?.agentId) {
        focusedSessionRef.current = {
          hostId: String(data.focusedSession.hostId),
          agentId: String(data.focusedSession.agentId),
          title: String(data.focusedSession.title || ''),
          announcedAt: Date.now(),
        };
      }
      if (data.nextFocusedApproval !== undefined) {
        focusedApprovalRef.current = data.nextFocusedApproval || null;
      } else if (data.execution?.executed) {
        focusedApprovalRef.current = null;
      }

      const pushReceipt = (heard: string, badge: string, ok: boolean) => {
        const d = new Date();
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const ss = String(d.getSeconds()).padStart(2, '0');
        setWalkReceipts(prev => [
          { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, time: `${hh}:${mm}:${ss}`, heard: heard.slice(0, 28), badge, ok },
          ...prev,
        ].slice(0, 3));
      };

      // Handle 0ms playback & queue control fast-path directly
      if (data.playbackControl && data.playbackControl.kind) {
        const pc = data.playbackControl;
        const pcBadge =
          pc.kind === 'set_speed'
            ? `⏩ 语速 ${pc.speechRate}x`
            : pc.kind === 'queue_next'
              ? '⏭️ 下一条'
              : pc.kind === 'queue_prev'
                ? '⏮️ 上一条'
                : pc.kind === 'queue_repeat'
                  ? '🔁 重播'
                  : pc.kind === 'handsfree_pause'
                    ? '⏸️ 已静音待命'
                    : pc.kind === 'queue_pause'
                      ? '⏸️ 已暂停播报'
                      : '▶️ 继续播报';
        setLastActionBadge(pcBadge);
        pushReceipt(clean, pcBadge, true);
        playEarcon('done');
        if (pc.kind === 'handsfree_pause' || pc.kind === 'queue_pause') {
          userPausedHandsFreeRef.current = true;
          await applyPlaybackControl(pc);
          await speakWalkReply(chunks);
          return;
        }
        await applyPlaybackControl(pc);
        if (pc.kind === 'set_speed') {
          const keepLoop = Boolean(
            !fromTextInput
            && aiTabActiveRef.current
            && walkOpenRef.current
            && configRef.current.prefs.autoVad
            && configRef.current.prefs.autoListenAfterBriefing
            && !userPausedHandsFreeRef.current
            && !walkTextInputOpenRef.current,
          );
          const keepAudio = keepLoop ? await canNativeAutoListenNow() : false;
          await speakWalkReply(chunks, undefined, { keepAudioSessionAfter: keepAudio });
          if (keepLoop && !bargeInTriggeredRef.current && walkOpenRef.current && walkPhaseRef.current === 'idle') {
            void startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
          }
        }
        return;
      }

      if (data.fastPath === 'l2_pin_matched') {
        playEarcon('pin_ok');
        const b = `🔓 确认码通过 · 已放行 ${data.action?.code || ''}`.trim();
        setLastActionBadge(b);
        pushReceipt(clean, b, true);
      } else if (data.action?.type === 'stage_new_task' || data.draftCard) {
        playEarcon('listen');
        const b = data.draftCard?.status === 'awaiting_confirm'
          ? '📝 等待确认新建任务'
          : '📝 核对新建任务信息';
        setLastActionBadge(b);
        pushReceipt(clean, b, true);
      } else if (data.execution?.requiresPin) {
        playEarcon('alert');
        const b = `⚠️ 高危需念确认码 ${data.pinChallenge?.pin || ''}`.trim();
        setLastActionBadge(b);
        pushReceipt(clean, b, false);
      } else if (data.execution?.ambiguousApprovals || data.action?.ambiguousApprovals) {
        playEarcon('alert');
        const b = '🔢 多条待审批 · 请说编号';
        setLastActionBadge(b);
        pushReceipt(clean, b, false);
      } else if (data.execution?.executed) {
        playEarcon('pin_ok');
        const slotStr = data.execution?.approval?.slot ? ` ${data.execution.approval.slot}号` : '';
        const mapLabel: Record<string, string> = {
          approve: `✅ 已放行${slotStr}`,
          reject: `🚫 已拒绝${slotStr}`,
          answer_question: `✅ 已提交选择${slotStr}`,
          send_prompt: '📤 已发送追问',
          create_task: '✨ 已新建任务',
          stop_session: '⏹ 已发送停止指令',
          focus_session: '🎯 已切换锁定会话',
          pin_session: '📌 已更新置顶',
          rename_session: '✏️ 已重命名会话',
          switch_model: '🧠 已切换模型',
          delete_session: '🗑️ 已删除会话',
        };
        const b = mapLabel[data.execution.type] || `✅ ${data.execution.type}`;
        setLastActionBadge(b);
        pushReceipt(clean, b, true);
      } else if (data.action?.type === 'query_status' || data.action?.type === 'inspect_session') {
        const b = '📊 状态播报（未改状态）';
        setLastActionBadge(b);
        pushReceipt(clean, b, true);
      } else {
        const b = '⏸️ 未执行操作';
        setLastActionBadge(b);
        pushReceipt(clean, b, false);
      }

      const baseMetrics: string[] = [];
      if (wavKb !== null) baseMetrics.push(`WAV ${wavKb}KB`);
      if (sttMs !== null) baseMetrics.push(`STT ${sttMs}ms`);
      baseMetrics.push(`大脑 ${data.latencyMs ?? 0}ms${data.fastPath ? ' ⚡' : ''}`);
      setLastLatencyBadge(baseMetrics.join(' · '));

      const stayHandsFreeLoop = Boolean(
        !fromTextInput
        && aiTabActiveRef.current
        && walkOpenRef.current
        && configRef.current.prefs.autoVad
        && configRef.current.prefs.autoListenAfterBriefing
        && !userPausedHandsFreeRef.current
        && !walkTextInputOpenRef.current,
      );
      const wantsAutoListen = Boolean(
        !fromTextInput
        && !walkTextInputOpenRef.current
        && (data.expectReply || stayHandsFreeLoop)
        && configRef.current.prefs.autoListenAfterBriefing
        && walkOpenRef.current,
      );
      const shouldAutoListen = wantsAutoListen ? await canNativeAutoListenNow() : false;

      await speakWalkReply(
        chunks,
        ttsMs => {
          setLastLatencyBadge([...baseMetrics, `TTS ${ttsMs}ms`].join(' · '));
        },
        { keepAudioSessionAfter: shouldAutoListen },
      );

      if (bargeInTriggeredRef.current) {
        return;
      }

      const shouldAutoListenAfterSpeak = wantsAutoListen
        ? (shouldAutoListen || await canNativeAutoListenNow())
        : false;
      if (shouldAutoListenAfterSpeak && walkOpenRef.current && walkPhaseRef.current === 'idle') {
        postNativeVoiceDiag('auto_listen_after_turn', `phase=${walkPhaseRef.current} continuous=${stayHandsFreeLoop ? 1 : 0}`);
        void startWalkListening({
          isAutoFollowUp: true,
          preferNativeFastReply: true,
          noSpeechTimeoutMs: aiTabActiveRef.current ? 14000 : 7000,
          silentOnNoMic: true,
        });
      } else if (walkOpenRef.current && walkPhaseRef.current === 'idle' && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
        scheduleCoordinatorTick(400);
      }
    } catch (err: any) {
      playEarcon('alert');
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
      setLastReplyText(err?.message || '网络异常，请稍后再试');
      setLastActionBadge('❌ 网络异常');
    }
  };

  const handleWalkWavReady = async (
    rec: { wavBase64: string; byteLength: number; hadSpeech: boolean; silentTimeout?: boolean; stopReason?: string },
    isAutoFollowUp = false,
  ) => {
    setMicLevel(0);
    const duckMusic = configRef.current?.prefs?.duckMusicMode !== false;
    const st = recorderRef.current?.getLastStats();
    postNativeVoiceDiag(
      'wav_ready',
      `auto=${isAutoFollowUp ? 1 : 0} reason=${rec.stopReason || '-'} timeout=${rec.silentTimeout ? 1 : 0} speech=${rec.hadSpeech ? 1 : 0} bytes=${rec.byteLength} frames=${st?.frames ?? 0} floor=${st?.noiseFloor ?? 0} max=${st?.maxLvl ?? 0}`,
    );
    if (rec.silentTimeout || (isAutoFollowUp && !rec.hadSpeech)) {
      // User stayed silent during auto-listen window -> quietly restore background music!
      postNativeVoiceDiag('auto_listen_silent_exit', `timeout=${rec.silentTimeout ? 1 : 0} hadSpeech=${rec.hadSpeech ? 1 : 0} bytes=${rec.byteLength}`);
      setWalkPhase('idle');
      if (aiTabActiveRef.current) {
        setLastActionBadge('⏸️ 暂未听到说话 · 已待命');
      }
      if (duckMusic) setWalkAudioSessionMode('ambient');
      if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
        scheduleCoordinatorTick(350);
      } else {
        notifyNativeBackgroundWakeDone();
      }
      return;
    }
    const wavKb = Math.max(1, Math.round(rec.byteLength / 1024));
    if (rec.byteLength < 1600) {
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
      return;
    }
    setWalkPhase('transcribing');
    try {
      const res = await apiCall('/api/voice/stt', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: rec.wavBase64,
          mimeType: 'audio/wav',
          profileId: configRef.current.activeProfile.id,
          lang: getActiveVoiceLang(),
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      postNativeVoiceDiag('stt_done', `ok=${res.ok && data?.ok ? 1 : 0} silence=${data?.silence ? 1 : 0} len=${String(data?.text || '').length} ms=${data?.latencyMs ?? 0}`);
      if (!res.ok || !data?.ok) {
        playEarcon('alert');
        setWalkPhase('idle');
        if (duckMusic) setWalkAudioSessionMode('ambient');
        setLastReplyText(data?.error || '云端语音识别失败，请在语音配置检查密钥');
        setLastActionBadge('❌ STT 失败');
        return;
      }
      if (data.silence || !String(data.text || '').trim()) {
        setWalkPhase('idle');
        if (duckMusic) setWalkAudioSessionMode('ambient');
        if (!isAutoFollowUp) {
          playEarcon('alert');
          setLastReplyText('没有检测到清晰人声（静音），轻点圆球重新说。');
          setLastActionBadge('❓ 未听清 · 未执行');
          setLastLatencyBadge(`WAV ${wavKb}KB · STT ${data.latencyMs ?? 0}ms · 静音`);
        } else if (rec.hadSpeech) {
          playEarcon('alert');
          setLastActionBadge('❓ 刚没听清 · 未执行');
          setLastLatencyBadge(`WAV ${wavKb}KB · STT 静音`);
        }
        return;
      }
      await handleWalkUserText(data.text, data.latencyMs ?? 0, wavKb);
    } catch (err: any) {
      playEarcon('alert');
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
      setLastReplyText(err?.message || '语音上传失败');
      setLastActionBadge('❌ 网络失败');
    }
  };

  const startNativeWalkSpeech = (isAutoFollowUp = false) => {
    const duckMusic = configRef.current?.prefs?.duckMusicMode !== false;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      if (!isAutoFollowUp) {
        toast('当前浏览器不支持原生语音识别，可在「配置」添加云端 STT 密钥或使用下方文字输入');
        setWalkTextInputOpen(true);
      }
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
      return;
    }
    setWalkAudioSessionMode('play-and-record');
    const rec = new SR();
    rec.lang = getActiveVoiceLang() === 'en' ? 'en-US' : 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    let gotAnyResult = false;
    const t0 = Date.now();
    const silenceGuard = isAutoFollowUp
      ? setTimeout(() => {
          if (!gotAnyResult && nativeRecRef.current === rec) {
            try { rec.stop(); } catch {}
          }
        }, 5500)
      : null;
    rec.onresult = (ev: any) => {
      gotAnyResult = true;
      let txt = '';
      for (let i = 0; i < ev.results.length; i += 1) {
        txt += ev.results[i][0]?.transcript || '';
      }
      finalText = txt.trim();
      if (finalText) setLastUserText(finalText);
    };
    rec.onerror = () => {
      if (silenceGuard) clearTimeout(silenceGuard);
      nativeRecRef.current = null;
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
    };
    rec.onend = () => {
      if (silenceGuard) clearTimeout(silenceGuard);
      nativeRecRef.current = null;
      const elapsed = Date.now() - t0;
      if (finalText) {
        void handleWalkUserText(finalText, elapsed, null);
      } else {
        setWalkPhase('idle');
        if (duckMusic) setWalkAudioSessionMode('ambient');
        if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
          scheduleCoordinatorTick(350);
        }
      }
    };
    nativeRecRef.current = rec;
    setWalkPhase('listening');
    playEarcon('listen');
    try {
      rec.start();
    } catch {
      if (silenceGuard) clearTimeout(silenceGuard);
      nativeRecRef.current = null;
      setWalkPhase('idle');
      if (duckMusic) setWalkAudioSessionMode('ambient');
    }
  };

  const applyStreamTurnResult = (data: any, heardText = '', fromRealtimeTool = false) => {
    if (!data || !data.ok) return;
    const clean = String(heardText || data.userText || '').trim();

    // 0ms Streaming Triage Decision fast-path
    if (data.fastPath === 'triage_decision' && data.triageDecision) {
      void handleTriageDecision(data.triageDecision, { heardLabel: clean });
      return;
    }

    const reply = String(data.spokenReply || '').trim();
    if (reply && !fromRealtimeTool) {
      setLastReplyText(reply);
    }
    setActivePin(data.pinChallenge || null);
    if (data.draftCard !== undefined) {
      setActiveDraft(data.draftCard || null);
    }
    if (data.focusedSession?.hostId && data.focusedSession?.agentId) {
      focusedSessionRef.current = {
        hostId: String(data.focusedSession.hostId),
        agentId: String(data.focusedSession.agentId),
        title: String(data.focusedSession.title || ''),
        announcedAt: Date.now(),
      };
      streamClientRef.current?.sendContext({
        activeHostId: String(data.focusedSession.hostId),
        activeSessionId: String(data.focusedSession.agentId),
        focusedApproval: focusedApprovalRef.current,
        lang: getActiveVoiceLang(),
      });
    }
    if (data.nextFocusedApproval !== undefined) {
      focusedApprovalRef.current = data.nextFocusedApproval || null;
    } else if (data.execution?.executed) {
      focusedApprovalRef.current = null;
    }

    if (data.execution?.executed && ['approve', 'reject', 'answer_question'].includes(String(data.execution.type || ''))) {
      const handledHost = String(data.execution?.approval?.hostId || data.execution?.hostId || data.action?.hostId || '');
      const handledCode = String(data.execution?.approval?.code || data.action?.code || '').toUpperCase();
      if (handledHost && handledCode) {
        reconcileBriefingInbox({ handledApprovalKeys: new Set([`${handledHost}:${handledCode}`]) });
      }
      if (
        activeBriefingItemRef.current?.kind === 'approval'
        && (!handledCode || String(activeBriefingItemRef.current.code || '').toUpperCase() === handledCode)
      ) {
        coordinatorRef.current?.finishSpeaking(activeBriefingItemRef.current.id);
        activeBriefingItemRef.current = null;
        syncCoordinatorUi();
      }
    } else if (data.playbackControl?.kind !== 'barge_in_stop') {
      coordinatorRef.current?.markUserBusy();
      syncCoordinatorUi();
    }

    const pushReceipt = (heard: string, badge: string, ok: boolean) => {
      const d = new Date();
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      setWalkReceipts(prev => [
        { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, time: `${hh}:${mm}:${ss}`, heard: (heard || '语音指令').slice(0, 28), badge, ok },
        ...prev,
      ].slice(0, 3));
    };

    if (data.playbackControl && data.playbackControl.kind) {
      const pc = data.playbackControl;
      if (pc.kind === 'barge_in_stop') {
        if (activeBriefingItemRef.current) {
          coordinatorRef.current?.markInterruptedUnresolved(activeBriefingItemRef.current, { byStopOnly: true });
          activeBriefingItemRef.current = null;
          syncCoordinatorUi();
        }
        const b = '🔇 已语音打断播报';
        setLastActionBadge(b);
        pushReceipt(clean, b, true);
        playEarcon('done');
        if (streamClientRef.current?.isActive()) {
          setWalkPhase('listening');
        }
        return;
      }
      const pcBadge =
        pc.kind === 'set_speed'
          ? `⏩ 语速 ${pc.speechRate}x`
          : pc.kind === 'handsfree_pause'
            ? '⏸️ 已静音待命'
            : pc.kind === 'queue_pause'
              ? '⏸️ 已暂停播报'
              : '▶️ 播报控制';
      setLastActionBadge(pcBadge);
      pushReceipt(clean, pcBadge, true);
      playEarcon('done');
      if (pc.kind === 'handsfree_pause' || pc.kind === 'queue_pause') {
        userPausedHandsFreeRef.current = true;
      }
      void applyPlaybackControl(pc);
      return;
    }

    if (data.fastPath === 'l2_pin_matched') {
      playEarcon('pin_ok');
      const b = `🔓 确认码通过 · 已放行 ${data.action?.code || ''}`.trim();
      setLastActionBadge(b);
      pushReceipt(clean, b, true);
    } else if (data.action?.type === 'stage_new_task' || data.draftCard) {
      playEarcon('listen');
      const b = data.draftCard?.status === 'awaiting_confirm' ? '📝 等待确认新建任务' : '📝 核对新建任务信息';
      setLastActionBadge(b);
      pushReceipt(clean, b, true);
    } else if (data.execution?.requiresPin) {
      playEarcon('alert');
      const b = `⚠️ 高危需念确认码 ${data.pinChallenge?.pin || ''}`.trim();
      setLastActionBadge(b);
      pushReceipt(clean, b, false);
    } else if (data.execution?.executed) {
      playEarcon('pin_ok');
      const b = data.execution.type === 'create_task' ? '✨ 已新建任务' : `✅ ${data.execution.type}`;
      setLastActionBadge(b);
      pushReceipt(clean, b, true);
    } else if (data.action?.type === 'query_status' || data.action?.type === 'inspect_session') {
      const b = '📊 状态播报（未改状态）';
      setLastActionBadge(b);
      pushReceipt(clean, b, true);
    }

    if (typeof data.latencyMs === 'number') {
      setLastLatencyBadge(`⚡ 流式 · 大脑 ${data.latencyMs}ms${data.fastPath ? ' ⚡' : ''}`);
    }
  };

  const startWalkVoiceStream = async ({
    silentOnError = false,
    idleStandbyMs = 20_000,
  }: { silentOnError?: boolean; idleStandbyMs?: number } = {}) => {
    if (!walkOpenRef.current || streamClientRef.current?.isActive()) return;
    const cfg = configRef.current;
    const snap = summarizeHubState((window as any).__dshLastHubState);
    const recentFocused =
      focusedSessionRef.current && Date.now() - focusedSessionRef.current.announcedAt < 180_000
        ? focusedSessionRef.current
        : null;
    try {
      setWalkAudioSessionMode('play-and-record');
      setStreamConnecting(true);
      setLastActionBadge('⏳ 正在连接实时通道…');
      assistantStreamBufRef.current = '';
      setLivePartialText('');

      await streamClientRef.current!.start({
        authToken: getVoiceAuthToken(),
        voiceSessionId: voiceSessionIdRef.current,
        profileId: cfg.activeProfile.id,
        mode: cfg.prefs.voiceMode || 'auto',
        activeHostId: recentFocused?.hostId || snap.activeHostId,
        activeSessionId: recentFocused?.agentId || snap.activeSessionId,
        focusedApproval: focusedApprovalRef.current,
        lang: getActiveVoiceLang(),
        triagePending: Boolean(coordinatorRef.current?.getSnapshot().awaitingTriage),
        speechRate: cfg.prefs.speechRate || 1.0,
        idleStandbyMs,
        speechPlayer: playerRef.current,
        beforeMicStart: isNativeIosShell()
          ? async () => {
              // Release Swift's competing AVAudioEngine via the monotonic serialized gate BEFORE
              // WebKit getUserMedia acquires full-duplex .playAndRecord, while guaranteeing an in-flight
              // release can NEVER clobber a newer `app_background` keep-alive arming!
              await syncNativeWalkKeepAlive(false, 'stream_start');
            }
          : undefined,
        callbacks: {
          onReady: info => {
            const label = info.providerLabel || (info.mode === 'realtime' ? '一键实时通话' : '实时流式听写');
            setStreamConnecting(false);
            setStreamActiveLabel(label);
            setWalkPhase('listening');
            setLastActionBadge(`⚡ ${label} 已连通`);
            playEarcon('listen');
            postNativeVoiceDiag(
              'stream_ready',
              `mode=${info.mode} adapter=${info.adapter} model=${info.model} micMs=${info.micMs ?? 0} wsMs=${info.wsMs ?? 0} srvMs=${info.connectMs ?? 0} totalMs=${info.totalMs ?? 0} buf=${info.bufferedFrames ?? 0} idleMs=${idleStandbyMs}`,
              info.totalMs ?? 0,
            );
          },
          onLevel: lvl => setMicLevel(lvl),
          onSpeechStarted: () => {
            setLivePartialText('');
            if (walkPhaseRef.current !== 'speaking') setWalkPhase('listening');
          },
          onPartial: txt => {
            setLivePartialText(txt);
          },
          onFinal: (txt, sttMs) => {
            setLivePartialText('');
            setLastUserText(txt);
            if (sttMs > 0) setLastLatencyBadge(`⚡ 实时听写 ${sttMs}ms`);
          },
          onThinking: () => {
            setWalkPhase('thinking');
          },
          onTurnResult: (turn, fromRealtimeTool) => {
            applyStreamTurnResult(turn, turn?.userText || '', fromRealtimeTool);
          },
          onAssistantDelta: delta => {
            assistantStreamBufRef.current += delta;
            setLastReplyText(assistantStreamBufRef.current);
          },
          onAssistantDone: text => {
            assistantStreamBufRef.current = '';
            if (text) setLastReplyText(text);
          },
          onSpeakingChange: speaking => {
            if (speaking) {
              setWalkPhase('speaking');
            } else {
              if (activeBriefingItemRef.current) {
                const doneItem = activeBriefingItemRef.current;
                activeBriefingItemRef.current = null;
                coordinatorRef.current?.finishSpeaking(doneItem.id);
                if (doneItem.id) updateQueueItemStatus(doneItem.id, { status: 'done' });
                syncCoordinatorUi();
              }
              if (streamClientRef.current?.isActive()) {
                setWalkPhase('listening');
                if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
                  scheduleCoordinatorTick(400);
                }
              } else {
                setWalkPhase('idle');
              }
            }
          },
          onBargeIn: (reason, txt) => {
            if (activeBriefingItemRef.current) {
              const interrupted = activeBriefingItemRef.current;
              activeBriefingItemRef.current = null;
              if (interrupted.id) updateQueueItemStatus(interrupted.id, { status: 'partial' });
              coordinatorRef.current?.markInterruptedUnresolved(interrupted, { byStopOnly: false });
              syncCoordinatorUi();
            }
            if (streamClientRef.current?.isActive()) {
              setWalkPhase('listening');
            }
            setLastActionBadge('🎙️ 已打断 · 正在听你说');
            postNativeVoiceDiag('stream_barge_in', `reason=${reason} txt=${String(txt || '').slice(0, 24)}`);
          },
          onIdleStandby: idleMs => {
            // Auto-silence standby after inactivity: release mic so AirPods return to Hi-Fi A2DP
            // music/video and immediately re-arm native Swift background proactive briefings!
            postNativeVoiceDiag('stream_idle_standby', `idleMs=${idleMs}`);
            setStreamConnecting(false);
            setStreamActiveLabel('');
            setLivePartialText('');
            setMicLevel(0);
            lastKeepAliveSigRef.current = '';
            setWalkPhase('idle');
            setLastActionBadge('⏸️ 暂未说话 · 已自动静音待命');
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
            if (walkOpenRef.current) {
              void syncNativeWalkKeepAlive(true, 'stream_idle_standby', { force: true });
            }
            if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
              scheduleCoordinatorTick(350);
            } else {
              notifyNativeBackgroundWakeDone();
            }
          },
          onDiag: (ev, detail) => {
            postNativeVoiceDiag(ev, detail);
          },
          onError: (msg, fatal) => {
            postNativeVoiceDiag('stream_error', `fatal=${fatal ? 1 : 0} msg=${msg.slice(0, 120)}`);
            setLastActionBadge(`⚠️ ${msg.slice(0, 32)}`);
            if (fatal) {
              setStreamConnecting(false);
              setStreamActiveLabel('');
              setLivePartialText('');
              lastKeepAliveSigRef.current = '';
              setWalkPhase('idle');
              if (walkOpenRef.current) {
                void syncNativeWalkKeepAlive(true, 'stream_fatal_error', { force: true });
              }
              if (!silentOnError) toast(`⚠️ ${msg}`);
            }
          },
          onClose: () => {
            setStreamConnecting(false);
            setStreamActiveLabel('');
            setLivePartialText('');
            setMicLevel(0);
            lastKeepAliveSigRef.current = '';
            if (walkPhaseRef.current !== 'idle') setWalkPhase('idle');
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
            if (walkOpenRef.current) {
              void syncNativeWalkKeepAlive(true, 'stream_close', { force: true });
            }
          },
        },
      });
    } catch (err: any) {
      setStreamConnecting(false);
      setStreamActiveLabel('');
      setLivePartialText('');
      lastKeepAliveSigRef.current = '';
      setWalkPhase('idle');
      postNativeVoiceDiag('stream_start_error', `err=${String(err?.message || 'unknown').slice(0, 120)}`);
      if (configRef.current?.prefs?.duckMusicMode !== false) {
        setWalkAudioSessionMode('ambient');
      }
      if (walkOpenRef.current) {
        void syncNativeWalkKeepAlive(true, 'stream_start_error', { force: true });
      }
      if (!silentOnError) {
        toast(err?.message || '无法开启实时流式通话');
      }
    }
  };

  const startWalkListening = async ({
    isAutoFollowUp = false,
    preferNativeFastReply = false,
    noSpeechTimeoutMs,
    silentOnNoMic = false,
  }: { isAutoFollowUp?: boolean; preferNativeFastReply?: boolean; noSpeechTimeoutMs?: number; silentOnNoMic?: boolean } = {}) => {
    if (!walkOpenRef.current) return;
    if (walkPhaseRef.current === 'transcribing' || walkPhaseRef.current === 'thinking' || walkPhaseRef.current === 'listening') {
      return;
    }
    const streamCap = resolveClientStreamCapability(configRef.current);
    const isHiddenBg = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    // On iOS native shell right after a proactive briefing (or reply spoken via Swift AVAudioPlayer with
    // `keepAudioSessionAfter: true`), Swift's AVAudioEngine is ALREADY warm (~120ms mic open) whereas
    // tearing down AVAudioSession to cold-boot WebKit getUserMedia takes 3.2-4.0s and misses "放行"!
    const useFastNativeReply = Boolean(preferNativeFastReply && isNativeIosShell());
    // Foreground interactive talk: use full-duplex live streaming (instant barge-in + auto-silence standby).
    // Background / Lock Screen / iOS post-briefing quick reply: use instant native Swift AVAudioEngine + /api/voice/stt!
    if (streamCap.supported && !isHiddenBg && !useFastNativeReply) {
      const idleMs = typeof noSpeechTimeoutMs === 'number' && noSpeechTimeoutMs >= 3000
        ? noSpeechTimeoutMs
        : (isAutoFollowUp ? 12_000 : 20_000);
      await startWalkVoiceStream({
        silentOnError: Boolean(isAutoFollowUp || silentOnNoMic),
        idleStandbyMs: idleMs,
      });
      return;
    }
    if (isAutoFollowUp) {
      const canListen = await canNativeAutoListenNow();
      if (!canListen) {
        if (configRef.current?.prefs?.duckMusicMode !== false) {
          setWalkAudioSessionMode('ambient');
        }
        return;
      }
    }
    const sttProvider = configRef.current.activeProfile?.stt?.provider || 'native';
    if (sttProvider === 'native') {
      startNativeWalkSpeech(isAutoFollowUp);
      return;
    }
    const effectiveAutoVad = isAutoFollowUp ? true : Boolean(configRef.current.prefs.autoVad);
    const effectiveNoSpeechMs =
      typeof noSpeechTimeoutMs === 'number'
        ? noSpeechTimeoutMs
        : isAutoFollowUp
          ? (aiTabActiveRef.current ? 14000 : 7000)
          : (effectiveAutoVad ? 14000 : 0);
    try {
      // Switch iOS Safari AudioSession BEFORE playing earcon or opening microphone.
      // Play the 170ms listen chime FIRST and wait 210ms so the chime is clearly heard AND
      // finishes before the mic/VAD arms (preventing speaker earcon bleed from false-triggering VAD!).
      setWalkAudioSessionMode('play-and-record');
      setWalkPhase('listening');
      playEarcon('listen');
      await new Promise(resolve => setTimeout(resolve, 210));
      if (!walkOpenRef.current || walkPhaseRef.current !== 'listening') {
        return;
      }
      await recorderRef.current!.start({
        autoVad: effectiveAutoVad,
        vadSilenceMs: configRef.current.prefs.vadSilenceMs || 900,
        noSpeechTimeoutMs: effectiveNoSpeechMs,
        onLevel: lvl => setMicLevel(lvl),
        onMicProbe: st => {
          postNativeVoiceDiag(
            'mic_probe',
            `frames=${st.frames} min=${st.minLvl} max=${st.maxLvl} floor=${st.noiseFloor} jsSpeech=${st.jsHadSpeech ? 1 : 0} dead=${st.deadTap ? 1 : 0}`,
          );
          if (st.deadTap && walkPhaseRef.current === 'listening') {
            setLastActionBadge('⚠️ 未收到麦克风音频流，请轻点圆球重试');
          }
        },
        onAutoStop: res => {
          void handleWalkWavReady(res, isAutoFollowUp);
        },
      });
      postNativeVoiceDiag('listen_started', `auto=${isAutoFollowUp ? 1 : 0} vad=${effectiveAutoVad ? 1 : 0} noSpeech=${effectiveNoSpeechMs}`);
    } catch (err: any) {
      setWalkPhase('idle');
      postNativeVoiceDiag('listen_start_error', `auto=${isAutoFollowUp ? 1 : 0} err=${String(err?.message || 'unknown').slice(0, 120)}`);
      if (configRef.current?.prefs?.duckMusicMode !== false) {
        setWalkAudioSessionMode('ambient');
      }
      if (!isAutoFollowUp && !silentOnNoMic) {
        toast(err?.message || '无法打开麦克风，请检查浏览器权限');
      } else {
        notifyNativeBackgroundWakeDone();
      }
    }
  };

  const toggleWalkMic = async () => {
    playerRef.current?.unlockAudio();
    if (streamClientRef.current?.isActive()) {
      if (
        walkPhaseRef.current === 'speaking'
        || walkPhaseRef.current === 'thinking'
        || streamClientRef.current.isSpeaking()
      ) {
        streamClientRef.current.bargeIn({ reason: 'manual_orb' });
        setWalkPhase('listening');
        toast('🎙️ 已打断，请直接说话');
        return;
      }
      userPausedHandsFreeRef.current = true;
      stopAllListening('manual_stream_pause');
      if (configRef.current?.prefs?.duckMusicMode !== false) {
        setWalkAudioSessionMode('ambient');
      }
      toast('⏸️ 已暂停实时通话，轻点圆麦随时重连');
      return;
    }
    // Instant Barge-in: tapping orb while speaking cuts off TTS immediately and starts listening!
    if (walkPhaseRef.current === 'speaking') {
      playerRef.current?.stop();
    }
    if (walkPhaseRef.current === 'listening') {
      if (recorderRef.current?.isRecording()) {
        const st = recorderRef.current.getLastStats();
        const res = await recorderRef.current.stopAsync();
        postNativeVoiceDiag(
          'manual_stop',
          `dur=${res?.durationMs ?? st.durMs} bytes=${res?.byteLength ?? 0} hadSpeech=${res?.hadSpeech ? 1 : 0} frames=${st.frames} max=${st.maxLvl} floor=${st.noiseFloor}`,
        );
        // Never discard real spoken audio (>900ms or speech detected) when user taps red orb manually!
        if (res && res.byteLength >= 1600 && (res.hadSpeech || st.jsHadSpeech || (res.durationMs || st.durMs) >= 900)) {
          void handleWalkWavReady({ ...res, hadSpeech: true, stopReason: 'manual_tap' }, false);
        } else {
          // Quick tap before speaking cleanly pauses hands-free listening
          userPausedHandsFreeRef.current = true;
          setMicLevel(0);
          setWalkPhase('idle');
          if (configRef.current?.prefs?.duckMusicMode !== false) {
            setWalkAudioSessionMode('ambient');
          }
          toast('⏸️ 已暂停聆听，轻点圆麦随时继续');
        }
      } else if (nativeRecRef.current) {
        try { nativeRecRef.current.stop(); } catch {}
      }
      return;
    }
    if (walkPhaseRef.current === 'transcribing' || walkPhaseRef.current === 'thinking') {
      return;
    }
    userPausedHandsFreeRef.current = false;
    await startWalkListening({ isAutoFollowUp: false });
  };

  const runBriefingTurn = async () => {
    playerRef.current?.stop();
    stopAllListening();
    await handleWalkUserText(
      getActiveVoiceLang() === 'en'
        ? 'Give me a status update on all pending approvals and running tasks'
        : '汇报一下当前所有电脑的待审批和任务进度',
    );
  };

  const handleClearPin = async (rejectAlso = false) => {
    if (rejectAlso && activePin) {
      await handleWalkUserText(getActiveVoiceLang() === 'en' ? 'reject' : '拒绝');
      return;
    }
    await apiCall('/api/voice/pin/clear', {
      method: 'POST',
      body: JSON.stringify({ sessionId: voiceSessionIdRef.current }),
    }).catch(() => {});
    setActivePin(null);
    scheduleCoordinatorTick(400);
  };

  const updatePrefPatch = async (patch: Partial<VoicePrefs>) => {
    const res = await apiCall('/api/voice/prefs', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data.config) {
      setConfig(prev => ({ ...prev, ...data.config }));
      (window as any).__dshVoiceConfig = data.config;
      window.dispatchEvent(new CustomEvent('dsh:voice-config', { detail: data.config }));
      toast('✅ 语音偏好已保存');
    } else {
      toast(`❌ ${data?.error || '保存失败'}`);
    }
  };

  const handleQuickSoundCheck = async () => {
    // Synchronously unlock iOS Safari / PWA Web Audio BEFORE any async fetch()
    playerRef.current?.unlockAudio();
    const prof = configRef.current.activeProfile || DEFAULT_CONFIG.activeProfile;
    const sampleLine = getActiveVoiceLang() === 'en'
      ? 'Hello, PocketAgents Walk Mode is ready. Put on your headphones and speak anytime.'
      : '你好，随行语音已就绪，戴上耳机随时说话。';
    setSoundChecking(true);
    setSoundCheckMsg(null);
    try {
      const useCloudTts = Boolean(prof.tts?.provider && prof.tts.provider !== 'native');
      if (useCloudTts) {
        const res = await apiCall('/api/voice/tts', {
          method: 'POST',
          body: JSON.stringify({ text: sampleLine, profileId: prof.id }),
        });
        const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
        if (!res.ok || !data?.ok) {
          const extraHint = prof.tts?.provider === 'volcengine_tts'
            ? '（若该火山密钥仅开了听写未开播报，可先把上方「播报」切为「手机自带免费」）'
            : '';
          const msg = `播报失败：${data?.error || '请检查密钥与权限'}${extraHint}`;
          setSoundCheckMsg({ ok: false, text: msg });
          toast(`❌ 播报失败：${data?.error || '请检查配置'}`);
          return;
        }
        if (data.useBrowserSpeech || !data.audioBase64) {
          void playerRef.current?.speakChunksProgressive([sampleLine], {
            useCloudTts: false,
            speechRate: configRef.current.prefs.speechRate || 1.0,
          });
          setSoundCheckMsg({ ok: true, text: '免费本机播报已开始（请确保手机未静音）' });
          return;
        }
        const played = await playerRef.current?.playAudioBase64(data.audioBase64, data.mimeType);
        if (!played) {
          setSoundCheckMsg({ ok: false, text: `云端音频已返回 (${data.latencyMs ?? 0}ms)，但手机拦截了播放，请检查静音键或再点一次试听` });
          return;
        }
        setSoundCheckMsg({ ok: true, text: `云端人声正常 (${data.latencyMs ?? 0}ms)` });
        return;
      }

      // Native TTS playback + optional brain connectivity check if a cloud brain is active
      void playerRef.current?.speakChunksProgressive([sampleLine], {
        useCloudTts: false,
        speechRate: configRef.current.prefs.speechRate || 1.0,
      });

      if (prof.brain?.provider && prof.brain.provider !== 'native') {
        const brainCred = configRef.current.credentials.find(c => c.id === prof.brain?.credId)
          || configRef.current.credentials.find(c => c.provider === prof.brain?.provider && c.active)
          || configRef.current.credentials.find(c => c.provider === prof.brain?.provider);
        if (brainCred) {
          const testRes = await apiCall('/api/voice/test', {
            method: 'POST',
            body: JSON.stringify({ credId: brainCred.id }),
          });
          const testData = await testRes.json().catch(() => ({ ok: false, error: `HTTP ${testRes.status}` }));
          if (testRes.ok && testData?.ok) {
            setSoundCheckMsg({ ok: true, text: `手机播报正常 · 大脑已连通 (${testData.latencyMs ?? 0}ms)` });
          } else {
            const msg = `手机已播报，但大脑测试失败：${testData?.error || '请检查密钥或模型名'}`;
            setSoundCheckMsg({ ok: false, text: msg });
            toast(`⚠️ 大脑异常：${testData?.error || '请检查配置'}`);
          }
          return;
        }
      }
      setSoundCheckMsg({ ok: true, text: '免费本机播报已开始（请确保手机未静音）' });
    } catch (err: any) {
      const msg = `试听异常：${err?.message || '网络失败'}`;
      setSoundCheckMsg({ ok: false, text: msg });
      toast(`❌ ${msg}`);
    } finally {
      setSoundChecking(false);
    }
  };

  const handleConfigChange = (next: VoiceConfigState) => {
    setConfig(next);
    (window as any).__dshVoiceConfig = next;
    window.dispatchEvent(new CustomEvent('dsh:voice-config', { detail: next }));
  };

  const runBenchTurn = async (textOverride?: string, sttMeta?: { latencyMs: number; wavKb: number; provider: string }) => {
    const input = String(textOverride ?? benchText).trim();
    if (!input) return;
    setBenchRunning(true);
    try {
      const snap = summarizeHubState((window as any).__dshLastHubState);
      const turnRes = await apiCall('/api/voice/turn', {
        method: 'POST',
        body: JSON.stringify({
          text: input,
          voiceSessionId: `bench_${voiceSessionIdRef.current}`,
          activeHostId: snap.activeHostId,
          activeSessionId: snap.activeSessionId,
          profileId: config.activeProfile.id,
          lang: getActiveVoiceLang(),
          dryRun: benchDryRun,
        }),
      });
      const turnData = await turnRes.json().catch(() => ({ ok: false, error: `HTTP ${turnRes.status}` }));

      let ttsData: any = null;
      if (turnData?.ok && turnData.spokenReply) {
        const ttsRes = await apiCall('/api/voice/tts', {
          method: 'POST',
          body: JSON.stringify({
            text: turnData.spokenChunks?.[0] || turnData.spokenReply,
            profileId: config.activeProfile.id,
          }),
        });
        ttsData = await ttsRes.json().catch(() => ({ ok: false }));
      }
      setBenchReport({
        stt: sttMeta || null,
        turn: turnData,
        tts: ttsData,
      });
    } finally {
      setBenchRunning(false);
    }
  };

  const toggleBenchVoiceCapture = async () => {
    if (benchRecording) {
      const rec = await recorderRef.current?.stopAsync();
      setBenchRecording(false);
      if (!rec) return;
      const wavKb = Math.max(1, Math.round(rec.byteLength / 1024));
      setBenchRunning(true);
      try {
        const sttRes = await apiCall('/api/voice/stt', {
          method: 'POST',
          body: JSON.stringify({
            audioBase64: rec.wavBase64,
            mimeType: 'audio/wav',
            profileId: config.activeProfile.id,
            lang: getActiveVoiceLang(),
          }),
        });
        const sttData = await sttRes.json().catch(() => ({ ok: false, error: `HTTP ${sttRes.status}` }));
        if (!sttData?.ok) {
          setBenchReport({ stt: { ok: false, error: sttData?.error || 'STT 失败', wavKb, latencyMs: sttData?.latencyMs || 0 } });
          setBenchRunning(false);
          return;
        }
        setBenchText(sttData.text || '');
        await runBenchTurn(sttData.text || '', {
          latencyMs: sttData.latencyMs || 0,
          wavKb,
          provider: `${sttData.provider}/${sttData.model || ''}`,
        });
      } catch (err: any) {
        setBenchReport({ stt: { ok: false, error: err?.message || '录音失败', wavKb } });
        setBenchRunning(false);
      }
      return;
    }
    if (config.activeProfile.stt?.provider === 'native') {
      toast('当前方案耳朵为手机自带免费；切换到云端听写即可测试 WAV 延迟');
      return;
    }
    try {
      setBenchRecording(true);
      await recorderRef.current!.start({ autoVad: false });
    } catch (err: any) {
      setBenchRecording(false);
      toast(err?.message || '无法打开麦克风');
    }
  };

  const activeProf = config.activeProfile || DEFAULT_CONFIG.activeProfile;
  const comboDiag = diagnoseVoiceCombination(config);
  const nativeShell = isNativeIosShell();
  const openLabFromWalk = (opts?: { view?: 'walk' | 'models' | 'add'; editCredId?: string }) => {
    setSoundCheckMsg(null);
    setLabEditCredId(opts?.editCredId || '');
    setLabInitialView(opts?.view || 'walk');
    setLabOpen(true);
    void refreshConfig(false);
  };
  const orbScale = walkPhase === 'listening' ? 1 + Math.min(0.16, micLevel * 0.22) : 1;
  const briefingLabel =
    config.prefs.proactiveBriefing === 'approvals'
      ? '仅审批播报'
      : config.prefs.proactiveBriefing === 'all'
        ? '审批与完成播报'
        : '手动播报';
  const detailMode = config.prefs.briefingDetail || 'detailed';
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
        : walkPhase === 'thinking' || walkPhase === 'transcribing'
          ? '边走边听 · 处理中…'
          : '边走边听 · 待命';
  const miniBarPreview =
    walkPhase === 'listening'
      ? (lastUserText || '说完自动发送 · 点右侧方块停止')
      : (lastReplyText || '轻点展开语音台');

  const statusMetaParts: string[] = [];
  if (walkPhase === 'idle') {
    statusMetaParts.push('就绪');
    if (nativeShell) statusMetaParts.push('后台常驻');
    if (wakeLocked) statusMetaParts.push('常亮');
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
  const cyclePlaybackSpeed = () => {
    const steps = [1.0, 1.25, 1.5, 1.75, 2.0, 0.75];
    const idx = steps.findIndex(s => Math.abs(s - currentSpeed) < 0.06);
    const nextRate = steps[(idx + 1) % steps.length];
    void applyPlaybackControl({ kind: 'set_speed', speechRate: nextRate });
    void updatePrefPatch({ speechRate: nextRate });
  };
  const aiMountNode =
    aiTabActive && typeof document !== 'undefined'
      ? document.getElementById('aiTabMount')
      : null;

  const walkCanvasEl = walkOpen && walkExpanded ? (
        <div
          id="walkModeOverlay"
          class={`walk-mode-overlay ${aiTabActive ? 'is-tab-docked' : ''} walk-phase-${walkPhase}`}
          role={aiTabActive ? 'region' : 'dialog'}
          aria-label="AI 语音中枢"
          onClick={() => {
            if (walkPrefsOpen) setWalkPrefsOpen(false);
            if (queueExpanded) setQueueExpanded(false);
          }}
        >
          {/* 顶部极简导航：左语速胶囊（或收起）· 中方案与状态 · 右配置+停止 */}
          <div class="walk-top-bar" onClick={e => e.stopPropagation()}>
            {aiTabActive ? (
              <button
                type="button"
                class="walk-speed-pill"
                id="walkSpeedPillBtn"
                title="点击切换播报语速（也可直接说「加速/慢一点」）"
                onClick={cyclePlaybackSpeed}
              >
                {`${currentSpeed}x`}
              </button>
            ) : (
              <button
                type="button"
                class="walk-circle-nav-btn"
                id="walkMinimizeBtn"
                aria-label="收起"
                title="收起至悬浮条（后台继续播报）"
                onClick={() => {
                  setWalkPrefsOpen(false);
                  setWalkExpanded(false);
                  toast('🎧 已收起至悬浮条，后台播报继续运行');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            )}

            <button
              type="button"
              class="walk-profile-trigger"
              onClick={() => openLabFromWalk()}
              title="点击切换语音配置"
            >
              <span class="walk-profile-title-row">
                <span class="walk-profile-name">{activeProf.name}</span>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
              <span class={`walk-profile-subline phase-${walkPhase}`}>
                <span class={`walk-status-dot phase-${walkPhase}`} />
                <span>{statusSubline}</span>
              </span>
            </button>

            <div class="walk-top-right-group">
              <button
                type="button"
                class="walk-circle-nav-btn"
                id="walkOpenLabBtn"
                aria-label="语音配置"
                title="语音配置"
                onClick={() => openLabFromWalk()}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
                  <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
                </svg>
              </button>
              <button
                type="button"
                class="walk-circle-nav-btn danger"
                id="walkExitBtn"
                aria-label="暂停并结束后台监听"
                title="结束后台监听"
                onClick={() => {
                  setWalkPrefsOpen(false);
                  setWalkExpanded(false);
                  setWalkOpen(false);
                  if (aiTabActive && typeof (window as any).switchTab === 'function') {
                    (window as any).switchTab('chats');
                  }
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
                  <line x1="12" y1="2" x2="12" y2="12" />
                </svg>
              </button>
            </div>
          </div>

          {/* 有序播报队列控制条（支持顺序播报、上一条/下一条/暂停/半截补播） */}
          {queueItems.length > 0 && (
            <div class="walk-queue-wrap" onClick={e => e.stopPropagation()}>
              <div class="walk-queue-bar">
                <button
                  type="button"
                  class="walk-queue-summary"
                  onClick={() => setQueueExpanded(v => !v)}
                >
                  <span>{`📋 队列 ${Math.max(1, queueCursor + 1)} / ${queueItems.length}`}</span>
                  {queuePaused && <span class="walk-queue-paused-tag">已暂停</span>}
                </button>
                <div class="walk-queue-btns">
                  <button
                    type="button"
                    class="walk-queue-btn"
                    title="上一条"
                    onClick={() => void applyPlaybackControl({ kind: 'queue_prev' })}
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    class="walk-queue-btn"
                    title={queuePaused ? '继续播报' : '暂停播报'}
                    onClick={() => void applyPlaybackControl({ kind: queuePaused ? 'queue_resume' : 'queue_pause' })}
                  >
                    {queuePaused ? '▶' : '⏸'}
                  </button>
                  <button
                    type="button"
                    class="walk-queue-btn"
                    title="下一条"
                    onClick={() => void applyPlaybackControl({ kind: 'queue_next' })}
                  >
                    ⏭
                  </button>
                </div>
              </div>
              {queueExpanded && (
                <div class="walk-queue-list">
                  {queueItems.map((it, idx) => (
                    <button
                      type="button"
                      key={it.id}
                      class={`walk-queue-item ${idx === queueCursor ? 'is-current' : ''} status-${it.status}`}
                      onClick={() => {
                        setQueueExpanded(false);
                        void replayQueueItemAt(idx, { prefixResume: it.status === 'partial' });
                      }}
                    >
                      <span class="walk-queue-idx">{`${idx + 1}.`}</span>
                      <span class="walk-queue-kind">{it.kind === 'approval' ? '🔔' : '✅'}</span>
                      <span class="walk-queue-title">{`${it.hostName} · ${it.title}`}</span>
                      <span class="walk-queue-st">
                        {it.status === 'playing'
                          ? '播报中'
                          : it.status === 'partial'
                            ? '待补播'
                            : it.status === 'done'
                              ? '已播'
                              : it.status === 'skipped'
                                ? '已跳过'
                                : '排队中'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 中央大留白无框字幕区（播报时轻点静音） */}
          <div
            class={`walk-stage ${(activeDraft || activePin || triageState) ? 'has-active-card' : ''}`}
            onClick={() => {
              if (walkPrefsOpen) {
                setWalkPrefsOpen(false);
                return;
              }
              if (walkPhase === 'speaking') {
                if (streamClientRef.current?.isActive()) {
                  streamClientRef.current.bargeIn();
                  setWalkPhase('listening');
                } else {
                  playerRef.current?.stop();
                  setWalkPhase('idle');
                }
                toast('🔇 已跳过当前播报');
              }
            }}
          >
            {!activeDraft && (
              <button
                type="button"
                class={`walk-status-strip ${hubSummary.approvals.length > 0 ? 'has-approvals' : ''}`}
                onClick={e => {
                  e.stopPropagation();
                  setWalkPrefsOpen(false);
                  void runBriefingTurn();
                }}
              >
                <span class={hubSummary.approvals.length > 0 ? 'walk-strip-amber' : ''}>
                  {`${hubSummary.approvals.length} 项待审批`}
                </span>
                <span class="walk-strip-sep">·</span>
                <span>{`${hubSummary.runningCount} 个任务运行中`}</span>
              </button>
            )}

            {!activeDraft && !activePin && comboDiag.shortBanner && (
              <button
                type="button"
                id="walkCompatBanner"
                class={`walk-compat-banner level-${comboDiag.level}`}
                onClick={e => {
                  e.stopPropagation();
                  setWalkPrefsOpen(false);
                  if (comboDiag.actionTarget === 'edit_stt' && comboDiag.editCredId) {
                    openLabFromWalk({ view: 'walk', editCredId: comboDiag.editCredId });
                  } else if (comboDiag.actionTarget === 'add_realtime') {
                    openLabFromWalk({ view: 'add' });
                  } else {
                    openLabFromWalk({ view: 'walk' });
                  }
                }}
              >
                <span class="walk-compat-text">{`⚠️ ${comboDiag.shortBanner}`}</span>
                {comboDiag.actionLabel && <span class="walk-compat-cta">{comboDiag.actionLabel}</span>}
              </button>
            )}

            {!activeDraft && !activePin && triageState && triageState.total > 0 && (
              <div class="walk-triage-card" id="walkTriageCard" onClick={e => e.stopPropagation()}>
                <div class="walk-triage-head">
                  <span class="walk-triage-title">
                    {triageState.paused
                      ? (getActiveVoiceLang() === 'en' ? '📋 Briefings Held for Later' : '📋 待播报已暂存')
                      : (getActiveVoiceLang() === 'en' ? '📋 Ready to Continue Briefings?' : '📋 有新播报待听，先听哪类？')}
                  </span>
                  <span class="walk-triage-counts">
                    {getActiveVoiceLang() === 'en'
                      ? `${triageState.approvals} approval${triageState.approvals === 1 ? '' : 's'} · ${triageState.completed} result${triageState.completed === 1 ? '' : 's'}`
                      : `${triageState.approvals} 审批 · ${triageState.completed} 结论`}
                  </span>
                </div>
                <div class="walk-triage-actions">
                  {triageState.approvals > 0 && (
                    <button
                      type="button"
                      class="walk-triage-btn primary"
                      onClick={() => void handleTriageDecision({ kind: 'approvals_first' }, { fromButton: true })}
                    >
                      {getActiveVoiceLang() === 'en' ? '🔔 Approvals First' : '🔔 先听审批'}
                    </button>
                  )}
                  {triageState.completed > 0 && (
                    <button
                      type="button"
                      class="walk-triage-btn"
                      onClick={() => void handleTriageDecision({ kind: 'completed_first' }, { fromButton: true })}
                    >
                      {getActiveVoiceLang() === 'en' ? '✅ Results First' : '✅ 先听结论'}
                    </button>
                  )}
                  <button
                    type="button"
                    class="walk-triage-btn"
                    onClick={() => void handleTriageDecision({ kind: 'continue_all' }, { fromButton: true })}
                  >
                    {getActiveVoiceLang() === 'en' ? '▶️ Continue All' : '▶️ 全部继续'}
                  </button>
                  {!triageState.paused && (
                    <button
                      type="button"
                      class="walk-triage-btn ghost"
                      onClick={() => void handleTriageDecision({ kind: 'defer' }, { fromButton: true })}
                    >
                      {getActiveVoiceLang() === 'en' ? '⏸ Later' : '⏸ 稍后'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 多轮校验新建任务核对卡（支持已有项目 & 新建工作区，可语音确认也可一键点按） */}
            {activeDraft && (
              <div class={`walk-draft-card ${activeDraft.status === 'awaiting_confirm' ? 'is-ready' : ''}`} id="walkDraftCard" onClick={e => e.stopPropagation()}>
                <div class="walk-draft-head">
                  <span>{activeDraft.status === 'awaiting_confirm' ? '📝 新建任务核对单 · 等待确认' : '📝 正在核对新建任务信息'}</span>
                  <span class="walk-draft-badge">
                    {activeDraft.createDir ? '✨ 新建工作区' : activeDraft.workspaceMode === 'existing' ? '📂 已有项目' : '待选目录'}
                  </span>
                </div>
                <div class="walk-draft-rows">
                  <div class="walk-draft-row">
                    <span class="walk-draft-k">电脑</span>
                    <span class={`walk-draft-v ${activeDraft.hostId ? 'ok' : 'pending'}`}>
                      {activeDraft.hostName || '🟡 待你指定（如 Air / mini）'}
                    </span>
                  </div>
                  <div class="walk-draft-row">
                    <span class="walk-draft-k">工作区</span>
                    <span class={`walk-draft-v ${activeDraft.cwd ? 'ok' : 'pending'}`}>
                      {activeDraft.workspaceLabel || '🟡 已有项目 或 说「新建工作区叫…」'}
                    </span>
                  </div>
                  <div class="walk-draft-row">
                    <span class="walk-draft-k">工具</span>
                    <span class="walk-draft-v ok">{activeDraft.harnessLabel || 'Antigravity'}</span>
                  </div>
                  <div class="walk-draft-row">
                    <span class="walk-draft-k">任务</span>
                    <span class={`walk-draft-v ${activeDraft.prompt ? 'ok' : 'pending'}`}>
                      {activeDraft.prompt || '🟡 待你说明要做什么'}
                    </span>
                  </div>
                </div>
                <div class="walk-draft-actions">
                  {activeDraft.status === 'awaiting_confirm' && (
                    <button
                      type="button"
                      class="walk-draft-btn-ok"
                      disabled={draftSubmitting}
                      onClick={() => void handleDraftCardAction('confirm')}
                    >
                      {draftSubmitting ? '创建中…' : '✅ 确认创建'}
                    </button>
                  )}
                  <button
                    type="button"
                    class="walk-draft-btn-cancel"
                    disabled={draftSubmitting}
                    onClick={() => void handleDraftCardAction('cancel')}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {activePin && (
              <div class="walk-pin-card" onClick={e => e.stopPropagation()}>
                <div class="walk-pin-head">
                  <span>高危操作语音确认码</span>
                  <span class="walk-pin-timer">{`${pinSecLeft}s 后过期`}</span>
                </div>
                <div class="walk-pin-digits">{activePin.pin.split('').join(' ')}</div>
                <div class="walk-pin-desc">
                  {`${activePin.summary || activePin.code} · 请念出上方 3 位数字放行，或说「拒绝」`}
                </div>
                <div class="walk-pin-actions">
                  <button type="button" class="walk-pin-btn-deny" onClick={() => void handleClearPin(true)}>
                    立即拒绝
                  </button>
                  <button type="button" class="walk-pin-btn-cancel" onClick={() => void handleClearPin(false)}>
                    取消弹窗
                  </button>
                </div>
              </div>
            )}

            <div class="walk-subtitle-box">
              {(livePartialText || lastUserText) && (
                <div class={`walk-user-line ${livePartialText ? 'is-live' : ''}`}>
                  {livePartialText ? `你（实时）：${livePartialText}` : `你：${lastUserText}`}
                </div>
              )}
              <div class={`walk-reply-line ${(isLongReply || activeDraft) ? 'compact' : ''}`}>{lastReplyText}</div>
              {(lastActionBadge || lastLatencyBadge) && (
                <div class="walk-meta-row">
                  {lastActionBadge && <span class="walk-action-tag">{lastActionBadge}</span>}
                  {lastLatencyBadge && <span class="walk-latency-tag">{lastLatencyBadge}</span>}
                </div>
              )}
              {walkReceipts.length > 0 && !activeDraft && (
                <div class="walk-receipt-log" aria-label="近期语音执行记录">
                  {walkReceipts.map(rc => (
                    <div key={rc.id} class={`walk-receipt-item ${rc.ok ? 'is-ok' : 'is-warn'}`}>
                      <span class="walk-receipt-time">{rc.time}</span>
                      <span class="walk-receipt-heard">{`「${rc.heard}」`}</span>
                      <span class="walk-receipt-badge">{rc.badge}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 底部对称三键控制台 + 可展开偏好胶囊 */}
          <div class="walk-orb-dock" onClick={e => e.stopPropagation()}>
            {walkTextInputOpen && (
              <div class="walk-text-composer" onClick={e => e.stopPropagation()}>
                <input
                  type="text"
                  class="walk-text-input"
                  placeholder="地铁/会议中不便说话时可直接发口令..."
                  value={walkTextDraft}
                  onInput={(e: any) => setWalkTextDraft(e.target.value)}
                  onKeyDown={(e: any) => {
                    if (e.key === 'Enter' && walkTextDraft.trim()) {
                      const t = walkTextDraft.trim();
                      setWalkTextDraft('');
                      void handleWalkUserText(t, null, null, true);
                    }
                  }}
                />
                <button
                  type="button"
                  class="walk-text-send"
                  onClick={() => {
                    if (!walkTextDraft.trim()) return;
                    const t = walkTextDraft.trim();
                    setWalkTextDraft('');
                    void handleWalkUserText(t, null, null, true);
                  }}
                >
                  发送
                </button>
              </div>
            )}
            <div class="walk-controls-row">
              <div class="walk-side-btn-wrap">
                <button
                  type="button"
                  id="walkKeyboardBtn"
                  class={`walk-side-btn ${walkTextInputOpen ? 'active' : ''}`}
                  aria-label="静音打字"
                  onClick={() => {
                    setWalkPrefsOpen(false);
                    setWalkTextInputOpen(v => {
                      const next = !v;
                      walkTextInputOpenRef.current = next;
                      if (next) {
                        userPausedHandsFreeRef.current = true;
                        if (walkPhaseRef.current === 'listening') stopAllListening();
                      }
                      return next;
                    });
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="3" />
                    <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M10 13h4" />
                  </svg>
                </button>
                <span class="walk-side-lbl">{walkTextInputOpen ? '收起打字' : '静音打字'}</span>
              </div>

              <div class={`walk-mic-ring phase-${walkPhase}`}>
                <button
                  type="button"
                  id="walkMicOrbBtn"
                  class={`walk-mic-orb phase-${walkPhase}`}
                  style={`transform: scale(${orbScale.toFixed(3)});`}
                  aria-label={walkPhase === 'listening' ? '停止说话并发送' : '开始说话'}
                  onClick={() => {
                    if (walkPrefsOpen) setWalkPrefsOpen(false);
                    void toggleWalkMic();
                  }}
                >
                  {streamConnecting ? (
                    <svg class="walk-orb-spinner" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                  ) : walkPhase === 'listening' ? (
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="6" y="6" width="12" height="12" rx="3" />
                    </svg>
                  ) : walkPhase === 'thinking' || walkPhase === 'transcribing' ? (
                    <svg class="walk-orb-spinner" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                  ) : (
                    <svg width="31" height="31" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="9" y="2" width="6" height="12" rx="3" />
                      <path d="M5 10a7 7 0 0 0 14 0" />
                      <path d="M12 17v5" />
                      <path d="M9 22h6" />
                    </svg>
                  )}
                </button>
              </div>

              <div class="walk-side-btn-wrap">
                <button
                  type="button"
                  id="walkBriefingBtn"
                  class="walk-side-btn"
                  aria-label="汇报进度"
                  onClick={() => {
                    setWalkPrefsOpen(false);
                    void runBriefingTurn();
                  }}
                >
                  {hubSummary.approvals.length > 0 && (
                    <span class="walk-side-badge">{hubSummary.approvals.length > 9 ? '9+' : hubSummary.approvals.length}</span>
                  )}
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="5 4 15 12 5 20 5 4" />
                    <line x1="19" y1="5" x2="19" y2="19" />
                  </svg>
                </button>
                <span class="walk-side-lbl">汇报进度</span>
              </div>
            </div>

            <div class={`walk-mic-caption phase-${walkPhase}`}>
              {streamConnecting
                ? '⏳ 正在并行连接实时语音通道与麦克风…'
                : streamActiveLabel
                ? (walkPhase === 'speaking'
                    ? `⚡ ${streamActiveLabel} · 开口即可随时插嘴打断`
                    : `⚡ ${streamActiveLabel} · 直接说话，边说边出字幕`)
                : walkPhase === 'listening'
                  ? (config.prefs.autoVad
                      ? `正在听你说…（音量 ${Math.round(micLevel * 100)}%）说完停顿自动发`
                      : `正在录音…（音量 ${Math.round(micLevel * 100)}%）轻点红色方块发送`)
                  : walkPhase === 'speaking'
                    ? '轻点圆麦随时插话 · 点字幕静音'
                    : walkPhase === 'transcribing' || walkPhase === 'thinking'
                      ? '正在处理你的语音指令…'
                      : (config.prefs.autoVad
                          ? '待命中 · 轻点圆麦开启免提连续对话'
                          : '轻点开始说话 · 戴耳机随时插话')}
            </div>

            <div class="walk-prefs-wrap">
              {walkPrefsOpen && (
                <div class="walk-prefs-drawer" role="region" aria-label="随行偏好设置">
                  <button
                    type="button"
                    id="walkBriefingDetailTile"
                    class={`walk-pref-tile full-span ${detailMode !== 'concise' ? 'on' : ''}`}
                    onClick={() => {
                      const order: Array<'detailed' | 'verbatim' | 'concise'> = ['detailed', 'verbatim', 'concise'];
                      const cur = (config.prefs.briefingDetail || 'detailed') as 'detailed' | 'verbatim' | 'concise';
                      const next = order[(order.indexOf(cur) + 1) % order.length];
                      void updatePrefPatch({ briefingDetail: next });
                    }}
                  >
                    <span class="walk-pref-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="4" y1="6" x2="20" y2="6" />
                        <line x1="4" y1="12" x2="18" y2="12" />
                        <line x1="4" y1="18" x2="14" y2="18" />
                      </svg>
                    </span>
                    <span class="walk-pref-copy">
                      <span class="walk-pref-t1">播报详略（点击切换）</span>
                      <span class="walk-pref-t2">
                        {detailMode === 'verbatim'
                          ? '原文精读 · 几乎不压缩，保留原话直读（最快）'
                          : detailMode === 'concise'
                            ? '极简一句 · 约 60–80 字快速摘要'
                            : '详细要点 · 约 140–280 字讲清结论与选项'}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class={`walk-pref-tile ${config.prefs.proactiveBriefing !== 'manual' ? 'on' : ''}`}
                    onClick={() => {
                      const order: Array<'approvals' | 'all' | 'manual'> = ['approvals', 'all', 'manual'];
                      const next = order[(order.indexOf(config.prefs.proactiveBriefing) + 1) % order.length];
                      void updatePrefPatch({ proactiveBriefing: next });
                    }}
                  >
                    <span class="walk-pref-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                      </svg>
                    </span>
                    <span class="walk-pref-copy">
                      <span class="walk-pref-t1">主动播报</span>
                      <span class="walk-pref-t2">
                        {config.prefs.proactiveBriefing === 'approvals'
                          ? '仅审批提醒'
                          : config.prefs.proactiveBriefing === 'all'
                            ? '审批与完成'
                            : '仅手动播报'}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class={`walk-pref-tile ${config.prefs.autoListenAfterBriefing ? 'on' : ''}`}
                    onClick={() => void updatePrefPatch({ autoListenAfterBriefing: !config.prefs.autoListenAfterBriefing })}
                  >
                    <span class="walk-pref-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                        <rect x="9" y="2" width="6" height="12" rx="3" />
                        <path d="M5 10a7 7 0 0 0 14 0" />
                      </svg>
                    </span>
                    <span class="walk-pref-copy">
                      <span class="walk-pref-t1">连续对话</span>
                      <span class="walk-pref-t2">{config.prefs.autoListenAfterBriefing ? '播完自动开麦' : '手动点开麦'}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class={`walk-pref-tile ${config.prefs.duckMusicMode ? 'on' : ''}`}
                    onClick={() => {
                      const nextDuck = !config.prefs.duckMusicMode;
                      setWalkAudioSessionMode(nextDuck ? 'ambient' : 'auto');
                      void updatePrefPatch({ duckMusicMode: nextDuck });
                    }}
                  >
                    <span class="walk-pref-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                    </span>
                    <span class="walk-pref-copy">
                      <span class="walk-pref-t1">听歌混音</span>
                      <span class="walk-pref-t2">{config.prefs.duckMusicMode ? '压低背景音乐' : '独占音频'}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class={`walk-pref-tile ${config.prefs.autoVad ? 'on' : ''}`}
                    onClick={() => void updatePrefPatch({ autoVad: !config.prefs.autoVad })}
                  >
                    <span class="walk-pref-ico">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M9 10v4M15 10v4" />
                      </svg>
                    </span>
                    <span class="walk-pref-copy">
                      <span class="walk-pref-t1">免提连续对话</span>
                      <span class="walk-pref-t2">{config.prefs.autoVad ? '说完自动发 · 播完继续听' : '手动点开始/结束'}</span>
                    </span>
                  </button>
                </div>
              )}

              <button
                type="button"
                id="walkPrefsToggleBtn"
                class={`walk-prefs-capsule ${walkPrefsOpen ? 'open' : ''}`}
                aria-expanded={walkPrefsOpen}
                onClick={() => {
                  setWalkTextInputOpen(false);
                  setWalkPrefsOpen(v => !v);
                }}
              >
                <span class="walk-prefs-left">
                  <span class="walk-prefs-dots" aria-hidden="true">
                    <i class={config.prefs.proactiveBriefing !== 'manual' ? '' : 'off'} />
                    <i class={config.prefs.autoListenAfterBriefing ? '' : 'off'} />
                    <i class={config.prefs.duckMusicMode ? '' : 'off'} />
                    <i class={config.prefs.autoVad ? '' : 'off'} />
                  </span>
                  <span class="walk-prefs-summary">{prefsSummaryText}</span>
                </span>
                <svg class="walk-prefs-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                  <path d="M18 15l-6-6-6 6" />
                </svg>
              </button>
            </div>
          </div>
        </div>
  ) : null;

  return (
    <Fragment>
      {/* 1. AI 语音中枢：在中间 AI Tab 时直接嵌入 #aiTabMount，否则全屏弹出 */}
      {walkCanvasEl && (aiMountNode ? createPortal(walkCanvasEl, aiMountNode) : walkCanvasEl)}

      {/* 1b. 收起态：Apple Music 式迷你悬浮语音条（边看对话/设置边听播报，点空白回到中间 AI Tab，右侧一键插话或关闭） */}
      {walkOpen && !walkExpanded && !aiTabActive && (
        <div
          id="walkMiniBar"
          class={`walk-mini-bar phase-${walkPhase} ${chatScreenOpen ? 'in-chat' : ''}`}
          role="region"
          aria-label="边走边听悬浮条"
        >
          <button
            type="button"
            class="walk-mini-main"
            id="walkMiniExpandBtn"
            onClick={() => {
              if (typeof (window as any).switchTab === 'function') {
                (window as any).switchTab('ai');
              } else {
                setWalkExpanded(true);
              }
            }}
            title="点击切回 AI 语音中枢"
          >
            <span class={`walk-mini-orb phase-${walkPhase}`} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
              </svg>
            </span>
            <span class="walk-mini-copy">
              <span class="walk-mini-title-row">
                <span class="walk-mini-title">{miniBarTitle}</span>
                {hubSummary.approvals.length > 0 && (
                  <span class="walk-mini-badge">{`${hubSummary.approvals.length} 待审批`}</span>
                )}
              </span>
              <span class="walk-mini-sub">{miniBarPreview}</span>
            </span>
          </button>

          <div class="walk-mini-actions">
            <button
              type="button"
              id="walkMiniMicBtn"
              class={`walk-mini-btn primary phase-${walkPhase}`}
              aria-label={walkPhase === 'speaking' ? '跳过播报' : walkPhase === 'listening' ? '停止说话并发送' : '开始说话'}
              title={walkPhase === 'speaking' ? '跳过当前播报' : walkPhase === 'listening' ? '停止并发送' : '直接说话'}
              onClick={e => {
                e.stopPropagation();
                if (walkPhase === 'speaking') {
                  playerRef.current?.stop();
                  setWalkPhase('idle');
                  toast('🔇 已跳过当前播报');
                } else {
                  void toggleWalkMic();
                }
              }}
            >
              {walkPhase === 'listening' ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="6" width="12" height="12" rx="3" />
                </svg>
              ) : walkPhase === 'speaking' ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0" />
                  <path d="M12 17v5" />
                </svg>
              )}
            </button>
            <button
              type="button"
              id="walkMiniEndBtn"
              class="walk-mini-btn end"
              aria-label="结束边走边听"
              title="结束边走边听"
              onClick={e => {
                e.stopPropagation();
                setWalkPrefsOpen(false);
                setWalkExpanded(false);
                setWalkOpen(false);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* 2. 独立拆出的 DeepSeek-Harness 风格 Provider 列表与默认路由配置抽屉 */}
      <VoiceProviderSheet
        open={labOpen}
        onClose={() => {
          setLabOpen(false);
          setLabEditCredId('');
        }}
        config={config}
        loadingCfg={loadingCfg}
        initialView={labInitialView}
        initialEditCredId={labEditCredId}
        onConfigChange={handleConfigChange}
        onUpdatePrefs={updatePrefPatch}
        onSoundCheck={handleQuickSoundCheck}
        onUnlockAudio={() => playerRef.current?.unlockAudio()}
        onPlayTestAudio={(b64, mime) => playerRef.current?.playAudioBase64(b64, mime) ?? Promise.resolve(false)}
        soundChecking={soundChecking}
        soundCheckMsg={soundCheckMsg}
        onClearSoundCheckMsg={() => setSoundCheckMsg(null)}
        onRunBenchTurn={() => runBenchTurn()}
        onToggleBenchVoice={toggleBenchVoiceCapture}
        benchDryRun={benchDryRun}
        onSetBenchDryRun={setBenchDryRun}
        benchText={benchText}
        onSetBenchText={setBenchText}
        benchRunning={benchRunning}
        benchRecording={benchRecording}
        benchReport={benchReport}
        apiCall={apiCall}
        toast={toast}
      />
    </Fragment>
  );
}
