# 自托管部署指南（七条路，同一个终点）

无论你选择哪种方式部署控制台，最终都会得到两样东西：**一个网址 + 一个密码（`HUB_TOKEN`）**。
拿到之后，统一回到主 README 的**[三步快速上手](../README.zh-CN.md#三步快速上手)**（电脑打开网址 ➔ 复制一行安装命令与配对码 ➔ 终端执行 ➔ 手机扫码登录）。

---

## 方案 0：Railway 一键部署（首选推荐 · 免装命令行，1 分钟上云）

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/dsh-remote-control-hub?referralCode=44kg1p&utm_medium=integration&utm_source=template&utm_campaign=generic)

1. 点击上方或主 README 的 **Deploy on Railway** 按钮。
2. 模板已自动为你预生成 32 位随机强密钥 **`HUB_TOKEN`** 与锁屏推送密钥 **`VAPID_SECRET`**（建议在部署页面把 `HUB_TOKEN` 记下来，或直接改成你自己好记的强密码）。
3. 点击 **Deploy** 后会自动分配公网 `https://xxxx.up.railway.app` 网址，约 1 分钟即可打开使用，原生支持 SSE 长连接且常驻月费可控（Hobby 约 $5/月）。

---

## 方案 1：云服务器 / VPS（Docker Compose + 域名 HTTPS / Cloudflare CDN）

### 1. 启动容器（带持久化数据盘）

```bash
curl -fsSLO https://raw.githubusercontent.com/oscarka/pocketagents/main/docker-compose.yml
HUB_TOKEN="你的管理员强密码" TRUST_PROXY=1 docker compose up -d
```

### 2. 配置反向代理与自动 HTTPS

#### 使用 Caddy（推荐，两行自动申请证书）

编辑 `/etc/caddy/Caddyfile`：

```caddyfile
rc.example.com {
    reverse_proxy 127.0.0.1:8080 {
        flush_interval -1
    }
}
```

> `flush_interval -1` 能确保 `/api/events` 的 SSE 实时流不被缓冲。

#### 使用 Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name rc.example.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 关键：保持 SSE 实时流不缓冲
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 86400s;
    }
}
```

> 若服务器在海外，推荐把自定义域名托管在 Cloudflare 并开启代理（橙色云朵 `Proxied` + `SSL: Full`），即可免费获得全球边缘 HTTP/2 + HTTP/3 加速与静态资源缓存。

---

## 方案 2：Google Cloud Run 脚本部署

如果你已有 GCP 项目并习惯使用 `gcloud` 命令行部署，可执行一键脚本（提示：只要接入的电脑守护进程保持 24 小时在线 SSE/心跳连接，实例就会持续常驻计费而不会缩容到 0；多台电脑长期在线更推荐方案 0 的 Railway 或方案 1 的轻量 VPS）：

```bash
GCP_PROJECT_ID="你的-gcp-project-id" \
HUB_TOKEN="你的管理员强密码" \
./deploy-cloudrun.sh
```

脚本执行完毕会直接输出你的 `https://dsh-remotecontrol-hub-xxx.run.app` 网址。后续升级执行 `./deploy-cloudrun.sh` 会自动保留线上已有密码与配对状态。

---

## 方案 3：有域名、无公网 IP（Cloudflare Tunnel 固定隧道）

在家里电脑、NAS 或树莓派上跑控制台，通过 Cloudflare Tunnel 暴露 HTTPS 域名（无需公网 IP，且自带 HTTPS 证书以支持 iPhone Web Push）：

```bash
# 1. 启动本地控制台
docker run -d --name dsh-hub \
  --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  -v dsh-hub-data:/data \
  -e HUB_TOKEN="你的管理员强密码" \
  -e TRUST_PROXY=1 \
  ghcr.io/oscarka/pocketagents:latest

# 2. 将 Cloudflare Tunnel 指向 http://127.0.0.1:8080
cloudflared tunnel --url http://127.0.0.1:8080
```

---

## 方案 4：国内网络内网穿透（cpolar / frp / natapp）

如果没有海外服务器或域名，可以在本机启动 Docker 容器后，用国内内网穿透工具映射本地 `8080` 端口：

```bash
# 1. 启动本地控制台
docker run -d --name dsh-hub \
  --restart unless-stopped \
  -p 8080:8080 \
  -v dsh-hub-data:/data \
  -e HUB_TOKEN="你的管理员强密码" \
  -e TRUST_PROXY=1 \
  ghcr.io/oscarka/pocketagents:latest

# 2. 用 cpolar / natapp 暴露 HTTPS 隧道到 8080 端口
cpolar http 8080
```

---

## 方案 5：Tailscale Serve / Funnel

如果你日常使用 Tailscale 组网：

```bash
# 仅在自己的 Tailscale 虚拟局域网内访问（带自动 HTTPS 证书）
tailscale serve --bg 8080

# 或通过 Funnel 暴露给公网
tailscale funnel --bg 8080
```

