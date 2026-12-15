import type {
  PaperHistory,
  PoolChart,
  PriceRange,
  SimulationInput,
  Tick,
  Token,
} from "@fabriq/ranchlab-contracts";
import {
  containsPrice,
  feeShare,
  legacyTickOrder,
  openPosition,
  overlap,
  type Position,
  value,
} from "@fabriq/ranchlab-contracts/position";

export const minute = 60_000;
export const startMinute = (time: number) => Math.floor(time / minute) * minute;
type Mark = NonNullable<PaperHistory["latest"]>;
type Terms = {
  inverted?: boolean;
  pool: string;
  base: Token;
  quote: Token;
  dex: string;
  binStep?: number;
  capital: number;
  range: PriceRange | null;
  entry: Mark;
};
type Valuation = {
  price: number;
  quoteUsd?: number;
  markedAt: number;
  inRange: boolean;
  fees: number;
  impermanentLoss: number;
  pnl: number;
  value: number;
  incomplete: boolean;
};
export type PaperRecord = Terms & {
  id: string;
  version: number;
  openedAt: number;
  closedAt: number | null;
  closing?: Valuation;
  mark: Mark;
  // Only completed, reconciled minutes are included in earned.
  through: number;
  earned: number;
  usedTvl?: boolean;
  incomplete: boolean;
};
export type PaperView = Valuation &
  Pick<
    PaperRecord,
    | "id"
    | "pool"
    | "base"
    | "quote"
    | "dex"
    | "capital"
    | "openedAt"
    | "closedAt"
    | "range"
  > & {
    entryPrice: number;
    provisionalFees: number;
    nativeRange?: PriceRange | null;
    usedTvl?: boolean;
    status: "live" | "syncing" | "delayed" | "closed";
  };
export type PaperFeed = {
  tick?: Tick;
  latest?: Mark;
  state?: "ready" | "syncing" | "delayed";
};
function positive(n: number | undefined | null): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

export function freshPrice(mark: Mark, now: number) {
  return (
    positive(mark.price) &&
    positive(mark.quoteUsd) &&
    mark.time <= now + 10_000 &&
    now - mark.time <= 90_000
  );
}

function liveMark(mark: Mark, tick?: Tick): Mark {
  if (!tick || tick.time < mark.time || !positive(tick.price)) {
    return mark;
  }
  return {
    ...mark,
    time: tick.time,
    price: tick.price,
    quoteUsd: positive(tick.quoteUsd) ? tick.quoteUsd : mark.quoteUsd,
  };
}

function asUsd(range: PriceRange | null, factor: number) {
  return range && { low: range.low * factor, high: range.high * factor };
}

// The pool trades in quote tokens. Lock the USD bounds to the opening
// quote conversion, including when the quote itself is volatile.
function positionFor(terms: Terms) {
  const { entry, dex, binStep, base, quote, range, capital } = terms;
  return openPosition({
    market: {
      dex,
      inverted: terms.inverted ?? legacyTickOrder(dex, base.mint, quote.mint),
      binStep,
      baseDecimals: base.decimals ?? 0,
      quoteDecimals: quote.decimals ?? 0,
    },
    price: entry.price / entry.quoteUsd,
    capital: capital / entry.quoteUsd,
    range: asUsd(range, 1 / entry.quoteUsd),
  });
}

export function paperDraft(
  data: PoolChart,
  input: SimulationInput | string,
  tick?: Tick
) {
  if (typeof input === "string") {
    return input;
  }
  const { market, baseToken, quoteToken } = data;
  if (
    input.range &&
    (baseToken.decimals === null || quoteToken.decimals === null)
  ) {
    return "Waiting for pool token details.";
  }
  const entry = liveMark(
    {
      price: market.basePrice ?? 0,
      quoteUsd: market.quotePrice ?? quoteToken.price ?? 0,
      time: market.observedAt ?? 0,
      tvl: market.tvl,
      fees: market.fees,
    },
    tick?.pool === data.pool ? tick : undefined
  );
  if (!(positive(entry.price) && positive(entry.quoteUsd))) {
    return "Waiting for a pool price.";
  }
  const terms = {
    pool: data.pool,
    base: baseToken,
    quote: quoteToken,
    dex: market.dex,
    inverted: market.inverted,
    binStep: market.binStep,
    capital: input.capital,
    range: input.range,
    entry,
  };
  const position = positionFor(terms);
  if (
    !(
      positive(position.depth) &&
      Number.isFinite(value(position.entry, entry.price))
    )
  ) {
    return "Try a wider price range.";
  }
  return {
    terms,
    amounts: position.entry,
    range: asUsd(position.effective, entry.quoteUsd),
  };
}
export type PaperDraft = Exclude<ReturnType<typeof paperDraft>, string>;

export function startPaper(
  { terms }: PaperDraft,
  openedAt: number,
  id: string
): PaperRecord {
  if (!freshPrice(terms.entry, openedAt)) {
    throw new Error("Waiting for a fresh pool price.");
  }
  return {
    ...terms,
    id,
    openedAt,
    closedAt: null,
    mark: terms.entry,
    version: 0,
    through: startMinute(openedAt),
    earned: 0,
    incomplete: false,
  };
}

function share(principal: number, tvl: number | null | undefined) {
  return positive(tvl) ? principal / (principal + tvl) : 0;
}

