import { equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkExample, defaults, recalculate } from "../app/example/day";
import { EntryWindows } from "../components/entry-windows";

test("entry timing flags the token deposited in each one-sided window", async () => {
  const sample = new URL("../public/pump-day.json", import.meta.url);
  const day = await checkExample(JSON.parse(readFileSync(sample, "utf8")));
  const { snapshot, original } = day;
  const symbols = { baseSymbol: "PUMP", quoteSymbol: "SOL" };
  const render = (
    result: typeof original,
    labels: Partial<typeof symbols> = symbols
  ) =>
    renderToStaticMarkup(
      createElement(EntryWindows, { snapshot, result, ...labels })
    );

  const balanced = render(original);
  equal(balanced.split("only at entry").length - 1, 1);
  equal(balanced.includes("SOL only at entry"), true);
  equal(balanced.includes("$1.65 in round-trip costs"), true);
  equal(render(original, {}).includes("Quote token only at entry"), true);
  equal(
    render(recalculate(day, defaults).Conservative).includes("only at entry"),
    false
  );

  const { market, data } = restoreReplay(snapshot);
  const { pool, capital, minutes } = original;
  const belowRange = replay(
    { pool, capital, minutes, range: { low: 0.0035, high: 0.004 } },
    market,
    data
  );
  equal(render(belowRange).split("PUMP only at entry").length - 1, 4);
});
