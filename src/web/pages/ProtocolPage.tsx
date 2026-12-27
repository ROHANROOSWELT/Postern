import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  Fingerprint,
  Lock,
  Radio,
  ShieldCheck,
  Zap,
} from "lucide-react";
import deployment from "../../../evidence/testnet-deployment.json";
import demoEvidence from "../../../evidence/testnet-demo.json";
import { POSTERN_ERROR_NAMES } from "../../sdk/index.js";
import { Button } from "@/components/ui/button";
import { LiquidSurface } from "@/components/LiquidSurface";
import { LiquidActionButton } from "@/components/MotionPrimitives";
import { SPRING_CRISP, SPRING_LIQUID } from "@/lib/springs";
import { EXPLORER_URL, shortAddress, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const STAGES = [
  {
    id: "sign",
    label: "1. Sign",
    title: "Sign once, offline",
    icon: Fingerprint,
    summary:
      "You sign a single Soroban authorization binding your minimum payout, optional early-exit trigger, target pool Wasm hash, and expiry.",
    guarantee:
      "Your keys stay in Freighter. Postern holds zero custody and zero admin keys.",
    errorCode: 1,
  },
  {
    id: "relay",
    label: "2. Relay",
    title: "Anyone can submit",
    icon: Radio,
    summary:
      "Any Stellar account—your browser, a CLI watcher, or a keeper—can pay network fees and submit your exact signed authorization.",
    guarantee:
      "Relayers cannot redirect funds or lower your payout floor without breaking the Ed25519 signature.",
    errorCode: null as number | null,
  },
  {
    id: "ticket",
    label: "3. Ticket",
    title: "Single-use & cancellable",
    icon: Lock,
    summary:
      "Each exit carries a unique 32-byte ticket stored in Soroban persistent storage through its expiry ledger.",
    guarantee:
      "Cancelling on-chain permanently invalidates the ticket, and completed exits can never be replayed.",
    errorCode: 4,
  },
  {
    id: "wasm",
    label: "4. Code Pin",
    title: "CAP-85 Wasm verification",
    icon: Cpu,
    summary:
      "Before touching the lending pool, Postern resolves the pool's live 32-byte Wasm hash—including Protocol 28+ CAP-85 external references.",
    guarantee:
      "If a pool is unexpectedly upgraded after you signed, your exit aborts safely before executing.",
    errorCode: 7,
  },
  {
    id: "trigger",
    label: "5. Trigger",
    title: "Optional early-exit guard",
    icon: Zap,
    summary:
      "In Exit Early mode, Postern checks live pool cash and only permits execution when reserves drop strictly below your threshold.",
    guarantee:
      "Your position keeps earning during healthy markets and activates automatically when liquidity drains.",
    errorCode: 8,
  },
  {
    id: "floor",
    label: "6. Floor",
    title: "Atomic payout floor",
    icon: ShieldCheck,
    summary:
      "Postern measures your net token balance delta before and after withdrawing and requires the gain to meet your minimum floor.",
    guarantee:
      "Partial fills or haircuts roll back the entire transaction atomically—preserving your deposit and ticket.",
    errorCode: 10,
  },
] as const;

export function ProtocolPage() {
  const { setRoute } = usePostern();
  const [activeIdx, setActiveIdx] = useState(0);
  const [showContracts, setShowContracts] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const stage = STAGES[activeIdx] ?? STAGES[0];
  const StageIcon = stage.icon;

  const handleCopy = (label: string, val: string) => {
    void navigator.clipboard?.writeText(val).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-7">
      {/* Calm Centered Title */}
      <div className="flex flex-col items-center pt-1 text-center">
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
          How Postern{" "}
          <span className="font-serif text-[1.12em] font-normal italic text-primary">
            protects your exit
          </span>
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">
          Immutable, adminless Soroban wrapper on Stellar Protocol{" "}
          {demoEvidence.protocolVersion}. Six atomic checks run on every exit.
        </p>
      </div>

      {/* Interactive Liquid Glass Story Card */}
      <LiquidSurface className="flex flex-col gap-6 p-6 sm:p-8" delay={0.04}>
        {/* Apple Liquid Glass Sliding Stepper */}
        <div className="surface-inset grid grid-cols-3 gap-1.5 rounded-2xl border border-border/80 p-1.5 sm:grid-cols-6">
          {STAGES.map((item, idx) => {
            const active = idx === activeIdx;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={cn(
                  "relative cursor-pointer rounded-xl px-2.5 py-2.5 text-center text-xs font-semibold transition-colors",
                  active
                    ? "text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="protocol-step-lens"
                    transition={SPRING_LIQUID}
                    className="absolute inset-0 rounded-xl bg-primary shadow-[0_6px_20px_-6px_rgba(20,24,22,0.45)]"
                  />
                ) : null}
                <span className="relative">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Step Detail */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={stage.id}
            initial={{ opacity: 0, y: 10, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -6, filter: "blur(4px)" }}
            transition={SPRING_CRISP}
            className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center"
          >
            <div className="flex flex-col gap-3 md:col-span-7">
              <div className="inline-flex size-12 items-center justify-center rounded-2xl border border-primary/35 bg-primary/14 text-primary">
                <StageIcon className="size-6" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                {stage.title}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {stage.summary}
              </p>
            </div>

            <div className="surface-inset flex flex-col gap-3 rounded-2xl border border-border/80 p-5 md:col-span-5">
              <span className="text-xs font-semibold text-primary">
                On-chain guarantee
              </span>
              <p className="text-sm leading-relaxed text-foreground">
                {stage.guarantee}
              </p>
              <div className="pt-1 font-mono text-[11px] text-muted-foreground">
                Enforces{" "}
                <span className="rounded-md bg-secondary px-2 py-0.5 text-foreground">
                  {stage.errorCode !== null
                    ? `#${stage.errorCode} ${POSTERN_ERROR_NAMES[stage.errorCode]}`
                    : "Soroban Host Ed25519 Auth"}
                </span>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
          <span className="text-xs text-muted-foreground">
            Compatible with Blend v2.1, SEP-56 vaults, and LendingFixture pools
          </span>
          <LiquidActionButton
            liquid
            variant="primary"
            onClick={() => setRoute("console")}
            className="h-10 rounded-full px-5 text-xs"
          >
            <span>Open Exit Console</span>
            <ArrowRight className="size-3.5" />
          </LiquidActionButton>
        </div>
      </LiquidSurface>

      {/* Collapsible Live Testnet Proofs & Contracts Drawer */}
      <LiquidSurface className="p-5 sm:px-7" delay={0.08}>
        <button
          type="button"
          onClick={() => setShowContracts((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between text-left"
        >
          <div>
            <div className="text-sm font-semibold text-foreground">
              Public Stellar Testnet Contracts &amp; Hashes
            </div>
            <div className="text-xs text-muted-foreground">
              Verified immutable deployment on RPC {demoEvidence.rpcVersion.split("-")[0]}
            </div>
          </div>
          <ChevronDown
            className={cn(
              "size-4 text-muted-foreground transition-transform duration-200",
              showContracts && "rotate-180",
            )}
          />
        </button>

        <AnimatePresence initial={false}>
          {showContracts ? (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_CRISP}
              className="overflow-hidden"
            >
              <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
                {[
                  {
                    name: "Postern Wrapper",
                    id: deployment.posternId,
                    wasm: deployment.posternWasmHash,
                  },
                  {
                    name: "LendingFixture Pool",
                    id: deployment.poolId,
                    wasm: deployment.poolWasmHash,
                  },
                  {
                    name: "PUSD Token",
                    id: deployment.tokenId,
                    wasm: deployment.tokenWasmHash,
                  },
                ].map((c) => (
                  <div
                    key={c.name}
                    className="surface-inset flex flex-col gap-2.5 rounded-2xl border border-border/80 p-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-foreground">
                        {c.name}
                      </span>
                      <a
                        href={`${EXPLORER_URL}/contract/${c.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-mono text-[11px] text-primary hover:underline"
                      >
                        Explorer <ArrowUpRight className="size-3" />
                      </a>
                    </div>
                    <div className="flex items-center justify-between font-mono text-xs text-muted-foreground">
                      <span>{shortAddress(c.id, 7, 5)}</span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => handleCopy(c.name, c.id)}
                        aria-label={`Copy ${c.name} ID`}
                      >
                        {copied === c.name ? (
                          <Check className="text-primary" />
                        ) : (
                          <Copy />
                        )}
                      </Button>
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      Wasm {shortAddress(c.wasm, 8, 6)}
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </LiquidSurface>
    </div>
  );
}
