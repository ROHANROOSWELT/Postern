#!/usr/bin/env python3
"""Reproducible Historical Blend Exit Backtesting Engine for Postern.

Reads the observed 90-day Stellar Mainnet hourly reserve CSVs captured from Lendwise
(docs/evidence/blend-v2.11-{usdc,xlm,eurc}-hourly-full.csv) and evaluates hypothetical
Postern Wait-mode and Early-mode exits across withdrawal sizes, expiry windows,
competing-withdrawal contention, relayer execution lag, and payout-floor scenarios.

Strictly separates OBSERVED MAINNET FACTS from SIMULATED POSTERN OUTCOMES.

Usage:
    python3 scripts/market/backtest-blend.py
"""

from __future__ import annotations

import csv
import json
import statistics
from datetime import datetime, timezone
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates


ROOT = Path(__file__).resolve().parents[2]
EVIDENCE_DIR = ROOT / "docs" / "evidence"

RESERVE_CONFIGS = {
    "USDC": {
        "csv": EVIDENCE_DIR / "blend-v2.11-usdc-hourly-full.csv",
        "withdraw_sizes": [1_000, 5_000, 25_000, 100_000],
        "early_size": 5_000,
        "early_cash_multipliers": [1.5, 2.0, 3.0],
    },
    "EURC": {
        "csv": EVIDENCE_DIR / "blend-v2.11-eurc-hourly-full.csv",
        "withdraw_sizes": [500, 2_000, 5_000, 10_000],
        "early_size": 2_000,
        "early_cash_multipliers": [1.5, 2.0, 3.0],
    },
    "XLM": {
        "csv": EVIDENCE_DIR / "blend-v2.11-xlm-hourly-full.csv",
        "withdraw_sizes": [100_000, 1_000_000, 5_000_000],
        "early_size": 1_000_000,
        "early_cash_multipliers": [1.5, 2.0, 3.0],
    },
}

EXPIRY_WINDOWS_HOURS = [1, 6, 24]  # ~720, ~4,320, ~17,280 Stellar ledgers (at 5s/ledger)


def load_series(csv_path: Path) -> list[dict]:
    rows = []
    with csv_path.open("r", newline="") as f:
        for r in csv.DictReader(f):
            rows.append(
                {
                    "hour_utc": r["hour_utc"],
                    "dt": datetime.fromisoformat(r["hour_utc"]),
                    "utilization": float(r["utilization"]),
                    "supply": float(r["supply_assets"]),
                    "borrow": float(r["borrow_assets"]),
                    "cash": float(r["available_cash"]),
                }
            )
    rows.sort(key=lambda x: x["dt"])
    return rows


def detect_episodes(rows: list[dict], threshold: float = 0.95) -> list[dict]:
    episodes = []
    current = []
    for r in rows:
        if r["utilization"] >= threshold:
            if current and (r["dt"] - current[-1]["dt"]).total_seconds() <= 7200:
                current.append(r)
            else:
                if current:
                    episodes.append(current)
                current = [r]
        else:
            if current:
                episodes.append(current)
                current = []
    if current:
        episodes.append(current)

    out = []
    for ep in episodes:
        out.append(
            {
                "start_utc": ep[0]["hour_utc"],
                "end_utc": ep[-1]["hour_utc"],
                "hours": len(ep),
                "peak_utilization": round(max(x["utilization"] for x in ep), 6),
                "min_available_cash": round(min(x["cash"] for x in ep), 4),
                "median_supply": round(statistics.median(x["supply"] for x in ep), 2),
            }
        )
    return out


def summarize_observed(asset: str, rows: list[dict]) -> dict:
    utils = [r["utilization"] for r in rows]
    cashes = [r["cash"] for r in rows]
    supplies = [r["supply"] for r in rows]
    ep95 = detect_episodes(rows, 0.95)
    ep90 = detect_episodes(rows, 0.90)
    return {
        "asset": asset,
        "observed_hours": len(rows),
        "start_utc": rows[0]["hour_utc"] if rows else None,
        "end_utc": rows[-1]["hour_utc"] if rows else None,
        "min_supply": round(min(supplies), 2) if supplies else 0.0,
        "median_supply": round(statistics.median(supplies), 2) if supplies else 0.0,
        "max_supply": round(max(supplies), 2) if supplies else 0.0,
        "min_available_cash": round(min(cashes), 4) if cashes else 0.0,
        "median_available_cash": round(statistics.median(cashes), 2) if cashes else 0.0,
        "peak_utilization_pct": round(max(utils) * 100.0, 4) if utils else 0.0,
        "hours_gte_90_pct": sum(1 for u in utils if u >= 0.90),
        "hours_gte_95_pct": sum(1 for u in utils if u >= 0.95),
        "hours_gte_99_pct": sum(1 for u in utils if u >= 0.99),
        "episodes_gte_90_pct": len(ep90),
        "episodes_gte_95_pct": len(ep95),
        "high_util_episodes_95": ep95,
    }


