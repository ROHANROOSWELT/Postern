# Postern · Stellar Hacks: Full Orbit Submission Kit

*Ready-to-paste DoraHacks submission summary & 2-minute demo script aligned to the official 100-point Full Orbit rubric (`Working Product 30 · Innovation 25 · Market Fit 25 · Code Quality 20`).*

---

## One-Line Pitch
**Postern** is an immutable, adminless Soroban withdrawal wrapper + TypeScript SDK (`@postern/sdk`) that lets Stellar lenders pre-sign an exit **once** with an on-chain minimum payout floor, optional early-exit cash trigger, and CAP-85 code pinning—so any unrelated relayer or AI agent can land it atomically when liquidity returns, with **zero custody** and **zero protocol modifications**.

## Quick Links for Judges
- **Live Cloud App (Vercel + Azure Relayer):** https://postern-phi.vercel.app
- **Standalone SDK Release (`@postern/sdk` v0.1.0):** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.0
- **GitHub Repository:** https://github.com/ROHANROOSWELT/Postern
- **Immutable Testnet Contract:** `CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`
- **Live Cloud Relayer Health:** https://postern-phi.vercel.app/api/relayer/health

---

## Why Postern Wins Each Rubric Pillar

### 1. Working Product (30 pts)
- **Live & Zero-Setup:** Open https://postern-phi.vercel.app — connect **Freighter (Stellar Testnet)** to transact 100% on-chain against the **real unmodified Blend V2 Testnet pool** (`CCEBVD…4HGF`) or deploy an isolated crunch pool, OR try the **1-click Testnet sandbox** with zero wallet setup.
- **24/7 Cloud Relayer:** Signed exits are automatically watched and submitted on Stellar Testnet by an unrelated Azure VM relayer (`GCENJU…U5MC`, `~93 MB` RAM, `0` idle RPC calls).
- **50 Verified Public Stellar Testnet Transactions:** Including live unmodified Blend V2 (`e58503…`), OpenZeppelin SEP-56 `withdraw` & `redeem`, CAP-85 ExternalRef tag swap, atomic rollback retry (`602ea9…` → `284213…`), bad-debt 400 PUSD write-off comparison (`014220…`), browser-to-CLI handoff, and live Vercel → Azure relayer landing (`133f2a…`).
- **3-Second Offline Judge Verification:** `npm ci && npm run verify` re-verifies every XDR envelope, Ed25519 signature, receipt, and zero-secret check offline.

### 2. Innovation (25 pts)
- **Protocol 30 Native Primitive:** Combines Soroban atomic auth preservation on rollback + **Protocol 28/30 CAP-85** `ExternalRef` executable resolution & double-checked Wasm pinning + persistent max-TTL durable cancellation bounded by `env.ledger().max_live_until_ledger()`.
- **Zero-Custody AI / Autonomous Agent Delegation:** Gives AI portfolio agents and relayers a strictly bounded, non-custodial exit ticket they can execute without ever touching user keys or risking bad-debt haircuts (`examples/ai-agent-risk-monitor.mjs`).

### 3. Market Fit (25 pts) — *"Who is it for, and would they actually use it?"*
- **3 Clear Target Personas:**
  1. **Active Blend Lenders (`$94.93M` TVL — 51.87% of Stellar's `$183.02M` DeFi TVL):** Blend Fixed v2.1 USDC (`$1.49M` @ `6.58% APY`) spent **43 hours >95% utilization across 7 episodes** (including 2h 31m at `53.88 USDC` cash on Nov 2), and Blend V2's `apply_withdraw` silently clamps payouts after bad-debt write-downs. Postern lets lenders sign once and sleep.
  2. **Blend Dashboards & Consumer Wallets (Smoothie, Meru, Varial):** Embed a zero-custody **"Arm Protected Exit"** button in `<50 lines` (`examples/smoothie-arm-exit-button.tsx`). Measured on-chain fee is **`0.00619 XLM` per Blend exit** (`61.86 XLM` for 10,000 exits!), making sponsored auto-exits trivial (`$49–$199/mo` SaaS tier).
  3. **SEP-56 Vault Curators & AI Risk Agents (DeFindex `$17.63M`, Gami Labs `$42.14M`, Upshift):** Enforce atomic payout floors and CAP-85 upgrade pinning on strategy unwinds without modifying vault contracts (`$499–$1,500/mo` SaaS tier).
- **Reproducible Market Data:** `node scripts/market/stellar-tam.mjs`, `scripts/market/blend-usdc-hourly.py`, and `scripts/market/verify-blend-cash-sequence.mjs`.
- **Full Transparency:** We explicitly document counterevidence, Early-mode limits, and that primary external interviews are our immediate next milestone (`docs/market-field-notes.md`).

### 4. Code Quality (20 pts)
- **6.2 KB Immutable, Adminless Rust Contract** (`contracts/postern`) with CEI ordering, 0 admin keys, and **12 Rust unit tests**.
- **Standalone `@postern/sdk` v0.1.0** on GitHub Releases with full `.d.ts` types, subpath exports (`@postern/sdk`, `@postern/sdk/adapters`, `@postern/sdk/watcher`), **11 TypeScript unit tests**, and verified isolated consumer install.
- **100% Local Portability:** Zero hardcoded cloud IPs or secrets in Git; `npm run dev:web` works standalone locally for any judge.

---

## 2-Minute Demo Video Script (Record with Screen Recorder!)

1. **0:00–0:20 — The Pain (Live Data):** Show `README.md` / Nov 2 Blend chart: *"Blend holds $95M on Stellar—over half of Stellar DeFi TVL. Fixed v2.1 USDC stayed at $54 cash for 2.5 hours, and Blend silently clamps payouts on bad debt. With Postern, lenders sign once with a hard on-chain floor and walk away."*
2. **0:20–0:55 — Live Cloud App (`https://postern-phi.vercel.app`):**
   - Show Dynamic Island: `Stellar Testnet live · Cloud Relayer Ready`.
   - Click **Connect Freighter** → **Connect Live Blend V2 Pool** (real unmodified Blend V2 contract!) OR show the **1-click crunch pool** at `0 XLM` cash → sign a **Wait exit** → click **Repay** → watch the exit land automatically and click the live **Stellar.Expert** link!
3. **0:55–1:25 — Why It's Uniquely Possible on Stellar:**
   - Open **Activity / Offline Verifier** → tamper 1 digit in the JSON → watch Ed25519 verification immediately fail closed with 0 RPC calls.
   - Mention CAP-85 Wasm pinning, durable cancel, and `0.00619 XLM` measured Blend exit fee.
4. **1:25–1:55 — Ecosystem Distribution & `@postern/sdk`:**
   - Show the **GitHub Release v0.1.0** (`npm install .../postern-sdk-0.1.0.tgz`) and `examples/smoothie-arm-exit-button.tsx` + `examples/ai-agent-risk-monitor.mjs`.
   - Run `npm run verify` in terminal (3 seconds → all 50 Testnet proofs & XDR verified offline!).
5. **1:55–2:00 — Close:** *"Immutable, zero custody, live on Blend V2 and SEP-56 today. Built natively for Stellar Protocol 30."*
