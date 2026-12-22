// A small ClickHouse HTTP client. `roles` are sent with each request, so one account can answer as different people.
export function clickhouse({ url, user, password, database = "default" }) {
  const run = async (sql, { roles, settings = {}, format = true, body } = {}) => {
    const u = new URL(url);
    u.searchParams.set("database", database);
    for (const r of roles ?? []) u.searchParams.append("role", r);
    for (const [k, v] of Object.entries(settings)) u.searchParams.set(k, v);
    if (body !== undefined) u.searchParams.set("query", sql);
    const r = await fetch(u, { method: "POST", headers: { "X-ClickHouse-User": user, "X-ClickHouse-Key": password, ...(format ? { "X-ClickHouse-Format": "JSONEachRow" } : {}) }, body: body ?? sql, signal: AbortSignal.timeout(60_000) });
    const text = await r.text();
    if (!r.ok) { const e = new Error(text.split("\n")[0].slice(0, 400)); e.code = Number(r.headers.get("x-clickhouse-exception-code")); throw e; }
    return format && text.trim().startsWith("{") ? text.trim().split("\n").map((l) => JSON.parse(l)) : format ? [] : text;
  };
  return { run, database, user };
}
export const q = (s) => `'${String(s).replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
export const name = (s) => `\`${String(s).replaceAll("`", "")}\``;
