import {
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  bytesToHex,
  decodeExitTerms,
  decodeScValBase64,
  encodeExitTerms,
  encodeScValBase64,
  hexToBytes,
  normalizeExitTerms,
  randomPositiveNonce,
  xdrBytesToUint8Array,
} from "./scval.js";
import { invokeContract, readContract, waitForTransaction } from "./rpc.js";
import {
  POSTERN_ERROR_NAMES,
  TERMINAL_POSTERN_ERRORS,
  type BuildExitInput,
  type BuiltExit,
  type BundleInspection,
  type ExitSigner,
  type SignExitOptions,
  type SignedExitBundle,
  type SubInvocationSpec,
  type TryLandOptions,
  type TryLandResult,
} from "./types.js";

function buildSubInvocation(spec: SubInvocationSpec): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(spec.contractId).toScAddress(),
        functionName: spec.func,
        args: spec.args,
      }),
    ),
    subInvocations: (spec.subInvocations ?? []).map(buildSubInvocation),
  });
}

/**
 * Builds the deterministic `postern.exit(...)` authorization tree without requiring
 * the exit to be currently executable on-chain (supports early-mode & illiquid pre-signing).
 */
export function buildExit(input: BuildExitInput): BuiltExit {
  Address.fromString(input.posternId);
  Address.fromString(input.signer);
  Address.fromString(input.target);
  if (!input.func || input.func.length > 32) {
    throw new Error(`Invalid target function symbol: ${input.func}`);
  }

  const terms = normalizeExitTerms(input.terms);
  const termsScVal = encodeExitTerms(terms);
  const relayerTip = input.relayerTip ?? 0n;
  if (relayerTip < 0n) {
    throw new Error(`relayerTip must be non-negative (got ${relayerTip})`);
  }

  const baseSubSpecs: SubInvocationSpec[] = input.subInvocations ?? [
    {
      contractId: input.target,
      func: input.func,
      args: input.args,
    },
  ];
  const subSpecs: SubInvocationSpec[] =
    relayerTip > 0n
      ? [
          ...baseSubSpecs,
          {
            contractId: terms.token,
            func: "transfer",
            args: [
              Address.fromString(input.signer).toScVal(),
              Address.fromString(input.posternId).toScVal(),
              nativeToScVal(relayerTip, { type: "i128" }),
            ],
          },
        ]
      : baseSubSpecs;

  const rootFnName = relayerTip > 0n ? "exit_with_tip" : "exit";
  const rootArgs: xdr.ScVal[] = [
    Address.fromString(input.signer).toScVal(),
    Address.fromString(input.target).toScVal(),
    xdr.ScVal.scvSymbol(input.func),
    xdr.ScVal.scvVec(input.args),
    termsScVal,
    ...(relayerTip > 0n ? [nativeToScVal(relayerTip, { type: "i128" })] : []),
  ];

  const rootInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(input.posternId).toScAddress(),
        functionName: rootFnName,
        args: rootArgs,
      }),
    ),
    subInvocations: subSpecs.map(buildSubInvocation),
  });

  return {
    posternId: input.posternId,
    signer: input.signer,
    target: input.target,
    func: input.func,
    args: input.args,
    targetArgsXdr: input.args.map(encodeScValBase64),
    terms,
    termsScVal,
    relayerTip,
    rootInvocation,
    rootInvocationXdr: rootInvocation.toXDR("base64"),
    label: input.label,
    adapter: input.adapter,
  };
}

/**
 * Signs a built Postern exit into a portable, secret-free `SignedExitBundle`.
 * The resulting `authEntryXdr` can be submitted by any unrelated Stellar fee payer.
 */
