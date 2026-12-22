import { evaluateBargeInUtterance } from './bargeInGate.js';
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
import {
  apiCall,
  getActiveVoiceLang,
  summarizeHubState,
  toast,
} from './walkHelpers';
import type { WalkSessionBag } from './useWalkSessionContext';

export function useWalkAudioPipeline(bag: WalkSessionBag) {
  const { setWalkPhase, setMicLevel, setLastUserText, setLivePartialText, setStreamActiveLabel, setStreamConnecting, setLastReplyText, setLastActionBadge, setLastLatencyBadge, setWalkReceipts, setActiveDraft, setActivePin, setWalkTextInputOpen } = bag.setters;
  const { recorderRef, streamClientRef, bargeInMonitorRef, playerRef, nativeRecRef, activeSpeakingTextRef, bargeInTriggeredRef, bargeInVerifyingRef, voiceSessionIdRef, focusedApprovalRef, focusedSessionRef, coordinatorRef, activeBriefingItemRef, activeDraftRef, activePinRef, walkOpenRef, walkPhaseRef, aiTabActiveRef, walkTextInputOpenRef, userPausedHandsFreeRef, lastKeepAliveSigRef, configRef } = bag.refs;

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
    if (walkPhaseRef.current === 'listening' || walkPhaseRef.current === 'standby' || walkPhaseRef.current === 'speaking') {
      setWalkPhase('idle');
    }
    // Immediately re-arm Swift background keep-alive when a live stream ends (even if walkPhase was
    // already 'idle' during connect/tab_leave, where React's `[walkPhase]` effect would NOT re-run!).
    if (stoppedStream && !skipRearmKeepAlive && walkOpenRef.current) {
      void bag.actions.syncNativeWalkKeepAlive(true, `stop_${reason}`, { force: true });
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
          bag.actions.syncCoordinatorUi();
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
          minSpeechMs: 240,
          vadSilenceMs: 650,
          maxDurationMs: 10000,
          rmsThreshold: 0.02,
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
        fetchTts: async (text, signal, liveRate) => {
          const r = await apiCall('/api/voice/tts', {
            method: 'POST',
            signal,
            body: JSON.stringify({ text, profileId: cfg.activeProfile.id, speed: liveRate }),
          });
          return r.json().catch(() => ({ ok: false }));
        },
        onFirstLatency: onFirstTtsMs,
        onCloudTtsError: (errMsg: string) => {
          const isAuthOrConfig = /401|403|404|unauthorized|forbidden|invalid|api.?key|未找到|余额|quota|开通|permission/i.test(String(errMsg || ''));
          if (isAuthOrConfig) {
            toast(`⚠️ 云端语音合成失败：${String(errMsg).slice(0, 64)}`);
          } else {
            toast('⚠️ 云端语音合成暂不可用，已跳过该段（未混入机器音）');
          }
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
        await bag.actions.handleTriageDecision(decision, { heardLabel: clean });
        return;
      }
    }

    // Preserve any active interrupted briefing item until we know whether this turn resolves it
    const interruptedItem = activeBriefingItemRef.current;
    activeBriefingItemRef.current = null;
    if (coord && !activeDraftRef.current && !activePinRef.current) {
      coord.markUserBusy();
      bag.actions.syncCoordinatorUi();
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
          speechRate: configRef.current?.prefs?.speechRate || 1.0,
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !data?.ok) {
        if (interruptedItem && coord) {
          coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
          bag.actions.syncCoordinatorUi();
        }
        playEarcon('alert');
        setWalkPhase('idle');
        if (duckMusic) setWalkAudioSessionMode('ambient');
        const errMsg = data?.spokenReply || data?.error || (activeLang === 'en' ? 'Voice brain request failed. Check API key and network.' : '语音大脑调用失败，请检查密钥与网络');
        setLastReplyText(errMsg);
        setLastActionBadge('❌ 调用失败');
        if (walkOpenRef.current && configRef.current?.prefs?.autoPlayWalkReplies) {
          void playerRef.current?.speakChunksProgressive([String(errMsg)], {
            useCloudTts: false,
            allowNativeFallback: true,
            speechRate: configRef.current?.prefs?.speechRate || 1.0,
            duckMusicMode: duckMusic,
            fetchTts: async () => ({ ok: false }),
          });
        }
        return;
      }

      // Self-clean any approval resolved by this voice turn, and preserve interrupted item if unresolved!
      if (data.execution?.executed && ['approve', 'reject', 'answer_question'].includes(String(data.execution.type || ''))) {
        const handledHost = String(data.execution?.approval?.hostId || data.execution?.hostId || data.action?.hostId || '');
        const handledCode = String(data.execution?.approval?.code || data.action?.code || '').toUpperCase();
        if (handledHost && handledCode) {
          bag.actions.reconcileBriefingInbox({ handledApprovalKeys: new Set([`${handledHost}:${handledCode}`]) });
        }
        const resolvedInterrupted = Boolean(
          interruptedItem
          && interruptedItem.kind === 'approval'
          && (!handledCode || String(interruptedItem.code || '').toUpperCase() === handledCode),
        );
        if (interruptedItem && !resolvedInterrupted && coord) {
          coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
          bag.actions.syncCoordinatorUi();
        }
      } else if (interruptedItem && coord) {
        coord.markInterruptedUnresolved(interruptedItem, { byStopOnly: false });
        bag.actions.syncCoordinatorUi();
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
          await bag.actions.applyPlaybackControl(pc);
          await speakWalkReply(chunks);
          return;
        }
        await bag.actions.applyPlaybackControl(pc);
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
            void bag.actions.startWalkListening({ isAutoFollowUp: true, noSpeechTimeoutMs: 14000, silentOnNoMic: true });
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
      const isHiddenForFollowUp = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const streamCapForFollowUp = resolveClientStreamCapability(configRef.current);
      const keepSessionForNativeFollowUp = Boolean(
        shouldAutoListen && isNativeIosShell() && (isHiddenForFollowUp || !streamCapForFollowUp.supported),
      );

      await speakWalkReply(
        chunks,
        ttsMs => {
          setLastLatencyBadge([...baseMetrics, `TTS ${ttsMs}ms`].join(' · '));
        },
        { keepAudioSessionAfter: keepSessionForNativeFollowUp },
      );

      if (bargeInTriggeredRef.current) {
        return;
      }

      const shouldAutoListenAfterSpeak = wantsAutoListen
        ? (shouldAutoListen || await canNativeAutoListenNow())
        : false;
      if (shouldAutoListenAfterSpeak && walkOpenRef.current && walkPhaseRef.current === 'idle') {
        const isStillHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        postNativeVoiceDiag('auto_listen_after_turn', `phase=${walkPhaseRef.current} continuous=${stayHandsFreeLoop ? 1 : 0} hidden=${isStillHidden ? 1 : 0}`);
        void bag.actions.startWalkListening({
          isAutoFollowUp: true,
          preferNativeFastReply: isStillHidden,
          noSpeechTimeoutMs: aiTabActiveRef.current ? 14000 : 7000,
          silentOnNoMic: true,
        });
      } else if (walkOpenRef.current && walkPhaseRef.current === 'idle' && (coordinatorRef.current?.getSnapshot().totalCount || 0) > 0) {
        bag.actions.scheduleCoordinatorTick(400);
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
        bag.actions.scheduleCoordinatorTick(350);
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
          bag.actions.scheduleCoordinatorTick(350);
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


  Object.assign(bag.actions, {
    stopAllListening,
    handleVerifiedBargeInCandidate,
    speakWalkReply,
    handleWalkUserText,
    handleWalkWavReady,
    startNativeWalkSpeech,
  });
}
