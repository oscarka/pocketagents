import { h } from 'preact';
import type { DraftCard, PinChallenge } from '../../voice/walkHelpers';

export interface WalkDraftCardProps {
  activeDraft: DraftCard | null;
  draftSubmitting: boolean;
  onAction: (action: 'confirm' | 'cancel') => void;
}

export function WalkDraftCard({ activeDraft, draftSubmitting, onAction }: WalkDraftCardProps) {
  if (!activeDraft) return null;
  return (
    <div
      class={`walk-draft-card ${activeDraft.status === 'awaiting_confirm' ? 'is-ready' : ''}`}
      id="walkDraftCard"
      onClick={e => e.stopPropagation()}
    >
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
            onClick={() => onAction('confirm')}
          >
            {draftSubmitting ? '创建中…' : '✅ 确认创建'}
          </button>
        )}
        <button
          type="button"
          class="walk-draft-btn-cancel"
          disabled={draftSubmitting}
          onClick={() => onAction('cancel')}
        >
          取消
        </button>
      </div>
    </div>
  );
}

export interface WalkPinCardProps {
  activePin: PinChallenge | null;
  pinSecLeft: number;
  onClearPin: (rejectAlso: boolean) => void;
}

export function WalkPinCard({ activePin, pinSecLeft, onClearPin }: WalkPinCardProps) {
  if (!activePin) return null;
  return (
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
        <button type="button" class="walk-pin-btn-deny" onClick={() => onClearPin(true)}>
          立即拒绝
        </button>
        <button type="button" class="walk-pin-btn-cancel" onClick={() => onClearPin(false)}>
          取消弹窗
        </button>
      </div>
    </div>
  );
}
