import { readFile, stat } from "node:fs/promises";
import { evidenceCaveat, readReplayEvidence } from "../lib/replay-evidence";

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
  const usd = (n: number) =>
    n.toLocaleString("en-US", { style: "currency", currency: "USD" });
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
      evidenceCaveat,
    ].join("\n")
  );
}

if (process.argv.length !== 3) {
  console.error(
    "Usage: bun apps/longtail/scripts/verify-replay.ts <replay.json>"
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
