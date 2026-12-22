import { esc, escJsStr, urlBase64ToUint8Array, isIosDevice, isStandaloneApp } from '../utils/format.ts';
import { applyLangToDom, getLangPref } from '../utils/i18n.js';

export function getSubServerKeyBase64Url(sub) {
  try {
    const buf = sub?.options?.applicationServerKey;
    if (!buf) return '';
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

export function createPushAndSecurityController(deps = {}) {
  const {
    getHubState = () => ({ hosts: [] }),
    getCurrentTab = () => 'chats',
    getLangPref = () => 'zh',
    getSettingsPanel = () => null,
    getOrCreateClientDeviceId = () => '',
    detectClientDeviceName = () => '',
    apiFetch = () => Promise.reject(new Error('apiFetch not configured')),
    fetchState = async () => ({ ok: true }),
    invalidateSettingsKey = () => {},
    renderSettingsTab = () => {},
    showToast = () => {},
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    documentRef = typeof document !== 'undefined' ? document : null,
    windowRef = typeof window !== 'undefined' ? window : null,
    navigatorRef = typeof navigator !== 'undefined' ? navigator : null,
    now = () => Date.now(),
  } = deps;

  let cachedPushStatusText = '';
  let cachedPushStatusColor = '';
  let cachedPushDeviceListText = '';
  let lastAutoPushSyncAt = 0;
  let pushAutoSyncInFlight = false;
  let lastPushStatusAt = 0;

  function isHuaweiOrAndroidDevice() {
    const ua = navigatorRef?.userAgent || '';
    return /OpenHarmony|HarmonyOS|HUAWEI|HONOR|HuaweiBrowser|Android/i.test(ua);
  }

  function isPlainHttpLanOrigin() {
    const loc = windowRef?.location;
    if (!loc) return false;
    return loc.protocol === 'http:' && !/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(loc.hostname || '');
  }

  function isNativeIosApnsBridge() {
    return Boolean(windowRef && windowRef.__dshNativePush && windowRef.__dshNativePush.supported);
  }

  async function ensureLocalPushSubscriptionSynced({ forceResubscribe = false } = {}) {
    if (pushAutoSyncInFlight) return null;
    if (!navigatorRef || !('serviceWorker' in navigatorRef) || !windowRef || !('PushManager' in windowRef) || typeof Notification === 'undefined') {
      return null;
    }
    if (Notification.permission !== 'granted') return null;
    pushAutoSyncInFlight = true;
    try {
      const hubState = getHubState();
      await navigatorRef.serviceWorker.register('/sw.js');
      const reg = await navigatorRef.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription().catch(() => null);
      let expectedKey = hubState.vapidPublicKey || '';
      if (!expectedKey) {
        const keyRes = await (await apiFetch('/api/push/vapid-public-key')).json().catch(() => ({}));
        expectedKey = keyRes?.publicKey || '';
      }
      const localKey = sub ? getSubServerKeyBase64Url(sub) : '';
      const keyMismatch = Boolean(sub && expectedKey && localKey && localKey !== expectedKey);
      const serverEmpty = (hubState.pushSubscriptions || []).length === 0;

      if (forceResubscribe || keyMismatch || (!sub && forceResubscribe)) {
        if (sub) await sub.unsubscribe().catch(() => { });
        if (expectedKey) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(expectedKey),
          });
        }
      }
      if (sub && (forceResubscribe || keyMismatch || serverEmpty)) {
        await apiFetch('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            subscription: sub,
            deviceName: isIosDevice() ? 'iPhone 主屏幕 App' : '浏览器 Web Push',
          }),
        });
      }
      return sub;
    } catch {
      return null;
    } finally {
      pushAutoSyncInFlight = false;
    }
  }

  async function syncNativeApnsTokenToHub(info = null) {
    if (!isNativeIosApnsBridge()) return null;
    try {
      const st = info || await windowRef.__dshNativePush.getStatus();
      const token = String(st?.deviceToken || '').trim();
      if (!token || st?.authorizationStatus !== 'authorized') return null;
      const res = await apiFetch('/api/push/apns/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          deviceToken: token,
          deviceName: st?.deviceName || 'iPhone 原生 App (PocketAgents)',
          apnsEnv: st?.apnsEnv || 'sandbox',
          bundleId: st?.bundleId || '',
          appVersion: st?.appVersion || '1.0.0',
        }),
      });
      return await res.json().catch(() => null);
    } catch {
      return null;
    }
  }

  async function refreshPushStatus(manual = false) {
    const statusEl = documentRef?.getElementById('pushLocalStatus');
    const listEl = documentRef?.getElementById('pushDeviceList');
    const summaryBadgeEl = documentRef?.getElementById('settingsPushSummaryBadge');
    if (!statusEl && !summaryBadgeEl) return;
    const hubState = getHubState();
    const subs = hubState.pushSubscriptions || [];
    const apnsDevs = hubState.apnsDevices || [];
    if (listEl) {
      if (!subs.length && !apnsDevs.length) {
        cachedPushDeviceListText = '还没有设备登记推送';
      } else {
        const parts = [];
        if (subs.length) {
          const webList = subs.slice(0, 3).map(sub => sub.deviceName || '网页设备').join('、');
          parts.push(`网页推送 ${subs.length} 台（${webList}${subs.length > 3 ? ' 等' : ''}）`);
        }
        if (apnsDevs.length) {
          const apnsList = apnsDevs.slice(0, 3).map(d => `${d.deviceName || 'iPhone 原生 App'} [${d.apnsEnv === 'production' ? 'Prod' : 'Dev'}]`).join('、');
          parts.push(`iOS 原生 APNs ${apnsDevs.length} 台（${apnsList}${apnsDevs.length > 3 ? ' 等' : ''}）`);
        }
        cachedPushDeviceListText = parts.join(' · ');
      }
      listEl.textContent = cachedPushDeviceListText;
    }
    const applyPushUi = () => {
      if (statusEl) {
        statusEl.textContent = cachedPushStatusText;
        if (cachedPushStatusColor) statusEl.style.color = cachedPushStatusColor;
      }
      getSettingsPanel()?.syncPushSummaryBadge?.(cachedPushStatusText);
      const langPref = getLangPref();
      if (langPref === 'en' && documentRef?.body) applyLangToDom(documentRef.body, langPref);
    };
    if (!manual && cachedPushStatusText && now() - lastPushStatusAt < 10000) {
      applyPushUi();
      return;
    }
    lastPushStatusAt = now();

    if (isNativeIosApnsBridge()) {
      try {
        const st = await windowRef.__dshNativePush.getStatus();
        const auth = String(st?.authorizationStatus || 'notDetermined');
        const token = String(st?.deviceToken || '').trim();
        const apnsConfigured = Boolean(hubState.apnsConfig?.configured);
        if (auth === 'authorized' && token) {
          const alreadyRegistered = apnsDevs.some(d => d.tokenPreview && token.startsWith(d.tokenPreview.slice(0, 8)));
          if ((!alreadyRegistered || manual) && now() - lastAutoPushSyncAt > 15000) {
            lastAutoPushSyncAt = now();
            await syncNativeApnsTokenToHub(st);
          }
          if (apnsConfigured) {
            cachedPushStatusText = '本机 (iOS 原生 App)：✅ 已开启 APNs 锁屏推送';
            cachedPushStatusColor = '#059669';
          } else {
            cachedPushStatusText = '本机 (iOS 原生 App)：🟡 已登记设备令牌（云端待配置 .p8 密钥）';
            cachedPushStatusColor = '#d97706';
          }
        } else if (auth === 'authorized' && !token) {
          cachedPushStatusText = '本机 (iOS 原生 App)：⏳ 已授权通知，点下方「开启推送」刷新 Apple 令牌';
          cachedPushStatusColor = '#d97706';
        } else if (auth === 'denied') {
          cachedPushStatusText = '本机 (iOS 原生 App)：通知权限被拒绝，请到 iPhone「设置 → 通知 → PocketAgents」中允许';
          cachedPushStatusColor = '#dc2626';
        } else {
          cachedPushStatusText = '本机 (iOS 原生 App)：未开启（点下方「开启推送」）';
          cachedPushStatusColor = '#d97706';
        }
        applyPushUi();
        if (manual) showToast('已刷新原生 APNs 推送状态');
      } catch (err) {
        cachedPushStatusText = '本机：状态读取失败（' + ((err && err.message) || err) + '）';
        cachedPushStatusColor = '#dc2626';
        applyPushUi();
      }
      return;
    }

    if (!navigatorRef || !('serviceWorker' in navigatorRef) || !windowRef || !('PushManager' in windowRef) || typeof Notification === 'undefined') {
      const isMember = hubState?.role === 'member';
      if (isPlainHttpLanOrigin()) {
        cachedPushStatusText = isMember
          ? '本机：当前为局域网 http:// 地址，浏览器暂不支持网页推送'
          : '本机：局域网 http:// 地址不支持网页推送（升级 Railway https:// 公网，或华为/安卓用飞书机器人接提醒）';
      } else if (isHuaweiOrAndroidDevice()) {
        cachedPushStatusText = isMember
          ? '本机：华为/安卓浏览器暂不支持标准网页锁屏推送'
          : '本机：华为/安卓浏览器无谷歌推送服务，强烈推荐配飞书机器人（终端跑 npx pocketagents feishu bootstrap 一键扫码搞定）';
      } else {
        cachedPushStatusText = '本机：当前浏览器不支持锁屏推送（iPhone 需从主屏幕 App 打开）';
      }
      cachedPushStatusColor = '#d97706';
      applyPushUi();
      return;
    }
    try {
      const reg = await navigatorRef.serviceWorker.getRegistration();
      let sub = reg ? await reg.pushManager.getSubscription() : null;
      const permission = Notification.permission;
      if (sub && permission === 'granted') {
        const localKey = getSubServerKeyBase64Url(sub);
        const expectedKey = hubState.vapidPublicKey || '';
        if (
          ((expectedKey && localKey && localKey !== expectedKey) || !subs.length) &&
          now() - lastAutoPushSyncAt > 60000
        ) {
          lastAutoPushSyncAt = now();
          const synced = await ensureLocalPushSubscriptionSynced();
          if (synced) sub = synced;
        }
        cachedPushStatusText = '本机：✅ 已开启锁屏推送';
        cachedPushStatusColor = '#059669';
      } else if (sub && permission === 'denied') {
        cachedPushStatusText = '本机：已订阅但通知权限被拒绝，请到「设置 → 通知」中允许';
        cachedPushStatusColor = '#dc2626';
      } else if (permission === 'denied') {
        cachedPushStatusText = '本机：通知权限被拒绝，请到「设置 → 通知 → DSH 远控」中允许';
        cachedPushStatusColor = '#dc2626';
      } else {
        cachedPushStatusText = '本机：未开启（点下方「开启推送」）';
        cachedPushStatusColor = '#d97706';
      }
      applyPushUi();
      if (manual) showToast('已刷新推送状态');
    } catch (err) {
      cachedPushStatusText = '本机：状态读取失败（' + ((err && err.message) || err) + '）';
      cachedPushStatusColor = '#dc2626';
      applyPushUi();
    }
  }

  async function disableIphonePush() {
    if (isNativeIosApnsBridge()) {
      try {
        const st = await windowRef.__dshNativePush.getStatus();
        const token = String(st?.deviceToken || '').trim();
        await windowRef.__dshNativePush.unregister().catch(() => { });
        if (token) {
          await apiFetch('/api/push/apns/unsubscribe', {
            method: 'POST',
            body: JSON.stringify({ deviceToken: token }),
          }).catch(() => { });
        }
        showToast('🔕 已关闭本机原生 App 推送（不影响 Safari 网页推送）');
        setTimeout(fetchState, 300);
        void refreshPushStatus(true);
      } catch (err) {
        showToast('❌ 关闭失败：' + ((err && err.message) || err));
      }
      return;
    }
    try {
      const reg = await navigatorRef?.serviceWorker?.getRegistration?.();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!sub) {
        showToast('本机当前没有开启推送');
        void refreshPushStatus();
        return;
      }
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      try {
        await apiFetch('/api/push/unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        });
      } catch { }
      showToast('🔕 已关闭本机推送');
      setTimeout(fetchState, 300);
      void refreshPushStatus(true);
    } catch (err) {
      showToast('❌ 关闭失败：' + ((err && err.message) || err));
    }
  }

  async function subscribeIphonePush() {
    if (isNativeIosApnsBridge()) {
      try {
        showToast('📲 正在向 Apple 申请原生推送令牌...');
        const regRes = await windowRef.__dshNativePush.register();
        if (!regRes || !regRes.ok) {
          const reason = regRes?.error || (regRes?.authorizationStatus === 'denied'
            ? '通知权限已被拒绝：请到 iPhone「设置 → 通知 → PocketAgents」中允许'
            : '未能获取 Apple 推送令牌，请重试');
          showToast('❌ ' + reason);
          void refreshPushStatus(true);
          return;
        }
        const res = await apiFetch('/api/push/apns/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            deviceToken: regRes.deviceToken,
            deviceName: regRes.deviceName || 'iPhone 原生 App (PocketAgents)',
            apnsEnv: regRes.apnsEnv || 'sandbox',
            bundleId: regRes.bundleId || '',
            appVersion: regRes.appVersion || '1.0.0',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || ('APNs 令牌上报失败 (HTTP ' + res.status + ')'));
        }
        const configured = Boolean(data?.apnsConfig?.configured);
        showToast(
          configured
            ? '📲 已成功开启 iPhone 原生 APNs 锁屏推送！'
            : '✅ 已拿到并登记 iPhone 推送令牌！在云端配置 Apple .p8 密钥后即可发锁屏推送'
        );
        await fetchState({ silent: true, forceFresh: true });
        void refreshPushStatus(true);
      } catch (err) {
        showToast('❌ 开启原生推送失败: ' + ((err && err.message) || err));
      }
      return;
    }
    const isMember = getHubState()?.role === 'member';
    if (!windowRef || !('Notification' in windowRef) || !navigatorRef || !('serviceWorker' in navigatorRef) || !('PushManager' in windowRef)) {
      if (isPlainHttpLanOrigin()) {
        showToast(isMember
          ? '当前为局域网 http:// 地址，浏览器暂不支持锁屏推送'
          : '局域网 http:// 不支持锁屏推送：请升级 Railway https://，华为/安卓推荐配飞书机器人');
      } else if (isHuaweiOrAndroidDevice()) {
        showToast(isMember
          ? '当前华为/安卓浏览器暂不支持标准 Web Push 锁屏推送'
          : '华为/安卓浏览器不支持标准 Web Push：推荐在电脑跑 npx pocketagents feishu bootstrap 扫 1 次码开启飞书双向提醒');
      } else {
        showToast('当前浏览器不支持 Web Push：iPhone 请用 Safari「添加到主屏幕」后从桌面图标打开');
      }
      return;
    }
    if (isIosDevice() && !isStandaloneApp()) {
      showToast('请先用 Safari「分享 → 添加到主屏幕」，再从桌面图标打开本页开启推送');
      return;
    }
    try {
      let perm = Notification.permission;
      if (perm !== 'granted' && typeof Notification.requestPermission === 'function') {
        perm = await Notification.requestPermission();
      }
      if (perm !== 'granted') {
        showToast(perm === 'denied'
          ? (isHuaweiOrAndroidDevice()
            ? '通知权限已被拒绝：请在手机「设置 → 应用 → 浏览器 → 通知」中改为允许'
            : '通知权限已被拒绝：请到 iPhone「设置 → 通知 → DSH 远控」中改为允许')
          : '未获得通知权限，请重试并在弹窗中点「允许」');
        return;
      }
      await navigatorRef.serviceWorker.register('/sw.js');
      const reg = await navigatorRef.serviceWorker.ready;
      const oldSub = await reg.pushManager.getSubscription().catch(() => null);
      if (oldSub) await oldSub.unsubscribe().catch(() => { });
      const keyRes = await (await apiFetch('/api/push/vapid-public-key')).json();
      if (!keyRes || !keyRes.publicKey) throw new Error('服务器未返回 VAPID 公钥');
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
      });
      const res = await apiFetch('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          subscription: sub,
          deviceName: isIosDevice() ? 'iPhone 主屏幕 App' : '浏览器 Web Push',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || ('订阅上报失败 (HTTP ' + res.status + ')'));
      }
      showToast(isIosDevice() ? '📲 已成功开启 iPhone 锁屏推送！' : '📲 已成功开启浏览器锁屏推送！');
      void refreshPushStatus(true);
      setTimeout(fetchState, 300);
    } catch (err) {
      const detail = (err && err.name ? err.name + ': ' : '') + ((err && err.message) || err);
      console.warn('[DSH push] 开启失败', err);
      let hint = '';
      if (/push service|Registration failed|AbortError|network|Failed to fetch/i.test(detail)) {
        hint = isHuaweiOrAndroidDevice()
          ? (isMember
            ? '（华为/安卓国内连不上谷歌 FCM 推送服务）'
            : '（华为/安卓国内连不上谷歌 FCM 推送，推荐改用飞书机器人：终端跑 npx pocketagents feishu bootstrap）')
          : '（连不上推送服务：桌面 Chrome 需能访问 Google FCM，iPhone 请从主屏幕 App 打开）';
      }
      showToast('❌ 开启失败: ' + detail + hint);
    }
  }

  async function sendTestPush() {
    if (isNativeIosApnsBridge()) {
      try {
        await syncNativeApnsTokenToHub();
        const res = await apiFetch('/api/push/apns/test', { method: 'POST', body: JSON.stringify({}) });
        const data = await res.json().catch(() => ({}));
        if (data.configured === false) {
          showToast('🟡 设备令牌已就绪，但云端 Hub 尚未配置 Apple .p8 推送密钥');
          return;
        }
        const total = Number(data.totalDevices || 0);
        const sent = Number(data.sentCount || 0);
        if (!total) {
          showToast('⚠️ 还没有登记原生 App 设备，请先点「开启推送」');
          return;
        }
        if (!sent) {
          const failed = (data.results || []).find(r => r && r.ok === false);
          showToast('⚠️ APNs 测试推送未送达：' + ((failed && (failed.error || failed.reason)) || 'Apple APNs 返回失败'));
          return;
        }
        showToast(`🔔 已发送 Apple 原生 APNs 锁屏通知（${sent}/${total} 台设备）`);
        setTimeout(fetchState, 300);
      } catch (err) {
        showToast('❌ APNs 测试发送失败: ' + ((err && err.message) || err));
      }
      return;
    }
    try {
      await ensureLocalPushSubscriptionSynced();
      let res = await apiFetch('/api/push/test', { method: 'POST', body: JSON.stringify({}) });
      let data = await res.json().catch(() => ({}));
      let total = Number(data.totalSubscriptions || 0);
      let sent = Number(data.sentCount || 0);
      const firstFail = (data.results || []).find(r => r && r.ok === false);
      if (
        (!total || (!sent && firstFail && /VapidPkHashMismatch|403|410|404/i.test(String(firstFail.error || firstFail.status || '')))) &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        const reSub = await ensureLocalPushSubscriptionSynced({ forceResubscribe: true });
        if (reSub) {
          res = await apiFetch('/api/push/test', { method: 'POST', body: JSON.stringify({}) });
          data = await res.json().catch(() => ({}));
          total = Number(data.totalSubscriptions || 0);
          sent = Number(data.sentCount || 0);
        }
      }
      if (!total) {
        showToast('⚠️ 还没有设备订阅推送，请先点「开启推送」');
        return;
      }
      if (!sent) {
        const failed = (data.results || []).find(r => r && r.ok === false);
        showToast('⚠️ 测试推送未送达：' + ((failed && (failed.error || ('HTTP ' + failed.status))) || '推送服务返回失败'));
        return;
      }
      showToast(`🔔 已发送测试锁屏通知（${sent}/${total} 台设备）`);
      setTimeout(fetchState, 300);
    } catch (err) {
      showToast('❌ 发送失败: ' + ((err && err.message) || err));
    }
  }

  let lastAccessApprovalSig = '';

  function renderAccessApprovalBanner() {
    const slot = documentRef?.getElementById('accessApprovalBannerSlot');
    if (!slot) return;
    const ac = getHubState().accessControl || {};
    const pendingLogins = Array.isArray(ac.pendingDeviceLogins) ? ac.pendingDeviceLogins : [];
    const pendingHosts = Array.isArray(ac.pendingHosts) ? ac.pendingHosts : [];
    if (pendingLogins.length === 0 && pendingHosts.length === 0) {
      if (lastAccessApprovalSig !== '' || slot.innerHTML) {
        lastAccessApprovalSig = '';
        if (slot.innerHTML) slot.innerHTML = '';
      }
      return;
    }
    const nextSig = `${pendingLogins.map(r => `${r.id}:${r.verifyCode}`).join(',')}|${pendingHosts.map(h => `${h.hostId}:${h.verifyCode || ''}`).join(',')}`;
    if (nextSig === lastAccessApprovalSig && slot.innerHTML) return;
    lastAccessApprovalSig = nextSig;
    slot.innerHTML = `
      <div style="padding:8px 12px 4px;display:flex;flex-direction:column;gap:8px;">
        ${pendingLogins.map(req => `
          <div style="padding:11px 13px;border-radius:14px;background:var(--red-soft);border:1.5px solid var(--red);display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size:13px;color:var(--red);">🔐 新设备请求访问你的总控台</strong>
              <span style="font-family:var(--mono);font-size:13px;font-weight:800;padding:2px 8px;border-radius:8px;background:var(--surface);color:var(--text);">核对码 ${esc(req.verifyCode)}</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);">
              设备：<strong>${esc(req.name)}</strong> · 来源 IP：<code>${esc(req.ip || 'unknown')}</code>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;" onclick="decideDeviceLoginRequest('${escJsStr(req.id)}', true)">✓ 允许此设备登录</button>
              <button type="button" class="pill-action-btn" style="flex:1;justify-content:center;color:var(--red);" onclick="decideDeviceLoginRequest('${escJsStr(req.id)}', false)">🚫 拒绝</button>
            </div>
          </div>
        `).join('')}
        ${pendingHosts.map(h => `
          <div style="padding:11px 13px;border-radius:14px;background:var(--amber-soft);border:1.5px solid var(--amber);display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:13px;font-weight:800;color:#b45309;">💻 新电脑请求接入总控台</div>
            <div style="font-size:12px;color:var(--text-secondary);">
              电脑：<strong>${esc(h.hostName || h.hostId)}</strong> (${esc(h.platform || 'host')}) · IP：<code>${esc(h.ip || 'unknown')}</code>
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="pill-action-btn primary" style="flex:1;justify-content:center;" onclick="decideHostJoinRequest('${escJsStr(h.hostId)}', true)">✓ 允许此电脑接入</button>
              <button type="button" class="pill-action-btn" style="flex:1;justify-content:center;color:var(--red);" onclick="decideHostJoinRequest('${escJsStr(h.hostId)}', false)">🚫 拒绝并拉黑</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    const lang = getLangPref();
    if (lang === 'en') applyLangToDom(slot, lang);
  }

  async function toggleDeviceApprovalGuard(enable) {
    try {
      const res = await apiFetch('/api/security/device-approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: Boolean(enable),
          deviceId: getOrCreateClientDeviceId(),
          deviceName: detectClientDeviceName(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.deviceToken) {
          try { storage?.setItem('dsh_hub_token', data.deviceToken); } catch { }
        }
        if (data.deviceId) {
          try { storage?.setItem('dsh_client_device_id', data.deviceId); } catch { }
        }
        if (data.accessControl) {
          getHubState().accessControl = data.accessControl;
          invalidateSettingsKey();
          renderSettingsTab();
          renderAccessApprovalBanner();
        }
        showToast(enable ? '🔐 已开启新设备/新电脑手机审批保护（本机已设为信任设备）' : '🔓 已关闭新设备手机审批保护');
      } else {
        showToast('❌ ' + (data?.error || '切换失败'));
      }
    } catch {
      showToast('❌ 网络异常，请重试');
    }
  }

  async function decideDeviceLoginRequest(requestId, allow) {
    try {
      const res = await apiFetch('/api/security/device-login/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, allow: Boolean(allow) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) getHubState().accessControl = data.accessControl;
        renderAccessApprovalBanner();
        if (getCurrentTab() === 'settings') {
          invalidateSettingsKey();
          renderSettingsTab();
        }
        showToast(allow ? '✅ 已允许该设备登录' : '🚫 已拒绝该设备登录请求');
      } else {
        showToast('❌ ' + (data?.error || '审批操作失败'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function decideHostJoinRequest(hostId, allow) {
    try {
      const res = await apiFetch('/api/security/host-join/decide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hostId, allow: Boolean(allow) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) getHubState().accessControl = data.accessControl;
        renderAccessApprovalBanner();
        await fetchState({ forceFresh: true });
        showToast(allow ? '✅ 已允许新电脑接入' : '🚫 已拒绝并吊销该电脑');
      } else {
        showToast('❌ ' + (data?.error || '操作失败'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function revokeTrustedDeviceById(deviceId) {
    try {
      const res = await apiFetch('/api/security/devices/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.accessControl) getHubState().accessControl = data.accessControl;
        invalidateSettingsKey();
        renderSettingsTab();
        showToast('🚫 已踢出该信任设备');
      } else {
        showToast('❌ ' + (data?.error || '无法踢出'));
      }
    } catch {
      showToast('❌ 网络异常');
    }
  }

  async function sendTestSecurityAlert() {
    try {
      const res = await apiFetch('/api/security/test-alert', { method: 'POST', body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.securitySummary) {
          getHubState().securitySummary = data.securitySummary;
          invalidateSettingsKey();
          renderSettingsTab();
        }
        showToast('🚨 已触发安全告警演练并推送至已订阅手机');
      } else {
        showToast('❌ ' + (data?.error || '安全告警测试失败'));
      }
    } catch {
      showToast('❌ 网络异常，无法触发安全告警测试');
    }
  }

  async function clearSecurityAlerts() {
    try {
      const res = await apiFetch('/api/security/clear', { method: 'POST', body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        getHubState().securitySummary = data.securitySummary || { total24h: 0, high24h: 0, uniqueIps24h: 0, recentEvents: [] };
        invalidateSettingsKey();
        renderSettingsTab();
        showToast('🧹 已清空安全拦截日志');
      }
    } catch {
      showToast('❌ 清空失败，请重试');
    }
  }

  return {
    getCachedPushStatusText: () => cachedPushStatusText,
    getCachedPushStatusColor: () => cachedPushStatusColor,
    getCachedPushDeviceListText: () => cachedPushDeviceListText,
    isNativeIosApnsBridge,
    ensureLocalPushSubscriptionSynced,
    syncNativeApnsTokenToHub,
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
  };
}
