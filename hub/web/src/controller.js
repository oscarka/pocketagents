import {
  esc,
  escJsStr,
  escUriJsStr,
  safeExternalHref,
  cleanPreviewText,
  formatTime,
  formatBytes,
  urlBase64ToUint8Array,
  isIosDevice,
  isStandaloneApp,
  isIosDeviceForHint,
  isStandaloneForHint,
  shouldShowInstallHint,
} from './utils/format';
import { createSettingsPanel } from './settings/settings-panel.js';
import { createGoalCopilotUi } from './copilot/goal-copilot-ui.js';
import {
  renderInlineMarkdown,
  renderMarkdownBlocks,
  renderMarkdown,
  formatAssistantText,
  formatPluginCatalogMeta,
} from './utils/markdown';
import {
  previewKind,
  imagePreviewSrc,
  buildBreadcrumbSegments,
  fileLoadingSpinnerHtml,
  isHtmlFileName,
} from './utils/filePreview';
import {
  composerUsesCoarsePointer,
  shouldSendOnEnter,
  getLeftEdgeSwipeZoneWidth,
  isWithinLeftSwipeBackZone,
  shouldDismissHorizontalSwipe,
  shouldDismissVerticalSwipe,
} from './utils/gestures';
import {
  hideVoiceHintBar,
  setVoiceBtnRecording,
  isVoiceRecording,
  isDictationActiveFor,
  flushVoiceInputBeforeSend,
  stopVoiceInput,
  toggleVoiceInput,
  initWechatVoiceMode,
  isWechatVoiceMode,
  setWechatVoiceMode,
  toggleWechatVoiceMode,
  syncWechatHoldBtnState,
  startHoldVoice,
  moveHoldVoice,
  endHoldVoice,
  cancelHoldVoice,
  consumeReturnToVoiceAfterSend,
  punctuateSpeechText,
} from './hooks/useVoiceInput';
import { renderQrCodeSvg } from './utils/qrcode';
import {
  getLangPref,
  setLangPreference as persistLangPref,
  applyLangToDom,
  translateZhStringToEn,
} from './utils/i18n';
import { createAuthClient } from './state/auth-client';
import {
  createSessionStore,
  formatHostTelemetry,
  getHostProjects,
  hasOptimisticSyncedToWire,
  matchesOptimisticUserText,
} from './state/session-store';
import { createSyncEngine } from './state/sync-engine';
import { createInlineMediaController } from './media/inline-media';
import { createVideoPlaybackController } from './media/video-playback';
import { createHtmlSandboxController } from './media/html-sandbox-controller';
import { createFileExportController } from './media/file-export-controller';
import {
  computeChangedFilesMeta,
  createFilePreviewController,
  setPreviewAudioRate,
  sleepMs,
  toWorkspaceRelPath,
} from './media/file-preview-controller';
import {
  SPEECH_RATES,
  TRIAGE_SPEECH_MSG_IDX,
  createChatSpeechController,
} from './chat/chat-speech-controller';
import {
  findHostAntigravityPlugin,
  createAntigravityToolsController,
} from './chat/antigravity-tools-ui';
import { createOutboxAndDraftsController } from './chat/outbox-and-drafts';
import { createChatActionsController } from './chat/chat-actions';
import { createChatReadingAndNavController } from './chat/chat-reading-and-nav';
import { createChatStageRenderer } from './chat/chat-stage-renderer';
import {
  getLastAssistantTextLen,
  isLikelyTruncatedReplyText,
} from './state/transcript-merge';
import { compressImageFile } from './utils/image-compress';
import { compareSemver } from './utils/semver';
import {
  prepareSpeechScript,
  pickBestBrowserVoice,
  splitIntoContinuousBrowserChunks,
  computeSpeechResumeOffset,
  snapToCleanSpeechOffset,
} from './utils/speech';
import {
  renderHarnessBadgeHtml,
  formatCompactProjectLabel,
  normalizeDeviceModelShort,
  buildShortHostNameMap,
  stripRedundantProjectPrefix,
  sortNormalizedSessions,
  renderCapabilityMatrixRowsHtml,
  isHostLiveOnline,
} from './utils/session-labels';
import {
  isTriageEligibleSession,
  createTriageDeckController,
} from './triage-deck.js';
import {
  buildSessionReadingSig,
  loadReadingBookmarks,
  saveReadingBookmarks,
  loadCompletedReadingSigs,
  saveCompletedReadingSigs,
  isSessionReadingCompleted,
  markSessionReadingCompleted,
  getReadingBookmark,
  getReadingBookmarkMode,
  captureReadingLeaveState,
  toggleManualReadingBookmark,
  clearAutoReadingBookmark,
  clearReadingBookmark,
  pickOtherPendingApprovals,
  createApprovalReturnContext,
  markApprovalReturnSettled,
  shouldShowApprovalReturnBanner,
} from './utils/readingBookmarks.js';
import {
  createDemoHubState,
  createDemoSandbox,
} from './demo-sandbox.js';

