# Changelog

本项目的重要变更都记录在这里。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## [1.2.33] - 2026-12-29

### Added

- **Official MCP Registry 全自动 OIDC 上架与 `mcpName` 归属权校验**（`package.json`、`server.json`、`.github/workflows/publish-npm.yml`、`scripts/sync-agent-distribution.mjs`）：
  - 在 `package.json` 补齐 `mcpName: "io.github.oscarka/pocketagents"` 并通过 Official MCP Registry 实时 `validate` 校验；
  - 将 `mcp-publisher wait-for-npm` + `login github-oidc` + `publish` 接入 npm 发布流水线，以后每次打 Tag 发版自动同步上架 Official MCP Registry；
  - 静态同步 `llms.txt`、`llms-full.txt`、`.well-known/mcp.json`、`agents.json`、`compare.html`、`robots.txt` 至 `hub/web/public/`，确保物理隔离的公开体验域名 `pocketagents.agentrun.vip` 原生支持 AI 爬虫零阻断发现。

## [1.2.32] - 2026-12-29

### Added

- **零依赖手机在环 MCP Server（`npx -y pocketagents mcp` / `pocketagents-mcp`）**（`dsh-feishu/lib/mcp-server.js`、`scripts/mcp.mjs`、`hub/server.js`）：
  - 原生暴露 5 个 Agent 人类在环工具：`pocketagents_status`、`ask_human_on_phone`（手机一键审批与多选决策）、`notify_phone`（iOS Web Push + APNs 并发锁屏通知，支持 Admin 与 `hst_` 主机令牌及每分钟 20 条限流）、`send_preview_to_phone`（客户端 AES-256-GCM 端到端加密回放链接并可选推送手机，自动拦截 `.env`/`.key` 敏感文件）、`relay_to_host`（多机状态查询与跨主机派发）；
  - 随包提供 Official MCP Registry `server.json`、`smithery.yaml`、`.mcp.json`，并将 MCP 配置接入 `.claude-plugin/plugin.json`。
- **Agent 原生发现与 GEO 基础设施**（`llms.txt`、`llms-full.txt`、`docs/compare*.md`、`hub/server.js`、`hub/web/`）：
  - Hub 公网新增 `GET /llms.txt`、`GET /llms-full.txt`、`GET /.well-known/mcp.json`（及 `/agents.json`）、中英自适应客观实测对比页 `GET /compare`（及 `/compare.md`）与 `GET /robots.txt`；
  - 端到端加密分享回放页 `/share/:id` 新增零追踪 PocketAgents 引流尾标（3 秒免登录 Demo + 一键复制 Agent 安装口令 + GitHub MIT）；`?demo=1` 沙盒条与双语 README 顶部新增「复制发给你的 Agent 自动装」快捷入口。
- **高频痛点词 Skill 矩阵与自动分发防漂移流水线**（`skills/`、`scripts/sync-agent-distribution.mjs`、`scripts/geo-radar.mjs`、`docs/AGENT_DISTRIBUTION.md`）：
  - 新增 4 个按真实痛点命名的模块化 Skill（`mobile-approve-coding-agents`、`afk-phone-notifications`、`multi-mac-agent-relay`、`self-hosted-agent-voice`）并自动与 Codex 嵌套插件保持字节级镜像同步；
  - 新增 `npm run sync:distribution`、`npm run check:distribution`（接入 npm 发布 CI）、`npm run geo:audit` 双语 20 题 GEO 雷达脚本与全网目录上架手册。
- **Studio v2 移动端重构与静默对话修复**（`hub/web/`、`hub/core/`）：
  - 升级通用创作插件 Studio v2 苹果风沉浸式画廊/画布检查器/项目切换器与多类型媒体过滤，并修复打开聊天时插件卡自动弹出的干扰问题。

## [1.2.31] - 2026-12-28

### Added

- **超级大脑黑板管家（Blackboard Manager）与多机闭环 Wave 1–2 加固**（`hub/relay/`、`hub/web/src/features/relay-controller.js`）：
  - 新增双机闭环 Wave 2 超级管家与随行语音（Walk Mode）深度集成，支持黑盒诊断与全流程移动端体验优化；
  - 闭环解决 8 项专项审计问题：严格工具隔离、断流恢复竞态、语音多选护栏、合并后再延长、宿主机推送重试、管家 UI 完善与全量英文 i18n。
