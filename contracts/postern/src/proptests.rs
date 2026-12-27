#![cfg(test)]

use crate::{ExitTerms, Postern, PosternClient, PosternError};
use proptest::prelude::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

use crate::tests::{lending_fixture_wasm, test_token_wasm};

fn make_proptest_env(
    deposit: i128,
    borrowed: i128,
    ledger_seq: u32,
) -> (Env, Address, Address, Address, BytesN<32>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.sequence_number = ledger_seq;
        li.min_persistent_entry_ttl = 100_000;
        li.min_temp_entry_ttl = 16;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let lender = Address::generate(&env);
    let borrower = Address::generate(&env);
    let postern_id = env.register(Postern, ());

    let _token_wasm_hash = env.deployer().upload_contract_wasm(test_token_wasm::WASM);
    let pool_wasm_hash = env
        .deployer()
        .upload_contract_wasm(lending_fixture_wasm::WASM);

    let token_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            soroban_sdk::String::from_str(&env, "Prop USD"),
            soroban_sdk::String::from_str(&env, "PUSD"),
        ),
    );
    let pool_id = env.register(
        lending_fixture_wasm::WASM,
        (token_id.clone(), admin.clone()),
    );

    let token_client = test_token_wasm::Client::new(&env, &token_id);
    token_client.mint(&lender, &deposit);
    let pool_client = lending_fixture_wasm::Client::new(&env, &pool_id);
    pool_client.deposit(&lender, &deposit);
    if borrowed > 0 {
        pool_client.borrow(&borrower, &borrowed);
    }

    (
        env,
        postern_id,
        token_id,
        pool_id,
        pool_wasm_hash,
        lender,
        borrower,
    )
}

