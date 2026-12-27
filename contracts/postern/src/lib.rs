#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Executable, IntoVal, Symbol, Val, Vec,
};

/// Signed exit terms bound into the signer's Soroban authorization.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExitTerms {
    /// SEP-41 / SAC token whose signer balance delta is enforced.
    pub token: Address,
    /// Minimum positive net token gain required for the signer.
    pub min_gain: i128,
    /// Optional early-exit gate: target's token balance must be strictly below this value.
    pub cash_below: Option<i128>,
    /// Exact resolved 32-byte Wasm hash required for `target` (including CAP-85 external refs).
    pub code: BytesN<32>,
    /// Final ledger sequence (inclusive) on which this signed exit may execute.
    pub valid_until: u32,
    /// Unique 32-byte cancellation / single-use ticket scoped to `signer`.
    pub ticket: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Ticket(Address, BytesN<32>),
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TicketState {
    Cancelled = 1,
    Used = 2,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PosternError {
    InvalidTerms = 1,
    Expired = 2,
    ExpiryExceedsMaxTtl = 3,
    TicketCancelled = 4,
    TicketAlreadyUsed = 5,
    InvalidTargetExecutable = 6,
    CodeHashMismatch = 7,
    CashNotBelowThreshold = 8,
    BalanceOverflow = 9,
    GainBelowFloor = 10,
}

#[contractevent(topics = ["postern", "exit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExitReceipt {
    #[topic]
    pub signer: Address,
    #[topic]
    pub target: Address,
    pub func: Symbol,
    pub token: Address,
    pub min_gain: i128,
    pub valid_until: u32,
    pub before_balance: i128,
    pub after_balance: i128,
    pub gain: i128,
    pub target_cash_before: Option<i128>,
    pub code: BytesN<32>,
    pub ticket: BytesN<32>,
    pub ledger: u32,
}

#[contractevent(topics = ["postern", "cancel"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CancelReceipt {
    #[topic]
    pub signer: Address,
    pub ticket: BytesN<32>,
    pub ledger: u32,
}

#[contractevent(topics = ["postern", "tip"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TipReceipt {
    #[topic]
    pub signer: Address,
    #[topic]
    pub relayer: Address,
    pub token: Address,
    pub relayer_tip: i128,
    pub ticket: BytesN<32>,
    pub ledger: u32,
}

/// Immutable, adminless Soroban withdrawal wrapper.
///
/// Postern holds no admin key, no upgrade path, no token custody, and no authority
/// over any user or target protocol. Every check fails closed.
#[contract]
pub struct Postern;

impl Postern {
    fn verify_target_code(target: &Address, expected: &BytesN<32>) -> Result<(), PosternError> {
        match target.executable() {
            Some(Executable::Wasm(actual)) => {
                if &actual != expected {
                    return Err(PosternError::CodeHashMismatch);
                }
                Ok(())
            }
            _ => Err(PosternError::InvalidTargetExecutable),
        }
    }

