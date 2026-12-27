import { Address, Asset, Networks, rpc } from "@stellar/stellar-sdk";
import {
  BlendRequestType,
  discoverBlendV2Reserves,
  type DiscoveredBlendReserve,
} from "./blend.js";
import { readContract, resolveTargetWasmHash } from "../sdk/index.js";

/**
 * Public Stellar Mainnet Soroban RPC endpoints ($0 read-only telemetry).
 */
export const PUBLIC_MAINNET_RPC_URLS: readonly string[] = [
  "https://rpc.lightsail.network",
  "https://soroban-rpc.mainnet.stellar.gateway.fm",
  "https://mainnet.sorobanrpc.com",
];

function getCandidateMainnetRpcUrls(): string[] {
  const urls: string[] = [];
  if (typeof window !== "undefined" && window.location?.origin?.startsWith("http")) {
    // Prefer same-origin read-only Vercel proxy in browser to avoid third-party CORS/rate-limit drops.
    urls.push(`${window.location.origin}/api/mainnet-rpc`);
  }
  urls.push(...PUBLIC_MAINNET_RPC_URLS);
  return urls;
}

/**
 * Well-known read-only Stellar Mainnet account used purely as simulation source
 * for `simulateTransaction` view reads (zero signatures, zero fees, zero Mainnet spend).
 */
const MAINNET_READONLY_PROBE_ACCOUNT =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

export const MAINNET_NATIVE_XLM_SAC_ID = Asset.native().contractId(Networks.PUBLIC);

export interface MainnetBlendPoolSpec {
  id: string;
  name: string;
  subtitle: string;
  role: string;
}

/**
 * Verified public Stellar Mainnet Blend V2 pools inspected live via read-only RPC.
 */
export const MAINNET_BLEND_V2_POOLS: readonly MainnetBlendPoolSpec[] = [
  {
    id: "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD",
    name: "Blend Fixed v2.1 Pool",
    subtitle: "Primary Stellar Mainnet stablecoin & XLM pool (USDC / EURC / XLM)",
    role: "Active Flagship",
  },
  {
    id: "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS",
    name: "YieldBlox DAO Pool (V2)",
    subtitle: "Subject of the Feb 22, 2026 $10M oracle drain & bad-debt event",
    role: "Historical Incident",
  },
];

export type ReserveRiskStatus = "healthy" | "elevated" | "crunch" | "iced";

export interface MainnetPoolSnapshot {
  spec: MainnetBlendPoolSpec;
  wasmHashHex: string;
  isExternalRef: boolean;
  poolStatus: number | null;
  poolStatusLabel: string;
  latestLedger: number;
  rpcUrl: string;
  reserves: Array<
    DiscoveredBlendReserve & {
      risk: ReserveRiskStatus;
    }
  >;
  error?: string;
}

export function classifyReserveRisk(
  utilizationPct: number,
  poolStatus: number | null,
): ReserveRiskStatus {
  if (poolStatus !== null && poolStatus >= 2) return "iced";
  if (utilizationPct >= 90) return "crunch";
  if (utilizationPct >= 75) return "elevated";
  return "healthy";
}

export function poolStatusName(status: number | null): string {
  switch (status) {
    case 0:
    case 1:
      return "Active";
    case 2:
    case 3:
      return "On-Ice";
    case 4:
    case 5:
      return "Frozen";
    default:
      return "Unknown";
  }
}

