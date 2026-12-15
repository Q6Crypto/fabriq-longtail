import type { PaperView } from "./paper";

type Observation = Pick<
  PaperView,
  "id" | "status" | "inRange" | "nativeRange" | "markedAt" | "closedAt"
>;

export function watchRanges() {
  let previous = new Map<string, Observation>();
  return function observe<T extends Observation>(positions: readonly T[]) {
    const current = new Map<string, Observation>();
    const crossings: T[] = [];
    for (const p of positions) {
      if (p.closedAt !== null || !p.nativeRange || p.status !== "live") {
        continue;
      }
      const last = previous.get(p.id);
      if (last && p.markedAt <= last.markedAt) {
        current.set(p.id, last);
        continue;
      }
      // Paper valuation already uses quote-relative snapped ticks and bin edges.
      // Comparing USD marks against the original USD range would misfire.
      if (last && last.inRange !== p.inRange) {
        crossings.push(p);
      }
      current.set(p.id, p);
    }
    // The first fresh mark after an interruption starts a new baseline.
    previous = current;
    return crossings;
  };
}
