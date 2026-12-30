import type { Keypair, SigningCallback, xdr } from "@stellar/stellar-sdk";

export const POSTERN_ERROR_NAMES: Record<number, string> = {
  1: "InvalidTerms",
  2: "Expired",
  3: "ExpiryExceedsMaxTtl",
  4: "TicketCancelled",
  5: "TicketAlreadyUsed",
  6: "InvalidTargetExecutable",
  7: "CodeHashMismatch",
  8: "CashNotBelowThreshold",
  9: "BalanceOverflow",
  10: "GainBelowFloor",
};

export const TERMINAL_POSTERN_ERRORS = new Set<number>([1, 2, 3, 4, 5, 6, 7]);
export const RETRYABLE_POSTERN_ERRORS = new Set<number>([8, 9, 10]);

export interface ExitTermsInput {
  token: string;
  minGain: bigint;
  cashBelow?: bigint | null;
  code: Uint8Array | string;
  validUntil: number;
  ticket: Uint8Array | string;
}

export interface NormalizedExitTerms {
  token: string;
  minGain: bigint;
  cashBelow: bigint | null;
  codeHex: string;
  validUntil: number;
  ticketHex: string;
}

export interface SubInvocationSpec {
  contractId: string;
  func: string;
  args: xdr.ScVal[];
  subInvocations?: SubInvocationSpec[];
}

export interface BuildExitInput {
  posternId: string;
  signer: string;
  target: string;
  func: string;
  args: xdr.ScVal[];
  terms: ExitTermsInput;
  /**
   * Optional permissionless relayer tip (in token base units, paid strictly out of proceeds
   * above `terms.minGain` via atomic zero-custody forwarding in `exit_with_tip`).
   * Defaults to `0n` (uses 0%-fee `exit`).
   */
  relayerTip?: bigint;
  /**
   * Optional explicit sub-invocation tree for `signer` under `postern.exit`.
   * Defaults to a single sub-invocation `[target.func(...args)]`, which matches
   * standard lending withdrawals where `target` calls `signer.require_auth()`.
   */
  subInvocations?: SubInvocationSpec[];
  label?: string;
  adapter?: string;
}

export interface BuiltExit {
  posternId: string;
  signer: string;
  target: string;
  func: string;
  args: xdr.ScVal[];
  targetArgsXdr: string[];
  terms: NormalizedExitTerms;
  termsScVal: xdr.ScVal;
  relayerTip: bigint;
  rootInvocation: xdr.SorobanAuthorizedInvocation;
  rootInvocationXdr: string;
  label?: string;
  adapter?: string;
}

export interface SignExitOptions {
  networkPassphrase?: string;
  nonce?: bigint;
  /**
   * Expiration ledger for SorobanAddressCredentials. Defaults to `built.terms.validUntil`.
   */
  signatureExpirationLedger?: number;
}

export type ExitSigner = Keypair | SigningCallback;

/** Off-chain instruction to a relayer or watcher: keep the exit until the pool shows danger. */
export type HoldUntil = "pool-danger";

export interface SignedExitBundle {
  version: 1;
  network: "testnet";
  networkPassphrase: string;
  posternId: string;
  signer: string;
  target: string;
  func: string;
  targetArgsXdr: string[];
  terms: {
    token: string;
    minGain: string;
    cashBelow: string | null;
    codeHex: string;
    validUntil: number;
    ticketHex: string;
  };
  nonce: string;
  signatureExpirationLedger: number;
  /** Optional permissionless relayer tip in token base units (`exit_with_tip` when > 0). */
  relayerTip?: string;
  /** Base64-encoded SorobanAuthorizationEntry XDR — portable, byte-identical across any fee payer. */
  authEntryXdr: string;
  label?: string;
  adapter?: string;
  /**
   * Not covered by the signature and not enforced by the contract: any holder can still send
   * the exit early. The signed floor, code hash, expiry and recipient always apply.
   */
  holdUntil?: HoldUntil;
}

export interface TryLandOptions {
  fee?: string;
  timeoutSeconds?: number;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  skipStatusPrecheck?: boolean;
  /** Optional safety ceiling on simulated Soroban resource fee (in stroops). */
  maxResourceFeeStroops?: bigint;
  /**
   * Optional pre-simulated transaction from an earlier `prepareExitTransaction()` call.
   * Reused without running a second simulation when the fee payer's account sequence
   * still matches `prepared.transaction.sequence`.
   */
  prepared?: {
    transaction: import("@stellar/stellar-sdk").Transaction;
    minResourceFee?: string;
  };
  /**
   * Invoked immediately BEFORE `sendTransaction` broadcasts the signed envelope so callers
   * can durably persist `txHash` and `envelopeXdr` for crash / lost-response receipt recovery.
   */
  onSubmitted?: (info: {
    txHash: string;
    envelopeXdr: string;
    feePayer: string;
  }) => void | Promise<void>;
}

export type TryLandResult =
  | {
      status: "landed";
      txHash: string;
      ledger: number;
      gain: bigint;
      feePayer: string;
      authEntryXdr: string;
      envelopeXdr: string;
      resultXdr: string;
      resultMetaXdr: string;
    }
  | {
      status: "failed_onchain";
      txHash: string;
      ledger: number;
      error: string;
      contractErrorCode?: number;
      feePayer: string;
      authEntryXdr: string;
      envelopeXdr: string;
      resultXdr: string;
      resultMetaXdr: string;
    }
  | {
      status: "preflight_rejected";
      reason: string;
      contractErrorCode?: number;
      errorName?: string;
      retryable: boolean;
    }
  | {
      status: "expired" | "cancelled" | "already_used";
      reason: string;
      retryable: false;
    };

export interface BundleInspection {
  valid: boolean;
  errors: string[];
  signer: string;
  posternId: string;
  target: string;
  func: string;
  nonce: bigint;
  signatureExpirationLedger: number;
  hasEd25519Signature: boolean;
  signatureVerified: boolean;
  subInvocationCount: number;
}
