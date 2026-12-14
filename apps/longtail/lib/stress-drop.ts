import type { Recommendations } from "./range-recommendations";

export type DropChoice = "observed" | "worst" | { custom: string };

// Presets use the exact observed loss. Rounding the input for display
// must not change the budget or drop the worst day from its own count.
export function stressDrop(
  choice: DropChoice,
  { closeDrawdown, stress }: Pick<Recommendations, "closeDrawdown" | "stress">
) {
  const daily = stress?.drops.length ? stress : undefined;
  const worst = choice === "worst" && daily !== undefined;
  const custom = typeof choice === "object";
  const observed = worst ? daily.worst : closeDrawdown;
  const input = custom ? choice.custom : (observed * 100).toFixed(2);
  const value = custom ? Number(input) / 100 : observed;
  const valid = custom
    ? value >= 0.001 && value <= 0.99
    : value >= 0 && value < 1;
  const frequency =
    valid && daily
      ? {
          total: daily.drops.length,
          matches: daily.drops.filter(
            (loss) => loss > 0 && loss + 1e-12 >= value
          ).length,
        }
      : undefined;
  return { input, value: valid ? value : undefined, frequency, worst, daily };
}
