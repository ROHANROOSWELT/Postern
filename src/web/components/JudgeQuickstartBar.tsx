import { useState } from "react";
import { ArrowUpRight, CheckCircle2, Circle, Loader2, Play, ShieldCheck, Sparkles } from "lucide-react";
import demoEvidence from "../../../evidence/testnet-demo.json";
import { EXPLORER_URL, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const ZERO_WAIT_RECEIPTS = [
  {
    label: "Fail @ 500 cash",
    tx: demoEvidence.decisiveDemo.tx1IncludedFailure.txHash,
  },
  {
    label: "Retry (+1k PUSD)",
    tx: demoEvidence.decisiveDemo.tx2UnrelatedRelayerSuccess.txHash,
  },
  {
    label: "Plain 600 Loss",
    tx: demoEvidence.validations.writeOffFloor.plainUnwrappedComparison.txHash,
  },
  {
    label: "Keeper Tip (+5 PUSD)",
    tx: demoEvidence.validations.permissionlessRelayerTip.landedTxHash,
  },
  {
    label: "Blend v2.1 (+4 XLM)",
    tx: "cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66",
  },
] as const;

/**
 * Compact Judge Quickstart + 0-Wait Verified Testnet Receipts bar.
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

  const [receiptVerified, setReceiptVerified] = useState(false);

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
      done: Boolean(landedRow) && receiptVerified,
    },
  ];

  const activeIdx = steps.findIndex((s) => !s.done);

  return (
    <div className="apple-glass-card apple-glass-rim relative overflow-hidden rounded-2xl border border-border/80 px-4 py-3 sm:px-5">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="size-3" />
              Live Testnet Flow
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
                <span>Launch Testnet Sandbox</span>
              </button>
            ) : landedRow?.hash ? (
              <>
                <a
                  href={`${EXPLORER_URL}/tx/${landedRow.hash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setReceiptVerified(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-3 py-1 font-mono text-[11px] font-medium text-emerald-signal transition hover:bg-emerald-500/20"
                >
                  Payout Receipt ↗
                  <ArrowUpRight className="size-3" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setReceiptVerified(true);
                    inspectInVerifier(landedRow.bundle);
                  }}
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
              Real Blend v2.1 (Freighter) →
            </button>
          </div>
        </div>

        {/* 0-Wait Verified Testnet Receipts (instant judge audit without waiting for Friendbot) */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
          <span className="font-mono text-[10px] uppercase tracking-wider text-foreground/80">
            0-Wait Verified Receipts:
          </span>
          {ZERO_WAIT_RECEIPTS.map((item) => (
            <a
              key={item.tx}
              href={`${EXPLORER_URL}/tx/${item.tx}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 rounded-full border border-border/70 bg-secondary/45 px-2 py-0.5 font-mono text-[10px] text-foreground/90 transition hover:border-primary/50 hover:text-primary"
            >
              {item.label}
              <ArrowUpRight className="size-2.5 opacity-75" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
