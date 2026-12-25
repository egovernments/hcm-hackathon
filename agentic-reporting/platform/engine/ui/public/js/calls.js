// All reports behind one call: what each is about, where, when, and whether the caller confirmed it. Never who called, and none of their words: those stand in the report's own story.
import { h, set, icon } from "./dom.js";
import { get } from "./api.js";
import { CALL_KIND, UNCONFIRMED, kindOf, place } from "./words.js";
import { moment } from "./time.js";

const AT_ONCE = 8;
/** One line: { title, meta, chain }. */
export const lineOf = (e) => ({ chain: e.chain, title: `${CALL_KIND[e.data?.kind] ?? CALL_KIND.other}, ${place(e.place)}`, meta: [moment(e.at), e.data?.confirmed === false && UNCONFIRMED].filter(Boolean).join(". ") });
/** One report out of the events of its story, with the kind that counts now. */
const pick = (events, id) => { const e = events.find((x) => x.id === id && !x.foreign); return e ? { ...e, data: { ...e.data, kind: kindOf(e, events) } } : null; };
/** The reports themselves, in the order they came: from the events the page already has, the rest from the engine. null stands for one that this person can't see or that didn't load. */
export async function reportsOf(ids, known, load = get) {
  const out = new Map(ids.map((id) => [id, pick(known(), id)])), left = ids.filter((id) => !out.get(id));
  for (let i = 0; i < left.length; i += AT_ONCE) await Promise.all(left.slice(i, i + AT_ONCE).map(async (id) => {
    try { out.set(id, pick((await load("/api/chain/" + encodeURIComponent(id))).events, id)); } catch { /* counted below as missing */ }
  }));
  return [...out.values()];
}
/** "See all 5 reports". They are fetched when somebody opens the list. */
export function collected(ids, known) {
  const box = h("div", { class: "stack" }), n = ids.length; let asked = false;
  const load = async () => {
    set(box, h("p", { class: "dg-hint" }, "Loading the list…"));
    const all = await reportsOf(ids, known), there = all.filter(Boolean).map(lineOf), gone = all.length - there.length;
    set(box, there.length > 0 && h("ol", { class: "rows held" }, there.map((x) => h("li", null, h("a", { class: "row", href: "#/story/" + encodeURIComponent(x.chain) }, h("span", { class: "row-main" }, h("b", null, x.title), h("span", { class: "meta" }, x.meta)))))),
      gone > 0 && h("p", { class: "caution" }, icon("warning"), `${gone} of ${n} can't be shown.`), gone > 0 && h("div", null, h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again")));
  };
  return h("details", { class: "reply collected", ontoggle: (ev) => { if (ev.target.open && !asked) { asked = true; load(); } } }, h("summary", null, n === 1 ? "See the report" : `See all ${n} reports`), box);
}
