import {
  intervalMs,
  maxReplaySnapshots,
  type Pool,
  type PoolCandles,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { SOL_MARKET } from "./paired-history";
import { type DepthHistory, groupOpportunities } from "./refit-depth";
import { fitHourly, type RefitDay } from "./refit-history";
import { sampledLpPercent } from "./volume-replay";

const venues = new Set([
  "orca_whirlpool",
  "raydium_clmm",
  "pancakeswap_clmm",
  "byreal_clmm",
]);
const span = 30 * intervalMs["1d"];
const minutes = span / intervalMs["1m"];

export function supportsDailyStudy(market: Pool): boolean {
  const { dex, binStep, feeBps } = market;
  return (
    venues.has(dex) &&
    supportsRanges(market) &&
    binStep !== undefined &&
    Number.isInteger(binStep) &&
    binStep > 0 &&
    binStep <= 65_535 &&
    feeBps !== null &&
    Number.isFinite(feeBps) &&
    feeBps > 0 &&
    feeBps < 10_000
  );
}

type StudyInput = {
  market: Pool;
  end: number;
  snapshot: ReplaySnapshot;
  assetPages: PoolCandles[];
  solPages?: PoolCandles[];
};
export type LiveRefitData = {
  days: RefitDay[];
  book: DepthHistory;
  feeBps: number;
  lpPercent?: number;
  quoteSource: "CoinGecko" | "Fabriq";
  carriedMinutes: number;
};

function checkWindow({ market, snapshot, end }: StudyInput) {
  if (
    !Number.isSafeInteger(end) ||
    end <= span ||
    end % intervalMs["1d"] !== 0 ||
    snapshot.end !== end ||
    snapshot.start !== end - span
  ) {
    throw new Error("Expected 30 complete UTC days of pool history.");
  }
  const venue = snapshot.market;
  if (
    !venue ||
    venue.dex !== market.dex ||
    venue.binStep !== market.binStep ||
    (market.inverted !== undefined && market.inverted !== venue.inverted) ||
    ![venue.baseDecimals, venue.quoteDecimals].every(
      (n) => Number.isInteger(n) && n >= 0 && n <= 255
    )
  ) {
    throw new Error("The replay market does not match the selected pool.");
  }
  const carried = snapshot.carriedMinutes ?? 0;
  if (
    !Number.isInteger(carried) ||
    carried < 0 ||
    carried > minutes ||
    !Array.isArray(snapshot.rows) ||
    !snapshot.rows.every(Number.isFinite)
  ) {
    throw new Error("The pool replay contains incomplete price history.");
  }
}

// The API pins the pool account to chainSlot. updatedSlot can be older if
// the account did not change. groupOpportunities checks both and rejects gaps.
function depthPoints(snapshot: ReplaySnapshot): DepthHistory["samples"] {
  if (
    snapshot.status !== "complete" ||
    snapshot.requested !== maxReplaySnapshots ||
    snapshot.samples?.length !== maxReplaySnapshots
  ) {
    throw new Error("This test needs all 100 historical Solana snapshots.");
  }
  return snapshot.samples.map((s) => {
    if (
      !(
        s?.chainSlot &&
        s.updatedSlot &&
        s.liquidity &&
        Number.isFinite(s.price)
      ) ||
      s.price <= 0
    ) {
      throw new Error(
        "An account snapshot lacks a price, active liquidity or slot."
      );
    }
    return [s.slot, s.chainSlot, s.updatedSlot, s.liquidity] as const;
  });
}

// ReplaySnapshot carries market metadata but no address. The request layer
// must first match the enclosing simulation's pool to market.address.
export function liveRefitData(input: StudyInput): LiveRefitData {
  const { market, end, snapshot, assetPages, solPages } = input;
  if (!supportsDailyStudy(market) || market.feeBps === null) {
    throw new Error(
      "Select a concentrated pool with known tick spacing and fee tier."
    );
  }
  checkWindow(input);
  const samples = depthPoints(snapshot);
  const { history } = restoreReplay(snapshot).data;
  const lpPercent = sampledLpPercent(snapshot);
  if (
    lpPercent === undefined &&
    snapshot.samples.some((s) => s.protocolFeeRate !== undefined)
  ) {
    throw new Error("The protocol fee split changed or is incomplete.");
  }
  const usesSol = market.quote === SOL_MARKET.base;
  if (usesSol && !solPages?.length) {
    throw new Error("Missing CoinGecko SOL quote history.");
  }
  // For non-SOL pools only the boundary marks are needed. Never substitute
  // a dollar peg or use the next hour's close to infer the opening price.
  const quotes = usesSol
    ? { solPages: solPages ?? [] }
    : {
        quoteMarks: history.points
          .filter((_, i) => i % 60 === 0)
          .map((p) => p.quoteUsd),
      };
  const rows = fitHourly({
    pool: market,
    market: snapshot.market,
    entry: end,
    assetPages,
    ...quotes,
  });
  const book = {
    pool: market.address,
    start: snapshot.start,
    samples,
    periods: groupOpportunities(rows, samples),
  };
  return {
    days: rows.map((r) => r.factors),
    book,
    feeBps: market.feeBps,
    lpPercent,
    quoteSource: usesSol ? "CoinGecko" : "Fabriq",
    carriedMinutes: history.carriedMinutes ?? 0,
  };
}