export function initHubController() {
  // ==================== 1. 认证与安全 Token 管理（自动清除 URL 尾巴防止截图泄露） ====================
  const urlParams = new URLSearchParams(location.search);
  const isDemoMode = urlParams.get('demo') === '1' || urlParams.get('demo') === 'true';
  let demoSandbox = null;
  const queryToken = isDemoMode ? '' : (urlParams.get('token') || '').trim();
  const queryPairCode = isDemoMode ? '' : (urlParams.get('pair') || '').trim();
  let pendingDeepLinkHostId = (urlParams.get('host') || '').trim();
  let pendingDeepLinkTaskId = (urlParams.get('task') || urlParams.get('session') || '').trim();
  const hasRecoveryParam = urlParams.has('_r');
  if (queryToken || queryPairCode || pendingDeepLinkHostId || pendingDeepLinkTaskId || hasRecoveryParam) {
    if (queryToken) localStorage.setItem('dsh_hub_token', queryToken);
    urlParams.delete('token');
    urlParams.delete('pair');
    urlParams.delete('host');
    urlParams.delete('task');
    urlParams.delete('session');
    urlParams.delete('_r');
    const cleanSearch = urlParams.toString();
    const cleanUrl = location.pathname + (cleanSearch ? '?' + cleanSearch : '') + location.hash;
    try { history.replaceState(null, '', cleanUrl); } catch { }
  }

  // ==================== 1. 鉴权、状态中心与实时同步引擎 (Wave 2 模块化装配) ====================
  let syncEngine = null;
  let filePreviewCtrl = null;
  let fileExportCtrl = null;
  let videoPlaybackCtrl = null;
  let inlineMediaCtrl = null;
  let htmlSandboxCtrl = null;
  let chatSpeechCtrl = null;
  let antigravityToolsCtrl = null;
  let outboxCtrl = null;
  let chatNavCtrl = null;
  let chatActionsCtrl = null;
  let chatStageRenderer = null;
  let goalCopilotUi = null;
  let currentHostId = 'ALL_HOSTS';
  let currentProject = 'ALL';
  let currentTab = 'chats';
  let searchQuery = '';
  let activeSessionId = '';
  let activeSessionHostId = '';

  const authClient = createAuthClient({
    isDemoMode,
    getDemoSandbox: () => demoSandbox,
    closeSSE: () => syncEngine?.closeSSE(),
    fetchState: opts => (syncEngine ? syncEngine.fetchState(opts) : Promise.resolve({ ok: false })),
    connectSSE: () => syncEngine?.connectSSE(),
    setConnectionBanner: (disconnected, msg) => syncEngine?.setConnectionBanner(disconnected, msg),
    showToast: msg => showToast(msg),
  });
  const {
    getToken,
    authHeaders,
    getOrCreateClientDeviceId,
    detectClientDeviceName,
    cancelPendingAuthWait,
    startPendingAuthPolling,
    verifyCandidateToken,
    apiFetch,
    apiFetchWithTimeout,
    submitAuthLogin,
    lockAndLogout,
  } = authClient;

  const sessionStore = createSessionStore({
    isDemoMode,
    apiFetch,
    saveCachedSnapshot: (st, opts) => syncEngine?.saveCachedHubStateSnapshot(st, opts),
    getCurrentHostId: () => currentHostId,
    getActiveSessionId: () => activeSessionId,
  });
  let hubState = sessionStore.getHubState();
  sessionStore.subscribe(next => {
    hubState = next;
  });
  const {
    pinnedMap,
    seenMap,
    seenSigMap,
    expandedTranscriptBySession,
    hydratedWireTranscriptBySession,
    hydratingWireSessionIds,
    hostHydratedSessionRevBySession,
    runningSortAnchorBySession,
    ensureOptimisticMsgsMap,
    persistOptimisticMsgsMap,
    syncSessionReadToServer,
    syncSessionPinToServer,
    maybeMigrateLegacyLocalPinsToServer,
    getNormalizedSessions,
    findSessionGlobal,
  } = sessionStore;

  syncEngine = createSyncEngine({
    isDemoMode,
    urlParams,
    getToken,
    isAuthLockConfirmed: () => authClient.isAuthLockConfirmed(),
    setAuthLockConfirmed: val => authClient.setAuthLockConfirmed(val),
    apiFetch,
    getHubState: () => sessionStore.getHubState(),
    setHubState: next => sessionStore.setHubState(next),
    getActiveSessionId: () => activeSessionId,
    preservePreviewUiState: next => preservePreviewUiState(next),
    renderAccessApprovalBanner: () => renderAccessApprovalBanner(),
    recoverInterruptedOutboxEntries: () => recoverInterruptedOutboxEntries(),
    renderAll: () => renderAll(),
    flushPendingDeepLink: () => flushPendingDeepLink(),
    ensureLocalPushSubscriptionSynced: () => ensureLocalPushSubscriptionSynced(),
    hasActiveUserInputInProgress: () => hasActiveUserInputInProgress(),
    clearHomeScreenAppBadge: () => clearHomeScreenAppBadge(),
    onSseConnectGoalCopilotProbe: () => {
      if (typeof goalCopilotUi !== 'undefined' && !goalCopilotUi.getPluginConfig().loaded) {
        void goalCopilotUi.refreshConfig({ probeHealth: true });
      }
    },
  });
  const {
    setConnectionBanner,
    saveCachedHubStateSnapshot,
    loadCachedHubStateSnapshot,
    reloadWithFreshAppShell,
    triggerAppShellUpgradeReload,
    applyHubState,
    fetchState,
    scheduleFallbackStateSync,
    scheduleSeqMismatchResync,
    connectSSE,
    closeSSE,
    manualReconnectNow,
    resumeForegroundSync,
  } = syncEngine;

  // ==================== 1b. 媒体预览、文件浏览器、HTML 沙箱与导出引擎 (Wave 3 模块化装配) ====================
  filePreviewCtrl = createFilePreviewController({
    isDemoMode,
    getHubState: () => sessionStore.getHubState(),
    getCurrentHostId: () => currentHostId,
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    getTriageCtrl: () => triageCtrl,
    findSessionGlobal,
    apiFetch,
    fetchState,
    dispatchHostCommand: (hId, payload) => dispatchHostCommand(hId, payload),
    resolvePreviewDownloadUrl: (...args) => fileExportCtrl.resolvePreviewDownloadUrl(...args),
    buildHeaderExportBtnHtml: (...args) => fileExportCtrl.buildHeaderExportBtnHtml(...args),
    hydrateInlineChatImages: (...args) => inlineMediaCtrl.hydrateInlineChatImages(...args),
    mountSmartVideoElement: (...args) => videoPlaybackCtrl.mountSmartVideoElement(...args),
    openSheet: id => openSheet(id),
    closeMobileFile: () => closeMobileFile(),
    switchTab: tab => switchTab(tab),
    setNewTaskDraftTarget: (hostId, cwd) => {
      newTaskHostId = hostId;
      newTaskCwd = cwd;
    },
    openNewTaskSheet: () => openNewTaskSheet(),
    onComposerInput: () => onComposerInput(),
    renderAttachmentStrip: target => renderAttachmentStrip(target),
    invalidateChatKey: () => chatStageRenderer?.invalidateChatKey?.(),
    renderActiveChatStage: () => renderActiveChatStage(),
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    artifactsExpandedSessionIds,
    filesExpandedSessionIds,
    filesCardReviewedSigBySession,
    pinnedDrawerPreviewByHost,
    pinnedMainPreviewByHost,
    getPinnedPreviewTarget,
    toggleSessionArtifactsCard,
    toggleFilesChangedCard,
    reviewFilesChangedCard,
    openChangedFilesDrawer,
    openInChatFileDrawer,
    openChatFileLink,
    ensureHtmlPreviewFullLoaded,
    onPreviewImageLoad,
    onPreviewImageError,
    retryFilePreview,
    toggleOriginalPreviewImage,
    reconcileFileLoading,
    renderInChatFileDrawerBody,
    backFromDrawerPreview,
    quoteFileIntoChat,
    requestDirList,
    clickRealFileEntry,
    renderFilePanes,
    cancelFilePreviewLoading,
    renderFilesTab,
    closeMainFilePreview,
    askAiAboutFile,
    switchDesktopStage,
    preservePreviewUiState,
  } = filePreviewCtrl;

  htmlSandboxCtrl = createHtmlSandboxController({
    getHubState: () => sessionStore.getHubState(),
    getLangPref: () => langPref,
    getActiveSessionId: () => activeSessionId,
    getFileProjectCwd: () => filePreviewCtrl.getFileProjectCwd(),
    findSessionGlobal,
    getPinnedPreviewTarget,
    ensureHtmlPreviewFullLoaded,
    trackOverlay: (k, fn) => trackOverlay(k, fn),
    dismissOverlay: (k, fn) => dismissOverlay(k, fn),
    showToast: msg => showToast(msg),
    renderAll: () => renderAll(),
    renderFilePanes,
  });
  const {
    toggleMdPreviewMode,
    toggleHtmlPreviewMode,
    openInlineHtmlPreview,
    openFullscreenHtmlFromPreview,
    closeFullscreenHtmlPreview,
    toggleFullscreenHtmlSource,
    reloadFullscreenHtmlPreview,
  } = htmlSandboxCtrl;

  fileExportCtrl = createFileExportController({
    isDemoMode,
    getHubState: () => sessionStore.getHubState(),
    getToken,
    getActiveSessionId: () => activeSessionId,
    getFileProjectCwd: () => filePreviewCtrl.getFileProjectCwd(),
    findSessionGlobal,
    getPinnedPreviewTarget,
    getActiveHtmlOverlay: () => htmlSandboxCtrl.getActiveHtmlOverlay(),
    openSheet: id => openSheet(id),
    closeSheet: id => closeSheet(id),
    copyText: (txt, opts) => copyText(txt, opts),
    showToast: msg => showToast(msg),
  });
  const {
    downloadPreviewMedia,
    downloadFullscreenHtmlPreview,
    openFileExportSheet,
    exportCurrentFileOriginal,
    exportCurrentMarkdownHtml,
    copyCurrentFileText,
    printCurrentMarkdownToPdf,
  } = fileExportCtrl;

  videoPlaybackCtrl = createVideoPlaybackController({
    getHubState: () => sessionStore.getHubState(),
    getToken,
    getLangPref: () => langPref,
    getPinnedPreviewTarget,
    downloadPreviewMedia,
    showToast: msg => showToast(msg),
    renderAll: () => renderAll(),
    renderFilePanes,
  });
  const {
    mountSmartVideoElement,
    maybeAccelerateVideoViaP2p,
    onSmartVideoLoadedMeta,
    onSmartVideoError,
    switchVideoTranscodeMode,
  } = videoPlaybackCtrl;

  inlineMediaCtrl = createInlineMediaController({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    findSessionGlobal,
    toWorkspaceRelPath,
    openChatFileLink,
    getOptimisticPreviewImages: optId => chatActionsCtrl?.getOptimisticPreviewImages(optId),
    pinDrawerOptimisticPreview: (hId, box) => filePreviewCtrl.pinDrawerOptimisticPreview(hId, box),
    openSheet: id => openSheet(id),
    renderInChatFileDrawerBody,
  });
  const {
    retryInlineMediaImage,
    hydrateInlineChatImages,
    openOptimisticImagePreview,
    openUserBubbleImage,
  } = inlineMediaCtrl;

  // ==================== 1c. 聊天舞台、发送队列/草稿、语音朗读与 Antigravity 工具引擎 (Wave 4 模块化装配) ====================
  chatSpeechCtrl = createChatSpeechController({
    getActiveSessionId: () => activeSessionId,
    getLastRenderedAssistantTexts: () => chatStageRenderer?.getLastRenderedAssistantTexts() || {},
    getTriageCtrl: () => triageCtrl,
    isVoiceRecording,
    stopVoiceInput,
    showToast: msg => showToast(msg),
  });
  const {
    activeSpeechState,
    renderAssistantFooterHtml,
    syncSpeechFooterDom,
    stopAssistantSpeech,
    startAssistantSpeech,
    toggleSpeakAssistantReply,
    switchAssistantSpeechMode,
    cycleAssistantSpeechRate,
  } = chatSpeechCtrl;

  outboxCtrl = createOutboxAndDraftsController({
    getActiveSessionId: () => activeSessionId,
    getDesktopStageMode: () => filePreviewCtrl.getDesktopStageMode(),
    hasLoadedInitialState: () => syncEngine.hasLoadedInitialState(),
    isSseConnected: () => syncEngine.isSseConnected(),
    getLastSseEventAt: () => syncEngine.getLastSseEventAt(),
    expandedTranscriptBySession,
    findSessionGlobal,
    ensureOptimisticMsgsMap,
    persistOptimisticMsgsMap,
    apiFetch,
    apiFetchWithTimeout,
    fetchState,
    connectSSE,
    closeSSE,
    stopVoiceInput,
    stopAssistantSpeech,
    isWechatVoiceMode,
    setWechatVoiceMode,
    sendPromptToActiveSession: () => chatActionsCtrl?.sendPromptToActiveSession(),
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    composerAttachments,
    saveInflightOutboxEntry,
    removeInflightOutboxEntry,
    dispatchHostCommand,
    composerDraftKey,
    readComposerDraft,
    readComposerDraftMeta,
    clearComposerDraft,
    writeComposerDraftValue,
    persistComposerDraft,
    hasCommandOrPromptDelivered,
    reconcileDeliveredComposerDraft,
    autoGrowComposer,
    onComposerInput,
    onComposerKeydown,
    switchComposerSession,
    persistChatAttachmentsDraft,
    getAttachmentList,
    clearChatAttachmentList,
    triggerImagePicker,
    renderAttachmentStrip,
    removeComposerAttachment,
    addFilesToComposer,
    onChatImageSelected,
    onComposerPaste,
    cancelQueuedCommand,
    recoverInterruptedOutboxEntries,
  } = outboxCtrl;

  chatNavCtrl = createChatReadingAndNavController({
    isDemoMode,
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    setActiveSession: (sid, hostId) => {
      activeSessionId = sid;
      activeSessionHostId = hostId;
    },
    getLangPref: () => langPref,
    getTriageCtrl: () => triageCtrl,
    seenMap,
    seenSigMap,
    expandedTranscriptBySession,
    artifactsExpandedSessionIds,
    filesExpandedSessionIds,
    findSessionGlobal,
    getNormalizedSessions,
    syncSessionReadToServer,
    clearHomeScreenAppBadge: () => clearHomeScreenAppBadge(),
    invalidateChatKey: () => chatStageRenderer?.invalidateChatKey(),
    renderActiveChatStage: found => chatStageRenderer?.renderActiveChatStage(found),
    hydrateColdSessionTranscript: (...args) => chatStageRenderer?.hydrateColdSessionTranscript(...args),
    renderProjectStrip: sessions => renderProjectStrip(sessions),
    renderSessionList: sessions => renderSessionList(sessions),
    trackOverlay: (k, fn) => trackOverlay(k, fn),
    dismissOverlay: (k, fn) => dismissOverlay(k, fn),
    closeSheet: id => closeSheet(id),
    maybeShowSwipeHint: () => maybeShowSwipeHint(),
    stopVoiceInput,
    stopAssistantSpeech,
    showToast: msg => showToast(msg),
  });
  const {
    readingBookmarks,
    pendingRestoreScrollBySession,
    persistReadingBookmarks,
    markSessionCompletedNow,
    isDesktopSplitLayout,
    isChatStageCurrentlyOpen,
    snapshotCurrentChatMetrics,
    captureLeavingSessionReadingState,
    renderChatReturnBanner,
    jumpToApprovalSession,
    returnToInterruptedReading,
    dismissApprovalReturnBanner,
    openChat,
    rawCloseChat,
    closeMobileChat,
    closeMobileFile,
    scrollToChatBottom,
    setScrollBottomVisible,
    setupChatScrollWatcher,
  } = chatNavCtrl;

  chatActionsCtrl = createChatActionsController({
    getActiveSessionId: () => activeSessionId,
    getComposerSessionId: () => outboxCtrl.getComposerSessionId(),
    getSelectedSessionModels: () => selectedSessionModels,
    findSessionGlobal,
    getAttachmentList,
    clearChatAttachmentList,
    clearComposerDraft,
    clearComposerDraftTimer: () => outboxCtrl.clearComposerDraftTimer(),
    writeComposerDraftValue,
    persistChatAttachmentsDraft,
    renderAttachmentStrip,
    autoGrowComposer,
    setLastSentComposerGuard: g => outboxCtrl.setLastSentComposerGuard(g),
    hasCommandOrPromptDelivered,
    saveInflightOutboxEntry,
    removeInflightOutboxEntry,
    dispatchHostCommand,
    apiFetch,
    fetchState,
    scheduleFallbackStateSync,
    ensureOptimisticMsgsMap,
    persistOptimisticMsgsMap,
    markSessionCompletedNow,
    getReadingBookmarks: () => readingBookmarks,
    persistReadingBookmarks,
    deletePendingRestoreScroll: sid => pendingRestoreScrollBySession.delete(sid),
    setChatPinnedToBottom: v => chatNavCtrl.setChatPinnedToBottom(v),
    invalidateChatKey: () => chatStageRenderer?.invalidateChatKey(),
    renderActiveChatStage: () => chatStageRenderer?.renderActiveChatStage(),
    renderAll: () => renderAll(),
    markApprovalReturnSettledAndRender: sid => chatNavCtrl.markApprovalReturnSettledAndRender(sid),
    isDictationActiveFor,
    flushVoiceInputBeforeSend,
    stopVoiceInput,
    consumeReturnToVoiceAfterSend,
    setWechatVoiceMode,
    showToast: msg => showToast(msg),
  });
  const {
    optimisticPreviewImagesByOptId,
    selectAgyApprovalOption,
    submitAgyApproval,
    sendPromptToActiveSession,
    sendQuickFollowup,
    stopActiveSession,
    sendApprovalDecision,
    getDshQuestionDraft,
    toggleDshQuestionOption,
    onDshQuestionCustomInput,
    submitDshQuestionAnswers,
  } = chatActionsCtrl;

  antigravityToolsCtrl = createAntigravityToolsController({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    getLastRenderedUserMessages: () => chatStageRenderer?.getLastRenderedUserMessages() || {},
    getNormalizedSessions,
    findSessionGlobal,
    hydratedWireTranscriptBySession,
    expandedTranscriptBySession,
    hostHydratedSessionRevBySession,
    apiFetch,
    dispatchHostCommand,
    fetchState,
    openSheet: id => openSheet(id),
    closeSheet: id => closeSheet(id),
    openChat,
    writeComposerDraftValue,
    autoGrowComposer,
    invalidateChatKey: () => chatStageRenderer?.invalidateChatKey(),
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    hydrateAntigravityPluginCards,
    renderAntigravityPluginSheetBody,
    openAntigravityPluginSheet,
    toggleRemoteAntigravityPlugin,
    waitForHostCommandResult,
    renderAntigravityRevertSheetBody,
    cancelAntigravityRevertSheet,
    openAntigravityRevertSheet,
    confirmAntigravityRevert,
    openConversationDeepLink,
  } = antigravityToolsCtrl;

  chatStageRenderer = createChatStageRenderer({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    hasLoadedFullState: () => syncEngine.hasLoadedFullState(),
    getGoalCopilotUi: () => goalCopilotUi,
    getTriageCtrl: () => triageCtrl,
    getInstallingAgyCliMap: () => installingAgyCliMap,
    getUpgradingHostMap: () => upgradingHostMap,
    getDismissedAgyCliBannerHosts: () => dismissedAgyCliBannerHosts,
    expandedTranscriptBySession,
    hydratedWireTranscriptBySession,
    hydratingWireSessionIds,
    hostHydratedSessionRevBySession,
    artifactsExpandedSessionIds,
    filesExpandedSessionIds,
    filesCardReviewedSigBySession,
    optimisticPreviewImagesByOptId,
    pendingRestoreScrollBySession,
    getChatPinnedToBottom: () => chatNavCtrl.getChatPinnedToBottom(),
    setChatPinnedToBottom: v => chatNavCtrl.setChatPinnedToBottom(v),
    setProgrammaticChatScrollUntil: v => chatNavCtrl.setProgrammaticChatScrollUntil(v),
    setLastChatScrollTop: v => chatNavCtrl.setLastChatScrollTop(v),
    getChatTouchDownAt: () => chatNavCtrl.getChatTouchDownAt(),
    setPendingChatRenderAfterTouch: v => chatNavCtrl.setPendingChatRenderAfterTouch(v),
    pinChatToBottomImmediate: box => chatNavCtrl.pinChatToBottomImmediate(box),
    restoreChatScrollImmediate: (box, top) => chatNavCtrl.restoreChatScrollImmediate(box, top),
    scheduleChatPaintAndScrollSync: sid => chatNavCtrl.scheduleChatPaintAndScrollSync(sid),
    setScrollBottomVisible,
    renderChatReturnBanner,
    reconcileDeliveredComposerDraft,
    switchComposerSession,
    updateChatModelPill: (s, h) => updateChatModelPill(s, h),
    renderAttachmentStrip,
    isWechatVoiceMode,
    syncWechatHoldBtnState,
    renderAssistantFooterHtml,
    getDshQuestionDraft,
    resetSelectedAgyOptionIndex: () => chatActionsCtrl.resetSelectedAgyOptionIndex(),
    hydrateInlineChatImages,
    hydrateAntigravityPluginCards,
    findSessionGlobal,
    apiFetch,
    dispatchHostCommand,
    copyText: (txt, opts) => copyText(txt, opts),
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    copyAssistantReply,
    copyLatestAssistantReply,
    hydrateColdSessionTranscript,
    loadEarlierTranscript,
    renderActiveChatStage,
  } = chatStageRenderer;

  // ==================== 2. 全局 UI 状态与持久化偏好 ====================

  // 浮层历史栈：打开二级页面/抽屉时压入一条 history，返回键与手势都能逐层退出
  const overlayStack = [];
  let suppressPopstateCount = 0;

  // DOM 增量比对 Key（防止轮询/SSE重绘打断手势、清空输入框或合上展开的 <details>）
  let lastRenderedStripKey = '';
  let lastRenderedListKey = '';
  let lastRenderedSettingsKey = '';
  let lastRenderedFilesKey = '';
  let cachedPushStatusText = '';
  let cachedPushStatusColor = '';
  let cachedPushDeviceListText = '';
  let lastAutoPushSyncAt = 0;
  const upgradingHostMap = {};
  const installingAgyCliMap = {};
  const dismissedAgyCliBannerHosts = new Set();
  const selectedSessionModels = (() => {
    try {
      const raw = localStorage.getItem('dsh_selected_session_models_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch { }
    return {};
  })();
  let newTaskModel = '';

  function persistSelectedSessionModels() {
    try {
      localStorage.setItem('dsh_selected_session_models_v1', JSON.stringify(selectedSessionModels));
    } catch { }
  }

  const FALLBACK_MODEL_CATALOG = {
    'antigravity-ide': {
      defaultModel: 'MODEL_PLACEHOLDER_M532',
      defaultLabel: 'Gemini 4 Neon (High)',
      models: [
        { value: 'MODEL_PLACEHOLDER_M532', alias: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
        { value: 'MODEL_PLACEHOLDER_M535', alias: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
        { value: 'MODEL_PLACEHOLDER_M533', alias: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M534', alias: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
        { value: 'MODEL_PLACEHOLDER_M427', alias: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' },
        { value: 'MODEL_PLACEHOLDER_M437', alias: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M438', alias: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)' },
        { value: 'MODEL_PLACEHOLDER_M417', alias: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
        { value: 'MODEL_PLACEHOLDER_M418', alias: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M419', alias: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
        { value: 'MODEL_PLACEHOLDER_M525', alias: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
        { value: 'MODEL_PLACEHOLDER_M528', alias: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
        { value: 'MODEL_PLACEHOLDER_M526', alias: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M527', alias: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
        { value: 'MODEL_PLACEHOLDER_M537', alias: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
        { value: 'MODEL_PLACEHOLDER_M667', alias: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
        { value: 'MODEL_PLACEHOLDER_M681', alias: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
        { value: 'MODEL_PLACEHOLDER_M318', alias: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
        { value: 'MODEL_PLACEHOLDER_M319', alias: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M320', alias: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
        { value: 'MODEL_PLACEHOLDER_M402', alias: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
        { value: 'MODEL_PLACEHOLDER_M401', alias: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M400', alias: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
        { value: 'MODEL_PLACEHOLDER_M405', alias: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
        { value: 'MODEL_PLACEHOLDER_M404', alias: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
        { value: 'MODEL_PLACEHOLDER_M403', alias: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
        { value: 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM', alias: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
      ],
    },
    dsh: {
      defaultLabel: 'DeepSeek 默认模型',
      models: [
        { value: 'deepseek-account::deepseek-flash::high', label: 'DeepSeek Flash (High 深度思考)' },
        { value: 'deepseek-account::deepseek-flash::medium', label: 'DeepSeek Flash (Medium 均衡)' },
        { value: 'deepseek-account::deepseek-flash::low', label: 'DeepSeek Flash (Low 极速)' },
        { value: 'deepseek-account::deepseek-reasoner', label: 'DeepSeek R1 (Reasoner)' },
        { value: 'deepseek-account::deepseek-chat', label: 'DeepSeek V3 (Chat)' },
      ],
    },
    claude: {
      defaultLabel: 'Claude Sonnet (默认)',
      models: [
        { value: 'sonnet', label: 'Claude Sonnet (均衡推荐)' },
        { value: 'opus', label: 'Claude Opus (深度推理)' },
        { value: 'haiku', label: 'Claude Haiku (极速轻量)' },
      ],
    },
    codex: {
      defaultLabel: 'GPT-5.5 (默认)',
      models: [
        { value: 'gpt-5.5', label: 'GPT-5.5' },
        { value: 'gpt-5.4', label: 'GPT-5.4' },
        { value: 'gpt-5.4-mini', label: 'GPT-5.4-Mini' },
        { value: 'gpt-5.3-codex', label: 'GPT-5.3-Codex' },
        { value: 'o3', label: 'o3 (深度推理)' },
        { value: 'o4-mini', label: 'o4-mini (快速)' },
      ],
    },
    workbuddy: {
      defaultLabel: 'DeepSeek V3.1 (WorkBuddy 默认)',
      models: [
        { value: 'deepseek-v3.1', label: 'DeepSeek V3.1 (WorkBuddy)' },
        { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
        { value: 'gpt-5.4', label: 'GPT-5.4' },
        { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
        { value: 'hunyuan-turbos', label: 'Hunyuan TurboS' },
      ],
    },
  };

  function isLegacyStaticAgyFallback(remoteCat, host) {
    const models = remoteCat?.models;
    if (!Array.isArray(models) || models.length !== 13) return false;
    if (
      models[0]?.value !== 'MODEL_PLACEHOLDER_M417' ||
      models[6]?.value !== 'MODEL_PLACEHOLDER_M402' ||
      models[12]?.value !== 'MODEL_OPENAI_GPT_OSS_120B_MEDIUM'
    ) {
      return false;
    }
    const agyTasks = (host?.bridgeState?.tasks || []).filter(t => t.harness === 'antigravity-ide');
    // Only upgrade when the host had no live LanguageServer RPC (i.e. it fell back to the old 13-model hardcoded list)
    return !agyTasks.some(t => Boolean(t.hasLiveSummary));
  }

  function getHarnessModelCatalog(host, harness = 'dsh') {
    const hKey = harness || 'dsh';
    const remoteCat = host?.bridgeState?.modelCatalog?.[hKey];
    const fallback = FALLBACK_MODEL_CATALOG[hKey] || FALLBACK_MODEL_CATALOG.dsh;
    if (remoteCat && Array.isArray(remoteCat.models) && remoteCat.models.length > 0) {
      if (hKey === 'antigravity-ide' && isLegacyStaticAgyFallback(remoteCat, host)) {
        return fallback;
      }
      return {
        defaultModel: remoteCat.defaultModel || '',
        defaultLabel: remoteCat.defaultLabel || fallback.defaultLabel,
        models: remoteCat.models,
      };
    }
    return fallback;
  }

  function resolveModelShortLabel(catalog, modelVal, sessionModel = '') {
    const raw = String(modelVal || sessionModel || '').trim();
    if (raw) {
      const lower = raw.toLowerCase();
      const hit =
        (catalog?.models || []).find(
          m =>
            m.value === raw ||
            m.label === raw ||
            (m.alias && m.alias.toLowerCase() === lower) ||
            m.value.endsWith(`::${raw}`)
        ) ||
        (FALLBACK_MODEL_CATALOG['antigravity-ide']?.models || []).find(
          m => m.value === raw || m.label === raw || (m.alias && m.alias.toLowerCase() === lower)
        );
      if (hit) return hit.label;
      const cleanParts = raw.split('::');
      if (cleanParts.length >= 2) {
        return cleanParts[1] + (cleanParts[2] ? ` (${cleanParts[2]})` : '');
      }
      if (!raw.startsWith('MODEL_PLACEHOLDER_')) return raw;
    }
    return catalog?.defaultLabel || '默认模型';
  }

  function updateChatModelPill(session, host) {
    const btn = document.getElementById('chatModelBtn');
    const labelEl = document.getElementById('chatModelBtnLabel');
    if (!btn || !labelEl || !session) return;
    const isObserveOnly = session.controlMode === 'observe-only' && session.harness !== 'dsh';
    btn.style.display = isObserveOnly ? 'none' : '';
    if (isObserveOnly) return;
    const catalog = getHarnessModelCatalog(host, session.harness);
    const overrideVal = selectedSessionModels[session.id] || '';
    const displayLabel = resolveModelShortLabel(catalog, overrideVal, session.model);
    labelEl.textContent = `🤖 ${displayLabel}`;
    btn.classList.toggle('active-override', Boolean(overrideVal));
  }

  function cleanModelHumanLabel(rawLabel) {
    let s = String(rawLabel || '').trim();
    if (!s) return '默认模型';
    // Strip noisy internal build/date IDs in parens, e.g. (claude-sonnet-4-20250514)
    s = s.replace(/\([^)]*-[0-9]{4,}[^)]*\)/g, '').trim();
    s = s.replace(/\(\s*\)/g, '').trim();

    // Extract concise tier qualifier if present, e.g. (High), (Low), (High 深度思考) -> (High)
    let tierSuffix = '';
    const parenMatch = s.match(/\(([^)]+)\)\s*$/);
    if (parenMatch) {
      const inner = parenMatch[1].trim();
      const tierHit = inner.match(/^(High|Medium|Low|Thinking|Fast|Mini|Pro)\b/i);
      if (tierHit) {
        const rawTier = tierHit[1];
        tierSuffix = ` (${rawTier.charAt(0).toUpperCase()}${rawTier.slice(1).toLowerCase()})`;
      }
      s = s.slice(0, parenMatch.index).trim();
    }

    if (/^deepseek\s*默认模型$/i.test(s)) return 'DeepSeek';
    const combined = `${s}${tierSuffix}`.trim();
    return combined.length > 26 ? `${combined.slice(0, 24)}…` : combined;
  }

  function updateNewTaskModelPill() {
    const labelEl = document.getElementById('newTaskModelBtnLabel');
    if (!labelEl) return;
    const host = (hubState.hosts || []).find(h => h.hostId === newTaskHostId);
    const catalog = getHarnessModelCatalog(host, newTaskHarness);
    const displayLabel = resolveModelShortLabel(catalog, newTaskModel, '');
    const cleanLabel = cleanModelHumanLabel(displayLabel);
    labelEl.textContent = newTaskModel ? `🤖 ${cleanLabel}` : `🤖 默认 · ${cleanLabel}`;
  }

  function openModelPickerSheet(target = 'chat') {
    let host = null;
    let harness = 'dsh';
    let currentSelected = '';
    let sessionDefault = '';
    if (target === 'newTask') {
      host = (hubState.hosts || []).find(h => h.hostId === newTaskHostId) || (hubState.hosts || [])[0];
      harness = newTaskHarness || 'antigravity-ide';
      currentSelected = newTaskModel || '';
    } else {
      const found = findSessionGlobal(activeSessionId);
      if (!found) return;
      host = found.host;
      harness = found.session.harness || 'dsh';
      currentSelected = selectedSessionModels[found.session.id] || '';
      sessionDefault = found.session.model || '';
    }
    const catalog = getHarnessModelCatalog(host, harness);
    const inheritedLabel = resolveModelShortLabel(catalog, '', sessionDefault);
    const titleEl = document.getElementById('modelPickerTitle');
    if (titleEl) {
      const hName = harness === 'antigravity-ide'
        ? '⚡ Antigravity IDE'
        : harness === 'claude'
          ? '✴️ Claude Code'
          : harness === 'codex'
            ? '🧠 OpenAI Codex'
            : harness === 'workbuddy'
              ? '🐼 WorkBuddy'
              : '🟣 DeepSeek Harness';
      titleEl.textContent = `🤖 选择模型 · ${hName}`;
    }
    const bodyEl = document.getElementById('modelPickerBody');
    if (!bodyEl) return;
    const allOptions = [
      {
        value: '',
        label: `✨ 跟随电脑端当前默认 (${inheritedLabel})`,
        sub: '不强制覆盖，沿用该会话在电脑端已选的模型配置',
      },
      ...(catalog.models || []).map(m => ({
        value: m.value,
        label: m.label,
        sub: m.value.includes('::') ? m.value.replace(/::/g, ' · ') : m.value,
      })),
    ];
    bodyEl.innerHTML = allOptions
      .map(opt => {
        const isSel = opt.value === currentSelected;
        return `
            <div class="host-option ${isSel ? 'selected' : ''}" onclick="selectModelFromPicker('${escJsStr(target)}', '${escJsStr(opt.value)}')">
              <div style="min-width:0;flex:1;">
                <div style="font-size:14px;font-weight:700;color:var(--text);">${esc(opt.label)}</div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(opt.sub)}</div>
              </div>
              <span style="font-size:13px;font-weight:700;color:${isSel ? 'var(--primary)' : 'var(--muted)'};margin-left:8px;flex-shrink:0;">
                ${isSel ? '当前已选 ✓' : '选择 ›'}
              </span>
            </div>
          `;
      })
      .join('');
    openSheet('modelPickerSheet');
  }

  function selectModelFromPicker(target, modelValue) {
    const val = String(modelValue || '').trim();
    if (target === 'newTask') {
      newTaskModel = val;
      updateNewTaskModelPill();
    } else if (activeSessionId) {
      if (val) selectedSessionModels[activeSessionId] = val;
      else delete selectedSessionModels[activeSessionId];
      persistSelectedSessionModels();
      const found = findSessionGlobal(activeSessionId);
      if (found) updateChatModelPill(found.session, found.host);
    }
    closeSheet('modelPickerSheet');
    showToast(val ? '🤖 已切换模型，下条指令将立即生效' : '✨ 已恢复跟随电脑端默认模型');
  }

  function clearHomeScreenAppBadge() {
    try {
      if (typeof window !== 'undefined' && window.__dshNativePush && typeof window.__dshNativePush.clearBadge === 'function') {
        Promise.resolve(window.__dshNativePush.clearBadge()).catch(() => { });
      }
      if (navigator && typeof navigator.clearAppBadge === 'function') {
        navigator.clearAppBadge().catch(() => { });
      }
      if (navigator && typeof navigator.setAppBadge === 'function') {
        navigator.setAppBadge(0).catch(() => { });
      }
      if (navigator && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistration === 'function') {
        navigator.serviceWorker
          .getRegistration()
          .then(reg => (reg && typeof reg.getNotifications === 'function' ? reg.getNotifications() : []))
          .then(list => {
            for (const n of list || []) {
              try { n.close(); } catch { }
            }
          })
          .catch(() => { });
      }
    } catch { }
  }

  // 外观主题偏好 (#14)：system | light | dark
  let themePref = localStorage.getItem('dsh_theme_pref') || 'system';
  function applyTheme(pref = themePref) {
    themePref = pref || 'system';
    const root = document.documentElement;
    if (themePref === 'dark') {
      root.setAttribute('data-theme', 'dark');
    } else if (themePref === 'light') {
      root.setAttribute('data-theme', 'light');
    } else {
      root.removeAttribute('data-theme');
    }
    const isDarkEffective =
      themePref === 'dark' ||
      (themePref === 'system' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDarkEffective ? '#0f172a' : '#ffffff');
    }
  }
  function setThemePreference(nextPref) {
    try { localStorage.setItem('dsh_theme_pref', nextPref); } catch { }
    applyTheme(nextPref);
    lastRenderedSettingsKey = '';
    renderAll();
  }
  applyTheme(themePref);

  // Instant OTA safe-area fallback for v1.0.0 native iOS shell builds whose SwiftUI wrapper
  // ignored safe areas before v1.0.1 (`safeAreaManaged: true`), preventing Dynamic Island overlap.
  if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    window.__dshNativeShell?.platform === 'ios-native' &&
    !window.__dshNativeShell?.safeAreaManaged
  ) {
    const root = document.documentElement;
    root.classList.add('ios-native-shell-v1');
    const maxDim = Math.max(window.screen?.height || 0, window.screen?.width || 0);
    const topInset = maxDim >= 852 ? 59 : maxDim >= 812 ? 47 : 20;
    const bottomInset = maxDim >= 812 ? 28 : 0;
    root.style.setProperty('--safe-top', `max(env(safe-area-inset-top, 0px), ${topInset}px)`);
    root.style.setProperty('--safe-bottom', `max(env(safe-area-inset-bottom, 0px), ${bottomInset}px)`);
  }

  // 界面语言偏好 (zh | en)：支持 ?lang=en|zh、localStorage 与浏览器自动识别
  let langPref = getLangPref();
  function updateDemoBannerCopy() {
    if (!isDemoMode) return;
    const bannerEl = document.getElementById('demoModeBanner');
    const textEl = document.getElementById('demoModeBannerText');
    if (bannerEl) bannerEl.style.display = 'flex';
    if (textEl) {
      textEl.textContent =
        langPref === 'zh'
          ? '✨ 交互演示 · 可滑卡批阅 / 审批 / 发指令'
          : '✨ Interactive Demo · Swipe cards or tap Approve';
    }
  }
  function setLangPreference(nextLang) {
    langPref = persistLangPref(nextLang);
    if (isDemoMode) {
      sessionStore.setHubState(createDemoHubState(langPref), { reconcilePins: false });
      updateDemoBannerCopy();
    }
    chatStageRenderer.invalidateChatKey();
    chatStageRenderer.invalidateComposerKey();
    lastRenderedStripKey = '';
    lastRenderedListKey = '';
    lastRenderedSettingsKey = '';
    lastRenderedFilesKey = '';
    triageCtrl?.onLangChanged?.();
    renderAll();
    applyLangToDom(document.body, langPref);
    try {
      window.dispatchEvent(new CustomEvent('dsh:lang-change', { detail: langPref }));
    } catch { }
  }
  function toggleLangPreference() {
    setLangPreference(langPref === 'en' ? 'zh' : 'en');
  }
  setTimeout(() => applyLangToDom(document.body, langPref), 0);

  let triageCtrl = null;
  let addHostPanelExpanded = false;
  let expandedHostCardIds = {};
  let liveBannerDismissed = false;

  // ---- 阅读进度续读、待读标记与审批一键返回状态 (已抽离至 chat/chat-reading-and-nav.js) ----

  function dismissLiveBanner() {
    liveBannerDismissed = true;
    renderSessionList();
  }

  // 恢复桌面端视图模式偏好（默认 PhoneFrameMode，与原型图 100% 一致）
  const savedPreviewMode = localStorage.getItem('dsh_preview_mode') || 'phone';
  if (savedPreviewMode === 'desktop') {
    document.body.classList.remove('PhoneFrameMode');
    document.body.classList.add('DesktopSplitMode');
    document.getElementById('btnPhoneMode')?.classList.remove('active');
    document.getElementById('btnDesktopMode')?.classList.add('active');
  }

  function setPreviewMode(mode) {
    const isPhone = mode === 'phone';
    localStorage.setItem('dsh_preview_mode', mode);
    document.body.classList.toggle('PhoneFrameMode', isPhone);
    document.body.classList.toggle('DesktopSplitMode', !isPhone);
    document.getElementById('btnPhoneMode')?.classList.toggle('active', isPhone);
    document.getElementById('btnDesktopMode')?.classList.toggle('active', !isPhone);
    if (isPhone && filePreviewCtrl.getDesktopStageMode() === 'code') {
      switchDesktopStage('chat');
    }
    if (!isPhone && !activeSessionId) {
      const first = getNormalizedSessions()[0];
      if (first) {
        activeSessionId = first.id;
        activeSessionHostId = first.hostId;
      }
    }
    renderAll();
  }

  // 文件浏览状态已抽离至 media/file-preview-controller.js
  let actionTargetSession = null;
  let actionTargetHostId = '';
  let confirmSheetDelete = false;

  // 新建任务状态
  let newTaskHostId = '';
  let newTaskCwd = '';
  let newTaskHarness = 'dsh';

  // 迁移向导状态
  let migSource = '';
  let migTarget = '';
  let migSwitchFeishu = true;
  let migWipeSource = false;

  function showToast(msg) {
    const el = document.getElementById('toastPill');
    if (!el) return;
    el.textContent = langPref === 'en' ? translateZhStringToEn(String(msg || '')) : msg;
    const vvOffsetTop = Number(window.visualViewport?.offsetTop || 0);
    if (vvOffsetTop > 4) {
      el.style.top = `${Math.round(vvOffsetTop + 14)}px`;
    } else {
      el.style.top = '';
    }
    el.classList.add('show');
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  // ==================== 3. 数据聚合与扁平化 (已抽离至 state/session-store.js) ====================

  // ==================== 4. 界面主渲染流程 ====================
  function renderAll() {
    const hosts = hubState.hosts || [];
    if (!currentHostId || (currentHostId !== 'ALL_HOSTS' && !hosts.some(h => h.hostId === currentHostId))) {
      currentHostId = hubState.activeHostId && hosts.some(h => h.hostId === hubState.activeHostId)
        ? hubState.activeHostId
        : (hosts[0]?.hostId || 'ALL_HOSTS');
    }

    const totalSessions = hosts.reduce((acc, h) => acc + ((h.bridgeState?.tasks || []).length), 0);
    const currentHostObj = hosts.find(h => h.hostId === currentHostId);

    const dotEl = document.getElementById('topHostDot');
    const isInitialSyncPending = Boolean(getToken()) && !authClient.isAuthLockConfirmed() && !syncEngine.hasLoadedInitialState() && hosts.length === 0;
    if (isInitialSyncPending) {
      dotEl.className = 'status-dot';
      document.getElementById('topHostName').textContent = '正在同步设备…';
    } else if (hosts.length === 0) {
      dotEl.className = 'status-dot offline';
      document.getElementById('topHostName').textContent = '未接入电脑 (0)';
    } else if (currentHostId === 'ALL_HOSTS') {
      const anyOnline = hosts.some(h => isHostLiveOnline(h));
      dotEl.className = 'status-dot' + (anyOnline ? '' : ' offline');
      document.getElementById('topHostName').textContent = hosts.length <= 1 && hosts[0]
        ? `${hosts[0].hostName} (${totalSessions})`
        : `全部电脑 (${totalSessions})`;
    } else if (currentHostObj) {
      dotEl.className = 'status-dot' + (isHostLiveOnline(currentHostObj) ? '' : ' offline');
      document.getElementById('topHostName').textContent = `${currentHostObj.hostName} (${(currentHostObj.bridgeState?.tasks || []).length})`;
    }

    const turboBtn = document.getElementById('turboBadgeBtn');
    if (turboBtn) {
      const refHost = currentHostObj || hosts.find(h => isHostLiveOnline(h)) || hosts[0];
      const refOnline = Boolean(refHost && isHostLiveOnline(refHost));
      const turbo = refHost?.bridgeState?.turbo;
      if (refHost && !refOnline) {
        turboBtn.textContent = '⚪ 电脑离线';
        turboBtn.style.background = '#f1f5f9';
        turboBtn.style.color = '#64748b';
        turboBtn.style.borderColor = '#cbd5e1';
      } else if (turbo?.enabled && turbo?.accessibilityGranted !== false) {
        turboBtn.textContent = turbo.engine === 'rust-native' ? '🦀 极速实时' : '⚡ 极速实时';
        turboBtn.style.background = '#ecfdf5';
        turboBtn.style.color = '#059669';
        turboBtn.style.borderColor = '#a7f3d0';
      } else if (turbo?.enabled && turbo?.accessibilityGranted === false) {
        turboBtn.textContent = '⚠️ 需开权限';
        turboBtn.style.background = '#fffbeb';
        turboBtn.style.color = '#d97706';
        turboBtn.style.borderColor = '#fde68a';
      } else {
        turboBtn.textContent = '🚀 点此提速';
        turboBtn.style.background = '#eff6ff';
        turboBtn.style.color = '#2563eb';
        turboBtn.style.borderColor = '#bfdbfe';
      }
    }

    const searchBox = document.getElementById('searchAndFilterBox');
    const mainVp = document.getElementById('mainViewport');
    const aiMount = document.getElementById('aiTabMount');
    document.body.classList.toggle('tab-settings-active', currentTab === 'settings');
    document.body.classList.toggle('tab-ai-active', currentTab === 'ai');
    if (mainVp) mainVp.style.display = currentTab === 'ai' ? 'none' : '';
    if (aiMount) aiMount.style.display = currentTab === 'ai' ? 'flex' : 'none';
    const normalizedSessions = getNormalizedSessions();
    if (currentTab === 'chats') {
      searchBox.style.display = hosts.length === 0 ? 'none' : 'block';
      renderProjectStrip(normalizedSessions);
      renderSessionList(normalizedSessions);
    } else if (currentTab === 'ai') {
      searchBox.style.display = 'none';
    } else if (currentTab === 'files') {
      searchBox.style.display = 'none';
      renderFilesTab(document.getElementById('mainViewport'));
    } else {
      searchBox.style.display = 'none';
      renderSettingsTab();
    }
    // 桌面双栏的「代码」页是独立容器，也要跟着刷新
    if (filePreviewCtrl.getDesktopStageMode() === 'code') renderFilePanes();

    // 如果有打开的会话，增量更新聊天窗口（不打断输入与已展开的思考过程）
    if (activeSessionId) {
      renderActiveChatStage();
    } else if (window.innerWidth >= 769 && document.body.classList.contains('DesktopSplitMode')) {
      const first = normalizedSessions[0];
      if (first) {
        activeSessionId = first.id;
        activeSessionHostId = first.hostId;
        renderActiveChatStage();
      }
    }

    // 如果聊天内文件速览抽屉处于打开状态，自动刷新其内容
    if (document.getElementById('inChatFileSheet').classList.contains('open')) {
      renderInChatFileDrawerBody();
    }
    if (document.getElementById('hostSheet')?.classList.contains('open')) {
      renderHostSheetList();
    }
    if (document.getElementById('pluginDetailSheet')?.classList.contains('open')) {
      renderAntigravityPluginSheetBody();
    }
    triageCtrl?.onStateUpdated();
    applyLangToDom(document.body, langPref);
  }

  function renderProjectStrip(sessionsArg) {
    const sessions = Array.isArray(sessionsArg) ? sessionsArg : getNormalizedSessions();
    const triageCount = sessions.filter(isTriageEligibleSession).length;
    const activeCount = sessions.filter(s => s.hostOnline !== false && (s.status === 'running' || s.status === 'approval')).length;
    const unreadCount = sessions.filter(s => s.hasUnreadConclusion || s.isUnreadInterrupted).length;
    const readingCount = sessions.filter(s => Boolean(getReadingBookmarkMode(readingBookmarks, s.id))).length;
    const agyCount = sessions.filter(s => s.harness === 'antigravity-ide').length;
    const codexCount = sessions.filter(s => s.harness === 'codex').length;
    const workbuddyCount = sessions.filter(s => s.harness === 'workbuddy').length;
    const doubaoCount = sessions.filter(s => s.harness === 'doubao').length;
    const claudeCount = sessions.filter(s => s.harness === 'claude').length;
    const dshCount = sessions.filter(s => s.harness === 'dsh').length;

    const counts = {};
    for (const s of sessions) {
      counts[s.project] = (counts[s.project] || 0) + 1;
    }
    const projects = Object.keys(counts);
    const strip = document.getElementById('projectStrip');
    const nowDate = new Date();
    const todayKey = `${nowDate.getFullYear()}-${nowDate.getMonth() + 1}-${nowDate.getDate()}`;
    const stripKey = `${todayKey}:${currentProject}:${sessions.length}:${triageCount}:${activeCount}:${unreadCount}:${readingCount}:${agyCount}:${codexCount}:${workbuddyCount}:${doubaoCount}:${claudeCount}:${dshCount}:${projects.map(p => `${p}:${counts[p]}`).join(',')}`;
    if (stripKey === lastRenderedStripKey && strip.children.length > 0) return;
    lastRenderedStripKey = stripKey;
    const prevScrollLeft = strip.scrollLeft;

    const smartPills = [
      `<button class="filter-pill smart-pill ${currentProject === 'SMART_ACTIVE' ? 'active' : ''}" onclick="selectProject('SMART_ACTIVE')">🟢 运行中 <span class="count">${activeCount}</span></button>`,
      `<button class="filter-pill smart-pill ${currentProject === 'SMART_UNREAD' ? 'active' : ''}" onclick="selectProject('SMART_UNREAD')">🔵 已出结论 <span class="count">${unreadCount}</span></button>`
    ];
    if (readingCount > 0 || currentProject === 'SMART_READING') {
      smartPills.push(`<button class="filter-pill smart-pill reading-smart-pill ${currentProject === 'SMART_READING' ? 'active' : ''}" onclick="selectProject('SMART_READING')">📖 待读 <span class="count">${readingCount}</span></button>`);
    }
    if (agyCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_AGY_IDE' ? 'active' : ''}" onclick="selectProject('HARNESS_AGY_IDE')">${renderHarnessBadgeHtml('antigravity-ide', 'pill')} IDE <span class="count">${agyCount}</span></button>`);
    }
    if (codexCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_CODEX' ? 'active' : ''}" onclick="selectProject('HARNESS_CODEX')">${renderHarnessBadgeHtml('codex', 'pill')} Codex <span class="count">${codexCount}</span></button>`);
    }
    if (workbuddyCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_WORKBUDDY' ? 'active' : ''}" onclick="selectProject('HARNESS_WORKBUDDY')">${renderHarnessBadgeHtml('workbuddy', 'pill')} WorkBuddy <span class="count">${workbuddyCount}</span></button>`);
    }
    if (doubaoCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_DOUBAO' ? 'active' : ''}" onclick="selectProject('HARNESS_DOUBAO')">${renderHarnessBadgeHtml('doubao', 'pill')} 豆包 <span class="count">${doubaoCount}</span></button>`);
    }
    if (claudeCount > 0) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_CLAUDE' ? 'active' : ''}" onclick="selectProject('HARNESS_CLAUDE')">${renderHarnessBadgeHtml('claude', 'pill')} Claude <span class="count">${claudeCount}</span></button>`);
    }
    if (dshCount > 0 && (agyCount > 0 || codexCount > 0 || workbuddyCount > 0 || doubaoCount > 0 || claudeCount > 0)) {
      smartPills.push(`<button class="filter-pill smart-pill ${currentProject === 'HARNESS_DSH' ? 'active' : ''}" onclick="selectProject('HARNESS_DSH')">${renderHarnessBadgeHtml('dsh', 'pill')} DSH <span class="count">${dshCount}</span></button>`);
    }

    const triageGridBtnHtml = `<button type="button" class="triage-grid-entry-btn" id="triageGridEntryBtn" title="滑卡批阅模式" aria-label="滑卡批阅模式" onclick="openTriageDeckMode()"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1.5" y="1.5" width="5.2" height="5.2" rx="1.4"/><rect x="9.3" y="1.5" width="5.2" height="5.2" rx="1.4"/><rect x="1.5" y="9.3" width="5.2" height="5.2" rx="1.4"/><rect x="9.3" y="9.3" width="5.2" height="5.2" rx="1.4"/></svg>${triageCount > 0 ? '<span class="triage-grid-dot"></span>' : ''}</button>`;

    strip.innerHTML = [
      triageGridBtnHtml,
      `<button class="filter-pill ${currentProject === 'ALL' ? 'active' : ''}" onclick="selectProject('ALL')">全部 <span class="count">${sessions.length}</span></button>`,
      ...smartPills,
      ...projects.map(p => `<button class="filter-pill ${currentProject === p ? 'active' : ''}" title="${esc(p)}" onclick="selectProject('${escJsStr(p)}')">${esc(formatCompactProjectLabel(p, nowDate))} <span class="count">${counts[p]}</span></button>`)
    ].join('');
    strip.scrollLeft = prevScrollLeft;
  }

  function renderSessionList(sessionsArg) {
    const viewport = document.getElementById('mainViewport');
    const allSessions = Array.isArray(sessionsArg) ? sessionsArg : getNormalizedSessions();
    const nowDate = new Date();
    const todayKey = `${nowDate.getFullYear()}-${nowDate.getMonth() + 1}-${nowDate.getDate()}`;

    // 仅当在线电脑存在真实待确认授权时显示顶部黄色授权横幅，无授权时顶部保持干净
    let pendingAppInfo = null;
    const localSettling = window.__dshSettlingApprovals || {};
    for (const h of hubState.hosts || []) {
      if (!isHostLiveOnline(h)) continue;
      if (currentHostId && currentHostId !== 'ALL_HOSTS' && h.hostId !== currentHostId) continue;
      const appRaw = (h.bridgeState?.approvals || [])[0];
      if (appRaw) {
        const isLocalSettling = appRaw.code && localSettling[appRaw.code] && Date.now() - localSettling[appRaw.code].at < 45000 && !appRaw.lastError;
        const app = isLocalSettling
          ? { ...appRaw, settling: true, settlingDecision: localSettling[appRaw.code].decision }
          : appRaw;
        pendingAppInfo = { app, host: h };
        break;
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = allSessions.filter(s => {
      if (currentProject === 'SMART_ACTIVE' && (s.hostOnline === false || (s.status !== 'running' && s.status !== 'approval'))) return false;
      if (currentProject === 'SMART_UNREAD' && !s.hasUnreadConclusion && !s.isUnreadInterrupted) return false;
      if (currentProject === 'SMART_READING' && !getReadingBookmarkMode(readingBookmarks, s.id)) return false;
      if (currentProject === 'HARNESS_DSH' && s.harness !== 'dsh') return false;
      if (currentProject === 'HARNESS_AGY_IDE' && s.harness !== 'antigravity-ide') return false;
      if (currentProject === 'HARNESS_CODEX' && s.harness !== 'codex') return false;
      if (currentProject === 'HARNESS_WORKBUDDY' && s.harness !== 'workbuddy') return false;
      if (currentProject === 'HARNESS_DOUBAO' && s.harness !== 'doubao') return false;
      if (currentProject === 'HARNESS_CLAUDE' && s.harness !== 'claude') return false;
      if (!['ALL', 'SMART_ACTIVE', 'SMART_UNREAD', 'SMART_READING', 'HARNESS_DSH', 'HARNESS_AGY_IDE', 'HARNESS_CODEX', 'HARNESS_WORKBUDDY', 'HARNESS_DOUBAO', 'HARNESS_CLAUDE'].includes(currentProject) && s.project !== currentProject) return false;
      if (!q) return true;
      const compactProj = formatCompactProjectLabel(s.project, nowDate).toLowerCase();
      return s.title.toLowerCase().includes(q) || s.project.toLowerCase().includes(q) || compactProj.includes(q) || s.lastPreview.toLowerCase().includes(q);
    });

    const showHostTag = currentHostId === 'ALL_HOSTS' && (hubState.hosts || []).length > 1;
    const shortHostMap = showHostTag ? buildShortHostNameMap(hubState.hosts || []) : {};
    const isPendingQuestion = Boolean(
      pendingAppInfo &&
      (pendingAppInfo.app.kind === 'question' || Array.isArray(pendingAppInfo.app.questions))
    );
    let step6Dismissed = false;
    try {
      step6Dismissed = localStorage.getItem('dsh_step6_qr_dismissed') === '1';
    } catch { }
    const showStep6Banner = !isDemoMode && (hubState.hosts || []).length > 0 && !step6Dismissed;
    const bannerKey = pendingAppInfo
      ? `${pendingAppInfo.host.hostId}:${pendingAppInfo.app.code}:${pendingAppInfo.app.kind || ''}:${pendingAppInfo.app.promptTitle || ''}:${pendingAppInfo.app.settling ? 1 : 0}:${pendingAppInfo.app.lastError || ''}`
      : '';
    const hostsSig = (hubState.hosts || []).map(h => `${h.hostId}:${h.hostName || ''}:${isHostLiveOnline(h) ? 1 : 0}:${formatTime(h.lastSeen)}`).join(',');
    const rowsSig = filtered
      .map(s => {
        const bm = getReadingBookmark(readingBookmarks, s.id);
        return `${s.id}:${s.harness}:${s.hostOnline !== false ? 1 : 0}:${s.status}:${s.approvalObj?.kind || ''}:${s.approvalObj?.settling ? 1 : 0}:${s.approvalObj?.lastError || ''}:${s.queuedCount || 0}:${s.hasUnreadConclusion ? 1 : 0}:${s.isUnreadInterrupted ? 1 : 0}:${s.isStalledMidTurn ? 1 : 0}:${s.pinned ? 1 : 0}:${bm ? `${bm.mode}:${bm.percent}` : ''}:${s.id === activeSessionId ? 1 : 0}:${s.title}:${s.project}:${s.lastRole}:${s.lastPreview}:${s.timeLabel}`;
      })
      .join('|');
    const isInitialSyncPending = Boolean(getToken()) && !authClient.isAuthLockConfirmed() && !syncEngine.hasLoadedInitialState() && (hubState.hosts || []).length === 0;
    const enrollSig = `${hubState.enrollment?.code || ''}:${hubState.enrollment?.joinedCount || 0}:${isInitialSyncPending ? 'sync' : 'ready'}`;
    const listKey = `${todayKey}:${hostsSig}:${allSessions.length}:${currentProject}:${q}:${showHostTag ? 1 : 0}:${showStep6Banner ? 1 : 0}:${enrollSig}:${bannerKey}#${rowsSig}`;
    if (listKey === lastRenderedListKey && viewport.querySelector('.session-list')) return;
    lastRenderedListKey = listKey;
    const prevScrollTop = viewport.scrollTop;

    const allHostsList = hubState.hosts || [];
    const selectedSingleHost = currentHostId && currentHostId !== 'ALL_HOSTS'
      ? allHostsList.find(h => h.hostId === currentHostId)
      : (allHostsList.length === 1 ? allHostsList[0] : null);
    const allHostsOffline = allHostsList.length > 0 && allHostsList.every(h => !isHostLiveOnline(h));
    let hostOfflineBannerHtml = '';
    if (selectedSingleHost && !isHostLiveOnline(selectedSingleHost)) {
      hostOfflineBannerHtml = `
        <div class="host-offline-list-banner">
          <span>⚪ <strong>${esc(selectedSingleHost.hostName)}</strong> 已离线${selectedSingleHost.lastSeen ? `（${esc(formatTime(selectedSingleHost.lastSeen))}）` : ''} · 可查看历史对话，发消息将排队 10 分钟等待上线</span>
        </div>
      `;
    } else if (allHostsOffline && allHostsList.length > 1) {
      hostOfflineBannerHtml = `
        <div class="host-offline-list-banner">
          <span>⚪ 当前 ${allHostsList.length} 台电脑均已离线 · 可查看历史对话，发消息将在上线后自动排队执行</span>
        </div>
      `;
    }

    const step6BannerHtml = showStep6Banner ? `
        <div class="step6-onboarding-banner" style="margin:10px 12px 4px;padding:10px 12px;border-radius:12px;background:var(--primary-soft);border:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="min-width:0;flex:1;font-size:12.5px;color:var(--text);line-height:1.45;">
            🎉 <strong>电脑已接入！第 ⑥ 步</strong>：点右侧生成二维码，用<strong>手机相机扫一扫</strong>即可免输密码直接遥控
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button class="pill-action-btn primary" style="padding:5px 10px;font-size:12px;" onclick="openPairingCodeSheet()">📱 手机扫码登录</button>
            <button class="pill-action-btn" style="padding:4px 8px;font-size:12px;color:var(--muted);" title="关闭提示" onclick="dismissStep6QrBanner()">✕</button>
          </div>
        </div>
      ` : '';

    const liveBannerHtml = pendingAppInfo ? `
        <div class="live-activity-bar">
          <div class="live-activity-left" onclick="openChat('${escJsStr(pendingAppInfo.app.agentId)}')">
            <div class="live-activity-title">${isPendingQuestion ? '💬' : '⏳'} [${esc(pendingAppInfo.host.hostName)}] ${esc(pendingAppInfo.app.project ? `${formatCompactProjectLabel(pendingAppInfo.app.project, nowDate)} / ` : '')}${esc(pendingAppInfo.app.settling ? (isPendingQuestion ? '正在同步你的选择到电脑端...' : '正在同步审批到电脑端...') : (pendingAppInfo.app.title || (isPendingQuestion ? '等待你做出选择' : '等待你批准工具执行')))}</div>
            <div class="live-activity-desc" ${pendingAppInfo.app.lastError ? 'style="color:#ef4444;font-weight:600;"' : ''}>${esc(pendingAppInfo.app.lastError ? `⚠️ ${pendingAppInfo.app.lastError}` : (pendingAppInfo.app.promptTitle || pendingAppInfo.app.reason || ''))}</div>
          </div>
          <div class="live-activity-actions">
            ${pendingAppInfo.app.settling ? `
              <button class="mini-approve-btn" disabled style="opacity:0.65;cursor:not-allowed;">⏳ 处理中...</button>
            ` : isPendingQuestion ? `
              <button class="mini-approve-btn" onclick="openChat('${escJsStr(pendingAppInfo.app.agentId)}')">去选择 ›</button>
              <button class="mini-approve-btn ghost" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', false, 4, '${escJsStr(pendingAppInfo.app.agentId || '')}')">跳过</button>
            ` : `
              <button class="mini-approve-btn" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', true, 1, '${escJsStr(pendingAppInfo.app.agentId || '')}')">✓ 允许</button>
              <button class="mini-approve-btn ghost" onclick="sendApprovalDecision('${escJsStr(pendingAppInfo.host.hostId)}', '${escJsStr(pendingAppInfo.app.code)}', false, 4, '${escJsStr(pendingAppInfo.app.agentId || '')}')">拒绝</button>
            `}
          </div>
        </div>
      ` : '';

    const pinnedCount = filtered.reduce((acc, item) => acc + (item.pinned ? 1 : 0), 0);
    const rowsHtml = filtered.map((s, idx) => {
      let groupHeaderHtml = '';
      if (pinnedCount > 0) {
        if (idx === 0 && s.pinned) {
          groupHeaderHtml = `
            <div class="session-group-header pinned-group-header">
              <span>📌 置顶对话</span>
              <span class="session-group-count">${pinnedCount}</span>
            </div>
          `;
        } else if (!s.pinned && idx > 0 && filtered[idx - 1]?.pinned) {
          groupHeaderHtml = `
            <div class="session-group-header">
              <span>全部对话</span>
            </div>
          `;
        }
      }
      const isRowOffline = s.hostOnline === false;
      const readingBm = getReadingBookmark(readingBookmarks, s.id);
      let rowStateClass = isRowOffline ? 'row-host-offline' : '';
      let statusHtml = `<span class="session-time">${esc(s.timeLabel)}</span>`;
      let statusHasPrimaryBadge = false;
      if (isRowOffline) {
        if (s.queuedCount > 0) {
          statusHtml = `<span class="badge-approval" style="background:var(--amber-soft);color:#b45309;">⏳ ${s.queuedCount} 条排队</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.status === 'running') {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 上次运行中</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.status === 'approval') {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 待上线审批</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.hasUnreadConclusion) {
          statusHtml = `<span class="badge-conclusion" style="opacity:0.75;">🔵 已出结论</span>`;
          statusHasPrimaryBadge = true;
        } else if (s.isUnreadInterrupted) {
          statusHtml = `<span class="badge-offline">⚪ 离线 · 中断</span>`;
          statusHasPrimaryBadge = true;
        }
      } else if (s.status === 'approval') {
        rowStateClass = 'row-state-approval';
        statusHasPrimaryBadge = true;
        const isRowQuestion = Boolean(
          s.approvalObj && (s.approvalObj.kind === 'question' || Array.isArray(s.approvalObj.questions))
        );
        statusHtml = s.approvalObj?.settling
          ? `<span class="badge-approval">⏳ 同步电脑中...</span>`
          : s.approvalObj?.lastError
            ? `<span class="badge-interrupted">⚠️ ${isRowQuestion ? '选择待重试' : '审批待重试'}</span>`
            : `<span class="badge-approval">⏳ ${isRowQuestion ? '待你选择' : '待你授权'}</span>`;
      } else if (s.queuedCount > 0) {
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-approval" style="background:var(--amber-soft);color:#b45309;">⏳ ${s.queuedCount} 条排队</span>`;
      } else if (s.status === 'running') {
        rowStateClass = 'row-state-running';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-running">● 运行中</span>`;
      } else if (s.hasUnreadConclusion) {
        rowStateClass = 'row-state-conclusion';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-conclusion">🔵 已出结论</span>`;
      } else if (s.isUnreadInterrupted) {
        rowStateClass = 'row-state-interrupted';
        statusHasPrimaryBadge = true;
        statusHtml = `<span class="badge-interrupted">⚠️ 中断待继续</span>`;
      }
      if (readingBm && !statusHasPrimaryBadge) {
        rowStateClass = rowStateClass || (readingBm.mode === 'manual' ? 'row-state-reading-manual' : 'row-state-reading-auto');
        statusHtml = readingBm.mode === 'manual'
          ? `<span class="badge-reading manual">📌 待读</span>`
          : `<span class="badge-reading auto">📖 待续读${readingBm.percent > 0 && readingBm.percent < 98 ? ` ${readingBm.percent}%` : ''}</span>`;
      }

      const pinHtml = s.pinned ? `<span class="pin-tag" title="已置顶">📌 置顶</span>` : '';
      const readingInlineTagHtml = (readingBm && statusHasPrimaryBadge)
        ? `<span class="reading-mini-tag ${readingBm.mode}" title="${readingBm.mode === 'manual' ? '已标为待读' : `上次读到 ${readingBm.percent}%`}">${readingBm.mode === 'manual' ? '📌 待读' : '📖 待续读'}</span>`
        : '';
      const shortHostLabel = shortHostMap[s.hostId] || s.hostName;
      const hostBadgeHtml = showHostTag
        ? `<span class="host-mini-tag${isRowOffline ? ' offline' : ''}" title="${esc(s.hostName)}${isRowOffline ? ' (已离线)' : ''}">${isRowOffline ? '⚪ ' : ''}${esc(shortHostLabel)}</span>`
        : '';
      const harnessBadgeHtml = renderHarnessBadgeHtml(s.harness, 'row', s.harnessLabel);
      const compactProject = formatCompactProjectLabel(s.project, nowDate);
      const rolePrefix = s.status === 'running'
        ? ''
        : s.isStalledMidTurn
          ? '🔧 停在步骤: '
          : s.lastIsToolStepOnly
            ? '🔧 '
            : (s.lastRole === 'user' ? '🧑 我: ' : '🤖 ');
      const displayTitle = stripRedundantProjectPrefix(s.title, s.project);

      return `${groupHeaderHtml}
          <div class="session-row ${rowStateClass} ${s.pinned ? 'pinned-row' : ''} ${s.id === activeSessionId ? 'selected-desktop' : ''}" onclick="openChat('${escJsStr(s.id)}')">
            <div class="session-main">
              <div class="session-top-line">
                <div class="session-title-wrap">
                  ${pinHtml}
                  ${readingInlineTagHtml}
                  <div class="session-title">${esc(displayTitle)}</div>
                </div>
                <div class="session-right-meta">${statusHtml}</div>
              </div>
              <div class="session-sub-line">
                ${harnessBadgeHtml}
                ${hostBadgeHtml}
                <span class="project-mini-tag" title="${esc(s.project)}">📁 ${esc(compactProject)}</span>
                <span class="session-preview-text">${rolePrefix}${esc(s.lastPreview)}</span>
              </div>
            </div>
            <button class="row-more-btn" title="更多操作" onclick="event.stopPropagation(); openSessionActions('${escJsStr(s.id)}')">⋯</button>
          </div>
        `;
    }).join('');

    let emptyStateHtml = '';
    if (!rowsHtml) {
      const hostsCount = (hubState.hosts || []).length;
      if (isInitialSyncPending) {
        emptyStateHtml = `
            <div style="padding:48px 20px;text-align:center;">
              <div style="font-size:28px;margin-bottom:10px;">⚡</div>
              <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">正在同步在线电脑与会话列表…</div>
              <div style="font-size:12.5px;color:var(--muted);">已通过安全校验，正在拉取实时任务快照</div>
            </div>
          `;
      } else if (hostsCount === 0) {
        emptyStateHtml = renderAddHostPanelHtml({ isEmptyState: true });
      } else if (allSessions.length === 0) {
        emptyStateHtml = `
            <div style="padding:40px 20px;text-align:center;">
              <div style="font-size:30px;margin-bottom:8px;">✨</div>
              <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">电脑已接入，还没有对话记录</div>
              <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;">你可以直接在远程电脑上启动第一个任务，或点击「手机扫码登录」在手机上打开</div>
              <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
                <button class="pill-action-btn primary" onclick="openNewTaskSheet()">＋ 新建远程对话</button>
                <button class="pill-action-btn" onclick="openPairingCodeSheet()">📱 手机扫码登录</button>
              </div>
            </div>
          `;
      } else {
        emptyStateHtml = `
            <div style="padding:44px 20px;text-align:center;">
              <div style="font-size:14px;color:var(--muted);margin-bottom:12px;">🔍 暂无匹配的对话记录</div>
              <button class="pill-action-btn" onclick="resetSessionFilters()">↺ 清除筛选条件</button>
            </div>
          `;
      }
    }

    viewport.innerHTML = `
        ${liveBannerHtml}
        ${hostOfflineBannerHtml}
        ${step6BannerHtml}
        <div class="session-list">
          ${rowsHtml || emptyStateHtml}
        </div>
      `;
    viewport.scrollTop = prevScrollTop;
  }

  function dismissStep6QrBanner() {
    try {
      localStorage.setItem('dsh_step6_qr_dismissed', '1');
    } catch { }
    lastRenderedListKey = '';
    renderSessionList();
  }

  function resetSessionFilters() {
    currentProject = 'ALL';
    clearSearch();
    renderProjectStrip();
    renderSessionList();
  }

  // ==================== 5-7. 聊天舞台、发送草稿/Outbox、语音朗读与 Antigravity 工具引擎 (已抽离至 chat/*.js) ====================

  // ==================== 8. 媒体预览、HTML 沙箱与导出引擎 (已抽离至 media/*.js) ====================

  // ==================== 9. 新建任务半屏面板 ====================
  function openNewTaskSheet() {
    const hosts = hubState.hosts || [];
    if (!newTaskHostId || !hosts.some(h => h.hostId === newTaskHostId)) {
      newTaskHostId = currentHostId !== 'ALL_HOSTS' ? currentHostId : (hosts[0]?.hostId || '');
    }
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    if (!newTaskCwd && projects[0]) newTaskCwd = projects[0].cwd;
    renderNewTaskForm();
    renderAttachmentStrip('newTask');
    openSheet('newTaskSheet');
    try {
      if (window.__dshVoiceByokStt?.isStreaming?.()) {
        window.__dshVoiceByokStt.prewarm?.();
      }
    } catch {}
    if (!window.matchMedia?.('(max-width: 768px)')?.matches) {
      setTimeout(() => document.getElementById('newTaskInput')?.focus(), 100);
    }
  }

  function renderNewTaskForm() {
    const hosts = hubState.hosts || [];
    const hostChips = document.getElementById('newTaskHostChips');
    if (hosts.length === 0) {
      if (hostChips) {
        hostChips.innerHTML = `
            <div style="font-size:12px;color:#b45309;background:var(--amber-soft);padding:4px 8px;border-radius:6px;width:100%;">
              ⚠️ 暂无在线电脑
            </div>
          `;
      }
    } else if (hostChips) {
      const shortHostMap = buildShortHostNameMap(hosts);
      hostChips.innerHTML = hosts.map(h => {
        const shortName = shortHostMap[h.hostId] || h.hostName;
        const isSel = h.hostId === newTaskHostId;
        return `
            <button type="button" class="context-chip ${isSel ? 'selected' : ''}" title="${esc(h.hostName)}" onclick="selectNewTaskHost('${escJsStr(h.hostId)}')">
              🟢 ${esc(shortName)}
            </button>
          `;
      }).join('');
    }

    const harnessChips = document.getElementById('newTaskHarnessChips');
    if (harnessChips) {
      const harnessOpts = [
        { id: 'antigravity-ide', label: 'IDE' },
        { id: 'codex', label: 'Codex' },
        { id: 'workbuddy', label: 'WorkBuddy' },
        { id: 'claude', label: 'Claude' },
        { id: 'dsh', label: 'DSH' },
      ];
      harnessChips.innerHTML = harnessOpts.map(opt => `
          <button type="button" class="context-chip ${opt.id === newTaskHarness ? 'selected' : ''}" onclick="selectNewTaskHarness('${opt.id}')">
            ${renderHarnessBadgeHtml(opt.id, 'chip')} ${esc(opt.label)}
          </button>
        `).join('');
    }

    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    if (!newTaskCwd && projects[0]) {
      newTaskCwd = projects[0].cwd;
      newTaskCustomIsNew = false;
    }

    const moreBtn = document.getElementById('newTaskProjMoreBtn');
    if (moreBtn) {
      moreBtn.textContent = `全部 (${projects.length}) ▾`;
    }

    const projChips = document.getElementById('newTaskProjectChips');
    if (projChips) {
      const isKnownProj = projects.some(p => p.cwd === newTaskCwd);
      const customChipHtml =
        newTaskCwd && !isKnownProj
          ? (() => {
            const folderLabel = newTaskCwd.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || newTaskCwd;
            const prefix = newTaskCustomIsNew ? `✨ 新建：${folderLabel}` : `📂 ${folderLabel}`;
            return `<button type="button" class="new-task-proj-pill selected" title="${esc(newTaskCwd)}" onclick="selectNewTaskProject('${escJsStr(newTaskCwd)}', ${newTaskCustomIsNew ? 'true' : 'false'})">${esc(prefix)}</button>`;
          })()
          : '';
      projChips.innerHTML =
        customChipHtml +
        projects
          .map(
            p => `
          <button type="button" class="new-task-proj-pill ${p.cwd === newTaskCwd ? 'selected' : ''}" title="${esc(p.name)} (${esc(p.cwd)})" onclick="selectNewTaskProject('${escJsStr(p.cwd)}', false)">
            📁 ${esc(formatCompactProjectLabel(p.name))}
          </button>
        `
          )
          .join('');
      const selBtn = projChips.querySelector('.new-task-proj-pill.selected');
      if (selBtn) {
        setTimeout(() => selBtn.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }), 50);
      }
    }
    const pathBar = document.getElementById('newTaskSelectedPathBar');
    if (pathBar) {
      pathBar.textContent = newTaskCwd
        ? newTaskCustomIsNew
          ? `📍 将创建新工作区：${newTaskCwd}`
          : `📍 当前工作区：${newTaskCwd}`
        : '';
    }
    updateNewTaskModelPill();
    if (langPref === 'en') {
      applyLangToDom(document.getElementById('newTaskSheet'), langPref);
    }
  }

  let newTaskProjectSearchQuery = '';
  let newTaskPickerMode = 'recent'; // 'recent' | 'browse' | 'create'
  let newTaskBrowseDir = '';
  let newTaskBrowseLoading = false;
  let newTaskBrowseError = '';
  let newTaskBrowseEntries = [];
  let newTaskBrowseReqSeq = 0;
  let newTaskCreateParentDir = '';
  let newTaskCreateFolderName = '';
  let newTaskCustomIsNew = false;

  function inferHostHomeDir(host, projects = []) {
    const candidates = [
      ...(projects || []).map(p => p.cwd).filter(Boolean),
      ...(host?.bridgeState?.workspaces || []).map(w => w?.cwd).filter(Boolean),
    ];
    for (const c of candidates) {
      const unixHome = /^(\/(?:Users|home)\/[^/]+)/.exec(c);
      if (unixHome) return unixHome[1];
      const winHome = /^([A-Za-z]:\\Users\\[^\\]+)/i.exec(c);
      if (winHome) return winHome[1];
    }
    if (candidates[0]) {
      const clean = candidates[0].replace(/[/\\]+$/, '');
      const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
      if (idx > 0) return clean.slice(0, idx);
      return clean;
    }
    return '~';
  }

  function computeParentDirPath(dirPath = '') {
    const clean = String(dirPath || '').replace(/[/\\]+$/, '');
    if (!clean || clean === '/' || clean === '~' || /^[A-Za-z]:$/i.test(clean)) return '';
    const sepChar = clean.includes('\\') ? '\\' : '/';
    const idx = clean.lastIndexOf(sepChar);
    if (idx < 0) return '';
    if (idx === 0) return '/';
    const parent = clean.slice(0, idx);
    if (/^[A-Za-z]:$/i.test(parent)) return parent + '\\';
    return parent;
  }

  function joinRemotePath(baseDir = '', childName = '', homeFallback = '~') {
    const rawChild = String(childName || '').trim();
    if (!rawChild) return String(baseDir || '').trim();
    if (rawChild.startsWith('/') || /^[A-Za-z]:[/\\]/.test(rawChild)) {
      return rawChild.replace(/[/\\]+$/, '') || '/';
    }
    if (rawChild === '~' || rawChild.startsWith('~/') || rawChild.startsWith('~\\')) {
      if (homeFallback && homeFallback !== '~') {
        const sepChar = homeFallback.includes('\\') ? '\\' : '/';
        const rest = rawChild.slice(2).replace(/^[/\\]+/, '');
        return rest ? `${homeFallback.replace(/[/\\]+$/, '')}${sepChar}${rest}` : homeFallback;
      }
      return rawChild;
    }
    const base = String(baseDir || homeFallback || '~').replace(/[/\\]+$/, '');
    const sepChar = base.includes('\\') ? '\\' : '/';
    return base === '/' ? `/${rawChild}` : `${base}${sepChar}${rawChild}`;
  }

  async function browseNewTaskDir(targetDir) {
    const hosts = hubState.hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    if (!host) return;
    const projects = getHostProjects(host);
    const dirToLoad = String(targetDir || '').trim() || newTaskBrowseDir || inferHostHomeDir(host, projects);
    newTaskBrowseDir = dirToLoad;
    newTaskBrowseLoading = true;
    newTaskBrowseError = '';
    const seq = ++newTaskBrowseReqSeq;
    renderNewTaskProjectPickerList();
    try {
      const qp = new URLSearchParams({ cwd: dirToLoad, path: '' });
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(host.hostId)}/fs/list?${qp.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (seq !== newTaskBrowseReqSeq) return;
      if (!res.ok || data?.ok === false) {
        newTaskBrowseError = data?.error || `读取目录失败 (HTTP ${res.status})`;
        newTaskBrowseEntries = [];
      } else {
        if (data.rootCwd) newTaskBrowseDir = data.rootCwd;
        newTaskCreateParentDir = newTaskBrowseDir;
        newTaskBrowseEntries = Array.isArray(data.entries) ? data.entries.filter(e => e && e.isDirectory) : [];
      }
    } catch (err) {
      if (seq !== newTaskBrowseReqSeq) return;
      newTaskBrowseError = err?.message || '读取目录失败';
      newTaskBrowseEntries = [];
    } finally {
      if (seq === newTaskBrowseReqSeq) {
        newTaskBrowseLoading = false;
        renderNewTaskProjectPickerList();
      }
    }
  }

  function switchNewTaskPickerMode(mode = 'recent') {
    newTaskPickerMode = mode === 'browse' || mode === 'create' ? mode : 'recent';
    const hosts = hubState.hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    const homeGuess = inferHostHomeDir(host, projects);
    if (!newTaskBrowseDir) newTaskBrowseDir = homeGuess;
    if (!newTaskCreateParentDir) newTaskCreateParentDir = newTaskBrowseDir || homeGuess;

    document.getElementById('newTaskTabRecent')?.classList.toggle('active', newTaskPickerMode === 'recent');
    document.getElementById('newTaskTabBrowse')?.classList.toggle('active', newTaskPickerMode === 'browse');
    document.getElementById('newTaskTabCreate')?.classList.toggle('active', newTaskPickerMode === 'create');
    const searchWrap = document.getElementById('newTaskPickerSearchWrap');
    if (searchWrap) searchWrap.style.display = newTaskPickerMode === 'recent' ? 'block' : 'none';

    if (newTaskPickerMode === 'browse') {
      void browseNewTaskDir(newTaskBrowseDir);
      return;
    }
    renderNewTaskProjectPickerList();
    if (newTaskPickerMode === 'create') {
      setTimeout(() => document.getElementById('newTaskNewWsNameInput')?.focus(), 100);
    }
  }

  function openNewTaskProjectPickerSheet(initialMode = 'recent') {
    newTaskProjectSearchQuery = '';
    const input = document.getElementById('newTaskProjectSearchInput');
    if (input) input.value = '';
    openSheet('newTaskProjectPickerSheet');
    switchNewTaskPickerMode(initialMode);
    if (initialMode === 'recent' && input && !window.matchMedia?.('(max-width: 768px)')?.matches) {
      setTimeout(() => input.focus(), 150);
    }
  }

  function filterNewTaskProjects(query) {
    newTaskProjectSearchQuery = String(query || '').trim().toLowerCase();
    renderNewTaskProjectPickerList();
  }

  function selectBrowsedNewTaskDir(dirPath) {
    const clean = String(dirPath || newTaskBrowseDir || '').trim();
    if (!clean) return;
    newTaskCwd = clean;
    newTaskCustomIsNew = false;
    renderNewTaskForm();
    closeSheet('newTaskProjectPickerSheet');
  }

  function openCreateUnderCurrentBrowseDir() {
    if (newTaskBrowseDir) newTaskCreateParentDir = newTaskBrowseDir;
    switchNewTaskPickerMode('create');
  }

  function onNewWorkspaceInput(val) {
    newTaskCreateFolderName = String(val || '');
    const hosts = hubState.hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const homeGuess = inferHostHomeDir(host, getHostProjects(host));
    const targetPath = joinRemotePath(newTaskCreateParentDir || homeGuess, newTaskCreateFolderName, homeGuess);
    const previewEl = document.getElementById('newTaskCreateResolvedPreview');
    if (previewEl) {
      previewEl.textContent = newTaskCreateFolderName.trim()
        ? (langPref === 'en' ? `📍 Will create workspace: ${targetPath}` : `📍 将创建新工作区：${targetPath}`)
        : (langPref === 'en' ? `📍 Parent: ${newTaskCreateParentDir || homeGuess}` : `📍 父目录：${newTaskCreateParentDir || homeGuess}`);
    }
  }

  function confirmCreateNewWorkspace() {
    const raw = String(newTaskCreateFolderName || document.getElementById('newTaskNewWsNameInput')?.value || '').trim();
    if (!raw) {
      showToast(langPref === 'en' ? '⚠️ Please enter a new folder name or path' : '⚠️ 请输入新工作区文件夹名称或路径');
      document.getElementById('newTaskNewWsNameInput')?.focus();
      return;
    }
    const hosts = hubState.hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const homeGuess = inferHostHomeDir(host, getHostProjects(host));
    const resolved = joinRemotePath(newTaskCreateParentDir || homeGuess, raw, homeGuess);
    newTaskCwd = resolved;
    newTaskCustomIsNew = true;
    newTaskCreateFolderName = '';
    renderNewTaskForm();
    closeSheet('newTaskProjectPickerSheet');
  }

  function renderNewTaskProjectPickerList() {
    const body = document.getElementById('newTaskProjectPickerBody');
    if (!body) return;
    const hosts = hubState.hosts || [];
    const host = hosts.find(h => h.hostId === newTaskHostId);
    const projects = getHostProjects(host);
    const homeGuess = inferHostHomeDir(host, projects);

    if (newTaskPickerMode === 'browse') {
      const curDir = newTaskBrowseDir || homeGuess;
      const parentDir = computeParentDirPath(curDir);
      body.innerHTML = `
        <div style="padding:10px 12px;background:var(--subtle);border:1px solid var(--border);border-radius:12px;margin-bottom:10px;">
          <div style="font-size:11.5px;color:var(--muted);word-break:break-all;margin-bottom:8px;">📂 ${esc(curDir)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;padding:7px 12px;font-size:12.5px;" onclick="selectBrowsedNewTaskDir('${escJsStr(curDir)}')">✓ 选定此目录作为工作区</button>
            <button type="button" class="pill-action-btn" style="padding:7px 10px;font-size:12.5px;" onclick="openCreateUnderCurrentBrowseDir()">＋ 新工作区</button>
          </div>
        </div>
        ${parentDir ? `
          <div class="host-option" onclick="browseNewTaskDir('${escJsStr(parentDir)}')">
            <div style="font-size:13px;font-weight:600;color:var(--primary);">⬆️ 返回上一级目录</div>
            <span style="font-size:11px;color:var(--muted);margin-left:auto;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(parentDir)}</span>
          </div>
        ` : ''}
        ${newTaskBrowseLoading ? fileLoadingSpinnerHtml('正在读取电脑目录…') : newTaskBrowseError ? `
          <div style="padding:18px 12px;text-align:center;color:#dc2626;font-size:12.5px;">⚠️ ${esc(newTaskBrowseError)}</div>
        ` : newTaskBrowseEntries.length === 0 ? `
          <div style="padding:20px 12px;text-align:center;color:var(--muted);font-size:12.5px;">此目录下暂无子文件夹</div>
        ` : newTaskBrowseEntries.map(dir => {
        const childFull = joinRemotePath(curDir, dir.name, homeGuess);
        return `
            <div class="host-option" onclick="browseNewTaskDir('${escJsStr(childFull)}')">
              <div style="min-width:0;flex:1;display:flex;align-items:center;gap:8px;">
                <span>📁</span>
                <span style="font-size:13.5px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(dir.name)}</span>
              </div>
              <span style="font-size:12px;color:var(--muted);">›</span>
            </div>
          `;
      }).join('')}
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    if (newTaskPickerMode === 'create') {
      const parentDir = newTaskCreateParentDir || homeGuess;
      const previewTarget = newTaskCreateFolderName.trim()
        ? `📍 将创建新工作区：${joinRemotePath(parentDir, newTaskCreateFolderName, homeGuess)}`
        : `📍 父目录：${parentDir}`;
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;padding:4px 2px 8px;">
          <div style="padding:10px 12px;background:var(--subtle);border:1px solid var(--border);border-radius:12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">📂 父级目录（新文件夹将建在此目录下）</span>
              <button type="button" class="proj-header-more-btn" onclick="switchNewTaskPickerMode('browse')">更改父目录…</button>
            </div>
            <div style="font-size:12px;color:var(--text);word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${esc(parentDir)}</div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">📝 新项目文件夹名称（或直接填完整路径）</div>
            <input
              type="text"
              class="auth-input"
              id="newTaskNewWsNameInput"
              value="${esc(newTaskCreateFolderName)}"
              placeholder="例如：my-new-app 或 ~/projects/demo"
              style="margin:0;"
              oninput="onNewWorkspaceInput(this.value)"
              onkeydown="if(event.key==='Enter'){event.preventDefault();confirmCreateNewWorkspace();}"
            />
            <div id="newTaskCreateResolvedPreview" style="margin-top:8px;font-size:11.5px;color:var(--primary);word-break:break-all;">${esc(previewTarget)}</div>
          </div>
          <button type="button" class="primary-block-btn" onclick="confirmCreateNewWorkspace()">✨ 创建并选定新工作区</button>
        </div>
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    const q = newTaskProjectSearchQuery;
    const filtered = projects.filter(p => !q || p.name.toLowerCase().includes(q) || p.cwd.toLowerCase().includes(q));

    if (filtered.length === 0) {
      body.innerHTML = `
        <div style="padding:20px 12px;text-align:center;color:var(--muted);font-size:13px;">
          <div style="margin-bottom:12px;">未找到匹配的项目文件夹</div>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button type="button" class="pill-action-btn" onclick="switchNewTaskPickerMode('browse')">📂 选择目录</button>
            <button type="button" class="pill-action-btn primary" onclick="switchNewTaskPickerMode('create')">＋ 新工作区</button>
          </div>
        </div>
      `;
      if (langPref === 'en') applyLangToDom(body, langPref);
      return;
    }

    body.innerHTML = filtered.map(p => {
      const isSel = p.cwd === newTaskCwd;
      return `
        <div class="host-option ${isSel ? 'selected' : ''}" onclick="selectNewTaskProject('${escJsStr(p.cwd)}', false); closeSheet('newTaskProjectPickerSheet');">
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:700;color:var(--text);">📁 ${esc(p.name)}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.cwd)}</div>
          </div>
          ${isSel ? '<span style="color:var(--primary);font-weight:700;margin-left:8px;">✓</span>' : ''}
        </div>
      `;
    }).join('');
    if (langPref === 'en') applyLangToDom(body, langPref);
  }

  function selectNewTaskHost(id) {
    newTaskHostId = id;
    newTaskCwd = '';
    newTaskCustomIsNew = false;
    newTaskBrowseDir = '';
    newTaskCreateParentDir = '';
    renderNewTaskForm();
  }

  function selectNewTaskHarness(h) {
    newTaskHarness = h;
    newTaskModel = '';
    renderNewTaskForm();
  }

  function selectNewTaskProject(cwd, isNew = false) {
    newTaskCwd = cwd;
    newTaskCustomIsNew = Boolean(isNew);
    renderNewTaskForm();
  }

  function fillQuickPrompt(text) {
    const box = document.getElementById('newTaskInput');
    box.value = text;
    box.focus();
  }

  async function submitNewTask() {
    if (isDictationActiveFor('newTaskInput')) {
      await flushVoiceInputBeforeSend('newTaskInput');
    } else {
      stopVoiceInput();
    }
    const inputEl = document.getElementById('newTaskInput');
    const rawText = inputEl ? inputEl.value.trim() : '';
    const pendingAttachments = composerAttachments.newTask.slice();
    if (!newTaskHostId || (hubState.hosts || []).length === 0) {
      showToast('⚠️ 请先接入一台电脑后再创建远程任务');
      return;
    }
    if (!rawText && pendingAttachments.length === 0) {
      showToast('请输入任务指令或上传截图');
      return;
    }
    const text = rawText || '请查看我上传的截图并帮我分析处理。';
    if (inputEl) inputEl.value = '';
    composerAttachments.newTask = [];
    renderAttachmentStrip('newTask');
    closeSheet('newTaskSheet');
    const engineName = newTaskHarness === 'antigravity-ide'
      ? 'Antigravity IDE'
      : newTaskHarness === 'codex'
        ? 'OpenAI Codex'
        : newTaskHarness === 'workbuddy'
          ? 'WorkBuddy'
          : newTaskHarness === 'claude'
            ? 'Claude Code'
            : 'DeepSeek Harness';
    showToast(`🚀 正在远程电脑 (${engineName}) 创建新任务...`);
    let dispatchRes = null;
    try {
      dispatchRes = await dispatchHostCommand(newTaskHostId, {
        type: 'new_session',
        harness: newTaskHarness,
        cwd: newTaskCwd,
        ...(newTaskCustomIsNew ? { createDir: true } : {}),
        title: text.slice(0, 28),
        prompt: text,
        ...(newTaskModel ? { model: newTaskModel } : {}),
        ...(pendingAttachments.length > 0
          ? {
            attachments: pendingAttachments.map(a => ({
              name: a.name,
              mimeType: a.mimeType,
              dataBase64: a.dataBase64,
            })),
          }
          : {}),
      });
    } catch (err) {
      dispatchRes = { ok: false, error: err?.message || '网络请求失败' };
    }
    if (!dispatchRes || dispatchRes.ok === false) {
      if (inputEl && !inputEl.value.trim() && rawText) {
        inputEl.value = rawText;
      }
      if (pendingAttachments.length > 0 && composerAttachments.newTask.length === 0) {
        composerAttachments.newTask = pendingAttachments;
        renderAttachmentStrip('newTask');
      }
      openSheet('newTaskSheet');
      showToast('❌ 创建任务失败：' + (dispatchRes?.error || '请重试'));
      return;
    }
    setTimeout(fetchState, 800);
  }

  // ==================== 10. 会话操作菜单 (重命名 / 置顶 / 加密分享 / 看文件 / 删除) ====================
  function openCurrentSessionActions() {
    if (activeSessionId) openSessionActions(activeSessionId);
  }

  function openSessionActions(sessionId) {
    const found = findSessionGlobal(sessionId);
    if (!found) return;
    actionTargetSession = found.session;
    actionTargetHostId = found.session.hostId;
    confirmSheetDelete = false;
    renderActionSheet();
    openSheet('taskActionSheet');
  }

  function renderActionSheet() {
    const s = actionTargetSession;
    if (!s) return;
    const readingMode = getReadingBookmarkMode(readingBookmarks, s.id);
    const readingBm = getReadingBookmark(readingBookmarks, s.id);
    const readingToggleLabel = readingMode === 'manual'
      ? '✅ 取消「待读」标记'
      : '📖 标为待读（稍后继续看）';
    const clearAutoBtnHtml = readingMode === 'auto'
      ? `<button class="action-item" onclick="markTargetSessionReadFinished()">✓ 标记为已看完（清除「待续读${readingBm?.percent ? ` ${readingBm.percent}%` : ''}」）</button>`
      : '';
    document.getElementById('actionSheetTitle').innerHTML = `
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.title)}</span>
        <button style="border:none;background:transparent;color:var(--muted);font-size:18px;cursor:pointer;" onclick="closeSheet('taskActionSheet')">✕</button>
      `;
    document.getElementById('actionSheetBody').innerHTML = `
        <div style="margin-bottom:10px;display:flex;gap:6px;">
          <input id="renameInlineInput" value="${esc(s.title)}" style="flex:1;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-size:15px;outline:none;" />
          <button style="background:var(--primary);color:#fff;border:none;border-radius:10px;padding:0 14px;font-weight:600;cursor:pointer;" onclick="saveInlineRename()">保存标题</button>
        </div>
        <button class="action-item" onclick="togglePinTargetSession()">
          ${s.pinned ? '📌 取消置顶此对话' : '📌 置顶此对话（固定在列表最顶部）'}
        </button>
        <button class="action-item" onclick="toggleReadingTargetSession()">
          ${readingToggleLabel}
        </button>
        ${clearAutoBtnHtml}
        <button class="action-item" onclick="shareTargetSession()">🔗 生成 AES-256 端到端加密回放链接</button>
        <button class="action-item" onclick="jumpToSessionFiles('${escJsStr(s.hostId)}', '${escJsStr(s.id)}', '${escJsStr(s.cwd)}')">📂 查看【${esc(s.project)}】项目文件夹</button>
        <button class="action-item danger" onclick="deleteTargetSession()">
          ${confirmSheetDelete ? '⚠️ 再次点击确认彻底删除' : '🗑️ 删除此条会话记录'}
        </button>
      `;
  }

  function toggleReadingTargetSession() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    const metrics = (activeSessionId === id && isChatStageCurrentlyOpen())
      ? snapshotCurrentChatMetrics()
      : {};
    const res = toggleManualReadingBookmark(readingBookmarks, id, metrics);
    persistReadingBookmarks();
    closeSheet('taskActionSheet');
    showToast(res.marked ? '📖 已标为待读，可在列表「📖 待读」一键找回' : '✅ 已取消待读标记');
    renderAll();
  }

  function markTargetSessionReadFinished() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    clearReadingBookmark(readingBookmarks, id);
    markSessionCompletedNow(actionTargetSession);
    pendingRestoreScrollBySession.delete(id);
    persistReadingBookmarks();
    closeSheet('taskActionSheet');
    showToast('✅ 已标记为看完');
    renderAll();
  }

  function togglePinTargetSession() {
    if (!actionTargetSession) return;
    const id = actionTargetSession.id;
    const nextPinned = !Boolean(actionTargetSession.pinned);
    actionTargetSession.pinned = nextPinned;
    syncSessionPinToServer(id, actionTargetHostId || actionTargetSession.hostId || '', nextPinned);
    closeSheet('taskActionSheet');
    showToast(nextPinned ? '📌 已置顶并同步至多端与电脑工具' : '已取消置顶并同步');
    renderAll();
  }

  async function saveInlineRename() {
    const val = document.getElementById('renameInlineInput').value.trim();
    if (!val || !actionTargetSession) return;
    const targetId = actionTargetSession.id;
    const targetHostId = actionTargetHostId;
    actionTargetSession.title = val;
    const hostObj = (hubState.hosts || []).find(h => h.hostId === targetHostId);
    const matchedTask = (hostObj?.tasks || []).find(t => t.id === targetId);
    if (matchedTask) matchedTask.title = val;
    closeSheet('taskActionSheet');
    renderAll();
    showToast('✏️ 正在同步新标题至电脑端...');
    await dispatchHostCommand(targetHostId, {
      type: 'rename_session',
      agentId: targetId,
      title: val,
    });
    setTimeout(fetchState, 600);
  }

  async function shareTargetSession() {
    if (!actionTargetSession) return;
    const targetHost = (hubState.hosts || []).find(h => h.hostId === actionTargetHostId);
    if (!targetHost || !targetHost.online || targetHost.activelyConnected === false) {
      showToast('⚠️ 该电脑当前离线或休眠，无法生成端到端加密分享');
      return;
    }
    const targetTitle = actionTargetSession.title || '会话回放';
    closeSheet('taskActionSheet');
    showToast('🔒 正在请求电脑加密并上传回放（约 1~5 秒）...');
    const out = await dispatchHostCommand(actionTargetHostId, {
      type: 'share_session',
      agentId: actionTargetSession.id,
    });
    const cmdId = out?.command?.id;
    if (!cmdId) return;
    for (let i = 0; i < 16; i++) {
      await new Promise(r => setTimeout(r, 600));
      const res = await (await apiFetch(`/api/commands/${encodeURIComponent(cmdId)}`)).json().catch(() => ({}));
      if (res.ready && res.result) {
        if (res.result.ok === false || !res.result.shareUrl) {
          showToast('❌ 分享生成失败：' + (res.result.error || '无法读取加密载荷'));
          return;
        }
        const fullUrl = res.result.shareUrl.startsWith('http')
          ? res.result.shareUrl
          : location.origin + res.result.shareUrl;
        void fetchState();
        // 异步等待后 iOS Safari 的用户激活手势已失效，直接弹出结果卡片让用户以新鲜点击手势一键复制
        openShareResultSheet({
          url: fullUrl,
          title: targetTitle,
          shareId: res.result.shareId || '',
        });
        return;
      }
    }
    void fetchState();
    showToast('⏳ 电脑仍在处理加密分享，稍后可在「设置 → 加密分享记录」查看');
  }

  function openShareResultSheet({ url, title = '端到端加密回放', shareId = '' } = {}) {
    const body = document.getElementById('shareResultBody');
    if (!body || !url) return;
    body.innerHTML = `
        <div style="font-size:13px;color:var(--text-secondary);line-height:1.55;margin-bottom:10px;">
          会话 <strong>${esc(title)}</strong> 已完成 AES-256-GCM 端到端加密。<br/>
          <span style="font-size:11.5px;color:var(--muted);">🔐 解密密钥仅保存在链接 <code>#key=</code> 锚点中，云端服务器无法解密原始内容。</span>
        </div>
        <input
          type="text"
          readonly
          value="${esc(url)}"
          onclick="this.select()"
          style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:12px;margin-bottom:12px;outline:none;"
        />
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button
            class="primary-block-btn"
            style="margin-top:0;flex:1;"
            onclick="copyCodeText('${escUriJsStr(url)}', '🔗 加密分享链接已复制到剪贴板！')"
          >
            📋 复制加密链接
          </button>
          <a
            href="${esc(url)}"
            target="_blank"
            rel="noopener"
            class="choice-chip"
            style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;padding:0 16px;font-weight:700;"
          >
            🌐 打开预览
          </a>
        </div>
      `;
    openSheet('shareResultSheet');
  }

  async function deleteShareRecord(shareId) {
    if (!shareId) return;
    try {
      await apiFetch(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
      showToast('🗑️ 已销毁该加密分享记录');
      lastRenderedSettingsKey = '';
      void fetchState();
    } catch (err) {
      showToast('❌ 删除失败: ' + ((err && err.message) || err));
    }
  }

  let pairingCountdownTimer = null;
  let activePairingCodeStr = '';
  let activePairingLink = '';
  async function openPairingCodeSheet() {
    openSheet('pairingCodeSheet');
    await generateNewPairingCode();
  }

  function closePairingCodeSheet() {
    if (pairingCountdownTimer) {
      clearInterval(pairingCountdownTimer);
      pairingCountdownTimer = null;
    }
    closeSheet('pairingCodeSheet');
  }

  function updatePairingQrBaseOrigin(rawOrigin) {
    if (!activePairingCodeStr) return;
    const cleanOrigin = String(rawOrigin || '').trim().replace(/\/+$/, '') || location.origin;
    activePairingLink = `${cleanOrigin}/?pair=${encodeURIComponent(activePairingCodeStr)}`;
    const qrBox = document.getElementById('pairingQrSvgWrap');
    if (qrBox) {
      qrBox.innerHTML = renderQrCodeSvg(activePairingLink, { sizePx: 184, margin: 3 });
    }
    const previewEl = document.getElementById('pairingFullLinkPreview');
    if (previewEl) {
      previewEl.textContent = activePairingLink;
    }
  }

  function copyCurrentPairingLink() {
    if (!activePairingLink) return;
    void copyText(activePairingLink, {
      successMessage: '📋 手机免密登录链接已复制',
      title: '📋 复制手机免密登录链接',
    });
  }

  async function generateNewPairingCode() {
    if (pairingCountdownTimer) {
      clearInterval(pairingCountdownTimer);
      pairingCountdownTimer = null;
    }
    const body = document.getElementById('pairingCodeBody');
    if (!body) return;
    body.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);">正在生成 6 位免密配对码…</div>`;
    try {
      const res = await apiFetch('/api/pairing/create', {
        method: 'POST',
        body: JSON.stringify({ ttlMs: 180000 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.code) {
        body.innerHTML = `<div style="padding:20px;text-align:center;color:var(--red);">❌ 生成失败：${esc(data.error || '请稍后重试')}</div>`;
        return;
      }
      const codeStr = String(data.code);
      activePairingCodeStr = codeStr;
      const expiresAt = Number(data.expiresAt || (Date.now() + 180000));
      const isLocalhost =
        location.hostname === 'localhost' ||
        location.hostname === '127.0.0.1' ||
        location.hostname === '[::1]';
      const lanCandidates = Array.isArray(data.lanOrigins) && data.lanOrigins.length > 0
        ? data.lanOrigins
        : (Array.isArray(hubState.lanOrigins) ? hubState.lanOrigins : []);
      const defaultBaseOrigin = isLocalhost && lanCandidates[0] ? lanCandidates[0] : location.origin;
      activePairingLink = `${defaultBaseOrigin}/?pair=${encodeURIComponent(codeStr)}`;
      const qrSvgHtml = renderQrCodeSvg(activePairingLink, { sizePx: 184, margin: 3 });
      const localhostNoticeHtml = isLocalhost
        ? lanCandidates[0]
          ? `<div id="pairingLocalhostNotice" style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
                 📡 <strong>局域网自动修正</strong>：你当前在电脑上用 <code>${esc(location.hostname)}</code> 打开（手机扫 localhost 会连不上），已自动将二维码切换为本机局域网地址 <code>${esc(lanCandidates[0])}</code>。请确保手机与电脑连同一 Wi-Fi，或在下方改为公网/隧道地址：
               </div>`
          : `<div id="pairingLocalhostNotice" style="text-align:left;font-size:11.5px;line-height:1.5;color:#b45309;background:var(--amber-soft);border:1px solid #fde68a;padding:8px 10px;border-radius:10px;margin-bottom:10px;">
                 ⚠️ <strong>注意</strong>：你当前使用 <code>${esc(location.hostname)}</code> 打开，手机无法直接访问 localhost！请在下方把地址改为电脑的局域网 IP（如 <code>http://192.168.1.x:8080</code>）或公网域名后再扫码：
               </div>`
        : '';
      const renderCountdown = () => {
        const remainSec = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        const timerEl = document.getElementById('pairingCodeTimerText');
        if (timerEl) {
          timerEl.textContent = remainSec > 0
            ? `⏳ 有效期剩余 ${remainSec} 秒（扫码或输入一次后即刻生效）`
            : '⚠️ 该二维码/配对码已过期，请点击下方重新生成';
          timerEl.style.color = remainSec > 0 ? 'var(--primary)' : 'var(--red)';
        }
        if (remainSec <= 0 && pairingCountdownTimer) {
          clearInterval(pairingCountdownTimer);
          pairingCountdownTimer = null;
        }
      };
      body.innerHTML = `
          <div style="text-align:center;padding:8px 4px 14px;">
            <div style="font-size:13px;color:var(--text-secondary);margin-bottom:10px;">
              用手机相机直接<strong>扫下方二维码</strong>即可免输密码登录（也可在手机端输入 6 位码）：
            </div>
            ${localhostNoticeHtml}
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;text-align:left;">
              <span style="font-size:11.5px;font-weight:600;color:var(--muted);white-space:nowrap;">扫码网址:</span>
              <input
                id="pairingBaseOriginInput"
                type="text"
                value="${esc(defaultBaseOrigin)}"
                oninput="updatePairingQrBaseOrigin(this.value)"
                style="flex:1;min-width:0;padding:6px 9px;border-radius:8px;border:1px solid var(--border);background:var(--subtle);color:var(--text);font-family:var(--mono);font-size:11.5px;outline:none;"
              />
            </div>
            <div id="pairingQrSvgWrap" style="display:flex;justify-content:center;margin:8px 0 12px;">
              ${qrSvgHtml}
            </div>
            <div
              style="font-family:var(--mono);font-size:28px;font-weight:800;letter-spacing:6px;padding:10px 12px;border-radius:12px;background:var(--primary-soft);color:var(--primary);border:1px solid var(--border);user-select:all;"
            >${esc(codeStr)}</div>
            <div id="pairingFullLinkPreview" style="margin-top:6px;font-family:var(--mono);font-size:11px;color:var(--muted);word-break:break-all;">${esc(activePairingLink)}</div>
            <div id="pairingCodeTimerText" style="margin-top:8px;font-size:12.5px;font-weight:600;color:var(--primary);"></div>
            <div style="display:flex;gap:8px;margin-top:14px;">
              <button
                class="primary-block-btn"
                style="margin-top:0;flex:1;"
                onclick="copyCurrentPairingLink()"
              >
                📋 复制免密链接
              </button>
              <button
                class="choice-chip"
                style="padding:0 16px;font-weight:600;"
                onclick="generateNewPairingCode()"
              >
                🔄 重新生成
              </button>
            </div>
          </div>
        `;
      renderCountdown();
      applyLangToDom(body, langPref);
      pairingCountdownTimer = setInterval(() => {
        renderCountdown();
        if (langPref === 'en') applyLangToDom(body, langPref);
      }, 1000);
    } catch (err) {
      body.innerHTML = `<div style="padding:20px;text-align:center;color:var(--red);">❌ 生成失败：${esc((err && err.message) || String(err))}</div>`;
      applyLangToDom(body, langPref);
    }
  }

  async function jumpToSessionFiles(hostId, agentId, cwd) {
    closeSheet('taskActionSheet');
    currentHostId = hostId;
    filePreviewCtrl.setFileProjectCwd(cwd);
    if (agentId) {
      openSession(hostId, agentId);
      setTimeout(() => {
        void openInChatFileDrawer();
      }, 60);
      return;
    }
    showToast('📂 请先打开任意会话，点右上角「文件速览」浏览项目文件');
  }

  async function deleteTargetSession() {
    if (!confirmSheetDelete) {
      confirmSheetDelete = true;
      renderActionSheet();
      return;
    }
    if (!actionTargetSession) return;
    closeSheet('taskActionSheet');
    showToast('🗑️ 正在删除会话...');
    await dispatchHostCommand(actionTargetHostId, {
      type: 'delete_session',
      agentId: actionTargetSession.id,
    });
    if (activeSessionId === actionTargetSession.id) {
      activeSessionId = '';
      closeMobileChat();
    }
    setTimeout(fetchState, 600);
  }

  // ==================== 11. 设备与设置 Tab (添加电脑面板 + 双机状态看板 + 诚实能力表 + 独立凭证吊销) ====================
  function toggleAddHostPanel() {
    addHostPanelExpanded = !addHostPanelExpanded;
    lastRenderedSettingsKey = '';
    renderSettingsTab();
  }

  function toggleHostSettingsCard(hostId) {
    if (!hostId) return;
    expandedHostCardIds[hostId] = !expandedHostCardIds[hostId];
    lastRenderedSettingsKey = '';
    renderSettingsTab();
  }

  function renderAddHostPanelHtml({ isEmptyState = false, forceExpanded = false } = {}) {
    const enrollment = hubState.enrollment || {};
    const code = enrollment.code || '正在生成...';
    const expiresAt = Number(enrollment.expiresAt || 0);
    const remainMin = expiresAt > Date.now() ? Math.max(1, Math.ceil((expiresAt - Date.now()) / 60000)) : 15;
    const joinedCount = Number(enrollment.joinedCount || 0);
    const originUrl = location.origin;
    const oneLineCmd = `curl -fsSL ${originUrl}/install.sh | bash -s -- --code ${code}`;
    const localRepoCmd = `./connect-host.sh --url ${originUrl} --code ${code}`;
    const hasHosts = (hubState.hosts || []).length > 0;
    const isExpanded = forceExpanded || isEmptyState || !hasHosts || addHostPanelExpanded;

    if (!isExpanded) {
      return `
          <div class="settings-card" style="padding:11px 13px;cursor:pointer;" onclick="toggleAddHostPanel()">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;">
                  <span style="font-size:13.5px;font-weight:700;color:var(--text);">➕ 添加电脑</span>
                  <span style="font-family:var(--mono);font-size:11.5px;font-weight:700;padding:2px 6px;border-radius:6px;background:var(--primary-soft);color:var(--primary);">${esc(code)}</span>
                </div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ⏳ ${remainMin}m有效 · 已连 ${joinedCount} 台 · 点此展开命令
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                <button class="pill-action-btn primary" style="padding:5px 9px;font-size:11.5px;" onclick="event.stopPropagation(); copyCodeText('${escUriJsStr(oneLineCmd)}', '📋 一行接入命令已复制！到电脑终端粘贴回车即可')">
                  📋 复制命令
                </button>
                <button class="pill-action-btn" style="padding:5px 8px;font-size:11.5px;" onclick="event.stopPropagation(); openPairingCodeSheet()">
                  📱 扫码
                </button>
                <span style="font-size:12px;color:var(--muted);padding-left:2px;">▾</span>
              </div>
            </div>
          </div>
        `;
    }

    const firstTimeStepsHtml = isEmptyState || !hasHosts ? `
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:12px;font-size:11.5px;line-height:1.4;">
          <div style="padding:7px 8px;border-radius:9px;background:var(--primary-soft);border:1px solid var(--border);color:var(--primary);font-weight:700;">
            ① 终端执行命令<br/><span style="font-weight:500;font-size:11px;color:var(--text-secondary);">复制下方一行命令</span>
          </div>
          <div style="padding:7px 8px;border-radius:9px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>② 自动连上刷新</strong><br/><span style="font-size:11px;color:var(--muted);">无需重启或手填</span>
          </div>
          <div style="padding:7px 8px;border-radius:9px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>③ 手机扫码遥控</strong><br/><span style="font-size:11px;color:var(--muted);">免输密码直接进</span>
          </div>
        </div>
      ` : '';

    return `
        <div class="settings-card" style="padding:15px;${isEmptyState ? 'max-width:440px;margin:20px auto;text-align:left;border:1.5px solid var(--primary);' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div style="font-size:14.5px;font-weight:800;color:var(--text);">
                ${isEmptyState ? '💻 本机未接入 · 3 步开启手机远控' : '➕ 添加电脑（凭配对码加入，无需主密码）'}
              </div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">
                每台电脑独立凭证可单机吊销；有效期内可连加多台电脑
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="pill-action-btn" style="font-size:11.5px;padding:4px 9px;" onclick="refreshEnrollmentCode()">
                🔄 换码
              </button>
              ${!forceExpanded && !isEmptyState && hasHosts ? `
                <button class="pill-action-btn" style="font-size:11.5px;padding:4px 9px;" onclick="toggleAddHostPanel()">
                  ▴ 收起
                </button>
              ` : ''}
            </div>
          </div>

          ${firstTimeStepsHtml}

          <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <div style="flex:1;min-width:110px;padding:7px 10px;border-radius:10px;background:var(--primary-soft);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">当前电脑配对码</div>
              <div style="font-family:var(--mono);font-size:16px;font-weight:800;color:var(--primary);letter-spacing:1.2px;margin-top:2px;">${esc(code)}</div>
            </div>
            <div style="padding:7px 10px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">剩余有效期</div>
              <div style="font-size:13px;font-weight:700;color:var(--text);margin-top:3px;">⏳ ${remainMin} 分钟</div>
            </div>
            <div style="padding:7px 10px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);">
              <div style="font-size:11px;color:var(--muted);">本码已加入</div>
              <div style="font-size:13px;font-weight:700;color:var(--green);margin-top:3px;">💻 ${joinedCount} 台</div>
            </div>
          </div>

          <div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:4px;">
            在电脑终端执行这一行命令（自动安装、自动连上、开机自启）：
          </div>
          <div
            style="font-family:var(--mono);font-size:11.5px;line-height:1.45;padding:9px 11px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);word-break:break-all;margin-bottom:10px;user-select:all;"
          >${esc(oneLineCmd)}</div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="pill-action-btn primary" onclick="copyCodeText('${escUriJsStr(oneLineCmd)}', '📋 一行接入命令已复制！到电脑终端粘贴回车即可')">
              📋 复制一行安装命令
            </button>
            <button class="pill-action-btn" onclick="copyCodeText('${escUriJsStr(localRepoCmd)}', '📋 本地仓库接入命令已复制')">
              📋 已克隆仓库用此条
            </button>
            <button class="pill-action-btn" onclick="openPairingCodeSheet()">
              📱 手机扫码登录
            </button>
          </div>
        </div>
      `;
  }

  async function refreshEnrollmentCode() {
    try {
      const res = await apiFetch('/api/hosts/enrollment', {
        method: 'POST',
        body: JSON.stringify({ forceNew: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok && data.enrollment) {
        hubState.enrollment = data.enrollment;
        lastRenderedSettingsKey = '';
        renderAll();
        showToast('🔄 已生成新的电脑配对码（15 分钟有效）');
      }
    } catch (err) {
      showToast('❌ 刷新配对码失败：' + ((err && err.message) || err));
    }
  }

  async function revokeHostCredential(hostId, hostName) {
    if (!hostId) return;
    if (!confirm(`确定要吊销电脑「${hostName || hostId}」的独立访问凭证吗？\n吊销后该电脑将立即无法上报或拉取指令（其他电脑不受影响）。`)) {
      return;
    }
    try {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/trust`, {
        method: 'POST',
        body: JSON.stringify({ action: 'revoke' }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        showToast(`🚫 已吊销「${hostName || hostId}」的独立凭证`);
        lastRenderedSettingsKey = '';
        void fetchState();
      } else {
        showToast('❌ 吊销失败：' + (data?.error || '请重试'));
      }
    } catch (err) {
      showToast('❌ 吊销失败：' + ((err && err.message) || err));
    }
  }

  async function unrevokeHostCredential(hostId, hostName) {
    if (!hostId) return;
    try {
      const res = await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/trust`, {
        method: 'POST',
        body: JSON.stringify({ action: 'unrevoke' }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        showToast(`✅ 已解除「${hostName || hostId}」的吊销状态`);
        lastRenderedSettingsKey = '';
        void fetchState();
      }
    } catch (err) {
      showToast('❌ 操作失败：' + ((err && err.message) || err));
    }
  }

  goalCopilotUi = createGoalCopilotUi({
    getToken,
    getActiveSession: () => {
      const f = findSessionGlobal(activeSessionId);
      return f ? f.session : null;
    },
    esc,
    showToast,
    copyText,
    autoGrowComposer,
    sendPromptToActiveSession,
    onPluginConfigChanged: () => {
      lastRenderedSettingsKey = '';
      settingsPanel.invalidate();
      if (currentTab === 'settings') renderSettingsTab();
    },
    rerenderSettings: () => {
      lastRenderedSettingsKey = '';
      settingsPanel.invalidate();
      if (currentTab === 'settings') renderSettingsTab();
    },
  });

  const settingsPanel = createSettingsPanel({
    getState: () => ({
      hubState,
      themePref,
      langPref,
      cachedPushStatusText,
      cachedPushStatusColor,
      cachedPushDeviceListText,
      upgradingHostMap,
      installingAgyCliMap,
      currentDeviceId: getOrCreateClientDeviceId(),
      tokenTail: getToken().slice(-4),
      walkActive: Boolean(typeof window !== 'undefined' && window.__dshWalkModeOpen),
    }),
    getViewport: () => document.getElementById('mainViewport'),
    getCopilotSummaryText: () => goalCopilotUi.getPluginSummaryText(),
    renderCopilotSettingsSubpageHtml: () => goalCopilotUi.renderSettingsSubpageHtml(),
    isHostLiveOnline,
    formatHostTelemetry,
    compareSemver,
    formatTime,
    formatBytes,
    renderHarnessBadgeHtml,
    renderCapabilityMatrixRowsHtml,
    renderAddHostPanelHtml,
    esc,
    escJsStr,
    escUriJsStr,
    refreshPushStatus,
    applyLangToDom,
  });

  window.addEventListener('dsh:voice-config', () => {
    lastRenderedSettingsKey = '';
    settingsPanel.invalidate();
    if (currentTab === 'settings') {
      renderSettingsTab();
    }
  });

  window.addEventListener('dsh:walk-state', () => {
    lastRenderedSettingsKey = '';
    settingsPanel.invalidate();
    if (currentTab === 'settings') {
      renderSettingsTab();
    }
  });

  function rawCloseSettingsSubpage() {
    settingsPanel.closeSubpage();
  }

  function openSettingsSubpage(page, param = '') {
    settingsPanel.openSubpage(page, param);
    if (settingsPanel.getActiveSubpage() !== 'home') {
      trackOverlay('settings-subpage', rawCloseSettingsSubpage);
    }
  }

  function closeSettingsSubpage() {
    dismissOverlay('settings-subpage', rawCloseSettingsSubpage);
  }

  function renderSettingsTab() {
    if (!lastRenderedSettingsKey) {
      settingsPanel.invalidate();
      lastRenderedSettingsKey = 'delegated';
    }
    settingsPanel.render(document.getElementById('mainViewport'));
  }

  // 本机是否真的订阅成功，只有浏览器自己知道；服务端登记数则代表所有设备
  function getSubServerKeyBase64Url(sub) {
    try {
      const buf = sub?.options?.applicationServerKey;
      if (!buf) return '';
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch {
      return '';
    }
  }

  let pushAutoSyncInFlight = false;
  async function ensureLocalPushSubscriptionSynced({ forceResubscribe = false } = {}) {
    if (pushAutoSyncInFlight) return null;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') {
      return null;
    }
    if (Notification.permission !== 'granted') return null;
    pushAutoSyncInFlight = true;
    try {
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription().catch(() => null);
      let expectedKey = hubState.vapidPublicKey || '';
      if (!expectedKey) {
        const keyRes = await (await apiFetch('/api/push/vapid-public-key')).json().catch(() => ({}));
        expectedKey = keyRes?.publicKey || '';
      }
      const localKey = sub ? getSubServerKeyBase64Url(sub) : '';
      const keyMismatch = Boolean(sub && expectedKey && localKey && localKey !== expectedKey);
      const serverEmpty = (hubState.pushSubscriptions || []).length === 0;

      if (forceResubscribe || keyMismatch || (!sub && forceResubscribe)) {
        if (sub) await sub.unsubscribe().catch(() => { });
        if (expectedKey) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(expectedKey),
          });
        }
      }
      if (sub && (forceResubscribe || keyMismatch || serverEmpty)) {
        await apiFetch('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            subscription: sub,
            deviceName: isIosDevice() ? 'iPhone 主屏幕 App' : '浏览器 Web Push',
          }),
        });
      }
      return sub;
    } catch {
      return null;
    } finally {
      pushAutoSyncInFlight = false;
    }
  }

  function isNativeIosApnsBridge() {
    return Boolean(typeof window !== 'undefined' && window.__dshNativePush && window.__dshNativePush.supported);
  }

  async function syncNativeApnsTokenToHub(info = null) {
    if (!isNativeIosApnsBridge()) return null;
    try {
      const st = info || await window.__dshNativePush.getStatus();
      const token = String(st?.deviceToken || '').trim();
      if (!token || st?.authorizationStatus !== 'authorized') return null;
      const res = await apiFetch('/api/push/apns/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          deviceToken: token,
          deviceName: st?.deviceName || 'iPhone 原生 App (PocketAgents)',
          apnsEnv: st?.apnsEnv || 'sandbox',
          bundleId: st?.bundleId || 'vip.agentrun.pocketagents.shell',
          appVersion: st?.appVersion || '1.1.0',
        }),
      });
      return await res.json().catch(() => null);
    } catch {
      return null;
    }
  }

  let lastPushStatusAt = 0;
  async function refreshPushStatus(manual = false) {
    const statusEl = document.getElementById('pushLocalStatus');
    const listEl = document.getElementById('pushDeviceList');
    const summaryBadgeEl = document.getElementById('settingsPushSummaryBadge');
    if (!statusEl && !summaryBadgeEl) return;
    const subs = hubState.pushSubscriptions || [];
    const apnsDevs = hubState.apnsDevices || [];
    if (listEl) {
      if (!subs.length && !apnsDevs.length) {
        cachedPushDeviceListText = '还没有设备登记推送';
      } else {
        const parts = [];
        if (subs.length) {
          const webList = subs.slice(0, 3).map(sub => sub.deviceName || '网页设备').join('、');
          parts.push(`网页推送 ${subs.length} 台（${webList}${subs.length > 3 ? ' 等' : ''}）`);
        }
        if (apnsDevs.length) {
          const apnsList = apnsDevs.slice(0, 3).map(d => `${d.deviceName || 'iPhone 原生 App'} [${d.apnsEnv === 'production' ? 'Prod' : 'Dev'}]`).join('、');
          parts.push(`iOS 原生 APNs ${apnsDevs.length} 台（${apnsList}${apnsDevs.length > 3 ? ' 等' : ''}）`);
        }
        cachedPushDeviceListText = parts.join(' · ');
      }
      listEl.textContent = cachedPushDeviceListText;
    }
    const applyPushUi = () => {
      if (statusEl) {
        statusEl.textContent = cachedPushStatusText;
        if (cachedPushStatusColor) statusEl.style.color = cachedPushStatusColor;
      }
      settingsPanel.syncPushSummaryBadge(cachedPushStatusText);
      if (langPref === 'en') applyLangToDom(document.body, langPref);
    };
    // 已经有缓存状态时，10 秒内不重复轮询，彻底消除状态闪烁
    if (!manual && cachedPushStatusText && Date.now() - lastPushStatusAt < 10000) {
      applyPushUi();
      return;
    }
    lastPushStatusAt = Date.now();

    // 原生 iOS App 独立 APNs 通道（绝不触碰 Safari Web Push 逻辑）
    if (isNativeIosApnsBridge()) {
      try {
        const st = await window.__dshNativePush.getStatus();
        const auth = String(st?.authorizationStatus || 'notDetermined');
        const token = String(st?.deviceToken || '').trim();
        const apnsConfigured = Boolean(hubState.apnsConfig?.configured);
        if (auth === 'authorized' && token) {
          const alreadyRegistered = apnsDevs.some(d => d.tokenPreview && token.startsWith(d.tokenPreview.slice(0, 8)));
          if ((!alreadyRegistered || manual) && Date.now() - lastAutoPushSyncAt > 15000) {
            lastAutoPushSyncAt = Date.now();
            await syncNativeApnsTokenToHub(st);
          }
          if (apnsConfigured) {
            cachedPushStatusText = '本机 (iOS 原生 App)：✅ 已开启 APNs 锁屏推送';
            cachedPushStatusColor = '#059669';
          } else {
            cachedPushStatusText = '本机 (iOS 原生 App)：🟡 已登记设备令牌（云端待配置 .p8 密钥）';
            cachedPushStatusColor = '#d97706';
          }
        } else if (auth === 'authorized' && !token) {
          cachedPushStatusText = '本机 (iOS 原生 App)：⏳ 已授权通知，点下方「开启推送」刷新 Apple 令牌';
          cachedPushStatusColor = '#d97706';
        } else if (auth === 'denied') {
          cachedPushStatusText = '本机 (iOS 原生 App)：通知权限被拒绝，请到 iPhone「设置 → 通知 → PocketAgents」中允许';
          cachedPushStatusColor = '#dc2626';
        } else {
          cachedPushStatusText = '本机 (iOS 原生 App)：未开启（点下方「开启推送」）';
          cachedPushStatusColor = '#d97706';
        }
        applyPushUi();
        if (manual) showToast('已刷新原生 APNs 推送状态');
      } catch (err) {
        cachedPushStatusText = '本机：状态读取失败（' + ((err && err.message) || err) + '）';
        cachedPushStatusColor = '#dc2626';
        applyPushUi();
      }
      return;
    }

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') {
      cachedPushStatusText = '本机：当前浏览器不支持锁屏推送（iPhone 需从主屏幕 App 打开）';
      cachedPushStatusColor = '#d97706';
      applyPushUi();
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      let sub = reg ? await reg.pushManager.getSubscription() : null;
      const permission = Notification.permission;
      if (sub && permission === 'granted') {
        const localKey = getSubServerKeyBase64Url(sub);
        const expectedKey = hubState.vapidPublicKey || '';
        if (
          ((expectedKey && localKey && localKey !== expectedKey) || !subs.length) &&
          Date.now() - lastAutoPushSyncAt > 60000
        ) {
          lastAutoPushSyncAt = Date.now();
          const synced = await ensureLocalPushSubscriptionSynced();
          if (synced) sub = synced;
        }
        cachedPushStatusText = '本机：✅ 已开启锁屏推送';
        cachedPushStatusColor = '#059669';
      } else if (sub && permission === 'denied') {
        cachedPushStatusText = '本机：已订阅但通知权限被拒绝，请到「设置 → 通知」中允许';
        cachedPushStatusColor = '#dc2626';
      } else if (permission === 'denied') {
        cachedPushStatusText = '本机：通知权限被拒绝，请到「设置 → 通知 → DSH 远控」中允许';
        cachedPushStatusColor = '#dc2626';
      } else {
        cachedPushStatusText = '本机：未开启（点下方「开启推送」）';
        cachedPushStatusColor = '#d97706';
      }
      applyPushUi();
      if (manual) showToast('已刷新推送状态');
    } catch (err) {
      cachedPushStatusText = '本机：状态读取失败（' + ((err && err.message) || err) + '）';
      cachedPushStatusColor = '#dc2626';
      applyPushUi();
    }
  }

  async function disableIphonePush() {
    if (isNativeIosApnsBridge()) {
      try {
        const st = await window.__dshNativePush.getStatus();
        const token = String(st?.deviceToken || '').trim();
        await window.__dshNativePush.unregister().catch(() => { });
        if (token) {
          await apiFetch('/api/push/apns/unsubscribe', {
            method: 'POST',
            body: JSON.stringify({ deviceToken: token }),
          }).catch(() => { });
        }
        showToast('🔕 已关闭本机原生 App 推送（不影响 Safari 网页推送）');
        setTimeout(fetchState, 300);
        void refreshPushStatus(true);
      } catch (err) {
        showToast('❌ 关闭失败：' + ((err && err.message) || err));
      }
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!sub) {
        showToast('本机当前没有开启推送');
        void refreshPushStatus();
        return;
      }
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      // 同步删掉服务端记录，避免「设备列表里还在、但永远送不到」
      try {
        await apiFetch('/api/push/unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        });
      } catch { }
      showToast('🔕 已关闭本机推送');
      setTimeout(fetchState, 300);
      void refreshPushStatus(true);
    } catch (err) {
      showToast('❌ 关闭失败：' + ((err && err.message) || err));
    }
  }

  async function activateFeishuHost(hostId) {
    await apiFetch(`/api/hosts/${encodeURIComponent(hostId)}/activate`, { method: 'POST' });
    showToast('🎯 已切换飞书主控电脑');
    setTimeout(fetchState, 400);
  }

  async function toggleHostRemoteMode(hostId, enable) {
    const host = (hubState.hosts || []).find(h => h.hostId === hostId);
    if (host && host.online === false) {
      showToast('❌ 该电脑当前离线，无法切换通知');
      return;
    }
    try {
      const res = await dispatchHostCommand(hostId, { type: 'remote_mode', active: enable });
      if (res && res.ok === false) {
        showToast('❌ ' + (res.error || '切换失败'));
        return;
      }
      // 乐观更新，避免等待下一轮心跳（约 1.5s）导致按钮看起来「点了没反应」
      if (host) host.remoteActive = enable;
      renderSettingsTab();
      showToast(enable ? '🔔 已开启飞书通知（2 小时无操作会自动关闭）' : '🔕 已关闭飞书通知');
      setTimeout(fetchState, 2500);
    } catch (err) {
      showToast('❌ 切换失败: ' + (err.message || err));
    }
  }

  async function promptChangePassword() {
    const next = prompt('请输入新的总控台访问密码（至少 6 位）：');
    if (!next || next.trim().length < 6) return;
    const clean = next.trim();
    const res = await apiFetch('/api/auth/change-token', {
      method: 'POST',
      body: JSON.stringify({ newToken: clean }),
    });
    const data = await res.json();
    if (data.ok) {
      localStorage.setItem('dsh_hub_token', clean);
      showToast('✅ 访问密码已更新！请同步更新各电脑 ~/.dsh/feishu.env');
      renderSettingsTab();
    } else {
      showToast('❌ ' + (data.error || '修改失败'));
    }
  }

  // ==================== 12. 跨电脑迁移向导 ====================
  function openMigrateWizard() {
    const hosts = hubState.hosts || [];
    if (hosts.length < 2) {
      showToast('需要至少 2 台已接入的电脑才能互相迁移');
      return;
    }
    migSource = hosts[0].hostId;
    migTarget = hosts[1].hostId;
    renderMigrateWizard();
    openSheet('mobileSettingsSheet');
  }

  function renderMigrateWizard() {
    const hosts = hubState.hosts || [];
    const srcObj = hosts.find(h => h.hostId === migSource) || hosts[0];
    const dstObj = hosts.find(h => h.hostId === migTarget) || hosts[1] || hosts[0];
    const body = document.getElementById('migrateWizardBody');

    body.innerHTML = `
        <div class="form-label">1. 选择迁移方向</div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;">
          <div style="flex:1;padding:10px 12px;border-radius:12px;background:var(--subtle);border:1px solid var(--border);text-align:center;font-weight:700;font-size:14px;color:var(--text);">
            💻 ${esc(srcObj?.hostName || migSource)}
            <div style="font-size:11px;color:var(--muted);font-weight:400;margin-top:2px;">源电脑</div>
          </div>
          <button class="pill-action-btn" onclick="swapMigrateHosts()">⇄ 互换</button>
          <div style="flex:1;padding:10px 12px;border-radius:12px;background:var(--primary-soft);border:1px solid var(--border);text-align:center;font-weight:700;font-size:14px;color:var(--primary);">
            💻 ${esc(dstObj?.hostName || migTarget)}
            <div style="font-size:11px;color:var(--primary);font-weight:400;margin-top:2px;">目标电脑</div>
          </div>
        </div>

        <div class="form-label">2. 迁移选项</div>
        <label style="display:flex;align-items:center;gap:8px;padding:9px 0;font-size:14px;cursor:pointer;">
          <input type="checkbox" ${migSwitchFeishu ? 'checked' : ''} onchange="migSwitchFeishu=this.checked" />
          <span>迁移完成后自动把飞书机器人切到目标电脑</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;padding:9px 0;font-size:14px;cursor:pointer;">
          <input type="checkbox" ${migWipeSource ? 'checked' : ''} onchange="migWipeSource=this.checked" />
          <span>迁移后清空源电脑上的会话历史（保留飞书凭证）</span>
        </label>

        <button class="primary-block-btn" onclick="submitRealMigration()">🚀 开始一键加密迁移</button>
      `;
  }

  function swapMigrateHosts() {
    const tmp = migSource;
    migSource = migTarget;
    migTarget = tmp;
    renderMigrateWizard();
  }

  async function submitRealMigration() {
    closeSheet('mobileSettingsSheet');
    showToast('📦 已启动跨电脑加密迁移任务...');
    await apiFetch('/api/migrate', {
      method: 'POST',
      body: JSON.stringify({
        sourceHostId: migSource,
        targetHostId: migTarget,
        switchFeishu: migSwitchFeishu,
        wipeSource: migWipeSource,
      }),
    });
    setTimeout(fetchState, 1000);
  }

  // ==================== 13. iOS 推送（原生 App APNs / Safari Web Push 双通道隔离） ====================
  async function subscribeIphonePush() {
    if (isNativeIosApnsBridge()) {
      try {
        showToast('📲 正在向 Apple 申请原生推送令牌...');
        const regRes = await window.__dshNativePush.register();
        if (!regRes || !regRes.ok) {
          const reason = regRes?.error || (regRes?.authorizationStatus === 'denied'
            ? '通知权限已被拒绝：请到 iPhone「设置 → 通知 → PocketAgents」中允许'
            : '未能获取 Apple 推送令牌，请重试');
          showToast('❌ ' + reason);
          void refreshPushStatus(true);
          return;
        }
        const res = await apiFetch('/api/push/apns/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            deviceToken: regRes.deviceToken,
            deviceName: regRes.deviceName || 'iPhone 原生 App (PocketAgents)',
            apnsEnv: regRes.apnsEnv || 'sandbox',
            bundleId: regRes.bundleId || 'vip.agentrun.pocketagents.shell',
            appVersion: regRes.appVersion || '1.1.0',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || ('APNs 令牌上报失败 (HTTP ' + res.status + ')'));
        }
        const configured = Boolean(data?.apnsConfig?.configured);
        showToast(
          configured
            ? '📲 已成功开启 iPhone 原生 APNs 锁屏推送！'
            : '✅ 已拿到并登记 iPhone 推送令牌！在云端配置 Apple .p8 密钥后即可发锁屏推送'
        );
        await fetchState({ silent: true, forceFresh: true });
        void refreshPushStatus(true);
      } catch (err) {
        showToast('❌ 开启原生推送失败: ' + ((err && err.message) || err));
      }
      return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      showToast('当前浏览器不支持 Web Push：iPhone 请用 Safari「添加到主屏幕」后从桌面图标打开');
      return;
    }
    // iOS 只有「添加到主屏幕」的独立 App 才能使用 Web Push（iOS 16.4+）
    if (isIosDevice() && !isStandaloneApp()) {
      showToast('请先用 Safari「分享 → 添加到主屏幕」，再从桌面图标打开本页开启推送');
      return;
    }
    try {
      // 1) 权限请求必须紧跟点击手势，iOS 在 await 之后可能不再弹授权框
      let perm = Notification.permission;
      if (perm !== 'granted' && typeof Notification.requestPermission === 'function') {
        perm = await Notification.requestPermission();
      }
      if (perm !== 'granted') {
        showToast(perm === 'denied'
          ? '通知权限已被拒绝：请到 iPhone「设置 → 通知 → DSH 远控」中改为允许'
          : '未获得通知权限，请重试并在弹窗中点「允许」');
        return;
      }
      // 2) 注册并等待 Service Worker 就绪
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      // 3) 先丢弃旧订阅：服务器重启后 VAPID 密钥会轮换，沿用旧订阅会抛 InvalidStateError
      const oldSub = await reg.pushManager.getSubscription().catch(() => null);
      if (oldSub) await oldSub.unsubscribe().catch(() => { });
      // 4) 取公钥并创建新订阅
      const keyRes = await (await apiFetch('/api/push/vapid-public-key')).json();
      if (!keyRes || !keyRes.publicKey) throw new Error('服务器未返回 VAPID 公钥');
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
      });
      // 5) 上报订阅，并把服务端拒绝的真实原因显示出来
      const res = await apiFetch('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          subscription: sub,
          deviceName: isIosDevice() ? 'iPhone 主屏幕 App' : '浏览器 Web Push',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || ('订阅上报失败 (HTTP ' + res.status + ')'));
      }
      showToast('📲 已成功开启 iPhone 锁屏推送！');
      void refreshPushStatus(true);
      setTimeout(fetchState, 300);
    } catch (err) {
      const detail = (err && err.name ? err.name + ': ' : '') + ((err && err.message) || err);
      console.warn('[DSH push] 开启失败', err);
      let hint = '';
      if (/push service|Registration failed|AbortError|network|Failed to fetch/i.test(detail)) {
        hint = '（连不上推送服务：桌面 Chrome 需能访问 Google FCM，iPhone 请从主屏幕 App 打开）';
      }
      showToast('❌ 开启失败: ' + detail + hint);
    }
  }

  async function sendTestPush() {
    if (isNativeIosApnsBridge()) {
      try {
        await syncNativeApnsTokenToHub();
        const res = await apiFetch('/api/push/apns/test', { method: 'POST', body: JSON.stringify({}) });
        const data = await res.json().catch(() => ({}));
        if (data.configured === false) {
          showToast('🟡 设备令牌已就绪，但云端 Hub 尚未配置 Apple .p8 推送密钥');
          return;
        }
        const total = Number(data.totalDevices || 0);
        const sent = Number(data.sentCount || 0);
        if (!total) {
          showToast('⚠️ 还没有登记原生 App 设备，请先点「开启推送」');
          return;
        }
        if (!sent) {
          const failed = (data.results || []).find(r => r && r.ok === false);
          showToast('⚠️ APNs 测试推送未送达：' + ((failed && (failed.error || failed.reason)) || 'Apple APNs 返回失败'));
          return;
        }
        showToast(`🔔 已发送 Apple 原生 APNs 锁屏通知（${sent}/${total} 台设备）`);
        setTimeout(fetchState, 300);
      } catch (err) {
        showToast('❌ APNs 测试发送失败: ' + ((err && err.message) || err));
      }
      return;
    }
    try {
      // 先确保本机订阅与当前服务端 VAPID 公钥保持同步
      await ensureLocalPushSubscriptionSynced();
      let res = await apiFetch('/api/push/test', { method: 'POST', body: JSON.stringify({}) });
      let data = await res.json().catch(() => ({}));
      let total = Number(data.totalSubscriptions || 0);
      let sent = Number(data.sentCount || 0);
      const firstFail = (data.results || []).find(r => r && r.ok === false);
      // 若因历史密钥轮换导致 VapidPkHashMismatch / 403 / 0 订阅，且本机已授权通知，自动重建订阅并重试一次
      if (
        (!total || (!sent && firstFail && /VapidPkHashMismatch|403|410|404/i.test(String(firstFail.error || firstFail.status || '')))) &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        const reSub = await ensureLocalPushSubscriptionSynced({ forceResubscribe: true });
        if (reSub) {
          res = await apiFetch('/api/push/test', { method: 'POST', body: JSON.stringify({}) });
          data = await res.json().catch(() => ({}));
          total = Number(data.totalSubscriptions || 0);
          sent = Number(data.sentCount || 0);
        }
      }
      if (!total) {
        showToast('⚠️ 还没有设备订阅推送，请先点「开启推送」');
        return;
      }
      if (!sent) {
        const failed = (data.results || []).find(r => r && r.ok === false);
        showToast('⚠️ 测试推送未送达：' + ((failed && (failed.error || ('HTTP ' + failed.status))) || '推送服务返回失败'));
        return;
      }
      showToast(`🔔 已发送测试锁屏通知（${sent}/${total} 台设备）`);
      setTimeout(fetchState, 300);
    } catch (err) {
      showToast('❌ 发送失败: ' + ((err && err.message) || err));
    }
  }

  // ==================== 14. 通用导航与抽屉控制 ====================
  function renderHostSheetList() {
    const hosts = hubState.hosts || [];
    const totalCount = hosts.reduce((acc, h) => acc + ((h.bridgeState?.tasks || []).length), 0);
    const onlineCount = hosts.filter(h => isHostLiveOnline(h)).length;
    const countEl = document.getElementById('hostSheetCountLabel');
    if (countEl) {
      countEl.textContent = `${onlineCount}/${hosts.length} 台设备在线`;
    }
    const list = document.getElementById('hostOptionList');
    if (!list) return;
    list.innerHTML = [
      `<div class="host-option ${currentHostId === 'ALL_HOSTS' ? 'selected' : ''}" onclick="selectHost('ALL_HOSTS')">
          <div>
            <div style="font-weight:700;font-size:15px;color:var(--text);">🌐 全部电脑汇总</div>
            <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">一屏混排查看 ${hosts.length} 台电脑共 ${totalCount} 条会话</div>
          </div>
          <span style="font-size:13px;font-weight:600;color:var(--primary);">${currentHostId === 'ALL_HOSTS' ? '当前视图 ✓' : '切换 ›'}</span>
        </div>`,
      ...hosts.map(h => {
        const live = isHostLiveOnline(h);
        const statusDesc = live
          ? '在线待命'
          : `已离线 (${formatTime(h.lastSeen)})`;
        const feishuTag = h.isFeishuActive ? ' · 🎯 飞书主控' : '';
        return `
          <div class="host-option ${h.hostId === currentHostId ? 'selected' : ''}" style="${live ? '' : 'opacity:0.78;'}" onclick="selectHost('${escJsStr(h.hostId)}')">
            <div>
              <div style="font-weight:700;font-size:15px;color:var(--text);">${live ? '🟢' : '⚪'} ${esc(h.hostName)}</div>
              <div style="font-size:12.5px;color:var(--muted);margin-top:2px;">${(h.bridgeState?.tasks || []).length} 条会话 · ${esc(statusDesc)}${feishuTag}</div>
            </div>
            <span style="font-size:13px;font-weight:600;color:var(--primary);">${h.hostId === currentHostId ? '当前设备 ✓' : '切换 ›'}</span>
          </div>
        `;
      })
    ].join('');
  }

  function openHostSheet() {
    renderHostSheetList();
    openSheet('hostSheet');
  }

  function selectHost(id) {
    currentHostId = id;
    currentProject = 'ALL';
    filePreviewCtrl.setFileProjectCwd('');
    closeSheet('hostSheet');
    renderAll();
  }

  function selectProject(proj) {
    currentProject = proj;
    renderAll();
  }

  function switchTab(tab) {
    if (tab === 'files') {
      if (activeSessionId) {
        void openInChatFileDrawer();
      } else {
        showToast('📂 打开任意会话即可查看项目文件');
      }
      return;
    }
    if (tab === 'settings' && currentTab === 'settings' && settingsPanel.getActiveSubpage() !== 'home') {
      closeSettingsSubpage();
      return;
    }
    if (currentTab === 'settings' && tab !== 'settings' && settingsPanel.getActiveSubpage() !== 'home') {
      closeSettingsSubpage();
    }
    currentTab = tab;
    document.body.classList.toggle('tab-settings-active', currentTab === 'settings');
    document.body.classList.toggle('tab-ai-active', currentTab === 'ai');
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    const tabBtn = document.getElementById('tab-' + tab);
    if (tabBtn) tabBtn.classList.add('active');
    window.dispatchEvent(new CustomEvent('dsh:tab-change', { detail: { tab: currentTab } }));
    renderAll();
  }

  function closeSheet(id) {
    dismissOverlay('sheet:' + id, () => rawCloseSheet(id));
  }

  function onSearchInput() {
    const input = document.getElementById('searchInput');
    searchQuery = input.value;
    document.getElementById('searchClearBtn').style.display = searchQuery ? 'inline-flex' : 'none';
    renderSessionList();
  }

  function clearSearch() {
    const input = document.getElementById('searchInput');
    input.value = '';
    searchQuery = '';
    document.getElementById('searchClearBtn').style.display = 'none';
    renderSessionList();
  }

  async function copyText(text, { successMessage = '📋 已复制到剪贴板', title = '📋 复制内容' } = {}) {
    const value = String(text ?? '');
    if (!value) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        showToast(successMessage);
        return true;
      }
    } catch { }
    // 同步 execCommand('copy') 兜底
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        showToast(successMessage);
        return true;
      }
    } catch { }
    openCopyFallbackSheet(value, title);
    return false;
  }

  function openCopyFallbackSheet(text, title = '📋 复制内容') {
    const titleEl = document.getElementById('copyFallbackTitle');
    if (titleEl) titleEl.textContent = title;
    const ta = document.getElementById('copyFallbackTextarea');
    if (ta) {
      ta.value = String(text ?? '');
    }
    openSheet('copyFallbackSheet');
    setTimeout(() => {
      try {
        ta?.focus();
        ta?.select();
      } catch { }
    }, 80);
  }

  async function retryCopyFromFallbackSheet() {
    const ta = document.getElementById('copyFallbackTextarea');
    const val = ta ? ta.value : '';
    if (!val) return;
    try {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, val.length);
    } catch { }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(val);
        closeSheet('copyFallbackSheet');
        showToast('📋 已复制到剪贴板');
        return;
      } catch { }
    }
    try {
      if (document.execCommand('copy')) {
        closeSheet('copyFallbackSheet');
        showToast('📋 已复制到剪贴板');
        return;
      }
    } catch { }
    showToast('请长按上方选中文本并点「拷贝」');
  }

  function copyCodeText(encoded, successMessage = '📋 已复制到剪贴板') {
    const text = decodeURIComponent(encoded);
    void copyText(text, { successMessage });
  }

  function copyMainFilePreviewContent(hostId) {
    const host = (hubState.hosts || []).find(h => h.hostId === hostId);
    const preview = pinnedMainPreviewByHost[hostId] || host?.lastFilePreview;
    void copyText(String(preview?.content || ''), { successMessage: '📋 已复制到剪贴板' });
  }

  function openTurboGuideSheet() {
    const hosts = hubState.hosts || [];
    const enrollCode = hubState.enrollment?.code || '配对码';
    const body = document.getElementById('turboGuideBody');
    const oneStepCmd = `curl -fsSL ${location.origin}/install.sh | bash -s -- --code ${enrollCode}`;

    body.innerHTML = `
        <div style="background:var(--green-soft);border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:14px;font-size:13px;color:var(--text);line-height:1.5;">
          <strong>🦀 Rust 原生极速引擎 + 双向 SSE 实时流 (dsh-turbo)</strong><br/>
          对 DeepSeek Harness / Antigravity IDE / Codex 本体 <strong>100% 零改动</strong>，通过只读监听日志文件末尾字节与 macOS 原生 CGEvent 按键注入，将延迟从 3~10 秒压至 <strong>&lt;200ms</strong>。
        </div>

        <div class="form-label">1. 已连接电脑极速引擎与权限状态</div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          ${hosts.map(h => {
      const tb = h.bridgeState?.turbo;
      const isTurbo = Boolean(tb?.enabled);
      const axOk = tb ? tb.accessibilityGranted !== false : false;
      return `
              <div style="border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--subtle);">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                  <strong style="font-size:14px;color:var(--text);">${h.online ? '🟢' : '⚪'} ${esc(h.hostName)}</strong>
                  <span style="font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:${isTurbo ? 'var(--green-soft)' : 'var(--amber-soft)'};color:${isTurbo ? 'var(--green)' : 'var(--amber)'};">
                    ${esc(tb?.engineLabel || '🐢 标准轮询模式')}
                  </span>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
                  辅助功能遥控权限：${axOk ? '<span style="color:var(--green);font-weight:600;">✅ 已授权 (支持 1ms 审批点击)</span>' : '<span style="color:var(--amber);font-weight:600;">⚠️ 待开启或待升级</span>'}
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button class="pill-action-btn primary" style="font-size:12px;padding:5px 11px;" onclick="upgradeHostTurbo('${escJsStr(h.hostId)}')">
                    🚀 远程一键升级/刷新极速引擎
                  </button>
                  <button class="pill-action-btn" style="font-size:12px;padding:5px 11px;" onclick="requestHostAxPermission('${escJsStr(h.hostId)}')">
                    🔓 在电脑弹出辅助功能授权框
                  </button>
                </div>
              </div>
            `;
    }).join('') || `<div style="padding:14px;text-align:center;color:var(--muted);font-size:13px;">暂未检测到已接入的电脑</div>`}
        </div>

        <div class="form-label">2. 如何让手机遥控最流畅最快（3 步指南）</div>
        <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:var(--text-secondary);line-height:1.55;margin-bottom:14px;">
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>① 一步命令接入（自动启用 Rust 加速 + 免二次安装）</strong><br/>
            新电脑只需运行一次 <code>./connect-host.sh</code>，脚本会自动寻找系统或 IDE 内置运行时、挂载 <code>dsh-turbo</code> 预编译 Rust 加速模块，并自动弹出 macOS 辅助功能授权框。<br/>
            <button class="pill-action-btn" style="margin-top:6px;font-size:11.5px;padding:4px 10px;" onclick="copyCodeText('${escUriJsStr(oneStepCmd)}')">📋 复制一键满血接入命令</button>
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>② 勾选 macOS「辅助功能」权限</strong><br/>
            若手机点审批时电脑未自动按下回车，点上方「🔓 在电脑弹出辅助功能授权框」，在电脑弹出的「系统设置 → 隐私与安全性 → 辅助功能」中打开开关即可。
          </div>
          <div style="padding:10px 12px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);color:var(--text);">
            <strong>③ iPhone Safari 添加到主屏幕 + 开启锁屏推送</strong><br/>
            在 Safari 点底部「分享 → 添加到主屏幕」，从桌面独立图标打开并开启锁屏推送，获得原生 App 级全屏帧率与锁屏秒级提醒。
          </div>
        </div>
      `;
    openSheet('turboGuideSheet');
  }

  async function requestHostAxPermission(hostId) {
    showToast('🔓 正在电脑端弹出 macOS 辅助功能授权窗口...');
    await dispatchHostCommand(hostId, { type: 'request_ax_permission' });
    setTimeout(fetchState, 400);
    setTimeout(() => {
      if (document.getElementById('turboGuideSheet').classList.contains('open')) openTurboGuideSheet();
    }, 900);
  }

  function dismissChatAgyCliBanner(hostId) {
    if (hostId) dismissedAgyCliBannerHosts.add(hostId);
    const el = document.getElementById('chatAgyCliBanner');
    if (el) {
      el.style.display = 'none';
      el.dataset.agySig = '';
    }
  }

  async function installHostAgyCli(hostId, hostName = '') {
    const label = hostName || hostId;
    const prevHost = (hubState.hosts || []).find(h => h.hostId === hostId);
    const prevInstallError = String(prevHost?.bridgeState?.antigravityStatus?.installError || '').trim();
    const prevStatusUpdatedAt = Number(prevHost?.bridgeState?.antigravityStatus?.updatedAt || 0);
    installingAgyCliMap[hostId] = Date.now();
    lastRenderedSettingsKey = '';
    if (currentTab === 'settings') renderSettingsTab();
    if (activeSessionId) renderActiveChatStage();
    showToast(`⚡ 正在向「${label}」下发官方 agy CLI 安装指令...`);
    let dispatchOk = false;
    try {
      const cmdRes = await dispatchHostCommand(hostId, { type: 'install_agy_cli' });
      if (cmdRes && cmdRes.ok === false) {
        delete installingAgyCliMap[hostId];
        lastRenderedSettingsKey = '';
        if (currentTab === 'settings') renderSettingsTab();
        if (activeSessionId) renderActiveChatStage();
        showToast(`⚠️ 下发安装指令失败：${cmdRes.error || '请刷新重试'}`);
        return;
      }
      dispatchOk = true;
    } catch (err) {
      delete installingAgyCliMap[hostId];
      lastRenderedSettingsKey = '';
      if (currentTab === 'settings') renderSettingsTab();
      if (activeSessionId) renderActiveChatStage();
      showToast(`⚠️ 下发安装指令异常：${(err && err.message) || '网络异常，请重试'}`);
      return;
    }
    if (!dispatchOk) return;
    const startWait = Date.now();
    let seenInstalling = false;
    const pollInstall = async () => {
      await fetchState({ silent: true, forceFresh: true });
      const updatedHost = (hubState.hosts || []).find(h => h.hostId === hostId);
      const st = updatedHost?.bridgeState?.antigravityStatus;
      if (st?.installing) seenInstalling = true;
      const doneResult = (updatedHost?.recentResults || []).find(
        r => (r.type === 'install_agy_cli' || r.type === 'install_agy_cli_done') && Number(r.at || 0) >= startWait - 5000
      );
      if (st && !st.installing) {
        if (st.hasCli) {
          delete installingAgyCliMap[hostId];
          lastRenderedSettingsKey = '';
          if (currentTab === 'settings') renderSettingsTab();
          if (activeSessionId) renderActiveChatStage();
          showToast(
            st.needsCliLogin
              ? `✅ 「${label}」已装好 agy CLI！请在电脑浏览器点一次 Google 登录确认`
              : `✅ 「${label}」已安装官方 agy CLI，ACP 直连通道已启用！`
          );
          return;
        }
        const curErr = String(st.installError || '').trim();
        const isFreshError = Boolean(
          (doneResult && doneResult.ok === false)
          || (curErr && (seenInstalling || Number(st.updatedAt || 0) > prevStatusUpdatedAt || curErr !== prevInstallError))
        );
        if (isFreshError) {
          delete installingAgyCliMap[hostId];
          lastRenderedSettingsKey = '';
          if (currentTab === 'settings') renderSettingsTab();
          if (activeSessionId) renderActiveChatStage();
          showToast(`⚠️ 「${label}」安装失败：${curErr || doneResult?.error || '请检查网络或代理'}`);
          return;
        }
      }
      if (Date.now() - startWait < 180000) {
        setTimeout(pollInstall, 2500);
      } else {
        delete installingAgyCliMap[hostId];
        lastRenderedSettingsKey = '';
        if (currentTab === 'settings') renderSettingsTab();
        if (activeSessionId) renderActiveChatStage();
        showToast(`⏳ 「${label}」后台安装耗时较长，请稍后刷新查看结果`);
      }
    };
    setTimeout(pollInstall, 3000);
  }

  async function loginHostAgyCli(hostId, hostName = '') {
    const label = hostName || hostId;
    showToast(`🔑 正在「${label}」打开官方 agy 登录授权页，请在电脑确认 Google 登录...`);
    try {
      await dispatchHostCommand(hostId, { type: 'login_agy_cli' });
    } catch { }
    setTimeout(() => fetchState({ silent: true, forceFresh: true }), 2500);
    setTimeout(() => fetchState({ silent: true, forceFresh: true }), 8000);
  }

  async function upgradeHostTurbo(hostId, hostName = '') {
    const label = hostName || hostId;
    upgradingHostMap[hostId] = Date.now();
    lastRenderedSettingsKey = '';
    if (currentTab === 'settings') renderSettingsTab();
    if (activeSessionId) renderActiveChatStage();
    showToast(`🚀 正在为「${label}」拉取最新代码并自动热重启守护进程...`);
    try {
      await dispatchHostCommand(hostId, { type: 'upgrade_turbo' });
    } catch { }
    const startWait = Date.now();
    const pollUpgrade = async () => {
      await fetchState({ silent: true, forceFresh: true });
      const targetVer = String(hubState.build?.version || hubState.version || '0.5.1').trim();
      const updatedHost = (hubState.hosts || []).find(h => h.hostId === hostId);
      const curVer = String(updatedHost?.bridgeState?.agentVersion || '').trim();
      if (curVer && compareSemver(curVer, targetVer) >= 0) {
        delete upgradingHostMap[hostId];
        lastRenderedSettingsKey = '';
        if (currentTab === 'settings') renderSettingsTab();
        if (activeSessionId) renderActiveChatStage();
        if (document.getElementById('turboGuideSheet')?.classList.contains('open')) openTurboGuideSheet();
        showToast(`✅ 电脑「${label}」已升级至最新版本 v${targetVer}！`);
        return;
      }
      if (Date.now() - startWait < 45000) {
        setTimeout(pollUpgrade, 1500);
      } else {
        delete upgradingHostMap[hostId];
        lastRenderedSettingsKey = '';
        if (currentTab === 'settings') renderSettingsTab();
        if (activeSessionId) renderActiveChatStage();
        if (document.getElementById('turboGuideSheet')?.classList.contains('open')) openTurboGuideSheet();
      }
    };
    setTimeout(pollUpgrade, 2000);
  }

  // ==================== 15. 手势返回 / 浮层历史栈（体验增强） ====================
  // 打开二级页面或抽屉时写入一条 history，使系统返回键、Safari 侧滑、
  // 手势右滑都能「退回上一层」，而不是直接退出整个网页。
  let lastSheetDragEndAt = 0;

  function setFileSheetExpanded(expanded) {
    const panel = document.querySelector('#inChatFileSheet .sheet-panel');
    if (!panel) return;
    const isExp = Boolean(expanded);
    panel.classList.toggle('sheet-expanded', isExp);
    const btn = document.getElementById('inChatFileExpandBtn');
    if (btn) {
      btn.textContent = isExp ? '⤡' : '⤢';
      const rawLabel = isExp ? '收起高度' : '展开显示更多';
      const label = langPref === 'en' ? translateZhStringToEn(rawLabel) : rawLabel;
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
  }

  function toggleFileSheetExpanded() {
    if (Date.now() - lastSheetDragEndAt < 260) return;
    const panel = document.querySelector('#inChatFileSheet .sheet-panel');
    if (!panel) return;
    setFileSheetExpanded(!panel.classList.contains('sheet-expanded'));
  }

  function rawCloseSheet(id) {
    if (id === 'newTaskSheet') stopVoiceInput();
    document.getElementById(id)?.classList.remove('open');
    if (id === 'inChatFileSheet') {
      document.body.classList.remove('mobile-file-open');
      filePreviewCtrl.clearDrawerChangedFiles();
      setFileSheetExpanded(false);
    }
  }

  // 同一种浮层只登记一次：重复打开（例如刷新抽屉内容）不应多压一条历史
  function trackOverlay(kind, closeFn) {
    if (overlayStack.some(item => item.kind === kind)) return;
    overlayStack.push({ kind, closeFn });
    try {
      // 记录层级，返回时按层级逐层关闭（同时兼容浏览器前进/后退）
      history.pushState({ __dshOverlay: kind, __dshDepth: overlayStack.length }, '');
    } catch {
      // 某些 WebView 禁止 pushState，降级为纯手势关闭
    }
  }

  function openSheet(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('open');
    applyLangToDom(el, langPref);
    trackOverlay('sheet:' + id, () => rawCloseSheet(id));
  }

  function dismissOverlay(kind, fallbackClose) {
    const index = overlayStack.map(item => item.kind).lastIndexOf(kind);
    const entry = index >= 0 ? overlayStack.splice(index, 1)[0] : null;
    if (entry) entry.closeFn();
    else if (typeof fallbackClose === 'function') fallbackClose();
    // 关闭时同步回退历史，避免用户下次按返回键时出现「空按一次」
    if (entry && history.state && history.state.__dshOverlay) {
      suppressPopstateCount += 1;
      try { history.back(); } catch { suppressPopstateCount = Math.max(0, suppressPopstateCount - 1); }
    }
  }

  window.addEventListener('popstate', () => {
    if (suppressPopstateCount > 0) {
      suppressPopstateCount -= 1;
      return;
    }
    // 以历史状态里的层级为准：后退一层就关一层，前进（层级变深）时保持现状
    const state = history.state || null;
    const targetDepth = state && typeof state.__dshDepth === 'number' ? state.__dshDepth : 0;
    while (overlayStack.length > targetDepth) {
      const entry = overlayStack.pop();
      if (entry) entry.closeFn();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || overlayStack.length === 0) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    event.preventDefault();
    const top = overlayStack[overlayStack.length - 1];
    dismissOverlay(top.kind, top.closeFn);
  });

  function setupChatSwipeBack() {
    const chat = document.getElementById('chatFullscreen');
    if (!chat) return;
    let tracking = false;
    let decided = null;
    let startX = 0;
    let startY = 0;
    let startRelX = 0;
    let lastX = 0;
    let lastY = 0;
    let startedAt = 0;
    let width = 0;
    let originTarget = null;
    let lastHandledMoveEvt = null;
    let lastHandledEndEvt = null;

    const resetChatStyle = () => {
      chat.style.transition = '';
      chat.style.transform = '';
      chat.style.willChange = '';
      chat.style.boxShadow = '';
    };

    const flushDeferredChatRender = () => {
      chatNavCtrl.setChatTouchDownAt(0);
      if (chatNavCtrl.getPendingChatRenderAfterTouch() && activeSessionId) {
        chatNavCtrl.setPendingChatRenderAfterTouch(false);
        renderActiveChatStage();
      }
    };

    const isInteractiveSwipeExcluded = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(
        target.closest(
          'textarea, input, select, video, audio, #wechatHoldTalkBtn, #wechatHoldBtn, #wechatVoiceOverlay, [data-no-back-swipe]'
        )
      );
    };

    // 仅真正内部横向滚动容器（如宽 <pre> 代码块或宽表格）在仍有向左回滚余量时让出手势；
    // 贴近屏幕最左边缘（28px 内）起手始终优先响应返回手势，且绝不把 #chatMessages 本身误判为横向滚动区！
    const canScrollHorizontally = (target, dx) => {
      if (startRelX <= 28) return false;
      let node = target;
      while (node && node !== chat && node.id !== 'chatMessages' && node.nodeType === 1) {
        const overflowX = window.getComputedStyle(node).overflowX;
        if (/(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth + 8) {
          if (dx > 0 && node.scrollLeft > 2) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const detachOriginListeners = () => {
      if (!originTarget || originTarget === window || typeof originTarget.removeEventListener !== 'function') {
        originTarget = null;
        return;
      }
      try {
        originTarget.removeEventListener('touchmove', onMove);
        originTarget.removeEventListener('touchend', finishSwipe);
        originTarget.removeEventListener('touchcancel', finishSwipe);
      } catch { }
      originTarget = null;
    };

    const onMove = (event) => {
      if (!tracking) return;
      if (event === lastHandledMoveEvt) return;
      lastHandledMoveEvt = event;
      if (!event.touches || event.touches.length !== 1) {
        tracking = false;
        decided = null;
        detachOriginListeners();
        resetChatStyle();
        flushDeferredChatRender();
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (decided === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        // 长按超过 400ms 后才移动说明用户在触发系统文字选中或长按存图，不抢手势
        if (Date.now() - startedAt > 400) {
          tracking = false;
          detachOriginListeners();
          flushDeferredChatRender();
          return;
        }
        // 仅允许从页面左侧向右滑返回；向左滑或纵向滚动立即放行
        if (dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
          tracking = false;
          detachOriginListeners();
          flushDeferredChatRender();
          return;
        }
        if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
          if (canScrollHorizontally(originTarget || event.target, dx)) {
            tracking = false;
            detachOriginListeners();
            flushDeferredChatRender();
            return;
          }
          decided = true;
          chat.style.transition = 'none';
          chat.style.willChange = 'transform';
        } else if (Math.hypot(dx, dy) > 26) {
          tracking = false;
          detachOriginListeners();
          flushDeferredChatRender();
          return;
        } else {
          return;
        }
      }
      const clampedX = Math.max(0, Math.min(dx, width));
      if (event.cancelable) event.preventDefault();
      chat.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      chat.style.boxShadow = clampedX > 0 ? '-10px 0 30px rgba(15, 23, 42, 0.16)' : '';
    };

    const finishSwipe = (event) => {
      if (event && event === lastHandledEndEvt) return;
      lastHandledEndEvt = event || null;
      if (!tracking) {
        if (chatNavCtrl.getChatTouchDownAt() > 0) flushDeferredChatRender();
        return;
      }
      tracking = false;
      detachOriginListeners();
      const wasDecided = decided === true;
      decided = null;
      if (!wasDecided) {
        flushDeferredChatRender();
        return;
      }
      const effDx = Math.max(0, lastX - startX);
      const absDy = Math.abs(lastY - startY);
      const durationMs = Math.max(1, Date.now() - startedAt);
      const velocity = effDx / durationMs;
      const distThreshold = Math.min(Math.max(60, width * 0.17), 115);
      const dismiss =
        absDy <= effDx * 1.15 &&
        (effDx >= distThreshold ||
          (effDx >= 30 && velocity >= 0.3) ||
          shouldDismissHorizontalSwipe({ dx: effDx, dy: absDy, width, durationMs }));
      if (dismiss) {
        chatNavCtrl.setChatTouchDownAt(0);
        chatNavCtrl.setPendingChatRenderAfterTouch(false);
        resetChatStyle();
        closeMobileChat();
      } else {
        chat.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        chat.style.transform = 'translate3d(0px, 0, 0)';
        setTimeout(() => {
          resetChatStyle();
          flushDeferredChatRender();
        }, 230);
      }
    };

    chat.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) return;
      if (!document.body.classList.contains('mobile-chat-open')) return;
      if (isDesktopSplitLayout()) return;
      if (document.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      startedAt = Date.now();
      chatNavCtrl.setChatTouchDownAt(startedAt);
      if (isInteractiveSwipeExcluded(event.target)) return;
      detachOriginListeners();
      const touch = event.touches[0];
      const rect = chat.getBoundingClientRect();
      width = chat.offsetWidth || rect.width || window.innerWidth || 375;
      startRelX = touch.clientX - rect.left;
      // 仅限页面左侧边缘带起手才启用右滑返回会话列表，正文中间及右侧滑动绝不误触后退
      if (!isWithinLeftSwipeBackZone(startRelX, width)) return;
      tracking = true;
      decided = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      originTarget = event.target;
      if (
        originTarget &&
        originTarget !== window &&
        originTarget !== chat &&
        typeof originTarget.addEventListener === 'function'
      ) {
        try {
          originTarget.addEventListener('touchmove', onMove, { passive: false });
          originTarget.addEventListener('touchend', finishSwipe);
          originTarget.addEventListener('touchcancel', finishSwipe);
        } catch { }
      }
    }, { passive: true });

    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', finishSwipe);
    window.addEventListener('touchcancel', finishSwipe);
  }

  function setupSettingsSubpageSwipeBack() {
    const vp = document.getElementById('mainViewport');
    if (!vp) return;
    let tracking = false;
    let decided = null;
    let startX = 0;
    let startY = 0;
    let startRelX = 0;
    let lastX = 0;
    let lastY = 0;
    let startedAt = 0;
    let width = 0;
    let activePageEl = null;
    let originTarget = null;
    let lastHandledMoveEvt = null;
    let lastHandledEndEvt = null;

    const resetPageStyle = (el = activePageEl) => {
      if (!el) return;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
      el.style.boxShadow = '';
    };

    const isInteractiveExcluded = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(target.closest('textarea, input, select, video, audio, [data-no-back-swipe]'));
    };

    const canScrollHorizontally = (target, dx) => {
      if (startRelX <= 28) return false;
      let node = target;
      while (node && node !== vp && node.nodeType === 1) {
        const overflowX = window.getComputedStyle(node).overflowX;
        if (/(auto|scroll)/.test(overflowX) && node.scrollWidth > node.clientWidth + 8) {
          if (dx > 0 && node.scrollLeft > 2) return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const detachOriginListeners = () => {
      if (!originTarget || originTarget === window || typeof originTarget.removeEventListener !== 'function') {
        originTarget = null;
        return;
      }
      try {
        originTarget.removeEventListener('touchmove', onMove);
        originTarget.removeEventListener('touchend', finishSwipe);
        originTarget.removeEventListener('touchcancel', finishSwipe);
      } catch { }
      originTarget = null;
    };

    const onMove = (event) => {
      if (!tracking || !activePageEl) return;
      if (event === lastHandledMoveEvt) return;
      lastHandledMoveEvt = event;
      if (!event.touches || event.touches.length !== 1) {
        tracking = false;
        decided = null;
        detachOriginListeners();
        resetPageStyle();
        activePageEl = null;
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      if (decided === null) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (Date.now() - startedAt > 400) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        }
        if (dx <= -8 || (Math.abs(dy) >= 12 && Math.abs(dy) > Math.abs(dx) * 1.12)) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        }
        if (dx >= 10 && dx >= Math.abs(dy) * 1.1) {
          if (canScrollHorizontally(originTarget || event.target, dx)) {
            tracking = false;
            detachOriginListeners();
            activePageEl = null;
            return;
          }
          decided = true;
          activePageEl.style.transition = 'none';
          activePageEl.style.willChange = 'transform';
        } else if (Math.hypot(dx, dy) > 26) {
          tracking = false;
          detachOriginListeners();
          activePageEl = null;
          return;
        } else {
          return;
        }
      }
      const clampedX = Math.max(0, Math.min(dx, width));
      if (event.cancelable) event.preventDefault();
      activePageEl.style.transform = `translate3d(${clampedX}px, 0, 0)`;
      activePageEl.style.boxShadow = clampedX > 0 ? '-10px 0 28px rgba(15, 23, 42, 0.14)' : '';
    };

    const finishSwipe = (event) => {
      if (event && event === lastHandledEndEvt) return;
      lastHandledEndEvt = event || null;
      if (!tracking) return;
      tracking = false;
      detachOriginListeners();
      const pageEl = activePageEl;
      activePageEl = null;
      const wasDecided = decided === true;
      decided = null;
      if (!wasDecided || !pageEl) return;

      const effDx = Math.max(0, lastX - startX);
      const absDy = Math.abs(lastY - startY);
      const durationMs = Math.max(1, Date.now() - startedAt);
      const velocity = effDx / durationMs;
      const distThreshold = Math.min(Math.max(60, width * 0.17), 115);
      const dismiss =
        absDy <= effDx * 1.15 &&
        (effDx >= distThreshold ||
          (effDx >= 30 && velocity >= 0.3) ||
          shouldDismissHorizontalSwipe({ dx: effDx, dy: absDy, width, durationMs }));
      if (dismiss) {
        pageEl.style.transition = 'transform 0.14s cubic-bezier(0.22, 1, 0.36, 1)';
        pageEl.style.transform = `translate3d(${width}px, 0, 0)`;
        setTimeout(() => {
          resetPageStyle(pageEl);
          closeSettingsSubpage();
        }, 145);
      } else {
        pageEl.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        pageEl.style.transform = 'translate3d(0px, 0, 0)';
        setTimeout(() => {
          resetPageStyle(pageEl);
        }, 230);
      }
    };

    vp.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) return;
      if (currentTab !== 'settings' || settingsPanel.getActiveSubpage() === 'home') return;
      if (document.body.classList.contains('mobile-chat-open')) return;
      if (document.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      if (isInteractiveExcluded(event.target)) return;
      const pageEl = vp.querySelector('.ios-subpage-wrap');
      if (!pageEl) return;
      detachOriginListeners();
      const touch = event.touches[0];
      const rect = vp.getBoundingClientRect();
      width = vp.offsetWidth || rect.width || window.innerWidth || 375;
      startRelX = touch.clientX - rect.left;
      if (!isWithinLeftSwipeBackZone(startRelX, width)) return;
      startedAt = Date.now();
      tracking = true;
      decided = null;
      activePageEl = pageEl;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      originTarget = event.target;
      if (
        originTarget &&
        originTarget !== window &&
        originTarget !== vp &&
        typeof originTarget.addEventListener === 'function'
      ) {
        try {
          originTarget.addEventListener('touchmove', onMove, { passive: false });
          originTarget.addEventListener('touchend', finishSwipe);
          originTarget.addEventListener('touchcancel', finishSwipe);
        } catch { }
      }
    }, { passive: true });

    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', finishSwipe);
    window.addEventListener('touchcancel', finishSwipe);
  }

  function setupSheetSwipeDismiss() {
    document.querySelectorAll('.sheet-backdrop').forEach(backdrop => {
      const panel = backdrop.querySelector('.sheet-panel');
      if (!panel) return;
      const expandable = panel.dataset.expandable === '1' || backdrop.id === 'inChatFileSheet';
      let tracking = false;
      let startX = 0;
      let startY = 0;
      let lastX = 0;
      let lastY = 0;
      let startedAt = 0;
      let dragMode = null; // 'expand' | 'dismiss'
      let startExpanded = false;
      let startH = 0;
      let defaultH = 0;
      let expandedH = 0;

      const resetPanelStyle = () => {
        panel.style.transition = '';
        panel.style.transform = '';
        panel.style.height = '';
        panel.style.willChange = '';
      };

      // 抽屉内部若有自己滚动的列表（如文件速览），列表已滚过时不要误触发下拉关闭
      const hasScrolledInner = (target) => {
        let node = target;
        while (node && node !== panel && node.nodeType === 1) {
          const overflowY = window.getComputedStyle(node).overflowY;
          if (/(auto|scroll)/.test(overflowY) && node.scrollTop > 0) return true;
          node = node.parentElement;
        }
        return false;
      };

      let decided = false;

      panel.addEventListener('touchstart', (event) => {
        if (event.touches.length !== 1) return;
        const onChromeHandle = Boolean(
          expandable &&
          event.target &&
          typeof event.target.closest === 'function' &&
          event.target.closest('.sheet-drag-zone, .sheet-handle, .sheet-title, .breadcrumbs-bar')
        );
        // 绝不拦截图片、视频、HTML 预览或代码区域上的手势，保证手机长按保存图片与双指缩放 100% 可用
        if (
          !onChromeHandle &&
          event.target &&
          typeof event.target.closest === 'function' &&
          event.target.closest('img, video, iframe, pre, code, .file-preview-body')
        ) {
          tracking = false;
          decided = false;
          dragMode = null;
          return;
        }
        if (!onChromeHandle && (panel.scrollTop > 0 || hasScrolledInner(event.target))) return;
        const touch = event.touches[0];
        tracking = true;
        decided = false;
        dragMode = null;
        startX = touch.clientX;
        startY = touch.clientY;
        lastX = startX;
        lastY = startY;
        startedAt = Date.now();
        if (expandable) {
          const vh = window.innerHeight || document.documentElement.clientHeight || 800;
          const safeTop = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
          defaultH = Math.round(vh * 0.80);
          expandedH = Math.max(defaultH + 40, Math.round(vh * 0.97 - safeTop));
          startExpanded = panel.classList.contains('sheet-expanded');
          startH = Math.round(panel.getBoundingClientRect().height) || (startExpanded ? expandedH : defaultH);
        }
      }, { passive: true });

      panel.addEventListener('touchmove', (event) => {
        if (!tracking) return;
        const touch = event.touches[0];
        const dy = touch.clientY - startY;
        const dx = touch.clientX - startX;
        lastX = touch.clientX;
        lastY = touch.clientY;
        if (!decided) {
          const threshold = expandable ? 10 : 14;
          if (Math.abs(dy) < threshold && Math.abs(dx) < threshold) return;
          if (Math.abs(dx) > Math.abs(dy) * 1.15) {
            tracking = false;
            return;
          }
          if (dy < 0) {
            if (!expandable) {
              tracking = false;
              return;
            }
            dragMode = 'expand';
            decided = true;
            panel.style.transition = 'none';
            panel.style.willChange = 'height';
          } else {
            dragMode = expandable && startExpanded ? 'expand' : 'dismiss';
            decided = true;
            panel.style.transition = 'none';
            panel.style.willChange = dragMode === 'expand' ? 'height, transform' : 'transform';
          }
        }
        if (dragMode === 'expand') {
          if (event.cancelable) event.preventDefault();
          const rawNextH = startH - dy;
          if (rawNextH >= defaultH) {
            const clampedH = Math.min(expandedH, rawNextH);
            panel.style.height = `${clampedH}px`;
            panel.style.transform = '';
          } else {
            const overflowDown = defaultH - rawNextH;
            panel.style.height = `${defaultH}px`;
            panel.style.transform = `translateY(${overflowDown}px)`;
          }
          return;
        }
        if (dy <= 0) return;
        if (event.cancelable) event.preventDefault();
        panel.style.transform = `translateY(${dy}px)`;
      }, { passive: false });

      const finishSwipe = () => {
        if (!tracking) return;
        const wasDecided = decided;
        const mode = dragMode;
        tracking = false;
        decided = false;
        dragMode = null;
        if (!wasDecided) return;
        const dy = lastY - startY;
        const dx = lastX - startX;
        const durationMs = Math.max(1, Date.now() - startedAt);
        const vy = dy / durationMs;

        if (mode === 'expand') {
          lastSheetDragEndAt = Date.now();
          if (!startExpanded) {
            const shouldExpand = dy <= -32 || vy <= -0.28;
            panel.style.transition = '';
            panel.style.height = '';
            panel.style.transform = '';
            panel.style.willChange = '';
            setFileSheetExpanded(shouldExpand);
            return;
          }
          const rawEndH = startH - dy;
          const overflowDown = Math.max(0, defaultH - rawEndH);
          const shouldDismiss = overflowDown >= 110 || (dy >= 230 && vy >= 0.72);
          if (shouldDismiss) {
            panel.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
            panel.style.transform = `translateY(${panel.offsetHeight || 600}px)`;
            setTimeout(() => {
              closeSheet(backdrop.id);
              resetPanelStyle();
            }, 190);
            return;
          }
          const shouldCollapse = dy >= 36 || vy >= 0.30;
          panel.style.transition = '';
          panel.style.height = '';
          panel.style.transform = '';
          panel.style.willChange = '';
          setFileSheetExpanded(!shouldCollapse);
          return;
        }

        const downDy = Math.max(0, dy);
        const dismiss = shouldDismissVerticalSwipe({
          dy: downDy,
          dx,
          height: panel.offsetHeight,
          durationMs,
        });
        panel.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
        if (dismiss) {
          panel.style.transform = `translateY(${panel.offsetHeight || 600}px)`;
          setTimeout(() => {
            closeSheet(backdrop.id);
            resetPanelStyle();
          }, 190);
        } else {
          panel.style.transform = 'translateY(0)';
          setTimeout(resetPanelStyle, 220);
        }
      };

      panel.addEventListener('touchend', finishSwipe);
      panel.addEventListener('touchcancel', finishSwipe);
    });
  }

  // iOS「添加到主屏幕」独立全屏模式（Web.app）会屏蔽 Safari 原生 <img> 长按菜单：
  // 在按住期间（450ms）后台预热 File 对象，手指松开瞬间借 touchend 瞬态激活直接弹出系统「存储图像 / 隔空投送」面板！
  function setupStandaloneImageLongPressSave() {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    let holdImg = null;
    let holdStartX = 0;
    let holdStartY = 0;
    let holdReady = false;
    let holdTimer = null;
    let readyFile = null;
    let holdFileName = 'image.png';

    const inferImgMime = (name) =>
      /\.jpe?g$/i.test(name)
        ? 'image/jpeg'
        : /\.webp$/i.test(name)
          ? 'image/webp'
          : /\.gif$/i.test(name)
            ? 'image/gif'
            : 'image/png';

    const buildCanvasFallbackFile = (imgEl, safeName) =>
      new Promise(resolve => {
        try {
          const w = imgEl.naturalWidth || imgEl.width || 0;
          const h = imgEl.naturalHeight || imgEl.height || 0;
          if (!w || !h) return resolve(null);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(null);
          ctx.drawImage(imgEl, 0, 0, w, h);
          const mime = inferImgMime(safeName);
          canvas.toBlob(
            blob => {
              canvas.width = 0;
              canvas.height = 0;
              if (!blob) return resolve(null);
              resolve(new File([blob], safeName, { type: mime }));
            },
            mime,
            0.95
          );
        } catch {
          resolve(null);
        }
      });

    const prefetchShareableImageFile = async (imgEl, safeName) => {
      const rawUrl = imgEl.getAttribute('data-download-url') || imgEl.currentSrc || imgEl.src || '';
      if (!rawUrl) return null;
      try {
        const token = getToken();
        const isData = rawUrl.startsWith('data:');
        const resp = isData
          ? await fetch(rawUrl)
          : await fetch(rawUrl, { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (resp.ok) {
          const blob = await resp.blob();
          const mime = (blob.type && blob.type.startsWith('image/')) ? blob.type : inferImgMime(safeName);
          return new File([blob], safeName, { type: mime });
        }
      } catch { }
      return buildCanvasFallbackFile(imgEl, safeName);
    };

    const cleanupHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (holdImg) {
        holdImg.style.transform = '';
      }
      holdImg = null;
      holdReady = false;
      readyFile = null;
    };

    document.addEventListener('touchstart', (event) => {
      if (!isStandaloneApp() || event.touches.length !== 1) return;
      if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
      const target = event.target;
      const img =
        target && typeof target.closest === 'function'
          ? target.closest('img.saveable-preview-img, img.md-inline-img')
          : null;
      if (!img) return;
      cleanupHold();
      const t = event.touches[0];
      holdImg = img;
      holdStartX = t.clientX;
      holdStartY = t.clientY;
      const rawName =
        img.getAttribute('data-file-name') ||
        img.getAttribute('alt') ||
        (img.src && !img.src.startsWith('data:') ? img.src.split('?')[0].split('/').pop() : '') ||
        'image.png';
      holdFileName = /\.(png|jpe?g|webp|gif)$/i.test(rawName) ? rawName : `${rawName}.png`;

      void prefetchShareableImageFile(img, holdFileName).then(file => {
        if (holdImg === img && file) {
          readyFile = file;
        }
      });

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!holdImg) return;
        holdReady = true;
        holdImg.style.transition = 'transform 0.14s ease';
        holdImg.style.transform = 'scale(0.975)';
        try { navigator.vibrate?.(12); } catch { }
        showToast('📥 松开手指即可保存或分享图片');
      }, 450);
    }, { passive: true });

    document.addEventListener('touchmove', (event) => {
      if (!holdImg) return;
      if (event.touches.length !== 1) {
        cleanupHold();
        return;
      }
      const t = event.touches[0];
      if (Math.hypot(t.clientX - holdStartX, t.clientY - holdStartY) > 12) {
        cleanupHold();
      }
    }, { passive: true });

    document.addEventListener('touchend', (event) => {
      if (!holdImg) return;
      const wasReady = holdReady;
      const fileToShare = readyFile;
      const nameToShare = holdFileName;
      const targetImg = holdImg;
      cleanupHold();
      if (!wasReady) return;
      if (event.cancelable) {
        try { event.preventDefault(); } catch { }
      }
      const openShare = async (f) => {
        if (!f) return;
        if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [f] })) return;
        try {
          await navigator.share({ files: [f], title: nameToShare });
        } catch { }
      };
      if (fileToShare) {
        void openShare(fileToShare);
      } else {
        void buildCanvasFallbackFile(targetImg, nameToShare).then(openShare);
      }
    }, { passive: false });

    document.addEventListener('touchcancel', cleanupHold, { passive: true });
  }

  function maybeShowSwipeHint() {
    if (!('ontouchstart' in window)) return;
    try {
      if (localStorage.getItem('dsh_swipe_hint_v1')) return;
      localStorage.setItem('dsh_swipe_hint_v1', '1');
    } catch {
      return;
    }
    setTimeout(() => showToast('💡 提示：从屏幕左侧向右滑动即可返回会话列表'), 600);
  }

  async function forceHardUpgradeReload() {
    showToast(langPref === 'en' ? '🚀 Clearing cache & loading latest version…' : '🚀 正在清理旧缓存并拉取最新版本…');
    try {
      sessionStorage.removeItem('dsh_reloaded_ui_build');
    } catch { }
    try {
      if (typeof caches !== 'undefined' && caches && typeof caches.keys === 'function') {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch { }
    try {
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.update().catch(() => { })));
      }
    } catch { }
    reloadWithFreshAppShell('');
  }

  function setupMainViewportPullRefresh() {
    const vp = document.getElementById('mainViewport');
    const slot = document.getElementById('pullRefreshSlot');
    const pill = document.getElementById('pullRefreshPill');
    const label = document.getElementById('pullRefreshLabel');
    if (!vp || !slot || !pill || !label) return;

    const PULL_START_DY = 32; // 前 32px 防误触死区：轻触或微滑完全不弹出提示槽
    const STAGE1_DY = 155;    // 第一段（同步状态）：需明显下拉 155px（原 58px 的 2.7 倍）
    const STAGE2_DY = 285;    // 第二段（清缓存强制重刷整个前端）：需使劲拉到底 285px（原 128px 的 2.2 倍）
    let tracking = false;
    let pulling = false;
    let startX = 0;
    let startY = 0;
    let currentDy = 0;
    let lastStage = 0;

    const collapseSlot = () => {
      slot.style.transition = 'height 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
      slot.style.height = '0px';
      slot.classList.remove('active');
      pill.classList.remove('stage-1', 'stage-2');
      lastStage = 0;
    };

    vp.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) return;
      if (vp.scrollTop > 0.5) return;
      if (document.body.classList.contains('mobile-chat-open')) return;
      if (document.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return;
      const t = event.touches[0];
      tracking = true;
      pulling = false;
      startX = t.clientX;
      startY = t.clientY;
      currentDy = 0;
      lastStage = 0;
    }, { passive: true });

    vp.addEventListener('touchmove', (event) => {
      if (!tracking) return;
      if (event.touches.length !== 1) {
        tracking = false;
        if (pulling) collapseSlot();
        return;
      }
      const t = event.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (!pulling) {
        if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
        if (dy <= 0 || vp.scrollTop > 0.5 || Math.abs(dy) < Math.abs(dx) * 1.35) {
          tracking = false;
          return;
        }
        if (dy < PULL_START_DY) {
          return;
        }
        pulling = true;
        slot.style.transition = 'none';
        slot.classList.add('active');
      }
      currentDy = Math.max(0, dy);
      if (currentDy > PULL_START_DY && event.cancelable) {
        event.preventDefault();
      }
      const effDy = Math.max(0, currentDy - PULL_START_DY);
      const visualH = Math.min(96, Math.round(Math.pow(effDy, 0.72) * 1.8));
      slot.style.height = `${visualH}px`;

      const en = langPref === 'en';
      const nextStage = currentDy >= STAGE2_DY ? 2 : currentDy >= STAGE1_DY ? 1 : 0;
      if (nextStage !== lastStage) {
        if (nextStage === 1 && lastStage === 0) {
          try { navigator.vibrate?.(10); } catch { }
        } else if (nextStage === 2) {
          try { navigator.vibrate?.([16, 28, 22]); } catch { }
        }
        lastStage = nextStage;
      }
      pill.classList.toggle('stage-1', nextStage === 1);
      pill.classList.toggle('stage-2', nextStage === 2);
      if (nextStage === 2) {
        label.textContent = en
          ? '⚡ Ready! Release to force-update app'
          : '⚡ 已拉满！松手强制更新前端（清缓存重载）';
      } else if (nextStage === 1) {
        const pct = Math.min(
          99,
          Math.max(1, Math.round(((currentDy - STAGE1_DY) / (STAGE2_DY - STAGE1_DY)) * 100))
        );
        label.textContent = en
          ? `↻ Release to sync · Pull harder to update (${pct}%)`
          : `↻ 松手同步状态 · 继续深拉重刷版本 (${pct}%)`;
      } else {
        label.textContent = en
          ? '↓ Keep pulling to refresh…'
          : '↓ 继续向下拉刷新状态…';
      }
    }, { passive: false });

    const finishPull = () => {
      if (!tracking) return;
      tracking = false;
      if (!pulling) return;
      pulling = false;
      const en = langPref === 'en';
      if (currentDy >= STAGE2_DY) {
        slot.style.transition = 'height 0.16s ease';
        slot.style.height = '48px';
        label.textContent = en ? '🚀 Updating to latest build…' : '🚀 正在清理缓存并加载最新版…';
        void forceHardUpgradeReload();
        return;
      }
      if (currentDy >= STAGE1_DY) {
        slot.style.transition = 'height 0.16s ease';
        slot.style.height = '42px';
        label.textContent = en ? '↻ Syncing latest sessions…' : '↻ 正在同步最新状态…';
        try {
          navigator.serviceWorker?.getRegistration?.().then(r => r?.update?.()).catch(() => { });
        } catch { }
        if (!syncEngine.isSseConnected()) connectSSE();
        void fetchState({ silent: true, forceFresh: true }).finally(() => {
          label.textContent = en ? '✅ Synced' : '✅ 已同步最新状态';
          setTimeout(collapseSlot, 360);
        });
        return;
      }
      collapseSlot();
    };

    vp.addEventListener('touchend', finishPull);
    vp.addEventListener('touchcancel', finishPull);
  }

  function setupOverlayGestures() {
    setupChatSwipeBack();
    setupSettingsSubpageSwipeBack();
    setupSheetSwipeDismiss();
    setupStandaloneImageLongPressSave();
    setupMainViewportPullRefresh();
  }

  // ==================== 15b. 「添加到主屏幕」提示 ====================
  // iOS 只有从主屏幕图标打开时才允许 Web Push，普通 Safari 标签页收不到锁屏通知。
  function setupInstallHint() {
    const el = document.getElementById('installHint');
    if (!el) return;
    let dismissed = true;
    try { dismissed = localStorage.getItem('dsh_a2hs_dismissed_v1') === '1'; } catch { }
    const show = shouldShowInstallHint({
      isIos: isIosDeviceForHint(),
      isStandalone: isStandaloneForHint(),
      dismissed,
    });
    if (!show) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    // 别一进页面就盖住列表，缓一下再出现
    setTimeout(() => { el.classList.add('show'); }, 1200);
  }

  function dismissInstallHint() {
    try { localStorage.setItem('dsh_a2hs_dismissed_v1', '1'); } catch { }
    const el = document.getElementById('installHint');
    if (el) {
      el.classList.remove('show');
      el.style.display = 'none';
    }
  }

  // ==================== 16. SSE 实时流与轮询同步 ====================
  // 返回 { ok, unauthorized?, error? }：调用方（尤其是登录）需要知道失败原因，
  // 不能再把所有异常吞掉，否则「密码错了」会被误报成「解锁成功」。
  // preservePreviewUiState 已抽离至 media/file-preview-controller.js

  function tryOpenDeepLinkTarget({ hostId, agentId } = {}) {
    const targetTaskId = String(agentId || '').trim();
    const targetHostId = String(hostId || '').trim();
    if (targetHostId && (hubState.hosts || []).some(h => h.hostId === targetHostId)) {
      if (currentHostId !== 'ALL_HOSTS' && currentHostId !== targetHostId) {
        currentHostId = targetHostId;
      }
    }
    if (targetTaskId) {
      const found = findSessionGlobal(targetTaskId);
      if (found) {
        if (currentTab !== 'chats') switchTab('chats');
        openChat(found.session.id);
        return true;
      }
      return false;
    }
    if (targetHostId && (hubState.hosts || []).some(h => h.hostId === targetHostId)) {
      currentHostId = targetHostId;
      renderAll();
      return true;
    }
    return false;
  }

  function flushPendingDeepLink() {
    if (!pendingDeepLinkHostId && !pendingDeepLinkTaskId) return;
    if (tryOpenDeepLinkTarget({ hostId: pendingDeepLinkHostId, agentId: pendingDeepLinkTaskId })) {
      pendingDeepLinkHostId = '';
      pendingDeepLinkTaskId = '';
    }
  }

  let lastHandledNotifClickId = '';
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    try {
      navigator.serviceWorker.addEventListener('message', (event) => {
        const msg = event?.data;
        if (msg && msg.type === 'NOTIFICATION_CLICK' && msg.data) {
          const clickId = String(msg.clickId || '').trim();
          if (clickId && clickId === lastHandledNotifClickId) return;
          if (clickId) lastHandledNotifClickId = clickId;
          const { hostId, agentId } = msg.data;
          if (!tryOpenDeepLinkTarget({ hostId, agentId })) {
            pendingDeepLinkHostId = String(hostId || '').trim();
            pendingDeepLinkTaskId = String(agentId || '').trim();
          }
          syncEngine.handlePushNotificationSync({
            onAfterFetch: () => {
              if (agentId && activeSessionId !== agentId) {
                tryOpenDeepLinkTarget({ hostId, agentId });
              }
            },
          });
        } else if (msg && msg.type === 'PUSH_RECEIVED') {
          syncEngine.handlePushNotificationSync({ coalesceIfInFlight: true });
        } else if (msg && msg.type === 'DSH_SW_UPDATED') {
          syncEngine.handleSwUpdated(msg.uiBuild);
        }
      });
      // Proactively register App-Shell Service Worker after boot so subsequent opens (even right
      // after server upgrades) render in ~0ms from local flash via Stale-While-Revalidate.
      if (
        typeof navigator.serviceWorker.register === 'function' &&
        typeof window !== 'undefined' &&
        window.location &&
        (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ) {
        setTimeout(() => {
          try {
            navigator.serviceWorker.register('/sw.js').catch(() => { });
          } catch { }
        }, 1200);
      }
    } catch { }
  }

  function hasActiveUserInputInProgress() {
    if (typeof document === 'undefined') return false;
    if (typeof window !== 'undefined' && (window.__dshWalkModeOpen || window.__dshWalkKeepAliveActive)) return true;
    if (outboxCtrl.hasPendingOutboxOrAttachments()) return true;
    if (isVoiceRecording()) return true;
    if (document.body.classList.contains('mobile-chat-open')) return true;
    if (document.querySelector('.sheet-backdrop.open, #triageDeckOverlay.open')) return true;
    const chatInput = document.getElementById('globalPromptInput');
    if (chatInput && String(chatInput.value || '').trim().length > 0) return true;
    const newInput = document.getElementById('newTaskInput') || document.getElementById('newTaskPromptInput');
    if (newInput && String(newInput.value || '').trim().length > 0) return true;
    return false;
  }

  // recoverInterruptedOutboxEntries 已抽离至 chat/outbox-and-drafts.js

  // (实时同步、SSE、快照缓存与 OTA 重载已抽离至 state/sync-engine.js)

  function renderAccessApprovalBanner() {
    const slot = document.getElementById('accessApprovalBannerSlot');
    if (!slot) return;
    const ac = hubState.accessControl || {};
    const pendingLogins = Array.isArray(ac.pendingDeviceLogins) ? ac.pendingDeviceLogins : [];
    const pendingHosts = Array.isArray(ac.pendingHosts) ? ac.pendingHosts : [];
    if (pendingLogins.length === 0 && pendingHosts.length === 0) {
      if (slot.innerHTML) slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div style="padding:8px 12px 4px;display:flex;flex-direction:column;gap:8px;">
        ${pendingLogins.map(req => `
          <div style="padding:11px 13px;border-radius:14px;background:var(--red-soft);border:1.5px solid var(--red);display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size:13px;color:var(--red);">🔐 新设备请求访问你的总控台</strong>
              <span style="font-family:var(--mono);font-size:13px;font-weight:800;padding:2px 8px;border-radius:8px;background:var(--surface);color:var(--text);">核对码 ${esc(req.verifyCode)}</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);">
              设备：<strong>${esc(req.name)}</strong> · 来源 IP：<code>${esc(req.ip || 'unknown')}</code>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;" onclick="decideDeviceLoginRequest('${escJsStr(req.id)}', true)">✓ 允许此设备登录</button>
              <button type="button" class="pill-action-btn" style="flex:1;justify-content:center;color:var(--red);" onclick="decideDeviceLoginRequest('${escJsStr(req.id)}', false)">🚫 拒绝</button>
            </div>
          </div>
        `).join('')}
        ${pendingHosts.map(h => `
          <div style="padding:11px 13px;border-radius:14px;background:var(--amber-soft);border:1.5px solid var(--amber);display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:13px;font-weight:800;color:#b45309;">💻 新电脑请求接入总控台</div>
            <div style="font-size:12px;color:var(--text-secondary);">
              电脑：<strong>${esc(h.hostName || h.hostId)}</strong> (${esc(h.platform || 'host')}) · IP：<code>${esc(h.ip || 'unknown')}</code>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;" onclick="decideHostJoinRequest('${escJsStr(h.hostId)}', true)">✓ 允许此电脑接入</button>
              <button type="button" class="pill-action-btn" style="flex:1;justify-content:center;color:var(--red);" onclick="decideHostJoinRequest('${escJsStr(h.hostId)}', false)">🚫 拒绝并拉黑</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  async function toggleDeviceApprovalGuard(enable) {
    try {
      const res = await apiFetch('/api/security/device-approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: Boolean(enable),
          deviceId: getOrCreateClientDeviceId(),
          deviceName: detectClientDeviceName(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.deviceToken) {
          localStorage.setItem('dsh_hub_token', data.deviceToken);
        }
        if (data.deviceId) {
          localStorage.setItem('dsh_client_device_id', data.deviceId);
        }
        if (data.accessControl) {
          hubState.accessControl = data.accessControl;
          lastRenderedSettingsKey = '';
          renderSettingsTab();
          renderAccessApprovalBanner();
        }
        showToast(enable ? '🔐 已开启新设备/新电脑手机审批保护（本机已设为信任设备）' : '🔓 已关闭新设备手机审批保护');
      } else {
        showToast('❌ ' + (data?.error || '切换失败'));
      }
    } catch {
      showToast('❌ 网络异常，请重试');
    }
  }

  async function decideDeviceLoginRequest(requestId, allow) {
    try {
      const res = await apiFetch('/api/security/device-login/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, allow: Boolean(allow) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) hubState.accessControl = data.accessControl;
        renderAccessApprovalBanner();
        if (currentTab === 'settings') {
          lastRenderedSettingsKey = '';
          renderSettingsTab();
        }
        showToast(allow ? '✅ 已允许该设备登录' : '🚫 已拒绝该设备登录请求');
      } else {
        showToast('❌ ' + (data?.error || '审批操作失败'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function decideHostJoinRequest(hostId, allow) {
    try {
      const res = await apiFetch('/api/security/host-join/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hostId, allow: Boolean(allow) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) hubState.accessControl = data.accessControl;
        renderAccessApprovalBanner();
        await fetchState({ forceFresh: true });
        showToast(allow ? '✅ 已允许新电脑接入' : '🚫 已拒绝并吊销该电脑');
      } else {
        showToast('❌ ' + (data?.error || '操作失败'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function revokeTrustedDeviceById(deviceId) {
    try {
      const res = await apiFetch('/api/security/devices/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) hubState.accessControl = data.accessControl;
        lastRenderedSettingsKey = '';
        renderSettingsTab();
        showToast('🚫 已踢出该信任设备');
      } else {
        showToast('❌ ' + (data?.error || '无法踢出'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function sendTestSecurityAlert() {
    try {
      const res = await apiFetch('/api/security/test-alert', { method: 'POST', body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.securitySummary) {
          hubState.securitySummary = data.securitySummary;
          lastRenderedSettingsKey = '';
          renderSettingsTab();
        }
        showToast('🚨 已触发安全告警演练并推送至已订阅手机');
      } else {
        showToast('❌ ' + (data?.error || '安全告警测试失败'));
      }
    } catch {
      showToast('❌ 网络异常，无法触发安全告警测试');
    }
  }

  async function clearSecurityAlerts() {
    try {
      const res = await apiFetch('/api/security/clear', { method: 'POST', body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        hubState.securitySummary = data.securitySummary || { total24h: 0, high24h: 0, uniqueIps24h: 0, recentEvents: [] };
        lastRenderedSettingsKey = '';
        renderSettingsTab();
        showToast('🧹 已清空安全拦截日志');
      }
    } catch {
      showToast('❌ 清空失败，请重试');
    }
  }

  Object.assign(window, {
    cancelPendingAuthWait,
    toggleDeviceApprovalGuard,
    decideDeviceLoginRequest,
    decideHostJoinRequest,
    revokeTrustedDeviceById,
    sendTestSecurityAlert,
    clearSecurityAlerts,
    getToken,
    authHeaders,
    apiFetch,
    submitAuthLogin,
    lockAndLogout,
    dismissLiveBanner,
    setPreviewMode,
    applyTheme,
    setThemePreference,
    getLangPref: () => langPref,
    setLangPreference,
    toggleLangPreference,
    applyLangToDom,
    esc,
    cleanPreviewText,
    formatTime,
    formatBytes,
    showToast,
    getNormalizedSessions,
    findSessionGlobal,
    getHostProjects,
    renderAll,
    renderProjectStrip,
    renderSessionList,
    resetSessionFilters,
    openChat,
    rawCloseChat,
    closeMobileChat,
    closeMobileFile,
    setFileSheetExpanded,
    toggleFileSheetExpanded,
    selectAgyApprovalOption,
    submitAgyApproval,
    copyAssistantReply,
    copyLatestAssistantReply,
    toggleSpeakAssistantReply,
    stopAssistantSpeech,
    switchAssistantSpeechMode,
    cycleAssistantSpeechRate,
    loadEarlierTranscript,
    renderActiveChatStage,
    renderInlineMarkdown,
    renderMarkdownBlocks,
    renderMarkdown,
    formatAssistantText,
    scrollToChatBottom,
    setScrollBottomVisible,
    setupChatScrollWatcher,
    dispatchHostCommand,
    composerDraftKey,
    readComposerDraft,
    clearComposerDraft,
    persistComposerDraft,
    reconcileDeliveredComposerDraft,
    autoGrowComposer,
    onComposerInput,
    composerUsesCoarsePointer,
    shouldSendOnEnter,
    onComposerKeydown,
    switchComposerSession,
    getAttachmentList,
    clearChatAttachmentList,
    triggerImagePicker,
    onChatImageSelected,
    onComposerPaste,
    removeComposerAttachment,
    renderAttachmentStrip,
    compressImageFile,
    hideVoiceHintBar,
    setVoiceBtnRecording,
    isVoiceRecording,
    stopVoiceInput,
    toggleVoiceInput: (...args) => {
      stopAssistantSpeech();
      return toggleVoiceInput(...args);
    },
    initWechatVoiceMode,
    isWechatVoiceMode,
    setWechatVoiceMode,
    toggleWechatVoiceMode,
    syncWechatHoldBtnState,
    startHoldVoice: (...args) => {
      stopAssistantSpeech();
      return startHoldVoice(...args);
    },
    moveHoldVoice,
    endHoldVoice,
    cancelHoldVoice,
    sendPromptToActiveSession,
    cancelQueuedCommand,
    sendQuickFollowup,
    stopActiveSession,
    sendApprovalDecision,
    openInChatFileDrawer,
    openChangedFilesDrawer,
    openUserBubbleImage,
    openOptimisticImagePreview,
    toggleSessionArtifactsCard,
    toggleFilesChangedCard,
    reviewFilesChangedCard,
    previewKind,
    imagePreviewSrc,
    buildBreadcrumbSegments,
    renderInChatFileDrawerBody,
    backFromDrawerPreview,
    quoteFileIntoChat,
    sleepMs,
    fileLoadingSpinnerHtml,
    reconcileFileLoading,
    requestDirList,
    clickRealFileEntry,
    renderFilePanes,
    cancelFilePreviewLoading,
    renderFilesTab,
    closeMainFilePreview,
    askAiAboutFile,
    switchDesktopStage,
    openNewTaskSheet,
    renderNewTaskForm,
    selectNewTaskHost,
    selectNewTaskHarness,
    selectNewTaskProject,
    openNewTaskProjectPickerSheet,
    switchNewTaskPickerMode,
    browseNewTaskDir,
    selectBrowsedNewTaskDir,
    openCreateUnderCurrentBrowseDir,
    onNewWorkspaceInput,
    confirmCreateNewWorkspace,
    filterNewTaskProjects,
    fillQuickPrompt,
    submitNewTask,
    openCurrentSessionActions,
    openSessionActions,
    renderActionSheet,
    togglePinTargetSession,
    toggleReadingTargetSession,
    markTargetSessionReadFinished,
    jumpToApprovalSession,
    returnToInterruptedReading,
    dismissApprovalReturnBanner,
    saveInlineRename,
    shareTargetSession,
    openShareResultSheet,
    deleteShareRecord,
    openPairingCodeSheet,
    closePairingCodeSheet,
    generateNewPairingCode,
    updatePairingQrBaseOrigin,
    copyCurrentPairingLink,
    dismissStep6QrBanner,
    toggleAddHostPanel,
    toggleHostSettingsCard,
    syncSessionReadToServer,
    renderAddHostPanelHtml,
    refreshEnrollmentCode,
    revokeHostCredential,
    unrevokeHostCredential,
    jumpToSessionFiles,
    deleteTargetSession,
    renderSettingsTab,
    openSettingsSubpage,
    closeSettingsSubpage,
    refreshPushStatus,
    disableIphonePush,
    activateFeishuHost,
    toggleHostRemoteMode,
    promptChangePassword,
    openMigrateWizard,
    renderMigrateWizard,
    swapMigrateHosts,
    submitRealMigration,
    urlBase64ToUint8Array,
    isIosDevice,
    isStandaloneApp,
    subscribeIphonePush,
    sendTestPush,
    __dshHandleNativePushTap: (payload = {}) => {
      try {
        const targetAgentId = String(payload?.agentId || '').trim();
        const isApprovalPush = payload?.type === 'approval' || payload?.type === 'question';
        if (targetAgentId) {
          openChat(targetAgentId, { fromApprovalJump: isApprovalPush });
        } else {
          fetchState({ silent: true, forceFresh: true });
        }
        if (window.__dshWalkModeOpen && typeof window.__dshWalkStartReplyForPush === 'function') {
          window.__dshWalkStartReplyForPush(payload);
        }
      } catch { }
    },
    getDshQuestionDraft,
    toggleDshQuestionOption,
    onDshQuestionCustomInput,
    submitDshQuestionAnswers,
    openHostSheet,
    selectHost,
    selectProject,
    switchTab,
    closeSheet,
    onSearchInput,
    clearSearch,
    copyText,
    openCopyFallbackSheet,
    retryCopyFromFallbackSheet,
    copyCodeText,
    copyMainFilePreviewContent,
    openTurboGuideSheet,
    requestHostAxPermission,
    compareSemver,
    upgradeHostTurbo,
    installHostAgyCli,
    loginHostAgyCli,
    dismissChatAgyCliBanner,
    hydrateColdSessionTranscript,
    scheduleFallbackStateSync,
    openModelPickerSheet,
    selectModelFromPicker,
    rawCloseSheet,
    trackOverlay,
    openSheet,
    openChatFileLink,
    openAntigravityPluginSheet,
    toggleRemoteAntigravityPlugin,
    openConversationDeepLink,
    toggleMdPreviewMode,
    toggleHtmlPreviewMode,
    openInlineHtmlPreview,
    openFullscreenHtmlFromPreview,
    closeFullscreenHtmlPreview,
    toggleFullscreenHtmlSource,
    reloadFullscreenHtmlPreview,
    downloadFullscreenHtmlPreview,
    downloadPreviewMedia,
    openFileExportSheet,
    exportCurrentFileOriginal,
    exportCurrentMarkdownHtml,
    copyCurrentFileText,
    printCurrentMarkdownToPdf,
    toggleOriginalPreviewImage,
    onPreviewImageLoad,
    onPreviewImageError,
    retryInlineMediaImage,
    retryFilePreview,
    switchVideoTranscodeMode,
    setPreviewAudioRate,
    mountSmartVideoElement,
    maybeAccelerateVideoViaP2p,
    onSmartVideoLoadedMeta,
    onSmartVideoError,
    dismissOverlay,
    getLeftEdgeSwipeZoneWidth,
    isWithinLeftSwipeBackZone,
    shouldDismissHorizontalSwipe,
    shouldDismissVerticalSwipe,
    setupChatSwipeBack,
    setupSheetSwipeDismiss,
    maybeShowSwipeHint,
    setupOverlayGestures,
    isIosDeviceForHint,
    isStandaloneForHint,
    shouldShowInstallHint,
    setupInstallHint,
    dismissInstallHint,
    preservePreviewUiState,
    tryOpenDeepLinkTarget,
    flushPendingDeepLink,
    setConnectionBanner,
    manualReconnectNow,
    forceHardUpgradeReload,
    applyHubState,
    getHubState: () => hubState,
    __dshVoiceApiFetch: apiFetch,
    __dshGetVoiceAuthToken: () => getToken(),
    fetchState,
    connectSSE,
    renderHarnessBadgeHtml,
    formatCompactProjectLabel,
    normalizeDeviceModelShort,
    buildShortHostNameMap,
    stripRedundantProjectPrefix,
    demoCopyNpx: () => demoSandbox?.copyNpxCommand?.(),
    demoResetSandbox: () => demoSandbox?.reset?.(),
    openAntigravityRevertSheet,
    confirmAntigravityRevert,
    cancelAntigravityRevertSheet,
  });

  triageCtrl = createTriageDeckController({
    getSessions: () => getNormalizedSessions(),
    getShortHostMap: () => buildShortHostNameMap(hubState.hosts || []),
    getMediaTicket: () => hubState.mediaTicket || '',
    getLang: () => langPref,
    showToast,
    formatAssistantText,
    punctuateSpeechText,
    getSpeechState: () => ({
      playing: activeSpeechState.playing,
      sessionId: activeSpeechState.sessionId,
      isTriage: activeSpeechState.msgIdx === TRIAGE_SPEECH_MSG_IDX,
      mode: activeSpeechState.mode,
      rate: activeSpeechState.rate,
      hasDistinctSummary: activeSpeechState.hasDistinctSummary,
    }),
    toggleTriageSpeech: (sessionId, rawText) => {
      if (
        activeSpeechState.playing &&
        activeSpeechState.msgIdx === TRIAGE_SPEECH_MSG_IDX &&
        activeSpeechState.sessionId === sessionId
      ) {
        stopAssistantSpeech();
        return;
      }
      startAssistantSpeech(TRIAGE_SPEECH_MSG_IDX, {
        startOffset: 0,
        rawTextOverride: rawText,
        sessionIdOverride: sessionId,
      });
    },
    switchTriageSpeechMode: (sessionId, rawText) => {
      activeSpeechState.mode = activeSpeechState.mode === 'concise' ? 'full' : 'concise';
      try {
        localStorage.setItem('dsh_tts_mode_v2', activeSpeechState.mode);
      } catch { }
      if (
        activeSpeechState.playing &&
        activeSpeechState.msgIdx === TRIAGE_SPEECH_MSG_IDX &&
        activeSpeechState.sessionId === sessionId
      ) {
        startAssistantSpeech(TRIAGE_SPEECH_MSG_IDX, {
          startOffset: 0,
          rawTextOverride: rawText || activeSpeechState.rawSourceText,
          sessionIdOverride: sessionId,
        });
      } else {
        syncSpeechFooterDom();
      }
    },
    cycleTriageSpeechRate: (sessionId, rawText) => {
      const prevRate = activeSpeechState.rate;
      const isSpeakingThis =
        activeSpeechState.playing &&
        activeSpeechState.msgIdx === TRIAGE_SPEECH_MSG_IDX &&
        activeSpeechState.sessionId === sessionId;
      const resumeOffset = isSpeakingThis
        ? computeSpeechResumeOffset({
          fullText: activeSpeechState.fullSpokenText,
          docLang: activeSpeechState.docLang,
          segmentBaseOffset: activeSpeechState.segmentBaseOffset,
          segmentStartedAt: activeSpeechState.segmentStartedAt,
          segmentRate: prevRate,
          boundaryCharOffset: activeSpeechState.boundaryCharOffset,
          boundaryUpdatedAt: activeSpeechState.boundaryUpdatedAt,
          nowMs: Date.now(),
        })
        : 0;
      const curIdx = SPEECH_RATES.indexOf(prevRate);
      activeSpeechState.rate = SPEECH_RATES[(curIdx + 1) % SPEECH_RATES.length];
      try {
        localStorage.setItem('dsh_tts_rate', String(activeSpeechState.rate));
      } catch { }
      if (isSpeakingThis) {
        startAssistantSpeech(TRIAGE_SPEECH_MSG_IDX, {
          startOffset: resumeOffset,
          rawTextOverride: rawText || activeSpeechState.rawSourceText,
          sessionIdOverride: sessionId,
        });
      } else {
        syncSpeechFooterDom();
      }
    },
    upgradeTriageSpeechIfHydrated: (sessionId, fullerRawText) => {
      if (
        !activeSpeechState.playing ||
        activeSpeechState.msgIdx !== TRIAGE_SPEECH_MSG_IDX ||
        activeSpeechState.sessionId !== sessionId
      ) {
        return;
      }
      const nextRaw = String(fullerRawText || '').trim();
      const prevRaw = String(activeSpeechState.rawSourceText || '').trim();
      if (!nextRaw || nextRaw.length <= prevRaw.length + 120) return;
      const resumeOffset = computeSpeechResumeOffset({
        fullText: activeSpeechState.fullSpokenText,
        docLang: activeSpeechState.docLang,
        segmentBaseOffset: activeSpeechState.segmentBaseOffset,
        segmentStartedAt: activeSpeechState.segmentStartedAt,
        segmentRate: activeSpeechState.segmentRate,
        boundaryCharOffset: activeSpeechState.boundaryCharOffset,
        boundaryUpdatedAt: activeSpeechState.boundaryUpdatedAt,
        nowMs: Date.now(),
      });
      startAssistantSpeech(TRIAGE_SPEECH_MSG_IDX, {
        startOffset: resumeOffset,
        rawTextOverride: nextRaw,
        sessionIdOverride: sessionId,
      });
    },
    stopSpeech: () => stopAssistantSpeech(),
    copyText: async text => {
      const clean = String(text || '').trim();
      if (!clean) return false;
      try {
        await navigator.clipboard.writeText(clean);
        showToast(langPref === 'en' ? '📋 Copied full reply' : '📋 已复制完整回复');
        return true;
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = clean;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          showToast(langPref === 'en' ? '📋 Copied full reply' : '📋 已复制完整回复');
          return true;
        } catch {
          showToast(langPref === 'en' ? 'Copy failed' : '复制失败');
          return false;
        }
      }
    },
    hydrateColdSession: (hostId, sessionId, sessionRev) =>
      hydrateColdSessionTranscript(hostId, sessionId, sessionRev),
    openSession: sessionId => openChat(sessionId),
    openFileForSession: (sessionId, rawPath) => {
      const found = findSessionGlobal(sessionId);
      if (found) {
        activeSessionId = found.session.id;
        activeSessionHostId = found.session.hostId;
      }
      void openChatFileLink(encodeURIComponent(rawPath));
    },
    sendApprovalDecision: (hostId, code, allow, optionIndex, sessionId) =>
      sendApprovalDecision(hostId, code, allow, optionIndex, sessionId),
    submitQuestionDecision: async (session, code, partialAnswers = {}) => {
      const finalAnswers = { ...partialAnswers };
      const qList = Array.isArray(session?.approvalObj?.questions) ? session.approvalObj.questions : [];
      qList.forEach((q, idx) => {
        const qId = String(q.id || `q_${idx + 1}`);
        if (finalAnswers[qId] === undefined) {
          const firstLbl = Array.isArray(q.options) && q.options[0]?.label ? String(q.options[0].label) : '';
          finalAnswers[qId] = q.multiSelect ? (firstLbl ? [firstLbl] : []) : firstLbl;
        }
      });
      window.__dshSettlingApprovals = window.__dshSettlingApprovals || {};
      if (code) {
        window.__dshSettlingApprovals[code] = { at: Date.now(), decision: 'approve' };
      }
      chatStageRenderer.invalidateChatKey();
      renderAll();
      showToast('⏳ 正在将你的选择同步到电脑端...');
      try {
        const res = await dispatchHostCommand(session.hostId, {
          type: 'approval',
          code,
          agentId: session.id,
          allow: true,
          optionIndex: 1,
          answers: finalAnswers,
          questions: qList,
        });
        if (!res || res.ok === false) {
          if (code && window.__dshSettlingApprovals) delete window.__dshSettlingApprovals[code];
          chatStageRenderer.invalidateChatKey();
          renderAll();
          showToast('❌ 提交选择失败：' + (res?.error || '请重试'));
          return;
        }
      } catch (err) {
        if (code && window.__dshSettlingApprovals) delete window.__dshSettlingApprovals[code];
        chatStageRenderer.invalidateChatKey();
        renderAll();
        showToast('❌ 提交选择异常：' + (err?.message || err));
        return;
      }
      scheduleFallbackStateSync();
    },
    sendPromptToSession: async (session, rawPromptText) => {
      const text = String(rawPromptText || '').trim();
      if (!session || !text) return;
      const clientCmdId = `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const optMap = ensureOptimisticMsgsMap();
      const wireTr = Array.isArray(session._wireTranscript) ? session._wireTranscript : [];
      const probeOpt = { text, rawText: text };
      const baselineSameUserCount = wireTr.filter(
        m => m && m.role === 'user' && matchesOptimisticUserText(m.text, probeOpt)
      ).length;
      const baselineTotalCount = Number(session._wireTotalCount) || wireTr.length;
      const optEntry = {
        id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        cmdId: clientCmdId,
        text,
        rawText: text,
        time: Date.now(),
        baselineSameUserCount,
        baselineTotalCount,
      };
      const optList = optMap[session.id] || [];
      optList.push(optEntry);
      optMap[session.id] = optList.slice(-8);
      persistOptimisticMsgsMap();
      chatStageRenderer.invalidateChatKey();
      if (activeSessionId === session.id) renderActiveChatStage();

      const chosenChatModel = selectedSessionModels[session.id] || '';
      try {
        const res = await dispatchHostCommand(session.hostId, {
          id: clientCmdId,
          type: session.status === 'running' ? 'steer' : 'prompt',
          agentId: session.id,
          cwd: session.cwd || '',
          text,
          prompt: text,
          ...(chosenChatModel ? { model: chosenChatModel } : {}),
        });
        if (!res || res.ok === false) {
          optMap[session.id] = (optMap[session.id] || []).filter(item => item.id !== optEntry.id);
          persistOptimisticMsgsMap();
          showToast('❌ ' + (res?.error || '发送指令失败'));
          renderAll();
          return;
        }
        showToast('📨 已发送新方案指令');
      } catch (err) {
        optMap[session.id] = (optMap[session.id] || []).filter(item => item.id !== optEntry.id);
        persistOptimisticMsgsMap();
        showToast('❌ 发送失败：' + (err?.message || err));
        renderAll();
        return;
      }
      scheduleFallbackStateSync();
    },
    markSessionRead: session => {
      if (!session?.id) return null;
      const prevSnapshot = {
        hasSeenAt: Object.prototype.hasOwnProperty.call(seenMap, session.id),
        seenAt: seenMap[session.id],
        hasSeenSig: Object.prototype.hasOwnProperty.call(seenSigMap, session.id),
        seenSig: seenSigMap[session.id],
        srvRead: hubState.sessionReadState?.[session.id] ? { ...hubState.sessionReadState[session.id] } : null,
      };
      const readTs = Math.max(
        session.updatedAt || 0,
        session.lastConclusionAt || 0,
        session.lastInterruptedAt || 0,
        Date.now()
      );
      seenMap[session.id] = readTs;
      if (session.conclusionSig) {
        seenSigMap[session.id] = session.conclusionSig;
      }
      if (!isDemoMode) {
        try {
          localStorage.setItem('dsh_seen_v4', JSON.stringify(seenMap));
          localStorage.setItem('dsh_seen_sig_v1', JSON.stringify(seenSigMap));
        } catch { }
      }
      syncSessionReadToServer(session.id, session.conclusionSig || '', readTs);
      return prevSnapshot;
    },
    restoreSessionUnread: (sessionId, prevSnapshot) => {
      if (!sessionId || !prevSnapshot) return;
      if (prevSnapshot.hasSeenAt && prevSnapshot.seenAt) {
        seenMap[sessionId] = prevSnapshot.seenAt;
      } else {
        seenMap[sessionId] = 1;
      }
      if (prevSnapshot.hasSeenSig && prevSnapshot.seenSig !== undefined) {
        seenSigMap[sessionId] = prevSnapshot.seenSig;
      } else {
        delete seenSigMap[sessionId];
      }
      hubState.sessionReadState = hubState.sessionReadState || {};
      if (prevSnapshot.srvRead) {
        hubState.sessionReadState[sessionId] = { ...prevSnapshot.srvRead };
      } else {
        hubState.sessionReadState[sessionId] = { unread: true, sig: '', at: 1 };
      }
      if (!isDemoMode) {
        try {
          localStorage.setItem('dsh_seen_v4', JSON.stringify(seenMap));
          localStorage.setItem('dsh_seen_sig_v1', JSON.stringify(seenSigMap));
        } catch { }
      }
    },
    switchToRunningList: () => selectProject('SMART_ACTIVE'),
    onDeckChanged: () => {
      lastRenderedStripKey = '';
      lastRenderedListKey = '';
      renderAll();
    },
  });

  setupOverlayGestures();
  setupChatScrollWatcher();
  setupInstallHint();
  clearHomeScreenAppBadge();
  outboxCtrl.attachLifecycleListeners();
  syncEngine.attachLifecycleListeners();

  if (isDemoMode) {
    demoSandbox = createDemoSandbox({
      getHubState: () => sessionStore.getHubState(),
      setHubState: next => {
        sessionStore.setHubState(next, { reconcilePins: false });
      },
      getLang: () => langPref,
      onStateMutated: () => {
        chatStageRenderer.invalidateChatKey();
        chatStageRenderer.invalidateComposerKey();
        lastRenderedStripKey = '';
        lastRenderedListKey = '';
        lastRenderedSettingsKey = '';
        lastRenderedFilesKey = '';
        renderAll();
        applyLangToDom(document.body, langPref);
      },
      showToast,
    });
    sessionStore.setHubState(createDemoHubState(langPref), { reconcilePins: false });
    authClient.setAuthLockConfirmed(false);
    document.getElementById('authOverlay')?.classList.remove('show');
    updateDemoBannerCopy();
    try {
      initWechatVoiceMode();
      renderAll();
      applyLangToDom(document.body, langPref);
    } catch { }
    return;
  }

  // 首屏 0ms 瞬时渲染：先从 localStorage 恢复上次快照并立即渲染，彻底消灭等待 /api/state 期间的白屏
  if (getToken()) {
    const cachedSnapshot = loadCachedHubStateSnapshot();
    if (cachedSnapshot) {
      sessionStore.setHubState(cachedSnapshot);
    }
  }
  try {
    initWechatVoiceMode();
    renderAll();
  } catch { }

  if (queryPairCode) {
    (async () => {
      try {
        const exRes = await fetch('/api/pairing/exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: queryPairCode.toUpperCase() }),
        });
        const exData = await exRes.json().catch(() => ({}));
        if (exRes.ok && exData.token) {
          authClient.setAuthLockConfirmed(false);
          localStorage.setItem('dsh_hub_token', exData.token);
          showToast('🔓 扫码登录成功');
        } else {
          authClient.setAuthLockConfirmed(!getToken());
          showToast('⚠️ 扫码配对码已过期或无效，请重新扫码');
        }
      } catch { }
      if (getToken() || !authClient.isAuthLockConfirmed()) {
        await fetchState();
        connectSSE();
      } else {
        document.getElementById('authOverlay')?.classList.add('show');
      }
    })();
  } else if (getToken()) {
    (async () => {
      await fetchState();
      void goalCopilotUi.refreshConfig({ probeHealth: true });
      if (getToken() && !authClient.isAuthLockConfirmed()) {
        connectSSE();
      }
    })();
  } else {
    // 首次未登录：立即展示锁屏输入框并用超轻 /api/auth/verify 探测是否开启无密模式，绝不发无意义 /api/state 与 SSE 401 轮询风暴
    document.getElementById('authOverlay')?.classList.add('show');
    authClient.setAuthLockConfirmed(true);
    (async () => {
      const check = await verifyCandidateToken('', 15000);
      if (getToken()) return;
      if (check.ok && !check.authRequired) {
        authClient.setAuthLockConfirmed(false);
        document.getElementById('authOverlay')?.classList.remove('show');
        await fetchState();
        connectSSE();
      }
    })();
  }
  // 服务端每 12s 发送 event: ping；跳过 240s 优雅轮转窗口，仅当已完成首屏同步且 SSE 真正断开或超过 35s 无事件时静默兜底轮询并自愈重连
  syncEngine.startWatchdog(5000);
}
