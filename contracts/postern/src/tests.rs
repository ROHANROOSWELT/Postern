#![cfg(test)]
#![allow(clippy::inconsistent_digit_grouping)]
extern crate std;

use crate::{DataKey, ExitTerms, Postern, PosternClient, PosternError};
use soroban_sdk::{
    symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events, Ledger,
    },
    token, Address, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

pub(crate) mod lending_fixture_wasm {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/lending_fixture.wasm");
}

pub(crate) mod test_token_wasm {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/test_token.wasm");
}

struct FixtureEnv {
    env: Env,
    postern_id: Address,
    token_id: Address,
    pool_id: Address,
    pool_wasm_hash: BytesN<32>,
    alt_wasm_hash: BytesN<32>,
    _admin: Address,
    lender: Address,
    borrower: Address,
}

fn setup() -> FixtureEnv {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.sequence_number = 100_000;
        li.min_persistent_entry_ttl = 100_000;
        li.min_temp_entry_ttl = 16;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let lender = Address::generate(&env);
    let borrower = Address::generate(&env);

    let postern_id = env.register(Postern, ());

    let token_wasm_hash = env.deployer().upload_contract_wasm(test_token_wasm::WASM);
    let pool_wasm_hash = env
        .deployer()
        .upload_contract_wasm(lending_fixture_wasm::WASM);

    let token_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            soroban_sdk::String::from_str(&env, "Postern USD"),
            soroban_sdk::String::from_str(&env, "PUSD"),
        ),
    );
    let pool_id = env.register(
        lending_fixture_wasm::WASM,
        (token_id.clone(), admin.clone()),
    );

    let token_client = test_token_wasm::Client::new(&env, &token_id);
    token_client.mint(&lender, &1_000_0000000);
    // Give borrower small buffer so repay tests are clean
    token_client.mint(&borrower, &100_0000000);

    let pool_client = lending_fixture_wasm::Client::new(&env, &pool_id);
    pool_client.deposit(&lender, &1_000_0000000);

    FixtureEnv {
        env,
        postern_id,
        token_id,
        pool_id,
        pool_wasm_hash,
        alt_wasm_hash: token_wasm_hash,
        _admin: admin,
        lender,
        borrower,
    }
}

fn ticket(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn withdraw_args(env: &Env, lender: &Address, amount: i128) -> Vec<Val> {
    let mut v = Vec::new(env);
    v.push_back(lender.into_val(env));
    v.push_back(amount.into_val(env));
    v
}

#[test]
fn test_happy_path_exit_auth_tree_and_receipt() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let token_client = token::Client::new(&f.env, &f.token_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);

    let t = ticket(&f.env, 1);
    let args = withdraw_args(&f.env, &f.lender, 1_000_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 1_000_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: t.clone(),
    };

    let gain = postern.exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
    );
    let auths = f.env.auths();
    let postern_events = f.env.events().all().filter_by_contract(&f.postern_id);

    assert_eq!(gain, 1_000_0000000);
    assert_eq!(token_client.balance(&f.lender), 1_000_0000000);
    assert_eq!(pool.deposit_of(&f.lender), 0);
    assert!(postern.is_used(&f.lender, &t));
    assert!(!postern.is_cancelled(&f.lender, &t));

    // Verify authorization tree binds both root postern.exit and nested pool.withdraw
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.lender);
    assert_eq!(
        auths[0].1,
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((
                f.postern_id.clone(),
                symbol_short!("exit"),
                (
                    f.lender.clone(),
                    f.pool_id.clone(),
                    symbol_short!("withdraw"),
                    args,
                    terms,
                )
                    .into_val(&f.env),
            )),
            sub_invocations: std::vec![AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    f.pool_id.clone(),
                    symbol_short!("withdraw"),
                    (f.lender.clone(), 1_000_0000000i128).into_val(&f.env),
                )),
                sub_invocations: std::vec![],
            }],
        }
    );

    // Verify ExitReceipt event emitted by postern
    assert_eq!(postern_events.events().len(), 1);
}

