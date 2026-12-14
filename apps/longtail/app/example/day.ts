import type { SimulationResult } from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { dayBook } from "../../lib/day-book";
import { dayVolume } from "../../lib/day-volume";
import type { SharedClose } from "../../lib/exit-valuation";
import { profileOutcomes } from "../../lib/range-outcomes";
import type { Profile } from "../../lib/range-recommendations";
import {
  matchingPreset,
  type ReplayExport,
  readReplayEvidence,
} from "../../lib/replay-evidence";
import {
  type FormValues,
  parseSimulation,
  splitLookback,
} from "../../lib/simulation";
import { xsolBook } from "../../lib/xsol-book";

const sol = "So11111111111111111111111111111111111111112";
export const examples = {
  pump: {
    symbol: "PUMP",
    base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
    venue: "Orca Whirlpool",
    dex: "orca_whirlpool",
    pool: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
    book: dayBook,
    file: "/pump-day.json",
    bps: "16",
  },
  xsol: {
    symbol: "xSOL",
    base: "4sWNB8zGWHkh6UnmwiEtzNxL4XrN7uK9tosbESbJFfVs",
    venue: "Raydium CLMM",
    dex: "raydium_clmm",
    pool: "Gc7JmCgTDyE54ux1GnchJtgLMHyQfgcEMFqwiittVdXS",
    book: xsolBook,
    file: "/xsol-day.json",
    bps: "25",
  },
} as const;
export type Example = keyof typeof examples;
export const captures = {
  ...examples,
  raydium: {
    file: "/pump-raydium.json",
    venue: "Raydium CLMM",
    pool: "45ssPkUQs1ssbeDqxD2mZrMdJYAXF7GyQyhS5xDXuWC5",
    dex: "raydium_clmm",
  },
  meteora: {
    file: "/pump-meteora.json",
    venue: "Meteora DLMM",
    pool: "HbjYfcWZBjCBYTJpZkLGxqArVmZVu3mQcRudb6Wg1sVh",
    dex: "meteora_dlmm",
  },
} as const;
export type Capture = keyof typeof captures;
export type Day = {
  original: SimulationResult;
  snapshot: ReplaySnapshot;
  example: Example;
};
export function swapLimit(result: SimulationResult, fixed: number) {
  // Add the tested costs back once, then keep the fixed cost unchanged.
  const available =
    result.finalValue - result.holdValue + (result.costUsd ?? 0) - fixed;
  if (
    available < 0 ||
    available + fixed > result.capital ||
    !Number.isFinite(available)
  ) {
    return;
  }
  return (available / result.capital) * 10_000;
}
export type Settings = Pick<
  FormValues,
  "capital" | "overhead" | "swapBps" | "swapOrigin"
>;
export const defaults: Settings = {
  capital: "1000",
  overhead: "0.05",
  swapBps: "16",
};
export function initialSetup(example: Example): Settings {
  return { ...defaults, swapBps: examples[example].bps };
}

export function exampleFields(
  settings: Settings,
  profile: Profile,
  example: Example = "pump"
): FormValues {
  const { low, high } = examples[example].book.bands[profile];
  return { ...settings, low, high, lookback: splitLookback(1440) };
}

export function readOrder(
  { original, snapshot, example }: Day,
  settings: Settings
) {
  return parseSimulation(
    { address: original.pool, ...snapshot.market },
    exampleFields(settings, "Balanced", example),
    original.end
  );
}

export async function checkExample(
  file: unknown,
  capture: Capture = "pump"
): Promise<Day> {
  const example = capture === "xsol" ? "xsol" : "pump";
  const { original, snapshot, baseMint, quoteMint } =
    await readReplayEvidence(file);
  const day: Day = { original, snapshot, example };
  const { pool, dex } = captures[capture];
  const { book, base } = examples[example];
  const order = readOrder(day, initialSetup(example));
  if (
    typeof order === "string" ||
    baseMint !== base ||
    quoteMint !== sol ||
    original.pool !== pool ||
    original.minutes !== 1440 ||
    original.start !== book.asOf ||
    snapshot.market.dex !== dex ||
    original.capital !== order.capital ||
    original.costUsd !== order.costUsd ||
    matchingPreset(original, book)?.matchingProfile !== "Balanced"
  ) {
    throw new Error("The saved replay does not match this example.");
  }
  return day;
}

export const priceOptions = ["Each pool", "Orca", "CoinGecko"] as const;
export type ExitMode = (typeof priceOptions)[number];
export function comparisonClose(
  orca: SimulationResult,
  mode: ExitMode
): SharedClose | undefined {
  if (mode === "Each pool") {
    return;
  }
  if (
    orca.pool !== examples.pump.pool ||
    orca.start !== dayBook.asOf ||
    orca.minutes !== 1440
  ) {
    throw new Error("Expected the saved PUMP/SOL window.");
  }
  const gecko = mode === "CoinGecko";
  return {
    pool: orca.pool,
    end: orca.end,
    baseSource: gecko ? "CoinGecko" : "Fabriq",
    baseUsd: gecko ? dayVolume.exitClose : orca.exitPrice,
    quoteUsd: orca.exitQuoteUsd,
  };
}

export function exportDay(
  day: Day,
  result: SimulationResult,
  settings: Settings,
  sharedClose?: SharedClose
): ReplayExport {
  const { base, book, pool } = examples[day.example];
  const { snapshot, original } = day;
  return {
    data: {
      source: book.source,
      pool: original.pool,
      market: {
        address: original.pool,
        base,
        quote: sol,
        dex: snapshot.market.dex,
      },
    },
    rangePool: pool,
    costs: {
      fixedUsd: Number(settings.overhead || 0),
      swapBps: Number(settings.swapBps || 0),
    },
    book,
    sharedClose,
    snapshot,
    result,
  };
}

export function compareDay(day: Day, source: SimulationResult) {
  if (
    day.example !== "pump" ||
    source.pool !== examples.pump.pool ||
    source.start !== day.original.start ||
    source.end !== day.original.end ||
    !source.range
  ) {
    throw new Error(
      "Expected the same PUMP/SOL window and a bounded position."
    );
  }
  const { capital, costUsd, range, minutes, end } = source;
  const { market, data } = restoreReplay(day.snapshot);
  return replay(
    { pool: day.original.pool, capital, costUsd, range, minutes, end },
    market,
    data
  );
}

export function recalculate(day: Day, settings: Settings) {
  const order = readOrder(day, settings);
  if (typeof order === "string") {
    throw new Error(order);
  }
  const cases = profileOutcomes(
    day.snapshot,
    examples[day.example].book,
    order
  );
  function find(name: Profile) {
    const row = cases.find((item) => item.name === name);
    if (!row) {
      throw new Error("Missing pre-entry range.");
    }
    return row.result;
  }
  return {
    Conservative: find("Conservative"),
    Balanced: find("Balanced"),
    Aggressive: find("Aggressive"),
  };
}
