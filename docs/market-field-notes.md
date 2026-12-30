# Postern Market Fit, TAM, Business Model & Distribution Notes

*Updated 26 December 2026 (IST) with live reproducible DefiLlama Stellar/Blend TVL data ([`docs/evidence/stellar-defi-tam.json`](evidence/stellar-defi-tam.json)), measured Azure/Blend relayer unit economics, live hosted app (`https://postern-phi.vercel.app` + `#embed` preview), and published `@postern/sdk` v0.2.1.*

> [!NOTE]
> **Intellectual honesty status:** All on-chain demand data, TVL figures, automated smart-contract security tests (no independent third-party audit yet; see [`docs/security-model.md`](security-model.md)), and relayer unit economics below are 100% live-queried and reproducible. **External lender and maintainer interviews currently stand at `0` logged sessions** — the outreach kit and usability test log below are ready to record real responses before final judging.

---

## 1. Addressable Market (TAM / SAM / SOM — Reproducible Live Data)

Reproduce live anytime via `node scripts/market/stellar-tam.mjs`. Snapshot captured in [`docs/evidence/stellar-defi-tam.json`](evidence/stellar-defi-tam.json).

| Market Layer | Scope | Measured Value (DefiLlama, Dec 24, 2026) | Why Postern Fits Without Protocol Changes |
| :--- | :--- | ---: | :--- |
| **Stellar DeFi Ecosystem** | Total Stellar DeFi TVL | **$183.02M** | Native Soroban Protocol 30 (`CAP-85` + atomic rollback) |
| **Immediate Unmodified SAM (Blend v2.1)** | All **Blend v2.1 Pools** reserves (**51.87%** of Stellar DeFi TVL) | **$94.93M** | Proven live on unmodified Blend v2.1 (`buildBlendExit` in `@postern/sdk/adapters`) |
| **Adjacent SEP-56 Vaults & Lending** | **DeFindex** (`$17.63M`), **Templar Lending** (`$10.82M`), **Gami Labs** (`$42.14M`), **Upshift** (`$238.99M` allocator)* | **$17.6M–$105M+** *(non-additive)* | Proven live on unmodified **OpenZeppelin SEP-56** (`buildSep56WithdrawExit` / `buildSep56RedeemExit`) |
| **Initial Wedge (SOM #1)** | Active **Blend Fixed v2.1 USDC** (`$1.49M` @ `6.58% APY`) + **Fixed USDC** (`$8.62M`) + **Fixed v2.1 XLM** (`$83.87M`) | **$1.49M** primary wedge / **$94.9M** Blend pool suite | Fixed v2.1 USDC already exhibited **43 hours >95% utilization across 7 episodes** (including 2h 31m at `53.88 USDC` cash on Nov 2) |

*\*Methodological honesty: Curator and allocator TVLs (Upshift, Gami Labs, DeFindex) are **not added** on top of Blend v2.1 Pools because those strategies allocate capital into underlying Blend reserves. Even counting Blend v2.1 Pools alone, Postern's already-working adapter covers **$94.93M (51.87% of Stellar DeFi TVL)** with zero contract migration.*

### Breakdown of Live Blend v2.1 Pools Reserves (DefiLlama)

| Blend v2.1 Pool | Reserve | Live TVL (USD) | Live APY |
| :--- | :--- | ---: | ---: |
| Fixed v2.1 Pool | **XLM** | $83,867,699 | 0.02% |
| Fixed Pool | **USDC** | $8,616,775 | 0.00% |
| Fixed v2.1 Pool | **USDC** *(primary wedge)* | **$1,494,229** | **6.58%** |
| Fixed Pool | XLM | $70,124 | 0.00% |
| YieldBlox Pool | XLM | $61,668 | 0.00% |
| Fixed Pool | EURC | $39,733 | 0.19% |
| YieldBlox Pool | USDC | $16,442 | 2.62% |
| Fixed v2.1 Pool | EURC | $8,648 | 2.83% |

---

## 2. Why the Pain Is Real (Verified On-Chain & in Blend v2.1 Source Code)

1. **Recurring Liquidity Lockups:** Fixed v2.1 USDC spent **43 of 1,829 observed readings (>95% utilization)** across 7 episodes between **Oct 9 and Dec 3, 2026** (`1,802` readings through Dec 23 in `blend-demand.md`; `1,829` through Dec 24 in `backtest-report.md`, including `8` readings on Dec 3). On November 2, the pool held **53.88 USDC for 2 hours 31 minutes 45 seconds** ([ledger evidence](blend-demand.md#what-actually-happened-on-chain-on-november-2)).
2. **Silent Payout Clamping After Bad Debt:** Blend v2.1's production contract ([`actions.rs:312`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312), [`reserve.rs:133`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/reserve.rs#L133), [`bad_debt.rs`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/bad_debt.rs)) clamps withdrawals down to lowered `b_rate` share value instead of reverting. Plain pre-signed exits silently accept haircuts; Postern's on-chain `min_gain` floor rolls back atomically.
3. **Zero-Custody Automation Without Migration (Design Hypothesis):** We hypothesize that existing Blend/SEP-56 lenders prefer not to move funds into custodial wrapper contracts or grant unlimited token allowances to bots—and once a pool is illiquid, a stuck lender cannot withdraw to migrate anyway (to be validated in lender interviews; `0` logged yet). Postern is a **9.7 KB immutable, adminless contract** with **0% protocol fee**, optional permissionless keeper tips (`exit_with_tip`), and **CAP-85 Wasm code pinning**.
4. **On Mainnet today: savings left in a pool on ice.** Blend's older Fixed v2 pool ([`CAJJZS…BXBD`](https://stellar.expert/explorer/public/contract/CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD)) no longer makes new loans, so deposits there earn almost nothing. On 31 December 2026 it still held 7,065,348 USDC of deposits. Another entry, [Back to Earning](https://github.com/phoenix-2203/back-to-earning), counted 1,281 accounts with more than $50 in it on 23 December. The pool runs the same bytecode Postern pins (`a41fc53d…`), and "the pool stopped being Active" is one of the two events that fire Postern's trigger.
5. **Honest Boundary Cases:** In the Feb 2026 [YieldBlox attack](https://www.halborn.com/blog/post/explained-the-yieldblox-hack-february-2026) the poisoned price was public for 6 min 47 s before the first borrow. Replayed on the real records, the pool-danger trigger fires in time (`npm run replay:yieldblox`). An attack that fits inside one transaction gives no warning, and a lender still competes with other lenders for the cash that is left.

---

## 3. Measured Watcher Economics & Off-Chain Business Model

Because the on-chain Postern contract is intentionally **immutable, adminless, and 0% fee** (zero rent extraction, maximum lender trust), monetization and relayer hosting live cleanly **off-chain**—and Stellar's ultra-low fees make sponsorship trivial:

### Measured Production Numbers (Verified Live)
- **Live Blend v2.1 Postern exit fee (verified XDR proof on `CB3447A4…A52Q`):** `44,751 stroops` (**`0.00448 XLM`**) — [Testnet Tx `cf3b32…c3b66`](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66)
- **Live Blend v2.1 Postern exit (CLI smoke on `CB3447A4…A52Q`):** `+4 XLM` — [Testnet Tx `51a4c3…c146`](https://stellar.expert/explorer/testnet/tx/51a4c366b27645f9ec00ed516d25ae7cbc01fb1daa4168e16957d786593dc146)
- **Live Azure-relayed Postern exit fee:** `36,745 stroops` (**`0.00367 XLM`**) — [Testnet Tx `133f2a…1f6ca`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca)
- **Extrapolated steady-state cost of 10,000 Blend v2.1 exits:** **`44.75 XLM`** (`cf3b32…` × `10,000`, ~$6–$7 total, excluding one-time TTL/footprint restores)
- **Azure Relayer polling:** **`0` poller RPC calls/min when idle** (`GET /health` queries latest ledger on demand; `src/server/relayer-http.ts`).

### 3-Tier Go-To-Market & Sustainability Model *(Unvalidated Pricing Hypotheses)*

| Tier | Customer Segment | Product / Integration | Pricing & Fee Sponsorship |
| :--- | :--- | :--- | :--- |
| **1. Public Good / Self-Hosted (Free)** | Power lenders, DAOs, open-source devs | `@postern/sdk` (`v0.2.1`) + `npm run watch` / `npm run relayer` | **$0** — user pays their own `~0.006 XLM` fee; guarantees zero vendor lock-in |
| **2. B2B2C Dashboard & Wallet Sponsorship (Primary Wedge)** | **Smoothie**, **Meru**, **Varial** | Drop-in **"Arm Protected Exit"** button (`examples/smoothie-arm-exit-button.tsx`) via `@postern/sdk` + hosted Relayer API | **$49–$199/mo SaaS** *(unvalidated pricing hypothesis)* |
| **3. Curator & Institutional Risk Guardrails (Expansion)** | **DeFindex**, **Gami Labs**, **Upshift**, Stellar treasuries | Multi-pool `Early`-mode policies, CAP-85 upgrade alerts, dedicated redundant watchers, webhook/Telegram alerts | **$499–$1,500/mo SaaS** (zero on-chain bps tax; pure off-chain risk infrastructure) |

---

## 4. Distribution Wedge & Partner Map

We now ship **zero-friction distribution assets** for every partner below:
- **Clickable Testnet App (no install):** https://postern-phi.vercel.app (Freighter on-chain + 1-click sandbox + live Azure relayer)
- **Installable SDK (`v0.2.1`):** Add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to your consumer `package.json` (upstream `@stellar/stellar-sdk@17.5.0` pins `axios@1.20.0`), then run `npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.2.1/postern-sdk-0.2.1.tgz @stellar/stellar-sdk`

| Candidate | Existing Fit | Specific Pilot Ask | Integration Effort |
| :--- | :--- | :--- | :--- |
| **Smoothie** *(Wedge #1)* | Tracks live Blend lending & borrowing positions ([smoothie.capital](https://smoothie.capital/) · [repo](https://github.com/brunomlr/smoothie)). | Add a Testnet **"Arm Exit"** button next to Blend positions using `@postern/sdk` + introduce 2 active USDC lenders for 5-min usability tests. | **Drop-in React button** (`examples/smoothie-arm-exit-button.tsx`) |
| **Varial / Freighter** *(Wallet UX)* | Supports detached `SorobanAuthorizationEntry` signing ([SEP-43 / x402 guide](https://developers.stellar.org/docs/build/agentic-payments/x402#x402-compatible-wallets)). | Test whether signers clearly recognize pool, payout floor (`min_gain`), and expiry in the wallet approval prompt. | **Already live in Freighter** on `postern-phi.vercel.app` |
| **DeFindex** *(Curator Wedge #2)* | `$17.63M` TVL in SEP-56 yield vaults allocating to Blend ([integration overview](https://stellar.org/blog/developers/composability-on-stellar-from-concept-to-reality)). | Run a Testnet strategy unwind test comparing Postern's `min_gain` + CAP-85 pinning against existing curator guardrails. | **Ready** (`buildSep56WithdrawExit` / `buildSep56RedeemExit`) |
| **Meru** *(Second-Wave Wallet)* | Consumer wallet offering Blend-backed yield ([case study](https://stellar.org/case-studies/meru-wallet-uses-blend-defi-protocol-for-yield)). | Explore sponsored "Guaranteed Minimum Exit" protection funded at `~0.006 XLM` per exit. | Hosted Relayer API |

---

## 5. Pilot Criteria & Usability Validation Protocol

**Target exploratory sample:** 3–5 live Testnet sessions before final submission (scaling to 8 Blend lenders + 2 maintainers post-hackathon).

| Validation Question | Falsifiable Success Criterion | Current Status |
| :--- | :--- | :--- |
| **Real pain:** Did it solve a problem they actually had? | ≥ 4 of 8 lenders describe a concrete withdrawal delay or utilization crunch and explain what they did. | Pending outreach (`0` logged) |
| **Usability:** Can they operate it unaided? | ≥ 6 of 8 sign, inspect/relay, and cancel a Testnet exit on `postern-phi.vercel.app` in `< 5 minutes` and correctly state their floor & expiry. | Pending outreach (`0` logged) |
| **Pull / WTP:** Would they use or embed it? | ≥ 4 of 8 name a live Blend/SEP-56 reserve they would protect + ≥ 1 maintainer agrees to review a Testnet PR or integration call. | Pending outreach (`0` logged) |

### Recorded Usability & Interview Log *(Updated as real sessions occur — zero fabricated entries)*

| # | Date (UTC) | Role (Lender / Maintainer / Curator) | Completed Unaided (<5m)? | Stated Floor & Expiry Accurately? | Preferred Watcher Model | Key Real Feedback / Quote (with permission) |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| — | *Pending* | *No external sessions recorded yet* | — | — | — | *Run 3–5 real 5-min sessions using the kit below and log results here.* |

---

## 6. Counterevidence & Honest Risks

1. **Narrow historical crunch sample:** Fixed v2.1 USDC was `$43k–$78k` during the Oct–Nov crunch window (now `$1.49M`), with `0` included direct withdrawal failures in the 6-hour Nov 2 window, and the clearest `3,730 USDC` withdrawal sequence was a self-funded collateral unwind.
2. **Manual retry inertia:** Small retail lenders may still tolerate refreshing a UI manually during 2-hour crunches unless "Arm Exit" is 1 click inside the dashboard/wallet they already use (which is why B2B2C distribution via Smoothie/Meru + `@postern/sdk` is our primary GTM, not a standalone destination site).
3. **Zero primary interviews logged yet:** Desk research, live on-chain demand proofs, and unit economics are complete; real external lender/maintainer validation is the immediate next milestone.

---

## 7. Ready-to-Send Outreach Kit (Live URL + SDK Included)

### A. Smoothie Maintainer Outreach (GitHub / X / Discord — Bruno)
> Hi Bruno — I built **Postern** for Stellar Full Orbit: an immutable, zero-custody Soroban contract + TypeScript SDK (`@postern/sdk`) that lets Blend lenders pre-sign a withdrawal with an on-chain minimum payout floor (`min_gain`) and let any relayer land it once cash returns.
>
> Live Testnet app (works with Freighter or 1-click sandbox): https://postern-phi.vercel.app
> Installable SDK (`buildBlendExit` + drop-in React example): https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.2.1
>
> In Nov 2 Fixed v2.1 USDC ledgers we measured 2.5 hours at `~54 USDC` cash, and Blend v2.1's `apply_withdraw` clamps payouts on bad debt instead of reverting. Would you have 5–10 minutes to try the live Testnet flow and tell me whether Smoothie users would want a 1-click **"Arm Exit"** button next to Blend positions (with either a downloadable JSON file or a sponsored relayer at `~0.006 XLM`/exit)?

### B. Blend / Stellar Lender Outreach (Blend Discord / Stellar Dev Discord / r/Stellar)
> Hey everyone — I'm testing a zero-custody Stellar Soroban tool (**Postern**) that lets Blend lenders sign an exit **once** with a hard on-chain minimum payout floor (`min_gain`) so an unrelated relayer lands it the second pool liquidity returns (and reverts atomically if a haircut would pay less).
>
> Have you ever hit a 99–100% utilization lockup on Blend USDC/XLM, and how did you handle it?
>
> If you have 3 minutes, you can try it live on Testnet with **no wallet or funds required** (1-click sandbox or Freighter Testnet): https://postern-phi.vercel.app — brutal feedback on UX and whether you'd trust a dashboard-sponsored relayer vs. self-hosting is hugely appreciated!

### C. DeFindex / Vault Curator Outreach
> Hi team — we built **Postern** (immutable Soroban exit guardrails + `@postern/sdk` v0.2.1) with native adapters for both unmodified **Blend v2.1** pools and **OpenZeppelin SEP-56** vaults (`buildSep56WithdrawExit` / `buildSep56RedeemExit`), enforcing `min_gain`, optional `cash_below` early-exit triggers, and **CAP-85 Wasm code pinning** on-chain.
>
> Live demo: https://postern-phi.vercel.app · SDK release: https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.2.1
>
> Would a strategist/curator be open to a 5-minute Testnet run comparing Postern's atomic payout floor & CAP-85 pinning against your current strategy unwind guardrails?
