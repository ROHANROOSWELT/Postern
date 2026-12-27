import { describe, expect, it, vi } from "vitest";
import { Account, Address, Keypair, Networks, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import retryEvidence from "../docs/evidence/public-rpc-retry.json";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  BlendRequestType,
  POSTERN_TESTNET_CONTRACT_ID,
  PosternClient,
  PosternRelayerClient,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit,
  buildExit,
  buildFixtureExit,
  buildSep56RedeemExit,
  buildSep56WithdrawExit,
  decodeExitTerms,
  encodeExitTerms,
  inspectBundleOffline,
  parseContractErrorCode,
  prepareExitTransaction,
  randomBytes32Hex,
  signExit,
} from "../src/index.js";

const SAMPLE_POSTERN = "CDYP4O2PM4GH57BZM3VELK44GIUWL2UFXBKSYIGTB62EDH3YX622MLBQ";
const SAMPLE_POOL = "CD5CFD2ZFNTG3FI4BWJTJ27SXAIHSVXSEIFK352MFDFWVLIKVAF6BC4C";
const SAMPLE_TOKEN = TESTNET_NATIVE_XLM_SAC_ID;
const SAMPLE_CODE = "ab".repeat(32);

describe("Postern SDK offline buildExit / signExit / inspectBundleOffline", () => {
  it("encodes and decodes ExitTerms roundtrip for both Wait mode and Early mode", () => {
    const ticket = randomBytes32Hex();
    const waitTerms = {
      token: SAMPLE_TOKEN,
      minGain: 1_000_0000000n,
      cashBelow: null,
      codeHex: SAMPLE_CODE,
      validUntil: 7_000_000,
      ticketHex: ticket,
    };
    const decodedWait = decodeExitTerms(encodeExitTerms(waitTerms));
    expect(decodedWait).toEqual(waitTerms);

    const earlyTerms = { ...waitTerms, cashBelow: 5_000_0000000n };
    const decodedEarly = decodeExitTerms(encodeExitTerms(earlyTerms));
    expect(decodedEarly).toEqual(earlyTerms);
  });

  it("builds and signs a Wait-mode exit offline with valid Ed25519 Soroban auth signature", async () => {
    const lender = Keypair.random();
    const ticket = randomBytes32Hex();
    const built = buildFixtureExit({
      posternId: SAMPLE_POSTERN,
      poolId: SAMPLE_POOL,
      signer: lender.publicKey(),
      token: SAMPLE_TOKEN,
      amount: 1_000_0000000n,
      minGain: 990_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket,
      method: "withdraw_available",
    });

    const bundle = await signExit(built, lender, { networkPassphrase: Networks.TESTNET });
    const inspection = inspectBundleOffline(bundle);
    expect(inspection.valid).toBe(true);
    expect(inspection.signatureVerified).toBe(true);
    expect(inspection.subInvocationCount).toBe(1);
    expect(inspection.errors).toEqual([]);
  });

  it("detects tampering with signed bundle fields offline", async () => {
    const lender = Keypair.random();
    const built = buildFixtureExit({
      posternId: SAMPLE_POSTERN,
      poolId: SAMPLE_POOL,
      signer: lender.publicKey(),
      token: SAMPLE_TOKEN,
      amount: 500_0000000n,
      minGain: 500_0000000n,
      cashBelow: 1_000_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
    });
    const bundle = await signExit(built, lender);
    const tampered = {
      ...bundle,
      terms: { ...bundle.terms, minGain: "1" },
    };
    const inspection = inspectBundleOffline(tampered);
    expect(inspection.valid).toBe(false);
    expect(inspection.errors.some((e) => e.includes("ExitTerms mismatch"))).toBe(true);
  });

  it("rejects non-positive minGain or cashBelow fail-closed", () => {
    const lender = Keypair.random();
    expect(() =>
      buildExit({
        posternId: SAMPLE_POSTERN,
        signer: lender.publicKey(),
        target: SAMPLE_POOL,
        func: "withdraw",
        args: [],
        terms: {
          token: SAMPLE_TOKEN,
          minGain: 0n,
          code: SAMPLE_CODE,
          validUntil: 6_500_000,
          ticket: randomBytes32Hex(),
        },
      }),
    ).toThrow(/minGain/);

    expect(() =>
      buildExit({
        posternId: SAMPLE_POSTERN,
        signer: lender.publicKey(),
        target: SAMPLE_POOL,
        func: "withdraw",
        args: [],
        terms: {
          token: SAMPLE_TOKEN,
          minGain: 100n,
          cashBelow: 0n,
          code: SAMPLE_CODE,
          validUntil: 6_500_000,
          ticket: randomBytes32Hex(),
        },
      }),
    ).toThrow(/cashBelow/);
  });

  it("parses Soroban contract error codes from RPC diagnostic strings", () => {
    expect(parseContractErrorCode("HostError: Error(Contract, #10)")).toBe(10);
    expect(parseContractErrorCode("HostError: Error(Contract, #4)")).toBe(4);
    expect(parseContractErrorCode("HostError: Error(Auth, InvalidAction)")).toBeUndefined();
  });

  it("retries a pool liquidity failure whose code also exists in Postern", async () => {
    const lender = Keypair.random();
    const payer = Keypair.random().publicKey();
    const bundle = await signExit(buildFixtureExit({
      posternId: retryEvidence.postern,
      poolId: retryEvidence.pool,
      signer: lender.publicKey(),
      token: SAMPLE_TOKEN,
      amount: 1_000n,
      minGain: 990n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
    }), lender);
    const meta = xdr.TransactionMeta.fromXdr(retryEvidence.txs.failedOnChain.resultMetaXdr, "base64");
    if (meta.type !== "v4") throw new Error("Expected Protocol 30 transaction metadata");
    const server = new rpc.Server("https://soroban-testnet.stellar.org");
    vi.spyOn(server, "getAccount").mockResolvedValue(new Account(payer, "1"));
    vi.spyOn(server, "simulateTransaction").mockResolvedValue({
      id: "1",
      _parsed: true,
      latestLedger: retryEvidence.txs.failedOnChain.ledger,
      error: "HostError: Error(Contract, #3)",
      events: meta.value.diagnosticEvents,
    });

    const result = await prepareExitTransaction(server, payer, bundle);
    expect(result).toMatchObject({ ok: false, contractErrorCode: 3, retryable: true });
    expect(result).not.toHaveProperty("errorName", "ExpiryExceedsMaxTtl");
  });
});

