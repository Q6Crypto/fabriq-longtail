import type { PoolStudy } from "./pool-study";
import { profiles } from "./range-recommendations";
import { depthSchedule } from "./refit-depth";

const columns = [
  "pool",
  "profile",
  "venue",
  "tick_spacing",
  "inverted",
  "base_decimals",
  "quote_decimals",
  "entry_utc",
  "training_hour_utc",
  "traded_log_distance",
  "entry_base_usd",
  "day_exit_base_usd",
  "test_hour_utc",
  "quote_start_usd",
  "quote_end_usd",
  "quote_start_source",
  "quote_end_source",
  "quote_start_age_min",
  "quote_end_age_min",
  "base_low_in_quote",
  "base_high_in_quote",
  "gross_pool_fee_usd",
  "active_volume_usd",
  "lp_retention_pct",
  "fee_bps",
  "deposit_usd",
  "round_trip_usd",
  "depth_source",
  "sample_slot",
  "last_write_slot",
  "active_liquidity",
  "depth_multiplier",
  "position_liquidity",
  "estimated_lp_fee_usd",
];

// One row per test hour. Training observations pair with the same UTC
// hour on the preceding day, and have no access to the test day's marks.
export function hourlyAuditCsv(study: PoolStudy) {
  const { quality, book, audit, settings, selected, profile, sampled } = study;
  const { market } = audit;
  const { intervals } = depthSchedule(book.samples);
  const profileIndex = profiles.indexOf(profile);
  const rows = [columns.join(",")];
  for (const [day, group] of audit.rows.entries()) {
    const entry = selected.rows[day];
    const position = entry.depth * settings.capital;
    const sampledHours = intervals[day].flatMap((s) =>
      new Array<number>(s.hours).fill(s.index)
    );
    for (const [hour, b] of group.inputs.entries()) {
      const start = quality?.marks[day * 24 + hour];
      const end = quality?.marks[day * 24 + hour + 1];
      const [, slot, written, depth] =
        book.samples[sampled ? sampledHours[hour] : 0];
      const share = position / (position + depth * selected.multiplier);
      const eligible = group.hourly[profileIndex][hour];
      const grossFee = (b.turnover * settings.feeBps) / 10_000;
      const fees =
        (eligible * settings.feeBps * settings.lpPercent * share) / 1_000_000;
      rows.push(
        [
          study.pool,
          profile,
          market.dex,
          market.binStep,
          Boolean(market.inverted),
          market.baseDecimals,
          market.quoteDecimals,
          new Date(entry.day).toISOString(),
          new Date(b.fitAt).toISOString(),
          b.distance,
          b.anchor,
          b.exit,
          new Date(b.at).toISOString(),
          b.quoteStart,
          b.quoteEnd,
          start?.source ?? "hourly candle",
          end?.source ?? "hourly candle",
          start?.ageMinutes,
          end?.ageMinutes,
          b.low,
          b.high,
          grossFee,
          eligible,
          settings.lpPercent,
          settings.feeBps,
          settings.capital,
          settings.costUsd,
          sampled ? "sampled" : "fixed",
          slot,
          written,
          depth,
          selected.multiplier,
          position,
          fees,
        ].join(",")
      );
    }
  }
  return rows.join("\r\n");
}
