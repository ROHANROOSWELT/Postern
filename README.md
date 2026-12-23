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

The demo builds missing Wasm artifacts, deploys to public Stellar Testnet from disposable accounts, and prints transaction hashes. It first preflights an exit while the pool is liquid, then drops liquidity before sending the prepared transaction. After the included failure, another account submits the same authorization and pays the lender. It also checks the payout floor, replay, cancellation, and Early mode. Testnet RPC and Friendbot are required. A run refreshes the files under `evidence/`.

| Command | What it does |
| --- | --- |
| `npm run verify` | Check the saved authorization, transaction XDR, payout receipt, and companion evidence offline. |
| `npm run dev:web` | Start the browser demo. Keys exist for the lifetime of the page, and signed exits can be downloaded. |
| `npm run blend:smoke` | Supply 5 testnet XLM to the existing Blend V2 pool, then exit 4 XLM using the adapter and a separate fee payer. |
| `npm run watch -- evidence/signed-exit-bundle.json --once` | Check one signed bundle. Omit `--once` to watch ledger closes. The checked-in sample already landed. |
| `npm run fixture -- status` | Inspect the latest deployment record. |
| `npm run build:contracts && npm run fixture -- deploy` | Recreate the testnet stack after a reset. |

In the browser, **Create demo position** sets up an empty pool. For Wait, **Sign exit** and then **Repay pool**. For Early, repay first, select **Exit early**, sign, and click **Borrow from pool** to cross the default threshold. To use a new deployment after a reset, supply `?postern=<id>&poolWasm=<hash>` to the browser demo. The deployment command prints both values.

## Verified testnet deployment

Postern is deployed at `CBCCXPLVK3JTSV4KWVDH4W4XRBNMWWHYAN56WHC3MSHXOWAMTM7P4H3N`. Its Wasm hash is `bafe36ffccf61e5f4c2227916231125f757b0f79eb22fbdf0dc49bd1d87300f6`. The controlled demo uses its own lending pool and test token (PUSD).

| Check | Observed result |
| --- | --- |
| Payout below the signed floor | Included and failed at ledger 6406396. Deposit, asset balance, and cash figures stayed the same. [Transaction](https://stellar.expert/explorer/testnet/tx/bfb0aa9a90224a476348dad01cafd5b4746d33064acb971e68672c5c149b278e) |
| Same authorization, different submitter | Paid 1,000 PUSD at ledger 6406401 after repayment. [Transaction](https://stellar.expert/explorer/testnet/tx/b57938e9adbb391d7886ae8c08b70f59ae22dacea870171cfa487b09573c8c4d) |
| Cancellation and replay | A cancelled exit failed preflight. A used authorization and a fresh nonce for the same ticket also failed preflight. [Cancellation transaction](https://stellar.expert/explorer/testnet/tx/958d2f645eddb9e1b31997ee2b1daa679c7472ca5ffc24c8e1c794e0bbc3e5a4) |
| Early mode | Rejected at 1,500 PUSD cash against a 1,000 PUSD trigger. Paid 500 PUSD when cash fell to 900. [Transaction](https://stellar.expert/explorer/testnet/tx/387356ffe4a8119c5878689a5f84946a27be416d8f198de1459dcb82fe7431c9) |
| Existing Blend V2 pool | The adapter landed a 4 XLM withdrawal from the unmodified pool using a different fee payer. [Transaction](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| CAP-85 executable reference | Changing the code behind the pool's tag caused preflight to reject the signed exit. Restoring the original hash let it land. [Evidence](docs/live-evidence.md) |

The exact envelope, result, and receipt XDR are in [the controlled demo evidence](evidence/testnet-demo.json). The [independent testnet evidence](docs/live-evidence.md) includes the empty-pool retry, a separate Blend withdrawal, and the CAP-85 test.

## SDK and contract

- `buildExit` and the Blend V2, SEP-56, and fixture adapters construct the call tree offline. `signExit` packages the signed entry for transport.
- `tryLand` simulates, submits the exact signed authorization from the fee payer, and polls by transaction hash. After an ambiguous submission response, it polls through the envelope's time bound.
- `cancel` durably marks the signer's ticket. `is_cancelled` and `is_used` expose ticket status.
- `exit` checks the resolved target Wasm hash and the optional cash trigger, consumes the ticket, invokes the target, and enforces the signer’s net asset gain. The receipt includes the payout, signed floor, target, token, and ledger. A failed exit rolls back ticket consumption along with the withdrawal.

Run `npm run test:contracts`, `npm run build:ts`, `npm run test:ts`, and `npm run build:web` for local verification.

## Scope

The browser uses disposable testnet keys. The SEP-56 adapter has offline coverage and awaits a live vault test. Vault implementations can use different authorization trees under SEP-56. Wallet signing, a security audit, and watcher economics remain unvalidated. A pool's raw token balance is a cash trigger, not a measure of solvency. Exits sharing a trigger may accelerate a run, and a pool drained in one transaction can leave no opportunity for an early exit.

The [Blend utilization sample](docs/blend-demand.md) found zero daily observations above 95% across the five listed reserves studied. Intraday shortages, failed-withdrawal frequency, and lender demand remain open.