describe("Protocol adapters (Blend v2.1 and SEP-56)", () => {
  it("builds exact Blend v2.1 submit(from, spender, to, [Request]) tree offline", async () => {
    const lender = Keypair.random();
    const built = buildBlendExit({
      posternId: SAMPLE_POSTERN,
      signer: lender.publicKey(),
      asset: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 40_000_000n,
      minGain: 40_000_000n,
      code: SAMPLE_CODE,
      validUntil: 6_600_000,
      ticket: randomBytes32Hex(),
      requestType: BlendRequestType.Withdraw,
    });

    expect(built.target).toBe(BLEND_V2_1_TESTNET_POOL_ID);
    expect(built.func).toBe("submit");
    expect(built.adapter).toBe("blend-v2.1");

    const bundle = await signExit(built, lender);
    const inspection = inspectBundleOffline(bundle);
    expect(inspection.valid).toBe(true);

    const entry = xdr.SorobanAuthorizationEntry.fromXDR(bundle.authEntryXdr, "base64");
    const sub = entry.rootInvocation.subInvocations[0]!;
    expect(sub.function.type).toBe("sorobanAuthorizedFunctionTypeContractFn");
    if (sub.function.type === "sorobanAuthorizedFunctionTypeContractFn") {
      expect(Address.fromScAddress(sub.function.contractFn.contractAddress).toString()).toBe(
        BLEND_V2_1_TESTNET_POOL_ID,
      );
      expect(sub.function.contractFn.functionName.toString()).toBe("submit");
      const nativeArgs = sub.function.contractFn.args.map((a) => scValToNative(a));
      expect(nativeArgs.slice(0, 3)).toEqual([
        lender.publicKey(),
        lender.publicKey(),
        lender.publicKey(),
      ]);
      expect(nativeArgs[3]).toEqual([
        {
          address: TESTNET_NATIVE_XLM_SAC_ID,
          amount: 40_000_000n,
          request_type: 1,
        },
      ]);
    }
  });

  it("builds exact SEP-56 withdraw and redeem trees offline", async () => {
    const lender = Keypair.random();
    const withdrawBuilt = buildSep56WithdrawExit({
      posternId: SAMPLE_POSTERN,
      vaultId: SAMPLE_POOL,
      signer: lender.publicKey(),
      asset: SAMPLE_TOKEN,
      assets: 250_0000000n,
      minGain: 250_0000000n,
      cashBelow: 500_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_600_000,
      ticket: randomBytes32Hex(),
    });
    const withdrawBundle = await signExit(withdrawBuilt, lender);
    expect(inspectBundleOffline(withdrawBundle).valid).toBe(true);
    expect(withdrawBundle.func).toBe("withdraw");
    expect(withdrawBundle.adapter).toBe("sep-56");

    const redeemBuilt = buildSep56RedeemExit({
      posternId: SAMPLE_POSTERN,
      vaultId: SAMPLE_POOL,
      signer: lender.publicKey(),
      asset: SAMPLE_TOKEN,
      shares: 100_0000000n,
      minGain: 95_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_600_000,
      ticket: randomBytes32Hex(),
    });
    const redeemBundle = await signExit(redeemBuilt, lender);
    expect(inspectBundleOffline(redeemBundle).valid).toBe(true);
    expect(redeemBundle.func).toBe("redeem");

    const decodedArgs = redeemBundle.targetArgsXdr.map((b64) =>
      scValToNative(xdr.ScVal.fromXDR(b64, "base64")),
    );
    expect(decodedArgs).toEqual([
      100_0000000n,
      lender.publicKey(),
      lender.publicKey(),
      lender.publicKey(),
    ]);
  });

  it("builds, signs, verifies, and relays exits through PosternClient & PosternRelayerClient", async () => {
    const lender = Keypair.random();
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "postern-relayer",
            network: "testnet",
            relayerPublicKey: lender.publicKey(),
            latestLedger: 6_500_000,
            watchedCount: 0,
            landedCount: 1,
            uptimeSeconds: 42,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/exits")) {
        return new Response(
          JSON.stringify({
            ok: true,
            exit: {
              ticketHex: "11".repeat(32),
              state: "watching",
              txHash: null,
              ledger: null,
              gain: null,
              lastReason: null,
              attempts: 1,
              updatedAt: Date.now(),
              relayerPublicKey: lender.publicKey(),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: "Not found" }), { status: 404 });
    });

    const client = new PosternClient({
      relayerUrl: "https://example.test/api/relayer",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(client.posternId).toBe(POSTERN_TESTNET_CONTRACT_ID);
    expect(client.relayer).toBeInstanceOf(PosternRelayerClient);

    const built = client.buildExit({
      signer: lender.publicKey(),
      target: SAMPLE_POOL,
      func: "withdraw",
      args: [Address.fromString(lender.publicKey()).toScVal()],
      terms: {
        token: SAMPLE_TOKEN,
        minGain: 50_0000000n,
        code: SAMPLE_CODE,
        validUntil: 6_500_000,
        ticket: "11".repeat(32),
      },
    });
    const bundle = await client.signExit(built, lender);
    expect(client.inspectBundleOffline(bundle).valid).toBe(true);

    const health = await client.relayerHealth();
    expect(health.ok).toBe(true);
    expect(health.service).toBe("postern-relayer");

    const relayed = await client.submitToRelayer(bundle);
    expect(relayed.state).toBe("watching");
    expect(relayed.ticketHex).toBe("11".repeat(32));

    const missing = await client.getRelayedExitStatus("22".repeat(32));
    expect(missing).toBeNull();
  });

  it("builds, signs, and verifies permissionless exit_with_tip bundles with unbound relayer address", async () => {
    const lender = Keypair.random();
    const keeperA = Keypair.random();
    const keeperB = Keypair.random();
    const built = buildFixtureExit({
      posternId: SAMPLE_POSTERN,
      poolId: SAMPLE_POOL,
      signer: lender.publicKey(),
      token: SAMPLE_TOKEN,
      amount: 1_000_0000000n,
      minGain: 990_0000000n,
      relayerTip: 10_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
      method: "withdraw",
    });
    expect(built.relayerTip).toBe(10_0000000n);
    const bundle = await signExit(built, lender);
    expect(bundle.relayerTip).toBe("100000000");

    const inspection = inspectBundleOffline(bundle);
    expect(inspection.valid).toBe(true);
    expect(inspection.signatureVerified).toBe(true);
    // 2 sub-invocations: pool.withdraw + token.transfer(signer, postern, tip)
    expect(inspection.subInvocationCount).toBe(2);

    // Tampering relayerTip in bundle JSON MUST fail closed offline
    const tampered = { ...bundle, relayerTip: "999999999" };
    const badCheck = inspectBundleOffline(tampered);
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.some((e) => e.includes("relayerTip mismatch"))).toBe(true);

    // Same bundle builds valid 7-arg host functions for ANY unrelated keeper address
    const { buildExitHostFunction } = await import("../src/sdk/postern.js");
    const fnA = buildExitHostFunction(bundle, keeperA.publicKey());
    const fnB = buildExitHostFunction(bundle, keeperB.publicKey());
    expect(fnA.type).toBe("hostFunctionTypeInvokeContract");
    expect(fnB.type).toBe("hostFunctionTypeInvokeContract");
    if (fnA.type === "hostFunctionTypeInvokeContract" && fnB.type === "hostFunctionTypeInvokeContract") {
      expect(fnA.invokeContract.functionName.toString()).toBe("exit_with_tip");
      expect(fnA.invokeContract.args.length).toBe(7);
      expect(Address.fromScVal(fnA.invokeContract.args[6]!).toString()).toBe(keeperA.publicKey());
      expect(Address.fromScVal(fnB.invokeContract.args[6]!).toString()).toBe(keeperB.publicKey());
    }
  });

  it("surfaces clean HTTP errors when PosternRelayerClient receives non-JSON 502/504 responses", async () => {
    const htmlFetch: typeof fetch = async () =>
      new Response("<html><body>502 Bad Gateway</body></html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      });
    const client = new PosternClient({
      relayerUrl: "https://relayer.example.test",
      fetchImpl: htmlFetch,
    });
    await expect(client.relayerHealth()).rejects.toThrow("HTTP 502");
    await expect(client.getRelayedExitStatus("11".repeat(32))).rejects.toThrow("HTTP 502");
  });
});
