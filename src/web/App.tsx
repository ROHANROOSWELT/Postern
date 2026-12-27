import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  FileKey2,
  Globe,
  Layers,
  Moon,
  ShieldAlert,
  Sun,
  TerminalSquare,
  Wallet,
} from "lucide-react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LiquidityBackdrop } from "@/components/LiquidityBackdrop";
import { DynamicStatusPill } from "@/components/DynamicStatusPill";
import { WalletModal } from "@/components/WalletModal";
import { AttackLabPage } from "@/pages/AttackLabPage";
import { BlendEmbedPreviewPage } from "@/pages/BlendEmbedPreviewPage";
import { ConsolePage } from "@/pages/ConsolePage";
import { ExitsVerifierPage } from "@/pages/ExitsVerifierPage";
import { MainnetInspectorPage } from "@/pages/MainnetInspectorPage";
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

const NAV_ITEMS: Array<{
  id: PageRoute;
  label: string;
  mobileLabel: string;
  icon: typeof TerminalSquare;
}> = [
  { id: "console", label: "Exit", mobileLabel: "Exit", icon: TerminalSquare },
  { id: "embed", label: "Blend Embed", mobileLabel: "Blend", icon: Layers },
  { id: "attack", label: "Break It", mobileLabel: "Attack", icon: ShieldAlert },
  { id: "mainnet", label: "Mainnet", mobileLabel: "Mainnet", icon: Globe },
  { id: "exits", label: "Activity", mobileLabel: "Activity", icon: FileKey2 },
  { id: "protocol", label: "How it works", mobileLabel: "Guide", icon: Cpu },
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
    <div className="relative flex min-h-dvh w-full flex-col text-foreground">
      <LiquidityBackdrop />

      {/* Minimal Floating Apple Liquid Glass Top Bar + Sticky Dynamic Island */}
      <header className="sticky top-0 z-40 w-full px-3 pt-3 sm:px-6 sm:pt-4">
        <div className="mx-auto flex w-full max-w-[1380px] items-center justify-between gap-2.5">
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
              className="flex cursor-pointer items-center gap-2 px-3 py-2 transition active:scale-95 sm:gap-2.5 sm:px-4"
            >
              <span className="relative block h-4 w-3.5 shrink-0 rounded-t-full border-[1.8px] border-primary">
                <span className="absolute inset-x-[3px] top-[4px] bottom-0 rounded-t-full bg-primary" />
              </span>
              <span className="font-mono text-xs font-bold tracking-[0.18em] text-foreground">
                POSTERN
              </span>
            </button>
          </LiquidGlass>

          {/* Center (Desktop md+): Apple iOS 26 Floating Liquid Glass Capsule Tab Bar */}
          <div className="hidden md:flex md:justify-center">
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
                        "relative flex cursor-pointer items-center gap-1.5 rounded-full px-5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors active:scale-95",
                        active
                          ? "text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="apple-nav-lens-desktop"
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
          <div className="flex shrink-0 items-center gap-2">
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
                "btn-shimmer inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold whitespace-nowrap transition-all sm:gap-2 sm:px-4",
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
                    <span>Testnet</span>
                  </>
                )
              ) : (
                <>
                  <Wallet className="size-3.5" />
                  <span className="hidden xs:inline sm:inline">Connect Wallet</span>
                  <span className="sm:hidden">Connect</span>
                </>
              )}
            </motion.button>
          </div>
        </div>
        {/* Apple Dynamic Island Live Status Capsule — stays visible while scrolling */}
        <DynamicStatusPill />
      </header>

      {/* Main Workspace — vertically balanced on fullscreen desktop, spacious on mobile */}
      <main className="relative z-10 flex w-full flex-1 flex-col justify-center px-3.5 pt-4 pb-28 sm:px-6 md:py-8">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={route}
            initial={MATERIALIZE_INITIAL}
            animate={MATERIALIZE_ANIMATE}
            exit={MATERIALIZE_EXIT}
            transition={SPRING_CRISP}
            className="w-full"
          >
            {route === "console" ? <ConsolePage /> : null}
            {route === "embed" ? <BlendEmbedPreviewPage /> : null}
            {route === "attack" ? <AttackLabPage /> : null}
            {route === "mainnet" ? <MainnetInspectorPage /> : null}
            {route === "exits" ? <ExitsVerifierPage /> : null}
            {route === "protocol" ? <ProtocolPage /> : null}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Minimal Quiet Footer (Desktop) */}
      <footer className="relative z-10 mx-auto hidden w-full max-w-[1380px] items-center justify-between gap-3 px-6 py-5 text-xs text-muted-foreground md:flex">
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

      {/* Mobile iOS 26 Floating Bottom Liquid Glass Tab Dock */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden">
        <LiquidGlass
          radius={999}
          bevelDepth={14}
          scale={38}
          aberration={4}
          frost={0.75}
          tint={theme === "dark" ? 0.12 : 0.56}
          className="pointer-events-auto border border-border/90 p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.45)]"
        >
          <nav
            aria-label="Mobile navigation"
            className="grid grid-cols-6 items-center gap-0.5"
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
                    "relative flex min-h-11 min-w-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1.5 text-[10px] font-semibold transition-colors active:scale-95",
                    active
                      ? "text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="apple-nav-lens-mobile"
                      transition={SPRING_LIQUID}
                      className="absolute inset-0 rounded-full bg-primary shadow-[0_6px_20px_-6px_rgba(31,107,53,0.65)]"
                    />
                  ) : null}
                  <span className="relative flex items-center gap-1">
                    <Icon className="size-3.5" />
                    {item.id === "exits" && openCount > 0 ? (
                      <span
                        className={cn(
                          "rounded-full px-1 font-mono text-[9px] font-bold",
                          active
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-primary/20 text-primary",
                        )}
                      >
                        {openCount}
                      </span>
                    ) : null}
                  </span>
                  <span className="relative leading-none">
                    {item.mobileLabel}
                  </span>
                </button>
              );
            })}
          </nav>
        </LiquidGlass>
      </div>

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
