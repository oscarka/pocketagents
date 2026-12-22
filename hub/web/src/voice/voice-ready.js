// Lightweight, zero-dependency cold-boot readiness check for whether cloud AI voice is configured.
// Single source of truth shared by BottomTabs.tsx (entry bundle) and provider-routing.js (lazy chunk)
// so BottomTabs never pulls the 62 KB provider-routing.js into the entry bundle AND never drifts.

function extractHostFromUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    return new URL(s).hostname || '';
  } catch {
    return s.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0] || '';
  }
}

function isCredentialRealtimeCapable(cred) {
  if (!cred) return false;
  if (cred.provider === 'dashscope') return true;
  if (cred.provider === 'openai_compat') {
    if (extractHostFromUrl(cred.baseUrl).toLowerCase() === 'api.openai.com') return true;
    return Array.isArray(cred.models) && cred.models.some(m => m && m.kind === 'realtime');
  }
  return false;
}

function resolveStageCred(stageCfg, credentials = []) {
  if (!stageCfg || !stageCfg.provider || stageCfg.provider === 'native') return null;
  const list = Array.isArray(credentials) ? credentials : [];
  if (stageCfg.credId) {
    const exact = list.find(c => c.id === stageCfg.credId);
    if (exact) return exact;
  }
  const active = list.find(c => c.provider === stageCfg.provider && c.active);
  if (active) return active;
  return list.find(c => c.provider === stageCfg.provider) || null;
}

function hasUsableCredentialSecret(cred) {
  if (!cred || cred.enabled === false) return false;
  if (cred.hasApiKey === false && cred.hasAccessToken === false) return false;
  if (cred.hasApiKey || (cred.hasAppId && cred.hasAccessToken) || cred.hasAccessToken) return true;
  if (cred.apiKey || cred.accessToken) return true;
  const hasExplicitFlags = 'hasApiKey' in cred || 'hasAccessToken' in cred || 'apiKey' in cred || 'accessToken' in cred;
  return !hasExplicitFlags;
}

/**
 * Returns true only when the user has a complete, enabled cloud AI voice setup backing the
 * active mode/profile (so bottom center tab upgrades from classic "Files" to the AI Command Orb).
 */
export function hasReadyCloudVoiceConfig(voiceCfg) {
  if (!voiceCfg || typeof voiceCfg !== 'object') return false;
  const creds = (Array.isArray(voiceCfg.credentials) ? voiceCfg.credentials : []).filter(hasUsableCredentialSecret);
  if (creds.length === 0) return false;

  const prefs = voiceCfg.prefs || {};
  const mode = String(prefs.voiceMode || 'pipeline').toLowerCase();
  if (mode === 'realtime') {
    const rtCred = (prefs.realtimeCredId && creds.find(c => c.id === prefs.realtimeCredId && isCredentialRealtimeCapable(c)))
      || creds.find(c => isCredentialRealtimeCapable(c))
      || null;
    return Boolean(rtCred);
  }

  const prof = voiceCfg.activeProfile || null;
  if (!prof || prof.id === 'native') return false;
  let hasResolvedCloudStage = false;
  for (const st of [prof.stt, prof.brain, prof.tts]) {
    if (!st || !st.provider || st.provider === 'native') continue;
    const resolved = resolveStageCred(st, creds);
    if (!resolved) {
      return false;
    }
    hasResolvedCloudStage = true;
  }
  return hasResolvedCloudStage;
}
