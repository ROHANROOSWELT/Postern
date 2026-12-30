import { useCallback, useEffect, useMemo, useState } from "react";
import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Code2,
  Download,
  FileSearch,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LiquidSurface } from "@/components/LiquidSurface";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  BlendRequestType,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit,
  discoverBlendV21Reserves,
  encodeBlendRequest,
  type DiscoveredBlendReserve,
} from "../../adapters/blend.js";
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  cancelExit,
  createTestnetServer,
  fundTestnetAccount,
  hexToBytes,
  inspectBundleOffline,
  invokeContract,
  randomBytes32Hex,
  signExit,
  type SignedExitBundle,
} from "../../sdk/index.js";
import {
  createFreighterAuthSigner,
  invokeContractWithFreighter,
} from "@/lib/wallet";
import {
  fetchCloudExitStatus,
  registerExitWithCloudRelayer,
  type RelayedExitStatus,
} from "@/lib/relayer-client";
import {
  EXPLORER_URL,
  STROOPS,
  downloadBundleFile,
  formatXlm,
  parseXlmAmount,
  shortAddress,
  usePostern,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const READONLY_PROBE_ACCOUNT =
  "GCENJUKUZNZGVKVAP46LVSDPGDY32G3KJS2TB3MJWFSLDSR5HGXTU5MC";

interface ArmedEmbedExit {
  bundle: SignedExitBundle;
  symbol: string;
  amountStroops: bigint;
  verifiedOffline: boolean;
  relayerResult?: RelayedExitStatus;
  cancelTxHash?: string;
}

export function BlendEmbedPreviewPage() {
  const {
    posternId,
    wallet,
    cloudRelayer,
    inspectInVerifier,
  } = usePostern();

  const server = useMemo(() => createTestnetServer(), []);
  const [demoLender, setDemoLender] = useState<Keypair | null>(null);
  const [supplyTxHash, setSupplyTxHash] = useState<string | null>(null);
  const [reserves, setReserves] = useState<DiscoveredBlendReserve[]>([]);
  const [loadingReserves, setLoadingReserves] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [withdrawInput, setWithdrawInput] = useState("4");
  const [floorInput, setFloorInput] = useState("4");
  const [expiryInput, setExpiryInput] = useState(String(DEFAULT_EXIT_EXPIRY_LEDGERS));
  const [holdForDanger, setHoldForDanger] = useState(false);
  const [armed, setArmed] = useState<ArmedEmbedExit | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>(
    "Live Blend v2.1 Testnet reserves loaded. Click Step 1 below to supply 5 XLM (no wallet required) or connect Freighter.",
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeAddress = wallet?.isTestnet
    ? wallet.address
    : demoLender?.publicKey() ?? null;

  const refreshReserves = useCallback(
    async (accountOverride?: string | null) => {
      setLoadingReserves(true);
      try {
        const who = accountOverride !== undefined ? accountOverride : activeAddress;
        const probeAccount = who ?? cloudRelayer?.relayerPublicKey ?? READONLY_PROBE_ACCOUNT;
        const list = await discoverBlendV21Reserves(
          server,
          probeAccount,
          BLEND_V2_1_TESTNET_POOL_ID,
        );
        // When browsing before connecting Freighter or supplying demo funds, show 0 user position
        setReserves(
          who
            ? list
            : list.map((r) => ({ ...r, supplied: 0n, collateral: 0n, position: 0n })),
        );
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load Blend v2.1 reserves.",
        );
      } finally {
        setLoadingReserves(false);
      }
    },
    [server, activeAddress, cloudRelayer?.relayerPublicKey],
  );

  useEffect(() => {
    void refreshReserves();
  }, [refreshReserves]);

  // Automatically poll signer-scoped relayer status while an armed exit is in `watching` state
  // so autonomous background landing updates the receipt with zero manual retry!
  useEffect(() => {
    if (!armed || armed.relayerResult?.state !== "watching" || armed.cancelTxHash) {
      return;
    }
    let cancelled = false;
    const ticketHex = armed.bundle.terms.ticketHex;
    const signer = armed.bundle.signer;
    const timer = window.setInterval(() => {
      void (async () => {
        const next = await fetchCloudExitStatus(ticketHex, signer);
        if (cancelled || !next) return;
        setArmed((prev) => {
          if (!prev || prev.bundle.terms.ticketHex !== ticketHex) return prev;
          return { ...prev, relayerResult: next };
        });
        if (next.state === "landed" && next.txHash) {
          setStatusMsg(
            `Autonomous Azure landing confirmed on unmodified Blend v2.1 (${shortAddress(next.relayerPublicKey, 5, 4)}) — zero manual retry!`,
          );
          void refreshReserves();
        } else if (next.state !== "watching") {
          setStatusMsg(
            `Relayer updated ticket state: ${next.state}${next.lastReason ? ` — ${next.lastReason}` : ""}`,
          );
        }
      })();
    }, 3500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [armed?.bundle.terms.ticketHex, armed?.bundle.signer, armed?.relayerResult?.state, armed?.cancelTxHash, refreshReserves]);

  const selectedReserve = useMemo(
    () => reserves.find((r) => r.assetId === selectedAssetId) ?? null,
    [reserves, selectedAssetId],
  );

  async function supplyXlmToBlend(xlmAmount: bigint, keepArmed = false) {
    setErrorMsg(null);
    if (!keepArmed) setArmed(null);
    setBusyAction(keepArmed ? "topup" : "supply");
    try {
      let lender = demoLender;
      const stroops = xlmAmount * STROOPS;
      if (!wallet?.isTestnet) {
        if (!lender) {
          setStatusMsg("Funding fresh Testnet lender via Friendbot…");
          lender = Keypair.random();
          await fundTestnetAccount(lender.publicKey());
          setDemoLender(lender);
        }
        setStatusMsg(
          `Supplying ${xlmAmount.toString()} XLM to real unmodified Blend v2.1 Testnet pool…`,
        );
        const lenderScVal = Address.fromString(lender.publicKey()).toScVal();
        const res = await invokeContract(
          server,
          lender,
          BLEND_V2_1_TESTNET_POOL_ID,
          "submit",
          [
            lenderScVal,
            lenderScVal,
            lenderScVal,
            xdr.ScVal.scvVec([
              encodeBlendRequest({
                address: TESTNET_NATIVE_XLM_SAC_ID,
                amount: stroops,
                requestType: BlendRequestType.Supply,
              }),
            ]),
          ],
        );
        if (res.status !== "SUCCESS") {
          throw new Error(`Blend v2.1 supply failed (${res.status}).`);
        }
        setSupplyTxHash(res.txHash);
        await refreshReserves(lender.publicKey());
        if (!keepArmed) {
          setSelectedAssetId(TESTNET_NATIVE_XLM_SAC_ID);
          setWithdrawInput("4");
          setFloorInput("4");
          setStatusMsg(
            `Supplied ${xlmAmount.toString()} XLM on unmodified Blend v2.1! Pick Immediate (4 XLM) or Wait Hold (6 XLM floor) below.`,
          );
        } else {
          setStatusMsg(
            `Topped up +${xlmAmount.toString()} XLM on Blend v2.1! Hands off — waiting for Azure's background ledger poller to land your exit automatically…`,
          );
        }
      } else {
        setStatusMsg(`Approve ${xlmAmount.toString()} XLM supply to Blend v2.1 in Freighter…`);
        const lenderScVal = Address.fromString(wallet.address).toScVal();
        const res = await invokeContractWithFreighter(
          server,
          wallet.address,
          BLEND_V2_1_TESTNET_POOL_ID,
          "submit",
          [
            lenderScVal,
            lenderScVal,
            lenderScVal,
            xdr.ScVal.scvVec([
              encodeBlendRequest({
                address: TESTNET_NATIVE_XLM_SAC_ID,
                amount: stroops,
                requestType: BlendRequestType.Supply,
              }),
            ]),
          ],
        );
        if (res.status !== "SUCCESS") {
          throw new Error(`Blend v2.1 supply failed (${res.status}).`);
        }
        setSupplyTxHash(res.txHash);
        await refreshReserves(wallet.address);
        if (!keepArmed) {
          setSelectedAssetId(TESTNET_NATIVE_XLM_SAC_ID);
          setWithdrawInput("4");
          setFloorInput("4");
          setStatusMsg(
            `Supplied ${xlmAmount.toString()} XLM via Freighter! Pick Immediate (4 XLM) or Wait Hold (6 XLM floor) below.`,
          );
        } else {
          setStatusMsg(
            `Topped up +${xlmAmount.toString()} XLM via Freighter! Hands off — waiting for Azure's background ledger poller to land automatically…`,
          );
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Blend v2.1 supply failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSupplyFiveXlm() {
    await supplyXlmToBlend(5n, false);
  }

  async function handleSignOffline() {
    if (!selectedReserve || !activeAddress) return;
    setErrorMsg(null);
    setBusyAction("sign");
    try {
      const amount = parseXlmAmount(withdrawInput, "Withdraw amount");
      const minGain = parseXlmAmount(floorInput, "Minimum floor");
      const expiryLedgers = Math.max(
        60,
        Math.min(DEFAULT_EXIT_EXPIRY_LEDGERS, Math.round(Number(expiryInput) || DEFAULT_EXIT_EXPIRY_LEDGERS)),
      );

      setStatusMsg("Building Blend v2.1 exit with pinned CAP-85 Wasm hash…");
      const latest = (await server.getLatestLedger()).sequence;

      const built = buildBlendExit({
        posternId,
        poolId: selectedReserve.poolId,
        signer: activeAddress,
        asset: selectedReserve.assetId,
        amount,
        minGain,
        cashBelow: null,
        code: selectedReserve.wasmHashHex,
        validUntil: latest + expiryLedgers,
        ticket: randomBytes32Hex(),
        requestType: selectedReserve.withdrawRequestType,
      });

      const signer = wallet?.isTestnet
        ? createFreighterAuthSigner(wallet.address)
        : demoLender;
      if (!signer) {
        throw new Error("Supply a demo position or connect Freighter first.");
      }

      setStatusMsg("Signing detached SorobanAuthorizationEntry offline (0 gas)…");
      const signed = await signExit(built, signer);
      const bundle: SignedExitBundle = holdForDanger
        ? { ...signed, holdUntil: "pool-danger" }
        : signed;
      const check = inspectBundleOffline(bundle);
      if (!check.valid || !check.signatureVerified) {
        throw new Error(check.errors[0] ?? "Offline signature verification failed.");
      }

      setArmed({
        bundle,
        symbol: selectedReserve.symbol,
        amountStroops: amount,
        verifiedOffline: true,
      });
      setStatusMsg(
        "Signed & verified offline! Now inspect the proof, test on-chain cancel, or land via our hosted Azure relayer.",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Signing failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLandViaAzure() {
    if (!armed) return;
    setErrorMsg(null);
    setBusyAction("relay");
    try {
      setStatusMsg("Submitting secret-free bundle to hosted Azure Cloud Relayer…");
      const summary = await registerExitWithCloudRelayer(armed.bundle);
      if (!summary) {
        throw new Error("Cloud relayer returned an empty response.");
      }
      setArmed((prev) => (prev ? { ...prev, relayerResult: summary } : null));
      await refreshReserves();
      if (summary.state === "landed" && summary.txHash) {
        setStatusMsg(
          `Landed directly from unmodified Blend v2.1 via Azure relayer (${shortAddress(summary.relayerPublicKey, 5, 4)})!`,
        );
      } else if (summary.trigger?.status === "holding") {
        setStatusMsg("Armed. The relayer now checks this pool's status and oracle prices for you.");
      } else {
        setStatusMsg(
          `Relayer status: ${summary.state}${summary.lastReason ? ` — ${summary.lastReason}` : ""}`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Azure relayer submission failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancelOnChain() {
    if (!armed || !activeAddress) return;
    setErrorMsg(null);
    setBusyAction("cancel");
    try {
      let txHash: string;
      if (wallet?.isTestnet) {
        setStatusMsg("Approve on-chain cancel() in Freighter…");
        const res = await invokeContractWithFreighter(
          server,
          wallet.address,
          posternId,
          "cancel",
          [
            Address.fromString(wallet.address).toScVal(),
            xdr.ScVal.scvBytes(hexToBytes(armed.bundle.terms.ticketHex)),
          ],
        );
        if (res.status !== "SUCCESS") throw new Error("On-chain cancel failed.");
        txHash = res.txHash;
      } else if (demoLender) {
        setStatusMsg("Submitting durable on-chain cancel() to Postern…");
        const res = await cancelExit(
          server,
          demoLender,
          posternId,
          armed.bundle.terms.ticketHex,
        );
        if (res.status !== "SUCCESS") throw new Error("On-chain cancel failed.");
        txHash = res.txHash;
      } else {
        throw new Error("No active signer to cancel.");
      }
      setArmed((prev) => (prev ? { ...prev, cancelTxHash: txHash } : null));
      setStatusMsg("Cancelled durably on-chain (TTL extended to max_ttl). Ticket can never land.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "On-chain cancel failed.");
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1160px] space-y-5">
      {/* Honest Framing Header */}
      <LiquidSurface className="p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
                <Code2 className="size-3" />
                Proposed Dashboard Embed Preview
              </span>
              <span className="rounded-full border border-border/80 bg-secondary/70 px-2.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                Real Blend v2.1 Testnet · Hosted Azure Relayer
              </span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              How a Blend Portfolio Dashboard Embeds{" "}
              <span className="font-mono text-primary">@postern/sdk</span>
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Standalone preview of our proposed Smoothie / Meru integration (
              <code className="font-mono text-foreground">examples/smoothie-arm-exit-button.tsx</code>
              ). Every action below hits the{" "}
              <strong className="text-foreground">real unmodified Blend v2.1 Testnet pool</strong>{" "}
              (<code className="font-mono">{shortAddress(BLEND_V2_1_TESTNET_POOL_ID, 6, 5)}</code>)
              and our hosted Azure relayer (
              <code className="font-mono">
                {cloudRelayer?.relayerPublicKey
                  ? shortAddress(cloudRelayer.relayerPublicKey, 6, 5)
                  : "GCENJU…U5MC"}
              </code>
              ) — no vault migration, no Freighter required.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void handleSupplyFiveXlm()}
              disabled={busyAction !== null}
              className="gap-1.5 rounded-full"
            >
              {busyAction === "supply" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {wallet?.isTestnet
                ? "1. Supply 5 XLM (Freighter)"
                : "1. Supply 5 XLM (No Wallet)"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshReserves()}
              disabled={loadingReserves}
              className="gap-1.5 rounded-full"
            >
              <RefreshCw className={cn("size-3.5", loadingReserves && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Live status / supply tx strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/75 bg-secondary/45 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-primary" />
            <span className="text-foreground">{statusMsg}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-muted-foreground">
            {activeAddress ? (
              <span>
                Lender:{" "}
                <strong className="text-foreground">
                  {shortAddress(activeAddress, 5, 4)}
                </strong>{" "}
                ({wallet?.isTestnet ? "Freighter" : "Disposable Testnet"})
              </span>
            ) : null}
            {supplyTxHash ? (
              <a
                href={`${EXPLORER_URL}/tx/${supplyTxHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                Supply Tx <ArrowUpRight className="size-3" />
              </a>
            ) : null}
          </div>
        </div>

        {errorMsg ? (
          <div className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
            {errorMsg}
          </div>
        ) : null}
      </LiquidSurface>

      {/* Mocked Portfolio Table backed by 100% REAL Blend v2.1 Testnet RPC Data */}
      <LiquidSurface className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-border/75 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              Blend v2.1 Testnet Reserves (Live Auto-Discovered Positions)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            Pool {shortAddress(BLEND_V2_1_TESTNET_POOL_ID, 6, 5)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border/60 bg-secondary/35 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3">Asset</th>
                <th className="px-4 py-3 text-right">Your Supplied</th>
                <th className="px-4 py-3 text-right">Available Cash</th>
                <th className="px-4 py-3 text-right">Utilization</th>
                <th className="px-5 py-3 text-right">Embedded Postern Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {reserves.map((r) => {
                const supplied = r.position;
                const canArm = supplied > 0n;
                const isSelected = selectedAssetId === r.assetId;
                return (
                  <tr
                    key={r.assetId}
                    className={cn(
                      "transition-colors hover:bg-secondary/25",
                      isSelected && "bg-primary/8",
                    )}
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-foreground">{r.symbol}</div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {shortAddress(r.assetId, 5, 4)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                      <span className={supplied > 0n ? "font-semibold text-primary" : "text-muted-foreground"}>
                        {formatXlm(supplied)} {r.symbol}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground">
                      {formatXlm(r.poolCash)} {r.symbol}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-muted-foreground">
                      {r.utilizationPct.toFixed(1)}%
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant={canArm ? "default" : "outline"}
                        disabled={!canArm || busyAction !== null}
                        onClick={() => {
                          setSelectedAssetId(r.assetId);
                          const defaultAmt = supplied > STROOPS ? supplied - STROOPS : supplied;
                          const formatted = formatXlm(defaultAmt).replace(/,/g, "");
                          setWithdrawInput(formatted);
                          setFloorInput(formatted);
                          setArmed(null);
                        }}
                        className="rounded-full text-xs"
                      >
                        {canArm ? "Arm Protected Exit" : "Supply first"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {reserves.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {loadingReserves
                      ? "Discovering Blend v2.1 Testnet reserves…"
                      : "No Blend v2.1 reserves found."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </LiquidSurface>

      {/* Inline Arming + Inspect + Cancel + Relay Drawer */}
      {selectedReserve && selectedReserve.position > 0n ? (
        <LiquidSurface className="p-5 sm:p-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Left: Arm Protected Exit Form */}
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  2. Arm Protected Exit on {selectedReserve.symbol} Position
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Signs one detached Soroban authorization offline pinned to Blend v2.1 Wasm{" "}
                  <code className="font-mono text-foreground">
                    {selectedReserve.wasmHashHex.slice(0, 10)}…
                  </code>
                  .
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={
                    !holdForDanger && withdrawInput === "4" && floorInput === "4"
                      ? "default"
                      : "outline"
                  }
                  onClick={() => {
                    setHoldForDanger(false);
                    setWithdrawInput("4");
                    setFloorInput("4");
                    setArmed(null);
                  }}
                  className="h-7 rounded-full text-[11px]"
                >
                  Immediate Land (4 XLM)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    !holdForDanger && withdrawInput === "6" && floorInput === "6"
                      ? "default"
                      : "outline"
                  }
                  onClick={() => {
                    setHoldForDanger(false);
                    setWithdrawInput("6");
                    setFloorInput("6");
                    setArmed(null);
                  }}
                  className="h-7 rounded-full text-[11px]"
                >
                  Wait-Mode Hold → Auto-Land (6 XLM Floor)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={holdForDanger ? "default" : "outline"}
                  onClick={() => {
                    setHoldForDanger(true);
                    setWithdrawInput("4");
                    setFloorInput("4");
                    setArmed(null);
                  }}
                  className="h-7 rounded-full text-[11px]"
                >
                  Hold Until Pool Danger
                </Button>
              </div>
              {holdForDanger ? (
                <p className="text-xs text-muted-foreground">
                  Keep earning, and leave only when an oracle price jumps more than 25% or the pool
                  stops being Active. The relayer applies this rule. The contract enforces your
                  floor, expiry and pinned code, not the trigger.
                </p>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">Withdraw ({selectedReserve.symbol})</span>
                  <Input
                    value={withdrawInput}
                    onChange={(e) => setWithdrawInput(e.target.value)}
                    className="font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">Min Floor ({selectedReserve.symbol})</span>
                  <Input
                    value={floorInput}
                    onChange={(e) => setFloorInput(e.target.value)}
                    className="font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">Expiry (ledgers, ~24h)</span>
                  <Input
                    value={expiryInput}
                    onChange={(e) => setExpiryInput(e.target.value)}
                    className="font-mono"
                  />
                </label>
              </div>

              <Button
                type="button"
                onClick={() => void handleSignOffline()}
                disabled={busyAction !== null}
                className="w-full gap-2 rounded-full sm:w-auto"
              >
                {busyAction === "sign" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="size-3.5" />
                )}
                Sign Protected Exit Offline (0 Gas)
              </Button>
            </div>

            {/* Right: Armed Ticket Lifecycle (Inspect -> Cancel OR Land via Azure -> Receipt) */}
            <div className="rounded-2xl border border-border/75 bg-secondary/35 p-4">
              {!armed ? (
                <div className="flex h-full flex-col justify-center gap-2 text-xs text-muted-foreground">
                  <div className="font-semibold text-foreground">
                    3. Inspect, Cancel, or Land via Hosted Azure Relayer
                  </div>
                  <p>
                    Sign on the left to generate a portable, secret-free{" "}
                    <code className="font-mono">SignedExitBundle</code>. You can verify its
                    Ed25519 signature offline, test durable on-chain{" "}
                    <code className="font-mono">cancel()</code>, or hand it off to our hosted Azure
                    relayer to land directly from unmodified Blend v2.1.
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-signal">
                      <CheckCircle2 className="size-4" />
                      Ed25519 Signature Verified Offline
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Ticket {armed.bundle.terms.ticketHex.slice(0, 12)}…
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/60 bg-background/50 p-3 font-mono text-[11px]">
                    <div>
                      <div className="text-[10px] text-muted-foreground">Min Payout Floor</div>
                      <div className="text-foreground">
                        {formatXlm(BigInt(armed.bundle.terms.minGain))} {armed.symbol}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">Expires Ledger</div>
                      <div className="text-foreground">
                        #{armed.bundle.terms.validUntil.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleLandViaAzure()}
                      disabled={
                        busyAction !== null ||
                        armed.relayerResult?.state === "landed" ||
                        Boolean(armed.cancelTxHash)
                      }
                      className="gap-1.5 rounded-full"
                    >
                      {busyAction === "relay" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                      {armed.bundle.holdUntil ? "Arm on Azure Relayer" : "Land via Azure Relayer"}
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleCancelOnChain()}
                      disabled={
                        busyAction !== null ||
                        armed.relayerResult?.state === "landed" ||
                        Boolean(armed.cancelTxHash)
                      }
                      className="gap-1.5 rounded-full"
                    >
                      {busyAction === "cancel" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Ban className="size-3.5" />
                      )}
                      Cancel On-Chain
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => inspectInVerifier(armed.bundle)}
                      className="gap-1.5 rounded-full"
                    >
                      <FileSearch className="size-3.5" />
                      Inspect Proof
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => downloadBundleFile(armed.bundle)}
                      className="gap-1.5 rounded-full"
                    >
                      <Download className="size-3.5" />
                      JSON
                    </Button>
                  </div>

                  {/* Live Watching Status (Auto-Polling every 3.5s) + Top-Up for Wait-Mode Proof */}
                  {armed.relayerResult?.state === "watching" && !armed.cancelTxHash ? (
                    <div className="space-y-2.5 rounded-xl border border-primary/40 bg-primary/10 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                          <Loader2 className="size-3.5 animate-spin" />
                          Watching on Azure Relayer (auto-polling every 3.5s)
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          Attempts: {armed.relayerResult.attempts}
                        </span>
                      </div>
                      {armed.relayerResult.trigger ? (
                        <div className="text-[11px] text-muted-foreground">
                          {armed.relayerResult.trigger.status === "fired" ? "Trigger fired: " : ""}
                          {armed.relayerResult.trigger.reason}
                        </div>
                      ) : null}
                      {armed.relayerResult.lastReason ? (
                        <div className="font-mono text-[10px] text-muted-foreground">
                          Held safely (0 gas): {armed.relayerResult.lastReason}
                        </div>
                      ) : null}
                      {selectedReserve?.assetId === TESTNET_NATIVE_XLM_SAC_ID &&
                      !armed.bundle.holdUntil ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void supplyXlmToBlend(2n, true)}
                          disabled={busyAction !== null}
                          className="gap-1.5 rounded-full text-xs"
                        >
                          {busyAction === "topup" ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="size-3.5" />
                          )}
                          Top Up +2 XLM on Blend v2.1 (Auto-Land Without Retry)
                        </Button>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Live On-Chain Receipt */}
                  {armed.relayerResult?.txHash ? (
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-emerald-signal">
                          Landed on Unmodified Blend v2.1 (+
                          {formatXlm(BigInt(armed.relayerResult.gain ?? armed.amountStroops))}{" "}
                          {armed.symbol})
                        </span>
                        <a
                          href={`${EXPLORER_URL}/tx/${armed.relayerResult.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary hover:underline"
                        >
                          Stellar.Expert <ArrowUpRight className="size-3" />
                        </a>
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                        Fee payer: {shortAddress(armed.relayerResult.relayerPublicKey, 6, 5)} ·
                        Ledger #{armed.relayerResult.ledger?.toLocaleString()}
                      </div>
                    </div>
                  ) : null}

                  {armed.cancelTxHash ? (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-amber-signal">
                          Cancelled Durably On-Chain (Ticket Revoked)
                        </span>
                        <a
                          href={`${EXPLORER_URL}/tx/${armed.cancelTxHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary hover:underline"
                        >
                          Cancel Receipt <ArrowUpRight className="size-3" />
                        </a>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </LiquidSurface>
      ) : null}
    </div>
  );
}
