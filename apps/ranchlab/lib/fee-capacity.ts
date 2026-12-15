import type { PeerResult } from "@fabriq/ranchlab-contracts";
import { rangePercent } from "./data";

// A display threshold, not a limit on capital or an estimate of price impact.
export const feeShareWarningPercent = 5;

// Compare with all indexed LP fees in the same window, including intervals
// spent out of range. The ranking's 24h volume may refer to a different day.
export function largeFeeShare(
  row: Pick<PeerResult, "fees" | "poolFees"> | string | null | undefined
) {
  if (!row || typeof row === "string" || !(row.poolFees > 0)) {
    return;
  }
  const share = row.fees / row.poolFees;
  if (share >= feeShareWarningPercent / 100 && share <= 1) {
    return rangePercent(share);
  }
}
