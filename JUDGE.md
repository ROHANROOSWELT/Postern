# Postern — Judge Verification Guide

> **Sign once. Get at least your minimum payout straight to your wallet, or the withdrawal reverts — zero vault, zero custody, works on unmodified Blend V2 pools.**

- **Captioned Demo Video (1m 38s, 1080p):** https://youtu.be/kEkEZUTPj7A
- **Live Cloud App:** https://postern-phi.vercel.app (**[Blend Portfolio Embed Preview](https://postern-phi.vercel.app/#embed)**)
- **Immutable Testnet Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6,218` bytes, zero admin keys, zero upgrade path)
- **Live Cloud Relayer Health (Vercel → Azure, reports deployed `gitSha`):** https://postern-phi.vercel.app/api/relayer/health (`GCENJUKUZNZGVKVAP46LVSDPGDY32G3KJS2TB3MJWFSLDSR5HGXTU5MC`)
- **Standalone SDK Release:** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.21

---

## Path 0 — Fast Zero-Wait Proof Check (No Wallet, No Waiting)

Inspect the 5 core verified public Stellar Testnet receipts directly on Stellar.Expert:

| # | Proof | Confirmed On-Chain Result | Direct Explorer Link |
| :-: | :--- | :--- | :--- |
| **1** | **Failed Exit at 500 PUSD Partial Cash (Auth Preserved)** | `FAILED` at Ledger `6,406,644` (`#10 GainBelowFloor`, 500 vs 1,000 floor) · Relayer A `GBFLNE…KLA3` | [View Fail Tx ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) |
| **2** | **Byte-Identical Auth Retry by Different Relayer** | `SUCCESS` at Ledger `6,406,649` · Relayer B `GCA2QR…BWP4` submits **byte-identical signed `SorobanAuthorizationEntry`** → **`+1,000 PUSD`** to lender | [View Retry Tx ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **3** | **Bad-Debt Shield (600 vs. 990 PUSD)** | After 400 PUSD write-off, plain pre-signed tx silently pays `600 PUSD` and closes position; Postern preflight refuses `< 990 PUSD`, preserving the lender's remaining share position *(post-write-off claim remains impaired to 600 PUSD until recovery)* | [View Plain Loss Tx ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |
| **4** | **Unmodified Blend V2 Exit** | `SUCCESS` · Unrelated relayer lands **`+4 XLM`** on unmodified Blend V2 (`e58503…` steady-state fee **`0.00619 XLM`**, live RPC; saved offline-checked `a0a357…` paid `72.06 XLM` including Testnet TTL/footprint cost) | [Live Run `e58503…` ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Saved XDR `a0a357…` ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| **5** | **Hosted Azure Cloud Relayer (Blend V2 Wait + Immediate + Fixture)** | `SUCCESS` · Azure relayer `GCENJU…U5MC` holds `#10` below floor then autonomously lands **`+6 XLM` on unmodified Blend V2** (`1b6162…`, zero manual retry), **`+4 XLM`** immediate Blend V2 (`0.00401 XLM`, `b469f6…`), and **`+25 XLM`** fixture (`0.00367 XLM`, `133f2a…`) | [Blend Wait Auto-Land `1b6162…` ↗](https://stellar.expert/explorer/testnet/tx/1b61627ed27f276497e882ddbd9eee44a3381094b66a28a05736ec92ed04618b) · [Blend `b469f6…` ↗](https://stellar.expert/explorer/testnet/tx/b469f69e5677f929ddda38f3b82a0954a970f6f14072c775586293f4c6785f4f) · [Fixture `133f2a…` ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |

**Offline Cryptographic Re-Verification (~2–3s after `npm ci`; ~6–7s combined):**
```sh
npm ci && npm run verify
```
*(To re-run the entire live Testnet proof sequence from scratch after building contracts with `stellar-cli 30.1.0`: `stellar contract build && npm run demo`.)*
Runs 100% offline after `npm ci` against the saved `evidence/` JSON files: recomputes transaction hashes, verifies Ed25519 Soroban auth signatures, confirms byte-identical `SorobanAuthorizationEntry` XDR across Tx 1 & Tx 2 (`602ea9…` / `284213…`), checks `ExitReceipt` amounts, verifies the 600-vs-990 write-off comparison (`014220…`), CAP-85 tag-swap refusal, OpenZeppelin SEP-56 `withdraw`/`redeem`, saved Blend V2 receipt (`a0a357…`), browser-to-CLI handoff, and scans tracked evidence files for secret keys. *(Newer live receipts `e58503…`, `133f2a…`, `b469f6…`, and `1b6162…` are inspected via Stellar.Expert / Horizon rather than bundled in `evidence/`.)*

---

## Path 1 — Live Wallet-Free Testnet Sandbox (~43–60s End-to-End)

1. Open **https://postern-phi.vercel.app**.
2. Click **Launch Testnet Sandbox** — funds 3 disposable Testnet accounts via Friendbot, deploys an isolated pool, deposits `1,000 XLM`, and borrows it down to **`0 XLM` cash** *(~26–30s depending on Stellar Friendbot latency)*.
3. Click **Sign Exit** (Wait mode, `990 XLM` floor, `24h` / `17,280`-ledger default) — watch the live watcher probe `0 XLM` cash and hold safely with **0 gas spent** (preserving your signed authorization).
4. Click **Repay** — watch the independent disposable browser relayer land your exit automatically *(~43–55s total end-to-end)*.
5. Click **Payout Receipt ↗** (Stellar.Expert) or **Verify Offline** — edit 1 character in the JSON to watch Ed25519 verification fail closed locally.

> **Transparency note:** The wallet-free sandbox uses a disposable browser-generated relayer keypair so judges can run isolated end-to-end tests without sharing state. Live hosted Azure relaying (`GCENJU…U5MC`) is exercised in Freighter Wallet mode and verified in Proof #5 above.

---

## Path 2 — Proposed Blend Portfolio Embed Preview (Real Unmodified Blend V2 + Hosted Azure Relayer, No Wallet Required)

1. Open **https://postern-phi.vercel.app/#embed** (clearly labeled preview of our proposed Smoothie / Meru integration).
2. Click **1. Supply 5 XLM (No Wallet)** — funds a fresh Testnet account via Friendbot, supplies `5 XLM` to the **real unmodified Blend V2 Testnet pool** (`CCEBVDYM…`), and auto-discovers all 4 live Blend reserves (`XLM`, `USDC`, `wETH`, `wBTC`). *(Or connect Freighter on Testnet to use your own wallet.)*
3. Click the inline **Arm Protected Exit** button on the `XLM` position row → choose **Immediate Land (`4 XLM`)** OR **Wait-Mode Hold → Auto-Land (`6 XLM` floor)** → **Sign Protected Exit Offline (0 Gas)** → verify the offline Ed25519 signature, test durable on-chain **Cancel**, or click **Land via Azure Relayer**. In Wait-Mode (`6 XLM` floor on `5 XLM` supplied), Azure holds safely at `0` gas (`#10 GainBelowFloor`) while the UI polls every 3.5s; clicking **Top Up +2 XLM** lets Azure's background ledger poller land **`+6 XLM`** automatically with **zero manual retry** and updates the live Stellar.Expert receipt.
