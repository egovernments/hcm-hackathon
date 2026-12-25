// The rule engine's replay (Campaign live): visits on the days that are over by its own clock, for the campaign and for areas of the people it shows them to.
import { ask } from "./service.mjs";
import { where } from "../lib/list.mjs";

export const ENGINE = process.env.RECONCILE_ENGINE ?? "http://127.0.0.1:8580";
const PEOPLE = { national: undefined, state: "Zemebodor", district: "Zemebodor/Belepim", supervisor: "Zemebodor/Belepim/Triavizu" };
/** Visits on the days before the engine's own today. Whole days, because the data service leaves visits at unusual hours out of its counts by hour, and says so. */
export const before = (rows, day) => rows.filter((r) => r.group.slice(0, 10) < day).reduce((a, r) => a + (r.value ?? 0), 0);
export async function engine() {
  const figures = new Map(), problems = []; let clock;
  for (const [person, path] of Object.entries(PEOPLE)) {
    const h = { origin: ENGINE, "content-type": "application/json" }, inn = await fetch(`${ENGINE}/api/sign-in`, { method: "POST", headers: h, body: JSON.stringify({ person }) });
    if (!inn.ok) { problems.push(`${person}: the engine answered ${inn.status}`); continue; }
    const cookie = inn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "); await inn.body?.cancel();
    const s = await (await fetch(`${ENGINE}/api/status`, { headers: { cookie } })).json(); clock = s.clock.at;
    const a = (await ask({ v: { kind: "series", grain: "day", measure: "tasks", filters: where({ campaign: s.campaign.name, path }).map(([dimension, value]) => ({ dimension, op: "eq", value })) } })).v;
    if (!a.ok || a.data.truncated) { problems.push(`${person}: no visits by day from the data service`); continue; }
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: s.time_zone, dateStyle: "short" }).format(new Date(s.clock.at)), done = before(a.data.rows, today);
    if (!done) problems.push(`${person}: the replay stands on its first day, so no whole day can be compared`); else figures.set(`engine:${path ?? "all"}|tasks`, { value: s.records_total.value - s.today.records.value, answer: done });
  }
  return { figures, problems, clock };
}
