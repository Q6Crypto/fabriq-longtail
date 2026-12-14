import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { dayBook } from "../../lib/day-book";
import { profileOutcomes } from "../../lib/range-outcomes";
import type { Profile } from "../../lib/range-recommendations";
import {
  matchingPreset,
  verifyReplayEvidence,
} from "../../lib/replay-evidence";
import {
  type FormValues,
  parseSimulation,
  splitLookback,
} from "../../lib/simulation";
import { xsolBook } from "../../lib/xsol-book";

export const examples = {
  pump: {
    symbol: "PUMP",
    venue: "Orca Whirlpool",
    dex: "orca_whirlpool",
    pool: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
    book: dayBook,
    file: "/pump-day.json",
    bps: "16",
  },
  xsol: {
    symbol: "xSOL",
    venue: "Raydium CLMM",
    dex: "raydium_clmm",
    pool: "Gc7JmCgTDyE54ux1GnchJtgLMHyQfgcEMFqwiittVdXS",
    book: xsolBook,
    file: "/xsol-day.json",
    bps: "25",
  },
} as const;
export type Example = keyof typeof examples;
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
export type Settings = Pick<FormValues, "capital" | "overhead" | "swapBps">;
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
  example: Example = "pump"
): Promise<Day> {
  const original = await verifyReplayEvidence(file);
  const { snapshot } = (file as { payload: Pick<Day, "snapshot"> }).payload;
  const day = { original, snapshot, example };
  const { pool, book, dex } = examples[example];
  const order = readOrder(day, initialSetup(example));
  if (
    typeof order === "string" ||
    original.pool !== pool ||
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
