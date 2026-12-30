/**
 * Downloads the real Reflector price updates around the 22 Feb 2026 YieldBlox incident from
 * public Mainnet Horizon and saves the YieldBlox pool's reserve prices, one row per update.
 *
 * Read-only: no keys, no transactions. Run: npx tsx scripts/market/fetch-yieldblox-oracle.ts
 */
import fs from "node:fs";
import path from "node:path";
import { Address, Networks, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { readContract } from "../../src/sdk/index.js";

const HORIZON = "https://horizon.stellar.org";
const RPC_URL = "https://mainnet.sorobanrpc.com";
const PROBE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const REFLECTOR = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
const PUBLISHER = "GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA";
const POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const ATTACK_UPDATE_LEDGER = 61_340_315;
const LEDGERS_PER_DAY = 15_000; // approximate; rows carry the real ledger and close time
const FIRST_LEDGER = ATTACK_UPDATE_LEDGER - 14 * LEDGERS_PER_DAY;
const LAST_LEDGER = ATTACK_UPDATE_LEDGER + 700; // about one hour after the update
const SEGMENTS = 8;
const OUT = path.resolve("docs/evidence/yieldblox-oracle-updates.csv");

interface HorizonTx {
  hash: string;
  ledger: number;
  created_at: string;
  successful: boolean;
  paging_token: string;
  envelope_xdr: string;
}

async function getJson(url: string): Promise<any> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) return res.json();
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  throw new Error(`Horizon request kept failing: ${url}`);
}

function decodeSetPrice(tx: HorizonTx): bigint[] | null {
  const parsed: any = TransactionBuilder.fromXDR(tx.envelope_xdr, Networks.PUBLIC);
  const op = (parsed.innerTransaction ?? parsed).operations[0];
  if (op?.type !== "invokeHostFunction") return null;
  const call = op.func.value;
  if (!call?.contractAddress) return null;
  if (Address.fromScAddress(call.contractAddress).toString() !== REFLECTOR) return null;
  const args = call.args.map(scValToNative);
  return Array.isArray(args[0]) ? (args[0] as bigint[]) : null;
}

async function fetchSegment(from: number, to: number): Promise<Array<HorizonTx & { prices: bigint[] }>> {
  const rows: Array<HorizonTx & { prices: bigint[] }> = [];
  let cursor = (BigInt(from) << 32n).toString();
  for (;;) {
    const page = await getJson(
      `${HORIZON}/accounts/${PUBLISHER}/transactions?order=asc&limit=200&cursor=${cursor}`,
    );
    const records = page._embedded.records as HorizonTx[];
    for (const r of records) {
      if (r.ledger >= to) return rows;
      if (!r.successful) continue;
      const prices = decodeSetPrice(r);
      if (prices) rows.push({ ...r, prices });
    }
    if (records.length < 200) return rows;
    cursor = records[records.length - 1]!.paging_token;
  }
}

const server = new rpc.Server(RPC_URL);
const read = <T>(id: string, fn: string) => readContract<T>(server, id, fn, [], PROBE, Networks.PUBLIC);
const [oracleAssets, poolReserves] = await Promise.all([
  read<Array<[string, string]>>(REFLECTOR, "assets"),
  read<string[]>(POOL, "get_reserve_list"),
]);
const tracked = poolReserves
  .map((id) => ({ id, index: oracleAssets.findIndex((a) => a[1] === id) }))
  .filter((a) => a.index >= 0);

const span = Math.ceil((LAST_LEDGER - FIRST_LEDGER) / SEGMENTS);
const segments = await Promise.all(
  Array.from({ length: SEGMENTS }, (_, i) =>
    fetchSegment(FIRST_LEDGER + i * span, Math.min(LAST_LEDGER, FIRST_LEDGER + (i + 1) * span)),
  ),
);
const rows = segments.flat().sort((a, b) => a.ledger - b.ledger);

const header = ["closed_at", "ledger", "tx_hash", ...tracked.map((t) => t.id)].join(",");
const lines = rows.map((r) =>
  [r.created_at, r.ledger, r.hash, ...tracked.map((t) => (r.prices[t.index] ?? 0n).toString())].join(","),
);
fs.writeFileSync(OUT, `${[header, ...lines].join("\n")}\n`);
console.log(`${rows.length} updates, ${rows[0]?.created_at} to ${rows[rows.length - 1]?.created_at}`);
console.log(`Tracked reserves: ${tracked.map((t) => `${t.id.slice(0, 6)}@${t.index}`).join(", ")}`);
console.log(`Pool reserves not in this oracle: ${poolReserves.filter((p) => !tracked.some((t) => t.id === p)).join(", ") || "none"}`);
