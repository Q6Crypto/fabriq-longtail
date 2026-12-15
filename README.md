# Fabriq Longtail

Would a Solana liquidity position have paid enough in fees to beat holding the same tokens? Test a range, compare pools and track a paper position without a wallet.

[Try the three-step demo](https://longtail.fabriq.trade/demo) · [Explore both replays](https://longtail.fabriq.trade/example) · [Find a pool](https://longtail.fabriq.trade) · [Check the calculations](docs/methods.md)

**Thirty daily PUMP/SOL positions finished effectively tied with holding.** LP lost $328.20 across 30 separate $1,000 deposits. Holding lost $329.05. The estimated $0.85 advantage disappears at about 16.3 basis points of swap costs per entry, just 0.3 above the 16 bps assumption.

## One decision in three minutes

[Open the interactive demo](https://longtail.fabriq.trade/demo). It runs from a verified capture without a wallet or API keys. The links below open the full analysis for each step.

1. **Start with one day.** In the [Balanced replay](https://longtail.fabriq.trade/example), the position lost $12.50. Select **Difference** to see why it still beat holding by $5.55. Estimated fees covered impermanent loss and costs.
2. **Try 30 earlier days.** Open [30 entries](https://longtail.fabriq.trade/example#daily). Each range uses only prices available before that day. LP beat holding 21 times, but just 13 positions made money. A 5% change in estimated fee income moves the combined difference between −$11.54 and +$13.23.
3. **Test the cost assumption.** [Apply 17.49 bps](https://longtail.fabriq.trade/example?bps=17.49#daily), the single replay’s estimated swap cost, to every entry. The estimate shifts to −$3.62 versus holding. Varying fees by ±5% gives −$16.01 to +$8.76, leaving no clear winner. This test sets no bounds on actual fees. The cost change applies to both the single replay and all 30 entries.

![PUMP and SOL LP value against holding, with editable costs and range choices](docs/example.png)

## Try your own pool

Open [SOL/USDC on Orca](https://longtail.fabriq.trade/pool/Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE) or choose a pool in Discovery. Drag the entry, close and price bounds on the chart. Run a backtest and edit the deposit or range to recalculate instantly. Compare venues for the same pair under the same assumptions.

![A PUMP/SOL backtest with native bounds moving with SOL](docs/pool.png)

Choose **Test 30 daily entries** on an eligible Orca Whirlpool, Raydium CLMM, PancakeSwap CLMM or Byreal CLMM pool. Longtail checks 31 days of CoinGecko candles and requests one replay with 100 historical Solana snapshots. Edit costs, range profile or competing liquidity locally. Download the [hourly inputs](docs/methods.md#reconstruct-a-live-study) to check each range and fee calculation.

The daily study assumes a constant base fee. The saved studies sample liquidity roughly every seven hours. Conditions can change between samples. The [thin-pool example](https://longtail.fabriq.trade/example?pool=xsol&size=priced#daily) assumes Raydium pays 84% of swap fees to LPs. Across 30 separate $50 deposits, LP trailed holding by $13.32. Assuming LPs kept all fees would shrink that shortfall to $9.36.

![Thirty separate $50 xSOL entries with sampled and fixed liquidity](docs/outcome.png)

## How CoinGecko API is used

[Powered by CoinGecko API](https://www.coingecko.com/en/api). [Pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) sets the pre-entry ranges, drives the daily study’s price path and fee income, and supplies price shocks for loss-budget sizing. In the minute backtest it provides an independent estimate of fees and closing value. [Top pools](https://docs.coingecko.com/reference/top-pools-contract-address) ranks venues matched by Solana pool address and token mints. Current listings can omit delisted pools. **Before entry** ranks retained trading activity from before the test.

![CoinGecko pool ranking alongside same-window results across Orca, Meteora and Raydium](docs/pools.png)

## How Solana is used

Fabriq indexes swaps, fees, prices and slots. [Helius Historical Accounts](https://www.helius.dev/docs/rpc/historical-accounts) supplies pool state at up to 100 slots per replay. Longtail models tick liquidity, Meteora bins and full-range pools separately. For the saved Balanced day, CoinGecko volume implies $8.10 in fees at the observed 87% LP share. Fabriq estimates $8.18. [Orca fee growth](docs/methods.md#coingecko-volume-and-on-chain-fee-evidence) implies $8.11 per $1,000 of existing liquidity. The estimates differ in dilution and timing.

On [PUMP/SOL](https://longtail.fabriq.trade/pool/BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW), choose **Paper trading** and **Try a mainnet example** to read a Whirlpool position’s range. Portfolio saves simulated positions in this browser’s IndexedDB. No signature or transfer is required.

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

Run `bun run verify-ranges` to compare the two saved markets with CoinGecko history through the hosted candles endpoint. [Methods and verification](docs/methods.md) covers the inputs, limits and reconciliation steps.

## What we built from 1 December 2026

Fabriq's Solana index and live feeds existed before the hackathon. Longtail is a separate application built for this track. The new work includes Discovery, CoinGecko charts and range selection, draggable time and price bounds, historical account sampling, the replay engine, risk and venue comparisons, browser-local paper positions, Portfolio and downloadable replay verification.

This repository starts with a source export on 14 December, so development history before the export is absent. The standalone repository contains the Next.js app in `apps/longtail`, the read API in `apps/longtail-api`, the data worker in `apps/longtail-worker` and the shared math in `packages/longtail-contracts`. The public worker shows the implementation with illustrative database views and a sample stream name. Operating that backend independently requires your own compatible indexed data, stream, database and provider credentials. Private feeds, deployment settings and monorepo history are excluded. Exchange icons in the standalone checkout use letter badges. The live screenshots show the hosted app. [Vela notices](apps/longtail/public/vela-notices.txt).
