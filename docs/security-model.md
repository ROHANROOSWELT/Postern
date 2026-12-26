# Postern · Security Model, Adversarial Test Results & Remaining Attack Surfaces

> [!WARNING]
> **Audit Status (Explicit Honesty):** Postern's smart contract ([`contracts/postern/src/lib.rs`](../contracts/postern/src/lib.rs)) has **NOT** undergone an independent third-party security audit yet. All evidence below reflects automated Rust Soroban tests (`cargo test --workspace`), TypeScript adversarial tests (`tests/security.test.ts`), and public Stellar Testnet executions. An independent audit is required before deploying with Mainnet capital.

---

## 1. Core Security Properties (Immutable & Adminless)

1. **Zero Custody & Zero Admin Keys:** Postern holds no funds, no admin role, no pause switch, no fee collector, and no upgrade entrypoint (`6.2 KB` immutable Wasm).
2. **Fail-Closed Auth Binding:** `signer.require_auth()` cryptographically binds `(signer, target, func, args, terms)` plus nested target sub-invocations into a single detached `SorobanAuthorizationEntry`.
3. **Checks-Effects-Interactions (CEI):** `(signer, ticket)` is written as `TicketState::Used` in persistent storage **before** invoking `target`, blocking reentrancy while rolling back atomically on any failure.
4. **Protocol 28/30 CAP-85 Double-Checked Code Pinning:** `target.executable()` resolves both direct Wasm contracts and CAP-85 `ExternalRef` beacons. Postern verifies the 32-byte Wasm hash both fail-fast before reading token balances **and again immediately before `env.invoke_contract`**.
5. **Protocol 26 TTL-Bounded Durable Cancellation:** `cancel(signer, ticket)` writes `TicketState::Cancelled` to persistent storage and extends TTL to `env.storage().max_ttl()`. `exit()` rejects any `valid_until > env.ledger().max_live_until_ledger()`, guaranteeing no signed exit can ever outlive a cancellation.

---

## 2. Adversarial Threat Matrix & Automated Test Results

Run all tests locally with `stellar contract build && cargo test --workspace && npm run test:ts` (requires Rust + `wasm32v1-none` target and `stellar-cli 30.1.0`).

| Threat / Attack Class | On-Chain / SDK Defense | Automated Test Coverage | Observed Result |
| :--- | :--- | :--- | :---: |
| **Tampered authorization bundles** *(modified signer, pool, func, minGain, codeHex, expiry, ticket, signature bytes)* | Ed25519 Soroban auth verification + exact arg/terms matching | `tests/security.test.ts` (9-mutation matrix) + `tests/sdk.test.ts` | ✅ Fail closed |
| **Malicious relayer / recipient redirection** *(attempting to divert withdrawal to attacker)* | Auth binds `args` AND `min_gain` measures balance delta strictly on `signer` | `test_malicious_recipient_redirection_blocked_by_signer_balance_delta` (Rust) + `tests/security.test.ts` (Blend `to` swap) | ✅ Reverts `#10 GainBelowFloor` / rejected offline |
| **Payout-floor violation / silent bad-debt haircut** *(1-stroop shortfall & 400 PUSD write-off)* | `after_balance - before_balance < min_gain` reverts atomically, preserving deposit & ticket | `test_one_stroop_shortfall_rolls_back_cei_ticket_and_preserves_deposit`, `test_floor_rollback_then_succeeds_after_repay` (Rust) + live Testnet write-off comparison | ✅ Reverts `#10`, ticket & deposit intact |
| **Replay & concurrent double-submission** | Persistent `TicketState::Used` + relayer `inFlightKeys` per-ticket mutex & serialized `submissionChain` | `test_replay_rejected_after_success` (Rust) + `relayer-http.ts` mutex + live Testnet replay proof | ✅ Rejected `#5 TicketAlreadyUsed` |
| **Self-reentry & CEI ticket lock** | CEI marks `TicketState::Used` before `invoke_contract`; `target == self_addr` rejected *(self-call tested; arbitrary third-party callback reentrancy is blocked by CEI)* | `test_non_wasm_target_and_self_reentry_targets_rejected_fail_closed` (Rust) | ✅ Rejected `#1 InvalidTerms` / `#6 InvalidTargetExecutable` |
| **Cancellation races & durable cancellation** | Persistent `TicketState::Cancelled` extended to `max_ttl()`; watcher prechecks before send *(avoids fees when cancelled before submission; same-ledger inclusion races revert `#4`)* | `test_durable_cancellation_across_supported_lifetime`, `test_cancel_after_used_fails` (Rust) + `tests/security.test.ts` (cancel race) | ✅ Rejected `#4 TicketCancelled` |
| **Exact expiry boundary & TTL overflow** | `ledger > valid_until` (`#2`), `valid_until > max_live_until_ledger()` (`#3`) | `test_exact_expiry_boundary_inclusive_then_expired`, `test_expiry_and_max_ttl_enforcement` (Rust) + `tests/security.test.ts` | ✅ Exact inclusive boundary enforced |
| **Target Wasm upgrades & CAP-85 beacon swap** | Double-checked `target.executable()` resolution against pinned 32-byte `terms.code` | `test_code_hash_mismatch_and_target_upgrade_rejected`, `test_cap85_external_ref_resolution_and_beacon_swap_rejected` (Rust) + live Testnet CAP-85 proof | ✅ Rejected `#7 CodeHashMismatch` |
| **Unauthorized execution / forged signer** | `signer.require_auth()` on both `exit()` and `cancel()` | `test_exit_requires_signer_auth`, `test_cancel_requires_signer_auth` (Rust) | ✅ Panics `Error(Auth, InvalidAction)` |

