# Postern · Historical Blend v2.1 Exit Backtesting Report

*Reproducible Stellar Mainnet reserve analysis & simulated Postern Wait / Early exit backtest across **5,487 observed hourly reserve readings** (`1,829` per asset across `USDC`, `EURC`, `XLM`, spanning Oct 9 17:00 – Dec 24 23:00 UTC with `2` missing hours per asset).*

> [!IMPORTANT]
> **Strict Separation of Observed Facts vs. Simulated Outcomes:**
> - **Observed Mainnet Facts** come directly from the public Lendwise Stellar Mainnet GraphQL indexer (`scripts/market/fetch-blend-reserves-hourly.py`, where hourly `available_cash` is derived as proxy `max(supply_assets - borrow_assets, 0)`, not direct `token.balance(pool)`) and our 4,320-ledger AWS Stellar Archive scan (`docs/blend-demand.md`).
> - **Simulated Postern Outcomes** (fill rates, wait times, Early-mode escape rates, competing-withdrawal stress, and bad-debt floor outcomes) are **hypothetical backtests** over those historical proxy-cash series (`scripts/market/backtest-blend.py`). They do **not** represent live Mainnet Postern executions.

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](evidence/blend-backtest-summary.png)

---

## 1. Observed Stellar Mainnet Reserve Data (Facts Only)

Dataset files:
- [`docs/evidence/blend-v2.11-usdc-hourly-full.csv`](evidence/blend-v2.11-usdc-hourly-full.csv) (`1,829` hours)
- [`docs/evidence/blend-v2.11-eurc-hourly-full.csv`](evidence/blend-v2.11-eurc-hourly-full.csv) (`1,829` hours)
- [`docs/evidence/blend-v2.11-xlm-hourly-full.csv`](evidence/blend-v2.11-xlm-hourly-full.csv) (`1,829` hours)
- Full structured output: [`docs/evidence/blend-backtest-results.json`](evidence/blend-backtest-results.json)

| Blend Fixed v2.1 Reserve | Observed Hours | Supply Range (Native Units) | Min Observed Cash | Peak Utilization | Hours `>= 90%` | Hours `>= 95%` | Hours `>= 99%` | Distinct `>= 95%` Episodes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **USDC** | 1,829 | 30,954 – 26,877,263 | **0.00 USDC** | **100.00%** | **216 h** *(11.8%)* | **43 h** *(2.4%)* | **9 h** | **7** |
| **EURC** | 1,829 | 12,712 – 80,164 | **1,773.87 EURC** | **95.70%** | **262 h** *(14.3%)* | **1 h** | 0 h | **1** |
| **XLM** *(control)* | 1,829 | 140,616 – 700,699,019 | 136,136.23 XLM | 63.26% | 0 h | 0 h | 0 h | 0 |

**Sub-hour archive cross-check (Observed Mainnet Fact):** Decoding 4,320 consecutive Stellar ledgers on November 2 (`65264124–65268443`) confirmed Fixed v2.1 USDC held **`53.8808176 USDC` for 2 hours 31 minutes 45 seconds** ([ledger sequence](evidence/blend-fixed-v21-usdc-ledger-sequence.json)).

**Key Empirical Finding & Supply Regime Shift:** Liquidity crunches were concentrated in **stablecoin lending reserves (`USDC` and `EURC`)**, which spent **11.8%–14.3% of observed readings above 90% utilization**, whereas the `XLM` reserve remained liquid (`<= 63.26%`) throughout the observed span. **Important regime note:** All `7` Fixed v2.1 USDC `>=95%` crunch episodes (`43` readings, including `8` readings on **Dec 3**) occurred between **Oct 9 and Dec 3** when gross supply was `$41.4k–$77.6k`. On Dec 11 (`05:00 UTC`), gross reserve supply jumped from `$116.4k` to `$5.02M–$26.88M` (`331/336` hours `>=$5M`; DefiLlama net unborrowed TVL was `$1.49M` on Dec 24; gross supply and unborrowed TVL are distinct metrics), with **`0` of `336`** USDC readings `>=95%` from Dec 11 onward.

---

## 2. Simulated Postern Wait-Mode Exits (`cash_below = None`)

