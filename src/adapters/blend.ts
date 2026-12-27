import {
  Address,
  Asset,
  Networks,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { buildExit, readContract, resolveTargetWasmHash } from "../sdk/index.js";
import type { BuildExitInput, BuiltExit } from "../sdk/types.js";

/**
 * Live Blend v2.1 public testnet pool (verified active on Stellar Testnet with XLM reserve).
 */
export const BLEND_V2_1_TESTNET_POOL_ID =
  "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q";

/**
 * Native XLM Stellar Asset Contract (SAC) on Stellar Testnet.
 */
export const TESTNET_NATIVE_XLM_SAC_ID = Asset.native().contractId(Networks.TESTNET);

/**
 * Verified reserve token contract IDs on the public Blend v2.1 Testnet pool (`CB3447A4...`).
 */
export const BLEND_V2_1_TESTNET_RESERVE_TOKEN_IDS: readonly string[] = [
  TESTNET_NATIVE_XLM_SAC_ID,
  "CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE", // wETH
  "CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI", // wBTC
  "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU", // USDC
];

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
  /** Blend v2.1 RequestType enum discriminant (1 = Withdraw, 3 = WithdrawCollateral). */
  requestType: BlendRequestType;
}

/**
 * Encodes a Blend v2.1 `Request` struct as a lexicographically sorted Soroban ScVal::Map:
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
  /** Blend v2.1 pool contract ID. Defaults to the verified public testnet Blend v2.1 pool. */
  poolId?: string;
  /** Ordinary Stellar lender (`G...`) authorizing the withdrawal. */
  signer: string;
  /** Reserve asset contract ID (`C...`, e.g. XLM SAC or USDC SAC). */
  asset: string;
  /** Amount requested from Blend v2.1 `submit` (in token base units). */
  amount: bigint;
  /** Minimum net asset balance gain enforced by Postern on `signer`. */
  minGain: bigint;
  /** Optional early-exit gate: pool's reserve token cash must be strictly below this value. */
  cashBelow?: bigint | null;
  /** Exact resolved 32-byte Wasm hash of the Blend v2.1 pool contract. */
  code: Uint8Array | string;
  /** Final ledger sequence (inclusive) on which this exit may execute. */
  validUntil: number;
  /** Unique 32-byte ticket scoped to `signer`. */
  ticket: Uint8Array | string;
  /** Defaults to `BlendRequestType.Withdraw` (1). Also supports `WithdrawCollateral` (3). */
  requestType?: BlendRequestType.Withdraw | BlendRequestType.WithdrawCollateral;
  /** Optional permissionless relayer tip in token base units (`exit_with_tip` when > 0). */
  relayerTip?: bigint;
  label?: string;
}

/**
 * Builds the exact `BuildExitInput` for an unmodified Blend v2.1 pool `submit` withdrawal.
 *
 * Exact authorization tree (no simulation required — works in Wait mode on an empty pool
 * and Early mode before the cash trigger):
 * - Root:  `postern.exit(signer, pool, "submit", [signer, signer, signer, [Request]], terms)`
 * - Child: `pool.submit(signer, signer, signer, [Request])`
 */
