import {
  Address,
  Asset,
  Networks,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { buildExit, readContract } from "../sdk/index.js";
import type { BuildExitInput, BuiltExit } from "../sdk/types.js";

/**
 * Live Blend V2 public testnet pool (verified active on Stellar Testnet with XLM reserve).
 */
export const BLEND_V2_TESTNET_POOL_ID =
  "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";

/**
 * Native XLM Stellar Asset Contract (SAC) on Stellar Testnet.
 */
export const TESTNET_NATIVE_XLM_SAC_ID = Asset.native().contractId(Networks.TESTNET);

export enum BlendRequestType {
  Supply = 0,
  Withdraw = 1,
  SupplyCollateral = 2,
  WithdrawCollateral = 3,
  Borrow = 4,
  Repay = 5,
}

export interface BlendRequest {
  /** Underlying reserve token contract address (e.g. XLM SAC or USDC SAC). */
  address: string;
  /** Amount in token base units (i128). */
  amount: bigint;
  /** Blend V2 RequestType enum discriminant (1 = Withdraw, 3 = WithdrawCollateral). */
  requestType: BlendRequestType;
}

/**
 * Encodes a Blend V2 `Request` struct as a lexicographically sorted Soroban ScVal::Map:
 * `{ address, amount, request_type }`.
 */
export function encodeBlendRequest(req: BlendRequest): xdr.ScVal {
  if (req.amount <= 0n) {
    throw new Error(`Blend request amount must be strictly positive (got ${req.amount})`);
  }
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("address"),
      val: Address.fromString(req.address).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(req.amount, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("request_type"),
      val: xdr.ScVal.scvU32(req.requestType),
    }),
  ]);
}

export interface BlendExitParams {
  posternId: string;
  /** Blend V2 pool contract ID. Defaults to the verified public testnet Blend V2 pool. */
  poolId?: string;
  /** Ordinary Stellar lender (`G...`) authorizing the withdrawal. */
  signer: string;
  /** Reserve asset contract ID (`C...`, e.g. XLM SAC or USDC SAC). */
  asset: string;
  /** Amount requested from Blend V2 `submit` (in token base units). */
  amount: bigint;
  /** Minimum net asset balance gain enforced by Postern on `signer`. */
  minGain: bigint;
  /** Optional early-exit gate: pool's reserve token cash must be strictly below this value. */
  cashBelow?: bigint | null;
  /** Exact resolved 32-byte Wasm hash of the Blend V2 pool contract. */
  code: Uint8Array | string;
  /** Final ledger sequence (inclusive) on which this exit may execute. */
  validUntil: number;
  /** Unique 32-byte ticket scoped to `signer`. */
  ticket: Uint8Array | string;
  /** Defaults to `BlendRequestType.Withdraw` (1). Also supports `WithdrawCollateral` (3). */
  requestType?: BlendRequestType.Withdraw | BlendRequestType.WithdrawCollateral;
  label?: string;
}

/**
 * Builds the exact `BuildExitInput` for an unmodified Blend V2 pool `submit` withdrawal.
 *
 * Exact authorization tree (no simulation required — works in Wait mode on an empty pool
 * and Early mode before the cash trigger):
 * - Root:  `postern.exit(signer, pool, "submit", [signer, signer, signer, [Request]], terms)`
 * - Child: `pool.submit(signer, signer, signer, [Request])`
 */
export function buildBlendExitInput(params: BlendExitParams): BuildExitInput {
  const poolId = params.poolId ?? BLEND_V2_TESTNET_POOL_ID;
  const requestType = params.requestType ?? BlendRequestType.Withdraw;
  if (
    requestType !== BlendRequestType.Withdraw &&
    requestType !== BlendRequestType.WithdrawCollateral
  ) {
    throw new Error(
      `Blend exit adapter only supports Withdraw (1) or WithdrawCollateral (3), got ${requestType}`,
    );
  }

  const signerVal = Address.fromString(params.signer).toScVal();
  const requestsVal = xdr.ScVal.scvVec([
    encodeBlendRequest({
      address: params.asset,
      amount: params.amount,
      requestType,
    }),
  ]);
  const args: xdr.ScVal[] = [signerVal, signerVal, signerVal, requestsVal];

  return {
    posternId: params.posternId,
    signer: params.signer,
    target: poolId,
    func: "submit",
    args,
    terms: {
      token: params.asset,
      minGain: params.minGain,
      cashBelow: params.cashBelow ?? null,
      code: params.code,
      validUntil: params.validUntil,
      ticket: params.ticket,
    },
    subInvocations: [
      {
        contractId: poolId,
        func: "submit",
        args,
      },
    ],
    label:
      params.label ??
      `Blend V2 ${requestType === BlendRequestType.Withdraw ? "Withdraw" : "WithdrawCollateral"}`,
    adapter: "blend-v2",
  };
}

export function buildBlendExit(params: BlendExitParams): BuiltExit {
  return buildExit(buildBlendExitInput(params));
}

export async function readBlendPositions(
  server: rpc.Server,
  poolId: string,
  lender: string,
  sourcePublicKey?: string,
  networkPassphrase: string = Networks.TESTNET,
): Promise<unknown> {
  return readContract(
    server,
    poolId,
    "get_positions",
    [Address.fromString(lender).toScVal()],
    sourcePublicKey ?? lender,
    networkPassphrase,
  );
}
