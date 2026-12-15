import type { Metadata } from "next";
import { ExampleReplay } from "../../components/example-replay";

const title = "24-hour LP replays · Fabriq Longtail";
const description =
  "Would Solana LP fees have beaten holding? Compare Orca, Raydium and Meteora with saved market history and Solana account data.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: {
    title,
    description,
    siteName: "Fabriq Longtail",
    type: "website",
  },
  twitter: { title, description, card: "summary_large_image" },
};

export default function Page() {
  return <ExampleReplay />;
}
