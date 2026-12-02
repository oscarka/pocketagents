import { useEffect, useRef, useState } from 'preact/hooks';
import { getLangPref } from '../utils/i18n.js';
import {
  WalkBargeInMonitor,
  WalkSpeechPlayer,
  WalkWakeLockManager,
  WalkWavRecorder,
} from './walkAudio';
import { VoiceBriefingCoordinator } from './briefingCoordinator.js';
import { WalkVoiceStreamClient } from './streamAudio';
import type { VoiceConfigState } from '../components/VoiceProviderSheet';
import {
  DEFAULT_CONFIG,
  summarizeHubState,
  type BroadcastQueueItem,
  type DraftCard,
  type PinChallenge,
  type WalkPhase,
  type WalkReceiptItem,
  type WalkTriageState,
} from './walkHelpers';

export interface WalkActionsBag {
  refreshConfig: (silent?: boolean) => Promise<void>;
  syncNativeWalkKeepAlive: (active: boolean, reason: string, opts?: { force?: boolean }) => Promise<boolean>;
  syncQueueState: (nextList: BroadcastQueueItem[], nextCursor?: number) => void;
  updateQueueItemStatus: (itemId: string, patch: Partial<BroadcastQueueItem>) => void;
  replayQueueItemAt: (idx: number, opts?: { prefixResume?: boolean }) => Promise<void>;
  applyPlaybackControl: (ctrl: { kind: string; speechRate?: number; spokenReply?: string }) => Promise<void>;
  handleDraftCardAction: (action: 'confirm' | 'cancel') => Promise<void>;
  syncCoordinatorUi: () => void;
  isUserBusyForBriefing: () => boolean;
  reconcileBriefingInbox: (extra?: any) => any;
  scheduleCoordinatorTick: (delayMs?: number) => void;
  speakTriagePrompt: (promptText: string, opts?: any) => Promise<void>;
  speakBriefingItem: (nextItem: any, opts?: { spokenPrefix?: string }) => Promise<void>;
  runBriefingCoordinatorTick: () => Promise<void>;
  handleTriageDecision: (decision: any, opts?: any) => Promise<void>;
  stopAllListening: (reason?: string, opts?: { skipRearmKeepAlive?: boolean }) => void;
  handleVerifiedBargeInCandidate: (rec: { wavBase64: string; byteLength: number }) => Promise<void>;
  speakWalkReply: (replyText: string, chunks?: string[], opts?: any) => Promise<void>;
  handleWalkUserText: (text: string, sttLatencyMs?: number | null, sttProvider?: string | null, fromTextComposer?: boolean) => Promise<void>;
  handleWalkWavReady: (wavBase64: string, byteLength: number) => Promise<void>;
  startNativeWalkSpeech: (isAutoFollowUp?: boolean) => void;
  applyStreamTurnResult: (data: any, heardText?: string, fromRealtimeTool?: boolean) => void;
  startWalkVoiceStream: (opts?: any) => Promise<boolean>;
  startWalkListening: (opts?: any) => Promise<void>;
  toggleWalkMic: () => Promise<void>;
  runBriefingTurn: () => Promise<void>;
  handleClearPin: (rejectAlso?: boolean) => Promise<void>;
  updatePrefPatch: (patch: any) => Promise<void>;
  handleQuickSoundCheck: () => Promise<void>;
  handleConfigChange: (next: VoiceConfigState) => void;
  runBenchTurn: (textOverride?: string, sttMeta?: { latencyMs: number; wavKb: number; provider: string }) => Promise<void>;
  toggleBenchVoiceCapture: () => Promise<void>;
  openLabFromWalk: (opts?: { view?: 'walk' | 'models' | 'add'; editCredId?: string }) => void;
}

export function useWalkSessionState() {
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
  const [walkPhase, setWalkPhaseState] = useState<WalkPhase>('idle');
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
  const [walkReceipts, setWalkReceipts] = useState<WalkReceiptItem[]>([]);
  const [activeDraft, setActiveDraftState] = useState<DraftCard | null>(null);
  const [draftSubmitting, setDraftSubmitting] = useState(false);
  const [queueItems, setQueueItems] = useState<BroadcastQueueItem[]>([]);
  const [queueCursor, setQueueCursor] = useState(-1);
  const [queuePaused, setQueuePaused] = useState(false);
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [triageState, setTriageState] = useState<WalkTriageState | null>(null);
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
  const actionsRef = useRef<WalkActionsBag>({} as WalkActionsBag);

  // Synchronous ref + state updaters so async post-TTS transitions (e.g. speakWalkReply -> startWalkListening)
  // NEVER observe a stale 'speaking' phase, stale walkOpen flag, or stale draft/PIN lock!
  const setWalkOpen = (next: boolean) => {
    walkOpenRef.current = next;
    setWalkOpenState(next);
  };
  const setWalkPhase = (next: WalkPhase) => {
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

  return {
    state: {
      walkOpen, walkExpanded, aiTabActive, chatScreenOpen, labOpen, labInitialView, labEditCredId,
      config, loadingCfg, soundChecking, soundCheckMsg, walkPhase, micLevel, wakeLocked,
      lastUserText, livePartialText, streamActiveLabel, streamConnecting, lastReplyText,
      lastActionBadge, lastLatencyBadge, walkReceipts, activeDraft, draftSubmitting,
      queueItems, queueCursor, queuePaused, queueExpanded, triageState, activePin, pinSecLeft,
      walkTextInputOpen, walkTextDraft, walkPrefsOpen, hubSummary,
      benchDryRun, benchText, benchRunning, benchRecording, benchReport,
    },
    setters: {
      setWalkOpen, setWalkOpenState, setWalkExpanded, setAiTabActive, setChatScreenOpen,
      setLabOpen, setLabInitialView, setLabEditCredId, setConfig, setLoadingCfg,
      setSoundChecking, setSoundCheckMsg, setWalkPhase, setWalkPhaseState, setMicLevel,
      setWakeLocked, setLastUserText, setLivePartialText, setStreamActiveLabel,
      setStreamConnecting, setLastReplyText, setLastActionBadge, setLastLatencyBadge,
      setWalkReceipts, setActiveDraft, setActiveDraftState, setDraftSubmitting,
      setQueueItems, setQueueCursor, setQueuePaused, setQueueExpanded, setTriageState,
      setActivePin, setActivePinState, setPinSecLeft, setWalkTextInputOpen, setWalkTextDraft,
      setWalkPrefsOpen, setHubSummary, setBenchDryRun, setBenchText, setBenchRunning,
      setBenchRecording, setBenchReport, setLangTick,
    },
    refs: {
      recorderRef, streamClientRef, assistantStreamBufRef, bargeInMonitorRef, playerRef,
      wakeRef, nativeRecRef, activeSpeakingTextRef, bargeInTriggeredRef, bargeInVerifyingRef,
      voiceSessionIdRef, seenApprovalsRef, seenCompletedRef, recentPushAgentsRef,
      focusedApprovalRef, focusedSessionRef, coordinatorRef, coordinatorTickTimerRef,
      activeBriefingItemRef, queueItemsRef, queueCursorRef, queuePausedRef, activeQueueItemIdRef,
      drainingBriefingRef, activeDraftRef, activePinRef, walkOpenRef, walkPhaseRef,
      aiTabActiveRef, walkTextInputOpenRef, userPausedHandsFreeRef, lastKeepAliveSigRef,
      keepAliveEpochRef, keepAlivePromiseRef, configRef, configLoadedRef,
    },
    actions: actionsRef.current,
  };
}

export type WalkSessionBag = ReturnType<typeof useWalkSessionState>;
