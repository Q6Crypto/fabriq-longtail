import {
  addressPattern,
  type SimulationResult,
} from "@fabriq/longtail-contracts";

export type SharedClose = {
  pool: string;
  end: number;
  baseSource: "CoinGecko" | "Fabriq";
  baseUsd: number;
  quoteUsd: number;
};

// Reprice both inventories at the same two USD marks. Keep each pool's
// historical balances, fees valued as earned, and trading costs intact.
export function atSharedClose(r: SimulationResult, close: SharedClose) {
  const { pool, end, baseSource, baseUsd, quoteUsd } = close;
  if (
    end !== r.end ||
    typeof pool !== "string" ||
    !addressPattern.test(pool) ||
    !(baseSource === "CoinGecko" || baseSource === "Fabriq") ||
    ![baseUsd, quoteUsd].every((price) => Number.isFinite(price) && price > 0)
  ) {
    throw new Error("Invalid shared exit prices.");
  }
  const holdValue = r.entry.base * baseUsd + r.entry.quote * quoteUsd;
  const principal = r.exit.base * baseUsd + r.exit.quote * quoteUsd;
  const finalValue = principal + r.fees - (r.costUsd ?? 0);
  if (!(Number.isFinite(holdValue) && Number.isFinite(finalValue))) {
    throw new Error("Invalid exit valuation.");
  }
  return {
    mark: { pool, end, baseSource, baseUsd, quoteSource: "Fabriq", quoteUsd },
    holdValue,
    finalValue,
    pnl: finalValue - r.capital,
    versusHolding: finalValue - holdValue,
    impermanentLoss: principal - holdValue,
  };
}
