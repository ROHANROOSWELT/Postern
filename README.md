<div align="center">

# 🚪 Postern

### **Immutable, Adminless Pre-Signed Lending Exits on Stellar Soroban**

*Sign a lending exit **once** with a minimum payout floor, optional cash trigger, and pinned target Wasm hash.*
*Any unrelated fee payer can land it when the pool meets your terms — funds go **directly** to your Stellar account.*

[![Live App](https://img.shields.io/badge/Live_App-postern--phi.vercel.app-A3E635?style=for-the-badge&logo=vercel&logoColor=black)](https://postern-phi.vercel.app)
[![SDK Release](https://img.shields.io/badge/%40postern%2Fsdk-v0.1.0-3B82F6?style=for-the-badge&logo=typescript&logoColor=white)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)
[![Stellar Protocol](https://img.shields.io/badge/Stellar_Protocol-30-7D00FF?style=for-the-badge&logo=stellar&logoColor=white)](https://stellar.org)
[![Soroban SDK](https://img.shields.io/badge/Soroban_SDK-30.1.0-000000?style=for-the-badge&logo=rust&logoColor=white)](https://developers.stellar.org)
[![Live Testnet Txs](https://img.shields.io/badge/Live_Testnet_Txs-50_Verified-0EA5E9?style=for-the-badge)](#-verified-public-stellar-testnet-proofs)
[![Security Model](https://img.shields.io/badge/Custody_%26_Admin-Zero-10B981?style=for-the-badge)](#security-model--invariants)
[![Tests](https://img.shields.io/badge/Tests-12_Rust_%2B_11_TS_Passing-22C55E?style=for-the-badge)](#quick-start--all-commands)
[![Offline Verify](https://img.shields.io/badge/XDR_Proofs-Offline_Verifiable-F59E0B?style=for-the-badge)](#90-second-judge-verification)

**[🚀 Launch Live Web App (Stellar Testnet)](https://postern-phi.vercel.app)** •
**[📦 Download `@postern/sdk` v0.1.0](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)**

[Why Postern](#-why-lenders-use-postern) •
[What Makes It Unique](#-what-makes-postern-uniquely-possible-on-stellar-soroban) •
[How It Works](#-how-postern-works) •
[Live Testnet Proofs](#-verified-public-stellar-testnet-proofs) •
[SDK & Ecosystem](#-how-the-stellar-ecosystem-can-use-postern) •
[Quick Start](#-quick-start--all-commands) •
[Honest Scope](#-honest-scope-counterevidence--roadmap)

</div>

---

> [!IMPORTANT]
> **Built natively for Stellar Full Orbit — zero custody, zero admin keys, zero protocol modifications.**
> Postern wraps **existing, unmodified** Stellar lending pools and vaults (already proven live on Testnet against the real **Blend V2** pool and an **OpenZeppelin SEP-56** vault). Judges can verify every signature, transaction hash, balance delta, and payout receipt **100% offline in seconds** via `npm run verify`.

---

## ✨ Why Lenders Use Postern

Imagine a lender supplies `1,000 XLM` to a lending pool to earn interest, and borrowers temporarily drain pool cash down to `0 XLM`. With Postern, the lender signs **one** offline exit slip (*"only withdraw if I receive at least 990 XLM"*) and hands it to any watcher bot or friend. The moment repayments bring pool cash back to `>= 990 XLM`, the watcher submits the slip—and **the pool sends the full payout (principal + earned interest) directly to the lender's wallet** while automatically rolling back any partial fill or haircut below `990 XLM`.

### 4 Core Benefits for Lenders

1. **No Babysitting Empty Pools:** When a pool runs out of cash (like Blend Fixed v2.1 USDC holding only `~$53.88` for 2.5 hours), a lender signs once and walks away instead of refreshing the UI for hours racing other lenders to withdraw first.
2. **Hard Protection Against Silent Haircuts:** On Blend V2, a bad-debt write-down can silently clamp withdrawals to a lower payout (e.g., `600` instead of `1,000`). Postern enforces `min_gain` (`990`) **on-chain**—if the payout is even 1 stroop short, the entire withdrawal rolls back atomically and the deposit stays intact.
3. **Hands-Free Bank-Run Escape (Exit Early Mode):** Lenders keep earning full pool APY while liquidity is healthy, and automatically exit the instant pool cash drops below their chosen safety threshold (`cash_below`).
4. **Zero-Custody Automation Without Rug or Upgrade Risk:** The watcher never holds keys or tokens, funds settle strictly to the lender's address, and Postern double-checks the pool's exact **CAP-85 Wasm code hash** on-chain so an unexpected pool upgrade can never drain the lender.

---

## 🏆 What Makes Postern Uniquely Possible on Stellar Soroban

Other DeFi automation tools (EVM keeper vaults, token-allowance bots, or plain pre-signed withdrawals) force an ugly trade-off between **custody risk**, **vault migration**, and **unprotected partial fills**. Postern eliminates that trade-off by combining four properties uniquely native to **Stellar Protocol 30 / Soroban**:

| Dimension | Typical EVM / Solana Exit Bots & Vaults | Plain Stellar Pre-Signed Auth | **Postern (Stellar Protocol 30 Native)** |
| :--- | :--- | :--- | :--- |
| **Failed Tx Retryability** | ❌ Reverted tx still burns EOA nonce; signature dies | ✅ Nonce rolls back, but no floor guard | ✅ **Atomic rollback keeps byte-identical auth valid for any unrelated relayer to retry** *(proven live)* |
| **Target Protocol Integration** | ⚠️ Requires migrating into a custodial wrapper vault | ✅ Works on unmodified pools | ✅ **Zero migration — proven live on unmodified Blend V2 & OpenZeppelin SEP-56** |
| **Custody & Admin Surface** | ❌ Operator allowances, multisigs, or upgradeable vaults | ✅ Zero custody | ✅ **6.2 KB immutable, adminless contract — 0% fee, lender keeps 100% of yield** |
| **Upgrade / Rug Protection** | ❌ Vulnerable to proxy upgrades after signing | ❌ No executable check | ✅ **Protocol 30 CAP-85 ExternalRef resolution + double-checked Wasm pinning on-chain** |
| **Bad-Debt Haircut Protection** | ⚠️ Off-chain keeper promise only | ❌ Silently takes 40% loss (`600` vs `990`) | ✅ **On-chain net balance delta floor (`after - before >= min_gain`) rolls back atomically** |

---

## 🎯 The Real Problem

DeFi lenders on Stellar (such as **Blend V2** suppliers) face three concrete exit hazards that ordinary transactions and custodial bots fail to solve safely:

1. **Temporary 100% Utilization / Empty-Pool Lockups**
   When borrowing spikes or a large vault rebalances, a pool's available cash can drop near zero. In a 90-day hourly query of **Blend Fixed v2.1 USDC** (`1,802` observed hours), utilization exceeded **95% in 43 hours across 7 recurring episodes**. Decoding **4,320 consecutive archived Stellar ledgers** on November 2, 2026 confirmed the pool held only **~53.88 USDC** of cash for **2 hours 31 minutes 45 seconds** ([full dataset & verification scripts](docs/blend-demand.md)). Today, an ordinary lender must keep refreshing the UI and racing manually when cash returns.
2. **Silent Principal Haircuts After Bad-Debt Write-Downs**
   In Blend V2's actual production contract ([`pool/src/pool/actions.rs`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312) and [`bad_debt.rs`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/bad_debt.rs)), when backstop coverage is exhausted, `default_liabilities` writes down `b_rate`—and `apply_withdraw` **silently clamps** the payout down to the lowered value (`if to_burn > cur_b_tokens`) instead of reverting. A plain pre-signed withdrawal will happily burn 100% of a lender's shares at a loss.
3. **Custody & Upgrade Risk in Automated Exit Bots**
   Giving a third-party keeper private keys, token allowances, or custodial vault control introduces severe hack and rug risk. Worse, if a target pool upgrades (directly or via a Protocol 28+ **CAP-85** external reference beacon), an unpinned pre-signed withdrawal can execute against unreviewed code.

### Why Postern Beats Both Plain Pre-Signed Auth and Custodial Bots

| Capability | Plain Pre-Signed Withdrawal | Custodial Keeper / Bot | **Postern** |
| :--- | :---: | :---: | :---: |
| Works with **ordinary `G...` Stellar accounts** | ✅ | ⚠️ Needs custody / allowance | ✅ **Native** |
| Works on **unmodified** Blend V2 & SEP-56 contracts | ✅ | ⚠️ Often needs wrapper vault | ✅ **Proven live** |
| Failed on-chain tx **preserves auth for retry** | ✅ | ❌ | ✅ **Proven live** |
| **Hard minimum payout floor** (blocks silent write-off haircuts) | ❌ Accepts 600 vs 990 | ⚠️ Off-chain trust only | ✅ **Enforced on-chain** |
| **Early-mode cash threshold** (`cash < threshold`) | ❌ | ⚠️ Off-chain trust only | ✅ **Enforced on-chain** |
| **Pinned resolved Wasm hash** (incl. **CAP-85** ExternalRefs) | ❌ | ❌ | ✅ **Double-checked on-chain** |
| **Durable on-chain cancellation** across signature lifetime | ❌ | ⚠️ Off-chain trust only | ✅ **Persistent max-TTL** |
| **Zero admin key, zero upgrade path, zero token custody** | ✅ | ❌ | ✅ **Immutable (6.2 KB)** |

---

## ⚙️ How Postern Works

A lender signs a single detached **`SorobanAuthorizationEntry`** offline. That signature binds the root `postern.exit(...)` call, the nested target withdrawal (e.g., `blend.submit(...)` or `vault.withdraw(...)`), and six strict on-chain `ExitTerms`:

| Term | Type | What It Guarantees On-Chain |
| :--- | :--- | :--- |
| **`token`** | `Address` | SEP-41 / SAC asset whose net balance delta on `signer` is measured. |
| **`min_gain`** | `i128` | Strictly positive payout floor. If `after_balance - before_balance < min_gain`, the **entire transaction rolls back atomically**. |
| **`cash_below`** | `Option<i128>` | Optional **Early mode** gate. If `Some(limit)`, `token.balance(&target)` must be **strictly `< limit`** before invoking `target`. |
| **`code`** | `BytesN<32>` | Exact 32-byte resolved Wasm hash of `target` (resolving **CAP-85** `ExternalRef` pointers). Checked before reads and re-checked immediately before `invoke_contract`. |
| **`valid_until`** | `u32` | Inclusive final ledger sequence, bounded by `env.ledger().max_live_until_ledger()` so no exit can outlive a durable cancellation. |
| **`ticket`** | `BytesN<32>` | Single-use / durable-cancellation ticket scoped to `signer` in persistent storage. |

### Two Operating Modes (Both Signed 100% Offline Without Simulation)

| Mode | When You Sign | When Any Fee Payer Can Land It |
| :--- | :--- | :--- |
| **⏳ Wait Mode** (`cash_below: None`) | While the lending pool is **already empty** (100% utilized) | The moment borrower repayments or deposits restore enough cash to meet `min_gain` |
| **⚡ Early Mode** (`cash_below: Some(X)`) | While the pool is **still healthy** (before a crunch) | Only when pool cash drops **strictly below `X`** *and* your payout still meets `min_gain` |

### End-to-End Execution Architecture

```mermaid
flowchart LR
    L["Lender (G... account)"] -->|"1. Sign once offline\n(buildExit + signExit)"| B["Portable SignedExitBundle\n(Zero secrets, base64 Auth XDR)"]
    B -->|"2. Hand off to any relayer,\nCLI watcher, or wallet"| R["Unrelated Fee Payer\n(Pays XLM fee only)"]
    R -->|"3. Preflight & submit\npostern.exit(...)"| P["Postern Contract\n(Immutable · Adminless · 6.2 KB)"]

    subgraph OnChain["Atomic On-Chain Verification (Fail Closed)"]
        direction TB
        C1["Check signer auth + expiry <= max_ttl"]
        C2["Check persistent ticket not Cancelled / Used"]
        C3["Check optional target cash < cash_below"]
        C4["Mark ticket Used (CEI) + Re-verify CAP-85 Wasm hash"]
        C5["Invoke unmodified Target Pool / Vault"]
        C6["Assert signer balance delta >= min_gain\nEmit ExitReceipt"]
        C1 --> C2 --> C3 --> C4 --> C5 --> C6
    end

    P --> OnChain
    C5 -->|"Payout goes DIRECTLY\nto Lender (zero custody)"| L
    C6 -.->|"Any check fails -> FULL ROLLBACK\n(Deposit intact · Auth stays valid!)"| R
```

### Decisive Soroban Property: Included On-Chain Failure → Byte-Identical Retry

Because Soroban rolls back all state modifications (including auth nonce consumption and Postern's ticket write) when a transaction traps, **a real included on-chain failure leaves the exact same `SorobanAuthorizationEntry` valid for any unrelated account to retry later**:

```mermaid
sequenceDiagram
    autonumber
    participant Lender
    participant RelayerA as Relayer A (Fee Payer 1)
    participant Pool as Lending Pool
    participant Postern as Postern (Immutable)
    participant RelayerB as Relayer B (Unrelated Fee Payer 2)

    Lender->>RelayerA: Hands off signed SorobanAuthorizationEntry (min_gain = 1,000 PUSD)
    RelayerA->>Postern: Preflight simulateTransaction (pool cash = 2,500) -> PASSES
    Note over Pool: Borrower drains 2,000 PUSD -> pool cash drops to 500 PUSD!
    RelayerA->>Postern: Submits prepared Tx 1 (ledger 6406644)
    Postern->>Pool: Invokes withdraw_available(1,000) -> attempts 500 partial fill
    Postern--xRelayerA: ABORT #10 GainBelowFloor (500 < 1,000) -> Atomic Rollback!
    Note over Pool,Lender: Deposit still 2,500 · Balance still 0 · Signed auth STILL VALID
    Note over Pool: Borrower repays 2,000 PUSD -> pool cash restored to 2,500 PUSD
    RelayerB->>Postern: Submits BYTE-IDENTICAL SorobanAuthorizationEntry (ledger 6406649)
    Postern->>Pool: Invokes withdraw_available(1,000) -> pays 1,000 PUSD directly to Lender
    Postern-->>RelayerB: SUCCESS + ExitReceipt (gain = 1,000 PUSD, ticket marked Used)
```

---

## ✅ Verified Public Stellar Testnet Proofs

Every transaction below ran on **public Stellar Testnet (Protocol 30)** using freshly generated disposable identities (zero secrets anywhere in the repository). All XDR envelopes, results, diagnostic events, and Ed25519 signatures are checked in and verifiable **100% offline** via `npm run verify`.

- **Canonical 30.1.0 Controlled Deployment**: `CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`
- **Optimized Spec-Shaken Wasm Hash (`6,218 bytes`)**: `bafe36ffccf61e5f4c2227916231125f757b0f79eb22fbdf0dc49bd1d87300f6`
- *Note: Companion proofs in [docs/live-evidence.md](docs/live-evidence.md) (archived Blend V2, CAP-85, OpenZeppelin SEP-56, browser handoff) include earlier Testnet deployments of the same contract architecture; all exact contract IDs and XDR are preserved.*

| # | Validation | Ledger | Observed On-Chain Result | Public Explorer & Artifact |
| :-: | :--- | ---: | :--- | :--- |
| **1** | **Included Failure + Floor Rollback** | `6406644` | Preflight passed at `2,500 PUSD` cash; cash dropped to `500`; Relayer A submitted prepared tx → **included `FAILED`** (`#10 GainBelowFloor`). Deposit (`2,500`), balance (`0`), and ticket (`unused`) rolled back completely. | [Stellar Expert](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [XDR](evidence/testnet-demo.json) |
| **2** | **Byte-Identical Retry (Unrelated Fee Payer)** | `6406649` | After repayment, unrelated Relayer B submitted the **byte-identical** `SorobanAuthorizationEntry` → **`SUCCESS`**, paid exactly **`1,000 PUSD`** to lender. | [Stellar Expert](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) · [XDR](evidence/testnet-demo.json) |
| **3** | **Side-by-Side 400 PUSD Write-Off Proof** | `6406663` | From the **exact same `600 PUSD` post-write-off state**: (A) Postern safe preflight **refused** `600 < 990` and preserved the position; (B) a separate **plain pre-signed withdrawal** landed from Relayer B, silently taking the `600 PUSD` haircut (`400` loss) and closing the position. | [Write-off](https://stellar.expert/explorer/testnet/tx/e977ea2960d2cbb9e3fa4836caf3957ead1326e696db71cb17e9f9694bfc4776) · [Plain Tx](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |
| **4** | **Durable Cancellation & Replay Protection** | `6406652` | On-chain `cancel()` marked ticket in persistent storage (`max_ttl`); preflight rejected cancelled exit (`#4 TicketCancelled`). Replay of used auth (`Auth, ExistingValue`) and fresh nonce with same ticket (`#5 TicketAlreadyUsed`) both rejected. | [Cancel Tx](https://stellar.expert/explorer/testnet/tx/ad1021e7b1497574d617d7503d5323ec0ee5730b16b60a2ebc0196c45d4cff6b) · [XDR](evidence/testnet-demo.json) |
| **5** | **Early Mode (`cash_below` Trigger)** | `6406657` | Pre-signed offline with `cash_below = 1,000`: blocked at `1,500` cash (`#8 CashNotBelowThreshold`), then landed automatically when cash fell to `900`, paying **`500 PUSD`**. | [Early Tx](https://stellar.expert/explorer/testnet/tx/96d194b389f75aeb6e631026e07d31303d7665829076f51aba05944ca3430113) · [XDR](evidence/testnet-demo.json) |
| **6** | **Unmodified Blend V2 Testnet Pool** | `6406254` / live | Adapter landed a **`4 XLM`** withdrawal from live Blend V2 (`CCEBVDYM...HPQ44HGF`) via an unrelated fee payer, matching Blend's `withdraw` event and XLM SAC transfer. | [Adapter Smoke](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Archived XDR](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| **7** | **OpenZeppelin SEP-56 Vault (`v0.8.0`)** | live | Unrelated fee payer landed both asset `withdraw` (`1 XLM`) and share `redeem` (`2 XLM`) against unmodified OpenZeppelin `fungible-vault`. | [Withdraw](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) · [Redeem](https://stellar.expert/explorer/testnet/tx/35e411f9c3eca39800eedcfd9b88cb8c1e3bbb94f76ff5f5995e6958309dd719) |
| **8** | **Live Protocol 30 CAP-85 Tag Swap** | `6406325` | Moving a pool's CAP-85 executable tag to different Wasm caused preflight rejection (`#7 CodeHashMismatch`); restoring the original hash let the exact same signed exit pay `1,000 XLM`. | [Tag Swap](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Payout](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |
| **9** | **Browser-to-Independent-CLI Handoff** | live | Browser signed Wait exit on empty pool (auto-submit off), exported JSON; standalone CLI watcher observed two empty-pool refusals, then landed **`1,000 XLM`** from an independent fee payer upon repayment. | [Handoff Payout](https://stellar.expert/explorer/testnet/tx/d7a2a44501d87d24d13835f383d60ecf9848436d29f2db76732320ed25811c1c) · [Log & XDR](docs/evidence/browser-watcher-handoff.json) |

> [!NOTE]
> **Measured Testnet Fees:** Controlled run charged fee payers `0.0015983 XLM` for the included failure and `0.0288304 XLM` for the payout; the Blend V2 payout charged `0.0061863 XLM` (TTL rent extensions can raise fees depending on entry lifetime).

<details>
<summary><strong>🔗 Full Audit Index: All 49 Real Stellar Testnet Transactions (Direct Stellar.Expert Links)</strong></summary>

Every hash below is a real transaction executed on **public Stellar Testnet** and archived in this repository (click any link to inspect the live result on Stellar.Expert).

#### 1. Canonical Controlled Testnet Demo — 16 Transactions ([evidence/testnet-demo.json](evidence/testnet-demo.json))
| # | Role | Ledger | Direct Explorer Link |
| :-: | :--- | ---: | :--- |
| 1 | Deploy Postern Wrapper (`CBXSEN44…LWETQH`) | `6406636` | [3ee3f91e…95be90ed ↗](https://stellar.expert/explorer/testnet/tx/3ee3f91e38a4f503919123548cf28474038c0e0416ae0b28ec3037ef95be90ed) |
| 2 | Deploy PUSD SEP-41 Test Token | `6406637` | [d9937dad…39f77fec ↗](https://stellar.expert/explorer/testnet/tx/d9937dad560f1b5f403485b046430886b5bc8ef916bf063903fd4b2239f77fec) |
| 3 | Deploy LendingFixture Pool | `6406638` | [053fb5fd…347ccac9 ↗](https://stellar.expert/explorer/testnet/tx/053fb5fdb7193b72fa30a526c4b081eddd5980b075fd119fc9c58293347ccac9) |
| 4 | Mint PUSD to Lender | `6406639` | [ebefaf1e…bdec63e ↗](https://stellar.expert/explorer/testnet/tx/ebefaf1eba7695ef5d1c12d324f5f78285545dfd915d2a1345c4f8da0bdec63e) |
| 5 | Mint PUSD to Borrower | `6406640` | [0d0e3516…2852a36 ↗](https://stellar.expert/explorer/testnet/tx/0d0e35167557b32bd7e8ce64e6a262f78cf884d6a522555a94b7808492852a36) |
| 6 | Lender Deposit (`2,500 PUSD`) | `6406641` | [c2446aae…6c25fc ↗](https://stellar.expert/explorer/testnet/tx/c2446aae2b3dc37d54e963957386efe7e2163434bc39af588c27e6dbf56c25fc) |
| 7 | Borrower Liquidity Drain (`2,000 PUSD`) | `6406642` | [915b81a3…de94f005 ↗](https://stellar.expert/explorer/testnet/tx/915b81a39ba94716c17e1d4cc28501855a754fe1bc01fece174763adde94f005) |
| 8 | **Tx 1 Included On-Chain Failure (`#10 GainBelowFloor`)** | `6406644` | [602ea906…67a0b26 ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) |
| 9 | Borrower Liquidity Repayment (`2,000 PUSD`) | `6406646` | [15cb08a1…ec80b65 ↗](https://stellar.expert/explorer/testnet/tx/15cb08a116131f2b439e283e3cd6970256f8de6d6b4bbd53a75226e21ec80b65) |
| 10 | **Tx 2 Byte-Identical Retry Success (`+1,000 PUSD`, Relayer B)** | `6406649` | [28421319…9af7cb03 ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| 11 | **Durable On-Chain Ticket Cancellation** | `6406652` | [ad1021e7…d4cff6b ↗](https://stellar.expert/explorer/testnet/tx/ad1021e7b1497574d617d7503d5323ec0ee5730b16b60a2ebc0196c45d4cff6b) |
| 12 | Early-Mode Liquidity Drop Borrow | `6406654` | [7b18cb98…8455df6 ↗](https://stellar.expert/explorer/testnet/tx/7b18cb98abb11a4acc77e5c9c25e6851e70af7c491a31277ee794a47b8455df6) |
| 13 | **Early-Mode Triggered Exit Landed (`+500 PUSD`)** | `6406657` | [96d194b3…4ca3430113 ↗](https://stellar.expert/explorer/testnet/tx/96d194b389f75aeb6e631026e07d31303d7665829076f51aba05944ca3430113) |
| 14 | **400 PUSD Bad-Debt Write-Off Event** | `6406659` | [e977ea29…fc4776 ↗](https://stellar.expert/explorer/testnet/tx/e977ea2960d2cbb9e3fa4836caf3957ead1326e696db71cb17e9f9694bfc4776) |
| 15 | Post-Write-Off Liquidity Repayment | `6406660` | [5ab4895e…e529b5ce ↗](https://stellar.expert/explorer/testnet/tx/5ab4895e244c5ec2d7c34e495762e446e529b5ce23217ef3e66fcc99a18e6c446) |
| 16 | **Plain Unwrapped Exit Comparison (Took 600 vs 990 Loss)** | `6406663` | [0142201d…84011b ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |

#### 2. Protocol 30 CAP-85 ExternalRef Tag-Swap Proof — 14 Transactions ([docs/evidence/cap85-testnet.json](docs/evidence/cap85-testnet.json))
| # | Role | Direct Explorer Link |
| :-: | :--- | :--- |
| 17 | Upload Pool Wasm | [54ef06c0…18805dda ↗](https://stellar.expert/explorer/testnet/tx/54ef06c04b0c905f2bbc7470ea0016dec06bb0f1b9b4297804e7d51818805dda) |
| 18 | Upload CAP-85 Ref Owner Wasm | [48ce39af…ddd225fc ↗](https://stellar.expert/explorer/testnet/tx/48ce39af5bb42f7d96339af37c52699f52c6f3e528bb7073cde8d906ddd225fc) |
| 19 | Deploy CAP-85 Ref Owner | [5caeef58…af033b4 ↗](https://stellar.expert/explorer/testnet/tx/5caeef58a9de41df591b939e846f8baed9671ece25e9c9aa1f89c6110af033b4) |
| 20 | Publish Original Executable Tag | [5ecf1d59…f91e28f ↗](https://stellar.expert/explorer/testnet/tx/5ecf1d593dfce5aebf01114eaea528c1e458b0acf585ba3f60d1b4d4ef91e28f) |
| 21 | Deploy CAP-85 ExternalRef Pool | [87d99155…fb7ed5ab ↗](https://stellar.expert/explorer/testnet/tx/87d99155330590a1029c01b809ffc7012c8877134bc49d0170cb2b8ffb7ed5ab) |
| 22 | Supply Liquidity (`1,000 XLM`) | [74b7df31…363a2cf ↗](https://stellar.expert/explorer/testnet/tx/74b7df3176c08eeeab5229f127b2b899ecf625e778f6c0ab33a1ceef1363a2cf) |
| 23 | Initial Pool Drain | [c7667e3c…123ed25f ↗](https://stellar.expert/explorer/testnet/tx/c7667e3c7ece9a57a38583050abb0c65b9f9460014be4aa8fd740cd9123ed25f) |
| 24 | Preflight Liquidity Repay | [0c696b1f…c8fe32a ↗](https://stellar.expert/explorer/testnet/tx/0c696b1fc0b5cb135eecd96c99799d9a94ddf7d8908081d134d6c2ae3c8fe32a) |
| 25 | **Swap CAP-85 Tag to New Wasm (Blocked `#7 CodeHashMismatch`)** | [55d2f955…4ad142b ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) |
| 26 | Restore Original CAP-85 Tag | [fd2c03b5…cfb841 ↗](https://stellar.expert/explorer/testnet/tx/fd2c03b5d641893bdd241ce29f8a2a1c793e0401ac12bda58e759abcb0cfb841) |
| 27 | Post-Preflight Liquidity Drain | [4d40b938…edc8ff5 ↗](https://stellar.expert/explorer/testnet/tx/4d40b9382d6236fda5f39fe416b68a7af99ddd91d9c62ef40702a4206edc8ff5) |
| 28 | **Included On-Chain Failure on CAP-85 Pool** | [7e709fa2…3b3951fa ↗](https://stellar.expert/explorer/testnet/tx/7e709fa217ad661f89ac2f1aa0f3c6e30e953324b267eaf27d6786d03b3951fa) |
| 29 | Liquidity Repayment | [e8c1db79…b27aa92e ↗](https://stellar.expert/explorer/testnet/tx/e8c1db7916eb5463d2535475393fc04e1dad3032ad3048b824080b38b27aa92e) |
| 30 | **Restored CAP-85 Byte-Identical Payout (`+1,000 XLM`)** | [cdfdafa7…89e456 ↗](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |

#### 3. Independent Public RPC Retry Proof — 9 Transactions ([docs/evidence/public-rpc-retry.json](docs/evidence/public-rpc-retry.json))
| # | Role | Direct Explorer Link |
| :-: | :--- | :--- |
| 31 | Upload Pool Wasm | [3cb60267…500d8e0d ↗](https://stellar.expert/explorer/testnet/tx/3cb602677e89c2330fae555bc506d38b196c504d7f809a2e93d08c3f500d8e0d) |
| 32 | Deploy Pool | [3c0a8f95…b59b3fa5 ↗](https://stellar.expert/explorer/testnet/tx/3c0a8f958f24c2e9f2b7460b88cf00bdbcadcbdb335de70bd54b8e7cb59b3fa5) |
| 33 | Supply Liquidity (`1,000 XLM`) | [5466c2a3…199533cb ↗](https://stellar.expert/explorer/testnet/tx/5466c2a37191e0acf3ec67524bdfa74496ce08831869f3ba322610bf199533cb) |
| 34 | Initial Drain | [96b9ecdc…3d8b4be9 ↗](https://stellar.expert/explorer/testnet/tx/96b9ecdc547b3bab269d87f02923d46f73f80d821f468559acedc7f03d8b4be9) |
| 35 | Preflight Repay | [1dbabcb5…cb69e228 ↗](https://stellar.expert/explorer/testnet/tx/1dbabcb519effd9c750e879ec301270095c75605cc0d859c9402b313cb69e228) |
| 36 | Drain After Preflight | [d41a6123…bc807e80 ↗](https://stellar.expert/explorer/testnet/tx/d41a6123694b43ca36d347b1149146f81c988e9695f942c0cc770b39bc807e80) |
| 37 | **Included On-Chain Failure** | [f3d849d2…efd7e0c ↗](https://stellar.expert/explorer/testnet/tx/f3d849d2a19fb5c9b5277a93ab396e01cc36eedb0585c38667b9b7c0fefd7e0c) |
| 38 | Repay Pool | [40427ad1…62c95265 ↗](https://stellar.expert/explorer/testnet/tx/40427ad146d8cb296ca75d3c953d5664e6ed787fe8838e8e05acb60862c95265) |
| 39 | **Byte-Identical Retry Landed (`+1,000 XLM`)** | [c978673b…6108d0a8 ↗](https://stellar.expert/explorer/testnet/tx/c978673bf9f21ea7855e4730ab924c689c6b90a00dbe5bd56678d3246108d0a8) |

#### 4. Unmodified Blend V2, OpenZeppelin SEP-56 & Browser-to-CLI Handoff — 10 Transactions
| # | Suite & Role | Direct Explorer Link |
| :-: | :--- | :--- |
| 40 | Blend V2 · Upload Wrapper Wasm ([blend-testnet.json](docs/evidence/blend-testnet.json)) | [b0e8755f…47eb675c ↗](https://stellar.expert/explorer/testnet/tx/b0e8755f8d8c9927b921f206b5395a6ac33eabc25c78ff05814323f447eb675c) |
| 41 | Blend V2 · Deploy Wrapper | [b8aad25b…4f1d0a91 ↗](https://stellar.expert/explorer/testnet/tx/b8aad25b03eaf913690459e3eb2ca7482fa32267612ab391c99a81ea4f1d0a91) |
| 42 | Blend V2 · Supply Liquidity to Live Pool | [59ccfe40…8636805 ↗](https://stellar.expert/explorer/testnet/tx/59ccfe40a4c56fbf224d1b216f417ef7b1a84e3a4b9d4626aed6265818636805) |
| 43 | **Blend V2 · Archived Unrelated Fee-Payer Exit (`+4 XLM`)** | [a0a35757…2dbb94b ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| 44 | **Blend V2 · Live Adapter Smoke Exit (`+4 XLM`)** | [e5850330…38b4aa ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| 45 | SEP-56 · Deploy OpenZeppelin Vault ([sep56-testnet.json](docs/evidence/sep56-testnet.json)) | [71ff9fb7…f5acd17 ↗](https://stellar.expert/explorer/testnet/tx/71ff9fb7ee862130916c86e6a439a87afaf51c3da02336c2163c09304f5acd17) |
| 46 | SEP-56 · Deposit into Vault | [834ca6a1…ccb868a ↗](https://stellar.expert/explorer/testnet/tx/834ca6a1b51c0aca2e5cc72baaf5bc7575550e36ca4b7f3230fe2a197ccb868a) |
| 47 | **SEP-56 · Unrelated Fee-Payer `withdraw` (`+1 XLM`)** | [ddb2327c…bc236bd ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) |
| 48 | **SEP-56 · Unrelated Fee-Payer `redeem` (`+2 XLM`)** | [35e411f9…9dd719 ↗](https://stellar.expert/explorer/testnet/tx/35e411f9c3eca39800eedcfd9b88cb8c1e3bbb94f76ff5f5995e6958309dd719) |
| 49 | **Browser-to-CLI Handoff Payout (`+1,000 XLM`)** ([handoff.json](docs/evidence/browser-watcher-handoff.json)) | [d7a2a445…811c1c ↗](https://stellar.expert/explorer/testnet/tx/d7a2a44501d87d24d13835f383d60ecf9848436d29f2db76732320ed25811c1c) |
| 50 | **Live Cloud Relayer (Vercel → Azure VM `GCENJU…U5MC`) Exit (`+25 XLM`)** | [133f2ade…11f6ca ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |

</details>

---

## 📈 Market Fit, Addressable TVL & Business Model

*Reproduce live anytime via `node scripts/market/stellar-tam.mjs` ([saved Dec 24, 2026 DefiLlama + Horizon snapshot](docs/evidence/stellar-defi-tam.json) · [full analysis & outreach kit](docs/market-field-notes.md)).*

### Who Uses Postern & Why Today (3 Clear Personas)

| Persona | Exact Pain Today | How Postern Fits Without Friction |
| :--- | :--- | :--- |
| **1. Blend V2 Lenders** *(USDC / XLM / EURC)* | Pool hits 99–100% utilization for hours (Nov 2: `53.88 USDC` for 2.5h) or bad debt silently clamps payouts. | Connect Freighter on **[postern-phi.vercel.app](https://postern-phi.vercel.app)** → **Connect Live Blend V2 Pool** → sign once with `min_gain` floor; Azure relayer lands it when cash returns. |
| **2. Dashboards & Wallets** *(Smoothie, Meru, Varial)* | Want "Protected Auto-Exit" retention without custody liability or expensive relayer gas. | Drop in `<50 lines` of `@postern/sdk` ([`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)) and sponsor `0.00619 XLM`/exit (`61.86 XLM` per 10,000 exits). |
| **3. SEP-56 Curators & AI Risk Agents** *(DeFindex, Gami, Upshift)* | Need automated strategy unwinds without holding lender keys or risking silent haircuts / CAP-85 upgrades. | Run a zero-custody risk agent ([`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs)) that verifies offline bundles and executes atomically against unmodified Blend V2 or SEP-56 contracts. |

### Addressable Market on Stellar (Unmodified Protocols)

| Market Segment | Live TVL (DefiLlama) | Postern Adapter Status |
| :--- | ---: | :--- |
| **Blend Pools V2** *(51.87% of Stellar's `$183.02M` DeFi TVL)* | **$94.93M** | ✅ **Proven live** (`buildBlendExit`) — includes Fixed v2.1 XLM (`$83.87M`), Fixed USDC (`$8.62M`), and **Fixed v2.1 USDC (`$1.49M` @ `6.58% APY`, 43h >95% utilization)** |
| **DeFindex & SEP-56 Yield Vaults** *(+ Templar `$10.82M`, Gami `$42.14M`, Upshift `$238.99M`)* | **$17.63M+** *(non-additive)* | ✅ **Proven live** on unmodified OpenZeppelin SEP-56 (`buildSep56WithdrawExit` / `buildSep56RedeemExit`) |

*Note: Curator/aggregator TVLs (Upshift, Gami Labs, DeFindex) are not summed on top of Blend Pools V2 because they allocate into underlying Blend pools.*

### Measured Relayer Unit Economics & 3-Tier Off-Chain Business Model

Postern's smart contract is intentionally **immutable, adminless, and 0% fee** (zero on-chain rent extraction). Monetization and relayer sponsorship live cleanly off-chain, enabled by Stellar's ultra-low fees:

- **Measured on-chain fees:** `0.00619 XLM` (`61,863 stroops`) for a live **Blend V2** exit ([tx `e58503…`](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa)) and `0.00367 XLM` (`36,745 stroops`) for a live **Azure-relayed** exit ([tx `133f2a…`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca)) → **10,000 Blend V2 exits cost just `61.86 XLM`** (~$6–$15 total!).
- **Measured cloud footprint:** Our live Azure relayer ([relayer-server.ts](src/server/relayer-server.ts)) runs in **`~93 MB` RAM** on a single low-cost VM (`$4–$10/mo`) and idles at **`0` RPC calls/min**.
- **3-Tier GTM Model:**
  1. **Self-Hosted Public Good (Free):** Any lender runs `@postern/sdk` + `npm run watch` (zero lock-in).
  2. **B2B2C Dashboard & Wallet Sponsorship (`$49–$199/mo` SaaS — Primary Wedge):** Frontends like **Smoothie** or wallets like **Meru** drop in `<20 lines` of `@postern/sdk` to offer 1-click **"Arm Protected Exit"** while sponsoring `~0.006 XLM` landing fees as a user-retention feature.
  3. **Curator & Institutional Policy Guardrails (`$499–$1,500/mo` SaaS):** Multi-pool `Early`-mode watchers, CAP-85 upgrade alerts, and redundant SLAs for **DeFindex**, **Gami Labs**, and Stellar treasuries.

---

## 🌐 How the Stellar Ecosystem Can Use Postern

Postern is designed as a **zero-permission, composable Soroban primitive**—no pool needs to integrate Postern first.

| Ecosystem Role | How They Plug In | Concrete Integration Path |
| :--- | :--- | :--- |
| **Blend V2 Lenders** | Protect idle USDC/XLM/EURC positions against utilization lockups and write-downs without trusting a bot | Use the browser UI or SDK to sign a `SignedExitBundle` (`buildBlendExit` + `signExit`), then run `npm run watch -- bundle.json` or hand off to a trusted watcher |
| **Portfolio Dashboards** *(e.g. Smoothie)* | Add a zero-custody **"Arm Exit"** button next to live Blend positions without ever touching private keys | Construct the exact Blend auth tree offline with `buildBlendExit`, let the user sign, and export JSON or route to an optional relayer |
| **Stellar Wallets** *(e.g. Varial / SEP-43)* | Let users sign detached `SorobanAuthorizationEntry` exits via `signAuthEntry` with clear floor & expiry display | Pass `signAuthEntry` callback directly into `signExit(built, signingCallback)` |
| **Vault Curators & Aggregators** *(e.g. DeFindex / SEP-56)* | Add fail-closed payout floors and CAP-85 code-hash guardrails to automated strategy unwinds | Use `buildBlendExit`, `buildSep56WithdrawExit`, or `buildSep56RedeemExit` with `PosternLedgerWatcher` |

### Standalone TypeScript SDK (`@postern/sdk`) — Install from GitHub Releases

Install the packaged ESM + TypeScript SDK directly from **[GitHub Releases (`v0.1.0`)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)** (full `.d.ts` types, Blend V2 & SEP-56 adapters, `PosternLedgerWatcher`, and `PosternRelayerClient` included — see [packages/sdk/README.md](packages/sdk/README.md)):

```sh
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.0/postern-sdk-0.1.0.tgz @stellar/stellar-sdk
```

```ts
import { PosternClient, randomBytes32Hex } from "@postern/sdk";
import {
  BLEND_V2_TESTNET_POOL_ID, TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit,
} from "@postern/sdk/adapters";

const client = new PosternClient(); // Defaults to Stellar Testnet + live Postern contract + Cloud Relayer
const [{ wasmHashHex }, latestLedger] = await Promise.all([
  client.resolveTargetWasmHash(BLEND_V2_TESTNET_POOL_ID),
  client.getLatestLedger(),
]);

// 1. Lender builds & signs 100% OFFLINE (works with Keypair or Freighter SigningCallback)
const built = buildBlendExit({
  posternId: client.posternId, signer: lender.publicKey(), asset: TESTNET_NATIVE_XLM_SAC_ID,
  amount: 40_000_000n, minGain: 40_000_000n, cashBelow: null, // set cashBelow for Early mode
  code: wasmHashHex, validUntil: latestLedger + 500, ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender); // Portable JSON — ZERO secrets

// 2. Submit to the hosted Cloud Relayer OR land directly from any unrelated fee payer
const relayed = await client.submitToRelayer(bundle);
// Or self-hosted: const result = await client.tryLand(unrelatedFeePayer, bundle);
```

---

## ⏱️ 90-Second Judge Verification

See [docs/judge-demo.md](docs/judge-demo.md) for the exact step-by-step judging script.

### Option A — 100% Offline Cryptographic Verification (~3 seconds, no RPC needed)
```sh
npm ci
npm run verify
```
Recomputes every transaction envelope hash, validates Ed25519 signatures over `HashIdPreimage`, checks byte-identical authorization XDR across failed/succeeded envelopes, verifies `ExitReceipt` events & return values, checks the side-by-side 400 PUSD write-off proof, verifies CAP-85, OpenZeppelin SEP-56, and Blend V2 XDR (`scripts/verify-blend.mjs`), and enforces zero-secret hygiene.

### Option B — Full Live Public Testnet Reproduction (~2.5 minutes)
```sh
rustup target add wasm32v1-none
npm ci
npm run demo
```
Automatically builds any missing Wasm artifacts (requires Stellar CLI 30.1.0+ on `PATH`), funds 5 disposable Testnet accounts via Friendbot, deploys fresh contracts, executes every validation live on public Stellar Testnet, and refreshes `evidence/`.

### Option C — Live Cloud Web App or Local Interactive Dashboard
- **Live Cloud Deployment (Vercel + Azure Testnet Relayer):** **[https://postern-phi.vercel.app](https://postern-phi.vercel.app)** *(zero setup — connect Freighter on Testnet or try the 1-click sandbox immediately; signed exits can be landed autonomously by the live Azure unrelated relayer `GCENJU…U5MC`)*.
- **Run Locally (100% standalone, zero cloud dependency):**
```sh
npm run dev:web
```
- **100% On-Chain Freighter Mode:** Click **Connect Wallet** (Stellar Testnet) to unlock pure on-chain mode (all sandbox UI disappears). Deploy an XLM pool or load any Testnet contract ID, deposit, borrow to 0 cash, sign an exit via Freighter `signAuthEntry`, repay, and land or cancel on-chain.
- **1-Click Testnet Sandbox (No Wallet Needed):** Click **Try a 1-click Testnet sandbox** to spin up disposable Testnet accounts, test **Wait** and **Early** modes, or download portable JSON bundles for `npm run watch -- /path/to/postern-*.json`.
- **Activity & Offline Verifier (`#/exits`):** Inspect any signed bundle locally with `inspectBundleOffline()`—edit 1 character in the JSON to watch Ed25519 verification fail closed with zero RPC calls.
- **Dark & Light Modes + Mobile Dock:** Includes an Apple Liquid Glass theme switcher and responsive mobile bottom navigation dock.

---

## 🚀 Quick Start & All Commands

**Prerequisites:** Node.js `24+`, Rust with `wasm32v1-none`, and Stellar CLI `30.1.0+` on `PATH` (required by `soroban-sdk 30.1.0` spec shaking).

| Command | Description |
| :--- | :--- |
| `npm run verify` | **Offline** cryptographic & XDR verification of all checked-in Testnet proofs (zero RPC). |
| `npm run demo` | Reproducible end-to-end public Testnet demo (deploys fresh stack & refreshes `evidence/`). |
| `npm run dev:web` | Launch the interactive one-page Testnet dashboard (`http://127.0.0.1:5173`). |
| `npm run build:web` | Build the production static bundle (`dist/`) via Vite. |
| `npm run blend:smoke` | Live Testnet test: supply 5 XLM to Blend V2, exit 4 XLM via Postern from a separate fee payer. |
| `npm run watch -- <bundle.json> [--once]` | Run the ledger-close watcher with safe retry, Early-mode cash precheck, and failure cap. |
| `npm run build:contracts` | Build spec-shaken optimized Soroban Wasm binaries (`stellar contract build`). |
| `npm run test:contracts` | Run all **12 Rust contract unit tests** (CAP-85, durable cancel, floor rollback, replay, early mode). |
| `npm run build:ts && npm run test:ts` | Strict TypeScript typecheck + **11 offline Vitest SDK/adapter/watcher tests**. |
| `npm run build:sdk && npm run pack:sdk` | Compile standalone `@postern/sdk` (`dist-sdk/`) and pack `.tgz` / `.zip` + `SHA256SUMS.txt` release artifacts. |
| `npm run relayer` | Start the lightweight self-hosted Testnet unrelated relayer & ledger-close HTTP backend. |
| `npm run fixture -- <deploy\|redeploy\|ttl\|status>` | Manage Testnet fixture deployments and extend contract instance/code TTLs. |

---

## 📖 Complete A-to-Z Technical Reference

<details>
<summary><strong>1. Smart Contract API, ExitReceipt & Error Codes (<code>contracts/postern</code>)</strong></summary>

```rust
pub struct ExitTerms {
    pub token: Address,
    pub min_gain: i128,
    pub cash_below: Option<i128>,
    pub code: BytesN<32>,
    pub valid_until: u32,
    pub ticket: BytesN<32>,
}

pub fn exit(
    env: Env,
    signer: Address,
    target: Address,
    func: Symbol,
    args: Vec<Val>,
    terms: ExitTerms,
) -> Result<i128, PosternError>;

pub fn cancel(env: Env, signer: Address, ticket: BytesN<32>) -> Result<(), PosternError>;
pub fn is_cancelled(env: Env, signer: Address, ticket: BytesN<32>) -> bool;
pub fn is_used(env: Env, signer: Address, ticket: BytesN<32>) -> bool;
```

**Emitted `ExitReceipt` event** (topics: `["postern", "exit", signer, target]`):
`func`, `token`, `min_gain`, `valid_until`, `before_balance`, `after_balance`, `gain`, `target_cash_before`, `code`, `ticket`, `ledger`.

| Code | `PosternError` Variant | Retryable? | Meaning |
| :-: | :--- | :-: | :--- |
| `#1` | `InvalidTerms` | ❌ Terminal | Non-positive `min_gain`/`cash_below` or invalid self/duplicate address. |
| `#2` | `Expired` | ❌ Terminal | Current ledger exceeds `terms.valid_until`. |
| `#3` | `ExpiryExceedsMaxTtl` | ❌ Terminal | `valid_until` exceeds `max_live_until_ledger()` (cannot outlive durable cancel). |
| `#4` | `TicketCancelled` | ❌ Terminal | `(signer, ticket)` was cancelled via `cancel()`. |
| `#5` | `TicketAlreadyUsed` | ❌ Terminal | `(signer, ticket)` already executed (blocks replay even under a fresh nonce). |
| `#6` | `InvalidTargetExecutable` | ❌ Terminal | Target is not a deployed Wasm contract (e.g., Account or SAC). |
| `#7` | `CodeHashMismatch` | ❌ Terminal | Target's resolved Wasm hash (incl. CAP-85 ref) does not match `terms.code`. |
| `#8` | `CashNotBelowThreshold` | ✅ Retryable | Early mode: `token.balance(&target) >= cash_below`. |
| `#9` | `BalanceOverflow` | ✅ Retryable | Checked balance subtraction failed. |
| `#10` | `GainBelowFloor` | ✅ Retryable | `after_balance - before_balance < min_gain` — atomic rollback preserves deposit & auth. |

*SDK error classification inspects the **originating `contractId`** in Soroban diagnostic events (`originContractError`) so a nested target pool error with a colliding numeric code (e.g., `PoolError::InsufficientLiquidity = #3`) is never misclassified as Postern's terminal `#3 ExpiryExceedsMaxTtl`.*

</details>

<details>
<summary><strong>2. Security Model &amp; Invariants</strong></summary>

1. **Immutable & Adminless**: No `__constructor` admin, no upgrade function, no pause switch, no fee receiver, and zero token custody.
2. **Fail-Closed Auth Binding**: `signer.require_auth()` binds `(signer, target, func, args, terms)` plus nested target sub-invocations into one portable `SorobanAuthorizationEntry`.
3. **CAP-85 Double-Checked Code Pinning**: `target.executable()` resolves both direct Wasm contracts and Protocol 28+ CAP-85 `ExternalRef` tags. Postern checks it fail-fast before reading token balances **and re-checks immediately before `env.invoke_contract`** so zero external calls can alter the target executable between check and invocation.
4. **Checks-Effects-Interactions (CEI)**: `(signer, ticket)` is written as `TicketState::Used` in persistent storage **before** calling `target`, preventing reentrancy while rolling back atomically on any failure.
5. **TTL-Bounded Durable Cancellation**: `cancel(signer, ticket)` writes `TicketState::Cancelled` to **persistent** storage and extends its TTL to `env.storage().max_ttl()`. `exit` enforces `valid_until <= env.ledger().max_live_until_ledger()`, guaranteeing no signed exit can ever outlive a cancellation.
6. **Zero Secrets Hygiene**: All Testnet demos and browser flows use disposable generated identities; `npm run verify` explicitly scans all evidence JSON for Stellar secret key patterns (`S[A-Z2-7]{55}`).

</details>

<details>
<summary><strong>3. Repository Architecture (A to Z)</strong></summary>

```text
postern/
├── contracts/
│   ├── postern/                # Immutable adminless Soroban wrapper (6.2 KB) + 12 Rust tests (incl. CAP-85)
│   ├── lending-fixture/        # Controlled pool fixture (deposit, borrow, repay, withdraw, withdraw_available, write_off, upgrade)
│   └── test-token/             # Minimal SEP-41 test token (PUSD)
├── src/
│   ├── sdk/                    # Core TS SDK: buildExit, signExit, prepareExitTransaction, tryLand, cancelExit, resolveTargetWasmHash, inspectBundleOffline
│   ├── adapters/               # Offline auth-tree builders: blend.ts (Blend V2), sep56.ts (SEP-56), fixture.ts
│   ├── watcher/                # PosternLedgerWatcher (ledger-close polling, Early-mode cash precheck, safe retry, failure cap)
│   ├── cli/                    # demo.ts, verify.ts, watch.ts, fixture.ts, blend-smoke.ts
│   └── web/                    # One-page Testnet dashboard (Wait, Early, Cancel, Download, live polling)
├── tests/                      # 10 offline Vitest unit tests (SDK, adapters, watcher, origin-contract error classification)
├── evidence/                   # Reproducible controlled Testnet XDR, signed bundle, and deployment manifest
├── docs/
│   ├── judge-demo.md           # 90-second judging walkthrough & outreach prompt
│   ├── live-evidence.md        # Independent Blend V2, CAP-85, OpenZeppelin SEP-56, retry, and browser-to-CLI proofs
│   ├── blend-demand.md         # 1,802-hour Lendwise series & 4,320-ledger Stellar archive audit (reproducible scripts)
│   ├── market-field-notes.md   # Incident/design/distribution research, counterevidence, and pilot criteria
│   └── evidence/               # Archived JSON XDR proofs & market data snapshots
└── scripts/
    ├── verify-blend.mjs        # Standalone offline verifier for the archived Blend V2 XDR proof
    └── market/                 # Reproducible Lendwise hourly & AWS Stellar ledger-archive audit scripts
```

</details>

---

## 🔍 Honest Scope, Counterevidence & Roadmap

We intentionally report both what is proven and what remains open:

- **What is proven today:** Complete immutable Soroban 30.1.0 contract, standalone `@postern/sdk` v0.1.0 (GitHub Release) with Blend V2 & SEP-56 adapters, ledger-close watcher, live cloud deployment (**Vercel frontend + Azure Testnet relayer** at `~93 MB` RAM), **23 automated unit tests (12 Rust + 11 TS)**, **50 verified public Stellar Testnet transactions** (including unmodified Blend V2, OpenZeppelin SEP-56, CAP-85 tag swap, side-by-side 400 PUSD write-off comparison, browser-to-CLI handoff, and live Azure relayer landing), reproducible DefiLlama TAM snapshot (`$94.93M` Blend Pools V2 = `51.87%` of Stellar's `$183.02M` DeFi TVL), and sourced intraday Blend Fixed v2.1 USDC cash-tightness data (43 hours >95% across 7 runs; 2h31m45s at ~53.88 USDC cash on Nov 2).
- **What remains open before Mainnet:**
  - **Primary User & Maintainer Validation:** Zero external Blend lender or maintainer interviews have been logged yet; the measured Oct–Nov Fixed v2.1 USDC episodes occurred when that reserve was `$43k–$78k` (now `$1.49M`), with `0` included direct withdrawal failures in the 6-hour Nov 2 window, and the clearest `3,730 USDC` sequence was a self-funded collateral unwind. See [docs/market-field-notes.md](docs/market-field-notes.md) for the exact falsifiable pilot criteria and ready-to-send outreach kit.
  - **Multi-Wallet UX Comprehension:** Freighter `signAuthEntry` and `signTransaction` are live at `https://postern-phi.vercel.app`; broader SEP-43 wallet signing comprehension testing (e.g., in Varial) is the next wallet milestone.
  - **Smart-Contract Security Audit:** While relayer unit economics (`0.00619 XLM`/Blend exit, `~93 MB` VM) and the off-chain SaaS sponsorship model are now measured and live, an independent third-party smart-contract audit is required before Mainnet capital.
  - **Early-Mode Physics:** The `cash_below` trigger inspects raw pool token balance (not full solvency), cannot outrun a single-ledger atomic exploit drain, and shared triggers across many lenders could accelerate a bank run.

---

<div align="center">

**Built for Stellar Full Orbit · MIT Licensed · Zero Secrets · 100% Reproducible**

[Judge Walkthrough](docs/judge-demo.md) · [DoraHacks Submission Kit](docs/dorahacks-submission.md) · [Live Testnet Evidence](docs/live-evidence.md) · [Blend Market Audit](docs/blend-demand.md) · [Market & GTM Notes](docs/market-field-notes.md)

</div>
