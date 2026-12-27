#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, BytesN, Env,
};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token,
    Admin,
    Deposit(Address),
    Borrowed(Address),
    TotalDeposits,
    TotalBorrowed,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PoolError {
    InvalidAmount = 1,
    InsufficientDeposit = 2,
    InsufficientLiquidity = 3,
    InsufficientDebt = 4,
    Overflow = 5,
}

/// Controlled lending pool fixture for Postern tests and public Testnet RPC demos.
///
/// Supports:
/// - `deposit(lender, amount)`
/// - `borrow(borrower, amount)` / `repay(borrower, amount)` to control pool cash liquidity
/// - `withdraw(lender, amount)` (strict: fails if pool cash < amount)
/// - `withdraw_available(lender, max_amount)` (partial-fill: pays min(deposit, max_amount, cash),
///   used to prove Postern's `min_gain` floor catches partial payouts and rolls them back atomically)
/// - `upgrade(new_wasm_hash)` (admin-only, used to prove Postern's code hash check fails closed)
#[contract]
pub struct LendingFixture;

impl LendingFixture {
    fn read_token(env: &Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Token)
            .expect("not initialized")
    }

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
}

#[contractimpl]
impl LendingFixture {
    pub fn __constructor(env: Env, token: Address, admin: Address) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposits, &0i128);
        env.storage()
            .instance()
            .set(&DataKey::TotalBorrowed, &0i128);
        Self::bump_instance(&env);
    }

    pub fn token(env: Env) -> Address {
        Self::read_token(&env)
    }

    pub fn admin(env: Env) -> Address {
        Self::read_admin(&env)
    }

    pub fn cash(env: Env) -> i128 {
        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        token_client.balance(&env.current_contract_address())
    }

    pub fn deposit_of(env: Env, lender: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Deposit(lender))
            .unwrap_or(0)
    }

    pub fn borrowed_of(env: Env, borrower: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Borrowed(borrower))
            .unwrap_or(0)
    }

    pub fn total_deposits(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalDeposits)
            .unwrap_or(0)
    }

    pub fn total_borrowed(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalBorrowed)
            .unwrap_or(0)
    }

    pub fn deposit(env: Env, lender: Address, amount: i128) -> Result<i128, PoolError> {
        lender.require_auth();
        if amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }

        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&lender, env.current_contract_address(), &amount);

        let dep_key = DataKey::Deposit(lender);
        let prev: i128 = env.storage().persistent().get(&dep_key).unwrap_or(0);
        let next = prev.checked_add(amount).ok_or(PoolError::Overflow)?;
        env.storage().persistent().set(&dep_key, &next);
        Self::bump_persistent(&env, &dep_key);

        let total: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalDeposits)
            .unwrap_or(0);
        env.storage().instance().set(
            &DataKey::TotalDeposits,
            &total.checked_add(amount).ok_or(PoolError::Overflow)?,
        );
        Self::bump_instance(&env);

        Ok(next)
    }

    pub fn borrow(env: Env, borrower: Address, amount: i128) -> Result<i128, PoolError> {
        borrower.require_auth();
        if amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }

        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        let self_addr = env.current_contract_address();
        let cash = token_client.balance(&self_addr);
        if cash < amount {
            return Err(PoolError::InsufficientLiquidity);
        }

        token_client.transfer(&self_addr, &borrower, &amount);

        let debt_key = DataKey::Borrowed(borrower);
        let prev: i128 = env.storage().persistent().get(&debt_key).unwrap_or(0);
        let next = prev.checked_add(amount).ok_or(PoolError::Overflow)?;
        env.storage().persistent().set(&debt_key, &next);
        Self::bump_persistent(&env, &debt_key);

        let total: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalBorrowed)
            .unwrap_or(0);
        env.storage().instance().set(
            &DataKey::TotalBorrowed,
            &total.checked_add(amount).ok_or(PoolError::Overflow)?,
        );
        Self::bump_instance(&env);

        Ok(next)
    }

    pub fn repay(env: Env, borrower: Address, amount: i128) -> Result<i128, PoolError> {
        borrower.require_auth();
        if amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }

        let debt_key = DataKey::Borrowed(borrower.clone());
        let prev: i128 = env.storage().persistent().get(&debt_key).unwrap_or(0);
        if prev < amount {
            return Err(PoolError::InsufficientDebt);
        }

        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&borrower, env.current_contract_address(), &amount);

        let next = prev - amount;
        env.storage().persistent().set(&debt_key, &next);
        Self::bump_persistent(&env, &debt_key);

        let total: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalBorrowed)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalBorrowed, &total.saturating_sub(amount));
        Self::bump_instance(&env);

        Ok(next)
    }

    /// Strict withdrawal: fails if pool cash is less than `amount`.
    pub fn withdraw(env: Env, lender: Address, amount: i128) -> Result<i128, PoolError> {
        lender.require_auth();
        if amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }

        let dep_key = DataKey::Deposit(lender.clone());
        let dep: i128 = env.storage().persistent().get(&dep_key).unwrap_or(0);
        if dep < amount {
            return Err(PoolError::InsufficientDeposit);
        }

        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        let self_addr = env.current_contract_address();
        let cash = token_client.balance(&self_addr);
        if cash < amount {
            return Err(PoolError::InsufficientLiquidity);
        }

        env.storage().persistent().set(&dep_key, &(dep - amount));
        Self::bump_persistent(&env, &dep_key);

        let total: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalDeposits)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposits, &total.saturating_sub(amount));
        Self::bump_instance(&env);

        token_client.transfer(&self_addr, &lender, &amount);
        Ok(amount)
    }

    /// Partial-fill withdrawal: pays out `min(deposit, max_amount, pool_cash)` without reverting
    /// on partial liquidity. Demonstrates Postern's payout floor rolling back partial fills.
    pub fn withdraw_available(
        env: Env,
        lender: Address,
        max_amount: i128,
    ) -> Result<i128, PoolError> {
        lender.require_auth();
        if max_amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }

        let dep_key = DataKey::Deposit(lender.clone());
        let dep: i128 = env.storage().persistent().get(&dep_key).unwrap_or(0);
        if dep <= 0 {
            return Err(PoolError::InsufficientDeposit);
        }

        let token_addr = Self::read_token(&env);
        let token_client = token::Client::new(&env, &token_addr);
        let self_addr = env.current_contract_address();
        let cash = token_client.balance(&self_addr);

        let mut payout = max_amount;
        if dep < payout {
            payout = dep;
        }
        if cash < payout {
            payout = cash;
        }

        if payout > 0 {
            env.storage().persistent().set(&dep_key, &(dep - payout));
            Self::bump_persistent(&env, &dep_key);

            let total: i128 = env
                .storage()
                .instance()
                .get(&DataKey::TotalDeposits)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::TotalDeposits, &total.saturating_sub(payout));
            Self::bump_instance(&env);

            token_client.transfer(&self_addr, &lender, &payout);
        }

        Ok(payout)
    }

    /// Test-only loss accounting that charges one lender for a borrower's unpaid debt.
    pub fn write_off(
        env: Env,
        borrower: Address,
        lender: Address,
        amount: i128,
    ) -> Result<(), PoolError> {
        Self::read_admin(&env).require_auth();
        if amount <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        let debt_key = DataKey::Borrowed(borrower);
        let deposit_key = DataKey::Deposit(lender);
        let debt: i128 = env.storage().persistent().get(&debt_key).unwrap_or(0);
        let deposit: i128 = env.storage().persistent().get(&deposit_key).unwrap_or(0);
        if amount > debt {
            return Err(PoolError::InsufficientDebt);
        }
        if amount > deposit {
            return Err(PoolError::InsufficientDeposit);
        }
        let total_debt: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalBorrowed)
            .unwrap_or(0);
        let total_deposits: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalDeposits)
            .unwrap_or(0);
        env.storage().persistent().set(&debt_key, &(debt - amount));
        env.storage()
            .persistent()
            .set(&deposit_key, &(deposit - amount));
        env.storage()
            .instance()
            .set(&DataKey::TotalBorrowed, &(total_debt - amount));
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposits, &(total_deposits - amount));
        Self::bump_persistent(&env, &debt_key);
        Self::bump_persistent(&env, &deposit_key);
        Self::bump_instance(&env);
        Ok(())
    }

    /// Admin-only upgrade on the fixture (never present on Postern itself) to test code-hash pinning.
    #[allow(deprecated)]
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        let admin = Self::read_admin(&env);
        admin.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }
}
