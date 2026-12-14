import {
  type Pool,
  type SimulationResult,
  simulationInput,
  simulationQuery,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { type FormValues, roundTripCost, splitLookback } from "./simulation";

const costTolerance = 1e-9;

// Trim floating-point noise from the derived total only in share URLs.
function sharedCost(value: number, capital: number) {
  const shorter = Number(value.toPrecision(15));
  const tolerance = Math.min(costTolerance, Number.EPSILON * value);
  return shorter <= capital && Math.abs(shorter - value) <= tolerance
    ? String(shorter)
    : String(value);
}

export function setupPath(result: SimulationResult, fields: FormValues) {
  const params = new URLSearchParams(simulationQuery(result));
  params.delete("pool");
  if (result.costUsd !== undefined) {
    params.set("costUsd", sharedCost(result.costUsd, result.capital));
  }
  if (result.costUsd && roundTripCost(fields) === result.costUsd) {
    params.set("fixed", String(Number(fields.overhead || 0)));
    params.set("bps", String(Number(fields.swapBps || 0)));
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
  const order = simulationInput(params, now);
  if (!order?.end || Boolean(order.range) !== supportsRanges(market)) {
    return;
  }
  const fields = {
    capital: String(order.capital),
    low: order.range ? String(order.range.low) : "",
    high: order.range ? String(order.range.high) : "",
    overhead: String(Number(params.get("fixed") ?? order.costUsd ?? 0)),
    swapBps: String(Number(params.get("bps") ?? 0)),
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
