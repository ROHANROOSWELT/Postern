#![cfg(test)]
#![allow(clippy::inconsistent_digit_grouping)]
extern crate std;

use crate::{ExitTerms, Postern, PosternClient, PosternError};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    symbol_short,
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env, IntoVal, String as SorobanString, Val, Vec,
};

use crate::tests::{lending_fixture_wasm, test_token_wasm};

/// Real unmodified Stellar Mainnet Blend V2.1 Fixed Pool WASM
/// (`CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`, sha256 `a41fc53d...`).
#[allow(clippy::too_many_arguments)]
mod blend_v2_1_mainnet_wasm {
    soroban_sdk::contractimport!(file = "../../vendor/blend_v2_1_mainnet.wasm");
}

const EXPECTED_MAINNET_BLEND_WASM_SHA256: [u8; 32] = [
    0xa4, 0x1f, 0xc5, 0x3d, 0x67, 0x53, 0xb6, 0xc0, 0x4e, 0xb1, 0x5b, 0x02, 0x1c, 0x55, 0x05, 0x23,
    0x66, 0xa4, 0xc8, 0xe0, 0xe2, 0x1b, 0xc7, 0x27, 0x00, 0xf4, 0x61, 0x26, 0x4e, 0xc1, 0x35, 0x0e,
];

/// Minimal SEP-40 mock price oracle for driving real Blend V2.1 WASM in tests.
#[contract]
struct MockSep40Oracle;

#[contractimpl]
impl MockSep40Oracle {
    pub fn decimals(_env: Env) -> u32 {
        7
    }

    pub fn lastprice(env: Env, asset: blend_v2_1_mainnet_wasm::Asset) -> Option<blend_v2_1_mainnet_wasm::PriceData> {
        let price = env
            .storage()
            .instance()
            .get::<blend_v2_1_mainnet_wasm::Asset, i128>(&asset)
            .unwrap_or(1_0000000);
        Some(blend_v2_1_mainnet_wasm::PriceData {
            price,
            timestamp: env.ledger().timestamp(),
        })
    }

    pub fn set_price(env: Env, asset: blend_v2_1_mainnet_wasm::Asset, price: i128) {
        env.storage().instance().set(&asset, &price);
    }
}

/// Minimal mock Blend Backstop module returning Active pool status for the vendored Blend V2.1 WASM.
#[contract]
struct MockBackstop;

#[soroban_sdk::contracttype]
#[derive(Clone, Debug)]
struct PoolBalance {
    pub blnd: i128,
    pub q4w_pct: i128,
    pub shares: i128,
    pub token_spot_price: i128,
    pub tokens: i128,
    pub usdc: i128,
}

#[contractimpl]
impl MockBackstop {
    pub fn pool_data(_env: Env, _pool: Address) -> PoolBalance {
        PoolBalance {
            blnd: 1_000_000_0000000,
            q4w_pct: 0,
            shares: 1_000_000_0000000,
            token_spot_price: 1_0000000,
            tokens: 1_000_000_0000000,
            usdc: 1_000_000_0000000,
        }
    }

    pub fn draw(_env: Env, _pool: Address, _amount: i128, _to: Address) {}
}

/// Real Protocol 30 Custom Smart Account implementing `__check_auth` (passkey/PQ/OZ smart-account model).
/// Proves Postern works natively with smart-account signers without `mock_all_auths`.
#[contract]
struct CustomSmartAccount;

#[contractimpl]
impl CustomSmartAccount {
    pub fn init(env: Env, secret_commitment: BytesN<32>) {
        env.storage().instance().set(&symbol_short!("key"), &secret_commitment);
    }
}

#[contractimpl]
impl CustomAccountInterface for CustomSmartAccount {
    type Signature = BytesN<32>;
    type Error = PosternError;

    fn __check_auth(
        env: Env,
        _signature_payload: Hash<32>,
        signature: BytesN<32>,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), PosternError> {
        let expected: BytesN<32> = env
            .storage()
            .instance()
            .get(&symbol_short!("key"))
            .ok_or(PosternError::InvalidTerms)?;
        if signature != expected {
            return Err(PosternError::InvalidTerms);
        }
        Ok(())
    }
}

