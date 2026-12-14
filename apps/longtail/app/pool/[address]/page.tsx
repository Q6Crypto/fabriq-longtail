import { addressPattern } from "@fabriq/longtail-contracts";
import { notFound } from "next/navigation";
import { PoolPage } from "../../../components/pool-page";
import "./pool.css";

export const metadata = { title: "Pool chart · Fabriq Longtail" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { address } = await params;
  const values = await searchParams;
  const { mode, position } = values;
  const setup = new URLSearchParams();
  for (const key of [
    "minutes",
    "end",
    "capital",
    "low",
    "high",
    "costUsd",
    "bps",
    "fixed",
  ]) {
    const value = values[key];
    if (typeof value === "string" && value.length <= 48) {
      setup.set(key, value);
    }
  }
  const positionId = typeof position === "string" ? position : undefined;
  if (!addressPattern.test(address)) {
    notFound();
  }
  return (
    <PoolPage
      address={address}
      key={address + setup.toString()}
      paper={mode === "paper"}
      positionId={positionId}
      setup={mode === "paper" ? "" : setup.toString()}
    />
  );
}
