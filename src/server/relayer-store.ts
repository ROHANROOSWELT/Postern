import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inspectBundleOffline, type SignedExitBundle } from "../sdk/index.js";
import type { TrackedExitItem as StoredExit } from "./relayer-engine.js";

export const STORE_SCHEMA_VERSION = 1;
export const GENESIS_PRE_WAL_MARKER = "pre-wal-v2" as const;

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
  signer?: string;
}

interface WalCheckpointHeader {
  op: "checkpoint";
  checkpointId: string;
  sha256: string;
  ts: number;
}

type SpendWalLine =
  | WalCheckpointHeader
  | {
      op: "reserve" | "reconcile" | "release";
      id: string;
      ts: number;
      stroops?: string;
      signer?: string;
    };

type ExitsWalLine =
  | WalCheckpointHeader
  | {
      op: "snapshot";
      ts: number;
      exits: StoredExit[];
    };

interface VersionedExitsFile {
  schemaVersion: 1;
  checkpointId?: string;
  sha256?: string;
  /** Present ONLY on an empty initial bootstrap backup written before any WAL or record existed. */
  genesis?: typeof GENESIS_PRE_WAL_MARKER;
  exits: StoredExit[];
}

interface VersionedSpendFile {
  schemaVersion: 1;
  checkpointId?: string;
  sha256?: string;
  /** Number of WAL lines (including checkpoint header) already reflected in this primary snapshot. */
  walLineCount?: number;
  /** Exact pruning cutoff (ms epoch) applied by pruneSpendRecords() when writing this snapshot. */
  prunedCutoffTs?: number;
  /** Present ONLY on an empty initial bootstrap backup written before any WAL or record existed. */
  genesis?: typeof GENESIS_PRE_WAL_MARKER;
  records: SpendRecord[];
}

function backupHasGenesisMarker(filePath: string): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    return Boolean(raw && typeof raw === "object" && "genesis" in raw && raw.genesis !== undefined);
  } catch {
    return false;
  }
}

function isEmptyGenesisBackup(filePath: string, listKey: "exits" | "records"): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return false;
    const list = raw[listKey];
    // Only the strict v2 pre-WAL bootstrap marker is eligible for orphan cleanup.
    // Legacy v0.1.15 backups with `genesis: true` have ambiguous provenance if found alone
    // without a WAL/primary and therefore MUST fail closed (503).
    return (
      raw.schemaVersion === STORE_SCHEMA_VERSION &&
      raw.genesis === GENESIS_PRE_WAL_MARKER &&
      typeof raw.checkpointId === "string" &&
      raw.checkpointId.length > 0 &&
      Array.isArray(list) &&
      list.length === 0 &&
      raw.sha256 === sha256Payload([])
    );
  } catch {
    return false;
  }
}

export interface ParsedSnapshot<T> {
  items: T[];
  checkpointId: string | null;
  sha256: string | null;
  walLineCount?: number | null;
  prunedCutoffTs?: number | null;
}

export interface RelayerStoreOptions {
  dataDir: string;
  maxCompletedHistory?: number;
  spendWindowMs?: number;
}

export interface DirSyncFs {
  openSync: (p: fs.PathLike, flags: fs.OpenMode) => number;
  fsyncSync: (fd: number) => void;
  closeSync: (fd: number) => void;
}

export function exitStoreKey(signer: string, ticketHex: string): string {
  return `${signer}:${ticketHex.toLowerCase()}`;
}

function sha256Payload(data: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

function newCheckpointId(): string {
  return crypto.randomBytes(16).toString("hex");
}

const LINUX_IGNORABLE_DIR_FSYNC_CODES = new Set([
  "EINVAL",
  "ENOTSUP",
  "EOPNOTSUPP",
]);

const WIN32_IGNORABLE_DIR_OPEN_CODES = new Set([
  "EPERM",
  "EISDIR",
  "EINVAL",
  "EACCES",
]);

/**
 * Syncs parent directory entries after atomic rename or file creation.
 * Narrowly ignores only expected OS/filesystem unsupported-operation errors
 * (e.g. tmpfs/FAT `EINVAL`/`ENOTSUP` on `fsyncSync`, or directory `openSync` on `win32`).
 * Genuine I/O or descriptor errors (`EIO`, `EPERM`, `EBADF`, `ENOENT`, `ENOSPC`) always propagate on POSIX.
 */
export function fsyncDirectorySync(
  dirPath: string,
  platform: NodeJS.Platform = process.platform,
  fsImpl: DirSyncFs = fs,
) {
  let dirFd: number;
  try {
    dirFd = fsImpl.openSync(dirPath, "r");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (platform === "win32" && code && WIN32_IGNORABLE_DIR_OPEN_CODES.has(code)) {
      return;
    }
    throw err;
  }
  try {
    fsImpl.fsyncSync(dirFd);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && LINUX_IGNORABLE_DIR_FSYNC_CODES.has(code)) {
      return;
    }
    throw err;
  } finally {
    fsImpl.closeSync(dirFd);
  }
}

function writeAllSync(fd: number, buf: Buffer, label: string) {
  let offset = 0;
  while (offset < buf.length) {
    const written = fs.writeSync(fd, buf, offset, buf.length - offset);
    if (!Number.isInteger(written) || written <= 0) {
      throw new Error(`Short write to ${label} (${offset}/${buf.length} bytes written).`);
    }
    offset += written;
  }
}

function atomicWriteTextSync(dataDir: string, targetPath: string, content: string) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const buf = Buffer.from(content, "utf8");
  const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(tmpFile, "w", 0o600);
  try {
    writeAllSync(fd, buf, path.basename(targetPath));
    if (fs.fstatSync(fd).size !== buf.length) {
      throw new Error(
        `Short write to ${path.basename(targetPath)} (file size mismatch after write).`,
      );
    }
    fs.fsyncSync(fd);
  } catch (err) {
    try {
      fs.rmSync(tmpFile, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    throw err;
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpFile, targetPath);
  fsyncDirectorySync(dataDir);
}

function atomicWriteJsonSync(dataDir: string, targetPath: string, data: unknown) {
  atomicWriteTextSync(dataDir, targetPath, `${JSON.stringify(data, null, 2)}\n`);
}

function atomicWriteWalCheckpointSync(
  dataDir: string,
  walPath: string,
  checkpointId: string,
  sha256: string,
  ts = Date.now(),
) {
  const header: WalCheckpointHeader = {
    op: "checkpoint",
    checkpointId,
    sha256,
    ts,
  };
  atomicWriteTextSync(dataDir, walPath, `${JSON.stringify(header)}\n`);
}

function appendLineSync(dataDir: string, filePath: string, lineObj: unknown) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const existed = fs.existsSync(filePath);
  const buf = Buffer.from(`${JSON.stringify(lineObj)}\n`, "utf8");
  const fd = fs.openSync(filePath, "a", 0o600);
  const prevSize = fs.fstatSync(fd).size;
  try {
    writeAllSync(fd, buf, path.basename(filePath));
    if (fs.fstatSync(fd).size !== prevSize + buf.length) {
      throw new Error(
        `Short write to ${path.basename(filePath)} (expected ${prevSize + buf.length} bytes, got ${fs.fstatSync(fd).size}).`,
      );
    }
    fs.fsyncSync(fd);
  } catch (err) {
    // Roll back any partial/un-fsynced bytes so a failed WAL append can NEVER corrupt or resurrect on restart.
    try {
      fs.ftruncateSync(fd, prevSize);
      fs.fsyncSync(fd);
    } catch {
      // Best-effort truncate; original write/fsync error still propagates.
    }
    throw err;
  } finally {
    fs.closeSync(fd);
  }
  if (!existed) {
    try {
      fsyncDirectorySync(dataDir);
    } catch (err) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        // Best-effort cleanup of newly created WAL file if dir fsync failed.
      }
      throw err;
    }
  }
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

