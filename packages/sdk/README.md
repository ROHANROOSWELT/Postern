# `@postern/sdk`

TypeScript / JavaScript SDK for **Postern** — immutable, adminless, pre-signed lending exits on **Stellar Soroban (Protocol 30)**.

Sign a withdrawal **once** offline with a hard on-chain payout floor (`minGain`), optional Early-mode pool cash trigger (`cashBelow`), and CAP-85 pinned target Wasm hash. Any unrelated fee payer or hosted relayer can land it when your conditions are met—funds always settle directly to the lender's Stellar account.

- **Live Testnet Web App:** https://postern-phi.vercel.app
- **Live Testnet Contract (byte-for-byte verified):** `CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ`
- **Public Cloud Relayer:** `https://postern-phi.vercel.app/api/relayer`
- **GitHub Repository:** https://github.com/ROHANROOSWELT/Postern

---

## Install

> **Prerequisites & zero-advisory `npm audit` setup (before installing):**
> - **Node.js `>=22.12.0`** (matches `@stellar/stellar-sdk` `>=17.4.0` peer dependency) or modern browsers (including Freighter / SEP-43 wallet signing callbacks).
> - Upstream `@stellar/stellar-sdk@17.5.0` currently resolves `axios@1.20.0`. For a clean `npm audit` on fresh installs, add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to your consumer `package.json` **before** running `npm install`.

Install directly from GitHub Releases (no registry login required):

```bash
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.2.1/postern-sdk-0.2.1.tgz @stellar/stellar-sdk
```

> **Security note (`npm audit`):** Upstream `@stellar/stellar-sdk@17.5.0` currently pins `axios@1.20.0`. Add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to your project's `package.json` before `npm install` so `npm audit --omit=dev` reports **0 vulnerabilities**.

---

## Quick Start (High-Level `PosternClient`)

> **Prerequisite:** Your `lender` Testnet account must be funded (e.g. via Friendbot) and hold an existing supply deposit of at least `100 PUSD` in the target fixture pool (or supply XLM/USDC into Blend v2.1 and use `buildBlendExit`). To run a zero-setup self-funded end-to-end demo instead, run `npm run demo` from the repo.

```ts
import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  PosternClient,
  randomBytes32Hex,
} from "@postern/sdk";

const client = new PosternClient(); // Defaults to Stellar Testnet + live Postern contract + Cloud Relayer
const lender = Keypair.fromSecret(process.env.LENDER_SECRET!); // Or pass a Freighter SigningCallback!

const poolId = "CC3E7V56CKLDI7IZO73RTAHF6LT6EUFZT5IXEPAF25RYKSRU35NY35HO"; // Deployed Testnet demo pool (allowlisted on Cloud Relayer)
const tokenId = "CDPJUBNSTHQOGMIINODN6YVZWOW24U35SCYUGWVCXKM6DPATF6N3KFPQ"; // Testnet demo PUSD token (use buildBlendExit for Blend v2.1 XLM/USDC)

// 1. Resolve the pool's exact executable Wasm hash (CAP-85 safe) and current ledger
const [{ wasmHashHex: code }, ledger] = await Promise.all([
  client.resolveTargetWasmHash(poolId),
  client.getLatestLedger(),
]);

// 2. Build & sign a pre-signed exit 100% offline (zero custody)
const built = client.buildExit({
  signer: lender.publicKey(),
  target: poolId,
  func: "withdraw",
  args: [
    Address.fromString(lender.publicKey()).toScVal(),
    nativeToScVal(100_0000000n, { type: "i128" }), // 100 PUSD
  ],
  terms: {
    token: tokenId,
    minGain: 99_0000000n, // Hard on-chain floor: revert if < 99 PUSD received
    cashBelow: null,      // Wait mode (set e.g. 120_0000000n for Early-exit bank-run mode)
    code,
    validUntil: ledger + DEFAULT_EXIT_EXPIRY_LEDGERS, // 17,280 ledgers (~24h)
    ticket: randomBytes32Hex(),
  },
});

const bundle = await client.signExit(built, lender);

// 3. Verify signature & terms 100% offline
const check = client.inspectBundleOffline(bundle);
if (!check.valid) throw new Error(check.errors.join("; "));

// 4a. Hand off to the hosted Postern Cloud Relayer (unrelated fee payer)
const relayed = await client.submitToRelayer(bundle);
console.log("Relayer status:", relayed.state, relayed.txHash);

// 4b. OR land directly on-chain from any unrelated fee payer keypair
// const result = await client.tryLand(feePayerKeypair, bundle);
```

