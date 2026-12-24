#!/usr/bin/env bash
set -euo pipefail

# Manual cloud sync script for Postern (Vercel frontend + Azure VM relayer backend).
# Never runs automatically — invoke manually via:
#   npm run deploy:cloud
#   npm run deploy:cloud -- --push   (also pushes committed main before syncing Azure)
#
# Local machine config is loaded from gitignored `.env.deploy` or environment vars:
#   POSTERN_AZURE_HOST=your-vm-ip
#   POSTERN_AZURE_USER=azureuser
#   POSTERN_AZURE_SSH_KEY=/path/to/key.pem
#   POSTERN_AZURE_DIR=/opt/postern
#   POSTERN_VERCEL_URL=https://postern-phi.vercel.app

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -f "$ROOT_DIR/.env.deploy" ]]; then
  # shellcheck disable=SC1091
  set -a
  source "$ROOT_DIR/.env.deploy"
  set +a
fi

PUSH_FIRST=false
SKIP_TESTS=false
for arg in "$@"; do
  case "$arg" in
    --push) PUSH_FIRST=true ;;
    --skip-tests) SKIP_TESTS=true ;;
    -h|--help)
      echo "Usage: npm run deploy:cloud -- [--push] [--skip-tests]"
      echo "  --push        Push committed HEAD to origin main before updating Azure"
      echo "  --skip-tests  Skip tsc/vitest/vite preflight checks"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

AZURE_HOST="${POSTERN_AZURE_HOST:-}"
AZURE_USER="${POSTERN_AZURE_USER:-azureuser}"
AZURE_SSH_KEY="${POSTERN_AZURE_SSH_KEY:-}"
AZURE_DIR="${POSTERN_AZURE_DIR:-/opt/postern}"
VERCEL_URL="${POSTERN_VERCEL_URL:-https://postern-phi.vercel.app}"

if [[ -z "$AZURE_HOST" || -z "$AZURE_SSH_KEY" ]]; then
  echo "Missing Azure deployment config." >&2
  echo "Create a local gitignored .env.deploy file with:" >&2
  echo "  POSTERN_AZURE_HOST=<vm-ip>" >&2
  echo "  POSTERN_AZURE_USER=azureuser" >&2
  echo "  POSTERN_AZURE_SSH_KEY=/path/to/key.pem" >&2
  echo "  POSTERN_VERCEL_URL=https://postern-phi.vercel.app" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Error: working tree has uncommitted changes. Commit them first so Azure and Vercel stay in sync." >&2
  git status -s >&2
  exit 1
fi

if [[ "$SKIP_TESTS" == false ]]; then
  echo "[1/5] Running TypeScript checks, unit tests, and production build..."
  npm run build:ts
  npm run test:ts
  npm run build
else
  echo "[1/5] Skipping preflight checks (--skip-tests)."
fi

LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse origin/main 2>/dev/null || true)"
if [[ "$LOCAL_SHA" != "$REMOTE_SHA" ]]; then
  if [[ "$PUSH_FIRST" == true ]]; then
    echo "[2/5] Pushing main ($LOCAL_SHA) to origin..."
    git push origin main
  else
    echo "Error: local HEAD (${LOCAL_SHA:0:7}) differs from origin/main (${REMOTE_SHA:0:7})." >&2
    echo "Run 'git push origin main' first, or re-run with: npm run deploy:cloud -- --push" >&2
    exit 1
  fi
else
  echo "[2/5] Git origin/main is already up to date (${LOCAL_SHA:0:7})."
fi

echo "[3/5] Updating Azure VM relayer backend (${AZURE_USER}@${AZURE_HOST})..."
ssh -i "$AZURE_SSH_KEY" -o StrictHostKeyChecking=accept-new "${AZURE_USER}@${AZURE_HOST}" bash -s -- "$AZURE_DIR" <<'REMOTE_EOF'
set -euo pipefail
APP_DIR="$1"
cd "$APP_DIR"
OLD_LOCK="$(sha256sum package-lock.json | awk '{print $1}')"
git fetch origin main
git pull --ff-only origin main
NEW_LOCK="$(sha256sum package-lock.json | awk '{print $1}')"
if [[ "$OLD_LOCK" != "$NEW_LOCK" ]]; then
  echo "  package-lock.json changed — running npm ci..."
  npm ci
fi
sudo systemctl restart postern-relayer
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1/health >/dev/null 2>&1; then
    echo "  Azure relayer healthy: $(curl -fsS http://127.0.0.1/health)"
    exit 0
  fi
  sleep 1
done
echo "Error: Azure relayer did not become healthy in time." >&2
sudo systemctl status postern-relayer --no-pager | head -n 20 >&2
exit 1
REMOTE_EOF

echo "[4/5] Deploying Vercel production frontend..."
NO_UPDATE_NOTIFIER=1 npx vercel --prod --yes </dev/null

echo "[5/5] Verifying live cloud frontend + Azure proxy (${VERCEL_URL})..."
FRONT_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${VERCEL_URL}/")"
HEALTH_JSON="$(curl -fsS "${VERCEL_URL}/api/relayer/health")"
echo "  Frontend HTTP: ${FRONT_CODE}"
echo "  Relayer Proxy: ${HEALTH_JSON}"

if [[ "$FRONT_CODE" != "200" ]]; then
  echo "Error: expected HTTP 200 from ${VERCEL_URL}/, got ${FRONT_CODE}" >&2
  exit 1
fi

echo "Done! Cloud frontend & backend are synced to commit ${LOCAL_SHA:0:7}."