function isSignedIntegerString(value: unknown): value is string {
  return typeof value === "string" && /^-?\d+$/u.test(value);
}

function isCheckpointHeader(value: unknown): value is WalCheckpointHeader {
  if (!value || typeof value !== "object") return false;
  const v = value as WalCheckpointHeader;
  return (
    v.op === "checkpoint" &&
    typeof v.checkpointId === "string" &&
    v.checkpointId.length > 0 &&
    isHex64(v.sha256) &&
    typeof v.ts === "number" &&
    Number.isFinite(v.ts)
  );
}

export function validateAndCanonicalizeBundle(
  raw: unknown,
): { ok: true; bundle: SignedExitBundle } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Missing SignedExitBundle payload." };
  }
  const b = raw as Partial<SignedExitBundle>;
  if (b.version !== 1) {
    return { ok: false, error: "Unsupported bundle version (expected version: 1)." };
  }
  if (b.network !== "testnet") {
    return { ok: false, error: "Testnet bundles only." };
  }
  if (typeof b.networkPassphrase !== "string" || b.networkPassphrase.length === 0) {
    return { ok: false, error: "Missing networkPassphrase." };
  }
  if (
    !isContractId(b.posternId) ||
    !isContractId(b.target) ||
    !isAccountId(b.signer) ||
    typeof b.authEntryXdr !== "string" ||
    b.authEntryXdr.trim().length === 0 ||
    typeof b.func !== "string" ||
    b.func.length === 0 ||
    !Array.isArray(b.targetArgsXdr) ||
    !b.targetArgsXdr.every((a) => typeof a === "string") ||
    typeof b.nonce !== "string" ||
    !isSignedIntegerString(b.nonce) ||
    typeof b.signatureExpirationLedger !== "number" ||
    !Number.isInteger(b.signatureExpirationLedger) ||
    b.signatureExpirationLedger <= 0
  ) {
    return { ok: false, error: "Malformed bundle fields." };
  }

  const terms = b.terms;
  if (
    !terms ||
    typeof terms !== "object" ||
    !isContractId(terms.token) ||
    !isStrictIntegerString(terms.minGain) ||
    BigInt(terms.minGain) <= 0n ||
    (terms.cashBelow !== null &&
      (!isStrictIntegerString(terms.cashBelow) || BigInt(terms.cashBelow) <= 0n)) ||
    !isHex64(terms.codeHex) ||
    !isHex64(terms.ticketHex) ||
    typeof terms.validUntil !== "number" ||
    !Number.isInteger(terms.validUntil) ||
    terms.validUntil <= 0
  ) {
    return { ok: false, error: "Invalid bundle terms (requires 32-byte hex code/ticket and positive integer bounds)." };
  }

  if (
    b.relayerTip !== undefined &&
    (!isStrictIntegerString(b.relayerTip) || BigInt(b.relayerTip) <= 0n)
  ) {
    return { ok: false, error: "Invalid bundle relayerTip (must be a positive integer string when present)." };
  }

  if (b.holdUntil !== undefined && b.holdUntil !== "pool-danger") {
    return { ok: false, error: 'Unsupported holdUntil (expected "pool-danger" when present).' };
  }

  const canonical: SignedExitBundle = {
    version: 1,
    network: "testnet",
    networkPassphrase: b.networkPassphrase,
    posternId: b.posternId,
    signer: b.signer,
    target: b.target,
    func: b.func,
    targetArgsXdr: [...b.targetArgsXdr],
    terms: {
      token: terms.token,
      minGain: terms.minGain,
      cashBelow: terms.cashBelow,
      codeHex: terms.codeHex.toLowerCase(),
      validUntil: terms.validUntil,
      ticketHex: terms.ticketHex.toLowerCase(),
    },
    nonce: b.nonce,
    signatureExpirationLedger: b.signatureExpirationLedger,
    ...(b.relayerTip !== undefined ? { relayerTip: b.relayerTip } : {}),
    authEntryXdr: b.authEntryXdr,
    ...(typeof b.label === "string" && b.label.length > 0 ? { label: b.label.slice(0, 120) } : {}),
    ...(typeof b.adapter === "string" && /^[a-z0-9._-]{1,40}$/iu.test(b.adapter)
      ? { adapter: b.adapter }
      : {}),
    ...(b.holdUntil !== undefined ? { holdUntil: b.holdUntil } : {}),
  };

  return { ok: true, bundle: canonical };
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

  const validated = validateAndCanonicalizeBundle(item.bundle);
  if (!validated.ok) {
    throw new Error(`State file contains malformed exit entry (${validated.error}).`);
  }
  if (validated.bundle.terms.ticketHex !== item.ticketHex.toLowerCase()) {
    throw new Error("State file contains malformed exit entry (bundle ticketHex mismatch).");
  }

  // Cryptographic verification: confirm Ed25519 SorobanAuthorizationEntry matches stored bundle & terms
  const inspection = inspectBundleOffline(validated.bundle);
  if (!inspection.valid || !inspection.signatureVerified) {
    throw new Error(
      `State file contains invalid or tampered authorization entry (${inspection.errors[0] ?? "signature verification failed"}).`,
    );
  }

  if (
    item.pendingTxHash !== undefined &&
    !isHex64(item.pendingTxHash)
  ) {
    throw new Error("State file contains malformed exit entry (invalid pendingTxHash).");
  }

  if (
    item.triggerFiredAt !== undefined &&
    (typeof item.triggerFiredAt !== "number" || !Number.isFinite(item.triggerFiredAt))
  ) {
    throw new Error("State file contains malformed exit entry (invalid triggerFiredAt).");
  }

  return {
    ...item,
    bundle: validated.bundle,
    ticketHex: item.ticketHex.toLowerCase(),
    ...(item.pendingTxHash ? { pendingTxHash: item.pendingTxHash.toLowerCase() } : {}),
  };
}

export function parseExitsSnapshot(filePath: string): ParsedSnapshot<StoredExit> {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  let list: unknown;
  let checkpointId: string | null = null;
  let sha256: string | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (
    raw &&
    typeof raw === "object" &&
    (raw as VersionedExitsFile).schemaVersion === STORE_SCHEMA_VERSION &&
    Array.isArray((raw as VersionedExitsFile).exits)
  ) {
    const vf = raw as VersionedExitsFile;
    list = vf.exits;
    checkpointId = typeof vf.checkpointId === "string" ? vf.checkpointId : null;
    sha256 = typeof vf.sha256 === "string" ? vf.sha256 : null;
  } else {
    throw new Error("State file root is not a valid versioned exits payload.");
  }

  const items = (list as unknown[]).map(validateStoredExitEntry);
  if (sha256 !== null && sha256Payload(items) !== sha256) {
    throw new Error("State file sha256 digest mismatch.");
  }
  return { items, checkpointId, sha256 };
}

