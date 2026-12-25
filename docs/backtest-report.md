# Postern · Historical Blend V2.1 Exit Backtesting Report

*Reproducible Stellar Mainnet reserve analysis & simulated Postern Wait / Early exit backtest across **5,487 observed hourly reserve readings** (`USDC`, `EURC`, `XLM`, Oct 9 – Dec 24, 2026).*

> [!IMPORTANT]
> **Strict Separation of Observed Facts vs. Simulated Outcomes:**
> - **Observed Mainnet Facts** come directly from the public Lendwise Stellar Mainnet GraphQL indexer (`scripts/market/fetch-blend-reserves-hourly.py`) and our 4,320-ledger AWS Stellar Archive scan (`docs/blend-demand.md`).
> - **Simulated Postern Outcomes** (fill rates, wait times, Early-mode escape rates, competing-withdrawal stress, and bad-debt floor outcomes) are **hypothetical backtests** over those historical cash series (`scripts/market/backtest-blend.py`). They do **not** represent live Mainnet Postern executions.

![Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest](evidence/blend-backtest-summary.png)

---

## 1. Observed Stellar Mainnet Reserve Data (Facts Only)

Dataset files:
- [`docs/evidence/blend-v21-usdc-hourly-full.csv`](evidence/blend-v21-usdc-hourly-full.csv) (`1,829` hours)
- [`docs/evidence/blend-v21-eurc-hourly-full.csv`](evidence/blend-v21-eurc-hourly-full.csv) (`1,829` hours)
- [`docs/evidence/blend-v21-xlm-hourly-full.csv`](evidence/blend-v21-xlm-hourly-full.csv) (`1,829` hours)
- Full structured output: [`docs/evidence/blend-backtest-results.json`](evidence/blend-backtest-results.json)

| Blend Fixed v2.1 Reserve | Observed Hours | Supply Range (Native Units) | Min Observed Cash | Peak Utilization | Hours `>= 90%` | Hours `>= 95%` | Hours `>= 99%` | Distinct `>= 95%` Episodes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **USDC** | 1,829 | 30,954 – 26,877,263 | **0.00 USDC** | **100.00%** | **216 h** *(11.8%)* | **43 h** *(2.4%)* | **9 h** | **7** |
| **EURC** | 1,829 | 12,712 – 80,164 | **1,773.87 EURC** | **95.70%** | **262 h** *(14.3%)* | **1 h** | 0 h | **1** |
| **XLM** *(control)* | 1,829 | 140,616 – 700,699,019 | 136,136.23 XLM | 63.26% | 0 h | 0 h | 0 h | 0 |

**Sub-hour archive cross-check (Observed Mainnet Fact):** Decoding 4,320 consecutive Stellar ledgers on November 2 (`65264124–65268443`) confirmed Fixed v2.1 USDC held **`53.8808176 USDC` for 2 hours 31 minutes 45 seconds** ([ledger sequence](evidence/blend-fixed-v21-usdc-ledger-sequence.json)).

**Key Empirical Finding:** Liquidity crunches are heavily concentrated in **stablecoin lending reserves (`USDC` and `EURC`)**, which spent **11.8%–14.3% of all observed hours above 90% utilization**, whereas the `XLM` reserve remained liquid (`<= 63.26%`) throughout the entire 90-day window.

---

## 2. Simulated Postern Wait-Mode Exits (`cash_below = None`)

At every historical hour `t` where an ordinary immediate withdrawal was **blocked** (`available_cash[t] < amount` and `supply[t] >= 2 * amount`), we simulate arming a Wait-mode exit across expiry windows (`1h` / `~720` ledgers, `6h` / `~4,320` ledgers, `24h` / `~17,280` ledgers) under:
- **Baseline:** `0%` rival capture, `0h` bucket lag.
- **50% Rival Capture:** Competing lenders are modeled as consuming **50%** of all newly freed liquidity before Postern's relayer lands.
- **+1h Relayer Lag:** Liquidity must persist into the delayed confirmation bucket.

### Fixed v2.1 USDC — Simulated Wait-Mode Results

