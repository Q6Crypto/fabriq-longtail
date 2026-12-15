import type { PoolChart, SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { Clock3, Database } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  nearHold,
  pct,
  rangePercent,
  time,
  tone,
  usdAmount,
} from "../lib/data";
import { pairedInputs } from "../lib/paired-evidence";
import { money } from "../lib/pnl-plot";
import type { Profile, Recommendations } from "../lib/range-recommendations";
import type { FormValues } from "../lib/simulation";
import { duration, roundTripCost, snapshotSummary } from "../lib/simulation";
import { EntryWindows } from "./entry-windows";
import { PnlChart } from "./pnl-chart";
import { RangeOutcomes, ReplayRisk } from "./range-outcomes";
import { ReplayCoverage } from "./replay-coverage";
import { ReplayDownload } from "./replay-download";
import { ReplaySources, useSourceChecks } from "./replay-sources";
import { ShareSetup } from "./share-setup";
import { useLiveStress } from "./stress-sizing";
import { SwapCheck } from "./swap-check";
import { price } from "./vela-chart";
import { VenueLink } from "./venue-link";

function amount(n: number) {
  return n.toLocaleString("en-US", { maximumSignificantDigits: 7 });
}
function Delta({
  value,
  label,
  tied,
}: {
  value: number;
  label: string;
  tied?: boolean;
}) {
  return (
    <div>
      <small>
        {label}
        {tied === true && " · Near tie"}
      </small>
      <strong className={tied ? "" : tone(value)}>{money(value)}</strong>
    </div>
  );
}
function Evidence({ result: r }: { result: SimulationResult }) {
  const { helius: h, coverage: c } = r;
  const { label, depth } = snapshotSummary(h);
  const fallback = Math.max(0, Math.min(100, c.tvlFeeShare * 100));
  return (
    <div className="sim-evidence">
      <span>
        <Database size={13} />
        Fabriq · {r.minutes.toLocaleString("en-US")}{" "}
        {r.minutes === 1 ? "minute" : "minutes"}
      </span>
      <span>
        Helius · {label}
        {depth !== null && ` · ${depth}`}
      </span>
      {h.status !== "complete" && (
        <span className="sim-warning">Historical account data {h.status}</span>
      )}
      {fallback > 0 && (
        <span className="sim-warning">
          TVL used to estimate {fallback.toFixed(1)}% of in-range fee flow
        </span>
      )}
      {c.missingFeesUsd > 0 && (
        <span className="sim-warning">
          {usdAmount(c.missingFeesUsd)} of pool fees excluded for missing depth
        </span>
      )}
      {c.hourlyFeeMinutes > 0 && (
        <span>Hourly fee allocation · {duration(c.hourlyFeeMinutes)}</span>
      )}
    </div>
  );
}
function PositionDetails({
  data,
  result: r,
}: {
  data: PoolChart;
  result: SimulationResult;
}) {
  const base = data.baseToken.symbol;
  const quote = data.quoteToken.symbol;
  return (
    <div className="sim-method-grid">
      <div>
        <h3>At entry · ${price(r.entryPrice)}</h3>
        <p>
          {amount(r.entry.base)} {base} + {amount(r.entry.quote)} {quote}
        </p>
      </div>
      <div>
        <h3>At exit · ${price(r.exitPrice)}</h3>
        <p>
          {amount(r.exit.base)} {base} + {amount(r.exit.quote)} {quote} before
          fees
        </p>
      </div>
      <div>
        <h3>Effective range at entry</h3>
        <p>
          {r.effectiveRange
            ? `$${price(r.effectiveRange.low)} – $${price(r.effectiveRange.high)}`
            : "Full range"}
        </p>
        {r.effectiveRange !== null && (
          <p>
            {amount(r.effectiveRange.low / r.entryQuoteUsd)} –{" "}
            {amount(r.effectiveRange.high / r.entryQuoteUsd)} {quote} per {base}
          </p>
        )}
      </div>
    </div>
  );
}

export function ReplaySummary({
  overlay,
  result,
  updating,
}: {
  overlay: boolean;
  result: SimulationResult;
  updating: boolean;
}) {
  if (updating) {
    return (
      <div className="replay-summary">
        <output>Updating backtest…</output>
      </div>
    );
  }
  return (
    <div className="replay-summary">
      <Delta label="Net P&L" value={result.pnl} />
      {Boolean(overlay) && (
        <span
          className="native-key"
          title="The solid USD bounds move with the quote token. Dashed lines show requested entry prices."
        >
          Effective USD range
        </span>
      )}
      <Delta label="LP fees" value={result.fees} />
      <Delta label="IL" value={result.impermanentLoss} />
      <div>
        <small>In range</small>
        <strong>{rangePercent(result.inRange)}</strong>
      </div>
    </div>
  );
}

