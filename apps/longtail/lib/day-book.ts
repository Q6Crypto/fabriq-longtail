import type { Recommendations } from "./range-recommendations";
// Traded five-minute bars for the PUMP/SOL example, cut off at entry.
export const dayBook: Recommendations = {
  bands: {
    Conservative: {
      low: "0.00235005174",
      high: "0.00251339388",
      width: 0.067_209_281_544_270_47,
    },
    Balanced: {
      low: "0.00236513954",
      high: "0.00249736032",
      width: 0.054_403_986_803_546_61,
    },
    Aggressive: {
      low: "0.00240328421",
      high: "0.00245772249",
      width: 0.022_399_349_532_863_003,
    },
  },
  interval: "5m",
  windowMinutes: 1440,
  anchor: 0.002_430_350_931_402_339_3,
  closeDrawdown: 0.052_418_764_038_769_106,
  asOf: 1_797_192_000_000,
  count: 285,
  source: "CoinGecko",
};
