import { useState } from "react";
import { motion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  Cpu,
  Fingerprint,
  Lock,
  Radio,
  Shield,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import deployment from "../../../evidence/testnet-deployment.json";
import demoEvidence from "../../../evidence/testnet-demo.json";
import { POSTERN_ERROR_NAMES, TERMINAL_POSTERN_ERRORS } from "../../sdk/index.js";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  LiquidActionButton,
  SpotlightPanel,
  TelemetryTag,
} from "@/components/MotionPrimitives";
import { EXPLORER_URL, shortAddress, usePostern } from "@/lib/postern-store";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const PIPELINE_STAGES = [
  {
    id: "sign",
    step: "01",
    title: "Offline Auth Signing",
    icon: Fingerprint,
    summary:
      "Lender signs one SorobanAuthorizationEntry binding target, function, args, min_gain, optional cash_below, CAP-85 code hash, expiry, and unique ticket.",
    guarantee:
      "Private key never touches a relayer or custodian. The signed XDR entry is portable and byte-identical across every fee payer.",
    errors: [1],
  },
  {
    id: "relay",
    step: "02",
    title: "Permissionless Relay",
    icon: Radio,
    summary:
      "Any unrelated Stellar account—your laptop watcher, a friend, or a public keeper—wraps the exact signed auth entry into a transaction and pays network fees.",
    guarantee:
      "Relayers cannot redirect payouts, lower your floor, extend expiry, or mutate any sub-invocation argument without invalidating the Ed25519 signature.",
    errors: [2, 3],
  },
  {
    id: "ticket",
    step: "03",
    title: "Single-Use & Durable Cancel",
    icon: Lock,
    summary:
      "Postern checks persistent storage scoped to (signer, ticket) to enforce replay protection and durable cancellation bounded to max_live_until_ledger.",
    guarantee:
      "Once cancelled or executed, the ticket can never be replayed—even across TTL extensions up through valid_until.",
    errors: [4, 5],
  },
  {
    id: "wasm",
    step: "04",
    title: "CAP-85 Executable Pinning",
    icon: Cpu,
    summary:
      "Before invoking target, Postern resolves the live 32-byte Wasm hash of the target contract instance—including Protocol 28+ CAP-85 external executable refs.",
    guarantee:
      "If a lending pool is silently upgraded to malicious code after you pre-signed, Postern aborts with CodeHashMismatch before calling target.",
    errors: [6, 7],
  },
  {
    id: "trigger",
    step: "05",
    title: "Optional Early Cash Guard",
    icon: Zap,
    summary:
      "In Early mode, Postern reads target token balance and requires current pool cash to be strictly below cash_below.",
    guarantee:
      "Enables automatic bank-run escape hatches that stay dormant during healthy liquidity and arm the instant reserves drop.",
    errors: [8],
  },
  {
    id: "floor",
    step: "06",
    title: "Atomic Net Balance Floor",
    icon: ShieldCheck,
    summary:
      "Postern snapshots signer's SEP-41/SAC token balance before and after calling target.func(...args) and verifies net delta >= min_gain.",
    guarantee:
      "Partial fills, sneaky haircuts, or rounding traps roll back the entire Soroban transaction atomically—your ticket stays live for future retries.",
    errors: [9, 10],
  },
] as const;

const ADAPTERS = [
  {
    name: "Blend V2 Pool",
    module: "src/adapters/blend.ts",
    status: "Verified Proof",
    detail:
      "Builds deterministic offline authorization trees for Blend V2 submit() withdrawals with nested pool & bToken sub-invocations.",
  },
  {
    name: "SEP-56 Vault / Pool",
    module: "src/adapters/sep56.ts",
    status: "Standard Ready",
    detail:
      "Constructs compliant redeem/withdraw authorization subtrees for standard Soroban lending & tokenized vault interfaces.",
  },
  {
    name: "LendingFixture",
    module: "src/adapters/fixture.ts",
    status: "Live Testnet",
    detail:
      "Controlled isolated Testnet pool with deposit, borrow, repay, withdraw, withdraw_available, and upgrade hooks for adversarial testing.",
  },
] as const;

