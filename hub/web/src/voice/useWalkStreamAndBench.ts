import { parseTriageDecision } from './briefingCoordinator.js';
import {
  canNativeAutoListenNow,
  isNativeIosShell,
  notifyNativeBackgroundWakeDone,
  playEarcon,
  postNativeVoiceDiag,
  setWalkAudioSessionMode,
} from './walkAudio';
import { resolveClientStreamCapability } from './provider-routing.js';
import type { VoiceConfigState, VoicePrefs } from '../components/VoiceProviderSheet';
import {
  DEFAULT_CONFIG,
  apiCall,
  getActiveVoiceLang,
  getVoiceAuthToken,
  summarizeHubState,
  toast,
} from './walkHelpers';
import type { WalkSessionBag } from './useWalkSessionContext';

export function useWalkStreamAndBench(bag: WalkSessionBag) {
  const { config, activePin, benchDryRun, benchText, benchRecording } = bag.state;
  const { setLabOpen, setLabInitialView, setLabEditCredId, setConfig, setSoundChecking, setSoundCheckMsg, setWalkPhase, setMicLevel, setLastUserText, setLivePartialText, setStreamActiveLabel, setStreamConnecting, setLastReplyText, setLastActionBadge, setLastLatencyBadge, setWalkReceipts, setActiveDraft, setActivePin, setBenchText, setBenchRunning, setBenchRecording, setBenchReport } = bag.setters;
  const { recorderRef, streamClientRef, assistantStreamBufRef, playerRef, nativeRecRef, voiceSessionIdRef, focusedApprovalRef, focusedSessionRef, coordinatorRef, activeBriefingItemRef, walkOpenRef, walkPhaseRef, aiTabActiveRef, userPausedHandsFreeRef, lastKeepAliveSigRef, configRef } = bag.refs;

  const applyStreamTurnResult = (data: any, heardText = '', fromRealtimeTool = false) => {
    if (!data) return;
    if (!data.ok) {
      const activeLang = getActiveVoiceLang();
      const errMsg = String(
        data.spokenReply
        || data.error
        || (activeLang === 'en' ? 'Voice brain request failed. Check API key and network.' : '语音大脑调用失败，请检查密钥与网络'),
      ).trim();
      setLastReplyText(errMsg);
      setLastActionBadge('❌ 调用失败');
      playEarcon('alert');
      if (streamClientRef.current?.isActive()) {
        setWalkPhase('listening');
      } else {
        setWalkPhase('idle');
      }
      return;
    }
    const clean = String(heardText || data.userText || '').trim();

    // 0ms Streaming Triage Decision fast-path
    if (data.fastPath === 'triage_decision' && data.triageDecision) {
      void bag.actions.handleTriageDecision(data.triageDecision, { heardLabel: clean });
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
        bag.actions.reconcileBriefingInbox({ handledApprovalKeys: new Set([`${handledHost}:${handledCode}`]) });
      }
      if (
        activeBriefingItemRef.current?.kind === 'approval'
        && (!handledCode || String(activeBriefingItemRef.current.code || '').toUpperCase() === handledCode)
      ) {
        coordinatorRef.current?.finishSpeaking(activeBriefingItemRef.current.id);
        activeBriefingItemRef.current = null;
        bag.actions.syncCoordinatorUi();
      }
    } else if (data.playbackControl?.kind !== 'barge_in_stop') {
      coordinatorRef.current?.markUserBusy();
      bag.actions.syncCoordinatorUi();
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
          bag.actions.syncCoordinatorUi();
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
      void bag.actions.applyPlaybackControl(pc);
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
        localVoiceWake: Boolean(cfg.prefs.autoVad),
        wakeContextProvider: () => {
          const freshSnap = summarizeHubState((window as any).__dshLastHubState);
          const freshFocused =
            focusedSessionRef.current && Date.now() - focusedSessionRef.current.announcedAt < 180_000
              ? focusedSessionRef.current
              : null;
          return {
            activeHostId: freshFocused?.hostId || freshSnap.activeHostId,
            activeSessionId: freshFocused?.agentId || freshSnap.activeSessionId,
            focusedApproval: focusedApprovalRef.current,
            lang: getActiveVoiceLang(),
            triagePending: Boolean(coordinatorRef.current?.getSnapshot().awaitingTriage),
          };
        },
        speechPlayer: playerRef.current,
        beforeMicStart: isNativeIosShell()
          ? async () => {
              // Force-release Swift's AVAudioEngine / keepAlive / in-flight APNs briefing via the
              // monotonic serialized gate BEFORE WebKit getUserMedia acquires full-duplex .playAndRecord!
              await bag.actions.syncNativeWalkKeepAlive(false, 'stream_start', { force: true });
            }
          : undefined,
        callbacks: {
          onReady: info => {
            const label = info.providerLabel || (info.mode === 'realtime' ? '一键实时通话' : '实时流式听写');
            setStreamConnecting(false);
            setStreamActiveLabel(label);
            setWalkPhase('listening');
            setLastActionBadge(info.micMs === 0 ? `⚡ 已开口唤醒 · ${label}` : `⚡ ${label} 已连通`);
            // Only play listen chime on initial mic open, never over the user's voice on auto-wake!
            if ((info.micMs ?? 1) > 0) {
              playEarcon('listen');
            }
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
          onNativeTtsNeeded: (replyText, chunks) => {
            const curCfg = configRef.current;
            if (!curCfg?.prefs?.autoPlayWalkReplies) {
              setWalkPhase(streamClientRef.current?.isActive() ? 'listening' : 'idle');
              return;
            }
            const speakList = Array.isArray(chunks) && chunks.length ? chunks : [replyText];
            void playerRef.current?.speakChunksProgressive(speakList, {
              useCloudTts: false,
              allowNativeFallback: true,
              speechRate: curCfg.prefs.speechRate || 1.0,
              duckMusicMode: curCfg.prefs.duckMusicMode !== false,
              keepAudioSessionAfter: Boolean(streamClientRef.current?.isActive()),
              fetchTts: async () => ({ ok: false }),
              onStateChange: playing => {
                if (playing) {
                  setWalkPhase('speaking');
                } else if (streamClientRef.current?.isActive()) {
                  setWalkPhase('listening');
                } else {
                  setWalkPhase('idle');
                }
              },
            });
          },
          onSpeakingChange: speaking => {
            if (speaking) {
              setWalkPhase('speaking');
            } else {
              if (activeBriefingItemRef.current) {
                const doneItem = activeBriefingItemRef.current;
                activeBriefingItemRef.current = null;
                coordinatorRef.current?.finishSpeaking(doneItem.id);
                if (doneItem.id) bag.actions.updateQueueItemStatus(doneItem.id, { status: 'done' });
                bag.actions.syncCoordinatorUi();
              }
              if (streamClientRef.current?.isActive()) {
                setWalkPhase('listening');
                if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
                  bag.actions.scheduleCoordinatorTick(400);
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
              if (interrupted.id) bag.actions.updateQueueItemStatus(interrupted.id, { status: 'partial' });
              coordinatorRef.current?.markInterruptedUnresolved(interrupted, { byStopOnly: false });
              bag.actions.syncCoordinatorUi();
            }
            if (streamClientRef.current?.isActive()) {
              setWalkPhase('listening');
            }
            setLastActionBadge('🎙️ 已打断 · 正在听你说');
            postNativeVoiceDiag('stream_barge_in', `reason=${reason} txt=${String(txt || '').slice(0, 24)}`);
          },
          onLocalStandby: info => {
            // Zero-traffic local voice-wake standby: cloud WebSocket is closed (0 bytes/sec, 0 ASR billing),
            // while on-device AudioWorklet keeps listening with a 1.6s pre-roll ring until user speaks
            // or explicitly dismisses ("退下" / manual tap / tab leave / app background).
            postNativeVoiceDiag('stream_idle_standby', `idleMs=${info.idleMs} mode=local_vad reason=${info.reason}`);
            setStreamConnecting(false);
            setStreamActiveLabel('');
            setLivePartialText('');
            setMicLevel(0);
            setWalkPhase('standby');
            setLastActionBadge('👂 零流量值守 · 开口自动唤醒');
            if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
              bag.actions.scheduleCoordinatorTick(350);
            }
          },
          onLocalWake: info => {
            postNativeVoiceDiag('stream_local_wake', `reason=${info.reason} preRoll=${info.preRollFrames}`);
            setStreamConnecting(true);
            setWalkPhase('listening');
            setLastActionBadge(info.reason === 'proactive_briefing' ? '🔔 正在唤醒播报通道…' : '⚡ 听到人声 · 正在秒速唤醒…');
          },
          onIdleStandby: idleMs => {
            // Auto-silence standby after inactivity (when local voice wake is off): release mic so AirPods
            // return to Hi-Fi A2DP music/video and immediately re-arm native Swift background briefings!
            postNativeVoiceDiag('stream_idle_standby', `idleMs=${idleMs} mode=full_stop`);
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
              void bag.actions.syncNativeWalkKeepAlive(true, 'stream_idle_standby', { force: true });
            }
            if (walkOpenRef.current && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
              bag.actions.scheduleCoordinatorTick(350);
            } else {
              notifyNativeBackgroundWakeDone();
            }
          },
          onDiag: (ev, detail) => {
            postNativeVoiceDiag(ev, detail);
          },
          onError: (msg, fatal) => {
            postNativeVoiceDiag('stream_error', `fatal=${fatal ? 1 : 0} msg=${msg.slice(0, 120)}`);
            const friendlyMsg = /timed out waiting for the next audio packet/i.test(msg)
              ? '麦克风音频流未送达，请再点一次重试'
              : msg;
            setLastActionBadge(`⚠️ ${friendlyMsg.slice(0, 32)}`);
            if (fatal) {
              setStreamConnecting(false);
              setStreamActiveLabel('');
              setLivePartialText('');
              lastKeepAliveSigRef.current = '';
              setWalkPhase('idle');
              if (walkOpenRef.current) {
                void bag.actions.syncNativeWalkKeepAlive(true, 'stream_fatal_error', { force: true });
              }
              if (!silentOnError) toast(`⚠️ ${friendlyMsg}`);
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
              void bag.actions.syncNativeWalkKeepAlive(true, 'stream_close', { force: true });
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
        void bag.actions.syncNativeWalkKeepAlive(true, 'stream_start_error', { force: true });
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
    // Background / Lock Screen (or non-streaming STT): use warm native Swift AVAudioEngine (~120ms)
    // because iOS suspends WebKit getUserMedia while hidden.
    // Foreground with streaming STT enabled: ALWAYS prefer full-duplex live streaming (`/api/voice/stream`,
    // which pre-buffers up to 8s of clean AudioWorklet PCM + uses server-side semantic endpointing)
    // so unlocked foreground conversations NEVER get trapped in legacy one-shot WAV recording!
    const useFastNativeReply = Boolean(preferNativeFastReply && isNativeIosShell() && (isHiddenBg || !streamCap.supported));
    // Foreground interactive talk: use full-duplex live streaming (instant barge-in + auto-silence standby).
    // Background / Lock Screen / non-streaming fallback: use native Swift AVAudioEngine + /api/voice/stt!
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
        postNativeVoiceDiag('bg_auto_listen_skipped', `hidden=${isHiddenBg ? 1 : 0}`);
        if (configRef.current?.prefs?.duckMusicMode !== false) {
          setWalkAudioSessionMode('ambient');
        }
        return;
      }
    }
    const sttProvider = configRef.current.activeProfile?.stt?.provider || 'native';
    if (sttProvider === 'native') {
      bag.actions.startNativeWalkSpeech(isAutoFollowUp);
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
      const nativeSafeVadSilenceMs = isNativeIosShell()
        ? Math.max(1250, Number(configRef.current.prefs.vadSilenceMs) || 1250)
        : (configRef.current.prefs.vadSilenceMs || 900);
      await recorderRef.current!.start({
        autoVad: effectiveAutoVad,
        vadSilenceMs: nativeSafeVadSilenceMs,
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
          void bag.actions.handleWalkWavReady(res, isAutoFollowUp);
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
      const wasLocalStandby = Boolean(streamClientRef.current.isLocalStandby());
      userPausedHandsFreeRef.current = true;
      bag.actions.stopAllListening('manual_stream_pause');
      if (configRef.current?.prefs?.duckMusicMode !== false) {
        setWalkAudioSessionMode('ambient');
      }
      toast(wasLocalStandby ? '⏸️ 已退下并关闭麦克风，轻点圆麦重开' : '⏸️ 已暂停实时通话，轻点圆麦随时重连');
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
          void bag.actions.handleWalkWavReady({ ...res, hadSpeech: true, stopReason: 'manual_tap' }, false);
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
    bag.actions.stopAllListening();
    await bag.actions.handleWalkUserText(
      getActiveVoiceLang() === 'en'
        ? 'Give me a status update on all pending approvals and running tasks'
        : '汇报一下当前所有电脑的待审批和任务进度',
    );
  };

  const handleClearPin = async (rejectAlso = false) => {
    if (rejectAlso && activePin) {
      await bag.actions.handleWalkUserText(getActiveVoiceLang() === 'en' ? 'reject' : '拒绝');
      return;
    }
    await apiCall('/api/voice/pin/clear', {
      method: 'POST',
      body: JSON.stringify({ sessionId: voiceSessionIdRef.current }),
    }).catch(() => {});
    setActivePin(null);
    bag.actions.scheduleCoordinatorTick(400);
  };

  const updatePrefPatch = async (patch: Partial<VoicePrefs>) => {
    const isMemberRole = (window as any).__dshLastHubState?.role === 'member';
    if (isMemberRole) {
      const allowedLocalKeys: Array<keyof VoicePrefs> = [
        'speechRate',
        'briefingDetail',
        'proactiveBriefing',
        'autoListenAfterBriefing',
        'duckMusicMode',
        'autoVad',
        'autoPlayWalkReplies',
      ];
      const safePatch: Partial<VoicePrefs> = {};
      for (const k of allowedLocalKeys) {
        if (patch[k] !== undefined) (safePatch as any)[k] = patch[k];
      }
      try {
        const prevLocal = JSON.parse(localStorage.getItem('dsh_member_voice_prefs') || '{}') || {};
        localStorage.setItem('dsh_member_voice_prefs', JSON.stringify({ ...prevLocal, ...safePatch }));
      } catch { }
      const nextCfg: VoiceConfigState = {
        ...configRef.current,
        prefs: { ...configRef.current.prefs, ...safePatch },
      };
      configRef.current = nextCfg;
      setConfig(nextCfg);
      (window as any).__dshVoiceConfig = nextCfg;
      window.dispatchEvent(new CustomEvent('dsh:voice-config', { detail: nextCfg }));
      toast('✅ 已保存本机语音偏好');
      return;
    }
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
        const played = await playerRef.current?.playAudioBase64(data.audioBase64, data.mimeType, {
          appliedSpeed: Number(data.appliedSpeed) > 0 ? Number(data.appliedSpeed) : 1.0,
        });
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


  const openLabFromWalk = (opts?: { view?: 'walk' | 'models' | 'add'; editCredId?: string }) => {
    setSoundCheckMsg(null);
    setLabEditCredId(opts?.editCredId || '');
    setLabInitialView(opts?.view || 'walk');
    setLabOpen(true);
    void bag.actions.refreshConfig(false);
  };

  Object.assign(bag.actions, {
    applyStreamTurnResult,
    startWalkVoiceStream,
    startWalkListening,
    toggleWalkMic,
    runBriefingTurn,
    handleClearPin,
    updatePrefPatch,
    handleQuickSoundCheck,
    handleConfigChange,
    runBenchTurn,
    toggleBenchVoiceCapture,
    openLabFromWalk,
  });
}