export function parseExitsFile(filePath: string): StoredExit[] {
  return parseExitsSnapshot(filePath).items;
}

export function parseSpendSnapshot(filePath: string): ParsedSnapshot<SpendRecord> {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  let list: unknown;
  let checkpointId: string | null = null;
  let sha256: string | null = null;
  let walLineCount: number | null = null;
  let prunedCutoffTs: number | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (
    raw &&
    typeof raw === "object" &&
    (raw as VersionedSpendFile).schemaVersion === STORE_SCHEMA_VERSION &&
    Array.isArray((raw as VersionedSpendFile).records)
  ) {
    const vf = raw as VersionedSpendFile;
    list = vf.records;
    checkpointId = typeof vf.checkpointId === "string" ? vf.checkpointId : null;
    sha256 = typeof vf.sha256 === "string" ? vf.sha256 : null;
    walLineCount =
      typeof vf.walLineCount === "number" &&
      Number.isInteger(vf.walLineCount) &&
      vf.walLineCount >= 1
        ? vf.walLineCount
        : null;
    prunedCutoffTs =
      typeof vf.prunedCutoffTs === "number" && Number.isFinite(vf.prunedCutoffTs)
        ? vf.prunedCutoffTs
        : null;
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
      ...(typeof (entry as SpendRecord).signer === "string" &&
      (entry as SpendRecord).signer!.length > 0
        ? { signer: (entry as SpendRecord).signer }
        : {}),
    });
  }
  if (sha256 !== null && sha256Payload(out) !== sha256) {
    throw new Error("Spend file sha256 digest mismatch.");
  }
  return { items: out, checkpointId, sha256, walLineCount, prunedCutoffTs };
}

export function parseSpendFile(filePath: string): SpendRecord[] {
  return parseSpendSnapshot(filePath).items;
}

function readWalLinesStrict(walPath: string, label: string): unknown[] {
  const raw = fs.readFileSync(walPath, "utf8");
  const lines = raw
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    throw new Error(`${label} WAL is empty (missing checkpoint header).`);
  }
  return lines.map((line, idx) => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      throw new Error(`Corrupt ${label} WAL entry at line ${idx + 1}.`);
    }
  });
}

function assertCheckpointMatch<T>(
  header: unknown,
  snapshot: ParsedSnapshot<T>,
  label: string,
): WalCheckpointHeader {
  if (!isCheckpointHeader(header)) {
    throw new Error(`${label} WAL line 1 is missing a valid checkpoint header.`);
  }
  if (!snapshot.checkpointId || snapshot.checkpointId !== header.checkpointId) {
    throw new Error(
      `${label} backup and WAL checkpoint mismatch (backup=${snapshot.checkpointId ?? "none"}, wal=${header.checkpointId}).`,
    );
  }
  const actualSha = sha256Payload(snapshot.items);
  if (actualSha !== header.sha256) {
    throw new Error(`${label} backup digest does not match WAL checkpoint sha256.`);
  }
  return header;
}

function spendRecordsMatchPrimary(
  candidate: Map<string, SpendRecord>,
  primaryItems: SpendRecord[],
  effectivePruneCutoff: number,
): boolean {
  const primaryById = new Map<string, SpendRecord>();
  for (const r of primaryItems) {
    primaryById.set(r.id, r);
  }
  // Every record present in primary MUST exist in candidate with identical fields.
  for (const [id, pr] of primaryById) {
    const cr = candidate.get(id);
    if (
      !cr ||
      cr.ts !== pr.ts ||
      cr.stroops !== pr.stroops ||
      cr.status !== pr.status ||
      (cr.signer ?? undefined) !== (pr.signer ?? undefined)
    ) {
      return false;
    }
  }
  // Any extra record in candidate absent from primary is only allowed if its timestamp
  // was at or below the verified pruning cutoff (i.e., expired and pruned by pruneSpendRecords).
  for (const [id, cr] of candidate) {
    if (primaryById.has(id)) continue;
    if (cr.ts > effectivePruneCutoff) {
      return false;
    }
  }
  return true;
}

function computeEffectiveSpendPruneCutoff(
  walLines: unknown[],
  primary: ParsedSnapshot<SpendRecord>,
  spendWindowMs: number,
  now = Date.now(),
): number {
  let maxObservedTs = -Infinity;
  for (const r of primary.items) {
    if (r.ts > maxObservedTs) maxObservedTs = r.ts;
  }
  const header = walLines[0];
  if (isCheckpointHeader(header) && Number.isFinite(header.ts)) {
    maxObservedTs = Math.max(maxObservedTs, header.ts);
  }
  const startIdx = isCheckpointHeader(walLines[0]) ? 1 : 0;
  for (let idx = startIdx; idx < walLines.length; idx += 1) {
    const ev = walLines[idx] as SpendWalLine;
    if (ev && typeof ev === "object" && typeof ev.ts === "number" && Number.isFinite(ev.ts)) {
      maxObservedTs = Math.max(maxObservedTs, ev.ts);
    }
  }
  const persistedCutoff =
    typeof primary.prunedCutoffTs === "number" && Number.isFinite(primary.prunedCutoffTs)
      ? Math.min(primary.prunedCutoffTs, now - spendWindowMs)
      : -Infinity;
  return Math.max(
    persistedCutoff,
    Number.isFinite(maxObservedTs) ? maxObservedTs - spendWindowMs : -Infinity,
  );
}

/**
 * Verifies that replaying `walLines` onto `baseItems` actually passes through `primaryItems`
 * at some prefix step (preventing a restored older/truncated same-checkpoint WAL from silently
 * undercounting reservations already committed to `primary`), while honoring the true pruning
 * cutoff from WAL event timestamps and `primary.prunedCutoffTs` (bounded by current wall clock).
 */
function spendWalCoversPrimary(
  baseItems: SpendRecord[],
  walLines: unknown[],
  primary: ParsedSnapshot<SpendRecord>,
  spendWindowMs: number,
  now = Date.now(),
): boolean {
  const primaryItems = primary.items;
  let maxPrimaryTs = -Infinity;
  for (const r of primaryItems) {
    if (r.ts > maxPrimaryTs) maxPrimaryTs = r.ts;
  }
  const persistedCutoff =
    typeof primary.prunedCutoffTs === "number" && Number.isFinite(primary.prunedCutoffTs)
      ? Math.min(primary.prunedCutoffTs, now - spendWindowMs)
      : -Infinity;

  const byId = new Map<string, SpendRecord>();
  for (const r of baseItems) {
    byId.set(r.id, { ...r });
  }
  let maxObservedTs = maxPrimaryTs;
  const header = walLines[0];
  if (isCheckpointHeader(header) && Number.isFinite(header.ts)) {
    maxObservedTs = Math.max(maxObservedTs, header.ts);
  }
  const initialCutoff = Math.max(
    persistedCutoff,
    Number.isFinite(maxObservedTs) ? maxObservedTs - spendWindowMs : -Infinity,
  );
  if (spendRecordsMatchPrimary(byId, primaryItems, initialCutoff)) {
    return true;
  }

  const startIdx = isCheckpointHeader(walLines[0]) ? 1 : 0;
  for (let idx = startIdx; idx < walLines.length; idx += 1) {
    const ev = walLines[idx] as SpendWalLine;
    if (!ev || typeof ev !== "object" || ev.op === "checkpoint") continue;
    if (typeof ev.ts === "number" && Number.isFinite(ev.ts)) {
      maxObservedTs = Math.max(maxObservedTs, ev.ts);
    }
    if (ev.op === "reserve" && typeof ev.id === "string" && isStrictIntegerString(ev.stroops)) {
      byId.set(ev.id, {
        id: ev.id,
        ts: ev.ts,
        stroops: ev.stroops,
        status: "reserved",
        ...(typeof ev.signer === "string" && ev.signer.length > 0 ? { signer: ev.signer } : {}),
      });
    } else if (
      ev.op === "reconcile" &&
      typeof ev.id === "string" &&
      isStrictIntegerString(ev.stroops)
    ) {
      const prev = byId.get(ev.id);
      byId.set(ev.id, {
        id: ev.id,
        ts: prev?.ts ?? ev.ts,
        stroops: ev.stroops,
        status: "reconciled",
        ...(prev?.signer ? { signer: prev.signer } : {}),
      });
    } else if (ev.op === "release" && typeof ev.id === "string") {
      byId.delete(ev.id);
    }
    const stepCutoff = Math.max(
      persistedCutoff,
      Number.isFinite(maxObservedTs) ? maxObservedTs - spendWindowMs : -Infinity,
    );
    if (spendRecordsMatchPrimary(byId, primaryItems, stepCutoff)) {
      return true;
    }
  }
  return false;
}

