# Postern · Azure Relayer Scalability Benchmark & Unit Economics

*Reproducible synthetic load benchmark at **100**, **1,000**, and **10,000** pending exit bundles (`scripts/benchmark/relayer-benchmark.ts` → `docs/evidence/relayer-benchmark.json`, using 20 real Ed25519-signed templates cloned across tickets to isolate filtering throughput), paired with **measured live Stellar Testnet** baselines.*

> [!IMPORTANT]
> **Synthetic Load vs. Live Testnet Distinction:**
> - **Synthetic Load Benchmark (Local Mock RPC):** Memory, CPU time, ledger-tick latency, and RPC-rate scaling for `100`, `1,000`, and `10,000` pending exit bundles were measured in-process against a local mock RPC stub (`Node v24.18.0`) exercising the in-memory filtering engine ([`src/server/relayer-engine.ts`](../src/server/relayer-engine.ts)). **Zero synthetic load was sent to public Stellar RPC endpoints.** Disk persistence (`exits.json`), HTTP handling, live RPC landing, and the hosted relayer's `250`-exit active cap (`MAX_WATCHING_EXITS = 250`) are excluded from this in-memory benchmark.
> - **Measured Live Execution (Azure VM + Stellar Testnet):** Idle poller RPC rate (`0 poller req/min`; `GET /health` queries latest ledger on demand) and real per-exit network fees (`0.0040087 XLM` Azure-relayed unmodified Blend V2 · `0.0061863 XLM` steady-state Blend V2 · `0.0036745 XLM` Azure-relayed fixture) were measured directly on live Stellar Testnet via our Vercel → Azure proxy (`https://postern-phi.vercel.app/api/relayer/health`).

---

## 1. Key Architectural Optimization: Per-`(Pool, Token)` Cash Deduplication

A naive watcher simulates every pending exit on every 5-second ledger close (`10,000` exits × `12` ledgers/min = **`120,012` RPC calls/min** — instant rate-limiting).

Postern's `runDeduplicatedLedgerTick()` groups active direct-pool bundles by unique `(target_pool, token)`, performs **1 `balance(target)` RPC read per unique pool/asset per ledger**, filters expired bundles locally (`0` RPC), and skips non-actionable direct-pool Wait/Early bundles in memory before ever simulating (Wait-mode SEP-56 yield vaults bypass the idle-cash skip):
- **Idle (0 watching bundles):** `0 poller RPC calls/min` (`GET /health` queries latest ledger on demand)
- **10,000 pending mock direct-pool fixture templates across 5 mock pools (illiquid wait):** **`72` logical balance reads/min** (`1 getLatestLedger` + `5` pool-cash reads per ledger × `12` ledgers/min; in live Soroban RPC where `readTokenBalance` calls `getAccount` + `simulateTransaction` per pair, that equals **`132` underlying RPC calls/min** — still **`-99.89%`** vs. `120,012` naive polling!)

---

## 2. Benchmark Results (`100` / `1,000` / `10,000` Pending Bundles)

Reproduce locally: `npx tsx scripts/benchmark/relayer-benchmark.ts`

| Pending Bundles (5 Pools) | Heap Used | RSS Memory | Illiquid Tick Latency | CPU Time / Tick | Dedup RPC / Min | Naive RPC / Min | RPC Reduction | Actionable Burst Dispatched |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **100** | 49.01 MB | 192.05 MB | **0.76 ms** | 2.19 ms | **72** | 1,212 | **-94.06%** | 20 exits in `0.16 ms` |
| **1,000** | 49.31 MB | 192.55 MB | **1.10 ms** | 1.23 ms | **72** | 12,012 | **-99.40%** | 200 exits in `0.95 ms` |
| **10,000** | **57.86 MB** | **194.68 MB** | **7.10 ms** | **6.55 ms** | **72** | 120,012 | **-99.94%** | 2,000 exits in `6.83 ms` |

*At `10,000` pending exits, the entire in-memory evaluation takes **`7.10 ms`** — just **`0.14%`** of Stellar's 5,000 ms ledger close window, adding only **`~8.8 MB`** of heap over 100 bundles.*

---

## 3. Failed Transaction Cost & Monthly Sponsorship Economics

| Metric | Measured / Projected Value | Source |
| :--- | :--- | :--- |
| **Preflight Rejection Cost** *(illiquid / trigger unmet / cancelled / expired)* | **`0 XLM`** | Preflight simulation fails before outer submission |
| **On-Chain Failure & Spend Caps** *(if pool liquidity races mid-block)* | Capped at `maxOnChainFailures = 3` per bundle + `maxResourceFeeStroops = 0.2 XLM` ceiling + `5 XLM/24h` hosted durable pre-send fee reservation (`0.21 XLM` reserved on disk before broadcast, reconciled to actual envelope fee on send or released on zero-send preflight rejection; `503` fail-closed on corrupt spend state) + serialized fee-payer queue | Enforced in both `PosternLedgerWatcher` (per-bundle caps) and hosted `relayer-http.ts` (per-bundle + durable aggregate budget) |
| **Measured Live Blend V2 Exit Fee (Azure Hosted Relayer)** | **`0.0040087 XLM`** (`40,087` stroops) on `CBXSEN44…` via Vercel → Azure proxy | Live Testnet Tx [`b469f6…5f4f`](https://stellar.expert/explorer/testnet/tx/b469f69e5677f929ddda38f3b82a0954a970f6f14072c775586293f4c6785f4f) |
| **Measured Live Blend V2 Exit Fee (Steady-State CLI)** | **`0.0061863 XLM`** (`61,863` stroops; excludes one-time TTL/footprint restores like `a0a357…` at `72.06 XLM`) | Live Testnet Tx [`e58503…8b4aa`](https://stellar.expert/explorer/testnet/tx/e58503306e408c2fc296969c1e9ed403864fb75241ca016ade54669c7d38b4aa) |
| **Measured Live Azure Relayer Fixture Exit Fee** | **`0.0036745 XLM`** (`36,745` stroops) | Live Testnet Tx [`133f2a…1f6ca`](https://stellar.expert/explorer/testnet/tx/133f2aded92738a32b2117a6ca6897dafe35d948670f28a9d093a4033811f6ca) |
| **1,000 Blend V2 Exits / Month *(Extrapolation)*** | `6.19 XLM` (~`$0.93` @ `$0.15/XLM`, extrapolating `e58503…`) + Azure B1s (`~$8–$10/mo` est.) | **~$10/mo est.** *(excludes TTL restores)* |
| **10,000 Blend V2 Exits / Month *(Extrapolation)*** | `61.86 XLM` (~`$9.28` @ `$0.15/XLM`, extrapolating `e58503…`) + Azure B2s (`~$30/mo` est.) | **~$40/mo est.** *(excludes TTL restores)* |

### Real-World Mainnet Bottlenecks (Honest Engineering Note)
In production Mainnet bursts where hundreds of exits become actionable simultaneously on the **same ledger**, throughput is bounded not by Node.js CPU (`6.8 ms`), but by **Stellar account sequence concurrency** and **Soroban RPC rate limits**. Production deployments scale horizontal submission by using a **pool of 5–10 funded relayer fee-payer accounts** (round-robin sequence numbers) backed by a dedicated Soroban RPC node.
