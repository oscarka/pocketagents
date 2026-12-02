import { h } from 'preact';
import { getActiveVoiceLang, type BroadcastQueueItem, type WalkTriageState } from '../../voice/walkHelpers';

export interface WalkQueueBarProps {
  queueItems: BroadcastQueueItem[];
  queueCursor: number;
  queuePaused: boolean;
  queueExpanded: boolean;
  onToggleExpanded: () => void;
  onCloseExpanded: () => void;
  onPlaybackControl: (ctrl: { kind: string; speechRate?: number; spokenReply?: string }) => void;
  onReplayItem: (idx: number, prefixResume: boolean) => void;
}

export function WalkQueueBar({
  queueItems,
  queueCursor,
  queuePaused,
  queueExpanded,
  onToggleExpanded,
  onCloseExpanded,
  onPlaybackControl,
  onReplayItem,
}: WalkQueueBarProps) {
  if (queueItems.length === 0) return null;
  return (
    <div class="walk-queue-wrap" onClick={e => e.stopPropagation()}>
      <div class="walk-queue-bar">
        <button
          type="button"
          class="walk-queue-summary"
          onClick={onToggleExpanded}
        >
          <span>{`📋 队列 ${Math.max(1, queueCursor + 1)} / ${queueItems.length}`}</span>
          {queuePaused && <span class="walk-queue-paused-tag">已暂停</span>}
        </button>
        <div class="walk-queue-btns">
          <button
            type="button"
            class="walk-queue-btn"
            title="上一条"
            onClick={() => onPlaybackControl({ kind: 'queue_prev' })}
          >
            ◀
          </button>
          <button
            type="button"
            class="walk-queue-btn"
            title={queuePaused ? '继续播报' : '暂停播报'}
            onClick={() => onPlaybackControl({ kind: queuePaused ? 'queue_resume' : 'queue_pause' })}
          >
            {queuePaused ? '▶' : '⏸'}
          </button>
          <button
            type="button"
            class="walk-queue-btn"
            title="下一条"
            onClick={() => onPlaybackControl({ kind: 'queue_next' })}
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
                onCloseExpanded();
                onReplayItem(idx, it.status === 'partial');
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
  );
}

export interface WalkTriageCardProps {
  triageState: WalkTriageState | null;
  onDecision: (decision: { kind: 'approvals_first' | 'completed_first' | 'continue_all' | 'defer' }) => void;
}

export function WalkTriageCard({ triageState, onDecision }: WalkTriageCardProps) {
  if (!triageState || triageState.total <= 0) return null;
  const isEn = getActiveVoiceLang() === 'en';
  return (
    <div class="walk-triage-card" id="walkTriageCard" onClick={e => e.stopPropagation()}>
      <div class="walk-triage-head">
        <span class="walk-triage-title">
          {triageState.paused
            ? (isEn ? '📋 Briefings Held for Later' : '📋 待播报已暂存')
            : (isEn ? '📋 Ready to Continue Briefings?' : '📋 有新播报待听，先听哪类？')}
        </span>
        <span class="walk-triage-counts">
          {isEn
            ? `${triageState.approvals} approval${triageState.approvals === 1 ? '' : 's'} · ${triageState.completed} result${triageState.completed === 1 ? '' : 's'}`
            : `${triageState.approvals} 审批 · ${triageState.completed} 结论`}
        </span>
      </div>
      <div class="walk-triage-actions">
        {triageState.approvals > 0 && (
          <button
            type="button"
            class="walk-triage-btn primary"
            onClick={() => onDecision({ kind: 'approvals_first' })}
          >
            {isEn ? '🔔 Approvals First' : '🔔 先听审批'}
          </button>
        )}
        {triageState.completed > 0 && (
          <button
            type="button"
            class="walk-triage-btn"
            onClick={() => onDecision({ kind: 'completed_first' })}
          >
            {isEn ? '✅ Results First' : '✅ 先听结论'}
          </button>
        )}
        <button
          type="button"
          class="walk-triage-btn"
          onClick={() => onDecision({ kind: 'continue_all' })}
        >
          {isEn ? '▶️ Continue All' : '▶️ 全部继续'}
        </button>
        {!triageState.paused && (
          <button
            type="button"
            class="walk-triage-btn ghost"
            onClick={() => onDecision({ kind: 'defer' })}
          >
            {isEn ? '⏸ Later' : '⏸ 稍后'}
          </button>
        )}
      </div>
    </div>
  );
}