---

## 方案 6：纯家庭局域网 / NAS / 树莓派

镜像原生支持多架构（`linux/amd64`、`linux/arm64`、`linux/arm/v7`），可在群晖（Synology）、威联通（QNAP）、绿联 NAS、Mac mini 或树莓派上直接运行：

```bash
docker run -d --name dsh-hub \
  --restart unless-stopped \
  -p 8080:8080 \
  -v /volume1/docker/dsh-hub:/data \
  -e HUB_TOKEN="你的管理员强密码" \
  ghcr.io/oscarka/pocketagents:latest
```

启动后执行 `docker logs dsh-hub`，即可看到打印出的局域网访问地址与密码。

---

## 环境变量一览表（Hub &amp; 宿主机）

### 1. Hub 核心与安全

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `HUB_TOKEN` | 是 | 无 | 管理员主密码；未设置时 Hub 默认拒绝启动 |
| `PORT` | 否 | `8080` | Hub HTTP 监听端口 |
| `PUBLIC_URL` | 否 | 自动推断 | 公网访问根地址（用于生成安装命令与二维码） |
| `HUB_STATE_FILE` | 否 | `/data/dsh-hub-state.json`（容器）或 `~/.dsh/hub-state.json`（本机） | 持久化状态文件路径（信任设备、主机、推送订阅、E2EE 分享） |
| `HUB_SIGNING_SECRET` | 否 | 派生自 `HUB_TOKEN` + `mediaSeed` | 独立签名密钥（建议生产环境单独配置，用于 `hst_` / `mediaTicket`） |
| `VAPID_SECRET` | 否 | 回退自 `HUB_TOKEN` | Web Push VAPID 密钥种子（建议生产环境独立设置 32 字节随机串） |
| `TRUST_PROXY` | 否 | `0` | 置于 Nginx / Caddy / Cloudflare 后设为 `1` 以解析真实客户端 IP |
| `TRUST_PROXY_HOPS` | 否 | `1` | 信任的反向代理跳数（防止客户端伪造 `X-Forwarded-For`） |
| `HUB_RESET_TRUSTED_DEVICES` | 否 | `0` | 设为 `1` 重启一次可紧急清空信任设备列表（逃生通道） |
| `ALLOW_INSECURE_NO_TOKEN` | 否 | `0` | 仅限受控内网调试允许无密码启动，**公网严禁开启** |

### 2. AI 语音中枢（BYOK）与媒体隧道

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `VOICE_VAULT_SECRET` | 否 | 本机随机密钥文件 | BYOK 语音密钥库 AES-256-GCM 加密主密钥 |
| `VOICE_VAULT_FILE` | 否 | 同状态目录 `voice-vault.enc.json` | 加密语音密钥库落盘路径（`0600`） |
| `VOICE_ALLOW_LOCAL_URLS` | 否 | `0` | 若需让云端 Hub 访问内网/本机 Ollama 等私网模型接口，设为 `1` |
| `TURN_URLS` | 否 | 仅 STUN | 自建 coturn/TURN 中继地址（逗号分隔），改善复杂 NAT 下 WebRTC 直连 |
| `TURN_SECRET` | 否 | 进程内随机密钥 | 与 coturn `static-auth-secret` 一致的共享密钥 |

### 3. Apple APNs 原生锁屏推送（仅原生 iOS 伴侣客户端需要）

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `APNS_KEY_ID` | 否 | 空 | Apple Developer `.p8` AuthKey 的 10 位 Key ID |
| `APNS_TEAM_ID` | 否 | 空 | Apple Developer Team ID |
| `APNS_BUNDLE_ID` | 否 | 空 | 原生 iOS 客户端 Bundle Identifier |
| `APNS_PRIVATE_KEY` / `APNS_PRIVATE_KEY_PATH` | 否 | 空 | `.p8` 私钥内容（支持 Base64 / `\n`）或本机路径 |
| `APNS_ENV` | 否 | `auto` | `auto` / `sandbox` / `production` |

### 4. 外部扩展插件与宿主机守护进程

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `GOAL_COPILOT_PLUGIN_URL` | 否 | 空 | 启动时预置的外部扩展插件服务地址 |
| `GOAL_COPILOT_PLUGIN_TOKEN` | 否 | 空 | 调用外部扩展插件的 Bearer Token |
| `FEISHU_HUB_URL` | 宿主机 | 空 | 宿主机守护进程连接的自托管 Hub 地址 |
| `FEISHU_HOST_TOKEN` | 宿主机 | 自动写入 `feishu-host.json` | 单机独立 HMAC 签名凭证（`hst_...`） |
| `FEISHU_ALLOWED_OPEN_IDS` | 飞书可选 | 空 | 允许通过飞书机器人远控的 `open_id` 白名单（逗号分隔） |