At every historical hour `t` where an ordinary immediate withdrawal was **blocked** (`available_cash[t] < amount` and `supply[t] >= 2 * amount`), we simulate arming a Wait-mode exit across expiry windows (`1h` / `~720` ledgers, `6h` / `~4,320` ledgers, `24h` / `~17,280` ledgers) under:
- **Baseline:** `0%` rival capture, `0h` bucket lag.
- **50% Rival Capture:** Competing lenders are modeled as consuming **50%** of all newly freed liquidity before Postern's relayer lands.
- **+1h Relayer Lag:** Liquidity must persist into the delayed confirmation bucket.

> **Important Statistical Note:** Because every blocked hour `t` starts a new rolling `1h`/`6h`/`24h` simulation window, **hourly starts overlap and are not independent events** (e.g., `16` USDC `$1k` starts form `5` contiguous blocked runs; `9` EURC `2k` starts form `2` runs; `472` EURC `5k` starts form `2` runs). Sample size `n` (blocked start hours) is shown beside every fill rate below, and median wait times are conditional on filled exits.

### Fixed v2.1 USDC — Simulated Wait-Mode Results

| Withdrawal Size | Expiry Window | Blocked Starts (`n`) | Baseline Fill Rate | 50% Rival Drain Fill Rate | Baseline Median Wait | Baseline p90 Wait | Expired (Baseline) |
| ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **$1,000 USDC** | 1 h (`~720` ledgers) | 16 | 31.25% (`n=16`) | 25.00% (`n=16`) | 1.0 h | 1.0 h | 11 |
| **$1,000 USDC** | 6 h (`~4,320` ledgers) | 16 | **93.75%** (`n=16`) | **87.50%** (`n=16`) | **2.0 h** | 5.0 h | 1 |
| **$1,000 USDC** | 24 h (`~17,280` ledgers) | 16 | **100.00%** (`n=16`) | **100.00%** (`n=16`) | **2.5 h** | 5.0 h | 0 |
| **$5,000 USDC** | 1 h | 345 | 3.48% (`n=345`) | 2.61% (`n=345`) | 1.0 h | 1.0 h | 333 |
| **$5,000 USDC** | 6 h | 345 | 18.26% (`n=345`) | 8.99% (`n=345`) | 3.0 h | 6.0 h | 282 |
| **$5,000 USDC** | 24 h | 345 | **52.17%** (`n=345`) | **30.72%** (`n=345`) | **10.0 h** | 21.0 h | 165 |
| **$25,000 USDC** | 6 h | 355 | 12.11% (`n=355`) | 9.86% (`n=355`) | 3.0 h | 6.0 h | 312 |
| **$25,000 USDC** | 24 h | 355 | **36.34%** (`n=355`) | **34.37%** (`n=355`) | **11.0 h** | 21.0 h | 226 |
| **$100,000 USDC** | 24 h | 28 | **0.00%** (`n=28`) | **0.00%** (`n=28`) | — | — | 28 |

### Fixed v2.1 EURC — Simulated Wait-Mode Results

| Withdrawal Size | Expiry Window | Blocked Starts (`n`) | Baseline Fill Rate | 50% Rival Drain Fill Rate | Baseline Median Wait | Expired (Baseline) |
| ---: | :---: | ---: | ---: | ---: | ---: | ---: |
| **2,000 EURC** | 6 h | 9 | **77.78%** (`n=9`) | **77.78%** (`n=9`) | **3.0 h** | 2 |
| **2,000 EURC** | 24 h | 9 | **100.00%** (`n=9`) | **100.00%** (`n=9`) | **4.0 h** | 0 |
| **5,000 EURC** | 24 h | 472 | **10.17%** (`n=472`) | 9.53% (`n=472`) | 12.5 h | 424 |
| **10,000 EURC** | 24 h | 814 | **8.60%** (`n=814`) | 2.70% (`n=814`) | 13.0 h | 744 |

