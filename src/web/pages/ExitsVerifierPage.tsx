import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FileUp,
  Fingerprint,
  LockKeyhole,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import sampleEvidenceBundle from "../../../evidence/signed-exit-bundle.json";
import {
  inspectBundleOffline,
  type BundleInspection,
  type SignedExitBundle,
} from "../../sdk/index.js";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import {
  LiquidActionButton,
  SpotlightPanel,
  TelemetryTag,
} from "@/components/MotionPrimitives";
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

type FilterTab = "all" | "open" | "landed" | "ended";

const STATE_META: Record<ExitState, { label: string; className: string }> = {
  open: {
    label: "Armed · Waiting",
    className: "border-primary/45 bg-primary/12 text-primary",
  },
  landed: {
    label: "Landed On-Chain",
    className: "border-emerald-500/45 bg-emerald-500/15 text-emerald-signal",
  },
  cancelled: {
    label: "Durably Cancelled",
    className: "border-amber-500/40 bg-amber-500/12 text-amber-signal",
  },
  expired: {
    label: "Expired",
    className: "border-border bg-secondary text-muted-foreground",
  },
  used: {
    label: "Ticket Used",
    className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-signal",
  },
  refused: {
    label: "Preflight Refused",
    className: "border-destructive/45 bg-destructive/15 text-destructive",
  },
};

