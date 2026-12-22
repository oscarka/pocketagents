import { h, Fragment } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { isNativeIosShell } from '../voice/walkAudio';
import { diagnoseVoiceCombination } from '../voice/provider-routing.js';
import {
  DEFAULT_CONFIG,
  apiCall,
  computeWalkStatusPresentation,
  toast,
} from '../voice/walkHelpers';

let cachedVoiceProviderSheet: any = null;
function loadVoiceProviderSheet() {
  if (cachedVoiceProviderSheet) return Promise.resolve(cachedVoiceProviderSheet);
  return import('./VoiceProviderSheet').then(m => {
    cachedVoiceProviderSheet = m.VoiceProviderSheet;
    return cachedVoiceProviderSheet;
  });
}
import { useWalkSessionState } from '../voice/useWalkSessionContext';
import { useWalkBriefingAndQueue } from '../voice/useWalkBriefingAndQueue';
import { useWalkAudioPipeline } from '../voice/useWalkAudioPipeline';
import { useWalkStreamAndBench } from '../voice/useWalkStreamAndBench';
import { useWalkWindowBridge } from '../voice/useWalkWindowBridge';
import { WalkCanvas } from './walk/WalkCanvas';
import { WalkMiniBar } from './walk/WalkMiniBar';

export function VoiceCopilotSheets() {
  const bag = useWalkSessionState();
  useWalkBriefingAndQueue(bag);
  useWalkAudioPipeline(bag);
  useWalkStreamAndBench(bag);
  useWalkWindowBridge(bag);

  const [ProviderSheetComp, setProviderSheetComp] = useState<any>(() => cachedVoiceProviderSheet);
  const [isMemberRole, setIsMemberRole] = useState<boolean>(() =>
    (window as any).__dshLastHubState?.role === 'member',
  );

  useEffect(() => {
    const onHub = (ev: any) => {
      const st = ev?.detail || (window as any).__dshLastHubState;
      setIsMemberRole(st?.role === 'member');
    };
    window.addEventListener('dsh:hub-state', onHub);
    return () => window.removeEventListener('dsh:hub-state', onHub);
  }, []);

  const {
    walkOpen, walkExpanded, aiTabActive, chatScreenOpen, labOpen, labInitialView, labEditCredId,
    config, loadingCfg, soundChecking, soundCheckMsg, walkPhase, micLevel, wakeLocked,
    lastUserText, livePartialText, streamActiveLabel, streamConnecting, lastReplyText,
    lastActionBadge, lastLatencyBadge, walkReceipts, activeDraft, draftSubmitting,
    queueItems, queueCursor, queuePaused, queueExpanded, triageState, activePin, pinSecLeft,
    walkTextInputOpen, walkTextDraft, walkPrefsOpen, hubSummary,
    benchDryRun, benchText, benchRunning, benchRecording, benchReport,
  } = bag.state;

  useEffect(() => {
    if (labOpen && !ProviderSheetComp) {
      void loadVoiceProviderSheet().then(comp => setProviderSheetComp(() => comp)).catch(() => {});
    }
  }, [labOpen, ProviderSheetComp]);
  const {
    setWalkOpen, setWalkExpanded, setLabOpen, setLabEditCredId, setSoundCheckMsg,
    setWalkPhase, setQueueExpanded, setWalkTextInputOpen, setWalkTextDraft, setWalkPrefsOpen,
    setBenchDryRun, setBenchText,
  } = bag.setters;
  const { playerRef, streamClientRef, walkPhaseRef, walkTextInputOpenRef, userPausedHandsFreeRef } = bag.refs;
  const {
    applyPlaybackControl, replayQueueItemAt, handleDraftCardAction, handleTriageDecision,
    stopAllListening, handleWalkUserText, toggleWalkMic, runBriefingTurn, handleClearPin,
    updatePrefPatch, handleQuickSoundCheck, handleConfigChange, runBenchTurn,
    toggleBenchVoiceCapture, openLabFromWalk,
  } = bag.actions;

  const activeProf = config.activeProfile || DEFAULT_CONFIG.activeProfile;
  const comboDiag = diagnoseVoiceCombination(config);
  const nativeShell = isNativeIosShell();
  const {
    orbScale,
    detailMode,
    prefsSummaryText,
    miniBarTitle,
    miniBarPreview,
    statusSubline,
    isLongReply,
    currentSpeed,
  } = computeWalkStatusPresentation({
    config,
    walkPhase,
    micLevel,
    nativeShell,
    wakeLocked,
    lastUserText,
    lastReplyText,
  });

  const cyclePlaybackSpeed = () => {
    const steps = [1.0, 1.25, 1.5, 1.75, 2.0, 3.0, 0.75];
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
    <WalkCanvas
      aiTabActive={aiTabActive}
      isMemberRole={isMemberRole}
      walkPhase={walkPhase}
      currentSpeed={currentSpeed}
      activeProfName={activeProf.name}
      statusSubline={statusSubline}
      config={config}
      detailMode={detailMode}
      prefsSummaryText={prefsSummaryText}
      orbScale={orbScale}
      micLevel={micLevel}
      streamConnecting={streamConnecting}
      streamActiveLabel={streamActiveLabel}
      hubSummary={hubSummary}
      comboDiag={comboDiag}
      queueItems={queueItems}
      queueCursor={queueCursor}
      queuePaused={queuePaused}
      queueExpanded={queueExpanded}
      triageState={triageState}
      activeDraft={activeDraft}
      draftSubmitting={draftSubmitting}
      activePin={activePin}
      pinSecLeft={pinSecLeft}
      livePartialText={livePartialText}
      lastUserText={lastUserText}
      lastReplyText={lastReplyText}
      isLongReply={isLongReply}
      lastActionBadge={lastActionBadge}
      lastLatencyBadge={lastLatencyBadge}
      walkReceipts={walkReceipts}
      walkTextInputOpen={walkTextInputOpen}
      walkTextDraft={walkTextDraft}
      walkPrefsOpen={walkPrefsOpen}
      onCycleSpeed={cyclePlaybackSpeed}
      onMinimize={() => {
        setWalkPrefsOpen(false);
        setWalkExpanded(false);
      }}
      onOpenLab={opts => {
        setWalkPrefsOpen(false);
        openLabFromWalk(opts);
      }}
      onExitWalk={() => {
        setWalkPrefsOpen(false);
        setWalkExpanded(false);
        setWalkOpen(false);
        if (aiTabActive && typeof (window as any).switchTab === 'function') {
          (window as any).switchTab('chats');
        }
      }}
      onClosePopovers={() => {
        if (walkPrefsOpen) setWalkPrefsOpen(false);
        if (queueExpanded) setQueueExpanded(false);
      }}
      onToggleQueueExpanded={() => setQueueExpanded(v => !v)}
      onCloseQueueExpanded={() => setQueueExpanded(false)}
      onPlaybackControl={ctrl => { void applyPlaybackControl(ctrl); }}
      onReplayQueueItem={(idx, prefixResume) => { void replayQueueItemAt(idx, { prefixResume }); }}
      onStageClick={() => {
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
      onRunBriefingTurn={() => {
        setWalkPrefsOpen(false);
        void runBriefingTurn();
      }}
      onTriageDecision={decision => { void handleTriageDecision(decision, { fromButton: true }); }}
      onDraftAction={action => { void handleDraftCardAction(action); }}
      onClearPin={rejectAlso => { void handleClearPin(rejectAlso); }}
      onSetWalkTextDraft={setWalkTextDraft}
      onSendWalkText={t => { void handleWalkUserText(t, null, null, true); }}
      onToggleTextInput={() => {
        setWalkPrefsOpen(false);
        setWalkTextInputOpen(v => {
          const next = !v;
          walkTextInputOpenRef.current = next;
          if (next) {
            userPausedHandsFreeRef.current = true;
            if (walkPhaseRef.current === 'listening' || walkPhaseRef.current === 'standby') stopAllListening();
          }
          return next;
        });
      }}
      onToggleMic={() => {
        if (walkPrefsOpen) setWalkPrefsOpen(false);
        void toggleWalkMic();
      }}
      onTogglePrefs={() => {
        setWalkTextInputOpen(false);
        setWalkPrefsOpen(v => !v);
      }}
      onUpdatePrefs={patch => { void updatePrefPatch(patch); }}
    />
  ) : null;

  return (
    <Fragment>
      {/* 1. AI 语音中枢：在中间 AI Tab 时直接嵌入 #aiTabMount，否则全屏弹出 */}
      {walkCanvasEl && (aiMountNode ? createPortal(walkCanvasEl, aiMountNode) : walkCanvasEl)}

      {/* 1b. 收起态：Apple Music 式迷你悬浮语音条 */}
      {walkOpen && !walkExpanded && !aiTabActive && (
        <WalkMiniBar
          walkPhase={walkPhase}
          chatScreenOpen={chatScreenOpen}
          miniBarTitle={miniBarTitle}
          miniBarPreview={miniBarPreview}
          approvalsCount={hubSummary.approvals.length}
          onExpand={() => {
            if (typeof (window as any).switchTab === 'function') {
              (window as any).switchTab('ai');
            } else {
              setWalkExpanded(true);
            }
          }}
          onMicOrSkip={() => {
            if (walkPhase === 'speaking') {
              playerRef.current?.stop();
              setWalkPhase('idle');
              toast('🔇 已跳过当前播报');
            } else {
              void toggleWalkMic();
            }
          }}
          onEnd={() => {
            setWalkPrefsOpen(false);
            setWalkExpanded(false);
            setWalkOpen(false);
          }}
        />
      )}

      {/* 2. 独立拆出的 DeepSeek-Harness 风格 Provider 列表与默认路由配置抽屉 (打开时才懒加载挂载) */}
      {labOpen && ProviderSheetComp && (
        <ProviderSheetComp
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
          onPlayTestAudio={(b64: string, mime: string) => playerRef.current?.playAudioBase64(b64, mime) ?? Promise.resolve(false)}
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
      )}
    </Fragment>
  );
}
