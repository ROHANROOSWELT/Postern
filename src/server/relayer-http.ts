import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  inspectBundleOffline,
  type SignedExitBundle,
  type TryLandResult,
} from "../sdk/index.js";
import {
  runDeduplicatedLedgerTick,
  type TrackedExitItem as StoredExit,
} from "./relayer-engine.js";

export type { StoredExit };

export interface RelayerAppOptions {
  dataDir: string;
  relayerPublicKey: string;
  getLatestLedger: () => Promise<number>;
  readPoolCash: (target: string, token: string) => Promise<bigint | null>;
  executeLand: (bundle: SignedExitBundle) => Promise<TryLandResult>;
  /** Pin hosted relayer to a single Postern contract ID (prevents fee-draining custom contracts). */
  allowedPosternId?: string;
  /** Cap accepted bundle expiry horizon (ledgers ahead of latestObservedLedger; default 17,280 = ~24h). */
  maxExpiryLedgers?: number;
  /** Cap consecutive failed on-chain submissions per exit before refusing (default 3). */
  maxOnChainFailures?: number;
  /** Durable rolling 24h aggregate spend cap in stroops across all sponsored exits (default 50,000,000 = 5 XLM). */
  maxDailySpendStroops?: bigint;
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

interface SpendRecord {
  id: string;
  ts: number;
  stroops: string;
  status: "reserved" | "reconciled";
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

export function exitStoreKey(signer: string, ticketHex: string): string {
  return `${signer}:${ticketHex.toLowerCase()}`;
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
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        const err = new Error("Payload too large.");
        (err as Error & { statusCode?: number }).statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error("Invalid JSON body.");
        (err as Error & { statusCode?: number }).statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

export function createRelayerApp(options: RelayerAppOptions): RelayerApp {
  const allowedPosternId = options.allowedPosternId?.trim() || undefined;
  const maxExpiryLedgers = Math.max(5, options.maxExpiryLedgers ?? 17_280);
  const maxOnChainFailures = Math.max(1, options.maxOnChainFailures ?? 3);
  const maxDailySpendStroops = options.maxDailySpendStroops ?? 50_000_000n; // 5 XLM/24h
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
  const exitsFile = path.join(options.dataDir, "exits.json");
  const exitsBackupFile = path.join(options.dataDir, "exits.json.bak");
  const spendFile = path.join(options.dataDir, "spend-budget.json");
  const spendBackupFile = path.join(options.dataDir, "spend-budget.json.bak");
  const exits = new Map<string, StoredExit>();
  const inFlightKeys = new Set<string>();
  const lastManualLandAt = new Map<string, number>();
  const readLimiter = new SlidingWindowLimiter();
  const writeIpLimiter = new SlidingWindowLimiter();
  const writeSignerLimiter = new SlidingWindowLimiter();

  // Separate cursors: health/admission observe `latestObservedLedger`, while
  // `pollOnce()` advances `lastProcessedLedger` so /health can never skip a tick.
  let latestObservedLedger = 0;
  let lastProcessedLedger = 0;
  let polling = false;
  let stateLoadError: string | null = null;
  let spendRecords: SpendRecord[] = [];
  // Serializes all on-chain submissions per fee-payer account to prevent sequence collisions.
  let submissionChain: Promise<void> = Promise.resolve();

  function ensureDataDir() {
    fs.mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
  }

  function atomicWriteJson(targetPath: string, data: unknown, backupPath?: string) {
    ensureDataDir();
    if (backupPath && fs.existsSync(targetPath)) {
      try {
        fs.copyFileSync(targetPath, backupPath);
        fs.chmodSync(backupPath, 0o600);
      } catch {
        // Best-effort backup snapshot.
      }
    }
    const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, targetPath);
  }

  function pruneSpendRecords(now = Date.now()): bigint {
    const cutoff = now - spendWindowMs;
    spendRecords = spendRecords.filter((r) => r.ts > cutoff);
    let total = 0n;
    for (const r of spendRecords) {
      total += BigInt(r.stroops);
    }
    return total;
  }

  function parseSpendFile(filePath: string): SpendRecord[] {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(raw)) {
      throw new Error("Spend file root is not an array.");
    }
    const out: SpendRecord[] = [];
    for (const entry of raw) {
      if (
        !entry ||
        typeof entry !== "object" ||
        typeof (entry as SpendRecord).ts !== "number" ||
        typeof (entry as SpendRecord).stroops !== "string"
      ) {
        throw new Error("Spend file contains invalid entry.");
      }
      BigInt((entry as SpendRecord).stroops); // validate integer string
      out.push({
        id:
          typeof (entry as SpendRecord).id === "string"
            ? (entry as SpendRecord).id
            : `legacy-${(entry as SpendRecord).ts}`,
        ts: (entry as SpendRecord).ts,
        stroops: (entry as SpendRecord).stroops,
        status:
          (entry as SpendRecord).status === "reserved" ? "reserved" : "reconciled",
      });
    }
    return out;
  }

