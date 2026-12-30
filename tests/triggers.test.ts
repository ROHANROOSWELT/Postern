import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, Networks, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { buildExit, inspectBundleOffline, signExit } from "../src/sdk/index.js";
import type { SignedExitBundle, TryLandResult } from "../src/sdk/types.js";
import { createRelayerApp, type RelayerAppOptions } from "../src/server/relayer-http.js";
import {
  PoolDangerMonitor,
  PosternLedgerWatcher,
  judgePrice,
  type PoolDangerReport,
  type PricePoint,
} from "../src/watcher/index.js";

const POSTERN_ID = "CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH";
const POOL_ID = "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT";
const TOKEN_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const HOLDING: PoolDangerReport = { fired: false, blind: false, reason: "Holding" };
const FIRED: PoolDangerReport = { fired: true, blind: false, reason: "Oracle price moved" };

const points = (...prices: number[]): PricePoint[] =>
  prices.map((p, i) => ({ price: BigInt(p), timestamp: 1000 + i * 300 }));
const at = (price: number, timestamp = 2200): PricePoint => ({ price: BigInt(price), timestamp });

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function heldBundle(ticketByte: string): Promise<SignedExitBundle> {
  const signer = Keypair.random();
  const bundle = await signExit(
    buildExit({
      posternId: POSTERN_ID,
      signer: signer.publicKey(),
      target: POOL_ID,
      func: "withdraw",
      args: [Address.fromString(signer.publicKey()).toScVal(), nativeToScVal(100n, { type: "i128" })],
      terms: {
        token: TOKEN_ID,
        minGain: 99n,
        cashBelow: null,
        code: "11".repeat(32),
        validUntil: 6_510_000,
        ticket: ticketByte.repeat(32),
      },
    }),
    signer,
  );
  return { ...bundle, holdUntil: "pool-danger" };
}

const landed = (): TryLandResult =>
  ({ status: "landed", txHash: "ab".repeat(32), ledger: 6_500_001, gain: 99n }) as TryLandResult;

