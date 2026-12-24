import { useMemo } from "react";
import { motion } from "motion/react";
import { Activity } from "lucide-react";
import type { LiquidityPoint } from "@/lib/postern-store";

interface LiquidityTelemetryChartProps {
  history: LiquidityPoint[];
  cashXlm: number;
  debtXlm: number;
  floorXlm: number | null;
  triggerXlm: number | null;
  poolActive: boolean;
  tokenSymbol?: string;
}

export function LiquidityTelemetryChart({
  history,
  cashXlm,
  debtXlm,
  floorXlm,
  triggerXlm,
  poolActive,
  tokenSymbol = "XLM",
}: LiquidityTelemetryChartProps) {
  const totalPool = Math.max(
    1,
    cashXlm + debtXlm,
    floorXlm ?? 0,
    triggerXlm ?? 0,
  );
  const utilization =
    cashXlm + debtXlm > 0
      ? Math.round((debtXlm / (cashXlm + debtXlm)) * 100)
      : 0;

  const hasLiveData = poolActive && history.length > 0;

  const { linePath, areaPath, lastPoint } = useMemo(() => {
    const w = 520;
    const h = 152;
    const padX = 12;
    const padY = 14;
    const usableW = w - padX * 2;
    const usableH = h - padY * 2;

    if (!hasLiveData) {
      return {
        linePath: "",
        areaPath: "",
        lastPoint: { x: padX, y: h - padY },
      };
    }

    const pts =
      history.length === 1 && history[0]
        ? [history[0], history[0]]
        : history;

    const coords = pts.map((p, i) => {
      const x = padX + (i / Math.max(1, pts.length - 1)) * usableW;
      const ratio = Math.max(0, Math.min(1, p.cash / totalPool));
      const y = h - padY - ratio * usableH;
      return { x, y };
    });

    const line = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(" ");
    const first = coords[0] ?? { x: padX, y: h - padY };
    const last = coords[coords.length - 1] ?? { x: w - padX, y: h - padY };
    const area = `${line} L ${last.x.toFixed(1)} ${(h - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(h - padY).toFixed(1)} Z`;
    return { linePath: line, areaPath: area, lastPoint: last };
  }, [hasLiveData, history, totalPool]);

  const toY = (val: number) => {
    const h = 152;
    const padY = 14;
    const ratio = Math.max(0, Math.min(1, val / totalPool));
    return h - padY - ratio * (h - padY * 2);
  };

  const cashPct =
    poolActive && cashXlm + debtXlm > 0
      ? Math.min(100, Math.max(0, (cashXlm / (cashXlm + debtXlm)) * 100))
      : poolActive && cashXlm > 0
        ? 100
        : 0;

  return (
    <div className="surface-inset texture-dots relative overflow-hidden rounded-xl border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          <span className="size-2 rounded-full bg-primary" />
          <span>On-Chain Pool Cash · {tokenSymbol}</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px]">
          {floorXlm !== null && poolActive ? (
            <span className="flex items-center gap-1.5 text-primary">
              <span className="inline-block h-px w-3 bg-primary" />
              Floor {floorXlm.toLocaleString()}
            </span>
          ) : null}
          {triggerXlm !== null && poolActive ? (
            <span className="flex items-center gap-1.5 text-amber-signal">
              <span className="inline-block h-px w-3 border-t border-dashed border-amber-500" />
              Trigger &lt; {triggerXlm.toLocaleString()}
            </span>
          ) : null}
          <span className="rounded-md border border-border bg-secondary/80 px-2 py-0.5 text-foreground">
            {poolActive ? `Util ${utilization}%` : "No Pool Loaded"}
          </span>
        </div>
      </div>

      {!hasLiveData ? (
        <div className="flex h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/80 bg-background/40 text-center">
          <Activity className="size-5 text-primary/60" />
          <p className="font-mono text-xs text-muted-foreground">
            Awaiting live on-chain RPC telemetry
          </p>
          <p className="max-w-xs text-[11px] text-muted-foreground/80">
            Zero simulated curves — chart plots real Stellar Testnet pool
            reserve reads as you deposit, borrow, and repay.
          </p>
        </div>
      ) : (
        <svg
          viewBox="0 0 520 152"
          className="h-36 w-full overflow-visible"
          role="img"
          aria-label="Live on-chain pool liquidity and exit thresholds chart"
        >
          <defs>
            <linearGradient id="cashAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--signal-stroke)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--signal-stroke)" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75, 1].map((tick) => {
            const y = 152 - 14 - tick * (152 - 28);
            return (
              <line
                key={tick}
                x1="12"
                x2="508"
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="3 5"
              />
            );
          })}

          {floorXlm !== null && floorXlm > 0 ? (
            <line
              x1="12"
              x2="508"
              y1={toY(floorXlm)}
              y2={toY(floorXlm)}
              stroke="var(--signal-stroke)"
              strokeOpacity="0.7"
              strokeWidth="1.2"
              strokeDasharray="6 4"
            />
          ) : null}

          {triggerXlm !== null && triggerXlm > 0 ? (
            <line
              x1="12"
              x2="508"
              y1={toY(triggerXlm)}
              y2={toY(triggerXlm)}
              stroke="var(--amber-ink)"
              strokeOpacity="0.8"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
          ) : null}

          <path d={areaPath} fill="url(#cashAreaGrad)" />
          <motion.path
            d={linePath}
            fill="none"
            stroke="var(--signal-stroke)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0.2, opacity: 0.6 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          />

          <circle
            cx={lastPoint.x}
            cy={lastPoint.y}
            r="7"
            fill="var(--signal-stroke)"
            fillOpacity="0.22"
          />
          <circle
            cx={lastPoint.x}
            cy={lastPoint.y}
            r="3.5"
            fill="var(--signal-stroke)"
          />
        </svg>
      )}

      {/* Liquidity Depth Progress Meter */}
      <div className="mt-3 flex flex-col gap-1.5">
        <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
          <span>LIQUID RESERVE RATIO</span>
          <span className="tabular-nums text-foreground">
            {poolActive
              ? `${cashXlm.toLocaleString()} / ${(cashXlm + debtXlm).toLocaleString()} ${tokenSymbol}`
              : "—"}
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
          <motion.div
            className="h-full rounded-full bg-primary"
            initial={false}
            animate={{ width: `${cashPct}%` }}
            transition={{ type: "spring", stiffness: 180, damping: 24 }}
          />
        </div>
      </div>
    </div>
  );
}
