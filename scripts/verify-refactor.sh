#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT_DIR}"

export NODE_USE_SYSTEM_CA=0
SKIP_E2E=0
SKIP_FULL_TEST=0

for arg in "$@"; do
  case "${arg}" in
    --skip-e2e) SKIP_E2E=1 ;;
    --quick) SKIP_FULL_TEST=1 ;;
  esac
done

echo "============================================================"
echo "PocketAgents 4-Tier Refactor Verification Gate"
echo "============================================================"

echo ""
echo "[L1] Running contract & refactor unit tests..."
L1_FILES=(
  dsh-feishu/test/window-api-contract.test.js
  dsh-feishu/test/pin-stability-and-sort-v0954.test.js
  dsh-feishu/test/transcript-truncation-hydration-v0955.test.js
)
for f in dsh-feishu/test/refactor-*.test.js; do
  if [[ -f "${f}" ]]; then
    L1_FILES+=("${f}")
  fi
done
node --test "${L1_FILES[@]}"

echo ""
echo "[L4a] Building Vite frontend bundle & validating deploy tarball ESM graph..."
bash ./deploy-vm.sh --fast --dry-run

if [[ "${SKIP_FULL_TEST}" != "1" ]]; then
  echo ""
  echo "[L2] Running full repository test suite (npm test)..."
  env -u PUBLIC_URL npm test
fi

if [[ "${SKIP_E2E}" != "1" ]]; then
  echo ""
  echo "[L3] Running 8-scenario headless Playwright E2E suite..."
  python3 scripts/e2e-regression-suite.py
fi

echo ""
echo "[L4b] Checking npm pack manifest integrity..."
PACK_OUT="$(npm_config_cache=/tmp/dsh-npm-pack-cache npm pack --dry-run --ignore-scripts 2>&1)"
echo "${PACK_OUT}" | tail -n 12
echo "${PACK_OUT}" | grep -q "hub/server.js" || { echo "Missing hub/server.js in npm pack!"; exit 1; }
echo "${PACK_OUT}" | grep -q "hub/hub-core.js" || { echo "Missing hub/hub-core.js in npm pack!"; exit 1; }

CTRL_LINES="$(wc -l < hub/web/src/controller.js | tr -d ' ')"
BUNDLE_INFO="$(ls -lh hub/public/assets/index-*.js 2>/dev/null | awk '{print $9, $5}' | tr '\n' ' ')"
echo ""
echo "✅ ALL VERIFICATION GATES PASSED!"
echo "   controller.js lines : ${CTRL_LINES}"
echo "   frontend bundle     : ${BUNDLE_INFO}"
