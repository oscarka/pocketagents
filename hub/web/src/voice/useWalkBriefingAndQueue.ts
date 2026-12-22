import { useEffect } from 'preact/hooks';
import { parseTriageDecision } from './briefingCoordinator.js';
import {
  canNativeAutoListenNow,
  claimNativeBackgroundWakeForCloudTts,
  claimNativeBriefingKey,
  delegateNativeBackgroundBriefing,
  hasNativeZeroWebViewBackgroundBriefing,
  isNativeIosShell,
  notifyNativeBackgroundWakeDone,
  playEarcon,
  postNativeVoiceDiag,
  setWalkAudioSessionMode,
} from './walkAudio';
import { resolveClientStreamCapability } from './provider-routing.js';
import {
  apiCall,
  buildWalkNativeExtraOpts,
  getActiveVoiceLang,
  summarizeHubState,
  toast,
  type BroadcastQueueItem,
} from './walkHelpers';
import type { WalkSessionBag } from './useWalkSessionContext';

export function useWalkBriefingAndQueue(bag: WalkSessionBag) {
  const { lastReplyText, draftSubmitting } = bag.state;
  const { setConfig, setWalkPhase, setLastReplyText, setLastActionBadge, setWalkReceipts, setActiveDraft, setDraftSubmitting, setQueueItems, setQueueCursor, setQueuePaused, setTriageState, setHubSummary } = bag.setters;
  const { streamClientRef, playerRef, bargeInTriggeredRef, voiceSessionIdRef, seenApprovalsRef, seenCompletedRef, recentPushAgentsRef, focusedApprovalRef, focusedSessionRef, coordinatorRef, coordinatorTickTimerRef, activeBriefingItemRef, queueItemsRef, queueCursorRef, queuePausedRef, activeQueueItemIdRef, drainingBriefingRef, activeDraftRef, activePinRef, walkOpenRef, walkPhaseRef, configRef, configLoadedRef } = bag.refs;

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
    await bag.actions.speakWalkReply(playChunks, undefined, { allowNativeFallback: item.kind === 'approval' });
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
      if ((window as any).__dshLastHubState?.role === 'member') {
        try {
          const prevLocal = JSON.parse(localStorage.getItem('dsh_member_voice_prefs') || '{}') || {};
          localStorage.setItem('dsh_member_voice_prefs', JSON.stringify({ ...prevLocal, speechRate: rate }));
        } catch { }
      }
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
      bag.actions.stopAllListening('handsfree_pause');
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
        void bag.actions.speakWalkReply([lastReplyText]);
      }
    }
  };

  const handleDraftCardAction = async (action: 'confirm' | 'cancel') => {
    if (draftSubmitting) return;
    if (walkPhaseRef.current === 'listening') {
      bag.actions.stopAllListening();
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
      await bag.actions.speakWalkReply(chunks);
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
    if (phase === 'standby') return false;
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
        && useCloudTts
        && cfg.prefs.autoPlayWalkReplies !== false
      ) {
        if (streamClientRef.current?.isLocalStandby()) {
          const woke = await streamClientRef.current.wakeFromLocalStandby('proactive_briefing');
          if (!woke && streamClientRef.current?.isLocalStandby()) {
            bag.actions.stopAllListening('briefing_fallback');
          }
        } else if (
          !streamClientRef.current?.isActive()
          && !bag.refs.userPausedHandsFreeRef.current
          && walkOpenRef.current
          && resolveClientStreamCapability(cfg).supported
        ) {
          await bag.actions.startWalkVoiceStream({ silentOnError: true, idleStandbyMs: 20_000 }).catch(() => false);
        }
      }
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
      const streamCap = resolveClientStreamCapability(cfg);
      const keepSessionForNativeReply = Boolean(micReadyForAutoListen && isNativeIosShell() && (isHidden || !streamCap.supported));
      await bag.actions.speakWalkReply([spokenText], undefined, {
        keepAudioSessionAfter: keepSessionForNativeReply,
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
        void bag.actions.startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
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
          replyMode: 'live',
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
        && useCloudTts
        && cfg.prefs.autoPlayWalkReplies !== false
      ) {
        if (streamClientRef.current?.isLocalStandby()) {
          const woke = await streamClientRef.current.wakeFromLocalStandby('proactive_briefing');
          if (!woke && streamClientRef.current?.isLocalStandby()) {
            bag.actions.stopAllListening('briefing_fallback');
          }
        } else if (
          !streamClientRef.current?.isActive()
          && !bag.refs.userPausedHandsFreeRef.current
          && walkOpenRef.current
          && resolveClientStreamCapability(cfg).supported
        ) {
          await bag.actions.startWalkVoiceStream({ silentOnError: true, idleStandbyMs: 20_000 }).catch(() => false);
        }
      }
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
      const streamCap = resolveClientStreamCapability(cfg);
      const keepSessionForNativeReply = Boolean(micReadyForAutoListen && isNativeIosShell() && (isHidden || !streamCap.supported));

      await bag.actions.speakWalkReply(chunks, undefined, {
        keepAudioSessionAfter: keepSessionForNativeReply,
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
        void bag.actions.startWalkListening({ isAutoFollowUp: true, preferNativeFastReply: true });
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
          void bag.actions.speakWalkReply([reply]);
        }
      }
      return true;
    }

    if (walkPhaseRef.current === 'listening' && !streamClientRef.current?.isActive()) {
      bag.actions.stopAllListening('triage_choice');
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
        void bag.actions.refreshConfig(true);
      }
      // Skip expensive summarizeHubState + localStorage parse + full Preact re-render when Walk Mode is closed
      if (!walkOpenRef.current) return;
      const snap = summarizeHubState(ev?.detail || (window as any).__dshLastHubState);
      setHubSummary(snap);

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


  Object.assign(bag.actions, {
    syncQueueState,
    updateQueueItemStatus,
    replayQueueItemAt,
    applyPlaybackControl,
    handleDraftCardAction,
    syncCoordinatorUi,
    isUserBusyForBriefing,
    reconcileBriefingInbox,
    scheduleCoordinatorTick,
    speakTriagePrompt,
    speakBriefingItem,
    runBriefingCoordinatorTick,
    handleTriageDecision,
  });
}
