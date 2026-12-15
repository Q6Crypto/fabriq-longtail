# How the replay works

[Longtail](../README.md) · [Open Discovery](https://longtail.fabriq.trade)

## Ranges and price sources

[Powered by CoinGecko API](https://www.coingecko.com/en/api). The worker queries [pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) in USD for the selected base mint. These candles drive the Vela chart, the default Balanced range on eligible pools and the three range comparisons. CoinGecko daily lows drive the default stress and loss budget when available. Loss-budget sizing values a position under a chosen price shock and assumes zero fee income.

For a backtest we use completed candles **before entry** over a window matching the holding period, with a three-hour minimum. Resolution adapts to fit the window on one page. Paper presets use the previous day. We require at least 12 traded bars and a recent close. For each bar we measure the larger log distance of its high or low from the last pre-entry close. Conservative, Balanced and Aggressive use the 90th, 70th and 40th percentiles, rounded outward by the pool grid. Those levels describe past coverage. A custom range or a choice made after inspecting outcomes can introduce hindsight.

The worker still provides token pool rankings at `GET /v1/top-pools?pool=…`. Discovery and backtest comparisons use the Fabriq index. The archived captures retain their original source metadata and price checks. App downloads describe the input as pool OHLCV and omit the separate provider comparison.

## Loss budgets and historical scenarios

The loss budget estimates the largest deposit that fits a chosen loss under the selected price move. Daily lows, paired closing returns and rolling scenarios cover different risks. A daily close can miss an intraday drawdown. Overlapping windows share observations. These counts describe past price paths and cannot predict future odds.

Rolling scenarios reuse estimated competition and range assumptions. Turnover caps, LP retention and time in range affect the fees. Daily endpoints can miss crossings and overstate time in a narrow band. Compare those scenarios with a detailed replay before interpreting the result.

## Solana account reads and benchmarks

Fabriq supplies the indexed swaps, pool fees, token prices and slot history. Live swaps update the chart while indexed minutes settle. The worker calls [Helius Historical Accounts](https://www.helius.dev/docs/rpc/historical-accounts) at up to 100 distinct indexed slots per replay. For each supported pool it reads pool state and, where needed, the active bin array or vaults at the same slot. A short window or unavailable history can produce fewer observations.

- **Orca Whirlpools and Raydium CLMM** use active liquidity and square-root price math. Bounds snap outward to the tick grid.
- **Meteora DLMM** distributes equal quote notional across selected bins and uses the sampled active bin composition when available.
- **Full-range pools** use a constant-product model and disable custom bounds. USD prices convert to native quote units at entry. USD equivalents move with the quote token.

The optional position lookup reads a [Whirlpool position](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/position.rs) and pool at the same confirmed slot. It checks the program, account discriminator, mint-derived address, pool, orientation, spacing and nonzero liquidity before copying both ticks. Bundled positions are excluded. The deposit remains yours. The replay describes a hypothetical copy of those bounds, not the owner's historical return.

On the [PUMP/SOL pool](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW), select Paper trading, open the Orca import and choose **Try a mainnet example**. The [captured position](https://explorer.solana.com/address/8LNUpzu56S6Z1HDzUTBiNSbTHp9m5xY4EvKXoiR8uGax) spanned ticks 30,896 to 31,888 at [slot 481547184](https://explorer.solana.com/block/481547184). The [decoder test](../apps/longtail-worker/src/orca-position.test.ts) reads both account slices offline. **Look up** requests current state, which may have changed or closed.

A second [one-hour fixture](example-replay.json) tests an economically marginal trade. The saved [Orca pool](https://explorer.solana.com/address/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW) example covers 14 December 2026, 19:17–20:17 UTC. Its 61 account samples run from [slot 481522403](https://explorer.solana.com/block/481522403) to [slot 481538969](https://explorer.solana.com/block/481538969). An [independent integer benchmark](../apps/longtail/lib/orca-reference.test.ts) reconstructs the native Q64.64 position and reconciles both the one-hour and 24-hour fee paths, including partial range crossings, minute drawdown and downsampled P&L. Venue links open the pool on supported exchanges. Longtail never asks for a signature or moves funds.

**An independent on-chain fee check.** The [raw account captures](orca-growth.json) cover a real position between [slot 481522403](https://explorer.solana.com/block/481522403) and [slot 481534296](https://explorer.solana.com/block/481534296). Over those 43 minutes the position remained unchanged. The [test](../apps/longtail-worker/src/orca-growth.test.ts) reconstructs fee growth inside both ticks from the pool and tick arrays. The interval accrued 0.003053342 SOL and 89.753395 PUMP, worth $0.38779 at exit. The minute estimate was $0.38781. Keeping all minute fees fixed and sampling depth every 15 minutes gives $0.38544. Using only opening depth gives $0.37880. This position already counted toward active liquidity. A new position of the same size would have diluted its own share to about $0.38685. This checks one in-range interval. It does not establish general accuracy or a realized withdrawal.

**A different venue and a loss against holding.** The [Meteora DLMM replay](dlmm-replay.json) spans [slot 481438417](https://explorer.solana.com/block/481438417) to [slot 481442626](https://explorer.solana.com/block/481442626). The archived file retains its original assumptions. Estimated fees of $0.69 were less than the $2.79 impermanent loss and $2.05 of costs. The position lost $12.17 and trailed holding by $4.15. The [independent bin calculation](../apps/longtail/lib/dlmm-reference.test.ts) checks all 16 valuations.

## Coverage and assumptions

Live calculations and offline reruns exclude swap and network charges. Archived fixtures retain their original inputs for checksum and numerical verification.

- **Fees** use indexed LP fee flow, estimated time in range and the proposed share of active liquidity. Depth carries forward until the next sample. Verified zero depth earns zero. When depth is unavailable we disclose the TVL fallback or excluded fee flow. Crossings assume uniform movement in log price. Older hourly fees are allocated to minutes by activity. Carried prices and reserve estimates are reported separately.
- **Imbalanced reserves.** When the quote asset represents less than 1% of the combined USD reserve value, the pool stays searchable. We show the quote side, exclude the reported sum from liquidity rankings and avoid using it as a fee proxy. This threshold also catches legitimate one-sided positions. Sampled active liquidity remains usable.
- **Net P&L** equals the closing value of both tokens plus estimated LP fees, minus the deposit.
- **Impermanent loss** is the closing principal less the value of holding the opening balances. Fees to match holding cover that shortfall, floored at zero. Drawdown starts from the deposit and uses every net minute mark before chart downsampling. The half-fee and boundary scenarios are sensitivity checks. Boundary P&L holds the quote price fixed and excludes earned fees.
- **Pool selection** defaults to today's indexed universe and current 24-hour rankings, even for historical windows. **Before entry** ranks same-pair pools by USD swaps in the 24 completed UTC hours ending at or before entry. This includes retained markets outside today's Discovery. Liquidity is the last reserve value recorded in that period. Historical fee tiers are omitted. The tab is unavailable when no prior activity can be retrieved. Delisted pools may be missing. This creates selection and survivorship bias. A fixed setup link can re-fetch revised history. Use the saved JSON for an exact replay.
- **Entry sensitivity** splits one replay into four equal, consecutive positions using the same native range. Each gets a fresh deposit and its own opening inventory. Up to three trailing minutes are omitted for equal lengths. These are shorter holding periods, not four independent market regimes.
- **Paper positions** live in IndexedDB on this browser. Clearing site data removes them. When the app is open, it catches up from the last checkpoint and settles completed minutes with the same depth-share model. The unsettled interval uses a provisional trailing fee estimate. Closing saves the displayed valuation, including any provisional fees. Open positions are revalued without deductions. Closed records keep the P&L saved at settlement.

**Download replay** saves the inputs, indexed minute series, sampled accounts and outputs. Run `bun run verify-replay <file.json>` to check the SHA-256 checksum, recalculate the position and reconcile the token balances. The checksum detects accidental edits. It cannot authenticate market data or prove a real position earned these returns.

**Test fewer samples** repeats the same position using every other depth observation, then only opening depth. Other inputs stay fixed. On Balanced PUMP that gives $8.18 and $7.43 in fees. This tests sensitivity to observations we have. Unobserved changes could have larger effects. Verified zero and unavailable depth are excluded from this test.

**Exact tick boundaries.** Native tick ranges include the lower tick and exclude the upper. When the chart shows the reciprocal price, the displayed upper price is included and the lower excluded. This applies to flat minute fees, CoinGecko candles and paper status. Moving intervals still use the fraction of log-price movement inside the range. The replay estimates the active tick from price, so it cannot distinguish the direction of an individual swap landing exactly on a tick.