export function ExitsVerifierPage() {
  const {
    isWalletMode,
    wallet,
    demoSession,
    rows,
    latestLedger,
    busy,
    submitExitOnChain,
    cancelExitOrder,
    clearInactiveExits,
    inspectedBundle,
    setInspectedBundle,
    setRoute,
  } = usePostern();
  const { theme } = useTheme();

  const [filter, setFilter] = useState<FilterTab>("all");
  const [rawJson, setRawJson] = useState<string>(() =>
    JSON.stringify(inspectedBundle ?? sampleEvidenceBundle, null, 2),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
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
      if (filter === "ended") {
        return row.state !== "open" && row.state !== "landed";
      }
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
        parseError: "Paste a SignedExitBundle JSON payload to verify offline.",
      };
    }
    try {
      const parsed = JSON.parse(trimmed) as SignedExitBundle;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        typeof parsed.authEntryXdr !== "string"
      ) {
        return {
          parsed: null,
          inspection: null,
          parseError:
            "JSON does not look like a Postern SignedExitBundle (missing authEntryXdr).",
        };
      }
      const inspection = inspectBundleOffline(parsed);
      return { parsed, inspection, parseError: null };
    } catch (err) {
      return {
        parsed: null,
        inspection: null,
        parseError: err instanceof Error ? err.message : "Invalid JSON syntax.",
      };
    }
  }, [rawJson]);

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      setRawJson(text);
      setInspectedBundle(null);
    });
    e.target.value = "";
  };

  const inactiveCount = rows.filter((r) => r.state !== "open").length;

  return (
    <div className="flex flex-col gap-5">
      {/* Page Header */}
      <div className="surface-hero flex flex-col justify-between gap-4 rounded-2xl border border-border px-5 py-5 sm:flex-row sm:items-center sm:px-7">
        <div>
          <TelemetryTag code="XDR-VERIFY">Zero-RPC Cryptographic Audit</TelemetryTag>
          <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Signed Exits Ledger &amp;{" "}
            <span className="font-serif text-[1.12em] font-normal italic text-primary">
              Offline Ed25519 Verifier
            </span>
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Manage portable authorization bundles stored in this browser or
            cryptographically verify any{" "}
            <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-primary">
              SorobanAuthorizationEntry
            </code>{" "}
            XDR completely offline.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <LiquidActionButton
            variant="subtle"
            onClick={() => {
              const typed = sampleEvidenceBundle as SignedExitBundle;
              setInspectedBundle(typed);
              setRawJson(JSON.stringify(typed, null, 2));
            }}
          >
            <Sparkles className="size-4 text-primary" />
            <span>Load Testnet Proof</span>
          </LiquidActionButton>
          <LiquidActionButton
            liquid
            variant="primary"
            onClick={() => setRoute("console")}
          >
            <span>Back to Console</span>
          </LiquidActionButton>
        </div>
      </div>

      {/* Full-Bleed 12-Column Split Workspace */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* LEFT 7 COLS: Portable Exits Ledger */}
        <SpotlightPanel className="flex flex-col gap-4 p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                Browser Exit Bundles ({rows.length})
              </h2>
              <p className="text-xs text-muted-foreground">
                Byte-identical authorizations portable across any Stellar relayer
                or CLI watcher.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Tabs
                value={filter}
                onValueChange={(v) => setFilter(v as FilterTab)}
              >
                <TabsList className="surface-inset border border-border">
                  <TabsTrigger value="all" className="font-mono text-xs">
                    All ({rows.length})
                  </TabsTrigger>
                  <TabsTrigger value="open" className="font-mono text-xs">
                    Armed ({rows.filter((r) => r.state === "open").length})
                  </TabsTrigger>
                  <TabsTrigger value="landed" className="font-mono text-xs">
                    Landed ({rows.filter((r) => r.state === "landed").length})
                  </TabsTrigger>
                  <TabsTrigger value="ended" className="font-mono text-xs">
                    Ended (
                    {
                      rows.filter(
                        (r) => r.state !== "open" && r.state !== "landed",
                      ).length
                    }
                    )
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {inactiveCount > 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={clearInactiveExits}
                  className="font-mono text-xs text-muted-foreground hover:text-destructive"
                >
                  Clear ended
                </Button>
              ) : null}
            </div>
          </div>

          {filteredRows.length === 0 ? (
            <div className="texture-dots flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-14 text-center">
              <FileJson className="size-8 text-primary/60" />
              <p className="mt-3 text-sm font-medium text-foreground">
                No exit bundles match this view
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Sign an offline exit on the Console page, or inspect the saved
                public Testnet evidence bundle on the right.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRoute("console")}
                className="mt-4 border-primary/30 font-mono text-xs"
              >
                Sign a new exit
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredRows.map((row) => {
                const meta = STATE_META[row.state];
                const canCancel =
                  row.state === "open" &&
                  ((isWalletMode &&
                    wallet?.isTestnet &&
                    wallet.address === row.bundle.signer) ||
                    (!isWalletMode &&
                      demoSession?.lender.publicKey() === row.bundle.signer));
                const ledgersLeft =
                  latestLedger > 0
                    ? row.bundle.terms.validUntil - latestLedger
                    : null;

                return (
                  <motion.div
                    layout
                    key={row.bundle.terms.ticketHex}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="surface-inset rounded-xl border border-border p-4 transition hover:border-primary/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-base font-bold tabular-nums text-foreground">
                            {formatXlm(BigInt(row.amount))} XLM
                          </span>
                          <span
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 font-mono text-[11px]",
                              meta.className,
                            )}
                          >
                            {meta.label}
                          </span>
                          {row.bundle.terms.cashBelow !== null ? (
                            <Badge
                              variant="outline"
                              className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] text-amber-signal"
                            >
                              Early Trigger &lt;{" "}
                              {formatXlm(BigInt(row.bundle.terms.cashBelow))} XLM
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="border-border bg-secondary font-mono text-[10px] text-muted-foreground"
                            >
                              Wait Mode
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                          <span>
                            Floor:{" "}
                            <strong className="text-primary">
                              {formatXlm(BigInt(row.bundle.terms.minGain))} XLM
                            </strong>
                          </span>
                          <span>
                            Ticket:{" "}
                            <span className="text-foreground">
                              {row.bundle.terms.ticketHex.slice(0, 14)}…
                            </span>
                          </span>
                          <span>
                            Valid through{" "}
                            <span className="text-foreground">
                              #{row.bundle.terms.validUntil.toLocaleString()}
                            </span>
                            {ledgersLeft !== null && row.state === "open"
                              ? ` (${ledgersLeft > 0 ? `${ledgersLeft} ledgers left` : "expired"})`
                              : ""}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isWalletMode && row.state === "open" && wallet?.isTestnet ? (
                          <Button
                            variant="default"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void submitExitOnChain(row.bundle.terms.ticketHex)
                            }
                            className="font-mono text-[11px]"
                          >
                            <Send data-icon="inline-start" />
                            Land On-Chain
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            setInspectedBundle(row.bundle);
                            setRawJson(JSON.stringify(row.bundle, null, 2));
                          }}
                          className="border-primary/35 font-mono text-[11px] text-primary hover:bg-primary/10"
                        >
                          <Fingerprint data-icon="inline-start" />
                          Inspect
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() =>
                            handleCopy(
                              row.bundle.terms.ticketHex,
                              JSON.stringify(row.bundle, null, 2),
                            )
                          }
                          className="font-mono text-[11px]"
                        >
                          {copiedId === row.bundle.terms.ticketHex ? (
                            <Check data-icon="inline-start" className="text-primary" />
                          ) : (
                            <Copy data-icon="inline-start" />
                          )}
                          Copy
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => downloadBundleFile(row.bundle)}
                          className="font-mono text-[11px]"
                        >
                          <Download data-icon="inline-start" />
                          JSON
                        </Button>
                        {row.hash && /^[0-9a-f]{64}$/u.test(row.hash) ? (
                          <Button
                            variant="outline"
                            size="xs"
                            asChild
                            className="font-mono text-[11px]"
                          >
                            <a
                              href={`${EXPLORER_URL}/tx/${row.hash}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Explorer
                              <ArrowUpRight data-icon="inline-end" />
                            </a>
                          </Button>
                        ) : null}
                        {canCancel ? (
                          <Button
                            variant="destructive"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void cancelExitOrder(row.bundle.terms.ticketHex)
                            }
                            className="font-mono text-[11px]"
                          >
                            <Trash2 data-icon="inline-start" />
                            Cancel
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </SpotlightPanel>

        {/* RIGHT 5 COLS: Real Offline XDR & Ed25519 Inspector */}
        <SpotlightPanel
          activeFrame={Boolean(verification.inspection?.valid)}
          className="flex flex-col gap-4 p-5 xl:col-span-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <TelemetryTag code="ED25519">Offline Verifier</TelemetryTag>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-foreground">
                XDR Authorization Inspector
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Runs{" "}
                <code className="font-mono text-primary">
                  inspectBundleOffline()
                </code>{" "}
                directly in-browser. Edit any byte to watch Ed25519 fail closed.
              </p>
            </div>
            <div>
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
                className="font-mono text-[11px]"
              >
                <FileUp data-icon="inline-start" />
                Upload JSON
              </Button>
            </div>
          </div>

          <LiquidGlass
            radius={14}
            bevelDepth={10}
            scale={28}
            aberration={3}
            frost={0.65}
            tint={theme === "dark" ? 0.07 : 0.42}
            className={cn(
              "border px-4 py-3",
              verification.inspection?.valid
                ? "border-primary/45"
                : "border-destructive/45",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {verification.inspection?.valid ? (
                  <ShieldCheck className="size-5 shrink-0 text-primary" />
                ) : (
                  <ShieldAlert className="size-5 shrink-0 text-destructive" />
                )}
                <div>
                  <div className="font-mono text-xs font-bold tracking-wide uppercase text-foreground">
                    {verification.inspection?.valid
                      ? "Cryptographic Signature Verified"
                      : verification.parseError
                        ? "Parse Error"
                        : "Verification Failed — Fail Closed"}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {verification.inspection?.valid
                      ? `Ed25519 valid · ${verification.inspection.subInvocationCount} authorized sub-invocation(s)`
                      : verification.parseError ??
                        verification.inspection?.errors[0] ??
                        "Invalid authorization payload"}
                  </div>
                </div>
              </div>
              {verification.inspection ? (
                <Badge
                  variant="outline"
                  className={cn(
                    "font-mono text-[10px]",
                    verification.inspection.signatureVerified
                      ? "border-primary/45 bg-primary/15 text-primary"
                      : "border-destructive/45 bg-destructive/15 text-destructive",
                  )}
                >
                  {verification.inspection.signatureVerified ? "PASS" : "FAIL"}
                </Badge>
              ) : null}
            </div>
          </LiquidGlass>

          {verification.inspection && verification.parsed ? (
            <div className="surface-inset grid grid-cols-2 gap-2 rounded-xl border border-border p-3 font-mono text-[11px]">
              {[
                {
                  k: "Ed25519 Sig",
                  v: verification.inspection.signatureVerified
                    ? "Verified"
                    : "Invalid",
                  ok: verification.inspection.signatureVerified,
                },
                {
                  k: "Expiration Ledger",
                  v: `#${verification.inspection.signatureExpirationLedger.toLocaleString()}`,
                  ok: true,
                },
                {
                  k: "Signer",
                  v: shortAddress(verification.inspection.signer, 6, 5),
                },
                {
                  k: "Target Pool",
                  v: shortAddress(verification.inspection.target, 6, 5),
                },
                {
                  k: "Invocation",
                  v: `${verification.inspection.func}()`,
                },
                {
                  k: "Nonce",
                  v: verification.inspection.nonce.toString().slice(0, 14) + "…",
                },
                {
                  k: "CAP-85 Wasm Hash",
                  v: `${verification.parsed.terms.codeHex.slice(0, 14)}…`,
                },
                {
                  k: "Single-Use Ticket",
                  v: `${verification.parsed.terms.ticketHex.slice(0, 14)}…`,
                },
              ].map((cell) => (
                <div
                  key={cell.k}
                  className="rounded-lg border border-border/70 bg-secondary/45 px-2.5 py-2"
                >
                  <div className="text-[10px] text-muted-foreground uppercase">
                    {cell.k}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 truncate text-foreground">
                    {cell.ok !== undefined ? (
                      cell.ok ? (
                        <CheckCircle2 className="size-3 shrink-0 text-primary" />
                      ) : (
                        <XCircle className="size-3 shrink-0 text-destructive" />
                      )
                    ) : null}
                    <span className="truncate">{cell.v}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {verification.inspection && verification.inspection.errors.length > 0 ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 font-mono text-xs text-destructive">
              {verification.inspection.errors.map((err, i) => (
                <div key={i}>• {err}</div>
              ))}
            </div>
          ) : null}

          <Separator className="bg-border" />

          <div className="flex flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <LockKeyhole className="size-3 text-primary" />
                SignedExitBundle JSON Payload
              </span>
              <span>Live Verification</span>
            </div>
            <Textarea
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              spellCheck={false}
              className="surface-code h-72 max-h-80 resize-y overflow-y-auto border-border font-mono text-[11px] leading-relaxed text-foreground focus-visible:border-primary"
            />
          </div>
        </SpotlightPanel>
      </div>
    </div>
  );
}
