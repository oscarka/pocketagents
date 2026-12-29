#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

if [[ -f "${SCRIPT_DIR}/.deploy.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${SCRIPT_DIR}/.deploy.env"
  set +a
fi

VM_INSTANCE="${VM_INSTANCE:-}"
VM_ZONE="${VM_ZONE:-us-east1-b}"
GCP_PROJECT_ID="${GCP_PROJECT_ID:-${PROJECT_ID:-}}"
SSH_TARGET="${SSH_TARGET:-}"
REMOTE_DIR="${REMOTE_DIR:-/opt/dsh-hub}"
SERVICE_NAME="${SERVICE_NAME:-dsh-hub}"
PUBLIC_URL="${PUBLIC_URL:-}"
SKIP_TESTS="${SKIP_TESTS:-0}"
DRY_RUN=0

for arg in "$@"; do
  case "${arg}" in
    --fast|--skip-tests) SKIP_TESTS=1 ;;
    --dry-run) DRY_RUN=1 ;;
  esac
done

if [[ "${DRY_RUN}" != "1" && -z "${VM_INSTANCE}" && -z "${SSH_TARGET}" ]]; then
  echo "请配置目标服务器：在 .deploy.env 或环境变量中设置 VM_INSTANCE (GCE) 或 SSH_TARGET=user@ip (通用 VPS)"
  exit 1
fi

if [[ ! "${REMOTE_DIR}" =~ ^/[A-Za-z0-9._/-]+$ ]] || [[ "${REMOTE_DIR}" == *".."* ]]; then
  echo "❌ 非法的 REMOTE_DIR: ${REMOTE_DIR}"
  exit 1
fi
if [[ ! "${SERVICE_NAME}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "❌ 非法的 SERVICE_NAME: ${SERVICE_NAME}"
  exit 1
fi

echo "=== 1. 构建前端静态包 ==="
npm run build

if [[ "${SKIP_TESTS}" != "1" ]]; then
  echo "=== 2. 执行回归单测 (可加 --fast 跳过) ==="
  env -u PUBLIC_URL npm test
fi

TMP_TAR="$(mktemp /tmp/dsh-hub-deploy-XXXXXX.tar.gz)"
REMOTE_TAR="/tmp/dsh-hub-deploy-$(openssl rand -hex 8 2>/dev/null || date +%s)-$$.tar.gz"
trap 'rm -f "${TMP_TAR}"' EXIT

TAR_HUB_DIRS=()
for sub in hub/shared hub/core hub/voice hub/relay; do
  if [[ -d "${sub}" ]]; then
    TAR_HUB_DIRS+=("${sub}")
  fi
done

COPYFILE_DISABLE=1 tar --no-xattrs --exclude='.DS_Store' -czf "${TMP_TAR}" \
  package.json icon.svg connect-host.sh connect-host.ps1 \
  llms.txt llms-full.txt server.json docs/compare.md docs/compare.zh-CN.md \
  hub/*.js hub/*.html hub/public ${TAR_HUB_DIRS[@]+"${TAR_HUB_DIRS[@]}"}

REMOTE_CMD="sudo mkdir -p '${REMOTE_DIR}' && \
{ sudo find '${REMOTE_DIR}/hub/public/assets' -type f -mtime +7 -delete 2>/dev/null || true; } && \
sudo tar --no-same-owner --no-same-permissions --warning=no-unknown-keyword -xzf '${REMOTE_TAR}' -C '${REMOTE_DIR}' && \
sudo chown -R root:root '${REMOTE_DIR}' && \
sudo chmod -R a+rX,go-w '${REMOTE_DIR}' && \
sudo rm -f '${REMOTE_TAR}' && \
sudo systemctl restart '${SERVICE_NAME}' && \
sleep 3 && \
curl -fsS http://127.0.0.1:8080/api/health"

if [[ "${DRY_RUN}" == "1" ]]; then
  echo "[DRY RUN] Tarball ready: ${TMP_TAR} ($(du -h "${TMP_TAR}" | cut -f1))"
  VERIFY_DIR="$(mktemp -d /tmp/dsh-hub-dryrun-XXXXXX)"
  trap 'rm -rf "${TMP_TAR}" "${VERIFY_DIR}"' EXIT
  tar -xzf "${TMP_TAR}" -C "${VERIFY_DIR}"
  NODE_USE_SYSTEM_CA=0 node --check "${VERIFY_DIR}/hub/server.js"
  NODE_USE_SYSTEM_CA=0 node --input-type=module -e "
    await import('${VERIFY_DIR}/hub/hub-core.js');
    await import('${VERIFY_DIR}/hub/voice-copilot.js');
    console.log('[DRY RUN] Extracted tarball ESM graph verified OK');
  "
  echo "[DRY RUN] Included hub subdirs: ${TAR_HUB_DIRS[*]:-(none yet)}"
  echo "[DRY RUN] Target: ${VM_INSTANCE:-${SSH_TARGET}} (${VM_ZONE}) -> ${REMOTE_DIR} (${PUBLIC_URL})"
  exit 0
fi

if [[ -n "${VM_INSTANCE}" ]]; then
  GCLOUD_PROJ_ARGS=()
  if [[ -n "${GCP_PROJECT_ID}" ]]; then
    GCLOUD_PROJ_ARGS=(--project "${GCP_PROJECT_ID}")
  fi
  echo "=== 3. 上传并热更新 GCE 虚拟机 ${VM_INSTANCE} (${VM_ZONE}) ==="
  gcloud compute scp "${GCLOUD_PROJ_ARGS[@]}" --zone "${VM_ZONE}" "${TMP_TAR}" "${VM_INSTANCE}:${REMOTE_TAR}"
  gcloud compute ssh "${GCLOUD_PROJ_ARGS[@]}" --zone "${VM_ZONE}" "${VM_INSTANCE}" --command "${REMOTE_CMD}"
else
  echo "=== 3. 上传并热更新 VPS ${SSH_TARGET} ==="
  scp "${TMP_TAR}" "${SSH_TARGET}:${REMOTE_TAR}"
  ssh "${SSH_TARGET}" "${REMOTE_CMD}"
fi

echo ""
if [[ -n "${PUBLIC_URL}" ]]; then
  echo "=== 4. 校验公网域名 ${PUBLIC_URL}/api/health ==="
  curl -fsS "${PUBLIC_URL%/}/api/health"
  echo ""
fi
echo "✅ 服务器部署完成！访问地址: ${PUBLIC_URL:-${VM_INSTANCE:-${SSH_TARGET}}}"
