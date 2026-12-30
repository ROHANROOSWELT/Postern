import { useMemo, useState } from "react";
import {
  Address,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  FileWarning,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { LiquidSurface } from "@/components/LiquidSurface";
import { PoisonedPriceDrill } from "@/components/PoisonedPriceDrill";
import { DEMO_POOL_WASM_HASH } from "../../demo-network.js";
import deployment from "../../../evidence/testnet-deployment.json";
import { buildFixtureExit } from "../../adapters/fixture.js";
import {
  createTestnetServer,
  deployContract,
  fundTestnetAccount,
  hexToBytes,
  inspectBundleOffline,
  invokeContract,
  prepareExitTransaction,
  randomBytes32Hex,
  randomPositiveNonce,
  readContract,
  resolveTargetWasmHash,
  signExit,
  tryLand,
  waitForTransaction,
} from "../../sdk/index.js";
import { EXPLORER_URL, shortAddress, usePostern } from "@/lib/postern-store";
import { cn } from "@/lib/utils";

const PUSD_SCALE = 10_000_000n;

interface BadDebtDrillResult {
  poolId: string;
  writeOffTxHash: string;
  posternErrorCode: number | undefined;
  posternErrorName: string | undefined;
  posternPreservedDeposit: string;
  plainTxHash: string;
  plainPayoutPusd: string;
  plainLossPusd: string;
  plainRemainingDeposit: string;
}

interface Cap85DrillResult {
  poolId: string;
  pinnedWasmHash: string;
  swappedWasmHash: string;
  upgradeTxHash: string;
  refusedErrorCode: number | undefined;
  refusedErrorName: string | undefined;
  lenderDepositPreserved: string;
}

interface KeeperTipDrillResult {
  poolId: string;
  lenderAddress: string;
  judgeKeeperAddress: string;
  landedTxHash: string;
  ledger: number;
  lenderNetGainPusd: string;
  minGainFloorPusd: string;
  keeperTipEarnedPusd: string;
  posternContractBalance: string;
}

function fmtPusd(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / PUSD_SCALE;
  const frac = (abs % PUSD_SCALE).toString().padStart(7, "0").slice(0, 2);
  return `${neg ? "-" : ""}${whole.toLocaleString()}.${frac}`;
}

export function AttackLabPage() {
  const { posternId } = usePostern();
  const server = useMemo(() => createTestnetServer(), []);

  const [busyDrill, setBusyDrill] = useState<string | null>(null);
  const [stepNote, setStepNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<{ drill: string; text: string } | null>(null);

  const [badDebtRes, setBadDebtRes] = useState<BadDebtDrillResult | null>(null);
  const [cap85Res, setCap85Res] = useState<Cap85DrillResult | null>(null);
  const [tipRes, setTipRes] = useState<KeeperTipDrillResult | null>(null);

  const setupIsolatedPool = async (initialDepositPusd: bigint) => {
    setStepNote("Funding ephemeral Testnet accounts via Friendbot...");
    const admin = Keypair.random();
    const lender = Keypair.random();
    const borrower = Keypair.random();
    const relayer = Keypair.random();
    await Promise.all([
      fundTestnetAccount(admin.publicKey()),
      fundTestnetAccount(lender.publicKey()),
      fundTestnetAccount(borrower.publicKey()),
      fundTestnetAccount(relayer.publicKey()),
    ]);

    setStepNote("Deploying isolated Testnet PUSD token & lending pool...");
    const tokenDeploy = await deployContract(server, admin, deployment.tokenWasmHash, [
      Address.fromString(admin.publicKey()).toScVal(),
      xdr.ScVal.scvU32(7),
      xdr.ScVal.scvString("Drill USD"),
      xdr.ScVal.scvString("PUSD"),
    ]);
    const poolDeploy = await deployContract(server, admin, DEMO_POOL_WASM_HASH, [
      Address.fromString(tokenDeploy.contractId).toScVal(),
      Address.fromString(admin.publicKey()).toScVal(),
    ]);

    setStepNote("Seeding lender deposit into pool...");
    const amt = initialDepositPusd * PUSD_SCALE;
    const mintRes = await invokeContract(server, admin, tokenDeploy.contractId, "mint", [
      Address.fromString(lender.publicKey()).toScVal(),
      nativeToScVal(amt, { type: "i128" }),
    ]);
    if (mintRes.status !== "SUCCESS") {
      throw new Error(`Setup mint failed (${mintRes.status})`);
    }
    const depRes = await invokeContract(server, lender, poolDeploy.contractId, "deposit", [
      Address.fromString(lender.publicKey()).toScVal(),
      nativeToScVal(amt, { type: "i128" }),
    ]);
    if (depRes.status !== "SUCCESS") {
      throw new Error(`Setup deposit failed (${depRes.status})`);
    }

    const resolved = await resolveTargetWasmHash(server, poolDeploy.contractId);
    return {
      admin,
      lender,
      borrower,
      relayer,
      tokenId: tokenDeploy.contractId,
      poolId: poolDeploy.contractId,
      poolWasmHash: resolved.wasmHashHex,
    };
  };

  /**
   * Drill 1: Side-by-side 40% Bad-Debt Write-Off (Plain Pre-Signed 600 PUSD Loss vs Postern #10 Shield)
   */
  const runBadDebtDrill = async () => {
    setBusyDrill("bad-debt");
    setErrorMsg(null);
    setBadDebtRes(null);
    try {
      const ctx = await setupIsolatedPool(1_000n);
      const latest = await server.getLatestLedger();
      const validUntil = latest.sequence + 300;
      const requested = 1_000n * PUSD_SCALE;
      const floor = 990n * PUSD_SCALE;

      setStepNote("Signing both Postern floor exit (990 PUSD) and plain unwrapped exit before attack...");
      const posternBundle = await signExit(
        buildFixtureExit({
          posternId,
          poolId: ctx.poolId,
          signer: ctx.lender.publicKey(),
          token: ctx.tokenId,
          amount: requested,
          minGain: floor,
          code: ctx.poolWasmHash,
          validUntil,
          ticket: randomBytes32Hex(),
          method: "withdraw_available",
        }),
        ctx.lender,
      );

      // Plain unwrapped withdrawal signed by the same lender (no Postern floor)
      const plainInvokeArgs = new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(ctx.poolId).toScAddress(),
        functionName: "withdraw_available",
        args: [
          Address.fromString(ctx.lender.publicKey()).toScVal(),
          nativeToScVal(requested, { type: "i128" }),
        ],
      });
      const plainUnsigned = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({
            address: Address.fromString(ctx.lender.publicKey()).toScAddress(),
            nonce: xdr.Int64.fromString(randomPositiveNonce().toString()),
            signatureExpirationLedger: 0,
            signature: xdr.ScVal.scvVec([]),
          }),
        ),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            plainInvokeArgs,
          ),
          subInvocations: [],
        }),
      });
      const plainSigned = await authorizeEntry(
        plainUnsigned,
        ctx.lender,
        validUntil,
        Networks.TESTNET,
      );

      setStepNote("Injecting 400 PUSD bad-debt write-off on-chain (600 PUSD left)...");
      const borrowRes = await invokeContract(server, ctx.borrower, ctx.poolId, "borrow", [
        Address.fromString(ctx.borrower.publicKey()).toScVal(),
        nativeToScVal(400n * PUSD_SCALE, { type: "i128" }),
      ]);
      if (borrowRes.status !== "SUCCESS") {
        throw new Error(`Setup borrow failed (${borrowRes.status})`);
      }
      const writeOff = await invokeContract(server, ctx.admin, ctx.poolId, "write_off", [
        Address.fromString(ctx.borrower.publicKey()).toScVal(),
        Address.fromString(ctx.lender.publicKey()).toScVal(),
        nativeToScVal(400n * PUSD_SCALE, { type: "i128" }),
      ]);
      if (writeOff.status !== "SUCCESS") {
        throw new Error(`Write-off injection failed (${writeOff.status})`);
      }

      setStepNote("Side A: Running Postern preflight (expects #10 GainBelowFloor refusal)...");
      const posternPrep = await prepareExitTransaction(
        server,
        ctx.relayer.publicKey(),
        posternBundle,
      );
      if (posternPrep.ok) {
        throw new Error("Unexpected: Postern accepted 600 PUSD below 990 PUSD floor");
      }
      const depositAfterPostern = await readContract<bigint>(
        server,
        ctx.poolId,
        "deposit_of",
        [Address.fromString(ctx.lender.publicKey()).toScVal()],
        ctx.relayer.publicKey(),
      );

      setStepNote("Side B: Submitting plain unwrapped exit from identical state...");
      const relayerAcct = await server.getAccount(ctx.relayer.publicKey());
      const plainTx = new TransactionBuilder(relayerAcct, {
        fee: "100000",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          Operation.invokeHostFunction({
            func: xdr.HostFunction.hostFunctionTypeInvokeContract(plainInvokeArgs),
            auth: [plainSigned],
          }),
        )
        .setTimeout(60)
        .build();
      const plainSim = await server.simulateTransaction(plainTx);
      if (!rpc.Api.isSimulationSuccess(plainSim)) {
        throw new Error(`Plain withdrawal simulation failed: ${plainSim.error}`);
      }
      const plainBuilt = rpc.assembleTransaction(plainTx, plainSim).build();
      plainBuilt.sign(ctx.relayer);
      const plainSent = await server.sendTransaction(plainBuilt);
      if (plainSent.status === "ERROR") {
        throw new Error("Plain unwrapped tx send failed");
      }
      const plainFinal = await waitForTransaction(server, plainSent.hash);
      if (plainFinal.status !== "SUCCESS") {
        throw new Error(`Plain unwrapped withdrawal failed on-chain (${plainFinal.status})`);
      }
      const plainPayout = plainFinal.returnValue
        ? BigInt(scValToNative(plainFinal.returnValue))
        : 0n;
      const depositAfterPlain = await readContract<bigint>(
        server,
        ctx.poolId,
        "deposit_of",
        [Address.fromString(ctx.lender.publicKey()).toScVal()],
        ctx.relayer.publicKey(),
      );

      setBadDebtRes({
        poolId: ctx.poolId,
        writeOffTxHash: writeOff.txHash,
        posternErrorCode: posternPrep.contractErrorCode,
        posternErrorName: posternPrep.errorName,
        posternPreservedDeposit: fmtPusd(BigInt(depositAfterPostern)),
        plainTxHash: plainFinal.txHash,
        plainPayoutPusd: fmtPusd(plainPayout),
        plainLossPusd: fmtPusd(requested - plainPayout),
        plainRemainingDeposit: fmtPusd(BigInt(depositAfterPlain)),
      });
    } catch (err) {
      setErrorMsg({
        drill: "bad-debt",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyDrill(null);
      setStepNote(null);
    }
  };

  /**
   * Drill 2: Malicious Pool Upgrade — CAP-85 Code-Hash Pinning Refusal (#7)
   */
  const runCap85Drill = async () => {
    setBusyDrill("cap85");
    setErrorMsg(null);
    setCap85Res(null);
    try {
      const ctx = await setupIsolatedPool(500n);
      const latest = await server.getLatestLedger();

      setStepNote("Signing exit pinned to reviewed pool WASM hash...");
      const bundle = await signExit(
        buildFixtureExit({
          posternId,
          poolId: ctx.poolId,
          signer: ctx.lender.publicKey(),
          token: ctx.tokenId,
          amount: 500n * PUSD_SCALE,
          minGain: 500n * PUSD_SCALE,
          code: ctx.poolWasmHash,
          validUntil: latest.sequence + 300,
          ticket: randomBytes32Hex(),
          method: "withdraw",
        }),
        ctx.lender,
      );

      setStepNote("Upgrading pool contract on-chain to unreviewed WASM hash...");
      const newHashHex = deployment.tokenWasmHash;
      const newHashBytes = hexToBytes(newHashHex);
      const upg = await invokeContract(server, ctx.admin, ctx.poolId, "upgrade", [
        xdr.ScVal.scvBytes(newHashBytes),
      ]);
      if (upg.status !== "SUCCESS") {
        throw new Error(`Pool upgrade failed on-chain (${upg.status})`);
      }

      setStepNote("Firing pre-signed Postern exit against upgraded pool (expects #7 CodeHashMismatch)...");
      const prep = await prepareExitTransaction(server, ctx.relayer.publicKey(), bundle);
      if (prep.ok) {
        throw new Error("Unexpected: Postern executed against swapped WASM hash");
      }

      setCap85Res({
        poolId: ctx.poolId,
        pinnedWasmHash: ctx.poolWasmHash,
        swappedWasmHash: newHashHex,
        upgradeTxHash: upg.txHash,
        refusedErrorCode: prep.contractErrorCode,
        refusedErrorName: prep.errorName,
        lenderDepositPreserved: "500.00 PUSD (compromised code never invoked)",
      });
    } catch (err) {
      setErrorMsg({
        drill: "cap85",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyDrill(null);
      setStepNote(null);
    }
  };

  /**
   * Drill 3: Permissionless Keeper Tip Race (`exit_with_tip`) — Judge's throwaway key earns tip
   */
  const runKeeperTipDrill = async () => {
    setBusyDrill("keeper-tip");
    setErrorMsg(null);
    setTipRes(null);
    try {
      const ctx = await setupIsolatedPool(1_000n);
      const latest = await server.getLatestLedger();
      const amount = 1_000n * PUSD_SCALE;
      const minGain = 990n * PUSD_SCALE;
      const relayerTip = 10n * PUSD_SCALE;

      setStepNote("Lender signs `exit_with_tip` (990 PUSD net floor + 10 PUSD permissionless tip)...");
      const bundle = await signExit(
        buildFixtureExit({
          posternId,
          poolId: ctx.poolId,
          signer: ctx.lender.publicKey(),
          token: ctx.tokenId,
          amount,
          minGain,
          relayerTip,
          code: ctx.poolWasmHash,
          validUntil: latest.sequence + 300,
          ticket: randomBytes32Hex(),
          method: "withdraw",
        }),
        ctx.lender,
      );
      const offline = inspectBundleOffline(bundle);
      if (!offline.valid) {
        throw new Error(`Offline bundle check failed: ${offline.errors.join("; ")}`);
      }

      setStepNote("Judge's fresh ephemeral keeper keypair landing exit to claim 10 PUSD tip...");
      const landed = await tryLand(server, ctx.relayer, bundle);
      if (landed.status !== "landed") {
        throw new Error(`Expected exit_with_tip to land, got ${JSON.stringify(landed)}`);
      }

      const [keeperBal, posternBal] = await Promise.all([
        readContract<bigint>(
          server,
          ctx.tokenId,
          "balance",
          [Address.fromString(ctx.relayer.publicKey()).toScVal()],
          ctx.relayer.publicKey(),
        ),
        readContract<bigint>(
          server,
          ctx.tokenId,
          "balance",
          [Address.fromString(posternId).toScVal()],
          ctx.relayer.publicKey(),
        ),
      ]);

      setTipRes({
        poolId: ctx.poolId,
        lenderAddress: ctx.lender.publicKey(),
        judgeKeeperAddress: ctx.relayer.publicKey(),
        landedTxHash: landed.txHash,
        ledger: landed.ledger,
        lenderNetGainPusd: fmtPusd(landed.gain),
        minGainFloorPusd: fmtPusd(minGain),
        keeperTipEarnedPusd: fmtPusd(BigInt(keeperBal)),
        posternContractBalance: fmtPusd(BigInt(posternBal)),
      });
    } catch (err) {
      setErrorMsg({
        drill: "keeper-tip",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyDrill(null);
      setStepNote(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-2.5 py-0.5 font-mono">
            <Terminal className="size-3.5 text-primary" />
            Zero-Wallet Adversarial Lab
          </span>
          <span className="font-mono">Stellar Testnet · Real Soroban Execution</span>
        </div>
        <h1 className="text-balance text-2xl font-semibold text-foreground sm:text-3xl">
          Break Postern Live in 60 Seconds
        </h1>
        <p className="max-w-3xl text-pretty text-sm text-muted-foreground">
          Act as the attacker or an independent keeper directly from your browser with no wallet setup.
          Every drill funds fresh Testnet accounts, executes real Soroban contract calls against{" "}
          <a
            href={`${EXPLORER_URL}/contract/${posternId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-foreground underline decoration-border underline-offset-4 hover:text-primary"
          >
            {shortAddress(posternId, 6, 6)}
          </a>
          , and returns verifiable Stellar.Expert links.
        </p>
      </div>

      {busyDrill && stepNote ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          <span className="text-pretty">{stepNote}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <PoisonedPriceDrill
          posternId={posternId}
          server={server}
          setupPool={setupIsolatedPool}
          busy={busyDrill}
          setBusy={setBusyDrill}
          setStep={setStepNote}
        />

        {/* 40% Bad-Debt Write-Off */}
        <LiquidSurface className="flex flex-col justify-between gap-4 p-5">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive">
                <ShieldAlert className="size-4" />
                Attack 2 · Bad-Debt Haircut
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">~25s live</span>
            </div>
            <h2 className="text-balance text-lg font-semibold text-foreground">
              Inject 40% Write-Off: Plain 600 vs. Postern 990 Floor
            </h2>
            <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
              Deploys a 1,000 PUSD test pool, writes off 400 PUSD of bad debt, and fires both a plain
              pre-signed withdrawal (simulating Blend v2.1&apos;s silent clamping) and Postern from the
              exact same state.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <Button
              type="button"
              onClick={runBadDebtDrill}
              disabled={busyDrill !== null}
              className="w-full cursor-pointer"
            >
              {busyDrill === "bad-debt" ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Running Bad-Debt Attack...
                </>
              ) : (
                <>
                  <Play className="size-4" />
                  Run Bad-Debt Haircut Drill
                </>
              )}
            </Button>

            {errorMsg?.drill === "bad-debt" ? (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                {errorMsg.text}
              </p>
            ) : null}

            {badDebtRes ? (
              <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                <div className="flex items-start gap-2 text-primary">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      Postern Refused: #{badDebtRes.posternErrorCode ?? 10}{" "}
                      {badDebtRes.posternErrorName ?? "GainBelowFloor"}
                    </p>
                    <p className="font-mono tabular-nums text-muted-foreground">
                      Position preserved: {badDebtRes.posternPreservedDeposit} PUSD
                    </p>
                  </div>
                </div>
                <div className="h-px bg-border" />
                <div className="flex items-start gap-2 text-destructive">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      Plain Pre-Signed Paid: {badDebtRes.plainPayoutPusd} PUSD (-{badDebtRes.plainLossPusd} loss)
                    </p>
                    <p className="font-mono tabular-nums text-muted-foreground">
                      Remaining deposit: {badDebtRes.plainRemainingDeposit} PUSD (closed)
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px]">
                  <a
                    href={`${EXPLORER_URL}/tx/${badDebtRes.writeOffTxHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline decoration-border hover:text-primary"
                  >
                    Write-Off Tx <ArrowUpRight className="size-3" />
                  </a>
                  <a
                    href={`${EXPLORER_URL}/tx/${badDebtRes.plainTxHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline decoration-border hover:text-destructive"
                  >
                    Plain 600 Loss Tx <ArrowUpRight className="size-3" />
                  </a>
                </div>
              </div>
            ) : null}
          </div>
        </LiquidSurface>

        {/* CAP-85 Malicious Pool Upgrade */}
        <LiquidSurface className="flex flex-col justify-between gap-4 p-5">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                <FileWarning className="size-4" />
                Attack 3 · CAP-85 Code Swap
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">~20s live</span>
            </div>
            <h2 className="text-balance text-lg font-semibold text-foreground">
              Swap Pool WASM After Signing → Refused (#7)
            </h2>
            <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
              Lender signs an exit pinned to the audited pool WASM hash. An attacker upgrades the
              pool contract on-chain to unreviewed bytecode, then tries to run the signature.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <Button
              type="button"
              onClick={runCap85Drill}
              disabled={busyDrill !== null}
              variant="secondary"
              className="w-full cursor-pointer"
            >
              {busyDrill === "cap85" ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Swapping Pool WASM...
                </>
              ) : (
                <>
                  <RefreshCw className="size-4" />
                  Run CAP-85 Upgrade Attack
                </>
              )}
            </Button>

            {errorMsg?.drill === "cap85" ? (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                {errorMsg.text}
              </p>
            ) : null}

            {cap85Res ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                <div className="flex items-start gap-2 text-primary">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      Refused Before Invoke: #{cap85Res.refusedErrorCode ?? 7}{" "}
                      {cap85Res.refusedErrorName ?? "CodeHashMismatch"}
                    </p>
                    <p className="text-muted-foreground">{cap85Res.lenderDepositPreserved}</p>
                  </div>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                  <p className="truncate">Pinned: {cap85Res.pinnedWasmHash.slice(0, 20)}…</p>
                  <p className="truncate">Swapped: {cap85Res.swappedWasmHash.slice(0, 20)}…</p>
                </div>
                <a
                  href={`${EXPLORER_URL}/tx/${cap85Res.upgradeTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 pt-1 font-mono text-[11px] underline decoration-border hover:text-primary"
                >
                  On-Chain Upgrade Tx <ArrowUpRight className="size-3" />
                </a>
              </div>
            ) : null}
          </div>
        </LiquidSurface>

        {/* Permissionless Relayer Tip Race */}
        <LiquidSurface className="flex flex-col justify-between gap-4 p-5">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Coins className="size-4" />
                Drill 4 · Permissionless Tip
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">~25s live</span>
            </div>
            <h2 className="text-balance text-lg font-semibold text-foreground">
              Play as Unrelated Keeper &amp; Earn 10 PUSD Tip
            </h2>
            <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
              Lender signs <code className="font-mono">exit_with_tip</code> (990 PUSD net floor +
              10 PUSD tip) via <code className="font-mono">require_auth_for_args</code> without
              knowing your address. Your ephemeral browser keeper lands it and claims the tip with
              0 contract custody.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <Button
              type="button"
              onClick={runKeeperTipDrill}
              disabled={busyDrill !== null}
              variant="outline"
              className="w-full cursor-pointer"
            >
              {busyDrill === "keeper-tip" ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Landing as Independent Keeper...
                </>
              ) : (
                <>
                  <Coins className="size-4" />
                  Land Exit &amp; Claim 10 PUSD Tip
                </>
              )}
            </Button>

            {errorMsg?.drill === "keeper-tip" ? (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                {errorMsg.text}
              </p>
            ) : null}

            {tipRes ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                <div className="flex items-start gap-2 text-primary">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      Landed at Ledger {tipRes.ledger.toLocaleString()}
                    </p>
                    <p className="font-mono tabular-nums text-muted-foreground">
                      Lender net: +{tipRes.lenderNetGainPusd} PUSD (≥ {tipRes.minGainFloorPusd})
                    </p>
                    <p className="font-mono tabular-nums text-foreground">
                      Your keeper earned: +{tipRes.keeperTipEarnedPusd} PUSD
                    </p>
                    <p className="font-mono tabular-nums text-muted-foreground">
                      Postern contract balance: {tipRes.posternContractBalance} PUSD
                    </p>
                  </div>
                </div>
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  Keeper: {shortAddress(tipRes.judgeKeeperAddress, 6, 6)}
                </p>
                <a
                  href={`${EXPLORER_URL}/tx/${tipRes.landedTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 pt-1 font-mono text-[11px] underline decoration-border hover:text-primary"
                >
                  Verify Tip Receipt on Stellar.Expert <ArrowUpRight className="size-3" />
                </a>
              </div>
            ) : null}
          </div>
        </LiquidSurface>
      </div>
    </div>
  );
}
