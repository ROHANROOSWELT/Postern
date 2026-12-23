import assert from "node:assert/strict";
import { zstdDecompressSync } from "node:zlib";
import { xdr } from "@stellar/stellar-sdk";

const archive = "https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/stellar/ledgers/pubnet";
const invert = (ledger) => (0xffffffff - ledger).toString(16).toUpperCase().padStart(8, "0");

export function ledgerArchiveUrl(ledger) {
  const start = Math.floor(ledger / 64000) * 64000;
  return `${archive}/${invert(start)}--${start}-${start + 63999}/${invert(ledger)}--${ledger}.xdr.zst`;
}

export async function readArchivedLedger(ledger) {
  const response = await fetch(ledgerArchiveUrl(ledger), { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Ledger ${ledger}: HTTP ${response.status}`);
  const compressed = Buffer.from(await response.arrayBuffer());
  const batch = xdr.LedgerCloseMetaBatch.fromXdr(zstdDecompressSync(compressed));
  const metadata = batch.ledgerCloseMetas[0].value;
  assert.equal(metadata.ledgerHeader.header.ledgerSeq, ledger);
  return metadata;
}

export function closedAt(metadata) {
  const timestamp = Number(metadata.ledgerHeader.header.scpValue.closeTime);
  return new Date(timestamp * 1000).toISOString();
}
