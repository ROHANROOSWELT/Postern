#!/usr/bin/env bash
set -euo pipefail

# Fetches the real, unmodified Stellar Mainnet Blend v2.1 Fixed Pool WASM
# (`CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`) over public RPC
# and locks its SHA-256 digest in `vendor/mainnet.lock` ($0 read-only RPC).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENDOR_DIR="$ROOT_DIR/vendor"
mkdir -p "$VENDOR_DIR"

BLEND_FIXED_V2_1_MAINNET="CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO"
OUT_WASM="$VENDOR_DIR/blend_v2_1_mainnet.wasm"
LOCK_FILE="$VENDOR_DIR/mainnet.lock"

MAINNET_RPC="${STELLAR_MAINNET_RPC_URL:-https://rpc.lightsail.network}"
MAINNET_PASSPHRASE="Public Global Stellar Network ; September 2015"

export PATH="$HOME/.local/bin:$PATH"
stellar contract fetch \
  --id "$BLEND_FIXED_V2_1_MAINNET" \
  --rpc-url "$MAINNET_RPC" \
  --network-passphrase "$MAINNET_PASSPHRASE" \
  --out-file "$OUT_WASM"

SHA256="$(sha256sum "$OUT_WASM" | awk '{print $1}')"
BYTES="$(wc -c < "$OUT_WASM" | tr -d ' ')"

cat > "$LOCK_FILE" <<EOF
# Vendored unmodified Stellar Mainnet Blend v2.1 WASM lockfile (read-only public RPC fetch)
contract_id=$BLEND_FIXED_V2_1_MAINNET
name=blend_fixed_v2_1_pool
network=mainnet
wasm_file=vendor/blend_v2_1_mainnet.wasm
wasm_sha256=$SHA256
wasm_bytes=$BYTES
EOF

echo "Fetched Blend v2.1 Mainnet WASM: $BYTES bytes, sha256=$SHA256"
