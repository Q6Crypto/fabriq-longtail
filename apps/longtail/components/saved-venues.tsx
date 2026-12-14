import type { SimulationResult } from "@fabriq/longtail-contracts";
import { Download } from "lucide-react";
import { useEffect, useMemo } from "react";
import { captures, compareDay, type Day } from "../app/example/day";
import {
  count,
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usd,
  usdAmount,
} from "../lib/data";
import { largeFeeShare } from "../lib/fee-capacity";
import { money } from "../lib/pnl-plot";
import { type Profile, profiles } from "../lib/range-recommendations";
import { Venue } from "./common";

type Peer = { day?: Day; error: boolean; repeat: () => void };
export type PeerCaptures = Record<"raydium" | "meteora", Peer>;

function VenueCard({
  name,
  day,
  result,
}: {
  name: "pump" | keyof PeerCaptures;
  day: Day;
  result: SimulationResult;
}) {
  const { venue, file, dex } = captures[name];
  const delta = result.finalValue - result.holdValue;
  const share = largeFeeShare(result);
  const range = result.effectiveRange;
  return (
    <li>
      <div className="entry-window-top">
        <b>
          <Venue name={dex} /> {venue}
        </b>
        <a aria-label={`Download ${venue} replay`} download href={file}>
          JSON <Download aria-hidden size={12} />
        </a>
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
          <dd className={tone(result.pnl)}>{money(result.pnl)}</dd>
        </div>
        <div>
          <dt>LP fees</dt>
          <dd>{usdAmount(result.fees)}</dd>
        </div>
        <div>
          <dt>Impermanent loss</dt>
          <dd>{money(result.impermanentLoss)}</dd>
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
      <p>
        {result.helius.depthSamples} samples ·{" "}
        {count(result.coverage.carriedMinutes ?? 0)} carried minutes
      </p>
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
}: {
  name: keyof PeerCaptures;
  peer: Peer;
  result: SimulationResult;
}) {
  const { day, error, repeat } = peer;
  const row = useMemo(() => day && compareDay(day, result), [day, result]);
  if (row && day) {
    return <VenueCard day={day} name={name} result={row} />;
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
  day,
  peers,
  profile,
  result,
  select,
}: {
  day: Day;
  peers: PeerCaptures;
  profile: Profile;
  result: SimulationResult;
  select: (value: Profile) => void;
}) {
  useEffect(() => {
    // The page can load before this verified snapshot is available.
    if (window.location.hash === "#venues") {
      document.getElementById("venues")?.scrollIntoView();
    }
  }, []);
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
        <p>
          Three PUMP/SOL pools over the same 24 hours. Each snaps the same
          pre-entry CoinGecko range to its own ticks or bins.
        </p>
        <ol>
          <VenueCard day={day} name="pump" result={result} />
          <PeerCard name="raydium" peer={peers.raydium} result={result} />
          <PeerCard name="meteora" peer={peers.meteora} result={result} />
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
