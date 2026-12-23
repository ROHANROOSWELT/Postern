"""Render the market evidence figure. Requires matplotlib."""

import csv
import json
from datetime import datetime, timedelta
from pathlib import Path

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter, StrMethodFormatter

DATA = Path(__file__).resolve().parents[2] / "docs/evidence"
with (DATA / "blend-fixed-v21-usdc-hourly.csv").open() as file:
    readings = [(datetime.fromisoformat(row["hour_utc"]), float(row["utilization"])) for row in csv.DictReader(file)]
archive = json.loads((DATA / "blend-fixed-v21-usdc-archive-scan.json").read_text())
sequence = json.loads((DATA / "blend-fixed-v21-usdc-ledger-sequence.json").read_text())
withdrawals = [row for row in sequence if row["poolEvents"][0][0][0] == "withdraw_collateral"]

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "text.color": "#17261e",
    "axes.labelcolor": "#17261e",
    "xtick.color": "#4a5b52",
    "ytick.color": "#4a5b52",
    "axes.titleweight": "bold",
})
fig = plt.figure(figsize=(12.3, 8.2), facecolor="#f6f7f1")
grid = fig.add_gridspec(2, 2, left=.085, right=.965, top=.83, bottom=.12, hspace=.58, wspace=.29)
hourly = fig.add_subplot(grid[0, :])
cash = fig.add_subplot(grid[1, 0])
detail = fig.add_subplot(grid[1, 1])

def style(ax):
    ax.set_facecolor("#fcfdf8")
    ax.spines[["top", "right", "left"]].set_visible(False)
    ax.spines["bottom"].set_color("#acb9af")
    ax.tick_params(axis="both", length=0, labelsize=9)
    ax.set_axisbelow(True)
    ax.grid(axis="y", color="#e0e7dc", linewidth=.8)

fig.text(.085, .945, "Blend Fixed v2.1 USDC", fontsize=25, weight="bold")
fig.text(.085, .898, "Seven periods of high utilization and one on-chain collateral unwind", fontsize=12, color="#4a5b52")

style(hourly)
dates, utilization = zip(*readings)
hourly.plot(dates, utilization, color="#3c6d58", linewidth=1.2)
hourly.axhline(.95, linestyle="--", linewidth=1.1, color="#b64e32")
above = [(d, r) for d, r in readings if r > .95]
hourly.scatter(*zip(*above), color="#b64e32", s=8, zorder=3)
hourly.set_ylim(0, 1.055)
hourly.yaxis.set_major_formatter(PercentFormatter(xmax=1))
hourly.xaxis.set_major_locator(mdates.WeekdayLocator(interval=2))
hourly.xaxis.set_major_formatter(mdates.DateFormatter("%b %d"))
hourly.set_ylabel("Utilization")
hourly.set_title("43 of 1,802 indexed hourly readings exceeded 95%", loc="left", pad=11, fontsize=11)

style(cash)
style(detail)
for ax in (cash, detail):
    ax.set_ylabel("Pool cash (USDC)")
    ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
    ax.set_ylim(0, 2380)
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%H:%M"))
    ax.set_xlabel("Nov 2, 2026 · UTC")

changes = [
    (datetime.fromisoformat(row["utc"]), int(row["amount"]) / 10**7)
    for entry in archive["matchingLedgers"]
    for row in entry["records"]
    if row["type"] == "pool-usdc-balance" and row["entryChange"] == "ledgerEntryUpdated"
]
first = datetime.fromisoformat("2026-11-02T09:37:29Z")
end = datetime.fromisoformat("2026-11-02T12:14:00Z")
observed = [(t, balance) for t, balance in changes if first <= t <= end]
observed.append((end, observed[-1][1]))
cash.step(*zip(*observed), where="post", color="#3c6d58", linewidth=1.8)
cash.axvspan(first, datetime.fromisoformat(sequence[0]["utc"]), color="#e5eddf", zorder=0)
cash.set_xlim(first, end)
cash.xaxis.set_major_locator(mdates.MinuteLocator(byminute=[0, 30]))
cash.set_title("Cash stayed near 54 USDC for 2½ hours", loc="left", pad=11, fontsize=11)
cash.annotate("53.88 USDC", xy=(first + timedelta(minutes=30), 54), xytext=(0, 14), textcoords="offset points", fontsize=9)

zoom = [(datetime.fromisoformat(sequence[0]["utc"]) - timedelta(seconds=10), 53.8808176)]
zoom += [(t, balance) for t, balance in observed if t > zoom[0][0]]
detail.step(*zip(*zoom), where="post", color="#3c6d58", linewidth=1.8)
detail.set_xlim(zoom[0][0], end)
detail.xaxis.set_major_locator(mdates.MinuteLocator(interval=1))
detail.set_title("One position repaid and withdrew in steps", loc="left", pad=11, fontsize=11)
for record in withdrawals:
    current = datetime.fromisoformat(record["utc"])
    outflow = int(record["poolEvents"][0][1][0]) / 10**7
    balance = int(record["cashChanges"][-1][1]) / 10**7
    detail.scatter(current, balance, color="#b64e32", s=16, zorder=4)
    detail.annotate(f"−{outflow:,.0f}", (current, balance), xytext=(0, -15), textcoords="offset points",
                    ha="center", fontsize=8, color="#9b3e2a")

fig.text(.085, .045, "Sources: Lendwise hourly series and the public Stellar ledger archive. All three highlighted withdrawals belong to one position.",
         color="#4a5b52", fontsize=8.7)
fig.savefig(DATA / "blend-usdc-liquidity.png", dpi=135)
