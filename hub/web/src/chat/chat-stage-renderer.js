import { esc, escJsStr, formatTime, formatBytes } from '../utils/format.ts';
import { getAttachmentFileIcon } from './outbox-and-drafts.js';
import { formatAssistantText } from '../utils/markdown.ts';
import { isHtmlFileName } from '../utils/filePreview.ts';
import { applyLangToDom } from '../utils/i18n.js';
import { compareSemver } from '../utils/semver.js';
import {
  renderHarnessBadgeHtml,
  formatCompactProjectLabel,
  stripRedundantProjectPrefix,
  isHostLiveOnline,
} from '../utils/session-labels.js';
import { pickOtherPendingApprovals } from '../utils/readingBookmarks.js';
import {
  getLastAssistantTextLen,
  getTotalTranscriptTextLen,
  hasTruncatedEarlierTurnText,
  isLikelyTruncatedReplyText,
} from '../state/transcript-merge.js';
import { computeChangedFilesMeta } from '../media/file-preview-controller.js';
import { teardownMediaElementsIn } from '../utils/hlsPlayer.js';
import { hydrateMermaidDiagramsIn } from '../utils/mermaidRenderer.js';
import { resolveWebEffectivePermissionPolicy } from '../utils/permission-policy-ui.js';

/**
 * Build deterministic per-bubble anchor keys invariant to prepending older turns
 * and tail-expanding truncated earlier turns (counts identical heads from the tail backwards).
 */
export function buildStableMsgAnchorKeys(msgs = []) {
  const keys = new Array(msgs.length);
  const tailOcc = new Map();
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    const role = String(m?.role || 'assistant');
    if (typeof m?.stepIndex === 'number' && Number.isFinite(m.stepIndex) && m.stepIndex >= 0) {
      keys[i] = `${role}:s:${m.stepIndex}`;
      continue;
    }
    const rawHead = String(m?.text || m?.thinking || '')
      .replace(/\s+/g, '')
      .slice(0, 24);
    const base = `${role}:h:${rawHead}`;
    const occ = (tailOcc.get(base) || 0) + 1;
    tailOcc.set(base, occ);
    keys[i] = `${base}#${occ}`;
  }
  return keys;
}

export function captureViewportMessageAnchor(boxEl) {
  if (!boxEl || typeof boxEl.querySelectorAll !== 'function' || typeof boxEl.getBoundingClientRect !== 'function') {
    return null;
  }
  const boxRect = boxEl.getBoundingClientRect();
  if (!boxRect || !Number.isFinite(boxRect.top)) return null;
  const nodes = Array.from(boxEl.querySelectorAll('[data-msg-anchor]'));
  if (!nodes.length) return null;
  const readKey = el => String(el?.dataset?.msgAnchor || el?.getAttribute?.('data-msg-anchor') || '');
  let picked = null;
  for (const el of nodes) {
    if (typeof el.getBoundingClientRect !== 'function') continue;
    const rect = el.getBoundingClientRect();
    if (!rect || !Number.isFinite(rect.top)) continue;
    const bottom = Number.isFinite(rect.bottom) ? rect.bottom : rect.top + 40;
    if (bottom > boxRect.top + 8) {
      picked = { key: readKey(el), offsetTop: rect.top - boxRect.top };
      break;
    }
  }
  if (!picked) {
    const lastEl = nodes[nodes.length - 1];
    if (lastEl && typeof lastEl.getBoundingClientRect === 'function') {
      const rect = lastEl.getBoundingClientRect();
      if (rect && Number.isFinite(rect.top)) {
        picked = { key: readKey(lastEl), offsetTop: rect.top - boxRect.top };
      }
    }
  }
  return picked && picked.key ? picked : null;
}

export function restoreViewportMessageAnchor(boxEl, anchor) {
  if (!boxEl || !anchor || !anchor.key || typeof boxEl.querySelectorAll !== 'function' || typeof boxEl.getBoundingClientRect !== 'function') {
    return false;
  }
  const nodes = Array.from(boxEl.querySelectorAll('[data-msg-anchor]'));
  const match = nodes.find(el => String(el?.dataset?.msgAnchor || el?.getAttribute?.('data-msg-anchor') || '') === anchor.key);
  if (!match || typeof match.getBoundingClientRect !== 'function') return false;
  const boxRect = boxEl.getBoundingClientRect();
  const matchRect = match.getBoundingClientRect();
  if (!boxRect || !matchRect || !Number.isFinite(boxRect.top) || !Number.isFinite(matchRect.top)) return false;
  const nextTop = (boxEl.scrollTop || 0) + (matchRect.top - boxRect.top) - anchor.offsetTop;
  const maxTop = Math.max(0, (boxEl.scrollHeight || 0) - (boxEl.clientHeight || 0));
  boxEl.scrollTop = Math.max(0, Math.min(maxTop, Math.round(nextTop)));
  return true;
}

export function parseUserMessageAndMedia(m, optimisticPreviewImagesByOptId = null) {
  let raw = String(m?.text || '').trim();
  const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(raw);
  if (reqMatch) {
    raw = reqMatch[1].trim();
  } else {
    raw = raw.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '').trim();
  }

  const mediaItems = [];
  const fileItems = [];
  const seenPaths = new Set();
  const IMG_PATH_EXT_RE = /\.(?:jpe?g|png|webp|gif|heic|heif|svg|bmp|avif)$/i;
  const pushDiskAttachment = (primaryPath, backupPath = '', rawLabel = '', forceKind = '') => {
    const cleanPrimary = String(primaryPath || '').replace(/^file:\/\//i, '').trim();
    const cleanBackup = String(backupPath || '').replace(/^file:\/\//i, '').trim();
    const mainPath = cleanPrimary || cleanBackup;
    if (!mainPath || seenPaths.has(mainPath)) return;
    seenPaths.add(mainPath);
    const fallbackName = mainPath.split('/').filter(Boolean).pop() || 'file';
    const label = String(rawLabel || fallbackName).trim() || fallbackName;
    const isImage = forceKind === 'image'
      ? true
      : forceKind === 'file'
        ? false
        : (IMG_PATH_EXT_RE.test(mainPath) || IMG_PATH_EXT_RE.test(label));
    const item = {
      kind: isImage ? 'image' : 'file',
      label,
      primaryPath: mainPath,
      backupPath: cleanPrimary && cleanBackup && cleanBackup !== cleanPrimary ? cleanBackup : '',
    };
    if (isImage) mediaItems.push(item);
    else fileItems.push(item);
  };

  raw = raw.replace(
    /\[手机端上传(?:图片|文件)?附件\s*\(\d+\s*[张个]\)[^\]]*\]:?([\s\S]*)$/i,
    (_full, tail) => {
      const lines = String(tail || '').split('\n');
      for (const ln of lines) {
        const lineTrim = String(ln || '').trim();
        if (!lineTrim) continue;
        const isExplicitImg = /手机上传图片/i.test(lineTrim);
        const isExplicitFile = /手机上传文件/i.test(lineTrim);
        const labelMatch = /\(([^()]+)\)\s*:\s*\//.exec(lineTrim);
        const primaryMatch = /:\s*(\/[^\s()]+)/.exec(lineTrim);
        const backupMatch = /备用路径:\s*(\/[^\s()]+)/.exec(lineTrim);
        if (primaryMatch?.[1] || backupMatch?.[1]) {
          pushDiskAttachment(
            primaryMatch?.[1] || '',
            backupMatch?.[1] || '',
            labelMatch?.[1] || '',
            isExplicitImg ? 'image' : (isExplicitFile ? 'file' : '')
          );
        }
      }
      return '';
    }
  );

  const rawOptItems = m?.optId && optimisticPreviewImagesByOptId
    ? optimisticPreviewImagesByOptId.get(m.optId)
    : null;
  const optImgs = [];
  const optFiles = [];
  if (Array.isArray(rawOptItems)) {
    rawOptItems.forEach((it, idx) => {
      if (!it) return;
      if (it.kind === 'file' || (!it.dataUrl && it.name)) {
        optFiles.push({ ...it, origIdx: idx });
      } else if (it.dataUrl) {
        optImgs.push({ ...it, origIdx: idx });
      }
    });
  }
  let pendingRemoteImgCount = 0;
  let pendingRemoteFileCount = 0;
  raw = raw.replace(/\[🖼️\s*已附带\s*(\d+)\s*张截图\]/g, (_m, n) => {
    pendingRemoteImgCount += Number(n) || 1;
    return '';
  });
  raw = raw.replace(/\[📎\s*已附带\s*(\d+)\s*个附件\]/g, (_m, n) => {
    pendingRemoteFileCount += Number(n) || 1;
    return '';
  });

  for (const med of [...(Array.isArray(m?.media) ? m.media : []), ...(Array.isArray(m?.images) ? m.images : [])]) {
    if (typeof med === 'string') pushDiskAttachment(med, '', '', 'image');
    else if (med?.uri || med?.path) pushDiskAttachment(med.uri || med.path, '', med.name || '', 'image');
  }

  const cleanText = raw.replace(/\n{3,}/g, '\n\n').trim();
  const hasAnyRendered = optImgs.length > 0 || optFiles.length > 0 || mediaItems.length > 0 || fileItems.length > 0;
  return {
    text: cleanText,
    mediaItems,
    fileItems,
    optImgs: optImgs.length > 0 ? optImgs : null,
    optFiles: optFiles.length > 0 ? optFiles : null,
    pendingRemoteImgCount: !hasAnyRendered ? pendingRemoteImgCount : 0,
    pendingRemoteFileCount: !hasAnyRendered ? pendingRemoteFileCount : 0,
  };
}

