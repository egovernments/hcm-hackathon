// Where the figures come from, and the rows behind them.
import { catalogue, dated, No, pickedRange } from "./dates.mjs";
import { explain, question, sent } from "./explain.mjs";
import { asPrinted } from "./places.mjs";
import { basis, hasRows, NotThis, placeOf, rowsBehind } from "./rows.mjs";
import { body, call, rights, SELF, share } from "./base.mjs";
import { oneValue } from "../onevalue.mjs";

// ---- where the figures come from
/** The figures for the calculations are asked as the person, through the reports app, so nobody sees more here than in the report itself. */
export async function explained(req) {
  const b = await body(req), { me } = await share(req, "/me"); if (!Array.isArray(b.spec?.sections)) throw new No(422, "EMPTY", "There is nothing to explain yet."); const spec = dated(b.spec, b.spec.audience === "partner" ? null : pickedRange(b.dates)), closed = b.spec.audience === "partner" || rights(me).partnerOnly /* a partner version shows a share, perhaps not the counts behind it */, l = closed ? spec.sections : await asPrinted({ ...spec, sections: await counted(spec, req) }, (q) => figures(req, q)), ask = closed ? [] : l.map((s) => [s.id, question(s)]).filter(([, q]) => q), got = {};
  const asking = closed ? {} : narrowed(req, { ...spec, sections: l }, me); // beside the figures, so nobody waits longer for it
  (await figures(req, ask.map(([, q]) => q))).forEach((a, i) => { got[ask[i][0]] = a; }); // without figures there are still the formula and the sources
  const asked = await asking;
  return { at: closed ? null : placeOf(me), parts: l.map((s) => ({ ...explain(s, { cat: catalogue(), spec, answer: got[s.id], upTo: null }), ...(asked[s.id] && { asked: asked[s.id] }), rows: !closed && hasRows(catalogue()) && !!basis(s, spec, me) })) };
}
/** The parts with the count the file shows beside a target, so that what is explained and opened here is the figure that is printed. The report's own parts only: the card the file adds has no place in the list here. */
async function counted(spec, req) {
  const cat = catalogue(), names = new Map(cat.measures.map((m) => [m.key, m.label])), own = spec.filters ?? [], is = (f) => f.dimension === "campaign", all = own.some(is) ? own : [...own, ...spec.sections.flatMap((s) => s.query?.filters ?? []).filter(is).slice(0, 1)];
  const ask = async (measure) => { const [a] = await figures(req, [{ kind: "value", measure, filters: all }]); return a?.ok ? a.rows[0]?.[a.columns.findIndex((c) => c.key === measure)] ?? 0 : null; }; // refused: this person isn't given the two halves, and keeps the count as it is
  return (await oneValue(spec.sections, { has: new Set(names.keys()), label: (k) => names.get(k) ?? k, partner: false, ask })).filter((s) => !s.added);
}
/** The question of each part, by its id, as the sharing service narrows it for this person. A part they may not have is missing there, so it is here. Never for partners; without an answer within 5 seconds there is none, and the rest is shown all the same. */
async function narrowed(req, spec, me) {
  let timer; const late = new Promise((_, no) => { timer = setTimeout(no, 5000, new Error("late")); });
  try { const { spec: s } = await Promise.race([share(req, "/scope", { method: "POST", body: { spec } }), late]); return Object.fromEntries(s.sections.filter((x) => x.id).map((x) => [x.id, sent(x.query, { cat: catalogue(), area: me.area?.code })])); } catch { return {}; } finally { clearTimeout(timer); }
}
/** The answers to these questions, asked as the person, in their order; undefined where there is none. */
async function figures(req, queries) {
  const out = Array(queries.length); for (let i = 0; i < queries.length; i += 20) { const t = (await call(req, SELF, "/studio/batch", { method: "POST", body: { queries: queries.slice(i, i + 20) }, raw: true }).catch(() => "")).toString();
    for (const line of t.split("\n")) { try { const [n, a] = JSON.parse(line); if (Number.isInteger(n) && n < 20) out[i + n] = a; } catch { /* not a line of figures */ } } }
  return out;
}
/** Facilities and days at the smallest, inside the person's own area; never for partners, nor for a report's partner version. */
export async function rows(req) {
  const b = await body(req), { me } = await share(req, "/me"); if (b.spec?.audience === "partner" || rights(me).partnerOnly) throw new No(403, "TEAM_ONLY", "The rows behind a figure are for the campaign team only.");
  if (!Array.isArray(b.spec?.sections)) throw new No(422, "EMPTY", "There is nothing to show yet."); const spec = dated(b.spec, pickedRange(b.dates)), section = (await counted(spec, req)).find((s) => s.id === b.part);
  if (!hasRows(catalogue())) throw new No(422, "ROWS", "There are no rows behind this figure: this data has totals only."); try { return await rowsBehind({ section, spec, me, step: b.step, periods: catalogue().periods, ask: (l) => figures(req, l) }); } catch (e) { throw e instanceof NotThis ? new No(e.status, "ROWS", e.message) : e; }
}
