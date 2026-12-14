import type { PriceAxisTickContext } from "@luxalgo/vela";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type PointerEvent, useCallback, useRef, useState } from "react";
import { axisPrice } from "../lib/pool-series";
import {
  moveBound,
  type PoolRange,
  priceAt,
  pricePosition,
  priceScale,
  type RangeAxis,
} from "../lib/vela-range";
import "./vela-range.css";

export type RangeControls = {
  range?: PoolRange;
  onRangeChange?: (next: PoolRange) => void;
};

type Props = Required<RangeControls> & {
  axis: RangeAxis;
  effective?: PoolRange;
};

export function useRangeAxis() {
  const [axis, setAxis] = useState<RangeAxis>();
  const readAxis = useCallback((ctx: PriceAxisTickContext) => {
    const next = priceScale(ctx);
    if (next) {
      setAxis((previous) =>
        previous &&
        previous.min === next.min &&
        previous.max === next.max &&
        previous.height === next.height &&
        previous.log === next.log &&
        previous.inverted === next.inverted
          ? previous
          : next
      );
    }
    // Keep Vela's own price ticks and labels.
    return null;
  }, []);
  return { axis, readAxis };
}

function clamp(y: number) {
  return Math.max(0, Math.min(1, y));
}

function Handle({
  axis,
  range,
  effective,
  onRangeChange,
  bound,
  y,
}: Props & { bound: keyof PoolRange; y: number }) {
  const drag = useRef<{ offset: number; pointer: number } | null>(null);
  const label = bound === "high" ? "Upper" : "Lower";
  const value = (effective ?? range)[bound];
  const caption = effective ? "Effective at entry" : "Requested";
  const display = axisPrice(value, {
    fallback: () => String(Number(value.toPrecision(6))),
  });
  const Icon = y < 0 ? ArrowUp : ArrowDown;
  const outside = y < 0 || y > 1;
  function update(nextPrice: number) {
    const next = moveBound(range, bound, nextPrice);
    if (next !== range) {
      onRangeChange(next);
    }
  }
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    const button = event.currentTarget;
    const pane = button.parentElement?.getBoundingClientRect();
    if (!pane) {
      return;
    }
    button.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      offset: outside ? 0 : event.clientY - (pane.top + pane.height * y),
    };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointer !== event.pointerId) {
      return;
    }
    const pane = event.currentTarget.parentElement?.getBoundingClientRect();
    if (pane && pane.height > 0) {
      const fraction =
        (event.clientY - drag.current.offset - pane.top) / pane.height;
      update(priceAt(axis, clamp(fraction)));
    }
  }
  const top = `${clamp(y) * 100}%`;
  return (
    <div className={`range-level range-${bound}`}>
      {!outside && <span className="range-line" style={{ top }} />}
      <button
        aria-keyshortcuts="ArrowUp ArrowDown"
        aria-label={`${label} liquidity limit, $${value}. ${caption}. Drag or use up and down arrows.`}
        className="range-handle"
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 0.01 : 0.001;
            update(
              range[bound] * (1 + (event.key === "ArrowUp" ? step : -step))
            );
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerDown={start}
        onPointerMove={move}
        style={{
          top: `clamp(16px, ${top}, calc(100% - var(--range-bottom, 16px)))`,
        }}
        title={`${label} limit · ${caption} $${value} · Drag or use ↑ ↓`}
        type="button"
      >
        <span>
          {Boolean(outside) && <Icon size={12} />}
          <span className="range-name">{bound === "high" ? "Max" : "Min"}</span>
          ${display}
        </span>
      </button>
    </div>
  );
}

export function VelaRange(props: Props) {
  const { axis } = props;
  const range = props.effective ?? props.range;
  const low = pricePosition(axis, range.low);
  const high = pricePosition(axis, range.high);
  const first = clamp(Math.min(low, high));
  const last = clamp(Math.max(low, high));
  const tight = (last - first) * axis.height < 50;
  return (
    <div className={tight ? "vela-range tight" : "vela-range"}>
      <div
        className="range-band"
        style={{ top: `${first * 100}%`, bottom: `${(1 - last) * 100}%` }}
      />
      <Handle {...props} bound="high" y={high} />
      <Handle {...props} bound="low" y={low} />
    </div>
  );
}
