import { readFile, stat } from "node:fs/promises";
import { evidenceCaveat, readReplayEvidence } from "../lib/replay-evidence";
import type { RollingBudgetReport } from "../lib/rolling-budget";
import { replayFeeStress } from "../lib/window-insight";

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function coinGeckoLines(
  risk: Awaited<ReturnType<typeof readReplayEvidence>>["pairedRisk"]
) {
  const check = risk?.coinGecko;
  if (!check) {
    return [];
  }
  const { fees, feesOnly, withExit } = check;
  const calibration = risk?.calibration;
  const volume = risk?.input.volume;
  const lines = [
    `CoinGecko fees ${usd(fees)} at ${volume?.lpPercent}% LP retention · Net ${usd(feesOnly.net)} · Vs. holding ${usd(feesOnly.versusHolding)}`,
  ];
  if (volume?.omittedMinutes) {
    lines.push(`Partial volume · ${volume.omittedMinutes} minutes omitted`);
  }
  if (withExit) {
    lines.push(
      `CoinGecko fees and base exit at $${volume?.exitClose} · Net ${usd(withExit.net)} · Vs. holding ${usd(withExit.versusHolding)}`
    );
  }
  if (calibration) {
    lines.push(
      `Daily approximation on replay day · Fees ${usd(calibration.fees)} · ${(calibration.active * 100).toFixed(1)}% in range · Vs. holding ${usd(calibration.edge)}`
    );
  }
  return lines;
}

function sizingLines(sizing?: RollingBudgetReport) {
  if (!sizing) {
    return [];
  }
  return [
    `${sizing.days}d daily-close stress without LP fees · ${sizing.exceeded}/${sizing.total} over ${usd(sizing.budgetUsd)} · ${sizing.closedOver} over at exit including fees`,
    ...[sizing.tail, sizing.worst].map(
      (row, i) =>
        `${i === 0 ? "95th percentile" : "Worst observed"} loss ${usd(row.loss)}` +
        (row.deposit === undefined
          ? ""
          : ` · Deposit ${usd(row.deposit)} · ${row.exceeded}/${sizing.total} still over`)
    ),
  ];
}
function sensitivityLines(
  risk: Awaited<ReturnType<typeof readReplayEvidence>>["pairedRisk"]
) {
  const s = risk?.sensitivity;
  if (!s) {
    return [];
  }
  const name =
    risk?.input.plan?.cap === "median" ? "Median daily cap" : "Daily cap";
  const lines = [
    `Volume mode ${s.mode} · ${name} ${usd(s.capUsd)} · Median vs. holding capped ${usd(s.capped.medianEdge)}, full ${usd(s.historical.medianEdge)}`,
    `Rolling range USD ${s.range.low} to ${s.range.high} · Median time in range ${(100 * s.medianActive).toFixed(1)}%`,
  ];
  if (risk?.rolling && risk.calibration && risk.coinGecko) {
    const stress = replayFeeStress(
      risk.rolling,
      risk.calibration.fees,
      risk.coinGecko.fees
    );
    if (stress) {
      lines.push(
        `If the intraday fee shortfall repeated · ${stress.covered}/${risk.rolling.total} matched holding · Median vs. holding ${usd(stress.median)}`
      );
    }
  }
  return lines;
}
async function verify(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 16 * 1024 * 1024) {
    throw new Error("Expected a replay JSON file of at most 16 MiB.");
  }
  const file: unknown = JSON.parse(await readFile(path, "utf8"));
  const {
    original: result,
    sharedExit,
    pairedRisk,
  } = await readReplayEvidence(file);
  const displayed = sharedExit ?? result;
  const fixed = pairedRisk?.fixedFees;
  const rolling = pairedRisk?.rolling;
  console.log(
    [
      "Checksum, replay results and token balances verified offline.",
      result.pool,
      `${new Date(result.start).toISOString()} to ${new Date(result.end).toISOString()}`,
      `Deposit ${usd(result.capital)} · ${sharedExit ? `Shared exit prices (${sharedExit.mark.baseSource} base, Fabriq quote)` : "Pool exit prices"}`,
      `LP fees ${usd(result.fees)} · IL ${usd(displayed.impermanentLoss)} · Costs ${usd(result.costUsd ?? 0)}`,
      `Net P&L ${usd(displayed.pnl)} · LP vs. holding ${usd(displayed.finalValue - displayed.holdValue)}`,
      ...(sharedExit
        ? [
            `At pool prices · Net P&L ${usd(result.pnl)} · LP vs. holding ${usd(result.finalValue - result.holdValue)}`,
          ]
        : []),
      ...coinGeckoLines(pairedRisk),
      ...(pairedRisk
        ? [
            `${pairedRisk.total} paired ${pairedRisk.days}-day scenarios verified. No fees · 95th-percentile loss ${usd(pairedRisk.noFees.tail.loss)} · Worst loss ${usd(pairedRisk.noFees.worst.loss)}`,
          ]
        : []),
      ...(fixed
        ? [
            `Matched holding after costs · ${fixed.covered}/${fixed.total} at fixed ${usd(fixed.fees)} · ${fixed.halfCovered}/${fixed.total} at half fees`,
            ...(fixed.grossFees ? ["Gross fees assume no protocol cut."] : []),
            ...(fixed.unknownImpact ? ["Price impact unknown."] : []),
          ]
        : []),
      ...(rolling
        ? [
            `Rolling ${rolling.days}-day scenarios · ${rolling.covered}/${rolling.total} matched holding using daily volume · ${rolling.halfCovered}/${rolling.total} at half fees`,
            `Median net ${usd(rolling.medianPnl)} · Median vs. holding ${usd(rolling.medianEdge)} · Worst vs. holding ${usd(rolling.worstEdge)}. Assumes replay liquidity and uniform volume between closes.`,
          ]
        : []),
      ...sensitivityLines(pairedRisk),
      ...sizingLines(pairedRisk?.rollingBudget),
      ...(rolling?.limited
        ? [
            `At ${rolling.limited.percent}% active liquidity share · ${rolling.limited.covered}/${rolling.total} matched holding · Median vs. holding ${usd(rolling.limited.median)}`,
          ]
        : []),
      evidenceCaveat,
    ].join("\n")
  );
}

if (process.argv.length !== 3) {
  console.error(
    "Usage: bun apps/ranchlab/scripts/verify-replay.ts <replay.json>"
  );
  process.exitCode = 2;
} else {
  try {
    await verify(process.argv[2]);
  } catch {
    // Do not echo arbitrary JSON or paths from an untrusted download.
    console.error(
      "Verification failed. Check the file, its checksum and the simulation version."
    );
    process.exitCode = 1;
  }
}