export function formatTokenUnits(amount: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const frac = (amount % scale).toString().padStart(decimals, "0").slice(0, 2);
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${wholeStr}.${frac}`;
}

export async function connectPublicMainnetRpc(): Promise<{
  server: rpc.Server;
  rpcUrl: string;
  latestLedger: number;
}> {
  let lastErr: unknown;
  for (const rpcUrl of getCandidateMainnetRpcUrls()) {
    try {
      const server = new rpc.Server(rpcUrl);
      const latest = await server.getLatestLedger();
      return { server, rpcUrl, latestLedger: latest.sequence };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error("All public Stellar Mainnet RPC endpoints failed to respond.");
}

async function scanSingleMainnetPool(
  server: rpc.Server,
  rpcUrl: string,
  latestLedger: number,
  spec: MainnetBlendPoolSpec,
): Promise<MainnetPoolSnapshot> {
  const [resolved, reserves, configRaw] = await Promise.all([
    resolveTargetWasmHash(server, spec.id),
    discoverBlendV2Reserves(
      server,
      MAINNET_READONLY_PROBE_ACCOUNT,
      spec.id,
      Networks.PUBLIC,
    ),
    readContract<{ status?: number }>(
      server,
      spec.id,
      "get_config",
      [],
      MAINNET_READONLY_PROBE_ACCOUNT,
      Networks.PUBLIC,
    ).catch(() => null),
  ]);

  const poolStatus =
    typeof configRaw?.status === "number" ? configRaw.status : null;

  return {
    spec,
    wasmHashHex: resolved.wasmHashHex,
    isExternalRef: resolved.isExternalRef,
    poolStatus,
    poolStatusLabel: poolStatusName(poolStatus),
    latestLedger,
    rpcUrl,
    reserves: reserves.map((r) => ({
      ...r,
      symbol:
        r.assetId === MAINNET_NATIVE_XLM_SAC_ID || r.symbol === "native"
          ? "XLM"
          : r.symbol,
      risk: classifyReserveRisk(r.utilizationPct, poolStatus),
    })),
  };
}

/**
 * Performs a 100% read-only live scan of Stellar Mainnet Blend V2 pools ($0 XLM):
 * fetches exact on-chain WASM hashes (for CAP-85 pinning), pool status, reserve cash,
 * total supplied/borrowed, and real-time utilization %.
 */
export async function inspectMainnetBlendPools(
  pools: readonly MainnetBlendPoolSpec[] = MAINNET_BLEND_V2_POOLS,
): Promise<MainnetPoolSnapshot[]> {
  const { server, rpcUrl, latestLedger } = await connectPublicMainnetRpc();
  const fallbacks = getCandidateMainnetRpcUrls().filter((u) => u !== rpcUrl);

  const results: MainnetPoolSnapshot[] = [];
  for (const spec of pools) {
    let lastErr: unknown;
    let snapshot: MainnetPoolSnapshot | null = null;
    try {
      snapshot = await scanSingleMainnetPool(server, rpcUrl, latestLedger, spec);
    } catch (err) {
      lastErr = err;
      for (const altUrl of fallbacks) {
        try {
          const altServer = new rpc.Server(altUrl);
          snapshot = await scanSingleMainnetPool(altServer, altUrl, latestLedger, spec);
          break;
        } catch (altErr) {
          lastErr = altErr;
        }
      }
    }
    if (snapshot) {
      results.push(snapshot);
    } else {
      results.push({
        spec,
        wasmHashHex: "",
        isExternalRef: false,
        poolStatus: null,
        poolStatusLabel: "Unavailable",
        latestLedger,
        rpcUrl,
        reserves: [],
        error: lastErr instanceof Error ? lastErr.message : String(lastErr),
      });
    }
  }
  return results;
}

/**
 * Builds an unsigned, read-only preview of the exact CAP-85 pinned ExitTerms JSON
 * for any live Stellar Mainnet Blend V2 reserve (no signing, zero Mainnet funds touched).
 */
export function buildMainnetExitPreviewPayload(params: {
  poolId: string;
  wasmHashHex: string;
  assetId: string;
  symbol: string;
  decimals: number;
  amountWhole: number;
  floorBps?: number;
  relayerTipWhole?: number;
  latestLedger: number;
}) {
  const scale = 10n ** BigInt(params.decimals);
  const amount = BigInt(Math.max(1, Math.round(params.amountWhole))) * scale;
  const floorBps = params.floorBps ?? 9900; // 99.0% default floor
  const minGain = (amount * BigInt(floorBps)) / 10_000n;
  const relayerTip =
    params.relayerTipWhole && params.relayerTipWhole > 0
      ? (BigInt(Math.round(params.relayerTipWhole * 100)) * scale) / 100n
      : 0n;

  return {
    previewOnly: true,
    network: "mainnet (read-only CAP-85 preview)",
    targetPool: Address.fromString(params.poolId).toString(),
    targetFunction: "submit",
    requestType: BlendRequestType.Withdraw,
    asset: {
      contractId: params.assetId,
      symbol: params.symbol,
      decimals: params.decimals,
    },
    requestedAmount: amount.toString(),
    terms: {
      token: params.assetId,
      min_gain: minGain.toString(),
      cash_below: null,
      code: params.wasmHashHex,
      valid_until: params.latestLedger + 17_280,
      ticket: "<32-byte random per-exit nonce>",
    },
    relayerTip: relayerTip.toString(),
    entrypoint: relayerTip > 0n ? "exit_with_tip" : "exit",
  };
}