def simulate_wait_mode(
    rows: list[dict],
    amount: float,
    expiry_hours: int,
    competing_capture: float = 0.0,
    relayer_delay_hours: int = 0,
) -> dict:
    """Simulate a lender signing a Wait-mode exit at every hour where immediate withdrawal is blocked.

    An exit signed at hour i (where cash[i] < amount) lands at the earliest hour j in
    [i + 1 + relayer_delay_hours, i + expiry_hours] where effective available cash >= amount.
    Under competing_capture > 0 (e.g. 0.50), rival lenders are assumed to claim that fraction
    of newly added liquidity before our relayer lands.
    """
    n = len(rows)
    blocked_starts = 0
    landed = 0
    expired = 0
    wait_hours = []

    for i in range(n - expiry_hours):
        if rows[i]["cash"] >= amount:
            continue
        # Only count realistic starts where the lender's withdrawal is <= 50% of total reserve supply
        if rows[i]["supply"] < amount * 2:
            continue

        blocked_starts += 1
        start_cash = rows[i]["cash"]
        filled_at = None

        for step in range(1, expiry_hours + 1):
            j = i + step
            # Guard against multi-hour data gaps
            elapsed_h = (rows[j]["dt"] - rows[i]["dt"]).total_seconds() / 3600.0
            if elapsed_h > expiry_hours + 0.5:
                break
            curr_cash = rows[j]["cash"]
            if competing_capture > 0.0:
                net_inflow = max(0.0, curr_cash - start_cash)
                effective_cash = start_cash + net_inflow * (1.0 - competing_capture)
            else:
                effective_cash = curr_cash

            if effective_cash >= amount:
                if relayer_delay_hours > 0:
                    # Under relayer lag, liquidity must ALSO persist into the delayed confirmation bucket
                    confirm_idx = j + relayer_delay_hours
                    if confirm_idx >= n:
                        break
                    confirm_elapsed = (rows[confirm_idx]["dt"] - rows[i]["dt"]).total_seconds() / 3600.0
                    if confirm_elapsed > expiry_hours + 0.5:
                        break
                    confirm_cash = rows[confirm_idx]["cash"]
                    if competing_capture > 0.0:
                        confirm_inflow = max(0.0, confirm_cash - start_cash)
                        confirm_eff = start_cash + confirm_inflow * (1.0 - competing_capture)
                    else:
                        confirm_eff = confirm_cash
                    if confirm_eff >= amount:
                        filled_at = confirm_elapsed
                        break
                else:
                    filled_at = elapsed_h
                    break

        if filled_at is not None:
            landed += 1
            wait_hours.append(filled_at)
        else:
            expired += 1

    success_rate = (landed / blocked_starts * 100.0) if blocked_starts > 0 else None
    p90 = None
    if wait_hours:
        sorted_w = sorted(wait_hours)
        p90 = sorted_w[min(len(sorted_w) - 1, int(0.9 * (len(sorted_w) - 1)))]

    return {
        "withdraw_amount": amount,
        "expiry_hours": expiry_hours,
        "expiry_ledgers_approx": expiry_hours * 720,
        "competing_capture_pct": int(competing_capture * 100),
        "relayer_delay_hours": relayer_delay_hours,
        "blocked_start_hours": blocked_starts,
        "landed_exits": landed,
        "expired_exits": expired,
        "success_rate_pct": round(success_rate, 2) if success_rate is not None else None,
        "median_wait_hours": round(statistics.median(wait_hours), 2) if wait_hours else None,
        "p90_wait_hours": round(p90, 2) if p90 is not None else None,
    }


