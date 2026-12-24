import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Droplets,
  Flame,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  PlusCircle,
  Radio,
  RefreshCw,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
  Zap,
} from "lucide-react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import {
  AnimatedMetric,
  LiquidActionButton,
  SpotlightPanel,
  TelemetryTag,
} from "@/components/MotionPrimitives";
import { LiquidityTelemetryChart } from "@/components/LiquidityTelemetryChart";
import { useTheme } from "@/lib/theme";
import {
  EXPLORER_URL,
  STROOPS,
  downloadBundleFile,
  formatXlm,
  shortAddress,
  toXlmNumber,
  usePostern,
  type ExitState,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const STATE_BADGE: Record<ExitState, { label: string; tone: string }> = {
  open: {
    label: "Armed · Waiting",
    tone: "border-primary/40 bg-primary/12 text-primary",
  },
  landed: {
    label: "Landed",
    tone: "border-emerald-500/45 bg-emerald-500/15 text-emerald-signal",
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
    tone: "border-destructive/40 bg-destructive/15 text-destructive",
  },
};

export function ConsolePage() {
  const {
    isWalletMode,
    wallet,
    walletBalance,
    setWalletModalOpen,
    fundConnectedWallet,
    onChainPool,
    deployOnChainPool,
    loadOnChainPool,
    refreshOnChainPool,
    walletDeposit,
    walletBorrow,
    walletRepay,
    submitExitOnChain,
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
    latestLedger,
    busy,
    busyLabel,
    watching,
    autoSubmit,
    setAutoSubmit,
    statusMessage,
    statusError,
    activity,
    history,
    signExitOrder,
    cancelExitOrder,
    inspectInVerifier,
    setRoute,
  } = usePostern();
  const { theme } = useTheme();

  const [mode, setMode] = useState<"wait" | "early">("wait");
  const [amount, setAmount] = useState("100");
  const [floor, setFloor] = useState("99");
  const [trigger, setTrigger] = useState("120");
  const [expiry, setExpiry] = useState("720");

  // Wallet-mode pure on-chain pool inputs
  const [poolInput, setPoolInput] = useState("");
  const [depositInput, setDepositInput] = useState("100");
  const [borrowInput, setBorrowInput] = useState("100");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Keep withdrawal/floor aligned with real on-chain position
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

  const openRows = useMemo(() => rows.filter((r) => r.state === "open"), [rows]);
  const landedCount = useMemo(
    () => rows.filter((r) => r.state === "landed").length,
    [rows],
  );

  const cashXlm = toXlmNumber(poolCash);
  const positionXlm = toXlmNumber(position);
  const debtXlm = toXlmNumber(debt);
  const totalLiquidity = cashXlm + debtXlm;
  const utilizationPct =
    totalLiquidity > 0 ? Math.round((debtXlm / totalLiquidity) * 100) : 0;

  const parsedFloor = Number(floor);
  const parsedTrigger = Number(trigger);
  const parsedExpiry = Number(expiry);
  const approxMinutes = Number.isFinite(parsedExpiry)
    ? Math.max(1, Math.round((parsedExpiry * 5) / 60))
    : 60;

  const poolActive = Boolean(activePoolId);
  const canSign =
    !busy &&
    poolActive &&
    position > 0n &&
    (!isWalletMode || Boolean(wallet?.isTestnet));

  const handleCopy = (label: string, val: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(label);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const applyAmountPreset = (ratio: number) => {
    if (!poolActive || position === 0n) return;
    const computed = (position * BigInt(Math.round(ratio * 100))) / 100n;
    const xlmStr = formatXlm(computed).replace(/,/g, "");
    setAmount(xlmStr);
    const defaultFloor = (computed * 99n) / 100n;
    setFloor(formatXlm(defaultFloor).replace(/,/g, ""));
  };

  const applySlippagePreset = (bps: number) => {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return;
    const next = Math.max(0.01, num * (1 - bps / 10000));
    setFloor(Number(next.toFixed(4)).toString());
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signExitOrder({ mode, amount, floor, trigger, expiry });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Compact Hero Command Banner — Edge-to-Edge */}
      <div className="surface-hero relative overflow-hidden rounded-2xl border border-primary/20 px-5 py-5 sm:px-7">
        <div className="texture-hatch pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <TelemetryTag code={isWalletMode ? "ON-CHAIN" : "SYS-00"} pulse>
                {isWalletMode
                  ? "100% Live On-Chain · Zero Mocks"
                  : "Immutable · Zero Custody · Adminless"}
              </TelemetryTag>
              <span className="font-mono text-xs text-muted-foreground">
                CAP-85 Wasm Pinning · Soroban Protocol 30
              </span>
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl lg:text-[2.65rem] lg:leading-[1.04]">
              Pre-sign your lending exit.{" "}
              <span className="font-serif text-[1.12em] font-normal italic text-primary">
                Land it atomically.
              </span>
            </h1>
            <p className="max-w-3xl text-sm text-muted-foreground sm:text-[15px]">
              Bind a hard minimum payout floor, optional liquidity-run trigger,
              and exact target Wasm hash inside one offline{" "}
              <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-primary">
                SorobanAuthorizationEntry
              </code>
              . Funds always settle strictly to your Stellar address.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            {isWalletMode ? (
              /* PURE ON-CHAIN WALLET MODE — ZERO DEMO UI */
              <>
                {walletBalance === null && wallet?.isTestnet ? (
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy}
                    onClick={() => void fundConnectedWallet()}
                    className="h-12 px-5 text-sm"
                  >
                    <Droplets className="size-4" />
                    <span>Fund Wallet (Friendbot)</span>
                  </LiquidActionButton>
                ) : !onChainPool ? (
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy || !wallet?.isTestnet}
                    onClick={() => void deployOnChainPool()}
                    className="h-12 px-6 text-sm"
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Rocket className="size-4" />
                    )}
                    <span>Deploy On-Chain Pool (XLM)</span>
                  </LiquidActionButton>
                ) : (
                  <LiquidGlass
                    radius={14}
                    bevelDepth={10}
                    scale={26}
                    aberration={3}
                    frost={0.6}
                    tint={theme === "dark" ? 0.07 : 0.42}
                    className="border border-primary/35 px-4 py-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <span className="relative flex size-2.5">
                        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
                      </span>
                      <div className="flex flex-col">
                        <span className="font-mono text-[10px] tracking-widest text-primary uppercase">
                          Live On-Chain Pool
                        </span>
                        <a
                          href={`${EXPLORER_URL}/contract/${onChainPool.contractId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs text-foreground hover:text-primary"
                        >
                          {shortAddress(onChainPool.contractId, 8, 6)}
                          <ArrowUpRight className="size-3.5" />
                        </a>
                      </div>
                    </div>
                  </LiquidGlass>
                )}

                {onChainPool ? (
                  <LiquidActionButton
                    variant="subtle"
                    disabled={busy}
                    onClick={() => void refreshOnChainPool()}
                    className="h-12 px-4"
                  >
                    <RefreshCw className={cn("size-4 text-primary", busy && "animate-spin")} />
                    <span>Sync RPC</span>
                  </LiquidActionButton>
                ) : null}
              </>
            ) : (
              /* NO WALLET CONNECTED YET — Connect Freighter + optional Sandbox Preview */
              <>
                <LiquidActionButton
                  liquid
                  variant="primary"
                  disabled={busy}
                  onClick={() => setWalletModalOpen(true)}
                  className="h-12 px-6 text-sm"
                >
                  <Wallet className="size-4" />
                  <span>Connect Freighter Wallet</span>
                </LiquidActionButton>
                {!demoSession ? (
                  <LiquidActionButton
                    variant="subtle"
                    disabled={busy}
                    onClick={() => void createDemoPosition()}
                    className="h-12 px-4"
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin text-primary" />
                    ) : (
                      <Sparkles className="size-4 text-primary" />
                    )}
                    <span>1-Click Demo</span>
                  </LiquidActionButton>
                ) : null}
              </>
            )}

            <LiquidActionButton
              variant="subtle"
              onClick={() => setRoute("protocol")}
              className="h-12 px-4"
            >
              <Layers className="size-4 text-primary" />
              <span>Architecture</span>
            </LiquidActionButton>
          </div>
        </div>
      </div>

      {/* Live Status Strip */}
      <motion.div
        layout
        className={cn(
          "surface-bar flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 font-mono text-xs transition-colors",
          statusError
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : busy
              ? "border-primary/40 bg-primary/10 text-primary"
              : "border-border text-muted-foreground",
        )}
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center gap-2.5">
          {busy ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
          ) : (
            <Radio
              className={cn(
                "size-3.5 shrink-0",
                statusError ? "text-destructive" : "text-primary",
              )}
            />
          )}
          <span className={cn(!statusError && "text-foreground")}>
            {busy ? busyLabel : statusMessage}
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-muted-foreground">
            RPC{" "}
            <span className="text-foreground">soroban-testnet.stellar.org</span>
          </span>
          {latestLedger > 0 ? (
            <span className="rounded-md border border-primary/25 bg-primary/10 px-2 py-0.5 text-primary tabular-nums">
              LEDGER #{latestLedger.toLocaleString()}
            </span>
          ) : null}
        </div>
      </motion.div>

      {/* Top 4-Column Full-Bleed Telemetry KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SpotlightPanel className="p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
              01 · Your Position
            </span>
            <Badge
              variant="outline"
              className="border-primary/30 bg-primary/10 font-mono text-[10px] text-primary"
            >
              {isWalletMode ? "ON-CHAIN WALLET" : demoSession ? "DEMO" : "LENDER"}
            </Badge>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <AnimatedMetric
              value={positionXlm}
              decimals={position % STROOPS === 0n ? 0 : 2}
              active={poolActive}
              className="text-3xl font-bold tracking-tight text-foreground"
            />
            <span className="font-mono text-xs text-muted-foreground">
              {activeTokenSymbol}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {poolActive
              ? isWalletMode
                ? `Read live via deposit_of(${shortAddress(wallet?.address ?? "", 5, 4)})`
                : "Deposited inside isolated Testnet fixture"
              : isWalletMode
                ? "Deploy or load an on-chain pool, then deposit XLM"
                : "Connect Freighter or launch a Testnet pool"}
          </p>
        </SpotlightPanel>

        <SpotlightPanel className="p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
              02 · Pool Liquid Cash
            </span>
            <Badge
              variant="outline"
              className={cn(
                "font-mono text-[10px]",
                poolActive && poolCash === 0n
                  ? "border-amber-500/40 bg-amber-500/12 text-amber-signal"
                  : "border-emerald-500/35 bg-emerald-500/10 text-emerald-signal",
              )}
            >
              {poolActive
                ? poolCash === 0n
                  ? "ILLIQUID"
                  : "AVAILABLE"
                : "STANDBY"}
            </Badge>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <AnimatedMetric
              value={cashXlm}
              decimals={poolCash % STROOPS === 0n ? 0 : 2}
              active={poolActive}
              className="text-3xl font-bold tracking-tight text-primary"
            />
            <span className="font-mono text-xs text-muted-foreground">
              {activeTokenSymbol}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {poolActive
              ? `Utilization ${utilizationPct}% · ${debtXlm.toLocaleString()} ${activeTokenSymbol} borrowed`
              : "Live Soroban SAC reserve balance"}
          </p>
        </SpotlightPanel>

        <SpotlightPanel className="p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
              03 · Active Exits
            </span>
            <Badge
              variant="outline"
              className="border-border bg-secondary font-mono text-[10px] text-foreground"
            >
              {landedCount} LANDED
            </Badge>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <AnimatedMetric
              value={openRows.length}
              active={true}
              className="text-3xl font-bold tracking-tight text-foreground"
            />
            <span className="font-mono text-xs text-muted-foreground">
              ARMED IN BROWSER
            </span>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {rows.length} total signed XDR bundles saved locally
          </p>
        </SpotlightPanel>

        <SpotlightPanel className="p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
              04 · {isWalletMode ? "Preflight Watcher" : "Watcher Relayer"}
            </span>
            <span className="flex items-center gap-1.5 font-mono text-[10px] text-primary">
              <span
                className={cn(
                  "size-2 rounded-full",
                  autoSubmit ? "animate-pulse bg-primary" : "bg-muted-foreground",
                )}
              />
              {watching
                ? "PROBING"
                : autoSubmit
                  ? isWalletMode
                    ? "LIVE PROBE"
                    : "AUTO-SUBMIT"
                  : "PAUSED"}
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <AnimatedMetric
              value={latestLedger}
              active={latestLedger > 0}
              prefix="#"
              className="text-3xl font-bold tracking-tight text-foreground"
            />
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {isWalletMode
              ? "Simulates Soroban preflight every ledger close"
              : "Polls every 4.5s · Unrelated fee-payer submission"}
          </p>
        </SpotlightPanel>
      </div>

      {/* Main 12-Column Full-Viewport Operational Cockpit */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* LEFT 5 COLS: Pure On-Chain Pool Console (or Demo Pool when disconnected) */}
        <SpotlightPanel className="flex flex-col gap-5 p-5 xl:col-span-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <TelemetryTag code="POOL">
                {isWalletMode
                  ? "Live Soroban Pool Contract"
                  : "Isolated Testnet Fixture"}
              </TelemetryTag>
              <h2 className="mt-2.5 text-xl font-semibold tracking-tight text-foreground">
                {isWalletMode
                  ? "On-Chain Liquidity & Position"
                  : "Liquidity Simulator & Reserves"}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {isWalletMode
                  ? "Deploy a fresh XLM pool or attach an existing Testnet contract. Every deposit, borrow, and repay executes on Stellar Testnet via Freighter."
                  : "Connect Freighter to transact 100% on-chain, or run a disposable Testnet fixture below."}
              </p>
            </div>
            {activePoolId ? (
              <a
                href={`${EXPLORER_URL}/contract/${activePoolId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-secondary/70 px-2.5 py-1.5 font-mono text-[11px] text-primary transition hover:border-primary/50"
              >
                Contract <ArrowUpRight className="size-3.5" />
              </a>
            ) : null}
          </div>

          <LiquidityTelemetryChart
            history={history}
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

          {isWalletMode ? (
            /* 100% ON-CHAIN FREIGHTER CONTROLS — ZERO DEMO BUTTONS */
            <div className="flex flex-col gap-3.5">
              {/* Attach / Deploy On-Chain Pool */}
              <div className="surface-inset flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <span>Target Testnet Pool Contract</span>
                  <button
                    type="button"
                    disabled={busy || !wallet?.isTestnet}
                    onClick={() => void deployOnChainPool()}
                    className="cursor-pointer font-semibold text-primary hover:underline disabled:opacity-40"
                  >
                    + Deploy Fresh XLM Pool
                  </button>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={poolInput}
                    onChange={(e) => setPoolInput(e.target.value)}
                    placeholder={
                      onChainPool?.contractId ??
                      "Paste Soroban pool contract ID (C…)"
                    }
                    className="h-9 border-border bg-background/80 font-mono text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !poolInput.trim()}
                    onClick={() => void loadOnChainPool(poolInput)}
                    className="h-9 shrink-0 border-primary/35 font-mono text-xs text-primary hover:bg-primary/10"
                  >
                    Load
                  </Button>
                </div>
              </div>

              {/* Real Freighter Deposit / Borrow / Repay Controls */}
              {onChainPool ? (
                <LiquidGlass
                  radius={16}
                  bevelDepth={12}
                  scale={30}
                  aberration={3}
                  frost={0.7}
                  tint={theme === "dark" ? 0.06 : 0.42}
                  className="border border-primary/25 p-3.5"
                >
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="flex gap-1.5">
                        <Input
                          inputMode="decimal"
                          value={depositInput}
                          onChange={(e) => setDepositInput(e.target.value)}
                          placeholder="Amount"
                          disabled={busy}
                          className="h-10 border-border bg-background/85 font-mono text-xs tabular-nums"
                        />
                        <LiquidActionButton
                          variant="primary"
                          disabled={busy || !wallet?.isTestnet}
                          onClick={() => void walletDeposit(depositInput)}
                          className="h-10 shrink-0 px-3.5 text-xs"
                        >
                          <PlusCircle className="size-3.5" />
                          <span>Deposit</span>
                        </LiquidActionButton>
                      </div>

                      <div className="flex gap-1.5">
                        <Input
                          inputMode="decimal"
                          value={borrowInput}
                          onChange={(e) => setBorrowInput(e.target.value)}
                          placeholder="Amount"
                          disabled={busy || poolCash === 0n}
                          className="h-10 border-border bg-background/85 font-mono text-xs tabular-nums"
                        />
                        <LiquidActionButton
                          variant="glass"
                          disabled={busy || poolCash === 0n || !wallet?.isTestnet}
                          onClick={() => void walletBorrow(borrowInput)}
                          className="h-10 shrink-0 px-3.5 text-xs"
                        >
                          <Flame className="size-3.5 text-amber-signal" />
                          <span>Borrow</span>
                        </LiquidActionButton>
                      </div>
                    </div>

                    {debt > 0n ? (
                      <LiquidActionButton
                        variant="primary"
                        disabled={busy || !wallet?.isTestnet}
                        onClick={() => void walletRepay()}
                        className="h-10 w-full text-xs"
                      >
                        <ArrowDownToLine className="size-3.5" />
                        <span>
                          Repay On-Chain Debt ({formatXlm(debt)} {activeTokenSymbol})
                        </span>
                      </LiquidActionButton>
                    ) : null}
                  </div>
                </LiquidGlass>
              ) : (
                <LiquidActionButton
                  liquid
                  variant="primary"
                  disabled={busy || !wallet?.isTestnet}
                  onClick={() => void deployOnChainPool()}
                  className="h-11 w-full"
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Rocket className="size-4" />
                  )}
                  <span>Deploy Your On-Chain XLM Pool (Freighter)</span>
                </LiquidActionButton>
              )}

              {/* Verified On-Chain Contract Metadata */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-primary" />
                    On-Chain Contract Bindings
                  </span>
                  <span>Zero Mocks</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    { label: "Freighter Signer", value: wallet?.address },
                    { label: "Pool Contract", value: onChainPool?.contractId },
                    { label: "Pool Token", value: onChainPool?.tokenId },
                    {
                      label: onChainPool?.isExternalRef
                        ? "CAP-85 External Wasm"
                        : "Pinned Wasm Hash",
                      value: onChainPool?.wasmHashHex,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                          {item.label}
                        </div>
                        <div className="truncate font-mono text-xs text-foreground">
                          {item.value ? shortAddress(item.value, 6, 5) : "—"}
                        </div>
                      </div>
                      {item.value ? (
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
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* WALLET NOT CONNECTED YET — Show Connect Freighter + Optional Demo Pool */
            <>
              <LiquidGlass
                radius={16}
                bevelDepth={12}
                scale={32}
                aberration={3}
                frost={0.7}
                tint={theme === "dark" ? 0.06 : 0.42}
                className="border border-primary/25 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  {!demoSession ? (
                    <>
                      <LiquidActionButton
                        variant="primary"
                        disabled={busy}
                        onClick={() => setWalletModalOpen(true)}
                        className="flex-1"
                      >
                        <Wallet className="size-4" />
                        <span>Connect Freighter</span>
                      </LiquidActionButton>
                      <LiquidActionButton
                        variant="glass"
                        disabled={busy}
                        onClick={() => void createDemoPosition()}
                        className="flex-1"
                      >
                        <Zap className="size-4 text-primary" />
                        <span>Demo Pool (1,000 XLM)</span>
                      </LiquidActionButton>
                    </>
                  ) : (
                    <>
                      <LiquidActionButton
                        variant="glass"
                        disabled={busy || poolCash === 0n}
                        onClick={() => void demoBorrow()}
                        className="flex-1"
                      >
                        <Flame className="size-4 text-amber-signal" />
                        <span>Borrow from Pool</span>
                      </LiquidActionButton>
                      <LiquidActionButton
                        variant="primary"
                        disabled={busy || debt === 0n}
                        onClick={() => void demoRepay()}
                        className="flex-1"
                      >
                        <ArrowDownToLine className="size-4" />
                        <span>Repay Pool ({formatXlm(debt)} XLM)</span>
                      </LiquidActionButton>
                    </>
                  )}
                </div>
              </LiquidGlass>

              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <KeyRound className="size-3.5 text-primary" />
                    Preview Session Keys (Connect Wallet for Live Mode)
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    { label: "Lender", value: demoSession?.lender.publicKey() },
                    { label: "Relayer", value: demoSession?.relayer.publicKey() },
                    { label: "Borrower", value: demoSession?.borrower.publicKey() },
                    { label: "Fixture Pool", value: demoSession?.pool },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                          {item.label}
                        </div>
                        <div className="truncate font-mono text-xs text-foreground">
                          {item.value ? shortAddress(item.value, 6, 5) : "Not active"}
                        </div>
                      </div>
                      {item.value ? (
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
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </SpotlightPanel>

        {/* CENTER 4 COLS: Pre-Signed Exit Composer */}
        <SpotlightPanel
          activeFrame={poolActive && position > 0n}
          className="flex flex-col gap-5 p-5 xl:col-span-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <TelemetryTag code="SIGN">Offline Authorization</TelemetryTag>
              <h2 className="mt-2.5 text-xl font-semibold tracking-tight text-foreground">
                Sign an Exit
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Zero custody. Funds always settle directly to the lender&apos;s
                Stellar address or roll back atomically.
              </p>
            </div>
            <Lock className="size-5 shrink-0 text-primary/80" />
          </div>

          <form onSubmit={onSubmit} className="flex flex-1 flex-col gap-4">
            {/* Spring-Animated Mode Toggle */}
            <div
              role="radiogroup"
              aria-label="Exit execution mode"
              className="surface-inset grid grid-cols-2 gap-1.5 rounded-xl border border-border p-1.5"
            >
              {(
                [
                  { id: "wait", title: "Wait for cash", sub: "Land once floor met" },
                  { id: "early", title: "Exit early", sub: "Trigger on cash drop" },
                ] as const
              ).map((option) => {
                const active = mode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!canSign}
                    onClick={() => setMode(option.id)}
                    className={cn(
                      "relative cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors disabled:cursor-default disabled:opacity-50",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active ? (
                      <motion.span
                        layoutId="exit-mode-pill"
                        transition={{ type: "spring", stiffness: 380, damping: 30 }}
                        className="absolute inset-0 rounded-lg border border-primary/40 bg-primary/14"
                      />
                    ) : null}
                    <span className="relative block text-xs font-semibold">
                      {option.title}
                    </span>
                    <span className="relative mt-0.5 block font-mono text-[10px] text-muted-foreground">
                      {option.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted-foreground uppercase">
                  Size
                </span>
                {[0.25, 0.5, 1].map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={!canSign}
                    onClick={() => applyAmountPreset(r)}
                    className="cursor-pointer rounded-md border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[11px] text-foreground transition hover:border-primary/50 hover:text-primary disabled:opacity-40"
                  >
                    {r * 100}%
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted-foreground uppercase">
                  Floor
                </span>
                {[
                  { label: "-0.5%", bps: 50 },
                  { label: "-1%", bps: 100 },
                  { label: "-5%", bps: 500 },
                ].map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    disabled={!canSign}
                    onClick={() => applySlippagePreset(s.bps)}
                    className="cursor-pointer rounded-md border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[11px] text-foreground transition hover:border-primary/50 hover:text-primary disabled:opacity-40"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Numeric Inputs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="exit-amount"
                  className="flex items-center justify-between text-xs font-medium text-foreground"
                >
                  <span>Withdrawal</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {activeTokenSymbol}
                  </span>
                </label>
                <Input
                  id="exit-amount"
                  inputMode="decimal"
                  disabled={!canSign}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="surface-inset h-10 border-border font-mono tabular-nums focus-visible:border-primary"
                  required
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="exit-floor"
                  className="flex items-center justify-between text-xs font-medium text-foreground"
                >
                  <span>Minimum Payout Floor</span>
                  <span className="font-mono text-[10px] text-primary">
                    min_gain
                  </span>
                </label>
                <Input
                  id="exit-floor"
                  inputMode="decimal"
                  disabled={!canSign}
                  value={floor}
                  onChange={(e) => setFloor(e.target.value)}
                  className="surface-inset h-10 border-border font-mono tabular-nums focus-visible:border-primary"
                  required
                />
              </div>

              <AnimatePresence initial={false}>
                {mode === "early" ? (
                  <motion.div
                    key="trigger-field"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22 }}
                    className="flex flex-col gap-1.5 sm:col-span-2"
                  >
                    <label
                      htmlFor="exit-trigger"
                      className="flex items-center justify-between text-xs font-medium text-amber-signal"
                    >
                      <span>Cash Trigger Threshold (strictly below)</span>
                      <span className="font-mono text-[10px] opacity-80">
                        cash_below · {activeTokenSymbol}
                      </span>
                    </label>
                    <Input
                      id="exit-trigger"
                      inputMode="decimal"
                      disabled={!canSign}
                      value={trigger}
                      onChange={(e) => setTrigger(e.target.value)}
                      className="surface-inset h-10 border-amber-500/40 font-mono tabular-nums focus-visible:border-amber-500"
                    />
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label
                  htmlFor="exit-expiry"
                  className="flex items-center justify-between text-xs font-medium text-foreground"
                >
                  <span>Valid Window</span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    ~{approxMinutes} min ({expiry || 0} ledgers)
                  </span>
                </label>
                <Input
                  id="exit-expiry"
                  type="number"
                  min={5}
                  max={17280}
                  disabled={!canSign}
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="surface-inset h-10 border-border font-mono tabular-nums focus-visible:border-primary"
                  required
                />
              </div>
            </div>

            <div className="rounded-xl border border-primary/20 bg-primary/8 px-3.5 py-2.5 text-xs text-muted-foreground">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>
                  {mode === "early"
                    ? "Executes only when target pool cash drops strictly below your trigger AND delivers at least your payout floor."
                    : "Binds your exact payout floor and live on-chain CAP-85 Wasm hash—reverts atomically on any haircut."}
                </span>
              </div>
            </div>

            <div className="mt-auto pt-1">
              <LiquidActionButton
                type="submit"
                liquid
                variant="primary"
                disabled={!canSign}
                className="h-12 w-full text-sm"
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
                      : "Sign Exit Authorization Offline"
                    : isWalletMode
                      ? onChainPool
                        ? "Deposit into Pool to Sign Exit"
                        : "Deploy or Load On-Chain Pool"
                      : "Launch Pool to Sign Exit"}
                </span>
              </LiquidActionButton>
            </div>
          </form>
        </SpotlightPanel>

        {/* RIGHT 3 COLS: Watcher Control, Armed Exits & Live Event Stream */}
        <SpotlightPanel className="flex flex-col gap-4 p-5 xl:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <TelemetryTag code="WATCH" pulse={autoSubmit && openRows.length > 0}>
                {isWalletMode ? "On-Chain Watcher" : "Relayer Feed"}
              </TelemetryTag>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-foreground">
                Armed Exits
              </h2>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
              <Switch
                checked={autoSubmit}
                onCheckedChange={setAutoSubmit}
                aria-label="Toggle live ledger watcher"
              />
              <span>{isWalletMode ? "Probe" : "Auto"}</span>
            </label>
          </div>

          {/* Active & Recent Exits List */}
          <div className="flex max-h-64 flex-col gap-2.5 overflow-y-auto pr-1">
            {rows.length === 0 ? (
              <div className="texture-hatch flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-4 py-7 text-center">
                <RefreshCw className="size-5 text-muted-foreground/70" />
                <p className="mt-2 text-xs font-medium text-foreground">
                  No signed exits yet
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Sign a Wait or Early exit to arm on-chain monitoring.
                </p>
              </div>
            ) : (
              rows.slice(0, 5).map((row) => {
                const badge = STATE_BADGE[row.state];
                const probe = readyProbes[row.bundle.terms.ticketHex];
                const canCancel =
                  row.state === "open" &&
                  ((isWalletMode &&
                    wallet?.isTestnet &&
                    wallet.address === row.bundle.signer) ||
                    (!isWalletMode &&
                      demoSession?.lender.publicKey() === row.bundle.signer));
                return (
                  <motion.div
                    layout
                    key={row.bundle.terms.ticketHex}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="surface-inset flex flex-col gap-2 rounded-xl border border-border p-3 transition hover:border-primary/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                        {formatXlm(BigInt(row.amount))} {activeTokenSymbol}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[10px]",
                          row.state === "open" && probe?.ready
                            ? "border-primary bg-primary/20 text-primary font-semibold"
                            : badge.tone,
                        )}
                      >
                        {row.state === "open" && probe?.ready
                          ? "Ready to Land"
                          : badge.label}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      Floor {formatXlm(BigInt(row.bundle.terms.minGain))}
                      {row.bundle.terms.cashBelow !== null
                        ? ` · < ${formatXlm(BigInt(row.bundle.terms.cashBelow))}`
                        : ""}
                      {" · "}#{row.bundle.terms.validUntil}
                    </div>
                    {row.state === "open" && probe && !probe.ready && probe.reason ? (
                      <div className="truncate font-mono text-[10px] text-amber-signal">
                        Hold: {probe.reason}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {isWalletMode && row.state === "open" && wallet?.isTestnet ? (
                        <Button
                          variant="default"
                          size="xs"
                          disabled={busy}
                          onClick={() =>
                            void submitExitOnChain(row.bundle.terms.ticketHex)
                          }
                          className="font-mono text-[10px]"
                        >
                          <Send data-icon="inline-start" />
                          Land On-Chain
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => inspectInVerifier(row.bundle)}
                        className="font-mono text-[10px]"
                      >
                        Verify XDR
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => downloadBundleFile(row.bundle)}
                        className="font-mono text-[10px]"
                      >
                        <Download data-icon="inline-start" />
                        JSON
                      </Button>
                      {canCancel ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={busy}
                          onClick={() =>
                            void cancelExitOrder(row.bundle.terms.ticketHex)
                          }
                          className="font-mono text-[10px] text-destructive hover:text-destructive"
                        >
                          <Trash2 data-icon="inline-start" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </motion.div>
                );
              })
            )}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setRoute("exits")}
            className="w-full justify-between border-primary/25 font-mono text-xs hover:border-primary/50"
          >
            <span>Open Full Ledger &amp; XDR Verifier</span>
            <ArrowRight data-icon="inline-end" />
          </Button>

          <Separator className="bg-border" />

          {/* Live Telemetry Stream */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Activity className="size-3 text-primary" />
                Live On-Chain Feed
              </span>
              <span>{activity.length} events</span>
            </div>
            <div className="flex max-h-44 flex-col gap-2 overflow-y-auto pr-1">
              {activity.slice(0, 8).map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start gap-2 rounded-lg border border-border/70 bg-secondary/35 px-2.5 py-2 text-[11px]"
                >
                  <span
                    className={cn(
                      "mt-1 size-1.5 shrink-0 rounded-full",
                      ev.tone === "success" && "bg-primary",
                      ev.tone === "warn" && "bg-amber-500",
                      ev.tone === "error" && "bg-destructive",
                      ev.tone === "info" && "bg-emerald-500/70",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground">{ev.title}</div>
                    {ev.detail ? (
                      <div className="truncate font-mono text-[10px] text-muted-foreground">
                        {ev.detail}
                      </div>
                    ) : null}
                    {ev.txHash ? (
                      <a
                        href={`${EXPLORER_URL}/tx/${ev.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
                      >
                        tx {ev.txHash.slice(0, 10)}…
                        <ArrowUpRight className="size-2.5" />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SpotlightPanel>
      </div>
    </div>
  );
}