  function persistSpendRecords() {
    atomicWriteJson(spendFile, spendRecords, spendBackupFile);
  }

  function loadSpendRecords(): string | null {
    spendRecords = [];
    if (!fs.existsSync(spendFile)) return null;
    try {
      spendRecords = parseSpendFile(spendFile);
      pruneSpendRecords();
      return null;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Corrupt spend-budget.json";
      try {
        const corruptCopy = `${spendFile}.corrupt.${Date.now()}`;
        fs.copyFileSync(spendFile, corruptCopy);
        fs.chmodSync(corruptCopy, 0o600);
      } catch {
        // Best-effort snapshot.
      }
      if (fs.existsSync(spendBackupFile)) {
        try {
          spendRecords = parseSpendFile(spendBackupFile);
          pruneSpendRecords();
          atomicWriteJson(spendFile, spendRecords);
          return null;
        } catch {
          // Fall through to degraded state.
        }
      }
      return `Failed to load persisted spend budget (${reason})`;
    }
  }

  function reserveSpend(stroops: bigint): string {
    pruneSpendRecords();
    const id = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
    spendRecords.push({
      id,
      ts: Date.now(),
      stroops: stroops.toString(),
      status: "reserved",
    });
    persistSpendRecords();
    return id;
  }

  function releaseSpend(id: string) {
    spendRecords = spendRecords.filter((r) => r.id !== id);
    pruneSpendRecords();
    persistSpendRecords();
  }

  function reconcileSpend(id: string, actualMaxFeeStroops: bigint) {
    const rec = spendRecords.find((r) => r.id === id);
    if (rec) {
      rec.stroops = actualMaxFeeStroops.toString();
      rec.status = "reconciled";
    }
    pruneSpendRecords();
    persistSpendRecords();
  }

