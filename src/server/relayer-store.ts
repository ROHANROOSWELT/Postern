import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inspectBundleOffline } from "../sdk/index.js";
import type { TrackedExitItem as StoredExit } from "./relayer-engine.js";

export const STORE_SCHEMA_VERSION = 1;

export const VALID_EXIT_STATES = new Set<StoredExit["state"]>([
  "watching",
  "landed",
  "cancelled",
  "expired",
  "used",
  "refused",
]);

export interface SpendRecord {
  id: string;
  ts: number;
  stroops: string;
  status: "reserved" | "reconciled";
}

interface SpendWalEvent {
  op: "reserve" | "reconcile" | "release";
  id: string;
  ts: number;
  stroops?: string;
}

interface ExitsWalEvent {
  op: "snapshot";
  ts: number;
  exits: StoredExit[];
}

interface VersionedExitsFile {
  schemaVersion: 1;
  exits: StoredExit[];
}

interface VersionedSpendFile {
  schemaVersion: 1;
  records: SpendRecord[];
}

export interface RelayerStoreOptions {
  dataDir: string;
  maxCompletedHistory?: number;
  spendWindowMs?: number;
}

export function exitStoreKey(signer: string, ticketHex: string): string {
  return `${signer}:${ticketHex.toLowerCase()}`;
}

const IGNORABLE_DIR_FSYNC_CODES = new Set([
  "EINVAL",
  "EPERM",
  "EISDIR",
  "EBADF",
  "ENOTSUP",
  "EOPNOTSUPP",
]);

export function fsyncDirectorySync(dirPath: string) {
  let dirFd: number;
  try {
    dirFd = fs.openSync(dirPath, "r");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && IGNORABLE_DIR_FSYNC_CODES.has(code)) return;
    throw err;
  }
  try {
    fs.fsyncSync(dirFd);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && IGNORABLE_DIR_FSYNC_CODES.has(code)) return;
    throw err;
  } finally {
    fs.closeSync(dirFd);
  }
}

function fsyncAndRenameSync(tmpFile: string, targetPath: string) {
  const fd = fs.openSync(tmpFile, "r+");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpFile, targetPath);
  fsyncDirectorySync(path.dirname(targetPath));
}

function atomicWriteJsonSync(
  dataDir: string,
  targetPath: string,
  data: unknown,
  backupPath?: string,
) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (backupPath && fs.existsSync(targetPath)) {
    try {
      const bakTmp = `${backupPath}.${process.pid}.${Date.now()}.tmp`;
      fs.copyFileSync(targetPath, bakTmp);
      fs.chmodSync(bakTmp, 0o600);
      fsyncAndRenameSync(bakTmp, backupPath);
    } catch {
      // Best-effort backup snapshot.
    }
  }
  const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const fd = fs.openSync(tmpFile, "w", 0o600);
  try {
    fs.writeSync(fd, payload, undefined, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpFile, targetPath);
  fsyncDirectorySync(dataDir);
}

function appendWalLineSync(dataDir: string, walPath: string, event: SpendWalEvent) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const existed = fs.existsSync(walPath);
  const fd = fs.openSync(walPath, "a", 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify(event)}\n`, undefined, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (!existed) {
    fsyncDirectorySync(dataDir);
  }
}

function truncateWalSync(walPath: string) {
  const fd = fs.openSync(walPath, "w", 0o600);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function appendExitsWalSync(dataDir: string, walPath: string, event: ExitsWalEvent) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const existed = fs.existsSync(walPath);
  const fd = fs.openSync(walPath, "a", 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify(event)}\n`, undefined, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (!existed) {
    fsyncDirectorySync(dataDir);
  }
}

