# Blend utilization sample

Queried 24 December 2026 (IST). The window covers the 90 complete UTC days from 25 September through 23 December. DefiLlama listed five Stellar reserves under `blend-pools-v2` when queried. Each had one usable observation per day. Utilization here is DefiLlama's reported total borrow divided by reported total supply for a reserve at the same timestamp.

| Pool | Reserve | Daily observations | Peak utilization | UTC date of peak | Observations above 95% |
| --- | --- | ---: | ---: | --- | ---: |
| Fixed | USDC | 90 | 80.96% | Sep 27 | 0 |
| Fixed | XLM | 90 | 3.42% | Dec 23 | 0 |
| Fixed | EURC | 90 | 68.44% | Nov 20 | 0 |
| YieldBlox | USDC | 90 | 84.69% | Oct 3 | 0 |
| YieldBlox | XLM | 90 | 7.85% | Oct 20 | 0 |

I also checked Lendwise's Hubble-derived hourly snapshots where they overlapped this window. All three reserves in the retired Fixed v2 pool had 288 observations, and all three in Fixed v2.1 had 202. Those 1,470 hourly observations contained no value above 95%. The pools and hours overlap the broader question in limited ways. These counts cannot be combined into an estimate of how long Blend reserves were illiquid. [Published CSV files and reconstruction methodology](https://github.com/lendwise-fi/lendwise/tree/testnet/docs/data/stellar-history)

The daily sample covers currently listed series. It can miss unlisted reserves, retired markets, and brief cash shortages. Neither sample measures cash directly or counts failed withdrawals. A network-wide count of Blend error 1207 would require historical diagnostic data and a check that the failed call was a withdrawal. Lender interviews and willingness to pay for a watcher remain unverified.

## Reproduce the daily calculation

Requires Python 3 and internet access. Pool IDs pin the five series even if the listing changes. [Series listing](https://yields.llama.fi/pools)

```python
import json
from urllib.request import urlopen

pools = {
    "Fixed USDC": "ecf788e3-d2ef-4fdd-9ece-8a2d96226ddf",
    "Fixed XLM": "e8a6579f-75bd-4b55-9084-de31affed8e2",
    "Fixed EURC": "3a61420f-6f6e-45f9-accc-8d23f5a32d33",
    "YieldBlox USDC": "48c597dc-9367-4b4a-aa10-49b9755c4c2e",
    "YieldBlox XLM": "2d401ed8-2ced-4116-bda9-deb9058d423d",
}
for name, pool in pools.items():
    with urlopen(f"https://yields.llama.fi/chartLendBorrow/{pool}", timeout=15) as response:
        series = json.load(response)["data"]
    ratios = {}
    for row in series:
        day = row["timestamp"][:10]
        supplied = row.get("totalSupplyUsd")
        borrowed = row.get("totalBorrowUsd")
        if "2026-09-25" <= day < "2026-12-24" and supplied and borrowed is not None:
            ratios[day] = borrowed / supplied
    peak = max(ratios, key=ratios.get)
    print(name, len(ratios), peak, f"{ratios[peak]:.2%}",
          sum(ratio > 0.95 for ratio in ratios.values()))
```
