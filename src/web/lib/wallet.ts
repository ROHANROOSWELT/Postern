import {
  Address,
  Contract,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  type SigningCallback,
  type xdr,
} from "@stellar/stellar-sdk";
import {
  getAddress,
  getNetworkDetails,
  isAllowed,
  isConnected,
  requestAccess,
  signAuthEntry,
  signTransaction,
} from "@stellar/freighter-api";
import { hexToBytes } from "../../sdk/scval.js";
import { waitForTransaction, type WaitTxResult } from "../../sdk/rpc.js";
import {
  isTicketCancelled,
  isTicketUsed,
  prepareExitTransaction,
} from "../../sdk/postern.js";
import type { SignedExitBundle } from "../../sdk/types.js";

export const TESTNET_PASSPHRASE = Networks.TESTNET;
export const HORIZON_TESTNET_URL = "https://horizon-testnet.stellar.org";

export interface ConnectedWallet {
  provider: "freighter";
  address: string;
  network: string;
  networkPassphrase: string;
  isTestnet: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return fallback;
}

function isTestnetNetwork(network: string, passphrase: string): boolean {
  return (
    passphrase === TESTNET_PASSPHRASE ||
    network.toUpperCase() === "TESTNET"
  );
}

async function assertFreighterTestnet(): Promise<void> {
  const net = await getNetworkDetails();
  if (!isTestnetNetwork(net.network || "", net.networkPassphrase || "")) {
    throw new Error(
      "Freighter is not on Stellar Testnet. Switch Freighter network to Testnet and retry.",
    );
  }
}

export async function detectFreighter(): Promise<boolean> {
  try {
    const res = await isConnected();
    return Boolean(res.isConnected);
  } catch {
    return false;
  }
}

export async function restoreFreighterConnection(): Promise<ConnectedWallet | null> {
  try {
    const conn = await isConnected();
    if (!conn.isConnected) return null;
    const allowed = await isAllowed();
    if (!allowed.isAllowed) return null;

    const [addrRes, netRes] = await Promise.all([
      getAddress(),
      getNetworkDetails(),
    ]);
    if (addrRes.error || !addrRes.address) return null;

    const network = netRes.network || "UNKNOWN";
    const networkPassphrase = netRes.networkPassphrase || "";
    return {
      provider: "freighter",
      address: addrRes.address,
      network,
      networkPassphrase,
      isTestnet: isTestnetNetwork(network, networkPassphrase),
    };
  } catch {
    return null;
  }
}

export async function connectFreighter(): Promise<ConnectedWallet> {
  const conn = await isConnected();
  if (!conn.isConnected) {
    throw new Error(
      "Freighter extension not detected. Install Freighter from freighter.app.",
    );
  }

  const access = await requestAccess();
  if (access.error) {
    throw new Error(errorMessage(access.error, "Freighter access was denied."));
  }
  if (!access.address) {
    throw new Error(
      "Freighter returned no public address. Unlock Freighter and retry.",
    );
  }

  const net = await getNetworkDetails();
  if (net.error) {
    throw new Error(errorMessage(net.error, "Could not read Freighter network."));
  }

  const network = net.network || "UNKNOWN";
  const networkPassphrase = net.networkPassphrase || "";
  return {
    provider: "freighter",
    address: access.address,
    network,
    networkPassphrase,
    isTestnet: isTestnetNetwork(network, networkPassphrase),
  };
}

