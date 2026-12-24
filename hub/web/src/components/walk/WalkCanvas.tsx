import { h } from 'preact';
import {
  toast,
  type BroadcastQueueItem,
  type DraftCard,
  type PinChallenge,
  type WalkHubSummary,
  type WalkPhase,
  type WalkReceiptItem,
  type WalkTriageState,
} from '../../voice/walkHelpers';
import type { VoiceConfigState, VoicePrefs } from '../VoiceProviderSheet';
import { WalkQueueBar, WalkTriageCard } from './WalkQueueAndTriageCard';
import { WalkDraftCard, WalkPinCard } from './WalkDraftAndPinCard';
import { WalkPrefsDrawer } from './WalkPrefsSheet';

export interface WalkCanvasProps {
  aiTabActive: boolean;
  isMemberRole?: boolean;
  walkPhase: WalkPhase;
  currentSpeed: number;
  activeProfName: string;
  statusSubline: string;
  config: VoiceConfigState;
  detailMode: 'detailed' | 'verbatim' | 'concise';
  prefsSummaryText: string;
  orbScale: number;
  micLevel: number;
  streamConnecting: boolean;
  streamActiveLabel: string;
  hubSummary: WalkHubSummary;
  comboDiag: any;
  queueItems: BroadcastQueueItem[];
  queueCursor: number;
  queuePaused: boolean;
  queueExpanded: boolean;
  triageState: WalkTriageState | null;
  activeDraft: DraftCard | null;
  draftSubmitting: boolean;
  activePin: PinChallenge | null;
  pinSecLeft: number;
  livePartialText: string;
  lastUserText: string;
  lastReplyText: string;
  isLongReply: boolean;
  lastActionBadge: string;
  lastLatencyBadge: string;
  walkReceipts: WalkReceiptItem[];
  walkTextInputOpen: boolean;
  walkTextDraft: string;
  walkPrefsOpen: boolean;
  onCycleSpeed: () => void;
  onMinimize: () => void;
  onOpenLab: (opts?: { view?: 'walk' | 'models' | 'add'; editCredId?: string }) => void;
  onExitWalk: () => void;
  onClosePopovers: () => void;
  onToggleQueueExpanded: () => void;
  onCloseQueueExpanded: () => void;
  onPlaybackControl: (ctrl: { kind: string; speechRate?: number; spokenReply?: string }) => void;
  onReplayQueueItem: (idx: number, prefixResume: boolean) => void;
  onStageClick: () => void;
  onRunBriefingTurn: () => void;
  onTriageDecision: (decision: { kind: 'approvals_first' | 'completed_first' | 'continue_all' | 'defer' }) => void;
  onDraftAction: (action: 'confirm' | 'cancel') => void;
  onClearPin: (rejectAlso: boolean) => void;
  onSetWalkTextDraft: (v: string) => void;
  onSendWalkText: (text: string) => void;
  onToggleTextInput: () => void;
  onToggleMic: () => void;
  onTogglePrefs: () => void;
  onUpdatePrefs: (patch: Partial<VoicePrefs>) => void;
}

