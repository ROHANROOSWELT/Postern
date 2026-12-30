import { useState } from "react";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { ArrowUpRight, Loader2, Radar, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiquidSurface } from "@/components/LiquidSurface";
import { DRILL_ORACLE_WASM_HASH } from "../../demo-network.js";
import { buildFixtureExit } from "../../adapters/fixture.js";
import {
  deployContract,
  fundTestnetAccount,
  invokeContract,
  randomBytes32Hex,
  signExit,
  tryLand,
} from "../../sdk/index.js";
import { PoolDangerMonitor, createRpcPoolDangerReader } from "../../watcher/triggers.js";
import { EXPLORER_URL } from "@/lib/postern-store";

const UNIT = 10_000_000n;
const DEPOSIT = 1_000n * UNIT;
const FLOOR = 990n * UNIT;
const NORMAL_PRICE = UNIT;
const POISONED_PRICE = 100n * UNIT;

export interface DrillPool {
  admin: Keypair;
  lender: Keypair;
  borrower: Keypair;
  relayer: Keypair;
  tokenId: string;
  poolId: string;
  poolWasmHash: string;
}

interface DrillResult {
  holdingReason: string;
  firedReason: string;
  poisonTx: string;
  exitTx: string;
  ledgersToExit: number;
  borrowTx: string;
  unprotectedRefused: boolean;
}

interface Props {
  posternId: string;
  server: rpc.Server;
  setupPool: (depositWhole: bigint) => Promise<DrillPool>;
  busy: string | null;
  setBusy: (drill: string | null) => void;
  setStep: (note: string | null) => void;
}

const amount = (value: bigint) => nativeToScVal(value, { type: "i128" });
const account = (key: Keypair) => Address.fromString(key.publicKey()).toScVal();

