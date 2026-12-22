// Authenticated Hub HTTP client, device-approval login polling, and token lock state.
// Extracted from controller.js (Wave 2) with explicit dependency injection so it can be
// unit-tested cleanly in Node without DOM globals.

export function createAuthClient(deps = {}) {
  const {
    isDemoMode = false,
    getDemoSandbox = () => null,
    closeSSE = () => {},
    fetchState = async () => ({ ok: false }),
    connectSSE = () => {},
    setConnectionBanner = () => {},
    onAuthCleared = null,
    showToast = () => {},
    fetchImpl = (...args) => globalThis.fetch(...args),
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
  } = deps;

  let authLockConfirmed = false;
  let pendingAuthPollTimer = null;

  function readStorage(key) {
    try { return storage ? storage.getItem(key) : null; } catch { return null; }
  }
  function writeStorage(key, val) {
    try { if (storage) storage.setItem(key, val); } catch { }
  }
  function removeStorage(key) {
    try { if (storage) storage.removeItem(key); } catch { }
  }
  function toggleAuthOverlay(show) {
    const el = documentRef?.getElementById?.('authOverlay');
    if (!el || !el.classList) return;
    const hasContains = typeof el.classList.contains === 'function';
    if (show) {
      if (!hasContains || !el.classList.contains('show')) el.classList.add('show');
    } else if (!hasContains || el.classList.contains('show')) {
      el.classList.remove('show');
    }
  }

  function getToken() {
    if (isDemoMode) return '';
    return readStorage('dsh_hub_token') || '';
  }

  function authHeaders(extra = {}) {
    const tk = getToken();
    const h = { 'content-type': 'application/json', ...extra };
    if (tk) {
      h['authorization'] = 'Bearer ' + tk;
      h['x-hub-token'] = tk;
    }
    return h;
  }

  function getOrCreateClientDeviceId() {
    try {
      let id = readStorage('dsh_client_device_id') || '';
      if (!id) {
        id = 'web_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        writeStorage('dsh_client_device_id', id);
      }
      return id;
    } catch {
      return 'web_ephemeral';
    }
  }

  function detectClientDeviceName() {
    const ua = navigatorRef?.userAgent || '';
    if (/iPhone/i.test(ua)) return 'iPhone Safari';
    if (/iPad/i.test(ua)) return 'iPad Safari';
    if (/OpenHarmony|HarmonyOS/i.test(ua)) return /HuaweiBrowser/i.test(ua) ? '华为鸿蒙浏览器' : '华为鸿蒙手机';
    if (/HUAWEI|HONOR|HuaweiBrowser/i.test(ua)) return '华为手机';
    if (/Android/i.test(ua)) return 'Android 手机';
    if (/Macintosh/i.test(ua)) return /Chrome/i.test(ua) ? 'Mac Chrome' : 'Mac Safari';
    if (/Windows/i.test(ua)) return 'Windows 浏览器';
    return '浏览器设备';
  }

  function cancelPendingAuthWait() {
    if (pendingAuthPollTimer) {
      clearInterval(pendingAuthPollTimer);
      pendingAuthPollTimer = null;
    }
    const box = documentRef?.getElementById?.('authPendingBox');
    if (box) box.style.display = 'none';
  }

  function startPendingAuthPolling(requestId, verifyCode) {
    cancelPendingAuthWait();
    const box = documentRef?.getElementById?.('authPendingBox');
    const codeEl = documentRef?.getElementById?.('authPendingCode');
    const hintEl = documentRef?.getElementById?.('authPendingHint');
    if (codeEl) codeEl.textContent = String(verifyCode || '');
    if (hintEl) hintEl.textContent = '已向你的信任手机发送通知，请核对上方 6 位码后在手机点击「允许登录」';
    if (box) box.style.display = 'block';

    pendingAuthPollTimer = setInterval(async () => {
      try {
        const r = await fetchImpl(`/api/auth/device-request/${encodeURIComponent(requestId)}`);
        const d = await r.json().catch(() => ({}));
        if (d.status === 'approved' && d.token) {
          cancelPendingAuthWait();
          authLockConfirmed = false;
          writeStorage('dsh_hub_token', d.token);
          if (d.deviceId) writeStorage('dsh_client_device_id', d.deviceId);
          toggleAuthOverlay(false);
          showToast('🔓 手机已批准此设备登录');
          await fetchState({ forceFresh: true });
          connectSSE();
        } else if (d.status === 'rejected') {
          cancelPendingAuthWait();
          showToast('🚫 已在信任手机上拒绝本次登录请求');
        } else if (d.status === 'expired' || r.status === 410) {
          cancelPendingAuthWait();
          showToast('⏱️ 登录审批已超时，请重新输入密码发起');
        }
      } catch { }
    }, 2000);
  }

  async function verifyCandidateToken(candidateToken, timeoutMs = 25000) {
    const canAbort = typeof AbortController === 'function';
    const ctrl = canAbort ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch { } }, timeoutMs) : null;
    try {
      const headers = { 'content-type': 'application/json' };
      const tk = String(candidateToken ?? '').trim();
      if (tk) {
        headers['authorization'] = 'Bearer ' + tk;
        headers['x-hub-token'] = tk;
      }
      const res = await fetchImpl('/api/auth/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deviceId: getOrCreateClientDeviceId(),
          deviceName: detectClientDeviceName(),
        }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 202 && data?.pendingApproval) {
        return {
          ok: false,
          pendingApproval: true,
          requestId: data.requestId,
          verifyCode: data.verifyCode,
          expiresAt: data.expiresAt,
          error: data.error,
        };
      }
      if (res.status === 401) {
        return { ok: false, unauthorized: true };
      }
      if (res.status === 403 && data?.code === 'MEMBER_DISABLED') {
        return { ok: false, unauthorized: true, disabled: true, error: data.error || '该共享访问权限已被管理员暂停' };
      }
      if (res.ok && data?.ok) {
        return {
          ok: true,
          role: data.role || 'admin',
          member: data.member || null,
          authRequired: Boolean(data.authRequired),
          deviceToken: data.deviceToken || '',
          deviceId: data.deviceId || '',
        };
      }
      return { ok: false, unauthorized: false, error: data?.error || `HTTP ${res.status}` };
    } catch (err) {
      const msg = err && err.name === 'AbortError' ? '连接超时，请检查网络后重试' : (err?.message || '网络异常');
      return { ok: false, unauthorized: false, error: msg };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function apiFetch(path, options = {}) {
    const demoSandbox = getDemoSandbox();
    if (isDemoMode && demoSandbox) {
      authLockConfirmed = false;
      toggleAuthOverlay(false);
      return demoSandbox.handleApiFetch(path, options);
    }
    const sentToken = getToken();
    const res = await fetchImpl(path, {
      ...options,
      headers: authHeaders(options.headers || {}),
    });
    if (res.status === 401 || res.status === 403) {
      let errCode = '';
      if (res.status === 403) {
        const cloned = typeof res.clone === 'function' ? res.clone() : res;
        const errData = await cloned.json().catch(() => ({}));
        errCode = String(errData?.code || '');
      }
      if (res.status === 401 || errCode === 'DEVICE_APPROVAL_REQUIRED' || errCode === 'MEMBER_DISABLED') {
        if (getToken() !== sentToken) {
          throw new Error('Superseded');
        }
        authLockConfirmed = true;
        removeStorage('dsh_hub_state_cache_v1');
        try { onAuthCleared?.(); } catch { }
        closeSSE();
        toggleAuthOverlay(true);
        throw new Error('Unauthorized');
      }
    }
    authLockConfirmed = false;
    toggleAuthOverlay(false);
    return res;
  }

  async function apiFetchWithTimeout(path, options = {}, timeoutMs = 10000) {
    const canAbort = typeof AbortController === 'function';
    const ctrl = canAbort ? new AbortController() : null;
    const timer = ctrl
      ? setTimeout(() => {
        try { ctrl.abort(); } catch { }
      }, timeoutMs)
      : null;
    try {
      return await apiFetch(path, {
        cache: 'no-store',
        ...options,
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function submitAuthLogin() {
    const inputEl = documentRef?.getElementById?.('authTokenInput');
    const raw = String(inputEl?.value || '').trim();
    if (!raw) return;
    cancelPendingAuthWait();
    const btnEl = documentRef?.querySelector?.('#authOverlay button.primary-block-btn');
    const origBtnText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = '⏳ 正在验证解锁...';
    }
    try {
      // 如果输入的是 6 位配对码，先尝试配对交换
      if (/^[A-Z0-9]{6}$/i.test(raw)) {
        try {
          const exRes = await fetchImpl('/api/pairing/exchange', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              code: raw.toUpperCase(),
              deviceId: getOrCreateClientDeviceId(),
              deviceName: detectClientDeviceName(),
            }),
          });
          const exData = await exRes.json().catch(() => ({}));
          if (exRes.ok && exData.token) {
            authLockConfirmed = false;
            removeStorage('dsh_hub_state_cache_v1');
            try { onAuthCleared?.(); } catch { }
            writeStorage('dsh_hub_token', exData.token);
            if (exData.deviceId) writeStorage('dsh_client_device_id', exData.deviceId);
            toggleAuthOverlay(false);
            showToast(exData.role === 'member' && exData.member?.name ? `🔓 欢迎 ${exData.member.name}，正在进入专属空间...` : '🔓 配对解锁成功，正在加载数据...');
            const paired = await fetchState({ forceFresh: true });
            if (!paired.ok && !paired.superseded) {
              setConnectionBanner(true);
              showToast('⚠️ 已解锁，正在同步数据，请稍候…');
            }
            connectSSE();
            return;
          }
          if (exRes.status === 429) {
            showToast('❌ ' + (exData.error || '尝试次数过多，请稍后再试'));
            return;
          }
        } catch { }
      }

      // 先走轻量 /api/auth/verify（几十字节）快速验密，支持新设备手机审批流
      const check = await verifyCandidateToken(raw, 25000);
      if (check.pendingApproval && check.requestId) {
        authLockConfirmed = true;
        toggleAuthOverlay(true);
        showToast('🔐 已推送到信任手机，请在手机上点击批准');
        startPendingAuthPolling(check.requestId, check.verifyCode);
        return;
      }
      if (!check.ok) {
        if (check.unauthorized) {
          removeStorage('dsh_hub_token');
          removeStorage('dsh_hub_state_cache_v1');
          try { onAuthCleared?.(); } catch { }
          authLockConfirmed = true;
          showToast(check.disabled ? ('⏸ ' + (check.error || '该共享权限已被暂停')) : '❌ 访问密码或配对码不正确，请重试');
          toggleAuthOverlay(true);
          try { inputEl.select(); } catch { }
        } else {
          showToast('❌ 无法连接总控台：' + (check.error || '网络异常'));
        }
        return;
      }

      authLockConfirmed = false;
      removeStorage('dsh_hub_state_cache_v1');
      try { onAuthCleared?.(); } catch { }
      // 优先保存设备专属签名令牌 dev_...，避免长期在浏览器保存主密码
      writeStorage('dsh_hub_token', check.deviceToken || raw);
      if (check.deviceId) writeStorage('dsh_client_device_id', check.deviceId);
      toggleAuthOverlay(false);
      showToast(check.role === 'member' && check.member?.name ? `🔓 欢迎 ${check.member.name}` : '🔓 解锁成功');
      const state = await fetchState({ forceFresh: true });
      connectSSE();
      if (!state.ok && !state.superseded) {
        if (state.unauthorized) {
          removeStorage('dsh_hub_token');
          removeStorage('dsh_hub_state_cache_v1');
          try { onAuthCleared?.(); } catch { }
          authLockConfirmed = true;
          showToast('❌ 访问密码校验已失效，请重新输入');
          toggleAuthOverlay(true);
        } else {
          setConnectionBanner(true);
        }
      }
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origBtnText;
      }
    }
  }

  function lockAndLogout() {
    removeStorage('dsh_hub_token');
    removeStorage('dsh_hub_state_cache_v1');
    try { onAuthCleared?.(); } catch { }
    authLockConfirmed = true;
    closeSSE();
    toggleAuthOverlay(true);
    showToast('🔒 已锁定当前浏览器');
  }

  return {
    getToken,
    authHeaders,
    isAuthLockConfirmed: () => authLockConfirmed,
    setAuthLockConfirmed: val => { authLockConfirmed = Boolean(val); },
    getOrCreateClientDeviceId,
    detectClientDeviceName,
    cancelPendingAuthWait,
    startPendingAuthPolling,
    verifyCandidateToken,
    apiFetch,
    apiFetchWithTimeout,
    submitAuthLogin,
    lockAndLogout,
  };
}
