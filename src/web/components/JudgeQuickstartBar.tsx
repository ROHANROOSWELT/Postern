import { ArrowUpRight, CheckCircle2, Circle, Loader2, Play, ShieldCheck, Sparkles } from "lucide-react";
import { EXPLORER_URL, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

/**
 * Compact "Try Postern in 60 Seconds" guided judge bar.
 * Shown only in wallet-free / sandbox mode (disappears cleanly once Freighter connects).
 * Drives strictly from real on-chain Testnet state — zero mocks.
 */
export function JudgeQuickstartBar() {
  const {
    isWalletMode,
    demoSession,
    createDemoPosition,
    setWalletModalOpen,
    rows,
    poolCash,
    busy,
    inspectInVerifier,
  } = usePostern();

  if (isWalletMode) return null;

  const sessionRows = demoSession
    ? rows.filter((r) => r.bundle.target === demoSession.pool)
    : [];
  const landedRow = sessionRows.find((r) => r.state === "landed" && r.hash);
  const hasSigned = sessionRows.length > 0;
  const liquidityRestored = Boolean(demoSession && (poolCash > 0n || landedRow));

  const steps = [
    {
      num: 1,
      label: "0-cash pool",
      done: Boolean(demoSession),
    },
    {
      num: 2,
      label: "Sign exit",
      done: hasSigned,
    },
    {
      num: 3,
      label: "Restore cash",
      done: liquidityRestored && hasSigned,
    },
    {
      num: 4,
      label: "Relayer lands",
      done: Boolean(landedRow),
    },
    {
      num: 5,
      label: "Verify receipt",
      done: Boolean(landedRow),
    },
  ];

  const activeIdx = steps.findIndex((s) => !s.done);

  return (
    <div className="apple-glass-card apple-glass-rim relative overflow-hidden rounded-2xl border border-border/80 px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="size-3" />
            Try in 60s
          </span>

          <ol className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
            {steps.map((step, idx) => {
              const isActive = idx === activeIdx;
              return (
                <li
                  key={step.num}
                  className={cn(
                    "inline-flex items-center gap-1.5 transition-colors",
                    step.done
                      ? "font-medium text-emerald-signal"
                      : isActive
                        ? "font-semibold text-foreground"
                        : "text-muted-foreground/75",
                  )}
                >
                  {step.done ? (
                    <CheckCircle2 className="size-3.5 shrink-0 text-emerald-signal" />
                  ) : (
                    <Circle
                      className={cn(
                        "size-3 shrink-0",
                        isActive ? "text-primary" : "text-muted-foreground/50",
                      )}
                    />
                  )}
                  <span>
                    {step.num}. {step.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!demoSession ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void createDemoPosition()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 active:scale-95 disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5 fill-current" />
              )}
              <span>Launch 60s Testnet Flow</span>
            </button>
          ) : landedRow?.hash ? (
            <>
              <a
                href={`${EXPLORER_URL}/tx/${landedRow.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-3 py-1 font-mono text-[11px] font-medium text-emerald-signal transition hover:bg-emerald-500/20"
              >
                Payout Receipt ↗
                <ArrowUpRight className="size-3" />
              </a>
              <button
                type="button"
                onClick={() => inspectInVerifier(landedRow.bundle)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-3 py-1 text-[11px] font-medium text-foreground transition hover:border-primary/40"
              >
                <ShieldCheck className="size-3 text-primary" />
                Verify Offline
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => setWalletModalOpen(true)}
            className="cursor-pointer rounded-full border border-border/80 bg-secondary/50 px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
          >
            Real Blend V2 (Freighter) →
          </button>
        </div>
      </div>
    </div>
  );
}