*Note on `+1h` Relayer Lag (requiring restored cash to persist into the `j+1` confirmation bucket within the expiry window):* Under `+1h` persistence lag, `24h` fill rates stayed `100.00%` for `$1k USDC` (`n=16`, `6h` dropped `93.75% → 87.50%`) and `2k EURC` (`n=9`, `6h` dropped `77.78% → 66.67%`), while larger sizes declined: `$5k USDC` `24h` `52.17% → 50.43%` (`n=345`), `$25k USDC` `24h` `36.34% → 27.61%` (`n=355`), `5k EURC` `24h` `10.17% → 9.75%` (`n=472`), and `10k EURC` `24h` `8.60% → 8.23%` (`n=814`). Full numbers are in [`docs/evidence/blend-backtest-results.json`](evidence/blend-backtest-results.json).

---

## 2b. Measured Advantage Over Explicit Manual Retry Schedules (24h Window)

To quantify Postern Wait mode's concrete advantage over manually refreshing a Blend dashboard, we compare **Postern Wait (24/7 automatic)** against three explicit human checking schedules on the exact same historical blocked periods:
- **Manual 2h + Sleep:** checks every 2h while awake, asleep `23:00–06:59 UTC` (8h/day).
- **Manual 4h + Sleep:** checks every 4h while awake, asleep `23:00–06:59 UTC` (8h/day).
- **Manual 8h Fixed:** checks once every 8h (`8h`, `16h`, `24h`).

**Evidence Units (Strictly Separated):**
1. **Rolling hourly starts (`n`):** Every blocked hour starts a new 24h window (overlapping; useful for sensitivity, NOT independent events).
2. **Distinct blocked-run onsets (`k`):** First hour of each contiguous blocked run. Note that three pairs of `$5k USDC` blocked runs start `12`, `12`, and `15` hours apart, so their 24h outcome windows still overlap.
3. **Strictly non-overlapping 24h episodes (`m`):** After evaluating a blocked start at hour `i`, the cursor skips strictly past `i + 24h` so **zero 24h outcome windows ever overlap** and each liquidity arrival is counted at most once.

Remember two key caveats upfront: (1) on Nov 2, the clearest archived `3,730 USDC` withdrawal sequence was one position replenishing its own liquidity ([`blend-demand.md`](blend-demand.md)), and (2) after Dec 11 (`336` hours through Dec 24), gross USDC supply scaled up to `$116.4k–$26.88M` with **`0` crunches (`>=95%`)** (see Section 2c side-by-side split below).

