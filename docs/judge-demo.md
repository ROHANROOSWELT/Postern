# Postern · 90-Second Judging Walkthrough

> For the fastest **30-second zero-wait path** (direct explorer links + 3-second offline check), see **[JUDGE.md](../JUDGE.md)**.

**One-line pitch:** Auto-exit limit orders with a guaranteed payout floor for Stellar lenders — zero custody, zero admin keys, works on unmodified Blend v2.1 pools.

- **Demo Video (1m 56s, 1080p, Blend v2.1):** https://www.youtube.com/watch?v=uRVe23ncV2M
- **Live Cloud App (Vercel + Azure Relayer):** https://postern-phi.vercel.app
- **30-Second Judge Guide:** [JUDGE.md](../JUDGE.md)
- **Standalone SDK (`@postern/sdk` v0.2.1):** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.2.1

---

## 90-Second Judge Flow

1. **Market & Real On-Chain Pain (15s):**
   - *Ecosystem context:* **Blend v2.1 Pools** holds **$94.93M TVL (51.87% of Stellar's $183.02M DeFi TVL)** across unmodified pools, alongside **$17.63M** in DeFindex SEP-56 vaults ([reproducible DefiLlama snapshot](evidence/stellar-defi-tam.json)).
   - *Observed reserve episodes:* Blend Fixed v2.1 USDC held `$41.4k–$77.6k` gross supply during **7 `>=95%` utilization runs (`43` readings, Oct 9 – Dec 3)** (including **2h 31m at `53.88 USDC` cash** on Nov 2 and `8` readings on Dec 3; gross supply later jumped to `$26.88M` after Dec 11 with `$1.49M` DefiLlama unborrowed TVL on Dec 24), and Blend v2.1's `apply_withdraw` silently clamps payouts after bad-debt write-downs ([market data & archive scan](blend-demand.md)).
2. **Core Soroban Proof — Retryable Atomic Rollback (20s):**
   - An included transaction reverts when pool cash is only `500 PUSD` against a `1,000 PUSD` floor (`#10 GainBelowFloor`), yet **preserves the exact signed Soroban authorization** so a different fee payer lands the byte-identical signed authorization after repayment and delivers `1,000 PUSD` straight to the lender: [Included failure](https://stellar.expert/explorer/testnet/tx/533b7d94b4b51e9516c314cf0d1b1e1b6d1f1f848fde6a7d0f28db9e027708a6) → [Payout](https://stellar.expert/explorer/testnet/tx/e01c6d092ea6151db3808cfe4bb28c7e841edac6a77082bba552a59ac30c1326).
3. **Why Postern Beats Plain Pre-Signed Auth + Permissionless Keeper Tips (20s):**
   - After a `400 PUSD` bad-debt write-off (`07e944…`), a plain pre-signed withdrawal silently takes `600 PUSD` and closes the position ([Plain withdrawal](https://stellar.expert/explorer/testnet/tx/891a51351ed72f830fe4667021edda1dfa45f573f85133c39fc8c8e5f7aea9f6)). Postern refuses below the `990 PUSD` floor on preflight and leaves the lender's remaining share position intact ([XDR proof](../evidence/testnet-demo.json)).
   - With `exit_with_tip` (`require_auth_for_args`), lenders can attach an optional permissionless keeper tip (`2d4e50…`: `+95 PUSD` net to lender, `+5 PUSD` to unrelated keeper, `0` Postern custody). Replay all 3 live in **[`/#attack`](https://postern-phi.vercel.app/#attack)** and inspect live Mainnet Blend v2.1 pools in **[`/#mainnet`](https://postern-phi.vercel.app/#mainnet)**.
4. **Live Unmodified Protocol & Cloud Relayer Proof (20s):**
   - Unrelated fee payer lands a `+4 XLM` exit on the **official unmodified Blend v2.1 Testnet pool** (`CB3447A4…A52Q`) via the immutable Postern contract ([Verified Blend v2.1 exit `cf3b32…`](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66) · `0.00448 XLM` fee · [CLI smoke `51a4c3…`](https://stellar.expert/explorer/testnet/tx/51a4c366b27645f9ec00ed516d25ae7cbc01fb1daa4168e16957d786593dc146)); live **OpenZeppelin SEP-56** vault exit + **CAP-85** tag-swap (`#7` preflight refusal) ([full evidence index](live-evidence.md)).
   - Live **Vercel → Azure Cloud Relayer** (`GCENJU…U5MC`, `0` poller idle RPC calls, allowlisting Blend v2.1 `CB3447A4…A52Q`) powers `/#embed` and landed a `25 XLM` fixture exit for **`0.00367 XLM`** ([Azure fixture payout `133f2a…`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca)).
5. **Primary Distribution Wedge & Economics (15s):**
   - Contract stays **0%-fee & adminless**; extrapolating `cf3b32…` (`0.00448 XLM`) × `10,000` exits gives **`44.75 XLM`** (excluding one-time TTL restores). Primary proposed wedge: Blend dashboards/wallets (**Smoothie, Meru**) embed the drop-in React button (`examples/smoothie-arm-exit-button.tsx`) using `@postern/sdk` and sponsor exits off-chain as a retention feature (business model hypotheses & `0` logged interviews disclosed transparently in [market-field-notes.md](market-field-notes.md)).

---

## Try It Live or Verify Offline

- **Live Clickable App (zero setup):** Open **https://postern-phi.vercel.app** — click **0-Wait Verified Receipts** for instant explorer proof, open **[Blend Portfolio Embed Preview (`/#embed`)](https://postern-phi.vercel.app/#embed)** to test live Wait-mode arm → top-up → Azure auto-land on unmodified Blend v2.1 with zero wallet, click **Launch Testnet Sandbox** (`~43–60s` live run using a disposable browser relayer), or connect Freighter on Testnet for real Blend v2.1 (`XLM` funded via Friendbot).
- **Offline Cryptographic Audit (~2–3s after `npm ci`):** `npm ci && npm run verify`
- **Install Standalone SDK:** Add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to `package.json` (for upstream `@stellar/stellar-sdk@17.5.0`), then run `npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.2.1/postern-sdk-0.2.1.tgz @stellar/stellar-sdk`
- **Reproduce Live Stellar TAM Snapshot:** `node scripts/market/stellar-tam.mjs`
