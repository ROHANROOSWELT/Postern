import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
} from '@stellar/stellar-sdk';

const evidencePath = process.argv[2] ?? new URL('../docs/evidence/blend-testnet.json', import.meta.url);
const proof = JSON.parse(await readFile(evidencePath, 'utf8'));
assert.equal(proof.network, 'testnet');

function transaction(record) {
  const tx = TransactionBuilder.fromXDR(record.envelopeXdr, Networks.TESTNET);
  assert.equal(Buffer.from(tx.hash()).toString('hex'), record.hash);
  assert.equal(record.status, 'SUCCESS');
  assert.equal(xdr.TransactionResult.fromXdr(record.resultXdr, 'base64').result.type, 'txSuccess');
  return tx;
}

const upload = transaction(proof.upload);
const uploadedWasm = upload.operations[0].func.wasm;
assert.equal(Buffer.from(hash(uploadedWasm)).toString('hex'), proof.posternWasmHash);
transaction(proof.deployment);
assert.equal(transaction(proof.supply).source, proof.lender);

const withdrawal = transaction(proof.withdrawal);
assert.deepEqual(withdrawal.operations.map(({ type }) => type), ['invokeHostFunction']);
assert.equal(withdrawal.source, proof.relayer);
assert.notEqual(withdrawal.source, proof.lender);
const operation = withdrawal.operations[0];
const [entry] = operation.auth;
assert.equal(operation.auth.length, 1);
assert.equal(entry.toXdr('base64'), proof.authorizationXdr);
const credential = entry.credentials.address;
assert.equal(Address.fromScAddress(credential.address).toString(), proof.lender);
assert.equal(credential.signatureExpirationLedger, proof.validUntil);
assert.ok(proof.withdrawal.ledger <= proof.validUntil);
const [signature] = scValToNative(credential.signature);
const publicKey = StrKey.encodeEd25519PublicKey(signature.public_key);
assert.equal(publicKey, proof.lender);
const preimage = buildAuthorizationEntryPreimage(entry, proof.validUntil, Networks.TESTNET);
assert.ok(Keypair.fromPublicKey(publicKey).verify(hash(preimage.toXdr()), signature.signature));

const invocation = entry.rootInvocation;
const root = invocation.function.contractFn;
assert.equal(root.toXdr('base64'), operation.func.invokeContract.toXdr('base64'));
assert.equal(Address.fromScAddress(root.contractAddress).toString(), proof.postern);
assert.equal(root.functionName.toString(), 'exit');
const [signer, target, method, args, terms] = root.args.map(scValToNative);
assert.equal(signer, proof.lender);
assert.equal(target, proof.pool);
assert.equal(method, 'submit');
const child = invocation.subInvocations[0].function.contractFn;
assert.equal(invocation.subInvocations.length, 1);
assert.equal(Address.fromScAddress(child.contractAddress).toString(), proof.pool);
assert.equal(child.functionName.toString(), method);
assert.deepEqual(child.args.map(scValToNative), args);
assert.deepEqual(args.slice(0, 3), [proof.lender, proof.lender, proof.lender]);
assert.equal(args[3].length, 1);
assert.equal(args[3][0].request_type, 1);
assert.equal(args[3][0].address, proof.token);
assert.equal(terms.token, proof.token);
assert.equal(terms.min_gain, BigInt(proof.minGain));
assert.equal(terms.valid_until, proof.validUntil);
assert.equal(Buffer.from(terms.code).toString('hex'), proof.poolWasmHash);

const meta = xdr.TransactionMeta.fromXdr(proof.withdrawal.resultMetaXdr, 'base64').value;
const events = meta.operations.flatMap((op) => op.events).map((event) => ({
  contract: StrKey.encodeContract(event.contractId.value),
  topics: event.body.value.topics.map(scValToNative),
  data: scValToNative(event.body.value.data),
}));
const receipt = events.find((event) => event.contract === proof.postern && event.topics[1] === 'exit');
assert.ok(receipt, 'Missing Postern exit receipt');
assert.deepEqual(receipt.topics, ['postern', 'exit', proof.lender, proof.pool]);
assert.equal(receipt.data.ledger, proof.withdrawal.ledger);
assert.equal(receipt.data.token, proof.token);
assert.equal(receipt.data.func, method);
assert.deepEqual(receipt.data.ticket, terms.ticket);
assert.deepEqual(receipt.data.code, terms.code);
const gain = receipt.data.gain;
assert.equal(gain, scValToNative(meta.sorobanMeta.returnValue));
assert.equal(receipt.data.before_balance, BigInt(proof.before.balance));
assert.equal(receipt.data.after_balance, BigInt(proof.after.balance));
assert.equal(receipt.data.after_balance - receipt.data.before_balance, gain);
assert.ok(gain >= terms.min_gain);

const transfer = events.find((event) => event.contract === proof.token && event.topics[0] === 'transfer');
assert.ok(transfer, 'Missing Stellar Asset Contract transfer');
assert.deepEqual(transfer.topics.slice(1, 3), [proof.pool, proof.lender]);
assert.equal(transfer.data, gain);
const blendWithdrawal = events.find((event) => event.contract === proof.pool && event.topics[0] === 'withdraw');
assert.ok(blendWithdrawal, 'Missing Blend withdrawal event');
assert.deepEqual(blendWithdrawal.topics, ['withdraw', proof.token, proof.lender]);
const [amount, burned] = blendWithdrawal.data;
assert.equal(amount, gain);
assert.equal(BigInt(proof.before.position.supply[0]) - BigInt(proof.after.position.supply[0]), burned);

console.log(`Blend Testnet: verified ${gain} stroops, ledger ${proof.withdrawal.ledger}, tx ${proof.withdrawal.hash}`);
