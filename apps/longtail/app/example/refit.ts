import type { SimulationResult } from "@fabriq/longtail-contracts";
import { nearHold } from "../../lib/data";
import { savedHourly } from "../../lib/hourly-check";
import { appliedRate, budgetRate, quoteCost } from "../../lib/quote-cost";
import { refits } from "../../lib/refit-captures";
import { sampledRows } from "../../lib/refit-depth";
import { refitRows } from "../../lib/refit-history";
import { breakEvenCompetition, refitReport } from "../../lib/refit-math";
import { refitSamples } from "../../lib/refit-samples";
import { activeShare } from "../../lib/rolling-coverage";
import { stressPosition } from "../../lib/stress-distribution";
import { volumeResult } from "../../lib/volume-replay";
import { type Day, examples } from "./day";
import { savedVolume } from "./fee-coverage";
import { competitionLevels, type Scenario } from "./scenario";

// A common sensitivity, not a reconstruction of historical swap routes.
// Every entry starts at the same capital and pays one round trip.
function entryCosts(
  day: Day,
  result: SimulationResult,
  scenario: Scenario,
  selected: ReturnType<typeof refitReport>
) {
  const current = Number(scenario.settings.swapBps || 0);
  const fixed = Number(scenario.settings.overhead || 0);
  const dollarsPerBp = (result.capital * selected.rows.length) / 10_000;
  const limit = current + selected.totalEdge / dollarsPerBp;
  const cost = quoteCost(
    result,
    day.snapshot,
    Number(examples[day.example].bps)
  );
  const rate = budgetRate(cost?.swapUsd, result.capital);
  if (
    rate === undefined ||
    fixed + result.capital * (rate / 10_000) > result.capital
  ) {
    return { current, fixed, limit };
  }
  return {
    current,
    fixed,
    limit,
    estimate: {
      rate,
      patch: appliedRate(result, rate),
      totalEdge: selected.totalEdge + (current - rate) * dollarsPerBp,
    },
  };
}

export function dailyEntries(
  day: Day,
  result: SimulationResult,
  scenario: Scenario
) {
  const { example, snapshot } = day;
  const { profile, retention, competition = 1 } = scenario;
  const { opportunity } = savedVolume(example, profile);
  const first = snapshot.samples[0];
  const baseline = first?.liquidity;
  if (!(baseline && baseline > 0 && first.chainSlot)) {
    return;
  }
  const fixed = refitRows(refits[example], profile);
  const book = refitSamples[example];
  const { series, longest } = sampledRows(fixed, book, result.pool, profile);
  const sampled = !scenario.fixedDepth;
  const inputs = sampled ? series : fixed;
  const settings = {
    capital: result.capital,
    costUsd: result.costUsd ?? 0,
    feeBps: opportunity.rate,
    lpPercent: retention ?? opportunity.lpPercent ?? 100,
  };
  const cases = competitionLevels.map((multiplier) => ({
    multiplier,
    ...refitReport(inputs, { ...settings, competitor: baseline, multiplier }),
  }));
  const selected = cases.find((c) => c.multiplier === competition) ?? cases[1];
  const alternate = refitReport(sampled ? fixed : series, {
    ...settings,
    competitor: baseline,
    multiplier: selected.multiplier,
  });
  const losses = selected.rows.filter(
    (row) =>
      row.edge > 0 && !nearHold(row.edge, settings.capital) && row.pnl < 0
  ).length;
  const position = stressPosition(result, snapshot);
  if (!position) {
    return;
  }
  const replayShare = position.depth / (position.depth + baseline);
  const sampleShare = activeShare(snapshot, position, result.minutes);
  const hourly = savedHourly[example][profile];
  const hourlyFees =
    (hourly.eligibleVolume *
      settings.feeBps *
      settings.lpPercent *
      replayShare) /
    1_000_000;
  const fiveMinute = volumeResult(result, snapshot, opportunity, {
    retention: settings.lpPercent / 100,
  });
  const limit = breakEvenCompetition(inputs, {
    ...settings,
    competitor: baseline,
  });
  return {
    sampled,
    alternateEdge: alternate.totalEdge,
    costs: entryCosts(day, result, scenario, selected),
    longest,
    book,
    limit,
    calibration: {
      replayShare,
      sampleShare,
      hourlyFees,
      active: hourly.active,
      fiveMinute: fiveMinute?.fees,
      minute: result.fees,
      minuteActive: result.inRange,
    },
    cases,
    selected,
    baseline,
    slot: first.chainSlot,
    settings,
    losses,
    profile,
    pool: result.pool,
    example,
  };
}

