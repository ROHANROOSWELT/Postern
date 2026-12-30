import { Address, Keypair, rpc } from "@stellar/stellar-sdk";
import {
  isTicketCancelled,
  isTicketUsed,
  readContract,
  sleep,
  tryLand,
} from "../sdk/index.js";
import type { SignedExitBundle, TryLandResult } from "../sdk/types.js";
import type { PoolDangerMonitor } from "./triggers.js";

export type WatchStatus =
  | "armed"
  | "landed"
  | "expired"
  | "cancelled"
  | "already_used"
  | "terminal_error"
  | "halted_onchain_failures";

export interface WatchedExitState {
  id: string;
  bundle: SignedExitBundle;
  status: WatchStatus;
  attempts: number;
  onChainFailures: number;
  lastLedgerChecked: number | null;
  lastMessage: string;
  lastResult?: TryLandResult;
  /** Set once the pool-danger trigger fires; the exit then stays released. */
  dangerReason?: string;
}

export interface LedgerWatcherOptions {
  server: rpc.Server;
  feePayer: Keypair;
  pollIntervalMs?: number;
  maxBackoffMs?: number;
  /** Safety cap on included on-chain failures per bundle to prevent draining fee payer XLM. */
  maxOnChainFailures?: number;
  /** Safety ceiling on simulated Soroban resource fee per transaction (default 2,000,000 stroops = 0.2 XLM). */
  maxResourceFeeStroops?: bigint;
  /** Required to watch exits with `holdUntil: "pool-danger"`. */
  dangerMonitor?: Pick<PoolDangerMonitor, "check">;
  onEvent?: (event: {
    ledger: number;
    exitId: string;
    status: WatchStatus;
    message: string;
    result?: TryLandResult;
  }) => void;
}

/**
 * Ledger-close watcher for Postern signed exits.
 *
 * Polls `getLatestLedger()` and runs safe, idempotent checks once per newly closed ledger:
 * - Stops immediately on terminal states (expired, cancelled, already_used, code mismatch, landed).
 * - In Early mode (`cashBelow !== null`), checks target token cash cheaply before simulating.
 * - Retries safely on transient liquidity shortfalls (`GainBelowFloor`, `CashNotBelowThreshold`,
 *   or pool `InsufficientLiquidity`) and backs off on RPC errors without crashing.
 */
export class PosternLedgerWatcher {
  private readonly server: rpc.Server;
  private readonly feePayer: Keypair;
  private readonly pollIntervalMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxOnChainFailures: number;
  private readonly maxResourceFeeStroops: bigint;
  private readonly onEvent?: LedgerWatcherOptions["onEvent"];
  private readonly dangerMonitor?: LedgerWatcherOptions["dangerMonitor"];

  private readonly items = new Map<string, WatchedExitState>();
  private lastLedger = 0;
  private consecutiveRpcErrors = 0;
  private running = false;

  constructor(options: LedgerWatcherOptions) {
    this.server = options.server;
    this.feePayer = options.feePayer;
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.maxBackoffMs = options.maxBackoffMs ?? 15000;
    this.maxOnChainFailures = options.maxOnChainFailures ?? 3;
    this.maxResourceFeeStroops = options.maxResourceFeeStroops ?? 2_000_000n;
    this.onEvent = options.onEvent;
    this.dangerMonitor = options.dangerMonitor;
  }

  addBundle(bundle: SignedExitBundle, id?: string): string {
    if (bundle.holdUntil && !this.dangerMonitor) {
      throw new Error('This exit has holdUntil "pool-danger" but the watcher has no dangerMonitor.');
    }
    const compositeKey = `${bundle.signer}:${bundle.terms.ticketHex.toLowerCase()}`;
    const existing = this.items.get(compositeKey);
    if (existing) {
      if (existing.bundle.authEntryXdr !== bundle.authEntryXdr) {
        throw new Error(
          `Conflicting bundle already registered for (${bundle.signer}, ${bundle.terms.ticketHex}).`,
        );
      }
      return existing.id;
    }
    const exitId = id ? `${id} (${compositeKey})` : compositeKey;
    this.items.set(compositeKey, {
      id: exitId,
      bundle,
      status: "armed",
      attempts: 0,
      onChainFailures: 0,
      lastLedgerChecked: null,
      lastMessage: "Armed and waiting for next ledger close",
    });
    return exitId;
  }

  getStates(): WatchedExitState[] {
    return Array.from(this.items.values());
  }

  hasArmedExits(): boolean {
    for (const item of this.items.values()) {
      if (item.status === "armed") return true;
    }
    return false;
  }

  stop(): void {
    this.running = false;
  }

  /**
   * Executes one ledger-close check cycle. Only processes armed bundles when a new
   * ledger sequence is observed (or when `force = true`).
   */
  async tickOnce(force = false): Promise<{ ledger: number; processed: boolean }> {
    const latest = await this.server.getLatestLedger();
    this.consecutiveRpcErrors = 0;

    if (!force && latest.sequence <= this.lastLedger) {
      return { ledger: latest.sequence, processed: false };
    }
    this.lastLedger = latest.sequence;

    for (const item of this.items.values()) {
      if (item.status !== "armed") continue;
      await this.processItem(item, latest.sequence);
    }
    return { ledger: latest.sequence, processed: true };
  }

  private emit(item: WatchedExitState, ledger: number, message: string, result?: TryLandResult) {
    item.lastLedgerChecked = ledger;
    item.lastMessage = message;
    if (result) item.lastResult = result;
    this.onEvent?.({
      ledger,
      exitId: item.id,
      status: item.status,
      message,
      result,
    });
  }

