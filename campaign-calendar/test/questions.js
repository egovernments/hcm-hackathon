// Questions with answers worked out by hand on the small calendar below.
//   npm test            runs each plan here through the engine, without AI
//   npm run questions   lets Claude read each question, and compares its answer with the same expectation (a paid call each)
import { findOverlaps } from "../lib/overlaps.js";
import { districtFinder } from "../lib/csv.js";

const HCM = "HCM", TRUST = "Child Health Trust", NET = "Malaria Relief Network";
const make = (id, category, org, districts, start, end, status = "planned") => ({ id, name: `Campaign ${id}`, category, org, districts, start, end, status, source: org === HCM ? "HCM" : "DHIS2", updated: 0 });
const campaigns = [
  make("a", "Polio", HCM, ["D1"], "2027-01-10", "2027-01-14", "confirmed"), make("b", "Deworming", TRUST, ["D1"], "2027-01-12", "2027-01-16"),
  make("c", "Vitamin A", TRUST, ["D1", "D2"], "2027-02-01", "2027-02-05"), make("d", "Bednet distribution", NET, ["D2"], "2027-02-03", "2027-02-20", "confirmed"),
  make("e", "Polio", HCM, ["D3"], "2027-03-01", "2027-03-05"), make("f", "Seasonal malaria chemoprevention", NET, ["D3"], "2027-03-04", "2027-03-10"),
  make("g", "Vitamin A", TRUST, ["D4"], "2027-03-15", "2027-03-19"), make("h", "Polio", HCM, ["D1"], "2027-04-10", "2027-04-14", "cancelled"),
  make("i", "Deworming", HCM, ["D1"], "2027-03-20", "2027-03-22"),
];
const districts = [["D1", "Ashwati", "North State"], ["D2", "Belur", "North State"], ["D3", "Sagara", "North State"], ["D4", "Kaveri", "South State"], ["D5", "Hampi", "South State"]].map(([code, name, state]) => ({ code, name, state }));
/** What Child Health Trust may see: its own result with numbers, another's shared lesson in words and without a name, and two missed places. */
const result = (x) => ({ org: null, percent: null, target: null, reached: null, cause: null, note: "", worked: "", tip: "", ...x });
const learned = {
  access: "shared", totals: { types: [{ key: "Polio", percent: 64, results: 5 }], districts: [{ key: "D2", percent: 70, results: 4 }], causes: [] },
  results: [
    result({ category: "Vitamin A", district: "D2", month: "2026-06", org: TRUST, percent: 61, target: 1000, reached: 610, level: "some", cause: "Transport", note: "No transport on two days", tip: "Arrange transport before the campaign starts." }),
    result({ category: "Polio", district: "D3", month: "2026-08", level: "many", cause: "Weather", worked: "Evening visits", tip: "Choose drier dates, or keep spare days." }),
    result({ category: "Deworming", district: "D1", month: "2026-05", org: TRUST, percent: 93, target: 500, reached: 465, level: "good" }),
  ],
  gaps: [
    { key: "k1", category: "Vitamin A", district: "D2", month: "2026-06", missed: "Hill villages", cause: "Transport", org: TRUST, mine: true, cover: { id: "c", name: "Campaign c", org: TRUST, start: "2027-02-01", end: "2027-02-05" } },
    { key: "k2", category: "Polio", district: "D3", month: "2026-08", missed: "Brick kiln settlements", cause: "Weather", org: null, mine: false, cover: null },
  ],
};
/** Campaign a moved once. */
const MOVED = { a: { moves: [{ from: ["2027-01-02", "2027-01-06"], to: ["2027-01-10", "2027-01-14"], on: "2026-12-20", reason: "Vaccines arrive late" }] } };
export const context = {
  moves: (c) => MOVED[c.id] ?? {},
  learned, alerts: [{ id: "e1", title: "Suspected cholera", districts: ["D1"], day: "2026-12-21", message: "Report cases today" }],
  campaigns, districts, orgs: [HCM, TRUST, NET], me: TRUST, today: "2026-12-22", windowDays: 7, shown: [], here: null, find: districtFinder(districts), nameOf: (code) => districts.find((d) => d.code === code).name,
  overlaps: findOverlaps(campaigns, 7).map((o) => ({ ...o, joint: [], talking: [], settled: false, waiting: false, decision: null })), // a+b combine, c+d clash, e+f clash
};

