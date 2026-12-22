import { useEffect, useRef } from 'preact/hooks';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';
import {
  WalkWavRecorder,
  bindWalkMediaSession,
  canNativeAutoListenNow,
  claimNativeBackgroundWakeForCloudTts,
  drainNativeSpokenBriefings,
  hasNativeZeroWebViewBackgroundBriefing,
  isNativeIosShell,
  notifyNativeBackgroundWakeDone,
  playEarcon,
  postNativeVoiceDiag,
  setWalkAudioSessionMode,
  setWalkBackgroundKeepAlive,
} from './walkAudio';
import {
  WalkStreamDictationSession,
  closePrewarmedVoiceStreamSocket,
  hasWarmDictationMic,
  prewarmDictationMic,
  prewarmVoiceStreamSocket,
  releaseWarmDictationMic,
} from './streamAudio';
import {
  isModelIdStreamingStt,
  resolveClientStreamCapability,
  resolveFeatureStageConfig,
} from './provider-routing.js';
import type { VoiceConfigState } from '../components/VoiceProviderSheet';
import {
  DEFAULT_CONFIG,
  apiCall,
  buildWalkNativeExtraOpts,
  getActiveVoiceLang,
  getVoiceAuthToken,
  summarizeHubState,
  toast,
} from './walkHelpers';
import type { WalkSessionBag } from './useWalkSessionContext';