| Reserve & Size (Rival Stress) | Schedule | Rolling Starts Filled (`n`) | Blocked-Run Onsets (`k`) | **Strictly Non-Overlapping 24h (`m`, `>24h` gap)** | Non-Overlapping Median Wait | **Non-Overlapping Missed** *(Rolling Missed)* |
| :--- | :--- | ---: | ---: | ---: | :---: | ---: |
| **USDC $1,000** *(0% rival)* | **Postern Wait (24/7)** | 100.0% (`16/16`) | 5/5 | **5/5** (`100.0%`) | **2.0 h** | **0** *(0)* |
| **USDC $1,000** *(0% rival)* | Manual 2h + 8h sleep | 100.0% (`16/16`) | 5/5 | 5/5 (`100.0%`) | 6.0 h | **0** *(0)* |
| **USDC $1,000** *(0% rival)* | Manual 4h + 8h sleep | 100.0% (`16/16`) | 5/5 | 5/5 (`100.0%`) | 8.0 h | **0** *(0)* |
| **USDC $1,000** *(0% rival)* | Manual every 8h | 100.0% (`16/16`) | 5/5 | 5/5 (`100.0%`) | 8.0 h | **0** *(0)* |
| **USDC $5,000** *(0% rival)* | **Postern Wait (24/7)** | 52.17% (`180/345`) | 6/12 | **10/20** (`50.00%`) | **6.0 h** | **0** *(0)* |
| **USDC $5,000** *(0% rival)* | Manual 4h + 8h sleep | 49.86% (`172/345`) | 5/12 | 9/20 (`45.00%`) | 8.0 h | **1** *(8)* |
| **USDC $5,000** *(50% rival)* | **Postern Wait (24/7)** | 30.72% (`106/345`) | 5/12 | **7/20** (`35.00%`) | 9.0 h | **0** *(0)* |
| **USDC $5,000** *(50% rival)* | Manual 4h + 8h sleep | 26.96% (`93/345`) | 4/12 | 6/20 (`30.00%`) | 10.0 h | **1** *(13)* |
| **USDC $25,000** *(0% rival)* | **Postern Wait (24/7)** | 36.34% (`129/355`) | 4/9 | **7/18** (`38.89%`) | **11.0 h** | **0** *(0)* |
| **USDC $25,000** *(0% rival)* | Manual 4h + 8h sleep | 28.17% (`100/355`) | 3/9 | 5/18 (`27.78%`) | 16.0 h | **2** *(29)* |
| **USDC $25,000** *(50% rival)* | **Postern Wait (24/7)** | 34.37% (`122/355`) | 3/9 | **6/18** (`33.33%`) | **12.5 h** | **0** *(0)* |
| **USDC $25,000** *(50% rival)* | Manual 4h + 8h sleep | 26.48% (`94/355`) | 2/9 | 4/18 (`22.22%`) | 16.0 h | **2** *(28)* |
| **USDC $100,000** *(0% rival)* | **Postern Wait / Manual** | 0.00% (`0/28`) | 0/1 | **0/2** (`0.00%`) | — | **0** *(0)* |
| **EURC 2,000** *(0% rival)* | **Postern Wait (24/7)** | 100.0% (`9/9`) | 2/2 | **2/2** (`100.0%`) | **4.5 h** | **0** *(0)* |
| **EURC 2,000** *(0% rival)* | Manual 4h + 8h sleep | 100.0% (`9/9`) | 2/2 | 2/2 (`100.0%`) | 6.0 h | **0** *(0)* |
| **EURC 5,000** *(0% rival)* | **Postern Wait (24/7)** | 10.17% (`48/472`) | 0/2 | 2/20 (`10.00%`) | 11.0 h | **0** *(0)* |
| **EURC 5,000** *(0% rival)* | Manual 4h + 8h sleep | 6.78% (`32/472`) | 0/2 | 2/20 (`10.00%`) | 12.0 h | **0** *(16)* |
| **EURC 10,000** *(0% rival)* | **Postern Wait (24/7)** | 8.60% (`70/814`) | 0/5 | 3/35 (`8.57%`) | 12.0 h | **0** *(0)* |
| **EURC 10,000** *(0% rival)* | Manual 4h + 8h sleep | 6.27% (`51/814`) | 0/5 | 3/35 (`8.57%`) | 16.0 h | **0** *(19)* |

---

## 2c. Pre-Dec 11 vs. Post-Dec 11 Supply-Shift Split (Side by Side)

To make clear how much of the modeled advantage occurred before versus after Blend Fixed v2.1 USDC scaled up on **Dec 11, 2026 (`00:00 UTC`)**, we split the series cleanly at that boundary (`0%` rival baseline):

| Reserve & Regime | Observed Hours | Gross Supply Range | Hours `>= 90%` / `>= 95%` | Peak Util | Modeled Wait vs. Manual 4h+Sleep *(Strictly Non-Overlapping 24h `m`)* |
| :--- | ---: | ---: | :---: | ---: | :--- |
| **USDC · Pre-Dec 11** *(Oct 9 – Dec 10)* | 1,493 | `$31.0k – $204.9k` | **215 h / 43 h** | **100.0%** | `$1k`: `5/5` (`2.0h` vs `8.0h`); `$5k`: `10/20` vs `9/20` (`1` unique missed); `$25k`: `6/17` vs `4/17` (`2` unique missed); `$100k`: `0/2` |
| **USDC · Post-Dec 11** *(Dec 11 – Dec 24)* | 336 | `$116.4k – $26.88M` | **1 h / 0 h** | **90.05%** | `$1k`, `$5k`, `$100k`: `0` blocked hours; `$25k`: **`1/1` non-ov (`5` blocked hrs), filled `5.0h` vs `8.0h` manual (`0` missed)** |
| **EURC · Pre-Dec 11** *(Oct 9 – Dec 10)* | 1,493 | `12.7k – 80.2k` | **262 h / 1 h** | **95.70%** | `2k`: `2/2` (`4.5h` vs `6.0h`); `5k`: `2/20` (`11.0h` vs `12.0h`); `10k`: `2/24` (`12.0h` vs `19.0h`, `0` missed) |
| **EURC · Post-Dec 11** *(Dec 11 – Dec 24)* | 336 | `45.0k – 49.0k` | **0 h / 0 h** | **86.10%** | `2k` & `5k`: `0` blocked hours; `10k`: **`1/11` non-ov (`9.0h` vs `12.0h` manual, `0` missed)** |
| **XLM · Pre / Post Dec 11** *(control)* | 1,493 / 336 | `141k–143M` / `143M–701M` | **0 h / 0 h** | 63.3% / 0.24% | `0` blocked hours in both regimes |

