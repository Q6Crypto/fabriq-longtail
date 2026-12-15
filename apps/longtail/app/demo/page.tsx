import type { Metadata } from "next";
import { Walkthrough } from "./walkthrough";

const title = "Did fees beat holding? · Fabriq Longtail";
const description =
  "Follow one PUMP/SOL position, test 30 earlier entries and adjust the cost that changes the result. An interactive Solana LP replay.";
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
