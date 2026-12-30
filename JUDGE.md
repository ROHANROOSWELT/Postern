# Postern — Judge Verification Guide (60-Second Audit)

> **Sign your Blend withdrawal once, before anything goes wrong. If an oracle price jumps or the pool stops being Active, a relayer sends it for you. The contract pays you at least the minimum you signed, or changes nothing.**
>
> Postern works on unmodified Blend v2.1 pools: no vault, no custody, no protocol fee. It is one immutable 9.7 KB contract, live on Testnet.

- **Demo Video (1m 56s, 1080p, Blend v2.1):** https://www.youtube.com/watch?v=uRVe23ncV2M
- **Live Cloud App:** https://postern-phi.vercel.app
  - **[Break-It Adversarial Lab (`#attack`)](https://postern-phi.vercel.app/#attack)** — Zero wallet, 4 live Testnet drills (poisoned oracle price, 40% bad-debt haircut, CAP-85 WASM swap, permissionless keeper tip)
  - **[Live Mainnet Blend v2.1 Inspector (`#mainnet`)](https://postern-phi.vercel.app/#mainnet)** — Check whether any Mainnet deposit could leave right now, plus live pool data (`CBAKAZUE…QWAO`) + CAP-85 pinned hashes
  - **[Blend v2.1 Portfolio Embed (`#embed`)](https://postern-phi.vercel.app/#embed)** — Zero-wallet real Blend v2.1 (`CB3447A4…A52Q`) + Azure Cloud Relayer auto-landing
- **Immutable Testnet Contract:** [`CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ`](https://stellar.expert/explorer/testnet/contract/CD36ARBPVS37JV6MFNICMOTOHFV5IPZXXT6JDOWCPGKJKBUH2QGXTCFZ) (`9,698` bytes · SHA-256 `01c994d18d1ff779abb90e5bc584223c3b5afefc317fea469a0cfeec80a5e26f`)
- **Live Cloud Relayer Health:** https://postern-phi.vercel.app/api/relayer/health (`GCENJUKUZNZGVKVAP46LVSDPGDY32G3KJS2TB3MJWFSLDSR5HGXTU5MC`)
- **Claims & Explicit Non-Claims:** [`CLAIMS.md`](CLAIMS.md)

---

## Path 0 — 1-Command Offline & Live Cryptographic Audit (~5 seconds)

```sh
npm ci && npm run verify && npm run verify -- --live
```

Verifies **100% of every receipt linked in `README.md`** (zero skipped transactions):
1. Recomputes transaction hashes & verifies Ed25519 Soroban auth signatures offline.
2. Proves **byte-identical `SorobanAuthorizationEntry` XDR** across Relayer A's on-chain failure (`533b7d…`, `#10 GainBelowFloor`) and unrelated Relayer B's success (`e01c6d…`, `+1,000 PUSD`).
3. Verifies the side-by-side **400 PUSD bad-debt write-off** (`07e944…`): plain unwrapped tx (`891a51…`) silently accepts `600 PUSD` while Postern refuses `< 990 PUSD`.
4. Verifies live **permissionless zero-custody `exit_with_tip`** (`2d4e50…`, ledger `6,464,555`): lender nets `+95 PUSD`, unrelated Relayer B earns `+5 PUSD`, `Postern` balance = `0 PUSD`, `TipReceipt` emitted.
5. Verifies **unmodified Blend v2.1** (`cf3b32…`, `51a4c3…` on `CB3447A4…A52Q`), **CAP-85 tag-swap** (`55d2f9…`), **durable cancel** (`4ba73b…`), **early mode** (`184b6e…`), and **OpenZeppelin SEP-56** (`ddb232…`).
6. `--live` confirms on-chain Testnet bytecode hash (`01c994d1…`) and queries Horizon for all key transactions with zero secret keys.

**Would the trigger have beaten the YieldBlox attacker?** (offline, real Mainnet records)
```sh
npm run replay:yieldblox   # fires 6 min 47 s before the first borrow, 0 false alarms in 14 days
```

**The same attack against real Blend v2.1 pool code** (the contracts must be built once first)
```sh
stellar contract build && cargo test real_blend_v2_1   # protected lender gets out; Postern refuses the bad-debt payout
```

**Byte-for-Byte WASM & Rust Rigor Check:**
```sh
stellar contract build && bash scripts/verify-wasm.sh --onchain
cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
cargo mutants -p postern   # 46/46 mutants killed (100%)
```

---

## Path 1 — Zero-Wallet Break-It Adversarial Lab (~25s to 1 min per drill)

1. Open **https://postern-phi.vercel.app/#attack**.
2. Click **Poison the Price**. Two lenders deposit the same amount and only one signs a Postern exit. The oracle price is pushed up 100x, the watcher sends the protected exit, the attacker borrows the rest, and the second lender cannot withdraw.
3. Click **Run Bad-Debt Haircut Drill** — injects a real 400 PUSD write-off on Testnet and compares **Postern (`#10` refusal, deposit preserved)** against a **Plain Pre-Signed Exit (`600 PUSD` paid, `-400` permanent loss)** with Stellar.Expert tx links.
4. Click **Run CAP-85 Upgrade Attack** — upgrades the pool WASM hash on-chain after signing and confirms **`#7 CodeHashMismatch`** refusal before invocation.
5. Click **Land Exit & Claim 10 PUSD Tip** — uses your browser's ephemeral throwaway keypair as an unrelated keeper to land `exit_with_tip` and receive `+10 PUSD` on Stellar.Expert while Postern holds `0`.

---

## Path 2 — Live Read-Only Mainnet Blend v2.1 Inspector ($0 XLM)

1. Open **https://postern-phi.vercel.app/#mainnet**.
2. Click **Try a large depositor**, or paste any address that lends in the pool, to see whether Blend would pay out the whole deposit right now.
3. Inspect live Stellar Mainnet RPC data for active **Blend Fixed v2.1** (`CBAKAZUE…QWAO`, `status: 0 Active`): real-time reserve cash, utilization %, pool status, and the exact **CAP-85 WASM hash (`a41fc53d…`)** vendored in `vendor/mainnet.lock`.
4. Click **Preview Exit JSON** on any reserve to inspect the exact unsigned CAP-85 pinned `ExitTerms` payload.

---

## Path 3 — Live Blend v2.1 Embed + Azure Cloud Relayer (No Wallet Required)

1. Open **https://postern-phi.vercel.app/#embed**.
2. Click **1. Supply 5 XLM (No Wallet)** to supply real Testnet XLM into unmodified **Blend v2.1** (`CB3447A4…A52Q`).
3. Arm a **Wait-Mode (`6 XLM` floor)** exit → Azure holds safely at `0` gas (`#10`) while polling → click **Top Up +2 XLM** and watch Azure's background ledger poller land **`+6 XLM`** automatically with zero manual retry.
4. Or choose **Hold Until Pool Danger**: the relayer keeps the exit and reports what it sees in the pool until a price jumps or the pool stops being Active.
