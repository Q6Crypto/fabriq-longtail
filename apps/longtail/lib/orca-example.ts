import type { ImportedPosition } from "@fabriq/longtail-contracts";

// The worker's Orca test decodes both public accounts at this confirmed
// mainnet slot and checks the exact values used by the example.
export const orcaExample: ImportedPosition = {
  pool: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
  position: "8LNUpzu56S6Z1HDzUTBiNSbTHp9m5xY4EvKXoiR8uGax",
  asset: "GrzmGV6wP3G7dqFfNwZFQiVemvcJNaA6kLNA96HGJ2ib",
  slot: 481_547_184,
  lower: 30_896,
  upper: 31_888,
  nativeRange: {
    low: 0.000_041_227_879_250_761_37,
    high: 0.000_045_527_190_855_518_164,
  },
};