def simulate_wait_vs_manual_retry(
    rows: list[dict],
    amount: float,
    expiry_hours: int = 24,
    competing_capture: float = 0.0,
) -> dict:
    """Compare Postern Wait mode (24/7 automatic) against explicit human manual-retry schedules.

    Evaluates every blocked hour `i` (`cash[i] < amount` and `supply[i] >= 2 * amount`) over the
    next `expiry_hours` (24h), tracking THREE distinct units with zero ambiguity:
      1. Rolling hourly starts (`starts_n`, overlapping across contiguous hours).
      2. Distinct blocked-run onsets (`blocked_run_onsets_n`, transitions into blocked state;
         24h outcome windows may still overlap if two runs start < 24h apart).
      3. Strictly non-overlapping 24h episodes (`non_overlapping_24h_n`: after an evaluated start
         at hour `i`, the next evaluated start must occur strictly after `rows[i]["dt"] + 24h`,
         so zero 24h outcome windows ever overlap and each liquidity event is counted at most once).
    """
    n = len(rows)

    def is_sleep_utc(dt: datetime) -> bool:
        return dt.hour >= 23 or dt.hour < 7

    schedules = {
        "postern_wait_24x7": lambda step, dt: True,
        "manual_2h_sleep": lambda step, dt: (step % 2 == 0) and (not is_sleep_utc(dt)),
        "manual_4h_sleep": lambda step, dt: (step % 4 == 0) and (not is_sleep_utc(dt)),
        "manual_8h_fixed": lambda step, dt: (step % 8 == 0),
    }

    per_schedule = {
        name: {
            "starts_n": 0,
            "landed": 0,
            "expired": 0,
            "waits": [],
            "extra_delay_vs_postern": [],
            "missed_rolling_starts_where_postern_filled": 0,
            "blocked_run_onsets_n": 0,
            "blocked_run_onsets_filled": 0,
            "blocked_run_onset_waits": [],
            "non_overlapping_24h_n": 0,
            "non_overlapping_24h_filled": 0,
            "non_overlapping_24h_waits": [],
            "non_overlapping_24h_missed_where_postern_filled": 0,
        }
        for name in schedules
    }

    next_non_overlapping_ts = -1.0

    for i in range(n - expiry_hours):
        if rows[i]["cash"] >= amount or rows[i]["supply"] < amount * 2:
            continue
        is_run_onset = i == 0 or rows[i - 1]["cash"] >= amount or rows[i - 1]["supply"] < amount * 2
        row_ts = rows[i]["dt"].timestamp()
        # Strict inequality `>`: prior outcome window scans [T+1h .. T+24h] inclusive,
        # so next strictly non-overlapping start must occur strictly AFTER T+24h (zero shared hours!).
        is_non_overlapping = row_ts > next_non_overlapping_ts
        if is_non_overlapping:
            next_non_overlapping_ts = row_ts + expiry_hours * 3600.0
        start_cash = rows[i]["cash"]

        fills: dict[str, float | None] = {}
        for name, can_check in schedules.items():
            filled_at = None
            for step in range(1, expiry_hours + 1):
                j = i + step
                elapsed_h = (rows[j]["dt"] - rows[i]["dt"]).total_seconds() / 3600.0
                if elapsed_h > expiry_hours + 0.5:
                    break
                if not can_check(step, rows[j]["dt"]):
                    continue
                curr_cash = rows[j]["cash"]
                if competing_capture > 0.0:
                    net_inflow = max(0.0, curr_cash - start_cash)
                    effective_cash = start_cash + net_inflow * (1.0 - competing_capture)
                else:
                    effective_cash = curr_cash
                if effective_cash >= amount:
                    filled_at = elapsed_h
                    break
            fills[name] = filled_at

        postern_fill = fills["postern_wait_24x7"]
        for name, filled_at in fills.items():
            st = per_schedule[name]
            st["starts_n"] += 1
            if is_run_onset:
                st["blocked_run_onsets_n"] += 1
            if is_non_overlapping:
                st["non_overlapping_24h_n"] += 1

            if filled_at is not None:
                st["landed"] += 1
                st["waits"].append(filled_at)
                if is_run_onset:
                    st["blocked_run_onsets_filled"] += 1
                    st["blocked_run_onset_waits"].append(filled_at)
                if is_non_overlapping:
                    st["non_overlapping_24h_filled"] += 1
                    st["non_overlapping_24h_waits"].append(filled_at)
                if postern_fill is not None and name != "postern_wait_24x7":
                    st["extra_delay_vs_postern"].append(max(0.0, filled_at - postern_fill))
            else:
                st["expired"] += 1
                if postern_fill is not None and name != "postern_wait_24x7":
                    st["missed_rolling_starts_where_postern_filled"] += 1
                    if is_non_overlapping:
                        st["non_overlapping_24h_missed_where_postern_filled"] += 1

    summary = {}
    for name, st in per_schedule.items():
        starts = st["starts_n"]
        onset_n = st["blocked_run_onsets_n"]
        non_ov_n = st["non_overlapping_24h_n"]
        summary[name] = {
            "starts_n": starts,
            "landed": st["landed"],
            "expired": st["expired"],
            "fill_rate_pct": round(st["landed"] / starts * 100.0, 2) if starts > 0 else None,
            "median_wait_hours": round(statistics.median(st["waits"]), 2) if st["waits"] else None,
            "median_extra_delay_vs_postern_hours": (
                round(statistics.median(st["extra_delay_vs_postern"]), 2)
                if st["extra_delay_vs_postern"]
                else (0.0 if name == "postern_wait_24x7" else None)
            ),
            "missed_rolling_starts_where_postern_filled": st["missed_rolling_starts_where_postern_filled"],
            "blocked_run_onsets_n": onset_n,
            "blocked_run_onsets_filled": st["blocked_run_onsets_filled"],
            "blocked_run_onset_fill_rate_pct": (
                round(st["blocked_run_onsets_filled"] / onset_n * 100.0, 2) if onset_n > 0 else None
            ),
            "blocked_run_onset_median_wait_hours": (
                round(statistics.median(st["blocked_run_onset_waits"]), 2)
                if st["blocked_run_onset_waits"]
                else None
            ),
            "non_overlapping_24h_n": non_ov_n,
            "non_overlapping_24h_filled": st["non_overlapping_24h_filled"],
            "non_overlapping_24h_fill_rate_pct": (
                round(st["non_overlapping_24h_filled"] / non_ov_n * 100.0, 2) if non_ov_n > 0 else None
            ),
            "non_overlapping_24h_median_wait_hours": (
                round(statistics.median(st["non_overlapping_24h_waits"]), 2)
                if st["non_overlapping_24h_waits"]
                else None
            ),
            "non_overlapping_24h_missed_where_postern_filled": st["non_overlapping_24h_missed_where_postern_filled"],
        }

    return {
        "withdraw_amount": amount,
        "expiry_hours": expiry_hours,
        "competing_capture_pct": int(competing_capture * 100),
        "schedules": summary,
    }


