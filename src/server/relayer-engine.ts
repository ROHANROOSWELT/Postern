import { BLEND_V2_1_TESTNET_POOL_ID } from "../adapters/blend.js";
import { DEMO_POOL_WASM_HASH } from "../demo-network.js";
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
  /** Durably persisted hash of an in-flight/unconfirmed broadcast for restart/timeout receipt recovery. */
  pendingTxHash?: string;
  pendingSubmittedAt?: number;
  pendingEnvelopeXdr?: string;
  /** When the pool-danger trigger fired (ms). Once set, a held exit stays released. */
  triggerFiredAt?: number;
  triggerReason?: string;
}

/** True while an exit is waiting for pool danger and must not be sent. */
export function isHeldForDanger(item: TrackedExitItem): boolean {
  return item.bundle.holdUntil === "pool-danger" && item.triggerFiredAt === undefined;
}

export interface LedgerTickStats {
  ledger: number;
  watchingEvaluated: number;
  uniquePoolTokenReads: number;
  expiredLocally: number;
  skippedByCashCache: number;
  skippedByBackoff: number;
  deferredByPreflightCap: number;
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
  /** Maximum actionable candidates evaluated per tick (round-robin via `preflightCursor`). Omit/<=0 for unbounded. */
  maxPreflightsPerTick?: number;
  /** Mutable round-robin cursor shared across ticks so deferred exits never starve. */
  preflightCursor?: { index: number };
  /** Optional cap on unique `(target, token)` cash reads per tick (round-robin via `cashReadCursor`). */
  maxCashReadsPerTick?: number;
  /** Mutable round-robin cursor for unique `(target, token)` cash reads. */
  cashReadCursor?: { index: number };
  /** Maximum concurrent `readPoolCash` RPC calls in flight at once (default 8). */
  maxCashReadConcurrency?: number;
  /** Optional predicate returning true if an item is currently in flight (excluded from expiry mutation & dispatch). */
  isInFlight?: (item: TrackedExitItem) => boolean;
  /** Optional backoff predicate: returns true to skip an exit on this ledger after repeated retryable rejections. */
  shouldSkipForBackoff?: (item: TrackedExitItem, ledger: number) => boolean;
  /** Invoked when pool cash is not yet ready so backoff resets immediately before cash recovers. */
  onCashNotReady?: (item: TrackedExitItem) => void;
}): Promise<LedgerTickStats> {
  const start = performance.now();
  const watching = params.items.filter(
    (i) => i.state === "watching" && !(params.isInFlight?.(i) ?? false),
  );

  let expiredLocally = 0;
  let skippedByCashCache = 0;
  let skippedByBackoff = 0;
  let deferredByPreflightCap = 0;
  let actionableCandidates = 0;
  let landedCount = 0;

  // 1. Fast O(N) local expiry filter (0 RPC calls), skipping any item currently in flight
  const active: TrackedExitItem[] = [];
  for (const item of watching) {
    if (params.isInFlight?.(item)) continue;
    if (params.ledger > item.bundle.terms.validUntil) {
      item.state = "expired";
      item.lastReason = `Expired at ledger ${item.bundle.terms.validUntil}`;
      item.updatedAt = Date.now();
      expiredLocally += 1;
    } else if (!isHeldForDanger(item)) {
      active.push(item);
    }
  }

  // 2. Deduplicate unique `(target, token)` pairs -> 1 RPC cash read per pool/asset.
  // Security: NEVER trust unsigned JSON `bundle.adapter` to bypass cash deduplication on
  // direct-custody pools! Determine direct-custody status from cryptographically signed
  // invocation fields (`target`, `func`, `terms.codeHex`):
  //   - Blend v2.1 (`target === BLEND_V2_1_TESTNET_POOL_ID` or `func === "submit"`) and
  //     LendingFixture (`terms.codeHex === DEMO_POOL_WASM_HASH`) ALWAYS use cash dedup,
  //     even if `bundle.adapter` is omitted or spoofed.
  //   - Yield-allocating SEP-56 vaults (`func === "redeem"`, or `adapter === "sep-56"` on
  //     a non-Blend, non-fixture target) may hold idle cash in underlying strategies, so
  //     Wait-mode SEP-56 exits bypass the idle-cash skip (bounded by `maxPreflightsPerTick`).
  const isKnownDirectPool = (bundle: SignedExitBundle): boolean =>
    bundle.target === BLEND_V2_1_TESTNET_POOL_ID ||
    bundle.func === "submit" ||
    bundle.terms.codeHex.toLowerCase() === DEMO_POOL_WASM_HASH.toLowerCase();

  const isYieldVaultWaitExempt = (bundle: SignedExitBundle): boolean =>
    !isKnownDirectPool(bundle) &&
    (bundle.func === "redeem" || bundle.adapter === "sep-56");

  const usesDirectCashDedup = (item: TrackedExitItem): boolean =>
    item.bundle.terms.cashBelow !== null || !isYieldVaultWaitExempt(item.bundle);

  const uniquePairs = new Map<string, { target: string; token: string }>();
  for (const item of active) {
    if (!usesDirectCashDedup(item)) continue;
    const key = `${item.bundle.target}:${item.bundle.terms.token}`;
    if (!uniquePairs.has(key)) {
      uniquePairs.set(key, {
        target: item.bundle.target,
        token: item.bundle.terms.token,
      });
    }
  }

  const allPairEntries = Array.from(uniquePairs.entries());
  const cashReadCap =
    params.maxCashReadsPerTick && params.maxCashReadsPerTick > 0
      ? Math.min(allPairEntries.length, Math.floor(params.maxCashReadsPerTick))
      : allPairEntries.length;
  const cashStart =
    allPairEntries.length > 0 && params.cashReadCursor
      ? params.cashReadCursor.index % allPairEntries.length
      : 0;
  if (params.cashReadCursor && allPairEntries.length > 0) {
    params.cashReadCursor.index = (cashStart + cashReadCap) % allPairEntries.length;
  }
  const selectedPairs: Array<[string, { target: string; token: string }]> = [];
  for (let i = 0; i < cashReadCap; i += 1) {
    selectedPairs.push(allPairEntries[(cashStart + i) % allPairEntries.length]!);
  }
  const skippedPairKeys = new Set<string>();
  if (selectedPairs.length < allPairEntries.length) {
    const selectedSet = new Set(selectedPairs.map(([k]) => k));
    for (const [k] of allPairEntries) {
      if (!selectedSet.has(k)) skippedPairKeys.add(k);
    }
  }

  const cashCache = new Map<string, bigint | null>();
  const concurrency = Math.max(1, Math.floor(params.maxCashReadConcurrency ?? 8));
  let nextPairIdx = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, selectedPairs.length) }, async () => {
      while (nextPairIdx < selectedPairs.length) {
        const idx = nextPairIdx;
        nextPairIdx += 1;
        const [key, pair] = selectedPairs[idx]!;
        const cash = await params.readPoolCash(pair.target, pair.token).catch(() => null);
        cashCache.set(key, cash);
      }
    }),
  );

  // 3. Collect actionable candidates after cash dedup and retryable-preflight backoff
  const eligible: TrackedExitItem[] = [];
  for (const item of active) {
    if (item.state !== "watching" || params.isInFlight?.(item)) continue;
    const key = `${item.bundle.target}:${item.bundle.terms.token}`;
    if (usesDirectCashDedup(item) && skippedPairKeys.has(key)) {
      deferredByPreflightCap += 1;
      continue;
    }
    const cachedCash = usesDirectCashDedup(item) ? (cashCache.get(key) ?? null) : null;

    if (cachedCash !== null) {
      const minGain = BigInt(item.bundle.terms.minGain);
      const relayerTip = item.bundle.relayerTip ? BigInt(item.bundle.relayerTip) : 0n;
      const requiredGross = minGain + relayerTip;
      const cashBelow =
        item.bundle.terms.cashBelow !== null
          ? BigInt(item.bundle.terms.cashBelow)
          : null;

      if (cashBelow === null) {
        // Wait mode on direct-custody pool: skip simulation if pool cash < required (minGain + relayerTip)
        if (cachedCash < requiredGross) {
          skippedByCashCache += 1;
          params.onCashNotReady?.(item);
          continue;
        }
      } else {
        // Early mode: skip simulation if pool cash has not dropped below cashBelow,
        // OR (for direct-custody pools) if pool cash is already below requiredGross
        const belowMinOnDirectPool =
          !isYieldVaultWaitExempt(item.bundle) && cachedCash < requiredGross;
        if (cachedCash >= cashBelow || belowMinOnDirectPool) {
          skippedByCashCache += 1;
          params.onCashNotReady?.(item);
          continue;
        }
      }
    }

    if (params.shouldSkipForBackoff?.(item, params.ledger)) {
      skippedByBackoff += 1;
      continue;
    }

    eligible.push(item);
  }

  // 4. Enforce per-tick preflight cap with round-robin fairness so phantom queues never starve real exits
  const cap =
    params.maxPreflightsPerTick && params.maxPreflightsPerTick > 0
      ? Math.floor(params.maxPreflightsPerTick)
      : eligible.length;
  const toRunCount = Math.min(eligible.length, cap);
  deferredByPreflightCap += eligible.length - toRunCount;

  const startIndex =
    eligible.length > 0 && params.preflightCursor
      ? params.preflightCursor.index % eligible.length
      : 0;
  if (params.preflightCursor && eligible.length > 0) {
    params.preflightCursor.index = (startIndex + toRunCount) % eligible.length;
  }

  for (let i = 0; i < toRunCount; i += 1) {
    const item = eligible[(startIndex + i) % eligible.length]!;
    if (item.state !== "watching" || params.isInFlight?.(item)) continue;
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
    uniquePoolTokenReads: selectedPairs.length,
    expiredLocally,
    skippedByCashCache,
    skippedByBackoff,
    deferredByPreflightCap,
    actionableCandidates,
    landedCount,
    elapsedMs: Number((performance.now() - start).toFixed(3)),
  };
}