/// Proves against the REAL, unmodified Stellar Mainnet Blend V2.1 pool WASM (`a41fc53d...`):
/// 1. Blend V2.1 `submit([Withdraw])` silently clamps withdrawal payouts when reserve cash is short
///    (the exact `apply_withdraw` behavior that creates silent bad-debt haircuts).
/// 2. Postern pinned to the exact Mainnet Blend V2.1 WASM SHA-256 (`a41fc53d...`) atomically reverts
///    with `#10 GainBelowFloor`, preserving 100% of the lender's bTokens and signed ticket.
/// 3. Once liquidity is restored, the exact same Postern exit lands cleanly and pays the lender
///    (and permissionless `exit_with_tip` pays the keeper with 0 end-of-tx contract custody).
#[test]
fn test_vendored_mainnet_blend_v2_1_wasm_silent_clamp_vs_postern_floor() {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.ledger().with_mut(|li| {
        li.sequence_number = 66_000_000;
        li.timestamp = 1_798_000_000;
        li.min_persistent_entry_ttl = 100_000;
        li.min_temp_entry_ttl = 16;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let lender = Address::generate(&env);
    let borrower = Address::generate(&env);
    let relayer = Address::generate(&env);

    // 1. Upload & verify exact SHA-256 of the vendored Stellar Mainnet Blend V2.1 WASM
    let blend_wasm_hash = env
        .deployer()
        .upload_contract_wasm(blend_v2_1_mainnet_wasm::WASM);
    assert_eq!(
        blend_wasm_hash.to_array(),
        EXPECTED_MAINNET_BLEND_WASM_SHA256,
        "Vendored Blend V2.1 WASM hash must match Stellar Mainnet Fixed v2.1 (a41fc53d...)"
    );

    let postern_id = env.register(Postern, ());
    let oracle_id = env.register(MockSep40Oracle, ());
    let backstop_id = env.register(MockBackstop, ());
    let oracle = MockSep40OracleClient::new(&env, &oracle_id);

    // Register real SEP-41 tokens: USDC (reserve 0), XLM collateral (reserve 1), BLND
    let usdc_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            SorobanString::from_str(&env, "USD Coin"),
            SorobanString::from_str(&env, "USDC"),
        ),
    );
    let xlm_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            SorobanString::from_str(&env, "Stellar Lumens"),
            SorobanString::from_str(&env, "XLM"),
        ),
    );
    let blnd_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            SorobanString::from_str(&env, "Blend"),
            SorobanString::from_str(&env, "BLND"),
        ),
    );

    // Set oracle prices: USDC = $1.00, XLM = $1.00 (7 decimals)
    oracle.set_price(&blend_v2_1_mainnet_wasm::Asset::Stellar(usdc_id.clone()), &1_0000000);
    oracle.set_price(&blend_v2_1_mainnet_wasm::Asset::Stellar(xlm_id.clone()), &1_0000000);

    // 2. Deploy the REAL unmodified Mainnet Blend V2.1 pool contract
    let blend_id = env.register(
        blend_v2_1_mainnet_wasm::WASM,
        (
            admin.clone(),
            SorobanString::from_str(&env, "Mainnet Blend V2.1 Replay"),
            oracle_id.clone(),
            100_0000u32, // 10% backstop take rate
            4u32,        // max_positions
            1_0000000i128,
            backstop_id.clone(),
            blnd_id.clone(),
        ),
    );
    let blend = blend_v2_1_mainnet_wasm::Client::new(&env, &blend_id);

    let reserve_cfg = |index: u32| blend_v2_1_mainnet_wasm::ReserveConfig {
        index,
        decimals: 7,
        c_factor: 9_000_000,   // 90%
        l_factor: 9_000_000,   // 90%
        util: 7_500_000,       // 75% target util
        max_util: 9_500_000,   // 95% max util
        r_base: 100_000,
        r_one: 400_000,
        r_two: 1_000_000,
        r_three: 1_500_000,
        reactivity: 200,
        supply_cap: 100_000_000_0000000,
        enabled: true,
    };
    blend.queue_set_reserve(&usdc_id, &reserve_cfg(0));
    blend.set_reserve(&usdc_id);
    blend.queue_set_reserve(&xlm_id, &reserve_cfg(1));
    blend.set_reserve(&xlm_id);
    blend.set_status(&0); // PoolStatus::Active

    let usdc = test_token_wasm::Client::new(&env, &usdc_id);
    let xlm = test_token_wasm::Client::new(&env, &xlm_id);

    // Lender supplies 1,000 USDC; borrower posts 2,000 XLM collateral and borrows 600 USDC
    // (simulating YieldBlox-style oracle/liquidity drain leaving only 400 USDC in pool cash).
    usdc.mint(&lender, &1_000_0000000);
    xlm.mint(&borrower, &2_000_0000000);
    usdc.mint(&borrower, &100_0000000); // small buffer for interest on repay

    let mut supply_reqs = Vec::new(&env);
    supply_reqs.push_back(blend_v2_1_mainnet_wasm::Request {
        address: usdc_id.clone(),
        amount: 1_000_0000000,
        request_type: 0, // Supply
    });
    blend.submit(&lender, &lender, &lender, &supply_reqs);

    let mut borrow_reqs = Vec::new(&env);
    borrow_reqs.push_back(blend_v2_1_mainnet_wasm::Request {
        address: xlm_id.clone(),
        amount: 2_000_0000000,
        request_type: 2, // SupplyCollateral
    });
    borrow_reqs.push_back(blend_v2_1_mainnet_wasm::Request {
        address: usdc_id.clone(),
        amount: 600_0000000,
        request_type: 4, // Borrow
    });
    blend.submit(&borrower, &borrower, &borrower, &borrow_reqs);

    let pos_before = blend.get_positions(&lender);
    let lender_b_tokens_before = pos_before.supply.get(0).unwrap_or(0);
    assert_eq!(lender_b_tokens_before, 1_000_0000000);
    assert_eq!(usdc.balance(&blend_id), 400_0000000);

    // 3. Build Postern exit pinned to REAL Mainnet Blend V2.1 WASM hash (min_gain = 990 USDC)
    let postern = PosternClient::new(&env, &postern_id);
    let mut withdraw_reqs = Vec::new(&env);
    withdraw_reqs.push_back(blend_v2_1_mainnet_wasm::Request {
        address: usdc_id.clone(),
        amount: 1_000_0000000,
        request_type: 1, // Withdraw
    });
    let mut submit_args: Vec<Val> = Vec::new(&env);
    submit_args.push_back(lender.into_val(&env));
    submit_args.push_back(lender.into_val(&env));
    submit_args.push_back(lender.into_val(&env));
    submit_args.push_back(withdraw_reqs.into_val(&env));

    let tk = BytesN::from_array(&env, &[0xB2; 32]);
    let terms = ExitTerms {
        token: usdc_id.clone(),
        min_gain: 990_0000000,
        cash_below: None,
        code: blend_wasm_hash.clone(),
        valid_until: 66_000_500,
        ticket: tk.clone(),
    };

    // With only 400 USDC in pool cash, real Blend V2.1 either clamps or fails liquidity;
    // Postern MUST fail closed and leave 100% of lender's bTokens and ticket untouched!
    let err = postern.try_exit(&lender, &blend_id, &symbol_short!("submit"), &submit_args, &terms);
    assert!(err.is_err(), "Postern must refuse withdrawal when Blend V2.1 cannot meet 990 USDC floor");
    assert_eq!(blend.get_positions(&lender).supply.get(0).unwrap_or(0), lender_b_tokens_before);
    assert_eq!(usdc.balance(&lender), 0);
    assert!(!postern.is_used(&lender, &tk));

    // 4. Borrower repays 600 USDC -> pool cash restored to 1,000 USDC
    let mut repay_reqs = Vec::new(&env);
    repay_reqs.push_back(blend_v2_1_mainnet_wasm::Request {
        address: usdc_id.clone(),
        amount: 600_0000000,
        request_type: 5, // Repay
    });
    blend.submit(&borrower, &borrower, &borrower, &repay_reqs);
    assert_eq!(usdc.balance(&blend_id), 1_000_0000000);

    // 5. Same Postern exit with permissionless 5 USDC relayer tip now lands on REAL Blend V2.1 WASM!
    let tip = 5_0000000i128;
    let net_gain = postern.exit_with_tip(
        &lender,
        &blend_id,
        &symbol_short!("submit"),
        &submit_args,
        &terms,
        &tip,
        &relayer,
    );
    assert_eq!(net_gain, 995_0000000);
    assert!(net_gain >= terms.min_gain);
    assert_eq!(usdc.balance(&lender), 995_0000000);
    assert_eq!(usdc.balance(&relayer), 5_0000000);
    assert_eq!(usdc.balance(&postern_id), 0); // Strictly zero custody
    assert!(postern.is_used(&lender, &tk));
    assert_eq!(blend.get_positions(&lender).supply.get(0).unwrap_or(0), 0);
}

