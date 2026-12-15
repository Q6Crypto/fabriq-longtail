import { maxCapital, type SimulationResult } from "@fabriq/ranchlab-contracts";
import { openPosition, value } from "@fabriq/ranchlab-contracts/position";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import { profiles, type Recommendations } from "./range-recommendations";

export function edgeScenario(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  baseDrawdown?: number,
  quoteChange = 0
) {
  const { entryQuoteUsd: quote, range } = r;
  if (!range) {
    return;
  }
  const position = openPosition({
    market: snapshot.market,
    price: r.entryPrice / quote,
    range: { low: range.low / quote, high: range.high / quote },
    capital: r.capital / quote,
    binBaseFraction: snapshot.samples.find((s) => s.slot === 0)
      ?.binBaseFraction,
  });
  if (!position.effective) {
    return;
  }
  const mark = (price: number) =>
    value(position.amounts(price), price) * quote -
    r.capital -
    (r.costUsd ?? 0);
  // Both shocks are measured against USD at entry. Rebalance inventory
  // at the new native ratio, then value the resulting tokens in USD once.
  const nextQuote = quote * (1 + quoteChange);
  const stressedPrice =
    baseDrawdown !== undefined &&
    baseDrawdown >= 0 &&
    baseDrawdown < 1 &&
    Number.isFinite(nextQuote) &&
    nextQuote > 0
      ? (r.entryPrice * (1 - baseDrawdown)) / nextQuote
      : undefined;
  const inventory =
    stressedPrice === undefined ? undefined : position.amounts(stressedPrice);
  return {
    low: mark(position.effective.low),
    high: mark(position.effective.high),
    inventory,
    adverse:
      inventory && stressedPrice !== undefined
        ? value(inventory, stressedPrice) * nextQuote -
          r.capital -
          (r.costUsd ?? 0)
        : undefined,
  };
}

// Without fee income the inventory scales linearly at a fixed price.
// The flat transaction overhead does not scale with capital.
export function stressSize({
  budget,
  adverse,
  capital,
  fixed,
  costUsd,
}: {
  budget: number;
  adverse: number;
  capital: number;
  fixed: number;
  costUsd: number;
}) {
  const lossRate = (-adverse - fixed) / capital;
  if (!(budget > fixed && Number.isFinite(budget) && lossRate > 1e-10)) {
    return;
  }
  const amount =
    Math.floor(Math.min(maxCapital, (budget - fixed) / lossRate) * 100) / 100;
  if (
    amount >= 0.01 &&
    amount >= fixed + ((costUsd - fixed) * amount) / capital
  ) {
    return amount;
  }
}

export function profileOutcomes(
  snapshot: ReplaySnapshot,
  book: Recommendations,
  {
    pool,
    capital,
    costUsd,
  }: Pick<SimulationResult, "pool" | "capital" | "costUsd">
) {
  if (book.asOf > snapshot.start) {
    return [];
  }
  const { market, data } = restoreReplay(snapshot);
  const minutes = (snapshot.end - snapshot.start) / 60_000;
  return profiles.map((name) => {
    const band = book.bands[name];
    const result = replay(
      {
        pool,
        capital,
        minutes,
        costUsd,
        range: { low: Number(band.low), high: Number(band.high) },
      },
      market,
      data
    );
    return { name, width: band.width, result };
  });
}
