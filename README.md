<div align="center">

# 🚪 Postern

### **Immutable, Adminless Pre-Signed Lending Exits on Stellar Soroban**

*Sign a lending exit **once** with a minimum payout floor, optional cash trigger, and pinned target Wasm hash.*
*Any unrelated fee payer can land it when the pool meets your terms — funds go **directly** to your Stellar account.*

[![Stellar Protocol](https://img.shields.io/badge/Stellar_Protocol-30-7D00FF?style=for-the-badge&logo=stellar&logoColor=white)](https://stellar.org)
[![Soroban SDK](https://img.shields.io/badge/Soroban_SDK-30.1.0-000000?style=for-the-badge&logo=rust&logoColor=white)](https://developers.stellar.org)
[![CAP-85 Verified](https://img.shields.io/badge/CAP--85-Executable_Hash_Pinned-0EA5E9?style=for-the-badge)](docs/live-evidence.md#cap-85-executable-reference)
[![Security Model](https://img.shields.io/badge/Custody_%26_Admin-Zero-10B981?style=for-the-badge)](#security-model--invariants)
[![Tests](https://img.shields.io/badge/Tests-12_Rust_%2B_10_TS_Passing-22C55E?style=for-the-badge)](#quick-start--all-commands)
[![Offline Verify](https://img.shields.io/badge/XDR_Proofs-Offline_Verifiable-F59E0B?style=for-the-badge)](#90-second-judge-verification)

[Why Postern](#-the-real-problem) •
[How It Works](#-how-postern-works) •
[Live Testnet Proofs](#-verified-public-stellar-testnet-proofs) •
[Ecosystem Integration](#-how-the-stellar-ecosystem-can-use-postern) •
[Quick Start](#-quick-start--all-commands) •
[A–Z Reference](#-complete-a-to-z-technical-reference) •
[Honest Scope](#-honest-scope-counterevidence--roadmap)

</div>

---

> [!IMPORTANT]
> **Built natively for Stellar Full Orbit — zero custody, zero admin keys, zero protocol modifications.**
> Postern wraps **existing, unmodified** Stellar lending pools and vaults (already proven live on Testnet against the real **Blend V2** pool and an **OpenZeppelin SEP-56** vault). Judges can verify every signature, transaction hash, balance delta, and payout receipt **100% offline in seconds** via `npm run verify`.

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

---

## 🌐 How the Stellar Ecosystem Can Use Postern

Postern is designed as a **zero-permission, composable Soroban primitive**—no pool needs to integrate Postern first.

| Ecosystem Role | How They Plug In | Concrete Integration Path |
| :--- | :--- | :--- |
| **Blend V2 Lenders** | Protect idle USDC/XLM/EURC positions against utilization lockups and write-downs without trusting a bot | Use the browser UI or SDK to sign a `SignedExitBundle` (`buildBlendExit` + `signExit`), then run `npm run watch -- bundle.json` or hand off to a trusted watcher |
| **Portfolio Dashboards** *(e.g. Smoothie)* | Add a zero-custody **"Arm Exit"** button next to live Blend positions without ever touching private keys | Construct the exact Blend auth tree offline with `buildBlendExit`, let the user sign, and export JSON or route to an optional relayer |
| **Stellar Wallets** *(e.g. Varial / SEP-43)* | Let users sign detached `SorobanAuthorizationEntry` exits via `signAuthEntry` with clear floor & expiry display | Pass `signAuthEntry` callback directly into `signExit(built, signingCallback)` |
| **Vault Curators & Aggregators** *(e.g. DeFindex / SEP-56)* | Add fail-closed payout floors and CAP-85 code-hash guardrails to automated strategy unwinds | Use `buildBlendExit`, `buildSep56WithdrawExit`, or `buildSep56RedeemExit` with `PosternLedgerWatcher` |

### 10-Line TypeScript SDK Integration (Blend V2 Offline Pre-Sign → Any Relayer Lands)

```ts
import {
  BLEND_V2_TESTNET_POOL_ID, TESTNET_NATIVE_XLM_SAC_ID,
  buildBlendExit, createTestnetServer, randomBytes32Hex,
  resolveTargetWasmHash, signExit, tryLand,
} from "./src/index.js";

const server = createTestnetServer();
const { wasmHashHex } = await resolveTargetWasmHash(server, BLEND_V2_TESTNET_POOL_ID);

// 1. Lender builds & signs 100% OFFLINE (works even when pool is empty or untriggered!)
const built = buildBlendExit({
  posternId, signer: lender.publicKey(), asset: TESTNET_NATIVE_XLM_SAC_ID,
  amount: 40_000_000n, minGain: 40_000_000n, cashBelow: null, // set cashBelow for Early mode
  code: wasmHashHex, validUntil: latestLedger + 500, ticket: randomBytes32Hex(),
});
const bundle = await signExit(built, lender); // Portable JSON — ZERO secrets

// 2. ANY unrelated Stellar account can watch and land the byte-identical authorization
const result = await tryLand(server, unrelatedFeePayer, bundle);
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

### Option C — Interactive Browser Dashboard
```sh
npm run dev:web
```
1. Click **Create demo position** (starts with an empty pool using a disposable session-only Testnet key).
2. **Wait mode:** Click **Sign exit** → click **Repay pool** → watch it land automatically.
3. **Early mode:** Repay first → select **Exit early** → **Sign exit** → click **Borrow from pool** to cross the cash threshold.
4. **Portable Handoff:** Uncheck **Auto-submit**, click **Download**, and run `npm run watch -- /path/to/postern-*.json` in a second terminal!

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
| `npm run build:ts && npm run test:ts` | Strict TypeScript typecheck + **10 offline Vitest SDK/adapter/watcher tests**. |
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

- **What is proven today:** Complete immutable Soroban 30.1.0 contract, offline TypeScript SDK & adapters, ledger-close watcher, interactive browser demo, 22 automated unit tests (12 Rust + 10 TS), 9 live public Stellar Testnet proofs (including unmodified Blend V2, OpenZeppelin SEP-56, CAP-85 tag swap, side-by-side 400 PUSD write-off comparison, and browser-to-CLI handoff), and sourced intraday Blend Fixed v2.1 USDC cash-tightness data (43 hours >95% across 7 runs; 2h31m45s at ~53.88 USDC cash on Nov 2).
- **What remains open before Mainnet:**
  - **Wallet UX:** The browser demo currently uses disposable session-only Testnet keys; end-user SEP-43 `signAuthEntry` signing comprehension (e.g., in Varial) is the next UI milestone.
  - **Primary User Validation:** Zero Blend lender or portfolio-maintainer interviews have been conducted yet; the measured Fixed v2.1 USDC episodes occurred in a sub-$78k reserve with 0 included direct withdrawal failures in the 6-hour Nov 2 window, and the clearest observed withdrawal sequence (`3,730 USDC`) was a self-funded collateral unwind. See [docs/market-field-notes.md](docs/market-field-notes.md) for the exact pilot plan and falsifiable adoption criteria.
  - **Watcher Economics & Security Audit:** Because Postern is fee-free and adminless, a lender, wallet, or portfolio app (first recommended pilot: **Smoothie**) must host and fund watcher fees; a third-party smart-contract audit is required before Mainnet capital.
  - **Early-Mode Physics:** The `cash_below` trigger inspects raw pool token balance (not full solvency), cannot outrun a single-ledger atomic exploit drain, and shared triggers across many lenders could accelerate a bank run.

---

<div align="center">

**Built for Stellar Full Orbit · MIT Licensed · Zero Secrets · 100% Reproducible**

[Judge Walkthrough](docs/judge-demo.md) · [Live Testnet Evidence](docs/live-evidence.md) · [Blend Market Audit](docs/blend-demand.md) · [Distribution Notes](docs/market-field-notes.md)

</div>
