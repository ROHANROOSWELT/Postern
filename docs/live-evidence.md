# Public Stellar Testnet evidence

These transactions ran against public Stellar RPC on 24 December 2026 (IST). The artifacts preserve public addresses and transaction XDR. Exit authorization entries are public artifacts with expired or consumed nonces.

## A failed transaction leaves the signed exit available

Postern at `CDYP4O2PM4GH57BZM3VELK44GIUWL2UFXBKSYIGTB62EDH3YX622MLBQ` ran Wasm hash `e525b67eb5a344d220d5f5cee60efce7127d0754a02201da4ff27f5f20aff552`. The controlled pool was `CD5CFD2ZFNTG3FI4BWJTJ27SXAIHSVXSEIFK352MFDFWVLIKVAF6BC4C`. The lender signed a withdrawal for 1,000 testnet XLM with a 990 XLM floor when the pool held zero cash.

| Ledger | Action | Outcome |
| --- | --- | --- |
| 6406294 | First repayment | Preflight passed with the signed authorization |
| 6406295 | Second drain | The pool returned to zero cash |
| 6406296 | Submit the preflighted transaction | Included and failed with the fixture's insufficient-liquidity error. [Transaction](https://stellar.expert/explorer/testnet/tx/f3d849d2a19fb5c9b5277a93ab396e01cc36eedb0585c38667b9b7c0fefd7e0c) |
| 6406297 | Repay the pool | Cash returned |
| 6406298 | Independent fee payer submits the same authorization | Paid the lender 1,000 testnet XLM. [Transaction](https://stellar.expert/explorer/testnet/tx/c978673bf9f21ea7855e4730ab924c689c6b90a00dbe5bd56678d3246108d0a8) |

The authorization entry in both submitted envelopes is byte-identical. An ordinary withdrawal from the empty pool failed preflight, and replay after payout also failed preflight. [Saved envelopes, outcomes, and diagnostic XDR](evidence/public-rpc-retry.json)

## An exit from the existing Blend v2.1 testnet pool

A fresh lender supplied 5 testnet XLM to the [Blend v2.1 testnet pool](https://stellar.expert/explorer/testnet/contract/CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q), then signed a Postern exit for 4 testnet XLM with an equal floor. Another account submitted the signed exit. The lender received exactly 4 testnet XLM and the Blend event recorded the corresponding supply shares burned. [Supply transaction](https://stellar.expert/explorer/testnet/tx/bea04db84e837917072c5252f9a662886c8972c95999563a0c9d8401836e12a9), [withdrawal transaction](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66)

Run `node scripts/verify-blend.mjs` after installing the repository's dependencies. The checker reads the saved XDR without contacting RPC or signing. It recomputes the envelope hashes, checks the lender's signature and terms, and checks the Postern receipt against the Blend withdrawal and Stellar Asset Contract transfer. [Saved Blend XDR](evidence/blend-testnet.json)

## CAP-85 executable reference

A second fixture pool used a CAP-85 tag to resolve its executable. After signing, the tag owner pointed it at a different uploaded Wasm. Public RPC preflight rejected the signed exit with Postern contract error 7 (`CodeHashMismatch`). After the original hash was restored, the same authorization paid 1,000 testnet XLM. [Tag update](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b), [tag restore](https://stellar.expert/explorer/testnet/tx/fd2c03b5d641893bdd241ce29f8a2a1c793e0401ac12bda58e759abcb0cfb841), [payout](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456), [saved XDR and preflight diagnostic](evidence/cap85-testnet.json)

## OpenZeppelin SEP-56 vault

The unmodified OpenZeppelin Stellar Contracts v0.8.0 fungible-vault example was built using its Soroban SDK 28.0.0 dependency line and deployed at `CBBDLSSIWZALC2Y4ZKGHR2YSYCIDW2DGKFZDNACHRCOYMFIUDT7SNG7I`. A disposable lender deposited 5 testnet XLM. A separate fee payer landed two Postern authorizations created by the SEP-56 adapter. The first withdrew 1 XLM by asset amount. The second redeemed 2 shares for 2 XLM. [Vault source](https://github.com/OpenZeppelin/stellar-contracts/tree/v0.8.0/examples/fungible-vault), [withdrawal](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd), [redemption](https://stellar.expert/explorer/testnet/tx/35e411f9c3eca39800eedcfd9b88cb8c1e3bbb94f76ff5f5995e6958309dd719), [saved XDR](evidence/sep56-testnet.json)

## Browser-to-CLI handoff

An automated Chrome session created a disposable lender and signed while the pool was empty. Browser auto-submit was disabled throughout. The CLI watcher loaded only the browser-exported signed JSON and funded an independent fee payer. It logged two retryable preflight refusals while the pool was empty. The fixture borrower repaid the pool, and the CLI watcher landed the byte-identical authorization, paying 1,000 testnet XLM to the browser account. [Payout transaction](https://stellar.expert/explorer/testnet/tx/d7a2a44501d87d24d13835f383d60ecf9848436d29f2db76732320ed25811c1c) · [Signed bundle, watcher log, and transaction XDR](evidence/browser-watcher-handoff.json)

To reproduce, start the browser demo with `npm run dev:web`. Create a demo position, disable **Auto-submit**, sign the default Wait exit, and download the file. Run `npm run watch -- /path/to/that-file.json` in a second terminal. Wait for the CLI to report a retryable refusal, then click **Repay pool**. The CLI prints the payout transaction and exits.
