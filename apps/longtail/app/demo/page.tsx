import type { Metadata } from "next";
import { Walkthrough } from "./walkthrough";

const title = "Did fees beat holding? · Fabriq Longtail";
const description =
  "Follow one PUMP/SOL position, test 30 earlier entries and see how the share of fees paid to liquidity providers changes the result.";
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

export default function Demo() {
  return <Walkthrough />;
}
