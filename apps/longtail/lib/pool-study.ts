import {
  intervalMs,
  maxCapital,
  replayDelayMs,
} from "@fabriq/longtail-contracts";
import { type EntryChoices, entryStudy, type Study } from "./entry-study";
import type { LiveRefitData } from "./live-refit-data";
import { type FormValues, roundTripCost } from "./simulation";

export function studyWindow(now: number, end?: number) {
  const day = intervalMs["1d"];
  return Math.floor(Math.min(now - replayDelayMs, end ?? now) / day) * day;
}

export function validStudyTerms(fields: FormValues) {
  const capital = Number(fields.capital);
  return (
    capital >= 0.01 &&
    capital <= maxCapital &&
    roundTripCost(fields) !== undefined
  );
}

export function poolStudy(
  data: LiveRefitData,
  choices: EntryChoices,
  fields: FormValues
) {
  const capital = Number(fields.capital);
  const costUsd = roundTripCost(fields);
  if (!validStudyTerms(fields) || costUsd === undefined) {
    return;
  }
  const { book, days, feeBps, lpPercent, quoteSource } = data;
  const [, slot, , baseline] = book.samples[0];
  const settings = {
    capital,
    costUsd,
    feeBps,
    lpPercent: choices.retention ?? lpPercent ?? 0,
  };
  const study = entryStudy({
    pool: book.pool,
    days,
    book,
    baseline,
    slot,
    settings,
    choices,
  });
  const current = Number(fields.swapBps || 0);
  const costs: Study["costs"] = {
    current,
    fixed: Number(fields.overhead || 0),
    limit: current + (study.selected.meanEdge * 10_000) / capital,
  };
  return {
    ...study,
    source: "live" as const,
    quoteSource,
    audit: data.audit,
    quality: data.quality,
    costs,
    example: book.pool,
    defaultPercent: lpPercent,
    schedule: data.schedule,
    indexedPercent: data.indexedPercent,
  };
}
export type PoolStudy = NonNullable<ReturnType<typeof poolStudy>>;
