import { h } from 'preact';
import { setWalkAudioSessionMode } from '../../voice/walkAudio';
import type { VoiceConfigState, VoicePrefs } from '../VoiceProviderSheet';

export interface WalkPrefsDrawerProps {
  config: VoiceConfigState;
  detailMode: 'detailed' | 'verbatim' | 'concise';
  prefsSummaryText: string;
  walkPrefsOpen: boolean;
  onToggleOpen: () => void;
  onUpdatePrefs: (patch: Partial<VoicePrefs>) => void;
}

export function WalkPrefsDrawer({
  config,
  detailMode,
  prefsSummaryText,
  walkPrefsOpen,
  onToggleOpen,
  onUpdatePrefs,
}: WalkPrefsDrawerProps) {
  return (
    <div class="walk-prefs-wrap">
      {walkPrefsOpen && (
        <div class="walk-prefs-drawer" role="region" aria-label="随行偏好设置">
          <button
            type="button"
            id="walkBriefingDetailTile"
            class={`walk-pref-tile full-span ${detailMode !== 'concise' ? 'on' : ''}`}
            onClick={() => {
              const order: Array<'detailed' | 'verbatim' | 'concise'> = ['detailed', 'verbatim', 'concise'];
              const cur = (config.prefs.briefingDetail || 'detailed') as 'detailed' | 'verbatim' | 'concise';
              const next = order[(order.indexOf(cur) + 1) % order.length];
              onUpdatePrefs({ briefingDetail: next });
            }}
          >
            <span class="walk-pref-ico">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="4" y1="12" x2="18" y2="12" />
                <line x1="4" y1="18" x2="14" y2="18" />
              </svg>
            </span>
            <span class="walk-pref-copy">
              <span class="walk-pref-t1">播报详略（点击切换）</span>
              <span class="walk-pref-t2">
                {detailMode === 'verbatim'
                  ? '原文精读 · 几乎不压缩，保留原话直读（最快）'
                  : detailMode === 'concise'
                    ? '极简一句 · 约 60–80 字快速摘要'
                    : '详细要点 · 约 140–280 字讲清结论与选项'}
              </span>
            </span>
          </button>

          <button
            type="button"
            class={`walk-pref-tile ${config.prefs.proactiveBriefing !== 'manual' ? 'on' : ''}`}
            onClick={() => {
              const order: Array<'approvals' | 'all' | 'manual'> = ['approvals', 'all', 'manual'];
              const next = order[(order.indexOf(config.prefs.proactiveBriefing) + 1) % order.length];
              onUpdatePrefs({ proactiveBriefing: next });
            }}
          >
            <span class="walk-pref-ico">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
            </span>
            <span class="walk-pref-copy">
              <span class="walk-pref-t1">主动播报</span>
              <span class="walk-pref-t2">
                {config.prefs.proactiveBriefing === 'approvals'
                  ? '仅审批提醒'
                  : config.prefs.proactiveBriefing === 'all'
                    ? '审批与完成'
                    : '仅手动播报'}
              </span>
            </span>
          </button>

          <button
            type="button"
            class={`walk-pref-tile ${config.prefs.autoListenAfterBriefing ? 'on' : ''}`}
            onClick={() => onUpdatePrefs({ autoListenAfterBriefing: !config.prefs.autoListenAfterBriefing })}
          >
            <span class="walk-pref-ico">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
              </svg>
            </span>
            <span class="walk-pref-copy">
              <span class="walk-pref-t1">连续对话</span>
              <span class="walk-pref-t2">{config.prefs.autoListenAfterBriefing ? '播完自动开麦' : '手动点开麦'}</span>
            </span>
          </button>

          <button
            type="button"
            class={`walk-pref-tile ${config.prefs.duckMusicMode ? 'on' : ''}`}
            onClick={() => {
              const nextDuck = !config.prefs.duckMusicMode;
              setWalkAudioSessionMode(nextDuck ? 'ambient' : 'auto');
              onUpdatePrefs({ duckMusicMode: nextDuck });
            }}
          >
            <span class="walk-pref-ico">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                <path d="M9 18V5l12-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
            </span>
            <span class="walk-pref-copy">
              <span class="walk-pref-t1">听歌混音</span>
              <span class="walk-pref-t2">{config.prefs.duckMusicMode ? '压低背景音乐' : '独占音频'}</span>
            </span>
          </button>

          <button
            type="button"
            class={`walk-pref-tile ${config.prefs.autoVad ? 'on' : ''}`}
            onClick={() => onUpdatePrefs({ autoVad: !config.prefs.autoVad })}
          >
            <span class="walk-pref-ico">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M9 10v4M15 10v4" />
              </svg>
            </span>
            <span class="walk-pref-copy">
              <span class="walk-pref-t1">免提连续对话</span>
              <span class="walk-pref-t2">{config.prefs.autoVad ? '停顿零流量值守 · 开口自动唤醒' : '手动点开始/结束'}</span>
            </span>
          </button>
        </div>
      )}

      <button
        type="button"
        id="walkPrefsToggleBtn"
        class={`walk-prefs-capsule ${walkPrefsOpen ? 'open' : ''}`}
        aria-expanded={walkPrefsOpen}
        onClick={onToggleOpen}
      >
        <span class="walk-prefs-left">
          <span class="walk-prefs-dots" aria-hidden="true">
            <i class={config.prefs.proactiveBriefing !== 'manual' ? '' : 'off'} />
            <i class={config.prefs.autoListenAfterBriefing ? '' : 'off'} />
            <i class={config.prefs.duckMusicMode ? '' : 'off'} />
            <i class={config.prefs.autoVad ? '' : 'off'} />
          </span>
          <span class="walk-prefs-summary">{prefsSummaryText}</span>
        </span>
        <svg class="walk-prefs-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M18 15l-6-6-6 6" />
        </svg>
      </button>
    </div>
  );
}