export async function signExit(
  built: BuiltExit,
  signer: ExitSigner,
  options: SignExitOptions = {},
): Promise<SignedExitBundle> {
  const networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;
  const nonce = options.nonce ?? randomPositiveNonce();
  const signatureExpirationLedger =
    options.signatureExpirationLedger ?? built.terms.validUntil;

  if (signatureExpirationLedger > built.terms.validUntil) {
    throw new Error(
      `signatureExpirationLedger (${signatureExpirationLedger}) must not exceed terms.validUntil (${built.terms.validUntil})`,
    );
  }

  const unsignedEntry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(built.signer).toScAddress(),
        nonce: xdr.Int64.fromString(nonce.toString()),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVec([]),
      }),
    ),
    rootInvocation: built.rootInvocation,
  });

  const signedEntry = await authorizeEntry(
    unsignedEntry,
    signer,
    signatureExpirationLedger,
    networkPassphrase,
  );

  return {
    version: 1,
    network: "testnet",
    networkPassphrase,
    posternId: built.posternId,
    signer: built.signer,
    target: built.target,
    func: built.func,
    targetArgsXdr: built.targetArgsXdr,
    terms: {
      token: built.terms.token,
      minGain: built.terms.minGain.toString(),
      cashBelow: built.terms.cashBelow === null ? null : built.terms.cashBelow.toString(),
      codeHex: built.terms.codeHex,
      validUntil: built.terms.validUntil,
      ticketHex: built.terms.ticketHex,
    },
    nonce: nonce.toString(),
    signatureExpirationLedger,
    ...(built.relayerTip > 0n ? { relayerTip: built.relayerTip.toString() } : {}),
    authEntryXdr: signedEntry.toXDR("base64"),
    label: built.label,
    adapter: built.adapter,
  };
}

export function buildExitHostFunction(
  bundle: SignedExitBundle,
  relayerAddress?: string,
): xdr.HostFunction {
  const targetArgs = bundle.targetArgsXdr.map(decodeScValBase64);
  const termsScVal = encodeExitTerms({
    token: bundle.terms.token,
    minGain: BigInt(bundle.terms.minGain),
    cashBelow: bundle.terms.cashBelow === null ? null : BigInt(bundle.terms.cashBelow),
    codeHex: bundle.terms.codeHex,
    validUntil: bundle.terms.validUntil,
    ticketHex: bundle.terms.ticketHex,
  });
  const relayerTip = bundle.relayerTip ? BigInt(bundle.relayerTip) : 0n;

  if (relayerTip > 0n) {
    if (!relayerAddress) {
      throw new Error("relayerAddress is required when building exit_with_tip host function");
    }
    return xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(bundle.posternId).toScAddress(),
        functionName: "exit_with_tip",
        args: [
          Address.fromString(bundle.signer).toScVal(),
          Address.fromString(bundle.target).toScVal(),
          xdr.ScVal.scvSymbol(bundle.func),
          xdr.ScVal.scvVec(targetArgs),
          termsScVal,
          nativeToScVal(relayerTip, { type: "i128" }),
          Address.fromString(relayerAddress).toScVal(),
        ],
      }),
    );
  }

  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(bundle.posternId).toScAddress(),
      functionName: "exit",
      args: [
        Address.fromString(bundle.signer).toScVal(),
        Address.fromString(bundle.target).toScVal(),
        xdr.ScVal.scvSymbol(bundle.func),
        xdr.ScVal.scvVec(targetArgs),
        termsScVal,
      ],
    }),
  );
}

export interface PreparedExitTx {
  transaction: Transaction;
  simulation: rpc.Api.SimulateTransactionSuccessResponse;
  authEntryXdr: string;
}

function originContractError(events: readonly xdr.DiagnosticEvent[]) {
  for (const { event } of events) {
    const [kind, reason] = event.body.value.topics;
    if (
      event.contractId &&
      kind?.type === "scvSymbol" &&
      kind.sym.toString() === "error" &&
      reason?.type === "scvError" &&
      reason.error.type === "sceContract"
    ) {
      return {
        contract: StrKey.encodeContract(event.contractId.value),
        code: reason.error.contractCode,
      };
    }
  }
}

