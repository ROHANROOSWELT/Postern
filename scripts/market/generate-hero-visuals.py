#!/usr/bin/env python3
"""Generate publication-grade RAL 7035 visual proof assets for Postern README & DoraHacks BUIDL.

1. docs/evidence/postern-hero-comparison.png
   - 16:9 DoraHacks Cover & README Hero Banner:
     Highlights the single clearest differentiator: Plain Pre-Signed Exit silently taking 600 PUSD
     (-400 PUSD permanent loss, real Testnet tx 014220...) vs. Postern refusing below 990 PUSD
     (#10 GainBelowFloor) and keeping the full deposit intact.
2. docs/evidence/postern-fail-retry-flow.png
   - 3-panel visual showing Tx 1 (FAILED @ 0 cash, auth preserved) -> Repayment ->
     Tx 2 (Different fee payer submits byte-identical auth -> +1,000 PUSD direct to lender).

Usage:
    python3 scripts/market/generate-hero-visuals.py
"""

from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "docs" / "evidence"
OUT_DIR.mkdir(parents=True, exist_ok=True)

# Exact RAL 7035 Titanium Dark Palette
BG = "#0B0D0C"
CARD = "#141816"
CARD_ALT = "#1A1F1C"
BORDER = "#323A35"
RAL7035 = "#CBD0CC"
FG = "#F2F4F3"
MUTED = "#929A95"
SUCCESS = "#94D2BD"
WARN = "#E9C46A"
DANGER = "#F28482"


def add_box(ax, x, y, w, h, fc=CARD, ec=BORDER, lw=1.4, r=0.025):
    patch = FancyBboxPatch(
        (x, y),
        w,
        h,
        boxstyle=f"round,pad=0.0,rounding_size={r}",
        facecolor=fc,
        edgecolor=ec,
        linewidth=lw,
        transform=ax.transAxes,
    )
    ax.add_patch(patch)


def generate_hero_comparison():
    fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
    ax = fig.add_axes([0, 0, 1, 1], facecolor=BG)
    ax.set_axis_off()

    # Subtle top pill
    add_box(ax, 0.05, 0.875, 0.34, 0.055, fc=CARD_ALT, ec=BORDER, lw=1.2, r=0.027)
    ax.text(
        0.068,
        0.902,
        "POSTERN  ·  STELLAR PROTOCOL 30  ·  ZERO CUSTODY",
        color=RAL7035,
        fontsize=10.5,
        fontweight="bold",
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )

    add_box(ax, 0.72, 0.875, 0.23, 0.055, fc=CARD_ALT, ec=BORDER, lw=1.2, r=0.027)
    ax.text(
        0.835,
        0.902,
        "postern-phi.vercel.app",
        color=SUCCESS,
        fontsize=10.5,
        fontweight="bold",
        family="monospace",
        ha="center",
        va="center",
        transform=ax.transAxes,
    )

    # Headline
    ax.text(
        0.05,
        0.79,
        "Auto-exit limit orders with a guaranteed payout floor.",
        color=FG,
        fontsize=28,
        fontweight="bold",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.05,
        0.725,
        "Sign once offline. Any relayer lands your exit on unmodified Blend V2 & SEP-56 pools — or it reverts atomically.",
        color=MUTED,
        fontsize=14,
        va="center",
        transform=ax.transAxes,
    )

    # Left Card: Plain Pre-Signed Withdrawal (DANGER)
    add_box(ax, 0.05, 0.19, 0.43, 0.47, fc="#181212", ec="#6B3232", lw=2.0, r=0.025)
    add_box(ax, 0.075, 0.585, 0.23, 0.045, fc="#2E1818", ec=DANGER, lw=1.0, r=0.022)
    ax.text(
        0.19,
        0.607,
        "PLAIN PRE-SIGNED EXIT",
        color=DANGER,
        fontsize=10.5,
        fontweight="bold",
        family="monospace",
        ha="center",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.075,
        0.52,
        "Silently accepts a 40% haircut",
        color=FG,
        fontsize=18,
        fontweight="bold",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.075,
        0.44,
        "600 PUSD",
        color=DANGER,
        fontsize=38,
        fontweight="bold",
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.075,
        0.37,
        "-400 PUSD permanent loss · Position closed",
        color="#F7B3B2",
        fontsize=12.5,
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.075,
        0.295,
        "After a 400 PUSD bad-debt write-off (same starting state as\n"
        "Blend V2 apply_withdraw clamping), an ordinary pre-signed\n"
        "withdrawal executes at 600 PUSD and burns 100% of shares.",
        color=MUTED,
        fontsize=11,
        va="center",
        linespacing=1.45,
        transform=ax.transAxes,
    )
    ax.text(
        0.075,
        0.215,
        "Live Testnet Proof: tx 0142201d…84011b (Ledger #6,406,663)",
        color=DANGER,
        fontsize=10,
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )

    # Right Card: Postern Protected Exit (RAL 7035 + SUCCESS)
    add_box(ax, 0.52, 0.19, 0.43, 0.47, fc="#131916", ec=RAL7035, lw=2.2, r=0.025)
    add_box(ax, 0.545, 0.585, 0.25, 0.045, fc="#1D2722", ec=SUCCESS, lw=1.0, r=0.022)
    ax.text(
        0.67,
        0.607,
        "POSTERN  (990 PUSD FLOOR)",
        color=SUCCESS,
        fontsize=10.5,
        fontweight="bold",
        family="monospace",
        ha="center",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.545,
        0.52,
        "Refuses haircut · Preserves position",
        color=FG,
        fontsize=18,
        fontweight="bold",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.545,
        0.44,
        "0 LOSS",
        color=RAL7035,
        fontsize=38,
        fontweight="bold",
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.545,
        0.37,
        "Reverts #10 GainBelowFloor · Deposit & auth stay intact",
        color=SUCCESS,
        fontsize=12.5,
        va="center",
        transform=ax.transAxes,
    )
    ax.text(
        0.545,
        0.295,
        "Postern enforces after_balance - before_balance >= min_gain\n"
        "atomically on Soroban. Below 990 PUSD, the withdrawal rolls\n"
        "back completely — zero custody, zero admin keys, CAP-85 pinned.",
        color=MUTED,
        fontsize=11,
        va="center",
        linespacing=1.45,
        transform=ax.transAxes,
    )
    ax.text(
        0.545,
        0.215,
        "Controlled Fixture Preflight Refusal · Verified via npm run verify",
        color=SUCCESS,
        fontsize=10,
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )

    # Bottom Proof Strip (3 verified real facts)
    add_box(ax, 0.05, 0.055, 0.90, 0.10, fc=CARD, ec=BORDER, lw=1.2, r=0.02)
    stats = [
        (0.08, "LIVE UNMODIFIED BLEND V2", "tx e5850330…38b4aa · +4 XLM · 0.00619 XLM fee"),
        (0.39, "BYTE-IDENTICAL RETRY PROOF", "Fail 602ea9… → Different relayer lands 284213… (+1k PUSD)"),
        (0.72, "OFFLINE AUDITABLE + SDK", "npm run verify (~2s) · 75 Tests · @postern/sdk v0.1.15"),
    ]
    for x0, k, v in stats:
        ax.text(x0, 0.122, k, color=RAL7035, fontsize=9.5, fontweight="bold", family="monospace", va="center", transform=ax.transAxes)
        ax.text(x0, 0.083, v, color=MUTED, fontsize=9.5, va="center", transform=ax.transAxes)

    out_path = OUT_DIR / "postern-hero-comparison.png"
    fig.savefig(out_path, dpi=180, facecolor=BG)
    plt.close(fig)
    print(f"Saved {out_path}")


