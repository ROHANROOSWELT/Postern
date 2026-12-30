# Postern

**Sign your Blend withdrawal once. If the pool gets into trouble while you're away, it is sent for you. You get at least the minimum you signed for, or nothing changes.**

Your deposit stays in your own Blend v2.1 position and keeps earning. No vault, no custody, no protocol fee. One small contract with no admin, live on Stellar Testnet.

**[Watch the 90-second demo](https://www.youtube.com/watch?v=lgJnw-qkfpQ)** · **[Poison a pool yourself, no wallet](https://postern-phi.vercel.app/#attack)** · [Live app](https://postern-phi.vercel.app) · [Judge guide](JUDGE.md) · [What we claim, and what we don't](CLAIMS.md)

[![CI](https://github.com/ROHANROOSWELT/Postern/actions/workflows/ci.yml/badge.svg)](https://github.com/ROHANROOSWELT/Postern/actions/workflows/ci.yml)
![network](https://img.shields.io/badge/network-mainnet%20data%20%2B%20testnet%20contracts-111111)
![wasm](https://img.shields.io/badge/wasm-byte--for--byte%20verified-111111)
![mutants](https://img.shields.io/badge/cargo--mutants-46%2F46%20killed%20(100%25)-1f6b35)
![tests](https://img.shields.io/badge/tests-33%20Rust%20(500%20proptest)%20%2B%2093%20TS-1f6b35)

*Built for **Stellar Hacks: Full Orbit** (December 2026).*

![A plain pre-signed exit pays 600 PUSD after bad debt; Postern refuses to pay less than 990](docs/evidence/postern-hero-comparison.png)

---

## The Problem

People who lend on Blend can lose money while they are asleep:

- **The cash runs out.** On 31 December 2026 (ledger 66,273,724), Blend refused to pay out one 13,040,508 USDC deposit in full, because borrowers held too much of the pool's cash. [Check any address live](https://postern-phi.vercel.app/#mainnet).
- **A price gets poisoned.** In February 2026 an attacker pushed one oracle price up about 100x and drained over $10 million from a Stellar lending pool. Lenders had almost 7 minutes to leave, if they were watching.
- **You get paid less without being asked.** After bad debt, Blend pays a smaller amount instead of refusing. A plain pre-signed withdrawal accepts that loss.

## How Postern Helps

1. **You sign once.** You choose the pool, the amount, the minimum you accept and an expiry date.
2. **A relayer watches.** It sends your exit if an oracle price jumps more than 25% from its recent median, or if the pool stops being Active.
3. **The contract checks everything.** If you would get less than your minimum, or if the pool's code has changed, the whole transaction is undone. You keep your deposit and your signed exit.

The watching happens off-chain, in our relayer or in your own (`npm run watch`). The contract does not check the trigger. Anyone holding your signed exit could send it early, but only to you and only above your minimum.

## Try It (No Wallet)

| Open | Do this | What you see |
| :--- | :--- | :--- |
| [`#attack`](https://postern-phi.vercel.app/#attack) | Click **Poison the Price** (~1 min) | Two lenders, one attack. The one with Postern gets out; the other is stuck |
| [`#attack`](https://postern-phi.vercel.app/#attack) | Click **Run Bad-Debt Haircut Drill** (~25 s) | A plain exit loses 400 of 1,000. Postern refuses and keeps the deposit |
| [`#embed`](https://postern-phi.vercel.app/#embed) | Supply 5 XLM and pick **Hold Until Pool Danger** | A real Blend v2.1 Testnet deposit, watched by our hosted relayer |
| [`#mainnet`](https://postern-phi.vercel.app/#mainnet) | Click **Try a large depositor** | Whether Blend would pay that whole deposit right now, from live Mainnet data |

The `#attack` page has two more drills: a pool code swap and a keeper earning a tip. All four use a test pool, because nobody can fake prices on the public one.

---

## Would It Have Been Fast Enough?

We replayed the real Mainnet records of the February attack on the YieldBlox pool:

| Time (UTC) | What happened on Mainnet |
| :--- | :--- |
| 00:10:21 | A thin trade sets the USTRY price about 100x too high |
| 00:15:22 | The pool's oracle publishes it ([`56466ad6…`](https://stellar.expert/explorer/public/tx/56466ad66cd5c49a251b9f1c7c0cf6b1b2f62d121b58ff856e2b43673b22be51)). **Postern's trigger fires here.** The pool still holds 1,470,546 USDC |
| 00:22:09 | The attacker's first borrow takes 1,000,196 USDC ([`ae721cac…`](https://stellar.expert/explorer/public/tx/ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff)) |

That is **6 minutes 47 seconds** of warning, with **0 false alarms** across 4,055 oracle updates in the 14 days before. Run it yourself, offline: `npm run replay:yieldblox`.

Postern did not exist then and no exit was sent. Pool cash is first come, first served, and an attack that fits inside one transaction gives no warning.

*Historical data only: YieldBlox was an older Blend pool. Postern uses only Blend v2.1, which runs the same pool code (`a41fc53d…`).*

### The same attack on real Blend v2.1 code

`stellar contract build && cargo test real_blend_v2_1` runs the attack against the unmodified Mainnet Blend v2.1 pool code, with February's prices:

| | With Postern | Without Postern |
| :--- | :--- | :--- |
| **Poisoned price** | Gets all 1,000 USDC back | Cannot withdraw after the attacker, with about $21 of collateral, borrows 950 USDC |
| **Bad debt** | Refuses; the deposit stays open | The withdrawal pays under 60 of 1,000 USDC and closes the deposit |

These run locally with a price feed and safety fund we control, and assume the exit lands before the attacker's loan.

---

## On-Chain Proof

**Immutable, Adminless Contract:** [`CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ`](https://stellar.expert/explorer/testnet/contract/CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ) (`9,698` bytes · SHA-256 `01c994d18d1ff779abb90e5bc584223c3b5afefc317fea469a0cfeec80a5e26f` · verified byte-for-byte via `bash scripts/verify-wasm.sh --onchain`).

`npm ci && npm run verify` checks every receipt below offline in a few seconds. Add `-- --live` to check them against the network.

| What it proves | What happened | Transactions |
| :--- | :--- | :--- |
| **A failed exit costs the lender nothing** | Relayer A fails at 500 PUSD, below the 1,000 minimum. After a repayment, a different relayer lands the **same signature, byte for byte**, and the lender gets 1,000 | [Refused](https://stellar.expert/explorer/testnet/tx/533b7d94b4b51e9516c314cf0d1b1e1b6d1f1f848fde6a7d0f28db9e027708a6) · [Paid](https://stellar.expert/explorer/testnet/tx/e01c6d092ea6151db3808cfe4bb28c7e841edac6a77082bba552a59ac30c1326) |
| **No silent loss after bad debt** | After a 400 PUSD write-off, a plain exit pays 600 and closes the position. Postern refuses anything below 990 | [Write-off](https://stellar.expert/explorer/testnet/tx/07e944a71b2c9a0f85f730ba361db9c4e220203975b0f0077d15471d9f3524e5) · [Plain loss](https://stellar.expert/explorer/testnet/tx/891a51351ed72f830fe4667021edda1dfa45f573f85133c39fc8c8e5f7aea9f6) |
| **Anyone can deliver, nobody can take** | An unrelated relayer lands the exit: 95 PUSD to the lender, 5 PUSD tip to the relayer, 0 left in Postern | [Receipt](https://stellar.expert/explorer/testnet/tx/2d4e508627b667b1aa3e22373a9a4162c2eefccedb957f0b14b655e7c0cbf18f) |
| **Works on unmodified Blend v2.1** | Exits from the official Testnet pool, two by unrelated relayers and one by our hosted relayer | [Exit 1](https://stellar.expert/explorer/testnet/tx/cf3b3220d21056d8b7764da48de711bb9063e1a4c02a7b94bbc852e2573c3b66) · [Exit 2](https://stellar.expert/explorer/testnet/tx/51a4c366b27645f9ec00ed516d25ae7cbc01fb1daa4168e16957d786593dc146) · [Hosted](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **Refuses changed code; can be cancelled; works with SEP-56 vaults** | A pool whose code was swapped is refused, `cancel()` is permanent, and an OpenZeppelin SEP-56 vault exit lands | [Code swap](https://stellar.expert/explorer/testnet/tx/55d2f9559c6b5186f6a0f747ef708d8d14ccdb553a7d9ae9500a093b94ad142b) · [Cancel](https://stellar.expert/explorer/testnet/tx/4ba73b88c253690a0bf80446d6e8d08a0d0c0a593a9d962eefd9475b600c166f) · [SEP-56](https://stellar.expert/explorer/testnet/tx/ddb2327cde09cfef0014de28f121c0f4e0536ed45b63651f76650dcb5bc236bd) |

![A relayer fails at 500 PUSD, the pool is repaid, and another relayer lands the same signature](docs/evidence/postern-fail-retry-flow.png)

---

## How Postern Compares

| | Plain pre-signed exit | Wrapper vault | **Postern** |
| :--- | :--- | :--- | :--- |
| Deposit stays in your own Blend position | Yes | No, you move it into a new contract | **Yes** |
| Guaranteed minimum payout | No | Vault-level only | **Yes, or everything is undone** |
| Refuses to run if the pool's code changed | No | No | **Yes (CAP-85), checked before the call** |
| Anyone can deliver it for a tip | No | Through vault fees | **Yes, tip optional, no protocol fee** |
| Works with smart accounts and passkeys | Yes | Needs integration | **Yes, tested with real `__check_auth`** |

Other entries in this hackathon also help lenders leave. These notes come from each project's own README, read on 31 December 2026.

| Project | How it works | What Postern does differently |
| :--- | :--- | :--- |
| [Earn Guard](https://github.com/Dydex/earnguard) | One signed exit, sent when utilization crosses the lender's line | Enforces a minimum payout, which Earn Guard's README says it doesn't have. Also reacts to oracle prices |
| [Fire Exit](https://github.com/Johnnn3/fire-exit) | One signed Blend exit, sent on an oracle price jump; published a YieldBlox replay with the same timeline | Adds a minimum payout, pinned pool code and a hosted relayer |
| [UEddy's Postern](https://github.com/UEddy/Postern) (same name, separate project) | A vault across five protocols with 27 on-chain exit rules and a fee on yield | Leaves the deposit where it is and takes no fee. Theirs covers more protocols and enforces its triggers on-chain |
| [Lever](https://github.com/leverwatch/lever) | One signed withdrawal, sent once new contract code is scheduled | Reacts to prices and pool status, and refuses if the pool's code changed |

---

## Who It Is For

| Who | What they get today | Where |
| :--- | :--- | :--- |
| **Blend lenders** | An exit that is ready before they need it, with a minimum payout | [`#embed`](https://postern-phi.vercel.app/#embed) |
| **Blend dashboards** | A React button that adds protected exits; about 0.0045 XLM per exit to sponsor | [`smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) |
| **Wallets and smart accounts** | Exits signed separately from the transaction, tested with a custom smart account | [`blend_mainnet_tests.rs`](contracts/postern/src/blend_mainnet_tests.rs) |
| **Relayers and AI agents** | A command-line watcher, a risk probe, and tips for landing exits | [`ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) · [benchmark](docs/relayer-benchmark.md) |
| **Treasuries using SEP-56 vaults** | The same protection for OpenZeppelin SEP-56 `withdraw` and `redeem` | [SDK v0.2.1](https://github.com/ROHANROOSWELT/Postern/releases/tag/v0.2.1) |

**How often does it matter?** Blend holds $94.93M, 51.9% of the money in Stellar DeFi. On 2 November 2026 its Fixed v2.1 pool fell to [53.88 USDC of cash](https://stellar.expert/explorer/public/tx/f76276173247c38b4da23862a45a92795697aec553ccd1ce0487797cb23f782b) and stayed there for 2 h 31 m, until [a top-up](https://stellar.expert/explorer/public/tx/20009374334f4d499eac4aa7555b98af10c5d1b247e833c1015f6b0ad4a8df91) let withdrawals through ([1](https://stellar.expert/explorer/public/tx/9ecc8c62e16798d4a4c2b0f7858867abc0b9593313299052c2ccbc34701bca71), [2](https://stellar.expert/explorer/public/tx/05dd1ec5b350654664781e09e290776b2e9b52d2704d67510eb5c1a48cd97de3), [3](https://stellar.expert/explorer/public/tx/cc70453d773ffc57e132c492e66f512cff1056ba95b8f3e82074916e696fce88)). Those three came from one borrower unwinding a position, and we saw no failed direct withdrawal in that window. Between October and December, EURC was at least 90% lent out in 14.3% of hours, in a small reserve of about $42k. Sources: [backtest](docs/backtest-report.md), [archive scan](docs/blend-demand.md), [market notes](docs/market-field-notes.md).

Nobody outside the project uses Postern yet. The SDK, button and adapters are ready for a first partner.

---

## For Judges

| Criterion | What to look at | Check it |
| :--- | :--- | :--- |
| **Working product (30)** | Four live attack drills, a real Blend v2.1 deposit flow and a hosted relayer | [`#attack`](https://postern-phi.vercel.app/#attack) · `npm ci && npm run verify -- --live` |
| **Innovation (25)** | Exits held until danger, with a minimum payout and pinned pool code. Uses CAP-85 code hashes, signatures that survive a failed call, and tips that need no custody | [`lib.rs`](contracts/postern/src/lib.rs) · `npm run replay:yieldblox` |
| **Market fit (25)** | Lenders in Stellar's largest lending protocol, with nothing to migrate | [`#mainnet`](https://postern-phi.vercel.app/#mainnet) |
| **Code quality (20)** | 33 Rust tests with 500 randomized cases, 93 TypeScript tests, 46 of 46 mutants killed, real Mainnet Blend v2.1 code in the tests, and a build that matches the chain byte for byte | [`CLAIMS.md`](CLAIMS.md) · commands below |

---

## Use the SDK

```ts
import {
  DEFAULT_EXIT_EXPIRY_LEDGERS,
  PosternClient,
  randomBytes32Hex,
} from "@postern/sdk";
import { buildBlendExit, discoverBlendV21Reserves } from "@postern/sdk/adapters";

const client = new PosternClient();
const [target] = await discoverBlendV21Reserves(client.server, lender.publicKey());
const ledger = await client.getLatestLedger();

const built = buildBlendExit({
  posternId: client.posternId,
  poolId: target!.poolId,
  signer: lender.publicKey(),
  asset: target!.assetId,
  amount: 100_000_000n,
  minGain: 98_000_000n,          // guaranteed net floor after tip
  relayerTip: 1_000_000n,        // optional permissionless keeper tip (0n => 0%-fee `exit`)
  code: target!.wasmHashHex,     // CAP-85 pinned pool WASM hash
  validUntil: ledger + DEFAULT_EXIT_EXPIRY_LEDGERS,
  ticket: randomBytes32Hex(),
});
const bundle = await client.signExit(built, lender);
const relayed = await client.submitToRelayer(bundle);
```

To hold an exit until the pool shows danger, send `{ ...bundle, holdUntil: "pool-danger" }`. This is newer than the v0.2.1 release, so build it from this repository. Send it only to a relayer that supports it: an older one ignores the field and sends the exit at once.

See [`packages/sdk/README.md`](packages/sdk/README.md) for installation & consumer audit notes, [`examples/smoothie-arm-exit-button.tsx`](examples/smoothie-arm-exit-button.tsx) for the Blend frontend button, and [`examples/ai-agent-risk-monitor.mjs`](examples/ai-agent-risk-monitor.mjs) for the risk probe.

---

## Run It

You need Node.js 22.12 or newer. No keys and no `.env` file.

```sh
git clone https://github.com/ROHANROOSWELT/Postern.git && cd Postern
npm ci
npm run dev   # http://localhost:5173
```

To build and test the contracts, also install Rust 1.96.1 with `wasm32v1-none` (pinned in `rust-toolchain.toml`) and `stellar-cli 30.1.0`.

| Command | What it checks |
| :--- | :--- |
| `npm run verify` | Every saved receipt, offline: transaction hashes, signatures and results |
| `npm run verify -- --live` | The deployed contract's code and 6/6 key transactions on the network |
| `npm run replay:yieldblox` | The danger trigger on 14 days of real oracle prices |
| `npm run build:ts && npm run test:ts && npm run build` | Strict types, 93 tests and the production web build |
| `stellar contract build && cargo test --workspace` | 33 Rust tests. Run the build first: the tests load the built contracts |
| `cargo clippy --workspace --all-targets -- -D warnings` | No lint warnings (after the build) |
| `bash scripts/verify-wasm.sh --onchain` | Your build is byte-for-byte the deployed contract (after the build) |
| `cargo mutants -p postern` | 46 of 46 deliberate bugs are caught (after the build) |
| `npm run demo && npm run blend:smoke` | Deploys fresh Testnet contracts and runs the full flow again |

Optional settings: `STELLAR_RPC_URL` (Testnet RPC), `VITE_RELAYER_URL` (relayer for the web app), `RELAYER_SECRET` (your own Testnet relayer key for `npm run watch`; a disposable one is created if you leave it out).

---

## Limits

- **Testnet only and not audited.** It needs an outside audit before it holds real money.
- **It cannot create cash.** If a pool is already empty, the exit waits and is tried again until it expires.
- **The trigger is off-chain.** If no relayer is watching, nothing is sent.
- **It cannot beat an attack that fits inside one transaction.**

More: [security model](docs/security-model.md) · [every claim with its proof and limits](CLAIMS.md) · [live evidence](docs/live-evidence.md) · [judge guide](JUDGE.md)
