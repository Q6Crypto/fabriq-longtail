import { deepEqual, equal, ok } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Independent reference for the exported PUMP/SOL capture, with no app or SDK
// imports. Meteora's @meteora-ag/dlmm 1.9.14, getPriceOfBinByBinId:
// https://github.com/MeteoraAg/dlmm-sdk/blob/main/ts-client/src/dlmm/helpers/weight.ts
// At 20 bps each negative step divides native price by 501/500. Walk down
// from par in fixed point, in lamports per micro-PUMP. The allocation and
// minute fees are estimates based on prior depth observations.
const q = 2n ** 64n;
type Bin = { id: number; price: bigint };
type Balance = { pump: bigint; sol: bigint };
type Sample = {
  slot: number;
  chainSlot: number;
  updatedSlot: number;
  price: number;
  binBaseFraction: number;
  binValue: number;
};

function grid() {
  const bins: Bin[] = [];
  let price = q;
  for (let id = 0; id >= -1600; id--) {
    bins.push({ id, price });
    price = (price * 500n) / 501n;
  }
  return bins;
}

function inventory(
  bins: Bin[],
  active: Bin,
  baseFraction: number,
  per: bigint
) {
  const fraction = BigInt(Math.round(baseFraction * Number(q)));
  ok(fraction >= 0n && fraction <= q);
  let pump = 0n;
  let sol = 0n;
  // Independently fund each bin. Below the market holds SOL, above it
  // holds PUMP. Only the active bin inherits the observed reserve mix.
  for (const { id, price } of bins) {
    if (id < active.id) {
      sol += per;
    } else if (id > active.id) {
      pump += (per * q) / price;
    } else {
      pump += (per * fraction) / price;
      sol += (per * (q - fraction)) / q;
    }
  }
  return { pump, sol };
}

function mark({ pump, sol }: Balance, active: Bin, usd: number) {
  return (Number(sol * q + pump * active.price) / Number(q) / 1e9) * usd;
}

function near(actual: number, expected: number, tolerance = 5e-7) {
  ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
}

test("Meteora PUMP/SOL per-bin native inventory and prior-depth fees reconcile the saved 15 minutes", () => {
  const local = new URL("../docs/dlmm-replay.json", import.meta.url);
  const standalone = new URL("../../../docs/dlmm-replay.json", import.meta.url);
  const { input, snapshot, result } = JSON.parse(
    readFileSync(existsSync(local) ? local : standalone, "utf8")
  ).payload;
  equal(input.pool, "HbjYfcWZBjCBYTJpZkLGxqArVmZVu3mQcRudb6Wg1sVh");
  deepEqual(snapshot.market, {
    dex: "meteora_dlmm",
    binStep: 20,
    baseDecimals: 6,
    quoteDecimals: 9,
  });
  const rows: number[] = snapshot.rows;
  const samples: Sample[] = snapshot.samples;
  equal(samples.length, 16);
  equal(rows.length, 6 * samples.length);
  const ladder = grid();
  const price = (bin: Bin) => Number(bin.price) / Number(q) / 1000;
  const usd = (bin: Bin) => price(bin) * rows[3];
  const low = ladder.find((bin) => usd(bin) <= input.range.low);
  const high = ladder.findLast((bin) => usd(bin) >= input.range.high);
  ok(low && high);
  deepEqual([low.id, high.id], [-1574, -1565]);
  near(usd(low), result.effectiveRange.low, 1e-15);
  near(usd(high), result.effectiveRange.high, 1e-15);
  const bins = ladder.filter(({ id }) => id >= low.id && id <= high.id);
  const active = samples.map((sample, i) => {
    equal(sample.slot, i);
    ok(sample.updatedSlot <= sample.chainSlot);
    ok(i === 0 || sample.chainSlot > samples[i - 1].chainSlot);
    ok(sample.binValue > 0);
    const match = ladder.find(
      (bin) => Math.abs(price(bin) - sample.price) < 1e-15
    );
    ok(match);
    return match;
  });

  // Maximize the equal whole-lamport budget per bin, independently of
  // the continuous position model. Native token legs round down.
  let per = 0n;
  let upper = BigInt(Math.floor((input.capital * 1e9) / rows[3]));
  const budget = upper * q;
  const balance = (i: number, amount: bigint) =>
    inventory(bins, active[i], samples[i].binBaseFraction, amount);
  while (upper - per > 1n) {
    const mid = (per + upper) / 2n;
    const { pump, sol } = balance(0, mid);
    if (sol * q + pump * active[0].price <= budget) {
      per = mid;
    } else {
      upper = mid;
    }
  }
  equal(per, 1_742_867_100n);
  const entry = balance(0, per);
  const exit = balance(15, per);
  near(Number(entry.pump), result.entry.base * 1e6, 120);
  near(Number(entry.sol), result.entry.quote * 1e9, 2);
  near(Number(exit.pump), result.exit.base * 1e6, 120);
  equal(exit.sol, 0n);
  equal(result.exit.quote, 0);

  let close = rows[0];
  let solUsd = rows[3];
  let poolFees = 0;
  let fees = 0n;
  let eligible = 0;
  let peak: number = input.capital;
  let drawdown = input.costUsd / input.capital;
  const lower = (price(low) ** 2 * 500) / 501;
  const upperEdge = (price(high) ** 2 * 501) / 500;
  equal(result.pnlSeries.length, samples.length);
  equal(result.pnlSeries[0].pnl, -input.costUsd);
  for (let i = 1; i <= 15; i++) {
    const offset = 6 * i;
    close = rows[offset] || close;
    solUsd = rows[offset + 3] || solUsd;
    const min = rows[offset + 1] || close;
    const max = rows[offset + 2] || close;
    const gross = rows[offset + 4];
    poolFees += gross;
    // In this capture each minute lies fully within the funded bin cells
    // or fully below them. Test both extremes against geometric midpoints.
    if (max ** 2 >= lower) {
      ok(min ** 2 >= lower && max ** 2 < upperEdge);
      eligible += 1;
      const prior = BigInt(Math.round(samples[i - 1].binValue * 1e9));
      fees += (BigInt(Math.round(gross * 1e12)) * per) / (prior + per);
    }
    const value =
      mark(balance(i, per), active[i], solUsd) +
      Number(fees) / 1e12 -
      input.costUsd;
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, 1 - value / peak);
    equal(result.pnlSeries[i].time, snapshot.start + i * 60_000);
    near(value - input.capital, result.pnlSeries[i].pnl);
  }
  equal(eligible, 9);
  near(drawdown, result.maxDrawdown, 1e-9);
  near(eligible / 15, result.inRange);
  near(poolFees, result.poolFees);
  near(Number(fees) / 1e12, result.fees, 1e-9);
  const hold = mark(entry, active[15], solUsd);
  const principal = mark(exit, active[15], solUsd);
  const total = principal + Number(fees) / 1e12 - input.costUsd;
  near(hold, result.holdValue);
  near(principal - hold, result.impermanentLoss);
  near(total, result.finalValue);
  near(total - hold, result.versusHolding);
  near(total - input.capital, result.pnl);
});
