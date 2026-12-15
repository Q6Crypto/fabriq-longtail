import { competitionLevels } from "../../lib/entry-study";
import { appliedRate, budgetRate, quoteCost } from "../../lib/quote-cost";
import { type Profile, profiles } from "../../lib/range-recommendations";
import {
  type DailyCap,
  type VolumeMode,
  validCap,
} from "../../lib/rolling-plan";
import { setSwapOrigin, swapOrigin } from "../../lib/shared-setup";
import type { DropChoice } from "../../lib/stress-drop";
import {
  type Day,
  type Example,
  type ExitMode,
  examples,
  initialSetup,
  priceOptions,
  readOrder,
  recalculate,
  type Settings,
} from "./day";

export type Scenario = {
  fixedDepth?: boolean;
  competition?: (typeof competitionLevels)[number];
  volumeMode?: VolumeMode;
  cap?: DailyCap;
  keepRange?: boolean;
  horizon?: 1 | 7 | 30;
  profile: Profile;
  settings: Settings;
  mode: ExitMode;
  retention?: number;
  budget: string;
  move: number;
  choice: DropChoice;
  paired?: "tail" | "worst";
};
export type ScenarioControl = {
  value: Scenario;
  change: (patch: Partial<Scenario>) => void;
};
export function freshScenario(example: Example): Scenario {
  return {
    profile: "Balanced",
    settings: initialSetup(example),
    mode: "Each pool",
    budget: "25",
    move: 0,
    choice: "intraday",
  };
}
// Keep old links and the saved $1,000 capture reproducible. Opening
// xSOL from the market switch starts within both known tick intervals.
export function launchScenario(day: Day) {
  const scenario = freshScenario(day.example);
  if (day.example === "xsol") {
    const settings = { ...scenario.settings, capital: "50" };
    const result = recalculate(day, settings).Balanced;
    const cost = quoteCost(result, day.snapshot, Number(examples.xsol.bps));
    const rate = budgetRate(cost?.swapUsd, result.capital);
    scenario.settings =
      rate === undefined
        ? settings
        : { ...settings, ...appliedRate(result, rate) };
  }
  return scenario;
}

function amount(params: URLSearchParams, key: string, fallback: string) {
  const raw = params.get(key);
  if (raw === null) {
    return fallback;
  }
  if (
    !raw.trim() ||
    raw.length > 32 ||
    !Number.isFinite(Number(raw)) ||
    Number(raw) < 0
  ) {
    return "";
  }
  return String(Number(raw));
}
function readDrop(drop: string | null): DropChoice {
  if (drop === "tail" || drop === "worst" || drop === "observed") {
    return drop;
  }
  const n = Number(drop);
  if (n >= 0.1 && n <= 99) {
    return { custom: String(n) };
  }
  return "intraday";
}

function restorePricedSetup(
  params: URLSearchParams,
  settings: Settings,
  day: Day
) {
  const origin = swapOrigin(params);
  if (
    origin &&
    origin.start === day.original.start &&
    origin.end === day.original.end
  ) {
    settings.swapOrigin = origin;
  }
}
function readCap(raw: string | null) {
  if (!raw?.trim()) {
    return;
  }
  const cap = raw === "median" ? raw : Number(raw);
  return validCap(cap) ? cap : undefined;
}
function scenarioDays(horizon: number) {
  return horizon === 7 || horizon === 30 ? horizon : undefined;
}
export function restoredScenario(day: Day, search: string): Scenario {
  const params = new URLSearchParams(search);
  if (
    day.example === "xsol" &&
    params.get("size") === "priced" &&
    params.get("pool") === "xsol" &&
    !params.has("capital")
  ) {
    const priced = launchScenario(day);
    if (params.size === 2) {
      return priced;
    }
    params.set("capital", priced.settings.capital);
    if (!params.has("bps")) {
      params.set("bps", priced.settings.swapBps ?? "0");
      setSwapOrigin(params, priced.settings.swapOrigin);
    }
  }
  return restoreInputs(day, params);
}

function restoreInputs(day: Day, params: URLSearchParams): Scenario {
  const initial = freshScenario(day.example);
  const settings: Settings = {
    capital: amount(params, "capital", initial.settings.capital),
    overhead: amount(params, "fixed", "0.05"),
    swapBps: amount(params, "bps", initial.settings.swapBps ?? "0"),
  };
  if (
    !(settings.overhead && settings.swapBps) ||
    typeof readOrder(day, settings) === "string"
  ) {
    return initial;
  }
  restorePricedSetup(params, settings, day);
  const retention = Number(params.get("share") ?? -1);
  const move = Number(params.get("quote"));
  const budget = amount(params, "budget", "25");
  const mode = priceOptions.find((name) => name === params.get("exit"));
  const paired = params.get("paired");
  const horizon = Number(params.get("horizon"));
  return {
    fixedDepth: params.get("liquidity") === "fixed",
    competition: competitionLevels.find(
      (n) => n !== 1 && n === Number(params.get("depth"))
    ),
    horizon: scenarioDays(horizon),
    cap: readCap(params.get("cap")),
    volumeMode:
      params.get("volume") === "historical" ? "historical" : undefined,
    keepRange: params.get("fit") === "replay",
    paired: paired === "tail" || paired === "worst" ? paired : undefined,
    settings,
    profile:
      profiles.find((name) => name === params.get("range")) ?? "Balanced",
    mode: day.example === "pump" && mode ? mode : "Each pool",
    retention:
      Number.isInteger(retention) && retention >= 0 && retention <= 100
        ? retention
        : undefined,
    move: Math.abs(move) === 10 ? move : 0,
    budget: Number(budget) > 0 ? budget : "25",
    choice: readDrop(params.get("drop")),
  };
}

// Only publish the editable hypothetical setup. Market prices, fee totals
// and on-chain inputs always come from the checked local capture.
export function scenarioSearch(example: Example, scenario: Scenario) {
  const params = new URLSearchParams();
  const { profile, settings, mode, retention, move, choice, budget } = scenario;
  const initial = initialSetup(example);
  const set = (
    key: string,
    value: string | number | undefined,
    standard: string | number | undefined
  ) => {
    if (value !== undefined && String(value) !== String(standard)) {
      params.set(key, String(value));
    }
  };
  set("pool", example, "pump");
  set("range", profile, "Balanced");
  set("capital", Number(settings.capital), initial.capital);
  set("fixed", Number(settings.overhead || 0), initial.overhead);
  set("bps", Number(settings.swapBps || 0), initial.swapBps);
  setSwapOrigin(params, settings.swapOrigin);
  set("exit", mode, "Each pool");
  set("share", retention, undefined);
  set("quote", move, 0);
  set("paired", scenario.paired, undefined);
  set("horizon", scenario.horizon, 1);
  if (scenario.keepRange) {
    params.set("fit", "replay");
  }
  set("volume", scenario.volumeMode, "capped");
  if (scenario.fixedDepth) {
    params.set("liquidity", "fixed");
  }
  set("depth", scenario.competition, 1);
  set("cap", scenario.cap, undefined);
  if (Number(budget) > 0 && Number.isFinite(Number(budget))) {
    set("budget", Number(budget), 25);
  }
  if (typeof choice === "string") {
    set("drop", choice, "intraday");
  } else if (Number(choice.custom) >= 0.1 && Number(choice.custom) <= 99) {
    set("drop", Number(choice.custom), undefined);
  }
  return params.size ? `?${params}` : "";
}
