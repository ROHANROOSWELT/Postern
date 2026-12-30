import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiquidSurface } from "@/components/LiquidSurface";
import { DepositCheck } from "@/components/DepositCheck";
import {
  buildMainnetExitPreviewPayload,
  formatTokenUnits,
  inspectMainnetBlendPools,
  type MainnetPoolSnapshot,
  type ReserveRiskStatus,
} from "../../adapters/mainnet-blend.js";
import { shortAddress, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const MAINNET_EXPLORER = "https://stellar.expert/explorer/public";
const VENDORED_BLEND_V2_1_SHA256 =
  "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e";

const RISK_STYLES: Record<ReserveRiskStatus, { label: string; cls: string }> = {
  healthy: {
    label: "Healthy",
    cls: "border-primary/30 bg-primary/10 text-primary",
  },
  elevated: {
    label: "Elevated ≥75%",
    cls: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  crunch: {
    label: "Crunch ≥90%",
    cls: "border-destructive/40 bg-destructive/10 text-destructive",
  },
  iced: {
    label: "Pool On-Ice / Frozen",
    cls: "border-destructive/40 bg-destructive/10 text-destructive",
  },
};

export function MainnetInspectorPage() {
  const { setRoute } = usePostern();
  const [snapshots, setSnapshots] = useState<MainnetPoolSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [previewJson, setPreviewJson] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string>("");

  const loadMainnet = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await inspectMainnetBlendPools();
      setSnapshots(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMainnet();
  }, [loadMainnet]);

  const handleCopyHash = async (hashHex: string) => {
    try {
      await navigator.clipboard.writeText(hashHex);
      setCopiedHash(hashHex);
      setTimeout(() => setCopiedHash(null), 1800);
    } catch {
      setError("Clipboard access is unavailable in this browser context.");
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-2.5 py-0.5 font-mono">
              <Globe className="size-3.5 text-primary" />
              Live Mainnet Read-Only Telemetry ($0 XLM)
            </span>
            {snapshots[0]?.latestLedger ? (
              <span className="font-mono tabular-nums">
                Ledger #{snapshots[0].latestLedger.toLocaleString()}
              </span>
            ) : null}
          </div>
          <h1 className="text-balance text-2xl font-semibold text-foreground sm:text-3xl">
            Stellar Mainnet Blend v2.1 Pool &amp; CAP-85 Code Pinning
          </h1>
          <p className="max-w-3xl text-pretty text-sm text-muted-foreground">
            Live read-only inspection directly from public Stellar Mainnet Soroban RPC. Unlike
            wrapper-vault architectures that force lenders to migrate out of Blend, Postern protects
            unmodified pools using their exact on-chain WASM hash below.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          onClick={() => void loadMainnet()}
          disabled={loading}
          className="shrink-0 cursor-pointer"
        >
          {loading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <RefreshCw className="size-4" />
          )}
          Refresh Mainnet RPC
        </Button>
      </div>

      <DepositCheck />

      {/* Feb 22, 2026 YieldBlox Incident Context */}
      <LiquidSurface className="flex flex-col justify-between gap-4 border-amber-500/30 p-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-foreground">
              YieldBlox, 22 February 2026: lenders had 6 minutes 47 seconds
            </p>
            <p className="text-pretty text-xs text-muted-foreground">
              The oracle published a price 100x too high at{" "}
              <span className="font-mono">00:15:22 UTC</span>. The attacker&apos;s first borrow came
              at <span className="font-mono">00:22:09</span>. Until then the pool held at least
              1.45 million USDC that lenders could withdraw. Replayed on the real Mainnet records,
              Postern&apos;s trigger fires at 00:15:22, with no false alarm in the 14 days before.
              Historical data only: YieldBlox was an older Blend pool. Postern uses only Blend
              v2.1, which runs the same pool code (
              <code className="font-mono">{VENDORED_BLEND_V2_1_SHA256.slice(0, 12)}…</code>). Run it
              yourself: <code className="font-mono">npm run replay:yieldblox</code>.
            </p>
          </div>
        </div>
        <Button
          type="button"
          onClick={() => setRoute("attack")}
          className="shrink-0 cursor-pointer"
        >
          <ShieldAlert className="size-4" />
          Try the attack live
        </Button>
      </LiquidSurface>

      {error ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Failed to query public Stellar Mainnet RPC: {error}
        </div>
      ) : null}

      {loading && snapshots.length === 0 ? (
        <div className="grid grid-cols-1 gap-5">
          {[0, 1].map((idx) => (
            <LiquidSurface key={idx} className="flex h-48 animate-pulse flex-col gap-3 p-5">
              <div className="h-5 w-48 rounded bg-muted" />
              <div className="h-4 w-80 rounded bg-muted/70" />
              <div className="mt-2 h-24 w-full rounded bg-muted/50" />
            </LiquidSurface>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-5">
        {snapshots.map((snap) => {
          const matchesVendored =
            snap.wasmHashHex.toLowerCase() === VENDORED_BLEND_V2_1_SHA256;
          return (
            <LiquidSurface key={snap.spec.id} className="flex flex-col gap-4 p-5">
              <div className="flex flex-col justify-between gap-3 border-b border-border/70 pb-4 sm:flex-row sm:items-start">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-foreground">{snap.spec.name}</h2>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium",
                        snap.poolStatusLabel === "Active"
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-destructive/40 bg-destructive/10 text-destructive",
                      )}
                    >
                      {snap.poolStatusLabel}
                    </span>
                    {matchesVendored ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[11px] text-primary">
                        <ShieldCheck className="size-3" />
                        Vendored in cargo test
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{snap.spec.subtitle}</p>
                  <div className="flex flex-wrap items-center gap-3 pt-1 font-mono text-[11px] text-muted-foreground">
                    <a
                      href={`${MAINNET_EXPLORER}/contract/${snap.spec.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-foreground underline decoration-border hover:text-primary"
                    >
                      Pool: {shortAddress(snap.spec.id, 6, 6)}
                      <ArrowUpRight className="size-3" />
                    </a>
                    {snap.wasmHashHex ? (
                      <span className="inline-flex items-center gap-1.5">
                        CAP-85 WASM: {snap.wasmHashHex.slice(0, 16)}…
                        <button
                          type="button"
                          onClick={() => void handleCopyHash(snap.wasmHashHex)}
                          aria-label={`Copy WASM hash for ${snap.spec.name}`}
                          className="inline-flex size-6 cursor-pointer items-center justify-center rounded border border-border hover:border-primary hover:text-primary"
                        >
                          {copiedHash === snap.wasmHashHex ? (
                            <Check className="size-3 text-primary" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              {snap.error ? (
                <p className="text-xs text-destructive">Pool read error: {snap.error}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border/60 text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">Reserve</th>
                        <th className="py-2 pr-4 text-right font-medium">Total Supplied</th>
                        <th className="py-2 pr-4 text-right font-medium">Available Cash</th>
                        <th className="py-2 pr-4 text-right font-medium">Utilization</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 text-right font-medium">CAP-85 Preview</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {snap.reserves.map((r) => {
                        const badge = RISK_STYLES[r.risk];
                        return (
                          <tr key={r.assetId} className="hover:bg-muted/30">
                            <td className="py-2.5 pr-4 font-mono font-semibold text-foreground">
                              {r.symbol}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-foreground">
                              {formatTokenUnits(r.totalSupply, r.decimals)}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-foreground">
                              {formatTokenUnits(r.poolCash, r.decimals)}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-foreground">
                              {r.utilizationPct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 pr-4">
                              <span
                                className={cn(
                                  "inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium",
                                  badge.cls,
                                )}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-2.5 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 cursor-pointer px-2.5 text-[11px]"
                                onClick={() => {
                                  const payload = buildMainnetExitPreviewPayload({
                                    poolId: snap.spec.id,
                                    wasmHashHex: snap.wasmHashHex,
                                    assetId: r.assetId,
                                    symbol: r.symbol,
                                    decimals: r.decimals,
                                    amountWhole: 1000,
                                    floorBps: 9900,
                                    relayerTipWhole: 1,
                                    latestLedger: snap.latestLedger,
                                  });
                                  setPreviewLabel(`${snap.spec.name} · 1,000 ${r.symbol}`);
                                  setPreviewJson(JSON.stringify(payload, null, 2));
                                }}
                              >
                                Preview Exit JSON
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </LiquidSurface>
          );
        })}
      </div>

      {previewJson ? (
        <LiquidSurface className="flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Read-Only CAP-85 Mainnet Exit Preview — {previewLabel}
              </h3>
              <p className="text-xs text-muted-foreground">
                Unsigned payload preview showing exact pinned Mainnet pool WASM hash, 99.0% net
                payout floor, and optional 1-unit permissionless keeper tip.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="cursor-pointer"
              onClick={() => setPreviewJson(null)}
            >
              Close
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border bg-background/80 p-3 font-mono text-[11px] leading-relaxed text-foreground">
            {previewJson}
          </pre>
        </LiquidSurface>
      ) : null}
    </div>
  );
}