    fn extend_instance_if_possible(env: &Env) {
        let max_ttl = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max_ttl, max_ttl);
    }

    fn extend_persistent_to(env: &Env, key: &DataKey, desired_ttl: u32) {
        let max_ttl = env.storage().max_ttl();
        let extend_to = desired_ttl.min(max_ttl);
        env.storage()
            .persistent()
            .extend_ttl(key, extend_to, extend_to);
    }

    fn execute_exit(
        env: &Env,
        signer: Address,
        target: Address,
        func: Symbol,
        args: Vec<Val>,
        terms: ExitTerms,
        tip_spec: Option<(i128, Address)>,
    ) -> Result<i128, PosternError> {
        // Fail closed on malformed addresses or non-positive thresholds.
        let self_addr = env.current_contract_address();
        if signer == self_addr
            || target == self_addr
            || terms.token == self_addr
            || signer == target
        {
            return Err(PosternError::InvalidTerms);
        }
        if terms.min_gain <= 0 {
            return Err(PosternError::InvalidTerms);
        }
        if let Some(cash_below) = terms.cash_below {
            if cash_below <= 0 {
                return Err(PosternError::InvalidTerms);
            }
        }
        if let Some((tip, ref fee_to)) = tip_spec {
            if tip <= 0
                || fee_to == &self_addr
                || fee_to == &target
                || fee_to == &signer
            {
                return Err(PosternError::InvalidTerms);
            }
            terms
                .min_gain
                .checked_add(tip)
                .ok_or(PosternError::BalanceOverflow)?;
        }

        // Enforce expiry and ensure valid_until fits within the supported signature / TTL lifetime.
        let ledger = env.ledger().sequence();
        if ledger > terms.valid_until {
            return Err(PosternError::Expired);
        }
        let max_live_until = env.ledger().max_live_until_ledger();
        if terms.valid_until > max_live_until {
            return Err(PosternError::ExpiryExceedsMaxTtl);
        }

        // Enforce durable cancellation and single-use ticket consumption.
        let key = DataKey::Ticket(signer.clone(), terms.ticket.clone());
        match env.storage().persistent().get::<DataKey, TicketState>(&key) {
            Some(TicketState::Cancelled) => return Err(PosternError::TicketCancelled),
            Some(TicketState::Used) => return Err(PosternError::TicketAlreadyUsed),
            None => {}
        }

        // Fail fast on target executable hash mismatch (resolves CAP-85 ExternalRef via SDK 30).
        Self::verify_target_code(&target, &terms.code)?;

        // Read token balances prior to external target invocation.
        let token_client = token::Client::new(env, &terms.token);
        let target_cash_before = if let Some(cash_below) = terms.cash_below {
            let cash = token_client.balance(&target);
            if cash >= cash_below {
                return Err(PosternError::CashNotBelowThreshold);
            }
            Some(cash)
        } else {
            None
        };
        let before_balance = token_client.balance(&signer);

        // Checks-Effects-Interactions: mark ticket Used before invoking target so reentrancy
        // cannot reuse the ticket. Any error below reverts this write atomically.
        env.storage().persistent().set(&key, &TicketState::Used);
        let remaining_ttl = terms.valid_until.saturating_sub(ledger);
        Self::extend_persistent_to(env, &key, remaining_ttl);
        Self::extend_instance_if_possible(env);

        // Re-verify target executable hash immediately before invocation so no external call
        // (including token.balance) occurred between the code check and target execution.
        Self::verify_target_code(&target, &terms.code)?;

        // Invoke target withdrawal.
        let _res: Val = env.invoke_contract(&target, &func, args);

        // Optional permissionless zero-custody relayer tip:
        // Signer pre-authorizes a fixed `token.transfer(signer, self_addr, tip)` independent of
        // which relayer lands the tx, and Postern immediately forwards `tip` to `fee_to` in the
        // same atomic transaction so end-of-tx contract custody remains strictly 0.
        if let Some((tip, ref fee_to)) = tip_spec {
            token_client.transfer(&signer, &self_addr, &tip);
            token_client.transfer(&self_addr, fee_to, &tip);
        }

        // Enforce signer net asset payout floor (strictly after any relayer tip).
        let after_balance = token_client.balance(&signer);
        let gain = after_balance
            .checked_sub(before_balance)
            .ok_or(PosternError::BalanceOverflow)?;
        if gain < terms.min_gain {
            return Err(PosternError::GainBelowFloor);
        }

        // Emit structured receipt event (includes min_gain and valid_until for direct verification).
        if let Some((tip, fee_to)) = tip_spec {
            TipReceipt {
                signer: signer.clone(),
                relayer: fee_to,
                token: terms.token.clone(),
                relayer_tip: tip,
                ticket: terms.ticket.clone(),
                ledger,
            }
            .publish(env);
        }

        ExitReceipt {
            signer,
            target,
            func,
            token: terms.token,
            min_gain: terms.min_gain,
            valid_until: terms.valid_until,
            before_balance,
            after_balance,
            gain,
            target_cash_before,
            code: terms.code,
            ticket: terms.ticket,
            ledger,
        }
        .publish(env);

        Ok(gain)
    }
}