function verifyEncodedTransactionFee(
  tx: Transaction,
  maxResourceFeeStroops: bigint,
  baseFee: string = "100000",
): { ok: true } | { ok: false; reason: string; missingSorobanData?: boolean } {
  const env = tx.toEnvelope();
  const txExt = env.type === "envelopeTypeTx" ? env.v1.tx.ext : undefined;
  if (!txExt || txExt.type !== "sorobanData") {
    return {
      ok: false,
      missingSorobanData: true,
      reason: "Assembled transaction is missing SorobanTransactionData extension.",
    };
  }
  const encodedResourceFee = BigInt(txExt.sorobanData.resourceFee.toString());
  const baseInclusionFee = BigInt(baseFee);
  const encodedTotalFee = BigInt(tx.fee);
  const maxAllowedTotalFee = maxResourceFeeStroops + baseInclusionFee;
  if (
    encodedResourceFee > maxResourceFeeStroops ||
    encodedTotalFee > maxAllowedTotalFee
  ) {
    return {
      ok: false,
      reason: `Encoded transaction fee (resourceFee=${encodedResourceFee}, totalFee=${encodedTotalFee} stroops) exceeds relayer safety cap (${maxResourceFeeStroops} stroops).`,
    };
  }
  return { ok: true };
}

/**
 * Builds and runs Soroban preflight (`simulateTransaction`) for a signed exit bundle
 * using any fee payer account, preserving the byte-identical `bundle.authEntryXdr`.
 */
export async function prepareExitTransaction(
  server: rpc.Server,
  feePayerPublicKey: string,
  bundle: SignedExitBundle,
  options: {
    fee?: string;
    timeoutSeconds?: number;
    maxResourceFeeStroops?: bigint;
  } = {},
): Promise<
  | { ok: true; prepared: PreparedExitTx }
  | { ok: false; reason: string; contractErrorCode?: number; errorName?: string; retryable: boolean }
> {
  const account = await server.getAccount(feePayerPublicKey);
  const signedAuth = xdr.SorobanAuthorizationEntry.fromXDR(bundle.authEntryXdr, "base64");
  const func = buildExitHostFunction(bundle, feePayerPublicKey);

  const tx = new TransactionBuilder(account, {
    fee: options.fee ?? "100000",
    networkPassphrase: bundle.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func,
        auth: [signedAuth],
      }),
    )
    .setTimeout(options.timeoutSeconds ?? 60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errText = rpc.Api.isSimulationError(sim) ? sim.error : "unknown simulation failure";
    // A nested pool failure propagates through Postern with the same numeric code.
    // Only Postern's own errors have names and retry rules defined by the wrapper.
    const origin = originContractError(sim.events);
    const contractErrorCode = origin?.code;
    const posternCode = origin?.contract === bundle.posternId ? contractErrorCode : undefined;
    const errorName = posternCode === undefined ? undefined : POSTERN_ERROR_NAMES[posternCode];
    const isAuthExpired =
      errText.includes("InvalidAction") ||
      errText.includes("signature expiration") ||
      errText.includes("nonce");
    const isStructuralHostError =
      origin?.contract !== bundle.target &&
      (errText.includes("Error(Value,") ||
        errText.includes("Error(WasmVm,") ||
        errText.includes("Error(Object,") ||
        errText.includes("Error(Context,") ||
        errText.includes("MissingExistingFunction"));
    const retryable =
      posternCode !== undefined
        ? !TERMINAL_POSTERN_ERRORS.has(posternCode)
        : !isAuthExpired && !isStructuralHostError;
    return {
      ok: false,
      reason: errText,
      contractErrorCode,
      errorName,
      retryable,
    };
  }

  if (options.maxResourceFeeStroops !== undefined) {
    const simulatedResourceFee = BigInt(sim.minResourceFee ?? "0");
    if (simulatedResourceFee > options.maxResourceFeeStroops) {
      return {
        ok: false,
        reason: `Simulated resource fee (${simulatedResourceFee} stroops) exceeds relayer safety cap (${options.maxResourceFeeStroops} stroops).`,
        retryable: false,
      };
    }
  }

  const assembled = rpc.assembleTransaction(tx, sim).build();
  const assembledOp = assembled.operations[0];
  if (
    !assembledOp ||
    assembledOp.type !== "invokeHostFunction" ||
    !assembledOp.auth?.[0] ||
    assembledOp.auth[0].toXDR("base64") !== bundle.authEntryXdr
  ) {
    throw new Error("Internal invariant violation: assembled tx mutated signed auth entry");
  }

  if (options.maxResourceFeeStroops !== undefined) {
    const feeCheck = verifyEncodedTransactionFee(
      assembled,
      options.maxResourceFeeStroops,
      options.fee,
    );
    if (!feeCheck.ok) {
      return {
        ok: false,
        reason: feeCheck.reason,
        retryable: false,
      };
    }
  }

  return {
    ok: true,
    prepared: {
      transaction: assembled,
      simulation: sim,
      authEntryXdr: bundle.authEntryXdr,
    },
  };
}

