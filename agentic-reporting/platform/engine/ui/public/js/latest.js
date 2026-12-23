// A link to "the newest report of a shortage from a place", for pages that can't know the story: #/story/latest?place=Belozu, and &answered=1 for one somebody has said yes or no to.
import { h, set, card } from "./dom.js";
import { get } from "./api.js";
import { shortage, joins, answeredAt } from "./words.js";

const MOST = 100, name = (path) => path?.split("/").at(-1) ?? "";
export function wish(id) {
  const m = /^latest(?:\?(.*))?$/.exec(id ?? ""); if (!m) return null;
  const q = new URLSearchParams(m[1] ?? ""); return { place: name(q.get("place")?.trim()) || null, answered: q.get("answered") === "1" };
}
/** stories: [[chain, events]] -> { chain }, { reading: true } while the newest message is still being read, or {} */
export function pick(stories, { place, answered }, now) {
  const all = stories.map(([chain, events]) => { const first = events.find((e) => e.id === chain && !e.foreign); return { chain, first, kind: first && (!place || name(first.place).toLowerCase() === place.toLowerCase()) ? shortage(events, now) : null, at: answered ? answeredAt(events) : first?.recorded_at }; })
    .filter((s) => s.at && (s.kind === "yes" || (s.kind === "reading" && !answered))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return !all.length ? {} : all[0].kind === "reading" ? { reading: true } : { chain: joins(stories.find(([c]) => c === all[0].chain)[1]) ?? all[0].chain };
}
export function latest(root, { feed, me }, want) {
  let alive = true, timer, loaded = new Map(), shown = null, full = false;
  const title = h("h1", { class: "dg-title", tabindex: "-1" }, "Looking for the story…"), box = h("div"); set(root, h("div", { class: "page-head" }, title), box);
  const live = () => h("div", null, h("a", { class: "dg-btn dg-btn-primary", href: "#/live" }, "Go to Live"));
  function show(key, head, ...kids) { if (shown === key) return; shown = key; set(title, head); set(box, card(kids)); }
  function look() {
    if (!alive) return; clearTimeout(timer);
    const stories = new Map([...loaded, ...feed.book.stories]), r = pick([...stories], want, { now: Date.now() + feed.skew, stopped: feed.status?.mode?.value === "stopped" });
    if (r.chain) return location.replace("#/story/" + encodeURIComponent(r.chain));
    if (r.reading) { timer = setTimeout(look, 1000); return show("reading", "A message has just arrived", h("p", { role: "status" }, "An agent is reading it. Its story opens here in a moment."), live()); }
    // Only a place this person knows anyway is named; anything else in the address isn't repeated.
    const known = [...me.places, ...[...stories.values()].flat().map((e) => e.place)].map(name).find((n) => n && n.toLowerCase() === want.place?.toLowerCase()), from = known ? ` from ${known}` : want.place ? " from this place" : "";
    show("none", want.answered ? `Nobody has answered a request${from} yet` : `No shortage has been reported${from} yet`,
      h("p", null, `${full ? `This page looks through the latest ${MOST} stories in your area. ` : "You see only what belongs to your area. "}${want.answered ? "As soon as somebody says yes or no, that story opens here." : "As soon as a report arrives, its story opens here."}`), live());
  }
  async function load() {
    try { const r = await get(`/api/stories?last=${MOST}`); loaded = new Map(r.stories.map((s) => [s.chain, s.events])); full = r.stories.length >= MOST; }
    catch (e) { if (alive) show("error", "The stories can't be loaded", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again"))); return; }
    look();
  }
  load();
  return { stories: (e) => { if (e.detail?.fresh) return void load(); clearTimeout(timer); timer = setTimeout(look, 300); }, end: () => { alive = false; clearTimeout(timer); } };
}
