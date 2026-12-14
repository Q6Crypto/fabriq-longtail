import type { SimulationResult } from "@fabriq/longtail-contracts";
import { useMemo } from "react";
import {
  captures,
  compareDay,
  comparisonClose,
  type Day,
  type ExitMode,
  exportDay,
  priceOptions,
  type Settings,
} from "../app/example/day";
import {
  count,
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usd,
  usdAmount,
} from "../lib/data";
import { atSharedClose, type SharedClose } from "../lib/exit-valuation";
import { largeFeeShare } from "../lib/fee-capacity";
import type { PairedInputs } from "../lib/paired-evidence";
import { money } from "../lib/pnl-plot";
import { type Profile, profiles } from "../lib/range-recommendations";
import { Venue } from "./common";
import { ReplayDownload } from "./replay-download";

type Peer = { day?: Day; error: boolean; repeat: () => void };
export type PeerCaptures = Record<"raydium" | "meteora", Peer>;
type Setup = {
  sharedClose?: SharedClose;
  settings: Settings;
  paired?: PairedInputs;
};

function VenueCard({
  paired,
  name,
  day,
  result,
  sharedClose,
  settings,
}: Setup & {
  name: "pump" | keyof PeerCaptures;
  day: Day;
  result: SimulationResult;
}) {
  const { venue, dex } = captures[name];
  const valuation = sharedClose ? atSharedClose(result, sharedClose) : result;
  const delta = valuation.finalValue - valuation.holdValue;
  const share = largeFeeShare(result);
  const carried = result.coverage.carriedMinutes ?? 0;
  const range = result.effectiveRange;
  const assumptions = paired && {
    ...paired,
    volume: name === "pump" ? paired.volume : undefined,
  };
  return (
    <li>
      <div className="entry-window-top">
        <b>
          <Venue name={dex} /> {venue}
        </b>
        <ReplayDownload
          venue={venue}
          {...exportDay(day, result, settings, sharedClose)}
          paired={assumptions}
        />
      </div>
      <dl>
        <div>
          <dt>Vs. holding</dt>
          <dd className={holdingTone(delta, result.capital)}>
            {money(delta)}
            {nearHold(delta, result.capital) && " · Near tie"}
          </dd>
        </div>
        <div>
          <dt>Net P&amp;L</dt>
          <dd className={tone(valuation.pnl)}>{money(valuation.pnl)}</dd>
        </div>
        <div>
          <dt>LP fees</dt>
          <dd>{usdAmount(result.fees)}</dd>
        </div>
        <div>
          <dt>Impermanent loss</dt>
          <dd>{money(valuation.impermanentLoss)}</dd>
        </div>
        <div>
          <dt>In range</dt>
          <dd>{rangePercent(result.inRange)}</dd>
        </div>
        <div>
          <dt>Entry liquidity</dt>
          <dd>{usd(day.snapshot.rows[5] || null, true)}</dd>
        </div>
      </dl>
      {sharedClose !== undefined && (
        <p>
          Net change from pool close ·{" "}
          <b>{money(valuation.pnl - result.pnl)}</b>
        </p>
      )}
      <p>
        {result.helius.depthSamples} samples · {count(carried)} carried minutes
      </p>
      {carried > result.minutes / 2 && (
        <span className="entry-one-sided">
          {((100 * carried) / result.minutes).toFixed(1)}% of prices carried
          forward · Lower confidence
        </span>
      )}
      {range !== null && (
        <p>
          Effective {usd(range.low)} – {usd(range.high)}
        </p>
      )}
      {share !== undefined && (
        <span className="entry-one-sided">
          {share} of pool fees · assumes unchanged volume
        </span>
      )}
    </li>
  );
}

function PeerCard({
  name,
  peer,
  result,
  ...setup
}: Setup & {
  name: keyof PeerCaptures;
  peer: Peer;
  result: SimulationResult;
}) {
  const { day, error, repeat } = peer;
  const row = useMemo(() => day && compareDay(day, result), [day, result]);
  if (row && day) {
    return <VenueCard day={day} name={name} result={row} {...setup} />;
  }
  return (
    <li>
      <b>{captures[name].venue}</b>
      {error ? (
        <>
          <p>Couldn’t verify this replay.</p>
          <button className="outline" onClick={repeat} type="button">
            Try again
          </button>
        </>
      ) : (
        <p>Checking saved history…</p>
      )}
    </li>
  );
}

export function SavedVenues({
  paired,
  mode,
  changeMode,
  day,
  peers,
  profile,
  result,
  select,
  settings,
}: {
  day: Day;
  peers: PeerCaptures;
  paired?: PairedInputs;
  mode: ExitMode;
  changeMode: (mode: ExitMode) => void;
  profile: Profile;
  result: SimulationResult;
  select: (value: Profile) => void;
  settings: Settings;
}) {
  const sharedClose = comparisonClose(result, mode);
  const setup = { sharedClose, settings, paired };
  return (
    <section
      aria-label="Same-pair venue comparison"
      className="panel example-comparison saved-venues"
      id="venues"
    >
      <div className="entry-windows">
        <div className="entry-windows-heading">
          <div>
            <h3>Did the venue matter?</h3>
            <a href="#setup">
              {usdAmount(result.capital)} deposit ·{" "}
              {usdAmount(result.costUsd ?? 0)} in costs · Edit
            </a>
          </div>
          <fieldset
            aria-label="Compare venues by range"
            className="example-choices"
          >
            {profiles.map((name) => (
              <button
                aria-label={`Compare ${name} across venues`}
                aria-pressed={profile === name}
                key={name}
                onClick={() => select(name)}
                type="button"
              >
                {name}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="venue-exit">
          <label htmlFor="venue-exit-prices">
            <span>Exit prices</span>
            <select
              id="venue-exit-prices"
              onChange={(e) => changeMode(priceOptions[e.target.selectedIndex])}
              value={mode}
            >
              {priceOptions.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          {sharedClose ? (
            <p>
              {mode} PUMP {usd(sharedClose.baseUsd)} · Orca SOL{" "}
              {usd(sharedClose.quoteUsd)}. Only the LP and held tokens are
              repriced. Fees stay fixed.
            </p>
          ) : (
            <p>
              Same day and requested CoinGecko range. Each pool uses its own
              ticks or bins and closing prices.
            </p>
          )}
        </div>
        <ol>
          <VenueCard day={day} name="pump" result={result} {...setup} />
          <PeerCard
            name="raydium"
            peer={peers.raydium}
            result={result}
            {...setup}
          />
          <PeerCard
            name="meteora"
            peer={peers.meteora}
            result={result}
            {...setup}
          />
        </ol>
        <p>
          Each pool is measured against holding its opening tokens. Carried
          minutes reuse an earlier price. A near tie is within 1 bp of the
          deposit.
        </p>
      </div>
    </section>
  );
}
