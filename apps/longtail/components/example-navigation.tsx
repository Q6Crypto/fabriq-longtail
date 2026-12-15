import type { SimulationResult } from "@fabriq/longtail-contracts";
import { ArrowUp, Columns3, Shield, SlidersHorizontal } from "lucide-react";
import { type MouseEvent, useEffect, useLayoutEffect, useState } from "react";
import type { Example } from "../app/example/day";
import { type DailyEntries, replaySummary } from "../app/example/refit";
import { holdingTone, tone } from "../lib/data";
import { money } from "../lib/pnl-plot";
import "./example-navigation.css";

const sections = [
  { id: "venues", title: "Venues" },
  { id: "daily", title: "30 entries" },
  { id: "ranges", title: "Ranges" },
  { id: "entry-windows", title: "Timing" },
  { id: "risk", title: "Risk" },
] as const;
type Section = (typeof sections)[number]["id"];
function selectedSection(example: Example, hash: string) {
  return sections.find(
    (item) =>
      `#${item.id}` === hash && (example === "pump" || item.id !== "venues")
  )?.id;
}
function focusAnchor(example: Example, hash: string) {
  const id = hash.slice(1);
  if (id === "budget") {
    const panel = document.querySelector<HTMLDetailsElement>("#budget");
    if (panel) {
      panel.open = true;
    }
  }
  if (selectedSection(example, hash)) {
    document.getElementById("compare")?.scrollIntoView();
  } else if (["budget", "setup", "results", "compare"].includes(id)) {
    document.getElementById(id)?.scrollIntoView();
  }
}

export function useExampleNavigation(example: Example) {
  const [section, select] = useState<Section>(
    () =>
      selectedSection(example, window.location.hash) ??
      (example === "pump" ? "venues" : "ranges")
  );
  useLayoutEffect(() => {
    let frame = 0;
    function sync() {
      const params = new URLSearchParams(window.location.search);
      const sizing = params.has("drop") || params.has("paired");
      const hash = window.location.hash || (sizing ? "#budget" : "");
      const next = selectedSection(example, hash);
      if (next) {
        select(next);
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => focusAnchor(example, hash));
    }
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [example]);
  return section;
}
// Clicking the current hash emits no hashchange. Keep the selected tab
// and its navigation visible even when returning from a manual scroll.
function refocusComparison(event: MouseEvent<HTMLAnchorElement>) {
  if (
    window.location.hash === event.currentTarget.hash &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  ) {
    event.preventDefault();
    document.getElementById("compare")?.scrollIntoView();
  }
}

export function CompareNav({
  section,
  example,
}: {
  section: Section;
  example: Example;
}) {
  return (
    <nav aria-label="Compare the replay" id="compare">
      {sections
        .filter(({ id }) => example === "pump" || id !== "venues")
        .map(({ id, title }) => (
          <a
            aria-current={id === section ? "location" : false}
            href={`#${id}`}
            key={id}
            onClick={refocusComparison}
          >
            {title}
          </a>
        ))}
    </nav>
  );
}
function useScrolledPast(selector: string, top: number) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const element = document.querySelector(selector);
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setPast(entry.boundingClientRect.bottom < top);
      },
      { rootMargin: `-${top}px 0px 0px` }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [selector, top]);
  return past;
}

export function QuickNav({
  section,
  result,
  study,
}: {
  section: Section;
  result: SimulationResult;
  study?: DailyEntries;
}) {
  const pinned = useScrolledPast(".example-metrics", 58);
  // The selected comparison stays mounted while the reader edits the 24h
  // setup. Switch totals only when the comparison reaches the sticky bar.
  const comparing = useScrolledPast(".example-workspace", 124);
  const { label, net, delta, capital, uncertain } = replaySummary(
    result,
    comparing ? study : undefined
  );
  return (
    <nav aria-label="Replay shortcuts" className="example-jump">
      <a href="#results">
        <ArrowUp aria-hidden size={14} /> Results
      </a>
      <a href="#setup">
        <SlidersHorizontal aria-hidden size={14} /> Edit
      </a>
      <button
        onClick={() => {
          const panel = document.querySelector<HTMLDetailsElement>("#budget");
          if (panel) {
            panel.open = true;
            if (window.location.hash === "#budget") {
              panel.scrollIntoView();
            } else {
              window.location.hash = "budget";
            }
          }
        }}
        type="button"
      >
        <Shield aria-hidden size={14} /> Size
      </button>
      <a href={`#${section}`} onClick={refocusComparison}>
        <Columns3 aria-hidden size={14} /> Compare
      </a>
      {Boolean(pinned) && (
        <div className="jump-readout">
          <strong>{label}</strong>
          <span>
            Net <b className={tone(net)}>{money(net)}</b>
          </span>
          <span>
            Vs. holding{" "}
            <b className={uncertain ? "" : holdingTone(delta, capital)}>
              {money(delta)}
            </b>
          </span>
        </div>
      )}
    </nav>
  );
}
