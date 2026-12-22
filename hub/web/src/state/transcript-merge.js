export const LEGACY_TRUNCATION_LENGTHS = new Set([160, 280, 320, 600, 2000, 2400]);
export const EARLIER_TRUNCATION_LENGTHS = new Set([160, 320, 600, 1400, 2000, 2400, 8000]);

export function getLastAssistantTextLen(transcript) {
  if (!Array.isArray(transcript)) return 0;
  for (let i = transcript.length - 1; i >= 0; i -= 1) {
    const m = transcript[i];
    if (m && m.role === 'assistant' && typeof m.text === 'string') {
      return m.text.length;
    }
  }
  return 0;
}

export function getTotalTranscriptTextLen(transcript) {
  if (!Array.isArray(transcript)) return 0;
  let sum = 0;
  for (let i = 0; i < transcript.length; i += 1) {
    const m = transcript[i];
    if (m && typeof m.text === 'string') {
      sum += m.text.length;
    }
  }
  return sum;
}

export function isLikelyTruncatedReplyText(transcript) {
  const len = getLastAssistantTextLen(transcript);
  return LEGACY_TRUNCATION_LENGTHS.has(len);
}

export function hasTruncatedEarlierTurnText(transcript) {
  if (!Array.isArray(transcript) || transcript.length < 2) return false;
  let lastAsstIdx = -1;
  for (let i = transcript.length - 1; i >= 0; i -= 1) {
    const m = transcript[i];
    if (m && m.role === 'assistant' && typeof m.text === 'string') {
      lastAsstIdx = i;
      break;
    }
  }
  if (lastAsstIdx <= 0) return false;
  for (let i = 0; i < lastAsstIdx; i += 1) {
    const m = transcript[i];
    if (m && m.role === 'assistant' && typeof m.text === 'string' && EARLIER_TRUNCATION_LENGTHS.has(m.text.length)) {
      return true;
    }
  }
  return false;
}

function msgHeadSig(m) {
  if (!m || typeof m !== 'object') return '';
  return `${m.role || ''}:${String(m.text || '').slice(0, 80)}`;
}

function sameOrTruncatedMessage(richMsg, wireMsg) {
  if (!richMsg || !wireMsg || richMsg.role !== wireMsg.role) return false;
  const richTxt = String(richMsg.text || '');
  const wireTxt = String(wireMsg.text || '');
  if (richTxt === wireTxt) return true;
  if (!richTxt || !wireTxt) return false;
  const probeLen = Math.min(wireTxt.length, 80);
  if (richTxt.length >= wireTxt.length && probeLen >= 20 && richTxt.startsWith(wireTxt.slice(0, probeLen))) {
    return true;
  }
  const revProbeLen = Math.min(richTxt.length, 80);
  if (wireTxt.length > richTxt.length && revProbeLen >= 20 && wireTxt.startsWith(richTxt.slice(0, revProbeLen))) {
    return true;
  }
  return false;
}

export function areTranscriptTailsCompatible(richTr, wireTr) {
  const safeRich = Array.isArray(richTr) ? richTr : [];
  const safeWire = Array.isArray(wireTr) ? wireTr : [];
  if (safeWire.length === 0) return true;
  if (safeRich.length === 0) return false;
  const richLast = safeRich[safeRich.length - 1];
  const wireLast = safeWire[safeWire.length - 1];
  if (sameOrTruncatedMessage(richLast, wireLast)) return true;
  const wireLastSig = msgHeadSig(wireLast);
  if (wireLastSig && safeRich.some(m => msgHeadSig(m) === wireLastSig)) return true;
  return false;
}

export function preferRicherMessage(richMsg, wireMsg) {
  if (!richMsg || !wireMsg || richMsg.role !== wireMsg.role) return wireMsg;
  const richTxt = String(richMsg.text || '');
  const wireTxt = String(wireMsg.text || '');
  const samePrefixTruncated =
    richTxt.length > wireTxt.length &&
    wireTxt.length >= 60 &&
    richTxt.startsWith(wireTxt.slice(0, Math.min(wireTxt.length, 120)));
  const sameText = richTxt === wireTxt;
  if (!samePrefixTruncated && !sameText) return wireMsg;

  const richThinking = typeof richMsg.thinking === 'string' ? richMsg.thinking : '';
  const wireThinking = typeof wireMsg.thinking === 'string' ? wireMsg.thinking : '';
  const richTools = Array.isArray(richMsg.tools) ? richMsg.tools : [];
  const wireTools = Array.isArray(wireMsg.tools) ? wireMsg.tools : [];
  const richArtifacts = Array.isArray(richMsg.artifacts) ? richMsg.artifacts : [];
  const wireArtifacts = Array.isArray(wireMsg.artifacts) ? wireMsg.artifacts : [];

  return {
    ...wireMsg,
    text: samePrefixTruncated ? richTxt : wireMsg.text,
    ...(richThinking.length > wireThinking.length ? { thinking: richMsg.thinking } : {}),
    ...(richTools.length > wireTools.length ? { tools: richMsg.tools } : {}),
    ...(richArtifacts.length > wireArtifacts.length ? { artifacts: richMsg.artifacts } : {}),
  };
}

export function findTranscriptOverlapIndex(richTr, incomingTr) {
  if (!Array.isArray(richTr) || !Array.isArray(incomingTr) || incomingTr.length === 0) return -1;
  for (let i = richTr.length - 1; i >= 0; i -= 1) {
    if (!sameOrTruncatedMessage(richTr[i], incomingTr[0])) continue;
    if (incomingTr.length > 1) {
      if (i + 1 < richTr.length && sameOrTruncatedMessage(richTr[i + 1], incomingTr[1])) {
        return i;
      }
      continue;
    }
    return i;
  }
  return -1;
}

