import type { SimulationResult } from "@fabriq/longtail-contracts";
import { openPosition, value } from "@fabriq/longtail-contracts/position";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { profiles, type Recommendations } from "./range-recommendations";

export function edgeScenario(r: SimulationResult, snapshot: ReplaySnapshot) {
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
  return {
    low: mark(position.effective.low),
    high: mark(position.effective.high),
  };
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
