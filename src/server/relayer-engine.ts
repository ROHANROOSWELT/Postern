import type { SignedExitBundle } from "../sdk/types.js";

export type RelayedState =
  | "watching"
  | "landed"
  | "cancelled"
  | "expired"
  | "used"
  | "refused";

export interface TrackedExitItem {
  ticketHex: string;
  bundle: SignedExitBundle;
  state: RelayedState;
  addedAt: number;
  updatedAt: number;
  txHash?: string;
  ledger?: number;
  gain?: string;
  lastReason?: string;
  attempts: number;
  onChainFailures?: number;
}

export interface LedgerTickStats {
  ledger: number;
  watchingEvaluated: number;
  uniquePoolTokenReads: number;
  expiredLocally: number;
  skippedByCashCache: number;
  actionableCandidates: number;
  landedCount: number;
  elapsedMs: number;
}

/**
 * Deduplicated ledger-close evaluation engine shared by `relayer-server.ts`
 * and the scalability benchmark harness.
 *
 * Instead of running 1 RPC simulation per pending exit every 5s ledger,
 * groups all watching bundles by unique `(target, token)`, performs a SINGLE
 * `balance(target)` read per unique pool/token, and filters non-actionable Wait/Early
 * exits in memory before ever invoking `onActionable`.
 */
export async function runDeduplicatedLedgerTick(params: {
  ledger: number;
  items: TrackedExitItem[];
  readPoolCash: (target: string, token: string) => Promise<bigint | null>;
  onActionable: (item: TrackedExitItem) => Promise<void>;
}): Promise<LedgerTickStats> {
  const start = performance.now();
  const watching = params.items.filter((i) => i.state === "watching");

  let expiredLocally = 0;
  let skippedByCashCache = 0;
  let actionableCandidates = 0;
  let landedCount = 0;

  // 1. Fast O(N) local expiry filter (0 RPC calls)
  const active: TrackedExitItem[] = [];
  for (const item of watching) {
    if (params.ledger > item.bundle.terms.validUntil) {
      item.state = "expired";
      item.lastReason = `Expired at ledger ${item.bundle.terms.validUntil}`;
      item.updatedAt = Date.now();
      expiredLocally += 1;
    } else {
      active.push(item);
    }
  }

  // 2. Deduplicate unique `(target, token)` pairs -> 1 RPC cash read per pool/asset
  // Note: Only direct-custody pool adapters (Blend V2 / LendingFixture) or Early-mode
  // exits rely on `token.balance(target)`. Yield-allocating SEP-56 vaults (e.g. DeFindex)
  // hold idle cash in underlying strategies, so Wait-mode SEP-56 exits must NOT be skipped
  // based on `balance(vault) < minGain`.
  const DIRECT_POOL_ADAPTERS = new Set(["blend-v2", "lending-fixture"]);
  const needsCashRead = (item: TrackedExitItem): boolean =>
    item.bundle.terms.cashBelow !== null ||
    DIRECT_POOL_ADAPTERS.has(item.bundle.adapter ?? "");

  const uniquePairs = new Map<string, { target: string; token: string }>();
  for (const item of active) {
    if (!needsCashRead(item)) continue;
    const key = `${item.bundle.target}:${item.bundle.terms.token}`;
    if (!uniquePairs.has(key)) {
      uniquePairs.set(key, {
        target: item.bundle.target,
        token: item.bundle.terms.token,
      });
    }
  }

  const cashCache = new Map<string, bigint | null>();
  await Promise.all(
    Array.from(uniquePairs.entries()).map(async ([key, pair]) => {
      const cash = await params.readPoolCash(pair.target, pair.token).catch(() => null);
      cashCache.set(key, cash);
    }),
  );

  // 3. Evaluate every active exit against cached pool cash before simulating
  for (const item of active) {
    if (item.state !== "watching") continue;
    const key = `${item.bundle.target}:${item.bundle.terms.token}`;
    const cachedCash = needsCashRead(item) ? (cashCache.get(key) ?? null) : null;

    if (cachedCash !== null) {
      const minGain = BigInt(item.bundle.terms.minGain);
      const cashBelow =
        item.bundle.terms.cashBelow !== null
          ? BigInt(item.bundle.terms.cashBelow)
          : null;

      if (cashBelow === null) {
        // Wait mode on direct-custody pool: skip simulation if pool cash < required minGain
        if (cachedCash < minGain) {
          skippedByCashCache += 1;
          continue;
        }
      } else {
        // Early mode: skip simulation if pool cash has not dropped below cashBelow,
        // OR (for direct-custody pools) if pool cash is already below minGain
        const belowMinOnDirectPool =
          DIRECT_POOL_ADAPTERS.has(item.bundle.adapter ?? "") && cachedCash < minGain;
        if (cachedCash >= cashBelow || belowMinOnDirectPool) {
          skippedByCashCache += 1;
          continue;
        }
      }
    }

    actionableCandidates += 1;
    await params.onActionable(item);
    const nextState = item.state as RelayedState;
    if (nextState === "landed") {
      landedCount += 1;
    }
  }

  return {
    ledger: params.ledger,
    watchingEvaluated: watching.length,
    uniquePoolTokenReads: uniquePairs.size,
    expiredLocally,
    skippedByCashCache,
    actionableCandidates,
    landedCount,
    elapsedMs: Number((performance.now() - start).toFixed(3)),
  };
}
