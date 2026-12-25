import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { buildExit, signExit } from "../src/sdk/index.js";
import type { SignedExitBundle, TryLandResult } from "../src/sdk/types.js";
import { createRelayerApp, type RelayerApp } from "../src/server/relayer-http.js";
import vercelProxyHandler from "../api/relayer.js";

const POSTERN_ID = "CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH";
const POOL_ID = "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT";
const TOKEN_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const CODE_HEX = "11".repeat(32);

async function makeSignedBundle(
  signer: Keypair,
  ticketHex: string,
  validUntil = 7_000_000,
): Promise<SignedExitBundle> {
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
      code: CODE_HEX,
      validUntil,
      ticket: ticketHex,
    },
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

    // Verify both accepted active exits are persisted on disk and survive reload
    const persisted = JSON.parse(
      fs.readFileSync(path.join(dataDir, "exits.json"), "utf8"),
    ) as Array<{ ticketHex: string; state: string }>;
    expect(persisted.filter((x) => x.state === "watching")).toHaveLength(2);
    expect(persisted.map((x) => x.ticketHex).sort()).toEqual([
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
        headers: { "x-forwarded-for": `${clientIp}, 10.0.0.1` },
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
});
