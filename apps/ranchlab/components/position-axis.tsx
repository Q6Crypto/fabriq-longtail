import { type ChartInterval, intervalMs } from "@fabriq/ranchlab-contracts";
import type { RendererLayerArgs, Vela, VelaOptions } from "@luxalgo/vela";
import { GripHorizontal, MoveHorizontal } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";
import { shortUtcTime, time } from "../lib/data";
import {
  moveWindow,
  type WindowEdit,
  type WindowPart,
} from "../lib/move-window";
import {
  previewClock,
  type ReplayWindow,
  timeLabels,
} from "../lib/replay-window";
import type { createBoundsLayer } from "./vela-bounds";
import "./position-axis.css";

type VelaModule = typeof import("@luxalgo/vela");
type Coordinates = RendererLayerArgs["coords"];
const scales = new WeakMap<HTMLDivElement, Coordinates>();

function placeGuides(
  axis: HTMLDivElement,
  coords: Coordinates,
  entryTime: number,
  closeTime?: number
) {
  const { width } = coords;
  const entry = coords.timeToX(entryTime);
  axis.style.setProperty("--entry-x", `${entry}px`);
  if (closeTime === undefined) {
    // Open paper positions have a single entry and no closing candle.
    return;
  }
  const close = coords.timeToX(closeTime);
  const { left, right } = timeLabels(entry, close, width);
  axis.style.setProperty("--close-x", `${close}px`);
  axis.style.setProperty("--entry-label", `${left}px`);
  axis.style.setProperty("--close-label", `${right}px`);
  axis.classList.toggle("before-view", entry < 0);
  axis.classList.toggle("after-view", close > width);
  axis.classList.toggle("outside-view", close < 0 || entry > width);
}

// Vela's public visible range excludes partial candles and empty space.
// Its per-frame renderer coordinates include both, including during a pan.
export function mountChart(
  vela: VelaModule,
  container: HTMLDivElement,
  options: VelaOptions,
  {
    axis,
    layer,
  }: {
    axis: RefObject<HTMLDivElement | null>;
    layer: ReturnType<typeof createBoundsLayer>;
  }
): Vela {
  const id = "ranchlab-position-axis";
  vela.registerRendererLayer({
    id,
    create: () => ({
      mount: layer.mount,
      destroy: layer.destroy,
      render(frame) {
        layer.render(frame);
        const { coords } = frame;
        const element = axis.current;
        if (element && coords.width && coords.barCount) {
          scales.set(element, coords);
          const { entry, close } = element.dataset;
          placeGuides(
            element,
            coords,
            Number(entry),
            close === undefined ? undefined : Number(close)
          );
        }
      },
    }),
  });
  try {
    return new vela.Vela(container, options);
  } finally {
    // Vela instantiates layers synchronously for the new chart.
    vela.unregisterRendererLayer(id);
  }
}

function Timestamp({ label, at }: { label: string; at: number }) {
  return (
    <time dateTime={new Date(at).toISOString()}>
      <b>{label}</b> {shortUtcTime(at)}
    </time>
  );
}

type Props = {
  ref: RefObject<HTMLDivElement | null>;
  interval: ChartInterval;
  run: ReplayWindow;
  earliest?: number;
  edit: WindowEdit;
  fit: () => void;
};

type Gesture = {
  original: ReplayWindow;
  current: ReplayWindow;
  latest: number;
  started: boolean;
  pointer?: { id: number; x: number; pitch: number; coords: Coordinates };
};

function same(a: ReplayWindow, b: ReplayWindow) {
  return a.start === b.start && a.end === b.end;
}