export function mergeRicherTranscript(richTr, wireTr, { sameRev = false, isRunning = false } = {}) {
  const safeRich = Array.isArray(richTr) ? richTr : [];
  const safeWire = Array.isArray(wireTr) ? wireTr : [];
  if (safeRich.length === 0) return [...safeWire];
  if (safeWire.length === 0) return [...safeRich];

  const richLastLen = getLastAssistantTextLen(safeRich);
  const wireLastLen = getLastAssistantTextLen(safeWire);
  const richTotalLen = getTotalTranscriptTextLen(safeRich);
  const wireTotalLen = getTotalTranscriptTextLen(safeWire);
  const lastMsgMatches = sameOrTruncatedMessage(
    safeRich[safeRich.length - 1],
    safeWire[safeWire.length - 1],
  );
  const tailsCompatible = areTranscriptTailsCompatible(safeRich, safeWire);

  // When the latest message itself matches (or is a longer full version of the truncated wire tail)
  // and the session is settled, keep the fuller hydrated/expanded snapshot directly so synthetic
  // 2-message lite previews (`[lastUser, truncatedLastAsst]`) cannot drop intermediate turns or revert text.
  if (
    !isRunning &&
    (lastMsgMatches || (sameRev && tailsCompatible)) &&
    safeRich.length >= safeWire.length &&
    richLastLen >= wireLastLen &&
    richTotalLen >= wireTotalLen
  ) {
    return [...safeRich];
  }

  const matchIdx = findTranscriptOverlapIndex(safeRich, safeWire);
  if (matchIdx >= 0 && matchIdx + safeWire.length >= safeRich.length) {
    const mergedTail = safeWire.map((wm, offset) => preferRicherMessage(safeRich[matchIdx + offset], wm));
    return [...safeRich.slice(0, matchIdx), ...mergedTail];
  }

  const lastRich = safeRich[safeRich.length - 1];
  const lastRichSig = lastRich ? msgHeadSig(lastRich) : '';
  const tailIdxInWire = lastRich
    ? safeWire.findIndex(m => m && msgHeadSig(m) === lastRichSig)
    : -1;
  if (tailIdxInWire >= 0) {
    const mergedAnchor = preferRicherMessage(lastRich, safeWire[tailIdxInWire]);
    return [...safeRich.slice(0, -1), mergedAnchor, ...safeWire.slice(tailIdxInWire + 1)];
  }

  if (sameRev && tailsCompatible && safeRich.length > safeWire.length) {
    const extraCount = Math.max(0, safeRich.length - safeWire.length);
    const mergedTail = safeWire.map((wm, offset) => preferRicherMessage(safeRich[extraCount + offset], wm));
    return [...safeRich.slice(0, extraCount), ...mergedTail];
  }

  if (safeRich.length === safeWire.length && (richLastLen > wireLastLen || richTotalLen > wireTotalLen)) {
    return safeWire.map((wm, idx) => preferRicherMessage(safeRich[idx], wm));
  }

  return [...safeWire];
}

export function shouldKeepHydratedTranscript(hydratedWire, rawWireTranscript, task = {}) {
  if (!hydratedWire || !Array.isArray(hydratedWire.transcript) || hydratedWire.transcript.length === 0) {
    return false;
  }
  const safeWire = Array.isArray(rawWireTranscript) ? rawWireTranscript : [];
  if (safeWire.length > 0) {
    const tailsCompatible = areTranscriptTailsCompatible(hydratedWire.transcript, safeWire);
    const hasOverlap = tailsCompatible || findTranscriptOverlapIndex(hydratedWire.transcript, safeWire) >= 0;
    const lastRich = hydratedWire.transcript[hydratedWire.transcript.length - 1];
    const lastRichSig = lastRich ? msgHeadSig(lastRich) : '';
    const hasTailAnchorInWire = Boolean(lastRichSig && safeWire.some(m => msgHeadSig(m) === lastRichSig));
    if (!hasOverlap && !hasTailAnchorInWire) {
      return false;
    }
  }
  const hydratedLen = hydratedWire.transcript.length;
  const wireLen = safeWire.length;
  const hydratedLastLen = getLastAssistantTextLen(hydratedWire.transcript);
  const wireLastLen = getLastAssistantTextLen(safeWire);
  const hydratedTotalLen = getTotalTranscriptTextLen(hydratedWire.transcript);
  const wireTotalLen = getTotalTranscriptTextLen(safeWire);
  const hasRicherContent =
    hydratedLen > wireLen ||
    (hydratedLen === wireLen && (hydratedLastLen >= wireLastLen || hydratedTotalLen > wireTotalLen));
  if (!hasRicherContent) return false;

  const isRunning = task?.status === 'running' || task?.status === 'approval';
  const sameRev =
    !task?.sessionRev ||
    !hydratedWire.sessionRev ||
    hydratedWire.sessionRev === task.sessionRev;
  if (sameRev) return true;
  if (
    !isRunning &&
    (
      Boolean(task?.wireTruncated) ||
      Boolean(task?.historyTextTruncated) ||
      isLikelyTruncatedReplyText(safeWire) ||
      hasTruncatedEarlierTurnText(safeWire)
    )
  ) {
    return true;
  }
  return false;
}
