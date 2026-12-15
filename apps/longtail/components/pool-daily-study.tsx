import { intervalMs, type Pool } from "@fabriq/longtail-contracts";
import { CalendarRange } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EntryChoices } from "../lib/entry-study";
import { type LiveRefitData, supportsDailyStudy } from "../lib/live-refit-data";
import { loadDailyStudy } from "../lib/live-refit-request";
import { poolStudy, studyWindow, validStudyTerms } from "../lib/pool-study";
import type { FormValues } from "../lib/simulation";
import { DailyTest } from "./daily-entries";
import "./pool-daily-study.css";

type Props = {
  market: Pool;
  fields: FormValues;
  end?: number;
  hidden: boolean;
  profile?: EntryChoices["profile"];
};
type Phase = "candles" | "depth";
const calendar = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const day = intervalMs["1d"];

function historyProblem(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Pool history unavailable. Please try again.";
}
function useStudyRequest(market: Pool, end: number) {
  const work = useRef<AbortController | null>(null);
  const [phase, pending] = useState<Phase>();
  const [data, save] = useState<LiveRefitData>();
  const [error, fail] = useState<string>();
  useEffect(
    () => () => {
      work.current?.abort();
    },
    []
  );
  function cancel() {
    work.current?.abort();
    work.current = null;
    pending(undefined);
  }
  async function run() {
    if (work.current) {
      return;
    }
    const request = new AbortController();
    work.current = request;
    fail(undefined);
    try {
      const result = await loadDailyStudy(market, end, request.signal, pending);
      if (!request.signal.aborted) {
        save(result);
      }
    } catch (e) {
      if (!request.signal.aborted) {
        fail(historyProblem(e));
      }
    } finally {
      if (work.current === request) {
        work.current = null;
        pending(undefined);
      }
    }
  }
  return { phase, data, error, run, cancel };
}

function StudyContext({
  data,
  phase,
}: {
  data?: LiveRefitData;
  phase?: Phase;
}) {
  if (phase === "candles") {
    return <>Checking 31 days of CoinGecko hourly prices and volume…</>;
  }
  if (phase === "depth") {
    return <>Loading 100 historical Solana snapshots from Helius…</>;
  }
  if (!data) {
    return (
      <>
        Test your deposit and costs over 30 days. Each range uses the previous
        day’s prices instead of the chart bounds.
      </>
    );
  }
  return (
    <>
      Assumes a constant {data.feeBps} bps base fee.{" "}
      {data.quality !== undefined ? (
        <span>
          Of 721 hourly Fabriq quotes, {data.quality.reserves} came from
          reserves and {data.quality.reused} reused an earlier mark.{" "}
          {data.quality.oldest > 0 && (
            <>Oldest quote · {data.quality.oldest} min. </>
          )}
          <small>
            Across 43,200 minutes ·{" "}
            {data.estimatedPriceMinutes.toLocaleString("en-US")} reserve
            estimates · {data.carriedMinutes.toLocaleString("en-US")} carried
            prices
          </small>
        </span>
      ) : (
        "CoinGecko supplied both token prices."
      )}
    </>
  );
}

function studyAction(state: {
  phase?: Phase;
  data?: LiveRefitData;
  error?: string;
  changed: boolean;
  open: boolean;
}) {
  if (state.phase) {
    return "Cancel";
  }
  if (!state.data) {
    return state.error ? "Retry study" : "Test 30 daily entries";
  }
  if (state.changed) {
    return "Update study dates";
  }
  return state.open ? "Hide daily results" : "Show daily results";
}

function DailyRun({
  market,
  fields,
  end,
  profile,
  hidden,
}: Props & { end: number }) {
  const { phase, data, error, run, cancel } = useStudyRequest(market, end);
  const [choices, update] = useState<EntryChoices>({ profile: "Balanced" });
  const [open, toggle] = useState(true);
  const study = useMemo(
    () => data && poolStudy(data, choices, fields),
    [data, choices, fields]
  );
  const valid = validStudyTerms(fields);
  const resultEnd = data ? data.book.start + 30 * day : end;
  const changed = end !== resultEnd;
  const young =
    market.createdAt !== undefined && market.createdAt > end - 31 * day;
  let message = error;
  if (!valid) {
    message = "Check your deposit and round-trip costs above.";
  }
  if (young) {
    message =
      "This pool needs 31 complete UTC days of history before it can be tested.";
  }
  function action() {
    if (phase) {
      cancel();
      return;
    }
    if (changed) {
      toggle(true);
      run();
      return;
    }
    if (data) {
      toggle(!open);
      return;
    }
    update({ profile: profile ?? "Balanced" });
    run();
  }
  const label = studyAction({ phase, data, error, changed, open });
  return (
    <div hidden={hidden}>
      <div className="pool-study panel">
        <CalendarRange aria-hidden size={20} />
        <div>
          <h2>Would daily LP positions beat holding?</h2>
          <div aria-live="polite">
            <StudyContext data={data} phase={phase} />
            {changed === true && (
              <p>
                Close date changed. The loaded study covers{" "}
                {calendar.formatRange(resultEnd - 30 * day, resultEnd - day)}{" "}
                UTC.
              </p>
            )}
            {Boolean(message) && <p>{message}</p>}
          </div>
          <small>
            {calendar.formatRange(end - 30 * day, end - day)} · UTC entries ·{" "}
            <a
              href="https://www.coingecko.com/en/api"
              rel="noreferrer"
              target="_blank"
            >
              Powered by CoinGecko API ↗
            </a>
          </small>
        </div>
        <button
          aria-expanded={study !== undefined && open === true}
          disabled={
            (data === undefined || changed) &&
            phase === undefined &&
            (!valid || young)
          }
          onClick={action}
          type="button"
        >
          {label}
        </button>
      </div>
      {study !== undefined && open === true && (
        <DailyTest
          control={{
            change: (patch) => update((old) => ({ ...old, ...patch })),
          }}
          study={study}
        />
      )}
    </div>
  );
}

export function PoolDailyStudy(props: Props) {
  const [today, setToday] = useState(() => studyWindow(Date.now()));
  useEffect(() => {
    const timer = setInterval(() => setToday(studyWindow(Date.now())), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!supportsDailyStudy(props.market)) {
    return (
      <div hidden={props.hidden}>
        <div className="pool-study panel">
          <CalendarRange aria-hidden size={20} />
          <div>
            <h2>Daily study unavailable for this pool</h2>Testing 30 daily
            entries requires a supported tick pool with known spacing and a base
            fee. You can still run a single backtest.
          </div>
        </div>
      </div>
    );
  }
  const end =
    props.end === undefined
      ? today
      : Math.min(today, Math.floor(props.end / day) * day);
  return <DailyRun {...props} end={end} key={props.market.address} />;
}
