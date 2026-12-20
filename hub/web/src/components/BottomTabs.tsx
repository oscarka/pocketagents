import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { hasReadyCloudVoiceConfig } from '../voice/provider-routing.js';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';

function countPendingApprovals(hubState: any): number {
  const hosts = Array.isArray(hubState?.hosts) ? hubState.hosts : [];
  let total = 0;
  for (const h of hosts) {
    if (!h?.online) continue;
    const apps = Array.isArray(h?.bridgeState?.approvals) ? h.bridgeState.approvals : [];
    total += apps.length;
  }
  return total;
}

export function BottomTabs() {
  const footerRef = useRef<HTMLElement | null>(null);
  const [activeTab, setActiveTab] = useState<string>('chats');
  const [voiceReady, setVoiceReady] = useState<boolean>(() =>
    hasReadyCloudVoiceConfig((window as any).__dshVoiceConfig),
  );
  const [walkState, setWalkState] = useState<{ active: boolean; phase: string }>({
    active: Boolean((window as any).__dshWalkModeOpen),
    phase: 'idle',
  });
  const [approvalCount, setApprovalCount] = useState(() =>
    countPendingApprovals((window as any).__dshLastHubState),
  );
  const [isMemberRole, setIsMemberRole] = useState<boolean>(() =>
    (window as any).__dshLastHubState?.role === 'member',
  );

  useEffect(() => {
    const onWalk = (ev: any) => {
      const d = ev?.detail || {};
      setWalkState({ active: Boolean(d.active), phase: String(d.phase || 'idle') });
    };
    const onHub = (ev: any) => {
      const st = ev?.detail || (window as any).__dshLastHubState;
      setApprovalCount(countPendingApprovals(st));
      setIsMemberRole(st?.role === 'member');
    };
    const onVoiceCfg = (ev: any) => {
      setVoiceReady(hasReadyCloudVoiceConfig(ev?.detail || (window as any).__dshVoiceConfig));
    };
    const onTabChange = (ev: any) => {
      const next = String(ev?.detail?.tab || '').trim();
      if (next) setActiveTab(next);
    };
    window.addEventListener('dsh:walk-state', onWalk);
    window.addEventListener('dsh:hub-state', onHub);
    window.addEventListener('dsh:voice-config', onVoiceCfg);
    window.addEventListener('dsh:tab-change', onTabChange);
    return () => {
      window.removeEventListener('dsh:walk-state', onWalk);
      window.removeEventListener('dsh:hub-state', onHub);
      window.removeEventListener('dsh:voice-config', onVoiceCfg);
      window.removeEventListener('dsh:tab-change', onTabChange);
    };
  }, []);

  const showAiOrb = !isMemberRole && (voiceReady || activeTab === 'ai');

  useEffect(() => {
    if (footerRef.current) {
      applyLangToDom(footerRef.current, getLangPref());
    }
  }, [showAiOrb, isMemberRole]);

  return (
    <footer class="bottom-tabs" ref={footerRef}>
      <button
        type="button"
        class={`tab-btn ${activeTab === 'chats' ? 'active' : ''}`}
        id="tab-chats"
        onClick={() => (window as any).switchTab?.('chats')}
      >
        <span class="icon">💬</span>
        <span>对话</span>
      </button>

      {showAiOrb ? (
        /* 中间 C 位大号 AI 指挥中枢图标（仅在已配置可用云端 AI 密钥或处于 AI 视图时呈现） */
        <button
          type="button"
          class={`tab-btn tab-ai-hero ${activeTab === 'ai' ? 'active' : ''} ${walkState.active ? `is-live phase-${walkState.phase}` : ''}`}
          id="tab-ai"
          aria-label="AI"
          title="AI 指挥中枢"
          onClick={() => (window as any).switchTab?.('ai')}
        >
          <span class={`tab-ai-orb ${walkState.active ? `is-live phase-${walkState.phase}` : ''}`}>
            <svg class="tab-ai-bot-svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 8V4H8" />
              <rect width="16" height="12" x="4" y="8" rx="3" />
              <path d="M2 14h2" />
              <path d="M20 14h2" />
              <path d="M9 13v2" />
              <path d="M15 13v2" />
            </svg>
            <svg class="tab-ai-sparkle-svg" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2l2.1 5.9L20 10l-5.9 2.1L12 18l-2.1-5.9L4 10l5.9-2.1L12 2z" />
            </svg>
            {approvalCount > 0 ? (
              <span class="tab-ai-badge">{approvalCount > 9 ? '9+' : approvalCount}</span>
            ) : walkState.active ? (
              <span class="tab-ai-live-dot" />
            ) : null}
          </span>
        </button>
      ) : (
        /* 未配置云端 AI 密钥时保留经典「项目文件」直达入口 */
        <button
          type="button"
          class={`tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          id="tab-files"
          onClick={() => (window as any).switchTab?.('files')}
        >
          <span class="icon">📂</span>
          <span>项目文件</span>
        </button>
      )}

      <button
        type="button"
        class={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
        id="tab-settings"
        onClick={() => (window as any).switchTab?.('settings')}
      >
        <span class="icon">{isMemberRole ? '👤' : '⚙️'}</span>
        <span>{isMemberRole ? '我的' : '设备与设置'}</span>
      </button>
    </footer>
  );
}

