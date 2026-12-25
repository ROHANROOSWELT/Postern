import { describe, expect, it, vi } from "vitest";
import { Account, Address, Keypair, Networks, rpc, xdr } from "@stellar/stellar-sdk";
import {
  PosternLedgerWatcher,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildFixtureExit,
  prepareExitTransaction,
  randomBytes32Hex,
  signExit,
} from "../src/index.js";

const SAMPLE_POSTERN = "CDYP4O2PM4GH57BZM3VELK44GIUWL2UFXBKSYIGTB62EDH3YX622MLBQ";
const SAMPLE_POOL = "CD5CFD2ZFNTG3FI4BWJTJ27SXAIHSVXSEIFK352MFDFWVLIKVAF6BC4C";
const SAMPLE_CODE = "cd".repeat(32);

function makeContractErrorDiagnostic(contractId: string, code: number): xdr.DiagnosticEvent {
  return new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: new xdr.ContractId(Address.fromString(contractId).toBuffer()),
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(
        new xdr.ContractEventV0({
          topics: [
            xdr.ScVal.scvSymbol("error"),
            xdr.ScVal.scvError(xdr.ScError.sceContract(code)),
          ],
          data: xdr.ScVal.scvVoid(),
        }),
      ),
    }),
  });
}

describe("PosternLedgerWatcher & error origin classification", () => {
  it("deduplicates same ledger and transitions to expired cleanly once ledger passes validUntil", async () => {
    const lender = Keypair.random();
    const relayer = Keypair.random();

    const built = buildFixtureExit({
      posternId: SAMPLE_POSTERN,
      poolId: SAMPLE_POOL,
      signer: lender.publicKey(),
      token: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 100_0000000n,
      code: SAMPLE_CODE,
      validUntil: 1000,
      ticket: randomBytes32Hex(),
    });
    const bundle = await signExit(built, lender, { networkPassphrase: Networks.TESTNET });

    let currentLedger = 1001;
    const mockServer = {
      getLatestLedger: vi.fn(async () => ({ sequence: currentLedger })),
    } as unknown as rpc.Server;

    const events: Array<{ status: string; ledger: number }> = [];
    const watcher = new PosternLedgerWatcher({
      server: mockServer,
      feePayer: relayer,
      pollIntervalMs: 10,
      onEvent: (e) => events.push({ status: e.status, ledger: e.ledger }),
    });
    const id = watcher.addBundle(bundle, "test-expired");

    const tick1 = await watcher.tickOnce();
    expect(tick1).toEqual({ ledger: 1001, processed: true });
    expect(watcher.getStates()[0]?.id).toBe(id);
    expect(watcher.getStates()[0]?.status).toBe("expired");
    expect(watcher.hasArmedExits()).toBe(false);
    expect(events).toEqual([{ status: "expired", ledger: 1001 }]);

    // Same ledger sequence is skipped without re-processing
    const tick2 = await watcher.tickOnce();
    expect(tick2).toEqual({ ledger: 1001, processed: false });

    // Advancing ledger does not re-process already terminal exit
    currentLedger = 1002;
    const tick3 = await watcher.tickOnce();
    expect(tick3).toEqual({ ledger: 1002, processed: true });
    expect(events.length).toBe(1);
  });

  it("treats nested pool error #3 (InsufficientLiquidity) as retryable, not Postern terminal #3", async () => {
    const lender = Keypair.random();
    const relayer = Keypair.random();
    const built = buildFixtureExit({
      posternId: SAMPLE_POSTERN,
      poolId: SAMPLE_POOL,
      signer: lender.publicKey(),
      token: TESTNET_NATIVE_XLM_SAC_ID,
      amount: 100_0000000n,
      minGain: 100_0000000n,
      code: SAMPLE_CODE,
      validUntil: 7_000_000,
      ticket: randomBytes32Hex(),
    });
    const bundle = await signExit(built, lender, { networkPassphrase: Networks.TESTNET });

    // First diagnostic originates from SAMPLE_POOL (#3 InsufficientLiquidity), propagated through SAMPLE_POSTERN
    const mockServerPoolErr = {
      getAccount: vi.fn(async () => new Account(relayer.publicKey(), "100")),
      simulateTransaction: vi.fn(async () => ({
        id: "sim-1",
        latestLedger: 6_500_000,
        error: "HostError: Error(Contract, #3)",
        events: [
          makeContractErrorDiagnostic(SAMPLE_POOL, 3),
          makeContractErrorDiagnostic(SAMPLE_POSTERN, 3),
        ],
      })),
    } as unknown as rpc.Server;

    const poolErrRes = await prepareExitTransaction(mockServerPoolErr, relayer.publicKey(), bundle);
    expect(poolErrRes.ok).toBe(false);
    if (!poolErrRes.ok) {
      expect(poolErrRes.retryable).toBe(true);
      expect(poolErrRes.errorName).toBeUndefined();
    }

    // Conversely, a direct Postern #7 (CodeHashMismatch) must be terminal (retryable = false)
    const mockServerPosternErr = {
      getAccount: vi.fn(async () => new Account(relayer.publicKey(), "100")),
      simulateTransaction: vi.fn(async () => ({
        id: "sim-2",
        latestLedger: 6_500_000,
        error: "HostError: Error(Contract, #7)",
        events: [makeContractErrorDiagnostic(SAMPLE_POSTERN, 7)],
      })),
    } as unknown as rpc.Server;

    const posternErrRes = await prepareExitTransaction(
      mockServerPosternErr,
      relayer.publicKey(),
      bundle,
    );
    expect(posternErrRes.ok).toBe(false);
    if (!posternErrRes.ok) {
      expect(posternErrRes.retryable).toBe(false);
      expect(posternErrRes.errorName).toBe("CodeHashMismatch");
    }
  });

  it("keys watcher exits by full (signer, ticket), preserves same-basename files, and rejects conflicting duplicates", async () => {
    const lenderA = Keypair.random();
    const lenderB = Keypair.random();
    const relayer = Keypair.random();
    const ticket = randomBytes32Hex();

    const bundleA = await signExit(
      buildFixtureExit({
        posternId: SAMPLE_POSTERN,
        poolId: SAMPLE_POOL,
        signer: lenderA.publicKey(),
        token: TESTNET_NATIVE_XLM_SAC_ID,
        amount: 100_0000000n,
        minGain: 99_0000000n,
        code: SAMPLE_CODE,
        validUntil: 7_000_000,
        ticket,
      }),
      lenderA,
      { networkPassphrase: Networks.TESTNET },
    );
    const bundleB = await signExit(
      buildFixtureExit({
        posternId: SAMPLE_POSTERN,
        poolId: SAMPLE_POOL,
        signer: lenderB.publicKey(),
        token: TESTNET_NATIVE_XLM_SAC_ID,
        amount: 100_0000000n,
        minGain: 99_0000000n,
        code: SAMPLE_CODE,
        validUntil: 7_000_000,
        ticket,
      }),
      lenderB,
      { networkPassphrase: Networks.TESTNET },
    );
    const conflictingA = await signExit(
      buildFixtureExit({
        posternId: SAMPLE_POSTERN,
        poolId: SAMPLE_POOL,
        signer: lenderA.publicKey(),
        token: TESTNET_NATIVE_XLM_SAC_ID,
        amount: 100_0000000n,
        minGain: 98_0000000n,
        code: SAMPLE_CODE,
        validUntil: 7_000_000,
        ticket,
      }),
      lenderA,
      { networkPassphrase: Networks.TESTNET },
    );

    const watcher = new PosternLedgerWatcher({
      server: {} as rpc.Server,
      feePayer: relayer,
      maxResourceFeeStroops: 500_000n,
    });

    // Same basename "exit.json" for two distinct signers must NOT overwrite each other
    watcher.addBundle(bundleA, "exit.json");
    watcher.addBundle(bundleB, "exit.json");
    expect(watcher.getStates()).toHaveLength(2);

    // Conflicting auth for same (signer, ticket) must throw instead of silently replacing
    expect(() => watcher.addBundle(conflictingA, "exit.json")).toThrow(/Conflicting bundle/i);
  });

  it("enforces maxResourceFeeStroops safety ceiling during prepareExitTransaction", async () => {
    const lender = Keypair.random();
    const relayer = Keypair.random();
    const bundle = await signExit(
      buildFixtureExit({
        posternId: SAMPLE_POSTERN,
        poolId: SAMPLE_POOL,
        signer: lender.publicKey(),
        token: TESTNET_NATIVE_XLM_SAC_ID,
        amount: 100_0000000n,
        minGain: 99_0000000n,
        code: SAMPLE_CODE,
        validUntil: 7_000_000,
        ticket: randomBytes32Hex(),
      }),
      lender,
      { networkPassphrase: Networks.TESTNET },
    );

    const mockExpensiveServer = {
      getAccount: vi.fn(async () => new Account(relayer.publicKey(), "100")),
      simulateTransaction: vi.fn(async () => ({
        id: "sim-expensive",
        latestLedger: 6_500_000,
        minResourceFee: "5000000", // 0.5 XLM > 0.2 XLM cap
        result: { auth: [], retval: xdr.ScVal.scvVoid() },
        transactionData: new xdr.SorobanTransactionData({
          ext: xdr.ExtensionPoint.v0(),
          resources: new xdr.SorobanResources({
            footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
            instructions: 0,
            diskReadBytes: 0,
            writeBytes: 0,
          }),
          resourceFee: xdr.Int64.fromString("5000000"),
        }),
        events: [],
      })),
    } as unknown as rpc.Server;

    const res = await prepareExitTransaction(mockExpensiveServer, relayer.publicKey(), bundle, {
      maxResourceFeeStroops: 2_000_000n,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.retryable).toBe(false);
      expect(res.reason).toMatch(/exceeds relayer safety cap/i);
    }
  });
});
