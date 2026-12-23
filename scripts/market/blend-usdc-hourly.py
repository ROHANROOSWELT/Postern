"""Download the Fixed v2.1 USDC hourly sample used by docs/blend-demand.md."""

import argparse
import csv
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

ENDPOINT = "https://lendwise.fi/api/graphql"
PRODUCT = (
    "blend:v2.1:stellar:pool:"
    "cbakazuejbafa2dcgbrs2wkjt3fnimjbhtfl76ay7xmaveinqnniqwao:"
    "ccw67tszv3sss2hxmbq5jfgckjnxkzm7uquwuzputhxstzleo7sjmi75:borrow"
)
START = datetime(2026, 9, 25, tzinfo=timezone.utc)
END = datetime(2026, 12, 24, tzinfo=timezone.utc)
STEP = timedelta(days=2)
QUERY = """
query PosternUsdc($from: String!, $to: String!, $skip: Int!) {
  borrowApyHourly(
    filters: {chainId: -1, asset: "USDC", from: $from, to: $to}
    first: 100, skip: $skip, orderBy: time, orderDirection: asc
  ) {
    items { productId hour market { utilizationRate } }
    pagination { countTotal }
  }
}
"""


def fetch_page(start, end, skip):
    variables = {
        "from": start.isoformat(),
        "to": (end - timedelta(seconds=1)).isoformat(),
        "skip": skip,
    }
    request = Request(
        ENDPOINT,
        data=json.dumps({"query": QUERY, "variables": variables}).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "Postern market research"},
    )
    for attempt in range(4):
        try:
            with urlopen(request, timeout=25) as response:
                result = json.load(response)
            if result.get("errors"):
                raise ValueError(result["errors"])
            return result["data"]["borrowApyHourly"]
        except OSError:
            if attempt == 3:
                raise
            sleep(2**attempt)


def fetch_window(start):
    end = min(start + STEP, END)
    rows = []
    while True:
        page = fetch_page(start, end, len(rows))
        total = page["pagination"]["countTotal"]
        if not page["items"] and len(rows) < total:
            raise ValueError(f"Incomplete pagination for {start}")
        rows.extend(page["items"])
        if len(rows) >= total:
            return rows


def main(output):
    windows = [START + step * STEP for step in range((END - START) // STEP)]
    hours = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for rows in pool.map(fetch_window, windows):
            for row in rows:
                ratio = row["market"]["utilizationRate"]
                if row["productId"] != PRODUCT or ratio is None:
                    continue
                if hours.setdefault(row["hour"], ratio) != ratio:
                    raise ValueError(f"Conflicting readings at {row['hour']}")

    with output.open("w", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(("hour_utc", "utilization"))
        writer.writerows(sorted(hours.items()))

    episodes = []
    for hour, ratio in sorted(hours.items()):
        if ratio > 0.95:
            hour = datetime.fromisoformat(hour)
            if episodes and hour - episodes[-1][-1] == timedelta(hours=1):
                episodes[-1].append(hour)
            else:
                episodes.append([hour])
    print(f"{len(hours)} readings, {sum(map(len, episodes))} above 95%, {len(episodes)} episodes")
    for episode in episodes:
        print(episode[0].isoformat(), episode[-1].isoformat(), len(episode))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    main(parser.parse_args().output)
