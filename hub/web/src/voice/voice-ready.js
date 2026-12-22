// Lightweight cold-boot check for whether cloud AI voice is configured.
// Kept dependency-free so BottomTabs.tsx never pulls the 62 KB provider-routing.js into the entry chunk.

function hasUsableSecret(cred) {
  if (!cred || cred.enabled === false) return false;
  return Boolean(
    cred.hasApiKey
    || cred.hasAppToken
    || cred.apiKey
    || cred.appToken
    || cred.accessToken
    || (cred.apiKeyMasked && String(cred.apiKeyMasked).trim())
    || (cred.appTokenMasked && String(cred.appTokenMasked).trim())
  );
}

function isRealtimeCapable(cred) {
  if (!hasUsableSecret(cred)) return false;
  const prov = String(cred.provider || '').toLowerCase();
  if (prov === 'openai_compat' || prov === 'openai' || prov === 'gemini' || prov === 'dashscope') {
    if (Array.isArray(cred.models) && cred.models.length > 0) {
      return cred.models.some(m => m && (m.kind === 'realtime' || /realtime|omni/i.test(String(m.model || ''))));
    }
    return prov === 'openai_compat' || prov === 'openai' || prov === 'dashscope';
  }
  return false;
}

function resolveStageHasCred(stage, creds) {
  if (!stage || !stage.provider || stage.provider === 'native') return false;
  if (stage.credId) {
    return creds.some(c => c.id === stage.credId);
  }
  return creds.some(c => c.provider === stage.provider);
}

export function hasReadyCloudVoiceConfig(voiceCfg) {
  if (!voiceCfg || typeof voiceCfg !== 'object') return false;
  const creds = (Array.isArray(voiceCfg.credentials) ? voiceCfg.credentials : []).filter(hasUsableSecret);
  if (creds.length === 0) return false;

  const prefs = voiceCfg.prefs || {};
  const mode = String(prefs.voiceMode || 'pipeline').toLowerCase();
  if (mode === 'realtime') {
    const rtCred = (prefs.realtimeCredId && creds.find(c => c.id === prefs.realtimeCredId && isRealtimeCapable(c)))
      || creds.find(c => isRealtimeCapable(c))
      || null;
    return Boolean(rtCred);
  }

  const prof = voiceCfg.activeProfile || null;
  if (!prof || prof.id === 'native') return false;
  let hasResolvedCloudStage = false;
  for (const st of [prof.stt, prof.brain, prof.tts]) {
    if (!st || !st.provider || st.provider === 'native') continue;
    if (!resolveStageHasCred(st, creds)) {
      return false;
    }
    hasResolvedCloudStage = true;
  }
  return hasResolvedCloudStage;
}
