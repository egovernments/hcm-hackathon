// Reads what the AI chat has written down about its own answers, and joins it by the number of the answer ("turn"):
//   audit*.jsonl            who, when, how it ended                     (never a question or an answer)
//   assistant-cost.jsonl    every call of a model: tokens, cost, time
//   assistant-lookups.jsonl every figure looked up: which, for where, how many rows
// Read afresh for each request. Nothing is written, so there is no second log.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "").split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
export const parsed = (s) => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };
const group = (list) => { const m = new Map(); for (const x of list) m.has(x.turn) ? m.get(x.turn).push(x) : m.set(x.turn, [x]); return m; };
export const sum = (list, k) => list.reduce((n, x) => n + (x[k] ?? 0), 0);
export const day = (at) => at.slice(0, 10);

/** All records of one programme from the first day on. `from` is a day in UTC, as everywhere here: the chat's limits count so too. */
export function readRecords(dir, { tenant, from }) {
  const files = readdirSync(dir).filter((f) => /^audit(-\d{4}-\d\d)?\.jsonl$/.test(f)).sort();
  const mine = (e) => typeof e.at === "string" && day(e.at) >= from && String(e.user).startsWith(`${tenant}.`);
  const events = files.flatMap((f) => lines(path.join(dir, f))).filter(mine);
  const spent = lines(path.join(dir, "assistant-cost.jsonl")).filter((c) => typeof c.at === "string" && day(c.at) >= from);
  const calls = group(spent.filter((c) => "usd" in c)), looked = group(lines(path.join(dir, "assistant-lookups.jsonl")));
  const turns = events.filter((e) => e.action === "assistant-turn").map((e) => {
    const d = parsed(e.detail), c = calls.get(d.turn) ?? [], l = looked.get(d.turn) ?? [];
    return {
      id: d.turn, at: e.at, user: e.user, role: l[0]?.role ?? null, result: d.why ?? "unknown",
      usd: c.length ? sum(c, "usd") : d.usd ?? 0, models: [...new Set(c.map((x) => x.model))],
      tokens: { in: sum(c, "input"), out: sum(c, "output") }, seconds: sum(c, "ms") / 1000, failed: c.filter((x) => !x.ok).length,
      cards: d.cards ?? 0, withheld: d.withheld ?? 0, calls: c, looked: l,
    };
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
  return { events: events.sort((a, b) => (a.at < b.at ? 1 : -1)), turns, spent };
}

/** Filters whose value may be shown: fixed lists of the campaign, never a person, a team, a record or free text. The chat marks doubtful values too; this holds without its mark. */
const SHOWN = new Set(["campaign", "campaign_type", "cycle", "campaign_day", "product", "outcome", "non_delivery_reason", "child_age", "age_band", "stock_level", "stock_leg", "sync_status"]);
export const UNKNOWN = "a place that isn't known", UNCHECKED = "a place that can't be checked just now";
/** The chat writes down a place as it was asked for, so a typed word could stand there. Only a name on the campaign's own list of places is shown; a place without records is on it too. */
export const placesShown = (asked, known) => asked.map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => {
  if (k === "op") return [k, v]; const one = (x) => !known ? UNCHECKED : typeof x === "string" && Object.hasOwn(known, k) && Object.hasOwn(known[k], x) ? x : UNKNOWN;
  return [k, Array.isArray(v) ? [...new Set(v.map(one))] : one(v)];
})));
/** One answer opened. Only fields named here leave the service. */
export const opened = (t) => ({
  calls: t.calls.map((c) => ({ at: c.at, model: c.model, tokens: { in: c.input, cached: c.cached, out: c.output }, usd: c.usd, seconds: c.ms / 1000, ok: c.ok, ...(c.ok ? {} : { error: String(c.error ?? "failed").slice(0, 80) }) })),
  looked: t.looked.map((l) => ({ kind: l.kind, measure: l.measure ?? null, by: l.by ?? null, asked: l.asked ?? [], covers: l.covers ?? [], rows: l.rows ?? 0, refused: Boolean(l.refused),
    // Written since the chat's release after 24 December. Older lines don't have them, and the page says so.
    ...(Array.isArray(l.filters) ? { dates: l.dates ?? null, filters: l.filters.map((f) => ({ dimension: f.dimension, op: f.op, ...(f.withheld || !SHOWN.has(f.dimension) ? { withheld: true } : { value: f.value }) })), seconds: (l.ms ?? 0) / 1000 } : {}) })),
});
export const listed = ({ calls, looked, user, ...t }) => ({ ...t, calls: calls.length, looked: looked.length });

/** Today against the chat's own limits. The limits are read from the chat's settings, never repeated here; one that isn't set there isn't shown. */
export function todayAgainst(spent, settingsFile, now = new Date()) {
  const own = spent.filter((c) => day(c.at) === day(now.toISOString())), asked = {};
  for (const c of own) if (c.for === "question") asked[c.person] = (asked[c.person] ?? 0) + 1;
  const line = settingsFile && existsSync(settingsFile) ? /^\s+limits:\s*\{([^}]*)\}/m.exec(readFileSync(settingsFile, "utf8"))?.[1] ?? "" : "";
  const limit = (k) => { const m = new RegExp(`\\b${k}:\\s*([\\d.]+)`).exec(line); return m ? Number(m[1]) : null; };
  return { usd: sum(own, "usd"), usdLimit: limit("usdPerDay"), mostQuestions: Math.max(0, ...Object.values(asked)), questionsLimit: limit("questionsPerPersonPerDay") };
}

export function page(all, q, most = 100) {
  const n = (k, d) => { const v = q.get(k); return /^\d{1,6}$/.test(v ?? "") ? Number(v) : d; };
  const limit = Math.min(Math.max(n("limit", 25), 1), most), offset = n("offset", 0), total = all.length, at = (o) => `offset=${o}&limit=${limit}`;
  return { items: all.slice(offset, offset + limit), page: { offset, limit, total, next: offset + limit < total ? at(offset + limit) : null, prev: offset > 0 ? at(Math.max(0, offset - limit)) : null } };
}
export const between = (list, q) => list.filter((x) => (!q.get("from") || day(x.at) >= q.get("from")) && (!q.get("to") || day(x.at) <= q.get("to")));
