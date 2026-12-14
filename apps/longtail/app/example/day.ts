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

export type Day = { original: SimulationResult; snapshot: ReplaySnapshot };
export type Settings = Pick<FormValues, "capital" | "overhead" | "swapBps">;
export const defaults: Settings = {
  capital: "1000",
  overhead: "0.05",
  swapBps: "16",
};

export function exampleFields(
  settings: Settings,
  profile: Profile
): FormValues {
  const { low, high } = dayBook.bands[profile];
  return { ...settings, low, high, lookback: splitLookback(1440) };
}

export function readOrder({ original, snapshot }: Day, settings: Settings) {
  return parseSimulation(
    { address: original.pool, ...snapshot.market },
    exampleFields(settings, "Balanced"),
    original.end
  );
}

export async function checkExample(file: unknown): Promise<Day> {
  const original = await verifyReplayEvidence(file);
  const { snapshot } = (file as { payload: Pick<Day, "snapshot"> }).payload;
  const day = { original, snapshot };
  const order = readOrder(day, defaults);
  if (
    typeof order === "string" ||
    original.pool !== "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW" ||
    original.start !== dayBook.asOf ||
    snapshot.market.dex !== "orca_whirlpool" ||
    original.capital !== order.capital ||
    original.costUsd !== order.costUsd ||
    matchingPreset(original, dayBook)?.matchingProfile !== "Balanced"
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
  const cases = profileOutcomes(day.snapshot, dayBook, order);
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
