import type { SimulationResult } from "@fabriq/longtail-contracts";
import { nearHold } from "../../lib/data";
import { refits } from "../../lib/refit-captures";
import { refitRows } from "../../lib/refit-history";
import { refitReport } from "../../lib/refit-math";
import type { Day } from "./day";
import { savedVolume } from "./fee-coverage";
import { competitionLevels, type Scenario } from "./scenario";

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
  const inputs = refitRows(refits[example], profile);
  const settings = {
    capital: result.capital,
    costUsd: result.costUsd ?? 0,
    feeBps: opportunity.rate,
    lpPercent: retention ?? opportunity.lpPercent ?? 100,
  };
  const cases = competitionLevels.map((multiplier) => ({
    multiplier,
    ...refitReport(inputs, { ...settings, competitor: baseline * multiplier }),
  }));
  const selected = cases.find((c) => c.multiplier === competition) ?? cases[1];
  const losses = selected.rows.filter(
    (row) =>
      row.edge > 0 && !nearHold(row.edge, settings.capital) && row.pnl < 0
  ).length;
  return {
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
  settings,
  selected,
  profile,
  pool,
  baseline,
  slot,
}: DailyEntries) {
  const { capital, costUsd, lpPercent, feeBps } = settings;
  const columns = [
    "pool",
    "profile",
    "entry_utc",
    "usd",
    "round_trip_usd",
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
    "assumed_share",
    "break_even_share",
    "max_competing_liquidity",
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
    slot,
    baseline,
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