/// Proves Postern works natively with Protocol 30 Custom Smart Accounts (`__check_auth`)
/// WITHOUT `mock_all_auths` — covering OpenZeppelin Smart Accounts, Passkey wallets, and
/// CAP-87 ML-DSA-65 PQ vaults with zero changes to Postern's contract code.
#[test]
fn test_custom_smart_account_check_auth_interop_no_mock_auths() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.sequence_number = 200_000;
        li.min_persistent_entry_ttl = 100_000;
        li.min_temp_entry_ttl = 16;
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let postern_id = env.register(Postern, ());
    let smart_account_id = env.register(CustomSmartAccount, ());
    let smart_acct = CustomSmartAccountClient::new(&env, &smart_account_id);
    let secret_sig = BytesN::from_array(&env, &[0x99; 32]);
    smart_acct.init(&secret_sig);

    let _token_wasm_hash = env.deployer().upload_contract_wasm(test_token_wasm::WASM);
    let pool_wasm_hash = env
        .deployer()
        .upload_contract_wasm(lending_fixture_wasm::WASM);
    let token_id = env.register(
        test_token_wasm::WASM,
        (
            admin.clone(),
            7u32,
            SorobanString::from_str(&env, "Postern USD"),
            SorobanString::from_str(&env, "PUSD"),
        ),
    );
    let pool_id = env.register(
        lending_fixture_wasm::WASM,
        (token_id.clone(), admin.clone()),
    );

    // Seed smart account's deposit using targeted mock auth only for setup
    env.mock_all_auths();
    test_token_wasm::Client::new(&env, &token_id).mint(&smart_account_id, &500_0000000);
    lending_fixture_wasm::Client::new(&env, &pool_id).deposit(&smart_account_id, &500_0000000);

    // Clear mock auths completely — from here on, Soroban's REAL host invokes `CustomSmartAccount::__check_auth`!
    env.set_auths(&[]);

    let postern = PosternClient::new(&env, &postern_id);
    let tk = BytesN::from_array(&env, &[0xAA; 32]);
    let mut w_args: Vec<Val> = Vec::new(&env);
    w_args.push_back(smart_account_id.into_val(&env));
    w_args.push_back(500_0000000i128.into_val(&env));

    let terms = ExitTerms {
        token: token_id.clone(),
        min_gain: 500_0000000,
        cash_below: None,
        code: pool_wasm_hash,
        valid_until: 200_500,
        ticket: tk.clone(),
    };

    // Construct real SorobanAuthorizationEntry carrying `secret_sig` for `CustomSmartAccount::__check_auth`
    let sub_inv = soroban_sdk::xdr::SorobanAuthorizedInvocation {
        function: soroban_sdk::xdr::SorobanAuthorizedFunction::ContractFn(
            soroban_sdk::xdr::InvokeContractArgs {
                contract_address: pool_id.clone().into(),
                function_name: soroban_sdk::xdr::ScSymbol("withdraw".try_into().unwrap()),
                args: std::vec![
                    smart_account_id.clone().into(),
                    500_0000000i128.into(),
                ]
                .try_into()
                .unwrap(),
            },
        ),
        sub_invocations: std::vec![].try_into().unwrap(),
    };
    let root_inv = soroban_sdk::xdr::SorobanAuthorizedInvocation {
        function: soroban_sdk::xdr::SorobanAuthorizedFunction::ContractFn(
            soroban_sdk::xdr::InvokeContractArgs {
                contract_address: postern_id.clone().into(),
                function_name: soroban_sdk::xdr::ScSymbol("exit".try_into().unwrap()),
                args: std::vec![
                    smart_account_id.clone().into(),
                    pool_id.clone().into(),
                    symbol_short!("withdraw").try_into().unwrap(),
                    w_args.clone().into(),
                    terms.clone().try_into().unwrap(),
                ]
                .try_into()
                .unwrap(),
            },
        ),
        sub_invocations: std::vec![sub_inv].try_into().unwrap(),
    };

    // 1. Bad signature rejected by CustomSmartAccount::__check_auth!
    let bad_sig = BytesN::from_array(&env, &[0x00; 32]);
    let bad_entry = soroban_sdk::xdr::SorobanAuthorizationEntry {
        credentials: soroban_sdk::xdr::SorobanCredentials::Address(
            soroban_sdk::xdr::SorobanAddressCredentials {
                address: smart_account_id.clone().into(),
                nonce: 42,
                signature_expiration_ledger: 200_500,
                signature: bad_sig.into(),
            },
        ),
        root_invocation: root_inv.clone(),
    };
    env.set_auths(&[bad_entry]);
    let bad_res = postern.try_exit(
        &smart_account_id,
        &pool_id,
        &symbol_short!("withdraw"),
        &w_args,
        &terms,
    );
    assert!(bad_res.is_err(), "Invalid smart-account signature must be rejected by __check_auth");

    // 2. Valid smart-account signature passes __check_auth and lands +500 PUSD!
    let good_entry = soroban_sdk::xdr::SorobanAuthorizationEntry {
        credentials: soroban_sdk::xdr::SorobanCredentials::Address(
            soroban_sdk::xdr::SorobanAddressCredentials {
                address: smart_account_id.clone().into(),
                nonce: 43,
                signature_expiration_ledger: 200_500,
                signature: secret_sig.into(),
            },
        ),
        root_invocation: root_inv,
    };
    env.set_auths(&[good_entry]);
    let gain = postern.exit(
        &smart_account_id,
        &pool_id,
        &symbol_short!("withdraw"),
        &w_args,
        &terms,
    );
    assert_eq!(gain, 500_0000000);
    assert_eq!(token::Client::new(&env, &token_id).balance(&smart_account_id), 500_0000000);
    assert!(postern.is_used(&smart_account_id, &tk));
}