export function createChatStageRenderer(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getActiveSessionId = () => '',
    getLangPref = () => 'zh',
    hasLoadedFullState = () => false,
    isApprovalPushSyncingForSession = () => false,
    isCompletedPushSyncingForSession = () => false,
    getGoalCopilotUi = () => null,
    getTriageCtrl = () => null,
    getInstallingAgyCliMap = () => ({}),
    getUpgradingHostMap = () => ({}),
    getDismissedAgyCliBannerHosts = () => new Set(),
    expandedTranscriptBySession = new Map(),
    hydratedWireTranscriptBySession = new Map(),
    localTranscriptStore = null,
    hydratingWireSessionIds = new Set(),
    hostHydratedSessionRevBySession = new Map(),
    artifactsExpandedSessionIds = new Set(),
    filesExpandedSessionIds = new Set(),
    filesCardReviewedSigBySession = new Map(),
    optimisticPreviewImagesByOptId = new Map(),
    pendingRestoreScrollBySession = new Map(),
    getChatPinnedToBottom = () => true,
    setChatPinnedToBottom = () => { },
    setProgrammaticChatScrollUntil = () => { },
    setLastChatScrollTop = () => { },
    getChatTouchDownAt = () => 0,
    setPendingChatRenderAfterTouch = () => { },
    isChatUserScrolling = () => false,
    isAnchorLatestReplyPending = () => false,
    anchorChatToLatestReplyImmediate = () => false,
    pinChatToBottomImmediate = () => { },
    restoreChatScrollImmediate = () => { },
    scheduleChatPaintAndScrollSync = () => { },
    setScrollBottomVisible = () => { },
    invalidateReplyBoundsCache = () => { },
    renderChatReturnBanner = () => { },
    reconcileDeliveredComposerDraft = () => { },
    switchComposerSession = () => { },
    updateChatModelPill = () => { },
    renderAttachmentStrip = () => { },
    isWechatVoiceMode = () => false,
    syncWechatHoldBtnState = () => { },
    renderAssistantFooterHtml = () => '',
    getDshQuestionDraft = () => ({}),
    getAgyApprovalDraft = () => ({ selectedIdx: 1, denyReason: '' }),
    resetSelectedAgyOptionIndex = () => { },
    hydrateInlineChatImages = async () => { },
    hydrateAntigravityPluginCards = () => { },
    findSessionGlobal = () => null,
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    dispatchHostCommand = async () => ({ ok: false }),
    copyText = async () => false,
    renderAll = () => { },
    showToast = () => { },
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = deps;

  let lastRenderedChatKey = '';
  let lastRenderedComposerKey = '';
  let lastRenderedChatSessionId = '';
  let lastRenderedTopHtml = '';
  let lastRenderedBottomHtml = '';
  let lastRenderedBubbles = [];
  let lastHydratedPluginsSig = '';
  let pendingDomReset = false;
  let lastCopilotSyncedSessionKey = '';
  const lastFirstMsgSigBySession = new Map();
  const backgroundHistoryHydratingIds = new Set();
  let lastRenderedAssistantTexts = {};
  let lastRenderedUserMessages = {};

  function computeHostPluginsSig(host) {
    const list = host?.bridgeState?.antigravityPlugins;
    if (!Array.isArray(list) || list.length === 0) return '';
    return list
      .map(p => `${p?.dir || p?.name || ''}:${p?.enabled ? 1 : 0}:${p?.installed ? 1 : 0}`)
      .join('|');
  }

  function createElementFromHtml(html) {
    const trimmed = String(html || '').trim();
    const tpl = documentRef.createElement('template');
    if (tpl && tpl.content && 'firstElementChild' in tpl.content) {
      tpl.innerHTML = trimmed;
      if (tpl.content.firstElementChild) return tpl.content.firstElementChild;
    }
    const wrap = documentRef.createElement('div');
    wrap.innerHTML = trimmed;
    return wrap.firstElementChild || wrap;
  }

  function ensureChatSlots(boxEl) {
    let topSlot = boxEl.querySelector('[data-chat-slot="top"]');
    let bubblesSlot = boxEl.querySelector('[data-chat-slot="bubbles"]');
    let bottomSlot = boxEl.querySelector('[data-chat-slot="bottom"]');
    if (!topSlot || !bubblesSlot || !bottomSlot) {
      teardownMediaElementsIn(boxEl);
      boxEl.innerHTML = '';
      topSlot = documentRef.createElement('div');
      topSlot.className = 'chat-top-slot';
      topSlot.setAttribute('data-chat-slot', 'top');
      bubblesSlot = documentRef.createElement('div');
      bubblesSlot.className = 'chat-bubbles-slot';
      bubblesSlot.setAttribute('data-chat-slot', 'bubbles');
      bottomSlot = documentRef.createElement('div');
      bottomSlot.className = 'chat-bottom-slot';
      bottomSlot.setAttribute('data-chat-slot', 'bottom');
      boxEl.appendChild(topSlot);
      boxEl.appendChild(bubblesSlot);
      boxEl.appendChild(bottomSlot);
      lastRenderedBubbles = [];
      lastRenderedTopHtml = '';
      lastRenderedBottomHtml = '';
    }
    return { topSlot, bubblesSlot, bottomSlot };
  }

  async function copyAssistantReply(msgIdx, btnEl) {
    const text = String(lastRenderedAssistantTexts?.[msgIdx] || '').trim();
    if (!text) {
      showToast('⚠️ 暂无可复制的回复内容');
      return;
    }
    const ok = await copyText(text, {
      successMessage: `📋 已复制完整回复（${text.length} 字）`,
      title: '📋 复制 AI 回复全文',
    });
    if (ok && btnEl) {
      const origHtml = btnEl.dataset.origLabel || btnEl.innerHTML;
      btnEl.dataset.origLabel = origHtml;
      btnEl.classList.add('copied');
      btnEl.innerHTML = '✅ 已复制全文';
      setTimeout(() => {
        btnEl.classList.remove('copied');
        btnEl.innerHTML = origHtml;
      }, 1800);
    }
  }

  async function copyLatestAssistantReply(btnEl) {
    const keys = Object.keys(lastRenderedAssistantTexts || {})
      .map(k => Number(k))
      .filter(n => Number.isFinite(n))
      .sort((a, b) => b - a);
    if (!keys.length) {
      showToast('⚠️ 当前对话暂无 AI 回复可复制');
      return;
    }
    await copyAssistantReply(keys[0], btnEl);
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 15000) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch { } }, timeoutMs) : null;
    try {
      const res = await apiFetch(url, ctrl ? { signal: ctrl.signal } : {});
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function hydrateColdSessionTranscript(hostId, sessionId, sessionRev = '') {
    if (!hostId || !sessionId || hydratingWireSessionIds.has(sessionId) || backgroundHistoryHydratingIds.has(sessionId)) return;
    const hostObj = (getHubState()?.hosts || []).find(h => h && h.hostId === hostId);
    const hostOnline = Boolean(hostObj && isHostLiveOnline(hostObj));
    const persistHydratedEntry = entry => {
      hydratedWireTranscriptBySession.set(sessionId, entry);
      if (localTranscriptStore && typeof localTranscriptStore.put === 'function') {
        void localTranscriptStore.put(sessionId, { ...entry, hostId });
      }
    };
    const isActiveSessionVisibleNow = () => {
      if (getActiveSessionId() !== sessionId) return false;
      const cls = documentRef?.body?.classList;
      if (!cls || typeof cls.contains !== 'function') return true;
      if (cls.contains('mobile-chat-open') || cls.contains('DesktopSplitMode')) return true;
      if (cls.contains('PhoneFrameMode') || cls.contains('native-ios-shell')) return false;
      const chatEl = documentRef?.getElementById?.('chatFullscreen');
      if (chatEl?.classList?.contains?.('open')) return true;
      return true;
    };
    const isFreshEnoughToSkip = entry => {
      if (!entry || !Array.isArray(entry.transcript) || entry.transcript.length === 0) return false;
      const stillTruncated = Boolean(
        !entry.complete &&
        (isLikelyTruncatedReplyText(entry.transcript) || hasTruncatedEarlierTurnText(entry.transcript))
      );
      const prevHost = hostHydratedSessionRevBySession.get(sessionId);
      const cooldownMs = prevHost?.succeeded === false ? 12000 : 60000;
      const triedHost = Boolean(
        prevHost &&
        (!sessionRev || !prevHost.sessionRev || prevHost.sessionRev === sessionRev) &&
        (now() - (prevHost.at || 0) < cooldownMs)
      );
      const revChangedNow = Boolean(sessionRev && entry.sessionRev && entry.sessionRev !== sessionRev);
      return Boolean(
        !revChangedNow &&
        (!stillTruncated || !hostOnline || triedHost) &&
        (!sessionRev || entry.sessionRev === sessionRev || (now() - (entry.fetchedAt || 0) < 20000))
      );
    };

    let existing = hydratedWireTranscriptBySession.get(sessionId);
    if (isFreshEnoughToSkip(existing)) {
      return;
    }
    const prevHostAttempt = hostHydratedSessionRevBySession.get(sessionId);
    const hostCooldownMs = prevHostAttempt?.succeeded === false ? 12000 : 60000;
    hydratingWireSessionIds.add(sessionId);
    let skippedNetworkRender = false;
    try {
      // 1. Instant local IndexedDB lookup (~1-2ms) before touching Cloud Hub or waking the host
      if (!existing && localTranscriptStore && typeof localTranscriptStore.get === 'function') {
        try {
          const localHit = await localTranscriptStore.get(sessionId, { hostId });
          if (localHit && Array.isArray(localHit.transcript) && localHit.transcript.length > 0) {
            existing = localHit;
            hydratedWireTranscriptBySession.set(sessionId, localHit);
            if (isActiveSessionVisibleNow() || getTriageCtrl()?.isOpen?.()) {
              lastRenderedChatKey = '';
              renderAll();
              if (
                isActiveSessionVisibleNow() &&
                (
                  getChatPinnedToBottom() ||
                  isAnchorLatestReplyPending(sessionId) ||
                  pendingRestoreScrollBySession.has(sessionId)
                )
              ) {
                scheduleChatPaintAndScrollSync(sessionId);
              }
            }
            // If IndexedDB already holds the exact complete sessionRev reported by SSE/state, skip HTTP completely
            if (
              existing.complete &&
              sessionRev &&
              existing.sessionRev === sessionRev &&
              !isLikelyTruncatedReplyText(existing.transcript) &&
              !hasTruncatedEarlierTurnText(existing.transcript)
            ) {
              skippedNetworkRender = true;
              return;
            }
          }
        } catch { }
      }

      const revSuffix = existing?.complete && existing?.sessionRev
        ? `&rev=${encodeURIComponent(existing.sessionRev)}${Array.isArray(existing.transcript) && existing.transcript.length > 0 ? `&count=${existing.transcript.length}` : ''}`
        : '';
      const url = `/api/hosts/${encodeURIComponent(hostId)}/sessions/${encodeURIComponent(sessionId)}/transcript?compact=1${revSuffix}`;
      let data = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          data = await fetchJsonWithTimeout(url, 18000);
          if (data?.ok) break;
        } catch {
          if (attempt === 0) {
            await new Promise(r => setTimeout(r, 400));
          }
        }
      }
      if (data?.ok && data.unchanged === true && existing) {
        existing.fetchedAt = now();
        if (data.sessionRev) existing.sessionRev = data.sessionRev;
        existing.complete = true;
        skippedNetworkRender = true;
        return;
      }
      const effectiveRev = data?.sessionRev || sessionRev || '';
      const cloudTr = data?.ok && Array.isArray(data.transcript) ? data.transcript : [];
      const cloudLatestTruncated = Boolean(
        !data?.ok ||
        (typeof data?.latestMaybeTruncated === 'boolean' ? data.latestMaybeTruncated : data?.maybeTruncated) ||
        isLikelyTruncatedReplyText(cloudTr)
      );
      const cloudHistoryOnlyTruncated = Boolean(
        !cloudLatestTruncated &&
        (data?.maybeTruncated || hasTruncatedEarlierTurnText(cloudTr))
      );
      const cloudLooksTruncated = Boolean(cloudLatestTruncated || cloudHistoryOnlyTruncated);
      const localAlreadyCompleteForRev = Boolean(
        existing?.complete &&
        effectiveRev &&
        existing.sessionRev === effectiveRev &&
        Array.isArray(existing.transcript) &&
        existing.transcript.length >= cloudTr.length &&
        !isLikelyTruncatedReplyText(existing.transcript) &&
        !hasTruncatedEarlierTurnText(existing.transcript)
      );
      if (cloudTr.length > 0 && !(cloudLooksTruncated && localAlreadyCompleteForRev)) {
        const prevLen = existing?.transcript?.length || 0;
        const prevLastLen = getLastAssistantTextLen(existing?.transcript);
        const nextLastLen = getLastAssistantTextLen(cloudTr);
        const prevTotalLen = getTotalTranscriptTextLen(existing?.transcript);
        const nextTotalLen = getTotalTranscriptTextLen(cloudTr);
        const revAdvanced = Boolean(effectiveRev && existing?.sessionRev && effectiveRev !== existing.sessionRev);
        if (
          !existing ||
          revAdvanced ||
          cloudTr.length > prevLen ||
          (cloudTr.length === prevLen && (nextLastLen > prevLastLen || nextTotalLen >= prevTotalLen))
        ) {
          persistHydratedEntry({
            transcript: cloudTr,
            sessionRev: effectiveRev,
            totalCount: Number(data?.totalCount) || cloudTr.length,
            fetchedAt: now(),
            fromHost: false,
            latestComplete: !cloudLatestTruncated,
            complete: !cloudLooksTruncated,
          });
        }
      }
      const canFallbackToHost = Boolean(
        cloudLooksTruncated &&
        !localAlreadyCompleteForRev &&
        hostOnline &&
        !(
          prevHostAttempt &&
          (!effectiveRev || !prevHostAttempt.sessionRev || prevHostAttempt.sessionRev === effectiveRev) &&
          (now() - (prevHostAttempt.at || 0) < hostCooldownMs)
        )
      );
      if (canFallbackToHost) {
        hostHydratedSessionRevBySession.set(sessionId, { sessionRev: effectiveRev, at: now(), succeeded: false });
        // If Cloud Hub already delivered an intact latest reply and we are only enriching earlier
        // truncated turns from the host, release the blocking "正在同步完整对话内容…" spinner immediately!
        if (!cloudLatestTruncated && cloudTr.length > 0) {
          hydratingWireSessionIds.delete(sessionId);
          backgroundHistoryHydratingIds.add(sessionId);
        }
        if (isActiveSessionVisibleNow()) {
          lastRenderedChatKey = '';
          renderAll();
        }
        let gotHostTranscript = false;
        const baselineSess = findSessionGlobal(sessionId)?.session;
        const baselineCount = Array.isArray(baselineSess?.transcript) ? baselineSess.transcript.length : 0;
        const baselineLastLen = getLastAssistantTextLen(baselineSess?.transcript);
        const baselineTotalLen = getTotalTranscriptTextLen(baselineSess?.transcript);
        try {
          let dispatchTimer = null;
          const cmdRes = await Promise.race([
            dispatchHostCommand(hostId, {
              type: 'load_full_transcript',
              agentId: sessionId,
              maxMessages: 14,
            }),
            new Promise((_, reject) => {
              dispatchTimer = setTimeout(() => reject(new Error('dispatch_timeout')), 15000);
            }),
          ]).finally(() => {
            if (dispatchTimer) clearTimeout(dispatchTimer);
          });
          const cmdId = cmdRes?.command?.id;
          if (cmdId) {
            const pollDeadline = now() + 30000;
            // Instant long-poll (`?waitMs=9000`): wakes within ~50ms of host delivery in 1 request instead of 24 rapid polls
            for (let i = 0; i < 4 && now() < pollDeadline; i += 1) {
              if (i > 0) await new Promise(r => setTimeout(r, 250));
              // Short-circuit immediately if Cloud Hub SSE already delivered a strictly richer, complete transcript
              const liveSess = findSessionGlobal(sessionId)?.session;
              if (liveSess && Array.isArray(liveSess.transcript) && liveSess.transcript.length > 0) {
                const liveLastLen = getLastAssistantTextLen(liveSess.transcript);
                const liveTotalLen = getTotalTranscriptTextLen(liveSess.transcript);
                const sseDeliveredRicher =
                  liveSess.transcript.length > baselineCount ||
                  liveLastLen > baselineLastLen ||
                  liveTotalLen > baselineTotalLen;
                if (
                  sseDeliveredRicher &&
                  !liveSess._wireTruncated &&
                  !liveSess._historyTextTruncated &&
                  !isLikelyTruncatedReplyText(liveSess.transcript) &&
                  !hasTruncatedEarlierTurnText(liveSess.transcript)
                ) {
                  persistHydratedEntry({
                    transcript: liveSess.transcript,
                    sessionRev: liveSess.sessionRev || effectiveRev,
                    totalCount: Math.max(Number(liveSess.totalTranscriptCount) || 0, liveSess.transcript.length),
                    fetchedAt: now(),
                    fromHost: true,
                    complete: true,
                  });
                  gotHostTranscript = true;
                  break;
                }
              }
              try {
                const remainingMs = Math.max(1000, Math.min(9000, pollDeadline - now()));
                const pollData = await fetchJsonWithTimeout(
                  `/api/commands/${encodeURIComponent(cmdId)}?compact=1&waitMs=${remainingMs}`,
                  remainingMs + 6000
                );
                if (pollData?.ready) {
                  if (Array.isArray(pollData?.result?.transcript) && pollData.result.transcript.length > 0) {
                    persistHydratedEntry({
                      transcript: pollData.result.transcript,
                      sessionRev: effectiveRev,
                      totalCount: Number(pollData.result.totalCount) || pollData.result.transcript.length,
                      fetchedAt: now(),
                      fromHost: true,
                      complete: true,
                    });
                    gotHostTranscript = true;
                  }
                  break;
                }
              } catch {
                // ignore transient single poll hiccup and continue within 30s window
              }
            }
          }
        } catch { }
        hostHydratedSessionRevBySession.set(sessionId, {
          sessionRev: effectiveRev,
          at: now(),
          succeeded: gotHostTranscript,
        });
      }
    } catch { } finally {
      hydratingWireSessionIds.delete(sessionId);
      backgroundHistoryHydratingIds.delete(sessionId);
      if (!skippedNetworkRender && (isActiveSessionVisibleNow() || getTriageCtrl()?.isOpen?.())) {
        lastRenderedChatKey = '';
        renderAll();
        if (
          isActiveSessionVisibleNow() &&
          (
            getChatPinnedToBottom() ||
            isAnchorLatestReplyPending(sessionId) ||
            pendingRestoreScrollBySession.has(sessionId)
          )
        ) {
          scheduleChatPaintAndScrollSync(sessionId);
        }
      }
    }
  }

  async function loadEarlierTranscript(hostId, sessionId, btnEl) {
    if (!hostId || !sessionId) return;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '⏳ 正在拉取完整历史对话...';
    }
    try {
      const currentSess = findSessionGlobal(sessionId)?.session;
      const currentLen = currentSess?.transcript?.length || 0;
      const res = await apiFetch(
        `/api/hosts/${encodeURIComponent(hostId)}/sessions/${encodeURIComponent(sessionId)}/transcript`
      );
      const data = await res.json();
      const totalExpected = Math.max(
        Number(data?.totalCount) || 0,
        Number(currentSess?.totalTranscriptCount) || 0
      );
      const hasCompleteInCloud =
        data?.ok &&
        Array.isArray(data.transcript) &&
        data.transcript.length > currentLen &&
        data.hasMore !== true &&
        data.maybeTruncated !== true &&
        !isLikelyTruncatedReplyText(data.transcript) &&
        !hasTruncatedEarlierTurnText(data.transcript) &&
        (totalExpected === 0 || data.transcript.length >= totalExpected);

      if (hasCompleteInCloud) {
        expandedTranscriptBySession.set(sessionId, {
          transcript: data.transcript,
          totalCount: totalExpected || data.transcript.length,
          fetchedAt: now(),
        });
        if (localTranscriptStore && typeof localTranscriptStore.put === 'function') {
          void localTranscriptStore.put(sessionId, {
            hostId,
            transcript: data.transcript,
            sessionRev: data.sessionRev || currentSess?.sessionRev || '',
            totalCount: totalExpected || data.transcript.length,
            fromHost: false,
            complete: true,
          });
        }
        lastRenderedChatKey = '';
        renderAll();
        showToast(`✅ 已加载完整历史（共 ${data.transcript.length} 条）`);
        return;
      }
      let earlierDispatchTimer = null;
      const cmdRes = await Promise.race([
        dispatchHostCommand(hostId, {
          type: 'load_full_transcript',
          agentId: sessionId,
          maxMessages: 300,
        }),
        new Promise((_, reject) => {
          earlierDispatchTimer = setTimeout(() => reject(new Error('请求电脑超时')), 8000);
        }),
      ]).finally(() => {
        if (earlierDispatchTimer) clearTimeout(earlierDispatchTimer);
      });
      const cmdId = cmdRes?.command?.id;
      if (cmdId) {
        for (let i = 0; i < 4; i += 1) {
          if (i > 0) await new Promise(r => setTimeout(r, 250));
          let pollData = null;
          try {
            pollData = await fetchJsonWithTimeout(`/api/commands/${encodeURIComponent(cmdId)}?waitMs=8000`, 12000);
          } catch {
            continue;
          }
          if (pollData?.ready && Array.isArray(pollData?.result?.transcript)) {
            expandedTranscriptBySession.set(sessionId, {
              transcript: pollData.result.transcript,
              totalCount: Number(pollData.result.totalCount) || pollData.result.transcript.length,
              fetchedAt: now(),
            });
            if (localTranscriptStore && typeof localTranscriptStore.put === 'function') {
              void localTranscriptStore.put(sessionId, {
                hostId,
                transcript: pollData.result.transcript,
                sessionRev: currentSess?.sessionRev || '',
                totalCount: Number(pollData.result.totalCount) || pollData.result.transcript.length,
                fromHost: true,
                complete: true,
              });
            }
            lastRenderedChatKey = '';
            renderAll();
            showToast(`✅ 已从电脑加载完整历史（共 ${pollData.result.transcript.length} 条）`);
            return;
          }
        }
      }
      if (data?.ok && Array.isArray(data.transcript) && data.transcript.length > currentLen) {
        expandedTranscriptBySession.set(sessionId, {
          transcript: data.transcript,
          totalCount: totalExpected || data.transcript.length,
          fetchedAt: now(),
        });
        lastRenderedChatKey = '';
        renderAll();
        showToast(`✅ 已加载云端可用历史（共 ${data.transcript.length} 条）`);
        return;
      }
      showToast('ℹ️ 当前已是最新可用历史记录');
    } catch (err) {
      showToast('❌ 加载历史失败：' + (err?.message || err));
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
      }
    }
  }

  function renderActiveChatStage(foundArg) {
    const activeSessionId = getActiveSessionId();
    const found = foundArg && foundArg.session ? foundArg : findSessionGlobal(activeSessionId);
    if (!found) return;
    const { session: s } = found;
    const hubState = getHubState();
    const langPref = getLangPref();
    if (
      (s._wireTruncated || s._historyTextTruncated || isLikelyTruncatedReplyText(s.transcript)) &&
      !expandedTranscriptBySession.has(s.id) &&
      !(hasLoadedFullState() && (s.status === 'running' || s.status === 'approval'))
    ) {
      void hydrateColdSessionTranscript(s.hostId, s.id, s.sessionRev || '');
    } else if (
      localTranscriptStore &&
      typeof localTranscriptStore.put === 'function' &&
      s.status !== 'running' &&
      Array.isArray(s.transcript) &&
      s.transcript.length > 0 &&
      !s._wireTruncated &&
      !s._historyTextTruncated &&
      !isLikelyTruncatedReplyText(s.transcript) &&
      !hasTruncatedEarlierTurnText(s.transcript)
    ) {
      void localTranscriptStore.put(s.id, {
        hostId: s.hostId,
        transcript: s.transcript,
        sessionRev: s.sessionRev || '',
        totalCount: Math.max(Number(s.totalTranscriptCount) || 0, s.transcript.length),
        complete: true,
      });
    }

    const chatHeaderTitle = stripRedundantProjectPrefix(s.title, s.project);
    const goalCopilotUi = getGoalCopilotUi();
    if (goalCopilotUi) {
      const copilotSessKey = `${s.hostId || 'local'}::${s.id || ''}`;
      if (copilotSessKey !== lastCopilotSyncedSessionKey) {
        lastCopilotSyncedSessionKey = copilotSessKey;
        void goalCopilotUi.syncSessionGoal(s);
        goalCopilotUi.renderForActiveSession(s);
      } else {
        goalCopilotUi.handleSessionUpdate(s);
        goalCopilotUi.renderForActiveSession(s);
      }
    }
    const chatTitleEl = documentRef?.getElementById('chatTitle');
    if (chatTitleEl && chatTitleEl.dataset.titleKey !== `${langPref}:${chatHeaderTitle}`) {
      chatTitleEl.dataset.titleKey = `${langPref}:${chatHeaderTitle}`;
      chatTitleEl.textContent = chatHeaderTitle;
    }
    const harnessNameText = s.harness === 'antigravity-ide'
      ? 'Antigravity IDE'
      : s.harness === 'codex'
        ? 'Codex'
        : s.harness === 'workbuddy'
          ? 'WorkBuddy'
          : s.harness === 'doubao'
            ? '豆包电脑版'
            : s.harness === 'claude'
              ? 'Claude Code'
              : 'DSH';
    const isObserveOnly = s.controlMode === 'observe-only' && s.harness !== 'dsh';
    const modeTag = isObserveOnly
      ? ' · 👀 仅观测'
      : s.controlMode === 'idle-resumable' || (s.controlMode === 'observe-only' && s.harness === 'dsh')
        ? ' · 🔵 可续聊'
        : '';
    const compactChatProj = formatCompactProjectLabel(s.project);
    const hostOnline = isHostLiveOnline(found.host);
    const offlineSubTag = hostOnline ? '' : ' · ⚪ 已离线';
    const nextSubHtml = `${renderHarnessBadgeHtml(s.harness, 'inline')} ${esc(harnessNameText)} · 📁 ${esc(compactChatProj)} · 💻 ${esc(s.hostName)} (${s.msgCount} 条对话)${esc(modeTag)}${esc(offlineSubTag)}`;
    const chatSubEl = documentRef?.getElementById('chatSub');
    const nextSubSig = `${langPref}:${nextSubHtml}`;
    if (chatSubEl && chatSubEl.dataset.subSig !== nextSubSig) {
      chatSubEl.dataset.subSig = nextSubSig;
      chatSubEl.innerHTML = nextSubHtml;
    }

    const chatPermPillEl = documentRef?.getElementById('chatPermPill');
    if (chatPermPillEl) {
      const isMemberView = hubState?.role === 'member';
      const supportsPolicy = !isObserveOnly && s.harness !== 'doubao';
      if (!supportsPolicy) {
        chatPermPillEl.style.display = 'none';
        chatPermPillEl.dataset.permSig = '';
      } else if (isMemberView) {
        const memMode = String(hubState?.currentMember?.permissionMode || 'sandbox_auto');
        const compactLabel = memMode === 'strict'
          ? '🛡️ 严格'
          : memMode === 'sandbox_auto'
            ? '⚡ 沙箱'
            : '🚀 自动';
        const toneCls = memMode === 'strict' ? 'tone-strict' : memMode === 'sandbox_auto' ? 'tone-sandbox' : 'tone-turbo';
        const nextClass = `conv-perm-pill ${toneCls} is-readonly`;
        const nextPermSig = `mem:${langPref}:${nextClass}:${compactLabel}`;
        chatPermPillEl.style.display = 'inline-flex';
        chatPermPillEl.style.pointerEvents = 'none';
        chatPermPillEl.disabled = true;
        if (chatPermPillEl.dataset.permSig !== nextPermSig) {
          chatPermPillEl.dataset.permSig = nextPermSig;
          chatPermPillEl.className = nextClass;
          chatPermPillEl.title = '当前操作审批档位（由管理员配置）';
          chatPermPillEl.innerHTML = `<span>${esc(compactLabel)}</span>`;
          if (langPref === 'en') applyLangToDom(chatPermPillEl, langPref);
        }
      } else {
        chatPermPillEl.style.pointerEvents = '';
        chatPermPillEl.disabled = false;
        const effPol = resolveWebEffectivePermissionPolicy(found.host?.bridgeState?.permissionPolicy, {
          harness: s.harness,
          conversationId: s.id,
        });
        const isConvOverride = effPol.source === 'conversation';
        const compactLabel = effPol.mode === 'strict'
          ? '🛡️ 严格'
          : effPol.mode === 'sandbox_auto'
            ? '⚡ 沙箱'
            : '🚀 自动';
        const fullTitle = isConvOverride
          ? `当前对话已单独设为：${effPol.meta.fullLabel}（点击切换）`
          : `当前生效审批档位：${effPol.meta.fullLabel}（点击单独调整本对话）`;
        const nextClass = `conv-perm-pill ${effPol.meta.toneClass}${isConvOverride ? ' is-overridden' : ''}`;
        const nextPermSig = `${langPref}:${nextClass}:${compactLabel}:${isConvOverride ? 1 : 0}:${effPol.alwaysAllowFamilies.length}`;
        chatPermPillEl.style.display = 'inline-flex';
        if (chatPermPillEl.dataset.permSig !== nextPermSig) {
          chatPermPillEl.dataset.permSig = nextPermSig;
          chatPermPillEl.className = nextClass;
          chatPermPillEl.title = fullTitle;
          chatPermPillEl.innerHTML = `${isConvOverride ? '<span class="perm-override-dot"></span>' : ''}<span>${esc(compactLabel)}</span>`;
          if (langPref === 'en') applyLangToDom(chatPermPillEl, langPref);
        }
      }
    }

    const offlineBannerEl = documentRef?.getElementById('chatOfflineBanner');
    if (offlineBannerEl) {
      if (!hostOnline) {
        const lastSeenStr = found.host?.lastSeen ? `（${formatTime(found.host.lastSeen)}）` : '';
        const runningHint = s.status === 'running' ? '；离线前运行中的任务将在恢复连网后同步进度' : '';
        const nextOfflineHtml = `<span>⚪ <strong>${esc(s.hostName)}</strong> 已离线${esc(lastSeenStr)} · 可查看历史记录，发消息将排队（10 分钟内上线自动执行）${esc(runningHint)}</span>`;
        offlineBannerEl.style.display = 'flex';
        const nextOfflineSig = `${langPref}:${nextOfflineHtml}`;
        if (offlineBannerEl.dataset.offlineSig !== nextOfflineSig) {
          offlineBannerEl.dataset.offlineSig = nextOfflineSig;
          offlineBannerEl.innerHTML = nextOfflineHtml;
        }
      } else {
        offlineBannerEl.style.display = 'none';
        offlineBannerEl.dataset.offlineSig = '';
      }
    }

    const agyCliBannerEl = documentRef?.getElementById('chatAgyCliBanner');
    if (agyCliBannerEl) {
      const hostObj = found.host;
      const agySt = hostObj?.bridgeState?.antigravityStatus || null;
      const hostVer = String(hostObj?.bridgeState?.agentVersion || '').trim();
      const hubVer = String(hubState.build?.version || '0.9.34').trim();
      const installingAgyCliMap = getInstallingAgyCliMap();
      const upgradingHostMap = getUpgradingHostMap();
      const dismissedAgyCliBannerHosts = getDismissedAgyCliBannerHosts();
      const isLegacyDegraded = Boolean(
        !agySt &&
        s.harness === 'antigravity-ide' &&
        !s.hasLiveSummary &&
        !(hostObj?.bridgeState?.tasks || []).some(t => t.harness === 'antigravity-ide' && t.hasLiveSummary) &&
        !(hostObj?.bridgeState?.antigravityPlugins || []).length
      );
      const needsCliInstall = Boolean(agySt ? agySt.needsCliInstall : isLegacyDegraded);
      const needsCliLogin = Boolean(agySt?.needsCliLogin);
      const isInstallingCli = Boolean(
        agySt?.installing ||
        (installingAgyCliMap[s.hostId] && now() - installingAgyCliMap[s.hostId] < 180000)
      );
      const isUpgradingThisHost = Boolean(
        upgradingHostMap[s.hostId] && now() - upgradingHostMap[s.hostId] < 95000
      );
      const needsUpgradeFirst = Boolean(
        isLegacyDegraded && (!hostVer || compareSemver(hostVer, '0.9.34') < 0)
      );
      const showAgyBanner = Boolean(
        hubState?.role !== 'member' &&
        hostOnline &&
        s.harness === 'antigravity-ide' &&
        (needsCliInstall || needsCliLogin) &&
        !dismissedAgyCliBannerHosts.has(s.hostId)
      );
      if (showAgyBanner) {
        const msgText = needsCliLogin
          ? `🔑 ${s.hostName} 已装 agy CLI 但未登录，登录后即可解锁锁屏发消息与切模型`
          : `⚠️ ${s.hostName} 仅装了 Antigravity 桌面端：锁屏发不出、易串窗口且切模型不生效`;
        const btnHtml = needsCliLogin
          ? `<button type="button" class="chat-agy-cli-btn" onclick="loginHostAgyCli('${escJsStr(s.hostId)}', '${escJsStr(s.hostName)}')">🔑 去登录</button>`
          : needsUpgradeFirst
            ? `<button type="button" class="chat-agy-cli-btn" onclick="upgradeHostTurbo('${escJsStr(s.hostId)}', '${escJsStr(s.hostName)}')" ${isUpgradingThisHost ? 'disabled' : ''}>${isUpgradingThisHost ? '升级中…' : `🚀 升 v${esc(hubVer)} 后装 CLI`}</button>`
            : `<button type="button" class="chat-agy-cli-btn" onclick="installHostAgyCli('${escJsStr(s.hostId)}', '${escJsStr(s.hostName)}')" ${isInstallingCli ? 'disabled' : ''}>${isInstallingCli ? '⏳ 安装中…' : '⚡ 一键装 CLI'}</button>`;
        const nextAgyHtml = `
          <span>${esc(msgText)}</span>
          <span class="agy-cli-actions">
            ${btnHtml}
            <button type="button" class="chat-agy-cli-close" aria-label="关闭提示" onclick="dismissChatAgyCliBanner('${escJsStr(s.hostId)}')">×</button>
          </span>
        `;
        agyCliBannerEl.style.display = 'flex';
        const nextAgySig = `${langPref}:${nextAgyHtml}`;
        if (agyCliBannerEl.dataset.agySig !== nextAgySig) {
          agyCliBannerEl.dataset.agySig = nextAgySig;
          agyCliBannerEl.innerHTML = nextAgyHtml;
          if (langPref === 'en') applyLangToDom(agyCliBannerEl, langPref);
        }
      } else {
        agyCliBannerEl.style.display = 'none';
        agyCliBannerEl.dataset.agySig = '';
      }
    }

    const otherApprovalsInfo = pickOtherPendingApprovals(
      hubState.hosts || [],
      s.id,
      windowRef?.__dshSettlingApprovals || {},
      { isHostOnline: isHostLiveOnline },
    );
    const otherApproval = otherApprovalsInfo.primary;
    const alertBar = documentRef?.getElementById('chatSwitchAlert');
    if (otherApproval && alertBar) {
      const app = otherApproval.app;
      const isOtherQuestion = Boolean(app.kind === 'question' || Array.isArray(app.questions));
      const otherProj = app.project ? `${formatCompactProjectLabel(app.project)} / ` : '';
      const rawReason = String(app.lastError ? `⚠️ ${app.lastError}` : (app.promptTitle || app.reason || app.toolName || '')).trim();
      const countTagHtml = otherApprovalsInfo.totalCount > 1
        ? `<span class="chat-alert-count">+${otherApprovalsInfo.totalCount - 1}</span>`
        : '';
      const actionsHtml = app.settling
        ? `<button type="button" class="chat-alert-btn primary" disabled>⏳ 处理中…</button>`
        : isOtherQuestion
          ? `
              <button type="button" class="chat-alert-btn primary" onclick="jumpToApprovalSession('${escJsStr(app.agentId)}')">去选择 ›</button>
              <button type="button" class="chat-alert-btn ghost" onclick="sendApprovalDecision('${escJsStr(otherApproval.host.hostId)}', '${escJsStr(app.code)}', false, 4, '${escJsStr(app.agentId || '')}')">跳过</button>
            `
          : `
              <button type="button" class="chat-alert-btn approve" onclick="sendApprovalDecision('${escJsStr(otherApproval.host.hostId)}', '${escJsStr(app.code)}', true, 1, '${escJsStr(app.agentId || '')}')">✓ 允许</button>
              <button type="button" class="chat-alert-btn deny" onclick="sendApprovalDecision('${escJsStr(otherApproval.host.hostId)}', '${escJsStr(app.code)}', false, 4, '${escJsStr(app.agentId || '')}')">拒绝</button>
              <button type="button" class="chat-alert-btn inspect" onclick="jumpToApprovalSession('${escJsStr(app.agentId)}')">进去看</button>
            `;
      const nextAlertHtml = `
          <div class="chat-alert-main" onclick="jumpToApprovalSession('${escJsStr(app.agentId)}')">
            <div class="chat-alert-title-row">
              <span class="chat-alert-title">${isOtherQuestion ? '💬' : '⚡'} [${esc(otherApproval.host.hostName)}] ${esc(otherProj)}${esc(app.title || app.toolName || (isOtherQuestion ? '待你选择' : '待你审批'))}</span>
              ${countTagHtml}
            </div>
            ${rawReason ? `<div class="chat-alert-desc${app.lastError ? ' is-error' : ''}">${esc(rawReason)}</div>` : ''}
          </div>
          <div class="chat-alert-actions">${actionsHtml}</div>
        `;
      alertBar.style.display = 'flex';
      const nextAlertSig = `${langPref}:${otherApprovalsInfo.totalCount}:${app.code}:${app.settling ? 1 : 0}:${app.lastError || ''}:${nextAlertHtml}`;
      if (alertBar.dataset.alertSig !== nextAlertSig) {
        alertBar.dataset.alertSig = nextAlertSig;
        alertBar.innerHTML = nextAlertHtml;
        if (langPref === 'en') applyLangToDom(alertBar, langPref);
      }
    } else if (alertBar) {
      alertBar.style.display = 'none';
      alertBar.dataset.alertSig = '';
    }
    renderChatReturnBanner(s.id);

    reconcileDeliveredComposerDraft(s, found.host);
    switchComposerSession(s.id);
    updateChatModelPill(s, found.host);

    const composerKey = `${s.id}:${s.status}:${s.controlMode || ''}:${hostOnline ? 1 : 0}`;
    if (composerKey !== lastRenderedComposerKey && documentRef) {
      lastRenderedComposerKey = composerKey;
      const runningBar = documentRef.getElementById('runningControlBar');
      const chatInput = documentRef.getElementById('globalPromptInput');
      const sendBtn = documentRef.getElementById('chatSendBtn');
      const voiceBtn = documentRef.getElementById('chatVoiceBtn');
      const imageBtn = documentRef.getElementById('chatImageBtn');
      const composerCard = documentRef.getElementById('composerUnifiedCard');
      const toolbarRow =
        typeof documentRef.querySelector === 'function'
          ? documentRef.querySelector('#composerUnifiedCard .composer-toolbar-row')
          : null;
      const attachStrip = documentRef.getElementById('composerAttachmentsStrip');
      if (isObserveOnly) {
        runningBar?.classList.remove('show');
        sendBtn?.classList.remove('offline-queue');
        if (chatInput) {
          chatInput.disabled = true;
          chatInput.placeholder = '👀 当前会话为观察模式（仅支持查看对话记录）';
        }
        if (sendBtn) {
          sendBtn.disabled = true;
          sendBtn.style.display = 'none';
          sendBtn.textContent = '👀 仅观察';
        }
        if (composerCard?.classList) composerCard.classList.remove('wechat-voice-mode');
        if (voiceBtn) {
          voiceBtn.disabled = true;
          voiceBtn.style.display = 'none';
        }
        if (imageBtn) {
          imageBtn.disabled = true;
          imageBtn.style.display = 'none';
        }
        if (toolbarRow) toolbarRow.style.display = 'none';
        if (attachStrip) attachStrip.style.display = 'none';
      } else {
        if (composerCard?.classList) {
          composerCard.classList.toggle('wechat-voice-mode', Boolean(isWechatVoiceMode()));
        }
        if (voiceBtn) {
          voiceBtn.disabled = false;
          voiceBtn.style.display = '';
        }
        if (imageBtn) {
          imageBtn.disabled = false;
          imageBtn.style.display = '';
        }
        if (toolbarRow) toolbarRow.style.display = '';
        renderAttachmentStrip('chat');
        if (!hostOnline) {
          runningBar?.classList.remove('show');
          if (chatInput) {
            chatInput.disabled = false;
            chatInput.placeholder = '⚪ 电脑已离线，发送将排队（10 分钟内上线自动执行）...';
          }
          if (sendBtn) {
            sendBtn.disabled = false;
            sendBtn.style.display = '';
            sendBtn.classList.add('offline-queue');
            sendBtn.textContent = '⏳ 排队发送';
          }
        } else if (s.status === 'running') {
          sendBtn?.classList.remove('offline-queue');
          runningBar?.classList.add('show');
          const canSteer = s.capabilities?.canSteer !== false && s.harness !== 'claude';
          if (!canSteer) {
            if (chatInput) {
              chatInput.disabled = true;
              chatInput.placeholder = '⏳ 当前后端正在执行中（不支持实时插话，可点击上方停止）';
            }
            if (sendBtn) {
              sendBtn.disabled = true;
              sendBtn.style.display = 'none';
              sendBtn.textContent = '🟢 执行中';
            }
          } else {
            if (chatInput) {
              chatInput.disabled = false;
              chatInput.placeholder = '⚡ 实时插话 (Steer)：补充指令将立即注入...';
            }
            if (sendBtn) {
              sendBtn.disabled = false;
              sendBtn.style.display = '';
              sendBtn.textContent = '⚡ 插话';
            }
          }
        } else {
          sendBtn?.classList.remove('offline-queue');
          runningBar?.classList.remove('show');
          if (chatInput) {
            chatInput.disabled = false;
            chatInput.placeholder = s.controlMode === 'idle-resumable'
              ? `发指令通过 ${s.harnessLabel || s.harness} CLI 继续对话...`
              : '发指令继续对话...';
          }
          if (sendBtn) {
            sendBtn.disabled = false;
            sendBtn.style.display = '';
            sendBtn.textContent = '发送';
          }
        }
      }
      if (chatInput) {
        chatInput.dataset.origPlaceholder = chatInput.placeholder;
      }
      if (voiceBtn && chatInput) {
        voiceBtn.style.opacity = chatInput.disabled ? '0.52' : '';
      }
      syncWechatHoldBtnState();
    }
    const syncingCompleted = Boolean(isCompletedPushSyncingForSession(s.id));
    const runningBarLabelEl = documentRef?.getElementById('runningControlBarLabel');
    if (runningBarLabelEl && s.status === 'running') {
      const hasSubagentRunning = Array.isArray(s.activeSubagents) && s.activeSubagents.length > 0;
      const nextRunningLabel = syncingCompleted
        ? (langPref === 'en' ? '🔄 Syncing latest reply...' : '🔄 正在同步最新结论…')
        : (hasSubagentRunning && s.runningSummary
          ? `🟢 ${String(s.runningSummary).slice(0, 120)}`
          : (langPref === 'en' ? '🟢 AI is working on your computer...' : '🟢 AI 正在电脑上执行任务...'));
      if (runningBarLabelEl.textContent !== nextRunningLabel) {
        runningBarLabelEl.textContent = nextRunningLabel;
      }
    }

    const trSig = s.transcript
      .slice(-6)
      .map(m => `${m.role}:${typeof m.stepIndex === 'number' ? m.stepIndex : ''}:${m.queuedCmdId || ''}:${m.expiredCmdId || ''}:${(m.text || '').length}:${(m.text || '').slice(-32)}:${(m.thinking || '').length}:${(m.tools || []).length}:${(m.artifacts || []).length}:${m.waitingForInput ? 1 : 0}`)
      .join('|');
    const fcMeta = computeChangedFilesMeta(s.changedFiles);
    const fcReviewed = Boolean(fcMeta.sig && filesCardReviewedSigBySession.get(s.id) === fcMeta.sig);
    const fcCollapsed = !filesExpandedSessionIds.has(s.id);
    const artCollapsed = !artifactsExpandedSessionIds.has(s.id);
    const syncingApproval = !s.approvalObj && Boolean(isApprovalPushSyncingForSession(s.id));
    const totalTrTextLen = getTotalTranscriptTextLen(s.transcript);
    const approvalQCount = Array.isArray(s.approvalObj?.questions) ? s.approvalObj.questions.length : 0;
    const approvalQOptSig = approvalQCount > 0
      ? s.approvalObj.questions
        .map(q => {
          const optsSig = Array.isArray(q?.options)
            ? q.options.map(o => `${String(typeof o === 'string' ? o : (o?.label || '')).length}:${String(o?.description || '').length}`).join('.')
            : '';
          return `${q?.id || ''}:${String(q?.question || '').length}:${q?.multiSelect ? 1 : 0}:${String(q?.detail || '').length}:${optsSig}`;
        })
        .join(',')
      : '';
    const approvalOptsSig = Array.isArray(s.approvalObj?.options)
      ? s.approvalObj.options.map(o => `${o?.index || ''}:${String(o?.label || '').length}:${o?.isSyntheticAlways ? 1 : 0}`).join(',')
      : '';
    const approvalMetaSig = `${String(s.approvalObj?.promptTitle || '').length}:${String(s.approvalObj?.commandLine || '').length}:${approvalOptsSig}`;
    const chatKey = `${s.id}:${s.status}:${hostOnline ? 1 : 0}:${s.isStalledMidTurn ? 1 : 0}:${s.sessionRev || ''}:${s.transcript.length}:${totalTrTextLen}:${hydratingWireSessionIds.has(s.id) ? 1 : 0}:${trSig}:${s.approvalObj?.code || ''}:${s.approvalObj?.kind || ''}:${approvalQCount}:${approvalQOptSig}:${approvalMetaSig}:${s.approvalObj?.settling ? 1 : 0}:${s.approvalObj?.lastError || ''}:${syncingApproval ? 1 : 0}:${syncingCompleted ? 1 : 0}:${(s.changedFiles || []).length}:${fcMeta.sig}:${fcCollapsed ? 1 : 0}:${fcReviewed ? 1 : 0}:${artCollapsed ? 1 : 0}:${(s.artifacts || []).length}`;
    const nextPluginsSig = `${s.hostId || ''}|${computeHostPluginsSig(found.host)}`;
    if (chatKey === lastRenderedChatKey) {
      if (nextPluginsSig !== lastHydratedPluginsSig) {
        const existingBox = documentRef?.getElementById('chatMessages');
        if (existingBox) {
          hydrateAntigravityPluginCards(found.host, existingBox);
          lastHydratedPluginsSig = nextPluginsSig;
        }
      }
      return;
    }
    const box = documentRef?.getElementById('chatMessages');
    if (!box) return;
    const chatTouchDownAt = getChatTouchDownAt();
    const sameSessionAlreadyRendered = Boolean(
      lastRenderedChatKey &&
      box.dataset.dshSession === String(activeSessionId)
    );
    if (
      sameSessionAlreadyRendered &&
      (
        (chatTouchDownAt > 0 && now() - chatTouchDownAt < 3500) ||
        isChatUserScrolling()
      )
    ) {
      // Never swap the DOM under the user's finger / iOS momentum scroll; flush once scrolling settles.
      setPendingChatRenderAfterTouch(true);
      return;
    }
    setPendingChatRenderAfterTouch(false);
    lastRenderedChatKey = chatKey;
    const openDetailIds = new Set(
      Array.from(box.querySelectorAll('details[open][data-detail-id]')).map(el => el.dataset.detailId)
    );
    const sessionSwitched = box.dataset.dshSession !== String(activeSessionId) || lastRenderedChatSessionId !== s.id;
    if (
      sessionSwitched &&
      !pendingRestoreScrollBySession.has(s.id) &&
      !isAnchorLatestReplyPending(s.id)
    ) {
      setChatPinnedToBottom(true);
    }
    const prevScrollTop = box.scrollTop;
    const prevScrollHeight = box.scrollHeight;
    const needViewportAnchor = Boolean(
      !sessionSwitched &&
      !pendingRestoreScrollBySession.has(s.id) &&
      !isAnchorLatestReplyPending(s.id) &&
      !getChatPinnedToBottom()
    );
    const savedViewportAnchor = needViewportAnchor ? captureViewportMessageAnchor(box) : null;
    box.dataset.dshSession = String(activeSessionId);
    const rawMsgs = s.transcript.length > 0
      ? s.transcript
      : [{ role: 'assistant', text: s.rawLastPreview || s.lastPreview }];

    const msgs = [];
    for (const item of rawMsgs) {
      if (!item) continue;
      const prev = msgs[msgs.length - 1];
      if (
        item.role === 'assistant' &&
        prev &&
        prev.role === 'assistant' &&
        !prev.waitingForInput &&
        !item.waitingForInput &&
        !prev.isErrorNotice &&
        !item.isErrorNotice
      ) {
        if (!prev._thoughtList) {
          prev._thoughtList = prev.thinking ? [String(prev.thinking).trim()] : [];
          prev._textList = prev.text && !prev.isToolStepOnly ? [String(prev.text).trim()] : [];
          prev._toolList = [
            ...(Array.isArray(prev.toolCalls) && prev.toolCalls.length > 0 ? prev.toolCalls : (prev.tools || [])),
          ];
          prev._artifactMap = new Map(
            (Array.isArray(prev.artifacts) ? prev.artifacts : []).filter(a => a && a.path).map(a => [a.path, a])
          );
          prev._stepCount = prev.thinkingStepCount || (prev.thinking ? 1 : 0);
        }
        if (item.thinking && String(item.thinking).trim()) {
          prev._thoughtList.push(String(item.thinking).trim());
          prev._stepCount += item.thinkingStepCount || 1;
        }
        if (item.text && !item.isToolStepOnly && String(item.text).trim()) {
          prev._textList.push(String(item.text).trim());
        }
        const nextTools =
          Array.isArray(item.toolCalls) && item.toolCalls.length > 0 ? item.toolCalls : (item.tools || []);
        for (const t of nextTools) {
          if (t) prev._toolList.push(t);
        }
        for (const a of (Array.isArray(item.artifacts) ? item.artifacts : [])) {
          if (a && a.path) prev._artifactMap.set(a.path, a);
        }
        prev.thinkingStepCount = prev._stepCount;
        prev.thinking =
          prev._thoughtList.length <= 1
            ? prev._thoughtList[0] || ''
            : prev._thoughtList
              .map((th, idx) => (th.startsWith('【思考') ? th : `【思考 ${idx + 1}】\n${th}`))
              .join('\n\n');
        prev.text = prev._textList.join('\n\n');
        prev.tools = prev._toolList;
        prev.toolCalls = prev._toolList;
        prev.artifacts = prev._artifactMap.size > 0 ? [...prev._artifactMap.values()] : undefined;
        prev.isToolStepOnly = false;
      } else {
        msgs.push({ ...item });
      }
    }

    const isAntigravityRevertEligibleSession = Boolean(
      hubState?.role !== 'member' &&
      (s.harness === 'antigravity-ide' || String(s.id || '').startsWith('agy-ide:')) &&
      hostOnline &&
      !isObserveOnly &&
      s.status !== 'running'
    );
    const msgAnchorKeys = buildStableMsgAnchorKeys(msgs);
    const resolveArtifactBadgeTitle = (art, isHtmlArt) => {
      const rawT = String(art?.title || '').trim();
      const nameStem = String(art?.name || '')
        .replace(/\.[a-z0-9]+$/i, '')
        .trim();
      if (!rawT || rawT.toLowerCase() === nameStem.toLowerCase() || /^artifact$/i.test(rawT)) {
        return art?.kind === 'walkthrough' ? 'Walkthrough' : isHtmlArt ? 'HTML 网页' : '交付文档';
      }
      return rawT;
    };
    const hydratedEntryForTail = hydratedWireTranscriptBySession.get(s.id);
    const latestReplyNeedsHydration = Boolean(
      s._wireTruncated || isLikelyTruncatedReplyText(s.transcript)
    );
    const buildAssistantBubbleInnerHtml = (m, msgIdx, targetAssistantTexts) => {
      const thinkId = `think-${msgIdx}`;
      const stepCountLabel = m.thinkingStepCount > 1 ? ` · 共 ${m.thinkingStepCount} 步` : '';
      const thought = m.thinking
        ? `<details class="thought-box thinking-details" data-detail-id="${thinkId}" ${openDetailIds.has(thinkId) ? 'open' : ''}><summary>💭 思考过程${stepCountLabel} (点击展开)</summary><div style="margin-top:6px;white-space:pre-wrap;">${esc(m.thinking)}</div></details>`
        : '';
      const rawTools = Array.isArray(m.toolCalls) && m.toolCalls.length > 0 ? m.toolCalls : (m.tools || []);
      let tools = '';
      if (rawTools.length > 0) {
        const isOlderCollapsedMsg = msgIdx < msgs.length - 6;
        const toolItemsHtml = rawTools.map((t, tIdx) => {
          const tName = typeof t === 'string' ? t : (t.name || 'tool');
          const tSummary = typeof t === 'string' ? '' : (t.summary || t.argsSummary || '');
          const rawDetail = typeof t === 'string' ? '执行完毕' : (t.commandLine || t.output || tSummary || '执行完毕');
          const tDetail = isOlderCollapsedMsg && rawDetail.length > 600
            ? rawDetail.slice(0, 600) + '...'
            : rawDetail;
          const chipId = `tool-${msgIdx}-${tIdx}`;
          return `
              <details class="tool-chip-details" data-detail-id="${chipId}" ${openDetailIds.has(chipId) ? 'open' : ''}>
                <summary><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🔧 ${esc(tName)}${tSummary ? ` · ${esc(tSummary.slice(0, 64))}` : ''}</span><span style="color:#94a3b8;font-size:10.5px;white-space:nowrap;flex-shrink:0;">点击查看详情 ▾</span></summary>
                <div class="tool-chip-output">${esc(tDetail)}</div>
              </details>
            `;
        }).join('');
        if (rawTools.length > 1) {
          const groupId = `tool-group-${msgIdx}`;
          const uniqueToolNames = [...new Set(rawTools.map(t => (typeof t === 'string' ? t : (t.name || 'tool'))))].slice(0, 4).join(', ');
          tools = `<details class="thought-box thinking-details" data-detail-id="${groupId}" ${openDetailIds.has(groupId) ? 'open' : ''} style="margin-bottom:8px;"><summary>🔧 执行过程 · 共 ${rawTools.length} 次工具调用 (${esc(uniqueToolNames)}) (点击展开)</summary><div class="tool-chips" style="margin-top:6px;">${toolItemsHtml}</div></details>`;
        } else {
          tools = `<div class="tool-chips" style="margin-bottom:8px;">${toolItemsHtml}</div>`;
        }
      }
      const msgArtifacts = Array.isArray(m.artifacts) ? m.artifacts.filter(a => a && a.path) : [];
      const artifactsCardHtml = msgArtifacts.length > 0 ? `
        <div class="agy-artifact-card-list">
          ${msgArtifacts.map(art => {
        const encArtPath = encodeURIComponent(art.path || '').replace(/'/g, '%27');
        const isHtmlArt = isHtmlFileName(art.name || art.path || '');
        const badgeIcon = art.kind === 'walkthrough' ? '📋' : art.kind === 'plan' ? '🗺️' : art.kind === 'task' ? '☑️' : isHtmlArt ? '🌐' : '📄';
        const badgeTitle = resolveArtifactBadgeTitle(art, isHtmlArt);
        return `
              <div class="agy-artifact-card" onclick="openChatFileLink('${encArtPath}')">
                <div class="agy-artifact-card-head">
                  <span class="agy-artifact-icon">${badgeIcon}</span>
                  <div class="agy-artifact-titles">
                    <div class="agy-artifact-title-row">
                      <span class="agy-artifact-kind-pill">${esc(badgeTitle)}</span>
                      <span class="agy-artifact-name">${esc(art.name || 'walkthrough.md')}</span>
                    </div>
                    ${art.summary ? `<div class="agy-artifact-summary">${esc(String(art.summary).replace(/\s+/g, ' ').slice(0, 140))}</div>` : ''}
                  </div>
                  <button type="button" class="agy-artifact-open-btn" onclick="event.stopPropagation(); openChatFileLink('${encArtPath}')">${isHtmlArt ? '体验网页 ›' : '打开 ›'}</button>
                </div>
              </div>
            `;
      }).join('')}
        </div>
      ` : '';
      const isColdTruncatedTail = Boolean(
        msgIdx === msgs.length - 1 &&
        latestReplyNeedsHydration &&
        (
          hydratingWireSessionIds.has(s.id) ||
          (!hydratedEntryForTail && !hostHydratedSessionRevBySession.has(s.id))
        )
      );
      const rawReplyText = m.text ? String(m.text).trim() : '';
      const cleanReplyText = isColdTruncatedTail && rawReplyText.length >= 250
        ? rawReplyText
          .replace(/\[[^\]]*\]\([^)]*$/, '')
          .replace(/\[[^\]]*$/, '')
          .trimEnd() + '…'
        : rawReplyText;
      if (cleanReplyText) {
        targetAssistantTexts[msgIdx] = cleanReplyText;
      } else {
        delete targetAssistantTexts[msgIdx];
      }
      const copyFooterHtml = cleanReplyText
        ? renderAssistantFooterHtml(s.id, msgIdx, cleanReplyText, {
          isTruncatedPreview: isColdTruncatedTail && rawReplyText.length >= 250,
        })
        : '';
      const renderedMdHtml = cleanReplyText ? formatAssistantText(cleanReplyText, msgArtifacts) : '';
      const bodyHtml = renderedMdHtml
        ? `<div class="md-body">${renderedMdHtml}</div>${copyFooterHtml}`
        : cleanReplyText && msgArtifacts.length > 0
          ? `${copyFooterHtml}`
          : `<div style="font-size:12.5px;color:var(--muted);margin-top:4px;">⚙️ 正在思考与执行工具调用...</div>`;
      return `${thought}${tools}${bodyHtml}${artifactsCardHtml}`;
    };

    const sessionArtifacts = Array.isArray(s.artifacts) ? s.artifacts.filter(a => a && a.path) : [];
    const sessionArtifactsHtml = sessionArtifacts.length > 0 ? `
        <div class="agy-files-changed-card agy-session-artifacts-card${artCollapsed ? ' is-collapsed' : ''}" data-artifacts-session="${esc(s.id)}">
          <button type="button" class="agy-session-artifacts-header" aria-expanded="${!artCollapsed}" onclick="toggleSessionArtifactsCard('${escJsStr(s.id)}')">
            <span class="agy-session-artifacts-title">📋 AI 交付文档 / Walkthrough (${sessionArtifacts.length})</span>
            <span class="agy-artifacts-toggle-pill">${artCollapsed ? '展开 ⌄' : '收起 ⌃'}</span>
          </button>
          <div class="agy-artifact-rows">
            ${sessionArtifacts.map(art => {
      const encArtPath = encodeURIComponent(art.path || '').replace(/'/g, '%27');
      const isHtmlArt = isHtmlFileName(art.name || art.path || '');
      const badgeIcon = art.kind === 'walkthrough' ? '📋' : art.kind === 'plan' ? '🗺️' : art.kind === 'task' ? '☑️' : isHtmlArt ? '🌐' : '📄';
      const rawT = String(art?.title || '').trim();
      const nameStem = String(art?.name || '').replace(/\.[a-z0-9]+$/i, '').trim();
      const badgeTitle = (!rawT || rawT.toLowerCase() === nameStem.toLowerCase() || /^artifact$/i.test(rawT))
        ? (art.kind === 'walkthrough' ? 'Walkthrough' : isHtmlArt ? 'HTML 网页' : '交付文档')
        : rawT;
      const summaryText = art.summary ? String(art.summary).replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      const hasDistinctSummary = Boolean(summaryText && summaryText.toLowerCase() !== String(art.name || '').trim().toLowerCase());
      return `
            <div class="agy-file-row agy-artifact-row${hasDistinctSummary ? ' has-summary' : ''}" style="cursor:pointer;" onclick="openChatFileLink('${encArtPath}')">
              <span class="agy-artifact-row-icon">${badgeIcon}</span>
              <span class="agy-artifact-kind-badge">${esc(badgeTitle)}</span>
              <span class="agy-file-name">${esc(art.name || '')}</span>
              ${hasDistinctSummary ? `<span class="agy-file-path">${esc(summaryText)}</span>` : ''}
              <span class="agy-artifact-open-tag">${isHtmlArt ? '体验网页 ›' : '打开 ›'}</span>
            </div>
          `;
    }).join('')}
          </div>
        </div>
      ` : '';

    const filesChangedHtml = ((s.harness === 'antigravity-ide' || s.harness === 'codex') && Array.isArray(s.changedFiles) && s.changedFiles.length > 0) ? `
        <div class="agy-files-changed-card${fcCollapsed ? ' is-collapsed' : ''}" data-files-session="${esc(s.id)}">
          <div class="agy-files-rows">
            ${s.changedFiles.slice(-8).map(fc => {
      const encFcPath = encodeURIComponent(fc.path || fc.name || '').replace(/'/g, '%27');
      return `
            <div class="agy-file-row" style="cursor:pointer;" onclick="openChatFileLink('${encFcPath}')">
              <span class="agy-file-dot">◉</span>
              <span class="agy-file-diff"><span class="add">+${Number(fc.added || 0)}</span><span class="del">-${Number(fc.removed || 0)}</span></span>
              <span class="agy-file-name">${esc(fc.name || '')}</span>
              <span class="agy-file-path">${esc(fc.displayPath || fc.path || '')}</span>
            </div>
          `;
    }).join('')}
          </div>
          <div class="agy-files-footer">
            <button type="button" class="agy-files-toggle" aria-expanded="${!fcCollapsed}" onclick="toggleFilesChangedCard('${escJsStr(s.id)}')">
              <span>📄 ${s.changedFiles.length} Files With Changes</span>
              <span class="agy-files-chevron">${fcCollapsed ? '⌄' : '⌃'}</span>
            </button>
            <div class="agy-files-footer-btns">
              <button type="button" class="agy-files-reject" onclick="openChangedFilesDrawer('${escJsStr(s.id)}')">查看改动</button>
              ${fcReviewed ? '' : `<button type="button" class="agy-files-accept" onclick="reviewFilesChangedCard('${escJsStr(s.id)}', '${escJsStr(fcMeta.sig)}')">确认已阅</button>`}
            </div>
          </div>
        </div>
      ` : '';

    const isQuestionApproval = Boolean(
      s.approvalObj && (s.approvalObj.kind === 'question' || Array.isArray(s.approvalObj.questions))
    );
    const isAgyApproval =
      s.approvalObj &&
      !isQuestionApproval &&
      (s.approvalObj.harness === 'antigravity-ide' || Array.isArray(s.approvalObj.options));
    const approvalStatusNoticeHtml = s.approvalObj?.lastError
      ? `<div style="margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35);color:#ef4444;font-size:12px;font-weight:600;">⚠️ ${esc(s.approvalObj.lastError)}</div>`
      : s.approvalObj?.settling
        ? `<div style="margin:8px 0;padding:8px 10px;border-radius:8px;background:var(--amber-soft);color:#d97706;font-size:12px;font-weight:600;">⏳ 正在同步到电脑端执行（最长等待 45 秒）...</div>`
        : '';
    const qDraft = isQuestionApproval
      ? getDshQuestionDraft(s.approvalObj.code, s.approvalObj.questions)
      : null;
    const isCuaQuestionApproval = Boolean(
      isQuestionApproval &&
        (/^cua_/i.test(String(s.approvalObj?.toolName || '')) ||
          (Array.isArray(s.approvalObj?.questions) &&
            s.approvalObj.questions.some(
              q =>
                q?.intentKind === 'approval' ||
                q?.id === 'cua-app-access' ||
                q?.id === 'cua-mouse-control' ||
                q?.id === 'cua-system-input',
            ))),
    );
    const approvalCardHtml = s.approvalObj ? (isQuestionApproval ? `
        <div class="dsh-question-card" data-question-code="${esc(s.approvalObj.code)}">
          <div class="dsh-question-card-header">
            <span class="dsh-question-badge-icon">${isCuaQuestionApproval ? '🖥' : '💬'}</span>
            <div class="dsh-question-card-title">${esc(s.approvalObj.promptTitle || '请做出选择以继续')}</div>
          </div>
          ${approvalStatusNoticeHtml}
          <div class="dsh-question-list">
            ${(Array.isArray(s.approvalObj.questions) ? s.approvalObj.questions : []).map((q, qIdx) => {
      const qId = String(q.id || `q_${qIdx + 1}`);
      const isCuaItem = Boolean(
        isCuaQuestionApproval ||
          q?.intentKind === 'approval' ||
          qId === 'cua-app-access' ||
          qId === 'cua-mouse-control' ||
          qId === 'cua-system-input',
      );
      const draftItem = qDraft?.[qId] || { selected: [], customText: '', useCustom: false };
      const selectedSet = new Set(Array.isArray(draftItem.selected) ? draftItem.selected : []);
      const customTrimmed = isCuaItem ? '' : String(draftItem.customText || '').trim();
      const isCustomActive = Boolean(
        !isCuaItem && customTrimmed && (q.multiSelect || draftItem.useCustom !== false || selectedSet.size === 0)
      );
      const opts = Array.isArray(q.options) ? q.options : [];
      const detailId = `q-detail-${esc(s.approvalObj.code)}-${qIdx}`;
      return `
                <div class="dsh-question-block" data-question-id="${esc(qId)}">
                  <div class="dsh-question-prompt-line">
                    ${q.header ? `<span class="dsh-question-header-pill">${esc(q.header)}</span>` : ''}
                    <span class="dsh-question-prompt-text">${esc(q.question || q.header || '请选择一项')}</span>
                    ${q.multiSelect ? `<span class="dsh-question-multi-tag">可多选</span>` : ''}
                  </div>
                  ${q.detail ? `
                    <details class="thought-box thinking-details" data-detail-id="${detailId}" ${openDetailIds.has(detailId) ? 'open' : ''} style="margin:6px 0 8px;">
                      <summary>${isCuaItem ? '📄 查看授权详情 (点击展开)' : '📄 查看完整方案内容 (点击展开)'}</summary>
                      <div class="md-body" style="margin-top:8px;max-height:260px;overflow-y:auto;">${formatAssistantText(String(q.detail))}</div>
                    </details>
                  ` : ''}
                  <div class="dsh-question-options">
                    ${opts.map((opt, oIdx) => {
        const label = String(opt.label || `选项 ${oIdx + 1}`);
        const isSel = (!q.multiSelect && isCustomActive) ? false : selectedSet.has(label);
        return `
                        <button
                          type="button"
                          class="dsh-question-opt ${isSel ? 'selected' : ''}"
                          data-q-id="${esc(qId)}"
                          data-opt-label="${esc(label)}"
                          ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="toggleDshQuestionOption('${escJsStr(s.approvalObj.code)}', '${escJsStr(qId)}', '${escJsStr(label)}', ${Boolean(q.multiSelect)})"`}
                        >
                          <div class="dsh-question-opt-top">
                            <span class="dsh-question-opt-check">${q.multiSelect ? (isSel ? '☑' : '☐') : (isSel ? '◉' : '○')}</span>
                            <span class="dsh-question-opt-label">${esc(label)}</span>
                          </div>
                          ${opt.description ? `<div class="dsh-question-opt-desc">${esc(opt.description)}</div>` : ''}
                        </button>
                      `;
      }).join('')}
                  </div>
                  ${isCuaItem ? '' : `<label class="dsh-question-custom-wrap ${isCustomActive ? 'is-active' : ''}" data-q-id="${esc(qId)}">
                    <span class="dsh-question-opt-check dsh-question-custom-check">${q.multiSelect ? (isCustomActive ? '☑' : '☐') : (isCustomActive ? '◉' : '○')}</span>
                    <input
                      type="text"
                      class="dsh-question-custom-input"
                      data-q-id="${esc(qId)}"
                      placeholder="或者直接输入自定义回答 / 补充说明..."
                      value="${esc(draftItem.customText || '')}"
                      ${s.approvalObj.settling ? 'disabled' : `onfocus="onDshQuestionCustomInput('${escJsStr(s.approvalObj.code)}', '${escJsStr(qId)}', this.value, ${Boolean(q.multiSelect)}, true)" oninput="onDshQuestionCustomInput('${escJsStr(s.approvalObj.code)}', '${escJsStr(qId)}', this.value, ${Boolean(q.multiSelect)})"`}
                    />
                  </label>`}
                </div>
              `;
    }).join('')}
          </div>
          <div class="dsh-question-footer">
            <button
              type="button"
              class="dsh-question-btn-skip"
              ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="sendApprovalDecision('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', false, 4, '${escJsStr(s.id)}')"`}
            >${isCuaQuestionApproval ? '拒绝' : '跳过 / 取消'}</button>
            <button
              type="button"
              class="dsh-question-btn-submit"
              ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="submitDshQuestionAnswers('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', '${escJsStr(s.id)}')"`}
            >${s.approvalObj.settling ? '⏳ 正在提交...' : (isCuaQuestionApproval ? '确认授权 ↵' : '提交选择 ↵')}</button>
          </div>
        </div>
      ` : isAgyApproval ? (() => {
      const rawAgyOpts = s.approvalObj.options && s.approvalObj.options.length > 0
        ? s.approvalObj.options
        : [
          { index: 1, label: 'Yes, allow this time' },
          { index: 2, label: 'Yes, and always allow in this conversation' },
          { index: 3, label: 'Yes, and always allow' },
          { index: 4, label: 'No (tell the agent what to do instead)' },
        ];
      const isDenyOption = (opt, pos, list = rawAgyOpts) => {
        const lbl = String(typeof opt === 'string' ? opt : (opt?.label || ''))
          .trim()
          .replace(/^\d+\s*[.)、]\s*/, '')
          .toLowerCase();
        if (/^(no\b|deny\b|reject\b|skip\b|拒绝|取消|不要|不同意)/.test(lbl)) return true;
        const idx = Number(opt?.index) || (pos + 1);
        return list.length >= 4 && idx === 4;
      };
      const agyOpts = rawAgyOpts.some((o, i) => isDenyOption(o, i, rawAgyOpts))
        ? rawAgyOpts
        : [
          ...rawAgyOpts,
          {
            index: 4,
            label: langPref === 'en' ? 'No (tell the agent what to do instead)' : '拒绝（告诉 AI 改成怎么做）',
            isDenySynthetic: true,
          },
        ];
      const denyOpt = agyOpts.find((o, i) => isDenyOption(o, i, agyOpts));
      const denyIdx = Number(denyOpt?.index) || (agyOpts.length === 2 ? 2 : 4);
      const agyDraft = getAgyApprovalDraft(s.approvalObj.code) || { selectedIdx: 1, denyReason: '' };
      const activeAgyIdx = Number(agyDraft.selectedIdx) || 1;
      const agyDenyReason = String(agyDraft.denyReason || '');
      const isDenySelected = Boolean(
        agyOpts.some((o, i) => (Number(o?.index) || (i + 1)) === activeAgyIdx && isDenyOption(o, i, agyOpts))
      );
      const agySubmitLabelHtml = s.approvalObj.settling
        ? '⏳ 处理中...'
        : isDenySelected
          ? (agyDenyReason.trim()
            ? (langPref === 'en' ? 'Deny &amp; Send <span>↵</span>' : '拒绝并发送 <span>↵</span>')
            : (langPref === 'en' ? 'Deny <span>↵</span>' : '拒绝执行 <span>↵</span>'))
          : 'Submit <span>↵</span>';
      return `
        <div class="agy-approval-card" data-approval-code="${esc(s.approvalObj.code)}">
          <div class="agy-approval-header">
            <span class="agy-approval-term-icon">&gt;_</span>
            <span>${esc(s.approvalObj.promptTitle || `Allow ${s.approvalObj.toolName}?`)}</span>
          </div>
          <div class="agy-approval-subtitle">${esc(s.approvalObj.subtitle || 'the auto-run safety check did not reach a decision')}</div>
          ${s.approvalObj.commandLine ? `<div class="agy-approval-cmd">${esc(s.approvalObj.commandLine)}</div>` : `<div class="agy-approval-cmd">${esc(s.approvalObj.reason || '')}</div>`}
          ${approvalStatusNoticeHtml}
          <div class="agy-approval-options">
            ${agyOpts.map((opt, pos) => {
        const optIdx = Number(opt?.index) || (pos + 1);
        const optLabel = typeof opt === 'string' ? opt : String(opt?.label || '');
        const optIsDeny = isDenyOption(opt, pos, agyOpts);
        const isSyntheticAlways = Boolean(opt && typeof opt === 'object' && opt.isSyntheticAlways);
        const dblAttr = optIsDeny
          ? ''
          : ` ondblclick="sendApprovalDecision('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', true, ${optIdx}, '${escJsStr(s.id)}')"`;
        return `
              <button type="button" class="agy-approval-opt ${optIdx === activeAgyIdx ? 'selected' : ''} ${isSyntheticAlways ? 'always-opt-highlight' : ''}" data-opt-idx="${optIdx}" data-is-deny="${optIsDeny ? '1' : '0'}" ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="selectAgyApprovalOption(${optIdx}, '${escJsStr(s.approvalObj.code)}')"${dblAttr}`}>
                <span class="agy-opt-num">${optIdx}</span>
                <span style="min-width:0;flex:1;text-align:left;">${esc(optLabel)}</span>
                ${isSyntheticAlways ? '<span class="always-pill">自动</span>' : ''}
              </button>
            `;
      }).join('')}
          </div>
          <div class="agy-deny-reason-wrap ${isDenySelected ? 'show' : ''}" data-approval-code="${esc(s.approvalObj.code)}">
            <textarea
              class="agy-deny-reason-input"
              rows="2"
              placeholder="${langPref === 'en' ? 'Tell the agent what to do instead (optional)...' : '告诉 AI 改成怎么做（可选，留空则仅拒绝）...'}"
              ${s.approvalObj.settling ? 'disabled' : `oninput="onAgyApprovalReasonInput('${escJsStr(s.approvalObj.code)}', this.value)"`}
            >${esc(agyDenyReason)}</textarea>
          </div>
          <div class="agy-approval-footer">
            <button type="button" class="agy-btn-skip" ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="sendApprovalDecision('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', false, ${denyIdx}, '${escJsStr(s.id)}')"`}>Skip</button>
            <button type="button" class="agy-btn-submit" ${s.approvalObj.settling ? 'disabled style="opacity:0.6;cursor:not-allowed;"' : `onclick="submitAgyApproval('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', '${escJsStr(s.id)}')"`}>${agySubmitLabelHtml}</button>
          </div>
        </div>
      `;
    })() : `
        <div class="inline-approval-card">
          <div class="inline-approval-title">⏳ 等待你确认工具调用：${esc(s.approvalObj.toolName)}</div>
          <div class="inline-approval-cmd">${esc(s.approvalObj.reason || '请求执行权限')}</div>
          ${approvalStatusNoticeHtml}
          <div class="inline-approval-btns">
            <button style="background:#10b981;color:#fff;${s.approvalObj.settling ? 'opacity:0.6;cursor:not-allowed;' : ''}" ${s.approvalObj.settling ? 'disabled' : `onclick="sendApprovalDecision('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', true, 1, '${escJsStr(s.id)}')"`}>${s.approvalObj.settling ? '⏳ 正在同步...' : '✅ 允许执行'}</button>
            <button style="background:#fee2e2;color:#dc2626;${s.approvalObj.settling ? 'opacity:0.6;cursor:not-allowed;' : ''}" ${s.approvalObj.settling ? 'disabled' : `onclick="sendApprovalDecision('${escJsStr(s.hostId)}', '${escJsStr(s.approvalObj.code)}', false, 4, '${escJsStr(s.id)}')"`}>✕ 拒绝</button>
          </div>
        </div>
      `) : (syncingApproval ? `
        <div class="inline-approval-card" data-syncing-approval="1" style="text-align:center;padding:12px 14px;opacity:0.88;">
          <div class="inline-approval-title" style="margin:0;">${langPref === 'en' ? '⏳ Syncing latest approval...' : '⏳ 正在同步最新审批…'}</div>
        </div>
      ` : (syncingCompleted && s.status !== 'running' ? `
        <div class="inline-approval-card" data-syncing-completed="1" style="text-align:center;padding:10px 14px;opacity:0.9;">
          <div class="inline-approval-title" style="margin:0;">${langPref === 'en' ? '🔄 Syncing latest reply...' : '🔄 正在同步最新结论…'}</div>
        </div>
      ` : ''));

    const isHydratingColdNow = Boolean(
      hydratingWireSessionIds.has(s.id) &&
      (s._wireTruncated || isLikelyTruncatedReplyText(s.transcript))
    );
    const loadEarlierHtml = isHydratingColdNow
      ? `<div style="text-align:center;font-size:12px;color:var(--muted);margin:4px 0 10px;">⏳ 正在同步完整对话内容…</div>`
      : s.omittedTranscriptCount > 0
        ? `
          <div style="display:flex;justify-content:center;margin:4px 0 10px;">
            <button
              type="button"
              class="followup-pill"
              style="font-size:12px;padding:6px 14px;"
              onclick="loadEarlierTranscript('${escJsStr(s.hostId)}', '${escJsStr(s.id)}', this)"
            >⬆️ 为保证秒开已省略前 ${s.omittedTranscriptCount} 条早先记录 · 点击加载完整历史</button>
          </div>
        `
        : expandedTranscriptBySession.has(s.id)
          ? `<div style="text-align:center;font-size:11.5px;color:var(--muted);margin:4px 0 10px;">✅ 已加载全部历史对话（共 ${s.transcript.length} 条）</div>`
          : '';

    const firstMsg = msgs[0];
    const nextFirstMsgSig = firstMsg ? `${firstMsg.role}:${String(firstMsg.text || '').slice(0, 36)}` : '';
    const prevFirstMsgSig = lastFirstMsgSigBySession.get(s.id) || '';
    lastFirstMsgSigBySession.set(s.id, nextFirstMsgSig);
    const lastDisplayedMsg = msgs[msgs.length - 1];
    const stalledNoticeHtml = s.isStalledMidTurn && !s.approvalObj && !lastDisplayedMsg?.isErrorNotice
      ? (lastDisplayedMsg?.role === 'user'
        ? `<div class="chat-stalled-notice">⚠️ 本轮发出后未收到 AI 回复（可能是模型接口报错、API Key 失效、额度不足或电脑端断网）。可切换模型后重试，或点击下方「▶ 继续执行下一步」。</div>`
        : `<div class="chat-stalled-notice">⚠️ 本轮执行停在工具步骤后未输出最终回复（可能是电脑端网络断流或任务中断）。可点击下方「▶ 继续执行下一步」让 AI 接着完成。</div>`)
      : '';

    const followups = ['▶ 继续执行下一步', '🔍 查看 git status 与改动', '🧪 运行测试验证'];
    const buildFollowupsHtml = hasReply => `
        <div class="quick-followups">
          ${hasReply ? `<button class="followup-pill" onclick="copyLatestAssistantReply(this)">📋 复制最新回复全文</button>` : ''}
          ${followups.map(f => `<button class="followup-pill" onclick="sendQuickFollowup('${escJsStr(f)}')">${esc(f)}</button>`).join('')}
        </div>
      `;

    // Describe each bubble with a deterministic signature and lazy HTML builders so unchanged bubbles
    // skip Markdown parsing, user media parsing, DOM replacement, and media/embed re-hydration completely.
    const describeBubble = (m, msgIdx) => {
      const anchorKey = msgAnchorKeys[msgIdx] || '';
      const anchorAttr = ` data-msg-anchor="${esc(anchorKey)}"`;
      if (m.role === 'user') {
        const rawOptItems = m.optId && optimisticPreviewImagesByOptId?.has?.(m.optId)
          ? optimisticPreviewImagesByOptId.get(m.optId)
          : null;
        const optSig = Array.isArray(rawOptItems)
          ? rawOptItems.map(it => `${it?.kind || ''}:${it?.name || ''}:${it?.size || 0}:${(it?.dataUrl || '').length}`).join(',')
          : '';
        const mediaSig = [
          ...(Array.isArray(m.media) ? m.media.map(x => (typeof x === 'string' ? x : `${x?.uri || x?.path || ''}:${x?.name || ''}`)) : []),
          ...(Array.isArray(m.images) ? m.images.map(x => (typeof x === 'string' ? x : `${x?.uri || x?.path || ''}:${x?.name || ''}`)) : []),
        ].join(',');
        const canRevertThisMsg = Boolean(
          isAntigravityRevertEligibleSession &&
          typeof m.stepIndex === 'number' &&
          Number.isFinite(m.stepIndex) &&
          m.stepIndex >= 0 &&
          !m.queuedCmdId &&
          !m.expiredCmdId &&
          !m.optimistic
        );
        const sig = `u\x00${s.id}\x00${langPref}\x00${msgIdx}\x00${anchorKey}\x00${String(m.text || '')}\x00${m.queuedCmdId || ''}\x00${m.expiredCmdId || ''}\x00${m.optId || ''}\x00${optSig}\x00${mediaSig}\x00${canRevertThisMsg ? `1:${m.stepIndex}:${s.hostId || found?.host?.hostId || ''}:${s.cwd || ''}` : '0'}`;
        const desc = {
          kind: 'user',
          sig,
          anchorKey,
          assistantText: '',
          userRevertInfo: null,
          renderOuterHtml() {
            const queuedBadge = m.queuedCmdId
              ? `<div class="queued-cmd-pill"><span>⏳ 排队中（电脑上线后执行）</span><button class="cancel-queued-btn" onclick="event.stopPropagation(); cancelQueuedCommand('${escJsStr(m.queuedCmdId)}')">✕ 取消</button></div>`
              : m.expiredCmdId
                ? `<div class="queued-cmd-pill" style="background:rgba(239,68,68,0.18);color:#fecaca;"><span>⚠️ 电脑超过 10 分钟未上线，该指令已超时未执行</span></div>`
                : '';
            const parsedUser = parseUserMessageAndMedia(m, optimisticPreviewImagesByOptId);
            const textHtml = parsedUser.text ? `<div class="user-bubble-text">${esc(parsedUser.text)}</div>` : '';
            let mediaGridHtml = '';
            if (parsedUser.optImgs && parsedUser.optImgs.length > 0) {
              mediaGridHtml += `<div class="user-msg-media-grid">${parsedUser.optImgs.map((it, idx) => `
              <div class="user-msg-img-card" onclick="openOptimisticImagePreview('${escJsStr(m.optId)}', ${typeof it.origIdx === 'number' ? it.origIdx : idx})">
                <img class="user-msg-thumb saveable-preview-img" src="${it.dataUrl}" alt="${esc(it.name)}" />
                <span class="user-msg-img-badge">🔍 ${esc(it.name)}</span>
              </div>
            `).join('')}</div>`;
            } else if (parsedUser.mediaItems.length > 0) {
              mediaGridHtml += `<div class="user-msg-media-grid">${parsedUser.mediaItems.map(it => {
                const encPrimary = encodeURIComponent(it.primaryPath).replace(/'/g, '%27');
                const encBackup = encodeURIComponent(it.backupPath || '').replace(/'/g, '%27');
                return `<div class="user-msg-img-card md-user-img-pending" data-local-img-path="${esc(it.primaryPath)}" data-backup-img-path="${esc(it.backupPath || '')}" data-img-label="${esc(it.label)}" onclick="openUserBubbleImage(this, '${encPrimary}', '${encBackup}')"><span class="user-msg-img-placeholder">🖼️ ${esc(it.label)}</span></div>`;
              }).join('')}</div>`;
            }
            if (parsedUser.optFiles && parsedUser.optFiles.length > 0) {
              mediaGridHtml += `<div class="user-msg-file-list">${parsedUser.optFiles.map(it => {
                const icon = getAttachmentFileIcon(it.name, it.mime);
                const sizeStr = it.size ? formatBytes(it.size) : '';
                return `<div class="user-msg-file-chip is-optimistic" title="${esc(it.name)}"><span class="user-msg-file-chip-icon">${icon}</span><span class="user-msg-file-chip-name">${esc(it.name)}</span>${sizeStr ? `<span class="user-msg-file-chip-meta">${esc(sizeStr)}</span>` : ''}</div>`;
              }).join('')}</div>`;
            } else if (parsedUser.fileItems && parsedUser.fileItems.length > 0) {
              mediaGridHtml += `<div class="user-msg-file-list">${parsedUser.fileItems.map(it => {
                const encPrimary = encodeURIComponent(it.primaryPath).replace(/'/g, '%27');
                const icon = getAttachmentFileIcon(it.label);
                return `<button type="button" class="user-msg-file-chip" onclick="event.stopPropagation(); openChatFileLink('${encPrimary}')" title="${esc(it.label)}"><span class="user-msg-file-chip-icon">${icon}</span><span class="user-msg-file-chip-name">${esc(it.label)}</span><span class="user-msg-file-chip-open">›</span></button>`;
              }).join('')}</div>`;
            }
            if (!mediaGridHtml && parsedUser.pendingRemoteImgCount > 0) {
              mediaGridHtml = `<div class="queued-cmd-pill"><span>🖼️ 已附带 ${parsedUser.pendingRemoteImgCount} 张截图</span></div>`;
            } else if (!mediaGridHtml && parsedUser.pendingRemoteFileCount > 0) {
              mediaGridHtml = `<div class="queued-cmd-pill"><span>📎 已附带 ${parsedUser.pendingRemoteFileCount} 个附件</span></div>`;
            }
            if (canRevertThisMsg) {
              desc.userRevertInfo = {
                stepIndex: m.stepIndex,
                text: parsedUser.text || '',
                sessionId: s.id,
                hostId: s.hostId || found?.host?.hostId || '',
                cwd: s.cwd || '',
              };
              return `
              <div class="user-bubble-group">
                <div class="bubble user"${anchorAttr}>${textHtml}${mediaGridHtml}${queuedBadge}</div>
                <div class="user-bubble-actions">
                  <button type="button" class="user-revert-trigger" onclick="event.stopPropagation(); openAntigravityRevertSheet(${msgIdx})">↩ 撤回到此处</button>
                </div>
              </div>
            `;
            }
            desc.userRevertInfo = null;
            return `<div class="bubble user"${anchorAttr}>${textHtml}${mediaGridHtml}${queuedBadge}</div>`;
          },
        };
        return desc;
      }

      if (m.isToolStepOnly) {
        const toolOut = (m.tools || []).map(t => t.commandLine || t.summary || '').filter(Boolean).join('\n');
        const sig = `t\x00${s.id}\x00${langPref}\x00${msgIdx}\x00${anchorKey}\x00${String(m.text || '')}\x00${String(m.thinking || '')}\x00${Number(m.thinkingStepCount || 0)}\x00${m.waitingForInput ? 1 : 0}\x00${toolOut}`;
        return {
          kind: 'tool-step',
          sig,
          anchorKey,
          assistantText: '',
          userRevertInfo: null,
          renderOuterHtml() {
            const thinkId = `think-${msgIdx}`;
            const stepCountLabel = m.thinkingStepCount > 1 ? ` · 共 ${m.thinkingStepCount} 步` : '';
            const thought = m.thinking
              ? `<details class="thought-box thinking-details" data-detail-id="${thinkId}" ${openDetailIds.has(thinkId) ? 'open' : ''}><summary>💭 思考过程${stepCountLabel} (点击展开)</summary><div style="margin-top:6px;white-space:pre-wrap;">${esc(m.thinking)}</div></details>`
              : '';
            const waitText = m.waitingForInput
              ? `<div style="margin-top:6px;font-size:12.5px;color:var(--muted);">Waiting for user input.</div>`
              : '';
            const stepToolId = `tool-step-${msgIdx}`;
            return `
              <div class="bubble assistant"${anchorAttr} style="padding:2px 0;">
                ${thought}
                <details class="tool-chip-details" data-detail-id="${stepToolId}" ${openDetailIds.has(stepToolId) ? 'open' : ''} style="border:none;background:transparent;">
                  <summary style="padding:2px 0;font-size:13px;color:var(--text-secondary);">
                    <span>${esc(m.text)}</span>
                    <span style="color:var(--muted);font-size:11px;">›</span>
                  </summary>
                  ${toolOut ? `<div class="tool-chip-output" style="margin-top:6px;border-radius:6px;">${esc(toolOut)}</div>` : ''}
                </details>
                ${waitText}
              </div>
            `;
          },
        };
      }

      const rawTools = Array.isArray(m.toolCalls) && m.toolCalls.length > 0 ? m.toolCalls : (m.tools || []);
      const toolsSig = rawTools.length > 0
        ? `${msgIdx < msgs.length - 6 ? 1 : 0}\x1f${rawTools.map(t => (typeof t === 'string' ? t : `${t.name || ''}\x1f${t.summary || t.argsSummary || ''}\x1f${t.commandLine || t.output || ''}`)).join('\x1e')}`
        : '';
      const msgArtifacts = Array.isArray(m.artifacts) ? m.artifacts.filter(a => a && a.path) : [];
      const artifactsSig = msgArtifacts.length > 0
        ? msgArtifacts.map(a => `${a.path || ''}\x1f${a.name || ''}\x1f${a.kind || ''}\x1f${a.title || ''}\x1f${a.summary || ''}`).join('\x1e')
        : '';
      const isColdTruncatedTail = Boolean(
        msgIdx === msgs.length - 1 &&
        latestReplyNeedsHydration &&
        (
          hydratingWireSessionIds.has(s.id) ||
          (!hydratedEntryForTail && !hostHydratedSessionRevBySession.has(s.id))
        )
      );
      const rawReplyText = m.text ? String(m.text).trim() : '';
      const cleanReplyText = isColdTruncatedTail && rawReplyText.length >= 250
        ? rawReplyText
          .replace(/\[[^\]]*\]\([^)]*$/, '')
          .replace(/\[[^\]]*$/, '')
          .trimEnd() + '…'
        : rawReplyText;
      const copyFooterHtml = cleanReplyText
        ? renderAssistantFooterHtml(s.id, msgIdx, cleanReplyText, {
          isTruncatedPreview: isColdTruncatedTail && rawReplyText.length >= 250,
        })
        : '';
      const sig = `a\x00${s.id}\x00${langPref}\x00${msgIdx}\x00${anchorKey}\x00${cleanReplyText}\x00${String(m.thinking || '')}\x00${Number(m.thinkingStepCount || 0)}\x00${isColdTruncatedTail ? 1 : 0}\x00${toolsSig}\x00${artifactsSig}\x00${copyFooterHtml}`;
      return {
        kind: 'assistant',
        sig,
        anchorKey,
        assistantText: cleanReplyText,
        userRevertInfo: null,
        renderAssistantInnerHtml() {
          return buildAssistantBubbleInnerHtml(m, msgIdx, lastRenderedAssistantTexts);
        },
        renderOuterHtml() {
          const innerHtml = buildAssistantBubbleInnerHtml(m, msgIdx, lastRenderedAssistantTexts);
          return `<div class="bubble assistant"${anchorAttr}>${innerHtml}</div>`;
        },
      };
    };

    const canUseIncrementalSlots = Boolean(
      documentRef &&
      typeof documentRef.createElement === 'function' &&
      typeof box.querySelector === 'function' &&
      typeof box.appendChild === 'function' &&
      typeof box.removeChild === 'function'
    );

    let anyDomMutated = false;
    if (canUseIncrementalSlots) {
      const { topSlot, bubblesSlot, bottomSlot } = ensureChatSlots(box);
      if (sessionSwitched || pendingDomReset) {
        teardownMediaElementsIn(bubblesSlot);
        teardownMediaElementsIn(bottomSlot);
        topSlot.innerHTML = '';
        bubblesSlot.innerHTML = '';
        bottomSlot.innerHTML = '';
        lastRenderedBubbles = [];
        lastRenderedTopHtml = '';
        lastRenderedBottomHtml = '';
        pendingDomReset = false;
        anyDomMutated = true;
      }

      const nextTopKey = `${langPref}\x00${loadEarlierHtml}`;
      if (nextTopKey !== lastRenderedTopHtml) {
        topSlot.innerHTML = loadEarlierHtml;
        if (loadEarlierHtml && langPref === 'en') applyLangToDom(topSlot, langPref);
        lastRenderedTopHtml = nextTopKey;
        anyDomMutated = true;
      }

      const nextRenderedBubbles = new Array(msgs.length);
      const nextAssistantTexts = {};
      const nextUserMessages = {};
      const mutatedNodes = [];

      for (let msgIdx = 0; msgIdx < msgs.length; msgIdx += 1) {
        const desc = describeBubble(msgs[msgIdx], msgIdx);
        const prevDesc = lastRenderedBubbles[msgIdx];
        const existingEl = bubblesSlot.children?.[msgIdx] || null;
        if (existingEl && prevDesc && prevDesc.sig === desc.sig) {
          nextRenderedBubbles[msgIdx] = prevDesc;
          if (prevDesc.assistantText) nextAssistantTexts[msgIdx] = prevDesc.assistantText;
          if (prevDesc.userRevertInfo) nextUserMessages[msgIdx] = prevDesc.userRevertInfo;
          continue;
        }
        if (
          existingEl &&
          prevDesc &&
          prevDesc.kind === 'assistant' &&
          desc.kind === 'assistant' &&
          existingEl.classList?.contains?.('assistant')
        ) {
          teardownMediaElementsIn(existingEl);
          existingEl.setAttribute?.('data-msg-anchor', desc.anchorKey);
          existingEl.innerHTML = desc.renderAssistantInnerHtml();
          nextRenderedBubbles[msgIdx] = desc;
          if (desc.assistantText) nextAssistantTexts[msgIdx] = desc.assistantText;
          mutatedNodes.push(existingEl);
          anyDomMutated = true;
        } else {
          const nextEl = createElementFromHtml(desc.renderOuterHtml());
          if (existingEl && typeof bubblesSlot.replaceChild === 'function') {
            teardownMediaElementsIn(existingEl);
            bubblesSlot.replaceChild(nextEl, existingEl);
          } else if (existingEl) {
            teardownMediaElementsIn(existingEl);
            bubblesSlot.removeChild(existingEl);
            bubblesSlot.appendChild(nextEl);
          } else {
            bubblesSlot.appendChild(nextEl);
          }
          nextRenderedBubbles[msgIdx] = desc;
          if (desc.assistantText) nextAssistantTexts[msgIdx] = desc.assistantText;
          if (desc.userRevertInfo) nextUserMessages[msgIdx] = desc.userRevertInfo;
          mutatedNodes.push(nextEl);
          anyDomMutated = true;
        }
      }
      while (bubblesSlot.children && bubblesSlot.children.length > msgs.length) {
        const extraEl = bubblesSlot.children[bubblesSlot.children.length - 1];
        teardownMediaElementsIn(extraEl);
        bubblesSlot.removeChild(extraEl);
        anyDomMutated = true;
      }

      lastRenderedBubbles = nextRenderedBubbles;
      lastRenderedAssistantTexts = nextAssistantTexts;
      lastRenderedUserMessages = nextUserMessages;

      const hasAnyAssistantReply = Object.keys(lastRenderedAssistantTexts).length > 0;
      const followupsHtml = buildFollowupsHtml(hasAnyAssistantReply);
      const nextBottomHtml = stalledNoticeHtml + sessionArtifactsHtml + filesChangedHtml + approvalCardHtml + followupsHtml;
      const nextBottomKey = `${langPref}\x00${nextBottomHtml}`;
      if (nextBottomKey !== lastRenderedBottomHtml) {
        teardownMediaElementsIn(bottomSlot);
        bottomSlot.innerHTML = nextBottomHtml;
        if (langPref === 'en') applyLangToDom(bottomSlot, langPref);
        if (approvalCardHtml && isQuestionApproval) {
          void hydrateInlineChatImages(s, bottomSlot);
          void hydrateMermaidDiagramsIn(bottomSlot);
        }
        lastRenderedBottomHtml = nextBottomKey;
        anyDomMutated = true;
      }

      for (const node of mutatedNodes) {
        void hydrateInlineChatImages(s, node);
        void hydrateMermaidDiagramsIn(node);
        hydrateAntigravityPluginCards(found.host, node);
        if (langPref === 'en') applyLangToDom(node, langPref);
      }
      if (nextPluginsSig !== lastHydratedPluginsSig) {
        if (mutatedNodes.length < msgs.length) {
          hydrateAntigravityPluginCards(found.host, bubblesSlot);
        }
        lastHydratedPluginsSig = nextPluginsSig;
      }
      if (anyDomMutated) {
        invalidateReplyBoundsCache();
      }
      if (sessionSwitched && langPref === 'en') {
        applyLangToDom(documentRef?.getElementById('chatFullscreen') || documentRef?.body, langPref);
      }
    } else {
      lastRenderedAssistantTexts = {};
      lastRenderedUserMessages = {};
      const bubblesHtml = msgs.map((m, msgIdx) => {
        const desc = describeBubble(m, msgIdx);
        const html = desc.renderOuterHtml();
        if (desc.assistantText) lastRenderedAssistantTexts[msgIdx] = desc.assistantText;
        if (desc.userRevertInfo) lastRenderedUserMessages[msgIdx] = desc.userRevertInfo;
        return html;
      }).join('');
      const hasAnyAssistantReply = Object.keys(lastRenderedAssistantTexts).length > 0;
      const followupsHtml = buildFollowupsHtml(hasAnyAssistantReply);
      teardownMediaElementsIn(box);
      box.innerHTML = loadEarlierHtml + bubblesHtml + stalledNoticeHtml + sessionArtifactsHtml + filesChangedHtml + approvalCardHtml + followupsHtml;
      void hydrateInlineChatImages(s, box);
      void hydrateMermaidDiagramsIn(box);
      hydrateAntigravityPluginCards(found.host, box);
      lastHydratedPluginsSig = nextPluginsSig;
      anyDomMutated = true;
      invalidateReplyBoundsCache();
      if (langPref === 'en') {
        applyLangToDom(documentRef?.getElementById('chatFullscreen') || documentRef?.body, langPref);
      }
    }

    if (pendingRestoreScrollBySession.has(s.id)) {
      restoreChatScrollImmediate(box, pendingRestoreScrollBySession.get(s.id));
    } else if (isAnchorLatestReplyPending(s.id)) {
      anchorChatToLatestReplyImmediate(box);
    } else if (sessionSwitched || getChatPinnedToBottom()) {
      if (anyDomMutated || sessionSwitched) {
        pinChatToBottomImmediate(box);
      }
    } else if (anyDomMutated) {
      setProgrammaticChatScrollUntil(now() + 150);
      const restoredByDomAnchor = restoreViewportMessageAnchor(box, savedViewportAnchor);
      if (!restoredByDomAnchor) {
        if (prevFirstMsgSig && nextFirstMsgSig !== prevFirstMsgSig && box.scrollHeight > prevScrollHeight) {
          box.scrollTop = Math.max(0, prevScrollTop + (box.scrollHeight - prevScrollHeight));
        } else {
          box.scrollTop = prevScrollTop;
        }
      }
      setLastChatScrollTop(box.scrollTop);
      setScrollBottomVisible(box.scrollHeight - box.scrollTop - box.clientHeight >= 96);
    }
    lastRenderedChatSessionId = s.id;
  }

  return {
    invalidateChatKey: opts => {
      lastRenderedChatKey = '';
      lastHydratedPluginsSig = '';
      if (opts && opts.resetDom) {
        pendingDomReset = true;
        lastRenderedBubbles = [];
        lastRenderedTopHtml = '';
        lastRenderedBottomHtml = '';
      }
    },
    invalidateComposerKey: () => { lastRenderedComposerKey = ''; },
    getLastRenderedAssistantTexts: () => lastRenderedAssistantTexts,
    getLastRenderedUserMessages: () => lastRenderedUserMessages,
    copyAssistantReply,
    copyLatestAssistantReply,
    hydrateColdSessionTranscript,
    loadEarlierTranscript,
    renderActiveChatStage,
  };
}
