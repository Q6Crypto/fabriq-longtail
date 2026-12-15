import { pct, usdAmount } from "./data";
import { money } from "./pnl-plot";

export function paperTime(at: number) {
  return `${new Date(at).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

// Keep live rows stable when a position is only a few seconds old.
export function paperFees(n: number) {
  if (n > 0 && n < 0.0001) {
    return "<$0.0001";
  }
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : usdAmount(n);
}
export function paperChange(n: number) {
  const size = Math.abs(n);
  if (size < 1e-9 || size >= 0.01) {
    return money(n);
  }
  return (n > 0 ? "+" : "−") + paperFees(size);
}
export function paperReturn(pnl: number, capital: number) {
  const n = (100 * pnl) / capital;
  if (Math.abs(n) < 1e-8) {
    return "0.00%";
  }
  if (Math.abs(n) < 0.0001) {
    return n > 0 ? "+<0.0001%" : "−<0.0001%";
  }
  if (Math.abs(n) < 0.01) {
    return `${n > 0 ? "+" : ""}${n.toFixed(4)}%`;
  }
  return pct(n);
}