#[contractimpl]
impl Postern {
    /// Execute a pre-signed withdrawal on `target` subject to all signed `terms` (0% fee).
    ///
    /// Any fee payer / source account may submit a transaction carrying `signer`'s
    /// Soroban authorization entry for this invocation tree.
    pub fn exit(
        env: Env,
        signer: Address,
        target: Address,
        func: Symbol,
        args: Vec<Val>,
        terms: ExitTerms,
    ) -> Result<i128, PosternError> {
        // Bind signer, target, func, args, and terms into signer's Soroban auth entry.
        signer.require_auth();
        Self::execute_exit(&env, signer, target, func, args, terms, None)
    }

    /// Execute a pre-signed withdrawal with a permissionless, zero-custody `relayer_tip`.
    ///
    /// Uses `require_auth_for_args` to bind `(signer, target, func, args, terms, relayer_tip)`
    /// while leaving `relayer` unbound so any third-party keeper can land the exit and receive
    /// `relayer_tip` atomically while the signer still receives strictly `>= terms.min_gain` net.
    #[allow(clippy::too_many_arguments)]
    pub fn exit_with_tip(
        env: Env,
        signer: Address,
        target: Address,
        func: Symbol,
        args: Vec<Val>,
        terms: ExitTerms,
        relayer_tip: i128,
        relayer: Address,
    ) -> Result<i128, PosternError> {
        signer.require_auth_for_args(
            (&signer, &target, &func, &args, &terms, relayer_tip).into_val(&env),
        );
        Self::execute_exit(
            &env,
            signer,
            target,
            func,
            args,
            terms,
            Some((relayer_tip, relayer)),
        )
    }

    /// Durably cancel `ticket` for `signer` across the full supported signature lifetime.
    pub fn cancel(env: Env, signer: Address, ticket: BytesN<32>) -> Result<(), PosternError> {
        signer.require_auth();

        if signer == env.current_contract_address() {
            return Err(PosternError::InvalidTerms);
        }

        let key = DataKey::Ticket(signer.clone(), ticket.clone());
        match env.storage().persistent().get::<DataKey, TicketState>(&key) {
            Some(TicketState::Used) => return Err(PosternError::TicketAlreadyUsed),
            Some(TicketState::Cancelled) => {
                // Idempotent refresh of TTL to full max_ttl.
                let max_ttl = env.storage().max_ttl();
                Self::extend_persistent_to(&env, &key, max_ttl);
                Self::extend_instance_if_possible(&env);
                return Ok(());
            }
            None => {}
        }

        env.storage()
            .persistent()
            .set(&key, &TicketState::Cancelled);
        let max_ttl = env.storage().max_ttl();
        Self::extend_persistent_to(&env, &key, max_ttl);
        Self::extend_instance_if_possible(&env);

        CancelReceipt {
            signer,
            ticket,
            ledger: env.ledger().sequence(),
        }
        .publish(&env);

        Ok(())
    }

    /// Returns true if `(signer, ticket)` has been cancelled.
    pub fn is_cancelled(env: Env, signer: Address, ticket: BytesN<32>) -> bool {
        let key = DataKey::Ticket(signer, ticket);
        matches!(
            env.storage().persistent().get::<DataKey, TicketState>(&key),
            Some(TicketState::Cancelled)
        )
    }

    /// Returns true if `(signer, ticket)` has already been consumed by a successful exit.
    pub fn is_used(env: Env, signer: Address, ticket: BytesN<32>) -> bool {
        let key = DataKey::Ticket(signer, ticket);
        matches!(
            env.storage().persistent().get::<DataKey, TicketState>(&key),
            Some(TicketState::Used)
        )
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod proptests;
#[cfg(test)]
mod blend_mainnet_tests;
