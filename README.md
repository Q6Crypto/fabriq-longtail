# Fabriq Longtail

**Would the fees have paid for the risk?** Longtail lets Solana liquidity providers compare ranges and pools against simply holding the same tokens. Try the decision with a historical deposit, then track a paper position without connecting a wallet.

[Try the interactive example](https://longtail.fabriq.trade/example) · [Open Discovery](https://longtail.fabriq.trade) · [Load this setup with fresh data](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=1440&capital=1000&end=1797278400000&costUsd=1.6500000000000001&low=0.00236513954&high=0.00249736032&fixed=0.05&bps=16)

![The 24-hour interactive PUMP/SOL example with editable costs and range outcomes](docs/example.png)

## Run it locally

Install [Bun](https://bun.sh) 1.3 or later. The standalone checkout uses the hosted Longtail API by default. You need no credentials, wallet, database or private Fabriq services to run the UI.

```sh
git clone https://github.com/Q6Crypto/fabriq-longtail.git
cd fabriq-longtail
bun install --frozen-lockfile
bun run dev
```

Open [http://127.0.0.1:3036](http://127.0.0.1:3036) using that exact origin. Once Next.js is running you can explore [the frozen replay](http://127.0.0.1:3036/example) without access to an external API. To point the UI elsewhere, copy `.env.example` to `apps/longtail/.env.local` and change `NEXT_PUBLIC_LONGTAIL_API` before starting Next.js.

From the repository root, run these checks without provider keys or network calls after installation.

```sh
bun run check-types
bun run test
bun run verify-replay apps/longtail/public/pump-day.json
bun run verify-replay docs/example-replay.json
```

To try the backend offline, run `bun run dev:replay`. Open [the local replay index](http://127.0.0.1:3042/v1/example) and follow either simulation URL. Change `capital` or the range in the query to rerun the shared pricing engine on the saved day or hour. Check [health](http://127.0.0.1:3042/health) to identify this mode. It serves only those two captured windows. Discovery and live feeds still use the hosted API.

For an optional online check, run `bun run verify-ranges`. Two read-only calls to the hosted candles endpoint reproduce the pre-entry sample digest, range choices, drawdown and the replay day’s volume estimates. A later provider correction can change this check. The two offline replay files stay fixed.

## One decision in three minutes

1. **Start with a real pool.** [Open the saved PUMP/SOL replay](https://longtail.fabriq.trade/example) on Orca. The fixed window runs from 13 December at 20:00 UTC to 14 December 2026 at 20:00 UTC. It uses 285 traded CoinGecko candles from the previous day and 100 historical account samples. Among the 1,440 minutes, 483 carried the last mark and 57 used estimated prices. The example verifies its saved file locally without consuming provider credits.
2. **Follow the money.** Balanced earned $8.18 in estimated fees. After $0.99 of impermanent loss and $1.65 in assumed costs it beat holding by **$5.55**. The overall position still lost $12.50 as its tokens fell. Figures are independently rounded.
3. **Find the tipping point.** Switch to Aggressive. The orange sections of the price chart show why it only stayed in range for 29.7% of the day. Indexed fees of $6.10 put it $2.16 ahead of holding. Under **CoinGecko volume scenario**, reduce the share kept by LPs to 50%. Now it trails by $0.65. Try the $25 loss budget with SOL flat and again with SOL down 10%. Actual losses can be larger.
4. **Compare venues.** [Open the live setup](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=1440&capital=1000&end=1797278400000&costUsd=1.6500000000000001&low=0.00236513954&high=0.00249736032&fixed=0.05&bps=16) and choose **Run simulation**. Check the violet USD limits as SOL moves. Sort Same pair by drawdown, then select CoinGecko for an independent shortlist. Explore the price checks, volume estimates and sampled Solana slots. Current rankings and updated fee rollups can change live results.
5. **Follow a position.** Supply an active Orca position address or position NFT mint under **Import an Orca range** after a backtest or in Paper trading. This optional read-only lookup copies the native range. You can also use the presets, open a paper position and close it from [Portfolio](https://longtail.fabriq.trade/portfolio). No signature is required.

![Results include fees, impermanent loss, net return, downside and the three range outcomes](docs/outcome.png)

## How CoinGecko API is used

![A PUMP/SOL backtest showing the effective USD bounds moving with SOL](docs/pool.png)

**A second way to estimate P&L.** The volume scenario replaces indexed fees with an independent calculation. Each complete candle contributes its USD volume times the stated fee tier, its estimated fraction in range and the simulated position's share of the latest active depth available at candle open. We convert highs and lows with the opening quote price, assume uniform log-price movement and let you adjust how much of the gross fee goes to LPs. The break-even percentage is the LP retention needed to match holding. It is a scenario, not an observed pool setting. The headline retains indexed LP fees.

The calculation requires complete candles, an eligible fixed-rate venue and sampled depth. Verified empty liquidity earns zero. Partial edge candles earn no fees in this scenario. We mark both baskets at the traded exit close where available. The saved day uses the last five-minute close. Live results use the exact final minute if traded. Otherwise they identify that the replay price was retained. Token quantities, quote price and costs stay fixed. The separate price check isolates the effect of changing just the exit price.

The saved example stores [pre-entry coverage counts](apps/longtail/lib/day-book.ts) and [fee opportunities by depth](apps/longtail/lib/day-volume.ts). The browser reconstructs the ranges and updates fees as capital changes without bundling the provider's candle series. The [online verifier](apps/longtail/scripts/verify-ranges.ts) checks all 285 prior traded candles and 288 replay intervals, including 12 without trades.

[Powered by CoinGecko API](https://www.coingecko.com/en/api). The worker queries [pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) in USD for the selected base mint. These candles drive the Vela chart, the default Balanced range on eligible pools and the three range comparisons. The stress test repeats the biggest peak-to-trough close decline observed before entry. It lets you shock the quote up or down, assumes zero fees earned, deducts fixed and proportional costs and solves for a deposit within the chosen scenario budget. Entry and exit are cross-checked against the completed one-minute traded closes. Differences above 1% are flagged. A missing or stale observation stays visible, with no silent substitution into P&L.

For a backtest we use completed candles **before entry** over a window matching the holding period, with a three-hour minimum. Resolution adapts to fit the window on one page. Paper presets use the previous day. We require at least 12 traded bars and a recent close. For each bar we measure the larger log distance of its high or low from the last pre-entry close. Conservative, Balanced and Aggressive use the 90th, 70th and 40th percentiles, rounded outward by the pool grid. Those levels describe past coverage. A custom range or a choice made after inspecting outcomes can introduce hindsight.

Expand a token in Discovery or select the CoinGecko tab after a replay to see [top pools for a token](https://docs.coingecko.com/reference/top-pools-contract-address) through `GET /v1/top-pools?pool=…`. We match the Solana pool address and both mints, preserve the provider's ranking and replay up to ten matches. The replay checks the largest USD close difference across aligned intervals. Where coverage and fee schedules allow, it compares candle volume times the current fee tier with indexed LP fee flow. The former is a gross fee scenario and may include protocol revenue. In keyless worker configurations, the app identifies the GeckoTerminal fallback.

![CoinGecko pool ranking alongside same-window results across Orca, Meteora and Raydium](docs/pools.png)

## How Solana is used

Fabriq supplies the indexed swaps, pool fees, token prices and slot history. Live swaps update the chart while indexed minutes settle. The worker calls [Helius Historical Accounts](https://www.helius.dev/docs/rpc/historical-accounts) at up to 100 distinct indexed slots per replay. For each supported pool it reads pool state and, where needed, the active bin array or vaults at the same slot. A short window or unavailable history can produce fewer observations.

- **Orca Whirlpools and Raydium CLMM** use active liquidity and square-root price math. Bounds snap outward to the tick grid.
- **Meteora DLMM** distributes equal quote notional across selected bins and uses the sampled active bin composition when available.
- **Full-range pools** use a constant-product model and disable custom bounds. USD prices convert to native quote units at entry. USD equivalents move with the quote token.

The optional position lookup reads a [Whirlpool position](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/position.rs) and pool at the same confirmed slot. It checks the program, account discriminator, mint-derived address, pool, orientation, spacing and nonzero liquidity before copying both ticks. Bundled positions are excluded. The deposit remains yours. The replay describes a hypothetical copy of those bounds, not the owner's historical return.

On the [PUMP/SOL pool](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW), select Paper trading, open the Orca import and choose **Try a mainnet example**. The [captured position](https://explorer.solana.com/address/8LNUpzu56S6Z1HDzUTBiNSbTHp9m5xY4EvKXoiR8uGax) spanned ticks 30,896 to 31,888 at [slot 481547184](https://explorer.solana.com/block/481547184). The [decoder test](apps/longtail-worker/src/orca-position.test.ts) reads both account slices offline. **Look up** requests current state, which may have changed or closed.

A second [one-hour fixture](docs/example-replay.json) tests an economically marginal trade. The saved [Orca pool](https://explorer.solana.com/address/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW) example covers 14 December 2026, 19:17–20:17 UTC. Its 61 account samples run from [slot 481522403](https://explorer.solana.com/block/481522403) to [slot 481538969](https://explorer.solana.com/block/481538969). An [independent integer benchmark](apps/longtail/lib/orca-reference.test.ts) reconstructs the native Q64.64 position and reconciles both the one-hour and 24-hour fee paths, including partial range crossings, minute drawdown and downsampled P&L. Open the price check to inspect sampled slots and last writes. Venue links open the pool on supported exchanges. Longtail never asks for a signature or moves funds.

## Reading the estimates

- **Fees** use indexed LP fee flow, estimated time in range and the proposed share of active liquidity. Depth carries forward until the next sample. Verified zero depth earns zero. When depth is unavailable we disclose the TVL fallback or excluded fee flow. Crossings assume uniform movement in log price. Older hourly fees are allocated to minutes by activity. Carried prices and reserve estimates are reported separately.
- **Net P&L** equals the closing value of both tokens plus estimated fees, minus deposit and round-trip costs. New setups assume half the deposit swaps each way at the pool’s displayed rate, or zero when the rate is unavailable. Enter network fees and unrecovered rent in USD, plus combined swap fees, impact and slippage in basis points of the deposit. We deduct the total once at close. There is no execution quote, compounding, rebalancing or incentive income.
- **Impermanent loss** is the closing principal less the value of holding the opening balances. Fees to match holding cover that shortfall plus costs, floored at zero. Drawdown uses every minute before chart downsampling. The half-fee and boundary scenarios are sensitivity checks. Boundary P&L holds the quote price fixed and excludes earned fees.
- **Pool selection** uses today's indexed universe and current 24-hour rankings, even for historical windows. Delisted pools may be missing. This creates selection and survivorship bias. A fixed setup link can re-fetch revised history. Use the saved JSON for an exact replay.
- **Entry sensitivity** splits one replay into four equal, consecutive positions using the same native range. Each gets a fresh deposit, its own opening inventory and one round of costs. Up to three trailing minutes are omitted for equal lengths. These are shorter holding periods, not four independent market regimes. The saved Balanced position beat holding over 24 hours, but no six-hour window led by more than one basis point.
- **Paper positions** live in IndexedDB on this browser. Clearing site data removes them. When the app is open, it catches up from the last checkpoint and settles completed minutes with the same depth-share model. The unsettled interval uses a provisional trailing fee estimate. Closing saves the displayed valuation, including any provisional fees. Paper P&L reserves the configured round-trip costs once, including while open. Older saved positions without costs keep a zero budget.

**Download replay** saves the inputs, indexed minute series, sampled accounts and outputs. Run `bun run verify-replay <file.json>` to check the SHA-256 checksum, recalculate the position and reconcile the token balances. The checksum detects accidental edits. It cannot authenticate market data or prove a real position earned these returns.

## What we built from 1 December 2026

Fabriq's Solana index and live feeds existed before the hackathon. Longtail is a separate application built for this track. The new work includes Discovery, CoinGecko charts and range selection, draggable time and price bounds, historical account sampling, the replay engine, risk and venue comparisons, browser-local paper positions, Portfolio and downloadable replay verification.

This repository starts with a source export on 14 December, so development history before the export is absent. The standalone repository contains the Next.js app in `apps/longtail`, the read API in `apps/longtail-api`, the data worker in `apps/longtail-worker` and the shared math in `packages/longtail-contracts`. The public worker shows the implementation with illustrative database views and a sample stream name. Operating that backend independently requires your own compatible indexed data, stream, database and provider credentials. Private feeds, deployment settings and monorepo history are excluded. Exchange icons in the standalone checkout use letter badges. The live screenshots show the hosted app. [Vela notices](apps/longtail/public/vela-notices.txt).