---

## Protocol Adapters (`@postern/sdk/adapters`)

Pre-built offline authorization tree builders for unmodified Stellar DeFi protocols:

- **Blend v2.1 (`buildBlendExit`, `BlendRequestType`, `BLEND_V2_1_TESTNET_POOL_ID`):**
  ```ts
  import { buildBlendExit, BlendRequestType, BLEND_V2_1_TESTNET_POOL_ID, TESTNET_NATIVE_XLM_SAC_ID } from "@postern/sdk/adapters";

  const built = buildBlendExit({
    posternId: client.posternId,
    poolId: BLEND_V2_1_TESTNET_POOL_ID,
    signer: lender.publicKey(),
    asset: TESTNET_NATIVE_XLM_SAC_ID,
    amount: 500_0000000n,
    minGain: 495_0000000n,
    requestType: BlendRequestType.WithdrawCollateral,
    code: blendWasmHash,
    validUntil: ledger + DEFAULT_EXIT_EXPIRY_LEDGERS, // 17,280 ledgers (~24h)
    ticket: randomBytes32Hex(),
  });
  ```
- **SEP-56 Tokenized Vaults (`buildSep56WithdrawExit`, `buildSep56RedeemExit`):** works out of the box with OpenZeppelin Stellar SEP-56 vaults and DeFindex-style vaults.

---

## Autonomous Ledger Watcher (`@postern/sdk/watcher`)

Run your own self-hosted ledger-close watcher with safe retries, Early-mode cash prechecks, and failure caps:

```ts
import { PosternLedgerWatcher } from "@postern/sdk/watcher";

const watcher = new PosternLedgerWatcher({
  server: client.server,
  feePayer,
  onEvent: (ev) => console.log(`[ledger ${ev.ledger}] ${ev.status}: ${ev.message}`),
});

watcher.addBundle(bundle);
await watcher.start();
```

### Hold an exit until the pool shows danger

To hold an exit until the pool shows danger, send `{ ...bundle, holdUntil: "pool-danger" }`. This is newer than the v0.2.1 release, so build it from this repository. Send it only to a relayer that supports it: an older one ignores the field and sends the exit at once.

```ts
import { PoolDangerMonitor, PosternLedgerWatcher, createRpcPoolDangerReader } from "@postern/sdk/watcher";

const watcher = new PosternLedgerWatcher({
  server: client.server,
  feePayer,
  dangerMonitor: new PoolDangerMonitor(
    createRpcPoolDangerReader(client.server, feePayer.publicKey(), Networks.TESTNET),
  ),
});
watcher.addBundle({ ...bundle, holdUntil: "pool-danger" });
```

The trigger runs off-chain, in the relayer or in `npm run watch`. The contract does not check it. Anyone holding your signed exit could send it early, but only to you and only above your minimum.

---

## Subpath Exports

| Entrypoint | Exports |
| :--- | :--- |
| `@postern/sdk` | `PosternClient`, `PosternRelayerClient`, `buildExit`, `signExit`, `tryLand`, `cancelExit`, `inspectBundleOffline`, `resolveTargetWasmHash`, adapters, watcher, constants |
| `@postern/sdk/adapters` | Blend v2.1, OpenZeppelin SEP-56, and Fixture offline exit builders |
| `@postern/sdk/watcher` | `PosternLedgerWatcher` ledger-close polling engine, `PoolDangerMonitor` trigger |

---

## License

MIT
