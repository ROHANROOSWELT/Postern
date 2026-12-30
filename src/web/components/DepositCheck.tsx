import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiquidSurface } from "@/components/LiquidSurface";
import {
  checkMainnetDeposit,
  formatTokenUnits,
  isStellarAddress,
  type MainnetDepositCheck,
} from "../../adapters/mainnet-blend.js";

/** A contract holding a large USDC deposit in Blend Fixed v2.1, for visitors without a deposit. */
const EXAMPLE_DEPOSITOR = "CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF";
/** A contract whose USDC was still in the older Fixed pool, on ice, on 31 December 2026. */
const EXAMPLE_ICED = "CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP";

type Result = Awaited<ReturnType<typeof checkMainnetDeposit>>;

export function DepositCheck() {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const run = async (raw: string) => {
    const target = raw.trim();
    setError(null);
    setResult(null);
    if (!isStellarAddress(target)) {
      setError("Enter a full Stellar address starting with G or C.");
      return;
    }
    setBusy(true);
    try {
      setResult(await checkMainnetDeposit(target));
    } catch (err) {
      setError(
        `Could not read Mainnet: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void run(address);
  };

  return (
    <LiquidSurface className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-foreground">Could you withdraw right now?</h2>
        <p className="max-w-3xl text-pretty text-sm text-muted-foreground">
          Paste any address that lends on Blend. This simulates withdrawing each whole deposit from
          the live Mainnet pools (Fixed v2.1, the older Fixed v2, and YieldBlox), so the answer
          comes from Blend&apos;s own code. Nothing is signed or sent.
        </p>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="deposit-address" className="sr-only">
          Stellar address
        </label>
        <input
          id="deposit-address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="G… or C… address"
          autoComplete="off"
          spellCheck={false}
          className="h-10 w-full shrink-0 rounded-lg sm:w-auto sm:min-w-0 sm:flex-1 border border-border bg-background/80 px-3 font-mono text-xs text-foreground outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
        />
        <Button type="submit" disabled={busy} className="h-10 cursor-pointer">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
          Check my deposit
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          className="h-10 cursor-pointer"
          onClick={() => {
            setAddress(EXAMPLE_DEPOSITOR);
            void run(EXAMPLE_DEPOSITOR);
          }}
        >
          Try a large depositor
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          className="h-10 cursor-pointer"
          onClick={() => {
            setAddress(EXAMPLE_ICED);
            void run(EXAMPLE_ICED);
          }}
        >
          Try a deposit on ice
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-3">
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {result && result.unreadPools.length > 0 ? (
          <p className="text-sm text-destructive">
            Could not read {result.unreadPools.join(" and ")}. Deposits there are not shown.
          </p>
        ) : null}
        {result && result.deposits.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No deposit found in the pools that were read.
          </p>
        ) : null}
        {result?.deposits.map((d) => (
          <div
            key={`${d.poolName}:${d.assetId}`}
            className="flex items-start gap-3 rounded-xl border border-border bg-background/60 p-4"
          >
            {d.canExitNow ? (
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
            ) : (
              <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
            )}
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-semibold text-foreground">
                {d.canExitNow
                  ? `Yes. Blend would pay out all ${formatTokenUnits(d.deposited, d.decimals)} ${d.symbol}.`
                  : `No. Blend refuses to pay out all ${formatTokenUnits(d.deposited, d.decimals)} ${d.symbol}.`}
              </p>
              {d.poolActive ? null : (
                <p className="text-destructive">
                  This pool has stopped new loans, so money left here earns almost nothing.
                  Postern&apos;s trigger fires when a pool stops being Active.
                </p>
              )}
              {d.refusal ? <p className="text-muted-foreground">{d.refusal}</p> : null}
              <p className="font-mono text-xs tabular-nums text-muted-foreground">
                {d.poolName} · Cash in the pool, shared by every lender: {formatTokenUnits(d.poolCash, d.decimals)}{" "}
                {d.symbol} · {d.utilizationPct.toFixed(2)}% lent out · ledger{" "}
                {result.ledger.toLocaleString()}
              </p>
            </div>
          </div>
        ))}
        {result && result.deposits.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            This can change with every ledger. Postern&apos;s contract is on Testnet only, so it
            cannot protect a Mainnet deposit yet.
          </p>
        ) : null}
      </div>
    </LiquidSurface>
  );
}