---

## 3. Remaining Attack Surfaces & Honest Limitations

1. **Malicious or Non-Standard Token Contracts:** Postern trusts `terms.token.balance(&signer)` and `terms.token.balance(&target)` to behave as a standard SEP-41 / SAC asset. A malicious custom token that lies about `balance()` or charges hidden transfer fees could violate assumptions; users should only sign exits against canonical Stellar Asset Contracts (`USDC`, `EURC`, `XLM`) or audited SEP-41 tokens.
2. **Single-Ledger Atomic Exploits:** `Early` mode (`cash_below`) runs on ledger-close transitions; if an exploit drains a lending pool inside a single ledger/transaction, no off-chain watcher can front-run that same transaction.
3. **Relayer Liveness, Abuse Controls & Censorship:** An untrusted hosted relayer can **never steal funds** or violate `min_gain`, but it *can* choose not to submit an exit (liveness failure). Because signed exit bundles are portable secret-free JSON, users mitigate censorship by handing the same bundle to multiple relayers or running `npm run watch` themselves. The public hosted Testnet relayer hardens against griefing via explicit target contract (`BLEND_V2_TESTNET_POOL_ID`, `DEMO_POOL_ID`) and token (`terms.token`) allowlists, pre-persistence read-only preflight admission (rejecting non-retryable/cancelled/used bundles with `400` before touching disk or terminal history), bounded active queues (`250` total, `10` per signer), per-tx resource fee ceilings (`0.2 XLM`), durable rolling `5 XLM/24h` aggregate and `1 XLM/24h` per-signer sponsor caps, non-blocking read-only preflights decoupled from the fee-payer `submissionChain`, signed-field cash deduplication with bounded concurrency (`4`) and per-tick cash-read cap (`32`), round-robin `maxPreflightsPerTick` (`16`/tick) with exponential ledger backoff on retryable rejections, and proxy-secret authentication.
4. **Cross-Position Collateral Side Effects:** On lending protocols where a withdrawal reduces health factor (e.g., `WithdrawCollateral`), Postern enforces the payout floor and code hash, not borrower liquidation safety—lenders with active debt should repay debt or leave sufficient collateral buffer before arming collateral withdrawals.
5. **Unverified Independent Audit:** No external security firm has audited `contracts/postern` yet.
