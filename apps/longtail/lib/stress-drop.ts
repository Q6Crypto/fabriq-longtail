import type { Recommendations } from "./range-recommendations";

export type DropChoice = "observed" | "worst" | "intraday" | { custom: string };

function frequency(observations: number[] | undefined, threshold: number) {
  if (!observations?.length) {
    return;
  }
  return {
    total: observations.length,
    matches: observations.filter(
      (loss) => loss > 0 && loss + 1e-12 >= threshold
    ).length,
  };
}

// Presets use the exact observed loss. Rounding the input for display
// must not change the budget or drop the worst day from its own count.
export function stressDrop(
  choice: DropChoice,
  { closeDrawdown, stress }: Pick<Recommendations, "closeDrawdown" | "stress">
) {
  const daily = stress?.intraday.length ? stress : undefined;
  const intraday = daily?.intraday[0];
  const worst = daily?.closes?.length ? Math.max(...daily.closes) : undefined;
  const custom = typeof choice === "object";
  const presets = { intraday, worst, observed: closeDrawdown };
  const preset = custom || presets[choice] === undefined ? "observed" : choice;
  const loss = presets[preset] ?? closeDrawdown;
  const input = custom ? choice.custom : (loss * 100).toFixed(2);
  const value = custom ? Number(input) / 100 : loss;
  const valid = custom
    ? value >= 0.001 && value <= 0.99
    : value >= 0 && value < 1;
  const observations = preset === "worst" ? daily?.closes : daily?.intraday;
  return {
    input,
    value: valid ? value : undefined,
    frequency: valid ? frequency(observations, value) : undefined,
    worst,
    intraday,
    worstDay: daily?.worstDay,
    active: custom ? "custom" : preset,
  };
}