function useWindowHandles({ ref, interval, run, earliest, edit }: Props) {
  const active = useRef<Gesture | null>(null);

  function begin(pointer?: Gesture["pointer"]) {
    const gesture: Gesture = {
      original: run,
      current: run,
      latest: previewClock(Date.now()).end,
      started: false,
      pointer,
    };
    active.current = gesture;
    return gesture;
  }

  function change(gesture: Gesture, next: ReplayWindow) {
    if (same(gesture.current, next)) {
      return;
    }
    if (!gesture.started) {
      gesture.started = true;
      edit("start", gesture.original);
    }
    gesture.current = next;
    edit("move", next);
  }

  function finish(commit: boolean) {
    const gesture = active.current;
    active.current = null;
    if (!gesture?.started) {
      return;
    }
    if (commit && !same(gesture.original, gesture.current)) {
      edit("commit", gesture.current);
    } else {
      edit("cancel", gesture.original);
    }
  }

  function down(event: PointerEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const coords = ref.current && scales.get(ref.current);
    if (!event.isPrimary || event.button !== 0 || !coords || active.current) {
      return;
    }
    event.preventDefault();
    // Programmatic focus enables Escape during a drag, but some browsers
    // also show keyboard outlines for it until the next key press.
    event.currentTarget.setAttribute("data-pointer-focus", "");
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    begin({
      id: event.pointerId,
      x: event.clientX,
      coords,
      pitch: coords.pxPerBar(),
    });
  }

  function drag(event: PointerEvent<HTMLButtonElement>, part: WindowPart) {
    const gesture = active.current;
    if (gesture?.pointer?.id !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const { coords, x, pitch } = gesture.pointer;
    const dx = event.clientX - x;
    if (!gesture.started && Math.abs(dx) < 3) {
      return;
    }
    // Measure from the original time, never the label's clamped screen
    // position. Vela's logical scale accounts for gaps in sparse pools.
    const { original, latest } = gesture;
    const anchor = part === "close" ? original.end : original.start;
    const logical = coords.timeToLogical(anchor) + dx / pitch;
    const delta = coords.logicalToTime(logical) - anchor;
    change(gesture, moveWindow(original, part, delta, { latest, earliest }));
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, part: WindowPart) {
    if (event.key === "Escape" && active.current) {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const gesture = active.current ?? begin();
    if (gesture.pointer) {
      return;
    }
    event.currentTarget.removeAttribute("data-pointer-focus");
    const step = intervalMs[event.shiftKey ? interval : "1m"];
    const delta = event.key === "ArrowLeft" ? -step : step;
    change(
      gesture,
      moveWindow(gesture.current, part, delta, {
        latest: gesture.latest,
        earliest,
      })
    );
  }

  function cancel(event: PointerEvent<HTMLButtonElement>) {
    if (active.current?.pointer?.id === event.pointerId) {
      finish(false);
    }
  }

  return (part: WindowPart) => ({
    "data-part": part,
    "aria-keyshortcuts":
      "ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight",
    onPointerDownCapture: down,
    onPointerMoveCapture: (event: PointerEvent<HTMLButtonElement>) =>
      drag(event, part),
    onPointerUpCapture: (event: PointerEvent<HTMLButtonElement>) => {
      if (active.current?.pointer?.id === event.pointerId) {
        drag(event, part);
        finish(true);
      }
    },
    onLostPointerCapture: cancel,
    onPointerCancel: cancel,
    onKeyDownCapture: (event: KeyboardEvent<HTMLButtonElement>) =>
      keyboard(event, part),
    onKeyUpCapture: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (
        !active.current?.pointer &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight")
      ) {
        event.stopPropagation();
        finish(true);
      }
    },
    onBlur: (event: FocusEvent<HTMLButtonElement>) => {
      event.currentTarget.removeAttribute("data-pointer-focus");
      finish(false);
    },
  });
}

const instructions =
  "Drag or use ← → for one minute · Shift + ← → for one candle";

export function PositionAxis(props: Props) {
  const { ref, run, fit } = props;
  const handle = useWindowHandles(props);
  // Match the exact ends of the historical range, even between candles.
  const { start: entry, end: close } = run;
  // Vela can redraw the bottom markers without repainting the candle layer.
  // Move the guides before the browser paints each new selection as well.
  useLayoutEffect(() => {
    const axis = ref.current;
    const coords = axis && scales.get(axis);
    if (axis && coords) {
      placeGuides(axis, coords, entry, close);
    }
  }, [ref, entry, close]);
  const entryLabel = `Entry · ${time(run.start)}`;
  const closeLabel = `Close · ${time(run.end)}`;
  const moveLabel = "Move backtest window";
  return (
    <div
      className="position-axis"
      data-close={close}
      data-entry={entry}
      ref={ref}
    >
      <div className="position-guides">
        <button
          {...handle("entry")}
          aria-label="Drag entry"
          className="position-guide"
          tabIndex={-1}
          title={`${entryLabel} · Drag to move`}
          type="button"
        />
        <button
          {...handle("close")}
          aria-label="Drag close"
          className="position-guide"
          tabIndex={-1}
          title={`${closeLabel} · Drag to move`}
          type="button"
        />
        <button
          {...handle("window")}
          aria-label="Drag backtest window"
          className="position-bridge"
          tabIndex={-1}
          title={`${moveLabel} · ${instructions}`}
          type="button"
        >
          <GripHorizontal aria-hidden="true" size={15} />
        </button>
      </div>
      <div className="position-axis-times">
        <button
          aria-label="Fit chart to simulation"
          className="position-fit"
          onClick={fit}
          title="Fit chart to simulation"
          type="button"
        >
          <MoveHorizontal aria-hidden="true" size={15} />
        </button>
        <button
          {...handle("entry")}
          aria-description={instructions}
          aria-label={entryLabel}
          className="position-time"
          title={`${entryLabel} · ${instructions}`}
          type="button"
        >
          <Timestamp at={run.start} label="Entry" />
        </button>
        <button
          {...handle("window")}
          aria-description={instructions}
          aria-label={moveLabel}
          className="position-shift"
          title={`${moveLabel} · ${instructions}`}
          type="button"
        />
        <button
          {...handle("close")}
          aria-description={instructions}
          aria-label={closeLabel}
          className="position-time"
          title={`${closeLabel} · ${instructions}`}
          type="button"
        >
          <Timestamp at={run.end} label="Close" />
        </button>
        <span>UTC</span>
      </div>
    </div>
  );
}