- **插件安装期零信任前置依赖检查与一键修复**（`hub/web/`、`dsh-feishu/lib/`）：
  - 远程安装 GitHub 插件时自动检测所需本机 CLI 与授权登录前置条件，并提供手机端一键修复/引导闭环；
  - 同步推出全新官方创作插件 **LibTV Studio**（[`oscarka/pocketagents-plugin-libtv`](https://github.com/oscarka/pocketagents-plugin-libtv)），支持手机端模型/参数选型、素材上传与 LibTV CLI 零依赖 MCP 桥接。
- **统一视频下载进度条与防重复点击 / 随时取消体验**（`hub/web/src/media/file-export-controller.js`）：
  - 整合顶部/底部下载入口与统一实时进度卡，下载期间自动暂停预览 `<video>` 释放上传通道，支持防重复点击去重、一键取消中止在途分片与 iOS Safari Service Worker 热重载修复。

### Fixed

- **WebRTC P2P 大视频稳流加固与断流无缝 HTTP 断点续传**（`dsh-feishu/lib/webrtc-p2p.js`、`dsh-feishu/lib/hub-agent.js`、`hub/web/src/utils/webrtcMedia.js`、`hub/web/src/media/file-export-controller.js`）：
  - 宿主机 SCTP 拥塞窗口收敛为 `64 KiB` 起步、`256 KiB` 封顶 + 加性增长，单帧降至 `16 KiB` 并加微节流防打爆 UDP 队列；完整实现 RFC 4960 SACK Gap Ack Block 标记、精准 `inFlightBytes` 统计、快速重传与指数退避 RTO，补充 `ABORT`/`SHUTDOWN` 诊断日志；
  - 手机端对 iOS 短暂 `disconnected` 给予 **4 秒 ICE 恢复宽限期**；若 P2P 仍在中途断流，自动保留已收到的有序前缀字节并无缝通过 HTTP `Range` 从断点续传剩余部分（进度不再归零重下），服务端忽略 `Range` 返回 `200` 时自动安全丢弃前缀防重复拼接；
  - 修复 `fs-tunnel` 下载上传槽位被后台 HLS 挤占死锁停在 `0%` 的问题（下载请求优先入队 + `<= 4 MiB` 小分片 `20s` 断流快败自愈），并将客户端 HTTP 分片并发从 3 对齐至 2（匹配宿主机并发上限）。
- **家庭/团队共享成员体验修复**（`dsh-feishu/lib/hub-agent.js`、`dsh-feishu/lib/member-isolation.js`、`dsh-feishu/lib/workspace-ops.js`）：
  - 允许共享成员查看自己会话生成的 Antigravity `brain/<conv-uuid>/*.md` 文档产物（继续严禁 `.system_generated/` 与跨成员目录越界）；
  - 新建会话自动跳过未安装工具、正确回显异步 `new_session` 错误，并豁免成员会话不受管理员全局同步条数上限裁切。

## [1.2.30] - 2026-12-23

### Fixed

- **彻底根治 5G 切后台点推送后卡顿 19 秒未刷新与 `v1.2.29` iOS 后台态误杀回归**：
  - **唤醒首包阶梯短超时破局 5G 半开黑洞**（`hub/web/src/state/sync-engine.js`）：点推送与切前台唤醒（`wakeRetry: true`）改用 `[4s, 7s, 15s]` 阶梯超时（实测黑洞恢复从 `20.36s` 降至 `4.36s`），强制 `cache: 'no-store'` 并在重试时附加 `&_w=` 防连接池/缓存复挂；普通非唤醒请求保持 `20s` 跨洋容错。
  - **修复 `v1.2.29` iOS 点推送瞬间 `visibilityState === 'hidden'` 误杀重试与 SSE 的回归**（`hub/web/src/state/sync-engine.js`）：点推送及原生切前台唤醒开启 `15s` 唤醒宽限期（真切后台 `hidden`/`pagehide` 时立即清零），不再在 WKWebView 尚未翻转 `visible` 前中断重试或跳过 `connectSSE()`；推送首拉失败时自动清零 `lastPushTapSyncAt` 避免挡住后续补救，同时为 `scheduleFallbackStateSync()` 补齐断流后 SSE 自动自愈。
  - **清理结论态残留旧进度文案并新增「正在同步最新结论…」提示**（`dsh-feishu/lib/antigravity/transcript-parser.js`、`hub/web/src/state/session-store.js`、`hub/web/src/controller.js`、`hub/web/src/chat/chat-stage-renderer.js`）：对话出结论后清空上一轮 `runningSummary`，下一轮乐观发消息不再误显旧工具步骤；点「已出结论」推送进来等待状态回传期间，底部清晰提示 `🔄 正在同步最新结论…`。

## [1.2.29] - 2026-12-23

### Fixed

- **修复推送弹窗点进来后列表未更新 / 切后台热更新假死的 4 处根因**：
  - **禁止在切入后台瞬间重载新版页面**（`hub/web/src/state/sync-engine.js`）：`visibilitychange -> hidden` 与后台状态下不再调用 `reloadWithFreshAppShell`（避免 iOS 挂起 WebView 导致新页停在旧快照且 SSE 彻底断连）；改为切回前台且处于空闲列表（非推送跳转窗口）时平滑重载；按 `document.visibilityState === 'hidden'` 初始化 `wasHiddenSinceLastSync`，且当 `reloadWithFreshAppShell` 因同版本去重未发生跳转时不再丢弃刚拉回的 `nextState`。
  - **唤醒立即打断休眠前残留请求并增强网络复苏重试**（`hub/web/src/state/sync-engine.js`）：记录 `lastWentHiddenAt`，切回前台或点推送唤醒时立刻中止休眠前发起的半死 `/api/state`（不再干等 6 秒阈值或 20 秒超时）；唤醒首包遇到蜂窝/IPv6 刚恢复的瞬断（`Load failed`）时支持 `[350ms, 900ms]` 阶梯重试；若唤醒拉取失败，SSE 连上瞬间（`onopen`）立即自动补拉最新状态；关闭聊天返回列表后的退场冻结刷新延迟从 640ms 缩短至贴合退场动画结束（~310ms）。
  - **消除 iOS 原生壳点推送重复连发竞态**（`NativePushBridge.swift`、`hub/web/src/controller.js`）：原生壳派发 JS 前加 `isFlushingTap` / `pendingTapSeq` 原子锁，避免 `handleNotificationTap` 与 `didBecomeActive` 在几毫秒内连发 2~3 次同一点击；前端 `handlePushTargetOpenAndSync` 同步加 `1.2s` 同目标去重，热更新即刻生效。
  - **服务端重启 `serverBootId` 防误吞**（`hub/hub-core.js`、`hub/delta-state.js`、`hub/server.js`、`hub/web/src/state/delta-merge.js`）：状态快照、SSE `ping`/`resync` 与 `state_delta` 统一携带 `serverBootId`（并在 `/api/events?boot=...` 与 `/api/state` ETag 校验），彻底解决 Hub 重启后 `curSeq - nextSeq <= 16` 或 `stateSeq` 恰好撞号时被误判为 `stale` 吞掉更新的隐藏问题。

## [1.2.28] - 2026-12-23

### Security & Fixed

- **彻底封堵归档移交/彻底清除的心跳竞态与刷新失效**：
  - `hub/core/session-sync.js` 与 `hub/core/member-access.js` 新增持久化的 `purgedMemberIds` 墓碑与每主机 `pendingTransferMemberIds` 竞态屏障：旧心跳或离线重连首包绝不会再让已清除成员“诈尸”成遗留卡片，也不会把刚移交给管理员的对话重新认回旧成员或被后续恢复抢回；主机确认完成移交后，Hub 同步清除对应 `sessionOwners` 脏记录。
  - `dsh-feishu/lib/hub-agent.js` 修复 `member_transfer_to_admin` / `member_purge` 完成后使用真实的 `refreshDshStats(true)` + `resetHeartbeatSyncAnchor()` + `outboundTaskCache.clear()` 强制立即回推最新状态。
- **彻底堵住离线排队成员指令绕过踢人/暂停的安全漏洞**：
  - Hub 在暂停、移除、彻底清除成员及移除成员绑定电脑时，立即清理 `host.commands` 与 `approvalLedger` 中该成员全部未执行排队指令。
  - 电脑端 `dsh-feishu/lib/member-isolation.js` `executeMemberCommand` 在创建任何目录前强制二次校验 `assignedMembers` 启用状态，已停用/已移除成员的残留指令直接返回 `403` 且绝不重建目录。
- **修复 DSH / Claude / Codex 移交重复副本与离线假对话**：
  - 电脑端 `transferMemberSessionsToAdmin` 将 CLI 历史文件改为真正的移动（`_moveDirNonDestructive`），恢复成员不再出现“一人一份”双副本；Hub 侧移交不再把未迁移的 `m_<memberId>__` 前缀任务暴露进管理员列表，待电脑在线迁入后自动以正常原生 ID 呈现。
- **修复旧电脑解绑后历史遗留卡片 404 删不掉及 4 处体验细节**：
  - `removeHost` 同步清理对应 `sessionOwners`，`purgeMember` 支持清理已解绑旧主机残留的 `sessionOwners` 记录。
  - `restoreMember` 重置 `transferredToAdminAt = 0`（防止二次移除误亮已移交绿标）；移交对话同步释放对应待审批卡片 `ownerMemberId`；设置页「共享电脑给他人」右侧值在存在归档/遗留时提示「N 项归档待处理 / M 位成员 · N 归档」；补全英文版移除/移交/彻底清除确认弹窗及「已删成员」翻译。

## [1.2.27] - 2026-12-23

### Added

- **共享成员软删除归档回收站（一键恢复 / 历史对话移交管理员 / 彻底清除）**：
  - 移除共享成员（`DELETE /api/members/:id`）不再直接让旧对话掉进“谁也看不见的黑洞”：对方设备与语音通道依然毫秒级强断下线、旧密码立刻作废，成员档案自动收进「设置 → 共享电脑给他人」底部的 **「🗂 已移除成员归档」** 区。
  - **♻️ 恢复成员**（`POST /api/members/:id/restore`）：手滑误删随时一键恢复，原编号、专属目录与全部手机端历史对话立刻找回。
  - **📥 移交对话给我**（`POST /api/members/:id/transfer-to-admin`）：把已移除成员的 Antigravity IDE / WorkBuddy（持久化标为 `transferredToAdmin: true`，即使后续恢复该成员也不会被抢回）及 DSH / Claude / Codex 历史对话无损移交给管理员，直接出现在管理员对话列表中可查看、续聊或删除。
  - **🗑 彻底清除**（`POST /api/members/:id/purge` 或 `DELETE /api/members/:id?permanent=1`）：彻底删除归档并通知电脑端永久抑制历史桌面会话、清理隔离抽屉（默认保留 `PocketAgents-Shared/<slug>` 文件夹防误删，支持可选清理）。
  - **历史遗留孤儿会话自动识别**：针对升级前已删除成员（如早先删掉的测试号）留在主机上的无主会话，自动在归档区列出并支持一键「📥 认领对话给我」或「🗑 彻底清除」。

## [1.2.26] - 2026-12-23

### Security & Isolation

- **全面封堵家人共享 Antigravity / WorkBuddy 审计缺陷**：
  - `hub-agent.js` 严格禁止 `list_files` / `read_file` 进入桌面共享通道，始终在 `memberIsolation`（`strictWorkspaceOnly: true`）内执行。
  - `AntigravityAcpClient`、`WorkBuddyAdapter` 与 Connect-RPC 审批接入按会话归属动态解析的 `resolvePolicyStoreForSession`，彻底隔离成员策略与管理员「极速」策略；成员手动审批补齐 `hardDenied` 高危拦截、禁止全局授权（`optionIndex: 3`），并剥离结果中的管理员 `permissionPolicy` 快照。
  - `actions.js` 新增 `disableGuiFallback`，成员请求遇到 RPC 不可用时绝不回退 AppleScript / 全局按键误触管理员桌面窗口，并补全 `onSessionCreated` 提前登记归属、消除新建会话首条审批漏窗。
  - `shared-utils.js` `inferWorkspaceFromPath` 保留 `PocketAgents-Shared/<slug>` 四层成员路径，修复成员 Antigravity `sandbox_auto` 越界误判；`member-isolation.js` 持久化标记 `deleted: true`，杜绝成员已删对话在电脑重启后复活进入管理员列表；暂停/删除成员立即禁止自动放行与后续指令。
  - `member-access.js` 对成员脱敏 `antigravityStatus.cliPath`，删除成员时同步清理 `sessionPinState`，并在主机离线时按 ID 前缀直接拦截已关闭的工具；成员附件保存失败兜底改走成员自己的 `ctx.dshHome`。
- **全面加固共享云端语音与实时流式通道**：
  - `hub/server.js` 在 `POST /api/voice/tts` 强制剥除 `credOverride`（封堵 SSRF），并在 `/api/voice/turn` 阻止成员覆盖模型与跳过确认；`/api/voice/stream` 绑定 `deviceId` 并挂载成员断连钩子，踢设备/换密码/暂停/删除成员时毫秒级强断实时语音 WebSocket，且在管理员仅配管道模式时禁止成员强开实时通话。

### Fixed

- **支持共享成员 iOS 锁屏快捷审批与 Siri 回复**：`briefing-and-device.js` `handleSiriAction` 补齐 `member` 上下文与命名空间隔离，`POST /api/voice/siri-action` 向成员放行，并给审批翻译缓存键补上 `memberId`。
- **修复成员语音调速与火山路径型配置识别**：前后端全链路同步成员本机 `speechRate` 并持久化至 `localStorage`，连说「再快一点」正常递增且不改管理员全局语速；`voice-vault.js` `toMemberPublicCredential` 保留官方域名白名单路径（涵盖火山 `/sauc/` 与 `voice.cn-beijing.volces.com` Seed-TTS 3.0）。
- **隐藏成员 Antigravity 聊天中的管理员按钮**：`chat-stage-renderer.js` 对成员隐藏 `↩ 撤回到此处`、`一键装 CLI`、`去登录` 等仅限管理员的按钮，避免误点 403。

## [1.2.25] - 2026-12-23

### Fixed

- **修复编辑共享成员点保存后配置不生效的问题**：`hub/server.js` 真实 HTTP 监听器此前仅对 `POST` 读取请求体，导致 `PATCH /api/members/:id`（修改允许使用的 AI 工具、共享电脑、审批档位及暂停/恢复成员）均以空对象 `{}` 进入路由并静默返回成功；现已补全 `PATCH` / `PUT` / `DELETE` 的 JSON 请求体读取，并补充真实 loopback HTTP `PATCH` 回归测试。

## [1.2.24] - 2026-12-23

### Added

- **家人共享全面支持 Antigravity IDE 与 WorkBuddy（可按成员勾选开放）**：
  - 管理员在「共享电脑给他人 → 编辑共享配置」里现可直接为共享成员勾选开放 **Antigravity IDE** 与 **WorkBuddy**（支持与 DSH / Claude Code / Codex 自由组合）。
  - 电脑端 `hub-agent.js` 与 `member-isolation.js` 通过持久化归属登记表 `shared-session-owners.json` + 成员专属工作区目录匹配，确保共享成员发起的 Antigravity / WorkBuddy 新会话自动落在成员专属目录，且手机端列表、审批卡片与指令操作严格按成员隔离（宿主机侧同步做归属防越权校验，成员无法读写或审批管理员的桌面端会话）。
- **家人共享同步开放云端 AI 语音与底部中间 AI 语音球（带严格对话隔离）**：
  - 共享成员登录即可直接复用管理员配好的云端语音能力（底部中间自动点亮 AI 语音球、顶栏随行入口、聊天框云端按住说话 STT、云端朗读 TTS 与 `/api/voice/stream` 实时流式语音），并在「我的」页面保留「📂 我的文件空间」直达入口。
  - `voice-vault.js` 新增 `toMemberPublicState()` 脱敏下发能力态（绝不向成员暴露 API Key、掩码前缀或私有代理地址），所有密钥/方案/全局偏好管理接口继续严格 403 仅限管理员；成员侧语速/播报偏好保存在本机，不覆盖管理员设置。
  - `voice-copilot`、`brain-turn`、`action-executor`、`briefing-and-device`、`stt-and-brain-drivers` 与 `voice-stream-gateway` 全面接入 `member` 作用域与命名空间隔离（`m:<memberId>:`），成员通过 AI 语音球查询进度、审批或新建任务时仅读写本人会话与权限，绝不泄露或误操作管理员对话。

## [1.2.23] - 2026-12-23

### Fixed

- **彻底修复云端 Hub 重启后会话回复被截断停留在 320 字的问题**：
  - `persistence-and-files.js` 落盘与重启恢复时不再保留 `_lastBridgeStateSig`，避免 Hub 重启加载 320 字磁盘压缩摘要后把电脑端首次 `liteHeartbeat` 误判为「无需全量同步」，现在重启后首跳即自动触发 `needFullSync: true` 秒级恢复所有完整长回复，并对磁盘裁剪条目显式标记 `diskCompacted: true`。
  - `wire-compactor.js` 对 `diskCompacted` 会话不再在置顶/热门路径下抹掉 `wireTruncated: true`，并将 `160` / `320` 纳入截断长度识别（同步覆盖 `session-sync.js` 与前端 `transcript-merge.js`）。
  - `session-store.js` 对手机本地 IndexedDB 中已被误标为 `complete` 的 320 字截断缓存自动触发重新拉取全文并覆盖自愈，用户无需手动清缓存。

## [1.2.22] - 2026-12-22

### Security

- **共享成员纵深隔离二轮封堵**：新增严格 POSIX 引号与转义解析器，封堵 `rg --pre` / `fd -x` / `sort --compress-program` / `grep -R` / `git -c`、前导环境变量注入、`.git/config` 写入、多引号/反斜杠/通配符路径绕过，并将非沙箱解释器与运行器纳入受限硬拒绝；封堵审批接口通过伪造 `answers: []` / `questions` 绕过宿主机 `MEMBER_CONFINEMENT_DENIED`；补齐 Codex `hardDenied` 与 `grantRoot` 透传、Claude `Read`/`Glob`/`Grep` `targetPath` 提取（受限模式下禁用 `--permission-mode acceptEdits`）及 DSH Headless 回退策略注入；移除 `normalizeMemberPermissionMode('full'|'allow_all')` 残留 `'turbo'` 映射，收窄成员专用 DSH 配置白名单 `MEMBER_SAFE_DSH_PATCH_IDS` 并对旧文件强制重洗。
- **Windows `.cmd` 参数转义防注入**：重构 `quoteWindowsCmdArg`，正确加倍引号前及末尾反斜杠防止 `\"` 标志注入与路径粘连，并用 `^%` 拆段转义替代 `%%`，彻底阻断 `cmd.exe /c` 下 `%ENVVAR%` 展开泄漏及普通百分号损坏。
- **沙箱票据与 SSRF 闭环补齐**：`dispatchFastFsRequest` 正确透传 `scopedTicket: true`，工作区根级 `mt2` 拒绝 `~/`、`file://` 与 `C:/`，HLS 校验补传 `cwd` 并隔离 `mediaStreamCache`；`sendWebPushNotification` 与 `GoalCopilotBridge.streamPanel` 切换固定 IP 代理防 DNS 重绑定，重载持久化订阅时同步过推送域名白名单；修复 `provider-helpers` 忽略显式 `allowLocal: true` 导致生产环境本地插件被拦的回归；修补 IPv6 字面量 TLS SNI、WebSocket 裸私网 IP 校验及 WebRTC 未认证 DTLS 防投毒与 64 KiB 分片上限。

### Fixed

- **修复底部中间 AI 语音球变回「项目文件」的回归**：将 `voice-ready.js` 与 `provider-routing.js` 合并为单一真相源，修复 `hasAccessToken` 字段误写导致火山 AppID+Token 用户无法点亮 AI 语音球的问题，并阻止非实时 OpenAI 兼容密钥误判就绪。
- **语音网关与双机闭环稳定性**：补全 `connectSeq` 在全量实时/ASR 回调与启动失败路径上的守卫，阻断同步 `close()` 误发 `stt_done`；修复 Deepgram 多句按住说话丢尾词、OpenAI Realtime `server_vad` 空提交报错卡顿 2.2 秒、火山 SAUC 结束态防重及全云端 TTS 失败自动回退原生播报；修复双机闭环 `SCOPING` 恢复误发 `buildBuilderPrompt` 死循环、`RelayGuardError` 回滚重入死循环、`PAUSED_MAX_ROUNDS` 被覆盖及空 `builder.sessionId` 无法恢复问题；`protocol-parser` 全量定位最后一个协议块不再受 256 KB 尾日志截断。
- **Windows 进程树与移动端体验**：`relay-recorder.mjs` 改走 `buildPlatformSpawnSpec`，Codex / WorkBuddy / Claude 停止与关闭统一改用 `killProcessTree` 杜绝僵尸进程；修复 `bridge.js` `projectName(cwd)` Windows 反斜杠拆分与 `hub-rpc.js` 缓存门控对称性；修正 iOS 防放大 CSS 选择器名（`.vp-input`、`#relayExtendCustomNum`、`#relayInterveneInput` 等）、补全双机闭环 `@media (prefers-color-scheme: dark)` 系统深色对比度、修复 `VoiceProviderSheet` / `useVoiceInput` EN↔ZH 往返切换与缺失英文词条，以及聊天打开 HTML 预览的 `cwd` 优先级。

## [1.2.21] - 2026-12-22

### Security

- **共享成员工作区隔离纵深加固**：DSH ACP / IPC 与 Claude Permission Hook 补全 `targetPath`（含 `Grep`/`Glob` `path` 与 `NotebookEdit` `notebook_path`），受限成员 `sandbox_auto` 缺失 `targetPath` 时默认 fail-closed 且不再自动放行非沙箱代码/测试运行器；移除成员 `turbo` 档位；新增宿主机侧 `hardDenied` 硬拦截，禁止成员自批越界路径或高危命令；`syncSanitizedDshPatch` 切换为严格白名单 `DSH_SAFE_PROFILE_PATCH_IDS` 剔除 `- insert:` 块。
- **WebRTC P2P DTLS 指纹与 STUN 认证修复**：修复 `WebRtcPeerSession` 误读 `this.remoteOffer` 导致 RFC 8827 DTLS 指纹认证未执行的问题，强制 SDP 携带 `a=fingerprint:sha-256`、校验客户端 `CertificateVerify` 签名与 STUN `USERNAME` + `MESSAGE-INTEGRITY` HMAC。
- **Web Push SSRF 封堵**：`addPushSubscription` 严格校验标准浏览器推送服务商白名单（支持 `HUB_ALLOWED_PUSH_HOSTS` 扩展）；`sendWebPushNotification` 增加 DNS 公网校验、`redirect: 'error'`、8 秒超时、4 KiB 错误体上限，并移除 `/api/push/test` 原始上游响应体回显。
- **HTML 沙箱票据与凭证细节加固**：`mt2` 目录级沙箱票据绑定规范化 `cwd` 哈希并在宿主机禁用跨目录/跨工作区 `.dsh-uploads` 回退；`mt4` 仅允许直连成员会话签发（彻底封堵无限续期）；`/fs/read` 热缓存键补齐 `cwd`；`/api/copilot/health?url=` 跨源测活不透传已存 `authToken`；Voice / WS / Copilot 补齐 IPv4+IPv6 DNS 重绑定校验与 `FormData` 响应体上限；Gemini 列模型改用 `x-goog-api-key` 请求头；`redact.js` 脱敏覆盖 `mt1–mt4`。

### Fixed

- **语音按住说话听写与稳定化**：修复阿里云百炼（Qwen ASR）、Deepgram 与 OpenAI Realtime STT 在按住说话模式（`stt_only`）松手不回调 `onFinished` 导致报错的问题；为 TTS 预取 Promise 与响应体读取补齐异常捕获，为并发 `start` 增加 `connectSeq` 守卫杜绝旧连接反杀新会话与定时器泄漏。
- **Antigravity 模型负缓存修复**：修复 `hub-rpc.js` 60 秒 TTL 下负缓存时间戳误减 270 秒导致的每次心跳必穿透狂扫 `ps`/`lsof` 问题，补齐 `enableAntigravityIde: false` 守卫与 4 秒请求超时（同步修复 `hub-and-migration.test.js` 350 秒 504 超时）。
- **双机闭环与守护进程可靠性**：捕获 `RelayGuardError` 并回滚指纹安全暂停而非打崩本地 Hub；超 256 KB 回复改为尾部截断保留 `<<<RELAY_*>>>`；对齐验收克隆超时（65s）与目录短码（6 位）；为 Claude / Codex / DSH Headless 补齐 `shutdown()` 防止孤儿进程残留；修复共享成员 `list_files`/`read_file` 队列参数名。
- **Windows CLI 与录屏适配**：为 `ClaudeAdapter` / `CodexAdapter` / `WorkBuddyAdapter` 补全 Windows 路径探测、`.exe`/`.cmd` 优先筛选与 `buildPlatformSpawnSpec` 包装；适配 `relay-recorder.mjs` Windows Chrome/Edge/ffmpeg 探测、`dsh-turbo` 路径分隔符、`icacls` `USERDOMAIN\` 及 `bridge.js` 反斜杠路径。
- **前端体验与体积瘦身**：修复 EN→ZH 切回中文被局部刷新提前清标卡死在英文的问题；拆分独立零依赖 `voice-ready.js` 并清理 103 条废弃语音 CSS（主 JS 从 `1,039 KB` 降至 `1,007 KB`，主 CSS 从 `245 KB` 降至 `233 KB`）；修复 T=0ms 预加载在 `401` / `?demo=1` 下的边界问题、成员邀请去微信坑文案、英文模式语音与黑板缺失翻译、黑板深色对比度、配对码弹窗遮罩关闭清定时器及 iOS `<16px` 防放大。
- **Docker / CI / 文档修正**：`.dockerignore` 与 `.gcloudignore` 排除 `.dsh-uploads/`、`ios-local-shell/`、`firmware/`、`dsh-turbo/target/` 与 `hub/web/`；修正 Skill 中 Docker 示例端口 `-p 8080:8080`；CI 移除 `**.md` 忽略避免跳过技能一致性测试；全面同步 `CHANGELOG`、`README`、`FAQ`、`KNOWN_ISSUES` 与 `self-hosting.md`。

## [1.2.20] - 2026-12-22

### Added

- **Windows & 华为/鸿蒙丝滑上手闭环**：新增 PowerShell 一键无黑框安装脚本（`/install.ps1` + 任务计划/开机自启 + 静默 `wscript.exe`）、跨平台 `npx pocketagents setup`、物理网卡优先过滤（自动排除 WSL/Clash/VMware 虚拟网卡）及明文局域网 HTTP 语音/推送前置提示。
- **阿里云百炼（DashScope）Qwen-TTS & Qwen-ASR / Omni 实时语音全家桶**：内建百炼千问 TTS 语音合成（自动分句、HTTPS 音频校验）与实时流式听写支持，国内直连无需代理。
- **飞书机器人自动化引导**：支持 `npx pocketagents feishu bootstrap` 自动打开飞书开放平台引导授权与配置写入，严格隔离共享成员任务不进管理员飞书。

## [1.2.16 – 1.2.19] - 2026-12-21 – 2026-12-22

### Improved & Fixed

- **DSH v0.2 / v0.3 审批与提问全链路加固**：适配 DSH v0.3 CUA 协议与 L2 语音高危拦截、自动注册桌面端审批桥接（Windows 采用免管理员 NTFS Junction）、在 ACP/Headless 挂接 `ask_user_question` 与多选题解析，并支持成员隔离环境下的 Headless 审批与原子 IPC 写入。
- **Antigravity 原生 Always-Allow 与黑板体验**：保留 Antigravity 原生「始终允许」选项（含并行与 MCP 审批）；修复黑板录屏/缩略图/Vite 实时预览，新增黑板全屏页左缘右滑返回手势。

## [1.2.0 – 1.2.15] - 2026-12-20 – 2026-12-21

### Added

- **原生内置双机闭环（开发 ↔ 验收自动接力）**：支持单机隔离双会话与跨电脑双机接力，自动建分支/worktree、状态机防空转熔断、无头 Chrome H.264 录屏与可视化交付报告、一键合并回 `main` 及顶部 **`🔁 闭环`** 专属筛选。
- **家人 / 团队共享成员与严格沙箱隔离**：支持按成员分配电脑、AI 工具与独立工作区目录，隔离登录密码与一次性扫码邀请，成员侧完全隐藏管理员设置、其他电脑、双机闭环与语音密钥。
- **防泄露 CLI 与分层 AI 技能**：新增 `npx pocketagents status`、`voice status|setup`、`feishu setup`（禁止命令行明文密钥参数），升级分层 `pocketagents` Skill 并同步至 Codex 插件镜像。

### Fixed

- **iOS Safari / 主屏幕 PWA 零重载滑屏与语音自愈**：采用内存栈管理覆盖层消除返回列表整页刷新循环，退回 260ms 释放隐藏聊天页显存，新增异常上报 `/api/perf/diag`，加固 iOS 录音会话卡死自动恢复。

## [1.1.0] - 2026-12-20

### Added

- **零信任两步 GitHub 插件包体系 & 多电脑一键同步**：
  - 在 **设置 → 扩展插件** 新增「从 GitHub 安装」两步安全流程：目标电脑在隔离临时目录静默审查（禁 Git Hook、禁符号链接、大小封顶、递归扫描 `.mcp.json`/本地 stdio/hooks/`externalPluginId`），高风险 L2 组件强制 4 位随机确认码并锁定 Commit SHA 原子落盘，同步伴生电脑技能/MCP（带所有权防劫持保护），支持远程检查更新、启停、卸载，并在插件卡片与安装成功页提供 **「⚡ 一键同步到其他未安装电脑」** 快捷按钮（对旧版电脑端自动给出清晰升级指引）。
- **微信式「🧩 插件工具箱」+ 多插件顶部标签页 + 通用多机协作工作台**：
  - 底栏始终收纳为单一清晰入口：无活跃插件时安静显示 `🧩 插件`，本对话有插件生效时亮出绿点计数 `🟢 🧩 插件 (N)`；点开工具箱顶部与每行卡片均明确区分 **`⚪ 未在当前对话使用` / `🟢 本对话生效中`**，支持同对话多插件混用置顶与搜索；多张结果卡片自动合并为顶部标签页（含同 ID `· 状态` / `· 面板` 去重区分）不挡聊天；手机全屏聊天内点击「管理插件 ›」自动平滑退出聊天并直达插件管理页。
  - 懒加载交互工作台（`pocketagents-plugin-studio.js`）支持计费/视觉类（实时余额核价、素材库、16:9 播放预览、手机传图/视频）与通用非计费多机协作类（`showBalanceBanner: false`、跨机 `session_select`、外部 HTTP `actionId` 派发与 6,000 字头尾保留回复透传），并对 `streamPanel` / `runAction` / `resolvedSessions` 全链路强校验工作区白名单（`WORKSPACE_FORBIDDEN`）。
- **iOS PWA 与移动端真正的 Markdown → PDF 离线导出**：
  - 新增零外部依赖懒加载 PDF 1.4 生成器（`markdownPdfExport.js`），彻底修复 iOS 主屏幕 PWA 点击「导出 PDF」因隐藏 `iframe.print()` 静默无反应的问题；完整支持中文/Emoji、提示块、自动重复表头的跨页表格、代码块与内嵌预览截图，并在 iOS 首次点击直接呼起原生分享/存储面板。

### Improved & Fixed

- **IM 级对话与列表流畅度架构升级（Phase 1 + Phase 2）**：
  - 云端新增持久化 Gzip 对话库（`hub/core/transcript-store.js`），手机端新增 IndexedDB 本地热缓存（`local-transcript-db.js`）与 `/api/commands/:id?waitMs=` 长轮询，打开历史对话秒出零白屏；
  - 宿主机到云端升级为 **增量心跳（`deltaHeartbeat`）** 与每任务 SHA-1 指纹缓存，空闲轮次零压缩零脱敏，单任务变动仅传输增量包并同步瘦身云端磁盘快照与冷会话插件事件；
  - 全面消除 iOS 会话列表滑动与退出聊天掉帧：90 行 Keyed DOM 复用、静默无变化样式写入、滑动期间延后列表重绘、退出过渡期防抖保护与无遮罩 SVG 图标。

## [1.0.9] - 2026-12-18

### Added

- **全局「对话同步与显示」设置页（中英文全适配，免重启 1 秒热生效）**：
  - 在 **设置 → 通知与通用 → 对话同步与显示**（`Settings → Session Sync & Display`）提供三大自由调节项：
    1. **置顶与活跃对话不占名额**（默认开启）：置顶、运行中、待审批对话永远保留，不再扣减下方普通未置顶名额，彻底根治「置顶很多后取消一条置顶立刻被挤消失」的问题；
    2. **隐藏超期未动对话（仅未置顶）**：支持 `不限` / `近 30 天` / `近 14 天` / `近 7 天` 一键收起陈旧闲置会话（置顶与运行中对话永远不受天数限制）；
    3. **各 AI 工具独立保底条数（`0–60`，步进 5）**：Antigravity（默认 25）、DSH（25）、WorkBuddy（20）、Codex（10）、Claude Code（10）、豆包（15）各自可调，设为 `0` 仅保留置顶/活跃。
  - 修改后自动持久化至云端 Hub（`GET/POST /api/session-sync-policy`）并即时推送给全部在线电脑热刷新（同时对旧版远端守护进程在云端下发层即时生效收起/限额）；电脑端 Antigravity / DSH / Codex / Claude 本地解析缓存随条数动态扩容，避免重读硬盘耗电。

### Improved & Fixed

- **非视频文件预览与保存统一缓存 + 并发合并下载**：
  - 新增手机端统一原文件 LRU 内存缓存与并发合流器（`fileBlobCache.js`，上限 `40 MB / 12 文件 / 10 分钟`，明确排除视频以保持 HLS 边下边播与原片下载分离）：PDF、Word（`.docx`）、PPT（`.pptx`）、无损原图及其他非视频文件在预览加载与右上角/底部栏/大图灯箱保存按钮之间共用同一份下载字节；
  - 边加载预览边点保存自动合并为单次请求并同步进度（关闭预览不会中断进行中的保存），已加载完的文件点任意保存按钮 0ms 命中缓存，在 iOS 上首次点击直接拉起系统分享/存储面板（无需二次点击）；
  - 云端 Hub 内存流式缓存同步支持命中 `download=1` 与 HTTP `Range`（`206`）分段保存请求并还原原始 `Content-Type` / `Content-Disposition`（HTML 内联预览继续保持 `text/plain` 沙箱防脚本隔离），免去重复回电脑拉取。

## [1.0.8] - 2026-12-17

### Added

- **Antigravity Generative UI 内联交互视图（`<agent-embed>`）**：聊天流与 Markdown 预览直接渲染隔离沙箱交互 HTML 卡片，支持深浅主题语义 Token 联动、自动测量高度防裁剪与 Hub 内置 Tailwind CDN 内存+磁盘缓存代理（`/sandbox-vendor/tailwindcss.min.js`）。
- **Markdown 文档预览三大体验升级**：文档内一键全文语音播报（支持 1x–3x 变速）、点击预览大图进入支持左右滑动切换的相册灯箱、从 MD 文档打开子文件/图片/视频时自动压入返回栈并提供独立的「✕ 返回原文档」按钮（关闭后恢复原阅读位置）。
- **手机端多格式文档上传（最大 20 MB）**：手机发消息支持直接选取并上传 PDF、Word（`.docx`/`.doc`）、PPT（`.pptx`/`.ppt`）、Excel（`.xlsx`/`.xls`/`.csv`）、TXT、Markdown 与 ZIP（自动拦截可执行脚本）；宿主机 `.dsh-uploads` 按真实扩展名落盘并透传路径给 AI，同时对旧版守护进程做兼容保护。
- **命令审批卡内联拒绝原因输入框**：聊天页 `Allow ...?` 审批卡选中最后一个拒绝选项（`No (tell the agent what to do instead)` / `拒绝（告诉 AI 改成怎么做）`）时自动展开小输入框并聚焦，输入替代指令后按钮动态切换为「拒绝并发送 ↵」，一步完成拒绝当前操作 + 告诉 AI 改做什么。

### Improved & Fixed

- **长对话与多图滑动流畅度全面优化**：
  - 消除 `v1.0.7` 聊天滚动监听器每帧触发的 `querySelectorAll` + `getBoundingClientRect()` 强制重排，按内容高度缓存最新回复边界并合并滚动防抖定时器；
  - 聊天气泡升级为顶部/气泡/底部三槽位**按条增量更新**，AI 流式输出、追加消息、审批弹出或改动文件展开时不再整屏清空重画，已加载的大图、视频、Mermaid 图与 `<agent-embed>` 零重载、零闪烁；
  - `findSessionGlobal()` 重写为 O(1) 单条归一化，手机全屏聊天时跳过背后隐藏列表的 3 台电脑全量重算，2.5 秒内合并重复已读上报与跨洋全量状态拉取，`<agent-embed>` 在聊天流中改为 `IntersectionObserver` 视口懒加载；新增 5 项性能防退化护栏测试。
- **修复单选决策卡与滑卡批阅自定义输入误发默认项**：单选选择卡在自定义输入框打字时立即自动取消上面默认选项高亮并标亮自定义行，提交时优先发送手写内容（并兜底读取 DOM 输入值防中文输入法漏同步）；滑卡批阅聚焦或输入自定义框时同步切至自定义选中态，杜绝误发默认按钮。

## [1.0.7] - 2026-12-15

### Added

- **手机端 Word（`.docx`）与 PPT（`.pptx`）在线直接预览**：新增按需懒加载 `officeViewer.js`（基于 `docx-preview` + `pptxtojson`），支持移动端缩放与重排阅读、幻灯片切换、严格 DOM 安全过滤、云端 Hub 8 MB 内存流式缓存与旧版 `.doc`/`.ppt` 友好下载引导；零后端依赖、不增加首屏主包体积。
- **云端 Hub `<1.5 KB` 审批极速快包（`event: approval_fast`）与 APNs 预览增强**：新审批零节流优先下发轻量快包，APNs `dsh` 载荷附带紧凑命令与选项预览（远低于 4 KB 上限），点推送 0ms 先出审批卡且待完整状态到达后自动覆盖清除。

### Improved & Fixed

- **零耗电损失审批提速与宿主机监听/RPC 轻量化**：
  - `TurboController` 改按真实 `transcript.jsonl` 修改时间排序（绕开 macOS APFS 目录 mtime 不更新导致活跃长对话失明），监听上限扩至 16 个主会话槽位并自动过滤已知子任务与已归档会话；
  - 宿主机定时轮询在慢网 RTT 心跳未返回时直接跳过（消除 Mac mini 连发双心跳自堵），同时保持空闲 5 秒省电退避与事件驱动补发；
  - Antigravity `GetCascadeTrajectorySteps` 模型与报错查询限定为尾部 6 步（将多工具/生图轮次拉取从 >10 MB 压至数十 KB，内存峰值降低 55%+）；
  - 手机端合并点推送 + 切前台并发 `/api/state` 拉取为单次请求，点开最新回复已完整的待审批会话时顺延 900ms 补全早先历史。
- **「📖 待续读」书签跨功能重构**：统一 `scrollMode` 状态机、仅按最新 AI 回复计算阅读进度、彻底杜绝冷会话补全/运行中/审批中误标待续读，电脑续聊或新出结论自动清理过期自动书签并保护手动 `📌 待读`。

## [1.0.2–1.0.6] - 2026-12-12 – 2026-12-14

### Added & Fixed

- **`v1.0.6`**：修正 App 图标红点角标（排除运行中与 >24h 陈旧未读、准确聚合多台在线主机）；修复工具输出文本污染解析器导致吞掉完成推送；补充终端中断失败提醒防抖推送；按轮次/审批码隔离 APNs `collapseId`。
- **`v1.0.5`**：抑制后台子任务/子智能体误报完成推送，补充推送审计日志。
- **`v1.0.4`**：全端性能优化（宿主机大转录尾读与缓存优化、云端外部化快照与内存清理、前端代码分割与体积预算）。
- **`v1.0.3`**：清晰展示 Antigravity ACP / Connect-RPC / 转录中的模型额度不足与接口报错提示。
- **`v1.0.2`**：上线三层跨工具权限策略（主机默认 → 工具级 → 单会话级）与通用「本对话始终允许」安全防火墙，精简 Siri 播报推送文案并引入 Brotli 传输压缩。

## [1.0.1] - 2026-12-11

### Fixed

- **语音审批近音词容错（`放心` → `放行`）**：针对豆包流式识别在快读场景下偶发将「放行」识别为「放心 / 放心吧 / 放心放心 / 放心1号」的问题，在**仅存在待审批项**时于 0ms 确定性快通道、规则路由器、流式/播报插嘴闸门及大脑系统提示词中同步放行上述近音变体，并严格排除「不放心 / 别放心」及疑问句，避免误把审批口令当闲聊。
- **手机端一键远程升级电脑加固**：将宿主机 `upgrade_turbo` / `upgrade_agent` 的 Git 拉取改为 90 秒超时单分支浅拉取（`git fetch --depth 1 origin +refs/heads/main:refs/remotes/origin/main` + `checkout -f -B main origin/main`），彻底解决跨国慢网 30 秒超时被静默吞掉后空重启旧版的问题；拉取失败直接回传错误原因，手机端轮询与升级中状态同步放宽至 95 秒并补全失败/后台拉取提示与英文翻译。
- **打开会话落点改为「你说的开始」+ 根治打开后随机跳屏**：
  - 所有空闲 / 已出结论会话点开时统一优先定位到**最后一轮 `.bubble.user`（你说的那句话开头）**（紧随 AI 回复开头；短回复一屏装得下仍自动贴底，运行中/待审批仍自动看底部）；新出未读结论自动作废旧的自动阅读书签。
  - 引入基于 `data-msg-anchor` 的 **DOM 消息锚点复位**（替代脆弱的像素 `scrollTop`），后台补全早先轮次正文（1400→8000 字）或加载更早历史时视口阅读位置 0px 漂移；修复 265ms 还原定时器无视手指滑动强拽、短预览误翻贴底标志、以及 iOS Safari 下视口上方图片/Mermaid 异步撑开导致页面跳动的问题。
- **修复 GitHub Actions CI 在干净仓库误报失败**：为 `voice-siri-announce-dual-route-v0974.test.js` 的本地私有 `ios-local-shell/` 校验补齐 `existsSync` 条件跳过，确保 CI 测试、多架构 Docker 镜像与 npm OIDC 发版全绿通过。

## [1.0.0] - 2026-12-11

### Added

- **全双工实时语音 AI 中枢（`/api/voice/stream`）**：新增 WebSocket 流式语音通道与统一多供应商路由，支持火山豆包流式识别 2.0 / 语音合成 3.0、阿里云百炼 Qwen Omni 端到端实时通话、Deepgram Nova-3、OpenAI Realtime 与 Google Gemini；内置零流量本地人声唤醒值守、抗回声随时插嘴打断、0ms 确定性快通道指令、多轮新建任务核对单，以及全局 BYOK 加密密钥库（AES-256-GCM）。
- **自适应底部中控导航**：未配置可用云端 AI 语音密钥时，底部中间展示经典 **`📂 项目文件`** 入口并直达项目文件树；配置并启用云端 AI 语音密钥后，自动升级为悬浮 **C 位 AI 指挥中枢**。
- **富媒体文档与长报告阅读体验**：新增内置 **PDF 高清预览器**（`pdfjs-dist`）、聊天内 **Mermaid 流程图渲染与灯箱**、**HTML 隔离沙盒移动端自适应缩放与翻页器**、**HLS 多清晰度视频切换**、**会话「📖 待读」书签与自动续读位置**、**审批跳转一键返回原阅读位横幅**，以及会话内 `🔊 播报` **`1x–3x` 无重启实时变速**。
- **多引擎深度集成与外部插件协议 v1.1**：新增 **DeepSeek Harness 桌面端双向审批桥接**（`scripts/register-dsh-desktop-bridge.mjs`）、Antigravity IDE 2.8+ `hub_<PORT>.json` 服务发现、步骤撤回（Revert）、无项目会话防漂移锁定，以及支持多插件工作区白名单与受限反向发消息的 **External Plugin Protocol v1.1**；支持锁屏 AirPods/CarPlay Siri 播报与云端 TTS 双路由。

### Security & Fixed

- **审批防过期与跨会话锁定**：Hub 校验并拒绝已失效审批码（`409 STALE_APPROVAL`）且始终绑定实时权威 `agentId`；宿主机严格按 `code` 与 `expectedStepIndex` 匹配审批，禁止错批新弹窗或错误取消无关轨迹。
- **目录级作用域 HTML 沙盒票据（`mt2`）与 CORS/CSP 收紧**：HTML 沙盒预览仅签发限定到父目录前缀的 `mt2` 票据，不再把全局 `mt1` 传入 iframe；移除全局 `mt1` 的 `*` 通配 CORS，收紧沙盒 `img-src`/`font-src` CSP。
- **零信任凭证与主机注册加固**：硬件/Siri 专属令牌隔离为 `scope: 'device'`（访问管理接口返回 `403 DEVICE_SCOPE_FORBIDDEN`）；配对注册无条件阻断对已绑定主机的越权抢占（`409`）；VoiceVault 解密失败自动进入只读锁定防覆盖密文且禁止跨 `baseUrl` 域名携带已存密钥；移除硬编码个人 Bundle ID 与公开 TURN 默认密钥，收窄 npm `files` 打包范围。
- **AI 密钥兜底与移动端/桌面端隔离修复**：补齐流式 `useNativeTts` 播放、云端大脑失败规则兜底与语音报错提示、TTS 鉴权错误立即停止无效重试且禁止混入机器音、删除密钥自动还原孤儿阶段为 `native`；修复横屏/iPad/原生壳套用桌面边框、滑卡批阅触摸双确认、桌面双栏回底按钮与 `mobile-chat-open` 阻塞热更、长结论上翻跳回底部等问题，并补全高频界面英文翻译。

## [0.9.19] - 2026-11-24

### Fixed

- **修复 iOS 推送通知点击不自动跳转对应电脑/会话与切后台僵尸连接恢复慢问题（`hub/server.js` / `hub/web/src/controller.js`）**：
  - **Service Worker 通知点击先唤醒再跳转**：改为先 `await client.focus()` 彻底唤醒挂起的 iOS PWA 页面，再派发带 `clickId` 去重的 `NOTIFICATION_CLICK` 消息并于 350ms 后补发一次防丢，并在拉完最新状态后二次确认定位到目标会话；
  - **缩短切回前台重连阈值（15s → 5s）**：锁屏或切走超过 5 秒回来立即切换新网络重建 SSE，避免 IPv4/IPv6 或 Wi-Fi/5G 切换后被僵尸连接拖住数十秒。

## [0.9.18] - 2026-11-24

### Fixed & Improved

- **根治手机点开会话频繁卡在「全文同步中…」与 `/api/state` 体积过大问题（`hub/hub-core.js` / `hub/server.js` / `hub/web/src/controller.js`）**：
  - **全量 `/api/state` 再瘦身约 60%**：保持每个近期会话最新回复 48,000 字 100% 完整无截断的同时，大幅压缩更早轮次的折叠思考/旧工具命令行与冷门历史会话冗余元信息，解决手机跨国 IPv6 下 515 KB `/api/state` 下载长达十余秒到数十秒并挤占页面请求的问题；
  - **点开会话按需回填新增极速通道 `/transcript?compact=1`**：仅传输最近 14 轮完整正文与精简折叠思考/工具，体积缩小约 70%，并加入 12 秒超时 + 自动重试，且绝不被 `lite=1` 增量心跳回退覆盖回 280 字截断态；
  - **修复 5 秒看门狗误杀正在握手的 SSE 连接**：未完成首屏初始化或 `EventSource` 仍在 `CONNECTING`（15 秒内）时不再中断重连，避免首屏期间产生无效 `lite=1` 断流重试。

## [0.9.17] - 2026-11-24

### Fixed & Improved

- **手机端实时 SSE 增量同步架构深度优化与防卡死加固（`hub/delta-state.js` / `hub/web/src/state/delta-merge.js` / `hub/server.js` / `hub/hub-core.js` / `hub/web/src/controller.js`）**：
  - **任务字段与消息级细粒度增量补丁（`tp=1` / `taskPatches`）**：流式执行时不再整包重传 70–107 KB 的长会话历史消息，改为只下发变更元字段 + 新增文本片段（`append`）/ 新工具调用（`toolsAppend`）/ 滑动窗口平移（`shift`），实测单次 SSE 推送体积下降 **95%–99%**，彻底消除跨国移动链路拥塞排队；同时 100% 兼容旧版 `delta=1` 客户端。
  - **彻底消灭重连时的 1.67 MB 无压缩 SSE 全量巨帧（`resync=1`）**：当客户端断流后以旧 `stateSeq` 重连时，服务端不再直接灌入 1.6 MB+ 未压缩 `event: state`，而是发送 ~90 B 的 `event: resync` 信号由前端走 gzip 压缩 `/api/state` 快速对齐，并在 `applyStateDelta` 中安全吸收轻微乱序旧包、精准识别服务端重启 `seq_reset`。
  - **根治切前台、切网与 `lite=1` 升级竞态导致的「画面停滞需手动刷新」**：
    - `resumeForegroundSync`、`online` 与通知唤醒改为先拉完最新 `/api/state` 拿到新 `stateSeq`，再建立 SSE，彻底避免 2.3 MB 并发撞车与 `seq_mismatch`；
    - `EventSource.onerror` 立即销毁旧连接并用最新 `stateSeq` 退避重建，防止浏览器拿着半小时前的旧 `?seq=` 死循环重连；
    - 修复 `sseUsingLite` 升级竞态（`isFullPayload && sseSource && sseUsingLite`），避免卡在精简模式；
    - `seq_mismatch` 绝不再被静默吞包，自动调度对齐并在 5 秒看门狗中自愈重连 SSE。
  - **消除长会话每 10 秒重复拉取 `/transcript` 风暴**：热会话折叠思考/旧工具裁剪不再误标 `wireTruncated: true`，同时运行中会话在全量就绪后信任实时 SSE 推送，不再额外轮询 65 KB `/transcript`；并新增 `realtime-sse-stability-v0917.test.js` 永久锁定全部实时同步不变量。

## [0.9.16] - 2026-11-24

### Improved

- **隐藏首页顶栏随行耳机入口、设置页标注「（试用）」，并将二级高级设置彻底重构为「快捷套餐 + 3 张就地填 Key 积木卡」（`hub/web/src/components/TopBar.tsx` / `hub/web/src/controller.js` / `hub/web/src/components/VoiceCopilotSheets.tsx` / `hub/voice-vault.js` / `hub/web/src/styles/app.css` / `hub/web/src/utils/i18n.js`）**：
  - **首页顶栏减负**：隐藏首页顶栏中的随行耳机按钮（`#walkModeTopBtn`），保持对话首页更聚焦；在「设备与设置」中为随行耳机语音总管标题与入口按钮统一标注 **`（试用）`**；
  - **二级高级页彻底取消 3 Tab 迷宫、密钥池与长篇说明书**：采用「顶部 4 套快捷组合（火山豆包+DeepSeek / 全火山全家桶 / 全 Gemini / 免费听/说+大脑）+ 下面 3 张所见即所得积木卡（`👂 1. 听我说话` / `🧠 2. 帮我思考` / `🗣️ 3. 念给我听`）」合体设计；每张卡内直接选厂商、就地贴 Key、就地测连通与挑声音，底部一键 **`💾 保存并立即生效`** 与 **`🔊 试听`**，聊天页开关/密钥清理/毫秒压测收进底部低调折叠项；
  - **火山语音 ASR/TTS 密钥服务端安全自动复用**：`VoiceVault.upsertCredential` 新增严格限定 `openspeech.bytedance.com` 同族白名单的 `cloneSecretFromCredId`，勾选「自动复用上面耳朵的火山语音 Key」后即使不重复粘贴旧 Key 也能无缝切方案，且明文永不出库、跨厂商或外部域名自动拦截。

## [0.9.15] - 2026-11-24

### Improved

- **随行语音设置重做为「一层极简 1 把 Key 全自动 + 二层火山/DeepSeek 混搭带实例说明」（`hub/web/src/components/VoiceCopilotSheets.tsx` / `hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - **一层极简 1 屏搞定**：彻底移除默认 3 Tab 迷宫与设置页 4 入口按钮（主设置收口为「🎧 进入随行模式」+「⚙️ 语音设置」）；打开即见顶部「当前生效 + 一键 `🔊 试听`」，下方 6 张直觉卡片（免费本机 / Gemini / DeepSeek / 火山方舟 Ark / OpenAI / 火山+DeepSeek混搭），贴 1 把 Key 点保存即自动配好最优模型与音色并立即启用，底部只留「高危操作确认」与「播报完自动开麦」2 个常用开关；
  - **二层高级混搭补全简要说明、真实例子与火山语音一键双存**：点进二级高级模式自带可折叠「💡 火山豆包听/说 + DeepSeek/方舟大脑混搭指南与例子」；录入火山豆包语音 Key 默认勾选「同一把 Key 同时存入听写 (ASR) 与播报 (TTS)」（免贴两遍）；自动为「火山语音 + DeepSeek/方舟」生成一键推荐混搭方案；自定义编辑器中 `👂 耳朵` / `🧠 大脑` / `🗣️ 嘴巴` 每一段均补齐白话作用说明与具体模型/接入点（`volc.bigasr.auc_turbo`、`deepseek-chat`、`doubao-seed-2-0-lite-260215`、`ep-2025xxxx`、`seed-tts-2.0`、`vv 自然女声`）实例，并将播报音色标签前置方便一键切换。

## [0.9.14] - 2026-11-24

### Added & Improved

- **随行模式 `navigator.audioSession` 听歌压低混音、多条审批防串台队列与主动播报摘要/选项（`hub/web/src/voice/walkAudio.ts` / `hub/voice-copilot.js` / `hub/voice-vault.js` / `hub/server.js` / `hub/web/src/components/VoiceCopilotSheets.tsx`）**：
  - **iOS Safari 听歌压低混音（`duckMusicMode`）**：接入 W3C / iOS Safari 16.4+ `navigator.audioSession` API —— 随行模式空闲时保持 `'ambient'` 不干扰 Apple Music / 网易云立体声播放；播报提醒与摘要时自动切 `'transient'` 压低背景音乐音量并在播完自动恢复；耳机收音时在 `getUserMedia` 后切 `'play-and-record'` 锁定 AirPods 双向语音通路；
  - **多条并发审批序号防串台队列与连续逐条过**：`buildDynamicVoiceContext` 为所有待审批按 FIFO 稳定编号（`1号 / 2号 / 3号`）并附带会话名；多条待审批并存且未指明编号/单号/会话名、且无 45 秒内刚播报的焦点锁定时，硬拦截严禁盲批并朗读编号列表请你指定；处理完 1 号后若队列还有下一条，自动顺嘴播报 2 号并切换焦点锁定；同时修复 2 选项浏览器弹窗拒绝时动态使用 `optionIndex = 2`；
  - **新增 `POST /api/voice/briefing` 主动口语播报与播完自动开麦（`autoListenAfterBriefing`）**：新审批/多选题到达时主动念出编号、会话名与具体选项（如 `选项1 / 选项2 / 选项3`）；任务完成时自动调用已配 BYOK 大脑将长结论压缩成 1–2 句自然口语摘要（原生模式自动清洗 Markdown 与路径）；需要你答复时播报完自动开麦 5.5 秒等你说出决定（若 5.5 秒保持沉默则静默收麦并无缝还回背景音乐）。

## [0.9.13] - 2026-11-23

### Improved

- **手机端「随行语音总管 & BYOK 配置」交互彻底重构（`hub/web/src/components/VoiceCopilotSheets.tsx` / `hub/web/src/styles/app.css` / `hub/web/src/controller.js` / `hub/web/src/utils/i18n.js`）**：
  - **1-2-3 引导流程重排**：顶部标签改为 **`① 密钥` → `② 方案` → `③ 测一测`**，首次未存 Key 时自动落在 `① 密钥` 并展示顶部 3 步引导条；
  - **极简存密钥与一键推荐方案**：`① 密钥` 升级 2x2 厂商卡片（Google Gemini / DeepSeek·方舟·OpenAI / 火山豆包识别 / 火山豆包播报），火山语音新增「方式 A：API Key / 方式 B：AppID + Token」二选一切换，备注名支持留空自动命名，接口地址/资源 ID/默认模型音色等收进折叠「⚙️ 高级参数（已填好）」；存完任一 Key 后立刻出现 **「⚡ 一键生成并启用推荐方案」**（如 1 把 Gemini Key 全包、免费原生听/说 + Gemini/DeepSeek 大脑、豆包+Gemini 旗舰混搭），点一下自动建好启用并直达试跑页；
  - **全中文清晰字段标签与缺 Key 直达跳转**：方案列表和 `③ 测一测` 用直观胶囊展示 `👂 耳朵` / `🧠 大脑` / `🗣️ 嘴巴`（告别晦涩内部代号）；「自定义混搭」根据已有 Key 智能预填，且每个下拉框/输入框均补齐明确中文标题、一句话白话说明、大模型/音色快捷点选标签与折叠高级参数；若缺少某服务商密钥，直接显示黄色 `去 ① 添加 →` 按钮一键跳转并预选对应厂商。

## [0.9.12] - 2026-11-23

### Fixed & Improved

- **Antigravity IDE 子智能体「运行中 (`RUNNING`)」状态精准冒泡、防误判护栏与一键联动停止（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/components/ChatStage.tsx` / `hub/web/src/controller.js`）**：
  - 修复手机端批准子智能体弹窗（如浏览器上传确认）后，子智能体恢复 `CASCADE_RUN_STATUS_RUNNING` 在后台执行、但父会话处于 `IDLE` 等待汇报，导致父会话卡片瞬间落回 `🔵 已出结论` 且子智能体工具行被误标为 `已完成` 的问题；
  - 新增严格防误判校验 `isSubagentActivelyRunning`：仅采信 Antigravity LanguageServer RPC 实时上报的 `CASCADE_RUN_STATUS_RUNNING` 且 `!killed`、无 `waitingSteps`、且 `lastModifiedTime` 距今 `< 15 分钟` 的子轨迹；空闲常驻浏览器子智能体（`CASCADE_RUN_STATUS_IDLE`）、已终止子会话及超过 15 分钟无进展的僵死轨迹均不会误判，且子智能体结束或超时后立即自动回落 `🔵 已出结论`；
  - 父会话实时冒泡 `status: 'running'`、`activeSubagents` 与动态 `runningSummary`（如 `🌐 子智能体「Tripo Studio 3D Generator」正在后台执行 (第 146 步)...`），手机端会话卡片与详情页底部绿色运行条同步实时展示步数进展；
  - 在父会话点击 `⏹ 立即停止` 时，同步通过 `CancelCascadeInvocation` 取消该会话下所有仍在活跃运行/等待中的子智能体（不影响空闲常驻浏览器标签），同时确保活跃子智能体的父会话不会被历史列表上限裁掉。

## [0.9.11] - 2026-11-23

### Added & Fixed

- **Antigravity IDE 子智能体审批弹窗自动冒泡与手机端直达批准（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/controller.js`）**：
  - 修复父会话处于 `IDLE`、但后台浏览器/研究子智能体（如 `Tripo Studio 3D Generator` 文件上传或权限确认）卡在 `WAITING_FOR_USER` 时，子会话被折叠跳过导致手机端漏推审批弹窗的问题；
  - 扫描 `GetAllCascadeTrajectories` 时预先按 `parentConversationId` / `rootConversationId` 聚合所有被阻塞的子智能体 `waitingSteps`，精准保留子智能体 `⏳ 等待授权` 状态，并将其 2 选项（如浏览器上传确认）或 4 选项弹窗自动冒泡至父会话的 `pendingApproval` 与锁屏推送；
  - 手机端点击 `Submit` / `Skip` / 滑卡批阅时，自动根据 `targetConversationId` / `subagentConversationId`（及实时子会话兜底扫描）将 `HandleCascadeUserInteraction` 精准路由到被阻塞的子智能体 `cascadeId`，并支持 2 选项弹窗的动态拒绝索引识别。

### Security (Round-2 Deep Defensive Hardening)

- **Hub 零信任认证、签名绑定与跨主机隔离（`hub/hub-core.js` / `hub/server.js`）**：
  - `POST /api/heartbeat` 在开启「手机审批接入保护」时彻底封堵裸 `HUB_TOKEN`（返回 `403 DEVICE_APPROVAL_REQUIRED`）并移除不受信任的 `pushSubscriptionsBackup` 心跳注入通道；
  - 将持久化的 `mediaSeed`（及可选 `HUB_SIGNING_SECRET`）混入 `mediaTicket` 与零信任 `hst_` 主机令牌签名密钥，杜绝仅凭泄露的 `HUB_TOKEN` 离线伪造票据或主机令牌，同时限制 `mediaTicket` 最大有效期 `<= 4h`；
  - 新增 `revokedHostTokens` 墓碑集防止已删除主机令牌复活，封堵已有活跃主机的配对码越权接管（`409`），强制 `pending_approval` 主机不可激活/拉取指令/文件隧道，严格按认证 `authHostId` 隔离全部跨主机共享接口（快照下载、激活、信令、分享、TURN），并收紧 `/fs/rtc-offer` 仅允许管理员鉴权；
  - 新增全局 `/api/*` 鉴权失败限流、Web Push 订阅地址 SSRF 校验、全站安全响应头（`X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY` / `Referrer-Policy: no-referrer` / HSTS）、按路由分级 JSON 与解压后体积上限（防预认证 gzip 炸弹）、`/share/:id` 存储型 XSS 转义与 CSP、以及 `/fs/stream` 内联 HTML 降级与 `CSP: sandbox`。
- **宿主机守护进程、CLI 适配器与凭证脱敏加固（`dsh-feishu/lib/**` / `dsh-turbo/index.js` / `connect-host.sh`）**：
  - 消除 `antigravity-ide.js` 剪贴板 `sh -c` 命令拼接（改为无 shell `spawn('pbcopy')`），对所有 CLI 适配器统一做参数/模型/会话 ID 校验与敏感环境变量清洗；
  - 修复 `deleteAgentSession('..')` 目录遍历风险、macOS `/System/Volumes/Data` Firmlink 与 `Range:` 请求头绕过脱敏问题、`.dsh/` 与 AI 凭证目录屏蔽，以及 `redact.js` 环境变量前缀与 AWS/JWT/OAuth 脱敏补盲；
  - 强化 `migration.js` 便携快照白名单（阻断覆盖 `remotecontrol/` 代码与误带 `.credentials.yaml`）、`webrtc-p2p.js` DTLS 证书 SHA-256 指纹核验与 `cwd` 锁定、`claude-permission-hook.js` 单引号转义与高危解释器禁止 `:*` 通配放行、`local-hub.js` 端口复用身份预检、`dsh-turbo` 移除 SSE URL 明文 Token，以及 `connect-host.sh` 安全 JSON 构造与禁止 `curl | bash` 自动复用 `$PWD`。
- **语音总管、前端 XSS / 沙箱与部署 CI 加固（`hub/voice-vault.js` / `hub/voice-copilot.js` / `hub/web/src/**` / `deploy-vm.sh` / `Dockerfile` / `.github/workflows/**`）**：
  - `voice-vault.js` 升级 IPv4/IPv6（含 `::ffff:169.254.169.254`、NAT64、CGNAT、Link-Local、DNS 解析）SSRF 防护；`voice-copilot.js` 修复 `answer_question` 绕过 L2 护栏、补齐 `commandLine` 高危识别、实现 3 次 PIN 失败持久化锁定，并将 Gemini Key 移出 URL 查询串改为请求头；
  - 前端新增 `escJsStr` / `escUriJsStr` / `safeExternalHref` 全面加固内联事件与外链渲染、修复文件预览「复制」按钮潜在 JS 截断、`#dshPrintExportFrame` 禁用脚本沙箱、HTML 交互预览注入 `connect-src 'none'; form-action 'none'` CSP 且禁止聊天代码片段注入 `mediaTicket`、独立导出 HTML 升级 DOM 白名单清洗；
  - `deploy-vm.sh` 改为随机远端临时包与只读 `root:root` 代码目录，`Dockerfile` / `docker-compose.yml` 强化只读根文件系统与权限最小化，`publish-npm.yml` / `docker-publish.yml` 拆离构建与 OIDC 发布最小权限。

## [0.9.10] - 2026-11-23

### Security & Added

- **零信任「手机审批接入保护」与实时入侵告警监控（`hub/hub-core.js` / `hub/server.js` / `hub/web/src/App.tsx` / `hub/web/src/controller.js`）**：
  - **新设备登录必须经已信任手机审批**：开启「新设备 / 新电脑接入需我手机审批」后，每个已批准浏览器持有独立 `dev_...` 信任凭证；即使管理员密码 `HUB_TOKEN` 泄露，陌生浏览器输入密码也会停在 6 位核对码等待页，同时立即推送到你的已信任手机顶部横幅与 iPhone 锁屏通知（`✓ 允许登录` / `🚫 拒绝`）；直接持裸密码调 API 将被 `403 DEVICE_APPROVAL_REQUIRED` 硬拦截并报警；
  - **新电脑接入也需手机审批**：新主机接入后默认进入 `pending_approval` 隔离态（无法拉取指令或同步对话），直到你在手机点击「允许接入」，点「拒绝并拉黑」则立即吊销；并支持在设置页随时查看与一键踢出任意已信任设备（支持 `HUB_RESET_TRUSTED_DEVICES=1` 紧急逃生）；
  - **实时入侵监控与锁屏告警**：自动监测伪造 `hst_` 令牌、敏感凭证路径探测（403）、密码爆破（429）与未审批直连，带 5 分钟同类冷却防刷屏推送至 iPhone 锁屏，并在设置页实时展示近 24 小时拦截详情；
  - **深度纵深加固**：`voice-vault.js` 拉黑云厂商内网元数据 SSRF 地址（`169.254.169.254` / `metadata.google.internal` 等）、`redact.js` 扩充 `ark-` / `hst_` / `AIza` / `AQ.Ab` / `ghp_` / `mt1.` 脱敏、`/api/health` 未登录响应不再暴露主机数与主机名、收紧管理接口 `Access-Control-Allow-Origin: *`、`GET /install.sh` 防止 Host 头注入，并清理测试文件内残留示例域名与项目 ID。

## [0.9.9] - 2026-11-23

### Added

- **BYOK 随行耳机语音总管、全屏 OLED 步行模式与调试台（`hub/voice-vault.js` / `hub/voice-copilot.js` / `hub/server.js` / `hub/web/src/voice/walkAudio.ts` / `hub/web/src/components/VoiceCopilotSheets.tsx`）**：
  - **开源中立多厂商自填密钥池（AES-256-GCM 加密落盘 `0600`）**：零内置硬编码 Key、默认保持 100% 免费系统原生语音；支持自由填入 Google Gemini（兼容 `AIza...` 与新版 `AQ.Ab...`）、火山豆包 Flash ASR / Seed-TTS 2.0（ASR 与 TTS 权限池独立解绑）、以及任意 OpenAI 兼容接口（DeepSeek / 火山方舟 Ark / OpenAI / OpenRouter / SiliconFlow / Groq / Ollama），同一服务商支持多 Key 热切换，保存后永不回显明文；
  - **三段独立混搭与思考档位调优**：耳朵（STT，支持多级降级链与火山 `20000003` 静音识别）、大脑（Brain，独立控制 `off / low / medium / high` 思考档位，自动适配 Gemini 2.5 `thinkingBudget: 0` 与 Gemini 3.x/4.x `thinkingLevel: low`）、嘴巴（TTS，支持渐进首句预取播报与 Gemini 24kHz PCM 自动转 WAV）全部独立解耦；
  - **1ms 确定性高危 3 位语音确认码护栏（L2）**：自动识别 `rm -rf`、`git push --force`、`DROP TABLE`、`sudo`、生产部署等高危审批，默认在 Hub 端生成 30 秒有效随机 3 位确认码并在 LLM 之前以 ~1ms 确定性核验中英文及百位读法（如 `739` / `七三九` / `七百三十九` / `seven three nine`），最多 3 次错误自动锁定，亦可在设置中切为「仅限手机屏幕点按」；
  - **全屏 OLED 随行耳机模式（Walk Mode）+ 调试台（Voice Lab）**：顶栏新增极简 `🎧` 入口与「设备与设置」快捷卡片；纯黑省电盲操大圆球支持随时插话打断（Barge-in）、纯前端 16kHz WAV 录音（跨 iOS Safari / Android Chrome 一致）、Auto-VAD 自动停顿收音、AirPods MediaSession 硬件键联动、Screen Wake Lock 屏幕常亮与新审批主动语音播报；内置 Dry-Run 试跑调试台实时打点 `WAV KB / STT ms / 大脑 ms / TTS ms` 与决策 JSON，且聊天页「语音输入 / 🔊 播报」可选按需接入 BYOK。

### Security

- **Hub 宿主机凭证校验与工作区敏感路径防护加固（`hub/hub-core.js` / `hub/server.js` / `dsh-feishu/lib/workspace-ops.js` / `deploy-vm.sh`）**：禁止伪造 `hst_` 格式令牌绕过心跳与事件接口，收紧宿主机文件读写路径检查以拦截敏感凭证目录，并同步更新 `deploy-vm.sh` 打包全部 `hub/*.js` 模块。

## [0.9.8] - 2026-11-20

### Added

- **全文件统一导出/分享引擎与 Markdown 文档增强动作表（`hub/web/src/utils/fileExport.ts` / `hub/web/src/controller.js` / `hub/web/src/components/Sheets.tsx` / `hub/web/src/styles/app.css` / `dsh-feishu/lib/workspace-ops.js`）**：
  - **统一顶栏导出入口（零挤压单行排版）**：手机文件抽屉与桌面文件预览顶栏统一新增精致的 `⤓` 导出按钮，并锁定预览顶栏为防换行单行布局（长文件名自动居中省略）；图片/视频/二进制一键直达原生保存与分享，文本/代码/HTML/Markdown 点开叠加在预览抽屉上方的轻动作表（`#fileExportSheet`），全屏 HTML 预览顶栏同步补齐一键下载；
  - **Markdown 完整文档增强导出**：针对 `.md` / `.markdown` / `.mdx` 文档提供 5 项高频动作——① **保存 / 分享原文件**（iOS 优先原生 Share Sheet 存入「文件」/ 发微信、飞书、AirDrop、Obsidian，电脑端直接下载）；② **导出排版版 HTML**（生成零外部依赖、自带清爽排版与表格/代码样式的独立 `.html`，发给非技术朋友点开即看）；③ **复制 Markdown 原文**；④ **复制纯文本（去格式）**（自动清理 `#`、`**`、`file://` 与表格分隔符，直接粘贴到微信/备忘录/小红书）；⑤ **打印 / 另存为 PDF**（原地隐藏 `<iframe>` 调起系统打印预览，绝不困住 iOS PWA）；
  - **iOS MIME 智能兼容与 0ms 本地直出**：后端 `prepareWorkspaceFileStream` 补全常见文档/表格/PDF/压缩包 MIME（同时保持内联 `.html` 流为 `text/plain` 防同源 XSS，仅 `download=1` 附件返回 `text/html`）；前端 `shareOrSaveBlob` 对已完整加载的文本文件 0ms 同步打包 `File` 彻底杜绝 iOS 手势超时，并在旧版 iOS Safari 拒绝 `text/markdown` / `application/json` 等扩展 MIME 时自动保留原文件名回退 `text/plain` 拉起系统分享。

## [0.9.7] - 2026-11-20

### Added

- **手机端原生渲染 Antigravity 插件卡片、插件详情抽屉与远程一键启停（`hub/web/src/utils/markdown.ts` / `hub/web/src/components/Sheets.tsx` / `hub/web/src/controller.js` / `dsh-feishu/lib/antigravity-ide.js` / `dsh-feishu/lib/hub-agent.js`）**：
  - **插件市场卡片原生化（`<plugin-card catalog-id="..."></plugin-card>`）**：彻底消灭聊天中裸露的 `<plugin-card>` 标签源码，渲染为原生卡片并实时联动电脑端安装状态（`✅ 已安装 · 已启用` / `⏸ 已停用` / `未安装 · 电脑端添加`）；
  - **专属协议胶囊化**：将 `[name](customization://<dir>)`、`[label](sidecar://<id>/<path>)`、`[label](conversation://<id>)` 分别渲染为精致的插件胶囊（带实时启停角标）、Sidecar 面板胶囊和一键会话跳转胶囊，同时严格保护反引号代码里的示例语法；
  - **手机端插件详情抽屉 + 电脑端远程启停**：电脑端通过 Antigravity `GetAllPlugins` RPC（离线自动回退官方 `agy plugin list --json`）轻量同步本机已装插件清单（版本、技能列表、MCP 服务、规则与 Sidecar）；在手机点击插件卡片或胶囊弹出详情抽屉，可查看完整组件清单并通过官方 `agy plugin enable / disable` 一键远程启停（官方市场安装与 OAuth 登录则清晰标注需回电脑端完成）。

## [0.9.6] - 2026-11-20

### Improved

- **电脑离线 1 分钟快速感知与全界面灰态联动（`hub/hub-core.js` / `hub/server.js` / `hub/web/src/controller.js` / `hub/web/src/components/ChatStage.tsx` / `hub/web/src/triage-deck.js` / `hub/web/src/styles/app.css`）**：
  - **1 分钟判定离线 + SSE 主动推送**：`ONLINE_TTL_MS` 与 `ACTIVE_HEARTBEAT_WINDOW_MS` 统一收紧为 `60s`，`HubCore.checkHostLivenessTransitions()` 随客户端 SSE 心跳自动检测并推送 `host_liveness` 增量（即便全部电脑同时下线也能自动刷新，上线秒级恢复）；
  - **列表页原位变淡 + 灰态**：离线电脑会话保留在原位但整体柔和降对比度，设备胶囊转为灰态 `⚪ Air`，离线前残留的 `● 运行中` / `⏳ 待你授权` 自动降级为灰底 `⚪ 离线 · 上次运行中` / `⚪ 离线 · 待上线审批` 且不再计入顶部 `🟢 运行中` 数量；
  - **对话页顶部离线提示 + 保留 10 分钟排队发送**：进入离线电脑对话时顶栏下方展示轻量离线说明条，自动隐藏假「运行中控制栏」，底部输入框保持可用并切换为琥珀色 `⏳ 排队发送`（10 分钟内上线自动执行）；
  - **设备弹窗与滑卡批阅同步修复**：修复「切换遥控的电脑」里 `🎯 飞书主控` 遮盖离线时间的问题（现同时显示 `已离线 (xx 前) · 🎯 飞书主控`），并在滑卡批阅中自动屏蔽离线电脑的不可操作审批卡、为离线未读结论追加 `⚪ 电脑离线` 标识。

## [0.9.5] - 2026-11-20

### Fixed

- **彻底根治手机端图片预览加载慢及未加载完自动弹回项目目录的问题（`hub/web/src/controller.js` / `hub/web/src/utils/filePreview.ts` / `hub/hub-core.js` / `hub/server.js` / `dsh-feishu/lib/workspace-ops.js`）**：
  - **0-RTT 图片直出流（砍掉阻塞型 `/fs/read` 往返）**：点击图片链接或目录中的图片不再先阻塞等待一次跨海 `/fs/read` 往返，而是 0ms 立即挂载图片预览页与柔和加载态并直拉 `/fs/stream?thumb=1`，同时统一了聊天内嵌缩略图与大图预览的 URL 键，点开聊天内图片秒命中浏览器缓存；
  - **绝不因加载慢/超时弹回项目目录**：移除 `/fs/read` 超时（12s）与旧版轮询（4s/15s）清空加载态直接回退目录列表的隐患；引入 `filePreviewLoadSeq` 竞态防误杀、SSE 刷新免疫（不再销毁加载中的 `<img>`），图片加载遇网络波动自动切换备用路径并静默重试 1 次，失败也原位停留并提供一键 `🔄 重新加载` / `🔍 尝试加载原图` 按钮；
  - **Hub 端有界内存图片热缓存（24 MiB LRU / 90s TTL / 304 瞬返）**：`/fs/stream` 对 `<= 1.5 MiB` 的非 Range 图片开启零额外延迟流式旁路缓存，二次点开或 `If-None-Match` 校验直接由 Hub 内存毫秒级返回（零电脑端回源），点击 `🔄 重新加载`（`_r=`）自动穿透拉取最新磁盘内容；
  - **电脑端智能缩略图并发去重与提速**：`getOrCreateSmartThumbnail` 接入 `withSingleFlightMediaJob` 防止同一图片并发启动多个 `sips` 进程，并将压缩阈值从 300 KiB 下调至 120 KiB（JPEG q78），大幅缩小跨网传输体积。

## [0.9.4] - 2026-11-20

### Added

- **滑卡批阅（Swipe Triage）结论卡与展开全文弹窗一键「🔊 播报全文」（`hub/web/src/triage-deck.js` / `hub/web/src/controller.js` / `hub/web/src/styles/triage-deck.css`）**：
  - 结论预览卡底栏与展开全文弹窗顶部新增同步联动的 `🔊 播报全文` / `⏹ 停止` / `⚡ 重点 / 📖 全文` / `1x–1.5x` 语音播报控件与 `📋 复制全文`，复用防 GC、WakeLock 与 iOS 分段接力引擎，后台自动预拉取未截断全文并在切卡、归档、搁置或长按说话时自动静音。
- **多电脑启动自动迁移历史手机改名（`dsh-feishu/lib/hub-agent.js` / `dsh-feishu/lib/workspace-ops.js`）**：
  - `HubAgent.start()` 新增 `migrateLegacyCustomTitles()`：任意已接入的电脑更新重启后，自动将本机 `~/.dsh/session-titles.json` 残留的手机改名写回该电脑对应的 Antigravity IDE（`UpdateConversationAnnotations` / `.pbtxt`）、Claude Code（`.jsonl` `custom-title`）与离线 DSH（原生 zstd `session/title` 帧）并清理旧覆写，跨多台电脑只需在手机「设置 → 已接入电脑」点一下 `⚡ 更新电脑端` 即可全部自动对齐。

## [0.9.3] - 2026-11-20

### Fixed

- **打通全引擎手机 ↔ 电脑双向会话重命名同步（`dsh-feishu/lib/antigravity-ide.js` / `dsh-feishu/lib/harnesses/claude-adapter.js` / `dsh-feishu/lib/workspace-ops.js` / `dsh-feishu/lib/hub-agent.js` / `hub/web/src/controller.js`）**：
  - **Antigravity IDE**：新增 `setAntigravityConversationTitle`，手机改名直接调用 Connect-RPC `UpdateConversationAnnotations`（`annotations: { title }`, `mergeAnnotations: true`）实时刷新桌面侧边栏，离线自动回退原子更新 `annotations/<convId>.pbtxt`（完整保留 `pinned:true` 与浏览时间）；读取侧优先取实时 `annotations.title` 与 `.pbtxt` 标题，并支持八进制 UTF-8 解码；
  - **Claude Code**：`ClaudeAdapter` 新增原生 `renameSession()`（向 `~/.claude/projects/*.jsonl` 追加官方 `custom-title` 记录）与 `custom-title` / `agent-name` 双向解析；
  - **DSH（离线会话）**：`renameDiskSession` 优先向未加锁的 `session.v4.jsonl.zstd` 追加原生 zstd `session/title` 帧，回退 `session-titles.json` 时记录时间戳并与桌面端最新 `session/title` 按时间仲裁；
  - **根治旧覆写锁死反向同步**：原生改名成功后自动清理 `~/.dsh/session-titles.json` 中对应旧覆写键，确保之后在电脑端改名也能立刻同步回手机；前端 `saveInlineRename` 同步补齐乐观更新，手机点保存零延迟刷新标题。

## [0.9.2] - 2026-11-20

### Added

- **多端原生 Agent 插件配置（Antigravity / Claude Code / OpenAI Codex · GitHub 直装免审核）**：
  - **Antigravity 原生插件（`plugin.json` + `assets/logo.svg` + `skills/pocketagents/SKILL.md`）**：严格遵循官方 `plugin.json` 规范（含 3 条 `suggestedPrompts` 与品牌 SVG 图标），通过 `agy plugin validate` 零警告校验；
  - **Claude Code 原生插件与 GitHub 插件市场（`.claude-plugin/plugin.json` + `.claude-plugin/marketplace.json` + `.claude-plugin/hooks.json`）**：支持 `/plugin marketplace add oscarka/pocketagents` 与 `/plugin install pocketagents@pocketagents` 零审核直装，通过 `claude plugin validate` 校验，并将 `PermissionRequest` Hook 严格隔离在 `.claude-plugin/` 内避免泄漏到 Antigravity；
  - **OpenAI Codex 原生插件与仓库市场（`.codex-plugin/plugin.json` + `.agents/plugins/marketplace.json` + `plugins/pocketagents/`）**：完整提供 `interface`（`shortDescription <= 30`、`defaultPrompt`、品牌配色与图标），并将市场本地源指向子目录 `./plugins/pocketagents` 以规避 `codex-rs` #17066 根路径校验限制；
  - **全套多端插件清单回归测试（`dsh-feishu/test/plugin-manifests.test.js`）**：自动化守卫版本一致性、文件存在性、多端技能/图标同步及防串台隔离。

### Fixed

- **Claude Code 审批 Hook 零阻塞活性守卫与插件防重复弹窗（`dsh-feishu/lib/claude-permission-hook.js` / `dsh-feishu/lib/harnesses/claude-adapter.js`）**：
  - `ClaudeAdapter.listPendingApprovals()` 自动维护 `~/.claude/.dsh-remote-approvals/.watcher-alive.json` 心跳并与 `~/.dsh/daemon.lock` 双路互补；当本机未运行 PocketAgents 监听进程时，Hook 在 `<5ms` 内立即无感退出并回退终端原生授权弹窗，彻底杜绝关闭服务后卡住终端的问题；
  - 插件通道（`--from-plugin`）检测到 `~/.claude/settings.json` 已安装同类 Hook 时自动退让，避免同一权限请求弹出双份审批卡。
- **修复 GitHub Actions npm 暂存校验窗口期并发发布误报失败（`.github/workflows/publish-npm.yml`）**：
  - 将 npm 自动化审核期的 `Cannot publish over previously staged version` 识别为幂等成功，避免 `v*.*.*` Tag 与 GitHub Release 连续触发时误发失败邮件。

## [0.9.1] - 2026-11-20

### Changed

- **全线统一为 PocketAgents（`github.com/oscarka/pocketagents` / `npx pocketagents` / `ghcr.io/oscarka/pocketagents:latest` / `pocketagents.agentrun.vip/?demo=1`）**：
  - GitHub 仓库、npm 包（含 OIDC Trusted Publishing Provenance 认证）、多架构 Docker 镜像与在线交互 Demo 域名全面统一为 **`pocketagents`**，彻底消除单复数割裂。

### Fixed

- **收紧手机端对话详情页滑动返回手势至仅限页面左侧边缘（`hub/web/src/controller.js` / `hub/web/src/utils/gestures.ts`）**：
  - 移除全屏任意区域及右侧向左滑触发返回列表的逻辑，改为仅当手指起手落点位于屏幕左侧边缘带（约屏幕宽度 14%、48–72px）且向右拖动时触发返回会话列表，正文中间与最右侧区域滑动不再误触后退。
- **根治手机端「已出结论」蓝色未读状态漏显或延迟的问题（`dsh-feishu/lib/antigravity-ide.js` / `hub/hub-core.js` / `hub/web/src/controller.js`）**：
  - 修复 Antigravity `lastConclusionAt` 误取 `PLANNER_RESPONSE.created_at`（生成起点、早于实际完结 26–63 秒且截断到整秒）导致比手机 `seenAt` / `cmd.createdAt` 更早、从而漏显 `🔵 已出结论` 或滞留 `● 运行中` 的根因，改为完结时取 `Math.max(lastConclusionAt, lastActivity)` 并同步修复尾随元数据步滞留 `isMidTurn` 与缓存命中状态未重算；
  - `HubCore` 新增极速 `idle -> idle` 完结内容签名比对，即便回复在单次心跳内完成或途经偶发丢包也能立刻置 `sessionReadState.unread = true`、推送与广播 `task_concluded`；同时拦截 `running:`/`approval:` 非结论已读回执覆盖未读态；
  - 前端在锁屏/切后台（`visibilityState === 'hidden'`）时不再静默把新结论标为已读，点进运行中/待授权会话不再误发覆盖未读态的已读回执，并在关闭对话返回列表时立即刷新未读徽章。

## [0.9.0] - 2026-11-19

### Changed

- **品牌正式升级为 PocketAgents（`github.com/oscarka/pocketagents` / `npx pocketagents`）**：
  - GitHub 仓库原地更名为 `oscarka/pocketagents`（自动保留 `oscarka/deepseekharness-remotecontrol` 永久 301 重定向，老外链与 DSH 插件市场零断链）；
  - `package.json`、CLI 入口（`npx pocketagents`，同时保留 `dsh-remote` 别名）、Demo 沙盒、Docker 镜像（`ghcr.io/oscarka/pocketagents:latest`）、中英 Hero Banner 与双语 README 全面升级为 **PocketAgents**。

## [0.8.21] - 2026-11-19

### Fixed

- **修复 Antigravity `ask_question` 手机提交选择后被误判为「跳过弹窗」并停止运行的问题（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/controller.js`）**：
  - 移除会因 Protobuf JSON 静默丢弃未知字段而被 Antigravity 当成“用户跳过弹窗”的 `HandleCascadeUserInteraction` 猜测提交；
  - 改为先通过 `CancelCascadeInvocation` 无痛解除等待态（不再产生“看到您刚才跳过了弹窗”废话回复），随即通过 `SendUserCascadeMessage`（含短退避重试）将手机勾选的完整选项直接发送回原对话，确保 Antigravity 立即切入 `RUNNING` 继续干活；前端 `submitDshQuestionAnswers` 同步透传 `questions` 题干。

## [0.8.20] - 2026-11-19

### Fixed

- **修复 Antigravity IDE `ask_question` 多选题在手机端误显示为「Allow agent question? / Yes, allow this time」且丢弃真实选项的问题（`dsh-feishu/lib/antigravity-ide.js` / `dsh-feishu/lib/hub-agent.js`）**：
  - `parseAntigravityToolCalls` 与 `loadTruncatedStepContents` 完整解析并回补被截断的 `ask_question` 工具参数 `questions`（含单选/多选与 `(Recommended)` 选项），同时补齐 `liveWaitingSteps` 兜底提取，将 `kind: 'question'` 与完整 `questions` 数组透传至 `pendingApproval`，手机对话页与滑卡批阅均直接渲染可点选的交互多选卡；
  - `hub-agent.js` 向 `executeAntigravityIdeAction` 透传用户的 `answers` 与 `questions`，提交时优先尝试结构化 `HandleCascadeUserInteraction`、不兼容时自动整理所选选项通过 `SendUserCascadeMessage` 精准回复回原对话，绝不再误发 `permission` 授权或盲敲按键。

## [0.8.19] - 2026-11-19

### Added

- **Claude Code 原生手机审批与滑卡批阅（`dsh-feishu/lib/claude-permission-hook.js` / `dsh-feishu/lib/harnesses/claude-adapter.js` / `dsh-turbo/index.js` / `scripts/cli.mjs`）**：
  - 接入 Claude Code 官方 `PermissionRequest` Hook：支持 Bash、Edit、Write、MCP 工具审批与 `AskUserQuestion` 结构化多选题，通过 `~/.claude/.dsh-remote-approvals/` 原子文件通道与 `<120ms` FSEvents 监听实时同步到手机端与滑卡批阅（Swipe Triage）；
  - 手机点选「本次允许」「本对话内始终允许（输出官方 `updatedPermissions`）」「拒绝」或提交多选答案（`updatedInput.answers`）后 `<50ms` 回写并自动唤醒 Claude Code 继续执行；若用户在电脑端直接处理或进程退出则自动按 PID 活性清理过期卡片，绝不阻塞终端；
  - `scripts/cli.mjs` 新增 `--install-claude-hook`、`--uninstall-claude-hook`、`--no-claude-hook`，检测到 `~/.claude` 时幂等无损合入 `settings.json` 并完整保留用户已有全部 Hook。

## [0.8.18] - 2026-11-19

### Added

- **一行 `npx` 零配置终端出码秒开（`scripts/cli.mjs` / `dsh-feishu/lib/terminal-qr.js` / `package.json`）**：
  - 在 `package.json` 暴露 `"bin"` 可执行命令（`deepseekharness-remotecontrol` 与 `dsh-remote`）：任何开发者只需在终端运行 `npx deepseekharness-remotecontrol`（无需 `git clone`、无需 Railway、无需配密码），即可在 3 秒内自动拉起本机嵌入式总控台与本地会话发现进程（自动接入 Claude Code / OpenAI Codex / Antigravity IDE / DSH / WorkBuddy / 豆包），并用零依赖 ISO/IEC 18004 Unicode 半块编码直接在终端打印手机可扫二维码（支持深/浅色终端自适应黑字白底静区）与 24h 一次性免密配对码。
- **零后端、零数据泄露交互式沙盒演示模式 `?demo=1`（`hub/web/src/demo-sandbox.js` / `hub/web/src/controller.js` / `hub/web/src/components/TopBar.tsx`）**：
  - 打开任意总控台网址加 `?demo=1`（如 `https://pocketagents.agentrun.vip/?demo=1`）即刻进入纯浏览器内存沙盒，**零网络 API 请求、零读取真实 `HUB_TOKEN`、零写入真实缓存**；内置双主机（`MacBook Pro · Office` + `Mac mini · Home`）与 5 大引擎（Claude Code、Antigravity IDE、Codex、DSH、WorkBuddy）演示会话，完整可交互体验滑卡批阅、一键放行命令、多选架构提问、HTML 交互沙盒预览、`🔊 播报` 与自由发消息模拟回复，并提供顶部一键复制 `npx` 命令与重置按钮。
- **README 首屏与视觉全面焕新（`README.md` / `README.en.md` / `README.zh-CN.md` / `docs/assets/*`）**：
  - 重新定位首屏主叙事为 **Claude Code、OpenAI Codex、Antigravity IDE 与 DeepSeek Harness 统一手机总控台**，将「在线交互式 Demo (`?demo=1`)」与「一行 `npx` 终端扫码」前置到首屏第一折叠，替换全套最新高清移动端截图（含置顶对话、滑卡批阅与审批卡片）并补全多处英文 i18n 细节。

## [0.8.17] - 2026-11-19

### Fixed

- **显式展示 Antigravity 流中断 / `ERROR_MESSAGE` 异常提示，彻底消除“停在工具步骤后面一片空白”的困惑（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - `parseAntigravityTranscript` 新增对连续 `ERROR_MESSAGE`（如网络断流 `Error: The stream was interrupted...` 且尾部跟着空内容 `PLANNER_RESPONSE`）的折叠提取与展示：自动渲染独立 `⚠️ 执行中断（连续发生 N 次）` 气泡并将状态标为 `⚠️ 中断待继续`；
  - 手机聊天页在遇到旧版远端宿主机停在工具步骤（`isStalledMidTurn`）时，直接在底部工具步骤下方展示醒目琥珀色提示条，明确告知本轮在工具步骤后中断未生成最终回复，可一键点下方「▶ 继续执行下一步」续跑。

## [0.8.16] - 2026-11-19

### Fixed

- **修复会话列表预览错显示「上上轮旧回复」导致点开后看不到该回复的假象（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/controller.js`）**：
  - 修复 `parseAntigravityTranscript` 在新 `USER_INPUT` 到来时未重置 `lastOutput`，导致后续轮次若停留在纯工具调用步骤（`isMidTurn: true`、未产出最终总结文本）时，列表预览仍沿用多轮前的历史回复文案；
  - 手机与网页端 `controller.js` 列表预览改为严格以当前会话最新一条消息（`lastMsg.text`）为准，彻底保证列表预览与点开后的底部消息 100% 一致（即使远程旧版本宿主机暂未更新也能立即生效）；且当会话在工具步骤中途停住（`isMidTurn` / `isToolStepOnly`）时不再误判为已出结论，而是明确标注 `🔧 停在步骤:`。

## [0.8.15] - 2026-11-19

### Fixed

- **彻底消除「已收到推送通知但会话列表仍卡在『运行中』几秒后才变『已出结论』」的四重延迟瓶颈（`hub/server.js` / `hub/hub-core.js` / `hub/web/src/controller.js` / `dsh-feishu/lib/antigravity-ide.js`）**：
  - **移除 `/api/events` SSE 流的 `gzip` 压缩缓冲并提速推送阈值**：CDN 与移动端 HTTP/2 代理会对开启 `content-encoding: gzip` 的微小 `state_delta` 帧产生数秒缓冲（导致直连 APNs 的系统推送先到、页面 SSE 状态却滞后数秒）；现改为无缓冲原始流（`no-store, no-transform`），默认节流从 `450ms` 降至 `80ms`，且任务出结论/待审批事件走 `<=30ms` 极速通道；
  - **Service Worker 收到系统推送即刻唤醒前台页面拉新（`PUSH_RECEIVED` + `NOTIFICATION_CLICK`）**：`sw.js` 在收到 `push` 的瞬间向所有已打开页面广播 `PUSH_RECEIVED`，点击通知或切回前台（`idleMs > 1.2s`）均无条件立即触发 `fetchState({ forceFresh: true })`（修复此前切后台不足 15 秒切回或点击已有会话通知时不拉取最新状态的盲区）；
  - **修复 `inflightCommands` / 乐观消息在任务已出结论后仍强行覆盖 `运行中` 的问题**：当服务端会话已进入 `idle` 结论态（`lastConclusionAt > cmd.createdAt` 或消息数已跨过完整一轮问答，含纯图片消息）时立即清理在途标记，并将 Antigravity `RUNNING` RPC 缓存周期从 `2.5s` 缩短至 `350ms`，同时兼容 Codex Electron `electron-persisted-atom-state` 置顶字段。

## [0.8.14] - 2026-11-19

### Added & Fixed

- **打通 Antigravity IDE 原生 `Pinned Conversations` 双向实时同步与手机端「📌 置顶对话」独立分区展示（`dsh-feishu/lib/antigravity-ide.js` / `dsh-turbo/index.js` / `hub/web/src/controller.js`）**：
  - 实时解析 `~/.gemini/antigravity/annotations/<convId>.pbtxt`（`pinned:true`）与 LanguageServer `GetAllCascadeTrajectories`（`annotations.pinned`），并在 `TurboController` 增加 `annotations/` 目录 FSEvents 监听（`<150ms` 唤醒同步），电脑端在 Antigravity IDE 侧栏置顶/取消置顶后手机端立即联动；
  - 手机端置顶或取消置顶 Antigravity IDE 会话时，直接通过 Connect-RPC `UpdateConversationAnnotations`（`mergeAnnotations: true`，离线时自动原子回写 `.pbtxt`）实时刷新 Antigravity IDE 侧栏；
  - 手机与网页端会话列表新增与 Antigravity IDE 一致的 **「📌 置顶对话」/「全部对话」** 分组栏及醒目 `📌 置顶` 胶囊角标，即使会话处于绿色运行中或蓝色新结论状态也一目了然。

## [0.8.13] - 2026-11-19

### Added & Fixed

- **打通多设备总控台与电脑端各 Harness 会话置顶（Pin）双向实时互通（`hub/hub-core.js` / `hub/server.js` / `dsh-feishu/lib/hub-agent.js` / `workspace-ops.js` / `codex-adapter.js` / `workbuddy-adapter.js` / `doubao-adapter.js` / `controller.js`）**：
  - 彻底改变此前手机端仅存单机 `localStorage` 且忽略电脑端 `pinned` 字段的割裂状态：Hub 新增跨设备持久化 `sessionPinState` 与 `POST /api/sessions/pin`（含旧本地置顶无损自动上云迁移），通过增量 SSE 秒级同步到所有手机、PWA 与桌面网页；
  - 双向打通各桌面端工具原生置顶存储：**DSH 桌面版**（`~/.dsh/storages/workspace.json` `global.pinnedSessionIds` 双向读写）、**Codex 桌面版**（`~/.codex/.codex-global-state.json` `pinned-thread-ids` 双向读写）、**WorkBuddy**（`workbuddy.db` + `pinned-sessions.json` 双向读写）、**豆包电脑版**（LevelDB `pinned` 同步展示），以及 **Antigravity IDE / Claude Code** 主机级 `pinned-sessions.json` 跨设备持久同步。
- **彻底消除 GitHub Actions `CI & Multi-Arch Docker Publish` 偶发 `SQLITE_BUSY` 报错邮件并固化防复发规则（`dsh-feishu/test/hub-and-migration.test.js` / `.github/workflows/*.yml` / `.agent/rules/ci-zero-failure-gate.md`）**：
  - 修复测试轮询与 WorkBuddy 后台异步落库并发访问 `workbuddy.db` 时 `sqlite3` CLI 默认 `busy_timeout = 0ms` 触发 `database is locked (5)` 的偶发竞态：全量补齐 `['-cmd', '.timeout 5000']` 与 `PRAGMA journal_mode=WAL;`，并在 CI 工作流启用 `--test-concurrency=4` 与 `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24=true`；
  - 在仓库内落地持久工作区规则 `.agent/rules/ci-zero-failure-gate.md`，强制后续所有开发会话遵守推送前全量单测门禁、SQLite 锁超时规范与推送后 CI 一次绿灯验收。

## [0.8.12] - 2026-11-19

### Fixed

- **用户发送的图片气泡内直接渲染高清缩略图并支持随时点开大图预览（`hub/web/src/controller.js` / `hub/web/src/styles/app.css` / `dsh-feishu/lib/workspace-ops.js`）**：
  - 彻底清除此前用户蓝色气泡内裸露的长串 `[手机端上传图片附件 (N 张)...]: - 📎 ... /Users/.../.dsh-uploads/...` 路径文本，改为自动解析并渲染为固定尺寸防抖缩略图卡片（同时支持发送瞬间的本地乐观预览与历史会话落盘加载）；
  - 点击任意自己发过的截图即可直接唤起文件预览抽屉查看高清大图、双指缩放或长按保存，并支持 `.dsh-uploads` 主路径与 `.user_uploaded` 备用路径双保险自动回退。
- **彻底根治查看会话时（图片加载 / 全文补齐 / 流式更新）突然往上跳回好几屏旧对话的顽疾（`hub/web/src/controller.js`）**：
  - 废弃以静态 `scrollHeight - scrollTop < 120` 判断是否在底部的脆弱逻辑（前序图片解码撑高或正文补齐会瞬间放大 `scrollHeight` 导致误判离开底部，进而在下次重绘时锁死旧 `prevScrollTop` 把画面拽回早期对话）；
  - 升级为基于**真实手势意图的状态机贴底锁（`chatPinnedToBottom`）** + `#chatMessages` 捕获阶段 `load` 事件与 `ResizeObserver` 实时贴底补偿：只要用户未主动手势上滑翻看历史，无论前序多少张截图陆续加载完毕还是流式消息持续增长，视口始终稳稳停留在最新消息底部；当用户主动上滑阅读历史或点击「加载早先记录」时，按底部相对高度差保持当前阅读段落纹丝不动。

## [0.8.11] - 2026-11-19

### Changed & Fixed

- **「AI 交付文档」与「Files With Changes」默认收起不展开 + 交付文档补齐折叠按钮 + 确认已阅按钮点击后消失（`hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - 进入任意会话时，底部的「📋 AI 交付文档 / Walkthrough (N)」与「📄 N Files With Changes」均默认收起为单行紧凑摘要栏，彻底解决多产物（如 15 份报告）铺满整屏的问题；
  - 为「AI 交付文档」标题栏新增一键展开/收起按钮（`展开 ⌄` ↔ `收起 ⌃`），支持点击整条标题栏或右侧胶囊随时展开查看全部交付文档；
  - 修复点击「确认已阅」后按钮仅变成绿色 `✓ 已确认` 仍占位置的问题——点击确认后该按钮立即彻底消失（仅在后续 AI 产生新文件改动时重新出现）。

## [0.8.10] - 2026-11-19

### Fixed

- **彻底修复「Files With Changes」卡片底栏按钮无效/错位问题（`hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - 将此前无点击事件的 `📄 N Files With Changes ⌃` 升级为可折叠/展开交互按钮，点击即可收起或展开文件明细（`⌃` ↔ `⌄`）并持久化保存状态；
  - 将此前与「查看改动」重复绑定到目录浏览的占位 `Accept all` 按钮改为真实的**「确认已阅」**（`✓ 已确认`）状态按钮：一键确认当前批次改动并自动收起卡片，若后续 AI 继续修改文件会自动重新点亮；
  - 「查看改动」升级为在文件抽屉内秒开**本会话改动文件专页**（支持点击任意文件直达预览或切回全目录浏览），同时修复 `openInChatFileDrawer()` 打开目录时未清理上次残留文件预览导致画面卡在旧预览的 Bug。

## [0.8.9] - 2026-11-19

### Changed & Fixed

- **重构会话底部「AI 交付文档 / Walkthrough」与「Files With Changes」卡片的浅/深色自适应配色、字体排版与防截断布局（`hub/web/src/styles/app.css` / `hub/web/src/controller.js`）**：
  - 移除此前硬编码的纯黑 `#18181b` 背景与 `#f8fafc` 行内亮字，全面改用主题语义变量（`--surface` / `--surface-2` / `--border` / `--text` / `--primary-soft`），使浅色模式下卡片自然融入聊天流、深色模式下自动切换高对比深色风格；
  - 将整行强迫等宽字体调整为系统原生无衬线字体，仅在 `+302 -165` 改动统计列保留 `tabular-nums` 等宽对齐；
  - 修复长文件名重复渲染与 `flex-shrink: 0` 无省略导致的右侧 `体验网页 ›` / `打开 ›` 被裁切出屏问题，确保右侧操作提示始终完整对齐显示。
- **文件预览抽屉支持「手动上拉手柄展开至近全屏」与一键展开/收起（`hub/web/src/components/Sheets.tsx` / `hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - 为 `#inChatFileSheet` 顶部手柄条与标题栏新增实时跟手**上拉展开**手势（`80dvh` ↔ `97dvh - safe-top`），支持展开态中度下拉回弹回默认高度、继续大幅下拉顺滑关闭，并新增手柄单击与右上角 `⤢` / `⤡` 按钮一键切换；
  - 抽屉展开至近全屏时，内嵌图片（`54dvh -> 76dvh`）、视频（`54dvh -> 74dvh`）与 HTML 预览（`62dvh -> 82dvh`）同步放大，代码与目录列表同步多显示近 20% 可视区域。

## [0.8.8] - 2026-11-18

### Fixed

- **彻底根治手机发送带图消息中途被后台升级重载打断导致文字与图片丢失的问题（`hub/server.js` / `hub/web/src/controller.js`）**：
  - 移除 `/sw.js` `activate` 阶段的强制 `client.navigate()` 页面跳转，并在前端 `hasActiveUserInputInProgress()` 中严禁在**会话页打开、相册选图中、存在未发图片附件或上传请求进行中**时执行任何后台自动重载；
  - 新增发前持久化保护发件箱（`dsh_inflight_outbox_v1` WAL）：点击发送后先将文字与压缩截图写入 `sessionStorage`，仅在服务端确认 `200 OK` 后才清除——即便发送中途断网、切后台被回收或强刷页面，重进后也会自动将未送达的文字与截图恢复回输入框；
  - 将带图指令跨洋上传超时从 `15s` 放宽至 `45s`，并将提示优化为发前显示 `⏳ 正在上传截图并发送…`、服务端确认送达后才提示 `🖼️ 已发送截图与指令`。

## [0.8.7] - 2026-11-18

### Fixed

- **修复点进对话「第 1 秒截断 280 字 vs 1 秒后跳变全文、底部交付卡片被挤压成两条细线」的问题（`hub/web/src/controller.js` / `hub/web/src/styles/app.css` / `hub/hub-core.js`）**：
  - 首屏通过 `lite=1` 秒开列表后，立即在后台静默升级一次完整热会话状态（48,000 字无截断）并将 SSE 实时流切换至非截断增量流，使点开任何近期会话第 0 秒即展示 100% 最终全文，彻底消灭 1 秒后正文突变与滚动跳动；
  - 修正热会话在保留最近 14 条完整消息时误标 `wireTruncated: true` 的问题，并在 `localStorage` 本地首屏缓存中保留前 8 个会话的完整正文与变更文件；
  - 为 `.chat-messages > *` 补齐 `flex-shrink: 0`，根治长回复超出屏幕高度时 Flexbox 将底部 `.agy-session-artifacts-card`（AI 交付文档卡片）与 `.agy-files-changed-card` 挤压成 `0px` 双横线的布局 Bug。

## [0.8.6] - 2026-11-18

### Changed

- **大幅提高列表下拉刷新阻尼与防误触阈值（`hub/web/src/controller.js`）**：
  - 新增前 `32px` 零弹出防误触死区，日常翻到列表顶部或随手下滑绝不抖动；
  - 第一段同步状态阈值由 `58px` 提升 `2.7 倍` 至 **`155px`**（且改为静默拉取不再闪烁顶部断线横幅），第二段清缓存强制重刷前端阈值由 `128px` 提升 `2.2 倍` 至 **`285px`**，并实时显示深拉蓄力百分比（`1%~99%` -> `⚡ 已拉满！`），需要真正使劲拉到底才会触发整页重载。

## [0.8.5] - 2026-11-18

### Fixed

- **彻底修复 iOS 主屏幕 PWA 会话详情页「左滑/右滑手势返回」无响应问题（`hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - 消除原版仅右边缘 `48px` 允许左滑及 `75%~width-48` 盲区限制，现支持在会话页任意位置**左滑（`dx < 0`）或右滑（`dx > 0`）** 双向顺滑跟手返回会话列表；
  - 为 `.chat-messages` 显式补齐 `overflow-x: hidden` 并移除对行内 `code` 的 `pan-x` 声明，根治长文本/链接撑宽导致整个消息流被误判为横向滚动容器而吞掉全部左滑手势的问题；
  - 新增单手拇指弧线起手容差、长按选字防误触保护，以及触屏按住期间暂缓 SSE / 历史补拉对 `#chatMessages` 的 `innerHTML` 重写，防止触点目标节点中途脱离 DOM 导致 `touchmove`/`touchend` 断流。

## [0.8.4] - 2026-11-18

### Added

- **主屏幕 PWA 二段式下拉刷新与深拉强制清缓存升新版手势（`hub/web/src/App.tsx` / `hub/web/src/styles/app.css` / `hub/web/src/controller.js` / `hub/server.js`）**：
  - 针对 iOS 添加到主屏幕后无地址栏刷新按钮的痛点，在主列表顶部新增二段式阻尼下拉交互：**轻拉（`>= 58px`）** 同步最新会话状态与实时流，**使劲深拉（`>= 128px`）** 触发震动反馈并一键清空全部本地 `CacheStorage` 强制拉取最新前端构建版本（同时完整保留 iOS Web Push 锁屏推送订阅）；
  - 在「设备与设置」底部版本栏同步增加 `🔄 强制刷新前端版本（清缓存重载）` 按钮，并在 `/sw.js` `activate` 清理旧壳缓存时主动调用 `WindowClient.navigate` 救活历史旧版窗口。

## [0.8.3] - 2026-11-18

### Added

- **新建远程任务支持远程目录树浏览与一键新建工作区文件夹（`hub/web/src/components/Sheets.tsx` / `hub/web/src/controller.js` / `dsh-feishu/lib/hub-agent.js`）**：
  - 在新建任务工作区栏新增 `📂 选择目录` 与 `＋ 新工作区` 双入口，支持逐级浏览远程电脑目录树并选定任意文件夹作为工作区，或指定父目录创建全新项目文件夹（`~` 自动展开、启动任务前自动 `mkdir -p` 创建目录）。

### Fixed

- **修复 `sw.js` 静态缓存名与 `initialUiBuild` 导致手机端卡在旧版前端包的锁死问题（`hub/server.js` / `hub/web/src/controller.js`）**：`/sw.js` 现动态嵌入当前构建号 `dsh-app-shell-v1-<uiBuild>` 并在激活清理旧壳后通知客户端，前端改为从实际加载的 `<script src="/assets/index-*.js">` 读取构建号并通过 `?_r=` 无感刷新切换新版。
- **跨洋 1080p60 超高码率视频 HLS 零卡顿调优（`dsh-feishu/lib/hls-streamer.js`）**：将 HLS 切片步长优化为 `4s` 并增设手机预览 `-fpsmax 30` 限帧（单片约 `400 KB` 即可提供 `4.0 秒` 播放缓冲，减少 50% 跨洋请求握手开销）。
- **补齐滑卡批阅模式（`Triage Deck`）全英文界面本地化联动（`hub/web/src/triage-deck.js` / `hub/web/src/components/TriageDeck.tsx` / `hub/web/src/controller.js`）**。
- **修复手机会话详情页手势侧滑返回失灵与首次打开空白需轻触才渲染的问题（`hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：放宽会话右滑返回起手热区并支持右边缘左滑返回，移除导致 iOS WebKit 离屏图层瓦片空白的遗留 `-webkit-overflow-scrolling: touch` 并增补滑入动画完成后的强制瓦片刷新。

## [0.8.2] - 2026-11-18

### Added

- **行业标准 HLS（`m3u8 + 2s .ts`）跨平台自适应视频流引擎与本地缓存自动回收（`dsh-feishu/lib/hls-streamer.js` / `hub/server.js` / `hub/web/src/utils/hlsPlayer.js`）**：
  - 纯 Node.js `< 1ms` 解析 ISO BMFF `mvhd` 总时长并立即生成完整 `#EXT-X-ENDLIST` VOD 播放列表，低码率兼容视频直接 `-c:v copy` 无损秒切，百 MB 级高码率成片采用 `ffmpeg -hls_flags temp_file+independent_segments` 渐进式 `2s` 切片（单片约 `250–400 KB`，首片 `< 300ms` 产出，支持任意拖动进度条按需跳切与离开页面 `25s` 自动停编码释放 CPU）；
  - 苹果 iOS / macOS Safari 走系统原生 HLS 内核零开销播放，Windows / Linux / Android / Chrome / Edge / 飞书内置浏览器按需懒加载内置 `hls.js` MSE 引擎播放，遇未升级旧版节点自动无感回退 `/fs/stream`；
  - 内置 `~/.dsh/cache/hls` 及时自动清理机制（空闲 `2 小时` 过期、`512 MiB` 容量上限与 `24` 个目录上限 LRU 淘汰、每 `10 分钟` 后台定时巡检，同步清扫 `cache/thumbs` 中残留的超时 `.tmp-*.mp4` 文件）；
  - 为 Host SSE（`isHostMode`）、`/fs/stream` 与 `/fs/hls/*` 补齐 `X-Accel-Buffering: no` 与 `TCP_NODELAY`，并在 WebRTC 局域网候选中过滤代理虚拟网卡（`utun` / `198.18.x.x`，保留物理网卡与 Tailscale `100.64.0.0/10`）。

## [0.8.1] - 2026-11-18

### Performance

- **根治每次升级后首次打开链接慢的三段式瀑布流（`hub/server.js` / `hub/hub-core.js` / `hub/web/index.html` / `hub/web/src/controller.js`）**：
  - 升级 `/sw.js` 为自动注册的原子级 `Stale-While-Revalidate` 应用壳缓存（`dsh-app-shell-v1`），老用户升级后点开直接从手机本地闪存 `< 100ms` 瞬时渲染，后台原子预热全套新哈希 JS/CSS 后再切换壳缓存；
  - 在 `index.html` `<head>` 中与下载 JS/CSS 同步并行发起 `/api/state?lite=1`（`window.__dshPreloadState`），消除等待 JS 下载解析完才拉取状态的串行跨洋回合；
  - 深度瘦身 `lite=1` 状态包（剥离闲置 `lastFilePreview`、`lastFsListing`、大体积 `recentResults` 及冷会话冗余摘要），体积再降约 65%；
  - 服务端内置静态资源内存级 Brotli-6 / Gzip-9 预压缩缓存，并在启动后 `800ms` 自动请求 `PUBLIC_URL` 预热边缘 CDN 缓存。

## [0.8.0] - 2026-11-18

### Added

- **滑卡批阅模式（`Triage Deck`）（`hub/web/src/components/TriageDeck.tsx` / `hub/web/src/triage-deck.js` / `hub/web/src/styles/triage-deck.css`）**：
  - 在筛选栏左侧新增四宫格入口，支持以沉浸式手势卡片栈逐张快速处理待审批命令、多选提问卡、未读结论与中断任务（右滑批准/已读、左滑跳过、`↩ 撤回` 与原地详情抽屉）。
- **原生全尺寸高清光栅 PNG 应用图标（`hub/web/public/` / `hub/server.js` / `hub/web/index.html`）**：
  - 内置 `180×180` `/apple-touch-icon.png`、`192×192` `/icon-192.png`、`512×512` `/icon-512.png`、`32×32` `/favicon-32x32.png`、`/favicon.ico` 与高清矢量 `/icon.svg`，彻底修复 iOS Safari「添加到主屏幕」拒收 SVG 图标导致退化为灰色字母 `D` 的问题。

### Fixed

- **手机端跨洋弱网首屏秒开、独立验密防误报与 SSE 序列对齐防卡死（`hub/hub-core.js` / `hub/server.js` / `hub/web/src/controller.js`）**：
  - 新增 `/api/state?lite=1` 与 `/api/events?lite=1` 首屏精简传输协议，首屏体积降低约 75%，点开历史或运行中长对话时自动按需无感拼接完整上下文；
  - 新增超轻量 `POST /api/auth/verify` 验密接口与 Token 代数防竞态保护，消除慢网下误报「密码错误」及未登录态 `401` 轮询风暴；
  - 修复 `lite=1` 模式下 SSE `stateSeq` 不对齐引发的反复重拉与并发 `/transcript` 阻塞，限制本地快照缓存有效期为 `1 小时`，并补齐 iOS 切回前台（`visibilitychange` / `pageshow`）即时静默同步。
- **热更新零白屏保护与指南首选 Railway 调整（`hub/server.js` / `hub/web/index.html` / `hub/web/src/controller.js` / `README*`）**：
  - 移除服务端 `uiBuild` 更新时强行打断当前前台页面的 `window.location.reload()`，改为退入后台且无未发草稿时无感更新；
  - 服务端新增旧哈希 `/assets/index-*.js|.css` 的 `no-store` 平滑兜底与静态资源 `HEAD` 支持，前端新增 `vite:preloadError` 自动重试与首次解锁同步骨架态，并将部署文档第一推荐方式统一调整为 Railway。

## [0.7.9] - 2026-11-18

### Fixed

- **修复语音播报（`🔊 播报`）朗读带代码的 AI 回复时中途自动停掉的问题（`hub/web/src/utils/speech.js` / `hub/web/src/controller.js`）**：
  - 将活跃 `SpeechSynthesisUtterance` 实例存入全局强引用池 `window.__dshPinnedUtterances`，防止后台 SSE 状态更新触发浏览器 JS 垃圾回收（GC）导致播报半截哑火；
  - 将一次性批量入队改为逐句接力串联（`speakChunkAt`）+ `900ms` 防假死看门狗（自动恢复 `paused` 挂起与漏触发 `onend`）+ 单句合成异常自动跳过续读，并对中英高频切换的代码解释在 iOS WebKit 上按句切分、在 Chromium / WebView 上限制单片 `<= 11s` 彻底避开 15 秒超时掐断；
  - 按 CommonMark §4.5 规范重写代码块围栏配对（核对反引号长度并放行单行 ```` ```html``` ```` 行内代码），杜绝嵌套代码块或代码内模板字符串反引号把后半篇正文吞掉（4 行以上代码块自动口语化提示行数与语言）；清理 `<video>` 等尖括号与 `{ } [ ] | =` 符号防止触发系统 TTS SSML 解析中断，并修复 `video.src` / `res.ok` 被误判为文件后缀的问题；
  - 默认播报模式切换为 **`📖 全文`**（`dsh_tts_mode_v2`，保留一键切换 **`⚡ 重点`** 摘要），并在播报期间持有 `navigator.wakeLock` 防止手机 30 秒自动息屏挂起语音。

## [0.7.8] - 2026-11-18

### Added

- **零外部依赖 WebRTC `RTCDataChannel` 点对点音视频直连引擎（`dsh-feishu/lib/webrtc-p2p.js` / `hub/web/src/utils/webrtcMedia.js` / `hub/hub-core.js`）**：
  - 纯 Node.js 内置模块实现完整 WebRTC 数据通道协议栈（ICE Lite/Full 连通性校验 + STUN `srflx` 公网打洞 + DTLS 1.2 `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` 含 RFC 7627 `extended_master_secret` + SCTP CRC-32c / DCEP / 滑动窗口 `SACK` 确认与快速重传），零 npm 运行时依赖；
  - 新增 `POST /api/hosts/:hostId/fs/rtc-offer` 信令协商接口（支持 `mediaTicket` 与 `HUB_TOKEN` 双鉴权），手机在线看视频（`⚡ P2P 极速直连 · 零缓冲秒播`）与无损下载视频（`⬇️ 保存/分享视频`）优先直连电脑跑满局域网 / Tailscale / 国内直连带宽，UDP 受阻时 `1.5s` 内无感回退 HTTP 小分片流水线。

### Fixed

- **根治跨洋 Cloud Run 在线看视频与下载视频频繁 `504` 超时失败（`dsh-feishu/lib/workspace-ops.js` / `dsh-feishu/lib/hub-agent.js` / `hub/hub-core.js` / `hub/web/src/controller.js`）**：
  - 将视频在线播放单次 `HTTP 206` 分片上限由 `16 MiB` 下调为首包 **`1 MiB`**（秒拿 `moov` 与首帧）+ 后续每片 **`2 MiB`**，彻底避开 Google Cloud Run HTTP/1.1 整包请求体缓冲在跨洋上行波动时撞击 `60s` 网关超时；
  - 实现预览与下载分流：`> 4 MiB` 视频手机在线观看默认走 `720p` 硬件加速极速秒看流（`?preview=1`，支持一键切换 `🎞️ 尝试原片直出`），点击 `⬇️ 保存/分享视频` 始终保存 100% 无损原片，并升级为 **`2 MiB × 3` 路并发拉取 + 单片 3 次指数退避自动重试 + `navigator.wakeLock` 防息屏断流**；
  - 新增 Host SSE `event: fs_abort` 断流信号透传，手机端超时或划走时立即在 Mac 端 `abort()` 掐断进行中的 `/api/fs-tunnel` 上传流并销毁本地文件读取流，防止僵尸分片堵死上行带宽；
  - 修复 `<video onerror>` 将网络 `504` 波动误判为编码不兼容进而对标准 H.264 视频盲目触发 `?transcode=1` 全片重压的问题，并放开 `/tmp` 及系统临时目录下安全音视频/图文产物的只读预览与下载。

## [0.7.7] - 2026-11-17

### Fixed

- **修复已发送消息偶发残留在输入框草稿中的问题（`hub/web/src/controller.js` / `hub/web/src/components/ChatStage.tsx`）**：
  - 修复手机 5G 传图或发完即切后台/锁屏导致请求体虽已送达服务端执行、回包却被系统中断（`Load failed`）进而把已发文字误回填输入框并在 `visibilitychange` / `pagehide` 重新写入 `dsh_draft_v1_` 草稿的问题；
  - 修复 iOS 系统键盘语音听写/中文输入法在未失焦状态下点「发送」后异步延迟回写缓冲文本及 `composerDraftTimer` 竞态的问题；
  - 新增基于会话尾部消息基线计数的 `reconcileDeliveredComposerDraft` 自动对账清理（同步自动清除 `v0.7.6` 及更早版本已残留在手机 `localStorage` 里的旧消息草稿，同时保留用户真正重打的同词未发草稿）。

## [0.7.6] - 2026-11-17

### Fixed

- **交付文档胶囊去重与长文件名省略号修复（`dsh-feishu/lib/antigravity-ide.js` / `hub/web/src/utils/markdown.ts` / `hub/web/src/styles/app.css`）**：
  - 修复自定义 `.md` 产物标题拼成 `stem: stem.md`、在每步工具层提前注入 `📋 **[...](...)**\n> summary` 导致正文自身已带文件链接时重复渲染两次，以及 `📋` 与行内胶囊拆行、Flex 容器未包内联省略层导致长文件名被半字硬裁切的问题；同时前端 `formatAssistantText` 新增兼容去重清洗，无需等待远端旧版守护进程升级即可立即生效。
- **手机端长按保存图片失效与误选右上角「`📎 引用`」修复（`hub/web/src/controller.js` / `hub/web/src/styles/app.css`）**：
  - 修复 `setupSheetSwipeDismiss` 无滑动死区导致手指微颤打断图片长按，以及 iOS 主屏幕独立应用模式（Standalone PWA）屏蔽 `<img>` 原生菜单并向最近可选文字回退选中 `📎 引用` 的问题；支持主屏幕模式长按图片 `450ms` 预取文件并在松手时直接唤起系统原生保存/分享面板，同步在图片预览栏新增一键 **`⬇️ 保存图片`** 按钮，并为工具栏/面包屑补齐 `user-select: none`。
- **未发送上传图片跨会话串台与切回丢失修复（`hub/web/src/controller.js`）**：
  - 将聊天输入框待发送图片由全局单数组改为按 `sessionId` 独立隔离（`chatAttachmentsBySession` + `sessionStorage` 草稿持久化），切换其他会话不再带走当前未发图片，切回原会话时图片与待发送文字完整保留。

## [0.7.5] - 2026-11-17

### Added

- **iPhone 锁屏通知与飞书推送卡片高信噪比提纯引擎（`hub/push-formatter.js` / `hub/hub-core.js` / `dsh-feishu/lib/bridge.js`）**：
  - 单台电脑自动隐藏冗余机器全名（多机接入时智能消歧显示如 `办公·MBP · `），自动剥除会话标题重复项目/时间戳前缀、Markdown 标记、代码块、`file://` 长路径、环境变量前缀、`run_command (BypassSandbox)` 内部代号与开场客套话，并自动保留句末追问；双端屏蔽后台子智能体（Subagent）通知、为未确认瞬态审批增加 `1.5s` 防闪断去抖、按 `session-<id>` 自动顶替同会话过期横幅、修复 `running → approval → idle` 完成漏推问题；飞书长回复（`> 450` 字）推送卡片改为顶部直接露出 3 行核心结论 + 底部折叠完整正文。

### Fixed

- **手机原生语音识别防截断与同音改字去重（`hub/web/src/hooks/useVoiceInput.ts` / `controller.js`）**：
  - 移除松手后 `380ms` 强行 `abort()` 截断逻辑，改为监听系统整句级同音字修正定稿（`isFinal: true`）或 `onend` 后 `60ms` 极速发送（保留 `1200ms` 防挂起兜底）；为 `mergeSpeechResults` 增加最长公共子序列对齐与多候选置信度择优（`maxAlternatives = 3`）防止系统回溯改字时错句与正句重复拼接；换气断流自动续接延迟由 `150–180ms` 压至 `25ms`；补齐连续听写直接点击「发送」（`flushVoiceInputBeforeSend`）与连按两条语音的尾音收尾保护。

## [0.7.4] - 2026-11-16

### Added

- **AI 回复零配置纯算法语音播报（`hub/web/src/utils/speech.js` / `controller.js`）**：
  - 在每条 AI 回复底部紧邻 `📋 复制全文` 新增 **`🔊 播报`** 按钮，基于零 LLM、零人工词表的结构化 Markdown AST 清洗、词法可发音度分类与 TextRank 图排序摘要算法（`< 5ms`），支持 **`⚡ 重点` / `📖 全文`** 切换、优选系统神经网络单嗓子不断气直读、语音输入防串音自动停播，以及 `onboundary` + 已播时长双保险的**原地无损倍速切换（`1x / 1.25x / 1.5x`）**。

### Fixed

- **Cloud Run 反向文件隧道断连清理、多 `language_server` 摘要仲裁与内嵌视频懒加载（`hub/server.js` / `hub/hub-core.js` / `antigravity-ide.js` / `deploy-cloudrun.sh`）**：
  - 透传客户端断开 `AbortController` 信号并及时回收 `/api/fs-tunnel` 流槽位；多实例 `language_server` 按 `lastModifiedTime` 与活跃状态确定性择优；内嵌 `<video>` 改为 `preload="none"`；Cloud Run 默认升级为 `1Gi` 内存、`200` 并发与 `--cpu-boost`。
- **CI 发布防并发撞车与 README 折叠历史记录（`publish-npm.yml` / `docker-publish.yml` / `README*.md`）**：
  - 增加 GitHub Actions 工作流级 `concurrency` 互斥锁与 `EPUBLISHCONFLICT` 幂等保护，并将中英文 README 历史更新记录收敛为单行 `<details>` 折叠面板。

## [0.7.0] - 2026-11-12

### Added

- **全面支持上架 DSH Market 与官方 `dsh plugin` 一键安装（根目录标准 DSH Bundle 规范）**：
  - 仓库根目录补齐标准 DSH 插件清单与元数据（`package.json` 的 `dsh.bundle.patch`、`engines.dsh: ">=0.2.0"`、`exports`、`icon.svg`、`locale/en.json`、`locale/zh.json`、`locale/zh-CN.json`、`cordis.patch.yml` 与 `index.js`），支持通过 DSH 插件市场或 `dsh plugin --profile desktop add github:oscarka/deepseekharness-remotecontrol` 直接一键安装启用，同时完整兼容现有 Cloud Run / Docker / Railway 零依赖部署与 `connect-host.sh` 守护进程。
- **插件市场用户「零配置局域网总控台」即装即用模式（`dsh-feishu/lib/local-hub.js` / `dsh-feishu/index.js`）**：
  - 从 DSH 插件市场安装后若尚未配置远程 `hubUrl` 或飞书应用，插件自动在本机嵌入式拉起零依赖总控台（默认监听 `8788`，端口冲突时智能复用同机已启动的本地总控台或自动回退空闲端口），自动生成并持久化本机管理员密码（`~/.dsh/local-hub.token`）与 24 小时免密扫码配对链接（`~/.dsh/local-hub-info.json`），手机连同一 Wi-Fi 打开链接即可免配置直接遥控本机 DSH、Antigravity、Codex、Claude Code、WorkBuddy 与豆包；当用户后续配置 Cloud Run / Railway `hubUrl` 时无缝切换至云端跨网模式。

## [0.6.9] - 2026-11-12

### Added

- **零依赖智能媒体探测与三档自适应兼容流引擎（`workspace-ops.js` / `controller.js` / `filePreview.ts`）**：
  - 纯 Node.js 零外部依赖解析 ISO BMFF（`.mp4` / `.m4v` / `.mov`）盒子结构与 `avcC` 编码档位（`< 2ms`），自动分流 **L1 原画直出**（`H.264 yuv420p + faststart`）、**L2 无损毫秒级重封装**（`ffmpeg -c copy -movflags +faststart`，解决 `moov` 索引在文件尾或 `.mov` 容器）与 **L3 硬件优先兼容转码**（macOS `h264_videotoolbox` 硬件加速 → 跨平台 `libx264` 偶像素缩放保底 → macOS 原生 `/usr/bin/avconvert Preset1920x1080` 免依赖兜底，彻底解决 Blender / OpenCV 默认导出 `H.264 High 4:4:4 yuv444p`、`mp4v`、`hev1`、`.webm`、`.mkv`、`.avi` 在 iOS Safari 无法播放的问题），并内置并发请求单航道锁（Single-Flight Lock）与前端 `<video>` 错误 + 黑屏双保险自动降级。

### Changed

- **全链路真流式穿透隧道（True Stream Piping）与大文件多段无损拼接下载（`server.js` / `hub-core.js` / `hub-agent.js` / `controller.js`）**：
  - 移除 `/api/fs-tunnel/:reqId` 原先整块缓存在云端内存的 `readRawBodyBuffer` 存储转发，改为 `createReadStream` → `Readable.toWeb` → `stream.pipeline` 零缓冲直通转发，首字节响应（TTFB）降至 `< 100ms`，彻底消除跨国大视频上传引发的 `15s 504` 超时与云端内存峰值；`download=1` 遇到 `> 16 MiB` 文件返回 `HTTP 206` 时，前端自动循环拉取后续 `Range` 分片并无损拼装原始字节（规避 Cloud Run HTTP/1.1 `32 MiB` 网关单请求上限与 `16 MiB` 截断）。
- **无状态确定性媒体票据（Stateless Deterministic `mediaTicket`）**：
  - `HubCore` 基于 `HUB_TOKEN` 通过 HMAC-SHA256 确定性派生 `mediaTicket` 签名密钥（无密码本地模式持久化 `mediaSeed`，修改管理员密码时立即轮转失效），Cloud Run 缩容冷启动、Railway 重部署或多实例负载均衡下手机已打开页面的图片/视频流不再出现偶发 `401`。

## [0.6.8] - 2026-11-12

### Added

- **接入「豆包电脑版 (Doubao Desktop)」只读观测适配器（`doubao-adapter.js` / `harness-router.js` / `session-labels.js`）**：
  - 自动发现并解析本机豆包电脑版会话记录与 `aiboard` 编程任务，内置增量单文件 LevelDB + 沙盒元数据缓存与 `300ms` 监听防抖、`10 分钟` 异常强退僵尸运行态超时清理、纯闲聊会话空 `cwd` 隔离，以及观察态聊天框自动隐藏语音/图片发送栏与设置页第 6 行能力边界展示。
- **手机端 HTML 网页交互预览与全屏体验（`html-sandbox.js` / `markdown.ts` / `Sheets.tsx` / `controller.js` / `server.js`）**：
  - 全面覆盖 3 种场景：① 对话内 ```` ```html ```` 代码块右上角直接点 **`🌐 交互预览`**；② 对话中的 `.html` 本地路径胶囊（`` `demo.html` `` / `[index.html](file:///...)`）与产物卡片点 **`🌐 体验网页 ›`**；③ 文件抽屉或「项目文件」页直接打开 `.html` 文件。
  - 采用无同源权限的隔离沙盒 `<iframe sandbox="allow-scripts allow-forms allow-modals allow-popups" srcdoc="...">`（阻断读取 `HUB_TOKEN` 与 `localStorage`），自动补全移动端自适应 `<meta name="viewport">`，通过只读短效 `mediaTicket`（服务端精准下发 `Access-Control-Allow-Origin: *`）自动重写相对路径 CSS/JS/图片资源，并内置带顶部安全区 **`‹ 返回对话`** 栏与 **`</> 源码` / `🌐 预览`** 一键切换的 `#htmlPreviewOverlay` 全屏浮层。

### Fixed

- **修复手机 / iOS 主屏幕 PWA 点击「下载视频 / 下载文件」跳入无返回键系统预览死胡同页的问题（`controller.js`）**：
  - 移除会导致独立全屏窗口顶层跳转的裸 `<a href="...download=1" download>` 链接，改为原地流式 `fetch`（实时显示百分比进度）后直接唤起手机系统原生分享/保存面板（支持一键「存储视频」到系统相册、「存储到“文件”」、AirDrop 或微信发送；大文件蜂窝网络超时自动降级为二次轻触 `0ms` 瞬时拉起面板），全程不离开当前对话与预览页。

## [0.6.7] - 2026-11-12

### Fixed

- **会话列表排序优先级修正**（`session-labels.js` / `controller.js`）：将置顶会话（`📌 已置顶`）真正固定在列表最顶部（置顶组内仍按状态紧急度排序），并将未读完结结论 / 中断会话（`🔵 已出结论` / `⚠️ 中断待继续`）排在后台 `● 运行中` 会话之上，避免刚跑完出结论或手动置顶的对话被后台长任务挤到下方。
- **「设备与设置 → 各后端功能边界（诚实矩阵）」与电脑详情徽章同步更新**：补齐五大工具（`DSH`、`Antigravity IDE`、`Codex`、`WorkBuddy`、`Claude Code`）官方品牌矢量徽章与最新能力状态（`Codex` 与 `WorkBuddy` 均已完整支持手机审批与实时插话），并同步刷新 README 中英文配图。

## [0.6.6] - 2026-11-12

### Changed

- 全新重构「✨ 新建远程对话任务」半屏面板（`Sheets.tsx` / `controller.js` / `app.css`）：
  - 合并顶部「💻 执行电脑」与「⚡ 执行引擎」为双行紧凑结构化卡片
  - 「📁 项目工作区」改为单行横滑胶囊 + `全部 (N) ▾` 独立带搜索抽屉（`#newTaskProjectPickerSheet`），告别多项目折行刷屏并把首屏空间留给大号任务输入框
  - 输入卡片内置底栏工具条（`🤖 模型`、`🖼️ 截图`、`🎤 语音`）：保留原生 `<button>` 直接唤起手机系统语音识别（免弹键盘、录音态红底脉冲 `⏹ 停止`），并优化模型简称清洗以保留 `(High)` / `(Low)` 档位与精确版本号

### Fixed

- 修复腾讯 WorkBuddy 存活进程心跳文件（`~/.workbuddy/sessions/<pid>.json`，每 30 秒刷新 `lastHeartbeat`）被误导入为幽灵会话并持续排在会话列表顶部的 Bug（`WorkBuddyAdapter` 跳过进程心跳锁文件并保持真实会话历史时间戳，`HubCore` 服务端双保险过滤旧节点上报的 `workbuddy:<pid>` 空记录）

## [0.6.5] - 2026-11-12

### Fixed

- 修复 iOS Safari 网页语音识别（`webkitSpeechRecognition`）转文字缺少标点符号的问题（`useVoiceInput.ts`）：
  - 新增 `650ms` 说话停顿实时断句检测器（停顿换气时在绿色气泡内实时补上逗号 `，` 或问号 `？`，且兼容苹果对断点前同音字的动态修正）
  - 新增多分段衔接标点（`mergeSpeechResults`）、中文连读疑问分句自动加问号（如 `…吗？…`）与松手收尾句末标点补全（`？` / `。`，自动剥离悬空尾逗号，同时开启标准 `unspokenPunctuation = true`）

## [0.6.4] - 2026-11-11

### Added

- 手机端升级为**微信同款「按住 说话」语音交互**（`useVoiceInput.ts` / `ChatStage.tsx` / `app.css`）：
  - 底部输入栏支持一键切换「`🎙️ 按住 说话`」大按钮模式与「`⌨️ 打字`」键盘模式（手机端默认开启按住说话，记忆用户偏好，有未发草稿时自动展露文本框）
  - 按住按钮立即唤起微信风格全屏录音浮层：绿色语音气泡实时展示已识别文字与动态声波动画（按住期间停顿换气同样无缝续听不断流）
  - 完整支持三向手势操作：**直接松手 → 立即发送消息**（内置 380ms 尾音收尾缓冲确保最后半句不漏字 + `abort()` 强制熄灭麦克风红点）、**左滑松手 → 取消不发**、**右滑到「文」松手 → 填入输入框修改后再发**（发完自动切回按住说话条）

## [0.6.3] - 2026-11-11

### Fixed

- 修复手机端语音识别在说话中途换气/短暂停顿时自动中断的问题：开启 `continuous = true` 持续听写模式，新增 iOS Safari 静默断流（`onend` / `no-speech`）180ms 无缝续接新实例机制与 `mergeSpeechResults` 累积叠字去重算法，并改为按每次说话动态顺延 60 秒空闲看门狗（直到用户主动点 `⏹` 或直接点「发送」才结束）

## [0.6.2] - 2026-11-11

### Fixed

- 恢复手机端点击 `🎤` 直接调用系统自带原生语音识别（`SpeechRecognition` / `webkitSpeechRecognition`）而无需弹起软键盘的能力（移除 `useVoiceInput.ts` 中的 `isMobileTouch` 人为封锁与 `<label>` 强制弹键盘行为，彻底清理所有第三方输入法提示文案，新增 `audio-capture` 麦克风占用明确提示）
- 优化 `applyLangToDom` 与 `autoGrowComposer`：默认中文模式下跳过每次 SSE 推送的全页面 DOM 遍历且绝不改写聚焦输入框的 `placeholder` 属性，流式输入/听写期间避免无谓高度重算，防止打断系统听写

## [0.6.1] - 2026-11-11

### Changed

- 精简会话列表与头部信息架构，全面升级官方品牌矢量图标体系（抽离独立模块 `hub/web/src/utils/session-labels.js`）：
  - 内置 Antigravity IDE、腾讯 WorkBuddy、OpenAI Codex、Claude Code、DeepSeek Harness 5 套官方矢量 `<symbol>` 图标（采用 `24×24` 离屏视口容器保障 iOS Safari WebKit `<mask>` / `<filter>` 零裁剪渲染，并为聊天头 `#chatSub` 增加增量 DOM 比对防流式重绘闪烁）
  - 会话列表标题自动剥离与下方 `📁 工作区` 标签重复的 `<project> / ` 前缀，消除双倍冗余
  - 多机视图下的电脑徽章自动简写（如 `cc的MacBook Air` → `Air`；多台同型号 Mac mini 智能区分归属前缀并兼容拼音 `de` 主机名，如 `digtal·Mini`、`no2·Mini`，告别双重省略号截断）
  - WorkBuddy 时间戳工作区目录（`YYYY-MM-DD-HH-mm-ss`）智能浓缩：今日显示 `11:59`，同年份跨日显示 `11/10 15:09`（避免多会话筛选胶囊同名碰撞），跨年显示 `2025/12/31 09:05`

## [0.6.0] - 2026-11-11

### Added

- 实现真正的 **SSE 增量状态推送 (`event: state_delta`)**：新增服务端差分引擎 `hub/delta-state.js` 与前端无损合并器 `hub/web/src/state/delta-merge.js`，`/api/events?delta=1` 仅推送发生变更的主机元数据与单条会话（压缩后每次更新仅 `~1–3 KB`，相比此前全量广播降低 **98%+** 移动端实时流量），内置单调递增 `stateSeq` 连续性校验与断序自动回退 `/api/state` 自愈能力
- 推进前端 `controller.js` 模块化拆分：抽离 `hub/web/src/state/delta-merge.js`、`hub/web/src/utils/image-compress.js` 与 `hub/web/src/utils/semver.js` 独立模块

### Fixed

- 彻底修复移动端「已出结论」长回复内容被截断的问题：
  - `HubCore.compactBridgeStateForWire` 将每个主机前 6 条、所有运行中/待审批、以及最近 60 分钟内刚出结论或活跃的会话均纳入热会话保护，最新回复与结论配额恢复至完整 **`48,000` 字**（零截断）
  - 在 `renderActiveChatStage` 渲染阶段增加 `_wireTruncated` 自动检测与静默全文回填（`hydrateColdSessionTranscript`），即使直接停留在会话内跨状态切换或打开早先冷门历史会话也自动补齐 100% 原始全文
- 修复移动端发送高分辨率截图/长截图后偶发卡死、导致短时间内打不开页面的问题：
  - `compressImageFile` 改为低内存 `URL.createObjectURL` 异步解码 + iOS WebKit 安全像素面积上限（`3.6M px`，规避 Safari `16.7M px` Canvas GPU 进程崩溃白屏）+ 绘制后立即释放显存（`canvas.width = 0`）+ 自适应阶梯 JPEG 压缩，并禁止解码失败时回退裸发数 MB 原始图片
  - `dispatchHostCommand` 增加 `AbortController` 请求超时保护（附图 15 秒 / 普通指令 10 秒 + `cache: 'no-store'`），杜绝移动网络代理偶发卡包拖死 iOS Safari 复用的单条 HTTP/2 连接
  - 在版本热更新 `location.reload()`、`pagehide` 与 `beforeunload` 前显式调用 `closeSSE()`，根除幽灵双路 SSE 并发占满带宽

## [0.5.9] - 2026-11-11

### Fixed

- 修复多主机大工作区下移动端前台频繁弹出「网络连接中断，正在自动重连…」的问题：
  - `HubCore.compactBridgeStateForWire` 区分活跃会话与冷门历史会话预算（活跃会话保留 14 条详情，冷门空闲会话压缩为 3 条短摘要并支持点开对话时毫秒级静默按需回填全文），将 3 台电脑 65+ 会话的 `/api/state` 与 SSE 单帧压缩体积从 ~1MB 降至 ~100–200KB
  - `hub/server.js` 为浏览器 `/api/events` SSE 增加首帧立即推送 + 450ms 多主机心跳突发合并节流、`TCP_NODELAY`、`X-Accel-Buffering: no` 与 12 秒保活 `ping`
  - 前端 `fetchState()` 升级为单飞去重 + 12 秒 `AbortController` 超时 + 350ms 自动静默重试 + SSE 存活感知防抖（SSE 正常收包时绝不因后台兜底拉取偶发重置而误报断网横幅），并消除点击审批/发消息后的重复 `/api/state` 并发洪峰与 240 秒 SSE 轮转时的冗余拉取
- 优化移动端「设备与设置」主机一键升级版本号语义比对（`compareSemver`），支持直接从手机一键触发旧版 Mac mini 拉取最新 `main` 并热重启守护进程

## [0.5.8] - 2026-11-11

### Added

- 完善腾讯 WorkBuddy（v5.9.3）真机生产闭环：通过 `ACC_PRODUCT_CONFIG_PATH` 隔离独立 `workbuddy-cli` OAuth 凭证（与桌面端钥匙串凭证互不覆盖，支持自动弹浏览器授权与 `node dsh-feishu/daemon.mjs --workbuddy-login` 一键独立预授权）、按会话 `cwd` 隔离 `codebuddy --serve` 进程池（含进程退出与断连自动驱逐重拉，覆盖新建、追问与实时插话）、手机新建会话自动创建 `~/WorkBuddy/<时间戳>` Playground 目录，以及 `workbuddy.db` 与 `.jsonl` 双向落盘同步

## [0.5.7] - 2026-11-11

### Fixed

- 修复 iOS 主屏幕模式（Standalone PWA）点击语音按钮无法唤起系统键盘的问题：移动端统一采用手机自带键盘 / 豆包语音输入，升级为原生 `<label for>` 无拦截焦点关联并适配灵动岛安全区引导提示
- 修复电脑端先点审批、手机端再点残留按钮导致回退敲入数字 `"1"` 的竞态问题（待审批轨迹缓存缩短至 `350ms`，已处理审批幂等返回 `alreadySettled: true` 绝不触发模拟按键）
- 修复单元测试在宿主环境变量继承及空 `dshHome` 配置下的测试隔离问题

## [0.5.6] - 2026-11-11

### Fixed

- 修复 `/api/events` SSE 长连接满 300 秒被 Google Cloud Run 强制截断（`Truncated response body`）导致复用同一 HTTP/2 连接的 iOS 移动端 `POST /command` 偶发抛出 `Load failed` 审批异常报错的问题（新增 240 秒服务端优雅轮转 `event: rotate` + 浏览器与 Host 端平滑换流）
- 为 `dispatchHostCommand` 与 `HubCore.queueCommand` 增加客户端幂等 `id` 去重及网络闪断自动静默重试，消除手机唤醒/切网瞬间的偶发红字报错

## [0.5.5] - 2026-11-11

### Added

- 独立反向 HTTP 流式文件与媒体直连隧道（`/api/hosts/:hostId/fs/list|read|stream` + `/api/fs-tunnel/:reqId` + Host SSE `event: fs_req` 0ms 唤醒）
- 移动端原生视频预览与拖动分片秒播（`HTTP 206 Partial Content` + `Accept-Ranges: bytes` + `ETag` `304` 协商缓存 + `ffmpeg` / macOS `avconvert` 一键 H.264 转码兜底）
- 保长截图清晰度的 `sips` 智能缩略图（`> 300KB` 位图自动压缩并保留无损原图一键切换）、`walkthrough.md` 增量热缓存预热，以及不暴露 `HUB_TOKEN` 的短效只读 `mediaTicket` 票据
- OpenAI Codex（`codex app-server` JSON-RPC）与腾讯 WorkBuddy（ACP HTTP+SSE）全托管流式控制、实时插话与移动端权限审批支持

### Fixed

- 修复移动端/跨 Cloud Run 发送消息时，在「Host 心跳拉走指令 ~ 会话日志落盘回传」空窗期内气泡先消失再重现的问题（新增 `inflightCommands` 桥接与同名短句基线计数防误删）
- 修复 `deploy-cloudrun.sh` 升级已有 Cloud Run 服务时未保留线上 `HUB_TOKEN` 的问题

## [0.5.4] - 2026-11-10

### Added

- Antigravity IDE `walkthrough.md` 及产物文件在移动端对话气泡内的可点击胶囊与 Markdown 原生渲染预览
- 会话级模型双向同步（Antigravity IDE LanguageServer / DSH 会话模型识别与持久化）
- 首屏 `0ms` 本地快照瞬时渲染，彻底消除移动端浏览器打开时的白屏等待
- 中英双语 README（`README.md` / `README.zh-CN.md` / `README.en.md`）、`FAQ.md`、`SECURITY.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md` 与 `LICENSE`（MIT）

### Changed

- 极速心跳与增量同步（`v0.5.3`）：稳态网络流量降低 99.9%，静态资源与 API 全面启用 Gzip 压缩
- 移动端语音输入直接唤起系统键盘原生麦克风 / 豆包语音输入
- 重写 README：提供 3 步快速启动路径与中英双语实机演示 GIF（`docs/assets/`）
- 关于第三方托管服务的表述改为「兼容 / 可替代」，并补充独立性免责声明

## [0.2.0] - 2026-11-07

### Added

- 多 Harness 支持：Codex、Claude Code 适配器与能力矩阵，`FEISHU_ENABLED_HARNESSES` 开关
- 移动端体验优化：底部 5 Tab、手势、语音输入、深色模式修正
- 服务端 JSON gzip 压缩、会话记录裁剪、SSE 去重、预览快速切片
- 会话思考过程与工具步骤合并展示，完整工具参数/结果提取，回复上限提升到 48k
- 主机守护进程支持 macOS LaunchAgent 注册

### Fixed

- 修复 Apple APNs 403 `BadJwtToken`（`.local` subject），VAPID 改为确定性派生并自动重同步
- 修复空闲 POSIX 会话 `session.lock` 未释放导致 headless 恢复失败
- 修复审批回调 `renderAll` 崩溃及第二轮审计发现的 N1–N12 问题
- 修复语音输入中断生命周期、二进制预览与推送深链缺失

## [0.1.0] - 2026-11-02

### Added

- 飞书自建应用长连接遥控：`!sessions` / `!new` / `!steer` / `!files` / `!share`
- 工具审批卡片、完成与异常推送、白名单与审计日志
- 自托管 Hub：多机主从切换、一键迁移与源机清理
- 远程会话管理、工作区文件树与安全预览
- AES-256-GCM 端到端加密分享与回放
- Ed25519 设备指纹锁定 / 吊销、6 位配对码
- iOS 主屏幕 PWA 与 W3C Web Push（RFC 8292 / RFC 8291）
- 自托管 WebRTC 信令与 TURN 临时凭据