const count = (x) => ({ check: "count", measure: "campaigns", order: "most", ...x }), JAN = { start: "2027-01-01", end: "2027-01-31" }, FEB = { start: "2027-02-01", end: "2027-02-28" }, MAR = { start: "2027-03-01", end: "2027-03-31" };
const plan = (...checks) => ({ kind: "checks", checks }), add = (campaign, checks = []) => ({ kind: "add", campaign, checks });
/** rows: campaigns or pairs in the answers. says, not: words in the answers. free: clear dates. note: what it could not use. */
export const questions = [
  // one step
  ["What is coming to Ashwati?", plan({ check: "coming", district: "Ashwati" }), { rows: "a b c i" }],
  ["Which confirmed campaigns are there?", plan({ check: "coming", status: "confirmed" }), { rows: "a d" }],
  ["What do partners plan in February?", plan({ check: "coming", source: "partner", ...FEB }), { rows: "c d" }],
  ["Show my campaigns", plan({ check: "coming", organisation: "me" }), { rows: "b c g" }],
  ["Which campaigns were cancelled?", plan({ check: "coming", status: "cancelled" }), { rows: "h" }],
  ["What is planned in South State?", plan({ check: "coming", district: "South State" }), { rows: "g" }],
  ["Which chemoprevention campaigns are coming?", plan({ check: "coming", category: "chemoprevention" }), { rows: "f" }],
  ["Show polio and deworming campaigns", plan({ check: "coming", category: ["Polio", "Deworming"] }), { rows: "a b e i" }],
  ["Which campaigns last longer than 10 days?", plan({ check: "coming", min_days: 11 }), { rows: "d" }],
  ["Which campaigns are shorter than 5 days?", plan({ check: "coming", max_days: 4 }), { rows: "i" }],
  ["What is on in Belur or Kaveri?", plan({ check: "coming", district: ["Belur", "Kaveri"] }), { rows: "c d g" }],
  ["Is 10 to 14 January free in Ashwati for Vitamin A?", plan({ check: "dates", district: "Ashwati", category: "Vitamin A", start: "2027-01-10", end: "2027-01-14" }), { rows: "a b" }],
  ["When is Ashwati free for 5 days from 1 January?", plan({ check: "free", district: "Ashwati", days: 5, start: "2027-01-01" }), { free: "2027-02-13 2027-02-17" }],
  ["Which campaigns clash?", plan({ check: "overlaps", only: "clash" }), { rows: "c+d e+f" }],
  ["Which campaigns could be combined?", plan({ check: "overlaps", only: "combine" }), { rows: "a+b" }],
  // counting
  ["Which is the busiest district?", plan(count({ for_each: "district" })), { says: ["Ashwati has the most: 4 campaigns"] }],
  ["Which districts have no campaign at all?", plan(count({ for_each: "district", at_most: 0 })), { says: ["Hampi"], not: ["Kaveri"] }],
  ["Which districts have no polio campaign?", plan(count({ for_each: "district", category: "Polio", at_most: 0 })), { says: ["Belur", "Kaveri", "Hampi"], not: ["Ashwati", "Sagara"] }],
  ["Which districts have more than one campaign?", plan(count({ for_each: "district", at_least: 2 })), { says: ["Ashwati", "Belur", "Sagara"], not: ["Kaveri", "Hampi"] }],
  ["How many campaigns does each organisation have?", plan(count({ for_each: "organisation" })), { groups: { HCM: 3, [TRUST]: 3, [NET]: 2 } }],
  ["Which month has the most campaigns?", plan(count({ for_each: "month" })), { says: ["March 2027 has the most: 4 campaigns"] }],
  ["How many clashes does each organisation have?", plan(count({ for_each: "organisation", measure: "clashes" })), { groups: { [NET]: 2, HCM: 1, [TRUST]: 1 } }],
  ["Compare HCM and partner campaigns by number", plan(count({ for_each: "source" })), { groups: { Partners: 5, HCM: 3 } }],
  ["How many campaigns are there of each type in March?", plan(count({ for_each: "type", ...MAR })), { groups: { Polio: 1, "Vitamin A": 1, Deworming: 1, "Seasonal malaria chemoprevention": 1 } }],
  // adding up days
  ["How many campaign days are there in total in March?", plan({ check: "calc", calc: "total_days", ...MAR }), { says: ["20 days, over 4 campaigns"] }],
  ["On how many days in March is at least one campaign running?", plan({ check: "calc", calc: "busy_days", ...MAR }), { says: ["18 days with at least one campaign"] }],
  ["How long is a campaign on average?", plan({ check: "calc", calc: "average_days" }), { says: ["6.6 days on average, over 8 campaigns"] }],
  ["What is the average length of polio campaigns?", plan({ check: "calc", calc: "average_days", category: "Polio" }), { says: ["5 days on average, over 2 campaigns"] }],
  ["What is the longest gap between campaigns in Ashwati?", plan({ check: "calc", calc: "longest_gap", district: "Ashwati" }), { says: ["42 days, 6 Feb 2027 to 19 Mar 2027"] }],
  ["What is the longest stretch in February without any campaign?", plan({ check: "calc", calc: "longest_gap", ...FEB }), { says: ["8 days, 21 Feb 2027 to 28 Feb 2027"] }],
  ["Which district has the most campaign days?", plan({ check: "calc", calc: "total_days", for_each: "district", order: "most" }), { says: ["Belur: 23 days"] }],
  // by name, and in order
  ["When is Campaign g?", plan({ check: "coming", name: "Campaign g" }), { rows: "g" }],
  ["Which campaign is the longest?", plan({ check: "coming", sort: "days", order: "most", take: 1 }), { rows: "d", says: ["18 days"] }],
  ["Which campaign starts next?", plan({ check: "coming", sort: "start", order: "fewest", take: 1 }), { rows: "a" }],
  // earlier campaigns, missed places and emergencies
  ["What went wrong with vitamin A in Belur last time?", plan({ check: "results", district: "Belur", category: "Vitamin A" }), { rows: "", says: ["1 result"], cells: ["61% reached", "Arrange transport"], not: ["Brick"] }],
  ["What can we learn from earlier polio campaigns?", plan({ check: "results", category: "Polio" }), { rows: "", cells: ["many", "Evening visits", "Another organisation"] }],
  ["Which places were missed in earlier campaigns?", plan({ check: "missed" }), { rows: "", says: ["2 places"], cells: ["Hill villages", "Campaign c", "Brick kiln settlements", "Nobody yet"] }],
  ["Which missed places does nobody plan to cover yet?", plan({ check: "missed", open: true }), { rows: "", says: ["1 place"], cells: ["Brick kiln settlements"] }],
  ["What is coming to the districts where places were missed?", plan({ check: "missed" }, { check: "coming", use: [1] }), { rows: "c d e f" }],
  ["Is there an emergency in Ashwati?", plan({ check: "emergencies", district: "Ashwati" }), { rows: "a b c", says: ["Suspected cholera in Ashwati, since 21 Dec 2026"] }],
  ["Are there any emergency alerts in Kaveri?", plan({ check: "emergencies", district: "Kaveri" }), { rows: "", says: ["no open emergency alert"] }],
  ["Which campaigns are really running now?", plan({ check: "coming", progress: "running" }), { rows: "", says: ["No campaigns found", "running now"] }],
  ["How do I send an emergency alert?", { kind: "help", topic: "emergency" }, { kind: "help", topic: "emergency" }],
  ["How do I add the results of my campaign?", { kind: "help", topic: "results" }, { kind: "help", topic: "results" }],
  // about the calendar
  ["What does clash mean here?", { kind: "help", topic: "clash" }, { kind: "help", topic: "clash" }],
  ["What can you do?", { kind: "help", topic: "abilities" }, { kind: "help", topic: "abilities" }],
  ["What is today's date?", { kind: "help", topic: "today" }, { kind: "help", topic: "today" }],
  // both sides of an overlap
  ["Which clashes are between HCM and Malaria Relief Network?", plan({ check: "overlaps", only: "clash", organisation: "HCM", with_organisation: NET }), { rows: "e+f" }],
  ["Do any polio campaigns overlap with deworming?", plan({ check: "overlaps", category: "Polio", with_category: "Deworming" }), { rows: "a+b" }],
  ["Which clashes between Child Health Trust and HCM are there?", plan({ check: "overlaps", only: "clash", organisation: TRUST, with_organisation: "HCM" }), { rows: "" }],
  ["How can the clashes in Sagara be settled?", plan({ check: "fix", district: "Sagara" }), { rows: "e+f", says: ["1 of 1 open clash"] }],
  ["Which clashes between HCM and Malaria Relief Network can be fixed by moving one campaign?", plan({ check: "fix", organisation: "HCM", with_organisation: NET }), { rows: "e+f" }],
  ["Which organisations have no vitamin A campaign?", plan(count({ for_each: "organisation", category: "Vitamin A", at_most: 0 })), { says: ["HCM", NET], not: [TRUST] }],
  ["Which HCM campaigns clash with partner campaigns?", plan({ check: "overlaps", only: "clash", source: "hcm", with_source: "partner" }), { rows: "e+f" }],
  // one step uses another
  ["When is the busiest district free next?", plan(count({ for_each: "district", take: 1 }), { check: "free", use: [1] }), { free: "2026-12-23 2026-12-27" }],
  ["When is the busiest district free for 5 days from 1 January 2027?", plan(count({ for_each: "district", take: 1 }), { check: "free", use: [1], days: 5, start: "2027-01-01" }), { free: "2027-02-13 2027-02-17" }],
  ["What is coming in the busiest district?", plan(count({ for_each: "district", take: 1 }), { check: "coming", use: [1] }), { rows: "a b c i" }],
  ["What is on in the busiest month?", plan(count({ for_each: "month", take: 1 }), { check: "coming", use: [1] }), { rows: "e f g i" }],
  ["Show the clashes of the organisation with the most clashes", plan(count({ for_each: "organisation", measure: "clashes", take: 1 }), { check: "overlaps", only: "clash", use: [1] }), { rows: "c+d e+f" }],
  ["Which campaigns are in districts that have a polio campaign?", plan(count({ for_each: "district", category: "Polio", at_least: 1 }), { check: "coming", use: [1] }), { rows: "a b c e f i" }],
  ["Which North State district has the fewest campaigns from now on, and what does that district have in February?", plan(count({ for_each: "district", district: "North State", order: "fewest", take: 1 }), { check: "coming", use: [1], ...FEB }), { rows: "c d" }],
  // both, either, but not
  ["Which districts have polio but no vitamin A?", plan(count({ for_each: "district", category: "Polio", at_least: 1 }), count({ for_each: "district", category: "Vitamin A", at_least: 1 }), { check: "sets", op: "but_not", a: 1, b: 2 }), { says: ["Sagara"], not: ["Ashwati", "Belur", "Kaveri"] }],
  ["Which districts have both polio and vitamin A?", plan(count({ for_each: "district", category: "Polio", at_least: 1 }), count({ for_each: "district", category: "Vitamin A", at_least: 1 }), { check: "sets", op: "both", a: 1, b: 2 }), { says: ["Ashwati"], not: ["Sagara", "Belur", "Kaveri"] }],
  ["Which organisations work in January but not in March?", plan(count({ for_each: "organisation", at_least: 1, ...JAN }), count({ for_each: "organisation", at_least: 1, ...MAR }), { check: "sets", op: "but_not", a: 1, b: 2 }), { rows: "", says: ["No organisation fits"] }],
  ["Which campaigns run in both Ashwati and Belur?", plan({ check: "coming", district: "Ashwati" }, { check: "coming", district: "Belur" }, { check: "sets", op: "both", a: 1, b: 2 }), { rows: "c" }],
  ["When are Belur and Sagara both free for a week in March?", plan({ check: "free", district: ["Belur", "Sagara"], days: 7, ...MAR }), { free: "2027-03-18 2027-03-24" }],
  ["What is coming in districts that have polio but no vitamin A?", plan(count({ for_each: "district", category: "Polio", at_least: 1 }), count({ for_each: "district", category: "Vitamin A", at_least: 1 }), { check: "sets", op: "but_not", a: 1, b: 2 }, { check: "coming", use: [3] }), { rows: "e f" }],
  // several answers
  ["Compare what is coming in Belur and in Kaveri", plan({ check: "coming", district: "Belur" }, { check: "coming", district: "Kaveri" }), { rows: "c d g" }],
  ["What is on in January and what clashes in February?", plan({ check: "coming", ...JAN }, { check: "overlaps", only: "clash", ...FEB }), { rows: "a b c+d" }],
  // adding
  ["Add a polio campaign in the quietest district", add({ category: "Polio" }, [count({ for_each: "district", order: "fewest", take: 1 })]), { draft: { category: "Polio", districts: ["D5"] } }],
  ["Create deworming in Kaveri from 1 to 3 June 2027 called Summer round", add({ category: "Deworming", districts: ["Kaveri"], start: "2027-06-01", end: "2027-06-03", name: "Summer round" }), { draft: { category: "Deworming", districts: ["D4"], start: "2027-06-01", end: "2027-06-03", name: "Summer round" } }],
  // what it cannot do
  ["Is Kaveri free from 1 to 5 June 2027 for polio, avoiding school exams?", { ...plan({ check: "dates", district: "Kaveri", category: "Polio", start: "2027-06-01", end: "2027-06-05" }), unused: ["avoiding school exams"] }, { free: "2027-06-01 2027-06-05", note: "school exams" }],
  ["How much money was spent in Belur?", { kind: "unsupported" }, { kind: "unsupported" }],
  ["Cancel the polio campaign in Sagara", { kind: "read_only" }, { kind: "read_only" }],
  ["Who won the cricket world cup?", { kind: "unrelated" }, { kind: "unrelated" }],
];

