/**
 * Replays the 22 Feb 2026 YieldBlox incident through the live `PoolDangerMonitor`.
 *
 * Inputs are saved Mainnet records (see scripts/market/fetch-yieldblox-*.{ts,mjs}): 4,055 real
 * Reflector updates and every change to the pool's USDC cash during the attack.
 * Offline, no keys. Run: npm run replay:yieldblox
 */
import { readFileSync } from "node:fs";
import {
  DEFAULT_PRICE_JUMP_CONFIG,
  PoolDangerMonitor,
  type PoolDangerReader,
} from "../watcher/triggers.js";

const ORACLE_PERIOD_SECONDS = 300;
/** Assumed worst case from the oracle ledger closing to the exit landing: one 5 s poll, RPC reads, and several ledgers. */
const ASSUMED_REACTION_SECONDS = 30;
const POISONED_UPDATE = "56466ad66cd5c49a251b9f1c7c0cf6b1b2f62d121b58ff856e2b43673b22be51";
const FIRST_BORROW = "ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff";
const THRESHOLDS_BPS = [1_000, DEFAULT_PRICE_JUMP_CONFIG.thresholdBps, 5_000];

interface Update {
  closedAt: number;
  txHash: string;
  prices: Map<string, bigint>;
}
interface CashFile {
  pool: string;
  changes: Array<{ closedAt: string; txHash: string; before: string; after: string }>;
}

const evidence = (name: string) =>
  readFileSync(new URL(`../../docs/evidence/${name}`, import.meta.url), "utf8");
const seconds = (iso: string) => Date.parse(iso) / 1000;
const utc = (s: number) => new Date(s * 1000).toISOString().slice(11, 19);
const usdc = (raw: string) => (Number(BigInt(raw) / 10n ** 5n) / 100).toLocaleString("en-US");

const [header, ...lines] = evidence("yieldblox-oracle-updates.csv").trim().split("\n");
const assets = header!.split(",").slice(3);
const updates: Update[] = lines.map((line) => {
  const [closedAt, , txHash, ...prices] = line.split(",");
  return {
    closedAt: seconds(closedAt!),
    txHash: txHash!,
    prices: new Map(assets.map((asset, i) => [asset, BigInt(prices[i]!)])),
  };
});
const cash = JSON.parse(evidence("yieldblox-pool-cash.json")) as CashFile;

async function replay(thresholdBps: number) {
  let current: Update;
  const reader: PoolDangerReader = {
    // Held at Active on purpose, so only the price trigger can fire.
    readPool: async () => ({ status: 1, oracle: "reflector", assets }),
    readPrice: async (_oracle, asset) => ({
      price: current.prices.get(asset)!,
      timestamp: Math.floor(current.closedAt / ORACLE_PERIOD_SECONDS) * ORACLE_PERIOD_SECONDS,
    }),
  };
  const monitor = new PoolDangerMonitor(reader, { ...DEFAULT_PRICE_JUMP_CONFIG, thresholdBps });
  const fires: Array<{ update: Update; reason: string }> = [];
  for (current of updates) {
    const report = await monitor.check(cash.pool, current.closedAt);
    if (report.fired) fires.push({ update: current, reason: report.reason });
  }
  return fires;
}

const poisoned = updates.find((u) => u.txHash === POISONED_UPDATE);
const borrow = cash.changes.find((c) => c.txHash === FIRST_BORROW);
if (!poisoned || !borrow) throw new Error("Evidence files do not contain the incident transactions.");
const borrowAt = seconds(borrow.closedAt);
const before = updates.filter((u) => u.closedAt < poisoned.closedAt);
const days = (poisoned.closedAt - before[0]!.closedAt) / 86_400;

console.log("Historical data: YieldBlox was an older Blend pool. Postern uses only Blend v2.1.");
console.log(`YieldBlox pool ${cash.pool}`);
console.log(`${updates.length} real oracle updates, ${assets.length} reserve assets, ${days.toFixed(1)} days before the attack\n`);

const results = await Promise.all(THRESHOLDS_BPS.map(async (bps) => ({ bps, fires: await replay(bps) })));
for (const { bps, fires } of results) {
  const falseAlarms = fires.filter((f) => f.update.closedAt < poisoned.closedAt);
  const caught = fires.some((f) => f.update === poisoned);
  console.log(
    `threshold ${String(bps / 100).padStart(2)}%${bps === DEFAULT_PRICE_JUMP_CONFIG.thresholdBps ? " (default)" : ""}: ${falseAlarms.length} false alarms, poisoned update ${caught ? "caught" : "MISSED"}`,
  );
}

const chosen = results.find((r) => r.bps === DEFAULT_PRICE_JUMP_CONFIG.thresholdBps)!;
const fire = chosen.fires.find((f) => f.update === poisoned);
const falseAlarms = chosen.fires.filter((f) => f.update.closedAt < poisoned.closedAt).length;
const leadSeconds = fire ? borrowAt - fire.update.closedAt : 0;
const inTime = Boolean(fire) && falseAlarms === 0 && leadSeconds > ASSUMED_REACTION_SECONDS;

if (fire) {
  const cashAtFire = cash.changes[0]!.before;
  console.log(`\n${utc(poisoned.closedAt)} UTC  poisoned price published; trigger fires`);
  console.log(`              ${fire.reason}`);
  console.log(`              pool still holds ${usdc(cashAtFire)} USDC of withdrawable cash`);
  console.log(`${utc(poisoned.closedAt + ASSUMED_REACTION_SECONDS)} UTC  exit landed, allowing ${ASSUMED_REACTION_SECONDS} s to poll, submit and confirm (assumption)`);
  console.log(`${utc(borrowAt)} UTC  first borrow against the poisoned price: cash ${usdc(borrow.before)} -> ${usdc(borrow.after)} USDC`);
  console.log(`\nLead time: ${Math.floor(leadSeconds / 60)} min ${leadSeconds % 60} s from trigger to first borrow.`);
}
console.log(
  "\nThis shows the trigger would have fired in time on recorded data. Postern did not exist then, no exit was sent, and cash is first come, first served.",
);
console.log(inTime ? "RESULT: IN TIME" : "RESULT: NOT IN TIME");
process.exitCode = inTime ? 0 : 1;
