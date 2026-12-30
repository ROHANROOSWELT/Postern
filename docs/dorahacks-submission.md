# Postern · Stellar Hacks: Full Orbit Submission Kit

*Ready-to-paste DoraHacks BUIDL entry & 90-second demo script aligned to the official 100-point Full Orbit rubric (`Working Product 30 · Innovation 25 · Market Fit 25 · Code Quality 20`).*

---

## Above-the-Fold DoraHacks Links (Paste in Exact Order)
1. **Live Cloud App (Testnet + Read-Only Mainnet Data):** https://postern-phi.vercel.app
2. **Break-It Adversarial Lab (Zero Wallet, 4 Live Drills):** https://postern-phi.vercel.app/#attack
3. **Live Stellar Mainnet Blend v2.1 & CAP-85 Inspector ($0 Read-Only):** https://postern-phi.vercel.app/#mainnet
4. **Blend v2.1 Portfolio Embed + Azure Cloud Relayer (No Wallet):** https://postern-phi.vercel.app/#embed
5. **60-Second Judge Guide & Claims Matrix:** https://github.com/ROHANROOSWELT/Postern/blob/main/JUDGE.md · https://github.com/ROHANROOSWELT/Postern/blob/main/CLAIMS.md
6. **Immutable Testnet Contract (Byte-for-Byte Verified):** `CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ` (`9,698` bytes · SHA-256 `01c994d18d1ff779abb90e5bc584223c3b5afefc317fea469a0cfeec80a5e26f`)
7. **Fail → Byte-Identical Auth Retry:** [Fail `533b7d…`](https://stellar.expert/explorer/testnet/tx/533b7d94b4b51e9516c314cf0d1b1e1b6d1f1f848fde6a7d0f28db9e027708a6) · [Retry `e01c6d…`](https://stellar.expert/explorer/testnet/tx/e01c6d092ea6151db3808cfe4bb28c7e841edac6a77082bba552a59ac30c1326)
8. **Permissionless Zero-Custody `exit_with_tip` Proof:** [Tip Receipt `2d4e50…`](https://stellar.expert/explorer/testnet/tx/2d4e508627b667b1aa3e22373a9a4162c2eefccedb957f0b14b655e7c0cbf18f) (`+95 PUSD` net to lender, `+5 PUSD` to unrelated Relayer B, `0` custody)
9. **Unmodified Blend v2.1 Payouts (`CB3447A4…A52Q`):** [Verified Exit `cf3b32…`](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66) · [CLI Smoke `51a4c3…`](https://stellar.expert/explorer/testnet/tx/51a4c366b27645f9ec00ed516d25ae7cbc01fb1daa4168e16957d786593dc146)
10. **Demo Video (1m 56s, 1080p, Blend v2.1):** https://www.youtube.com/watch?v=uRVe23ncV2M
11. **Cover Image to Upload:** `docs/evidence/postern-hero-comparison.png`

---

## Ready-to-Paste DoraHacks Description

**Title / Tagline:** *Postern — Zero-Custody Pre-Signed Exit Orders for Unmodified Stellar Blend v2.1 Pools (Atomic Payout Floor · CAP-85 Pinning · Permissionless Keeper Tips)*

> **Sign your Blend withdrawal once, before anything goes wrong. If an oracle price jumps or the pool stops being Active, a relayer sends it for you. The contract pays you at least the minimum you signed, or changes nothing.**
>
> Postern works on unmodified Blend v2.1 pools: no vault, no custody, no protocol fee. It is one immutable 9.7 KB contract, live on Testnet.
>
> Unlike wrapper-vault architectures that force lenders to migrate out of Blend and pay yield performance fees, **Postern** works directly on unmodified **Blend v2.1** and OpenZeppelin SEP-56 pools. A lender signs an exit **once** offline with a net payout floor (`min_gain`), optional permissionless keeper tip (`relayer_tip`), `~24h` expiry (revocable anytime via Protocol 26 TTL-bounded `cancel()`), optional early-exit cash trigger (`cash_below`), and **Protocol 28/30 CAP-85** pinned Wasm hash.
>
> **Would it have been fast enough?** Replayed on the real Mainnet records of the February 2026 YieldBlox attack, Postern's trigger fires 6 min 47 s before the first borrow, with 0 false alarms in the 14 days before (`npm run replay:yieldblox`). No exit was sent then; the trigger is off-chain and the contract enforces the payout floor.
>
> **The same attack on real Blend v2.1 code:** in `stellar contract build && cargo test real_blend_v2_1`, against the unmodified Mainnet v2.1 pool code, the lender with Postern gets all 1,000 USDC back and the lender without it cannot withdraw. YieldBlox itself was an older Blend pool, shown as historical data only; Postern uses only Blend v2.1.
>
> **Key Protocol 30 & Verification Highlights (`npm ci && npm run verify && npm run verify -- --live`):**
> - **Byte-Identical Auth Retry (`CD36ARBP…TCFZ`):** Relayer A reverts at 500 PUSD (`533b7d…`, `#10 GainBelowFloor`); after repayment, unrelated Relayer B lands the **byte-identical signed `SorobanAuthorizationEntry`** (`e01c6d…`) for `+1,000 PUSD`.
> - **Defeats Silent Bad-Debt Haircuts (Live Testnet + Vendored Mainnet Blend v2.1 WASM):** Proven both live on Testnet (`07e944…` write-off: plain exit `891a51…` silently eats a 400 PUSD haircut; Postern refuses `#10`) and inside `cargo test` against the **vendored unmodified Stellar Mainnet Blend v2.1 pool WASM (`a41fc53d…`, from active pool `CBAKAZUE…QWAO`)**.
> - **Permissionless Zero-Custody `exit_with_tip`:** Uses `signer.require_auth_for_args(...)` to leave `relayer` unbound while atomically forwarding `relayer_tip` with strictly `0` end-of-tx contract balance (`2d4e50…`: `+95 PUSD` net to lender, `+5 PUSD` to unrelated keeper).
> - **Interactive Break-It Lab (`/#attack`) & Live Mainnet Blend v2.1 Inspector (`/#mainnet`):** Zero-wallet browser drills let judges poison an oracle price, trigger the 40% bad-debt haircut, CAP-85 WASM swap (`#7`), and keeper tip race live on Testnet, while `#mainnet` streams live Stellar Mainnet RPC data for active **Blend Fixed v2.1** (`CBAKAZUE…QWAO`) and checks whether any address could withdraw right now.
> - **20/20 Code Quality:** **46/46 (100%) `cargo-mutants` killed**, **33 Rust tests** (500 `proptest` cases across 6 invariants + real Custom Smart Account `__check_auth` without `mock_all_auths`), **93 Vitest tests**, **0 `clippy -D warnings`**, CI byte-for-byte WASM verification (`verify-wasm.sh --onchain`), and `gitleaks`.
