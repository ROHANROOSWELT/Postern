import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Address, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { closedAt, readArchivedLedger } from "./stellar-archive.mjs";

const pool = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const usdc = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const proof = JSON.parse(await readFile(new URL("../../docs/evidence/blend-fixed-v21-usdc-ledger-sequence.json", import.meta.url), "utf8"));

function balanceState({ type, value }) {
  if (type !== "ledgerEntryState" && type !== "ledgerEntryUpdated") return [];
  const entry = value.data;
  if (entry.type !== "contractData") return [];
  const { contract, key, val } = entry.contractData;
  if (Address.fromScAddress(contract).toString() !== usdc || key.type !== "scvVec") return [];
  const [kind, owner] = scValToNative(key);
  if (kind !== "Balance" || owner !== pool) return [];
  return [[type, String(scValToNative(val).amount)]];
}

async function verify(row) {
  const ledger = await readArchivedLedger(row.ledger);
  assert.equal(closedAt(ledger), row.utc);
  const result = ledger.txProcessing.find(entry => Buffer.from(entry.result.transactionHash.value).toString("hex") === row.txHash);
  assert.ok(result, `Missing transaction ${row.txHash}`);
  assert.equal(result.result.result.result.type, row.status);

  const operations = result.txApplyProcessing.value.operations;
  assert.deepEqual(operations.flatMap(op => op.changes.flatMap(balanceState)), row.cashChanges);
  const events = operations.flatMap(op => op.events)
    .filter(event => event.contractId && StrKey.encodeContract(event.contractId.value) === pool)
    .map(event => ({
      topics: event.body.v0.topics.map(scValToNative),
      data: scValToNative(event.body.v0.data),
    }));
  assert.deepEqual(events.map(({ topics, data }) => [topics.slice(0, 2), data.map(String)]), row.poolEvents);
  assert.ok(events[0]?.topics[2]);
  return events[0].topics[2];
}

assert.equal(proof.length, 8);
const accounts = await Promise.all(proof.map(verify));
assert.equal(new Set(accounts).size, 1, "Expected one Blend position across the sequence");
console.log("Rechecked 8 archived transactions, their USDC cash deltas, and the single Blend position.");