/** Questions for a query. `sql` is one right way to ask it, and `cells` must be in the table, `not` must not. */
export const searches = [
  ["Which weekday do most campaigns start on?", "SELECT weekday, count(*) AS campaigns FROM campaigns c JOIN calendar_days d ON d.day = c.start_date WHERE status <> 'cancelled' GROUP BY 1 ORDER BY 2 DESC LIMIT 1", { cells: ["Monday"] }],
  ["Which campaign types run in only one district?", "SELECT type FROM campaigns JOIN campaign_districts USING (campaign_id) WHERE status <> 'cancelled' GROUP BY type HAVING count(DISTINCT district) = 1", { cells: ["Deworming", "Bednet distribution", "Seasonal malaria chemoprevention"], not: ["Polio", "Vitamin A"] }],
  ["Which campaigns start on a Monday?", "SELECT c.campaign_id, name FROM campaigns c JOIN calendar_days d ON d.day = c.start_date WHERE weekday = 'Monday' AND status <> 'cancelled'", { cells: ["Campaign c", "Campaign e", "Campaign g"], not: ["Campaign a", "Campaign b", "Campaign d", "Campaign f", "Campaign h", "Campaign i"] }],
  ["Which campaign covers the most districts?", "SELECT campaign_id, name, count(*) AS districts FROM campaigns JOIN campaign_districts USING (campaign_id) WHERE status <> 'cancelled' GROUP BY 1 ORDER BY 3 DESC LIMIT 1", { cells: ["Campaign c"], not: ["Campaign a", "Campaign d"] }],
  ["Which organisation works in more than one state?", "SELECT organisation FROM campaigns JOIN campaign_districts USING (campaign_id) WHERE status <> 'cancelled' GROUP BY 1 HAVING count(DISTINCT state) > 1", { cells: [TRUST], not: [HCM, NET] }],
  ["How many people did our earlier campaigns reach in total?", "SELECT sum(people_reached) AS people_reached FROM past_results WHERE is_mine = 1", { cells: ["1075"] }],
  ["Which campaigns changed their dates, and why?", "SELECT campaign_id, name, reason FROM date_changes JOIN campaigns USING (campaign_id)", { cells: ["Campaign a", "Vaccines arrive late"], not: ["Campaign c"] }],
  ["What percentage of the campaigns is confirmed?", "SELECT round(100.0 * sum(status = 'confirmed') / count(*), 1) AS percent FROM campaigns WHERE status <> 'cancelled'", { cells: ["25"] }],
];
/** What is wrong with the table of a special search, or null. */
export const tableProblem = (reply, want) => {
  const table = reply.answers[0]?.table, cells = (table?.rows || []).flatMap((r) => r.cells.map(String)).join(" | ");
  if (!table) return `no table: ${reply.text} ${reply.answers[0]?.text || ""}`;
  return want.cells.every((x) => cells.includes(x)) && !want.not?.some((x) => cells.includes(x)) ? null : `cells ${cells}`;
};

