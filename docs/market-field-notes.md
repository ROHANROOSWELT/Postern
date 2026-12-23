# Postern market and distribution notes

AGY and Codex checked public sources on 24 December 2026 (IST). The pilot below is a proposal. We have zero lender or operator interviews and no commitments from the products named here.

## Where the fit is strongest

Start with self-custodial USDC suppliers in Blend Fixed v2.1 who actively manage their positions and already check a portfolio dashboard. The feature to test is **“Arm an exit with a minimum payout.”** A user can download the signed file for their own watcher or choose an operator they trust. Repayment remains a separate action for a collateral position when it is needed to make withdrawal possible.

The pool held 53.88 USDC for 2 hours, 31 minutes, and 45 seconds on November 2. One position then funded its own collateral unwind. Three withdrawals totaling 3,730 USDC followed its own repayments within 25–45 seconds. The ledger shows the steps and cash constraints. It leaves open who else wanted to withdraw, whether the submissions were automated, and whether anyone would use Postern. [Ledger evidence](blend-demand.md#what-actually-happened-on-chain-on-november-2)

Blend V2’s withdrawal code caps the amount paid at the value of the available supply position. It also checks whether utilization after the action would reach 100%. The contract’s bad-debt tests show share-value reductions when the backstop cannot cover a loss. Those are reasons to enforce a payout floor. The Postern comparison demonstrates the floor on a controlled fixture. [Blend withdrawal code](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312) · [Blend reserve guard](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/reserve.rs#L133) · [Blend bad-debt handling](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/bad_debt.rs)

Two additional leads have weaker relevance for the pilot. A community report describes a Gami earnUSDC rebalance in August 2026 that briefly pushed utilization to 100%. Upshift confirms Gami allocates to Blend, while the reported size and duration remain uncorroborated by a first-party source. A February 2026 security incident drained liquidity from the YieldBlox pool. Such a rapid drain can leave no time for an Early exit. [Community report](https://www.reddit.com/r/Stellar/comments/1vxsneb/blend_protocol_stellar_flash_loan_price/) · [Upshift’s Stellar USDC overview](https://www.upshift.finance/blog/usdc-on-stellar) · [YieldBlox incident report](https://www.halborn.com/blog/post/explained-the-yieldblox-hack-february-2026)

## First distribution conversations

| Candidate | Existing fit | Specific pilot ask |
| --- | --- | --- |
| **Smoothie** | Its dashboard already tracks Blend lending and borrowing positions. | Add a Testnet **Arm exit** action next to a position and introduce two active USDC lenders for five-minute sessions. [Smoothie](https://smoothie.capital/) · [Source repository](https://github.com/brunomlr/smoothie) |
| **Varial** | The browser extension supports detached Soroban authorization signing. | Test whether the signer can understand the pool, payout floor, and expiry from the approval flow. Use a disposable Testnet account. [Stellar wallet compatibility guide](https://developers.stellar.org/docs/build/agentic-payments/x402#x402-compatible-wallets) |
| **DeFindex** | Its vault strategies allocate to Blend. Strategy operators already have execution and monitoring workflows. | Ask one curator to compare Postern with their existing payout guardrails in a Testnet run. [Stellar’s integration overview](https://stellar.org/blog/developers/composability-on-stellar-from-concept-to-reality) |
| **Meru** | The wallet already offers Blend-backed yield. Its customers use a wallet-level savings product. | Second-wave conversation about whether Meru needs a wallet-level exit feature and could sponsor a watcher. [Stellar’s Meru case study](https://stellar.org/case-studies/meru-wallet-uses-blend-defi-protocol-for-yield) |

Start with Smoothie’s existing Blend users. Use Varial to test signing comprehension. If direct lenders rarely care enough to pre-sign, test the floor with a DeFindex curator who already runs automated execution. Treat that as a separate user segment.

## Pilot criteria

Use eight Blend users and two maintainers as a small exploratory sample. These are targets, and all currently have zero recorded participants.

Before submission, aim for three to five Testnet sessions. Ask for a specific past withdrawal before showing Postern, then have each lender sign and cancel an exit unaided. Ask who they would trust to submit it and who should pay the fee. Record their answer and any offer to try an integration, with permission to share any attributed quotes.

| Question | Observable pilot criterion |
| --- | --- |
| Did it solve a problem they actually had? | At least four of eight lenders describe a specific withdrawal delay or a past cash constraint and explain what they did. Collect a date or transaction link only if they volunteer it. |
| Can they operate it unaided? | At least six of eight can sign, export, and cancel a Testnet exit in under five minutes and correctly state the floor and expiry. |
| Would it get used? | At least four of eight name a live reserve they would use it for and choose a credible watcher operator. Seek one concrete Testnet integration commitment from the two maintainers. |

The strongest counterevidence is the narrow size of the observed USDC reserve during the pressure episodes, the absence of included failures in the scoped direct-withdrawal scan, and the fact that the clearest observed position funded its own withdrawal sequence. Manual retries may suffice for many lenders. The watcher’s payment and hosting model also remain unresolved, even with a portable signed file.

## Initial outreach draft

> I’m testing a Stellar lending exit tool that lets a Blend supplier set a payout floor and leave a signed exit with a submitter. I found several recent hours of liquidity pressure in Fixed v2.1 USDC. Have you personally had trouble exiting a Blend position, and what did you do? I’m looking for a few people to try the Testnet flow for five minutes. I’m looking for honest feedback on whether you’d use it and who you’d trust to run the watcher. No wallet details or funds are needed.

## Maintainer outreach draft

> Hi Bruno, I’m building Postern for Stellar Full Orbit. Smoothie already surfaces the Blend positions we’re targeting. In the November 2 Fixed v2.1 USDC ledgers, I measured about 54 USDC available for 2½ hours, followed by a staged collateral unwind. Would you spend ten minutes reviewing a Testnet “Arm exit” action next to a position? I’d like to understand whether your users ask for unattended withdrawals and whether Smoothie would prefer a downloadable signed file or a sponsored relayer. I can bring a working demo. No production integration is required to try it.

The [Smoothie repository](https://github.com/brunomlr/smoothie) is the public route for a maintainer conversation. The two outreach drafts are unsent.
