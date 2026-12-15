import {
  type Discovery,
  maxMinutes,
  type PaperHistory,
  type Pool,
  paperQuery,
} from "@fabriq/ranchlab-contracts";
import { getMarket, type MarketData } from "./comparisons";
import { readHeliusHistory } from "./helius-history";
import {
  InsufficientHistory,
  loadSimulationHistory,
  replayClock,
  type SimulationHistory,
} from "./simulation-history";

const minute = 60_000;
const hour = 60 * minute;
type Rows = PaperHistory["rows"];

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && value > 0 && Number.isFinite(value);
}

function latest({ basePrice, quotePrice, observedAt, fees, tvl }: Pool) {
  if (
    positive(basePrice) &&
    positive(quotePrice) &&
    positive(observedAt) &&
    Number.isSafeInteger(observedAt)
  ) {
    return {
      price: basePrice,
      quoteUsd: quotePrice,
      time: observedAt,
      fees: fees === 0 || positive(fees) ? fees : null,
      tvl: positive(tvl) ? tvl : null,
    };
  }
}

async function minutes(
  history: SimulationHistory,
  market: Pool,
  sample: typeof readHeliusHistory
): Promise<Rows> {
  const { points, baseDecimals, quoteDecimals } = history;
  const { samples } = await sample(market, baseDecimals, quoteDecimals, {
    slots: points.slice(0, -1).map((point) => point.slot),
  });
  let cursor = -1;
  // The replay seed holds no fees. Each subsequent observation closes
  // exactly one minute, while the public cursor identifies its start.
  return points
    .slice(1)
    .map(({ time, price, quoteUsd, low, high, fees, tvl }, index) => {
      while (
        cursor + 1 < samples.length &&
        samples[cursor + 1].slot <= points[index].slot
      ) {
        cursor += 1;
      }
      const prior = samples[cursor];
      const depth =
        market.dex === "meteora_dlmm" ? prior?.binValue : prior?.liquidity;
      const row: Rows[number] = [
        time - minute,
        price,
        quoteUsd,
        low,
        high,
        fees,
        tvl,
      ];
      if (typeof depth === "number") {
        row[7] = depth;
      }
      return row;
    });
}

function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}

// Cache settled pool observations only. The current Discovery quote is
// attached at response time so even identical cursors see fresh marks.
function createPages(
  load: typeof loadSimulationHistory,
  sample: typeof readHeliusHistory
) {
  const pending = new Map<string, Promise<Rows>>();
  const cache = new Map<string, Rows>();
  let count = 0;
  function remember(key: string, rows: Rows) {
    cache.set(key, rows);
    count += rows.length;
    while (cache.size > 64 || count > 2 * maxMinutes) {
      const oldest = cache.entries().next().value;
      if (!oldest) {
        break;
      }
      count -= oldest[1].length;
      cache.delete(oldest[0]);
    }
    return rows;
  }

  return function read(
    { market, base, quote }: MarketData,
    start: number,
    end: number,
    settled: number
  ) {
    const key = `${market.address}/${market.base}/${market.quote}/${start}/${end}`;
    const prior = cache.get(key) ?? pending.get(key);
    if (prior) {
      return prior;
    }
    if (pending.size >= 3) {
      return null;
    }
    const result = load(market, base, quote, {
      minutes: (end - start) / minute,
      endMs: end,
      feesAsOfMs: settled,
    })
      .then((history) => minutes(history, market, sample))
      .then((rows) => remember(key, rows))
      .finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}

function pageEnd(start: number, settled: number) {
  const limit = start + maxMinutes * minute;
  // Finish older pages on whole UTC hours to keep each rollup on one page.
  return limit < settled
    ? Math.floor(limit / hour) * hour
    : Math.max(start, settled);
}

export function createPaperFeed(
  load = loadSimulationHistory,
  now = Date.now,
  sample = readHeliusHistory
) {
  const read = createPages(load, sample);
  return async function paper(
    params: URLSearchParams,
    snapshot: Discovery | null
  ) {
    const clock = now();
    const input = paperQuery(params, clock);
    if (!input) {
      return fail("Invalid pool or opening minute.", 400);
    }
    if (!snapshot) {
      return fail("Waiting for a Fabriq snapshot.", 503);
    }
    const pair = getMarket(snapshot, input.pool);
    if (!pair) {
      return fail("Pool unavailable in Discovery.", 404);
    }
    const start = input.from;
    const settled = Math.floor(replayClock(clock) / minute) * minute;
    const end = pageEnd(start, settled);
    try {
      const rows = end > start ? await read(pair, start, end, settled) : [];
      if (!rows) {
        return fail("Pool history busy. Retry shortly.", 429);
      }
      return Response.json({
        start,
        end,
        rows,
        latest: latest(pair.market),
      } satisfies PaperHistory);
    } catch (error) {
      if (error instanceof InsufficientHistory) {
        return fail("Indexed pool history is incomplete for this period.", 422);
      }
      return fail("Pool history is temporarily unavailable.", 503);
    }
  };
}

export const paperResponse = createPaperFeed();
