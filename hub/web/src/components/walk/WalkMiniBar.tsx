import { h } from 'preact';
import type { WalkPhase } from '../../voice/walkHelpers';

export interface WalkMiniBarProps {
  walkPhase: WalkPhase;
  chatScreenOpen: boolean;
  miniBarTitle: string;
  miniBarPreview: string;
  approvalsCount: number;
  onExpand: () => void;
  onMicOrSkip: () => void;
  onEnd: () => void;
}

export function WalkMiniBar({
  walkPhase,
  chatScreenOpen,
  miniBarTitle,
  miniBarPreview,
  approvalsCount,
  onExpand,
  onMicOrSkip,
  onEnd,
}: WalkMiniBarProps) {
  return (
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
        onClick={onExpand}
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
            {approvalsCount > 0 && (
              <span class="walk-mini-badge">{`${approvalsCount} 待审批`}</span>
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
            onMicOrSkip();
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
            onEnd();
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
