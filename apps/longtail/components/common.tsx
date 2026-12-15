import type { Token } from "@fabriq/longtail-contracts";
import { BriefcaseBusiness, Check, Copy, Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useId, useState } from "react";
import { short } from "../lib/data";
import { usePaper } from "../lib/use-paper";
export function PortfolioLink() {
  const { positions } = usePaper();
  const count = positions.filter((p) => p.closedAt === null).length;
  return (
    <Link aria-label="Portfolio" className="portfolio-link" href="/portfolio">
      <BriefcaseBusiness aria-hidden="true" size={15} />
      Portfolio
      {count > 0 && <span title={`${count} open`}>{count}</span>}
    </Link>
  );
}
export function Brand() {
  return (
    <Link className="brand" href="/">
      <Image
        alt="Fabriq"
        height={29}
        priority
        src="/fabriq-logo.png"
        unoptimized
        width={110}
      />
      <span>RanchLab</span>
    </Link>
  );
}
export function Mark({ token, size = 36 }: { token: Token; size?: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="mark" style={{ width: size, height: size }}>
      {token.logo !== null && !failed ? (
        <Image
          alt=""
          height={size}
          onError={() => setFailed(true)}
          referrerPolicy="no-referrer"
          src={token.logo}
          unoptimized
          width={size}
        />
      ) : (
        token.symbol.slice(0, 2)
      )}
    </span>
  );
}
export function Venue({ name }: { name: string }) {
  const id = name.split("_")[0];
  const image = id === "pumpswap" ? "pumpfun" : id;
  if (id === "dex") {
    return null;
  }
  return (
    <svg aria-hidden="true" className="venue" height={22} width={22} viewBox="0 0 22 22">
      <text x="11" y="14" textAnchor="middle" fill="#ffc19c" fontSize="9" fontWeight="700">
        {image.slice(0, 2).toUpperCase()}
      </text>
    </svg>
  );
}
export function Favorite({
  active,
  click,
  label,
}: {
  active: boolean;
  click: () => void;
  label: string;
}) {
  return (
    <button
      aria-label={`Watch ${label}`}
      aria-pressed={active}
      className="icon star"
      onClick={click}
      title={active ? "Remove from watchlist" : "Add to watchlist"}
      type="button"
    >
      <Star fill={active ? "currentColor" : "none"} size={17} />
    </button>
  );
}
export function CopyMint({ value }: { value: string }) {
  const [state, set] = useState("idle");
  return (
    <button
      aria-label={`Copy ${value}`}
      className="copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("ok");
        } catch {
          set("fail");
        }
        setTimeout(() => set("idle"), 1700);
      }}
      title={value}
      type="button"
    >
      {{ ok: "Copied", fail: "Copy failed", idle: short(value) }[state]}
      {state === "ok" ? <Check size={12} /> : <Copy size={11} />}
    </button>
  );
}
export function Spark({
  points,
  positive = true,
}: {
  points?: number[];
  positive?: boolean;
}) {
  const id = useId().replaceAll(":", "");
  const values = points?.filter((n) => Number.isFinite(n) && n > 0) ?? [];
  if (values.length < 2) {
    return <span className="muted">—</span>;
  }
  const min = Math.min(...values),
    max = Math.max(...values);
  const path = values
    .map((n, i) =>
      [
        (i * 112) / (values.length - 1),
        max === min ? 17 : 30 - (26 * (n - min)) / (max - min),
      ].join(",")
    )
    .join(" ");
  return (
    <svg
      aria-label="24 hour price trend"
      className={`spark ${positive ? "gain" : "loss"}`}
      role="img"
      viewBox="0 0 112 36"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".23" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${id})`} points={`0,36 ${path} 112,36`} />
      <polyline
        fill="none"
        points={path}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}
