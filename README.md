<div align="center">

# 🚪 Postern

### **Auto-exit limit orders with a guaranteed payout floor for Stellar lenders.**

*Sign a withdrawal **once** offline with a minimum payout floor, optional early-exit cash trigger, and CAP-85 pinned Wasm hash.*
*Any unrelated relayer can land it on **unmodified Blend V2 & SEP-56 pools** when liquidity returns — funds settle straight to your wallet, or revert atomically.*

[![Live App](https://img.shields.io/badge/Live_App-postern--phi.vercel.app-CBD0CC?style=for-the-badge&logo=vercel&logoColor=black)](https://postern-phi.vercel.app)
[![Judge Guide](https://img.shields.io/badge/Judge_Guide-30s_Zero--Wait-94D2BD?style=for-the-badge)](JUDGE.md)
[![SDK Release](https://img.shields.io/badge/%40postern%2Fsdk-v0.1.0-3B82F6?style=for-the-badge&logo=typescript&logoColor=white)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)
[![Stellar Protocol](https://img.shields.io/badge/Stellar_Protocol-30-7D00FF?style=for-the-badge&logo=stellar&logoColor=white)](https://stellar.org)
[![Core Proofs](https://img.shields.io/badge/On--Chain_Proofs-5_Verified-0EA5E9?style=for-the-badge)](#-verified-public-stellar-testnet-proofs)
[![Tests](https://img.shields.io/badge/Tests-16_Rust_%2B_15_TS_Passing-22C55E?style=for-the-badge)](docs/security-model.md)

**[🚀 Launch Live App](https://postern-phi.vercel.app)** •
**[⚡ 30-Second Judge Guide](JUDGE.md)** •
**[📦 Install `@postern/sdk` v0.1.0](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)** •
**[📊 Mainnet Backtest](docs/backtest-report.md)** •
**[🛡️ Security Model](docs/security-model.md)**

</div>

![Postern — Plain Pre-Signed 600 PUSD Haircut vs. Postern 990 PUSD Atomic Floor](docs/evidence/postern-hero-comparison.png)

---

## 🔗 Verified Public Stellar Testnet Proofs (0-Wait Judge Audit)

**Immutable, Adminless Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6.2 KB`, Wasm `bafe36ff…87300f6`, zero custody, zero admin keys) · **3-second offline verifier:** `npm ci && npm run verify`

| Proof | Confirmed On-Chain Outcome | Direct Explorer Link |
| :--- | :--- | :--- |
| **1. Fail @ 0 Cash → Byte-Identical Retry** | Relayer A fails at `0` cash (`#10`, auth preserved); after repayment, different Relayer B submits **byte-identical XDR** → **`+1,000 PUSD`** to lender | [Fail `602ea9…` ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Retry `284213…` ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **2. Bad-Debt 400 PUSD Write-Off Shield** | Plain pre-signed withdrawal silently takes `600 PUSD` (`-400` loss); Postern refuses `< 990 PUSD` on preflight and preserves full deposit | [Plain Loss `014220…` ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) · [`npm run verify`](evidence/testnet-demo.json) |
| **3. Unmodified Blend V2 Exit** | Unrelated fee payer lands **`+4 XLM`** directly from the live Blend V2 Testnet pool (`0.00619 XLM` fee) | [Saved XDR `a0a357…` ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) · [Live Run `e58503…` ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| **4. Hosted Azure Cloud Relayer** | Live Azure relayer (`GCENJU…U5MC`) receives signed exit via Vercel HTTPS proxy and lands **`+25 XLM`** (`0.00367 XLM` fee) | [Azure Relay `133f2a…` ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **5. OpenZeppelin SEP-56 & CAP-85 Pinning** | Unmodified SEP-56 `withdraw`/`redeem` + Protocol 28/30 CAP-85 beacon tag-swap refusal (`#7`) & restore landing | [SEP-56 ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) · [CAP-85 Swap ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Restore ↗](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |

![Fail at 0 Cash -> Repayment -> Independent Relayer Lands Byte-Identical Auth](docs/evidence/postern-fail-retry-flow.png)

---

## ⏱️ Try Postern Live (3 Judge Paths — Full Details in [`JUDGE.md`](JUDGE.md))

- **Path 0 — 30s Zero-Wait Check:** Click the 5 verified receipts above (or inside the app's **0-Wait Verified Receipts** strip), then run `npm ci && npm run verify` (3s offline).
- **Path 1 — Wallet-Free Testnet Sandbox:** Open **[postern-phi.vercel.app](https://postern-phi.vercel.app)** → click **Launch Testnet Sandbox** (uses a disposable browser relayer to deploy a `0 XLM` pool, show safe refusal at `0` cash, repay, land automatically, and verify Ed25519 offline).
- **Path 2 — Real Unmodified Blend V2 (Freighter Testnet):** Connect Freighter on Testnet → Postern **auto-discovers all 4 live Blend V2 reserves** (`XLM`, `USDC`, `wETH`, `wBTC`) via `get_reserve_list()` + `get_positions()` with zero manual contract IDs. Select **XLM** (instant via Friendbot), supply, sign an exit, and let the **Azure Cloud Relayer** (`GCENJU…U5MC`) land it back to your wallet.

---

## 📈 Market Fit, Mainnet Backtest & Distribution Wedge

### Primary Wedge: Active Blend Stablecoin Lenders (Embedded via Dashboards & Wallets)

When borrowers spike utilization on Stellar lending pools, ordinary lenders must babysit the UI for hours—or risk a silent payout haircut if bad debt writes down `b_rate` (Blend V2's [`apply_withdraw`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312) clamps withdrawals down instead of reverting). Postern embeds directly inside existing Blend frontends (like **Smoothie**) or wallets (like **Meru** / **Varial**) via a `<50-line` drop-in button ([`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)) — **zero migration, zero custody, `0.00619 XLM` per Blend exit**.

*(Expansion path beyond the primary wedge: unmodified SEP-56 vault curators like DeFindex and zero-custody AI risk agents — runnable example in [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs).)*

### Reproducible Stellar Mainnet Backtest (`5,487` Observed Hourly Readings)

*Observed Mainnet data is strictly separated from simulated exit outcomes. Full methodology, CSVs, and limitations in **[docs/backtest-report.md](docs/backtest-report.md)**.*

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](docs/evidence/blend-backtest-summary.png)

- **Observed Mainnet Ecosystem & Reserve Facts (Oct 9 – Dec 24, 2026):**
  - *Ecosystem context (`node scripts/market/stellar-tam.mjs`):* **Blend Pools V2** holds **$94.93M TVL** (`51.87%` of Stellar's `$183.02M` DeFi TVL). Fixed v2.1 USDC held `$41.4k–$77.6k` during the Oct–Nov crunch episodes below and grew to `$1.49M` (`6.58% APY`) by Dec 24.
  - **Fixed v2.1 USDC (`1,829h`):** Peak **`100.00%`**, **`216h >= 90%`**, **`43h >= 95%`** across `7` episodes, min cash **`0.00 USDC`** (4,320-ledger archive scan on Nov 2 confirmed `53.88 USDC` cash for `2h 31m 45s`, followed by a self-funded `3,730 USDC` collateral unwind).
  - **Fixed v2.1 EURC (`1,829h`):** Peak **`95.70%`**, **`262h >= 90%`** (`14.3%` of observed hours), min cash **`1,773.87 EURC`**.
  - **Fixed v2.1 XLM (`1,829h` control):** Peak `63.26%`, `0h >= 90%` — showing liquidity lockups concentrate in stablecoin reserves.
- **Simulated Postern Outcomes *(Modeled Over Observed Cash — Not Live Mainnet Executions)*:**
  - **Wait Mode (`$1,000` USDC / `2,000 EURC` blocked starts):** **`100.0%` 24h fill** (median `2.5h` / `4.0h`), holding `100%` even under **50% rival capture**.
  - **Wait Mode (`$5,000` USDC, `345h` blocked):** **`52.17%`** 24h fill (`30.72%` under 50% rival capture); monolithic `$100k` Wait exits filled `0%`, proving large lenders benefit from **tranched tickets** or **Early mode**.
  - **Early-Mode Calibration (`$5,000` USDC, `12` crunch onsets):** Triggering at **`85%` utilization** escaped **`83.33%` (`10/12`)** of crunches before cash fell below `$5,000` (vs. `8.33%` at `90%`).

### Measured Relayer Fees & Synthetic 10,000-Bundle Scalability

- **Live Measured Testnet Fees:** **`0.00619 XLM`** (`61,863` stroops) on live Blend V2 (`e58503…`) · **`0.00367 XLM`** on Azure (`133f2a…`) → **10,000 Blend exits cost `61.86 XLM`** (~`$9.28` @ `$0.15/XLM`).
- **Synthetic Local-RPC Scale Benchmark ([docs/relayer-benchmark.md](docs/relayer-benchmark.md)):** Per-`(pool, token)` pool-cash deduplication (`src/server/relayer-engine.ts`) evaluates **`10,000` pending exit bundles in `7.10 ms`** (`57.9 MB` heap) at **`72 RPC/min`** vs. `120,012` naive (**`-99.94%` RPC reduction**).
- **Contract Fee Policy:** On-chain contract stays **0% fee & adminless**; relayer hosting is either free self-hosted (`npm run watch` / `npm run relayer`) or dashboard/curator-sponsored off-chain ([`docs/market-field-notes.md`](docs/market-field-notes.md)).

---

## 🏆 Why Postern Is Uniquely Native to Stellar Protocol 30

| Capability | Plain Stellar Pre-Signed Auth | EVM Intent / Keeper Vaults | **Postern (Stellar Protocol 30 Native)** |
| :--- | :---: | :---: | :---: |
| Works on **unmodified** third-party pools (Blend V2 / SEP-56) | ✅ | ⚠️ Usually requires wrapper vault or token approvals | ✅ **Zero migration, zero token approvals, zero custody** |
| Enforces **on-chain minimum payout floor** (`min_gain`) | ❌ Silently takes 600 vs 990 | ✅ Possible via custom router/intent contract | ✅ **Atomic rollback preserves deposit & nested auth** |
| **Nested Soroban auth** preserved across failed on-chain tx | ✅ | ⚠️ Contract-level EIP-712/Permit2 intents only | ✅ **Native host auth tree, byte-identical retry proven live** |
| **Protocol 28/30 CAP-85 Wasm code pinning** (`target.executable()`) | ❌ | ❌ Vulnerable to proxy upgrades | ✅ **Double-checked on-chain before `invoke_contract`** |
| **Protocol 26 TTL-bounded durable cancellation** | ❌ | ⚠️ Persistent storage nonce | ✅ **Extended to `max_ttl`; `valid_until <= max_live_until`** |
| **Zero admin keys, zero upgrade path, 0% fee** | ✅ | ❌ Often admin/fee-governed | ✅ **Immutable 6.2 KB Wasm** |

---

## 📦 Standalone TypeScript SDK (`@postern/sdk` v0.1.0)

Install directly from **[GitHub Releases (`v0.1.0`)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)** (compiled ESM + `.d.ts` types, `PosternClient`, `PosternRelayerClient`, `discoverBlendV2Reserves`, Blend V2 & SEP-56 adapters, `PosternLedgerWatcher`):

```sh
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.0/postern-sdk-0.1.0.tgz @stellar/stellar-sdk
```

```ts
import { PosternClient, randomBytes32Hex } from "@postern/sdk";
import { buildBlendExit, discoverBlendV2Reserves } from "@postern/sdk/adapters";

const client = new PosternClient(); // Testnet Postern + live Cloud Relayer
const [target] = await discoverBlendV2Reserves(client.server, lender.publicKey());
const ledger = await client.getLatestLedger();

const built = buildBlendExit({
  posternId: client.posternId, poolId: target!.poolId, signer: lender.publicKey(),
  asset: target!.assetId, amount: 40_000_000n, minGain: 39_600_000n,
  code: target!.wasmHashHex, validUntil: ledger + 720, ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender); // Keypair or Freighter SigningCallback
const relayed = await client.submitToRelayer(bundle);
```

- **Drop-in Smoothie / Meru React Button:** [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)
- **Zero-Custody AI Risk Agent Monitor:** [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs)
- **SDK Reference:** [`packages/sdk/README.md`](packages/sdk/README.md)

---

## 🚀 Local Quick Start & All Commands

100% workable locally with zero cloud dependencies (`npm run dev:web` degrades cleanly with zero errors when no cloud relayer is configured).

| Command | Description |
| :--- | :--- |
| `npm ci && npm run verify` | **3-second offline** cryptographic & XDR verification of all saved Testnet receipts. |
| `npm run dev:web` | Launch interactive Testnet app locally (`http://localhost:5173`). |
| `cargo test --workspace` | Run all **16 Rust contract & adversarial security tests**. |
| `npm run build:ts && npm run test:ts` | Strict TypeScript typecheck + **15 Vitest SDK, watcher & adversarial security tests**. |
| `npm run build:sdk && npm run pack:sdk` | Compile standalone `@postern/sdk` and build `.tgz` / `.zip` + `SHA256SUMS.txt`. |
| `python3 scripts/market/backtest-blend.py` | Reproduce the 5,487-hour Mainnet Blend V2.1 exit backtest & chart. |
| `npx tsx scripts/benchmark/relayer-benchmark.ts` | Reproduce the synthetic `100` / `1,000` / `10,000` relayer scalability benchmark (local mock RPC). |
| `npm run relayer` | Run the self-hosted Testnet relayer HTTP backend locally. |

---

## 🔍 Honest Scope, Limitations & Documentation Index

- **Testnet Prototype · Not Audited Yet:** `contracts/postern` passed 16 Rust + 15 TS automated tests and live Testnet proofs, but has **not** had an independent third-party security audit ([`docs/security-model.md`](docs/security-model.md)).
- **Unvalidated Primary Interviews:** External Blend lender and dashboard maintainer interviews currently stand at **`0` logged sessions**; Smoothie is a proposed integration ([`docs/market-field-notes.md`](docs/market-field-notes.md)).
- **Observed vs. Simulated:** Historical backtest fill rates (`docs/backtest-report.md`) and `100/1,000/10,000` scalability tests (`docs/relayer-benchmark.md`) are simulated over real data / local mock RPC and are kept strictly separate from live Testnet receipts.
- **Early-Mode Limit:** Ledger-close watching cannot front-run a single-transaction atomic flash drain.

<div align="center">

**[Judge Guide](JUDGE.md)** ·
**[Backtest Report](docs/backtest-report.md)** ·
**[Security Model](docs/security-model.md)** ·
**[Relayer Benchmark](docs/relayer-benchmark.md)** ·
**[Live Evidence](docs/live-evidence.md)** ·
**[Market Notes](docs/market-field-notes.md)** ·
**[DoraHacks Kit](docs/dorahacks-submission.md)**

*Built for Stellar Hacks: Full Orbit · MIT Licensed · Zero Secrets · 100% Reproducible*

</div>