  function parseExitsFile(filePath: string): StoredExit[] {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(raw)) {
      throw new Error("State file root is not an array.");
    }
    for (const item of raw) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof (item as StoredExit).ticketHex !== "string" ||
        !/^[0-9a-fA-F]{64}$/u.test((item as StoredExit).ticketHex) ||
        typeof (item as StoredExit).bundle?.authEntryXdr !== "string" ||
        typeof (item as StoredExit).bundle?.signer !== "string" ||
        typeof (item as StoredExit).state !== "string"
      ) {
        throw new Error("State file contains malformed exit entry.");
      }
    }
    return raw as StoredExit[];
  }

  function hydrateExits(items: StoredExit[]) {
    exits.clear();
    for (const item of items) {
      const normalizedTicket = item.ticketHex.toLowerCase();
      const key = exitStoreKey(item.bundle.signer, normalizedTicket);
      exits.set(key, { ...item, ticketHex: normalizedTicket });
    }
  }

  function loadExits() {
    exits.clear();
    const errors: string[] = [];
    const spendErr = loadSpendRecords();
    if (spendErr) errors.push(spendErr);

    if (fs.existsSync(exitsFile)) {
      try {
        hydrateExits(parseExitsFile(exitsFile));
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Corrupt exits.json";
        try {
          const corruptCopy = `${exitsFile}.corrupt.${Date.now()}`;
          fs.copyFileSync(exitsFile, corruptCopy);
          fs.chmodSync(corruptCopy, 0o600);
        } catch {
          // Best-effort snapshot of corrupt state file.
        }
        // Attempt atomic recovery from last known good backup snapshot.
        // If backup is complete and valid, commit recovered snapshot and clear readiness error.
        let recovered = false;
        if (fs.existsSync(exitsBackupFile)) {
          try {
            const backupItems = parseExitsFile(exitsBackupFile);
            hydrateExits(backupItems);
            atomicWriteJson(exitsFile, backupItems);
            recovered = true;
          } catch {
            // Backup also unusable -> remain degraded.
          }
        }
        if (!recovered) {
          errors.push(`Failed to load persisted watch queue (${reason})`);
        }
      }
    }

    stateLoadError = errors.length > 0 ? errors.join("; ") : null;
  }

  /**
   * Persists EVERY active ("watching") exit without ever dropping or truncating them,
   * plus up to `maxCompletedHistory` of the newest terminal exits.
   * Writes a recoverable `.bak` snapshot and uses atomic temp-file rename.
   */
  function saveExits() {
    const watching: StoredExit[] = [];
    const terminal: StoredExit[] = [];

    for (const item of exits.values()) {
      if (item.state === "watching") {
        watching.push(item);
      } else {
        terminal.push(item);
      }
    }

    watching.sort((a, b) => a.addedAt - b.addedAt);
    terminal.sort((a, b) => b.updatedAt - a.updatedAt);

    // Prune ONLY oldest terminal records beyond maxCompletedHistory; NEVER drop active exits.
    const keptTerminal = terminal.slice(0, maxCompletedHistory);
    const prunedTerminal = terminal.slice(maxCompletedHistory);
    for (const old of prunedTerminal) {
      const oldKey = exitStoreKey(old.bundle.signer, old.ticketHex);
      exits.delete(oldKey);
      lastManualLandAt.delete(oldKey);
    }

    const toPersist = [...watching, ...keptTerminal];
    atomicWriteJson(exitsFile, toPersist, exitsBackupFile);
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
    };
  }

  function checkCapacityForNewExit(
    signer: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (stateLoadError) {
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

  async function validateBundlePolicy(
    bundle: SignedExitBundle,
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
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
    let currentLedger = latestObservedLedger;
    try {
      currentLedger = await options.getLatestLedger();
      if (currentLedger > latestObservedLedger) {
        latestObservedLedger = currentLedger;
      }
    } catch {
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

  async function attemptExit(
    item: StoredExit,
    persist = true,
  ): Promise<StoredExit> {
    if (item.state !== "watching") return item;
    const key = exitStoreKey(item.bundle.signer, item.ticketHex);
    if (inFlightKeys.has(key)) return item;
    inFlightKeys.add(key);

    try {
      return await runSerialized(async () => {
        if (item.state !== "watching") return item;

        // Enforce durable rolling aggregate sponsor budget via pre-send max-fee reservation
        const spent = pruneSpendRecords();
        if (spent + maxFeePerTxStroops > maxDailySpendStroops) {
          item.lastReason = `Relayer daily sponsorship budget reached (${spent}/${maxDailySpendStroops} stroops reserved/spent). Self-relay via npm run watch.`;
          item.updatedAt = Date.now();
          if (persist) saveExits();
          return item;
        }

        const reservationId = reserveSpend(maxFeePerTxStroops);
        item.attempts += 1;
        item.updatedAt = Date.now();
        try {
          const result = await options.executeLand(item.bundle);
          if (item.state !== "watching") {
            releaseSpend(reservationId);
            return item;
          }
          if (result.status === "landed") {
            const actualMaxFee = extractEnvelopeMaxFeeStroops(
              result.envelopeXdr,
              item.bundle.networkPassphrase,
              maxFeePerTxStroops,
            );
            reconcileSpend(reservationId, actualMaxFee);
            item.state = "landed";
            item.txHash = result.txHash;
            item.ledger = result.ledger;
            item.gain = result.gain.toString();
            item.lastReason = undefined;
          } else if (result.status === "cancelled" || result.status === "expired") {
            releaseSpend(reservationId);
            item.state = result.status;
            item.lastReason = result.reason;
          } else if (result.status === "already_used") {
            releaseSpend(reservationId);
            item.state = "used";
            item.lastReason = result.reason;
          } else if (result.status === "preflight_rejected") {
            releaseSpend(reservationId);
            item.lastReason = result.errorName
              ? `#${result.contractErrorCode} ${result.errorName}: ${result.reason}`
              : result.reason;
            if (!result.retryable) {
              item.state = "refused";
            }
          } else if (result.status === "failed_onchain") {
            const actualMaxFee = extractEnvelopeMaxFeeStroops(
              result.envelopeXdr,
              item.bundle.networkPassphrase,
              maxFeePerTxStroops,
            );
            reconcileSpend(reservationId, actualMaxFee);
            item.onChainFailures = (item.onChainFailures ?? 0) + 1;
            item.lastReason = result.error;
            if (item.onChainFailures >= maxOnChainFailures) {
              item.state = "refused";
              item.lastReason = `Refused after ${item.onChainFailures} on-chain failures: ${result.error}`;
            }
          }
        } catch (err) {
          // Retain reservation conservatively on uncertain RPC/network exception so spend is never undercounted
          item.lastReason =
            err instanceof Error ? err.message.split("\n")[0] : "Relayer RPC error";
        }
        if (persist) {
          saveExits();
        }
        return item;
      });
    } finally {
      inFlightKeys.delete(key);
    }
  }

  async function pollOnce(): Promise<void> {
    if (polling) return;
    const watchingItems = Array.from(exits.values()).filter(
      (e) => e.state === "watching",
    );
    if (watchingItems.length === 0) return;

    polling = true;
    try {
      const ledger = await options.getLatestLedger();
      if (ledger > latestObservedLedger) {
        latestObservedLedger = ledger;
      }
      // Strictly compare against lastProcessedLedger (NOT latestObservedLedger!)
      if (ledger <= lastProcessedLedger) return;
      lastProcessedLedger = ledger;

      await runDeduplicatedLedgerTick({
        ledger,
        items: watchingItems,
        readPoolCash: options.readPoolCash,
        onActionable: async (item) => {
          // Persist every transaction outcome immediately so interrupted ticks never lose state
          await attemptExit(item, true);
        },
      });
      saveExits();
    } catch {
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
          try {
            const seq = await options.getLatestLedger();
            if (seq > latestObservedLedger) {
              latestObservedLedger = seq;
            }
          } catch {
            // Use cached observed ledger.
          }
          const all = Array.from(exits.values());
          const dailySpent = pruneSpendRecords();
          const healthy = stateLoadError === null;
          sendJson(res, healthy ? 200 : 503, {
            ok: healthy,
            degraded: !healthy,
            stateLoadError,
            service: "postern-relayer",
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
          const body = (await readJsonBody(req, maxBodyBytes)) as {
            bundle?: SignedExitBundle;
          };
          const bundle = body?.bundle ?? (body as unknown as SignedExitBundle);
          if (
            !bundle ||
            typeof bundle !== "object" ||
            typeof bundle.authEntryXdr !== "string"
          ) {
            sendJson(res, 400, { ok: false, error: "Missing SignedExitBundle payload." });
            return;
          }
          if (bundle.network !== "testnet") {
            sendJson(res, 400, { ok: false, error: "Testnet bundles only." });
            return;
          }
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
            const cap = checkCapacityForNewExit(bundle.signer);
            if (!cap.ok) {
              sendJson(res, cap.status, { ok: false, error: cap.error });
              return;
            }
            item = {
              ticketHex,
              bundle,
              state: "watching",
              addedAt: Date.now(),
              updatedAt: Date.now(),
              attempts: 0,
            };
            exits.set(key, item);
            lastManualLandAt.set(key, Date.now());
            saveExits();
          }

          await attemptExit(item, true);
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
          const urlTicketHex = landMatch[1].toLowerCase();
          const body = (await readJsonBody(req, maxBodyBytes)) as {
            bundle?: SignedExitBundle;
            signer?: string;
          };

          let item: StoredExit | undefined;

          if (body?.bundle !== undefined) {
            const bundle = body.bundle;
            if (!bundle || typeof bundle !== "object" || typeof bundle.authEntryXdr !== "string") {
              sendJson(res, 400, { ok: false, error: "Invalid SignedExitBundle payload." });
              return;
            }
            if (bundle.network !== "testnet") {
              sendJson(res, 400, { ok: false, error: "Testnet bundles only." });
              return;
            }
            // Enforce exact match between URL ticket and bundle ticket BEFORE inspecting or registering
            if (
              typeof bundle.terms?.ticketHex !== "string" ||
              bundle.terms.ticketHex.toLowerCase() !== urlTicketHex
            ) {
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
              const cap = checkCapacityForNewExit(bundle.signer);
              if (!cap.ok) {
                sendJson(res, cap.status, { ok: false, error: cap.error });
                return;
              }
              item = {
                ticketHex: urlTicketHex,
                bundle,
                state: "watching",
                addedAt: Date.now(),
                updatedAt: Date.now(),
                attempts: 0,
              };
              exits.set(key, item);
              lastManualLandAt.set(key, Date.now());
              saveExits();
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

          await attemptExit(item!, true);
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
        sendJson(res, statusCode, { ok: false, error: msg });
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
    getStateLoadError: () => stateLoadError,
    getDailySpentStroops: () => pruneSpendRecords(),
  };
}
