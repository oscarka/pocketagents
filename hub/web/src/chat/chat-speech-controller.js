import { esc, escJsStr, isIosDevice } from '../utils/format.ts';
import { getLangPref, applyLangToDom } from '../utils/i18n.js';
import {
  prepareSpeechScript,
  pickBestBrowserVoice,
  splitIntoContinuousBrowserChunks,
  computeSpeechResumeOffset,
  snapToCleanSpeechOffset,
} from '../utils/speech.js';

export const SPEECH_RATES = [1, 1.25, 1.5, 2, 3];
export const TRIAGE_SPEECH_MSG_IDX = -101;
export const PREVIEW_SPEECH_MSG_IDX = -102;

export function createChatSpeechController(deps = {}) {
  const {
    getActiveSessionId = () => '',
    getLastRenderedAssistantTexts = () => ({}),
    getTriageCtrl = () => null,
    isVoiceRecording = () => false,
    stopVoiceInput = () => {},
    showToast = () => {},
    windowRef = typeof window !== 'undefined' ? window : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    now = () => Date.now(),
  } = deps;

  const activeSpeechState = {
    playing: false,
    usingCloudTts: false,
    sessionId: '',
    msgIdx: -1,
    rawSourceText: '',
    mode: (storage && storage.getItem('dsh_tts_mode_v2') === 'concise') ? 'concise' : 'full',
    rate: (() => {
      const saved = storage ? Number(storage.getItem('dsh_tts_rate')) : 1;
      return SPEECH_RATES.includes(saved) ? saved : 1;
    })(),
    hasDistinctSummary: false,
    fullSpokenText: '',
    docLang: 'zh',
    segmentBaseOffset: 0,
    segmentStartedAt: 0,
    segmentRate: 1,
    boundaryCharOffset: -1,
    boundaryUpdatedAt: 0,
    runId: 0,
    pinnedUtterances: [],
    watchdogTimer: null,
    handoffTimer: null,
    wakeLock: null,
  };

  if (windowRef) {
    windowRef.__dshPinnedUtterances = activeSpeechState.pinnedUtterances;
    if (windowRef.speechSynthesis) {
      try {
        windowRef.speechSynthesis.getVoices();
        windowRef.speechSynthesis.addEventListener?.('voiceschanged', () => {
          try { windowRef.speechSynthesis.getVoices(); } catch { }
        });
      } catch { }
    }
  }

  function releaseSpeechRuntimeHandles() {
    if (activeSpeechState.handoffTimer) {
      clearTimeout(activeSpeechState.handoffTimer);
      activeSpeechState.handoffTimer = null;
    }
    if (activeSpeechState.watchdogTimer) {
      clearInterval(activeSpeechState.watchdogTimer);
      activeSpeechState.watchdogTimer = null;
    }
    activeSpeechState.pinnedUtterances.length = 0;
    if (windowRef) {
      windowRef.__dshPinnedUtterances = activeSpeechState.pinnedUtterances;
    }
    if (activeSpeechState.wakeLock) {
      const wl = activeSpeechState.wakeLock;
      activeSpeechState.wakeLock = null;
      try {
        void wl.release?.()?.catch?.(() => { });
      } catch { }
    }
  }

  async function acquireSpeechWakeLock(expectedRunId) {
    if (!navigatorRef || !navigatorRef.wakeLock?.request) return;
    try {
      const wl = await navigatorRef.wakeLock.request('screen');
      if (!activeSpeechState.playing || activeSpeechState.runId !== expectedRunId) {
        try { await wl.release?.(); } catch { }
        return;
      }
      activeSpeechState.wakeLock = wl;
    } catch { }
  }

  function renderAssistantFooterHtml(sessionId, msgIdx, cleanReplyText, { isTruncatedPreview = false } = {}) {
    const isSpeakingThis =
      activeSpeechState.playing &&
      activeSpeechState.sessionId === sessionId &&
      activeSpeechState.msgIdx === msgIdx;
    const speakControlsHtml = isSpeakingThis
      ? `<button type="button" class="assistant-copy-btn assistant-speak-btn speaking" onclick="stopAssistantSpeech()">⏹ 停止</button>` +
      (activeSpeechState.hasDistinctSummary
        ? `<button type="button" class="assistant-copy-btn assistant-speak-sub-btn" onclick="switchAssistantSpeechMode(${msgIdx})" title="切换重点摘要 / 完整去噪">${activeSpeechState.mode === 'concise' ? '⚡ 重点' : '📖 全文'}</button>`
        : '') +
      `<button type="button" class="assistant-copy-btn assistant-speak-sub-btn" onclick="cycleAssistantSpeechRate(${msgIdx})" title="切换播报倍速">${activeSpeechState.rate}x</button>`
      : `<button type="button" class="assistant-copy-btn assistant-speak-btn" onclick="toggleSpeakAssistantReply(${msgIdx})">🔊 播报</button>`;
    const charMetaText = isTruncatedPreview ? '全文同步中…' : `共 ${cleanReplyText.length} 字`;
    return `<div class="assistant-copy-footer" data-footer-session-id="${esc(sessionId)}" data-footer-msg-idx="${msgIdx}"><button type="button" class="assistant-copy-btn" onclick="copyAssistantReply(${msgIdx}, this)">📋 复制全文</button>${speakControlsHtml}<span class="assistant-char-meta">${charMetaText}</span></div>`;
  }

  function renderDocPreviewSpeechControlsHtml(docKey, hostId, inDrawer = false) {
    const cleanDocKey = String(docKey || '').trim();
    const isSpeakingDoc =
      Boolean(cleanDocKey) &&
      activeSpeechState.playing &&
      activeSpeechState.msgIdx === PREVIEW_SPEECH_MSG_IDX &&
      activeSpeechState.sessionId === cleanDocKey;
    const innerHtml = isSpeakingDoc
      ? `<button type="button" class="icon-pill-btn md-preview-speak-btn speaking" onclick="stopAssistantSpeech()">⏹ 停止</button>` +
      (activeSpeechState.hasDistinctSummary
        ? `<button type="button" class="icon-pill-btn md-preview-speak-sub" onclick="switchAssistantSpeechMode(${PREVIEW_SPEECH_MSG_IDX})" title="切换重点摘要 / 完整去噪">${activeSpeechState.mode === 'concise' ? '⚡ 重点' : '📖 全文'}</button>`
        : '') +
      `<button type="button" class="icon-pill-btn md-preview-speak-sub" onclick="cycleAssistantSpeechRate(${PREVIEW_SPEECH_MSG_IDX})" title="切换播报倍速">${activeSpeechState.rate}x</button>`
      : `<button type="button" class="icon-pill-btn md-preview-speak-btn" onclick="toggleSpeakFilePreview('${escJsStr(hostId)}', ${inDrawer ? 'true' : 'false'})">🔊 播报</button>`;
    return `<span class="md-preview-speak-group" data-md-speak-group="1" data-md-speak-key="${esc(cleanDocKey)}" data-md-speak-host="${esc(hostId)}" data-md-speak-drawer="${inDrawer ? '1' : '0'}">${innerHtml}</span>`;
  }

  function syncSpeechFooterDom() {
    if (!documentRef) return;
    const textsMap = getLastRenderedAssistantTexts() || {};
    documentRef.querySelectorAll('.assistant-copy-footer[data-footer-msg-idx]').forEach(el => {
      const mIdx = Number(el.getAttribute('data-footer-msg-idx'));
      const sessId = el.getAttribute('data-footer-session-id') || getActiveSessionId() || '';
      const rawText = String(textsMap?.[mIdx] || '').trim();
      if (!rawText) return;
      const tmp = documentRef.createElement('div');
      tmp.innerHTML = renderAssistantFooterHtml(sessId, mIdx, rawText);
      const nextEl = tmp.firstElementChild;
      if (!nextEl) return;
      if (getLangPref() === 'en') {
        applyLangToDom(nextEl, 'en');
      }
      el.replaceWith(nextEl);
    });
    documentRef.querySelectorAll('[data-md-speak-group="1"]').forEach(el => {
      const dKey = el.getAttribute('data-md-speak-key') || '';
      const hId = el.getAttribute('data-md-speak-host') || '';
      const inDrawer = el.getAttribute('data-md-speak-drawer') === '1';
      const tmp = documentRef.createElement('div');
      tmp.innerHTML = renderDocPreviewSpeechControlsHtml(dKey, hId, inDrawer);
      const nextEl = tmp.firstElementChild;
      if (!nextEl) return;
      if (getLangPref() === 'en') {
        applyLangToDom(nextEl, 'en');
      }
      el.replaceWith(nextEl);
    });
    getTriageCtrl()?.onSpeechStateChanged?.();
  }

  function stopAssistantSpeech() {
    activeSpeechState.runId += 1;
    const wasPlaying = activeSpeechState.playing;
    activeSpeechState.playing = false;
    activeSpeechState.usingCloudTts = false;
    activeSpeechState.sessionId = '';
    activeSpeechState.msgIdx = -1;
    activeSpeechState.rawSourceText = '';
    activeSpeechState.fullSpokenText = '';
    activeSpeechState.segmentBaseOffset = 0;
    activeSpeechState.segmentStartedAt = 0;
    activeSpeechState.boundaryCharOffset = -1;
    activeSpeechState.boundaryUpdatedAt = 0;
    releaseSpeechRuntimeHandles();
    try {
      windowRef?.__dshVoiceByokStopSpeak?.();
    } catch { }
    try {
      if (windowRef?.speechSynthesis && (windowRef.speechSynthesis.speaking || windowRef.speechSynthesis.pending || windowRef.speechSynthesis.paused)) {
        windowRef.speechSynthesis.cancel();
      }
    } catch { }
    if (wasPlaying) {
      syncSpeechFooterDom();
    }
  }

  function startAssistantSpeech(
    msgIdx,
    { startOffset = 0, _recoveryDepth = 0, rawTextOverride = '', sessionIdOverride = '' } = {},
  ) {
    const UtteranceCtor = windowRef?.SpeechSynthesisUtterance || (typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null);
    if (!windowRef || !windowRef.speechSynthesis || !UtteranceCtor) {
      showToast('⚠️ 当前浏览器暂不支持系统语音播报');
      return;
    }
    const textsMap = getLastRenderedAssistantTexts() || {};
    const isSpecialSpeechIdx = msgIdx === TRIAGE_SPEECH_MSG_IDX || msgIdx === PREVIEW_SPEECH_MSG_IDX;
    const effectiveSessionId =
      sessionIdOverride ||
      (isSpecialSpeechIdx ? activeSpeechState.sessionId : (getActiveSessionId() || ''));
    const rawText = String(
      rawTextOverride ||
      (isSpecialSpeechIdx ? activeSpeechState.rawSourceText : textsMap?.[msgIdx]) ||
      '',
    ).trim();
    if (!rawText) {
      showToast('⚠️ 暂无可播报的回复内容');
      return;
    }

    if (isVoiceRecording()) {
      stopVoiceInput();
    }

    const prepared = prepareSpeechScript(rawText);
    const fullSpokenText = (activeSpeechState.mode === 'concise' && prepared.hasDistinctSummary)
      ? prepared.conciseText
      : prepared.fullText;
    if (!fullSpokenText) {
      showToast('⚠️ 暂无可播报的回复内容');
      return;
    }

    const effectiveOffset = startOffset > 0
      ? snapToCleanSpeechOffset(fullSpokenText, startOffset)
      : 0;
    const remainingText = effectiveOffset > 0 && effectiveOffset < fullSpokenText.length
      ? fullSpokenText.slice(effectiveOffset)
      : fullSpokenText;
    const actualBaseOffset = (effectiveOffset > 0 && effectiveOffset < fullSpokenText.length) ? effectiveOffset : 0;

    const myRunId = ++activeSpeechState.runId;
    releaseSpeechRuntimeHandles();

    try { windowRef.__dshVoiceByokStopSpeak?.(); } catch { }
    try {
      if (windowRef.speechSynthesis && (windowRef.speechSynthesis.speaking || windowRef.speechSynthesis.pending || windowRef.speechSynthesis.paused)) {
        windowRef.speechSynthesis.cancel();
      }
    } catch { }

    const startNativeBrowserSpeechNow = () => {
      if (activeSpeechState.runId !== myRunId) return;
      const synth = windowRef.speechSynthesis;
      const wasSynthBusy = Boolean(synth.speaking || synth.pending || synth.paused);
      if (wasSynthBusy) {
        try {
          synth.cancel();
        } catch { }
      }

      const nowMs = now();
      activeSpeechState.playing = true;
      activeSpeechState.usingCloudTts = false;
      activeSpeechState.sessionId = effectiveSessionId;
      activeSpeechState.msgIdx = msgIdx;
      activeSpeechState.rawSourceText = rawText;
      activeSpeechState.hasDistinctSummary = prepared.hasDistinctSummary;
      activeSpeechState.fullSpokenText = fullSpokenText;
      activeSpeechState.docLang = prepared.docLang;
      activeSpeechState.segmentBaseOffset = actualBaseOffset;
      activeSpeechState.segmentStartedAt = nowMs;
      activeSpeechState.segmentRate = activeSpeechState.rate;
      activeSpeechState.boundaryCharOffset = -1;
      activeSpeechState.boundaryUpdatedAt = 0;
      syncSpeechFooterDom();
      void acquireSpeechWakeLock(myRunId);

      const voices = synth.getVoices() || [];
      const chosenVoice = pickBestBrowserVoice(voices, prepared.docLang);
      const ua = navigatorRef?.userAgent || '';
      const isAppleWebKit = isIosDevice() || (/AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua));
      const chunks = splitIntoContinuousBrowserChunks(remainingText, isAppleWebKit);

      let runningChunkOffset = actualBaseOffset;
      const chunkDescriptors = chunks.map(chunkText => {
        const posInFull = fullSpokenText.indexOf(chunkText, runningChunkOffset);
        const resolvedChunkBase = posInFull >= 0 ? posInFull : runningChunkOffset;
        runningChunkOffset = resolvedChunkBase + chunkText.length;
        return { text: chunkText, baseOffset: resolvedChunkBase };
      });

      let currentChunkIdx = -1;
      let currentAdvanceFn = null;
      let lastChunkStartAt = now();
      let lastSynthBusyAt = now();
      let errorSkipCount = 0;

      const finishSpeechPlayback = () => {
        if (activeSpeechState.runId !== myRunId) return;
        activeSpeechState.playing = false;
        activeSpeechState.sessionId = '';
        activeSpeechState.msgIdx = -1;
        activeSpeechState.rawSourceText = '';
        releaseSpeechRuntimeHandles();
        syncSpeechFooterDom();
      };

      const findNextSentenceOffset = fromCharOffset => {
        const tail = fullSpokenText.slice(Math.max(0, fromCharOffset));
        const m = /[。！？.!?\n]+\s*/.exec(tail);
        if (!m) return -1;
        const candidate = Math.max(0, fromCharOffset) + m.index + m[0].length;
        return candidate < fullSpokenText.length - 2 ? candidate : -1;
      };

      const speakChunkAt = idx => {
        if (activeSpeechState.runId !== myRunId || !activeSpeechState.playing) return;
        if (idx >= chunkDescriptors.length) {
          finishSpeechPlayback();
          return;
        }

        currentChunkIdx = idx;
        const desc = chunkDescriptors[idx];
        const chunkNow = now();
        lastChunkStartAt = chunkNow;
        lastSynthBusyAt = chunkNow;
        activeSpeechState.segmentBaseOffset = desc.baseOffset;
        activeSpeechState.segmentStartedAt = chunkNow;
        activeSpeechState.segmentRate = activeSpeechState.rate;
        activeSpeechState.boundaryCharOffset = desc.baseOffset;
        activeSpeechState.boundaryUpdatedAt = chunkNow;

        const u = new UtteranceCtor(desc.text);
        activeSpeechState.pinnedUtterances.push(u);
        windowRef.__dshPinnedUtterances = activeSpeechState.pinnedUtterances;

        u.lang = chosenVoice?.lang || (prepared.docLang === 'en' ? 'en-US' : 'zh-CN');
        if (chosenVoice) {
          u.voice = chosenVoice;
        }
        u.rate = activeSpeechState.rate;

        let settled = false;
        const unpinUtterance = () => {
          const pos = activeSpeechState.pinnedUtterances.indexOf(u);
          if (pos >= 0) activeSpeechState.pinnedUtterances.splice(pos, 1);
        };
        const advanceToNext = () => {
          if (settled || activeSpeechState.runId !== myRunId) return;
          settled = true;
          currentAdvanceFn = null;
          unpinUtterance();
          if (idx + 1 < chunkDescriptors.length) {
            speakChunkAt(idx + 1);
          } else {
            finishSpeechPlayback();
          }
        };
        currentAdvanceFn = advanceToNext;

        u.onstart = () => {
          if (activeSpeechState.runId !== myRunId) return;
          const t = now();
          lastChunkStartAt = t;
          lastSynthBusyAt = t;
          activeSpeechState.segmentStartedAt = t;
        };
        u.onboundary = ev => {
          if (activeSpeechState.runId !== myRunId) return;
          const t = now();
          lastSynthBusyAt = t;
          if (ev && typeof ev.charIndex === 'number' && ev.charIndex >= 0) {
            activeSpeechState.boundaryCharOffset = desc.baseOffset + ev.charIndex;
            activeSpeechState.boundaryUpdatedAt = t;
          }
        };
        u.onend = () => {
          advanceToNext();
        };
        u.onerror = ev => {
          if (settled || activeSpeechState.runId !== myRunId) return;
          settled = true;
          currentAdvanceFn = null;
          unpinUtterance();
          const errCode = String(ev?.error || '').toLowerCase();
          if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
            finishSpeechPlayback();
            return;
          }
          if (errorSkipCount < 3 && idx + 1 < chunkDescriptors.length) {
            errorSkipCount += 1;
            speakChunkAt(idx + 1);
            return;
          }
          if (_recoveryDepth < 2 && chunkDescriptors.length === 1) {
            const approxOffset = computeSpeechResumeOffset({
              fullText: fullSpokenText,
              docLang: prepared.docLang,
              segmentBaseOffset: activeSpeechState.segmentBaseOffset,
              segmentStartedAt: activeSpeechState.segmentStartedAt,
              segmentRate: activeSpeechState.segmentRate,
              boundaryCharOffset: activeSpeechState.boundaryCharOffset,
              boundaryUpdatedAt: activeSpeechState.boundaryUpdatedAt,
              nowMs: now(),
            });
            const nextSentenceOffset = findNextSentenceOffset(Math.max(approxOffset, desc.baseOffset + 6));
            if (nextSentenceOffset > desc.baseOffset) {
              startAssistantSpeech(msgIdx, {
                startOffset: nextSentenceOffset,
                _recoveryDepth: _recoveryDepth + 1,
                rawTextOverride: rawText,
                sessionIdOverride: effectiveSessionId,
              });
              return;
            }
          }
          finishSpeechPlayback();
        };

        try {
          if (synth.paused) synth.resume();
        } catch { }
        synth.speak(u);
      };

      activeSpeechState.watchdogTimer = setInterval(() => {
        if (activeSpeechState.runId !== myRunId || !activeSpeechState.playing) {
          clearInterval(activeSpeechState.watchdogTimer);
          activeSpeechState.watchdogTimer = null;
          return;
        }
        try {
          if (synth.paused) {
            synth.resume();
          }
          if (synth.speaking || synth.pending) {
            lastSynthBusyAt = now();
            return;
          }
          if (currentChunkIdx >= 0 && now() - Math.max(lastChunkStartAt, lastSynthBusyAt) > 1600) {
            if (typeof currentAdvanceFn === 'function') {
              currentAdvanceFn();
            } else {
              finishSpeechPlayback();
            }
          }
        } catch { }
      }, 900);

      if (wasSynthBusy && isAppleWebKit) {
        activeSpeechState.handoffTimer = setTimeout(() => {
          activeSpeechState.handoffTimer = null;
          speakChunkAt(0);
        }, 30);
      } else {
        speakChunkAt(0);
      }
    };

    const launchCloudChatTts = () => {
      const nowMs = now();
      activeSpeechState.playing = true;
      activeSpeechState.usingCloudTts = true;
      activeSpeechState.sessionId = effectiveSessionId;
      activeSpeechState.msgIdx = msgIdx;
      activeSpeechState.rawSourceText = rawText;
      activeSpeechState.hasDistinctSummary = prepared.hasDistinctSummary;
      activeSpeechState.fullSpokenText = fullSpokenText;
      activeSpeechState.docLang = prepared.docLang;
      activeSpeechState.segmentBaseOffset = actualBaseOffset;
      activeSpeechState.segmentStartedAt = nowMs;
      activeSpeechState.segmentRate = activeSpeechState.rate;
      activeSpeechState.boundaryCharOffset = -1;
      activeSpeechState.boundaryUpdatedAt = 0;
      syncSpeechFooterDom();
      void acquireSpeechWakeLock(myRunId);
      void windowRef.__dshVoiceByokSpeak(
        remainingText,
        () => {
          if (activeSpeechState.runId !== myRunId) return;
          activeSpeechState.playing = false;
          activeSpeechState.usingCloudTts = false;
          activeSpeechState.sessionId = '';
          activeSpeechState.msgIdx = -1;
          activeSpeechState.rawSourceText = '';
          releaseSpeechRuntimeHandles();
          syncSpeechFooterDom();
        },
        { rate: activeSpeechState.rate },
      );
    };

    const hasCloudChatTtsConfigured = () => {
      if (typeof windowRef.__dshVoiceByokSpeak !== 'function') return false;
      if (typeof windowRef.__dshVoiceByokCanSpeak === 'function') {
        return Boolean(windowRef.__dshVoiceByokCanSpeak());
      }
      const cfg = windowRef.__dshVoiceConfig;
      const t = String(cfg?.prefs?.chatTtsTarget || '');
      return t.startsWith('cred:') || Boolean(cfg?.prefs?.useByokForChatTts);
    };

    if (hasCloudChatTtsConfigured()) {
      launchCloudChatTts();
      return;
    }

    if (!windowRef.__dshVoiceConfig && typeof windowRef.__dshRefreshVoiceConfig === 'function') {
      activeSpeechState.playing = true;
      activeSpeechState.sessionId = effectiveSessionId;
      activeSpeechState.msgIdx = msgIdx;
      syncSpeechFooterDom();
      void Promise.race([
        Promise.resolve(windowRef.__dshRefreshVoiceConfig()).catch(() => null),
        new Promise(resolve => setTimeout(resolve, 2500)),
      ]).then(() => {
        if (activeSpeechState.runId !== myRunId) return;
        if (hasCloudChatTtsConfigured()) {
          launchCloudChatTts();
        } else {
          startNativeBrowserSpeechNow();
        }
      });
      return;
    }

    startNativeBrowserSpeechNow();
  }

  function toggleSpeakAssistantReply(msgIdx) {
    if (
      activeSpeechState.playing &&
      activeSpeechState.sessionId === (getActiveSessionId() || '') &&
      activeSpeechState.msgIdx === msgIdx
    ) {
      stopAssistantSpeech();
      return;
    }
    startAssistantSpeech(msgIdx, { startOffset: 0 });
  }

  function switchAssistantSpeechMode(msgIdx) {
    activeSpeechState.mode = activeSpeechState.mode === 'concise' ? 'full' : 'concise';
    try {
      storage?.setItem('dsh_tts_mode_v2', activeSpeechState.mode);
    } catch { }
    if (activeSpeechState.playing && activeSpeechState.msgIdx === msgIdx) {
      startAssistantSpeech(msgIdx, { startOffset: 0 });
    } else {
      syncSpeechFooterDom();
    }
  }

  function toggleSpeakDocPreview(docKey, rawText) {
    const cleanDocKey = String(docKey || '').trim();
    if (
      cleanDocKey &&
      activeSpeechState.playing &&
      activeSpeechState.msgIdx === PREVIEW_SPEECH_MSG_IDX &&
      activeSpeechState.sessionId === cleanDocKey
    ) {
      stopAssistantSpeech();
      return;
    }
    const cleanText = String(rawText || '').trim();
    if (!cleanText) {
      showToast('⚠️ 暂无可播报的文档内容');
      return;
    }
    startAssistantSpeech(PREVIEW_SPEECH_MSG_IDX, {
      startOffset: 0,
      rawTextOverride: cleanText,
      sessionIdOverride: cleanDocKey || 'doc:preview',
    });
  }

  function stopDocPreviewSpeechIfActive() {
    if (activeSpeechState.playing && activeSpeechState.msgIdx === PREVIEW_SPEECH_MSG_IDX) {
      stopAssistantSpeech();
    }
  }

  function cycleAssistantSpeechRate(msgIdx) {
    const prevRate = activeSpeechState.rate;
    const isSpecialSpeechIdx = msgIdx === TRIAGE_SPEECH_MSG_IDX || msgIdx === PREVIEW_SPEECH_MSG_IDX;
    const isCurrentlySpeakingThis =
      activeSpeechState.playing &&
      activeSpeechState.msgIdx === msgIdx &&
      (isSpecialSpeechIdx || activeSpeechState.sessionId === (getActiveSessionId() || ''));
    const resumeOffset = isCurrentlySpeakingThis
      ? computeSpeechResumeOffset({
        fullText: activeSpeechState.fullSpokenText,
        docLang: activeSpeechState.docLang,
        segmentBaseOffset: activeSpeechState.segmentBaseOffset,
        segmentStartedAt: activeSpeechState.segmentStartedAt,
        segmentRate: prevRate,
        boundaryCharOffset: activeSpeechState.boundaryCharOffset,
        boundaryUpdatedAt: activeSpeechState.boundaryUpdatedAt,
        nowMs: now(),
      })
      : 0;

    const curIdx = SPEECH_RATES.indexOf(prevRate);
    activeSpeechState.rate = SPEECH_RATES[(curIdx + 1) % SPEECH_RATES.length];
    try {
      storage?.setItem('dsh_tts_rate', String(activeSpeechState.rate));
    } catch { }
    if (isCurrentlySpeakingThis) {
      if (
        activeSpeechState.usingCloudTts &&
        typeof windowRef?.__dshVoiceByokSetRate === 'function' &&
        windowRef.__dshVoiceByokSetRate(activeSpeechState.rate)
      ) {
        activeSpeechState.segmentBaseOffset = resumeOffset;
        activeSpeechState.segmentStartedAt = now();
        activeSpeechState.segmentRate = activeSpeechState.rate;
        syncSpeechFooterDom();
      } else {
        startAssistantSpeech(msgIdx, { startOffset: resumeOffset });
      }
    } else {
      syncSpeechFooterDom();
    }
  }

  return {
    activeSpeechState,
    releaseSpeechRuntimeHandles,
    acquireSpeechWakeLock,
    renderAssistantFooterHtml,
    renderDocPreviewSpeechControlsHtml,
    syncSpeechFooterDom,
    stopAssistantSpeech,
    startAssistantSpeech,
    toggleSpeakAssistantReply,
    toggleSpeakDocPreview,
    stopDocPreviewSpeechIfActive,
    switchAssistantSpeechMode,
    cycleAssistantSpeechRate,
  };
}