/** What is wrong with a reply, or null. */
export const problem = (reply, want) => {
  const answers = reply.answers.map((x) => `${x.title}. ${x.text}`).join(" "), last = reply.answers.at(-1);
  const rows = [...new Set(reply.answers.flatMap((x) => x.rows).map((r) => r.ids.toSorted().join("+")))].sort().join(" ");
  const groups = Object.fromEntries((last?.groups || []).map((g) => [g.label, g.count])), dates = last?.free && `${last.free.start} ${last.free.end}`;
  if (want.kind) return reply.form.kind === want.kind && (!want.topic || reply.form.topic === want.topic) ? null : `kind ${JSON.stringify(reply.form)}`;
  if (want.draft) return Object.entries(want.draft).every(([k, v]) => JSON.stringify(reply.form.draft?.[k]) === JSON.stringify(v)) ? null : `draft ${JSON.stringify(reply.form)}`;
  if (reply.form.kind !== "checks") return `kind ${JSON.stringify(reply.form)}`;
  if (want.rows !== undefined && rows !== want.rows) return `rows ${rows}`;
  if (want.free && dates !== want.free) return `free ${dates}`;
  if (want.says?.some((s) => !answers.includes(s)) || want.not?.some((s) => answers.includes(s))) return `says ${answers}`;
  const cells = reply.answers.flatMap((x) => x.table?.rows || []).flatMap((r) => r.cells).concat(reply.answers.flatMap((x) => x.cards || []).flatMap((c) => [c.title, c.about, c.level, ...c.lines.flat()])).join(" | ");
  if (want.cells?.some((s) => !cells.includes(s)) || (want.cells && want.not?.some((s) => cells.includes(s)))) return `cells ${cells}`;
  if (want.groups && (Object.keys(groups).length !== Object.keys(want.groups).length || Object.entries(want.groups).some(([k, v]) => groups[k] !== v))) return `groups ${JSON.stringify(groups)}`;
  return want.note && !reply.note?.includes(want.note) ? `note ${reply.note}` : null;
};
