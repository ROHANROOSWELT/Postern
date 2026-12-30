# Postern · Security Model, Formal Invariants & Attack Surfaces

> [!WARNING]
> **Audit Status:** Postern's smart contract ([`contracts/postern/src/lib.rs`](../contracts/postern/src/lib.rs)) has **NOT** undergone an independent third-party security audit yet. All evidence reflects automated Rust unit tests, 500 randomized `proptest` invariant runs, **46/46 (100%) `cargo-mutants` kill rate**, vendored Mainnet Blend v2.1 WASM tests, 93 TypeScript tests, and public Stellar Testnet executions. An independent audit is required before Mainnet capital deployment.

---

## 1. Core Security Properties (Immutable & Adminless)

1. **Zero Custody & Zero Admin Keys:** Postern holds no funds across transactions, no admin role, no pause switch, no protocol fee collector, and no upgrade entrypoint (`9,698` bytes immutable Wasm, `01c994d1…e26f`).
2. **Fail-Closed Auth Binding (`exit` & `exit_with_tip`):** `exit()` calls `signer.require_auth()` binding `(signer, target, func, args, terms)`. `exit_with_tip()` calls `signer.require_auth_for_args((signer, target, func, args, terms, relayer_tip))`, leaving `relayer` unbound for permissionless keepers while binding a fixed `token.transfer(signer, self_addr, relayer_tip)` sub-invocation that is atomically forwarded to `relayer` in the same tx (`end balance == 0`).
3. **Checks-Effects-Interactions (CEI):** `(signer, ticket)` is written as `TicketState::Used` in persistent storage **before** invoking `target`, blocking reentrancy while rolling back atomically on any failure.
4. **Protocol 28/30 CAP-85 Double-Checked Code Pinning:** `target.executable()` resolves both direct Wasm contracts and CAP-85 `ExternalRef` beacons. Postern verifies the 32-byte Wasm hash fail-fast before reading token balances **and again immediately before `env.invoke_contract`**.
5. **Protocol 26 TTL-Bounded Durable Cancellation:** `cancel(signer, ticket)` writes `TicketState::Cancelled` to persistent storage and extends TTL to `env.storage().max_ttl()`. `exit()`/`exit_with_tip()` reject any `valid_until > env.ledger().max_live_until_ledger()`, guaranteeing no signed exit can ever outlive a cancellation.

---

## 2. Formal Invariants (`proptest` + Mutation Testing)

Verified across **500 randomized cases** (`contracts/postern/src/proptests.rs`), **46/46 killed mutants** (`cargo mutants -p postern`), and **vendored Stellar Mainnet Blend v2.1 WASM** (`vendor/blend_v2_1_mainnet.wasm`, SHA-256 `a41fc53d…`):

| # | Formal Invariant | Enforced In | Automated Proof |
| :-: | :--- | :--- | :--- |
| **I1** | **Payout Floor Conservation:** `Ok(gain) => after_balance - before_balance >= terms.min_gain` (strictly *after* any `relayer_tip`) | `lib.rs` (`execute_exit`) | `prop_floor_zero_custody_rollback_and_finality`, `prop_exit_with_tip_zero_custody_and_net_floor`, `test_vendored_mainnet_blend_v2_1_wasm_silent_clamp_vs_postern_floor` |
| **I2** | **Zero Custody Conservation:** `token.balance(&postern_id) == 0` before and after every `Ok` and `Err` | `lib.rs` (atomic tip forward) | `prop_floor_zero_custody_rollback_and_finality`, `prop_exit_with_tip_zero_custody_and_net_floor`, Testnet tx `2d4e5086…` |
| **I3** | **Atomic Rollback Integrity:** Any `Err` preserves `is_used == false`, lender deposit, lender balance, and relayer balance identically | Soroban atomic revert + CEI | `prop_floor_zero_custody_rollback_and_finality`, `test_exit_with_tip_shortfall_rolls_back_tip_and_deposit`, `test_one_stroop_shortfall_rolls_back_cei_ticket_and_preserves_deposit` |
| **I4** | **Ticket Finality:** Any `Used` or `Cancelled` ticket rejects permanently across `max_ttl` | `DataKey::Ticket` + `extend_persistent_to` | `prop_floor_zero_custody_rollback_and_finality`, `test_durable_cancellation_across_supported_lifetime`, `test_exact_max_ttl_boundary_and_storage_ttl_extensions` |
| **I5** | **CAP-85 Code Integrity:** Any 1-bit difference in target Wasm hash or beacon swap returns `#7 CodeHashMismatch` | `verify_target_code` (double-checked) | `prop_code_hash_mismatch_always_rejected`, `test_cap85_external_ref_resolution_and_beacon_swap_rejected` |
| **I6** | **Expiry & TTL Bound Safety:** `ledger > valid_until => #2 Expired`; `valid_until > max_live_until => #3 ExpiryExceedsMaxTtl` | `execute_exit` | `prop_expiry_and_ttl_boundaries`, `test_exact_expiry_boundary_inclusive_then_expired`, `test_exact_max_ttl_boundary_and_storage_ttl_extensions` |

