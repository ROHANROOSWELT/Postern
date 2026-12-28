# Postern

**Blend v2.1 holds $94.93M of Stellar DeFi TVL, and its `apply_withdraw` silently clamps lender payouts after bad debt instead of reverting. Postern adds an atomic payout floor, CAP-85 code-hash pinning, and permissionless keeper execution to unmodified Stellar pools in a single 9.7 KB immutable contract — zero vault, zero custody, zero migration.**

[![CI](https://github.com/ROHANROOSWELT/Postern/actions/workflows/ci.yml/badge.svg)](https://github.com/ROHANROOSWELT/Postern/actions/workflows/ci.yml)
![network](https://img.shields.io/badge/network-mainnet%20data%20%2B%20testnet%20contracts-111111)
![wasm](https://img.shields.io/badge/wasm-byte--for--byte%20verified-111111)
![mutants](https://img.shields.io/badge/cargo--mutants-46%2F46%20killed%20(100%25)-1f6b35)
![tests](https://img.shields.io/badge/tests-29%20Rust%20(500%20proptest)%20%2B%2074%20TS-1f6b35)

[Live App](https://postern-phi.vercel.app) · [Demo Video (1m 56s)](https://www.youtube.com/watch?v=uRVe23ncV2M) · [Break-It Attack Lab (`#attack`)](https://postern-phi.vercel.app/#attack) · [Live Mainnet Blend Inspector (`#mainnet`)](https://postern-phi.vercel.app/#mainnet) · [Blend Portfolio Embed (`#embed`)](https://postern-phi.vercel.app/#embed) · [Judge Guide](JUDGE.md) · [Claims Matrix](CLAIMS.md)

*Built for **Stellar Hacks: Full Orbit** (December 2026).*

---

## For Judges (60-Second Rubric Audit)

| Rubric Criterion | Weight | How Postern Delivers | 1-Click / 1-Command Verification |
| :--- | :---: | :--- | :--- |
| **Working Product** | 30 | Immutable contract live on Testnet (`CD36ARBP…TCFZ`, byte-for-byte verified `01c994d1…`), live Azure cloud relayer, zero-wallet Blend v2.1 (`CB3447A4…A52Q`) embed, and **3 live Testnet Break-It drills** (40% bad-debt haircut, CAP-85 WASM swap, permissionless keeper tip race). | [Break-It Lab (`#attack`)](https://postern-phi.vercel.app/#attack) · `npm ci && npm run verify && npm run verify -- --live` |
| **Innovation** | 25 | Exploits Soroban's host-level non-consumed auth on revert + **CAP-85 double-checked `target.executable()` pinning** + **Protocol 26 TTL-bounded durable `cancel()`** + **permissionless zero-custody `exit_with_tip`** via `require_auth_for_args` + native Smart-Account (`__check_auth`) interop. | [`contracts/postern/src/lib.rs`](contracts/postern/src/lib.rs) · [`blend_mainnet_tests.rs`](contracts/postern/src/blend_mainnet_tests.rs) |
| **Market Fit** | 25 | Protects **unmodified Blend v2.1 ($94.93M TVL = 51.9% of Stellar DeFi)** and **OpenZeppelin SEP-56** vaults with zero vault migration and 0% protocol fee; live read-only Mainnet RPC inspector covers active **Blend Fixed v2.1** (`CBAKAZUE…QWAO`, `86%` USDC / `83%` EURC util, `a41fc53d…`). | [Live Mainnet Inspector (`#mainnet`)](https://postern-phi.vercel.app/#mainnet) · [Mainnet Backtest](docs/backtest-report.md) |
| **Code Quality** | 20 | **46/46 (100%) `cargo-mutants` killed**, **500 `proptest` cases** across 6 formal invariants, **vendored unmodified Mainnet Blend v2.1 WASM (`a41fc53d…`)** replay in `cargo test`, **0 `clippy -D warnings`**, 74 Vitest tests, CI byte-for-byte WASM check + `gitleaks`. | `cargo test --workspace` · `bash scripts/verify-wasm.sh --onchain` · [`CLAIMS.md`](CLAIMS.md) |

![Postern — Plain Pre-Signed 600 PUSD Haircut vs. Postern 990 PUSD Atomic Floor](docs/evidence/postern-hero-comparison.png)

---

## Verified Public Stellar Testnet Proofs (100% Checked by `npm run verify`)

**Immutable, Adminless Contract:** [`CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ`](https://stellar.expert/explorer/testnet/contract/CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ) (`9,698` bytes · SHA-256 `01c994d18d1ff779abb90e5bc584223c3b5afefc317fea469a0cfeec80a5e26f` · verified byte-for-byte via `bash scripts/verify-wasm.sh --onchain`).

Run `npm ci && npm run verify` (~2–3s offline) to verify **100% of every receipt below** (zero skipped transactions), or `npm run verify -- --live` for keyless Horizon/RPC cross-checks.

| Proof | Confirmed On-Chain Outcome | Direct Explorer Link |
| :--- | :--- | :--- |
| **1. Fail → Byte-Identical Auth Retry** | Relayer A (`GCHFIE…7O7B`) reverts at `500 PUSD` (`#10 GainBelowFloor` vs. `1,000` floor, auth preserved); after repayment, unrelated Relayer B (`GDZWTL…UJCT`) lands the **byte-identical `SorobanAuthorizationEntry`** → **`+1,000 PUSD`** straight to lender | [Fail `533b7d…` ↗](https://stellar.expert/explorer/testnet/tx/533b7d94b4b51e9516c314cf0d1b1e1b6d1f1f848fde6a7d0f28db9e027708a6) · [Retry `e01c6d…` ↗](https://stellar.expert/explorer/testnet/tx/e01c6d092ea6151db3808cfe4bb28c7e841edac6a77082bba552a59ac30c1326) |
| **2. Bad-Debt Write-Off Shield (600 vs. 990)** | After a `400 PUSD` write-off (`07e944…`), a plain pre-signed exit silently pays `600 PUSD` and closes the position (`-400` loss); Postern refuses `< 990 PUSD` (`#10`), preserving the lender's shares | [Write-Off `07e944…` ↗](https://stellar.expert/explorer/testnet/tx/07e944a71b2c9a0f85f730ba361db9c4e220203975b0f0077d15471d9f3524e5) · [Plain Loss `891a51…` ↗](https://stellar.expert/explorer/testnet/tx/891a51351ed72f830fe4667021edda1dfa45f573f85133c39fc8c8e5f7aea9f6) |
| **3. Permissionless Zero-Custody `exit_with_tip`** | Lender signs `95 PUSD` net floor + `5 PUSD` keeper tip via `require_auth_for_args` (relayer unbound). Unrelated Relayer B lands it → lender nets **`+95 PUSD`**, Relayer B earns **`+5 PUSD`**, **Postern balance = `0 PUSD`** | [Tip Receipt `2d4e50…` ↗](https://stellar.expert/explorer/testnet/tx/2d4e508627b667b1aa3e22373a9a4162c2eefccedb957f0b14b655e7c0cbf18f) |
| **4. Unmodified Blend v2.1 Exit (`CB3447A4…A52Q`)** | Unrelated relayers land **`+4 XLM`** directly from the official active Testnet **Blend v2.1** pool (`cf3b32…`, ledger `6,473,852`, `0.00448 XLM` fee; CLI smoke `51a4c3…`, ledger `6,473,827`) plus hosted Azure Cloud Relayer (`133f2a…`, `0.00367 XLM`) | [Blend v2.1 `cf3b32…` ↗](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66) · [Blend v2.1 CLI `51a4c3…` ↗](https://stellar.expert/explorer/testnet/tx/51a4c366b27645f9ec00ed516d25ae7cbc01fb1daa4168e16957d786593dc146) · [Azure Relay `133f2a…` ↗](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **5. CAP-85 Pinning, Durable Cancel & SEP-56** | Live CAP-85 beacon tag-swap (`#7` refusal) & post-restore landing, durable `cancel()` (`4ba73b…`, `#4`), early-mode `cash_below` (`184b6e…`, `#8`), and unmodified OpenZeppelin SEP-56 `withdraw`/`redeem` | [CAP-85 Swap `55d2f9…` ↗](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Cancel `4ba73b…` ↗](https://stellar.expert/explorer/testnet/tx/4ba73b88c253690a0bf80446d6e8d08a0d0c0a593a9d962eefd9475b600c166f) · [SEP-56 `ddb232…` ↗](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) |

![Fail at 500 PUSD Partial Cash -> Repayment -> Independent Relayer Lands Byte-Identical Auth](docs/evidence/postern-fail-retry-flow.png)

---

## Why Postern Instead of Plain Pre-Signed Exits or Wrapper Vaults

During the **February 22, 2026 $10M YieldBlox exploit on Stellar Mainnet**, an oracle price was pushed 100× at `00:10:21 UTC` and published at `00:15:22 UTC`. Blend v2.1's `apply_withdraw` (deployed from the audited Blend pool bytecode, `actions.rs:312`) silently clamps lender payouts instead of reverting when liquidity or bad-debt shortfalls hit — meaning plain pre-signed withdrawals silently realize permanent haircuts. Meanwhile, wrapper-vault exit layers force lenders to withdraw from Blend, migrate custody into multi-thousand-LOC vaults, and pay performance fees.

| Property | Plain Pre-Signed Auth | Custodial Wrapper Vaults | **Postern (Stellar Protocol 30)** |
| :--- | :---: | :---: | :---: |
| Works on **unmodified** Blend v2.1 (`$94.93M` TVL) & SEP-56 pools | Yes | No (requires vault migration) | **Yes — zero vault, zero custody, zero approvals** |
| **Atomic net payout floor** (`min_gain`) defeating `apply_withdraw` haircuts | No (silently takes 600 vs 990) | Vault-level only | **Yes — atomic rollback preserves shares & auth** |
| **Permissionless keeper incentive** (`exit_with_tip`) with 0 custody | No | Vault fees / 10% yield cut | **Yes — 0% protocol fee; optional atomic tip via `require_auth_for_args`** |
| **Protocol 28/30 CAP-85 Wasm code-hash pinning** | No | No (upgrade risk) | **Yes — double-checked before `invoke_contract`** |
| **Protocol 26 TTL-bounded durable `cancel()`** | No | Persistent nonce | **Yes — extended to `max_ttl`; `valid_until <= max_live_until`** |
| **Smart-account (`__check_auth`) / passkey / PQ vault compatible** | Yes | Custom integration | **Yes — proven in `cargo test` without `mock_all_auths`** |
| **Audit perimeter** | — | ~3,000+ LOC + adapters | **1 immutable 9.7 KB contract (`lib.rs`, 46/46 mutants killed)** |

---

## Live Mainnet Evidence & Market Fit ($0 Read-Only Mainnet Data)

Open **[postern-phi.vercel.app/#mainnet](https://postern-phi.vercel.app/#mainnet)** to query public Stellar Mainnet Soroban RPC live:
- Inspects the active **Blend Fixed v2.1** pool (`CBAKAZUE…QWAO`, `status: 0 Active`, Comet v1.1 backstop `CCS4AZ5O…`) directly on Mainnet, displaying real-time pool status, reserve cash, utilization % (`86%` USDC / `83%` EURC), and the exact **CAP-85 WASM hash (`a41fc53d…`)** locked in `vendor/mainnet.lock` and tested inside `cargo test`.
- **Verified Mainnet Incident & Archive Timeline (Real Stellar Mainnet Hashes):**
  - **Feb 22, 2026 — YieldBlox `$10.97M` Oracle Drain:** Thin-orderbook USTRY spiked `$1.06 → $106.74`, draining **`1,000,196 USDC` + `61,249,278 XLM`** at `~00:25 UTC` (`~48M XLM` frozen by validators). *Honest scope:* single-tx flash drains move faster than an off-chain watcher; Postern protects lenders against **post-exploit bad-debt haircut clamping (`apply_withdraw`)** and **multi-hour utilization crunches**.
  - **Nov 2, 2026 — Blend Fixed v2.1 USDC Liquidity Crunch (4,320-Ledger AWS Archive Scan):** Pool dropped to **`53.88 USDC` cash for `2h 31m 45s`** ([drain tx `f7627617…`](https://stellar.expert/explorer/public/tx/f76276173247c38b4da23862a45a92795697aec553ccd1ce0487797cb23f782b)) until replenishment **`2h 31m` later** ([top-up `20009374…`](https://stellar.expert/explorer/public/tx/20009374334f4d499eac4aa7555b98af10c5d1b247e833c1015f6b0ad4a8df91)), followed by sequential withdrawals waiting on repayments ([`9ecc8c62…`](https://stellar.expert/explorer/public/tx/9ecc8c62e16798d4a4c2b0f7858867abc0b9593313299052c2ccbc34701bca71) `1,500 USDC`, [`05dd1ec5…`](https://stellar.expert/explorer/public/tx/05dd1ec5b350654664781e09e290776b2e9b52d2704d67510eb5c1a48cd97de3) `1,500 USDC`, [`cc70453d…`](https://stellar.expert/explorer/public/tx/cc70453d773ffc57e132c492e66f512cff1056ba95b8f3e82074916e696fce88) `730 USDC`; [`blend-demand.md`](docs/blend-demand.md)). *Note:* all three came from one self-funded collateral unwind, with `0` included direct withdrawal failures observed in that 6h window.
  - **5,487-Hour Mainnet Backtest (Oct 9 – Dec 24; [`docs/backtest-report.md`](docs/backtest-report.md)):** Blend accounts for **$94.93M TVL (`51.87%` of Stellar DeFi)**. **EURC spent `14.3%` (`262/1,829` hours) `>=90%` utilized**, and Fixed v2.1 USDC hit 7 `>=95%` crunches during its initial `$41k–$78k` phase before post-Dec-11 liquidity reduced USDC crunches.

### What Each Party Gets (Zero Migration, 0% Protocol Fee)

| Party | What They Get Today | Concrete Integration / Artifact |
| :--- | :--- | :--- |
| **Blend v2.1 & SEP-56 Lenders** | Guaranteed net payout floor (`min_gain`) straight to wallet or atomic rollback preserving shares + auth, plus durable `cancel()`. | [Live App](https://postern-phi.vercel.app) · [`#embed`](https://postern-phi.vercel.app/#embed) |
| **Blend Dashboards (e.g., Smoothie, Meru)** | Drop-in **"Arm Protected Exit"** button with zero vault migration or custody risk; sponsors exits at `~0.0045 XLM`/exit (`cf3b32…`). | [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) |
| **Wallets & Smart Accounts (Varial, OZ, Passkeys)** | Works via detached `SorobanAuthorizationEntry` signing and real `__check_auth` (no `mock_all_auths` required). | [`blend_mainnet_tests.rs`](contracts/postern/src/blend_mainnet_tests.rs) |
| **AI Risk Agents & Automation** | Headless TypeScript risk probe + CLI watcher with safe preflight refusal (`0` gas on reverts) and CAP-85 code pinning. | [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) · `npm run watch` |
| **Permissionless Keepers / Relayers** | Earn atomic `relayer_tip` via `exit_with_tip` (`relayer` unbound, `0` Postern custody) + deduped ledger ticks (`-99.4%` RPC @ 1k exits). | [`2d4e50…`](https://stellar.expert/explorer/testnet/tx/2d4e508627b667b1aa3e22373a9a4162c2eefccedb957f0b14b655e7c0cbf18f) · [`relayer-benchmark.md`](docs/relayer-benchmark.md) |
| **Vault Curators & Treasuries (e.g., DeFindex)** | Unmodified **OpenZeppelin SEP-56** `withdraw`/`redeem` adapters + early-exit `cash_below` threshold + CAP-85 beacon pinning. | [`@postern/sdk v0.2.1`](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.2.1) · [`ddb232…`](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) |

*(Adoption status: standalone SDK, React embed, and adapters are ready for partner pilots; `0` third-party production integrations yet — see [`CLAIMS.md`](CLAIMS.md).)*

---

## Try Postern Live (No Wallet Needed)

1. **Break-It Adversarial Lab (~25s/drill):** **[postern-phi.vercel.app/#attack](https://postern-phi.vercel.app/#attack)** — Click to trigger a **40% bad-debt write-off** (watch Plain Pre-Signed lose 400 PUSD while Postern refuses `#10`), swap a pool's **CAP-85 WASM hash** (`#7` refusal), or play as an **unrelated browser keeper** earning a live `+10 PUSD` tip via `exit_with_tip`.
2. **Live Mainnet Blend v2.1 Inspector ($0 read-only):** **[postern-phi.vercel.app/#mainnet](https://postern-phi.vercel.app/#mainnet)** — Inspect live active Stellar Mainnet **Blend Fixed v2.1** (`CBAKAZUE…QWAO`) reserves, copy live CAP-85 WASM hashes, and preview unsigned Mainnet exit JSON.
3. **Blend v2.1 Portfolio Embed + Azure Relayer:** **[postern-phi.vercel.app/#embed](https://postern-phi.vercel.app/#embed)** — Supply 5 Testnet XLM into unmodified **Blend v2.1** (`CB3447A4…A52Q`) with no wallet, arm a `6 XLM` floor exit, watch Azure hold safely at `0` gas, then click **Top Up +2 XLM** to watch Azure's background poller auto-land `+6 XLM`.

---

## Standalone TypeScript SDK (`@postern/sdk`)

```ts
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  PosternClient,
  randomBytes32Hex,
} from "@postern/sdk";
import { buildBlendExit, discoverBlendV21Reserves } from "@postern/sdk/adapters";

const client = new PosternClient();
const [target] = await discoverBlendV21Reserves(client.server, lender.publicKey());
const ledger = await client.getLatestLedger();

const built = buildBlendExit({
  posternId: client.posternId,
  poolId: target!.poolId,
  signer: lender.publicKey(),
  asset: target!.assetId,
  amount: 100_000_000n,
  minGain: 98_000_000n,          // guaranteed net floor after tip
  relayerTip: 1_000_000n,        // optional permissionless keeper tip (0n => 0%-fee `exit`)
  code: target!.wasmHashHex,     // CAP-85 pinned pool WASM hash
  validUntil: ledger + DEFAULT_EXIT_EXPIRY_LEDGERS,
  ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender);
const relayed = await client.submitToRelayer(bundle);
```

See [`packages/sdk/README.md`](packages/sdk/README.md) for installation & consumer audit notes, [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) for the Blend frontend button, and [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) for the risk probe.

---

## How to Run

**Prerequisites:** Node.js `>=22.12.0` (for the web app, SDK, CLI watcher, and `npm run verify`). For rebuilding/testing Soroban smart contracts locally, also install Rust (`1.96.1` + `wasm32v1-none`, pinned in `rust-toolchain.toml`) and **`stellar-cli 30.1.0`**.

**Environment Variables:** **None required** (zero `.env` files or secret keys needed to run the web app, offline/live verifier, or test suites). Optional overrides:
- `STELLAR_RPC_URL` — custom Stellar Testnet Soroban RPC (defaults to `https://soroban-testnet.stellar.org`)
- `VITE_RELAYER_URL` — custom relayer base URL for the web UI (defaults to `/api/relayer`)
- `RELAYER_SECRET` — optional Stellar Testnet secret key for self-hosted `npm run watch` (auto-generates & Friendbot-funds a disposable Testnet relayer if unset)

**Quick Start (Clone & Run Local Web App):**
```sh
git clone https://github.com/ROHANROOSWELT/Postern.git && cd Postern
npm ci
npm run dev   # starts local demo at http://localhost:5173 (or open https://postern-phi.vercel.app)
```

| Command | What It Verifies |
| :--- | :--- |
| `npm ci && npm run verify` | **~2–3s offline** cryptographic & XDR verification of **100%** of saved + bundled live receipts. |
| `npm run verify -- --live` | Keyless Horizon + Soroban RPC check verifying live Testnet WASM hash + 8/8 key transactions. |
| `stellar contract build && bash scripts/verify-wasm.sh --onchain` | Proves local `postern.wasm` build is **byte-for-byte identical** to live Testnet contract bytecode. |
| `cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings` | Runs **29 Rust tests** (500 `proptest` cases across 6 invariants, **vendored Mainnet Blend v2.1 WASM `a41fc53d…`**, Custom Smart Account `__check_auth`, `exit_with_tip`) with 0 warnings. |
| `cargo mutants -p postern` | Runs mutation testing across `contracts/postern/src/lib.rs` (**46/46 killed = 100%**). |
| `npm run build:ts && npm run test:ts && npm run build` | Strict TypeScript check, **74 Vitest tests**, and production Vite web bundle. |
| `npm run demo && npm run blend:smoke` | Deploys fresh Testnet contracts and re-runs all 10 live proofs + unmodified Blend v2.1 exit. |

---

## Scope, Security & Documentation

- **[`CLAIMS.md`](CLAIMS.md)** — Every claim mapped to exact proof & explicit non-claims.
- **[`JUDGE.md`](JUDGE.md)** — Fast 60-second audit guide.
- **[`docs/security-model.md`](docs/security-model.md)** — Threat matrix, 6 formal `proptest` invariants, and remaining attack surfaces (unaudited Testnet prototype; external audit required before Mainnet capital).
- **[`docs/backtest-report.md`](docs/backtest-report.md)** · **[`docs/relayer-benchmark.md`](docs/relayer-benchmark.md)** · **[`docs/live-evidence.md`](docs/live-evidence.md)** · **[`docs/market-field-notes.md`](docs/market-field-notes.md)** · **[`docs/dorahacks-submission.md`](docs/dorahacks-submission.md)**
