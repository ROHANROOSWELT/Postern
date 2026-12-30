import { Address, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { readContract } from "../sdk/index.js";
import type { HoldUntil } from "../sdk/types.js";

/**
 * Pool-danger trigger for exits signed with `holdUntil: "pool-danger"`.
 *
 * Fires when a price the pool lends against jumps away from its recent median, or when the
 * pool leaves Active. The Postern contract does NOT enforce this trigger: it enforces the
 * payout floor, pinned code, expiry and ticket. Whoever holds the signed exit decides when to
 * send it, so a holder can send early, but never below the signed floor or to anyone else.
 */
export const HOLD_UNTIL_POOL_DANGER: HoldUntil = "pool-danger";

export interface PricePoint {
  price: bigint;
  /** Oracle timestamp of the price, in seconds. */
  timestamp: number;
}

export interface PriceJumpConfig {
  /** Distance from the median that fires, in basis points of the median. */
  thresholdBps: number;
  /** Number of earlier prices the median is taken over. */
  windowSize: number;
  /** Earlier prices required before the trigger may fire. */
  minSamples: number;
  /** Prices older than this are ignored. */
  maxAgeSeconds: number;
}

export const DEFAULT_PRICE_JUMP_CONFIG: Readonly<PriceJumpConfig> = {
  thresholdBps: 2_500,
  windowSize: 12,
  minSamples: 3,
  maxAgeSeconds: 900,
};

export type PriceVerdict =
  | { kind: "jump"; median: bigint; price: bigint; deviationBps: number }
  | { kind: "normal"; median: bigint; price: bigint; deviationBps: number }
  | { kind: "warming-up" | "stale" | "missing" };

function median(values: readonly bigint[]): bigint {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2n;
}

/** Judges one price against the prices before it. Missing or stale prices never fire. */
export function judgePrice(
  previous: readonly PricePoint[],
  latest: PricePoint | null,
  nowSeconds: number,
  config: PriceJumpConfig = DEFAULT_PRICE_JUMP_CONFIG,
): PriceVerdict {
  if (!latest || latest.price <= 0n) return { kind: "missing" };
  if (Math.abs(nowSeconds - latest.timestamp) > config.maxAgeSeconds) return { kind: "stale" };
  const window = previous.slice(-config.windowSize).map((p) => p.price);
  if (window.length < config.minSamples) return { kind: "warming-up" };
  const mid = median(window);
  const distance = latest.price > mid ? latest.price - mid : mid - latest.price;
  const deviationBps = Number((distance * 10_000n) / mid);
  return {
    kind: deviationBps > config.thresholdBps ? "jump" : "normal",
    median: mid,
    price: latest.price,
    deviationBps,
  };
}

export interface PoolDangerReader {
  readPool: (pool: string) => Promise<{ status: number; oracle: string; assets: string[] }>;
  readPrice: (oracle: string, asset: string) => Promise<PricePoint | null>;
  /** Optional recent history, so a restarted watcher does not start blind. */
  readHistory?: (oracle: string, asset: string, records: number) => Promise<PricePoint[]>;
}

export interface PoolDangerReport {
  fired: boolean;
  /** True when no reserve price could be judged, so only the pool status is protecting the lender. */
  blind: boolean;
  reason: string;
}

/** Blend pool statuses 0 and 1 are Active; 2 and above are On-Ice, Frozen or Setup. */
const FIRST_INACTIVE_STATUS = 2;
const MAX_HISTORY_TRIES = 2;

export class PoolDangerMonitor {
  private readonly history = new Map<string, PricePoint[]>();
  /** History lookups left per price. Many pool oracles have no `prices` method, so do not ask forever. */
  private readonly historyTriesLeft = new Map<string, number>();

  constructor(
    private readonly reader: PoolDangerReader,
    private readonly config: PriceJumpConfig = DEFAULT_PRICE_JUMP_CONFIG,
  ) {}

  /** Reads a pool once. Throws if the pool itself cannot be read; callers must not treat that as danger. */
  async check(pool: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<PoolDangerReport> {
    const { status, oracle, assets } = await this.reader.readPool(pool);
    const verdicts = await Promise.all(
      assets.map(async (asset) => ({
        asset,
        verdict: await this.observe(oracle, asset, nowSeconds),
      })),
    );
    const judged = verdicts.filter(({ verdict }) => "deviationBps" in verdict);
    const blind = judged.length === 0;

    if (status >= FIRST_INACTIVE_STATUS) {
      return { fired: true, blind, reason: `Pool left Active (status ${status})` };
    }
    for (const { asset, verdict } of judged) {
      if (verdict.kind === "jump") {
        return {
          fired: true,
          blind,
          reason: `Oracle price of ${asset.slice(0, 6)}… is ${(Number((verdict.price * 100n) / verdict.median) / 100).toFixed(2)}x its recent median`,
        };
      }
    }
    return {
      fired: false,
      blind,
      reason: blind
        ? "Holding: no usable oracle price yet, watching pool status only"
        : `Holding: ${judged.length}/${assets.length} reserve prices normal, pool Active`,
    };
  }

  private async observe(oracle: string, asset: string, nowSeconds: number): Promise<PriceVerdict> {
    const key = `${oracle}:${asset}`;
    const triesLeft = this.historyTriesLeft.get(key) ?? MAX_HISTORY_TRIES;
    if (triesLeft > 0 && this.reader.readHistory) {
      const past = await this.reader
        .readHistory(oracle, asset, this.config.windowSize)
        .catch(() => null);
      if (past) {
        this.history.set(
          key,
          past.filter((p) => p.price > 0n).sort((a, b) => a.timestamp - b.timestamp),
        );
      }
      this.historyTriesLeft.set(key, past ? 0 : triesLeft - 1);
    }
    const latest = await this.reader.readPrice(oracle, asset).catch(() => null);
    const known = this.history.get(key) ?? [];
    const previous = latest ? known.filter((p) => p.timestamp < latest.timestamp) : known;
    const verdict = judgePrice(previous, latest, nowSeconds, this.config);
    if (latest && verdict.kind !== "missing" && verdict.kind !== "stale") {
      this.history.set(key, [...previous, latest].slice(-(this.config.windowSize + 1)));
    }
    return verdict;
  }
}

/** Reads Blend pools and their SEP-40 oracles over Soroban RPC. Read-only simulations. */
export function createRpcPoolDangerReader(
  server: rpc.Server,
  source: string,
  networkPassphrase: string,
): PoolDangerReader {
  const read = <T>(id: string, fn: string, args: Parameters<typeof readContract>[3] = []) =>
    readContract<T>(server, id, fn, args, source, networkPassphrase);
  const assetArg = (asset: string) =>
    nativeToScVal(["Stellar", Address.fromString(asset)], { type: ["symbol", "address"] });
  const toPoint = (p: { price: bigint; timestamp: bigint } | null | undefined): PricePoint | null =>
    p ? { price: BigInt(p.price), timestamp: Number(p.timestamp) } : null;

  return {
    readPool: async (pool) => {
      const [config, assets] = await Promise.all([
        read<{ status: number; oracle: string }>(pool, "get_config"),
        read<string[]>(pool, "get_reserve_list"),
      ]);
      return { status: Number(config.status), oracle: config.oracle, assets };
    },
    readPrice: async (oracle, asset) => toPoint(await read(oracle, "lastprice", [assetArg(asset)])),
    readHistory: async (oracle, asset, records) => {
      const points = await read<Array<{ price: bigint; timestamp: bigint }> | null>(
        oracle,
        "prices",
        [assetArg(asset), nativeToScVal(records, { type: "u32" })],
      );
      return (points ?? []).map((p) => toPoint(p)!);
    },
  };
}
