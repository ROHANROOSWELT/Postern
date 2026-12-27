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
import { Button } from "@/components/ui/button";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { LiquidActionButton } from "@/components/MotionPrimitives";
import { useTheme } from "@/lib/theme";
import { EXPLORER_URL, shortAddress, usePostern } from "@/lib/postern-store";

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
    void navigator.clipboard?.writeText(wallet.address).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Dialog open={walletModalOpen} onOpenChange={setWalletModalOpen}>
      <DialogContent className="surface-modal rounded-3xl border-border p-6 text-foreground shadow-[0_32px_90px_-24px_rgba(0,0,0,0.45)] backdrop-blur-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold tracking-tight text-foreground">
            {wallet ? "Freighter Wallet" : "Connect Wallet"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
            {wallet
              ? "Connected on Stellar Testnet. All actions run 100% on-chain."
              : "Connect Freighter to deploy pools, deposit, and sign exits directly on Stellar Testnet."}
          </DialogDescription>
        </DialogHeader>

        {wallet ? (
          <div className="flex flex-col gap-4 pt-1">
            {!wallet.isTestnet ? (
              <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/45 bg-amber-500/12 p-3.5 text-xs text-amber-signal">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div className="flex flex-col gap-2">
                  <span>
                    Freighter is on <strong>{wallet.network}</strong>. Please
                    switch to <strong>Testnet</strong>.
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void refreshWalletStatus()}
                    className="w-fit rounded-full border-amber-500/40 text-xs text-amber-signal"
                  >
                    <RefreshCw data-icon="inline-start" />
                    Re-check
                  </Button>
                </div>
              </div>
            ) : null}

            <LiquidGlass
              radius={20}
              bevelDepth={10}
              scale={28}
              aberration={3}
              frost={0.7}
              tint={theme === "dark" ? 0.08 : 0.48}
              className="border border-border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-foreground">
                  {shortAddress(wallet.address, 8, 7)}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={handleCopy}
                    aria-label="Copy address"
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
                      aria-label="Open on Stellar Expert"
                    >
                      <ArrowUpRight className="text-muted-foreground" />
                    </a>
                  </Button>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-3 border-t border-border/60 pt-3">
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    Testnet balance
                  </div>
                  <div className="font-mono text-lg font-semibold tabular-nums text-primary">
                    {walletBalance === null
                      ? "Unfunded"
                      : `${walletBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM`}
                  </div>
                </div>
                {wallet.isTestnet ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void fundConnectedWallet()}
                    className="rounded-full border-primary/35 text-xs text-primary"
                  >
                    {busy ? (
                      <Loader2 data-icon="inline-start" className="animate-spin" />
                    ) : (
                      <Droplets data-icon="inline-start" />
                    )}
                    Friendbot
                  </Button>
                ) : null}
              </div>
            </LiquidGlass>

            <div className="flex items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={disconnectWallet}
                className="rounded-full text-xs text-muted-foreground hover:text-destructive"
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
                  className="h-10 rounded-full px-4 text-xs"
                >
                  <Rocket className="size-3.5" />
                  <span>Deploy XLM Pool</span>
                </LiquidActionButton>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 pt-1">
            <div className="surface-inset flex flex-col gap-3 rounded-2xl border border-border p-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-2xl bg-primary/14 text-primary">
                  <Wallet className="size-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-foreground">
                    Freighter
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {freighterDetected
                      ? "Extension detected · Ready to connect"
                      : "Official Stellar browser wallet"}
                  </div>
                </div>
              </div>

              <div className="flex gap-2">
                <LiquidActionButton
                  liquid
                  variant="primary"
                  disabled={walletConnecting}
                  onClick={() => void connectWallet()}
                  className="h-10 flex-1 rounded-full text-xs"
                >
                  {walletConnecting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="size-3.5" />
                  )}
                  <span>
                    {walletConnecting ? "Waiting for Freighter…" : "Connect Freighter"}
                  </span>
                </LiquidActionButton>

                {!freighterDetected ? (
                  <Button
                    variant="outline"
                    size="sm"
                    asChild
                    className="h-10 rounded-full px-4 text-xs"
                  >
                    <a
                      href="https://www.freighter.app/"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Install <ArrowUpRight data-icon="inline-end" />
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setWalletModalOpen(false);
                void createDemoPosition();
              }}
              className="mx-auto cursor-pointer py-1 text-xs font-medium text-muted-foreground transition hover:text-primary disabled:opacity-40"
            >
              No Freighter? Try 1-click Testnet sandbox →
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