#[test]
fn test_floor_rollback_then_succeeds_after_repay() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let token_client = token::Client::new(&f.env, &f.token_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);

    // Borrower drains 600 of the 1000 pool cash -> only 400 available
    pool.borrow(&f.borrower, &600_0000000);
    assert_eq!(pool.cash(), 400_0000000);

    let t = ticket(&f.env, 2);
    let func = Symbol::new(&f.env, "withdraw_available");
    let args = withdraw_args(&f.env, &f.lender, 1_000_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 1_000_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: t.clone(),
    };

    // withdraw_available would pay out 400, but Postern enforces min_gain = 1000 and rolls back!
    let err = postern.try_exit(&f.lender, &f.pool_id, &func, &args, &terms);
    assert_eq!(err, Err(Ok(PosternError::GainBelowFloor)));

    // Verify full atomic rollback: deposit, cash, balance, and ticket state untouched
    assert_eq!(pool.deposit_of(&f.lender), 1_000_0000000);
    assert_eq!(pool.cash(), 400_0000000);
    assert_eq!(token_client.balance(&f.lender), 0);
    assert!(!postern.is_used(&f.lender, &t));

    // Borrower repays -> liquidity restored -> identical exit succeeds
    pool.repay(&f.borrower, &600_0000000);
    assert_eq!(pool.cash(), 1_000_0000000);

    let gain = postern.exit(&f.lender, &f.pool_id, &func, &args, &terms);
    assert_eq!(gain, 1_000_0000000);
    assert_eq!(token_client.balance(&f.lender), 1_000_0000000);
    assert_eq!(pool.deposit_of(&f.lender), 0);
    assert!(postern.is_used(&f.lender, &t));
}

#[test]
fn test_replay_rejected_after_success() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);

    let t = ticket(&f.env, 3);
    let args = withdraw_args(&f.env, &f.lender, 400_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 400_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: t.clone(),
    };

    assert_eq!(
        postern.exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &terms
        ),
        400_0000000
    );

    // Replaying the same ticket fails even though lender still has 600 deposited
    let replay = postern.try_exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
    );
    assert_eq!(replay, Err(Ok(PosternError::TicketAlreadyUsed)));
}

#[test]
fn test_durable_cancellation_across_supported_lifetime() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let t = ticket(&f.env, 4);

    assert!(!postern.is_cancelled(&f.lender, &t));
    postern.cancel(&f.lender, &t);
    assert!(postern.is_cancelled(&f.lender, &t));

    // Idempotent second cancel succeeds
    postern.cancel(&f.lender, &t);
    assert!(postern.is_cancelled(&f.lender, &t));

    // Other signer's same ticket is unaffected
    let other = Address::generate(&f.env);
    assert!(!postern.is_cancelled(&other, &t));

    // Advance ledger close to the full max_entry_ttl (3,110,400 ledgers)
    f.env.ledger().with_mut(|li| {
        li.sequence_number += 3_100_000;
    });
    assert!(postern.is_cancelled(&f.lender, &t));

    let args = withdraw_args(&f.env, &f.lender, 500_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: f.env.ledger().sequence() + 100,
        ticket: t.clone(),
    };

    let err = postern.try_exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
    );
    assert_eq!(err, Err(Ok(PosternError::TicketCancelled)));
}

#[test]
fn test_cancel_after_used_fails() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let t = ticket(&f.env, 5);
    let args = withdraw_args(&f.env, &f.lender, 250_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 250_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: t.clone(),
    };
    postern.exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
    );
    assert_eq!(
        postern.try_cancel(&f.lender, &t),
        Err(Ok(PosternError::TicketAlreadyUsed))
    );
}

#[test]
fn test_expiry_and_max_ttl_enforcement() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);

    // Expired (valid_until < current ledger 100_000)
    let expired_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 99_999,
        ticket: ticket(&f.env, 6),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &expired_terms
        ),
        Err(Ok(PosternError::Expired))
    );

    // Exceeds max_live_until_ledger -> fail closed so expiry cannot outlive durable cancel TTL
    let too_far_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_000 + 3_110_400 + 1,
        ticket: ticket(&f.env, 7),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &too_far_terms
        ),
        Err(Ok(PosternError::ExpiryExceedsMaxTtl))
    );

    // Exact current ledger (inclusive) succeeds
    let exact_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_000,
        ticket: ticket(&f.env, 8),
    };
    assert_eq!(
        postern.exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &exact_terms
        ),
        100_0000000
    );
}

