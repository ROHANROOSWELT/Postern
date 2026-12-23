import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  DEFAULT_TESTNET_RPC,
  createTestnetServer,
  deployContract,
  extendContractTtl,
  fundTestnetAccount,
  invokeContract,
  readContract,
  resolveTargetWasmHash,
  uploadWasm,
} from "../sdk/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const WASM_DIR = path.join(ROOT_DIR, "target/wasm32v1-none/release");
const DEPLOYMENT_PATH = path.join(ROOT_DIR, "evidence/testnet-deployment.json");

interface DeploymentRecord {
  network: "testnet";
  rpcUrl: string;
  updatedAt: string;
  posternId: string;
  posternWasmHash: string;
  tokenId: string;
  tokenWasmHash: string;
  poolId: string;
  poolWasmHash: string;
}

async function loadDeployment(): Promise<DeploymentRecord> {
  return JSON.parse(await readFile(DEPLOYMENT_PATH, "utf8")) as DeploymentRecord;
}

async function cmdDeploy(redeployPoolOnly: boolean) {
  const rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  const server = createTestnetServer(rpcUrl);

  const deployer = process.env.DEPLOYER_SECRET
    ? Keypair.fromSecret(process.env.DEPLOYER_SECRET)
    : Keypair.random();
  console.log(`[fixture] Using disposable Testnet deployer: ${deployer.publicKey()}`);
  await fundTestnetAccount(deployer.publicKey());

  const [posternWasm, tokenWasm, poolWasm] = await Promise.all([
    readFile(path.join(WASM_DIR, "postern.wasm")),
    readFile(path.join(WASM_DIR, "test_token.wasm")),
    readFile(path.join(WASM_DIR, "lending_fixture.wasm")),
  ]);

  let record: DeploymentRecord;
  if (redeployPoolOnly) {
    const existing = await loadDeployment();
    const poolUpload = await uploadWasm(server, deployer, poolWasm);
    const poolDeploy = await deployContract(server, deployer, poolUpload.wasmHashHex, [
      Address.fromString(existing.tokenId).toScVal(),
      Address.fromString(deployer.publicKey()).toScVal(),
    ]);
    record = {
      ...existing,
      rpcUrl,
      updatedAt: new Date().toISOString(),
      poolId: poolDeploy.contractId,
      poolWasmHash: poolUpload.wasmHashHex,
    };
    console.log(
      `[fixture] Redeployed LendingFixture: ${poolDeploy.contractId} (wasm=${poolUpload.wasmHashHex}, tx=${poolDeploy.txHash})`,
    );
  } else {
    // Each upload can submit a transaction from the same source account.
    const posternUpload = await uploadWasm(server, deployer, posternWasm);
    const tokenUpload = await uploadWasm(server, deployer, tokenWasm);
    const poolUpload = await uploadWasm(server, deployer, poolWasm);
    const posternDeploy = await deployContract(server, deployer, posternUpload.wasmHashHex, []);
    const tokenDeploy = await deployContract(server, deployer, tokenUpload.wasmHashHex, [
      Address.fromString(deployer.publicKey()).toScVal(),
      xdr.ScVal.scvU32(7),
      xdr.ScVal.scvString("Postern Test USD"),
      xdr.ScVal.scvString("PUSD"),
    ]);
    const poolDeploy = await deployContract(server, deployer, poolUpload.wasmHashHex, [
      Address.fromString(tokenDeploy.contractId).toScVal(),
      Address.fromString(deployer.publicKey()).toScVal(),
    ]);
    record = {
      network: "testnet",
      rpcUrl,
      updatedAt: new Date().toISOString(),
      posternId: posternDeploy.contractId,
      posternWasmHash: posternUpload.wasmHashHex,
      tokenId: tokenDeploy.contractId,
      tokenWasmHash: tokenUpload.wasmHashHex,
      poolId: poolDeploy.contractId,
      poolWasmHash: poolUpload.wasmHashHex,
    };
    console.log(
      `[fixture] Deployed fresh Testnet stack:\n` +
        `  Postern:        ${record.posternId} (wasm=${record.posternWasmHash})\n` +
        `  TestToken:      ${record.tokenId} (wasm=${record.tokenWasmHash})\n` +
        `  LendingFixture: ${record.poolId} (wasm=${record.poolWasmHash})`,
    );
  }

  await mkdir(path.dirname(DEPLOYMENT_PATH), { recursive: true });
  await writeFile(DEPLOYMENT_PATH, JSON.stringify(record, null, 2) + "\n", "utf8");
  console.log(`[fixture] Saved public deployment manifest to ${path.relative(ROOT_DIR, DEPLOYMENT_PATH)}`);
}

