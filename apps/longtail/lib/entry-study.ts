import { nearHold } from "./data";
import type { appliedRate } from "./quote-cost";
import type { Profile } from "./range-recommendations";
import { type DepthHistory, sampledRows } from "./refit-depth";
import { type RefitDay, refitRows } from "./refit-history";
import { breakEvenCompetition, refitReport } from "./refit-math";

export const competitionLevels = [0.5, 1, 2, 5] as const;
export type EntryChoices = {
  profile: Profile;
  competition?: (typeof competitionLevels)[number];
  retention?: number;
  fixedDepth?: boolean;
};

type Terms = {
  capital: number;
  costUsd: number;
  feeBps: number;
  lpPercent: number;
};

type Basis = {
  pool: string;
  days: readonly RefitDay[];
  book: DepthHistory;
  baseline: number;
  slot: number;
  settings: Terms;
  choices: EntryChoices;
};

// A cost change shifts the entire fee scenario by the same dollar amount.
export function feeTest(
  edge: number,
  capital: number,
  low: number,
  high: number
) {
  const crosses = low <= 0 && high >= 0;
  return { low, high, crosses, tie: crosses || nearHold(edge, capital) };
}

export function entryStudy({
  pool,
  days,
  book,
  baseline,
  slot,
  settings,
  choices,
}: Basis) {
  const { profile, competition = 1 } = choices;
  const fixed = refitRows(days, profile);
  const { series, longest } = sampledRows(fixed, book, pool, profile);
  const sampled = !choices.fixedDepth;
  const inputs = sampled ? series : fixed;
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

  const limit = breakEvenCompetition(inputs, {
    ...settings,
    competitor: baseline,
  });
  const totalFees = selected.rows.reduce((sum, row) => sum + row.fees, 0);
  // A sensitivity range for varying fee income only. This is not a confidence interval.
  const stress = feeTest(
    selected.totalEdge,
    settings.capital * selected.rows.length,
    selected.totalEdge - totalFees * 0.05,
    selected.totalEdge + totalFees * 0.05
  );
  return {
    sampled,
    alternateEdge: alternate.totalEdge,
    longest,
    book,
    limit,
    cases,
    selected,
    baseline,
    slot,
    settings,
    losses,
    profile,
    pool,
    stress,
  };
}

export type Study = ReturnType<typeof entryStudy> & {
  costs: {
    current: number;
    fixed: number;
    limit: number;
    estimate?: {
      rate: number;
      patch: ReturnType<typeof appliedRate>;
      totalEdge: number;
    };
  };
};
export type PricedDay = Study["selected"]["rows"][number];

export function entryCsv({
  costs,
  settings,
  selected,
  profile,
  pool,
  baseline,
  slot,
  sampled,
}: Study) {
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
export function sampleCsv({ pool, profile, selected, book, settings }: Study) {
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
