# Fabriq Longtail

**Would the fees have paid for the risk?** Longtail lets Solana liquidity providers compare ranges and pools against simply holding the same tokens. Try the decision with a historical deposit, then track a paper position without connecting a wallet.

[Open Discovery](https://longtail.fabriq.trade) · [Load the PUMP/SOL example](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=60&capital=1000&end=1797279420000&costUsd=0.55&low=0.00231122103&high=0.00244824904&fixed=0.05&bps=5) · [Inspect the saved replay](docs/example-replay.json)

![A one-hour PUMP/SOL backtest on Orca with two draggable price bounds and a pinned close](docs/pool.png)

## Run it locally

Install [Bun](https://bun.sh) 1.3 or later. The standalone checkout uses the hosted Longtail API by default. You need no credentials, wallet, database or private Fabriq services to run the UI.

```sh
git clone https://github.com/Q6Crypto/fabriq-longtail.git
cd fabriq-longtail
bun install --frozen-lockfile
bun run dev
```

Open [http://127.0.0.1:3036](http://127.0.0.1:3036) using that exact origin. The hosted API allows this development origin. To point the UI elsewhere, copy `.env.example` to `apps/longtail/.env.local` and change `NEXT_PUBLIC_LONGTAIL_API` before starting Next.js.

From the repository root, run these checks without provider keys or network calls after installation.

```sh
bun run check-types
bun run test
bun run verify-replay docs/example-replay.json
```

## One decision in three minutes

1. **Choose a pool.** In Discovery, search for PUMP, expand the token and open the Orca PUMP/SOL pool. Or [load the exact setup](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=60&capital=1000&end=1797279420000&costUsd=0.55&low=0.00231122103&high=0.00244824904&fixed=0.05&bps=5). Opening a link fills in the form. You decide when to run the backtest.
2. **Test the benchmark.** Select **Run simulation**. In the saved hour, a $1,000 deposit stayed in range the entire time. It earned $0.80 in fees, lost $0.27 relative to holding before fees, and incurred $0.55 in assumed costs. It finished **$0.02 behind holding**. The position lost $9.31 overall because the tokens also fell in USD.
3. **Change one assumption.** Set the cost inputs to zero, then restore $0.05 and 5 bps. Select Aggressive under Compare ranges. In the saved window it beat its own holding benchmark by $0.12, yet still lost $9.10. The deposit, range and cost controls reuse the same history.
4. **Compare venues.** Start with Same pair and sort by LP vs. holding or max drawdown. Select CoinGecko to try its token pool shortlist. Changing quote tokens changes the asset exposure. Open the price check for each boundary and the sampled Solana slots.
5. **Track a new position.** Choose Paper trading and review the token split. Open a simulated position, select it on the chart, then close it from [Portfolio](https://longtail.fabriq.trade/portfolio). New positions start at the current mark.

![Results include fees, impermanent loss, net return, downside and the three range outcomes](docs/outcome.png)

## How CoinGecko API is used

[Powered by CoinGecko API](https://www.coingecko.com/en/api). The worker queries [pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) in USD for the selected base mint. These candles drive the Vela chart, the default Balanced range on eligible pools and the three range comparisons. Entry and exit are cross-checked against the completed one-minute traded closes. Differences above 1% are flagged. A missing or stale observation stays visible, with no silent substitution into P&L.

For a backtest we use completed candles **before entry** over a window matching the holding period, with a three-hour minimum. Resolution adapts to fit the window on one page. Paper presets use the previous day. We require at least 12 traded bars and a recent close. For each bar we measure the larger log distance of its high or low from the last pre-entry close. Conservative, Balanced and Aggressive use the 90th, 70th and 40th percentiles, rounded outward by the pool grid. Those levels describe past coverage. A custom range or a choice made after inspecting outcomes can introduce hindsight.

The CoinGecko tab requests [top pools for a token](https://docs.coingecko.com/reference/top-pools-contract-address) through `GET /v1/top-pools?pool=…`. We match the Solana pool address and both mints, preserve the provider's ranking and replay up to ten matches. CoinGecko's volume and liquidity figures can differ from Fabriq's. In keyless worker configurations, the app identifies the GeckoTerminal fallback.

![CoinGecko pool ranking alongside same-window results across Orca, Meteora and Raydium](docs/pools.png)

## How Solana is used

Fabriq supplies the indexed swaps, pool fees, token prices and slot history. Live swaps update the chart while indexed minutes settle. The worker calls [Helius Historical Accounts](https://www.helius.dev/docs/rpc/historical-accounts) at up to 100 distinct indexed slots per replay. For each supported pool it reads pool state and, where needed, the active bin array or vaults at the same slot. A short window or unavailable history can produce fewer observations.

- **Orca Whirlpools and Raydium CLMM** use active liquidity and square-root price math. Bounds snap outward to the tick grid.
- **Meteora DLMM** distributes equal quote notional across selected bins and uses the sampled active bin composition when available.
- **Full-range pools** use a constant-product model and disable custom bounds. USD prices convert to native quote units at entry. USD equivalents move with the quote token.

The saved [Orca pool](https://explorer.solana.com/address/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW) example covers 14 December 2026, 19:17–20:17 UTC. Its 61 account samples run from [slot 481522403](https://explorer.solana.com/block/481522403) to [slot 481538969](https://explorer.solana.com/block/481538969). Open the price check to inspect sampled slots and last writes. Venue links open the pool on supported exchanges. Longtail never asks for a signature or moves funds.

## Reading the estimates

- **Fees** use indexed LP fee flow, estimated time in range and the proposed share of active liquidity. Depth carries forward until the next sample. Verified zero depth earns zero. When depth is unavailable we disclose the TVL fallback or excluded fee flow. Crossings assume uniform movement in log price. Older hourly fees are allocated to minutes by activity. Carried prices and reserve estimates are reported separately.
- **Net P&L** equals the closing value of both tokens plus estimated fees, minus deposit and round-trip costs. Costs default to zero. Enter network fees and unrecovered rent in USD, plus combined swap fees, impact and slippage in basis points of the deposit. We deduct the total once at close. There is no execution quote, compounding, rebalancing or incentive income.
- **Impermanent loss** is the closing principal less the value of holding the opening balances. Fees to match holding cover that shortfall plus costs, floored at zero. Drawdown uses every minute before chart downsampling. The half-fee and boundary scenarios are sensitivity checks. Boundary P&L holds the quote price fixed and excludes earned fees.
- **Pool selection** uses today's indexed universe and current 24-hour rankings, even for historical windows. Delisted pools may be missing. This creates selection and survivorship bias. A fixed setup link can re-fetch revised history. Use the saved JSON for an exact replay.
- **Paper positions** live in IndexedDB on this browser. Clearing site data removes them. When the app is open, it catches up from the last checkpoint and settles completed minutes with the same depth-share model. The unsettled interval uses a provisional trailing fee estimate. Closing saves the displayed valuation, including any provisional fees. Paper P&L excludes transaction costs.

**Download replay** saves the inputs, indexed minute series, sampled accounts and outputs. Run `bun run verify-replay <file.json>` to check the SHA-256 checksum, recalculate the position and reconcile the token balances. The checksum detects accidental edits. It cannot authenticate market data or prove a real position earned these returns.

## What we built from 1 December 2026

Fabriq's Solana index and live feeds existed before the hackathon. Longtail is a separate application built for this track. The new work includes Discovery, CoinGecko charts and range selection, draggable time and price bounds, historical account sampling, the replay engine, risk and venue comparisons, browser-local paper positions, Portfolio and downloadable replay verification.

The standalone repository contains the Next.js app in `apps/longtail`, the read API in `apps/longtail-api`, the data worker in `apps/longtail-worker` and the shared math in `packages/longtail-contracts`. The public worker shows the implementation with illustrative database views and a sample stream name. Operating that backend independently requires your own compatible indexed data, stream, database and provider credentials. Private feeds, deployment settings and monorepo history are excluded. Exchange icons in the standalone checkout use letter badges. The live screenshots show the hosted app. [Vela notices](apps/longtail/public/vela-notices.txt).
