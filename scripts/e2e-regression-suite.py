#!/usr/bin/env python3
"""
PocketAgents L3 Headless Playwright 8-Scenario E2E Regression Suite.
Runs completely isolated against a local ephemeral Hub (never touches live production or Mac daemon).
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB_SCRIPT = os.path.join(ROOT, "scripts", "e2e-regression-hub.mjs")
TOKEN = "e2e-refactor-token-123456"

CJK_SCAN_JS = """(rootSel) => {
  const root = rootSel ? document.querySelector(rootSel) : document.body;
  if (!root) return ['ROOT_MISSING:' + rootSel];
  const leaks = [];
  const cjk = /[\\u4e00-\\u9fff]/;
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return true;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    // Ignore elements slid off-screen inside closed overlays (transform: translateX/Y)
    if (rect.right <= 0 || rect.left >= window.innerWidth || rect.bottom <= 0 || rect.top >= window.innerHeight * 3) return false;
    return true;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  let node = walker.nextNode();
  while (node) {
    const p = node.parentElement;
    if (p && !['SCRIPT', 'STYLE'].includes(p.tagName) && isVisible(p)) {
      const txt = (node.nodeValue || '').trim();
      if (txt && cjk.test(txt) && txt !== '🌐 中文') {
        leaks.push('TEXT: ' + txt);
      }
    }
    node = walker.nextNode();
  }
  root.querySelectorAll('[placeholder], [title], [aria-label], input, textarea, select option').forEach(el => {
    if (!isVisible(el) && el.tagName !== 'OPTION') return;
    if (el.hasAttribute('data-lang-toggle')) return;
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(attr);
      if (v && cjk.test(v)) leaks.push(attr.toUpperCase() + ': ' + v);
    }
  });
  return Array.from(new Set(leaks));
}"""


def post_json(url):
    req = urllib.request.Request(url, method="POST", data=b"{}", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_session_titles(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.session-row')).map(row => {
        const titleEl = row.querySelector('.row-title, .session-title') || row;
        return {
            text: (titleEl.textContent || '').trim(),
            pinned: row.classList.contains('pinned') || (row.textContent || '').includes('📌')
        };
    })""")


