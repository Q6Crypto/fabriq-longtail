import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { dayRetention } from "./day-retention";
import { dayVolume } from "./day-volume";

type Capture = { addr: string; slot: number; bytes: string };

test("the frozen LP share matches both Whirlpool captures and the replay pool", () => {
  const local = new URL("../docs/orca-growth.json", import.meta.url);
  const exported = new URL("../../../docs/orca-growth.json", import.meta.url);
  const captures: Capture[] = JSON.parse(
    readFileSync(existsSync(local) ? local : exported, "utf8")
  );
  const day = new URL("../public/pump-day.json", import.meta.url);
  const { payload } = JSON.parse(readFileSync(day, "utf8"));
  const pool = captures.filter((r) => r.addr === payload.input.pool);
  deepEqual(
    pool.map((r) => r.slot),
    [dayRetention.startSlot, dayRetention.endSlot]
  );
  const { samples } = payload.snapshot;
  ok(samples[0].chainSlot < dayRetention.startSlot);
  equal(samples.at(-1).chainSlot, dayRetention.endSlot);
  const discriminator = createHash("sha256")
    .update("account:Whirlpool")
    .digest();
  for (const capture of pool) {
    const bytes = Buffer.from(capture.bytes, "base64");
    equal(bytes.length, 653);
    ok(bytes.subarray(0, 8).equals(discriminator.subarray(0, 8)));
    // The swap fee uses millionths, the protocol's cut uses basis points.
    equal(bytes.readUInt16LE(45) / 100, dayVolume.rate);
    const protocolBps = bytes.readUInt16LE(47);
    equal(protocolBps, 1300);
    equal(dayRetention.lpPercent, 100 - protocolBps / 100);
  }
});
