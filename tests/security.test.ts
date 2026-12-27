import { describe, expect, it, vi } from "vitest";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  PosternLedgerWatcher,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit,
  buildFixtureExit,
  buildMainnetExitPreviewPayload,
  inspectBundleOffline,
  randomBytes32Hex,
  signExit,
  type SignedExitBundle,
} from "../src/index.js";
import { validateAndCanonicalizeBundle } from "../src/server/relayer-store.js";

const SAMPLE_POSTERN = "CDYP4O2PM4GH57BZM3VELK44GIUWL2UFXBKSYIGTB62EDH3YX622MLBQ";
const SAMPLE_POOL = "CD5CFD2ZFNTG3FI4BWJTJ27SXAIHSVXSEIFK352MFDFWVLIKVAF6BC4C";
const SAMPLE_CODE = "ab".repeat(32);

async function makeSignedBundle(lender = Keypair.random()): Promise<SignedExitBundle> {
  const built = buildFixtureExit({
    posternId: SAMPLE_POSTERN,
    poolId: SAMPLE_POOL,
    signer: lender.publicKey(),
    token: TESTNET_NATIVE_XLM_SAC_ID,
    amount: 100_0000000n,
    minGain: 99_0000000n,
    code: SAMPLE_CODE,
    validUntil: 6_500_000,
    ticket: randomBytes32Hex(),
  });
  return signExit(built, lender);
}

