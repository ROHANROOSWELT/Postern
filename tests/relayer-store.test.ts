import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  POSTERN_TESTNET_CONTRACT_ID,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildFixtureExit,
  signExit,
} from "../src/index.js";
import {
  RelayerStore,
  STORE_SCHEMA_VERSION,
  exitStoreKey,
  fsyncDirectorySync,
  type DirSyncFs,
} from "../src/server/relayer-store.js";
import type { TrackedExitItem } from "../src/server/relayer-engine.js";

const SAMPLE_POOL = "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT";
const SAMPLE_CODE = "ab".repeat(32);

async function makeStoredExit(ticketHex: string): Promise<TrackedExitItem> {
  const signer = Keypair.random();
  const built = buildFixtureExit({
    posternId: POSTERN_TESTNET_CONTRACT_ID,
    poolId: SAMPLE_POOL,
    signer: signer.publicKey(),
    token: TESTNET_NATIVE_XLM_SAC_ID,
    amount: 100_0000000n,
    minGain: 99_0000000n,
    cashBelow: null,
    code: SAMPLE_CODE,
    validUntil: 6_510_000,
    ticket: ticketHex,
  });
  const bundle = await signExit(built, signer);
  return {
    ticketHex,
    bundle,
    state: "watching",
    addedAt: Date.now(),
    updatedAt: Date.now(),
    attempts: 0,
  };
}