function replayExitsWal(baseExits: StoredExit[], walPath: string): StoredExit[] {
  if (!fs.existsSync(walPath)) return baseExits;
  const lines = fs
    .readFileSync(walPath, "utf8")
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);
  let latest = baseExits;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!;
    let ev: ExitsWalEvent;
    try {
      ev = JSON.parse(line) as ExitsWalEvent;
    } catch {
      throw new Error(`Corrupt exits WAL entry at line ${idx + 1}.`);
    }
    if (
      !ev ||
      typeof ev !== "object" ||
      ev.op !== "snapshot" ||
      typeof ev.ts !== "number" ||
      !Number.isFinite(ev.ts) ||
      !Array.isArray(ev.exits)
    ) {
      throw new Error(`Malformed exits WAL entry at line ${idx + 1}.`);
    }
    latest = ev.exits.map(validateStoredExitEntry);
  }
  return latest;
}

function isContractId(value: unknown): value is string {
  return typeof value === "string" && /^C[A-Z2-7]{55}$/u.test(value);
}

function isAccountId(value: unknown): value is string {
  return typeof value === "string" && /^G[A-Z2-7]{55}$/u.test(value);
}

function isHex64(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-fA-F]{64}$/u.test(value);
}

function isStrictIntegerString(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/u.test(value);
}

export function validateStoredExitEntry(raw: unknown): StoredExit {
  if (!raw || typeof raw !== "object") {
    throw new Error("State file contains non-object exit entry.");
  }
  const item = raw as StoredExit;
  if (!isHex64(item.ticketHex)) {
    throw new Error("State file contains malformed exit entry (invalid ticketHex).");
  }
  if (typeof item.state !== "string" || !VALID_EXIT_STATES.has(item.state)) {
    throw new Error(`State file contains malformed exit entry (invalid state: ${String(item.state)}).`);
  }
  if (
    typeof item.attempts !== "number" ||
    !Number.isInteger(item.attempts) ||
    item.attempts < 0
  ) {
    throw new Error("State file contains malformed exit entry (invalid attempts).");
  }
  if (
    typeof item.addedAt !== "number" ||
    !Number.isFinite(item.addedAt) ||
    typeof item.updatedAt !== "number" ||
    !Number.isFinite(item.updatedAt)
  ) {
    throw new Error("State file contains malformed exit entry (invalid timestamps).");
  }

  const bundle = item.bundle;
  if (!bundle || typeof bundle !== "object") {
    throw new Error("State file contains malformed exit entry (missing bundle).");
  }
  if (bundle.version !== 1 || bundle.network !== "testnet") {
    throw new Error("State file contains malformed exit entry (unsupported bundle version/network).");
  }
  if (
    !isContractId(bundle.posternId) ||
    !isContractId(bundle.target) ||
    !isAccountId(bundle.signer) ||
    typeof bundle.authEntryXdr !== "string" ||
    bundle.authEntryXdr.trim().length === 0 ||
    typeof bundle.func !== "string" ||
    bundle.func.length === 0 ||
    !Array.isArray(bundle.targetArgsXdr)
  ) {
    throw new Error("State file contains malformed exit entry (invalid bundle fields).");
  }

  const terms = bundle.terms;
  if (
    !terms ||
    typeof terms !== "object" ||
    !isContractId(terms.token) ||
    !isStrictIntegerString(terms.minGain) ||
    (terms.cashBelow !== null && !isStrictIntegerString(terms.cashBelow)) ||
    !isHex64(terms.codeHex) ||
    !isHex64(terms.ticketHex) ||
    terms.ticketHex.toLowerCase() !== item.ticketHex.toLowerCase() ||
    typeof terms.validUntil !== "number" ||
    !Number.isInteger(terms.validUntil) ||
    terms.validUntil <= 0
  ) {
    throw new Error("State file contains malformed exit entry (invalid bundle terms).");
  }

  // Cryptographic verification: confirm Ed25519 SorobanAuthorizationEntry matches stored bundle & terms
  const inspection = inspectBundleOffline(bundle);
  if (!inspection.valid || !inspection.signatureVerified) {
    throw new Error(
      `State file contains invalid or tampered authorization entry (${inspection.errors[0] ?? "signature verification failed"}).`,
    );
  }

  return {
    ...item,
    ticketHex: item.ticketHex.toLowerCase(),
  };
}

