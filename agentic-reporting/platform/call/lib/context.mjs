// What is on record for the person on the line when a call begins, and again when they ask about their area. Only the engine's own answers, asked with their sign-in:
// what they may not see there isn't known here either. Nothing is kept, except which reports they passed on over this page (lib/reports.mjs). Roles instead of names, no figures.
import { placesIn, quoted, readStory } from "./reports.mjs";

const REPORTS = 5, REQUESTS = 6, WAIT = 2500;
const last = (place) => String(place ?? "").split("/").at(-1), low = (t) => t && t[0].toLowerCase() + t.slice(1), isStock = (x) => x.action?.id === "stock.request";
const NONE = { campaign: null, known: null, greeting: null };

/** door: lib/door.mjs. reports: lib/reports.mjs, for ownOf(). clean: takes out phone numbers and addresses. */
export function makeContext({ door, reports, clean = (t) => t, wait = WAIT }) {
  const get = async (path, cookie, signal) => { const r = await door.ask(path, { cookie, signal }); return r.status === 200 ? r.json : null; };

  async function read({ person, cookie, item }, signal) {
    const [status, stories, asked] = await Promise.all(["/api/status", "/api/stories?last=100", "/api/approvals"].map((p) => get(p, cookie, signal).catch(() => null)));
    const zone = status?.time_zone ?? "Africa/Lagos", now = status?.clock?.at ?? null, form = (o) => (at) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...o }).format(new Date(at));
    const day = form({ day: "numeric", month: "long", year: "numeric" }), clock = form({ hour: "2-digit", minute: "2-digit" }), today = (at) => !now || day(at) === day(now);
    const mine = new Set(reports.ownOf(person)), about = new Set((item?.report?.reports ?? []).map((r) => r.id));
    const told = (stories?.stories ?? []).map((s) => readStory(s, clean, placesIn(stories.stories))).filter((s) => s && today(s.at)).map((s) => ({ ...s, own: mine.has(s.chain), here: about.has(s.chain) }));
    const requests = [...(asked?.items ?? []), ...(asked?.answered ?? [])].filter((r) => r.kind === "ask" && today(r.asked_at));
    return { told, requests, clock, ok: Boolean(stories && asked), campaign: now && status.campaign?.name ? `The campaign is ${status.campaign.name}. In the campaign it is now ${day(now)}, ${clock(now)}.` : null };
  }
  /** What became of a request, in the words of the engine's record. A yes alone doesn't say that the warehouse has it. */
  function state(r, told) {
    if (r.state === "waiting") return r.can_answer ? "It's waiting for your yes or no." : `It's waiting for a yes${r.waits_for?.role_label ? ` from the ${low(r.waits_for.role_label)}` : ""}.`;
    if (r.state === "expired") return "Nobody answered in time."; if (r.state === "refused") return "It didn't go ahead.";
    const who = r.answer?.by?.role_label, yes = r.state === "approved"; if (!yes && r.state !== "rejected") return null;
    return `${who ? `The ${low(who)}` : "Somebody"} ${yes ? "approved it" : "turned it down"}.${yes && isStock(r) && told.find((s) => s.chain === r.chain)?.done ? " The warehouse has been asked." : ""}`;
  }
  /** One matter, one line: a request stands with the report it came from. What waits for this person comes first. */
  function lines({ told, requests, clock }) {
    const yours = (r) => r.state === "waiting" && r.can_answer, left = new Set(requests), of = (s) => requests.filter((r) => r.chain === s.chain && state(r, told));
    const report = (s) => { const asked = of(s); for (const r of asked) left.delete(r);
      return `${s.here ? `This call is about a report by a ${low(s.role)}${s.channel === "call" ? ", by phone," : ""}` : s.own ? "Your report by phone" : `A report by a ${low(s.role)}${s.channel === "call" ? ", by phone," : ""}`} from ${s.place} at ${clock(s.at)}${quoted(s, s.own)}. ${asked.length ? asked.map((r) => `The request from it is "${r.action.label}". ${state(r, told)}`).join(" ") : s.state}`; };
    const request = (r) => { const s = state(r, told); return s && `A request for ${last(r.place)}, "${r.action.label}", made at ${clock(r.asked_at)}. ${s}`; };
    const rank = (s) => (of(s).some(yours) ? 4 : 0) + (s.here ? 2 : 0) + (s.own ? 1 : 0), reports = [...told].sort((a, b) => rank(b) - rank(a)).slice(0, REPORTS).map(report); // the sort keeps the latest first within each group
    const rest = [...left].sort((a, b) => yours(b) - yours(a)).slice(0, REQUESTS), mine = rest.filter(yours);
    return [...mine.map(request), ...reports, ...rest.filter((r) => !yours(r)).map(request)].filter(Boolean);
  }
  /** One short sentence after the usual greeting, or null. Only about phone reports and what waits for this person's own answer. */
  function greet({ told, requests }) {
    const own = told.find((s) => s.own), waits = requests.find((r) => r.state === "waiting" && r.can_answer), phone = told.find((s) => s.channel === "call");
    if (own) return `Is it about ${own.stock ? `the medicine in ${own.place}` : `the report from ${own.place}`} that you called about earlier?`;
    if (waits) return `Is it about the request for ${last(waits.place)} that's waiting for your answer?`;
    return phone ? `Is it about ${phone.stock ? `the medicine in ${phone.place}` : `the report from ${phone.place}`}, reported by phone earlier?` : null;
  }
  /** Its own time limit, and nulls instead of an error: a call never waits for this and never fails by it. */
  async function within(work, signal) {
    const stop = new AbortController(), over = () => stop.abort(), timer = setTimeout(over, wait); signal?.addEventListener("abort", over, { once: true });
    try { return await Promise.race([work(stop.signal), new Promise((ok) => stop.signal.addEventListener("abort", () => ok(null), { once: true }))]); } catch { return null; } finally { clearTimeout(timer); signal?.removeEventListener("abort", over); }
  }
  return {
    /** At the start of a call -> { campaign, known, greeting }, each a text or null. item: the call the desk makes to them. */
    async at({ person, cookie, item = null }) {
      const x = await within((signal) => read({ person, cookie, item }, signal)); if (!x) return NONE;
      return { campaign: x.campaign, known: lines(x).join("\n") || null, greeting: item ? null : greet(x) };
    },
    /** They ask how things stand in their area: asked afresh, because an answer may have come during the call. */
    async area({ person, cookie, item = null }, { signal } = {}) {
      const x = await within((s) => read({ person, cookie, item }, s), signal); if (!x?.ok) return { ok: false, say: "I can't look at the reports right now." };
      const text = lines(x).join("\n") || "Nothing is on record for your area today."; return { ok: true, text, numbers: text.match(/\d+(?:[:.,]\d+)*/g) ?? [] };
    },
  };
}
