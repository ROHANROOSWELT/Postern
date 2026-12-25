<div align="center">

# 🚪 Postern

### **Sign once. Get at least your minimum payout straight to your wallet, or nothing happens.**

*Pre-signed exit orders for unmodified Stellar Blend V2 and SEP-56 pools — one immutable 6.2 KB contract, zero vault, zero custody, zero admin keys.*

[![Live App](https://img.shields.io/badge/Live_App-postern--phi.vercel.app-CBD0CC?style=for-the-badge&logo=vercel&logoColor=black)](https://postern-phi.vercel.app)
[![Judge Guide](https://img.shields.io/badge/Judge_Guide-30s_Zero--Wait-94D2BD?style=for-the-badge)](JUDGE.md)
[![SDK Release](https://img.shields.io/badge/%40postern%2Fsdk-v0.1.2-3B82F6?style=for-the-badge&logo=typescript&logoColor=white)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.2)
[![Tests](https://img.shields.io/badge/Tests-38_Passing-22C55E?style=for-the-badge)](docs/security-model.md)

**[🚀 Live App](https://postern-phi.vercel.app)** •
**[⚡ 30s Judge Guide](JUDGE.md)** •
**[📦 `@postern/sdk` v0.1.2](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.2)** •
**[📊 Mainnet Backtest](docs/backtest-report.md)** •
**[🛡️ Security Model](docs/security-model.md)**

</div>

![Postern — Plain Pre-Signed 600 PUSD Haircut vs. Postern 990 PUSD Atomic Floor](docs/evidence/postern-hero-comparison.png)

---

## 🔗 Verified Public Stellar Testnet Proofs (0-Wait Judge Audit)

**Immutable, Adminless Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6.2 KB`, zero custody, zero vault, zero admin keys) · **3-second offline verifier:** `npm ci && npm run verify`

| Proof | Confirmed On-Chain Outcome | Direct Explorer Link |
| :--- | :--- | :--- |
| **1. Fail @ 500 PUSD → Byte-Identical Retry** | Relayer A reverts at `500 PUSD` partial cash (`#10 GainBelowFloor` vs `1,000` floor, Soroban auth preserved); after repayment, different Relayer B lands **byte-identical XDR** → **`+1,000 PUSD`** to lender *(see [`f3d849d2…`](https://stellar.expert/explorer/testnet/tx/f3d849d2a19fb5c9b5277a93ab396e01cc36eedb0585c38667b9b7c0fefd7e0c) for a separate `0`-cash failure)* | [Fail `602ea9…` ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Retry `284213…` ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **2. Bad-Debt 400 PUSD Write-Off Shield** | Plain pre-signed withdrawal silently takes `600 PUSD` (`-400` loss); Postern refuses `< 990 PUSD` on preflight and preserves full deposit | [Plain Loss `014220…` ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) · [`npm run verify`](evidence/testnet-demo.json) |
| **3. Unmodified Blend V2 Exit** | Unrelated fee payer lands **`+4 XLM`** directly from live Blend V2 (`e58503…` steady-state fee **`0.00619 XLM`**; saved offline-verified `a0a357…` paid `72.06 XLM` including Testnet TTL/footprint restore) | [Live Run `e58503…` ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Saved XDR `a0a357…` ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| **4. Hosted Azure Cloud Relayer** | Live Azure relayer (`GCENJU…U5MC`) receives signed exit via Vercel HTTPS proxy and lands **`+25 XLM`** (`0.00367 XLM` fee) | [Azure Relay `133f2a…` ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **5. OpenZeppelin SEP-56 & CAP-85 Pinning** | Unmodified SEP-56 `withdraw`/`redeem` + Protocol 28/30 CAP-85 beacon tag-swap refusal (`#7`) & restore landing | [SEP-56 ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) · [CAP-85 Swap ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Restore ↗](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |

![Fail at 500 PUSD Partial Cash -> Repayment -> Independent Relayer Lands Byte-Identical Auth](docs/evidence/postern-fail-retry-flow.png)

---

## ⏱️ Try Postern Live (Full Details in [`JUDGE.md`](JUDGE.md))

- **Path 0 — 30s Zero-Wait Check:** Click the 5 verified receipts above (or inside the app's **0-Wait Verified Receipts** strip), then run `npm ci && npm run verify` (3s offline).
- **Path 1 — Wallet-Free Testnet Sandbox (`~43s` measured):** Open **[postern-phi.vercel.app](https://postern-phi.vercel.app)** → click **Launch Testnet Sandbox** (disposable browser relayer deploys a `0 XLM` pool, shows safe refusal at `0` cash, repays, lands automatically, and verifies Ed25519 offline).
- **Path 2 — Real Unmodified Blend V2 (Freighter Testnet):** Connect Freighter on Testnet → Postern **auto-discovers all 4 live Blend V2 reserves** (`XLM`, `USDC`, `wETH`, `wBTC`) with zero manual contract IDs. Select **XLM** (instant via Friendbot), supply, sign a `24h` exit, and let the **Azure Cloud Relayer** (`GCENJU…U5MC`) land it back to your wallet.

---

## 📈 Market Fit, Mainnet Backtest & Design Decisions

### Primary Wedge: Active Blend Stablecoin Lenders (Zero Vault, Zero Migration)

When borrowers spike utilization on Stellar lending pools, lenders must babysit the UI for hours—or risk a silent payout haircut after bad debt (Blend V2's [`apply_withdraw`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312) clamps withdrawals instead of reverting). Unlike wrapper-vault architectures that force users to migrate funds into custodial contracts, Postern embeds directly inside existing Blend frontends (like **Smoothie**) or wallets (like **Meru** / **Varial**) via a drop-in React button ([`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)) on **unmodified pools**.

*(Full 5,487-hour Mainnet backtest CSVs, methodology, and limitations: **[docs/backtest-report.md](docs/backtest-report.md)** · Relayer 10k benchmark: **[docs/relayer-benchmark.md](docs/relayer-benchmark.md)**.)*

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](docs/evidence/blend-backtest-summary.png)

- **Observed Mainnet Data (Oct 9 – Dec 24, 2026):** Blend Pools V2 holds **$94.93M TVL** (`51.87%` of Stellar DeFi TVL). All `7` Fixed v2.1 USDC `>=95%` crunch episodes (`43h`, including `2h 31m` at `53.88 USDC` on Nov 2) occurred in Oct–Nov when reserve supply was `$41.4k–$77.6k` (before supply jumped to `$26.88M` after Dec 11; DefiLlama unborrowed TVL `$1.49M` on Dec 24, `0` crunches after Dec 11). EURC spent `262h >= 90%` (`14.3%`); XLM spent `0h >= 90%`.
- **Simulated Postern Outcomes *(Modeled, Not Live Mainnet — hourly starts overlap and are not independent events)*:** Over a 24h window, Wait mode filled **100.0% (`n=16`, median `2.5h`)** for `$1k USDC`, **52.17% (`n=345`, median `10.0h`)** for `$5k USDC`, **100.0% (`n=9`, median `4.0h`)** for `2k EURC`, **10.17% (`n=472`, median `12.5h`)** for `5k EURC`, and **8.60% (`n=814`, median `13.0h`)** for `10k EURC`. Early mode simulated with contract `cash_below` thresholds (`1.5×–3×` withdrawal, zero-lookahead 24h window) escaped **30.49%–46.67%** of USDC `$5k` crunch windows (`n=82`–`45`; `4/7`–`3/4` distinct armed onsets) with **51.9%–78.6%** of triggers being false alarms (`27`–`77` premature exits), and **0.00%** on EURC `2k` (`n=24`, `0/1` onset, `24`–`77` false alarms) where cash gapped down in one hour.
- **Choosing Expiry (`24h` Default, Revocable Anytime):** Default expiry is **`17,280` ledgers (`~24h`, exported as `DEFAULT_EXIT_EXPIRY_LEDGERS`)** across the SDK, UI, and examples—long enough to outlast observed `2.5h–4h` median waits. The web UI caps expiry at `24h` (`17,280` ledgers); direct SDK callers may specify any `valid_until <= max_live_until_ledger()` permitted by the network's Soroban TTL settings, and lenders can revoke early on-chain anytime via `cancel()` (Protocol 26 TTL-bounded).
- **Relayer Incentives & Scale (`0%` Core Fee):** Postern core stays `0%`-fee and adminless so 100% of withdrawn funds settle straight to the lender. Execution works via: (1) **1-command self-hosted watcher** (`npm run watch`, paying your own `0.00619 XLM`), (2) **dashboard/wallet-sponsored relayer** (`10,000` Blend exits cost **`61.86 XLM` / ~$9.28**; the synthetic `10k`-bundle benchmark measures **in-memory filtering only**—`7.1 ms`, `-99.94%` RPC—**not on-chain landing**, and actionable submissions are **sequential**), or (3) a future **outer fee-bounty wrapper (not built)** without modifying Postern core.

---

## 🛠️ Built on Stellar Protocol 30

Postern builds on Soroban's native host authorization model (where a reverted contract call does not consume the lender's signed auth entry) and adds **four protocol-native safety guarantees on unmodified pools**:

| Capability | Plain Pre-Signed Auth | Wrapper Vaults / EVM Keepers | **Postern (Stellar Protocol 30)** |
| :--- | :---: | :---: | :---: |
| Works on **unmodified** pools (no vault migration or approvals) | ✅ | ❌ Requires vault custody or approvals | ✅ **Zero vault, zero custody, zero approvals** |
| **On-chain minimum payout floor** (`min_gain`) | ❌ Silently takes 600 vs 990 | ✅ Custom router/vault | ✅ **Atomic rollback preserves deposit & auth** |
| **Protocol 28/30 CAP-85 Wasm code pinning** | ❌ | ❌ Proxy upgrade risk | ✅ **Double-checked on-chain before `invoke_contract`** |
| **Protocol 26 TTL-bounded durable `cancel()`** | ❌ | ⚠️ Persistent nonce | ✅ **Extended to `max_ttl`; `valid_until <= max_live_until`** |
| **Zero admin keys, zero upgrade path, 0% fee** | ✅ | ❌ Often admin/fee-governed | ✅ **1 immutable 6.2 KB Wasm contract** |

---

## 📦 Standalone TypeScript SDK (`@postern/sdk` v0.1.2)

```sh
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.2/postern-sdk-0.1.2.tgz @stellar/stellar-sdk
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

- **Smoothie / Meru Drop-In React Button:** [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) · **AI Risk Monitor:** [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) · **SDK Docs:** [`packages/sdk/README.md`](packages/sdk/README.md)

---

## 🚀 Local Quick Start & Commands

**Prerequisites:** Node.js `>=22.12` (for TS/web/verify), Rust + `wasm32v1-none` target + `stellar-cli >=30.0.0` (only for building/testing Soroban contracts), Python 3 + `matplotlib` (only for reproducing backtest charts).

| Command | Description |
| :--- | :--- |
| `npm ci && npm run verify` | **3-second offline** cryptographic & XDR verification of all saved Testnet receipts. |
| `npm run dev:web` | Launch interactive Testnet app locally (`http://localhost:5173`). |
| `stellar contract build && cargo test --workspace` | Build Protocol 30 Wasm contracts and run all **16 Rust adversarial security tests**. |
| `npm run build:ts && npm run test:ts` | Strict TypeScript typecheck (incl. `api/` & `examples/`) + **22 Vitest SDK, relayer, watcher & security tests**. |
| `python3 scripts/market/backtest-blend.py` | Reproduce the 5,487-hour Mainnet Blend V2.1 exit backtest & chart. |
| `npx tsx scripts/benchmark/relayer-benchmark.ts` | Reproduce the synthetic `100` / `1,000` / `10,000` in-memory filtering benchmark (local mock RPC). |

---

## 🔍 Honest Scope & Limitations

- **Unaudited Testnet Prototype:** `16` Rust + `22` TS tests pass, but no independent third-party audit exists yet ([`docs/security-model.md`](docs/security-model.md)).
- **Unvalidated External Interviews:** External lender and maintainer interviews stand at **`0`** logged sessions; Smoothie is a proposed integration ([`docs/market-field-notes.md`](docs/market-field-notes.md)).
- **Observed vs. Simulated:** Historical backtest fill rates (overlapping hourly starts) and the `10k` in-memory filtering benchmark (sequential submission, not live landing) are strictly separated from live Testnet proofs.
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
