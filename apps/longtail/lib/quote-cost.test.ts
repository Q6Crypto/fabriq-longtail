import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { maxCapital } from "@fabriq/longtail-contracts";
import { checkExample, initialSetup, recalculate } from "./fixtures/day";
import { quoteCost } from "./quote-cost";

function fixture(example: "xsol" | "pump") {
  const url = new URL(`./fixtures/data/${example}-day.json`, import.meta.url);
  return checkExample(JSON.parse(readFileSync(url, "utf8")), example);
}

function near(actual: number | undefined, expected: number) {
  ok(
    actual !== undefined && Math.abs(actual - expected) < 1e-9,
    `${actual} vs ${expected}`
  );
}

test("xSOL stops at the first possible change of active liquidity on either leg", async () => {
  const day = await fixture("xsol");
  const { original, snapshot } = day;
  const quote = (capital: string) => {
    const { Balanced } = recalculate(day, { ...initialSetup("xsol"), capital });
    return quoteCost(Balanced, snapshot, 25);
  };
  deepEqual(quoteCost(original, snapshot, 25), {
    limitUsd: 88.6,
    entryLimited: true,
    exitLimited: true,
  });
  deepEqual(quote("100"), {
    limitUsd: 88.6,
    entryLimited: false,
    exitLimited: true,
  });
  equal(quote("88.61")?.exitLimited, true);
  equal(quote("88.60")?.exitLimited, false);
  equal(quote("145.97")?.entryLimited, false);
  equal(quote("145.98")?.entryLimited, true);
  const small = quote("50");
  near(small?.swapUsd, 0.252_939_107_53);
  near(small?.impactUsd, 0.087_335_567_546);
});

test("PUMP entry uses exact output, exit uses exact input, no fixed or user-entered costs are added", async () => {
  const { original, snapshot } = await fixture("pump");
  const before = structuredClone({ original, snapshot });
  const estimate = quoteCost(original, snapshot, 16);
  equal(estimate?.limitUsd, 1812.86);
  near(estimate?.swapUsd, 1.748_824_871_569);
  near(estimate?.impactUsd, 0.075_263_347_109);
  deepEqual(quoteCost({ ...original, costUsd: 499 }, snapshot, 16), estimate);
  deepEqual({ original, snapshot }, before);
  const none = { base: 0, quote: 1 };
  near(
    quoteCost({ ...original, exit: none }, snapshot, 16)?.swapUsd,
    0.721_203_988_935
  );
  near(
    quoteCost({ ...original, entry: none }, snapshot, 16)?.swapUsd,
    1.027_620_882_634
  );
  deepEqual(quoteCost({ ...original, entry: none, exit: none }, snapshot, 16), {
    limitUsd: maxCapital,
    entryLimited: false,
    exitLimited: false,
    swapUsd: 0,
    impactUsd: 0,
  });
});

test("a native-order CLMM and a reversed one share quote-per-base grid math", async () => {
  const { original, snapshot } = await fixture("pump");
  // Reverse mints and use SOL as base. Compare with a direct constant
  // product calculation using the two virtual reserves at the endpoints.
  const { samples, market } = snapshot;
  const reversedSamples = samples.map((s) => ({ ...s, price: 1 / s.price }));
  const direct = {
    ...snapshot,
    samples: reversedSamples,
    market: { ...market, baseDecimals: 9, quoteDecimals: 6, inverted: false },
  };
  const result = {
    ...original,
    entryQuoteUsd: original.entryPrice,
    exitQuoteUsd: original.exitPrice,
    entryPrice: original.entryQuoteUsd,
    exitPrice: original.exitQuoteUsd,
    entry: { base: original.entry.quote, quote: original.entry.base },
    exit: { base: original.exit.quote, quote: original.exit.base },
  };
  const start = reversedSamples[0];
  const end = reversedSamples.at(-1);
  ok(start.liquidity && end?.liquidity);
  const x = start.liquidity / Math.sqrt(start.price);
  const y = start.liquidity * Math.sqrt(start.price);
  const u = end.liquidity / Math.sqrt(end.price);
  const v = end.liquidity * Math.sqrt(end.price);
  const purchase =
    ((x * y) / (x - result.entry.base) - y) * result.entryQuoteUsd;
  const sale = (v - (u * v) / (u + result.exit.base)) * result.exitQuoteUsd;
  const impact =
    purchase -
    result.entry.base * result.entryPrice +
    result.exit.base * result.exitPrice -
    sale;
  const quote = quoteCost(result, direct, 0);
  near(quote?.swapUsd, impact);
  near(quote?.impactUsd, impact);
});

test("unsupported markets, missing endpoint samples, bad fee rates and zero depth are never extrapolated", async () => {
  const { original, snapshot } = await fixture("xsol");
  const { samples, market } = snapshot;
  for (const fee of [-1, 10_000, Number.NaN]) {
    equal(quoteCost(original, snapshot, fee), undefined);
  }
  for (const dex of ["meteora_dlmm", "raydium_cpmm", "pancakeswap_clmm"]) {
    equal(
      quoteCost(original, { ...snapshot, market: { ...market, dex } }, 25),
      undefined
    );
  }
  for (const missing of [samples.slice(1), samples.slice(0, -1)]) {
    equal(
      quoteCost(original, { ...snapshot, samples: missing }, 25),
      undefined
    );
  }
  for (const depth of [0, -1, null, Number.NaN, Number.POSITIVE_INFINITY]) {
    const s = structuredClone(snapshot);
    s.samples[0].liquidity = depth;
    equal(quoteCost(original, s, 25), undefined);
  }
  const terminal = structuredClone(snapshot);
  terminal.samples[samples.length - 1].liquidity = 0.001;
  equal(quoteCost(original, terminal, 25)?.limitUsd, 0);
  samples[0].price = 0.001;
  equal(
    quoteCost(
      { ...original, entryPrice: 0.001 * original.entryQuoteUsd },
      snapshot,
      25
    ),
    undefined
  );
});