#[test]
fn test_early_mode_cash_below_strict_threshold() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);
    let args = withdraw_args(&f.env, &f.lender, 500_0000000);

    // Pool cash is 1000. Threshold 1000 is NOT strictly below (1000 < 1000 is false).
    let equal_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: Some(1_000_0000000),
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 9),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &equal_terms
        ),
        Err(Ok(PosternError::CashNotBelowThreshold))
    );

    // Borrower drains 250 -> pool cash is 750 (< 800), still >= 500 withdrawal
    pool.borrow(&f.borrower, &250_0000000);
    assert_eq!(pool.cash(), 750_0000000);

    let triggered_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: Some(800_0000000),
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 10),
    };
    let gain = postern.exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &triggered_terms,
    );
    assert_eq!(gain, 500_0000000);
}

#[test]
fn test_code_hash_mismatch_and_target_upgrade_rejected() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);
    let args = withdraw_args(&f.env, &f.lender, 500_0000000);

    // Wrong Wasm hash
    let wrong_hash = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: None,
        code: BytesN::from_array(&f.env, &[0xAB; 32]),
        valid_until: 100_500,
        ticket: ticket(&f.env, 11),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &wrong_hash
        ),
        Err(Ok(PosternError::CodeHashMismatch))
    );

    // Target is an account address (not a Wasm contract)
    let non_wasm = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 12),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.borrower,
            &symbol_short!("withdraw"),
            &args,
            &non_wasm
        ),
        Err(Ok(PosternError::InvalidTargetExecutable))
    );

    // Target upgrades its Wasm code -> pre-signed exit pinned to old hash fails closed
    pool.upgrade(&f.alt_wasm_hash);
    let pinned_old = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 500_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 13),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &pinned_old
        ),
        Err(Ok(PosternError::CodeHashMismatch))
    );
}

#[test]
fn test_fail_closed_invalid_terms() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);

    // min_gain == 0
    let zero_floor = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 0,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 14),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &zero_floor
        ),
        Err(Ok(PosternError::InvalidTerms))
    );

    // cash_below == Some(0)
    let zero_cash = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: Some(0),
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 15),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &zero_cash
        ),
        Err(Ok(PosternError::InvalidTerms))
    );

    // target == postern (self-call rejected)
    let valid_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 16),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.postern_id,
            &symbol_short!("withdraw"),
            &args,
            &valid_terms
        ),
        Err(Ok(PosternError::InvalidTerms))
    );
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_exit_requires_signer_auth() {
    let env = Env::default();
    let postern_id = env.register(Postern, ());
    let postern = PosternClient::new(&env, &postern_id);
    let lender = Address::generate(&env);
    let target = Address::generate(&env);
    let token = Address::generate(&env);
    let terms = ExitTerms {
        token,
        min_gain: 100,
        cash_below: None,
        code: BytesN::from_array(&env, &[1; 32]),
        valid_until: 100,
        ticket: ticket(&env, 17),
    };
    let args = withdraw_args(&env, &lender, 100);
    postern.exit(&lender, &target, &symbol_short!("withdraw"), &args, &terms);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_cancel_requires_signer_auth() {
    let env = Env::default();
    let postern_id = env.register(Postern, ());
    let postern = PosternClient::new(&env, &postern_id);
    let lender = Address::generate(&env);
    postern.cancel(&lender, &ticket(&env, 18));
}

#[soroban_sdk::contract]
struct Cap85Beacon;

#[soroban_sdk::contractimpl]
impl Cap85Beacon {
    pub fn set_ref(env: Env, tag: soroban_sdk::String, wasm_hash: BytesN<32>) {
        env.executable_refs().set(&tag, &wasm_hash);
    }

    pub fn deploy_pool(
        env: Env,
        salt: BytesN<32>,
        tag: soroban_sdk::String,
        token: Address,
        admin: Address,
    ) -> Address {
        let exec =
            soroban_sdk::ContractExecutable::ExternalRef(soroban_sdk::ContractExecutableRef {
                owner: env.current_contract_address(),
                tag,
            });
        env.deployer()
            .with_current_contract(salt)
            .deploy_contract(exec, (token, admin))
    }
}

#[test]
fn test_cap85_external_ref_resolution_and_beacon_swap_rejected() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let token_client = test_token_wasm::Client::new(&f.env, &f.token_id);

    let beacon_id = f.env.register(Cap85Beacon, ());
    let beacon = Cap85BeaconClient::new(&f.env, &beacon_id);
    let tag = soroban_sdk::String::from_str(&f.env, "lending_pool_v1");

    // Point CAP-85 beacon tag at lending_fixture.wasm and deploy an ExternalRef pool
    beacon.set_ref(&tag, &f.pool_wasm_hash);
    let ext_pool_id = beacon.deploy_pool(
        &BytesN::from_array(&f.env, &[0x55; 32]),
        &tag,
        &f.token_id,
        &f.lender,
    );

    // Mint & deposit 500 into the CAP-85 ExternalRef pool
    token_client.mint(&f.lender, &500_0000000);
    let ext_pool = lending_fixture_wasm::Client::new(&f.env, &ext_pool_id);
    ext_pool.deposit(&f.lender, &500_0000000);

    // 1. Exit pinned to resolved pool_wasm_hash SUCCEEDS through CAP-85 ExternalRef
    let args = withdraw_args(&f.env, &f.lender, 200_0000000);
    let terms_ok = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 200_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 41),
    };
    let gain = postern.exit(
        &f.lender,
        &ext_pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms_ok,
    );
    assert_eq!(gain, 200_0000000);

    // 2. Beacon owner swaps CAP-85 tag to a different Wasm hash -> exit pinned to old hash FAILS CLOSED!
    beacon.set_ref(&tag, &f.alt_wasm_hash);
    let terms_after_swap = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 200_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 42),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &ext_pool_id,
            &symbol_short!("withdraw"),
            &args,
            &terms_after_swap
        ),
        Err(Ok(PosternError::CodeHashMismatch))
    );
}

