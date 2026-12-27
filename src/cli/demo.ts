import { spawnSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  DEFAULT_TESTNET_RPC,
  buildExit,
  cancelExit,
  createTestnetServer,
  deployContract,
  fundTestnetAccount,
  inspectBundleOffline,
  invokeContract,
  isTicketCancelled,
  isTicketUsed,
  parseContractErrorCode,
  prepareExitTransaction,
  randomBytes32Hex,
  randomPositiveNonce,
  readContract,
  resolveTargetWasmHash,
  signExit,
  tryLand,
  uploadWasm,
  waitForTransaction,
} from "../sdk/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const WASM_DIR = path.join(ROOT_DIR, "target/wasm32v1-none/release");
const EVIDENCE_DIR = path.join(ROOT_DIR, "evidence");

function extractFirstAuthEntryXdrFromEnvelope(envelopeXdr: string): string {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET);
  if (!("operations" in tx)) {
    throw new Error("Expected regular Transaction, got FeeBumpTransaction");
  }
  const op = tx.operations[0];
  if (!op || op.type !== "invokeHostFunction" || !op.auth?.[0]) {
    throw new Error("Expected invokeHostFunction operation with Soroban auth entry");
  }
  return op.auth[0].toXDR("base64");
}

function decodeDiagnosticContractError(diagnosticEventsXdr?: string[]): {
  rawEvents: string[];
  contractErrorCode?: number;
} {
  const rawEvents: string[] = [];
  let contractErrorCode: number | undefined;
  for (const b64 of diagnosticEventsXdr ?? []) {
    try {
      const ev = xdr.DiagnosticEvent.fromXDR(b64, "base64");
      const json = JSON.stringify(ev.toXdrObject(), (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      );
      rawEvents.push(json);
      // Look for scvError -> contractCode
      const match = json.match(/"contractCode":(\d+)/);
      if (match && match[1]) {
        contractErrorCode = Number(match[1]);
      }
      if (contractErrorCode === undefined) {
        const parsed = parseContractErrorCode(json);
        if (parsed !== undefined) contractErrorCode = parsed;
      }
    } catch {
      rawEvents.push(b64);
    }
  }
  return { rawEvents, contractErrorCode };
}

async function readPoolSnapshot(
  server: ReturnType<typeof createTestnetServer>,
  tokenId: string,
  poolId: string,
  posternId: string,
  lender: string,
  borrower: string,
  ticketHex: string,
  readerPublicKey: string,
) {
  const [lenderBalance, borrowerBalance, poolCash, lenderDeposit, totalBorrowed, cancelled, used] =
    await Promise.all([
      readContract<bigint>(
        server,
        tokenId,
        "balance",
        [Address.fromString(lender).toScVal()],
        readerPublicKey,
      ),
      readContract<bigint>(
        server,
        tokenId,
        "balance",
        [Address.fromString(borrower).toScVal()],
        readerPublicKey,
      ),
      readContract<bigint>(server, poolId, "cash", [], readerPublicKey),
      readContract<bigint>(
        server,
        poolId,
        "deposit_of",
        [Address.fromString(lender).toScVal()],
        readerPublicKey,
      ),
      readContract<bigint>(server, poolId, "total_borrowed", [], readerPublicKey),
      isTicketCancelled(server, posternId, lender, ticketHex, readerPublicKey),
      isTicketUsed(server, posternId, lender, ticketHex, readerPublicKey),
    ]);

  return {
    lenderTokenBalance: BigInt(lenderBalance).toString(),
    borrowerTokenBalance: BigInt(borrowerBalance).toString(),
    poolCash: BigInt(poolCash).toString(),
    lenderDeposit: BigInt(lenderDeposit).toString(),
    totalBorrowed: BigInt(totalBorrowed).toString(),
    ticketCancelled: cancelled,
    ticketUsed: used,
  };
}

async function ensureWasmArtifactsBuilt() {
  const required = ["postern.wasm", "test_token.wasm", "lending_fixture.wasm"];
  const missing: string[] = [];
  for (const name of required) {
    try {
      await access(path.join(WASM_DIR, name));
    } catch {
      missing.push(name);
    }
  }
  if (missing.length === 0) return;

  console.log(
    `[postern-demo] Missing Wasm artifacts (${missing.join(", ")}); running 'stellar contract build'...`,
  );
  const res = spawnSync("stellar", ["contract", "build"], {
    cwd: ROOT_DIR,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(
      "Failed to build Soroban Wasm artifacts. Install Stellar CLI 30.1.0+ and run `npm run build:contracts` first.",
    );
  }
}

async function main() {
  await ensureWasmArtifactsBuilt();
  const rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  const server = createTestnetServer(rpcUrl);

  console.log(`[postern-demo] Connecting to Testnet RPC: ${rpcUrl}`);
  const [versionInfo, latestLedger] = await Promise.all([
    server.getVersionInfo(),
    server.getLatestLedger(),
  ]);
  console.log(
    `[postern-demo] RPC protocol=${versionInfo.protocolVersion} latestLedger=${latestLedger.sequence}`,
  );

  // 1. Generate ephemeral Testnet-only identities (never persisted)
  const deployer = Keypair.random();
  const lender = Keypair.random();
  const borrower = Keypair.random();
  const relayerA = Keypair.random();
  const relayerB = Keypair.random();

  const secretGuard = [
    deployer.secret(),
    lender.secret(),
    borrower.secret(),
    relayerA.secret(),
    relayerB.secret(),
  ];

  console.log("[postern-demo] Funding 5 fresh generated Testnet accounts via Friendbot...");
  await Promise.all([
    fundTestnetAccount(deployer.publicKey()),
    fundTestnetAccount(lender.publicKey()),
    fundTestnetAccount(borrower.publicKey()),
    fundTestnetAccount(relayerA.publicKey()),
    fundTestnetAccount(relayerB.publicKey()),
  ]);
  console.log(
    `[postern-demo] Funded accounts:\n` +
      `  deployer: ${deployer.publicKey()}\n` +
      `  lender:   ${lender.publicKey()}\n` +
      `  borrower: ${borrower.publicKey()}\n` +
      `  relayerA: ${relayerA.publicKey()}\n` +
      `  relayerB: ${relayerB.publicKey()}`,
  );

  // 2. Upload & deploy contracts
  const [posternWasm, tokenWasm, poolWasm] = await Promise.all([
    readFile(path.join(WASM_DIR, "postern.wasm")),
    readFile(path.join(WASM_DIR, "test_token.wasm")),
    readFile(path.join(WASM_DIR, "lending_fixture.wasm")),
  ]);

  console.log("[postern-demo] Uploading Wasm artifacts to Testnet...");
  const posternUpload = await uploadWasm(server, deployer, posternWasm);
  const tokenUpload = await uploadWasm(server, deployer, tokenWasm);
  const poolUpload = await uploadWasm(server, deployer, poolWasm);

  console.log("[postern-demo] Deploying immutable adminless Postern, TestToken, and LendingFixture...");
  const posternDeploy = await deployContract(server, deployer, posternUpload.wasmHashHex, []);
  const tokenDeploy = await deployContract(server, deployer, tokenUpload.wasmHashHex, [
    Address.fromString(deployer.publicKey()).toScVal(),
    xdr.ScVal.scvU32(7),
    xdr.ScVal.scvString("Postern Test USD"),
    xdr.ScVal.scvString("PUSD"),
  ]);
  const poolDeploy = await deployContract(server, deployer, poolUpload.wasmHashHex, [
    Address.fromString(tokenDeploy.contractId).toScVal(),
    Address.fromString(deployer.publicKey()).toScVal(),
  ]);

  const resolvedPoolExec = await resolveTargetWasmHash(server, poolDeploy.contractId);
  if (resolvedPoolExec.wasmHashHex !== poolUpload.wasmHashHex) {
    throw new Error("Resolved on-chain pool Wasm hash mismatch!");
  }

  console.log(
    `[postern-demo] Deployed contracts:\n` +
      `  posternId: ${posternDeploy.contractId} (wasm=${posternUpload.wasmHashHex})\n` +
      `  tokenId:   ${tokenDeploy.contractId} (wasm=${tokenUpload.wasmHashHex})\n` +
      `  poolId:    ${poolDeploy.contractId} (wasm=${poolUpload.wasmHashHex})`,
  );

  // 3. Seed pool: mint 2,500 PUSD to lender, 50 PUSD to borrower; lender deposits 2,500 PUSD
  const DEPOSIT_AMT = 2_500_0000000n;
  const EXIT_AMT = 1_000_0000000n;
  const BORROW_CRUNCH_AMT = 2_000_0000000n; // leaves 500 PUSD cash < 1,000 PUSD floor

  console.log("[postern-demo] Minting PUSD and depositing 2,500 PUSD from lender into pool...");
  const mintLenderTx = await invokeContract(server, deployer, tokenDeploy.contractId, "mint", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(DEPOSIT_AMT, { type: "i128" }),
  ]);
  const mintBorrowerTx = await invokeContract(server, deployer, tokenDeploy.contractId, "mint", [
    Address.fromString(borrower.publicKey()).toScVal(),
    nativeToScVal(50_0000000n, { type: "i128" }),
  ]);
  const depositTx = await invokeContract(server, lender, poolDeploy.contractId, "deposit", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(DEPOSIT_AMT, { type: "i128" }),
  ]);
  if (
    mintLenderTx.status !== "SUCCESS" ||
    mintBorrowerTx.status !== "SUCCESS" ||
    depositTx.status !== "SUCCESS"
  ) {
    throw new Error("Setup mint/deposit failed");
  }

  // 4. Lender signs ONE withdrawal authorization (withdraw_available, min_gain = 1,000 PUSD)
  const currentLedger = (await server.getLatestLedger()).sequence;
  const validUntil = currentLedger + 500;
  const primaryTicket = randomBytes32Hex();

  const builtPrimary = buildExit({
    posternId: posternDeploy.contractId,
    signer: lender.publicKey(),
    target: poolDeploy.contractId,
    func: "withdraw_available",
    args: [
      Address.fromString(lender.publicKey()).toScVal(),
      nativeToScVal(EXIT_AMT, { type: "i128" }),
    ],
    terms: {
      token: tokenDeploy.contractId,
      minGain: EXIT_AMT,
      cashBelow: null,
      code: resolvedPoolExec.wasmHashHex,
      validUntil,
      ticket: primaryTicket,
    },
    label: "Decisive floor-protected exit (1,000 PUSD)",
    adapter: "lending-fixture",
  });

  const primaryBundle = await signExit(builtPrimary, lender, {
    networkPassphrase: Networks.TESTNET,
  });

  const inspection = inspectBundleOffline(primaryBundle);
  if (!inspection.valid) {
    throw new Error(`Offline bundle verification failed: ${inspection.errors.join("; ")}`);
  }

  // 5. Preflight succeeds while pool has 2,500 PUSD cash; Relayer A signs prepared Tx1 (holds it)
  console.log("[postern-demo] Step 1: Running preflight simulation for Relayer A (pool cash = 2,500 PUSD)...");
  const prepTx1 = await prepareExitTransaction(server, relayerA.publicKey(), primaryBundle);
  if (!prepTx1.ok) {
    throw new Error(`Expected preflight to succeed before liquidity crunch: ${prepTx1.reason}`);
  }
  const tx1Prepared = prepTx1.prepared.transaction;
  tx1Prepared.sign(relayerA);
  console.log("[postern-demo] Preflight SUCCEEDED. Holding prepared Tx1 while borrower drains liquidity...");

  // 6. Borrower drains 2,000 PUSD -> pool cash drops to 500 PUSD (< 1,000 PUSD floor!)
  console.log("[postern-demo] Step 2: Borrower borrows 2,000 PUSD (pool cash drops to 500 PUSD)...");
  const borrowCrunchTx = await invokeContract(server, borrower, poolDeploy.contractId, "borrow", [
    Address.fromString(borrower.publicKey()).toScVal(),
    nativeToScVal(BORROW_CRUNCH_AMT, { type: "i128" }),
  ]);
  if (borrowCrunchTx.status !== "SUCCESS") {
    throw new Error("Borrower liquidity crunch tx failed");
  }

  const stateBeforeTx1 = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    primaryTicket,
    relayerA.publicKey(),
  );
  console.log("[postern-demo] State before Tx1:", stateBeforeTx1);

  // 7. DECISIVE TX #1: Submit ALREADY-PREPARED Tx1 -> INCLUDED on Testnet and FAILS (GainBelowFloor #10)
  console.log("[postern-demo] Step 3: Submitting Relayer A prepared Tx1 (expect real on-chain FAILED tx with GainBelowFloor rollback)...");
  const sentTx1 = await server.sendTransaction(tx1Prepared);
  if (sentTx1.status === "ERROR") {
    throw new Error(`Unexpected sendTransaction rejection for Tx1: ${JSON.stringify(sentTx1.errorResult)}`);
  }
  const tx1Final = await waitForTransaction(server, sentTx1.hash);
  if (tx1Final.status !== "FAILED") {
    throw new Error(`Expected Tx1 to FAIL on-chain due to payout floor, got ${tx1Final.status}!`);
  }
  const tx1Diag = decodeDiagnosticContractError(tx1Final.diagnosticEventsXdr);
  const tx1OnchainAuthXdr = extractFirstAuthEntryXdrFromEnvelope(tx1Final.envelopeXdr);

  const stateAfterTx1 = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    primaryTicket,
    relayerA.publicKey(),
  );
  if (
    stateAfterTx1.lenderTokenBalance !== stateBeforeTx1.lenderTokenBalance ||
    stateAfterTx1.lenderDeposit !== stateBeforeTx1.lenderDeposit ||
    stateAfterTx1.poolCash !== stateBeforeTx1.poolCash ||
    stateAfterTx1.ticketUsed !== false
  ) {
    throw new Error("Floor rollback invariant violated after Tx1!");
  }
  console.log(
    `[postern-demo] DECISIVE TX #1 INCLUDED & FAILED ON-CHAIN:\n` +
      `  txHash:            ${tx1Final.txHash}\n` +
      `  ledger:            ${tx1Final.ledger}\n` +
      `  feePayer:          ${relayerA.publicKey()}\n` +
      `  contractErrorCode: ${tx1Diag.contractErrorCode ?? "see resultMetaXdr"} (10 = GainBelowFloor)\n` +
      `  floorRollback:     CONFIRMED (lenderBalance=0, lenderDeposit=2500 PUSD, poolCash=500 PUSD, ticketUsed=false)`,
  );

  // 8. Borrower repays 2,000 PUSD -> pool cash returns to 2,500 PUSD
  console.log("[postern-demo] Step 4: Borrower repays 2,000 PUSD (pool cash restored to 2,500 PUSD)...");
  const repayTx = await invokeContract(server, borrower, poolDeploy.contractId, "repay", [
    Address.fromString(borrower.publicKey()).toScVal(),
    nativeToScVal(BORROW_CRUNCH_AMT, { type: "i128" }),
  ]);
  if (repayTx.status !== "SUCCESS") {
    throw new Error("Repay tx failed");
  }

  const stateBeforeTx2 = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    primaryTicket,
    relayerB.publicKey(),
  );

  // 9. DECISIVE TX #2: Unrelated Relayer B submits the BYTE-IDENTICAL Soroban authorization -> SUCCEEDS!
  console.log("[postern-demo] Step 5: Unrelated Relayer B submitting byte-identical Soroban auth...");
  const tx2Res = await tryLand(server, relayerB, primaryBundle);
  if (tx2Res.status !== "landed") {
    throw new Error(`Expected Tx2 to land, got ${JSON.stringify(tx2Res)}`);
  }
  const tx2OnchainAuthXdr = extractFirstAuthEntryXdrFromEnvelope(tx2Res.envelopeXdr);
  const authEntriesByteIdentical =
    tx1OnchainAuthXdr === tx2OnchainAuthXdr && tx2OnchainAuthXdr === primaryBundle.authEntryXdr;
  if (!authEntriesByteIdentical) {
    throw new Error("Auth entry XDR between Tx1 and Tx2 was NOT byte-identical!");
  }
  if (relayerA.publicKey() === relayerB.publicKey() || relayerB.publicKey() === lender.publicKey()) {
    throw new Error("Relayer B must be unrelated to Relayer A and Lender");
  }

  const stateAfterTx2 = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    primaryTicket,
    relayerB.publicKey(),
  );
  if (BigInt(stateAfterTx2.lenderTokenBalance) - BigInt(stateBeforeTx2.lenderTokenBalance) !== EXIT_AMT) {
    throw new Error("Lender payout delta did not equal 1,000 PUSD!");
  }
  console.log(
    `[postern-demo] DECISIVE TX #2 SUCCEEDED FROM UNRELATED FEE PAYER:\n` +
      `  txHash:                   ${tx2Res.txHash}\n` +
      `  ledger:                   ${tx2Res.ledger}\n` +
      `  feePayer (Relayer B):     ${relayerB.publicKey()}\n` +
      `  gain:                     ${tx2Res.gain.toString()} (1,000 PUSD)\n` +
      `  byteIdenticalAuthProof:   ${authEntriesByteIdentical}`,
  );

  // 10. VALIDATE REPLAY PROTECTION (both identical auth AND fresh-nonce same-ticket)
  console.log("[postern-demo] Step 6: Validating replay protection on Testnet...");
  const replaySameAuth = await prepareExitTransaction(server, relayerB.publicKey(), primaryBundle);
  if (replaySameAuth.ok) {
    throw new Error("Replay with identical signed auth unexpectedly succeeded!");
  }

  // Also test fresh host nonce with the SAME ticket to prove contract-level persistent TicketAlreadyUsed (#5)
  const freshNonceSameTicketBundle = await signExit(builtPrimary, lender, {
    networkPassphrase: Networks.TESTNET,
  });
  const replaySameTicket = await prepareExitTransaction(
    server,
    relayerB.publicKey(),
    freshNonceSameTicketBundle,
  );
  if (replaySameTicket.ok || replaySameTicket.contractErrorCode !== 5) {
    throw new Error(
      `Expected TicketAlreadyUsed (#5) on same-ticket replay, got ${JSON.stringify(replaySameTicket)}`,
    );
  }
  console.log(
    `[postern-demo] Replay protection confirmed: sameAuth rejected (${replaySameAuth.reason.slice(0, 80)}), ` +
      `fresh-nonce same-ticket rejected with ContractError #${replaySameTicket.contractErrorCode} (${replaySameTicket.errorName})`,
  );

  // 11. VALIDATE DURABLE CANCELLATION
  console.log("[postern-demo] Step 7: Validating durable cancellation on Testnet...");
  const cancelTicket = randomBytes32Hex();
  const builtCancel = buildExit({
    posternId: posternDeploy.contractId,
    signer: lender.publicKey(),
    target: poolDeploy.contractId,
    func: "withdraw",
    args: [
      Address.fromString(lender.publicKey()).toScVal(),
      nativeToScVal(500_0000000n, { type: "i128" }),
    ],
    terms: {
      token: tokenDeploy.contractId,
      minGain: 500_0000000n,
      cashBelow: null,
      code: resolvedPoolExec.wasmHashHex,
      validUntil: (await server.getLatestLedger()).sequence + 500,
      ticket: cancelTicket,
    },
    label: "Cancelled exit validation",
    adapter: "lending-fixture",
  });
  const cancelBundle = await signExit(builtCancel, lender);

  const cancelTx = await cancelExit(server, lender, posternDeploy.contractId, cancelTicket);
  if (cancelTx.status !== "SUCCESS") {
    throw new Error("cancel() transaction failed");
  }
  const cancelledFlag = await isTicketCancelled(
    server,
    posternDeploy.contractId,
    lender.publicKey(),
    cancelTicket,
    relayerB.publicKey(),
  );
  if (!cancelledFlag) {
    throw new Error("is_cancelled returned false after cancel()");
  }
  const cancelledPreflight = await prepareExitTransaction(server, relayerB.publicKey(), cancelBundle);
  if (cancelledPreflight.ok || cancelledPreflight.contractErrorCode !== 4) {
    throw new Error(
      `Expected TicketCancelled (#4) after cancel(), got ${JSON.stringify(cancelledPreflight)}`,
    );
  }
  console.log(
    `[postern-demo] Cancellation confirmed: cancelTx=${cancelTx.txHash} (ledger ${cancelTx.ledger}), ` +
      `is_cancelled=true, preflight rejected with ContractError #${cancelledPreflight.contractErrorCode} (${cancelledPreflight.errorName})`,
  );

  // 12. VALIDATE EARLY MODE (`cash_below`)
  console.log("[postern-demo] Step 8: Validating early mode (cash_below = 1,000 PUSD) on Testnet...");
  // Current pool cash = 1,500 PUSD. Pre-sign early-mode exit OFFLINE with cash_below = 1,000 PUSD
  const earlyTicket = randomBytes32Hex();
  const EARLY_EXIT_AMT = 500_0000000n;
  const EARLY_CASH_THRESHOLD = 1_000_0000000n;
  const builtEarly = buildExit({
    posternId: posternDeploy.contractId,
    signer: lender.publicKey(),
    target: poolDeploy.contractId,
    func: "withdraw",
    args: [
      Address.fromString(lender.publicKey()).toScVal(),
      nativeToScVal(EARLY_EXIT_AMT, { type: "i128" }),
    ],
    terms: {
      token: tokenDeploy.contractId,
      minGain: EARLY_EXIT_AMT,
      cashBelow: EARLY_CASH_THRESHOLD,
      code: resolvedPoolExec.wasmHashHex,
      validUntil: (await server.getLatestLedger()).sequence + 500,
      ticket: earlyTicket,
    },
    label: "Early-mode cash-threshold exit (500 PUSD when cash < 1,000 PUSD)",
    adapter: "lending-fixture",
  });
  const earlyBundle = await signExit(builtEarly, lender);

  // While cash is 1,500 PUSD (>= 1,000), preflight MUST reject with CashNotBelowThreshold (#8)
  const earlyBlockedPreflight = await prepareExitTransaction(
    server,
    relayerB.publicKey(),
    earlyBundle,
  );
  if (earlyBlockedPreflight.ok || earlyBlockedPreflight.contractErrorCode !== 8) {
    throw new Error(
      `Expected CashNotBelowThreshold (#8) while poolCash=1500 >= 1000, got ${JSON.stringify(earlyBlockedPreflight)}`,
    );
  }

  // Borrower borrows 600 PUSD -> pool cash drops to 900 PUSD (< 1,000 PUSD threshold)
  const earlyBorrowTx = await invokeContract(server, borrower, poolDeploy.contractId, "borrow", [
    Address.fromString(borrower.publicKey()).toScVal(),
    nativeToScVal(600_0000000n, { type: "i128" }),
  ]);
  if (earlyBorrowTx.status !== "SUCCESS") {
    throw new Error("Early-mode borrow trigger tx failed");
  }

  const stateBeforeEarly = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    earlyTicket,
    relayerB.publicKey(),
  );

  // Now unrelated Relayer B lands the pre-signed early-mode exit!
  const earlyLandRes = await tryLand(server, relayerB, earlyBundle);
  if (earlyLandRes.status !== "landed") {
    throw new Error(`Expected early-mode exit to land, got ${JSON.stringify(earlyLandRes)}`);
  }

  const stateAfterEarly = await readPoolSnapshot(
    server,
    tokenDeploy.contractId,
    poolDeploy.contractId,
    posternDeploy.contractId,
    lender.publicKey(),
    borrower.publicKey(),
    earlyTicket,
    relayerB.publicKey(),
  );
  console.log(
    `[postern-demo] Early mode confirmed: blocked at cash=1500 (#8 CashNotBelowThreshold), ` +
      `landed after borrow at cash=900: tx=${earlyLandRes.txHash} (ledger ${earlyLandRes.ledger}, gain=${earlyLandRes.gain})`,
  );

  // 12b. SIDE-BY-SIDE WRITE-OFF COMPARISON (Postern floor-protected vs plain unwrapped signed withdrawal)
  console.log(
    "[postern-demo] Step 9: Side-by-side comparison after 400 PUSD write-off (Postern 990 floor vs plain unwrapped withdrawal)...",
  );
  const lossTicket = randomBytes32Hex();
  const lossValidUntil = (await server.getLatestLedger()).sequence + 500;
  const LOSS_FLOOR = 990_0000000n;
  const LOSS_REQUESTED = EXIT_AMT; // 1,000 PUSD

  // Sign BOTH authorizations BEFORE the 400 PUSD write-off occurs:
  // (A) Postern-wrapped exit with 990 PUSD payout floor
  const lossBundle = await signExit(
    buildExit({
      ...builtPrimary,
      terms: {
        token: tokenDeploy.contractId,
        minGain: LOSS_FLOOR,
        code: resolvedPoolExec.wasmHashHex,
        validUntil: lossValidUntil,
        ticket: lossTicket,
      },
      label: "Exit after 400 PUSD write-off (990 PUSD floor)",
    }),
    lender,
  );

  // (B) Plain, unwrapped Blend-like fixture withdrawal (`pool.withdraw_available(lender, 1,000 PUSD)`)
  //     with NO Postern wrapper / NO payout floor, signed by the same lender for any fee payer.
  const plainNonce = randomPositiveNonce();
  const plainTargetArgs = [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(LOSS_REQUESTED, { type: "i128" }),
  ];
  const plainInvokeArgs = new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(poolDeploy.contractId).toScAddress(),
    functionName: "withdraw_available",
    args: plainTargetArgs,
  });
  const plainUnsignedAuth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(lender.publicKey()).toScAddress(),
        nonce: xdr.Int64.fromString(plainNonce.toString()),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVec([]),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function:
        xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(plainInvokeArgs),
      subInvocations: [],
    }),
  });
  const plainSignedAuth = await authorizeEntry(
    plainUnsignedAuth,
    lender,
    lossValidUntil,
    Networks.TESTNET,
  );
  const plainAuthEntryXdr = plainSignedAuth.toXDR("base64");

  // Apply 400 PUSD write-off & repay remaining 200 PUSD debt so pool cash = lender deposit = 600 PUSD
  const loss = await invokeContract(server, deployer, poolDeploy.contractId, "write_off", [
    Address.fromString(borrower.publicKey()).toScVal(),
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(400_0000000n, { type: "i128" }),
  ]);
  if (loss.status !== "SUCCESS") throw new Error("Fixture write-off did not land");
  const lastRepayment = await invokeContract(server, borrower, poolDeploy.contractId, "repay", [
    Address.fromString(borrower.publicKey()).toScVal(),
    nativeToScVal(200_0000000n, { type: "i128" }),
  ]);
  if (lastRepayment.status !== "SUCCESS") {
    throw new Error("Fixture's remaining repayment did not land");
  }

  const snapshotLoss = () =>
    readPoolSnapshot(
      server,
      tokenDeploy.contractId,
      poolDeploy.contractId,
      posternDeploy.contractId,
      lender.publicKey(),
      borrower.publicKey(),
      lossTicket,
      relayerB.publicKey(),
    );
  const afterWriteOff = await snapshotLoss();

  // Side A: Floor-protected Postern exit is refused in SAFE PREFLIGHT (#10 GainBelowFloor) -> position preserved
  const refused = await prepareExitTransaction(server, relayerB.publicKey(), lossBundle);
  const afterRefusal = await snapshotLoss();
  if (
    refused.ok ||
    refused.contractErrorCode !== 10 ||
    afterWriteOff.lenderDeposit !== "6000000000" ||
    afterWriteOff.poolCash !== "6000000000" ||
    afterRefusal.lenderDeposit !== afterWriteOff.lenderDeposit ||
    afterRefusal.lenderTokenBalance !== afterWriteOff.lenderTokenBalance ||
    afterRefusal.poolCash !== afterWriteOff.poolCash ||
    afterRefusal.ticketUsed
  ) {
    throw new Error("Expected a floor refusal with the remaining 600 PUSD position intact");
  }
  console.log(
    `[postern-demo] Side A (Postern floor): 400 PUSD written off (tx=${loss.txHash}). ` +
      `Safe preflight REFUSED 600 PUSD against 990 PUSD floor (#10 GainBelowFloor); 600 PUSD position preserved intact.`,
  );

  // Side B: From the EXACT SAME starting state (`afterRefusal === afterWriteOff`), unrelated fee payer
  //         Relayer B submits the plain signed unwrapped withdrawal -> ACCEPTED ON-CHAIN at 600 PUSD (400 PUSD haircut)!
  const relayerBAccount = await server.getAccount(relayerB.publicKey());
  const plainTx = new TransactionBuilder(relayerBAccount, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(plainInvokeArgs),
        auth: [xdr.SorobanAuthorizationEntry.fromXDR(plainAuthEntryXdr, "base64")],
      }),
    )
    .setTimeout(60)
    .build();

  const plainSim = await server.simulateTransaction(plainTx);
  if (!rpc.Api.isSimulationSuccess(plainSim)) {
    throw new Error(
      `Expected plain unwrapped withdrawal simulation to accept 600 PUSD, got error: ${plainSim.error}`,
    );
  }
  const plainAssembled = rpc.assembleTransaction(plainTx, plainSim).build();
  plainAssembled.sign(relayerB);

  const plainSent = await server.sendTransaction(plainAssembled);
  if (plainSent.status === "ERROR") {
    throw new Error(
      `Plain unwrapped withdrawal sendTransaction failed: ${plainSent.errorResult?.result.type ?? plainSent.status}`,
    );
  }
  const plainFinal = await waitForTransaction(server, plainSent.hash);
  if (plainFinal.status !== "SUCCESS" || !plainFinal.returnValue) {
    throw new Error(`Expected plain unwrapped withdrawal to succeed on-chain, got ${plainFinal.status}`);
  }
  const plainAcceptedPayout = BigInt(scValToNative(plainFinal.returnValue));
  const plainOnchainAuthXdr = extractFirstAuthEntryXdrFromEnvelope(plainFinal.envelopeXdr);
  const afterPlainWithdrawal = await snapshotLoss();

  if (
    plainAcceptedPayout !== 600_0000000n ||
    plainOnchainAuthXdr !== plainAuthEntryXdr ||
    BigInt(afterPlainWithdrawal.lenderTokenBalance) - BigInt(afterRefusal.lenderTokenBalance) !==
      600_0000000n ||
    afterPlainWithdrawal.lenderDeposit !== "0" ||
    afterPlainWithdrawal.poolCash !== "0"
  ) {
    throw new Error(
      `Unexpected plain withdrawal outcome: payout=${plainAcceptedPayout}, after=${JSON.stringify(afterPlainWithdrawal)}`,
    );
  }
  console.log(
    `[postern-demo] Side B (Plain unwrapped withdrawal from identical state): ` +
      `unrelated Relayer B (${relayerB.publicKey()}) LANDED tx=${plainFinal.txHash} (ledger ${plainFinal.ledger}), ` +
      `paying 600 PUSD after the 400 PUSD write-off and closing the remaining position.`,
  );

  // 12c. VALIDATE PERMISSIONLESS ZERO-CUSTODY `exit_with_tip` (Step 10)
  console.log(
    "[postern-demo] Step 10: Validating permissionless zero-custody exit_with_tip (95 PUSD net floor + 5 PUSD keeper tip)...",
  );
  const TIP_DEPOSIT_AMT = 100_0000000n;
  const TIP_NET_FLOOR = 95_0000000n;
  const TIP_AMOUNT = 5_0000000n;
  const tipMintTx = await invokeContract(server, deployer, tokenDeploy.contractId, "mint", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(TIP_DEPOSIT_AMT, { type: "i128" }),
  ]);
  const tipDepTx = await invokeContract(server, lender, poolDeploy.contractId, "deposit", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(TIP_DEPOSIT_AMT, { type: "i128" }),
  ]);
  if (tipMintTx.status !== "SUCCESS" || tipDepTx.status !== "SUCCESS") {
    throw new Error("Setup mint/deposit for exit_with_tip validation failed");
  }

  const tipTicket = randomBytes32Hex();
  const tipValidUntil = (await server.getLatestLedger()).sequence + 500;
  const tipBundle = await signExit(
    buildExit({
      posternId: posternDeploy.contractId,
      signer: lender.publicKey(),
      target: poolDeploy.contractId,
      func: "withdraw",
      args: [
        Address.fromString(lender.publicKey()).toScVal(),
        nativeToScVal(TIP_DEPOSIT_AMT, { type: "i128" }),
      ],
      terms: {
        token: tokenDeploy.contractId,
        minGain: TIP_NET_FLOOR,
        cashBelow: null,
        code: resolvedPoolExec.wasmHashHex,
        validUntil: tipValidUntil,
        ticket: tipTicket,
      },
      relayerTip: TIP_AMOUNT,
      label: "Permissionless relayer tip exit (95 PUSD net + 5 PUSD keeper tip)",
      adapter: "lending-fixture",
    }),
    lender,
  );
  const tipOffline = inspectBundleOffline(tipBundle);
  if (!tipOffline.valid) {
    throw new Error(`Tip bundle offline check failed: ${tipOffline.errors.join("; ")}`);
  }

  const readBal = (addr: string) =>
    readContract<bigint>(
      server,
      tokenDeploy.contractId,
      "balance",
      [Address.fromString(addr).toScVal()],
      relayerB.publicKey(),
    );
  const [lenderBeforeTip, relayerBeforeTip, posternBeforeTip] = await Promise.all([
    readBal(lender.publicKey()),
    readBal(relayerB.publicKey()),
    readBal(posternDeploy.contractId),
  ]);

  const tipLandRes = await tryLand(server, relayerB, tipBundle);
  if (tipLandRes.status !== "landed") {
    throw new Error(`Expected exit_with_tip to land, got ${JSON.stringify(tipLandRes)}`);
  }
  const [lenderAfterTip, relayerAfterTip, posternAfterTip] = await Promise.all([
    readBal(lender.publicKey()),
    readBal(relayerB.publicKey()),
    readBal(posternDeploy.contractId),
  ]);
  if (
    BigInt(lenderAfterTip) - BigInt(lenderBeforeTip) !== TIP_NET_FLOOR ||
    BigInt(relayerAfterTip) - BigInt(relayerBeforeTip) !== TIP_AMOUNT ||
    BigInt(posternAfterTip) !== 0n
  ) {
    throw new Error("exit_with_tip balance/custody invariant violated on Testnet!");
  }
  console.log(
    `[postern-demo] exit_with_tip confirmed: tx=${tipLandRes.txHash} (ledger ${tipLandRes.ledger}), ` +
      `lenderNet=+95 PUSD, relayerBTip=+5 PUSD, posternBalance=0 PUSD`,
  );

  // 13. Assemble public evidence (strictly zero secrets)
  const evidence = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    network: "testnet",
    networkPassphrase: Networks.TESTNET,
    rpcUrl,
    rpcVersion: versionInfo.version,
    protocolVersion: versionInfo.protocolVersion,
    contracts: {
      postern: {
        contractId: posternDeploy.contractId,
        wasmHash: posternUpload.wasmHashHex,
        uploadTxHash: posternUpload.txHash,
        uploadLedger: posternUpload.ledger,
        deployTxHash: posternDeploy.txHash,
        deployLedger: posternDeploy.ledger,
        immutableAdminless: true,
      },
      testToken: {
        contractId: tokenDeploy.contractId,
        wasmHash: tokenUpload.wasmHashHex,
        uploadTxHash: tokenUpload.txHash,
        deployTxHash: tokenDeploy.txHash,
        deployLedger: tokenDeploy.ledger,
        symbol: "PUSD",
        decimals: 7,
      },
      lendingFixture: {
        contractId: poolDeploy.contractId,
        wasmHash: poolUpload.wasmHashHex,
        resolvedOnChainWasmHash: resolvedPoolExec.wasmHashHex,
        isExternalRef: resolvedPoolExec.isExternalRef,
        uploadTxHash: poolUpload.txHash,
        deployTxHash: poolDeploy.txHash,
        deployLedger: poolDeploy.ledger,
      },
    },
    accountsPublicOnly: {
      deployer: deployer.publicKey(),
      lender: lender.publicKey(),
      borrower: borrower.publicKey(),
      relayerA: relayerA.publicKey(),
      relayerB: relayerB.publicKey(),
    },
    setupTransactions: {
      mintLenderTxHash: mintLenderTx.txHash,
      mintLenderLedger: mintLenderTx.ledger,
      mintBorrowerTxHash: mintBorrowerTx.txHash,
      mintBorrowerLedger: mintBorrowerTx.ledger,
      depositTxHash: depositTx.txHash,
      depositLedger: depositTx.ledger,
    },
    decisiveDemo: {
      signedExitBundle: primaryBundle,
      offlineVerification: inspection,
      preflightSucceededBeforeLiquidityShift: true,
      liquidityDrainTx: {
        txHash: borrowCrunchTx.txHash,
        ledger: borrowCrunchTx.ledger,
        borrowedAmount: BORROW_CRUNCH_AMT.toString(),
      },
      tx1IncludedFailure: {
        executionMode: "included_onchain_failure",
        txHash: tx1Final.txHash,
        ledger: tx1Final.ledger,
        status: tx1Final.status,
        feePayer: relayerA.publicKey(),
        contractErrorCode: tx1Diag.contractErrorCode ?? null,
        expectedErrorName: "GainBelowFloor",
        authEntryXdr: tx1OnchainAuthXdr,
        envelopeXdr: tx1Final.envelopeXdr,
        resultXdr: tx1Final.resultXdr,
        resultMetaXdr: tx1Final.resultMetaXdr,
        beforeState: stateBeforeTx1,
        afterState: stateAfterTx1,
        floorRollbackVerified: true,
      },
      liquidityRepayTx: {
        txHash: repayTx.txHash,
        ledger: repayTx.ledger,
        repaidAmount: BORROW_CRUNCH_AMT.toString(),
      },
      tx2UnrelatedRelayerSuccess: {
        txHash: tx2Res.txHash,
        ledger: tx2Res.ledger,
        status: "SUCCESS",
        feePayer: relayerB.publicKey(),
        gain: tx2Res.gain.toString(),
        authEntryXdr: tx2OnchainAuthXdr,
        envelopeXdr: tx2Res.envelopeXdr,
        resultXdr: tx2Res.resultXdr,
        resultMetaXdr: tx2Res.resultMetaXdr,
        beforeState: stateBeforeTx2,
        afterState: stateAfterTx2,
      },
      byteIdenticalAuthVerified: authEntriesByteIdentical,
      unrelatedFeePayerVerified:
        relayerB.publicKey() !== relayerA.publicKey() && relayerB.publicKey() !== lender.publicKey(),
    },
    validations: {
      writeOffFloor: {
        txHash: loss.txHash,
        ledger: loss.ledger,
        envelopeXdr: loss.envelopeXdr,
        resultXdr: loss.resultXdr,
        repayTxHash: lastRepayment.txHash,
        repayLedger: lastRepayment.ledger,
        repayEnvelopeXdr: lastRepayment.envelopeXdr,
        repayResultXdr: lastRepayment.resultXdr,
        executionMode: "safe_preflight_refusal",
        refusedErrorCode: refused.contractErrorCode,
        refusedErrorName: refused.errorName ?? "GainBelowFloor",
        refusedReason: refused.reason,
        signedExitBundle: lossBundle,
        afterWriteOff,
        afterRefusal,
        plainUnwrappedComparison: {
          executionMode: "included_onchain_success",
          target: poolDeploy.contractId,
          func: "withdraw_available",
          requestedAmount: LOSS_REQUESTED.toString(),
          acceptedPayout: plainAcceptedPayout.toString(),
          haircutRealized: (LOSS_REQUESTED - plainAcceptedPayout).toString(),
          signer: lender.publicKey(),
          feePayer: relayerB.publicKey(),
          nonce: plainNonce.toString(),
          signatureExpirationLedger: lossValidUntil,
          txHash: plainFinal.txHash,
          ledger: plainFinal.ledger,
          status: plainFinal.status,
          authEntryXdr: plainOnchainAuthXdr,
          envelopeXdr: plainFinal.envelopeXdr,
          resultXdr: plainFinal.resultXdr,
          resultMetaXdr: plainFinal.resultMetaXdr,
          beforeState: afterRefusal,
          afterState: afterPlainWithdrawal,
        },
      },
      replayProtection: {
        sameAuthPreflightRejected: !replaySameAuth.ok,
        sameAuthReason: replaySameAuth.reason,
        freshNonceSameTicketRejected: !replaySameTicket.ok,
        freshNonceSameTicketErrorCode: replaySameTicket.contractErrorCode,
        freshNonceSameTicketErrorName: replaySameTicket.errorName,
      },
      durableCancellation: {
        ticketHex: cancelTicket,
        cancelTxHash: cancelTx.txHash,
        cancelLedger: cancelTx.ledger,
        isCancelledOnChain: cancelledFlag,
        exitPreflightRejected: !cancelledPreflight.ok,
        exitPreflightErrorCode: cancelledPreflight.contractErrorCode,
        exitPreflightErrorName: cancelledPreflight.errorName,
        cancelEnvelopeXdr: cancelTx.envelopeXdr,
        cancelResultXdr: cancelTx.resultXdr,
      },
      earlyModeCashBelow: {
        ticketHex: earlyTicket,
        cashBelowThreshold: EARLY_CASH_THRESHOLD.toString(),
        blockedAtHighCashErrorCode: earlyBlockedPreflight.contractErrorCode,
        blockedAtHighCashErrorName: earlyBlockedPreflight.errorName,
        triggerBorrowTxHash: earlyBorrowTx.txHash,
        triggerBorrowLedger: earlyBorrowTx.ledger,
        landedTxHash: earlyLandRes.txHash,
        landedLedger: earlyLandRes.ledger,
        landedFeePayer: earlyLandRes.feePayer,
        landedGain: earlyLandRes.gain.toString(),
        beforeState: stateBeforeEarly,
        afterState: stateAfterEarly,
        signedExitBundle: earlyBundle,
        envelopeXdr: earlyLandRes.envelopeXdr,
        resultXdr: earlyLandRes.resultXdr,
      },
      permissionlessRelayerTip: {
        ticketHex: tipTicket,
        relayerTip: TIP_AMOUNT.toString(),
        minGainNet: TIP_NET_FLOOR.toString(),
        landedTxHash: tipLandRes.txHash,
        landedLedger: tipLandRes.ledger,
        landedFeePayer: tipLandRes.feePayer,
        landedNetGain: tipLandRes.gain.toString(),
        lenderBalanceBefore: BigInt(lenderBeforeTip).toString(),
        lenderBalanceAfter: BigInt(lenderAfterTip).toString(),
        relayerBalanceBefore: BigInt(relayerBeforeTip).toString(),
        relayerBalanceAfter: BigInt(relayerAfterTip).toString(),
        posternBalanceBefore: BigInt(posternBeforeTip).toString(),
        posternBalanceAfter: BigInt(posternAfterTip).toString(),
        signedExitBundle: tipBundle,
        envelopeXdr: tipLandRes.envelopeXdr,
        resultXdr: tipLandRes.resultXdr,
        resultMetaXdr: tipLandRes.resultMetaXdr,
      },
    },
  };

  const evidenceJson = JSON.stringify(
    evidence,
    (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    2,
  );
  for (const s of secretGuard) {
    if (evidenceJson.includes(s)) {
      throw new Error("SECURITY GUARD TRIPPED: secret key detected in evidence output!");
    }
  }

  await mkdir(EVIDENCE_DIR, { recursive: true });
  await writeFile(path.join(EVIDENCE_DIR, "testnet-demo.json"), evidenceJson + "\n", "utf8");
  await writeFile(
    path.join(EVIDENCE_DIR, "signed-exit-bundle.json"),
    JSON.stringify(primaryBundle, null, 2) + "\n",
    "utf8",
  );
  await writeFile(
    path.join(EVIDENCE_DIR, "testnet-deployment.json"),
    JSON.stringify(
      {
        network: "testnet",
        rpcUrl,
        updatedAt: evidence.generatedAt,
        posternId: posternDeploy.contractId,
        posternWasmHash: posternUpload.wasmHashHex,
        tokenId: tokenDeploy.contractId,
        tokenWasmHash: tokenUpload.wasmHashHex,
        poolId: poolDeploy.contractId,
        poolWasmHash: poolUpload.wasmHashHex,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  console.log("\n[postern-demo] ALL CHECKS PASSED! Public evidence saved to evidence/testnet-demo.json");
}

main().catch((err) => {
  console.error("[postern-demo] FAILED:", err);
  process.exit(1);
});
