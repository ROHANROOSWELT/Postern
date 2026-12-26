import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  POSTERN_TESTNET_CONTRACT_ID,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildFixtureExit,
  inspectBundleOffline,
  signExit,
  type SignedExitBundle,
} from "../src/index.js";

describe("Offline Verifier malformed bundle safety", () => {
  it("fails closed without throwing when minGain or cashBelow are mutated to nonnumeric strings", async () => {
    const signer = Keypair.random();
    const built = buildFixtureExit({
      posternId: POSTERN_TESTNET_CONTRACT_ID,
      poolId: "CAILPKDMECSGORBLI6NGWCP4G36POB32DFZOQ4UMTZOYAY43P4PJMTWT",
      signer: signer.publicKey(),
      token: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 99_0000000n,
      cashBelow: null,
      code: "ab".repeat(32),
      validUntil: 6_510_000,
      ticket: "de".repeat(32),
    });
    const validBundle = await signExit(built, signer);
    expect(inspectBundleOffline(validBundle).valid).toBe(true);

    // Mutate minGain to "abc" (the exact raw-JSON mutation that previously crashed UI rendering)
    const mutated: SignedExitBundle = {
      ...validBundle,
      terms: {
        ...validBundle.terms,
        minGain: "abc",
      },
    };
    const result = inspectBundleOffline(mutated);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);

    // Mutate cashBelow to "not-a-number"
    const mutatedCash: SignedExitBundle = {
      ...validBundle,
      terms: {
        ...validBundle.terms,
        cashBelow: "not-a-number",
      },
    };
    const resultCash = inspectBundleOffline(mutatedCash);
    expect(resultCash.valid).toBe(false);
    expect(resultCash.errors.length).toBeGreaterThan(0);
  });
});
