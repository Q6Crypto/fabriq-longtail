import { type Profile, profiles } from "./range-recommendations";
import type { fitHourly } from "./refit-history";
import type { RefitRow } from "./refit-math";

type Point = readonly [
  minute: number,
  slot: number,
  written: number,
  liquidity: number,
];
type Period = readonly [index: number, hours: number, ...volumes: number[]];
export type DepthHistory = {
  pool: string;
  start: number;
  samples: readonly Point[];
  periods: readonly (readonly Period[])[];
};
export type DepthSlice = {
  minute: number;
  slot: number;
  written: number;
  liquidity: number;
  hours: number;
  volume: number;
};

const minutesPerDay = 1440;
const days = 30;

// The last observation closes the study. It cannot earn fees in an earlier hour.
export function depthSchedule(samples: readonly Point[]) {
  if (
    samples.length !== 100 ||
    samples[0][0] !== 0 ||
    samples.at(-1)?.[0] !== days * minutesPerDay
  ) {
    throw new Error("Missing depth endpoints or samples");
  }
  let longest = 0;
  for (const [i, [minute, slot, written, liquidity]] of samples.entries()) {
    const prev = samples[i - 1];
    if (
      !(
        Number.isSafeInteger(minute) &&
        Number.isSafeInteger(slot) &&
        Number.isSafeInteger(written) &&
        written > 0 &&
        written <= slot &&
        Number.isFinite(liquidity) &&
        liquidity > 0
      ) ||
      (prev && (minute <= prev[0] || slot <= prev[1]))
    ) {
      throw new Error("Missing or invalid sampled liquidity");
    }
    if (prev) {
      longest = Math.max(longest, minute - prev[0]);
    }
  }
  if (longest > 480) {
    throw new Error("Gap exceeds eight hours");
  }
  let index = 0;
  const intervals = Array.from({ length: days }, (_, day) => {
    const groups: { index: number; from: number; hours: number }[] = [];
    for (let h = 0; h < 24; h++) {
      const opening = day * minutesPerDay + h * 60;
      while (samples[index + 1][0] <= opening) {
        index += 1;
      }
      const previous = groups.at(-1);
      if (previous?.index === index) {
        previous.hours += 1;
      } else {
        groups.push({ index, from: h, hours: 1 });
      }
    }
    return groups;
  });
  return { intervals, longest };
}

// Sum eligible turnover, not liquidity. Different liquidity levels have to be
// priced separately every time the user edits capital or competition.
export function groupOpportunities(
  history: ReturnType<typeof fitHourly>,
  samples: readonly Point[]
) {
  const { intervals } = depthSchedule(samples);
  return intervals.map((groups, i) =>
    groups.map(
      ({ index, from, hours }): Period => [
        index,
        hours,
        ...history[i].hourly.map((values) =>
          Number(
            values
              .slice(from, from + hours)
              .reduce((a, b) => a + b, 0)
              .toPrecision(13)
          )
        ),
      ]
    )
  );
}

export function sampledRows(
  rows: RefitRow[],
  book: DepthHistory,
  pool: string,
  profile: Profile
) {
  if (
    book.pool !== pool ||
    rows.length !== days ||
    book.periods.length !== days
  ) {
    throw new Error("Depth history does not match the market");
  }
  const { intervals, longest } = depthSchedule(book.samples);
  const column = profiles.indexOf(profile);
  const series = rows.map((row, i) => {
    const periods = book.periods[i];
    if (
      row.day !== book.start + i * 86_400_000 ||
      periods.length !== intervals[i].length
    ) {
      throw new Error("Depth history does not match the entry dates");
    }
    const slices = periods.map(([index, hours, ...volumes], j) => {
      const group = intervals[i][j];
      if (
        index !== group.index ||
        hours !== group.hours ||
        volumes.length !== profiles.length
      ) {
        throw new Error("Depth window does not match candle hours");
      }
      const [minute, slot, written, liquidity] = book.samples[index];
      return {
        minute,
        slot,
        written,
        liquidity,
        hours,
        volume: volumes[column],
      };
    });
    return { ...row, slices };
  });
  return { series, longest };
}
