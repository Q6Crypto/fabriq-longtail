import {
  type Pool,
  type SimulationResult,
  simulationInput,
  simulationQuery,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { type FormValues, splitLookback } from "./simulation";

export function setupPath(result: SimulationResult, _fields?: FormValues) {
  const params = new URLSearchParams(simulationQuery(result));
  params.delete("pool");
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
  const fields: FormValues = {
    capital: String(order.capital),
    low: order.range ? String(order.range.low) : "",
    high: order.range ? String(order.range.high) : "",
    lookback: splitLookback(order.minutes),
  };
  return { fields, end: order.end };
}
