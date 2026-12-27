import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  FileJson,
  FileUp,
  Fingerprint,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import deployment from "../../../evidence/testnet-deployment.json";
import sampleEvidenceBundle from "../../../evidence/signed-exit-bundle.json";
import {
  inspectBundleOffline,
  type BundleInspection,
  type SignedExitBundle,
} from "../../sdk/index.js";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LiquidSurface } from "@/components/LiquidSurface";
import { SPRING_CRISP, SPRING_LIQUID } from "@/lib/springs";
import { useTheme } from "@/lib/theme";
import {
  EXPLORER_URL,
  downloadBundleFile,
  formatXlm,
  shortAddress,
  usePostern,
  type ExitState,
} from "@/lib/postern-store";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "open" | "landed";

const KNOWN_TOKEN_SYMBOLS: Record<string, string> = {
  CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC: "XLM",
  CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU: "USDC",
  CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE: "wETH",
  CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI: "wBTC",
  [deployment.tokenId]: "PUSD",
  CAY664VTM7FM6G2NUEIHD4KUXMNM5LJUYG6GEPBTOFPMWWL3GEMMHPBV: "PUSD",
};

function symbolForToken(tokenId: string): string {
  return KNOWN_TOKEN_SYMBOLS[tokenId] ?? "TOKEN";
}

const STATE_META: Record<ExitState, { label: string; className: string }> = {
  open: {
    label: "Waiting",
    className: "border-primary/40 bg-primary/12 text-primary",
  },
  landed: {
    label: "Landed",
    className: "border-emerald-500/40 bg-emerald-500/14 text-emerald-signal",
  },
  cancelled: {
    label: "Cancelled",
    className: "border-amber-500/40 bg-amber-500/12 text-amber-signal",
  },
  expired: {
    label: "Expired",
    className: "border-border bg-secondary text-muted-foreground",
  },
  used: {
    label: "Executed",
    className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-signal",
  },
  refused: {
    label: "Refused",
    className: "border-destructive/40 bg-destructive/14 text-destructive",
  },
};

