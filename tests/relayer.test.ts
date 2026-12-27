import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { BLEND_V2_1_TESTNET_POOL_ID } from "../src/adapters/blend.js";
import { DEMO_POOL_WASM_HASH } from "../src/demo-network.js";
import {
  buildExit,
  buildExitHostFunction,
  prepareExitTransaction,
  signExit,
  tryLand,
} from "../src/sdk/index.js";
import type { SignedExitBundle, TryLandResult } from "../src/sdk/types.js";
import { createRelayerApp, type RelayerApp } from "../src/server/relayer-http.js";
import { GENESIS_PRE_WAL_MARKER, RelayerStore } from "../src/server/relayer-store.js";
import { runDeduplicatedLedgerTick } from "../src/server/relayer-engine.js";
import vercelProxyHandler from "../api/relayer.js";

const POSTERN_ID = "CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH";
const OTHER_POSTERN_ID = "CDYP4O2PM4GH57BZM3VELK44GIUWL2UFXBKSYIGTB62EDH3YX622MLBQ";
const POOL_ID = "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT";
const TOKEN_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const CODE_HEX = "11".repeat(32);

async function makeSignedBundle(
  signer: Keypair,
  ticketHex: string,
  validUntil = 6_510_000,
  extra: { posternId?: string; adapter?: string; relayerTip?: bigint } = {},
): Promise<SignedExitBundle> {
  const built = buildExit({
    posternId: extra.posternId ?? POSTERN_ID,
    signer: signer.publicKey(),
    target: POOL_ID,
    func: "withdraw",
    adapter: extra.adapter ?? "blend-v2.1",
    args: [
      Address.fromString(signer.publicKey()).toScVal(),
      nativeToScVal(100_0000000n, { type: "i128" }),
    ],
    terms: {
      token: TOKEN_ID,
      minGain: 99_0000000n,
      cashBelow: null,
      code: CODE_HEX,
      validUntil,
      ticket: ticketHex,
    },
    relayerTip: extra.relayerTip,
  });
  return signExit(built, signer);
}

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startTestRelayer(
  overrides: Partial<Parameters<typeof createRelayerApp>[0]> = {},
): Promise<{ app: RelayerApp; baseUrl: string; dataDir: string }> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-relayer-test-"));
  const relayerKp = Keypair.random();
  const app = createRelayerApp({
    dataDir,
    relayerPublicKey: relayerKp.publicKey(),
    getLatestLedger: async () => 6_500_000,
    readPoolCash: async () => 0n,
    executeLand: async (): Promise<TryLandResult> => ({
      status: "preflight_rejected",
      retryable: true,
      contractErrorCode: 10,
      errorName: "GainBelowFloor",
      reason: "Pool cash below floor",
    }),
    ...overrides,
  });

  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const addr = app.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  cleanups.push(async () => {
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  return { app, baseUrl, dataDir };
}

describe("Relayer HTTP hardening", () => {
  it("enforces bounded active queue, rejects new exits with 503 when full, and persists every accepted active exit without dropping", async () => {
    const signerA = Keypair.random();
    const signerB = Keypair.random();
    const { app, baseUrl, dataDir } = await startTestRelayer({
      maxWatchingExits: 2,
      maxWatchingPerSigner: 5,
      maxCompletedHistory: 1,
    });

    const b1 = await makeSignedBundle(signerA, "aa".repeat(32));
    const b2 = await makeSignedBundle(signerB, "bb".repeat(32));
    const b3 = await makeSignedBundle(signerB, "cc".repeat(32));

    const r1 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b1 }),
    });
    expect(r1.status).toBe(200);

    const r2 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b2 }),
    });
    expect(r2.status).toBe(200);

    // Queue is full (2/2 watching): reject 3rd with 503 and preserve active exits
    const r3 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b3 }),
    });
    expect(r3.status).toBe(503);
    const body3 = (await r3.json()) as { ok: boolean; error: string };
    expect(body3.ok).toBe(false);
    expect(body3.error).toMatch(/queue is full/i);

    // Verify both accepted active exits are persisted on disk (schemaVersion: 1) and survive reload
    const disk = JSON.parse(
      fs.readFileSync(path.join(dataDir, "exits.json"), "utf8"),
    ) as { schemaVersion: number; exits: Array<{ ticketHex: string; state: string }> };
    expect(disk.schemaVersion).toBe(1);
    expect(disk.exits.filter((x) => x.state === "watching")).toHaveLength(2);
    expect(disk.exits.map((x) => x.ticketHex).sort()).toEqual([
      "aa".repeat(32),
      "bb".repeat(32),
    ]);

    app.loadExits();
    expect(app.exits.size).toBe(2);
  });

  it("rate-limits direct requests and ignores spoofed X-Forwarded-For when untrusted", async () => {
    const { baseUrl } = await startTestRelayer({
      trustProxy: false,
      rateLimitMaxReads: 2,
      rateLimitWindowMs: 60_000,
    });

    const r1 = await fetch(`${baseUrl}/health`, {
      headers: { "X-Forwarded-For": "1.1.1.1" },
    });
    const r2 = await fetch(`${baseUrl}/health`, {
      headers: { "X-Forwarded-For": "2.2.2.2" },
    });
    // Even with a different spoofed X-Forwarded-For, direct client hits 429 on 3rd request
    const r3 = await fetch(`${baseUrl}/health`, {
      headers: { "X-Forwarded-For": "3.3.3.3" },
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  it("rate-limits per real client IP behind the Vercel proxy without cross-blocking different users", async () => {
    const proxySecret = "test-vercel-proxy-secret-999";
    const { baseUrl } = await startTestRelayer({
      trustProxy: false,
      proxySecret,
      rateLimitMaxReads: 2,
      rateLimitWindowMs: 60_000,
    });

    const prevUrl = process.env.POSTERN_RELAYER_URL;
    const prevSecret = process.env.POSTERN_PROXY_SECRET;
    process.env.POSTERN_RELAYER_URL = baseUrl;
    process.env.POSTERN_PROXY_SECRET = proxySecret;
    cleanups.push(() => {
      if (prevUrl === undefined) delete process.env.POSTERN_RELAYER_URL;
      else process.env.POSTERN_RELAYER_URL = prevUrl;
      if (prevSecret === undefined) delete process.env.POSTERN_PROXY_SECRET;
      else process.env.POSTERN_PROXY_SECRET = prevSecret;
    });

    async function callVercelProxy(clientIp: string) {
      let statusCode = 200;
      const headers: Record<string, string> = {};
      let body = "";
      const fakeReq = {
        method: "GET",
        headers: {
          "x-real-ip": clientIp,
          "x-forwarded-for": `192.0.2.99, ${clientIp}`,
        },
        query: { path: "health" },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as IncomingMessage & { query: Record<string, string> };
      const fakeRes = {
        set statusCode(v: number) {
          statusCode = v;
        },
        get statusCode() {
          return statusCode;
        },
        setHeader(k: string, v: string) {
          headers[k.toLowerCase()] = String(v);
        },
        end(chunk?: string) {
          if (chunk) body += chunk;
        },
      } as unknown as ServerResponse;

      await vercelProxyHandler(fakeReq, fakeRes);
      return { statusCode, headers, body };
    }

    // User A makes 3 requests -> 3rd gets 429 with Retry-After forwarded
    expect((await callVercelProxy("203.0.113.10")).statusCode).toBe(200);
    expect((await callVercelProxy("203.0.113.10")).statusCode).toBe(200);
    const blockedA = await callVercelProxy("203.0.113.10");
    expect(blockedA.statusCode).toBe(429);
    expect(Number(blockedA.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // User B behind the exact same Vercel proxy is unaffected -> 200
    expect((await callVercelProxy("198.51.100.42")).statusCode).toBe(200);
  });

  it("rejects POST /api/exits/:ticket/land when bundle ticket does not match the URL ticket", async () => {
    const signer = Keypair.random();
    const { baseUrl } = await startTestRelayer();
    const ticketInUrl = "11".repeat(32);
    const ticketInBundle = "22".repeat(32);
    const bundle = await makeSignedBundle(signer, ticketInBundle);

    const res = await fetch(`${baseUrl}/api/exits/${ticketInUrl}/land`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/does not match URL ticket/i);
  });

  it("prevents one signer's ticket from blocking another signer using the exact same ticketHex", async () => {
    const signerA = Keypair.random();
    const signerB = Keypair.random();
    const sharedTicket = "deadbeef".repeat(8);

    const { baseUrl } = await startTestRelayer({
      executeLand: async (bundle): Promise<TryLandResult> => {
        if (bundle.signer === signerB.publicKey()) {
          return {
            status: "landed",
            txHash: "99".repeat(32),
            ledger: 6_500_005,
            gain: 100_0000000n,
            feePayer: Keypair.random().publicKey(),
            authEntryXdr: bundle.authEntryXdr,
            envelopeXdr: "",
            resultXdr: "",
            resultMetaXdr: "",
          };
        }
        return {
          status: "preflight_rejected",
          retryable: true,
          contractErrorCode: 10,
          errorName: "GainBelowFloor",
          reason: "Waiting",
        };
      },
    });

    const bundleA = await makeSignedBundle(signerA, sharedTicket);
    const bundleB = await makeSignedBundle(signerB, sharedTicket);

    // Signer A registers sharedTicket first
    const rA = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bundleA }),
    });
    expect(rA.status).toBe(200);
    const dataA = (await rA.json()) as { ok: boolean; exit: { signer: string; state: string } };
    expect(dataA.exit.signer).toBe(signerA.publicKey());
    expect(dataA.exit.state).toBe("watching");

    // Signer B registers the EXACT SAME ticketHex — must NOT be blocked by Signer A!
    const rB = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bundleB }),
    });
    expect(rB.status).toBe(200);
    const dataB = (await rB.json()) as { ok: boolean; exit: { signer: string; state: string } };
    expect(dataB.exit.signer).toBe(signerB.publicKey());
    expect(dataB.exit.state).toBe("landed");

    // Ambiguous GET without ?signer= returns 409; scoped ?signer= returns each signer's own state
    const ambig = await fetch(`${baseUrl}/api/exits/${sharedTicket}`);
    expect(ambig.status).toBe(409);

    const getA = await fetch(
      `${baseUrl}/api/exits/${sharedTicket}?signer=${encodeURIComponent(signerA.publicKey())}`,
    );
    expect(getA.status).toBe(200);
    expect(((await getA.json()) as { exit: { state: string } }).exit.state).toBe("watching");

    const getB = await fetch(
      `${baseUrl}/api/exits/${sharedTicket}?signer=${encodeURIComponent(signerB.publicKey())}`,
    );
    expect(getB.status).toBe(200);
    expect(((await getB.json()) as { exit: { state: string } }).exit.state).toBe("landed");
  });

  it("pins allowedPosternId, caps validUntil to 24h, enforces maxOnChainFailures=3, and locks down direct /api/* when requireProxySecret=true", async () => {
    const signer = Keypair.random();
    const proxySecret = "locked-secret-abc";
    let failCount = 0;

    const { app, baseUrl } = await startTestRelayer({
      allowedPosternId: POSTERN_ID,
      maxExpiryLedgers: 17_280,
      maxOnChainFailures: 3,
      proxySecret,
      requireProxySecret: true,
      executeLand: async (bundle): Promise<TryLandResult> => {
        failCount += 1;
        return {
          status: "failed_onchain",
          txHash: "fa".repeat(32),
          ledger: 6_500_000 + failCount,
          error: "Simulated race revert",
          feePayer: Keypair.random().publicKey(),
          authEntryXdr: bundle.authEntryXdr,
          envelopeXdr: "",
          resultXdr: "",
          resultMetaXdr: "",
        };
      },
    });

    const authHeaders = {
      "Content-Type": "application/json",
      "X-Postern-Proxy-Secret": proxySecret,
      "X-Real-IP": "203.0.113.55",
    };

    // 1. Direct /api/exits without proxy secret is rejected with 403
    const validBundle = await makeSignedBundle(signer, "33".repeat(32), 6_510_000);
    const directRes = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: validBundle }),
    });
    expect(directRes.status).toBe(403);

    // 2. Wrong Postern contract ID rejected with 400
    const badContractBundle = await makeSignedBundle(signer, "44".repeat(32), 6_510_000, {
      posternId: OTHER_POSTERN_ID,
    });
    const badContractRes = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ bundle: badContractBundle }),
    });
    expect(badContractRes.status).toBe(400);

    // 3. 6-month expiry exceeding 17,280-ledger cap rejected with 400
    const longExpiryBundle = await makeSignedBundle(signer, "55".repeat(32), 9_500_000);
    const longExpiryRes = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ bundle: longExpiryBundle }),
    });
    expect(longExpiryRes.status).toBe(400);

    // 4. Valid bundle hits 3 consecutive failed_onchain attempts and transitions to refused
    const okRes = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ bundle: validBundle }),
    });
    expect(okRes.status).toBe(200);
    const item = Array.from(app.exits.values())[0]!;
    expect(item.onChainFailures).toBe(1);
    expect(item.state).toBe("watching");

    await app.attemptExit(item);
    expect(item.onChainFailures).toBe(2);
    expect(item.state).toBe("watching");

    await app.attemptExit(item);
    expect(item.onChainFailures).toBe(3);
    expect(item.state).toBe("refused");
  });

  it("does NOT starve Wait-mode SEP-56 vaults when vault idle token balance is 0", async () => {
    const signer = Keypair.random();
    const sep56Bundle = await makeSignedBundle(signer, "66".repeat(32), 6_510_000, {
      adapter: "sep-56",
    });
    const blendBundle = await makeSignedBundle(signer, "77".repeat(32), 6_510_000, {
      adapter: "blend-v2.1",
    });

    const dispatched: string[] = [];
    const stats = await runDeduplicatedLedgerTick({
      ledger: 6_500_005,
      items: [
        {
          ticketHex: sep56Bundle.terms.ticketHex,
          bundle: sep56Bundle,
          state: "watching",
          addedAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 0,
        },
        {
          ticketHex: blendBundle.terms.ticketHex,
          bundle: blendBundle,
          state: "watching",
          addedAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 0,
        },
      ],
      readPoolCash: async () => 0n,
      onActionable: async (item) => {
        dispatched.push(item.bundle.adapter ?? "unknown");
      },
    });

    // Direct Blend pool at 0 cash is skipped; SEP-56 yield vault is still simulated/dispatched!
    expect(dispatched).toEqual(["sep-56"]);
    expect(stats.skippedByCashCache).toBe(1);
    expect(stats.actionableCandidates).toBe(1);
  });

  it("does NOT skip a ledger tick when GET /health runs after ledger advance (separate cursors)", async () => {
    const signer = Keypair.random();
    let currentLedger = 6_500_000;
    let poolCash = 0n;
    const { app, baseUrl } = await startTestRelayer({
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => poolCash,
      executeLand: async (bundle): Promise<TryLandResult> => {
        if (poolCash >= 100_0000000n) {
          return {
            status: "landed",
            txHash: "aa".repeat(32),
            ledger: currentLedger,
            gain: 100_0000000n,
            feePayer: Keypair.random().publicKey(),
            authEntryXdr: bundle.authEntryXdr,
            envelopeXdr: "",
            resultXdr: "",
            resultMetaXdr: "",
          };
        }
        return {
          status: "preflight_rejected",
          retryable: true,
          contractErrorCode: 10,
          errorName: "GainBelowFloor",
          reason: "Waiting",
        };
      },
    });

    const bundle = await makeSignedBundle(signer, "88".repeat(32), 6_510_000);
    const reg = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    expect(reg.status).toBe(200);
    expect(Array.from(app.exits.values())[0]!.attempts).toBe(1);

    // Advance ledger & restore cash, then hit /health BEFORE pollOnce()
    currentLedger = 6_500_001;
    poolCash = 500_0000000n;
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(app.getLatestLedgerCached()).toBe(6_500_001);
    expect(app.getLastProcessedLedger()).toBe(0);

    // pollOnce() must STILL evaluate ledger 6_500_001 and land the exit!
    await app.pollOnce();
    expect(app.getLastProcessedLedger()).toBe(6_500_001);
    const tracked = Array.from(app.exits.values())[0]!;
    expect(tracked.attempts).toBe(2);
    expect(tracked.state).toBe("landed");
  });

  it("serializes fee-payer submissions and enforces durable daily aggregate spend budget", async () => {
    const signer = Keypair.random();
    let activeNow = 0;
    let maxConcurrent = 0;

    const { app, baseUrl } = await startTestRelayer({
      maxDailySpendStroops: 400_000n,
      estimatedSpendPerTxStroops: 200_000n,
      executeLand: async (bundle): Promise<TryLandResult> => {
        activeNow += 1;
        maxConcurrent = Math.max(maxConcurrent, activeNow);
        await new Promise((r) => setTimeout(r, 40));
        activeNow -= 1;
        return {
          status: "landed",
          txHash: "bb".repeat(32),
          ledger: 6_500_002,
          gain: 100_0000000n,
          feePayer: Keypair.random().publicKey(),
          authEntryXdr: bundle.authEntryXdr,
          envelopeXdr: "",
          resultXdr: "",
          resultMetaXdr: "",
        };
      },
    });

    const b1 = await makeSignedBundle(signer, "a1".repeat(32), 6_510_000);
    const b2 = await makeSignedBundle(signer, "a2".repeat(32), 6_510_000);
    const b3 = await makeSignedBundle(signer, "a3".repeat(32), 6_510_000);

    // Fire b1 and b2 concurrently — fee-payer mutex must keep maxConcurrent === 1
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: b1 }),
      }),
      fetch(`${baseUrl}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: b2 }),
      }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(maxConcurrent).toBe(1);
    expect(app.getDailySpentStroops()).toBe(400_000n);

    // Third ticket exceeds daily 400k stroops cap -> stays watching without spending gas
    const r3 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b3 }),
    });
    expect(r3.status).toBe(200);
    const data3 = (await r3.json()) as { exit: { state: string; lastReason: string } };
    expect(data3.exit.state).toBe("watching");
    expect(data3.exit.lastReason).toMatch(/daily sponsorship budget/i);
  });

  it("returns 503 on /health for corrupt exits.json, [{}], or corrupt spend-budget.json, and recovers cleanly when valid backup exists", async () => {
    const signer = Keypair.random();
    const { app, baseUrl, dataDir } = await startTestRelayer();

    // 1. Malformed array element [{}] must fail validation -> 503 degraded
    fs.writeFileSync(path.join(dataDir, "exits.json"), "[{}]", "utf8");
    app.loadExits();
    expect(app.getStateLoadError()).toMatch(/malformed exit entry/i);
    expect((await fetch(`${baseUrl}/health`)).status).toBe(503);

    // 2. Corrupt exits.json with NO backup -> 503 degraded + .corrupt snapshot
    fs.writeFileSync(path.join(dataDir, "exits.json"), "{corrupt-json", "utf8");
    app.loadExits();
    expect(app.getStateLoadError()).toMatch(/Failed to load persisted watch queue/i);
    expect(fs.readdirSync(dataDir).some((f) => f.startsWith("exits.json.corrupt."))).toBe(true);
    const healthDegraded = await fetch(`${baseUrl}/health`);
    expect(healthDegraded.status).toBe(503);

    // 3. Valid exits.json.bak enables automatic atomic recovery and restores 200 healthy
    fs.rmSync(path.join(dataDir, "exits.json"), { force: true });
    app.loadExits();
    const validBundle = await makeSignedBundle(signer, "e1".repeat(32), 6_510_000);
    await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: validBundle }),
    });
    // Force a second save so exits.json.bak is populated with valid JSON
    app.saveExits();
    fs.writeFileSync(path.join(dataDir, "exits.json"), "{corrupt-after-backup", "utf8");
    app.loadExits();
    expect(app.getStateLoadError()).toBeNull();
    expect(app.exits.size).toBe(1);
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);

    // 4. Corrupt spend-budget.json with no backup -> 503 degraded (never silently resets to 0)
    fs.rmSync(path.join(dataDir, "spend-budget.json.bak"), { force: true });
    fs.writeFileSync(path.join(dataDir, "spend-budget.json"), "{bad-spend", "utf8");
    app.loadExits();
    expect(app.getStateLoadError()).toMatch(/Failed to load persisted spend budget/i);
    expect((await fetch(`${baseUrl}/health`)).status).toBe(503);
  });

  it("returns 409 on conflicting same-ticket auth, enforces unified retry cooldown, and rejects >32KiB bodies at Vercel proxy", async () => {
    const signer = Keypair.random();
    const sharedTicket = "c1".repeat(32);
    const { baseUrl } = await startTestRelayer({
      landCooldownMs: 5_000,
    });

    const b1 = await makeSignedBundle(signer, sharedTicket, 6_510_000);
    // Different validUntil produces a different signed authEntryXdr for the SAME (signer, ticket)
    const bConflict = await makeSignedBundle(signer, sharedTicket, 6_510_100);

    const r1 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b1 }),
    });
    expect(r1.status).toBe(200);

    // Same signer + same ticket + different authEntryXdr -> 409 Conflict
    const rConflict = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bConflict }),
    });
    expect(rConflict.status).toBe(409);

    // Immediate retry with identical bundle via /land -> 429 unified cooldown
    const rCooldown = await fetch(`${baseUrl}/api/exits/${sharedTicket}/land`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b1 }),
    });
    expect(rCooldown.status).toBe(429);

    // Vercel proxy rejects > 32 KiB payload with 413 before forwarding to Azure
    const prevUrl = process.env.POSTERN_RELAYER_URL;
    process.env.POSTERN_RELAYER_URL = baseUrl;
    cleanups.push(() => {
      if (prevUrl === undefined) delete process.env.POSTERN_RELAYER_URL;
      else process.env.POSTERN_RELAYER_URL = prevUrl;
    });

    let proxyStatus = 200;
    const hugeBody = "x".repeat(40 * 1024);
    const fakeReq = {
      method: "POST",
      headers: {},
      query: { path: "api/exits" },
      body: hugeBody,
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as IncomingMessage & { query: Record<string, string> };
    const fakeRes = {
      set statusCode(v: number) {
        proxyStatus = v;
      },
      get statusCode() {
        return proxyStatus;
      },
      setHeader() {},
      end() {},
    } as unknown as ServerResponse;

    await vercelProxyHandler(fakeReq, fakeRes);
    expect(proxyStatus).toBe(413);
  });

  it("reserves max fee durably before send, reconciles against a real Stellar envelope fee, persists pending reservations across restart, and fails closed when degraded", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const realEnvelopeXdr = new TransactionBuilder(
      new Account(feePayer.publicKey(), "100"),
      {
        fee: "74321",
        networkPassphrase: Networks.TESTNET,
      },
    )
      .addOperation(Operation.bumpSequence({ bumpTo: "101" }))
      .setTimeout(30)
      .build()
      .toXDR();

    let mode: "preflight" | "land" | "throw" = "preflight";
    let sawReservationDuringSend = false;
    let sendCount = 0;
    let spendFileRef = "";
    let currentLedger = 6_500_000;

    const { app, baseUrl, dataDir } = await startTestRelayer({
      gitSha: "deadbeef",
      maxDailySpendStroops: 300_000n,
      maxFeePerTxStroops: 210_000n,
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => 500_0000000n,
      executeLand: async (bundle): Promise<TryLandResult> => {
        sendCount += 1;
        const disk = JSON.parse(fs.readFileSync(spendFileRef, "utf8")) as {
          schemaVersion: number;
          records: Array<{ status: string; stroops: string }>;
        };
        sawReservationDuringSend =
          disk.schemaVersion === 1 &&
          disk.records.some((r) => r.status === "reserved" && r.stroops === "210000");

        if (mode === "throw") {
          throw new Error("Simulated RPC timeout after broadcast");
        }
        if (mode === "land") {
          return {
            status: "landed",
            txHash: "cc".repeat(32),
            ledger: currentLedger,
            gain: 100_0000000n,
            feePayer: feePayer.publicKey(),
            authEntryXdr: bundle.authEntryXdr,
            envelopeXdr: realEnvelopeXdr,
            resultXdr: "",
            resultMetaXdr: "",
          };
        }
        return {
          status: "preflight_rejected",
          retryable: true,
          contractErrorCode: 10,
          errorName: "GainBelowFloor",
          reason: "Waiting for cash",
        };
      },
    });
    spendFileRef = path.join(dataDir, "spend-budget.json");

    // 0. Health reports gitSha for verifiable deployed provenance
    const health0 = (await (await fetch(`${baseUrl}/health`)).json()) as {
      gitSha: string | null;
    };
    expect(health0.gitSha).toBe("deadbeef");

    // 1. Preflight rejection -> pre-send reservation written to disk, then released back to 0
    const b1 = await makeSignedBundle(signer, "f1".repeat(32), 6_510_000);
    const r1 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b1 }),
    });
    expect(r1.status).toBe(200);
    expect(sawReservationDuringSend).toBe(true);
    expect(app.getDailySpentStroops()).toBe(0n);

    // 2. Real envelope landing -> reconciles reservation from 210,000 down to exact tx.fee 74,321
    mode = "land";
    const bLand = await makeSignedBundle(signer, "f0".repeat(32), 6_510_000);
    const rLand = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bLand }),
    });
    expect(rLand.status).toBe(200);
    expect(app.getDailySpentStroops()).toBe(74_321n);

    // 3. Ambiguous RPC throw -> 210,000 reservation is conservatively retained on disk
    mode = "throw";
    const b2 = await makeSignedBundle(signer, "f2".repeat(32), 6_510_000);
    const r2 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: b2 }),
    });
    expect(r2.status).toBe(200);
    expect(app.getDailySpentStroops()).toBe(74_321n + 210_000n);

    // 4. Process restart with a pending reservation preserves full 284,321 stroops on fresh instance
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      maxDailySpendStroops: 300_000n,
      maxFeePerTxStroops: 210_000n,
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => 500_0000000n,
      executeLand: async () => {
        throw new Error("should not be called");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.getDailySpentStroops()).toBe(284_321n);

    // 5. Degraded accounting MUST fail closed for ALREADY-QUEUED watching exits on BOTH pollOnce() AND /land!
    fs.rmSync(path.join(dataDir, "spend-budget.json.bak"), { force: true });
    fs.rmSync(path.join(dataDir, "spend-budget.wal.jsonl"), { force: true });
    fs.writeFileSync(spendFileRef, "{corrupt-while-queued", "utf8");
    app.loadExits();
    expect(app.getStateLoadError()).toMatch(/spend budget/i);
    expect(app.exits.size).toBeGreaterThan(0); // b1 & b2 remain watching in queue

    const sendsBeforeDegraded = sendCount;
    currentLedger += 1;
    await app.pollOnce();
    expect(sendCount).toBe(sendsBeforeDegraded); // poller refused to submit while degraded!

    const rLandDegraded = await fetch(`${baseUrl}/api/exits/${b1.terms.ticketHex}/land`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signer: signer.publicKey() }),
    });
    expect(rLandDegraded.status).toBe(503);
    expect(sendCount).toBe(sendsBeforeDegraded); // manual /land refused to submit while degraded!
  });

  it("enforces target/Wasm allowlist, per-signer daily spend sub-cap, and non-blocking read-only preflights", async () => {
    const signerA = Keypair.random();
    const signerB = Keypair.random();
    const order: string[] = [];

    const { baseUrl } = await startTestRelayer({
      allowedTargetIds: [BLEND_V2_1_TESTNET_POOL_ID],
      allowedTargetWasmHashes: [DEMO_POOL_WASM_HASH],
      maxDailySpendStroops: 1_000_000n,
      maxDailySpendPerSignerStroops: 250_000n,
      maxFeePerTxStroops: 200_000n,
      preflightExit: async (bundle) => {
        if (bundle.terms.ticketHex === "d1".repeat(32)) {
          // Slow failing preflight (160ms) — must NOT block fast concurrent exit!
          await new Promise((r) => setTimeout(r, 160));
          order.push("slow-preflight-done");
          return {
            status: "preflight_rejected",
            retryable: true,
            contractErrorCode: 10,
            errorName: "GainBelowFloor",
            reason: "Waiting for cash",
          };
        }
        return { status: "ready" };
      },
      executeLand: async (bundle): Promise<TryLandResult> => {
        order.push(`land-${bundle.terms.ticketHex.slice(0, 2)}`);
        return {
          status: "landed",
          txHash: "dd".repeat(32),
          ledger: 6_500_010,
          gain: 100_0000000n,
          feePayer: Keypair.random().publicKey(),
          authEntryXdr: bundle.authEntryXdr,
          envelopeXdr: "",
          resultXdr: "",
          resultMetaXdr: "",
        };
      },
    });

    // 1. Unallowlisted target AND unallowlisted Wasm hash -> 400 rejected before entering queue
    const evilBundle = await makeSignedBundle(signerA, "d0".repeat(32), 6_510_000);
    const rEvil = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: evilBundle }),
    });
    expect(rEvil.status).toBe(400);
    expect(((await rEvil.json()) as { error: string }).error).toMatch(/not allowlisted/i);

    // Build allowlisted fixture bundles (using DEMO_POOL_WASM_HASH)
    async function makeAllowlisted(signer: Keypair, ticket: string) {
      const built = buildExit({
        posternId: POSTERN_ID,
        signer: signer.publicKey(),
        target: POOL_ID,
        func: "withdraw",
        args: [
          Address.fromString(signer.publicKey()).toScVal(),
          nativeToScVal(100_0000000n, { type: "i128" }),
        ],
        terms: {
          token: TOKEN_ID,
          minGain: 99_0000000n,
          cashBelow: null,
          code: DEMO_POOL_WASM_HASH,
          validUntil: 6_510_000,
          ticket,
        },
      });
      return signExit(built, signer);
    }

    // 2. Slow failing preflight runs OUTSIDE submissionChain -> fast exit lands BEFORE slow preflight ends!
    const slowBundle = await makeAllowlisted(signerA, "d1".repeat(32));
    const fastBundle = await makeAllowlisted(signerA, "d2".repeat(32));
    const [rSlow, rFast] = await Promise.all([
      fetch(`${baseUrl}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: slowBundle }),
      }),
      new Promise<Response>((resolve) =>
        setTimeout(() => {
          void fetch(`${baseUrl}/api/exits`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ bundle: fastBundle }),
          }).then(resolve);
        }, 20),
      ),
    ]);
    expect(rSlow.status).toBe(200);
    expect(rFast.status).toBe(200);
    expect(order[0]).toBe("land-d2");
    expect(order[1]).toBe("slow-preflight-done");

    // 3. Signer A already spent 200k / 250k per-signer sub-cap -> 2nd send blocked, while Signer B still lands!
    const signerASecond = await makeAllowlisted(signerA, "d3".repeat(32));
    const signerBFirst = await makeAllowlisted(signerB, "d4".repeat(32));
    const rA2 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: signerASecond }),
    });
    const dA2 = (await rA2.json()) as { exit: { state: string; lastReason: string } };
    expect(dA2.exit.state).toBe("watching");
    expect(dA2.exit.lastReason).toMatch(/per-signer daily sponsorship sub-cap/i);

    const rB1 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: signerBFirst }),
    });
    const dB1 = (await rB1.json()) as { exit: { state: string } };
    expect(dB1.exit.state).toBe("landed");
  });

  it("ignores spoofed or omitted unsigned bundle.adapter so Blend v2.1 and fixture pools cannot bypass cash dedup", async () => {
    const signer = Keypair.random();
    const blendSpoofed = await signExit(
      buildExit({
        posternId: POSTERN_ID,
        signer: signer.publicKey(),
        target: BLEND_V2_1_TESTNET_POOL_ID,
        func: "submit",
        adapter: "sep-56", // Unsigned spoof attempting to bypass pool-cash dedup!
        args: [Address.fromString(signer.publicKey()).toScVal()],
        terms: {
          token: TOKEN_ID,
          minGain: 100_0000000n,
          cashBelow: null,
          code: CODE_HEX,
          validUntil: 6_510_000,
          ticket: "e5".repeat(32),
        },
      }),
      signer,
    );
    const fixtureOmitted = await signExit(
      buildExit({
        posternId: POSTERN_ID,
        signer: signer.publicKey(),
        target: POOL_ID,
        func: "withdraw",
        // adapter intentionally omitted
        args: [Address.fromString(signer.publicKey()).toScVal()],
        terms: {
          token: TOKEN_ID,
          minGain: 100_0000000n,
          cashBelow: null,
          code: DEMO_POOL_WASM_HASH,
          validUntil: 6_510_000,
          ticket: "e6".repeat(32),
        },
      }),
      signer,
    );

    const dispatched: string[] = [];
    const stats = await runDeduplicatedLedgerTick({
      ledger: 6_500_000,
      items: [
        {
          ticketHex: blendSpoofed.terms.ticketHex,
          bundle: blendSpoofed,
          state: "watching",
          addedAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 0,
        },
        {
          ticketHex: fixtureOmitted.terms.ticketHex,
          bundle: fixtureOmitted,
          state: "watching",
          addedAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 0,
        },
      ],
      readPoolCash: async () => 0n,
      onActionable: async (item) => {
        dispatched.push(item.ticketHex);
      },
    });

    // Both MUST be skipped by pool-cash dedup despite spoofed/omitted unsigned adapter!
    expect(dispatched).toEqual([]);
    expect(stats.skippedByCashCache).toBe(2);
    expect(stats.actionableCandidates).toBe(0);
  });

  it("enforces token allowlist on fixture Wasm bundles, bounds per-tick preflights with backoff, and avoids disk rewrites on unchanged retryable rejections", async () => {
    const signer = Keypair.random();
    const evilTokenId = StrKey.encodeContract(Buffer.alloc(32, 0x99));
    let currentLedger = 6_500_000;
    let poolCash = 500_0000000n;
    const preflightedTickets: string[] = [];

    const { app, baseUrl, dataDir } = await startTestRelayer({
      allowedTargetIds: [BLEND_V2_1_TESTNET_POOL_ID],
      allowedTargetWasmHashes: [DEMO_POOL_WASM_HASH],
      allowedTokenIds: [TOKEN_ID],
      maxPreflightsPerTick: 2,
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => poolCash,
      preflightExit: async (bundle) => {
        preflightedTickets.push(bundle.terms.ticketHex.slice(0, 2));
        return {
          status: "preflight_rejected",
          retryable: true,
          contractErrorCode: 10,
          errorName: "GainBelowFloor",
          reason: "Insufficient user position",
        };
      },
      executeLand: async () => {
        throw new Error("should not reach executeLand when preflight rejects");
      },
    });

    // 1. Allowlisted DEMO_POOL_WASM_HASH paired with unallowlisted custom token -> 400 rejected!
    const customTokenBundle = await signExit(
      buildExit({
        posternId: POSTERN_ID,
        signer: signer.publicKey(),
        target: POOL_ID,
        func: "withdraw",
        args: [Address.fromString(signer.publicKey()).toScVal()],
        terms: {
          token: evilTokenId,
          minGain: 10_0000000n,
          cashBelow: null,
          code: DEMO_POOL_WASM_HASH,
          validUntil: 6_510_000,
          ticket: "f1".repeat(32),
        },
      }),
      signer,
    );
    const rEvilToken = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: customTokenBundle }),
    });
    expect(rEvilToken.status).toBe(400);
    expect(((await rEvilToken.json()) as { error: string }).error).toMatch(
      /token contract is not allowlisted/i,
    );

    // 2. Register 4 valid watching exits (each fails retryable preflight once on registration)
    for (const prefix of ["a1", "a2", "a3", "a4"]) {
      const b = await signExit(
        buildExit({
          posternId: POSTERN_ID,
          signer: signer.publicKey(),
          target: POOL_ID,
          func: "withdraw",
          args: [Address.fromString(signer.publicKey()).toScVal()],
          terms: {
            token: TOKEN_ID,
            minGain: 10_0000000n,
            cashBelow: null,
            code: DEMO_POOL_WASM_HASH,
            validUntil: 6_510_000,
            ticket: prefix.repeat(32),
          },
        }),
        signer,
      );
      const res = await fetch(`${baseUrl}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: b }),
      });
      expect(res.status).toBe(200);
    }

    const exitsFile = path.join(dataDir, "exits.json");
    const mtimeBeforeTicks = fs.statSync(exitsFile).mtimeMs;
    const rawBeforeTicks = fs.readFileSync(exitsFile, "utf8");
    preflightedTickets.length = 0;

    // 3. Ledger +1: maxPreflightsPerTick=2 caps tick to 2 items (round-robin) with 0 disk writes!
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets).toEqual(["a1", "a2"]);
    expect(fs.readFileSync(exitsFile, "utf8")).toBe(rawBeforeTicks);
    expect(fs.statSync(exitsFile).mtimeMs).toBe(mtimeBeforeTicks);

    // 4. Ledger +2: a1 & a2 are now in 2-ledger backoff (nextLedger = +3), so a3 & a4 run!
    preflightedTickets.length = 0;
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets).toEqual(["a3", "a4"]);
    expect(fs.statSync(exitsFile).mtimeMs).toBe(mtimeBeforeTicks);

    // 5. Ledger +3: a1 & a2 come out of 2-ledger backoff while a3 & a4 are in 2-ledger backoff -> 2 run!
    preflightedTickets.length = 0;
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets).toEqual(["a1", "a2"]);
    expect(fs.statSync(exitsFile).mtimeMs).toBe(mtimeBeforeTicks);

    // 6. Ledger +4: a1 & a2 are now in 4-ledger backoff, a3 & a4 come out -> a3 & a4 run!
    preflightedTickets.length = 0;
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets).toEqual(["a3", "a4"]);

    // 7. Ledger +5: ALL 4 are now in 4-ledger backoff -> 0 preflights AND 0 disk writes!
    preflightedTickets.length = 0;
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets).toEqual([]);
    expect(fs.readFileSync(exitsFile, "utf8")).toBe(rawBeforeTicks);

    // 8. When pool cash drops below minGain, backoff resets immediately so recovery triggers on next tick
    poolCash = 0n;
    currentLedger += 1;
    await app.pollOnce();
    preflightedTickets.length = 0;
    poolCash = 500_0000000n;
    currentLedger += 1;
    await app.pollOnce();
    expect(preflightedTickets.length).toBe(2);
  });

  it("protects in-flight executeLand() from concurrent pollOnce() expiry-boundary race without discarding landed receipt or spend", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    let currentLedger = 6_500_010;
    let releaseBroadcast!: () => void;
    const broadcastStarted = new Promise<void>((resolve) => {
      releaseBroadcast = resolve;
    });
    let resolveLand!: (res: TryLandResult) => void;
    const landPromise = new Promise<TryLandResult>((resolve) => {
      resolveLand = resolve;
    });

    const realEnvelopeXdr = new TransactionBuilder(
      new Account(feePayer.publicKey(), "100"),
      {
        fee: "51234",
        networkPassphrase: Networks.TESTNET,
      },
    )
      .addOperation(Operation.bumpSequence({ bumpTo: "101" }))
      .setTimeout(30)
      .build()
      .toXDR();

    const { app, baseUrl } = await startTestRelayer({
      maxDailySpendStroops: 1_000_000n,
      maxFeePerTxStroops: 200_000n,
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => 500_0000000n,
      executeLand: async () => {
        releaseBroadcast();
        return landPromise;
      },
    });

    const bundle = await makeSignedBundle(signer, "b7".repeat(32), 6_500_010);
    const postPromise = fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });

    await broadcastStarted;

    // Advance ledger PAST validUntil while executeLand() is in flight and run pollOnce()
    currentLedger = 6_500_015;
    await app.pollOnce();

    // In-flight item MUST NOT have been prematurely expired by pollOnce()!
    const storedMidFlight = app.exits.get(
      `${signer.publicKey()}:${bundle.terms.ticketHex}`,
    );
    expect(storedMidFlight?.state).toBe("watching");

    // Now broadcast succeeds (included at validUntil ledger 6_500_010)
    resolveLand({
      status: "landed",
      txHash: "ab".repeat(32),
      ledger: 6_500_010,
      gain: 100_0000000n,
      feePayer: feePayer.publicKey(),
      authEntryXdr: bundle.authEntryXdr,
      envelopeXdr: realEnvelopeXdr,
      resultXdr: "",
      resultMetaXdr: "",
    });

    const resp = await postPromise;
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      exit: { state: string; txHash: string | null; gain: string | null };
    };
    expect(json.exit.state).toBe("landed");
    expect(json.exit.txHash).toBe("ab".repeat(32));
    expect(json.exit.gain).toBe("1000000000");
    expect(app.getDailySpentStroops()).toBe(51_234n);
  });

  it("heals spend-budget checkpoint alignment symmetrically on startup when backup lags behind primary", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-relayer-test-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const feePayer = Keypair.random();

    const app1 = createRelayerApp({
      dataDir: dir,
      relayerPublicKey: feePayer.publicKey(),
      maxDailySpendStroops: 1_000_000n,
      maxFeePerTxStroops: 100_000n,
      getLatestLedger: async () => 6_500_000,
      readPoolCash: async () => 500_0000000n,
      executeLand: async (bundle) => ({
        status: "landed",
        txHash: "bc".repeat(32),
        ledger: 6_500_000,
        gain: 100_0000000n,
        feePayer: feePayer.publicKey(),
        authEntryXdr: bundle.authEntryXdr,
        envelopeXdr: "",
        resultXdr: "",
        resultMetaXdr: "",
      }),
    });
    app1.loadExits();
    const b1 = await makeSignedBundle(signer, "c8".repeat(32), 6_510_000);
    const key = `${signer.publicKey()}:${b1.terms.ticketHex}`;
    app1.exits.set(key, {
      ticketHex: b1.terms.ticketHex,
      bundle: b1,
      state: "watching",
      addedAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
    });
    app1.saveExits();
    await app1.attemptExit(app1.exits.get(key)!, true);
    expect(app1.getDailySpentStroops()).toBe(100_000n);

    // Simulate a crash leaving spend backup with a stale checkpointId while primary + WAL are healthy
    const spendBakPath = path.join(dir, "spend-budget.json.bak");
    const spendBak = JSON.parse(fs.readFileSync(spendBakPath, "utf8")) as {
      checkpointId: string;
    };
    spendBak.checkpointId = "stale-checkpoint-id";
    fs.writeFileSync(spendBakPath, JSON.stringify(spendBak, null, 2), "utf8");

    // Restart must detect primary !== backup checkpointId and re-seal an aligned checkpoint pair
    const app2 = createRelayerApp({
      dataDir: dir,
      relayerPublicKey: feePayer.publicKey(),
      maxDailySpendStroops: 1_000_000n,
      maxFeePerTxStroops: 100_000n,
      getLatestLedger: async () => 6_500_000,
      readPoolCash: async () => 500_0000000n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    app2.loadExits();
    expect(app2.getStateLoadError()).toBeNull();
    expect(app2.getDailySpentStroops()).toBe(100_000n);

    const primaryAfter = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8"),
    ) as { checkpointId: string };
    const bakAfter = JSON.parse(fs.readFileSync(spendBakPath, "utf8")) as {
      checkpointId: string;
    };
    const walFirstLine = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8").split("\n")[0]!,
    ) as { checkpointId: string };
    expect(primaryAfter.checkpointId).toBeTruthy();
    expect(bakAfter.checkpointId).toBe(primaryAfter.checkpointId);
    expect(walFirstLine.checkpointId).toBe(primaryAfter.checkpointId);
  });

  it("rejects non-retryable, cancelled, and already-used bundles during pre-persistence preflight without writing disk or evicting landed receipts", async () => {
    const signer = Keypair.random();
    let mode: "ready" | "refused" | "cancelled" | "used" = "ready";

    const { baseUrl, dataDir } = await startTestRelayer({
      maxCompletedHistory: 2,
      preflightExit: async () => {
        if (mode === "ready") return { status: "ready" };
        if (mode === "cancelled") {
          return { status: "cancelled", reason: "Ticket cancelled on-chain" };
        }
        if (mode === "used") {
          return { status: "already_used", reason: "Ticket already consumed on-chain" };
        }
        return {
          status: "preflight_rejected",
          retryable: false,
          contractErrorCode: 7,
          errorName: "CodeHashMismatch",
          reason: "Target code hash mismatch",
        };
      },
      executeLand: async (bundle) => ({
        status: "landed",
        txHash: "dd".repeat(32),
        ledger: 6_500_005,
        gain: 100_0000000n,
        feePayer: Keypair.random().publicKey(),
        authEntryXdr: bundle.authEntryXdr,
        envelopeXdr: "",
        resultXdr: "",
        resultMetaXdr: "",
      }),
    });

    // 1. Land a legitimate exit first
    const goodBundle = await makeSignedBundle(signer, "1a".repeat(32), 6_510_000);
    const rGood = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: goodBundle }),
    });
    expect(rGood.status).toBe(200);
    expect(((await rGood.json()) as { exit: { state: string } }).exit.state).toBe("landed");

    const exitsFile = path.join(dataDir, "exits.json");
    const rawAfterGood = fs.readFileSync(exitsFile, "utf8");

    // 2. Spam 4 terminal bogus bundles (non-retryable #7, cancelled, already_used) > maxCompletedHistory=2
    const spamModes: Array<"refused" | "cancelled" | "used"> = [
      "refused",
      "cancelled",
      "used",
      "refused",
    ];
    for (let i = 0; i < spamModes.length; i += 1) {
      mode = spamModes[i]!;
      const bad = await makeSignedBundle(signer, `2${i}`.repeat(32), 6_510_000);
      const rBad = await fetch(`${baseUrl}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: bad }),
      });
      expect(rBad.status).toBe(400);
    }

    // Disk file was NEVER touched and the legitimate landed receipt is still intact (not evicted)!
    expect(fs.readFileSync(exitsFile, "utf8")).toBe(rawAfterGood);
    const rLookup = await fetch(
      `${baseUrl}/api/exits/${goodBundle.terms.ticketHex}?signer=${signer.publicKey()}`,
    );
    expect(rLookup.status).toBe(200);
    expect(((await rLookup.json()) as { exit: { state: string } }).exit.state).toBe("landed");
  });

  it("caps uniquePairs cash-read concurrency & per-tick reads, and re-filters inFlightKeys after awaiting getLatestLedger", async () => {
    // Part A: Bounded uniquePairs cash reads & concurrency in runDeduplicatedLedgerTick
    const signer = Keypair.random();
    const items = [];
    for (let i = 1; i <= 6; i += 1) {
      const target = StrKey.encodeContract(Buffer.alloc(32, i + 10));
      const b = await signExit(
        buildExit({
          posternId: POSTERN_ID,
          signer: signer.publicKey(),
          target,
          func: "withdraw",
          args: [Address.fromString(signer.publicKey()).toScVal()],
          terms: {
            token: TOKEN_ID,
            minGain: 100_0000000n,
            cashBelow: null,
            code: CODE_HEX,
            validUntil: 6_510_000,
            ticket: `3${i}`.repeat(32),
          },
        }),
        signer,
      );
      items.push({
        ticketHex: b.terms.ticketHex,
        bundle: b,
        state: "watching" as const,
        addedAt: Date.now(),
        updatedAt: Date.now(),
        attempts: 0,
      });
    }

    let activeReads = 0;
    let peakConcurrency = 0;
    const readTargets: string[] = [];
    const cashReadCursor = { index: 0 };

    const stats1 = await runDeduplicatedLedgerTick({
      ledger: 6_500_000,
      items,
      maxCashReadsPerTick: 4,
      cashReadCursor,
      maxCashReadConcurrency: 2,
      readPoolCash: async (target) => {
        activeReads += 1;
        peakConcurrency = Math.max(peakConcurrency, activeReads);
        readTargets.push(target);
        await new Promise((r) => setTimeout(r, 15));
        activeReads -= 1;
        return 0n;
      },
      onActionable: async () => {},
    });

    expect(stats1.uniquePoolTokenReads).toBe(4);
    expect(peakConcurrency).toBeLessThanOrEqual(2);
    expect(stats1.deferredByPreflightCap).toBe(2);

    // Part B: If an exit enters inFlightKeys WHILE pollOnce awaits getLatestLedger(), pollOnce MUST NOT expire it!
    let ledgerCalls = 0;
    let releaseLedger!: (seq: number) => void;
    let ledgerGateReached!: () => void;
    const ledgerGatePromise = new Promise<void>((r) => {
      ledgerGateReached = r;
    });
    let releaseLand!: (res: TryLandResult) => void;
    const landGate = new Promise<TryLandResult>((r) => {
      releaseLand = r;
    });
    const feePayer = Keypair.random();

    const { app, baseUrl } = await startTestRelayer({
      getLatestLedger: async () => {
        ledgerCalls += 1;
        if (ledgerCalls === 1) return 6_500_005; // registration validateBundlePolicy
        if (ledgerCalls === 2) {
          ledgerGateReached();
          return new Promise<number>((resolve) => {
            releaseLedger = resolve;
          });
        }
        return 6_500_005;
      },
      readPoolCash: async () => 500_0000000n,
      executeLand: async (bundle) => {
        // First call during registration returns retryable preflight_rejected; second call (manual /land) blocks in flight!
        if (ledgerCalls < 2) {
          return {
            status: "preflight_rejected",
            retryable: true,
            contractErrorCode: 10,
            errorName: "GainBelowFloor",
            reason: "Waiting",
          };
        }
        return landGate;
      },
    });

    const bRace = await makeSignedBundle(signer, "4a".repeat(32), 6_500_010);
    const rReg = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bRace }),
    });
    expect(rReg.status).toBe(200);

    // Start pollOnce() -> pauses inside await getLatestLedger() BEFORE item enters inFlightKeys
    const pollPromise = app.pollOnce();
    await ledgerGatePromise;

    // Now start attemptExit() so item enters inFlightKeys WHILE pollOnce() is awaiting getLatestLedger()!
    const key = `${signer.publicKey()}:${bRace.terms.ticketHex}`;
    const stored = app.exits.get(key)!;
    const attemptPromise = app.attemptExit(stored, true);

    // Release getLatestLedger() with ledger PAST validUntil (6_500_020 > 6_500_010)
    releaseLedger(6_500_020);
    await pollPromise;

    // Because pollOnce() re-filtered inFlightKeys AFTER await getLatestLedger(), state is STILL "watching" (NOT "expired")!
    expect(stored.state).toBe("watching");

    // Complete in-flight broadcast -> lands cleanly!
    releaseLand({
      status: "landed",
      txHash: "ef".repeat(32),
      ledger: 6_500_010,
      gain: 100_0000000n,
      feePayer: feePayer.publicKey(),
      authEntryXdr: bRace.authEntryXdr,
      envelopeXdr: "",
      resultXdr: "",
      resultMetaXdr: "",
    });
    await attemptPromise;
    expect(stored.state).toBe("landed");
  });

  it("blocks poison-pill schema mismatches (version!=1, non-32B hex) and preflight RPC throws before disk persistence so restarts stay healthy", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    let shouldThrowPreflight = false;

    const { baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => {
        if (shouldThrowPreflight) {
          throw new Error("Simulated Soroban RPC 503 outage");
        }
        return { status: "ready" };
      },
      executeLand: async (bundle) => ({
        status: "landed",
        txHash: "12".repeat(32),
        ledger: 6_500_005,
        gain: 100_0000000n,
        feePayer: feePayer.publicKey(),
        authEntryXdr: bundle.authEntryXdr,
        envelopeXdr: "",
        resultXdr: "",
        resultMetaXdr: "",
      }),
    });

    const validBundle = await makeSignedBundle(signer, "5a".repeat(32), 6_510_000);

    // 1. version: 2 poison pill -> HTTP 400 (0 disk writes)
    const rBadVer = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: { ...validBundle, version: 2 } }),
    });
    expect(rBadVer.status).toBe(400);

    // 2. Missing version poison pill -> HTTP 400 (0 disk writes)
    const { version: _omitted, ...noVerBundle } = validBundle;
    const rNoVer = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: noVerBundle }),
    });
    expect(rNoVer.status).toBe(400);

    // 3. Non-32-byte ticketHex / codeHex -> HTTP 400 (0 disk writes)
    const rShortTicket = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bundle: {
          ...validBundle,
          terms: { ...validBundle.terms, ticketHex: "aa".repeat(16) },
        },
      }),
    });
    expect(rShortTicket.status).toBe(400);

    // 4. Preflight RPC throw -> fail closed HTTP 503 (0 disk writes)
    shouldThrowPreflight = true;
    const rRpcFail = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: validBundle }),
    });
    expect(rRpcFail.status).toBe(503);
    expect(fs.existsSync(path.join(dataDir, "exits.json"))).toBe(false);

    // 5. Valid bundle with extra unknown property -> canonicalized, lands, and reloads cleanly after restart
    shouldThrowPreflight = false;
    const rOk = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bundle: { ...validBundle, unexpectedAttackerProp: "poison" },
      }),
    });
    expect(rOk.status).toBe(200);

    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 500_0000000n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.exits.size).toBe(1);
    const saved = Array.from(restarted.exits.values())[0]!;
    expect("unexpectedAttackerProp" in (saved.bundle as unknown as Record<string, unknown>)).toBe(false);
  });

  it("classifies structural Soroban host errors (WasmVm / Value / MissingExistingFunction) as non-retryable in prepareExitTransaction", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const bundle = await makeSignedBundle(signer, "6b".repeat(32), 6_510_000);

    const fakeServer = {
      getAccount: async () => new Account(feePayer.publicKey(), "100"),
      simulateTransaction: async () => ({
        id: "sim-1",
        latestLedger: 6_500_000,
        error: "HostError: Error(WasmVm, MissingValue) MissingExistingFunction",
        events: [],
      }),
    };

    const prep = await prepareExitTransaction(
      fakeServer as unknown as Parameters<typeof prepareExitTransaction>[0],
      feePayer.publicKey(),
      bundle,
    );
    expect(prep.ok).toBe(false);
    if (!prep.ok) {
      expect(prep.retryable).toBe(false);
    }
  });

  it("emits CORS headers on Vercel proxy OPTIONS (204) and GET/POST responses for cross-origin dashboards", async () => {
    const { baseUrl } = await startTestRelayer();
    const prevUrl = process.env.POSTERN_RELAYER_URL;
    process.env.POSTERN_RELAYER_URL = baseUrl;
    cleanups.push(() => {
      if (prevUrl === undefined) delete process.env.POSTERN_RELAYER_URL;
      else process.env.POSTERN_RELAYER_URL = prevUrl;
    });

    const invokeProxy = async (method: string, pathQuery: string) => {
      let status = 200;
      const headers: Record<string, string> = {};
      let body = "";
      const fakeReq = {
        method,
        headers: { origin: "https://smoothie.example" },
        query: { path: pathQuery },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as IncomingMessage & { query: Record<string, string> };
      const fakeRes = {
        set statusCode(v: number) {
          status = v;
        },
        get statusCode() {
          return status;
        },
        setHeader(k: string, v: string) {
          headers[k.toLowerCase()] = String(v);
        },
        end(chunk?: string) {
          if (chunk) body += chunk;
        },
      } as unknown as ServerResponse;
      await vercelProxyHandler(fakeReq, fakeRes);
      return { status, headers, body };
    };

    const preflight = await invokeProxy("OPTIONS", "api/exits");
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("*");
    expect(preflight.headers["access-control-allow-methods"]).toMatch(/POST/);
    expect(preflight.headers["access-control-allow-headers"]).toMatch(/Content-Type/i);

    const health = await invokeProxy("GET", "health");
    expect(health.status).toBe(200);
    expect(health.headers["access-control-allow-origin"]).toBe("*");
  });

  it("persists pendingTxHash for receipt recovery across timeout/restart and preserves failed_onchain txHash & ledger", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const pendingHash = "99".repeat(32);
    const failedHash = "88".repeat(32);
    let currentLedger = 6_500_005;

    const { baseUrl, dataDir } = await startTestRelayer({
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => 500_0000000n,
      executeLand: async (bundle, hooks) => {
        if (bundle.terms.ticketHex === "7a".repeat(32)) {
          // Simulate broadcast accepted then confirmation poll times out / throws!
          await hooks?.onSubmitted?.({
            txHash: pendingHash,
            envelopeXdr: "",
            feePayer: feePayer.publicKey(),
          });
          throw new Error("Confirmation poll timed out");
        }
        return {
          status: "failed_onchain",
          txHash: failedHash,
          ledger: 6_500_006,
          error: "Error(Contract, #10)",
          feePayer: feePayer.publicKey(),
          authEntryXdr: bundle.authEntryXdr,
          envelopeXdr: "",
          resultXdr: "",
          resultMetaXdr: "",
        };
      },
    });

    // 1. Broadcast throws after onSubmitted -> pendingTxHash is persisted to disk!
    const bPending = await makeSignedBundle(signer, "7a".repeat(32), 6_500_010);
    const r1 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bPending }),
    });
    expect(r1.status).toBe(200);

    // 2. Confirmed failed_onchain retains txHash & ledger instead of dropping them!
    const bFailed = await makeSignedBundle(signer, "7b".repeat(32), 6_500_010);
    const r2 = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bFailed }),
    });
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as { exit: { txHash: string | null; ledger: number | null } };
    expect(j2.exit.txHash).toBe(failedHash);
    expect(j2.exit.ledger).toBe(6_500_006);

    // 3. Restart on a fresh RelayerApp EVEN AFTER validUntil passed -> pollOnce() recovers landed receipt from pendingTxHash!
    currentLedger = 6_500_020; // past validUntil=6_500_010!
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => 500_0000000n,
      checkTransaction: async (txHash) => {
        if (txHash === pendingHash) {
          return {
            status: "landed",
            txHash: pendingHash,
            ledger: 6_500_008,
            gain: 100_0000000n,
          };
        }
        return { status: "not_found" };
      },
      executeLand: async () => {
        throw new Error("should not resubmit recovered pending tx");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    await restarted.pollOnce();

    const recovered = restarted.exits.get(`${signer.publicKey()}:${bPending.terms.ticketHex}`)!;
    expect(recovered.state).toBe("landed");
    expect(recovered.txHash).toBe(pendingHash);
    expect(recovered.ledger).toBe(6_500_008);
    expect(recovered.gain).toBe("1000000000");
    expect(recovered.pendingTxHash).toBeUndefined();
  });

  it("enforces tightened hosted allowlists on restored exits after restart and surfaces RPC outages on /health", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-relayer-policy-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    // 1. Persist a watching exit under permissive policy
    const app1 = createRelayerApp({
      dataDir: dir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_000,
      readPoolCash: async () => 0n,
      executeLand: async () => ({
        status: "preflight_rejected",
        retryable: true,
        reason: "Waiting",
      }),
    });
    app1.loadExits();
    const oldBundle = await makeSignedBundle(signer, "8c".repeat(32), 6_510_000);
    const key = `${signer.publicKey()}:${oldBundle.terms.ticketHex}`;
    app1.exits.set(key, {
      ticketHex: oldBundle.terms.ticketHex,
      bundle: oldBundle,
      state: "watching",
      addedAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
    });
    app1.saveExits();

    // 2. Restart with tightened allowedTargetIds (excluding oldBundle.target) -> poller refuses without sponsoring!
    let executed = false;
    let rpcDown = false;
    const { app: app2, baseUrl } = await startTestRelayer({
      dataDir: dir,
      allowedTargetIds: [BLEND_V2_1_TESTNET_POOL_ID],
      getLatestLedger: async () => {
        if (rpcDown) throw new Error("RPC timeout");
        return 6_500_001;
      },
      readPoolCash: async () => 500_0000000n,
      executeLand: async () => {
        executed = true;
        throw new Error("must never sponsor disallowed restored exit");
      },
    });
    app2.loadExits();
    expect(app2.getStateLoadError()).toBeNull();
    await app2.pollOnce();
    expect(executed).toBe(false);
    expect(app2.exits.get(key)?.state).toBe("refused");

    // 3. When RPC is unreachable, GET /health returns 503 with ok:false and rpcOk:false
    rpcDown = true;
    const rHealthDown = await fetch(`${baseUrl}/health`);
    expect(rHealthDown.status).toBe(503);
    const jDown = (await rHealthDown.json()) as { ok: boolean; rpcOk: boolean; storeOk: boolean };
    expect(jDown.ok).toBe(false);
    expect(jDown.rpcOk).toBe(false);
    expect(jDown.storeOk).toBe(true);
  });

  it("rolls back in-memory registration and marks relayer degraded (503) if persistence write fails during admission", async () => {
    const signer = Keypair.random();
    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({
        status: "preflight_rejected",
        retryable: true,
        contractErrorCode: 10,
        errorName: "GainBelowFloor",
        reason: "Waiting for cash",
      }),
    });

    // Make dataDir read-only so saveExits() fails on disk write!
    fs.chmodSync(dataDir, 0o500);
    cleanups.push(() => {
      try {
        fs.chmodSync(dataDir, 0o700);
      } catch {
        // Ignore cleanup chmod error
      }
    });

    const bundle = await makeSignedBundle(signer, "9d".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    expect(res.status).toBe(503);
    // Registration MUST be rolled back out of memory AND /health must flip to 503!
    expect(app.exits.size).toBe(0);
    expect(app.getStateLoadError()).toMatch(/persistence write failed/i);

    const h = await fetch(`${baseUrl}/health`);
    expect(h.status).toBe(503);
    const hj = (await h.json()) as { ok: boolean; storeOk: boolean; degraded: boolean };
    expect(hj.ok).toBe(false);
    expect(hj.storeOk).toBe(false);
    expect(hj.degraded).toBe(true);
  });

  it("binds prepared tx strictly to bundle & maxResourceFeeStroops, skips redundant sim when matching, and calls onSubmitted BEFORE sendTransaction", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const bundleA = await makeSignedBundle(signer, "9e".repeat(32), 6_510_000);
    const bundleB = await makeSignedBundle(signer, "9f".repeat(32), 6_510_000);

    const makePreparedFor = (bundle: SignedExitBundle, resourceFee = 40_000n, totalFee = "50000") =>
      new TransactionBuilder(new Account(feePayer.publicKey(), "100"), {
        fee: totalFee,
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          Operation.invokeHostFunction({
            func: buildExitHostFunction(bundle),
            auth: [xdr.SorobanAuthorizationEntry.fromXDR(bundle.authEntryXdr, "base64")],
          }),
        )
        .setSorobanData(new SorobanDataBuilder().setResourceFee(resourceFee).build())
        .setTimeout(30)
        .build();

    const preparedA = makePreparedFor(bundleA, 40_000n, "50000");

    // 1. Exact matching bundleA + encoded resourceFee <= cap -> 0 simulateTransaction calls, AND onSubmitted runs BEFORE sendTransaction!
    let simulateCalls = 0;
    let sendCalls = 0;
    const callOrder: string[] = [];
    let submittedHash = "";
    const fakeServer = {
      getAccount: async () => new Account(feePayer.publicKey(), "100"),
      simulateTransaction: async () => {
        simulateCalls += 1;
        return {
          id: "sim-fallback",
          latestLedger: 6_500_000,
          error: "Fallback simulation triggered",
          events: [],
        };
      },
      sendTransaction: async () => {
        sendCalls += 1;
        callOrder.push("sendTransaction");
        return { status: "PENDING" };
      },
      getTransaction: async (txHash: string) => ({
        status: "SUCCESS",
        txHash,
        ledger: 6_500_009,
        envelopeXdr: { toXDR: () => preparedA.toXDR() },
        resultXdr: { toXDR: () => "" },
        resultMetaXdr: { toXDR: () => "" },
        returnValue: nativeToScVal(100_0000000n, { type: "i128" }),
      }),
    };

    const resMatch = await tryLand(
      fakeServer as unknown as Parameters<typeof tryLand>[0],
      feePayer,
      bundleA,
      {
        skipStatusPrecheck: true,
        maxResourceFeeStroops: 100_000n,
        prepared: { transaction: preparedA, minResourceFee: "40000" },
        onSubmitted: (info) => {
          callOrder.push("onSubmitted");
          submittedHash = info.txHash;
        },
        pollIntervalMs: 1,
        maxPollAttempts: 2,
      },
    );
    expect(simulateCalls).toBe(0);
    expect(callOrder).toEqual(["onSubmitted", "sendTransaction"]);
    expect(submittedHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(resMatch.status).toBe("landed");

    // 2. Passing bundleA's prepared tx when landing bundleB -> MUST NOT submit bundleA; falls back to fresh simulateTransaction!
    simulateCalls = 0;
    sendCalls = 0;
    const resMismatch = await tryLand(
      fakeServer as unknown as Parameters<typeof tryLand>[0],
      feePayer,
      bundleB,
      {
        skipStatusPrecheck: true,
        maxResourceFeeStroops: 100_000n,
        prepared: { transaction: makePreparedFor(bundleA, 40_000n, "50000"), minResourceFee: "40000" },
      },
    );
    expect(simulateCalls).toBe(1);
    expect(sendCalls).toBe(0);
    expect(resMismatch.status).toBe("preflight_rejected");

    // 3. Spoofed low minResourceFee ("500") on an envelope actually encoding 5,000,000 stroops resourceFee -> rejected BEFORE sendTransaction!
    simulateCalls = 0;
    sendCalls = 0;
    const resSpoofedFee = await tryLand(
      fakeServer as unknown as Parameters<typeof tryLand>[0],
      feePayer,
      bundleA,
      {
        skipStatusPrecheck: true,
        maxResourceFeeStroops: 1_000n,
        prepared: {
          transaction: makePreparedFor(bundleA, 5_000_000n, "5100000"),
          minResourceFee: "500",
        },
      },
    );
    expect(simulateCalls).toBe(0);
    expect(sendCalls).toBe(0);
    expect(resSpoofedFee.status).toBe("preflight_rejected");
    if (resSpoofedFee.status === "preflight_rejected") {
      expect(resSpoofedFee.retryable).toBe(false);
    }
  });

  it("prevents concurrent pollOnce and manual attemptExit from double-counting a single failed pendingTxHash", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const pendingHash = "77".repeat(32);
    let checkCalls = 0;
    let releaseCheck!: () => void;
    const checkGate = new Promise<void>((r) => {
      releaseCheck = r;
    });
    let checkEntered!: () => void;
    const enteredPromise = new Promise<void>((r) => {
      checkEntered = r;
    });

    const { app } = await startTestRelayer({
      maxOnChainFailures: 3,
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 500_0000000n,
      checkTransaction: async (txHash) => {
        checkCalls += 1;
        if (checkCalls === 1) checkEntered();
        await checkGate;
        return {
          status: "failed",
          txHash,
          ledger: 6_500_004,
          error: "Error(Contract, #10)",
        };
      },
      executeLand: async () => {
        throw new Error("should not resubmit while reconciling");
      },
    });

    const bundle = await makeSignedBundle(signer, "6e".repeat(32), 6_510_000);
    const key = `${signer.publicKey()}:${bundle.terms.ticketHex}`;
    app.exits.set(key, {
      ticketHex: bundle.terms.ticketHex,
      bundle,
      state: "watching",
      addedAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 1,
      onChainFailures: 1,
      pendingTxHash: pendingHash,
      pendingSubmittedAt: Date.now(),
    });
    app.saveExits();

    // Start pollOnce() reconciliation and concurrently trigger attemptExit() for the exact same exit!
    const pPoll = app.pollOnce();
    await enteredPromise;
    const pManual = app.attemptExit(app.exits.get(key)!, true);
    releaseCheck();
    await Promise.all([pPoll, pManual]);

    // Single failed tx MUST increment onChainFailures strictly once (1 -> 2, still watching, NOT 3 / refused!)
    const item = app.exits.get(key)!;
    expect(checkCalls).toBe(1);
    expect(item.onChainFailures).toBe(2);
    expect(item.state).toBe("watching");
    expect(item.pendingTxHash).toBeUndefined();
  });

  it("keeps HTTP 200, memory, degraded health (503), and restart WAL replay consistent when checkpoint compaction fails after WAL fsync", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();

    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({
        status: "preflight_rejected",
        retryable: true,
        contractErrorCode: 10,
        errorName: "GainBelowFloor",
        reason: "Waiting",
      }),
    });

    // Seed initial healthy genesis checkpoint pair so exits.wal.jsonl exists
    app.saveExits();

    // Make exits.json a directory so WAL append succeeds (fsynced commit!), while atomic rename onto exits.json fails!
    const exitsPath = path.join(dataDir, "exits.json");
    fs.rmSync(exitsPath, { force: true });
    fs.mkdirSync(exitsPath);

    const bundle = await makeSignedBundle(signer, "5e".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });

    // WAL committed durably -> HTTP 200 (matches durable WAL!), kept in memory, AND health immediately degrades to 503!
    expect(res.status).toBe(200);
    expect(app.exits.size).toBe(1);
    expect(app.getStateLoadError()).toMatch(/checkpoint compaction failed after wal commit/i);

    const h = await fetch(`${baseUrl}/health`);
    expect(h.status).toBe(503);

    // On restart (after clearing the conflicting directory so backup+WAL recovery runs), the accepted exit replays cleanly!
    fs.rmSync(exitsPath, { recursive: true, force: true });
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 0n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.exits.get(`${signer.publicKey()}:${bundle.terms.ticketHex}`)?.state).toBe(
      "watching",
    );
  });

  it("clears pendingTxHash on deterministic sendTransaction ERROR and keeps pendingTxHash when broadcast throws with no RPC response", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const txHashErr = "44".repeat(32);
    const txHashLost = "55".repeat(32);

    const { app, baseUrl } = await startTestRelayer({
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 500_0000000n,
      executeLand: async (bundle, hooks) => {
        if (bundle.terms.ticketHex === "4d".repeat(32)) {
          await hooks?.onSubmitted?.({
            txHash: txHashErr,
            envelopeXdr: "",
            feePayer: feePayer.publicKey(),
          });
          return {
            status: "preflight_rejected",
            reason: "sendTransaction rejected: txBadSeq",
            retryable: true,
          };
        }
        await hooks?.onSubmitted?.({
          txHash: txHashLost,
          envelopeXdr: "",
          feePayer: feePayer.publicKey(),
        });
        throw new Error("Socket hang up during sendTransaction");
      },
    });

    const bErr = await makeSignedBundle(signer, "4d".repeat(32), 6_510_000);
    await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bErr }),
    });
    expect(app.exits.get(`${signer.publicKey()}:${bErr.terms.ticketHex}`)?.pendingTxHash).toBeUndefined();

    const bLost = await makeSignedBundle(signer, "4e".repeat(32), 6_510_000);
    await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle: bLost }),
    });
    expect(app.exits.get(`${signer.publicKey()}:${bLost.terms.ticketHex}`)?.pendingTxHash).toBe(
      txHashLost,
    );
  });

  it("truncates uncommitted WAL bytes when fsyncSync throws after writeSync so a 503-aborted registration never resurrects on restart", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();

    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({
        status: "preflight_rejected",
        retryable: true,
        contractErrorCode: 10,
        errorName: "GainBelowFloor",
        reason: "Waiting",
      }),
    });

    // Establish initial genesis backup+WAL pair cleanly
    app.saveExits();

    // Inject an fsync error right after writeSync writes the WAL snapshot line
    const fsyncSpy = vi.spyOn(fs, "fsyncSync").mockImplementation(() => {
      throw new Error("Simulated EIO on WAL fsync");
    });
    cleanups.push(() => fsyncSpy.mockRestore());

    const bundle = await makeSignedBundle(signer, "3a".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    fsyncSpy.mockRestore();

    expect(res.status).toBe(503);
    expect(app.exits.size).toBe(0);

    // Restart MUST replay 0 exits (uncommitted bytes were truncated back to pre-append offset!)
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 0n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.exits.size).toBe(0);
  });

  it("aborts broadcast before sendTransaction if checkpoint compaction degrades the store during pre-broadcast onSubmitted persistence", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    let broadcastAttempts = 0;

    const { app, dataDir } = await startTestRelayer({
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 500_0000000n,
      executeLand: async (_bundle, hooks) => {
        await hooks?.onSubmitted?.({
          txHash: "22".repeat(32),
          envelopeXdr: "",
          feePayer: feePayer.publicKey(),
        });
        // Must NEVER reach here if onSubmitted saw store degradation!
        broadcastAttempts += 1;
        throw new Error("broadcast should have been aborted before sendTransaction");
      },
    });

    const bundle = await makeSignedBundle(signer, "3b".repeat(32), 6_510_000);
    const key = `${signer.publicKey()}:${bundle.terms.ticketHex}`;
    app.exits.set(key, {
      ticketHex: bundle.terms.ticketHex,
      bundle,
      state: "watching",
      addedAt: Date.now(),
      updatedAt: Date.now(),
      attempts: 0,
    });
    app.saveExits();

    // Force checkpoint compaction failure onto exits.json during pre-broadcast onSubmitted
    const exitsPath = path.join(dataDir, "exits.json");
    fs.rmSync(exitsPath, { force: true });
    fs.mkdirSync(exitsPath);

    await app.attemptExit(app.exits.get(key)!, true);
    expect(broadcastAttempts).toBe(0);
    expect(app.getStateLoadError()).toMatch(/checkpoint compaction failed/i);
  });

  it("rejects freshly simulated transactions whose assembled XDR resourceFee exceeds maxResourceFeeStroops even when sim.minResourceFee lies low", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    const bundle = await makeSignedBundle(signer, "1c".repeat(32), 6_510_000);

    const overCapSorobanData = new SorobanDataBuilder().setResourceFee(5_000_000n).build();
    let onSubmittedCalls = 0;
    let sendCalls = 0;

    const fakeServer = {
      getAccount: async () => new Account(feePayer.publicKey(), "100"),
      simulateTransaction: async () => ({
        id: "sim-adversarial",
        latestLedger: 6_500_000,
        minResourceFee: "500", // Adversarial/buggy RPC under-reports minResourceFee!
        transactionData: overCapSorobanData,
        result: {
          auth: [xdr.SorobanAuthorizationEntry.fromXDR(bundle.authEntryXdr, "base64")],
          retval: nativeToScVal(100_0000000n, { type: "i128" }),
        },
        events: [],
      }),
      sendTransaction: async () => {
        sendCalls += 1;
        return { status: "PENDING" };
      },
    };

    const res = await tryLand(
      fakeServer as unknown as Parameters<typeof tryLand>[0],
      feePayer,
      bundle,
      {
        skipStatusPrecheck: true,
        maxResourceFeeStroops: 1_000n,
        onSubmitted: () => {
          onSubmittedCalls += 1;
        },
      },
    );

    expect(onSubmittedCalls).toBe(0);
    expect(sendCalls).toBe(0);
    expect(res.status).toBe("preflight_rejected");
    if (res.status === "preflight_rejected") {
      expect(res.retryable).toBe(false);
    }
  });

  it("rolls back partial WAL short writes via ftruncateSync so registration returns 503 and restart stays healthy with 0 exits", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();

    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({
        status: "preflight_rejected",
        retryable: true,
        contractErrorCode: 10,
        errorName: "GainBelowFloor",
        reason: "Waiting",
      }),
    });

    app.saveExits();

    // Simulate a disk-full short write: first write writes only 12 partial bytes, second returns 0
    const realWriteSync = fs.writeSync.bind(fs);
    let writeCalls = 0;
    const writeSpy = vi
      .spyOn(fs, "writeSync")
      .mockImplementation(((fd: number, buf: Buffer | string, offset?: number, length?: number) => {
        writeCalls += 1;
        if (writeCalls === 1 && Buffer.isBuffer(buf)) {
          return realWriteSync(fd, buf, offset ?? 0, Math.min(12, length ?? buf.length));
        }
        return 0;
      }) as typeof fs.writeSync);
    cleanups.push(() => writeSpy.mockRestore());

    const bundle = await makeSignedBundle(signer, "1d".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    writeSpy.mockRestore();

    expect(res.status).toBe(503);
    expect(app.exits.size).toBe(0);

    // Fresh process loads cleanly with 0 exits and ZERO WAL corruption!
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 0n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.exits.size).toBe(0);
  });

  it("cleans up orphaned genesis backup files when initial WAL creation fails on an empty store (exits & spend-budget)", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();

    // Case A: Empty exits store -> fail the 2nd writeSync (initial exits.wal.jsonl header) after 1st writeSync (exits.json.bak) succeeds!
    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({
        status: "preflight_rejected",
        retryable: true,
        contractErrorCode: 10,
        errorName: "GainBelowFloor",
        reason: "Waiting",
      }),
    });

    const realWriteSync = fs.writeSync.bind(fs);
    let writeCount = 0;
    const writeSpyA = vi
      .spyOn(fs, "writeSync")
      .mockImplementation(((fd: number, buf: Buffer | string, offset?: number, length?: number) => {
        writeCount += 1;
        if (writeCount === 1) {
          return realWriteSync(fd, buf as Buffer, offset ?? 0, length);
        }
        return 0; // Short write failure on genesis WAL checkpoint creation
      }) as typeof fs.writeSync);
    cleanups.push(() => writeSpyA.mockRestore());

    const bundle = await makeSignedBundle(signer, "1e".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    writeSpyA.mockRestore();

    expect(res.status).toBe(503);
    expect(app.exits.size).toBe(0);
    expect(fs.existsSync(path.join(dataDir, "exits.json.bak"))).toBe(false);

    const restartedA = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 0n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restartedA.loadExits();
    expect(restartedA.getStateLoadError()).toBeNull();
    expect(restartedA.exits.size).toBe(0);

    // Case B: Empty spend store -> fail 2nd writeSync (initial spend-budget.wal.jsonl) after spend-budget.json.bak succeeds!
    const spendDir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-genesis-spend-"));
    cleanups.push(() => fs.rmSync(spendDir, { recursive: true, force: true }));
    const spendStore = new RelayerStore({ dataDir: spendDir });
    spendStore.load();

    let spendWriteCount = 0;
    const writeSpyB = vi
      .spyOn(fs, "writeSync")
      .mockImplementation(((fd: number, buf: Buffer | string, offset?: number, length?: number) => {
        spendWriteCount += 1;
        if (spendWriteCount === 1) {
          return realWriteSync(fd, buf as Buffer, offset ?? 0, length);
        }
        return 0; // Short write failure on genesis spend WAL creation
      }) as typeof fs.writeSync);
    cleanups.push(() => writeSpyB.mockRestore());

    expect(() => spendStore.reserveSpend(100_000n, signer.publicKey())).toThrow(/short write/i);
    writeSpyB.mockRestore();

    expect(fs.existsSync(path.join(spendDir, "spend-budget.json.bak"))).toBe(false);
    const restartedB = new RelayerStore({ dataDir: spendDir });
    restartedB.load();
    expect(restartedB.getStateLoadError()).toBeNull();
    expect(restartedB.pruneSpendRecords()).toBe(0n);
  });

  it("recovers cleanly after an abrupt crash leaving an empty genesis backup without WAL, while still failing closed on non-genesis backups", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-genesis-sigkill-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    // 1. Simulate SIGKILL right after writing empty genesis backups (before WAL creation)
    const emptySha = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"; // sha256("[]")
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: "genesis-exits",
        sha256: emptySha,
        genesis: GENESIS_PRE_WAL_MARKER,
        exits: [],
      }),
    );
    fs.writeFileSync(
      path.join(dir, "spend-budget.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: "genesis-spend",
        sha256: emptySha,
        genesis: GENESIS_PRE_WAL_MARKER,
        records: [],
      }),
    );

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    expect(store.getStateLoadError()).toBeNull();
    expect(store.exits.size).toBe(0);
    expect(store.pruneSpendRecords()).toBe(0n);
    expect(fs.existsSync(path.join(dir, "exits.json.bak"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "spend-budget.json.bak"))).toBe(false);

    // 2. Lone legacy v0.1.15 `genesis: true` backup (ambiguous provenance) MUST fail closed!
    fs.writeFileSync(
      path.join(dir, "spend-budget.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: "legacy-v0115-spend",
        sha256: emptySha,
        genesis: true,
        records: [],
      }),
    );
    const legacyLoneStore = new RelayerStore({ dataDir: dir });
    legacyLoneStore.load();
    expect(legacyLoneStore.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
    expect(fs.existsSync(path.join(dir, "spend-budget.json.bak"))).toBe(true);
    fs.rmSync(path.join(dir, "spend-budget.json.bak"), { force: true });

    // 3. Non-genesis backup without WAL MUST STILL fail closed!
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: "real-checkpoint",
        sha256: emptySha,
        exits: [],
      }),
    );
    const storeFailClosed = new RelayerStore({ dataDir: dir });
    storeFailClosed.load();
    expect(storeFailClosed.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
  });

  it("returns honest HTTP 200 watching (not 500), degrades health to 503, and aborts broadcast if spend reservation write fails after queuing exit", async () => {
    const signer = Keypair.random();
    const feePayer = Keypair.random();
    let broadcastCalls = 0;

    const { app, baseUrl, dataDir } = await startTestRelayer({
      preflightExit: async () => ({ status: "ready" }),
      executeLand: async () => {
        broadcastCalls += 1;
        throw new Error("should not broadcast when spend reservation write fails");
      },
    });

    // Establish exits genesis cleanly first, then fail the 2nd write on spend-budget genesis WAL!
    app.saveExits();
    const realWriteSync = fs.writeSync.bind(fs);
    let spendStageWrites = 0;
    const writeSpy = vi
      .spyOn(fs, "writeSync")
      .mockImplementation(((fd: number, buf: Buffer | string, offset?: number, length?: number) => {
        const text = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf);
        // Let exits.wal/exits.json/exits.json.bak + spend-budget.json.bak succeed, fail spend-budget.wal.jsonl!
        if (text.includes('"op":"checkpoint"') && spendStageWrites >= 1) {
          return 0;
        }
        if (text.includes('"records": []')) {
          spendStageWrites += 1;
        }
        return realWriteSync(fd, buf as Buffer, offset ?? 0, length);
      }) as typeof fs.writeSync);
    cleanups.push(() => writeSpy.mockRestore());

    const bundle = await makeSignedBundle(signer, "1f".repeat(32), 6_510_000);
    const res = await fetch(`${baseUrl}/api/exits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundle }),
    });
    writeSpy.mockRestore();

    // Exit WAS durably queued -> honest HTTP 200 watching (NOT unhandled 500!), 0 broadcasts, health degrades to 503!
    expect(res.status).toBe(200);
    const json = (await res.json()) as { exit: { state: string; lastReason: string | null } };
    expect(json.exit.state).toBe("watching");
    expect(json.exit.lastReason).toMatch(/spend accounting write failed/i);
    expect(broadcastCalls).toBe(0);
    expect(fs.existsSync(path.join(dataDir, "spend-budget.json.bak"))).toBe(false);

    const h = await fetch(`${baseUrl}/health`);
    expect(h.status).toBe(503);

    // Fresh process loads the 1 queued exit + 0 spend cleanly with healthy store!
    const restarted = createRelayerApp({
      dataDir,
      relayerPublicKey: feePayer.publicKey(),
      getLatestLedger: async () => 6_500_005,
      readPoolCash: async () => 0n,
      executeLand: async () => {
        throw new Error("unused");
      },
    });
    restarted.loadExits();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.exits.size).toBe(1);
    expect(restarted.getDailySpentStroops()).toBe(0n);
  });

  it("clears genesis marker before any spend reservation is written so losing primary+WAL after a reservation fails closed (503) instead of resetting budget", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-genesis-cleared-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    store.reserveSpend(2_100_000n, signer.publicKey());

    // Confirm genesis:true was cleared from spend-budget.json.bak before the reservation was recorded
    const bakJson = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8"),
    ) as { genesis?: boolean };
    expect(bakJson.genesis).toBeUndefined();

    // Simulate partial restore that loses primary + WAL while retaining only spend-budget.json.bak
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.wal.jsonl"), { force: true });

    // Fresh process MUST fail closed (NOT delete backup and silently reset spend budget to 0!)
    const restarted = new RelayerStore({ dataDir: dir });
    restarted.load();
    expect(restarted.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
    expect(fs.existsSync(path.join(dir, "spend-budget.json.bak"))).toBe(true);
  });

  it("clears genesis marker during spend WAL recovery so post-WAL kill + reservation + primary/WAL loss fails closed (503)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-spend-postwal-kill-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const emptySha = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
    const cid = "c0-spend-postwal";

    // Simulate SIGKILL right after creating spend-budget.json.bak (genesis) + spend-budget.wal.jsonl (before clearing genesis)
    fs.writeFileSync(
      path.join(dir, "spend-budget.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: cid,
        sha256: emptySha,
        genesis: GENESIS_PRE_WAL_MARKER,
        records: [],
      }),
    );
    fs.writeFileSync(
      path.join(dir, "spend-budget.wal.jsonl"),
      `${JSON.stringify({ op: "checkpoint", checkpointId: cid, sha256: emptySha, ts: Date.now() })}\n`,
    );

    // Recovery MUST succeed cleanly AND durably strip genesis from spend-budget.json.bak
    const recovered = new RelayerStore({ dataDir: dir });
    recovered.load();
    expect(recovered.getStateLoadError()).toBeNull();
    const bakAfterRecover = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8"),
    ) as { genesis?: unknown };
    expect(bakAfterRecover.genesis).toBeUndefined();

    // Reserve 2,100,000 stroops, then lose primary + WAL
    recovered.reserveSpend(2_100_000n, signer.publicKey());
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.wal.jsonl"), { force: true });

    // Next restart MUST fail closed (503) instead of resetting spend to 0
    const afterLoss = new RelayerStore({ dataDir: dir });
    afterLoss.load();
    expect(afterLoss.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
    expect(fs.existsSync(path.join(dir, "spend-budget.json.bak"))).toBe(true);
  });

  it("migrates intact legacy v0.1.15 spend stores by clearing genesis:true on load so later primary+WAL loss fails closed (503)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-v0115-upgrade-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const emptySha = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
    const cid = "c0-v0115-legacy";
    const ts = Date.now();
    const record = {
      id: "res-1",
      ts,
      stroops: "2100000",
      status: "reserved" as const,
      signer: signer.publicKey(),
    };

    // Exact on-disk shape written by v0.1.15 after a 2,100,000-stroop reservation on a fresh store
    fs.writeFileSync(
      path.join(dir, "spend-budget.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: cid,
        sha256: emptySha,
        genesis: true,
        records: [],
      }),
    );
    fs.writeFileSync(
      path.join(dir, "spend-budget.wal.jsonl"),
      [
        JSON.stringify({ op: "checkpoint", checkpointId: cid, sha256: emptySha, ts }),
        JSON.stringify({
          op: "reserve",
          id: record.id,
          ts,
          stroops: record.stroops,
          signer: record.signer,
        }),
      ].join("\n") + "\n",
    );
    fs.writeFileSync(
      path.join(dir, "spend-budget.json"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: cid,
        sha256: "0000000000000000000000000000000000000000000000000000000000000000",
        records: [record],
      }),
    );
    // Compute exact sha256 for primary so parseSpendSnapshot validates intact v0.1.15 primary
    const { createHash } = await import("node:crypto");
    const recordsSha = createHash("sha256").update(JSON.stringify([record])).digest("hex");
    fs.writeFileSync(
      path.join(dir, "spend-budget.json"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: cid,
        sha256: recordsSha,
        records: [record],
      }),
    );

    // Loading intact v0.1.15 store under v0.1.17 recovers 2,100,000 stroops AND strips legacy genesis:true
    const upgraded = new RelayerStore({ dataDir: dir });
    upgraded.load();
    expect(upgraded.getStateLoadError()).toBeNull();
    expect(upgraded.pruneSpendRecords()).toBe(2_100_000n);
    const bakAfterUpgrade = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8"),
    ) as { genesis?: unknown };
    expect(bakAfterUpgrade.genesis).toBeUndefined();

    // Subsequent loss of primary + WAL MUST fail closed (503)
    fs.rmSync(path.join(dir, "spend-budget.json"), { force: true });
    fs.rmSync(path.join(dir, "spend-budget.wal.jsonl"), { force: true });
    const afterLoss = new RelayerStore({ dataDir: dir });
    afterLoss.load();
    expect(afterLoss.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
  });

  it("clears genesis marker during exits WAL recovery so post-WAL kill + queued exit + primary/WAL loss fails closed (503)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-exits-postwal-kill-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const emptySha = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
    const cid = "c0-exits-postwal";

    // Simulate SIGKILL right after writing exits.json.bak (genesis) + exits.wal.jsonl (before clearing genesis)
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({
        schemaVersion: 1,
        checkpointId: cid,
        sha256: emptySha,
        genesis: GENESIS_PRE_WAL_MARKER,
        exits: [],
      }),
    );
    fs.writeFileSync(
      path.join(dir, "exits.wal.jsonl"),
      `${JSON.stringify({ op: "checkpoint", checkpointId: cid, sha256: emptySha, ts: Date.now() })}\n`,
    );

    // Recovery MUST succeed cleanly AND durably clear genesis from exits.json.bak
    const recovered = new RelayerStore({ dataDir: dir });
    recovered.load();
    expect(recovered.getStateLoadError()).toBeNull();
    const bakAfterRecover = JSON.parse(
      fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8"),
    ) as { genesis?: unknown };
    expect(bakAfterRecover.genesis).toBeUndefined();

    // Append an exit snapshot to WAL (without compaction replacing exits.json.bak), then lose primary + WAL
    const bundle = await makeSignedBundle(signer, "7e".repeat(32), 6_510_000);
    const now = Date.now();
    fs.appendFileSync(
      path.join(dir, "exits.wal.jsonl"),
      `${JSON.stringify({
        op: "snapshot",
        ts: now,
        exits: [
          {
            ticketHex: "7e".repeat(32),
            bundle,
            state: "watching",
            addedAt: now,
            updatedAt: now,
            attempts: 0,
            lastCheckedLedger: null,
            lastReason: null,
            txHash: null,
            landedLedger: null,
            gainStroops: null,
          },
        ],
      })}\n`,
    );
    // Verify restart with WAL still present recovers the 1 queued exit cleanly
    const afterWalRestart = new RelayerStore({ dataDir: dir });
    afterWalRestart.load();
    expect(afterWalRestart.getStateLoadError()).toBeNull();
    expect(afterWalRestart.exits.size).toBe(1);

    // Now lose primary + WAL leaving only exits.json.bak -> MUST fail closed (503), NOT drop the exit!
    fs.rmSync(path.join(dir, "exits.json"), { force: true });
    fs.rmSync(path.join(dir, "exits.wal.jsonl"), { force: true });
    const afterLoss = new RelayerStore({ dataDir: dir });
    afterLoss.load();
    expect(afterLoss.getStateLoadError()).toMatch(/incomplete backup\/wal pair/i);
    expect(fs.existsSync(path.join(dir, "exits.json.bak"))).toBe(true);
  });

  it("fails closed (503) and preserves valid 2-exit primary+backup when an older exits WAL is restored", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-stale-exits-wal-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    const b1 = await makeSignedBundle(signer, "a1".repeat(32), 6_510_000);
    const b2 = await makeSignedBundle(signer, "a2".repeat(32), 6_510_000);
    const now = Date.now();
    const item1 = {
      ticketHex: "a1".repeat(32),
      bundle: b1,
      state: "watching" as const,
      addedAt: now,
      updatedAt: now,
      attempts: 0,
    };
    const item2 = {
      ticketHex: "a2".repeat(32),
      bundle: b2,
      state: "watching" as const,
      addedAt: now + 1,
      updatedAt: now + 1,
      attempts: 0,
    };

    // Save 1 exit -> capture older WAL (both header-only C1 and C1 + 1-exit snapshot)
    store.exits.set(`${b1.signer}:${item1.ticketHex}`, item1);
    store.saveExits();
    const olderHeaderOnlyWal = fs.readFileSync(path.join(dir, "exits.wal.jsonl"), "utf8");
    const olderWithSnapshotWal = `${olderHeaderOnlyWal}${JSON.stringify({
      op: "snapshot",
      ts: now,
      exits: [item1],
    })}\n`;

    // Save 2nd exit -> primary + backup now both hold 2 exits at C2
    store.exits.set(`${b2.signer}:${item2.ticketHex}`, item2);
    store.saveExits();
    const primaryBefore = fs.readFileSync(path.join(dir, "exits.json"), "utf8");
    const backupBefore = fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8");

    // Case A: Restore older WAL containing a 1-exit snapshot -> MUST fail closed & NOT overwrite primary/backup!
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), olderWithSnapshotWal, "utf8");
    const restartA = new RelayerStore({ dataDir: dir });
    restartA.load();
    expect(restartA.getStateLoadError()).toMatch(/WAL checkpoint mismatch/i);
    expect(fs.readFileSync(path.join(dir, "exits.json"), "utf8")).toBe(primaryBefore);
    expect(fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8")).toBe(backupBefore);

    // Case B: Restore older header-only WAL (C1) -> MUST fail closed & preserve both valid snapshots!
    fs.writeFileSync(path.join(dir, "exits.wal.jsonl"), olderHeaderOnlyWal, "utf8");
    const restartB = new RelayerStore({ dataDir: dir });
    restartB.load();
    expect(restartB.getStateLoadError()).toMatch(/WAL checkpoint mismatch/i);
    expect(fs.readFileSync(path.join(dir, "exits.json"), "utf8")).toBe(primaryBefore);
    expect(fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8")).toBe(backupBefore);
  });

  it("recovers cleanly when saveExits compaction is interrupted after primary/backup write and before WAL rotation", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-exits-compact-crash-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    const b1 = await makeSignedBundle(signer, "b1".repeat(32), 6_510_000);
    const b2 = await makeSignedBundle(signer, "b2".repeat(32), 6_510_000);
    const now = Date.now();
    const item1 = {
      ticketHex: "b1".repeat(32),
      bundle: b1,
      state: "watching" as const,
      addedAt: now,
      updatedAt: now,
      attempts: 0,
    };
    const item2 = {
      ticketHex: "b2".repeat(32),
      bundle: b2,
      state: "watching" as const,
      addedAt: now + 1,
      updatedAt: now + 1,
      attempts: 0,
    };

    store.exits.set(`${b1.signer}:${item1.ticketHex}`, item1);
    store.saveExits();
    const prevWalHeader = fs.readFileSync(path.join(dir, "exits.wal.jsonl"), "utf8");

    store.exits.set(`${b2.signer}:${item2.ticketHex}`, item2);
    store.saveExits();

    // Simulate crash right after writing C2 primary+backup, while WAL still has C1 header + C2 snapshot [item1, item2]
    const currentPrimary = JSON.parse(
      fs.readFileSync(path.join(dir, "exits.json"), "utf8"),
    ) as { exits: unknown[] };
    fs.writeFileSync(
      path.join(dir, "exits.wal.jsonl"),
      `${prevWalHeader}${JSON.stringify({ op: "snapshot", ts: now + 1, exits: currentPrimary.exits })}\n`,
      "utf8",
    );

    const recovered = new RelayerStore({ dataDir: dir });
    recovered.load();
    expect(recovered.getStateLoadError()).toBeNull();
    expect(recovered.exits.size).toBe(2);
  });

  it("fails closed (503) and preserves valid spend primary+backup when an older spend WAL is restored", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-stale-spend-wal-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    const id1 = store.reserveSpend(500_000n, signer.publicKey());
    store.reconcileSpend(id1, 500_000n);
    const olderSpendWal = fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8");

    const id2 = store.reserveSpend(2_100_000n, signer.publicKey());
    store.reconcileSpend(id2, 2_100_000n);
    const primaryBefore = fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8");
    const backupBefore = fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8");

    // Restore older spend WAL (C1) alongside newer C2 primary+backup -> MUST fail closed & preserve snapshots!
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), olderSpendWal, "utf8");
    const restarted = new RelayerStore({ dataDir: dir });
    restarted.load();
    expect(restarted.getStateLoadError()).toMatch(/spend WAL checkpoint mismatch/i);
    expect(fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8")).toBe(primaryBefore);
    expect(fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8")).toBe(backupBefore);
  });

  it("fails closed (503) when an older/truncated same-checkpoint spend WAL omits reservations present in primary, while still recovering newer WAL ops", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-same-cid-spend-wal-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    store.reserveSpend(2_600_000n, signer.publicKey());
    const earlierSameCheckpointWal = fs.readFileSync(
      path.join(dir, "spend-budget.wal.jsonl"),
      "utf8",
    );
    const earlierPrimary = fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8");

    // Second reservation within the SAME checkpoint -> total 3,500,000 stroops
    store.reserveSpend(900_000n, signer.publicKey());
    expect(store.pruneSpendRecords()).toBe(3_500_000n);
    const fullWal = fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8");
    const fullPrimary = fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8");
    const fullBackup = fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8");

    // Case A: Restore earlier same-checkpoint WAL (only 2.6M) while primary holds 3.5M -> MUST fail closed!
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), earlierSameCheckpointWal, "utf8");
    const restartA = new RelayerStore({ dataDir: dir });
    restartA.load();
    expect(restartA.getStateLoadError()).toMatch(/truncated\/older|does not cover/i);
    expect(fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8")).toBe(fullPrimary);
    expect(fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8")).toBe(fullBackup);

    // Case B: Even without walLineCount (legacy primary format), prefix coverage MUST still reject!
    const strippedPrimary = JSON.parse(fullPrimary) as Record<string, unknown>;
    delete strippedPrimary.walLineCount;
    fs.writeFileSync(path.join(dir, "spend-budget.json"), JSON.stringify(strippedPrimary, null, 2), "utf8");
    const restartB = new RelayerStore({ dataDir: dir });
    restartB.load();
    expect(restartB.getStateLoadError()).toMatch(/does not cover/i);

    // Case C: Legitimate crash after WAL append (3.5M) and BEFORE primary update (still 2.6M) -> recovers full 3.5M!
    fs.writeFileSync(path.join(dir, "spend-budget.wal.jsonl"), fullWal, "utf8");
    fs.writeFileSync(path.join(dir, "spend-budget.json"), earlierPrimary, "utf8");
    const restartC = new RelayerStore({ dataDir: dir });
    restartC.load();
    expect(restartC.getStateLoadError()).toBeNull();
    expect(restartC.pruneSpendRecords()).toBe(3_500_000n);
  });

  it("recovers cleanly after a double crash during exits compaction recovery (backup rewritten to C3 before WAL rotated from C1)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-exits-double-crash-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();

    const store = new RelayerStore({ dataDir: dir });
    store.load();
    const b1 = await makeSignedBundle(signer, "c1".repeat(32), 6_510_000);
    const b2 = await makeSignedBundle(signer, "c2".repeat(32), 6_510_000);
    const now = Date.now();
    const item1 = {
      ticketHex: "c1".repeat(32),
      bundle: b1,
      state: "watching" as const,
      addedAt: now,
      updatedAt: now,
      attempts: 0,
    };
    const item2 = {
      ticketHex: "c2".repeat(32),
      bundle: b2,
      state: "watching" as const,
      addedAt: now + 1,
      updatedAt: now + 1,
      attempts: 0,
    };

    store.exits.set(`${b1.signer}:${item1.ticketHex}`, item1);
    store.saveExits();
    const c1WalHeader = fs.readFileSync(path.join(dir, "exits.wal.jsonl"), "utf8");

    store.exits.set(`${b2.signer}:${item2.ticketHex}`, item2);
    store.saveExits();

    // Crash 1 state: primary=C2 [2 exits], WAL=C1 + snapshot [2 exits]
    // Crash 2 state: recovery wrote backup=C3 [same 2 exits] and died before rotating WAL from C1 to C3!
    const c2Primary = JSON.parse(fs.readFileSync(path.join(dir, "exits.json"), "utf8")) as {
      schemaVersion: number;
      checkpointId: string;
      sha256: string;
      exits: unknown[];
    };
    fs.writeFileSync(
      path.join(dir, "exits.json.bak"),
      JSON.stringify({ ...c2Primary, checkpointId: "c3-mid-recovery-backup" }, null, 2),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, "exits.wal.jsonl"),
      `${c1WalHeader}${JSON.stringify({ op: "snapshot", ts: now + 1, exits: c2Primary.exits })}\n`,
      "utf8",
    );

    const recovered = new RelayerStore({ dataDir: dir });
    recovered.load();
    expect(recovered.getStateLoadError()).toBeNull();
    expect(recovered.exits.size).toBe(2);

    // Confirm all three files are now aligned on a fresh checkpoint
    const pAfter = JSON.parse(fs.readFileSync(path.join(dir, "exits.json"), "utf8")) as {
      checkpointId: string;
    };
    const bAfter = JSON.parse(fs.readFileSync(path.join(dir, "exits.json.bak"), "utf8")) as {
      checkpointId: string;
    };
    const wAfter = JSON.parse(
      fs.readFileSync(path.join(dir, "exits.wal.jsonl"), "utf8").split("\n")[0]!,
    ) as { checkpointId: string };
    expect(pAfter.checkpointId).toBe(bAfter.checkpointId);
    expect(pAfter.checkpointId).toBe(wAfter.checkpointId);
  });

  it("restarts cleanly (HTTP 200) after normal spend expiry + later release prunes an aged reservation while still rejecting stale WALs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-spend-expiry-restart-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const windowMs = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const expiredTs = now - windowMs - 60_000; // 24h + 1m ago (aged out)
    const survivingTs = now - 60 * 60 * 1000; // 1h ago (surviving)

    const store = new RelayerStore({ dataDir: dir, spendWindowMs: windowMs });
    store.load();
    // 1. Aged reservation (2.6M) + newer surviving reservation (900k) within the same checkpoint
    store.reserveSpend(2_600_000n, signer.publicKey(), expiredTs);
    store.reserveSpend(900_000n, signer.publicKey(), survivingTs);
    // 2. Later reserve + release of 100k at `now` prunes the aged 2.6M reservation, leaving 900k in primary
    const transientId = store.reserveSpend(100_000n, signer.publicKey(), now);
    store.releaseSpend(transientId, now);
    expect(store.pruneSpendRecords(now)).toBe(900_000n);

    // 3. Restart MUST succeed cleanly with 900,000 stroops (no false-positive 503!)
    const restarted = new RelayerStore({ dataDir: dir, spendWindowMs: windowMs });
    restarted.load();
    expect(restarted.getStateLoadError()).toBeNull();
    expect(restarted.pruneSpendRecords(now)).toBe(900_000n);

    // 4. Even with prunedCutoffTs & walLineCount stripped (legacy primary), WAL release ev.ts proves expiry!
    const primaryPath = path.join(dir, "spend-budget.json");
    const legacyPrimary = JSON.parse(fs.readFileSync(primaryPath, "utf8")) as Record<string, unknown>;
    delete legacyPrimary.prunedCutoffTs;
    delete legacyPrimary.walLineCount;
    fs.writeFileSync(primaryPath, JSON.stringify(legacyPrimary, null, 2), "utf8");
    const restartedLegacy = new RelayerStore({ dataDir: dir, spendWindowMs: windowMs });
    restartedLegacy.load();
    expect(restartedLegacy.getStateLoadError()).toBeNull();
    expect(restartedLegacy.pruneSpendRecords(now)).toBe(900_000n);
  });

  it("recovers cleanly (HTTP 200) when spend compaction is interrupted after backup write and before WAL rotation following expiry pruning", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-spend-compact-expiry-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const signer = Keypair.random();
    const windowMs = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const expiredTs = now - windowMs - 60_000; // 24h + 1m ago (aged out)
    const survivingTs = now - 60 * 60 * 1000; // 1h ago (surviving)

    const store = new RelayerStore({ dataDir: dir, spendWindowMs: windowMs });
    store.load();
    // Keep 2.6M reserved so reconcile of 900k stays in the same checkpoint, then reserve+release 100k at `now`
    store.reserveSpend(2_600_000n, signer.publicKey(), expiredTs);
    const id900 = store.reserveSpend(900_000n, signer.publicKey(), survivingTs);
    store.reconcileSpend(id900, 900_000n, survivingTs);

    // Capture pre-compaction primary+WAL right before release triggers compaction after pruning expired 2.6M
    const transientId = store.reserveSpend(100_000n, signer.publicKey(), now);
    const walBeforeRelease = fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8");
    const primaryBeforeCompact = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8"),
    ) as { checkpointId: string };

    // Release 100k -> prunes expired 2.6M, writes primary [900k] at old checkpoint, then compacts to new checkpoint
    store.releaseSpend(transientId, now);
    expect(store.pruneSpendRecords(now)).toBe(900_000n);

    // Simulate interruption right after writeSpendCheckpointPair wrote new backup (C_new, [900k])
    // and BEFORE WAL rotated (WAL still C_old with expired 2.6M + 900k + 100k + release 100k, primary still C_old [900k])!
    const compactedPrimary = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8"),
    ) as { schemaVersion: number; sha256: string; records: unknown[] };
    fs.writeFileSync(
      path.join(dir, "spend-budget.json"),
      JSON.stringify(
        {
          schemaVersion: compactedPrimary.schemaVersion,
          checkpointId: primaryBeforeCompact.checkpointId,
          sha256: compactedPrimary.sha256,
          walLineCount: walBeforeRelease.trim().split("\n").length + 1,
          prunedCutoffTs: now - windowMs,
          records: compactedPrimary.records,
        },
        null,
        2,
      ),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, "spend-budget.wal.jsonl"),
      `${walBeforeRelease}${JSON.stringify({ op: "release", id: transientId, ts: now })}\n`,
      "utf8",
    );

    const recovered = new RelayerStore({ dataDir: dir, spendWindowMs: windowMs });
    recovered.load();
    expect(recovered.getStateLoadError()).toBeNull();
    expect(recovered.pruneSpendRecords(now)).toBe(900_000n);

    // Verify all 3 files are now re-aligned on a fresh checkpoint
    const pAfter = JSON.parse(fs.readFileSync(path.join(dir, "spend-budget.json"), "utf8")) as {
      checkpointId: string;
    };
    const bAfter = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.json.bak"), "utf8"),
    ) as { checkpointId: string };
    const wAfter = JSON.parse(
      fs.readFileSync(path.join(dir, "spend-budget.wal.jsonl"), "utf8").split("\n")[0]!,
    ) as { checkpointId: string };
    expect(pAfter.checkpointId).toBe(bAfter.checkpointId);
    expect(pAfter.checkpointId).toBe(wAfter.checkpointId);
  });

  it("accepts, persists across reload, cash-dedups (minGain + relayerTip), and lands exit_with_tip via HTTP", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "postern-tip-http-"));
    const lender = Keypair.random();
    const relayer = Keypair.random();
    const ticketHex = "77".repeat(32);
    const tipBundle = await makeSignedBundle(lender, ticketHex, 6_510_000, {
      relayerTip: 1_0000000n,
    });

    let currentLedger = 6_500_000;
    let poolCash = 99_5000000n; // >= minGain (99) but < minGain + relayerTip (100)!
    const preflightExit = vi.fn(async () => {
      if (poolCash < 100_0000000n) {
        return {
          status: "preflight_rejected" as const,
          retryable: true,
          reason: "Insufficient pool liquidity for exit + tip",
        };
      }
      return { status: "ready" as const };
    });
    const executeLand = vi.fn(async (b: SignedExitBundle): Promise<TryLandResult> => {
      expect(b.relayerTip).toBe("10000000");
      return {
        status: "landed",
        txHash: "aa".repeat(32),
        ledger: currentLedger,
        gain: 99_0000000n,
        feePayer: relayer.publicKey(),
        authEntryXdr: b.authEntryXdr,
        envelopeXdr: "",
        resultXdr: "",
        resultMetaXdr: "",
      };
    });

    const app = createRelayerApp({
      dataDir: dir,
      relayerPublicKey: relayer.publicKey(),
      allowedPosternId: POSTERN_ID,
      getLatestLedger: async () => currentLedger,
      readPoolCash: async () => poolCash,
      preflightExit,
      executeLand,
    });
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const port = (app.server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/exits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle: tipBundle }),
      });
      expect(res.status).toBe(200);
      const created = (await res.json()) as { ok: boolean; exit: { state: string } };
      expect(created.ok).toBe(true);
      expect(created.exit.state).toBe("watching");
      expect(executeLand).not.toHaveBeenCalled();

      // Reload from disk -> relayerTip MUST survive WAL/snapshot persistence
      preflightExit.mockClear();
      const reloaded = createRelayerApp({
        dataDir: dir,
        relayerPublicKey: relayer.publicKey(),
        allowedPosternId: POSTERN_ID,
        getLatestLedger: async () => currentLedger,
        readPoolCash: async () => poolCash,
        preflightExit,
        executeLand,
      });
      reloaded.loadExits();
      const stored = Array.from(reloaded.exits.values())[0];
      expect(stored?.bundle.relayerTip).toBe("10000000");

      // Poll while cash is 99.5 (< 99 + 1 = 100) -> skipped by cash dedup (0 preflights, 0 lands)!
      currentLedger = 6_500_001;
      await reloaded.pollOnce();
      expect(preflightExit).not.toHaveBeenCalled();
      expect(executeLand).not.toHaveBeenCalled();

      // Cash reaches 100.0 -> relayer lands exit_with_tip!
      poolCash = 100_0000000n;
      currentLedger = 6_500_002;
      await reloaded.pollOnce();
      expect(preflightExit).toHaveBeenCalledTimes(1);
      expect(executeLand).toHaveBeenCalledTimes(1);
      expect(stored?.state).toBe("landed");
    } finally {
      app.server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
