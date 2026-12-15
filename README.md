# Fabriq Longtail

Would LP fees have paid for the risk? Test a Solana pool, compare the same deposit across venues and track a paper position without a wallet.

**A $1,000 PUMP/SOL position lost $12.50 but beat holding by $5.55.** [Repeat the decision over 30 earlier days](https://longtail.fabriq.trade/example#daily) with hourly CoinGecko data. With 100 historical Solana snapshots, LP beat holding on 21 days but finished just **$0.85 ahead in total**. Only 13 positions made money. [Apply the 24-hour replay’s 17.49 bps swap estimate](https://longtail.fabriq.trade/example?bps=17.49#daily) across the same entries and LP trails holding by **$3.62**.

[Try the interactive example](https://longtail.fabriq.trade/example) · [Open Discovery](https://longtail.fabriq.trade) · [Load this setup with fresh data](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=1440&capital=1000&end=1797278400000&costUsd=1.65&low=0.00236513954&high=0.00249736032&fixed=0.05&bps=16)

![The 24-hour interactive PUMP/SOL example with editable costs and range outcomes](docs/example.png)

## One decision in three minutes

1. **Would you have been better off holding?** [Open the saved PUMP/SOL replay](https://longtail.fabriq.trade/example). Leave Balanced selected. The dashed line tracks the original tokens. Select **Difference** to see the LP start $1.65 behind after costs and finish $5.55 ahead. It earned $8.18 in fees and lost $0.99 to impermanent loss. Each amount rounds separately.
2. **Would a tighter range have helped?** Choose Aggressive. Orange marks time outside the range. It stayed active only 29.7% of the day versus 87.1% for Balanced. Its estimated $6.10 of fees put it $2.16 ahead of holding.
3. **Would the edge survive higher costs?** Keep Aggressive selected and click [**Test 37 bps**](https://longtail.fabriq.trade/example?range=Aggressive&bps=37), just below the swap cost that would erase the advantage. The indexed margin falls to +$0.06. Open **CoinGecko check** and keep the 87% LP share. Replacing fees alone gives +$0.19. Using CoinGecko’s exit price too gives −$0.09. Both headline estimates are within one basis point of holding, a near tie.

The fixed window runs from 13 Dec at 20:00 UTC to 14 Dec 2026 at 20:00 UTC. It uses 100 historical pool snapshots. Of 1,440 minutes, 483 carried the last mark and 57 used reserve estimates. The saved example runs locally without consuming provider credits.

## Run it locally

Install [Bun](https://bun.sh) 1.3 or later. The standalone checkout uses the hosted Longtail API by default. You need no credentials, wallet, database or private Fabriq services to run the UI.

```sh
git clone https://github.com/Q6Crypto/fabriq-longtail.git
cd fabriq-longtail
bun install --frozen-lockfile
bun run dev
```

Open [http://127.0.0.1:3036](http://127.0.0.1:3036) using that exact origin. Once Next.js is running you can explore [the frozen replay](http://127.0.0.1:3036/example) without access to an external API. To point the UI elsewhere, copy `.env.example` to `apps/longtail/.env.local` and change `NEXT_PUBLIC_LONGTAIL_API` before starting Next.js.

```sh
bun run check-types
bun run test
bun run verify-replay apps/longtail/public/pump-day.json
```

**Run the backend offline.** Start `bun run dev:replay` and open the [replay index](http://127.0.0.1:3042/v1/example). Six verified captures cover Orca, Raydium and Meteora. Edit the deposit or range in a simulation URL to recalculate locally.

**Bring your own window.** Download a replay from any supported live pool or use **JSON** on a saved venue card. Run `bun run dev:replay --files-only my-replay.json` to serve that capture alone. Omit `--files-only` to include the bundled examples. Files stay on your machine. The worker reads them at startup and verifies each checksum, token balance and result. The checksum cannot authenticate the source data.

All six examples split costs into a $0.05 fixed charge and a swap rate. Edit only `capital` in the generated URL to resize. For example, $212.82 in the Balanced PUMP day incurs $0.390512 in costs and returns −$2.69 net. An explicit `costUsd` overrides the total. Review that total on older imports without a cost breakdown. `sharedExit` reports any selected common valuation alongside the original pool’s close.

For an optional online check, run `bun run verify-ranges`. It checks the two primary 24-hour replays against CoinGecko history through the hosted candles endpoint. It reproduces pre-entry sample digests, range choices, stress scenarios, volume calculations and all 180 daily positions across two pools and three profiles. A provider correction can change this check. The offline captures stay fixed.

## How CoinGecko API is used

[Powered by CoinGecko API](https://www.coingecko.com/en/api). [Pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) supplies the price chart, three pre-entry ranges, downside sizing and a second estimate of fees and closing value. [Top pools](https://docs.coingecko.com/reference/top-pools-contract-address) ranks pools matched to Solana addresses and both token mints.

- **[What if you opened a fresh position every day?](https://longtail.fabriq.trade/example#daily)** At each midnight UTC, fit a new range from the previous 24 hours of CoinGecko data. Estimate each hour’s share of fees using the latest available Helius sample when that hour began. The 30 separate $1,000 Balanced PUMP entries lost $328.20 together, versus $329.05 for holding. [Use one fixed depth instead](https://longtail.fabriq.trade/example?liquidity=fixed#daily) and LP falls $51.37 behind. Download both CSVs to check each interval. [Method and assumptions](docs/methods.md#thirty-separate-entries).
- **[Check the daily model](https://longtail.fabriq.trade/example?range=Aggressive#entry-windows)** against the 24-hour replay. Both endpoint prices fall inside Aggressive’s range. Daily closes imply $22.45 in fees. Five-minute CoinGecko data gives $6.24, close to Fabriq’s $6.10. The missed crossings change which range looks best.

<details>
<summary>More examples with volume limits, loss budgets and venue comparisons</summary>

- **[How much competition erases the advantage?](https://longtail.fabriq.trade/example#daily)** The median entry beat holding by $2.20, but the average was just $0.03 ahead. An increase of about 0.34% in competing liquidity erases that margin. [Double the sampled liquidity](https://longtail.fabriq.trade/example?depth=2#daily) and 14 entries beat holding, with LP trailing by $122.75 overall.
- **[Does higher volume change the answer?](https://longtail.fabriq.trade/example#entry-windows)** For Balanced PUMP, limiting each day’s fee-bearing volume to the replay’s $1.36M gives a median of −$1.78 versus holding across 180 prior moves. [Set $2.2M](https://longtail.fabriq.trade/example?cap=2200000#entry-windows) and the median becomes a near tie at +$0.04. [Median day](https://longtail.fabriq.trade/example?cap=median#entry-windows) gives +$0.43. If the gap between the five-minute and daily fee estimates repeated, that median would fall to −$0.81. **Full volume** gives +$4.73 before this stress test.
- **[Try 30 days on xSOL](https://longtail.fabriq.trade/example?pool=xsol&horizon=30#entry-windows)**. With a 30-day range fit and the daily cap, just 5 of 58 windows made money. Of the 16 that matched or beat holding, 11 still lost money. Select **Full volume** to see where fees exceed the deposit. Overlapping windows and unknown competing liquidity make these estimates particularly uncertain.
- **[Size for the full 30 days](https://longtail.fabriq.trade/example?pool=xsol&capital=127.49&horizon=30#entry-windows)**. At $127.49, 50 of 58 xSOL windows exceeded $25 at a daily close before LP fees. Apply the $33.06 deposit based on the 95th percentile and two windows still exceed the budget. At $31.60 none of these windows did. Losses between closes or in future markets can be larger.
- **[Size by loss budget](https://longtail.fabriq.trade/example?drop=tail#budget)** tests the same opening inventory against earlier daily lows. With Balanced PUMP and SOL unchanged, 112 of 180 moves exceeded $25. Sizing for the 95th percentile reduces the deposit to $212.82 and leaves 9 moves over budget.
- **[Move both tokens together](https://longtail.fabriq.trade/example?paired=tail#budget)** applies PUMP and SOL returns from matching UTC closes. Here 62 of 180 moves exceeded $25. Closing prices miss intraday extremes. Both tests assume zero LP fees and include costs.
- **[Compare venues](https://longtail.fabriq.trade/example?range=Aggressive&bps=37#venues)** using the same range and costs. Try **CoinGecko** under **Exit prices**. Changing only the PUMP mark moves Orca from +$0.06 to −$0.23 versus holding. The −$0.09 check above also replaces fees. Copy the address bar to reproduce edits.

</details>

![CoinGecko pool ranking alongside same-window results across Orca, Meteora and Raydium](docs/pools.png)

Orange shares flag estimates that capture at least 5% of the pool’s recorded LP fees. The calculation assumes adding the deposit leaves volume unchanged. When sorting by fees, net P&L or performance against holding, these estimates appear last. Uncheck **Group highlighted estimates last** to see raw order. Current pool rankings can omit delisted markets. **Before entry** uses retained activity from before the test window.

## How Solana is used

Fabriq supplies the indexed swaps, pool fees, token prices and slot history. Live swaps update the chart while indexed minutes settle. The worker calls [Helius Historical Accounts](https://www.helius.dev/docs/rpc/historical-accounts) at up to 100 distinct indexed slots per replay. For each supported pool it reads pool state and, where needed, the active bin array or vaults at the same slot. A short window or unavailable history can produce fewer observations.

- **Orca Whirlpools and Raydium CLMM** use active liquidity and square-root price math. Bounds snap outward to the tick grid.
- **Meteora DLMM** distributes equal quote notional across selected bins and uses the sampled active bin composition when available.
- **Full-range pools** use a constant-product model and disable custom bounds. USD prices convert to native quote units at entry. USD equivalents move with the quote token.

Open a [real Orca example](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW) in Paper trading and select **Try a mainnet example** in the position lookup. The app checks the Whirlpool account and derives its range. Paper positions stay in this browser’s IndexedDB. The close confirmation shows any provisional fees that will remain in the saved result. No signature or transfer is required.

![A PUMP/SOL backtest showing the effective USD bounds moving with SOL](docs/pool.png)

**Check the fees.** On the saved PUMP day, CoinGecko volume implies $8.10 for Balanced assuming the 87% LP cut observed at both endpoints. Fabriq estimates $8.18. Raw Orca fee growth gives $8.11 per $1,000 of existing liquidity. The methods differ in dilution and valuation timing. [Inspect the evidence, assumptions and limitations](docs/methods.md).

## What happens in a thin pool?

Selecting xSOL in the demo opens a [$50 position](https://longtail.fabriq.trade/example?pool=xsol&size=priced). At that size, both swaps stay within the sampled ticks and the replay applies the estimated 50.59 bps.

The original [$1,000 xSOL stress test](https://longtail.fabriq.trade/example?pool=xsol) stayed active all day and trailed holding by $9.77 **assuming 25 bps of swap costs and $0.05 fixed**. At $1,000, price impact is unknown beyond the next possible change in liquidity. The $50 calculation includes $0.09 of price impact. These are model estimates.

<details>
<summary>Stress the $1,000 position with different fee splits and competition</summary>

**[Do the wins outweigh the losses?](https://longtail.fabriq.trade/example?pool=xsol#daily)** The $1,000 xSOL entries finished $229.49 behind holding despite winning 18 of 30 comparisons. This assumes all gross fees reach LPs, a peak share of 59.08% and no change in volume. [Set LP retention to 90%](https://longtail.fabriq.trade/example?pool=xsol&share=90#daily) and the shortfall grows to $264.24. The [smaller $50 entries](https://longtail.fabriq.trade/example?pool=xsol&size=priced#daily) trail by $9.36 in total with gross fees and the saved day’s estimated trading cost.

**[How much does competition matter?](https://longtail.fabriq.trade/example?pool=xsol#entry-windows)** With capped volume and the replay’s 26.6% share of active liquidity, 55 of 87 one-day scenarios match or beat holding. At a hypothetical 5% share that falls to 5. [Full volume](https://longtail.fabriq.trade/example?pool=xsol&volume=historical#entry-windows) gives 61 and 17 respectively. The chart starts on the worst window. Drag or use the arrow keys to inspect the others.

</details>

![Raydium xSOL across 30 separate $50 entries with sampled and fixed liquidity](docs/outcome.png)

## What we built from 1 December 2026

Fabriq's Solana index and live feeds existed before the hackathon. Longtail is a separate application built for this track. The new work includes Discovery, CoinGecko charts and range selection, draggable time and price bounds, historical account sampling, the replay engine, risk and venue comparisons, browser-local paper positions, Portfolio and downloadable replay verification.

This repository starts with a source export on 14 December, so development history before the export is absent. The standalone repository contains the Next.js app in `apps/longtail`, the read API in `apps/longtail-api`, the data worker in `apps/longtail-worker` and the shared math in `packages/longtail-contracts`. The public worker shows the implementation with illustrative database views and a sample stream name. Operating that backend independently requires your own compatible indexed data, stream, database and provider credentials. Private feeds, deployment settings and monorepo history are excluded. Exchange icons in the standalone checkout use letter badges. The live screenshots show the hosted app. [Vela notices](apps/longtail/public/vela-notices.txt).
