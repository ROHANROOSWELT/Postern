import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  FileKey2,
  Moon,
  Sun,
  TerminalSquare,
  Wallet,
} from "lucide-react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LiquidityBackdrop } from "@/components/LiquidityBackdrop";
import { WalletModal } from "@/components/WalletModal";
import { ConsolePage } from "@/pages/ConsolePage";
import { ExitsVerifierPage } from "@/pages/ExitsVerifierPage";
import { ProtocolPage } from "@/pages/ProtocolPage";
import { ThemeProvider, useTheme } from "@/lib/theme";
import {
  EXPLORER_URL,
  PosternProvider,
  shortAddress,
  usePostern,
  type PageRoute,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const NAV_ITEMS: Array<{
  id: PageRoute;
  label: string;
  shortLabel: string;
  icon: typeof TerminalSquare;
}> = [
  {
    id: "console",
    label: "Exit Console",
    shortLabel: "Console",
    icon: TerminalSquare,
  },
  {
    id: "exits",
    label: "Exits & XDR Verifier",
    shortLabel: "Exits",
    icon: FileKey2,
  },
  {
    id: "protocol",
    label: "Protocol & Proofs",
    shortLabel: "Protocol",
    icon: Cpu,
  },
];

function PosternShell() {
  const {
    route,
    setRoute,
    rows,
    latestLedger,
    watching,
    wallet,
    walletBalance,
    setWalletModalOpen,
  } = usePostern();
  const { theme, toggleTheme } = useTheme();
  const openCount = rows.filter((r) => r.state === "open").length;

  return (
    <div className="relative min-h-screen w-full text-foreground">
      <LiquidityBackdrop />

      {/* Sticky Full-Width Top Navigation with Aceternity LiquidGlass Dock */}
      <header className="sticky top-0 z-40 w-full px-3 pt-3 sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-[1680px]">
          <LiquidGlass
            radius={18}
            bevelDepth={12}
            scale={36}
            aberration={3}
            frost={0.75}
            tint={theme === "dark" ? 0.07 : 0.42}
            className="border border-primary/25 shadow-[0_18px_48px_-24px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.22)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
              {/* Brand */}
              <button
                type="button"
                onClick={() => setRoute("console")}
                className="group flex cursor-pointer items-center gap-3 text-left"
              >
                <span className="relative flex size-8 items-center justify-center rounded-lg border border-primary/45 bg-primary/14 shadow-[0_0_16px_-4px_var(--signal-glow)] transition group-hover:scale-105">
                  <span className="relative block h-4 w-3.5 rounded-t-full border-[1.8px] border-primary">
                    <span className="absolute inset-x-[3px] top-[4px] bottom-0 rounded-t-full bg-primary" />
                  </span>
                </span>
                <div className="flex flex-col">
                  <span className="font-mono text-sm font-bold tracking-[0.2em] text-foreground">
                    POSTERN
                  </span>
                  <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                    Soroban Exit Wrapper
                  </span>
                </div>
              </button>

              {/* Center Multipage Navigation */}
              <nav
                aria-label="Primary navigation"
                className="surface-inset flex items-center gap-1 rounded-xl border border-border/80 p-1"
              >
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = route === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setRoute(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5",
                        active
                          ? "text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="nav-active-pill"
                          transition={{
                            type: "spring",
                            stiffness: 400,
                            damping: 32,
                          }}
                          className="absolute inset-0 rounded-lg bg-primary shadow-[0_4px_18px_-4px_rgba(31,107,53,0.45)]"
                        />
                      ) : null}
                      <Icon className="relative size-3.5" />
                      <span className="relative hidden sm:inline">
                        {item.label}
                      </span>
                      <span className="relative sm:hidden">
                        {item.shortLabel}
                      </span>
                      {item.id === "exits" && openCount > 0 ? (
                        <span
                          className={cn(
                            "relative ml-0.5 rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold",
                            active
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-primary/20 text-primary",
                          )}
                        >
                          {openCount}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </nav>

              {/* Right Telemetry + Theme Toggle + Connect Wallet */}
              <div className="flex items-center gap-2">
                <div className="surface-inset hidden items-center gap-2 rounded-full border border-primary/25 px-3 py-1.5 font-mono text-[11px] xl:flex">
                  <span className="relative flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-75" />
                    <span className="relative inline-flex size-2 rounded-full bg-primary" />
                  </span>
                  <span className="text-foreground">Testnet</span>
                  {latestLedger > 0 ? (
                    <span className="text-primary tabular-nums">
                      #{latestLedger.toLocaleString()}
                    </span>
                  ) : null}
                </div>

                {/* Light / Dark Theme Switch */}
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  title={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  className="surface-inset inline-flex size-9 cursor-pointer items-center justify-center rounded-xl border border-border text-foreground transition-all hover:border-primary/50 hover:text-primary active:scale-95"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {theme === "dark" ? (
                      <motion.span
                        key="sun"
                        initial={{ rotate: -45, opacity: 0, scale: 0.7 }}
                        animate={{ rotate: 0, opacity: 1, scale: 1 }}
                        exit={{ rotate: 45, opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.16 }}
                      >
                        <Sun className="size-4" />
                      </motion.span>
                    ) : (
                      <motion.span
                        key="moon"
                        initial={{ rotate: 45, opacity: 0, scale: 0.7 }}
                        animate={{ rotate: 0, opacity: 1, scale: 1 }}
                        exit={{ rotate: -45, opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.16 }}
                      >
                        <Moon className="size-4" />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>

                {/* Connect Wallet Button */}
                <button
                  type="button"
                  onClick={() => setWalletModalOpen(true)}
                  className={cn(
                    "btn-shimmer inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3.5 font-mono text-xs font-semibold transition-all active:scale-[0.98]",
                    wallet
                      ? wallet.isTestnet
                        ? "border-primary/45 bg-primary/14 text-foreground hover:border-primary/70 hover:bg-primary/20"
                        : "border-amber-500/55 bg-amber-500/15 text-amber-signal hover:bg-amber-500/25"
                      : "border-primary/70 bg-primary text-primary-foreground shadow-[0_6px_20px_-6px_rgba(31,107,53,0.65)] hover:brightness-105",
                  )}
                >
                  {wallet ? (
                    wallet.isTestnet ? (
                      <>
                        <span className="size-2 rounded-full bg-primary" />
                        <span>{shortAddress(wallet.address, 5, 4)}</span>
                        {walletBalance !== null ? (
                          <span className="surface-inset hidden rounded-md px-1.5 py-0.5 text-[10px] text-primary tabular-nums sm:inline">
                            {Math.round(walletBalance).toLocaleString()} XLM
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="size-3.5 text-amber-signal" />
                        <span>Switch to Testnet</span>
                      </>
                    )
                  ) : (
                    <>
                      <Wallet className="size-3.5" />
                      <span>Connect Wallet</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </LiquidGlass>
        </div>
      </header>

      {/* Main Full-Bleed Viewport Workspace */}
      <main className="relative z-10 mx-auto w-full max-w-[1680px] px-3 pt-5 pb-12 sm:px-6 lg:px-8">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 12, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -8, filter: "blur(3px)" }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {route === "console" ? <ConsolePage /> : null}
            {route === "exits" ? <ExitsVerifierPage /> : null}
            {route === "protocol" ? <ProtocolPage /> : null}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Technical Footer Rail */}
      <footer className="relative z-10 mx-auto w-full max-w-[1680px] border-t border-border/70 px-4 py-5 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] text-muted-foreground">
          <div className="flex items-center gap-2.5">
            <Activity
              className={cn(
                "size-3.5",
                watching ? "animate-pulse text-primary" : "text-primary/70",
              )}
            />
            <span>
              POSTERN · Immutable, Adminless Soroban Withdrawal Wrapper ·
              Stellar Testnet
            </span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setRoute("console")}
              className="cursor-pointer transition hover:text-primary"
            >
              Console
            </button>
            <button
              type="button"
              onClick={() => setRoute("exits")}
              className="cursor-pointer transition hover:text-primary"
            >
              Verifier
            </button>
            <button
              type="button"
              onClick={() => setRoute("protocol")}
              className="cursor-pointer transition hover:text-primary"
            >
              Protocol
            </button>
            <a
              href={EXPLORER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition hover:text-primary"
            >
              Stellar.Expert <ArrowUpRight className="size-3" />
            </a>
          </div>
        </div>
      </footer>

      <WalletModal />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <PosternProvider>
          <PosternShell />
        </PosternProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
