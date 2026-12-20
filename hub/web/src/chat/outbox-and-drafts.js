import { esc, formatBytes } from '../utils/format.ts';
import { composerUsesCoarsePointer, shouldSendOnEnter } from '../utils/gestures.ts';
async function lazyCompressImageFile(file) {
  const mod = await import('../utils/image-compress.js');
  return mod.compressImageFile(file);
}
import {
  hasOptimisticSyncedToWire,
  matchesOptimisticUserText,
} from '../state/session-store.js';

export const INFLIGHT_OUTBOX_KEY = 'dsh_inflight_outbox_v1';
export const MAX_COMPOSER_ATTACHMENTS = 4;
export const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENTS_BYTES = 28 * 1024 * 1024;
const SESSION_STORAGE_MAX_ATTACHMENT_B64_CHARS = 2_000_000;

const BLOCKED_UPLOAD_EXT_RE = /\.(exe|msi|dmg|pkg|app|bat|cmd|com|scr|vbs|vbe|ps1|sh|zsh|bash|csh|dll|so|dylib|jar|apk|ipa)$/i;
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|avif)$/i;

export function isImageAttachmentFile(fileOrItem) {
  if (!fileOrItem) return false;
  if (fileOrItem.kind === 'image') return true;
  if (fileOrItem.kind === 'file') return false;
  const mime = String(fileOrItem.mimeType || fileOrItem.type || fileOrItem.mime || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = String(fileOrItem.name || '');
  return IMAGE_FILE_EXT_RE.test(name);
}

export function getAttachmentFileIcon(name = '', mimeType = '') {
  const n = String(name || '').toLowerCase();
  const m = String(mimeType || '').toLowerCase();
  if (n.endsWith('.pdf') || m.includes('pdf')) return '📕';
  if (/\.docx?$/.test(n) || m.includes('wordprocessingml') || m.includes('msword') || n.endsWith('.pages')) return '📘';
  if (/\.pptx?$/.test(n) || m.includes('presentationml') || m.includes('powerpoint') || n.endsWith('.key')) return '📊';
  if (/\.(xlsx?|csv|tsv|numbers)$/.test(n) || m.includes('spreadsheetml') || m.includes('excel')) return '📗';
  if (/\.(md|markdown|mdx|txt|rtf|log)$/.test(n) || m.startsWith('text/')) return '📝';
  if (/\.(zip|gz|tar|7z|rar)$/.test(n) || m.includes('zip')) return '📦';
  if (/\.(mp3|m4a|wav|aac|ogg|flac)$/.test(n) || m.startsWith('audio/')) return '🎵';
  if (/\.(mp4|mov|webm|mkv)$/.test(n) || m.startsWith('video/')) return '🎬';
  if (/\.(json|jsonl|ya?ml|xml|html?|css|js|ts|tsx|jsx|py|sql)$/.test(n)) return '💻';
  return '📄';
}

function readRawFileAsBase64(file) {
  if (typeof FileReader !== 'undefined' && file instanceof Blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
  }
  if (file && typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then(ab => {
      const bytes = new Uint8Array(ab);
      if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    });
  }
  return Promise.reject(new Error('当前环境不支持读取该文件'));
}

export function createOutboxAndDraftsController(deps = {}) {
  const {
    getActiveSessionId = () => '',
    getDesktopStageMode = () => 'chat',
    hasLoadedInitialState = () => false,
    isSseConnected = () => false,
    getLastSseEventAt = () => 0,
    expandedTranscriptBySession = new Map(),
    findSessionGlobal = () => null,
    ensureOptimisticMsgsMap = () => ({}),
    persistOptimisticMsgsMap = () => {},
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    apiFetchWithTimeout = () => Promise.reject(new Error('apiFetchWithTimeout not configured')),
    fetchState = async () => ({ ok: true }),
    connectSSE = () => {},
    closeSSE = () => {},
    stopVoiceInput = () => {},
    stopAssistantSpeech = () => {},
    isWechatVoiceMode = () => false,
    setWechatVoiceMode = () => {},
    sendPromptToActiveSession = () => {},
    renderAll = () => {},
    showToast = () => {},
    compressImage = lazyCompressImageFile,
    localStorageRef = typeof localStorage !== 'undefined' ? localStorage : null,
    sessionStorageRef = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    now = () => Date.now(),
  } = deps;

  let inFlightCommandCount = 0;
  let imagePickerActiveUntil = 0;
  let composerSessionId = '';
  let composerDraftTimer = null;
  let lastSentComposerGuard = { sessionId: '', text: '', at: 0 };
  const chatAttachmentsBySession = new Map();
  const composerAttachments = {
    newTask: [],
  };

  function saveInflightOutboxEntry(entry) {
    if (!entry?.cmdId) return;
    try {
      const raw = sessionStorageRef?.getItem(INFLIGHT_OUTBOX_KEY);
      const map = raw ? JSON.parse(raw) || {} : {};
      let totalB64 = 0;
      if (Array.isArray(entry.attachments)) {
        for (const a of entry.attachments) totalB64 += String(a?.dataBase64 || '').length;
      }
      // Guard iOS 5MB sessionStorage quota: keep text recovery safe even when uploading large PDF/PPT files
      const safeEntry = totalB64 > SESSION_STORAGE_MAX_ATTACHMENT_B64_CHARS
        ? { ...entry, attachments: [] }
        : entry;
      map[entry.cmdId] = safeEntry;
      sessionStorageRef?.setItem(INFLIGHT_OUTBOX_KEY, JSON.stringify(map));
    } catch { }
  }

  function removeInflightOutboxEntry(cmdId) {
    if (!cmdId) return;
    try {
      const raw = sessionStorageRef?.getItem(INFLIGHT_OUTBOX_KEY);
      if (!raw) return;
      const map = JSON.parse(raw) || {};
      if (Object.prototype.hasOwnProperty.call(map, cmdId)) {
        delete map[cmdId];
        sessionStorageRef?.setItem(INFLIGHT_OUTBOX_KEY, JSON.stringify(map));
      }
    } catch { }
  }

  async function dispatchHostCommand(hostId, payload) {
    const cmdPayload =
      payload && typeof payload === 'object' && !payload.id
        ? { ...payload, id: `cmd-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }
        : payload;
    const hasAttachments =
      Array.isArray(cmdPayload?.attachments) && cmdPayload.attachments.length > 0;
    const reqBodyStr = JSON.stringify(cmdPayload);
    const timeoutMs = hasAttachments
      ? (reqBodyStr.length > 2_500_000 ? 90000 : 45000)
      : 12000;
    const reqInit = {
      method: 'POST',
      body: reqBodyStr,
    };
    const url = `/api/hosts/${encodeURIComponent(hostId)}/command`;
    inFlightCommandCount += 1;
    try {
      try {
        const res = await apiFetchWithTimeout(url, reqInit, timeoutMs);
        return await res.json();
      } catch (err) {
        if (err && err.message === 'Unauthorized') throw err;
        await new Promise(r => setTimeout(r, 250));
        const retryRes = await apiFetchWithTimeout(url, reqInit, timeoutMs);
        return await retryRes.json();
      }
    } finally {
      inFlightCommandCount = Math.max(0, inFlightCommandCount - 1);
    }
  }

  function composerDraftKey(sessionId) {
    return 'dsh_draft_v1_' + sessionId;
  }

  function composerDraftMetaKey(sessionId) {
    return 'dsh_draft_meta_v1_' + sessionId;
  }

  function readComposerDraft(sessionId) {
    if (!sessionId) return '';
    try { return localStorageRef?.getItem(composerDraftKey(sessionId)) || ''; } catch { return ''; }
  }

  function readComposerDraftMeta(sessionId) {
    if (!sessionId) return null;
    try {
      const raw = localStorageRef?.getItem(composerDraftMetaKey(sessionId));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearComposerDraftTimer() {
    clearTimeout(composerDraftTimer);
    composerDraftTimer = null;
  }

  function clearComposerDraft(sessionId) {
    clearComposerDraftTimer();
    if (!sessionId) return;
    try {
      localStorageRef?.removeItem(composerDraftKey(sessionId));
      localStorageRef?.removeItem(composerDraftMetaKey(sessionId));
    } catch { }
  }

  function computeSessionWireBaseline(sessionId, rawDraftText) {
    const cleanText = String(rawDraftText || '').trim();
    const found = sessionId ? findSessionGlobal(sessionId) : null;
    const wireTr = Array.isArray(found?.session?._wireTranscript) ? found.session._wireTranscript : [];
    const wireSameCount = cleanText
      ? wireTr.filter(m => m && m.role === 'user' && matchesOptimisticUserText(m.text, cleanText)).length
      : 0;
    const wireTotalCount = Number(found?.session?._wireTotalCount) || wireTr.length;
    return { wireSameCount, wireTotalCount };
  }

  function writeComposerDraftValue(sessionId, rawValue, metaOverrides = null) {
    if (!sessionId) return;
    const strVal = String(rawValue ?? '');
    const trimmed = strVal.trim();
    try {
      if (!trimmed) {
        localStorageRef?.removeItem(composerDraftKey(sessionId));
        localStorageRef?.removeItem(composerDraftMetaKey(sessionId));
        return;
      }
      localStorageRef?.setItem(composerDraftKey(sessionId), strVal);
      const prevMeta = readComposerDraftMeta(sessionId);
      let meta;
      if (metaOverrides && typeof metaOverrides === 'object') {
        meta = {
          text: trimmed,
          wireSameCount: Number(metaOverrides.wireSameCount ?? 0),
          wireTotalCount: Number(metaOverrides.wireTotalCount ?? 0),
          savedAt: Number(metaOverrides.savedAt || now()),
          fromErrorRestore: Boolean(metaOverrides.fromErrorRestore),
          cmdId: String(metaOverrides.cmdId || ''),
        };
      } else if (prevMeta && prevMeta.text === trimmed && !prevMeta.fromErrorRestore) {
        meta = prevMeta;
      } else {
        const base = computeSessionWireBaseline(sessionId, trimmed);
        meta = {
          text: trimmed,
          wireSameCount: base.wireSameCount,
          wireTotalCount: base.wireTotalCount,
          savedAt: now(),
          fromErrorRestore: false,
          cmdId: '',
        };
      }
      localStorageRef?.setItem(composerDraftMetaKey(sessionId), JSON.stringify(meta));
    } catch { }
  }

  function persistComposerDraft(sessionId = composerSessionId) {
    if (!sessionId) return;
    const input = documentRef?.getElementById('globalPromptInput');
    if (!input) return;
    const val = String(input.value || '');
    if (
      val.trim() &&
      lastSentComposerGuard.sessionId === sessionId &&
      now() - lastSentComposerGuard.at < 2000 &&
      val.trim() === lastSentComposerGuard.text
    ) {
      input.value = '';
      clearComposerDraft(sessionId);
      return;
    }
    writeComposerDraftValue(sessionId, val);
  }

  function hasCommandOrPromptDelivered(session, host, cmdId, rawPromptText, baselineSameCount, baselineTotalCount) {
    if (!session) return false;
    if (cmdId && host) {
      const inPending = (host.pendingCommands || []).some(c => c && c.id === cmdId);
      const inFlight = (host.inflightCommands || []).some(c => c && c.id === cmdId);
      const okRecent = (host.recentResults || []).some(
        r => r && r.id === cmdId && r.ok !== false && !r.cancelled && !r.expired
      );
      if (inPending || inFlight || okRecent) return true;
    }
    const cleanText = String(rawPromptText || '').trim();
    if (!cleanText) return false;
    const wireTr = Array.isArray(session._wireTranscript) ? session._wireTranscript : [];
    const wireTotal = Number(session._wireTotalCount) || wireTr.length;
    return hasOptimisticSyncedToWire(wireTr, wireTotal, {
      text: cleanText,
      rawText: cleanText,
      baselineSameUserCount: typeof baselineSameCount === 'number' ? baselineSameCount : 0,
      baselineTotalCount: typeof baselineTotalCount === 'number' ? baselineTotalCount : 0,
    });
  }

  function reconcileDeliveredComposerDraft(session, host) {
    if (!session || !session.id) return;
    const sid = session.id;
    const draftVal = readComposerDraft(sid);
    const trimmed = String(draftVal || '').trim();
    if (!trimmed) return;

    const meta = readComposerDraftMeta(sid);
    let delivered = false;
    if (meta && meta.text === trimmed) {
      delivered = hasCommandOrPromptDelivered(
        session,
        host,
        meta.cmdId || '',
        trimmed,
        meta.wireSameCount,
        meta.wireTotalCount
      );
    } else {
      const wireTr = Array.isArray(session._wireTranscript) ? session._wireTranscript : [];
      const fullTr =
        expandedTranscriptBySession.get(sid)?.transcript?.length > wireTr.length
          ? expandedTranscriptBySession.get(sid).transcript
          : wireTr;
      const userMsgs = fullTr.filter(m => m && m.role === 'user');
      const tailUserMsgs = userMsgs.slice(-2);
      if (
        (trimmed.length >= 2 && tailUserMsgs.some(m => matchesOptimisticUserText(m.text, trimmed))) ||
        (trimmed.length >= 8 && userMsgs.some(m => matchesOptimisticUserText(m.text, trimmed)))
      ) {
        delivered = true;
      } else {
        writeComposerDraftValue(sid, draftVal);
      }
    }

    if (!delivered) return;

    clearComposerDraft(sid);
    if (meta?.fromErrorRestore) {
      clearChatAttachmentList(sid);
      if ((composerSessionId || getActiveSessionId()) === sid) {
        renderAttachmentStrip('chat');
      }
    }
    const input = documentRef?.getElementById('globalPromptInput');
    if (
      input &&
      (composerSessionId === sid || getActiveSessionId() === sid) &&
      String(input.value || '').trim() === trimmed &&
      (meta?.fromErrorRestore || (documentRef && documentRef.activeElement !== input))
    ) {
      input.value = '';
      if (input.style) input.style.height = '';
      autoGrowComposer();
    }
  }

  function autoGrowComposer(event) {
    const input = documentRef?.getElementById('globalPromptInput');
    if (!input || input.tagName !== 'TEXTAREA') return;
    if (
      event &&
      event.isComposing &&
      !String(input.value || '').includes('\n') &&
      input.scrollHeight <= (input.clientHeight || 28) + 2
    ) {
      return;
    }
    input.style.height = 'auto';
    const fullHeight = input.scrollHeight || 24;
    input.style.height = Math.min(fullHeight, 132) + 'px';
    input.style.overflowY = fullHeight > 132 ? 'auto' : 'hidden';
  }

  function onComposerInput(event) {
    const input = documentRef?.getElementById('globalPromptInput');
    const activeSid = composerSessionId || getActiveSessionId();
    if (
      input &&
      lastSentComposerGuard.sessionId &&
      lastSentComposerGuard.sessionId === activeSid &&
      now() - lastSentComposerGuard.at < 2000 &&
      event?.inputType !== 'insertFromPaste'
    ) {
      const curVal = String(input.value || '').trim();
      const unfocusedGhostCommit =
        documentRef &&
        documentRef.activeElement &&
        documentRef.activeElement !== input &&
        Boolean(curVal);
      const exactEchoCommit =
        lastSentComposerGuard.text.length >= 2 && curVal === lastSentComposerGuard.text;
      if (unfocusedGhostCommit || exactEchoCommit) {
        input.value = '';
        clearComposerDraft(activeSid);
        autoGrowComposer();
        return;
      }
    }
    autoGrowComposer(event);
    clearTimeout(composerDraftTimer);
    composerDraftTimer = setTimeout(() => persistComposerDraft(), 250);
  }

  function onComposerKeydown(event) {
    if (event.key !== 'Enter') return;
    if (!shouldSendOnEnter({
      shiftKey: event.shiftKey,
      isComposing: event.isComposing || event.keyCode === 229,
      coarsePointer: composerUsesCoarsePointer(),
    })) return;
    event.preventDefault();
    sendPromptToActiveSession();
  }

  function switchComposerSession(nextSessionId) {
    const input = documentRef?.getElementById('globalPromptInput');
    if (!input) return;
    if (composerSessionId === nextSessionId) return;
    stopVoiceInput();
    stopAssistantSpeech();
    if (composerSessionId) {
      persistComposerDraft(composerSessionId);
      persistChatAttachmentsDraft(composerSessionId);
    }
    composerSessionId = nextSessionId || '';
    input.value = readComposerDraft(composerSessionId);
    if (input.style) input.style.height = '';
    autoGrowComposer();
    renderAttachmentStrip('chat');
    if (
      (String(input.value || '').trim().length > 0 || getAttachmentList('chat').length > 0) &&
      isWechatVoiceMode()
    ) {
      setWechatVoiceMode(false, false, false);
    }
  }

  function composerAttachmentDraftKey(sessionId) {
    return 'dsh_attach_draft_v1_' + sessionId;
  }

  function resolveChatAttachmentSessionKey(explicitSessionId = '') {
    return String(explicitSessionId || composerSessionId || getActiveSessionId() || '_default');
  }

  function persistChatAttachmentsDraft(sessionId = '') {
    const sid = resolveChatAttachmentSessionKey(sessionId);
    if (!sid || sid === '_default') return;
    const list = chatAttachmentsBySession.get(sid) || [];
    try {
      if (list.length > 0) {
        let totalB64 = 0;
        const serializable = list.map(item => {
          const b64 = String(item.dataBase64 || '');
          totalB64 += b64.length;
          return {
            kind: isImageAttachmentFile(item) ? 'image' : 'file',
            name: item.name || 'attachment',
            mimeType: item.mimeType || 'application/octet-stream',
            dataBase64: b64,
            sizeBytes: Number(item.sizeBytes || 0),
          };
        });
        if (totalB64 > SESSION_STORAGE_MAX_ATTACHMENT_B64_CHARS) {
          sessionStorageRef?.removeItem(composerAttachmentDraftKey(sid));
          return;
        }
        sessionStorageRef?.setItem(composerAttachmentDraftKey(sid), JSON.stringify(serializable));
      } else {
        sessionStorageRef?.removeItem(composerAttachmentDraftKey(sid));
      }
    } catch { }
  }

  function getAttachmentList(target = 'chat', explicitSessionId = '') {
    if (target === 'newTask') return composerAttachments.newTask;
    const sid = resolveChatAttachmentSessionKey(explicitSessionId);
    if (!chatAttachmentsBySession.has(sid)) {
      let restored = [];
      if (sid !== '_default') {
        try {
          const raw = sessionStorageRef?.getItem(composerAttachmentDraftKey(sid));
          const parsed = raw ? JSON.parse(raw) : null;
          if (Array.isArray(parsed)) {
            restored = parsed
              .filter(item => item && item.dataBase64)
              .map(item => {
                const b64 = String(item.dataBase64 || '');
                const mime = String(item.mimeType || 'application/octet-stream');
                const isImg = isImageAttachmentFile(item);
                return {
                  kind: isImg ? 'image' : 'file',
                  name: item.name || (isImg ? 'screenshot.jpg' : 'file'),
                  mimeType: mime,
                  dataBase64: b64,
                  sizeBytes: Number(item.sizeBytes || 0),
                  previewUrl: isImg
                    ? (b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`)
                    : '',
                };
              });
          }
        } catch {
          restored = [];
        }
      }
      chatAttachmentsBySession.set(sid, restored);
    }
    return chatAttachmentsBySession.get(sid);
  }

  function clearChatAttachmentList(sessionId = '') {
    const sid = resolveChatAttachmentSessionKey(sessionId);
    chatAttachmentsBySession.set(sid, []);
    try {
      if (sid && sid !== '_default') {
        sessionStorageRef?.removeItem(composerAttachmentDraftKey(sid));
      }
    } catch { }
  }

  function triggerImagePicker(target = 'chat') {
    if (target === 'chat') {
      const curSess = findSessionGlobal(getActiveSessionId())?.session;
      if (curSess && curSess.controlMode === 'observe-only' && curSess.harness !== 'dsh') {
        showToast('👀 当前会话为观察模式（仅支持查看对话记录）');
        return;
      }
    }
    imagePickerActiveUntil = now() + 90000;
    const inputId = target === 'newTask' ? 'newTaskImageInput' : 'chatImageInput';
    const el = documentRef?.getElementById(inputId);
    if (el) {
      el.value = '';
      el.click();
    }
  }

  function renderAttachmentStrip(target = 'chat') {
    const stripId = target === 'newTask' ? 'newTaskAttachmentsStrip' : 'composerAttachmentsStrip';
    const strip = documentRef?.getElementById(stripId);
    if (!strip) return;
    const list = getAttachmentList(target);
    if (target === 'chat') {
      const card = documentRef?.getElementById('composerUnifiedCard');
      if (card && card.classList) {
        card.classList.toggle('has-attachments', list.length > 0);
      }
    }
    if (!list.length || (target === 'chat' && getDesktopStageMode() === 'code')) {
      strip.style.display = 'none';
      strip.innerHTML = '';
      return;
    }
    strip.style.display = 'flex';
    const targetKey = target === 'newTask' ? 'newTask' : 'chat';
    strip.innerHTML = list.map((item, idx) => {
      const isImg = isImageAttachmentFile(item) && Boolean(item.previewUrl);
      if (isImg) {
        return `
        <div class="attachment-thumb-item">
          <img class="attachment-thumb-img" src="${esc(item.previewUrl)}" alt="${esc(item.name)}" />
          <span class="attachment-thumb-meta">${esc(formatBytes(item.sizeBytes || 0))}</span>
          <button
            type="button"
            class="attachment-thumb-remove"
            title="移除附件"
            onclick="removeComposerAttachment('${targetKey}', ${idx})"
          >✕</button>
        </div>
      `;
      }
      const icon = getAttachmentFileIcon(item.name, item.mimeType);
      return `
        <div class="attachment-file-card" title="${esc(item.name || 'file')}">
          <span class="attachment-file-icon">${icon}</span>
          <div class="attachment-file-info">
            <span class="attachment-file-name">${esc(item.name || 'file')}</span>
            <span class="attachment-file-size">${esc(formatBytes(item.sizeBytes || 0))}</span>
          </div>
          <button
            type="button"
            class="attachment-thumb-remove"
            title="移除附件"
            onclick="removeComposerAttachment('${targetKey}', ${idx})"
          >✕</button>
        </div>
      `;
    }).join('');
  }

  function removeComposerAttachment(target = 'chat', index = 0) {
    const list = getAttachmentList(target);
    if (index >= 0 && index < list.length) {
      list.splice(index, 1);
    }
    if (target === 'chat') persistChatAttachmentsDraft();
    renderAttachmentStrip(target);
  }

  async function addFilesToComposer(files, target = 'chat') {
    const list = getAttachmentList(target);
    const candidates = Array.from(files || []).filter(Boolean);
    if (!candidates.length) {
      showToast('⚠️ 未选择任何文件');
      return;
    }
    const remaining = MAX_COMPOSER_ATTACHMENTS - list.length;
    if (remaining <= 0) {
      showToast(`⚠️ 单次最多附带 ${MAX_COMPOSER_ATTACHMENTS} 个附件`);
      return;
    }
    const selected = candidates.slice(0, remaining);
    let existingTotalBytes = list.reduce((sum, it) => sum + Number(it?.sizeBytes || 0), 0);
    let addedImgCount = 0;
    let addedFileCount = 0;
    let addedTotalSize = 0;
    for (const file of selected) {
      const fileName = String(file.name || 'attachment');
      if (BLOCKED_UPLOAD_EXT_RE.test(fileName)) {
        showToast(`⚠️ 出于安全策略，不支持上传可执行或脚本文件：${fileName}`);
        continue;
      }
      const isImg = isImageAttachmentFile(file);
      if (isImg) {
        try {
          const compressed = await compressImage(file);
          if (compressed && compressed.dataBase64) {
            const sz = Number(compressed.sizeBytes || 0);
            if (existingTotalBytes + sz > MAX_TOTAL_ATTACHMENTS_BYTES) {
              showToast('⚠️ 单次附件总大小超过 28MB 上限');
              continue;
            }
            list.push({ ...compressed, kind: 'image' });
            existingTotalBytes += sz;
            addedImgCount += 1;
            addedTotalSize += sz;
          }
        } catch (err) {
          showToast('❌ 处理图片失败：' + (err?.message || err));
        }
      } else {
        const rawSize = Number(file.size || 0);
        if (rawSize === 0) {
          showToast(`⚠️ 文件为空，无法上传：${fileName}`);
          continue;
        }
        if (rawSize > MAX_SINGLE_FILE_BYTES) {
          showToast(`⚠️ 文件过大（${formatBytes(rawSize)}），单个附件上限 20MB：${fileName}`);
          continue;
        }
        if (existingTotalBytes + rawSize > MAX_TOTAL_ATTACHMENTS_BYTES) {
          showToast('⚠️ 单次附件总大小超过 28MB 上限');
          continue;
        }
        try {
          const dataBase64 = await readRawFileAsBase64(file);
          if (!dataBase64) {
            showToast(`⚠️ 文件读取为空：${fileName}`);
            continue;
          }
          const effectiveSize = rawSize || Math.floor((dataBase64.length * 3) / 4);
          if (effectiveSize > MAX_SINGLE_FILE_BYTES) {
            showToast(`⚠️ 文件过大（${formatBytes(effectiveSize)}），单个附件上限 20MB：${fileName}`);
            continue;
          }
          list.push({
            kind: 'file',
            name: fileName,
            mimeType: file.type || 'application/octet-stream',
            dataBase64,
            sizeBytes: effectiveSize,
            previewUrl: '',
          });
          existingTotalBytes += effectiveSize;
          addedFileCount += 1;
          addedTotalSize += effectiveSize;
        } catch (err) {
          showToast('❌ 读取文件失败：' + (err?.message || err));
        }
      }
    }
    if (target === 'chat') persistChatAttachmentsDraft();
    renderAttachmentStrip(target);
    const totalAdded = addedImgCount + addedFileCount;
    if (totalAdded > 0) {
      if (addedFileCount === 0) {
        showToast(`🖼️ 已添加 ${addedImgCount} 张图片（已自动优化至 ${formatBytes(addedTotalSize)}）`);
      } else if (addedImgCount === 0) {
        showToast(`📎 已添加 ${addedFileCount} 个文件（${formatBytes(addedTotalSize)}）`);
      } else {
        showToast(`📎 已添加 ${totalAdded} 个附件（${formatBytes(addedTotalSize)}）`);
      }
    }
  }

  async function onChatImageSelected(event, target = 'chat') {
    imagePickerActiveUntil = 0;
    const files = event?.target?.files;
    if (files && files.length > 0) {
      await addFilesToComposer(files, target);
    }
    if (event?.target) {
      event.target.value = '';
    }
  }

  async function onComposerPaste(event, target = 'chat') {
    const items = event?.clipboardData?.items;
    if (!items) return;
    const pastedFiles = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      event.preventDefault();
      await addFilesToComposer(pastedFiles, target);
    }
  }

  async function cancelQueuedCommand(cmdId) {
    if (!cmdId) return;
    try {
      const res = await apiFetch(`/api/commands/${encodeURIComponent(cmdId)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        const optMap = ensureOptimisticMsgsMap();
        for (const sid of Object.keys(optMap)) {
          optMap[sid] = (optMap[sid] || []).filter(item => item.cmdId !== cmdId);
          if (optMap[sid].length === 0) delete optMap[sid];
        }
        persistOptimisticMsgsMap();
        showToast('🗑️ 已取消排队中的指令');
      } else {
        showToast('⚠️ ' + (data?.error || '该指令已执行或不存在'));
      }
    } catch (err) {
      showToast('❌ 取消失败：' + (err?.message || err));
    }
    fetchState();
  }

  function recoverInterruptedOutboxEntries() {
    if (!hasLoadedInitialState()) return;
    let raw = null;
    try {
      raw = sessionStorageRef?.getItem(INFLIGHT_OUTBOX_KEY);
    } catch { }
    if (!raw) return;
    let map = null;
    try {
      map = JSON.parse(raw);
    } catch { }
    if (!map || typeof map !== 'object') return;
    const nowTs = now();
    let changed = false;
    let restoredAny = false;
    for (const [cmdId, entry] of Object.entries(map)) {
      if (!entry || nowTs - Number(entry.savedAt || 0) > 15 * 60 * 1000) {
        delete map[cmdId];
        changed = true;
        continue;
      }
      if (nowTs - Number(entry.savedAt || 0) < 2500 && inFlightCommandCount > 0) {
        continue;
      }
      const found = findSessionGlobal(entry.sessionId);
      const delivered = found
        ? hasCommandOrPromptDelivered(
          found.session,
          found.host,
          cmdId,
          entry.text || entry.rawText || '',
          entry.baselineSameUserCount || 0,
          entry.baselineTotalCount || 0
        )
        : false;
      delete map[cmdId];
      changed = true;
      if (delivered) continue;
      if (entry.rawText) {
        writeComposerDraftValue(entry.sessionId, entry.rawText, {
          wireSameCount: entry.baselineSameUserCount || 0,
          wireTotalCount: entry.baselineTotalCount || 0,
          savedAt: nowTs,
          fromErrorRestore: true,
          cmdId,
        });
      }
      if (Array.isArray(entry.attachments) && entry.attachments.length > 0) {
        const curList = getAttachmentList('chat', entry.sessionId);
        if (curList.length === 0) {
          for (const a of entry.attachments) {
            if (!a?.dataBase64) continue;
            const mime = String(a.mimeType || 'application/octet-stream');
            const b64 = String(a.dataBase64);
            const isImg = isImageAttachmentFile(a);
            curList.push({
              kind: isImg ? 'image' : 'file',
              name: a.name || (isImg ? 'screenshot.jpg' : 'file'),
              mimeType: mime,
              dataBase64: b64,
              sizeBytes: Number(a.sizeBytes || 0),
              previewUrl: isImg
                ? (b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`)
                : '',
            });
          }
          persistChatAttachmentsDraft(entry.sessionId);
        }
      }
      const optMap = ensureOptimisticMsgsMap();
      if (optMap[entry.sessionId]) {
        optMap[entry.sessionId] = optMap[entry.sessionId].filter(it => it.cmdId !== cmdId);
        persistOptimisticMsgsMap();
      }
      restoredAny = true;
    }
    if (changed) {
      try {
        sessionStorageRef?.setItem(INFLIGHT_OUTBOX_KEY, JSON.stringify(map));
      } catch { }
    }
    if (restoredAny) {
      showToast('⚠️ 上次发送被页面刷新中断，已为你自动恢复文字与截图草稿');
      renderAll();
    }
  }

  function hasPendingOutboxOrAttachments() {
    if (inFlightCommandCount > 0) return true;
    if (imagePickerActiveUntil > now()) return true;
    if (composerAttachments.newTask.length > 0) return true;
    for (const list of chatAttachmentsBySession.values()) {
      if (Array.isArray(list) && list.length > 0) return true;
    }
    return false;
  }

  function attachLifecycleListeners() {
    if (windowRef) {
      windowRef.addEventListener('pagehide', () => {
        persistComposerDraft();
        stopVoiceInput();
        closeSSE();
      });
      windowRef.addEventListener('beforeunload', () => {
        closeSSE();
      });
    }
    if (documentRef) {
      documentRef.addEventListener('visibilitychange', () => {
        if (documentRef.visibilityState === 'hidden') {
          persistComposerDraft();
          stopVoiceInput();
        } else if (documentRef.visibilityState === 'visible') {
          fetchState();
          if (!isSseConnected() || now() - getLastSseEventAt() > 15000) {
            connectSSE();
          }
        }
      });
    }
  }

  return {
    composerAttachments,
    chatAttachmentsBySession,
    getComposerSessionId: () => composerSessionId,
    setLastSentComposerGuard: guard => { lastSentComposerGuard = guard; },
    clearComposerDraftTimer,
    hasPendingOutboxOrAttachments,
    saveInflightOutboxEntry,
    removeInflightOutboxEntry,
    dispatchHostCommand,
    composerDraftKey,
    composerDraftMetaKey,
    readComposerDraft,
    readComposerDraftMeta,
    clearComposerDraft,
    computeSessionWireBaseline,
    writeComposerDraftValue,
    persistComposerDraft,
    hasCommandOrPromptDelivered,
    reconcileDeliveredComposerDraft,
    autoGrowComposer,
    onComposerInput,
    onComposerKeydown,
    switchComposerSession,
    composerAttachmentDraftKey,
    resolveChatAttachmentSessionKey,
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
    attachLifecycleListeners,
  };
}
