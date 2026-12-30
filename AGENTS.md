# AGENTS.md — Postern

Short operating guide for agents and reviewers working in this repository.

## Project Summary

**Postern** is an immutable, adminless Soroban withdrawal wrapper for Stellar lenders.
A lender signs a single `SorobanAuthorizationEntry` offline binding:
- `token`: SEP-41 / SAC asset whose net balance delta for `signer` is enforced
- `min_gain`: positive payout floor (rolls back partial fills / haircuts atomically)
- `cash_below`: optional early-exit trigger (target token cash must be strictly `< cash_below`)
- `code`: exact 32-byte resolved Wasm hash of `target` (including Protocol 28+ CAP-85 external refs)
- `valid_until`: inclusive expiry ledger, bounded to `max_live_until_ledger`
- `ticket`: unique 32-byte single-use / durable-cancellation ticket scoped to `signer`

Any unrelated Stellar account can pay fees and submit the byte-identical signed authorization.
Postern holds no admin key, no upgrade path, no token custody, and no authority over any user or target pool.

## Hard Constraints

- **Testnet only**: never touch mainnet, personal files, global configuration, external registrations, or hackathon submission portals.
- **Zero secrets in repo or evidence**: use disposable generated Testnet identities only; never write `S...` secret keys into git or evidence JSON.
- **Fail closed**: never weaken security checks (auth, expiry, TTL-bounded durable cancellation, CAP-85 code hash verification, floor rollback, single-use ticket).
- **Pin dependencies & commit lockfiles**: keep `Cargo.lock` and `package-lock.json` committed with exact versions.

## Key Paths

- `contracts/postern`: immutable adminless wrapper (`exit`, `cancel`, `is_cancelled`, `is_used`)
- `contracts/lending-fixture`: controlled pool fixture (`deposit`, `borrow`, `repay`, `withdraw`, `withdraw_available`, `upgrade`)
- `contracts/test-token`: minimal SEP-41 test token (`PUSD`)
- `contracts/drill-oracle`: test-only price feed anyone can change, used by the `#attack` poisoned-price drill
- `src/sdk/`: TypeScript SDK (`buildExit`, `signExit`, `prepareExitTransaction`, `tryLand`, `cancelExit`, `resolveTargetWasmHash`, `inspectBundleOffline`)
- `src/adapters/`: offline authorization-tree adapters for Blend v2.1 (`blend.ts`), SEP-56 (`sep56.ts`), and LendingFixture (`fixture.ts`)
- `src/watcher/`: ledger-close polling watcher with safe retry and fee-payer protection; `triggers.ts` is the off-chain pool-danger trigger (`holdUntil: "pool-danger"`)
- `src/cli/`: `demo.ts` (`npm run demo`), `verify.ts` (`npm run verify`), `fixture.ts` (`npm run fixture`), `watch.ts` (`npm run watch`)
- `evidence/`: public Testnet demo evidence JSON (zero secrets)
- `docs/evidence/` & `scripts/verify-blend.mjs`: independent Blend v2.1 and retry XDR proofs

## Commands

```bash
# Build all Soroban contracts (requires Stellar CLI 30.1.0+ for soroban-sdk 30.1.0 spec shaking)
npm run build:contracts

# Run Rust contract unit tests (including CAP-85 ExternalRef, durable cancel, floor rollback, replay, early mode)
npm run test:contracts

# Typecheck and run offline TypeScript SDK + watcher unit tests
npm run build:ts && npm run test:ts

# Run offline XDR & Ed25519 cryptographic verifier on saved evidence (no RPC required)
npm run verify

# Replay the pool-danger trigger on the saved February 2026 YieldBlox records (no RPC required)
npm run replay:yieldblox

# Run full reproducible public Stellar Testnet RPC demo & refresh evidence/testnet-demo.json
npm run demo

# Manage controlled testnet fixture (deploy / redeploy / extend TTL / inspect status)
npm run fixture -- deploy
npm run fixture -- redeploy
npm run fixture -- ttl 500000
npm run fixture -- status

# Run ledger-close watcher against one or more signed exit bundle JSON files
npm run watch -- evidence/signed-exit-bundle.json --once
```