function makeErrno(code: string): NodeJS.ErrnoException {
  const err = new Error(`Simulated ${code}`) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

describe("RelayerStore checkpoint-bound backup+WAL recovery, Linux fsync & child-process restarts", () => {
  const dirs: string[] = [];

  function mkDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-store-test-"));
    dirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("persists versioned schema v1 exits and rejects invalid state, malformed terms, or tampered auth XDR", async () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });
    const item = await makeStoredExit("11".repeat(32));
    store.exits.set(exitStoreKey(item.bundle.signer, item.ticketHex), item);
    store.saveExits();

    const disk = JSON.parse(fs.readFileSync(path.join(dir, "exits.json"), "utf8")) as {
      schemaVersion: number;
      checkpointId: string;
      sha256: string;
      exits: TrackedExitItem[];
    };
    expect(disk.schemaVersion).toBe(STORE_SCHEMA_VERSION);
    expect(disk.checkpointId).toBeTruthy();
    expect(disk.sha256).toHaveLength(64);
    expect(disk.exits).toHaveLength(1);

    // Reload cleanly
    const reloaded = new RelayerStore({ dataDir: dir });
    reloaded.load();
    expect(reloaded.getStateLoadError()).toBeNull();
    expect(reloaded.exits.size).toBe(1);

    // Remove backup so corrupt primary forces degraded state
    fs.rmSync(path.join(dir, "exits.json.bak"), { force: true });

    // 1. Invalid state enum -> degraded
    const badState = structuredClone(disk);
    (badState.exits[0] as unknown as Record<string, unknown>).state = "bogus_state";
    fs.writeFileSync(path.join(dir, "exits.json"), JSON.stringify(badState), "utf8");
    const badReload = new RelayerStore({ dataDir: dir });
    badReload.load();
    expect(badReload.getStateLoadError()).toMatch(/invalid state/i);

    // 2. Nonnumeric minGain -> degraded
    const badTerms = structuredClone(disk);
    badTerms.exits[0]!.bundle.terms.minGain = "abc";
    fs.writeFileSync(path.join(dir, "exits.json"), JSON.stringify(badTerms), "utf8");
    const badTermsReload = new RelayerStore({ dataDir: dir });
    badTermsReload.load();
    expect(badTermsReload.getStateLoadError()).toMatch(/invalid bundle terms/i);

    // 3. Structurally valid minGain tampered to disagree with signed authEntryXdr -> rejected cryptographically!
    const tamperedFloor = structuredClone(disk);
    tamperedFloor.exits[0]!.bundle.terms.minGain = "1";
    fs.writeFileSync(path.join(dir, "exits.json"), JSON.stringify(tamperedFloor), "utf8");
    const tamperedReload = new RelayerStore({ dataDir: dir });
    tamperedReload.load();
    expect(tamperedReload.getStateLoadError()).toMatch(/tampered authorization/i);
  });

  it("verifies backup+WAL checkpoint match, rejects zero-byte WAL or mismatched backup, and narrows Linux dir fsync errors", () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });

    // 1. Reconcile r1 (50k) -> compacts to checkpoint A
    const r1 = store.reserveSpend(100_000n);
    store.reconcileSpend(r1, 50_000n);
    const staleBakContent = fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8");

    // 2. Reserve r2 (210k) -> .bak stays at checkpoint A, WAL starts at checkpoint A + reserve(210k)
    store.reserveSpend(210_000n);

    // Case A: Corrupt primary + matching checkpoint A (.bak + WAL) -> recovers full 260,000 stroops
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupted-primary", "utf8");
    const intactRec = new RelayerStore({ dataDir: dir });
    intactRec.load();
    expect(intactRec.getStateLoadError()).toBeNull();
    expect(intactRec.pruneSpendRecords()).toBe(260_000n);

    // Case B: Missing primary + stale .bak + zero-byte WAL -> MUST fail closed (never silently drop to 50k!)
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.writeFileSync(path.join(dir, "spend-budget.json.bak"), staleBakContent, "utf8");
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), "", "utf8");
    const zeroWalRec = new RelayerStore({ dataDir: dir });
    zeroWalRec.load();
    expect(zeroWalRec.getStateLoadError()).toMatch(/WAL is empty/i);

    // Case C: Missing primary + stale .bak (checkpoint A) + WAL with different checkpoint B -> MUST fail closed!
    const fakeCheckpointB = JSON.stringify({
      op: "checkpoint",
      checkpointId: "ff".repeat(16),
      sha256: "00".repeat(32),
      ts: Date.now(),
    });
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), `${fakeCheckpointB}\n`, "utf8");
    const mismatchedRec = new RelayerStore({ dataDir: dir });
    mismatchedRec.load();
    expect(mismatchedRec.getStateLoadError()).toMatch(/checkpoint mismatch/i);

    // Case D: fsyncDirectorySync on Linux propagates EIO, EPERM, and EBADF; only ignores EINVAL/ENOTSUP on fsync
    for (const code of ["EIO", "EPERM", "EBADF"]) {
      const failingFs: DirSyncFs = {
        openSync: () => 42,
        fsyncSync: () => {
          throw makeErrno(code);
        },
        closeSync: () => {},
      };
      expect(() => fsyncDirectorySync(dir, "linux", failingFs)).toThrow(code);
    }
    const failingOpenFs: DirSyncFs = {
      openSync: () => {
        throw makeErrno("EPERM");
      },
      fsyncSync: () => {},
      closeSync: () => {},
    };
    expect(() => fsyncDirectorySync(dir, "linux", failingOpenFs)).toThrow("EPERM");

    const unsupportedFs: DirSyncFs = {
      openSync: () => 42,
      fsyncSync: () => {
        throw makeErrno("EINVAL");
      },
      closeSync: () => {},
    };
    expect(() => fsyncDirectorySync(dir, "linux", unsupportedFs)).not.toThrow();
  });

  it("rejects stale exits.json.bak + zero-byte/mismatched WAL and recovers valid compacted pairs across real child processes", async () => {
    const dir = mkDir();
    const tsxBin = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    const storeUrl = path.resolve(process.cwd(), "src/server/relayer-store.ts");

    // Seed 1 valid exit + 1 reconciled 50k spend + 1 pending 210k reservation in Process 1
    const exitItem = await makeStoredExit("22".repeat(32));
    const seedExitPath = path.join(dir, "seed-exit.json");
    fs.writeFileSync(seedExitPath, JSON.stringify(exitItem), "utf8");

    const procInit = path.join(dir, "proc-init.mts");
    const procLoad = path.join(dir, "proc-load.mts");
    fs.writeFileSync(
      procInit,
      `
import fs from "node:fs";
import { RelayerStore, exitStoreKey } from ${JSON.stringify(storeUrl)};
const item = JSON.parse(fs.readFileSync(${JSON.stringify(seedExitPath)}, "utf8"));
const s = new RelayerStore({ dataDir: ${JSON.stringify(dir)} });
s.exits.set(exitStoreKey(item.bundle.signer, item.ticketHex), item);
s.saveExits();
const id1 = s.reserveSpend(100000n);
s.reconcileSpend(id1, 50000n);
s.reserveSpend(210000n);
`,
      "utf8",
    );
    fs.writeFileSync(
      procLoad,
      `
import { RelayerStore } from ${JSON.stringify(storeUrl)};
const s = new RelayerStore({ dataDir: ${JSON.stringify(dir)} });
s.load();
console.log(JSON.stringify({
  err: s.getStateLoadError(),
  exits: s.exits.size,
  spent: s.pruneSpendRecords().toString(),
}));
`,
      "utf8",
    );

    execFileSync(tsxBin, [procInit], { cwd: process.cwd(), encoding: "utf8" });

    // 1. Valid compacted exits pair + valid uncompacted spend pair with BOTH primaries removed -> full recovery!
    const savedExitsBak = fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8");
    const savedExitsWal = fs.readFileSync(path.join(dir, "exits.wal.jsonl"), "utf8");
    const savedSpendBak = fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8");
    const savedSpendWal = fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8");

    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });

    const outOk = JSON.parse(
      execFileSync(tsxBin, [procLoad], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { err: string | null; exits: number; spent: string };
    expect(outOk.err).toBeNull();
    expect(outOk.exits).toBe(1);
    expect(outOk.spent).toBe("260000");

    // 2. Missing exits.json + stale empty .bak + 0-byte WAL -> separate OS process MUST degrade!
    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({ schemaVersion: 1, checkpointId: "aa".repeat(16), exits: [] }),
      "utf8",
    );
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), "", "utf8");

    const outZeroExitsWal = JSON.parse(
      execFileSync(tsxBin, [procLoad], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { err: string | null; exits: number; spent: string };
    expect(outZeroExitsWal.err).toMatch(/exits WAL is empty/i);

    // 3. Missing exits.json + stale empty .bak (checkpoint A) + real compacted WAL (checkpoint B) -> MUST degrade!
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), savedExitsWal, "utf8");
    const outMismatchedExits = JSON.parse(
      execFileSync(tsxBin, [procLoad], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { err: string | null; exits: number; spent: string };
    expect(outMismatchedExits.err).toMatch(/checkpoint mismatch/i);

    // Restore valid exits pair, then test missing spend-budget.json + mismatched spend .bak/WAL -> MUST degrade!
    fs.writeFileSync(path.join(dir, "exits.json.bak"), savedExitsBak, "utf8");
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), savedExitsWal, "utf8");
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.writeFileSync(path.join(dir, "spend-budget.json.bak"), savedSpendBak, "utf8");
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), "", "utf8");

    const outZeroSpendWal = JSON.parse(
      execFileSync(tsxBin, [procLoad], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { err: string | null; exits: number; spent: string };
    expect(outZeroSpendWal.err).toMatch(/spend WAL is empty/i);

    // Restore spend WAL and confirm clean recovery again
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), savedSpendWal, "utf8");
    const outRestored = JSON.parse(
      execFileSync(tsxBin, [procLoad], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { err: string | null; exits: number; spent: string };
    expect(outRestored.err).toBeNull();
    expect(outRestored.exits).toBe(1);
    expect(outRestored.spent).toBe("260000");
  }, 20_000);

  it("serves HTTP 503 on /health in a child process for unmatched backup/WAL and HTTP 200 for a valid compacted pair", async () => {
    const dir = mkDir();
    const tsxBin = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    const httpUrl = path.resolve(process.cwd(), "src/server/relayer-http.ts");
    const storeUrl = path.resolve(process.cwd(), "src/server/relayer-store.ts");

    const exitItem = await makeStoredExit("33".repeat(32));
    const store = new RelayerStore({ dataDir: dir });
    store.exits.set(exitStoreKey(exitItem.bundle.signer, exitItem.ticketHex), exitItem);
    store.saveExits();
    const id1 = store.reserveSpend(100_000n);
    store.reconcileSpend(id1, 50_000n); // compacts both primary, .bak, and WAL checkpoint

    const probeScript = path.join(dir, "http-probe.mts");
    const relayerPub = Keypair.random().publicKey();
    fs.writeFileSync(
      probeScript,
      `
import type { AddressInfo } from "node:net";
import { createRelayerApp } from ${JSON.stringify(httpUrl)};
const app = createRelayerApp({
  dataDir: ${JSON.stringify(dir)},
  relayerPublicKey: ${JSON.stringify(relayerPub)},
  getLatestLedger: async () => 6500000,
  readPoolCash: async () => 0n,
  executeLand: async () => { throw new Error("unused"); },
});
app.loadExits();
await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
const port = (app.server.address() as AddressInfo).port;
const res = await fetch(\`http://127.0.0.1:\${port}/health\`);
const body = await res.json();
app.server.close();
console.log(JSON.stringify({ status: res.status, ok: body.ok, degraded: body.degraded, spent: body.dailySpendStroops, watched: body.watchedCount }));
`,
      "utf8",
    );
    void storeUrl;

    // 1. Remove both primaries; valid compacted .bak + WAL pairs must serve HTTP 200 with full state
    const validSpendWal = fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8");
    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });

    const okProbe = JSON.parse(
      execFileSync(tsxBin, [probeScript], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean; degraded: boolean; spent: string; watched: number };
    expect(okProbe.status).toBe(200);
    expect(okProbe.ok).toBe(true);
    expect(okProbe.degraded).toBe(false);
    expect(okProbe.spent).toBe("50000");
    expect(okProbe.watched).toBe(1);

    // 2. Remove primary and corrupt WAL with mismatched checkpoint -> child process HTTP /health MUST serve 503!
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.writeFileSync(
      path.join(dir, "spend-budget.wal.jsonl"),
      `${JSON.stringify({ op: "checkpoint", checkpointId: "99".repeat(16), sha256: "00".repeat(32), ts: Date.now() })}\n`,
      "utf8",
    );
    const badProbe = JSON.parse(
      execFileSync(tsxBin, [probeScript], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean; degraded: boolean };
    expect(badProbe.status).toBe(503);
    expect(badProbe.ok).toBe(false);
    expect(badProbe.degraded).toBe(true);

    // Restore valid WAL for cleanliness
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), validSpendWal, "utf8");
  }, 20_000);

  it("resumes legacy migration cleanly across interruptions at every step for both spend and exit stores while preserving 503 for unmatched recovery", async () => {
    const dir = mkDir();
    const tsxBin = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    const httpUrl = path.resolve(process.cwd(), "src/server/relayer-http.ts");
    const relayerPub = Keypair.random().publicKey();

    const exitItem = await makeStoredExit("44".repeat(32));
    const legacyExits = JSON.stringify({ schemaVersion: 1, exits: [exitItem] }, null, 2);
    const legacySpend = JSON.stringify(
      {
        schemaVersion: 1,
        records: [{ id: "leg-1", ts: Date.now(), stroops: "50000", status: "reconciled" }],
      },
      null,
      2,
    );

    const probeScript = path.join(dir, "legacy-probe.mts");
    fs.writeFileSync(
      probeScript,
      `
import type { AddressInfo } from "node:net";
import { createRelayerApp } from ${JSON.stringify(httpUrl)};
const app = createRelayerApp({
  dataDir: ${JSON.stringify(dir)},
  relayerPublicKey: ${JSON.stringify(relayerPub)},
  getLatestLedger: async () => 6500000,
  readPoolCash: async () => 0n,
  executeLand: async () => { throw new Error("unused"); },
});
app.loadExits();
await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
const port = (app.server.address() as AddressInfo).port;
const res = await fetch(\`http://127.0.0.1:\${port}/health\`);
const body = await res.json();
app.server.close();
console.log(JSON.stringify({ status: res.status, ok: body.ok, spent: body.dailySpendStroops, watched: body.watchedCount }));
`,
      "utf8",
    );

    // Interruption 1: crashed right after Step 1 (new checkpointed .bak written, WAL still 0-byte, primary still legacy)
    fs.writeFileSync(path.join(dir, "exits.json"), legacyExits, "utf8");
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({ schemaVersion: 1, checkpointId: "aa".repeat(16), exits: [exitItem] }),
      "utf8",
    );
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), "", "utf8");

    fs.writeFileSync(path.join(dir, "spend-budget.json"), legacySpend, "utf8");
    fs.writeFileSync(
      path.join(dir, "spend-budget.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: "bb".repeat(16),
        records: [{ id: "leg-1", ts: Date.now(), stroops: "50000", status: "reconciled" }],
      }),
      "utf8",
    );
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), "", "utf8");

    const afterStep1 = JSON.parse(
      execFileSync(tsxBin, [probeScript], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean; spent: string; watched: number };
    expect(afterStep1.status).toBe(200);
    expect(afterStep1.ok).toBe(true);
    expect(afterStep1.spent).toBe("50000");
    expect(afterStep1.watched).toBe(1);

    // Interruption 2 (POPULATED legacy WAL): primary had 1 exit / 50k spend, while legacy WAL had a 2nd exit / +25k spend;
    // process completed backup + WAL checkpoint with FULL state (2 exits / 75k spend) and crashed right before replacing primary!
    const exitItem2 = await makeStoredExit("55".repeat(32));
    const popDir = mkDir();
    const popProbe = path.join(popDir, "pop-probe.mts");
    fs.writeFileSync(
      popProbe,
      `
import type { AddressInfo } from "node:net";
import { createRelayerApp } from ${JSON.stringify(httpUrl)};
const app = createRelayerApp({
  dataDir: ${JSON.stringify(popDir)},
  relayerPublicKey: ${JSON.stringify(relayerPub)},
  getLatestLedger: async () => 6500000,
  readPoolCash: async () => 0n,
  executeLand: async () => { throw new Error("unused"); },
});
app.loadExits();
await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
const port = (app.server.address() as AddressInfo).port;
const res = await fetch(\`http://127.0.0.1:\${port}/health\`);
const body = await res.json();
app.server.close();
console.log(JSON.stringify({ status: res.status, ok: body.ok, spent: body.dailySpendStroops, watched: body.watchedCount }));
`,
      "utf8",
    );

    // First run uninterrupted migration from populated legacy WAL -> creates full backup + WAL checkpoint (2 exits, 75k spend)
    fs.writeFileSync(path.join(popDir, "exits.json"), legacyExits, "utf8");
    fs.writeFileSync(
      path.join(popDir, "exits.wal.jsonl"),
      `${JSON.stringify({ op: "snapshot", ts: Date.now(), exits: [exitItem, exitItem2] })}\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(popDir, "spend-budget.json"), legacySpend, "utf8");
    fs.writeFileSync(
      path.join(popDir, "spend-budget.wal.jsonl"),
      `${JSON.stringify({ op: "reserve", id: "leg-2", ts: Date.now(), stroops: "25000" })}\n`,
      "utf8",
    );
    const fullPop = JSON.parse(
      execFileSync(tsxBin, [popProbe], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean; spent: string; watched: number };
    expect(fullPop.status).toBe(200);
    expect(fullPop.spent).toBe("75000");
    expect(fullPop.watched).toBe(2);

    // Now simulate crash right after WAL checkpoint rename (before primary rename) by restoring ONLY legacy primaries!
    fs.writeFileSync(path.join(popDir, "exits.json"), legacyExits, "utf8");
    fs.writeFileSync(path.join(popDir, "spend-budget.json"), legacySpend, "utf8");

    const afterStep2 = JSON.parse(
      execFileSync(tsxBin, [popProbe], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean; spent: string; watched: number };
    expect(afterStep2.status).toBe(200);
    expect(afterStep2.ok).toBe(true);
    expect(afterStep2.spent).toBe("75000"); // MUST NOT drop to 50000!
    expect(afterStep2.watched).toBe(2);     // MUST NOT drop to 1!

    // Verify primaries now hold matching checkpointId & full state, and unmatched backup/WAL still returns 503
    const migratedExits = JSON.parse(fs.readFileSync(path.join(popDir, "exits.json"), "utf8")) as {
      checkpointId?: string;
    };
    const migratedSpend = JSON.parse(fs.readFileSync(path.join(popDir, "spend-budget.json"), "utf8")) as {
      checkpointId?: string;
    };
    expect(migratedExits.checkpointId).toBeTruthy();
    expect(migratedSpend.checkpointId).toBeTruthy();

    fs.rmSync(path.join(popDir, "exits.json"), { force: true });
    fs.writeFileSync(path.join(popDir, "exits.wal.jsonl"), "", "utf8");
    const unmatched = JSON.parse(
      execFileSync(tsxBin, [popProbe], { cwd: process.cwd(), encoding: "utf8" }).trim(),
    ) as { status: number; ok: boolean };
    expect(unmatched.status).toBe(503);
    expect(unmatched.ok).toBe(false);
  }, 20_000);
});