export function parseExitsFile(filePath: string): StoredExit[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  let list: unknown;
  if (Array.isArray(raw)) {
    // Backwards-compatible v0 array format
    list = raw;
  } else if (
    raw &&
    typeof raw === "object" &&
    (raw as VersionedExitsFile).schemaVersion === STORE_SCHEMA_VERSION &&
    Array.isArray((raw as VersionedExitsFile).exits)
  ) {
    list = (raw as VersionedExitsFile).exits;
  } else {
    throw new Error("State file root is not a valid versioned exits payload.");
  }

  return (list as unknown[]).map(validateStoredExitEntry);
}

export function parseSpendFile(filePath: string): SpendRecord[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  let list: unknown;
  if (Array.isArray(raw)) {
    // Backwards-compatible v0 array format
    list = raw;
  } else if (
    raw &&
    typeof raw === "object" &&
    (raw as VersionedSpendFile).schemaVersion === STORE_SCHEMA_VERSION &&
    Array.isArray((raw as VersionedSpendFile).records)
  ) {
    list = (raw as VersionedSpendFile).records;
  } else {
    throw new Error("Spend file root is not a valid versioned spend payload.");
  }

  const out: SpendRecord[] = [];
  for (const entry of list as unknown[]) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as SpendRecord).ts !== "number" ||
      !Number.isFinite((entry as SpendRecord).ts) ||
      !isStrictIntegerString((entry as SpendRecord).stroops)
    ) {
      throw new Error("Spend file contains invalid entry.");
    }
    const statusRaw = (entry as SpendRecord).status;
    if (
      statusRaw !== undefined &&
      statusRaw !== "reserved" &&
      statusRaw !== "reconciled"
    ) {
      throw new Error("Spend file contains invalid entry status.");
    }
    out.push({
      id:
        typeof (entry as SpendRecord).id === "string" &&
        (entry as SpendRecord).id.length > 0
          ? (entry as SpendRecord).id
          : `legacy-${(entry as SpendRecord).ts}`,
      ts: (entry as SpendRecord).ts,
      stroops: (entry as SpendRecord).stroops,
      status: statusRaw === "reserved" ? "reserved" : "reconciled",
    });
  }
  return out;
}

function replaySpendWal(baseRecords: SpendRecord[], walPath: string): SpendRecord[] {
  if (!fs.existsSync(walPath)) return baseRecords;
  const byId = new Map<string, SpendRecord>();
  for (const r of baseRecords) {
    byId.set(r.id, { ...r });
  }
  const lines = fs
    .readFileSync(walPath, "utf8")
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!;
    let ev: SpendWalEvent;
    try {
      ev = JSON.parse(line) as SpendWalEvent;
    } catch {
      throw new Error(`Corrupt spend WAL entry at line ${idx + 1}.`);
    }
    if (
      !ev ||
      typeof ev !== "object" ||
      typeof ev.id !== "string" ||
      ev.id.length === 0 ||
      typeof ev.ts !== "number" ||
      !Number.isFinite(ev.ts)
    ) {
      throw new Error(`Malformed spend WAL metadata at line ${idx + 1}.`);
    }
    if (ev.op === "reserve") {
      if (!isStrictIntegerString(ev.stroops)) {
        throw new Error(`Invalid reserve stroops in spend WAL at line ${idx + 1}.`);
      }
      byId.set(ev.id, {
        id: ev.id,
        ts: ev.ts,
        stroops: ev.stroops,
        status: "reserved",
      });
    } else if (ev.op === "reconcile") {
      if (!isStrictIntegerString(ev.stroops)) {
        throw new Error(`Invalid reconcile stroops in spend WAL at line ${idx + 1}.`);
      }
      const prev = byId.get(ev.id);
      byId.set(ev.id, {
        id: ev.id,
        ts: prev?.ts ?? ev.ts,
        stroops: ev.stroops,
        status: "reconciled",
      });
    } else if (ev.op === "release") {
      byId.delete(ev.id);
    } else {
      throw new Error(`Unknown spend WAL op at line ${idx + 1}.`);
    }
  }
  return Array.from(byId.values());
}

