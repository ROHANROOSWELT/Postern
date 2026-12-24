import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Droplets,
  Loader2,
  LogOut,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { LiquidActionButton, TelemetryTag } from "@/components/MotionPrimitives";
import { useTheme } from "@/lib/theme";
import { EXPLORER_URL, shortAddress, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

export function WalletModal() {
  const {
    freighterDetected,
    wallet,
    walletBalance,
    walletConnecting,
    walletModalOpen,
    setWalletModalOpen,
    connectWallet,
    disconnectWallet,
    refreshWalletStatus,
    fundConnectedWallet,
    deployOnChainPool,
    createDemoPosition,
    onChainPool,
    busy,
  } = usePostern();
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!wallet) return;
    void navigator.clipboard?.writeText(wallet.address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Dialog open={walletModalOpen} onOpenChange={setWalletModalOpen}>
      <DialogContent className="surface-modal border-primary/25 p-0 text-foreground shadow-[0_28px_80px_-20px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:max-w-lg">
        <div className="texture-dots pointer-events-none absolute inset-0 rounded-lg opacity-35" />
        <div className="relative flex flex-col gap-5 p-6">
          <DialogHeader>
            <div className="mb-1">
              <TelemetryTag code="WALLET" pulse={Boolean(wallet?.isTestnet)}>
                100% On-Chain Stellar Testnet
              </TelemetryTag>
            </div>
            <DialogTitle className="text-xl font-semibold tracking-tight text-foreground">
              {wallet ? "Connected Freighter Account" : "Connect Your Stellar Wallet"}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              {wallet
                ? "All deposits, borrows, repays, exit authorizations, and cancellations run 100% on-chain via your Freighter keys—zero mocks, zero demo accounts."
                : "Connect Freighter on Stellar Testnet to switch into 100% live on-chain mode and sign SorobanAuthorizationEntry exits with your own keys."}
            </DialogDescription>
          </DialogHeader>

          {wallet ? (
            <div className="flex flex-col gap-4">
              {!wallet.isTestnet ? (
                <div className="flex items-start gap-3 rounded-xl border border-amber-500/45 bg-amber-500/12 p-3.5 text-xs text-amber-signal">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div className="flex flex-col gap-1.5">
                    <span className="font-semibold">
                      Wrong network detected ({wallet.network})
                    </span>
                    <span>
                      Postern operates strictly on{" "}
                      <strong>Stellar Testnet</strong>. Switch network to{" "}
                      <strong>Testnet</strong> in Freighter, then click Re-check.
                    </span>
                    <div className="pt-1">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void refreshWalletStatus()}
                        className="border-amber-500/40 font-mono text-[11px] text-amber-signal hover:bg-amber-500/15"
                      >
                        <RefreshCw data-icon="inline-start" />
                        Re-check Network
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}

              <LiquidGlass
                radius={16}
                bevelDepth={10}
                scale={28}
                aberration={3}
                frost={0.65}
                tint={theme === "dark" ? 0.07 : 0.4}
                className="border border-primary/30 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                        Freighter · On-Chain Signer
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "font-mono text-[10px]",
                          wallet.isTestnet
                            ? "border-primary/40 bg-primary/15 text-primary"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-signal",
                        )}
                      >
                        {wallet.network}
                      </Badge>
                    </div>
                    <div className="mt-1.5 font-mono text-sm font-semibold text-foreground">
                      {shortAddress(wallet.address, 10, 8)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={handleCopy}
                      aria-label="Copy wallet address"
                    >
                      {copied ? (
                        <Check className="text-primary" />
                      ) : (
                        <Copy className="text-muted-foreground" />
                      )}
                    </Button>
                    <Button variant="ghost" size="icon-xs" asChild>
                      <a
                        href={`${EXPLORER_URL}/account/${wallet.address}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View account on Stellar Expert"
                      >
                        <ArrowUpRight className="text-muted-foreground" />
                      </a>
                    </Button>
                  </div>
                </div>

                <Separator className="my-3 bg-border/80" />

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                      Testnet XLM Balance
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-primary">
                      {walletBalance === null
                        ? "Not funded on Testnet"
                        : `${walletBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM`}
                    </div>
                  </div>
                  {wallet.isTestnet ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void fundConnectedWallet()}
                      className="border-primary/35 font-mono text-xs text-primary hover:bg-primary/10"
                    >
                      {busy ? (
                        <Loader2 data-icon="inline-start" className="animate-spin" />
                      ) : (
                        <Droplets data-icon="inline-start" />
                      )}
                      Friendbot Faucet
                    </Button>
                  ) : null}
                </div>
              </LiquidGlass>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={disconnectWallet}
                  className="font-mono text-xs text-muted-foreground hover:text-destructive"
                >
                  <LogOut data-icon="inline-start" />
                  Disconnect
                </Button>
                {wallet.isTestnet && !onChainPool ? (
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={busy}
                    onClick={() => {
                      setWalletModalOpen(false);
                      void deployOnChainPool();
                    }}
                    className="h-10 px-4 text-xs"
                  >
                    <Rocket className="size-3.5" />
                    <span>Deploy On-Chain Pool</span>
                  </LiquidActionButton>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Freighter Option */}
              <div className="surface-inset flex flex-col gap-3 rounded-xl border border-primary/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 items-center justify-center rounded-xl border border-primary/35 bg-primary/12 text-primary">
                      <Wallet className="size-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <span>Freighter Wallet</span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-mono text-[10px]",
                            freighterDetected
                              ? "border-primary/40 bg-primary/12 text-primary"
                              : "border-border bg-secondary text-muted-foreground",
                          )}
                        >
                          {freighterDetected ? "Detected" : "Extension"}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        100% on-chain · Native Soroban{" "}
                        <code className="font-mono text-primary">
                          signAuthEntry
                        </code>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <LiquidActionButton
                    liquid
                    variant="primary"
                    disabled={walletConnecting}
                    onClick={() => void connectWallet()}
                    className="h-10 flex-1 text-xs"
                  >
                    {walletConnecting ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-3.5" />
                    )}
                    <span>
                      {walletConnecting
                        ? "Awaiting Freighter Approval…"
                        : "Connect Freighter (Testnet)"}
                    </span>
                  </LiquidActionButton>

                  {!freighterDetected ? (
                    <Button
                      variant="outline"
                      size="sm"
                      asChild
                      className="h-10 font-mono text-xs"
                    >
                      <a
                        href="https://www.freighter.app/"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Install
                        <ArrowUpRight data-icon="inline-end" />
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>

              {/* Zero-wallet instant preview — hidden completely once wallet connects */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-secondary/45 p-4">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    No Freighter installed? Try Sandbox Preview
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Generates throwaway Testnet keys in-browser. Disappears
                    immediately once you connect Freighter.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setWalletModalOpen(false);
                    void createDemoPosition();
                  }}
                  className="shrink-0 border-border font-mono text-xs hover:border-primary/40"
                >
                  Run Preview
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
