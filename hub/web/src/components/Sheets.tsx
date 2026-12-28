import { h, Fragment } from 'preact';

export function Sheets() {
  const closeIfBackdrop = (sheetId: string) => (e: MouseEvent) => {
    if (e.target === e.currentTarget) {
      (window as any).closeSheet?.(sheetId);
    }
  };

  return (
    <Fragment>
      {/* 抽屉 1：切换电脑 */}
      <div class="sheet-backdrop" id="hostSheet" onClick={closeIfBackdrop('hostSheet')}>
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>切换遥控的电脑</span>
            <span
              style="font-size:12px;color:var(--muted);font-weight:500;"
              id="hostSheetCountLabel"
            ></span>
          </div>
          <div id="hostOptionList"></div>
        </div>
      </div>

      {/* 抽屉 2：新建对话半屏面板 */}
      <div class="sheet-backdrop" id="newTaskSheet" onClick={closeIfBackdrop('newTaskSheet')}>
        <div class="sheet-panel new-task-sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:12px;">
            <span>✨ 新建远程对话任务</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('newTaskSheet')}
            >
              ✕
            </button>
          </div>

          {/* 0. 原生模式切换：普通单机对话 | 双机自动验收闭环 */}
          <div class="nr-mode-seg" id="newTaskModeSeg" role="tablist" aria-label="任务模式">
            <button
              type="button"
              id="newTaskModeSingleBtn"
              class="nr-mode-btn active"
              onClick={() => (window as any).setNewTaskRelayMode?.(false)}
            >
              💬 普通单机对话
            </button>
            <button
              type="button"
              id="newTaskModeRelayBtn"
              class="nr-mode-btn"
              onClick={() => (window as any).setNewTaskRelayMode?.(true)}
            >
              🔁 双机自动验收闭环
            </button>
          </div>

          {/* 1. 结构化执行目标卡片（紧凑合并电脑与引擎） */}
          <div class="new-task-context-card">
            <div class="new-task-context-row">
              <span class="context-row-label" id="newTaskHostLabel">💻 执行电脑</span>
              <div class="context-row-chips" id="newTaskHostChips"></div>
            </div>
            <div class="new-task-context-row">
              <span class="context-row-label">⚡ 执行引擎</span>
              <div class="context-row-chips" id="newTaskHarnessChips"></div>
            </div>
            <div
              id="newTaskHarnessWarn"
              style="display:none;margin-top:8px;padding:7px 10px;border-radius:9px;background:var(--amber-soft);color:#b45309;font-size:12px;line-height:1.45;"
            ></div>
          </div>

          {/* 2. 项目文件夹单行横滑 + 浏览任意目录 + 新建工作区 */}
          <div class="new-task-proj-section">
            <div class="new-task-proj-header">
              <span class="proj-header-title">📁 项目工作区</span>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap;">
                <button
                  type="button"
                  class="proj-header-more-btn"
                  id="newTaskBrowseDirBtn"
                  onClick={() => (window as any).openNewTaskProjectPickerSheet?.('browse')}
                >
                  📂 选择目录
                </button>
                <button
                  type="button"
                  class="proj-header-more-btn"
                  id="newTaskCreateWsBtn"
                  onClick={() => (window as any).openNewTaskProjectPickerSheet?.('create')}
                >
                  ＋ 新工作区
                </button>
                <button
                  type="button"
                  class="proj-header-more-btn"
                  id="newTaskProjMoreBtn"
                  onClick={() => (window as any).openNewTaskProjectPickerSheet?.('recent')}
                >
                  全部 ▾
                </button>
              </div>
            </div>
            <div class="new-task-proj-scroll" id="newTaskProjectChips"></div>
            <div
              id="newTaskSelectedPathBar"
              style="margin-top:5px;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
            ></div>
          </div>

          {/* 2.5 双机自动配对智能摘要条（仅在双机模式显示，默认 0 必填项） */}
          <div id="newTaskRelaySmartSlot" style="display:none;"></div>

          {/* 3. 核心视觉主角：宽敞输入卡片 + 内置底栏工具栏 */}
          <div class="new-task-card-wrap">
            <div
              class="composer-attachments-strip"
              id="newTaskAttachmentsStrip"
              style="display:none;margin-bottom:8px;border:1px solid var(--border);border-radius:12px;"
            ></div>
            <div
              class="voice-hint-bar"
              id="newTaskVoiceHintBar"
              style="display:none;margin-bottom:8px;"
              onClick={() => (window as any).hideVoiceHintBar?.('newTaskInput')}
            ></div>

            <textarea
              class="new-task-textarea"
              id="newTaskInput"
              placeholder="输入你想让电脑执行的任务，或点击下方传文件/图片/语音输入..."
              autocorrect="on"
              autocapitalize="sentences"
              spellcheck={true}
              onInput={e => {
                if (!(window as any).isVoiceRecording?.() && !(e as any)?.isComposing) {
                  (window as any).hideVoiceHintBar?.('newTaskInput');
                }
              }}
              onPaste={e => (window as any).onComposerPaste?.(e, 'newTask')}
            ></textarea>

            {/* 输入框内置底栏 */}
            <div class="new-task-toolbar">
              <input
                type="file"
                id="newTaskImageInput"
                multiple
                style="display:none;"
                onChange={e => (window as any).onChatImageSelected?.(e, 'newTask')}
              />
              <button
                type="button"
                class="new-task-tool-btn model-btn"
                id="newTaskModelBtn"
                title="选择模型"
                onClick={e => {
                  e.preventDefault();
                  e.stopPropagation();
                  (window as any).openModelPickerSheet?.('newTask');
                }}
              >
                <span id="newTaskModelBtnLabel">🤖 默认模型</span>
                <span class="model-arrow" style="opacity:0.7;font-size:10px;margin-left:3px;">▾</span>
              </button>
              <div class="new-task-toolbar-actions">
                <button
                  type="button"
                  class="new-task-tool-btn"
                  id="newTaskImageBtn"
                  onClick={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    (window as any).triggerImagePicker?.('newTask');
                  }}
                >
                  📎 文件/图
                </button>
                <button
                  type="button"
                  class="new-task-tool-btn"
                  id="newTaskVoiceBtn"
                  onMouseDown={e => {
                    e.preventDefault();
                  }}
                  onClick={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    (window as any).toggleVoiceInput?.('newTaskInput', 'newTaskVoiceBtn');
                  }}
                >
                  🎤 语音
                </button>
              </div>
            </div>
          </div>

          {/* 4. 快捷提示词微横条 */}
          <div class="new-task-quick-strip">
            <button
              type="button"
              class="quick-prompt-pill"
              onClick={() =>
                (window as any).fillQuickPrompt?.('帮我检查当前项目的定时任务和运行日志是否正常')
              }
            >
              🔍 检查运行状态
            </button>
            <button
              type="button"
              class="quick-prompt-pill"
              onClick={() => (window as any).fillQuickPrompt?.('运行单元测试并修复所有报错')}
            >
              🧪 跑测试修 Bug
            </button>
            <button
              type="button"
              class="quick-prompt-pill"
              onClick={() =>
                (window as any).fillQuickPrompt?.('查看 git status 并总结最近的代码改动')
              }
            >
              📦 总结代码改动
            </button>
          </div>

          <button
            type="button"
            id="newTaskSubmitBtn"
            class="primary-block-btn new-task-submit-btn"
            onClick={() => (window as any).submitNewTask?.()}
          >
            🚀 立即在电脑上启动任务
          </button>
        </div>
      </div>

      {/* 抽屉 2-b：项目文件夹选择 / 远程目录浏览 / 新建工作区抽屉 */}
      <div
        class="sheet-backdrop"
        id="newTaskProjectPickerSheet"
        onClick={closeIfBackdrop('newTaskProjectPickerSheet')}
      >
        <div class="sheet-panel" style="max-height:82dvh;display:flex;flex-direction:column;">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="newTaskPickerSheetTitle">📁 选择目录或新建工作区</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('newTaskProjectPickerSheet')}
            >
              ✕
            </button>
          </div>
          <div
            id="newTaskPickerModeTabs"
            style="display:flex;gap:6px;padding:3px;background:var(--subtle);border-radius:10px;margin-bottom:10px;"
          >
            <button
              type="button"
              class="theme-seg-btn"
              id="newTaskTabRecent"
              style="flex:1;padding:6px 8px;font-size:12.5px;"
              onClick={() => (window as any).switchNewTaskPickerMode?.('recent')}
            >
              🕒 已有工作区
            </button>
            <button
              type="button"
              class="theme-seg-btn"
              id="newTaskTabBrowse"
              style="flex:1;padding:6px 8px;font-size:12.5px;"
              onClick={() => (window as any).switchNewTaskPickerMode?.('browse')}
            >
              📂 选择目录
            </button>
            <button
              type="button"
              class="theme-seg-btn"
              id="newTaskTabCreate"
              style="flex:1;padding:6px 8px;font-size:12.5px;"
              onClick={() => (window as any).switchNewTaskPickerMode?.('create')}
            >
              ✨ 新工作区
            </button>
          </div>
          <div id="newTaskPickerSearchWrap" style="padding:0 2px 8px;">
            <input
              type="text"
              class="auth-input"
              id="newTaskProjectSearchInput"
              placeholder="搜索项目名称或路径..."
              style="margin:0;"
              onInput={e => (window as any).filterNewTaskProjects?.((e.target as any).value)}
            />
          </div>
          <div
            class="host-options-list"
            id="newTaskProjectPickerBody"
            style="flex:1;max-height:56vh;overflow-y:auto;"
          ></div>
        </div>
      </div>

      {/* 抽屉 3：会话更多操作菜单 */}
      <div
        class="sheet-backdrop"
        id="taskActionSheet"
        onClick={closeIfBackdrop('taskActionSheet')}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" id="actionSheetTitle">
            会话操作
          </div>
          <div id="actionSheetBody"></div>
        </div>
      </div>

      {/* 抽屉 4：聊天页内「📂 项目文件速览抽屉」（支持上拉手柄展开至近全屏 / 下拉收起或关闭） */}
      <div
        class="sheet-backdrop"
        id="inChatFileSheet"
        onClick={closeIfBackdrop('inChatFileSheet')}
      >
        <div
          class="sheet-panel"
          data-expandable="1"
        >
          <div
            class="sheet-drag-zone"
            title="上拉或点击展开更多"
            onClick={() => (window as any).toggleFileSheetExpanded?.()}
          >
            <div class="sheet-handle"></div>
          </div>
          <div
            class="sheet-title"
            style="padding:0 14px 9px;margin:0;border-bottom:1px solid var(--border);gap:8px;"
          >
            <span
              id="inChatFileTitle"
              style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;"
            >
              📂 当前项目文件速览
            </span>
            <div class="sheet-title-actions">
              <button
                type="button"
                id="inChatFileExpandBtn"
                class="sheet-icon-btn"
                title="展开显示更多"
                aria-label="展开显示更多"
                onClick={() => (window as any).toggleFileSheetExpanded?.()}
              >
                ⤢
              </button>
              <button
                type="button"
                class="sheet-icon-btn"
                title="关闭"
                aria-label="关闭"
                onClick={() => (window as any).closeMobileFile?.()}
              >
                ✕
              </button>
            </div>
          </div>
          <div id="inChatFileBody" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;"></div>
        </div>
      </div>

      {/* 抽屉 5：跨电脑迁移向导抽屉 */}
      <div
        class="sheet-backdrop"
        id="mobileSettingsSheet"
        onClick={closeIfBackdrop('mobileSettingsSheet')}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>📦 跨电脑一键迁移向导</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('mobileSettingsSheet')}
            >
              ✕
            </button>
          </div>
          <div id="migrateWizardBody"></div>
        </div>
      </div>

      {/* 抽屉 6：Rust 极速实时引擎与最流畅设置指南 */}
      <div
        class="sheet-backdrop"
        id="turboGuideSheet"
        onClick={closeIfBackdrop('turboGuideSheet')}
      >
        <div class="sheet-panel" style="max-height:86dvh;overflow-y:auto;">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>⚡ 极速实时同步 (Rust + SSE) 指南</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('turboGuideSheet')}
            >
              ✕
            </button>
          </div>
          <div id="turboGuideBody"></div>
        </div>
      </div>

      {/* 抽屉 6b：单条对话审批档位选择器 */}
      <div
        class="sheet-backdrop"
        id="conversationPermSheet"
        onClick={closeIfBackdrop('conversationPermSheet')}
      >
        <div class="sheet-panel" style="max-height:86dvh;overflow-y:auto;">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>🛡️ 当前对话审批档位</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('conversationPermSheet')}
            >
              ✕
            </button>
          </div>
          <div id="conversationPermBody"></div>
        </div>
      </div>

      {/* 抽屉 7：端到端加密分享链接结果卡片 (#2) */}
      <div
        class="sheet-backdrop"
        id="shareResultSheet"
        onClick={closeIfBackdrop('shareResultSheet')}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>🔗 端到端加密分享已生成</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('shareResultSheet')}
            >
              ✕
            </button>
          </div>
          <div id="shareResultBody"></div>
        </div>
      </div>

      {/* 抽屉 8：6 位手机免密配对码弹窗 (#6) */}
      <div
        class="sheet-backdrop"
        id="pairingCodeSheet"
        onClick={(e: any) => {
          if (e.target === e.currentTarget) {
            (window as any).closePairingCodeSheet?.();
          }
        }}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span>📱 添加新手机（6 位配对码）</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closePairingCodeSheet?.()}
            >
              ✕
            </button>
          </div>
          <div id="pairingCodeBody"></div>
        </div>
      </div>

      {/* 抽屉 9：剪贴板复制兜底面板 (#12) */}
      <div
        class="sheet-backdrop"
        id="copyFallbackSheet"
        onClick={closeIfBackdrop('copyFallbackSheet')}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span id="copyFallbackTitle">📋 复制内容</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('copyFallbackSheet')}
            >
              ✕
            </button>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">
            当前浏览器限制自动写入剪贴板，请点下方按钮或长按文本框全选复制：
          </div>
          <textarea
            id="copyFallbackTextarea"
            readonly
            class="new-task-textarea"
            style="min-height:92px;font-family:var(--mono);font-size:12px;margin-bottom:10px;"
            onClick={e => (e.currentTarget as HTMLTextAreaElement).select()}
          ></textarea>
          <div style="display:flex;gap:8px;">
            <button
              type="button"
              class="primary-block-btn"
              style="margin-top:0;flex:1;"
              onClick={() => (window as any).retryCopyFromFallbackSheet?.()}
            >
              📋 点击复制
            </button>
            <button
              type="button"
              class="choice-chip"
              style="padding:0 16px;"
              onClick={() => (window as any).closeSheet?.('copyFallbackSheet')}
            >
              关闭
            </button>
          </div>
        </div>
      </div>

      {/* 抽屉 10：AI 模型选择器弹窗 */}
      <div
        class="sheet-backdrop"
        id="modelPickerSheet"
        onClick={closeIfBackdrop('modelPickerSheet')}
      >
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title">
            <span id="modelPickerTitle">🤖 选择 AI 模型</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;"
              onClick={() => (window as any).closeSheet?.('modelPickerSheet')}
            >
              ✕
            </button>
          </div>
          <div id="modelPickerBody"></div>
        </div>
      </div>

      {/* 抽屉：Antigravity 插件详情与远程启停 */}
      <div class="sheet-backdrop" id="pluginDetailSheet" onClick={closeIfBackdrop('pluginDetailSheet')}>
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="pluginDetailSheetTitle">🧩 插件详情</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('pluginDetailSheet')}
            >
              ✕
            </button>
          </div>
          <div id="pluginDetailBody"></div>
        </div>
      </div>

      {/* 抽屉：从 GitHub 安全预检并远程安装 PocketAgents 插件包 */}
      <div class="sheet-backdrop" id="githubPluginInstallSheet" onClick={closeIfBackdrop('githubPluginInstallSheet')}>
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="githubPluginInstallTitle">🛡️ 从 GitHub 安全安装插件</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('githubPluginInstallSheet')}
            >
              ✕
            </button>
          </div>
          <div id="githubPluginInstallBody"></div>
        </div>
      </div>

      {/* 抽屉：插件声明式交互参数与素材工作台（Studio v2，按需懒加载） */}
      <div class="sheet-backdrop pa-studio-sheet" id="pluginStudioSheet" onClick={closeIfBackdrop('pluginStudioSheet')}>
        <div class="sheet-panel pa-studio-panel">
          <div class="pa-studio-chrome">
            <div class="sheet-handle pa-studio-handle"></div>
            <div class="pa-studio-topbar">
              <div class="pa-studio-brand">
                <span class="pa-studio-brand-icon" id="pluginStudioBrandIcon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="15" rx="2"/><polyline points="17 2 12 7 7 2"/></svg>
                </span>
                <span class="pa-studio-title" id="pluginStudioTitle">插件交互面板</span>
              </div>
              <div class="pa-studio-topbar-actions">
                <span id="pluginStudioTopActions"></span>
                <button
                  type="button"
                  class="pa-studio-icon-btn"
                  aria-label="Close"
                  onClick={() => (window as any).closeSheet?.('pluginStudioSheet')}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
            </div>
          </div>
          <div id="pluginStudioBody" class="pa-studio-body-shell"></div>
        </div>
      </div>

      {/* 抽屉：多插件工具箱（可同时使用多个插件，按需懒加载） */}
      <div class="sheet-backdrop" id="pluginToolboxSheet" onClick={closeIfBackdrop('pluginToolboxSheet')}>
        <div class="sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="pluginToolboxTitle">🧩 插件工具箱</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('pluginToolboxSheet')}
            >
              ✕
            </button>
          </div>
          <div id="pluginToolboxBody"></div>
        </div>
      </div>

      {/* 抽屉：统一文件导出 / 保存 / 分享动作表（叠加在文件预览抽屉上方） */}
      <div class="sheet-backdrop" id="fileExportSheet" onClick={closeIfBackdrop('fileExportSheet')}>
        <div class="sheet-panel file-export-sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="fileExportSheetTitle" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;">
              ⤓ 导出与分享
            </span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;flex-shrink:0;"
              onClick={() => (window as any).closeSheet?.('fileExportSheet')}
            >
              ✕
            </button>
          </div>
          <div id="fileExportSheetBody"></div>
        </div>
      </div>

      {/* 抽屉：Antigravity 撤回到指定消息确认面板（带受影响文件预览与显式取消操作） */}
      <div
        class="sheet-backdrop"
        id="revertConfirmSheet"
        onClick={e => {
          if (e.target === e.currentTarget) {
            (window as any).cancelAntigravityRevertSheet?.();
          }
        }}
      >
        <div class="sheet-panel revert-confirm-sheet-panel">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:10px;">
            <span id="revertConfirmSheetTitle">↩ 撤回到此消息</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;flex-shrink:0;"
              aria-label="取消"
              onClick={() => (window as any).cancelAntigravityRevertSheet?.()}
            >
              ✕
            </button>
          </div>
          <div id="revertConfirmSheetBody"></div>
        </div>
      </div>

      {/* 全屏 HTML 交互预览层（自带顶部安全区返回栏，解决移动端与 iOS 主屏幕模式体验网页无返回键问题） */}
      <div
        id="htmlPreviewOverlay"
        style="display:none;position:fixed;inset:0;z-index:9999;background:#0f172a;flex-direction:column;"
      >
        <div
          style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:max(10px, env(safe-area-inset-top)) 12px 10px;background:#0f172a;border-bottom:1px solid rgba(148,163,184,0.22);color:#f8fafc;flex-shrink:0;"
        >
          <button
            type="button"
            class="icon-pill-btn"
            style="background:rgba(255,255,255,0.12);color:#ffffff;border-color:rgba(255,255,255,0.22);font-weight:700;padding:6px 12px;"
            onClick={() => (window as any).closeFullscreenHtmlPreview?.()}
          >
            ‹ 返回对话
          </button>
          <span
            id="htmlPreviewOverlayTitle"
            style="font-size:13.5px;font-weight:700;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;text-align:center;"
          >
            🌐 HTML 交互预览
          </span>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button
              type="button"
              class="icon-pill-btn"
              title="保存或分享此 HTML 文件"
              aria-label="保存或分享此 HTML 文件"
              style="background:rgba(255,255,255,0.1);color:#e2e8f0;border-color:rgba(255,255,255,0.18);"
              onClick={e => (window as any).downloadFullscreenHtmlPreview?.(e.currentTarget)}
            >
              ⤓
            </button>
            <button
              type="button"
              class="icon-pill-btn"
              id="htmlPreviewFitBtn"
              data-html-fit-btn="1"
              title="切换适配屏幕或 1:1 原尺寸拖动"
              style="background:rgba(255,255,255,0.1);color:#e2e8f0;border-color:rgba(255,255,255,0.18);"
              onClick={() => (window as any).toggleHtmlFitMode?.()}
            >
              🔍 1:1
            </button>
            <button
              type="button"
              class="icon-pill-btn"
              id="htmlPreviewModeBtn"
              style="background:rgba(255,255,255,0.1);color:#e2e8f0;border-color:rgba(255,255,255,0.18);"
              onClick={() => (window as any).toggleFullscreenHtmlSource?.()}
            >
              &lt;/&gt; 源码
            </button>
            <button
              type="button"
              class="icon-pill-btn"
              title="重新加载网页"
              style="background:rgba(255,255,255,0.1);color:#e2e8f0;border-color:rgba(255,255,255,0.18);"
              onClick={() => (window as any).reloadFullscreenHtmlPreview?.()}
            >
              🔄
            </button>
          </div>
        </div>
        <div id="htmlPreviewOverlayBody" style="flex:1;position:relative;background:#ffffff;overflow:auto;"></div>
      </div>

      {/* 全屏图片捏合缩放灯箱（双指缩放 1×-6× / 双击放大 / 单指拖动 / 下滑关闭 / 放大自动切无损原图） */}
      <div id="imageLightboxOverlay" class="image-lightbox-overlay" style="display:none;">
        <div class="image-lightbox-topbar">
          <button
            type="button"
            class="image-lightbox-btn"
            aria-label="关闭大图"
            onClick={() => (window as any).closeImageLightbox?.()}
          >
            ✕ 关闭
          </button>
          <span id="imageLightboxTitle" class="image-lightbox-title">图片预览</span>
          <span id="imageLightboxCounter" class="image-lightbox-counter" style="display:none;"></span>
          <div class="image-lightbox-actions">
            <button
              type="button"
              id="imageLightboxZoomBadge"
              class="image-lightbox-btn"
              title="点击还原 1:1 适配"
              onClick={() => (window as any).resetImageLightboxZoom?.()}
            >
              1.0×
            </button>
            <button
              type="button"
              id="imageLightboxOrigBtn"
              class="image-lightbox-btn"
              title="切换无损原图"
              onClick={() => (window as any).upgradeLightboxToOriginal?.()}
            >
              🔍 原图
            </button>
            <button
              type="button"
              class="image-lightbox-btn"
              title="保存或分享图片"
              aria-label="保存或分享图片"
              onClick={e => (window as any).downloadActiveLightboxImage?.(e.currentTarget)}
            >
              ⬇️
            </button>
          </div>
        </div>
        <div class="image-lightbox-stage-wrap">
          <button
            type="button"
            id="imageLightboxPrevBtn"
            class="image-lightbox-nav-btn prev"
            style="display:none;"
            aria-label="上一张"
            onClick={() => (window as any).stepImageLightbox?.(-1)}
          >
            ‹
          </button>
          <div id="imageLightboxStage" class="image-lightbox-stage"></div>
          <button
            type="button"
            id="imageLightboxNextBtn"
            class="image-lightbox-nav-btn next"
            style="display:none;"
            aria-label="下一张"
            onClick={() => (window as any).stepImageLightbox?.(1)}
          >
            ›
          </button>
        </div>
        <div id="imageLightboxHint" class="image-lightbox-hint">
          双指捏合放大 · 双击 2.5× · 下滑关闭 · 长按保存
        </div>
      </div>

      {/* 抽屉：添加 / 编辑共享成员配置 */}
      <div class="sheet-backdrop" id="memberEditorSheet" onClick={closeIfBackdrop('memberEditorSheet')}>
        <div class="sheet-panel" style="max-height:86dvh;overflow-y:auto;">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:12px;">
            <span id="memberEditorTitle">＋ 添加共享成员</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('memberEditorSheet')}
            >
              ✕
            </button>
          </div>
          <div id="memberEditorBody"></div>
        </div>
      </div>

      {/* 抽屉：共享成员扫码直登二维码与邀请链接 */}
      <div class="sheet-backdrop" id="memberInviteSheet" onClick={closeIfBackdrop('memberInviteSheet')}>
        <div class="sheet-panel" style="max-height:86dvh;overflow-y:auto;">
          <div class="sheet-handle"></div>
          <div class="sheet-title" style="margin-bottom:12px;">
            <span id="memberInviteTitle">📱 扫码邀请直登</span>
            <button
              type="button"
              style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;padding:4px 8px;"
              onClick={() => (window as any).closeSheet?.('memberInviteSheet')}
            >
              ✕
            </button>
          </div>
          <div id="memberInviteBody"></div>
        </div>
      </div>
    </Fragment>
  );
}