export type DailyEntries = NonNullable<ReturnType<typeof dailyEntries>>;
export type PricedDay = DailyEntries["selected"]["rows"][number];

export function entryCsv({
  costs,
  settings,
  selected,
  profile,
  pool,
  baseline,
  slot,
  sampled,
}: DailyEntries) {
  const { capital, costUsd, lpPercent, feeBps } = settings;
  const columns = [
    "pool",
    "profile",
    "entry_utc",
    "usd",
    "round_trip_usd",
    "fixed_usd",
    "swap_budget_bps",
    "replay_swap_bps_est",
    "depth_source",
    "reference_slot",
    "reference_liquidity",
    "depth_multiplier",
    "fee_bps",
    "lp_retention_pct",
    "traded_hours",
    "low_over_entry",
    "high_over_entry",
    "active_fraction_est",
    "eligible_volume_usd_est",
    "position_liquidity",
    "volume_weighted_share",
    "peak_share",
    "break_even_share",
    "max_constant_competing_liquidity",
    "even_all_fees_insufficient",
    "hold_exit_usd",
    "lp_principal_usd",
    "fees_usd_est",
    "net_pnl_usd",
    "vs_holding_usd",
  ];
  const lines = selected.rows.map((r) => [
    pool,
    profile,
    new Date(r.day).toISOString(),
    capital,
    costUsd,
    costs.fixed,
    costs.current,
    costs.estimate?.rate,
    sampled ? "sampled" : "fixed",
    sampled ? null : slot,
    sampled ? null : baseline,
    selected.multiplier,
    feeBps,
    lpPercent,
    r.hours,
    r.low,
    r.high,
    r.active,
    r.eligibleVolume,
    r.depth * capital,
    r.share,
    r.peak,
    r.requiredShare,
    r.maxCompetitor,
    r.requiredShare === null,
    r.hold * capital,
    r.principal * capital,
    r.fees,
    r.pnl,
    r.edge,
  ]);
  return [columns, ...lines].map((line) => line.join(",")).join("\r\n");
}

// All samples used for income, split at UTC midnight. The closing snapshot
// is only an endpoint and is never used to price the previous interval.
export function sampleCsv({
  pool,
  profile,
  selected,
  book,
  settings,
}: DailyEntries) {
  const header = [
    "pool",
    "profile",
    "entry_utc",
    "first_hour_utc",
    "hours",
    "sample_utc",
    "chain_slot",
    "last_write_slot",
    "active_liquidity",
    "depth_multiplier",
    "position_liquidity",
    "eligible_volume_usd_est",
    "fee_bps",
    "lp_retention_pct",
    "fees_usd_est",
  ];
  const lines = selected.rows.flatMap((row) => {
    let hour = 0;
    const position = settings.capital * row.depth;
    return (row.slices ?? []).map((s) => {
      const start = row.day + hour * 3_600_000;
      hour += s.hours;
      const share = position / (position + s.liquidity * selected.multiplier);
      const fees =
        (share * s.volume * settings.feeBps * settings.lpPercent) / 1_000_000;
      return [
        pool,
        profile,
        new Date(row.day).toISOString(),
        new Date(start).toISOString(),
        s.hours,
        new Date(book.start + s.minute * 60_000).toISOString(),
        s.slot,
        s.written,
        s.liquidity,
        selected.multiplier,
        position,
        s.volume,
        settings.feeBps,
        settings.lpPercent,
        fees,
      ];
    });
  });
  return [header, ...lines].map((line) => line.join(",")).join("\r\n");
}
