/**
 * Drop-in React integration example for Stellar Blend dashboards (e.g. Smoothie)
 * or consumer wallets (e.g. Meru / Varial).
 *
 * Adds a zero-custody "Arm Protected Exit" button next to any Blend v2.1 position:
 * - Zero custody & zero smart-contract migration on Blend v2.1.
 * - Frontend sponsors ~0.00619 XLM per landed exit via PosternRelayerClient.
 *
 * Install:
 *   # Add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to package.json first for clean `npm audit`
 *   npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.2.1/postern-sdk-0.2.1.tgz @stellar/stellar-sdk @stellar/freighter-api
 */
import { useState } from "react";
import { signAuthEntry } from "@stellar/freighter-api";
import { Networks } from "@stellar/stellar-sdk";
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  PosternClient,
  randomBytes32Hex,
} from "@postern/sdk";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  BlendRequestType,
  TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit,
} from "@postern/sdk/adapters";

const postern = new PosternClient(); // Uses immutable Testnet Postern + live Cloud Relayer

function decodeSignatureBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (typeof raw === "string") {
    const bin = globalThis.atob(raw.trim());
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
  throw new Error("Unsupported Freighter signature format");
}

export interface ArmBlendExitButtonProps {
  /** Connected user's Stellar public key (G...) */
  userAddress: string;
  /** Blend v2.1 pool contract ID (defaults to Testnet Blend v2.1 pool) */
  poolId?: string;
  /** Reserve asset contract ID (e.g. USDC SAC or XLM SAC) */
  assetId?: string;
  /** Position amount to withdraw in base units (1 XLM / USDC = 10_000_000n) */
  withdrawAmount: bigint;
  /** Hard on-chain minimum payout floor (e.g. 99% of withdrawAmount) */
  minPayoutFloor: bigint;
  /** Optional Early-mode cash trigger (null = Wait-for-cash mode) */
  earlyCashTrigger?: bigint | null;
}

export function ArmBlendExitButton({
  userAddress,
  poolId = BLEND_V2_1_TESTNET_POOL_ID,
  assetId = TESTNET_NATIVE_XLM_SAC_ID,
  withdrawAmount,
  minPayoutFloor,
  earlyCashTrigger = null,
}: ArmBlendExitButtonProps) {
  const [status, setStatus] = useState<string>("Idle");
  const [busy, setBusy] = useState(false);

  async function onArmExit() {
    setBusy(true);
    try {
      setStatus("Resolving CAP-85 pool Wasm hash…");
      const [{ wasmHashHex }, latestLedger] = await Promise.all([
        postern.resolveTargetWasmHash(poolId),
        postern.getLatestLedger(),
      ]);

      // 1. Build Blend v2.1 exit offline (works even when pool cash is 0)
      const built = buildBlendExit({
        posternId: postern.posternId,
        poolId,
        signer: userAddress,
        asset: assetId,
        amount: withdrawAmount,
        minGain: minPayoutFloor,
        cashBelow: earlyCashTrigger,
        code: wasmHashHex,
        validUntil: latestLedger + DEFAULT_EXIT_EXPIRY_LEDGERS, // 17,280 ledgers (~24h)
        ticket: randomBytes32Hex(),
        requestType: BlendRequestType.Withdraw,
      });

      // 2. Ask user's wallet (Freighter / SEP-43) to sign detached SorobanAuthorizationEntry
      setStatus("Approve minimum payout floor in Freighter…");
      const bundle = await postern.signExit(built, async (preimage) => {
        const res = await signAuthEntry(preimage.toXDR("base64"), {
          address: userAddress,
          networkPassphrase: Networks.TESTNET,
        });
        if (res.error || !res.signedAuthEntry) {
          throw new Error(res.error?.message ?? "Wallet rejected authorization");
        }
        return {
          signature: decodeSignatureBytes(res.signedAuthEntry),
          publicKey: res.signerAddress || userAddress,
        };
      });

      // 3. Hand off secret-free bundle to the dashboard's sponsored Postern Relayer
      setStatus("Arming exit on relayer (~0.006 XLM sponsored)…");
      const relayed = await postern.submitToRelayer(bundle);
      setStatus(
        relayed.state === "landed"
          ? `Landed! Tx ${relayed.txHash?.slice(0, 10)}…`
          : `Armed & watching every ledger (${relayed.ticketHex.slice(0, 8)}…)`,
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Failed to arm exit");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" disabled={busy} onClick={() => void onArmExit()}>
        {busy ? "Arming…" : "Arm Protected Exit"}
      </button>
      <small>{status}</small>
    </div>
  );
}