export function ExitsVerifierPage() {
  const {
    isWalletMode,
    wallet,
    demoSession,
    rows,
    busy,
    submitExitOnChain,
    relayExitViaCloud,
    cloudRelayer,
    activeTicketHex,
    readyProbes,
    cancelExitOrder,
    clearInactiveExits,
    inspectedBundle,
    setInspectedBundle,
    setRoute,
  } = usePostern();
  const { theme } = useTheme();

  const [filter, setFilter] = useState<FilterTab>("all");
  const [showRawJson, setShowRawJson] = useState(false);
  const [rawJson, setRawJson] = useState<string>(() =>
    JSON.stringify(inspectedBundle ?? sampleEvidenceBundle, null, 2),
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inspectedBundle) {
      setRawJson(JSON.stringify(inspectedBundle, null, 2));
    }
  }, [inspectedBundle]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (filter === "open") return row.state === "open";
      if (filter === "landed") return row.state === "landed";
      return true;
    });
  }, [filter, rows]);

  const verification = useMemo<{
    parsed: SignedExitBundle | null;
    inspection: BundleInspection | null;
    parseError: string | null;
  }>(() => {
    const trimmed = rawJson.trim();
    if (!trimmed) {
      return {
        parsed: null,
        inspection: null,
        parseError: "Upload or paste a signed exit bundle JSON to verify.",
      };
    }
    try {
      const parsed = JSON.parse(trimmed) as SignedExitBundle;
      if (!parsed || typeof parsed !== "object" || typeof parsed.authEntryXdr !== "string") {
        return {
          parsed: null,
          inspection: null,
          parseError: "Missing Soroban authEntryXdr field.",
        };
      }
      return { parsed, inspection: inspectBundleOffline(parsed), parseError: null };
    } catch (err) {
      return {
        parsed: null,
        inspection: null,
        parseError: err instanceof Error ? err.message : "Invalid JSON.",
      };
    }
  }, [rawJson]);

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file
      .text()
      .then((text) => {
        setRawJson(text);
        setInspectedBundle(null);
        setShowRawJson(true);
      })
      .catch(() => {
        // Ignore unreadable file errors.
      });
    e.target.value = "";
  };

  const inactiveCount = rows.filter((r) => r.state !== "open").length;

  return (
    <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-7">
      {/* Clean Page Title */}
      <div className="flex flex-col items-center pt-1 text-center">
        <h1 className="text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">
          Activity &amp;{" "}
          <span className="font-serif text-[1.12em] font-normal italic text-primary">
            Offline Verifier
          </span>
        </h1>
        <p className="mt-2 max-w-lg text-sm text-muted-foreground">
          Track your signed exits and verify any Ed25519 Soroban authorization
          bundle right in your browser—no RPC needed.
        </p>
      </div>

      {/* Balanced 2-Column Glass Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT: Exits List */}
        <LiquidSurface className="flex flex-col gap-5 p-5 sm:p-7 lg:col-span-7 lg:min-h-[460px]" delay={0.03}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Your Exits
            </h2>

            <div className="flex items-center gap-2">
              <div className="surface-inset flex items-center gap-1 rounded-full border border-border/80 p-1">
                {(
                  [
                    { id: "all", label: `All (${rows.length})` },
                    {
                      id: "open",
                      label: `Waiting (${rows.filter((r) => r.state === "open").length})`,
                    },
                    {
                      id: "landed",
                      label: `Landed (${rows.filter((r) => r.state === "landed").length})`,
                    },
                  ] as const
                ).map((tab) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={cn(
                        "relative cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                        active
                          ? "text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="exits-filter-lens"
                          transition={SPRING_LIQUID}
                          className="absolute inset-0 rounded-full bg-primary"
                        />
                      ) : null}
                      <span className="relative">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {inactiveCount > 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={clearInactiveExits}
                  className="rounded-full text-xs text-muted-foreground hover:text-destructive"
                >
                  Clear ended
                </Button>
              ) : null}
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <div className="surface-inset flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-6 py-14 text-center">
              <FileJson className="size-7 text-primary/60" />
              <p className="mt-3 text-sm font-medium text-foreground">
                No exits here yet
              </p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                Sign an exit from the Exit page, or inspect the verified Testnet
                proof on the right.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRoute("console")}
                className="mt-4 rounded-full border-primary/35 px-4 text-xs"
              >
                Go to Exit
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredRows.map((row) => {
                const meta = STATE_META[row.state];
                const probe = readyProbes[row.bundle.terms.ticketHex];
                const canCancel =
                  row.state === "open" &&
                  ((isWalletMode &&
                    wallet?.isTestnet &&
                    wallet.address === row.bundle.signer) ||
                    (!isWalletMode &&
                      demoSession?.lender.publicKey() === row.bundle.signer));
                const tokenSym = symbolForToken(row.bundle.terms.token);
                return (
                  <motion.div
                    layout
                    key={row.bundle.terms.ticketHex}
                    transition={SPRING_CRISP}
                    className="surface-inset flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 p-4"
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-base font-semibold tabular-nums text-foreground">
                          {formatXlm(BigInt(row.amount))} {tokenSym}
                        </span>
                        <span
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                            meta.className,
                          )}
                        >
                          {meta.label}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        Min payout{" "}
                        <span className="font-mono text-foreground">
                          {formatXlm(BigInt(row.bundle.terms.minGain))} {tokenSym}
                        </span>
                        {row.bundle.terms.cashBelow !== null
                          ? ` · Early < ${formatXlm(BigInt(row.bundle.terms.cashBelow))} ${tokenSym}`
                          : ""}
                      </span>
                      {row.state === "open" && probe && !probe.ready && probe.reason ? (
                        <span className="mt-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-signal">
                          {probe.reason}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isWalletMode && row.state === "open" && cloudRelayer ? (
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
                          Relay
                        </Button>
                      ) : null}
                      {isWalletMode && row.state === "open" && wallet?.isTestnet ? (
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
                          Land
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          setInspectedBundle(row.bundle);
                          setRawJson(JSON.stringify(row.bundle, null, 2));
                        }}
                        className="rounded-full text-xs"
                      >
                        <Fingerprint data-icon="inline-start" />
                        Verify
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => downloadBundleFile(row.bundle)}
                        className="rounded-full text-xs"
                      >
                        <Download data-icon="inline-start" />
                        JSON
                      </Button>
                      {row.hash && /^[0-9a-f]{64}$/u.test(row.hash) ? (
                        <Button variant="ghost" size="xs" asChild className="rounded-full text-xs">
                          <a
                            href={`${EXPLORER_URL}/tx/${row.hash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Tx <ArrowUpRight data-icon="inline-end" />
                          </a>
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
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </LiquidSurface>

        {/* RIGHT: Clean Offline XDR Verifier */}
        <LiquidSurface className="flex flex-col gap-5 p-5 sm:p-7 lg:col-span-5 lg:min-h-[460px]" delay={0.08}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                Offline Verifier
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Checks Ed25519 signature &amp; XDR locally
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileUpload}
                className="hidden"
              />
              <Button
                variant="outline"
                size="xs"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-full text-xs"
              >
                <FileUp data-icon="inline-start" />
                Upload
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  const typed = sampleEvidenceBundle as SignedExitBundle;
                  setInspectedBundle(typed);
                  setRawJson(JSON.stringify(typed, null, 2));
                }}
                className="rounded-full text-xs text-primary"
              >
                <Sparkles data-icon="inline-start" />
                Proof
              </Button>
            </div>
          </div>

          {/* Refractive Liquid Glass Verdict Banner */}
          <LiquidGlass
            radius={18}
            bevelDepth={11}
            scale={30}
            aberration={3}
            frost={0.7}
            tint={theme === "dark" ? 0.09 : 0.48}
            className={cn(
              "border px-4 py-3.5",
              verification.inspection?.valid
                ? "border-primary/45"
                : "border-destructive/45",
            )}
          >
            <div className="flex items-center gap-3">
              {verification.inspection?.valid ? (
                <ShieldCheck className="size-6 shrink-0 text-primary" />
              ) : (
                <ShieldAlert className="size-6 shrink-0 text-destructive" />
              )}
              <div>
                <div className="text-sm font-semibold text-foreground">
                  {verification.inspection?.valid
                    ? "Signature Verified"
                    : "Verification Failed"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {verification.inspection?.valid
                    ? "Authentic Ed25519 Soroban authorization entry"
                    : verification.parseError ??
                      verification.inspection?.errors[0] ??
                      "Payload tampered or invalid"}
                </div>
              </div>
            </div>
          </LiquidGlass>

          {/* 6 Essential Decoded Facts (only rendered after offline validation passes) */}
          {verification.inspection?.valid && verification.parsed ? (
            <div className="grid grid-cols-2 gap-2.5">
              {[
                {
                  k: "Signer",
                  v: shortAddress(verification.inspection.signer, 6, 5),
                },
                {
                  k: "Target Pool",
                  v: shortAddress(verification.inspection.target, 6, 5),
                },
                {
                  k: "Min Payout Floor",
                  v: (() => {
                    try {
                      return `${formatXlm(BigInt(verification.parsed.terms.minGain))} ${symbolForToken(verification.parsed.terms.token)}`;
                    } catch {
                      return String(verification.parsed.terms.minGain);
                    }
                  })(),
                },
                {
                  k: "Valid Until",
                  v: `Ledger #${Number(verification.parsed.terms.validUntil).toLocaleString()}`,
                },
                {
                  k: "Function",
                  v: `${verification.inspection.func}()`,
                },
                {
                  k: "Pinned Wasm",
                  v: `${String(verification.parsed.terms.codeHex).slice(0, 10)}…`,
                },
                ...(verification.parsed.relayerTip
                  ? [
                      {
                        k: "Keeper Tip (0 Custody)",
                        v: (() => {
                          try {
                            return `${formatXlm(BigInt(verification.parsed.relayerTip))} ${symbolForToken(verification.parsed.terms.token)}`;
                          } catch {
                            return String(verification.parsed.relayerTip);
                          }
                        })(),
                      },
                    ]
                  : []),
              ].map((cell) => (
                <div
                  key={cell.k}
                  className="surface-inset rounded-2xl border border-border/75 px-3.5 py-3"
                >
                  <div className="text-[11px] text-muted-foreground">
                    {cell.k}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs font-medium text-foreground">
                    {cell.v}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* Progressive Disclosure for Raw JSON Editor */}
          <div className="mt-auto border-t border-border/60 pt-3">
            <button
              type="button"
              onClick={() => setShowRawJson((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-muted-foreground transition hover:text-foreground"
            >
              <span>Inspect or edit raw bundle JSON</span>
              <ChevronDown
                className={cn(
                  "size-4 transition-transform duration-200",
                  showRawJson && "rotate-180",
                )}
              />
            </button>

            <AnimatePresence initial={false}>
              {showRawJson ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={SPRING_CRISP}
                  className="overflow-hidden"
                >
                  <div className="pt-3">
                    <Textarea
                      value={rawJson}
                      onChange={(e) => setRawJson(e.target.value)}
                      spellCheck={false}
                      className="surface-code h-56 resize-y overflow-y-auto rounded-2xl border-border font-mono text-[11px] leading-relaxed text-foreground"
                    />
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </LiquidSurface>
      </div>
    </div>
  );
}
