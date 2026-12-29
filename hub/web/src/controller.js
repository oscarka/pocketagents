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
import {
  clampSessionSyncLimit,
  DEFAULT_SESSION_SYNC_POLICY,
  normalizeSessionSyncPolicy,
} from '../../shared/session-policy.js';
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
import { createLocalTranscriptStore } from './state/local-transcript-db';
import { createInlineMediaController } from './media/inline-media';
import { createVideoPlaybackController } from './media/video-playback';
import { createHtmlSandboxController } from './media/html-sandbox-controller';
import { createImageLightboxController } from './media/image-lightbox-controller';
import { createFileExportController } from './media/file-export-controller';
import { hydrateMermaidDiagramsIn, openMermaidLightbox, toggleMermaidSource } from './utils/mermaidRenderer';
import {
  computeChangedFilesMeta,
  createFilePreviewController,
  resolveDocRelativePath,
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
import { createModelPickerController } from './features/model-picker';
import { createSessionListRenderer } from './features/session-list-renderer';
import { createNewTaskController } from './features/new-task-controller';
import { createSessionActionsController } from './features/session-actions';
import { createHostManagementController } from './features/host-management-controller';
import { createPushAndSecurityController } from './features/push-and-security-controller';
import { createOverlayRouter } from './ui/overlay-router';
import { createPerfDiagReporter } from './ui/perf-diag';
import {
  getLastAssistantTextLen,
  isLikelyTruncatedReplyText,
} from './state/transcript-merge';
async function compressImageFile(file) {
  const mod = await import('./utils/image-compress');
  return mod.compressImageFile(file);
}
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

export function initHubController() {
  // ==================== 1. 认证与安全 Token 管理（自动清除 URL 尾巴防止截图泄露） ====================
  const urlParams = new URLSearchParams(location.search);
  const isDemoMode = urlParams.get('demo') === '1' || urlParams.get('demo') === 'true';
  let demoSandbox = null;
  let createDemoHubStateFn = null;
  const queryToken = isDemoMode ? '' : (urlParams.get('token') || '').trim();
  const queryPairCode = isDemoMode ? '' : (urlParams.get('pair') || '').trim();
  let pendingDeepLinkHostId = (urlParams.get('host') || '').trim();
  let pendingDeepLinkTaskId = (urlParams.get('task') || urlParams.get('session') || '').trim();
  let pendingDeepLinkFromApprovalJump = false;
  let pendingApprovalPushSync = { agentId: '', at: 0 };
  let pendingCompletedPushSync = { agentId: '', at: 0 };
  let userNavigationEpoch = 0;
  let latestPushSyncSeq = 0;
  function markUserNavigated() {
    userNavigationEpoch += 1;
    pendingDeepLinkHostId = '';
    pendingDeepLinkTaskId = '';
    pendingDeepLinkFromApprovalJump = false;
  }
  function isApprovalPushSyncingForSession(sessionId) {
    if (!sessionId || !pendingApprovalPushSync.agentId) return false;
    if (pendingApprovalPushSync.agentId !== String(sessionId)) return false;
    if (Date.now() - pendingApprovalPushSync.at > 15000) {
      pendingApprovalPushSync = { agentId: '', at: 0 };
      return false;
    }
    return true;
  }
  function isCompletedPushSyncingForSession(sessionId) {
    if (!sessionId || !pendingCompletedPushSync.agentId) return false;
    if (pendingCompletedPushSync.agentId !== String(sessionId)) return false;
    if (Date.now() - pendingCompletedPushSync.at > 15000) {
      pendingCompletedPushSync = { agentId: '', at: 0 };
      return false;
    }
    return true;
  }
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
  let localTranscriptStore = null;
  let filePreviewCtrl = null;
  let fileExportCtrl = null;
  let videoPlaybackCtrl = null;
  let inlineMediaCtrl = null;
  let htmlSandboxCtrl = null;
  let imageLightboxCtrl = null;
  let chatSpeechCtrl = null;
  let antigravityToolsCtrl = null;
  let outboxCtrl = null;
  let chatNavCtrl = null;
  let chatActionsCtrl = null;
  let chatStageRenderer = null;
  let modelPickerCtrl = null;
  let sessionListRenderer = null;
  let newTaskCtrl = null;
  let sessionActionsCtrl = null;
  let hostMgmtCtrl = null;
  let memberMgmtCtrl = null;
  let pushSecCtrl = null;
  let overlayRouter = null;
  let perfDiag = null;
  let goalCopilotUi = null;
  let settingsPanel = null;
  let triageCtrl = null;
  let lastRenderedSettingsKey = '';
  let liveBannerDismissed = false;
  let langPref = getLangPref();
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
    onAuthCleared: () => {
      try {
        localStorage.removeItem('dsh_hub_state_cache_v1');
      } catch { }
      void localTranscriptStore?.clearAll();
      sessionStore?.setHubState?.(
        { hosts: [], relays: [], role: '', currentMember: null, members: [], activeHostId: '', snapshots: [], migrations: [], shares: [], pushSubscriptions: [] },
        { reconcilePins: false },
      );
      window.__dshLastHubState = null;
      window.__dshVoiceConfig = null;
      window.dispatchEvent(new CustomEvent('dsh:hub-state', { detail: { role: '' } }));
      window.dispatchEvent(new CustomEvent('dsh:voice-config', { detail: null }));
      currentTab = 'chats';
      currentHostId = 'ALL_HOSTS';
      currentProject = 'ALL';
      activeSessionId = '';
      activeSessionHostId = '';
      searchQuery = '';
      nativeRelayCtrl?.closeRelayStage?.();
      nativeRelayCtrl?.resetNewTaskRelayDraft?.();
      perfDiag?.cancelActiveMonitor?.();
      settingsPanel?.closeSubpage?.();
      lastRenderedSettingsKey = '';
      sessionListRenderer?.invalidate?.();
      chatStageRenderer?.invalidateChatKey?.();
      chatStageRenderer?.invalidateComposerKey?.();
      document.body.classList.remove('mobile-chat-open', 'tab-settings-active', 'tab-ai-active');
      window.dispatchEvent(new CustomEvent('dsh:hub-state', { detail: { role: '', hosts: [] } }));
      window.dispatchEvent(new CustomEvent('dsh:tab-change', { detail: { tab: 'chats' } }));
    },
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

  localTranscriptStore = createLocalTranscriptStore({
    memoryMirrorMap: hydratedWireTranscriptBySession,
    ...(isDemoMode ? { indexedDBImpl: null } : {}),
  });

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
    isUserInteracting: () => Boolean(
      chatNavCtrl?.isChatUserScrolling?.() || sessionListRenderer?.isListUserScrolling?.()
    ),
    clearHomeScreenAppBadge: () => clearHomeScreenAppBadge(),
    onSseConnectGoalCopilotProbe: () => {
      if (sessionStore.getHubState()?.role === 'member') return;
      if (typeof goalCopilotUi !== 'undefined' && !goalCopilotUi.getPluginConfig().loaded) {
        void goalCopilotUi.refreshConfig({ probeHealth: true });
      }
    },
    onAuthRevoked: reason => {
      lockAndLogout();
      if (reason === 'member_disabled') {
        showToast('⏸ 该共享访问权限已被管理员暂停');
      } else {
        showToast('🔒 当前登录权限已被管理员重置，请重新登录');
      }
    },
    onFastApprovalUpdate: payload => {
      if (sessionStore.applyFastApprovalSnapshot(payload)) {
        renderAll();
        flushPendingDeepLink();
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
    getCurrentTab: () => currentTab,
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    getEffectiveTheme: () => getEffectiveTheme(),
    getTriageCtrl: () => triageCtrl,
    findSessionGlobal,
    apiFetch,
    fetchState,
    dispatchHostCommand: (hId, payload) => dispatchHostCommand(hId, payload),
    resolvePreviewDownloadUrl: (...args) => fileExportCtrl.resolvePreviewDownloadUrl(...args),
    buildHeaderExportBtnHtml: (...args) => fileExportCtrl.buildHeaderExportBtnHtml(...args),
    syncDownloadProgressInContainer: (...args) => fileExportCtrl?.syncDownloadProgressInContainer?.(...args),
    renderDocPreviewSpeechControlsHtml: (...args) => chatSpeechCtrl?.renderDocPreviewSpeechControlsHtml?.(...args) || '',
    toggleSpeakDocPreview: (...args) => chatSpeechCtrl?.toggleSpeakDocPreview?.(...args),
    stopDocPreviewSpeechIfActive: () => chatSpeechCtrl?.stopDocPreviewSpeechIfActive?.(),
    hydrateInlineChatImages: (...args) => inlineMediaCtrl.hydrateInlineChatImages(...args),
    mountSmartVideoElement: (...args) => videoPlaybackCtrl.mountSmartVideoElement(...args),
    attachInlineImageZoom: (...args) => imageLightboxCtrl?.attachInlineImageZoom?.(...args),
    openSheet: id => openSheet(id),
    closeMobileFile: () => closeMobileFile(),
    switchTab: tab => switchTab(tab),
    setNewTaskDraftTarget: (hostId, cwd) => {
      newTaskCtrl?.setNewTaskDraftTarget(hostId, cwd);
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
    getPreviewImageGallery,
    toggleSpeakFilePreview,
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
    getEffectiveTheme: () => getEffectiveTheme(),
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
    toggleHtmlFitMode,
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
    getLangPref: () => langPref,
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
    cancelPreviewMediaDownload,
    triggerReadyMediaShare,
    dismissReadyMediaShare,
    downloadFullscreenHtmlPreview,
    openFileExportSheet,
    exportCurrentFileOriginal,
    exportCurrentMarkdownHtml,
    copyCurrentFileText,
    printCurrentMarkdownToPdf,
  } = fileExportCtrl;

  imageLightboxCtrl = createImageLightboxController({
    getLangPref: () => langPref,
    getPinnedPreviewTarget,
    getPreviewImageGallery,
    downloadPreviewMedia: (...args) => downloadPreviewMedia(...args),
    trackOverlay: (k, fn) => trackOverlay(k, fn),
    dismissOverlay: (k, fn) => dismissOverlay(k, fn),
    showToast: msg => showToast(msg),
  });
  const {
    openImageLightbox,
    openImageLightboxFromEl,
    openImageLightboxFromPreview,
    stepImageLightbox,
    closeImageLightbox,
    resetImageLightboxZoom,
    upgradeLightboxToOriginal,
    downloadActiveLightboxImage,
  } = imageLightboxCtrl;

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
    prepareAudioSessionForVideoPlayback,
    mountSmartVideoElement,
    onSmartVideoPlay,
    onSmartVideoPauseOrEnd,
    onVideoContainerClosed,
    maybeAccelerateVideoViaP2p,
    onSmartVideoLoadedMeta,
    onSmartVideoError,
    setVideoQualityMode,
    switchVideoTranscodeMode,
  } = videoPlaybackCtrl;

  inlineMediaCtrl = createInlineMediaController({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    getEffectiveTheme: () => getEffectiveTheme(),
    findSessionGlobal,
    apiFetch,
    toWorkspaceRelPath,
    resolveDocRelativePath,
    openChatFileLink,
    openImageLightboxFromEl,
    getOptimisticPreviewImages: optId => chatActionsCtrl?.getOptimisticPreviewImages(optId),
    pinDrawerOptimisticPreview: (hId, box) => filePreviewCtrl.pinDrawerOptimisticPreview(hId, box),
    openSheet: id => openSheet(id),
    renderInChatFileDrawerBody,
  });
  const {
    retryInlineMediaImage,
    retryAgentEmbedCard,
    hydrateInlineChatImages,
    openInlineImageCard,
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
    getRelayCtrl: () => nativeRelayCtrl,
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
    isHydratingSession: sid => hydratingWireSessionIds.has(sid),
    maybeRefreshStateOnChatOpen: () => {
      const sseOk = syncEngine.isSseHealthy();
      const hasFull = syncEngine.hasLoadedFullState();
      if (sseOk && hasFull) return;
      const inFlight = syncEngine.isStateFetchInFlight();
      const stalledInFlight = inFlight && syncEngine.getActiveFetchAgeMs() >= 6000;
      if (inFlight && !stalledInFlight) return;
      void syncEngine
        .fetchState({ silent: true, forceFresh: !inFlight, abortStale: stalledInFlight, preferFull: true })
        .finally(() => {
          if (!syncEngine.isSseHealthy()) syncEngine.connectSSE();
        });
    },
    findSessionGlobal,
    getNormalizedSessions,
    syncSessionReadToServer,
    clearHomeScreenAppBadge: () => clearHomeScreenAppBadge(),
    invalidateChatKey: opts => chatStageRenderer?.invalidateChatKey(opts),
    renderActiveChatStage: found => chatStageRenderer?.renderActiveChatStage(found),
    hydrateColdSessionTranscript: (...args) => chatStageRenderer?.hydrateColdSessionTranscript(...args),
    renderProjectStrip: sessions => { if (currentTab === 'chats') renderProjectStrip(sessions); },
    renderSessionList: sessions => { if (currentTab === 'chats') renderSessionList(sessions); },
    isListUserScrolling: () => Boolean(sessionListRenderer?.isListUserScrolling?.()),
    freezeListForExitTransition: ms => sessionListRenderer?.freezeForExitTransition?.(ms),
    deferListRenderWhileScrolling: fn => sessionListRenderer?.deferRenderWhileScrolling?.(fn),
    trackOverlay: (k, fn) => trackOverlay(k, fn),
    dismissOverlay: (k, fn) => dismissOverlay(k, fn),
    onBeforeCloseChat: () => overlayRouter?.cancelActiveSwipes?.(),
    onAfterCloseChat: info => perfDiag?.onChatExited?.(info),
    onUserNavigate: () => markUserNavigated(),
    closeSheet: id => closeSheet(id),
    maybeShowSwipeHint: () => maybeShowSwipeHint(),
    stopVoiceInput,
    stopAssistantSpeech,
    showToast: msg => showToast(msg),
  });
  const {
    readingBookmarks,
    completedReadingSigs,
    pendingRestoreScrollBySession,
    reconcileReadingBookmarks,
    clearPendingRestoreScroll,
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
    invalidateReplyBoundsCache,
    setupChatScrollWatcher,
  } = chatNavCtrl;

  async function sendPromptToSession(session, rawPromptText, opts = {}) {
    const text = String(rawPromptText || '').trim();
    const attachments = Array.isArray(opts?.attachments) ? opts.attachments.filter(Boolean) : [];
    if (!session || (!text && attachments.length === 0)) return false;
    const optimisticText = attachments.length > 0
      ? `${text}\n[📎 已附带 ${attachments.length} 个附件]`
      : text;
    const clientCmdId = `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const optMap = ensureOptimisticMsgsMap();
    const wireTr = Array.isArray(session._wireTranscript) ? session._wireTranscript : [];
    const probeOpt = { text: optimisticText, rawText: text };
    const baselineSameUserCount = wireTr.filter(
      m => m && m.role === 'user' && matchesOptimisticUserText(m.text, probeOpt)
    ).length;
    const baselineTotalCount = Number(session._wireTotalCount) || wireTr.length;
    const optEntry = {
      id: `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      cmdId: clientCmdId,
      text: optimisticText,
      rawText: text,
      time: Date.now(),
      baselineSameUserCount,
      baselineTotalCount,
    };
    const optList = optMap[session.id] || [];
    optList.push(optEntry);
    optMap[session.id] = optList.slice(-8);
    persistOptimisticMsgsMap();
    chatStageRenderer?.invalidateChatKey?.();
    if (activeSessionId === session.id) chatStageRenderer?.renderActiveChatStage?.();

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
        ...(attachments.length > 0 ? { attachments } : {}),
      });
      if (!res || res.ok === false) {
        optMap[session.id] = (optMap[session.id] || []).filter(item => item.id !== optEntry.id);
        persistOptimisticMsgsMap();
        showToast('❌ ' + (res?.error || '发送指令失败'));
        renderAll();
        return false;
      }
      if (!opts?.silentToast) {
        showToast(opts?.toastMessage || '📨 已发送新方案指令');
      }
    } catch (err) {
      optMap[session.id] = (optMap[session.id] || []).filter(item => item.id !== optEntry.id);
      persistOptimisticMsgsMap();
      showToast('❌ 发送失败：' + (err?.message || err));
      renderAll();
      return false;
    }
    scheduleFallbackStateSync();
    return true;
  }

  chatActionsCtrl = createChatActionsController({
    getActiveSessionId: () => activeSessionId,
    getComposerSessionId: () => outboxCtrl.getComposerSessionId(),
    getSelectedSessionModels: () => selectedSessionModels,
    findSessionGlobal,
    sendPromptToSession,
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
    deletePendingRestoreScroll: sid => clearPendingRestoreScroll(sid),
    setChatPinnedToBottom: v => chatNavCtrl.setChatPinnedToBottom(v),
    invalidateChatKey: opts => chatStageRenderer?.invalidateChatKey(opts),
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
    getAgyApprovalDraft,
    selectAgyApprovalOption,
    onAgyApprovalReasonInput,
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
    localTranscriptStore,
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
    invalidateChatKey: opts => chatStageRenderer?.invalidateChatKey(opts),
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    hydrateAntigravityPluginCards,
    renderAntigravityPluginSheetBody,
    openAntigravityPluginSheet,
    toggleRemoteAntigravityPlugin,
    uninstallRemoteAntigravityPlugin,
    waitForHostCommandResult,
    renderAntigravityRevertSheetBody,
    cancelAntigravityRevertSheet,
    openAntigravityRevertSheet,
    confirmAntigravityRevert,
    openConversationDeepLink,
  } = antigravityToolsCtrl;

  // Lazy-loaded PocketAgents Plugin Studio & GitHub Installer (separate async chunk)
  let pluginStudioInstance = null;
  let pluginStudioLoadPromise = null;
  function ensurePluginStudio() {
    if (pluginStudioInstance) return Promise.resolve(pluginStudioInstance);
    if (!pluginStudioLoadPromise) {
      pluginStudioLoadPromise = import('./plugins/pocketagents-plugin-studio.js')
        .then(mod => {
          pluginStudioInstance = mod.createPocketAgentsPluginStudio({
            getHubState: () => sessionStore.getHubState(),
            getActiveSessionId: () => activeSessionId,
            getLangPref: () => langPref,
            findSessionGlobal,
            dispatchHostCommand,
            waitForHostCommandResult,
            sendPromptToSession,
            compressImageFile,
            scheduleFallbackStateSync,
            fetchState,
            openSheet: id => openSheet(id),
            closeSheet: id => closeSheet(id),
            renderAll: () => renderAll(),
            showToast: msg => showToast(msg),
            onUpdateStatusChange: (hId, pId, st) => goalCopilotUi?.setPocketAgentsUpdateStatus?.(hId, pId, st),
            getExternalPluginInfo: pId => {
              const cfg = goalCopilotUi?.getPluginConfig?.();
              const entry = (cfg?.plugins || []).find(p => p && p.id === pId) || null;
              if (!entry) return null;
              const health = goalCopilotUi?.getPluginHealth?.(pId);
              return { ...entry, connected: health ? Boolean(health.connected) : undefined };
            },
            refreshExternalPluginPanel: (pId, sess) => goalCopilotUi?.refreshPanel?.(pId, sess),
            executeExternalPluginAction: async body => {
              const resp = await apiFetch('/api/copilot/action', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              });
              const data = await resp.json().catch(() => ({}));
              if (!resp.ok || !data.ok) {
                return { ok: false, error: data.error || `HTTP ${resp.status}` };
              }
              const s = findSessionGlobal(activeSessionId)?.session;
              if (s) void goalCopilotUi?.syncSessionPanel?.(s);
              return data;
            },
            getSessionToolboxItems: s => goalCopilotUi?.getSessionToolboxItems?.(s) || [],
            deactivateSessionPlugin: (s, id) => goalCopilotUi?.deactivateSessionPlugin?.(s, id),
            unmuteSessionPlugin: (s, pid) => goalCopilotUi?.unmuteSessionPlugin?.(s, pid),
            openPluginManagement: () => {
              clearOverlaysForNavigation(() => {
                rawCloseSheet('pluginToolboxSheet');
                if (document.body.classList.contains('mobile-chat-open')) {
                  rawCloseChat();
                }
                switchTab('settings');
                if (settingsPanel) {
                  settingsPanel.openSubpage('copilot');
                } else {
                  void loadSettingsPanel().then(panel => {
                    if (currentTab === 'settings') panel?.openSubpage?.('copilot');
                  });
                }
              }, 'settings-subpage', rawCloseSettingsSubpage);
            },
            openTriggerPlugin: id => window.copilotOpenOrReview?.(id),
          });
          return pluginStudioInstance;
        })
        .catch(err => {
          pluginStudioLoadPromise = null;
          showToast('❌ 加载插件工作台失败：' + (err?.message || err));
          throw err;
        });
    }
    return pluginStudioLoadPromise;
  }
  const lazyStudio = fn => (...args) =>
    pluginStudioInstance ? pluginStudioInstance[fn](...args) : void ensurePluginStudio().then(s => s[fn](...args));
  const openGitHubPluginInstallSheet = lazyStudio('openGitHubPluginInstallSheet');
  const checkPocketAgentsPluginUpdate = lazyStudio('checkPocketAgentsPluginUpdate');
  const togglePocketAgentsPluginRemote = lazyStudio('togglePocketAgentsPluginRemote');
  const uninstallPocketAgentsPluginRemote = lazyStudio('uninstallPocketAgentsPluginRemote');
  const openPluginStudioSheet = lazyStudio('openPluginStudioSheet');
  const openPluginToolboxSheet = lazyStudio('openPluginToolboxSheet');

  chatStageRenderer = createChatStageRenderer({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    hasLoadedFullState: () => syncEngine.hasLoadedFullState(),
    isApprovalPushSyncingForSession,
    isCompletedPushSyncingForSession,
    getGoalCopilotUi: () => goalCopilotUi,
    getTriageCtrl: () => triageCtrl,
    getInstallingAgyCliMap: () => hostMgmtCtrl?.installingAgyCliMap || {},
    getUpgradingHostMap: () => hostMgmtCtrl?.upgradingHostMap || {},
    getDismissedAgyCliBannerHosts: () => hostMgmtCtrl?.dismissedAgyCliBannerHosts || new Set(),
    expandedTranscriptBySession,
    hydratedWireTranscriptBySession,
    localTranscriptStore,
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
    isChatUserScrolling: () => chatNavCtrl.isChatUserScrolling(),
    isAnchorLatestReplyPending: sid => chatNavCtrl.isAnchorLatestReplyPending(sid),
    anchorChatToLatestReplyImmediate: box => chatNavCtrl.anchorChatToLatestReplyImmediate(box),
    pinChatToBottomImmediate: box => chatNavCtrl.pinChatToBottomImmediate(box),
    restoreChatScrollImmediate: (box, top) => chatNavCtrl.restoreChatScrollImmediate(box, top),
    scheduleChatPaintAndScrollSync: sid => chatNavCtrl.scheduleChatPaintAndScrollSync(sid),
    setScrollBottomVisible,
    invalidateReplyBoundsCache,
    renderChatReturnBanner,
    reconcileDeliveredComposerDraft,
    switchComposerSession,
    updateChatModelPill: (s, h) => updateChatModelPill(s, h),
    renderAttachmentStrip,
    isWechatVoiceMode,
    syncWechatHoldBtnState,
    renderAssistantFooterHtml,
    getDshQuestionDraft,
    getAgyApprovalDraft,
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

  // ==================== 1d. 列表渲染、模型选择、新建任务、会话操作、主机/推送与浮层手势路由 (Wave 5 模块化装配) ====================
  overlayRouter = createOverlayRouter({
    getLangPref: () => langPref,
    getCurrentTab: () => currentTab,
    getActiveSessionId: () => activeSessionId,
    getToken,
    getSettingsActiveSubpage: () => settingsPanel?.getActiveSubpage?.() || 'home',
    closeSettingsSubpage: () => closeSettingsSubpage(),
    clearDrawerChangedFiles: () => filePreviewCtrl.clearDrawerChangedFiles(),
    onCloseFileDrawer: () => {
      filePreviewCtrl.teardownDrawerMedia();
      onVideoContainerClosed();
    },
    stopVoiceInput,
    isDesktopSplitLayout,
    closeMobileChat,
    closeRelayStage: () => nativeRelayCtrl?.closeRelayStage?.(),
    getChatTouchDownAt: () => chatNavCtrl.getChatTouchDownAt(),
    setChatTouchDownAt: v => chatNavCtrl.setChatTouchDownAt(v),
    getPendingChatRenderAfterTouch: () => chatNavCtrl.getPendingChatRenderAfterTouch(),
    setPendingChatRenderAfterTouch: v => chatNavCtrl.setPendingChatRenderAfterTouch(v),
    renderActiveChatStage,
    isSseConnected: () => syncEngine.isSseConnected(),
    connectSSE,
    fetchState,
    reloadWithFreshAppShell,
    showToast: msg => showToast(msg),
  });
  const {
    setFileSheetExpanded,
    toggleFileSheetExpanded,
    rawCloseSheet,
    trackOverlay,
    openSheet,
    dismissOverlay,
    clearOverlaysForNavigation,
    closeSheet,
    setupChatSwipeBack,
    setupSettingsSubpageSwipeBack,
    setupSheetSwipeDismiss,
    setupStandaloneImageLongPressSave,
    maybeShowSwipeHint,
    forceHardUpgradeReload,
    setupMainViewportPullRefresh,
    setupOverlayGestures,
    setupInstallHint,
    dismissInstallHint,
  } = overlayRouter;

  modelPickerCtrl = createModelPickerController({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    getNewTaskHostId: () => newTaskCtrl?.getNewTaskHostId?.() || '',
    getNewTaskHarness: () => newTaskCtrl?.getNewTaskHarness?.() || 'dsh',
    findSessionGlobal,
    openSheet,
    closeSheet,
    showToast: msg => showToast(msg),
  });
  const {
    selectedSessionModels,
    updateChatModelPill,
    updateNewTaskModelPill,
    openModelPickerSheet,
    selectModelFromPicker,
  } = modelPickerCtrl;

  hostMgmtCtrl = createHostManagementController({
    getHubState: () => sessionStore.getHubState(),
    getCurrentHostId: () => currentHostId,
    getCurrentTab: () => currentTab,
    getActiveSessionId: () => activeSessionId,
    getLangPref: () => langPref,
    applyLangToDom,
    findSessionGlobal,
    apiFetch,
    dispatchHostCommand,
    fetchState,
    openSheet,
    closeSheet,
    invalidateSettingsKey: () => { lastRenderedSettingsKey = ''; },
    invalidateSessionList: () => { sessionListRenderer?.invalidate?.(); },
    renderSettingsTab: () => renderSettingsTab(),
    renderActiveChatStage,
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    toggleAddHostPanel,
    setAddHostOsTab,
    toggleHostSettingsCard,
    renderAddHostPanelHtml,
    refreshEnrollmentCode,
    revokeHostCredential,
    unrevokeHostCredential,
    activateFeishuHost,
    toggleHostRemoteMode,
    promptChangePassword,
    openMigrateWizard,
    renderMigrateWizard,
    swapMigrateHosts,
    setMigSwitchFeishu,
    setMigWipeSource,
    submitRealMigration,
    renderHostSheetList,
    openHostSheet,
    openTurboGuideSheet,
    requestHostAxPermission,
    dismissChatAgyCliBanner,
    installHostAgyCli,
    loginHostAgyCli,
    upgradeHostTurbo,
    setHostPermissionMode,
    setHarnessPermissionMode,
    setConversationPermissionMode,
    clearConversationAlwaysAllow,
    renderConversationPermissionSheet,
    openConversationPermissionSheet,
  } = hostMgmtCtrl;

  let memberMgmtLoadPromise = null;
  function loadMemberMgmtCtrl() {
    if (memberMgmtCtrl) return Promise.resolve(memberMgmtCtrl);
    if (!memberMgmtLoadPromise) {
      memberMgmtLoadPromise = import('./features/member-management-controller')
        .then(({ createMemberManagementController }) => {
          memberMgmtCtrl = createMemberManagementController({
            getHubState: () => sessionStore.getHubState(),
            getLangPref: () => langPref,
            apiFetch,
            fetchState,
            openSheet,
            closeSheet,
            invalidateSettingsKey: () => { lastRenderedSettingsKey = ''; },
            renderSettingsTab: () => renderSettingsTab(),
            copyText: (txt, opts) => copyText(txt, opts),
            showToast: msg => showToast(msg),
            onMemberLogout: () => {
              lockAndLogout();
              settingsPanel?.closeSubpage?.();
            },
          });
          lastRenderedSettingsKey = '';
          if (currentTab === 'settings') renderSettingsTab();
          return memberMgmtCtrl;
        })
        .catch(err => {
          memberMgmtLoadPromise = null;
          showToast('❌ 加载成员管理模块失败：' + (err?.message || err));
          return null;
        });
    }
    return memberMgmtLoadPromise;
  }
  const runMemberAction = (methodName, ...args) => {
    if (memberMgmtCtrl && typeof memberMgmtCtrl[methodName] === 'function') {
      return memberMgmtCtrl[methodName](...args);
    }
    return loadMemberMgmtCtrl().then(ctrl => ctrl?.[methodName]?.(...args));
  };
  const toggleMemberPasswordReveal = (...a) => runMemberAction('toggleMemberPasswordReveal', ...a);
  const copyMemberPasswordAction = (...a) => runMemberAction('copyMemberPasswordAction', ...a);
  const openMemberEditorSheet = (...a) => runMemberAction('openMemberEditorSheet', ...a);
  const onMemberEditorNameInput = (...a) => runMemberAction('onMemberEditorNameInput', ...a);
  const onMemberEditorPwdInput = (...a) => runMemberAction('onMemberEditorPwdInput', ...a);
  const toggleMemberEditorHost = (...a) => runMemberAction('toggleMemberEditorHost', ...a);
  const toggleMemberEditorHarness = (...a) => runMemberAction('toggleMemberEditorHarness', ...a);
  const selectMemberEditorPerm = (...a) => runMemberAction('selectMemberEditorPerm', ...a);
  const submitMemberEditorForm = (...a) => runMemberAction('submitMemberEditorForm', ...a);
  const openMemberInviteSheet = (...a) => runMemberAction('openMemberInviteSheet', ...a);
  const regenerateMemberInviteCode = (...a) => runMemberAction('regenerateMemberInviteCode', ...a);
  const updateMemberInviteOrigin = (...a) => runMemberAction('updateMemberInviteOrigin', ...a);
  const toggleMemberEnabledAction = (...a) => runMemberAction('toggleMemberEnabledAction', ...a);
  const rotateMemberPasswordAction = (...a) => runMemberAction('rotateMemberPasswordAction', ...a);
  const deleteMemberAction = (...a) => runMemberAction('deleteMemberAction', ...a);
  const restoreMemberAction = (...a) => runMemberAction('restoreMemberAction', ...a);
  const transferMemberToAdminAction = (...a) => runMemberAction('transferMemberToAdminAction', ...a);
  const purgeMemberAction = (...a) => runMemberAction('purgeMemberAction', ...a);
  const toggleArchivedMembersSection = (...a) => runMemberAction('toggleArchivedMembersSection', ...a);
  const logoutCurrentMember = () => {
    if (memberMgmtCtrl) return memberMgmtCtrl.logoutCurrentMember();
    if (!confirm('确定要退出当前登录吗？')) return;
    lockAndLogout();
    settingsPanel?.closeSubpage?.();
  };
  const ensureMemberMgmtLoaded = () => loadMemberMgmtCtrl();

  pushSecCtrl = createPushAndSecurityController({
    getHubState: () => sessionStore.getHubState(),
    getCurrentTab: () => currentTab,
    getLangPref: () => langPref,
    getSettingsPanel: () => settingsPanel,
    getOrCreateClientDeviceId,
    detectClientDeviceName,
    apiFetch,
    fetchState,
    invalidateSettingsKey: () => { lastRenderedSettingsKey = ''; },
    renderSettingsTab: () => renderSettingsTab(),
    showToast: msg => showToast(msg),
  });
  const {
    ensureLocalPushSubscriptionSynced,
    refreshPushStatus,
    disableIphonePush,
    subscribeIphonePush,
    sendTestPush,
    renderAccessApprovalBanner,
    toggleDeviceApprovalGuard,
    decideDeviceLoginRequest,
    decideHostJoinRequest,
    revokeTrustedDeviceById,
    sendTestSecurityAlert,
    clearSecurityAlerts,
  } = pushSecCtrl;

  let nativeRelayCtrl = null;
  let nativeRelayCtrlPromise = null;
  function ensureNativeRelayCtrl() {
    if (nativeRelayCtrl) return Promise.resolve(nativeRelayCtrl);
    if (!nativeRelayCtrlPromise) {
      nativeRelayCtrlPromise = import('./features/relay-controller').then(({ createNativeRelayController }) => {
        nativeRelayCtrl = createNativeRelayController({
          getHubState: () => sessionStore.getHubState(),
          apiFetch,
          fetchState,
          openSheet,
          closeSheet,
          openChat,
          closeMobileChat,
          rawCloseChat,
          isDesktopSplitLayout,
          trackOverlay: (k, fn) => trackOverlay(k, fn),
          dismissOverlay: (k, fn) => dismissOverlay(k, fn),
          clearOverlaysForNavigation: (fn, nextKind, nextCloseFn) => clearOverlaysForNavigation(fn, nextKind, nextCloseFn),
          mountSmartVideoElement: (el, opts) => mountSmartVideoElement(el, opts),
          onVideoContainerClosed: el => onVideoContainerClosed(el),
          openImageLightbox: opts => openImageLightbox(opts),
          openFullscreenHtmlOverlay: opts => htmlSandboxCtrl?.openFullscreenHtmlOverlay?.(opts),
          onStageMounted: () => overlayRouter?.setupRelaySwipeBack?.(),
          showToast: msg => showToast(msg),
          dispatchHostCommand,
          renderAll: () => renderAll(),
        });
        return nativeRelayCtrl;
      });
    }
    return nativeRelayCtrlPromise;
  }
  sessionListRenderer = createSessionListRenderer({
    isDemoMode,
    getHubState: () => sessionStore.getHubState(),
    getLangPref: () => langPref,
    applyLangToDom,
    getCurrentHostId: () => currentHostId,
    getCurrentProject: () => currentProject,
    setCurrentProject: p => { currentProject = p; },
    getActiveSessionId: () => activeSessionId,
    getSearchQuery: () => searchQuery,
    getToken,
    isAuthLockConfirmed: () => authClient.isAuthLockConfirmed(),
    hasLoadedInitialState: () => syncEngine.hasLoadedInitialState(),
    getReadingBookmarks: () => readingBookmarks,
    getCompletedReadingSigs: () => completedReadingSigs,
    reconcileReadingBookmarks,
    getNormalizedSessions,
    renderAddHostPanelHtml,
    isRelayRendererReady: () => Boolean(nativeRelayCtrl),
    renderHomeTopRelaysHtml: () => {
      const st = sessionStore.getHubState();
      if (st?.role === 'member') return '';
      if (nativeRelayCtrl) return nativeRelayCtrl.renderHomeTopRelaysHtml();
      if (Array.isArray(st?.relays) && st.relays.length > 0) {
        void ensureNativeRelayCtrl().then(() => renderAll());
      }
      return '';
    },
    renderHomeSettledRelaysHtml: opts => {
      const st = sessionStore.getHubState();
      if (st?.role === 'member') return '';
      if (nativeRelayCtrl) return nativeRelayCtrl.renderHomeSettledRelaysHtml(opts);
      if (Array.isArray(st?.relays) && st.relays.length > 0) {
        void ensureNativeRelayCtrl().then(() => renderAll());
      }
      return '';
    },
    clearSearch: () => clearSearch(),
  });
  const {
    renderProjectStrip,
    renderSessionList,
    dismissStep6QrBanner,
    resetSessionFilters,
  } = sessionListRenderer;

  newTaskCtrl = createNewTaskController({
    getHubState: () => sessionStore.getHubState(),
    getCurrentHostId: () => currentHostId,
    getLangPref: () => langPref,
    getNewTaskModel: () => modelPickerCtrl.getNewTaskModel(),
    setNewTaskModel: val => modelPickerCtrl.setNewTaskModel(val),
    updateNewTaskModelPill,
    composerAttachments,
    renderAttachmentStrip,
    openSheet,
    closeSheet,
    apiFetch,
    dispatchHostCommand,
    fetchState,
    isDictationActiveFor,
    flushVoiceInputBeforeSend,
    stopVoiceInput,
    showToast: msg => showToast(msg),
    getRelayCtrl: () => nativeRelayCtrl,
  });
  const {
    openNewTaskSheet,
    renderNewTaskForm,
    browseNewTaskDir,
    switchNewTaskPickerMode,
    openNewTaskProjectPickerSheet,
    filterNewTaskProjects,
    selectBrowsedNewTaskDir,
    openCreateUnderCurrentBrowseDir,
    onNewWorkspaceInput,
    confirmCreateNewWorkspace,
    renderNewTaskProjectPickerList,
    selectNewTaskHost,
    selectNewTaskHarness,
    selectNewTaskProject,
    fillQuickPrompt,
    submitNewTask,
  } = newTaskCtrl;

  sessionActionsCtrl = createSessionActionsController({
    getHubState: () => sessionStore.getHubState(),
    getActiveSessionId: () => activeSessionId,
    clearActiveSessionId: () => { activeSessionId = ''; },
    setCurrentHostId: id => { currentHostId = id; },
    setFileProjectCwd: cwd => filePreviewCtrl.setFileProjectCwd(cwd),
    getLangPref: () => langPref,
    getReadingBookmarks: () => readingBookmarks,
    getCompletedReadingSigs: () => completedReadingSigs,
    persistReadingBookmarks,
    markSessionCompletedNow,
    deletePendingRestoreScroll: sid => clearPendingRestoreScroll(sid),
    isChatStageCurrentlyOpen,
    snapshotCurrentChatMetrics,
    findSessionGlobal,
    syncSessionPinToServer,
    dispatchHostCommand,
    apiFetch,
    fetchState,
    openSheet,
    closeSheet,
    openChat,
    openInChatFileDrawer,
    closeMobileChat,
    copyText: (txt, opts) => copyText(txt, opts),
    invalidateSettingsKey: () => { lastRenderedSettingsKey = ''; },
    renderAll: () => renderAll(),
    showToast: msg => showToast(msg),
  });
  const {
    openCurrentSessionActions,
    openSessionActions,
    renderActionSheet,
    toggleReadingTargetSession,
    markTargetSessionReadFinished,
    togglePinTargetSession,
    saveInlineRename,
    shareTargetSession,
    openShareResultSheet,
    deleteShareRecord,
    openPairingCodeSheet,
    closePairingCodeSheet,
    updatePairingQrBaseOrigin,
    copyCurrentPairingLink,
    generateNewPairingCode,
    jumpToSessionFiles,
    deleteTargetSession,
  } = sessionActionsCtrl;

  function setNewTaskRelayMode(enabled) {
    if (sessionStore.getHubState()?.role === 'member') return;
    const cwd = newTaskCtrl?.getNewTaskCwd?.() || '';
    const ctx = {
      builderHostId: newTaskCtrl?.getNewTaskHostId?.() || '',
      cwd,
      project: cwd ? cwd.split(/[/\\]/).filter(Boolean).pop() || '' : '',
      harness: newTaskCtrl?.getNewTaskHarness?.() || 'antigravity-ide',
    };
    if (!enabled && !nativeRelayCtrl) return;
    void ensureNativeRelayCtrl().then(ctrl => ctrl.setNewTaskRelayMode(enabled, ctx));
  }

  function startRelayFromTargetSession() {
    if (sessionStore.getHubState()?.role === 'member') return;
    const sess = sessionActionsCtrl.getActionTargetSession?.();
    closeSheet('taskActionSheet');
    if (!sess) return;
    void ensureNativeRelayCtrl().then(ctrl => ctrl.startRelayFromSession(sess, {
      setNewTaskDraftTarget: newTaskCtrl.setNewTaskDraftTarget,
      openNewTaskSheet: newTaskCtrl.openNewTaskSheet,
    }));
  }

  // ==================== 2. 全局 UI 状态与持久化偏好 ====================
  // (浮层栈、模型选择与各业务模块状态已抽离至 ui/* 与 features/*)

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
  function getEffectiveTheme() {
    const domAttr = typeof document !== 'undefined' ? document.documentElement?.getAttribute?.('data-theme') : '';
    if (domAttr === 'dark') return 'dark';
    if (domAttr === 'light') return 'light';
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    )
      ? 'dark'
      : 'light';
  }
  function broadcastSandboxTheme(effective) {
    const nextTheme = effective === 'dark' ? 'dark' : 'light';
    const agyBg = nextTheme === 'dark' ? '#0f172a' : '#ffffff';
    document.querySelectorAll('.html-sandbox-preview.is-agy-ui').forEach(el => {
      el.style.background = agyBg;
      const f = el.querySelector('iframe');
      if (f) f.style.background = agyBg;
    });
    document.querySelectorAll('iframe[data-dsh-html-frame="1"], iframe[data-dsh-embed-id]').forEach(frame => {
      try {
        frame.contentWindow?.postMessage({ type: 'dsh:theme-change', theme: nextTheme }, '*');
      } catch { }
    });
  }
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
    const isDarkEffective = getEffectiveTheme() === 'dark';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDarkEffective ? '#0f172a' : '#ffffff');
    }
    broadcastSandboxTheme(isDarkEffective ? 'dark' : 'light');
  }
  function setThemePreference(nextPref) {
    try { localStorage.setItem('dsh_theme_pref', nextPref); } catch { }
    applyTheme(nextPref);
    lastRenderedSettingsKey = '';
    renderAll();
    void hydrateMermaidDiagramsIn(document.body);
  }
  applyTheme(themePref);
  try {
    window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => {
      if (themePref === 'system') applyTheme('system');
    });
  } catch { }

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
      if (typeof createDemoHubStateFn === 'function') {
        sessionStore.setHubState(createDemoHubStateFn(langPref), { reconcilePins: false });
      } else {
        void import('./demo-sandbox.js')
          .then(({ createDemoHubState }) => {
            createDemoHubStateFn = createDemoHubState;
            sessionStore.setHubState(createDemoHubState(langPref), { reconcilePins: false });
            renderAll();
            applyLangToDom(document.body, langPref);
          })
          .catch(() => { });
      }
      updateDemoBannerCopy();
    }
    chatStageRenderer.invalidateChatKey();
    chatStageRenderer.invalidateComposerKey();
    sessionListRenderer.invalidate();
    lastRenderedSettingsKey = '';
    lastTopHostLabel = '';
    lastTurboSig = '';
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

  // ---- 阅读进度续读、待读标记与审批一键返回状态 (已抽离至 chat/chat-reading-and-nav.js) ----

  function dismissLiveBanner() {
    liveBannerDismissed = true;
    renderSessionList();
  }

  // 标记 iOS 原生壳环境，确保 iPad / 横屏真机永远不套用桌面模拟边框
  const isNativeIosApp = Boolean(
    window.webkit?.messageHandlers?.dshAudio
    || window.webkit?.messageHandlers?.dshPush
    || window.webkit?.messageHandlers?.dshTheme
    || window.webkit?.messageHandlers?.pocketAgentsAudio
    || window.webkit?.messageHandlers?.pocketAgentsPush
    || /PocketAgentsShell/i.test(navigator.userAgent || '')
  );
  if (isNativeIosApp) {
    document.body.classList.add('native-ios-shell');
    document.documentElement?.classList?.add('native-ios-shell');
  } else {
    document.body.classList.remove('native-ios-shell');
    document.documentElement?.classList?.remove('native-ios-shell');
  }

  // 恢复桌面端视图模式偏好（默认 PhoneFrameMode，与原型图 100% 一致）
  const savedPreviewMode = localStorage.getItem('dsh_preview_mode') || 'phone';
  if (savedPreviewMode === 'desktop') {
    document.body.classList.remove('PhoneFrameMode');
    document.body.classList.add('DesktopSplitMode');
    document.body.classList.remove('mobile-chat-open');
    document.getElementById('btnPhoneMode')?.classList.remove('active');
    document.getElementById('btnDesktopMode')?.classList.add('active');
  } else {
    const initChatEl = document.getElementById('chatFullscreen');
    if (initChatEl && !initChatEl.classList.contains('open')) {
      initChatEl.classList.add('chat-dormant');
    }
  }

  function setPreviewMode(mode) {
    const isPhone = mode === 'phone';
    localStorage.setItem('dsh_preview_mode', mode);
    document.body.classList.toggle('PhoneFrameMode', isPhone);
    document.body.classList.toggle('DesktopSplitMode', !isPhone);
    if (!isPhone) {
      document.body.classList.remove('mobile-chat-open');
      document.getElementById('chatFullscreen')?.classList.remove('chat-dormant');
    } else {
      const chatEl = document.getElementById('chatFullscreen');
      if (chatEl && !chatEl.classList.contains('open')) {
        chatEl.classList.add('chat-dormant');
      }
    }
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

  // 文件浏览、会话操作、新建任务与迁移状态已抽离至 media/* 与 features/*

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
  let lastTopDotClass = '';
  let lastTopHostLabel = '';
  let lastTurboSig = '';
  let lastSearchBoxDisplay = '';
  let lastMainVpDisplay = '';
  let lastAiMountDisplay = '';

  function renderAll() {
    const hosts = hubState.hosts || [];
    if (!currentHostId || (currentHostId !== 'ALL_HOSTS' && !hosts.some(h => h.hostId === currentHostId))) {
      currentHostId = hubState.activeHostId && hosts.some(h => h.hostId === hubState.activeHostId)
        ? hubState.activeHostId
        : (hosts[0]?.hostId || 'ALL_HOSTS');
    }

    const mainVp = document.getElementById('mainViewport');
    const isMobileChatFullscreen = Boolean(
      document.body.classList.contains('mobile-chat-open') && !isDesktopSplitLayout()
    );
    const hasOpenOverlaySheet = Boolean(
      document.getElementById('inChatFileSheet')?.classList?.contains('open') ||
      document.getElementById('hostSheet')?.classList?.contains('open') ||
      document.getElementById('pluginDetailSheet')?.classList?.contains('open') ||
      document.getElementById('githubPluginInstallSheet')?.classList?.contains('open') ||
      document.getElementById('pluginStudioSheet')?.classList?.contains('open') ||
      document.getElementById('pluginToolboxSheet')?.classList?.contains('open') ||
      document.getElementById('relayFullscreen')?.classList?.contains('open') ||
      document.getElementById('relayExtendSheet')?.classList?.contains('open') ||
      triageCtrl?.isOpen?.()
    );
    // While user's finger or iOS momentum scroll is actively gliding on the mobile session list,
    // defer the ENTIRE renderAll() pass (including top-bar style/class writes!) so zero DOM/style
    // mutations can trigger iOS WebShell's document.body MutationObserver mid-scroll.
    if (
      currentTab === 'chats' &&
      !isDesktopSplitLayout() &&
      !isMobileChatFullscreen &&
      !hasOpenOverlaySheet &&
      sessionListRenderer.isListUserScrolling() &&
      mainVp?.querySelector?.('.session-list')
    ) {
      sessionListRenderer.deferRenderWhileScrolling(() => {
        if (currentTab !== 'chats' || document.body.classList.contains('mobile-chat-open')) return;
        renderAll();
      });
      return;
    }

    const totalSessions = hosts.reduce((acc, h) => acc + ((h.bridgeState?.tasks || []).length), 0);
    const currentHostObj = hosts.find(h => h.hostId === currentHostId);

    const dotEl = document.getElementById('topHostDot');
    const topHostNameEl = document.getElementById('topHostName');
    const isInitialSyncPending = Boolean(getToken()) && !authClient.isAuthLockConfirmed() && !syncEngine.hasLoadedInitialState() && hosts.length === 0;
    let nextDotClass = 'status-dot';
    let nextHostLabel = '';
    if (isInitialSyncPending) {
      nextDotClass = 'status-dot';
      nextHostLabel = '正在同步设备…';
    } else if (hosts.length === 0) {
      nextDotClass = 'status-dot offline';
      nextHostLabel = '未接入电脑 (0)';
    } else if (currentHostId === 'ALL_HOSTS') {
      const anyOnline = hosts.some(h => isHostLiveOnline(h));
      nextDotClass = 'status-dot' + (anyOnline ? '' : ' offline');
      nextHostLabel = hosts.length <= 1 && hosts[0]
        ? `${hosts[0].hostName} (${totalSessions})`
        : `全部电脑 (${totalSessions})`;
    } else if (currentHostObj) {
      nextDotClass = 'status-dot' + (isHostLiveOnline(currentHostObj) ? '' : ' offline');
      nextHostLabel = `${currentHostObj.hostName} (${(currentHostObj.bridgeState?.tasks || []).length})`;
    }
    if (dotEl && nextDotClass !== lastTopDotClass) {
      dotEl.className = nextDotClass;
      lastTopDotClass = nextDotClass;
    }
    const hostLabelChanged = Boolean(topHostNameEl && nextHostLabel && nextHostLabel !== lastTopHostLabel);
    if (hostLabelChanged) {
      topHostNameEl.textContent = nextHostLabel;
      lastTopHostLabel = nextHostLabel;
    }

    const turboBtn = document.getElementById('turboBadgeBtn');
    let turboChanged = false;
    if (turboBtn) {
      const refHost = currentHostObj || hosts.find(h => isHostLiveOnline(h)) || hosts[0];
      const refOnline = Boolean(refHost && isHostLiveOnline(refHost));
      const turbo = refHost?.bridgeState?.turbo;
      let tText = '🚀 点此提速';
      let tBg = '#eff6ff';
      let tColor = '#2563eb';
      let tBorder = '#bfdbfe';
      if (refHost && !refOnline) {
        tText = '⚪ 电脑离线';
        tBg = '#f1f5f9';
        tColor = '#64748b';
        tBorder = '#cbd5e1';
      } else if (turbo?.enabled && turbo?.accessibilityGranted !== false) {
        tText = turbo.engine === 'rust-native' ? '🦀 极速实时' : '⚡ 极速实时';
        tBg = '#ecfdf5';
        tColor = '#059669';
        tBorder = '#a7f3d0';
      } else if (turbo?.enabled && turbo?.accessibilityGranted === false) {
        tText = '⚠️ 需开权限';
        tBg = '#fffbeb';
        tColor = '#d97706';
        tBorder = '#fde68a';
      }
      const nextTurboSig = `${tText}|${tBg}|${tColor}|${tBorder}`;
      if (nextTurboSig !== lastTurboSig) {
        turboBtn.textContent = tText;
        turboBtn.style.background = tBg;
        turboBtn.style.color = tColor;
        turboBtn.style.borderColor = tBorder;
        lastTurboSig = nextTurboSig;
        turboChanged = true;
      }
    }

    const searchBox = document.getElementById('searchAndFilterBox');
    const aiMount = document.getElementById('aiTabMount');
    const wantSettingsTab = currentTab === 'settings';
    const wantAiTab = currentTab === 'ai';
    if (document.body.classList.contains('tab-settings-active') !== wantSettingsTab) {
      document.body.classList.toggle('tab-settings-active', wantSettingsTab);
    }
    if (document.body.classList.contains('tab-ai-active') !== wantAiTab) {
      document.body.classList.toggle('tab-ai-active', wantAiTab);
    }
    const nextMainDisplay = wantAiTab ? 'none' : '';
    if (mainVp && nextMainDisplay !== lastMainVpDisplay) {
      mainVp.style.display = nextMainDisplay;
      lastMainVpDisplay = nextMainDisplay;
    }
    const nextAiDisplay = wantAiTab ? 'flex' : 'none';
    if (aiMount && nextAiDisplay !== lastAiMountDisplay) {
      aiMount.style.display = nextAiDisplay;
      lastAiMountDisplay = nextAiDisplay;
    }
    const setSearchDisplay = val => {
      if (searchBox && val !== lastSearchBoxDisplay) {
        searchBox.style.display = val;
        lastSearchBoxDisplay = val;
      }
    };
    let normalizedSessions = null;
    if (currentTab === 'chats') {
      setSearchDisplay(hosts.length === 0 ? 'none' : 'block');
      if (isMobileChatFullscreen) {
        // Mobile fullscreen chat covers the session list; skip O(N) normalization without wiping
        // `lastRenderedListKey` so exiting chat back to the list avoids a synchronous 90-row innerHTML rebuild.
      } else {
        normalizedSessions = getNormalizedSessions();
        renderProjectStrip(normalizedSessions);
        renderSessionList(normalizedSessions);
      }
      nativeRelayCtrl?.onHubStateUpdated?.();
    } else if (currentTab === 'ai') {
      setSearchDisplay('none');
    } else if (currentTab === 'files') {
      setSearchDisplay('none');
      renderFilesTab(document.getElementById('mainViewport'));
    } else {
      setSearchDisplay('none');
      renderSettingsTab();
    }
    // 桌面双栏的「代码」页是独立容器，也要跟着刷新
    if (filePreviewCtrl.getDesktopStageMode() === 'code') renderFilePanes();

    // 如果有打开且可见的会话，增量更新聊天窗口（手机端退回列表后绝不在后台重绘已关闭的隐藏聊天 DOM）
    const isChatStageVisible = Boolean(
      isDesktopSplitLayout() || document.body.classList.contains('mobile-chat-open')
    );
    if (activeSessionId && isChatStageVisible) {
      renderActiveChatStage();
    } else if (!activeSessionId && window.innerWidth >= 769 && document.body.classList.contains('DesktopSplitMode')) {
      if (!normalizedSessions) normalizedSessions = getNormalizedSessions();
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
    pluginStudioInstance?.onStateUpdated?.();
    triageCtrl?.onStateUpdated();
    if (langPref === 'en') {
      if (hostLabelChanged && topHostNameEl) applyLangToDom(topHostNameEl, langPref);
      if (turboChanged && turboBtn) applyLangToDom(turboBtn, langPref);
      if (currentTab === 'files' && mainVp) applyLangToDom(mainVp, langPref);
      if (filePreviewCtrl.getDesktopStageMode() === 'code') {
        const codePane = document.getElementById('desktopStageCodePane');
        if (codePane) applyLangToDom(codePane, langPref);
      }
      const inChatSheetEl = document.getElementById('inChatFileSheet');
      if (inChatSheetEl?.classList.contains('open')) applyLangToDom(inChatSheetEl, langPref);
      const hostSheetEl = document.getElementById('hostSheet');
      if (hostSheetEl?.classList.contains('open')) applyLangToDom(hostSheetEl, langPref);
      const pluginSheetEl = document.getElementById('pluginDetailSheet');
      if (pluginSheetEl?.classList.contains('open')) applyLangToDom(pluginSheetEl, langPref);
    }
  }

  // ==================== 5-11. 列表、新建任务、会话操作与主机面板 (已抽离至 features/*.js) ====================

  goalCopilotUi = createGoalCopilotUi({
    getToken,
    getHubState: () => sessionStore.getHubState(),
    isHostLiveOnline,
    getPluginStudioSync: () => pluginStudioInstance,
    preloadPluginStudio: () => {
      void ensurePluginStudio().then(() => {
        goalCopilotUi?.renderForActiveSession?.();
        lastRenderedSettingsKey = '';
        settingsPanel?.invalidate?.();
        if (currentTab === 'settings') renderSettingsTab();
      }).catch(() => {});
    },
    getActiveSession: () => {
      const f = findSessionGlobal(activeSessionId);
      return f ? f.session : null;
    },
    esc,
    showToast,
    copyText,
    autoGrowComposer,
    sendPromptToActiveSession,
    sendPromptToSession,
    onPluginConfigChanged: () => {
      lastRenderedSettingsKey = '';
      settingsPanel?.invalidate?.();
      if (currentTab === 'settings') renderSettingsTab();
    },
    rerenderSettings: () => {
      lastRenderedSettingsKey = '';
      settingsPanel?.invalidate?.();
      if (currentTab === 'settings') renderSettingsTab();
    },
  });

  let sessionSyncStatusText = '';
  let sessionSyncOptimisticPolicy = null;
  let sessionSyncDebounceTimer = null;
  let sessionSyncClearStatusTimer = null;
  let sessionSyncPendingPatch = null;

  let settingsPanelLoadPromise = null;
  function loadSettingsPanel() {
    if (settingsPanel) return Promise.resolve(settingsPanel);
    if (!settingsPanelLoadPromise) {
      settingsPanelLoadPromise = import('./settings/settings-panel.js')
        .then(({ createSettingsPanel }) => {
          settingsPanel = createSettingsPanel({
            getState: () => ({
              hubState,
              sessionSyncPolicyOverride: sessionSyncOptimisticPolicy,
              themePref,
              langPref,
              cachedPushStatusText: pushSecCtrl.getCachedPushStatusText(),
              cachedPushStatusColor: pushSecCtrl.getCachedPushStatusColor(),
              cachedPushDeviceListText: pushSecCtrl.getCachedPushDeviceListText(),
              sessionSyncStatusText,
              upgradingHostMap: hostMgmtCtrl.upgradingHostMap,
              installingAgyCliMap: hostMgmtCtrl.installingAgyCliMap,
              currentDeviceId: getOrCreateClientDeviceId(),
              tokenTail: getToken().slice(-4),
              walkActive: Boolean(typeof window !== 'undefined' && window.__dshWalkModeOpen),
            }),
            getViewport: () => document.getElementById('mainViewport'),
            getCopilotSummaryText: () => goalCopilotUi.getPluginSummaryText(),
            getPluginStateSig: () => goalCopilotUi.getPluginStateSig(),
            renderCopilotSettingsSubpageHtml: () => goalCopilotUi.renderSettingsSubpageHtml(),
            renderMembersSettingsSubpageHtml: () => {
              if (memberMgmtCtrl) return memberMgmtCtrl.renderSettingsSubpageHtml();
              void loadMemberMgmtCtrl();
              return `<div class="ios-card" style="padding:28px 16px;text-align:center;color:var(--muted);font-size:13px;">⏳ 正在加载成员管理…</div>`;
            },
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
          lastRenderedSettingsKey = '';
          if (currentTab === 'settings') renderSettingsTab();
          return settingsPanel;
        })
        .catch(err => {
          settingsPanelLoadPromise = null;
          showToast('❌ 加载设置页失败：' + (err?.message || err));
          return null;
        });
    }
    return settingsPanelLoadPromise;
  }

  window.addEventListener('dsh:voice-config', () => {
    lastRenderedSettingsKey = '';
    settingsPanel?.invalidate?.();
    if (currentTab === 'settings') {
      renderSettingsTab();
    }
  });

  window.addEventListener('dsh:walk-state', () => {
    lastRenderedSettingsKey = '';
    settingsPanel?.invalidate?.();
    if (currentTab === 'settings') {
      renderSettingsTab();
    }
  });

  function setSessionSyncUiStatus(text, { clearAfterMs = 0 } = {}) {
    sessionSyncStatusText = String(text || '');
    if (sessionSyncClearStatusTimer) {
      clearTimeout(sessionSyncClearStatusTimer);
      sessionSyncClearStatusTimer = null;
    }
    if (clearAfterMs > 0 && sessionSyncStatusText) {
      sessionSyncClearStatusTimer = setTimeout(() => {
        sessionSyncClearStatusTimer = null;
        sessionSyncStatusText = '';
        lastRenderedSettingsKey = '';
        settingsPanel?.invalidate?.();
        if (currentTab === 'settings') renderSettingsTab();
      }, clearAfterMs);
    }
    lastRenderedSettingsKey = '';
    settingsPanel?.invalidate?.();
    if (currentTab === 'settings') renderSettingsTab();
  }

  async function flushSessionSyncPolicyUpdate({ reset = false } = {}) {
    const payload = reset
      ? { reset: true }
      : (sessionSyncPendingPatch || {});
    sessionSyncPendingPatch = null;
    try {
      const resp = await apiFetch('/api/session-sync-policy', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok) {
        if (!sessionSyncPendingPatch) sessionSyncOptimisticPolicy = null;
        setSessionSyncUiStatus('⚠️ 保存失败，请重试', { clearAfterMs: 3500 });
        showToast(data?.error || '保存对话同步配置失败');
        return { ok: false };
      }
      if (data.sessionSyncPolicy) {
        hubState.sessionSyncPolicy = normalizeSessionSyncPolicy(data.sessionSyncPolicy);
      }
      if (!sessionSyncPendingPatch) {
        sessionSyncOptimisticPolicy = null;
      }
      const notifiedCount = Array.isArray(data.notifiedHosts) ? data.notifiedHosts.length : 0;
      setSessionSyncUiStatus(
        notifiedCount > 0 ? `✅ 已同步 ${notifiedCount} 台电脑` : '✅ 已保存',
        { clearAfterMs: 3800 },
      );
      if (syncEngine && typeof syncEngine.fetchState === 'function') {
        void syncEngine.fetchState({ silent: true, force: true });
        setTimeout(() => {
          void syncEngine.fetchState({ silent: true, force: true });
        }, 900);
      }
      return data;
    } catch {
      if (!sessionSyncPendingPatch) sessionSyncOptimisticPolicy = null;
      setSessionSyncUiStatus('⚠️ 网络波动，保存失败', { clearAfterMs: 3500 });
      showToast('保存对话同步配置失败，请稍后重试');
      return { ok: false };
    }
  }

  function queueSessionSyncPolicyMutation(patch = {}, { immediate = false, reset = false } = {}) {
    if (sessionSyncDebounceTimer) {
      clearTimeout(sessionSyncDebounceTimer);
      sessionSyncDebounceTimer = null;
    }
    const cur = normalizeSessionSyncPolicy(sessionSyncOptimisticPolicy || hubState.sessionSyncPolicy);
    if (reset) {
      const nextReset = normalizeSessionSyncPolicy({
        ...DEFAULT_SESSION_SYNC_POLICY,
        updatedAt: Date.now(),
      });
      sessionSyncOptimisticPolicy = nextReset;
      hubState.sessionSyncPolicy = nextReset;
      sessionSyncPendingPatch = null;
      setSessionSyncUiStatus('⏳ 正在恢复默认并同步…');
      void flushSessionSyncPolicyUpdate({ reset: true });
      return;
    }
    const nextLimits = {
      ...cur.harnessLimits,
      ...(patch.harnessLimits || {}),
    };
    const nextPol = normalizeSessionSyncPolicy(
      {
        ...cur,
        ...patch,
        harnessLimits: nextLimits,
        updatedAt: Date.now(),
      },
      cur,
    );
    sessionSyncOptimisticPolicy = nextPol;
    hubState.sessionSyncPolicy = nextPol;
    sessionSyncPendingPatch = {
      pinnedExemptFromLimit: nextPol.pinnedExemptFromLimit,
      hideInactiveDays: nextPol.hideInactiveDays,
      harnessLimits: { ...nextPol.harnessLimits },
    };
    setSessionSyncUiStatus('⏳ 正在保存并同步…');
    if (immediate) {
      void flushSessionSyncPolicyUpdate();
    } else {
      sessionSyncDebounceTimer = setTimeout(() => {
        sessionSyncDebounceTimer = null;
        void flushSessionSyncPolicyUpdate();
      }, 280);
    }
  }

  function toggleSessionSyncPinnedExempt() {
    const cur = normalizeSessionSyncPolicy(sessionSyncOptimisticPolicy || hubState.sessionSyncPolicy);
    queueSessionSyncPolicyMutation({ pinnedExemptFromLimit: !cur.pinnedExemptFromLimit }, { immediate: true });
  }

  function setSessionSyncHideDays(days) {
    const cleanDays = Math.max(0, Number(days) || 0);
    const cur = normalizeSessionSyncPolicy(sessionSyncOptimisticPolicy || hubState.sessionSyncPolicy);
    if (cur.hideInactiveDays === cleanDays) return;
    queueSessionSyncPolicyMutation({ hideInactiveDays: cleanDays }, { immediate: true });
  }

  function stepSessionSyncHarnessLimit(harnessId, delta) {
    const key = String(harnessId || '').trim();
    if (!key) return;
    const cur = normalizeSessionSyncPolicy(sessionSyncOptimisticPolicy || hubState.sessionSyncPolicy);
    const curVal = Number(cur.harnessLimits?.[key] ?? 20);
    const nextVal = clampSessionSyncLimit(curVal + (Number(delta) || 0), curVal);
    if (nextVal === curVal) return;
    queueSessionSyncPolicyMutation({ harnessLimits: { [key]: nextVal } }, { immediate: false });
  }

  function resetSessionSyncPolicy() {
    queueSessionSyncPolicyMutation({}, { immediate: true, reset: true });
  }

  function rawCloseSettingsSubpage() {
    settingsPanel?.closeSubpage?.();
  }

  function openSettingsSubpage(page, param = '') {
    if (settingsPanel) {
      settingsPanel.openSubpage(page, param);
      if (settingsPanel.getActiveSubpage() !== 'home') {
        trackOverlay('settings-subpage', rawCloseSettingsSubpage);
      }
      return;
    }
    void loadSettingsPanel().then(panel => {
      if (!panel) return;
      panel.openSubpage(page, param);
      if (panel.getActiveSubpage() !== 'home') {
        trackOverlay('settings-subpage', rawCloseSettingsSubpage);
      }
    });
  }

  function closeSettingsSubpage() {
    dismissOverlay('settings-subpage', rawCloseSettingsSubpage);
  }

  function renderSettingsTab() {
    const vp = document.getElementById('mainViewport');
    if (!settingsPanel) {
      if (vp && !vp.querySelector('[data-settings-loading="1"]')) {
        vp.innerHTML = `<div data-settings-loading="1" style="padding:48px 16px;text-align:center;color:var(--muted);font-size:13px;">${langPref === 'en' ? '⚙️ Loading settings…' : '⚙️ 正在加载设置页…'}</div>`;
      }
      void loadSettingsPanel();
      return;
    }
    if (!lastRenderedSettingsKey) {
      settingsPanel.invalidate();
      lastRenderedSettingsKey = 'delegated';
    }
    settingsPanel.render(vp);
  }

  // ==================== 12-13. 主机管理、迁移向导与 iOS/Web 推送 (已抽离至 features/*.js) ====================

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

  function switchTab(tab, opts = {}) {
    if (!opts?.fromPushSync && tab !== currentTab) {
      markUserNavigated();
    }
    if (tab === 'settings' && currentTab === 'settings' && settingsPanel?.getActiveSubpage?.() !== 'home') {
      closeSettingsSubpage();
      return;
    }
    if (currentTab === 'settings' && tab !== 'settings' && settingsPanel?.getActiveSubpage?.() !== 'home') {
      closeSettingsSubpage();
    }
    currentTab = tab;
    document.body.classList.toggle('tab-settings-active', currentTab === 'settings');
    document.body.classList.toggle('tab-ai-active', currentTab === 'ai');
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    const tabBtn = document.getElementById('tab-' + tab);
    if (tabBtn) tabBtn.classList.add('active');
    if (tab === 'files') {
      const hosts = hubState.hosts || [];
      const host = currentHostId === 'ALL_HOSTS' ? hosts[0] : hosts.find(h => h.hostId === currentHostId);
      if (host && !host.lastFsListing) {
        const projs = getHostProjects(host);
        const firstTask = (host.bridgeState?.tasks || [])[0];
        if (projs[0]) {
          void requestDirList(host.hostId, firstTask?.id || '', projs[0].cwd, '');
        }
      }
    }
    window.dispatchEvent(new CustomEvent('dsh:tab-change', { detail: { tab: currentTab } }));
    renderAll();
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

  async function copyText(text, opts = {}) {
    const safeOpts = opts && typeof opts === 'object' ? opts : {};
    const successMessage = safeOpts.successMessage || '📋 已复制到剪贴板';
    const title = safeOpts.title || '📋 复制内容';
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

  // ==================== 15. 极速引擎/CLI 安装、手势返回与浮层路由 (已抽离至 features/* 与 ui/overlay-router.js) ====================

  // ==================== 16. SSE 实时流与轮询同步 ====================
  // 返回 { ok, unauthorized?, error? }：调用方（尤其是登录）需要知道失败原因，
  // 不能再把所有异常吞掉，否则「密码错了」会被误报成「解锁成功」。
  // preservePreviewUiState 已抽离至 media/file-preview-controller.js

  function tryOpenDeepLinkTarget({ hostId, agentId, fromApprovalJump = false, fromPushSync = false } = {}) {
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
        if (currentTab !== 'chats') switchTab('chats', { fromPushSync: Boolean(fromPushSync) });
        openChat(found.session.id, {
          fromApprovalJump: Boolean(fromApprovalJump),
          fromPushSync: Boolean(fromPushSync),
        });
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
    if (tryOpenDeepLinkTarget({
      hostId: pendingDeepLinkHostId,
      agentId: pendingDeepLinkTaskId,
      fromApprovalJump: pendingDeepLinkFromApprovalJump,
      fromPushSync: true,
    })) {
      pendingDeepLinkHostId = '';
      pendingDeepLinkTaskId = '';
      pendingDeepLinkFromApprovalJump = false;
    }
  }

  let lastPushTapDedupKey = '';
  let lastPushTapDedupAt = 0;

  function handlePushTargetOpenAndSync(payload = {}) {
    const targetHostId = String(payload?.hostId || '').trim();
    const targetAgentId = String(payload?.agentId || '').trim();
    const isApprovalPush = payload?.type === 'approval' || payload?.type === 'question';
    const isCompletedPush = payload?.type === 'completed' || payload?.type === 'task_concluded' || payload?.type === 'interrupted';
    const syncToken = Date.now();
    // Deduplicate rapid identical push-tap bursts from iOS WebShellView (handleNotificationTap +
    // didBecomeActive flushPendingTapIfPossible firing within milliseconds for the same tap).
    const tapDedupKey = [
      String(payload?.type || '').trim(),
      targetHostId,
      targetAgentId,
      String(payload?.code || '').trim().toUpperCase(),
      String(payload?.turnKey || '').trim(),
    ].join('|');
    if (
      tapDedupKey &&
      tapDedupKey === lastPushTapDedupKey &&
      syncToken - lastPushTapDedupAt < 1200
    ) {
      return;
    }
    lastPushTapDedupKey = tapDedupKey;
    lastPushTapDedupAt = syncToken;
    const pushSyncSeq = ++latestPushSyncSeq;
    const beforeSess = targetAgentId ? findSessionGlobal(targetAgentId)?.session : null;
    const beforeMsgCount = Array.isArray(beforeSess?.transcript) ? beforeSess.transcript.length : 0;
    const beforeLastText = String(beforeSess?.rawLastPreview || beforeSess?.lastPreview || '');
    const beforeApprovalCode = String(beforeSess?.approvalObj?.code || '');
    if (isApprovalPush && targetAgentId) {
      pendingApprovalPushSync = { agentId: targetAgentId, at: syncToken };
      const pushCode = String(payload?.code || '').trim().toUpperCase();
      const pushKind = String(payload?.kind || '').trim();
      const hasPushQuestions = Array.isArray(payload?.questions) && payload.questions.length > 0;
      const canReplaceExisting = !beforeApprovalCode || Boolean(beforeSess?.approvalObj?.settling) || beforeApprovalCode.toUpperCase() !== pushCode;
      const canShowOptimisticHint = Boolean(pushCode && canReplaceExisting && (pushKind !== 'question' || hasPushQuestions));
      if (canShowOptimisticHint) {
        sessionStore.setPushApprovalHint({
          hostId: targetHostId,
          agentId: targetAgentId,
          approval: {
            code: pushCode,
            agentId: targetAgentId,
            harness: String(payload?.harness || (targetAgentId.startsWith('agy-ide:') ? 'antigravity-ide' : '')).trim(),
            ...(pushKind ? { kind: pushKind } : (hasPushQuestions ? { kind: 'question' } : {})),
            toolName: String(payload?.toolName || (hasPushQuestions ? 'ask_user_question' : 'run_command')).trim(),
            promptTitle: String(payload?.title || '').trim(),
            subtitle: String(payload?.subtitle || '').trim(),
            commandLine: String(payload?.commandLine || '').trim(),
            reason: String(payload?.commandLine || payload?.title || (hasPushQuestions ? '请做出选择以继续' : '请求执行权限')).trim(),
            ...(Array.isArray(payload?.options) && payload.options.length > 0 ? { options: payload.options } : {}),
            ...(hasPushQuestions ? { questions: payload.questions } : {}),
            createdAt: syncToken,
          },
        });
      }
    }
    if (isCompletedPush && targetAgentId) {
      pendingCompletedPushSync = { agentId: targetAgentId, at: syncToken };
    }
    if (targetAgentId || targetHostId) {
      const openedNow = tryOpenDeepLinkTarget({
        hostId: targetHostId,
        agentId: targetAgentId,
        fromApprovalJump: isApprovalPush,
        fromPushSync: true,
      });
      if (!openedNow) {
        pendingDeepLinkHostId = targetHostId;
        pendingDeepLinkTaskId = targetAgentId;
        pendingDeepLinkFromApprovalJump = isApprovalPush;
      }
    }
    const pushNavEpoch = userNavigationEpoch;
    syncEngine.handlePushNotificationSync({
      forceReconnect: true,
      preferFull: true,
      onAfterFetch: () => {
        if (targetAgentId) {
          sessionStore.clearPushApprovalHint(targetAgentId);
        }
        if (pendingApprovalPushSync.at === syncToken) {
          pendingApprovalPushSync = { agentId: '', at: 0 };
        }
        if (pendingCompletedPushSync.at === syncToken) {
          pendingCompletedPushSync = { agentId: '', at: 0 };
        }
        if (pushSyncSeq !== latestPushSyncSeq || userNavigationEpoch !== pushNavEpoch) {
          return;
        }
        if (targetAgentId && (activeSessionId !== targetAgentId || !chatNavCtrl.isChatStageCurrentlyOpen())) {
          tryOpenDeepLinkTarget({
            hostId: targetHostId,
            agentId: targetAgentId,
            fromApprovalJump: isApprovalPush,
            fromPushSync: true,
          });
          return;
        }
        if (targetAgentId && activeSessionId === targetAgentId && chatNavCtrl.isChatStageCurrentlyOpen()) {
          const afterSess = findSessionGlobal(targetAgentId)?.session;
          const afterMsgCount = Array.isArray(afterSess?.transcript) ? afterSess.transcript.length : 0;
          const afterLastText = String(afterSess?.rawLastPreview || afterSess?.lastPreview || '');
          const afterApprovalCode = String(afterSess?.approvalObj?.code || '');
          const contentChanged =
            !beforeSess ||
            afterMsgCount !== beforeMsgCount ||
            afterLastText !== beforeLastText ||
            afterApprovalCode !== beforeApprovalCode;
          chatStageRenderer?.invalidateChatKey?.();
          if (isApprovalPush) {
            clearPendingRestoreScroll(targetAgentId);
            chatNavCtrl.setChatPinnedToBottom(true);
          } else if (contentChanged && !chatNavCtrl.isChatUserScrolling()) {
            chatNavCtrl.reanchorLatestTurn(targetAgentId);
          }
          renderActiveChatStage();
          if (isApprovalPush || contentChanged) {
            chatNavCtrl.scheduleChatPaintAndScrollSync(targetAgentId);
          }
        }
      },
    });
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
          handlePushTargetOpenAndSync(msg.data);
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

  // Access Approval & Device Security 已抽离至 features/push-and-security-controller.js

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
    toggleSpeakFilePreview,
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
    setNewTaskRelayMode,
    toggleNewTaskRelayAdjust: () => nativeRelayCtrl?.toggleNewTaskRelayAdjust?.(),
    selectRelayVerifierHost: id => nativeRelayCtrl?.selectRelayVerifierHost?.(id),
    selectRelayMaxRounds: n => nativeRelayCtrl?.selectRelayMaxRounds?.(n),
    selectRelayStartMode: m => nativeRelayCtrl?.selectRelayStartMode?.(m),
    toggleRelayAutoApproveSafe: () => nativeRelayCtrl?.toggleRelayAutoApproveSafe?.(),
    startRelayFromTargetSession,
    openRelayStage: id => void ensureNativeRelayCtrl().then(c => c.openRelayStage(id)),
    closeRelayStage: () => nativeRelayCtrl?.closeRelayStage?.(),
    openRelaySubChat: role => void ensureNativeRelayCtrl().then(c => c.openRelaySubChat(role)),
    openRelaySubChatById: (id, role) => void ensureNativeRelayCtrl().then(c => c.openRelaySubChatById(id, role)),
    returnToRelayOverview: () => nativeRelayCtrl?.returnToRelayOverview?.(),
    toggleRelayGuardDetails: () => nativeRelayCtrl?.toggleGuardDetails?.(),
    toggleRelayChangedFiles: () => nativeRelayCtrl?.toggleChangedFiles?.(),
    toggleRelayDiagnostics: () => nativeRelayCtrl?.toggleDiagnostics?.(),
    toggleRelayDiagnosticsAll: () => nativeRelayCtrl?.toggleDiagnosticsAll?.(),
    copyRelayDiagnostics: () => nativeRelayCtrl?.copyRelayDiagnostics?.(),
    askRelaySecretary: q => nativeRelayCtrl?.askRelaySecretary?.(q),
    runRelaySecretaryDecision: idx => nativeRelayCtrl?.runRelaySecretaryDecision?.(idx),
    openRelayVoiceSecretary: () => nativeRelayCtrl?.openRelayVoiceSecretary?.(),
    openRelayScreenshot: idx => nativeRelayCtrl?.openRelayScreenshot?.(idx),
    openRelayLivePreview: () => nativeRelayCtrl?.openRelayLivePreview?.(),
    openRelayExtendSheet: id => void ensureNativeRelayCtrl().then(c => c.openRelayExtendSheet(id)),
    selectRelayExtendPreset: v => nativeRelayCtrl?.selectRelayExtendPreset?.(v),
    submitRelayExtend: () => nativeRelayCtrl?.submitRelayExtend?.(),
    confirmActiveRelayScope: () => nativeRelayCtrl?.confirmActiveRelayScope?.(),
    sendRelayIntervene: () => nativeRelayCtrl?.sendRelayIntervene?.(),
    pauseActiveRelay: () => nativeRelayCtrl?.pauseActiveRelay?.(),
    resumeActiveRelay: opts => nativeRelayCtrl?.resumeActiveRelay?.(opts),
    resumeRelayById: (id, opts) => void ensureNativeRelayCtrl().then(c => c.resumeRelayById?.(id, opts)),
    resolveActiveRelayDispute: side => nativeRelayCtrl?.resolveActiveRelayDispute?.(side),
    settleActiveRelay: action => nativeRelayCtrl?.settleActiveRelay?.(action),
    approveRelayInlineCommand: (h, c, a, ok) => nativeRelayCtrl?.approveRelayInlineCommand?.(h, c, a, ok),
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
    setAddHostOsTab,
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
    toggleSessionSyncPinnedExempt,
    setSessionSyncHideDays,
    stepSessionSyncHarnessLimit,
    resetSessionSyncPolicy,
    refreshPushStatus,
    disableIphonePush,
    activateFeishuHost,
    toggleHostRemoteMode,
    promptChangePassword,
    openMigrateWizard,
    renderMigrateWizard,
    swapMigrateHosts,
    setMigSwitchFeishu,
    setMigWipeSource,
    submitRealMigration,
    urlBase64ToUint8Array,
    isIosDevice,
    isStandaloneApp,
    subscribeIphonePush,
    sendTestPush,
    __dshHandleNativePushTap: (payload = {}) => {
      try {
        handlePushTargetOpenAndSync(payload);
        if (window.__dshWalkModeOpen && typeof window.__dshWalkStartReplyForPush === 'function') {
          window.__dshWalkStartReplyForPush(payload);
        }
      } catch { }
    },
    __dshOnAppForeground: () => {
      try {
        syncEngine.resumeForegroundSync({ fromBackground: true, force: true });
      } catch { }
    },
    getDshQuestionDraft,
    toggleDshQuestionOption,
    onDshQuestionCustomInput,
    submitDshQuestionAnswers,
    onAgyApprovalReasonInput,
    openMemberEditorSheet,
    onMemberEditorNameInput,
    onMemberEditorPwdInput,
    toggleMemberEditorHost,
    toggleMemberEditorHarness,
    selectMemberEditorPerm,
    submitMemberEditorForm,
    openMemberInviteSheet,
    regenerateMemberInviteCode,
    updateMemberInviteOrigin,
    toggleMemberPasswordReveal,
    copyMemberPasswordAction,
    toggleMemberEnabledAction,
    rotateMemberPasswordAction,
    deleteMemberAction,
    restoreMemberAction,
    transferMemberToAdminAction,
    purgeMemberAction,
    toggleArchivedMembersSection,
    logoutCurrentMember,
    ensureMemberMgmtLoaded,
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
    setHostPermissionMode,
    setHarnessPermissionMode,
    setConversationPermissionMode,
    clearConversationAlwaysAllow,
    openConversationPermissionSheet,
    toggleHostHarnessPolicyExpand: hostId => {
      settingsPanel?.toggleHostHarnessPolicyExpand?.(hostId);
    },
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
    uninstallRemoteAntigravityPlugin,
    openGitHubPluginInstallSheet,
    checkPocketAgentsPluginUpdate,
    togglePocketAgentsPluginRemote,
    uninstallPocketAgentsPluginRemote,
    openPluginStudioSheet,
    openPluginToolboxSheet,
    openConversationDeepLink,
    toggleMdPreviewMode,
    toggleHtmlPreviewMode,
    toggleHtmlFitMode,
    openInlineHtmlPreview,
    openFullscreenHtmlFromPreview,
    closeFullscreenHtmlPreview,
    toggleFullscreenHtmlSource,
    reloadFullscreenHtmlPreview,
    downloadFullscreenHtmlPreview,
    downloadPreviewMedia,
    cancelPreviewMediaDownload,
    triggerReadyMediaShare,
    dismissReadyMediaShare,
    openFileExportSheet,
    exportCurrentFileOriginal,
    exportCurrentMarkdownHtml,
    copyCurrentFileText,
    printCurrentMarkdownToPdf,
    toggleOriginalPreviewImage,
    openImageLightbox,
    openImageLightboxFromEl,
    openImageLightboxFromPreview,
    stepImageLightbox,
    openInlineImageCard,
    closeImageLightbox,
    resetImageLightboxZoom,
    upgradeLightboxToOriginal,
    downloadActiveLightboxImage,
    toggleMermaidSource,
    openMermaidLightbox: el => openMermaidLightbox(el, openImageLightbox),
    onPreviewImageLoad,
    onPreviewImageError,
    retryInlineMediaImage,
    retryAgentEmbedCard,
    retryFilePreview,
    setVideoQualityMode,
    switchVideoTranscodeMode,
    setPreviewAudioRate,
    prepareAudioSessionForVideoPlayback,
    mountSmartVideoElement,
    onSmartVideoPlay,
    onSmartVideoPauseOrEnd,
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
    demoCopyAgentPrompt: () => demoSandbox?.copyAgentInstallPrompt?.(),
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
        if (
          activeSpeechState.usingCloudTts &&
          typeof window.__dshVoiceByokSetRate === 'function' &&
          window.__dshVoiceByokSetRate(activeSpeechState.rate)
        ) {
          activeSpeechState.segmentBaseOffset = resumeOffset;
          activeSpeechState.segmentStartedAt = Date.now();
          activeSpeechState.segmentRate = activeSpeechState.rate;
          syncSpeechFooterDom();
        } else {
          startAssistantSpeech(TRIAGE_SPEECH_MSG_IDX, {
            startOffset: resumeOffset,
            rawTextOverride: rawText || activeSpeechState.rawSourceText,
            sessionIdOverride: sessionId,
          });
        }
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
    sendPromptToSession,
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
      sessionListRenderer.invalidate();
      renderAll();
    },
  });

  perfDiag = createPerfDiagReporter({
    apiFetch,
    isEnabled: () => !isDemoMode && !authClient.isAuthLockConfirmed() && sessionStore.getHubState()?.role !== 'member',
    isDesktopSplitLayout,
    isChatOpen: () => Boolean(activeSessionId),
    usesBrowserHistoryForOverlays: () => Boolean(overlayRouter?.usesBrowserHistoryForOverlays?.()),
    getUiBuild: () => sessionStore.getHubState()?.uiBuild || '',
  });

  overlayRouter.attachHistoryListeners();
  setupOverlayGestures();
  setupChatScrollWatcher();
  setupInstallHint();
  clearHomeScreenAppBadge();
  outboxCtrl.attachLifecycleListeners();
  syncEngine.attachLifecycleListeners();

  if (isDemoMode) {
    void import('./demo-sandbox.js').then(({ createDemoHubState, createDemoSandbox }) => {
      createDemoHubStateFn = createDemoHubState;
      demoSandbox = createDemoSandbox({
        getHubState: () => sessionStore.getHubState(),
        setHubState: next => {
          sessionStore.setHubState(next, { reconcilePins: false });
        },
        getLang: () => langPref,
        onStateMutated: () => {
          chatStageRenderer.invalidateChatKey();
          chatStageRenderer.invalidateComposerKey();
          sessionListRenderer.invalidate();
          lastRenderedSettingsKey = '';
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
    }).catch(() => { });
    return;
  }

  // 首屏 0ms 瞬时渲染：先从 localStorage 恢复上次快照并立即渲染（扫 ?pair= 码切换账号时严格跳过旧缓存，绝不闪出上一账号会话！）
  if (getToken() && !queryPairCode) {
    const cachedSnapshot = loadCachedHubStateSnapshot();
    if (cachedSnapshot) {
      sessionStore.setHubState(cachedSnapshot);
      window.__dshLastHubState = cachedSnapshot;
    }
    // 异步从 IndexedDB 预热最近 24 条会话全文到内存镜像（~2ms，不阻塞主线程），点开最近聊天 0ms 出全文
    void localTranscriptStore.preloadRecent(24).then(({ loaded }) => {
      if (loaded > 0 && activeSessionId) {
        chatStageRenderer?.invalidateChatKey();
        renderAll();
      }
    });
  } else if (queryPairCode) {
    try { localStorage.removeItem('dsh_hub_state_cache_v1'); } catch { }
    window.__dshLastHubState = null;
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
          body: JSON.stringify({
            code: queryPairCode.toUpperCase(),
            deviceId: getOrCreateClientDeviceId(),
            deviceName: detectClientDeviceName(),
          }),
        });
        const exData = await exRes.json().catch(() => ({}));
        if (exRes.ok && exData.token) {
          authClient.setAuthLockConfirmed(false);
          localStorage.removeItem('dsh_hub_state_cache_v1');
          void localTranscriptStore?.clearAll();
          localStorage.setItem('dsh_hub_token', exData.token);
          if (exData.deviceId) localStorage.setItem('dsh_client_device_id', exData.deviceId);
          showToast(exData.role === 'member' && exData.member?.name ? `🔓 欢迎 ${exData.member.name}` : '🔓 扫码登录成功');
        } else {
          authClient.setAuthLockConfirmed(!getToken());
          showToast('⚠️ ' + (exData?.error || '扫码配对码已过期或无效，请重新扫码'));
        }
      } catch { }
      if (getToken() || !authClient.isAuthLockConfirmed()) {
        await fetchState({ forceFresh: true });
        connectSSE();
      } else {
        document.getElementById('authOverlay')?.classList.add('show');
      }
    })();
  } else if (getToken()) {
    (async () => {
      await fetchState();
      if (getToken() && !authClient.isAuthLockConfirmed()) {
        connectSSE();
        perfDiag?.checkBootReload?.({ hadRecoveryParam: hasRecoveryParam });
      }
      // Defer background copilot health probe until after first state & SSE settle (Admin only)
      setTimeout(() => {
        if (sessionStore.getHubState()?.role === 'member') return;
        void goalCopilotUi.refreshConfig({ probeHealth: true });
      }, 900);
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
        perfDiag?.checkBootReload?.({ hadRecoveryParam: hasRecoveryParam });
      }
    })();
  }
  // 服务端每 12s 发送 event: ping；跳过 240s 优雅轮转窗口，仅当已完成首屏同步且 SSE 真正断开或超过 35s 无事件时静默兜底轮询并自愈重连
  syncEngine.startWatchdog(5000);
}