export function ProtocolPage() {
  const { setRoute } = usePostern();
  const { theme } = useTheme();
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);

  const stage = PIPELINE_STAGES[activeStageIdx] ?? PIPELINE_STAGES[0];

  const handleCopy = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1600);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="surface-hero relative overflow-hidden rounded-2xl border border-primary/20 px-5 py-5 sm:px-7">
        <div className="texture-dots pointer-events-none absolute inset-0 opacity-45" />
        <div className="relative flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <TelemetryTag code="SPEC-V1">
              Immutable · Zero Admin · Protocol {demoEvidence.protocolVersion}
            </TelemetryTag>
            <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl lg:text-4xl">
              How Postern enforces{" "}
              <span className="font-serif text-[1.12em] font-normal italic text-primary">
                trustless exits
              </span>
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-muted-foreground">
              Postern holds no admin key, no upgrade path, no token custody, and
              no authority over any lender or pool. Every guarantee is enforced
              atomically by a minimal Soroban wrapper contract on Stellar.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <LiquidActionButton
              variant="subtle"
              onClick={() => setRoute("exits")}
            >
              <Fingerprint className="size-4 text-primary" />
              <span>Verify Evidence XDR</span>
            </LiquidActionButton>
            <LiquidActionButton
              liquid
              variant="primary"
              onClick={() => setRoute("console")}
            >
              <span>Try Live Console</span>
              <ArrowRight className="size-4" />
            </LiquidActionButton>
          </div>
        </div>
      </div>

      {/* Interactive 6-Stage Atomic Execution Pipeline */}
      <SpotlightPanel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <TelemetryTag code="PIPELINE">6-Stage Atomic Enforcement</TelemetryTag>
            <h2 className="mt-2 text-xl font-semibold tracking-tight text-foreground">
              Execution &amp; Fail-Closed Invariant Chain
            </h2>
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            Click any stage to inspect contract checks &amp; error codes
          </span>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_STAGES.map((item, idx) => {
            const Icon = item.icon;
            const active = idx === activeStageIdx;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveStageIdx(idx)}
                className={cn(
                  "relative flex cursor-pointer flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-all",
                  active
                    ? "border-primary/60 bg-primary/12 text-foreground shadow-[0_0_24px_-10px_rgba(201,249,119,0.5)]"
                    : "surface-inset border-border text-muted-foreground hover:border-primary/35 hover:text-foreground",
                )}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="font-mono text-[10px] tracking-widest text-primary">
                    STEP {item.step}
                  </span>
                  <Icon className={cn("size-4", active ? "text-primary" : "text-muted-foreground")} />
                </div>
                <div className="text-xs font-semibold leading-snug">
                  {item.title}
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Stage Inspector Panel */}
        <motion.div
          key={stage.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="surface-inset mt-4 grid grid-cols-1 gap-4 rounded-xl border border-primary/25 p-5 lg:grid-cols-12"
        >
          <div className="flex flex-col gap-2 lg:col-span-5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-primary">
              Stage {stage.step} · Mechanism
            </span>
            <h3 className="text-lg font-semibold text-foreground">
              {stage.title}
            </h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {stage.summary}
            </p>
          </div>
          <div className="flex flex-col gap-2 border-t border-border pt-4 lg:col-span-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-signal">
              Security Guarantee
            </span>
            <p className="text-sm leading-relaxed text-foreground/90">
              {stage.guarantee}
            </p>
          </div>
          <div className="flex flex-col gap-2 border-t border-border pt-4 lg:col-span-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              Enforced Error Codes
            </span>
            <div className="flex flex-col gap-1.5">
              {stage.errors.map((code) => {
                const name = POSTERN_ERROR_NAMES[code] ?? `Error(${code})`;
                const terminal = TERMINAL_POSTERN_ERRORS.has(code);
                return (
                  <div
                    key={code}
                    className="flex items-center justify-between rounded-lg border border-border bg-secondary/50 px-2.5 py-1.5 font-mono text-xs"
                  >
                    <span className="text-foreground">
                      #{code} {name}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[9px]",
                        terminal
                          ? "border-destructive/40 text-destructive"
                          : "border-primary/40 text-primary",
                      )}
                    >
                      {terminal ? "TERMINAL" : "RETRYABLE"}
                    </Badge>
                  </div>
                );
              })}
            </div>
          </div>
        </motion.div>
      </SpotlightPanel>

      {/* Bottom 12-Col Grid: Public Testnet Registry + Adapters & CLI */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Live Testnet Deployment Registry */}
        <SpotlightPanel className="flex flex-col gap-4 p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <TelemetryTag code="TESTNET">Verified Deployments</TelemetryTag>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-foreground">
                Public Stellar Testnet Contracts &amp; Wasm Hashes
              </h2>
            </div>
            <Badge
              variant="outline"
              className="border-primary/30 bg-primary/10 font-mono text-[10px] text-primary"
            >
              RPC {demoEvidence.rpcVersion.split("-")[0]}
            </Badge>
          </div>

          <div className="flex flex-col gap-2.5">
            {[
              {
                name: "Postern Wrapper (Immutable)",
                id: deployment.posternId,
                wasm: deployment.posternWasmHash,
                tx: demoEvidence.contracts.postern.deployTxHash,
                ledger: demoEvidence.contracts.postern.deployLedger,
              },
              {
                name: "LendingFixture Pool",
                id: deployment.poolId,
                wasm: deployment.poolWasmHash,
                tx: demoEvidence.contracts.lendingFixture.deployTxHash,
                ledger: demoEvidence.contracts.lendingFixture.deployLedger,
              },
              {
                name: "PUSD SEP-41 Test Token",
                id: deployment.tokenId,
                wasm: deployment.tokenWasmHash,
                tx: demoEvidence.contracts.testToken.deployTxHash,
                ledger: demoEvidence.contracts.testToken.deployLedger,
              },
            ].map((item) => (
              <div
                key={item.name}
                className="surface-inset flex flex-col gap-2 rounded-xl border border-border p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="size-4 text-primary" />
                    <span className="text-sm font-semibold text-foreground">
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Ledger #{item.ledger.toLocaleString()}
                    </span>
                    <a
                      href={`${EXPLORER_URL}/contract/${item.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[10px] text-primary hover:border-primary/50"
                    >
                      Explorer <ArrowUpRight className="size-3" />
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/35 px-2.5 py-1.5 font-mono text-[11px]">
                    <span className="truncate text-muted-foreground">
                      ID:{" "}
                      <span className="text-foreground">
                        {shortAddress(item.id, 8, 6)}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => handleCopy(`${item.name}-id`, item.id)}
                      aria-label={`Copy ${item.name} contract ID`}
                    >
                      {copied === `${item.name}-id` ? (
                        <Check className="text-primary" />
                      ) : (
                        <Copy className="text-muted-foreground" />
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/35 px-2.5 py-1.5 font-mono text-[11px]">
                    <span className="truncate text-muted-foreground">
                      WASM:{" "}
                      <span className="text-foreground">
                        {shortAddress(item.wasm, 8, 6)}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => handleCopy(`${item.name}-wasm`, item.wasm)}
                      aria-label={`Copy ${item.name} wasm hash`}
                    >
                      {copied === `${item.name}-wasm` ? (
                        <Check className="text-primary" />
                      ) : (
                        <Copy className="text-muted-foreground" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </SpotlightPanel>

        {/* Adapters + CLI Quick Reference */}
        <SpotlightPanel className="flex flex-col gap-4 p-5 xl:col-span-5">
          <div>
            <TelemetryTag code="ADAPTERS">Protocol Integrations</TelemetryTag>
            <h2 className="mt-2 text-lg font-semibold tracking-tight text-foreground">
              Offline Auth-Tree Adapters
            </h2>
          </div>

          <div className="flex flex-col gap-2.5">
            {ADAPTERS.map((adapter) => (
              <div
                key={adapter.name}
                className="surface-inset rounded-xl border border-border p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Code2 className="size-4 text-primary" />
                    {adapter.name}
                  </span>
                  <Badge
                    variant="outline"
                    className="border-primary/35 bg-primary/10 font-mono text-[10px] text-primary"
                  >
                    {adapter.status}
                  </Badge>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {adapter.detail}
                </p>
                <div className="mt-2 font-mono text-[10px] text-primary/80">
                  {adapter.module}
                </div>
              </div>
            ))}
          </div>

          <LiquidGlass
            radius={14}
            bevelDepth={10}
            scale={28}
            aberration={3}
            frost={0.65}
            tint={theme === "dark" ? 0.06 : 0.42}
            className="mt-auto border border-primary/20 p-3.5"
          >
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Terminal className="size-3.5" />
              Reproducible CLI Commands
            </div>
            <div className="mt-2 flex flex-col gap-1.5 font-mono text-[11px] text-foreground/90">
              <div className="surface-code rounded-md border border-border/60 px-2.5 py-1.5">
                npm run verify{" "}
                <span className="text-muted-foreground"># offline XDR + Ed25519 proof</span>
              </div>
              <div className="surface-code rounded-md border border-border/60 px-2.5 py-1.5">
                npm run watch -- evidence/signed-exit-bundle.json --once
              </div>
            </div>
          </LiquidGlass>
        </SpotlightPanel>
      </div>
    </div>
  );
}