export async function isTicketCancelled(
  server: rpc.Server,
  posternId: string,
  signer: string,
  ticketHex: string,
  sourcePublicKey: string,
  networkPassphrase: string = Networks.TESTNET,
): Promise<boolean> {
  return readContract<boolean>(
    server,
    posternId,
    "is_cancelled",
    [
      Address.fromString(signer).toScVal(),
      xdr.ScVal.scvBytes(hexToBytes(ticketHex)),
    ],
    sourcePublicKey,
    networkPassphrase,
  );
}

export async function isTicketUsed(
  server: rpc.Server,
  posternId: string,
  signer: string,
  ticketHex: string,
  sourcePublicKey: string,
  networkPassphrase: string = Networks.TESTNET,
): Promise<boolean> {
  return readContract<boolean>(
    server,
    posternId,
    "is_used",
    [
      Address.fromString(signer).toScVal(),
      xdr.ScVal.scvBytes(hexToBytes(ticketHex)),
    ],
    sourcePublicKey,
    networkPassphrase,
  );
}

export async function cancelExit(
  server: rpc.Server,
  signer: Keypair,
  posternId: string,
  ticketHex: string,
  networkPassphrase: string = Networks.TESTNET,
) {
  return invokeContract(
    server,
    signer,
    posternId,
    "cancel",
    [
      Address.fromString(signer.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(hexToBytes(ticketHex)),
    ],
    networkPassphrase,
  );
}

/**
 * Attempts to land a pre-signed exit using any fee payer account:
 * 1. Fast fail-closed status check (expiry, cancelled, already used).
 * 2. Preflight simulation preserving byte-identical `bundle.authEntryXdr`.
 * 3. Outer envelope signing by `feePayer`, submission, and polling to finality.
 */
export async function tryLand(
  server: rpc.Server,
  feePayer: Keypair,
  bundle: SignedExitBundle,
  options: TryLandOptions = {},
): Promise<TryLandResult> {
  if (!options.skipStatusPrecheck) {
    const latest = await server.getLatestLedger();
    if (latest.sequence > bundle.terms.validUntil) {
      return {
        status: "expired",
        reason: `Current ledger ${latest.sequence} > validUntil ${bundle.terms.validUntil}`,
        retryable: false,
      };
    }

    const cancelled = await isTicketCancelled(
      server,
      bundle.posternId,
      bundle.signer,
      bundle.terms.ticketHex,
      feePayer.publicKey(),
      bundle.networkPassphrase,
    );
    if (cancelled) {
      return {
        status: "cancelled",
        reason: `Ticket ${bundle.terms.ticketHex} is cancelled on-chain`,
        retryable: false,
      };
    }

    const used = await isTicketUsed(
      server,
      bundle.posternId,
      bundle.signer,
      bundle.terms.ticketHex,
      feePayer.publicKey(),
      bundle.networkPassphrase,
    );
    if (used) {
      return {
        status: "already_used",
        reason: `Ticket ${bundle.terms.ticketHex} has already been consumed on-chain`,
        retryable: false,
      };
    }
  }

  let tx = options.prepared?.transaction;
  if (tx) {
    // Strictly bind a pre-simulated transaction to THIS bundle, THIS fee payer, and THIS
    // resource-fee ceiling before reusing it — never allow a mismatched prepared envelope
    // to submit a different exit or bypass `maxResourceFeeStroops`.
    const expectedFuncXdr = buildExitHostFunction(bundle, feePayer.publicKey()).toXDR("base64");
    const op = tx.operations.length === 1 ? tx.operations[0] : undefined;
    const matchesBundle =
      op !== undefined &&
      op.type === "invokeHostFunction" &&
      op.func.toXDR("base64") === expectedFuncXdr &&
      Array.isArray(op.auth) &&
      op.auth.length === 1 &&
      op.auth[0]?.toXDR("base64") === bundle.authEntryXdr;
    const matchesFeePayer = tx.source === feePayer.publicKey();

    if (!matchesBundle || !matchesFeePayer) {
      tx = undefined;
    } else if (options.maxResourceFeeStroops !== undefined) {
      // Read the ACTUAL encoded Soroban resourceFee & envelope fee directly from the
      // Transaction XDR rather than trusting caller-supplied metadata (`minResourceFee`).
      const feeCheck = verifyEncodedTransactionFee(
        tx,
        options.maxResourceFeeStroops,
        options.fee,
      );
      if (!feeCheck.ok) {
        if (feeCheck.missingSorobanData) {
          tx = undefined;
        } else {
          return {
            status: "preflight_rejected",
            reason: feeCheck.reason,
            retryable: false,
          };
        }
      }
    }

    if (tx) {
      const acct = await server.getAccount(feePayer.publicKey());
      if ((BigInt(acct.sequenceNumber()) + 1n).toString() !== tx.sequence) {
        tx = undefined;
      }
    }
  }
  if (!tx) {
    const prep = await prepareExitTransaction(server, feePayer.publicKey(), bundle, {
      fee: options.fee,
      timeoutSeconds: options.timeoutSeconds,
      maxResourceFeeStroops: options.maxResourceFeeStroops,
    });
    if (!prep.ok) {
      return {
        status: "preflight_rejected",
        reason: prep.reason,
        contractErrorCode: prep.contractErrorCode,
        errorName: prep.errorName,
        retryable: prep.retryable,
      };
    }
    tx = prep.prepared.transaction;
  }

  // Final defense-in-depth XDR fee check across BOTH reused AND freshly simulated envelopes
  // immediately before signing, persisting, or broadcasting.
  if (options.maxResourceFeeStroops !== undefined) {
    const finalFeeCheck = verifyEncodedTransactionFee(
      tx,
      options.maxResourceFeeStroops,
      options.fee,
    );
    if (!finalFeeCheck.ok) {
      return {
        status: "preflight_rejected",
        reason: finalFeeCheck.reason,
        retryable: false,
      };
    }
  }

  tx.sign(feePayer);

  // Persist the signed envelope and hash BEFORE broadcasting so a crash or lost RPC
  // response during sendTransaction never loses the ability to recover a landed receipt.
  const txHash = bytesToHex(tx.hash());
  const envelopeXdr = tx.toXDR();
  await options.onSubmitted?.({
    txHash,
    envelopeXdr,
    feePayer: feePayer.publicKey(),
  });

  const sent = await server.sendTransaction(tx).catch(() => undefined);
  if (sent?.status === "ERROR") {
    const errText = sent.errorResult?.result.type ?? sent.status;
    return {
      status: "preflight_rejected",
      reason: `sendTransaction rejected: ${errText}`,
      retryable: true,
    };
  }

  const final = await waitForTransaction(
    server,
    txHash,
    options.pollIntervalMs ?? 1500,
    options.maxPollAttempts ?? 45,
    Number(tx.timeBounds?.maxTime ?? 0),
  );

  if (final.status === "SUCCESS") {
    const gain = final.returnValue ? BigInt(scValToNative(final.returnValue)) : 0n;
    return {
      status: "landed",
      txHash: final.txHash,
      ledger: final.ledger,
      gain,
      feePayer: feePayer.publicKey(),
      authEntryXdr: bundle.authEntryXdr,
      envelopeXdr: final.envelopeXdr,
      resultXdr: final.resultXdr,
      resultMetaXdr: final.resultMetaXdr,
    };
  }

  const events = (final.diagnosticEventsXdr ?? []).map((event) => xdr.DiagnosticEvent.fromXdr(event, "base64"));
  return {
    status: "failed_onchain",
    txHash: final.txHash,
    ledger: final.ledger,
    error: `Transaction failed on-chain at ledger ${final.ledger}`,
    contractErrorCode: originContractError(events)?.code,
    feePayer: feePayer.publicKey(),
    authEntryXdr: bundle.authEntryXdr,
    envelopeXdr: final.envelopeXdr,
    resultXdr: final.resultXdr,
    resultMetaXdr: final.resultMetaXdr,
  };
}

/**
 * Offline cryptographic & structural verification of a `SignedExitBundle`.
 * Checks root invocation fields, ExitTerms match, and Ed25519 signature over the
 * Soroban authorization HashIdPreimage (zero network calls required).
 */
export function inspectBundleOffline(bundle: SignedExitBundle): BundleInspection {
  const errors: string[] = [];
  let hasEd25519Signature = false;
  let signatureVerified = false;
  let nonce = 0n;
  let signatureExpirationLedger = 0;
  let subInvocationCount = 0;

  try {
    if (bundle.version !== 1) {
      errors.push(`Unsupported bundle version: ${String(bundle.version)} (expected 1)`);
    }
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(bundle.authEntryXdr, "base64");
    const creds = entry.credentials;
    if (creds.type !== "sorobanCredentialsAddress") {
      errors.push(`Credentials must be sorobanCredentialsAddress (got ${creds.type})`);
    } else {
      const addrCreds = creds.address;
      const credSigner = Address.fromScAddress(addrCreds.address).toString();
      if (credSigner !== bundle.signer) {
        errors.push(`Credential signer mismatch: ${credSigner} !== ${bundle.signer}`);
      }
      nonce = BigInt(addrCreds.nonce.toString());
      if (nonce.toString() !== bundle.nonce) {
        errors.push(`Nonce mismatch: ${nonce} !== ${bundle.nonce}`);
      }
      signatureExpirationLedger = addrCreds.signatureExpirationLedger;
      if (signatureExpirationLedger !== bundle.signatureExpirationLedger) {
        errors.push(
          `Expiration mismatch: ${signatureExpirationLedger} !== ${bundle.signatureExpirationLedger}`,
        );
      }

      const networkId = hash(new TextEncoder().encode(bundle.networkPassphrase));
      const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
        new xdr.HashIdPreimageSorobanAuthorization({
          networkId,
          nonce: addrCreds.nonce,
          signatureExpirationLedger,
          invocation: entry.rootInvocation,
        }),
      );
      const payloadHash = hash(preimage.toXDR());

      if (addrCreds.signature.type === "scvVec" && addrCreds.signature.vec && addrCreds.signature.vec.length > 0) {
        const firstSig = addrCreds.signature.vec[0];
        if (firstSig && firstSig.type === "scvMap" && firstSig.map) {
          let pubKeyBytes: Uint8Array | undefined;
          let sigBytes: Uint8Array | undefined;
          for (const kv of firstSig.map) {
            if (kv.key.type !== "scvSymbol") continue;
            const k = kv.key.sym.toString();
            if (k === "public_key" && kv.val.type === "scvBytes") {
              pubKeyBytes = xdrBytesToUint8Array(kv.val.bytes);
            }
            if (k === "signature" && kv.val.type === "scvBytes") {
              sigBytes = xdrBytesToUint8Array(kv.val.bytes);
            }
          }
          if (pubKeyBytes && sigBytes) {
            hasEd25519Signature = true;
            const kp = Keypair.fromPublicKey(bundle.signer);
            const expectedPub = kp.rawPublicKey();
            if (bytesToHex(pubKeyBytes) !== bytesToHex(expectedPub)) {
              errors.push("Signature public key does not match signer G-address");
            } else {
              signatureVerified = kp.verify(payloadHash, sigBytes);
              if (!signatureVerified) {
                errors.push("Ed25519 signature verification failed");
              }
            }
          }
        }
      }
      if (!hasEd25519Signature) {
        errors.push("Missing Ed25519 signature in SorobanAddressCredentials");
      }
    }

    const root = entry.rootInvocation;
    subInvocationCount = root.subInvocations.length;
    const fn = root.function;
    if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") {
      errors.push(`Root invocation must be a contract function call (got ${fn.type})`);
    } else {
      const invoke = fn.contractFn;
      const posternAddr = Address.fromScAddress(invoke.contractAddress).toString();
      if (posternAddr !== bundle.posternId) {
        errors.push(`Postern contract mismatch: ${posternAddr} !== ${bundle.posternId}`);
      }
      const fnName = invoke.functionName.toString();
      let expectedTip = 0n;
      if (bundle.relayerTip !== undefined) {
        if (!/^[0-9]+$/u.test(bundle.relayerTip) || BigInt(bundle.relayerTip) <= 0n) {
          errors.push("relayerTip must be a strictly positive integer string when present");
        } else {
          expectedTip = BigInt(bundle.relayerTip);
        }
      }
      const expectedFnName = expectedTip > 0n ? "exit_with_tip" : "exit";
      const expectedArgCount = expectedTip > 0n ? 6 : 5;
      if (fnName !== expectedFnName) {
        errors.push(`Root function must be '${expectedFnName}', got '${fnName}'`);
      }
      const args = invoke.args;
      if (args.length !== expectedArgCount) {
        errors.push(`Expected ${expectedArgCount} ${expectedFnName}() args, got ${args.length}`);
      } else {
        const [signerVal, targetVal, funcVal, targetArgsVal, termsVal, tipVal] = args;
        if (Address.fromScVal(signerVal!).toString() !== bundle.signer) {
          errors.push("exit() arg[0] signer mismatch");
        }
        if (Address.fromScVal(targetVal!).toString() !== bundle.target) {
          errors.push("exit() arg[1] target mismatch");
        }
        if (funcVal!.type !== "scvSymbol" || funcVal!.sym.toString() !== bundle.func) {
          errors.push("exit() arg[2] func mismatch");
        }
        if (targetArgsVal!.type !== "scvVec" || !targetArgsVal!.vec) {
          errors.push("exit() arg[3] target args must be ScValVec");
        } else {
          const encodedVec = targetArgsVal!.vec.map(encodeScValBase64);
          if (
            encodedVec.length !== bundle.targetArgsXdr.length ||
            encodedVec.some((v: string, idx: number) => v !== bundle.targetArgsXdr[idx])
          ) {
            errors.push("exit() arg[3] target args XDR mismatch");
          }
        }
        const decodedTerms = decodeExitTerms(termsVal!);
        if (
          decodedTerms.token !== bundle.terms.token ||
          decodedTerms.minGain.toString() !== bundle.terms.minGain ||
          (decodedTerms.cashBelow?.toString() ?? null) !== bundle.terms.cashBelow ||
          decodedTerms.codeHex !== bundle.terms.codeHex ||
          decodedTerms.validUntil !== bundle.terms.validUntil ||
          decodedTerms.ticketHex !== bundle.terms.ticketHex
        ) {
          errors.push("exit() arg[4] ExitTerms mismatch with bundle JSON");
        }
        if (expectedTip > 0n) {
          const decodedTip = BigInt(scValToNative(tipVal!));
          if (decodedTip !== expectedTip) {
            errors.push(`exit_with_tip() arg[5] relayerTip mismatch: ${decodedTip} !== ${expectedTip}`);
          }
          // Verify that the signed auth tree actually authorizes the required fixed tip transfer:
          // `token.transfer(signer, posternId, expectedTip)`.
          const hasValidTipSub = root.subInvocations.some((sub) => {
            if (sub.function.type !== "sorobanAuthorizedFunctionTypeContractFn") return false;
            const cf = sub.function.contractFn;
            if (Address.fromScAddress(cf.contractAddress).toString() !== bundle.terms.token) {
              return false;
            }
            if (cf.functionName.toString() !== "transfer" || cf.args.length !== 3) {
              return false;
            }
            const [fromVal, toVal, amtVal] = cf.args;
            try {
              return (
                Address.fromScVal(fromVal!).toString() === bundle.signer &&
                Address.fromScVal(toVal!).toString() === bundle.posternId &&
                BigInt(scValToNative(amtVal!)) === expectedTip
              );
            } catch {
              return false;
            }
          });
          if (!hasValidTipSub) {
            errors.push(
              "exit_with_tip() missing required token.transfer(signer, posternId, relayerTip) sub-invocation",
            );
          }
        }
      }
    }
  } catch (err) {
    errors.push(`Failed to decode authEntryXdr: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    valid: errors.length === 0 && signatureVerified,
    errors,
    signer: bundle.signer,
    posternId: bundle.posternId,
    target: bundle.target,
    func: bundle.func,
    nonce,
    signatureExpirationLedger,
    hasEd25519Signature,
    signatureVerified,
    subInvocationCount,
  };
}
