import {
  type Pool,
  type SimulationResult,
  simulationInput,
  simulationQuery,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { type FormValues, roundTripCost, splitLookback } from "./simulation";

const costTolerance = 1e-9;

export function setupPath(result: SimulationResult, fields: FormValues) {
  const params = new URLSearchParams(simulationQuery(result));
  params.delete("pool");
  const fixed = roundTripCost(fields);
  params.delete("costUsd");
  if (fixed) {
    params.set("fixed", String(fixed));
    params.set("costUsd", String(fixed));
  }
  return `/pool/${result.pool}?${params}`;
}

export type Setup = { fields: FormValues; end: number };
export function readSetup(
  query: string,
  market: Pick<Pool, "dex" | "binStep" | "address">,
  now = Date.now()
): Setup | undefined {
  const params = new URLSearchParams(query);
  params.set("pool", market.address);
  // Older shared links include both a fixed fee and an aggregate with swaps.
  if (params.has("bps") || params.has("priced")) {
    params.set("costUsd", params.get("fixed") ?? "0");
  }
  const order = simulationInput(params, now);
  if (!order?.end || Boolean(order.range) !== supportsRanges(market)) {
    return;
  }
  const fields: FormValues = {
    capital: String(order.capital),
    low: order.range ? String(order.range.low) : "",
    high: order.range ? String(order.range.high) : "",
    overhead: String(Number(params.get("fixed") ?? order.costUsd ?? 0)),
    lookback: splitLookback(order.minutes),
  };
  const cost = roundTripCost(fields);
  if (
    cost === undefined ||
    Math.abs(cost - (order.costUsd ?? 0)) > costTolerance
  ) {
    return;
  }
  return { fields, end: order.end };
}
