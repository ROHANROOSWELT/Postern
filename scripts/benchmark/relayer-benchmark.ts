#!/usr/bin/env tsx
/**
 * Reproducible Azure Relayer Scalability Benchmark (100 / 1,000 / 10,000 Pending Exit Bundles).
 *
 * Uses the EXACT production deduplicated ledger-tick engine (`src/server/relayer-engine.ts`)
 * against an in-process synthetic mock RPC stub (ZERO calls to public Stellar Testnet RPC!).
 *
 * Strictly distinguishes SYNTHETIC LOAD BENCHMARK metrics from MEASURED LIVE TESTNET FEES.
 *
 * Usage:
 *   npx tsx scripts/benchmark/relayer-benchmark.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { DEMO_POOL_ID } from "../../src/demo-network.js";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  POSTERN_TESTNET_CONTRACT_ID,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildFixtureExit,
  randomBytes32Hex,
  signExit,
  type SignedExitBundle,
} from "../../src/index.js";
import {
  runDeduplicatedLedgerTick,
  type TrackedExitItem,
} from "../../src/server/relayer-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

const SCALES = [100, 1_000, 10_000];
const UNIQUE_POOLS = 5;
const LEDGERS_PER_MINUTE = 12; // Stellar ~5s ledger close
const MEASURED_BLEND_FEE_XLM = 0.0044751; // Verified live Blend v2.1 tx cf3b32...
const MEASURED_AZURE_FEE_XLM = 0.0036745; // Verified live tx 133f2a...
const BASE_AZURE_IDLE_RAM_MB = 93;

const POOL_IDS = [
  BLEND_V2_1_TESTNET_POOL_ID,
  "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT",
  DEMO_POOL_ID,
  "CD5CFD2ZFNTG3FI4BWJTJ27SXAIHSVXSEIFK352MFDFWVLIKVAF6BC4C",
  POSTERN_TESTNET_CONTRACT_ID,
];

const SAMPLE_CODE = "ab".repeat(32);

async function generateRealSignedBundles(count: number, baseLedger: number): Promise<TrackedExitItem[]> {
  // Sign a pool of 20 distinct real Ed25519 bundles, then clone with unique tickets for scale tests > 20
  // so generation stays fast (<1s) while carrying authentic full-size base64 Soroban auth XDR (~450B each).
  const templates: SignedExitBundle[] = [];
  for (let t = 0; t < Math.min(count, 20); t += 1) {
    const lender = Keypair.random();
    const poolId = POOL_IDS[t % UNIQUE_POOLS]!;
    const early = t % 5 === 0; // 20% Early mode, 80% Wait mode
    const built = buildFixtureExit({
      posternId: POSTERN_TESTNET_CONTRACT_ID,
      poolId,
      signer: lender.publicKey(),
      token: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 99_0000000n,
      cashBelow: early ? 150_0000000n : null,
      code: SAMPLE_CODE,
      validUntil: baseLedger + 720,
      ticket: randomBytes32Hex(),
    });
    templates.push(await signExit(built, lender));
  }

  const items: TrackedExitItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const tpl = templates[i % templates.length]!;
    const ticketHex = i.toString(16).padStart(64, "0");
    // 2% expired at baseLedger+1, 98% active
    const validUntil = i % 50 === 0 ? baseLedger - 1 : baseLedger + 720;
    const bundle: SignedExitBundle = {
      ...tpl,
      terms: {
        ...tpl.terms,
        ticketHex,
        validUntil,
      },
    };
    items.push({
      ticketHex,
      bundle,
      state: "watching",
      addedAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
    });
  }
  return items;
}

async function runScale(scale: number) {
  const baseLedger = 6_500_000;
  const items = await generateRealSignedBundles(scale, baseLedger);

  // Measure memory after allocating `scale` full TrackedExitItems in memory
  const mem = process.memoryUsage();
  const heapUsedMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(2));
  const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(2));

  // Scenario A: Illiquid Wait Tick (all 5 pools currently at 50 XLM < 99 XLM floor -> 0 actionable)
  let mockRpcReadsA = 0;
  const cpuStartA = process.cpuUsage();
  const tickIlliquid = await runDeduplicatedLedgerTick({
    ledger: baseLedger,
    items,
    readPoolCash: async () => {
      mockRpcReadsA += 1;
      return 50_0000000n; // 50 XLM < 99 XLM floor
    },
    onActionable: async () => {
      // No exits actionable in illiquid tick
    },
  });
  const cpuDeltaA = process.cpuUsage(cpuStartA);
  const cpuMsIlliquid = Number(((cpuDeltaA.user + cpuDeltaA.system) / 1000).toFixed(3));

  // Scenario B: Liquidity Restored on 1 of 5 Pools (20% of Wait exits become immediately actionable)
  let mockRpcReadsB = 0;
  let mockLandSubmissions = 0;
  const cpuStartB = process.cpuUsage();
  const tickRestored = await runDeduplicatedLedgerTick({
    ledger: baseLedger + 1,
    items,
    readPoolCash: async (target) => {
      mockRpcReadsB += 1;
      return target === POOL_IDS[1] ? 500_0000000n : 50_0000000n;
    },
    onActionable: async (item) => {
      mockLandSubmissions += 1;
      item.attempts += 1;
      item.state = "landed";
      item.txHash = "synthetic-tx";
    },
  });
  const cpuDeltaB = process.cpuUsage(cpuStartB);
  const cpuMsRestored = Number(((cpuDeltaB.user + cpuDeltaB.system) / 1000).toFixed(3));

  // RPC comparison per minute (12 ledgers/min = 1 getLatestLedger + pool cash reads)
  const dedupRpcPerMinIlliquid = LEDGERS_PER_MINUTE * (1 + mockRpcReadsA);
  const naiveRpcPerMinIlliquid = LEDGERS_PER_MINUTE * (1 + scale);
  const rpcReductionPct = Number(
    (((naiveRpcPerMinIlliquid - dedupRpcPerMinIlliquid) / naiveRpcPerMinIlliquid) * 100).toFixed(2),
  );

  const evalThroughputPerSec =
    tickIlliquid.elapsedMs > 0
      ? Math.round((tickIlliquid.watchingEvaluated / tickIlliquid.elapsedMs) * 1000)
      : tickIlliquid.watchingEvaluated * 1000;
  const landThroughputPerSec =
    tickRestored.elapsedMs > 0
      ? Math.round((tickRestored.landedCount / tickRestored.elapsedMs) * 1000)
      : tickRestored.landedCount * 1000;

  // Monthly sponsorship cost estimate assuming `scale` landed Blend v2.1 exits/month
  const monthlyBlendFeesXlm = Number((scale * MEASURED_BLEND_FEE_XLM).toFixed(2));
  const monthlyAzureFeesXlm = Number((scale * MEASURED_AZURE_FEE_XLM).toFixed(2));
  const estimatedVmTier =
    scale <= 1_000
      ? "Azure B1s (1 vCPU, 1 GiB RAM) · ~$8–$10/mo"
      : "Azure B2s (2 vCPU, 4 GiB RAM) · ~$30/mo";

  return {
    pendingBundles: scale,
    uniquePoolsMonitored: UNIQUE_POOLS,
    memory: {
      heapUsedMb,
      rssMb,
      estimatedPayloadPerBundleBytes: Math.round(
        Buffer.byteLength(JSON.stringify(items[0])) ,
      ),
    },
    illiquidMonitoringTick: {
      wallLatencyMs: tickIlliquid.elapsedMs,
      cpuTimeMs: cpuMsIlliquid,
      expiredLocallyZeroRpc: tickIlliquid.expiredLocally,
      skippedByPoolCashCache: tickIlliquid.skippedByCashCache,
      rpcReadsThisLedger: 1 + mockRpcReadsA,
      deduplicatedRpcPerMin: dedupRpcPerMinIlliquid,
      naiveRpcPerMinWithoutDedup: naiveRpcPerMinIlliquid,
      rpcReductionPct,
      evaluationThroughputBundlesPerSec: evalThroughputPerSec,
    },
    restoredLiquidityBurstTick: {
      wallLatencyMs: tickRestored.elapsedMs,
      cpuTimeMs: cpuMsRestored,
      actionableCandidates: tickRestored.actionableCandidates,
      landedSimulated: tickRestored.landedCount,
      mockSubmissions: mockLandSubmissions,
      simulatedDispatchThroughputPerSec: landThroughputPerSec,
    },
    costModelUsingMeasuredTestnetFees: {
      preflightRejectionCostXlm: 0,
      measuredBlendV21ExitFeeXlm: MEASURED_BLEND_FEE_XLM,
      measuredAzureExitFeeXlm: MEASURED_AZURE_FEE_XLM,
      monthlyFeeForScaleBlendExitsXlm: monthlyBlendFeesXlm,
      monthlyFeeForScaleAzureExitsXlm: monthlyAzureFeesXlm,
      monthlyFeeUsdAt015PerXlm: Number((monthlyBlendFeesXlm * 0.15).toFixed(2)),
      recommendedAzureVm: estimatedVmTier,
    },
  };
}

async function main() {
  const runs = [];
  for (const scale of SCALES) {
    runs.push(await runScale(scale));
  }

  const report = {
    generatedAtUtc: new Date().toISOString(),
    benchmarkType: "SYNTHETIC_IN_PROCESS_MOCK_RPC",
    importantDisclaimer:
      "CPU, memory, monitoring latency, and RPC counts below were measured synthetically in-process against a local mock RPC stub (zero load sent to public Stellar RPC). Per-transaction XLM fees (0.0044751 XLM Blend v2.1, 0.0036745 XLM Azure) and idle VM RAM (93 MB) are measured live on Stellar Testnet and Azure.",
    nodeVersion: process.version,
    liveMeasuredBaseline: {
      azureVmIdleRamMb: BASE_AZURE_IDLE_RAM_MB,
      azureVmIdleRpcCallsPerMin: 0,
      blendV21LiveExitFeeXlm: MEASURED_BLEND_FEE_XLM,
      blendV21LiveExitTx: "cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66",
      azureLiveExitFeeXlm: MEASURED_AZURE_FEE_XLM,
      azureLiveExitTx: "133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca",
    },
    scales: runs,
  };

  const outPath = path.join(ROOT, "docs/evidence/relayer-benchmark.json");
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Saved synthetic relayer benchmark -> ${outPath}`);
  for (const r of runs) {
    console.log(
      `[scale=${r.pendingBundles}] RSS=${r.memory.rssMb}MB Heap=${r.memory.heapUsedMb}MB | ` +
        `tick=${r.illiquidMonitoringTick.wallLatencyMs}ms cpu=${r.illiquidMonitoringTick.cpuTimeMs}ms | ` +
        `RPC/min=${r.illiquidMonitoringTick.deduplicatedRpcPerMin} vs naive=${r.illiquidMonitoringTick.naiveRpcPerMinWithoutDedup} (-${r.illiquidMonitoringTick.rpcReductionPct}%) | ` +
        `burst_landed=${r.restoredLiquidityBurstTick.landedSimulated} in ${r.restoredLiquidityBurstTick.wallLatencyMs}ms | ` +
        `Blend fee/mo=${r.costModelUsingMeasuredTestnetFees.monthlyFeeForScaleBlendExitsXlm} XLM (~$${r.costModelUsingMeasuredTestnetFees.monthlyFeeUsdAt015PerXlm})`,
    );
  }
}

void main();