#[test]
fn test_exact_expiry_boundary_inclusive_then_expired() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);

    // Exact inclusive boundary: ledger == valid_until (100_000) MUST succeed
    let terms_at_boundary = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_000,
        ticket: ticket(&f.env, 51),
    };
    let gain = postern.exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms_at_boundary,
    );
    assert_eq!(gain, 100_0000000);

    // One ledger past valid_until (100_001 > 100_000) MUST fail closed with Expired
    f.env.ledger().with_mut(|li| {
        li.sequence_number = 100_001;
    });
    let terms_past_boundary = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_000,
        ticket: ticket(&f.env, 52),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &args,
            &terms_past_boundary
        ),
        Err(Ok(PosternError::Expired))
    );
}

#[test]
fn test_one_stroop_shortfall_rolls_back_cei_ticket_and_preserves_deposit() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);
    let token_client = token::Client::new(&f.env, &f.token_id);

    // Borrow 1 stroop so withdraw_available pays 999_9999999 (1 stroop shy of 1_000_0000000)
    pool.borrow(&f.borrower, &1);
    let tk = ticket(&f.env, 53);
    let args = withdraw_args(&f.env, &f.lender, 1_000_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 1_000_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: tk.clone(),
    };

    let func = Symbol::new(&f.env, "withdraw_available");
    assert_eq!(
        postern.try_exit(&f.lender, &f.pool_id, &func, &args, &terms),
        Err(Ok(PosternError::GainBelowFloor))
    );
    // CEI write (TicketState::Used) and deposit burn MUST both roll back atomically
    assert!(!postern.is_used(&f.lender, &tk));
    assert_eq!(pool.deposit_of(&f.lender), 1_000_0000000);
    assert_eq!(token_client.balance(&f.lender), 0);

    // Repay the 1 stroop -> exact same ticket now lands cleanly
    pool.repay(&f.borrower, &1);
    let gain = postern.exit(&f.lender, &f.pool_id, &func, &args, &terms);
    assert_eq!(gain, 1_000_0000000);
    assert!(postern.is_used(&f.lender, &tk));
}

