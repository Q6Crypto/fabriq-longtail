import type { Recommendations } from "./range-recommendations";
import { priceText } from "./simulation";

// Aggregated before entry. Index k counts traded candles that needed exactly
// k grid steps each way to contain both extremes around the last close.
export const stepCounts = [
  0, 3, 19, 28, 18, 23, 13, 18, 8, 7, 2, 6, 5, 5, 13, 12, 6, 17, 24, 16, 5, 10,
  7, 3, 4, 9, 4,
];
export const blockDrawdowns = [
  0.012_468_019_857_748_813, 0.016_791_991_511_889_48, 0.043_514_492_242_398_23,
  0.052_418_764_038_769_106,
];
export const dayInputHash =
  "a437352978e8d1879806c6d8965be318e53965239a7cae14d0efdab0fcd46cac";
const anchor = 0.002_430_350_931_402_339_3;
const total = stepCounts.reduce((a, b) => a + b, 0);
function rank(target: number, minimum: number) {
  let count = 0;
  const steps = stepCounts.findIndex((bars, index) => {
    count += bars;
    return index >= minimum && count * 100 >= target * total;
  });
  if (steps < 0) {
    throw new Error("Incomplete example distribution");
  }
  const factor = Math.exp(steps * Math.log(1.0001 ** 16));
  const low = priceText(anchor / factor);
  const high = priceText(anchor * factor);
  return {
    target,
    steps,
    count,
    band: { low, high, width: (Number(high) - Number(low)) / anchor },
  };
}
const Aggressive = rank(40, 1);
const Balanced = rank(70, Aggressive.steps + 1);
const Conservative = rank(90, Balanced.steps + 1);
export const rangeRanks = { Aggressive, Balanced, Conservative };
const drops = [
  0.012_712_906_350_640_374, 0.150_059_269_509_280_28, 0,
  0.041_495_192_297_830_72, 0.011_124_447_755_253_342, 0.072_813_726_777_848_03,
  0, 0.080_698_433_086_281_33, 0.033_758_868_432_866_57, 0,
  0.030_060_680_795_927_164, 0.035_260_872_732_353_565, 0,
  0.000_062_996_832_835_948_7, 0, 0.017_528_154_631_087_81, 0, 0, 0,
  0.023_657_594_471_944_043, 0.078_322_700_739_174_02, 0.152_030_712_513_863_35,
  0.004_296_172_457_121_772, 0, 0.016_395_999_621_334_423, 0, 0,
  0.053_064_258_884_956_03, 0.010_594_860_882_399_137,
  0.001_272_536_654_754_685_7,
];
export const dayBook: Recommendations = {
  stress: { worst: Math.max(...drops), drops },
  bands: {
    Conservative: Conservative.band,
    Balanced: Balanced.band,
    Aggressive: Aggressive.band,
  },
  interval: "5m",
  windowMinutes: 1440,
  anchor,
  closeDrawdown: Math.max(...blockDrawdowns),
  asOf: 1_797_192_000_000,
  count: total,
  source: "CoinGecko",
};
