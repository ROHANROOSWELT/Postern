# Postern · judging walkthrough

**One-line pitch.** Sign your lending exit once. Any fee payer can land it when the pool can pay your minimum.

## A 90-second walkthrough

1. **Start with the user.** A Blend lender wants an exit even when cash may be unavailable. Fixed v2.1 USDC recorded 43 hourly readings above 95% across seven episodes. On November 2, the pool held about 54 USDC for 2½ hours. One collateral position then used its own repayments to withdraw 3,730 USDC in three steps. The scan found no included direct failure in the six-hour case window. Lender adoption is still open. [Market data and query](blend-demand.md)
2. **Show the proof.** Open the failed and successful transactions. The first was included and failed after the fixture’s cash fell. After repayment, a different fee payer used byte-identical Soroban authorization and paid the lender 1,000 PUSD. [Included failure](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Payout](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03)
3. **Show what Postern adds to a pre-signed withdrawal.** After a 400 PUSD fixture write-off, show the same 600 PUSD starting state. Postern preflight refused the payout against a 990 PUSD floor, leaving the remaining position intact. A separate plain signed withdrawal from that state took 600 PUSD and closed the position. Both were signed before the write-off. [Plain withdrawal](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) · [Comparison and XDR](../evidence/testnet-demo.json)
4. **Close with the real integration.** An unrelated fee payer landed a 4 XLM exit from the existing Blend V2 testnet pool. A separate browser demo showed that the signed file could also move from the lender’s browser to a CLI watcher. The linked Blend adapter run and the archived Blend proof are separate transactions. [Blend payout](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Handoff proof](live-evidence.md#browser-to-cli-handoff)

## Reproduce it

From the public repository checkout, run `npm ci` and `npm run demo`. See the [README](../README.md) for toolchain prerequisites. Judges can also run `npm run verify` on the committed XDR offline. The tool checks the signed authorizations, receipt amounts, and comparison. The live issuer, lender, and relayers in the controlled demo use disposable testnet accounts.

## Lender feedback to collect before submission

Send this to Blend lenders or wallet maintainers who are willing to try a quick test.

> I’m building Postern for Stellar Full Orbit. It lets a Blend lender sign a withdrawal with a minimum payout and let another account submit it when the pool can pay. Have you ever had to wait or retry a Blend withdrawal? What did you do? I’d like to watch you try the Testnet flow for five minutes and hear whether there’s a situation where you’d use it. There’s no need to share a wallet address, balance, or private key.

Record what the person did in the real situation, whether they completed the test unaided, and what they would trust to run the watcher. Get permission before quoting or naming anyone.