| Withdrawal Size | Expiry Window | Blocked Start Hours | Baseline Fill Rate | 50% Rival Drain Fill Rate | Baseline Median Wait | Baseline p90 Wait | Expired (Baseline) |
| ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **$1,000 USDC** | 1 h (`~720` ledgers) | 16 | 31.25% | 25.00% | 1.0 h | 1.0 h | 11 |
| **$1,000 USDC** | 6 h (`~4,320` ledgers) | 16 | **93.75%** | **87.50%** | **2.0 h** | 5.0 h | 1 |
| **$1,000 USDC** | 24 h (`~17,280` ledgers) | 16 | **100.00%** | **100.00%** | **2.5 h** | 5.0 h | 0 |
| **$5,000 USDC** | 1 h | 345 | 3.48% | 2.61% | 1.0 h | 1.0 h | 333 |
| **$5,000 USDC** | 6 h | 345 | 18.26% | 8.99% | 3.0 h | 6.0 h | 282 |
| **$5,000 USDC** | 24 h | 345 | **52.17%** | **30.72%** | **10.0 h** | 21.0 h | 165 |
| **$25,000 USDC** | 6 h | 355 | 12.11% | 9.86% | 3.0 h | 6.0 h | 312 |
| **$25,000 USDC** | 24 h | 355 | **36.34%** | **34.37%** | **11.0 h** | 21.0 h | 226 |
| **$100,000 USDC** | 24 h | 28 | **0.00%** | **0.00%** | — | — | 28 |

### Fixed v2.1 EURC — Simulated Wait-Mode Results

| Withdrawal Size | Expiry Window | Blocked Start Hours | Baseline Fill Rate | 50% Rival Drain Fill Rate | Baseline Median Wait | Expired (Baseline) |
| ---: | :---: | ---: | ---: | ---: | ---: | ---: |
| **2,000 EURC** | 6 h | 9 | **77.78%** | **77.78%** | **3.0 h** | 2 |
| **2,000 EURC** | 24 h | 9 | **100.00%** | **100.00%** | **4.0 h** | 0 |
| **5,000 EURC** | 24 h | 472 | 10.17% | 9.53% | 12.5 h | 424 |
| **10,000 EURC** | 24 h | 814 | 8.60% | 2.70% | 13.0 h | 744 |

*Note: `+1h` relayer lag produced identical fill rates to baseline across the hourly series because once repayments restore reserve cash on Blend Fixed v2.1, restored cash generally persisted across adjacent hourly buckets; intra-hour race risk is captured by the 50% competing-withdrawal stress test.*

---

## 3. Simulated Postern Early-Mode Exits (`cash_below` Trigger Calibration)

For every historical onset where available cash dropped below a lender's withdrawal size (`5,000 USDC` or `2,000 EURC`), we simulate a lender who pre-armed an **Early-mode** exit during healthy conditions and check whether the pool passed through the trigger band (`util >= trigger` while `cash >= amount`) within the preceding 24 hours:

| Reserve & Size | Crunch Onsets Observed | Early Trigger (`85%` util) | Early Trigger (`90%` util) | Early Trigger (`95%` util) |
| :--- | ---: | ---: | ---: | ---: |
| **USDC ($5,000)** | 12 | **83.33%** *(10 / 12 escaped)* | 8.33% *(1 / 12)* | 0.00% *(0 / 12)* |
| **EURC (2,000)** | 2 | **50.00%** *(1 / 2 escaped)* | 50.00% *(1 / 2)* | 0.00% *(0 / 2)* |
| **XLM (1,000,000)** | 0 | N/A *(no crunches)* | N/A | N/A |

**Actionable Quantitative Product Finding:**
1. **Early mode must be calibrated with headroom (~85% utilization / 15% cash buffer):** Setting a tight `90%–95%` trigger fails `92%–100%` of the time because real utilization spikes jump from `~88%` straight past `95%` inside a single hour.
2. **Large positions should be split into tranches:** Because `$1,000` exits achieve **100% 24h fill** (and `$5,000` achieves **52.2%**), whereas monolithic `$100,000` Wait tickets achieved **0%** in tight windows, curators and large lenders benefit from signing multiple staggered tickets (e.g., `4 × $5,000`) with distinct `ticket` nonces.

---

## 4. Simulated Bad-Debt Payout Floor Comparison (`min_gain = 99%`)

Grounded in Blend V2's verified `apply_withdraw` clamping behavior ([`actions.rs:312`](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs#L312)) and our live Testnet 400 PUSD write-off proof (`0142201d…84011b`), modeled on a `$10,000 USDC` exit with a `$9,900` floor:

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
