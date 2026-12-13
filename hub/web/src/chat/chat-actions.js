import { composerUsesCoarsePointer } from '../utils/gestures.ts';
import { matchesOptimisticUserText } from '../state/session-store.js';
import { clearAutoReadingBookmark } from '../utils/readingBookmarks.js';

export function createChatActionsController(deps = {}) {
  const {
    getActiveSessionId = () => '',
    getComposerSessionId = () => '',
    getSelectedSessionModels = () => ({}),
    findSessionGlobal = () => null,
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

  function selectAgyApprovalOption(idx) {
    selectedAgyOptionIndex = Number(idx) || 1;
    documentRef?.querySelectorAll('.agy-approval-opt').forEach(el => {
      el.classList.toggle('selected', Number(el.dataset.optIdx) === selectedAgyOptionIndex);
    });
  }

  function submitAgyApproval(hostId, code, explicitAgentId = '') {
    const domSelEl = documentRef?.querySelector('.agy-approval-opt.selected');
    const idx = Number(domSelEl?.dataset?.optIdx) || selectedAgyOptionIndex || 1;
    const selEl = domSelEl || documentRef?.querySelector(`.agy-approval-opt[data-opt-idx="${idx}"]`);
    const isDeny = selEl ? selEl.dataset.isDeny === '1' : idx === 4;
    sendApprovalDecision(hostId, code, !isDeny, idx, explicitAgentId);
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
    const text = rawText || '请查看我上传的截图并帮我分析处理。';
    const optimisticText = pendingAttachments.length > 0
      ? `${text}\n[🖼️ 已附带 ${pendingAttachments.length} 张截图]`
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
      const localThumbs = pendingAttachments
        .map((a, idx) => ({
          name: a.name || `screenshot-${idx + 1}.jpg`,
          mime: a.mimeType || 'image/jpeg',
          size: Number(a.sizeBytes || 0),
          dataBase64: String(a.dataBase64 || '').replace(/^data:[^;]+;base64,/, ''),
          dataUrl: a.previewUrl || (a.dataBase64 ? (String(a.dataBase64).startsWith('data:') ? a.dataBase64 : `data:${a.mimeType || 'image/jpeg'};base64,${a.dataBase64}`) : ''),
        }))
        .filter(x => x.dataUrl);
      if (localThumbs.length > 0) {
        optimisticPreviewImagesByOptId.set(optEntry.id, localThumbs);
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
          ? `⏳ 正在上传截图并发送 (${pendingAttachments.length} 张)…`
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
      showToast(`🖼️ 已发送截图与指令 (${pendingAttachments.length} 张)`);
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
          return;
        }
        if (code && windowRef?.__dshSettlingApprovals) {
          delete windowRef.__dshSettlingApprovals[code];
        }
        invalidateChatKey();
        renderAll();
        showToast('❌ 审批发送失败：' + (res?.error || '请重试'));
        return;
      }
    } catch (err) {
      if (code && windowRef?.__dshSettlingApprovals) {
        delete windowRef.__dshSettlingApprovals[code];
      }
      invalidateChatKey();
      renderAll();
      showToast('❌ 审批发送异常：' + (err?.message || err));
      return;
    }
    const settledTargetId = explicitAgentId || getActiveSessionId() || '';
    markApprovalReturnSettledAndRender(settledTargetId);
    scheduleFallbackStateSync();
  }

  function getDshQuestionDraft(code, questions = []) {
    const storeTarget = windowRef || globalThis;
    storeTarget.__dshQuestionDrafts = storeTarget.__dshQuestionDrafts || {};
    const key = String(code || 'default');
    if (!storeTarget.__dshQuestionDrafts[key]) {
      const init = {};
      const qList = Array.isArray(questions) ? questions : [];
      qList.forEach((q, idx) => {
        const qId = String(q.id || `q_${idx + 1}`);
        const firstOpt = Array.isArray(q.options) && q.options[0]?.label ? [String(q.options[0].label)] : [];
        init[qId] = {
          selected: q.multiSelect ? [] : firstOpt,
          customText: '',
        };
      });
      storeTarget.__dshQuestionDrafts[key] = init;
    }
    return storeTarget.__dshQuestionDrafts[key];
  }

  function toggleDshQuestionOption(code, qId, label, multiSelect = false) {
    const found = findSessionGlobal(getActiveSessionId());
    const questions = found?.session?.approvalObj?.questions || [];
    const draft = getDshQuestionDraft(code, questions);
    const key = String(qId || 'q_1');
    if (!draft[key]) {
      draft[key] = { selected: [], customText: '' };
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
      draft[key].selected = [label];
    }
    const cssEscape = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape : s => s;
    const card = documentRef?.querySelector(`.dsh-question-card[data-question-code="${cssEscape(String(code))}"]`);
    if (card) {
      const btns = card.querySelectorAll(`.dsh-question-opt[data-q-id="${cssEscape(key)}"]`);
      btns.forEach(btn => {
        const optLabel = btn.getAttribute('data-opt-label') || '';
        const isSel = draft[key].selected.includes(optLabel);
        btn.classList.toggle('selected', isSel);
        const checkEl = btn.querySelector('.dsh-question-opt-check');
        if (checkEl) {
          checkEl.textContent = multiSelect ? (isSel ? '☑' : '☐') : (isSel ? '◉' : '○');
        }
      });
    } else {
      invalidateChatKey();
      renderActiveChatStage();
    }
  }

  function onDshQuestionCustomInput(code, qId, val) {
    const found = findSessionGlobal(getActiveSessionId());
    const questions = found?.session?.approvalObj?.questions || [];
    const draft = getDshQuestionDraft(code, questions);
    const key = String(qId || 'q_1');
    if (!draft[key]) {
      draft[key] = { selected: [], customText: '' };
    }
    draft[key].customText = String(val ?? '');
  }

  async function submitDshQuestionAnswers(hostId, code, explicitAgentId = '') {
    const targetSessionId = explicitAgentId || getActiveSessionId() || '';
    const found = findSessionGlobal(targetSessionId);
    const appObj = found?.session?.approvalObj;
    const questions = Array.isArray(appObj?.questions) ? appObj.questions : [];
    const draft = getDshQuestionDraft(code, questions);
    const answers = {};
    questions.forEach((q, idx) => {
      const qId = String(q.id || `q_${idx + 1}`);
      const item = draft[qId] || { selected: [], customText: '' };
      const picked = Array.isArray(item.selected) ? item.selected.filter(Boolean) : [];
      const custom = String(item.customText || '').trim();
      const combined = [...picked];
      if (custom) combined.push(custom);
      if (combined.length === 0 && Array.isArray(q.options) && q.options[0]?.label) {
        combined.push(String(q.options[0].label));
      }
      answers[qId] = q.multiSelect ? combined : (combined[0] || '');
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
  };
}