function windowControls(
  stress: ReturnType<typeof useLiveStress>,
  resize: (capital: string) => void,
  fixedUsd?: number
) {
  if (fixedUsd === undefined) {
    return;
  }
  return {
    budget: stress.value.budget,
    setBudget: (budget: string) => stress.change({ budget }),
    resize,
    fixedUsd,
  };
}
export function ReplayResults({
  resize,
  edit,
  fields,
  book,
  choose,
  snapshot,
  data,
  hidden,
  result: r,
  updating,
}: {
  book?: Recommendations;
  fields: FormValues;
  resize: (capital: string) => void;
  edit: (
    patch: Partial<Pick<FormValues, "capital" | "swapBps" | "swapOrigin">>
  ) => void;
  choose: (name: Profile) => void;
  snapshot?: ReplaySnapshot;
  data: PoolChart;
  hidden: boolean;
  result: SimulationResult;
  updating: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  const checks = useSourceChecks(
    { data, result: r, snapshot },
    !(hidden || updating)
  );
  const liveStress = useLiveStress();
  const rolling =
    checks.opportunity?.omittedMinutes === 0 ? book?.rolling : undefined;
  const costs =
    Number(fields.capital) === r.capital &&
    roundTripCost(fields) === (r.costUsd ?? 0)
      ? {
          fixedUsd: Number(fields.overhead || 0),
          swapBps: Number(fields.swapBps || 0),
        }
      : undefined;
  useEffect(() => {
    const panel = section.current;
    panel?.scrollIntoView({
      block: panel.offsetHeight + 32 > window.innerHeight ? "start" : "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, []);
  return (
    <section
      aria-busy={updating}
      aria-label="Simulation results"
      className="replay-results"
      hidden={hidden}
      ref={section}
    >
      <div className="result-heading">
        <h2>{updating ? "Updating results…" : "Simulation results"}</h2>
        <div className="result-actions">
          <VenueLink pool={data.market} />
          {!updating && <ShareSetup fields={fields} result={r} />}
          {snapshot !== undefined && !updating && (
            <ReplayDownload
              book={book}
              costs={costs}
              data={data}
              paired={pairedInputs({
                rolling,
                plan: {
                  mode: "capped",
                  dailyLoss: true,
                  cap: checks.selection.cap,
                },
                pool: r.pool,
                moves: book?.paired,
                budget: liveStress.value.budget,
                paired: liveStress.value.paired,
                opportunity: checks.opportunity,
                exit: checks.exit,
                retention: checks.selection.percent,
              })}
              result={r}
              snapshot={snapshot}
            />
          )}
          <small>
            <Clock3 size={14} /> {duration(r.minutes)}
          </small>
        </div>
      </div>
      <div className="sim-metrics">
        <div className="sim-net">
          <small>Estimated net P&amp;L</small>
          <strong className={tone(r.pnl)}>
            <b>{money(r.pnl)}</b> <span>{pct((r.pnl / r.capital) * 100)}</span>
          </strong>
        </div>
        <Delta label="Holding P&L" value={r.holdValue - r.capital} />
        <Delta label="Impermanent loss" value={r.impermanentLoss} />
        <Delta label="LP fees earned" value={r.fees} />
        <Delta
          label="LP vs. holding"
          tied={nearHold(r.finalValue - r.holdValue, r.capital)}
          value={r.finalValue - r.holdValue}
        />
        <div>
          <small>Time in range</small>
          <strong>{rangePercent(r.inRange)}</strong>
        </div>
      </div>
      <ReplayCoverage result={r} snapshot={snapshot} />
      {!updating && (
        <SwapCheck
          edit={edit}
          feeBps={data.market.feeBps}
          fields={fields}
          quote={data.quoteToken.symbol}
          result={r}
          snapshot={snapshot}
        />
      )}
      {!(hidden || updating) && (
        <ReplaySources
          checks={checks}
          data={data}
          paired={book?.paired}
          result={r}
          rolling={rolling}
          sizing={windowControls(liveStress, resize, costs?.fixedUsd)}
          snapshot={snapshot}
        />
      )}
      {Number.isFinite(r.maxDrawdown) && (
        <ReplayRisk
          baseSymbol={data.baseToken.symbol}
          book={book}
          fields={fields}
          liveStress={liveStress}
          quoteSymbol={data.quoteToken.symbol}
          resize={resize}
          result={r}
          snapshot={snapshot}
        />
      )}
      <PnlChart result={r} snapshot={snapshot} />
      <div className="position-times">
        <div>
          <span className="position-badge entry">E</span>
          <div>
            <b>Opened</b> · ${price(r.entryPrice)}
            <time dateTime={new Date(r.start).toISOString()}>
              {time(r.start)}
            </time>
          </div>
        </div>
        <div>
          <span className="position-badge exit">X</span>
          <div>
            <b>Closed</b> · ${price(r.exitPrice)}
            <time dateTime={new Date(r.end).toISOString()}>{time(r.end)}</time>
          </div>
        </div>
      </div>
      <div className="replay-totals">
        <span>
          Final LP value <b>{usdAmount(r.finalValue)}</b>
        </span>
        <span>
          Hold value <b>{usdAmount(r.holdValue)}</b>
        </span>
        <span>
          Deposit <b>{usdAmount(r.capital)}</b>
        </span>
      </div>
      <PositionDetails data={data} result={r} />
      {book !== undefined && snapshot !== undefined && (
        <RangeOutcomes
          book={book}
          choose={choose}
          result={r}
          snapshot={snapshot}
        />
      )}
      <Evidence result={r} />
      <EntryWindows
        baseSymbol={data.baseToken.symbol}
        quoteSymbol={data.quoteToken.symbol}
        result={r}
        snapshot={snapshot}
      />
    </section>
  );
}
