import type { Recommendations } from "./range-recommendations";

type Example = "pump" | "xsol";
type Days = 7 | 30;

// Derived from complete CoinGecko candles ending at the saved replay entry.
// The public verifier recomputes each recommendation and its input digest.
const books = {
  pump: {
    7: {
      book: {
        bands: {
          Conservative: {
            low: "0.00230905471",
            high: "0.00255801893",
            width: 0.102_439_617_580_801_5,
          },
          Balanced: {
            low: "0.0023276003",
            high: "0.00253763743",
            width: 0.086_422_552_103_949_17,
          },
          Aggressive: {
            low: "0.00235005174",
            high: "0.00251339388",
            width: 0.067_209_281_544_270_47,
          },
        },
        interval: "1h",
        windowMinutes: 10_080,
        anchor: 0.002_430_350_931_402_339_3,
        closeDrawdown: 0.105_970_744_291_058_9,
        asOf: 1_797_192_000_000,
        count: 168,
        source: "CoinGecko",
      },
      digest:
        "ab3075e920d73dfa52c9af0fdfc428bc613d82d462f2829983c5fdd41f3cf704",
    },
    30: {
      book: {
        bands: {
          Conservative: {
            low: "0.00198664193",
            high: "0.00297316066",
            width: 0.405_916_165_132_073_1,
          },
          Balanced: {
            low: "0.00216244927",
            high: "0.00273144241",
            width: 0.234_119_744_868_155_48,
          },
          Aggressive: {
            low: "0.00227968862",
            high: "0.00259097036",
            width: 0.128_080_984_510_490_88,
          },
        },
        interval: "4h",
        windowMinutes: 43_200,
        anchor: 0.002_430_350_931_402_339_3,
        closeDrawdown: 0.390_029_033_775_660_2,
        asOf: 1_797_192_000_000,
        count: 180,
        source: "CoinGecko",
      },
      digest:
        "b9c4e81daf049cd861ceb8f3d68ce98939a9ebd28721fa624650c9e8eccde2e4",
    },
  },
  xsol: {
    7: {
      book: {
        bands: {
          Conservative: {
            low: "0.00616920394",
            high: "0.0146366201",
            width: 0.891_078_451_779_871_3,
          },
          Balanced: {
            low: "0.00803298837",
            high: "0.0112406853",
            width: 0.337_565_741_443_780_15,
          },
          Aggressive: {
            low: "0.00884234232",
            high: "0.0102118071",
            width: 0.144_117_229_255_147_58,
          },
        },
        interval: "1h",
        windowMinutes: 10_080,
        anchor: 0.009_502_436_225_549_936,
        closeDrawdown: 0.548_375_602_588_945_6,
        asOf: 1_796_904_000_000,
        count: 168,
        source: "CoinGecko",
      },
      digest:
        "dd17ee17f1f60236e6acfaba2803ce77bd6a93fa45ac991fdbc9e4f22a6f25e2",
    },
    30: {
      book: {
        bands: {
          Conservative: {
            low: "0.00313178681",
            high: "0.028832197",
            width: 2.704_612_751_927_481_6,
          },
          Balanced: {
            low: "0.0046533338",
            high: "0.0194046458",
            width: 1.552_371_586_597_656_4,
          },
          Aggressive: {
            low: "0.00512217477",
            high: "0.0176285071",
            width: 1.316_118_522_992_372_9,
          },
        },
        interval: "4h",
        windowMinutes: 43_200,
        anchor: 0.009_502_436_225_549_936,
        closeDrawdown: 0.782_762_308_399_699_6,
        asOf: 1_796_904_000_000,
        count: 180,
        source: "CoinGecko",
      },
      digest:
        "2acc3d01217ecc290fead604305a59f3a928d30dabbd36e6e3b5b7c81aa4ac16",
    },
  },
} satisfies Record<
  Example,
  Record<Days, { book: Recommendations; digest: string }>
>;

export function horizonBook(example: Example, days: Days): Recommendations {
  return books[example][days].book;
}

export function horizonDigest(example: Example, days: Days) {
  return books[example][days].digest;
}