/**
 * Isolated persistence and durable spend-accounting boundary for Postern's relayer.
 *
 * Guarantees:
 * - Versioned schemas (`schemaVersion: 1`) with strict structural validation.
 * - `fsync` + atomic rename for primary state and `.bak` snapshots.
 * - Append-only fsynced spend WAL (`spend-budget.wal.jsonl`) so recovering from a corrupt
 *   `spend-budget.json` using `.bak` replays and preserves the newest pending reservations.
 * - Fail-closed `stateLoadError` whenever persisted queue or spend accounting is unreadable
 *   without a valid backup.
 */
export class RelayerStore {
  readonly exits = new Map<string, StoredExit>();
  private spendRecords: SpendRecord[] = [];
  private stateLoadError: string | null = null;

  private readonly dataDir: string;
  private readonly exitsFile: string;
  private readonly exitsBackupFile: string;
  private readonly exitsWalFile: string;
  private readonly spendFile: string;
  private readonly spendBackupFile: string;
  private readonly spendWalFile: string;
  private readonly maxCompletedHistory: number;
  private readonly spendWindowMs: number;

  constructor(options: RelayerStoreOptions) {
    this.dataDir = options.dataDir;
    this.exitsFile = path.join(options.dataDir, "exits.json");
    this.exitsBackupFile = path.join(options.dataDir, "exits.json.bak");
    this.exitsWalFile = path.join(options.dataDir, "exits.wal.jsonl");
    this.spendFile = path.join(options.dataDir, "spend-budget.json");
    this.spendBackupFile = path.join(options.dataDir, "spend-budget.json.bak");
    this.spendWalFile = path.join(options.dataDir, "spend-budget.wal.jsonl");
    this.maxCompletedHistory = Math.max(1, options.maxCompletedHistory ?? 250);
    this.spendWindowMs = Math.max(1000, options.spendWindowMs ?? 24 * 60 * 60 * 1000);
  }

  getStateLoadError(): string | null {
    return this.stateLoadError;
  }

  private snapshotCorrupt(filePath: string) {
    try {
      const corruptCopy = `${filePath}.corrupt.${Date.now()}`;
      fs.copyFileSync(filePath, corruptCopy);
      fs.chmodSync(corruptCopy, 0o600);
    } catch {
      // Best-effort snapshot.
    }
  }

  private hydrateExits(items: StoredExit[]) {
    this.exits.clear();
    for (const item of items) {
      const normalizedTicket = item.ticketHex.toLowerCase();
      const key = exitStoreKey(item.bundle.signer, normalizedTicket);
      this.exits.set(key, { ...item, ticketHex: normalizedTicket });
    }
  }

