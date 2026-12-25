// The questions behind <drill-down> (drill.js), and what their answers mean. Runs on a server, asks nothing by itself: the caller
// gives `ask(queries)`, which asks the data service AS THE PERSON READING, so that service limits every answer.
// Only fixed steps: from a place to the places in it, to its days, or its facilities day by day. No other list can be reached from here.
export const LEVELS = ["state", "lga", "ward", "facility"], VIEWS = ["places", "days", "rows"];
export const KINDS = {
  SMC: { target: "target", done: "treated_in_coverage", share: "target_achievement", unseen: "target_without_records", outside: "treated_without_target", word: "treated", unit: "treatments" },
  ITN: { target: "target_nets", done: "nets_in_coverage", share: "net_coverage", unseen: "target_nets_without_records", outside: "nets_without_target", word: "given out", unit: "nets" },
};
/** Most rows the data service gives for one question: a dozen facilities, each with its days. */
const TOGETHER = 12, MOST_FACILITIES = 120;
export class NotThis extends Error { constructor(status, message) { super(message); this.status = status; } }

/** A step as it came from a browser, or a refusal. `at` names the place from the state down; nothing else in it is used. */
export function readStep(given) {
  const view = given?.view ?? "places", at = given?.at ?? [];
  if (!VIEWS.includes(view)) throw new NotThis(400, "There is no such step.");
  if (!Array.isArray(at) || at.length > LEVELS.length || at.some((x) => typeof x !== "string" || !x.trim() || x.length > 200)) throw new NotThis(400, "There is no such place.");
  return { view, at };
}
/** A level with one place in it says nothing new. `inside(at)` gives the names one level down; the answer is where a choice begins. */
export async function skipSingle(at, inside) {
  let here = [...at], l = here.length < LEVELS.length ? await inside(here) : [];
  while (l.length === 1 && here.length < LEVELS.length) { here = [...here, l[0]]; l = here.length < LEVELS.length ? await inside(here) : []; }
  return { at: here, inside: l };
}

const got = (r, what) => { if (!r?.ok) throw new NotThis(r?.kind === "refused" ? 403 : 502, r?.kind === "refused" ? "These figures are not open to you at this level." : `The ${what} could not be read. Try again in a minute.`); return r.data; };
/** One line of any level. No visit records is never 0%: the share stays empty and `none` says why. */
function line(K, r) {
  const v = { [r.measure ?? K.target]: r.value, ...r.values }, target = v[K.target] ?? null, done = v[K.done] ?? null, records = v.records ?? null;
  const none = !records ? "records" : !target ? "target" : "";
  return { target, done, records, share: none || done === null ? null : done / target, short: target === null || done === null ? null : target - done, none };
}
const sum = (l, k) => l.reduce((a, x) => a + (x[k] ?? 0), 0), same = (a, b) => Math.abs((a ?? 0) - (b ?? 0)) < .5;

/** One step, answered. `about`: { campaign, type, filters?, time? }, taken from the report by the server, never from the browser. */
export async function drill(ask, step, about) {
  const K = KINDS[about.type], { view, at: wanted } = readStep(step); if (!K) throw new NotThis(404, "This kind of campaign has no target to look into.");
  const filters = (at) => [{ dimension: "campaign", op: "eq", value: about.campaign }, ...(about.filters ?? []), ...at.map((value, i) => ({ dimension: LEVELS[i], op: "eq", value }))];
  const q = (kind, at, more = {}) => ({ kind, measure: K.target, measures: [K.done, K.share, "records"], filters: filters(at), ...(about.time ? { time: about.time } : {}), ...more });
  const lines = (r, what) => got(r, what).rows.map((x) => ({ name: x.group, ...line(K, x) }));
  let found = [];
  const places = async (at) => { const r = await ask({ in: q("breakdown", at, { dimension: LEVELS[at.length], limit: 500 }) }); found = lines(r.in, "places").filter((x) => x.name); return found.map((x) => x.name); };
  const { at } = view === "places" ? await skipSingle(wanted, places) : { at: wanted };
  const total = q("value", at, { measures: [K.done, K.share, "records", K.unseen] }), other = { ...q("value", at), measure: K.outside, measures: [] }, days = view === "days" || (view === "places" && at.length === LEVELS.length);
  const a = await ask({ total, other, ...(days ? { days: q("series", at, { grain: "day" }) } : {}) }), top = got(a.total, "total").rows[0];
  if (!top || (top.value === null && !top.values?.records && !a.other?.data?.rows?.[0]?.value)) throw new NotThis(404, "There is nothing here that is open to you.");
  const figure = { ...line(K, top), unseen: top.values?.[K.unseen] ?? 0, outside: (a.other?.ok && a.other.data.rows[0]?.value) || 0 };
  let list = days ? lines(a.days, "days").map((x) => ({ ...x, day: String(x.name).slice(0, 10) })).sort((x, y) => x.day < y.day ? -1 : 1) : found, kind = days ? "day" : LEVELS[at.length];
  if (view === "rows") { list = await facilityDays(ask, at, q, lines, K); kind = "facility day"; }
  // Some campaigns plan one number for the whole time. Then no day has a target, and only what was done can be added up.
  const whole = kind.endsWith("day") && figure.target > 0 && list.every((x) => x.target === null);
  const adds = (whole || same(sum(list, "target"), figure.target)) && same(sum(list, "done"), figure.done) && same(sum(list, "records"), figure.records);
  // A cut list would look complete. The rows are the proof of the figure, so without the right sum they are not shown.
  if (view === "rows" && !adds) throw new NotThis(502, "The rows could not be read completely, so they are not shown. Try again in a minute.");
  return { view: days ? "days" : view, at, kind, figure, list, sum: { target: sum(list, "target"), done: sum(list, "done") }, adds, ...(whole ? { whole } : {}), words: { done: K.word, unit: K.unit },
    source: { table: "performance", fields: [K.done, K.target, "records"], filters: total.filters.map((f) => ({ dimension: f.dimension, value: f.value })), ...(about.time ? { time: about.time } : {}) } };
}
/** Facility and day, and never anything smaller. */
async function facilityDays(ask, at, q, lines, K) {
  let names = at.length === LEVELS.length ? [at.at(-1)] : lines((await ask({ f: q("breakdown", at, { dimension: "facility", limit: 500 }) })).f, "facilities").map((x) => x.name).filter(Boolean);
  if (names.length > MOST_FACILITIES) throw new NotThis(400, `There are ${names.length} health facilities here. Choose a smaller place first.`);
  names = names.sort((a, b) => a.localeCompare(b, "en")); const out = [];
  for (let i = 0; i < names.length; i += TOGETHER) {
    const some = names.slice(i, i + TOGETHER), base = q("series", at, { grain: "day", by: "facility", limit: 1000 }), r = await ask({ rows: { ...base, filters: [...base.filters.filter((f) => f.dimension !== "facility"), { dimension: "facility", op: "in", value: some }] } });
    out.push(...got(r.rows, "rows").rows.map((x) => ({ name: x.series, day: String(x.group).slice(0, 10), ...line(K, x) })));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "en") || (a.day < b.day ? -1 : 1));
}