export function buildBlendExitInput(params: BlendExitParams): BuildExitInput {
  const poolId = params.poolId ?? BLEND_V2_1_TESTNET_POOL_ID;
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
    relayerTip: params.relayerTip,
    subInvocations: [
      {
        contractId: poolId,
        func: "submit",
        args,
      },
    ],
    label:
      params.label ??
      `Blend v2.1 ${requestType === BlendRequestType.Withdraw ? "Withdraw" : "WithdrawCollateral"}`,
    adapter: "blend-v2.1",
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

export interface DiscoveredBlendReserve {
  poolId: string;
  wasmHashHex: string;
  isExternalRef: boolean;
  index: number;
  assetId: string;
  symbol: string;
  decimals: number;
  /** Non-collateral supplied amount in token base units. */
  supplied: bigint;
  /** Collateral supplied amount in token base units. */
  collateral: bigint;
  /** Total withdrawable position (prefers supplied, else collateral). */
  position: bigint;
  /** Recommended BlendRequestType for withdrawing this position. */
  withdrawRequestType: BlendRequestType.Withdraw | BlendRequestType.WithdrawCollateral;
  /** User's borrowed liability in this reserve (base units). */
  liabilities: bigint;
  /** Live pool available cash in this reserve (base units). */
  poolCash: bigint;
  /** Total supplied across all lenders in this reserve (base units). */
  totalSupply: bigint;
  /** Total borrowed across all borrowers in this reserve (base units). */
  totalBorrowed: bigint;
  /** Live reserve utilization percentage (0–100). */
  utilizationPct: number;
  /** Maximum immediately withdrawable amount given current pool cash. */
  maxWithdrawableNow: bigint;
}

const BLEND_RATE_SCALE = 1_000_000_000_000n;

/**
 * Automatically discovers all reserves and the connected user's live lending positions
 * on an unmodified Blend v2.1 pool via `get_reserve_list()`, `get_positions()`, `get_reserve()`,
 * and SEP-41/SAC `balance()`.
 */
export async function discoverBlendV21Reserves(
  server: rpc.Server,
  userAddress: string,
  poolId: string = BLEND_V2_1_TESTNET_POOL_ID,
  networkPassphrase: string = Networks.TESTNET,
): Promise<DiscoveredBlendReserve[]> {
  const [resolved, reserveList, positionsRaw] = await Promise.all([
    resolveTargetWasmHash(server, poolId),
    readContract<string[]>(server, poolId, "get_reserve_list", [], userAddress, networkPassphrase),
    readBlendPositions(server, poolId, userAddress, userAddress, networkPassphrase) as Promise<{
      supply?: Record<string | number, bigint>;
      collateral?: Record<string | number, bigint>;
      liabilities?: Record<string | number, bigint>;
    }>,
  ]);

  const assets = Array.isArray(reserveList) ? reserveList : [];
  const discovered = await Promise.all(
    assets.map(async (assetId, fallbackIdx): Promise<DiscoveredBlendReserve> => {
      const [symRaw, decimalsRaw, cashRaw, reserveRaw] = await Promise.all([
        readContract<string>(server, assetId, "symbol", [], userAddress, networkPassphrase).catch(
          () => (assetId === TESTNET_NATIVE_XLM_SAC_ID ? "XLM" : "TOKEN"),
        ),
        readContract<number>(server, assetId, "decimals", [], userAddress, networkPassphrase).catch(
          () => 7,
        ),
        readContract<bigint>(
          server,
          assetId,
          "balance",
          [Address.fromString(poolId).toScVal()],
          userAddress,
          networkPassphrase,
        ).catch(() => 0n),
        readContract<{
          config?: { index?: number };
          data?: {
            b_rate?: bigint;
            d_rate?: bigint;
            b_supply?: bigint;
            d_supply?: bigint;
          };
        }>(
          server,
          poolId,
          "get_reserve",
          [Address.fromString(assetId).toScVal()],
          userAddress,
          networkPassphrase,
        ),
      ]);

      const idx = reserveRaw?.config?.index ?? fallbackIdx;
      const bRate = BigInt(reserveRaw?.data?.b_rate ?? BLEND_RATE_SCALE);
      const dRate = BigInt(reserveRaw?.data?.d_rate ?? BLEND_RATE_SCALE);
      const bSupply = BigInt(reserveRaw?.data?.b_supply ?? 0n);
      const dSupply = BigInt(reserveRaw?.data?.d_supply ?? 0n);

      const userSupplyB = BigInt(positionsRaw?.supply?.[idx] ?? 0n);
      const userCollatB = BigInt(positionsRaw?.collateral?.[idx] ?? 0n);
      const userLiabD = BigInt(positionsRaw?.liabilities?.[idx] ?? 0n);

      const supplied = (userSupplyB * bRate) / BLEND_RATE_SCALE;
      const collateral = (userCollatB * bRate) / BLEND_RATE_SCALE;
      const liabilities = (userLiabD * dRate) / BLEND_RATE_SCALE;
      const totalSupply = (bSupply * bRate) / BLEND_RATE_SCALE;
      const totalBorrowed = (dSupply * dRate) / BLEND_RATE_SCALE;
      const poolCash = BigInt(cashRaw);

      const useCollateral = supplied === 0n && collateral > 0n;
      const position = useCollateral ? collateral : supplied;
      const withdrawRequestType = useCollateral
        ? BlendRequestType.WithdrawCollateral
        : BlendRequestType.Withdraw;
      const maxWithdrawableNow = position < poolCash ? position : poolCash;
      const utilizationPct =
        totalSupply > 0n ? Number((totalBorrowed * 10_000n) / totalSupply) / 100 : 0;

      const symbol =
        symRaw === "native" || assetId === TESTNET_NATIVE_XLM_SAC_ID
          ? "XLM"
          : String(symRaw);

      return {
        poolId,
        wasmHashHex: resolved.wasmHashHex,
        isExternalRef: resolved.isExternalRef,
        index: idx,
        assetId,
        symbol,
        decimals: Number(decimalsRaw ?? 7),
        supplied,
        collateral,
        position,
        withdrawRequestType,
        liabilities,
        poolCash,
        totalSupply,
        totalBorrowed,
        utilizationPct,
        maxWithdrawableNow,
      };
    }),
  );

  // Sort user-held positions first, then by reserve index
  return discovered.sort((a, b) => {
    const aHas = a.position > 0n ? 1 : 0;
    const bHas = b.position > 0n ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    return a.index - b.index;
  });
}
