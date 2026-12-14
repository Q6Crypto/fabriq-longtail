import { intervalMs } from "@fabriq/longtail-contracts";
import type { RendererLayerArgs } from "@luxalgo/vela";
import {
  type EffectiveBounds,
  visibleQuoteIndices,
} from "../lib/effective-bounds";

type Frame = Pick<RendererLayerArgs, "coords" | "scale" | "bounds">;

function draw(
  ctx: CanvasRenderingContext2D,
  { coords, scale, bounds }: Frame,
  band: EffectiveBounds
) {
  const indices = visibleQuoteIndices(
    band,
    coords.visibleTimeRange(),
    coords.width
  );
  if (indices.length < 2) {
    return;
  }
  ctx.save();
  ctx.setTransform(coords.dpr, 0, 0, coords.dpr, 0, 0);
  ctx.beginPath();
  ctx.rect(0, bounds.top, coords.width, bounds.height);
  ctx.clip();
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#b9a2ff";
  ctx.beginPath();
  for (const ratio of [band.low, band.high]) {
    for (const i of indices) {
      // Vela interpolates timestamps across irregularly spaced bars. A
      // straight interpolation between two viewport offsets would drift.
      const x = coords.timeToX(band.start + i * intervalMs["1m"]);
      const y = coords.priceToY(ratio * band.usd[i], scale, bounds);
      if (i === indices[0]) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

// Reuse the position axis layer. Vela paints on pan, zoom and resize.
// A range edit only needs to repaint this transparent canvas.
export function createBoundsLayer() {
  let context: CanvasRenderingContext2D | null = null;
  let frame: Frame | undefined;
  let band: EffectiveBounds | undefined;
  let painted = false;
  function paint() {
    if (!context) {
      return;
    }
    if (painted) {
      context.clearRect(0, 0, context.canvas.width, context.canvas.height);
      painted = false;
    }
    if (frame && band && frame.coords.barCount && frame.bounds.height > 0) {
      draw(context, frame, band);
      painted = true;
    }
  }
  return {
    mount(canvas: HTMLCanvasElement) {
      canvas.style.pointerEvents = "none";
      context = canvas.getContext("2d");
    },
    render(next: Frame) {
      frame = next;
      paint();
    },
    update(next?: EffectiveBounds) {
      band = next;
      paint();
    },
    destroy() {
      context = null;
      frame = undefined;
      band = undefined;
      painted = false;
    },
  };
}