#[test]
fn test_malicious_recipient_redirection_blocked_by_signer_balance_delta() {
    let f = setup();
    f.env.mock_all_auths_allowing_non_root_auth();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);
    let token_client = token::Client::new(&f.env, &f.token_id);

    // Give attacker (borrower) a 100 PUSD deposit in the same pool
    pool.deposit(&f.borrower, &100_0000000);

    // Even if a target call sends proceeds to `borrower` instead of `lender`,
    // Postern measures balance delta strictly on `signer` (`lender`), so delta == 0 < min_gain!
    let diverted_args = withdraw_args(&f.env, &f.borrower, 100_0000000);
    let tk = ticket(&f.env, 54);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: tk.clone(),
    };

    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.pool_id,
            &symbol_short!("withdraw"),
            &diverted_args,
            &terms
        ),
        Err(Ok(PosternError::GainBelowFloor))
    );
    // Attacker received 0 and lender's ticket & deposit remain untouched
    assert!(!postern.is_used(&f.lender, &tk));
    assert_eq!(token_client.balance(&f.borrower), 0);
    assert_eq!(pool.deposit_of(&f.lender), 1_000_0000000);
}

#[test]
fn test_non_wasm_target_and_self_reentry_targets_rejected_fail_closed() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let non_wasm_addr = Address::generate(&f.env);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);

    // 1. Account / non-Wasm contract target rejected with InvalidTargetExecutable (#6)
    let terms_non_wasm = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 55),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &non_wasm_addr,
            &symbol_short!("withdraw"),
            &args,
            &terms_non_wasm
        ),
        Err(Ok(PosternError::InvalidTargetExecutable))
    );

    // 2. Direct self-reentry (`target == postern_id`) rejected immediately with InvalidTerms (#1)
    let terms_self = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 56),
    };
    assert_eq!(
        postern.try_exit(
            &f.lender,
            &f.postern_id,
            &symbol_short!("exit"),
            &args,
            &terms_self
        ),
        Err(Ok(PosternError::InvalidTerms))
    );
}

#[test]
fn test_exit_with_tip_permissionless_zero_custody_and_events() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let token_client = token::Client::new(&f.env, &f.token_id);
    let relayer = Address::generate(&f.env);

    let tk = ticket(&f.env, 71);
    let args = withdraw_args(&f.env, &f.lender, 1_000_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 990_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: tk.clone(),
    };
    let tip = 10_0000000i128;

    let net_gain = postern.exit_with_tip(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
        &tip,
        &relayer,
    );
    let auths = f.env.auths();
    let postern_events = f.env.events().all().filter_by_contract(&f.postern_id);

    assert_eq!(net_gain, 990_0000000);
    assert_eq!(token_client.balance(&f.lender), 990_0000000);
    assert_eq!(token_client.balance(&relayer), 10_0000000);
    assert_eq!(token_client.balance(&f.postern_id), 0);
    assert!(postern.is_used(&f.lender, &tk));

    // Verify both TipReceipt and ExitReceipt events were emitted
    assert_eq!(postern_events.events().len(), 2);

    // Verify `require_auth_for_args` omitted `relayer` from the signed args (6 signed args, not 7)
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.lender);
}

#[test]
fn test_exit_with_tip_shortfall_rolls_back_tip_and_deposit() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let token_client = token::Client::new(&f.env, &f.token_id);
    let pool = lending_fixture_wasm::Client::new(&f.env, &f.pool_id);
    let relayer = Address::generate(&f.env);

    // Borrower leaves 995 PUSD in pool; after 10 PUSD tip, lender net would be 985 < 990 floor!
    pool.borrow(&f.borrower, &5_0000000);
    let tk = ticket(&f.env, 72);
    let func = Symbol::new(&f.env, "withdraw_available");
    let args = withdraw_args(&f.env, &f.lender, 1_000_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 990_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: tk.clone(),
    };

    let err = postern.try_exit_with_tip(&f.lender, &f.pool_id, &func, &args, &terms, &10_0000000, &relayer);
    assert_eq!(err, Err(Ok(PosternError::GainBelowFloor)));
    assert_eq!(token_client.balance(&f.lender), 0);
    assert_eq!(token_client.balance(&relayer), 0);
    assert_eq!(token_client.balance(&f.postern_id), 0);
    assert_eq!(pool.deposit_of(&f.lender), 1_000_0000000);
    assert!(!postern.is_used(&f.lender, &tk));
}