async function startRelayer(overrides: Partial<RelayerAppOptions>, dataDir?: string) {
  const dir = dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "postern-trigger-test-"));
  let ledger = 6_500_000;
  const app = createRelayerApp({
    dataDir: dir,
    relayerPublicKey: Keypair.random().publicKey(),
    getLatestLedger: async () => (ledger += 1),
    readPoolCash: async () => 1_000_000n,
    landCooldownMs: 0,
    executeLand: async () => landed(),
    ...overrides,
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    if (!dataDir) fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const post = async (route: string, body: unknown) => {
    const res = await fetch(`${base}${route}`, { method: "POST", body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, post, dir };
}

describe("judgePrice", () => {
  it("fires on a jump in either direction and only beyond the threshold", () => {
    const past = points(100, 101, 99, 100);
    expect(judgePrice(past, at(10_000), 2200).kind).toBe("jump");
    expect(judgePrice(past, at(50), 2200).kind).toBe("jump");
    expect(judgePrice(past, at(125), 2200).kind).toBe("normal");
    expect(judgePrice(past, at(126), 2200).kind).toBe("jump");
  });

  it("never fires on missing, zero, stale or future prices, or before enough samples", () => {
    const past = points(100, 100, 100);
    expect(judgePrice(past, null, 2200).kind).toBe("missing");
    expect(judgePrice(past, at(0), 2200).kind).toBe("missing");
    expect(judgePrice(past, at(10_000), 2200 + 901).kind).toBe("stale");
    expect(judgePrice(past, at(10_000, 5000), 2200).kind).toBe("stale");
    expect(judgePrice(points(100, 100), at(10_000), 2200).kind).toBe("warming-up");
  });

  it("is not blinded by one earlier outlier", () => {
    expect(judgePrice(points(100, 100, 9_000, 100, 100), at(10_000, 2500), 2500).kind).toBe("jump");
    expect(judgePrice(points(100, 100, 9_000, 100, 100), at(101, 2500), 2500).kind).toBe("normal");
  });
});

describe("PoolDangerMonitor", () => {
  const monitorFor = (status: number, next: () => PricePoint | null, history?: PricePoint[]) =>
    new PoolDangerMonitor({
      readPool: async () => ({ status, oracle: "O", assets: ["A"] }),
      readPrice: async () => next(),
      ...(history ? { readHistory: async () => history } : {}),
    });

  it("counts one oracle update once, however often it is polled", async () => {
    let latest = at(100, 1000);
    const monitor = monitorFor(1, () => latest);
    for (let i = 0; i < 10; i += 1) await monitor.check("P", 1000 + i);
    latest = at(10_000, 1300);
    const report = await monitor.check("P", 1300);
    expect(report).toMatchObject({ fired: false, blind: true });
  });

  it("starts ready when the oracle offers history", async () => {
    const report = await monitorFor(0, () => at(10_000), points(100, 100, 100)).check("P", 2200);
    expect(report.fired).toBe(true);
  });

  it("fires when the pool leaves Active, and throws when the pool cannot be read", async () => {
    for (const status of [2, 3, 4, 5, 6]) {
      expect((await monitorFor(status, () => null).check("P", 1000)).fired).toBe(true);
    }
    const broken = new PoolDangerMonitor({
      readPool: async () => Promise.reject(new Error("rpc down")),
      readPrice: async () => null,
    });
    await expect(broken.check("P")).rejects.toThrow("rpc down");
  });

  it("treats a failing oracle as no signal", async () => {
    const monitor = new PoolDangerMonitor({
      readPool: async () => ({ status: 1, oracle: "O", assets: ["A"] }),
      readPrice: async () => Promise.reject(new Error("no price")),
    });
    expect(await monitor.check("P")).toMatchObject({ fired: false, blind: true });
  });
});

describe("Relayer holds exits until pool danger", () => {
  it("holds through polls and manual /land, then sends once the trigger fires", async () => {
    let report = HOLDING;
    const executeLand = vi.fn(async () => landed());
    const { app, post } = await startRelayer({ executeLand, checkPoolDanger: async () => report });
    const bundle = await heldBundle("a1");
    expect(inspectBundleOffline(bundle).signatureVerified).toBe(true);

    const first = await post("/api/exits", { bundle });
    expect(first.body.exit).toMatchObject({ state: "watching", trigger: { status: "holding" } });
    await app.pollOnce();
    await post(`/api/exits/${"a1".repeat(32)}/land`, {});
    const { holdUntil: _stripped, ...withoutHold } = bundle;
    await post("/api/exits", { bundle: withoutHold });
    expect(executeLand).not.toHaveBeenCalled();

    report = FIRED;
    await app.pollOnce();
    expect(executeLand).toHaveBeenCalledTimes(1);
    expect([...app.exits.values()][0]).toMatchObject({ state: "landed", triggerReason: FIRED.reason });
  });

  it("stays released after the price recovers, and across a restart", async () => {
    let report = FIRED;
    const retry: TryLandResult = {
      status: "preflight_rejected",
      retryable: true,
      reason: "Pool cash below floor",
    } as TryLandResult;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-trigger-restart-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const first = await startRelayer({ executeLand: async () => retry, checkPoolDanger: async () => report }, dir);
    await first.post("/api/exits", { bundle: await heldBundle("a2") });

    report = HOLDING;
    const second = await startRelayer({ checkPoolDanger: async () => report }, dir);
    second.app.loadExits();
    await second.app.pollOnce();
    expect([...second.app.exits.values()][0]!.state).toBe("landed");
  });

  it("does not release when the pool becomes unreadable, and says so", async () => {
    let down = false;
    const executeLand = vi.fn(async () => landed());
    const { app, post } = await startRelayer({
      executeLand,
      checkPoolDanger: async () => (down ? Promise.reject(new Error("rpc")) : HOLDING),
    });
    await post("/api/exits", { bundle: await heldBundle("a3") });
    down = true;
    await app.pollOnce();
    expect(executeLand).not.toHaveBeenCalled();
    expect([...app.exits.values()][0]!.triggerReason).toContain("unreadable");
  });

  it("refuses holds it cannot watch and unknown hold values", async () => {
    const none = await startRelayer({});
    expect((await none.post("/api/exits", { bundle: await heldBundle("a4") })).status).toBe(400);
    const noOracle = await startRelayer({ checkPoolDanger: async () => Promise.reject(new Error("x")) });
    expect((await noOracle.post("/api/exits", { bundle: await heldBundle("a5") })).status).toBe(400);
    const odd = { ...(await heldBundle("a6")), holdUntil: "full-moon" };
    expect((await noOracle.post("/api/exits", { bundle: odd })).body.error).toContain("holdUntil");
  });

  it("reads a pool once per ledger however many exits are held on it", async () => {
    const checkPoolDanger = vi.fn(async () => HOLDING);
    const { app, post } = await startRelayer({ checkPoolDanger });
    for (const t of ["b1", "b2", "b3"]) await post("/api/exits", { bundle: await heldBundle(t) });
    checkPoolDanger.mockClear();
    await app.pollOnce();
    expect(checkPoolDanger).toHaveBeenCalledTimes(1);
  });

  it("still expires a held exit", async () => {
    let ledger = 6_500_000;
    const { app, post } = await startRelayer({
      getLatestLedger: async () => ledger,
      checkPoolDanger: async () => HOLDING,
    });
    await post("/api/exits", { bundle: await heldBundle("b4") });
    ledger = 6_510_001;
    await app.pollOnce();
    expect([...app.exits.values()][0]!.state).toBe("expired");
  });
});

describe("relayer admission", () => {
  it("retries a failed preflight once, then refuses with 503 and stores nothing", async () => {
    let calls = 0;
    const flaky = await startRelayer({
      checkPoolDanger: async () => HOLDING,
      preflightExit: async () => {
        calls += 1;
        if (calls === 1) throw new Error("empty RPC reply");
        return { status: "ready" };
      },
    });
    const ok = await flaky.post("/api/exits", { bundle: await heldBundle("d1") });
    expect([ok.status, calls]).toEqual([200, 2]);

    const down = await startRelayer({
      checkPoolDanger: async () => HOLDING,
      preflightExit: async () => {
        throw new Error("empty RPC reply");
      },
    });
    const refused = await down.post("/api/exits", { bundle: await heldBundle("d2") });
    expect(refused.status).toBe(503);
    expect(down.app.exits.size).toBe(0);
  });
});

describe("CLI watcher and replay", () => {
  it("refuses a held exit without a danger monitor", async () => {
    const watcher = new PosternLedgerWatcher({
      server: new rpc.Server("https://example.invalid"),
      feePayer: Keypair.random(),
    });
    const bundle = await heldBundle("c1");
    expect(bundle.networkPassphrase).toBe(Networks.TESTNET);
    expect(() => watcher.addBundle(bundle)).toThrow("dangerMonitor");
  });

  it("replays the real YieldBlox data in time with no false alarm", () => {
    const out = execFileSync("npx", ["tsx", "src/cli/replay-yieldblox.ts"], { encoding: "utf8" });
    expect(out).toContain("threshold 25% (default): 0 false alarms, poisoned update caught");
    expect(out).toContain("Lead time: 6 min 47 s");
    expect(out).toContain("RESULT: IN TIME");
  });
});
