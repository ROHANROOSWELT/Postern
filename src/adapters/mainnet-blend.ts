import {
  Account,
  Address,
  Asset,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  BlendRequestType,
  discoverBlendV21Reserves,
  encodeBlendRequest,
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
 * Verified public Stellar Mainnet Blend v2.1 pool inspected live via read-only RPC.
 * Backstop v2.1: CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ
 * Pool Factory v2.1: CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL
 */
export const MAINNET_BLEND_V2_1_POOLS: readonly MainnetBlendPoolSpec[] = [
  {
    id: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
    name: "Blend Fixed v2.1 Pool",
    subtitle: "Active Stellar Mainnet Blend v2.1 flagship pool (USDC / EURC / XLM · Comet v1.1 backstop)",
    role: "Active Blend v2.1",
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
    discoverBlendV21Reserves(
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
 * Performs a 100% read-only live scan of Stellar Mainnet Blend v2.1 pools ($0 XLM):
 * fetches exact on-chain WASM hashes (for CAP-85 pinning), pool status, reserve cash,
 * total supplied/borrowed, and real-time utilization %.
 */
export async function inspectMainnetBlendPools(
  pools: readonly MainnetBlendPoolSpec[] = MAINNET_BLEND_V2_1_POOLS,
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
 * for any live Stellar Mainnet Blend v2.1 reserve (no signing, zero Mainnet funds touched).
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

const BLEND_RATE_SCALE = 1_000_000_000_000n;

/**
 * Pools the deposit check reads. The last two were put on ice: they stopped new loans, so
 * deposits left there earn almost nothing. All three run the same pool bytecode.
 */
export const MAINNET_DEPOSIT_POOLS: ReadonlyArray<{ id: string; name: string }> = [
  { id: MAINNET_BLEND_V2_1_POOLS[0]!.id, name: "Blend Fixed v2.1" },
  { id: "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD", name: "Blend Fixed v2 (older)" },
  { id: "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS", name: "YieldBlox" },
];

export interface MainnetDepositCheck {
  poolName: string;
  /** False when the pool is on ice, frozen or in setup. */
  poolActive: boolean;
  assetId: string;
  symbol: string;
  decimals: number;
  /** Everything the address has supplied in this reserve, collateral included. */
  deposited: bigint;
  /** Cash in the pool right now, shared by every lender. */
  poolCash: bigint;
  utilizationPct: number;
  /** Whether Blend itself accepts a full withdrawal at this ledger. */
  canExitNow: boolean;
  /** Why Blend refused, when it did. */
  refusal: string | null;
}

export function isStellarAddress(value: string): boolean {
  return StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value);
}

const BLEND_REFUSALS: Record<number, string> = {
  1205: "The address also has a loan, and this deposit is backing it. Repay first.",
  1206: "The pool's current status does not allow it.",
  1207: "It would push the pool past its utilization limit: borrowers hold too much of the cash.",
};

export function explainBlendRefusal(simulationError: string): string {
  const code = Number(/Error\(Contract, #(\d+)\)/u.exec(simulationError)?.[1]);
  if (BLEND_REFUSALS[code]) return BLEND_REFUSALS[code];
  if (/balance is not sufficient|insufficient balance/iu.test(simulationError) || code === 10) {
    return "The pool does not hold enough cash.";
  }
  return Number.isNaN(code) ? "Blend refused the withdrawal." : `Blend refused with error #${code}.`;
}

/**
 * Asks the live Mainnet pool whether an address could withdraw everything right now, by
 * simulating the withdrawal. Nothing is signed or sent.
 */
export async function checkMainnetDeposit(
  address: string,
): Promise<{ ledger: number; deposits: MainnetDepositCheck[]; unreadPools: string[] }> {
  if (!isStellarAddress(address)) throw new Error("Enter a Stellar address starting with G or C.");
  const results = await Promise.allSettled(
    MAINNET_DEPOSIT_POOLS.map((pool) => checkPoolDeposit(address, pool)),
  );
  const read = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = results.find((r) => r.status === "rejected");
  if (read.length === 0 && failed) throw failed.reason;
  return {
    ledger: Math.max(0, ...read.map((r) => r.ledger)),
    deposits: read.flatMap((r) => r.deposits),
    unreadPools: MAINNET_DEPOSIT_POOLS.filter((_, i) => results[i]!.status === "rejected").map(
      (pool) => pool.name,
    ),
  };
}

async function checkPoolDeposit(address: string, pool: { id: string; name: string }) {
  let lastError: unknown;
  for (const url of getCandidateMainnetRpcUrls()) {
    try {
      return await checkDepositVia(new rpc.Server(url), address, pool);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function checkDepositVia(
  server: rpc.Server,
  address: string,
  pool: { id: string; name: string },
): Promise<{ ledger: number; deposits: MainnetDepositCheck[] }> {
  const read = <T>(id: string, fn: string, args: xdr.ScVal[] = []) =>
    readContract<T>(server, id, fn, args, MAINNET_READONLY_PROBE_ACCOUNT, Networks.PUBLIC);
  const who = Address.fromString(address).toScVal();
  const [config, assets, positions, source] = await Promise.all([
    read<{ status: number }>(pool.id, "get_config"),
    read<string[]>(pool.id, "get_reserve_list"),
    read<{ supply: Record<number, bigint>; collateral: Record<number, bigint> }>(
      pool.id,
      "get_positions",
      [who],
    ),
    server.getAccount(MAINNET_READONLY_PROBE_ACCOUNT),
  ]);
  const held = assets
    .map((assetId, index) => ({
      assetId,
      supplyShares: BigInt(positions.supply[index] ?? 0n),
      collateralShares: BigInt(positions.collateral[index] ?? 0n),
    }))
    .filter((h) => h.supplyShares + h.collateralShares > 0n);

  let ledger = 0;
  const deposits = await Promise.all(
    held.map(async ({ assetId, supplyShares, collateralShares }): Promise<MainnetDepositCheck> => {
      const [symbol, decimals, cash, reserve] = await Promise.all([
        read<string>(assetId, "symbol"),
        read<number>(assetId, "decimals"),
        read<bigint>(assetId, "balance", [Address.fromString(pool.id).toScVal()]),
        read<{ data: Record<"b_rate" | "d_rate" | "b_supply" | "d_supply", bigint> }>(
          pool.id,
          "get_reserve",
          [Address.fromString(assetId).toScVal()],
        ),
      ]);
      const { b_rate, d_rate, b_supply, d_supply } = reserve.data;
      const supplied = (supplyShares * b_rate) / BLEND_RATE_SCALE;
      const collateral = (collateralShares * b_rate) / BLEND_RATE_SCALE;
      const requests = [
        { requestType: BlendRequestType.Withdraw, amount: supplied },
        { requestType: BlendRequestType.WithdrawCollateral, amount: collateral },
      ]
        .filter((q) => q.amount > 0n)
        .map((q) => encodeBlendRequest({ address: assetId, ...q }));
      const tx = new TransactionBuilder(new Account(source.accountId(), source.sequenceNumber()), {
        fee: "100",
        networkPassphrase: Networks.PUBLIC,
      })
        .addOperation(
          new Contract(pool.id).call("submit", who, who, who, xdr.ScVal.scvVec(requests)),
        )
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim) && !sim.error.includes("HostError")) {
        throw new Error(sim.error); // An endpoint fault, not Blend's answer.
      }
      ledger = Math.max(ledger, sim.latestLedger);
      const totalSupply = b_supply * b_rate;
      return {
        poolName: pool.name,
        poolActive: Number(config.status) < 2,
        assetId,
        symbol: assetId === MAINNET_NATIVE_XLM_SAC_ID ? "XLM" : symbol,
        decimals: Number(decimals),
        deposited: supplied + collateral,
        poolCash: BigInt(cash),
        utilizationPct:
          totalSupply > 0n ? Number((d_supply * d_rate * 10_000n) / totalSupply) / 100 : 0,
        canExitNow: rpc.Api.isSimulationSuccess(sim),
        refusal: rpc.Api.isSimulationError(sim) ? explainBlendRefusal(sim.error) : null,
      };
    }),
  );
  return { ledger, deposits };
}