**What this shows honestly:**
- Almost all crunch activity (`43/43` USDC `>=95%` hours, `1/1` EURC `>=95%` hour, and `5/5` `$1k` / `20/20` `$5k` strictly non-overlapping episodes) occurred **pre-Dec 11** when Fixed v2.1 USDC was small (`$31k–$205k`). **Post-Dec 11** (`336` hours), USDC had only `1` non-overlapping `$25k` blocked episode (`5.0h` Postern vs `8.0h` manual), and EURC had `1/11` `10k` non-overlapping fills (`9.0h` vs `12.0h` manual).
- On strictly non-overlapping 24h windows (`m`, zero shared hours across windows), `$1k USDC` (`5/5`) and `2k EURC` (`2/2`) are purely **time-to-exit and hands-free wins** (`2.0h` vs `6–8h`), while `$5k`–`$25k USDC` saw **`1`–`2` unique non-overlapping episodes missed** by Manual 4h+sleep (`1` at `$5k` under both `0%` and `50%` rival capture; `2` at `$25k`). Postern Wait mode is therefore best framed as **episodic crunch insurance + bad-debt floor protection**, not continuous daily illiquidity arbitrage.

---

## 3. Simulated Postern Early-Mode Exits (`cash_below` Zero-Lookahead 24h Simulation)

Unlike utilization triggers, the deployed `contracts/postern` contract checks **token cash (`cash < cash_below`)**. To match the contract without lookahead, at every healthy signing hour `i` where `cash[i] >= cash_below` and `supply[i] >= 2 * amount`, we fix `cash_below = amount * multiplier` using **only data available at signing time `i`**, walk forward up to the **24h expiry (`17,280` ledgers)**, require the trigger to fire while the pool can still pay (`amount <= cash[j] < cash_below`), and count both **gapped misses** and **false alarms** (trigger fires even though cash never drops below `amount` within 24h):

> **Note on Overlapping Windows:** Hourly starts overlap across consecutive 24h windows and are **not** independent events. Distinct crunch onsets (where cash transitioned from `>= amount` to `< amount` with a valid armed ticket) are reported alongside overlapping window counts.

| Reserve & Size | Fixed `cash_below` | Armed Start Hours (`n`) | Crunch Windows (`n`) | Window Escape Rate | Distinct Armed Onsets (`n`) | Non-Crunch Windows (`n`) | False Alarms Fired | False-Alarm Share of All Triggers |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **USDC ($5,000)** | `$7,500` (`1.5×`) | 1,097 | 82 | **30.49%** *(25/82)* | **57.14%** *(4/7)* | 1,015 | **27** *(2.66%)* | **51.92%** *(27/52)* |
| **USDC ($5,000)** | `$10,000` (`2.0×`) | 1,013 | 75 | **32.00%** *(24/75)* | **50.00%** *(3/6)* | 938 | **74** *(7.89%)* | **75.51%** *(74/98)* |
| **USDC ($5,000)** | `$15,000` (`3.0×`) | 839 | 45 | **46.67%** *(21/45)* | **75.00%** *(3/4)* | 794 | **77** *(9.70%)* | **78.57%** *(77/98)* |
| **EURC (2,000)** | `3,000` (`1.5×`) | 1,659 | 24 | **0.00%** *(0/24)* | **0.00%** *(0/1)* | 1,635 | **24** *(1.47%)* | **100.00%** *(24/24)* |
| **EURC (2,000)** | `4,000` (`2.0×`) | 1,659 | 24 | **0.00%** *(0/24)* | **0.00%** *(0/1)* | 1,635 | **24** *(1.47%)* | **100.00%** *(24/24)* |
| **EURC (2,000)** | `6,000` (`3.0×`) | 1,321 | 0 | N/A *(already `<6k`)* | N/A *(0/0)* | 1,321 | **77** *(5.83%)* | **100.00%** *(77/77)* |
| **XLM (1,000,000)** | `1.5M–3.0M` | 316–505 | 0 | N/A *(no crunches)* | N/A *(0/0)* | 316–505 | **0** *(0.00%)* | N/A |

