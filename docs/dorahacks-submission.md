# Postern · Stellar Hacks: Full Orbit Submission Kit

*Ready-to-paste DoraHacks BUIDL entry & 90-second captioned demo video script aligned to the official 100-point Full Orbit rubric (`Working Product 30 · Innovation 25 · Market Fit 25 · Code Quality 20`).*

---

## Above-the-Fold DoraHacks Links (Paste in Exact Order)
1. **90s Captioned Demo Video:** *(insert YouTube Unlisted/Public link once recorded)*
2. **Live Cloud App (Testnet):** https://postern-phi.vercel.app · **[Blend Portfolio Embed Preview (No Wallet)](https://postern-phi.vercel.app/#embed)**
3. **30-Second Judge Guide:** https://github.com/ROHANROOSWELT/Postern/blob/main/JUDGE.md
4. **Immutable Testnet Contract:** `CBXSEN44U6VC7UXJWK46WWQQ7B5Z6DNUGS4AEGBDSYFK5H3MT5LWETQH`
5. **Failed Tx → Byte-Identical Retry:** [Fail `602ea9…`](https://stellar.expert/explorer/testnet/tx/602ea90683441f129cfc9d85cffb5b7c87cf43c6c7eef1fcdebcf327967a0b26) · [Retry `284213…`](https://stellar.expert/explorer/testnet/tx/284213191e240242def8c5eb273b7c938c8c788b39783f0a6c4a781b9af7cb03)
6. **Plain 600 PUSD Loss vs. 990 Floor:** [Plain `014220…`](https://stellar.expert/explorer/testnet/tx/0142201d832e9c83f04d3221b1ab5113c780311e3a0da11fb5837e757e84011b)
7. **Unmodified Blend V2 Payout:** [Saved `a0a357…`](https://stellar.expert/explorer/testnet/tx/a0a35757ebf04f5022f4858658dcbd94156f91b2ee370cec6dfe48dd62dbb94b) · [Live `e58503…`](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa)
8. **Hosted Azure Relayer Proof (Blend V2 Wait + Immediate + Fixture):** [Blend Wait Auto-Land `1b6162…`](https://stellar.expert/explorer/testnet/tx/1b61627ed27f276497e882ddbd9eee44a3381094b66a28a05736ec92ed04618b) · [Blend `b469f6…`](https://stellar.expert/explorer/testnet/tx/b469f69e5677f929ddda38f3b82a0954a970f6f14072c775586293f4c6785f4f) · [Fixture `133f2a…`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) · [Health](https://postern-phi.vercel.app/api/relayer/health)
9. **Standalone SDK Release (`@postern/sdk` v0.1.20):** https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.1.20
10. **Cover Image to Upload:** `docs/evidence/postern-hero-comparison.png`

---

## Ready-to-Paste DoraHacks Description

**Suggested Title / Tagline:** *Postern — Zero-Custody Pre-Signed Exit Orders for Unmodified Stellar Blend V2 Pools (Zero Vault · Zero Migration)*

> **Sign once. Get at least your minimum payout straight to your wallet, or the withdrawal reverts.**
>
> When borrowers spike utilization on a Stellar lending pool—like Blend Fixed v2.1 USDC holding only **~53.88 USDC for 2½ hours** on November 2—lenders are stuck refreshing the UI, or worse, a plain pre-signed withdrawal silently eats a bad-debt haircut because Blend V2 clamps payouts instead of reverting.
>
> Unlike wrapper-vault architectures that force users to migrate into custodial contracts, **Postern** is a single immutable `6.2 KB` adminless contract (**zero vault, zero custody, zero migration**). A lender signs an exit **once** offline with a minimum payout floor (`min_gain`), a `~24h` default expiry (`17,280` ledgers, revocable anytime on-chain via `cancel()`), optional early-exit cash trigger (`cash_below`), and **Protocol 28/30 CAP-85** pinned Wasm hash. Building on Soroban's native host authorization model, any relayer can submit the signed exit when liquidity returns—funds settle directly to the lender's wallet (given an honest token), and any shortfall rolls back atomically while keeping the signed authorization valid for retry.
>
> **Verified Public Stellar Testnet Proofs (re-check saved `evidence/` receipts offline in ~2–3s via `npm run verify` after `npm ci`; live RPC receipts `e58503…`, `1b6162…`, `133f2a…`, and `b469f6…` via Stellar.Expert):**
> - **Fail @ 500 PUSD → Byte-Identical Auth Retry (`CBXSEN44…WETQH`):** Relayer A reverted when pool cash was only `500 PUSD` against a `1,000 PUSD` floor (`602ea9…`, `#10 GainBelowFloor`); after repayment, unrelated Relayer B landed the **byte-identical signed `SorobanAuthorizationEntry`** and delivered **`+1,000 PUSD`** to the lender (`284213…`).
> - **Bad-Debt Shield (600 vs. 990 PUSD):** After a 400 PUSD fixture write-off, a plain pre-signed exit silently paid `600 PUSD` and closed the position (`014220…`); Postern refused `< 990 PUSD` on preflight, preserving the lender's remaining share position *(post-write-off claim remains impaired to 600 PUSD until recovery)*.
> - **Unmodified Blend V2 & SEP-56 + Hosted Azure Relayer:** Unrelated relayers landed `+4 XLM` directly on unmodified **Blend V2** via the live **Azure Cloud Relayer** (`b469f6…`, `0.00401 XLM` fee, `GCENJU…U5MC`) and CLI (`e58503…`, **`0.00619 XLM` fee**; saved offline-checked `a0a357…` paid `72.06 XLM` including Testnet TTL/footprint cost), OpenZeppelin **SEP-56** (`ddb232…`), CAP-85 beacon tag-swap (`55d2f9…` → `cdfdaf…`), and Azure fixture relay (`133f2a…`).
>
> **Market Fit, Distribution & Relayer Economics:**
> Across 5,487 observed Stellar Mainnet hourly readings on Blend Fixed v2.1 (`1,829` per asset across `USDC`, `EURC`, `XLM`, Oct 9 – Dec 24), stablecoin reserves spent **11.8%–14.3% of readings `>=90%` utilized** (all 7 `>=95%` USDC runs occurred between **Oct 9 and Dec 3** when gross supply was `$41.4k–$77.6k`, before Dec 11's jump to `$26.88M` gross supply / `$1.49M` unborrowed TVL with `0/336` crunches after Dec 11; Blend Pools V2 totals `$94.93M` = `51.87%` of Stellar DeFi TVL). Our primary wedge is embedding a drop-in **"Arm Protected Exit"** button (`@postern/sdk`, `examples/smoothie-arm-exit-button.tsx`) inside Blend dashboards like Smoothie. Postern core stays `0%`-fee & adminless: lenders can self-relay (`npm run watch`), hosted relayers enforce bounded queues (`250` active), per-tx resource caps (`0.2 XLM`), serialized fee-payer queues, and a `5 XLM/24h` aggregate spend cap (extrapolating `e58503…` at `0.00619 XLM` × `10,000` = `61.86 XLM` / `~$9.28` excluding TTL restores; the synthetic `10k` benchmark measures **in-memory filtering only**, not on-chain landing, and submissions are **sequential**), and an outer fee-bounty wrapper is a future option (**not built**).
>
> **Honest Status:** Postern is an unaudited Testnet prototype (`16` Rust + `69` TS tests passing, green GitHub Actions CI). The wallet-free browser sandbox (`~43–60s` live) uses a disposable browser relayer separate from the hosted Azure relayer, while the Blend Portfolio Embed preview (`/#embed`) runs live against unmodified Blend V2 + our hosted Azure relayer without requiring Freighter (including autonomous Wait-mode hold → top-up → background landing). Simulated backtests (with strictly non-overlapping `>24h` windows and Pre/Post-Dec 11 splits) and synthetic `10k` filtering benchmarks are strictly separated from live Testnet receipts; Smoothie is a proposed integration with `0` logged external interviews yet.

---

## 90-Second Captioned Demo Video Script (Record at 1080p, Large Captions)

| Time | On Screen | Narration / Caption |
| :---: | :--- | :--- |
| **0:00–0:12** | `docs/evidence/postern-hero-comparison.png` + Nov 2 Blend plateau (`53.88 USDC` for 2.5h) | *"When a Stellar lending pool runs out of cash—like Blend USDC holding $54 for 2.5 hours—lenders get stuck refreshing, or eat silent bad-debt haircuts. Postern lets you sign your exit once with a guaranteed minimum payout."* |
| **0:12–0:40** | Live `postern-phi.vercel.app` *(jump-cut the ~30s Friendbot deploy spinner!)* → Sign `1,000 XLM` (floor `990`) at `0` cash → **show refusal/hold pill** → click **Repay** → watch relayer land → flash **Fail `602ea9…` (Relayer A)** → **Retry `284213…` (Relayer B, byte-identical XDR, +1,000 PUSD)** | *"Watch: the pool is empty at 0 cash. I sign once with a 990 floor. While cash is 0, Postern refuses safely with 0 loss and keeps the signature alive. The instant cash returns, a completely different fee payer lands the exact same authorization—and funds go straight to the lender."* |
| **0:40–0:58** | Side-by-side: **Plain `014220…` (`600 PUSD` paid, `-400` loss)** vs. **Postern refuses `<990` (`#10 GainBelowFloor`, deposit untouched)** | *"Why not a plain pre-signed withdrawal? After a 400-unit bad-debt write-off, a plain pre-signed exit silently takes 600 and closes your position. Postern refuses below 990 and keeps your deposit intact."* |
| **0:58–1:15** | Connect Freighter on `postern-phi.vercel.app` showing **4 auto-discovered Blend V2 reserves (`XLM`, `USDC`, `wETH`, `wBTC`)** + flash **Blend V2 receipt `e58503…` (`0.00619 XLM`)** & **Azure Relay `133f2a…`** | *"It works today on unmodified Blend V2 and SEP-56 vaults—powered natively by Stellar Protocol 30: nested Soroban auth, CAP-85 Wasm code pinning, and TTL-bounded durable cancellation."* |
| **1:15–1:30** | Terminal running `npm run verify` (~2–3s offline after `npm ci`) + `examples/smoothie-arm-exit-button.tsx` + `@postern/sdk` v0.1.20 release | *"Verify saved signatures and receipts offline with `npm run verify`, or drop protected exits into any Blend dashboard with `@postern/sdk`. Try it live at postern-phi.vercel.app."* |
