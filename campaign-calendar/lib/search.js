// The last resort of "Ask the calendar": a question that no block in plan.js can answer. Claude writes one query,
// and it runs on a small copy that holds only what the person asking can see in the calendar, with overlaps already worked out by our rules.
// The copy lives in a separate process without our settings or files, which is stopped after a few seconds.
import { execFile } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { given, tidy } from "./ask-add.js";
import { daysBetween } from "./dates.js";
import { gapBetween } from "./overlaps.js";
import { kindOf, progressOf, unclear } from "./plan.js";
import { REASONS } from "./replies.js";

export const MAX_TRIES = 3, MAX_ROWS = 50, MAX_SQL = 4000;
const MAX_WAIT = 40000, SECONDS = 3, MAX_RUNNING = 4, CHILD = fileURLToPath(new URL("./search-child.js", import.meta.url));

/** The copy. Claude is told these tables, and lib/search-child.js adds one row for each day. */
export const TABLES = {
  today: ["day"],
  districts: ["district", "state"],
  campaigns: ["campaign_id", "name", "type", "organisation", "is_mine", "planned_in", "status", "progress", "start_date", "end_date", "days", "added_on", "last_changed_on", "people_to_reach", "households_to_reach"],
  campaign_districts: ["campaign_id", "district", "state"],
  overlaps: ["overlap_id", "kind", "campaign_a", "campaign_b", "start_date", "end_date", "days_apart", "decision", "decided_by", "is_settled"],
  overlap_districts: ["overlap_id", "district", "state"],
  joint_rounds: ["round_id", "status", "led_by", "start_date", "end_date", "reply_by"],
  joint_round_campaigns: ["round_id", "campaign_id", "answer"],
  joint_round_districts: ["round_id", "district"],
  objections: ["campaign_id", "district", "reason", "note", "is_answered", "answer"],
  past_results: ["type", "district", "state", "month", "organisation", "is_mine", "people_planned", "people_reached", "percent_reached", "how_it_went", "difficulty", "note", "what_worked"],
  missed_places: ["type", "district", "state", "month", "who_was_missed", "organisation", "is_mine", "difficulty", "covered_by_campaign"],
  date_changes: ["campaign_id", "old_start", "old_end", "new_start", "new_end", "days_later", "changed_on", "reason"],
  emergency_alerts: ["title", "since", "shown_until", "district", "state"],
};
export const DAY_TABLES = { campaign_days: ["campaign_id", "day", "month", "week_starting", "weekday"], calendar_days: ["day", "month", "week_starting", "weekday"] };

export const copyFor = ({ campaigns, districts, overlaps, rounds = [], replies = [], added = new Map(), learned = { results: [], gaps: [] }, alerts = [], moves = () => ({}), today, me, nameOf, orgName = () => null }) => {
  const state = new Map(districts.map((d) => [d.code, d.state || null])), dayOf = (at) => (at ? new Date(at).toISOString().slice(0, 10) : null);
  // Two districts can share a name, and must not be counted as one
  const same = Map.groupBy(districts, (d) => d.name), place = (code) => { const name = nameOf(code); return same.get(name)?.length > 1 ? `${name} (${state.get(code)})` : name; };
  const reach = (c, kind) => { const all = Object.values(c.targets || {}).map((t) => t[kind]).filter(Number.isFinite); return all.length ? all.reduce((a, b) => a + b, 0) : null; };
  const keyOf = (o) => [o.a.id, o.b.id].sort().join("|"), yes = (v) => (v ? 1 : 0);
  return {
    today: [[today]],
    districts: districts.map((d) => [place(d.code), d.state || null]),
    campaigns: campaigns.map((c) => [c.id, c.name, c.category, c.org, yes(me && c.org === me), c.source === "HCM" ? "HCM" : "partner", c.status, { running: "running", not_confirmed: "start not confirmed" }[progressOf(c, today)] || null, c.start, c.end, Math.round((Date.parse(c.end) - Date.parse(c.start)) / 86400000) + 1, dayOf(added.get(c.id)), dayOf(c.updated), reach(c, "INDIVIDUAL"), reach(c, "HOUSEHOLD")]),
    campaign_districts: campaigns.flatMap((c) => c.districts.map((d) => [c.id, place(d), state.get(d) ?? null])),
    overlaps: overlaps.map((o) => [keyOf(o), kindOf(o), o.a.id, o.b.id, o.start, o.end, gapBetween(o.a, o.b), { clash: "needs a date change", dismissed: "no problem", combine: "run together" }[o.decision] || null, o.decidedBy || null, yes(o.settled)]),
    overlap_districts: overlaps.flatMap((o) => o.districts.map((d) => [keyOf(o), place(d), state.get(d) ?? null])),
    joint_rounds: rounds.map((r) => [r.id, r.status, orgName(r.lead) ?? null, r.start, r.end, r.replyBy ?? null]),
    joint_round_campaigns: rounds.flatMap((r) => r.members.map((m) => [r.id, m.campaignId, m.answer])),
    joint_round_districts: rounds.flatMap((r) => r.districts.map((d) => [r.id, place(d)])),
    objections: replies.map((r) => [r.campaign.id, place(r.district), REASONS[r.reason] || r.reason, r.note || null, yes(r.answer), r.answer || null]),
    past_results: learned.results.map((r) => [r.category, place(r.district), state.get(r.district) ?? null, r.month, r.org, yes(me && r.org === me), r.target, r.reached, r.percent, { good: "went well", some: "some people missed", many: "many people missed" }[r.level], r.cause, r.note || null, r.worked || null]),
    missed_places: learned.gaps.map((g) => [g.category, place(g.district), state.get(g.district) ?? null, g.month, g.missed, g.org, yes(me && g.org === me), g.cause, g.cover?.id ?? null]),
    date_changes: campaigns.flatMap((c) => (moves(c).moves ?? []).map((m) => [c.id, ...m.from, ...m.to, daysBetween(m.from[0], m.to[0]), m.on, m.reason || null])),
    emergency_alerts: alerts.flatMap((e) => e.districts.map((d) => [e.title, e.day, e.until ?? null, place(d), state.get(d) ?? null])),
  };
};

