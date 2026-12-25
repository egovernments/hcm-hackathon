// The administrator's ClickHouse client.   node ch.mjs "SELECT 1"   |   node ch.mjs --file some.sql
import { readFileSync } from "node:fs";
const read = (f) => Object.fromEntries(readFileSync(new URL(f, import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
export const url = read(".env").CH_URL;
const e = read(".env"), admin = { user: e.CH_ADMIN_USER, password: read(".env.admin").CH_ADMIN_PASSWORD };
/** Runs one statement. `as` = { user, password } runs it as a person. Throws ClickHouse's own message. */
export async function ch(sql, { as = admin, settings = {}, format, signal } = {}) {
  const q = new URLSearchParams({ ...settings, ...(format ? { default_format: format } : {}) });
  const r = await fetch(`${url}/?${q}`, { method: "POST", body: sql, signal, headers: { "X-ClickHouse-User": as.user, "X-ClickHouse-Key": as.password } });
  const text = await r.text();
  const said = () => { try { return JSON.parse(text).exception ?? text; } catch { return text; } }; // with a JSON format, ClickHouse writes its error as JSON too
  if (!r.ok || r.headers.get("x-clickhouse-exception-code")) throw Object.assign(new Error(said().trim().split("\n")[0].slice(0, 600)), { code: Number(r.headers.get("x-clickhouse-exception-code")), status: r.status });
  return text;
}
export const rows = async (sql, o) => JSON.parse(await ch(sql, { ...o, format: "JSONCompact", settings: { output_format_json_quote_64bit_integers: "0", ...o?.settings } }));
export const statements = (text) => text.split(/;[ \t]*(?:\n|$)/).filter((s) => s.replace(/--.*$/gm, "").trim());
if (process.argv[1] === import.meta.filename) {
  const file = process.argv[2] === "--file";
  for (const s of file ? statements(readFileSync(process.argv[3], "utf8")) : [process.argv[2]]) process.stdout.write(await ch(s, { format: "PrettyCompact" }));
  if (file) console.log("applied " + process.argv[3]);
}
