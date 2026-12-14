# Fabriq Longtail

**Would the fees have paid for the risk?** Longtail lets Solana liquidity providers compare ranges and pools against simply holding the same tokens. Try the decision with a historical deposit, then track a paper position without connecting a wallet.

**The $1,000 PUMP/SOL position lost $12.50, beat holding by $5.55 over a day and beat it by more than one basis point in 0 of 4 six-hour windows.** On [Raydium xSOL/SOL](https://longtail.fabriq.trade/example?pool=xsol), a different position stayed in range all day and still trailed holding by $9.77. Both examples let you test how much depends on timing, trading costs and depth.

[Try the interactive example](https://longtail.fabriq.trade/example) · [Open Discovery](https://longtail.fabriq.trade) · [Load this setup with fresh data](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW?minutes=1440&capital=1000&end=1797278400000&costUsd=1.65&low=0.00236513954&high=0.00249736032&fixed=0.05&bps=16)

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
bun run verify-replay apps/longtail/public/pump-raydium.json
bun run verify-replay apps/longtail/public/pump-meteora.json
bun run verify-replay apps/longtail/public/xsol-day.json
bun run verify-replay docs/example-replay.json
bun run verify-replay docs/dlmm-replay.json
```

To try the backend offline, run `bun run dev:replay`. Open [the local replay index](http://127.0.0.1:3042/v1/example) and choose a simulation URL. Change `capital` or the range in the query to rerun the shared pricing engine. [Health](http://127.0.0.1:3042/health) identifies this mode. It serves six captured pool windows across Orca, Raydium and Meteora. Three cover exactly the same PUMP/SOL day. Discovery and live feeds use the hosted API.

For an optional online check, run `bun run verify-ranges`. It checks the two primary 24-hour replays against CoinGecko history through the hosted candles endpoint. It reproduces pre-entry sample digests, range choices, stress scenarios and volume calculations. A provider correction can change this check. The offline captures stay fixed.

## One decision in three minutes

1. **Would you have been better off holding?** [Open the saved PUMP/SOL replay](https://longtail.fabriq.trade/example). Leave Balanced selected. It earned $8.18 in fees, lost $0.99 to impermanent loss and paid $1.65 in assumed costs. After independent rounding it beat holding by $5.55, even though the position lost $12.50.
2. **Would a tighter range have helped?** Choose Aggressive. Orange marks time outside the range. It stayed active only 29.7% of the day versus 87.1% for Balanced. Its estimated $6.10 of fees put it $2.16 ahead of holding.
3. **Would the edge survive higher costs?** Keep Aggressive selected and click **Test 37 bps**, just below the swap cost that would erase the advantage. The indexed margin falls to +$0.06. Open **CoinGecko check** and keep the 87% LP share. Replacing fees alone gives +$0.19. Using CoinGecko’s exit price too gives −$0.09. Both headline estimates are within one basis point of holding, a near tie.

The fixed window runs from 13 Dec at 20:00 UTC to 14 Dec 2026 at 20:00 UTC. It uses 100 historical pool snapshots. Of 1,440 minutes, 483 carried the last mark and 57 used reserve estimates. The saved example runs locally without consuming provider credits.

### Explore further

- **Check price impact.** On the [xSOL example](https://longtail.fabriq.trade/example?pool=xsol), sourcing a $1,000 position from SOL would reach a potential liquidity change on both swaps. Try $50 instead. The estimated round trip costs $0.25 in swaps including $0.09 in impact. Apply **50.59 bps** to replace the swap assumption. Fixed costs remain separate.

- **[Did the venue matter?](https://longtail.fabriq.trade/example#venues)** Keep Aggressive at 37 bps. Raydium finished $1.13 ahead of holding, Orca was within $0.06 and Meteora fell $2.02 behind. All three lost money in USD. Change the deposit or the preset and all three update locally. These are selected pools for the same PUMP/SOL day. Each applies its own entry mark and native tick or bin rules to the Orca-derived CoinGecko bounds and compares with its own starting tokens. Each has 100 historical depth samples. On Meteora, 1,185 of the 1,440 minutes reused a prior price, so its time in range is especially uncertain.

- **Does the closing price change the verdict?** Select **CoinGecko** under **Exit prices**. All three venues now value PUMP at CoinGecko’s Orca pool close and SOL at Fabriq’s Orca close. Each keeps its own inventory and indexed fees. At 37 bps Aggressive on Orca moves from +$0.06 to −$0.23 versus holding. The −$0.09 result in the main CoinGecko check also replaces fees using candle volume.

- **Verify an edit.** Use **JSON** on a venue card and run `bun run verify-replay <file.json>`. The file records the selected deposit, range, pool, fixed cost and swap budget. If shared exit prices are selected, the verifier recalculates both that valuation and the underlying pool result. **Original JSON** in the footer always links to the unedited capture.

- Open the live setup above and run a simulation. Compare same-pair venues by drawdown, select **Before entry** to see historical activity or choose **CoinGecko** for an independent shortlist.
- **Size by loss budget** defaults to the largest open-to-low drop in up to 180 completed UTC days before entry. We only count days with trades. For Balanced PUMP the worst drop was 23.84% on 4 Dec. With SOL unchanged and no earned fees, a $107.01 deposit would lose $25 including default costs. Compare the worst close-to-close loss over 30 days (15.20%), the recent peak-to-trough decline in closes (5.24%), or a custom scenario. With no daily data we use the recent decline. Actual losses can be larger.
- Switch to [Raydium · xSOL](https://longtail.fabriq.trade/example?pool=xsol). Try $100, then $1,000. Estimated fees grow from $1.66 to $12.54 because the simulated position adds its own liquidity. At $1,000 its share reaches 27.0% of the pool's recorded fees. The tool flags shares of 5% or more to highlight its unchanged-volume assumption. This is a display threshold.
- In Paper trading, copy a real Orca range or use a preset. Open a paper position and follow it in [Portfolio](https://longtail.fabriq.trade/portfolio). Enable **Range alerts** to see when positions cross their bounds. Desktop notifications require a separate opt-in. Monitoring runs only while the Portfolio tab is visible.

![Raydium xSOL stayed in range but fees did not cover impermanent loss and costs](docs/outcome.png)

## How CoinGecko API is used

![A PUMP/SOL backtest showing the effective USD bounds moving with SOL](docs/pool.png)

**Orca fee reconciliation.** The [Whirlpool captures](apps/longtail/lib/orca-day.json) at the start and end of the saved day show a [protocol fee rate](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/whirlpool.rs) of 1,300 out of 10,000. [The test](apps/longtail/lib/day-retention.test.ts) checks both records. Assuming that split held all day, LPs kept 87%. For $1,000 in Balanced, CoinGecko volume implies $8.10 in fees. Fabriq estimates $8.18. The on-chain growth benchmark below gives $8.11. Live Orca replays use a consistent sampled protocol cut when available. Other cases start at a labeled 100% gross scenario. Indexed fees already exclude protocol fees.

**Check the full day, including time out of range.** Expand **Orca fee growth** on the [saved replay](https://longtail.fabriq.trade/example). For each preset the browser reads the pool and dynamic tick array at [entry](https://explorer.solana.com/block/481133935) and [close](https://explorer.solana.com/block/481534296). It computes the change in [fee growth inside the two ticks](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/manager/tick_manager.rs#L88-L146) and scales that to $1,000 of existing liquidity. The [independent integer test](apps/longtail-worker/src/orca-day.test.ts) checks account addresses, tick initialization, native token amounts and dollar values. The exit values are $7.77 for Conservative, $8.11 for Balanced and $6.18 for Aggressive. The benchmark stays fixed when you change your deposit or fee assumptions.

On-chain growth values fees at exit. The two estimates value fees as earned and include dilution from a new deposit. The account snapshots cannot rule out a tick being removed and reinitialized between observations. These figures show how the methods compare on one day. They cannot prove a specific deposit earned those fees.

**Check the whole pool first.** CoinGecko recorded $1,356,443.72 of PUMP/SOL volume on Orca in this window. At the 0.16% tier and 87% LP share, that implies $1,888.17 for all LPs. Fabriq indexed $1,887.47. This comparison checks the fee pool before distributing it among ranges.

**A second way to estimate P&L.** The volume scenario replaces indexed fees with an independent calculation. Each complete candle contributes its USD volume times the stated fee tier, its estimated fraction in range and the simulated position's share of the latest active depth available at candle open. We convert highs and lows with the opening quote price, assume uniform log-price movement and let you adjust how much of the gross fee goes to LPs. The break-even percentage is the LP retention needed to match holding. It is a scenario, not an observed pool setting. The headline retains indexed LP fees.

The calculation requires complete candles, an eligible fixed-rate venue and sampled depth. Verified empty liquidity earns zero. Partial edge candles earn no fees in this scenario. We mark both baskets at the traded exit close where available. Both saved days use the last five-minute close. Live results use the exact final minute if traded. Otherwise they identify that the replay price was retained. Token quantities, quote price and costs stay fixed. The separate price check isolates the effect of changing just the exit price.

The examples store [PUMP pre-entry coverage](apps/longtail/lib/day-book.ts), [fee opportunities by depth](apps/longtail/lib/day-volume.ts) and [xSOL aggregates](apps/longtail/lib/xsol-book.ts). The browser updates fees as capital changes without bundling the provider's candle series. The [online verifier](apps/longtail/scripts/verify-ranges.ts) checks 285 prior traded PUMP candles and 239 for xSOL, plus 288 intervals per replay day.

[Powered by CoinGecko API](https://www.coingecko.com/en/api). The worker queries [pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) in USD for the selected base mint. These candles drive the Vela chart, the default Balanced range on eligible pools and the three range comparisons. CoinGecko daily lows drive the default stress and loss budget when available. It lets you shock the quote up or down, assumes zero fees earned, deducts fixed and proportional costs and solves for a deposit within the chosen scenario budget. Entry and exit are cross-checked against the completed one-minute traded closes. Differences above 1% are flagged. A missing or stale observation stays visible, with no silent substitution into P&L.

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

**An independent on-chain fee check.** The [raw account captures](docs/orca-growth.json) cover a real position between [slot 481522403](https://explorer.solana.com/block/481522403) and [slot 481534296](https://explorer.solana.com/block/481534296). Over those 43 minutes the position remained unchanged. The [test](apps/longtail-worker/src/orca-growth.test.ts) reconstructs fee growth inside both ticks from the pool and tick arrays. The interval accrued 0.003053342 SOL and 89.753395 PUMP, worth $0.38779 at exit. The minute estimate was $0.38781. Keeping all minute fees fixed and sampling depth every 15 minutes gives $0.38544. Using only opening depth gives $0.37880. This position already counted toward active liquidity. A new position of the same size would have diluted its own share to about $0.38685. This checks one in-range interval. It does not establish general accuracy or a realized withdrawal.

**A different venue and a loss against holding.** The [Meteora DLMM replay](docs/dlmm-replay.json) spans [slot 481438417](https://explorer.solana.com/block/481438417) to [slot 481442626](https://explorer.solana.com/block/481442626). Estimated fees of $0.69 were less than the $2.79 impermanent loss and $2.05 of costs. The position lost $12.17 and trailed holding by $4.15. The [independent bin calculation](apps/longtail/lib/dlmm-reference.test.ts) checks all 16 valuations.

- **Fees** use indexed LP fee flow, estimated time in range and the proposed share of active liquidity. Depth carries forward until the next sample. Verified zero depth earns zero. When depth is unavailable we disclose the TVL fallback or excluded fee flow. Crossings assume uniform movement in log price. Older hourly fees are allocated to minutes by activity. Carried prices and reserve estimates are reported separately.
- **Imbalanced reserves.** When the quote asset represents less than 1% of the combined USD reserve value, the pool stays searchable. We show the quote side, exclude the reported sum from liquidity rankings and avoid using it as a fee proxy. This threshold also catches legitimate one-sided positions. Sampled active liquidity remains usable.
- **Price impact.** On Orca Whirlpool and Raydium CLMM, the optional swap scenario buys the opening base tokens with quote and sells the closing base inventory for quote. It uses each endpoint’s active liquidity and assumes the displayed fee tier. Without the adjacent tick arrays we stop at the first possible change in depth. We keep the historical path fixed. Other routes, fee conversion, changing fee tiers and slippage during execution are outside the estimate. Applying it replaces the swap budget for all compared pools. Recheck after changing size or range.
- **Net P&L** equals the closing value of both tokens plus estimated fees, minus deposit and round-trip costs. New setups assume half the deposit swaps each way at the pool’s displayed rate, or zero when the rate is unavailable. Enter network fees and unrecovered rent in USD, plus combined swap fees, impact and slippage in basis points of the deposit. We deduct the total once at close. There is no execution quote, compounding, rebalancing or incentive income.
- **Impermanent loss** is the closing principal less the value of holding the opening balances. Fees to match holding cover that shortfall plus costs, floored at zero. Drawdown uses every minute before chart downsampling. The half-fee and boundary scenarios are sensitivity checks. Boundary P&L holds the quote price fixed and excludes earned fees.
- **Pool selection** defaults to today's indexed universe and current 24-hour rankings, even for historical windows. **Before entry** ranks same-pair pools by USD swaps in the 24 completed UTC hours ending at or before entry. This includes retained markets outside today's Discovery. Liquidity is the last reserve value recorded in that period. Historical fee tiers are omitted. The tab is unavailable when no prior activity can be retrieved. Delisted pools may be missing. This creates selection and survivorship bias. A fixed setup link can re-fetch revised history. Use the saved JSON for an exact replay.
- **Entry sensitivity** splits one replay into four equal, consecutive positions using the same native range. Each gets a fresh deposit, its own opening inventory and one round of costs. Up to three trailing minutes are omitted for equal lengths. These are shorter holding periods, not four independent market regimes. The saved Balanced position beat holding over 24 hours, but no six-hour window led by more than one basis point.
- **Paper positions** live in IndexedDB on this browser. Clearing site data removes them. When the app is open, it catches up from the last checkpoint and settles completed minutes with the same depth-share model. The unsettled interval uses a provisional trailing fee estimate. Closing saves the displayed valuation, including any provisional fees. Paper P&L reserves the configured round-trip costs once, including while open. Older saved positions without costs keep a zero budget.

**Download replay** saves the inputs, indexed minute series, sampled accounts and outputs. Run `bun run verify-replay <file.json>` to check the SHA-256 checksum, recalculate the position and reconcile the token balances. The checksum detects accidental edits. It cannot authenticate market data or prove a real position earned these returns.

**A thinner Raydium pool.** [The xSOL/SOL capture](apps/longtail/public/xsol-day.json) runs from 10 Dec 12:00 UTC to 11 Dec 12:00 UTC. Opening liquidity was about $10,491. Of 1,440 minute prices, 852 carried forward and 5 used reserve estimates. Fees were allocated from hourly totals. With $2.55 in costs, Balanced earned $12.54 in estimated fees against $19.76 in impermanent loss and finished down $92.18. Even giving LPs the full gross fee estimate and using the CoinGecko exit put it $7.41 behind holding. The [native-unit benchmark](apps/longtail/lib/orca-reference.test.ts) checks both venues using saved inputs. It cannot verify what a Raydium position actually collected.

**Test fewer samples** repeats the same position using every other depth observation, then only opening depth. Other inputs stay fixed. On Balanced PUMP that gives $8.18 and $7.43 in fees. This tests sensitivity to observations we have. Unobserved changes could have larger effects. Verified zero and unavailable depth are excluded from this test.

**Exact tick boundaries.** Native tick ranges include the lower tick and exclude the upper. When the chart shows the reciprocal price, the displayed upper price is included and the lower excluded. This applies to flat minute fees, CoinGecko candles and paper status. Moving intervals still use the fraction of log-price movement inside the range. The replay estimates the active tick from price, so it cannot distinguish the direction of an individual swap landing exactly on a tick.

## What we built from 1 December 2026

Fabriq's Solana index and live feeds existed before the hackathon. Longtail is a separate application built for this track. The new work includes Discovery, CoinGecko charts and range selection, draggable time and price bounds, historical account sampling, the replay engine, risk and venue comparisons, browser-local paper positions, Portfolio and downloadable replay verification.

This repository starts with a source export on 14 December, so development history before the export is absent. The standalone repository contains the Next.js app in `apps/longtail`, the read API in `apps/longtail-api`, the data worker in `apps/longtail-worker` and the shared math in `packages/longtail-contracts`. The public worker shows the implementation with illustrative database views and a sample stream name. Operating that backend independently requires your own compatible indexed data, stream, database and provider credentials. Private feeds, deployment settings and monorepo history are excluded. Exchange icons in the standalone checkout use letter badges. The live screenshots show the hosted app. [Vela notices](apps/longtail/public/vela-notices.txt).
