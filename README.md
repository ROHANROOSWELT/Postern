<div align="center">

# 🚪 Postern

### **Sign once. Get at least your minimum payout straight to your wallet, or the withdrawal reverts.**

*Pre-signed exit orders for unmodified Stellar Blend V2 and SEP-56 pools — one immutable 6.2 KB contract, zero vault, zero custody, zero admin keys.*

[![Live App](https://img.shields.io/badge/Live_App-postern--phi.vercel.app-CBD0CC?style=for-the-badge&logo=vercel&logoColor=black)](https://postern-phi.vercel.app)
[![Demo Video](https://img.shields.io/badge/Demo_Video-Watch_1m38s-EF4444?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/kEkEZUTPj7A)
[![Judge Guide](https://img.shields.io/badge/Judge_Guide-Fast_Audit-94D2BD?style=for-the-badge)](JUDGE.md)
[![SDK Release](https://img.shields.io/badge/%40postern%2Fsdk-v0.1.21-3B82F6?style=for-the-badge&logo=typescript&logoColor=white)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.21)
[![Tests](https://img.shields.io/badge/Tests-86_Passing-22C55E?style=for-the-badge)](docs/security-model.md)

**[🎬 Demo Video](https://youtu.be/kEkEZUTPj7A)** •
**[🚀 Live App](https://postern-phi.vercel.app)** •
**[🧩 Blend Embed Demo](https://postern-phi.vercel.app/#embed)** •
**[⚡ Judge Guide](JUDGE.md)** •
**[📦 `@postern/sdk` v0.1.21](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.21)** •
**[📊 Mainnet Backtest](docs/backtest-report.md)** •
**[🛡️ Security Model](docs/security-model.md)**

</div>

![Postern — Plain Pre-Signed 600 PUSD Haircut vs. Postern 990 PUSD Atomic Floor](docs/evidence/postern-hero-comparison.png)

---

## 🔗 Verified Public Stellar Testnet Proofs (0-Wait Judge Audit)

**Immutable, Adminless Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6,218` bytes, zero custody, zero vault, zero admin keys) · **Offline verifier (after `npm ci`, ~2–3s):** `npm run verify` *(verifies saved `evidence/` receipts: `602ea9…`, `284213…`, `014220…`, `a0a357…`, SEP-56, CAP-85, browser-to-CLI; newer live receipts `e58503…`, `133f2a…`, `b469f6…`, and `1b6162…` are verified via Stellar.Expert / Horizon)*

| Proof | Confirmed On-Chain Outcome | Direct Explorer Link |
| :--- | :--- | :--- |
| **1. Fail @ 500 PUSD → Byte-Identical Auth Retry** | Relayer A reverts at `500 PUSD` partial cash (`#10 GainBelowFloor` vs `1,000` floor, Soroban auth preserved; fee payer pays failed-tx fee); after repayment, different Relayer B lands the **byte-identical signed authorization (`SorobanAuthorizationEntry`)** → **`+1,000 PUSD`** to lender *(see [`f3d849d2…`](https://stellar.expert/explorer/testnet/tx/f3d849d2a19fb5c9b5277a93ab396e01cc36eedb0585c38667b9b7c0fefd7e0c) for a separate `0`-cash failure)* | [Fail `602ea9…` ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Retry `284213…` ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **2. Bad-Debt 400 PUSD Write-Off Shield** | After a 400 PUSD fixture write-off, a plain pre-signed withdrawal silently takes `600 PUSD` and closes the position; Postern refuses `< 990 PUSD` on preflight, leaving the lender's remaining share position intact *(the post-write-off claim remains impaired to 600 PUSD unless backstopped/recovered)* | [Plain Loss `014220…` ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) · [`npm run verify`](evidence/testnet-demo.json) |
| **3. Unmodified Blend V2 Exit** | Unrelated fee payer lands **`+4 XLM`** directly from live Blend V2 (`e58503…` steady-state fee **`0.00619 XLM`**, earlier Postern deployment `CBCCXPLV…`; saved offline-verified `a0a357…` paid `72.06 XLM` including Testnet TTL/footprint cost) | [Live Run `e58503…` ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Saved XDR `a0a357…` ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| **4. Hosted Azure Cloud Relayer** | Live Azure relayer (`GCENJU…U5MC`) receives signed exits via Vercel HTTPS proxy (`32 KiB` forwarded-body cap): lands **`+6 XLM` autonomously after `#10` Wait hold on unmodified Blend V2** (`1b6162…`, zero manual retry), **`+4 XLM` immediate Blend V2** (`0.00401 XLM`, `b469f6…`), and **`+25 XLM`** fixture (`0.00367 XLM`, `133f2a…`) on `CBXSEN44…` | [Blend Wait Auto-Land `1b6162…` ↗](https://stellar.expert/explorer/testnet/tx/1b61627ed27f276497e882ddbd9eee44a3381094b66a28a05736ec92ed04618b) · [Blend `b469f6…` ↗](https://stellar.expert/explorer/testnet/tx/b469f69e5677f929ddda38f3b82a0954a970f6f14072c775586293f4c6785f4f) · [Fixture `133f2a…` ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **5. OpenZeppelin SEP-56 & CAP-85 Pinning** | Unmodified SEP-56 `withdraw`/`redeem` + Protocol 28/30 CAP-85 beacon tag-swap (`#7` preflight refusal) & restore landing | [SEP-56 ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) · [CAP-85 Swap ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Restore ↗](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |

![Fail at 500 PUSD Partial Cash -> Repayment -> Independent Relayer Lands Byte-Identical Auth](docs/evidence/postern-fail-retry-flow.png)

---

## ⏱️ Try Postern Live (Full Details in [`JUDGE.md`](JUDGE.md))

- **Path 0 — Zero-Wait Check:** Click the 5 verified receipts above (or inside the app's **0-Wait Verified Receipts** strip), then run `npm ci` followed by `npm run verify` (~2–3s offline after install).
- **Path 1 — Wallet-Free Testnet Sandbox (`~43–60s` live):** Open **[postern-phi.vercel.app](https://postern-phi.vercel.app)** → click **Launch Testnet Sandbox** (disposable browser relayer deploys a `0 XLM` pool, shows safe hold at `0` cash, repays, lands automatically, and verifies Ed25519 offline).
- **Path 2 — Proposed Blend Portfolio Embed Preview (No Wallet Needed, Real Blend V2 + Azure):** Open **[postern-phi.vercel.app/#embed](https://postern-phi.vercel.app/#embed)** → click **1. Supply 5 XLM (No Wallet)** to supply real Testnet XLM into unmodified Blend V2 (`CCEBVDYM…`), then test either **Immediate Land (`4 XLM`)** OR **Wait-Mode Hold → Auto-Land (`6 XLM` floor)** (Azure holds safely at `0` gas on `#10 GainBelowFloor`, then clicking **Top Up +2 XLM** lets Azure's background ledger poller land `+6 XLM` automatically while the UI polls live to the Stellar.Expert receipt — zero manual retry!). *(Also supports Freighter Testnet.)*

---

## 📈 Market Fit, Mainnet Backtest & Design Decisions

### Primary Wedge: Active Blend Stablecoin Lenders (Zero Vault, Zero Migration)

When borrowers spike utilization on Stellar lending pools, lenders must babysit the UI for hours—or risk a silent payout haircut after bad debt (Blend V2's [`apply_withdraw`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312) clamps withdrawals instead of reverting). Unlike wrapper-vault architectures that force users to migrate funds into custodial contracts, Postern embeds directly inside existing Blend frontends (like **Smoothie**) or wallets (like **Meru** / **Varial**) via a drop-in React button ([`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)) on **unmodified pools**.

*(Full Mainnet backtest CSVs, methodology, and limitations: **[docs/backtest-report.md](docs/backtest-report.md)** · Relayer filter benchmark: **[docs/relayer-benchmark.md](docs/relayer-benchmark.md)**.)*

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](docs/evidence/blend-backtest-summary.png)

- **Observed Mainnet Data (Oct 9 17:00 – Dec 24 23:00 UTC, `5,487` hourly readings = `1,829` per asset with `2` missing hours each; hourly cash is proxy `max(supply - borrow, 0)`):** Blend Pools V2 holds **$94.93M TVL** (`51.87%` of Stellar's `$183.02M` DeFi TVL in the Dec 24 DefiLlama snapshot). All `7` Fixed v2.1 USDC `>=95%` crunch episodes (`43` readings, including `2h 31m` at `53.88 USDC` on Nov 2 and `8` readings on **Dec 3**) occurred between **Oct 9 and Dec 3** when reserve supply was `$41.4k–$77.6k`. On Dec 11 (`05:00 UTC`), gross reserve supply jumped from `$116.4k` to `$5.02M–$26.88M` (`331/336` hours `>=$5M`; DefiLlama net unborrowed TVL was `$1.49M` on Dec 24; these measure different quantities), with **`0` of `336`** USDC readings `>=95%` from Dec 11 onward. EURC spent `262/1,829` readings `>=90%` (`14.3%`); XLM spent `0/1,829` `>=90%`.
- **Simulated Postern Wait vs. Manual Retry *(Modeled, Not Live Mainnet — rolling starts `n`, blocked-run onsets `k`, and strictly non-overlapping `>24h` windows `m` separated; clearest Nov 2 `3,730 USDC` unwind was self-funded; Pre- vs. Post-Dec 11 split in [`docs/backtest-report.md`](docs/backtest-report.md))***: Almost all crunch activity occurred **Pre-Dec 11** (`$31k–$205k` USDC supply; **Post-Dec 11** had `0/336` USDC `>=95%` hours, `1/1` non-overlapping `$25k` episode filled in `5.0h` vs `8.0h` manual, and `1/11` `10k EURC` filled in `9.0h` vs `12.0h`). On **strictly non-overlapping `>24h` windows (`m`, zero shared hours)**, Postern Wait filled **`5/5` (`100%`, median `2.0h`)** for `$1k USDC` vs `6.0h–8.0h` manual 2–8h+sleep (`0` unique missed; `16/16` rolling), **`10/20` (`50.0%`, `6.0h`)** for `$5k USDC` vs `9/20` manual 4h+sleep (`1` unique missed; `7/20` vs `6/20` / `1` missed under 50% rival drain; `180/345` rolling across `12` run onsets), **`7/18` (`38.89%`, `11.0h`)** for `$25k USDC` vs `5/18` manual (`2` unique missed; `129/355` rolling across `9` onsets), **`0/2`** (`0/28` rolling) for `$100k USDC`, **`2/2` (`4.5h` vs `6.0h` manual)** for `2k EURC`, **`2/20`** (`0` unique missed) for `5k EURC`, and **`3/35`** (`12.0h` vs `16.0h`) for `10k EURC`. Early mode (`cash_below` `1.5×–3×`, zero-lookahead 24h) escaped **30.49%–46.67%** of USDC `$5k` crunch windows with **51.9%–78.6%** false-alarm share (`0/24` on EURC `2k`), confirming **Wait mode + `min_gain`** is the primary wedge.
- **Choosing Expiry (`~24h` Constant, Revocable Anytime):** `DEFAULT_EXIT_EXPIRY_LEDGERS = 17_280` (`~24h` at 5s/ledger) is the default in the UI, React example, and SDK snippets (low-level builders require explicit `validUntil`). Both the web UI and hosted relayer cap expiry at `17,280` ledgers (`~24h`); direct on-chain callers may pass any `valid_until <= max_live_until_ledger()`, and lenders can revoke early on-chain anytime via `cancel()`.
- **Relayer Incentives, Controls & Scale (`0%` Core Fee):** Postern core stays `0%`-fee and adminless so withdrawn funds settle directly to the lender (given an honest token). Execution works via: (1) **self-hosted watcher** (`npm run watch`, enforcing `maxOnChainFailures = 3` and `maxResourceFeeStroops = 0.2 XLM`), (2) **hosted relayer** (bounded `250` active exits, serialized fee-payer queue, `0.2 XLM` per-tx resource cap, `5 XLM/24h` durable pre-send fee reservation & envelope-reconciled spend budget, `0` poller RPC/min when idle while `GET /health` queries latest ledger on demand; extrapolating one steady-state Blend receipt `e5850330` at `0.0061863 XLM` × `10,000` gives `61.86 XLM` / `~$9.28` at `$0.15/XLM`, excluding one-time TTL restores; the synthetic `10k`-bundle benchmark measures **in-memory filtering only**—not live landing—and submissions are **sequential**), or (3) a future **outer fee-bounty wrapper (not built)**.

---

## 🛠️ Built on Stellar Protocol 30

Postern builds on Soroban's native host authorization model (where a reverted contract call does not consume the lender's signed auth entry) and adds **four protocol-native safety guarantees on unmodified pools**:

| Capability | Plain Pre-Signed Auth | Wrapper Vaults / EVM Keepers | **Postern (Stellar Protocol 30)** |
| :--- | :---: | :---: | :---: |
| Works on **unmodified** pools (no vault migration or approvals) | ✅ | ❌ Requires vault custody or approvals | ✅ **Zero vault, zero custody, zero approvals** |
| **On-chain minimum payout floor** (`min_gain`) | ❌ Silently takes 600 vs 990 | ✅ Custom router/vault | ✅ **Atomic rollback preserves shares & auth** |
| **Protocol 28/30 CAP-85 Wasm code pinning** | ❌ | ❌ Proxy upgrade risk | ✅ **Double-checked on-chain before `invoke_contract`** |
| **Protocol 26 TTL-bounded durable `cancel()`** | ❌ | ⚠️ Persistent nonce | ✅ **Extended to `max_ttl`; `valid_until <= max_live_until`** |
| **Zero admin keys, zero upgrade path, 0% fee** | ✅ | ❌ Often admin/fee-governed | ✅ **1 immutable 6.2 KB Wasm contract** |

---

## 📦 Standalone TypeScript SDK (`@postern/sdk` v0.1.21)

> **Before installing (zero-advisory `npm audit`):** Requires Node.js `>=22.12.0` (peer `@stellar/stellar-sdk >=17.4.0`). Upstream `@stellar/stellar-sdk@17.5.0` currently resolves `axios@1.20.0`; add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to your consumer `package.json` **before** running `npm install` (verified in our CI fresh-consumer audit job).

```sh
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.21/postern-sdk-0.1.21.tgz @stellar/stellar-sdk
```

```ts
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  PosternClient,
  randomBytes32Hex,
} from "@postern/sdk";
import { buildBlendExit, discoverBlendV2Reserves } from "@postern/sdk/adapters";

const client = new PosternClient(); // Testnet Postern + live Cloud Relayer
const [target] = await discoverBlendV2Reserves(client.server, lender.publicKey());
const ledger = await client.getLatestLedger();

const built = buildBlendExit({
  posternId: client.posternId, poolId: target!.poolId, signer: lender.publicKey(),
  asset: target!.assetId, amount: 40_000_000n, minGain: 39_600_000n,
  code: target!.wasmHashHex,
  validUntil: ledger + DEFAULT_EXIT_EXPIRY_LEDGERS, // 17,280 ledgers (~24h; cancelable anytime)
  ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender); // Keypair or Freighter SigningCallback
const relayed = await client.submitToRelayer(bundle);
```

- **Smoothie / Meru Drop-In React Button:** [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) · **AI Risk Probe:** [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) · **SDK Docs:** [`packages/sdk/README.md`](packages/sdk/README.md)

---

## 🚀 Local Quick Start & Commands

**Prerequisites:** Node.js `>=22.12.0` (tested on `v24.18.0`; required by `@stellar/stellar-sdk` and `@postern/sdk`), Python 3 + `matplotlib` (backtest charts only), and for building/testing Soroban contracts: Rust + `wasm32v1-none` target + **`stellar-cli 30.1.0`** (`curl -sSL https://github.com/stellar/stellar-cli/releases/download/v30.1.0/stellar-cli-30.1.0-x86_64-unknown-linux-gnu.tar.gz | tar -xz`).

| Command | Description |
| :--- | :--- |
| `npm ci && npm run verify` | Install dependencies, then run **~2–3s offline** cryptographic & XDR verification of saved `evidence/` receipts (`~6–7s` combined). |
| `npm run dev:web` | Launch interactive Testnet app locally (`http://localhost:5173`). |
| `stellar contract build && cargo test --workspace` | Build Protocol 30 Wasm contracts (with CLI `30.1.0`) and run all **16 Rust contract tests**. |
| `npm run build:ts && npm run test:ts` | Strict TypeScript check (`src/`, `api/`, `examples/*.tsx`, `tests/`) + **70 Vitest SDK, store, relayer, watcher & security tests**. |
| `python3 scripts/market/backtest-blend.py` | Reproduce the `5,487`-reading Mainnet Blend V2.1 exit backtest & chart. |
| `npx tsx scripts/benchmark/relayer-benchmark.ts` | Reproduce the synthetic `100` / `1,000` / `10,000` in-memory filtering benchmark (local mock RPC). |

---

## 🔍 Honest Scope & Limitations

- **Unaudited Testnet Prototype:** `16` Rust + `70` TS tests pass in CI, but no independent third-party audit exists yet ([`docs/security-model.md`](docs/security-model.md)).
- **Unvalidated External Interviews:** External lender and maintainer interviews stand at **`0`** logged sessions; Smoothie is a proposed integration ([`docs/market-field-notes.md`](docs/market-field-notes.md)).
- **Observed vs. Simulated:** Historical backtest fill rates (overlapping hourly starts on proxy cash `max(supply - borrow, 0)`) and the `10k` in-memory filtering benchmark (20 cloned templates, sequential submission, not live landing) are strictly separated from live Testnet proofs.
- **Early-Mode Limit:** Ledger-close watching cannot front-run a single-transaction atomic flash drain.

<div align="center">

**[Judge Guide](JUDGE.md)** ·
**[Backtest Report](docs/backtest-report.md)** ·
**[Security Model](docs/security-model.md)** ·
**[Relayer Benchmark](docs/relayer-benchmark.md)** ·
**[Live Evidence](docs/live-evidence.md)** ·
**[Market Notes](docs/market-field-notes.md)** ·
**[DoraHacks Kit](docs/dorahacks-submission.md)**

*Built for Stellar Hacks: Full Orbit · MIT Licensed · Verified Secret-Free Evidence*

</div>