def main():
    env = os.environ.copy()
    env["NODE_USE_SYSTEM_CA"] = "0"
    env["E2E_TOKEN"] = TOKEN

    proc = subprocess.Popen(
        ["node", HUB_SCRIPT],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        cwd=ROOT,
        env=env,
    )

    base_url = ""
    start = time.time()
    while time.time() - start < 15:
        line = proc.stdout.readline()
        if line and "E2E_HUB_READY" in line:
            base_url = line.strip().split()[-1]
            break
        if proc.poll() is not None:
            raise RuntimeError(f"E2E hub exited early: {proc.stderr.read()}")

    if not base_url:
        proc.terminate()
        raise RuntimeError("Timed out waiting for E2E hub")

    console_errors = []
    passed = []

    def attach_error_listeners(page, tag):
        page.on("pageerror", lambda err: console_errors.append(f"[{tag}] PAGEERROR: {err}"))
        page.on(
            "console",
            lambda msg: console_errors.append(f"[{tag}] CONSOLE_ERR: {msg.text}")
            if msg.type == "error" and "favicon" not in msg.text.lower()
            else None,
        )

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, channel="chrome")

            # ==================================================================
            # Scenario 1 & 2: 0ms Snapshot Cache Ghost Pin Purge + Anti-Jitter Sort
            # ==================================================================
            ctx1 = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme="light")
            page = ctx1.new_page()
            attach_error_listeners(page, "S1-S7")
            now_ms = int(time.time() * 1000)
            cached_snapshot = {
                "cachedAt": now_ms,
                "activeHostId": "mac-air",
                "sessionPinState": {
                    "sess-pin-1": {"pinned": True, "updatedAt": now_ms - 10000},
                    "sess-pin-2": {"pinned": True, "updatedAt": now_ms - 20000},
                    "sess-pin-3": {"pinned": True, "updatedAt": now_ms - 30000},
                    "sess-manual-c": {"pinned": False, "updatedAt": now_ms - 5000},
                },
                "sessionReadState": {},
                "hosts": [
                    {
                        "hostId": "mac-air",
                        "hostName": "MacBook Air",
                        "online": True,
                        "activelyConnected": True,
                        "lastSeen": now_ms,
                        "bridgeState": {
                            "tasks": [
                                {"id": "sess-pin-1", "title": "minihealth邀请码测试平台", "project": "mini-health", "status": "running", "pinned": True, "harness": "antigravity-ide", "lastUserInputAt": now_ms - 120000, "updatedAt": now_ms - 5000, "transcript": [{"role": "user", "text": "x"}]},
                                {"id": "sess-pin-2", "title": "PocketAgents 架构重构", "project": "pocketagents", "status": "running", "pinned": True, "harness": "antigravity-ide", "lastUserInputAt": now_ms - 300000, "updatedAt": now_ms - 4000, "transcript": [{"role": "user", "text": "x"}]},
                                {"id": "sess-pin-3", "title": "2400字截断自愈会话", "project": "mini-health", "status": "idle", "pinned": True, "harness": "antigravity-ide", "updatedAt": now_ms - 18000000, "transcript": [{"role": "user", "text": "x"}]},
                                {"id": "sess-manual-c", "title": "新版产品文案与发布排期", "project": "creator-launch", "status": "idle", "pinned": False, "harness": "codex", "updatedAt": now_ms - 120000, "transcript": [{"role": "user", "text": "x"}]},
                            ],
                            "approvals": [],
                        },
                    }
                ],
            }
            page.add_init_script(f"""
                localStorage.setItem('dsh_hub_token', '{TOKEN}');
                localStorage.setItem('dsh_lang', 'zh');
                localStorage.setItem('dsh_step6_qr_dismissed', '1');
                localStorage.setItem('dsh_pinned_v4', JSON.stringify({{"sess-manual-c": true, "sess-pin-1": true}}));
                localStorage.setItem('dsh_hub_state_cache_v1', {json.dumps(json.dumps(cached_snapshot))});
            """)
            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector(".session-row", timeout=10000)
            page.wait_for_timeout(450)

            rows_s1 = get_session_titles(page)
            all_titles_s1 = [r["text"] for r in rows_s1]
            assert any("minihealth邀请码测试平台" in t for t in all_titles_s1), f"S1 missing pinned session: {all_titles_s1}"
            manual_row_s1 = next((r for r in rows_s1 if "新版产品文案与发布排期" in r["text"]), None)
            assert manual_row_s1 and not manual_row_s1["pinned"], f"S1 ghost pin resurrected on sess-manual-c: {manual_row_s1}"
            pinned_local = page.evaluate("() => JSON.parse(localStorage.getItem('dsh_pinned_v4') || '{}')")
            assert "sess-manual-c" not in pinned_local, f"S1 failed to purge ghost pin from dsh_pinned_v4: {pinned_local}"
            passed.append("S1: 0ms snapshot cache & ghost pin reconciliation")

            # Scenario 2: Anti-jitter concurrent running sort
            idx1_before = next(i for i, r in enumerate(rows_s1) if "minihealth邀请码测试平台" in r["text"])
            idx2_before = next(i for i, r in enumerate(rows_s1) if "PocketAgents 架构重构" in r["text"])
            assert idx1_before < idx2_before, f"S2 expected pin-1 above pin-2 initially: {all_titles_s1}"

            post_json(base_url + "/_e2e/tick-running")
            page.evaluate("() => window.fetchState({ silent: true, forceFresh: true })")
            page.wait_for_timeout(350)
            rows_s2_tick = get_session_titles(page)
            idx1_after = next(i for i, r in enumerate(rows_s2_tick) if "minihealth邀请码测试平台" in r["text"])
            idx2_after = next(i for i, r in enumerate(rows_s2_tick) if "PocketAgents 架构重构" in r["text"])
            assert idx1_after < idx2_after, f"S2 running updatedAt tick caused leapfrogging! {[r['text'] for r in rows_s2_tick]}"

            # Enter & exit a chat -> pin stability check
            page.locator(".session-row", has_text="minihealth邀请码测试平台").click()
            page.wait_for_selector("#chatFullscreen.open", timeout=6000)
            page.wait_for_timeout(200)
            page.locator("#chatFullscreen .back-btn").click()
            page.wait_for_timeout(250)
            rows_after_exit = get_session_titles(page)
            idx1_exit = next(i for i, r in enumerate(rows_after_exit) if "minihealth邀请码测试平台" in r["text"])
            idx2_exit = next(i for i, r in enumerate(rows_after_exit) if "PocketAgents 架构重构" in r["text"])
            assert idx1_exit < idx2_exit, "S2 exiting chat caused pin order shift!"

            # Conclude pin-2 -> should promote above pin-1 on real conclusion
            post_json(base_url + "/_e2e/conclude-pin-2")
            page.evaluate("() => window.fetchState({ silent: true, forceFresh: true })")
            page.wait_for_timeout(350)
            rows_s2_conc = get_session_titles(page)
            idx1_conc = next(i for i, r in enumerate(rows_s2_conc) if "minihealth邀请码测试平台" in r["text"])
            idx2_conc = next(i for i, r in enumerate(rows_s2_conc) if "PocketAgents 架构重构" in r["text"])
            assert idx2_conc < idx1_conc, f"S2 concluded pinned session should promote above running pinned session: {[r['text'] for r in rows_s2_conc]}"
            passed.append("S2: anti-jitter concurrent running sort & conclusion promotion")

            # ==================================================================
            # Scenario 3: 2400-Char Auto Host Hydration + Reading Bookmark & Return Banner
            # ==================================================================
            page.locator(".session-row", has_text="2400字截断自愈会话").click()
            page.wait_for_selector("#chatFullscreen.open", timeout=6000)
            # Wait for automatic host load_full_transcript hydration (~450ms)
            page.wait_for_function(
                """() => {
                    const meta = document.querySelector('.assistant-char-meta');
                    if (!meta) return false;
                    const m = (meta.textContent || '').match(/(\\d+)/);
                    return m && Number(m[1]) > 4500;
                }""",
                timeout=6000,
            )
            page.locator("#chatFullscreen .back-btn").click()
            page.wait_for_timeout(250)

            # Long report mid-read -> inline approval jump -> settle -> return to scrollTop
            page.locator(".session-row", has_text="长报告架构复盘与语音延迟排查").click()
            page.wait_for_selector("#chatFullscreen.open", timeout=6000)
            page.wait_for_timeout(300)
            page.evaluate("""() => {
                const box = document.getElementById('chatMessages');
                box.scrollTop = 320;
                box.dispatchEvent(new Event('scroll'));
            }""")
            page.wait_for_timeout(200)
            assert page.locator("#chatSwitchAlert").is_visible(), "S3 inline approval bar must appear"
            page.locator("#chatSwitchAlert .chat-alert-btn.inspect").click()
            page.wait_for_timeout(300)
            assert page.locator("#chatReturnBanner").is_visible(), "S3 return banner must appear after jumping to approval"
            page.evaluate("window.sendApprovalDecision('mac-air', 'AGY-901', true, 1, 'sess-approval-b')")
            page.wait_for_timeout(300)
            assert page.locator("#chatReturnBanner.settled").count() == 1, "S3 return banner must settle after approve"
            page.locator("#chatReturnBanner .chat-return-btn").click()
            page.wait_for_timeout(400)
            restored_top = page.evaluate("document.getElementById('chatMessages').scrollTop")
            assert abs(restored_top - 320) <= 30, f"S3 expected scrollTop ~320, got {restored_top}"

            # Scenario 6 (while inside long report): Changed Files Drawer + File Preview + Export Sheet
            page.evaluate("window.openChangedFilesDrawer('sess-long-report')")
            page.wait_for_selector("#inChatFileSheet.open", timeout=5000)
            page.wait_for_timeout(200)
            assert "README.md" in page.locator("#inChatFileBody").inner_text(), "S6 changed files drawer missing README.md"
            # Preview README.md via real file click handler (hits Hub FS hot cache)
            page.evaluate("window.clickRealFileEntry('mac-air', 'sess-long-report', '/Users/cc/deepseekharness-remote', 'README.md', false, true)")
            page.wait_for_function("() => (document.getElementById('inChatFileBody')?.textContent || '').includes('PocketAgents Architecture')", timeout=5000)
            page.evaluate("window.openFileExportSheet('mac-air', true)")
            page.wait_for_selector("#fileExportSheet.open", timeout=4000)
            page.wait_for_timeout(150)
            page.evaluate("window.closeSheet('fileExportSheet')")
            page.wait_for_timeout(150)
            page.evaluate("window.closeSheet('inChatFileSheet')")
            page.wait_for_timeout(200)
            passed.append("S6: changed files drawer, file preview & export sheet")

            # Exit long report -> verify auto reading bookmark badge
            page.locator("#chatFullscreen .back-btn").click()
            page.wait_for_timeout(300)
            assert "📖 待续读" in page.locator(".session-row", has_text="长报告架构复盘与语音延迟排查").inner_text(), "S3 missing auto reading badge"
            passed.append("S3: 2400-char auto hydration, reading bookmark & approval return")

            # ==================================================================
            # Scenario 4: Optimistic Send & Outbox Survival
            # ==================================================================
            page.locator(".session-row", has_text="新版产品文案与发布排期").click()
            page.wait_for_selector("#chatFullscreen.open", timeout=6000)
            page.wait_for_timeout(200)
            page.fill("#globalPromptInput", "E2E 验证乐观发送不丢消息")
            page.evaluate("window.sendPromptToActiveSession()")
            page.wait_for_timeout(300)
            chat_html = page.locator("#chatMessages").inner_text()
            assert "E2E 验证乐观发送不丢消息" in chat_html, "S4 optimistic user bubble missing after send"
            page.locator("#chatFullscreen .back-btn").click()
            page.wait_for_timeout(200)
            passed.append("S4: optimistic send & composer outbox lifecycle")

            # ==================================================================
            # Scenario 5: Session Action Sheet & Model Picker + New Task (S7)
            # ==================================================================
            page.locator(".session-row", has_text="新版产品文案与发布排期").locator(".row-more-btn").click()
            page.wait_for_selector("#taskActionSheet.open", timeout=4000)
            page.locator("#actionSheetBody .action-item", has_text="标为待读").click()
            page.wait_for_timeout(250)
            assert "📌 待读" in page.locator(".session-row", has_text="新版产品文案与发布排期").inner_text()

            page.evaluate("window.openNewTaskSheet()")
            page.wait_for_selector("#newTaskSheet.open", timeout=4000)
            page.wait_for_timeout(200)
            page.evaluate("window.openNewTaskProjectPickerSheet()")
            page.wait_for_selector("#newTaskProjectPickerSheet.open", timeout=4000)
            page.wait_for_timeout(200)
            page.evaluate("window.closeSheet('newTaskProjectPickerSheet')")
            page.wait_for_timeout(150)
            page.evaluate("window.closeSheet('newTaskSheet')")
            page.wait_for_timeout(150)
            passed.append("S7: new task sheet & project picker workflow")
            ctx1.close()

            # Desktop Split Layout Verification (part of S5)
            ctx_desk = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, color_scheme="light")
            page_desk = ctx_desk.new_page()
            attach_error_listeners(page_desk, "S5-DESKTOP")
            page_desk.add_init_script(f"localStorage.setItem('dsh_hub_token', '{TOKEN}'); localStorage.setItem('dsh_lang', 'zh'); localStorage.setItem('dsh_step6_qr_dismissed', '1');")
            page_desk.goto(base_url, wait_until="domcontentloaded")
            page_desk.wait_for_selector(".session-row", timeout=10000)
            page_desk.wait_for_timeout(350)
            page_desk.locator(".session-row", has_text="新版产品文案与发布排期").click()
            page_desk.wait_for_timeout(300)
            assert "新版产品文案与发布排期" in page_desk.locator("#chatTitle").inner_text()
            ctx_desk.close()
            passed.append("S5: action sheet & desktop split layout (1280x800)")

            # ==================================================================
            # Scenario 8: English Mode Settings, AI Model Library, Voice & Walk (0 CJK Leaks)
            # ==================================================================
            ctx_en = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme="light", locale="en-US")
            page_en = ctx_en.new_page()
            attach_error_listeners(page_en, "S8-EN")
            page_en.add_init_script(f"localStorage.setItem('dsh_hub_token', '{TOKEN}'); localStorage.setItem('dsh_lang_pref', 'en'); localStorage.setItem('dsh_step6_qr_dismissed', '1');")
            page_en.goto(base_url + "/?lang=en", wait_until="domcontentloaded")
            page_en.wait_for_selector("#tab-settings", timeout=10000)
            page_en.wait_for_timeout(350)

            page_en.click("#tab-settings")
            page_en.wait_for_selector('[data-settings-row="ai_models"]', timeout=8000)
            page_en.wait_for_timeout(250)
            en_leaks = {}
            en_leaks["settings_home"] = page_en.evaluate(CJK_SCAN_JS, None)

            page_en.click('[data-settings-row="ai_models"]')
            page_en.wait_for_selector("#aiModelsPoolView", timeout=8000)
            page_en.wait_for_timeout(250)
            en_leaks["ai_models"] = page_en.evaluate(CJK_SCAN_JS, "#voiceLabSheet")

            page_en.click("#vpQuickPresetSelect")
            page_en.wait_for_selector("#vpQuickPresetGrid", timeout=5000)
            page_en.wait_for_timeout(200)
            en_leaks["provider_picker"] = page_en.evaluate(CJK_SCAN_JS, "#voiceLabSheet")
            page_en.click("#voiceLabSheet .vp-nav-close")
            page_en.wait_for_timeout(200)

            page_en.click('[data-settings-row="voice"]')
            page_en.wait_for_selector("#voiceLabSheet", timeout=8000)
            page_en.wait_for_timeout(250)
            en_leaks["voice_center"] = page_en.evaluate(CJK_SCAN_JS, "#voiceLabSheet")
            if page_en.locator("#vpOpenWalkModeBtn").count() > 0:
                page_en.click("#vpOpenWalkModeBtn")
                page_en.wait_for_selector("#walkModeOverlay", timeout=8000)
                page_en.wait_for_timeout(250)
                en_leaks["walk_mode"] = page_en.evaluate(CJK_SCAN_JS, "#walkModeOverlay")
            ctx_en.close()

            bad_leaks = {k: v for k, v in en_leaks.items() if v}
            assert not bad_leaks, f"S8 EN CJK leaks detected: {json.dumps(bad_leaks, ensure_ascii=False)}"
            passed.append("S8: EN settings, AI model library, voice center & walk mode (0 CJK leaks)")

            browser.close()

        assert not console_errors, "Console/page errors detected:\n  " + "\n  ".join(console_errors)
        for item in passed:
            print(f"✔ {item}")
        print(f"E2E_ALL_PASSED ({len(passed)}/8 scenarios, 0 console/page errors)")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"✖ E2E_FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
