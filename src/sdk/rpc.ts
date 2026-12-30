import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  hash,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { bytesToHex, hexToBytes, xdrBytesToUint8Array } from "./scval.js";

export const DEFAULT_TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const TESTNET_FRIENDBOT_URL = "https://friendbot.stellar.org";

export const DEFAULT_RPC_TIMEOUT_MS = 10_000;

export function createTestnetServer(
  rpcUrl = DEFAULT_TESTNET_RPC,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): rpc.Server {
  return new rpc.Server(rpcUrl, {
    allowHttp: rpcUrl.startsWith("http://"),
    timeout: timeoutMs,
  });
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fundTestnetAccount(publicKey: string, retries = 4): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(
        `${TESTNET_FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`,
        { signal: AbortSignal.timeout(DEFAULT_RPC_TIMEOUT_MS) },
      );
      if (res.ok) {
        return;
      }
      const body = await res.text();
      if (res.status === 400 && body.includes("createAccountAlreadyExist")) {
        return;
      }
      lastErr = new Error(`Friendbot HTTP ${res.status}: ${body.slice(0, 300)}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < retries) {
      await sleep(1500 * attempt);
    }
  }
  throw lastErr;
}

export interface WaitTxResult {
  status: "SUCCESS" | "FAILED";
  txHash: string;
  ledger: number;
  envelopeXdr: string;
  resultXdr: string;
  resultMetaXdr: string;
  returnValue?: xdr.ScVal;
  diagnosticEventsXdr?: string[];
}

export async function waitForTransaction(
  server: rpc.Server,
  txHash: string,
  pollIntervalMs = 1500,
  maxAttempts = 45,
  waitUntilUnixSeconds = 0,
): Promise<WaitTxResult> {
  let lastError: unknown;
  for (
    let i = 0;
    i < maxAttempts || Date.now() < waitUntilUnixSeconds * 1000;
    i += 1
  ) {
    const res = await server.getTransaction(txHash).catch((cause: unknown) => {
      lastError = cause;
      return undefined;
    });
    if (res?.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        status: "SUCCESS",
        txHash,
        ledger: res.ledger,
        envelopeXdr: res.envelopeXdr.toXDR("base64"),
        resultXdr: res.resultXdr.toXDR("base64"),
        resultMetaXdr: res.resultMetaXdr.toXDR("base64"),
        returnValue: res.returnValue,
        diagnosticEventsXdr: res.diagnosticEventsXdr?.map((e) => e.toXDR("base64")),
      };
    }
    if (res?.status === rpc.Api.GetTransactionStatus.FAILED) {
      return {
        status: "FAILED",
        txHash,
        ledger: res.ledger,
        envelopeXdr: res.envelopeXdr.toXDR("base64"),
        resultXdr: res.resultXdr.toXDR("base64"),
        resultMetaXdr: res.resultMetaXdr.toXDR("base64"),
        diagnosticEventsXdr: res.diagnosticEventsXdr?.map((e) => e.toXDR("base64")),
      };
    }
    await sleep(pollIntervalMs);
  }
  throw new Error(`Timed out waiting for transaction ${txHash}`, { cause: lastError });
}

/**
 * Resolves the actual 32-byte Wasm hash of a Soroban contract instance via RPC,
 * including Protocol 28+ CAP-85 external executable references.
 */
export async function resolveTargetWasmHash(
  server: rpc.Server,
  contractId: string,
): Promise<{
  wasmHashHex: string;
  isExternalRef: boolean;
  externalRef?: { owner: string; tag: string };
}> {
  const instanceKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

  const response = await server.getLedgerEntries(instanceKey);
  const entry = response.entries?.[0];
  if (!entry || entry.val.type !== "contractData") {
    throw new Error(`Contract instance not found on ledger: ${contractId}`);
  }

  const val = entry.val.contractData.val;
  if (val.type !== "scvContractInstance") {
    throw new Error(`Unexpected ledger entry val type for instance: ${val.type}`);
  }
  const executable = val.instance.executable;

  if (executable.type === "contractExecutableWasm") {
    return {
      wasmHashHex: bytesToHex(xdrBytesToUint8Array(executable.wasmHash)),
      isExternalRef: false,
    };
  }

  if (executable.type === "contractExecutableExternalRef") {
    const ownerScAddr = executable.externalRef.executableOwner;
    const owner = Address.fromScAddress(ownerScAddr).toString();
    const tagStr = executable.externalRef.tag.toString();

    const refKey = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: ownerScAddr,
        key: xdr.ScVal.scvExecutableTag(tagStr),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    const refRes = await server.getLedgerEntries(refKey);
    const refEntry = refRes.entries?.[0];
    if (!refEntry || refEntry.val.type !== "contractData") {
      throw new Error(`CAP-85 external reference entry not found (owner=${owner}, tag=${tagStr})`);
    }
    const refVal = refEntry.val.contractData.val;
    if (refVal.type !== "scvBytes") {
      throw new Error(`CAP-85 external reference value is not ScValBytes (got ${refVal.type})`);
    }
    return {
      wasmHashHex: bytesToHex(xdrBytesToUint8Array(refVal.bytes)),
      isExternalRef: true,
      externalRef: { owner, tag: tagStr },
    };
  }

  throw new Error(
    `Target ${contractId} is not a Wasm contract (executable type: ${executable.type})`,
  );
}

export async function uploadWasm(
  server: rpc.Server,
  signer: Keypair,
  wasmBytes: Uint8Array,
  networkPassphrase: string = Networks.TESTNET,
): Promise<{
  wasmHashHex: string;
  txHash: string | null;
  ledger: number | null;
  alreadyUploaded: boolean;
}> {
  const expectedHash = hash(wasmBytes);
  const wasmHashHex = bytesToHex(expectedHash);

  const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: expectedHash }));
  const existing = await server.getLedgerEntries(codeKey);
  if (existing.entries && existing.entries.length > 0) {
    return { wasmHashHex, txHash: null, ledger: null, alreadyUploaded: true };
  }

  const account = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm: wasmBytes }))
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`uploadContractWasm simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(signer);

  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`uploadContractWasm sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const res = await waitForTransaction(server, sent.hash);
  if (res.status !== "SUCCESS") {
    throw new Error(`uploadContractWasm failed on-chain: ${res.txHash}`);
  }
  return { wasmHashHex, txHash: res.txHash, ledger: res.ledger, alreadyUploaded: false };
}

export async function deployContract(
  server: rpc.Server,
  deployer: Keypair,
  wasmHashHex: string,
  constructorArgs: xdr.ScVal[] = [],
  options?: { salt?: Uint8Array; networkPassphrase?: string },
): Promise<{ contractId: string; txHash: string; ledger: number }> {
  const networkPassphrase = options?.networkPassphrase ?? Networks.TESTNET;
  const salt = options?.salt ?? globalThis.crypto.getRandomValues(new Uint8Array(32));
  const account = await server.getAccount(deployer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase,
  })
    .addOperation(
      Operation.createCustomContract({
        address: Address.fromString(deployer.publicKey()),
        wasmHash: hexToBytes(wasmHashHex),
        salt,
        constructorArgs,
      }),
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`deployContract simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(deployer);

  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`deployContract sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const res = await waitForTransaction(server, sent.hash);
  if (res.status !== "SUCCESS" || !res.returnValue) {
    throw new Error(`deployContract failed on-chain: ${res.txHash}`);
  }
  const contractId = Address.fromScVal(res.returnValue).toString();
  return { contractId, txHash: res.txHash, ledger: res.ledger };
}

export async function invokeContract(
  server: rpc.Server,
  signer: Keypair,
  contractId: string,
  func: string,
  args: xdr.ScVal[],
  networkPassphrase: string = Networks.TESTNET,
): Promise<WaitTxResult & { nativeReturn?: unknown }> {
  const account = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase,
  })
    .addOperation(contract.call(func, ...args))
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`invoke ${func} simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(signer);

  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`invoke ${func} sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const res = await waitForTransaction(server, sent.hash);
  return {
    ...res,
    nativeReturn: res.returnValue ? scValToNative(res.returnValue) : undefined,
  };
}

export async function readContract<T = unknown>(
  server: rpc.Server,
  contractId: string,
  func: string,
  args: xdr.ScVal[],
  sourcePublicKey: string,
  networkPassphrase: string = Networks.TESTNET,
): Promise<T> {
  // Simulation ignores the sequence number, so reads do not need to look the account up.
  const account = new Account(sourcePublicKey, "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(contract.call(func, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    const errMsg = rpc.Api.isSimulationError(sim) ? sim.error : "missing simulation result";
    throw new Error(`read ${func} failed: ${errMsg}`);
  }
  return scValToNative(sim.result.retval) as T;
}

export async function extendContractTtl(
  server: rpc.Server,
  payer: Keypair,
  contractId: string,
  extendToLedgers: number,
  networkPassphrase: string = Networks.TESTNET,
): Promise<{ txHash: string; ledger: number }> {
  const instanceKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const entryRes = await server.getLedgerEntries(instanceKey);
  const entry = entryRes.entries?.[0];
  if (!entry || entry.val.type !== "contractData" || entry.val.contractData.val.type !== "scvContractInstance") {
    throw new Error(`Contract instance not found: ${contractId}`);
  }

  const readOnlyKeys: xdr.LedgerKey[] = [instanceKey];
  const exec = entry.val.contractData.val.instance.executable;
  if (exec.type === "contractExecutableWasm") {
    readOnlyKeys.push(
      xdr.LedgerKey.contractCode(
        new xdr.LedgerKeyContractCode({ hash: xdrBytesToUint8Array(exec.wasmHash) }),
      ),
    );
  }

  const account = await server.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase,
  })
    .addOperation(Operation.extendFootprintTtl({ extendTo: extendToLedgers }))
    .setSorobanData(
      new xdr.SorobanTransactionData({
        ext: xdr.SorobanTransactionDataExt.v0(),
        resources: new xdr.SorobanResources({
          footprint: new xdr.LedgerFootprint({
            readOnly: readOnlyKeys,
            readWrite: [],
          }),
          instructions: 0,
          diskReadBytes: 0,
          writeBytes: 0,
        }),
        resourceFee: xdr.Int64.fromString("0"),
      }),
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`extendContractTtl simulation failed: ${sim.error}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(payer);

  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`extendContractTtl sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const res = await waitForTransaction(server, sent.hash);
  if (res.status !== "SUCCESS") {
    throw new Error(`extendContractTtl failed on-chain: ${res.txHash}`);
  }
  return { txHash: res.txHash, ledger: res.ledger };
}
