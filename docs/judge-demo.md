# Postern · 90-Second Judging Walkthrough

> For the fastest **30-second zero-wait path** (direct explorer links + 3-second offline check), see **[JUDGE.md](../JUDGE.md)**.

**One-line pitch:** Auto-exit limit orders with a guaranteed payout floor for Stellar lenders — zero custody, zero admin keys, works on unmodified Blend V2 pools.

- **Captioned Demo Video (1m 38s, 1080p):** https://youtu.be/kEkEZUTPj7A
- **Live Cloud App (Vercel + Azure Relayer):** https://postern-phi.vercel.app
- **30-Second Judge Guide:** [JUDGE.md](../JUDGE.md)
- **Standalone SDK (`@postern/sdk` v0.1.21):** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.21

---

## 90-Second Judge Flow

1. **Market & Real On-Chain Pain (15s):**
   - *Ecosystem context:* **Blend Pools V2** holds **$94.93M TVL (51.87% of Stellar's $183.02M DeFi TVL)** across unmodified pools, alongside **$17.63M** in DeFindex SEP-56 vaults ([reproducible DefiLlama snapshot](evidence/stellar-defi-tam.json)).
   - *Observed reserve episodes:* Blend Fixed v2.1 USDC held `$41.4k–$77.6k` gross supply during **7 `>=95%` utilization runs (`43` readings, Oct 9 – Dec 3)** (including **2h 31m at `53.88 USDC` cash** on Nov 2 and `8` readings on Dec 3; gross supply later jumped to `$26.88M` after Dec 11 with `$1.49M` DefiLlama unborrowed TVL on Dec 24), and Blend V2's `apply_withdraw` silently clamps payouts after bad-debt write-downs ([market data & archive scan](blend-demand.md)).
2. **Core Soroban Proof — Retryable Atomic Rollback (20s):**
   - An included transaction reverts when pool cash is only `500 PUSD` against a `1,000 PUSD` floor (`#10 GainBelowFloor`), yet **preserves the exact signed Soroban authorization** so a different fee payer lands the byte-identical signed authorization after repayment and delivers `1,000 PUSD` straight to the lender: [Included failure](https://stellar.expert/explorer/testnet/tx/533b7d94b4b51e9516c314cf0d1b1e1b6d1f1f848fde6a7d0f28db9e027708a6) → [Payout](https://stellar.expert/explorer/testnet/tx/e01c6d092ea6151db3808cfe4bb28c7e841edac6a77082bba552a59ac30c1326).
3. **Why Postern Beats Plain Pre-Signed Auth + Permissionless Keeper Tips (20s):**
   - After a `400 PUSD` bad-debt write-off (`07e944…`), a plain pre-signed withdrawal silently takes `600 PUSD` and closes the position ([Plain withdrawal](https://stellar.expert/explorer/testnet/tx/891a51351ed72f830fe4667021edda1dfa45f573f85133c39fc8c8e5f7aea9f6)). Postern refuses below the `990 PUSD` floor on preflight and leaves the lender's remaining share position intact ([XDR proof](../evidence/testnet-demo.json)).
   - With `exit_with_tip` (`require_auth_for_args`), lenders can attach an optional permissionless keeper tip (`2d4e50…`: `+95 PUSD` net to lender, `+5 PUSD` to unrelated keeper, `0` Postern custody). Replay all 3 live in **[`/#attack`](https://postern-phi.vercel.app/#attack)** and inspect live Mainnet Blend V2 pools in **[`/#mainnet`](https://postern-phi.vercel.app/#mainnet)**.
4. **Live Unmodified Protocol & Cloud Relayer Proof (20s):**
   - Unrelated fee payer lands a `4 XLM` exit on the **real unmodified Blend V2 testnet pool** via the v2 contract ([v2 Blend exit `ee93f1…`](https://stellar.expert/explorer/testnet/tx/ee93f109a55ff6e6548bb8245e3b52c741b756a4224d9b946dbff0c41470d222) · [steady-state `e58503…`](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa)); live **OpenZeppelin SEP-56** vault exit + **CAP-85** tag-swap (`#7` preflight refusal) ([full evidence index](live-evidence.md)).
   - Live **Vercel → Azure Cloud Relayer** (`GCENJU…U5MC`, `0` poller idle RPC calls) landed an autonomous **Wait-mode `+6 XLM` exit** on unmodified Blend V2 via the live `/#embed` preview ([Blend Wait Auto-Land `1b6162…`](https://stellar.expert/explorer/testnet/tx/1b61627ed27f276497e882ddbd9eee44a3381094b66a28a05736ec92ed04618b)), an immediate **`+4 XLM` Blend V2 exit** for **`0.00401 XLM`** ([Azure Blend V2 payout `b469f6…`](https://stellar.expert/explorer/testnet/tx/b469f69e5677f929ddda38f3b82a0954a970f6f14072c775586293f4c6785f4f)), and a `25 XLM` fixture exit for **`0.00367 XLM`** ([Azure fixture payout `133f2a…`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca)).
5. **Primary Distribution Wedge & Economics (15s):**
   - Contract stays **0%-fee & adminless**; extrapolating `e58503…` (`0.00619 XLM`) × `10,000` exits gives **`61.86 XLM`** (excluding one-time TTL restores). Primary proposed wedge: Blend dashboards/wallets (**Smoothie, Meru**) embed the drop-in React button (`examples/smoothie-arm-exit-button.tsx`) using `@postern/sdk` and sponsor exits off-chain as a retention feature (business model hypotheses & `0` logged interviews disclosed transparently in [market-field-notes.md](market-field-notes.md)).

---

## Try It Live or Verify Offline

- **Live Clickable App (zero setup):** Open **https://postern-phi.vercel.app** — click **0-Wait Verified Receipts** for instant explorer proof, open **[Blend Portfolio Embed Preview (`/#embed`)](https://postern-phi.vercel.app/#embed)** to test live Wait-mode arm → top-up → Azure auto-land on unmodified Blend V2 with zero wallet, click **Launch Testnet Sandbox** (`~43–60s` live run using a disposable browser relayer), or connect Freighter on Testnet for real Blend V2 (`XLM` funded via Friendbot).
- **Offline Cryptographic Audit (~2–3s after `npm ci`):** `npm ci && npm run verify`
- **Install Standalone SDK:** Add `"overrides": { "axios": ">=1.22.0 <2.0.0" }` to `package.json` (for upstream `@stellar/stellar-sdk@17.5.0`), then run `npm install https://github.com/ROHANROOSWELT/Postern/releases/download/v0.1.21/postern-sdk-0.1.21.tgz @stellar/stellar-sdk`
- **Reproduce Live Stellar TAM Snapshot:** `node scripts/market/stellar-tam.mjs`
