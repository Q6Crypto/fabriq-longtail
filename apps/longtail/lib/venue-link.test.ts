import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { poolVenue } from "./venue-link";

const orca = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const raydium = "2zVV22uNWdJNmkXpj5vCrMzwHGBoJdsyV7qACh29sK1w";
const dlmm = "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6";
const pro = "5JzpVpAtChCVc7SBm3SRWa3rBdzFnv3vuArBQvpKmoDT";

test("venue URLs carry the exact pool address with no extra parameters", () => {
  deepEqual(poolVenue({ dex: "orca_whirlpool", address: orca }), {
    name: "Orca",
    href: `https://www.orca.so/pools/${orca}`,
  });
  deepEqual(poolVenue({ dex: "raydium_clmm", address: raydium }), {
    name: "Raydium",
    href: `https://raydium.io/clmm/create-position/?pool_id=${raydium}`,
  });
  deepEqual(poolVenue({ dex: "meteora_dlmm", address: dlmm }), {
    name: "Meteora",
    href: `https://www.meteora.ag/dlmm/${dlmm}`,
  });
  deepEqual(poolVenue({ dex: "meteora_dlmm_pro", address: pro }), {
    name: "Meteora",
    href: `https://www.meteora.ag/dlmm-pro/${pro}`,
  });
});

test("unsupported programs and malformed addresses have no venue link", () => {
  for (const dex of ["raydium_amm_v4", "meteora_damm_v2", "unknown"]) {
    equal(poolVenue({ dex, address: orca }), null);
  }
  for (const address of [
    "",
    orca.slice(0, 16),
    `${orca}&ref=extra`,
    `${orca.slice(0, 40)}/abc`,
  ]) {
    equal(poolVenue({ dex: "orca_whirlpool", address }), null);
  }
});
