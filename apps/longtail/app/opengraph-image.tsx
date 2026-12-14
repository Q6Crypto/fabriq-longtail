import { socialCard } from "../lib/social-card";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt =
  "Fabriq Longtail. Discover Solana tokens and liquidity pools.";

export default function image() {
  return socialCard({
    heading: "Discover",
    accent: "Solana pools",
    caption: "Live prices, liquidity, volume and LP fees",
  });
}
