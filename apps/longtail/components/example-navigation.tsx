import type { SimulationResult } from "@fabriq/longtail-contracts";
import { ArrowUp, Columns3, Shield, SlidersHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import type { Example } from "../app/example/day";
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
            onClick={(event) => {
              if (window.location.hash === `#${id}`) {
                event.preventDefault();
                focusAnchor(example, window.location.hash);
              }
            }}
          >
            {title}
          </a>
        ))}
    </nav>
  );
}
export function QuickNav({ result }: { result: SimulationResult }) {
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const element = document.querySelector(".example-metrics");
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setPinned(entry.boundingClientRect.bottom < 60);
      },
      { rootMargin: "-58px 0px 0px" }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const delta = result.finalValue - result.holdValue;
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
      <a href="#compare">
        <Columns3 aria-hidden size={14} /> Compare
      </a>
      {Boolean(pinned) && (
        <div className="jump-readout">
          <span>
            Net P&amp;L <b className={tone(result.pnl)}>{money(result.pnl)}</b>
          </span>
          <span>
            Vs. holding{" "}
            <b className={holdingTone(delta, result.capital)}>{money(delta)}</b>
          </span>
        </div>
      )}
    </nav>
  );
}
