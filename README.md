# Postern

Sign a lending exit once. Any submitter can land it when the pool meets your terms, and the payout goes directly to your Stellar account.

- **Wait.** Sign while the pool is empty. Your exit can land when the pool can pay the minimum.
- **Early.** Sign before a cash shortage. Your exit can land when pool cash falls below your trigger and the payout still meets your minimum.

An ordinary Stellar account signs the Postern call and the nested pool withdrawal. The authorization binds the exact call, payout asset, minimum gain, optional cash trigger, target Wasm hash, expiry ledger, and cancellation ticket. A failed withdrawal rolls back atomically and leaves the authorization available for retry. The contract has no admin, upgrade path, custody, or lending-pool allowance.

## Run it

Use Node.js 24+, Rust with the `wasm32v1-none` target, and Stellar CLI 30.1.0 or newer on `PATH`.

```sh
rustup target add wasm32v1-none
npm ci
npm run demo
```

The demo builds missing Wasm artifacts, deploys to public Stellar Testnet from disposable accounts, and prints transaction hashes. It first preflights an exit while the pool is liquid, then drops liquidity before sending the prepared transaction. After the included failure, another account submits the same authorization and pays the lender. It also checks replay, cancellation, and Early mode, and compares Postern with a plain pre-signed withdrawal after the same 400 PUSD write-off. Testnet RPC and Friendbot are required. A run refreshes the files under `evidence/`.

| Command | What it does |
| --- | --- |
| `npm run verify` | Check the saved authorization, transaction XDR, payout receipt, and companion evidence offline. |
| `npm run dev:web` | Start the browser demo. Keys exist for the lifetime of the page, and signed exits can be downloaded. |
| `npm run blend:smoke` | Supply 5 testnet XLM to the existing Blend V2 pool, then exit 4 XLM using the adapter and a separate fee payer. |
| `npm run watch -- evidence/signed-exit-bundle.json --once` | Check one signed bundle. Omit `--once` to watch ledger closes. The checked-in sample already landed. |
| `npm run fixture -- status` | Inspect the latest deployment record. |
| `npm run build:contracts && npm run fixture -- deploy` | Recreate the testnet stack after a reset. |

In the browser, **Create demo position** sets up an empty pool. For Wait, **Sign exit** and then **Repay pool**. For Early, repay first, select **Exit early**, sign, and click **Borrow from pool** to cross the default threshold. To use a new deployment after a reset, supply `?postern=<id>&poolWasm=<hash>` to the browser demo. The deployment command prints both values.

For a short judging walkthrough, see [Judge demo](docs/judge-demo.md).

## Verified testnet deployment

Postern is deployed at `CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`. Its Wasm hash is `bafe36ffccf61e5f4c2227916231125f757b0f79eb22fbdf0dc49bd1d87300f6`. This deployment is for the controlled demo, which uses its own lending pool and test token (PUSD). The independent Blend, SEP-56, CAP-85, and browser handoff proofs include earlier Postern deployments.

| Check | Observed result |
| --- | --- |
| Payout below the signed floor | Included and failed at ledger 6406644. Deposit, asset balance, and cash figures stayed the same. [Transaction](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) |
| Same authorization, different submitter | Paid 1,000 PUSD at ledger 6406649 after repayment. [Transaction](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| Cancellation and replay | A cancelled exit failed preflight. A used authorization and a fresh nonce for the same ticket also failed preflight. [Cancellation transaction](https://stellar.expert/explorer/testnet/tx/ad1021e7b1497574d617d7503d5323ec0ee5730b16b60a2ebc0196c45d4cff6b) |
| Early mode | Rejected at 1,500 PUSD cash against a 1,000 PUSD trigger. Paid 500 PUSD when cash fell to 900. [Transaction](https://stellar.expert/explorer/testnet/tx/96d194b389f75aeb6e631026e07d31303d7665829076f51aba05944ca3430113) |
| Same pool state, two signed exits | After a 400 PUSD write-off, Postern preflight refused 600 PUSD against a signed floor of 990 PUSD and preserved the position. From that same state, the plain pre-signed withdrawal paid 600 PUSD and closed the position. [Write-off](https://stellar.expert/explorer/testnet/tx/e977ea2960d2cbb9e3fa4836caf3957ead1326e696db71cb17e9f9694bfc4776) · [Plain withdrawal](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |
| Browser-to-CLI handoff | A browser-exported authorization landed for 1,000 testnet XLM after an independent CLI watcher observed two empty-pool preflight refusals. [Payout](https://stellar.expert/explorer/testnet/tx/d7a2a44501d87d24d13835f383d60ecf9848436d29f2db76732320ed25811c1c) |
| Existing Blend V2 pool | The adapter landed a 4 XLM withdrawal from the unmodified pool using a different fee payer. [Transaction](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| OpenZeppelin SEP-56 vault | An unrelated fee payer landed both the asset withdrawal and the share redemption. [Withdrawal](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd), [redemption](https://stellar.expert/explorer/testnet/tx/35e411f9c3eca39800eedcfd9b88cb8c1e3bbb94f76ff5f5995e6958309dd719) |
| CAP-85 executable reference | Changing the code behind the pool's tag caused preflight to reject the signed exit. Restoring the original hash let it land. [Evidence](docs/live-evidence.md) |

The exact envelope, result, and receipt XDR are in [the controlled demo evidence](evidence/testnet-demo.json). The [independent testnet evidence](docs/live-evidence.md) includes the empty-pool retry, an earlier Blend withdrawal verified offline, the CAP-85 test, and the OpenZeppelin vault transactions. The table’s Blend payout comes from a later live adapter run.

The latest controlled run charged the fee payers 0.0015983 testnet XLM for the included failure and 0.0288304 for the payout. The listed Blend payout charged 0.0061863 testnet XLM. Entry lifetime extensions can raise fees substantially. These measurements are from testnet.

## SDK and contract

- `buildExit` and the Blend V2, SEP-56, and fixture adapters construct the call tree offline. `signExit` packages the signed entry for transport.
- `tryLand` simulates, submits the exact signed authorization from the fee payer, and polls by transaction hash. After an ambiguous submission response, it polls through the envelope's time bound.
- `cancel` durably marks the signer's ticket. `is_cancelled` and `is_used` expose ticket status.
- `exit` checks the resolved target Wasm hash and the optional cash trigger, consumes the ticket, invokes the target, and enforces the signer’s net asset gain. The receipt includes the payout, signed floor, target, token, and ledger. A failed exit rolls back ticket consumption along with the withdrawal.

Run `npm run test:contracts`, `npm run build:ts`, `npm run test:ts`, and `npm run build:web` for local verification.

## Scope

The browser uses disposable testnet keys. The SEP-56 adapter was exercised against the OpenZeppelin v0.8.0 vault example. Other SEP-56 implementations can require different authorization trees. Wallet signing, a security audit, and watcher economics remain unvalidated. The cash trigger measures the pool’s raw token balance. Pool solvency depends on the underlying positions. Exits sharing a trigger may accelerate a run, and a pool drained in one transaction can leave no opportunity for an early exit.

Fixed v2.1 USDC recorded 43 hourly readings above 95% utilization across seven episodes in the observed Lendwise series. On November 2, the archived ledgers showed about 54 USDC of pool cash for 2½ hours and a subsequent collateral unwind in three withdrawals. The same account supplied the repayments. AGY recommends a pilot with direct Blend suppliers through Smoothie. User adoption and watcher funding remain unverified. [Market evidence and pilot criteria](docs/blend-demand.md)