def simulate_early_mode(
    rows: list[dict],
    amount: float,
    cash_multiplier: float = 2.0,
    expiry_hours: int = 24,
) -> dict:
    """Zero-lookahead forward simulation of Early-mode exits using contract `cash_below`.

    Matches `contracts/postern`: an Early exit fires ONLY when `cash < cash_below` AND
    the pool can still pay at least `amount` (`amount <= cash < cash_below`), within the
    24h expiry window (`expiry_hours`).

    At every healthy signing hour `i` where:
      - `rows[i]["supply"] >= amount * 2` (withdrawal is <= 50% of reserve supply)
      - `rows[i]["cash"] >= cash_below` (strictly healthy at signing time; uses ONLY data at `i`)
    we fix `cash_below = amount * cash_multiplier` (known at signing time) and walk forward
    through `j` in `[i + 1, i + expiry_hours]` (stopping on >24.5h timestamp gaps).

    Outcomes over the 24h window (note: hourly starts overlap and are not independent events):
      - If a crunch occurs within 24h (`min_cash < amount`):
          * escaped_before_illiquid: `cash_below` triggers at some hour `j` BEFORE the first
            illiquid hour, while `amount <= cash[j] < cash_below`.
          * gapped_past_trigger: cash drops straight from `>= cash_below` to `< amount`
            (never passes through `[amount, cash_below)` before becoming illiquid).
      - If NO crunch occurs within 24h (`min_cash >= amount`):
          * false_alarm_triggers: `amount <= cash[j] < cash_below` triggers an early exit
            even though the pool never becomes illiquid during the 24h window.
          * quiet_untriggered: cash stays `>= cash_below` for the entire 24h window.

    We also report distinct crunch onsets (non-overlapping transitions where
    `cash[t] < amount <= cash[t-1]`) for which an armed 24h Early ticket existed.
    """
    n = len(rows)
    cash_below = amount * cash_multiplier

    armed_windows = 0
    crunch_windows = 0
    escaped_windows = 0
    gapped_windows = 0
    non_crunch_windows = 0
    false_alarm_windows = 0
    quiet_windows = 0

    # Also track distinct crunch onset transitions armed from the immediately preceding healthy hour
    distinct_crunch_onsets = 0
    distinct_onsets_escaped = 0
    distinct_onsets_gapped = 0

    for i in range(n - expiry_hours):
        if rows[i]["supply"] < amount * 2:
            continue
        if rows[i]["cash"] < cash_below:
            continue

        # Collect valid forward hours within expiry_hours
        window = []
        for step in range(1, expiry_hours + 1):
            j = i + step
            elapsed_h = (rows[j]["dt"] - rows[i]["dt"]).total_seconds() / 3600.0
            if elapsed_h > expiry_hours + 0.5:
                break
            window.append(rows[j])
        if not window:
            continue

        armed_windows += 1
        crunch_idx = next((idx for idx, r in enumerate(window) if r["cash"] < amount), None)
        trigger_idx = next(
            (idx for idx, r in enumerate(window) if amount <= r["cash"] < cash_below),
            None,
        )

        if crunch_idx is not None:
            crunch_windows += 1
            if trigger_idx is not None and trigger_idx < crunch_idx:
                escaped_windows += 1
            else:
                gapped_windows += 1
        else:
            non_crunch_windows += 1
            if trigger_idx is not None:
                false_alarm_windows += 1
            else:
                quiet_windows += 1

    # Distinct crunch onset check (strictly causal: armed at the most recent healthy hour
    # >= cash_below within the preceding 24h, respecting 24h expiry from that signing hour)
    for t in range(1, n):
        if rows[t]["cash"] < amount <= rows[t - 1]["cash"] and rows[t]["supply"] >= amount * 2:
            # Find most recent hour s < t (within 24h) where cash[s] >= cash_below
            arm_idx = None
            for s in range(t - 1, max(-1, t - expiry_hours - 1), -1):
                elapsed_h = (rows[t]["dt"] - rows[s]["dt"]).total_seconds() / 3600.0
                if elapsed_h > expiry_hours + 0.5:
                    break
                if rows[s]["cash"] >= cash_below and rows[s]["supply"] >= amount * 2:
                    arm_idx = s
                    break
            if arm_idx is None:
                continue
            distinct_crunch_onsets += 1
            escaped = any(
                amount <= rows[k]["cash"] < cash_below for k in range(arm_idx + 1, t)
            )
            if escaped:
                distinct_onsets_escaped += 1
            else:
                distinct_onsets_gapped += 1

    total_triggers = escaped_windows + false_alarm_windows
    window_escape_rate = (
        round(escaped_windows / crunch_windows * 100.0, 2) if crunch_windows > 0 else None
    )
    false_alarm_rate_of_triggers = (
        round(false_alarm_windows / total_triggers * 100.0, 2) if total_triggers > 0 else None
    )
    false_alarm_rate_of_non_crunch = (
        round(false_alarm_windows / non_crunch_windows * 100.0, 2)
        if non_crunch_windows > 0
        else None
    )
    onset_escape_rate = (
        round(distinct_onsets_escaped / distinct_crunch_onsets * 100.0, 2)
        if distinct_crunch_onsets > 0
        else None
    )

    return {
        "withdraw_amount": amount,
        "cash_below_threshold": cash_below,
        "cash_multiplier": cash_multiplier,
        "expiry_hours": expiry_hours,
        "expiry_ledgers_approx": expiry_hours * 720,
        "armed_start_hours": armed_windows,
        "crunch_windows_n": crunch_windows,
        "escaped_windows": escaped_windows,
        "gapped_past_trigger_windows": gapped_windows,
        "window_escape_rate_pct": window_escape_rate,
        "non_crunch_windows_n": non_crunch_windows,
        "false_alarm_triggers": false_alarm_windows,
        "quiet_untriggered_windows": quiet_windows,
        "total_triggers_fired": total_triggers,
        "false_alarm_share_of_triggers_pct": false_alarm_rate_of_triggers,
        "false_alarm_rate_non_crunch_pct": false_alarm_rate_of_non_crunch,
        "distinct_crunch_onsets_n": distinct_crunch_onsets,
        "distinct_onsets_escaped": distinct_onsets_escaped,
        "distinct_onsets_gapped": distinct_onsets_gapped,
        "distinct_onset_escape_rate_pct": onset_escape_rate,
    }


