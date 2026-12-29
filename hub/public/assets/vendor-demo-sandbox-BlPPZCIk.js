var e=`npx pocketagents`,t=`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Mobile Checkout · Live Metrics Preview</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; padding: 18px; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  .eyebrow { font-size: 11px; text-transform: uppercase; letter-spacing: 1.4px; color: #38bdf8; font-weight: 700; }
  h1 { margin: 6px 0 10px; font-size: 20px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .kpi { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 10px; }
  .kpi .v { font-size: 20px; font-weight: 800; color: #34d399; }
  .kpi .l { font-size: 11px; color: #94a3b8; margin-top: 2px; }
  .bars { display: flex; align-items: flex-end; gap: 8px; height: 96px; margin-top: 14px; }
  .bar { flex: 1; border-radius: 6px 6px 0 0; background: linear-gradient(180deg, #38bdf8, #2563eb); position: relative; transition: height .25s ease; }
  .bar span { position: absolute; bottom: -18px; left: 0; right: 0; text-align: center; font-size: 10px; color: #94a3b8; }
  .btn { margin-top: 26px; background: #10b981; color: #052e16; border: none; border-radius: 9px; padding: 9px 14px; font-weight: 700; font-size: 13px; cursor: pointer; width: 100%; }
</style>
</head>
<body>
  <div class="card">
    <div class="eyebrow">Live Sandboxed HTML Deliverable</div>
    <h1>Checkout Conversion Funnel</h1>
    <div class="grid">
      <div class="kpi"><div class="v" id="conv">94.8%</div><div class="l">Retry Success</div></div>
      <div class="kpi"><div class="v" id="lat">142ms</div><div class="l">P95 Latency</div></div>
      <div class="kpi"><div class="v">42/42</div><div class="l">E2E Passed</div></div>
    </div>
    <div class="bars" id="bars">
      <div class="bar" style="height:48%"><span>Mon</span></div>
      <div class="bar" style="height:64%"><span>Tue</span></div>
      <div class="bar" style="height:71%"><span>Wed</span></div>
      <div class="bar" style="height:82%"><span>Thu</span></div>
      <div class="bar" style="height:95%"><span>Fri</span></div>
    </div>
    <button class="btn" onclick="var el=document.getElementById('conv');el.textContent=(94.8+Math.random()*3.8).toFixed(1)+'%';">Simulate Live Traffic Burst</button>
  </div>
</body>
</html>`,n=`# Zero-Downtime JWT Key Rotation — Walkthrough

## Summary of Changes
- Added dual-key verification window (\`KID_CURRENT\` + \`KID_PREVIOUS\`) in \`src/auth/jwt-rotation.ts\` so active mobile sessions never drop during key rollover.
- Added sliding-window Redis rate limiter with graceful local fallback when cache is warm-restarting.
- Added 14 unit + integration tests in \`tests/jwt.test.ts\`.

## Verification Results
| Check | Result | Latency |
| --- | --- | --- |
| Dual-key rollover (\`kid-2026-11\` → \`kid-2026-12\`) | ✅ Passed (14/14) | 38 ms |
| Expired signature rejection | ✅ Passed | 11 ms |
| Burst rate limit (120 req/min) | ✅ Passed | 24 ms |

\`\`\`ts
export async function verifyWithKeyring(token: string, keyring: Keyring) {
  const kid = decodeProtectedHeader(token).kid;
  const candidate = keyring.find(k => k.kid === kid) ?? keyring[0];
  return verifyJwtSignature(token, candidate.publicKey);
}
\`\`\`
`,r={"reports/checkout-preview.html":{name:`checkout-preview.html`,ext:`.html`,kind:`text`,mime:`text/html`,content:t},"docs/walkthrough.md":{name:`walkthrough.md`,ext:`.md`,kind:`text`,mime:`text/markdown`,content:n},"src/billing/webhook.ts":{name:`webhook.ts`,ext:`.ts`,kind:`text`,mime:`text/plain`,content:`import crypto from 'node:crypto';

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  idempotencyTtlSec: number;
}

export async function processStripeWebhook(rawBody: Buffer, sig: string, policy: RetryPolicy) {
  const verified = verifyStripeSignature(rawBody, sig);
  if (!verified) throw new Error('Invalid Stripe webhook signature');

  const event = JSON.parse(rawBody.toString('utf8'));
  const lockKey = \`stripe:evt:\${event.id}\`;
  if (await alreadyProcessed(lockKey, policy.idempotencyTtlSec)) {
    return { status: 'deduplicated', eventId: event.id };
  }

  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    try {
      await applyInvoiceTransition(event);
      return { status: 'ok', attempt, eventId: event.id };
    } catch (err) {
      if (attempt === policy.maxAttempts) throw err;
      const jitter = Math.floor(Math.random() * 120);
      await new Promise(r => setTimeout(r, policy.baseDelayMs * 2 ** (attempt - 1) + jitter));
    }
  }
}
`},"tests/checkout.e2e.test.ts":{name:`checkout.e2e.test.ts`,ext:`.ts`,kind:`text`,mime:`text/plain`,content:`import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { processStripeWebhook } from '../src/billing/webhook.js';

describe('Stripe webhook retry policy', () => {
  it('deduplicates duplicate deliveries cleanly', async () => {
    const payload = Buffer.from(JSON.stringify({ id: 'evt_demo_101', type: 'invoice.paid' }));
    const res = await processStripeWebhook(payload, 'valid-sig', {
      maxAttempts: 3,
      baseDelayMs: 25,
      idempotencyTtlSec: 3600,
    });
    assert.equal(res.status, 'ok');
  });
});
`},"src/auth/jwt-rotation.ts":{name:`jwt-rotation.ts`,ext:`.ts`,kind:`text`,mime:`text/plain`,content:`export interface SigningKey {
  kid: string;
  publicKey: string;
  notAfter: number;
}

export function selectVerificationKey(kid: string | undefined, keys: SigningKey[]): SigningKey {
  const now = Date.now();
  const active = keys.filter(k => k.notAfter > now);
  const exact = kid ? active.find(k => k.kid === kid) : null;
  if (exact) return exact;
  if (active.length > 0) return active[0];
  throw new Error('No active JWT verification key available');
}
`},"tests/jwt.test.ts":{name:`jwt.test.ts`,ext:`.ts`,kind:`text`,mime:`text/plain`,content:`import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectVerificationKey } from '../src/auth/jwt-rotation.js';

test('selects matching active kid during dual-key rotation', () => {
  const chosen = selectVerificationKey('kid-2026-12', [
    { kid: 'kid-2026-11', publicKey: 'pub-old', notAfter: Date.now() + 60_000 },
    { kid: 'kid-2026-12', publicKey: 'pub-new', notAfter: Date.now() + 3600_000 },
  ]);
  assert.equal(chosen.kid, 'kid-2026-12');
});
`}};function i(){return[{id:`claude`,name:`Claude Code`,available:!0,capabilities:{canPrompt:!0,canStop:!0,canApprove:!0,canSteer:!1}},{id:`codex`,name:`OpenAI Codex`,available:!0,capabilities:{canPrompt:!0,canStop:!0,canApprove:!0,canSteer:!0}},{id:`antigravity-ide`,name:`Antigravity IDE`,available:!0,capabilities:{canPrompt:!0,canStop:!0,canApprove:!0,canSteer:!0}},{id:`dsh`,name:`DeepSeek Harness`,available:!0,capabilities:{canPrompt:!0,canStop:!0,canApprove:!0,canSteer:!0}},{id:`workbuddy`,name:`WorkBuddy`,available:!0,capabilities:{canPrompt:!0,canStop:!0,canApprove:!0,canSteer:!0}}]}function a(e=`en`){let t=e===`zh`,n=Date.now(),r=6e4,a=`demo-macbook-office`,o=`demo-claude-webhook`,s=`demo-agy-checkout`,c=`demo-codex-jwt`,l=`demo-wb-release`;return{ok:!0,demoMode:!0,hubVersion:`0.8.18`,uiBuild:`demo`,activeHostId:a,migrations:[],shares:[],pushSubscriptions:[],sessionPinState:{[o]:{pinned:!0,at:n-3*r,source:`native`}},sessionReadState:{[c]:{unread:!0,sig:``,at:1},[l]:{unread:!1,sig:`wb-done`,at:n-15*r}},hosts:[{hostId:a,hostName:t?`MacBook Pro · 公司`:`MacBook Pro · Office`,online:!0,activelyConnected:!0,lastSeen:n,agentVersion:`0.8.18`,turboConnected:!0,turboVersion:`0.8.18`,pendingCommands:[],inflightCommands:[],recentResults:[],bridgeState:{remoteMode:!0,adapters:i(),systemTelemetry:{power:{hasBattery:!0,percent:92,charging:!0,icon:`⚡`,shortLabel:`92% AC`,label:t?`电量 92% · 充电中`:`92% · Charging`},network:{icon:`📶`,kindLabel:`Wi-Fi`,rttMs:24,localIp:`192.168.1.42`,shortLabel:`Wi-Fi 24ms`,label:`Wi-Fi (192.168.1.42) · 24ms`}},approvals:[{code:`DEMO01`,agentId:o,harness:`claude`,project:`payment-api`,title:t?`执行 Stripe E2E 测试套件`:`Run Stripe E2E test suite`,kind:`command`,toolName:`Bash`,command:`npm run test:e2e -- --grep stripe-retry`,commandLine:`npm run test:e2e -- --grep stripe-retry`,reason:t?`验证 Stripe 支付回调幂等锁与指数退避重试逻辑（共 42 项 E2E 用例）`:`Verify Stripe webhook idempotency lock & exponential backoff retries (42 E2E tests)`,options:[{index:1,label:t?`1. 本次允许执行`:`1. Allow this time`},{index:2,label:t?`2. 本对话内始终允许 npm test`:`2. Always allow 'npm test' in this chat`}],createdAt:n-9e4},{code:`DEMO02`,agentId:s,harness:`antigravity-ide`,project:`checkout-ui`,title:t?`离线购物车恢复方案`:`Offline Cart Recovery`,kind:`question`,toolName:`ask_user_question`,promptTitle:t?`架构选型确认 · 购物车断网恢复方案`:`Architecture Choice · Offline Cart Recovery`,questions:[{id:`cache_strategy`,header:t?`存储方案`:`Storage Strategy`,question:t?`移动端结账页在弱网切后台时，应该采用哪种购物车状态恢复策略？`:`Which state persistence strategy should mobile checkout use across offline transitions?`,multiSelect:!1,options:[{label:t?`IndexedDB + 乐观队列同步（推荐）`:`IndexedDB + optimistic sync queue (Recommended)`,description:t?`支持离线恢复优惠券与地址草稿，弱网重连后自动幂等回放`:`Preserves coupons & shipping drafts offline and replays idempotently on reconnect`},{label:t?`仅 localStorage 轻量缓存`:`localStorage lightweight cache only`,description:t?`实现最简单，但大购物车草稿在 Safari 隐私模式下可能受限`:`Minimal code footprint, but tighter quota limits in Safari private tabs`},{label:t?`完全依赖服务端 Session Cookie`:`Server-side session cookie only`,description:t?`零本地存储，但进地铁断网时刷新页面会丢失未提交修改`:`Zero client storage, but unsaved edits reset on subway disconnects`}]}],createdAt:n-2*r}],tasks:[{id:o,harness:`claude`,title:t?`重构 Stripe 支付回调重试并跑全量 E2E`:`Migrate Stripe webhook retries & run E2E suite`,project:`payment-api`,cwd:`/workspace/payment-api`,status:`approval`,pinned:!0,updatedAt:n-45e3,model:`sonnet`,changedFiles:[{path:`/workspace/payment-api/src/billing/webhook.ts`,name:`src/billing/webhook.ts`,added:84,removed:19},{path:`/workspace/payment-api/tests/checkout.e2e.test.ts`,name:`tests/checkout.e2e.test.ts`,added:62,removed:8}],transcript:[{role:`user`,at:n-5*r,text:t?`帮我重构 Stripe webhook 回调处理：加上幂等去重锁和指数退避重试，然后跑一遍 E2E 测试确认没有回归。`:`Refactor the Stripe webhook handler with an idempotency lock and exponential backoff retries, then run the E2E suite.`},{role:`assistant`,at:n-2*r,thinking:t?`已定位到 src/billing/webhook.ts 缺少幂等事件 ID 校验，在高并发重试时会重复触发状态机。正在补齐 Redis 幂等锁与抖动退避，并新增 12 条 E2E 回归用例。`:`Found duplicate state transitions in src/billing/webhook.ts under concurrent retries. Implementing event-ID idempotency lock + jittered backoff and adding E2E coverage.`,tools:[{name:`edit_file`,summary:`src/billing/webhook.ts (+84/-19)`},{name:`edit_file`,summary:`tests/checkout.e2e.test.ts (+62/-8)`}],text:t?"已完成 `src/billing/webhook.ts` 的幂等锁与指数退避重构，并补齐了 `tests/checkout.e2e.test.ts`。\n\n接下来准备运行 E2E 测试套件，请在手机上点一下批准执行 👇":"Updated `src/billing/webhook.ts` with idempotency deduplication and jittered exponential backoff, and added test coverage in `tests/checkout.e2e.test.ts`.\n\nReady to execute the E2E suite — tap **Approve** on your phone to continue 👇"}]},{id:s,harness:`antigravity-ide`,title:t?`重构移动端结账页与交互指标看板`:`Redesign mobile checkout & live metrics preview`,project:`checkout-ui`,cwd:`/workspace/checkout-ui`,status:`approval`,updatedAt:n-2*r,model:`MODEL_PLACEHOLDER_M417`,artifacts:[{name:`checkout-preview.html`,path:`/workspace/checkout-ui/reports/checkout-preview.html`,kind:`html`}],changedFiles:[{path:`/workspace/checkout-ui/reports/checkout-preview.html`,name:`reports/checkout-preview.html`,added:76,removed:0}],transcript:[{role:`user`,at:n-9*r,text:t?`把结账页转化指标做成一个可交互 HTML 预览页，另外帮我评估离线购物车恢复方案。`:`Build an interactive HTML preview of the checkout funnel metrics and propose an offline cart recovery strategy.`},{role:`assistant`,at:n-2*r,text:t?`已生成可交互预览页面 [checkout-preview.html](file:///workspace/checkout-ui/reports/checkout-preview.html)，点击即可直接在手机沙盒里渲染与交互。

在写持久化层之前，请先确认下面 3 个缓存方案中的一项：`:`Generated the interactive live dashboard [checkout-preview.html](file:///workspace/checkout-ui/reports/checkout-preview.html) — tap to render & interact right inside your mobile console.

Before writing the persistence layer, pick your preferred cart recovery strategy below:`,artifacts:[{name:`checkout-preview.html`,path:`/workspace/checkout-ui/reports/checkout-preview.html`,kind:`html`}]}]},{id:`demo-dsh-postgres`,harness:`dsh`,title:t?`优化 Postgres 慢查询并补齐联合索引`:`Optimize Postgres slow queries & covering indexes`,project:`analytics-pipeline`,cwd:`/workspace/analytics-pipeline`,status:`running`,updatedAt:n-15e3,model:`deepseek-account::deepseek-reasoner`,transcript:[{role:`user`,at:n-4*r,text:t?`排查 dashboard 聚合接口 P99 超过 1.8 秒的问题，给出覆盖索引方案并压测对比。`:`Diagnose why the dashboard rollup endpoint P99 exceeds 1.8s, add covering indexes, and benchmark before/after.`},{role:`assistant`,at:n-15e3,thinking:t?`EXPLAIN ANALYZE 显示 events_daily 正在按 workspace_id + created_at 全表顺序扫描（184 万行）。正在生成 CONCURRENTLY 覆盖索引迁移脚本并跑回归基准...`:`EXPLAIN ANALYZE shows a sequential scan over 1.84M rows on events_daily(workspace_id, created_at). Generating CONCURRENTLY covering index migration and benchmarking...`,tools:[{name:`run_command`,summary:`psql -c "EXPLAIN ANALYZE SELECT ..."`},{name:`write_file`,summary:`migrations/20261119_covering_idx.sql`}],text:t?"正在电脑上实时压测新的覆盖索引（预计 P99 将从 `1,840ms` 降至 `42ms`），你可以随时输入插话指令或点下方「停止」…":"Running live benchmark on the new covering index on your Mac (projected P99 drop: `1,840ms` → `42ms`). Send a mid-run steer message or tap **Stop** anytime…"}]}]}},{hostId:`demo-macmini-home`,hostName:t?`Mac mini · 家里主机`:`Mac mini · Home`,online:!0,activelyConnected:!0,lastSeen:n,agentVersion:`0.8.18`,turboConnected:!0,turboVersion:`0.8.18`,pendingCommands:[],inflightCommands:[],recentResults:[],bridgeState:{remoteMode:!0,adapters:i(),systemTelemetry:{power:{hasBattery:!1,icon:`🔌`,shortLabel:t?`电源直供`:`AC Power`,label:t?`交流电源直供`:`AC Power (Desktop)`},network:{icon:`🌐`,kindLabel:`Ethernet`,rttMs:14,localIp:`192.168.1.88`,shortLabel:`Ethernet 14ms`,label:`Ethernet (192.168.1.88) · 14ms`}},approvals:[],tasks:[{id:c,harness:`codex`,title:t?`无停机 JWT 密钥轮换与限流中间件`:`Zero-downtime JWT key rotation & rate limiter`,project:`auth-gateway`,cwd:`/workspace/auth-gateway`,status:`idle`,turnState:`conclusion`,updatedAt:n-3*r,lastConclusionAt:n-3*r,conclusionSig:`codex-jwt-conclusion-v1`,model:`gpt-5.4`,artifacts:[{name:`walkthrough.md`,path:`/workspace/auth-gateway/docs/walkthrough.md`,kind:`markdown`}],changedFiles:[{path:`/workspace/auth-gateway/src/auth/jwt-rotation.ts`,name:`src/auth/jwt-rotation.ts`,added:118,removed:24},{path:`/workspace/auth-gateway/tests/jwt.test.ts`,name:`tests/jwt.test.ts`,added:49,removed:0}],transcript:[{role:`user`,at:n-12*r,text:t?`实现双密钥窗口 JWT 轮换和滑动窗口限流，跑完所有测试后输出一份 walkthrough 总结。`:`Implement dual-key JWT rotation plus sliding-window rate limiting, run all tests, and write a walkthrough summary.`},{role:`assistant`,at:n-3*r,text:t?"✅ 全部完成并通过 **14/14** 单元测试！\n\n### 核心改动\n1. 在 `src/auth/jwt-rotation.ts` 实现 `KID_CURRENT` + `KID_PREVIOUS` 双密钥验签窗口，轮换期间已登录手机端零掉线。\n2. 补齐 120 req/min 滑动窗口限流与 Redis 重启降级保护。\n3. 完整验证报告见 [walkthrough.md](file:///workspace/auth-gateway/docs/walkthrough.md)（点击即可全屏阅读，也可点右上角 `🔊 播报` 语音听总结）。":"✅ All done — **14/14** unit & integration tests passed!\n\n### Key Changes\n1. Added dual-key verification window (`KID_CURRENT` + `KID_PREVIOUS`) in `src/auth/jwt-rotation.ts` for zero-downtime key rollover.\n2. Added 120 req/min sliding-window rate limiter with automatic local fallback.\n3. Full verification report ready in [walkthrough.md](file:///workspace/auth-gateway/docs/walkthrough.md) — tap to inspect, or tap `🔊 Listen` to hear the summary.",artifacts:[{name:`walkthrough.md`,path:`/workspace/auth-gateway/docs/walkthrough.md`,kind:`markdown`}]}]},{id:l,harness:`workbuddy`,title:t?`整理 v2.4 中英双语发布日志与上线清单`:`Draft v2.4 bilingual changelog & release checklist`,project:`release-notes-bot`,cwd:`/workspace/release-notes-bot`,status:`idle`,updatedAt:n-18*r,lastConclusionAt:n-18*r,conclusionSig:`wb-done`,model:`deepseek-v3.1`,transcript:[{role:`user`,at:n-22*r,text:t?`根据最近 15 条 commit 整理 v2.4 中英文 Release Notes。`:`Draft bilingual v2.4 Release Notes from the last 15 commits.`},{role:`assistant`,at:n-18*r,text:t?`已整理完毕并生成中英双语发布说明，所有 PR 编号与破坏性变更均已核对无误。`:`Bilingual v2.4 release notes drafted with all PR links and breaking-change checks verified.`}]}]}}]}}function o({getHubState:t,setHubState:i,getLang:o,onStateMutated:s,showToast:c}){let l=1;function u(e,n){let r=t(),i=(r.hosts||[]).find(t=>t.hostId===e)||(r.hosts||[])[0];if(!i)return{state:r,host:null,task:null};let a=i.bridgeState?.tasks||[];return{state:r,host:i,task:n?a.find(e=>e.id===n):a[0]}}function d(e=``){let t=String(e||``).replace(/^file:\/\//i,``).replace(/^\/workspace\/[^/]+\//,``).replace(/^\/+/,``);if(r[t])return{relPath:t,...r[t]};let i=Object.entries(r).find(([e])=>t.endsWith(e)||e.endsWith(t));return i?{relPath:i[0],...i[1]}:{relPath:t||`README.md`,name:t.split(`/`).pop()||`README.md`,ext:`.md`,kind:`text`,mime:`text/markdown`,content:n}}function f(e=``){let t=String(e||``).replace(/^\/+|\/+$/g,``);if(!t)return[{name:`src`,relPath:`src`,isDirectory:!0,size:0},{name:`tests`,relPath:`tests`,isDirectory:!0,size:0},{name:`docs`,relPath:`docs`,isDirectory:!0,size:0},{name:`reports`,relPath:`reports`,isDirectory:!0,size:0}];let n=t+`/`,i=new Set,a=[];for(let[e,o]of Object.entries(r)){if(!e.startsWith(n))continue;let r=e.slice(n.length);if(r.includes(`/`)){let e=r.split(`/`)[0];i.has(e)||(i.add(e),a.push({name:e,relPath:`${t}/${e}`,isDirectory:!0,size:0}))}else a.push({name:r,relPath:e,isDirectory:!1,size:o.content.length})}return a}function p(t,n={}){let r=o()===`zh`,{host:i,task:a}=u(t,n.agentId),d=String(n.type||``);if(d===`approval`&&i){let e=i.bridgeState?.approvals||[],t=e.findIndex(e=>e.code===n.code||n.agentId&&e.agentId===n.agentId),o=t>=0?e[t]:null;t>=0&&e.splice(t,1);let l=a||(o?(i.bridgeState?.tasks||[]).find(e=>e.id===o.agentId):null);if(l){let e=n.allow!==!1,t=n.answers&&typeof n.answers==`object`?Object.values(n.answers).flat().filter(Boolean).join(`, `):``;l.status=e?`running`:`idle`,l.updatedAt=Date.now(),l.transcript=l.transcript||[],l.transcript.push({role:`user`,at:Date.now(),text:t?r?`已选择方案：${t}`:`Selected option: ${t}`:e?r?`✅ 已在手机端批准执行`:`✅ Approved from mobile console`:r?`🚫 已拒绝该命令`:`🚫 Denied command`}),s(),e&&setTimeout(()=>{l.status=`idle`,l.updatedAt=Date.now(),l.lastConclusionAt=Date.now(),l.conclusionSig=`demo-done-${Date.now()}`,l.transcript.push({role:`assistant`,at:Date.now(),text:t?r?`✅ 已按「${t}」完成持久化层实现，42/42 项结账流程 E2E 全部通过！`:`✅ Implemented persistence layer with **${t}** — all 42/42 checkout E2E checks passed!`:r?"✅ 命令执行完毕：**42/42** 项 Stripe Webhook 回归测试全部通过（耗时 `1.4s`），无报错！":"✅ Command finished: **42/42** Stripe webhook retry E2E tests passed in `1.4s` with zero regressions!"}),s(),c(r?`🎉 电脑端任务已完成并同步结论`:`🎉 Computer finished the task & synced results`)},950)}return{ok:!0,demo:!0}}if((d===`prompt`||d===`steer`)&&a){let t=String(n.text||n.prompt||``).trim();return t&&(a.transcript=a.transcript||[],a.transcript.push({role:`user`,at:Date.now(),text:t}),a.status=`running`,a.updatedAt=Date.now(),s(),setTimeout(()=>{a.status=`idle`,a.updatedAt=Date.now(),a.lastConclusionAt=Date.now(),a.conclusionSig=`demo-reply-${Date.now()}`,a.transcript.push({role:`assistant`,at:Date.now(),text:r?`✨ [交互演示回复] 已收到你在手机上发送的指令：「${t}」。\n\n在真实连接你自己的电脑后，这条消息会直接驱动本机的 **Claude Code / Codex / Antigravity / DSH** 执行并实时回传代码改动。运行 \`${e}\` 即可 5 秒连上你自己的电脑！`:`✨ [Interactive Demo Reply] Received your mobile prompt: "${t}".\n\nWhen connected to your real Mac/Linux host, this steers your local **Claude Code / Codex / Antigravity / DSH** session live. Run \`${e}\` to try it on your own machine in 5 seconds!`}),s()},850)),{ok:!0,demo:!0}}if(d===`stop`&&a)return a.status=`idle`,a.updatedAt=Date.now(),a.transcript=a.transcript||[],a.transcript.push({role:`assistant`,at:Date.now(),text:r?`⏹ 任务已在手机端紧急叫停。`:`⏹ Task stopped immediately from your phone.`}),s(),{ok:!0,demo:!0};if(d===`new_task`&&i){let e=String(n.prompt||n.text||``).trim()||(r?`检查项目状态`:`Check project status`),t=String(n.harness||`claude`),a=`demo-new-${Date.now()}-${l++}`,o=String(n.cwd||`/workspace/payment-api`),c=o.split(`/`).filter(Boolean).pop()||`workspace`,u={id:a,harness:t,title:e.slice(0,48),project:c,cwd:o,status:`running`,updatedAt:Date.now(),transcript:[{role:`user`,at:Date.now(),text:e}]};return i.bridgeState.tasks.unshift(u),s(),setTimeout(()=>{u.status=`idle`,u.updatedAt=Date.now(),u.lastConclusionAt=Date.now(),u.conclusionSig=`demo-new-${Date.now()}`,u.transcript.push({role:`assistant`,at:Date.now(),text:r?`🚀 已在 **${i.hostName}** 上启动新的演示会话！真实部署后，你可以在地铁或咖啡馆里直接远程拉起任意电脑上的 AI 编程任务。`:`🚀 Started a fresh demo task on **${i.hostName}**! With your real host connected, you can kick off new coding tasks on any machine right from your phone.`}),s()},800),{ok:!0,sessionId:a,demo:!0}}return{ok:!0,demo:!0}}function m(n,r={}){let i=new URL(String(n||`/`),location.origin),a=i.pathname,s=String(r.method||`GET`).toUpperCase(),l=(e,t=200)=>Promise.resolve({ok:t>=200&&t<300,status:t,json:async()=>e,text:async()=>JSON.stringify(e)});if(a===`/api/auth/verify`)return l({ok:!0,authRequired:!1,demoMode:!0});if(a===`/api/state`)return l(t());if(a===`/api/sessions/read`||a===`/api/sessions/pin`)return l({ok:!0,demo:!0});if(a===`/api/session-sync-policy`){let e={};try{e=JSON.parse(r.body||`{}`)}catch{}let n=t(),i=n.sessionSyncPolicy||{pinnedExemptFromLimit:!0,hideInactiveDays:0,harnessLimits:{"antigravity-ide":25,dsh:25,workbuddy:20,codex:10,claude:10,doubao:15}},a=e.reset?{pinnedExemptFromLimit:!0,hideInactiveDays:0,harnessLimits:{"antigravity-ide":25,dsh:25,workbuddy:20,codex:10,claude:10,doubao:15},updatedAt:Date.now()}:{pinnedExemptFromLimit:typeof e.pinnedExemptFromLimit==`boolean`?e.pinnedExemptFromLimit:i.pinnedExemptFromLimit,hideInactiveDays:e.hideInactiveDays===void 0?i.hideInactiveDays:Number(e.hideInactiveDays)||0,harnessLimits:{...i.harnessLimits,...e.harnessLimits||{}},updatedAt:Date.now()};return n.sessionSyncPolicy=a,l({ok:!0,demo:!0,sessionSyncPolicy:a,notifiedHosts:[`demo-mac`]})}if(/^\/api\/hosts\/[^/]+\/command$/.test(a)&&s===`POST`){let e=decodeURIComponent(a.split(`/`)[3]||``),t={};try{t=JSON.parse(r.body||`{}`)}catch{}return l(p(e,t))}if(/^\/api\/hosts\/[^/]+\/fs\/read$/.test(a)){let e=d(i.searchParams.get(`path`)||``);return l({ok:!0,...e,size:e.content.length})}if(/^\/api\/hosts\/[^/]+\/fs\/list$/.test(a)){let e=i.searchParams.get(`subDir`)||i.searchParams.get(`path`)||``;return l({ok:!0,cwd:`/workspace/payment-api`,subDir:e,entries:f(e)})}if(a===`/api/pairing/create`)return c(o()===`zh`?`✨ 体验模式：运行 ${e} 即可在本机生成真实扫码二维码`:`✨ Demo mode: run "${e}" to generate a real QR code for your Mac`),l({ok:!0,code:`DEMO99`,expiresAt:Date.now()+6e5});if(a===`/api/voice/config`)return l({ok:!0,storageMode:`demo-sandbox`,catalog:[],credentials:[],profiles:[{id:`native`,name:`系统原生语音（免 Key 免费）`,builtin:!0,stt:{provider:`native`,credId:``,model:`browser-web-speech`,language:`zh-CN`,thinkingLevel:`default`,fallbackChain:[]},brain:{provider:`native`,credId:``,model:`rule-router`,thinkingLevel:`off`,maxTokens:256},tts:{provider:`native`,credId:``,model:`browser-speech-synthesis`,voice:`system-default`,format:`mp3`,speed:1}}],prefs:{activeProfileId:`native`,l2Policy:`pin`,proactiveBriefing:`approvals`,autoVad:!0,vadSilenceMs:850,useByokForChatStt:!1,useByokForChatTts:!1,autoPlayWalkReplies:!0,speechRate:1},activeProfile:{id:`native`,name:`系统原生语音（免 Key 免费）`,builtin:!0,stt:{provider:`native`,credId:``,model:`browser-web-speech`,language:`zh-CN`,thinkingLevel:`default`,fallbackChain:[]},brain:{provider:`native`,credId:``,model:`rule-router`,thinkingLevel:`off`,maxTokens:256},tts:{provider:`native`,credId:``,model:`browser-speech-synthesis`,voice:`system-default`,format:`mp3`,speed:1}}});if(a===`/api/voice/turn`&&s===`POST`){let e={};try{e=JSON.parse(r.body||`{}`)}catch{}let t=String(e.text||``).trim(),n=/审批|状态|进度/.test(t)?`演示环境当前有 1 条常规待审批和 1 个正在运行的任务。部署自己的 Hub 后，填入任意 BYOK 密钥即可启用真实随行耳机语音总管。`:`体验模式收到你的语音口令「${t.slice(0,32)}」。在自己的 Hub 中配置 Gemini / 火山豆包 / OpenAI 兼容密钥后，即可直接遥控电脑。`;return l({ok:!0,provider:`demo`,model:`demo-router`,latencyMs:12,userText:t,spokenReply:n,spokenChunks:[n],action:{type:`query_status`},execution:{executed:!1,dryRun:!0,type:`query_status`}})}return l(a===`/api/voice/tts`&&s===`POST`?{ok:!0,provider:`native`,useBrowserSpeech:!0,latencyMs:1}:{ok:!0,demo:!0})}function h(){i(a(o())),s(),c(o()===`zh`?`🔄 已重置交互演示数据`:`🔄 Interactive demo state reset`)}function g(){try{navigator?.clipboard?.writeText&&navigator.clipboard.writeText(e)}catch{}c(o()===`zh`?`📋 已复制：${e}（在电脑终端粘贴运行）`:`📋 Copied: ${e} — paste in your terminal!`)}function _(){let e=o()===`zh`?"帮我接入 PocketAgents，让我离开电脑时能用手机审批命令和接收任务完成通知。请先只读执行 `npx pocketagents setup --json`，向我讲清楚局域网 5 秒体验和 Railway 固定公网 HTTPS 的区别，等我选好再继续。":"Help me set up PocketAgents so I can approve commands and receive completion alerts from my phone. First run `npx pocketagents setup --json` (read-only), then explain Local LAN vs. fixed Railway HTTPS and wait for my choice before starting any server.";try{navigator?.clipboard?.writeText&&navigator.clipboard.writeText(e)}catch{}c(o()===`zh`?`🤖 已复制 Agent 安装口令！直接发给你的 Claude Code / Codex / Antigravity`:`🤖 Copied Agent-First prompt — paste it into Claude Code, Codex, or Antigravity!`)}return{handleApiFetch:m,reset:h,copyNpxCommand:g,copyAgentInstallPrompt:_,repoUrl:`https://github.com/oscarka/pocketagents`,npxCmd:e}}export{a as createDemoHubState,o as createDemoSandbox};