// Only the ingestion process has an upstream database connection.
const env = process.env;
const readQuery = /^\s*(WITH|SELECT)\b/i;
const errorCode = /Code: (\d+)/;
const prefix = "LONGTAIL_";
const setting = (key: string) => env[`${prefix}CLICKHOUSE_${key}`];
export function hasClickhouse() {
  return Boolean(setting("URL"));
}

export async function query<T>(
  sql: string,
  params: Record<string, string> = {},
  timeoutMs = 18_000
): Promise<T[]> {
  const url = new URL(setting("URL") ?? "");
  if (!readQuery.test(sql)) {
    throw new Error("Only indexed reads are allowed");
  }
  const settings = {
    database: setting("DATABASE") ?? "default",
    readonly: "1",
    max_execution_time: "15",
    max_result_rows: "100000",
    max_result_bytes: "50000000",
    max_threads: "2",
    default_format: "JSONEachRow",
  };
  for (const [key, value] of Object.entries(settings)) {
    url.searchParams.set(key, value);
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(`param_${key}`, value);
  }
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "X-ClickHouse-User": setting("USER") ?? "default",
      "X-ClickHouse-Key": setting("PASSWORD") ?? "",
    },
    body: sql,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
  });
  if (!response.ok) {
    const code = (await response.text()).match(errorCode)?.[1];
    throw new Error(
      `Fabriq query failed (${response.status}, ${code ?? "unknown"})`
    );
  }
  const rows = (await response.text()).trim();
  return rows ? rows.split("\n").map((row) => JSON.parse(row) as T) : [];
}
