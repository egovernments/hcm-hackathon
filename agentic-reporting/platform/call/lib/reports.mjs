// The first line is read aloud as it stands (lib/mind.mjs), the latest report first.
// What became of a report? Asked from the engine each time, as the person who is on the line; what they may not see there, they don't hear here.
// The engine doesn't tell a person which reports are their own. So this remembers, by person, which ones they passed on over this page. A remembered number alone shows nothing.
import { aboutHealth, harmless } from "./health.mjs";

const KEEP = 20, TELL = 3;
const clock = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" }).format(new Date(at));
const short = (t) => { const s = t.replace(/\s+/g, " ").trim().replace(/["“”]/g, "'"); return s.length > 90 ? `${s.slice(0, 88).replace(/\s+\S*$/, "")}…` : s; };

/** One sentence about a story, from the events the caller may see. Never the text of an action: it holds figures and wording for others. */
export function stateOf(events) {
  const of = (type, f = () => true) => events.some((e) => e.type === type && f(e.data ?? {})), stock = (d) => d.action === "stock.request";
  if (of("action.done", stock)) return "The warehouse has been asked for more medicine.";
  if (of("action.rejected", stock)) return "The answer was no: the warehouse isn't being asked.";
  if (of("action.asked", stock) && !of("action.approved", stock) && !of("action.expired", stock) && !of("action.failed", stock)) return "It's waiting for a yes before the warehouse is asked.";
  if (of("action.done", (d) => d.action === "message.staff" && d.to?.role === "district")) return "The district officer has been sent a message about it.";
  return "It has been written down. I can't see an answer yet.";
}
/** A story as the desk speaks of it, or null if there is no report in it. */
export const placesIn = (stories) => [...new Set(stories.flatMap((s) => s.events.flatMap((e) => String(e.place ?? "").split("/"))).filter(Boolean))];
/** places: names a report may mention without being doubtful for it. */
export const readStory = (s, clean = (t) => t, places = placesIn([s])) => {
  const r = s.events.find((e) => e.type === "report.received"), stock = (e) => e.data?.action === "stock.request";
  const text = r && clean(r.data?.text ?? "");
  return r && { chain: s.chain, at: r.at, place: r.place.split("/").at(-1), words: short(text).replace(/\.$/, ""), role: r.actor?.role_label ?? "Somebody", channel: r.data?.channel, state: stateOf(s.events), health: aboutHealth(s.events, r.data?.text ?? "", places), plain: harmless(s.events, r.data?.text ?? "", places), plainToOwn: harmless(s.events, r.data?.text ?? "", places, undefined, true), stock: s.events.some(stock), done: s.events.some((e) => e.type === "action.done" && stock(e)) };
};
/** What somebody else reported: in their words only if it is clearly about supplies, roads, teams and the like (lib/health.mjs). */
export const quoted = (s, own = false) => (s.health ? ", about somebody's health" : (own ? s.plainToOwn : s.plain) ? `: "${s.words}"` : ". Its words are only in Campaign live");
/** door: lib/door.mjs. clean: takes out phone numbers and addresses. */
export function makeReports({ door, clean = (t) => t }) {
  const own = new Map(); // person -> numbers of their stories, newest last
  const answer = (text) => ({ ok: true, text, numbers: text.match(/\d+(?:[:.,]\d+)*/g) ?? [] });
  async function stories(cookie, signal) { const r = await door.stories(cookie, { signal }); return r.status === 200 && Array.isArray(r.json?.stories) ? r.json.stories.map((s) => readStory(s, clean, placesIn(r.json.stories))).filter(Boolean) : null; }
  const AWAY = { ok: false, say: "I can't look at the reports right now." };
  return {
    passed(person, chain) { if (chain) own.set(person, [...(own.get(person) ?? []).filter((c) => c !== chain), chain].slice(-KEEP)); },
    /** Numbers of the reports this person passed on over this page. */
    ownOf: (person) => own.get(person) ?? [],
    /** The caller asks about their reports. */
    async mine({ person, cookie }, { signal } = {}) {
      const all = await stories(cookie, signal); if (!all) return AWAY; const kept = new Set(own.get(person)), hits = all.filter((s) => kept.has(s.chain)).slice(0, TELL);
      if (hits.length) return answer(hits.map((s) => `Your report from ${s.place} at ${clock(s.at)}${quoted(s, true)}. ${s.state}`).join("\n"));
      const last = all.filter((s) => s.channel === "call")[0]; return answer(`I can't find a report that you made by phone today.${last ? ` The last one in your area came from ${last.place} at ${clock(last.at)}${quoted(last)}. ${last.state}` : ""}`);
    },
    /** Somebody who is being called asks about the reports they are just hearing. */
    async inCall({ cookie, item }, { signal } = {}) {
      const all = await stories(cookie, signal); if (!all) return AWAY; const ids = new Set((item.report?.reports ?? []).map((r) => r.id)), hits = all.filter((s) => ids.has(s.chain)); if (!hits.length) return AWAY;
      return answer([...hits.map((s) => `${s.role} in ${s.place}${s.channel === "call" ? ", by phone" : ""}, at ${clock(s.at)}${s.health ? ", reported something about somebody's health" : s.plain ? `, said: "${s.words}"` : ", reported something. Its words are only in Campaign live."}`), "The system knows places, not teams, and no names. It doesn't know how much is needed."].join("\n"));
    },
  };
}