function accrue(
  position: Position,
  row: PaperHistory["rows"][number],
  openedAt: number
) {
  const [time, price, quoteUsd, low, high, fees, tvl, depth] = row;
  const elapsed = Math.min(1, (time + minute - openedAt) / minute);
  const eligible =
    fees * overlap(position.bounds, low, high, position.inverted) * elapsed;
  const weight = feeShare(position, depth, { price, quoteUsd, tvl });
  const fraction = weight?.fraction ?? 0;
  return {
    earned: eligible * fraction,
    fallback: eligible > 0 && weight?.fallback === true,
    missing: eligible > 0 && fraction === 0,
  };
}

export function settlePaper(record: PaperRecord, page: PaperHistory) {
  if (record.closedAt !== null || page.end <= record.through) {
    return record;
  }
  if (page.start > record.through) {
    throw new Error("Missing paper history");
  }
  const position = positionFor(record);
  const next = { ...record, version: record.version + 1 };
  // Different positions in the same pool can consume the same page.
  for (const row of page.rows) {
    if (row[0] < record.through) {
      continue;
    }
    if (row[0] !== next.through) {
      throw new Error("Unordered paper history");
    }
    const { earned, missing, fallback } = accrue(
      position,
      row,
      record.openedAt
    );
    next.usedTvl ||= fallback;
    next.earned += earned;
    next.incomplete ||= missing;
    next.through += minute;
  }
  const last = page.rows.at(-1);
  if (!last || next.through !== page.end || !Number.isFinite(next.earned)) {
    throw new Error("Incomplete paper history");
  }
  // Settling fees through a quiet period does not refresh its last price.
  const observed = page.lastPriceAt ?? page.end;
  if (observed >= record.mark.time && observed <= page.end) {
    next.mark = {
      time: observed,
      price: last[1] * last[2],
      quoteUsd: last[2],
      tvl: last[6],
      fees: record.mark.fees,
    };
  }
  if (page.latest && page.latest.time >= next.mark.time) {
    next.mark = page.latest;
  }
  return next;
}

function status(record: PaperRecord, feed: PaperFeed, mark: Mark, now: number) {
  if (feed.state === "delayed") {
    return "delayed";
  }
  if (
    feed.state === "syncing" ||
    (!feed.state && record.through < startMinute(now - 12_000))
  ) {
    return "syncing";
  }
  return freshPrice(mark, now) ? "live" : "delayed";
}

function valuation(
  record: PaperRecord,
  position: Position,
  mark: Mark,
  now: number
): Valuation {
  const ratio = mark.price / mark.quoteUsd;
  const principal = value(position.amounts(ratio), ratio) * mark.quoteUsd;
  const hold = value(position.entry, ratio) * mark.quoteUsd;
  const inRange = containsPrice(position.bounds, ratio, position.inverted);
  // Never extrapolate through a long gap. The next indexed page replaces
  // this short estimate rather than adding it to the checkpoint.
  const elapsed = Math.max(0, now - Math.max(record.through, record.openedAt));
  const estimate =
    inRange && elapsed > 0 && elapsed <= 2 * minute && freshPrice(mark, now);
  const missing = !positive(mark.tvl) || typeof mark.fees !== "number";
  const provisional =
    estimate && !missing
      ? (((mark.fees ?? 0) * elapsed) / 86_400_000) * share(principal, mark.tvl)
      : 0;
  const fees = record.earned + provisional;
  const total = principal + fees;
  return {
    price: mark.price,
    quoteUsd: mark.quoteUsd,
    markedAt: mark.time,
    inRange,
    fees,
    impermanentLoss: principal - hold,
    pnl: total - record.capital,
    value: total,
    incomplete:
      record.incomplete ||
      elapsed > 2 * minute ||
      (inRange && elapsed > 0 && (!estimate || missing)),
  };
}

export function paperView(
  record: PaperRecord,
  feed: PaperFeed,
  now: number
): PaperView {
  const { id, pool, base, quote, dex, capital, openedAt, closedAt, entry } =
    record;
  const position = positionFor(record);
  const snapshot =
    feed.latest && feed.latest.time >= record.mark.time
      ? feed.latest
      : record.mark;
  const mark = liveMark(snapshot, feed.tick);
  const valuationMark =
    record.closing ?? valuation(record, position, mark, now);
  return {
    id,
    pool,
    base,
    quote,
    dex,
    capital,
    openedAt,
    closedAt,
    entryPrice: entry.price,
    // The settled checkpoint freezes on close, including for older records.
    provisionalFees: Math.max(0, valuationMark.fees - record.earned),
    range: asUsd(position.effective, valuationMark.quoteUsd ?? entry.quoteUsd),
    nativeRange: position.effective,
    usedTvl: record.usedTvl ?? record.earned > 0,
    status: closedAt !== null ? "closed" : status(record, feed, mark, now),
    ...valuationMark,
  };
}

export function closePaper(
  record: PaperRecord,
  view: PaperView,
  closedAt: number
): PaperRecord {
  if (
    record.closedAt !== null ||
    view.id !== record.id ||
    view.status === "syncing" ||
    closedAt < record.openedAt
  ) {
    throw new Error("Cannot close this paper position yet.");
  }
  const {
    price,
    markedAt,
    inRange,
    fees,
    impermanentLoss,
    pnl,
    value: total,
    incomplete,
  } = view;
  return {
    ...record,
    version: record.version + 1,
    closedAt,
    closing: {
      price,
      quoteUsd: view.quoteUsd,
      markedAt,
      inRange,
      fees,
      impermanentLoss,
      pnl,
      value: total,
      incomplete: incomplete || view.status === "delayed",
    },
  };
}