  private persistSpendSnapshot() {
    const payload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      records: this.spendRecords,
    };
    atomicWriteJsonSync(this.dataDir, this.spendFile, payload, this.spendBackupFile);
  }

  private loadSpendRecords(): string | null {
    this.spendRecords = [];
    const hasPrimary = fs.existsSync(this.spendFile);
    const hasBackup = fs.existsSync(this.spendBackupFile);
    const hasWal = fs.existsSync(this.spendWalFile);

    if (!hasPrimary) {
      // Clean fresh start: no spend files exist yet.
      if (!hasBackup && !hasWal) return null;
      // Missing primary requires BOTH backup AND WAL to prove no recent reservation was omitted!
      if (!hasBackup || !hasWal) {
        return "Failed to recover missing spend budget (incomplete backup/WAL pair; cannot prove complete spend history)";
      }
      try {
        const base = parseSpendFile(this.spendBackupFile);
        this.spendRecords = replaySpendWal(base, this.spendWalFile);
        this.pruneSpendRecords();
        const payload: VersionedSpendFile = {
          schemaVersion: STORE_SCHEMA_VERSION,
          records: this.spendRecords,
        };
        atomicWriteJsonSync(this.dataDir, this.spendFile, payload);
        return null;
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Corrupt spend backup/WAL";
        return `Failed to recover missing spend budget (${reason})`;
      }
    }

    try {
      const primary = parseSpendFile(this.spendFile);
      this.spendRecords = replaySpendWal(primary, this.spendWalFile);
      this.pruneSpendRecords();
      return null;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Corrupt spend-budget.json";
      this.snapshotCorrupt(this.spendFile);
      // Fail closed unless BOTH backup AND intact WAL exist to establish a conservative total
      if (hasBackup && hasWal) {
        try {
          const backup = parseSpendFile(this.spendBackupFile);
          this.spendRecords = replaySpendWal(backup, this.spendWalFile);
          this.pruneSpendRecords();
          const payload: VersionedSpendFile = {
            schemaVersion: STORE_SCHEMA_VERSION,
            records: this.spendRecords,
          };
          atomicWriteJsonSync(this.dataDir, this.spendFile, payload);
          return null;
        } catch (recErr) {
          const recReason =
            recErr instanceof Error ? recErr.message : "Corrupt spend backup or WAL";
          return `Failed to load persisted spend budget (${reason}; recovery failed: ${recReason})`;
        }
      }
      return `Failed to load persisted spend budget (${reason})`;
    }
  }

  load(): void {
    this.exits.clear();
    const errors: string[] = [];

    const spendErr = this.loadSpendRecords();
    if (spendErr) errors.push(spendErr);

    const hasPrimary = fs.existsSync(this.exitsFile);
    const hasBackup = fs.existsSync(this.exitsBackupFile);
    const hasWal = fs.existsSync(this.exitsWalFile);

    if (hasPrimary) {
      try {
        const primaryItems = parseExitsFile(this.exitsFile);
        const currentItems = replayExitsWal(primaryItems, this.exitsWalFile);
        this.hydrateExits(currentItems);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Corrupt exits.json";
        this.snapshotCorrupt(this.exitsFile);
        let recovered = false;
        // Require BOTH backup AND intact WAL to prove no acknowledged tickets were lost
        if (hasBackup && hasWal) {
          try {
            const backupItems = parseExitsFile(this.exitsBackupFile);
            const currentItems = replayExitsWal(backupItems, this.exitsWalFile);
            this.hydrateExits(currentItems);
            const payload: VersionedExitsFile = {
              schemaVersion: STORE_SCHEMA_VERSION,
              exits: currentItems,
            };
            atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
            recovered = true;
          } catch {
            // Backup or WAL unusable -> remain degraded.
          }
        }
        if (!recovered) {
          errors.push(`Failed to load persisted watch queue (${reason})`);
        }
      }
    } else if (hasBackup || hasWal) {
      // Missing exits.json: require BOTH backup AND intact WAL to prove current state
      if (!hasBackup || !hasWal) {
        errors.push(
          "Failed to recover missing watch queue (incomplete backup/WAL pair; cannot prove current exit state)",
        );
      } else {
        try {
          const backupItems = parseExitsFile(this.exitsBackupFile);
          const currentItems = replayExitsWal(backupItems, this.exitsWalFile);
          this.hydrateExits(currentItems);
          const payload: VersionedExitsFile = {
            schemaVersion: STORE_SCHEMA_VERSION,
            exits: currentItems,
          };
          atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
        } catch (err) {
          const reason = err instanceof Error ? err.message : "Corrupt exits backup/WAL";
          errors.push(`Failed to recover missing watch queue (${reason})`);
        }
      }
    }

    this.stateLoadError = errors.length > 0 ? errors.join("; ") : null;
  }

  /**
   * Persists EVERY active ("watching") exit without ever dropping or truncating them,
   * plus up to `maxCompletedHistory` of the newest terminal exits.
   * Writes an fsynced WAL snapshot first, then syncs both primary and `.bak` to the
   * latest state before truncating the WAL, guaranteeing complete recovery or fail-closed.
   */
  saveExits(): string[] {
    const watching: StoredExit[] = [];
    const terminal: StoredExit[] = [];

    for (const item of this.exits.values()) {
      if (item.state === "watching") {
        watching.push(item);
      } else {
        terminal.push(item);
      }
    }

    watching.sort((a, b) => a.addedAt - b.addedAt);
    terminal.sort((a, b) => b.updatedAt - a.updatedAt);

    const keptTerminal = terminal.slice(0, this.maxCompletedHistory);
    const prunedTerminal = terminal.slice(this.maxCompletedHistory);
    const prunedKeys: string[] = [];
    for (const old of prunedTerminal) {
      const oldKey = exitStoreKey(old.bundle.signer, old.ticketHex);
      this.exits.delete(oldKey);
      prunedKeys.push(oldKey);
    }

    const toPersist = [...watching, ...keptTerminal];
    const payload: VersionedExitsFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      exits: toPersist,
    };

    // 1. Journal latest exits state with fsync BEFORE replacing primary
    appendExitsWalSync(this.dataDir, this.exitsWalFile, {
      op: "snapshot",
      ts: Date.now(),
      exits: toPersist,
    });
    // 2. Sync primary and backup to the identical latest snapshot
    atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
    atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, payload);
    // 3. Truncate WAL only after both primary and backup hold the exact latest state
    truncateWalSync(this.exitsWalFile);
    return prunedKeys;
  }

  pruneSpendRecords(now = Date.now()): bigint {
    const cutoff = now - this.spendWindowMs;
    this.spendRecords = this.spendRecords.filter((r) => r.ts > cutoff);
    let total = 0n;
    for (const r of this.spendRecords) {
      total += BigInt(r.stroops);
    }
    return total;
  }

  reserveSpend(stroops: bigint, now = Date.now()): string {
    this.pruneSpendRecords(now);
    const id = `${now}-${crypto.randomBytes(6).toString("hex")}`;
    // 1. Append fsynced WAL entry first so a crash or primary corruption never loses the reservation
    appendWalLineSync(this.dataDir, this.spendWalFile, {
      op: "reserve",
      id,
      ts: now,
      stroops: stroops.toString(),
    });
    // 2. Update in-memory list and atomically snapshot primary + backup
    this.spendRecords.push({
      id,
      ts: now,
      stroops: stroops.toString(),
      status: "reserved",
    });
    this.persistSpendSnapshot();
    return id;
  }

  releaseSpend(id: string, now = Date.now()): void {
    appendWalLineSync(this.dataDir, this.spendWalFile, {
      op: "release",
      id,
      ts: now,
    });
    this.spendRecords = this.spendRecords.filter((r) => r.id !== id);
    this.pruneSpendRecords(now);
    this.persistSpendSnapshot();
    this.compactWalIfQuiet();
  }

  reconcileSpend(id: string, actualMaxFeeStroops: bigint, now = Date.now()): void {
    appendWalLineSync(this.dataDir, this.spendWalFile, {
      op: "reconcile",
      id,
      ts: now,
      stroops: actualMaxFeeStroops.toString(),
    });
    const rec = this.spendRecords.find((r) => r.id === id);
    if (rec) {
      rec.stroops = actualMaxFeeStroops.toString();
      rec.status = "reconciled";
    }
    this.pruneSpendRecords(now);
    this.persistSpendSnapshot();
    this.compactWalIfQuiet();
  }

  /**
   * Compact the WAL once no reservations are pending AND backup matches current snapshot,
   * keeping disk usage bounded while preserving durability for in-flight reservations.
   */
  private compactWalIfQuiet() {
    const hasPending = this.spendRecords.some((r) => r.status === "reserved");
    if (hasPending) return;
    try {
      // Ensure backup also reflects the latest settled records before clearing WAL
      const payload: VersionedSpendFile = {
        schemaVersion: STORE_SCHEMA_VERSION,
        records: this.spendRecords,
      };
      atomicWriteJsonSync(this.dataDir, this.spendBackupFile, payload);
      if (fs.existsSync(this.spendWalFile)) {
        truncateWalSync(this.spendWalFile);
      }
    } catch {
      // Non-fatal; WAL replay is idempotent.
    }
  }
}
