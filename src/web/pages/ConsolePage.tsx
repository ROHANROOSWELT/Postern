import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Droplets,
  Flame,
  KeyRound,
  Layers,
  Loader2,
  PlusCircle,
  RefreshCw,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { LiquidSurface } from "@/components/LiquidSurface";
import { LiquidTank } from "@/components/LiquidTank";
import { JudgeQuickstartBar } from "@/components/JudgeQuickstartBar";
import { LiquidActionButton } from "@/components/MotionPrimitives";
import { SPRING_CRISP, SPRING_LIQUID } from "@/lib/springs";
import {
  EXPLORER_URL,
  formatXlm,
  shortAddress,
  symbolForToken,
  toXlmNumber,
  usePostern,
  type ExitState,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const PLAIN_STATE: Record<ExitState, { label: string; tone: string }> = {
  open: {
    label: "Waiting",
    tone: "border-primary/40 bg-primary/12 text-primary",
  },
  landed: {
    label: "Landed",
    tone: "border-emerald-500/40 bg-emerald-500/14 text-emerald-signal",
  },
  cancelled: {
    label: "Cancelled",
    tone: "border-amber-500/40 bg-amber-500/12 text-amber-signal",
  },
  expired: {
    label: "Expired",
    tone: "border-border bg-secondary text-muted-foreground",
  },
  used: {
    label: "Executed",
    tone: "border-emerald-500/35 bg-emerald-500/10 text-emerald-signal",
  },
  refused: {
    label: "Refused",
    tone: "border-destructive/40 bg-destructive/14 text-destructive",
  },
};

type PoolActionTab = "deposit" | "borrow" | "repay";

export function ConsolePage() {
  const {
    isWalletMode,
    wallet,
    walletBalance,
    setWalletModalOpen,
    fundConnectedWallet,
    onChainPool,
    discoveredBlendReserves,
    selectBlendReserve,
    deployOnChainPool,
    loadBlendV21Pool,
    loadOnChainPool,
    clearOnChainPool,
    refreshOnChainPool,
    walletDeposit,
    walletBorrow,
    walletRepay,
    submitExitOnChain,
    relayExitViaCloud,
    cloudRelayer,
    activeTicketHex,
    readyProbes,
    demoSession,
    createDemoPosition,
    demoBorrow,
    demoRepay,
    activePoolId,
    activeTokenSymbol,
    rows,
    poolCash,
    position,
    debt,
    busy,
    autoSubmit,
    setAutoSubmit,
    signExitOrder,
    cancelExitOrder,
    setRoute,
  } = usePostern();

  // Sign Exit form state (default 17,280 ledgers = ~24h to survive multi-hour crunches)
  const [mode, setMode] = useState<"wait" | "early">("wait");
  const [amount, setAmount] = useState("100");
  const [floor, setFloor] = useState("99");
  const [trigger, setTrigger] = useState("120");
  const [expiry, setExpiry] = useState("17280");

  // Clean progressive disclosures (collapsed by default!)
  const [showPoolDetails, setShowPoolDetails] = useState(false);
  const [showCustomPoolInput, setShowCustomPoolInput] = useState(false);
  const [showAdvancedExit, setShowAdvancedExit] = useState(false);

  // Contextual on-chain pool action drawer
  const [poolAction, setPoolAction] = useState<PoolActionTab>("deposit");
  const [poolActionAmount, setPoolActionAmount] = useState("100");
  const [poolIdInput, setPoolIdInput] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (position > 0n) {
      const posStr = formatXlm(position).replace(/,/g, "");
      setAmount(posStr);
      const defaultFloor = (position * 99n) / 100n;
      setFloor(formatXlm(defaultFloor).replace(/,/g, ""));
      const defaultTrigger = (position * 120n) / 100n;
      setTrigger(formatXlm(defaultTrigger).replace(/,/g, ""));
    }
  }, [position, activePoolId]);

  const poolActive = Boolean(activePoolId);
  const cashXlm = toXlmNumber(poolCash);
  const positionXlm = toXlmNumber(position);
  const debtXlm = toXlmNumber(debt);

  const parsedFloor = Number(floor);
  const parsedTrigger = Number(trigger);
  const parsedExpiry = Number(expiry);
  const approxMinutes = Number.isFinite(parsedExpiry)
    ? Math.max(1, Math.round((parsedExpiry * 5) / 60))
    : 1440;
  const approxExpiryLabel =
    approxMinutes >= 120
      ? `~${Math.round(approxMinutes / 60)}h`
      : `~${approxMinutes} min`;

  const canSign =
    !busy &&
    poolActive &&
    position > 0n &&
    (!isWalletMode || Boolean(wallet?.isTestnet));

  const recentExits = useMemo(() => rows.slice(0, 3), [rows]);

  const handleCopy = (label: string, val: string) => {
    void navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const applyAmountPreset = (ratio: number) => {
    if (!poolActive || position === 0n) return;
    const computed = (position * BigInt(Math.round(ratio * 100))) / 100n;
    const xlmStr = formatXlm(computed).replace(/,/g, "");
    setAmount(xlmStr);
    const defaultFloor = (computed * 99n) / 100n;
    setFloor(formatXlm(defaultFloor).replace(/,/g, ""));
  };

  const onSignSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signExitOrder({ mode, amount, floor, trigger, expiry });
  };

  const onWalletPoolAction = (e: FormEvent) => {
    e.preventDefault();
    if (poolAction === "deposit") void walletDeposit(poolActionAmount);
    else if (poolAction === "borrow") void walletBorrow(poolActionAmount);
    else void walletRepay();
  };

  return (
    <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-6 sm:gap-8">
      {/* Calm, Airy Page Title */}
      <div className="flex flex-col items-center text-center">
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-5xl">
          Set your lending exit.{" "}
          <span className="font-serif text-[1.12em] font-normal italic text-primary">
            Land it atomically.
          </span>
        </h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground sm:text-base">
          Pre-sign your minimum payout once. Funds always settle straight to
          your Stellar account or roll back safely.
        </p>
      </div>

      {/* 60-Second Guided Judge Flow (Wallet-Free Sandbox Mode) */}
      <JudgeQuickstartBar />

      {/* Focused 2-Card Liquid Glass Workspace */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12">
        {/* LEFT CARD: YOUR POOL */}
        <LiquidSurface className="flex flex-col justify-between gap-6 p-5 sm:p-7 lg:col-span-6 lg:min-h-[520px]" delay={0.03}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight text-foreground">
                  {onChainPool?.kind === "blend-v2.1" ? "Blend v2.1 Pool" : "Your Pool"}
                </h2>
                {onChainPool?.kind === "blend-v2.1" ? (
                  <span className="rounded-full border border-primary/35 bg-primary/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">
                    Unmodified Live
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isWalletMode
                  ? onChainPool?.kind === "blend-v2.1"
                    ? `Real Blend v2.1 Testnet ${activeTokenSymbol} reserve · CAP-85 pinned`
                    : "Live on Stellar Testnet via Freighter"
                  : demoSession
                    ? "Isolated Testnet sandbox"
                    : "Connect your wallet to transact on-chain"}
              </p>
            </div>
            {poolActive ? (
              <div className="flex items-center gap-1.5">
                {isWalletMode ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      onClick={() => void refreshOnChainPool()}
                      aria-label="Sync pool from RPC"
                    >
                      <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
                    </Button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={clearOnChainPool}
                      className="cursor-pointer rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-[10px] font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground disabled:opacity-40"
                    >
                      Switch
                    </button>
                  </>
                ) : null}
                <a
                  href={`${EXPLORER_URL}/contract/${activePoolId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/70 px-3 py-1 font-mono text-[11px] text-primary transition hover:border-primary/45"
                >
                  {shortAddress(activePoolId ?? "", 5, 4)}
                  <ArrowUpRight className="size-3" />
                </a>
              </div>
            ) : null}
          </div>

          <LiquidTank
            depositXlm={positionXlm}
            cashXlm={cashXlm}
            debtXlm={debtXlm}
            floorXlm={Number.isFinite(parsedFloor) ? parsedFloor : null}
            triggerXlm={
              mode === "early" && Number.isFinite(parsedTrigger)
                ? parsedTrigger
                : null
            }
            poolActive={poolActive}
            tokenSymbol={activeTokenSymbol}
          />

          {/* Auto-discovered Blend v2.1 Reserves (zero manual contract IDs) */}
          {isWalletMode &&
          onChainPool?.kind === "blend-v2.1" &&
          discoveredBlendReserves.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Discovered Blend v2.1 Testnet reserves</span>
                <span className="font-mono text-[10px]">
                  {discoveredBlendReserves.filter((r) => r.position > 0n).length} supplied ·{" "}
                  {discoveredBlendReserves.length} live
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {discoveredBlendReserves.map((res) => {
                  const selected = onChainPool.tokenId === res.assetId;
                  const highUtil = res.utilizationPct >= 95;
                  return (
                    <button
                      key={res.assetId}
                      type="button"
                      onClick={() => selectBlendReserve(res.assetId)}
                      className={cn(
                        "surface-inset flex cursor-pointer flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition",
                        selected
                          ? "border-primary/60 bg-primary/10"
                          : "border-border/70 hover:border-primary/35",
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-foreground">
                          {res.symbol}
                        </span>
                        <span
                          className={cn(
                            "font-mono text-[10px] font-medium",
                            highUtil ? "text-amber-signal" : "text-primary",
                          )}
                        >
                          {res.utilizationPct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10px] text-muted-foreground">
                        {res.position > 0n
                          ? `Pos ${formatXlm(res.position)}`
                          : `Cash ${formatXlm(res.poolCash)}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Single Contextual Action Area */}
          {isWalletMode ? (
            <div className="flex flex-col gap-3.5">
              {walletBalance === null && wallet?.isTestnet ? (
                <LiquidActionButton
                  liquid
                  variant="primary"
                  disabled={busy}
                  onClick={() => void fundConnectedWallet()}
                  className="h-12 w-full"
                >
                  <Droplets className="size-4" />
                  <span>Fund Testnet Account (Friendbot)</span>
                </LiquidActionButton>
              ) : !onChainPool ? (
                <div className="flex flex-col gap-2.5">
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy || !wallet?.isTestnet}
                    onClick={() => void loadBlendV21Pool()}
                    className="h-12 w-full"
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Sparkles className="size-4" />
                    )}
                    <span>Connect Live Blend v2.1 Pool (Testnet)</span>
                  </LiquidActionButton>

                  <LiquidActionButton
                    variant="glass"
                    disabled={busy || !wallet?.isTestnet}
                    onClick={() => void deployOnChainPool()}
                    className="h-11 w-full"
                  >
                    <Rocket className="size-4 text-primary" />
                    <span>Deploy Isolated Crunch Pool (Borrow / Repay)</span>
                  </LiquidActionButton>

                  <button
                    type="button"
                    onClick={() => setShowCustomPoolInput((v) => !v)}
                    className="mx-auto inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-primary"
                  >
                    <span>Or load an existing pool contract ID</span>
                    <ChevronDown
                      className={cn(
                        "size-3.5 transition-transform",
                        showCustomPoolInput && "rotate-180",
                      )}
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {showCustomPoolInput ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={SPRING_CRISP}
                        className="overflow-hidden"
                      >
                        <div className="flex gap-2 pt-1">
                          <Input
                            value={poolIdInput}
                            onChange={(e) => setPoolIdInput(e.target.value)}
                            placeholder="Paste Soroban contract ID (C…)"
                            className="surface-inset h-10 rounded-xl font-mono text-xs"
                          />
                          <Button
                            variant="outline"
                            disabled={busy || !poolIdInput.trim()}
                            onClick={() => void loadOnChainPool(poolIdInput)}
                            className="h-10 rounded-xl border-primary/35 px-4 font-mono text-xs text-primary"
                          >
                            Load
                          </Button>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              ) : onChainPool.kind === "blend-v2.1" ? (
                /* Real Unmodified Blend v2.1 Pool: Clean Direct Supply Form */
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void walletDeposit(poolActionAmount);
                  }}
                  className="flex flex-col gap-2.5"
                >
                  <div className="flex gap-2">
                    <Input
                      inputMode="decimal"
                      value={poolActionAmount}
                      onChange={(e) => setPoolActionAmount(e.target.value)}
                      placeholder={`Supply ${activeTokenSymbol} to Blend v2.1`}
                      disabled={busy}
                      className="surface-inset h-11 flex-1 rounded-xl font-mono text-sm tabular-nums"
                    />
                    <LiquidActionButton
                      type="submit"
                      liquid
                      variant="primary"
                      disabled={busy || !wallet?.isTestnet}
                      className="h-11 px-5"
                    >
                      <Layers className="size-4" />
                      <span>Supply Blend</span>
                    </LiquidActionButton>
                  </div>
                  <p className="text-center text-[11px] text-muted-foreground">
                    Supply {activeTokenSymbol} directly to Blend v2.1, then sign an exit on the right — our Azure relayer lands it atomically.
                    {activeTokenSymbol !== "XLM" ? " (Tip: Testnet XLM is funded instantly via Friendbot.)" : ""}
                  </p>
                </form>
              ) : (
                /* Isolated Fixture Pool in Pure Wallet Mode: Clean Segmented Action Drawer */
                <form onSubmit={onWalletPoolAction} className="flex flex-col gap-3">
                  <div className="surface-inset grid grid-cols-3 gap-1 rounded-2xl border border-border/80 p-1">
                    {(
                      [
                        { id: "deposit", label: "Deposit" },
                        { id: "borrow", label: "Borrow" },
                        { id: "repay", label: "Repay" },
                      ] as const
                    ).map((tab) => {
                      const active = poolAction === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setPoolAction(tab.id)}
                          className={cn(
                            "relative cursor-pointer rounded-xl py-2 text-xs font-semibold transition-colors",
                            active
                              ? "text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {active ? (
                            <motion.span
                              layoutId="pool-action-lens"
                              transition={SPRING_LIQUID}
                              className="absolute inset-0 rounded-xl bg-primary shadow-[0_6px_18px_-6px_rgba(20,24,22,0.45)]"
                            />
                          ) : null}
                          <span className="relative">{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex gap-2">
                    {poolAction !== "repay" ? (
                      <Input
                        inputMode="decimal"
                        value={poolActionAmount}
                        onChange={(e) => setPoolActionAmount(e.target.value)}
                        placeholder={`Amount (${activeTokenSymbol})`}
                        disabled={busy}
                        className="surface-inset h-11 flex-1 rounded-xl font-mono text-sm tabular-nums"
                      />
                    ) : null}
                    <LiquidActionButton
                      type="submit"
                      liquid
                      variant="primary"
                      disabled={
                        busy ||
                        !wallet?.isTestnet ||
                        (poolAction === "borrow" && poolCash === 0n) ||
                        (poolAction === "repay" && debt === 0n)
                      }
                      className={cn("h-11", poolAction === "repay" ? "w-full" : "px-5")}
                    >
                      {poolAction === "deposit" ? (
                        <>
                          <PlusCircle className="size-4" />
                          <span>Deposit</span>
                        </>
                      ) : poolAction === "borrow" ? (
                        <>
                          <Flame className="size-4" />
                          <span>Borrow</span>
                        </>
                      ) : (
                        <>
                          <ArrowDownToLine className="size-4" />
                          <span>
                            Repay {formatXlm(debt)} {activeTokenSymbol}
                          </span>
                        </>
                      )}
                    </LiquidActionButton>
                  </div>
                </form>
              )}
            </div>
          ) : (
            /* Disconnected State — Clean Primary CTA + Quiet Sandbox Link */
            <div className="flex flex-col gap-3">
              {!demoSession ? (
                <>
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy}
                    onClick={() => setWalletModalOpen(true)}
                    className="h-12 w-full"
                  >
                    <Wallet className="size-4" />
                    <span>Connect Freighter Wallet</span>
                  </LiquidActionButton>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void createDemoPosition()}
                    className="mx-auto cursor-pointer text-xs font-medium text-muted-foreground transition hover:text-primary disabled:opacity-40"
                  >
                    No wallet? Try a 1-click Testnet sandbox →
                  </button>
                </>
              ) : (
                <div className="flex gap-2.5">
                  <LiquidActionButton
                    variant="glass"
                    disabled={busy || poolCash === 0n}
                    onClick={() => void demoBorrow()}
                    className="h-11 flex-1"
                  >
                    <Flame className="size-4 text-amber-signal" />
                    <span>Borrow</span>
                  </LiquidActionButton>
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy || debt === 0n}
                    onClick={() => void demoRepay()}
                    className="h-11 flex-1"
                  >
                    <ArrowDownToLine className="size-4" />
                    <span>Repay {formatXlm(debt)} XLM</span>
                  </LiquidActionButton>
                </div>
              )}
            </div>
          )}

          {/* Progressive Disclosure: Technical Contract Details (Collapsed by default) */}
          {poolActive ? (
            <div className="border-t border-border/60 pt-3">
              <button
                type="button"
                onClick={() => setShowPoolDetails((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-muted-foreground transition hover:text-foreground"
              >
                <span>Pool &amp; contract details</span>
                <ChevronDown
                  className={cn(
                    "size-4 transition-transform duration-200",
                    showPoolDetails && "rotate-180",
                  )}
                />
              </button>
              <AnimatePresence initial={false}>
                {showPoolDetails ? (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_CRISP}
                    className="overflow-hidden"
                  >
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        {
                          label: isWalletMode ? "Freighter Signer" : "Sandbox Lender",
                          value: isWalletMode
                            ? wallet?.address
                            : demoSession?.lender.publicKey(),
                        },
                        { label: "Pool Contract", value: activePoolId },
                        ...(onChainPool
                          ? [
                              { label: "Token", value: onChainPool.tokenId },
                              { label: "Pinned Wasm", value: onChainPool.wasmHashHex },
                            ]
                          : []),
                        ...(cloudRelayer
                          ? [
                              {
                                label: "Cloud Relayer (Azure)",
                                value: cloudRelayer.relayerPublicKey,
                              },
                            ]
                          : []),
                      ].map((item) =>
                        item.value ? (
                          <div
                            key={item.label}
                            className="surface-inset flex items-center justify-between rounded-xl border border-border/70 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="text-[10px] text-muted-foreground">
                                {item.label}
                              </div>
                              <div className="truncate font-mono text-xs text-foreground">
                                {shortAddress(item.value, 6, 5)}
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => handleCopy(item.label, item.value ?? "")}
                              aria-label={`Copy ${item.label}`}
                            >
                              {copiedKey === item.label ? (
                                <Check className="text-primary" />
                              ) : (
                                <Copy className="text-muted-foreground" />
                              )}
                            </Button>
                          </div>
                        ) : null,
                      )}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          ) : null}
        </LiquidSurface>

        {/* RIGHT CARD: SIGN EXIT */}
        <LiquidSurface className="flex flex-col gap-6 p-5 sm:p-7 lg:col-span-6 lg:min-h-[520px]" delay={0.08}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                Sign Exit
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Zero custody · Enforced atomically on Soroban
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-full border border-border/80 bg-secondary/50 px-3 py-1.5 text-xs text-muted-foreground">
              <Switch
                checked={autoSubmit}
                onCheckedChange={setAutoSubmit}
                aria-label="Toggle live watcher"
              />
              <span>{isWalletMode ? "Watch" : "Auto"}</span>
            </label>
          </div>

          <form onSubmit={onSignSubmit} className="flex flex-1 flex-col gap-5">
            {/* Apple Liquid Glass Sliding Segmented Control */}
            <div
              role="radiogroup"
              aria-label="Exit mode"
              className="surface-inset grid grid-cols-2 gap-1.5 rounded-2xl border border-border/80 p-1.5"
            >
              {(
                [
                  { id: "wait", title: "Wait for cash", sub: "When pool can pay" },
                  { id: "early", title: "Exit early", sub: "If cash drops below" },
                ] as const
              ).map((opt) => {
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!canSign}
                    onClick={() => setMode(opt.id)}
                    className={cn(
                      "relative cursor-pointer rounded-xl px-4 py-3 text-left transition-colors disabled:cursor-default disabled:opacity-50",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active ? (
                      <motion.span
                        layoutId="exit-mode-glass-thumb"
                        transition={SPRING_LIQUID}
                        className="apple-glass-card absolute inset-0 rounded-xl border border-primary/35 shadow-[0_8px_24px_-10px_rgba(20,24,22,0.35)]"
                      />
                    ) : null}
                    <span className="relative block text-sm font-semibold">
                      {opt.title}
                    </span>
                    <span className="relative mt-0.5 block text-[11px] text-muted-foreground">
                      {opt.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Clean 2 Primary Fields */}
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="exit-amount"
                    className="text-sm font-medium text-foreground"
                  >
                    Withdraw amount
                  </label>
                  <div className="flex items-center gap-1">
                    {[0.25, 0.5, 1].map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled={!canSign}
                        onClick={() => applyAmountPreset(r)}
                        className="cursor-pointer rounded-full border border-border/80 bg-secondary/60 px-2.5 py-0.5 font-mono text-[11px] text-foreground transition hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-40"
                      >
                        {r * 100}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative">
                  <Input
                    id="exit-amount"
                    inputMode="decimal"
                    disabled={!canSign}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="surface-inset h-12 rounded-2xl border-border pr-16 font-mono text-lg font-semibold tabular-nums focus-visible:border-primary"
                    required
                  />
                  <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                    {activeTokenSymbol}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="exit-floor"
                    className="text-sm font-medium text-foreground"
                  >
                    Minimum payout
                  </label>
                  <span className="text-xs text-muted-foreground">
                    Reverts below this amount
                  </span>
                </div>
                <div className="relative">
                  <Input
                    id="exit-floor"
                    inputMode="decimal"
                    disabled={!canSign}
                    value={floor}
                    onChange={(e) => setFloor(e.target.value)}
                    className="surface-inset h-12 rounded-2xl border-border pr-16 font-mono text-lg font-semibold tabular-nums focus-visible:border-primary"
                    required
                  />
                  <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                    {activeTokenSymbol}
                  </span>
                </div>
              </div>

              {/* Smoothly revealing Early Trigger field */}
              <AnimatePresence initial={false}>
                {mode === "early" ? (
                  <motion.div
                    key="early-trigger"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_CRISP}
                    className="overflow-hidden"
                  >
                    <div className="flex flex-col gap-2 pt-1">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="exit-trigger"
                          className="text-sm font-medium text-amber-signal"
                        >
                          Trigger when pool cash drops below
                        </label>
                      </div>
                      <div className="relative">
                        <Input
                          id="exit-trigger"
                          inputMode="decimal"
                          disabled={!canSign}
                          value={trigger}
                          onChange={(e) => setTrigger(e.target.value)}
                          className="surface-inset h-12 rounded-2xl border-amber-500/40 pr-16 font-mono text-lg font-semibold tabular-nums focus-visible:border-amber-500"
                        />
                        <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 font-mono text-xs text-amber-signal">
                          {activeTokenSymbol}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>

            {/* Progressive Disclosure: Expiry & Guardrails */}
            <div className="border-t border-border/60 pt-3">
              <button
                type="button"
                onClick={() => setShowAdvancedExit((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-muted-foreground transition hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-primary" />
                  Valid for {approxExpiryLabel} · CAP-85 code pinned
                </span>
                <ChevronDown
                  className={cn(
                    "size-4 transition-transform duration-200",
                    showAdvancedExit && "rotate-180",
                  )}
                />
              </button>
              <AnimatePresence initial={false}>
                {showAdvancedExit ? (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_CRISP}
                    className="overflow-hidden"
                  >
                    <div className="mt-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-3">
                        <label
                          htmlFor="exit-expiry"
                          className="text-xs text-muted-foreground"
                        >
                          Expiry window (ledgers)
                        </label>
                        <div className="flex items-center gap-1.5">
                          {(
                            [
                              { label: "1h", val: "720" },
                              { label: "6h", val: "4320" },
                              { label: "12h", val: "8640" },
                              { label: "24h", val: "17280" },
                            ] as const
                          ).map((preset) => (
                            <button
                              key={preset.val}
                              type="button"
                              disabled={!canSign}
                              onClick={() => setExpiry(preset.val)}
                              className={cn(
                                "cursor-pointer rounded-full border px-2 py-0.5 font-mono text-[10px] transition active:scale-95 disabled:opacity-40",
                                expiry === preset.val
                                  ? "border-primary bg-primary/15 text-primary"
                                  : "border-border/80 bg-secondary/60 text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {preset.label}
                            </button>
                          ))}
                          <Input
                            id="exit-expiry"
                            type="number"
                            min={5}
                            max={17280}
                            disabled={!canSign}
                            value={expiry}
                            onChange={(e) => setExpiry(e.target.value)}
                            className="surface-inset h-8 w-24 rounded-xl font-mono text-xs tabular-nums"
                            required
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground/80">
                        Default is 24h (17,280 ledgers, web UI maximum) to survive multi-hour crunches. Revoke anytime on-chain via Cancel.
                      </p>
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>

            <div className="mt-auto pt-1">
              <LiquidActionButton
                type="submit"
                liquid
                variant="primary"
                disabled={!canSign}
                className="h-12 w-full rounded-2xl text-sm"
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <KeyRound className="size-4" />
                )}
                <span>
                  {canSign
                    ? isWalletMode
                      ? "Sign Exit with Freighter"
                      : "Sign Exit"
                    : isWalletMode
                      ? onChainPool
                        ? "Deposit to Sign an Exit"
                        : "Deploy or Load a Pool First"
                      : "Connect Wallet or Start Sandbox"}
                </span>
              </LiquidActionButton>
            </div>
          </form>
        </LiquidSurface>
      </div>

      {/* Compact Armed Exits Glass Strip — ONLY visible once exits exist */}
      <AnimatePresence>
        {recentExits.length > 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={SPRING_CRISP}
          >
            <LiquidSurface className="p-5 sm:px-6" materialize={false}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-sm font-semibold text-foreground">
                    Recent Exits
                  </h3>
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {rows.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRoute("exits")}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary transition hover:opacity-80"
                >
                  <span>Open Activity &amp; Verifier</span>
                  <ArrowRight className="size-3.5" />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                {recentExits.map((row) => {
                  const meta = PLAIN_STATE[row.state];
                  const probe = readyProbes[row.bundle.terms.ticketHex];
                  const rowSymbol = symbolForToken(row.bundle.terms.token);
                  const canCancel =
                    row.state === "open" &&
                    ((isWalletMode &&
                      wallet?.isTestnet &&
                      wallet.address === row.bundle.signer) ||
                      (!isWalletMode &&
                        demoSession?.lender.publicKey() === row.bundle.signer));
                  return (
                    <div
                      key={row.bundle.terms.ticketHex}
                      className="surface-inset flex flex-col justify-between gap-3 rounded-2xl border border-border/75 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-base font-semibold tabular-nums text-foreground">
                          {formatXlm(BigInt(row.amount))} {rowSymbol}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                            row.state === "open" && probe?.ready
                              ? "border-primary bg-primary/18 text-primary"
                              : meta.tone,
                          )}
                        >
                          {row.state === "open" && probe?.ready
                            ? "Ready to land"
                            : meta.label}
                        </span>
                      </div>

                      <div className="text-xs text-muted-foreground">
                        Min payout{" "}
                        <span className="font-mono text-foreground">
                          {formatXlm(BigInt(row.bundle.terms.minGain))}{" "}
                          {rowSymbol}
                        </span>
                      </div>

                      {row.state === "open" && probe && !probe.ready && probe.reason ? (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-signal">
                          {probe.reason}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2">
                        {isWalletMode &&
                        row.state === "open" &&
                        cloudRelayer ? (
                          <Button
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void relayExitViaCloud(row.bundle.terms.ticketHex)
                            }
                            className="rounded-full px-3 text-xs"
                          >
                            {activeTicketHex === row.bundle.terms.ticketHex ? (
                              <Loader2 data-icon="inline-start" className="animate-spin" />
                            ) : (
                              <Send data-icon="inline-start" />
                            )}
                            {activeTicketHex === row.bundle.terms.ticketHex
                              ? "Relaying…"
                              : "Relay (Agent)"}
                          </Button>
                        ) : null}
                        {isWalletMode &&
                        row.state === "open" &&
                        wallet?.isTestnet ? (
                          <Button
                            variant={cloudRelayer ? "outline" : "default"}
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void submitExitOnChain(row.bundle.terms.ticketHex)
                            }
                            className="rounded-full px-3 text-xs"
                          >
                            {activeTicketHex === row.bundle.terms.ticketHex && !cloudRelayer ? (
                              <Loader2 data-icon="inline-start" className="animate-spin" />
                            ) : (
                              <Send data-icon="inline-start" />
                            )}
                            {activeTicketHex === row.bundle.terms.ticketHex && !cloudRelayer
                              ? "Checking…"
                              : "Land"}
                          </Button>
                        ) : null}
                        {canCancel ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void cancelExitOrder(row.bundle.terms.ticketHex)
                            }
                            className="rounded-full text-xs text-destructive hover:text-destructive"
                          >
                            <Trash2 data-icon="inline-start" />
                            Cancel
                          </Button>
                        ) : null}
                        {row.hash && /^[0-9a-f]{64}$/u.test(row.hash) ? (
                          <a
                            href={`${EXPLORER_URL}/tx/${row.hash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-auto inline-flex items-center gap-0.5 font-mono text-xs text-primary hover:underline"
                          >
                            Tx <ArrowUpRight className="size-3" />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </LiquidSurface>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
