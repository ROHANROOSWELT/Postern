import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  inspectBundleOffline,
  type SignedExitBundle,
  type TryLandOptions,
  type TryLandResult,
} from "../sdk/index.js";
import type { PoolDangerReport } from "../watcher/triggers.js";
import {
  isHeldForDanger,
  runDeduplicatedLedgerTick,
  type TrackedExitItem as StoredExit,
} from "./relayer-engine.js";
import {
  RelayerStore,
  exitStoreKey,
  validateAndCanonicalizeBundle,
} from "./relayer-store.js";

export type { StoredExit };
export { exitStoreKey };

export type PreflightExitResult =
  | { status: "ready"; prepared?: TryLandOptions["prepared"] }
  | { status: "cancelled" | "expired" | "already_used"; reason: string }
  | {
      status: "preflight_rejected";
      reason: string;
      retryable: boolean;
      contractErrorCode?: number;
      errorName?: string;
    };

export type PendingTxCheckResult =
  | { status: "landed"; txHash: string; ledger: number; gain: bigint; envelopeXdr?: string }
  | { status: "failed"; txHash: string; ledger?: number; error: string; envelopeXdr?: string }
  | { status: "pending" }
  | { status: "not_found" };

export interface ExecuteLandHooks {
  prepared?: TryLandOptions["prepared"];
  onSubmitted?: (info: {
    txHash: string;
    envelopeXdr: string;
    feePayer: string;
  }) => void | Promise<void>;
}

export interface RelayerAppOptions {
  dataDir: string;
  relayerPublicKey: string;
  getLatestLedger: () => Promise<number>;
  readPoolCash: (target: string, token: string) => Promise<bigint | null>;
  /**
   * Optional read-only preflight hook executed OUTSIDE the fee-payer `submissionChain` mutex
   * so failing preflights never stall concurrent incoming requests or broadcasts.
   */
  preflightExit?: (bundle: SignedExitBundle) => Promise<PreflightExitResult>;
  executeLand: (
    bundle: SignedExitBundle,
    hooks?: ExecuteLandHooks,
  ) => Promise<TryLandResult>;
  /** Judges a pool for exits with `holdUntil: "pool-danger"`. Without it such exits are refused. */
  checkPoolDanger?: (target: string) => Promise<PoolDangerReport>;
  /**
   * Optional on-chain transaction lookup used to recover receipts (`txHash`/`gain`) after
   * a relayer restart or confirmation timeout when `item.pendingTxHash` was persisted.
   */
  checkTransaction?: (txHash: string) => Promise<PendingTxCheckResult>;
  /** How long to wait before clearing a `not_found` pendingTxHash (ms; default 25_000). */
  pendingTxExpiryMs?: number;
  /** Pin hosted relayer to a single Postern contract ID (prevents fee-draining custom contracts). */
  allowedPosternId?: string;
  /** Optional allowlist of target pool contract IDs accepted by the hosted relayer. */
  allowedTargetIds?: string[];
  /** Optional allowlist of pinned target Wasm hashes (`terms.codeHex`) accepted by the hosted relayer. */
  allowedTargetWasmHashes?: string[];
  /** Optional allowlist of settlement token contract IDs (`terms.token`) accepted by the hosted relayer. */
  allowedTokenIds?: string[];
  /** Maximum actionable preflights evaluated per ledger tick (round-robin; default 16). */
  maxPreflightsPerTick?: number;
  /** Maximum unique `(target, token)` pool-cash reads per ledger tick (round-robin; default 32). */
  maxCashReadsPerTick?: number;
  /** Maximum concurrent `readPoolCash` RPC calls in flight at once (default 4). */
  maxCashReadConcurrency?: number;
  /** Optional cache TTL in ms for `GET /health` latest-ledger RPC lookups (default 0). */
  healthLedgerCacheMs?: number;
  /** Cap accepted bundle expiry horizon (ledgers ahead of latestObservedLedger; default 17,280 = ~24h). */
  maxExpiryLedgers?: number;
  /** Cap consecutive failed on-chain submissions per exit before refusing (default 3). */
  maxOnChainFailures?: number;
  /** Durable rolling 24h aggregate spend cap in stroops across all sponsored exits (default 50,000,000 = 5 XLM). */
  maxDailySpendStroops?: bigint;
  /** Durable rolling 24h per-signer spend sub-cap in stroops (default 10,000,000 = 1 XLM). */
  maxDailySpendPerSignerStroops?: bigint;
  /** Maximum fee reserved before each send and retained if unresolved (default 2,100,000 stroops = 0.21 XLM). */
  maxFeePerTxStroops?: bigint;
  /** @deprecated Alias for maxFeePerTxStroops. */
  estimatedSpendPerTxStroops?: bigint;
  /** Rolling spend budget window in ms (default 24h). */
  spendWindowMs?: number;
  maxBodyBytes?: number;
  maxWatchingExits?: number;
  maxWatchingPerSigner?: number;
  maxCompletedHistory?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxReads?: number;
  rateLimitMaxWrites?: number;
  rateLimitMaxWritesPerSigner?: number;
  landCooldownMs?: number;
  trustProxy?: boolean;
  proxySecret?: string;
  /** When true (and proxySecret is configured), reject direct /api/* requests missing the proxy secret with 403. */
  requireProxySecret?: boolean;
  /** Deployed Git commit SHA reported on GET /health for verifiable deployment provenance. */
  gitSha?: string | null;
}

export interface RelayerSummary {
  ticketHex: string;
  signer: string;
  state: StoredExit["state"];
  txHash: string | null;
  ledger: number | null;
  gain: string | null;
  lastReason: string | null;
  attempts: number;
  updatedAt: number;
  relayerPublicKey: string;
  /** Present only for exits held until pool danger. */
  trigger?: { status: "holding" | "fired"; firedAt: number | null; reason: string | null };
}

export interface RelayerApp {
  server: http.Server;
  exits: Map<string, StoredExit>;
  loadExits: () => void;
  saveExits: () => void;
  pollOnce: () => Promise<void>;
  attemptExit: (item: StoredExit, persist?: boolean) => Promise<StoredExit>;
  getLatestLedgerCached: () => number;
  getLastProcessedLedger: () => number;
  getStateLoadError: () => string | null;
  getDailySpentStroops: () => bigint;
}