  private async processItem(item: WatchedExitState, ledger: number): Promise<void> {
    const { bundle } = item;

    if (ledger > bundle.terms.validUntil) {
      item.status = "expired";
      this.emit(item, ledger, `Expired at ledger ${ledger} (> ${bundle.terms.validUntil})`);
      return;
    }

    const [cancelled, used] = await Promise.all([
      isTicketCancelled(
        this.server,
        bundle.posternId,
        bundle.signer,
        bundle.terms.ticketHex,
        this.feePayer.publicKey(),
        bundle.networkPassphrase,
      ),
      isTicketUsed(
        this.server,
        bundle.posternId,
        bundle.signer,
        bundle.terms.ticketHex,
        this.feePayer.publicKey(),
        bundle.networkPassphrase,
      ),
    ]);

    if (cancelled) {
      item.status = "cancelled";
      this.emit(item, ledger, "Ticket cancelled on-chain; halting retries");
      return;
    }
    if (used) {
      item.status = "already_used";
      this.emit(item, ledger, "Ticket already consumed on-chain; halting retries");
      return;
    }

    if (bundle.holdUntil && item.dangerReason === undefined) {
      const report = await this.dangerMonitor!.check(bundle.target).catch(() => null);
      if (!report?.fired) {
        this.emit(
          item,
          ledger,
          report?.reason ?? "Pool or oracle unreadable; trigger cannot fire until it recovers",
        );
        return;
      }
      item.dangerReason = report.reason;
      this.emit(item, ledger, `Trigger fired: ${report.reason}`);
    }

    // Fast cheap cash-threshold precheck for Early mode before full simulation
    if (bundle.terms.cashBelow !== null) {
      const cashBelow = BigInt(bundle.terms.cashBelow);
      const targetCash = BigInt(
        await readContract<bigint>(
          this.server,
          bundle.terms.token,
          "balance",
          [Address.fromString(bundle.target).toScVal()],
          this.feePayer.publicKey(),
          bundle.networkPassphrase,
        ),
      );
      if (targetCash >= cashBelow) {
        this.emit(
          item,
          ledger,
          `Early mode waiting: target cash ${targetCash} >= threshold ${cashBelow}`,
        );
        return;
      }
    }

    item.attempts += 1;
    const result = await tryLand(this.server, this.feePayer, bundle, {
      skipStatusPrecheck: true,
      maxResourceFeeStroops: this.maxResourceFeeStroops,
    });

    switch (result.status) {
      case "landed":
        item.status = "landed";
        this.emit(
          item,
          result.ledger,
          `Landed! tx=${result.txHash} gain=${result.gain.toString()}`,
          result,
        );
        return;

      case "preflight_rejected":
        if (!result.retryable) {
          item.status = "terminal_error";
          this.emit(
            item,
            ledger,
            `Terminal preflight failure (${result.errorName ?? "non-retryable"}): ${result.reason}`,
            result,
          );
        } else {
          this.emit(
            item,
            ledger,
            `Retryable preflight rejection (${result.errorName ?? "liquidity/trigger"}): will retry on next ledger`,
            result,
          );
        }
        return;

      case "failed_onchain":
        item.onChainFailures += 1;
        if (item.onChainFailures >= this.maxOnChainFailures) {
          item.status = "halted_onchain_failures";
          this.emit(
            item,
            result.ledger,
            `Included on-chain failure #${item.onChainFailures} (tx=${result.txHash}); halted to protect relayer fees`,
            result,
          );
        } else {
          this.emit(
            item,
            result.ledger,
            `Included on-chain failure #${item.onChainFailures} (tx=${result.txHash}); auth still valid, will retry on next ledger`,
            result,
          );
        }
        return;

      case "expired":
      case "cancelled":
      case "already_used":
        item.status = result.status;
        this.emit(item, ledger, result.reason, result);
        return;
    }
  }

  /**
   * Starts polling on ledger close until `stop()` is called or all exits reach terminal states
   * (when `stopWhenAllDone` is true).
   */
  async start(options: { stopWhenAllDone?: boolean; maxLedgers?: number } = {}): Promise<void> {
    const stopWhenAllDone = options.stopWhenAllDone ?? true;
    const maxLedgers = options.maxLedgers ?? Infinity;
    let ledgersProcessed = 0;
    this.running = true;

    while (this.running) {
      if (stopWhenAllDone && !this.hasArmedExits()) {
        this.running = false;
        break;
      }
      if (ledgersProcessed >= maxLedgers) {
        this.running = false;
        break;
      }

      try {
        const { processed } = await this.tickOnce(false);
        if (processed) {
          ledgersProcessed += 1;
        }
        if (stopWhenAllDone && !this.hasArmedExits()) {
          this.running = false;
          break;
        }
        await sleep(this.pollIntervalMs);
      } catch (err) {
        this.consecutiveRpcErrors += 1;
        const backoff = Math.min(
          this.pollIntervalMs * 2 ** Math.min(this.consecutiveRpcErrors, 5),
          this.maxBackoffMs,
        );
        this.onEvent?.({
          ledger: this.lastLedger,
          exitId: "watcher",
          status: "armed",
          message: `Transient RPC error (${err instanceof Error ? err.message : String(err)}); backing off ${backoff}ms`,
        });
        await sleep(backoff);
      }
    }
  }
}