function exitsWalCoversPrimary(
  baseItems: StoredExit[],
  walLines: unknown[],
  primarySha: string,
): boolean {
  if (sha256Payload(baseItems) === primarySha) return true;
  const startIdx = isCheckpointHeader(walLines[0]) ? 1 : 0;
  for (let idx = startIdx; idx < walLines.length; idx += 1) {
    const ev = walLines[idx] as ExitsWalLine;
    if (ev && typeof ev === "object" && ev.op === "snapshot" && Array.isArray(ev.exits)) {
      if (sha256Payload(ev.exits) === primarySha) {
        return true;
      }
    }
  }
  return false;
}

function replaySpendWalStrict(
  base: ParsedSnapshot<SpendRecord>,
  walPath: string,
  requireCheckpointMatch: boolean,
): SpendRecord[] {
  const parsedLines = readWalLinesStrict(walPath, "spend");
  let startIdx = 0;
  if (requireCheckpointMatch) {
    assertCheckpointMatch(parsedLines[0], base, "Spend");
    startIdx = 1;
  } else if (isCheckpointHeader(parsedLines[0])) {
    startIdx = 1;
  }

  const byId = new Map<string, SpendRecord>();
  for (const r of base.items) {
    byId.set(r.id, { ...r });
  }

  for (let idx = startIdx; idx < parsedLines.length; idx += 1) {
    const ev = parsedLines[idx] as SpendWalLine;
    if (
      !ev ||
      typeof ev !== "object" ||
      ev.op === "checkpoint" ||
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
        ...(typeof ev.signer === "string" && ev.signer.length > 0
          ? { signer: ev.signer }
          : {}),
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
        ...(prev?.signer ? { signer: prev.signer } : {}),
      });
    } else if (ev.op === "release") {
      byId.delete(ev.id);
    } else {
      throw new Error(`Unknown spend WAL op at line ${idx + 1}.`);
    }
  }
  return Array.from(byId.values());
}

