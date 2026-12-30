// Public Stellar Testnet deployment. The browser accepts overrides after a reset.
import deployment from "../evidence/testnet-deployment.json";

export const DEMO_POSTERN_ID = deployment.posternId;
export const DEMO_POOL_ID = deployment.poolId;
export const DEMO_POOL_WASM_HASH = deployment.poolWasmHash;
export const DEMO_TOKEN_ID = deployment.tokenId;
/** Uploaded Wasm of contracts/drill-oracle, the test-only price feed for the poisoned-price drill. */
export const DRILL_ORACLE_WASM_HASH =
  "67dc953952df001fe6c1127c37b53fed7d81a426287d9dbba143820fabdc424f";
