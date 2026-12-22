// Dates are always a range: from and to, both included. One day is a range too. "overRange" says what a figure does with it, on every measure
// and on every report section (the section's own value wins). build.mjs and live/build.mjs call addRanges; UIs can use applyRange as it is.
// Nothing here needs Node, so a page can import it. To refresh a catalogue that is already built: node add-ranges.mjs [catalogue.json]

export const rangeRules = {
  dates: { plain: "Added up over the chosen dates.", title: "{from} to {to}", filter: "time from..to" },
  "to-end": { plain: "The position at the end date: everything from the cycle's first day up to it.", title: "up to {to}", filter: "time from the first day of the cycle that holds the end date, up to the end date" },
  "end-day": { plain: "As it stood on the end date, such as stock in hand. Never added up over days.", title: "on {to}", filter: "time: the end date only" },
  cycle: { plain: "Known only for a whole cycle. Shows the cycle that holds the end date, or every cycle when the dates cover the whole campaign. Maps, the number of communities and splits by sync status always show one cycle.", title: "{cycle}, {cycleFrom} to {cycleTo}", filter: "cycle equals that cycle, no time; nothing when the dates cover the whole campaign, except for oneCycle queries" },
  none: { plain: "Not tied to dates. Shows the whole campaign.", title: "whole campaign", filter: "nothing" },
};
const next = (d) => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
const time = (from, to) => ({ from: `${from}T00:00:00Z`, to: `${next(to)}T00:00:00Z` });
/** The cycle that holds the end date, or the last one before it. */
export const periodOf = (periods, campaign, to) => { const mine = periods.filter((p) => p.campaign === campaign); return mine.filter((p) => p.from <= to).at(-1) ?? mine[0]; };
/** Do these dates cover every day of the campaign? Then figures added up by date or known only by cycle are asked with no dates, as Home does:
    all cycles, and also the few records dated outside the campaign days, such as households registered before it. */
export const isWhole = (periods, campaign, { from, to }) => { const mine = periods.filter((p) => p.campaign === campaign); return mine.length > 0 && from <= mine[0].from && to >= mine.at(-1).to; };
/** Always one cycle, also over the whole campaign: a map would draw each place once per cycle, communities would be counted once per cycle,
    and a distributor whose sync status changed would stand under two statuses. */
export const oneCycle = (q) => q.kind === "points" || q.measure === "places" || [q.dimension, q.by].includes("sync_status");
/** The query for a range. periods: the catalogue's own list. */
export function applyRange(query, overRange, { from, to }, periods, campaign) {
  if (!query?.kind || !overRange || overRange === "none") return query;
  const p = periodOf(periods, campaign, to); if (!p) return query;
  const end = to > p.to ? p.to : to < p.from ? p.from : to; // between two cycles: the last campaign day before it
  if ((overRange === "dates" || (overRange === "cycle" && !oneCycle(query))) && isWhole(periods, campaign, { from, to })) return query;
  if (overRange === "cycle") return { ...query, filters: [...(query.filters ?? []).filter((f) => f.dimension !== "cycle"), { dimension: "cycle", op: "eq", value: p.cycle }] };
  return { ...query, time: overRange === "dates" ? time(from, to) : overRange === "to-end" ? time(p.from, end) : time(end, end) };
}

