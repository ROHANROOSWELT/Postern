# Postern — Judge Verification Guide

> **Auto-exit limit orders with a guaranteed payout floor for Stellar lenders — zero custody, works on unmodified Blend V2 pools.**

- **Live Cloud App:** https://postern-phi.vercel.app
- **Immutable Testnet Contract:** [`CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`](https://stellar.expert/explorer/testnet/contract/CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH) (`6.2 KB`, zero admin keys, zero upgrade path)
- **Live Cloud Relayer Health (Azure VM):** https://postern-phi.vercel.app/api/relayer/health (`GCENJUKUZNZGVKVAP46LVSDPGDY32G3KJS2TB3MJWFSLDSR5HGXTU5MC`)
- **Standalone SDK Release:** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.2

---

## Path 0 — 30-Second Zero-Wait Proof Check (No Wallet, No Waiting)

Inspect the 5 core verified public Stellar Testnet receipts directly on Stellar.Expert:

| # | Proof | Confirmed On-Chain Result | Direct Explorer Link |
| :-: | :--- | :--- | :--- |
| **1** | **Failed Exit at 500 PUSD Partial Cash (Auth Preserved)** | `FAILED` at Ledger `6,406,644` (`#10 GainBelowFloor`, 500 vs 1,000 floor) · Relayer A `GBFLNE…KLA3` | [View Fail Tx ↗](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) |
| **2** | **Byte-Identical Retry by Different Relayer** | `SUCCESS` at Ledger `6,406,649` · Relayer B `GCA2QR…BWP4` submits identical XDR → **`+1,000 PUSD`** to lender | [View Retry Tx ↗](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03) |
| **3** | **Bad-Debt Shield (600 vs. 990 PUSD)** | After 400 PUSD write-off, plain pre-signed tx silently pays `600 PUSD` (position closed); Postern preflight refuses `< 990 PUSD` (deposit intact) | [View Plain Loss Tx ↗](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b) |
| **4** | **Unmodified Blend V2 Exit** | `SUCCESS` · Unrelated relayer lands **`+4 XLM`** on unmodified Blend V2 (`e58503…` steady-state fee **`0.00619 XLM`**; saved offline-checked `a0a357…` paid `72.06 XLM` including TTL/footprint restore) | [Live Run `e58503…` ↗](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) · [Saved XDR `a0a357…` ↗](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) |
| **5** | **Hosted Azure Cloud Relayer** | `SUCCESS` at Ledger `6,420,913` · Azure relayer `GCENJU…U5MC` lands **`+25 XLM`** (`0.00367 XLM` fee) | [View Azure Relay Tx ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |

**3-Second Offline Cryptographic Re-Verification (Zero RPC Calls):**
```sh
npm ci && npm run verify
```
Recomputes every transaction hash, verifies Ed25519 Soroban auth signatures, confirms byte-identical authorization XDR across Tx 1 & Tx 2, verifies `ExitReceipt` amounts, verifies the 600-vs-990 write-off comparison, CAP-85 tag-swap refusal, OpenZeppelin SEP-56 `withdraw`/`redeem`, Blend V2 XDR, and scans all evidence for zero secrets.

---

## Path 1 — Live Wallet-Free Testnet Sandbox (~43–60s Measured End-to-End)

1. Open **https://postern-phi.vercel.app**.
2. Click **Launch Testnet Sandbox** — funds 3 disposable Testnet accounts via Friendbot, deploys an isolated pool, deposits `1,000 XLM`, and borrows it down to **`0 XLM` cash** *(measured `26.0s` on Dec 25; varies with Stellar Friendbot latency)*.
3. Click **Sign Exit** (Wait mode, `990 XLM` floor) — watch the live watcher probe `0 XLM` cash and hold safely with **0 gas spent** (preserving your signed auth).
4. Click **Repay** — watch the independent disposable browser relayer land your exit automatically *(total click-to-landed payout measured at **`42.6s`** end-to-end)*.
5. Click **Payout Receipt ↗** (Stellar.Expert) or **Verify Offline** — edit 1 character in the JSON to watch Ed25519 verification fail closed locally.

> **Transparency note:** The wallet-free sandbox uses a disposable browser-generated relayer keypair so judges can run isolated end-to-end tests without sharing state. Live hosted Azure relaying (`GCENJU…U5MC`) is exercised in Freighter Wallet mode and verified in Proof #5 above.

---

## Path 2 — Real Unmodified Blend V2 Pool (Freighter on Stellar Testnet)

1. Click **Connect Wallet** (Freighter switched to **Stellar Testnet**; click Friendbot if unfunded).
2. Postern **automatically discovers all 4 live Blend V2 Testnet reserves** (`XLM`, `USDC`, `wETH`, `wBTC`) via `get_reserve_list()` + `get_positions()` with zero manual contract IDs.
3. Select **XLM** *(funded instantly by Friendbot; `USDC`/`wETH`/`wBTC` require Testnet token balances)*, supply e.g. `10 XLM`, sign an exit with Freighter `signAuthEntry`, and let the **Azure Cloud Relayer** (`GCENJU…U5MC`) land your withdrawal atomically back into your wallet.
