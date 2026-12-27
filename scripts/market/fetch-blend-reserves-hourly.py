#!/usr/bin/env python3
"""Fetch 90-day Stellar Mainnet hourly reserve series (USDC, XLM, EURC) for Blend Fixed v2.1.

Uses the public Lendwise GraphQL API (same verified source as scripts/market/blend-usdc-hourly.py)
to capture observed hourly supply, borrow, available cash, USD values, and utilization rates.

Usage:
    python3 scripts/market/fetch-blend-reserves-hourly.py
"""

import csv
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ENDPOINT = "https://lendwise.fi/api/graphql"
POOL_ID = "cbakazuejbafa2dcgbrs2wkjt3fnimjbhtfl76ay7xmaveinqnniqwao"

RESERVES = {
    "usdc": {
        "asset": "USDC",
        "product_id": f"blend:v2.1:stellar:pool:{POOL_ID}:ccw67tszv3sss2hxmbq5jfgckjnxkzm7uquwuzputhxstzleo7sjmi75:borrow",
    },
    "xlm": {
        "asset": "XLM",
        "product_id": f"blend:v2.1:stellar:pool:{POOL_ID}:cas3j7gylgxmf6tdjbbyyse3hq6bbsmlnuq34t6tzmymw2evh34xowma:borrow",
    },
    "eurc": {
        "asset": "EURC",
        "product_id": f"blend:v2.1:stellar:pool:{POOL_ID}:cdtkpwplourqa2sgtktuqowrcbzeorb4bwbomj3d3ztqqsge5f6jbqlv:borrow",
    },
}

START = datetime(2026, 9, 25, tzinfo=timezone.utc)
END = datetime(2026, 12, 25, tzinfo=timezone.utc)
STEP = timedelta(days=4)

QUERY = """
query PosternReserveHourly($asset: String!, $from: String!, $to: String!, $skip: Int!) {
  borrowApyHourly(
    filters: {chainId: -1, asset: $asset, from: $from, to: $to}
    first: 100, skip: $skip, orderBy: time, orderDirection: asc
  ) {
    items {
      productId
      hour
      market {
        utilizationRate
        supplyAssets
        borrowAssets
      }
    }
    pagination { countTotal }
  }
}
"""


def fetch_page(asset: str, start: datetime, end: datetime, skip: int):
    variables = {
        "asset": asset,
        "from": start.isoformat(),
        "to": (end - timedelta(seconds=1)).isoformat(),
        "skip": skip,
    }
    req = Request(
        ENDPOINT,
        data=json.dumps({"query": QUERY, "variables": variables}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "Postern historical backtest"},
    )
    for attempt in range(6):
        try:
            with urlopen(req, timeout=25) as resp:
                result = json.load(resp)
            if result.get("errors"):
                raise ValueError(result["errors"])
            sleep(0.2)
            return result["data"]["borrowApyHourly"]
        except HTTPError as err:
            if err.code == 429 and attempt < 5:
                sleep(3.0 * (attempt + 1))
                continue
            if attempt == 5:
                raise
            sleep(2**attempt)
        except OSError:
            if attempt == 5:
                raise
            sleep(2**attempt)


def fetch_window(args):
    asset, start = args
    end = min(start + STEP, END)
    rows = []
    while True:
        page = fetch_page(asset, start, end, len(rows))
        total = page["pagination"]["countTotal"]
        items = page["items"]
        if not items and len(rows) < total:
            raise ValueError(f"Incomplete pagination for {asset} at {start}")
        rows.extend(items)
        if len(rows) >= total:
            return rows


def fetch_reserve(key: str, cfg: dict, out_dir: Path):
    windows = []
    cur = START
    while cur < END:
        windows.append((cfg["asset"], cur))
        cur += STEP

    hours = {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        for batch in pool.map(fetch_window, windows):
            for row in batch:
                if row["productId"] != cfg["product_id"]:
                    continue
                m = row["market"] or {}
                util = m.get("utilizationRate")
                sup = m.get("supplyAssets")
                bor = m.get("borrowAssets")
                if util is None or sup is None or bor is None:
                    continue
                avail = max(0.0, float(sup) - float(bor))
                hours[row["hour"]] = (
                    row["hour"],
                    f"{float(util):.8f}",
                    f"{float(sup):.7f}",
                    f"{float(bor):.7f}",
                    f"{avail:.7f}",
                )

    out_path = out_dir / f"blend-v2.11-{key}-hourly-full.csv"
    with out_path.open("w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(
            (
                "hour_utc",
                "utilization",
                "supply_assets",
                "borrow_assets",
                "available_cash",
            )
        )
        for h in sorted(hours):
            w.writerow(hours[h])

    utils = [float(hours[h][1]) for h in hours]
    gt90 = sum(1 for u in utils if u >= 0.90)
    gt95 = sum(1 for u in utils if u >= 0.95)
    gt99 = sum(1 for u in utils if u >= 0.99)
    peak = max(utils) if utils else 0.0
    print(
        f"[{cfg['asset']}] {len(hours)} hourly rows -> {out_path.name} | "
        f"peak={peak*100:.2f}% | >=90%:{gt90}h | >=95%:{gt95}h | >=99%:{gt99}h"
    )


def main():
    root = Path(__file__).resolve().parents[2]
    out_dir = root / "docs" / "evidence"
    out_dir.mkdir(parents=True, exist_ok=True)
    for key, cfg in RESERVES.items():
        fetch_reserve(key, cfg, out_dir)


if __name__ == "__main__":
    main()
