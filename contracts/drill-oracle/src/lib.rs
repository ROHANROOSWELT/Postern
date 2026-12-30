#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol, Vec};

const HISTORY: u32 = 12;
const SEEDED: u64 = 4;
const PERIOD_SECONDS: u64 = 300;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Test-only price feed for the `#attack` poisoned-price drill. It holds no funds.
///
/// Implements the SEP-40 reads the danger trigger uses. Anyone may set the price, because the
/// visitor plays the attacker. The constructor seeds four earlier prices so that the drill does
/// not have to wait for real history. Never point a real pool at this contract.
#[contract]
pub struct DrillOracle;

#[contractimpl]
impl DrillOracle {
    pub fn __constructor(env: Env, price: i128) {
        let now = env.ledger().timestamp();
        let mut points: Vec<PriceData> = Vec::new(&env);
        for i in (1..=SEEDED).rev() {
            points.push_back(PriceData {
                price,
                timestamp: now.saturating_sub(i * PERIOD_SECONDS),
            });
        }
        points.push_back(PriceData {
            price,
            timestamp: now,
        });
        Self::store(&env, &points);
    }

    pub fn set_price(env: Env, price: i128) {
        let mut points = Self::load(&env);
        points.push_back(PriceData {
            price,
            timestamp: env.ledger().timestamp(),
        });
        while points.len() > HISTORY {
            points.pop_front();
        }
        Self::store(&env, &points);
    }

    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        Self::load(&env).last()
    }

    pub fn prices(env: Env, _asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let points = Self::load(&env);
        let start = points.len().saturating_sub(records);
        Some(points.slice(start..))
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }
}

impl DrillOracle {
    fn key(env: &Env) -> Symbol {
        Symbol::new(env, "prices")
    }

    fn load(env: &Env) -> Vec<PriceData> {
        env.storage()
            .instance()
            .get(&Self::key(env))
            .unwrap_or(Vec::new(env))
    }

    fn store(env: &Env, points: &Vec<PriceData>) {
        env.storage().instance().set(&Self::key(env), points);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    #[test]
    fn seeds_history_then_serves_the_poisoned_price() {
        let env = Env::default();
        env.ledger().set_timestamp(10_000);
        let client = DrillOracleClient::new(&env, &env.register(DrillOracle, (10_000_000i128,)));
        let asset = Asset::Stellar(Address::generate(&env));

        let before = client.prices(&asset, &12).unwrap();
        assert_eq!(before.len(), 5);
        assert_eq!(before.get(0).unwrap().timestamp, 10_000 - 4 * PERIOD_SECONDS);

        env.ledger().set_timestamp(10_005);
        client.set_price(&1_000_000_000);
        assert_eq!(
            client.lastprice(&asset),
            Some(PriceData {
                price: 1_000_000_000,
                timestamp: 10_005
            })
        );
        assert_eq!(client.prices(&asset, &2).unwrap().len(), 2);
    }

    #[test]
    fn keeps_a_bounded_history() {
        let env = Env::default();
        let client = DrillOracleClient::new(&env, &env.register(DrillOracle, (1i128,)));
        for price in 0..20i128 {
            client.set_price(&price);
        }
        let asset = Asset::Stellar(Address::generate(&env));
        assert_eq!(client.prices(&asset, &50).unwrap().len(), HISTORY);
    }
}
