import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowUpRight,
  Moon,
  Sun,
  Wallet,
} from "lucide-react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LiquidityBackdrop } from "@/components/LiquidityBackdrop";
import { DynamicStatusPill } from "@/components/DynamicStatusPill";
import { WalletModal } from "@/components/WalletModal";
import { ConsolePage } from "@/pages/ConsolePage";
import { ExitsVerifierPage } from "@/pages/ExitsVerifierPage";
import { ProtocolPage } from "@/pages/ProtocolPage";
import { ThemeProvider, useTheme } from "@/lib/theme";
import {
  MATERIALIZE_ANIMATE,
  MATERIALIZE_EXIT,
  MATERIALIZE_INITIAL,
  SPRING_CRISP,
  SPRING_LIQUID,
} from "@/lib/springs";
import {
  EXPLORER_URL,
  PosternProvider,
  shortAddress,
  usePostern,
  type PageRoute,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const NAV_ITEMS: Array<{ id: PageRoute; label: string }> = [
  { id: "console", label: "Exit" },
  { id: "exits", label: "Activity" },
  { id: "protocol", label: "How it works" },
];

function PosternShell() {
  const {
    route,
    setRoute,
    rows,
    wallet,
    walletBalance,
    setWalletModalOpen,
  } = usePostern();
  const { theme, toggleTheme } = useTheme();
  const openCount = rows.filter((r) => r.state === "open").length;

  return (
    <div className="relative min-h-screen w-full text-foreground">
      <LiquidityBackdrop />

      {/* Minimal Floating Apple Liquid Glass Navigation Dock */}
      <header className="sticky top-0 z-40 w-full px-3 pt-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-2.5 md:flex-nowrap">
          {/* Left: Brand Pill */}
          <LiquidGlass
            radius={999}
            bevelDepth={10}
            scale={28}
            aberration={3}
            frost={0.65}
            tint={theme === "dark" ? 0.08 : 0.48}
            className="shrink-0 border border-border/80 shadow-[var(--glass-shadow)]"
          >
            <button
              type="button"
              onClick={() => setRoute("console")}
              className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2 transition active:scale-95 sm:px-4"
            >
              <span className="relative block h-4 w-3.5 shrink-0 rounded-t-full border-[1.8px] border-primary">
                <span className="absolute inset-x-[3px] top-[4px] bottom-0 rounded-t-full bg-primary" />
              </span>
              <span className="font-mono text-xs font-bold tracking-[0.2em] text-foreground">
                POSTERN
              </span>
            </button>
          </LiquidGlass>

          {/* Center: Apple iOS 26 Floating Liquid Glass Capsule Tab Bar */}
          <div className="order-3 flex w-full justify-center md:order-2 md:w-auto">
            <LiquidGlass
              radius={999}
              bevelDepth={12}
              scale={36}
              aberration={4}
              frost={0.7}
              tint={theme === "dark" ? 0.09 : 0.5}
              className="border border-border/80 p-1 shadow-[var(--glass-shadow)]"
            >
              <nav aria-label="Primary navigation" className="flex items-center gap-1">
                {NAV_ITEMS.map((item) => {
                  const active = route === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setRoute(item.id)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors active:scale-95 sm:px-5",
                        active
                          ? "text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="apple-nav-lens"
                          transition={SPRING_LIQUID}
                          className="absolute inset-0 rounded-full bg-primary shadow-[0_6px_20px_-6px_rgba(31,107,53,0.65)]"
                        />
                      ) : null}
                      <span className="relative">{item.label}</span>
                      {item.id === "exits" && openCount > 0 ? (
                        <span
                          className={cn(
                            "relative rounded-full px-1.5 font-mono text-[10px] font-bold",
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
            </LiquidGlass>
          </div>

          {/* Right: Theme Switch + Single Connect Wallet Capsule */}
          <div className="order-2 flex shrink-0 items-center gap-2 md:order-3">
            <LiquidGlass
              radius={999}
              bevelDepth={9}
              scale={24}
              aberration={3}
              frost={0.65}
              tint={theme === "dark" ? 0.08 : 0.48}
              className="border border-border/80 shadow-[var(--glass-shadow)]"
            >
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                className="inline-flex size-9 cursor-pointer items-center justify-center text-foreground transition hover:text-primary active:scale-90"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {theme === "dark" ? (
                    <motion.span
                      key="sun"
                      initial={{ rotate: -60, opacity: 0, scale: 0.6 }}
                      animate={{ rotate: 0, opacity: 1, scale: 1 }}
                      exit={{ rotate: 60, opacity: 0, scale: 0.6 }}
                      transition={{ duration: 0.16 }}
                    >
                      <Sun className="size-4" />
                    </motion.span>
                  ) : (
                    <motion.span
                      key="moon"
                      initial={{ rotate: 60, opacity: 0, scale: 0.6 }}
                      animate={{ rotate: 0, opacity: 1, scale: 1 }}
                      exit={{ rotate: -60, opacity: 0, scale: 0.6 }}
                      transition={{ duration: 0.16 }}
                    >
                      <Moon className="size-4" />
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            </LiquidGlass>

            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => setWalletModalOpen(true)}
              className={cn(
                "btn-shimmer inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-all",
                wallet
                  ? wallet.isTestnet
                    ? "apple-glass-card border-primary/40 text-foreground hover:border-primary/70"
                    : "border-amber-500/55 bg-amber-500/15 text-amber-signal"
                  : "border-primary/70 bg-primary text-primary-foreground shadow-[0_8px_24px_-6px_rgba(31,107,53,0.6)] hover:brightness-105",
              )}
            >
              {wallet ? (
                wallet.isTestnet ? (
                  <>
                    <span className="size-2 rounded-full bg-primary" />
                    <span className="font-mono">
                      {shortAddress(wallet.address, 4, 4)}
                    </span>
                    {walletBalance !== null ? (
                      <span className="hidden font-mono text-[11px] text-primary tabular-nums sm:inline">
                        · {Math.round(walletBalance).toLocaleString()} XLM
                      </span>
                    ) : null}
                  </>
                ) : (
                  <>
                    <AlertTriangle className="size-3.5 text-amber-signal" />
                    <span>Testnet only</span>
                  </>
                )
              ) : (
                <>
                  <Wallet className="size-3.5" />
                  <span>Connect Wallet</span>
                </>
              )}
            </motion.button>
          </div>
        </div>
      </header>

      {/* Apple Dynamic Island Live Status Capsule */}
      <DynamicStatusPill />

      {/* Main Serene Workspace */}
      <main className="relative z-10 w-full px-4 pt-4 pb-16 sm:px-6">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={route}
            initial={MATERIALIZE_INITIAL}
            animate={MATERIALIZE_ANIMATE}
            exit={MATERIALIZE_EXIT}
            transition={SPRING_CRISP}
          >
            {route === "console" ? <ConsolePage /> : null}
            {route === "exits" ? <ExitsVerifierPage /> : null}
            {route === "protocol" ? <ProtocolPage /> : null}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Minimal Quiet Footer */}
      <footer className="relative z-10 mx-auto flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-3 px-6 py-6 text-xs text-muted-foreground">
        <span>Postern · Stellar Testnet</span>
        <a
          href={EXPLORER_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 transition hover:text-primary"
        >
          Stellar.Expert <ArrowUpRight className="size-3" />
        </a>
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
