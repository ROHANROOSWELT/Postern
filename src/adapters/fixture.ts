import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { buildExit } from "../sdk/index.js";
import type { BuildExitInput, BuiltExit } from "../sdk/types.js";

export interface FixtureExitParams {
  posternId: string;
  poolId: string;
  signer: string;
  token: string;
  amount: bigint;
  minGain: bigint;
  cashBelow?: bigint | null;
  code: Uint8Array | string;
  validUntil: number;
  ticket: Uint8Array | string;
  /** `withdraw` (strict liquidity check) or `withdraw_available` (partial-fill, tests floor rollback). */
  method?: "withdraw" | "withdraw_available";
  /** Optional permissionless relayer tip in token base units (`exit_with_tip` when > 0). */
  relayerTip?: bigint;
  label?: string;
}

export function buildFixtureExitInput(params: FixtureExitParams): BuildExitInput {
  if (params.amount <= 0n) {
    throw new Error(`Fixture withdraw amount must be strictly positive (got ${params.amount})`);
  }
  const func = params.method ?? "withdraw";
  const args: xdr.ScVal[] = [
    Address.fromString(params.signer).toScVal(),
    nativeToScVal(params.amount, { type: "i128" }),
  ];

  return {
    posternId: params.posternId,
    signer: params.signer,
    target: params.poolId,
    func,
    args,
    terms: {
      token: params.token,
      minGain: params.minGain,
      cashBelow: params.cashBelow ?? null,
      code: params.code,
      validUntil: params.validUntil,
      ticket: params.ticket,
    },
    relayerTip: params.relayerTip,
    subInvocations: [
      {
        contractId: params.poolId,
        func,
        args,
      },
    ],
    label: params.label ?? `LendingFixture ${func}`,
    adapter: "lending-fixture",
  };
}

export function buildFixtureExit(params: FixtureExitParams): BuiltExit {
  return buildExit(buildFixtureExitInput(params));
}