export function WalkCanvas({
  aiTabActive,
  isMemberRole = false,
  walkPhase,
  currentSpeed,
  activeProfName,
  statusSubline,
  config,
  detailMode,
  prefsSummaryText,
  orbScale,
  micLevel,
  streamConnecting,
  streamActiveLabel,
  hubSummary,
  comboDiag,
  queueItems,
  queueCursor,
  queuePaused,
  queueExpanded,
  triageState,
  activeDraft,
  draftSubmitting,
  activePin,
  pinSecLeft,
  livePartialText,
  lastUserText,
  lastReplyText,
  isLongReply,
  lastActionBadge,
  lastLatencyBadge,
  walkReceipts,
  walkTextInputOpen,
  walkTextDraft,
  walkPrefsOpen,
  onCycleSpeed,
  onMinimize,
  onOpenLab,
  onExitWalk,
  onClosePopovers,
  onToggleQueueExpanded,
  onCloseQueueExpanded,
  onPlaybackControl,
  onReplayQueueItem,
  onStageClick,
  onRunBriefingTurn,
  onTriageDecision,
  onDraftAction,
  onClearPin,
  onSetWalkTextDraft,
  onSendWalkText,
  onToggleTextInput,
  onToggleMic,
  onTogglePrefs,
  onUpdatePrefs,
}: WalkCanvasProps) {
  return (
    <div
      id="walkModeOverlay"
      class={`walk-mode-overlay ${aiTabActive ? 'is-tab-docked' : ''} walk-phase-${walkPhase}`}
      role={aiTabActive ? 'region' : 'dialog'}
      aria-label="AI 语音中枢"
      onClick={onClosePopovers}
    >
      {/* 顶部极简导航：左语速胶囊（或收起）· 中方案与状态 · 右配置+停止 */}
      <div class="walk-top-bar" onClick={e => e.stopPropagation()}>
        {aiTabActive ? (
          <button
            type="button"
            class="walk-speed-pill"
            id="walkSpeedPillBtn"
            title="点击切换播报语速（也可直接说「加速/慢一点」）"
            onClick={onCycleSpeed}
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
              onMinimize();
              toast('🎧 已收起至悬浮条，后台播报继续运行');
            }}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        )}

        {isMemberRole ? (
          <div class="walk-profile-trigger" style="cursor:default;">
            <span class="walk-profile-title-row">
              <span class="walk-profile-name">{activeProfName}</span>
            </span>
            <span class={`walk-profile-subline phase-${walkPhase}`}>
              <span class={`walk-status-dot phase-${walkPhase}`} />
              <span>{statusSubline}</span>
            </span>
          </div>
        ) : (
          <button
            type="button"
            class="walk-profile-trigger"
            onClick={() => onOpenLab()}
            title="点击切换语音配置"
          >
            <span class="walk-profile-title-row">
              <span class="walk-profile-name">{activeProfName}</span>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </span>
            <span class={`walk-profile-subline phase-${walkPhase}`}>
              <span class={`walk-status-dot phase-${walkPhase}`} />
              <span>{statusSubline}</span>
            </span>
          </button>
        )}

        <div class="walk-top-right-group">
          {!isMemberRole && (
            <button
              type="button"
              class="walk-circle-nav-btn"
              id="walkOpenLabBtn"
              aria-label="语音配置"
              title="语音配置"
              onClick={() => onOpenLab()}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
                <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
              </svg>
            </button>
          )}
          <button
            type="button"
            class="walk-circle-nav-btn danger"
            id="walkExitBtn"
            aria-label="暂停并结束后台监听"
            title="结束后台监听"
            onClick={onExitWalk}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
              <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
          </button>
        </div>
      </div>

      {/* 有序播报队列控制条 */}
      <WalkQueueBar
        queueItems={queueItems}
        queueCursor={queueCursor}
        queuePaused={queuePaused}
        queueExpanded={queueExpanded}
        onToggleExpanded={onToggleQueueExpanded}
        onCloseExpanded={onCloseQueueExpanded}
        onPlaybackControl={onPlaybackControl}
        onReplayItem={onReplayQueueItem}
      />

      {/* 中央大留白无框字幕区（播报时轻点静音） */}
      <div
        class={`walk-stage ${(activeDraft || activePin || triageState) ? 'has-active-card' : ''}`}
        onClick={onStageClick}
      >
        {!activeDraft && (
          <button
            type="button"
            class={`walk-status-strip ${(hubSummary.approvals.length > 0 || (!isMemberRole && hubSummary.yellowRelayCount > 0)) ? 'has-approvals' : ''}`}
            onClick={e => {
              e.stopPropagation();
              onRunBriefingTurn();
            }}
          >
            <span class={hubSummary.approvals.length > 0 ? 'walk-strip-amber' : ''}>
              {`${hubSummary.approvals.length} 项待审批`}
            </span>
            <span class="walk-strip-sep">·</span>
            <span>{`${hubSummary.runningCount} 个任务运行中`}</span>
            {!isMemberRole && hubSummary.activeRelayCount > 0 && (
              <span class="walk-strip-sep">·</span>
            )}
            {!isMemberRole && hubSummary.activeRelayCount > 0 && (
              <span class={hubSummary.yellowRelayCount > 0 ? 'walk-strip-amber' : ''}>
                {hubSummary.yellowRelayCount > 0
                  ? `🟡 ${hubSummary.yellowRelayCount} 个黑板待拍板`
                  : `🔁 ${hubSummary.activeRelayCount} 个双机黑板`}
              </span>
            )}
          </button>
        )}

        {!isMemberRole && !activeDraft && !activePin && comboDiag?.shortBanner && (
          <button
            type="button"
            id="walkCompatBanner"
            class={`walk-compat-banner level-${comboDiag.level}`}
            onClick={e => {
              e.stopPropagation();
              if (comboDiag.actionTarget === 'edit_stt' && comboDiag.editCredId) {
                onOpenLab({ view: 'walk', editCredId: comboDiag.editCredId });
              } else if (comboDiag.actionTarget === 'add_realtime') {
                onOpenLab({ view: 'add' });
              } else {
                onOpenLab({ view: 'walk' });
              }
            }}
          >
            <span class="walk-compat-text">{`⚠️ ${comboDiag.shortBanner}`}</span>
            {comboDiag.actionLabel && <span class="walk-compat-cta">{comboDiag.actionLabel}</span>}
          </button>
        )}

        {!activeDraft && !activePin && (
          <WalkTriageCard triageState={triageState} onDecision={onTriageDecision} />
        )}

        <WalkDraftCard
          activeDraft={activeDraft}
          draftSubmitting={draftSubmitting}
          onAction={onDraftAction}
        />

        <WalkPinCard
          activePin={activePin}
          pinSecLeft={pinSecLeft}
          onClearPin={onClearPin}
        />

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
              onInput={(e: any) => onSetWalkTextDraft(e.target.value)}
              onKeyDown={(e: any) => {
                if (e.key === 'Enter' && walkTextDraft.trim()) {
                  const t = walkTextDraft.trim();
                  onSetWalkTextDraft('');
                  onSendWalkText(t);
                }
              }}
            />
            <button
              type="button"
              class="walk-text-send"
              onClick={() => {
                if (!walkTextDraft.trim()) return;
                const t = walkTextDraft.trim();
                onSetWalkTextDraft('');
                onSendWalkText(t);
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
              onClick={onToggleTextInput}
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
              aria-label={walkPhase === 'listening' ? '停止说话并发送' : walkPhase === 'standby' ? '彻底关闭麦克风' : '开始说话'}
              onClick={onToggleMic}
            >
              {streamConnecting ? (
                <svg class="walk-orb-spinner" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
              ) : walkPhase === 'listening' ? (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="6" width="12" height="12" rx="3" />
                </svg>
              ) : walkPhase === 'standby' ? (
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0" />
                  <path d="M12 17v5" />
                  <path d="M9 22h6" />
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
              onClick={onRunBriefingTurn}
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
            ? '⏳ 正在连接实时语音通道…'
            : streamActiveLabel
              ? (walkPhase === 'speaking'
                  ? `⚡ ${streamActiveLabel} · 开口即可随时插嘴打断`
                  : `⚡ ${streamActiveLabel} · 直接说话，边说边出字幕`)
              : walkPhase === 'standby'
                ? '👂 零流量值守中 · 直接开口自动唤醒（说「退下」或点圆球关闭）'
                : walkPhase === 'listening'
                  ? (config.prefs.autoVad
                      ? `正在听你说…（音量 ${Math.round(micLevel * 100)}%）说完停顿自动发`
                      : `正在录音…（音量 ${Math.round(micLevel * 100)}%）轻点红色方块发送`)
                  : walkPhase === 'speaking'
                    ? '轻点圆麦随时插话 · 点字幕静音'
                    : walkPhase === 'transcribing' || walkPhase === 'thinking'
                      ? '正在处理你的语音指令…'
                      : (config.prefs.autoVad
                          ? '已暂停 · 轻点圆麦开启免提连续对话'
                          : '轻点开始说话 · 戴耳机随时插话')}
        </div>

        <WalkPrefsDrawer
          config={config}
          detailMode={detailMode}
          prefsSummaryText={prefsSummaryText}
          walkPrefsOpen={walkPrefsOpen}
          onToggleOpen={onTogglePrefs}
          onUpdatePrefs={onUpdatePrefs}
        />
      </div>
    </div>
  );
}
