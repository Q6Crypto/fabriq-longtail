import { Bell, BellRing, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { dex, short } from "../lib/data";
import type { PaperView } from "../lib/paper";
import { watchRanges } from "../lib/paper-alerts";

type Desktop = "off" | "on" | "pending" | "blocked" | "unavailable";

function desktopState(): Desktop {
  if (typeof globalThis.Notification?.requestPermission !== "function") {
    return "unavailable";
  }
  return Notification.permission === "denied" ? "blocked" : "off";
}

function changeLabel(p: PaperView) {
  const action = p.inRange ? "entered range" : "left range";
  return `${p.base.symbol} / ${p.quote.symbol} ${action}`;
}

const quotePrice = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 6,
});

function bounds({ nativeRange, quote, base }: PaperView) {
  if (!nativeRange) {
    return "";
  }
  return `${quotePrice.format(nativeRange.low)} – ${quotePrice.format(nativeRange.high)} ${quote.symbol} per ${base.symbol}`;
}

function useDesktopAlerts() {
  const [status, setStatus] = useState<Desktop>(desktopState);
  const latest = useRef<Notification | null>(null);
  const lastSent = useRef(0);
  useEffect(() => () => latest.current?.close(), []);
  async function toggle() {
    if (status === "on") {
      latest.current?.close();
      setStatus("off");
      return;
    }
    setStatus("pending");
    try {
      const decision =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      setStatus(decision === "granted" ? "on" : desktopState());
    } catch {
      setStatus("unavailable");
    }
  }
  function announce(changes: PaperView[]) {
    latest.current?.close();
    if (status !== "on" || !changes.length) {
      return;
    }
    // A volatile boundary can flip repeatedly. Always refresh the in-tab
    // message, but send at most one desktop notification every 15 seconds.
    const now = Date.now();
    if (now - lastSent.current < 15_000) {
      return;
    }
    try {
      const body =
        changes.length === 1
          ? `${changeLabel(changes[0])} · ${bounds(changes[0])}`
          : `${changes.length} paper positions crossed their ranges.`;
      const notice = new Notification("Fabriq RanchLab · Paper trading", {
        body,
        tag: "ranchlab-paper-range",
      });
      notice.onerror = () => setStatus("unavailable");
      latest.current = notice;
      lastSent.current = now;
    } catch {
      setStatus("unavailable");
    }
  }
  return { status, toggle, announce };
}

function Monitor({ positions }: { positions: PaperView[] }) {
  const [observe] = useState(watchRanges);
  const [events, show] = useState<PaperView[]>([]);
  const { status, toggle, announce } = useDesktopAlerts();
  const ranged = positions.filter((p) => p.nativeRange);
  const live = ranged.filter((p) => p.status === "live");
  const visible = events.filter((e) =>
    live.some((p) => p.id === e.id && p.inRange === e.inRange)
  );
  function dismiss() {
    show([]);
    announce([]);
  }
  const clear = useEffectEvent(dismiss);
  const record = useEffectEvent((changes: PaperView[]) => {
    if (changes.length) {
      show(changes);
      announce(changes);
    } else if (visible.length !== events.length) {
      show(visible);
      announce([]);
    }
  });
  useEffect(() => {
    const reset = () => {
      observe([]);
      clear();
    };
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, [observe]);
  useEffect(() => {
    if (document.hidden) {
      return;
    }
    record(observe(positions));
  }, [positions, observe]);

  return (
    <div className="paper-monitor">
      <div className="paper-watch">
        <span>
          Watching {live.length} of {ranged.length} · Only while this Portfolio
          tab is visible
        </span>
        {status === "blocked" || status === "unavailable" ? (
          <span>Desktop alerts {status} · In-tab alerts on</span>
        ) : (
          <button
            aria-pressed={status === "on"}
            disabled={status === "pending"}
            onClick={toggle}
            type="button"
          >
            {status === "on" ? "Disable" : "Enable"} desktop alerts
          </button>
        )}
      </div>
      <div aria-live="polite">
        {visible.length > 0 && (
          <div className="paper-events">
            <div>
              {visible.map((p) => (
                <div key={p.id}>
                  <strong className={p.inRange ? "gain" : "paper-warning"}>
                    {changeLabel(p)}
                  </strong>{" "}
                  · {bounds(p)} · {dex(p.dex)} · {short(p.pool)} ·{" "}
                  {new Date(p.markedAt).toISOString().slice(11, 19)} UTC
                </div>
              ))}
            </div>
            <button
              aria-label="Dismiss range alerts"
              onClick={dismiss}
              type="button"
            >
              <X aria-hidden size={16} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PaperAlerts({ positions }: { positions: PaperView[] }) {
  const [enabled, setEnabled] = useState(false);
  const Icon = enabled ? BellRing : Bell;
  return (
    <>
      <button
        aria-pressed={enabled}
        className="paper-alert-toggle outline"
        onClick={() => setEnabled(!enabled)}
        title="Show entries and exits while this Portfolio tab is visible"
        type="button"
      >
        <Icon aria-hidden size={14} /> Range alerts
        <span>{enabled ? "On" : "Off"}</span>
      </button>
      {Boolean(enabled) && <Monitor positions={positions} />}
    </>
  );
}
