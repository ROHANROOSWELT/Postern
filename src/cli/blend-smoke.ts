import assert from "node:assert/strict";
import { DEMO_POSTERN_ID } from "../demo-network.js";
import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  BLEND_V2_1_TESTNET_POOL_ID,
  TESTNET_NATIVE_XLM_SAC_ID,
  BlendRequestType,
  buildBlendExit,
  encodeBlendRequest,
  readBlendPositions,
} from "../adapters/blend.js";
import {
  createTestnetServer,
  fundTestnetAccount,
  invokeContract,
  randomBytes32Hex,
  readContract,
  resolveTargetWasmHash,
  signExit,
  tryLand,
} from "../sdk/index.js";

const posternId = process.argv[2] ?? DEMO_POSTERN_ID;
const poolId = BLEND_V2_1_TESTNET_POOL_ID;
const asset = TESTNET_NATIVE_XLM_SAC_ID;
const server = createTestnetServer();
const lender = Keypair.random();
const relayer = Keypair.random();
await Promise.all([fundTestnetAccount(lender.publicKey()), fundTestnetAccount(relayer.publicKey())]);

const lenderAddress = Address.fromString(lender.publicKey()).toScVal();
const supplyArgs = [
  lenderAddress,
  lenderAddress,
  lenderAddress,
  xdr.ScVal.scvVec([
    encodeBlendRequest({ address: asset, amount: 50_000_000n, requestType: BlendRequestType.Supply }),
  ]),
];
const supply = await invokeContract(server, lender, poolId, "submit", supplyArgs);
assert.equal(supply.status, "SUCCESS", "Blend supply failed");
console.log(`Blend supply tx ${supply.txHash} at ledger ${supply.ledger}`);

const code = (await resolveTargetWasmHash(server, poolId)).wasmHashHex;
const validUntil = (await server.getLatestLedger()).sequence + 180;
const amount = 40_000_000n;
const intent = buildBlendExit({
  posternId, poolId, signer: lender.publicKey(), asset, amount, minGain: amount,
  validUntil, code, ticket: randomBytes32Hex(),
});
const bundle = await signExit(intent, lender);
const readBalance = () => readContract<bigint>(
  server, asset, "balance", [lenderAddress], relayer.publicKey(),
);
const readPosition = () => readBlendPositions(
  server, poolId, lender.publicKey(), relayer.publicKey(),
) as Promise<{ supply: Record<number, bigint> }>;
const [balanceBefore, positionBefore] = await Promise.all([readBalance(), readPosition()]);
const exit = await tryLand(server, relayer, bundle);
if (exit.status !== "landed") {
  throw new Error(`Blend exit did not land: ${JSON.stringify(exit)}`);
}
const [balanceAfter, positionAfter] = await Promise.all([readBalance(), readPosition()]);
assert.equal(exit.gain, amount);
assert.equal(balanceAfter - balanceBefore, amount);
assert.ok((positionAfter.supply[0] ?? 0n) < (positionBefore.supply[0] ?? 0n));
console.log(`Blend exit paid ${exit.gain} stroops in tx ${exit.txHash} at ledger ${exit.ledger}`);
