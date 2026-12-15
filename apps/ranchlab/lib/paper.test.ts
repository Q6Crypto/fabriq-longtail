import { deepEqual, equal, fail, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import type {
  PaperHistory,
  PoolChart,
  PriceRange,
  Token,
} from "@fabriq/ranchlab-contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PaperPositions } from "../components/portfolio";
import { time } from "./data";
import {
  closePaper,
  minute,
  paperDraft,
  paperView,
  settlePaper,
  startPaper,
} from "./paper";
import { chartSelection, openForChart } from "./paper-chart";
import { paperChange, paperFees, paperReturn } from "./paper-display";
import { groupOpen } from "./paper-sync";

const start = 1_800_000_000_000;
function token(symbol: string): Token {
  return {
    symbol,
    mint: symbol,
    name: symbol,
    price: null,
    logo: null,
    categories: [],
    change24h: null,
    decimals: 6,
  };
}
function chart(dex = "raydium_cpmm"): PoolChart {
  const market = {
    address: "pool",
    base: "A",
    quote: "B",
    dex,
    basePrice: 100,
    quotePrice: 2,
    observedAt: start,
    tvl: 9000,
    fees: 1440,
    feeBps: 25,
    volume: 500_000,
    binStep: 10,
    categories: [],
  };
  return {
    market,
    base: market.base,
    pool: market.address,
    baseToken: token("A"),
    quoteToken: token("B"),
    interval: "1m",
    bars: [],
    source: "CoinGecko",
    fetchedAt: start,
  };
}
function terms(range: PriceRange | null = null, dex = "raydium_cpmm") {
  const draft = paperDraft(chart(dex), {
    range,
    pool: "pool",
    capital: 1000,
    minutes: 1,
  });
  if (typeof draft === "string") {
    throw new Error(draft);
  }
  return draft;
}
test("new paper positions ignore legacy cost inputs and start at full value", () => {
  const legacyInput = {
    pool: "pool",
    capital: 1000,
    range: null,
    minutes: 1,
    costUsd: 2.5,
  };
  const draft = paperDraft(chart(), legacyInput);
  ok(typeof draft !== "string");
  const record = startPaper(draft, start, "new");
  equal("costUsd" in record, false);
  const opened = paperView(record, {}, start);
  near(opened.pnl, 0);
  near(opened.value, record.capital);
});

test("a pool without chart data still shows its saved mark and close action", () => {
  const record = startPaper(terms(), start, "selected");
  const saved = paperView(record, { state: "delayed" }, start + 12 * minute);
  const book = {
    ready: true,
    busy: false,
    error: "",
    positions: [saved, { ...saved, pool: "other", id: "other" }],
    open: () => Promise.resolve(undefined),
    close: () => Promise.resolve(),
  };
  const props = {
    book,
    pool: saved.pool,
    selectedId: saved.id,
    showLast: true,
  };
  const fallback = renderToStaticMarkup(createElement(PaperPositions, props));
  equal(fallback.match(/>Close<\/button>/g)?.length, 1);
  ok(!fallback.includes("disabled"));
  ok(fallback.includes(`Last mark · ${time(start)}`));
  ok(fallback.includes('href="/portfolio"'));
  ok(!fallback.includes("paper-live"));
  ok(!fallback.includes("paper-chart-action"));
  const restored = renderToStaticMarkup(
    createElement(PaperPositions, {
      ...props,
      onChart: () => fail("Rendering should not change the selected position"),
    })
  );
  ok(restored.includes("paper-chart-action"));
  equal(
    renderToStaticMarkup(
      createElement(PaperPositions, { ...props, pool: "unknown" })
    ),
    ""
  );
});
test("legacy open positions retain all LP fees through settlement, close and reload", () => {
  const record = { ...startPaper(terms(), start, "old"), costUsd: 2.5 };
  near(paperView(record, {}, start).pnl, 0);
  const adjusted = settlePaper(record, page());
  const marked = paperView(adjusted, {}, start + 2 * minute);
  ok(marked.fees > 0);
  near(marked.pnl, marked.fees);
  near(marked.value, record.capital + marked.fees);
  const saved = closePaper(adjusted, marked, start + 2 * minute);
  const restored = paperView(
    JSON.parse(JSON.stringify(saved)),
    {},
    start + 24 * minute
  );
  near(restored.pnl, marked.pnl);
  near(restored.value, marked.value);
});
test("historical closed positions keep their recorded value and P&L", () => {
  const record = { ...startPaper(terms(), start, "closed"), costUsd: 2.5 };
  const historical = {
    ...paperView(record, {}, start),
    value: 997.5,
    pnl: -2.5,
  };
  const saved = closePaper(record, historical, start);
  const restored = paperView(saved, {}, start + minute);
  equal(restored.value, historical.value);
  equal(restored.pnl, historical.pnl);
});
function page(from = start, minutes = 2): PaperHistory {
  const rows: PaperHistory["rows"] = Array.from({ length: minutes }, (_, i) => [
    from + i * minute,
    50,
    2,
    50,
    50,
    10,
    9000,
  ]);
  return { start: from, end: from + minutes * minute, rows };
}
function near(n: number, expected: number) {
  ok(Math.abs(n - expected) < 1e-8, `expected ${expected}, got ${n}`);
}
test("paper chart selects only open positions in this pool and preserves the effective bounds", () => {
  const draft = terms({ low: 91.113, high: 110.72 }, "orca_whirlpool");
  const a = paperView(startPaper(draft, start, "old"), {}, start);
  const b = paperView(
    startPaper(terms(), start + 1000, "new"),
    {},
    start + 1000
  );
  const others = [
    { ...a, id: "other", pool: "elsewhere" },
    { ...a, id: "closed", closedAt: start + 2000 },
  ];
  const open = openForChart([a, ...others, b], "pool");
  deepEqual(
    open.map((p) => p.id),
    ["new", "old"]
  );
  equal(chartSelection(open), b);
  equal(chartSelection(open, "old"), a);
  deepEqual(chartSelection(open, "old")?.range, draft.range);
  equal(chartSelection(open, "new")?.range, null);
  for (const id of [null, "other", "closed", "missing"]) {
    equal(chartSelection(open, id), undefined);
  }
});
test("paper open uses the live pool mark and quote, validates input and rejects stale prices", () => {
  const data = chart();
  const tick = {
    pool: data.pool,
    time: start + 5000,
    price: 120,
    quoteUsd: 3,
    slot: 70,
  };
  const input = { pool: data.pool, range: null, capital: 360, minutes: 1 };
  const draft = paperDraft(data, input, tick);
  if (typeof draft === "string") {
    throw new Error(draft);
  }
  near(draft.amounts.base, 1.5);
  near(draft.amounts.quote, 60);
  throws(() => startPaper(draft, start + 2 * minute, "id"));
  equal(paperDraft(data, "Invalid"), "Invalid");
  const record = startPaper(draft, start + 6000, "id");
  equal(record.entry.price, 120);
  const mark = paperView(
    record,
    { tick: { ...tick, price: 110, time: start - 1000 } },
    record.openedAt
  );
  equal(mark.price, 120);
  near(mark.pnl, 0);
  near(mark.impermanentLoss, 0);
});

test("LP marks include both USD legs, IL compares to holding the opening tokens, and quote moves keep the native range", () => {
  const record = startPaper(terms(), start, "id");
  const tick = { pool: "pool", price: 400, quoteUsd: 2, slot: 17, time: start };
  const mark = paperView(record, { tick }, start);
  near(mark.value, 2000);
  near(mark.pnl, 1000);
  near(mark.impermanentLoss, -500);
  const ranged = startPaper(
    terms({ low: 90, high: 110 }, "orca_whirlpool"),
    start,
    "range"
  );
  const doubled = paperView(
    ranged,
    { tick: { ...tick, price: 200, quoteUsd: 4 } },
    start
  );
  equal(doubled.inRange, true);
  ok(doubled.nativeRange && doubled.range);
  near(doubled.range.low, doubled.nativeRange.low * 4);
  near(doubled.range.high, doubled.nativeRange.high * 4);
  const closed = closePaper(ranged, doubled, start + 1);
  deepEqual(paperView(closed, { tick }, start + minute).range, doubled.range);
  near(doubled.value, 2000);
  near(doubled.impermanentLoss, 0);
});

// WSOL sorts before PUMP by mint bytes. A Whirlpool uses [31,424, 31,984)
// in native ticks, which reverses to (low, high] for a SOL-per-PUMP chart.
function whirlpoolDraft(reversed: boolean) {
  const sol = {
    ...token("SOL"),
    mint: "So11111111111111111111111111111111111111112",
    decimals: 9,
  };
  const pump = {
    ...token("PUMP"),
    mint: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
  };
  const priceAt = (tick: number) => {
    const native = 1000 * 1.0001 ** tick;
    return reversed ? 1 / native : native;
  };
  const data = chart("orca_whirlpool");
  data.baseToken = reversed ? pump : sol;
  data.quoteToken = reversed ? sol : pump;
  data.base = data.baseToken.mint;
  data.market = {
    ...data.market,
    base: data.base,
    quote: data.quoteToken.mint,
    basePrice: priceAt(31_704),
    quotePrice: 1,
    binStep: 16,
  };
  const draft = paperDraft(data, {
    pool: data.pool,
    minutes: 1,
    capital: 1000,
    range: {
      low: priceAt(reversed ? 31_984 : 31_424),
      high: priceAt(reversed ? 31_424 : 31_984),
    },
  });
  ok(typeof draft !== "string" && draft.range);
  return { draft, bounds: draft.range };
}

for (const reversed of [false, true]) {
  const pair = reversed ? "PUMP/SOL" : "SOL/PUMP";
  test(`Whirlpool ${pair} paper status and fees honor both tick boundaries`, () => {
    const { draft, bounds } = whirlpoolDraft(reversed);
    const record = startPaper(draft, start, pair);
    // Use the exact snapped endpoints so rounding cannot hide an off-by-one.
    const checks = [
      [bounds.low / 1.0001, false],
      [bounds.low, !reversed],
      [bounds.low * 1.0001, true],
      [bounds.high / 1.0001, true],
      [bounds.high, reversed],
      [bounds.high * 1.0001, false],
    ] as const;
    for (const [price, active] of checks) {
      const tick = { pool: record.pool, slot: 1, time: start + 1000, price };
      const live = paperView(record, { tick }, tick.time);
      equal(live.inRange, active, `Live status at ${price}`);
      equal(live.fees > 0, active, `Provisional fees at ${price}`);
      const settled = settlePaper(record, {
        start,
        end: start + minute,
        rows: [[start, price, 1, price, price, 10, 9000, 1000]],
      });
      equal(settled.earned > 0, active, `Settled fees at ${price}`);
      const mark = paperView(settled, {}, settled.through);
      const closed = closePaper(settled, mark, settled.through);
      equal(paperView(closed, {}, start + 2 * minute).inRange, active);
    }
  });
}

test("paper settlement distinguishes verified depth, empty depth and TVL fallback", () => {
  const record = startPaper(terms(), start, "id");
  const data = page(start, 1);
  data.rows[0][7] = 0;
  const empty = settlePaper(record, data);
  equal(empty.earned, 0);
  equal(empty.incomplete, true);
  data.rows[0][7] = Math.sqrt(5 * 250);
  const active = settlePaper(record, data);
  near(active.earned, 5);
  equal(active.usedTvl, false);
  const fallback = settlePaper(record, page(start, 1));
  near(fallback.earned, 1);
  equal(fallback.usedTvl, true);
});

test("fee checkpoints never make a carried price look live or replace a newer mark", () => {
  const opened = startPaper(terms(), start, "quiet");
  const next = settlePaper(opened, {
    ...page(),
    lastPriceAt: start - minute,
    latest: undefined,
  });
  equal(next.mark, opened.mark);
  equal(next.through, page().end);
  const view = paperView(next, { state: "ready" }, start + 3 * minute);
  equal(view.status, "delayed");
  equal(view.provisionalFees, 0);
});

test("partial entry minute, overlapping pages and repeated visits never double count accrual", () => {
  const record = startPaper(terms(), start + 30_000, "id");
  const before = paperView(record, {}, start + minute);
  near(before.fees, 0.05);
  const next = settlePaper(record, page());
  near(next.earned, 1.5);
  equal(settlePaper(next, page()), next);
  const more = settlePaper(next, page(start + minute, 2));
  near(more.earned, 2.5);
  equal(more.through, start + 3 * minute);
  deepEqual(more.earned, settlePaper(record, page(start, 3)).earned);
  equal(record.earned, 0);
  equal(record.through, start);
  const later = startPaper(terms(), start + minute, "later");
  near(settlePaper(later, page()).earned, 1);
});

test("only in-range intervals earn fees for ticks and bins, missing TVL is disclosed", () => {
  for (const dex of ["orca_whirlpool", "meteora_dlmm"]) {
    const out = startPaper(terms({ low: 110, high: 120 }, dex), start, dex);
    const first = settlePaper(out, page());
    near(first.earned, 0);
    equal(paperView(first, {}, first.through).inRange, false);
    const crossing = page(start, 1);
    crossing.rows[0][4] = 65;
    const partial = settlePaper(out, crossing);
    ok(partial.earned > 0 && partial.earned < 1);
    crossing.rows[0][6] = null;
    equal(settlePaper(out, crossing).incomplete, true);
  }
});

test("catch-up is continuous beyond 30 days and a gap cannot advance the stored cursor", () => {
  const open = startPaper(terms(), start, "one");
  const chunk = settlePaper(open, page(start, 43_200));
  const last = settlePaper(chunk, page(chunk.through));
  near(last.earned, 43_202);
  throws(() => settlePaper(last, page(last.through + minute)));
  throws(() => settlePaper(open, { ...page(), rows: [] }));
  const gap = paperView(open, {}, start + 12 * minute);
  equal(gap.incomplete, true);
  equal(gap.status, "syncing");
  throws(() => closePaper(open, gap, start + 12 * minute));
  equal(
    paperView(open, { state: "delayed" }, start + 12 * minute).status,
    "delayed"
  );
});

test("closing freezes displayed P&L and fees even after reload, late settlement and new swaps", () => {
  const record = startPaper(terms(), start, "one");
  const one = paperView(record, {}, start + 40_000);
  const closed = closePaper(record, one, start + 40_000);
  const restored = structuredClone(closed);
  const later = paperView(
    restored,
    { tick: { pool: "pool", slot: 57, time: start + minute, price: 200 } },
    start + minute
  );
  equal(later.status, "closed");
  equal(later.price, one.price);
  equal(later.pnl, one.pnl);
  equal(later.fees, one.fees);
  equal(settlePaper(restored, page()), restored);
  throws(() => closePaper(restored, later, start + minute));
  const groups = groupOpen([
    restored,
    { ...record, id: "two" },
    { ...record, id: "three" },
  ]);
  equal(groups.size, 1);
  equal(groups.get("pool")?.length, 2);
});

test("only the unsettled portion of fees stays provisional after close and reload", () => {
  const record = startPaper(terms(), start, "split");
  const partial = settlePaper(record, page());
  const at = partial.through + 30_000;
  const open = paperView(partial, { state: "ready" }, at);
  near(open.provisionalFees, 0.05);
  near(open.fees - open.provisionalFees, partial.earned);
  const frozen = paperView(
    JSON.parse(JSON.stringify(closePaper(partial, open, at))),
    {},
    at + minute
  );
  near(frozen.provisionalFees, 0.05);
  near(frozen.fees, open.fees);
  const caughtUp = settlePaper(partial, page(partial.through));
  equal(paperView(caughtUp, {}, caughtUp.through).provisionalFees, 0);
  equal(
    paperView(partial, { state: "delayed" }, at + 3 * minute).provisionalFees,
    0
  );
  equal(
    paperView({ ...partial, mark: { ...partial.mark, tvl: null } }, {}, at)
      .provisionalFees,
    0
  );
});

test("very small provisional amounts have stable readable precision", () => {
  equal(paperFees(0.000_000_03), "<$0.0001");
  equal(paperFees(0.050_383), "$0.05");
  equal(paperChange(0.000_321), "+$0.0003");
  equal(paperReturn(0, 1000), "0.00%");
});
