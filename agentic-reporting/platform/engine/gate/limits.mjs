// How much may happen in an hour, in one story, and towards one person (CONTRACT.md 8.2 and 12.25).
// Hours are campaign time; for a connector that isn't a stand-in they are real time as well.
const HOUR = 3600_000;
export const MAX = { depth: 6, story: 10, performer: 20, rule_place: 3, person: 6, urgent: 20 };
const rulePlace = (n) => `This rule already acted on ${n} reports from this place this hour.`, toPerson = (n) => `This person already got ${n} messages this hour.`, byAgent = (n) => `The agent already had ${n} actions this hour.`;
/** The limits in use: the usual ones, or what the rules folder says (limits.yaml, reports_per_hour). Those for somebody's health can't be changed there. */
const limitsOf = (ctx, rule) => ({ performer: ctx.rules.limits?.actions_per_agent ?? MAX.performer, person: ctx.rules.limits?.messages_per_person ?? MAX.person, rule_place: rule?.reports_per_hour ?? MAX.rule_place });
/** Does a rules folder allow more than usual? Only where nothing really goes out (gate.mjs). */
export const allowsMore = (rules) => (rules.limits?.actions_per_agent ?? 0) > MAX.performer || (rules.limits?.messages_per_person ?? 0) > MAX.person || rules.list.some((r) => (r.reports_per_hour ?? 0) > MAX.rule_place);
/** Messages about somebody's health, each kind with its own count: a clear sign, not clear, and not checked by anybody. So what isn't clear never holds back what is. */
export const URGENT = new Set(["health", "unclear", "not_checked"]);
export const REASONS = {
  depth: `Rules have led to each other ${MAX.depth} times.`, story: `This story already has ${MAX.story} actions.`, performer: byAgent(MAX.performer),
  rule_place: rulePlace(MAX.rule_place), person: toPerson(MAX.person), not_checked: `This person already got ${MAX.urgent} messages this hour that nobody has checked for illness.`, unclear: `This person already got ${MAX.urgent} messages this hour where it isn't clear whether they are about somebody's health.`, health: `This person already got ${MAX.urgent} messages about somebody's health this hour.`,
};

/** Not longer ago than this: in campaign time, and in real time as well for a connector that isn't a stand-in. */
export const since = (ctx, e, ms) => Boolean(e) && (Date.parse(ctx.core.now().at) - Date.parse(e.at) < ms || (!e.data.stand_in_connector && e.data.connector !== "none" && ctx.realNow() - Date.parse(e.recorded_at) < ms));

/** Counted is what reached a person or was done: asked for, or started. */
const counted = (a) => a.asked ?? a.started;

/** The first limit that is reached, or null: { limit, scope }. `only: "person"` when the action was counted already, as it was asked for. */
export function reached(ctx, { performer, rule, place, chains, to, own, match, kind, byPerson }, { only } = {}) {
  const run = ctx.core.now().run, max = limitsOf(ctx, rule);
  const all = ctx.ledger.actions().filter((a) => a.run === run && a.id !== own), within = (e) => since(ctx, e, HOUR);
  const recent = (a) => within(counted(a));
  // What may be about somebody's health isn't held back by what else happened. Only a flood of it is.
  if (rule && rule.urgent) return to && all.filter((a) => within(a.started) && a.proposed.data.to?.id === to.id && a.proposed.data.urgent === kind).length >= MAX.urgent ? { limit: kind, scope: to.id } : null;
  if (only !== "person") {
    for (const c of chains) if (all.filter((a) => counted(a) && a.proposed.chains.includes(c)).length >= MAX.story) return { limit: "story", scope: c };
    if (all.filter((a) => recent(a) && a.proposed.data.by.id === performer.id).length >= max.performer) return { limit: "performer", scope: performer.id, reason: byAgent(max.performer) };
    // Reports, not actions: what follows from one report counts once. Something a person asks for again isn't a rule running wild.
    if (rule && !byPerson && new Set(all.filter((a) => recent(a) && a.proposed.data.rule === rule.id && a.proposed.place === place && a.proposed.cause !== match).map((a) => a.proposed.cause)).size >= max.rule_place) return { limit: "rule_place", scope: `${rule.id}@${place}`, reason: rulePlace(max.rule_place) };
  }
  if (to && all.filter((a) => within(a.started) && a.proposed.data.to?.id === to.id && !a.proposed.data.collected && !a.proposed.data.flood).length >= max.person) return { limit: "person", scope: to.id, reason: toPerson(max.person) };
  return null;
}
export const hourOf = (at) => new Date(Math.floor(Date.parse(at) / HOUR) * HOUR).toISOString();
export const hourIsOver = (hour, now) => Date.parse(hour) + HOUR <= Date.parse(now);
