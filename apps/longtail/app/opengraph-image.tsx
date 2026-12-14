import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt =
  "Fabriq Longtail. Discover Solana tokens and liquidity pools.";

export default async function socialCard() {
  const logo = await readFile(join(process.cwd(), "public/fabriq-logo.png"));
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        backgroundColor: "#0c0c0f",
        padding: 68,
        color: "white",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 24, fontSize: 35 }}
      >
        {/* Satori renders the inline logo while generating a static PNG. */}
        {/* biome-ignore lint/performance/noImgElement: Next Image cannot render inside ImageResponse. */}
        <img
          alt="Fabriq"
          height={46}
          src={`data:image/png;base64,${logo.toString("base64")}`}
          width={175}
        />
        <span style={{ borderLeft: "2px solid #3c3c40", paddingLeft: 24 }}>
          Longtail
        </span>
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          fontWeight: 700,
          letterSpacing: -4,
          fontSize: 98,
          marginTop: 80,
          lineHeight: 1.06,
        }}
      >
        <span>Discover</span>
        <span style={{ color: "#ff6a24" }}>Solana pools</span>
      </div>
      <div
        style={{
          display: "flex",
          marginTop: "auto",
          fontSize: 29,
          color: "#babac3",
        }}
      >
        Live prices, liquidity, volume and LP fees
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          position: "absolute",
          right: 64,
          top: 128,
          height: 320,
          gap: 7,
        }}
      >
        {[48, 78, 132, 200, 254, 318, 281, 217, 174, 137, 90, 53, 28].map(
          (h, i) => (
            <div
              key={h}
              style={{
                width: 15,
                height: h,
                backgroundColor: i === 5 ? "#ff712d" : "#713018",
                borderRadius: 4,
              }}
            />
          )
        )}
      </div>
    </div>,
    size
  );
}
