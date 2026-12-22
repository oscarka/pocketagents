import { composerUsesCoarsePointer } from '../utils/gestures.ts';
import { matchesOptimisticUserText } from '../state/session-store.js';
import { clearAutoReadingBookmark } from '../utils/readingBookmarks.js';

export function createChatActionsController(deps = {}) {
  const {
    getActiveSessionId = () => '',
    getComposerSessionId = () => '',
    getSelectedSessionModels = () => ({}),
    findSessionGlobal = () => null,
    sendPromptToSession = null,
    getAttachmentList = () => [],
    clearChatAttachmentList = () => {},
    clearComposerDraft = () => {},
    clearComposerDraftTimer = () => {},
    writeComposerDraftValue = () => {},
    persistChatAttachmentsDraft = () => {},
    renderAttachmentStrip = () => {},
    autoGrowComposer = () => {},
    setLastSentComposerGuard = () => {},
    hasCommandOrPromptDelivered = () => false,
    saveInflightOutboxEntry = () => {},
    removeInflightOutboxEntry = () => {},
    dispatchHostCommand = async () => ({ ok: false }),
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    fetchState = async () => ({ ok: true }),
    scheduleFallbackStateSync = () => {},
    ensureOptimisticMsgsMap = () => ({}),
    persistOptimisticMsgsMap = () => {},
    markSessionCompletedNow = () => {},
    getReadingBookmarks = () => ({}),
    persistReadingBookmarks = () => {},
    deletePendingRestoreScroll = () => {},
    setChatPinnedToBottom = () => {},
    invalidateChatKey = () => {},
    renderActiveChatStage = () => {},
    renderAll = () => {},
    markApprovalReturnSettledAndRender = () => {},
    isDictationActiveFor = () => false,
    flushVoiceInputBeforeSend = async () => {},
    stopVoiceInput = () => {},
    consumeReturnToVoiceAfterSend = () => false,
    setWechatVoiceMode = () => {},
    showToast = () => {},
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = deps;

  let selectedAgyOptionIndex = 1;
  const optimisticPreviewImagesByOptId = new Map();

  function getAgyApprovalDraft(code) {
    const storeTarget = windowRef || globalThis;
    storeTarget.__dshAgyApprovalDrafts = storeTarget.__dshAgyApprovalDrafts || {};
    const key = String(code || 'default');
    if (!storeTarget.__dshAgyApprovalDrafts[key]) {
      storeTarget.__dshAgyApprovalDrafts[key] = {
        selectedIdx: 1,
        denyReason: '',
      };
    }
    return storeTarget.__dshAgyApprovalDrafts[key];
  }

  function syncAgyApprovalCardDom(code, opts = {}) {
    const { focusDenyInput = false } = opts;
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = code
      ? documentRef?.querySelector?.(`.agy-approval-card[data-approval-code="${cssEscape(String(code))}"]`)
      : documentRef?.querySelector?.('.agy-approval-card');
    if (!card) return;
    const draft = getAgyApprovalDraft(code || card.getAttribute?.('data-approval-code') || '');
    const activeIdx = Number(draft.selectedIdx) || selectedAgyOptionIndex || 1;
    let isDenySelected = false;
    card.querySelectorAll?.('.agy-approval-opt')?.forEach(el => {
      const match = Number(el.dataset?.optIdx) === activeIdx;
      el.classList?.toggle?.('selected', match);
      if (match && el.dataset?.isDeny === '1') {
        isDenySelected = true;
      }
    });
    const reasonWrap = card.querySelector?.('.agy-deny-reason-wrap');
    if (reasonWrap) {
      reasonWrap.classList?.toggle?.('show', isDenySelected);
    }
    const submitBtn = card.querySelector?.('.agy-btn-submit');
    if (submitBtn && !submitBtn.disabled) {
      const hasReason = Boolean(String(draft.denyReason || '').trim());
      const isEn = documentRef?.documentElement?.getAttribute?.('lang') === 'en';
      if (isDenySelected) {
        submitBtn.innerHTML = hasReason
          ? (isEn ? 'Deny &amp; Send <span>↵</span>' : '拒绝并发送 <span>↵</span>')
          : (isEn ? 'Deny <span>↵</span>' : '拒绝执行 <span>↵</span>');
      } else {
        submitBtn.innerHTML = 'Submit <span>↵</span>';
      }
    }
    if (focusDenyInput && isDenySelected && reasonWrap) {
      const ta = reasonWrap.querySelector?.('.agy-deny-reason-input');
      if (ta && typeof ta.focus === 'function') {
        setTimeout(() => {
          try { ta.focus(); } catch { }
        }, 30);
      }
    }
  }

  function selectAgyApprovalOption(idx, code = '', opts = {}) {
    const numIdx = Number(idx) || 1;
    selectedAgyOptionIndex = numIdx;
    const resolvedCode = String(code || '').trim() ||
      String(documentRef?.querySelector?.('.agy-approval-card')?.getAttribute?.('data-approval-code') || '').trim();
    if (resolvedCode) {
      const draft = getAgyApprovalDraft(resolvedCode);
      draft.selectedIdx = numIdx;
    }
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = resolvedCode
      ? documentRef?.querySelector?.(`.agy-approval-card[data-approval-code="${cssEscape(resolvedCode)}"]`)
      : documentRef?.querySelector?.('.agy-approval-card');
    if (card) {
      syncAgyApprovalCardDom(resolvedCode, { focusDenyInput: opts?.focusDenyInput !== false });
    } else {
      documentRef?.querySelectorAll?.('.agy-approval-opt')?.forEach(el => {
        el.classList?.toggle?.('selected', Number(el.dataset?.optIdx) === numIdx);
      });
    }
  }

  function onAgyApprovalReasonInput(code, val) {
    const resolvedCode = String(code || '').trim();
    const draft = getAgyApprovalDraft(resolvedCode);
    draft.denyReason = String(val ?? '');
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = resolvedCode
      ? documentRef?.querySelector?.(`.agy-approval-card[data-approval-code="${cssEscape(resolvedCode)}"]`)
      : documentRef?.querySelector?.('.agy-approval-card');
    if (card && draft.denyReason.trim()) {
      const denyBtn = card.querySelector?.('.agy-approval-opt[data-is-deny="1"]');
      const denyIdx = Number(denyBtn?.dataset?.optIdx) || 4;
      draft.selectedIdx = denyIdx;
      selectedAgyOptionIndex = denyIdx;
    }
    syncAgyApprovalCardDom(resolvedCode, { focusDenyInput: false });
  }

  async function submitAgyApproval(hostId, code, explicitAgentId = '') {
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = code
      ? documentRef?.querySelector?.(`.agy-approval-card[data-approval-code="${cssEscape(String(code))}"]`)
      : null;
    const scope = card || documentRef;
    const draft = getAgyApprovalDraft(code);
    const domSelEl = scope?.querySelector?.('.agy-approval-opt.selected');
    const idx = Number(domSelEl?.dataset?.optIdx) || Number(draft.selectedIdx) || selectedAgyOptionIndex || 1;
    const selEl = domSelEl || scope?.querySelector?.(`.agy-approval-opt[data-opt-idx="${idx}"]`);
    const isDeny = selEl ? selEl.dataset?.isDeny === '1' : idx === 4;
    let denyReason = '';
    if (isDeny) {
      const ta = scope?.querySelector?.('.agy-deny-reason-input');
      const liveVal = ta && typeof ta.value === 'string' ? ta.value : String(draft.denyReason || '');
      draft.denyReason = liveVal;
      denyReason = liveVal.trim();
    }
    const ok = await sendApprovalDecision(hostId, code, !isDeny, idx, explicitAgentId);
    if (ok && isDeny && denyReason && typeof sendPromptToSession === 'function') {
      const targetSid = String(explicitAgentId || getActiveSessionId() || '').trim();
      const found = targetSid ? findSessionGlobal(targetSid) : null;
      if (found?.session) {
        draft.denyReason = '';
        await sendPromptToSession(found.session, denyReason);
      }
    }
  }

  async function sendPromptToActiveSession() {
    const initialTargetSessionId = getActiveSessionId();
    if (isDictationActiveFor('globalPromptInput')) {
      await flushVoiceInputBeforeSend('globalPromptInput');
    } else {
      stopVoiceInput();
    }
    clearComposerDraftTimer();
    const input = documentRef?.getElementById('globalPromptInput');
    const targetSessionId = initialTargetSessionId || getActiveSessionId();
    if (!targetSessionId) return;
    if (
      input &&
      composerUsesCoarsePointer() &&
      documentRef &&
      documentRef.activeElement === input &&
      typeof input.blur === 'function'
    ) {
      try {
        input.blur();
      } catch { }
    }
    const rawText = input ? input.value.trim() : '';
    const activeAttachments = getAttachmentList('chat', targetSessionId);
    const pendingAttachments = activeAttachments.slice();
    if (!rawText && pendingAttachments.length === 0) return;
    const found = findSessionGlobal(targetSessionId);
    if (!found) return;
    const { session: s, host } = found;
    const canSteer = s.capabilities?.canSteer !== false && s.harness !== 'claude';
    if (s.status === 'running' && !canSteer) {
      showToast('⏳ 当前会话正在运行且不支持中途插话，请等待完成或先点击停止');
      return;
    }
    const isImgAtt = a => {
      if (!a) return false;
      if (a.kind === 'image') return true;
      if (a.kind === 'file') return false;
      const m = String(a.mimeType || a.type || '').toLowerCase();
      return m.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|avif)$/i.test(String(a.name || ''));
    };
    const allImages = pendingAttachments.length > 0 && pendingAttachments.every(isImgAtt);
    const allFiles = pendingAttachments.length > 0 && pendingAttachments.every(a => !isImgAtt(a));
    const defaultAttachmentPrompt = allImages
      ? '请查看我上传的截图并帮我分析处理。'
      : allFiles
        ? '请查看我上传的文件并帮我分析处理。'
        : '请查看我上传的附件并帮我分析处理。';
    const text = rawText || defaultAttachmentPrompt;
    const optimisticText = pendingAttachments.length > 0
      ? `${text}\n${allImages ? `[🖼️ 已附带 ${pendingAttachments.length} 张截图]` : `[📎 已附带 ${pendingAttachments.length} 个附件]`}`
      : text;
    const curComposerSessionId = getComposerSessionId();
    setLastSentComposerGuard({
      sessionId: s.id,
      text: rawText || text,
      at: now(),
    });
    if (input && (!curComposerSessionId || curComposerSessionId === s.id)) {
      input.value = '';
    }
    clearChatAttachmentList(s.id);
    clearComposerDraft(s.id);
    markSessionCompletedNow(s);
    if (clearAutoReadingBookmark(getReadingBookmarks(), s.id)) {
      persistReadingBookmarks();
    }
    deletePendingRestoreScroll(s.id);
    if (curComposerSessionId && curComposerSessionId !== s.id) {
      clearChatAttachmentList(curComposerSessionId);
      clearComposerDraft(curComposerSessionId);
    }
    renderAttachmentStrip('chat');
    autoGrowComposer();
    if (consumeReturnToVoiceAfterSend()) {
      setWechatVoiceMode(true, false, false);
    }

    const clientCmdId = `cmd-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const optMap = ensureOptimisticMsgsMap();
    const wireTr = Array.isArray(s._wireTranscript) ? s._wireTranscript : [];
    const probeOpt = { text: optimisticText, rawText: text };
    const baselineSameUserCount = wireTr.filter(
      m => m && m.role === 'user' && matchesOptimisticUserText(m.text, probeOpt)
    ).length;
    const baselineTotalCount = Number(s._wireTotalCount) || wireTr.length;
    const optEntry = {
      id: `opt_${now()}_${Math.random().toString(36).slice(2, 7)}`,
      cmdId: clientCmdId,
      text: optimisticText,
      rawText: text,
      time: now(),
      baselineSameUserCount,
      baselineTotalCount,
    };
    if (pendingAttachments.length > 0) {
      const localItems = pendingAttachments
        .map((a, idx) => {
          const isImg = isImgAtt(a);
          const mime = a.mimeType || (isImg ? 'image/jpeg' : 'application/octet-stream');
          const cleanB64 = String(a.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
          return {
            kind: isImg ? 'image' : 'file',
            name: a.name || (isImg ? `screenshot-${idx + 1}.jpg` : `file-${idx + 1}`),
            mime,
            size: Number(a.sizeBytes || 0),
            dataBase64: isImg ? cleanB64 : '',
            dataUrl: isImg
              ? (a.previewUrl || (a.dataBase64 ? (String(a.dataBase64).startsWith('data:') ? a.dataBase64 : `data:${mime};base64,${a.dataBase64}`) : ''))
              : '',
          };
        })
        .filter(x => (x.kind === 'image' ? Boolean(x.dataUrl) : Boolean(x.name)));
      if (localItems.length > 0) {
        optimisticPreviewImagesByOptId.set(optEntry.id, localItems);
        if (optimisticPreviewImagesByOptId.size > 24) {
          const oldestKey = optimisticPreviewImagesByOptId.keys().next().value;
          if (oldestKey) optimisticPreviewImagesByOptId.delete(oldestKey);
        }
      }
    }
    const optList = optMap[s.id] || [];
    optList.push(optEntry);
    optMap[s.id] = optList.slice(-8);
    persistOptimisticMsgsMap();
    setChatPinnedToBottom(true);
    invalidateChatKey();
    renderActiveChatStage();

    const cmdType = s.status === 'running' ? 'steer' : 'prompt';
    const isHostActivelyOnline = Boolean(host && host.online !== false && host.activelyConnected !== false);
    saveInflightOutboxEntry({
      cmdId: clientCmdId,
      hostId: s.hostId,
      sessionId: s.id,
      rawText,
      text,
      baselineSameUserCount,
      baselineTotalCount,
      savedAt: now(),
      attachments: pendingAttachments.map(a => ({
        name: a.name,
        mimeType: a.mimeType,
        dataBase64: a.dataBase64,
        sizeBytes: Number(a.sizeBytes || 0),
      })),
    });
    if (isHostActivelyOnline) {
      showToast(
        pendingAttachments.length > 0
          ? (allImages
            ? `⏳ 正在上传截图并发送 (${pendingAttachments.length} 张)…`
            : `⏳ 正在上传附件并发送 (${pendingAttachments.length} 个)…`)
          : cmdType === 'steer'
            ? '⚡ 已发送实时插话'
            : '📨 已发送指令'
      );
    }
    let dispatchRes = null;
    let transportException = false;
    const chosenChatModel = (getSelectedSessionModels() || {})[s.id] || '';
    try {
      dispatchRes = await dispatchHostCommand(s.hostId, {
        id: clientCmdId,
        type: cmdType,
        agentId: s.id,
        cwd: s.cwd || '',
        text,
        prompt: text,
        ...(chosenChatModel ? { model: chosenChatModel } : {}),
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
      transportException = true;
      dispatchRes = { ok: false, error: err?.message || '网络请求失败' };
    }

    if (!dispatchRes || dispatchRes.ok === false) {
      if (transportException) {
        await fetchState({ silent: true, forceFresh: true }).catch(() => null);
      }
      const latestFound = findSessionGlobal(s.id);
      if (
        latestFound &&
        hasCommandOrPromptDelivered(
          latestFound.session,
          latestFound.host,
          clientCmdId,
          text,
          baselineSameUserCount,
          baselineTotalCount
        )
      ) {
        removeInflightOutboxEntry(clientCmdId);
        clearComposerDraft(s.id);
        scheduleFallbackStateSync();
        return;
      }

      removeInflightOutboxEntry(clientCmdId);
      optMap[s.id] = (optMap[s.id] || []).filter(item => item.id !== optEntry.id);
      persistOptimisticMsgsMap();
      invalidateChatKey();
      renderActiveChatStage();
      showToast('❌ ' + (dispatchRes?.error || '发送指令失败'));
      if (rawText) {
        writeComposerDraftValue(s.id, rawText, {
          wireSameCount: baselineSameUserCount,
          wireTotalCount: baselineTotalCount,
          savedAt: now(),
          fromErrorRestore: true,
          cmdId: clientCmdId,
        });
        const compSid = getComposerSessionId();
        if (input && (compSid === s.id || getActiveSessionId() === s.id) && !input.value.trim()) {
          input.value = rawText;
          autoGrowComposer();
        }
      }
      const curSessionList = getAttachmentList('chat', s.id);
      if (pendingAttachments.length > 0 && curSessionList.length === 0) {
        curSessionList.push(...pendingAttachments);
        persistChatAttachmentsDraft(s.id);
        if (getActiveSessionId() === s.id) renderAttachmentStrip('chat');
      }
      return;
    }

    removeInflightOutboxEntry(clientCmdId);
    if (dispatchRes.queued) {
      showToast('⏳ 电脑当前休眠/离线，指令已排队（10分钟内上线自动执行，可随时取消）');
    } else if (pendingAttachments.length > 0) {
      showToast(
        allImages
          ? `🖼️ 已发送截图与指令 (${pendingAttachments.length} 张)`
          : `📎 已发送附件与指令 (${pendingAttachments.length} 个)`
      );
    }

    const cmdId = dispatchRes?.command?.id || clientCmdId;
    if (cmdId) {
      optEntry.cmdId = cmdId;
      persistOptimisticMsgsMap();
    }

    scheduleFallbackStateSync();

    if (cmdId) {
      (async () => {
        for (let i = 0; i < 32; i++) {
          await new Promise(r => setTimeout(r, i < 12 ? 350 : 1500));
          try {
            const res = await apiFetch(`/api/commands/${encodeURIComponent(cmdId)}`);
            const data = await res.json();
            if (data?.ready || data?.command?.status === 'completed') {
              if (data.result && data.result.ok === false) {
                optMap[s.id] = (optMap[s.id] || []).filter(item => item.id !== optEntry.id);
                persistOptimisticMsgsMap();
                invalidateChatKey();
                renderActiveChatStage();
                showToast('❌ ' + (data.result.error || data.result.message || '发送失败'));
                if (rawText) {
                  writeComposerDraftValue(s.id, rawText, {
                    wireSameCount: baselineSameUserCount,
                    wireTotalCount: baselineTotalCount,
                    savedAt: now(),
                    fromErrorRestore: false,
                    cmdId: '',
                  });
                  const compSid = getComposerSessionId();
                  if (input && (compSid === s.id || getActiveSessionId() === s.id) && !input.value.trim()) {
                    input.value = rawText;
                    autoGrowComposer();
                  }
                }
                const curSessionList = getAttachmentList('chat', s.id);
                if (pendingAttachments.length > 0 && curSessionList.length === 0) {
                  curSessionList.push(...pendingAttachments);
                  persistChatAttachmentsDraft(s.id);
                  if (getActiveSessionId() === s.id) renderAttachmentStrip('chat');
                }
              }
              scheduleFallbackStateSync();
              return;
            }
          } catch { }
        }
      })();
    }
  }

  function sendQuickFollowup(text) {
    const input = documentRef?.getElementById('globalPromptInput');
    if (input) input.value = text;
    void sendPromptToActiveSession();
  }

  async function stopActiveSession() {
    const found = findSessionGlobal(getActiveSessionId());
    if (!found) return;
    showToast('⏹ 正在停止任务...');
    await dispatchHostCommand(found.session.hostId, {
      type: 'stop',
      agentId: found.session.id,
    });
    scheduleFallbackStateSync();
  }

  async function sendApprovalDecision(hostId, code, allow, optionIndex = 1, explicitAgentId = '') {
    if (windowRef) {
      windowRef.__dshSettlingApprovals = windowRef.__dshSettlingApprovals || {};
      if (code) {
        windowRef.__dshSettlingApprovals[code] = {
          at: now(),
          decision: allow ? 'approve' : 'deny',
        };
      }
    }
    renderAll();
    const optLabel = optionIndex === 2
      ? '⏳ 正在同步：批准并在当前会话始终允许'
      : optionIndex === 3
        ? '⏳ 正在同步：批准并始终允许该命令'
        : allow
          ? '⏳ 正在同步批准指令到电脑端...'
          : '⏳ 正在同步拒绝指令到电脑端...';
    showToast(optLabel);
    try {
      // Never blindly fall back to getActiveSessionId() for cross-session approval cards:
      // only infer activeSessionId when its live approval code actually matches `code`.
      let resolvedAgentId = String(explicitAgentId || '').trim();
      if (!resolvedAgentId && code) {
        const activeSid = getActiveSessionId();
        const activeFound = activeSid ? findSessionGlobal(activeSid) : null;
        if (String(activeFound?.session?.approvalObj?.code || '').trim().toUpperCase() === String(code).trim().toUpperCase()) {
          resolvedAgentId = activeSid;
        }
      }
      const res = await dispatchHostCommand(hostId, {
        type: 'approval',
        code,
        agentId: resolvedAgentId || undefined,
        allow: Boolean(allow),
        optionIndex: Number(optionIndex) || (allow ? 1 : 4),
      });
      if (!res || res.ok === false) {
        if (res?.conflict && code && windowRef?.__dshSettlingApprovals) {
          windowRef.__dshSettlingApprovals[code] = {
            at: now(),
            decision: res.existingDecision || (allow ? 'approve' : 'deny'),
          };
          invalidateChatKey();
          renderAll();
          showToast('⚠️ ' + (res.error || '当前审批正在同步另一项决定'));
          return false;
        }
        if (code && windowRef?.__dshSettlingApprovals) {
          delete windowRef.__dshSettlingApprovals[code];
        }
        invalidateChatKey();
        renderAll();
        showToast('❌ 审批发送失败：' + (res?.error || '请重试'));
        return false;
      }
    } catch (err) {
      if (code && windowRef?.__dshSettlingApprovals) {
        delete windowRef.__dshSettlingApprovals[code];
      }
      invalidateChatKey();
      renderAll();
      showToast('❌ 审批发送异常：' + (err?.message || err));
      return false;
    }
    const settledTargetId = explicitAgentId || getActiveSessionId() || '';
    markApprovalReturnSettledAndRender(settledTargetId);
    scheduleFallbackStateSync();
    return true;
  }

  function getDshQuestionDraft(code, questions = []) {
    const storeTarget = windowRef || globalThis;
    storeTarget.__dshQuestionDrafts = storeTarget.__dshQuestionDrafts || {};
    const key = String(code || 'default');
    const qList = Array.isArray(questions) ? questions : [];
    if (!storeTarget.__dshQuestionDrafts[key]) {
      const init = {};
      qList.forEach((q, idx) => {
        const qId = String(q.id || `q_${idx + 1}`);
        const firstOpt = Array.isArray(q.options) && q.options[0]?.label ? [String(q.options[0].label)] : [];
        init[qId] = {
          selected: q.multiSelect ? [] : firstOpt,
          customText: '',
          useCustom: false,
          _autoDefault: !q.multiSelect && firstOpt.length > 0,
        };
      });
      storeTarget.__dshQuestionDrafts[key] = init;
    } else if (qList.length > 0) {
      // Upgrade untouched defaults or missing questions when full /api/state hydrates over a compact push hint
      const cur = storeTarget.__dshQuestionDrafts[key];
      qList.forEach((q, idx) => {
        const qId = String(q.id || `q_${idx + 1}`);
        const opts = Array.isArray(q.options) ? q.options : [];
        const firstLabel = opts[0]?.label ? String(opts[0].label) : '';
        const existing = cur[qId];
        if (!existing) {
          cur[qId] = {
            selected: q.multiSelect || !firstLabel ? [] : [firstLabel],
            customText: '',
            useCustom: false,
            _autoDefault: !q.multiSelect && Boolean(firstLabel),
          };
        } else if (
          !q.multiSelect &&
          existing._autoDefault &&
          !existing.useCustom &&
          !existing.customText &&
          firstLabel &&
          existing.selected?.length === 1 &&
          existing.selected[0] !== firstLabel &&
          firstLabel.startsWith(existing.selected[0])
        ) {
          existing.selected = [firstLabel];
        }
      });
    }
    return storeTarget.__dshQuestionDrafts[key];
  }

  function syncDshQuestionBlockDom(code, qId, multiSelect, draftItem) {
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = documentRef?.querySelector?.(`.dsh-question-card[data-question-code="${cssEscape(String(code))}"]`);
    if (!card) return false;
    const key = String(qId || 'q_1');
    const selectedArr = Array.isArray(draftItem?.selected) ? draftItem.selected : [];
    const customTrimmed = String(draftItem?.customText || '').trim();
    const isCustomActive = Boolean(
      customTrimmed && (multiSelect || draftItem?.useCustom !== false || selectedArr.length === 0)
    );
    const btns = card.querySelectorAll?.(`.dsh-question-opt[data-q-id="${cssEscape(key)}"]`) || [];
    btns.forEach(btn => {
      const optLabel = btn.getAttribute?.('data-opt-label') || '';
      const isSel = (!multiSelect && isCustomActive) ? false : selectedArr.includes(optLabel);
      btn.classList?.toggle?.('selected', isSel);
      const checkEl = btn.querySelector?.('.dsh-question-opt-check');
      if (checkEl) {
        checkEl.textContent = multiSelect ? (isSel ? '☑' : '☐') : (isSel ? '◉' : '○');
      }
    });
    const customWrap = card.querySelector?.(`.dsh-question-custom-wrap[data-q-id="${cssEscape(key)}"]`);
    if (customWrap) {
      customWrap.classList?.toggle?.('is-active', isCustomActive);
      const cCheck = customWrap.querySelector?.('.dsh-question-custom-check');
      if (cCheck) {
        cCheck.textContent = multiSelect ? (isCustomActive ? '☑' : '☐') : (isCustomActive ? '◉' : '○');
      }
    }
    return true;
  }

  function toggleDshQuestionOption(code, qId, label, multiSelect = false) {
    const found = findSessionGlobal(getActiveSessionId());
    const questions = found?.session?.approvalObj?.questions || [];
    const draft = getDshQuestionDraft(code, questions);
    const key = String(qId || 'q_1');
    if (!draft[key]) {
      draft[key] = { selected: [], customText: '', useCustom: false };
    }
    const cur = Array.isArray(draft[key].selected) ? [...draft[key].selected] : [];
    if (multiSelect) {
      const idx = cur.indexOf(label);
      if (idx >= 0) {
        cur.splice(idx, 1);
      } else {
        cur.push(label);
      }
      draft[key].selected = cur;
    } else {
      draft[key].useCustom = false;
      draft[key].selected = [label];
    }
    if (!syncDshQuestionBlockDom(code, key, multiSelect, draft[key])) {
      invalidateChatKey();
      renderActiveChatStage();
    }
  }

  function onDshQuestionCustomInput(code, qId, val, multiSelectArg = null, fromFocus = false) {
    const nextVal = String(val ?? '');
    if (fromFocus && !nextVal.trim()) return;
    const found = findSessionGlobal(getActiveSessionId());
    const questions = found?.session?.approvalObj?.questions || [];
    const draft = getDshQuestionDraft(code, questions);
    const key = String(qId || 'q_1');
    if (!draft[key]) {
      draft[key] = { selected: [], customText: '', useCustom: false };
    }
    const qObj = questions.find((q, idx) => String(q?.id || `q_${idx + 1}`) === key);
    const isMulti = typeof multiSelectArg === 'boolean' ? multiSelectArg : Boolean(qObj?.multiSelect);
    draft[key].customText = nextVal;
    const hasCustom = nextVal.trim().length > 0;
    if (!isMulti) {
      if (hasCustom) {
        draft[key].useCustom = true;
        draft[key].selected = [];
      } else {
        draft[key].useCustom = false;
        if ((!Array.isArray(draft[key].selected) || draft[key].selected.length === 0) && Array.isArray(qObj?.options) && qObj.options[0]?.label) {
          draft[key].selected = [String(qObj.options[0].label)];
        }
      }
    } else {
      draft[key].useCustom = hasCustom;
    }
    syncDshQuestionBlockDom(code, key, isMulti, draft[key]);
  }

  async function submitDshQuestionAnswers(hostId, code, explicitAgentId = '') {
    const targetSessionId = explicitAgentId || getActiveSessionId() || '';
    const found = findSessionGlobal(targetSessionId);
    const appObj = found?.session?.approvalObj;
    const questions = Array.isArray(appObj?.questions) ? appObj.questions : [];
    const draft = getDshQuestionDraft(code, questions);
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = documentRef?.querySelector?.(`.dsh-question-card[data-question-code="${cssEscape(String(code))}"]`);
    const answers = {};
    questions.forEach((q, idx) => {
      const qId = String(q.id || `q_${idx + 1}`);
      const item = draft[qId] || { selected: [], customText: '', useCustom: false };
      // Read live DOM input value as IME fallback in case composition text wasn't flushed via oninput yet.
      if (card) {
        const inputEl = card.querySelector?.(`.dsh-question-custom-input[data-q-id="${cssEscape(qId)}"]`);
        if (inputEl && typeof inputEl.value === 'string' && inputEl.value !== item.customText) {
          item.customText = inputEl.value;
          if (!q.multiSelect && inputEl.value.trim()) {
            item.useCustom = true;
            item.selected = [];
          }
        }
      }
      const picked = Array.isArray(item.selected) ? item.selected.filter(Boolean) : [];
      const custom = String(item.customText || '').trim();
      if (q.multiSelect) {
        const combined = [...picked];
        if (custom) combined.push(custom);
        if (combined.length === 0 && Array.isArray(q.options) && q.options[0]?.label) {
          combined.push(String(q.options[0].label));
        }
        answers[qId] = combined;
      } else {
        const preferCustom = Boolean(custom && (item.useCustom !== false || picked.length === 0));
        if (preferCustom) {
          answers[qId] = custom;
        } else if (picked.length > 0) {
          answers[qId] = picked[0];
        } else if (custom) {
          answers[qId] = custom;
        } else if (Array.isArray(q.options) && q.options[0]?.label) {
          answers[qId] = String(q.options[0].label);
        } else {
          answers[qId] = '';
        }
      }
    });

    if (windowRef) {
      windowRef.__dshSettlingApprovals = windowRef.__dshSettlingApprovals || {};
      if (code) {
        windowRef.__dshSettlingApprovals[code] = {
          at: now(),
          decision: 'approve',
        };
      }
    }
    invalidateChatKey();
    renderAll();
    showToast('⏳ 正在将你的选择同步到电脑端...');
    try {
      const res = await dispatchHostCommand(hostId, {
        type: 'approval',
        code,
        agentId: targetSessionId || undefined,
        allow: true,
        optionIndex: 1,
        answers,
        questions,
      });
      if (!res || res.ok === false) {
        if (code && windowRef?.__dshSettlingApprovals) {
          delete windowRef.__dshSettlingApprovals[code];
        }
        invalidateChatKey();
        renderAll();
        showToast('❌ 提交选择失败：' + (res?.error || '请重试'));
        return;
      }
    } catch (err) {
      if (code && windowRef?.__dshSettlingApprovals) {
        delete windowRef.__dshSettlingApprovals[code];
      }
      invalidateChatKey();
      renderAll();
      showToast('❌ 提交选择异常：' + (err?.message || err));
      return;
    }
    markApprovalReturnSettledAndRender(targetSessionId);
    scheduleFallbackStateSync();
  }

  return {
    optimisticPreviewImagesByOptId,
    getOptimisticPreviewImages: optId => optimisticPreviewImagesByOptId.get(optId),
    resetSelectedAgyOptionIndex: () => { selectedAgyOptionIndex = 1; },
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
  };
}