let running = 0;
/** Runs one query. Returns {columns, rows, more} or {error}; an error never holds data from the calendar. */
export const runQuery = (sql, tables) => new Promise((done) => {
  if (running >= MAX_RUNNING) return done({ error: "busy", busy: true });
  running++;
  // No environment: the process cannot see keys, passwords or where the calendar's database is
  const child = execFile(process.execPath, ["--no-warnings", "--max-old-space-size=128", CHILD], { env: {}, timeout: SECONDS * 1000, killSignal: "SIGKILL", maxBuffer: 2_000_000 }, (failed, out) => {
    running--;
    if (failed) return done({ error: failed.killed ? "The query took too long" : "The query could not be run" });
    try { done(JSON.parse(out)); } catch { done({ error: "The query could not be run" }); }
  });
  child.stdin.on("error", () => {}); // it stopped before reading everything
  child.stdin.end(JSON.stringify({ sql, tables, columns: TABLES, maxRows: MAX_ROWS }));
});

// A browser keeps the conversation, so a query comes back from outside. Only one that this server made is run again.
const secret = randomBytes(32), sign = (sql, meaning) => createHmac("sha256", secret).update(JSON.stringify([sql, meaning])).digest("hex");
const isOurs = ({ sql, meaning, proof }) => { const mine = Buffer.from(sign(sql, meaning)), theirs = Buffer.from(String(proof)); return mine.length === theirs.length && timingSafeEqual(mine, theirs); };
export const readSearch = (form) => ({ kind: "search", ...(typeof form.sql === "string" && form.sql.length <= MAX_SQL && typeof form.meaning === "string" && isOurs(form) ? { sql: form.sql, meaning: form.meaning, proof: form.proof } : {}) });

/**
 * The loop: Claude writes a query, and is told only that it failed or found nothing, never what was found.
 * Returns {form, found}. `write` returns {possible: "yes" | "no" | "sign_in", sql, meaning}.
 */
export const search = async ({ write, tables, ...asked }) => {
  const tries = [], began = Date.now();
  let empty = null;
  for (let n = 0; n < MAX_TRIES && Date.now() - began < MAX_WAIT; n++) {
    const { possible, sql, meaning } = await write({ ...asked, tries });
    if (possible === "sign_in") return { form: unclear("sign_in") };
    if (possible !== "yes" || typeof sql !== "string" || !sql.trim() || sql.length > MAX_SQL) break;
    const said = tidy(meaning, 300), form = { kind: "search", sql, meaning: said, proof: sign(sql, said) };
    if (empty?.form.sql === sql) break;
    const found = await runQuery(sql, tables);
    if (found.busy) return { form: { kind: "search" }, found };
    if (found.error) { tries.push({ sql, problem: tidy(found.error, 300) }); continue; }
    if (found.rows.length || empty) return { form, found }; // nothing twice: that is the answer
    empty = { form, found };
    tries.push({ sql, problem: "It found nothing. If that can be right, send the same query again. Otherwise correct it, for example how a name is matched." });
  }
  return empty || { form: { kind: tries.length ? "search" : "unsupported" }, found: { error: "no query worked" } };
};

/** Shows what a query found. The words of the title are Claude's, so it is marked as a special search. */
export const replyToSearch = (form, result) => {
  if (result?.busy) return { form, text: "Many questions are being answered just now. Try again in a minute.", answers: [], next: [] };
  if (!result) return { form, text: "Ask this question again to see its answer.", answers: [], next: [] };
  if (result.error) return { form, text: "I could not work that out just now. Try again, or put it another way.", answers: [], next: [] };
  const { columns, rows, more } = result, id = columns.indexOf("campaign_id"), shown = columns.map((_, i) => i).filter((i) => i !== id);
  const table = rows.length ? { columns: shown.map((i) => columns[i].replaceAll("_", " ")), rows: rows.map((r) => given({ id: id < 0 ? null : r[id], cells: shown.map((i) => r[i]) })) } : null;
  return { form, text: "", answers: [{ title: form.meaning, text: !rows.length ? "Nothing found." : more ? `The first ${rows.length} are shown.` : "", rows: [], ...(table ? { table } : {}) }], next: [], special: true };
};
