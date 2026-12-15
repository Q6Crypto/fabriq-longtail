import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { money, nearestPoint, pnlPlot, scaleLabel } from "./pnl-plot";

const at = (minute: number, pnl: number) => ({
  time: Date.UTC(2026, 5, 12) + minute * 60_000,
  pnl,
});

test("a one-minute flat replay has a centered baseline and two distinct endpoints", () => {
  const plot = pnlPlot([at(0, 0), at(1, 0)]);
  ok(plot);
  equal(plot.path, "0,50 100,50");
  equal(plot.zero, 50);
  ok(plot.ticks.includes(0));
  equal(pnlPlot([]), null);
  equal(pnlPlot([at(0, 0)]), null);
});

test("irregular replay samples use elapsed time for the path and crosshair", () => {
  const points = [at(0, 0), at(1, -2), at(3, 5), at(100, 3)];
  const plot = pnlPlot(points);
  ok(plot);
  equal(plot.x(points[2].time), 3);
  ok(plot.y(5) < plot.zero);
  ok(plot.y(-2) > plot.zero);
  equal(nearestPoint(points, at(-1, 0).time), 0);
  equal(nearestPoint(points, at(3, 0).time), 2);
  equal(nearestPoint(points, at(45, 0).time), 2);
  equal(nearestPoint(points, at(52, 0).time), 3);
  equal(nearestPoint(points, at(101, 0).time), 3);
});

test("small USD moves remain visible on positive and negative plots", () => {
  for (const change of [-0.000_002, 0.000_002]) {
    const plot = pnlPlot([at(0, 0), at(1, change)]);
    ok(plot);
    ok(Math.abs(plot.y(change) - plot.zero) > 80);
    ok(plot.ticks.includes(0));
    equal(new Set(plot.ticks.map(scaleLabel)).size, plot.ticks.length);
    equal(money(change), change < 0 ? "−<1¢" : "+<1¢");
  }
  equal(money(0), "$0.00");
  equal(money(-0.01), "−$0.01");
});

test("LP and holding share a dollar scale at the same irregular marks", () => {
  const series = [at(0, -2), at(2, 5), at(8, -3)];
  const hold = [0, 25, -8];
  const graph = pnlPlot(series, hold);
  ok(graph);
  equal(
    graph.benchmark,
    `0,${graph.y(0)} 25,${graph.y(25)} 100,${graph.y(-8)}`
  );
  equal(graph.y(25), 6);
  equal(graph.y(-8), 94);
  const gap = pnlPlot(series, hold, true);
  ok(gap);
  equal(gap.benchmark, undefined);
  equal(gap.last.pnl, 5);
  equal(gap.first.pnl, -2);
  equal(gap.points[1].pnl, -20);
  equal(series[1].pnl, 5);
  for (const broken of [
    [0, 1],
    [0, Number.NaN, 0],
  ]) {
    equal(pnlPlot(series, broken, true)?.relative, false);
    equal(pnlPlot(series, broken)?.benchmark, undefined);
  }
});