describe("Adversarial security test suite", () => {
  it("fails closed on every tampered field in a SignedExitBundle (malicious relayer mutations)", async () => {
    const lender = Keypair.random();
    const attacker = Keypair.random();
    const validBundle = await makeSignedBundle(lender);
    expect(inspectBundleOffline(validBundle).valid).toBe(true);

    // 1. Malicious relayer swaps recipient address in targetArgsXdr
    const swappedRecipientArgs = [
      Address.fromString(attacker.publicKey()).toScVal().toXDR("base64"),
      nativeToScVal(100_0000000n, { type: "i128" }).toXDR("base64"),
    ];
    const mutations: Array<{ name: string; bundle: SignedExitBundle }> = [
      {
        name: "recipient swap in targetArgsXdr",
        bundle: { ...validBundle, targetArgsXdr: swappedRecipientArgs },
      },
      {
        name: "signer address spoof",
        bundle: { ...validBundle, signer: attacker.publicKey() },
      },
      {
        name: "target pool contract swap",
        bundle: { ...validBundle, target: BLEND_V2_1_TESTNET_POOL_ID },
      },
      {
        name: "target function swap",
        bundle: { ...validBundle, func: "borrow" },
      },
      {
        name: "lowered minGain floor",
        bundle: { ...validBundle, terms: { ...validBundle.terms, minGain: "1" } },
      },
      {
        name: "mutated pinned Wasm codeHex (upgrade bypass)",
        bundle: { ...validBundle, terms: { ...validBundle.terms, codeHex: "cd".repeat(32) } },
      },
      {
        name: "extended validUntil expiry",
        bundle: { ...validBundle, terms: { ...validBundle.terms, validUntil: 9_999_999 } },
      },
      {
        name: "mutated ticketHex (replay bypass)",
        bundle: { ...validBundle, terms: { ...validBundle.terms, ticketHex: "ff".repeat(32) } },
      },
      {
        name: "mutated authEntryXdr signature bytes",
        bundle: (() => {
          const buf = Buffer.from(validBundle.authEntryXdr, "base64");
          const idx = Math.min(80, buf.length - 1);
          buf[idx] = (buf[idx] ?? 0) ^ 0xff;
          return { ...validBundle, authEntryXdr: buf.toString("base64") };
        })(),
      },
    ];

    for (const m of mutations) {
      const check = inspectBundleOffline(m.bundle);
      expect(check.valid, `Expected mutation '${m.name}' to fail closed`).toBe(false);
      expect(check.errors.length).toBeGreaterThan(0);
    }
  });

  it("verifies Blend v2.1 bundle cannot be redirected to a malicious to/from address offline", async () => {
    const lender = Keypair.random();
    const attacker = Keypair.random();
    const built = buildBlendExit({
      posternId: SAMPLE_POSTERN,
      poolId: BLEND_V2_1_TESTNET_POOL_ID,
      signer: lender.publicKey(),
      asset: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 50_0000000n,
      minGain: 49_5000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
    });
    const bundle = await signExit(built, lender);
    expect(inspectBundleOffline(bundle).valid).toBe(true);

    // Replace Blend `to` arg[2] with attacker address
    const tamperedArgs = [...bundle.targetArgsXdr];
    tamperedArgs[2] = Address.fromString(attacker.publicKey()).toScVal().toXDR("base64");
    const tampered = { ...bundle, targetArgsXdr: tamperedArgs };

    const check = inspectBundleOffline(tampered);
    expect(check.valid).toBe(false);
    expect(check.errors.some((e) => e.includes("target args XDR mismatch"))).toBe(true);
  });

  it("halts immediately on concurrent cancellation race without burning relayer fees", async () => {
    const lender = Keypair.random();
    const feePayer = Keypair.random();
    const bundle = await makeSignedBundle(lender);

    // Simulate ledger where ticket was just cancelled on-chain (`is_cancelled` returns true)
    const mockServer = {
      getLatestLedger: vi.fn().mockResolvedValue({ sequence: 6_499_990 }),
      getAccount: vi.fn().mockResolvedValue({
        accountId: () => feePayer.publicKey(),
        sequenceNumber: () => "1",
        incrementSequenceNumber: () => {},
      }),
      simulateTransaction: vi.fn().mockResolvedValue({
        id: "sim-cancel",
        latestLedger: 6_499_990,
        transactionData: "",
        minResourceFee: "100",
        events: [],
        result: { retval: xdr.ScVal.scvBool(true), auth: [] },
      }),
      sendTransaction: vi.fn(),
    } as unknown as rpc.Server;

    const events: string[] = [];
    const watcher = new PosternLedgerWatcher({
      server: mockServer,
      feePayer,
      onEvent: (ev) => events.push(`${ev.status}:${ev.message}`),
    });
    watcher.addBundle(bundle, "cancel-race");

    // Trigger two ticks cleanly; first detects cancellation and transitions to terminal `cancelled`
    await watcher.tickOnce(true);
    await watcher.tickOnce(true);

    const states = watcher.getStates();
    expect(states[0]?.status).toBe("cancelled");
    expect(watcher.hasArmedExits()).toBe(false);
    // Zero transactions ever sent on-chain (0 XLM burned by relayer)
    expect((mockServer as unknown as { sendTransaction: ReturnType<typeof vi.fn> }).sendTransaction).not.toHaveBeenCalled();
  });

  it("enforces exact expiry boundary in watcher precheck (ledger > validUntil halts with 0 RPC send)", async () => {
    const lender = Keypair.random();
    const feePayer = Keypair.random();
    const bundle = await makeSignedBundle(lender);

    const mockServer = {
      getLatestLedger: vi.fn().mockResolvedValue({ sequence: bundle.terms.validUntil + 1 }),
      sendTransaction: vi.fn(),
    } as unknown as rpc.Server;

    const watcher = new PosternLedgerWatcher({
      server: mockServer,
      feePayer,
    });
    watcher.addBundle(bundle, "expired-boundary");
    await watcher.tickOnce(true);

    expect(watcher.getStates()[0]?.status).toBe("expired");
    expect((mockServer as unknown as { sendTransaction: ReturnType<typeof vi.fn> }).sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects tampered relayerTip or stripped tip sub-invocation offline", async () => {
    const lender = Keypair.random();
    const built = buildBlendExit({
      posternId: SAMPLE_POSTERN,
      poolId: BLEND_V2_1_TESTNET_POOL_ID,
      signer: lender.publicKey(),
      asset: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 98_0000000n,
      relayerTip: 2_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
    });
    const bundle = await signExit(built, lender);
    expect(inspectBundleOffline(bundle).valid).toBe(true);

    // Stripping relayerTip to pretend it's an `exit` call fails closed
    const stripped = { ...bundle };
    delete stripped.relayerTip;
    expect(inspectBundleOffline(stripped).valid).toBe(false);

    // Inflating relayerTip fails closed
    const inflated = { ...bundle, relayerTip: "50000000" };
    expect(inspectBundleOffline(inflated).valid).toBe(false);

    // Zero or negative relayerTip MUST fail closed even on regular exit bundles
    const plainExit = await makeSignedBundle(lender);
    expect(inspectBundleOffline({ ...plainExit, relayerTip: "0" }).valid).toBe(false);
    expect(inspectBundleOffline({ ...plainExit, relayerTip: "-5" }).valid).toBe(false);
    expect(inspectBundleOffline({ ...plainExit, relayerTip: "not-a-number" }).valid).toBe(false);

    // Relayer canonicalizer preserves valid relayerTip and rejects non-positive/malformed values
    const canonOk = validateAndCanonicalizeBundle(bundle);
    expect(canonOk.ok).toBe(true);
    if (canonOk.ok) {
      expect(canonOk.bundle.relayerTip).toBe("20000000");
      expect(inspectBundleOffline(canonOk.bundle).valid).toBe(true);
    }
    expect(validateAndCanonicalizeBundle({ ...bundle, relayerTip: "0" }).ok).toBe(false);
    expect(validateAndCanonicalizeBundle({ ...bundle, relayerTip: "-5" }).ok).toBe(false);
    expect(validateAndCanonicalizeBundle({ ...bundle, relayerTip: "abc" }).ok).toBe(false);

    // Forged exit_with_tip missing the token.transfer(signer, posternId, tip) sub-invocation fails closed
    const forgedBuilt = buildBlendExit({
      posternId: SAMPLE_POSTERN,
      poolId: BLEND_V2_1_TESTNET_POOL_ID,
      signer: lender.publicKey(),
      asset: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 98_0000000n,
      relayerTip: 2_0000000n,
      code: SAMPLE_CODE,
      validUntil: 6_500_000,
      ticket: randomBytes32Hex(),
    });
    // Strip the tip transfer sub-invocation before signing
    forgedBuilt.rootInvocation = new xdr.SorobanAuthorizedInvocation({
      function: forgedBuilt.rootInvocation.function,
      subInvocations: forgedBuilt.rootInvocation.subInvocations.slice(0, 1),
    });
    const forgedBundle = await signExit(forgedBuilt, lender);
    const forgedCheck = inspectBundleOffline(forgedBundle);
    expect(forgedCheck.valid).toBe(false);
    expect(forgedCheck.errors.some((e) => e.includes("missing required token.transfer"))).toBe(true);

    // Mainnet exit preview handles low-decimal tokens (decimals < 2) without truncation bug
    const preview0 = buildMainnetExitPreviewPayload({
      poolId: BLEND_V2_1_TESTNET_POOL_ID,
      wasmHashHex: SAMPLE_CODE,
      assetId: TESTNET_NATIVE_XLM_SAC_ID,
      symbol: "ZERO",
      decimals: 0,
      amountWhole: 100,
      relayerTipWhole: 2,
      latestLedger: 66_000_000,
    });
    expect(preview0.relayerTip).toBe("2");
    expect(preview0.entrypoint).toBe("exit_with_tip");
  });
});
