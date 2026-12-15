import "@fontsource-variable/inter";
import "./style.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PaperProvider } from "../lib/use-paper";

const title = "Discovery · Fabriq RanchLab";
const description =
  "Discover Solana tokens and compare live prices, liquidity, trading volume and LP fees across pools.";
export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_LONGTAIL_SITE ?? "https://ranchlab.fabriq.trade"
  ),
  title,
  description,
  openGraph: {
    title,
    description,
    siteName: "Fabriq RanchLab",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
  icons: { icon: "/fabriq-only-logo.png" },
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PaperProvider>{children}</PaperProvider>
      </body>
    </html>
  );
}
