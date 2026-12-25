<div align="center">

# 🚪 Postern

### **Immutable, Adminless Pre-Signed Lending Exits on Stellar Soroban**

*Sign a lending exit **once** with a minimum payout floor, optional early-exit cash trigger, and CAP-85 pinned Wasm hash.*
*Any unrelated relayer or AI agent can land it when liquidity returns — funds settle **directly** to the lender's Stellar account.*

[![Live App](https://img.shields.io/badge/Live_App-postern--phi.vercel.app-A3E635?style=for-the-badge&logo=vercel&logoColor=black)](https://postern-phi.vercel.app)
[![SDK Release](https://img.shields.io/badge/%40postern%2Fsdk-v0.1.0-3B82F6?style=for-the-badge&logo=typescript&logoColor=white)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)
[![Stellar Protocol](https://img.shields.io/badge/Stellar_Protocol-30-7D00FF?style=for-the-badge&logo=stellar&logoColor=white)](https://stellar.org)
[![Tests](https://img.shields.io/badge/Tests-16_Rust_%2B_15_TS_Passing-22C55E?style=for-the-badge)](docs/security-model.md)
[![Live Testnet Txs](https://img.shields.io/badge/Live_Testnet_Txs-50_Verified-0EA5E9?style=for-the-badge)](#-verified-public-stellar-testnet-proofs)
[![Zero Custody](https://img.shields.io/badge/Custody_%26_Admin-Zero-10B981?style=for-the-badge)](docs/security-model.md)

**[🚀 Launch Live Cloud App](https://postern-phi.vercel.app)** •
**[📦 Install `@postern/sdk` v0.1.0](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)** •
**[📊 Mainnet Backtest](docs/backtest-report.md)** •
**[🛡️ Security Model](docs/security-model.md)** •
**[⚡ Relayer Benchmark](docs/relayer-benchmark.md)**

</div>

---

## ⏱️ Try Postern in 60 Seconds (Judge Quickstart)

### Path A — Live Wallet-Free 60s Flow (Zero Setup)
Open **[https://postern-phi.vercel.app](https://postern-phi.vercel.app)** and follow the 5-step **"Try in 60s"** bar at the top:
1. Click **Launch 60s Testnet Flow** → deploys a live Testnet pool drained to **`0 XLM`** cash (unavailable withdrawal).
2. Click **Sign Exit** → signs a protected Wait exit with a **`990 XLM` minimum floor**.
3. Click **Repay** → restores pool liquidity on-chain.
4. Watch the **independent relayer** land your byte-identical exit automatically.
5. Click **Payout Receipt ↗** (Stellar.Expert) or **Verify Offline** (tamper 1 digit in the JSON to see Ed25519 verification fail closed with 0 RPC calls).

### Path B — Real Unmodified Blend V2 Pool (Freighter Testnet)
Click **Connect Wallet** (Freighter on Stellar Testnet) → Postern **automatically discovers all 4 live Blend V2 Testnet reserves** (`XLM`, `USDC`, `wETH`, `wBTC`) via `get_reserve_list()` + `get_positions()` with **zero manual contract IDs**. Select a reserve, supply, sign an exit with Freighter, and let our live Azure Cloud Relayer (`GCENJU…U5MC`) land it directly back to your wallet.

### Path C — 3-Second Offline Cryptographic Verification
```sh
npm ci && npm run verify
```
Re-verifies every checked-in transaction envelope hash, Ed25519 signature, byte-identical retry auth XDR, `ExitReceipt`, bad-debt comparison, CAP-85 proof, OpenZeppelin SEP-56 proof, Blend V2 XDR, and zero-secret hygiene — **100% offline**.

---

## 📈 Market Fit, Mainnet Backtesting & Business Model

### Who Uses Postern & Why Today (3 Clear Personas)

| Persona | Exact Pain Today | How Postern Fits Without Friction |
| :--- | :--- | :--- |
| **1. Active Blend V2 Lenders** *(USDC / EURC)* | Stablecoin reserves spend **11.8%–14.3% of hours `>= 90%` utilized** (Nov 2: `53.88 USDC` cash for 2.5h), and Blend V2's `apply_withdraw` silently clamps payouts after bad-debt write-downs. | Sign once with a hard on-chain `min_gain` floor & walk away; automatic Blend V2 reserve discovery on **[postern-phi.vercel.app](https://postern-phi.vercel.app)**. |
| **2. Dashboards & Wallets** *(Smoothie, Meru, Varial)* | Want a zero-custody **"Arm Protected Exit"** retention feature without holding keys or paying high keeper gas. | Drop in `<50 lines` of `@postern/sdk` ([`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)) and sponsor `0.00619 XLM`/exit (`61.86 XLM` per 10,000 exits). |
| **3. SEP-56 Curators & AI Risk Agents** *(DeFindex, Gami, Upshift)* | Need automated strategy unwinds without custody risk, silent haircuts, or unexpected CAP-85 pool upgrades. | Run a zero-custody risk agent ([`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs)) enforcing `min_gain`, `cash_below`, and pinned CAP-85 Wasm hashes on unmodified Blend V2 or SEP-56 vaults. |

### Reproducible Stellar Mainnet Backtest (`5,487` Observed Hourly Readings)

*Full datasets, scripts (`scripts/market/fetch-blend-reserves-hourly.py`, `scripts/market/backtest-blend.py`), and limitations in **[docs/backtest-report.md](docs/backtest-report.md)**.*

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](docs/evidence/blend-backtest-summary.png)

- **Observed Mainnet Data (Facts Only · Oct 9 – Dec 24, 2026):**
  - **Blend Pools V2** holds **$94.93M TVL (51.87% of Stellar's `$183.02M` DeFi TVL)**; adjacent SEP-56 vaults/curators include **DeFindex (`$17.63M`)** and **Gami Labs (`$42.14M`)** *(non-additive due to nested allocations; `node scripts/market/stellar-tam.mjs`)*.
  - **Fixed v2.1 USDC (`1,829h`):** Peak **`100.00%`**, **`216h >= 90%`**, **`43h >= 95%`** across `7` episodes, min cash **`0.00 USDC`** (Nov 2 archive scan: `53.88 USDC` for `2h 31m 45s`).
  - **Fixed v2.1 EURC (`1,829h`):** Peak **`95.70%`**, **`262h >= 90%`** (14.3% of observed hours), min cash **`1,773.87 EURC`**.
  - **Fixed v2.1 XLM (`1,829h` control):** Peak `63.26%`, `0h >= 90%` — proving acute liquidity lockups concentrate in stablecoin reserves.
- **Simulated Postern Outcomes (Modeled Over Observed Cash Series — Not Live Mainnet Executions):**
  - **Wait Mode (`$1,000` USDC blocked starts):** `93.75%` fill in `6h` (median `2.0h`) → **`100.0%` fill in `24h`** (even under **50% rival withdrawal capture**: **`100.0%`**, median `3.0h`).
  - **Wait Mode (`2,000 EURC` blocked starts):** `77.78%` in `6h` → **`100.0%` in `24h`** (median `4.0h`).
  - **Wait Mode (`$5,000` USDC blocked starts, `345h`):** **`52.17%`** fill in `24h` (`30.72%` under 50% rival capture); monolithic `$100,000` Wait exits filled `0%`, proving large lenders benefit from **tranched tickets** or **Early mode**.
  - **Early-Mode Calibration (`$5,000` USDC, `12` crunch onsets):** Triggering at **`85%` utilization** escaped **`83.33%` (`10 / 12`)** of crunches before cash dropped below `$5,000` (vs. `8.33%` at `90%`).

### Measured Relayer Economics, Scalability & 3-Tier Business Model

Postern's on-chain contract is intentionally **immutable, adminless, and 0% fee**. Monetization and relayer sponsorship live cleanly off-chain ([full scalability benchmark](docs/relayer-benchmark.md)):

- **Measured Live Testnet Fees:** `0.00619 XLM` (`61,863` stroops) for a live **Blend V2** exit ([tx `e58503…`](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa)) · `0.00367 XLM` for a live **Azure-relayed** exit ([tx `133f2a…`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca)).
- **Synthetic Relayer Scale Benchmark (`100` / `1,000` / `10,000` Pending Bundles, Local Mock RPC):**
  - Per-`(pool, token)` pool-cash deduplication (`src/server/relayer-engine.ts`) evaluates **`10,000` pending exits in `7.10 ms`** (`57.9 MB` heap) at **`72 RPC/min`** vs. `120,012` naive (**`-99.94%` RPC reduction**).
  - **10,000 Blend V2 exits/month** cost **`61.86 XLM`** (~`$9.28` @ `$0.15/XLM`) + `~$30/mo` Azure B2s VM (`~93 MB` idle RAM, `0` idle RPC/min).
- **3-Tier Off-Chain GTM:** (1) **Free Self-Hosted Public Good** (`@postern/sdk` + `npm run watch`) → (2) **B2B2C Dashboard/Wallet Sponsorship (`$49–$199/mo` SaaS)** for Smoothie/Meru → (3) **Curator & Institutional Policy Guardrails (`$499–$1,500/mo` SaaS)** for DeFindex/Gami/treasuries.

---

## 🏆 Why Postern Is Uniquely Possible on Stellar Protocol 30

| Capability | Plain Stellar Pre-Signed Auth | Custodial Keeper / EVM Vault | **Postern (Protocol 30 Native)** |
| :--- | :---: | :---: | :---: |
| Works on **unmodified** Blend V2 & SEP-56 pools | ✅ | ❌ Often needs wrapper vault | ✅ **Proven live on Testnet** |
| Failed on-chain tx **preserves auth for retry** | ✅ | ❌ Nonce burned on EVM | ✅ **Proven live (byte-identical XDR)** |
| **On-chain minimum payout floor** (blocks bad-debt haircuts) | ❌ Silently accepts 600 vs 990 | ⚠️ Off-chain trust only | ✅ **Reverts atomically (`#10`)** |
| **Early-mode cash threshold** (`cash < cash_below`) | ❌ | ⚠️ Off-chain trust only | ✅ **Enforced on-chain (`#8`)** |
| **Protocol 28/30 CAP-85 Wasm code pinning** | ❌ | ❌ | ✅ **Double-checked on-chain (`#7`)** |
| **Protocol 26 TTL-bounded durable cancellation** | ❌ | ⚠️ Off-chain trust only | ✅ **Persistent `max_ttl` (`#4`)** |
| **Zero admin keys, zero custody, 0% fee** | ✅ | ❌ | ✅ **Immutable 6.2 KB contract** |

---

## 📦 Standalone TypeScript SDK (`@postern/sdk` v0.1.0)

Install directly from **[GitHub Releases (`v0.1.0`)](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0)** (compiled ESM + `.d.ts` types, `PosternClient`, `PosternRelayerClient`, `discoverBlendV2Reserves`, Blend V2 & SEP-56 adapters, and `PosternLedgerWatcher`):

```sh
npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.0/postern-sdk-0.1.0.tgz @stellar/stellar-sdk
```

```ts
import { PosternClient, randomBytes32Hex } from "@postern/sdk";
import { buildBlendExit, discoverBlendV2Reserves } from "@postern/sdk/adapters";

const client = new PosternClient(); // Defaults to Testnet Postern + live Cloud Relayer
const reserves = await discoverBlendV2Reserves(client.server, lender.publicKey());
const target = reserves[0]!; // Auto-discovered Blend V2 reserve + CAP-85 Wasm hash
const ledger = await client.getLatestLedger();

// 1. Build & sign 100% offline (Keypair or Freighter SigningCallback)
const built = buildBlendExit({
  posternId: client.posternId, poolId: target.poolId, signer: lender.publicKey(),
  asset: target.assetId, amount: 40_000_000n, minGain: 39_600_000n,
  code: target.wasmHashHex, validUntil: ledger + 720, ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender);

// 2. Submit to hosted Cloud Relayer OR land directly from any unrelated fee payer
const relayed = await client.submitToRelayer(bundle);
```

- **Drop-in Smoothie / Meru React Button:** [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx)
- **Zero-Custody AI / Risk Agent Monitor:** [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs)
- **Full SDK Docs:** [`packages/sdk/README.md`](packages/sdk/README.md)

---

## 🔗 Verified Public Stellar Testnet Proofs

**Immutable Testnet Postern Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6.2 KB`, Wasm `bafe36ff…87300f6`)

| Proof | What Happened On-Chain | Direct Stellar.Expert Link |
| :--- | :--- | :--- |
| **Live Unmodified Blend V2 Exit** | Unrelated fee payer landed `+4 XLM` exit from Blend V2 (`0.00619 XLM` fee) | [e5850330…38b4aa ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| **Live Vercel → Azure Cloud Relayer** | Azure relayer (`GCENJU…U5MC`) landed `+25 XLM` exit (`0.00367 XLM` fee) | [133f2ade…11f6ca ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **Atomic Rollback → Retry (Byte-Identical)** | Included failure (`#10`) preserved auth; different relayer landed `+1,000 PUSD` | [Fail ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Land ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **Bad-Debt 400 PUSD Write-Off Shield** | Postern refused `600 vs 990` (deposit intact); plain pre-signed tx silently took `600` | [Plain Loss Tx ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |
| **OpenZeppelin SEP-56 Vault (`withdraw` / `redeem`)** | Unrelated fee payer landed unmodified SEP-56 vault exits | [Withdraw ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) · [Redeem ↗](https://stellar.expert/explorer/testnet/tx/35e411f9c3eca39800eedcfd9b88cb8c1e3bbb94f76ff5f5995e6958309dd719) |
| **CAP-85 Tag Swap Refusal → Restore** | Beacon tag swap blocked `#7 CodeHashMismatch`; restore landed `+1,000 XLM` | [Swap ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Land ↗](https://stellar.expert/explorer/testnet/tx/cdfdafa7a3614e1accb465db8bb3b7c2534d7c6e7d47916a4a5ea314d689e456) |
| **Durable Cancellation & Early Mode** | Persistent `max_ttl` cancel (`#4`) + `cash_below` trigger landing | [Cancel ↗](https://stellar.expert/explorer/testnet/tx/ad1021e7b1497574d617d7503d5323ec0ee5730b16b60a2ebc0196c45d4cff6b) · [Early ↗](https://stellar.expert/explorer/testnet/tx/96d194b389f75aeb6e631026e07d31303d7665829076f51aba05944ca3430113) |
| **Browser-to-CLI Handoff** | Signed in browser, downloaded JSON, landed by independent CLI watcher | [d7a2a445…811c1c ↗](https://stellar.expert/explorer/testnet/tx/d7a2a44501d87d24d13835f383d60ecf9848436d29f2db76732320ed25811c1c) |

*Full breakdown & XDR archives across all **50 verified Testnet transactions**: [`docs/live-evidence.md`](docs/live-evidence.md) and [`evidence/testnet-demo.json`](evidence/testnet-demo.json).*

---

## 🚀 Quick Start & Commands

100% workable locally with zero cloud dependencies (`npm run dev:web` falls back gracefully when no cloud relayer is configured).

| Command | Description |
| :--- | :--- |
| `npm run verify` | **3-second offline** cryptographic & XDR verification of all checked-in Testnet proofs. |
| `npm run dev:web` | Launch interactive Testnet app locally (`http://localhost:5173`). |
| `cargo test --workspace` | Run all **16 Rust contract & adversarial security tests** (CAP-85, CEI rollback, recipient swap, expiry boundary). |
| `npm run build:ts && npm run test:ts` | Strict TypeScript typecheck + **15 Vitest SDK, adapter, watcher & adversarial security tests**. |
| `npm run build:sdk && npm run pack:sdk` | Build standalone `@postern/sdk` (`dist-sdk/`) and pack `.tgz` / `.zip` + `SHA256SUMS.txt`. |
| `python3 scripts/market/backtest-blend.py` | Reproduce the 5,487-hour Stellar Mainnet Blend V2.1 exit backtest & summary chart. |
| `npx tsx scripts/benchmark/relayer-benchmark.ts` | Reproduce the `100` / `1,000` / `10,000` synthetic relayer scalability benchmark (local mock RPC). |
| `npm run relayer` | Start the lightweight self-hosted Testnet relayer & watcher HTTP server. |
| `npm run demo` | Re-run full end-to-end public Testnet deployment & proof suite (~2.5 min). |

---

## 🔍 Honest Limitations, Security Status & Documentation Map

- **No Independent Audit Yet:** `contracts/postern` has passed 16 Rust + 15 TS automated tests and 50 Testnet txs, but has **not** been audited by an independent security firm ([`docs/security-model.md`](docs/security-model.md)).
- **Simulated vs. Observed:** Historical backtest fill rates (`docs/backtest-report.md`) and `100/1,000/10,000` scalability runs (`docs/relayer-benchmark.md`) are clearly separated from live observed Mainnet data and live Testnet fees.
- **Unvalidated Primary Interviews:** External Blend lender and dashboard maintainer interviews currently stand at **`0` logged sessions**; our outreach kit and falsifiable pilot criteria are documented in [`docs/market-field-notes.md`](docs/market-field-notes.md).
- **Early-Mode Boundary:** Ledger-close monitoring cannot front-run single-transaction atomic flash drains.

<div align="center">

**[Backtest Report](docs/backtest-report.md)** ·
**[Security Model](docs/security-model.md)** ·
**[Relayer Benchmark](docs/relayer-benchmark.md)** ·
**[Live Testnet Evidence](docs/live-evidence.md)** ·
**[Market & GTM Notes](docs/market-field-notes.md)** ·
**[DoraHacks Kit](docs/dorahacks-submission.md)**

*Built for Stellar Hacks: Full Orbit · MIT Licensed · Zero Secrets · 100% Reproducible*

</div>