export function PoisonedPriceDrill({ posternId, server, setupPool, busy, setBusy, setStep }: Props) {
  const [result, setResult] = useState<DrillResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (who: Keypair, contract: string, fn: string, args: Parameters<typeof invokeContract>[4]) => {
    const res = await invokeContract(server, who, contract, fn, args);
    if (res.status !== "SUCCESS") throw new Error(`${fn} failed on Testnet (${res.status})`);
    return res;
  };

  const run = async () => {
    setBusy("poison");
    setError(null);
    setResult(null);
    try {
      const pool = await setupPool(1_000n);
      const unprotected = Keypair.random();

      setStep("Adding a second, unprotected lender and a price feed anyone can poison...");
      const [oracle] = await Promise.all([
        deployContract(server, pool.relayer, DRILL_ORACLE_WASM_HASH, [amount(NORMAL_PRICE)]),
        fundTestnetAccount(unprotected.publicKey()),
      ]);
      await send(pool.admin, pool.tokenId, "mint", [account(unprotected), amount(DEPOSIT)]);
      await send(unprotected, pool.poolId, "deposit", [account(unprotected), amount(DEPOSIT)]);

      setStep("Lender 1 signs an exit to be held until the pool shows danger...");
      const latest = await server.getLatestLedger();
      const signed = await signExit(
        buildFixtureExit({
          posternId,
          poolId: pool.poolId,
          signer: pool.lender.publicKey(),
          token: pool.tokenId,
          amount: DEPOSIT,
          minGain: FLOOR,
          code: pool.poolWasmHash,
          validUntil: latest.sequence + 300,
          ticket: randomBytes32Hex(),
          method: "withdraw",
        }),
        pool.lender,
      );
      const bundle = { ...signed, holdUntil: "pool-danger" as const };

      const reader = createRpcPoolDangerReader(server, pool.relayer.publicKey(), Networks.TESTNET);
      const monitor = new PoolDangerMonitor({
        ...reader,
        // The test pool has no oracle of its own, so the drill pairs it with the price feed here.
        readPool: async () => ({ status: 1, oracle: oracle.contractId, assets: [pool.tokenId] }),
      });
      const calm = await monitor.check(pool.poolId);
      if (calm.fired || calm.blind) throw new Error(`Expected a calm reading, got: ${calm.reason}`);

      setStep("Attacker pushes the oracle price up 100x...");
      const poison = await send(pool.borrower, oracle.contractId, "set_price", [
        amount(POISONED_PRICE),
      ]);

      setStep("The watcher reads the new price...");
      const danger = await monitor.check(pool.poolId);
      if (!danger.fired) throw new Error(`Trigger did not fire: ${danger.reason}`);

      setStep("Trigger fired. An unrelated relayer sends the held exit...");
      const landed = await tryLand(server, pool.relayer, bundle);
      if (landed.status !== "landed") {
        throw new Error(`Exit did not land: ${"reason" in landed ? landed.reason : landed.status}`);
      }

      setStep("Attacker borrows all the cash that is left...");
      const borrow = await send(pool.borrower, pool.poolId, "borrow", [
        account(pool.borrower),
        amount(DEPOSIT),
      ]);

      setStep("Lender 2 now tries to withdraw...");
      const source = await server.getAccount(unprotected.publicKey());
      const late = await server.simulateTransaction(
        new TransactionBuilder(source, { fee: "100", networkPassphrase: Networks.TESTNET })
          .addOperation(
            new Contract(pool.poolId).call("withdraw", account(unprotected), amount(DEPOSIT)),
          )
          .setTimeout(30)
          .build(),
      );

      setResult({
        holdingReason: calm.reason,
        firedReason: danger.reason,
        poisonTx: poison.txHash,
        exitTx: landed.txHash,
        ledgersToExit: landed.ledger - poison.ledger,
        borrowTx: borrow.txHash,
        unprotectedRefused: rpc.Api.isSimulationError(late),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      setStep(null);
    }
  };

  const txLink = (hash: string, label: string) => (
    <a
      href={`${EXPLORER_URL}/tx/${hash}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 underline decoration-border hover:text-primary"
    >
      {label} <ArrowUpRight className="size-3" />
    </a>
  );

  return (
    <LiquidSurface className="flex flex-col justify-between gap-4 p-5">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive">
            <Radar className="size-4" />
            Attack 1 · Poisoned Price
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">~1 min live</span>
        </div>
        <h2 className="text-balance text-lg font-semibold text-foreground">
          Poison the Oracle: One Lender Gets Out, One Is Stuck
        </h2>
        <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
          Two lenders deposit 1,000 PUSD each. Only the first signs a Postern exit. You push the
          price up 100x, as in the February 2026 YieldBlox attack, then borrow what is left. The
          watcher runs in this tab, on a test pool with a price feed anyone can change. Our Rust tests
          run the same attack on real Blend v2.1 code.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <Button
          type="button"
          onClick={() => void run()}
          disabled={busy !== null}
          className="w-full cursor-pointer"
        >
          {busy === "poison" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Radar className="size-4" />
          )}
          {busy === "poison" ? "Attack Running..." : "Poison the Price"}
        </Button>

        {error ? (
          <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {result ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
            <p className="text-muted-foreground">Before: {result.holdingReason}</p>
            <p className="break-words text-muted-foreground">After: {result.firedReason}</p>
            <div className="flex items-start gap-2 text-primary">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <p className="font-semibold">
                Lender 1 is out with 1,000 PUSD, {result.ledgersToExit} ledger
                {result.ledgersToExit === 1 ? "" : "s"} after the poisoned price
              </p>
            </div>
            <div className="flex items-start gap-2 text-destructive">
              <XCircle className="mt-0.5 size-4 shrink-0" />
              <p className="font-semibold">
                {result.unprotectedRefused
                  ? "Lender 2 is stuck: the pool has no cash left"
                  : "Lender 2 could still withdraw"}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-1 font-mono text-[11px]">
              {txLink(result.poisonTx, "Poisoned price")}
              {txLink(result.exitTx, "Protected exit")}
              {txLink(result.borrowTx, "Attacker's borrow")}
            </div>
          </div>
        ) : null}
      </div>
    </LiquidSurface>
  );
}
