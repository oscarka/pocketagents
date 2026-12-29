import { h, Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { hasReadyCloudVoiceConfig } from '../voice/voice-ready.js';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';

export function TopBar() {
  const [walkState, setWalkState] = useState<{ active: boolean; phase: string }>({
    active: Boolean((window as any).__dshWalkModeOpen),
    phase: 'idle',
  });
  const [voiceReady, setVoiceReady] = useState<boolean>(() =>
    hasReadyCloudVoiceConfig((window as any).__dshVoiceConfig),
  );
  const [hubRole, setHubRole] = useState<string>(() =>
    String((window as any).__dshLastHubState?.role || ''),
  );
  const isMemberRole = hubRole === 'member';
  const isAdminRole = hubRole === 'admin';
  const [memberHostCount, setMemberHostCount] = useState<number>(() =>
    Array.isArray((window as any).__dshLastHubState?.hosts) ? (window as any).__dshLastHubState.hosts.length : 0,
  );
  const [lanBannerDismissed, setLanBannerDismissed] = useState<boolean>(() => {
    try { return sessionStorage.getItem('dsh_lan_banner_dismissed') === '1'; } catch { return false; }
  });
  const isWechatInApp = typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent || '');
  const isDemoQuery = typeof location !== 'undefined' && new URLSearchParams(location.search || '').get('demo') === '1';
  const isPlainHttpLan = typeof location !== 'undefined'
    && !isDemoQuery
    && location.protocol === 'http:'
    && !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname || '');

  useEffect(() => {
    const onWalkState = (ev: any) => {
      const detail = ev?.detail || {};
      setWalkState({
        active: Boolean(detail.active),
        phase: String(detail.phase || 'idle'),
      });
    };
    const onHubState = (ev: any) => {
      const st = ev?.detail || (window as any).__dshLastHubState;
      setHubRole(String(st?.role || ''));
      setMemberHostCount(Array.isArray(st?.hosts) ? st.hosts.length : 0);
    };
    const onVoiceCfg = (ev: any) => {
      setVoiceReady(hasReadyCloudVoiceConfig(ev?.detail || (window as any).__dshVoiceConfig));
    };
    window.addEventListener('dsh:walk-state', onWalkState);
    window.addEventListener('dsh:hub-state', onHubState);
    window.addEventListener('dsh:voice-config', onVoiceCfg);
    return () => {
      window.removeEventListener('dsh:walk-state', onWalkState);
      window.removeEventListener('dsh:hub-state', onHubState);
      window.removeEventListener('dsh:voice-config', onVoiceCfg);
    };
  }, []);

  useEffect(() => {
    const lang = getLangPref();
    if (lang === 'en') {
      for (const id of ['mobileTopHostBtn', 'wechatBrowserBanner', 'lanModeBanner']) {
        const el = document.getElementById(id);
        if (el) applyLangToDom(el, lang);
      }
    }
  }, [hubRole, memberHostCount, lanBannerDismissed, walkState.active]);

  return (
    <Fragment>
      {/* 1. 唯一极简顶栏 */}
      <header class="top-bar" id="mobileTopHostBtn">
        <div class="top-bar-left">
          <button
            type="button"
            class="host-switcher-btn"
            onClick={() => {
              if (isMemberRole && memberHostCount <= 1) return;
              (window as any).openHostSheet?.();
            }}
          >
            <span class="status-dot" id="topHostDot"></span>
            <span class="host-switcher-name" id="topHostName">
              连接中...
            </span>
            {(!isMemberRole || memberHostCount > 1) && <span class="host-switcher-caret">▾</span>}
          </button>
          {!isMemberRole && (
            <button
              type="button"
              id="turboBadgeBtn"
              onClick={() => (window as any).openTurboGuideSheet?.()}
              style="border:1px solid #a7f3d0;background:#ecfdf5;color:#059669;border-radius:999px;padding:4px 9px;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;"
            >
              ⚡ 极速
            </button>
          )}
        </div>
        <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
          {(!isMemberRole || voiceReady || walkState.active) && (
            <button
              type="button"
              id="topWalkModeBtn"
              class={`top-walk-btn ${walkState.active ? `active phase-${walkState.phase}` : ''}`}
              aria-label="边走边听"
              title={walkState.active ? '边走边听运行中 · 点击展开' : '开启边走边听'}
              onClick={() => {
                if (typeof (window as any).switchTab === 'function') {
                  (window as any).switchTab('ai');
                } else {
                  (window as any).openWalkMode?.();
                }
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
              </svg>
              {walkState.active && <span class="top-walk-live-dot" />}
            </button>
          )}
          <button
            type="button"
            data-lang-toggle="1"
            onClick={() => (window as any).toggleLangPreference?.()}
            style="border:1px solid var(--border);background:var(--subtle);color:var(--text-secondary);border-radius:999px;padding:4px 7px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;"
          >
            🌐 EN
          </button>
          <button
            type="button"
            class="new-chat-btn"
            onClick={() => (window as any).openNewTaskSheet?.()}
          >
            <span>＋</span>
            <span>新建对话</span>
          </button>
        </div>
      </header>

      {/* 交互式体验沙盒条（仅 ?demo=1 时显示，零后台数据泄露） */}
      <div id="demoModeBanner" class="demo-mode-banner" style="display:none;">
        <div class="demo-mode-text" id="demoModeBannerText">
          ✨ Interactive Demo · Swipe cards or tap Approve
        </div>
        <div class="demo-mode-actions">
          <button
            type="button"
            class="demo-pill-btn demo-pill-primary"
            onClick={() => (window as any).demoCopyAgentPrompt?.()}
            title="Copy 1-line prompt for your AI Agent to install PocketAgents"
          >
            🤖 Agent
          </button>
          <button
            type="button"
            class="demo-pill-btn"
            onClick={() => (window as any).demoCopyNpx?.()}
            title="Copy npx pocketagents"
          >
            📋 npx
          </button>
          <button
            type="button"
            class="demo-pill-btn"
            onClick={() => (window as any).demoResetSandbox?.()}
            title="Reset Demo"
          >
            ↻
          </button>
          <a
            class="demo-pill-btn"
            href="https://github.com/oscarka/pocketagents"
            target="_blank"
            rel="noopener noreferrer"
          >
            ⭐ GitHub
          </a>
        </div>
      </div>

      {/* 微信内置浏览器防坑引导条 */}
      {isWechatInApp && (
        <div id="wechatBrowserBanner" class="wechat-browser-banner">
          <span>📱 当前在微信内打开（易断连且禁用语音）：请点右上角 <strong>···</strong> 选择 <strong>在浏览器中打开</strong></span>
        </div>
      )}

      {/* 仅局域网模式红绿灯状态条（仅已登录管理员且非微信叠层时显示，退登或共享成员绝不闪出） */}
      {isPlainHttpLan && !isWechatInApp && !lanBannerDismissed && isAdminRole && (
        <div id="lanModeBanner" class="lan-mode-banner">
          <span class="lan-mode-text">
            🏠 <strong>仅局域网模式</strong>（同 Wi-Fi 看任务与审批 · 手机语音与锁屏推送需升级 Railway 固定公网）
          </span>
          <div class="lan-mode-actions">
            <a
              class="lan-mode-link"
              href="https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p"
              target="_blank"
              rel="noopener noreferrer"
            >
              升级公网
            </a>
            <button
              type="button"
              class="lan-mode-close"
              aria-label="关闭局域网提示"
              onClick={() => {
                setLanBannerDismissed(true);
                try { sessionStorage.setItem('dsh_lan_banner_dismissed', '1'); } catch { }
              }}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* 断线重连状态细条 (#11) */}
      <div
        id="connectionStatusBanner"
        class="connection-status-banner"
        style="display:none;"
        onClick={() => (window as any).manualReconnectNow?.()}
      >
        <span>⚠️ 网络连接中断，正在自动重连…</span>
        <span style="text-decoration:underline;margin-left:6px;font-weight:700;">点此立即重试</span>
      </div>

      {/* 2. 搜索框 + 智能状态/项目筛选条 */}
      <div class="search-and-filter" id="searchAndFilterBox">
        <div class="search-box-wrap">
          <div class="search-box">
            <span style="font-size:13px;color:#94a3b8;">🔍</span>
            <input
              id="searchInput"
              placeholder="搜索对话标题、项目或内容..."
              onInput={() => (window as any).onSearchInput?.()}
            />
            <button
              type="button"
              class="search-clear"
              id="searchClearBtn"
              onClick={() => (window as any).clearSearch?.()}
            >
              ✕
            </button>
          </div>
        </div>
        <nav class="filter-strip" id="projectStrip"></nav>
      </div>
    </Fragment>
  );
}