---

## 3. Adversarial Threat Matrix

Run all checks locally: `stellar contract build && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace && npm run test:ts && npm run verify`.

| Threat / Attack Class | Defense | Test Coverage | Result |
| :--- | :--- | :--- | :---: |
| **Tampered auth bundles** *(signer, target, func, args, minGain, relayerTip, codeHex, expiry, ticket, sig)* | Ed25519 Soroban auth verification + exact arg/terms/tip matching | `tests/security.test.ts`, `tests/sdk.test.ts` (11-mutation matrix) | Pass |
| **Recipient redirection** *(diverting withdrawal to attacker)* | Auth binds `args` AND `min_gain` measures delta strictly on `signer` | `test_malicious_recipient_redirection_blocked_by_signer_balance_delta` | Pass (`#10`) |
| **Silent bad-debt haircut** *(Blend `apply_withdraw` clamping)* | Atomic rollback below `min_gain` preserves deposit & signed auth | `test_vendored_mainnet_blend_v2_1_wasm_silent_clamp_vs_postern_floor` + Testnet `891a51…` | Pass (`#10`) |
| **Relayer tip theft / token stranding** *(tip to `self_addr`, `target`, `signer`, negative/overflow tip, tip breaching net floor)* | Fail-closed tip validation + net floor checked strictly after tip forward | `test_exit_with_tip_invalid_terms_and_overflow_rejected`, `test_exit_with_tip_shortfall_rolls_back_tip_and_deposit` | Pass (`#1`/`#9`/`#10`) |
| **Replay & concurrent double-submission** | Persistent `TicketState::Used` + relayer per-ticket mutex & serialized queue | `test_replay_rejected_after_success`, `tests/relayer.test.ts` | Pass (`#5`) |
| **Target Wasm upgrade / CAP-85 beacon swap** | Double-checked `target.executable()` vs pinned 32-byte `terms.code` | `prop_code_hash_mismatch_always_rejected`, Testnet `55d2f9…` | Pass (`#7`) |
| **Forged Smart-Account (`__check_auth`) auth** | Real Soroban host auth delegation (no `mock_all_auths`) | `test_custom_smart_account_check_auth_interop_no_mock_auths` | Pass |
| **Cancellation races & TTL expiry** | Durable `TicketState::Cancelled` extended to `max_ttl()` + watcher precheck | `test_durable_cancellation_across_supported_lifetime`, `tests/security.test.ts` | Pass (`#4`) |

---

## 4. Remaining Attack Surfaces & Honest Limitations

1. **Malicious or Fee-on-Transfer Token Contracts:** Postern trusts `terms.token.balance()` and `transfer()` to follow standard SEP-41 / SAC semantics (`USDC`, `EURC`, `XLM`).
2. **Single-Ledger Atomic Exploits:** Off-chain ledger-close watching (`Early` mode) cannot front-run a single-transaction atomic drain inside the same ledger.
3. **Pool-Danger Trigger Is Off-Chain:** `holdUntil` is not signed and the contract does not check it. A relayer could send early or late. It can only pay the lender, and only above the floor. The trigger trusts the pool's own oracle readings, never fires on missing or stale prices, and needs three readings before it can judge a price.
4. **Relayer Liveness:** An untrusted relayer cannot steal funds or violate `min_gain`, but can decline to submit a bundle. Mitigated by portable JSON bundles, `npm run watch` self-relaying, and permissionless `exit_with_tip` incentives.
5. **Collateral Health Factor:** On `WithdrawCollateral`, Postern enforces payout floor and code hash, not borrower health factor.
6. **Independent Audit Pending:** No external security firm has audited `contracts/postern` yet.
