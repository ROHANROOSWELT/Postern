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

describe("RelayerStore persistence, schema validation, and WAL spend durability", () => {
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

  it("persists versioned schema v1 exits and rejects invalid state or malformed bundles", async () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });
    const item = await makeStoredExit("11".repeat(32));
    store.exits.set(exitStoreKey(item.bundle.signer, item.ticketHex), item);
    store.saveExits();

    const disk = JSON.parse(fs.readFileSync(path.join(dir, "exits.json"), "utf8")) as {
      schemaVersion: number;
      exits: unknown[];
    };
    expect(disk.schemaVersion).toBe(STORE_SCHEMA_VERSION);
    expect(disk.exits).toHaveLength(1);

    // Reload cleanly
    const reloaded = new RelayerStore({ dataDir: dir });
    reloaded.load();
    expect(reloaded.getStateLoadError()).toBeNull();
    expect(reloaded.exits.size).toBe(1);

    // Invalid state enum must fail strict validation (no backup present -> degraded)
    fs.rmSync(path.join(dir, "exits.json.bak"), { force: true });
    const badState = structuredClone(disk);
    (badState.exits[0] as Record<string, unknown>).state = "bogus_state";
    fs.writeFileSync(path.join(dir, "exits.json"), JSON.stringify(badState), "utf8");
    const badReload = new RelayerStore({ dataDir: dir });
    badReload.load();
    expect(badReload.getStateLoadError()).toMatch(/invalid state/i);

    // Malformed bundle terms (nonnumeric minGain) must fail strict validation
    const badTerms = structuredClone(disk);
    ((badTerms.exits[0] as { bundle: { terms: { minGain: string } } }).bundle.terms.minGain) = "abc";
    fs.writeFileSync(path.join(dir, "exits.json"), JSON.stringify(badTerms), "utf8");
    const badTermsReload = new RelayerStore({ dataDir: dir });
    badTermsReload.load();
    expect(badTermsReload.getStateLoadError()).toMatch(/invalid bundle terms/i);
  });

  it("preserves the newest pending spend reservation via WAL even if spend-budget.json is corrupted", () => {
    const dir = mkDir();
    const store = new RelayerStore({ dataDir: dir });

    // Record a reconciled first spend so spend-budget.json.bak exists with only r1
    const r1 = store.reserveSpend(100_000n);
    store.reconcileSpend(r1, 50_000n);

    // Now reserve r2 (210k) and simulate primary spend-budget.json corruption before r2 settles
    const r2 = store.reserveSpend(210_000n);
    expect(r2).toBeTruthy();
    fs.writeFileSync(path.join(dir, "spend-budget.json"), "{corrupted-primary", "utf8");

    // Fresh store after restart must recover from .bak + WAL replay with BOTH r1 (50k) and r2 (210k)!
    const restarted = new RelayerStore({ dataDir: dir });
    restarted.load();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.pruneSpendRecords()).toBe(260_000n);
  });
});
