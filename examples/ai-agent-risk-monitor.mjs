#!/usr/bin/env node
/**
 * Autonomous AI / Risk Agent Example for Postern on Stellar Soroban.
 *
 * Demonstrates zero-custody delegated execution:
 * - A lender pre-signs an exit offline with hard on-chain guardrails (minGain + CAP-85 Wasm hash + optional cashBelow).
 * - An autonomous risk agent NEVER holds the lender's private keys or token custody.
 * - The agent monitors live Blend v2.1 pool cash & utilization, verifies the signed bundle 100% offline,
 *   and submits it (directly or via PosternRelayerClient) only when policy conditions are met.
 *
 * Run locally:
 *   npm run build:sdk && node examples/ai-agent-risk-monitor.mjs [optional-bundle.json]
 */
import fs from "node:fs";
import { Address } from "@stellar/stellar-sdk";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  PosternClient,
  TESTNET_NATIVE_XLM_SAC_ID,
  readContract,
} from "../dist-sdk/index.js";

const client = new PosternClient();
const poolId = BLEND_V2_1_TESTNET_POOL_ID;
const probeSource = "GCENJUKUZNZGVKVAP46LVSDPGDY32G3KJS2TB3MJWFSLDSR5HGXTU5MC";

console.log("[agent] Connecting to Stellar Testnet Soroban RPC & Postern Relayer…");
const [ledger, resolved, poolCash, reserve, relayerHealth] = await Promise.all([
  client.getLatestLedger(),
  client.resolveTargetWasmHash(poolId),
  readContract(
    client.server,
    TESTNET_NATIVE_XLM_SAC_ID,
    "balance",
    [Address.fromString(poolId).toScVal()],
    probeSource,
  ),
  readContract(
    client.server,
    poolId,
    "get_reserve",
    [Address.fromString(TESTNET_NATIVE_XLM_SAC_ID).toScVal()],
    probeSource,
  ),
  client.relayerHealth().catch(() => null),
]);

const RATE_SCALE = 1_000_000_000_000n;
const totalSupply = (BigInt(reserve?.data?.b_supply ?? 0n) * BigInt(reserve?.data?.b_rate ?? RATE_SCALE)) / RATE_SCALE;
const totalBorrowed = (BigInt(reserve?.data?.d_supply ?? 0n) * BigInt(reserve?.data?.d_rate ?? RATE_SCALE)) / RATE_SCALE;
const utilizationPct =
  totalSupply > 0n ? Number((totalBorrowed * 10_000n) / totalSupply) / 100 : 0;

console.log(`[agent] Ledger #${ledger} | Blend v2.1 Pool ${poolId.slice(0, 8)}…`);
console.log(`[agent] Live XLM Cash: ${(Number(poolCash) / 1e7).toLocaleString()} XLM | Utilization: ${utilizationPct.toFixed(2)}%`);
console.log(`[agent] CAP-85 Resolved Wasm: ${resolved.wasmHashHex.slice(0, 16)}… (externalRef=${resolved.isExternalRef})`);
if (relayerHealth) {
  console.log(`[agent] Cloud Relayer Online: ${relayerHealth.relayerPublicKey.slice(0, 8)}… (watched=${relayerHealth.watchedCount}, landed=${relayerHealth.landedCount})`);
}

const bundlePath = process.argv[2];
if (!bundlePath) {
  console.log("[agent] Pass a SignedExitBundle JSON file to verify & arm it via this risk agent.");
  process.exit(0);
}

const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
const check = client.inspectBundleOffline(bundle);
if (!check.valid || !check.signatureVerified) {
  throw new Error(`[agent] Refused invalid bundle: ${check.errors.join("; ")}`);
}
if (bundle.terms.codeHex !== resolved.wasmHashHex && bundle.target === poolId) {
  throw new Error("[agent] CAP-85 alert: target pool Wasm hash changed since signing — aborting.");
}

console.log(`[agent] Offline Ed25519 signature verified for signer ${bundle.signer.slice(0, 8)}… (minGain=${bundle.terms.minGain} stroops)`);
console.log("[agent] Submitting zero-custody exit to Postern Cloud Relayer…");
const result = await client.submitToRelayer(bundle);
console.log("[agent] Relayer decision:", JSON.stringify(result, null, 2));
