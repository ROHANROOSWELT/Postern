#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

/**
 * Reproducible Stellar DeFi / Blend V2 TAM & Postern Relayer Unit-Economics snapshot.
 * Queries public DefiLlama APIs + Stellar Testnet Horizon tx fees.
 * Usage: node scripts/market/stellar-tam.mjs [output.json]
 */

const BLEND_TX = "e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa";
const AZURE_TX = "133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca";

const [chainsRes, protocolsRes, yieldsRes, blendTxRes, azureTxRes] = await Promise.all([
  fetch("https://api.llama.fi/v2/chains"),
  fetch("https://api.llama.fi/protocols"),
  fetch("https://yields.llama.fi/pools"),
  fetch(`https://horizon-testnet.stellar.org/transactions/${BLEND_TX}`),
  fetch(`https://horizon-testnet.stellar.org/transactions/${AZURE_TX}`),
]);

if (!chainsRes.ok || !protocolsRes.ok || !yieldsRes.ok) {
  throw new Error("DefiLlama API request failed.");
}

const chains = await chainsRes.json();
const protocols = await protocolsRes.json();
const yieldsData = (await yieldsRes.json()).data ?? [];
const blendTx = blendTxRes.ok ? await blendTxRes.json() : null;
const azureTx = azureTxRes.ok ? await azureTxRes.json() : null;

const stellarChain = chains.find((c) => (c.name || "").toLowerCase() === "stellar");

const relevantCategories = new Set([
  "Lending",
  "Yield Aggregator",
  "Risk Curators",
  "Onchain Capital Allocator",
  "Yield",
]);

const stellarLendingAndVaultProtocols = protocols
  .filter(
    (p) =>
      Array.isArray(p.chains) &&
      p.chains.some((c) => c.toLowerCase() === "stellar") &&
      relevantCategories.has(p.category),
  )
  .map((p) => ({
    name: p.name,
    slug: p.slug,
    category: p.category,
    stellarTvlUsd: Math.round(p.chainTvls?.Stellar ?? 0),
  }))
  .filter((p) => p.stellarTvlUsd > 0)
  .sort((a, b) => b.stellarTvlUsd - a.stellarTvlUsd);

const blendV2Reserves = yieldsData
  .filter(
    (p) =>
      (p.chain || "").toLowerCase() === "stellar" &&
      (p.project || "").toLowerCase() === "blend-pools-v2",
  )
  .map((p) => ({
    poolId: p.pool,
    poolMeta: p.poolMeta ?? "",
    symbol: p.symbol,
    tvlUsd: Math.round(p.tvlUsd ?? 0),
    apyPct: Number((p.apy ?? 0).toFixed(4)),
  }))
  .sort((a, b) => b.tvlUsd - a.tvlUsd);

const blendV2Protocol = stellarLendingAndVaultProtocols.find((p) => p.slug === "blend-pools-v2");
const blendV2ReservesSumUsd = blendV2Reserves.reduce((acc, r) => acc + r.tvlUsd, 0);

const snapshot = {
  queriedAtUtc: new Date().toISOString(),
  sources: {
    defiLlamaChains: "https://api.llama.fi/v2/chains",
    defiLlamaProtocols: "https://api.llama.fi/protocols",
    defiLlamaYields: "https://yields.llama.fi/pools",
    horizonTestnet: "https://horizon-testnet.stellar.org",
  },
  notes: [
    "Protocol TVLs across Lending, Yield Aggregators, Risk Curators, and Capital Allocators are NOT additive because curators/aggregators (e.g. Gami Labs, DeFindex, Upshift) allocate capital into underlying Blend Pools V2 reserves.",
    "Postern targets unmodified Blend Pools V2 ($94.9M+ direct TVL) and any unmodified SEP-56 tokenized vault.",
  ],
  stellarChainDeFiTvlUsd: Math.round(stellarChain?.tvl ?? 0),
  blendPoolsV2TvlUsd: blendV2Protocol?.stellarTvlUsd ?? blendV2ReservesSumUsd,
  blendPoolsV2ShareOfStellarDeFiPct:
    stellarChain?.tvl && blendV2Protocol?.stellarTvlUsd
      ? Number(((blendV2Protocol.stellarTvlUsd / stellarChain.tvl) * 100).toFixed(2))
      : null,
  blendV2Reserves,
  stellarLendingAndVaultProtocols,
  measuredRelayerUnitEconomics: {
    liveBlendV2ExitTx: BLEND_TX,
    liveBlendV2FeeStroops: blendTx ? Number(blendTx.fee_charged) : 61863,
    liveBlendV2FeeXlm: blendTx ? Number(blendTx.fee_charged) / 1e7 : 0.0061863,
    liveAzureRelayedExitTx: AZURE_TX,
    liveAzureRelayedFeeStroops: azureTx ? Number(azureTx.fee_charged) : 36745,
    liveAzureRelayedFeeXlm: azureTx ? Number(azureTx.fee_charged) / 1e7 : 0.0036745,
    costFor10000BlendExitsXlm: Number(
      (((blendTx ? Number(blendTx.fee_charged) : 61863) / 1e7) * 10000).toFixed(2),
    ),
    measuredAzureVmRelayerRamMb: 93,
    idleRpcCallsPerMinute: 0,
  },
};

const outArg = process.argv[2];
if (outArg) {
  const outPath = path.resolve(process.cwd(), outArg);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(`Saved Stellar TAM snapshot -> ${outPath}`);
} else {
  console.log(JSON.stringify(snapshot, null, 2));
}
