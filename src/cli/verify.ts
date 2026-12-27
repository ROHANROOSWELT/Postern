import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  buildAuthorizationEntryPreimage,
  hash,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { createTestnetServer, inspectBundleOffline, resolveTargetWasmHash } from "../sdk/index.js";
import type { SignedExitBundle } from "../sdk/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");

const SECRET_KEY_PATTERN = /\bS[A-Z2-7]{55}\b/;

function verifyEnvelopeHash(envelopeXdr: string, expectedHash: string, passphrase: string) {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, passphrase);
  assert.equal(Buffer.from(tx.hash()).toString("hex"), expectedHash, "Envelope hash mismatch");
  return tx;
}

function extractFirstAuthXdr(envelopeXdr: string, passphrase: string): string {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, passphrase);
  if (!("operations" in tx)) {
    throw new Error("Expected regular Transaction");
  }
  const op = tx.operations[0];
  assert.ok(op && op.type === "invokeHostFunction", "Expected invokeHostFunction operation");
  assert.equal(op.auth?.length, 1, "Expected exactly 1 Soroban auth entry");
  return op.auth[0]!.toXDR("base64");
}

function parseContractEvents(resultMetaXdr: string) {
  const meta = xdr.TransactionMeta.fromXDR(resultMetaXdr, "base64");
  const events: Array<{ contract: string; topics: unknown[]; data: unknown }> = [];
  if (meta.type === "v4") {
    for (const op of meta.v4.operations) {
      for (const ev of op.events) {
        if (!ev.contractId) continue;
        events.push({
          contract: StrKey.encodeContract(ev.contractId.value),
          topics: ev.body.v0.topics.map((t) => scValToNative(t)),
          data: scValToNative(ev.body.v0.data),
        });
      }
    }
  } else if (meta.type === "v3" && meta.v3.sorobanMeta) {
    for (const ev of meta.v3.sorobanMeta.events) {
      if (!ev.contractId) continue;
      events.push({
        contract: StrKey.encodeContract(ev.contractId.value),
        topics: ev.body.v0.topics.map((t) => scValToNative(t)),
        data: scValToNative(ev.body.v0.data),
      });
    }
  }
  return events;
}

function parseReturnValue(resultMetaXdr: string): unknown {
  const meta = xdr.TransactionMeta.fromXDR(resultMetaXdr, "base64");
  if (meta.type === "v4" && meta.v4.sorobanMeta?.returnValue) {
    return scValToNative(meta.v4.sorobanMeta.returnValue);
  }
  if (meta.type === "v3" && meta.v3.sorobanMeta?.returnValue) {
    return scValToNative(meta.v3.sorobanMeta.returnValue);
  }
  return undefined;
}