def simulate_payout_floor_protection() -> list[dict]:
    """Deterministic comparison of Postern min_gain=99% floor vs plain pre-signed exit under bad-debt write-downs."""
    principal = 10_000.0
    floor = 9_900.0
    rows = []
    for haircut_pct in (0, 1, 5, 10, 25, 40):
        payout = principal * (1.0 - haircut_pct / 100.0)
        postern_executes = payout >= floor
        rows.append(
            {
                "principal_usdc": principal,
                "min_gain_floor_usdc": floor,
                "bad_debt_haircut_pct": haircut_pct,
                "blend_clamped_payout_usdc": round(payout, 2),
                "plain_presigned_outcome": f"Executes at ${payout:,.0f} (loss: ${principal - payout:,.0f})",
                "postern_outcome": (
                    f"Executes at ${payout:,.0f} (meets floor)"
                    if postern_executes
                    else "Reverts atomically (#10 GainBelowFloor); shares preserved"
                ),
                "loss_prevented_usdc": 0.0 if postern_executes else round(principal - payout, 2),
            }
        )
    return rows


def generate_chart(series_by_asset: dict[str, list[dict]], backtest_results: dict, out_path: Path):
    plt.rcParams.update(
        {
            "figure.facecolor": "#0B110D",
            "axes.facecolor": "#111A14",
            "axes.edgecolor": "#28382C",
            "axes.labelcolor": "#E5F2E8",
            "xtick.color": "#9FB5A4",
            "ytick.color": "#9FB5A4",
            "text.color": "#E5F2E8",
            "grid.color": "#1E2D22",
            "font.size": 9.5,
        }
    )

    fig, axes = plt.subplots(1, 3, figsize=(16.5, 5.2), dpi=180)
    fig.suptitle(
        "Postern · Historical Stellar Mainnet Blend Fixed v2.1 Analysis & Simulated Exit Backtest (Oct–Dec 2026)",
        fontsize=12.5,
        fontweight="bold",
        color="#F0FDF4",
        y=0.98,
    )

    # Panel 1: Observed Mainnet Hourly Utilization across USDC, EURC, XLM
    ax0 = axes[0]
    colors = {"USDC": "#A3E635", "EURC": "#38BDF8", "XLM": "#F59E0B"}
    for asset in ("USDC", "EURC", "XLM"):
        s = series_by_asset[asset]
        ax0.plot(
            [r["dt"] for r in s],
            [r["utilization"] * 100.0 for r in s],
            label=f"{asset} (peak {max(r['utilization'] for r in s)*100:.1f}%)",
            color=colors[asset],
            linewidth=1.3 if asset != "XLM" else 1.1,
            alpha=0.92,
        )
    ax0.axhline(95, color="#EF4444", linestyle="--", linewidth=1.0, alpha=0.85, label="95% crunch line")
    ax0.set_title("1. Observed Mainnet Utilization (Lendwise)", fontsize=10.5, pad=8, color="#D9F99D")
    ax0.set_ylabel("Utilization (%)")
    ax0.set_ylim(-2, 104)
    ax0.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
    ax0.xaxis.set_major_locator(mdates.DayLocator(interval=20))
    ax0.grid(True, alpha=0.5)
    ax0.legend(loc="lower left", fontsize=8, frameon=True, facecolor="#0B110D", edgecolor="#28382C")

    # Panel 2: Simulated Wait-Mode Exit Success Rate (USDC, Baseline vs 50% Competing)
    ax1 = axes[1]
    usdc_wait = backtest_results["simulated_wait_mode"]["USDC"]
    sizes = [1_000, 5_000, 25_000]
    x = list(range(len(sizes)))
    width = 0.24

    def get_row(sz, exp, comp):
        for r in usdc_wait:
            if (
                r["withdraw_amount"] == sz
                and r["expiry_hours"] == exp
                and r["competing_capture_pct"] == comp
                and r["relayer_delay_hours"] == 0
            ):
                return r
        return None

    r6 = [(get_row(sz, 6, 0) or {}).get("success_rate_pct") or 0.0 for sz in sizes]
    r24 = [(get_row(sz, 24, 0) or {}).get("success_rate_pct") or 0.0 for sz in sizes]
    r24_comp = [(get_row(sz, 24, 50) or {}).get("success_rate_pct") or 0.0 for sz in sizes]
    n_counts = [(get_row(sz, 24, 0) or {}).get("blocked_start_hours", 0) for sz in sizes]

    b1 = ax1.bar([i - width for i in x], r6, width, label="6h Expiry (Baseline)", color="#38BDF8")
    b2 = ax1.bar(x, r24, width, label="24h Expiry (Baseline)", color="#A3E635")
    b3 = ax1.bar([i + width for i in x], r24_comp, width, label="24h Expiry (50% Rival Drain)", color="#F59E0B")

    for bars in (b1, b2, b3):
        for bar in bars:
            h = bar.get_height()
            ax1.text(
                bar.get_x() + bar.get_width() / 2,
                h + 1.8,
                f"{h:.0f}%",
                ha="center",
                va="bottom",
                fontsize=7.5,
                color="#E5F2E8",
            )

    ax1.set_title("2. Simulated USDC Wait-Exit Fill Rate (Overlapping Starts)", fontsize=10.0, pad=8, color="#D9F99D")
    ax1.set_xticks(x)
    ax1.set_xticklabels([f"${sz:,}\n(n={n})" for sz, n in zip(sizes, n_counts)])
    ax1.set_ylabel("Landed Within Expiry (%)")
    ax1.set_ylim(0, 115)
    ax1.grid(True, axis="y", alpha=0.5)
    ax1.legend(loc="upper right", fontsize=7.8, frameon=True, facecolor="#0B110D", edgecolor="#28382C")

    # Panel 3: Simulated Median Time-to-Exit — Postern Wait (24/7) vs Manual Retry Schedules (24h Window)
    ax2 = axes[2]
    compare_cases = [
        ("USDC", 1_000, "USDC $1k\n(n=16, 5 runs)"),
        ("USDC", 5_000, "USDC $5k\n(n=345, 12 runs)"),
        ("USDC", 25_000, "USDC $25k\n(n=355, 9 runs)"),
        ("EURC", 2_000, "EURC 2k\n(n=9, 2 runs)"),
    ]
    y_pos = list(range(len(compare_cases)))
    h = 0.24
    p_vals, m4_vals, m8_vals, labels = [], [], [], []
    for asset, sz, lbl in compare_cases:
        row = next(
            (
                r
                for r in backtest_results["simulated_wait_vs_manual_retry"][asset]
                if r["withdraw_amount"] == sz and r["competing_capture_pct"] == 0
            ),
            None,
        )
        if row:
            p_vals.append(row["schedules"]["postern_wait_24x7"]["median_wait_hours"] or 0.0)
            m4_vals.append(row["schedules"]["manual_4h_sleep"]["median_wait_hours"] or 0.0)
            m8_vals.append(row["schedules"]["manual_8h_fixed"]["median_wait_hours"] or 0.0)
            labels.append(lbl)

    b_p = ax2.barh([y - h for y in y_pos], p_vals, height=h, color="#A3E635", label="Postern Wait (24/7)")
    b_m4 = ax2.barh(y_pos, m4_vals, height=h, color="#38BDF8", label="Manual 4h + 8h sleep")
    b_m8 = ax2.barh([y + h for y in y_pos], m8_vals, height=h, color="#F59E0B", label="Manual every 8h")

    for bars in (b_p, b_m4, b_m8):
        for bar in bars:
            val = bar.get_width()
            ax2.text(
                val + 0.25,
                bar.get_y() + bar.get_height() / 2,
                f"{val:.1f}h",
                va="center",
                fontsize=7.3,
                color="#E5F2E8",
            )
    ax2.set_yticks(y_pos)
    ax2.set_yticklabels(labels)
    ax2.invert_yaxis()
    ax2.set_xlabel("Median Time-to-Exit (Hours, Conditional on Fill)")
    ax2.set_title("3. Wait Mode vs. Manual Retry (24h Window)", fontsize=10.0, pad=8, color="#D9F99D")
    ax2.set_xlim(0, max(m8_vals + [8.0]) * 1.25)
    ax2.grid(True, axis="x", alpha=0.5)
    ax2.legend(loc="lower right", fontsize=7.5, frameon=True, facecolor="#0B110D", edgecolor="#28382C")

    fig.text(
        0.5,
        0.015,
        "Left: Observed Stellar Mainnet Blend Fixed v2.1 hourly data (Lendwise). Center & Right: Simulated outcomes over overlapping hourly starts (not independent events); not live Mainnet executions.",
        ha="center",
        fontsize=8.0,
        color="#9FB5A4",
    )
    plt.tight_layout(rect=[0, 0.05, 1, 0.93])
    fig.savefig(out_path, dpi=180)
    plt.close(fig)


