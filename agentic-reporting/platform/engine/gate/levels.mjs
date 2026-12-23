// The level of an action: the lowest of all that have a say. Always with who decided, and why.
import { LEVELS } from "./actions.mjs";
import { EVERYWHERE, inside } from "./places.mjs";
import { contactProblems, foreignPlaces } from "./texts.mjs";

export const MODE_CAP = { stopped: "never", log_only: "log", ask_first: "ask", normal: "act" };
export const rank = (level) => LEVELS.indexOf(level); // an unknown level is -1 and so the lowest

/**
 * p: { upward (to the next boss up, CONTRACT.md 57), action, input, strange, to, performer, entry, place, campaign, untrusted, facts, facts_used, ownText, freeText, callerLevel }
 * -> { level, decided_by, why, levels: [{ by, level, why }] }
 */
export function decide(ctx, p) {
  const levels = [], add = (by, level, why) => levels.push({ by, level: LEVELS.includes(level) ? level : "never", why });
  const done = () => { const low = levels.reduce((a, b) => (rank(b.level) < rank(a.level) ? b : a)); return { level: low.level, decided_by: low.by, why: low.why, levels }; };
  const mode = ctx.mode(), def = ctx.actions.get(p.action);
  add("mode", MODE_CAP[mode], `The engine's mode is "${mode}".`);
  if (!def) { add("action_list", "never", "There is no such action."); return done(); }
  add("action_list", def.max_level, `The action list allows at most "${def.max_level}".`);
  if (def.max_level === "never") return done();
  const wrong = def.problems(p.input);
  if (wrong.length) { add("action_list", "never", `The request doesn't have the right form: ${wrong.slice(0, 3).join("; ")}.`); return done(); }
  if (p.strange?.length) { add("action_list", "never", "The request sets something that only the rule may set."); return done(); }
  if (p.input.place !== p.place) { add("rule", "never", "The place is not the one the event is about."); return done(); }
  if (!p.performer) { add("access", "never", "Nobody holds the role that would do this."); return done(); }
  if (!p.entry) { add("rule", "never", "The rule doesn't list this action for this recipient."); return done(); }
  add("rule", p.entry.level ?? "act", p.entry.level ? `The rule says "${p.entry.level}".` : "The rule sets no level.");
  if (p.callerLevel !== undefined) add("caller", p.callerLevel, `Asked for as "${String(p.callerLevel).slice(0, 10)}".`);
  if (p.performer.may) add("agent", Object.hasOwn(p.performer.may, p.action) ? p.performer.may[p.action] : "never", "The agent's own limit.");
  if (p.freeText) add("agent", "ask", "The agent wrote this text itself, so a person reads it first.");
  textLevel(ctx, p, add);
  access(ctx, p, def, add);
  return done();
}

function textLevel(ctx, p, add) {
  const { text } = p.input, problems = contactProblems(text);
  const foreign = p.performer.place === EVERYWHERE ? [] : foreignPlaces(text, p.performer.place, ctx.directory.allPlaces());
  if (foreign.length) problems.push("it names a place outside the area");
  if (p.performer.kind === "agent" && !p.ownText) problems.push(...ctx.agentTextProblems(text, p));
  if (problems.length) add("access", "never", `The text can't go out: ${[...new Set(problems)].slice(0, 4).join("; ")}.`);
}

function access(ctx, p, def, add) {
  const claims = ctx.rights.claimsFor(p.performer), can = ctx.rights.may(claims, def.policy_action, p.place, p.campaign);
  add("access", can.ok ? "act" : "never", can.text);
  if (!def.reaches) return;
  if (!p.to) { add("access", "never", "Nobody holds this role at this place, so there is no recipient."); return; }
  if (!def.recipients.includes(p.to.role)) { add("access", "never", "This action may not reach that role."); return; }
  if (def.recipients_in === "own_area" && !inside(p.performer.place, p.to.place)) { add("access", "never", "The recipient isn't responsible for the agent's own area."); return; }
  const within = p.performer.place === EVERYWHERE || inside(p.performer.place, p.to.place), above = p.to.place === EVERYWHERE || inside(p.to.place, p.performer.place);
  if (!within && !above) add("access", "never", "The recipient is in another area.");
  const boss = p.performer.reports_to, isBoss = p.to.role === boss.role && p.to.place === boss.place;
  if (p.untrusted && !p.upward && (def.audience !== "area_staff" || !(within || isBoss))) add("untrusted", "ask", "It is based on something that wasn't checked, and it reaches somebody outside the area's own staff.");
}
