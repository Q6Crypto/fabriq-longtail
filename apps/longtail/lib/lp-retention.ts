// A published split is an assumption. Never apply it to indexed LP fees,
// which already exclude the protocol cut.
export type FeeSchedule = {
  venue: string;
  percent: number;
  href: string;
};

export function feeSchedule(
  dex: string,
  start?: number
): FeeSchedule | undefined {
  switch (dex) {
    case "raydium_amm_v4":
    case "raydium_cpmm":
    case "raydium_clmm":
      return {
        venue: "Raydium",
        percent: dex === "raydium_amm_v4" ? 88 : 84,
        href: "https://github.com/raydium-io/raydium-docs-v1/blob/main/ray/protocol-fees.mdx",
      };
    case "pancakeswap_clmm":
      return {
        venue: "PancakeSwap",
        percent: 84,
        href: "https://docs.pancakeswap.finance/welcome-to-pancakeswap/how-to-guides/get-started-sol/solana-faq",
      };
    case "byreal_clmm":
      // Exclude the day of the rate change and windows crossing it.
      if (start !== undefined && start >= Date.UTC(2025, 10, 13)) {
        return {
          venue: "Byreal",
          percent: 80,
          href: "https://defillama.com/protocol/byreal",
        };
      }
      return;
    default:
      return;
  }
}

// Cross-check two feeds over the same window. This ratio is diagnostic only.
// Dynamic fees, coverage gaps and different valuations can move it above 100%.
export function feeCheck(indexed: number, volume: number, bps: number) {
  const gross = (volume * bps) / 10_000;
  return gross > 0 ? (100 * indexed) / gross : undefined;
}

// Compare pool totals with the default LP split, not an edited stress case.
// A gap above 5% of modeled pool LP fees exceeds the displayed sensitivity.
export function outsideFeeBand(indexed?: number, baseline?: number) {
  return (
    indexed !== undefined &&
    baseline !== undefined &&
    baseline > 0 &&
    (indexed < baseline * 0.95 || indexed > baseline * 1.05)
  );
}
