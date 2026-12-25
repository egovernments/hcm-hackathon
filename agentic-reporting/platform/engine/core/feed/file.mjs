// The prepared file: hourly totals for each place, one JSON line each, oldest first. Made once, then only read.
//   line 1:  { feed: 1, campaign, time_zone, from, to, places: [...], provides: [types], note }
//   others:  { at, type, place, stand_in, data }        `at` is when the server had it, not when the work was done
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { HCM_TOPICS } from "../hcm-topics.mjs";

export function parseFeed(text) {
  const lines = text.trimEnd().split("\n").map((l, i) => { try { return JSON.parse(l); } catch (e) { throw new Error(`The feed file has an unreadable line ${i + 1}.`, { cause: e }); } });
  const [head, ...events] = lines;
  if (head?.feed !== 1 || !Array.isArray(head.places) || !Array.isArray(head.provides) || !(Date.parse(head.from) < Date.parse(head.to))) throw new Error("The feed file doesn't begin with a proper first line.");
  let before = Date.parse(head.from);
  events.forEach((e, i) => {
    const t = Date.parse(e.at);
    if (!(t >= before && t <= Date.parse(head.to))) throw new Error(`The feed file is not in order of time at line ${i + 2}.`);
    if (!head.provides.includes(e.type) || !Object.hasOwn(HCM_TOPICS, e.type)) throw new Error(`The feed file has the unexpected type "${e.type}" at line ${i + 2}.`);
    if (!head.places.includes(e.place)) throw new Error(`The feed file has an unknown place at line ${i + 2}.`);
    e.ms = t; before = t;
  });
  return { ...head, id: createHash("sha256").update(text).digest("hex").slice(0, 12), events };
}
/**
 * An example for the demo: { scenario: 1, title, place, from, to, leave_out: [types] }. The prepared file stays as it is; what the place sent in that time is left out
 * while loading. It changes the feed's id, so switching it on or off begins a new run. `until`: the next sync up after it; up to then its silence comes from here.
 */
export function withScenario(feed, text) {
  const { scenario, title, place, from, to, leave_out: types } = JSON.parse(text), [a, b] = [Date.parse(from), Date.parse(to)];
  if (scenario !== 1 || typeof title !== "string" || !title || !(a < b) || !Array.isArray(types)) throw new Error("The scenario file isn't complete.");
  if (!feed.places.includes(place) || types.some((t) => !feed.provides.includes(t))) throw new Error("The scenario doesn't fit the prepared data: unknown place or type.");
  const events = feed.events.filter((e) => !(e.place === place && e.ms >= a && e.ms < b && types.includes(e.type)));
  if (events.length === feed.events.length) throw new Error("The scenario doesn't fit the prepared data: nothing in it would change.");
  const until = events.find((e) => e.place === place && e.ms >= b && e.type === "sync.up")?.at ?? feed.to;
  return { ...feed, id: createHash("sha256").update(`${feed.id}\n${text}`).digest("hex").slice(0, 12), events, example: { title, place, from: new Date(a).toISOString(), to: new Date(b).toISOString(), until } };
}
/** scenario: the name of a file in scenarios/, or nothing. */
export function loadFeed(file, scenario = null) {
  const feed = parseFeed(readFileSync(file, "utf8")); if (!scenario) return feed;
  if (!/^[a-z0-9-]+$/.test(scenario)) throw new Error("ENGINE_SCENARIO is the name of a file in core/feed/scenarios, without its ending.");
  return withScenario(feed, readFileSync(new URL(`scenarios/${scenario}.json`, import.meta.url), "utf8"));
}
