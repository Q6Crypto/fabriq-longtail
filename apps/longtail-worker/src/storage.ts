import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import type { Discovery } from "@fabriq/longtail-contracts";
import { SQL } from "bun";

const connection = process.env.LONGTAIL_DATABASE_URL;
const data = join(import.meta.dir, "../.local-data");
const path = join(data, "discovery.json");
const production = process.env.NODE_ENV === "production";
if (production && !connection) {
  throw new Error("Set the dedicated Longtail PostgreSQL URL");
}
if (connection && new URL(connection).pathname !== "/longtail") {
  throw new Error("Only the longtail database is permitted");
}
const db = connection ? new SQL(connection, { max: 4 }) : null;

export async function migrate() {
  if (db) {
    await db.unsafe(
      await Bun.file(
        join(import.meta.dir, "../migrations/001_snapshot.sql")
      ).text()
    );
  } else {
    await mkdir(data, { recursive: true });
  }
}

export async function restore(): Promise<Discovery | null> {
  if (db) {
    const [row] = await db`SELECT payload FROM discovery_snapshot WHERE id=1`;
    return row ? JSON.parse(row.payload) : null;
  }
  const file = Bun.file(path);
  return (await file.exists()) ? file.json() : null;
}

export async function persist(value: Discovery) {
  const raw = JSON.stringify(value);
  if (db) {
    await db`INSERT INTO discovery_snapshot (id,as_of,payload) VALUES (1,${value.asOf},${raw})
 ON CONFLICT (id) DO UPDATE SET as_of=EXCLUDED.as_of,payload=EXCLUDED.payload
 WHERE EXCLUDED.as_of>discovery_snapshot.as_of`;
  } else {
    await Bun.write(`${path}.new`, raw, { mode: 0o600 });
    await rename(`${path}.new`, path);
  }
}
