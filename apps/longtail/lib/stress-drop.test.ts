import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { dayBook } from "./day-book";
import { stressDrop } from "./stress-drop";

test("CoinGecko stress presets retain full precision and count independent daily drops", () => {
  const observed = stressDrop("observed", dayBook);
  equal(observed.input, "5.24");
  equal(observed.value, dayBook.closeDrawdown);
  deepEqual(observed.frequency, { total: 30, matches: 6 });
  const worst = stressDrop("worst", dayBook);
  equal(worst.input, "15.20");
  equal(worst.value, dayBook.stress?.worst);
  deepEqual(worst.frequency, { total: 30, matches: 1 });
  deepEqual(stressDrop({ custom: "10" }, dayBook).frequency, {
    total: 30,
    matches: 2,
  });
});

test("custom drop bounds and blank edits never silently price an invalid scenario", () => {
  for (const custom of ["", "-1", "0", "0.09", "99.1", "100", "NaN"]) {
    equal(stressDrop({ custom }, dayBook).value, undefined);
  }
  equal(stressDrop({ custom: "0.1" }, dayBook).value, 0.001);
  equal(stressDrop({ custom: "99" }, dayBook).value, 0.99);
  const missing = stressDrop("worst", { closeDrawdown: 0.14 });
  equal(missing.value, 0.14);
  equal(missing.frequency, undefined);
});

test("flat and rising closes never count as a drop and ties include decimal roundoff", () => {
  const book = {
    closeDrawdown: 0,
    stress: { drops: [0, 1 - 0.9, 0, 0.09], worst: 1 - 0.9 },
  };
  equal(stressDrop("observed", book).frequency?.matches, 2);
  equal(stressDrop({ custom: "10" }, book).frequency?.matches, 1);
});