export async function fetchTestnetXlmBalance(
  address: string,
): Promise<number | null> {
  try {
    const res = await fetch(
      `${HORIZON_TESTNET_URL}/accounts/${encodeURIComponent(address)}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const data = (await res.json()) as {
      balances?: Array<{ asset_type?: string; balance?: string }>;
    };
    const native = data.balances?.find((b) => b.asset_type === "native");
    if (!native?.balance) return 0;
    const parsed = Number(native.balance);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return null;
  }
}

function decodeSignatureBytes(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (
    typeof raw === "object" &&
    raw !== null &&
    "data" in raw &&
    Array.isArray((raw as { data: unknown }).data)
  ) {
    return Uint8Array.from((raw as { data: number[] }).data);
  }
  if (typeof raw === "string") {
    const binary = window.atob(raw.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  throw new Error("Freighter returned an unsupported signature format.");
}

export function createFreighterAuthSigner(address: string): SigningCallback {
  return async (preimage) => {
    await assertFreighterTestnet();
    const res = await signAuthEntry(preimage.toXDR("base64"), {
      networkPassphrase: TESTNET_PASSPHRASE,
      address,
    });
    if (res.error) {
      throw new Error(
        errorMessage(res.error, "Freighter rejected the authorization signature."),
      );
    }
    if (!res.signedAuthEntry) {
      throw new Error("Freighter returned an empty authorization signature.");
    }
    return {
      signature: decodeSignatureBytes(res.signedAuthEntry),
      publicKey: res.signerAddress || address,
    };
  };
}

async function signAndSubmitAssembledTx(
  server: rpc.Server,
  walletAddress: string,
  assembledXdr: string,
): Promise<WaitTxResult> {
  await assertFreighterTestnet();
  const signed = await signTransaction(assembledXdr, {
    networkPassphrase: TESTNET_PASSPHRASE,
    address: walletAddress,
  });
  if (signed.error) {
    throw new Error(
      errorMessage(signed.error, "Freighter rejected the transaction signature."),
    );
  }
  if (!signed.signedTxXdr) {
    throw new Error("Freighter returned an empty signed transaction.");
  }

  const parsedTx = TransactionBuilder.fromXDR(
    signed.signedTxXdr,
    TESTNET_PASSPHRASE,
  );
  const sent = await server.sendTransaction(parsedTx);
  if (sent.status === "ERROR") {
    throw new Error(
      `sendTransaction failed: ${JSON.stringify(sent.errorResult)}`,
    );
  }
  return waitForTransaction(server, sent.hash);
}

/**
 * Deploys a fresh Soroban contract instance on Stellar Testnet signed 100% by Freighter.
 */
export async function deployContractWithFreighter(
  server: rpc.Server,
  walletAddress: string,
  wasmHashHex: string,
  constructorArgs: xdr.ScVal[],
): Promise<{ contractId: string; txHash: string; ledger: number }> {
  await assertFreighterTestnet();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const account = await server.getAccount(walletAddress);

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      Operation.createCustomContract({
        address: Address.fromString(walletAddress),
        wasmHash: hexToBytes(wasmHashHex),
        salt,
        constructorArgs,
      }),
    )
    .setTimeout(120)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`Contract deploy simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  const res = await signAndSubmitAssembledTx(
    server,
    walletAddress,
    assembled.toXDR(),
  );
  if (res.status !== "SUCCESS" || !res.returnValue) {
    throw new Error(`Contract deploy failed on-chain (${res.txHash}).`);
  }
  const contractId = Address.fromScVal(res.returnValue).toString();
  return { contractId, txHash: res.txHash, ledger: res.ledger };
}

/**
 * Invokes any Soroban contract method on Stellar Testnet signed 100% by Freighter.
 */
export async function invokeContractWithFreighter(
  server: rpc.Server,
  walletAddress: string,
  contractId: string,
  func: string,
  args: xdr.ScVal[],
): Promise<WaitTxResult & { nativeReturn?: unknown }> {
  await assertFreighterTestnet();
  const account = await server.getAccount(walletAddress);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call(func, ...args))
    .setTimeout(120)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`Simulation failed for ${func}: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  const res = await signAndSubmitAssembledTx(
    server,
    walletAddress,
    assembled.toXDR(),
  );
  return {
    ...res,
    nativeReturn: res.returnValue ? scValToNative(res.returnValue) : undefined,
  };
}

/**
 * Preflights and submits a signed Postern exit bundle on Stellar Testnet
 * with Freighter paying fees while preserving the byte-identical `authEntryXdr`.
 */
export async function submitExitWithFreighter(
  server: rpc.Server,
  walletAddress: string,
  bundle: SignedExitBundle,
): Promise<
  | { status: "landed"; txHash: string; ledger: number; gain: bigint }
  | { status: "cancelled" | "expired" | "already_used"; reason: string }
  | { status: "preflight_rejected"; reason: string; retryable: boolean }
  | { status: "failed_onchain"; txHash: string; reason: string }
> {
  await assertFreighterTestnet();
  const latest = (await server.getLatestLedger()).sequence;
  if (latest > bundle.terms.validUntil) {
    return {
      status: "expired",
      reason: `Expired at ledger ${bundle.terms.validUntil} (current #${latest}).`,
    };
  }

  const [cancelled, used] = await Promise.all([
    isTicketCancelled(
      server,
      bundle.posternId,
      bundle.signer,
      bundle.terms.ticketHex,
      walletAddress,
      bundle.networkPassphrase,
    ),
    isTicketUsed(
      server,
      bundle.posternId,
      bundle.signer,
      bundle.terms.ticketHex,
      walletAddress,
      bundle.networkPassphrase,
    ),
  ]);
  if (cancelled) {
    return { status: "cancelled", reason: "Ticket was durably cancelled on-chain." };
  }
  if (used) {
    return { status: "already_used", reason: "Ticket was already executed on-chain." };
  }

  const prep = await prepareExitTransaction(server, walletAddress, bundle, {
    timeoutSeconds: 120,
  });
  if (!prep.ok) {
    return {
      status: "preflight_rejected",
      reason: prep.errorName
        ? `Postern #${prep.contractErrorCode} (${prep.errorName}): ${prep.reason}`
        : prep.reason,
      retryable: prep.retryable,
    };
  }

  const res = await signAndSubmitAssembledTx(
    server,
    walletAddress,
    prep.prepared.transaction.toXDR(),
  );
  if (res.status !== "SUCCESS") {
    return {
      status: "failed_onchain",
      txHash: res.txHash,
      reason: `On-chain execution failed (${res.txHash}).`,
    };
  }
  const gain = res.returnValue ? BigInt(scValToNative(res.returnValue)) : 0n;
  return { status: "landed", txHash: res.txHash, ledger: res.ledger, gain };
}