async function verifyPrimaryDemoEvidence(evidencePath: string) {
  const raw = await readFile(evidencePath, "utf8");
  assert.ok(
    !SECRET_KEY_PATTERN.test(raw),
    `SECURITY FAILURE: secret key pattern detected in ${evidencePath}`,
  );

  const evidence = JSON.parse(raw);
  assert.equal(evidence.network, "testnet");
  assert.equal(evidence.networkPassphrase, Networks.TESTNET);

  const bundle: SignedExitBundle = evidence.decisiveDemo.signedExitBundle;
  const inspection = inspectBundleOffline(bundle);
  assert.equal(
    inspection.valid,
    true,
    `Offline signed bundle verification failed: ${inspection.errors.join("; ")}`,
  );
  assert.equal(inspection.signatureVerified, true, "Ed25519 signature verification failed");

  // Verify Tx1 (included on-chain failure after preflight succeeded + liquidity drop)
  const tx1 = evidence.decisiveDemo.tx1IncludedFailure;
  const tx1Parsed = verifyEnvelopeHash(tx1.envelopeXdr, tx1.txHash, Networks.TESTNET);
  assert.ok("source" in tx1Parsed);
  assert.equal(tx1Parsed.source, evidence.accountsPublicOnly.relayerA);
  const tx1Result = xdr.TransactionResult.fromXDR(tx1.resultXdr, "base64");
  assert.equal(tx1Result.result.type, "txFailed", "Tx1 must be an included on-chain txFailed");
  const tx1Auth = extractFirstAuthXdr(tx1.envelopeXdr, Networks.TESTNET);

  // Verify floor rollback preserved exact state
  assert.equal(tx1.beforeState.lenderTokenBalance, tx1.afterState.lenderTokenBalance);
  assert.equal(tx1.beforeState.lenderDeposit, tx1.afterState.lenderDeposit);
  assert.equal(tx1.beforeState.poolCash, tx1.afterState.poolCash);
  assert.equal(tx1.afterState.ticketUsed, false);

  // Verify Tx2 (byte-identical auth submitted by unrelated Relayer B -> succeeds)
  const tx2 = evidence.decisiveDemo.tx2UnrelatedRelayerSuccess;
  const tx2Parsed = verifyEnvelopeHash(tx2.envelopeXdr, tx2.txHash, Networks.TESTNET);
  assert.ok("source" in tx2Parsed);
  assert.equal(tx2Parsed.source, evidence.accountsPublicOnly.relayerB);
  assert.notEqual(tx2Parsed.source, tx1Parsed.source, "Relayer B must differ from Relayer A");
  assert.notEqual(tx2Parsed.source, bundle.signer, "Relayer B must differ from Lender");
  const tx2Result = xdr.TransactionResult.fromXDR(tx2.resultXdr, "base64");
  assert.equal(tx2Result.result.type, "txSuccess", "Tx2 must be txSuccess");
  const tx2Auth = extractFirstAuthXdr(tx2.envelopeXdr, Networks.TESTNET);

  // Byte-identical SorobanAuthorizationEntry across Tx1, Tx2, and standalone bundle!
  assert.equal(tx1Auth, tx2Auth, "Tx1 and Tx2 SorobanAuthorizationEntry must be byte-identical");
  assert.equal(tx2Auth, bundle.authEntryXdr, "Bundle authEntryXdr must match on-chain XDR");

  // Verify return value & Postern ExitReceipt event in Tx2 resultMetaXdr
  const tx2Ret = BigInt(parseReturnValue(tx2.resultMetaXdr) as bigint);
  assert.equal(tx2Ret, BigInt(tx2.gain));
  assert.ok(tx2Ret >= BigInt(bundle.terms.minGain), "Payout must satisfy signed min_gain floor");
  assert.equal(
    BigInt(tx2.afterState.lenderTokenBalance) - BigInt(tx2.beforeState.lenderTokenBalance),
    tx2Ret,
  );
  assert.equal(tx2.afterState.ticketUsed, true);

  const tx2Events = parseContractEvents(tx2.resultMetaXdr);
  const receipt = tx2Events.find(
    (ev) =>
      ev.contract === evidence.contracts.postern.contractId &&
      ev.topics[0] === "postern" &&
      ev.topics[1] === "exit",
  );
  assert.ok(receipt, "Missing Postern ExitReceipt event in Tx2 resultMetaXdr");
  const receiptData = receipt.data as Record<string, unknown>;
  assert.equal(BigInt(receiptData.gain as bigint), tx2Ret);
  assert.equal(receiptData.token, bundle.terms.token);
  assert.equal(receiptData.func, bundle.func);
  assert.equal(Number(receiptData.ledger), tx2.ledger);
  if ("min_gain" in receiptData) {
    assert.equal(BigInt(receiptData.min_gain as bigint), BigInt(bundle.terms.minGain));
  }
  if ("valid_until" in receiptData) {
    assert.equal(Number(receiptData.valid_until), bundle.terms.validUntil);
  }

  // Verify replay, cancel, and early-mode evidence
  assert.equal(evidence.validations.replayProtection.sameAuthPreflightRejected, true);
  assert.equal(evidence.validations.replayProtection.freshNonceSameTicketRejected, true);
  assert.equal(evidence.validations.replayProtection.freshNonceSameTicketErrorCode, 5);

  const cancelEv = evidence.validations.durableCancellation;
  verifyEnvelopeHash(cancelEv.cancelEnvelopeXdr, cancelEv.cancelTxHash, Networks.TESTNET);
  assert.equal(
    xdr.TransactionResult.fromXDR(cancelEv.cancelResultXdr, "base64").result.type,
    "txSuccess",
  );
  assert.equal(cancelEv.isCancelledOnChain, true);
  assert.equal(cancelEv.exitPreflightRejected, true);
  assert.equal(cancelEv.exitPreflightErrorCode, 4);

  const earlyEv = evidence.validations.earlyModeCashBelow;
  const earlyInspect = inspectBundleOffline(earlyEv.signedExitBundle);
  assert.equal(earlyInspect.valid, true, "Early-mode bundle offline verification failed");
  assert.equal(earlyEv.blockedAtHighCashErrorCode, 8);
  verifyEnvelopeHash(earlyEv.envelopeXdr, earlyEv.landedTxHash, Networks.TESTNET);
  assert.equal(
    xdr.TransactionResult.fromXDR(earlyEv.resultXdr, "base64").result.type,
    "txSuccess",
  );

  const loss = evidence.validations.writeOffFloor;
  if (loss) {
    const writeOff = verifyEnvelopeHash(loss.envelopeXdr, loss.txHash, Networks.TESTNET);
    assert.equal(xdr.TransactionResult.fromXdr(loss.resultXdr, "base64").result.type, "txSuccess");
    assert.ok("operations" in writeOff);
    const op = writeOff.operations[0];
    assert.ok(op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract");
    const invocation = op.func.invokeContract;
    assert.equal(invocation.functionName.toString(), "write_off");
    assert.equal(scValToNative(invocation.args[2]!), 400_0000000n);
    if (loss.repayTxHash && loss.repayEnvelopeXdr && loss.repayResultXdr) {
      verifyEnvelopeHash(loss.repayEnvelopeXdr, loss.repayTxHash, Networks.TESTNET);
      assert.equal(
        xdr.TransactionResult.fromXdr(loss.repayResultXdr, "base64").result.type,
        "txSuccess",
      );
    }
    assert.equal(inspectBundleOffline(loss.signedExitBundle).valid, true);
    assert.equal(loss.signedExitBundle.terms.minGain, "9900000000");
    assert.equal(loss.refusedErrorCode, 10);
    if (loss.executionMode) {
      assert.equal(loss.executionMode, "safe_preflight_refusal");
    }
    assert.equal(loss.afterWriteOff.lenderDeposit, "6000000000");
    assert.equal(loss.afterWriteOff.poolCash, "6000000000");
    assert.deepEqual(loss.afterRefusal, loss.afterWriteOff);

    const plain = loss.plainUnwrappedComparison;
    if (plain) {
      assert.equal(plain.executionMode, "included_onchain_success");
      // Must start from the exact same post-write-off state preserved by Postern's refusal
      assert.deepEqual(plain.beforeState, loss.afterRefusal);

      const plainTx = verifyEnvelopeHash(plain.envelopeXdr, plain.txHash, Networks.TESTNET);
      assert.ok("source" in plainTx && "operations" in plainTx);
      assert.equal(plainTx.source, evidence.accountsPublicOnly.relayerB);
      assert.notEqual(plainTx.source, plain.signer, "Plain withdrawal fee payer must be unrelated to lender");
      assert.equal(plain.signer, evidence.accountsPublicOnly.lender);
      assert.equal(
        xdr.TransactionResult.fromXdr(plain.resultXdr, "base64").result.type,
        "txSuccess",
      );

      // Verify direct unwrapped call to pool.withdraw_available (bypassing Postern)
      const plainOp = plainTx.operations[0];
      assert.ok(
        plainOp?.type === "invokeHostFunction" &&
          plainOp.func.type === "hostFunctionTypeInvokeContract",
      );
      const plainInvoke = plainOp.func.invokeContract;
      assert.equal(
        Address.fromScAddress(plainInvoke.contractAddress).toString(),
        evidence.contracts.lendingFixture.contractId,
      );
      assert.equal(plainInvoke.functionName.toString(), "withdraw_available");
      assert.equal(Address.fromScVal(plainInvoke.args[0]!).toString(), plain.signer);
      assert.equal(scValToNative(plainInvoke.args[1]!), 1_000_0000000n);

      // Verify the lender's real Ed25519 signature on the plain SorobanAuthorizationEntry offline
      const onchainPlainAuthXdr = extractFirstAuthXdr(plain.envelopeXdr, Networks.TESTNET);
      assert.equal(onchainPlainAuthXdr, plain.authEntryXdr);
      const plainAuthEntry = xdr.SorobanAuthorizationEntry.fromXDR(onchainPlainAuthXdr, "base64");
      assert.equal(plainAuthEntry.credentials.type, "sorobanCredentialsAddress");
      if (plainAuthEntry.credentials.type === "sorobanCredentialsAddress") {
        const creds = plainAuthEntry.credentials.address;
        assert.equal(Address.fromScAddress(creds.address).toString(), plain.signer);
        assert.equal(creds.signatureExpirationLedger, plain.signatureExpirationLedger);
        const [sig] = scValToNative(creds.signature) as Array<{
          public_key: Uint8Array;
          signature: Uint8Array;
        }>;
        assert.ok(sig, "Missing Ed25519 signature in plain withdrawal auth entry");
        assert.equal(StrKey.encodeEd25519PublicKey(sig.public_key), plain.signer);
        const preimage = buildAuthorizationEntryPreimage(
          plainAuthEntry,
          plain.signatureExpirationLedger,
          Networks.TESTNET,
        );
        assert.ok(
          Keypair.fromPublicKey(plain.signer).verify(hash(preimage.toXdr()), sig.signature),
          "Plain withdrawal Ed25519 signature verification failed",
        );
      }

      // Confirm on-chain payout was 600 PUSD (< 990 PUSD floor) and drained the deposit to 0
      const plainRet = BigInt(parseReturnValue(plain.resultMetaXdr) as bigint);
      assert.equal(plainRet, 600_0000000n);
      assert.equal(plain.acceptedPayout, "6000000000");
      assert.equal(plain.haircutRealized, "4000000000");
      assert.ok(plainRet < BigInt(loss.signedExitBundle.terms.minGain));
      assert.equal(
        BigInt(plain.afterState.lenderTokenBalance) - BigInt(plain.beforeState.lenderTokenBalance),
        plainRet,
      );
      assert.equal(plain.afterState.lenderDeposit, "0");
      assert.equal(plain.afterState.poolCash, "0");

      console.log(
        `[verify] Write-off side-by-side: write_off=${loss.txHash}; ` +
          `Postern safe-preflight refused 600 vs 990 (position preserved), ` +
          `plain unwrapped tx=${plain.txHash} (ledger ${plain.ledger}, relayerB=${plain.feePayer}) paid out 600 PUSD`,
      );
    } else {
      console.log(`[verify] Write-off: ${loss.txHash}; payout refusal left 600 PUSD intact`);
    }
  }

  const tipEv = evidence.validations.permissionlessRelayerTip;
  if (tipEv) {
    const tipInspect = inspectBundleOffline(tipEv.signedExitBundle);
    assert.equal(tipInspect.valid, true, "exit_with_tip bundle offline verification failed");
    assert.equal(tipInspect.subInvocationCount, 2, "Expected withdraw + tip transfer sub-invocations");
    const tipTx = verifyEnvelopeHash(tipEv.envelopeXdr, tipEv.landedTxHash, Networks.TESTNET);
    assert.ok("source" in tipTx);
    assert.equal(tipTx.source, tipEv.landedFeePayer);
    assert.notEqual(tipTx.source, tipEv.signedExitBundle.signer);
    assert.equal(
      xdr.TransactionResult.fromXDR(tipEv.resultXdr, "base64").result.type,
      "txSuccess",
    );
    assert.equal(extractFirstAuthXdr(tipEv.envelopeXdr, Networks.TESTNET), tipEv.signedExitBundle.authEntryXdr);
    const tipNetRet = BigInt(parseReturnValue(tipEv.resultMetaXdr) as bigint);
    assert.equal(tipNetRet, BigInt(tipEv.landedNetGain));
    assert.ok(tipNetRet >= BigInt(tipEv.minGainNet));
    assert.equal(
      BigInt(tipEv.lenderBalanceAfter) - BigInt(tipEv.lenderBalanceBefore),
      tipNetRet,
    );
    assert.equal(
      BigInt(tipEv.relayerBalanceAfter) - BigInt(tipEv.relayerBalanceBefore),
      BigInt(tipEv.relayerTip),
    );
    assert.equal(BigInt(tipEv.posternBalanceAfter), 0n, "Postern must maintain strictly 0 custody");
    const tipEvents = parseContractEvents(tipEv.resultMetaXdr);
    const tipReceipt = tipEvents.find(
      (ev) =>
        ev.contract === evidence.contracts.postern.contractId &&
        ev.topics[0] === "postern" &&
        ev.topics[1] === "tip",
    );
    assert.ok(tipReceipt, "Missing Postern TipReceipt event in exit_with_tip resultMetaXdr");
    console.log(
      `[verify] exit_with_tip: tx=${tipEv.landedTxHash} (ledger ${tipEv.landedLedger}), ` +
        `net=${tipNetRet}, tip=${tipEv.relayerTip} to ${tipEv.landedFeePayer}, posternCustody=0`,
    );
  }

  // Confirm Postern contract address is valid C-address
  Address.fromString(evidence.contracts.postern.contractId);

  console.log(
    `[verify] Controlled Testnet demo PASSED offline:\n` +
      `  Postern:  ${evidence.contracts.postern.contractId} (wasm ${evidence.contracts.postern.wasmHash})\n` +
      `  Tx1 FAIL: ${tx1.txHash} (ledger ${tx1.ledger}, relayerA=${evidence.accountsPublicOnly.relayerA}, err=#${tx1.contractErrorCode})\n` +
      `  Tx2 PASS: ${tx2.txHash} (ledger ${tx2.ledger}, relayerB=${evidence.accountsPublicOnly.relayerB}, gain=${tx2Ret})\n` +
      `  Auth XDR: byte-identical & Ed25519 verified\n` +
      `  Replay:   rejected (#5 TicketAlreadyUsed)\n` +
      `  Cancel:   ${cancelEv.cancelTxHash} (ledger ${cancelEv.cancelLedger}, exit rejected #4)\n` +
      `  Early:    blocked at high cash (#8), landed ${earlyEv.landedTxHash} (ledger ${earlyEv.landedLedger})`,
  );
}

function verifyRetryEvidence(raw: string, file: string) {
  const evidence = JSON.parse(raw);
  const { failedOnChain, repay, landed } = evidence.txs;
  const failTx = verifyEnvelopeHash(failedOnChain.envelopeXdr, failedOnChain.hash, Networks.TESTNET);
  const landTx = verifyEnvelopeHash(landed.envelopeXdr, landed.hash, Networks.TESTNET);
  verifyEnvelopeHash(repay.envelopeXdr, repay.hash, Networks.TESTNET);
  assert.ok("source" in failTx && "source" in landTx);
  assert.equal(failTx.source, evidence.payerA);
  assert.equal(landTx.source, evidence.payerB);
  assert.notEqual(landTx.source, failTx.source);
  assert.notEqual(landTx.source, evidence.lender);
  assert.equal(xdr.TransactionResult.fromXdr(failedOnChain.resultXdr, "base64").result.type, "txFailed");
  assert.equal(xdr.TransactionResult.fromXdr(repay.resultXdr, "base64").result.type, "txSuccess");
  assert.equal(xdr.TransactionResult.fromXdr(landed.resultXdr, "base64").result.type, "txSuccess");
  assert.ok(failedOnChain.ledger < repay.ledger && repay.ledger < landed.ledger);
  assert.equal(extractFirstAuthXdr(failedOnChain.envelopeXdr, Networks.TESTNET), evidence.authorizationXdr);
  assert.equal(extractFirstAuthXdr(landed.envelopeXdr, Networks.TESTNET), evidence.authorizationXdr);
  const gain = BigInt(evidence.after) - BigInt(evidence.before);
  assert.equal(parseReturnValue(landed.resultMetaXdr), gain);
  assert.ok(gain >= BigInt(evidence.floor));
  const receipt = parseContractEvents(landed.resultMetaXdr).find(({ contract, topics }) =>
    contract === evidence.postern && topics[0] === "postern" && topics[1] === "exit");
  assert.ok(receipt);
  assert.equal((receipt.data as { gain: bigint }).gain, gain);

  if (file === "cap85-testnet.json") {
    const { deployPool, changeCode, restoreCode } = evidence.txs;
    const deployment = verifyEnvelopeHash(deployPool.envelopeXdr, deployPool.hash, Networks.TESTNET);
    assert.ok("operations" in deployment);
    const op = deployment.operations[0];
    assert.ok(op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeCreateContractV2");
    const executable = op.func.createContractV2.executable;
    assert.ok(executable.type === "contractExecutableExternalRef");
    assert.equal(Address.fromScAddress(executable.externalRef.executableOwner).toString(), evidence.managerId);
    assert.equal(executable.externalRef.tag.toString(), evidence.tag);
    const changes = [changeCode, restoreCode].map((record) => {
      const tx = verifyEnvelopeHash(record.envelopeXdr, record.hash, Networks.TESTNET);
      assert.equal(xdr.TransactionResult.fromXdr(record.resultXdr, "base64").result.type, "txSuccess");
      assert.ok("operations" in tx);
      const operation = tx.operations[0];
      assert.ok(operation?.type === "invokeHostFunction" && operation.func.type === "hostFunctionTypeInvokeContract");
      const invocation = operation.func.invokeContract;
      assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), evidence.managerId);
      assert.equal(invocation.functionName.toString(), "publish");
      assert.equal(scValToNative(invocation.args[0]!), evidence.tag);
      return Buffer.from(scValToNative(invocation.args[1]!)).toString("hex");
    });
    assert.notEqual(changes[0], evidence.poolWasmHash);
    assert.equal(changes[1], evidence.poolWasmHash);
    assert.ok(changeCode.ledger < restoreCode.ledger && restoreCode.ledger < landed.ledger);
    assert.match(evidence.codeMismatch, /Error\(Contract, #7\)/);
  }
  console.log(`[verify] ${file}: retry XDR verified, gain=${gain}, ledger=${landed.ledger}`);
}

function verifySep56Evidence(raw: string) {
  const evidence = JSON.parse(raw);
  for (const method of ["withdraw", "redeem"] as const) {
    const proof = evidence[method];
    const bundle: SignedExitBundle = proof.bundle;
    assert.equal(inspectBundleOffline(bundle).valid, true);
    assert.equal(bundle.posternId, evidence.posternId);
    assert.equal(bundle.target, evidence.vaultId);
    assert.equal(bundle.func, method);
    const tx = verifyEnvelopeHash(proof.envelopeXdr, proof.txHash, Networks.TESTNET);
    assert.ok("source" in tx);
    assert.equal(tx.source, evidence.relayer);
    assert.notEqual(tx.source, bundle.signer);
    assert.equal(extractFirstAuthXdr(proof.envelopeXdr, Networks.TESTNET), bundle.authEntryXdr);
    assert.equal(xdr.TransactionResult.fromXdr(proof.resultXdr, "base64").result.type, "txSuccess");
    const gain = parseReturnValue(proof.resultMetaXdr);
    assert.equal(gain, method === "withdraw" ? 10_000_000n : 20_000_000n);
    const before = method === "withdraw" ? evidence.before : evidence.afterWithdraw;
    const after = method === "withdraw" ? evidence.afterWithdraw : evidence.afterRedeem;
    assert.equal(BigInt(after.assets) - BigInt(before.assets), gain);
    console.log(`[verify] OpenZeppelin SEP-56 ${method}: ${proof.txHash}, gain=${gain}`);
  }
}

function verifyLiveReceiptsBundle(raw: string): Array<{ txHash: string; ledger: number; successful: boolean }> {
  const bundle = JSON.parse(raw) as {
    network: string;
    receipts: Array<{
      id: string;
      label: string;
      txHash: string;
      ledger: number;
      successful: boolean;
      sourceAccount: string;
      envelopeXdr: string;
      resultXdr: string;
      resultMetaXdr: string;
    }>;
  };
  assert.equal(bundle.network, "testnet");
  assert.ok(Array.isArray(bundle.receipts) && bundle.receipts.length > 0);
  const out: Array<{ txHash: string; ledger: number; successful: boolean }> = [];
  for (const r of bundle.receipts) {
    const tx = verifyEnvelopeHash(r.envelopeXdr, r.txHash, Networks.TESTNET);
    assert.ok("source" in tx);
    assert.equal(tx.source, r.sourceAccount);
    const resType = xdr.TransactionResult.fromXDR(r.resultXdr, "base64").result.type;
    assert.equal(resType, r.successful ? "txSuccess" : "txFailed");
    if (r.resultMetaXdr) {
      assert.ok(r.resultMetaXdr.length > 0);
    }
    console.log(`[verify] Live receipt ${r.id}: ${r.txHash} (ledger ${r.ledger}, ${resType})`);
    out.push({ txHash: r.txHash, ledger: r.ledger, successful: r.successful });
  }
  return out;
}

async function runLiveOnChainChecks(txChecks: Array<{ txHash: string; ledger: number; successful: boolean }>) {
  const deployRaw = await readFile(path.join(ROOT_DIR, "evidence/testnet-deployment.json"), "utf8");
  const deploy = JSON.parse(deployRaw) as { posternId: string; posternWasmHash: string };
  const server = createTestnetServer();
  const resolved = await resolveTargetWasmHash(server, deploy.posternId);
  assert.equal(
    resolved.wasmHashHex.toLowerCase(),
    deploy.posternWasmHash.toLowerCase(),
    `Live Testnet WASM hash mismatch for ${deploy.posternId}`,
  );
  console.log(
    `[verify --live] On-chain Postern ${deploy.posternId} WASM hash matches pinned ${deploy.posternWasmHash}`,
  );

  for (const item of txChecks) {
    const resp = await fetch(`https://horizon-testnet.stellar.org/transactions/${item.txHash}`, {
      signal: AbortSignal.timeout(12_000),
    });
    assert.equal(resp.ok, true, `Horizon lookup failed for ${item.txHash}: HTTP ${resp.status}`);
    const j = (await resp.json()) as { hash: string; ledger: number; successful: boolean };
    assert.equal(j.hash, item.txHash);
    assert.equal(j.ledger, item.ledger);
    assert.equal(j.successful, item.successful);
  }
  console.log(`[verify --live] Verified ${txChecks.length}/${txChecks.length} transactions live on Stellar Testnet Horizon.`);
}

async function main() {
  const cliArgs = process.argv.slice(2);
  const liveMode = cliArgs.includes("--live");
  const customPath = cliArgs.find((a) => !a.startsWith("--"));
  const primaryPath = customPath
    ? path.resolve(customPath)
    : path.join(ROOT_DIR, "evidence/testnet-demo.json");

  await verifyPrimaryDemoEvidence(primaryPath);
  const primaryJson = JSON.parse(await readFile(primaryPath, "utf8"));
  const liveChecks: Array<{ txHash: string; ledger: number; successful: boolean }> = [
    {
      txHash: primaryJson.decisiveDemo.tx1IncludedFailure.txHash,
      ledger: primaryJson.decisiveDemo.tx1IncludedFailure.ledger,
      successful: false,
    },
    {
      txHash: primaryJson.decisiveDemo.tx2UnrelatedRelayerSuccess.txHash,
      ledger: primaryJson.decisiveDemo.tx2UnrelatedRelayerSuccess.ledger,
      successful: true,
    },
  ];
  if (primaryJson.validations?.permissionlessRelayerTip) {
    liveChecks.push({
      txHash: primaryJson.validations.permissionlessRelayerTip.landedTxHash,
      ledger: primaryJson.validations.permissionlessRelayerTip.landedLedger,
      successful: true,
    });
  }

  // Also verify companion docs/evidence artifacts & Blend v2.1 proof offline if present
  const docsEvidenceDir = path.join(ROOT_DIR, "docs/evidence");
  for (const file of (await readdir(docsEvidenceDir)).filter((name) => name.endsWith(".json")).sort()) {
    const raw = await readFile(path.join(docsEvidenceDir, file), "utf8");
    assert.ok(!SECRET_KEY_PATTERN.test(raw), `Secret key detected in docs/evidence/${file}`);
    if (file === "public-rpc-retry.json" || file === "cap85-testnet.json") {
      verifyRetryEvidence(raw, file);
    } else if (file === "sep56-testnet.json") {
      verifySep56Evidence(raw);
    } else if (file === "live-receipts.json") {
      liveChecks.push(...verifyLiveReceiptsBundle(raw));
    } else if (file === "browser-watcher-handoff.json") {
      const proof = JSON.parse(raw);
      const bundle: SignedExitBundle = proof.bundle;
      const result = proof.result;
      assert.equal(inspectBundleOffline(bundle).valid, true);
      const tx = verifyEnvelopeHash(result.envelopeXdr, result.hash, Networks.TESTNET);
      assert.ok("source" in tx);
      assert.equal(tx.source, proof.relayer);
      assert.notEqual(tx.source, bundle.signer);
      assert.equal(extractFirstAuthXdr(result.envelopeXdr, Networks.TESTNET), bundle.authEntryXdr);
      assert.equal(xdr.TransactionResult.fromXDR(result.resultXdr, "base64").result.type, "txSuccess");
      assert.equal(parseReturnValue(result.resultMetaXdr), 1_000_0000000n);
      assert.equal(bundle.terms.minGain, "9900000000");
      console.log(`[verify] Browser bundle landed through the CLI watcher: ${result.hash}`);
    } else {
      JSON.parse(raw);
    }
  }

  const verifyBlendScript = path.join(ROOT_DIR, "scripts/verify-blend.mjs");
  const blendProof = path.join(ROOT_DIR, "docs/evidence/blend-testnet.json");
  try {
    await Promise.all([access(verifyBlendScript), access(blendProof)]);
    const out = execFileSync(process.execPath, [verifyBlendScript, blendProof], {
      cwd: ROOT_DIR,
      encoding: "utf8",
    }).trim();
    console.log(`[verify] ${out}`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw err;
    }
  }

  if (liveMode) {
    await runLiveOnChainChecks(liveChecks);
  }

  console.log("[verify] All offline cryptographic & XDR checks PASSED.");
}

main().catch((err) => {
  console.error("[verify] FAILED:", err);
  process.exit(1);
});