const TO_END = /^(ward_|coverage_so_far|wards|silent_|reporting_|coverage_reporting|never_)|_so_far$|_whole$/, FIXED = /_cycle_\d$|^achievement_change$/, END_DAY = /^(closing_stock|facilities_out_of_stock)$/;
const EITHER = new Set(["target_achievement", "target", "target_gap", "age_coverage", "age_target"]); // hackathon data: against the whole cycle's target
/** Adds overRange to measures and sections, the default range to reports, and the lists rangeRules and periods. */
export function addRanges(cat, pack, periods) {
  const timed = (e) => !!pack.entities.get(e)?.hasTime, cyc = new Set(cat.entities.filter((e) => e.fields.some((f) => f.key === "cycle" && f.availability === "now")).map((e) => e.key));
  const idle = (e) => (cyc.has(e) ? "cycle" : "none"), live = cat.data === "hackathon";
  for (const m of cat.measures) m.overRange = FIXED.test(m.key) ? "none" : !timed(m.entity) ? idle(m.entity) : END_DAY.test(m.key) ? "end-day" : TO_END.test(m.key) || (live && EITHER.has(m.key)) ? "to-end" : "dates";
  const of = new Map(cat.measures.map((m) => [m.key, m]));
  for (const r of cat.reports) {
    let cycles = false;
    for (const s of r.sections) {
      const q = s.query; if (!q?.kind) { delete s.overRange; continue; }
      const e = q.entity ?? of.get(q.measure)?.entity, byCycle = [q.dimension, q.by].includes("cycle"); cycles ||= byCycle;
      const given = { day: "dates", "to date": "to-end", cycle: "cycle" }[s.replay], asOf = (q.filters ?? []).some((f) => /^(day_status|lga_day_status)$/.test(f.dimension)) || q.entity === "lga_days"; // a status belongs to one day
      s.overRange = s.over ?? (of.get(q.measure)?.overRange === "none" ? "none" : asOf ? "end-day" : q.kind === "series" && of.get(q.measure)?.overRange === "end-day" ? "dates" : byCycle ? (timed(e) ? "dates" : "none") : !timed(e) ? idle(e) : ["end-day", "to-end"].includes(of.get(q.measure)?.overRange) && !(s.replay === "day" && EITHER.has(q.measure)) ? of.get(q.measure).overRange : given ?? of.get(q.measure)?.overRange ?? "dates");
    }
    // A finished campaign's report opens on all of it, like Home. Other data packs open on the last cycle.
    r.range = r.when === "daily" ? "last 3 days" : cycles || !live ? "whole campaign" : "whole cycle";
    r.rangeDefault = Object.fromEntries([...new Set(periods.map((p) => p.campaign))].map((c) => { const mine = periods.filter((p) => p.campaign === c && r.campaignTypes.includes(p.campaignType)); if (!mine.length) return null; const p = mine.at(-1), back = new Date(Date.parse(p.to) - 2 * 864e5).toISOString().slice(0, 10); return [c, { from: r.range === "last 3 days" ? (back < p.from ? p.from : back) : r.range === "whole campaign" ? mine[0].from : p.from, to: p.to }]; }).filter(Boolean));
  }
  return Object.assign(cat, { rangeRules, periods });
}
/** Main days: at least a quarter of the cycle's busiest day, in one stretch. A cycle with no quiet days has no mop-up. days: [{ date, n }] */
export function split({ campaign, campaignType, cycle, days }) {
  const d = days.filter((x) => x.n > 0).sort((a, b) => a.date.localeCompare(b.date)), top = Math.max(...d.map((x) => x.n)), busy = d.filter((x) => x.n >= top / 4), from = d[0].date, to = d.at(-1).date, a = busy[0].date, z = busy.at(-1).date, day = (x, k) => new Date(Date.parse(x) + k * 864e5).toISOString().slice(0, 10);
  return { campaign, campaignType, cycle, from, to, main: { from: a, to: z }, ...(a > from ? { early: { from, to: day(a, -1) } } : {}), ...(z < to ? { mopUp: { from: day(z, 1), to } } : {}) };
}
/** Read from the data service: each campaign's cycles and their days. */
export async function readPeriods(base, now) {
  const ask = async (q) => { const r = await (await fetch(`${base}/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now, queries: { q } }) })).json(); const a = r.results?.q; if (!a?.ok) throw new Error(`periods: ${a?.error ?? r.error}`); return a.data.rows; };
  const out = [];
  for (const c of await ask({ kind: "breakdown", dimension: "campaign", by: "campaign_type", measure: "records", limit: 50 })) {
    const f = [{ dimension: "campaign", op: "eq", value: c.group }];
    for (const y of (await ask({ kind: "breakdown", dimension: "cycle", measure: "records", filters: f, limit: 50 })).filter((x) => x.group && x.group !== "Outside the campaign").sort((a, b) => a.group.localeCompare(b.group)))
      out.push(split({ campaign: c.group, campaignType: c.series, cycle: y.group, days: (await ask({ kind: "series", measure: "records", grain: "day", filters: [...f, { dimension: "cycle", op: "eq", value: y.group }], limit: 400 })).map((x) => ({ date: String(x.time ?? x.group ?? x.t).slice(0, 10), n: Number(x.value) })) }));
  }
  return out;
}