async function cmdExtendTtl(extendToLedgers: number) {
  const rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  const server = createTestnetServer(rpcUrl);
  const record = await loadDeployment();

  const payer = process.env.PAYER_SECRET
    ? Keypair.fromSecret(process.env.PAYER_SECRET)
    : Keypair.random();
  await fundTestnetAccount(payer.publicKey());

  for (const [label, id] of [
    ["postern", record.posternId],
    ["testToken", record.tokenId],
    ["lendingFixture", record.poolId],
  ] as const) {
    const res = await extendContractTtl(server, payer, id, extendToLedgers);
    console.log(
      `[fixture] Extended TTL for ${label} (${id}) to ${extendToLedgers} ledgers: tx=${res.txHash} (ledger ${res.ledger})`,
    );
  }
}

async function cmdStatus() {
  const rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  const server = createTestnetServer(rpcUrl);
  const record = await loadDeployment();
  const latest = await server.getLatestLedger();
  const [posternExec, poolExec] = await Promise.all([
    resolveTargetWasmHash(server, record.posternId),
    resolveTargetWasmHash(server, record.poolId),
  ]);

  const reader = Keypair.random();
  await fundTestnetAccount(reader.publicKey());
  const [cash, totalDeposits, totalBorrowed] = await Promise.all([
    readContract<bigint>(server, record.poolId, "cash", [], reader.publicKey()),
    readContract<bigint>(server, record.poolId, "total_deposits", [], reader.publicKey()),
    readContract<bigint>(server, record.poolId, "total_borrowed", [], reader.publicKey()),
  ]);

  console.log(
    JSON.stringify(
      {
        latestLedger: latest.sequence,
        posternId: record.posternId,
        posternWasmHash: posternExec.wasmHashHex,
        poolId: record.poolId,
        poolWasmHash: poolExec.wasmHashHex,
        poolIsExternalRef: poolExec.isExternalRef,
        poolCash: BigInt(cash).toString(),
        totalDeposits: BigInt(totalDeposits).toString(),
        totalBorrowed: BigInt(totalBorrowed).toString(),
      },
      null,
      2,
    ),
  );
}

async function cmdSeed(amountStroops: bigint) {
  const rpcUrl = process.env.STELLAR_RPC_URL ?? DEFAULT_TESTNET_RPC;
  const server = createTestnetServer(rpcUrl);
  const record = await loadDeployment();
  const adminSecret = process.env.DEPLOYER_SECRET;
  const lenderSecret = process.env.LENDER_SECRET;
  if (!adminSecret || !lenderSecret) {
    throw new Error("seed requires DEPLOYER_SECRET and LENDER_SECRET env vars (testnet only)");
  }
  const admin = Keypair.fromSecret(adminSecret);
  const lender = Keypair.fromSecret(lenderSecret);
  const mintRes = await invokeContract(server, admin, record.tokenId, "mint", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
  const depRes = await invokeContract(server, lender, record.poolId, "deposit", [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ]);
  console.log(
    `[fixture] Seeded ${amountStroops} to ${lender.publicKey()}: mintTx=${mintRes.txHash}, depositTx=${depRes.txHash}`,
  );
}

async function main() {
  const [cmd = "status", arg1] = process.argv.slice(2);
  switch (cmd) {
    case "deploy":
      await cmdDeploy(false);
      break;
    case "redeploy":
      await cmdDeploy(true);
      break;
    case "ttl":
      await cmdExtendTtl(Number(arg1 ?? "500000"));
      break;
    case "status":
      await cmdStatus();
      break;
    case "seed":
      await cmdSeed(BigInt(arg1 ?? "10000000000"));
      break;
    default:
      console.error(
        "Usage: npm run fixture -- <deploy|redeploy|ttl [ledgers]|status|seed [amount]>",
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("[fixture] FAILED:", err);
  process.exit(1);
});
