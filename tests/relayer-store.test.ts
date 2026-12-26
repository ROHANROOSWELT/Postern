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

describe("RelayerStore persistence, cryptographic validation, WAL fail-closed & process restart", () => {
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
      exits: TrackedExitItem[];
    };
    expect(disk.schemaVersion).toBe(STORE_SCHEMA_VERSION);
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

  it("recovers spend from backup+intact WAL, fails closed on damaged WAL, and recovers missing primary from backup", () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });

    // Record a reconciled first spend (50k) so spend-budget.json.bak exists with r1
    const r1 = store.reserveSpend(100_000n);
    store.reconcileSpend(r1, 50_000n);

    // Reserve r2 (210k) -> total 260k across primary + WAL
    const r2 = store.reserveSpend(210_000n);
    expect(r2).toBeTruthy();

    // Case A: Corrupt primary + INTACT WAL -> recovers full 260,000 stroops cleanly
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupted-primary", "utf8");
    const intactRec = new RelayerStore({ dataDir: dir });
    intactRec.load();
    expect(intactRec.getStateLoadError()).toBeNull();
    expect(intactRec.pruneSpendRecords()).toBe(260_000n);

    // Case B: Missing primary + existing backup + intact WAL -> recovers full 260,000 stroops
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    const missingPrimaryRec = new RelayerStore({ dataDir: dir });
    missingPrimaryRec.load();
    expect(missingPrimaryRec.getStateLoadError()).toBeNull();
    expect(missingPrimaryRec.pruneSpendRecords()).toBe(260_000n);

    // Case B2: Missing primary + missing WAL (stale .bak alone) -> MUST fail closed (degraded)!
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.wal.jsonl"), { force: true });
    const staleBakOnlyRec = new RelayerStore({ dataDir: dir });
    staleBakOnlyRec.load();
    expect(staleBakOnlyRec.getStateLoadError()).toMatch(/incomplete backup\/WAL/i);

    // Case C: Corrupt primary + DAMAGED WAL -> MUST fail closed (degraded, never silently drop to 50k!)
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupted-primary", "utf8");
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), "{truncated-corrupt-wal\n", "utf8");
    const damagedWalRec = new RelayerStore({ dataDir: dir });
    damagedWalRec.load();
    expect(damagedWalRec.getStateLoadError()).toMatch(/Corrupt spend WAL/i);

    // Case D: fsyncDirectorySync propagates genuine filesystem errors (e.g. ENOENT) instead of swallowing them
    expect(() => fsyncDirectorySync(path.join(dir, "does-not-exist-subdir"))).toThrow();
  });

  it("requires complete backup+WAL for exit queue recovery and fails closed on stale exits.json.bak alone", async () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });
    const item = await makeStoredExit("22".repeat(32));
    store.exits.set(exitStoreKey(item.bundle.signer, item.ticketHex), item);
    store.saveExits();

    // Missing primary + intact .bak + intact WAL -> recovers 1 exit cleanly
    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    const okRec = new RelayerStore({ dataDir: dir });
    okRec.load();
    expect(okRec.getStateLoadError()).toBeNull();
    expect(okRec.exits.size).toBe(1);

    // Missing primary + missing WAL (stale .bak alone) -> MUST fail closed!
    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    fs.rmSync(path.join(dir, "exits.wal.jsonl"), { force: true });
    const staleExitsRec = new RelayerStore({ dataDir: dir });
    staleExitsRec.load();
    expect(staleExitsRec.getStateLoadError()).toMatch(/incomplete backup\/WAL/i);
  });

  it("recovers pending reservations and fail-closed state across a real separate Node child process", () => {
    const dir = mkDir();
    const tsxBin = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    const storeUrl = path.resolve(process.cwd(), "src/server/relayer-store.ts");

    const script1 = path.join(dir, "proc1.mts");
    const script2 = path.join(dir, "proc2.mts");
    fs.writeFileSync(
      script1,
      `
import { RelayerStore } from ${JSON.stringify(storeUrl)};
const s = new RelayerStore({ dataDir: ${JSON.stringify(dir)} });
const id1 = s.reserveSpend(100000n);
s.reconcileSpend(id1, 50000n);
s.reserveSpend(210000n);
`,
      "utf8",
    );
    fs.writeFileSync(
      script2,
      `
import { RelayerStore } from ${JSON.stringify(storeUrl)};
const s = new RelayerStore({ dataDir: ${JSON.stringify(dir)} });
s.load();
console.log(JSON.stringify({ err: s.getStateLoadError(), spent: s.pruneSpendRecords().toString() }));
`,
      "utf8",
    );

    // Process 1: reserve 100k -> reconcile 50k -> reserve 210k -> exit while 210k pending
    execFileSync(tsxBin, [script1], { cwd: process.cwd(), encoding: "utf8" });

    // Corrupt primary on disk before Process 2 starts (WAL stays intact)
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupt-before-restart", "utf8");

    // Process 2: separate OS process loads store and must report exact 260000n & null error
    const out = execFileSync(tsxBin, [script2], { cwd: process.cwd(), encoding: "utf8" }).trim();
    const parsed = JSON.parse(out) as { err: string | null; spent: string };
    expect(parsed.err).toBeNull();
    expect(parsed.spent).toBe("260000");

    // Process 3: corrupt BOTH primary AND WAL -> separate OS process MUST report degraded error
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupt-again", "utf8");
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), "{bad-wal-line\n", "utf8");
    const out3 = execFileSync(tsxBin, [script2], { cwd: process.cwd(), encoding: "utf8" }).trim();
    const parsed3 = JSON.parse(out3) as { err: string | null; spent: string };
    expect(parsed3.err).toMatch(/Corrupt spend WAL/i);

    // Process 4: missing primary AND missing WAL (stale .bak alone) -> separate OS process MUST degrade
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.wal.jsonl"), { force: true });
    const out4 = execFileSync(tsxBin, [script2], { cwd: process.cwd(), encoding: "utf8" }).trim();
    const parsed4 = JSON.parse(out4) as { err: string | null; spent: string };
    expect(parsed4.err).toMatch(/incomplete backup\/WAL/i);
  });
});
