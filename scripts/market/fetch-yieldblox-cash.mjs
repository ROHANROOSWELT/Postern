/**
 * Reads archived Mainnet ledgers around the 22 Feb 2026 YieldBlox incident and saves every
 * change to the pool's own USDC balance, i.e. the cash lenders could still have withdrawn.
 *
 * Read-only. Run: node scripts/market/fetch-yieldblox-cash.mjs
 */
import { writeFile } from "node:fs/promises";
import { Address, scValToNative } from "@stellar/stellar-sdk";
import { closedAt, readArchivedLedger } from "./stellar-archive.mjs";

const POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const FROM = 61_340_263; // the thin-market trade
const TO = 61_340_410; // just after the second borrow
const CONCURRENCY = 8;

function poolCash(change) {
  if (change.type === "ledgerEntryRemoved") return null;
  const entry = change.value.data;
  if (entry.type !== "contractData") return null;
  const { contract, key, val } = entry.contractData;
  if (key.type !== "scvVec" || Address.fromScAddress(contract).toString() !== USDC) return null;
  const [kind, owner] = scValToNative(key);
  return kind === "Balance" && owner === POOL ? String(scValToNative(val).amount) : null;
}

const changes = [];
const ledgers = Array.from({ length: TO - FROM + 1 }, (_, i) => FROM + i);
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < ledgers.length) {
      const ledger = ledgers[next++];
      const meta = await readArchivedLedger(ledger);
      for (const processing of meta.txProcessing) {
        const states = processing.txApplyProcessing.value.operations.flatMap((op) =>
          op.changes.map((c) => ({ type: c.type, cash: poolCash(c) })).filter((c) => c.cash !== null),
        );
        if (states.length === 0) continue;
        changes.push({
          ledger,
          closedAt: closedAt(meta),
          txHash: Buffer.from(processing.result.transactionHash.value).toString("hex"),
          before: states.find((s) => s.type === "ledgerEntryState")?.cash ?? null,
          after: states[states.length - 1].cash,
        });
      }
    }
  }),
);
changes.sort((a, b) => a.ledger - b.ledger);
await writeFile(
  "docs/evidence/yieldblox-pool-cash.json",
  `${JSON.stringify({ pool: POOL, asset: USDC, fromLedger: FROM, toLedger: TO, decimals: 7, changes }, null, 2)}\n`,
);
console.log(`${ledgers.length} ledgers scanned, ${changes.length} cash changes`);
for (const c of changes) console.log(c.closedAt, c.ledger, c.txHash.slice(0, 8), c.before, "->", c.after);