function replayExitsWalStrict(
  base: ParsedSnapshot<StoredExit>,
  walPath: string,
  requireCheckpointMatch: boolean,
): StoredExit[] {
  const parsedLines = readWalLinesStrict(walPath, "exits");
  let startIdx = 0;
  if (requireCheckpointMatch) {
    assertCheckpointMatch(parsedLines[0], base, "Exits");
    startIdx = 1;
  } else if (isCheckpointHeader(parsedLines[0])) {
    startIdx = 1;
  }

  let latest = base.items;
  for (let idx = startIdx; idx < parsedLines.length; idx += 1) {
    const ev = parsedLines[idx] as ExitsWalLine;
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

/**
 * Isolated persistence and durable spend-accounting boundary for Postern's relayer.
 *
 * Guarantees:
 * - Versioned schemas (`schemaVersion: 1`) with `checkpointId` + `sha256` payload digest
 *   and cryptographic Ed25519 verification of persisted `SignedExitBundle`s on load.
 * - `fsync` + atomic rename + POSIX directory `fsync` (propagating genuine I/O errors).
 * - Checkpoint-bound WAL journals (`spend-budget.wal.jsonl`, `exits.wal.jsonl`) whose
 *   Line 1 checkpoint header must match `.bak`'s `checkpointId` and `sha256` before recovery
 *   can succeed; a zero-byte WAL or mismatched backup/WAL pair always fails closed (`503`).
 */
export class RelayerStore {
  readonly exits = new Map<string, StoredExit>();
  private spendRecords: SpendRecord[] = [];
  private stateLoadError: string | null = null;
  private activeSpendCheckpointId: string | null = null;
  private activeExitsCheckpointId: string | null = null;
  private spendWalLineCount = 0;
  private lastSpendPruneCutoffTs: number | null = null;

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

  markDegraded(reason: string): void {
    if (!this.stateLoadError) {
      this.stateLoadError = reason;
    }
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

  /**
   * Seals an already-settled spend state into a matching checkpointId+sha256 triple.
   * Writes backup -> WAL -> primary so an interruption at ANY step (including legacy
   * migration from an empty WAL) leaves a resumable state and never leaves a checkpointed
   * primary paired with a zero-byte WAL.
   */
  private stripSpendBackupGenesisIfPresent(backup?: ParsedSnapshot<SpendRecord>) {
    if (!fs.existsSync(this.spendBackupFile) || !backupHasGenesisMarker(this.spendBackupFile)) {
      return;
    }
    const parsed = backup ?? parseSpendSnapshot(this.spendBackupFile);
    if (!parsed.checkpointId) return;
    const cleanPayload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId: parsed.checkpointId,
      sha256: parsed.sha256 ?? sha256Payload(parsed.items),
      records: parsed.items,
    };
    atomicWriteJsonSync(this.dataDir, this.spendBackupFile, cleanPayload);
  }

  private stripExitsBackupGenesisIfPresent(backup?: ParsedSnapshot<StoredExit>) {
    if (!fs.existsSync(this.exitsBackupFile) || !backupHasGenesisMarker(this.exitsBackupFile)) {
      return;
    }
    const parsed = backup ?? parseExitsSnapshot(this.exitsBackupFile);
    if (!parsed.checkpointId) return;
    const cleanPayload: VersionedExitsFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId: parsed.checkpointId,
      sha256: parsed.sha256 ?? sha256Payload(parsed.items),
      exits: parsed.items,
    };
    atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, cleanPayload);
  }

  private writeSpendCheckpointPair(records: SpendRecord[]) {
    const wasEmptyStore =
      !fs.existsSync(this.spendFile) &&
      !fs.existsSync(this.spendBackupFile) &&
      !fs.existsSync(this.spendWalFile);
    const checkpointId = newCheckpointId();
    const sha256 = sha256Payload(records);
    const backupPayload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId,
      sha256,
      ...(wasEmptyStore && records.length === 0 ? { genesis: GENESIS_PRE_WAL_MARKER } : {}),
      records,
    };
    const primaryPayload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId,
      sha256,
      walLineCount: 1,
      records,
    };
    const cleanBackupPayload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId,
      sha256,
      records,
    };
    atomicWriteJsonSync(this.dataDir, this.spendBackupFile, backupPayload);
    try {
      atomicWriteWalCheckpointSync(this.dataDir, this.spendWalFile, checkpointId, sha256);
    } catch (err) {
      // On a brand-new empty store, never leave an orphaned backup without a matching WAL.
      if (wasEmptyStore) {
        try {
          fs.rmSync(this.spendBackupFile, { force: true });
          fsyncDirectorySync(this.dataDir);
        } catch {
          // Best-effort cleanup; original write error still propagates.
        }
      }
      throw err;
    }
    // Clear `genesis` marker immediately once the matching WAL exists — BEFORE writing
    // primary or appending any spend record — so a populated store can NEVER retain genesis.
    if (backupPayload.genesis) {
      atomicWriteJsonSync(this.dataDir, this.spendBackupFile, cleanBackupPayload);
    }
    atomicWriteJsonSync(this.dataDir, this.spendFile, primaryPayload);
    this.activeSpendCheckpointId = checkpointId;
    this.spendWalLineCount = 1;
  }

  private writeExitsCheckpointPair(items: StoredExit[]) {
    const wasEmptyStore =
      !fs.existsSync(this.exitsFile) &&
      !fs.existsSync(this.exitsBackupFile) &&
      !fs.existsSync(this.exitsWalFile);
    const checkpointId = newCheckpointId();
    const sha256 = sha256Payload(items);
    const backupPayload: VersionedExitsFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId,
      sha256,
      ...(wasEmptyStore && items.length === 0 ? { genesis: GENESIS_PRE_WAL_MARKER } : {}),
      exits: items,
    };
    const primaryPayload: VersionedExitsFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId,
      sha256,
      exits: items,
    };
    atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, backupPayload);
    try {
      atomicWriteWalCheckpointSync(this.dataDir, this.exitsWalFile, checkpointId, sha256);
    } catch (err) {
      if (wasEmptyStore) {
        try {
          fs.rmSync(this.exitsBackupFile, { force: true });
          fsyncDirectorySync(this.dataDir);
        } catch {
          // Best-effort cleanup; original write error still propagates.
        }
      }
      throw err;
    }
    if (backupPayload.genesis) {
      atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, primaryPayload);
    }
    atomicWriteJsonSync(this.dataDir, this.exitsFile, primaryPayload);
    this.activeExitsCheckpointId = checkpointId;
  }

  private ensureSpendWalInitialized() {
    if (
      this.activeSpendCheckpointId &&
      fs.existsSync(this.spendBackupFile) &&
      fs.existsSync(this.spendWalFile)
    ) {
      this.stripSpendBackupGenesisIfPresent();
      return;
    }
    this.writeSpendCheckpointPair(this.spendRecords);
  }

  private writePrimarySpendSnapshot() {
    const payload: VersionedSpendFile = {
      schemaVersion: STORE_SCHEMA_VERSION,
      checkpointId: this.activeSpendCheckpointId ?? newCheckpointId(),
      sha256: sha256Payload(this.spendRecords),
      ...(this.spendWalLineCount >= 1 ? { walLineCount: this.spendWalLineCount } : {}),
      ...(this.lastSpendPruneCutoffTs !== null
        ? { prunedCutoffTs: this.lastSpendPruneCutoffTs }
        : {}),
      records: this.spendRecords,
    };
    atomicWriteJsonSync(this.dataDir, this.spendFile, payload);
  }

  private loadSpendRecords(): string | null {
    this.spendRecords = [];
    this.activeSpendCheckpointId = null;
    this.spendWalLineCount = 0;
    this.lastSpendPruneCutoffTs = null;
    const hasPrimary = fs.existsSync(this.spendFile);
    const hasBackup = fs.existsSync(this.spendBackupFile);
    const hasWal = fs.existsSync(this.spendWalFile);

    if (!hasPrimary) {
      if (!hasBackup && !hasWal) return null;
      if (hasBackup && !hasWal && isEmptyGenesisBackup(this.spendBackupFile, "records")) {
        // Process was abruptly killed during empty-store genesis bootstrap before any WAL
        // or spend record ever existed; remove orphaned empty genesis backup cleanly.
        fs.rmSync(this.spendBackupFile, { force: true });
        try {
          fsyncDirectorySync(this.dataDir);
        } catch {
          // Best-effort dir fsync.
        }
        return null;
      }
      if (!hasBackup || !hasWal) {
        return "Failed to recover missing spend budget (incomplete backup/WAL pair; cannot prove complete spend history)";
      }
      try {
        const backup = parseSpendSnapshot(this.spendBackupFile);
        const walLines = readWalLinesStrict(this.spendWalFile, "spend");
        this.spendRecords = replaySpendWalStrict(backup, this.spendWalFile, true);
        this.pruneSpendRecords();
        // Durably clear any genesis marker (including post-WAL crash or legacy v0.1.15 stores)
        // before writing primary or allowing future spend writes.
        this.stripSpendBackupGenesisIfPresent(backup);
        this.activeSpendCheckpointId = backup.checkpointId;
        this.spendWalLineCount = walLines.length;
        this.writePrimarySpendSnapshot();
        return null;
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Corrupt spend backup/WAL";
        return `Failed to recover missing spend budget (${reason})`;
      }
    }

    let primary: ParsedSnapshot<SpendRecord>;
    try {
      primary = parseSpendSnapshot(this.spendFile);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Corrupt spend-budget.json";
      this.snapshotCorrupt(this.spendFile);
      if (hasBackup && hasWal) {
        try {
          const backup = parseSpendSnapshot(this.spendBackupFile);
          const walLines = readWalLinesStrict(this.spendWalFile, "spend");
          this.spendRecords = replaySpendWalStrict(backup, this.spendWalFile, true);
          this.pruneSpendRecords();
          this.stripSpendBackupGenesisIfPresent(backup);
          this.activeSpendCheckpointId = backup.checkpointId;
          this.spendWalLineCount = walLines.length;
          this.writePrimarySpendSnapshot();
          return null;
        } catch (recErr) {
          const recReason =
            recErr instanceof Error ? recErr.message : "Corrupt spend backup or WAL";
          return `Failed to load persisted spend budget (${reason}; recovery failed: ${recReason})`;
        }
      }
      return `Failed to load persisted spend budget (${reason})`;
    }

    // `primary` parsed and passed digest verification. Do NOT quarantine or overwrite valid
    // snapshots if WAL/backup disagree without proving an interrupted compaction.
    try {
      if (primary.checkpointId === null) {
        // Legacy pre-checkpoint primary: check whether a previous migration already
        // committed backup + WAL checkpoint (Step 1 + Step 2) before crashing prior to Step 3 (primary).
        const walRaw = hasWal ? fs.readFileSync(this.spendWalFile, "utf8").trim() : "";
        if (hasWal && walRaw.length > 0) {
          const firstLine = JSON.parse(walRaw.split(/\r?\n/u)[0]!) as unknown;
          if (isCheckpointHeader(firstLine)) {
            if (!hasBackup) {
              throw new Error("Migrated spend WAL checkpoint exists without matching backup.");
            }
            const backup = parseSpendSnapshot(this.spendBackupFile);
            const walLines = readWalLinesStrict(this.spendWalFile, "spend");
            this.spendRecords = replaySpendWalStrict(backup, this.spendWalFile, true);
            this.pruneSpendRecords();
            this.stripSpendBackupGenesisIfPresent(backup);
            this.activeSpendCheckpointId = backup.checkpointId;
            this.spendWalLineCount = walLines.length;
            this.writePrimarySpendSnapshot();
            return null;
          }
          // Populated legacy WAL (ops without checkpoint header): replay onto legacy primary, then seal
          this.spendRecords = replaySpendWalStrict(primary, this.spendWalFile, false);
        } else {
          this.spendRecords = primary.items;
        }
        this.pruneSpendRecords();
        this.writeSpendCheckpointPair(this.spendRecords);
        return null;
      }

      if (!hasWal) {
        return "Failed to load persisted spend budget (missing spend WAL for checkpointed primary; cannot prove complete spend history)";
      }

      const walLines = readWalLinesStrict(this.spendWalFile, "spend");
      const walHeader = walLines[0];
      if (!isCheckpointHeader(walHeader)) {
        return "Failed to load persisted spend budget (spend WAL line 1 is missing a valid checkpoint header)";
      }

      const primarySha = sha256Payload(primary.items);
      if (walHeader.checkpointId === primary.checkpointId) {
        if (primary.walLineCount && walLines.length < primary.walLineCount) {
          return `Failed to load persisted spend budget (spend WAL truncated/older than primary: walLines=${walLines.length} < primaryWalLineCount=${primary.walLineCount}; preserving valid snapshots)`;
        }
        if (hasBackup) {
          const backup = parseSpendSnapshot(this.spendBackupFile);
          if (backup.checkpointId === primary.checkpointId) {
            if (sha256Payload(backup.items) !== walHeader.sha256) {
              return "Failed to load persisted spend budget (spend backup digest does not match WAL checkpoint sha256)";
            }
            if (walLines.length === 1 && primarySha !== walHeader.sha256) {
              return "Failed to load persisted spend budget (spend primary digest does not match empty WAL checkpoint header)";
            }
            const replayed = replaySpendWalStrict(backup, this.spendWalFile, true);
            if (!spendWalCoversPrimary(backup.items, walLines, primary, this.spendWindowMs)) {
              return "Failed to load persisted spend budget (spend WAL does not cover reservations recorded in primary; preserving valid snapshots)";
            }
            this.spendRecords = replayed;
            this.pruneSpendRecords();
            this.stripSpendBackupGenesisIfPresent(backup);
            this.activeSpendCheckpointId = primary.checkpointId;
            this.spendWalLineCount = walLines.length;
            return null;
          }
          // Backup has a different checkpointId while primary+WAL agree: only heal if backup
          // proves an interrupted writeSpendCheckpointPair Step 1 (identical settled records
          // after accounting for normal spend-window expiry pruning).
          const replayed = replaySpendWalStrict(primary, this.spendWalFile, false);
          const replayedById = new Map<string, SpendRecord>();
          for (const r of replayed) {
            replayedById.set(r.id, r);
          }
          const cutoff = computeEffectiveSpendPruneCutoff(walLines, primary, this.spendWindowMs);
          if (
            !spendRecordsMatchPrimary(replayedById, primary.items, cutoff) ||
            !spendRecordsMatchPrimary(replayedById, backup.items, cutoff)
          ) {
            return `Failed to load persisted spend budget (spend backup checkpoint mismatch: backup=${backup.checkpointId ?? "none"}, primary=${primary.checkpointId}; preserving snapshots)`;
          }
          this.spendRecords = replayed;
          this.pruneSpendRecords();
          this.writeSpendCheckpointPair(this.spendRecords);
          return null;
        }

        if (walLines.length === 1 && primarySha !== walHeader.sha256) {
          return "Failed to load persisted spend budget (spend primary digest does not match empty WAL checkpoint header)";
        }
        const replayed = replaySpendWalStrict(primary, this.spendWalFile, false);
        const replayedById = new Map<string, SpendRecord>();
        for (const r of replayed) {
          replayedById.set(r.id, r);
        }
        const cutoff = computeEffectiveSpendPruneCutoff(walLines, primary, this.spendWindowMs);
        if (!spendRecordsMatchPrimary(replayedById, primary.items, cutoff)) {
          return "Failed to load persisted spend budget (spend WAL does not cover reservations recorded in primary; preserving valid snapshots)";
        }
        this.spendRecords = replayed;
        this.pruneSpendRecords();
        this.writeSpendCheckpointPair(this.spendRecords);
        return null;
      }

      // walHeader.checkpointId !== primary.checkpointId:
      // Only provable as an interrupted writeSpendCheckpointPair (Step 2->3) if backup+WAL match
      // with zero WAL ops AND identical payload digest to primary. Any older/mismatched WAL fails closed.
      if (hasBackup && walLines.length === 1) {
        const backup = parseSpendSnapshot(this.spendBackupFile);
        const backupSha = sha256Payload(backup.items);
        if (
          backup.checkpointId === walHeader.checkpointId &&
          backupSha === walHeader.sha256 &&
          backupSha === primarySha
        ) {
          this.spendRecords = backup.items;
          this.pruneSpendRecords();
          this.stripSpendBackupGenesisIfPresent(backup);
          this.activeSpendCheckpointId = backup.checkpointId;
          this.spendWalLineCount = walLines.length;
          this.writePrimarySpendSnapshot();
          return null;
        }
      }
      return `Failed to load persisted spend budget (spend WAL checkpoint mismatch: primary=${primary.checkpointId}, wal=${walHeader.checkpointId}; cannot prove interrupted compaction; preserving valid snapshots)`;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Spend WAL/backup verification failed";
      return `Failed to load persisted spend budget (${reason})`;
    }
  }

  load(): void {
    this.exits.clear();
    this.activeExitsCheckpointId = null;
    const errors: string[] = [];

    const spendErr = this.loadSpendRecords();
    if (spendErr) errors.push(spendErr);

    const hasPrimary = fs.existsSync(this.exitsFile);
    const hasBackup = fs.existsSync(this.exitsBackupFile);
    const hasWal = fs.existsSync(this.exitsWalFile);

    if (hasPrimary) {
      let primary: ParsedSnapshot<StoredExit> | null = null;
      try {
        primary = parseExitsSnapshot(this.exitsFile);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Corrupt exits.json";
        this.snapshotCorrupt(this.exitsFile);
        let recovered = false;
        if (hasBackup && hasWal) {
          try {
            const backup = parseExitsSnapshot(this.exitsBackupFile);
            const currentItems = replayExitsWalStrict(backup, this.exitsWalFile, true);
            this.hydrateExits(currentItems);
            this.stripExitsBackupGenesisIfPresent(backup);
            const payload: VersionedExitsFile = {
              schemaVersion: STORE_SCHEMA_VERSION,
              checkpointId: backup.checkpointId ?? undefined,
              sha256: sha256Payload(currentItems),
              exits: currentItems,
            };
            atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
            this.activeExitsCheckpointId = backup.checkpointId;
            recovered = true;
          } catch {
            // Backup/WAL unmatched or corrupt -> remain degraded.
          }
        }
        if (!recovered) {
          errors.push(`Failed to load persisted watch queue (${reason})`);
        }
      }

      // `primary` parsed and passed digest verification. Never quarantine or overwrite valid
      // snapshots if WAL/backup disagree without proving an interrupted compaction.
      if (primary) {
        try {
          if (primary.checkpointId === null) {
            const walRaw = hasWal ? fs.readFileSync(this.exitsWalFile, "utf8").trim() : "";
            if (hasWal && walRaw.length > 0) {
              const firstLine = JSON.parse(walRaw.split(/\r?\n/u)[0]!) as unknown;
              if (isCheckpointHeader(firstLine)) {
                if (!hasBackup) {
                  throw new Error("Migrated exits WAL checkpoint exists without matching backup.");
                }
                const backup = parseExitsSnapshot(this.exitsBackupFile);
                const currentItems = replayExitsWalStrict(backup, this.exitsWalFile, true);
                this.hydrateExits(currentItems);
                this.stripExitsBackupGenesisIfPresent(backup);
                const payload: VersionedExitsFile = {
                  schemaVersion: STORE_SCHEMA_VERSION,
                  checkpointId: backup.checkpointId ?? undefined,
                  sha256: sha256Payload(currentItems),
                  exits: currentItems,
                };
                atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
                this.activeExitsCheckpointId = backup.checkpointId;
              } else {
                const currentItems = replayExitsWalStrict(primary, this.exitsWalFile, false);
                this.hydrateExits(currentItems);
                this.writeExitsCheckpointPair(currentItems);
              }
            } else {
              this.hydrateExits(primary.items);
              this.writeExitsCheckpointPair(primary.items);
            }
          } else if (!hasWal) {
            errors.push(
              "Failed to load persisted watch queue (missing exits WAL for checkpointed primary; cannot prove complete exit queue)",
            );
          } else {
            const walLines = readWalLinesStrict(this.exitsWalFile, "exits");
            const walHeader = walLines[0];
            if (!isCheckpointHeader(walHeader)) {
              errors.push(
                "Failed to load persisted watch queue (exits WAL line 1 is missing a valid checkpoint header)",
              );
            } else {
              const primarySha = sha256Payload(primary.items);
              if (walHeader.checkpointId === primary.checkpointId) {
                if (walLines.length === 1 && primarySha !== walHeader.sha256) {
                  errors.push(
                    "Failed to load persisted watch queue (exits primary digest does not match empty WAL checkpoint header)",
                  );
                } else {
                  const currentItems =
                    walLines.length === 1
                      ? primary.items
                      : replayExitsWalStrict(primary, this.exitsWalFile, false);
                  if (hasBackup) {
                    const backup = parseExitsSnapshot(this.exitsBackupFile);
                    if (backup.checkpointId === primary.checkpointId) {
                      if (sha256Payload(backup.items) !== walHeader.sha256) {
                        errors.push(
                          "Failed to load persisted watch queue (exits backup digest does not match WAL checkpoint sha256)",
                        );
                      } else if (!exitsWalCoversPrimary(backup.items, walLines, primarySha)) {
                        errors.push(
                          "Failed to load persisted watch queue (exits WAL does not cover snapshot recorded in primary; preserving valid snapshots)",
                        );
                      } else {
                        this.hydrateExits(currentItems);
                        this.stripExitsBackupGenesisIfPresent(backup);
                        this.activeExitsCheckpointId = primary.checkpointId;
                      }
                    } else if (sha256Payload(backup.items) === sha256Payload(currentItems)) {
                      // Interrupted writeExitsCheckpointPair Step 1: backup holds exact settled state.
                      this.hydrateExits(currentItems);
                      this.writeExitsCheckpointPair(currentItems);
                    } else {
                      errors.push(
                        `Failed to load persisted watch queue (exits backup checkpoint mismatch: backup=${backup.checkpointId ?? "none"}, primary=${primary.checkpointId}; preserving snapshots)`,
                      );
                    }
                  } else {
                    this.hydrateExits(currentItems);
                    this.writeExitsCheckpointPair(currentItems);
                  }
                }
              } else {
                // walHeader.checkpointId !== primary.checkpointId:
                // Proof 1: interrupted saveExits() compaction (including a repeated crash during
                // recovery after writeExitsCheckpointPair wrote a new backup checkpointId before
                // rotating WAL) -> WAL MUST contain appended snapshot(s) whose final replayed state
                // digest matches primary, and backup (if present) must match either primary's exact
                // payload digest OR walHeader's checkpoint+digest.
                let healed = false;
                if (walLines.length > 1) {
                  const walItems = replayExitsWalStrict(primary, this.exitsWalFile, false);
                  if (sha256Payload(walItems) === primarySha) {
                    let backupConsistent = !hasBackup;
                    if (hasBackup) {
                      const backup = parseExitsSnapshot(this.exitsBackupFile);
                      const backupSha = sha256Payload(backup.items);
                      backupConsistent =
                        backupSha === primarySha ||
                        (backup.checkpointId === walHeader.checkpointId &&
                          backupSha === walHeader.sha256);
                    }
                    if (backupConsistent) {
                      this.hydrateExits(primary.items);
                      this.writeExitsCheckpointPair(primary.items);
                      healed = true;
                    }
                  }
                } else if (hasBackup) {
                  // Proof 2: interrupted writeExitsCheckpointPair() after backup+WAL rotation
                  // before updating primary -> backup matches WAL header AND primary payload digest.
                  const backup = parseExitsSnapshot(this.exitsBackupFile);
                  const backupSha = sha256Payload(backup.items);
                  if (
                    backup.checkpointId === walHeader.checkpointId &&
                    backupSha === walHeader.sha256 &&
                    backupSha === primarySha
                  ) {
                    this.hydrateExits(backup.items);
                    this.stripExitsBackupGenesisIfPresent(backup);
                    const payload: VersionedExitsFile = {
                      schemaVersion: STORE_SCHEMA_VERSION,
                      checkpointId: backup.checkpointId ?? undefined,
                      sha256: backupSha,
                      exits: backup.items,
                    };
                    atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
                    this.activeExitsCheckpointId = backup.checkpointId;
                    healed = true;
                  }
                }

                if (!healed) {
                  errors.push(
                    `Failed to load persisted watch queue (exits WAL checkpoint mismatch: primary=${primary.checkpointId}, wal=${walHeader.checkpointId}; cannot prove interrupted compaction; preserving valid snapshots)`,
                  );
                }
              }
            }
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : "Exits WAL/backup verification failed";
          this.exits.clear();
          this.activeExitsCheckpointId = null;
          errors.push(`Failed to load persisted watch queue (${reason})`);
        }
      }
    } else if (hasBackup || hasWal) {
      if (hasBackup && !hasWal && isEmptyGenesisBackup(this.exitsBackupFile, "exits")) {
        // Process was abruptly killed during empty-store genesis bootstrap before any WAL
        // or exit ever existed; remove orphaned empty genesis backup cleanly.
        fs.rmSync(this.exitsBackupFile, { force: true });
        try {
          fsyncDirectorySync(this.dataDir);
        } catch {
          // Best-effort dir fsync.
        }
      } else if (!hasBackup || !hasWal) {
        errors.push(
          "Failed to recover missing watch queue (incomplete backup/WAL pair; cannot prove current exit state)",
        );
      } else {
        try {
          const backup = parseExitsSnapshot(this.exitsBackupFile);
          const currentItems = replayExitsWalStrict(backup, this.exitsWalFile, true);
          this.hydrateExits(currentItems);
          this.stripExitsBackupGenesisIfPresent(backup);
          const payload: VersionedExitsFile = {
            schemaVersion: STORE_SCHEMA_VERSION,
            checkpointId: backup.checkpointId ?? undefined,
            sha256: sha256Payload(currentItems),
            exits: currentItems,
          };
          atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
          this.activeExitsCheckpointId = backup.checkpointId;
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
   * Ensures a checkpoint-bound backup+WAL pair exists, journals the new snapshot to the
   * WAL with fsync before touching primary, then syncs primary, backup, and the new
   * matching WAL checkpoint header.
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

    // Ensure an initial checkpoint-bound backup+WAL exists before appending snapshot
    if (
      !this.activeExitsCheckpointId ||
      !fs.existsSync(this.exitsBackupFile) ||
      !fs.existsSync(this.exitsWalFile)
    ) {
      const wasEmptyStore =
        !fs.existsSync(this.exitsFile) &&
        !fs.existsSync(this.exitsBackupFile) &&
        !fs.existsSync(this.exitsWalFile);
      const genesisId = newCheckpointId();
      const genesisSha = sha256Payload([]);
      atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, {
        schemaVersion: STORE_SCHEMA_VERSION,
        checkpointId: genesisId,
        sha256: genesisSha,
        ...(wasEmptyStore ? { genesis: GENESIS_PRE_WAL_MARKER } : {}),
        exits: [],
      } satisfies VersionedExitsFile);
      try {
        atomicWriteWalCheckpointSync(this.dataDir, this.exitsWalFile, genesisId, genesisSha);
      } catch (err) {
        // On a brand-new empty store, remove orphaned genesis backup so restart stays healthy.
        if (wasEmptyStore) {
          try {
            fs.rmSync(this.exitsBackupFile, { force: true });
            fsyncDirectorySync(this.dataDir);
          } catch {
            // Best-effort cleanup; original write error still propagates.
          }
        }
        throw err;
      }
      // Clear `genesis` marker immediately once the matching WAL exists — BEFORE appending any exit!
      if (wasEmptyStore) {
        atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, {
          schemaVersion: STORE_SCHEMA_VERSION,
          checkpointId: genesisId,
          sha256: genesisSha,
          exits: [],
        } satisfies VersionedExitsFile);
      }
      this.activeExitsCheckpointId = genesisId;
    } else {
      this.stripExitsBackupGenesisIfPresent();
    }

    const toPersist = [...watching, ...keptTerminal];

    // 1. Durable WAL commit point: journal latest snapshot with fsync BEFORE mutating
    //    pruned map entries or touching primary/backup. If this throws, nothing was committed.
    appendLineSync(this.dataDir, this.exitsWalFile, {
      op: "snapshot",
      ts: Date.now(),
      exits: toPersist,
    } satisfies ExitsWalLine);

    const prunedKeys: string[] = [];
    for (const old of prunedTerminal) {
      const oldKey = exitStoreKey(old.bundle.signer, old.ticketHex);
      this.exits.delete(oldKey);
      prunedKeys.push(oldKey);
    }

    // 2. Checkpoint compaction (primary, backup, WAL rotation). Because Step 1 already
    //    durably committed `toPersist` to the fsynced WAL (so restarts WILL replay it),
    //    a checkpoint rename failure degrades the store (503 on health & future writes)
    //    without throwing a false rollback that contradicts durable WAL state.
    try {
      const nextCheckpointId = newCheckpointId();
      const nextSha = sha256Payload(toPersist);
      const payload: VersionedExitsFile = {
        schemaVersion: STORE_SCHEMA_VERSION,
        checkpointId: nextCheckpointId,
        sha256: nextSha,
        exits: toPersist,
      };
      atomicWriteJsonSync(this.dataDir, this.exitsFile, payload);
      atomicWriteJsonSync(this.dataDir, this.exitsBackupFile, payload);

      // 3. Atomically rotate WAL to the matching new checkpoint header (never 0 bytes!)
      atomicWriteWalCheckpointSync(this.dataDir, this.exitsWalFile, nextCheckpointId, nextSha);
      this.activeExitsCheckpointId = nextCheckpointId;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Checkpoint compaction failed";
      this.markDegraded(`Checkpoint compaction failed after WAL commit (${reason})`);
    }
    return prunedKeys;
  }

  pruneSpendRecords(now = Date.now()): bigint {
    const cutoff = now - this.spendWindowMs;
    this.lastSpendPruneCutoffTs = cutoff;
    this.spendRecords = this.spendRecords.filter((r) => r.ts > cutoff);
    let total = 0n;
    for (const r of this.spendRecords) {
      total += BigInt(r.stroops);
    }
    return total;
  }

  getDailySpentForSigner(signer: string, now = Date.now()): bigint {
    this.pruneSpendRecords(now);
    let total = 0n;
    for (const r of this.spendRecords) {
      if (r.signer === signer) {
        total += BigInt(r.stroops);
      }
    }
    return total;
  }

  reserveSpend(stroops: bigint, signer?: string, now = Date.now()): string {
    this.pruneSpendRecords(now);
    this.ensureSpendWalInitialized();
    const id = `${now}-${crypto.randomBytes(6).toString("hex")}`;
    // 1. Append fsynced WAL entry first so crash or primary corruption never loses the reservation
    appendLineSync(this.dataDir, this.spendWalFile, {
      op: "reserve",
      id,
      ts: now,
      stroops: stroops.toString(),
      ...(signer ? { signer } : {}),
    } satisfies SpendWalLine);
    this.spendWalLineCount += 1;
    // 2. Update in-memory list and primary snapshot (keeping .bak pinned to WAL Line 1 checkpoint)
    this.spendRecords.push({
      id,
      ts: now,
      stroops: stroops.toString(),
      status: "reserved",
      ...(signer ? { signer } : {}),
    });
    this.writePrimarySpendSnapshot();
    return id;
  }

  releaseSpend(id: string, now = Date.now()): void {
    this.ensureSpendWalInitialized();
    appendLineSync(this.dataDir, this.spendWalFile, {
      op: "release",
      id,
      ts: now,
    } satisfies SpendWalLine);
    this.spendWalLineCount += 1;
    this.spendRecords = this.spendRecords.filter((r) => r.id !== id);
    this.pruneSpendRecords(now);
    this.writePrimarySpendSnapshot();
    this.compactWalIfQuiet();
  }

  reconcileSpend(id: string, actualMaxFeeStroops: bigint, now = Date.now()): void {
    this.ensureSpendWalInitialized();
    appendLineSync(this.dataDir, this.spendWalFile, {
      op: "reconcile",
      id,
      ts: now,
      stroops: actualMaxFeeStroops.toString(),
    } satisfies SpendWalLine);
    this.spendWalLineCount += 1;
    const rec = this.spendRecords.find((r) => r.id === id);
    if (rec) {
      rec.stroops = actualMaxFeeStroops.toString();
      rec.status = "reconciled";
    }
    this.pruneSpendRecords(now);
    this.writePrimarySpendSnapshot();
    this.compactWalIfQuiet();
  }

  /**
   * Compact the spend WAL once no reservations are pending by atomically advancing
   * primary, backup, and the WAL checkpoint header to a fresh matching checkpointId.
   */
  private compactWalIfQuiet() {
    const hasPending = this.spendRecords.some((r) => r.status === "reserved");
    if (hasPending) return;
    this.writeSpendCheckpointPair(this.spendRecords);
  }
}
