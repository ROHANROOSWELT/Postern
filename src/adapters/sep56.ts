import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { buildExit } from "../sdk/index.js";
import type { BuildExitInput, BuiltExit } from "../sdk/types.js";

/**
 * SEP-56 (Soroban Tokenized Vault Standard) adapter.
 *
 * NOTE: Built strictly to the SEP-56 trait specification:
 *   - `withdraw(assets: i128, receiver: Address, owner: Address, operator: Address) -> i128`
 *   - `redeem(shares: i128, receiver: Address, owner: Address, operator: Address) -> i128`
 * Both methods were verified on Testnet against the OpenZeppelin v0.8.0 example.
 * Vault implementations can require different sub-invocations.
 */
export const SEP56_LIVE_DEPENDENCY_STATUS = "verified-on-testnet-openzeppelin-v0.8.0-example";

export interface Sep56ExitBaseParams {
  posternId: string;
  vaultId: string;
  /** Ordinary Stellar lender (`G...`), acting as receiver, owner, and operator. */
  signer: string;
  /** Underlying SEP-41 / SAC asset returned by the vault. */
  asset: string;
  /** Minimum net underlying asset gain enforced by Postern on `signer`. */
  minGain: bigint;
  /** Optional early-exit gate: vault's underlying asset balance strictly below this value. */
  cashBelow?: bigint | null;
  /** Exact resolved 32-byte Wasm hash of the SEP-56 vault contract. */
  code: Uint8Array | string;
  /** Final ledger sequence (inclusive). */
  validUntil: number;
  /** Unique 32-byte cancellation ticket scoped to `signer`. */
  ticket: Uint8Array | string;
  /** Optional permissionless relayer tip in token base units (`exit_with_tip` when > 0). */
  relayerTip?: bigint;
  label?: string;
}

export interface Sep56WithdrawParams extends Sep56ExitBaseParams {
  /** Exact underlying `assets` amount requested from `withdraw(...)`. */
  assets: bigint;
}

export interface Sep56RedeemParams extends Sep56ExitBaseParams {
  /** Exact vault `shares` amount burned by `redeem(...)`. */
  shares: bigint;
}

/**
 * Builds `BuildExitInput` for SEP-56 `withdraw(assets, receiver, owner, operator)`
 * with `receiver = owner = operator = signer`.
 *
 * Exact authorization tree (offline, no simulation required):
 * - Root:  `postern.exit(signer, vault, "withdraw", [assets, signer, signer, signer], terms)`
 * - Child: `vault.withdraw(assets, signer, signer, signer)`
 */
export function buildSep56WithdrawInput(params: Sep56WithdrawParams): BuildExitInput {
  if (params.assets <= 0n) {
    throw new Error(`SEP-56 withdraw assets must be strictly positive (got ${params.assets})`);
  }
  const signerVal = Address.fromString(params.signer).toScVal();
  const args: xdr.ScVal[] = [
    nativeToScVal(params.assets, { type: "i128" }),
    signerVal,
    signerVal,
    signerVal,
  ];

  return {
    posternId: params.posternId,
    signer: params.signer,
    target: params.vaultId,
    func: "withdraw",
    args,
    terms: {
      token: params.asset,
      minGain: params.minGain,
      cashBelow: params.cashBelow ?? null,
      code: params.code,
      validUntil: params.validUntil,
      ticket: params.ticket,
    },
    relayerTip: params.relayerTip,
    subInvocations: [
      {
        contractId: params.vaultId,
        func: "withdraw",
        args,
      },
    ],
    label: params.label ?? "SEP-56 Vault Withdraw",
    adapter: "sep-56",
  };
}

export function buildSep56WithdrawExit(params: Sep56WithdrawParams): BuiltExit {
  return buildExit(buildSep56WithdrawInput(params));
}

/**
 * Builds `BuildExitInput` for SEP-56 `redeem(shares, receiver, owner, operator)`
 * with `receiver = owner = operator = signer`.
 *
 * Exact authorization tree (offline, no simulation required):
 * - Root:  `postern.exit(signer, vault, "redeem", [shares, signer, signer, signer], terms)`
 * - Child: `vault.redeem(shares, signer, signer, signer)`
 */
export function buildSep56RedeemInput(params: Sep56RedeemParams): BuildExitInput {
  if (params.shares <= 0n) {
    throw new Error(`SEP-56 redeem shares must be strictly positive (got ${params.shares})`);
  }
  const signerVal = Address.fromString(params.signer).toScVal();
  const args: xdr.ScVal[] = [
    nativeToScVal(params.shares, { type: "i128" }),
    signerVal,
    signerVal,
    signerVal,
  ];

  return {
    posternId: params.posternId,
    signer: params.signer,
    target: params.vaultId,
    func: "redeem",
    args,
    terms: {
      token: params.asset,
      minGain: params.minGain,
      cashBelow: params.cashBelow ?? null,
      code: params.code,
      validUntil: params.validUntil,
      ticket: params.ticket,
    },
    relayerTip: params.relayerTip,
    subInvocations: [
      {
        contractId: params.vaultId,
        func: "redeem",
        args,
      },
    ],
    label: params.label ?? "SEP-56 Vault Redeem",
    adapter: "sep-56",
  };
}

export function buildSep56RedeemExit(params: Sep56RedeemParams): BuiltExit {
  return buildExit(buildSep56RedeemInput(params));
}
