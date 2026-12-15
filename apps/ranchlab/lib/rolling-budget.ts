import { stressSize } from "./range-outcomes";
import type { RollingReport } from "./rolling-coverage";

type Costs = {
  capital: number;
  fixedUsd?: number;
  costUsd: number;
  budgetUsd: number;
};

// Check every daily close against the initial capital. No fee income is
// needed to support a suggested size. Only the flat cost stays fixed.
function resize(loss: number, losses: number[], pricing: Costs) {
  const { budgetUsd: budget, fixedUsd: fixed, capital, costUsd } = pricing;
  const deposit =
    fixed === undefined
      ? undefined
      : stressSize({ budget, fixed, capital, costUsd, adverse: -loss });
  if (fixed === undefined || deposit === undefined) {
    return { loss };
  }
  const scaled = losses.map((n) => fixed + (n - fixed) * (deposit / capital));
  return {
    loss,
    deposit,
    exceeded: scaled.filter((n) => over(n, budget)).length,
    worst: scaled.at(-1),
  };
}

function over(loss: number, budget: number) {
  return loss > budget + Math.max(loss, budget) * Number.EPSILON * 64;
}

export function rollingBudget(rolling: RollingReport, pricing: Costs) {
  const { capital, costUsd, budgetUsd, fixedUsd } = pricing;
  if (
    !(
      Number.isFinite(capital) &&
      capital > 0 &&
      costUsd >= 0 &&
      costUsd <= capital &&
      Number.isFinite(budgetUsd) &&
      budgetUsd > 0
    ) ||
    (fixedUsd !== undefined && !(fixedUsd >= 0 && fixedUsd <= costUsd))
  ) {
    return;
  }
  const losses: number[] = [];
  for (const { dailyLoss } of rolling.rows) {
    if (
      dailyLoss === undefined ||
      !Number.isFinite(dailyLoss) ||
      dailyLoss < costUsd
    ) {
      return;
    }
    losses.push(dailyLoss);
  }
  losses.sort((a, b) => a - b);
  const worst = losses.at(-1);
  if (worst === undefined) {
    return;
  }
  return {
    days: rolling.days,
    total: losses.length,
    budgetUsd,
    exceeded: losses.filter((n) => over(n, budgetUsd)).length,
    closedOver: rolling.rows.filter((row) => over(-row.pnl, budgetUsd)).length,
    tail: resize(losses[Math.ceil(0.95 * losses.length) - 1], losses, pricing),
    worst: resize(worst, losses, pricing),
  };
}
export type RollingBudgetReport = NonNullable<ReturnType<typeof rollingBudget>>;