**Honest Quantitative Findings (Good and Bad):**
1. **Early mode faces a real escape-vs-false-alarm tradeoff:** On USDC `$5,000`, raising `cash_below` from `$7,500` to `$15,000` lifts window escape rates from **30.49%** (`n=82`) to **46.67%** (`n=45`) and distinct-onset escapes from **4/7** to **3/4**, **but 51.9%–78.6% of all triggered exits were false alarms** (`27`–`77` premature exits where cash stayed `>= $5,000`).
2. **Single-hour gaps defeat fixed `cash_below` triggers:** On EURC (`2,000`), cash gapped straight past `3,000`–`4,000` to `< 2,000` within a single hourly snapshot (**0% escape**, `0/24` windows, `0/1` distinct onset) while still triggering `24`–`77` false alarms.
3. **Wait mode + `min_gain` is the stronger core primitive:** Wait mode incurs zero false alarms because it only runs when the lender already wants out; Early mode is best reserved for risk-averse lenders willing to accept premature exits and re-supplying after false alarms.
4. **Large positions should be split into tranches:** Because smaller exits fill far more reliably than monolithic `$100,000` Wait tickets (`0.00%`, `n=28`), curators and large lenders benefit from signing multiple staggered tickets with distinct `ticket` nonces.

---

## 4. Simulated Bad-Debt Payout Floor Comparison (`min_gain = 99%`)

Grounded in Blend v2.1's verified `apply_withdraw` clamping behavior ([`actions.rs:312`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312)) and our live Testnet 400 PUSD write-off proof (`891a5135…7aea9f6`), modeled on a `$10,000 USDC` exit with a `$9,900` floor *(note: refusing a haircutted withdrawal preserves the lender's share position rather than locking in the loss immediately, but does not by itself restore the impaired pool claim unless backstop/recovery restores `b_rate`)*:

| Bad-Debt `b_rate` Haircut | Plain Pre-Signed Withdrawal | Postern (`min_gain = $9,900`) | Loss Prevented |
| :---: | :--- | :--- | ---: |
| `0%` | Executes at `$10,000` | Executes at `$10,000` | `$0` |
| `1%` | Executes at `$9,900` | Executes at `$9,900` (meets floor) | `$0` |
| `5%` | Silently executes at `$9,500` (`-$500` loss) | **Reverts atomically (`#10 GainBelowFloor`)** | **$500** |
| `10%` | Silently executes at `$9,000` (`-$1,000` loss) | **Reverts atomically (`#10 GainBelowFloor`)** | **$1,000** |
| `25%` | Silently executes at `$7,500` (`-$2,500` loss) | **Reverts atomically (`#10 GainBelowFloor`)** | **$2,500** |
| `40%` | Silently executes at `$6,000` (`-$4,000` loss) | **Reverts atomically (`#10 GainBelowFloor`)** | **$4,000** |

---

## 5. Methodology & Honest Limitations

1. **Hourly Granularity:** Lendwise indexes 1-hour snapshots. Intra-hour liquidity spikes (both brief 5-minute crunches and brief 2-minute repayment windows) are unobservable at 1-hour resolution, which likely *understates* short-window Wait fills while *overstating* smooth liquidity transitions in Early mode.
2. **Self-Funded Liquidity & Competing Demand:** Hourly reserve totals do not identify individual wallets or competing preflight failures (off-chain wallet simulations leave no on-chain trace). Our `50%` rival-capture stress test bounds contention conservatively but cannot substitute for live Mainnet order-flow telemetry.
3. **Single-Ledger Flash Drains:** Neither hourly monitoring nor ledger-close Early mode can front-run an atomic single-transaction exploit drain.

### Reproduce Everything
```bash
python3 scripts/market/fetch-blend-reserves-hourly.py
python3 scripts/market/backtest-blend.py
```
