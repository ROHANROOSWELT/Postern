# Postern · Stellar Hacks: Full Orbit Submission Kit

*Ready-to-paste DoraHacks submission copy & 2-minute demo script mapped directly to the official 100-point Full Orbit rubric (`Working Product 30 · Innovation 25 · Market Fit 25 · Code Quality 20`).*

---

## One-Line Pitch
**Postern** is an immutable, adminless Soroban withdrawal wrapper + TypeScript SDK (`@postern/sdk`) that lets Stellar lenders pre-sign an exit **once** with a hard on-chain minimum payout floor, optional early-exit cash trigger, and CAP-85 Wasm code pinning—so any unrelated relayer or AI risk agent can land it atomically when liquidity returns, with **zero custody** and **zero protocol modifications**.

## Quick Links for Judges
- **Live Cloud App (Vercel + Azure Relayer):** https://postern-phi.vercel.app
- **Standalone SDK Release (`@postern/sdk` v0.1.0):** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0
- **GitHub Repository:** https://github.com/ROHANROOSWELT/Postern
- **Immutable Testnet Contract:** `CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`
- **Live Cloud Relayer Health:** https://postern-phi.vercel.app/api/relayer/health

---

## Rubric Breakdown (Verified Evidence Only)

### 1. Working Product (30 pts)
- **Try in 60 Seconds (Zero Setup):** Open https://postern-phi.vercel.app and click **Launch 60s Testnet Flow** to walk through all 5 live on-chain steps (`0-cash pool → Sign exit → Restore cash → Independent relayer lands → Direct payout receipt + Offline Ed25519 verifier`).
- **Automatic Blend V2 Position Discovery (Freighter Testnet):** Connecting Freighter automatically discovers all 4 live Blend V2 Testnet reserves (`XLM`, `USDC`, `wETH`, `wBTC`) via `get_reserve_list()` + `get_positions()` with zero manual contract IDs, and routes signed exits to our 24/7 Azure Cloud Relayer (`GCENJU…U5MC`).
- **50 Verified Public Stellar Testnet Transactions** + **3-second offline verifier (`npm run verify`)**.
- **Proven Relayer Scalability:** Per-`(pool, token)` pool-cash deduplication (`src/server/relayer-engine.ts`) evaluates **10,000 pending exit bundles in `7.10 ms`** (`57.9 MB` heap) at **`72 RPC/min`** (`-99.94%` vs. naive polling; synthetic local mock RPC benchmark in `docs/relayer-benchmark.md`).

### 2. Innovation (25 pts)
- **Native Stellar Protocol 26 + 28 + 30 Architecture:** Atomic Soroban auth preservation across rollback + **CAP-85** `ExternalRef` double-checked Wasm pinning (`target.executable()`) + persistent `max_ttl` durable cancellation bounded by `max_live_until_ledger()`.
- **Zero-Custody AI Risk Agent Delegation:** Runnable autonomous risk agent (`examples/ai-agent-risk-monitor.mjs`) monitors live Blend V2 pool utilization (`92.37%` on Testnet) and executes pre-signed exits without ever holding lender keys.

### 3. Market Fit (25 pts) — *"Who is it for, and would they actually use it?"*
- **Reproducible 5,487-Hour Mainnet Blend V2.1 Backtest (`docs/backtest-report.md`):**
  - **Observed Facts:** Blend Pools V2 holds **$94.93M TVL (51.87% of Stellar's `$183.02M` DeFi TVL)**. Fixed v2.1 **USDC** spent **`216h >= 90%`** and **`43h >= 95%`** across 7 episodes (min cash `0.00 USDC`; Nov 2 ledger scan: `53.88 USDC` for `2h 31m 45s`). Fixed v2.1 **EURC** spent **`262h >= 90%`** (14.3% of observed hours). Control reserve **XLM** stayed `<= 63.26%`.
  - **Simulated Postern Outcomes:** `$1,000` USDC and `2,000 EURC` blocked Wait exits achieved **`100.0%` 24h fill rates** (median `2.5h` / `4.0h`, holding `100%` even under **50% rival drain**); `$5,000` USDC Early exits triggered at `85%` utilization escaped **`83.33%` (`10/12`)** of crunches before cash collapsed.
- **3 Clear Personas & Drop-In B2B2C Distribution:**
  1. **Blend USDC/EURC Lenders** (zero babysitting + hard bad-debt haircut shield).
  2. **Dashboards & Wallets (Smoothie, Meru, Varial):** `<50-line` `<ArmBlendExitButton />` (`examples/smoothie-arm-exit-button.tsx`), sponsored at **`0.00619 XLM` per live Blend V2 exit** (`61.86 XLM` ≈ `$9.28` for 10,000 exits/month; `$49–$199/mo` SaaS tier).
  3. **SEP-56 Vault Curators & AI Agents (DeFindex `$17.63M`, Gami `$42.14M`):** `$499–$1,500/mo` risk-guardrail tier.
- **Strict Honesty:** Explicitly separates observed Mainnet facts from simulated backtest/benchmark outcomes and documents `0` logged external interviews + no third-party audit yet.

### 4. Code Quality (20 pts)
- **31 Automated Tests Passing:** **16 Rust contract & adversarial tests** (CEI 1-stroop rollback, recipient-swap floor block, exact expiry boundary, self-reentry/non-Wasm rejection, CAP-85 beacon swap, durable cancel) + **15 TypeScript tests** (9-mutation tampered auth matrix, Blend `to`-swap, concurrent cancel race, expiry precheck) — documented in `docs/security-model.md`.
- **Standalone `@postern/sdk` v0.1.0** on GitHub Releases (`dist/`, `.d.ts` maps, `discoverBlendV2Reserves`, Blend V2 & SEP-56 adapters, `PosternLedgerWatcher`), 100% local portability with zero hardcoded cloud IPs or secrets.

---

## 2-Minute Demo Video Script

1. **0:00–0:20 — Mainnet Problem & Backtest:** Show `docs/evidence/blend-backtest-summary.png`: *"Blend holds $95M—52% of Stellar DeFi. Across 5,487 Mainnet hours, USDC and EURC spent 12–14% of the quarter above 90% utilization, and Blend silently clamps payouts on bad debt."*
2. **0:20–0:55 — Try Postern in 60 Seconds (`https://postern-phi.vercel.app`):** Click **Launch 60s Testnet Flow** → show `0 XLM` pool → **Sign Exit** (`990 XLM` floor) → **Repay** → watch the independent relayer land it → click **Payout Receipt ↗** & **Verify Offline** (tamper 1 digit to show instant Ed25519 refusal).
3. **0:55–1:25 — Live Unmodified Blend V2 Discovery:** Connect Freighter → show the 4 auto-discovered Blend V2 Testnet reserves (`XLM`, `USDC`, `wETH`, `wBTC` with live `92%–99%` utilization) → show zero manual contract IDs + Azure Cloud Relayer readiness.
4. **1:25–1:55 — SDK, Scalability & Offline Proof:** Show `@postern/sdk` GitHub Release, `examples/smoothie-arm-exit-button.tsx`, `10,000` bundles in `7.1ms` (`-99.94%` RPC), and run `npm run verify` + `cargo test --workspace` (31/31 tests passing!).
5. **1:55–2:00 — Close:** *"Immutable, zero custody, zero admin keys, proven live on Blend V2 and SEP-56. Built natively for Stellar Protocol 30."*
