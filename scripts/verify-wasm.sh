#!/usr/bin/env bash
set -euo pipefail

# Byte-for-byte WASM provenance verifier for Postern.
# Verifies that the locally compiled `target/wasm32v1-none/release/postern.wasm`
# matches `evidence/testnet-deployment.json` (and optionally live Stellar Testnet
# bytecode fetched via `stellar contract fetch --network testnet`).
#
# Usage:
#   bash scripts/verify-wasm.sh             # local build vs pinned deployment hash
#   bash scripts/verify-wasm.sh --onchain   # also fetches live Testnet WASM & diffs byte-for-byte

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_JSON="$ROOT_DIR/evidence/testnet-deployment.json"
LOCAL_WASM="$ROOT_DIR/target/wasm32v1-none/release/postern.wasm"
CHECK_ONCHAIN=false

for arg in "$@"; do
  case "$arg" in
    --onchain) CHECK_ONCHAIN=true ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$LOCAL_WASM" ]]; then
  echo "Missing $LOCAL_WASM — run 'stellar contract build' first." >&2
  exit 1
fi

EXPECTED_HASH="$(node -p "JSON.parse(require('fs').readFileSync('$DEPLOY_JSON','utf8')).posternWasmHash")"
CONTRACT_ID="$(node -p "JSON.parse(require('fs').readFileSync('$DEPLOY_JSON','utf8')).posternId")"
LOCAL_HASH="$(sha256sum "$LOCAL_WASM" | awk '{print $1}')"
LOCAL_BYTES="$(wc -c < "$LOCAL_WASM" | tr -d ' ')"

echo "[verify-wasm] Contract ID:  $CONTRACT_ID"
echo "[verify-wasm] Expected:     $EXPECTED_HASH"
echo "[verify-wasm] Local build:  $LOCAL_HASH ($LOCAL_BYTES bytes)"

if [[ "$LOCAL_HASH" != "$EXPECTED_HASH" ]]; then
  echo "[verify-wasm] FAIL: local postern.wasm hash does not match evidence/testnet-deployment.json" >&2
  exit 1
fi
echo "[verify-wasm] OK: local build matches pinned deployment hash byte-for-byte."

if [[ "$CHECK_ONCHAIN" == true ]]; then
  export PATH="$HOME/.local/bin:$PATH"
  TMP_WASM="$(mktemp /tmp/postern-onchain-XXXXXX.wasm)"
  trap 'rm -f "$TMP_WASM"' EXIT
  stellar contract fetch \
    --id "$CONTRACT_ID" \
    --network testnet \
    --out-file "$TMP_WASM" >/dev/null
  ONCHAIN_HASH="$(sha256sum "$TMP_WASM" | awk '{print $1}')"
  ONCHAIN_BYTES="$(wc -c < "$TMP_WASM" | tr -d ' ')"
  echo "[verify-wasm] On-chain:     $ONCHAIN_HASH ($ONCHAIN_BYTES bytes)"
  if [[ "$ONCHAIN_HASH" != "$LOCAL_HASH" ]] || ! cmp -s "$LOCAL_WASM" "$TMP_WASM"; then
    echo "[verify-wasm] FAIL: deployed Testnet bytecode differs from local build!" >&2
    exit 1
  fi
  echo "[verify-wasm] PASS: live Testnet bytecode is byte-for-byte identical to local build ($ONCHAIN_BYTES bytes)."
fi
