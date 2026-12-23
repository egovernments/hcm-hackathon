// What the limits held back: one collected message once the hour is over, the complete list for the page,
// and what may be about somebody's health, which is never collected but told at once as a number (CONTRACT.md, 48 and 49).
import { decide } from "./levels.mjs";
import { hourIsOver, since } from "./limits.mjs";
import { contents, isUntrusted, record } from "./propose.mjs";
import { placeName } from "./texts.mjs";
import { unconfirmed, withSentence } from "./calls.mjs";
import { matter } from "../agents/patterns.mjs";

const HOUR = 3600_000, EVERY = 10 * 60_000;
/** Characters for the list. With the longest sentences around it, in every language, the message stays within 480; a longer one would be refused. */
export const ROOM = 260;
const URGENT = new Set(["health", "not_checked"]);

/** One message of the gate itself, through the same door as every other. */
function send(ctx, { id, to, performer, place, pattern, values, causes, campaign, extra }) {
  const rendered = ctx.render({ pattern, place, values, facts: [], language: to.language }), open = unconfirmed(ctx, causes);
  const { text, native_read } = open ? withSentence(ctx, rendered, "not-confirmed-some", to.language) : rendered;
  const def = ctx.actions.get("message.staff"), input = { to: { role: to.role, place: to.place }, place, text };
  // A list of causes ends at 50. What is based on something unchecked comes first, so that the mark is never lost.
  const [first, ...rest] = causes, because = [first, ...rest.sort((a, b) => isUntrusted(b) - isUntrusted(a))].slice(0, 50);
  const d = decide(ctx, { action: def.id, input, to, performer, entry: { level: "act" }, place, campaign, untrusted: because.some(isUntrusted), ownText: true });
  return record(ctx, { id, def, d, data: { ...contents(ctx, { id, action: def.id, def, to, input, place, performer, by: performer, rendered: { ...rendered, native_read }, unconfirmed: open }), pattern, ...extra }, performer, rule: null, causes: because.map((e) => e.id), unlimited: true });
}

/** In a few words, in the reader's language; a rule without `matter` is named by its title. */
const matterOf = (ctx, a, language) => { const r = ctx.rules.get(a.proposed.data.rule); return r?.matter ? matter(r.matter, language) : r?.title ?? a.proposed.data.label; };
/** What a person reported first, then what would have waited for a yes, then the rest; each oldest first. */
const rankOf = (ctx, a) => (ctx.ledger.match(a.proposed.cause)?.event.data.report ? 0 : a.end.data.levels?.some((l) => l.level === "ask") ? 1 : 2);
const sorted = (ctx, held) => [...held].sort((a, b) => rankOf(ctx, a) - rankOf(ctx, b) || a.proposed.seq - b.proposed.seq);

/** What a limit held back, in one message, once the hour is over. */
export function tellHeldBack(ctx) {
  const { at, run } = ctx.core.now();
  if (ctx.mode() === "stopped") return;
  for (const l of ctx.ledger.limits()) if (!l.told && !URGENT.has(l.event.data.limit) && l.event.run === run && l.event.data.tell && hourIsOver(l.event.data.hour, at)) ctx.tx(() => {
    const { tell, by } = l.event.data, held = sorted(ctx, l.held), to = ctx.directory.find(tell.role, tell.place);
    const groups = [...Map.groupBy(held, (a) => `${matterOf(ctx, a, to?.language)} (${placeName(a.proposed.data.place)})`)].map(([what, all]) => ({ line: `${all.length} x ${what}`, n: all.length }));
    let room = ROOM; const cut = groups.findIndex((g) => (room -= g.line.length + 2) < 0), named = cut < 0 ? groups : groups.slice(0, cut), more = held.length - named.reduce((n, g) => n + g.n, 0);
    const list = named.map((g) => g.line).join("; "), pattern = !list ? "unchecked" : more ? "held-back-more" : "held-back"; // nothing listed: rules that led to each other too often
    if (!to) return;
    send(ctx, { id: `act_collected_${l.event.id}`, to, performer: { ...by, kind: "rule", name: by.agent_name }, place: l.event.place, campaign: l.event.campaign, causes: [l.event, ...held.map((a) => a.proposed)],
      pattern, values: { list, count: more }, extra: { collected: held.map((a) => a.id).slice(0, 50), collected_total: held.length } });
  });
}

/** The complete list behind a collected message, for its page; null when there is none, or it isn't for this person. */
export function heldIn(ctx, id, who) {
  const a = ctx.ledger.action(id), l = a?.proposed.data.collected && ctx.ledger.limits().find((x) => x.event.id === a.proposed.cause);
  if (!l || !ctx.rights.covers(who, a.proposed.place)) return null;
  const all = sorted(ctx, l.held), mine = all.filter((x) => ctx.rights.covers(who, x.proposed.place));
  return { total: all.length, outside: all.length - mine.length, items: mine.map((x) => ({ action_id: x.id, matter: matterOf(ctx, x), place: x.proposed.place, at: x.end.at, action: x.proposed.data.label, chain: x.proposed.chain })) };
}

const FLOOD = { health: "health-flood", not_checked: "not-checked-flood" };
/** Too many urgent messages for one person: at once a number instead, to them and to the next boss up, then every 10 minutes while more arrive. Inside a transaction. */
export function tellFlood(ctx, kind, to) {
  const run = ctx.core.now().run, all = ctx.ledger.actions().filter((a) => a.run === run);
  const mine = all.filter((a) => a.proposed.data.urgent === kind && a.proposed.data.to?.id === to.id), held = mine.filter((a) => a.end?.data.held_as === kind);
  const last = all.filter((a) => a.proposed.data.flood === kind && a.proposed.data.flood_of === to.id).at(-1)?.proposed, fresh = held.filter((a) => !last || a.end.seq > last.seq);
  if (!fresh.length || since(ctx, last, EVERY)) return;
  const count = new Set(mine.filter((a) => since(ctx, a.proposed, HOUR)).map((a) => ctx.ledger.match(a.proposed.cause)?.event.data.event)).size;
  const pattern = since(ctx, last, HOUR) ? `${FLOOD[kind]}-more` : FLOOD[kind], newest = fresh.at(-1), limit = ctx.core.get(newest.end.data.limit_event);
  for (const one of [ctx.directory.find(to.role, to.place), ctx.directory.up(to)].filter(Boolean)) // each of them is told as the one responsible, so nobody has to say yes to a number first
    send(ctx, { id: `act_flood_${newest.id.slice(4)}_${one.role}`, to: one, performer: { ...limit.data.by, kind: "rule", name: limit.data.by.agent_name, reports_to: { role: one.role, place: one.place } }, place: to.place, campaign: limit.campaign,
      causes: [limit, ...fresh.map((a) => a.proposed)], pattern, values: { count }, extra: { flood: kind, flood_of: to.id, count, ...(kind === "health" && { health: true }) } });
}
export function tellFloods(ctx) {
  if (ctx.mode() === "stopped") return;
  const run = ctx.core.now().run, open = new Map();
  for (const a of ctx.ledger.actions()) if (a.run === run && a.end?.data.held_as && a.proposed.data.to) open.set(`${a.end.data.held_as}|${a.proposed.data.to.id}`, [a.end.data.held_as, ctx.directory.find(a.proposed.data.to.role, a.proposed.data.to.place)]);
  for (const [kind, to] of open.values()) if (to) ctx.tx(() => tellFlood(ctx, kind, to));
}
