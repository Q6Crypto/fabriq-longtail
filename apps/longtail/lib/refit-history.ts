import {
  type Candle,
  intervalMs,
  type PoolCandles,
} from "@fabriq/longtail-contracts";
import {
  openPosition,
  overlap,
  type Position,
  type PositionMarket,
  value,
} from "@fabriq/longtail-contracts/position";
import { SOL_MARKET } from "./paired-history";
import {
  bandsFor,
  type Profile,
  profiles,
  recommendationCutoff,
} from "./range-recommendations";
import type { RefitRow } from "./refit-math";
import { priceFactor } from "./simulation";

const hour = intervalMs["1h"];
const day = intervalMs["1d"];
type Source = { address: string; base: string };

function validHour(b: Candle) {
  return (
    [b.open, b.close, b.low, b.high, b.volume].every(Number.isFinite) &&
    b.low > 0 &&
    b.low <= Math.min(b.open, b.close) &&
    b.high >= Math.max(b.open, b.close) &&
    b.volume >= 0
  );
}

export function hourlyHistory(
  pages: PoolCandles[],
  source: Source,
  cutoff: number,
  days = 31
) {
  const from = cutoff - days * day;
  const seen = new Map<number, Candle>();
  for (const page of pages) {
    if (
      page.source !== "CoinGecko" ||
      page.pool !== source.address ||
      page.base !== source.base ||
      page.interval !== "1h" ||
      !Number.isSafeInteger(page.fetchedAt) ||
      page.fetchedAt < cutoff
    ) {
      throw new Error("Wrong hourly history or source");
    }
    for (const bar of page.bars) {
      if (bar.time >= cutoff || bar.time < from) {
        continue;
      }
      if (
        !Number.isSafeInteger(bar.time) ||
        bar.time % hour !== 0 ||
        seen.has(bar.time) ||
        !validHour(bar)
      ) {
        throw new Error("Invalid or repeated hourly observation");
      }
      seen.set(bar.time, bar);
    }
  }
  if (seen.size !== days * 24) {
    throw new Error(`Expected ${days} complete days of hourly observations`);
  }
  return [...seen.values()].sort((a, b) => a.time - b.time);
}

// Compact derived factors only. Ordered as Conservative, Balanced and Aggressive.
// Values are per dollar, except USD turnover, relative bounds and time fractions.
export type RefitFactors = readonly [
  hold: number,
  principal: number,
  depth: number,
  eligibleVolume: number,
  low: number,
  high: number,
  active: number,
];
export type RefitDay = readonly [
  day: number,
  hours: number,
  ...factors: RefitFactors[],
];

export function hourlyExposure(
  position: Position,
  offset: number,
  { asset, sol }: { asset: Candle[]; sol: Candle[] }
) {
  const hourly = new Array<number>(24).fill(0);
  let eligibleVolume = 0;
  let active = 0;
  const end = offset + 23;
  for (let i = offset; i <= end; i++) {
    const b = asset[i];
    if (b.volume === 0) {
      continue;
    }
    // Freeze the quote at the preceding close within each hour. No knowledge
    // of the next SOL close leaks into either the fit or the fee opportunity.
    const quote = sol[i - 1].close;
    const fraction = overlap(
      position.bounds,
      b.low / quote,
      b.high / quote,
      position.inverted
    );
    hourly[i - offset] = b.volume * fraction;
    eligibleVolume += hourly[i - offset];
    active += fraction;
  }
  return { eligibleVolume, active: active / 24, hourly };
}

function factors(
  position: Position,
  price: number,
  offset: number,
  { asset, sol }: { asset: Candle[]; sol: Candle[] }
) {
  const { eligibleVolume, active, hourly } = hourlyExposure(position, offset, {
    asset,
    sol,
  });
  const end = offset + 23;
  const exitQuote = sol[end].close;
  const exit = asset[end].close / exitQuote;
  const hold = value(position.entry, exit) * exitQuote;
  const principal = value(position.amounts(exit), exit) * exitQuote;
  const round = (v: number) => Number(v.toPrecision(13));
  const values: RefitFactors = [
    round(hold),
    round(principal),
    round(position.depth),
    round(eligibleVolume),
    round(position.bounds.low / price),
    round(position.bounds.high / price),
    round(active),
  ];
  return { values, hourly };
}

function fitDay(
  asset: Candle[],
  sol: Candle[],
  market: PositionMarket,
  offset: number
) {
  const prior = asset.slice(offset - 24, offset).filter((b) => b.volume > 0);
  const hours = asset
    .slice(offset, offset + 24)
    .filter((b) => b.volume > 0).length;
  const anchor = asset[offset - 1].close;
  const quote = sol[offset - 1].close;
  const step = Math.log(priceFactor(market.dex, market.binStep ?? 1));
  const ranges = bandsFor(prior, anchor, step);
  if (
    prior.length < 12 ||
    asset[offset - 1].volume === 0 ||
    asset[offset + 23].volume === 0 ||
    !ranges
  ) {
    throw new Error("Missing traded entry, exit or training hours");
  }
  const price = anchor / quote;
  const positions = profiles.map((profile) => {
    const band = ranges[profile];
    const position = openPosition({
      market,
      price,
      capital: 1 / quote,
      range: {
        low: Number(band.low) / quote,
        high: Number(band.high) / quote,
      },
    });
    return factors(position, price, offset, { asset, sol });
  });
  const factorsByProfile: RefitDay = [
    asset[offset].time,
    hours,
    ...positions.map((p) => p.values),
  ];
  return { factors: factorsByProfile, hourly: positions.map((p) => p.hourly) };
}

type HistoryInput = {
  pool: Source;
  market: PositionMarket;
  entry: number;
  assetPages: PoolCandles[];
  solPages: PoolCandles[];
};

export function fitHistory(input: HistoryInput) {
  return fitHourly(input).map((row) => row.factors);
}

export function fitHourly(input: HistoryInput) {
  const until = recommendationCutoff(input.entry, "1d");
  const asset = hourlyHistory(input.assetPages, input.pool, until);
  const sol = hourlyHistory(input.solPages, SOL_MARKET, until);
  if (sol.some((b) => b.volume === 0)) {
    throw new Error("Missing traded SOL quote");
  }
  return Array.from({ length: 30 }, (_, i) =>
    fitDay(asset, sol, input.market, (i + 1) * 24)
  );
}

export function refitRows(
  days: readonly RefitDay[],
  profile: Profile
): RefitRow[] {
  const index = profiles.indexOf(profile);
  return days.map(([time, hours, ...bands]) => {
    const [hold, principal, depth, eligibleVolume, low, high, active] =
      bands[index];
    return {
      day: time,
      hours,
      hold,
      principal,
      depth,
      eligibleVolume,
      low,
      high,
      active,
    };
  });
}