function extractEnvelopeMaxFeeStroops(
  envelopeXdr: string | undefined,
  networkPassphrase: string,
  fallback: bigint,
): bigint {
  if (!envelopeXdr) return fallback;
  try {
    const tx = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
    const fee = BigInt(tx.fee);
    return fee > 0n ? fee : fallback;
  } catch {
    return fallback;
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  check(
    key: string,
    maxRequests: number,
    windowMs: number,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSec: number } {
    if (maxRequests <= 0) return { allowed: true, retryAfterSec: 0 };
    const cutoff = now - windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, recent);
      return { allowed: false, retryAfterSec };
    }
    recent.push(now);
    this.buckets.set(key, recent);
    // Keep bucket map strictly bounded even under IP spray within a single window
    if (this.buckets.size > 10_000) {
      for (const [k, stamps] of this.buckets) {
        if (stamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
      while (this.buckets.size > 10_000) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }
}

function extractHeaderString(
  header: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(header)) return header[0]?.trim() || undefined;
  return typeof header === "string" && header.trim().length > 0
    ? header.trim()
    : undefined;
}

export function resolveClientIp(
  req: IncomingMessage,
  options: { trustProxy: boolean; proxySecret?: string },
): string {
  const secretHeader = extractHeaderString(req.headers["x-postern-proxy-secret"]);
  const hasValidProxySecret =
    Boolean(options.proxySecret) &&
    Boolean(secretHeader) &&
    timingSafeMatch(secretHeader!, options.proxySecret!);

  // Only trust forwarded IP headers when explicitly behind a trusted proxy
  // (e.g. Vercel serverless proxy with matching secret, or trustProxy=true).
  // On untrusted direct requests, ignore forwarded headers to prevent IP spoofing.
  if (hasValidProxySecret || options.trustProxy) {
    const vercelIp = extractHeaderString(req.headers["x-vercel-forwarded-for"]);
    if (vercelIp) {
      const ip = vercelIp.split(",")[0]?.trim();
      if (ip) return ip;
    }
    const realIp = extractHeaderString(req.headers["x-real-ip"]);
    if (realIp) return realIp;
    const xff = extractHeaderString(req.headers["x-forwarded-for"]);
    if (xff) {
      const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
      const trustedClient = parts[parts.length - 1];
      if (trustedClient) return trustedClient;
    }
  }

  return req.socket?.remoteAddress ?? "unknown";
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

async function readJsonBody(
  req: IncomingMessage,
  maxBodyBytes: number,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        settled = true;
        req.pause();
        const err = new Error("Payload too large.");
        (err as Error & { statusCode?: number }).statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error("Invalid JSON body.");
        (err as Error & { statusCode?: number }).statusCode = 400;
        reject(err);
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export function createRelayerApp(options: RelayerAppOptions): RelayerApp {
  const allowedPosternId = options.allowedPosternId?.trim() || undefined;
  const allowedTargetIds =
    options.allowedTargetIds && options.allowedTargetIds.length > 0
      ? new Set(options.allowedTargetIds.map((s) => s.trim()).filter(Boolean))
      : null;
  const allowedTargetWasmHashes =
    options.allowedTargetWasmHashes && options.allowedTargetWasmHashes.length > 0
      ? new Set(options.allowedTargetWasmHashes.map((s) => s.trim().toLowerCase()).filter(Boolean))
      : null;
  const allowedTokenIds =
    options.allowedTokenIds && options.allowedTokenIds.length > 0
      ? new Set(options.allowedTokenIds.map((s) => s.trim()).filter(Boolean))
      : null;
  const maxPreflightsPerTick =
    options.maxPreflightsPerTick !== undefined
      ? Math.max(0, Math.floor(options.maxPreflightsPerTick))
      : 16;
  const maxCashReadsPerTick =
    options.maxCashReadsPerTick !== undefined
      ? Math.max(0, Math.floor(options.maxCashReadsPerTick))
      : 32;
  const maxCashReadConcurrency =
    options.maxCashReadConcurrency !== undefined
      ? Math.max(1, Math.floor(options.maxCashReadConcurrency))
      : 4;
  const healthLedgerCacheMs = Math.max(0, options.healthLedgerCacheMs ?? 0);
  const pendingTxExpiryMs = Math.max(0, options.pendingTxExpiryMs ?? 25_000);
  const maxExpiryLedgers = Math.max(5, options.maxExpiryLedgers ?? 17_280);
  const maxOnChainFailures = Math.max(1, options.maxOnChainFailures ?? 3);
  const maxDailySpendStroops = options.maxDailySpendStroops ?? 50_000_000n; // 5 XLM/24h
  const maxDailySpendPerSignerStroops =
    options.maxDailySpendPerSignerStroops ?? 10_000_000n; // 1 XLM/24h per signer
  const maxFeePerTxStroops =
    options.maxFeePerTxStroops ?? options.estimatedSpendPerTxStroops ?? 2_100_000n; // 0.21 XLM max reservation per tx
  const spendWindowMs = Math.max(1000, options.spendWindowMs ?? 24 * 60 * 60 * 1000);
  const maxBodyBytes = options.maxBodyBytes ?? 32 * 1024;
  const maxWatchingExits = Math.max(1, options.maxWatchingExits ?? 250);
  const maxWatchingPerSigner = Math.max(1, options.maxWatchingPerSigner ?? 25);
  const maxCompletedHistory = Math.max(1, options.maxCompletedHistory ?? 250);
  const rateLimitWindowMs = Math.max(1000, options.rateLimitWindowMs ?? 60_000);
  const rateLimitMaxReads = options.rateLimitMaxReads ?? 120;
  const rateLimitMaxWrites = options.rateLimitMaxWrites ?? 30;
  const rateLimitMaxWritesPerSigner = options.rateLimitMaxWritesPerSigner ?? 20;
  const landCooldownMs = Math.max(0, options.landCooldownMs ?? 5_000);
  const trustProxy = options.trustProxy ?? false;
  const proxySecret = options.proxySecret?.trim() || undefined;
  const requireProxySecret = Boolean(options.requireProxySecret && proxySecret);

  const startedAt = Date.now();
  const gitSha = options.gitSha?.trim() || process.env.POSTERN_GIT_SHA?.trim() || null;
  const store = new RelayerStore({
    dataDir: options.dataDir,
    maxCompletedHistory,
    spendWindowMs,
  });
  const exits = store.exits;
  const inFlightKeys = new Set<string>();
  const lastManualLandAt = new Map<string, number>();
  const preflightBackoff = new Map<string, { rejects: number; nextLedger: number }>();
  const preflightCursor = { index: 0 };
  const cashReadCursor = { index: 0 };
  const readLimiter = new SlidingWindowLimiter();
  const writeIpLimiter = new SlidingWindowLimiter();
  const writeSignerLimiter = new SlidingWindowLimiter();

  // Separate cursors: health/admission observe `latestObservedLedger`, while
  // `pollOnce()` advances `lastProcessedLedger` so /health can never skip a tick.
  let latestObservedLedger = 0;
  let lastHealthLedgerAt = 0;
  let rpcHealthy = true;
  let lastProcessedLedger = 0;
  let polling = false;
  // Serializes all on-chain submissions per fee-payer account to prevent sequence collisions.
  let submissionChain: Promise<void> = Promise.resolve();

  function loadExits() {
    store.load();
  }

  function saveExits() {
    const prunedKeys = store.saveExits();
    for (const oldKey of prunedKeys) {
      lastManualLandAt.delete(oldKey);
      preflightBackoff.delete(oldKey);
    }
  }

  function safeSaveExits(): boolean {
    try {
      saveExits();
      return true;
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Persistence write failed";
      store.markDegraded(`Relayer persistence write failed (${reason})`);
      return false;
    }
  }

  function countWatching(): number {
    let n = 0;
    for (const item of exits.values()) {
      if (item.state === "watching") n += 1;
    }
    return n;
  }

  function countWatchingForSigner(signer: string): number {
    let n = 0;
    for (const item of exits.values()) {
      if (item.state === "watching" && item.bundle.signer === signer) n += 1;
    }
    return n;
  }

  function findByTicket(ticketHex: string, signer?: string): StoredExit[] {
    const norm = ticketHex.toLowerCase();
    if (signer) {
      const exact = exits.get(exitStoreKey(signer, norm));
      return exact ? [exact] : [];
    }
    const matches: StoredExit[] = [];
    for (const item of exits.values()) {
      if (item.ticketHex === norm) {
        matches.push(item);
      }
    }
    return matches;
  }

  function summarize(item: StoredExit): RelayerSummary {
    return {
      ticketHex: item.ticketHex,
      signer: item.bundle.signer,
      state: item.state,
      txHash: item.txHash ?? null,
      ledger: item.ledger ?? null,
      gain: item.gain ?? null,
      lastReason: item.lastReason ?? null,
      attempts: item.attempts,
      updatedAt: item.updatedAt,
      relayerPublicKey: options.relayerPublicKey,
      ...(item.bundle.holdUntil
        ? {
            trigger: {
              status: isHeldForDanger(item) ? ("holding" as const) : ("fired" as const),
              firedAt: item.triggerFiredAt ?? null,
              reason: item.triggerReason ?? null,
            },
          }
        : {}),
    };
  }

  /** Applies one pool reading to a held exit. Returns true when it releases the exit. */
  function applyDangerReport(item: StoredExit, report: PoolDangerReport): boolean {
    item.triggerReason = report.reason;
    if (!report.fired) return false;
    item.triggerFiredAt = Date.now();
    item.updatedAt = item.triggerFiredAt;
    preflightBackoff.delete(exitStoreKey(item.bundle.signer, item.ticketHex));
    return true;
  }

  /** Reads each pool behind a held exit once. An unreadable pool never releases an exit. */
  async function releaseEndangeredExits(items: StoredExit[]): Promise<boolean> {
    if (!options.checkPoolDanger) return false;
    const targets = [...new Set(items.filter(isHeldForDanger).map((i) => i.bundle.target))];
    let released = false;
    await Promise.all(
      targets.map(async (target) => {
        const report = await options.checkPoolDanger!(target).catch(
          (): PoolDangerReport => ({
            fired: false,
            blind: true,
            reason: "Pool or oracle unreadable; trigger cannot fire until it recovers",
          }),
        );
        for (const item of items) {
          if (item.bundle.target !== target || item.state !== "watching" || !isHeldForDanger(item)) {
            continue;
          }
          released = applyDangerReport(item, report) || released;
        }
      }),
    );
    return released;
  }

  function checkCapacityForNewExit(
    signer: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (store.getStateLoadError()) {
      return {
        ok: false,
        status: 503,
        error: "Relayer state is degraded; refusing new registrations until recovered.",
      };
    }
    if (countWatching() >= maxWatchingExits) {
      return {
        ok: false,
        status: 503,
        error: `Relayer queue is full (${maxWatchingExits} active exits). Try again later.`,
      };
    }
    if (countWatchingForSigner(signer) >= maxWatchingPerSigner) {
      return {
        ok: false,
        status: 429,
        error: `Signer active exit limit reached (${maxWatchingPerSigner} watching exits).`,
      };
    }
    return { ok: true };
  }

  function checkCooldownForExisting(
    key: string,
    item: StoredExit,
  ): { ok: true } | { ok: false; retryAfterSec: number } {
    if (item.state !== "watching" || landCooldownMs <= 0) return { ok: true };
    const now = Date.now();
    const lastAt = lastManualLandAt.get(key) ?? 0;
    if (now - lastAt < landCooldownMs) {
      return {
        ok: false,
        retryAfterSec: Math.max(1, Math.ceil((landCooldownMs - (now - lastAt)) / 1000)),
      };
    }
    lastManualLandAt.set(key, now);
    return { ok: true };
  }

  function checkStaticBundlePolicy(
    bundle: SignedExitBundle,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (bundle.networkPassphrase !== Networks.TESTNET) {
      return {
        ok: false,
        status: 400,
        error: "Invalid networkPassphrase; Testnet passphrase required.",
      };
    }
    if (allowedPosternId && bundle.posternId !== allowedPosternId) {
      return {
        ok: false,
        status: 400,
        error: `Unsupported Postern contract ID. Expected ${allowedPosternId}.`,
      };
    }
    if (allowedTargetIds || allowedTargetWasmHashes) {
      const targetAllowed = allowedTargetIds?.has(bundle.target) ?? false;
      const wasmAllowed =
        allowedTargetWasmHashes?.has(bundle.terms.codeHex.toLowerCase()) ?? false;
      if (!targetAllowed && !wasmAllowed) {
        return {
          ok: false,
          status: 400,
          error:
            "Target contract is not allowlisted on this hosted relayer. Self-relay custom contracts via npm run watch.",
        };
      }
    }
    if (allowedTokenIds && !allowedTokenIds.has(bundle.terms.token)) {
      return {
        ok: false,
        status: 400,
        error:
          "Token contract is not allowlisted on this hosted relayer. Self-relay custom tokens via npm run watch.",
      };
    }
    return { ok: true };
  }

  async function validateBundlePolicy(
    bundle: SignedExitBundle,
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const staticCheck = checkStaticBundlePolicy(bundle);
    if (!staticCheck.ok) return staticCheck;
    let currentLedger = latestObservedLedger;
    try {
      currentLedger = await options.getLatestLedger();
      rpcHealthy = true;
      if (currentLedger > latestObservedLedger) {
        latestObservedLedger = currentLedger;
      }
    } catch {
      rpcHealthy = false;
      // Fall back to cached latestObservedLedger if RPC is briefly unavailable.
    }
    if (currentLedger <= 0) {
      return {
        ok: false,
        status: 503,
        error: "Stellar RPC latest ledger unavailable; try again shortly.",
      };
    }
    if (bundle.terms.validUntil < currentLedger) {
      return {
        ok: false,
        status: 400,
        error: `Bundle already expired (validUntil ${bundle.terms.validUntil} < current ledger ${currentLedger}).`,
      };
    }
    if (bundle.terms.validUntil > currentLedger + maxExpiryLedgers) {
      return {
        ok: false,
        status: 400,
        error: `Expiry exceeds hosted relayer maximum (${maxExpiryLedgers.toLocaleString()} ledgers).`,
      };
    }
    return { ok: true };
  }

  function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = submissionChain.then(fn, fn);
    submissionChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function recordRetryableBackoff(key: string) {
    const prev = preflightBackoff.get(key);
    const rejects = (prev?.rejects ?? 0) + 1;
    // Allow immediate retry on the very next ledger after a single rejection (fast UX for
    // top-ups), then back off exponentially (2, 4, 8, 16, 32, 64 ledgers) on repeated rejects.
    const delayLedgers = rejects <= 1 ? 1 : Math.min(64, 2 ** Math.min(6, rejects - 1));
    const baseLedger = Math.max(latestObservedLedger, lastProcessedLedger);
    preflightBackoff.set(key, {
      rejects,
      nextLedger: baseLedger + delayLedgers,
    });
  }

  async function reconcilePendingTx(
    item: StoredExit,
  ): Promise<"none" | "still_pending" | "resolved"> {
    const expectedHash = item.pendingTxHash;
    if (!expectedHash || !options.checkTransaction) return "none";
    const key = exitStoreKey(item.bundle.signer, item.ticketHex);
    try {
      const check = await options.checkTransaction(expectedHash);
      // Idempotency guard: if another holder already resolved this hash, never double-count
      if (item.pendingTxHash !== expectedHash || item.state !== "watching") {
        return "resolved";
      }
      if (check.status === "landed") {
        item.state = "landed";
        item.txHash = check.txHash;
        item.ledger = check.ledger;
        item.gain = check.gain.toString();
        item.lastReason = undefined;
        item.pendingTxHash = undefined;
        item.pendingSubmittedAt = undefined;
        item.pendingEnvelopeXdr = undefined;
        item.updatedAt = Date.now();
        preflightBackoff.delete(key);
        safeSaveExits();
        return "resolved";
      }
      if (check.status === "failed") {
        item.txHash = check.txHash;
        if (check.ledger !== undefined) item.ledger = check.ledger;
        item.onChainFailures = (item.onChainFailures ?? 0) + 1;
        item.lastReason = check.error;
        item.pendingTxHash = undefined;
        item.pendingSubmittedAt = undefined;
        item.pendingEnvelopeXdr = undefined;
        item.updatedAt = Date.now();
        if (item.onChainFailures >= maxOnChainFailures) {
          preflightBackoff.delete(key);
          item.state = "refused";
          item.lastReason = `Refused after ${item.onChainFailures} on-chain failures: ${check.error}`;
        }
        safeSaveExits();
        return "resolved";
      }
      if (check.status === "pending") {
        return "still_pending";
      }
      // status === "not_found": wait until past envelope timeout window before clearing
      const elapsed = Date.now() - (item.pendingSubmittedAt ?? 0);
      if (elapsed >= pendingTxExpiryMs) {
        item.pendingTxHash = undefined;
        item.pendingSubmittedAt = undefined;
        item.pendingEnvelopeXdr = undefined;
        item.updatedAt = Date.now();
        safeSaveExits();
        return "none";
      }
      return "still_pending";
    } catch {
      // Preserve pendingTxHash across transient RPC lookup errors so receipt is never lost
      return "still_pending";
    }
  }

  /**
   * Admits a newly registered exit bundle, running read-only `preflightExit` BEFORE
   * writing to disk so immediately-refused / cancelled / already-used bundles return
   * HTTP 400 with 0 disk churn and cannot evict legitimate landed receipts from history.
   */
  async function admitNewExit(
    bundle: SignedExitBundle,
    key: string,
    ticketHex: string,
  ): Promise<
    | { ok: false; status: number; error: string }
    | {
        ok: true;
        item: StoredExit;
        shouldAttempt: boolean;
        skipPreflight: boolean;
        prepared?: TryLandOptions["prepared"];
      }
  > {
    const initialCap = checkCapacityForNewExit(bundle.signer);
    if (!initialCap.ok) return initialCap;

    // Refuse a hold this relayer cannot watch, so a lender is never armed against nothing.
    if (bundle.holdUntil && !options.checkPoolDanger) {
      return { ok: false, status: 400, error: "This relayer does not watch pools for danger." };
    }
    // Runs alongside the preflight below. Null means the pool or its oracle could not be read.
    const dangerCheck = bundle.holdUntil
      ? options.checkPoolDanger!(bundle.target).catch(() => null)
      : undefined;

    let initialAttempts = 0;
    let initialReason: string | undefined;
    let shouldAttempt = true;
    let skipPreflight = false;
    let prepared: TryLandOptions["prepared"] | undefined;

    if (options.preflightExit) {
      try {
        // Read-only, so one retry is safe when the RPC returns a malformed or empty reply.
        const pre = await options
          .preflightExit(bundle)
          .catch(() => options.preflightExit!(bundle));
        if (
          pre.status === "cancelled" ||
          pre.status === "expired" ||
          pre.status === "already_used"
        ) {
          return { ok: false, status: 400, error: pre.reason };
        }
        if (pre.status === "preflight_rejected") {
          const reason = pre.errorName
            ? `#${pre.contractErrorCode} ${pre.errorName}: ${pre.reason}`
            : pre.reason;
          if (!pre.retryable) {
            return { ok: false, status: 400, error: reason };
          }
          initialAttempts = 1;
          initialReason = reason;
          shouldAttempt = false;
        } else if (pre.status === "ready") {
          // pre.status === "ready": proceed straight to serialized execution without double-preflighting
          skipPreflight = true;
          prepared = pre.prepared;
        }
      } catch (err) {
        // Fail closed on preflight RPC exception rather than persisting an unverified bundle to disk
        const msg =
          err instanceof Error ? err.message.split("\n")[0] : "Relayer preflight RPC error";
        return {
          ok: false,
          status: 503,
          error: `Relayer preflight temporarily unavailable; retry shortly (${msg}).`,
        };
      }
    }

    const danger = await dangerCheck;
    if (danger === null) {
      return {
        ok: false,
        status: 400,
        error: "Cannot read this pool's status and oracle, so the danger trigger would never fire.",
      };
    }

    // Re-check after async preflight in case a concurrent request registered this key or filled queue
    const existing = exits.get(key);
    if (existing) {
      if (existing.bundle.authEntryXdr !== bundle.authEntryXdr) {
        return {
          ok: false,
          status: 409,
          error:
            "Conflicting signed authorization already registered for this (signer, ticket).",
        };
      }
      return { ok: true, item: existing, shouldAttempt: false, skipPreflight: false };
    }
    const postCap = checkCapacityForNewExit(bundle.signer);
    if (!postCap.ok) return postCap;

    const now = Date.now();
    const item: StoredExit = {
      ticketHex,
      bundle,
      state: "watching",
      addedAt: now,
      updatedAt: now,
      attempts: initialAttempts,
      lastReason: initialReason,
    };
    if (danger && !applyDangerReport(item, danger)) {
      shouldAttempt = false;
    }
    exits.set(key, item);
    lastManualLandAt.set(key, now);
    if (!shouldAttempt) {
      recordRetryableBackoff(key);
    }
    try {
      saveExits();
    } catch (err) {
      // WAL commit itself failed (nothing durable written): roll back in-memory registration
      // completely and degrade relayer so health flips to 503.
      exits.delete(key);
      lastManualLandAt.delete(key);
      preflightBackoff.delete(key);
      const reason = err instanceof Error ? err.message : "Persistence write failed";
      store.markDegraded(`Relayer persistence write failed (${reason})`);
      return {
        ok: false,
        status: 503,
        error: "Relayer persistence write failed; registration aborted.",
      };
    }
    // If WAL committed durably but secondary checkpoint compaction degraded the store,
    // keep the accepted registration in memory (matching WAL replay) and pause broadcast.
    const canAttemptNow = shouldAttempt && store.getStateLoadError() === null;
    return { ok: true, item, shouldAttempt: canAttemptNow, skipPreflight, prepared };
  }

  async function attemptExit(
    item: StoredExit,
    persist = true,
    attemptOpts?: { skipPreflight?: boolean; prepared?: TryLandOptions["prepared"] },
  ): Promise<StoredExit> {
    // Fail closed: NEVER submit on-chain while persisted queue or spend accounting is degraded!
    if (store.getStateLoadError() !== null) return item;
    if (item.state !== "watching") return item;
    // Covers every caller, including manual /land: a held exit is never sent before danger.
    if (isHeldForDanger(item)) return item;
    const key = exitStoreKey(item.bundle.signer, item.ticketHex);
    if (inFlightKeys.has(key)) return item;
    inFlightKeys.add(key);

    const prevState = item.state;
    const prevFailures = item.onChainFailures ?? 0;

    try {
      // 0a. Recover any persisted pending broadcast BEFORE policy/preflight/expiry so a landed receipt is never lost
      const pendingStatus = await reconcilePendingTx(item);
      if (pendingStatus !== "none" || item.state !== "watching") {
        return item;
      }

      // 0b. Enforce current hosted static policy on restored exits (prevents sponsoring tightened-out pools/tokens)
      const staticPolicy = checkStaticBundlePolicy(item.bundle);
      if (!staticPolicy.ok) {
        item.state = "refused";
        item.lastReason = staticPolicy.error;
        item.updatedAt = Date.now();
        preflightBackoff.delete(key);
        if (persist) safeSaveExits();
        return item;
      }

      let prepared = attemptOpts?.prepared;

      // 1. Run read-only preflight OUTSIDE the fee-payer `submissionChain` mutex so
      //    failing/slow simulations never head-of-line block concurrent submissions!
      if (options.preflightExit && !attemptOpts?.skipPreflight) {
        try {
          const pre = await options.preflightExit(item.bundle);
          if (item.state !== "watching") return item;
          if (pre.status !== "ready") {
            item.attempts += 1;
            item.updatedAt = Date.now();
            if (pre.status === "cancelled" || pre.status === "expired") {
              item.state = pre.status;
              item.lastReason = pre.reason;
            } else if (pre.status === "already_used") {
              item.state = "used";
              item.lastReason = pre.reason;
            } else if (pre.status === "preflight_rejected") {
              item.lastReason = pre.errorName
                ? `#${pre.contractErrorCode} ${pre.errorName}: ${pre.reason}`
                : pre.reason;
              if (!pre.retryable) {
                item.state = "refused";
              }
            }
            if (item.state !== prevState) {
              preflightBackoff.delete(key);
              if (persist) safeSaveExits();
            } else {
              // Avoid disk/fsync churn on unchanged retryable preflight rejections; back off instead.
              recordRetryableBackoff(key);
            }
            return item;
          }
          prepared = pre.prepared;
          preflightBackoff.delete(key);
        } catch (err) {
          item.attempts += 1;
          item.updatedAt = Date.now();
          item.lastReason =
            err instanceof Error ? err.message.split("\n")[0] : "Relayer preflight RPC error";
          recordRetryableBackoff(key);
          return item;
        }
      }

      // 2. Only acquire the serialized fee-payer sequence mutex when ready to reserve & broadcast
      return await runSerialized(async () => {
        if (store.getStateLoadError() !== null) return item;
        if (item.state !== "watching") return item;

        // Enforce durable rolling aggregate AND per-signer sponsor budgets via pre-send max-fee reservation
        const spent = store.pruneSpendRecords();
        if (spent + maxFeePerTxStroops > maxDailySpendStroops) {
          item.lastReason = `Relayer daily sponsorship budget reached (${spent}/${maxDailySpendStroops} stroops reserved/spent). Self-relay via npm run watch.`;
          item.updatedAt = Date.now();
          recordRetryableBackoff(key);
          return item;
        }
        const signerSpent = store.getDailySpentForSigner(item.bundle.signer);
        if (signerSpent + maxFeePerTxStroops > maxDailySpendPerSignerStroops) {
          item.lastReason = `Per-signer daily sponsorship sub-cap reached (${signerSpent}/${maxDailySpendPerSignerStroops} stroops). Self-relay via npm run watch.`;
          item.updatedAt = Date.now();
          recordRetryableBackoff(key);
          return item;
        }

        let reservationId: string;
        try {
          reservationId = store.reserveSpend(maxFeePerTxStroops, item.bundle.signer);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message.split("\n")[0] : "Spend reservation write failed";
          item.lastReason = `Spend accounting write failed (${msg}); exit stays queued until storage recovers.`;
          item.updatedAt = Date.now();
          store.markDegraded(`Relayer spend accounting write failed (${msg})`);
          return item;
        }
        item.attempts += 1;
        item.updatedAt = Date.now();
        let pendingPersistedBeforeSend = false;
        try {
          const result = await options.executeLand(item.bundle, {
            prepared,
            onSubmitted: (info) => {
              item.pendingTxHash = info.txHash.toLowerCase();
              item.pendingEnvelopeXdr = info.envelopeXdr;
              item.pendingSubmittedAt = Date.now();
              item.updatedAt = Date.now();
              if (persist) {
                // Persist pendingTxHash synchronously BEFORE broadcast; abort broadcast if
                // WAL commit fails OR if checkpoint compaction degraded the store!
                saveExits();
                pendingPersistedBeforeSend = true;
                if (store.getStateLoadError() !== null) {
                  throw new Error(store.getStateLoadError()!);
                }
              }
            },
          });
          // Always record real on-chain outcomes (`landed` / `failed_onchain`) even if a concurrent
          // tick observed an expiry boundary while the broadcast was in flight, so neither a real
          // payout receipt nor its spent fee can ever be silently discarded.
          if (result.status === "landed") {
            const actualMaxFee = extractEnvelopeMaxFeeStroops(
              result.envelopeXdr,
              item.bundle.networkPassphrase,
              maxFeePerTxStroops,
            );
            store.reconcileSpend(reservationId, actualMaxFee);
            preflightBackoff.delete(key);
            item.state = "landed";
            item.txHash = result.txHash;
            item.ledger = result.ledger;
            item.gain = result.gain.toString();
            item.lastReason = undefined;
            item.pendingTxHash = undefined;
            item.pendingSubmittedAt = undefined;
            item.pendingEnvelopeXdr = undefined;
          } else if (result.status === "failed_onchain") {
            const actualMaxFee = extractEnvelopeMaxFeeStroops(
              result.envelopeXdr,
              item.bundle.networkPassphrase,
              maxFeePerTxStroops,
            );
            store.reconcileSpend(reservationId, actualMaxFee);
            item.txHash = result.txHash;
            item.ledger = result.ledger;
            item.pendingTxHash = undefined;
            item.pendingSubmittedAt = undefined;
            item.pendingEnvelopeXdr = undefined;
            item.onChainFailures = (item.onChainFailures ?? 0) + 1;
            item.lastReason = result.error;
            if (item.onChainFailures >= maxOnChainFailures) {
              preflightBackoff.delete(key);
              item.state = "refused";
              item.lastReason = `Refused after ${item.onChainFailures} on-chain failures: ${result.error}`;
            } else {
              recordRetryableBackoff(key);
            }
          } else if (item.state !== "watching") {
            store.releaseSpend(reservationId);
            return item;
          } else if (result.status === "cancelled" || result.status === "expired") {
            store.releaseSpend(reservationId);
            preflightBackoff.delete(key);
            item.state = result.status;
            item.lastReason = result.reason;
            item.pendingTxHash = undefined;
            item.pendingSubmittedAt = undefined;
            item.pendingEnvelopeXdr = undefined;
          } else if (result.status === "already_used") {
            store.releaseSpend(reservationId);
            preflightBackoff.delete(key);
            item.state = "used";
            item.lastReason = result.reason;
            item.pendingTxHash = undefined;
            item.pendingSubmittedAt = undefined;
            item.pendingEnvelopeXdr = undefined;
          } else if (result.status === "preflight_rejected") {
            store.releaseSpend(reservationId);
            item.pendingTxHash = undefined;
            item.pendingSubmittedAt = undefined;
            item.pendingEnvelopeXdr = undefined;
            item.lastReason = result.errorName
              ? `#${result.contractErrorCode} ${result.errorName}: ${result.reason}`
              : result.reason;
            if (!result.retryable) {
              preflightBackoff.delete(key);
              item.state = "refused";
            } else {
              recordRetryableBackoff(key);
            }
          }
        } catch (err) {
          // Retain reservation AND pendingTxHash conservatively on uncertain RPC/network exception
          // so neither spend nor an in-flight landing receipt can be lost!
          item.lastReason =
            err instanceof Error ? err.message.split("\n")[0] : "Relayer RPC error";
          recordRetryableBackoff(key);
        }
        if (
          persist &&
          (item.state !== prevState ||
            (item.onChainFailures ?? 0) !== prevFailures ||
            (pendingPersistedBeforeSend && item.pendingTxHash === undefined))
        ) {
          safeSaveExits();
        }
        return item;
      });
    } finally {
      inFlightKeys.delete(key);
    }
  }

  async function pollOnce(): Promise<void> {
    if (polling) return;
    // Fail closed: pause all background submissions while state/accounting is degraded
    if (store.getStateLoadError() !== null) return;
    const isItemInFlight = (item: StoredExit) =>
      inFlightKeys.has(exitStoreKey(item.bundle.signer, item.ticketHex));
    const initialWatching = Array.from(exits.values()).filter(
      (e) => e.state === "watching" && !isItemInFlight(e),
    );
    if (initialWatching.length === 0) return;

    polling = true;
    try {
      const ledger = await options.getLatestLedger();
      rpcHealthy = true;
      if (ledger > latestObservedLedger) {
        latestObservedLedger = ledger;
      }
      // Strictly compare against lastProcessedLedger (NOT latestObservedLedger!)
      if (ledger <= lastProcessedLedger) return;
      lastProcessedLedger = ledger;

      // 1. Reconcile any persisted pending broadcasts under inFlightKeys exclusivity BEFORE
      //    expiry/policy checks so receipts survive restarts and never double-count with /land
      let policyMutated = false;
      for (const item of Array.from(exits.values())) {
        if (item.state !== "watching" || isItemInFlight(item)) continue;
        if (item.pendingTxHash) {
          const itemKey = exitStoreKey(item.bundle.signer, item.ticketHex);
          inFlightKeys.add(itemKey);
          try {
            await reconcilePendingTx(item);
          } finally {
            inFlightKeys.delete(itemKey);
          }
          continue;
        }
        // Enforce current hosted policy on restored watching exits
        const staticPolicy = checkStaticBundlePolicy(item.bundle);
        if (!staticPolicy.ok) {
          item.state = "refused";
          item.lastReason = staticPolicy.error;
          item.updatedAt = Date.now();
          preflightBackoff.delete(exitStoreKey(item.bundle.signer, item.ticketHex));
          policyMutated = true;
        }
      }
      if (policyMutated) {
        safeSaveExits();
      }

      // 2. Re-filter against inFlightKeys AND unresolved pendingTxHash AFTER async RPC lookups
      const watchingItems = Array.from(exits.values()).filter(
        (e) => e.state === "watching" && !isItemInFlight(e) && !e.pendingTxHash,
      );
      if (watchingItems.length === 0) return;

      if (await releaseEndangeredExits(watchingItems)) {
        safeSaveExits();
      }

      const stats = await runDeduplicatedLedgerTick({
        ledger,
        items: watchingItems,
        readPoolCash: options.readPoolCash,
        maxPreflightsPerTick,
        preflightCursor,
        maxCashReadsPerTick,
        cashReadCursor,
        maxCashReadConcurrency,
        isInFlight: (item) => isItemInFlight(item) || Boolean(item.pendingTxHash),
        shouldSkipForBackoff: (item, currentLedger) => {
          const b = preflightBackoff.get(exitStoreKey(item.bundle.signer, item.ticketHex));
          return b !== undefined && currentLedger < b.nextLedger;
        },
        onCashNotReady: (item) => {
          preflightBackoff.delete(exitStoreKey(item.bundle.signer, item.ticketHex));
        },
        onActionable: async (item) => {
          // Persist every state transition immediately so interrupted ticks never lose state
          await attemptExit(item, true);
        },
      });
      if (stats.expiredLocally > 0) {
        safeSaveExits();
      }
    } catch {
      rpcHealthy = false;
      // Retry next interval.
    } finally {
      polling = false;
    }
  }

  const httpServer = http.createServer((req, res) => {
    void (async () => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        });
        res.end();
        return;
      }

      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = url.pathname.replace(/\/+$/u, "") || "/";

      // Optional proxy-only lockdown for /api/* (blocks direct unauthenticated access to Azure port 80)
      if (requireProxySecret && pathname.startsWith("/api/")) {
        const secretHeader = extractHeaderString(req.headers["x-postern-proxy-secret"]);
        if (!secretHeader || !timingSafeMatch(secretHeader, proxySecret!)) {
          sendJson(res, 403, { ok: false, error: "Direct access forbidden; use HTTPS proxy." });
          return;
        }
      }

      const clientIp = resolveClientIp(req, { trustProxy, proxySecret });

      // Apply per-IP sliding-window rate limits (separate buckets for reads vs writes)
      const isWrite = req.method === "POST";
      const ipLimit = isWrite
        ? writeIpLimiter.check(clientIp, rateLimitMaxWrites, rateLimitWindowMs)
        : readLimiter.check(clientIp, rateLimitMaxReads, rateLimitWindowMs);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { ok: false, error: "Rate limit exceeded. Try again shortly." },
          { "Retry-After": String(ipLimit.retryAfterSec) },
        );
        return;
      }

      try {
        if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
          const now = Date.now();
          if (
            latestObservedLedger === 0 ||
            healthLedgerCacheMs <= 0 ||
            now - lastHealthLedgerAt >= healthLedgerCacheMs
          ) {
            try {
              const seq = await options.getLatestLedger();
              rpcHealthy = true;
              if (seq > latestObservedLedger) {
                latestObservedLedger = seq;
              }
              lastHealthLedgerAt = now;
            } catch {
              rpcHealthy = false;
              // Use cached observed ledger while surfacing rpcOk: false.
            }
          }
          const all = Array.from(exits.values());
          const dailySpent = store.pruneSpendRecords();
          const loadErr = store.getStateLoadError();
          const storeOk = loadErr === null;
          const healthy = storeOk && rpcHealthy;
          sendJson(res, healthy ? 200 : 503, {
            ok: healthy,
            storeOk,
            rpcOk: rpcHealthy,
            degraded: !storeOk,
            stateLoadError: loadErr,
            service: "postern-relayer",
            gitSha,
            network: "testnet",
            relayerPublicKey: options.relayerPublicKey,
            latestLedger: latestObservedLedger,
            lastProcessedLedger,
            watchedCount: all.filter((e) => e.state === "watching").length,
            maxWatchingExits,
            landedCount: all.filter((e) => e.state === "landed").length,
            totalTracked: all.length,
            dailySpendStroops: dailySpent.toString(),
            maxDailySpendStroops: maxDailySpendStroops.toString(),
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          });
          return;
        }

        if (req.method === "POST" && pathname === "/api/exits") {
          if (store.getStateLoadError() !== null) {
            sendJson(res, 503, {
              ok: false,
              error: "Relayer state is degraded; submissions paused until recovered.",
            });
            return;
          }
          const body = (await readJsonBody(req, maxBodyBytes)) as {
            bundle?: unknown;
          };
          const rawBundle = body?.bundle ?? body;
          const canonical = validateAndCanonicalizeBundle(rawBundle);
          if (!canonical.ok) {
            sendJson(res, 400, { ok: false, error: canonical.error });
            return;
          }
          const bundle = canonical.bundle;
          const inspection = inspectBundleOffline(bundle);
          if (!inspection.valid || !inspection.signatureVerified) {
            sendJson(res, 400, {
              ok: false,
              error:
                inspection.errors[0] ?? "Invalid Ed25519 Soroban authorization entry.",
            });
            return;
          }
          const policy = await validateBundlePolicy(bundle);
          if (!policy.ok) {
            sendJson(res, policy.status, { ok: false, error: policy.error });
            return;
          }

          const signerLimit = writeSignerLimiter.check(
            bundle.signer,
            rateLimitMaxWritesPerSigner,
            rateLimitWindowMs,
          );
          if (!signerLimit.allowed) {
            sendJson(
              res,
              429,
              { ok: false, error: "Signer rate limit exceeded. Try again shortly." },
              { "Retry-After": String(signerLimit.retryAfterSec) },
            );
            return;
          }

          const ticketHex = bundle.terms.ticketHex.toLowerCase();
          const key = exitStoreKey(bundle.signer, ticketHex);
          let item = exits.get(key);
          let shouldAttempt = true;
          let skipPreflight = false;
          let prepared: TryLandOptions["prepared"] | undefined;
          if (item) {
            if (item.bundle.authEntryXdr !== bundle.authEntryXdr) {
              sendJson(res, 409, {
                ok: false,
                error:
                  "Conflicting signed authorization already registered for this (signer, ticket).",
              });
              return;
            }
            const cd = checkCooldownForExisting(key, item);
            if (!cd.ok) {
              sendJson(
                res,
                429,
                { ok: false, error: "Retry cooldown active; wait a few seconds." },
                { "Retry-After": String(cd.retryAfterSec) },
              );
              return;
            }
          } else {
            const admitted = await admitNewExit(bundle, key, ticketHex);
            if (!admitted.ok) {
              sendJson(res, admitted.status, { ok: false, error: admitted.error });
              return;
            }
            item = admitted.item;
            shouldAttempt = admitted.shouldAttempt;
            skipPreflight = admitted.skipPreflight;
            prepared = admitted.prepared;
          }

          if (shouldAttempt) {
            await attemptExit(item, true, { skipPreflight, prepared });
          }
          sendJson(res, 200, {
            ok: true,
            exit: summarize(item),
          });
          return;
        }

        const statusMatch = pathname.match(/^\/api\/exits\/([0-9a-fA-F]{64})$/u);
        if (req.method === "GET" && statusMatch?.[1]) {
          const signerParam = url.searchParams.get("signer")?.trim() || undefined;
          const matches = findByTicket(statusMatch[1], signerParam);
          if (matches.length === 0) {
            sendJson(res, 404, { ok: false, error: "Exit ticket not registered." });
            return;
          }
          if (matches.length > 1) {
            sendJson(res, 409, {
              ok: false,
              error: "Multiple signers registered this ticket; specify ?signer=<G...>.",
            });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            exit: summarize(matches[0]!),
          });
          return;
        }

        const landMatch = pathname.match(/^\/api\/exits\/([0-9a-fA-F]{64})\/land$/u);
        if (req.method === "POST" && landMatch?.[1]) {
          if (store.getStateLoadError() !== null) {
            sendJson(res, 503, {
              ok: false,
              error: "Relayer state is degraded; manual landing paused until recovered.",
            });
            return;
          }
          const urlTicketHex = landMatch[1].toLowerCase();
          const body = (await readJsonBody(req, maxBodyBytes)) as {
            bundle?: SignedExitBundle;
            signer?: string;
          };

          let item: StoredExit | undefined;
          let shouldAttemptLand = true;
          let skipPreflightLand = false;
          let preparedLand: TryLandOptions["prepared"] | undefined;

          if (body?.bundle !== undefined) {
            const canonical = validateAndCanonicalizeBundle(body.bundle);
            if (!canonical.ok) {
              sendJson(res, 400, { ok: false, error: canonical.error });
              return;
            }
            const bundle = canonical.bundle;
            // Enforce exact match between URL ticket and bundle ticket BEFORE inspecting or registering
            if (bundle.terms.ticketHex !== urlTicketHex) {
              sendJson(res, 400, {
                ok: false,
                error: "Bundle ticket does not match URL ticket.",
              });
              return;
            }
            const check = inspectBundleOffline(bundle);
            if (!check.valid || !check.signatureVerified) {
              sendJson(res, 400, {
                ok: false,
                error: check.errors[0] ?? "Invalid Ed25519 Soroban authorization entry.",
              });
              return;
            }
            const policy = await validateBundlePolicy(bundle);
            if (!policy.ok) {
              sendJson(res, policy.status, { ok: false, error: policy.error });
              return;
            }

            const signerLimit = writeSignerLimiter.check(
              bundle.signer,
              rateLimitMaxWritesPerSigner,
              rateLimitWindowMs,
            );
            if (!signerLimit.allowed) {
              sendJson(
                res,
                429,
                { ok: false, error: "Signer rate limit exceeded. Try again shortly." },
                { "Retry-After": String(signerLimit.retryAfterSec) },
              );
              return;
            }

            const key = exitStoreKey(bundle.signer, urlTicketHex);
            item = exits.get(key);
            if (item) {
              if (item.bundle.authEntryXdr !== bundle.authEntryXdr) {
                sendJson(res, 409, {
                  ok: false,
                  error:
                    "Conflicting signed authorization already registered for this (signer, ticket).",
                });
                return;
              }
              const cd = checkCooldownForExisting(key, item);
              if (!cd.ok) {
                sendJson(
                  res,
                  429,
                  { ok: false, error: "Land trigger cooldown active; wait a few seconds." },
                  { "Retry-After": String(cd.retryAfterSec) },
                );
                return;
              }
            } else {
              const admitted = await admitNewExit(bundle, key, urlTicketHex);
              if (!admitted.ok) {
                sendJson(res, admitted.status, { ok: false, error: admitted.error });
                return;
              }
              item = admitted.item;
              shouldAttemptLand = admitted.shouldAttempt;
              skipPreflightLand = admitted.skipPreflight;
              preparedLand = admitted.prepared;
            }
          } else {
            const signerParam =
              url.searchParams.get("signer")?.trim() ||
              (typeof body?.signer === "string" ? body.signer.trim() : undefined);
            const matches = findByTicket(urlTicketHex, signerParam);
            if (matches.length === 0) {
              sendJson(res, 404, { ok: false, error: "Exit ticket not found on relayer." });
              return;
            }
            if (matches.length > 1) {
              sendJson(res, 409, {
                ok: false,
                error:
                  "Multiple signers registered this ticket; provide the bundle or ?signer=<G...>.",
              });
              return;
            }
            item = matches[0]!;
            const signerLimit = writeSignerLimiter.check(
              item.bundle.signer,
              rateLimitMaxWritesPerSigner,
              rateLimitWindowMs,
            );
            if (!signerLimit.allowed) {
              sendJson(
                res,
                429,
                { ok: false, error: "Signer rate limit exceeded. Try again shortly." },
                { "Retry-After": String(signerLimit.retryAfterSec) },
              );
              return;
            }
            const key = exitStoreKey(item.bundle.signer, item.ticketHex);
            const cd = checkCooldownForExisting(key, item);
            if (!cd.ok) {
              sendJson(
                res,
                429,
                { ok: false, error: "Land trigger cooldown active; wait a few seconds." },
                { "Retry-After": String(cd.retryAfterSec) },
              );
              return;
            }
          }

          if (shouldAttemptLand) {
            await attemptExit(item!, true, {
              skipPreflight: skipPreflightLand,
              prepared: preparedLand,
            });
          }
          sendJson(res, 200, {
            ok: true,
            exit: summarize(item!),
          });
          return;
        }

        sendJson(res, 404, { ok: false, error: "Not found." });
      } catch (err) {
        const statusCode =
          (err as Error & { statusCode?: number })?.statusCode ?? 500;
        const msg = err instanceof Error ? err.message : "Internal server error.";
        sendJson(
          res,
          statusCode,
          { ok: false, error: msg },
          statusCode === 413 ? { Connection: "close" } : undefined,
        );
      }
    })();
  });

  return {
    server: httpServer,
    exits,
    loadExits,
    saveExits,
    pollOnce,
    attemptExit,
    getLatestLedgerCached: () => latestObservedLedger,
    getLastProcessedLedger: () => lastProcessedLedger,
    getStateLoadError: () => store.getStateLoadError(),
    getDailySpentStroops: () => store.pruneSpendRecords(),
  };
}
