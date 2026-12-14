import {
  intervalMs,
  type Pool,
  type SimulationResult,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { useEffect, useEffectEvent, useState } from "react";
import type { Profile, Recommendations } from "./range-recommendations";
import { previewClock } from "./replay-window";
import type { Setup } from "./shared-setup";
import {
  type FormValues,
  lookbackMinutes,
  parseSimulation,
  splitLookback,
} from "./simulation";
import { useRangeRecommendations } from "./use-range-recommendations";
import { useReplay } from "./use-replay";
import { useSettledMinute } from "./use-settled-minute";

type Draft = { fields: FormValues; profile?: Profile };
type Options = {
  shared?: Setup;
  market: Pool;
  paper: boolean;
  viewing: boolean;
  end?: number;
  initial: () => FormValues;
  onReplay: (run: SimulationResult) => void;
};

function applyBand(
  fields: FormValues,
  profile?: Profile,
  book?: Recommendations
) {
  const band = profile && book?.bands[profile];
  if (!profile) {
    return fields;
  }
  return { ...fields, low: band?.low ?? "", high: band?.high ?? "" };
}

function useEntryTime(
  options: Options,
  minutes: number | undefined,
  frozenEnd?: number
) {
  const { paper, market, viewing, end } = options;
  const enabled = supportsRanges(market) && !viewing;
  const close = frozenEnd ?? end;
  const now = useSettledMinute(enabled && (paper || close === undefined));
  if (!enabled || minutes === undefined) {
    return;
  }
  return paper ? now : (close ?? now) - minutes * intervalMs["1m"];
}

export function useSimulatorInputs(options: Options) {
  const { market, paper, end, initial, onReplay } = options;
  const defaultProfile = supportsRanges(market) ? "Balanced" : undefined;
  const [backtest, setBacktest] = useState<Draft>(() => ({
    fields: options.shared?.fields ?? initial(),
    profile: options.shared ? undefined : defaultProfile,
  }));
  const [live, setLive] = useState<Draft>(() => ({
    fields: { ...initial(), lookback: splitLookback(60) },
  }));
  const draft = paper ? live : backtest;
  const set = paper ? setLive : setBacktest;
  const { profile } = draft;
  const { clear, stop, run, revise, request, session, error } =
    useReplay(onReplay);
  const [pending, queue] = useState<number>();
  const minutes = lookbackMinutes(draft.fields.lookback);
  const entry = useEntryTime(
    options,
    minutes,
    pending ?? request?.end ?? session?.initial.end
  );
  const recommendations = useRangeRecommendations(
    market,
    entry,
    paper ? 1440 : minutes
  );
  const { book, status } = recommendations;
  const fields = applyBand(draft.fields, profile, book);
  const blocked = profile !== undefined && !book && status !== "idle";
  // Both forms treat a string as a blocked order. The preset controls already
  // announce loading, missing history and retry actions beside the bounds.
  const input = blocked
    ? ""
    : parseSimulation(market, fields, paper ? undefined : end);
  const running = pending !== undefined || request !== undefined;

  function cancel() {
    queue(undefined);
    clear();
  }
  function submit(values: FormValues, close?: number) {
    if (profile) {
      // Resolve the entry for the requested window before sending either
      // bound. A refresh from a frozen session may cross a candle boundary.
      stop();
      queue(close ?? previewClock(Date.now()).end);
      return;
    }
    const next = parseSimulation(market, values, close);
    if (typeof next === "string") {
      cancel();
    } else {
      run(next);
    }
  }
  const startPending = useEffectEvent((close: number) => {
    queue(undefined);
    if (paper || typeof input === "string") {
      clear();
      return;
    }
    run({ ...input, end: close }, end === undefined);
  });
  useEffect(() => {
    if (pending !== undefined && (!profile || status !== "loading")) {
      startPending(pending);
    }
  }, [pending, profile, status]);

  function update(next: FormValues, selected?: Profile) {
    set({ fields: next, profile: selected });
    if (paper || pending !== undefined) {
      return;
    }
    if (session?.interactive || request) {
      revise(parseSimulation(market, next, end));
    } else {
      clear();
    }
  }
  function change(patch: Partial<FormValues>) {
    const next = { ...fields, ...patch };
    if ("swapBps" in patch) {
      next.swapOrigin = patch.swapOrigin;
    }
    if (patch.lookback) {
      set({ fields: next, profile });
      cancel();
      return;
    }
    const manual = "low" in patch || "high" in patch;
    update(next, manual ? undefined : profile);
  }
  function choose(name?: Profile) {
    if (!(name || book)) {
      const { low, high } = initial();
      update({ ...fields, low, high });
      return;
    }
    update(applyBand(fields, name, book), name);
  }
  function moveWindow(lookback: FormValues["lookback"], close: number) {
    const next = { ...fields, lookback };
    setBacktest({ fields: next, profile });
    if (session || running || error) {
      submit(next, close);
    } else {
      cancel();
    }
  }
  function resetFields() {
    set({ fields: initial(), profile: paper ? undefined : defaultProfile });
  }
  return {
    fields,
    change,
    choose,
    profile,
    recommendations,
    input,
    running,
    session,
    error,
    minutes,
    moveWindow,
    resetFields,
    cancel,
    submit: () => submit(fields, end),
  };
}
