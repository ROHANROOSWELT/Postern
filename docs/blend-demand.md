# Blend market evidence

## Fixed v2.1 USDC, 90-day query

I queried the UTC date range from 25 September through 23 December 2026 and matched the exact Fixed v2.1 USDC reserve. Lendwise returned **1,802 hourly readings**, with coverage from October 9 at 17:00 to December 23 at 20:00 UTC and two missing hours within that span. **43 readings (2.39% of observed hours) exceeded 95%**, across **seven runs of consecutive hourly buckets**. Two November 2 readings registered 100%. [Lendwise API](https://lendwise.fi/docs/api/graphql) · [Captured series](evidence/blend-fixed-v21-usdc-hourly.csv) · [Episode sizes](evidence/blend-fixed-v21-usdc-episode-sizes.json)

| Date (UTC) | First–last hour starts | Readings above 95% | Peak utilization | Indexed USDC supplied during the run |
| --- | --- | ---: | ---: | ---: |
| Oct 22 | 05:00–11:00 | 7 | 99.9998% | $58.8k–$77.6k |
| Nov 2 | 08:00–13:00 | 6 | 100.00% | $43.3k–$46.8k |
| Nov 3 | 08:00–14:00 | 7 | 95.49% | $43.8k–$44.0k |
| Nov 4 | 03:00–13:00 | 11 | 97.83% | $42.8k–$43.4k |
| Nov 10 | 21:00–23:00 | 3 | 98.79% | $41.4k–$43.7k |
| Nov 12 | 18:00 | 1 | 95.06% | $42.9k |
| Dec 3 | 07:00–14:00 | 8 | 99.90% | $53.5k–$54.1k |

The deposit base was below $78k during the observed episodes. This supports targeting one reserve and a narrow first user. It leaves open how many independent lenders were blocked, how long each individual had to wait, and whether they would sign in advance. The sample starts in October because that is where this query returned readings for this reserve.

![Hourly utilization, the November 2 cash plateau, and three withdrawals from one position](evidence/blend-usdc-liquidity.png)

Reproduce the series with `python3 scripts/market/blend-usdc-hourly.py /tmp/postern-blend-hours.csv`. The script pages through the public Lendwise API in two-day windows and filters to the exact product ID. It counts adjacent observed hours, without filling gaps.

## Daily comparison and older hourly sample

Queried 24 December 2026 (IST). The query covers 90 UTC dates from 25 September through 23 December. DefiLlama listed five Stellar reserves under `blend-pools-v2` when queried. Each had one usable observation per day. Utilization here is DefiLlama's reported total borrow divided by reported total supply for a reserve at the same timestamp.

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

## Hourly follow-up on Fixed v2.1 USDC

On 24 December IST, I queried Lendwise’s hourly Stellar borrow series over the same date range and sorted by utilization. It surfaced a short period of high reported utilization for Blend Fixed v2.1 USDC on 2 November. I queried that date separately and matched the exact pool and asset IDs. The pool is `CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO`. The independent daily sample above uses DefiLlama’s listed series and different aggregation. [Lendwise API](https://lendwise.fi/docs/api/graphql) · [Historical data methodology](https://lendwise.fi/docs/guide/methodology) · [Saved query and matching records](evidence/blend-fixed-usdc-2026-11-02.json)

| Hour starting UTC | Reported utilization |
| --- | ---: |
| Nov 2, 07:00 | 92.69% |
| Nov 2, 08:00 | 99.58% |
| Nov 2, 09:00 | 99.44% |
| Nov 2, 10:00 | 100.00% |
| Nov 2, 11:00 | 100.00% |
| Nov 2, 12:00 | 98.15% |
| Nov 2, 13:00 | 96.78% |
| Nov 2, 14:00 | 90.98% |

This is an observed episode in an indexed series. Six consecutive hourly buckets exceeded 95%, and two reported 100%, with roughly $46,600 supplied in those two buckets. Hourly buckets do not resolve the exact start or end ledger or establish how many withdrawals failed. The episode establishes a reason to investigate unattended exits, and leaves lender adoption and watcher funding unverified.

**First user to test.** A lender with a direct Blend position who wants a minimum payout and can leave an exit with a wallet or independent watcher. A wallet or portfolio app with an existing lender audience is the first integration to validate. The current CLI gives that operator a working path for importing a signed file and paying only when it submits. Operator willingness, retention, and fee recovery remain open.

## What actually happened on-chain on November 2

I decoded **4,320 consecutive public Stellar ledgers** closed from 08:00 through 13:59 UTC (65264124–65268443) from the AWS-hosted Stellar ledger archive. The scan looked for committed changes to the pool’s USDC token balance and top-level Blend `submit` or `submit_with_allowance` calls requesting a withdrawal of USDC. It is a per-ledger observation of included transactions. Ordinary wallet simulations and calls into Blend through a different top-level contract are outside that count. [Stellar’s public archive description](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll)

- **Cash was about 53.88 USDC for roughly 2½ hours.** The 09:37:29 UTC ledger left the pool with 53.8808176 USDC. The next recorded cash update in the scan was at 12:09:14, when the balance rose by 1,000 USDC. [09:37 withdrawal](https://stellar.expert/explorer/public/tx/f76276173247c38b4da23862a45a92795697aec553ccd1ce0487797cb23f782b)

| Repayment landed UTC | Collateral withdrawal landed UTC | Elapsed | Withdrawn |
| --- | --- | ---: | ---: |
| 12:10:29 | 12:11:14 | 45 s | 1,500 USDC |
| 12:11:39 | 12:12:04 | 25 s | 1,500 USDC |
| 12:12:29 | 12:12:59 | 30 s | 730 USDC |

Those three repayments and withdrawals came from the **same Blend position**. This was one collateral unwind that supplied its own liquidity. It establishes the sequence and cash constraints. It leaves open whether a lender was waiting to exit, how they decided when to submit, and whether they would have used a watcher. Across the full window, seven matching direct USDC collateral withdrawals succeeded and zero matching direct requests failed on-chain. Preflight refusals are unobservable in this scan. [1,500 USDC withdrawal](https://stellar.expert/explorer/public/tx/9ecc8c62e16798d4a4c2b0f7858867abc0b9593313299052c2ccbc34701bca71) · [Second 1,500 USDC withdrawal](https://stellar.expert/explorer/public/tx/05dd1ec5b350654664781e09e290776b2e9b52d2704d67510eb5c1a48cd97de3) · [730 USDC withdrawal](https://stellar.expert/explorer/public/tx/cc70453d773ffc57e132c492e66f512cff1056ba95b8f3e82074916e696fce88)

Run `node scripts/market/verify-blend-cash-sequence.mjs` to fetch and recheck the eight selected ledgers, the token balance changes, and the unique position against the archive. A full rerun is `node scripts/market/scan-blend-window.mjs 65264124 65268444 /tmp/postern-blend-window.ndjson`. It downloads 4,320 compressed ledger objects. [Selected records](evidence/blend-fixed-v21-usdc-ledger-sequence.json) · [Full scan matches and bounds](evidence/blend-fixed-v21-usdc-archive-scan.json)

## Adoption

The proposed first channel is Smoothie, which already tracks Blend positions. The initial test is a Testnet exit action for a direct USDC supplier and a clear choice of who runs the watcher. Varial is a wallet-signing path to test, and DeFindex is a second candidate if strategy operators show stronger demand. [Source review, pilot criteria, and outreach drafts](market-field-notes.md)
