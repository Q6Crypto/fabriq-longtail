import { addressPattern, type Pool } from "@fabriq/ranchlab-contracts";

// Only link routes that identify a single pool. A token pair can match
// several pools on the same venue with different fees and tick spacings.
export function poolVenue({ address, dex }: Pick<Pool, "address" | "dex">) {
  if (!addressPattern.test(address)) {
    return null;
  }
  switch (dex) {
    case "orca_whirlpool":
      return { name: "Orca", href: `https://www.orca.so/pools/${address}` };
    case "raydium_clmm":
      return {
        name: "Raydium",
        href: `https://raydium.io/clmm/create-position/?pool_id=${address}`,
      };
    case "meteora_dlmm":
      return {
        name: "Meteora",
        href: `https://www.meteora.ag/dlmm/${address}`,
      };
    case "meteora_dlmm_pro":
      return {
        name: "Meteora",
        href: `https://www.meteora.ag/dlmm-pro/${address}`,
      };
    default:
      return null;
  }
}