fn w_args(env: &Env, lender: &Address, amount: i128) -> Vec<Val> {
    let mut v = Vec::new(env);
    v.push_back(lender.into_val(env));
    v.push_back(amount.into_val(env));
    v
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(100))]

    /// Invariants 1, 2, 3, 4:
    /// - Payout floor conservation: Ok(gain) => after - before >= min_gain
    /// - Zero custody conservation: token.balance(&postern) == 0 always (Ok and Err)
    /// - Atomic rollback integrity: Err => deposit, balance, and ticketUsed untouched
    /// - Ticket finality: Used ticket always rejects replay with TicketAlreadyUsed (#5)
    #[test]
    fn prop_floor_zero_custody_rollback_and_finality(
        deposit in 10_000i128..=50_000_000_000i128,
        borrow_bps in 0u32..=10_000u32,
        req_bps in 1u32..=10_000u32,
        floor_bps in 1u32..=10_000u32,
        ticket_byte in 1u8..=250u8,
    ) {
        let borrowed = (deposit * i128::from(borrow_bps)) / 10_000;
        let requested = ((deposit * i128::from(req_bps)) / 10_000).max(1);
        let min_gain = ((requested * i128::from(floor_bps)) / 10_000).max(1);

        let (env, postern_id, token_id, pool_id, pool_wasm_hash, lender, _borrower) =
            make_proptest_env(deposit, borrowed, 100_000);
        let postern = PosternClient::new(&env, &postern_id);
        let token_client = token::Client::new(&env, &token_id);
        let pool = lending_fixture_wasm::Client::new(&env, &pool_id);

        let tk = BytesN::from_array(&env, &[ticket_byte; 32]);
        let func = Symbol::new(&env, "withdraw_available");
        let args = w_args(&env, &lender, requested);
        let terms = ExitTerms {
            token: token_id.clone(),
            min_gain,
            cash_below: None,
            code: pool_wasm_hash,
            valid_until: 100_500,
            ticket: tk.clone(),
        };

        let available = deposit - borrowed;
        let expected_payout = requested.min(available);
        let res = postern.try_exit(&lender, &pool_id, &func, &args, &terms);

        // Invariant 2: Zero custody conservation ALWAYS holds
        prop_assert_eq!(token_client.balance(&postern_id), 0);

        if expected_payout >= min_gain {
            // Must succeed with exact expected payout >= min_gain
            let gain = res.expect("expected Ok").expect("expected inner Ok");
            prop_assert_eq!(gain, expected_payout);
            prop_assert!(gain >= min_gain);
            prop_assert_eq!(token_client.balance(&lender), gain);
            prop_assert_eq!(pool.deposit_of(&lender), deposit - gain);
            prop_assert!(postern.is_used(&lender, &tk));

            // Invariant 4: Ticket finality — replay MUST fail with TicketAlreadyUsed (#5)
            let replay = postern.try_exit(&lender, &pool_id, &func, &args, &terms);
            prop_assert_eq!(replay, Err(Ok(PosternError::TicketAlreadyUsed)));
        } else {
            // Invariant 3: Atomic rollback — GainBelowFloor (#10) preserves every piece of state
            prop_assert_eq!(res, Err(Ok(PosternError::GainBelowFloor)));
            prop_assert_eq!(token_client.balance(&lender), 0);
            prop_assert_eq!(pool.deposit_of(&lender), deposit);
            prop_assert!(!postern.is_used(&lender, &tk));
        }
    }

    /// Invariants 1, 2, 3 for permissionless `exit_with_tip`:
    /// - Lender net gain strictly >= min_gain AFTER tip deduction
    /// - Relayer receives exact `relayer_tip` atomically
    /// - Postern end-of-tx balance strictly == 0 (zero custody)
    /// - Any shortfall rolls back withdrawal, tip, and ticket atomically
    #[test]
    fn prop_exit_with_tip_zero_custody_and_net_floor(
        deposit in 100_000i128..=50_000_000_000i128,
        borrow_bps in 0u32..=9_000u32,
        tip_bps in 1u32..=500u32,
        floor_bps in 1u32..=10_000u32,
    ) {
        let borrowed = (deposit * i128::from(borrow_bps)) / 10_000;
        let tip = ((deposit * i128::from(tip_bps)) / 10_000).max(1);
        let min_gain = ((deposit * i128::from(floor_bps)) / 10_000).max(1);

        let (env, postern_id, token_id, pool_id, pool_wasm_hash, lender, _borrower) =
            make_proptest_env(deposit, borrowed, 100_000);
        let postern = PosternClient::new(&env, &postern_id);
        let token_client = token::Client::new(&env, &token_id);
        let pool = lending_fixture_wasm::Client::new(&env, &pool_id);
        let relayer = Address::generate(&env);

        let tk = BytesN::from_array(&env, &[0x77; 32]);
        let func = Symbol::new(&env, "withdraw_available");
        let args = w_args(&env, &lender, deposit);
        let terms = ExitTerms {
            token: token_id.clone(),
            min_gain,
            cash_below: None,
            code: pool_wasm_hash,
            valid_until: 100_500,
            ticket: tk.clone(),
        };

        let gross = deposit - borrowed;
        let net_after_tip = gross - tip;
        let res = postern.try_exit_with_tip(&lender, &pool_id, &func, &args, &terms, &tip, &relayer);

        // Invariant 2: Postern NEVER retains any token balance
        prop_assert_eq!(token_client.balance(&postern_id), 0);

        if gross >= tip && net_after_tip >= min_gain {
            let gain = res.expect("expected Ok").expect("expected inner Ok");
            prop_assert_eq!(gain, net_after_tip);
            prop_assert!(gain >= min_gain);
            prop_assert_eq!(token_client.balance(&lender), net_after_tip);
            prop_assert_eq!(token_client.balance(&relayer), tip);
            prop_assert!(postern.is_used(&lender, &tk));
        } else {
            // If gross < tip, token transfer fails (host revert); if gross >= tip but net < min_gain, GainBelowFloor (#10)
            prop_assert!(res.is_err());
            if gross >= tip {
                prop_assert_eq!(res, Err(Ok(PosternError::GainBelowFloor)));
            }
            prop_assert_eq!(token_client.balance(&lender), 0);
            prop_assert_eq!(token_client.balance(&relayer), 0);
            prop_assert_eq!(pool.deposit_of(&lender), deposit);
            prop_assert!(!postern.is_used(&lender, &tk));
        }
    }

    /// Invariant 5: CAP-85 Code-Hash Integrity — any hash != pool_wasm_hash MUST fail closed (#7)
    #[test]
    fn prop_code_hash_mismatch_always_rejected(
        xor_mask in 1u8..=255u8,
        byte_idx in 0usize..32usize,
    ) {
        let (env, postern_id, token_id, pool_id, pool_wasm_hash, lender, _borrower) =
            make_proptest_env(1_000_000, 0, 100_000);
        let postern = PosternClient::new(&env, &postern_id);
        let mut wrong = pool_wasm_hash.to_array();
        wrong[byte_idx] ^= xor_mask;

        let terms = ExitTerms {
            token: token_id,
            min_gain: 100_000,
            cash_below: None,
            code: BytesN::from_array(&env, &wrong),
            valid_until: 100_500,
            ticket: BytesN::from_array(&env, &[0x33; 32]),
        };
        let args = w_args(&env, &lender, 100_000);
        let err = postern.try_exit(&lender, &pool_id, &symbol_short!("withdraw"), &args, &terms);
        prop_assert_eq!(err, Err(Ok(PosternError::CodeHashMismatch)));
    }

    /// Invariant 6: Expiry & TTL Bound Safety — ledger > valid_until => Expired (#2),
    /// valid_until > max_live_until => ExpiryExceedsMaxTtl (#3), inclusive boundary succeeds.
    #[test]
    fn prop_expiry_and_ttl_boundaries(
        ledger_seq in 10_000u32..=500_000u32,
        delta in -5_000i64..=3_200_000i64,
    ) {
        let (env, postern_id, token_id, pool_id, pool_wasm_hash, lender, _borrower) =
            make_proptest_env(1_000_000, 0, ledger_seq);
        let postern = PosternClient::new(&env, &postern_id);
        let valid_until_i64 = i64::from(ledger_seq) + delta;
        prop_assume!(valid_until_i64 >= 0 && valid_until_i64 <= i64::from(u32::MAX));
        let valid_until = valid_until_i64 as u32;

        let terms = ExitTerms {
            token: token_id,
            min_gain: 100_000,
            cash_below: None,
            code: pool_wasm_hash,
            valid_until,
            ticket: BytesN::from_array(&env, &[0x44; 32]),
        };
        let args = w_args(&env, &lender, 100_000);
        let res = postern.try_exit(&lender, &pool_id, &symbol_short!("withdraw"), &args, &terms);
        let max_live = env.ledger().max_live_until_ledger();

        if ledger_seq > valid_until {
            prop_assert_eq!(res, Err(Ok(PosternError::Expired)));
        } else if valid_until > max_live {
            prop_assert_eq!(res, Err(Ok(PosternError::ExpiryExceedsMaxTtl)));
        } else {
            let gain = res.expect("expected Ok").expect("expected inner Ok");
            prop_assert_eq!(gain, 100_000);
        }
    }

    /// Early-mode strict threshold invariant: cash >= cash_below MUST return CashNotBelowThreshold (#8)
    #[test]
    fn prop_early_mode_cash_threshold_strict(
        deposit in 100_000i128..=10_000_000i128,
        borrow_bps in 0u32..=5_000u32,
        threshold_bps in 1u32..=12_000u32,
    ) {
        let borrowed = (deposit * i128::from(borrow_bps)) / 10_000;
        let cash = deposit - borrowed;
        let threshold = ((deposit * i128::from(threshold_bps)) / 10_000).max(1);
        let withdraw_amt = (cash / 2).max(1);

        let (env, postern_id, token_id, pool_id, pool_wasm_hash, lender, _borrower) =
            make_proptest_env(deposit, borrowed, 100_000);
        let postern = PosternClient::new(&env, &postern_id);
        let terms = ExitTerms {
            token: token_id,
            min_gain: withdraw_amt,
            cash_below: Some(threshold),
            code: pool_wasm_hash,
            valid_until: 100_500,
            ticket: BytesN::from_array(&env, &[0x55; 32]),
        };
        let args = w_args(&env, &lender, withdraw_amt);
        let res = postern.try_exit(&lender, &pool_id, &symbol_short!("withdraw"), &args, &terms);

        if cash >= threshold {
            prop_assert_eq!(res, Err(Ok(PosternError::CashNotBelowThreshold)));
        } else {
            let gain = res.expect("expected Ok").expect("expected inner Ok");
            prop_assert_eq!(gain, withdraw_amt);
        }
    }
}