def main():
    series_by_asset = {}
    observed = {}
    simulated_wait = {}
    simulated_wait_vs_manual = {}
    simulated_early = {}
    regime_split_dec11 = {}
    dec11_cutoff = datetime(2026, 12, 11, 0, 0, 0, tzinfo=timezone.utc)

    for asset, cfg in RESERVE_CONFIGS.items():
        rows = load_series(cfg["csv"])
        series_by_asset[asset] = rows
        observed[asset] = summarize_observed(asset, rows)

        pre_rows = [r for r in rows if r["dt"] < dec11_cutoff]
        post_rows = [r for r in rows if r["dt"] >= dec11_cutoff]
        regime_split_dec11[asset] = {
            "cutoff_utc": dec11_cutoff.isoformat(),
            "pre_dec11": {
                "observed": summarize_observed(asset, pre_rows),
                "wait_vs_manual_24h": [
                    simulate_wait_vs_manual_retry(pre_rows, sz, 24, 0.0)
                    for sz in cfg["withdraw_sizes"]
                ],
            },
            "post_dec11": {
                "observed": summarize_observed(asset, post_rows),
                "wait_vs_manual_24h": [
                    simulate_wait_vs_manual_retry(post_rows, sz, 24, 0.0)
                    for sz in cfg["withdraw_sizes"]
                ],
            },
        }

        wait_runs = []
        for sz in cfg["withdraw_sizes"]:
            for exp in EXPIRY_WINDOWS_HOURS:
                # Baseline
                wait_runs.append(simulate_wait_mode(rows, sz, exp, 0.0, 0))
                # 50% competing withdrawal drain
                wait_runs.append(simulate_wait_mode(rows, sz, exp, 0.50, 0))
                # +1h relayer confirmation lag (only meaningful for expiry >= 6h)
                if exp >= 6:
                    wait_runs.append(simulate_wait_mode(rows, sz, exp, 0.0, 1))
        simulated_wait[asset] = wait_runs

        manual_runs = []
        for sz in cfg["withdraw_sizes"]:
            manual_runs.append(simulate_wait_vs_manual_retry(rows, sz, 24, 0.0))
            manual_runs.append(simulate_wait_vs_manual_retry(rows, sz, 24, 0.50))
        simulated_wait_vs_manual[asset] = manual_runs

        simulated_early[asset] = [
            simulate_early_mode(
                rows, cfg["early_size"], cash_multiplier=mult, expiry_hours=24
            )
            for mult in cfg["early_cash_multipliers"]
        ]

    # Load Nov 2 archived ledger sequence if present for sub-hour observed cross-check
    nov2_path = EVIDENCE_DIR / "blend-fixed-v21-usdc-ledger-sequence.json"
    nov2_observed = json.loads(nov2_path.read_text()) if nov2_path.exists() else None

    results = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "methodology_note": (
            "Observed reserve utilization and available cash are derived directly from Lendwise "
            "Stellar Mainnet Blend Fixed v2.1 hourly series. Wait-mode fill rates, manual-retry "
            "schedule comparisons (rolling starts, blocked-run onsets, and strictly non-overlapping "
            "24h windows), Pre/Post-Dec 11 regime splits, Early-mode escape rates, competing-withdrawal "
            "sensitivity, and bad-debt floor outcomes are SIMULATED over that historical data and "
            "must not be conflated with live Mainnet usage."
        ),
        "observed_mainnet_reserves": observed,
        "regime_split_dec11": regime_split_dec11,
        "observed_nov2_ledger_archive_available": nov2_observed is not None,
        "simulated_wait_mode": simulated_wait,
        "simulated_wait_vs_manual_retry": simulated_wait_vs_manual,
        "simulated_early_mode": simulated_early,
        "simulated_payout_floor_vs_bad_debt": simulate_payout_floor_protection(),
    }

    out_json = EVIDENCE_DIR / "blend-backtest-results.json"
    out_json.write_text(f"{json.dumps(results, indent=2)}\n", encoding="utf-8")

    out_png = EVIDENCE_DIR / "blend-backtest-summary.png"
    generate_chart(series_by_asset, results, out_png)

    print(f"Saved backtest results -> {out_json}")
    print(f"Saved backtest chart   -> {out_png}")
    for asset in ("USDC", "EURC", "XLM"):
        obs = observed[asset]
        print(
            f"[{asset}] observed={obs['observed_hours']}h | peak={obs['peak_utilization_pct']:.2f}% | "
            f">=90%:{obs['hours_gte_90_pct']}h | >=95%:{obs['hours_gte_95_pct']}h | "
            f"min_cash={obs['min_available_cash']:,.2f} {asset}"
        )


if __name__ == "__main__":
    main()