#[test]
fn test_exit_with_tip_invalid_terms_and_overflow_rejected() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let relayer = Address::generate(&f.env);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 73),
    };

    // tip <= 0
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &0, &relayer),
        Err(Ok(PosternError::InvalidTerms))
    );
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &-5, &relayer),
        Err(Ok(PosternError::InvalidTerms))
    );
    // relayer == postern_id / pool_id / signer
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &10, &f.postern_id),
        Err(Ok(PosternError::InvalidTerms))
    );
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &10, &f.pool_id),
        Err(Ok(PosternError::InvalidTerms))
    );
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &10, &f.lender),
        Err(Ok(PosternError::InvalidTerms))
    );
    // min_gain + tip overflow
    assert_eq!(
        postern.try_exit_with_tip(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &terms, &i128::MAX, &relayer),
        Err(Ok(PosternError::BalanceOverflow))
    );
}

#[test]
fn test_fail_closed_invalid_addresses_on_exit_and_cancel() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let args = withdraw_args(&f.env, &f.lender, 100_0000000);
    let base_terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 100_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: 100_500,
        ticket: ticket(&f.env, 74),
    };

    // signer == self_addr
    assert_eq!(
        postern.try_exit(&f.postern_id, &f.pool_id, &symbol_short!("withdraw"), &args, &base_terms),
        Err(Ok(PosternError::InvalidTerms))
    );
    // token == self_addr
    let mut bad_token = base_terms.clone();
    bad_token.token = f.postern_id.clone();
    assert_eq!(
        postern.try_exit(&f.lender, &f.pool_id, &symbol_short!("withdraw"), &args, &bad_token),
        Err(Ok(PosternError::InvalidTerms))
    );
    // signer == target
    assert_eq!(
        postern.try_exit(&f.lender, &f.lender, &symbol_short!("withdraw"), &args, &base_terms),
        Err(Ok(PosternError::InvalidTerms))
    );
    // cancel with signer == self_addr
    assert_eq!(
        postern.try_cancel(&f.postern_id, &ticket(&f.env, 75)),
        Err(Ok(PosternError::InvalidTerms))
    );
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_exit_with_tip_requires_signer_auth() {
    let env = Env::default();
    let postern_id = env.register(Postern, ());
    let postern = PosternClient::new(&env, &postern_id);
    let lender = Address::generate(&env);
    let target = Address::generate(&env);
    let token = Address::generate(&env);
    let relayer = Address::generate(&env);
    let terms = ExitTerms {
        token,
        min_gain: 100,
        cash_below: None,
        code: BytesN::from_array(&env, &[1; 32]),
        valid_until: 100,
        ticket: ticket(&env, 76),
    };
    let args = withdraw_args(&env, &lender, 100);
    postern.exit_with_tip(&lender, &target, &symbol_short!("withdraw"), &args, &terms, &5, &relayer);
}

#[test]
fn test_exact_max_ttl_boundary_and_storage_ttl_extensions() {
    let f = setup();
    let postern = PosternClient::new(&f.env, &f.postern_id);
    let max_live_until = f.env.ledger().max_live_until_ledger();
    let max_ttl = f.env.as_contract(&f.postern_id, || f.env.storage().max_ttl());

    // Exact inclusive upper boundary: valid_until == max_live_until MUST succeed
    let tk = ticket(&f.env, 77);
    let args = withdraw_args(&f.env, &f.lender, 200_0000000);
    let terms = ExitTerms {
        token: f.token_id.clone(),
        min_gain: 200_0000000,
        cash_below: None,
        code: f.pool_wasm_hash.clone(),
        valid_until: max_live_until,
        ticket: tk.clone(),
    };
    let gain = postern.exit(
        &f.lender,
        &f.pool_id,
        &symbol_short!("withdraw"),
        &args,
        &terms,
    );
    assert_eq!(gain, 200_0000000);

    // Verify instance TTL and persistent ticket TTL were actually extended to full max_ttl
    let (inst_ttl, ticket_ttl) = f.env.as_contract(&f.postern_id, || {
        let key = DataKey::Ticket(f.lender.clone(), tk.clone());
        (
            f.env.storage().instance().get_ttl(),
            f.env.storage().persistent().get_ttl(&key),
        )
    });
    assert_eq!(inst_ttl, max_ttl);
    assert_eq!(ticket_ttl, max_ttl);
}