def generate_fail_retry_flow():
    fig = plt.figure(figsize=(16, 5.4), dpi=180, facecolor=BG)
    ax = fig.add_axes([0, 0, 1, 1], facecolor=BG)
    ax.set_axis_off()

    ax.text(
        0.04,
        0.90,
        "HOW POSTERN LANDS AN EXIT ACROSS A LIQUIDITY CRUNCH  (VERIFIED PUBLIC TESTNET RECEIPTS)",
        color=RAL7035,
        fontsize=12.5,
        fontweight="bold",
        family="monospace",
        va="center",
        transform=ax.transAxes,
    )

    panels = [
        (
            0.04,
            "1. FAIL AT 500 PUSD CASH (AUTH PRESERVED)",
            DANGER,
            "Ledger #6,406,644 · FAILED (#10)",
            "Relayer A (GBFLNE…KLA3) submits\n"
            "lender's signed exit while pool cash\n"
            "is only 500 PUSD (< 1,000 floor).\n\n"
            "Soroban rolls back atomically:\n"
            "• Deposit stays intact\n"
            "• Signed auth & nonce stay valid",
            "tx 602ea906…7a0b26",
        ),
        (
            0.365,
            "2. LIQUIDITY RETURNS ON-CHAIN",
            WARN,
            "Ledgers #6,406,645–6,406,648",
            "Borrower repays debt into the pool,\n"
            "restoring full liquidity.\n\n"
            "Lender NEVER has to re-sign, stay\n"
            "online, or hand over private keys.\n\n"
            "Target Wasm hash is re-checked\n"
            "on-chain via Protocol 28/30 CAP-85.",
            "Contract CBXSEN44…WETQH",
        ),
        (
            0.69,
            "3. DIFFERENT RELAYER LANDS PAYOUT",
            SUCCESS,
            "Ledger #6,406,649 · SUCCESS (+1,000 PUSD)",
            "Unrelated Relayer B (GCA2QR…BWP4)\n"
            "submits the BYTE-IDENTICAL signed\n"
            "SorobanAuthorizationEntry XDR.\n\n"
            "• +1,000 PUSD settles directly to lender\n"
            "• Ticket marked Used (replay blocked)\n"
            "• Replay fails closed with #5",
            "tx 28421319…af7cb03",
        ),
    ]

    for x0, title, accent, sub, body, footer in panels:
        add_box(ax, x0, 0.08, 0.275, 0.74, fc=CARD, ec=accent, lw=1.8, r=0.025)
        ax.text(x0 + 0.018, 0.76, title, color=accent, fontsize=10, fontweight="bold", family="monospace", va="center", transform=ax.transAxes)
        ax.text(x0 + 0.018, 0.69, sub, color=FG, fontsize=10.4, fontweight="bold", va="center", transform=ax.transAxes)
        ax.text(x0 + 0.018, 0.41, body, color=MUTED, fontsize=10.2, va="center", linespacing=1.42, transform=ax.transAxes)
        add_box(ax, x0 + 0.018, 0.115, 0.239, 0.07, fc=CARD_ALT, ec=BORDER, lw=1.0, r=0.018)
        ax.text(x0 + 0.137, 0.15, footer, color=RAL7035, fontsize=9.8, family="monospace", ha="center", va="center", transform=ax.transAxes)

    # Arrows between panels
    for ax_x in (0.33, 0.655):
        ax.text(ax_x, 0.45, "→", color=RAL7035, fontsize=28, fontweight="bold", ha="center", va="center", transform=ax.transAxes)

    out_path = OUT_DIR / "postern-fail-retry-flow.png"
    fig.savefig(out_path, dpi=180, facecolor=BG)
    plt.close(fig)
    print(f"Saved {out_path}")


if __name__ == "__main__":
    generate_hero_comparison()
    generate_fail_retry_flow()
