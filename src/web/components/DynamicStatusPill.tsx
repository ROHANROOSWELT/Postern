import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  Sparkles,
} from "lucide-react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { useTheme } from "@/lib/theme";
import { SPRING_LIQUID } from "@/lib/springs";
import { EXPLORER_URL, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

/**
 * Floating iOS Dynamic Island-style live status capsule.
 * Stays ultra-calm and compact when idle; smoothly morphs wider with spring
 * physics whenever a Stellar Testnet action is running, completed, or errored.
 */
export function DynamicStatusPill() {
  const {
    busy,
    busyLabel,
    statusMessage,
    statusError,
    activity,
    latestLedger,
    watching,
    cloudRelayer,
  } = usePostern();
  const { theme } = useTheme();

  const latestEvent = activity[0];
  const latestTx = latestEvent?.txHash;
  const isInitialBoot =
    !busy &&
    !statusError &&
    activity.length <= 1 &&
    statusMessage.startsWith("Connect Freighter");

  const activeTone = statusError
    ? "error"
    : busy
      ? "busy"
      : latestEvent?.tone === "success"
        ? "success"
        : "idle";

  return (
    <div className="pointer-events-none flex min-h-11 w-full justify-center px-3 pt-3">
      <motion.div
        layout
        transition={SPRING_LIQUID}
        className="pointer-events-auto max-w-full"
      >
        <LiquidGlass
          radius={999}
          bevelDepth={10}
          scale={30}
          aberration={3}
          frost={0.7}
          tint={theme === "dark" ? 0.09 : 0.5}
          className={cn(
            "apple-glass-rim border transition-colors duration-300",
            activeTone === "error" && "border-destructive/45",
            activeTone === "busy" && "border-primary/50",
            activeTone === "success" && "border-primary/40",
            activeTone === "idle" && "border-border",
          )}
        >
          <motion.div
            layout="position"
            className="flex items-center gap-2.5 px-4 py-2 text-xs"
            role="status"
            aria-live="polite"
          >
            <AnimatePresence mode="wait" initial={false}>
              {activeTone === "busy" ? (
                <motion.span
                  key="busy"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  className="flex shrink-0 items-center text-primary"
                >
                  <Loader2 className="size-3.5 animate-spin" />
                </motion.span>
              ) : activeTone === "error" ? (
                <motion.span
                  key="error"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  className="flex shrink-0 items-center text-destructive"
                >
                  <AlertCircle className="size-3.5" />
                </motion.span>
              ) : activeTone === "success" ? (
                <motion.span
                  key="success"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  className="flex shrink-0 items-center text-primary"
                >
                  <CheckCircle2 className="size-3.5" />
                </motion.span>
              ) : (
                <motion.span
                  key="idle"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  className="relative flex size-2 shrink-0"
                >
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-primary" />
                </motion.span>
              )}
            </AnimatePresence>

            <span
              className={cn(
                "truncate font-medium sm:max-w-none",
                activeTone === "error" ? "text-destructive" : "text-foreground",
                isInitialBoot && "sm:whitespace-nowrap",
              )}
            >
              {busy
                ? busyLabel
                : isInitialBoot
                  ? latestLedger > 0
                    ? `Stellar Testnet live · Ledger #${latestLedger.toLocaleString()}${cloudRelayer ? " · Cloud Relayer Ready" : ""}`
                    : "Stellar Testnet connected"
                  : statusMessage}
            </span>

            {watching && !busy ? (
              <span className="hidden items-center gap-1 rounded-full bg-primary/14 px-2 py-0.5 font-mono text-[10px] font-medium text-primary sm:inline-flex">
                <Sparkles className="size-2.5" />
                Watching
              </span>
            ) : null}

            {!busy && latestTx && !statusError ? (
              <a
                href={`${EXPLORER_URL}/tx/${latestTx}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-primary transition hover:bg-primary/25"
              >
                Tx
                <ArrowUpRight className="size-3" />
              </a>
            ) : null}
          </motion.div>
        </LiquidGlass>
      </motion.div>
    </div>
  );
}
