import { socialCard } from "../../lib/social-card";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Fabriq Longtail. Would LP fees have beaten holding?";

export default function image() {
  return socialCard({
    heading: "LP fees vs.",
    accent: "holding",
    caption: "Replay 24 hours on Orca, Raydium and Meteora",
  });
}