export function useWalkWindowBridge(bag: WalkSessionBag) {
  const { walkOpen, walkExpanded, aiTabActive, config, walkPhase, activePin } = bag.state;
  const { setWalkOpen, setWalkExpanded, setAiTabActive, setChatScreenOpen, setLabOpen, setLabInitialView, setLabEditCredId, setConfig, setLoadingCfg, setSoundCheckMsg, setWalkPhase, setWakeLocked, setLastReplyText, setLastActionBadge, setActiveDraft, setTriageState, setActivePin, setPinSecLeft, setWalkPrefsOpen, setHubSummary, setBenchText, setLangTick } = bag.setters;
  const { recorderRef, streamClientRef, bargeInMonitorRef, playerRef, wakeRef, voiceSessionIdRef, seenApprovalsRef, seenCompletedRef, recentPushAgentsRef, focusedApprovalRef, focusedSessionRef, coordinatorRef, coordinatorTickTimerRef, activeBriefingItemRef, drainingBriefingRef, walkOpenRef, walkPhaseRef, aiTabActiveRef, walkTextInputOpenRef, userPausedHandsFreeRef, lastKeepAliveSigRef, keepAliveEpochRef, keepAlivePromiseRef, configRef, configLoadedRef } = bag.refs;
  const iosWebAudioWedgedUntilRef = useRef<number>(0);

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


  const refreshConfigInFlightRef = useRef<Promise<void> | null>(null);

  const refreshConfig = async (silent = false) => {
    const lastRole = (window as any).__dshLastHubState?.role;
    if (silent && lastRole !== 'admin' && lastRole !== 'member') {
      return;
    }
    if (refreshConfigInFlightRef.current) {
      return refreshConfigInFlightRef.current;
    }
    if (!silent) setLoadingCfg(true);
    const runPromise = (async () => {
      try {
        const res = await apiCall(`/api/voice/config?sessionId=${encodeURIComponent(voiceSessionIdRef.current)}`);
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) {
          let localMemberPrefs: Record<string, any> = {};
          if (lastRole === 'member' || data.memberSharedVoice) {
            try {
              const saved = JSON.parse(localStorage.getItem('dsh_member_voice_prefs') || 'null');
              if (saved && typeof saved === 'object') localMemberPrefs = saved;
            } catch { }
          }
          const next: VoiceConfigState = {
            storageMode: data.storageMode || 'memory',
            catalog: Array.isArray(data.catalog) ? data.catalog : [],
            credentials: Array.isArray(data.credentials) ? data.credentials : [],
            profiles: Array.isArray(data.profiles) && data.profiles.length ? data.profiles : DEFAULT_CONFIG.profiles,
            prefs: { ...DEFAULT_CONFIG.prefs, ...(data.prefs || {}), ...localMemberPrefs },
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
        if (refreshConfigInFlightRef.current === runPromise) {
          refreshConfigInFlightRef.current = null;
        }
      }
    })();
    refreshConfigInFlightRef.current = runPromise;
    return runPromise;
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
        const keepModeHint = reason === 'stream_start' && walkOpenRef.current
          ? (configRef.current?.prefs?.proactiveBriefing || 'approvals')
          : 'manual';
        await setWalkBackgroundKeepAlive(false, false, false, keepModeHint).catch(() => {});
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
    const isHiddenBg = reason === 'app_background' || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
    // When already entering background (`app_background`), keep `.playback` lightweight keepalive
    // instead of attempting forbidden background `.playAndRecord` cold-activation on iOS!
    const keepMicWarm = Boolean(cfg?.prefs?.autoListenAfterBriefing) && !isHiddenBg;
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
              void bag.actions.startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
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
            void bag.actions.startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
          }
        })();
      } else {
        aiTabActiveRef.current = false;
        setAiTabActive(false);
        setWalkExpanded(false);
        if (walkPhaseRef.current === 'listening' || streamClientRef.current?.isActive()) {
          bag.actions.stopAllListening('tab_leave');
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
      if ((window as any).__dshLastHubState?.role === 'member') return;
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
              ? (item.announcedBySiri
                ? `🎧 Siri 已播报待审批 ${code}`
                : `🔔 ${item.approval?.slot ? `${item.approval.slot}号` : '后台已播'}待审批 ${code}`)
              : `✅ 后台已播报${item.summarizedByBrain ? ' · AI 摘要' : ''}`,
          );
        }
        if (!item.announcedBySiri && spokenAt > latestFreshSpokenAt && (kind === 'approval' || kind === 'completed')) {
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
        void bag.actions.startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
      }
      return true;
    };
    (window as any).__dshOnNativeBackgroundBriefingsSynced = (items: any[]) =>
      applyNativeSpokenBriefings(items, { triggerAutoListen: true });
    let fgResumeTimer: any = null;
    const clearFgResumeTimer = () => {
      if (fgResumeTimer) {
        clearTimeout(fgResumeTimer);
        fgResumeTimer = null;
      }
    };
    const onVisSyncNative = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        clearFgResumeTimer();
        // User swiped to another app / Lock Screen:
        // 1) If live streaming is open, release WebKit getUserMedia so Bluetooth stays Hi-Fi A2DP stereo.
        // 2) UNCONDITIONALLY arm native Swift background keep-alive whenever Walk Mode is open — even if
        //    streaming had already entered standby or paused on tab_leave — so APNs background voice briefings
        //    ALWAYS fire instead of silently falling through to banner-only!
        if (walkOpenRef.current) {
          if (streamClientRef.current?.isActive()) {
            postNativeVoiceDiag('stream_bg_auto_standby', `phase=${walkPhaseRef.current}`);
            bag.actions.stopAllListening('app_background', { skipRearmKeepAlive: true });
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
        // Returning to foreground on the AI Walk tab: if user never said "退下" / paused manually,
        // automatically resume hands-free streaming (which drops to zero-traffic local VAD standby if silent)
        // so the user never has to tap the mic orb just because the phone locked briefly!
        // On iOS native shell, give UIApplication + CoreAudio 650ms to finish transitioning
        // `background -> inactive -> active` (and abort any in-flight APNs briefing) before connecting WS + mic.
        if (
          aiTabActiveRef.current
          && walkOpenRef.current
          && !userPausedHandsFreeRef.current
          && !walkTextInputOpenRef.current
          && configRef.current?.prefs?.autoVad
          && walkPhaseRef.current === 'idle'
          && !streamClientRef.current?.isActive()
        ) {
          const cap = resolveClientStreamCapability(configRef.current);
          if (cap.supported) {
            clearFgResumeTimer();
            const settleMs = isNativeIosShell() ? 650 : 260;
            fgResumeTimer = setTimeout(() => {
              fgResumeTimer = null;
              if (
                typeof document !== 'undefined'
                && document.visibilityState === 'visible'
                && aiTabActiveRef.current
                && walkOpenRef.current
                && !userPausedHandsFreeRef.current
                && !walkTextInputOpenRef.current
                && walkPhaseRef.current === 'idle'
                && !streamClientRef.current?.isActive()
              ) {
                void bag.actions.startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
              }
            }, settleMs);
          }
        }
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
              { isUserBusy: bag.actions.isUserBusyForBriefing() },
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
              { isUserBusy: bag.actions.isUserBusyForBriefing() },
            );
            directEnqueued = true;
          }
        }
      }

      if (directEnqueued) {
        bag.actions.syncCoordinatorUi();
        bag.actions.scheduleCoordinatorTick(60);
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
      const settleMs = isNativeIosShell() ? 650 : 260;
      setTimeout(() => {
        if (
          walkOpenRef.current
          && walkPhaseRef.current === 'idle'
          && (typeof document === 'undefined' || document.visibilityState === 'visible')
        ) {
          void bag.actions.startWalkListening({ isAutoFollowUp: false });
        }
      }, settleMs);
      return true;
    };

    // Independent Chat Read-Aloud TTS helpers: ALWAYS check `chatTtsTarget` (independent of Walk Mode!)
    const resolveChatTtsStageOverride = () => {
      const cfg = configRef.current;
      const ttsTarget = String(cfg?.prefs?.chatTtsTarget || (cfg?.prefs?.useByokForChatTts ? 'follow_walk' : 'native'));
      return resolveFeatureStageConfig(ttsTarget, 'tts', cfg?.activeProfile, cfg?.credentials || []);
    };
    (window as any).__dshVoiceByokCanSpeak = () => Boolean(resolveChatTtsStageOverride());
    (window as any).__dshVoiceByokSpeak = async (
      text: string,
      onDone?: () => void,
      opts?: { rate?: number },
    ) => {
      // Unlock audio synchronously inside the user tap gesture BEFORE any async await
      playerRef.current?.unlockAudio();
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
      const requestedRate = Number(opts?.rate);
      const effectiveRate = Number.isFinite(requestedRate) && requestedRate > 0
        ? Math.max(0.75, Math.min(3.0, requestedRate))
        : (cfg.prefs.speechRate || 1.0);
      await playerRef.current!.speakChunksProgressive(chunks, {
        useCloudTts: true,
        allowNativeFallback: false,
        speechRate: effectiveRate,
        preferHtmlAudio: true,
        fetchTts: async (chunk, signal, liveRate) => {
          const r = await apiCall('/api/voice/tts', {
            method: 'POST',
            signal,
            body: JSON.stringify({
              text: chunk,
              profileId: cfg.activeProfile.id,
              stageOverride,
              speed: liveRate,
            }),
          });
          return r.json().catch(() => ({ ok: false }));
        },
        onCloudTtsError: (errMsg: string) => {
          const isAuthOrConfig = /401|403|404|unauthorized|forbidden|invalid|api.?key|未找到|余额|quota|开通|permission/i.test(String(errMsg || ''));
          if (isAuthOrConfig) {
            toast(`⚠️ 云端语音合成失败：${String(errMsg).slice(0, 64)}`);
          } else {
            toast('⚠️ 云端语音合成偶发波动，已自动跳过该句（未混入机器音）');
          }
        },
        onStateChange: playing => {
          if (!playing) onDone?.();
        },
      });
      return true;
    };
    (window as any).__dshVoiceByokSetRate = (rate: number) => {
      const player = playerRef.current;
      if (!player) return false;
      player.setPlaybackRate(rate);
      return player.canChangeRateLive();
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
      prewarmMic: () => {
        const st = resolveChatSttStageOverride();
        if (!st || !isChatSttStreamingModel(st)) return;
        prewarmVoiceStreamSocket(getVoiceAuthToken());
        // Only pre-warm mic when Walk Mode is not actively holding the AI tab / Swift keepalive
        if (aiTabActiveRef.current || lastKeepAliveSigRef.current) return;
        setWalkAudioSessionMode('play-and-record');
        prewarmDictationMic(() => {
          if (configRef.current?.prefs?.duckMusicMode !== false) {
            setWalkAudioSessionMode('ambient');
          }
          if (walkOpenRef.current && walkPhaseRef.current === 'idle' && isNativeIosShell()) {
            void syncNativeWalkKeepAlive(true, 'chat_warm_mic_released', { force: true });
          }
        });
      },
      hasWarmMic: () => hasWarmDictationMic(),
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
        onModeSwitch,
        onError,
      }: {
        onLevel?: (lvl: number) => void;
        onMicReady?: (info: { micMs: number }) => void;
        onPartial?: (text: string) => void;
        onModeSwitch?: (info: { isStreaming: boolean }) => void;
        onError?: (err: string) => void;
      } = {}) => {
        const stageOverride = resolveChatSttStageOverride();
        const webAudioWedgedOnIos = isNativeIosShell() && Date.now() < iosWebAudioWedgedUntilRef.current;
        const useStreaming = Boolean(
          stageOverride
          && !webAudioWedgedOnIos
          && isChatSttStreamingModel(stageOverride)
          && (typeof document === 'undefined' || document.visibilityState !== 'hidden'),
        );

        if (useStreaming && stageOverride) {
          const cfg = configRef.current;
          // Only tear down native Swift keep-alive when it is ACTUALLY armed (`lastKeepAliveSigRef.current`),
          // avoiding repeated ~2.7s CoreAudio cold-reboots across consecutive chat turns when Walk Mode is idle!
          const needsNativeKeepAliveRelease = isNativeIosShell()
            && Boolean(lastKeepAliveSigRef.current);
          // Keep dictation mic warm for 90s on Chat/Triage screens even if Walk Mode is open in another tab;
          // backgrounding (`app_background`) or switching to AI tab immediately releases warm mic & re-arms keep-alive.
          const keepWarmMicAfterTurn = !aiTabActiveRef.current;
          const restoreAmbient = () => {
            if (configRef.current?.prefs?.duckMusicMode !== false) {
              setWalkAudioSessionMode('ambient');
            }
          };
          const rearmWalkKeepAliveIfIdle = (reason: string) => {
            if (walkOpenRef.current && walkPhaseRef.current === 'idle' && isNativeIosShell()) {
              void syncNativeWalkKeepAlive(true, reason, { force: true });
            }
          };
          const restoreAmbientAndKeepAlive = (deferredAmbient = false) => {
            if (!deferredAmbient) {
              restoreAmbient();
              rearmWalkKeepAliveIfIdle('chat_stt_done');
            }
          };

          let sessionCancelled = false;
          let sessionStopped = false;
          let nativeFallbackRec: WalkWavRecorder | null = null;
          let nativeFallbackReady = false;
          let nativeFallbackStartP: Promise<void> | null = null;

          const streamSess = new WalkStreamDictationSession({
            authToken: getVoiceAuthToken(),
            profileId: cfg?.activeProfile?.id || '',
            lang: getActiveVoiceLang(),
            sttOverride: stageOverride,
            keepWarmMic: keepWarmMicAfterTurn,
            onWarmMicReleased: () => {
              restoreAmbient();
              rearmWalkKeepAliveIfIdle('chat_warm_mic_released');
            },
            beforeMicStart: needsNativeKeepAliveRelease
              ? async () => syncNativeWalkKeepAlive(false, 'chat_stt_start')
              : undefined,
            onStallResetNativeSession: isNativeIosShell()
              ? async () => syncNativeWalkKeepAlive(false, 'chat_stt_stall_recover', { force: true })
              : undefined,
            onMicCaptureUnavailable: reason => {
              if (sessionCancelled || sessionStopped) return;
              if (isNativeIosShell()) {
                // WKWebView WebAudio GPUProcess wedged with 0 PCM frames: bypass WebKit audio completely
                // and record natively via Swift AVAudioEngine (`WalkWavRecorder` -> `/api/voice/stt`)!
                iosWebAudioWedgedUntilRef.current = Date.now() + 180_000;
                postNativeVoiceDiag('dictation_fallback_native_rec', `reason=${reason}`);
                try { onModeSwitch?.({ isStreaming: false }); } catch {}
                const rec = new WalkWavRecorder();
                nativeFallbackRec = rec;
                const tFallback = Date.now();
                nativeFallbackStartP = rec
                  .start({ autoVad: false, maxDurationMs: 60000, onLevel })
                  .then(() => {
                    if (sessionCancelled || sessionStopped) {
                      try { rec.stop(); } catch {}
                      return;
                    }
                    nativeFallbackReady = true;
                    try { onMicReady?.({ micMs: Math.max(0, Date.now() - tFallback) }); } catch {}
                  })
                  .catch((err: any) => {
                    nativeFallbackRec = null;
                    postNativeVoiceDiag('dictation_fallback_native_fail', String(err?.message || err || 'native_rec_failed'));
                    if (!sessionCancelled && !sessionStopped) {
                      try { onError?.('🎙️ 麦克风启动受阻，请划掉重开 App 后再试'); } catch {}
                    }
                  });
              } else {
                try { onError?.('🎙️ 麦克风暂无声音信号，请重开页面或检查麦克风占用'); } catch {}
              }
            },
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
              sessionCancelled = true;
              sessionStopped = true;
              streamSess.cancel();
              if (nativeFallbackRec) {
                try { nativeFallbackRec.stop(); } catch {}
                nativeFallbackRec = null;
              }
              restoreAmbientAndKeepAlive(false);
            },
            stopAndTranscribe: async ({ tailGraceMs = 180 }: { tailGraceMs?: number } = {}) => {
              sessionStopped = true;
              if (nativeFallbackRec || nativeFallbackStartP) {
                if (nativeFallbackStartP) {
                  await nativeFallbackStartP.catch(() => {});
                }
                const rec = nativeFallbackRec;
                nativeFallbackRec = null;
                if (sessionCancelled || !rec || !nativeFallbackReady) {
                  try { rec?.stop(); } catch {}
                  restoreAmbientAndKeepAlive(false);
                  return { ok: true, text: '', silence: true, tooShort: true };
                }
                if (tailGraceMs > 0) {
                  await new Promise(resolve => setTimeout(resolve, Math.min(tailGraceMs, 150)));
                }
                const wav = await rec.stopAsync().catch(() => null);
                restoreAmbientAndKeepAlive(false);
                if (!wav || wav.byteLength < 1200) {
                  return { ok: true, text: '', silence: true, tooShort: true };
                }
                return postCloudSttWithRetry(wav.wavBase64, stageOverride);
              }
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

    // Initial background sync once authenticated as Admin or Shared Member
    let voiceBootSyncedRole = '';
    const tryBootRefresh = () => {
      const role = String((window as any).__dshLastHubState?.role || '');
      if (role !== 'admin' && role !== 'member') return;
      if (voiceBootSyncedRole === role) return;
      voiceBootSyncedRole = role;
      if (role === 'member') {
        setLabOpen(false);
      }
      void refreshConfig(true);
    };
    const onHubStateForVoice = (ev: any) => {
      const role = String(ev?.detail?.role || (window as any).__dshLastHubState?.role || '');
      if (role === 'admin' || role === 'member') {
        tryBootRefresh();
      } else if (!role) {
        voiceBootSyncedRole = '';
        configLoadedRef.current = false;
        configRef.current = DEFAULT_CONFIG;
        setConfig(DEFAULT_CONFIG);
        setWalkOpen(false);
        setWalkExpanded(false);
        setLabOpen(false);
      }
    };
    window.addEventListener('dsh:hub-state', onHubStateForVoice);
    const initTimer = setTimeout(() => {
      tryBootRefresh();
    }, 150);

    return () => {
      clearTimeout(initTimer);
      window.removeEventListener('dsh:hub-state', onHubStateForVoice);
      clearFgResumeTimer();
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
      bag.actions.stopAllListening('walk_close', { skipRearmKeepAlive: true });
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
      onToggleListen: () => { void bag.actions.toggleWalkMic(); },
      onNextBriefing: () => { void bag.actions.runBriefingTurn(); },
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
    const walkBusy = Boolean(
      streamClientRef.current?.isActive()
      || walkPhase === 'listening'
      || walkPhase === 'speaking'
      || walkPhaseRef.current === 'listening'
      || walkPhaseRef.current === 'speaking',
    );
    try {
      (window as any).__dshWalkActiveTurn = walkBusy;
    } catch { }
    if (!walkOpen) return;
    if (walkBusy) return;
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

  // Restore Walk Mode's native keepalive cleanly once foreground video playback finishes or closes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onVideoEnded = () => {
      if (!walkOpenRef.current) return;
      if (streamClientRef.current?.isActive() || walkPhaseRef.current === 'listening' || walkPhaseRef.current === 'speaking') {
        return;
      }
      void syncNativeWalkKeepAlive(true, 'video_ended', { force: true });
    };
    window.addEventListener('dsh-video-playback-ended', onVideoEnded);
    return () => {
      window.removeEventListener('dsh-video-playback-ended', onVideoEnded);
    };
  }, []);


  Object.assign(bag.actions, {
    refreshConfig,
    syncNativeWalkKeepAlive,
  });
}
