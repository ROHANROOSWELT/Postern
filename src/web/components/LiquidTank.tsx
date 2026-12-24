import { motion } from "motion/react";
import { AnimatedMetric } from "@/components/MotionPrimitives";
import { SPRING_LIQUID } from "@/lib/springs";

interface LiquidTankProps {
  depositXlm: number;
  cashXlm: number;
  debtXlm: number;
  floorXlm: number | null;
  triggerXlm: number | null;
  poolActive: boolean;
  tokenSymbol: string;
}

/**
 * Apple Liquid Glass animated fluid vessel.
 * Visually shows live on-chain pool cash depth with dual harmonic liquid waves
 * and glowing floor / trigger waterline markers.
 */
export function LiquidTank({
  depositXlm,
  cashXlm,
  debtXlm,
  floorXlm,
  triggerXlm,
  poolActive,
  tokenSymbol,
}: LiquidTankProps) {
  const hasPoolActivity = poolActive && (depositXlm > 0 || cashXlm > 0 || debtXlm > 0);
  const capacity = Math.max(1, cashXlm + debtXlm, depositXlm, floorXlm ?? 0, triggerXlm ?? 0);
  const fillPct = poolActive
    ? Math.max(0, Math.min(100, (cashXlm / capacity) * 100))
    : 0;
  const floorPct =
    hasPoolActivity && floorXlm && floorXlm > 0
      ? Math.max(12, Math.min(82, (floorXlm / capacity) * 100))
      : null;
  const triggerPct =
    hasPoolActivity && triggerXlm && triggerXlm > 0
      ? Math.max(12, Math.min(82, (triggerXlm / capacity) * 100))
      : null;

  return (
    <div className="flex flex-col gap-5">
      {/* Two Crystal-Clear Primary Numbers */}
      <div className="grid grid-cols-2 gap-4">
        <div className="surface-inset rounded-2xl border border-border/70 p-4">
          <div className="text-xs font-medium text-muted-foreground">
            Your Deposit
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <AnimatedMetric
              value={depositXlm}
              decimals={depositXlm % 1 === 0 ? 0 : 2}
              active={poolActive}
              className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl"
            />
            <span className="font-mono text-xs text-muted-foreground">
              {tokenSymbol}
            </span>
          </div>
        </div>

        <div className="surface-inset rounded-2xl border border-border/70 p-4">
          <div className="text-xs font-medium text-muted-foreground">
            Pool Cash
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <AnimatedMetric
              value={cashXlm}
              decimals={cashXlm % 1 === 0 ? 0 : 2}
              active={poolActive}
              className="text-3xl font-semibold tracking-tight text-primary sm:text-4xl"
            />
            <span className="font-mono text-xs text-muted-foreground">
              {tokenSymbol}
            </span>
          </div>
        </div>
      </div>

      {/* Animated Liquid Reserve Vessel */}
      <div className="surface-inset relative h-44 w-full overflow-hidden rounded-3xl border border-border shadow-[inset_0_2px_18px_rgba(0,0,0,0.16)]">
        {/* Specular top glass highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-2 z-20 h-4 rounded-full bg-gradient-to-b from-white/25 to-transparent blur-[1px]"
        />

        {/* Animated rising liquid column with dual waves */}
        <motion.div
          className="absolute inset-x-0 bottom-0 z-10"
          initial={false}
          animate={{
            height: `${poolActive && cashXlm > 0 ? Math.max(fillPct, 12) : 0}%`,
            opacity: poolActive && cashXlm > 0 ? 1 : 0,
          }}
          transition={SPRING_LIQUID}
        >
          {/* Back slow wave */}
          <motion.svg
            viewBox="0 0 600 40"
            preserveAspectRatio="none"
            className="absolute -top-6 left-0 h-8 w-[200%] opacity-55"
            animate={{ x: ["0%", "-50%"] }}
            transition={{ repeat: Infinity, duration: 9, ease: "linear" }}
          >
            <path
              d="M0 20 Q 75 4, 150 20 T 300 20 T 450 20 T 600 20 L 600 40 L 0 40 Z"
              fill="var(--signal-stroke)"
            />
          </motion.svg>

          {/* Front smooth wave */}
          <motion.svg
            viewBox="0 0 600 40"
            preserveAspectRatio="none"
            className="absolute -top-4 left-0 h-7 w-[200%] opacity-85"
            animate={{ x: ["-50%", "0%"] }}
            transition={{ repeat: Infinity, duration: 6.5, ease: "linear" }}
          >
            <path
              d="M0 18 Q 75 34, 150 18 T 300 18 T 450 18 T 600 18 L 600 40 L 0 40 Z"
              fill="var(--signal-stroke)"
            />
          </motion.svg>

          {/* Liquid body gradient */}
          <div
            className="size-full"
            style={{
              background:
                "linear-gradient(180deg, color-mix(in srgb, var(--signal-stroke) 80%, transparent) 0%, color-mix(in srgb, var(--signal-stroke) 32%, transparent) 100%)",
            }}
          />
        </motion.div>

        {/* Minimum Payout Floor Waterline */}
        {floorPct !== null ? (
          <motion.div
            initial={false}
            animate={{ bottom: `${floorPct}%` }}
            transition={SPRING_LIQUID}
            className="pointer-events-none absolute inset-x-3 z-20 h-0 border-t border-dashed border-primary/80"
          >
            <span
              className={`absolute left-0 rounded-full bg-background/85 px-2 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap text-primary backdrop-blur-md ${
                floorPct >= 66 ? "top-1.5" : "bottom-1.5"
              }`}
            >
              Floor · {floorXlm?.toLocaleString()} {tokenSymbol}
            </span>
          </motion.div>
        ) : null}

        {/* Early Exit Trigger Waterline */}
        {triggerPct !== null ? (
          <motion.div
            initial={false}
            animate={{ bottom: `${triggerPct}%` }}
            transition={SPRING_LIQUID}
            className="pointer-events-none absolute inset-x-3 z-20 h-0 border-t border-dashed border-amber-500/80"
          >
            <span
              className={`absolute right-0 rounded-full bg-background/85 px-2 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap text-amber-signal backdrop-blur-md ${
                triggerPct >= 66 ? "top-1.5" : "bottom-1.5"
              }`}
            >
              Trigger &lt; {triggerXlm?.toLocaleString()} {tokenSymbol}
            </span>
          </motion.div>
        ) : null}

        {/* Empty / Illiquid Center Overlay */}
        <div className="pointer-events-none relative z-20 flex size-full flex-col items-center justify-center px-4 text-center">
          {!poolActive ? (
            <div className="rounded-full border border-border/80 bg-background/70 px-4 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur-md">
              No active pool yet
            </div>
          ) : cashXlm <= 0 ? (
            <div className="rounded-full border border-amber-500/35 bg-background/75 px-4 py-1.5 text-xs font-medium text-amber-signal backdrop-blur-md">
              Pool illiquid · 0 {tokenSymbol} available
            </div>
          ) : (
            <div className="rounded-full border border-border/70 bg-background/70 px-3.5 py-1 font-mono text-[11px] font-semibold text-foreground backdrop-blur-md">
              {Math.round(fillPct)}% liquid
              {debtXlm > 0 ? ` · ${debtXlm.toLocaleString()} borrowed` : ""}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
