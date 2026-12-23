#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, String};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Decimals,
    Name,
    Symbol,
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone)]
struct AllowanceValue {
    amount: i128,
    expiration_ledger: u32,
}

/// Minimal SEP-41 test token for local and Testnet demos.
#[contract]
pub struct TestToken;

impl TestToken {
    fn read_admin(env: &Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("not initialized")
    }

    fn bump_instance(env: &Env) {
        let max_ttl = env.storage().max_ttl();
        if max_ttl > 0 {
            env.storage().instance().extend_ttl(max_ttl / 2, max_ttl);
        }
    }

    fn bump_persistent(env: &Env, key: &DataKey) {
        let max_ttl = env.storage().max_ttl();
        if max_ttl > 0 {
            env.storage()
                .persistent()
                .extend_ttl(key, max_ttl / 2, max_ttl);
        }
    }

    fn spend_balance(env: &Env, from: &Address, amount: i128) {
        assert!(amount >= 0, "negative amount");
        let key = DataKey::Balance(from.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        assert!(bal >= amount, "insufficient balance");
        env.storage().persistent().set(&key, &(bal - amount));
        Self::bump_persistent(env, &key);
    }

    fn receive_balance(env: &Env, to: &Address, amount: i128) {
        assert!(amount >= 0, "negative amount");
        let key = DataKey::Balance(to.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let next = bal.checked_add(amount).expect("balance overflow");
        env.storage().persistent().set(&key, &next);
        Self::bump_persistent(env, &key);
    }
}

#[contractimpl]
impl TestToken {
    pub fn __constructor(env: Env, admin: Address, decimals: u32, name: String, symbol: String) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Decimals, &decimals);
        env.storage().instance().set(&DataKey::Name, &name);
        env.storage().instance().set(&DataKey::Symbol, &symbol);
        Self::bump_instance(&env);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        let admin = Self::read_admin(&env);
        admin.require_auth();
        Self::receive_balance(&env, &to, amount);
        Self::bump_instance(&env);
    }

    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let key = DataKey::Allowance(from, spender);
        if let Some(val) = env.storage().temporary().get::<_, AllowanceValue>(&key) {
            if val.expiration_ledger < env.ledger().sequence() {
                0
            } else {
                val.amount
            }
        } else {
            0
        }
    }

    pub fn approve(
        env: Env,
        from: Address,
        spender: Address,
        amount: i128,
        expiration_ledger: u32,
    ) {
        from.require_auth();
        assert!(amount >= 0, "negative amount");
        let key = DataKey::Allowance(from, spender);
        let val = AllowanceValue {
            amount,
            expiration_ledger,
        };
        env.storage().temporary().set(&key, &val);
        if amount > 0 {
            let live_for = expiration_ledger.saturating_sub(env.ledger().sequence());
            if live_for > 0 {
                let capped = live_for.min(env.storage().max_ttl());
                env.storage().temporary().extend_ttl(&key, capped, capped);
            }
        }
        Self::bump_instance(&env);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Balance(id))
            .unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        Self::spend_balance(&env, &from, amount);
        Self::receive_balance(&env, &to, amount);
        Self::bump_instance(&env);
    }

    pub fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        assert!(amount >= 0, "negative amount");
        let key = DataKey::Allowance(from.clone(), spender);
        let mut val: AllowanceValue = env
            .storage()
            .temporary()
            .get(&key)
            .expect("insufficient allowance");
        assert!(
            val.expiration_ledger >= env.ledger().sequence() && val.amount >= amount,
            "insufficient allowance"
        );
        val.amount -= amount;
        env.storage().temporary().set(&key, &val);
        Self::spend_balance(&env, &from, amount);
        Self::receive_balance(&env, &to, amount);
        Self::bump_instance(&env);
    }

    pub fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        Self::spend_balance(&env, &from, amount);
        Self::bump_instance(&env);
    }

    pub fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        let key = DataKey::Allowance(from.clone(), spender);
        let mut val: AllowanceValue = env
            .storage()
            .temporary()
            .get(&key)
            .expect("insufficient allowance");
        assert!(
            val.expiration_ledger >= env.ledger().sequence() && val.amount >= amount,
            "insufficient allowance"
        );
        val.amount -= amount;
        env.storage().temporary().set(&key, &val);
        Self::spend_balance(&env, &from, amount);
        Self::bump_instance(&env);
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Decimals)
            .unwrap_or(7)
    }

    pub fn name(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Name)
            .unwrap_or_else(|| String::from_str(&env, "TestToken"))
    }

    pub fn symbol(env: Env) -> String {
        env.storage()
            .instance()
            .get(&DataKey::Symbol)
            .unwrap_or_else(|| String::from_str(&env, "TEST"))
    }
}
